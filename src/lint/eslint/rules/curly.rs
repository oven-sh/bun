use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::utils::ancestor_memo::AncestorMemo;
use smallvec::SmallVec;

/// Enforce consistent brace style for all control statements.
pub struct Curly {
    mode: Mode,
    is_consistent: bool,
}

#[derive(Copy, Clone, PartialEq)]
enum Mode {
    All,
    Multi,
    MultiLine,
    MultiOrNest,
}

const MISSING_CURLY_AFTER: &Message =
    &Message::new("missingCurlyAfter", "Expected { after '{{name}}'.");
const MISSING_CURLY_AFTER_CONDITION: &Message = &Message::new(
    "missingCurlyAfterCondition",
    "Expected { after '{{name}}' condition.",
);
const UNEXPECTED_CURLY_AFTER: &Message =
    &Message::new("unexpectedCurlyAfter", "Unnecessary { after '{{name}}'.");
const UNEXPECTED_CURLY_AFTER_CONDITION: &Message = &Message::new(
    "unexpectedCurlyAfterCondition",
    "Unnecessary { after '{{name}}' condition.",
);

/// The return value of ESLint's `prepareCheck`.
pub struct Check<'a> {
    body: Stmt<'a>,
    name: &'static str,
    has_condition: bool,
    /// True if the body is a block.
    actual: bool,
    /// True if it should be one. `None` if either is fine.
    expected: Option<bool>,
}

/// Returns the line where `statement`'s last token ends, not counting a `;`.
fn last_line_excluding_semicolon(statement: Stmt<'_>) -> Option<u32> {
    let file = statement.file();
    let last = file.last_token(statement)?;
    let last = match ast_utils::is_semicolon_token(&last) {
        true => file.token_before(last)?,
        false => last,
    };
    Some(file.line_of(last.end()))
}

/// True if `statement` ends on the same line as the token before it.
fn is_collapsed_one_liner(statement: Stmt<'_>) -> bool {
    let file = statement.file();
    let before = file
        .token_before(statement)
        .map(|it| file.line_of(it.start()));
    before.is_some() && before == last_line_excluding_semicolon(statement)
}

/// oxlint's `is_collapsed_one_liner`: there's no line break between whatever comes before `statement`, even a comment,
/// and the end of `statement` without its `;`. So a `;` by itself on the next line doesn't count.
fn is_collapsed_one_liner_for_oxlint(statement: Stmt<'_>) -> bool {
    let file = statement.file();
    let before = file
        .text()
        .get(..statement.span().start as usize)
        .unwrap_or_default();
    let before = before
        .iter()
        .rposition(|it| !it.is_ascii_whitespace())
        .map_or(0, |it| it as u32 + 1);
    file.line_of(before) == file.line_of(end_without_semicolon_for_oxlint(statement))
}

/// Returns where `statement`'s text ends, without the `;` and whitespace at its end. A comment before the `;` is
/// included.
fn end_without_semicolon_for_oxlint(statement: Stmt<'_>) -> u32 {
    let last = statement
        .text()
        .iter()
        .rposition(|it| !it.is_ascii_whitespace() && *it != b';');
    statement.span().start + last.map_or(0, |it| it as u32 + 1)
}

/// oxlint's `is_followed_by_else_keyword`: it skips one character after the block, and requires a space, `;` or `{`
/// after the `else`, or where the `else` would be.
fn is_followed_by_else_for_oxlint(block: Stmt<'_>) -> bool {
    let rest = block
        .file()
        .text()
        .get(block.span().end as usize..)
        .unwrap_or_default();
    let skipped = match rest {
        [b'\r', b'\n', ..] | [b'\n', b'\r', ..] => 2,
        [] => return false,
        _ => strings::wtf8_codepoint_at(rest, 0).1,
    };
    let mut rest = rest.get(skipped..).unwrap_or_default().trim_ascii_start();
    while let Some(after) = rest.strip_prefix(b"else") {
        rest = after;
    }
    matches!(rest.first(), Some(b' ' | b';' | b'{'))
}

fn is_one_liner(statement: Stmt<'_>) -> bool {
    let file = statement.file();
    if file.language().is_oxlint() && statement.tag() != StmtTag::Empty {
        return file.line_of(statement.span().start)
            == file.line_of(end_without_semicolon_for_oxlint(statement));
    }
    statement.tag() == StmtTag::Empty
        || last_line_excluding_semicolon(statement)
            == Some(statement.file().line_of(statement.span().start))
}

