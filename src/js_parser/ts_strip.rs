//! In-place TypeScript type stripping for `module.stripTypeScriptTypes`.
//! Port of https://github.com/nodejs/amaro/blob/main/deps/swc/crates/swc_ts_fast_strip/src/lib.rs —
//! the parser records type-only spans (`P::ts_strip`); this module blanks them to whitespace.

use bun_ast::{Loc, S, Stmt};

use crate::Error;
use crate::lexer::{Lexer, T};
use crate::p::P;
use crate::parser::{ParseStatementOptions, SkipTypeParameterResult, TypeParameterFlag};

/// One token as the parser read it; mirrors
/// swc's `TokenAndSpan` (exact boundaries + newline-before for ASI fixes).
#[derive(Clone, Copy, Debug)]
pub struct CapturedToken {
    pub start: u32,
    pub end: u32,
    pub token: T,
    pub has_newline_before: bool,
}

/// Which unsupported construct was hit. Messages match amaro's
/// `swc_ts_fast_strip` byte-for-byte; Node surfaces them as
/// `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UnsupportedKind {
    Enum,
    Namespace,
    ParameterProperty,
    ImportEquals,
    ExportAssignment,
    TypeAssertion,
    ModuleKeyword,
    /// From the start of a binary expression to the end of the assertion behind it.
    BinaryGrouping,
}

impl UnsupportedKind {
    pub fn message(self) -> &'static str {
        match self {
            UnsupportedKind::Enum => "TypeScript enum is not supported in strip-only mode",
            UnsupportedKind::Namespace => {
                "TypeScript namespace declaration is not supported in strip-only mode"
            }
            UnsupportedKind::ParameterProperty => {
                "TypeScript parameter property is not supported in strip-only mode"
            }
            UnsupportedKind::ImportEquals => {
                "TypeScript import equals declaration is not supported in strip-only mode"
            }
            UnsupportedKind::ExportAssignment => {
                "TypeScript export assignment is not supported in strip-only mode"
            }
            UnsupportedKind::TypeAssertion => {
                "The angle-bracket syntax for type assertions, `<T>expr`, is not supported in type strip mode. Instead, use the 'as' syntax: `expr as T`."
            }
            UnsupportedKind::BinaryGrouping => {
                "Type assertions that would change binary expression grouping are not supported in strip-only mode."
            }
            UnsupportedKind::ModuleKeyword => {
                "`module` keyword is not supported. Use `namespace` instead."
            }
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub enum EntryKind {
    /// Replace the span with whitespace. Used for type annotations, type
    /// parameters/arguments, `implements` clauses, modifier keywords,
    /// `?`/`!` marks, erased import/export specifiers, etc.
    Blank,
    /// A whole erased statement (`interface`, `type`, `declare …`,
    /// `import type`, function overloads, …): blank + `fix_asi`.
    BlankStmt,
    /// `expr as T` / `expr satisfies T`: the span covers `as`/`satisfies`
    /// through the end of the type. Gets `fix_asi_in_expr`.
    BlankAs {
        /// `expr as const` (const assertion): mirrors swc, which skips
        /// `fix_asi_in_expr` for `TsConstAssertion`.
        is_const_assertion: bool,
    },
    /// Arrow-function type parameter list `<T, …>`. Needs the async/newline
    /// `(`-rewrite from swc's `visit_arrow_expr` / `fix_asi_in_arrow_expr`.
    ArrowTypeParams { is_async: bool },
    /// Arrow-function return type `: T` between `)` and `=>`. If the type spans
    /// a newline, swc shifts the `)` down so `)` and `=>` stay on one line.
    ArrowReturnType,
    /// Write `b';'` at `lo` (span is 1 byte). Emitted for the ASI hazards a
    /// blanked span cannot express (swc's class-member overwrites).
    SemiOverwrite,
    /// Unsupported syntax: error unless the span is contained in an erased
    /// (blanked) region — containment models swc's "ambient subtrees are
    /// never visited" behavior.
    Unsupported(UnsupportedKind),
}

#[derive(Clone, Copy, Debug)]
pub struct Entry {
    pub kind: EntryKind,
    pub lo: u32,
    /// Exclusive upper bound. May overshoot into trailing trivia
    /// (whitespace/comments before the next token); `apply` snaps it back to
    /// the end of the last token that starts inside the span.
    pub hi: u32,
}

#[derive(Default)]
pub struct Recorder {
    pub entries: Vec<Entry>,
}

impl Recorder {
    #[inline]
    pub fn record(&mut self, kind: EntryKind, lo: u32, hi: u32) {
        self.entries.push(Entry { kind, lo, hi });
    }

    fn forward_export(&mut self, export_lo: u32, stmt: &Stmt) {
        if matches!(stmt.data, bun_ast::StmtData::STypeScript(_))
            && let Some(last) = self.entries.last_mut()
            && matches!(last.kind, EntryKind::BlankStmt)
            && last.lo == stmt.loc.start as u32
        {
            last.lo = export_lo;
        }
    }
}

pub struct StripError {
    pub kind: UnsupportedKind,
    /// Byte offsets of the offending construct (for the `filename:line`
    /// snippet Node prepends to the error stack).
    pub lo: u32,
    pub hi: u32,
}

struct Strip<'s> {
    tokens: &'s [CapturedToken],
    /// (span_lo, span_hi) pairs to blank, in recording order.
    replacements: Vec<(u32, u32)>,
    /// (pos, byte) single-byte overwrites, applied after blanking.
    overwrites: Vec<(u32, u8)>,
}

impl Strip<'_> {
    /// Index of the first token whose start is >= `pos`.
    fn next_token_index(&self, pos: u32) -> usize {
        self.tokens.partition_point(|t| t.start < pos)
    }

