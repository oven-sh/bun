use bun_sort::SortByNumber;
use bun_lint::prelude::*;
use bun_lint_oxlint::ast_util::{get_inner_expression, plain};
use smallvec::{SmallVec, smallvec};
use std::cell::OnceCell;

/// Require braces around arrow function bodies.
pub struct ArrowBodyStyle {
    mode: Mode,
    require_return_for_object_literal: bool,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Mode {
    Always,
    AsNeeded,
    Never,
}

const UNEXPECTED_OTHER_BLOCK: &Message = &Message::new(
    "unexpectedOtherBlock",
    "Unexpected block statement surrounding arrow body.",
);
const UNEXPECTED_EMPTY_BLOCK: &Message = &Message::new(
    "unexpectedEmptyBlock",
    "Unexpected block statement surrounding arrow body; put a value of `undefined` immediately after the `=>`.",
);
const UNEXPECTED_OBJECT_BLOCK: &Message = &Message::new(
    "unexpectedObjectBlock",
    "Unexpected block statement surrounding arrow body; parenthesize the returned value and move it immediately after the `=>`.",
);
const UNEXPECTED_SINGLE_BLOCK: &Message = &Message::new(
    "unexpectedSingleBlock",
    "Unexpected block statement surrounding arrow body; move the returned value immediately after the `=>`.",
);
const EXPECTED_BLOCK: &Message = &Message::new(
    "expectedBlock",
    "Expected block statement surrounding arrow body.",
);

const RETURN_LEN: u32 = "return".len() as u32;

/// ESLint's `hasASIProblem`: without the `}` that ends `body`, what follows it would continue the expression. Also true
/// before the `<` of a type assertion or a JSX element, where ESLint and oxlint remove the `}`.
fn has_asi_problem<'a>(file: &'a File<'a>, body: Span) -> bool {
    let text = file.text();
    match text.get(skip_trivia(text, body.end) as usize) {
        Some(b'(' | b'[' | b'/' | b'`' | b'+' | b'-' | b'*' | b'<') => true,
        // A class member can have one of these names.
        Some(b'i') => file.token_after(body).is_some_and(|it| it.is("in") || it.is("instanceof")),
        _ => false,
    }
}

/// Positions that only a few fixes need, computed lazily.
#[derive(Default)]
pub struct State<'a> {
    /// The start of each `for` initializer, in source order, with the greatest end among it and the ones before it.
    for_loop_initializers: OnceCell<Vec<(u32, u32)>>,
    /// The end of the left side of each `in` operator, in ascending order.
    in_operators: OnceCell<Vec<u32>>,
    /// The object literals, in source order.
    objects: OnceCell<Vec<Expr<'a>>>,
}

impl<'a> State<'a> {
    /// Returns the object literal that starts at `offset`.
    fn object_at(&self, file: &'a File<'a>, offset: u32) -> Option<Expr<'a>> {
        let objects = self.objects.get_or_init(|| {
            let mut objects: Vec<_> = file.exprs_of_kind(ExprTag::Object).collect();
            utils::sort::sort_unstable_by_key(&mut objects, |it| it.span().start);
            objects
        });
        let at = objects.binary_search_by_key(&offset, |it| it.span().start).ok()?;
        objects.get(at).copied()
    }

    /// ESLint's `isInsideForLoopInitializer`.
    fn is_inside_for_loop_initializer(&self, e: Expr<'_>) -> bool {
        let initializers = self.for_loop_initializers.get_or_init(|| {
            let initializers = e.file().stmts_of_kind(StmtTag::For).filter_map(|statement| match statement.kind() {
                StmtKind::For { init: Some(init), .. } => Some(match init.kind() {
                    StmtKind::Expr(head) => head.span(),
                    _ => init.span(),
                }),
                _ => None,
            });
            let mut initializers: Vec<_> = initializers.map(|it| (it.start, it.end)).collect();
            initializers.sort_numbers();
            let mut greatest_end = 0;
            for (_, end) in &mut initializers {
                greatest_end = greatest_end.max(*end);
                *end = greatest_end;
            }
            initializers
        });
        let start = e.span().start;
        let before = initializers.partition_point(|it| it.0 <= start);
        before.checked_sub(1).and_then(|last| initializers.get(last)).is_some_and(|it| it.1 > start)
    }

    /// True if there's an `in` operator anywhere in `e`.
    fn has_in_operator(&self, e: Expr<'_>) -> bool {
        let operators = self.in_operators.get_or_init(|| {
            let operators = e.file().exprs_of_kind(ExprTag::Binary).filter_map(|it| match it.kind() {
                ExprKind::Binary { op: BinOp::In, left, .. } => Some(left.span().end),
                _ => None,
            });
            let mut operators: Vec<_> = operators.collect();
            operators.sort_numbers();
            operators
        });
        let span = e.span();
        operators.get(operators.partition_point(|&it| it < span.start)).is_some_and(|&it| it < span.end)
    }
}