/// True if the contents of the block that `closing` ends need a `;` after them once the braces are removed.
fn needs_semicolon<'a>(file: &'a File<'a>, closing: Token<'a>) -> bool {
    let (Some(before), Some(after)) = (file.token_before(closing), file.token_after(closing))
    else {
        return false;
    };
    if ast_utils::is_semicolon_token(&before) {
        return false;
    }
    // A `;` after a block would be a separate statement, which an `else` can't follow. After the body of a function
    // expression or arrow function, it ends the statement.
    let ends_with_block = match utils::get_node_by_range_index(file, before.start()) {
        Node::Stmt(last) => last.as_block().is_some(),
        Node::Func(func) => {
            func.kind() == FnKind::Decl
                && func
                    .body_span()
                    .is_some_and(|body| body.end == before.end())
        }
        _ => false,
    };
    if ends_with_block {
        return false;
    }
    file.line_of(before.end()) == file.line_of(after.start())
        || matches!(
            after.text().first(),
            Some(b'(' | b'[' | b'/' | b'`' | b'+' | b'-')
        )
        || before.is_punctuator("++")
        || before.is_punctuator("--")
}

/// Removes the braces of the block `body`.
fn remove_braces<'a>(fixer: Fixer<'a>, body: Stmt<'a>) -> Option<Fix> {
    let (file, span) = (fixer.file(), body.span());
    // oxlint just removes the braces, and adds a space after a `do`.
    if file.language().is_oxlint() {
        let is_after_do =
            matches!(body.parent(), Node::Stmt(parent) if parent.tag() == StmtTag::DoWhile);
        let space: &[u8] = if is_after_do { b" " } else { b"" };
        return Some(fixer.replace(body, [space, file.slice(span.shrink(1, 1))].concat()));
    }
    let needs_preceding_space = file.token_before(body)?.end() == span.start
        && !ast_utils::can_tokens_be_adjacent(
            file.token_before(body)?,
            file.tokens_in(body).nth(1)?,
        );
    if needs_semicolon(file, file.last_token(body)?) {
        return None;
    }
    let mut replaced = Vec::with_capacity(span.len() as usize);
    if needs_preceding_space {
        replaced.push(b' ');
    }
    replaced.extend_from_slice(file.slice(span.shrink(1, 1)));
    Some(fixer.replace(body, replaced))
}

/// Returns the first `if` of the `if`, `else if`, `else` chain that `body` is a branch of. oxlint's rule is called with
/// it and walks the chain.
fn first_of_chain<'a>(body: Stmt<'a>, chains: &mut AncestorMemo<'a, Stmt<'a>>) -> Option<Stmt<'a>> {
    let link = body.parent().as_stmt();
    let link = link.filter(|it| it.tag() == StmtTag::If)?;
    chains.find(Node::Stmt(link), |link, parent| {
        let link = link.as_stmt()?;
        let outer_if = parent.as_stmt().and_then(Stmt::as_if);
        (!outer_if.is_some_and(|it| it.2 == Some(link))).then_some(link)
    })
}

