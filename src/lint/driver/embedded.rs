//! Lints the scripts in `.vue`, `.svelte` and `.astro` files with an oxlint config, and those in `.astro` files with no
//! config file.
//!
//! With an oxlint config, scripts are found the way oxlint finds them, by searching the text. Only the scripts themselves
//! are parsed. Each one is a separate program that can't see the file's other scripts or its template.
//!
//! With no config file, an `.astro` file is parsed as Astro parses it. Its component script and its template are one
//! program, so a rule sees which names the template uses and what the markup is. Each `<script>` is a program of its
//! own, as it is in the browser.

use crate::lint::{Context, EmbeddedScript, RuleFilter};
use bun_core::strings;
use bun_format::astro::lower::Lowered;
use bun_lint::context::Severity;
use bun_lint::fix::Fix;
use bun_lint::language::ConfigFlavor;
use bun_lint::linter::config::oxlint_runs_on;
use bun_lint::linter::{
    LintMessage, LintResult, LintStatus, ResolvedConfig, RuleId, is_parse_error,
};
use bun_lint::rule::Plugin;
use bun_sema::resolve::ScriptKind;

/// A kind of file that embeds scripts.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(crate) enum Framework {
    Vue,
    Svelte,
    Astro,
}

impl Framework {
    /// Decided by the file's extension.
    pub(crate) fn of(path: &[u8]) -> Option<Framework> {
        let name = crate::paths::basename(path);
        match &name[strings::last_index_of_char(name, b'.')?..] {
            b".vue" => Some(Framework::Vue),
            b".svelte" => Some(Framework::Svelte),
            b".astro" => Some(Framework::Astro),
            _ => None,
        }
    }

    /// The framework of the file at `path`, if its embedded scripts are what a config of this `flavor` lints.
    pub(crate) fn linted_with(path: &[u8], flavor: ConfigFlavor) -> Option<Framework> {
        Framework::of(path).filter(|it| match flavor {
            ConfigFlavor::Oxlint => true,
            ConfigFlavor::BuiltIn => *it == Framework::Astro,
            ConfigFlavor::Eslint | ConfigFlavor::EslintRc => false,
        })
    }
}

/// A script: its range in the file's text, and its language.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
struct Script {
    start: usize,
    end: usize,
    kind: ScriptKind,
    /// [`bun_lint::ast::File::is_shared_with_page`]
    is_classic: bool,
}

const SCRIPT_START: &[u8] = b"<script";
const SCRIPT_END: &[u8] = b"</script>";

fn is_space(byte: u8) -> bool {
    byte.is_ascii_whitespace() || byte == 0x0B
}

/// `SourceType::from_extension`
fn kind_of(lang: &[u8]) -> Option<ScriptKind> {
    match lang {
        b"js" | b"mjs" | b"cjs" => Some(ScriptKind::Js),
        b"jsx" => Some(ScriptKind::Jsx),
        b"ts" | b"mts" | b"cts" => Some(ScriptKind::Ts),
        b"tsx" => Some(ScriptKind::Tsx),
        _ => None,
    }
}

/// `find_script_closing_angle`: the distance from `from` to the `>` that ends the tag. Earlier `>`s can appear in a
/// string, between braces or after a `<`.
fn closing_angle(text: &[u8], from: usize) -> Option<usize> {
    let (mut angles, mut braces) = (0u32, 0u32);
    let mut quote = None;
    for (offset, &byte) in text.get(from..)?.iter().enumerate() {
        match byte {
            b'"' | b'\'' => match quote {
                Some(open) if open == byte => quote = None,
                Some(_) => {}
                None if braces == 0 => quote = Some(byte),
                None => {}
            },
            _ if quote.is_some() => {}
            b'{' => braces += 1,
            b'}' if braces > 0 => braces -= 1,
            b'<' if braces == 0 => angles += 1,
            b'>' if braces == 0 && angles == 0 => return Some(offset),
            b'>' if braces == 0 => angles -= 1,
            _ => {}
        }
    }
    None
}

