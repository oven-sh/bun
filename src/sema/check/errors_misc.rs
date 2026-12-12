//! Smaller checks of expressions and statements, called where the type is computed or by the walk: 1345 2872 2873, 2869
//! 2871 5076, 2703 2704 2790 18011, 2378, and 2678 through `check_type_comparable_to`.
//!
//! Mirrors `checkTruthinessOfType`, `checkNullishCoalesceOperands`, `checkDeleteExpression`, `checkAccessorDeclaration`
//! and `checkSwitchStatement` in TypeScript 7.1's checker.go.

use super::*;
use crate::bind::{FnOwner, Parent, UNREACHABLE};
use smallvec::SmallVec;

const ALWAYS: u8 = 1;
const NEVER: u8 = 2;
const SOMETIMES: u8 = ALWAYS | NEVER;

impl Checker<'_, '_> {
    /// `checkNullishCoalesceOperands` for `e`, which is `left ?? right`.
    pub(super) fn check_nullish_coalesce_operands(
        &mut self,
        file: FileId,
        e: ExprId,
        left: ExprId,
        right: ExprId,
    ) {
        let hir = self.hir(file);
        // `None` unless `x` is an unparenthesized `BinaryExpression`. The inner option is its operator, `None` for an
        // assignment.
        let operator_of = |x: ExprId| match hir[x].kind {
            _ if is_parenthesized(hir, x) || hir.kind(hir.node(x)) != Kind::BinaryExpression => {
                None
            }
            ExprKind::Binary { op, .. } => Some(Some(op)),
            _ => Some(None),
        };
        // Without `||` or `&&` beside it there's nothing to report.
        let is_logical = |x: ExprId| {
            matches!(
                hir[x].kind,
                ExprKind::Binary {
                    op: BinOp::Or | BinOp::And,
                    ..
                }
            )
        };
        let may_be_operand_of_logical = match self.bound(file).parent_of_expr(e) {
            Parent::None => true,
            Parent::Expr(above) => is_logical(above),
            _ => false,
        };
        let may_be_mixed = may_be_operand_of_logical || is_logical(left) || is_logical(right);
        let grandparent = match may_be_mixed {
            true => hir.parent(hir.node(e)),
            false => Node::NONE,
        };
        let mixed = if !may_be_mixed {
            None
        } else if hir.kind(grandparent) == Kind::BinaryExpression {
            match hir.data(grandparent) {
                NodeData::Expr(outer) => match hir[outer].kind {
                    ExprKind::Binary {
                        op: BinOp::Or,
                        left,
                        ..
                    } if operator_of(left).is_some() => Some((left, "??", "||")),
                    _ => None,
                },
                _ => None,
            }
        } else if let Some(operator) = operator_of(left) {
            match operator {
                Some(BinOp::Or) => Some((left, "||", "??")),
                Some(BinOp::And) => Some((left, "&&", "??")),
                _ => None,
            }
        } else {
            (operator_of(right) == Some(Some(BinOp::And))).then_some((right, "??", "&&"))
        };
        if let Some((mixed, first, second)) = mixed {
            let at = (
                file,
                self.start_of(file, mixed),
                self.end_of_expr(file, mixed),
            );
            self.early_grammar_error_at(at, 5076, &[Arg::Text(first), Arg::Text(second)]);
        }
        // `checkNullishCoalesceOperandLeft`
        let left_target = self.skip_outer_expressions(file, left);
        match self.syntactic_nullishness(file, left_target) {
            ALWAYS => self.error(file, left_target, 2871, &[]),
            NEVER => self.error(file, left_target, 2869, &[]),
            _ => return,
        };
    }

    /// `checkSwitchStatement` for one `case test:`: 2678. `expression_type` is the type of the `switch` expression,
    /// which is checked once, before the clauses.
    pub(super) fn check_case_clause(
        &mut self,
        file: FileId,
        expression_type: TypeId,
        test: ExprId,
    ) {
        let case_type = self.type_of_expr(file, test);
        // `isTypeEqualityComparableTo`, then in the reverse direction.
        let is_nullable = case_type.is_null() || case_type.is_undefined();
        if !is_nullable && !self.is_comparable(expression_type, case_type) {
            let at = self.span_of_parenthesized_expr(file, test);
            self.check_type_comparable_to(case_type, expression_type, Some(at), None);
        }
    }

