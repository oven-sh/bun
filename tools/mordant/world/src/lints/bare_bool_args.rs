use std::collections::BTreeMap;

use super::bools::Cx;
use crate::bools::{Facts, Slot, Source};
use crate::ir::{Def, Expn, Span, TyKind};
use crate::{Finding, Lint, Location};

/// A function that takes two or more bools, when a call from any crate of the workspace passes
/// bare `true` / `false` for at least two of them. At `f(x, true, false)` nothing says which is
/// which, and the swapped call compiles too.
///
/// Stays quiet on a single `bool` parameter, on `extern` and trait functions, when every call
/// passes named values or at most one bare literal, and on a literal that a comment beside it
/// names (`/* force */ true`, or `true, // force` before a line break).
pub const LINT: Lint = Lint {
    name: "bare_bool_args",
    group: "naming",
    summary: "several bool parameters filled with bare literals at a call site",
};

pub(super) fn check(cx: &Cx<'_>, found: &mut BTreeMap<Location, Finding>) {
    let world = cx.world;
    let mut params: BTreeMap<Def, BTreeMap<u32, &Facts>> = BTreeMap::new();
    for (&slot, facts) in &cx.bools.slots {
        if let (Slot::Param(def, local), TyKind::Bool) = (slot, world.ty(facts.ty))
            && !facts.is_dictated
            && (world.func(def)).is_some_and(|it| it.declared_by.or(it.parent).is_none())
        {
            params.entry(def).or_default().insert(local, facts);
        }
    }
    for (def, params) in params.iter().filter(|it| it.1.len() > 1) {
        let mut literals: BTreeMap<Span, usize> = BTreeMap::new();
        for &(source, at) in params.values().flat_map(|it| &it.sources) {
            *literals.entry(at).or_default() += usize::from(matches!(source, Source::Literal(_)));
        }
        let as_written = |(&at, &count): (&Span, &usize)| {
            let text = (count > 1 && at.expn == Expn::default()).then(|| world.source(at));
            let mut args = arguments(&text??);
            // The receiver of a method call is not between the parentheses.
            let before = world.func(*def)?.inputs.len().checked_sub(args.len())?;
            for (local, arg) in (1 + before as u32..).zip(&mut args) {
                if !params.contains_key(&local) {
                    *arg = "..";
                }
            }
            let bare = args.iter().filter(|&&it| it != "..").count();
            args.dedup_by(|a, b| *a == ".." && a == b);
            (bare > 1).then(|| (world.location(at), args.join(", ")))
        };
        let mut bare = Vec::from_iter(literals.iter().filter_map(as_written));
        bare.sort();
        let mut names = Vec::from_iter(params.values().map(|it| world.str(it.name)));
        let (Some((first, written)), Some(last)) = (bare.first(), names.pop()) else {
            continue;
        };
        let (name, params) = (
            world.name(*def),
            format!("`{}` and `{last}`", names.join("`, `")),
        );
        let which = if names.len() == 1 {
            "both"
        } else {
            "at least two of them"
        };
        let (k, n) = (bare.len(), literals.len());
        let pass = if k == 1 { "passes" } else { "pass" };
        let at = world.location(world.def(*def).span);
        found.entry(at.clone()).or_insert(Finding {
            lint: LINT.name,
            at,
            message: format!(
                "`{name}` takes bools {params}, and {k} of its {n} calls {pass} bare `true`/`false` for {which}. At `{name}({written})` nothing says which is which"
            ),
            notes: vec![(first.clone(), "one of those calls".into())],
            help: format!(
                "give {params} a two-variant enum each, or an options struct, so every call names what it sets"
            ),
        });
    }
}

