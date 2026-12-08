use super::ModuleRef;
use super::bindings::ImportBinding;
use super::imports::{FileBinder, NamedMember, PendingBinding};
use super::interop::ModuleKind;
use super::namespace_members::{StandsFor, enclosing_member, find_outermost_type_assertion};
use super::requests::ScannedSite;
use crate::builtins::id::BuiltinId;
use crate::builtins::table::{self, MemberLookup};
use crate::load::sources::parsed_source;
use bun_sema::atom::{Atom, Interner, known};
use bun_sema::bind::{Binding, Parent, SymbolId};
use bun_sema::hir::{
    Chain, ExprId, ExprKind, Flags, FnKind, NodeData, PatId, PatKind, PropKey, VarKind,
};
use bun_sema::import_sites::ImportSiteKind;
use bun_sema::program::{FileId, Files};
use bun_sema::util::SharedSort;

type Holders = Vec<(SymbolId, ModuleRef)>;

/// An executable can't replace the methods of promises.
pub(crate) fn find_method_of_promise(atoms: &Interner<'_>, name: Atom) -> Option<BuiltinId> {
    let name = table::find_name(atoms.bytes(name))?;
    match table::member(BuiltinId::PromisePrototype, name) {
        MemberLookup::Found(method) => Some(method),
        MemberLookup::Unknown | MemberLookup::Absent => None,
    }
}

pub(crate) fn calls_promise_all(files: &Files<'_>, file: FileId, callee: ExprId) -> bool {
    let callee = files.hir(file).skip_type_assertions(callee);
    let source = parsed_source(files, file);
    let called = source.and_then(|it| it.builtins.builtin_of_expression(callee));
    called == Some(BuiltinId::PromiseAll)
}

impl FileBinder<'_, '_> {
    /// `const names = await import("./a")`: a name that the file reads off the object is a variable of the module.
    pub(super) fn bind_names_of_import_calls(&mut self) {
        let (hir, bound, analysis, scan) = (self.hir, self.bound, self.analysis, self.scan);
        if self.context.runs_tests || self.context.input.runs_in_place {
            return;
        }
        let mut holders = Holders::new();
        for (site, answer) in analysis.import_sites.iter().zip(&scan.sites) {
            let (ImportSiteKind::ImportCall(call), &ScannedSite::Module(module)) =
                (site.kind, answer)
            else {
                continue;
            };
            if !analysis.decisions.is_dead_expr(call)
                && hir.replaced_evaluation(call).is_none()
                && !self.has_options(call)
                && let Some(pattern) = self.find_pattern_of_import_call(call)
                && self.holds_variables(module)
            {
                self.bind_pattern_of_import_call(pattern, module, &mut holders);
            }
        }
        if !holders.is_empty() {
            holders.shared_sort_by_key(|&(symbol, _)| symbol);
            for reference in (0..hir.exprs.len() as u32).map(ExprId) {
                if !bound.is_evaluated_ident(reference)
                    || analysis.decisions.is_dead_expr(reference)
                    || bound.is_in_type_query(reference)
                {
                    continue;
                }
                let Binding::Symbol(symbol) = bound.binding(reference) else {
                    continue;
                };
                if let Ok(at) = holders.binary_search_by_key(&symbol, |&(holder, _)| holder)
                    && bound.static_binding(reference).is_some()
                {
                    self.bind_name_read_off_holder(reference, holders[at].1);
                }
            }
        }
        let patterns = &mut self.imports.patterns_of_import_calls;
        patterns.shared_sort_unstable_by_key(|&(pattern, _)| pattern);
        self.imports.members_of_import_calls.shared_sort_unstable();
    }

    /// The options may ask for another type when the program runs, and then the file is another module.
    fn has_options(&self, call: ExprId) -> bool {
        matches!(self.hir[call].kind, ExprKind::ImportCall { args } if args.len() > 1)
    }

    fn is_then_of_promise(&self, name: Atom) -> bool {
        let method = find_method_of_promise(&self.context.files.atoms, name);
        method == Some(BuiltinId::PromisePrototypeThen)
    }

    fn holds_variables(&self, module: ModuleRef) -> bool {
        let (modules, evicted) = (self.context.modules, self.context.evicted);
        let ModuleRef::File(file) = module else {
            return false;
        };
        modules.interop(module).kind == ModuleKind::SourceText
            && !modules.may_be_reevaluated(file)
            && !evicted.contains(module)
            && !evicted.is_table_reached()
            && !self.context.mocked.contains(module)
    }

    fn find_variable_named(&self, module: ModuleRef, name: Atom) -> Option<PendingBinding> {
        if name == known::__esModule {
            return None;
        }
        match self.resolve_member(StandsFor::ImportedNamespace(module), name)? {
            NamedMember::Binding(
                binding @ PendingBinding::Bound(ImportBinding::Variable(variable)),
            ) if self.holds_variables(ModuleRef::File(variable.file)) => Some(binding),
            NamedMember::Binding(_) | NamedMember::Fixed(_) => None,
        }
    }

    fn find_user(&self, value: ExprId) -> (ExprId, Parent) {
        let value = find_outermost_type_assertion(self.hir, self.bound, value);
        (value, self.bound.parent_of_expr(value))
    }