/// Turns the block body `{ return argument; }`, at `body`, into an expression body.
fn remove_block<'a>(
    fixer: Fixer<'a>,
    state: &State<'a>,
    arrow: Expr<'a>,
    body: Span,
    statement: Stmt<'a>,
    argument: Expr<'a>,
) -> Option<Vec<Fix>> {
    let file = fixer.file();
    if has_asi_problem(file, body) {
        return None;
    }
    let opening_brace = Span::new(body.start, body.start + 1);
    let closing_brace = Span::new(body.end - 1, body.end);
    let whole = statement.span();
    let keyword = Span::new(whole.start, whole.start + RETURN_LEN);
    let first_value = Span::empty(skip_trivia(file.text(), keyword.end));
    let last_value = Span::empty(whole.end);
    let comments_exist = file.comments_exist_between(opening_brace, first_value)
        || file.comments_exist_between(last_value, closing_brace);

    // Without comments, the whitespace around the value is removed too.
    let mut fixes = if comments_exist {
        vec![
            fixer.remove(opening_brace),
            fixer.remove(closing_brace),
            fixer.remove(keyword),
        ]
    } else {
        vec![
            fixer.remove(Span::new(opening_brace.start, first_value.start)),
            fixer.remove(Span::new(last_value.end, closing_brace.end)),
        ]
    };

    let starts_with_brace = file.text().get(first_value.start as usize) == Some(&b'{');
    let is_sequence = matches!(
        argument.kind(),
        ExprKind::Binary {
            op: BinOp::Comma,
            ..
        }
    );
    if (starts_with_brace
        || is_sequence
        || (state.is_inside_for_loop_initializer(arrow) && state.has_in_operator(arrow)))
        && !argument.is_parenthesized()
    {
        fixes.push(fixer.insert_before(first_value, "("));
        fixes.push(fixer.insert_after(last_value, ")"));
    }

    if let Some(semicolon) = statement.semicolon() {
        fixes.push(fixer.remove(semicolon));
    }
    Some(fixes)
}

/// `a as T`, `a satisfies T` or `a!`, not `<T>a`. The operator can't start a line.
fn is_postfix_type_operator(e: Expr) -> bool {
    matches!(e.tag(), ExprTag::As | ExprTag::AsConst | ExprTag::Satisfies | ExprTag::NonNull)
        && !e.is_angle_bracket_assertion()
}