/// The arguments of the call that ends the text: `true`, `false`, or `..` for anything else,
/// which includes a literal with a comment.
fn arguments(call: &str) -> Vec<&'static str> {
    let mut args = vec![String::new()];
    let (mut depth, mut rest, mut is_on_line_of_comma) = (0, call, false);
    while let Some(first) = rest.chars().next() {
        let through = |end: &str| {
            rest[1..]
                .find(end)
                .map_or(rest.len(), |it| it + 1 + end.len())
        };
        let is_comment = rest.starts_with("//") || rest.starts_with("/*");
        let so_far = (args.last()).map(|it| it.trim_start_matches(['(', ',', '&', '#']));
        let starts = depth == 1 && matches!(so_far, Some("" | "mut" | "move" | "mutmove"));
        let len = match rest.as_bytes() {
            [b'|', ..] if starts => through("|"),
            [b'<', ..] if starts => generics_len(rest),
            [b':', b':', b'<', ..] => generics_len(rest),
            [b'/', b'/', ..] => through("\n"),
            [b'/', b'*', ..] => through("*/"),
            [b'\\', next, ..] | [b'\'', next, b'\'', ..] if next.is_ascii() => 2,
            _ => string_len(rest).unwrap_or(first.len_utf8()),
        };
        let (token, after) = rest.split_at(len);
        let ends_line = token.ends_with('\n') || after.trim_start_matches(' ').starts_with('\n');
        match first {
            _ if is_comment => {
                let back = 1 + usize::from(is_on_line_of_comma && ends_line);
                let named = args.len().saturating_sub(back);
                args[named].push('#');
            }
            '(' | '[' | '{' if len == 1 => {
                if depth == 0 {
                    args = vec![String::new()];
                }
                depth += 1;
            }
            ')' | ']' | '}' => depth -= 1,
            ',' if depth == 1 => args.push(String::new()),
            _ => {}
        }
        let is_code = !is_comment && !first.is_whitespace();
        if let Some(arg) = args.last_mut().filter(|_| is_code && depth > 0) {
            arg.push_str(token);
        }
        is_on_line_of_comma =
            first == ',' || is_on_line_of_comma && !is_code && !token.ends_with('\n');
        rest = after;
    }
    let word = |arg: &String| match arg.trim_start_matches(['(', ',']) {
        "" => None,
        "true" => Some("true"),
        "false" => Some("false"),
        _ => Some(".."),
    };
    args.iter().filter_map(word).collect()
}

/// Through the `>` that closes the first `<`.
fn generics_len(text: &str) -> usize {
    let mut depth = 0;
    let closes = |&(at, it): &(usize, char)| {
        let is_close = it == '>' && !text[..at].ends_with('-');
        depth += i32::from(it == '<') - i32::from(is_close);
        is_close && depth == 0
    };
    (text.char_indices().find(closes)).map_or(text.len(), |it| it.0 + 1)
}

/// The length of the string literal that starts the text, after its `b` or `c`.
fn string_len(text: &str) -> Option<usize> {
    let raw = text.strip_prefix('r').map(|it| it.trim_start_matches('#'));
    let body = raw.unwrap_or(text).strip_prefix('"')?;
    let after = match raw {
        Some(raw) => (body.split_once(&format!("\"{}", &text[1..text.len() - raw.len()])))?.1,
        None => {
            let mut is_escaped = false;
            let ends = |it| {
                let ends = it == '"' && !is_escaped;
                is_escaped = it == '\\' && !is_escaped;
                ends
            };
            body.split_once(ends)?.1
        }
    };
    Some(text.len() - after.len())
}

#[test]
fn strings_are_skipped_whole() {
    let all = [
        r###"r#"a"b"#"###,
        r#"r"\""#,
        r#"b"\",""#,
        r###"br##"a"#,"##"###,
    ];
    for it in all {
        assert_eq!(
            arguments(&format!("f(true, {it}, false)")),
            ["true", "..", "false"]
        );
    }
}

#[test]
fn comments_name_literals() {
    assert_eq!(
        arguments("a.b(c).d(true, \"x,)\", false)"),
        ["true", "..", "false"]
    );
    assert_eq!(
        arguments("f(')', /* a */ true, false,\n)"),
        ["..", "..", "false"]
    );
    assert_eq!(
        arguments("f(\n true, // a\n false,\n // b\n true)"),
        ["..", "false", ".."]
    );
    assert_eq!(
        arguments("f(g(true, false), true /* a */, false)"),
        ["..", "..", "false"]
    );
}

#[test]
fn only_a_comma_between_arguments_separates_them() {
    let three = ["..", "true", "false"];
    assert_eq!(arguments("f(|a, b| a | b, true, false)"), three);
    assert_eq!(arguments("f(&mut move |a, b| a, true, false)"), three);
    assert_eq!(
        arguments("f(M::<fn() -> K, V<A, B>>::new(), true, false)"),
        three
    );
    assert_eq!(arguments("f(<M<K, V>>::new(), true, false)"), three);
    assert_eq!(arguments("x.f::<A, B>(a < b, true, false)"), three);
}
