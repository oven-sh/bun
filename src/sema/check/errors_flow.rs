//! Reachability: 7027, 2355 2366 2534 7030. Also checks that a generator matches its generator function's return type
//! annotation.
//!
//! Mirrors `checkSourceElementUnreachable`, `checkAllCodePathsInNonVoidFunctionReturnOrThrow` and
//! `checkGeneratorInstantiationAssignabilityToReturnType` in TypeScript 7.1's checker.go.

use super::*;
use crate::bind::{FnOwner, Parent, UNREACHABLE};
use crate::check::symbols::IterationProtocol;

impl Checker<'_, '_> {
    /// `IsPotentiallyExecutableNode`
    #[inline(always)]
    fn is_potentially_executable(&self, file: FileId, s: StmtId) -> bool {
        let hir = self.hir(file);
        match hir[s].kind {
            StmtKind::Var(decls) => decls
                .iter()
                .any(|d| hir[d].kind != VarKind::Var || hir[d].init.is_some()),
            // A block and `;` aren't executable.
            StmtKind::Block(_)
            | StmtKind::Empty
            | StmtKind::Fn(_)
            | StmtKind::Interface(_)
            | StmtKind::TypeAlias(_)
            | StmtKind::Import(_)
            | StmtKind::ImportEquals(_)
            | StmtKind::ExportNamed(_)
            | StmtKind::ExportStar { .. }
            | StmtKind::ExportDefault(_)
            | StmtKind::ExportAssign(_)
            | StmtKind::ExportAsNamespace(_) => false,
            _ => true,
        }
    }

    /// `isSourceElementUnreachable` for a potentially executable node.
    fn is_source_element_unreachable(&mut self, file: FileId, s: StmtId) -> bool {
        let hir = self.hir(file);
        let flow = self.bound(file).flow_of_stmt(s);
        // `ShouldPreserveConstEnums`
        let options = self.module_options(file);
        let preserves_const_enums = options.preserve_const_enums || options.isolated_modules;
        match hir[s].kind {
            // The binder doesn't give a class, an enum or a namespace a flow node, so only the reachability that the
            // binder itself determines applies to them.
            StmtKind::Class(_) => flow == UNREACHABLE,
            StmtKind::Enum(e) => {
                flow == UNREACHABLE
                    && (!hir[e].flags.contains(Flags::CONST) || preserves_const_enums)
            }
            StmtKind::Module(m) => {
                flow == UNREACHABLE
                    && self
                        .bound(file)
                        .is_instantiated_module(m, preserves_const_enums)
            }
            _ => flow == UNREACHABLE || !self.is_reachable(file, flow),
        }
    }

