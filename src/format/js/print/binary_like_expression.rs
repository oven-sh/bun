//! `a + b`, `a && b`. Prettier's `printBinaryishExpression`.

use super::flow::is_match_expression_case;
use crate::js::parentheses::expression::needs_parentheses;
use crate::js::utils::typecast::{
    comments_of_expression, has_comments, has_leading_own_line_comment, is_cast_target,
    is_cast_target_that_hides_its_kind, is_chain_expression_without_comments,
};
use crate::prelude::*;
use crate::{format_args, write};
use smallvec::{SmallVec, smallvec};

/// ESTree's `BinaryExpression` or `LogicalExpression`. Not `a, b`.
#[derive(Debug, Clone, Copy)]
pub(crate) struct BinaryLikeExpression<'a> {
    expr: Expr<'a>,
    operator: BinOp,
    left: Expr<'a>,
    right: Expr<'a>,
}

impl<'a> BinaryLikeExpression<'a> {
    #[inline]
    pub(crate) fn new(e: Expr<'a>) -> Option<Self> {
        let operator = e.binary_op().filter(|operator| *operator != BinOp::Comma)?;
        Some(BinaryLikeExpression {
            expr: e,
            operator,
            left: e.left()?,
            right: e.right()?,
        })
    }

    fn is_logical(&self) -> bool {
        self.operator.is_logical()
    }

    /// Prettier's `isHackStylePipeline`.
    fn is_hack_style_pipeline(&self) -> bool {
        self.operator == BinOp::UShr && self.expr.proposal() == Some(Proposal::HackPipeline)
    }

