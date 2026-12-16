use super::bits::insert_bit;
use super::declaration_kinds::{DeclarationKind, declaration_kind, for_each_name};
use super::direct_evals::{
    DirectEval, DynamicScopes, compute_dynamic_scopes, find_call_of_name, find_direct_evals,
};
use super::lookup::{COMMONJS_VARIABLES, Found, Lookup, RecentLookups};
use super::namespace_exports::ExportedBlockBindings;
use super::queries::IDENTS_IN_RUN;
use super::storage::RuntimeReferencesIn;
use super::stores::{
    is_object_of_element, is_object_of_own_member_of_arguments, is_object_of_read,
};
use super::type_only_code::TypeOnlyCode;
use super::{
    Binding, BindingKind, CodeUnit, CommonJsVariable, FunctionFlags, RuntimeBindOptions,
    RuntimeInput, RuntimeScopes,
};
use crate::atom::{Atom, Intern, known};
use crate::bind::{BoundBuilder, Decl, Parent, ScopeId, ScopeKind, SymbolId};
use crate::fold::{DefinePath, DefineRoot, PathInPlace};
use crate::hir::*;

pub(super) fn compute_references(input: &mut RuntimeInput<'_, '_>, scopes: &RuntimeScopes) {
    let (hir, idents, options, atoms) = (input.hir, input.idents, input.options, input.atoms);
    let arguments_variables = find_arguments_variables(hir, input.bound, scopes, atoms);
    for &(_, binding) in &arguments_variables {
        if let Binding::Arguments(CodeUnit::Function(function)) = binding {
            input.bound.runtime.function_flags[function.idx()] |=
                FunctionFlags::HAS_ARGUMENTS_VARIABLE;
        }
    }
    let copies = input.bound.runtime.declarations.parameter_var_copies.iter();
    let copying: Vec<FnId> = copies
        .filter(|copy| copy.parameter.is_none())
        .map(|copy| copy.function)
        .collect();
    for function in copying {
        input.bound.runtime.function_flags[function.idx()] |= FunctionFlags::HAS_ARGUMENTS_VARIABLE
            | FunctionFlags::USES_ARGUMENTS
            | FunctionFlags::HANDS_ARGUMENTS_ON;
    }
    let bound: &BoundBuilder = &*input.bound;
    let type_only = TypeOnlyCode::new(hir, bound);
    let direct_evals = find_direct_evals(hir, bound, idents, scopes, &type_only);
    let has_sloppy_eval = direct_evals.iter().any(|eval| eval.is_sloppy);
    let dynamic = compute_dynamic_scopes(hir, bound, &direct_evals);
    let exported_block_bindings = ExportedBlockBindings::collect(hir, bound, scopes);
    let mut pass = ReferencePass {
        lookup: Lookup {
            hir,
            bound,
            scopes,
            atoms,
            dynamic,
            global_code: hir.global_code(),
        },
        idents,
        options,
        atoms,
        names_in_place: input.names_in_place,
        type_only,
        direct_evals,
        first_eval_id: bound.ids.len() as u32,
        eval_symbol_ids: Vec::new(),
        references: RuntimeReferencesIn::<Growable>::default(),
        uses_arguments: Vec::new(),
        hands_arguments_on: Vec::new(),
        reads_elements_of_arguments: Vec::new(),
        may_read_above_arguments: Vec::new(),
        mentions_own_name: Vec::new(),
        has_direct_eval: Vec::new(),
        import_meta: None,
    };
    pass.resolve_idents();
    pass.collect_eval_scopes();
    pass.resolve_hoisted_vars();
    pass.resolve_vars_of_scripts();
    let initialized_bindings = &mut pass.references.initialized_bindings;
    initialized_bindings.extend(arguments_variables);
    pass.find_redeclared_commonjs_variables();
    pass.collect_dynamic_declarators();
    pass.collect_stores();
    pass.resolve_exports();
    pass.resolve_entity_roots();
    pass.resolve_classic_jsx();
    pass.resolve_defined_paths();
    pass.resolve_decorator_metadata();
    pass.collect_jump_targets();
    pass.finish_results();
    let ReferencePass {
        references,
        eval_symbol_ids,
        uses_arguments,
        hands_arguments_on,
        reads_elements_of_arguments,
        may_read_above_arguments,
        mentions_own_name,
        has_direct_eval,
        import_meta,
        ..
    } = pass;
    let bound = &mut *input.bound;
    let names_require_or_own_path = |&(_, binding): &(ExprId, Binding)| {
        matches!(
            binding,
            Binding::CommonJs(
                CommonJsVariable::Require
                    | CommonJsVariable::Module
                    | CommonJsVariable::Filename
                    | CommonJsVariable::Dirname
            )
        )
    };
    let mut named = references.ident_bindings.iter();
    let mut redeclared = references.redeclared_commonjs_variables.iter();
    bound.runtime.may_name_own_require = import_meta.is_some()
        || named.any(names_require_or_own_path)
        || redeclared.any(|it| it.1 == CommonJsVariable::Require);
    let names_own_path = |&(_, binding): &(ExprId, Binding)| {
        matches!(
            binding,
            Binding::CommonJs(CommonJsVariable::Filename | CommonJsVariable::Dirname)
        )
    };
    let mut named = references.ident_bindings.iter();
    bound.runtime.may_name_own_path = import_meta.is_some() || named.any(names_own_path);
    bound.runtime.references = references;
    exported_block_bindings.record(&mut bound.runtime.declarations);
    bound.runtime.depends_on_sloppy_mode |= has_sloppy_eval;
    bound.runtime.import_meta_may_be_modified = import_meta.is_some_and(|it| it.may_be_modified);
    bound.runtime.writes_import_meta_path = import_meta.is_some_and(|it| it.has_path_written);
    bound.ids.extend(eval_symbol_ids);
    let stored_by_blocks = bound.runtime.declarations.annex_b_functions.iter();
    let owners: Vec<CodeUnit> = stored_by_blocks.filter_map(|it| it.arguments_of).collect();
    for &unit in &owners {
        if let CodeUnit::Function(function) = unit {
            bound.runtime.function_flags[function.idx()] |= FunctionFlags::HANDS_ARGUMENTS_ON;
        }
    }
    for unit in uses_arguments.into_iter().chain(owners) {
        match unit {
            CodeUnit::File => bound.runtime.file_uses_arguments = true,
            CodeUnit::Function(function) => {
                bound.runtime.function_flags[function.idx()] |= FunctionFlags::USES_ARGUMENTS;
            }
            CodeUnit::FieldInitializer(_) => {}
        }
    }
    for function in hands_arguments_on {
        bound.runtime.function_flags[function.idx()] |= FunctionFlags::HANDS_ARGUMENTS_ON;
    }
    for function in reads_elements_of_arguments {
        bound.runtime.function_flags[function.idx()] |= FunctionFlags::READS_ELEMENTS_OF_ARGUMENTS;
    }
    for function in may_read_above_arguments {
        bound.runtime.function_flags[function.idx()] |= FunctionFlags::MAY_READ_ABOVE_ARGUMENTS;
    }
    for function in mentions_own_name {
        bound.runtime.function_flags[function.idx()] |= FunctionFlags::MENTIONS_OWN_NAME;
    }
    for function in has_direct_eval {
        bound.runtime.function_flags[function.idx()] |= FunctionFlags::HAS_DIRECT_EVAL;
    }
}