    fn next_token(&self, pos: u32) -> Option<&CapturedToken> {
        self.tokens.get(self.next_token_index(pos))
    }

    /// Index of the token at `pos`, or the nearest token before it.
    fn prev_token_index(&self, pos: u32) -> usize {
        let idx = self.next_token_index(pos);
        match self.tokens.get(idx) {
            Some(t) if t.start == pos => idx,
            _ => idx.saturating_sub(1),
        }
    }

    /// Snap an entry's exclusive `hi` bound back to the end of the last
    /// token that begins inside `[lo, hi)`, so trailing trivia (comments)
    /// after the construct survives.
    fn snap_hi(&self, lo: u32, hi: u32) -> u32 {
        let idx = self.next_token_index(hi);
        if idx == 0 {
            return hi;
        }
        let t = &self.tokens[idx - 1];
        if t.start >= lo {
            t.end.min(hi).max(lo)
        } else {
            hi
        }
    }

    /// Port of swc `TsStrip::fix_asi`: after erasing a whole statement,
    /// decide whether the next line could fuse with the previous statement
    /// and protect with a `;`.
    fn fix_asi(&mut self, lo: u32, hi: u32) {
        let index = self.prev_token_index(lo);
        if index == 0 {
            // The erased statement is the first token of the file.
            return;
        }
        let prev = self.tokens[index - 1];

        let index = self.prev_token_index(hi.saturating_sub(1));
        if index + 1 >= self.tokens.len() {
            return;
        }
        let next = self.tokens[index + 1];
        if !next.has_newline_before {
            return;
        }

        // https://tc39.es/ecma262/#sec-asi-interesting-cases-in-statement-lists
        // `[`, `(`, `/`, `+`, `-`, backtick. (A regex after a statement
        // boundary is first lexed as `/` or `/=`.)
        match next.token {
            T::TOpenParen
            | T::TOpenBracket
            | T::TNoSubstitutionTemplateLiteral
            | T::TTemplateHead
            | T::TPlus
            | T::TMinus
            | T::TSlash
            | T::TSlashEquals => {
                if prev.token == T::TSemicolon {
                    // The previous statement's own `;` may itself sit inside
                    // an erased span; re-materialize it instead of adding a
                    // second one.
                    self.overwrites.push((prev.start, b';'));
                    return;
                }
                self.overwrites.push((lo, b';'));
            }
            _ => {}
        }
    }