    fn parent(&self) -> AstNodes<'a> {
        self.expr.ast_parent()
    }

    /// True if it's the condition of `parent`: `if (a + b) {}`, `switch (a + b) {}`.
    fn is_inside_condition(&self, parent: AstNodes<'a>) -> bool {
        match parent {
            AstNodes::IfStatement(statement)
            | AstNodes::DoWhileStatement(statement)
            | AstNodes::WhileStatement(statement)
            | AstNodes::SwitchStatement(statement) => match statement.kind() {
                StmtKind::If { test, .. }
                | StmtKind::DoWhile { test, .. }
                | StmtKind::While { test, .. }
                | StmtKind::Switch { expr: test, .. } => test == self.expr,
                _ => false,
            },
            _ => false,
        }
    }

    /// Returns the left side if it's printed as part of the same chain: the `a + b` in `a + b + c`.
    fn can_flatten(&self, f: &Formatter<'a>) -> Option<BinaryLikeExpression<'a>> {
        BinaryLikeExpression::new(self.left).filter(|left| {
            (should_flatten(self.operator, left.operator)
                || (self.expr.is_pipeline() && left.expr.is_pipeline()))
                && !is_cast_target(left.expr, f)
        })
    }

    /// Returns the right side if it's a logical expression with the same operator: `a && (b && c)`. Prettier rebalances
    /// the tree after parsing, so it sees `(a && b) && c`.
    fn right_with_same_operator(&self, f: &Formatter<'a>) -> Option<BinaryLikeExpression<'a>> {
        match self.is_logical() && !skips_logical_rebalancing(f) {
            true => BinaryLikeExpression::new(self.right)
                .filter(|right| right.operator == self.operator && !is_cast_target(right.expr, f)),
            false => None,
        }
    }

    /// The right side in the tree that decides what's inlined: the `c` of `a && (b && c)`.
    fn last_operand(&self, f: &Formatter<'a>) -> Expr<'a> {
        let mut last = *self;
        while let Some(right) = last.right_with_same_operator(f)
            && !parentheses_on_the_right_prevent_inlining(f)
        {
            last = right;
        }
        last.right
    }

    /// What's printed after the operator: the `b` of `a && ((b && c) && d)`.
    fn next_operand(&self, f: &Formatter<'a>) -> Expr<'a> {
        let Some(mut first) = self.right_with_same_operator(f) else {
            return self.right;
        };
        while let Some(left) = first.can_flatten(f) {
            first = left;
        }
        first.left
    }

    /// True if what follows the operator stays on its line.
    fn is_next_operand_inlined(&self, f: &Formatter<'a>) -> bool {
        let next = self.next_operand(f);
        (next == self.right || !parentheses_on_the_right_prevent_inlining(f))
            && is_inlined_operand(next, f)
    }

    /// Prettier's `shouldInlineLogicalExpression`: `a && { b }`, `a || [b]`, `a && <b />`.
    pub(crate) fn should_inline_logical_expression(&self, f: &Formatter<'a>) -> bool {
        self.is_logical() && is_inlined_operand(self.last_operand(f), f)
    }

    /// Prettier's `isInlineLogicalExpression`: every operand of the chain but the first stays on its operator's line.
    fn is_inline_logical_expression(&self, f: &Formatter<'a>) -> bool {
        let mut links: SmallVec<[Self; 4]> = smallvec![*self];
        while let Some(link) = links.pop() {
            if !link.is_next_operand_inlined(f) {
                return false;
            }
            links.extend(link.can_flatten(f));
            links.extend(link.right_with_same_operator(f));
        }
        true
    }

    /// True if `parent` already indents it.
    fn should_not_indent_if_parent_indents(&self, parent: AstNodes<'a>, f: &Formatter<'a>) -> bool {
        match parent {
            AstNodes::Program(_) => match f.options().in_html.root {
                // Prettier's `NGRoot`.
                HtmlRoot::NgAction | HtmlRoot::NgDirective | HtmlRoot::NgInterpolation => false,
                // A `File`.
                HtmlRoot::SvelteExpression => false,
                // Same for `__ng_binding`, and `JsExpressionRoot`.
                _ => self.operator != BinOp::BitOr,
            },
            AstNodes::ReturnStatement(_)
            | AstNodes::ThrowStatement(_)
            | AstNodes::YieldExpression(_)
            | AstNodes::ForStatement(_)
            | AstNodes::TemplateLiteral(_)
            | AstNodes::UnaryExpression(_) => true,
            AstNodes::JSXExpressionContainer(_) => {
                matches!(parent.parent(), AstNodes::JSXAttribute(_))
            }
            AstNodes::ExpressionStatement(statement) => statement.is_arrow_function_body(),
            AstNodes::ConditionalExpression(conditional) => {
                !matches!(
                    parent.parent(),
                    AstNodes::ReturnStatement(_)
                        | AstNodes::ThrowStatement(_)
                        | AstNodes::CallExpression(_)
                        | AstNodes::NewExpression(_)
                ) || (f.options().in_html.root.is_angular()
                    && is_argument_of_angular_pipe(conditional))
            }
            // `Boolean(a && b)`
            AstNodes::CallExpression(call_expression) => {
                call_expression.as_call_like().is_some_and(|call| {
                    let callee = call.callee();
                    callee != self.expr
                        && !call_expression.is_optional()
                        && call.args().len() == 1
                        && matches!(callee.kind(), ExprKind::Ident(_))
                        && callee.text() == b"Boolean"
                })
            }
            _ => false,
        }
    }
}

impl Spanned for BinaryLikeExpression<'_> {
    fn span(&self) -> Span {
        self.expr.span()
    }
}

pub(crate) fn write_binary_like_expression<'a>(e: Expr<'a>, f: &mut Formatter<'a>) {
    if let Some(binary) = BinaryLikeExpression::new(e) {
        binary.fmt(f);
    }
}

impl<'a> Format<'a> for BinaryLikeExpression<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        if self.operator != BinOp::BitOr || f.options().in_html.root != HtmlRoot::VueExpression {
            return self.write(f);
        }
        // Prettier's `isVueFilterSequenceExpression`: every ancestor up to the root is also a `|` expression. The
        // ancestors are being written right now, so the flag in the context holds their answer.
        let is_filter_sequence = match self.parent() {
            AstNodes::Program(_) => true,
            AstNodes::BinaryExpression(parent) if parent.binary_op() == Some(BinOp::BitOr) => {
                f.context().is_vue_filter_sequence.get()
            }
            _ => false,
        };
        let outer = f
            .context()
            .is_vue_filter_sequence
            .replace(is_filter_sequence);
        self.write(f);
        f.context().is_vue_filter_sequence.set(outer);
    }
}

/// `const a = /** @type {T} */ (⏎b ||⏎c⏎)`: oxfmt looks at the cast's parent, and doesn't indent `c`.
fn cast_parentheses_are_a_node(f: &Formatter<'_>) -> bool {
    !f.options().flavor.is_oxfmt()
}

