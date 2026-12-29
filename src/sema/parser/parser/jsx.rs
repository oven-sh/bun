//! JSX.

use super::{ListKind, Parser, oxc, take_span};
use crate::Rejection;
use crate::token::T;
use bun_core::lexer::{
    char_and_size, end_of_run, is_type_script_identifier_part, is_white_space_single_line,
    peek_unicode_escape,
};
use bun_sema::atom::{Atom, known};
use bun_sema::hir::*;

/// Returns `start` to `end` as a diagnostic's range.
fn range(start: u32, end: u32) -> (u32, u32) {
    match start == end {
        true => (start, Diagnostic::NO_LENGTH),
        false => (start, end),
    }
}

/// Returns the text from `start` to `end`, or nothing if the end is before the start.
fn text_between(src: &[u8], (start, end): (u32, u32)) -> &[u8] {
    src.get(start as usize..end as usize).unwrap_or_default()
}

/// Where an element stands.
#[derive(Copy, Clone)]
enum JsxContext {
    Expression,
    Child {
        /// `Jsx::tag` of `openingTag`.
        parent_tag: ExprId,
    },
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    /// What `parseUpdateExpression` does at a `<`.
    pub(crate) fn jsx_element_or_fragment(&mut self) -> ExprId {
        if self.recovers() && !self.is_at_jsx_element() {
            return match self.lx.is_in_ecmascript_file() {
                // In ECMAScript a JSX element is a primary expression, and this isn't one.
                true => self.missing_expression(1109),
                false => self.update_expression_at_less_than(),
            };
        }
        self.jsx_elements(false)
    }

    /// `nextTokenIsIdentifierOrKeywordOrGreaterThan`, at a `<`.
    fn is_at_jsx_element(&mut self) -> bool {
        // Usually the name directly follows the `<`.
        let next = self.lx.src.get(self.lx.end as usize);
        if next.is_some_and(|&c| c.is_ascii_alphabetic() || c == b'>') {
            return true;
        }
        let token = self.peek();
        token == T::GreaterThan || token.is_identifier_or_keyword()
    }

    /// `parseUpdateExpression`, at a `<` that doesn't start an element.
    #[cold]
    #[inline(never)]
    fn update_expression_at_less_than(&mut self) -> ExprId {
        if self.is_too_deep() {
            return ExprId::NONE;
        }
        let start = self.pos();
        let operand = self.left_hand_side_expression();
        let op = match self.token() {
            T::PlusPlus if !self.newline_before() => UnOp::PostInc,
            T::MinusMinus if !self.newline_before() => UnOp::PostDec,
            _ => return operand,
        };
        self.next();
        self.finish_expr(ExprKind::Unary { op, operand }, start)
    }

    /// `parseJsxElementOrSelfClosingElementOrFragment` in an expression context.
    pub(crate) fn jsx_elements(&mut self, must_be_unary: bool) -> ExprId {
        let (element, _) = self.jsx_element(JsxContext::Expression);
        if self.token() == T::LessThan && !must_be_unary {
            return self.jsx_elements_without_parent(element);
        }
        element
    }

    /// The end of `parseJsxElementOrSelfClosingElementOrFragment`, at the `<` after `first`.
    #[cold]
    #[inline(never)]
    fn jsx_elements_without_parent(&mut self, first: ExprId) -> ExprId {
        if !self.recovers() {
            self.reject(Rejection::Unsupported);
            return first;
        }
        let base = self.s.ids.len();
        self.s.ids.push(first.0);
        while self.token() == T::LessThan {
            let (element, _) = self.jsx_element(JsxContext::Expression);
            self.s.ids.push(element.0);
        }
        let end = self.prev_end();
        let top = self.first_operand_pos(first);
        self.error(2657, range(top, end), &[]);
        // Each element becomes the left operand of a comma expression, with the rest as the right operand.
        let mut rest = ExprId::NONE;
        while self.s.ids.len() > base {
            let Some(left) = self.s.ids.pop().map(ExprId) else {
                break;
            };
            if rest.is_none() {
                rest = left;
                continue;
            }
            let kind = ExprKind::Binary {
                op: BinOp::Comma,
                left,
                right: rest,
            };
            let pos = self.first_operand_pos(left);
            rest = self.add_expr(kind, pos, end);
        }
        rest
    }