impl Curly {
    fn prepare_check<'a>(
        &self,
        body: Stmt<'a>,
        name: &'static str,
        has_condition: bool,
    ) -> Check<'a> {
        if self.mode == Mode::All {
            return Check {
                body,
                name,
                has_condition,
                actual: body.as_block().is_some(),
                expected: Some(true),
            };
        }
        let block = body.as_block();
        let only = block.and_then(|it| it.first().filter(|_| it.len() == 1));
        let tool = body.file().language().tool();
        let are_braces_necessary = || match tool {
            Tool::Oxlint => {
                ast_utils::are_braces_necessary_if(body, || is_followed_by_else_for_oxlint(body))
            }
            Tool::Eslint => ast_utils::are_braces_necessary(body),
        };
        let expected = match self.mode {
            Mode::All => Some(true),
            _ if block.is_some() && (only.is_none() || are_braces_necessary()) => Some(true),
            Mode::Multi => Some(false),
            Mode::MultiLine if tool == Tool::Oxlint => {
                (!is_collapsed_one_liner_for_oxlint(body)).then_some(true)
            }
            Mode::MultiLine => (!is_collapsed_one_liner(body)).then_some(true),
            Mode::MultiOrNest => Some(match only {
                Some(only) => {
                    !is_one_liner(only) || body.file().comments_before(only).next().is_some()
                }
                None => !is_one_liner(body),
            }),
        };
        Check {
            body,
            name,
            has_condition,
            actual: block.is_some(),
            expected,
        }
    }

    fn report<'a>(
        &self,
        check: &Check<'a>,
        chains: &mut AncestorMemo<'a, Stmt<'a>>,
        cx: &Cx<'a, Self>,
    ) {
        let body = check.body;
        let chain = match cx.language().tool() {
            Tool::Oxlint => first_of_chain(body, chains),
            Tool::Eslint => None,
        };
        let report = |message: &'static Message| match chain {
            Some(first) => cx.report(body, message).called_with(first),
            None => cx.report(body, message),
        };
        match check.expected {
            Some(true) if !check.actual => {
                let message = match check.has_condition {
                    true => MISSING_CURLY_AFTER_CONDITION,
                    false => MISSING_CURLY_AFTER,
                };
                report(message)
                    .data("name", check.name)
                    .fix(|fixer| fixer.replace(body, [&b"{"[..], body.text(), b"}"].concat()));
            }
            Some(false) if check.actual => {
                let message = match check.has_condition {
                    true => UNEXPECTED_CURLY_AFTER_CONDITION,
                    false => UNEXPECTED_CURLY_AFTER,
                };
                report(message)
                    .data("name", check.name)
                    .fix(|fixer| remove_braces(fixer, body));
            }
            _ => {}
        }
    }

    /// Saves `check` for [`Curly::report_all`] if there's something to report.
    fn note<'a>(check: Check<'a>, cx: &mut Cx<'a, Self>) {
        if check
            .expected
            .is_some_and(|expected| expected != check.actual)
        {
            cx.state.push(check);
        }
    }

    /// For nested bodies, only the outermost fix can be applied, and each fix contains its body's whole text. So the
    /// outermost bodies are reported first, because a rule that reports more than it's allowed to loses its last
    /// reports.
    fn report_all<'a>(&self, cx: &mut Cx<'a, Self>) {
        let mut checks = std::mem::take(&mut cx.state);
        utils::sort::sort_unstable_by_key(&mut checks, |it| it.body.span().start);
        let mut chains = AncestorMemo::default();
        for check in &checks {
            self.report(check, &mut chains, cx);
        }
    }

    /// Checks the whole `if`, `else if`, `else` chain that starts with `first`.
    fn check_if<'a>(&self, first: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        // Each link of the chain is checked on its own.
        if !self.is_consistent {
            if let Some((_, yes, no)) = first.as_if() {
                Self::note(self.prepare_check(yes, "if", true), cx);
                if let Some(last) = no.filter(|it| it.tag() != StmtTag::If) {
                    Self::note(self.prepare_check(last, "else", false), cx);
                }
            }
            return;
        }
        if let Node::Stmt(parent) = first.parent()
            && parent.as_if().is_some_and(|it| it.2 == Some(first))
        {
            return;
        }
        let mut checks: SmallVec<[Check<'a>; 4]> = SmallVec::new();
        let mut current = Some(first);
        while let Some((_, yes, no)) = current.and_then(Stmt::as_if) {
            checks.push(self.prepare_check(yes, "if", true));
            current = no;
        }
        if let Some(last) = current {
            checks.push(self.prepare_check(last, "else", false));
        }
        let expected = checks.iter().any(|it| it.expected.unwrap_or(it.actual));
        checks
            .iter_mut()
            .for_each(|it| it.expected = Some(expected));
        for check in checks {
            Self::note(check, cx);
        }
    }

    fn check_loop<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let (body, name, has_condition) = match statement.kind() {
            StmtKind::While { body, .. } => (body, "while", true),
            StmtKind::DoWhile { body, .. } => (body, "do", false),
            StmtKind::For { body, .. } => (body, "for", true),
            StmtKind::ForIn { body, .. } => (body, "for-in", false),
            StmtKind::ForOf { body, .. } => (body, "for-of", false),
            _ => return,
        };
        Self::note(self.prepare_check(body, name, has_condition), cx);
    }
}

const LOOPS: [StmtTag; 5] = [
    StmtTag::While,
    StmtTag::DoWhile,
    StmtTag::For,
    StmtTag::ForIn,
    StmtTag::ForOf,
];

impl Rule for Curly {
    const META: Meta = Meta::eslint("curly", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new().stmts(&[StmtTag::If]).stmts(&LOOPS).finish();
    /// The checks to report.
    type State<'a> = Vec<Check<'a>>;

    fn new(options: &Options) -> Self {
        Curly {
            mode: match options.str(0) {
                Some("multi") => Mode::Multi,
                Some("multi-line") => Mode::MultiLine,
                Some("multi-or-nest") => Mode::MultiOrNest,
                _ => Mode::All,
            },
            is_consistent: options.str(1) == Some("consistent"),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Vec<Check<'a>>> {
        if file.has_stmts([StmtTag::If]) || file.has_stmts(LOOPS) {
            Some(Vec::new())
        } else {
            None
        }
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        match stmt.tag() {
            StmtTag::If => self.check_if(stmt, cx),
            _ => self.check_loop(stmt, cx),
        }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        self.report_all(cx);
    }
}