/// `(⏎a +⏎b⏎)[c]` for oxfmt, `(a +⏎b)[c]` for Prettier.
fn breaks_inside_parentheses_before_brackets(f: &Formatter<'_>) -> bool {
    f.options().flavor.is_oxfmt()
}

impl<'a> BinaryLikeExpression<'a> {
    fn write(&self, f: &mut Formatter<'a>) {
        let parent = self.parent();
        // In that case its parent is a `ParenthesizedExpression` for Prettier, which matches none of the checks below.
        let is_in_type_cast = cast_parentheses_are_a_node(f) && is_cast_target(self.expr, f);

        // A condition has its own indentation and group.
        if !is_in_type_cast && self.is_inside_condition(parent) {
            let position = ChainPosition {
                inside_condition: true,
                is_nested: false,
            };
            return format_flattened_logical_expression(*self, position, f);
        }

        if self.is_hack_style_pipeline() {
            return write!(
                f,
                group(&format_with(|f| {
                    format_flattened_logical_expression(*self, ChainPosition::default(), f)
                }))
            );
        }

        // Positions where it gets parentheses: `(a + b)()`, `!(a + b)`, `(a + b).c`.
        let is_inside_parenthesis = match parent {
            AstNodes::StaticMemberExpression(_) | AstNodes::PrivateFieldExpression(_) => true,
            AstNodes::ComputedMemberExpression(member) => {
                breaks_inside_parentheses_before_brackets(f) && member.object() == Some(self.expr)
            }
            // A unary expression prints the parentheses itself and indents an argument with comments.
            AstNodes::UnaryExpression(_) => !has_comments(self.expr, f),
            _ => parent.is_call_like_callee(self.expr),
        };
        if is_inside_parenthesis && !is_in_type_cast {
            return write!(
                f,
                group(&soft_block_indent(&format_with(|f| {
                    format_flattened_logical_expression(*self, ChainPosition::default(), f)
                })))
            );
        }

        if !is_in_type_cast && self.should_not_indent_if_parent_indents(parent, f) {
            return write!(
                f,
                group(&format_with(|f| format_flattened_logical_expression(
                    *self,
                    ChainPosition::default(),
                    f
                )))
            );
        }

        let inline_logical_expression = self.should_inline_logical_expression(f);
        let should_indent_if_inlines =
            !is_in_type_cast && should_indent_if_parent_inlines(parent, f);
        let parts = split_into_left_and_right_sides(*self, ChainPosition::default(), f);

        if match inline_logical_expression {
            true => self.is_inline_logical_expression(f),
            false => should_indent_if_inlines,
        } {
            return write!(
                f,
                group(&format_with(|f| {
                    f.join().entries(parts.iter());
                }))
            );
        }

        let Some((first, rest)) = parts.split_first() else {
            return;
        };
        // A JSX element at the end gets its own group, so it doesn't break the chain.
        let jsx_element = rest
            .last()
            .and_then(|part| part.only_last_operand())
            .filter(|part| part.is_jsx(f));
        let before_jsx_element = rest
            .last()
            .filter(|_| jsx_element.is_some())
            .and_then(|part| part.without_last_operand(f));
        let tail_parts = match rest {
            [before @ .., _] if jsx_element.is_some() => before,
            _ => rest,
        };

        let group_id = f.group_id("logicalChain");

        let format_non_jsx_parts = format_with(|f| {
            write!(
                f,
                group(&format_args!(
                    first,
                    (!tail_parts.is_empty() || before_jsx_element.is_some()).then_some(indent(
                        &format_with(|f| {
                            f.join()
                                .entries(tail_parts.iter())
                                .entries(before_jsx_element.iter());
                        })
                    ))
                ))
                .with_group_id(Some(group_id))
            );
        });

        match jsx_element {
            Some(jsx_element) => {
                write!(
                    f,
                    group(&format_args!(
                        format_non_jsx_parts,
                        indent_if_group_breaks(&jsx_element, group_id)
                    ))
                );
            }
            None => write!(f, format_non_jsx_parts),
        }
    }
}