    /// Consumes the `>` that ends a tag. `tag` is the element's name, or `NONE` for a fragment. Returns the end of the
    /// tag.
    #[inline(always)]
    fn end_of_jsx_tag(&mut self, context: JsxContext, tag: ExprId) -> u32 {
        if self.token() != T::GreaterThan {
            return self.missing_end_of_jsx_tag(context, tag);
        }
        let end = self.lx.end;
        match context {
            JsxContext::Expression => self.next(),
            JsxContext::Child { .. } => self.lx.next_jsx_child(),
        }
        end
    }

    /// `parseExpectedWithDiagnostic(KindGreaterThanToken, ..)`, at another token.
    #[cold]
    #[inline(never)]
    fn missing_end_of_jsx_tag(&mut self, context: JsxContext, tag: ExprId) -> u32 {
        match tag.is_none() {
            true => self.error_at_token(17015, &[]),
            false => self.expected(T::GreaterThan),
        }
        let end = self.full_start();
        if let JsxContext::Child { .. } = context {
            self.rescan_jsx_child();
        }
        end
    }

    /// `ReScanJsxToken`, which `parseJsxChildren` calls before each child. The current token was scanned as an
    /// expression token.
    #[cold]
    #[inline(never)]
    fn rescan_jsx_child(&mut self) {
        if self.has_failed() {
            return;
        }
        let from = self.full_start();
        let before = self.token();
        // What was scanned as a comment is JSX text.
        let keep_len = self.lx.comments.partition_point(|it| it.pos < from);
        self.lx.comments.truncate(keep_len);
        self.lx.discard_literals_from(from);
        self.lx.end = from;
        self.lx.next_jsx_child();
        // The native parser's `parseJsxChildren` reads the scanner's token and leaves `p.token` as it was: a `<<` or a
        // `<=`.
        if self.token() == T::LessThan
            && before != T::LessThan
            && self.options.dialect == Default::default()
        {
            self.jsx_child_with_stale_token = self.pos();
        }
    }

    /// `parseJsxElementOrSelfClosingElementOrFragment`, at the `<`. The returned flag is true if the closing tag
    /// belongs to the parent.
    fn jsx_element(&mut self, context: JsxContext) -> (ExprId, bool) {
        if self.is_too_deep() {
            return (ExprId::NONE, false);
        }
        let start = self.pos();
        // `nodePos()`: there's nothing between children except text, which is a child itself.
        let full_start = match context {
            JsxContext::Expression => self.full_start(),
            JsxContext::Child { .. } => start,
        };
        match self.recovers()
            && matches!(context, JsxContext::Child { .. })
            && self.jsx_child_with_stale_token == start
        {
            // `parseExpected(KindLessThanToken)` fails, and `scanJsxIdentifier` finds the `<`, so type arguments start
            // there.
            true => {
                self.jsx_child_with_stale_token = u32::MAX;
                self.error_at_token(1005, &[b"<"]);
            }
            false => self.next(),
        }
        let mut jsx = Jsx {
            tag: ExprId::NONE,
            close_tag: ExprId::NONE,
            attrs: Span::EMPTY,
            children: IdList::EMPTY,
            type_args: IdList::EMPTY,
            opening_end: 0,
            close_pos: u32::MAX,
            end: 0,
        };
        let mut name = (0, 0);
        if self.token() != T::GreaterThan {
            name.0 = self.pos();
            jsx.tag = self.jsx_element_name();
            name.1 = self.prev_end();
            if self.has_type_arguments_in_expressions()
                && self.is_at_type_arguments_of_heritage_element()
            {
                jsx.type_args = self.type_arguments();
            }
            jsx.attrs = self.jsx_attributes();
            if self.token() != T::GreaterThan {
                // The scanner never merges a `>` with what follows it.
                if !self.eat(T::Slash) {
                    self.error_at_token(1005, &[b"/"]);
                }
                jsx.end = self.end_of_jsx_tag(context, jsx.tag);
                jsx.opening_end = jsx.end;
                let id = self.f.add_jsx(jsx);
                return (self.add_expr(ExprKind::Jsx(id), start, jsx.end), false);
            }
        }
        jsx.opening_end = self.lx.end;
        self.lx.next_jsx_child();
        // `parseJsxChildren`
        let base = self.s.ids.len();
        let lists = self.enter_list(ListKind::JsxChildren);
        loop {
            let child = match self.token() {
                T::JsxText => {
                    let text = ExprKind::JsxText(self.lx.atom);
                    let child = self.add_expr(text, self.lx.start, self.lx.end);
                    self.lx.next_jsx_child();
                    child
                }
                T::OpenBrace => self.jsx_expression_child(start),
                // For acorn and oxc, `<` and `/` are two tokens.
                T::LessThan
                    if (self.is_ecmascript || self.options.dialect.is_oxc())
                        && self.peek() == T::Slash =>
                {
                    break;
                }
                T::LessThan => {
                    let parent_tag = jsx.tag;
                    let (child, closes_this) = self.jsx_element(JsxContext::Child { parent_tag });
                    if closes_this {
                        self.leave_list(lists);
                        self.s.ids.push(child.0);
                        return self.jsx_element_closed_by_child(jsx, start, child, base, context);
                    }
                    child
                }
                T::LessThanSlash => break,
                _ => {
                    self.leave_list(lists);
                    return self.jsx_element_without_closing_tag(
                        jsx, base, start, full_start, name, context,
                    );
                }
            };
            self.s.ids.push(child.0);
        }
        self.leave_list(lists);
        jsx.children = self.take_ids(base);
        // `parseJsxClosingElement`, `parseJsxClosingFragment`
        jsx.close_pos = self.pos();
        if self.token() == T::LessThan {
            self.next();
        }
        self.next();
        if jsx.tag.is_some() {
            let closing = self.pos();
            jsx.close_tag = self.jsx_element_name();
            // `tagNamesAreEquivalent`
            let src = self.lx.src;
            let text_at = |range: (u32, u32)| src.get(range.0 as usize..range.1 as usize);
            if text_at(name) != text_at((closing, self.prev_end()))
                && !self.are_tag_names_equivalent(jsx.tag, jsx.close_tag)
            {
                return self.jsx_element_with_mismatched_closing_tag(jsx, start, name, context);
            }
        }
        jsx.end = self.end_of_jsx_tag(context, jsx.tag);
        let id = self.f.add_jsx(jsx);
        (self.add_expr(ExprKind::Jsx(id), start, jsx.end), false)
    }

