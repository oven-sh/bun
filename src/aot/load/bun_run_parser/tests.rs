use bun_ast::Loader;
use bun_sema::atom::Interner;
use bun_sema::resolve::JsDocComments;
use bun_sema::session::Session;
use bun_sema_parser::{CompileParseOptions, parse_for_compile_with_literals};
use bun_sema_standalone as _;

use super::{OtherReading, ReadText, Refusal, find_first_difference, find_other_reading};
use crate::compile::testing::default_settings;

type Literals = Vec<(u32, u32)>;

fn find_after(path: &str, text: &str, change: impl FnOnce(&mut Literals)) -> Option<OtherReading> {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let options = CompileParseOptions {
        path: path.as_bytes(),
        script_kind: None,
        experimental_decorators: true,
        every_file_is_a_module: false,
        jsdoc: JsDocComments::Read,
        accepts_legacy_octal: false,
        ignores_pure_comments: false,
    };
    let text = text.as_bytes();
    let (file, mut literals) =
        parse_for_compile_with_literals(session.arena(), &options, text, &atoms);
    assert!(!file.has_errors, "{path}: {}", bstr::BStr::new(text));
    change(&mut literals);
    let loader = match path.rsplit_once('.') {
        Some((_, "tsx")) => Loader::Tsx,
        Some((_, "ts" | "mts" | "cts")) => Loader::Ts,
        Some((_, "jsx")) => Loader::Jsx,
        _ => Loader::Js,
    };
    let read = ReadText {
        parsed: text,
        literals: &literals,
        comments: &file.comments,
    };
    find_other_reading(path.as_bytes(), text, loader, &default_settings(), read)
}

#[test]
fn both_readings_have_the_same_literals() {
    let texts = [
        (
            "strings.js",
            "f('a', \"b\", 'it\\'s', \"\\\"\", 'a\\\nb', \"\\u{41}\\x41\", '', \"\u{e9}\", \"/*\", '//');",
        ),
        (
            "templates.js",
            "f(`a`, `a${b}c`, `${`${a}`}`, `\\``, `$${a}$`, g`a\\u${b}`, `\r\n`, `{}${{ a: '}' }}`);",
        ),
        (
            "regexps.js",
            "f(/a/, /[/\"]/g, /\\//, a / b / c, /=/, a /= 2, /(?:'|\")/u); if (a) /x/.test(b); ({}) / 2; a++ / 2;",
        ),
        (
            "comments.js",
            "#!/usr/bin/env bun\n/* a */ f(); // b\n/** @type {'a' | \"b\"} */ let c; /*/**/ f(/* ' */ 'd'); // \"",
        ),
        (
            "legacy.cjs",
            "f(1); <!-- 'a'\n--> \"b\"\nf('c'); /*\n*/ --> `d`\n",
        ),
        (
            "elements.jsx",
            "f(<a b='\\' c=\"&quot;\" d={'e'} f=<i/> {...{ g: 'h' }}>\n  it's {'a'} // b\n  <b>{/* c */}</b>   \n</a>, <></>);",
        ),
        (
            "elements.tsx",
            "f(<A<'a'> /* b */ c=/* d */\"e\" // f\n> g </A>, <T,>(a: T) => `${a}`);",
        ),
        (
            "types.ts",
            "let a: 'b' | `c${'d'}` = f<'e'>('g'); new G<'h'>(); i?.<'j'>(); k<'l'>; m < n; m < n > (o); (p as any) < q;",
        ),
        (
            "assertions.ts",
            "a = b as C; `${d as any}e`; (f as const); g as H<'i'>\n[j]; k satisfies l | 'm' ? n as any as O : p; q(r as S<T<U>>, 1); v as w // x\ny; (z as any)",
        ),
        (
            "import-types.ts",
            "a = b as any as import('c')<'d'>; let e: typeof import(\"f\")<g>[]; (h satisfies import('i')<j, import('k')<l>>); m as import('n').O<'p'>;",
        ),
        (
            "async.ts",
            "async<A>('b'); async<C<'d'>, E>(f, 'g')('h'); async <I,>(j: 'k') => 'l'; async<M>(n) / 2; async < o > 'p';",
        ),
        (
            "operators.js",
            "await a; b(await 'c', await (d)); async function e(f) { await f; return await `g${await h}`; } function* i() { yield; yield* j; const k = yield 'l'; (yield) + (yield /m/); } for await (const n of o) await n; await using; export {};",
        ),
        (
            "names.cjs",
            "var await = 1, yield = 2; a(await, yield + 'b', await / 2, (await) => await, yield); async function c() { await 'd'; } function* e() { yield yield 'f'; }",
        ),
        (
            "assertions.tsx",
            "a(<b c={d as e}>{f as G<'h'>} i</b>, j as any, k as import('l')<'m'>);",
        ),
        (
            "classes.ts",
            "@a @b<'c'>('d') class E extends F<'g'> implements H<'i'> { 'j' = 1; @k l<M>(n: 'o') {} static { f('p') } }",
        ),
        (
            "statements.ts",
            "import a from 'a'; export * from \"b\"; type C = import('d').E<'f'>; enum G { 'h' = 1 } declare module 'i' {} namespace J { f('k') }",
        ),
        (
            "arrows.ts",
            "a ? (b) : (c): 'd' => e; a ? (b: 'f') => b : 'g'; const h = async <T extends 'i'>(j = 'k') => /l/; (m = { n: 'o' }) => 'p';",
        ),
        ("mark.ts", "\u{feff}f('a'); // b"),
        (
            "bundle.js",
            "// @bun @bun-cjs\n(function(exports, require, module, __filename, __dirname) {f('a')})",
        ),
    ];
    for (path, text) in texts {
        assert_eq!(find_after(path, text, |_| {}), None, "{path}");
    }
}