/// `find_script_start`: the end of the next `<script` after `from` that isn't in a comment.
fn script_start(text: &[u8], from: usize) -> Option<usize> {
    let mut at = from;
    loop {
        at += strings::index_of(text.get(at..)?, SCRIPT_START)? + SCRIPT_START.len();
        match strings::last_index_of(&text[..at], b"<!--") {
            Some(comment) if !strings::contains(&text[comment + 4..at], b"-->") => {}
            _ => return Some(at),
        }
    }
}

/// `find_attribute`: the value of a tag's `target` attribute, where `content` is everything after the tag's name.
/// `Some(None)` if the attribute has no value.
fn attribute<'t>(content: &'t [u8], target: &[u8]) -> Option<Option<&'t [u8]>> {
    let (_, value) = attributes(content).find(|(name, _)| name.eq_ignore_ascii_case(target))?;
    Some(value)
}

/// The attributes of a tag, as far as they can be read: each one's name and value.
fn attributes<'t>(content: &'t [u8]) -> impl Iterator<Item = (&'t [u8], Option<&'t [u8]>)> {
    let mut rest = content.trim_ascii();
    std::iter::from_fn(move || {
        let skipped = rest.iter().take_while(|&&it| is_space(it) || it == b'/');
        rest = &rest[skipped.count()..];
        if matches!(rest.first(), None | Some(b'>')) {
            return None;
        }
        let is_end_of_name = |it: &u8| is_space(*it) || matches!(it, b'=' | b'>' | b'/');
        let name_end = rest.iter().position(is_end_of_name).unwrap_or(rest.len());
        if name_end == 0 {
            return None;
        }
        let name = &rest[..name_end];
        rest = rest[name_end..].trim_ascii_start();
        let mut value = None;
        if let [b'=', after @ ..] = rest {
            rest = after.trim_ascii_start();
            match rest {
                [quote @ (b'"' | b'\''), after @ ..] => {
                    let end = strings::index_of_char_usize(after, *quote)?;
                    value = Some(&after[..end]);
                    rest = &after[end + 1..];
                }
                [] => return None,
                _ => {
                    let is_end = |it: &u8| is_space(*it) || matches!(it, b'>' | b'/');
                    let end = rest.iter().position(is_end).unwrap_or(rest.len());
                    value = Some(&rest[..end]);
                    rest = &rest[end..];
                }
            }
        }
        Some((name, value))
    })
}

/// `VuePartialLoader::extract_lang_attribute`, which just searches for the letters `lang`.
fn vue_lang(content: &[u8]) -> &[u8] {
    let content = content.trim_ascii();
    let Some(at) = strings::index_of(content, b"lang") else {
        return b"mjs";
    };
    let [b'=', rest @ ..] = content[at + 4..].trim_ascii_start() else {
        return b"mjs";
    };
    match rest.trim_ascii_start() {
        [quote @ (b'"' | b'\''), rest @ ..] => match strings::index_of_char_usize(rest, *quote) {
            Some(end) => &rest[..end],
            None => b"mjs",
        },
        [] => b"mjs",
        rest => {
            let is_end = |it: &u8| is_space(*it) || *it == b'>';
            &rest[..rest.iter().position(is_end).unwrap_or(rest.len())]
        }
    }
}

/// The script from `start`, just after the tag, to the next `</script>`. Also returns where the search continues.
fn until_end(text: &[u8], start: usize, kind: ScriptKind) -> Option<(Script, usize)> {
    let end = start + strings::index_of(&text[start..], SCRIPT_END)?;
    let script = Script {
        start,
        end,
        kind,
        is_classic: false,
    };
    Some((script, end + SCRIPT_END.len()))
}