    /// Whether the statement at `lo` is all of the body of an `if`, an `else` or a loop.
    fn is_body_of_statement(&self, lo: u32) -> bool {
        let mut before = self.tokens[..self.next_token_index(lo)].iter().rev();
        match before.next().map(|it| it.token) {
            Some(T::TElse | T::TDo) => true,
            Some(T::TCloseParen) => {
                let mut depth = 1;
                while depth > 0 {
                    match before.next().map(|it| it.token) {
                        Some(T::TCloseParen) => depth += 1,
                        Some(T::TOpenParen) => depth -= 1,
                        Some(_) => {}
                        None => return false,
                    }
                }
                matches!(
                    before.next().map(|it| it.token),
                    Some(T::TIf | T::TWhile | T::TFor | T::TWith)
                )
            }
            _ => false,
        }
    }

    /// Whether the last token of the span that is kept closes parentheses around all that is before it.
    fn ends_by_leaving_parentheses(&self, lo: u32, hi: u32, blanks: &[(u32, u32)]) -> bool {
        let (mut depth, mut lowest, mut did_leave) = (0, 0, false);
        for token in &self.tokens[self.next_token_index(lo)..self.next_token_index(hi)] {
            if (blanks.iter()).any(|&(lo, hi)| lo <= token.start && token.start < hi) {
                continue;
            }
            match token.token {
                T::TOpenParen => depth += 1,
                T::TCloseParen => depth -= 1,
                _ => {}
            }
            did_leave = depth < lowest;
            lowest = lowest.min(depth);
        }
        did_leave
    }

    /// Port of swc `TsStrip::fix_asi_in_expr` for `as` / `satisfies` spans.
    fn fix_asi_in_expr(&mut self, lo: u32, hi: u32) {
        let index = self.prev_token_index(hi.saturating_sub(1));
        if index + 1 >= self.tokens.len() {
            return;
        }
        let next = self.tokens[index + 1];
        if next.has_newline_before
            && matches!(
                next.token,
                T::TOpenParen
                    | T::TOpenBracket
                    | T::TNoSubstitutionTemplateLiteral
                    | T::TTemplateHead
            )
        {
            self.overwrites.push((lo, b';'));
        }
    }
}

fn span_has_newline(src: &[u8], lo: u32, hi: u32) -> bool {
    let bytes = &src[lo as usize..hi as usize];
    if bun_core::strings::index_of_any(bytes, b"\n\r").is_some() {
        return true;
    }
    bun_core::strings::contains(bytes, "\u{2028}".as_bytes())
        || bun_core::strings::contains(bytes, "\u{2029}".as_bytes())
}

