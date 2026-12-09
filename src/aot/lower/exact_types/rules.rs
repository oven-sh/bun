use bun_sema::atom::Atom;
use bun_sema::bind::{Binding, BindingStability, Parent};
use bun_sema::check::aot::{ObjectOrigin, ShapeKind};
use bun_sema::hir::{
    BinOp, ExprId, ExprKind, NodeData, PatId, PatKind, PropId, PropKey, PropKind, StmtKind, UnOp,
    is_proto_setter,
};

use super::{Part, ValueType};
use crate::diagnostic_codes::Code;
use crate::lower::{CheckerTypeId, FileLowering};

/// What can be done with a value without an object that has its identity.
#[derive(Copy, Clone)]
pub(super) enum UseOfValue {
    /// Only whether it is there matters.
    IsTested,
    /// It is a leaf, or leaves alone are taken out of it, with no code run in between that could change it.
    LeavesAreRead,
    LengthIsRead,
    /// `typeof` says of it what it says of null.
    TypeIsAsked,
}

impl FileLowering<'_, '_, '_, '_> {
    fn report_at(&mut self, code: Code, expression: ExprId, arguments: &[&[u8]]) {
        let span = self.span_of(NodeData::Expr(expression));
        self.diagnostics.report(code, span, arguments);
    }

    pub(super) fn report_about_name(&mut self, code: Code, expression: ExprId, name: Atom) {
        self.report_at(code, expression, &[self.queries.atom_bytes(name)]);
    }

    fn write_example(&self, part: &Part, out: &mut Vec<u8>) {
        if part.leaf.is_some() {
            return out.extend_from_slice(b"...");
        }
        out.extend_from_slice(if part.is_tuple() { b"[" } else { b"{ " });
        for (index, inner) in part.parts.iter().enumerate() {
            out.extend_from_slice(if index == 0 { b"" } else { b", " });
            if let Some(name) = inner.name {
                out.extend_from_slice(self.queries.atom_bytes(name));
                out.extend_from_slice(b": ");
            }
            self.write_example(inner, out);
        }
        out.extend_from_slice(if part.is_tuple() { b"]" } else { b" }" });
    }

    pub(super) fn report_value_not_written_out(&mut self, at: ExprId, name: Atom, ty: &ValueType) {
        let mut example = Vec::new();
        self.write_example(&ty.whole, &mut example);
        let name = self.queries.atom_bytes(name);
        self.report_at(Code::ValueNotWrittenOut, at, &[name, &example]);
    }

    pub(super) fn is_nullish_by_type(&mut self, expression: ExprId) -> bool {
        let ty = self.queries.expression_type(expression);
        ty.is_ok_and(|ty| self.alternatives_of(ty).is_empty())
    }

    fn is_written_nullish(&self, expression: ExprId) -> bool {
        match self.hir[expression].kind {
            ExprKind::Null | ExprKind::Unary { op: UnOp::Void, .. } => true,
            ExprKind::Ident(name) => {
                name == bun_sema::atom::known::undefined
                    && self.bound.binding(expression) == Binding::Free
            }
            _ => false,
        }
    }

    fn is_only_tested(&self, mut expression: ExprId) -> bool {
        let hir = self.hir;
        loop {
            let parent = match self.bound.parent_of_expr(expression) {
                Parent::Expr(parent) => parent,
                Parent::Stmt(statement) => {
                    return matches!(hir[statement].kind,
                        StmtKind::If { test, .. } | StmtKind::While { test, .. } | StmtKind::DoWhile { test, .. } | StmtKind::For { test, .. }
                        if test == expression);
                }
                _ => return false,
            };
            match hir[parent].kind {
                ExprKind::Unary { op: UnOp::Not, .. } => return true,
                ExprKind::Cond { test, .. } => return test == expression,
                ExprKind::Binary { op, left, right } => match op {
                    BinOp::And if left == expression => return true,
                    BinOp::And | BinOp::Or => expression = parent,
                    BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq => {
                        return self.is_written_nullish(left) || self.is_written_nullish(right);
                    }
                    _ => return false,
                },
                _ => return false,
            }
        }
    }

