//! Error recovery that matches TypeScript's parser: `parseErrorAt`, `parseList`,
//! `parseDelimitedList`, `abortParsingListOrMoveToNextToken`, `isInSomeParsingContext`,
//! `parsingContextErrors`, `isListElement`, `isListTerminator`.
//!
//! Only with `Options::recovers`. Without it the first error ends the file, or the current
//! speculative parse, so a text without errors only pays for one flag test per list.

use super::{Checkpoint, FirstParseStage, Parser, ReparsePlace, ctx};
use crate::Rejection;
use crate::token::T;
use bun_sema::atom::{Atom, known};
use bun_sema::hir::*;

/// `GetViableKeywordSuggestions`: TypeScript's keywords longer than two letters.
const KEYWORD_SUGGESTIONS: &[&[u8]] = &[
    b"abstract",
    b"accessor",
    b"any",
    b"asserts",
    b"assert",
    b"bigint",
    b"boolean",
    b"break",
    b"case",
    b"catch",
    b"class",
    b"continue",
    b"const",
    b"constructor",
    b"debugger",
    b"declare",
    b"default",
    b"defer",
    b"delete",
    b"else",
    b"enum",
    b"export",
    b"extends",
    b"false",
    b"finally",
    b"for",
    b"from",
    b"function",
    b"get",
    b"implements",
    b"import",
    b"infer",
    b"instanceof",
    b"interface",
    b"intrinsic",
    b"keyof",
    b"let",
    b"module",
    b"namespace",
    b"never",
    b"new",
    b"null",
    b"number",
    b"object",
    b"package",
    b"private",
    b"protected",
    b"public",
    b"override",
    b"out",
    b"readonly",
    b"require",
    b"global",
    b"return",
    b"satisfies",
    b"set",
    b"source",
    b"static",
    b"string",
    b"super",
    b"switch",
    b"symbol",
    b"this",
    b"throw",
    b"true",
    b"try",
    b"type",
    b"typeof",
    b"undefined",
    b"unique",
    b"unknown",
    b"using",
    b"var",
    b"void",
    b"while",
    b"with",
    b"yield",
    b"async",
    b"await",
];

/// `parseErrorForMissingSemicolonAfter`'s suggestion for `word` (`GetSpellingSuggestionForStrings`,
/// `getSpaceSuggestion`).
#[cold]
#[inline(never)]
pub fn keyword_suggestion(word: &[u8]) -> Option<Vec<u8>> {
    let keywords = KEYWORD_SUGGESTIONS.iter().copied();
    match bun_sema::check::get_spelling_suggestion(word, keywords, |c| c, |a, b| a.cmp(b)) {
        Some(keyword) => Some(keyword.to_vec()),
        None => KEYWORD_SUGGESTIONS
            .iter()
            .find(|keyword| word.len() > keyword.len() + 2 && word.starts_with(keyword))
            .map(|keyword| [keyword, &b" "[..], &word[keyword.len()..]].concat()),
    }
}

/// `ParsingContext`
#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum ListKind {
    SourceElements,
    BlockStatements,
    SwitchClauses,
    SwitchClauseStatements,
    TypeMembers,
    ClassMembers,
    EnumMembers,
    HeritageClauseElement,
    VariableDeclarations,
    ObjectBindingElements,
    ArrayBindingElements,
    ArgumentExpressions,
    ObjectLiteralMembers,
    ArrayLiteralMembers,
    Parameters,
    TypeParameters,
    TypeArguments,
    TupleElementTypes,
    HeritageClauses,
    ImportOrExportSpecifiers,
    ImportAttributes,
    JsxAttributes,
    JsxChildren,
}

const ALL_LISTS: [ListKind; 23] = [
    ListKind::SourceElements,
    ListKind::BlockStatements,
    ListKind::SwitchClauses,
    ListKind::SwitchClauseStatements,
    ListKind::TypeMembers,
    ListKind::ClassMembers,
    ListKind::EnumMembers,
    ListKind::HeritageClauseElement,
    ListKind::VariableDeclarations,
    ListKind::ObjectBindingElements,
    ListKind::ArrayBindingElements,
    ListKind::ArgumentExpressions,
    ListKind::ObjectLiteralMembers,
    ListKind::ArrayLiteralMembers,
    ListKind::Parameters,
    ListKind::TypeParameters,
    ListKind::TypeArguments,
    ListKind::TupleElementTypes,
    ListKind::HeritageClauses,
    ListKind::ImportOrExportSpecifiers,
    ListKind::ImportAttributes,
    ListKind::JsxAttributes,
    ListKind::JsxChildren,
];

/// How a list's loop treats the token it sees before an element.
#[derive(Copy, Clone, PartialEq, Eq)]
enum ListStep {
    /// It starts an element.
    Element,
    /// It was reported and skipped. Look at the next token.
    Skipped,
    /// The list ends before it.
    Over,
}