/// An operand of a chain of binary expressions.
#[derive(Debug, Copy, Clone)]
enum BinaryLeftOrRightSide<'a> {
    /// The left side of `parent`, which the chain starts with.
    Left {
        parent: BinaryLikeExpression<'a>,
        /// The whole chain.
        chain: BinaryLikeExpression<'a>,
        /// See [`BinaryLeftOrRightSide::Right::is_nested`], for `chain`.
        is_chain_nested: bool,
    },
    /// The operator and the right side of `parent`.
    Right {
        parent: BinaryLikeExpression<'a>,
        /// The chain is the condition of an `if`, a `while`, a `do`-`while` or a `switch`.
        inside_condition: bool,
        operands: Operands,
        /// Prettier's `isNested`: `parent` is written as part of a longer chain instead of as a separate node, so the
        /// chain writes its comments.
        is_nested: bool,
    },
}

/// Selects which operands to write when the right side is a logical expression with the same operator, as in
/// `a && (b && c)`. Any other right side is its own last operand.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
enum Operands {
    All,
    AllButLast,
    Last,
}

/// A chain's position. By default it isn't in a condition and is a separate node.
#[derive(Debug, Copy, Clone, Default)]
struct ChainPosition {
    /// See [`BinaryLeftOrRightSide::Right::inside_condition`].
    inside_condition: bool,
    /// See [`BinaryLeftOrRightSide::Right::is_nested`], for the whole chain.
    is_nested: bool,
}

/// Writes all operands of a chain one after the other.
fn format_flattened_logical_expression<'a>(
    binary: BinaryLikeExpression<'a>,
    position: ChainPosition,
    f: &mut Formatter<'a>,
) {
    let parts = split_into_left_and_right_sides(binary, position, f);
    f.join().entries(parts.iter());
}

/// `(/* comment */ a + b) + c`: writes the leading comments of the expressions in `chain` that aren't written as
/// separate nodes.
fn write_leading_comments_of_nested<'a>(
    chain: BinaryLikeExpression<'a>,
    is_chain_nested: bool,
    f: &mut Formatter<'a>,
) {
    if is_chain_nested {
        write!(f, leading_comments(chain.expr.as_ast_nodes()));
    }
    let mut current = chain;
    while let Some(left) = current.can_flatten(f) {
        write!(f, leading_comments(left.expr.as_ast_nodes()));
        current = left;
    }
}

/// `(/* comment */⏎a + b) + c`: for oxfmt the line only breaks after the comment if `a` doesn't fit behind it.
fn comments_of_nested_lead_first_operand(f: &Formatter<'_>) -> bool {
    f.options().flavor.is_oxfmt()
}

/// Prettier's `hasComment(node.left, CommentCheckFlags.Trailing | CommentCheckFlags.Line)`.
fn has_trailing_line_comment<'a>(left: Expr<'a>, f: &Formatter<'a>) -> bool {
    !f.is_quiet()
        && !is_chain_expression_without_comments(left, f)
        && (comments_of_expression(left, f).trailing.iter()).any(|comment| comment.is_line())
}

