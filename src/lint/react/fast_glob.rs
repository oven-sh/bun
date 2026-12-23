//! `globSync(pattern, { onlyDirectories: true })` of fast-glob 3.3.1, which `@next/eslint-plugin-next` calls with
//! `settings.next.rootDir`: the parts of fast-glob, of micromatch's `braces`, of picomatch 2.3.2's `parse` and `scan`
//! and of glob-parent that it takes for the patterns that can be matched exactly as they do. Each function keeps
//! upstream's name.

use bun_core::strings;
use bun_lint::modules::Modules;
use bun_lint::paths::{self, PathKind, Style};
use bun_lint::prelude::*;
use std::rc::Rc;
use std::sync::LazyLock;

/// Linux resolves a path through this many links.
const MAX_SYMBOLIC_LINKS: u32 = 40;

/// fast-glob's `DOUBLE_SLASH_RE`
static DOUBLE_SLASHES: LazyLock<Regex> = LazyLock::new(|| Regex::literal(r"/(?!^)\/{2,}/g"));

/// picomatch's `STAR`, the globstar it makes without `dot`, `NO_DOT`, `NO_DOT_SLASH` and `ONE_CHAR`.
const STAR: &[u8] = b"[^/]*?";
const GLOBSTAR: &[u8] = br"(?:(?:(?!(?:^|\/)\.).)*?)";
const NO_DOT: &[u8] = br"(?!\.)";
const NO_DOT_SLASH: &[u8] = br"(?!\.{0,1}(?:\/|$))";
const ONE_CHAR: &[u8] = b"(?=.)";

/// `processRootDir`: fast-glob 3.3.1's `globSync(rootDir, { onlyDirectories: true })` from the working directory.
///
/// A pattern has what fast-glob finds for it, or nothing. It has nothing if the braces aren't lists that
/// [`expand_braces`] expands as micromatch does, or if a pattern they expand to has a character outside of
/// [`is_exact`], as an extglob or a negation has. Then the rule reports fewer links than the package, never another.
///
/// Only what's in a root is ever read, so a pattern without wildcards that matches itself is its own result, whether
/// or not there's such a directory.
pub(crate) fn process_root_dir(modules: &dyn Modules, root_dir: &[u8], roots: &mut Vec<Vec<u8>>) {
    let mut pattern = root_dir.to_vec();
    for byte in &mut pattern {
        if *byte == b'\\' {
            *byte = b'/';
        }
    }
    let Some(expanded) = expand_braces(&pattern) else {
        return;
    };
    let patterns: Vec<_> = expanded
        .iter()
        .filter(|it| !it.is_empty())
        .map(|it| DOUBLE_SLASHES.replace(it, b"/"))
        .collect();
    if !patterns.iter().all(|it| is_exact(it)) {
        return;
    }
    // fast-glob's `generate`: the tasks of the patterns without wildcards, then those of the others.
    for is_dynamic_task in [false, true] {
        let positive = || {
            patterns
                .iter()
                .map(|it| &it[..])
                .filter(|it| is_dynamic(it) == is_dynamic_task)
        };
        let is_outside =
            |pattern: &&[u8]| pattern.starts_with(b"..") || pattern.starts_with(b"./..");
        let mut tasks = by_base(positive().filter(is_outside));
        let inside = by_base(positive().filter(|it| !is_outside(it)));
        // One task reads the working directory for all of them if one of them has to.
        match inside.iter().any(|it| it.0 == b".") {
            true => tasks.push((
                b".".to_vec(),
                positive().filter(|it| !is_outside(it)).collect(),
            )),
            false => tasks.extend(inside),
        }
        for (parent, patterns) in tasks {
            let globs: Vec<Glob> = patterns.iter().map(|it| Glob::new(it)).collect();
            if !is_dynamic_task {
                let matching = patterns
                    .iter()
                    .filter(|it| is_matched(&globs, without_dot_slash(it)));
                roots.extend(matching.map(|it| it.to_vec()));
                continue;
            }
            // fast-glob spells a path with the base of its task: `../a/b` for `../a/*`.
            let spelled = if parent == b"." {
                Vec::new()
            } else {
                parent.clone()
            };
            let start = paths::resolve(modules.cwd(), &parent);
            let trail = Rc::new(Trail {
                before: Vec::new(),
                start: start.clone(),
            });
            let mut pending = vec![(start, spelled, 0, trail)];
            while let Some((directory, spelled, links, trail)) = pending.pop() {
                for entry in modules.read_directory(&directory) {
                    let links = links + u32::from(entry.link.is_some());
                    if entry.kind != PathKind::Directory || links > MAX_SYMBOLIC_LINKS {
                        continue;
                    }
                    let (path, trail) = match entry.link {
                        // fast-glob goes around until the system refuses the path, and finds each directory again
                        // under a longer name. With two links that's 2^40 directories.
                        Some(led_to) if trail.has(&directory, &led_to) => continue,
                        Some(led_to) => {
                            let mut before = trail.before.clone();
                            before.push((trail.start.clone(), directory.clone()));
                            let start = led_to.clone();
                            (led_to, Rc::new(Trail { before, start }))
                        }
                        None => (paths::join(&directory, &entry.name), Rc::clone(&trail)),
                    };
                    let spelled = match spelled.is_empty() {
                        true => entry.name,
                        false => paths::join(&spelled, &entry.name),
                    };
                    let tested = without_dot_slash(&spelled);
                    if is_matched(&globs, tested) {
                        roots.push(spelled.clone());
                    }
                    if may_match_inside(&globs, tested) {
                        pending.push((path, spelled, links, trail));
                    }
                }
            }
        }
    }
}