    /// What `parseJsxElementOrSelfClosingElementOrFragment` does when the last child has the element's closing tag: the
    /// tag moves to the element, and `child` gets a missing closing tag.
    #[cold]
    #[inline(never)]
    fn jsx_element_closed_by_child(
        &mut self,
        mut jsx: Jsx,
        start: u32,
        child: ExprId,
        base: usize,
        context: JsxContext,
    ) -> (ExprId, bool) {
        jsx.children = self.take_ids(base);
        jsx.end = self.full_start();
        if let Some(ExprKind::Jsx(id)) = self.f.exprs.get(child.idx()).map(|it| it.kind)
            && let Some(&inner) = self.f.jsx.get(id.idx())
        {
            jsx.close_tag = inner.close_tag;
            jsx.close_pos = inner.close_pos;
            jsx.end = inner.end;
            // `lastChild.Children().End()`
            let end = inner.close_pos;
            let missing = self.add_expr(ExprKind::Missing, end, end);
            if let Some(inner) = self.f.jsx.get_mut(id.idx()) {
                inner.close_tag = missing;
                inner.end = end;
            }
            if let Some(child) = self.f.exprs.get_mut(child.idx()) {
                child.end = end;
            }
        }
        if let JsxContext::Child { .. } = context {
            self.rescan_jsx_child();
        }
        let id = self.f.add_jsx(jsx);
        (self.add_expr(ExprKind::Jsx(id), start, jsx.end), false)
    }

    /// `parseJsxChild` at a token that's neither a child nor `</`, plus everything that comes after the children. The
    /// element starts at `start`, its node at `full_start`, and its name is at `name`.
    #[cold]
    #[inline(never)]
    fn jsx_element_without_closing_tag(
        &mut self,
        mut jsx: Jsx,
        base: usize,
        start: u32,
        full_start: u32,
        name: (u32, u32),
        context: JsxContext,
    ) -> (ExprId, bool) {
        if !self.recovers() {
            self.fail();
            self.s.ids.truncate(base);
            return (ExprId::NONE, false);
        }
        let (name, name_pos) = self.opening_tag_name(jsx.tag, start, name);
        let tag_text = text_between(self.lx.src, name);
        if self.token() == T::Eof {
            match jsx.tag.is_some() {
                true => self.error(17008, range(name.0.min(name.1), name.1), &[tag_text]),
                false => self.error(17014, range(full_start, jsx.opening_end), &[]),
            }
        }
        jsx.children = self.take_ids(base);
        // `parseJsxClosingElement`, `parseJsxClosingFragment`: the name and the `>` are missing at the same position,
        // where a second error isn't reported.
        let at = self.pos();
        self.error_at_token(1005, &[b"</"]);
        // `ScanJsxToken`: `TokenFullStart()` is the start of the token, which isn't consumed.
        self.lx.full_start = at;
        jsx.close_pos = at;
        jsx.end = at;
        let mut closes_parent = false;
        if jsx.tag.is_some() {
            jsx.close_tag = self.add_expr(ExprKind::Missing, at, at);
            closes_parent = self.is_closing_tag_of_parent(jsx.close_tag, context)
                && !self.are_tag_names_equivalent(jsx.tag, jsx.close_tag);
            if closes_parent {
                self.error(17008, range(name_pos, name.1), &[tag_text]);
            }
        }
        let id = self.f.add_jsx(jsx);
        (self.add_expr(ExprKind::Jsx(id), start, at), closes_parent)
    }