impl<'a> Format<'a> for BinaryLeftOrRightSide<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        let (mut binary_like_expression, inside_parenthesis, operands, is_nested) = match *self {
            Self::Left { parent, .. }
                if f.is_quiet()
                    && prints_as_single_text(parent.left)
                    && f.is_at_start_of_group() =>
            {
                return write!(f, parent.left);
            }
            Self::Left {
                parent,
                chain,
                is_chain_nested,
            } => {
                let comments = format_with(|f| {
                    if !f.is_quiet() {
                        write_leading_comments_of_nested(chain, is_chain_nested, f);
                    }
                });
                // In the rebalanced tree it's a right side.
                if is_chain_nested {
                    return write!(f, [comments, parent.left]);
                }
                return match comments_of_nested_lead_first_operand(f) {
                    true => write!(f, group(&format_args!(comments, parent.left))),
                    false => write!(f, [comments, group(&parent.left)]),
                };
            }
            Self::Right {
                parent,
                inside_condition,
                operands,
                is_nested,
            } => (parent, inside_condition, operands, is_nested),
        };
        let logical_operator = binary_like_expression
            .is_logical()
            .then_some(binary_like_expression.operator);
        let outermost = binary_like_expression;

        // `a && (b && c)` is written like `a && b && c`, in one group. Prettier rebalances the
        // tree for that after parsing.
        while let Some(right_logical) = binary_like_expression.right_with_same_operator(f) {
            if operands != Operands::Last {
                let position = ChainPosition {
                    inside_condition: inside_parenthesis,
                    is_nested: true,
                };
                // The last part is written below, or in the next round.
                let parts = split_into_left_and_right_sides(right_logical, position, f);
                if let [next, between @ .., _] = &parts[..] {
                    write_operator_and_operand(binary_like_expression, next, f);
                    // `a && ((b && ((c && ..) && d)) && e)`: this bypasses `Expr`'s `Format` impl, which does the stack
                    // check.
                    if f.context_mut().has_stack_left() {
                        f.join().entries(between.iter());
                    }
                }
            }
            binary_like_expression = right_logical;
        }
        if operands == Operands::AllButLast {
            return;
        }

        let (left, right) = (binary_like_expression.left, binary_like_expression.right);

        let operator_and_right_expression = format_with(|f| {
            if is_angular_pipe(binary_like_expression.operator, f) {
                return write_name_and_arguments_of_angular_pipe(right, f);
            }
            let operand = format_with(|f| match binary_like_expression.is_hack_style_pipeline() {
                true => write_hack_pipe_body(right, inside_parenthesis, f),
                false => write!(f, right),
            });
            write_operator_and_operand(binary_like_expression, &operand, f);
            // `a && (b && c /* comment */)`: in the rebalanced tree the comment trails `c`.
            let mut in_parentheses = binary_like_expression.expr;
            while !f.is_quiet() && in_parentheses != outermost.expr {
                write!(f, trailing_comments(in_parentheses.as_ast_nodes()));
                match in_parentheses.parent() {
                    Node::Expr(parent) => in_parentheses = parent,
                    _ => break,
                }
            }
        });

        // Both are logical expressions, or both are binary expressions, or both are Angular pipes.
        let is_pipe = is_angular_pipe(binary_like_expression.operator, f);
        let is_same_kind = |other: Expr<'a>| match other.binary_op() {
            None | Some(BinOp::Comma) => false,
            Some(operator) => {
                operator.is_logical() == binary_like_expression.is_logical()
                    && is_angular_pipe(operator, f) == is_pipe
            }
        };
        // For Prettier the content of type cast parentheses is inside a `ParenthesizedExpression`.
        let is_operand_of_same_kind = |operand: Expr<'a>| {
            is_same_kind(operand) && !is_cast_target_that_hides_its_kind(operand, f)
        };
        let is_in_same_kind = matches!(binary_like_expression.expr.parent(), Node::Expr(parent) if is_same_kind(parent))
            && !is_cast_target_that_hides_its_kind(binary_like_expression.expr, f);
        let should_group = !(is_in_same_kind
            || (is_pipe && is_argument_of_angular_pipe(binary_like_expression.expr))
            || is_operand_of_same_kind(left)
            || is_operand_of_same_kind(right)
            || (inside_parenthesis && logical_operator.is_some()));

        // A line comment after the left side breaks the line after the operator:
        //
        //     a =
        //       b || // comment
        //       c;
        //
        // Without its own group, the line break belongs to the same group as the comment.
        match should_group {
            true => write!(
                f,
                group(&operator_and_right_expression)
                    .should_expand(has_trailing_line_comment(left, f))
            ),
            false => write!(f, operator_and_right_expression),
        }
        if is_nested && !f.is_quiet() {
            write!(f, trailing_comments(outermost.expr.as_ast_nodes()));
        }
    }
}

/// The `b + %` of `a |> b + %` is written as a part of the chain. Prettier also does that if it needs parentheses, and
/// drops them: `for (a |> (% in b); ; );`.
fn write_hack_pipe_body<'a>(body: Expr<'a>, inside_condition: bool, f: &mut Formatter<'a>) {
    if !f.context_mut().has_stack_left() {
        return;
    }
    let chain = BinaryLikeExpression::new(body)
        .filter(|_| !is_cast_target(body, f) && !needs_parentheses(body, f));
    let position = ChainPosition {
        inside_condition,
        is_nested: true,
    };
    match chain {
        Some(chain) => format_flattened_logical_expression(chain, position, f),
        None => write!(f, group(&body)),
    }
}

/// True if `operator`, which is being written, is the `|` before a Vue filter. The line breaks before it.
fn is_before_vue_filter(operator: BinOp, f: &Formatter<'_>) -> bool {
    operator == BinOp::BitOr && f.context().is_vue_filter_sequence.get()
}

/// oxfmt doesn't rebalance the tree of an Angular expression.
fn skips_logical_rebalancing(f: &Formatter<'_>) -> bool {
    f.options().in_html.root.is_angular() && f.options().html_flavor.is_oxfmt()
}

