use bstr::BString;
use bun_core::strings;
use bun_sema_standalone as _;

use super::*;
use crate::report::testing::outline_of;

/// The answers for each place that has a `$` in front of its name.
fn answers<T>(text: &str, question: impl Fn(&Outline, u32) -> T) -> Vec<T> {
    let outline = outline_of(text, &[]);
    let places = (0..).zip(text.bytes()).filter(|&(_, byte)| byte == b'$');
    places.map(|(at, _)| question(&outline, at)).collect()
}

#[test]
fn scope_is_the_innermost_loop_or_function() {
    let text = "$a; for (const $b of $c) { $d; while ($e) $f; () => $g; } function h() { $i }";
    let scopes = answers(text, Outline::scope_of);
    let [a, b, c, d, e, f, g, i] = scopes[..] else {
        panic!("{scopes:?}");
    };
    assert_eq!((a, c), (None, None));
    assert_eq!((b, e), (d, f));
    let mut distinct = vec![b, e, g, i, None];
    distinct.sort_unstable();
    distinct.dedup();
    assert_eq!(distinct.len(), 5);
}

#[test]
fn entry_of_a_loop_belongs_to_the_scope_around_it() {
    let text =
        "for (;;) { $a; for (let b = $c; $d; $e) {} for (f in $g) $h; for (i of [{ $j }]); }";
    let scopes = answers(text, Outline::scope_of);
    let is_outer: Vec<bool> = scopes.iter().map(|&it| it == scopes[0]).collect();
    assert_eq!(is_outer, [true, true, false, false, true, false, true]);
}

#[test]
fn scope_holds_the_places_of_the_scopes_in_it() {
    let text = "$a; do { $b; for (c of $d) () => $e; } while ($f); for (g of $h) $i;";
    let scope = answers(text, Outline::scope_of)[1].expect("a loop");
    assert_eq!(
        answers(text, |outline, at| outline.is_in_scope(at, scope)),
        [false, true, true, true, true, false, false]
    );
}

#[test]
fn function_called_where_it_is_written_runs_with_the_top_level() {
    let once = [
        "(() => $a)()",
        "(async function () { $a })()",
        "(function () { (() => $a)() }).call(this)",
        "class A { static b = $a }",
        "class A { static { $a } }",
        "(() => { class A { [$a]() {} } })()",
    ];
    let maybe_more = [
        "$a",
        "(function again() { $a })()",
        "run(() => $a)",
        "for (;;) (() => $a)()",
        "function b() { (() => $a)() }",
        "(() => { for (;;) $a })()",
        "class A { b = $a }",
        "class A { static b = () => $a }",
        "class A { static b() { $a } }",
        "function b() { class A { static { $a } } }",
    ];
    for (texts, expected) in [(&once[..], true), (&maybe_more[..], false)] {
        for text in texts {
            let found = answers(text, Outline::runs_with_top_level);
            assert_eq!(found, [expected], "{text}");
        }
    }
}

#[test]
fn module_inside_a_bundle_has_a_top_level_too() {
    let text = "wrap({ a() { (() => b)() } })";
    let place = strings::index_of_char_usize(text.as_bytes(), b'b').expect("a place") as u32;
    let runs_once = |modules| outline_of(text, modules).runs_with_top_level(place);
    assert!(!runs_once(&[]));
    assert!(runs_once(&[FnId(0), FnId(1)]));
}

#[test]
fn copy_ends_at_a_function() {
    let text =
        "f($a.b); ({ c: $d.e, f() { $g.h } }); new I($j.k, () => $l.m); new $n.O(); Number($p.q)";
    assert_eq!(
        answers(text, Outline::is_copied),
        [false, true, false, true, false, false, true]
    );
}

#[test]
fn head_of_a_loop_ends_before_its_subject() {
    use LoopHead::{Awaits, OverNewValue, OverVariable, OverVariableAgain};
    let text = "for await (const $a of $b) $c; for (const $d in e);";
    assert_eq!(
        answers(text, Outline::loop_head_at),
        [Some(Awaits), None, None, None]
    );
    let text = "for ($a of b) { for ($c of d.e); for ($f of g()); () => { for ($h of i); } }";
    assert_eq!(
        answers(text, Outline::loop_head_at),
        [OverVariable, OverVariableAgain, OverNewValue, OverVariable].map(Some)
    );
}

#[test]
fn handler_is_the_clause_behind_try() {
    let text = "try { $a } catch ($b) { $c; () => $d } finally { $e } try {} catch { $f }";
    let error = strings::index_of(text.as_bytes(), b"$b").expect("a place") as u32;
    assert_eq!(
        answers(text, |outline, at| outline.is_in_handler_of(at, error)),
        [false, true, true, true, false, false]
    );
    assert_eq!(
        answers(text, |outline, at| outline.is_in_handler_of(at, at)),
        [false, true, true, true, false, true]
    );
}