    /// The end of `parseJsxClosingElement`, and what follows it, after a name that differs from the opening tag's name,
    /// which is at `name`.
    #[cold]
    #[inline(never)]
    fn jsx_element_with_mismatched_closing_tag(
        &mut self,
        mut jsx: Jsx,
        start: u32,
        name: (u32, u32),
        context: JsxContext,
    ) -> (ExprId, bool) {
        if !self.recovers() {
            self.reject(Rejection::Reported);
            return (ExprId::NONE, false);
        }
        let end_of_name = self.prev_end();
        match self.token() {
            T::GreaterThan => self.next(),
            _ => self.expected(T::GreaterThan),
        }
        jsx.end = self.full_start();
        let (name, name_pos) = self.opening_tag_name(jsx.tag, start, name);
        let tag_text = text_between(self.lx.src, name);
        let closes_parent = self.is_closing_tag_of_parent(jsx.close_tag, context);
        match closes_parent {
            true => self.error(17008, range(name_pos, name.1), &[tag_text]),
            false => {
                // `TagName().Loc` of the closing tag starts where the `</` ends.
                let closing_pos = match self.is_missing_tag_name(jsx.close_tag) {
                    true => end_of_name,
                    false => jsx.close_pos + 2,
                };
                self.error(17002, range(closing_pos, end_of_name), &[tag_text]);
            }
        }
        if !closes_parent && matches!(context, JsxContext::Child { .. }) {
            self.rescan_jsx_child();
        }
        let id = self.f.add_jsx(jsx);
        (
            self.add_expr(ExprKind::Jsx(id), start, jsx.end),
            closes_parent,
        )
    }

    fn is_closing_tag_of_parent(&self, close_tag: ExprId, context: JsxContext) -> bool {
        matches!(context, JsxContext::Child { parent_tag }
            if parent_tag.is_some() && self.are_tag_names_equivalent(close_tag, parent_tag))
    }

    /// True if the tag name `tag` is a missing identifier. It has no text, and `TagName().Loc` is where the token
    /// before it ends: a `#name` that `parseJsxIdentifierName` consumed, or else the `<` or the `</`.
    fn is_missing_tag_name(&self, tag: ExprId) -> bool {
        matches!(
            self.f.exprs.get(tag.idx()),
            Some(Expr {
                kind: ExprKind::Missing,
                ..
            })
        )
    }

    /// Returns the range of the text of `tag`, the name in the opening tag of the element at `start`, and
    /// `TagName().Loc.Pos()`. `name` is the range from the first token of the name to its end.
    fn opening_tag_name(&self, tag: ExprId, start: u32, name: (u32, u32)) -> ((u32, u32), u32) {
        match self.is_missing_tag_name(tag) {
            true => ((name.1, name.1), name.1),
            // The `<` ends there.
            false => (name, start + 1),
        }
    }

    /// `tagNamesAreEquivalent`, for names whose source text differs.
    #[cold]
    fn are_tag_names_equivalent(&self, mut a: ExprId, mut b: ExprId) -> bool {
        loop {
            let (Some(x), Some(y)) = (self.f.exprs.get(a.idx()), self.f.exprs.get(b.idx())) else {
                return false;
            };
            match (x.kind, y.kind) {
                (
                    ExprKind::Dot {
                        obj: left, name, ..
                    },
                    ExprKind::Dot {
                        obj: right,
                        name: other,
                        ..
                    },
                ) if name == other => (a, b) = (left, right),
                (ExprKind::Ident(name), ExprKind::Ident(other))
                | (ExprKind::String(name), ExprKind::String(other)) => return name == other,
                (ExprKind::This, ExprKind::This) | (ExprKind::Missing, ExprKind::Missing) => {
                    return true;
                }
                _ => return false,
            }
        }
    }