    /// `checkAccessorDeclaration`: 2378 for a getter whose end is reachable and that has no `return` statement.
    pub(super) fn check_getter_returns_a_value(&mut self, file: FileId, f: FnId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let func = &hir[f];
        if func.kind != FnKind::Getter
            || matches!(func.body, FnBody::None)
            || bound.fns[f.idx()].end == UNREACHABLE
            || bound.fns[f.idx()].end.is_none()
            || self.has_explicit_return(file, f)
            || hir.is_ambient(hir.node(f))
        {
            return;
        }
        let (start, end) = match bound.fns[f.idx()].owner {
            FnOwner::Member(m) => (hir[m].name_pos, self.end_of_member_name(file, m)),
            FnOwner::Expr(e) => match bound.parent_of_expr(e) {
                Parent::Prop(p) => (hir[p].pos, self.end_of_prop_name(file, p)),
                _ => return,
            },
            _ => return,
        };
        self.error_at((file, start, end), 2378, &[]);
    }

    /// `NodeFlagsHasExplicitReturn`: the binder skips a `return` that it knows is unreachable.
    pub(super) fn has_explicit_return(&self, file: FileId, f: FnId) -> bool {
        let bound = self.bound(file);
        bound
            .ids(bound.fns[f.idx()].returns)
            .any(|s| bound.flow_of_stmt(s) != UNREACHABLE)
    }

    /// `SkipOuterExpressions`
    pub(super) fn skip_outer_expressions(&self, file: FileId, mut e: ExprId) -> ExprId {
        let hir = self.hir(file);
        loop {
            e = match hir[e].kind {
                ExprKind::As { expr, .. }
                | ExprKind::Satisfies { expr, .. }
                | ExprKind::AsConst(expr)
                | ExprKind::NonNull(expr)
                | ExprKind::Instantiation { expr, .. } => expr,
                _ => return e,
            };
        }
    }

    fn is_undefined_itself(&self, file: FileId, e: ExprId) -> bool {
        matches!(self.hir(file)[e].kind, ExprKind::Ident(known::undefined))
            && self.bound(file).symbol_of_expr(e).is_none()
    }

    /// `checkTruthinessOfType`
    pub(super) fn check_truthiness_of_type(&mut self, file: FileId, node: ExprId, ty: TypeId) {
        let code = if ty == TypeId::VOID {
            1345
        } else {
            match self.syntactic_truthiness(file, node) {
                ALWAYS => 2872,
                NEVER => 2873,
                _ => return,
            }
        };
        self.error_at(self.span_of_parenthesized_expr(file, node), code, &[]);
    }

    /// `GetErrorRangeForNode` for an expression as it appears in the source: the start of an error about all of `e`. If
    /// `e` is parenthesized, the error points at the parentheses.
    pub(super) fn error_start_of(&self, file: FileId, e: ExprId) -> u32 {
        if is_parenthesized(self.hir(file), e) {
            self.start_of(file, e)
        } else {
            self.error_start_inside_parentheses(file, e)
        }
    }

    /// Same as `error_start_of`, for `e` itself, ignoring enclosing parentheses. For a function expression the error
    /// points at its name, or else at the name of what it's assigned to. For a class expression it points at the
    /// class's own name, and for `x satisfies T` at the keyword.
    pub(super) fn error_start_inside_parentheses(&self, file: FileId, e: ExprId) -> u32 {
        let hir = self.hir(file);
        let special_start = match hir[e].kind {
            ExprKind::Fn(f) if hir[f].kind == FnKind::Expr && hir[f].name.is_some() => {
                Some(hir[f].name_pos)
            }
            ExprKind::Fn(f) if hir[f].kind == FnKind::Expr => {
                self.bound(file).get_assigned_name(hir, e)
            }
            ExprKind::Class(c) if hir[c].name.is_some() => Some(hir[c].name_pos),
            // Its first token. Its decorators belong to it.
            ExprKind::Class(c) => Some(hir[c].start),
            // The tag's name, or else the token after the expression.
            ExprKind::Satisfies { expr, ty } => Some(
                self.find_originating_jsdoc_satisfies_tag(file, e, ty)
                    .unwrap_or_else(|| self.skip_trivia_from(file, self.end_of_expr(file, expr))),
            ),
            _ => None,
        };
        special_start.unwrap_or_else(|| self.start_inside_parentheses(file, e))
    }