/// Apply the recorded strip entries to `source`, producing the blanked
/// output, or the first unsupported-syntax error in source order.
pub fn apply(
    source: &[u8],
    tokens: &[CapturedToken],
    entries: &[Entry],
) -> Result<Vec<u8>, StripError> {
    let mut strip = Strip {
        tokens,
        replacements: Vec::new(),
        overwrites: Vec::new(),
    };

    // amaro runs its deprecated-`module`-keyword check before the strip
    // visitor, so a `module N {}` anywhere wins over other errors.
    for e in entries {
        if let EntryKind::Unsupported(UnsupportedKind::ModuleKeyword) = e.kind {
            return Err(StripError {
                kind: UnsupportedKind::ModuleKeyword,
                lo: e.lo,
                hi: e.hi,
            });
        }
    }

    // First pass: collect all blanked spans (needed for error suppression).
    let mut blanks: Vec<(u32, u32)> = Vec::new();
    for e in entries {
        match e.kind {
            EntryKind::Blank
            | EntryKind::BlankStmt
            | EntryKind::BlankAs { .. }
            | EntryKind::ArrowTypeParams { .. }
            | EntryKind::ArrowReturnType => {
                blanks.push((e.lo, strip.snap_hi(e.lo, e.hi)));
            }
            _ => {}
        }
    }

    // Errors: first (by source position) unsupported construct that is not
    // contained in an erased region.
    let mut first_error: Option<StripError> = None;
    let mut consider = |err: StripError| {
        if blanks
            .iter()
            .any(|&(lo, hi)| lo <= err.lo && err.hi <= hi && (lo, hi) != (err.lo, err.hi))
        {
            return;
        }
        match &first_error {
            Some(prev) if prev.lo <= err.lo => {}
            _ => first_error = Some(err),
        }
    };

    for e in entries {
        match e.kind {
            EntryKind::Unsupported(UnsupportedKind::BinaryGrouping)
                if strip.ends_by_leaving_parentheses(e.lo, e.hi, &blanks) => {}
            EntryKind::Unsupported(kind) => {
                consider(StripError {
                    kind,
                    lo: e.lo,
                    hi: strip.snap_hi(e.lo, e.hi),
                });
            }
            _ => {}
        }
    }

    if let Some(err) = first_error {
        return Err(err);
    }

    // Second pass: build replacements + overwrites.
    for e in entries {
        let hi = strip.snap_hi(e.lo, e.hi);
        match e.kind {
            EntryKind::Blank => strip.replacements.push((e.lo, hi)),
            EntryKind::BlankStmt => {
                strip.replacements.push((e.lo, hi));
                // `declare interface I {}` records both the inner interface
                // span and the outer declare span; only the outermost erased
                // statement gets the ASI-protection semicolon.
                let contained = blanks
                    .iter()
                    .any(|&(lo, bhi)| lo <= e.lo && hi <= bhi && (lo, bhi) != (e.lo, hi));
                if contained {
                    continue;
                }
                if strip.is_body_of_statement(e.lo) {
                    strip.overwrites.push((e.lo, b';'));
                } else {
                    strip.fix_asi(e.lo, hi);
                }
            }
            EntryKind::BlankAs { is_const_assertion } => {
                strip.replacements.push((e.lo, hi));
                if !is_const_assertion {
                    strip.fix_asi_in_expr(e.lo, hi);
                }
            }
            EntryKind::ArrowReturnType => {
                strip.replacements.push((e.lo, hi));
                let r_paren_idx = strip.prev_token_index(e.lo).saturating_sub(1);
                let Some(r_paren) = strip.tokens.get(r_paren_idx).copied() else {
                    continue;
                };
                let Some(arrow) = strip.next_token(hi).copied() else {
                    continue;
                };
                if r_paren.token != T::TCloseParen || arrow.token != T::TEqualsGreaterThan {
                    continue;
                }
                if !span_has_newline(source, r_paren.start, arrow.start) {
                    continue;
                }
                // Blank the original `)` and re-materialize it at the end of
                // the erased type so `)` and `=>` share a line (swc
                // visit_arrow_expr).
                strip.replacements.push((r_paren.start, r_paren.end));
                let mut pos = hi.saturating_sub(1);
                // Walk back to a UTF-8 char boundary; the intermediate bytes
                // become spaces.
                while pos > e.lo && (source[pos as usize] as i8) < -0x40 {
                    strip.overwrites.push((pos, b' '));
                    pos -= 1;
                }
                strip.overwrites.push((pos, b')'));
            }
            EntryKind::ArrowTypeParams { is_async } => {
                strip.replacements.push((e.lo, hi));
                // swc visit_arrow_expr / fix_asi_in_arrow_expr: `async <\nT\n>(v)=>v`
                // would read as `async\n(v)`, and `return <T>\n(v)=>v` would hit
                // ASI — rewrite `<` to `(` and blank the original `(`.
                let Some(l_paren) = strip.next_token(hi) else {
                    continue;
                };
                if l_paren.token != T::TOpenParen {
                    continue;
                }
                let l_paren_start = l_paren.start;
                let rewrite = if is_async {
                    span_has_newline(source, e.lo, hi)
                } else {
                    let prev_idx = strip.prev_token_index(e.lo);
                    let in_ret_ctx = prev_idx > 0 && {
                        let t = strip.tokens[prev_idx - 1];
                        matches!(t.token, T::TReturn | T::TThrow)
                            || &source[t.start as usize..t.end as usize] == b"yield"
                    };
                    in_ret_ctx && span_has_newline(source, e.lo, l_paren_start)
                };
                if rewrite {
                    strip.overwrites.push((l_paren_start, b' '));
                    strip.overwrites.push((e.lo, b'('));
                }
            }
            EntryKind::SemiOverwrite => strip.overwrites.push((e.lo, b';')),
            EntryKind::Unsupported(_) => {}
        }
    }

    // Blank the spans (port of swc's replacement loop): keep whitespace/line
    // terminators, replace the rest with a space of the same UTF-8 width.
    let mut out = source.to_vec();
    let text = match core::str::from_utf8(source) {
        Ok(t) => t,
        // The parser only accepts valid UTF-8; nothing to blank safely.
        Err(_) => return Ok(out),
    };
    for &(lo, hi) in &strip.replacements {
        let (start, end) = (lo as usize, hi as usize);
        if start >= end || end > out.len() {
            continue;
        }
        for (i, c) in text[start..end].char_indices() {
            let i = start + i;
            match c {
                // https://262.ecma-international.org/#sec-white-space
                '\u{0009}' | '\u{000B}' | '\u{000C}' | '\u{FEFF}' => continue,
                // Space_Separator
                '\u{0020}'
                | '\u{00A0}'
                | '\u{1680}'
                | '\u{2000}'..='\u{200A}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}' => continue,
                // https://262.ecma-international.org/#sec-line-terminators
                '\u{000A}' | '\u{000D}' | '\u{2028}' | '\u{2029}' => continue,
                _ => {}
            }
            // There is no space of 4 bytes.
            let space = [" ", "\u{00A0}", "\u{2002}", " \u{FEFF}"][c.len_utf8() - 1];
            out[i..i + space.len()].copy_from_slice(space.as_bytes());
        }
    }

    for &(pos, byte) in &strip.overwrites {
        if (pos as usize) < out.len() {
            out[pos as usize] = byte;
        }
    }

    Ok(out)
}