    /// True if a `#name` is a JSX name whose text includes the `#`, as before TypeScript 7.1, whose `ScanJsxIdentifier`
    /// took a private identifier for an identifier. The printer would drop it.
    #[inline(always)]
    fn reads_private_names_as_jsx_names(&self) -> bool {
        (self.options.dialect.is_typescript_5() || self.options.is_before_typescript_7_1)
            && !self.options.attach_comments
    }

    /// `scanJsxIdentifier`
    #[inline(always)]
    fn scan_jsx_identifier(&mut self) {
        if self.has_gaps_of_flow_parser() && !self.lx.text().first().is_some_and(u8::is_ascii) {
            self.fail();
        }
        if self.token().is_identifier_or_keyword()
            && (self.lx.has_escape
                || self.recovers() && self.lx.src.get(self.lx.end as usize) == Some(&b'-'))
            && (self.token() != T::PrivateIdentifier || self.reads_private_names_as_jsx_names())
        {
            self.unusual_jsx_identifier();
        }
        self.lx.scan_jsx_identifier();
    }

    /// `ScanJsxIdentifier` for a name that `Lexer::scan_jsx_identifier` doesn't handle, plus the error of
    /// `parseIdentifierNameErrorOnUnicodeEscapeSequence`.
    #[cold]
    #[inline(never)]
    fn unusual_jsx_identifier(&mut self) {
        // For oxc the name is the source text as is: `<X\u0065 />` doesn't refer to `Xe`. It rejects an escape in a
        // keyword.
        let is_escaped_keyword = self.lx.has_escape && self.token() != T::Identifier;
        let keeps_source_text = self.options.dialect.is_oxc() && !is_escaped_keyword;
        if !self.recovers() && !(keeps_source_text && self.lx.has_escape) {
            return self.report();
        }
        let src = self.lx.src;
        let from = self.lx.end as usize;
        let rest = src.get(from..).unwrap_or_default();
        let is_plain = |c: &&u8| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$' | b'-');
        let plain = rest.iter().take_while(is_plain).count();
        if !self.lx.has_escape
            && self.token() != T::PrivateIdentifier
            && !matches!(rest.get(plain), Some(b'\\' | 0x80..))
        {
            return;
        }
        let mut text = self.lx.text_of(self.lx.atom).to_vec();
        let mut end = from;
        // Once oxc's lexer is past a `-`, an escape ends the name.
        let mut is_past_dash = false;
        loop {
            let (c, len) = match src.get(end) {
                Some(b'-') => {
                    is_past_dash = true;
                    (i32::from(b'-'), 1)
                }
                Some(b'\\') if keeps_source_text && is_past_dash => break,
                Some(b'\\') => match peek_unicode_escape(src, end) {
                    Some(escaped) if is_type_script_identifier_part(escaped.0) => {
                        self.lx.has_escape = true;
                        escaped
                    }
                    _ => break,
                },
                Some(_) => match char_and_size(src, end) {
                    decoded if is_type_script_identifier_part(decoded.0) => decoded,
                    _ => break,
                },
                None => break,
            };
            let Some(c) = u32::try_from(c).ok().and_then(char::from_u32) else {
                break;
            };
            text.extend_from_slice(c.encode_utf8(&mut [0; 4]).as_bytes());
            end += len;
        }
        if keeps_source_text {
            let source_range = (self.lx.start as usize)..end;
            text = src.get(source_range).unwrap_or_default().to_vec();
        }
        if end > from || keeps_source_text {
            self.lx.atom = self.atom(&text);
            self.lx.end = end as u32;
        }
        self.lx.token = T::Identifier;
        if self.lx.has_escape && !keeps_source_text {
            self.error_at_token(17021, &[]);
        }
    }

    /// `parseJsxIdentifierName`, at a token that `scan_jsx_identifier` didn't turn into an identifier. A `#name` is
    /// consumed, and the missing identifier follows it.
    #[cold]
    #[inline(never)]
    fn jsx_identifier_at_non_identifier(&mut self) -> Atom {
        if !self.recovers() {
            self.fail();
            return Atom::NONE;
        }
        if self.token() != T::PrivateIdentifier {
            return self.missing_identifier(0, 0).0;
        }
        if self.reads_private_names_as_jsx_names() {
            // `ScanJsxIdentifier` turned it into an identifier whose text includes the `#`.
            self.unusual_jsx_identifier();
            let name = self.lx.atom;
            self.next();
            return name;
        }
        self.error_at_token(1003, &[]);
        self.next();
        known::empty
    }