/// oxc's name for `token`, whose source text is `text`, as in "Expected `,` but found `Identifier`".
#[inline(never)]
pub(super) fn oxc_token_name(token: T, text: &[u8]) -> Vec<u8> {
    let has_any = |of: &[u8]| bun_core::strings::index_of_any(text, of).is_some();
    let number: &[u8] = match text {
        [b'0', b'x' | b'X', ..] => b"hex",
        [b'0', b'b' | b'B', ..] => b"binary",
        [b'0', b'o' | b'O', ..] => b"octal",
        [b'0', _, ..] if token == T::Number && !has_any(b"89.eE") => b"octal",
        _ if has_any(b".eE") => b"float",
        _ => b"decimal",
    };
    match token {
        T::Eof => b"EOF".to_vec(),
        T::String => b"string".to_vec(),
        T::Number => number.to_vec(),
        T::BigInt => [number, b" bigint"].concat(),
        T::NoSubstitutionTemplate => b"${}".to_vec(),
        T::TemplateHead => b"${".to_vec(),
        T::PrivateIdentifier => b"#identifier".to_vec(),
        // Only oxc's lexer treats these as keywords.
        T::Identifier if matches!(text, b"target" | b"meta" | b"source") => text.to_vec(),
        T::Identifier => b"Identifier".to_vec(),
        // oxc's lexer splits tokens that start with `>`.
        _ if text.starts_with(b">") => b">".to_vec(),
        _ => text.to_vec(),
    }
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    /// `parseErrorAtRange`. Without recovery: `fail`.
    #[cold]
    #[inline(never)]
    #[track_caller]
    pub(crate) fn error(&mut self, code: u32, at: (u32, u32), args: &[&[u8]]) {
        if !self.recovers() {
            return self.fail();
        }
        // A loop that doesn't handle recovery yet can get stuck on one token forever. The limit is
        // high because unclosed nesting reports one error per level at the same token.
        match self.errors_at.0 == self.lx.start {
            true => self.errors_at.1 += 1,
            false => self.errors_at = (self.lx.start, 0),
        }
        if self.errors_at.1 > 1 << 17 {
            return self.reject(Rejection::Unsupported);
        }
        self.take_scanner_errors();
        self.add_error(Diagnostic::new(DiagnosticKind::Parse, at, code, args));
    }

    /// The tail of `parseErrorAtRange`.
    fn add_error(&mut self, error: Diagnostic) {
        // "Don't report another error if it would just be at the same location as the last error"
        let is_parse_error = |it: &&Diagnostic| it.kind == DiagnosticKind::Parse;
        let last = self.f.diagnostics.iter().rfind(is_parse_error);
        if last.is_none_or(|last| last.start != error.start) {
            self.f.diagnostics.push(error);
        }
    }

    /// `parseToplevelStatement`. `parsePropertyName` restores `statementHasAwaitIdentifier`, so an `await` in a
    /// property name stays a name and doesn't trigger a reparse. `parseBindingIdentifier` restores it too, which
    /// matters for the first parameter of `(await) => {}`. Any other `await` identifier makes `reparseTopLevelAwait`
    /// reparse the whole statement in the await context.
    #[cold]
    #[inline(never)]
    pub(crate) fn top_level_statement(&mut self) -> StmtId {
        match self.first_parse.stage {
            FirstParseStage::Off => {}
            FirstParseStage::Recorded => return self.statement_of_first_parse(),
            FirstParseStage::Reparsed(_) => return self.statement_beside_first_parse(),
        }
        (self.has_await_in_name, self.has_await_identifier) = (false, false);
        let before = self.checkpoint();
        let had_plain_await = self.has_plain_top_level_await;
        let reparsed_rest = self.reparses_rest_of_file;
        self.used_list_of_file = false;
        self.not_arrows.clear();
        // A script isn't reparsed: `file_of` parses it without the await context.
        self.is_reparse_possible = self.has_context(ctx::AWAIT) && !self.options.dialect.is_oxc();
        let statement = self.statement();
        if self.has_await_identifier
            && self.options.is_module_or_script
            && !had_plain_await
            && !reparsed_rest
            && !self.f.has_module_syntax
            && let Some(statement) = self.first_reading_of_oxc(&before, statement)
        {
            return statement;
        }
        let is_different_in_reparse =
            self.has_await_in_name || self.used_list_of_file && self.is_reparse_possible;
        if !(is_different_in_reparse && self.has_await_identifier) || self.has_failed() {
            return statement;
        }
        self.rollback(&before);
        self.is_in_reparse = self.is_reparse_possible;
        self.recovery_hit_await = false;
        self.names_are_in_await_context = self.has_await_in_name;
        let statement = self.statement();
        (self.is_in_reparse, self.names_are_in_await_context) = (false, false);
        self.has_top_level_await |= self.is_reparse_possible;
        statement
    }

    /// `parseToplevelStatement`
    fn statement_of_first_parse(&mut self) -> StmtId {
        (self.has_await_identifier, self.names_are_in_await_context) = (false, true);
        let start = self.full_start();
        let statement = self.statement();
        let index = self.first_parse.statements.len();
        self.first_parse.statements.push((start, self.prev_end()));
        if self.has_await_identifier {
            match self.first_parse.spans.last_mut() {
                Some(span) if span.1 == index => span.1 = index + 1,
                _ => self.first_parse.spans.push((index, index + 1)),
            }
        }
        statement
    }

    /// What `parse` reads doesn't change `statementHasAwaitIdentifier`.
    #[inline(always)]
    pub(crate) fn outside_await_names<R>(&mut self, parse: impl FnOnce(&mut Self) -> R) -> R {
        let saved = self.has_await_identifier;
        let parsed = parse(self);
        if !self.first_parse_is_off() {
            self.has_await_identifier = saved;
        }
        parsed
    }

    /// Moves to the next statement of the first parse or of `reparseTopLevelAwait`. Returns false at the end.
    fn move_beside_first_parse(&mut self) -> bool {
        if self.first_parse.is_in_span() {
            return self.token() != T::Eof;
        }
        let first = &self.first_parse;
        let Some(&(start, _)) = first.statements.get(first.after) else {
            self.skip_to(self.f.source_len);
            return false;
        };
        let span = first.spans.get(first.next);
        if let Some(&(_, after)) = span.filter(|it| it.0 == first.after) {
            self.enter_span(start, after);
        } else if start != self.full_start() {
            self.skip_to(start);
            self.f.after_skipped.push(self.pos());
        }
        true
    }

    /// The span starts at `start`, and `after` is the index of the statement behind it.
    fn enter_span(&mut self, start: u32, after: usize) {
        let first = &self.first_parse;
        let copied = first.errors_from(first.statements.get(first.copied).map(|it| it.0));
        let copied = copied.iter().take_while(|it| it.start < start);
        self.f.diagnostics.extend(copied.cloned());
        self.skip_to(start);
        self.first_parse.after = after;
        self.first_parse.stage = FirstParseStage::Reparsed(ReparsePlace::InSpan);
    }

    /// Moves to the token whose full start is `pos`. The first parse skipped the tokens up to it, but not the directives
    /// in the comments between them.
    fn skip_to(&mut self, pos: u32) {
        while self.full_start() < pos && self.token() != T::Eof {
            self.next();
        }
        self.lx.take_errors();
        self.lx.seek(pos);
    }

    fn leave_span(&mut self) {
        let first = &mut self.first_parse;
        first.stage = FirstParseStage::Reparsed(ReparsePlace::BetweenSpans);
        first.next += 1;
        first.copied = first.after;
        self.take_scanner_errors();
    }

    /// A statement of the first parse, or one of `reparseTopLevelAwait`
    fn statement_beside_first_parse(&mut self) -> StmtId {
        (self.is_reparse_possible, self.names_are_in_await_context) = (false, true);
        if !self.first_parse.is_in_span() {
            let errors = self.f.diagnostics.len();
            let saved = self.enter_context(0, ctx::AWAIT);
            let statement = self.statement();
            self.context = saved;
            self.take_scanner_errors();
            let others = self
                .f
                .diagnostics
                .split_off(errors.min(self.f.diagnostics.len()));
            let is_other = |it: &Diagnostic| it.kind != DiagnosticKind::Parse;
            self.f
                .diagnostics
                .extend(others.into_iter().filter(is_other));
            self.first_parse.after += 1;
            return statement;
        }
        self.reparsed_statement()
    }

    fn reparsed_statement(&mut self) -> StmtId {
        let start = self.full_start();
        (self.is_in_reparse, self.recovery_hit_await) = (true, false);
        let statement = self.statement();
        (self.is_in_reparse, self.reparses_rest_of_file) = (false, false);
        self.has_top_level_await = true;
        let end = self.prev_end();
        if end == start {
            self.next();
        }
        let first = &mut self.first_parse;
        if first.after < first.statements.len() {
            let last = first.statements.get(first.after - 1).map_or(0, |it| it.1);
            if end == last {
                self.leave_span();
            } else if end > last {
                // This read a part of the next statement.
                first.next += 1;
                let next = first.spans.get(first.next);
                first.after = next.map_or(first.statements.len(), |it| it.1);
            }
        }
        statement
    }

    /// The reparse of a span that read all the rest doesn't end `reparseTopLevelAwait`: spans that it read a part of
    /// are reparsed again. Their statements are in the tree already.
    fn reparse_spans_behind_end(&mut self) {
        if !self.first_parse.is_in_span() {
            return;
        }
        self.leave_span();
        while let Some(&(index, after)) = self.first_parse.spans.get(self.first_parse.next) {
            let Some(&(start, _)) = self.first_parse.statements.get(index) else {
                break;
            };
            let before = self.checkpoint();
            self.enter_span(start, after);
            while self.first_parse.is_in_span() && self.token() != T::Eof && !self.has_failed() {
                self.reparsed_statement();
            }
            if self.first_parse.is_in_span() {
                self.leave_span();
            }
            self.s.truncate(&before.stacks);
            self.discard_nodes(&before);
        }
        self.lx.seek(self.f.source_len);
    }

    /// `SortAndDeduplicateDiagnostics`, after the sort: an error of the first parse can also be one of the reparse.
    #[cold]
    #[inline(never)]
    pub(crate) fn drop_errors_of_both_parses(&mut self) {
        let errors = std::mem::take(&mut self.f.diagnostics);
        for error in errors {
            let at = (error.start, error.code);
            let beside =
                (self.f.diagnostics.iter().rev()).take_while(|it| (it.start, it.code) == at);
            let is_same = |it: &Diagnostic| {
                (it.kind, it.end, &it.args) == (error.kind, error.end, &error.args)
            };
            if !beside.into_iter().any(is_same) {
                self.f.diagnostics.push(error);
            }
        }
    }

    /// Call after the last statement.
    #[cold]
    #[inline(never)]
    pub(crate) fn end_parse_of_file(&mut self) {
        match self.first_parse.stage {
            FirstParseStage::Off => {}
            FirstParseStage::Recorded => {
                self.take_scanner_errors();
                let is_parse_error = |it: &&Diagnostic| it.kind == DiagnosticKind::Parse;
                let errors = self.f.diagnostics.iter().filter(is_parse_error);
                self.first_parse.errors = errors.cloned().collect();
                let starts = self.first_parse.errors.iter().map(|it| it.start);
                let largest = starts.scan(0, |largest, it| {
                    *largest = it.max(*largest);
                    Some(*largest)
                });
                self.first_parse.largest_starts = largest.collect();
            }
            FirstParseStage::Reparsed(_) => {
                self.take_scanner_errors();
                self.reparse_spans_behind_end();
                let first = &self.first_parse;
                let rest = first.copied;
                let copied = match first.spans.is_empty() {
                    true => &first.errors,
                    false => first.errors_from(first.statements.get(rest).map(|it| it.0)),
                };
                self.f.diagnostics.extend_from_slice(copied);
            }
        }
    }

    /// True if `error` is a parse error that can depend on how an `await` is read. An escape in a keyword doesn't,
    /// unless the keyword is that `await`: as a name it has no error.
    fn depends_on_reading_of_await(&self, error: &Diagnostic) -> bool {
        let is_escaped_await = || {
            let word = self.lx.src.get(error.start as usize..error.end as usize);
            *bun_sema::check::spans::unescaped_identifier(word.unwrap_or_default()) == *b"await"
        };
        error.kind == DiagnosticKind::Parse && (error.code != 1260 || is_escaped_await())
    }

    /// Call after `statement`, which starts at `before` and has an `await` that could be a name, in a file that could
    /// still be a script. oxc first parses such an `await` as a name and reports the errors of that parse. It only
    /// tries `await` as an operator once it's through the whole file.
    #[cold]
    #[inline(never)]
    fn first_reading_of_oxc(&mut self, before: &Checkpoint, statement: StmtId) -> Option<StmtId> {
        self.take_scanner_errors();
        let diagnostics_before = before.file.diagnostics as usize;
        let new_diagnostics = self
            .f
            .diagnostics
            .get(diagnostics_before..)
            .unwrap_or_default();
        let is_fatal =
            |it: &&Diagnostic| matches!(it.kind, DiagnosticKind::Parse | DiagnosticKind::OxcFatal);
        let second: Vec<Diagnostic> = new_diagnostics.iter().filter(is_fatal).cloned().collect();
        let start = self.f.stmts.get(statement.idx())?.start;
        let is_import_meta = |it: &Expr| it.pos < start && matches!(it.kind, ExprKind::ImportMeta);
        if !second.iter().any(|it| self.depends_on_reading_of_await(it))
            || self.has_failed()
            || self.f.exprs.iter().any(is_import_meta)
        {
            return None;
        }
        self.rollback(before);
        self.has_plain_top_level_await = false;
        (self.has_await_in_statement, self.recovery_hit_await) = (false, false);
        self.reparses_rest_of_file = false;
        let saved = self.enter_context(0, ctx::AWAIT);
        let statement = self.statement();
        self.context = saved;
        self.take_scanner_errors();
        // Makes `file_of` try parsing the file as a script.
        self.has_top_level_await = true;
        let new_diagnostics = self
            .f
            .diagnostics
            .get(diagnostics_before..)
            .unwrap_or_default();
        if !new_diagnostics
            .iter()
            .any(|it| self.depends_on_reading_of_await(it))
        {
            let end = self.prev_end();
            let mut found = Diagnostic::new(DiagnosticKind::OxcSecondReading, (start, end), 0, &[]);
            found.related = second;
            self.f.diagnostics.push(found);
        }
        Some(statement)
    }

    /// `scanError`: moves the scanner's errors into the parser's diagnostics, ahead of the parser's next error.
    #[inline(always)]
    pub(crate) fn take_scanner_errors(&mut self) {
        if GENERAL && !self.lx.errors.is_empty() {
            self.take_scanner_errors_slow();
        }
    }

    #[cold]
    #[inline(never)]
    fn take_scanner_errors_slow(&mut self) {
        for error in self.lx.take_errors() {
            self.add_error(error);
        }
    }

    /// `parseErrorAtCurrentToken`
    #[cold]
    #[inline(never)]
    #[track_caller]
    pub(crate) fn error_at_token(&mut self, code: u32, args: &[&[u8]]) {
        self.error(code, self.range_of_token(), args);
    }

    /// `TokenRange()`, as the range of a diagnostic.
    pub(crate) fn range_of_token(&self) -> (u32, u32) {
        match self.lx.start == self.lx.end {
            true => (self.lx.start, Diagnostic::NO_LENGTH),
            false => (self.lx.start, self.lx.end),
        }
    }

    /// `parseExpected`, when the current token isn't `token`.
    #[cold]
    #[inline(never)]
    #[track_caller]
    pub(crate) fn expected(&mut self, token: T) {
        self.expected_in_list(token, b"");
    }

    /// Like `expected`. For oxc the diagnostic also carries oxc's name for the current token and, after a list element,
    /// the list's closing token: "Expected `,` or `)` but found `Identifier`".
    fn expected_in_list(&mut self, token: T, closer: &[u8]) {
        if !self.options.dialect.is_oxc() {
            return self.error_at_token(1005, &[token.text()]);
        }
        let found = oxc_token_name(self.token(), self.lx.text());
        match closer {
            b"" => self.error_at_token(1005, &[token.text(), &found]),
            _ => self.error_at_token(1005, &[token.text(), &found, closer]),
        }
    }

    /// `parseExpectedMatchingBrackets`, when the current token isn't `close`.
    #[cold]
    #[inline(never)]
    #[track_caller]
    pub(crate) fn unmatched(&mut self, (open, close): (T, T), open_at: Option<u32>) {
        // Otherwise a scanner error could be mistaken for the error reported here.
        self.take_scanner_errors();
        let before = self.f.diagnostics.len();
        self.expected(close);
        if let Some(open_at) = open_at
            && self.f.diagnostics.len() > before
            && let Some(error) = self.f.diagnostics.last_mut()
        {
            let at = (open_at, Diagnostic::NO_LENGTH);
            let texts = [open.text(), close.text()];
            error
                .related
                .push(Diagnostic::new(DiagnosticKind::Parse, at, 1007, &texts));
        }
    }

    /// For places where TypeScript's parser reports nothing and leaves the token to its caller.
    /// Some caller will report the token, so without recovery the parse fails right here.
    #[inline]
    #[track_caller]
    pub(crate) fn fail_unless_recovering(&mut self) {
        if !self.recovers() {
            self.fail();
        }
    }

    /// `parseErrorAtRange`, for text that's parsed normally despite the error. Without recovery: `report`.
    #[cold]
    #[inline(never)]
    #[track_caller]
    pub(crate) fn error_and_continue(&mut self, code: u32, at: (u32, u32)) {
        match self.recovers() {
            true => self.error(code, at, &[]),
            false => self.report(),
        }
    }

    /// `createIdentifierWithDiagnostic`, at a token the caller doesn't accept as an identifier.
    /// Returns the placeholder name and the token's start. `code`: `diagnosticMessage`, or 0.
    /// `code_of_private_name`: `privateIdentifierDiagnosticMessage`, or 0.
    #[cold]
    #[inline(never)]
    #[track_caller]
    pub(crate) fn missing_identifier(
        &mut self,
        code: u32,
        code_of_private_name: u32,
    ) -> (Atom, u32) {
        if !self.recovers() {
            self.fail();
            return (Atom::NONE, self.pos());
        }
        if self.token() == T::PrivateIdentifier {
            let code = match code_of_private_name {
                0 => 18016,
                code => code,
            };
            self.error_at_token(code, &[]);
            let name = (self.lx.atom, self.pos());
            self.next();
            return name;
        }
        // "Only for end of file because the error gets reported incorrectly on embedded script tags."
        let at = match self.token() {
            T::Eof => (self.full_start(), Diagnostic::NO_LENGTH),
            _ => self.range_of_token(),
        };
        let word = self.lx.text();
        match code {
            0 if self.token().is_reserved_word() => self.error(1359, at, &[word]),
            0 => self.error(1003, at, &[]),
            code => self.error(code, at, &[]),
        }
        (known::empty, self.pos())
    }

    /// `parseIdentifier`, at a token that isn't an identifier. Returns the name and the node's position.
    #[cold]
    #[inline(never)]
    #[track_caller]
    pub(crate) fn missing_name(&mut self) -> (Atom, u32) {
        let full = self.full_start();
        match self.missing_identifier(0, 0) {
            (name, _) if name == known::empty => (name, full),
            other => other,
        }
    }

    /// `parseIdentifierWithDiagnostic(code)` as an expression, at a token that isn't an identifier.
    #[cold]
    #[inline(never)]
    #[track_caller]
    pub(crate) fn missing_expression(&mut self, code: u32) -> ExprId {
        if self.token() == T::CloseParen && self.options.dialect.is_oxc() && self.recovers() {
            self.empty_parentheses_like_oxc();
        }
        self.missing_identifier(code, 0);
        match self.recovers() {
            true => self.add_expr(ExprKind::Missing, self.pos(), self.full_start()),
            false => ExprId::NONE,
        }
    }

    /// `TokenValue()`. `previous`: the previous token's value, which a punctuator leaves unchanged.
    fn token_value(&self, previous: &[u8]) -> Vec<u8> {
        match self.token() {
            T::Number => bun_sema::atom::number_to_string(self.lx.number),
            T::BigInt => bun_sema::json::bigint_token_value(self.lx.text()),
            T::String | T::NoSubstitutionTemplate | T::TemplateHead => {
                self.lx.text_of(self.lx.atom).to_vec()
            }
            token if token.is_identifier_or_keyword() => self.lx.text_of(self.lx.atom).to_vec(),
            _ => previous.to_vec(),
        }
    }

    /// `parseErrorForMissingSemicolonAfter`
    #[cold]
    #[inline(never)]
    pub(crate) fn missing_semicolon_after(&mut self, expression: ExprId) {
        let Some(&Expr { kind, pos, end }) = self.f.exprs.get(expression.idx()) else {
            return self.expected(T::Semicolon);
        };
        let is_parenthesized = self.is_parenthesized(expression);
        match kind {
            ExprKind::TaggedTemplate(call) if !is_parenthesized => {
                let template = self.f.template_of(call);
                let from = self.f.exprs.get(template.idx()).map_or(pos, |it| it.pos);
                self.error(1443, (from, end), &[]);
            }
            ExprKind::Ident(name) if !is_parenthesized => {
                self.missing_semicolon_after_identifier(name, (pos, end));
            }
            _ => self.expected(T::Semicolon),
        }
    }

    /// `parseErrorForMissingSemicolonAfter`, for the identifier `name` at `pos..end`.
    fn missing_semicolon_after_identifier(&mut self, name: Atom, (pos, end): (u32, u32)) {
        let word = self.lx.text_of(name).to_vec();
        let (here, token) = (self.range_of_token(), self.token());
        // oxc treats the word like any other name.
        if self.options.dialect.is_oxc() && !word.is_empty() && token != T::Invalid {
            return self.error(1434, (pos, end), &[]);
        }
        // `parseErrorForInvalidName`
        let invalid_name = |blank: T, code_if_blank: u32, code: u32| match token == blank {
            true => (here, code_if_blank),
            false => (here, code),
        };
        let mut suggestion = None;
        let (at, code) = match &word[..] {
            b"" => return self.expected(T::Semicolon),
            b"const" | b"let" | b"var" => ((pos, end), 1440),
            b"declare" => return self.missing_semicolon_after_declare(),
            b"interface" => invalid_name(T::OpenBrace, 1438, 2427),
            b"is" => ((pos, self.pos()), 1228),
            b"module" | b"namespace" => invalid_name(T::OpenBrace, 1437, 2819),
            b"type" => invalid_name(T::Equals, 1439, 2457),
            _ => {
                suggestion = keyword_suggestion(&word);
                match suggestion {
                    Some(_) => ((pos, end), 1435),
                    // "Unknown tokens are handled with their own errors in the scanner"
                    None if token == T::Invalid => return,
                    None => ((pos, end), 1434),
                }
            }
        };
        match suggestion {
            Some(suggestion) => self.error(code, at, &[&suggestion]),
            None if matches!(code, 2427 | 2457 | 2819) => {
                let value = self.token_value(&word);
                self.error(code, at, &[&value]);
            }
            None => self.error(code, at, &[]),
        }
    }

    /// `parseErrorForMissingSemicolonAfter`: "If a declared node failed to parse, it would have emitted a diagnostic
    /// already." What follows the name may be no declaration at all, and then `bun run` reports it. It takes a decorated
    /// class for a declaration.
    pub(crate) fn missing_semicolon_after_declare(&mut self) {
        if self.options.compiles && !self.is_ecmascript && self.token() != T::At {
            self.flag_early_error(1005, (self.pos(), 0), &[T::Semicolon.text()]);
        }
    }

    /// `parseSemicolonAfterPropertyName`. `name`: the name and its range, if it's an identifier.
    #[cold]
    #[inline(never)]
    pub(crate) fn missing_semicolon_after_property(
        &mut self,
        name: Option<(Atom, (u32, u32))>,
        has_type: bool,
        has_initializer: bool,
    ) {
        if !self.recovers() {
            return self.fail();
        }
        if self.token() == T::At && !self.newline_before() {
            return self.error_at_token(1436, &[]);
        }
        if self.token() == T::OpenParen {
            match self.options.dialect.is_oxc() {
                true => self.expected(T::Semicolon),
                false => self.error_at_token(1441, &[]),
            }
            return self.next();
        }
        match (has_initializer, has_type, name) {
            (true, ..) => self.expected(T::Semicolon),
            (false, true, _) => self.error_at_token(1442, &[]),
            (false, false, Some((name, at))) => self.missing_semicolon_after_identifier(name, at),
            (false, false, None) => self.expected(T::Semicolon),
        }
    }

    /// `parseHeritageClauses`' loop condition. It only calls `parseList` once it has seen a first clause.
    pub(crate) fn is_at_heritage_clause(&mut self, is_first: bool) -> bool {
        if is_first || !self.recovers() {
            return matches!(self.token(), T::Extends | T::Implements);
        }
        self.skip_to_element(ListKind::HeritageClauses)
    }

    /// Loop condition of `parseList` and `parseDelimitedList`, checked before each element. Reports and skips invalid
    /// tokens, then returns true if the `kind` list continues. Only recovery needs this. Without it, a token that can't
    /// start an element fails where the element is parsed.
    #[inline(always)]
    pub(crate) fn is_at_element(&mut self, kind: ListKind) -> bool {
        !self.recovers() || self.skip_to_element(kind)
    }

    #[cold]
    #[inline(never)]
    fn skip_to_element(&mut self, kind: ListKind) -> bool {
        if kind == ListKind::SourceElements {
            if let FirstParseStage::Reparsed(_) = self.first_parse.stage {
                return self.move_beside_first_parse();
            }
            // `reparseTopLevelAwait`'s loop calls `parseStatement` at any token, and skips a token
            // if that consumed nothing.
            if self.reparses_rest_of_file {
                if self.lx.start == self.reparsed_at {
                    self.next();
                }
                self.reparsed_at = self.lx.start;
                return self.token() != T::Eof;
            }
            self.has_await_in_statement = false;
            self.recovery_hit_await = false;
        }
        loop {
            match self.list_step(kind) {
                ListStep::Element => return true,
                ListStep::Skipped => {}
                ListStep::Over => return false,
            }
        }
    }

    /// `recover_missing_comma`, which is only needed with recovery.
    #[inline(always)]
    pub(crate) fn continues_without_comma(&mut self, kind: ListKind, element: u32) -> bool {
        self.recovers() && self.recover_missing_comma(kind, element)
    }

    /// Marks a `kind` list as open. Returns the previous `lists`, which the caller passes to
    /// `leave_list` after the list.
    #[inline(always)]
    pub(crate) fn enter_list(&mut self, kind: ListKind) -> u32 {
        if !GENERAL {
            return 0;
        }
        let saved = self.lists;
        self.lists = saved | 1 << kind as u32;
        saved
    }

    /// Call after the list with the value `enter_list` returned.
    #[inline(always)]
    pub(crate) fn leave_list(&mut self, lists: u32) {
        if GENERAL {
            self.lists = lists;
        }
    }

    /// Classifies the current token for the `kind` list, before an element.
    fn list_step(&mut self, kind: ListKind) -> ListStep {
        if self.is_list_element(kind, false) {
            return ListStep::Element;
        }
        if self.is_list_terminator(kind) || self.abort_list_or_skip(kind) {
            return ListStep::Over;
        }
        ListStep::Skipped
    }

    /// The tail of `parseDelimitedList`'s loop, after an element whose full start is `element` and
    /// that isn't followed by a comma. Returns true if the list continues.
    #[cold]
    #[inline(never)]
    fn recover_missing_comma(&mut self, kind: ListKind, element: u32) -> bool {
        if self.is_list_terminator(kind) {
            return false;
        }
        let closer: &[u8] = match kind {
            ListKind::ArgumentExpressions | ListKind::Parameters => b")",
            ListKind::ArrayBindingElements
            | ListKind::ArrayLiteralMembers
            | ListKind::TupleElementTypes => b"]",
            ListKind::TypeParameters | ListKind::TypeArguments => b">",
            _ => b"}",
        };
        match kind {
            // oxc ends these lists at a missing comma.
            ListKind::VariableDeclarations if self.options.dialect.is_oxc() => {
                self.expected(T::Semicolon);
                return false;
            }
            ListKind::HeritageClauseElement if self.options.dialect.is_oxc() => {
                self.expected(T::OpenBrace);
                return false;
            }
            ListKind::EnumMembers if !self.options.dialect.is_oxc() => {
                self.error_at_token(1357, &[])
            }
            _ => self.expected_in_list(T::Comma, closer),
        }
        // `{ a; b }`
        if matches!(
            kind,
            ListKind::ObjectLiteralMembers | ListKind::ImportAttributes
        ) && self.token() == T::Semicolon
            && !self.newline_before()
        {
            self.next();
        }
        // "Consume a token to advance the parser in some way and avoid an infinite loop"
        if self.full_start() == element {
            self.next();
        }
        true
    }

    /// `abortParsingListOrMoveToNextToken`, at a token that neither starts an element of `kind` nor
    /// ends the list. Returns true if the list ends because an enclosing list can use the token.
    fn abort_list_or_skip(&mut self, kind: ListKind) -> bool {
        self.parsing_context_error(kind);
        if self.is_in_some_parsing_context(kind) {
            return true;
        }
        self.next();
        self.f.after_skipped.push(self.pos());
        false
    }

    /// `isInSomeParsingContext`, at a token that doesn't start an element of the `kind` list.
    fn is_in_some_parsing_context(&mut self, kind: ListKind) -> bool {
        let mut open = self.lists;
        // `reparseTopLevelAwait` reparses a top-level statement that has an `await` as a name, and
        // no statement list is open during that reparse. The first parse used this one as a name
        // if a name starts an element.
        if self.token() == T::Await
            && self.first_parse.is_off()
            && self.has_context(ctx::TOP_LEVEL)
            && self.has_context(ctx::AWAIT)
        {
            let saved = self.enter_context(0, ctx::AWAIT);
            let was_element = self.is_list_element(kind, false);
            self.context = saved;
            if was_element || self.options.dialect.is_oxc() {
                self.note_await();
                self.has_await_identifier = true;
                self.recovery_hit_await = true;
            }
        }
        let is_closed = match self.options.dialect.is_oxc() {
            true => self.has_await_in_statement,
            false => self.is_in_reparse,
        };
        if is_closed {
            open &= !(1 << ListKind::SourceElements as u32);
            // Makes `file_of` try parsing the file as a script.
            self.has_top_level_await |= self.is_reparse_possible;
        }
        let is_in_some = ALL_LISTS[1..].iter().any(|&kind| {
            open & 1 << kind as u32 != 0
                && (self.is_list_element(kind, true) || self.is_list_terminator(kind))
        });
        let file = ListKind::SourceElements;
        if !is_in_some
            && open & 1 << file as u32 != 0
            && (self.is_list_element(file, true) || self.is_list_terminator(file))
        {
            self.used_list_of_file = true;
            return true;
        }
        // The first parse ended its statement at this token.
        if !is_in_some
            && open != self.lists
            && !self.recovery_hit_await
            && self.is_list_element(ListKind::SourceElements, true)
        {
            self.reparses_rest_of_file = true;
        }
        is_in_some
    }

    /// `parsingContextErrors`
    fn parsing_context_error(&mut self, kind: ListKind) {
        let code = match kind {
            // `import;`, which oxc parses as a declaration.
            ListKind::SourceElements | ListKind::BlockStatements
                if self.token() == T::Import && self.options.dialect.is_oxc() =>
            {
                let start = self.pos();
                return self.look_ahead(|p| {
                    p.next();
                    p.import_without_call_like_oxc(start);
                });
            }
            ListKind::SourceElements if self.token() == T::Default => {
                return self.error_at_token(1005, &[b"export"]);
            }
            ListKind::SourceElements | ListKind::BlockStatements => 1128,
            ListKind::SwitchClauses => 1130,
            ListKind::SwitchClauseStatements => 1129,
            ListKind::TypeMembers => 1131,
            ListKind::ClassMembers if self.options.dialect.is_oxc() => 1109,
            ListKind::ClassMembers => 1068,
            ListKind::EnumMembers => 1132,
            ListKind::HeritageClauseElement => 1109,
            ListKind::VariableDeclarations if self.token().is_keyword() => {
                // `TokenToString`
                let word = self.lx.text_of(self.lx.atom).to_vec();
                return self.error_at_token(1389, &[&word]);
            }
            // "Expression expected.", reported with oxc's message.
            ListKind::VariableDeclarations if self.options.dialect.is_oxc() => 1109,
            ListKind::VariableDeclarations => 1134,
            ListKind::ObjectBindingElements => 1180,
            ListKind::ArrayBindingElements => 1181,
            ListKind::ArgumentExpressions if self.options.dialect.is_oxc() => 1109,
            ListKind::ArgumentExpressions => 1135,
            ListKind::ObjectLiteralMembers => 1136,
            ListKind::ArrayLiteralMembers => 1137,
            ListKind::Parameters if self.token().is_keyword() => {
                let word = self.lx.text_of(self.lx.atom).to_vec();
                return self.error_at_token(1390, &[&word]);
            }
            ListKind::Parameters => 1138,
            ListKind::TypeParameters => 1139,
            ListKind::TypeArguments => 1140,
            ListKind::TupleElementTypes => 1110,
            ListKind::HeritageClauses => 1179,
            ListKind::ImportOrExportSpecifiers if self.token() == T::From => {
                return self.error_at_token(1005, &[b"}"]);
            }
            ListKind::ImportOrExportSpecifiers => 1003,
            ListKind::ImportAttributes => 1478,
            ListKind::JsxAttributes | ListKind::JsxChildren => 1003,
        };
        self.error_at_token(code, &[]);
    }

    /// `isBindingIdentifierOrPrivateIdentifierOrPattern`
    fn is_binding_identifier_or_pattern(&self) -> bool {
        matches!(
            self.token(),
            T::OpenBrace | T::OpenBracket | T::PrivateIdentifier
        ) || self.is_binding_identifier()
    }

    /// `isStartOfStatement`
    pub(crate) fn is_start_of_statement(&mut self) -> bool {
        match self.token() {
            T::At
            | T::Semicolon
            | T::OpenBrace
            | T::Var
            | T::Let
            | T::Using
            | T::Function
            | T::Class
            | T::Enum
            | T::If
            | T::Do
            | T::While
            | T::For
            | T::Continue
            | T::Break
            | T::Return
            | T::With
            | T::Switch
            | T::Throw
            | T::Try
            | T::Debugger
            | T::Catch
            | T::Finally => true,
            T::Import => {
                self.is_start_of_declaration()
                    || matches!(self.peek(), T::OpenParen | T::LessThan | T::Dot)
            }
            T::Const | T::Export => self.is_start_of_declaration(),
            T::Async
            | T::Declare
            | T::Interface
            | T::Module
            | T::Namespace
            | T::Type
            | T::Global
            | T::Defer
            | T::Source => true,
            T::Accessor | T::Public | T::Private | T::Protected | T::Static | T::Readonly => {
                self.options.dialect.is_oxc()
                    || self.is_start_of_declaration()
                    || !self.look_ahead(|p| {
                        p.next();
                        p.token().is_identifier_or_keyword() && !p.newline_before()
                    })
            }
            _ => self.is_start_of_expression(),
        }
    }

    /// `scanClassMemberStart`, in a `lookAhead`.
    fn is_class_member_start(&mut self) -> bool {
        if self.token() == T::At {
            return true;
        }
        self.look_ahead(|p| {
            let mut name = None;
            while p.token().is_modifier() {
                name = Some(p.token());
                // `IsClassMemberModifier`
                if matches!(
                    p.token(),
                    T::Public
                        | T::Private
                        | T::Protected
                        | T::Readonly
                        | T::Override
                        | T::Static
                        | T::Accessor
                ) {
                    return true;
                }
                p.next();
            }
            if p.token() == T::Asterisk {
                return true;
            }
            if p.is_literal_property_name() {
                name = Some(p.token());
                p.next();
            }
            if p.token() == T::OpenBracket {
                return true;
            }
            let Some(name) = name else {
                return false;
            };
            name <= T::PrivateIdentifier
                || matches!(name, T::Get | T::Set)
                || matches!(
                    p.token(),
                    T::OpenParen
                        | T::LessThan
                        | T::Exclamation
                        | T::Colon
                        | T::Equals
                        | T::Question
                )
                || p.can_parse_semicolon()
        })
    }

    /// `scanTypeMemberStart`, in a `lookAhead`.
    fn is_type_member_start(&mut self) -> bool {
        if matches!(self.token(), T::OpenParen | T::LessThan | T::Get | T::Set) {
            return true;
        }
        self.look_ahead(|p| {
            let mut has_name = false;
            while p.token().is_modifier() {
                has_name = true;
                p.next();
            }
            if p.token() == T::OpenBracket {
                return true;
            }
            if p.is_literal_property_name() {
                has_name = true;
                p.next();
            }
            has_name
                && (matches!(
                    p.token(),
                    T::OpenParen | T::LessThan | T::Question | T::Colon | T::Comma
                ) || p.can_parse_semicolon())
        })
    }

    /// `isListElement`
    fn is_list_element(&mut self, kind: ListKind, is_recovering: bool) -> bool {
        let token = self.token();
        match kind {
            ListKind::SourceElements
            | ListKind::BlockStatements
            | ListKind::SwitchClauseStatements => {
                !(token == T::Semicolon && is_recovering) && self.is_start_of_statement()
            }
            ListKind::SwitchClauses => matches!(token, T::Case | T::Default),
            ListKind::TypeMembers => self.is_type_member_start(),
            ListKind::ClassMembers => {
                self.is_class_member_start() || token == T::Semicolon && !is_recovering
            }
            ListKind::EnumMembers => token == T::OpenBracket || self.is_literal_property_name(),
            ListKind::ObjectLiteralMembers => {
                matches!(token, T::OpenBracket | T::Asterisk | T::DotDotDot | T::Dot)
                    || self.is_literal_property_name()
            }
            ListKind::ObjectBindingElements => {
                matches!(token, T::OpenBracket | T::DotDotDot) || self.is_literal_property_name()
            }
            ListKind::ImportAttributes => token.is_identifier_or_keyword() || token == T::String,
            ListKind::JsxAttributes => token.is_identifier_or_keyword() || token == T::OpenBrace,
            ListKind::JsxChildren => true,
            ListKind::HeritageClauseElement if is_recovering && token != T::OpenBrace => {
                self.is_identifier() && self.is_heritage_element()
            }
            ListKind::HeritageClauseElement => self.is_heritage_element(),
            ListKind::VariableDeclarations => self.is_binding_identifier_or_pattern(),
            ListKind::ArrayBindingElements => {
                matches!(token, T::Comma | T::DotDotDot) || self.is_binding_identifier_or_pattern()
            }
            ListKind::TypeParameters => matches!(token, T::In | T::Const) || self.is_identifier(),
            ListKind::ArrayLiteralMembers => {
                matches!(token, T::Comma | T::Dot | T::DotDotDot) || self.is_start_of_expression()
            }
            ListKind::ArgumentExpressions => token == T::DotDotDot || self.is_start_of_expression(),
            ListKind::Parameters => self.is_start_of_parameter(),
            ListKind::TypeArguments | ListKind::TupleElementTypes => {
                token == T::Comma || self.is_start_of_type() || self.is_name_in_type_for_oxc()
            }
            ListKind::HeritageClauses => matches!(token, T::Extends | T::Implements),
            ListKind::ImportOrExportSpecifiers => {
                if token == T::From && self.peek() == T::String {
                    return false;
                }
                token == T::String || token.is_identifier_or_keyword()
            }
        }
    }

    /// `isListTerminator`
    fn is_list_terminator(&mut self, kind: ListKind) -> bool {
        let token = self.token();
        if token == T::Eof {
            return true;
        }
        match kind {
            ListKind::SourceElements => false,
            ListKind::BlockStatements
            | ListKind::SwitchClauses
            | ListKind::TypeMembers
            | ListKind::ClassMembers
            | ListKind::EnumMembers
            | ListKind::ObjectLiteralMembers
            | ListKind::ObjectBindingElements
            | ListKind::ImportOrExportSpecifiers
            | ListKind::ImportAttributes => token == T::CloseBrace,
            ListKind::SwitchClauseStatements => {
                matches!(token, T::CloseBrace | T::Case | T::Default)
            }
            ListKind::HeritageClauseElement => {
                matches!(token, T::OpenBrace | T::Extends | T::Implements)
            }
            // "For better error recovery, if we see an '=>' then we just stop immediately." oxc doesn't.
            ListKind::VariableDeclarations => {
                self.can_parse_semicolon()
                    || matches!(token, T::In | T::Of)
                    || token == T::EqualsGreaterThan && !self.options.dialect.is_oxc()
            }
            ListKind::TypeParameters => matches!(
                token,
                T::GreaterThan | T::OpenParen | T::OpenBrace | T::Extends | T::Implements
            ),
            ListKind::ArgumentExpressions => matches!(token, T::CloseParen | T::Semicolon),
            ListKind::ArrayLiteralMembers
            | ListKind::TupleElementTypes
            | ListKind::ArrayBindingElements => token == T::CloseBracket,
            ListKind::Parameters => matches!(token, T::CloseParen | T::CloseBracket),
            ListKind::TypeArguments => token != T::Comma,
            ListKind::HeritageClauses => matches!(token, T::OpenBrace | T::CloseBrace),
            ListKind::JsxAttributes => matches!(token, T::GreaterThan | T::Slash),
            ListKind::JsxChildren => token == T::LessThan && self.peek() == T::Slash,
        }
    }
}