/// Turns the expression `body` of `arrow`, whose function is `func`, into the block `{return body}`.
fn add_block<'a>(
    fixer: Fixer<'a>,
    state: &State<'a>,
    arrow: Expr<'a>,
    func: Func<'a>,
    body: Expr<'a>,
) -> Option<Vec<Fix>> {
    let file = fixer.file();
    let text = file.text();
    let first = skip_trivia(text, func.arrow_span()?.end);
    let second = skip_trivia(text, first + 1);
    let end = Span::empty(arrow.span().end);

    let is_paren_and_brace =
        text.get(first as usize) == Some(&b'(') && text.get(second as usize) == Some(&b'{');
    let parenthesised_object_literal = is_paren_and_brace
        .then(|| state.object_at(file, second))
        .flatten()
        .filter(|it| !utils::is_assignment_target(*it));

    // The parentheses at `first` are only there for the syntax if they're the object's or the whole body's. The
    // object's don't have to end the body: `() => ({}).foo()`. Any others group, as in `() => ({}.a + 1) * 2`, and
    // stay. ESLint removes those too.
    let needless_parens = parenthesised_object_literal.and_then(|object| {
        let parens = object.parens().chain(body.parens()).find(|it| it.start == first)?;
        let closing_paren = Span::new(parens.end - 1, parens.end);
        // `({}\n) as T`: without the `)`, `as` would start a line, where it isn't an operator.
        let type_operator_would_start_a_line = object.is_parenthesized()
            && matches!(object.parent(), Node::Expr(parent) if is_postfix_type_operator(parent))
            && !ast_utils::is_token_on_same_line(file, object, closing_paren);
        (!type_operator_would_start_a_line).then_some(closing_paren)
    });
    let Some(closing_paren) = needless_parens else {
        return Some(vec![
            fixer.insert_before(Span::empty(first), "{return "),
            fixer.insert_after(end, "}"),
        ]);
    };

    let opening_paren = Span::new(first, first + 1);
    let opening_brace = Span::new(second, second + 1);
    let mut fixes = if ast_utils::is_token_on_same_line(file, opening_paren, opening_brace) {
        vec![fixer.replace(opening_paren, "{return ")]
    } else {
        // A line break after `return` would end the statement.
        vec![
            fixer.replace(opening_paren, "{"),
            fixer.insert_before(opening_brace, "return "),
        ]
    };
    fixes.push(fixer.remove(closing_paren));
    fixes.push(fixer.insert_after(end, "}"));
    Some(fixes)
}

/// oxlint's `starts_with_object_literal`
fn starts_with_object_literal(e: Expr) -> bool {
    let mut at = Some(e).filter(|it| !it.is_chain_root());
    while let Some(e) = at {
        let leftmost = match e.kind() {
            ExprKind::Object(_) => return true,
            ExprKind::Dot { obj, name, .. } if !name.bytes().starts_with(b"#") => obj,
            ExprKind::Index { obj, .. } => obj,
            ExprKind::Call(call) | ExprKind::TaggedTemplate(call) => call.callee(),
            ExprKind::Binary { op, left, .. } if op != BinOp::Comma => left,
            ExprKind::Cond { test, .. } => test,
            _ => return false,
        };
        at = plain(leftmost);
    }
    false
}

/// oxlint's `contains_in_operator`
fn contains_in_operator(e: Expr) -> bool {
    let mut pending: SmallVec<[Expr; 8]> = smallvec![e];
    while let Some(e) = pending.pop() {
        let inner = get_inner_expression(e);
        if inner.is_chain_root() {
            continue;
        }
        match inner.kind() {
            // `#a in b` is a different kind of node.
            ExprKind::Binary { op: BinOp::In, left, .. } if left.tag() == ExprTag::PrivateIdentifier => {}
            ExprKind::Binary { op: BinOp::In, .. } => return true,
            ExprKind::Binary { left, right, .. } => pending.extend([left, right]),
            ExprKind::Cond { test, yes, no } => pending.extend([test, yes, no]),
            ExprKind::Assign { value, .. } => pending.push(value),
            _ => {}
        }
    }
    false
}

/// oxlint's `is_inside_for_loop_init`. It doesn't count an `arrow` that is itself the whole initializer.
fn is_inside_for_loop_init(arrow: Expr) -> bool {
    for ancestor in Node::Expr(arrow).ancestors() {
        match ancestor {
            Node::Stmt(statement) => {
                if let Some((init, ..)) = statement.as_for() {
                    return init.is_some_and(|init| {
                        init.span().contains(arrow.span())
                            && !matches!(init.kind(), StmtKind::Expr(head) if head == arrow && !arrow.is_parenthesized())
                    });
                }
            }
            Node::Func(func) if !matches!(func.kind(), FnKind::StaticBlock) => return false,
            _ => {}
        }
    }
    false
}