fn find_arguments_variables(
    hir: &File<'_>,
    bound: &BoundBuilder,
    scopes: &RuntimeScopes,
    atoms: &dyn Intern,
) -> Vec<(PatId, Binding)> {
    let name = known::arguments;
    let mut variables = Vec::new();
    if !bound.entries.iter().any(|entry| entry.0 == name) {
        return variables;
    }
    let lookup = Lookup {
        hir,
        bound,
        scopes,
        atoms,
        dynamic: DynamicScopes::default(),
        global_code: hir.global_code(),
    };
    for (index, scope) in bound.scopes.iter().enumerate() {
        let appended = scopes.appended_bindings.get(&(ScopeId(index as u32), name));
        let locals = [
            bound.find_in_table(scope.locals, name),
            appended.map(|entry| entry.0),
        ];
        for local in locals.into_iter().flatten() {
            let binding = lookup.local_binding(scope.kind, ScopeKind::Block, name, local);
            let Some(arguments @ Binding::Arguments(_)) = binding else {
                continue;
            };
            for &decl in bound.symbols[local.idx()].decls.iter() {
                if let Decl::Var(pat) | Decl::Require(pat) = decl
                    && declaration_kind(hir, bound, decl) == DeclarationKind::Var
                {
                    variables.push((pat, arguments));
                }
            }
        }
    }
    variables
}