    /// `parseJsxTagName`, `parseJsxAttributeName`. Returns the name's text, which may include a namespace, its start,
    /// and true if it's anything but a plain identifier.
    #[inline(never)]
    fn jsx_name(&mut self) -> (Atom, u32, bool) {
        let name = self.jsx_name_without_comments();
        // The two names of `a:b` are finished separately, so that a comment next to the `:` is between two names
        // instead of inside one.
        if !self.has_finished_name_that_ends_at(self.prev_end()) {
            self.finish_name(name.1, self.prev_end());
        }
        name
    }

    #[inline(always)]
    fn jsx_name_without_comments(&mut self) -> (Atom, u32, bool) {
        let end = self.lx.end;
        self.scan_jsx_identifier();
        if self.token() != T::Identifier {
            return self.jsx_name_at_non_identifier();
        }
        let (name, start) = (self.lx.atom, self.pos());
        // If so, it's a JavaScript name, which has neither a `-` nor a `:`.
        let is_as_scanned = self.lx.end == end;
        self.next();
        if is_as_scanned && self.token() != T::Colon {
            debug_assert!(bun_core::strings::index_of_any(self.lx.text_of(name), b"-:").is_none());
            return (name, start, false);
        }
        self.rest_of_jsx_name(name, start)
    }

    /// `jsx_name`, at a token that isn't an identifier. A missing name is empty and doesn't count as an identifier.
    #[cold]
    #[inline(never)]
    fn jsx_name_at_non_identifier(&mut self) -> (Atom, u32, bool) {
        let start = self.pos();
        let name = self.jsx_identifier_at_non_identifier();
        if name.is_none() {
            return (name, start, false);
        }
        let (name, start, is_special) = self.rest_of_jsx_name(name, start);
        (name, start, is_special || name == known::empty)
    }

    /// `jsx_name`, after the first identifier, which is `name` and starts at `start`.
    #[inline(always)]
    fn rest_of_jsx_name(&mut self, mut name: Atom, start: u32) -> (Atom, u32, bool) {
        if self.token() == T::Colon {
            self.finish_name(start, self.prev_end());
            self.next();
            self.scan_jsx_identifier();
            if self.token() != T::Identifier {
                return self.jsx_name_without_local_name(name, start);
            }
            name = self.jsx_namespaced_name(name, self.lx.atom);
            let local_start = self.pos();
            self.next();
            self.finish_name(local_start, self.prev_end());
        }
        let is_plain = bun_core::strings::index_of_any(self.lx.text_of(name), b"-:").is_none();
        (name, start, !is_plain)
    }

    /// Returns the text of a `JsxNamespacedName`, without any whitespace around the colon.
    fn jsx_namespaced_name(&mut self, namespace: Atom, local: Atom) -> Atom {
        let text = [self.lx.text_of(namespace), b":", self.lx.text_of(local)].concat();
        self.atom(&text)
    }

    /// `rest_of_jsx_name`, where no identifier follows the colon after `namespace`.
    #[cold]
    #[inline(never)]
    fn jsx_name_without_local_name(&mut self, namespace: Atom, start: u32) -> (Atom, u32, bool) {
        let local = self.jsx_identifier_at_non_identifier();
        if local.is_none() {
            return (local, start, false);
        }
        (self.jsx_namespaced_name(namespace, local), start, true)
    }

    /// `parseJsxElementName`
    fn jsx_element_name(&mut self) -> ExprId {
        let (name, start, is_special) = self.jsx_name();
        let mut expression = match is_special {
            // `createMissingIdentifier`, which follows the `#name` if `parseJsxIdentifierName` consumed one.
            true if name == known::empty => {
                self.add_expr(ExprKind::Missing, self.pos(), self.full_start())
            }
            // oxc and Prettier's parsers accept `a-b.c`.
            true if self.token() == T::Dot
                && (self.options.dialect.is_oxc() || self.options.attach_comments)
                && !bun_core::strings::contains_char(self.lx.text_of(name), b':') =>
            {
                self.finish_expr(ExprKind::Ident(name), start)
            }
            true => return self.finish_expr(ExprKind::String(name), start),
            false if name == known::this => self.finish_expr(ExprKind::This, start),
            false => self.finish_expr(ExprKind::Ident(name), start),
        };
        if self.token() == T::Dot {
            self.note_identifier(name, start);
        }
        while self.eat(T::Dot) {
            let (name, name_pos) = match self.recovers() {
                true => self.jsx_member_name(),
                false => {
                    if self.lx.has_escape && !self.options.dialect.is_oxc() {
                        self.report();
                    }
                    self.identifier_name()
                }
            };
            expression = self.finish_dot((expression, Chain::No), (name, name_pos), start);
        }
        expression
    }