    /// `checkSourceElementUnreachable`
    pub(super) fn check_source_element_unreachable(&mut self, file: FileId, s: StmtId) -> bool {
        if !self.is_potentially_executable(file, s) {
            return false;
        }
        if self.reported_unreachable_nodes.contains(&s) {
            return true;
        }
        if !self.is_source_element_unreachable(file, s) {
            return false;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `parent.Statements()`
        let statements = match bound.parent_of_stmt(s) {
            Parent::File => Some(hir.body),
            Parent::Module(m) => Some(hir[m].body),
            Parent::FnBody(f) => match hir[f].body {
                FnBody::Block(list) => Some(list),
                _ => None,
            },
            Parent::Stmt(parent) => match hir[parent].kind {
                StmtKind::Block(list) => Some(list),
                StmtKind::Switch { cases, .. } => {
                    let mut clauses = cases.iter().map(|c| hir[c].body);
                    clauses.find(|&clause| hir.ids(clause).any(|other| other == s))
                }
                _ => None,
            },
            _ => None,
        };
        let mut last = s;
        let after = statements.into_iter().flat_map(|list| hir.ids(list));
        for next in after.skip_while(|&next| next != s).skip(1) {
            if !self.is_potentially_executable(file, next)
                || !self.is_source_element_unreachable(file, next)
            {
                break;
            }
            last = next;
            self.reported_unreachable_nodes.insert(next);
        }
        let end = self.end_of_stmt(file, last);
        let is_error = self.module_options(file).allow_unreachable_code == Some(false);
        let diagnostic = self.new_diagnostic((file, hir[s].start, end), 7027, &[]);
        self.add_error_or_suggestion(is_error, diagnostic);
        true
    }

    /// `maybeTypeOfKind(t, TypeFlagsVoid)`
    fn maybe_void(&self, t: TypeId) -> bool {
        self.maybe_type_of_kind(t, tf::VOID)
    }

    /// `checkFunctionOrMethodDeclaration`, `checkFunctionExpressionOrObjectLiteralMethod`: 8030 for a `@type` tag on a
    /// function.
    pub(super) fn check_full_signature(&mut self, file: FileId, func: FnId) {
        let hir = self.hir(file);
        let node = hir.jsdoc_type(JsDocTypeOwner::Fn(func));
        if node.is_none()
            || self.bound(file).is_unchecked_type(node.idx())
            || !matches!(
                hir[func].kind,
                FnKind::Decl | FnKind::Method | FnKind::Expr | FnKind::Arrow
            )
        {
            return;
        }
        self.check_type_node(file, node);
        let ty = self.type_from_node(file, node);
        if self.contextual_call_signature(file, func, ty).is_none() {
            let start = start_of_type(hir, node);
            let end = self.end_of_type_node_from(file, node, start);
            self.error_at((file, start, end), 8030, &[]);
        }
    }

    /// `isUnwrappedReturnTypeUndefinedVoidOrAny`
    pub(super) fn is_unwrapped_return_type_undefined_void_or_any(
        &mut self,
        file: FileId,
        func: FnId,
        returned: TypeId,
    ) -> bool {
        let t = self.unwrap_return_type(file, func, returned);
        self.maybe_void(t) || self.is_any(t) || t.is_undefined()
    }

    /// `functionHasImplicitReturn` in `checkAllCodePathsInNonVoidFunctionReturnOrThrow` for a function without a return type.
    /// It checks the callees of the calls in comma expressions (`getEffectsSignature`), but not of other calls.
    pub(super) fn check_calls_in_comma_expressions(&mut self, file: FileId, func: FnId) {
        let bound = self.bound(file);
        if !bound.has_calls_in_comma_expressions {
            return;
        }
        let end = bound.fns[func.idx()].end;
        if end.is_some() && end != UNREACHABLE {
            let outer = self.checking_end_of.replace((file, func));
            self.is_reachable(file, end);
            self.checking_end_of = outer;
        }
    }

    /// `checkAllCodePathsInNonVoidFunctionReturnOrThrow`
    pub(super) fn check_all_code_paths_in_non_void_function_return_or_throw(
        &mut self,
        file: FileId,
        func: FnId,
    ) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let f = &hir[func];
        if !matches!(f.body, FnBody::Block(_))
            || self.is_left_out(file, func)
            || matches!(
                f.kind,
                FnKind::Constructor | FnKind::Setter | FnKind::StaticBlock
            )
        {
            return;
        }
        // `errorNode`: the return type, falling back to the type of a `@type` tag on the function.
        let error_node = if f.ret.is_some() {
            f.ret
        } else {
            hir.jsdoc_type(JsDocTypeOwner::Fn(func))
        };
        // `checkAccessorDeclaration` passes `getTypeOfAccessors(symbol)`, which is `any` after a circularity.
        let type_of_accessors = match bound.fns[func.idx()].owner {
            _ if f.kind != FnKind::Getter => None,
            FnOwner::Member(m) if bound.member_symbol[m.idx()].is_some() => {
                let symbol = self.symbol_of_member(file, m);
                Some(self.type_of_symbol(symbol))
            }
            FnOwner::Expr(e) => match bound.parent_of_expr(e) {
                Parent::Prop(p) => Some(self.type_of_literal_prop(file, p)),
                _ => None,
            },
            _ => None,
        };
        // `getReturnTypeFromAnnotation`
        let annotated = if type_of_accessors.is_some() {
            type_of_accessors
        } else if f.ret.is_some() {
            Some(self.type_from_node(file, f.ret))
        } else {
            self.return_type_of_full_signature(file, func)
        };
        let declared = if let Some(declared) = annotated {
            Some(self.unwrap_return_type(file, func, declared))
        } else if f.kind == FnKind::Getter {
            // A getter without a symbol: the setter's parameter annotation, falling back to the type inferred from the
            // body.
            Some(self.return_type_of_fn(file, func))
        } else if self.module_options(file).no_implicit_returns {
            None
        } else {
            self.check_calls_in_comma_expressions(file, func);
            None
        };
        if let Some(t) = declared
            && (self.maybe_void(t) || self.is_any(t) || t.is_undefined())
        {
            return;
        }
        let end = bound.fns[func.idx()].end;
        if end.is_none() || end == UNREACHABLE || !self.is_reachable(file, end) {
            return;
        }
        let has_explicit_return = self.has_explicit_return(file, func);
        let code = match declared {
            Some(TypeId::NEVER) => 2534,
            Some(_) if !has_explicit_return => 2355,
            Some(t)
                if self.reports_null_checks(file) && !self.is_assignable(TypeId::UNDEFINED, t) =>
            {
                2366
            }
            _ if self.module_options(file).no_implicit_returns => {
                if declared.is_none() {
                    if !has_explicit_return {
                        return;
                    }
                    let inferred = self.return_type_of_fn(file, func);
                    if self.is_unwrapped_return_type_undefined_void_or_any(file, func, inferred) {
                        return;
                    }
                }
                7030
            }
            _ => return,
        };
        let start = if error_node.is_some() {
            start_of_type(hir, error_node)
        } else {
            self.error_range_of_fn(file, func).0
        };
        let end = if error_node.is_some() {
            self.end_of_type_node_from(file, error_node, start)
        } else {
            match bound.fns[func.idx()].owner {
                FnOwner::Expr(e) if matches!(f.kind, FnKind::Arrow | FnKind::Expr) => {
                    self.error_end_inside_parentheses(file, e)
                }
                _ => self.end_of_name_at(file, start),
            }
        };
        self.error_at((file, start, end), code, &[]);
    }

