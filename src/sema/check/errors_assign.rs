//! Assignability errors: 2322 and the codes that replace it.
//!
//! Three things decide what's reported:
//! - The assignment site: an annotated variable, an assignment, a `return`, a default.
//! - How far the error is elaborated: to the offending property of an object literal, element of an array literal or
//!   body of an arrow function.
//! - The message: something is missing, something is in excess, or just that the type isn't assignable.

use super::context::PatternNames;
use super::decl::MissingTypeArgument;
use super::errors_iteration::ContextualParamType;
use super::explain::NOWHERE;
use super::explain_relation::{ExplainedRelation, RelationDiagnostic};
use super::relate::Relation;
use super::related::FileSpan;
use super::*;
use crate::bind::{Decl, FnOwner, Parent};
use crate::check::services::SignatureKind;
use crate::check::symbols::IterationProtocol;

/// `getImpliedConstraint`: reduces `[X] extends [Y]` to `X extends Y`, repeatedly. In tsgo's AST an element with a
/// name, a `?` or a `...` isn't a tuple type node, and neither is a `ParenthesizedType`, so unwrapping stops there. A
/// plain type node is returned as an element without any of those. `conditional` is the node that `check` and `extends`
/// are parts of.
fn unwrap_unary_tuples(
    hir: &hir::File,
    conditional: TypeNodeId,
    check: TypeNodeId,
    extends: TypeNodeId,
) -> (TupleElem, TupleElem) {
    let plain = |ty: TypeNodeId| TupleElem {
        ty,
        written: ty,
        member_type: TupleMemberType::Plain,
        name: Atom::NONE,
        form: TupleElemForm::Required,
        start: hir[ty].pos,
        end: hir[ty].end,
    };
    // True if `elem`, a part of `parent`, is just a type node.
    let is_plain = |elem: &TupleElem, parent: TypeNodeId| {
        elem.ty.is_some()
            && elem.name.is_none()
            && elem.form == TupleElemForm::Required
            && super::spans::Spans::of(hir)
                .parens_before(hir[parent].pos as usize, hir[elem.ty].pos as usize)
                .next()
                .is_none()
    };
    let (mut check, mut extends) = (plain(check), plain(extends));
    let (mut parent_of_check, mut parent_of_extends) = (conditional, conditional);
    while is_plain(&check, parent_of_check)
        && is_plain(&extends, parent_of_extends)
        && let (TypeNodeKind::Tuple(a), TypeNodeKind::Tuple(b)) =
            (hir[check.ty].kind, hir[extends.ty].kind)
        && a.len() == 1
        && b.len() == 1
    {
        (parent_of_check, parent_of_extends) = (check.ty, extends.ty);
        check = hir[a.at(0)];
        extends = hir[b.at(0)];
    }
    (check, extends)
}

/// `inReturnStatement` of `checkReturnExpression`: its `node` is a `return` statement, not a function's expression
/// body.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum InReturnStatement {
    No,
    Yes,
}

/// `inConditionalExpression` of `checkReturnExpression`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum InConditionalExpression {
    No,
    Yes,
}

