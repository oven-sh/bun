//! Expressions.

use super::stmt::ModifiersOf;
use super::{ListKind, Parser, ctx, oxc, take_span};
use crate::Rejection;
use crate::token::T;
use bun_sema::atom::{Atom, known};
use bun_sema::hir::*;
use bun_sema::resolve::{FlowGaps, ParserFamily};

/// `shouldConsumeBinaryOperator`: true if `operator` binds before an operator of `current_precedence`. At equal
/// precedence only `**` does, which is right associative.
#[inline(always)]
fn should_consume_binary_operator(operator: T, current_precedence: u8) -> bool {
    let precedence = operator.binary_precedence();
    precedence > current_precedence
        || precedence == current_precedence && operator == T::AsteriskAsterisk
}

/// `unaryOperator` of `parseBinaryExpressionRest`, for a `lastOperand` of `kind` that isn't in parentheses: the operator
/// of a unary expression, which can't be the left operand of `**`. An update expression can. The only assertion that
/// `parseUnaryExpressionOrHigher` returns without parentheses is `<T>a`.
fn unary_operator_before_power(kind: ExprKind) -> Option<T> {
    match kind {
        ExprKind::Unary { op, .. } => match op {
            UnOp::Plus => Some(T::Plus),
            UnOp::Minus => Some(T::Minus),
            UnOp::BitNot => Some(T::Tilde),
            UnOp::Not => Some(T::Exclamation),
            UnOp::Typeof => Some(T::TypeOf),
            UnOp::Void => Some(T::Void),
            UnOp::Delete => Some(T::Delete),
            UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec => None,
        },
        ExprKind::Await(_) => Some(T::Await),
        ExprKind::As { .. } | ExprKind::AsConst(_) => Some(T::LessThan),
        _ => None,
    }
}

#[inline]
fn binary_operator(token: T) -> BinOp {
    match token {
        T::Plus => BinOp::Add,
        T::Minus => BinOp::Sub,
        T::Asterisk => BinOp::Mul,
        T::Slash => BinOp::Div,
        T::Percent => BinOp::Rem,
        T::AsteriskAsterisk => BinOp::Pow,
        T::LessThanLessThan => BinOp::Shl,
        T::GreaterThanGreaterThan => BinOp::Shr,
        T::GreaterThanGreaterThanGreaterThan => BinOp::UShr,
        T::Ampersand => BinOp::BitAnd,
        T::Bar => BinOp::BitOr,
        T::Caret => BinOp::BitXor,
        T::LessThan => BinOp::Lt,
        T::LessThanEquals => BinOp::Le,
        T::GreaterThan => BinOp::Gt,
        T::GreaterThanEquals => BinOp::Ge,
        T::EqualsEquals => BinOp::EqEq,
        T::ExclamationEquals => BinOp::NotEq,
        T::EqualsEqualsEquals => BinOp::EqEqEq,
        T::ExclamationEqualsEquals => BinOp::NotEqEq,
        T::In => BinOp::In,
        T::InstanceOf => BinOp::Instanceof,
        T::AmpersandAmpersand => BinOp::And,
        T::BarBar => BinOp::Or,
        T::QuestionQuestion => BinOp::Nullish,
        _ => BinOp::Comma,
    }
}

/// TypeScript reports an error in a type and continues. If what follows ends with a `>`, these are type arguments with
/// an error in them. `less_than` is the position of the `<`. The attempt failed at the token `failed_token` at
/// `failed_at`.
fn can_be_type_arguments_with_an_error(
    src: &[u8],
    less_than: usize,
    (failed_token, failed_at): (T, u32),
) -> bool {
    let rest = src.get(less_than..).unwrap_or_default();
    let statement = rest.get(..256).unwrap_or(rest);
    let statement = match bun_core::strings::index_of_char_usize(statement, b';') {
        Some(end) => &statement[..end],
        None => statement,
    };
    // TypeScript doesn't skip any token on the way, because any token but a comma ends a type argument list, which
    // makes `isInSomeParsingContext` true. So it never gets past a bracket that closes something opened before the `<`.
    let mut depth = 0u32;
    let is_unmatched = |c: &u8| match c {
        b'(' | b'[' | b'{' => {
            depth += 1;
            false
        }
        b')' | b']' | b'}' if depth == 0 => true,
        b')' | b']' | b'}' => {
            depth -= 1;
            false
        }
        _ => false,
    };
    let statement = match statement.iter().position(is_unmatched) {
        Some(end) => &statement[..end],
        None => statement,
    };
    // `canFollowTypeArgumentsInExpression`
    let ends_a_list = |at: usize| {
        let after = statement.get(at + 1..).unwrap_or_default();
        let next = after.iter().find(|c| !matches!(c, b' ' | b'\t'));
        statement.get(at.wrapping_sub(1)) != Some(&b'=')
            && !matches!(after.first(), Some(b'>' | b'='))
            && !next.is_some_and(|c| {
                c.is_ascii_alphanumeric() || b"_$\"'{[<+-~#@".contains(c) || *c >= 0x80
            })
    };
    // Everything before the error parsed cleanly.
    let mut from = (failed_at as usize).saturating_sub(less_than);
    // An unexpected word is left for the enclosing construct. Only a list accepts it, as its next element after a
    // missing comma.
    if failed_token.is_identifier_or_keyword()
        && !is_inside_type_list(statement, from)
        && !is_at_return_type(statement, from)
    {
        from = statement.len();
    }
    while let Some(found) = statement
        .get(from..)
        .and_then(|rest| bun_core::strings::index_of_char_usize(rest, b'>'))
    {
        if ends_a_list(from + found) {
            return true;
        }
        from += found + 1;
    }
    false
}

/// `GetTextOfNodeFromSourceText`: returns the source range of `e`, including its parentheses if no other expression has
/// been parenthesized since.
fn source_range_of(f: &FileBuilder, e: ExprId) -> (u32, u32) {
    match (f.parens.last(), f.exprs.get(e.idx())) {
        (Some(&(inside, open, end)), _) if inside == e => (open, end),
        (_, Some(unparenthesized)) => (unparenthesized.pos, unparenthesized.end),
        _ => (0, 0),
    }
}

/// True if offset `end` of `text`, which is the source of some types, follows a `new` without parameters, or the `)` of
/// what may be parameters. After reporting what's missing there, TypeScript continues with the return type.
fn is_at_return_type(text: &[u8], end: usize) -> bool {
    let before = text.get(..end).unwrap_or(text).trim_ascii_end();
    let is_in_word = |c: &u8| c.is_ascii_alphanumeric() || b"_$".contains(c) || *c >= 0x80;
    before.ends_with(b")")
        || (before.strip_suffix(b"new")).is_some_and(|rest| !rest.last().is_some_and(is_in_word))
}

/// True if offset `end` of `text`, which is the source of some types, is inside a tuple, an object type or a parameter
/// list.
fn is_inside_type_list(text: &[u8], end: usize) -> bool {
    let mut open = Vec::new();
    for (at, c) in text.iter().enumerate().take(end) {
        match c {
            b'(' | b'[' | b'{' => open.push(at),
            b')' | b']' | b'}' => drop(open.pop()),
            _ => {}
        }
    }
    // `isUnambiguouslyStartOfFunctionType`: otherwise it's a parenthesized type.
    let starts_parameters = |after: &[u8]| {
        let after = after.trim_ascii_start();
        let is_in_name = |c: &&u8| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$' | 0x80..);
        let name = after.iter().take_while(is_in_name).count();
        let next = after
            .get(name..)
            .unwrap_or_default()
            .trim_ascii_start()
            .first();
        name == 0 || matches!(next, None | Some(b':' | b',' | b'?' | b'=' | b')'))
    };
    open.iter()
        .any(|&at| text[at] != b'(' || starts_parameters(&text[at + 1..]))
}

/// True for a name or a member access that isn't part of an optional chain.
#[inline(always)]
/// `IsIdentifierText`
fn is_identifier_text(text: &[u8]) -> bool {
    use bun_core::lexer::{
        char_and_size, end_of_run, is_identifier_start, is_type_script_identifier_part,
    };
    if text.is_empty() {
        return false;
    }
    let (first, size) = char_and_size(text, 0);
    is_identifier_start(first as u32)
        && end_of_run(text, size, is_type_script_identifier_part) == text.len()
}

fn is_plain_target(kind: ExprKind) -> bool {
    matches!(
        kind,
        ExprKind::Ident(_)
            | ExprKind::Dot {
                chain: Chain::No,
                ..
            }
            | ExprKind::Index {
                chain: Chain::No,
                ..
            }
    )
}