/// The directories that a walk has come through to where it is, by their real paths.
struct Trail {
    /// For each link that it followed: where it was when it started or followed the link before, and the directory
    /// that has the link. It came through all from the one to the other.
    before: Vec<(Vec<u8>, Vec<u8>)>,
    /// Where it was after the last link, or where it started.
    start: Vec<u8>,
}

impl Trail {
    /// Whether a walk that is in `directory` has come through `led_to`, which a link there leads to.
    fn has(&self, directory: &[u8], led_to: &[u8]) -> bool {
        let is_between = |from: &[u8], to: &[u8]| {
            paths::is_at_or_inside(from, led_to) && paths::is_at_or_inside(led_to, to)
        };
        is_between(&self.start, directory) || self.before.iter().any(|it| is_between(&it.0, &it.1))
    }
}

/// fast-glob's `removeLeadingDotSegment`
fn without_dot_slash(path: &[u8]) -> &[u8] {
    path.strip_prefix(b"./").unwrap_or(path)
}

/// fast-glob's `groupPatternsByBaseDirectory`
fn by_base<'p>(patterns: impl Iterator<Item = &'p [u8]>) -> Vec<(Vec<u8>, Vec<&'p [u8]>)> {
    let mut groups: Vec<(Vec<u8>, Vec<&[u8]>)> = Vec::new();
    for pattern in patterns {
        let base = glob_parent(pattern);
        match groups.iter_mut().find(|it| it.0 == base) {
            Some(group) => group.1.push(pattern),
            None => groups.push((base, vec![pattern])),
        }
    }
    groups
}

/// micromatch's `braces(pattern, { expand: true, nodupes: true })`, with the texts it has twice, for lists like
/// `{a,b{c,}}`. `None` for what the package expands in a way of its own: a range, a group without a comma, a quote,
/// a parenthesis, a `$`, a class that [`has_plain_classes`] refuses.
fn expand_braces(pattern: &[u8]) -> Option<Vec<Vec<u8>>> {
    let open = strings::index_of_char_usize(pattern, b'{');
    let has_braces = open.is_some_and(|open| strings::contains_char(&pattern[open..], b'}'));
    if !has_braces || pattern.len() < 3 {
        return Some(vec![pattern.to_vec()]);
    }
    let is_read_another_way = strings::index_of_any(pattern, b"\"'`()$\\").is_some()
        || ["\u{a0}", "\u{feff}"]
            .iter()
            .any(|it| strings::contains(pattern, it.as_bytes()));
    if is_read_another_way || !has_plain_classes(pattern) {
        return None;
    }
    let mut rest = pattern;
    brace_texts(&mut rest, 0)
}

