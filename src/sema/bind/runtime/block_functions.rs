use super::binding_kinds::record_binding_kind;
use super::bits::{has_bit, insert_bit};
use super::declaration_kinds::{
    Declaration, DeclarationKind, FunctionPosition, declaration_kind, function_position,
};
use super::declarations::{Declarations, append_symbol, is_var_scope};
use super::lookup::COMMONJS_VARIABLES;
use super::{AnnexBFunction, Binding, BindingKind, CodeUnit, ParameterVarCopy};
use crate::atom::known;
use crate::bind::{
    BoundBuilder, ClassOwner, Decl, FnOwner, ScopeId, ScopeKind, SymFlags, SymbolId,
};
use crate::hir::*;

pub(super) fn has_sloppy_labeled_function(
    hir: &File<'_>,
    bound: &BoundBuilder,
    strict_scopes: &[u64],
) -> bool {
    if hir.rare_syntax & rare::DECLARATION_AS_BODY == 0 {
        return false;
    }
    hir.stmts
        .iter()
        .zip(bound.stmt_scope.iter())
        .any(|(statement, &scope)| {
            let StmtKind::Labeled { body, .. } = statement.kind else {
                return false;
            };
            let body = hir.stmts.get(body.idx());
            body.is_some_and(|body| matches!(body.kind, StmtKind::Fn(_)))
                && scope.is_some()
                && !has_bit(strict_scopes, scope.idx())
        })
}

pub(super) fn is_block_function_declaration(hir: &File<'_>, f: FnId) -> bool {
    let func = &hir[f];
    func.kind == FnKind::Decl
        && !matches!(func.body, FnBody::None)
        && func.name.is_some()
        && !func.flags.contains(Flags::AMBIENT)
}

/// Like any module, such a file is strict code in TypeScript.
fn has_typescript_commonjs_syntax(hir: &File<'_>) -> bool {
    let erased = Flags::TYPE_ONLY | Flags::AMBIENT;
    let mut imports = hir.import_equals.iter();
    imports.any(|import| {
        matches!(import.target, ImportEqualsTarget::Require(_)) && !import.flags.intersects(erased)
    }) || (hir.ids(hir.body))
        .any(|statement: StmtId| matches!(hir[statement].kind, StmtKind::ExportAssign(_)))
}

impl Declarations<'_, '_> {
    pub(super) fn hoist_block_functions(&mut self) {
        let are_hoisted = !has_typescript_commonjs_syntax(self.hir);
        for index in 0..self.hir.fns.len() {
            let f = FnId(index as u32);
            let Some((scope, position)) = self.function_declaration_position(f) else {
                continue;
            };
            let (block_symbol, start) = match position {
                FunctionPosition::TopLevel => continue,
                FunctionPosition::Block => (
                    self.bound.fn_symbol[index],
                    self.bound.scopes[scope.idx()].parent,
                ),
                FunctionPosition::ImplicitBlock => (self.create_implicit_block_symbol(f), scope),
            };
            let is_plain = !self.hir[f]
                .flags
                .intersects(Flags::ASYNC | Flags::GENERATOR);
            if is_plain
                && are_hoisted
                && self.is_sloppy(scope)
                && let Some(target) = self.find_annex_b_target(f, start)
            {
                let (var_symbol, arguments_of) = match target {
                    Binding::Symbol(symbol) => (symbol, None),
                    Binding::Arguments(unit) => (block_symbol, Some(unit)),
                    Binding::CommonJs(_) | Binding::Free => continue,
                };
                if arguments_of.is_none() {
                    record_binding_kind(self.bound, var_symbol, BindingKind::Var);
                    insert_bit(
                        &mut self.bound.runtime.variables_stored_by_functions_of_blocks,
                        var_symbol.idx(),
                    );
                }
                let hoisted = AnnexBFunction {
                    function: f,
                    block_symbol,
                    var_symbol,
                    arguments_of,
                };
                self.bound
                    .runtime
                    .declarations
                    .annex_b_functions
                    .push(hoisted);
            }
        }
    }

    fn function_declaration_position(&self, f: FnId) -> Option<(ScopeId, FunctionPosition)> {
        if !is_block_function_declaration(self.hir, f) {
            return None;
        }
        let FnOwner::Stmt(statement) = self.bound.fns[f.idx()].owner else {
            return None;
        };
        let scope = self.bound.scope_of_stmt(statement).some()?;
        Some((scope, function_position(self.hir, self.bound, f)))
    }

    fn create_implicit_block_symbol(&mut self, f: FnId) -> SymbolId {
        let name = self.hir[f].name;
        let scope = self.implicit_block_scope(f);
        debug_assert!(
            scope.is_some(),
            "the binder creates the block with the function"
        );
        let (decl, kind) = (Decl::Fn(f), DeclarationKind::BlockFunction);
        let (flags, declaration) = (SymFlags::FUNCTION, Declaration { decl, kind });
        let kind = BindingKind::Function;
        let block_symbol = self.append_binding(scope, name, flags, kind, declaration);
        self.bound
            .runtime
            .declarations
            .declared_symbols
            .push((decl, block_symbol));
        let declared = self.bound.fn_symbol[f.idx()];
        if self.bound.symbols[declared.idx()].decls.len() == 1 {
            insert_bit(&mut self.scopes.hidden_symbols, declared.idx());
        }
        block_symbol
    }

    fn blocks_annex_b_var(&self, symbol: SymbolId) -> bool {
        let (hir, bound) = (self.hir, &*self.bound);
        let existing = &bound.symbols[symbol.idx()];
        existing.flags.contains(SymFlags::PARAMETER)
            || existing.decls.iter().any(|&decl| {
                let kind = declaration_kind(hir, bound, decl);
                matches!(
                    kind,
                    DeclarationKind::Lexical
                        | DeclarationKind::Import
                        | DeclarationKind::ImportEquals
                )
            })
    }