/// The tokens of a source that has parsed, so scanning it does not fail.
pub(crate) fn tokens_of(
    source: &bun_ast::Source<'_>,
    mut rescans: &[u32],
    arena: &bun_alloc::Arena,
) -> Vec<CapturedToken> {
    let log = bun_ast::Log::init();
    let mut lexer = Lexer::init_without_reading(&log, source, arena);
    let mut tokens = Vec::new();
    lexer.step();
    let mut scanned = lexer.next();
    while scanned.is_ok() {
        let mut token = CapturedToken {
            start: lexer.start as u32,
            end: u32::try_from(lexer.end).expect("int cast"),
            token: lexer.token,
            has_newline_before: lexer.has_newline_before,
        };
        if let [start, rest @ ..] = rescans
            && *start == token.start
        {
            rescans = rest;
            match token.token {
                T::TCloseBrace => {
                    scanned = lexer.rescan_close_brace_as_template_token();
                    continue;
                }
                T::TSlash | T::TSlashEquals => {
                    if lexer.scan_reg_exp().is_err() {
                        break;
                    }
                    token.end = u32::try_from(lexer.end).expect("int cast");
                }
                _ => {
                    token.end = token.start + 1;
                    if source.contents()[lexer.start] == b'<' {
                        token.token = T::TLessThan;
                        scanned = lexer.expect_less_than::<false>();
                    } else {
                        token.token = T::TGreaterThan;
                        scanned = lexer.expect_greater_than::<false>();
                    }
                    lexer.has_newline_before = false;
                    tokens.push(token);
                    continue;
                }
            }
        }
        tokens.push(token);
        if token.token == T::TEndOfFile {
            break;
        }
        scanned = lexer.next();
    }
    tokens
}