    /// `findOriginatingJSDocSatisfiesTag` for `node`, an `x satisfies T` whose `T` is `target_type`. Returns the
    /// position of the tag's name.
    fn find_originating_jsdoc_satisfies_tag(
        &self,
        file: FileId,
        node: ExprId,
        target_type: TypeNodeId,
    ) -> Option<u32> {
        let hir = self.hir(file);
        let target = hir[target_type].pos;
        if !hir.is_in_jsdoc(target) {
            return None;
        }
        let mut current = hir.parent(hir.node(node));
        while current.is_some() {
            let Some(host) = hir.jsdoc_host_at(hir.start(current)) else {
                current = hir.parent(current);
                continue;
            };
            if !(host.comments.pos..host.comments.end).contains(&target) {
                let first = host.first_satisfies_tag;
                return (first != u32::MAX).then_some(first);
            }
            // The tag with that type: the last word before the type, its `{` and a leading `(`, `|` or `&`, which
            // aren't stored.
            let mut before = trim_trivia_end(hir.text.get(..target as usize).unwrap_or_default());
            while let [rest @ .., b'(' | b'|' | b'&' | b'{'] = before {
                before = trim_trivia_end(rest);
            }
            return before
                .ends_with(b"satisfies")
                .then(|| (before.len() - b"satisfies".len()) as u32);
        }
        None
    }

    /// `getSyntacticTruthySemantics`
    fn syntactic_truthiness(&self, file: FileId, e: ExprId) -> u8 {
        let hir = self.hir(file);
        let e = self.skip_outer_expressions(file, e);
        match hir[e].kind {
            // `while (1)`
            ExprKind::Number(n)
                if hir.numbers[n as usize] == 0.0 || hir.numbers[n as usize] == 1.0 =>
            {
                SOMETIMES
            }
            ExprKind::Number(_)
            | ExprKind::Array(_)
            | ExprKind::Fn(_)
            | ExprKind::BigInt(_)
            | ExprKind::Class(_)
            | ExprKind::Object(_)
            | ExprKind::Regex { .. }
            | ExprKind::Decimal(_) => ALWAYS,
            // Not a fragment.
            ExprKind::Jsx(j) if hir[j].tag.is_some() => ALWAYS,
            ExprKind::Unary { op: UnOp::Void, .. } | ExprKind::Null => NEVER,
            ExprKind::String(text) => {
                if text == known::empty {
                    NEVER
                } else {
                    ALWAYS
                }
            }
            ExprKind::Cond { branches, .. } => {
                let Branches { yes, no } = hir.branches(branches);
                self.syntactic_truthiness(file, yes) | self.syntactic_truthiness(file, no)
            }
            ExprKind::Ident(_) if self.is_undefined_itself(file, e) => NEVER,
            _ => SOMETIMES,
        }
    }

    /// `getSyntacticNullishnessSemantics`
    fn syntactic_nullishness(&mut self, file: FileId, e: ExprId) -> u8 {
        let hir = self.hir(file);
        let e = self.skip_outer_expressions(file, e);
        match hir.checked_kind(e) {
            ExprKind::Await(_)
            | ExprKind::Call(_)
            | ExprKind::ImportCall { .. }
            | ExprKind::TaggedTemplate(_)
            | ExprKind::Index { .. }
            | ExprKind::ImportMeta
            | ExprKind::NewTarget(_)
            | ExprKind::New(_)
            | ExprKind::Dot { .. }
            | ExprKind::Yield { .. }
            | ExprKind::This
            | ExprKind::Missing => SOMETIMES,
            ExprKind::Binary {
                op: BinOp::Or | BinOp::And,
                ..
            }
            | ExprKind::Assign {
                op: Some(BinOp::Or | BinOp::And),
                ..
            } => SOMETIMES,
            // The right operand decides.
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => self.syntactic_nullishness(file, right),
            ExprKind::Assign {
                op: None, value, ..
            } => self.syntactic_nullishness(file, value),
            // The left operand when it isn't nullish, otherwise the right one. The parser builds `a ?? b ?? c` in a
            // loop, so nothing limits how deep the left operands nest. Each operator of the chain asks about its left
            // operand, so the walk ends at the operator that was asked about last.
            ExprKind::Binary {
                op: BinOp::Nullish, ..
            }
            | ExprKind::Assign {
                op: Some(BinOp::Nullish),
                ..
            } => {
                let mut right_operands: SmallVec<[ExprId; 4]> = SmallVec::new();
                let mut at = e;
                while let ExprKind::Binary {
                    op: BinOp::Nullish,
                    left,
                    right,
                }
                | ExprKind::Assign {
                    op: Some(BinOp::Nullish),
                    target: left,
                    value: right,
                } = hir[at].kind
                    && (file, at) != self.last_nullishness.0
                {
                    right_operands.push(right);
                    at = self.skip_outer_expressions(file, left);
                }
                let mut result = if (file, at) == self.last_nullishness.0 {
                    self.last_nullishness.1
                } else {
                    self.syntactic_nullishness(file, at)
                };
                while let Some(right) = right_operands.pop() {
                    let left = result;
                    result = left & NEVER;
                    if left & ALWAYS != 0 {
                        result |= self.syntactic_nullishness(file, right);
                    }
                }
                self.last_nullishness = ((file, e), result);
                result
            }
            ExprKind::Cond { branches, .. } => {
                let Branches { yes, no } = hir.branches(branches);
                self.syntactic_nullishness(file, yes) | self.syntactic_nullishness(file, no)
            }
            ExprKind::Null => ALWAYS,
            ExprKind::Ident(_) => {
                if self.is_undefined_itself(file, e) {
                    ALWAYS
                } else {
                    SOMETIMES
                }
            }
            _ => NEVER,
        }
    }