/// `VuePartialLoader::parse_script`
fn vue_script(text: &[u8], mut at: usize) -> Option<(Script, usize)> {
    loop {
        at = script_start(text, at)?;
        // Not `<script-`.
        if matches!(text.get(at), Some(b' ' | b'>')) {
            break;
        }
    }
    let tag = closing_angle(text, at)?;
    let kind = kind_of(vue_lang(&text[at..at + tag]))?;
    until_end(text, at + tag + 1, kind)
}

/// `SveltePartialLoader::parse_script`
fn svelte_script(text: &[u8], mut at: usize) -> Option<(Script, usize)> {
    loop {
        at = script_start(text, at)?;
        if text.get(at).is_some_and(|&it| is_space(it) || it == b'>') {
            break;
        }
    }
    let tag = closing_angle(text, at)?;
    let lang = attribute(&text[at..at + tag], b"lang").flatten();
    let kind = lang.and_then(kind_of).unwrap_or(ScriptKind::Js);
    until_end(text, at + tag + 1, kind)
}

/// `AstroPartialLoader::is_fence`: true if the `---` at `at` is alone on its line.
fn is_fence(text: &[u8], at: usize) -> bool {
    let line_start = strings::last_index_of_char(&text[..at], b'\n').map_or(0, |it| it + 1);
    let after = &text[at + 3..];
    let line_end = strings::index_of_char_usize(after, b'\n').unwrap_or(after.len());
    text[line_start..at].iter().all(|&it| is_space(it))
        && after[..line_end].iter().all(|&it| is_space(it))
}

/// `AstroPartialLoader::parse_frontmatter`
fn frontmatter(text: &[u8]) -> Option<Script> {
    let mut from = 0;
    let mut next_fence = || loop {
        let at = from + strings::index_of(&text[from..], b"---")?;
        from = at + 3;
        if is_fence(text, at) {
            return Some(at);
        }
    };
    let start = next_fence()?;
    if !text[..start].iter().all(|&it| is_space(it)) {
        return None;
    }
    Some(Script {
        start: start + 3,
        end: next_fence()?,
        kind: ScriptKind::Ts,
        is_classic: false,
    })
}

/// `AstroPartialLoader::is_javascript_script`
fn is_javascript(tag: &[u8]) -> bool {
    let Some(Some(value)) = attribute(tag, b"type") else {
        return true;
    };
    let value = value.trim_ascii();
    let kind =
        value[..strings::index_of_char_usize(value, b';').unwrap_or(value.len())].trim_ascii();
    kind.is_empty()
        || [
            &b"module"[..],
            b"text/javascript",
            b"application/javascript",
            b"text/ecmascript",
            b"application/ecmascript",
        ]
        .iter()
        .any(|it| kind.eq_ignore_ascii_case(it))
}

/// [`bun_format::astro::lower::Script::is_classic`], from a tag's text.
fn is_classic(tag: &[u8]) -> bool {
    let is_module = |it: &[u8]| it.trim_ascii().eq_ignore_ascii_case(b"module");
    let (mut is_bundled, mut has_own_scope) = (true, false);
    for (name, value) in attributes(tag) {
        is_bundled &= name.eq_ignore_ascii_case(b"src");
        has_own_scope |= name == b"define:vars"
            || (name.eq_ignore_ascii_case(b"type") && value.is_some_and(is_module));
    }
    !is_bundled && !has_own_scope
}

/// `AstroPartialLoader::parse`
fn astro_scripts(text: &[u8]) -> Vec<Script> {
    let mut scripts: Vec<Script> = frontmatter(text).into_iter().collect();
    let mut at = scripts.first().map_or(0, |it| it.end + 3);
    while let Some(tag_start) = script_start(text, at)
        && let Some(tag) = closing_angle(text, tag_start)
    {
        let start = tag_start + tag + 1;
        let script = match text[start - 2] {
            // A self-closing tag.
            b'/' => {
                at = start;
                Script {
                    start,
                    end: start,
                    kind: ScriptKind::Ts,
                    is_classic: false,
                }
            }
            _ => match until_end(text, start, ScriptKind::Ts) {
                Some((script, after)) => {
                    at = after;
                    script
                }
                None => break,
            },
        };
        let tag = &text[tag_start..tag_start + tag];
        if is_javascript(tag) {
            scripts.push(Script {
                is_classic: is_classic(tag),
                ..script
            });
        }
    }
    scripts
}