    pub(super) fn find_use_of_value(&self, mut read: ExprId, part: &Part) -> Option<UseOfValue> {
        if part.leaf.is_some() {
            return Some(UseOfValue::LeavesAreRead);
        }
        let hir = self.hir;
        if let Parent::Expr(parent) = self.bound.parent_of_expr(read)
            && matches!(
                hir[parent].kind,
                ExprKind::Unary {
                    op: UnOp::Typeof,
                    ..
                }
            )
        {
            return Some(UseOfValue::TypeIsAsked);
        }
        while let Parent::Expr(parent) = self.bound.parent_of_expr(read)
            && matches!(hir[parent].kind, ExprKind::NonNull(_))
        {
            read = parent;
        }
        if self.is_only_tested(read) {
            return Some(UseOfValue::IsTested);
        }
        let is_taken_apart = match self.bound.parent_of_expr(read) {
            Parent::Prop(property) => hir[property].kind == PropKind::Spread && part.is_flat(),
            Parent::VarInit(declaration) => self.takes_apart(hir[declaration].pat, part),
            Parent::Expr(parent) => {
                matches!(hir[parent].kind, ExprKind::Spread(_)) && part.is_tuple() && part.is_flat()
            }
            _ => false,
        };
        is_taken_apart.then_some(UseOfValue::LeavesAreRead)
    }

    /// Whether the pattern binds nothing but leaves. No default runs then, and a compiled program cannot change how arrays iterate.
    pub(super) fn takes_apart(&self, pattern: PatId, part: &Part) -> bool {
        let hir = self.hir;
        match hir[pattern].kind {
            PatKind::Missing => true,
            // To bind an export of a namespace is to store a property, which may have a setter.
            PatKind::Ident(_) => {
                let bound = self.bound;
                let is_property = matches!(bound.initialized_binding(pattern), Binding::Symbol(it) if bound.binding_stability(it) == BindingStability::ContainerMember);
                part.leaf.is_some() && !is_property && bound.dynamic_lookup_scope(NodeData::Pat(pattern)).is_none()
            }
            PatKind::Object(properties) => properties.iter().map(|id| hir[id]).all(|property| {
                let is_named = |inner: &&Part| matches!(property.key, PropKey::Name(name) if inner.name == Some(name));
                let inner = part.parts.iter().find(is_named);
                !property.is_rest && inner.is_some_and(|it| self.takes_apart(property.value, it))
            }),
            PatKind::Array(elements) => {
                let mut parts = part.parts.iter();
                part.is_tuple() && elements.iter().map(|id| hir[id]).all(|element| {
                    !element.is_rest && parts.next().is_some_and(|it| self.takes_apart(element.pat, it))
                })
            }
        }
    }

    /// Whether this member of a literal cannot replace what an earlier one has under `name`.
    pub(super) fn leaves_alone(&mut self, property: PropId, name: Atom) -> bool {
        let prop = self.hir[property];
        let key = self.hir.runtime_property_key(property);
        let leaves_alone =
            prop.kind != PropKind::Spread && matches!(key, PropKey::Name(other) if other != name);
        if !leaves_alone {
            self.report_about_name(Code::ValueMayBeReplaced, prop.value, name);
        }
        leaves_alone
    }

    fn find_value_member(
        &mut self,
        holder: CheckerTypeId,
        is_taken: &dyn Fn(Atom) -> bool,
    ) -> Option<Atom> {
        self.alternatives_of(holder).into_iter().find_map(|ty| {
            let members = self.is_exact(ty).then(|| self.queries.object_members(ty));
            let mut taken = members?.ok()?.iter().filter(|it| is_taken(it.name.atom()));
            let found = taken.find(|member| self.value_type_of(member).is_some());
            found.map(|member| member.name.atom())
        })
    }

    pub(super) fn check_exact_literal(&mut self, literal: ExprId, exact: CheckerTypeId) {
        let hir = self.hir;
        let ExprKind::Object(properties) = hir[literal].kind else {
            return;
        };
        if !matches!(self.queries.index_signatures(exact), Ok([]) | Err(_)) {
            return self.report_at(Code::InvalidExactObject, literal, &[b"an index signature"]);
        }
        for member in self.queries.object_members(exact).unwrap_or_default() {
            if let Some(Err(reason)) = self.value_type_of(member) {
                let name = self.queries.atom_bytes(member.name.atom());
                self.report_at(Code::InvalidValueType, literal, &[name, reason.as_bytes()]);
            }
        }
        for property in properties.iter() {
            let prop = hir[property];
            let what: &[u8] = match (prop.kind, hir.runtime_property_key(property)) {
                (PropKind::Getter | PropKind::Setter, _) => b"a getter or a setter",
                (PropKind::Init, _) if is_proto_setter(&prop) => b"a prototype of its own",
                (PropKind::Spread, _) => {
                    self.check_spread_into_exact(prop.value, exact);
                    continue;
                }
                (_, PropKey::Name(_)) => continue,
                _ => b"a computed key",
            };
            self.report_at(Code::InvalidExactObject, prop.value, &[what]);
        }
        if let Ok(own) = self.queries.expression_type(literal)
            && let Some(name) = self.find_undeclared_name(own, exact)
        {
            self.report_about_name(Code::UndeclaredPropertyOfExact, literal, name);
        }
    }