/// The texts of the pattern `rest`, or with a `depth` those of the alternatives of a group up to its `}`.
fn brace_texts(rest: &mut &[u8], depth: u32) -> Option<Vec<Vec<u8>>> {
    const MAX_DEPTH: u32 = 32;
    const MAX_TEXTS: usize = 1024;
    let (mut alternatives, mut texts, mut has_comma) = (Vec::new(), vec![Vec::new()], false);
    loop {
        let Some((&byte, after)) = rest.split_first() else {
            return (depth == 0).then_some(texts);
        };
        match byte {
            b'}' if depth > 0 && has_comma => {
                *rest = after;
                alternatives.append(&mut texts);
                return Some(alternatives);
            }
            b'}' => return None,
            b',' if depth > 0 => {
                has_comma = true;
                alternatives.append(&mut texts);
                texts.push(Vec::new());
            }
            b'{' if depth < MAX_DEPTH => {
                *rest = after;
                let inner = brace_texts(rest, depth + 1)?;
                if texts.len() * inner.len() > MAX_TEXTS {
                    return None;
                }
                texts = texts
                    .iter()
                    .flat_map(|text| inner.iter().map(move |it| [&text[..], it].concat()))
                    .collect();
                continue;
            }
            b'{' => return None,
            // The package looks for a range like `{1..3}` in a group until its first comma.
            b'.' if depth > 0 && !has_comma && after.starts_with(b".") => return None,
            _ => texts.iter_mut().for_each(|text| text.push(byte)),
        }
        *rest = after;
    }
}

/// Whether every character of `pattern`, which has no braces to expand, means to [`Glob`] what it means to picomatch,
/// glob-parent and fast-glob: itself, or it's `/`, `*`, `**`, `?` or in a class that [`has_plain_classes`] accepts.
fn is_exact(pattern: &[u8]) -> bool {
    // For three stars picomatch builds its source anew from what the tokens kept.
    strings::index_of_any(pattern, b"\"(){}|\\!").is_none()
        && !pattern.iter().any(u8::is_ascii_control)
        && !strings::contains(pattern, b"***")
        && has_plain_classes(pattern)
}

/// Whether each `[` of `pattern` starts a class of letters, digits and ranges of them, like `[a-z0]`, and each `]`
/// ends one.
fn has_plain_classes(pattern: &[u8]) -> bool {
    let mut rest = pattern;
    while let Some(open) = strings::index_of_any(rest, b"[]") {
        let after = &rest[open + 1..];
        let Some(len) = strings::index_of_char_usize(after, b']').filter(|_| rest[open] == b'[')
        else {
            return false;
        };
        let is_alphanumeric =
            |at: usize| after[..len].get(at).is_some_and(u8::is_ascii_alphanumeric);
        let is_member = |at: usize| match is_alphanumeric(at) {
            true => true,
            false => {
                after[at] == b'-' && at > 0 && is_alphanumeric(at - 1) && is_alphanumeric(at + 1)
            }
        };
        if len == 0 || !(0..len).all(is_member) {
            return false;
        }
        rest = &after[len + 1..];
    }
    true
}

/// fast-glob's `isDynamicPattern`, for a pattern that [`is_exact`].
fn is_dynamic(pattern: &[u8]) -> bool {
    strings::index_of_any(pattern, b"*?[").is_some()
}

/// glob-parent, for a pattern that [`is_exact`].
fn glob_parent(pattern: &[u8]) -> Vec<u8> {
    // is-glob: a `*`, a class, or a `?` after one of `].+)`.
    let is_globby = |text: &[u8]| {
        strings::index_of_any(text, b"*[").is_some()
            || strings::contains(text, b".?")
            || strings::contains(text, b"+?")
    };
    let text = [pattern, b"a"].concat();
    let mut parent = paths::dirname_as(Style::Posix, &text);
    while is_globby(parent) {
        parent = paths::dirname_as(Style::Posix, parent);
    }
    parent.to_vec()
}

/// A pattern of a task of fast-glob: what its entry filter and its deep filter ask of a path.
struct Glob {
    regex: Option<Regex>,
    /// fast-glob's `getPatternParts`
    segments: Vec<Segment>,
    /// How many segments come before the first with a `**`.
    section: Option<usize>,
}

enum Segment {
    Static(Vec<u8>),
    Dynamic(Option<Regex>),
}

impl Glob {
    fn new(pattern: &[u8]) -> Glob {
        let parts = pattern_parts(pattern);
        let segment = |part: &&[u8]| match is_dynamic(part) {
            true => Segment::Dynamic(make_re(part)),
            false => Segment::Static(part.to_vec()),
        };
        Glob {
            regex: make_re(pattern),
            segments: parts.iter().map(segment).collect(),
            section: parts.iter().position(|it| strings::contains(it, b"**")),
        }
    }
}

/// fast-glob's `EntryFilter`, for a directory at `path`.
fn is_matched(globs: &[Glob], path: &[u8]) -> bool {
    let test = |path: &[u8]| {
        globs
            .iter()
            .any(|it| it.regex.as_ref().is_some_and(|regex| regex.test(path)))
    };
    test(path) || test(&[path, b"/"].concat())
}