/// oxlint's `fix_block_to_concise`: removes the braces, `return` with one space after it, and the `;`. Everything else
/// stays. As of oxlint 1.98.0, there's no fix if what follows the `}` would continue the body without it.
fn remove_block_as_oxlint<'a>(
    fixer: Fixer<'a>,
    arrow: Expr<'a>,
    body: Span,
    statement: Stmt<'a>,
    argument: Expr<'a>,
) -> Option<Vec<Fix>> {
    let file = fixer.file();
    if has_asi_problem(file, body) {
        return None;
    }
    let text = file.text();
    let inner = get_inner_expression(argument);
    let needs_parens = !argument.is_parenthesized()
        && (starts_with_object_literal(inner)
            || inner.binary_op() == Some(BinOp::Comma)
            || contains_in_operator(argument) && is_inside_for_loop_init(arrow));
    let start = statement.span().start;
    let has_blank = text.get((start + RETURN_LEN) as usize).is_some_and(u8::is_ascii_whitespace);
    let mut fixes = vec![
        fixer.replace(Span::new(body.start, body.start + 1), if needs_parens { "(" } else { "" }),
        fixer.remove(Span::new(start, start + RETURN_LEN + u32::from(has_blank))),
    ];
    fixes.extend(statement.semicolon().map(|it| fixer.remove(it)));
    fixes.push(fixer.replace(Span::new(body.end - 1, body.end), if needs_parens { ")" } else { "" }));
    Some(fixes)
}

/// oxlint's `leading_parenthesized_object`: the object literal in parentheses that `body` starts with, itself or under
/// `as T`, `satisfies T` and `!`.
fn leading_parenthesized_object(body: Expr<'_>) -> Option<Expr<'_>> {
    let mut at = body;
    while !at.is_parenthesized() {
        at = at.operand().filter(|_| is_postfix_type_operator(at))?;
    }
    (at.tag() == ExprTag::Object).then_some(at)
}

/// oxlint's `fix_concise_to_block`, as of oxlint 1.98.0: the parentheses of an object literal that the body starts with
/// go, and what follows them stays. A comment inside them keeps them, unless `object_stays_bare`.
///
/// oxlint 1.98.0 no longer reports `{return ({})}` with `requireReturnForObjectLiteral`. `check_block` still does, as
/// oxlint 1.87.0, and its fix would undo this one. So there `object_stays_bare`, which isn't oxlint's: only the
/// parentheses go, and the `return` is put after their comment, which can end a line. It goes when `check_block`
/// stops looking at the parentheses.
fn add_block_as_oxlint<'a>(fixer: Fixer<'a>, body: Expr<'a>, object_stays_bare: bool) -> Fix {
    let file = fixer.file();
    let whole = body.outer_span();
    let object = leading_parenthesized_object(body).map(|object| {
        let (inner, outer) = (object.span(), object.outer_span());
        let has_comments = file.comments_exist_between(Span::empty(outer.start), inner)
            || file.comments_exist_between(inner, Span::empty(outer.end));
        (object, inner, outer, has_comments)
    });
    let text = match object {
        Some((_, inner, outer, false)) => {
            let rest = Span::new(outer.end, whole.end);
            [&b"{return "[..], file.slice(inner), file.slice(rest), b"}"].concat()
        }
        Some((object, inner, outer, true)) if object_stays_bare => {
            let mut text = Vec::with_capacity(whole.len() as usize + "{return }".len());
            text.push(b'{');
            let mut at = outer.start;
            for parens in object.parens().rev() {
                text.extend_from_slice(file.slice(Span::before(at, parens)));
                at = parens.start + 1;
            }
            text.extend_from_slice(file.slice(Span::before(at, inner)));
            text.extend_from_slice(b"return ");
            at = inner.start;
            for parens in object.parens() {
                text.extend_from_slice(file.slice(Span::new(at, parens.end - 1)));
                at = parens.end;
            }
            text.extend_from_slice(file.slice(Span::new(at, whole.end)));
            text.push(b'}');
            text
        }
        _ => [&b"{return "[..], file.slice(whole), b"}"].concat(),
    };
    fixer.replace(whole, text)
}