fn scripts_of(framework: Framework, text: &[u8]) -> Vec<Script> {
    let next = match framework {
        Framework::Vue => vue_script,
        Framework::Svelte => svelte_script,
        Framework::Astro => return astro_scripts(text),
    };
    // A file has at most two.
    let Some((first, after)) = next(text, 0) else {
        return Vec::new();
    };
    match next(text, after) {
        Some((second, _)) => vec![first, second],
        None => vec![first],
    }
}

/// The `should_run` of the oxlint 1.87 rules that check for these file extensions. There's no way to tell what the
/// template uses or assigns to, and `$:` is Svelte syntax. Each rule was tried.
///
/// Without an oxlint config, `no-useless-assignment` is off too: it reports an assignment that only the template reads.
/// oxlint's lists of rules for TypeScript and JavaScript don't apply there.
fn runs(framework: Framework, kind: ScriptKind, rule: &RuleId, is_oxlint: bool) -> bool {
    let RuleId::Known(meta) = rule else {
        return true;
    };
    let is_off = match (meta.plugin, meta.name) {
        (Plugin::Eslint | Plugin::TypeScript, "no-unused-vars")
        | (Plugin::TypeScript, "consistent-type-imports") => true,
        (Plugin::Eslint, "no-useless-assignment") => !is_oxlint,
        (Plugin::Eslint, "no-unused-labels") => framework == Framework::Svelte,
        (Plugin::Eslint, "prefer-const" | "no-unassigned-vars")
        | (Plugin::ReactHooks, "rules-of-hooks") => framework != Framework::Astro,
        _ => false,
    };
    !is_off && (!is_oxlint || oxlint_runs_on(meta, kind))
}

/// The rules of `eslint-plugin-react` that are about markup rather than about React. The others don't run on an Astro
/// component, where `class` is an attribute, a list needs no `key` and text can have a `'` in it.
const REACT_RULES_FOR_MARKUP: [&str; 15] = [
    "button-has-type",
    "forbid-component-props",
    "forbid-dom-props",
    "forbid-elements",
    "iframe-missing-sandbox",
    "jsx-boolean-value",
    "jsx-curly-brace-presence",
    "jsx-no-duplicate-props",
    "jsx-no-script-url",
    "jsx-no-target-blank",
    "jsx-no-undef",
    "jsx-no-useless-fragment",
    "jsx-pascal-case",
    "jsx-uses-vars",
    "void-dom-elements-no-children",
];

/// True if `rule` runs on an Astro component's script and template.
fn runs_on_component(rule: &RuleId) -> bool {
    let RuleId::Known(meta) = rule else {
        return true;
    };
    match meta.plugin {
        Plugin::React | Plugin::ReactHooks => REACT_RULES_FOR_MARKUP.contains(&meta.name),
        Plugin::ReactPerf => false,
        // The template follows every export, and Astro moves the exports out of the component script.
        Plugin::Import => meta.name != "exports-last",
        _ => true,
    }
}

/// True if `rule` runs on a `<script>` of an Astro component. What a classic script declares at its top level is there
/// for the page's other scripts, and the rules that tell a `var` or a `let` to become a `const` look for that
/// themselves. The names of `define:vars` are declared outside its code.
fn runs_on_astro_script(rule: &RuleId, script: &bun_format::astro::lower::Script) -> bool {
    let RuleId::Known(meta) = rule else {
        return true;
    };
    match (meta.plugin, meta.name) {
        (Plugin::Eslint | Plugin::TypeScript, "no-unused-vars") => !script.is_classic,
        (Plugin::Eslint, "no-undef") => !script.defines_vars,
        (Plugin::React | Plugin::ReactHooks | Plugin::ReactPerf, _) => false,
        _ => true,
    }
}