/// `a && ([b] && [c])`: oxfmt drops the parentheses too, but sees a logical expression after the first `&&`.
fn parentheses_on_the_right_prevent_inlining(f: &Formatter<'_>) -> bool {
    f.options().flavor.is_oxfmt()
}

/// True if an expression with `operator` is Prettier's `NGPipeExpression`. Angular has no bitwise operators:
/// `a | b: c : d` is parsed as `a | b(c, d)`.
#[inline]
pub(crate) fn is_angular_pipe(operator: BinOp, f: &Formatter<'_>) -> bool {
    operator == BinOp::BitOr && f.options().in_html.root.is_angular()
}

/// True if `e`, which is in an Angular expression, is one of the `arguments` of an `NGPipeExpression`.
pub(crate) fn is_argument_of_angular_pipe(e: Expr<'_>) -> bool {
    matches!(e.parent(), Node::Expr(call) if call.tag() == ExprTag::Call
        && call.callee() != Some(e)
        && matches!(call.parent(), Node::Expr(pipe) if pipe.binary_op() == Some(BinOp::BitOr) && pipe.right() == Some(call)))
}

/// `| b: c : d`. `right` is `b(c, d)`.
fn write_name_and_arguments_of_angular_pipe<'a>(right: Expr<'a>, f: &mut Formatter<'a>) {
    let call = right.as_call();
    let name = call.map_or(right, Call::callee);
    write!(
        f,
        [soft_line_break_or_space(), "| ", source_text(name.span())]
    );
    let Some(call) = call else {
        return;
    };
    let arguments = format_with(|f| {
        write!(f, [soft_line_break(), ": "]);
        f.join_with(format_args!(soft_line_break_or_space(), ": "))
            .entries(call.args().iter().map(|argument| {
                format_with(move |f: &mut Formatter<'a>| {
                    let needs_parentheses = matches!(argument.tag(), ExprTag::Cond)
                        || argument.binary_op() == Some(BinOp::BitOr);
                    let (open, close) = (
                        needs_parentheses.then_some("("),
                        needs_parentheses.then_some(")"),
                    );
                    write!(f, align(2, &group(&format_args!(open, argument, close))));
                })
            }));
    });
    write!(f, group(&indent(&arguments)));
}

/// Returns the leading comments of the operand that `right` starts with. `right` is what follows `operator` in the
/// tree.
///
/// `a && (b && c)`: in the tree that Prettier has rebalanced, `b` follows the first `&&`, and the comments that lead
/// `b && c` here lead `b`.
fn leading_comments_of_operand<'a>(
    operator: BinOp,
    right: Expr<'a>,
    f: &Formatter<'a>,
) -> SmallVec<[CommentList<'a>; 2]> {
    let mut lists = SmallVec::new();
    let mut operand = right;
    loop {
        lists.push(comments_of_expression(operand, f).leading);
        let starts_with = BinaryLikeExpression::new(operand).filter(|it| {
            it.is_logical()
                && it.operator == operator
                && !skips_logical_rebalancing(f)
                && !is_cast_target(it.expr, f)
        });
        match starts_with {
            Some(logical) => operand = logical.left,
            None => return lists,
        }
    }
}

/// Prettier's `hasLeadingOwnLineComment(options.originalText, rightNodeToCheckComments)`.
fn operand_has_leading_own_line_comment<'a>(
    binary: BinaryLikeExpression<'a>,
    f: &Formatter<'a>,
) -> bool {
    if f.is_quiet() {
        return false;
    }
    let mut comments = leading_comments_of_operand(binary.operator, binary.right, f);
    let next = binary.next_operand(f);
    // An element wraps its own comments in parentheses. In the rebalanced tree what trails `b` trails `a && b`.
    if next.tag() == ExprTag::Jsx
        && let Some(own) = comments.pop()
        && (next == binary.right || !own.is_empty())
        && has_leading_own_line_comment(next, f)
    {
        return true;
    }
    (comments.into_iter().flatten()).any(|comment| comment.has_newline_after())
}

/// `operand` writes the [`BinaryLikeExpression::next_operand`].
fn write_operator_and_operand<'a>(
    binary: BinaryLikeExpression<'a>,
    operand: &impl Format<'a>,
    f: &mut Formatter<'a>,
) {
    if !(binary.is_logical() && binary.is_next_operand_inlined(f)) {
        write_operator(binary, f);
        return write!(f, operand);
    }
    write!(f, [operator_after_space(binary.operator), space()]);
    match operand_has_leading_own_line_comment(binary, f) {
        true => write!(f, soft_line_indent_or_space(operand)),
        false => write!(f, operand),
    }
}