impl Checker<'_, '_> {
    pub(super) fn check_assignments(&mut self, file: FileId) {
        let hir = self.hir(file);
        let bound = self.bound(file);
        self.check_literals_against_patterns(file);
        // `checkExportAssignment`: the exported expression is checked against the type of its `@type` tag.
        for &(owner, node) in &hir.jsdoc_types {
            let JsDocTypeOwner::Export(s) = owner else {
                continue;
            };
            let (StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e)) = hir[s].kind else {
                continue;
            };
            if e.is_none() || bound.is_unchecked(e.idx()) {
                continue;
            }
            let target = self.type_from_node(file, node);
            let at = self.span_of_parenthesized_expr(file, e);
            self.check_initializer(file, e, target, at);
        }
    }

    /// The comparison in `checkAssignmentOperator` for `assignment`, which is `target = value`. The reference check is
    /// in `check_plain_assignment`. `right_type` is `checkExpression(right)`, if the caller has it.
    pub(super) fn check_plain_assignment_operator(
        &mut self,
        file: FileId,
        assignment: ExprId,
        right_type: Option<TypeId>,
    ) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let ExprKind::Assign {
            op: None,
            target,
            value,
        } = hir[assignment].kind
        else {
            return;
        };
        if bound.is_unchecked(assignment.idx()) {
            return;
        }
        // `checkReferenceExpression`: only the invalid target is reported.
        if super::errors_operators::invalid_reference_code(hir, target, 2364, 2779).is_some() {
            return;
        }
        if self.is_assignment_element_with_initializer(file, assignment) {
            return;
        }
        // `{ a = 1 }` that isn't an assignment target (1312): `checkObjectLiteral` checks the initializer but not the
        // name.
        let parent = bound.parent_of_expr(assignment);
        if matches!(parent, Parent::Prop(p) if hir[p].kind == PropKind::Shorthand) {
            return;
        }
        // `checkExpression(left)`: an invalid assignment target has the error type, and anything is assignable to that.
        let left = self.type_of_expr(file, target);
        if self.is_error_type(left) {
            return;
        }
        let source = match right_type {
            Some(right_type) => right_type,
            None => self.type_of_expr(file, value),
        };
        // `undefined` assigned to a CommonJS export with more than one declaration isn't checked. The declarations
        // counted are those of the symbol the left side resolves to.
        if source.is_undefined()
            && let crate::bind::JsDeclarationKind::ExportsProperty(name) =
                crate::bind::assignment_declaration_kind(hir, assignment)
            && let ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } =
                hir.checked_kind(target)
        {
            let object = self.type_of_expr(file, obj);
            let object = self.apparent_type(object);
            if let Some((prop, _)) = self.prop_ref(object, name)
                && let PropSource::Symbol(sym) = prop.source
                && self.files().decls_of(sym).len() > 1
            {
                return;
            }
        }
        let head = self.exact_optional_head_message(file, target, source);
        self.check_assignable_with_end(
            file,
            source,
            left,
            self.start_of(file, target),
            self.end_of_expr(file, target),
            value,
            head.unwrap_or(2322),
        );
    }

    /// True if `checkDestructuringAssignment` treats the assignment `e` as a target with a default, as in `[a = 1] =
    /// x`: `e`, as written, is an element or a property value of an assignment pattern. It's checked with the pattern.
    pub(super) fn is_assignment_element_with_initializer(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut node = e;
        loop {
            // When parenthesized, it's an expression like any other: `checkReferenceAssignment`.
            if is_parenthesized(hir, node) {
                return false;
            }
            let is_pattern = node != e;
            node = match bound.parent_of_expr(node) {
                Parent::Expr(parent) if parent.is_some() => match hir[parent].kind {
                    ExprKind::Array(_) => parent,
                    ExprKind::Spread(_) if is_pattern => match bound.parent_of_expr(parent) {
                        Parent::Expr(array)
                            if array.is_some() && matches!(hir[array].kind, ExprKind::Array(_)) =>
                        {
                            array
                        }
                        _ => return false,
                    },
                    ExprKind::Assign {
                        op: None, target, ..
                    } if is_pattern => return target == node,
                    _ => return false,
                },
                Parent::Prop(p)
                    if matches!(
                        hir[p].kind,
                        PropKind::Init | PropKind::Shorthand | PropKind::Spread
                    ) =>
                {
                    let literal = bound.prop_owner[p.idx()];
                    if literal.is_none() || !matches!(hir[literal].kind, ExprKind::Object(_)) {
                        return false;
                    }
                    literal
                }
                // `checkForOfStatement`
                Parent::Stmt(head) if is_pattern && head.is_some() => {
                    return matches!(bound.parent_of_stmt(head), Parent::Stmt(owner) if owner.is_some()
                        && matches!(hir[owner].kind, StmtKind::ForOf { left, .. } if left == head));
                }
                _ => return false,
            };
        }
    }

    /// `c.checkTypeAssignableToAndOptionallyElaborate(c.checkExpressionCached(initializer), t, node, initializer, nil, nil)`
    fn check_initializer(&mut self, file: FileId, initializer: ExprId, t: TypeId, node: FileSpan) {
        let source = self.type_of_expr(file, initializer);
        if self.orders_clones_as_created() && self.compares_signatures_with(source, t) {
            self.note_signatures_resolved(file, source);
        }
        let expr = Some((file, initializer));
        self.check_type_assignable_to_and_optionally_elaborate(
            source,
            t,
            Some(node),
            expr,
            false,
            None,
            None,
        );
    }

    /// `checkVariableLikeDeclaration` for a variable, starting at "validate the initializer". `type_of_name` is what
    /// `getTypeOfSymbol` returned for a name: the type it computed, even if a resolution inside it assigned another one.
    pub(super) fn check_variable_initializer(
        &mut self,
        file: FileId,
        d: VarDeclId,
        type_of_name: Option<TypeId>,
    ) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let strict = self.p.files.options.strict_null_checks;
        let decl = &hir[d];
        if decl.ty.is_none()
            && decl.init.is_some()
            && bound.var_stmt[d.idx()].is_some()
            && matches!(hir[decl.pat].kind, PatKind::Object(_) | PatKind::Array(_))
        {
            self.check_literals_expected_by_pattern(file, decl.init);
        }
        let stmt = bound.var_stmt[d.idx()];
        if decl.init.is_none() || stmt.is_none() {
            return;
        }
        // `checkDeclarationInitializer`: if `getQuickTypeOfExpression` answers for the initializer from a signature,
        // the name's type may differ from the widened type of the cached initializer. It may also differ if the
        // initializer was checked twice (`Program::initializers_checked_twice`).
        let is_quick_type_of_signature = matches!(hir[decl.pat].kind, PatKind::Ident(_))
            && (matches!(
                hir[decl.init].kind,
                ExprKind::Call(_) | ExprKind::New(_) | ExprKind::Await(_)
            ) || self.is_initializer_checked_twice(file, decl.init));
        // FOR SPEED: without an annotation the variable's type is the widened type of the initializer, except in a
        // `for`-`of`, where it's the element type, in a `for`-`in`, and for a name whose initializer was checked twice.
        if decl.ty.is_none()
            && !is_quick_type_of_signature
            && !matches!(bound.parent_of_stmt(stmt), Parent::Stmt(p) if p.is_some() && matches!(hir[p].kind, StmtKind::ForOf { left, .. } | StmtKind::ForIn { left, .. } if left == stmt))
        {
            return;
        }
        // The only requirement on such a pattern's initializer is that it isn't nullish.
        if strict && Self::is_pattern_without_names(hir, decl.pat) {
            return;
        }
        if self.is_binding_pattern_in_ambient_or_type_node(file, decl.pat) {
            return;
        }
        let target = type_of_name.unwrap_or_else(|| self.type_of_pat(file, decl.pat));
        let target = self.convert_auto_to_any(target);
        let source = self.type_of_expr(file, decl.init);
        // `getESSymbolLikeTypeForNode`, `isValidESSymbolDeclaration`: for a `const` with an identifier name, in its own
        // statement.
        let source = match hir[decl.pat].kind {
            PatKind::Ident(name)
                if decl.kind == VarKind::Const
                    && matches!(hir[stmt].kind, StmtKind::Var(_))
                    && !matches!(bound.parent_of_stmt(stmt), Parent::Stmt(p) if p.is_some() && matches!(hir[p].kind, StmtKind::For { init, .. } if init == stmt))
                    && self.is_symbol_or_symbol_for_call(file, decl.init) =>
            {
                self.unique_symbol_of_variable(file, decl.pat, name)
            }
            _ => source,
        };
        if self.orders_clones_as_created() && self.compares_signatures_with(source, target) {
            self.note_signatures_resolved(file, source);
        }
        let at = (file, hir[decl.pat].pos, self.end_of_pat(file, decl.pat));
        self.check_type_assignable_to_and_optionally_elaborate(
            source,
            target,
            Some(at),
            Some((file, decl.init)),
            false,
            None,
            None,
        );
    }

    /// Same as `check_variable_initializer`, for a parameter.
    pub(super) fn check_parameter_initializer(
        &mut self,
        file: FileId,
        p: ParamId,
        type_of_name: Option<TypeId>,
    ) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let strict = self.p.files.options.strict_null_checks;
        let param = &hir[p];
        if param.default.is_none() || bound.param_fn[p.idx()].is_none() {
            return;
        }
        // `checkVariableLikeDeclaration`: in a function without a body a default is an error, and nothing else is
        // reported for it.
        if matches!(hir[bound.param_fn[p.idx()]].body, FnBody::None) {
            return;
        }
        if param.ty.is_none()
            && matches!(hir[param.pat].kind, PatKind::Object(_) | PatKind::Array(_))
        {
            self.check_literals_expected_by_pattern(file, param.default);
        }
        if strict && Self::is_pattern_without_names(hir, param.pat)
            || self.is_binding_pattern_in_ambient_or_type_node(file, param.pat)
        {
            return;
        }
        let target = self.param_default_target(file, p, type_of_name);
        let at = (
            file,
            param.pos.min(hir[param.pat].pos),
            self.end_of_param(file, p),
        );
        self.check_initializer(file, param.default, target, at);
    }

    /// Same as `check_variable_initializer`, for a binding element: `pat` with its `default`, which is checked against
    /// the element's type in the destructured type.
    pub(super) fn check_binding_element_initializer(
        &mut self,
        file: FileId,
        pat: PatId,
        default: ExprId,
        type_of_name: Option<TypeId>,
    ) {
        if default.is_none() || self.is_in_parameter_without_body(file, pat) {
            return;
        }
        let hir = self.hir(file);
        // The default of an element that's itself a pattern.
        if matches!(hir[pat].kind, PatKind::Object(_) | PatKind::Array(_)) {
            let is_whole_implied = self.is_initializer_expected_by_pattern(file, pat);
            self.check_literals_expected_by_pattern(file, default);
            // `getTypeFromBindingElement`: for the type implied by the whole pattern, the default is checked with the
            // type implied by its own pattern as its contextual type.
            if is_whole_implied && let Some(implied) = self.context_implied_by_pattern(file, pat) {
                self.push_contextual_type(file, default, Some(implied), false);
                self.check_literals_expected_by_pattern(file, default);
                self.pop_contextual_type();
            }
        }
        let strict = self.p.files.options.strict_null_checks;
        if self.is_binding_pattern_in_ambient_or_type_node(file, pat) {
            return;
        }
        if default.is_some()
            && !matches!(hir[pat].kind, PatKind::Missing)
            && !(strict && Self::is_pattern_without_names(hir, pat))
        {
            let target = match type_of_name {
                Some(ty) => ty,
                None => self.type_of_pat(file, pat),
            };
            let at = (file, hir[pat].pos, self.end_of_pat(file, pat));
            self.check_initializer(file, default, target, at);
        }
    }

    /// Same as `check_variable_initializer`, for a class property.
    pub(super) fn check_property_initializer(
        &mut self,
        file: FileId,
        m: MemberId,
        type_of_name: Option<TypeId>,
    ) {
        let hir = self.hir(file);
        let strict = self.p.files.options.strict_null_checks;
        let member = &hir[m];
        if member.kind != MemberKind::Property || member.init.is_none() {
            return;
        }
        // `bindClassLikeDeclaration`: a static `prototype` is a declaration of the class's `prototype` symbol, whose
        // type is `getTypeOfPrototypeProperty` whatever the annotation.
        if member.flags.contains(Flags::STATIC)
            && !member.flags.contains(Flags::ACCESSOR)
            && member.key == PropKey::Name(known::prototype)
            && let crate::bind::MemberOwner::Class(c) = self.bound(file).member_owner[m.idx()]
        {
            let symbol = self.symbol_of_member(file, m);
            let own = Some((file, crate::bind::Decl::Member(m)));
            let class = self.class_sym(file, c);
            let constructor = self.type_of_symbol(class);
            if self.files().value_declaration(symbol) == own
                && let Some(target) = self.type_of_property(constructor, known::prototype)
            {
                let at = (file, member.name_pos, self.end_of_member_name(file, m));
                self.check_initializer(file, member.init, target, at);
            }
            return;
        }
        // The initializer of `symbol.ValueDeclaration` is compared with `getTypeOfSymbol`, which is
        // `getTypeOfAccessors` for a property that shares its symbol with accessors.
        if self.bound(file).member_symbol[m.idx()].is_some() {
            let symbol = self.symbol_of_member(file, m);
            let target = match member.key {
                PropKey::Computed(_) => self.type_shared_with_late_accessors(file, m, symbol),
                _ if self.is_shared_with_accessors(file, m, symbol) => {
                    Some(self.type_of_symbol(symbol))
                }
                _ => None,
            };
            if let Some(target) = target {
                let at = (file, member.name_pos, self.end_of_member_name(file, m));
                self.check_initializer(file, member.init, target, at);
                return;
            }
        }
        if member.ty.is_none() {
            // FOR SPEED: as in `check_variable_initializer`, the type of the property is the widened type of the
            // initializer unless `getQuickTypeOfExpression` answers for it from a signature.
            if let Some(target) = type_of_name
                && (matches!(
                    hir[member.init].kind,
                    ExprKind::Call(_) | ExprKind::New(_) | ExprKind::Await(_)
                ) || self.is_initializer_checked_twice(file, member.init))
                && self.is_value_declaration_of_member(file, m)
            {
                let at = (file, member.name_pos, self.end_of_member_name(file, m));
                self.check_initializer(file, member.init, target, at);
            }
            return;
        }
        let declared = self.type_from_node(file, member.ty);
        // `getTypeOfSymbol`: `addOptionalityEx(declaredType, isProperty, isOptional)`, which isn't the annotated type.
        // `getTypeOfAccessors` uses the annotation of an `accessor` field unchanged.
        let is_optional = strict
            && member.flags.contains(Flags::OPTIONAL)
            && !member.flags.contains(Flags::ACCESSOR);
        let target = if is_optional {
            self.optional_property(declared)
        } else {
            declared
        };
        let at = (file, member.name_pos, self.end_of_member_name(file, m));
        self.check_initializer(file, member.init, target, at);
    }

    /// True if `symbol` is the symbol of accessors too, and `m` is its value declaration.
    fn is_shared_with_accessors(&self, file: FileId, m: MemberId, symbol: Sym) -> bool {
        let flags = self.files().flags(symbol);
        flags.contains(SymFlags::PROPERTY)
            && flags.intersects(SymFlags::ACCESSOR)
            && self.files().value_declaration(symbol) == Some((file, crate::bind::Decl::Member(m)))
    }

    /// `getTypeOfSymbol` of the symbol that `m`, a member of a class, shares with accessors of the same late-bound name.
    /// `None` if there are none, or if `m` isn't its value declaration.
    #[inline(never)]
    fn type_shared_with_late_accessors(
        &mut self,
        file: FileId,
        m: MemberId,
        symbol: Sym,
    ) -> Option<TypeId> {
        let crate::bind::MemberOwner::Class(c) = self.bound(file).member_owner[m.idx()] else {
            return None;
        };
        if !self.may_have_accessors(file, c) {
            return None;
        }
        let (flags, value_declaration, _) = self.merged_symbol_of_property(symbol);
        if !flags.contains(SymFlags::PROPERTY)
            || !flags.intersects(SymFlags::ACCESSOR)
            || value_declaration != Some((file, crate::bind::Decl::Member(m)))
        {
            return None;
        }
        let member = &self.hir(file)[m];
        let name = self.member_name(file, member.key)?;
        let class = self.class_sym(file, c);
        let holder = match member.flags.contains(Flags::STATIC) {
            true => self.type_of_symbol(class),
            false => self.declared_type(class),
        };
        self.type_of_property(holder, name)
    }

    /// False if neither `c` nor another declaration of its symbol has an accessor.
    fn may_have_accessors(&self, file: FileId, c: ClassId) -> bool {
        if let Some((of, class, known)) = self.last_class_with_late_property.get()
            && (of, class) == (file, c)
        {
            return known;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        let symbol = bound.symbol(bound.class_symbol[c.idx()]);
        let mut members = hir[c].members.iter().map(|m| &hir[m]);
        let found = symbol.flags.contains(SymFlags::MERGED)
            || symbol.decls.len() > 1
            || members.any(|it| {
                matches!(it.kind, MemberKind::Getter | MemberKind::Setter)
                    || it.flags.contains(Flags::ACCESSOR)
            });
        self.last_class_with_late_property
            .set(Some((file, c, found)));
        found
    }

    /// See `Program::initializers_checked_twice`.
    fn is_initializer_checked_twice(&self, file: FileId, initializer: ExprId) -> bool {
        (self.p.has_initializers_checked_twice).load(std::sync::atomic::Ordering::Relaxed)
            && (self.p.initializers_checked_twice)
                .get(&self.task, &(file, initializer))
                .is_some()
    }

    /// `node == symbol.ValueDeclaration()` for the class member `m`.
    fn is_value_declaration_of_member(&mut self, file: FileId, m: MemberId) -> bool {
        let symbol = self.symbol_of_member(file, m);
        self.files().value_declaration(symbol) == Some((file, crate::bind::Decl::Member(m)))
    }

    /// True if `pat` is, or is part of, a parameter of a function without a body.
    pub(super) fn is_in_parameter_without_body(&self, file: FileId, mut pat: PatId) -> bool {
        use crate::bind::PatParent;
        let (hir, bound) = (self.hir(file), self.bound(file));
        loop {
            match bound.pat_parent[pat.idx()] {
                PatParent::Prop(outer, _) | PatParent::Elem(outer, _) => pat = outer,
                PatParent::Param(p) => {
                    let func = bound.param_fn[p.idx()];
                    return func.is_some() && matches!(hir[func].body, FnBody::None);
                }
                PatParent::Var(_) | PatParent::None => return false,
            }
        }
    }

    /// The type `checkVariableLikeDeclaration` compares the default of parameter `p` with. For `type_of_name`, see
    /// `check_variable_initializer`.
    fn param_default_target(
        &mut self,
        file: FileId,
        p: ParamId,
        type_of_name: Option<TypeId>,
    ) -> TypeId {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let param = &hir[p];
        let is_optional = param.flags.contains(Flags::OPTIONAL);
        // `bindParameter` declares the property last, so that's the node's symbol.
        if param.flags.contains(Flags::PARAMETER_PROPERTY) {
            let declaration = Decl::ParameterProperty(p);
            let property = bound.symbol_of_declaration(declaration);
            if property.is_some() && bound.symbol(property).flags.intersects(SymFlags::ACCESSOR) {
                let property = self.files().sym(file, property);
                if self.files().value_declaration(property) == Some((file, declaration)) {
                    return self.type_of_symbol(property);
                }
            }
        }
        if param.ty.is_some() {
            let declared = self.type_from_node(file, param.ty);
            // `addOptionalityEx`: a `?` adds `undefined`. A default without a `?` doesn't.
            return if is_optional {
                self.optional(declared)
            } else {
                declared
            };
        }
        // Resolving the parameter also resolves the enclosing call, which checks the function.
        let resolved = type_of_name.unwrap_or_else(|| self.type_of_pat(file, param.pat));
        let func = bound.param_fn[p.idx()];
        if !matches!(hir[param.pat].kind, PatKind::Object(_) | PatKind::Array(_)) {
            return resolved;
        }
        // A binding pattern is compared with `getWidenedTypeForVariableLikeDeclaration`, not with a symbol's type. The
        // adjustments of `assignContextualParameterTypes` and `assignParameterType` only reach the symbol's type.
        let index = (p.0 - hir[func].params.start) as usize;
        let (ContextualParamType::AsChecked(ty) | ContextualParamType::Instantiated(ty)) =
            self.contextual_param_type_at_check(file, func, index)
        else {
            return resolved;
        };
        let ty = if is_optional { self.optional(ty) } else { ty };
        self.widened_for_declaration(ty, None)
    }

    /// `needCheckWidenedType` of `checkVariableLikeDeclaration`: true for a pattern in which no element has a name.
    pub(super) fn is_pattern_without_names(hir: &hir::File, pat: PatId) -> bool {
        match hir[pat].kind {
            PatKind::Object(props) => props.is_empty(),
            PatKind::Array(elems) => elems
                .iter()
                .all(|e| matches!(hir[hir[e].pat].kind, PatKind::Missing)),
            _ => false,
        }
    }

    /// `getAnnotatedAccessorType` of the setter that shares its symbol with `getter`: the annotated type of its
    /// parameter.
    pub(super) fn annotated_setter_type(&mut self, file: FileId, getter: FnId) -> Option<TypeId> {
        let (file, setter) = self.sibling_accessor(file, getter, FnKind::Setter)?;
        let hir = self.hir(file);
        let node = hir[setter].effective_set_accessor_type_annotation_node(hir);
        node.is_some().then(|| self.type_from_node(file, node))
    }

    /// `checkAssertionDeferred`: reports 2352 for `x as T` when neither type is comparable to the other.
    pub(super) fn check_assertion_deferred(
        &mut self,
        file: FileId,
        e: ExprId,
        expr: ExprId,
        ty: TypeNodeId,
    ) {
        let hir = self.hir(file);
        let actual = self.type_of_expr(file, expr);
        let asserted = self.type_from_node(file, ty);
        let actual = self.base_of_literal(actual);
        let widened = self.widened(actual);
        if self.is_comparable(asserted, widened) {
            return;
        }
        let actual = self.regular_type_of_object_literal(actual);
        if self.is_comparable(actual, asserted) {
            return;
        }
        // For a JSDoc type assertion the error node is the type node.
        let (at, end) = if hir.is_in_jsdoc(hir[ty].pos) {
            let start = start_of_type(hir, ty);
            (start, self.end_of_type_node_from(file, ty, start))
        } else {
            (
                self.start_inside_parentheses(file, e),
                self.end_inside_parentheses(file, e),
            )
        };
        self.check_type_comparable_to(actual, asserted, Some((file, at, end)), Some(2352));
    }

    /// `checkObjectLiteral`, `contextualTypeHasPattern`: reports 2353 for a property of an object literal that the
    /// destructuring pattern it's assigned to doesn't bind.
    fn check_literals_against_patterns(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `getContextualTypeForAssignmentExpression`: the right-hand side's contextual type is the type of the
        // destructuring pattern.
        let by_kind = self.exprs_by_kind(file);
        for &assignment in by_kind.of(ExprTag::Assign) {
            let i = assignment.idx();
            let ExprKind::Assign {
                op: None | Some(BinOp::And | BinOp::Or | BinOp::Nullish),
                target,
                value,
            } = hir.exprs[i].kind
            else {
                continue;
            };
            if bound.is_unchecked(i)
                || !matches!(hir[target].kind, ExprKind::Object(_) | ExprKind::Array(_))
                || self.is_never_checked(hir.exprs[i].pos)
            {
                continue;
            }
            self.check_literals_expected_by_pattern(file, value);
        }
    }

    /// True if the type implied by the whole pattern that contains `pat` is computed as its initializer's contextual
    /// type (`getContextualTypeForInitializerExpression`): there's no other contextual type, and the initializer is a
    /// literal, which requests one.
    fn is_initializer_expected_by_pattern(&mut self, file: FileId, mut pat: PatId) -> bool {
        use crate::bind::PatParent;
        let (hir, bound) = (self.hir(file), self.bound(file));
        let is_literal = |e: ExprId| {
            e.is_some() && matches!(hir[e].kind, ExprKind::Object(_) | ExprKind::Array(_))
        };
        loop {
            match bound.pat_parent[pat.idx()] {
                PatParent::Prop(outer, _) | PatParent::Elem(outer, _) => pat = outer,
                PatParent::Var(d) => return hir[d].ty.is_none() && is_literal(hir[d].init),
                PatParent::Param(p) => {
                    let func = bound.param_fn[p.idx()];
                    return hir[p].ty.is_none()
                        && is_literal(hir[p].default)
                        && func.is_some()
                        && self
                            .contextual_param_type(
                                file,
                                func,
                                (p.0 - hir[func].params.start) as usize,
                            )
                            .is_none();
                }
                PatParent::None => return false,
            }
        }
    }

    /// Checks the object literals in `e` that receive the contextual type of `e` unchanged (`getContextualType`):
    /// through literals, `?:`, `&&`, `,` and the left operand of `||` and `??`, and into an immediately invoked
    /// function. A type that a call infers from its contextual type is widened (`getCovariantInference`) and is no
    /// longer a pattern type.
    fn check_literals_expected_by_pattern(&mut self, file: FileId, e: ExprId) {
        if e.is_none() {
            return;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        match hir[e].kind {
            ExprKind::Object(props) => {
                self.check_literal_against_pattern(file, e, props);
                for p in props.iter() {
                    if matches!(hir[p].kind, PropKind::Init | PropKind::Spread) {
                        self.check_literals_expected_by_pattern(file, hir[p].value);
                    }
                }
            }
            ExprKind::Array(items) => {
                for item in hir.ids(items) {
                    self.check_literals_expected_by_pattern(file, item);
                }
            }
            ExprKind::Cond { branches, .. } => {
                let Branches { yes, no } = hir.branches(branches);
                self.check_literals_expected_by_pattern(file, yes);
                self.check_literals_expected_by_pattern(file, no);
            }
            ExprKind::Binary {
                op: BinOp::And | BinOp::Comma,
                right: x,
                ..
            }
            | ExprKind::Binary {
                op: BinOp::Or | BinOp::Nullish,
                left: x,
                ..
            }
            | ExprKind::NonNull(x)
            | ExprKind::AsConst(x) => self.check_literals_expected_by_pattern(file, x),
            // `getContextualReturnType`, `GetImmediatelyInvokedFunctionExpression`
            ExprKind::Call(c) => {
                let ExprKind::Fn(func) = hir[hir[c].callee].kind else {
                    return;
                };
                match hir[func].body {
                    FnBody::Expr(body) => self.check_literals_expected_by_pattern(file, body),
                    _ => {
                        for s in bound.ids(bound.fns[func.idx()].returns) {
                            if let StmtKind::Return(returned) = hir[s].kind {
                                self.check_literals_expected_by_pattern(file, returned);
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }

    /// Checks the literal `e`, if its contextual type is the type implied by a pattern.
    fn check_literal_against_pattern(&mut self, file: FileId, e: ExprId, props: Span<PropId>) {
        let hir = self.hir(file);
        let Some(context) = self.apparent_type_of_contextual_type(file, e, ContextFlags::empty())
        else {
            return;
        };
        if self.pattern_of_type(context) != Some(PatternNames::AllKnown) {
            return;
        }
        let Some(members) = self.members(context) else {
            return;
        };
        // A rest element accepts any property.
        if self
            .structured(members)
            .index_infos()
            .iter()
            .any(|info| info.key == TypeId::STRING)
        {
            return;
        }
        for p in props.iter() {
            let prop = &hir[p];
            if !matches!(
                prop.kind,
                PropKind::Init | PropKind::Shorthand | PropKind::Method
            ) {
                continue;
            }
            if prop.key == PropKey::None {
                continue;
            }
            // `getSymbolOfDeclaration`
            let name = self.declared_member_name(file, prop.key);
            // `getPropertyOfType`: the properties common to all objects are included.
            if !name.is_some_and(|name| self.property_in_type(context, &members, name).is_some()) {
                let end = self.end_of_prop_name(file, p);
                self.error_at(
                    (file, prop.pos, end),
                    2353,
                    &[
                        Arg::Bytes(&self.source_text(file, prop.pos, end)),
                        Arg::Type(context),
                    ],
                );
            }
        }
    }

    /// `symbol.ValueDeclaration` of the symbol the name `pat` declares.
    pub(super) fn value_declaration_of_variable_name(
        &self,
        file: FileId,
        pat: PatId,
    ) -> (FileId, PatId) {
        use crate::bind::Decl;
        let id = self.bound(file).pat_symbol[pat.idx()];
        if id.is_none() {
            return (file, pat);
        }
        match self.files().value_declaration(self.files().sym(file, id)) {
            Some((of, Decl::Var(name) | Decl::Param(name))) => (of, name),
            _ => (file, pat),
        }
    }

    /// FOR SPEED: true if `check_type_reference_or_import` has run for `node` since `check_file` began, reported
    /// nothing, and read nothing provisional. A type node in an expression is checked by `precheck_type_node` and again
    /// by the walk.
    #[inline]
    fn is_type_reference_checked(&self, file: FileId, node: TypeNodeId) -> bool {
        let (of, bits) = &self.checked_type_references;
        *of == Some(file)
            && (bits.get(node.idx() / 64)).is_some_and(|word| word >> (node.idx() % 64) & 1 != 0)
    }

    fn note_type_reference_checked(&mut self, file: FileId, node: TypeNodeId) {
        if self.task.file != Some(file) {
            return;
        }
        let (of, bits) = &mut self.checked_type_references;
        if *of != Some(file) {
            *of = Some(file);
            bits.clear();
        }
        let at = node.idx() / 64;
        if bits.len() <= at {
            bits.resize(at + 1, 0);
        }
        bits[at] |= 1 << (node.idx() % 64);
    }

    /// `checkTypeReferenceOrImport`
    pub(super) fn check_type_reference_or_import(&mut self, file: FileId, node: TypeNodeId) {
        if self.is_type_reference_checked(file, node) {
            return;
        }
        let before = (self.reported.len(), self.taints, self.non_cacheable_mark());
        let hir = self.hir(file);
        let referenced = self.type_from_node(file, node);
        // `getTypeParametersForTypeReferenceOrImport`
        let (args, sym) = match hir[node].kind {
            TypeNodeKind::Ref { name, args } if !args.is_empty() => {
                if self
                    .get_intended_type_from_jsdoc_type_reference(file, node)
                    .is_some()
                {
                    return;
                }
                // `getResolvedSymbolOrNil`
                let scope = self.bound(file).type_scope[node.idx()];
                (
                    args,
                    self.resolve_type_reference_name(file, scope, name, true),
                )
            }
            TypeNodeKind::Import {
                args,
                is_typeof: false,
                ..
            } if !args.is_empty() => {
                let symbol = self.resolve_import_type(file, node, false);
                (args, symbol.and_then(|it| self.resolve_symbol(it).symbol()))
            }
            _ => return,
        };
        if let Some(sym) = sym
            && !self.is_error_type(referenced)
        {
            let type_parameters = self.type_params_of_symbol(sym);
            self.check_type_argument_constraints(file, args, &type_parameters, None);
        }
        if before == (self.reported.len(), self.taints, self.non_cacheable_mark())
            && self.serialization_level == 0
        {
            self.note_type_reference_checked(file, node);
        }
    }

    /// `checkTypeArgumentConstraints`: 2344, or a more specific error. `sig` is the signature that has
    /// `type_parameters` (see `outer_mapper_of_sig`), or `None` for a type's type parameters.
    fn check_type_argument_constraints(
        &mut self,
        file: FileId,
        nodes: IdList<TypeNodeId>,
        type_parameters: &[TypeId],
        sig: Option<SigId>,
    ) -> bool {
        let hir = self.hir(file);
        let outer = sig.map_or(MapperId::IDENTITY, |sig| self.outer_mapper_of_sig(sig));
        let mut effective: Option<(Vec<TypeId>, MapperId)> = None;
        let mut result = true;
        for (i, &type_parameter) in type_parameters.iter().enumerate() {
            let Some(constraint) = self.constraint_of_type_param(type_parameter) else {
                continue;
            };
            if !result {
                continue;
            }
            let (type_arguments, mapper) = effective.get_or_insert_with(|| {
                // `getEffectiveTypeArguments`
                let actual = self.types_from_nodes(file, nodes);
                let missing = MissingTypeArgument::in_file(hir);
                let filled = match sig {
                    Some(sig) => self.fill_sig_type_args_as(sig, type_parameters, &actual, missing),
                    None => self.fill_type_args_as(type_parameters, &actual, missing),
                };
                let mapper = self.mapper_from(type_parameters, &filled);
                (filled, mapper)
            });
            let (argument, mapper) = (type_arguments[i], *mapper);
            let constraint = self.with_outer_type_arguments(type_parameter, constraint, outer);
            let constraint = self.instantiate(constraint, mapper);
            // A default has no node, and nothing is reported for it.
            let error_node = (i < nodes.len()).then(|| {
                let node: TypeNodeId = hir.id_at(nodes, i);
                let start = start_of_type(hir, node);
                (file, start, self.end_of_type_node_from(file, node, start))
            });
            result = self.check_type_assignable_to(argument, constraint, error_node, Some(2344));
        }
        result
    }

    /// `checkClassLikeDeclaration`: the type arguments of `extends Base<Args>`, checked against each construct
    /// signature of `Base` that accepts that many.
    pub(super) fn check_type_arguments_of_base(&mut self, file: FileId, class: ClassId, sym: Sym) {
        let nodes = self.hir(file)[class].extends_args;
        if nodes.is_empty() || self.base_types(sym).is_empty() {
            return;
        }
        let constructor = self.base_constructor_type_of_class(sym);
        let apparent = self.apparent_type(constructor);
        // `getConstructorsForTypeArguments`
        for sig in self.signatures(apparent, SignatureKind::Construct) {
            let type_parameters = self.sig_type_params(sig);
            if nodes.len() < self.min_type_argument_count(&type_parameters)
                || nodes.len() > type_parameters.len()
            {
                continue;
            }
            if !self.check_type_argument_constraints(file, nodes, &type_parameters, Some(sig)) {
                return;
            }
        }
    }

    /// `checkMappedType`: reports 2322 unless the name type, or without one the constraint type, is a key type.
    pub(super) fn check_mapped_type_keys(&mut self, file: FileId, m: MappedId) {
        let hir = self.hir(file);
        let (at, ty) = if hir[m].name_ty.is_some() {
            (hir[m].name_ty, self.type_from_node(file, hir[m].name_ty))
        } else {
            // `getConstraintTypeFromMappedType`: the error type if the constraint is circular.
            let param = self.type_param(file, hir[m].param);
            let Some(constraint) = self.constraint_of_type_param(param) else {
                return;
            };
            (hir[hir[m].param].constraint, constraint)
        };
        let keys = self.union(&[TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL]);
        if at.is_some() && !self.is_assignable(ty, keys) {
            let start = start_of_type(hir, at);
            let error_node = (file, start, self.end_of_type_node_from(file, at, start));
            self.check_type_assignable_to(ty, keys, Some(error_node), None);
        }
    }

    /// The type node that contains `node`: `node.Parent`, skipping a parameter, a member, a type parameter or a named
    /// element. Returns `NONE` if no type node contains it.
    pub(super) fn type_node_parent(hir: &hir::File, node: TypeNodeId) -> TypeNodeId {
        let mut above = hir.parent(hir.node(node));
        loop {
            match hir.data(above) {
                NodeData::Type(parent) => return parent,
                NodeData::Param(_)
                | NodeData::Member(_)
                | NodeData::TypeParam(_)
                | NodeData::TupleElem(_)
                | NodeData::Part(..) => above = hir.parent(above),
                _ => return TypeNodeId::NONE,
            }
        }
    }

    /// `getConditionalFlowTypeOfType`
    pub(super) fn conditional_flow_type_of_type(
        &mut self,
        file: FileId,
        ty: TypeId,
        mut node: TypeNodeId,
    ) -> TypeId {
        if !self.files().has_conditional_or_mapped_type(file) {
            return ty;
        }
        let hir = self.hir(file);
        let is_variable = self.is_type_variable(ty);
        let mut constraints: Vec<TypeId> = Vec::new();
        let (mut below, mut covariant) = (hir.node(node), true);
        let mut steps = 0;
        loop {
            // Few nodes are nested this deeply. In a chain of `A extends B ? C : ...` every node is, and walking from
            // each of them to the statement takes quadratic time.
            if steps == Self::MAX_FLOW_TYPE_STEPS {
                let skip = self.skip_ancestors_without_flow_constraint(file, below, node);
                below = skip.below;
                covariant ^= skip.flips_variance;
                if skip.node.is_some() {
                    node = skip.node;
                }
            } else {
                steps += 1;
            }
            let above = hir.parent(below);
            let parent = match hir.data(above) {
                NodeData::Type(parent) => parent,
                NodeData::Stmt(_) | NodeData::File | NodeData::None => break,
                data => {
                    covariant ^= matches!(data, NodeData::Param(_));
                    below = above;
                    continue;
                }
            };
            if let TypeNodeKind::Cond {
                check,
                extends,
                yes,
                ..
            } = hir[parent].kind
                && yes == node
                && (is_variable || covariant)
                && let Some(constraint) = self.implied_constraint(file, ty, parent, check, extends)
            {
                constraints.push(constraint);
            }
            if is_variable
                && let TypeNodeKind::Mapped(m) = hir[parent].kind
                && self.non_distributed(ty) == self.type_param(file, hir[m].param)
                && let Some((_, constraint)) = self.mapped_key_flow_constraint(file, parent, node)
            {
                constraints.push(constraint);
            }
            (node, below) = (parent, above);
        }
        if constraints.is_empty() {
            return ty;
        }
        let constraint = self.intersection(&constraints);
        self.substitution_type(ty, constraint)
    }

    /// How many ancestors `conditional_flow_type_of_type` visits before it starts to skip.
    const MAX_FLOW_TYPE_STEPS: u32 = 16;

    /// Follows the ancestors of `start` for as long as `conditional_flow_type_of_type` has nothing to do at them but
    /// to go on: up to the true branch of a conditional type, a child of a mapped type, or a child of the statement.
    /// `node` is the type node that `start` is or that the walk passed last. The result is remembered for every node on
    /// the way.
    fn skip_ancestors_without_flow_constraint(
        &mut self,
        file: FileId,
        start: Node,
        mut node: TypeNodeId,
    ) -> FlowTypeSkip {
        let hir = self.hir(file);
        let mut passed: Vec<Node> = Vec::new();
        let mut below = start;
        let mut skip = loop {
            if let Some(&known) = self.flow_type_skips.get(&(file, below)) {
                break known;
            }
            let above = hir.parent(below);
            let is_passed = match hir.data(above) {
                NodeData::Stmt(_) | NodeData::File | NodeData::None => false,
                NodeData::Type(parent) => {
                    let child = std::mem::replace(&mut node, parent);
                    match hir[parent].kind {
                        TypeNodeKind::Cond { yes, .. } => yes != child,
                        TypeNodeKind::Mapped(_) => false,
                        _ => true,
                    }
                }
                _ => true,
            };
            if !is_passed {
                break FlowTypeSkip {
                    below,
                    node: TypeNodeId::NONE,
                    flips_variance: false,
                };
            }
            passed.push(below);
            below = above;
        };
        for &below in passed.iter().rev() {
            match hir.data(hir.parent(below)) {
                NodeData::Type(parent) if skip.node.is_none() => skip.node = parent,
                NodeData::Param(_) => skip.flips_variance ^= true,
                _ => {}
            }
            self.flow_type_skips.insert((file, below), skip);
        }
        skip
    }

    /// The mapped type arm of `getConditionalFlowTypeOfType`. If `node` is the template `X` of the mapped type
    /// `parent`, which has no `as` clause and whose keys are those of a type parameter `T`
    /// (`getHomomorphicTypeVariable`), and the constraint of `T` is arrays and tuples only, returns `K` and the
    /// constraint `number | `${number}`` that `K` has inside `X`.
    fn mapped_key_flow_constraint(
        &mut self,
        file: FileId,
        parent: TypeNodeId,
        node: TypeNodeId,
    ) -> Option<(TypeId, TypeId)> {
        let hir = self.hir(file);
        let TypeNodeKind::Mapped(m) = hir[parent].kind else {
            return None;
        };
        if hir[m].ty != node || hir[m].name_ty.is_some() {
            return None;
        }
        let source = self.homomorphic_type_variable(file, parent, MapperId::IDENTITY)?;
        let constraint = self.constraint_of_type_param(source)?;
        // `everyType` applies the predicate to `never` itself, which has no parts.
        if constraint.is_never()
            || !self
                .parts(constraint)
                .iter()
                .all(|&t| self.is_array_or_tuple(t))
        {
            return None;
        }
        let numeric_string = self.template_type(&[known::empty, known::empty], &[TypeId::NUMBER]);
        let index = self.union(&[TypeId::NUMBER, numeric_string]);
        Some((self.type_param(file, hir[m].param), index))
    }

    /// `getImpliedConstraint` for `CheckType` and `ExtendsType` of the node `conditional`.
    fn implied_constraint(
        &mut self,
        file: FileId,
        ty: TypeId,
        conditional: TypeNodeId,
        check: TypeNodeId,
        extends: TypeNodeId,
    ) -> Option<TypeId> {
        let (check, extends) = unwrap_unary_tuples(self.hir(file), conditional, check, extends);
        let checked = self.type_from_tuple_element(file, check);
        (self.actual_type_variable(checked) == self.actual_type_variable(ty))
            .then(|| self.type_from_tuple_element(file, extends))
    }

    /// `getTypeFromTypeNode` of a tuple element: `getTypeFromOptionalTypeNode`, `getTypeFromRestTypeNode`,
    /// `getTypeFromNamedTupleTypeNode`.
    pub(super) fn type_from_tuple_element(&mut self, file: FileId, elem: TupleElem) -> TypeId {
        if elem.has_dots() {
            let element = super::errors_type_nodes::rest_element_type_node(self.hir(file), &elem);
            return self.type_from_node(file, element.unwrap_or(elem.ty));
        }
        let ty = self.type_from_node(file, elem.ty);
        if elem.is_optional() {
            self.optional_property(ty)
        } else {
            ty
        }
    }

    /// `IsJSDocTypeAssertion`: the parenthesized expression that a `@type` tag turns into a type assertion, if `e` is
    /// that assertion. `getEffectiveCheckNode` stops at it (`OEKExcludeJSDocTypeAssertion`).
    pub(super) fn range_of_jsdoc_type_assertion(
        &self,
        file: FileId,
        e: ExprId,
    ) -> Option<(u32, u32)> {
        let hir = self.hir(file);
        match hir[e].kind {
            ExprKind::As { ty, .. } if hir.is_in_jsdoc(hir[ty].pos) => {}
            ExprKind::AsConst(operand) if hir.is_reparsed_const_assertion(e, operand) => {}
            _ => return None,
        }
        hir::parentheses_around(hir, e).first().map(|p| (p.1, p.2))
    }

    /// `GetErrorRangeForNode` for `e`, the result of `getEffectiveCheckNode`. Its enclosing parentheses aren't part of
    /// it, except those of a JSDoc type assertion.
    pub(super) fn span_of_effective_check_node(&self, file: FileId, e: ExprId) -> FileSpan {
        match self.range_of_jsdoc_type_assertion(file, e) {
            Some((open, end)) => (file, open, end),
            None => self.span_of_expr(file, e),
        }
    }

    /// `checkReturnStatement` for the `return e` at `s` in `container`: 2408, 2409, or the returned type isn't
    /// assignable.
    pub(super) fn check_return_statement(
        &mut self,
        file: FileId,
        s: StmtId,
        container: FnId,
        e: ExprId,
    ) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `GetErrorRangeForNode`: the keyword.
        let node = (file, hir[s].start, hir[s].start + b"return".len() as u32);
        let return_type = self.return_type_of_fn(file, container);
        if e.is_none() && !self.reports_null_checks(file) && !return_type.is_never() {
            if hir[container].kind != FnKind::Constructor
                && self.module_options(file).no_implicit_returns
                && !self.is_unwrapped_return_type_undefined_void_or_any(
                    file,
                    container,
                    return_type,
                )
            {
                self.error_at(node, 7030, &[]);
            }
            return;
        }
        match hir[container].kind {
            FnKind::Setter => {
                if e.is_some() {
                    self.error_at(node, 2408, &[]);
                }
            }
            // The value a constructor returns replaces the instance.
            FnKind::Constructor => {
                if e.is_some()
                    && let FnOwner::Member(m) = bound.fns[container.idx()].owner
                    && let crate::bind::MemberOwner::Class(c) = bound.member_owner[m.idx()]
                {
                    let sym = self.files().sym(file, bound.class_symbol[c.idx()]);
                    let instance = self.declared_type(sym);
                    let ty = self.type_of_expr(file, e);
                    if !self.check_type_assignable_to_and_optionally_elaborate(
                        ty,
                        instance,
                        Some(node),
                        Some((file, e)),
                        false,
                        None,
                        None,
                    ) {
                        self.error_at(node, 2409, &[]);
                    }
                }
            }
            _ => {
                // `getReturnTypeFromAnnotation` is only the test. The target is the resolved return type, which is
                // `any` after a circular annotation.
                if self.return_type_from_annotation(file, container).is_some() {
                    let expected = self.unwrap_return_type(file, container, return_type);
                    self.check_return_expression(
                        file,
                        container,
                        expected,
                        node,
                        InReturnStatement::Yes,
                        e,
                        InConditionalExpression::No,
                    );
                }
            }
        }
    }

    /// `checkFunctionExpressionOrObjectLiteralMethodDeferred` for a function whose body is the expression `body`.
    pub(super) fn check_returned_body(&mut self, file: FileId, container: FnId, body: ExprId) {
        if let Some(declared) = self.return_type_from_annotation(file, container) {
            let expected = self.unwrap_return_type(file, container, declared);
            let node = (
                file,
                self.start_of(file, body),
                self.end_of_expr(file, body),
            );
            self.check_return_expression(
                file,
                container,
                expected,
                node,
                InReturnStatement::No,
                body,
                InConditionalExpression::No,
            );
        }
    }

    /// `getReturnTypeFromAnnotation`: a constructor must return an instance of its class. A getter without an
    /// annotation uses its setter's parameter type, and any other function uses the signature of its `@type` tag.
    pub(super) fn return_type_from_annotation(&mut self, file: FileId, f: FnId) -> Option<TypeId> {
        let func = &self.hir(file)[f];
        if func.kind == FnKind::Constructor
            && let FnOwner::Member(m) = self.bound(file).fns[f.idx()].owner
            && let crate::bind::MemberOwner::Class(class) = self.bound(file).member_owner[m.idx()]
        {
            let sym = self.class_sym(file, class);
            return Some(self.declared_type(sym));
        }
        if func.ret.is_some() {
            Some(self.type_from_node(file, func.ret))
        } else if func.kind == FnKind::Getter {
            self.annotated_setter_type(file, f)
        } else {
            self.return_type_of_full_signature(file, f)
        }
    }

    /// `unwrapReturnType` of the declared return type of `f`. If there's nothing to unwrap, the result is the error
    /// type, and anything is assignable to that.
    pub(super) fn unwrap_return_type(&mut self, file: FileId, f: FnId, declared: TypeId) -> TypeId {
        let flags = self.hir(file)[f].flags;
        let is_async = flags.contains(Flags::ASYNC);
        if !flags.contains(Flags::GENERATOR) {
            return if is_async {
                self.awaited_no_alias(declared).unwrap_or(TypeId::ERROR)
            } else {
                declared
            };
        }
        // `IterationUseAsyncGeneratorReturnType`: `[Symbol.iterator]` isn't consulted for an async generator's return
        // type.
        if is_async {
            let apparent = self.apparent_type(declared);
            if self
                .type_of_property(apparent, known::sym_async_iterator)
                .is_none()
                && self.type_of_property(apparent, known::next).is_none()
            {
                return TypeId::ERROR;
            }
        }
        match self.iteration_types(declared, IterationProtocol::of(flags)) {
            // If awaiting it is an error, the declared type is used.
            Some(t) if is_async => {
                let returned = self.map_type(t.returned, |c, m| c.awaited_argument(m).unwrap_or(m));
                self.awaited_no_alias(returned).unwrap_or(declared)
            }
            Some(t) => t.returned,
            None => TypeId::ERROR,
        }
    }

    /// `checkReturnExpression`. `node` is the `return` statement or the expression body. `e` is `NONE` if nothing is
    /// returned.
    fn check_return_expression(
        &mut self,
        file: FileId,
        container: FnId,
        expected: TypeId,
        node: FileSpan,
        in_return_statement: InReturnStatement,
        e: ExprId,
        in_conditional_expression: InConditionalExpression,
    ) {
        let hir = self.hir(file);
        if e.is_none() {
            self.check_type_assignable_to(TypeId::UNDEFINED, expected, Some(node), None);
            return;
        }
        if let ExprKind::Cond { branches, .. } = hir[e].kind {
            let Branches { yes, no } = hir.branches(branches);
            for arm in [yes, no] {
                self.check_return_expression(
                    file,
                    container,
                    expected,
                    node,
                    in_return_statement,
                    arm,
                    InConditionalExpression::Yes,
                );
            }
            return;
        }
        let ty = self.type_of_expr(file, e);
        let ty = if hir[container].flags.contains(Flags::ASYNC) {
            self.check_awaited_type(ty, false, node, 1058)
        } else {
            ty
        };
        let e = self.effective_check_node(file, e);
        let error_node = if in_return_statement == InReturnStatement::Yes
            && in_conditional_expression == InConditionalExpression::No
        {
            node
        } else {
            self.span_of_effective_check_node(file, e)
        };
        self.check_type_assignable_to_and_optionally_elaborate(
            ty,
            expected,
            Some(error_node),
            Some((file, e)),
            true,
            None,
            None,
        );
    }

    /// `checkTypeAssignableToAndOptionallyElaborate` for a caller that reads back the reported diagnostics.
    pub(super) fn check_assignable_with_end(
        &mut self,
        file: FileId,
        source: TypeId,
        target: TypeId,
        at: u32,
        end: u32,
        e: ExprId,
        head: u32,
    ) -> bool {
        let (at, expr, mut diags) = ((file, at, end), e.some().map(|e| (file, e)), Vec::new());
        let head = Some(head).filter(|&head| head != 2322);
        let output = Some(&mut diags);
        let is_assignable = self.check_type_assignable_to_and_optionally_elaborate(
            source,
            target,
            Some(at),
            expr,
            false,
            head,
            output,
        );
        self.add_diagnostics(diags);
        is_assignable
    }

    // ───────────────────────────── elaboration ─────────────────────────────

    /// `checkTypeAssignableToAndOptionallyElaborate`. `is_effective` is true if `expr` is the result of
    /// `getEffectiveCheckNode`, so its enclosing parentheses aren't part of it.
    pub(super) fn check_type_assignable_to_and_optionally_elaborate(
        &mut self,
        source: TypeId,
        target: TypeId,
        error_node: Option<FileSpan>,
        expr: Option<(FileId, ExprId)>,
        is_effective: bool,
        head_message: Option<u32>,
        diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> bool {
        let is_outermost = self.begin_comparison(error_node);
        let is_assignable = self.check_type_assignable_to_and_optionally_elaborate_worker(
            source,
            target,
            error_node,
            expr,
            is_effective,
            head_message,
            diagnostic_output,
        );
        self.end_comparison(is_outermost);
        is_assignable
    }

    fn check_type_assignable_to_and_optionally_elaborate_worker(
        &mut self,
        source: TypeId,
        target: TypeId,
        error_node: Option<FileSpan>,
        expr: Option<(FileId, ExprId)>,
        is_effective: bool,
        head_message: Option<u32>,
        mut diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> bool {
        // An overflow in `isTypeRelatedTo` is a failure like any other. The run that overflows reports it at
        // `c.currentNode`.
        if self.try_is_type_related_to(source, target, Relation::Assignable, false) == Ok(true) {
            return true;
        }
        // Nothing a discarded task reports is kept.
        if error_node.is_none() || self.task.was_discarded() {
            return false;
        }
        let output = diagnostic_output.as_deref_mut();
        if let Some((file, e)) = expr
            && self.elaborate_error(file, e, is_effective, source, target, head_message, output)
        {
            return false;
        }
        self.check_type_assignable_to_ex(
            source,
            target,
            error_node,
            head_message,
            diagnostic_output,
        )
    }

    /// Reports the diagnostics collected in a `diagnosticOutput`.
    fn add_diagnostics(&mut self, reported: Vec<Reported>) {
        for diagnostic in reported {
            self.add_diagnostic(diagnostic);
        }
    }

    /// `elaborateError`: moves the error that `e`, of type `source`, isn't assignable to `target` to the offending part
    /// of `e`. `is_effective` is true if `e` is the result of `getEffectiveCheckNode`, so its enclosing parentheses
    /// aren't part of it.
    pub(super) fn elaborate_error(
        &mut self,
        file: FileId,
        e: ExprId,
        is_effective: bool,
        source: TypeId,
        target: TypeId,
        head_message: Option<u32>,
        mut diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> bool {
        let hir = self.hir(file);
        if self.is_or_has_generic_conditional(target) {
            return false;
        }
        let node = if is_effective {
            self.span_of_effective_check_node(file, e)
        } else {
            self.span_of_parenthesized_expr(file, e)
        };
        let output = diagnostic_output.as_deref_mut();
        if self.elaborate_did_you_mean_to_call_or_construct(
            node,
            source,
            target,
            head_message,
            output,
        ) {
            return true;
        }
        let next = match hir[e].kind {
            // `x as const` is elaborated through its operand. `<const>x` isn't.
            ExprKind::AsConst(inner) if hir.kind(hir.node(e)) == Kind::AsExpression => inner,
            ExprKind::Assign {
                op: None,
                value: right,
                ..
            }
            | ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => right,
            ExprKind::Object(props) => {
                return self.elaborate_object_literal(
                    file,
                    props,
                    source,
                    target,
                    diagnostic_output,
                );
            }
            ExprKind::Array(items) => {
                return self.elaborate_array_literal(
                    file,
                    e,
                    items,
                    source,
                    target,
                    diagnostic_output,
                );
            }
            ExprKind::Fn(func) if hir[func].kind == FnKind::Arrow => {
                return self.elaborate_arrow_function(
                    file,
                    func,
                    source,
                    target,
                    diagnostic_output,
                );
            }
            _ => return false,
        };
        self.elaborate_error(
            file,
            next,
            false,
            source,
            target,
            head_message,
            diagnostic_output,
        )
    }

    /// `elaborateDidYouMeanToCallOrConstruct`, for `SignatureKindConstruct` and then for `SignatureKindCall`: reports
    /// if the result of calling `node` would be assignable.
    pub(super) fn elaborate_did_you_mean_to_call_or_construct(
        &mut self,
        node: FileSpan,
        source: TypeId,
        target: TypeId,
        head_message: Option<u32>,
        diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> bool {
        for kind in [SignatureKind::Construct, SignatureKind::Call] {
            let mut would_do = false;
            for sig in self.signatures(source, kind) {
                let returned = self.sig_return(sig);
                if !self.is_any(returned)
                    && !returned.is_never()
                    && self.is_assignable(returned, target)
                {
                    would_do = true;
                    break;
                }
            }
            if !would_do {
                continue;
            }
            let mut diags = Vec::new();
            let output = Some(&mut diags);
            if !self.check_type_assignable_to_ex(source, target, Some(node), head_message, output)
                && let Some(mut diagnostic) = diags.pop()
            {
                let code = match kind {
                    SignatureKind::Construct => 6213,
                    SignatureKind::Call => 6212,
                };
                diagnostic.add_related_info(self.new_diagnostic(node, code, &[]));
                self.report_diagnostic(diagnostic, diagnostic_output);
                return true;
            }
        }
        false
    }

    /// `elaborateObjectLiteral`
    fn elaborate_object_literal(
        &mut self,
        file: FileId,
        props: Span<PropId>,
        source: TypeId,
        target: TypeId,
        mut diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> bool {
        if self.flags(target) & (tf::PRIMITIVE | tf::NEVER) != 0 {
            return false;
        }
        let hir = self.hir(file);
        let mut reported = false;
        for p in props.iter() {
            let prop = &hir[p];
            if prop.kind == PropKind::Spread {
                continue;
            }
            // `getLiteralTypeFromProperty(.., TypeFlagsStringOrNumberLiteralOrUnique)`
            let (key, name_kind) = (prop.key, prop.name_kind);
            let name_type = self.literal_type_from_property_name(file, key, name_kind, prop.pos);
            let Some(name_type) = name_type.filter(|&it| self.property_name_of_type(it).is_some())
            else {
                continue;
            };
            let (next, message) = match prop.kind {
                PropKind::Init => (
                    prop.value,
                    matches!(prop.key, PropKey::Computed(_)).then_some(2418),
                ),
                _ => (ExprId::NONE, None),
            };
            let at = (file, prop.pos, self.end_of_prop_name(file, p));
            let output = diagnostic_output.as_deref_mut();
            reported |=
                self.elaborate_element(source, target, at, next, false, name_type, message, output);
        }
        reported
    }

    /// `elaborateArrayLiteral`
    fn elaborate_array_literal(
        &mut self,
        file: FileId,
        node: ExprId,
        items: IdList<ExprId>,
        mut source: TypeId,
        target: TypeId,
        mut diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> bool {
        if self.flags(target) & (tf::PRIMITIVE | tf::NEVER) != 0 {
            return false;
        }
        let hir = self.hir(file);
        if !self.is_tuple_like(source) {
            // The mode also applies to the arrays nested in it, including those inside nested object literals.
            let mode = CheckMode::FORCE_TUPLE;
            source = self.check_expression_with_contextual_type(file, node, target, None, mode);
            // `[...xs]` is an array type even when checked as a tuple.
            if !self.is_tuple_like(source) {
                return false;
            }
        }
        // A tuple-like type doesn't constrain the indexes it has no property for.
        let is_tuple_like = self.is_tuple_like(target);
        let mut reported = false;
        for (i, item) in hir.ids(items).enumerate() {
            let (name, name_type) = (
                self.number_name(i as f64),
                self.number_literal(i as f64, false),
            );
            if matches!(hir[item].kind, ExprKind::Missing)
                || is_tuple_like && self.get_property_of_type(target, name).is_none()
            {
                continue;
            }
            let check_node = self.effective_check_node(file, item);
            let at = self.span_of_effective_check_node(file, check_node);
            let output = diagnostic_output.as_deref_mut();
            reported |= self.elaborate_element(
                source, target, at, check_node, true, name_type, None, output,
            );
        }
        reported
    }

    /// `elaborateElement`: the property or the element is at `prop`, and `next` is its value, if it has one to
    /// elaborate into. `is_effective` is true if `next` is the result of `getEffectiveCheckNode`, so its enclosing
    /// parentheses aren't part of it.
    pub(super) fn elaborate_element(
        &mut self,
        source: TypeId,
        target: TypeId,
        prop: FileSpan,
        next: ExprId,
        is_effective: bool,
        name_type: TypeId,
        error_message: Option<u32>,
        mut diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> bool {
        let file = prop.0;
        // `getPropertyNameFromIndex`: every caller passes a type that's a property name.
        let Some(name) = self.property_name_of_type(name_type) else {
            return false;
        };
        let Some(mut target_prop_type) =
            self.get_best_match_indexed_access_type_or_undefined(source, target, name_type)
        else {
            return false;
        };
        // "Don't elaborate on indexes on generic variables"
        if matches!(self.data(target_prop_type), TypeData::IndexedAccess { .. }) {
            return false;
        }
        let Some(mut source_prop_type) = self.indexed_access_if_any(source, name_type) else {
            return false;
        };
        if self.is_assignable(source_prop_type, target_prop_type) {
            return false;
        }
        let output = diagnostic_output.as_deref_mut();
        if next.is_some()
            && self.elaborate_error(
                file,
                next,
                is_effective,
                source_prop_type,
                target_prop_type,
                None,
                output,
            )
        {
            return true;
        }
        if self.task.was_discarded() {
            return false;
        }
        let specific_source = if next.is_some() {
            self.check_expression_for_mutable_location_with_contextual_type(
                file,
                next,
                source_prop_type,
            )
        } else {
            source_prop_type
        };
        let mut diags = Vec::new();
        if self.is_exact_optional_property_mismatch(specific_source, target_prop_type) {
            let args = [Arg::Type(specific_source), Arg::Type(target_prop_type)];
            diags.push(self.new_diagnostic(prop, 2412, &args));
        } else {
            let is_optional = |c: &mut Self, ty: TypeId| {
                c.get_property_of_type(ty, name)
                    .is_some_and(|(p, _)| p.flags.contains(PropFlags::OPTIONAL))
            };
            let target_is_optional = is_optional(self, target);
            let source_is_optional = is_optional(self, source);
            target_prop_type = self.remove_missing_type(target_prop_type, target_is_optional);
            source_prop_type = self
                .remove_missing_type(source_prop_type, target_is_optional && source_is_optional);
            let is_related = self.check_type_assignable_to_ex(
                specific_source,
                target_prop_type,
                Some(prop),
                error_message,
                Some(&mut diags),
            );
            if is_related && specific_source != source_prop_type {
                self.check_type_assignable_to_ex(
                    source_prop_type,
                    target_prop_type,
                    Some(prop),
                    error_message,
                    Some(&mut diags),
                );
            }
        }
        let Some(mut diagnostic) = diags.pop() else {
            return false;
        };
        let related = self.expected_property(target, name);
        diagnostic
            .related_information
            .extend(related.filter(|related| related.file != NOWHERE.0));
        self.report_diagnostic(diagnostic, diagnostic_output);
        true
    }

    /// `checkExpressionForMutableLocationWithContextualType`
    pub(super) fn check_expression_for_mutable_location_with_contextual_type(
        &mut self,
        file: FileId,
        next: ExprId,
        source_prop_type: TypeId,
    ) -> TypeId {
        let kind = self.hir(file)[next].kind;
        let ty = match kind {
            // `checkSpreadExpression`
            ExprKind::Spread(inner) => {
                let spread = self.type_of_expr(file, inner);
                self.iterated_type_of_spread(spread)
            }
            _ => {
                let mode = CheckMode::empty();
                self.check_expression_with_contextual_type(file, next, source_prop_type, None, mode)
            }
        };
        if self.is_const_context(file, next) {
            self.regular(ty)
        } else if matches!(kind, ExprKind::As { .. } | ExprKind::AsConst(_)) {
            ty
        } else {
            self.widen_literal_for_context(ty, Some(source_prop_type))
        }
    }

    /// `isExactOptionalPropertyMismatch`. Only exactOptionalPropertyTypes has a missing type.
    pub(super) fn is_exact_optional_property_mismatch(
        &self,
        source: TypeId,
        target: TypeId,
    ) -> bool {
        self.maybe_type_of_kind(source, tf::UNDEFINED) && self.contains_missing_type(target)
    }

    /// True if `getExactOptionalUnassignableProperties` returns any. That filters all properties of
    /// `target`, and requests the type of each.
    pub(super) fn has_exact_optional_unassignable_properties(
        &mut self,
        source: TypeId,
        target: TypeId,
    ) -> bool {
        if !self.p.files.options.exact_optional_property_types
            || self.is_tuple(source) && self.is_tuple(target)
        {
            return false;
        }
        let mut has_any = false;
        for prop in self.properties_of_type(target) {
            let source_property_type = self.type_of_property_of_type(source, prop.name);
            let target_property_type = self.type_of_property_of_type(target, prop.name);
            if let (Some(source), Some(target)) = (source_property_type, target_property_type) {
                has_any |= self.is_exact_optional_property_mismatch(source, target);
            }
        }
        has_any
    }

    /// `getBestMatchingType`: the member of the union `target` that `source` is most likely meant for. `is_related_to`
    /// is `isRelatedTo`, returning "is not `TernaryFalse`".
    pub(super) fn best_matching_type(
        &mut self,
        source: TypeId,
        target: TypeId,
        is_related_to: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> Option<TypeId> {
        if let Some(found) = self.find_matching_discriminant_type(source, target, is_related_to) {
            return Some(found);
        }
        // In `CompareTypes` order, because ties go to whichever comes first, or last.
        let parts = self.parts(target);
        let as_met = self.members_as_met(parts);
        let parts = as_met.as_deref().unwrap_or(parts);
        // `findMatchingTypeReferenceOrTypeAliasReference`
        if let TypeData::Ref { target: declared, .. } = *self.data(source)
            && let Some(&same) = parts.iter().find(|&&t| matches!(*self.data(t), TypeData::Ref { target: other, .. } if other == declared))
        {
            return Some(same);
        }
        // Tuples with the same shape are references to the same target type.
        if let TypeData::Tuple { flags, readonly, .. } = self.data(source)
            && let Some(&same) = parts.iter().find(|&&t| matches!(self.data(t), TypeData::Tuple { flags: f, readonly: r, .. } if f == flags && r == readonly))
        {
            return Some(same);
        }
        // Anonymous types that are instantiations of one alias.
        if self.is_anonymous_object_type(source)
            && let Some(alias) = self.alias_symbol_of_type(source)
            && let Some(&same) = parts.iter().find(|&&t| {
                self.is_anonymous_object_type(t) && self.alias_symbol_of_type(t) == Some(alias)
            })
        {
            return Some(same);
        }
        // `findBestTypeForObjectLiteral`
        if self.is_object_literal_type(source)
            && parts.iter().any(|&t| self.is_array_like(t))
            && let Some(other) = parts.iter().copied().find(|&t| !self.is_array_like(t))
        {
            return Some(other);
        }
        // `findBestTypeForInvokable`
        for kind in [SignatureKind::Call, SignatureKind::Construct] {
            if !self.signatures(source, kind).is_empty()
                && let Some(callable) = parts
                    .iter()
                    .copied()
                    .find(|&t| !self.signatures(t, kind).is_empty())
            {
                return Some(callable);
            }
        }
        // `findMostOverlappyType`. `TypeFlagsPrimitive` has the rest of `TypeFlagsInstantiablePrimitive`.
        let is_primitive = |c: &Self, t: TypeId| c.flags(t) & (tf::PRIMITIVE | tf::INDEX) != 0;
        if is_primitive(self, source) {
            return None;
        }
        // `getIndexType(source)` isn't computed if `target` is a union of primitive types.
        let mut source_keys = None;
        let (mut best, mut matching) = (None, 0);
        for &t in parts {
            if is_primitive(self, t) {
                continue;
            }
            let source_keys = *source_keys.get_or_insert_with(|| self.keyof(source));
            let target_keys = self.keyof(t);
            let overlap = self.intersection(&[source_keys, target_keys]);
            // Exactly the same keys.
            if matches!(self.data(overlap), TypeData::Keyof(_)) {
                return Some(t);
            }
            let length = if self.is_union(overlap) {
                self.parts(overlap)
                    .iter()
                    .filter(|&&m| self.is_unit(m))
                    .count()
            } else if self.is_unit(overlap) {
                1
            } else {
                continue;
            };
            // Among equal matches the last one wins.
            if length >= matching {
                best = Some(t);
                matching = length;
            }
        }
        best
    }

    /// `elaborateArrowFunction`
    fn elaborate_arrow_function(
        &mut self,
        file: FileId,
        func: FnId,
        source: TypeId,
        target: TypeId,
        mut diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> bool {
        let hir = self.hir(file);
        let FnBody::Expr(body) = hir[func].body else {
            return false;
        };
        if hir[func].params.iter().any(|p| hir[p].ty.is_some()) {
            return false;
        }
        let Some(sig) = self.single_call_signature(source) else {
            return false;
        };
        let expected = self.signatures(target, SignatureKind::Call);
        if expected.is_empty() {
            return false;
        }
        let actual = self.sig_return(sig);
        let mut all = TypeId::NEVER;
        for w in expected {
            let returned = self.sig_return(w);
            all = self.union(&[all, returned]);
        }
        if self.is_assignable(actual, all) {
            return false;
        }
        let output = diagnostic_output.as_deref_mut();
        if self.elaborate_error(file, body, false, actual, all, None, output) {
            return true;
        }
        let at = self.span_of_parenthesized_expr(file, body);
        let mut diags = Vec::new();
        self.check_type_assignable_to_ex(actual, all, Some(at), None, Some(&mut diags));
        let Some(mut diagnostic) = diags.pop() else {
            return false;
        };
        let related = self.related_info_for_expected_return_type(file, func, actual, target, all);
        let related = related.into_iter();
        diagnostic
            .related_information
            .extend(related.filter(|related| related.file != NOWHERE.0));
        self.report_diagnostic(diagnostic, diagnostic_output);
        true
    }

    /// The end of `elaborateArrowFunction`. `actual` is the return type of the arrow function `func`, and `expected` is
    /// the return type of `target`'s signatures.
    fn related_info_for_expected_return_type(
        &mut self,
        file: FileId,
        func: FnId,
        actual: TypeId,
        target: TypeId,
        expected: TypeId,
    ) -> Vec<Reported> {
        let mut related = Vec::new();
        if let Some(signature) = self.first_declaration_of_type_symbol(target) {
            related.push(Reported::bare(signature, 6502));
        }
        if !self.hir(file)[func].flags.contains(Flags::ASYNC)
            && self.type_of_property(actual, known::then).is_none()
        {
            // The comparisons made here are independent of the comparison being reported.
            let too_complex = self.relation_too_complex;
            let promise = self.promise_of(actual);
            let is_intended_to_be_async = self.is_assignable(promise, expected);
            self.relation_too_complex = too_complex;
            if is_intended_to_be_async {
                let (start, end) = self.error_range_of_fn(file, func);
                related.push(Reported::bare((file, start, end), 1356));
            }
        }
        related
    }

    // ───────────────────────────── diagnostics ─────────────────────────────

    /// `checkTypeRelatedToEx(source, target, assignableRelation, errorNode, headMessage)` with 2684 as the head message.
    /// `error_span` is the span of `errorNode`.
    pub(super) fn check_this_assignable(
        &mut self,
        source: TypeId,
        target: TypeId,
        error_span: FileSpan,
    ) -> bool {
        let relation = Relation::Assignable;
        let diagnostic =
            match self.relation_diagnostic(source, target, relation, error_span, Some(2684)) {
                ExplainedRelation::Related => return true,
                ExplainedRelation::Unrelated(None) => return false,
                ExplainedRelation::Unrelated(Some(diagnostic)) => diagnostic,
            };
        let RelationDiagnostic {
            at,
            mut lines,
            related,
        } = diagnostic;
        let first = lines.remove(0);
        let mut diagnostic = Reported::new(at, first.code, first.args);
        super::explain::add_lines(&mut diagnostic.message_chain, lines);
        diagnostic.related_information = related;
        self.add_diagnostic(diagnostic);
        false
    }

    /// True if `getTypeWithThisArgument` changes `ty`: a reference with a `this` type to instantiate, or an
    /// intersection with such a member.
    pub(super) fn takes_this_argument(&mut self, ty: TypeId) -> bool {
        match self.data(ty) {
            TypeData::Ref { target, .. } => self.has_this_type(*target),
            TypeData::Tuple { .. } => true,
            TypeData::Intersection(parts) => {
                parts.iter().any(|&part| self.takes_this_argument(part))
            }
            _ => false,
        }
    }
}