pub(super) struct ReferencePass<'a, 's> {
    pub(super) lookup: Lookup<'a, 's>,
    pub(super) idents: &'a [(ExprId, ScopeId)],
    pub(super) options: RuntimeBindOptions,
    pub(super) atoms: &'a dyn Intern,
    pub(super) names_in_place: &'a [PathInPlace<'a>],
    pub(super) type_only: TypeOnlyCode,
    pub(super) direct_evals: Vec<DirectEval>,
    pub(super) first_eval_id: u32,
    pub(super) eval_symbol_ids: Vec<u32>,
    pub(super) references: RuntimeReferencesIn<Growable>,
    pub(super) uses_arguments: Vec<CodeUnit>,
    pub(super) hands_arguments_on: Vec<FnId>,
    pub(super) reads_elements_of_arguments: Vec<FnId>,
    pub(super) may_read_above_arguments: Vec<FnId>,
    pub(super) mentions_own_name: Vec<FnId>,
    pub(super) has_direct_eval: Vec<FnId>,
    pub(super) import_meta: Option<ImportMetaUse>,
}

#[derive(Copy, Clone, Default)]
pub(super) struct ImportMetaUse {
    pub(super) may_be_modified: bool,
    pub(super) has_path_written: bool,
}

impl ReferencePass<'_, '_> {
    fn find_names_that_the_bundler_takes_out(&self) -> Vec<SymbolId> {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        let imports = hir.imports.iter().filter(|import| {
            import.spec == known::bun_bundle
                && !import.type_only
                && bound.parent_of_stmt(import.stmt) == Parent::File
        });
        let names = imports.flat_map(|import| import.named.iter());
        names
            .filter(|&name| !hir[name].type_only)
            .filter_map(
                |name| match self.lookup.find_binding(ScopeId(0), hir[name].local) {
                    Binding::Symbol(symbol) => Some(symbol),
                    _ => None,
                },
            )
            .collect()
    }

    fn resolve_idents(&mut self) {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        let taken_out_by_bundler = self.find_names_that_the_bundler_takes_out();
        let binding_kinds = &bound.runtime.declarations.binding_kinds;
        let mut recent = RecentLookups::new(&self.lookup);
        for &(ident, scope) in self.idents {
            let ExprKind::Ident(name) = hir[ident].kind else {
                continue;
            };
            if self.is_unevaluated_ident(ident, scope, name) {
                continue;
            }
            insert_bit(&mut self.references.evaluated_idents, ident.idx());
            let mut found = recent.find(&self.lookup, scope, name, hir[ident].pos);
            let written = DefinePath {
                root: DefineRoot::Global(name),
                members: &[],
            };
            if found.binding == Binding::Free
                && !hir.is_in_known_evaluation(hir[ident].pos)
                && let Some(in_place) = self.names_in_place.iter().find(|it| it.path == written)
                && let Some(at_hand) = self.find_name_in_place(scope, in_place, hir[ident].pos)
            {
                found = at_hand;
            }
            if let Binding::Symbol(symbol) = found.binding
                && taken_out_by_bundler.contains(&symbol)
                && find_call_of_name(hir, bound, ident).is_none()
            {
                found = Found {
                    binding: Binding::Free,
                    scope: ScopeId::NONE,
                    ..found
                };
            }
            if !bound.is_default_binding(ident, found.binding) {
                self.references.ident_bindings.push((ident, found.binding));
            }
            if let Binding::Symbol(symbol) = found.binding
                && binding_kinds.get(symbol.idx()) == Some(&BindingKind::FunctionName)
                && let Some(&Decl::Fn(function)) = bound.symbols[symbol.idx()].decls.first()
                && self.mentions_own_name.last() != Some(&function)
            {
                self.mentions_own_name.push(function);
            }
            if let Binding::Arguments(unit) = found.binding {
                self.uses_arguments.push(unit);
                if let CodeUnit::Function(function) = unit
                    && !is_object_of_read(hir, bound, ident)
                {
                    self.hands_arguments_on.push(function);
                }
                if let CodeUnit::Function(function) = unit
                    && is_object_of_element(hir, bound, ident)
                {
                    self.reads_elements_of_arguments.push(function);
                }
                if let CodeUnit::Function(function) = unit
                    && self.options.object_prototype_takes_names
                    && !is_object_of_own_member_of_arguments(hir, bound, ident)
                {
                    self.may_read_above_arguments.push(function);
                }
            }
            let mut dynamic_scope = found.dynamic_scope;
            if dynamic_scope.is_some() && self.lookup.find_container(found.binding).is_some() {
                dynamic_scope = self.lookup.find_with_inside(scope, found.scope);
            }
            if self
                .lookup
                .is_behind_eval_variables(&found, name, hir[ident].pos)
            {
                insert_bit(
                    &mut self.references.idents_behind_eval_variables,
                    ident.idx(),
                );
                if dynamic_scope.is_none() {
                    dynamic_scope = found.scope;
                }
            }
            if dynamic_scope.is_some() {
                self.references
                    .dynamic_ident_lookups
                    .push((ident, dynamic_scope));
            }
        }
        self.references.sort();
    }