/// Where each line of a text starts, with ESLint's line breaks.
fn line_starts(text: &[u8]) -> Vec<u32> {
    let mut starts = vec![0];
    let mut at = 0;
    while let Some(found) = strings::index_of_any(&text[at..], b"\r\n\xE2") {
        at += found;
        at += match &text[at..] {
            [b'\r', b'\n', ..] => 2,
            [b'\r' | b'\n', ..] => 1,
            [0xE2, 0x80, 0xA8 | 0xA9, ..] => 3,
            _ => {
                at += 1;
                continue;
            }
        };
        starts.push(at as u32);
    }
    starts
}

/// A text and its lines, to convert between a byte offset and a line and a column.
struct Lines<'t> {
    text: &'t [u8],
    starts: Vec<u32>,
}

impl<'t> Lines<'t> {
    fn of(text: &'t [u8]) -> Lines<'t> {
        Lines {
            text,
            starts: line_starts(text),
        }
    }

    /// The offset of a 1-based line and a 1-based column in UTF-16 code units.
    fn offset(&self, (line, column): (u32, u32)) -> u32 {
        let Some(&start) = self.starts.get(line.wrapping_sub(1) as usize) else {
            return self.text.len() as u32;
        };
        let mut units = column.saturating_sub(1);
        let mut at = start as usize;
        while units > 0 && at < self.text.len() {
            let len = match self.text[at] {
                0xF0.. => 4,
                0xE0.. => 3,
                0xC0.. => 2,
                _ => 1,
            };
            units = units.saturating_sub(if len == 4 { 2 } else { 1 });
            at += len;
        }
        at.min(self.text.len()) as u32
    }

    fn position(&self, offset: u32) -> (u32, u32) {
        let line = self.starts.partition_point(|&it| it <= offset) - 1;
        let before = &self.text[self.starts[line] as usize..offset as usize];
        let column = strings::utf8_decoded_len_utf16(before);
        (line as u32 + 1, column + 1)
    }
}

/// Translates the messages about an Astro component's program to the component.
struct Component<'t> {
    lowered: &'t Lowered,
    program: Lines<'t>,
    source: Lines<'t>,
}

impl Component<'_> {
    fn start(&self, position: (u32, u32)) -> Option<(u32, u32)> {
        let at = self.lowered.start(self.program.offset(position))?;
        Some(self.source.position(at))
    }

    fn end(&self, position: (u32, u32)) -> Option<(u32, u32)> {
        let at = self.lowered.end(self.program.offset(position))?;
        Some(self.source.position(at))
    }

    fn fix(&self, fix: &mut Fix) -> bool {
        let Some((start, end)) = self.lowered.copied(fix.span.start, fix.span.end) else {
            return false;
        };
        (fix.span.start, fix.span.end) = (start, end);
        true
    }

    /// False if the message is about something that isn't in the component.
    fn message(&self, message: &mut LintMessage) -> bool {
        if message.line as i32 > 0 {
            let Some(start) = self.start((message.line, message.column)) else {
                return false;
            };
            (message.line, message.column) = start;
            message.end = message
                .end
                .map(|it| self.end(it).filter(|it| *it >= start).unwrap_or(start));
        }
        let shown = (message.line, message.column);
        for (start, end, _) in message.details.iter_mut().flat_map(|it| &mut it.labels) {
            *start = self.start(*start).unwrap_or(shown);
            *end = self.end(*end).filter(|it| *it >= *start).unwrap_or(*start);
        }
        // A fix that would replace what the program has and the component doesn't can't be applied.
        if message.fix.as_mut().is_some_and(|it| !self.fix(it)) {
            message.fix = None;
        }
        if let Some(extras) = message.extras.as_deref_mut() {
            extras.suggestions.retain_mut(|it| self.fix(&mut it.fix));
            extras.comments_apply_at = None;
        }
        true
    }
}