    fn check_spread_into_exact(&mut self, source: ExprId, exact: CheckerTypeId) {
        let Ok(ty) = self.queries.expression_type(source) else {
            return;
        };
        for ty in self.alternatives_of(ty) {
            if self.is_exact(ty) {
                continue;
            }
            for member in self.queries.listed_members(ty).unwrap_or_default() {
                if let Some(value) = self.find_value_under(exact, member.name.atom()) {
                    return self.report_value_not_written_out(source, member.name.atom(), &value);
                }
            }
        }
    }

    /// A generic function hands a literal back under the literal's own type.
    fn is_ordinary_object_type(&mut self, ty: CheckerTypeId) -> bool {
        let kind = self.queries.type_shape(ty).map(|shape| shape.kind);
        matches!(kind, Ok(ShapeKind::Object | ShapeKind::Class(_)))
            && !self.is_exact(ty)
            && !matches!(self.queries.object_origin(ty), ObjectOrigin::ObjectLiteral { file, expression }
                if file != self.file || self.exact_type_of_literal(expression).is_some())
    }

    pub(in crate::lower) fn check_expression_against_exact_types(&mut self, expression: ExprId) {
        let hir = self.hir;
        if let Parent::Prop(property) = self.bound.parent_of_expr(expression)
            && hir[property].kind == PropKind::Spread
        {
            if let Ok(own) = self.queries.expression_type(expression)
                && let Some(name) = self.find_value_member(own, &|_| true)
            {
                self.report_about_name(Code::ValueUsedAsObject, expression, name);
            }
            return;
        }
        if !matches!(
            hir[expression].kind,
            ExprKind::Ident(_)
                | ExprKind::This
                | ExprKind::Dot { .. }
                | ExprKind::Index { .. }
                | ExprKind::Call(_)
                | ExprKind::New(_)
                | ExprKind::Await(_)
                | ExprKind::NonNull(_)
        ) {
            return;
        }
        let Ok(own) = self.queries.expression_type(expression) else {
            return;
        };
        if let Parent::Expr(parent) = self.bound.parent_of_expr(expression) {
            match hir[parent].kind {
                // The left of `||` and `??` is the context of the right.
                ExprKind::Binary { .. }
                    if self.queries.contextual_type_or_union(parent) == Ok(None) =>
                {
                    return;
                }
                ExprKind::Await(_) => return,
                _ if hir.type_assertion_operand(parent).is_some() => return,
                _ => {}
            }
        }
        let Some(expected) = self.find_expected_types_if_exact(expression) else {
            return;
        };
        if matches!(hir[expression].kind, ExprKind::Call(_))
            && let Ok(Some(call)) = self.queries.resolved_call(expression)
            && let Some(function) = call.declaration
            && let Some(result) = self.queries.written_result(function).written()
            && self
                .alternatives_of(result)
                .iter()
                .all(|&ty| self.is_exact(ty))
        {
            return;
        }
        for own in self.alternatives_of(own) {
            if !self.is_ordinary_object_type(own) {
                continue;
            }
            let mut taking = expected.clone();
            taking.retain(|&mut ty| self.queries.is_assignable(own, ty) == Ok(true));
            if !taking.is_empty() && taking.iter().all(|&ty| self.is_exact(ty)) {
                let name = self.queries.type_text(taking[0]);
                return self.report_at(Code::ObjectIsNotExact, expression, &[&name]);
            }
        }
    }

    /// An assignment that reads the value, whose result is one, or that is given an object by a pattern.
    pub(in crate::lower) fn refuse_value_as_target(&mut self, target: ExprId) {
        if !self.has_exact_types() {
            return;
        }
        let target = self.skip_type_syntax(target);
        if let Some(path) = self.find_value_at(target).filter(|path| path.is_of_exact) {
            self.report_about_name(Code::ValueUsedAsObject, target, path.name);
        }
    }

    pub(in crate::lower) fn refuse_value_in_pattern(
        &mut self,
        holder: CheckerTypeId,
        is_taken: &dyn Fn(Atom) -> bool,
        position: u32,
    ) {
        if let Some(name) = self.find_value_member(holder, is_taken) {
            let (span, name) = (self.span_at(position), self.queries.atom_bytes(name));
            (self.diagnostics).report(Code::ValueUsedAsObject, span, &[name]);
        }
    }
}