    /// `checkDeleteExpression`
    pub(super) fn check_delete_expression(&mut self, file: FileId, operand: ExprId) {
        let hir = self.hir(file);
        let (start, end) = match hir[operand].kind {
            // `createMissingIdentifier`: a missing operand is empty, at the end of the token before it. That isn't the
            // keyword in `delete @dec`.
            ExprKind::Missing => (hir[operand].end, hir[operand].end),
            _ => (
                self.error_start_inside_parentheses(file, operand),
                self.error_end_inside_parentheses(file, operand),
            ),
        };
        let (obj, name) = match hir.checked_kind(operand) {
            ExprKind::Dot { obj, name, .. } => (obj, Some(name)),
            // `getPropertyNameFromIndex`: the single property name that the index expression's type represents.
            ExprKind::Index { obj, index, .. } => {
                let key = self.type_of_expr(file, index);
                (obj, self.property_name_of_type(key))
            }
            // A missing operand is an identifier with empty text, which isn't an access expression either.
            _ => {
                self.error_at((file, start, end), 2703, &[]);
                return;
            }
        };
        let Some(name) = name else { return };
        let is_private = self.atoms().is_private_name(name)
            && matches!(hir.checked_kind(operand), ExprKind::Dot { .. });
        if is_private {
            self.early_error_at((file, start, end), 18011, &[]);
        }
        let object = self.type_of_expr(file, obj);
        if self.is_any(object) {
            return;
        }
        // `checkNonNullType(getOptionalExpressionType(..))`
        let object = match hir.checked_kind(operand) {
            ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. }
                if chain == Chain::Start =>
            {
                self.non_nullable(object)
            }
            _ => self.non_null_type(object),
        };
        // `getIndexedAccessTypeOrUndefined`: the index expression then represents any string, and no property is looked
        // up.
        if matches!(hir.checked_kind(operand), ExprKind::Index { .. })
            && self.is_string_index_signature_only(object)
        {
            return;
        }
        // `links.resolvedSymbol`
        if is_private && !self.is_private_name_in_reach(file, operand, object, name) {
            return;
        }
        let Some((prop, mapper)) = self.get_property_of_type(object, name) else {
            return;
        };
        if self.is_readonly_symbol(prop) {
            self.error_at((file, start, end), 2704, &[]);
            return;
        }
        let ty = self.type_of_prop(prop, mapper);
        self.check_delete_expression_must_be_optional((file, start, end), ty, prop.flags);
    }

    /// `checkDeleteExpressionMustBeOptional`
    pub(super) fn check_delete_expression_must_be_optional(
        &mut self,
        (file, start, end): (FileId, u32, u32),
        ty: TypeId,
        flags: PropFlags,
    ) {
        if !self.reports_null_checks(file)
            || self.is_any(ty)
            || ty == TypeId::UNKNOWN
            || ty.is_never()
        {
            return;
        }
        let is_optional = if self.module_options(file).exact_optional_property_types {
            flags.contains(PropFlags::OPTIONAL)
        } else {
            self.is_possibly_undefined(ty)
        };
        if !is_optional {
            self.error_at((file, start, end), 2790, &[]);
        }
    }
}