/// Returns the binary operator of a compound assignment, or `None` for `=`.
fn assignment_operator(token: T) -> Option<BinOp> {
    Some(match token {
        T::PlusEquals => BinOp::Add,
        T::MinusEquals => BinOp::Sub,
        T::AsteriskEquals => BinOp::Mul,
        T::AsteriskAsteriskEquals => BinOp::Pow,
        T::SlashEquals => BinOp::Div,
        T::PercentEquals => BinOp::Rem,
        T::LessThanLessThanEquals => BinOp::Shl,
        T::GreaterThanGreaterThanEquals => BinOp::Shr,
        T::GreaterThanGreaterThanGreaterThanEquals => BinOp::UShr,
        T::AmpersandEquals => BinOp::BitAnd,
        T::BarEquals => BinOp::BitOr,
        T::CaretEquals => BinOp::BitXor,
        T::BarBarEquals => BinOp::Or,
        T::AmpersandAmpersandEquals => BinOp::And,
        T::QuestionQuestionEquals => BinOp::Nullish,
        _ => return None,
    })
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    #[inline(always)]
    pub(crate) fn add_expr(&mut self, kind: ExprKind, pos: u32, end: u32) -> ExprId {
        let id = ExprId(self.f.exprs.len() as u32);
        self.finish_node(NodeData::Expr(id), pos, end);
        let flags = self.flags_of(&kind);
        self.f.exprs.push(Expr { kind, pos, end });
        self.f.expr_flags.push(flags);
        id
    }

    /// Adds an expression that ends with the previous token.
    #[inline(always)]
    pub(crate) fn finish_expr(&mut self, kind: ExprKind, pos: u32) -> ExprId {
        let end = self.prev_end();
        self.add_expr(kind, pos, end)
    }

    /// Adds `obj.name`, which ends at the end of the previous token.
    #[inline(always)]
    pub(crate) fn finish_dot(
        &mut self,
        obj: (ExprId, Chain),
        name: (Atom, u32),
        pos: u32,
    ) -> ExprId {
        let end = self.prev_end();
        let kind = self.f.dot(obj, name, end);
        let dot = self.add_expr(kind, pos, end);
        self.note_private_name(dot, name.1);
        dot
    }

    /// Adds an expression that consists of the current token, and consumes the token.
    #[inline(always)]
    pub(crate) fn token_expr(&mut self, kind: ExprKind) -> ExprId {
        let id = self.add_expr(kind, self.lx.start, self.lx.end);
        self.next();
        id
    }

    /// Records that an `await` was parsed as a keyword.
    #[inline]
    pub(crate) fn note_await(&mut self) {
        if self.has_context(ctx::TOP_LEVEL) {
            self.has_top_level_await = true;
            self.has_plain_top_level_await = true;
            self.has_await_in_statement = true;
        }
    }

    /// `newIdentifier` for an `await`, which sets `statementHasAwaitIdentifier`. A function body restores the flag. A
    /// parameter default, a type and an arrow function's expression body don't, so an `await` there counts too. See
    /// `top_level_statement`.
    #[cold]
    #[inline(never)]
    pub(crate) fn note_await_as_a_name(&mut self) {
        if self.recovers() && !self.options.dialect.is_oxc() {
            self.has_await_identifier = true;
        }
        // It's an operator in the computed names of an exported class.
        if self.has_context(ctx::IN_NAMESPACE) {
            self.leave_await_to_recovery();
        }
    }

    /// Call for an `await` that the parse of a module's text in the await context can read in another way.
    #[cold]
    pub(crate) fn leave_await_to_recovery(&mut self) {
        if !self.recovers()
            && !self.names_are_in_context_of_module()
            && !self.options.dialect.is_oxc()
            && !self.is_ecmascript
        {
            self.reject(Rejection::Unsupported);
        }
    }

    /// `allowInAnd(parseExpression)`
    #[inline]
    pub(crate) fn expression_allowing_in(&mut self) -> ExprId {
        let saved = self.enter_context(0, ctx::DISALLOW_IN);
        let expression = self.expression();
        self.context = saved;
        expression
    }

    /// `allowInAnd(parseAssignmentExpressionOrHigher)`
    #[inline]
    pub(crate) fn assignment_expression_allowing_in(&mut self) -> ExprId {
        let saved = self.enter_context(0, ctx::DISALLOW_IN);
        let expression = self.assignment_expression();
        self.context = saved;
        expression
    }

    /// `parseExpression`
    pub(crate) fn expression(&mut self) -> ExprId {
        self.expression_maybe_in_parentheses(false)
    }

    /// `parseExpression`. `is_in_parentheses` is set for `parseParenthesizedExpression`.
    #[inline(always)]
    fn expression_maybe_in_parentheses(&mut self, is_in_parentheses: bool) -> ExprId {
        let saved = self.enter_context(0, ctx::DECORATOR);
        let mut start = self.pos();
        let mut expression = self.assignment_expression();
        // The missing expression of `()` stays at the `)`, and the one behind the decorators of `(@dec, a)` stays too.
        if is_in_parentheses
            && self.recovers()
            && self.token() != T::CloseParen
            && self.pos() == start
        {
            start = self.move_missing_operand_back(expression).unwrap_or(start);
        }
        while self.token() == T::Comma {
            self.next();
            let right = self.assignment_expression();
            if is_in_parentheses && self.recovers() {
                self.move_missing_operand_back(right);
            }
            let kind = ExprKind::Binary {
                op: BinOp::Comma,
                left: expression,
                right,
            };
            expression = self.finish_expr(kind, start);
        }
        self.context = saved;
        expression
    }

    /// `createMissingIdentifier`: if `operand` is a missing identifier at the current token, as in `(a, )` and
    /// `( , a)`, moves it to the end of the previous token and returns that position.
    #[cold]
    #[inline(never)]
    fn move_missing_operand_back(&mut self, operand: ExprId) -> Option<u32> {
        let (here, after_previous) = (self.pos(), self.full_start());
        let missing = self.f.exprs.get_mut(operand.idx())?;
        if !matches!(missing.kind, ExprKind::Missing) || missing.pos != here {
            return None;
        }
        missing.pos = after_previous;
        Some(after_previous)
    }

    #[inline(always)]
    pub(crate) fn assignment_expression(&mut self) -> ExprId {
        self.assignment_expression_or_higher(true)
    }

    /// True if `e`, which was just parsed, is parenthesized.
    #[inline(always)]
    pub(crate) fn is_parenthesized(&self, e: ExprId) -> bool {
        self.f.parens.last().is_some_and(|last| last.0 == e)
    }

    /// `ast.NodeIsMissing` for `e`, which was just parsed: true if it's a missing identifier. The one in `()` isn't,
    /// because a `ParenthesizedExpression` has a width.
    pub(crate) fn is_missing(&self, e: ExprId) -> bool {
        let kind = self.f.exprs.get(e.idx()).map(|it| it.kind);
        matches!(kind, Some(ExprKind::Missing)) && !self.is_parenthesized(e)
    }

    /// `IsLeftHandSideExpression` for `e`, which was just parsed and is followed by an assignment operator. Sets
    /// `rare::ODD_TARGET` unless it's a plain name or member.
    fn is_left_hand_side(&mut self, e: ExprId) -> bool {
        let Some(expr) = self.f.exprs.get(e.idx()) else {
            return false;
        };
        let kind = expr.kind;
        if is_plain_target(kind) {
            return true;
        }
        self.f.rare_syntax |= rare::ODD_TARGET;
        match kind {
            ExprKind::Fn(f) => self.f[f].kind != FnKind::Arrow || self.is_parenthesized(e),
            // oxc converts these into a target, and reports what can't be one. `<T>a = 1` and `a as T = 1` pass,
            // `-a = 1` is "Cannot assign to this expression".
            ExprKind::Unary { .. }
            | ExprKind::Binary { .. }
            | ExprKind::Await(_)
            | ExprKind::As { .. }
            | ExprKind::Satisfies { .. }
            | ExprKind::AsConst(_) => self.options.dialect.is_oxc() || self.is_parenthesized(e),
            ExprKind::Assign { .. }
            | ExprKind::Cond { .. }
            | ExprKind::Spread(_)
            | ExprKind::Yield { .. } => self.is_parenthesized(e),
            _ => true,
        }
    }

    /// Sets `rare::ODD_TARGET` unless `target` is a plain name or member.
    #[inline]
    pub(crate) fn note_target(&mut self, target: ExprId) {
        if !(self.f.exprs.get(target.idx())).is_some_and(|it| is_plain_target(it.kind)) {
            self.f.rare_syntax |= rare::ODD_TARGET;
        }
    }

    /// `parseAssignmentExpressionOrHigher`
    pub(crate) fn assignment_expression_or_higher(&mut self, allow_return_type: bool) -> ExprId {
        let (start, full) = (self.pos(), self.full_start());
        // Most arguments, elements and initializers are a name or a literal and nothing more.
        let Some(primary) = self.name_or_literal() else {
            return self.assignment_expression_slow(allow_return_type);
        };
        if self.token().ends_expression() {
            return primary;
        }
        if self.is_too_deep() {
            return ExprId::NONE;
        }
        let operand = self.rest_of_operand(start, primary);
        let expression = self.binary_expression_rest(0, operand, start);
        self.assignment_expression_rest(expression, (start, full), allow_return_type)
    }

    /// `parsePrimaryExpression`, if the expression is a single token.
    #[inline(always)]
    fn name_or_literal(&mut self) -> Option<ExprId> {
        let kind = match self.token() {
            T::Identifier => ExprKind::Ident(self.note_identifier(self.lx.atom, self.lx.start)),
            T::String => ExprKind::String(self.lx.atom),
            T::Number => {
                let number = self.f.numbers.len() as u32;
                self.f.numbers.push(self.lx.number);
                ExprKind::Number(number)
            }
            T::This => ExprKind::This,
            T::True => ExprKind::True,
            T::False => ExprKind::False,
            T::Null => ExprKind::Null,
            _ => return None,
        };
        Some(self.token_expr(kind))
    }

    #[inline(never)]
    fn assignment_expression_slow(&mut self, allow_return_type: bool) -> ExprId {
        if self.is_too_deep() {
            return ExprId::NONE;
        }
        let (start, full) = (self.pos(), self.full_start());
        match self.token() {
            T::OpenParen | T::LessThan | T::Async => {
                if let Some(arrow) = self.try_arrow_function(allow_return_type) {
                    return arrow;
                }
            }
            // `isParenthesizedArrowFunctionExpression`: "If we see a standalone => try to parse it as an
            // arrow function expression as that's likely what the user intended to write."
            T::EqualsGreaterThan if self.recovers() => {
                if let Some(arrow) = self.arrow_function_without_parameters(allow_return_type) {
                    return arrow;
                }
            }
            T::Yield => {
                if self.has_context(ctx::YIELD) {
                    return self.yield_expression();
                }
                // `isYieldExpression`
                if self.suspends_outside_context() {
                    return self.yield_outside_generator();
                }
            }
            _ => {}
        }
        let expression = match self.token().opens_primary_expression() {
            true => {
                let operand = self.operand_from_primary_expression(start);
                self.binary_expression_rest(0, operand, start)
            }
            false => self.binary_expression(0),
        };
        self.assignment_expression_rest(expression, (start, full), allow_return_type)
    }

    /// What `parseAssignmentExpressionOrHigher` does after `parseBinaryExpressionOrHigher`.
    #[inline]
    pub(super) fn assignment_expression_rest(
        &mut self,
        expression: ExprId,
        (start, full): (u32, u32),
        allow_return_type: bool,
    ) -> ExprId {
        let token = self.token();
        if token.ends_expression() {
            return expression;
        }
        if token == T::EqualsGreaterThan {
            // `parseSimpleArrowFunctionExpression`
            if expression.idx() + 1 == self.f.exprs.len()
                && let Some(&Expr {
                    kind: ExprKind::Ident(name),
                    pos,
                    end,
                }) = self.f.exprs.last()
                && pos == start
            {
                self.pop_expr();
                return self.simple_arrow_function(
                    name,
                    (pos, end, full),
                    false,
                    pos,
                    allow_return_type,
                );
            }
            // What follows decorators without a class is an `Identifier` too: `@dec => a`.
            if expression.idx() + 1 == self.f.exprs.len()
                && let Some(at) = self.missing_behind_decorators(expression, start)
            {
                self.pop_expr();
                let name = (at, at, at);
                return self.simple_arrow_function(
                    known::empty,
                    name,
                    false,
                    start,
                    allow_return_type,
                );
            }
            self.fail_unless_recovering();
            return expression;
        }
        if token.is_assignment_operator() {
            return self.assignment(expression, start, allow_return_type);
        }
        if token == T::Question {
            // `parseConditionalExpressionRest`
            self.next();
            // Babel takes it for the `?:` of a parameter.
            if GENERAL && self.token() == T::ColonColon && self.has_type_arguments_in_expressions()
            {
                self.fail();
            }
            let saved = self.enter_context(0, ctx::DISALLOW_IN | ctx::DECORATOR);
            let yes = self.assignment_expression_or_higher(false);
            self.context = saved;
            let no = match self.expect(T::Colon) {
                true => self.assignment_expression_or_higher(allow_return_type),
                false => self.add_expr(ExprKind::Missing, self.pos(), self.full_start()),
            };
            let kind = ExprKind::Cond {
                test: expression,
                branches: self.f.store_branches(Branches { yes, no }),
            };
            return self.finish_expr(kind, start);
        }
        if GENERAL && token == T::BarGreaterThan {
            return self.pipeline(expression, (start, full), allow_return_type);
        }
        expression
    }

    /// The position of `e`, which was just parsed from `start` on, if it's the missing identifier that
    /// `parseDecoratedExpression` makes behind decorators that no class follows. Any other missing expression is at
    /// `start`.
    #[inline(never)]
    fn missing_behind_decorators(&self, e: ExprId, start: u32) -> Option<u32> {
        match self.f.exprs.get(e.idx()) {
            Some(&Expr {
                kind: ExprKind::Missing,
                pos,
                ..
            }) if pos > start && !self.is_parenthesized(e) => Some(pos),
            _ => None,
        }
    }

    /// `assignment_expression_rest` at an assignment operator. Kept out of line because every expression goes through
    /// the caller.
    #[inline(never)]
    fn assignment(&mut self, target: ExprId, start: u32, allow_return_type: bool) -> ExprId {
        let token = self.token();
        if !self.is_left_hand_side(target) {
            self.fail_unless_recovering();
            return target;
        }
        if let Some(Expr {
            kind: ExprKind::Fn(_),
            ..
        }) = self.f.exprs.get(target.idx())
            && !self.is_parenthesized(target)
            && (!self.recovers() || self.is_ecmascript)
        {
            self.report();
        }
        self.next();
        let value = self.assignment_expression_or_higher(allow_return_type);
        let kind = ExprKind::Assign {
            op: assignment_operator(token),
            target,
            value,
        };
        self.finish_expr(kind, start)
    }

    /// `nextTokenIsIdentifierOrKeywordOrLiteralOnSameLine`
    fn next_is_word_or_literal_on_same_line(&mut self) -> bool {
        self.look_ahead(|p| {
            p.next();
            !p.newline_before()
                && (p.token().is_identifier_or_keyword()
                    || matches!(p.token(), T::Number | T::BigInt | T::String))
        })
    }

    /// At an `await` or `yield` that could be a name here. It's still parsed as the keyword if a word or a literal
    /// follows. TypeScript's checker reports that. oxc's parser reports it too, even in JavaScript, but treats the
    /// `await` of `await in a` as a name.
    #[inline(never)]
    fn suspends_outside_context(&mut self) -> bool {
        if !self.options.dialect.is_oxc() {
            return !self.is_ecmascript && self.next_is_word_or_literal_on_same_line();
        }
        let is_await = self.token() == T::Await;
        self.next_is_word_or_literal_on_same_line()
            && match self.peek() {
                T::In | T::InstanceOf => false,
                T::Of => !is_await,
                _ => true,
            }
    }

    /// oxc reports the `yield`, then parses what follows as if it were in a generator: `yield yield a` is one error.
    #[cold]
    fn yield_outside_generator(&mut self) -> ExprId {
        if !self.options.dialect.is_oxc() {
            return self.yield_expression();
        }
        self.flag_early_error(1163, (self.pos(), 0), &[]);
        let saved = self.enter_context(ctx::YIELD, 0);
        let expression = self.yield_expression();
        self.context = saved;
        expression
    }

    /// The same for the operand of the `await` at `start`.
    #[cold]
    fn operand_of_await_outside_async(&mut self, start: u32) -> ExprId {
        self.flag_early_error(1308, (start, 0), &[]);
        // Outside all function bodies, oxc tolerates it in a file that can be a module, and the file is a module from
        // then on. Examples: in a function's return type, or in a class field's initializer.
        if self.context & (ctx::OUTSIDE_BODIES | ctx::IN_NAMESPACE) == ctx::OUTSIDE_BODIES {
            self.has_top_level_await = true;
            self.has_plain_top_level_await = true;
        }
        let saved = self.enter_context(ctx::AWAIT, 0);
        let operand = self.simple_unary_expression();
        self.context = saved;
        operand
    }

    /// `parseYieldExpression`
    #[inline(never)]
    fn yield_expression(&mut self) -> ExprId {
        let start = self.pos();
        self.next();
        self.lx.note_operator(start);
        let (mut value, mut star) = (ExprId::NONE, false);
        let is_at_proposal = self.has_proposals()
            && matches!(
                self.token(),
                T::Do | T::Throw | T::ColonColon | T::PercentEquals
            );
        if !self.newline_before()
            && (self.token() == T::Asterisk || self.is_start_of_expression() || is_at_proposal)
        {
            star = self.eat(T::Asterisk);
            value = self.assignment_expression();
        }
        self.suspensions += 1;
        self.finish_expr(ExprKind::Yield { value, star }, start)
    }

    /// `isBinaryOperator`
    pub(super) fn is_binary_operator(&self) -> bool {
        if self.token() == T::In && self.has_context(ctx::DISALLOW_IN) {
            return false;
        }
        self.token().binary_precedence() > 0
    }

    /// `isStartOfLeftHandSideExpression`
    pub(crate) fn is_start_of_left_hand_side_expression(&mut self) -> bool {
        match self.token() {
            T::This
            | T::Super
            | T::Null
            | T::True
            | T::False
            | T::Number
            | T::BigInt
            | T::String
            | T::NoSubstitutionTemplate
            | T::TemplateHead
            | T::OpenParen
            | T::OpenBracket
            | T::OpenBrace
            | T::Function
            | T::Class
            | T::New
            | T::Slash
            | T::SlashEquals
            | T::Identifier => true,
            T::Import => matches!(self.peek(), T::OpenParen | T::LessThan | T::Dot),
            _ => self.is_identifier(),
        }
    }

    /// `isStartOfExpression`
    pub(crate) fn is_start_of_expression(&mut self) -> bool {
        if self.is_start_of_left_hand_side_expression() {
            return true;
        }
        match self.token() {
            T::Plus
            | T::Minus
            | T::Tilde
            | T::Exclamation
            | T::Delete
            | T::TypeOf
            | T::Void
            | T::PlusPlus
            | T::MinusMinus
            | T::LessThan
            | T::Await
            | T::Yield
            | T::PrivateIdentifier
            | T::At => true,
            // "Error tolerance. If we see the start of some binary operator, we consider that the
            // start of an expression."
            _ => self.is_binary_operator() || self.is_identifier(),
        }
    }

    /// `parseBinaryExpressionOrHigher`
    #[inline]
    pub(super) fn binary_expression(&mut self, precedence: u8) -> ExprId {
        let start = self.pos();
        if self.token() == T::PrivateIdentifier && (self.is_ecmascript || self.has_proposals()) {
            self.private_name_before_in(precedence);
        }
        let left = self.unary_expression();
        self.binary_expression_rest(precedence, left, start)
    }

    /// At a `#a` that's the first token of an operand, for acorn and Babel: it's only valid as the left side of `in`.
    #[cold]
    fn private_name_before_in(&mut self, precedence: u8) {
        if precedence < T::In.binary_precedence()
            && !self.has_context(ctx::DISALLOW_IN)
            && self.peek() == T::In
        {
            self.private_name_before_in = self.pos();
        }
    }

    /// `left.Pos()` in `makeAsExpression` and `makeSatisfiesExpression`, at the keyword: the first token of the node.
    /// It's `start`, where the binary expression starts, unless `left` is the missing identifier behind decorators
    /// that no class follows. `@dec as A` starts at the `as`, and so does the `as B` that follows it.
    #[inline(never)]
    fn start_of_assertion(&self, left: ExprId, start: u32) -> u32 {
        if self.missing_behind_decorators(left, start).is_some() {
            return self.pos();
        }
        match self.f.exprs.get(left.idx()) {
            Some(&Expr {
                kind: ExprKind::As { .. } | ExprKind::Satisfies { .. } | ExprKind::AsConst(_),
                pos,
                ..
            }) if !self.is_parenthesized(left) => pos,
            _ => start,
        }
    }

    /// `parseBinaryExpressionRest`
    #[inline(always)]
    pub(super) fn binary_expression_rest(
        &mut self,
        precedence: u8,
        left: ExprId,
        start: u32,
    ) -> ExprId {
        // The token isn't an operator, or a `>` that could start one.
        if self.token().binary_precedence() == 0 {
            return left;
        }
        self.binary_expression_rest_at_operator(precedence, left, start)
    }

    fn binary_expression_rest_at_operator(
        &mut self,
        precedence: u8,
        mut left: ExprId,
        start: u32,
    ) -> ExprId {
        // This recurses, because the right operand of `**` can use `**` again.
        if self.is_too_deep() {
            return left;
        }
        // What an `as` or a `satisfies` reads from `lastOperand`, which is `left` until the loop makes a binary
        // expression: the precedence of its operator, or `OperatorPrecedenceHighest` if it has none, and its operator
        // and range if it's a unary expression. Of the binary expressions, `parseUnaryExpressionOrHigher` only returns
        // `a ** b`.
        let mut last_precedence = u8::MAX;
        let mut last_unary = None;
        if matches!(self.token(), T::As | T::Satisfies)
            && !self.is_parenthesized(left)
            && let Some(&Expr { kind, pos, end }) = self.f.exprs.get(left.idx())
        {
            match kind {
                ExprKind::Binary { op: BinOp::Pow, .. } => {
                    last_precedence = T::AsteriskAsterisk.binary_precedence();
                }
                _ => last_unary = unary_operator_before_power(kind).map(|it| (it, (pos, end))),
            }
        }
        loop {
            // "We either have a binary operator here, or we're finished."
            if self.token() == T::GreaterThan {
                self.lx.rescan_greater_than();
            }
            let token = self.token();
            let new_precedence = token.binary_precedence();
            if !should_consume_binary_operator(token, precedence) {
                return left;
            }
            // Since TypeScript 7.1 an escaped keyword after a line break is no operator: `a = 1 \n \u0069n`. After a
            // missing operand it stays one, which gets the parser past it. `has_escape` is stale at a punctuator.
            if self.recovers()
                && token.is_identifier_or_keyword()
                && self.lx.has_escape
                && self.newline_before()
                && !self.options.dialect.is_typescript_5()
                && !self.is_missing(left)
            {
                return left;
            }
            match token {
                T::In if self.has_context(ctx::DISALLOW_IN) => return left,
                T::As | T::Satisfies => {
                    // "Make sure we *do* perform ASI for constructs like this: var x = foo \n as
                    // (Bar)"
                    if self.newline_before() {
                        return left;
                    }
                    let start = match self.recovers() {
                        true => self.start_of_assertion(left, start),
                        false => start,
                    };
                    self.next();
                    let kind =
                        if token == T::As && self.token() == T::Const && self.is_at_bare_const() {
                            self.js_error((self.lx.start, self.lx.end), 8016, b"");
                            self.const_assertion_type();
                            ExprKind::AsConst(left)
                        } else {
                            let ty = match self.is_flow() {
                                true => self.flow_type(),
                                false => self.ty(),
                            };
                            if self.options.language.is_javascript() {
                                self.js_error_at_type(ty, if token == T::As { 8016 } else { 8037 });
                            }
                            match token {
                                T::As => ExprKind::As { expr: left, ty },
                                _ => ExprKind::Satisfies { expr: left, ty },
                            }
                        };
                    self.lx.note_end_of_type();
                    left = self.finish_expr(kind, start);
                    if self.token() == T::GreaterThan {
                        self.lx.rescan_greater_than();
                    }
                    let options = self.options;
                    // `bun run` doesn't look at what's left when the assertion is erased: it reads `(a + b) * c`, as
                    // TypeScript 6 and so the tools that `bun fmt` and `bun lint` follow do, and `(-a) ** b`.
                    let checks_erasure = !self.is_flow()
                        && !options.compiles
                        && !options.dialect.is_typescript_5()
                        && !options.is_before_typescript_7_1;
                    // "Unary expressions cannot be exposed on the left of '**', but update expressions can."
                    if self.token() == T::AsteriskAsterisk
                        && let Some((operator, at)) = last_unary
                        && checks_erasure
                    {
                        self.report_invalid_exponentiation_left_operand(operator, at);
                    }
                    // "Stop if the next operator would bind before the last operator when the
                    // assertion is erased": `a + b as T * c`, `a ** b as T ** c`. typescript-go then
                    // reports the operator.
                    if checks_erasure
                        && should_consume_binary_operator(self.token(), last_precedence)
                    {
                        return left;
                    }
                }
                T::QuestionQuestion => {
                    self.next();
                    // `checkNullishCoalesceOperands` reports `a ?? b || c`, and callers that emulate acorn or Babel
                    // look for it in the tree.
                    let allows_mixed_coalesce = self.recovers();
                    let coalesce_binds_like_or =
                        allows_mixed_coalesce && !self.options.dialect.is_typescript_5();
                    // Check this before the right side records its parentheses.
                    let checks_mixed_coalesce = !allows_mixed_coalesce || self.is_for_oxc();
                    let is_left_mixed = checks_mixed_coalesce && self.is_logical_and_or_or(left);
                    let right = self.binary_expression(match coalesce_binds_like_or {
                        // `OperatorPrecedenceCoalesce` is `OperatorPrecedenceLogicalOR`.
                        true => T::BarBar.binary_precedence(),
                        false => new_precedence,
                    });
                    if is_left_mixed || (checks_mixed_coalesce && self.is_logical_and_or_or(right))
                    {
                        match allows_mixed_coalesce {
                            true => {
                                let at = (start, self.prev_end());
                                oxc::mixed_coalesce(&mut self.f.diagnostics, at);
                            }
                            false => self.report(),
                        }
                    }
                    let kind = ExprKind::Binary {
                        op: BinOp::Nullish,
                        left,
                        right,
                    };
                    left = self.finish_expr(kind, start);
                    (last_precedence, last_unary) = (new_precedence, None);
                }
                _ => {
                    if token == T::LessThan && self.has_gaps_of_flow_parser() {
                        self.flow_reject_adjacent_jsx_element(left);
                    }
                    self.next();
                    let right = self.binary_expression(new_precedence);
                    let kind = ExprKind::Binary {
                        op: binary_operator(token),
                        left,
                        right,
                    };
                    left = self.finish_expr(kind, start);
                    (last_precedence, last_unary) = (new_precedence, None);
                }
            }
        }
    }

    /// True if `e` is an unparenthesized `a || b` or `a && b`, which can't be an operand of `??`.
    fn is_logical_and_or_or(&self, e: ExprId) -> bool {
        matches!(
            self.f.exprs.get(e.idx()),
            Some(Expr {
                kind: ExprKind::Binary {
                    op: BinOp::And | BinOp::Or,
                    ..
                },
                ..
            })
        ) && !self.f.parens.iter().rev().take(2).any(|it| it.0 == e)
    }

    /// `IsConstTypeReference`, at a `const` in type position: true if the type doesn't continue after it, except with
    /// an empty type argument list. Without recovery, see `const_assertion_type`.
    #[inline(always)]
    fn is_at_bare_const(&mut self) -> bool {
        !self.recovers() || self.is_at_bare_const_slow()
    }

    #[cold]
    #[inline(never)]
    fn is_at_bare_const_slow(&mut self) -> bool {
        self.look_ahead(|p| {
            p.next();
            match p.token() {
                T::Dot => false,
                T::OpenBracket => p.newline_before(),
                T::LessThan => {
                    p.next();
                    p.token() == T::GreaterThan
                }
                _ => true,
            }
        })
    }

    /// Consumes the `const` of `e as const` or `<const>e`.
    fn const_assertion_type(&mut self) {
        self.next();
        // `const<>`: `checkAssertion` checks the type node, so `checkGrammarTypeArguments` sees the list.
        if self.recovers() && self.token() == T::LessThan {
            let less_than = self.pos();
            self.next();
            let at = (less_than, self.pos() + 1);
            self.flag(DiagnosticKind::Grammar, 1099, at, &[]);
            self.next();
            return;
        }
        // The type continues after `const`.
        if matches!(self.token(), T::Dot | T::LessThan | T::OpenBracket) && !self.newline_before()
            || matches!(self.token(), T::Dot | T::LessThan)
        {
            self.reject(Rejection::Reported);
        }
    }

    /// `parseUnaryExpressionOrHigher`
    #[inline]
    pub(crate) fn unary_expression(&mut self) -> ExprId {
        let start = self.pos();
        match self.name_or_literal() {
            Some(primary) => self.rest_of_operand(start, primary),
            None => self.unary_expression_slow(),
        }
    }

    fn unary_expression_slow(&mut self) -> ExprId {
        let start = self.pos();
        match self.token() {
            T::Plus
            | T::Minus
            | T::Tilde
            | T::Exclamation
            | T::Delete
            | T::TypeOf
            | T::Void
            | T::Await => {}
            T::LessThan if !self.options.language.has_jsx() => {}
            T::Throw if self.has_proposals() => {}
            token if token.opens_primary_expression() => {
                return self.operand_from_primary_expression(start);
            }
            _ => {
                let expression = self.update_expression();
                return self.rest_of_power(start, expression);
            }
        }
        let operator = self.token();
        let is_await_name = operator == T::Await && !self.is_await_expression();
        let expression = self.simple_unary_expression();
        if self.token() == T::AsteriskAsterisk {
            if is_await_name && !self.recovers() {
                let precedence = T::AsteriskAsterisk.binary_precedence();
                return self.binary_expression_rest(precedence, expression, start);
            }
            self.report_invalid_exponentiation_left_operand(operator, (start, self.prev_end()));
        }
        expression
    }

    /// `reportInvalidExponentiationLeftOperand`, for the expression at `at`, which starts with `operator`. A `<` is
    /// that of `<T>a`.
    #[cold]
    #[inline(never)]
    fn report_invalid_exponentiation_left_operand(&mut self, operator: T, at: (u32, u32)) {
        if !self.recovers() {
            return self.reject(Rejection::Reported);
        }
        let text: &[u8] = match operator {
            T::LessThan => return self.error(17007, at, &[]),
            T::Plus => b"+",
            T::Minus => b"-",
            T::Tilde => b"~",
            T::Exclamation => b"!",
            keyword => keyword.text(),
        };
        self.error(17006, at, &[text]);
    }

    /// What `parseUnaryExpressionOrHigher` does after `parseUpdateExpression`.
    #[inline(always)]
    fn rest_of_power(&mut self, start: u32, base: ExprId) -> ExprId {
        if self.token() == T::AsteriskAsterisk {
            let precedence = T::AsteriskAsterisk.binary_precedence();
            return self.binary_expression_rest(precedence, base, start);
        }
        base
    }

    /// `parseUnaryExpressionOrHigher`, where `T::opens_primary_expression`: the functions between it and
    /// `parsePrimaryExpression` only look at the token, and each would be on the stack once per level of nesting.
    #[inline(always)]
    fn operand_from_primary_expression(&mut self, start: u32) -> ExprId {
        let primary = self.primary_expression();
        self.rest_of_operand(start, primary)
    }

    /// What `parseUnaryExpressionOrHigher` does after `parsePrimaryExpression`.
    #[inline]
    fn rest_of_operand(&mut self, start: u32, primary: ExprId) -> ExprId {
        let operand = self.expression_rest(start, primary, true);
        let operand = self.rest_of_update(start, operand);
        self.rest_of_power(start, operand)
    }

    /// `isAwaitExpression`
    fn is_await_expression(&mut self) -> bool {
        if self.has_context(ctx::AWAIT) {
            return true;
        }
        // "here we are using similar heuristics as 'isYieldExpression'"
        self.suspends_outside_context()
    }

    /// At a top-level `await` in a file that nothing has marked as a module yet. Before a token that can't follow a
    /// name, oxc still parses a name and then gives up, no matter what comes later. Before any other token both
    /// readings are possible, and `file_of` tries both.
    #[cold]
    #[inline(never)]
    fn is_await_a_name_to_oxc(&mut self) -> bool {
        if self.f.has_module_syntax || self.has_plain_top_level_await {
            return false;
        }
        let is_javascript = self.options.language.is_javascript();
        // `None`: the token can follow a name, but then it's scanned differently than after the operator.
        let cannot_follow_name = self.look_ahead(|p| {
            p.next();
            let is_on_same_line = !p.newline_before();
            let cannot_follow_name = match p.token() {
                T::Slash | T::SlashEquals | T::LessThan => return None,
                // `await!`
                T::Exclamation if !is_javascript => return None,
                T::Exclamation
                | T::Tilde
                | T::OpenBrace
                | T::PrivateIdentifier
                | T::DotDotDot
                | T::At => true,
                // `for (await of a)`
                T::Of => !p.has_context(ctx::DISALLOW_IN),
                // `await ++a`, not `await++`
                T::PlusPlus | T::MinusMinus => {
                    p.next();
                    !p.newline_before() && p.is_start_of_expression()
                }
                // `await () => 1`
                T::OpenParen => {
                    p.next();
                    p.token() == T::CloseParen && p.peek() == T::EqualsGreaterThan
                }
                _ => false,
            };
            Some(cannot_follow_name && is_on_same_line)
        });
        match cannot_follow_name {
            Some(cannot_follow_name) => cannot_follow_name && !self.is_module_so_far(),
            None => !self.is_module_so_far() && !self.can_await_be_a_name(),
        }
    }

    /// At an `await`: true if the expression that starts here parses with `await` as a name, up to a token that can
    /// follow an expression.
    #[cold]
    #[inline(never)]
    fn can_await_be_a_name(&mut self) -> bool {
        let saved_flags = (
            self.has_plain_top_level_await,
            self.has_await_in_statement,
            self.has_await_identifier,
        );
        let errors = |p: &Self| {
            let is_parse_error = |it: &&Diagnostic| it.kind == DiagnosticKind::Parse;
            p.f.diagnostics.iter().filter(is_parse_error).count()
        };
        let can_be = self.look_ahead_parsing(|p| {
            let before = errors(p);
            p.context &= !ctx::AWAIT;
            p.assignment_expression();
            p.take_scanner_errors();
            // oxc's lexer scans `</` as a `<` followed by a regular expression.
            let is_before_open_regex = p.token() == T::LessThanSlash && {
                let rest = p.lx.src.get(p.lx.end as usize..).unwrap_or_default();
                let stop = bun_core::strings::index_of_any(rest, b"/\n\r");
                stop.and_then(|at| rest.get(at)) != Some(&b'/')
            };
            errors(p) == before
                && !is_before_open_regex
                && (p.newline_before()
                    || !p.is_start_of_expression()
                    || matches!(p.token(), T::In | T::Of))
        });
        (
            self.has_plain_top_level_await,
            self.has_await_in_statement,
            self.has_await_identifier,
        ) = saved_flags;
        can_be
    }

    /// True if something before the current token has already told oxc that the file is a module.
    #[cold]
    #[inline(never)]
    fn is_module_so_far(&self) -> bool {
        let is_import_meta = |it: &Expr| matches!(it.kind, ExprKind::ImportMeta);
        self.f.has_module_syntax
            || self.has_plain_top_level_await
            || self.f.exprs.iter().any(is_import_meta)
    }

    /// `parseSimpleUnaryExpression`
    fn simple_unary_expression(&mut self) -> ExprId {
        if self.is_too_deep() {
            return ExprId::NONE;
        }
        let start = self.pos();
        let op = match self.token() {
            T::Plus => UnOp::Plus,
            T::Minus => UnOp::Minus,
            T::Tilde => UnOp::BitNot,
            T::Exclamation => UnOp::Not,
            T::Delete => UnOp::Delete,
            T::TypeOf => UnOp::Typeof,
            T::Void => {
                if self.has_proposals()
                    && let Some(pattern) = self.try_void_pattern_in_expression()
                {
                    return pattern;
                }
                UnOp::Void
            }
            T::Throw if self.has_proposals() => {
                self.next();
                let (op, operand) = (UnOp::Void, self.simple_unary_expression());
                let throw = self.finish_expr(ExprKind::Unary { op, operand }, start);
                self.f.add_flags(throw, Proposal::ThrowExpression.into());
                return throw;
            }
            T::LessThan if !self.options.language.has_jsx() => return self.type_assertion(),
            T::LessThan if !self.lx.is_in_ecmascript_file() => return self.jsx_elements(true),
            T::Await if self.is_await_expression() => {
                if self.has_context(ctx::TOP_LEVEL)
                    && self.options.is_module_or_script
                    && self.is_await_a_name_to_oxc()
                {
                    return self.update_expression();
                }
                let had_plain = self.has_plain_top_level_await;
                self.note_await();
                // Outside the await context it's a name, except before a word or a literal.
                if self.first_parse_is_off()
                    && self.has_context(ctx::TOP_LEVEL)
                    && !self.next_is_word_or_literal_on_same_line()
                {
                    self.has_await_identifier = true;
                    self.has_plain_top_level_await = had_plain;
                }
                self.next();
                self.lx.note_operator(start);
                let operand = match self.has_context(ctx::AWAIT) || !self.options.dialect.is_oxc() {
                    true => self.simple_unary_expression(),
                    false => self.operand_of_await_outside_async(start),
                };
                self.suspensions += 1;
                return self.finish_expr(ExprKind::Await(operand), start);
            }
            _ => return self.update_expression(),
        };
        self.next();
        let operand = self.simple_unary_expression();
        if op == UnOp::Delete {
            let is_private = |at: u32| self.lx.src.get(at as usize) == Some(&b'#');
            match self.f.exprs.get(operand.idx()).map(|it| it.kind) {
                Some(ExprKind::Ident(_)) => self.f.rare_syntax |= rare::DELETES_A_NAME,
                Some(ExprKind::Dot { .. }) if is_private(self.f.name_pos(operand)) => {
                    self.f.rare_syntax |= rare::DELETES_A_NAME;
                }
                // oxc looks through these wrappers.
                Some(
                    ExprKind::As { .. }
                    | ExprKind::AsConst(_)
                    | ExprKind::Satisfies { .. }
                    | ExprKind::NonNull(_)
                    | ExprKind::Instantiation { .. },
                ) => self.f.rare_syntax |= rare::DELETES_A_NAME,
                _ => {}
            }
        }
        self.finish_expr(ExprKind::Unary { op, operand }, start)
    }

    /// `parseTypeAssertion`
    fn type_assertion(&mut self) -> ExprId {
        let start = self.pos();
        self.expect(T::LessThan);
        let ty = match self.token() {
            T::Const if self.is_at_bare_const() => {
                self.const_assertion_type();
                None
            }
            _ => Some(self.ty()),
        };
        self.expect(T::GreaterThan);
        let expr = self.simple_unary_expression();
        let kind = match ty {
            Some(ty) => ExprKind::As { expr, ty },
            None => ExprKind::AsConst(expr),
        };
        self.finish_expr(kind, start)
    }

    /// `parseUpdateExpression`
    #[inline]
    fn update_expression(&mut self) -> ExprId {
        let start = self.pos();
        match self.token() {
            T::PlusPlus | T::MinusMinus => return self.prefix_update(),
            // For acorn a JSX element is a primary expression.
            T::LessThan if self.options.language.has_jsx() && !self.lx.is_in_ecmascript_file() => {
                return self.jsx_element_or_fragment();
            }
            _ => {}
        }
        let operand = self.left_hand_side_expression();
        self.rest_of_update(start, operand)
    }

    /// `parseUpdateExpression`, at a `++` or a `--`.
    #[inline(never)]
    fn prefix_update(&mut self) -> ExprId {
        let start = self.pos();
        let op = match self.token() {
            T::PlusPlus => UnOp::PreInc,
            _ => UnOp::PreDec,
        };
        self.next();
        // oxc parses a unary expression here, so it accepts `++<T>a`.
        let operand = match self.options.dialect.is_oxc() {
            true => self.simple_unary_expression(),
            false => self.left_hand_side_expression(),
        };
        self.note_target(operand);
        self.finish_expr(ExprKind::Unary { op, operand }, start)
    }

    /// What `parseUpdateExpression` does after `parseLeftHandSideExpressionOrHigher`.
    #[inline(always)]
    fn rest_of_update(&mut self, start: u32, operand: ExprId) -> ExprId {
        if matches!(self.token(), T::PlusPlus | T::MinusMinus) && !self.newline_before() {
            return self.postfix_update(start, operand);
        }
        operand
    }

    /// Kept out of line because every operand goes through the caller.
    #[inline(never)]
    fn postfix_update(&mut self, start: u32, operand: ExprId) -> ExprId {
        let op = match self.token() {
            T::PlusPlus => UnOp::PostInc,
            _ => UnOp::PostDec,
        };
        self.next();
        self.note_target(operand);
        self.finish_expr(ExprKind::Unary { op, operand }, start)
    }

    /// `parseDecoratorExpression`
    pub(crate) fn decorator_expression(&mut self) -> ExprId {
        if self.token() == T::Await
            && self.has_context(ctx::AWAIT)
            && !self.options.dialect.is_oxc()
        {
            return self.await_as_decorator();
        }
        // A JSX element can't be a decorator.
        if self.token() == T::LessThan {
            self.fail_unless_recovering();
        }
        self.left_hand_side_expression()
    }

    /// `parseDecoratorExpression`, at an `await` that isn't a name.
    #[cold]
    #[inline(never)]
    fn await_as_decorator(&mut self) -> ExprId {
        if !self.recovers() {
            self.reject(Rejection::Reported);
            return ExprId::NONE;
        }
        // The top level's await context extends into the decorators of a method's parameters.
        self.has_top_level_await = true;
        let start = self.pos();
        let missing = self.missing_expression(1109);
        self.next();
        self.expression_rest(start, missing, true)
    }

    /// `parseLeftHandSideExpressionOrHigher`
    #[inline]
    pub(crate) fn left_hand_side_expression(&mut self) -> ExprId {
        let start = self.pos();
        let expression = match self.token() {
            T::Import => self.import_expression(),
            T::Super => {
                let expression = self.token_expr(ExprKind::Super);
                match self.token() {
                    T::OpenParen | T::Dot | T::OpenBracket => expression,
                    _ => self.super_without_access(start, expression),
                }
            }
            _ => self.primary_expression(),
        };
        self.expression_rest(start, expression, true)
    }

    /// What `parseSuperExpression` does after a `super` that isn't followed by `(`, `.` or `[`.
    #[cold]
    #[inline(never)]
    fn super_without_access(&mut self, start: u32, mut obj: ExprId) -> ExprId {
        if !self.recovers() {
            self.fail();
            return obj;
        }
        if self.token() == T::LessThan && self.has_type_arguments_in_expressions() {
            match self.type_arguments_of_super(start, obj) {
                (with_type_arguments, true) => return with_type_arguments,
                (with_type_arguments, false) => obj = with_type_arguments,
            }
        }
        self.error_at_token(1034, &[]);
        let name = self.right_side_of_dot();
        self.finish_dot((obj, Chain::No), name, start)
    }

    /// `parseSuperExpression`, at the `<` after `obj`. Returns `super` with its type arguments, and true if an argument
    /// list or a member access follows them. Before a template, returns the tagged template and true.
    #[cold]
    #[inline(never)]
    fn type_arguments_of_super(&mut self, start: u32, obj: ExprId) -> (ExprId, bool) {
        let (after_super, less_than) = (self.full_start(), self.pos());
        let checkpoint = self.checkpoint();
        let reported = self.f.diagnostics.len();
        let Some(type_args) = self.try_type_arguments_in_expression(true) else {
            return (obj, false);
        };
        // `isTemplateStartOfTaggedTemplate`: the tag is `super.` with a missing name, and both end where `super` ends.
        // The type arguments are the tagged template's, and only the missing access is reported.
        let is_template = matches!(self.token(), T::NoSubstitutionTemplate | T::TemplateHead);
        if is_template && !self.options.dialect.is_typescript_5() {
            self.error_at_token(1034, &[]);
            let name = (known::empty, after_super);
            let kind = self.f.dot((obj, Chain::No), name, after_super);
            let access = self.add_expr(kind, start, after_super);
            return (self.tagged_template(start, access, type_args, false), true);
        }
        self.error(2754, (after_super, self.prev_end()), &[]);
        match self.token() {
            // TypeScript 5 reports the type arguments before a template too, and stores them in no node.
            T::NoSubstitutionTemplate | T::TemplateHead => {
                let template = self.pos();
                let mut errors = self.f.diagnostics.split_off(reported);
                errors.retain(|it| it.kind == DiagnosticKind::Parse);
                self.rollback(&checkpoint);
                while self.pos() < template && self.token() != T::Eof {
                    self.next();
                }
                // A token inside the type arguments was scanned differently this time.
                if self.pos() != template {
                    self.reject(Rejection::Unsupported);
                }
                // `errors` already has whatever the scanner just reported again.
                self.lx.errors.clear();
                self.f.diagnostics.extend(errors);
                (obj, false)
            }
            T::OpenParen => (self.call(start, obj, type_args, Chain::No), true),
            token => {
                let kind = ExprKind::Instantiation {
                    expr: obj,
                    type_args: self.f.store_list(type_args),
                };
                let instantiation = self.finish_expr(kind, start);
                match token {
                    T::Dot => {
                        let access =
                            self.access_to_instantiation(start, instantiation, less_than, true);
                        (access.0, true)
                    }
                    T::OpenBracket => (instantiation, true),
                    _ => (instantiation, false),
                }
            }
        }
    }

    /// `import(..)`, `import.meta`
    fn import_expression(&mut self) -> ExprId {
        let start = self.pos();
        // `nextTokenIsOpenParenOrLessThan`, `nextTokenIsDot`: otherwise `parsePrimaryExpression`.
        if self.recovers() && !matches!(self.peek(), T::OpenParen | T::LessThan | T::Dot) {
            if self.is_for_oxc() {
                self.next();
                self.import_without_call_like_oxc(start);
                return self.add_expr(ExprKind::Missing, start, start);
            }
            return self.missing_expression(1109);
        }
        self.next();
        let mut phase = ImportPhase::Evaluation;
        if self.token() == T::Dot {
            self.next();
            phase = match self.name_after_import_and_dot() {
                b"meta" if self.token() == T::Identifier => {
                    self.next();
                    self.f.rare_syntax |= rare::IMPORT_META;
                    return self.finish_expr(ExprKind::ImportMeta, start);
                }
                b"defer" => ImportPhase::Defer,
                b"source" if self.has_source_phase() => ImportPhase::Source,
                _ if self.has_proposals() && self.is_word(b"sync") => {
                    return self.import_sync(start);
                }
                _ => return self.unknown_import_meta_property(start),
            };
            // The other dialects report an `import.source` that isn't called at the token after it.
            let is_source_for_others =
                phase == ImportPhase::Source && self.options.dialect.is_typescript_5();
            if !is_source_for_others
                && self.peek() != T::OpenParen
                && !(self.recovers() && self.is_callee(true))
            {
                return self.unknown_import_meta_property(start);
            }
            self.import_meta_property_name();
            // `IsImportCall` doesn't look at the `?.`.
            if self.recovers() {
                self.eat(T::QuestionDot);
            }
        }
        match self.token() {
            T::OpenParen => self.import_call(start, phase).0,
            _ => self.import_without_arguments(start, phase),
        }
    }

    /// `parseImportMetaPropertyName`: TypeScript 7.1 reports an escape in `defer` and in `source`.
    fn import_meta_property_name(&mut self) {
        if !matches!(self.token(), T::Defer | T::Source) || self.options.dialect.is_typescript_5() {
            return self.next_after_name();
        }
        let (pos, end) = (self.lx.start, self.lx.end);
        self.next();
        self.finish_name(pos, end);
    }

    /// Returns `meta`, `defer` or `source`, or an empty slice. TypeScript's parser recognizes these names even when
    /// they contain an escape. acorn and Babel treat an escaped one as a different name, which is reported with its
    /// decoded spelling.
    fn name_after_import_and_dot(&self) -> &'static [u8] {
        let name = match self.lx.has_escape && !self.is_ecmascript {
            true => self.lx.text_of(self.lx.atom),
            false => self.lx.text(),
        };
        let names: [&'static [u8]; 3] = [b"meta", b"defer", b"source"];
        names.into_iter().find(|it| *it == name).unwrap_or_default()
    }

    /// `parseCallExpressionRest`: true if the expression that ends here is called, that is, a `(` follows, optionally
    /// after `?.` and type arguments. With `is_at_last_token`, the expression ends with the current token instead of
    /// before it.
    #[cold]
    #[inline(never)]
    fn is_callee(&mut self, is_at_last_token: bool) -> bool {
        self.look_ahead_parsing(|p| {
            if is_at_last_token {
                p.next();
            }
            p.eat(T::QuestionDot);
            if matches!(p.token(), T::LessThan | T::LessThanLessThan)
                && (!p.has_type_arguments_in_expressions()
                    || p.try_type_arguments_in_expression(true).is_none())
            {
                return false;
            }
            p.token() == T::OpenParen
        })
    }

    /// At the `(` of an `import(..)` that starts at `start`. Returns the call and its arguments.
    pub(super) fn import_call(
        &mut self,
        start: u32,
        phase: ImportPhase,
    ) -> (ExprId, IdList<ExprId>) {
        self.next();
        let specifier_kind = match phase {
            ImportPhase::Source => SpecifierKind::SourceImportCall,
            _ => SpecifierKind::ImportCall,
        };
        let saved = self.enter_context(0, ctx::DISALLOW_IN | ctx::DECORATOR);
        let base = self.s.ids.len();
        let parens = self.f.parens.len();
        // `checkGrammarImportCallExpression` reports a spread, and any number of arguments but one or two.
        let lists = self.enter_list(ListKind::ArgumentExpressions);
        while self.is_in_list(T::CloseParen) && self.is_at_element(ListKind::ArgumentExpressions) {
            let element = self.full_start();
            let argument = match self.token() {
                T::DotDotDot => self.spread_element(),
                _ => self.assignment_expression(),
            };
            self.s.ids.push(argument.0);
            // `IsStringLiteralLike`: `("m")` is a `ParenthesizedExpression`.
            if self.s.ids.len() == base + 1 && self.f.parens.len() == parens {
                self.call_specifier(argument, specifier_kind);
            }
            if !self.eat(T::Comma)
                && !self.continues_without_comma(ListKind::ArgumentExpressions, element)
            {
                break;
            }
        }
        self.leave_list(lists);
        self.context = saved;
        let close = self.close_of_argument_list();
        if self.s.ids.len() == base {
            let missing = self.add_expr(ExprKind::Missing, close, close);
            self.s.ids.push(missing.0);
        }
        let args = self.take_ids(base);
        if self.is_for_oxc() {
            oxc::import_call(&mut self.f, self.lx.src, start, args, close);
        }
        let call = self.finish_expr(ExprKind::ImportCall { args, phase }, start);
        (call, args)
    }

    /// `parseCallExpressionRest`, after an `import` that isn't followed by `(`. The keyword is stored as a missing
    /// expression.
    #[cold]
    #[inline(never)]
    fn import_without_arguments(&mut self, start: u32, phase: ImportPhase) -> ExprId {
        if !self.recovers() || self.token() != T::LessThan {
            self.fail();
            return ExprId::NONE;
        }
        if phase == ImportPhase::Evaluation {
            self.import_without_call_like_oxc(start);
        }
        let (less_than, reported) = (self.pos(), self.f.diagnostics.len());
        let type_args = match self.has_type_arguments_in_expressions() {
            true => self.try_type_arguments_in_expression(true),
            false => None,
        };
        // Prettier only formats a call, with `typescript`.
        let is_call = type_args.is_some() && self.token() == T::OpenParen;
        if self.options.attach_comments && (!is_call || self.is_for_oxc()) {
            self.error(1005, (less_than, less_than + 1), &[b"("]);
        }
        let Some(type_args) = type_args else {
            return self.add_expr(ExprKind::Missing, start, start);
        };
        if is_call {
            // `checkImportCallExpression` doesn't look at the type arguments.
            let mut index = 0;
            self.f.diagnostics.retain(|it| {
                index += 1;
                index <= reported || it.kind == DiagnosticKind::Parse
            });
            let (call, args) = self.import_call(start, phase);
            if !args.is_empty() {
                let specifier = self.f.id_at(args, 0);
                self.f.import_call_type_args.push((specifier, type_args));
            }
            return call;
        }
        let keyword = self.add_expr(ExprKind::Missing, start, start);
        if matches!(self.token(), T::NoSubstitutionTemplate | T::TemplateHead) {
            return self.tagged_template(start, keyword, type_args, false);
        }
        // `checkGrammarExpressionWithTypeArguments`
        let at = (start, self.prev_end());
        self.flag_early_error(1326, at, &[]);
        let kind = ExprKind::Instantiation {
            expr: keyword,
            type_args: self.f.store_list(type_args),
        };
        let instantiation = self.finish_expr(kind, start);
        match self.token() {
            T::Dot => {
                self.access_to_instantiation(start, instantiation, less_than, true)
                    .0
            }
            // The chain would continue in `expression_rest`.
            T::QuestionDot => {
                self.reject(Rejection::Unsupported);
                instantiation
            }
            _ => instantiation,
        }
    }

    /// At the `x` of an `import.x` that starts at `start`. It's stored as a property access on a missing expression.
    /// Reports the errors of `checkGrammarMetaProperty` and `checkGrammarImportCallExpression`.
    #[cold]
    fn unknown_import_meta_property(&mut self, start: u32) -> ExprId {
        // `tokenIsIdentifierOrKeyword` is true for a private name.
        if !self.token().is_identifier_or_keyword() {
            let name = self.missing_identifier(0, 0);
            let obj = self.add_expr(ExprKind::Missing, start, start);
            return self.finish_dot((obj, Chain::No), name, start);
        }
        if self.token() == T::PrivateIdentifier && !self.recovers() {
            self.reject(Rejection::Unsupported);
        }
        let is_private = self.token() == T::PrivateIdentifier;
        let (name, at) = (self.lx.atom, (self.lx.start, self.lx.end));
        let word = match self.lx.has_escape {
            true => self.lx.text_of(name).to_vec(),
            false => self.lx.text().to_vec(),
        };
        let word = &word[..];
        self.import_meta_property_name();
        // This looks past type arguments and a `?.` to find the call.
        let is_callee = match self.token() {
            T::OpenParen => true,
            T::LessThan | T::LessThanLessThan | T::QuestionDot if self.recovers() => {
                self.is_callee(false)
            }
            T::LessThan | T::LessThanLessThan | T::QuestionDot => {
                self.reject(Rejection::Unsupported);
                false
            }
            _ => false,
        };
        // `IsImportPhaseMetaProperty`
        let is_phase = word == b"defer" || word == b"source" && self.has_source_phase();
        match (is_phase, is_callee) {
            (true, false) => {
                let after = (at.1, Diagnostic::NO_LENGTH);
                self.flag_early_error(1005, after, &[b"("]);
            }
            (_, true) => self.flag_early_error(18061, at, &[word]),
            _ => self.flag_early_error(17012, at, &[word, b"import", b"meta"]),
        }
        let obj = self.add_expr(ExprKind::Missing, start, start);
        // `parseIdentifierName` turns a private name into an `Identifier`, and nothing else is reported about it.
        let name = match is_private {
            true => (known::empty, start),
            false => (name, at.0),
        };
        let kind = self.f.dot((obj, Chain::No), name, at.1);
        self.add_expr(kind, start, at.1)
    }

    /// `collectDynamicImportOrRequireOrJsDocImportCalls`: `argument` is the argument of `import()`
    /// or `require()`.
    fn call_specifier(&mut self, argument: ExprId, kind: SpecifierKind) {
        let Some(&Expr {
            kind: literal, pos, ..
        }) = self.f.exprs.get(argument.idx())
        else {
            return;
        };
        let spec = match literal {
            ExprKind::String(text) => text,
            ExprKind::Template { exprs } if exprs.is_empty() => {
                self.f.id_at(self.f.template_texts(exprs), 0)
            }
            _ => return,
        };
        self.f.specifier_uses.push(SpecifierUse {
            spec,
            pos,
            kind,
            mode: ResolutionMode::None,
        });
    }

    /// `parseRightSideOfDot`: parses the name after a `.` or `?.`. The name is the current token.
    #[inline]
    fn right_side_of_dot(&mut self) -> (Atom, u32) {
        let token = self.token();
        if token.is_identifier_or_keyword() {
            // "a name on the next line that is followed by a word on its line belongs to the next
            // statement"
            if self.newline_before()
                && !self.lx.takes_all_of_ecmascript()
                && self.is_followed_by_word_on_same_line()
            {
                if self.recovers() {
                    let after_dot = self.full_start();
                    self.error(1003, (after_dot, Diagnostic::NO_LENGTH), &[]);
                    return (known::empty, after_dot);
                }
                self.reject(Rejection::Reported);
            }
        } else {
            // `createMissingIdentifier`
            let after_dot = self.full_start();
            return (self.missing_identifier(0, 0).0, after_dot);
        }
        if token == T::Await {
            self.note_await_as_a_name();
        }
        let name = (self.lx.atom, self.lx.start);
        self.next_after_name();
        name
    }

    /// `nextTokenIsIdentifierOrKeywordOnSameLine`
    #[cold]
    pub(crate) fn is_followed_by_word_on_same_line(&mut self) -> bool {
        self.look_ahead(|p| {
            p.next();
            p.token().is_identifier_or_keyword() && !p.newline_before()
        })
    }

    /// `parseMemberExpressionRest` and, with `allows_calls`, `parseCallExpressionRest`.
    #[inline(always)]
    pub(super) fn expression_rest(
        &mut self,
        start: u32,
        expression: ExprId,
        allows_calls: bool,
    ) -> ExprId {
        if !self.token().can_follow_member_expression() {
            return expression;
        }
        self.expression_rest_slow(start, expression, allows_calls)
    }

    fn expression_rest_slow(
        &mut self,
        start: u32,
        mut expression: ExprId,
        allows_calls: bool,
    ) -> ExprId {
        let mut chain = Chain::No;
        // `expression`, if it's a `NonNull` with nothing after it yet.
        let mut non_null = ExprId::NONE;
        loop {
            match self.token() {
                T::Dot => {
                    self.next();
                    if chain != Chain::No && self.token() == T::PrivateIdentifier {
                        self.private_name_in_optional_chain();
                    }
                    let name = self.right_side_of_dot();
                    expression = self.finish_dot((expression, chain), name, start);
                }
                T::OpenParen if allows_calls => {
                    expression = self.call(start, expression, IdList::EMPTY, chain);
                }
                T::OpenBracket => {
                    if self.has_context(ctx::DECORATOR) {
                        return expression;
                    }
                    expression = self.element_access(start, expression, chain);
                }
                T::Exclamation if !self.newline_before() => {
                    // `a! /* comment */ !`: the comment is after the node as it is now.
                    self.before_node_grows();
                    self.next();
                    let end = self.prev_end();
                    if self.options.language.is_javascript() {
                        self.js_error((start, end), 8013, b"");
                    }
                    if non_null == expression {
                        let inner = std::mem::replace(&mut self.f.exprs[expression.idx()].end, end);
                        self.f.non_null_ends.push((expression, inner));
                    } else {
                        expression = self.add_expr(ExprKind::NonNull(expression), start, end);
                        non_null = expression;
                    }
                    continue;
                }
                T::QuestionDot => {
                    // `parseNewExpressionOrNewDotTarget` reports `new a?.b()`.
                    if !allows_calls {
                        return expression;
                    }
                    self.next();
                    match self.token() {
                        T::OpenParen => {
                            expression = self.call(start, expression, IdList::EMPTY, Chain::Start);
                        }
                        T::OpenBracket => {
                            expression = self.element_access(start, expression, Chain::Start);
                        }
                        T::LessThan | T::LessThanLessThan => {
                            // `parseTypeArgumentsInExpression` finds none in JavaScript.
                            let type_args = match self.has_type_arguments_in_expressions() {
                                true => self.try_type_arguments_in_expression(true),
                                false => None,
                            };
                            let Some(type_args) = type_args else {
                                return self.missing_name_after_question_dot(start, expression);
                            };
                            if type_args.is_empty() {
                                self.count_empty_type_arguments_as_early_error();
                            }
                            expression = match self.token() {
                                T::OpenParen => {
                                    self.call(start, expression, type_args, Chain::Start)
                                }
                                _ => self
                                    .optional_call_without_open_paren(start, expression, type_args),
                            };
                        }
                        T::NoSubstitutionTemplate | T::TemplateHead => {
                            expression =
                                self.tagged_template(start, expression, IdList::EMPTY, true);
                        }
                        token if !token.is_identifier_or_keyword() => {
                            return self.missing_name_after_question_dot(start, expression);
                        }
                        _ => {
                            if self.token() == T::PrivateIdentifier {
                                self.private_name_in_optional_chain();
                            }
                            let name = self.right_side_of_dot();
                            expression = self.finish_dot((expression, Chain::Start), name, start);
                        }
                    }
                    chain = Chain::Continue;
                }
                T::NoSubstitutionTemplate | T::TemplateHead => {
                    // oxc treats `a?.b!` as still in the chain.
                    let is_in_chain =
                        chain != Chain::No && (non_null != expression || self.reports_like_oxc());
                    expression =
                        self.tagged_template(start, expression, IdList::EMPTY, is_in_chain);
                }
                T::LessThan | T::LessThanLessThan if self.has_type_arguments_in_expressions() => {
                    let less_than = self.pos();
                    let Some(type_args) = self.try_type_arguments_in_expression(allows_calls)
                    else {
                        return expression;
                    };
                    expression = match self.token() {
                        T::OpenParen if allows_calls => {
                            self.call(start, expression, type_args, chain)
                        }
                        T::NoSubstitutionTemplate | T::TemplateHead => {
                            let is_in_chain = chain != Chain::No
                                && (non_null != expression || self.reports_like_oxc());
                            self.tagged_template(start, expression, type_args, is_in_chain)
                        }
                        _ => {
                            let kind = ExprKind::Instantiation {
                                expr: expression,
                                type_args: self.f.store_list(type_args),
                            };
                            let mut instantiation = self.finish_expr(kind, start);
                            // `tryReparseOptionalChain`: it isn't part of a chain.
                            if !self.is_flow() {
                                chain = Chain::No;
                            }
                            if matches!(self.token(), T::Dot | T::QuestionDot) {
                                (instantiation, chain) = self.access_to_instantiation(
                                    start,
                                    instantiation,
                                    less_than,
                                    allows_calls,
                                );
                            }
                            instantiation
                        }
                    };
                }
                T::OpenBrace if allows_calls && self.is_flow() => {
                    match self.flow_braces_after_expression(start, expression) {
                        Some(with_braces) => expression = with_braces,
                        None => return expression,
                    }
                }
                T::ColonColon if GENERAL && allows_calls && self.can_bind(expression) => {
                    expression = self.bind_expression(start, Some(expression));
                    chain = Chain::No;
                }
                _ => return expression,
            }
            non_null = ExprId::NONE;
        }
    }

    /// `parsePropertyAccessExpressionRest`, at the `.` or `?.` after `obj`, which is `a<b>`. Returns the access and the
    /// chain state that continues after it, or `obj` if this is a `?.` that isn't followed by a name.
    #[cold]
    #[inline(never)]
    fn access_to_instantiation(
        &mut self,
        start: u32,
        obj: ExprId,
        less_than: u32,
        allows_chain: bool,
    ) -> (ExprId, Chain) {
        if !self.recovers() {
            self.reject(Rejection::Reported);
            return (obj, Chain::No);
        }
        let is_optional = self.token() == T::QuestionDot;
        // `isStartOfOptionalPropertyOrElementAccessChain`
        if is_optional && !(allows_chain && self.peek().is_identifier_or_keyword()) {
            return (obj, Chain::No);
        }
        let greater_than_end = self.prev_end();
        self.next();
        if is_optional && self.token() == T::PrivateIdentifier {
            self.private_name_in_optional_chain();
        }
        let name = self.right_side_of_dot();
        // `check_implemented_like_oxc` already reported oxc's error.
        if !self.is_in_implements_for_oxc {
            self.error(1477, (less_than, greater_than_end), &[]);
        }
        let (chain, chain_after) = match is_optional {
            true => (Chain::Start, Chain::Continue),
            false => (Chain::No, Chain::No),
        };
        (self.finish_dot((obj, chain), name, start), chain_after)
    }

    /// The end of `parseCallExpressionRest`, after a `?.` with nothing valid after it.
    #[cold]
    #[inline(never)]
    fn missing_name_after_question_dot(&mut self, start: u32, obj: ExprId) -> ExprId {
        self.error_at_token(1003, &[]);
        let name = (known::empty, self.full_start());
        self.finish_dot((obj, Chain::Start), name, start)
    }

    /// `parseCallExpressionRest`, after `callee?.<T>` at a token that isn't `(`.
    #[cold]
    #[inline(never)]
    fn optional_call_without_open_paren(
        &mut self,
        start: u32,
        callee: ExprId,
        type_args: IdList<TypeNodeId>,
    ) -> ExprId {
        if !self.recovers() {
            self.reject(Rejection::Reported);
            return callee;
        }
        if matches!(self.token(), T::NoSubstitutionTemplate | T::TemplateHead) {
            return self.tagged_template(start, callee, type_args, true);
        }
        self.expected(T::OpenParen);
        let (args, close_pos) = self.rest_of_argument_list();
        let type_args = self.f.store_list(type_args);
        let call = self.f.add_call(Call {
            callee,
            args,
            type_args,
            close_pos,
            chain: Chain::Start,
            is_pure: false,
        });
        self.finish_expr(ExprKind::Call(call), start)
    }

    /// At the `#b` of `a?.#b` or `a?.b.#c`, which TypeScript's parser reports as an error.
    #[cold]
    fn private_name_in_optional_chain(&mut self) {
        match self.lx.takes_all_of_ecmascript() {
            true => self.flag(
                DiagnosticKind::Grammar,
                18030,
                (self.lx.start, self.lx.end),
                &[],
            ),
            false => self.error_and_continue(18030, (self.lx.start, self.lx.end)),
        }
    }

    /// `parseElementAccessExpressionRest`, at the `[`.
    fn element_access(&mut self, start: u32, obj: ExprId, chain: Chain) -> ExprId {
        self.next();
        let index = match self.token() {
            T::CloseBracket => {
                self.error(1011, (self.full_start(), Diagnostic::NO_LENGTH), &[]);
                // `createMissingIdentifier`
                self.add_expr(ExprKind::Missing, self.full_start(), self.full_start())
            }
            _ => self.expression_allowing_in(),
        };
        self.expect(T::CloseBracket);
        let Some(name) = self.name_in_brackets(index) else {
            return self.finish_expr(ExprKind::Index { obj, index, chain }, start);
        };
        let kind = self.f.dot_in_brackets((obj, chain), name);
        let dot = self.finish_expr(kind, start);
        self.f.add_flags(dot, ExprFlags::BRACKET_ACCESS);
        dot
    }

    /// In a build `a["b"]` is `a.b`: the name and where its literal starts, for a literal that holds what can stand behind
    /// a dot. `FileIn::written_kind` finds the literal in front of the access.
    fn name_in_brackets(&self, index: ExprId) -> Option<(Atom, u32)> {
        let is_last = index.idx() + 1 == self.f.exprs.len();
        let is_in_parentheses = (self.f.expr_flags(index)).contains(ExprFlags::PARENTHESIZED);
        if !self.options.compiles || !is_last || is_in_parentheses {
            return None;
        }
        let MemberKey::Name(name) = self.f.index_member_key(index) else {
            return None;
        };
        let literal = self.f[index];
        let text = (self.lx.src).get(literal.pos as usize + 1..literal.end as usize - 1)?;
        is_identifier_text(text).then_some((name, literal.pos))
    }

    /// `parseArgumentList`, at the `(`. Returns the arguments and the position of the `)`.
    #[inline(always)]
    fn argument_list(&mut self) -> (IdList<ExprId>, u32) {
        self.next();
        self.rest_of_argument_list()
    }

    /// `parseArgumentList`, after the `(`.
    fn rest_of_argument_list(&mut self) -> (IdList<ExprId>, u32) {
        let saved = self.enter_context(0, ctx::DISALLOW_IN | ctx::DECORATOR);
        let base = self.s.ids.len();
        let lists = self.enter_list(ListKind::ArgumentExpressions);
        while self.is_in_list(T::CloseParen) && self.is_at_element(ListKind::ArgumentExpressions) {
            let element = self.full_start();
            let argument = match self.token() {
                T::DotDotDot => self.spread_element(),
                T::Question if self.has_proposals() => self.argument_placeholder(),
                _ => self.assignment_expression(),
            };
            self.s.ids.push(argument.0);
            if !self.eat(T::Comma)
                && !self.continues_without_comma(ListKind::ArgumentExpressions, element)
            {
                break;
            }
        }
        self.leave_list(lists);
        self.context = saved;
        let close = self.close_of_argument_list();
        (self.take_ids(base), close)
    }

    /// The end of `parseArgumentList`. Returns the position of the `)`, or of the previous token's last character if
    /// the `)` is missing.
    #[inline(always)]
    fn close_of_argument_list(&mut self) -> u32 {
        let close = self.pos();
        match self.expect(T::CloseParen) {
            true => close,
            false => self.prev_end().saturating_sub(1),
        }
    }

    /// `parseSpreadElement`
    fn spread_element(&mut self) -> ExprId {
        let start = self.pos();
        self.next();
        let operand = self.assignment_expression();
        self.finish_expr(ExprKind::Spread(operand), start)
    }

    fn call(
        &mut self,
        start: u32,
        callee: ExprId,
        type_args: IdList<TypeNodeId>,
        chain: Chain,
    ) -> ExprId {
        // `IsRequireCall`
        let is_require = self.options.language.is_javascript()
            && matches!(
                self.f.exprs.get(callee.idx()),
                Some(Expr {
                    kind: ExprKind::Ident(bun_sema::atom::known::require),
                    ..
                })
            )
            && !self.is_parenthesized(callee);
        let (args, close_pos) = self.argument_list();
        if self.has_proposals()
            && (chain == Chain::Start
                || !type_args.is_empty()
                || self.has_context(ctx::DECORATOR)
                || matches!(self.f[callee].kind, ExprKind::Super))
        {
            self.reject_argument_placeholders(args);
        }
        if is_require && args.len() == 1 {
            let argument = self.f.id_at(args, 0);
            if !self.is_parenthesized(argument) {
                self.call_specifier(argument, SpecifierKind::RequireCall);
            }
        }
        let type_args = match type_args.is_empty() {
            true => ListAt::EMPTY,
            false => self.f.store_list(type_args),
        };
        let call = self.f.add_call(Call {
            callee,
            args,
            type_args,
            close_pos,
            chain,
            is_pure: false,
        });
        self.finish_expr(ExprKind::Call(call), start)
    }

    /// `parseTypeArgumentsInExpression`, in a `tryParse`. `allows_calls` is false in the callee of `new`.
    fn try_type_arguments_in_expression(
        &mut self,
        allows_calls: bool,
    ) -> Option<IdList<TypeNodeId>> {
        if self.is_flow() {
            return self.flow_type_arguments_in_expression(!allows_calls);
        }
        let less_than = self.pos() as usize;
        // When a `<` doesn't start type arguments, what follows it is reparsed as an expression, including every `<` in
        // it. So an attempt that got far before it failed is cached and not retried. Otherwise each level of
        // `a < ({b = a < ({b = ..` takes twice as long as the level inside it.
        let at = (less_than as u32, self.context);
        if !self.not_type_arguments.is_empty() {
            // Outside a speculation the parser never goes back, so earlier positions can be dropped.
            if self.speculations == 0 {
                let read = self.not_type_arguments.partition_point(|it| it.0 < at.0);
                self.not_type_arguments.drain(..read);
            }
            if self.not_type_arguments.binary_search(&at).is_ok() {
                return None;
            }
        }
        let mut end = at.0;
        let type_arguments = self.try_parse(|p| {
            let type_arguments = p.type_arguments_in_expression(at.0);
            end = p.pos();
            type_arguments
        });
        if let Some((_, failed_at)) = self.was_abandoned_at {
            end = failed_at;
        }
        if type_arguments.is_none() && !self.has_failed() && end.saturating_sub(at.0) > 64 {
            let insert_at = self.not_type_arguments.partition_point(|it| *it < at);
            self.not_type_arguments.insert(insert_at, at);
        }
        match type_arguments {
            Some(_) => self.lx.note_type_arguments(at.0),
            None => self.reject_type_arguments_with_an_error(less_than),
        }
        type_arguments
    }

    /// `parseTypeArgumentsInExpression`, at the `<` at `less_than`.
    fn type_arguments_in_expression(&mut self, less_than: u32) -> Option<IdList<TypeNodeId>> {
        // `ReScanLessThanToken`
        if self.token() == T::LessThanLessThan {
            self.lx.token = T::LessThan;
            self.lx.end = self.lx.start + 1;
        }
        self.next();
        let base = self.s.ids.len();
        if let Some((at, code)) = self.type_argument_list(less_than) {
            self.flag(DiagnosticKind::Grammar, code, at, &[]);
        }
        // The scanner never merges a `>` with what follows it.
        if self.token() != T::GreaterThan {
            return None;
        }
        // `ReScanGreaterThanToken`: `>=`, `>>` and so on don't end the list.
        self.lx.rescan_greater_than();
        if self.token() != T::GreaterThan {
            return None;
        }
        self.next();
        // `canFollowTypeArgumentsInExpression`
        let follows = match self.token() {
            T::OpenParen | T::NoSubstitutionTemplate | T::TemplateHead => true,
            T::LessThan | T::GreaterThan | T::Plus | T::Minus => false,
            T::Percent | T::Throw if self.has_proposals() => self.newline_before(),
            _ => {
                self.newline_before() || self.is_binary_operator() || !self.is_start_of_expression()
            }
        };
        follows.then(|| self.take_ids(base))
    }

    /// Call after a failed attempt to parse type arguments at the `<` at `less_than`.
    fn reject_type_arguments_with_an_error(&mut self, less_than: usize) {
        if let Some(failed) = self.was_abandoned_at
            // It takes the end of a `|>` for a `>`.
            && !self.has_proposals()
            && can_be_type_arguments_with_an_error(self.lx.src, less_than, failed)
        {
            self.reject(Rejection::Reported);
        }
    }

    /// `parsePrimaryExpression`. What nests is kept out of line, so this has no frame while it's parsed.
    #[inline]
    pub(crate) fn primary_expression(&mut self) -> ExprId {
        match self.token() {
            T::Identifier => {
                let name = self.lx.atom;
                self.note_identifier(name, self.lx.start);
                self.token_expr(ExprKind::Ident(name))
            }
            T::String => self.token_expr(ExprKind::String(self.lx.atom)),
            T::This => self.token_expr(ExprKind::This),
            T::OpenParen => self.parenthesized_expression(),
            T::Number => {
                let number = self.f.number(self.lx.number);
                self.token_expr(ExprKind::Number(number))
            }
            T::OpenBrace => self.object_literal(),
            T::OpenBracket => self.array_literal(),
            T::True => self.token_expr(ExprKind::True),
            T::False => self.token_expr(ExprKind::False),
            T::Null => self.token_expr(ExprKind::Null),
            T::New => self.new_expression(),
            T::Function => self.function_expression(),
            T::Async if self.next_is_function_on_same_line() => self.function_expression(),
            T::NoSubstitutionTemplate | T::TemplateHead => self.template_expression(),
            T::Class => self.class_expression(),
            T::At => self.decorated_expression(),
            T::Abstract if self.is_flow() && self.flow_is_at_abstract_class_expression() => {
                self.decorated_expression()
            }
            T::Slash | T::SlashEquals => {
                self.lx.rescan_slash();
                let kind = self.regex_kind();
                self.token_expr(kind)
            }
            T::BigInt => self.token_expr(ExprKind::BigInt(self.lx.atom)),
            T::PrivateIdentifier => {
                self.f.rare_syntax |= rare::ODD_PRIVATE_NAME;
                if (self.is_ecmascript || self.has_proposals())
                    && self.private_name_before_in != self.pos()
                {
                    self.fail();
                }
                self.token_expr(ExprKind::PrivateIdentifier(self.lx.atom))
            }
            T::Super => self.token_expr(ExprKind::Super),
            T::LessThan if self.lx.is_in_ecmascript_file() => self.jsx_element_or_fragment(),
            // Only reached after `new` and `::`.
            T::Import
                if self.is_ecmascript || self.options.dialect.is_oxc() || self.has_proposals() =>
            {
                self.import_expression()
            }
            T::Async | T::Module
                if self.has_proposals() && self.is_at_async_do_or_module_expression() =>
            {
                self.primary_expression_of_proposal()
            }
            _ if self.is_identifier() => {
                if self.token() == T::Await {
                    self.note_await_as_a_name();
                }
                self.take_as_name();
                let name = self.lx.atom;
                self.note_identifier(name, self.lx.start);
                self.token_expr(ExprKind::Ident(name))
            }
            _ if self.has_proposals() => self.primary_expression_of_proposal(),
            _ => self.missing_expression(1109),
        }
    }

    /// `nextTokenIsFunctionKeywordOnSameLine`
    pub(crate) fn next_is_function_on_same_line(&mut self) -> bool {
        self.look_ahead(|p| {
            p.next();
            p.token() == T::Function && !p.newline_before()
        })
    }

    /// `parseParenthesizedExpression`
    #[inline(never)]
    fn parenthesized_expression(&mut self) -> ExprId {
        let open = self.pos();
        self.next();
        let saved = self.enter_context(0, ctx::DISALLOW_IN);
        let expression = self.expression_maybe_in_parentheses(true);
        self.context = saved;
        if self.token() != T::CloseParen {
            return self.unclosed_parenthesized_expression(open, expression);
        }
        self.next();
        let end = self.prev_end();
        let expression = match self.reads_jsdoc() {
            true => self.parenthesized_jsdoc(open, expression),
            false => expression,
        };
        self.f.parens.push((expression, open, end));
        self.note_parentheses(expression);
        expression
    }

    /// Handles a missing `)` after `expression`, which follows the `(` at `open`.
    #[cold]
    fn unclosed_parenthesized_expression(&mut self, open: u32, expression: ExprId) -> ExprId {
        if self.token() == T::Colon && self.is_flow() {
            return self.flow_type_cast(open, expression);
        }
        self.expected(T::CloseParen);
        if self.recovers() {
            let expression = match self.reads_jsdoc() {
                true => self.parenthesized_jsdoc(open, expression),
                false => expression,
            };
            self.f.parens.push((expression, open, self.prev_end()));
            self.note_parentheses(expression);
            return expression;
        }
        expression
    }

    /// `parseArrayLiteralExpression`
    #[inline(never)]
    fn array_literal(&mut self) -> ExprId {
        let start = self.pos();
        self.next();
        let cleared = self.disallow_in_if_cleared_by_brackets() | ctx::DECORATOR;
        let saved = self.enter_context(0, cleared);
        let base = self.s.ids.len();
        let lists = self.enter_list(ListKind::ArrayLiteralMembers);
        while self.is_in_list(T::CloseBracket) && self.is_at_element(ListKind::ArrayLiteralMembers)
        {
            let full = self.full_start();
            let element = match self.token() {
                T::DotDotDot => self.spread_element(),
                // `NewOmittedExpression`
                T::Comma => self.add_expr(ExprKind::Missing, self.lx.start, self.lx.full_start),
                _ => self.assignment_expression(),
            };
            self.s.ids.push(element.0);
            if !self.eat(T::Comma)
                && !self.continues_without_comma(ListKind::ArrayLiteralMembers, full)
            {
                break;
            }
        }
        self.leave_list(lists);
        self.context = saved;
        self.expect_matching((T::OpenBracket, T::CloseBracket), Some(start));
        let elements = self.take_ids(base);
        self.finish_expr(ExprKind::Array(elements), start)
    }

    /// `parseTemplateExpression`, and a template without substitutions.
    #[inline(never)]
    fn template_expression(&mut self) -> ExprId {
        // A `NoSubstitutionTemplateLiteral` is a string.
        if self.token() == T::NoSubstitutionTemplate {
            self.untagged_template_piece();
            let literal = self.token_expr(ExprKind::String(self.lx.atom));
            self.f.add_flags(literal, ExprFlags::TEMPLATE_LITERAL);
            return literal;
        }
        let start = self.pos();
        let (exprs, _) = self.template_parts(false);
        self.finish_expr(ExprKind::Template { exprs }, start)
    }

    /// Call at a piece of an untagged template, where every escape has to be valid.
    pub(crate) fn untagged_template_piece(&mut self) {
        if self.lx.has_escape {
            self.rescan_template_piece();
        }
    }

    /// `reScanTemplateToken(false)`: reports the piece's invalid escapes.
    #[cold]
    #[inline(never)]
    fn rescan_template_piece(&mut self) {
        // Prettier lets Babel recover from them.
        if self.options.dialect.is_babel() {
            return;
        }
        // oxc reports one error for the whole piece and continues.
        if self.is_for_oxc() {
            let closer = match self.token() {
                T::TemplateHead | T::TemplateMiddle => 2,
                _ => 1,
            };
            let at = (self.lx.start + 1, self.lx.end.saturating_sub(closer));
            return oxc::bad_escape_in_template(&mut self.f.diagnostics, at);
        }
        match self.recovers() || self.lx.takes_legacy_escapes_in_templates() {
            true => self.lx.rescan_template_without_tag(),
            false => self.report(),
        }
    }

    /// `IsUnterminated` for a template's last piece, which is the current token.
    #[inline(always)]
    fn is_at_unterminated_piece(&self) -> bool {
        self.recovers() && self.lx.end as usize == self.lx.src.len() && self.ends_without_backtick()
    }

    /// True if the template piece at the end of the text doesn't end with a closing `` ` ``.
    #[cold]
    #[inline(never)]
    fn ends_without_backtick(&self) -> bool {
        let piece = self.lx.text().get(1..).unwrap_or_default();
        let Some((b'`', before)) = piece.split_last() else {
            return true;
        };
        let backslashes = before.iter().rev().take_while(|&&c| c == b'\\').count();
        backslashes % 2 == 1
    }

    /// Parses the template at the current token. Returns its substitutions, which are followed by its texts in the id
    /// list, and `callIsIncomplete`.
    fn template_parts(&mut self, has_tag: bool) -> (IdList<ExprId>, bool) {
        // The first text, then each substitution and the text after it.
        let base = self.s.ids.len();
        let parts_base = self.s.template_parts.len();
        if !has_tag {
            self.untagged_template_piece();
        }
        self.push_template_part();
        self.s.ids.push(self.lx.atom.0);
        let mut has_more_spans = self.token() == T::TemplateHead;
        let mut is_incomplete = has_tag && !has_more_spans && self.is_at_unterminated_piece();
        self.next();
        while has_more_spans {
            let expression = self.expression_allowing_in();
            self.s.ids.push(expression.0);
            if self.token() != T::CloseBrace {
                // `parseLiteralOfTemplateSpan`
                self.expected(T::CloseBrace);
                self.push_missing_template_part();
                self.s.ids.push(known::empty.0);
                is_incomplete = true;
                break;
            }
            self.lx.rescan_template_continuation();
            if !has_tag {
                self.untagged_template_piece();
            }
            self.push_template_part();
            self.s.ids.push(self.lx.atom.0);
            has_more_spans = self.token() == T::TemplateMiddle;
            is_incomplete = has_tag && !has_more_spans && self.is_at_unterminated_piece();
            self.next();
        }
        let parts = self.s.ids.get(base..).unwrap_or_default();
        let start = self.f.ids.len() as u32;
        if let Some((&head, spans)) = parts.split_first() {
            let (spans, _) = spans.as_chunks::<2>();
            for &[expression, _] in spans {
                self.f.ids.push(expression);
            }
            self.f.ids.push(head);
            for &[_, text] in spans {
                self.f.ids.push(text);
            }
        }
        let count = (parts.len() / 2) as u32;
        self.s.ids.truncate(base);
        self.take_template_parts(parts_base);
        (IdList::new(start, count), is_incomplete)
    }

    /// `a?.<>()`
    #[cold]
    fn count_empty_type_arguments_as_early_error(&mut self) {
        if let Some(last) = self.f.diagnostics.last_mut()
            && last.code == 1099
        {
            last.class = DiagnosticClass::EarlyError;
        }
    }

    /// `parseTaggedTemplateRest`
    fn tagged_template(
        &mut self,
        start: u32,
        callee: ExprId,
        type_args: IdList<TypeNodeId>,
        is_in_chain: bool,
    ) -> ExprId {
        let backtick = self.pos();
        let head = self.lx.atom;
        if self.token() == T::NoSubstitutionTemplate && self.is_at_unterminated_piece() {
            self.re_report_unterminated_template();
        }
        // `checkTaggedTemplateExpression`: `checkGrammarTypeArguments` isn't called after the error below.
        let is_empty_list_error =
            |it: &Diagnostic| it.code == 1099 && (start..backtick).contains(&it.start);
        if is_in_chain
            && type_args.is_empty()
            && self.f.diagnostics.last().is_some_and(is_empty_list_error)
        {
            self.f.diagnostics.pop();
        }
        let (exprs, is_incomplete) = self.template_parts(true);
        // `checkGrammarTaggedTemplateChain`
        if is_in_chain {
            self.flag_early_error(1358, (backtick, self.prev_end()), &[]);
        }
        // A `NoSubstitutionTemplateLiteral` is a string, the same as without a tag.
        let kind = match exprs.is_empty() {
            true => ExprKind::String(head),
            false => ExprKind::Template { exprs },
        };
        let template = self.finish_expr(kind, backtick);
        if exprs.is_empty() {
            self.f.add_flags(template, ExprFlags::TEMPLATE_LITERAL);
        }
        let type_args = self.f.store_list(type_args);
        let call = self.f.add_call(Call {
            callee,
            args: exprs,
            type_args,
            close_pos: match is_incomplete {
                true => INCOMPLETE_TEMPLATE,
                false => u32::MAX,
            },
            chain: Chain::No,
            is_pure: false,
        });
        self.f.tagged_templates.push((call, template));
        self.finish_expr(ExprKind::TaggedTemplate(call), start)
    }

    /// `reScanTemplateToken(true)` in `parseTaggedTemplateRest`: the scanner reports the unterminated template again.
    /// That makes it the last error, so no other error is reported at the end of the text.
    #[cold]
    #[inline(never)]
    fn re_report_unterminated_template(&mut self) {
        if self.options.dialect != Default::default() {
            return;
        }
        self.take_scanner_errors();
        let is_match = |it: &Diagnostic| it.code == 1160 && it.kind == DiagnosticKind::Parse;
        if let Some(at) = self.f.diagnostics.iter().rposition(is_match) {
            let error = self.f.diagnostics.remove(at);
            self.f.diagnostics.push(error);
        }
    }

    /// `parseNewExpressionOrNewDotTarget`
    #[inline(never)]
    fn new_expression(&mut self) -> ExprId {
        if self.is_too_deep() {
            return ExprId::NONE;
        }
        let start = self.pos();
        self.next();
        if self.eat(T::Dot) {
            return self.new_target(start);
        }
        let callee_start = self.pos();
        let is_import_call = self.token() == T::Import && self.peek() == T::OpenParen;
        let callee = self.primary_expression();
        let mut callee = self.expression_rest(callee_start, callee, false);
        let mut type_args = IdList::EMPTY;
        // The type arguments belong to the `new` expression.
        if callee.idx() + 1 == self.f.exprs.len()
            && let Some(&Expr {
                kind:
                    ExprKind::Instantiation {
                        expr,
                        type_args: instantiation_args,
                    },
                ..
            }) = self.f.exprs.last()
            && !self.is_parenthesized(callee)
        {
            self.pop_expr();
            (callee, type_args) = (expr, self.f.list_at(instantiation_args));
        }
        let (args, close_pos) = match self.token() {
            T::OpenParen => self.argument_list(),
            T::QuestionDot => {
                self.optional_chain_from_new_expression(callee);
                (IdList::EMPTY, u32::MAX)
            }
            _ => (IdList::EMPTY, u32::MAX),
        };
        if self.has_proposals() {
            self.reject_argument_placeholders(args);
        }
        let type_args = self.f.store_list(type_args);
        let call = self.f.add_call(Call {
            callee,
            args,
            type_args,
            close_pos,
            chain: Chain::No,
            is_pure: false,
        });
        if is_import_call && self.is_for_oxc() {
            let at = (callee_start, self.prev_end());
            oxc::new_import(&mut self.f.diagnostics, at);
        }
        self.finish_expr(ExprKind::New(call), start)
    }

    /// `parseNewExpressionOrNewDotTarget`, after the dot of the `new.` at `start`.
    #[inline(never)]
    fn new_target(&mut self, start: u32) -> ExprId {
        if GENERAL
            && self.has_context(ctx::OUTSIDE_BODIES)
            && matches!(
                self.lx.family,
                ParserFamily::FlowParser(FlowGaps::Rejected | FlowGaps::OnlyNewTargetIsRejected)
            )
        {
            self.fail();
        }
        // `checkGrammarMetaProperty`
        if self.lx.text() != b"target" {
            let at = (self.lx.start, self.lx.end);
            let args = [self.lx.text(), b"new", b"target"];
            self.flag_early_error(17012, at, &args);
        }
        let (name, _) = self.identifier_name();
        self.f.rare_syntax |= rare::NEW_TARGET;
        self.finish_expr(ExprKind::NewTarget(name), start)
    }

    /// `parseNewExpressionOrNewDotTarget`, at the `?.` after `new callee`.
    #[cold]
    #[inline(never)]
    fn optional_chain_from_new_expression(&mut self, callee: ExprId) {
        if !self.recovers() {
            return self.reject(Rejection::Reported);
        }
        let (from, to) = source_range_of(&self.f, callee);
        let src = self.lx.src;
        let text = src.get(from as usize..to as usize).unwrap_or_default();
        self.error_at_token(1209, &[text]);
    }

    // ───────────────────────────── object literals ─────────────────────────────

    /// `parseObjectLiteralExpression`
    pub(crate) fn object_literal(&mut self) -> ExprId {
        let start = self.pos();
        // Only `parseJSONText` gets here at a token other than `{`.
        let open = self.expect(T::OpenBrace).then_some(start);
        let cleared = self.disallow_in_if_cleared_by_brackets() | ctx::DECORATOR;
        let saved = self.enter_context(0, cleared);
        let base = self.s.props.len();
        let modifiers = self.s.prop_modifiers.len();
        let lists = self.enter_list(ListKind::ObjectLiteralMembers);
        while self.is_in_list(T::CloseBrace) && self.is_at_element(ListKind::ObjectLiteralMembers) {
            let element = self.full_start();
            self.object_literal_element(base);
            if !self.eat(T::Comma)
                && !self.continues_without_comma(ListKind::ObjectLiteralMembers, element)
            {
                break;
            }
        }
        self.leave_list(lists);
        self.context = saved;
        self.expect_matching((T::OpenBrace, T::CloseBrace), open);
        let props: Span<PropId> = take_span!(self, props, base);
        if self.reads_jsdoc() {
            self.take_property_types(base, props);
        }
        for index in modifiers..self.s.prop_modifiers.len() {
            let (prop, list) = self.s.prop_modifiers[index];
            self.f
                .modifiers_of_props
                .push((props.at(prop as usize), list));
        }
        self.s.prop_modifiers.truncate(modifiers);
        self.finish_expr(ExprKind::Object(props), start)
    }

    /// `parsePropertyName`. Returns the key, its kind and its position.
    pub(crate) fn property_name(&mut self) -> (PropKey, NameKind, u32) {
        let pos = self.pos();
        let name = match self.token() {
            T::String => (PropKey::Name(self.lx.atom), NameKind::StringLiteral),
            T::Number => {
                let name = self.number_name(self.lx.number);
                (PropKey::Name(name), NameKind::NumericLiteral)
            }
            T::OpenBracket => {
                // `parseComputedPropertyName`
                self.next();
                let parens = self.f.parens.len();
                let had_identifier = std::mem::take(&mut self.has_await_identifier);
                let left = self.await_context_of_module();
                let saved = self.enter_context(0, ctx::DISALLOW_IN | ctx::TYPE | left);
                // "We parse any expression (including a comma expression)."
                let expression = match self.is_ecmascript {
                    true => self.assignment_expression(),
                    false => self.expression(),
                };
                self.context = saved;
                if saved & left != 0 {
                    self.computed_name_outside_await_context(pos);
                }
                // The native parser's `parsePropertyName` restores `statementHasAwaitIdentifier`, so an `await` in a
                // name doesn't cause the statement to be reparsed. See `top_level_statement`.
                if self.has_await_identifier
                    && !self.names_are_in_context_of_module()
                    && !self.is_ecmascript
                    && !self.recovers()
                {
                    self.reject(Rejection::Unsupported);
                }
                self.has_await_identifier = had_identifier;
                self.expect(T::CloseBracket);
                // `IsDynamicName`: only a bare literal is a name.
                let is_bare = self.f.parens.len() == parens;
                let name_expr = self.f.exprs.get(expression.idx()).copied();
                let literal = name_expr.map_or((0, 0), |it| (it.pos, it.end));
                return match name_expr.map(|it| it.kind) {
                    Some(ExprKind::String(name)) if is_bare => {
                        self.drop_last_expr(expression);
                        self.finish_name(literal.0, literal.1);
                        (PropKey::Name(name), NameKind::ComputedString, pos)
                    }
                    Some(ExprKind::Number(n)) if is_bare => {
                        let name = self.number_name(self.f.numbers[n as usize]);
                        self.drop_last_expr(expression);
                        self.finish_name(literal.0, literal.1);
                        (PropKey::Name(name), NameKind::ComputedNumber, pos)
                    }
                    _ => {
                        // The kind of the literal under casts and parentheses.
                        let mut inner = expression;
                        while let Some(
                            ExprKind::As { expr, .. }
                            | ExprKind::Satisfies { expr, .. }
                            | ExprKind::AsConst(expr)
                            | ExprKind::NonNull(expr),
                        ) = self.f.exprs.get(inner.idx()).map(|it| it.kind)
                        {
                            inner = expr;
                        }
                        let name_kind = match self.f.exprs.get(inner.idx()).map(|it| it.kind) {
                            Some(ExprKind::String(_)) => NameKind::ComputedString,
                            Some(ExprKind::Number(_)) => NameKind::ComputedNumber,
                            _ => NameKind::Identifier,
                        };
                        (PropKey::Computed(expression), name_kind, pos)
                    }
                };
            }
            T::PrivateIdentifier => (PropKey::Private(self.lx.atom), NameKind::Identifier),
            T::BigInt => {
                self.f.bigint_names.push((self.lx.start, self.lx.atom));
                (PropKey::Name(self.lx.atom), NameKind::Identifier)
            }
            token if token.is_identifier_or_keyword() => {
                (PropKey::Name(self.lx.atom), NameKind::Identifier)
            }
            _ => {
                let (name, pos) = self.missing_name();
                let key = match name.is_none() {
                    true => PropKey::None,
                    false => PropKey::Name(name),
                };
                return (key, NameKind::Identifier, pos);
            }
        };
        self.next_after_name();
        (name.0, name.1, pos)
    }

    /// `parsePropertyName` restores `statementHasAwaitIdentifier`, so a name is parsed outside a module's top-level
    /// await context. Returns `ctx::AWAIT` if there's such a context to clear here, otherwise 0.
    #[inline(always)]
    pub(crate) fn await_context_of_module(&self) -> u32 {
        match self.recovers() && self.has_context(ctx::TOP_LEVEL) {
            true if !self.names_are_in_context_of_module() && !self.names_are_in_await_context => {
                ctx::AWAIT
            }
            _ => 0,
        }
    }

    /// True if an `await` in a name at the top level of a module is the operator, as in TypeScript 5 and `bun run`.
    #[inline(always)]
    fn names_are_in_context_of_module(&self) -> bool {
        self.options.dialect.is_typescript_5() || self.options.compiles
    }

    /// Call after the computed name that starts at `open`, which was parsed outside that context. See
    /// `top_level_statement`.
    #[cold]
    #[inline(never)]
    fn computed_name_outside_await_context(&mut self, open: u32) {
        let name = self.lx.src.get(open as usize..self.pos() as usize);
        self.has_await_in_name |= bun_core::strings::contains(name.unwrap_or_default(), b"await");
    }

    /// Removes `e`, which is the last expression and which nothing refers to.
    fn drop_last_expr(&mut self, e: ExprId) {
        if e.idx() + 1 == self.f.exprs.len() {
            if let Some(Expr {
                kind: ExprKind::Number(n),
                ..
            }) = self.pop_expr()
                && n as usize + 1 == self.f.numbers.len()
            {
                self.f.numbers.pop();
            }
        }
    }

    /// `parseObjectLiteralElement`: pushes the property on the property stack, where the literal's properties start at
    /// `base`.
    fn object_literal_element(&mut self, base: usize) {
        let start = self.pos();
        let token = self.token();
        if token == T::DotDotDot {
            self.next();
            let value = self.assignment_expression();
            let pos = self.first_operand_pos(value);
            return self.push_property(Prop {
                kind: PropKind::Spread,
                key: PropKey::None,
                name_kind: NameKind::Identifier,
                value,
                pos,
                start,
                end: self.prev_end(),
                postfix_token: 0,
            });
        }
        let mut flags = Flags::empty();
        let mut kind = PropKind::Init;
        let first_modifier = self.s.modifiers.len();
        if token.is_modifier() || token == T::At {
            flags = self.modifiers(ModifiersOf::Declaration);
            let is_decorator = |it: &Modifier| matches!(it.kind, ModifierKind::Decorator(_));
            if self.s.modifiers[first_modifier..].iter().any(is_decorator)
                || self.is_flow() && !Flags::ASYNC.contains(flags)
            {
                self.reject(Rejection::Reported);
            }
        }
        if matches!(self.token(), T::Get | T::Set) {
            // `parseContextualModifier`
            let accessor = self.token();
            let mark = self.lx.mark();
            self.next();
            if self.can_follow_accessor_keyword() {
                kind = match accessor {
                    T::Get => PropKind::Getter,
                    _ => PropKind::Setter,
                };
            } else {
                self.lx.reset(mark);
            }
        }
        let is_generator = kind == PropKind::Init && self.eat(T::Asterisk);
        // Even for oxc, `{ await }` isn't a shorthand where `await` is a keyword.
        let mut is_identifier = self.is_identifier_in_context();
        // As in a computed name.
        if self.token() == T::Await && self.await_context_of_module() != 0 {
            (is_identifier, self.has_await_in_name) = (true, true);
        }
        // oxc treats it as a name until it knows that the file is a module.
        if self.token() == T::Await
            && self.has_context(ctx::TOP_LEVEL)
            && self.options.is_module_or_script
            && !self.is_module_so_far()
        {
            is_identifier = true;
        }
        let is_bigint = self.token() == T::BigInt;
        let name_end = self.lx.end;
        let (mut key, name_kind, pos) = self.property_name();
        if matches!(key, PropKey::Private(_)) {
            self.f.rare_syntax |= rare::ODD_PRIVATE_NAME;
        }
        // `getDeclarationName`: a private name outside a class doesn't declare anything. Neither does a bigint.
        if self.class_depth == 0 && matches!(key, PropKey::Private(_)) || is_bigint {
            key = PropKey::None;
        }
        // "Disallowing of optional property assignments and definite assignment assertion happens in
        // the grammar checker."
        let mut postfix_token = 0;
        if kind == PropKind::Init
            && matches!(self.token(), T::Question | T::Exclamation)
            && !self.is_ecmascript
            && !self.reports_like_oxc()
        {
            postfix_token = self.pos();
            self.next();
        }
        let is_function = kind != PropKind::Init
            || is_generator
            || matches!(self.token(), T::OpenParen | T::LessThan);
        let value = if is_function {
            let fn_kind = match kind {
                PropKind::Getter => FnKind::Getter,
                PropKind::Setter => FnKind::Setter,
                _ => {
                    kind = PropKind::Method;
                    FnKind::Method
                }
            };
            let mut fn_flags = match kind {
                PropKind::Method => flags & Flags::ASYNC,
                _ => Flags::empty(),
            };
            if is_generator {
                fn_flags |= Flags::GENERATOR;
            }
            let type_parameters = self.pos();
            let func = self.function_rest(
                fn_kind,
                fn_flags,
                key.name().unwrap_or(Atom::NONE),
                pos,
                start,
            );
            // The function expression starts at its parameters.
            let parameters = match self.recovers() {
                true => self.start_of_parameters(func),
                false => self.f[func].anchor,
            };
            let value = self.finish_expr(ExprKind::Fn(func), parameters);
            // In ESTree it starts at its type parameters: `{ a<T> /* comment */ () {} }`
            if type_parameters < parameters {
                self.unfinish_node(NodeData::Expr(value));
                self.finish_node(NodeData::Expr(value), type_parameters, self.prev_end());
            }
            value
        } else if is_identifier && self.token() != T::Colon {
            kind = PropKind::Shorthand;
            let PropKey::Name(name) = key else {
                return self.fail();
            };
            self.note_identifier(name, pos);
            let target = self.add_expr(ExprKind::Ident(name), pos, name_end);
            match self.token() {
                // `{ a = 1 }`, which only a destructuring assignment can have.
                T::Equals => {
                    self.next();
                    self.f.rare_syntax |= rare::DEFAULT_IN_OBJECT;
                    let value = self.assignment_expression_allowing_in();
                    let kind = ExprKind::Assign {
                        op: None,
                        target,
                        value,
                    };
                    self.finish_expr(kind, pos)
                }
                _ => target,
            }
        } else {
            // In a script `{ await }` is a shorthand.
            if self.recovers() && key == PropKey::Name(known::r#await) {
                self.note_await();
            }
            self.expect(T::Colon);
            self.assignment_expression_allowing_in()
        };
        let mut modifiers = Span::EMPTY;
        if self.s.modifiers.len() > first_modifier {
            modifiers = self.take_modifiers(first_modifier);
            let index = (self.s.props.len() - base) as u32;
            self.s.prop_modifiers.push((index, modifiers));
            let is_method = kind == PropKind::Method;
            if !(is_method && flags == Flags::ASYNC) && self.is_for_oxc() {
                oxc::object_member(&mut self.f, modifiers, is_method);
            }
        }
        let prop = Prop {
            kind,
            key,
            name_kind,
            value,
            pos,
            start,
            end: self.prev_end(),
            postfix_token,
        };
        if self.options.language.is_javascript() && is_function {
            self.check_js_object_method(&prop, modifiers);
        }
        self.push_property(prop);
    }

    #[inline(always)]
    fn push_property(&mut self, prop: Prop) {
        let prop = match self.reads_jsdoc() {
            true => self.property_jsdoc(prop),
            false => prop,
        };
        self.s.props.push(prop);
    }

    /// Returns the position of the `(` of the parameters of `func`, or of the token in its place.
    #[cold]
    #[inline(never)]
    fn start_of_parameters(&self, func: FnId) -> u32 {
        let anchor = self.f[func].anchor;
        match self.lx.src.get(anchor as usize) {
            Some(b'(') => anchor,
            // `createMissingList`: the anchor is before the end of the previous token.
            _ => bun_sema::check::spans::skip_trivia(self.lx.src, anchor as usize + 1) as u32,
        }
    }

    /// Returns the position of the first token of `e` that's neither a parenthesis nor part of `<T>`.
    pub(crate) fn first_operand_pos(&self, mut e: ExprId) -> u32 {
        loop {
            let Some(expr) = self.f.exprs.get(e.idx()) else {
                return 0;
            };
            e = match expr.kind {
                ExprKind::Binary { left, .. } => left,
                ExprKind::Assign { target, .. } => target,
                ExprKind::Cond { test, .. } => test,
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
                ExprKind::Call(call) | ExprKind::TaggedTemplate(call) => self.f[call].callee,
                ExprKind::Unary {
                    op: UnOp::PostInc | UnOp::PostDec,
                    operand,
                } => operand,
                ExprKind::As { expr, .. }
                | ExprKind::Satisfies { expr, .. }
                | ExprKind::Instantiation { expr, .. }
                | ExprKind::AsConst(expr)
                | ExprKind::NonNull(expr) => expr,
                _ => return expr.pos,
            };
        }
    }

    /// `canFollowGetOrSetKeyword`
    pub(crate) fn can_follow_accessor_keyword(&self) -> bool {
        match self.token() {
            T::OpenBracket | T::PrivateIdentifier => true,
            // acorn's `isClassElementNameStart`. Without recovery an accessor fails at them.
            T::OpenBrace | T::Asterisk | T::DotDotDot => !self.is_ecmascript && !self.recovers(),
            _ => self.is_literal_property_name(),
        }
    }
}