/// fast-glob's `PartialMatcher.match`: whether its deep filter lets the walk into the directory at `path`.
fn may_match_inside(globs: &[Glob], path: &[u8]) -> bool {
    let levels = strings::split(path, b"/").count();
    globs.iter().any(|glob| match glob.section {
        None if glob.segments.len() <= levels => false,
        Some(section) if levels > section => true,
        _ => strings::split(path, b"/")
            .zip(&glob.segments)
            .all(|(part, segment)| match segment {
                Segment::Static(text) => part == &text[..],
                Segment::Dynamic(regex) => regex.as_ref().is_some_and(|it| it.test(part)),
            }),
    })
}

/// fast-glob's `getPatternParts`, for a pattern that [`is_exact`]: the `parts` of picomatch's `scan`.
fn pattern_parts(pattern: &[u8]) -> Vec<&[u8]> {
    // `scan` skips each `./` at the start until it has seen a wildcard.
    let (mut slashes, mut start, mut has_wildcard) = (Vec::new(), 0, false);
    for (at, &byte) in pattern.iter().enumerate() {
        match byte {
            b'/' => {
                slashes.push(at);
                if !has_wildcard && at == start + 1 && pattern.get(start) == Some(&b'.') {
                    start += 2;
                }
            }
            b'*' | b'?' | b'[' => has_wildcard = true,
            _ => {}
        }
    }
    let mut parts = Vec::new();
    // `scan` takes a slash at 0 for none.
    let mut previous = None;
    for (nth, &slash) in slashes.iter().enumerate() {
        let part = pattern
            .get(previous.map_or(start, |it: usize| it + 1)..slash)
            .unwrap_or_default();
        if nth != 0 || !part.is_empty() {
            parts.push(part);
        }
        previous = Some(slash).filter(|it| *it != 0);
    }
    if let Some(rest) = previous
        .and_then(|it| pattern.get(it + 1..))
        .filter(|it| !it.is_empty())
    {
        parts.push(rest);
    }
    if parts.is_empty() {
        parts.push(pattern);
    }
    if let Some(first) = parts.first_mut()
        && let Some(name) = first.strip_prefix(b"/")
    {
        *first = name;
        parts.insert(0, b"");
    }
    parts
}

/// `micromatch.makeRe(pattern, options)` with fast-glob's options, for a pattern that [`is_exact`]. `None` matches
/// nothing, as the `/$^/` that picomatch makes of a source that is no regular expression.
fn make_re(pattern: &[u8]) -> Option<Regex> {
    let fast = matches!(pattern.first(), Some(b'.' | b'*'))
        .then(|| fastpath(pattern))
        .flatten();
    let output = fast.unwrap_or_else(|| parse(pattern));
    Regex::from_bytes(&[b"^(?:", &output[..], b")$"].concat(), b"").ok()
}

/// picomatch's `REPLACEMENTS`, without the `***` that [`is_exact`] refuses.
fn replacement(input: &[u8]) -> &[u8] {
    if matches!(input, b"**/**" | b"**/**/**") {
        b"**"
    } else {
        input
    }
}

/// picomatch's `parse.fastpaths`
fn fastpath(input: &[u8]) -> Option<Vec<u8>> {
    let text = without_dot_slash(replacement(input));
    let globstar_slash: &[u8] = &[b"(?:", NO_DOT, GLOBSTAR, br"\/)?"].concat();
    // One of eight patterns, and then extensions like `.js`: `/^(.*?)\.(\w+)$/`.
    let mut glob = text;
    let mut source = loop {
        break match glob {
            b"*" => [NO_DOT, ONE_CHAR, STAR].concat(),
            b".*" => [br"\.", ONE_CHAR, STAR].concat(),
            b"*.*" => [NO_DOT, STAR, br"\.", ONE_CHAR, STAR].concat(),
            b"*/*" => [NO_DOT, STAR, br"\/", ONE_CHAR, NO_DOT, STAR].concat(),
            b"**" => [NO_DOT, GLOBSTAR].concat(),
            b"**/*" => [globstar_slash, NO_DOT, ONE_CHAR, STAR].concat(),
            b"**/*.*" => [globstar_slash, NO_DOT, STAR, br"\.", ONE_CHAR, STAR].concat(),
            b"**/.*" => [globstar_slash, br"\.", ONE_CHAR, STAR].concat(),
            _ => {
                let (before, extension) = strings::rsplit_once_char(glob, b'.')?;
                let is_word = |byte: &u8| byte.is_ascii_alphanumeric() || *byte == b'_';
                if extension.is_empty() || !extension.iter().all(is_word) {
                    return None;
                }
                glob = before;
                continue;
            }
        };
    };
    for extension in strings::split(text.get(glob.len()..)?, b".").skip(1) {
        source.extend_from_slice(br"\.");
        source.extend_from_slice(extension);
    }
    source.extend_from_slice(br"\/?");
    Some(source)
}

