//! Assignment targets, checked the way oxc's parser checks them.
//!
//! oxc parses the left side as an expression and converts it once it reaches the operator (`CoverGrammar` in its
//! source). Most failures are fatal, so the parser stops there and reports nothing after them.

use super::{Stage, SyntaxError};
use crate::ast::{
    Chain, Expr, ExprKind, ExprTag, File, List, Node, Prop, PropKind, StmtKind, StmtTag, UnOp,
};
use crate::span::Span;
use crate::tokens::skip_trivia;
use bun_sema::hir::{self, rare};
use bun_sema::oxc_errors::Oxc;

fn stage_of(problem: &Oxc) -> Stage {
    match problem {
        Oxc::CannotAssign
        | Oxc::AssignedInstantiation
        | Oxc::SpreadNotLast
        | Oxc::UnexpectedToken => Stage::Fatal,
        _ => Stage::Parser,
    }
}

struct Found {
    /// How far oxc has read when it reports the error.
    noticed: u32,
    label: Span,
    problem: Oxc,
}

struct Targets<'a> {
    file: &'a File<'a>,
    found: Vec<Found>,
    /// `Found::noticed` for the target being converted.
    noticed: u32,
}

fn is_update(op: UnOp) -> bool {
    matches!(
        op,
        UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec
    )
}

/// oxc's `get_inner_expression`
fn innermost(mut it: Expr) -> Expr {
    loop {
        it = match it.kind() {
            ExprKind::As { expr, .. }
            | ExprKind::Satisfies { expr, .. }
            | ExprKind::Instantiation { expr, .. }
            | ExprKind::AsConst(expr)
            | ExprKind::NonNull(expr) => expr,
            _ => return it,
        };
    }
}

fn is_name_or_member(it: Expr) -> bool {
    match it.tag() {
        ExprTag::Ident => true,
        ExprTag::Dot | ExprTag::Index => it.chain() == Chain::No,
        _ => false,
    }
}

impl<'a> Targets<'a> {
    fn report(&mut self, label: Span, problem: Oxc) {
        self.found.push(Found {
            noticed: self.noticed,
            label,
            problem,
        });
    }

    /// Records a fatal error. Returns `false`, which every conversion propagates so that nothing more is converted.
    fn stop(&mut self, label: Span, problem: Oxc) -> bool {
        self.report(label, problem);
        false
    }

    /// `AssignmentTarget::cover`
    fn target(&mut self, it: Expr<'a>) -> bool {
        if !bun_core::StackCheck::init().is_safe_to_recurse() {
            return true;
        }
        match it.kind() {
            ExprKind::Array(elements) if !it.is_parenthesized() => self.array(elements),
            ExprKind::Object(props) if !it.is_parenthesized() => self.object(props),
            _ => self.simple(it),
        }
    }

    /// `SimpleAssignmentTarget::cover`
    fn simple(&mut self, it: Expr<'a>) -> bool {
        match it.kind() {
            ExprKind::Array(_) | ExprKind::Object(_) if it.is_parenthesized() => {
                let parentheses = it.parens().next().unwrap_or_else(|| it.span());
                self.stop(parentheses, Oxc::CannotAssign)
            }
            _ if is_name_or_member(it) => true,
            ExprKind::As { expr, .. }
            | ExprKind::Satisfies { expr, .. }
            | ExprKind::AsConst(expr)
            | ExprKind::NonNull(expr)
                if is_name_or_member(innermost(expr)) =>
            {
                true
            }
            ExprKind::Instantiation { .. } => self.stop(it.span(), Oxc::AssignedInstantiation),
            ExprKind::Unary {
                op: UnOp::PreInc | UnOp::PreDec,
                ..
            } if !it.is_parenthesized() => {
                // In `++ ++a`, oxc starts the span of `++a` at the first `++`.
                let mut first = it;
                while let Node::Expr(parent) = first.parent()
                    && matches!(parent.as_unary(), Some((UnOp::PreInc | UnOp::PreDec, _)))
                    && !first.is_parenthesized()
                {
                    first = parent;
                }
                self.stop(
                    Span::new(first.span().start, it.span().end),
                    Oxc::CannotAssign,
                )
            }
            _ => self.stop(it.span(), Oxc::CannotAssign),
        }
    }

    /// `AssignmentTargetMaybeDefault::cover`
    fn maybe_default(&mut self, it: Expr<'a>) -> bool {
        match it.as_assign() {
            // Its left side was converted when the parser got to its operator.
            Some((op, ..)) if !it.is_parenthesized() => {
                if op.is_some() {
                    self.report(it.span(), Oxc::DefaultWithOperator);
                }
                true
            }
            _ => self.target(it),
        }
    }

    fn comma_after_rest(&mut self, rest_end: u32) {
        let at = skip_trivia(self.file.text(), rest_end);
        if self.file.text().get(at as usize) == Some(&b',') {
            self.report(Span::new(at, at + 1), Oxc::CommaAfterRest);
        }
    }