    fn find_pattern_of_import_call(&self, call: ExprId) -> Option<PatId> {
        let hir = self.hir;
        let (promise, Parent::Expr(user)) = self.find_user(call) else {
            return None;
        };
        if let ExprKind::Array(items) = hir[user].kind {
            let place = hir.ids::<ExprId>(items).position(|item| item == promise)?;
            let items_in_front = hir.ids::<ExprId>(items).take(place);
            let mut spread =
                items_in_front.filter(|&it| matches!(hir[it].kind, ExprKind::Spread(_)));
            let pattern = match spread.next() {
                Some(_) => return None,
                None => self.find_pattern_of_settled(self.find_call_of_promise_all(user)?)?,
            };
            let PatKind::Array(elements) = hir[pattern].kind else {
                return None;
            };
            let element = &hir[elements.iter().nth(place)?];
            let is_plain = !element.is_rest && element.default.is_none();
            return is_plain.then_some(element.pat);
        }
        self.find_pattern_of_settled(call)
    }

    fn find_call_of_promise_all(&self, list: ExprId) -> Option<ExprId> {
        let hir = self.hir;
        let (list, Parent::Expr(all)) = self.find_user(list) else {
            return None;
        };
        let ExprKind::Call(call) = hir[all].kind else {
            return None;
        };
        let call = hir[call];
        let is_all = calls_promise_all(self.context.files, self.file, call.callee)
            && call.args.len() == 1
            && hir.id_at::<ExprId>(call.args, 0) == list;
        is_all.then_some(all)
    }

    /// What `await` or the callback of `then` binds to the value of the promise.
    fn find_pattern_of_settled(&self, promise: ExprId) -> Option<PatId> {
        let hir = self.hir;
        let (promise, Parent::Expr(user)) = self.find_user(promise) else {
            return None;
        };
        match hir[user].kind {
            ExprKind::Await(_) => match self.find_user(user) {
                (_, Parent::VarInit(declaration)) => {
                    let declaration = hir[declaration];
                    let is_plain = matches!(
                        declaration.kind,
                        VarKind::Var | VarKind::Let | VarKind::Const
                    );
                    is_plain.then_some(declaration.pat)
                }
                _ => None,
            },
            ExprKind::Dot {
                obj,
                name,
                chain: Chain::No,
                ..
            } if obj == promise && self.is_then_of_promise(name) => {
                let Parent::Expr(written) = self.bound.parent_of_expr(user) else {
                    return None;
                };
                let ExprKind::Call(call) = hir[written].kind else {
                    return None;
                };
                let call = hir[call];
                if call.callee != user || call.chain != Chain::No || call.args.is_empty() {
                    return None;
                }
                let callback = hir.skip_type_assertions(hir.id_at::<ExprId>(call.args, 0));
                let ExprKind::Fn(callback) = hir[callback].kind else {
                    return None;
                };
                let parameter = &hir[hir[callback].params.iter().next()?];
                let is_plain = hir[callback].kind == FnKind::Arrow
                    && parameter.default.is_none()
                    && !parameter.flags.contains(Flags::REST);
                is_plain.then_some(parameter.pat)
            }
            _ => None,
        }
    }

    fn bind_pattern_of_import_call(
        &mut self,
        pattern: PatId,
        module: ModuleRef,
        holders: &mut Holders,
    ) {
        let (hir, bound) = (self.hir, self.bound);
        // An object with a method `then` is no more than the promise of another value.
        if self.resolve_name(module, known::then).is_ok()
            || self.context.tables.has_dynamic_names(module)
        {
            return;
        }
        match hir[pattern].kind {
            PatKind::Ident(_) => {
                if let Binding::Symbol(holder) = bound.initialized_binding(pattern)
                    && bound.is_stable_binding(holder)
                    && bound.dynamic_lookup_scope(NodeData::Pat(pattern)).is_none()
                    && !self.is_exported(holder)
                    && !bound.is_visible_to_eval(holder)
                {
                    holders.push((holder, module));
                }
            }
            PatKind::Object(_) => self.bind_names_of_pattern(pattern, module),
            PatKind::Missing | PatKind::Array(_) => {}
        }
    }

    fn bind_names_of_pattern(&mut self, pattern: PatId, module: ModuleRef) {
        let hir = self.hir;
        let PatKind::Object(properties) = hir[pattern].kind else {
            return;
        };
        let mut found = Vec::new();
        for property in properties.iter() {
            let variable = match hir.runtime_binding_key(property) {
                PropKey::Name(name) if !hir[property].is_rest => {
                    self.find_variable_named(module, name).map(|it| (name, it))
                }
                _ => None,
            };
            let Some((name, variable)) = variable else {
                return;
            };
            found.push(((module, name), NamedMember::Binding(variable)));
        }
        self.imports.named_members.extend(found);
        let patterns = &mut self.imports.patterns_of_import_calls;
        patterns.push((pattern, module));
    }

    fn bind_name_read_off_holder(&mut self, reference: ExprId, module: ModuleRef) {
        if let Some((_, name)) = enclosing_member(self.hir, self.bound, reference) {
            let namespace = StandsFor::ImportedNamespace(module);
            if self.find_variable_named(module, name).is_some()
                && let Some((member, _)) = self.bind_enclosing_member(reference, namespace)
            {
                self.imports.members_of_import_calls.push(member);
            }
        } else if let (_, Parent::VarInit(declaration)) = self.find_user(reference) {
            self.bind_names_of_pattern(self.hir[declaration].pat, module);
        }
    }
}