/// A token of picomatch's `parse`, as far as a later one looks at it.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Token {
    Bos,
    Slash,
    /// A `.` at the start of a segment.
    Dot,
    Star,
    Globstar,
    Bracket,
    Text,
    Other,
}

/// The state of picomatch's `parse`. Each token has what it added to the output, which a later one takes back or
/// adds to.
struct Parsed {
    tokens: Vec<(Token, Vec<u8>)>,
    output: Vec<u8>,
}

impl Parsed {
    /// picomatch's `push`: a `**` that something else than a `/` follows is a `*`.
    fn push(&mut self, token: Token, added: &[u8]) {
        if let Some(last) = self.tokens.last_mut() {
            if last.0 == Token::Globstar && token != Token::Slash {
                self.output
                    .truncate(self.output.len().saturating_sub(last.1.len()));
                *last = (Token::Star, STAR.to_vec());
                self.output.extend_from_slice(STAR);
            }
            if last.0 == Token::Text && token == Token::Text {
                self.output.extend_from_slice(added);
                return;
            }
        }
        self.output.extend_from_slice(added);
        self.tokens.push((token, added.to_vec()));
    }

    /// Adds to the output and to what the last token added to it.
    fn append(&mut self, added: &[u8]) {
        self.output.extend_from_slice(added);
        if let Some((_, last)) = self.tokens.last_mut() {
            last.extend_from_slice(added);
        }
    }

    /// The kind of the last token, of the one before it with 2, and so on.
    fn kind(&self, back: usize) -> Option<Token> {
        let at = self.tokens.len().checked_sub(back)?;
        self.tokens.get(at).map(|it| it.0)
    }
}