    /// `ArrayAssignmentTarget::cover`
    fn array(&mut self, elements: List<'a, Expr<'a>>) -> bool {
        let last = elements.len().wrapping_sub(1);
        for (i, element) in elements.iter().enumerate() {
            let should_continue = match element.kind() {
                ExprKind::Missing => true,
                ExprKind::Spread(_) if i != last => self.stop(element.span(), Oxc::SpreadNotLast),
                ExprKind::Spread(argument) => {
                    let inner = innermost(argument);
                    if !is_name_or_member(inner)
                        && !matches!(inner.tag(), ExprTag::Array | ExprTag::Object)
                    {
                        self.report(argument.outer_span(), Oxc::InvalidRestInAssignment);
                    }
                    let should_continue = self.target(argument);
                    if should_continue {
                        self.comma_after_rest(element.span().end);
                    }
                    should_continue
                }
                _ => self.maybe_default(element),
            };
            if !should_continue {
                return false;
            }
        }
        true
    }

    /// `ObjectAssignmentTarget::cover`
    fn object(&mut self, props: List<'a, Prop<'a>>) -> bool {
        let last = props.len().wrapping_sub(1);
        for (i, prop) in props.iter().enumerate() {
            let should_continue = match (prop.kind(), prop.value()) {
                (PropKind::Spread, _) if i != last => self.stop(prop.span(), Oxc::SpreadNotLast),
                (PropKind::Spread, Some(argument)) => {
                    if !is_name_or_member(innermost(argument)) {
                        self.report(argument.outer_span(), Oxc::InvalidRestInAssignment);
                    }
                    self.comma_after_rest(prop.span().end);
                    self.target(argument)
                }
                (PropKind::Init, Some(value)) => self.maybe_default(value),
                (PropKind::Method | PropKind::Getter | PropKind::Setter, _) => {
                    let function = prop.func().map(|it| it.span_from_params());
                    self.stop(function.unwrap_or_else(|| prop.span()), Oxc::CannotAssign)
                }
                _ => true,
            };
            if !should_continue {
                return false;
            }
        }
        true
    }
}

/// oxc's errors for the targets of assignments, `++`, `--`, `for-in` and `for-of`.
pub(super) fn errors<'a>(file: &'a File<'a>) -> Vec<SyntaxError> {
    if !file.has_rare_syntax(rare::ODD_TARGET) {
        return Vec::new();
    }
    let mut targets = Targets {
        file,
        found: Vec::new(),
        noticed: 0,
    };
    // Scan all expressions instead of using the index by kind, which may not be needed for anything else.
    for (i, raw) in file.hir.exprs.iter().enumerate() {
        let target = match raw.kind {
            hir::ExprKind::Assign { target, .. } => target,
            hir::ExprKind::Unary { op, operand } if is_update(op) => operand,
            _ => continue,
        };
        let target = Expr::new(file, target);
        if is_name_or_member(target) || file.expr_in_tree(i).is_none() {
            continue;
        }
        targets.noticed = target.outer_span().end;
        let hir::ExprKind::Assign { op, .. } = raw.kind else {
            targets.simple(target);
            continue;
        };
        if op.is_some()
            && matches!(target.tag(), ExprTag::Array | ExprTag::Object)
            && !target.is_parenthesized()
        {
            targets.report(target.span(), Oxc::PatternWithOperator);
        }
        targets.target(target);
    }
    for tag in [StmtTag::ForIn, StmtTag::ForOf] {
        for it in file.stmts_of_kind(tag) {
            if let StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. } = it.kind()
                && let StmtKind::Expr(target) = left.kind()
                && !is_name_or_member(target)
            {
                targets.noticed = target.outer_span().end;
                // oxc looks for a `yield` operand whenever the line continues, and finds the `in`.
                let is_yield = matches!(target.kind(), ExprKind::Yield { value: None, .. });
                let keyword = skip_trivia(file.text(), target.span().end);
                let between = file.slice(Span::after(target.span(), keyword));
                if is_yield
                    && tag == StmtTag::ForIn
                    && !target.is_parenthesized()
                    && !bun_core::strings::contains_js_line_break(between)
                {
                    targets.noticed = keyword;
                    targets.stop(Span::new(keyword, keyword + 2), Oxc::UnexpectedToken);
                    continue;
                }
                targets.target(target);
            }
        }
    }
    // oxc converts a target once it has read the operator after it. If TypeScript's parser has an error before that
    // point, the tree has a hole and oxc's parser has already given up at that error.
    let gives_up_at = super::super::first_parser_error(file).map(|it| it.map_or(0, |it| it.start));
    (targets.found.into_iter())
        .filter(|it| gives_up_at.is_none_or(|at| skip_trivia(file.text(), it.noticed) < at))
        .map(|it| {
            let stage = stage_of(&it.problem);
            SyntaxError::oxc_error(it.label, it.problem)
                .stage(stage)
                .noticed_at(it.noticed)
        })
        .collect()
}