/// True if `message` is about Astro's own `<Fragment>`: that it isn't defined, or that one with a directive or a
/// `slot` is useless. Astro has it for what an element can't do: `<Fragment set:html={html} />` and
/// `<Fragment slot="name">`. Also true if it says that the `Astro` of `<Astro.self />` isn't defined.
fn is_about_astro_fragment(message: &LintMessage, source: &Lines) -> bool {
    let rule = match &message.rule_id {
        Some(RuleId::Known(meta)) if meta.plugin == Plugin::React => meta.name,
        _ => return false,
    };
    let rest = &source.text[source.offset((message.line, message.column)) as usize..];
    match rule {
        "jsx-no-useless-fragment" => (rest.strip_prefix(b"<Fragment"))
            .and_then(|it| it.first())
            .is_some_and(|it| is_space(*it)),
        "jsx-no-undef" => {
            rest.starts_with(b"Astro.")
                || (rest.strip_prefix(b"Fragment"))
                    .and_then(|it| it.first())
                    .is_some_and(|it| is_space(*it) || matches!(it, b'>' | b'/'))
        }
        _ => false,
    }
}

/// A script's starting position in the file.
#[derive(Copy, Clone)]
struct Origin {
    /// In bytes.
    offset: u32,
    /// The number of lines before its first line.
    lines: u32,
    /// The number of UTF-16 code units before it on its first line.
    columns: u32,
}

impl Origin {
    fn of(text: &[u8], offset: usize) -> Origin {
        let before = &text[..offset];
        let (mut lines, mut line_start, mut at) = (0, 0, 0);
        // ESLint's line breaks.
        while let Some(found) = strings::index_of_any(&before[at..], b"\r\n\xE2") {
            at += found;
            at += match &before[at..] {
                [b'\r', b'\n', ..] => 2,
                [b'\r' | b'\n', ..] => 1,
                [0xE2, 0x80, 0xA8 | 0xA9, ..] => 3,
                _ => {
                    at += 1;
                    continue;
                }
            };
            (lines, line_start) = (lines + 1, at);
        }
        Origin {
            offset: offset as u32,
            lines,
            columns: bun_core::strings::utf8_decoded_len_utf16(&before[line_start..]),
        }
    }

    fn position(self, (line, column): (u32, u32)) -> (u32, u32) {
        let columns = if line == 1 { self.columns } else { 0 };
        (line.wrapping_add(self.lines), column.wrapping_add(columns))
    }

    fn fix(self, fix: &mut Fix) {
        fix.span.start += self.offset;
        fix.span.end += self.offset;
    }

    /// Translates a message's positions from the script to the file.
    fn message(self, message: &mut LintMessage) {
        if message.line as i32 > 0 {
            (message.line, message.column) = self.position((message.line, message.column));
        }
        message.end = message.end.map(|it| self.position(it));
        for (start, end) in message
            .extras
            .iter_mut()
            .flat_map(|it| &mut it.comments_apply_at)
        {
            (*start, *end) = (self.position(*start), self.position(*end));
        }
        for (start, end, _) in message.details.iter_mut().flat_map(|it| &mut it.labels) {
            (*start, *end) = (self.position(*start), self.position(*end));
        }
        message.fixes_mut().for_each(|it| self.fix(it));
    }
}

/// Adds the result for one script to the result for its file.
fn add(all: &mut LintResult, mut result: LintResult) {
    all.messages.append(&mut result.messages);
    all.suppressed.append(&mut result.suppressed);
    all.skipped_rules.append(&mut result.skipped_rules);
    if all.status == LintStatus::Linted && matches!(result.status, LintStatus::HandedBack(_)) {
        all.status = result.status;
    }
}

impl Context<'_, '_> {
    /// Lints the scripts in `text`, which is the file at `path`.
    pub(crate) fn verify_scripts(
        &self,
        framework: Framework,
        path: &[u8],
        text: &[u8],
        config: &ResolvedConfig,
    ) -> LintResult {
        let outer = self.lint_options().rule_filter;
        self.verify_scripts_filtered(framework, path, text, config, outer)
    }