    fn is_unevaluated_ident(&self, ident: ExprId, scope: ScopeId, name: Atom) -> bool {
        let queried = &self.lookup.bound.type_query_operands;
        name == known::empty
            || self.type_only.has_expr(ident, scope)
            || (!queried.is_empty() && queried.binary_search(&ident).is_ok())
            || self.is_unresolved_jsx_name(ident, name)
    }

    fn is_unresolved_jsx_name(&self, ident: ExprId, name: Atom) -> bool {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        if !hir.jsx.is_empty()
            && let Parent::Expr(parent) = bound.parent_of_expr(ident)
            && parent.is_some()
            && let ExprKind::Jsx(j) = hir[parent].kind
        {
            let jsx = &hir[j];
            return ident == jsx.close_tag
                || (ident == jsx.tag && is_intrinsic_jsx_name(self.atoms.bytes(name)));
        }
        false
    }

    fn resolve_hoisted_vars(&mut self) {
        let (hir, bound, scopes) = (self.lookup.hir, self.lookup.bound, self.lookup.scopes);
        for &(pat, scope) in bound.hoisted_vars.iter().chain(&scopes.hoisted_requires) {
            let PatKind::Ident(name) = hir[pat].kind else {
                continue;
            };
            let binding = self.lookup.find_binding(scope, name);
            if binding != Binding::Symbol(self.declared_var_symbol(pat)) {
                self.references.initialized_bindings.push((pat, binding));
            }
        }
    }

    /// The variables of a script are properties of the global object.
    fn resolve_vars_of_scripts(&mut self) {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        let mut codes = self.lookup.global_code.iter();
        if codes.all(|it| it.1 != GlobalCode::Script) {
            return;
        }
        for (index, decl) in hir.var_decls.iter().enumerate() {
            let stmt = bound.var_stmt[index];
            if decl.kind != VarKind::Var
                || stmt.is_none()
                || !hir.is_in_known_evaluation(decl.loc.pos)
            {
                continue;
            }
            let scope = bound.stmt_scope[stmt.idx()];
            for_each_name(hir, decl.pat, |pat, name| {
                if self.lookup.find_binding(scope, name) == Binding::Free {
                    let bindings = &mut self.references.initialized_bindings;
                    bindings.push((pat, Binding::Free));
                }
            });
        }
    }

    fn declared_var_symbol(&self, pat: PatId) -> SymbolId {
        let bound = self.lookup.bound;
        let symbol = bound.declared_pattern_symbol(pat).some();
        symbol.map_or(SymbolId::NONE, |s| bound.exported_value(s))
    }

    fn find_redeclared_commonjs_variables(&mut self) {
        let bound = self.lookup.bound;
        let Some(file_scope) = bound.scopes.first() else {
            return;
        };
        for variable in COMMONJS_VARIABLES {
            if let Some(local) = bound.find_in_table(file_scope.locals, variable.name())
                && self.lookup.scopes.is_scope_binding(bound, local)
                && self.lookup.is_var(local)
            {
                let symbol = bound.exported_value(local);
                self.references
                    .redeclared_commonjs_variables
                    .push((symbol, variable));
                continue;
            }
            let appended = &self.lookup.scopes.appended_bindings;
            if let Some(&(symbol, declaration)) = appended.get(&(ScopeId(0), variable.name()))
                && declaration.kind == DeclarationKind::Var
            {
                self.references
                    .redeclared_commonjs_variables
                    .push((symbol, variable));
            }
        }
    }

    fn collect_dynamic_declarators(&mut self) {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        if self.lookup.dynamic.scopes.is_empty() {
            return;
        }
        for (index, decl) in hir.var_decls.iter().enumerate() {
            let stmt = bound.var_stmt[index];
            if decl.kind != VarKind::Var || stmt.is_none() {
                continue;
            }
            let parent = bound.parent_of_stmt(stmt);
            let is_stored = decl.init.is_some() || is_loop_head(hir, parent, stmt);
            if parent == Parent::None || !is_stored {
                continue;
            }
            for_each_name(hir, decl.pat, |pat, name| {
                let scope = bound.stmt_scope[stmt.idx()];
                let dynamic_scope = self.lookup.find(scope, name, hir[pat].pos).dynamic_scope;
                if dynamic_scope.is_some() {
                    let lookup = (pat, dynamic_scope);
                    self.references.dynamic_declarator_lookups.push(lookup);
                }
            });
        }
    }