/// Writes the operator and the whitespace and comments around it.
fn write_operator<'a>(binary: BinaryLikeExpression<'a>, f: &mut Formatter<'a>) {
    let (operator, right) = (binary.operator, binary.right);
    let is_operator_at_end = f.options().experimental_operator_position.is_end();
    let is_pipeline =
        operator == BinOp::UShr && matches!(right.parent(), Node::Expr(it) if it.is_pipeline());
    let text = if is_pipeline { "|>" } else { operator.as_str() };
    let line_before_operator = is_pipeline || is_before_vue_filter(operator, f);
    // At the end of the line, the operator is written the same with and without comments.
    let leading_comments = match f.is_quiet() || (is_operator_at_end && !line_before_operator) {
        true => SmallVec::new(),
        false => leading_comments_of_operand(operator, right, f),
    };
    let has_leading_own_line_comment = match right.tag() == ExprTag::Jsx {
        true => operand_has_leading_own_line_comment(binary, f),
        false => {
            (leading_comments.iter().copied().flatten()).any(|comment| comment.has_newline_after())
        }
    };
    if line_before_operator && !has_leading_own_line_comment {
        return write!(f, [soft_line_break_or_space(), text, space()]);
    }
    if is_operator_at_end {
        let text = if is_pipeline {
            " |>"
        } else {
            operator_after_space(operator)
        };
        return write!(f, [text, soft_line_break_or_space()]);
    }
    // A comment that ends its line stays before the operator.
    let has_comment_before_operator = has_leading_own_line_comment
        && !(leading_comments.iter().copied().flatten())
            .any(|comment| comment.looks_like_type_cast());
    if has_comment_before_operator {
        // Prettier prints a space here. It shows up before a line comment that trails the left side, and it's one more
        // column that has to fit.
        let space = writes_space_before_comments_before_operator(f).then_some(" ");
        write!(f, [space, soft_line_break_or_space()]);
        for comments in leading_comments {
            write!(f, FormatLeadingComments::Comments(comments));
        }
    } else {
        write!(f, soft_line_break_or_space());
    }
    write!(f, [text, space()]);
}

/// oxfmt has no such space.
fn writes_space_before_comments_before_operator(f: &Formatter<'_>) -> bool {
    !f.options().flavor.is_oxfmt()
}

/// A space and `operator`.
fn operator_after_space(operator: BinOp) -> &'static str {
    match operator {
        BinOp::Add => " +",
        BinOp::Sub => " -",
        BinOp::Mul => " *",
        BinOp::Div => " /",
        BinOp::Rem => " %",
        BinOp::Pow => " **",
        BinOp::Shl => " <<",
        BinOp::Shr => " >>",
        BinOp::UShr => " >>>",
        BinOp::BitAnd => " &",
        BinOp::BitOr => " |",
        BinOp::BitXor => " ^",
        BinOp::Lt => " <",
        BinOp::Le => " <=",
        BinOp::Gt => " >",
        BinOp::Ge => " >=",
        BinOp::EqEq => " ==",
        BinOp::NotEq => " !=",
        BinOp::EqEqEq => " ===",
        BinOp::NotEqEq => " !==",
        BinOp::In => " in",
        BinOp::Instanceof => " instanceof",
        BinOp::And => " &&",
        BinOp::Or => " ||",
        BinOp::Nullish => " ??",
        BinOp::Comma => " ,",
    }
}

/// True if `right`, the right side of a logical expression, stays on the operator's line.
fn is_inlined_operand<'a>(right: Expr<'a>, f: &Formatter<'a>) -> bool {
    let is_inlined = match right.tag() {
        ExprTag::Object | ExprTag::Array => match right.kind() {
            ExprKind::Object(props) => !props.is_empty(),
            ExprKind::Array(elements) => !elements.is_empty(),
            _ => false,
        },
        ExprTag::Jsx => true,
        _ => false,
    };
    is_inlined && !is_cast_target_that_hides_its_kind(right, f)
}