/// picomatch's `parse` with fast-glob's options, for a pattern that [`is_exact`]: the `output` of its state.
fn parse(input: &[u8]) -> Vec<u8> {
    let input = without_dot_slash(replacement(input));
    if !input.starts_with(b"*") && strings::index_of_any(input, b"/[").is_none() {
        return parse_segment(input);
    }
    let mut parsed = Parsed {
        tokens: vec![(Token::Bos, Vec::new())],
        output: Vec::new(),
    };
    let (mut at, mut start, mut is_in_class) = (0, 0, false);
    while let Some(&byte) = input.get(at) {
        let index = at;
        at += 1;
        let last = parsed.kind(1);
        let is_at_start = matches!(last, Some(Token::Bos | Token::Slash));
        match byte {
            b']' => {
                is_in_class = false;
                let Parsed { tokens, output } = &mut parsed;
                let Some((_, class)) = tokens.last_mut() else {
                    continue;
                };
                // A class without a character that is special in a regular expression also matches its own text.
                if strings::contains_char(class, b'-') {
                    class.push(b']');
                    output.push(b']');
                } else {
                    output.truncate(output.len().saturating_sub(class.len()));
                    *class = [br"(?:\", &class[..], br"\]|", &class[..], b"])"].concat();
                    output.extend_from_slice(class);
                }
            }
            _ if is_in_class => parsed.append(&[byte]),
            b'[' => {
                is_in_class = true;
                parsed.push(Token::Bracket, b"[");
            }
            // `./` at the start isn't part of the pattern.
            b'/' if last == Some(Token::Dot) && index == start + 1 => {
                start = at;
                parsed.output.clear();
                parsed.tokens.pop();
            }
            b'/' => parsed.push(Token::Slash, br"\/"),
            b'.' if is_at_start => parsed.push(Token::Dot, br"\."),
            b'.' => parsed.push(Token::Text, br"\."),
            b'?' if is_at_start => parsed.push(Token::Other, br"[^.\/]"),
            b'?' => parsed.push(Token::Other, b"[^/]"),
            // After a class it's the quantifier.
            b'+' if last == Some(Token::Bracket) => parsed.push(Token::Other, b"+"),
            b'+' => parsed.push(Token::Other, br"\+"),
            b',' => parsed.push(Token::Other, b","),
            b'@' => parsed.push(Token::Text, b"@"),
            b'*' if last != Some(Token::Star) => {
                if index == start || matches!(last, Some(Token::Slash | Token::Dot)) {
                    parsed.append(if last == Some(Token::Dot) {
                        NO_DOT_SLASH
                    } else {
                        NO_DOT
                    });
                    if input.get(at) != Some(&b'*') {
                        parsed.append(ONE_CHAR);
                    }
                }
                parsed.push(Token::Star, STAR);
            }
            // The second `*`.
            b'*' => {
                let (prior, before) = (parsed.kind(2), parsed.kind(3));
                if !matches!(prior, Some(Token::Slash | Token::Bos)) {
                    parsed.push(Token::Star, b"");
                    continue;
                }
                // `/**` once more, before a `/` or the end, adds nothing.
                while input.get(at..).is_some_and(|rest| rest.starts_with(b"/**"))
                    && matches!(input.get(at + 3), None | Some(b'/'))
                {
                    at += 3;
                }
                let is_end = at == input.len();
                let is_before_slash = input.get(at) == Some(&b'/');
                let is_after_segment = prior == Some(Token::Slash) && before != Some(Token::Bos);
                let is_after_star = matches!(before, Some(Token::Star | Token::Globstar));
                let Parsed { tokens, output } = &mut parsed;
                let [.., (_, slash), (star, star_output)] = &mut tokens[..] else {
                    continue;
                };
                *star = Token::Globstar;
                if prior == Some(Token::Bos) && is_end {
                    *star_output = GLOBSTAR.to_vec();
                    output.clone_from(star_output);
                } else if is_after_segment && (is_before_slash || (is_end && !is_after_star)) {
                    output.truncate(output.len().saturating_sub(slash.len() + star_output.len()));
                    *slash = [b"(?:", &slash[..]].concat();
                    *star_output = match is_before_slash {
                        true if input.get(at + 1).is_some() => [GLOBSTAR, br"\/|\/|$)"].concat(),
                        true => [GLOBSTAR, br"\/|\/)"].concat(),
                        false => [GLOBSTAR, b"|$)"].concat(),
                    };
                    output.extend_from_slice(slash);
                    output.extend_from_slice(star_output);
                } else if prior == Some(Token::Bos) && is_before_slash {
                    *star_output = [br"(?:^|\/|", GLOBSTAR, br"\/)"].concat();
                    output.clone_from(star_output);
                } else {
                    output.truncate(output.len().saturating_sub(star_output.len()));
                    *star_output = GLOBSTAR.to_vec();
                    output.extend_from_slice(GLOBSTAR);
                    continue;
                }
                // The `/` after it is part of what the `**` added.
                if is_before_slash {
                    at += 1;
                    parsed.push(Token::Slash, b"");
                }
            }
            _ => {
                let rest = input.get(at..).unwrap_or_default();
                let len = strings::index_of_any(rest, b"@![].,$*+?^{}()|\\/").unwrap_or(rest.len());
                let escape: &[u8] = if matches!(byte, b'$' | b'^') {
                    b"\\"
                } else {
                    b""
                };
                at += len;
                parsed.push(Token::Text, &[escape, &[byte], &rest[..len]].concat());
            }
        }
    }
    if matches!(parsed.kind(1), Some(Token::Star | Token::Bracket)) {
        parsed.output.extend_from_slice(br"\/?");
    }
    parsed.output
}

/// What picomatch's `parse` makes of a pattern without a `/` or a class that doesn't start with a `*`, which it
/// doesn't read token by token: each run of one character that is no letter, digit or `_` is escaped once.
fn parse_segment(input: &[u8]) -> Vec<u8> {
    let mut output = b"^(?:".to_vec();
    let mut at = 0;
    while let Some(&byte) = input.get(at) {
        if byte.is_ascii_alphanumeric() || byte == b'_' || !byte.is_ascii() {
            output.push(byte);
            at += 1;
            continue;
        }
        let rest = input.get(at..).unwrap_or_default();
        let run = rest.iter().take_while(|it| **it == byte).count();
        match byte {
            b'*' => output.extend_from_slice(STAR),
            b'.' => output.extend_from_slice(&br"\.".repeat(run)),
            b'?' => {
                let first: &[u8] = if at == 0 { br"[^.\/]" } else { b"[^/]" };
                output.extend_from_slice(&[first, &b"[^/]".repeat(run - 1)].concat());
            }
            _ => {
                output.push(b'\\');
                output.extend_from_slice(&rest[..run]);
            }
        }
        at += run;
    }
    output.extend_from_slice(b")$");
    output
}