impl ArrowBodyStyle {
    fn check_block<'a>(
        &self,
        e: Expr<'a>,
        func: Func<'a>,
        statements: List<'a, Stmt<'a>>,
        cx: &Cx<'a, Self>,
    ) {
        let count = statements.len();
        if self.mode == Mode::Always || (count != 1 && self.mode != Mode::Never) {
            return;
        }
        // The block's only statement, if that's a `return`, and its argument.
        let returned = statements.first().filter(|_| count == 1).and_then(|it| Some((it, it.as_return()?)));
        if self.mode == Mode::AsNeeded {
            let Some((_, argument)) = returned else {
                return;
            };
            if self.require_return_for_object_literal
                // oxlint doesn't look inside parentheses.
                && argument.is_some_and(|it| {
                    it.tag() == ExprTag::Object && !(cx.language().is_oxlint() && it.is_parenthesized())
                })
            {
                return;
            }
        }
        let Some(body) = func.body_span() else {
            return;
        };
        let text = cx.text();
        let message = match returned {
            None if count == 0 => UNEXPECTED_EMPTY_BLOCK,
            None => UNEXPECTED_OTHER_BLOCK,
            Some((statement, Some(_)))
                if text.get(skip_trivia(text, statement.span().start + RETURN_LEN) as usize)
                    == Some(&b'{') =>
            {
                UNEXPECTED_OBJECT_BLOCK
            }
            Some(_) => UNEXPECTED_SINGLE_BLOCK,
        };
        cx.report(body, message).fix(|fixer| match returned {
            Some((statement, Some(argument))) if cx.language().is_oxlint() => {
                remove_block_as_oxlint(fixer, e, body, statement, argument)
            }
            Some((statement, Some(argument))) => remove_block(fixer, &cx.state, e, body, statement, argument),
            _ => None,
        });
    }
}

impl Rule for ArrowBodyStyle {
    const META: Meta = Meta::eslint("arrow-body-style", Kind::Suggestion).fixable(Fixable::Code).reports_on_exit();
    const ON: On = On::new().exprs(&[ExprTag::Fn]);
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        ArrowBodyStyle {
            mode: match options.str(0) {
                Some("always") => Mode::Always,
                Some("never") => Mode::Never,
                _ => Mode::AsNeeded,
            },
            require_return_for_object_literal: options
                .object(1)
                .bool_or("requireReturnForObjectLiteral", false),
        }
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<State<'a>> {
        Some(State::default())
    }

    #[inline]
    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(func) = e.as_fn().filter(|it| it.is_arrow()) else {
            return;
        };
        let may_be_wrong = match func.body() {
            FnBody::Block(statements) => {
                self.mode != Mode::Always && (statements.len() == 1 || self.mode == Mode::Never)
            }
            FnBody::Expr(_) => {
                self.mode == Mode::Always || self.mode == Mode::AsNeeded && self.require_return_for_object_literal
            }
            FnBody::None => false,
        };
        if may_be_wrong {
            self.check(e, func, cx);
        }
    }
}

impl ArrowBodyStyle {
    #[inline(never)]
    fn check<'a>(&self, e: Expr<'a>, func: Func<'a>, cx: &Cx<'a, Self>) {
        match func.body() {
            FnBody::Block(statements) => self.check_block(e, func, statements, cx),
            FnBody::Expr(body) => {
                if self.mode == Mode::Always
                    || (self.mode == Mode::AsNeeded
                        && self.require_return_for_object_literal
                        && body.tag() == ExprTag::Object)
                {
                    // For oxlint the parentheses are part of the body.
                    match cx.language().tool() {
                        Tool::Oxlint => (cx.report(body.outer_span(), EXPECTED_BLOCK))
                            .fix(|fixer| add_block_as_oxlint(fixer, body, self.mode == Mode::AsNeeded)),
                        Tool::Eslint => {
                            cx.report(body, EXPECTED_BLOCK).fix(|fixer| add_block(fixer, &cx.state, e, func, body))
                        }
                    };
                }
            }
            FnBody::None => {}
        }
    }
}