/// True if `e` is printed as a single text on one line.
fn prints_as_single_text(e: Expr<'_>) -> bool {
    matches!(
        e.tag(),
        ExprTag::Ident
            | ExprTag::This
            | ExprTag::Number
            | ExprTag::True
            | ExprTag::False
            | ExprTag::Null
    )
}

impl<'a> BinaryLeftOrRightSide<'a> {
    fn is_jsx(&self, f: &Formatter<'a>) -> bool {
        let last = match *self {
            BinaryLeftOrRightSide::Left { parent, .. } => parent.left,
            BinaryLeftOrRightSide::Right { parent, .. } => parent.last_operand(f),
        };
        last.tag() == ExprTag::Jsx
    }

    fn with_operands(&self, operands: Operands) -> Option<Self> {
        match *self {
            BinaryLeftOrRightSide::Left { .. } => None,
            BinaryLeftOrRightSide::Right {
                parent,
                inside_condition,
                is_nested,
                ..
            } => Some(BinaryLeftOrRightSide::Right {
                parent,
                inside_condition,
                operands,
                is_nested,
            }),
        }
    }

    fn only_last_operand(&self) -> Option<Self> {
        self.with_operands(Operands::Last)
    }

    /// Returns `None` if there's only one.
    fn without_last_operand(&self, f: &Formatter<'a>) -> Option<Self> {
        match self {
            BinaryLeftOrRightSide::Right { parent, .. }
                if parent.right_with_same_operator(f).is_some() =>
            {
                self.with_operands(Operands::AllButLast)
            }
            _ => None,
        }
    }
}

/// Returns the operands of a chain in order: first the leftmost operand, which isn't itself part of the chain, then the
/// right side of each expression on the way up.
fn split_into_left_and_right_sides<'a>(
    binary: BinaryLikeExpression<'a>,
    position: ChainPosition,
    f: &Formatter<'a>,
) -> SmallVec<[BinaryLeftOrRightSide<'a>; 4]> {
    let ChainPosition {
        inside_condition,
        is_nested,
    } = position;
    let mut items = SmallVec::new();
    let mut current = binary;
    loop {
        items.push(BinaryLeftOrRightSide::Right {
            parent: current,
            inside_condition,
            operands: Operands::All,
            is_nested: is_nested || current.expr != binary.expr,
        });
        match current.can_flatten(f) {
            Some(left) => current = left,
            None => break,
        }
    }
    items.push(BinaryLeftOrRightSide::Left {
        parent: current,
        chain: binary,
        is_chain_nested: is_nested,
    });
    items.reverse();
    items
}

/// ```js
/// a = {                 a = {
///   ["b" +                ["b" +
///     "c"]() {},          "c"]() {},
/// };                    };
/// ```
///
/// Prettier is on the left and oxfmt on the right. Both print the key of `["b" + "c"]: 1` like the right one.
fn key_of_method_is_indented(f: &Formatter<'_>) -> bool {
    !f.options().flavor.is_oxfmt()
}

/// True if `parent` keeps it on its operator's line, so it has to indent itself.
fn should_indent_if_parent_inlines(parent: AstNodes<'_>, f: &Formatter<'_>) -> bool {
    match parent {
        AstNodes::ObjectProperty(property) => {
            (matches!(property.kind(), PropKind::Init | PropKind::Shorthand)
                || !key_of_method_is_indented(f))
                && !is_match_expression_case(property)
        }
        AstNodes::AssignmentExpression(_)
        | AstNodes::AssignmentTargetPropertyProperty(_)
        | AstNodes::VariableDeclarator(_)
        | AstNodes::PropertyDefinition(_) => true,
        _ => false,
    }
}

/// Prettier's `shouldFlatten`: true if `a op b parent_op c` is printed as one chain.
pub(crate) fn should_flatten(parent_operator: BinOp, operator: BinOp) -> bool {
    let precedence = operator.precedence();
    if parent_operator.precedence() != precedence {
        return false;
    }
    match precedence {
        // `**` is right associative. `(a == b) == c`, `(a << 3) << 4`.
        Precedence::Exponentiation | Precedence::Equals | Precedence::Shift => false,
        // `(a * 3) % 5`, `(a * 3) / 5`
        Precedence::Multiply => {
            !parent_operator.is_remainder()
                && !operator.is_remainder()
                && parent_operator == operator
        }
        // `(a < b) > c`
        _ => !(parent_operator == BinOp::Gt && operator == BinOp::Lt),
    }
}