    /// `parseRightSideOfDot(true, false, false)`
    #[cold]
    #[inline(never)]
    fn jsx_member_name(&mut self) -> (Atom, u32) {
        let token = self.token();
        let belongs_to_next_statement = token.is_identifier_or_keyword()
            && self.newline_before()
            && self.look_ahead(|p| {
                p.next();
                p.token().is_identifier_or_keyword() && !p.newline_before()
            });
        if token == T::PrivateIdentifier && !belongs_to_next_statement {
            self.next();
        }
        if token == T::PrivateIdentifier || belongs_to_next_statement {
            let at = self.full_start();
            self.error(1003, (at, Diagnostic::NO_LENGTH), &[]);
            return (known::empty, at);
        }
        if !token.is_identifier_or_keyword() {
            let at = self.full_start();
            return (self.missing_identifier(0, 0).0, at);
        }
        if self.lx.has_escape && !self.options.dialect.is_oxc() {
            self.error_at_token(17021, &[]);
        }
        if self.is_followed_by(b"-") && self.is_for_oxc() {
            self.scan_jsx_identifier();
            let at = (self.lx.start, self.lx.end);
            oxc::hyphen_in_jsx_member_name(&mut self.f.diagnostics, at);
        }
        let name = (self.lx.atom, self.pos());
        self.next();
        name
    }

    /// `parseJsxAttributes`
    fn jsx_attributes(&mut self) -> Span<PropId> {
        let base = self.s.props.len();
        let lists = self.enter_list(ListKind::JsxAttributes);
        loop {
            if self.token() == T::OpenBrace {
                // `parseJsxSpreadAttribute`
                let start = self.pos();
                self.next();
                self.expect(T::DotDotDot);
                let value = self.jsx_expression();
                self.expect(T::CloseBrace);
                let pos = self.first_operand_pos(value);
                self.s.props.push(Prop {
                    kind: PropKind::Spread,
                    key: PropKey::None,
                    name_kind: NameKind::Jsx,
                    value,
                    pos,
                    start,
                    end: self.prev_end(),
                    postfix_token: 0,
                });
                continue;
            }
            if !self.token().is_identifier_or_keyword() || self.token() == T::PrivateIdentifier {
                if !self.recovers()
                    || matches!(self.token(), T::GreaterThan | T::Slash)
                    || !self.is_at_element(ListKind::JsxAttributes)
                {
                    break;
                }
                if self.token() == T::OpenBrace {
                    continue;
                }
            }
            // `parseJsxAttribute`
            let (name, start, _) = self.jsx_name();
            // A name that is a missing identifier is where the `#name` before it ends.
            let pos = match name == known::empty {
                true => self.prev_end(),
                false => start,
            };
            let mut value = ExprId::NONE;
            let mut braces = None;
            if self.token() == T::Equals {
                // `parseJsxAttributeValue`
                self.lx.scan_jsx_attribute_value();
                match self.token() {
                    T::String => {
                        let decoded = self.lx.jsx_attribute_text();
                        let text = ExprKind::String(self.lx.atom);
                        value = self.add_expr(text, self.lx.start, self.lx.end);
                        if decoded != self.lx.atom {
                            self.f.jsx_attribute_texts.push((value, decoded));
                        }
                        self.next();
                    }
                    T::OpenBrace => {
                        let open = self.pos();
                        braces = Some(open);
                        self.next();
                        value = match self.token() {
                            T::CloseBrace => self.empty_jsx_attribute_value(open),
                            _ => self.jsx_expression(),
                        };
                        self.expect(T::CloseBrace);
                    }
                    T::LessThan if self.has_gaps_of_flow_parser() => self.fail(),
                    T::LessThan if self.recovers() => value = self.jsx_element_after_equals(),
                    T::LessThan => (value, _) = self.jsx_element(JsxContext::Expression),
                    _ => self.missing_jsx_attribute_value(),
                }
            }
            let end = self.prev_end();
            if let Some(open) = braces {
                self.finish_jsx_expression_container(value, open, end);
                self.f.jsx_expressions.push((value, open, end));
            }
            self.s.props.push(Prop {
                kind: PropKind::Init,
                key: PropKey::Name(name),
                name_kind: NameKind::Jsx,
                value,
                pos,
                start,
                end,
                postfix_token: 0,
            });
        }
        self.leave_list(lists);
        take_span!(self, props, base)
    }