#[test]
fn conversion_for_an_operator_is_no_copy() {
    let text = "a += Number($b.c); a * Number($d.e); f(Number($g.h) || 0); i = String($j.k)";
    assert_eq!(
        answers(text, Outline::is_copied),
        [false, false, true, true]
    );
}

#[test]
fn objects_are_passed_on_by_arguments() {
    let text = "class $A { b = $c } d.$e(); d.$f(g); $h";
    assert_eq!(
        answers(text, Outline::passes_nothing),
        [true, false, true, false, false]
    );
}

#[test]
fn class_is_the_innermost_one() {
    let text = "$a; class $B { c() { $d; (class { e = $f }) } }";
    let classes = answers(text, Outline::class_of);
    assert_eq!((classes[0], classes[1]), (None, classes[2]));
    assert!(classes[1].is_some() && classes[3].is_some() && classes[1] != classes[3]);
}

#[test]
fn member_is_found_at_the_last_token_of_its_object() {
    let cases = [
        ("$a.b", "b", false),
        ("$a.b()", "b", true),
        ("$a?.b?.()", "b", true),
        ("new $a.B()", "B", true),
        ("($a as any)!.b()", "b", true),
        ("a.$b.c", "c", false),
        ("a[$b].c()", "c", true),
        ("$a['b']()", "b", true),
        ("$a[b]", "", false),
        ("$a.b.call(c)", "b", true),
        ("f($a.b); g()", "b", false),
        ("(await new $A()).b()", "b", true),
        ("$a.b`c`", "b", true),
        ("$a.b`c`.d", "d", false),
    ];
    for (text, name, is_called) in cases {
        let found = answers(text, |outline, at| {
            let member = outline.member_at(at)?;
            let name = &text[member.name.start as usize..member.name.end as usize];
            Some((BString::from(name), member.is_called))
        });
        assert_eq!(found, [Some((name.into(), is_called))], "{text}");
    }
    let has_member = |outline: &Outline, at| outline.member_at(at).is_some();
    assert_eq!(answers("$a; b.$c; $d()", has_member), [false; 3]);

    let text = "a().b";
    let close = strings::index_of_char_usize(text.as_bytes(), b')').expect("a parenthesis");
    assert!(has_member(&outline_of(text, &[]), close as u32));
}

#[test]
fn computed_use_is_found_at_the_last_token_of_its_key() {
    let text = "a[$b](); a.a[b.$c](); delete a[$d]; a[$e]; a.$f(); delete a.$g; $h()";
    let call = |object_at| Some(ComputedUse::Call { object_at });
    let delete = Some(ComputedUse::Delete);
    assert_eq!(
        answers(text, Outline::computed_use_at),
        [call(0), call(11), delete, None, None, None, None]
    );
    assert_eq!(
        answers("$a[$b] = $c; $d.e = f", Outline::computed_use_at),
        [Some(ComputedUse::Store), None, None, None]
    );
}

#[test]
fn method_is_found_at_its_parameters() {
    let text = "class A { constructor() {} b() { function c() {} } }";
    let outline = outline_of(text, &[]);
    let places = (0..).zip(text.bytes()).filter(|&(_, byte)| byte == b'(');
    let found: Vec<bool> = places.map(|(at, _)| outline.is_method(at)).collect();
    assert_eq!(found, [true, true, false]);
}

#[test]
fn load_covers_its_keyword_and_the_pattern_of_its_result() {
    use Load::{BuiltinModule, DataFile, OtherModule};
    let cases = [
        ("require('fs')", Some(BuiltinModule)),
        ("require(`node:fs`)", Some(BuiltinModule)),
        ("import('bun' as string)", Some(BuiltinModule)),
        ("import('./fs')", Some(OtherModule)),
        ("require('./a.json')", Some(DataFile)),
        ("import(`./${a}.toml`)", Some(DataFile)),
        ("require(fs)", Some(OtherModule)),
        ("require(a)", Some(OtherModule)),
        ("import(`${fs}`)", Some(OtherModule)),
        ("required('fs')", None),
    ];
    for (text, load) in cases {
        assert_eq!(outline_of(text, &[]).load_at(0), load, "{text}");
    }
    let text = "const { $a } = require($b), { $c } = await import('fs'), { $e } = f; $g";
    assert_eq!(
        answers(text, Outline::load_at),
        [Some(OtherModule), None, Some(BuiltinModule), None, None]
    );
}

#[test]
fn text_that_breaks_off_has_an_outline() {
    let text = "for await (const { a = 1 } of b['c'](new D, `${e}`)) try { delete f[g] } catch { class H { static [i] = import('j') } }";
    for end in 0..=text.len() {
        for ending in ["", "\n]()", "\n)"] {
            let outline = outline_of([&text[..end], ending].concat(), &[]);
            assert_eq!(outline.scope_of(u32::MAX), None);
        }
    }
}
