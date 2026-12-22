use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::types::TypeFlags;
use bun_lint::utils::directives::match_directives_pattern;
use bun_lint::utils::text;

/// Disallow fallthrough of `case` statements.
pub struct NoFallthrough {
    comment_pattern: CommentPattern,
    /// `commentPattern` the way oxlint reads it, ignoring case.
    oxlint_pattern: Option<Regex>,
    allow_empty_case: bool,
    report_unused_fallthrough_comment: bool,
}

const UNUSED_FALLTHROUGH_COMMENT: &Message = &Message::new(
    "unusedFallthroughComment",
    "Found a comment that would permit fallthrough, but case cannot fall through.",
);
const CASE: &Message = &Message::new("case", "Expected a 'break' statement before 'case'.");
const DEFAULT: &Message = &Message::new("default", "Expected a 'break' statement before 'default'.");

/// Without `commentPattern`, oxlint requires a comment to be one of these, ignoring case.
const OXLINT_COMMENTS: [&[u8]; 4] = [b"falls through", b"fall through", b"fallsthrough", b"fallthrough"];

/// `commentPattern`
enum CommentPattern {
    /// Not set, so it's ESLint's `/falls?\s?through/iu`.
    EslintDefault,
    /// [`BUN_PATTERN`]
    BunDefault,
    Other(Regex),
}

/// `commentPattern` in `bun lint`'s default config. It's matched by hand, so a run with no config never compiles a regular expression.
const BUN_PATTERN: &str = r"(?i:falls?[\s-]?through|no\s?break)";

/// Looks for `first`, then at most one whitespace character or one of `separators`, then `second`. Ignores case.
fn has_words(value: &[u8], first: &[u8], separators: &[u8], second: &[u8]) -> bool {
    let Some(&start) = first.first() else {
        return false;
    };
    let mut rest = value;
    while let Some(at) = strings::index_of_any(rest, &[start, start.to_ascii_uppercase()]) {
        rest = rest.get(at..).unwrap_or_default();
        if let Some(after) = text::strip_prefix_ignoring_case(rest, first) {
            let separator = match after.first() {
                Some(&byte) if strings::contains_char(separators, byte) => 1,
                _ => strings::js_whitespace_len(after),
            };
            let after = after.get(separator..).unwrap_or_default();
            if text::strip_prefix_ignoring_case(after, second).is_some() {
                return true;
            }
        }
        rest = rest.get(1..).unwrap_or_default();
    }
    false
}

impl CommentPattern {
    fn test(&self, value: &[u8]) -> bool {
        let falls_through = |separators: &[u8]| {
            has_words(value, b"fall", separators, b"through") || has_words(value, b"falls", separators, b"through")
        };
        match self {
            CommentPattern::EslintDefault => falls_through(b""),
            CommentPattern::BunDefault => falls_through(b"-") || has_words(value, b"no", b"", b"break"),
            CommentPattern::Other(pattern) => pattern.test(value),
        }
    }
}

/// True for `process.exit()`, `process.abort()`, or, in a type-checked file, any call that returns `never`.
fn never_returns(e: Expr) -> bool {
    let Some(call) = e.as_call() else {
        return false;
    };
    let ends_the_process = match call.callee().kind() {
        ExprKind::Dot { obj, name, .. } => obj.is_ident("process") && name.name().is_any(&["exit", "abort"]),
        _ => false,
    };
    ends_the_process || e.file().types().is_some() && e.ty().has_flags(TypeFlags::NEVER)
}

/// True if the code after `statement` can't run. ESLint's code paths only know `break`, `return`, `throw` and
/// `continue`. This also knows [calls that never return](never_returns).
fn never_completes(statement: Stmt) -> bool {
    match statement.kind() {
        StmtKind::Break(..) | StmtKind::Return(..) | StmtKind::Throw(..) | StmtKind::Continue(..) => true,
        StmtKind::Expr(e) => never_returns(e),
        StmtKind::Block(body) => body.iter().any(never_completes),
        StmtKind::If { yes, no: Some(no), .. } => never_completes(yes) && never_completes(no),
        _ => false,
    }
}