impl<'a, const TYPESCRIPT: bool, const SCAN_ONLY: bool> P<'a, '_, TYPESCRIPT, SCAN_ONLY> {
    #[inline]
    pub fn ts_strip_active(&self) -> bool {
        self.ts_strip.is_some()
    }

    /// Record a construct that started at `lo` and has been fully consumed; the
    /// current token start is an exclusive upper bound (snapped back by `apply`).
    #[inline]
    pub fn ts_strip_record_to_here(&mut self, kind: EntryKind, lo: u32) {
        let hi = self.lexer.start as u32;
        if let Some(r) = &mut self.ts_strip {
            // Several call sites cover optional syntax (`skip_type_script_type_parameters`
            // consumes nothing when there is no `<`); skip empty spans.
            if hi > lo {
                r.record(kind, lo, hi);
            }
        }
    }

    #[inline]
    pub fn ts_strip_record_span(&mut self, kind: EntryKind, lo: u32, hi: u32) {
        if let Some(r) = &mut self.ts_strip {
            r.record(kind, lo, hi);
        }
    }

    /// Consumes the current token, which is blanked.
    #[inline]
    pub(crate) fn ts_strip_blank_token(&mut self) -> Result<(), Error> {
        let (lo, hi) = (self.lexer.start, self.lexer.end);
        self.lexer.next()?;
        if let Some(r) = &mut self.ts_strip {
            let offset = |it| u32::try_from(it).expect("int cast");
            r.record(EntryKind::Blank, offset(lo), offset(hi));
        }
        Ok(())
    }

    /// The current token is the one behind `asserted as T`.
    #[cold]
    pub(crate) fn ts_strip_check_grouping(&mut self, asserted: &bun_ast::Expr) {
        use bun_ast::op::Level;
        let bun_ast::ExprData::EBinary(binary) = &asserted.data else {
            return;
        };
        let next = match self.lexer.token {
            T::TAsteriskAsterisk => Level::Prefix,
            T::TAsterisk | T::TSlash | T::TPercent => Level::Multiply,
            T::TPlus | T::TMinus => Level::Add,
            T::TLessThanLessThan
            | T::TGreaterThanGreaterThan
            | T::TGreaterThanGreaterThanGreaterThan => Level::Shift,
            _ => return,
        };
        if bun_ast::op::TABLE.get_ptr_const(binary.op).level.lt(next) {
            self.ts_strip_reject(UnsupportedKind::BinaryGrouping, asserted.loc.start as u32);
        }
    }

    #[inline]
    pub(crate) fn ts_strip_reject(&mut self, kind: UnsupportedKind, lo: u32) {
        self.ts_strip_record_to_here(EntryKind::Unsupported(kind), lo);
    }

    #[inline]
    pub(crate) fn ts_strip_blank_from(&mut self, lo: u32) {
        self.ts_strip_record_to_here(EntryKind::Blank, lo);
    }

    /// For a statement that was parsed from `loc` to here and declares only types.
    #[inline]
    pub(crate) fn erased_stmt(&mut self, loc: Loc) -> Stmt {
        self.ts_strip_record_to_here(EntryKind::BlankStmt, loc.start as u32);
        self.s(S::TypeScript {}, loc)
    }

    #[inline]
    pub(crate) fn erase_type_parameters(
        &mut self,
        flags: TypeParameterFlag,
    ) -> Result<SkipTypeParameterResult, Error> {
        let lo = self.lexer.start as u32;
        let result = self.skip_type_script_type_parameters(flags)?;
        self.ts_strip_blank_from(lo);
        Ok(result)
    }

    #[inline]
    pub(crate) fn parse_exported_stmt(
        &mut self,
        export_loc: Loc,
        opts: &mut ParseStatementOptions<'a>,
    ) -> Result<Stmt, Error> {
        let stmt = self.parse_stmt(opts)?;
        self.ts_strip_forward_export(export_loc.start as u32, &stmt);
        Ok(stmt)
    }

    /// `export interface I {}` re-enters `parse_stmt`, so the erased span starts
    /// at the inner keyword; extend it to cover `export` (swc blanks the whole span).
    #[inline]
    pub fn ts_strip_forward_export(&mut self, export_lo: u32, stmt: &Stmt) {
        if let Some(r) = &mut self.ts_strip {
            r.forward_export(export_lo, stmt);
        }
    }
}