    fn resolve_exports(&mut self) {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        for (index, export) in hir.exports.iter().enumerate() {
            let scope = bound.export_scope[index];
            if export.has_module_specifier
                || export.type_only
                || scope.is_none()
                || self.type_only.has_scope(scope)
            {
                continue;
            }
            for spec in export.items.iter().filter(|&spec| !hir[spec].type_only) {
                let binding = self.lookup.find_binding(scope, hir[spec].local);
                self.references.exported_bindings.push((spec, binding));
            }
        }
    }

    fn resolve_entity_roots(&mut self) {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        for (index, import) in hir.import_equals.iter().enumerate() {
            let names = match import.target {
                ImportEqualsTarget::Entity(names) => names,
                ImportEqualsTarget::Require(_) => continue,
            };
            let scope = bound.import_equals_scope[index];
            if import.flags.intersects(Flags::TYPE_ONLY | Flags::AMBIENT)
                || scope.is_none()
                || self.type_only.has_scope(scope)
            {
                continue;
            }
            if let Some(root) = hir.texts(names).next() {
                let mut binding = self.lookup.find_binding(scope, root);
                if binding == Binding::Free
                    && let Some((variable, _)) = hir.find_name_of_loaded_import(root)
                {
                    binding = self.lookup.find_binding(scope, variable);
                }
                let entry = (ImportEqualsId(index as u32), binding);
                self.references.entity_root_bindings.push(entry);
            }
        }
    }

    fn collect_jump_targets(&mut self) {
        let (hir, bound) = (self.lookup.hir, self.lookup.bound);
        if hir.rare_syntax & rare::ODD_JUMP == 0 {
            return;
        }
        for (index, stmt) in hir.stmts.iter().enumerate() {
            let (StmtKind::Break(label) | StmtKind::Continue(label)) = stmt.kind else {
                continue;
            };
            let jump = StmtId(index as u32);
            if label.is_none() || bound.parent_of_stmt(jump) == Parent::None {
                continue;
            }
            if let Some(target) = find_labeled_stmt(hir, bound, jump, label) {
                self.references.jump_targets.push((jump, target));
            }
        }
    }

    fn finish_results(&mut self) {
        self.references.sort();
        self.references.ident_binding_runs =
            count_entries_in_front_of_runs(&self.references.ident_bindings);
        self.references
            .initialized_bindings
            .dedup_by_key(|entry| entry.0);
        let exported = self.references.exported_bindings.iter().map(|it| it.1);
        let roots = self.references.entity_root_bindings.iter().map(|it| it.1);
        let mut symbols = Vec::new();
        for binding in exported.chain(roots) {
            if let Binding::Symbol(symbol) = binding {
                insert_bit(&mut symbols, symbol.idx());
            }
        }
        self.references.symbols_named_by_exports = symbols;
    }
}

fn count_entries_in_front_of_runs(ident_bindings: &[(ExprId, Binding)]) -> Vec<u32> {
    let Some(last) = ident_bindings.last() else {
        return Vec::new();
    };
    let mut runs = Vec::with_capacity(last.0.idx() / IDENTS_IN_RUN + 2);
    for (index, entry) in (0..).zip(ident_bindings) {
        while runs.len() <= entry.0.idx() / IDENTS_IN_RUN {
            runs.push(index);
        }
    }
    runs.push(ident_bindings.len() as u32);
    runs
}

pub(super) fn is_loop_head(hir: &File<'_>, parent: Parent, stmt: StmtId) -> bool {
    let Parent::Stmt(owner) = parent else {
        return false;
    };
    hir.stmts.get(owner.idx()).is_some_and(|owner| {
        let (StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. }) = owner.kind else {
            return false;
        };
        left == stmt
    })
}

fn find_labeled_stmt(
    hir: &File<'_>,
    bound: &BoundBuilder,
    jump: StmtId,
    label: Atom,
) -> Option<StmtId> {
    let mut parent = bound.parent_of_stmt(jump);
    while let Parent::Stmt(stmt) = parent {
        stmt.some()?;
        if matches!(hir[stmt].kind, StmtKind::Labeled { label: name, .. } if name == label) {
            return Some(stmt);
        }
        parent = bound.parent_of_stmt(stmt);
    }
    None
}