impl NoFallthrough {
    /// Returns the comment if it's a fallthrough comment and not an ESLint directive.
    fn fallthrough_comment<'a>(&self, comment: Option<Token<'a>>, tool: Tool) -> Option<Token<'a>> {
        comment.filter(|comment| {
            let value = comment.comment_value();
            if tool == Tool::Oxlint {
                let value = strings::trim_js_whitespace(value);
                let is_directive = value.starts_with(b"oxlint-") || value.starts_with(b"eslint-");
                return match (&self.oxlint_pattern, &self.comment_pattern) {
                    (Some(pattern), _) => pattern.test(value) && !is_directive,
                    (None, bun_default @ CommentPattern::BunDefault) => bun_default.test(value) && !is_directive,
                    (None, _) => OXLINT_COMMENTS.iter().any(|it| value.eq_ignore_ascii_case(it)),
                };
            }
            self.comment_pattern.test(value) && match_directives_pattern(strings::trim_js_whitespace(value)).is_none()
        })
    }

    /// ESLint's `getFallthroughComment`
    fn get_fallthrough_comment<'a>(
        &self,
        case_which_falls_through: Case<'a>,
        subsequent_case: Case<'a>,
    ) -> Option<Token<'a>> {
        let file = subsequent_case.file();
        let tool = file.language().tool();
        let consequent = case_which_falls_through.body();
        if consequent.len() == 1
            && let Some(block) = consequent.first()
            && block.as_block().is_some()
        {
            let end = block.span().end;
            let trailing_close_brace = Span::new(end.saturating_sub(1), end);
            let in_block = file.comments_before(trailing_close_brace).next_back();
            if let Some(comment) = self.fallthrough_comment(in_block, tool) {
                return Some(comment);
            }
        }
        self.fallthrough_comment(file.comments_before(subsequent_case).next_back(), tool)
    }

    /// Checks `previous`, which `case` follows.
    fn check_case<'a>(&self, previous: Case<'a>, case: Case<'a>, cx: &Cx<'a, Self>) {
        let has_blank_lines_before_next_token = || {
            let end = previous.span().end;
            cx.line_of(skip_trivia(cx.text(), end)) > cx.line_of(end) + 1
        };
        let last = previous.body().last();
        // Code after a `break`, `return` or `throw` can't be reached.
        let ends_with_jump = matches!(
            last.map(Stmt::tag),
            Some(StmtTag::Break | StmtTag::Return | StmtTag::Throw | StmtTag::Continue)
        );
        let may_fall_through =
            !ends_with_jump && (last.is_some() || !self.allow_empty_case && has_blank_lines_before_next_token());
        if !may_fall_through && !self.report_unused_fallthrough_comment {
            return;
        }
        // With an ESLint or oxlint config, only what those tools treat as the end of a case counts.
        let exits = || cx.language().has_no_foreign_config() && previous.body().iter().any(never_completes);
        let is_switch_exit_reachable = !ends_with_jump && previous.is_end_reachable() && !exits();
        let is_fallthrough = is_switch_exit_reachable && may_fall_through;
        if !is_fallthrough && (is_switch_exit_reachable || !self.report_unused_fallthrough_comment) {
            return;
        }
        match self.get_fallthrough_comment(previous, case) {
            None if is_fallthrough => {
                let report = cx.report(case, if case.is_default() { DEFAULT } else { CASE });
                if !matches!(self.comment_pattern, CommentPattern::Other(_)) {
                    report.hint("Add break, or a // falls through comment.");
                }
            }
            Some(comment) if !is_fallthrough => {
                let report_span = match cx.language().tool() {
                    Tool::Oxlint => oxlint_span(previous, case, comment.span()),
                    Tool::Eslint => comment.span(),
                };
                cx.report(report_span, UNUSED_FALLTHROUGH_COMMENT);
            }
            _ => {}
        }
    }
}

/// oxlint reports everything between `previous`'s last statement and `case`, or the `}` of the block that contains the
/// comment.
fn oxlint_span<'a>(previous: Case<'a>, case: Case<'a>, comment: Span) -> Span {
    let (body, end_of_case) = (previous.body(), previous.span().end);
    let block = body.first().filter(|_| body.len() == 1).and_then(|it| Some((it.span(), it.as_block()?)));
    let start = match block {
        Some((block, statements)) => statements.last().map_or(block.start, |it| it.span().end),
        None => body.last().map_or(end_of_case, |it| it.span().end),
    };
    let end = match block {
        Some((block, _)) if comment.end <= block.end => block.end,
        _ => case.span().start,
    };
    Span::new(start, end)
}

impl Rule for NoFallthrough {
    const META: Meta = Meta::eslint("no-fallthrough", Kind::Problem).recommended().hints();
    const ON: On = On::new().stmts(&[StmtTag::Switch]);
    no_state!();

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        let source = object.str("commentPattern").filter(|pattern| !pattern.is_empty());
        let compiled = source.filter(|pattern| *pattern != BUN_PATTERN);
        NoFallthrough {
            oxlint_pattern: compiled.and_then(|pattern| Regex::from_option(pattern.as_bytes(), "iu").ok()),
            comment_pattern: match compiled.and_then(|pattern| Regex::from_option(pattern.as_bytes(), "u").ok()) {
                Some(pattern) => CommentPattern::Other(pattern),
                None if source == Some(BUN_PATTERN) => CommentPattern::BunDefault,
                None => CommentPattern::EslintDefault,
            },
            allow_empty_case: object.bool_or("allowEmptyCase", false),
            report_unused_fallthrough_comment: object
                .bool_or("reportUnusedFallthroughComment", false),
        }
    }

    fn validate(options: &Options) -> Result<(), Vec<u8>> {
        match options.object(0).str("commentPattern") {
            None | Some(BUN_PATTERN) => Ok(()),
            Some(pattern) => options.validate_pattern(pattern.as_bytes(), "u"),
        }
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let Some((_, cases)) = stmt.as_switch() else {
            return;
        };
        let mut previous = None;
        for case in cases {
            if let Some(previous) = previous.replace(case) {
                self.check_case(previous, case, cx);
            }
        }
    }
}