    /// `ScanJsxAttributeValue` skips the whitespace after the `=` and leaves anything but a string to `Scan`, so
    /// `TokenFullStart()` is after that whitespace.
    fn skip_whitespace_after_equals(&mut self) {
        let is_whitespace =
            |c| is_white_space_single_line(c) || matches!(c, 0x0A | 0x0D | 0x2028 | 0x2029);
        let from = self.lx.full_start as usize;
        self.lx.full_start = end_of_run(self.lx.src, from, is_whitespace) as u32;
    }

    /// `parseJsxAttributeValue`, at the `<` of an element.
    #[cold]
    #[inline(never)]
    fn jsx_element_after_equals(&mut self) -> ExprId {
        self.skip_whitespace_after_equals();
        self.jsx_elements(true)
    }

    /// `parseJsxAttributeValue`, at a token that can't start a value.
    #[cold]
    #[inline(never)]
    fn missing_jsx_attribute_value(&mut self) {
        if !self.recovers() {
            return self.fail();
        }
        self.error_at_token(1145, &[]);
        self.skip_whitespace_after_equals();
    }

    /// `parseJsxExpression` for `name={}`, which the checker reports. The missing expression is positioned at the
    /// opening brace.
    #[cold]
    #[inline(never)]
    fn empty_jsx_attribute_value(&mut self, open: u32) -> ExprId {
        if !self.recovers() {
            self.reject(Rejection::Reported);
            return ExprId::NONE;
        }
        if self.is_for_oxc() {
            let braces = (open, self.lx.end);
            oxc::empty_jsx_attribute_value(&mut self.f.diagnostics, braces);
        }
        self.add_expr(ExprKind::Missing, open, open)
    }

    /// Call at the `}` of `{expression}`, which starts at `open` and ends at `end`.
    #[inline(always)]
    fn finish_jsx_expression_container(&mut self, expression: ExprId, open: u32, end: u32) {
        if GENERAL && open <= self.lx.max_relevant_node_start {
            self.finish_jsx_expression_container_near_comment(expression, open, end);
        }
    }

    #[cold]
    #[inline(never)]
    fn finish_jsx_expression_container_near_comment(
        &mut self,
        expression: ExprId,
        open: u32,
        end: u32,
    ) {
        let node = NodeData::Expr(expression);
        match self.f.exprs.get(expression.idx()).map(|e| e.kind) {
            // `{/* comment */}`: ESTree's `JSXEmptyExpression` spans everything between the braces. Here it's a
            // zero-width missing expression, so a comment wouldn't be inside it.
            Some(ExprKind::Missing) => self.finish_node(node, open + 1, end.saturating_sub(1)),
            // `{...a /* comment */}`: ESTree's `JSXSpreadChild` includes the braces.
            Some(ExprKind::Spread(_)) => {
                self.unfinish_node(node);
                self.finish_node(node, open, end);
            }
            _ => {}
        }
    }

    /// Parses the expression between braces. `parseJsxExpression` stays in the element's context.
    fn jsx_expression(&mut self) -> ExprId {
        match self.lx.is_in_ecmascript_file() || self.has_proposals() {
            true => self.expression_allowing_in(),
            false => self.expression(),
        }
    }

    /// `parseJsxExpression` among the children of the element that starts at `element`.
    fn jsx_expression_child(&mut self, element: u32) -> ExprId {
        let open = self.pos();
        self.next();
        let expression = if self.token() == T::CloseBrace {
            // The missing expression is positioned at the opening brace.
            self.add_expr(ExprKind::Missing, open, open)
        } else if self.eat(T::DotDotDot) {
            let operand = self.jsx_expression();
            self.finish_expr(ExprKind::Spread(operand), element)
        } else {
            self.jsx_expression()
        };
        if self.token() != T::CloseBrace {
            self.unclosed_jsx_expression_child(expression, open);
            return expression;
        }
        self.finish_jsx_expression_container(expression, open, self.lx.end);
        self.f.jsx_expressions.push((expression, open, self.lx.end));
        self.lx.next_jsx_child();
        expression
    }

    /// `parseExpectedWithoutAdvancing(KindCloseBraceToken)` after `expression` and the `{` at
    /// `open`, at another token.
    #[cold]
    #[inline(never)]
    fn unclosed_jsx_expression_child(&mut self, expression: ExprId, open: u32) {
        self.expected(T::CloseBrace);
        if self.recovers() {
            let end = self.full_start();
            self.f.jsx_expressions.push((expression, open, end));
            self.rescan_jsx_child();
        }
    }
}