fn differs_from(range: (u32, u32)) -> Option<OtherReading> {
    Some(OtherReading::DiffersFrom(range))
}

#[test]
fn first_difference_is_found() {
    let text = "f('a', 'b', g<h>('c')); // d";
    assert_eq!(find_after("a.ts", text, |_| {}), None);
    let without = |at: usize| {
        find_after("a.ts", text, |literals| {
            literals.remove(at);
        })
    };
    assert_eq!(without(0), differs_from((2, 5)));
    assert_eq!(without(1), differs_from((7, 10)));
    assert_eq!(without(2), differs_from((13, 14)));
    assert_eq!(without(3), differs_from((17, 20)));
    let longer = find_after("a.ts", text, |literals| literals[1].1 = 20);
    assert_eq!(longer, differs_from((7, 10)));
    let another = find_after("a.ts", text, |literals| literals.insert(0, (0, 1)));
    assert_eq!(another, differs_from((0, 1)));
    let operator = find_after("b.js", "a; await b;", |literals| literals.clear());
    assert_eq!(operator, differs_from((3, 8)));
}

#[test]
fn file_that_bun_run_refuses_is_found() {
    let refused = |range, message: &[u8]| {
        let message = message.to_vec();
        Some(OtherReading::Refused(Refusal { range, message }))
    };
    for (path, text, range, message) in [
        (
            "a.ts",
            "type T = unique string;",
            (16, 22),
            "Expected \";\" but found \"string\"",
        ),
        (
            "bom.ts",
            "\u{feff}type T = unique string;",
            (19, 25),
            "Expected \";\" but found \"string\"",
        ),
        (
            "b.ts",
            "let a;\ntype T = asserts a;",
            (24, 25),
            "Expected \";\" but found \"a\"",
        ),
    ] {
        let found = find_after(path, text, |_| {});
        assert_eq!(found, refused(range, message.as_bytes()), "{path}");
        let without_literals = find_after(path, text, |literals| literals.clear());
        assert_eq!(without_literals, found, "{path}");
    }
}

#[test]
fn lists_of_different_length_differ() {
    let find = |a: &[(u32, u32)], b: &[(u32, u32)]| {
        find_first_difference(a.iter().copied(), b.iter().copied())
    };
    assert_eq!(find(&[], &[]), None);
    assert_eq!(find(&[(1, 2)], &[(1, 2)]), None);
    assert_eq!(find(&[(1, 2)], &[]), Some((1, 2)));
    assert_eq!(find(&[(1, 2)], &[(1, 2), (4, 5)]), Some((4, 5)));
    assert_eq!(find(&[(3, 4)], &[(1, 2)]), Some((1, 2)));
}