    /// `checkSignatureDeclaration`, `checkGeneratorInstantiationAssignabilityToReturnType`: the generator type built
    /// from the iteration types of a generator function's return type annotation must be assignable to that annotation.
    pub(super) fn check_generator_return_annotation(&mut self, file: FileId, func: FnId) {
        let Some((generator, declared)) = self.generator_comparison(file, func) else {
            return;
        };
        self.note_generator_compared(file, func, generator, declared);
        let hir = self.hir(file);
        let ret = hir[func].ret;
        let start = start_of_type(hir, ret);
        let error_node = (file, start, self.end_of_type_node_from(file, ret, start));
        self.check_type_assignable_to(generator, declared, Some(error_node), None);
    }

    /// The two types that `check_generator_return_annotation` compares for `func`: the generator type, and the type of
    /// the return type annotation. `None` if it compares nothing.
    pub(super) fn generator_comparison(
        &mut self,
        file: FileId,
        func: FnId,
    ) -> Option<(TypeId, TypeId)> {
        let f = &self.hir(file)[func];
        if !f.flags.contains(Flags::GENERATOR) || f.ret.is_none() || !has_body(f) {
            return None;
        }
        let declared = self.type_from_node(file, f.ret);
        // A `void` annotation gets 2505 instead.
        if declared == TypeId::VOID {
            return None;
        }
        let protocol = if f.flags.contains(Flags::ASYNC) {
            IterationProtocol::Async
        } else {
            IterationProtocol::Sync
        };
        let generator = self.generator_instantiation_of_return_type(declared, protocol);
        Some((generator, declared))
    }

    /// True if the check of an earlier file has asked for `t`, as far as that's known: `callee` is a generator declared
    /// in such a file, and `is_asked_by_check_of_generator`. That was the first request for `t` unless one of those
    /// checks inferred the type arguments of a call of `callee` before it got to the declaration.
    pub(super) fn is_asked_by_earlier_check_of_generator(
        &mut self,
        t: TypeId,
        callee: SigId,
    ) -> bool {
        let (Some((file, func, MapperId::IDENTITY)), Some(visited)) =
            (self.sig_decl(callee), self.task.file)
        else {
            return false;
        };
        let files = self.files();
        files.rank_of_file(file) < files.rank_of_file(visited)
            && self.reports_semantic_errors(file)
            && self.is_asked_by_check_of_generator(t, file, func)
    }
}