    fn find_owner_of_arguments(
        &self,
        scope: ScopeId,
        declared: Option<SymbolId>,
    ) -> Option<CodeUnit> {
        let (hir, bound) = (self.hir, &*self.bound);
        let owner = match bound.scopes[scope.idx()].kind {
            ScopeKind::File => CodeUnit::File,
            ScopeKind::Fn(function) if bound.has_arguments(hir, function) => {
                CodeUnit::Function(function)
            }
            _ => return None,
        };
        let is_var = |&decl: &Decl| declaration_kind(hir, bound, decl) == DeclarationKind::Var;
        let mut copies = bound.runtime.declarations.parameter_var_copies.iter();
        declared
            .is_none_or(|symbol| {
                bound.symbols[symbol.idx()].decls.iter().all(is_var)
                    && !copies.any(|copy| copy.variable == symbol)
            })
            .then_some(owner)
    }

    fn find_annex_b_target(&mut self, f: FnId, start: ScopeId) -> Option<Binding> {
        let name = self.hir[f].name;
        let mut scope = start;
        while !is_var_scope(self.bound.scopes.get(scope.idx())?.kind) {
            if let Some((_, binding)) = self.visible_binding(scope, name)
                && binding.kind != DeclarationKind::SimpleCatchParameter
            {
                return None;
            }
            scope = self.bound.scopes[scope.idx()].parent;
        }
        let mut parameters = COMMONJS_VARIABLES.into_iter();
        let is_wrapper_parameter = self.bound.scopes[scope.idx()].kind == ScopeKind::File
            && parameters.any(|parameter| parameter.name() == name);
        let declared = self.visible_binding(scope, name);
        let symbol = declared.map(|(symbol, _)| symbol);
        if name == known::arguments
            && let Some(owner) = self.find_owner_of_arguments(scope, symbol)
        {
            return Some(match owner {
                CodeUnit::Function(function) if self.has_body_variables(scope) => {
                    let variable = self.append_hoisted_variable(f, scope);
                    let copies = &mut self.bound.runtime.declarations.parameter_var_copies;
                    copies.push(ParameterVarCopy {
                        function,
                        parameter: SymbolId::NONE,
                        variable,
                    });
                    Binding::Symbol(variable)
                }
                owner => Binding::Arguments(owner),
            });
        }
        if let Some(symbol) = symbol {
            return (!is_wrapper_parameter && !self.blocks_annex_b_var(symbol))
                .then(|| Binding::Symbol(self.bound.exported_value(symbol)));
        }
        let variable = self.append_hoisted_variable(f, scope);
        (!is_wrapper_parameter).then_some(Binding::Symbol(variable))
    }

    fn append_hoisted_variable(&mut self, f: FnId, scope: ScopeId) -> SymbolId {
        let (decl, kind) = (Decl::Fn(f), DeclarationKind::Var);
        let flags = SymFlags::FUNCTION_SCOPED_VARIABLE;
        let declaration = Declaration { decl, kind };
        let name = self.hir[f].name;
        self.append_binding(scope, name, flags, BindingKind::Var, declaration)
    }

    pub(super) fn create_class_bindings(&mut self) {
        let hir = self.hir;
        for (index, class) in hir.classes.iter().enumerate() {
            let scope = self.bound.class_scope[index];
            if scope.is_none() || class.name.is_none() || class.flags.contains(Flags::AMBIENT) {
                continue;
            }
            let id = ClassId(index as u32);
            let inner = match self.bound.class_owner[index] {
                ClassOwner::Stmt(_) => {
                    let (decl, kind) = (Decl::Class(id), DeclarationKind::Lexical);
                    let (flags, declaration) = (SymFlags::CLASS, Declaration { decl, kind });
                    let kind = BindingKind::ClassInnerName;
                    self.append_binding(scope, class.name, flags, kind, declaration)
                }
                ClassOwner::Expr(_) => {
                    let inner = self.bound.class_symbol[index];
                    record_binding_kind(self.bound, inner, BindingKind::ClassInnerName);
                    inner
                }
            };
            let declarations = &mut self.bound.runtime.declarations;
            declarations.inner_class_symbols.push((id, inner));
            let has_legacy_decorators = hir.has_typescript_semantics() && hir.legacy_decorators;
            let is_decorator =
                |modifier: ModifierId| matches!(hir[modifier].kind, ModifierKind::Decorator(_));
            // Follows `has_static_private_name` of the transpiler.
            let has_static_private_name = |member: MemberId| {
                let node = hir[member];
                node.flags.contains(Flags::STATIC)
                    && !node.flags.contains(Flags::AMBIENT)
                    && (node.flags.contains(Flags::ACCESSOR)
                        || matches!(node.key, PropKey::Private(_)))
            };
            let keeps_own_name = has_legacy_decorators
                && (matches!(self.bound.class_owner[index], ClassOwner::Expr(_))
                    || class.members.iter().any(has_static_private_name));
            if keeps_own_name || !class.modifiers.iter().any(is_decorator) {
                continue;
            }
            let scope = declarations.symbol_scopes[inner.idx()];
            let (flags, kind) = (SymFlags::CLASS, BindingKind::ClassInnerName);
            let own = append_symbol(self.bound, class.name, flags, kind, Decl::Class(id), scope);
            let declarations = &mut self.bound.runtime.declarations;
            let own_bindings = &mut declarations.own_bindings_of_decorated_classes;
            own_bindings.push((inner, own));
        }
    }
}