    /// Same. `outer` selects which rules run, among those that run on such a script.
    pub(crate) fn verify_scripts_filtered(
        &self,
        framework: Framework,
        path: &[u8],
        text: &[u8],
        config: &ResolvedConfig,
        outer: Option<&RuleFilter>,
    ) -> LintResult {
        if framework == Framework::Astro
            && !config.language.is_oxlint()
            && let Some(result) = self.verify_component(path, text, config, outer)
        {
            return result;
        }
        let mut all = LintResult::default();
        let scripts = scripts_of(framework, text);
        for (index, &script) in scripts.iter().enumerate() {
            let filter = |rule: &RuleId, severity: Severity| {
                runs(framework, script.kind, rule, config.language.is_oxlint())
                    && outer.is_none_or(|outer| outer(rule, severity))
            };
            let result = self.verify_script_at(path, text, config, script, &filter, index > 0);
            if matches!(result.status, LintStatus::Thrown(_)) {
                return result;
            }
            add(&mut all, result);
        }
        all
    }

    /// Lints one script of `text`, and translates the messages to positions in `text`.
    fn verify_script_at(
        &self,
        path: &[u8],
        text: &[u8],
        config: &ResolvedConfig,
        script: Script,
        filter: &RuleFilter,
        is_later: bool,
    ) -> LintResult {
        let embedded = EmbeddedScript {
            kind: script.kind,
            filter,
            is_later,
            is_classic: script.is_classic && !config.language.is_oxlint(),
        };
        let code = &text[script.start..script.end];
        let mut result = self.verify_script(path, code, config, embedded);
        let origin = Origin::of(text, script.start);
        for message in result.messages.iter_mut().chain(&mut result.suppressed) {
            origin.message(message);
        }
        result
    }

    /// Lints an Astro component: its script and its template as one program, then each `<script>`. `None` if the
    /// component can't be read that way. Then its scripts are linted on their own, which reports the syntax error if
    /// one of them has it.
    fn verify_component(
        &self,
        path: &[u8],
        text: &[u8],
        config: &ResolvedConfig,
        outer: Option<&RuleFilter>,
    ) -> Option<LintResult> {
        let (tree, _) = bun_format::astro::parser::parse(text).ok()?;
        let lowered = bun_format::astro::lower::lower(text, &tree);
        let filter = |rule: &RuleId, severity: Severity| {
            runs_on_component(rule) && outer.is_none_or(|outer| outer(rule, severity))
        };
        let embedded = EmbeddedScript {
            kind: ScriptKind::Tsx,
            filter: &filter,
            is_later: false,
            is_classic: false,
        };
        let mut all = self.verify_script(path, &lowered.text, config, embedded);
        if matches!(all.status, LintStatus::Thrown(_)) {
            return Some(all);
        }
        if all.messages.iter().any(is_parse_error) {
            return None;
        }
        let component = Component {
            lowered: &lowered,
            program: Lines::of(&lowered.text),
            source: Lines::of(text),
        };
        let keeps = |it: &mut LintMessage| {
            component.message(it) && !is_about_astro_fragment(it, &component.source)
        };
        all.messages.retain_mut(keeps);
        all.suppressed.retain_mut(keeps);
        all.line_starts = None;
        for script in &lowered.scripts {
            let filter = |rule: &RuleId, severity: Severity| {
                runs_on_astro_script(rule, script)
                    && outer.is_none_or(|outer| outer(rule, severity))
            };
            let at = Script {
                start: script.inner.start as usize,
                end: script.inner.end as usize,
                kind: ScriptKind::Ts,
                is_classic: script.is_classic,
            };
            let result = self.verify_script_at(path, text, config, at, &filter, true);
            if matches!(result.status, LintStatus::Thrown(_)) {
                return Some(result);
            }
            add(&mut all, result);
        }
        LintMessage::sort(&mut all.messages);
        Some(all)
    }
}
