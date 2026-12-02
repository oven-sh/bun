use bstr::BString;
use bun_core::strings;
use bun_sema_standalone as _;

use super::*;
use crate::ir::parallel::run_serially;
use crate::report::testing::{outline_of, text_and_places, unlinked_outlines_of};

fn answers<T>(marked: &str, question: impl Fn(&Outline, u32) -> T) -> Vec<T> {
    let (text, places) = text_and_places(marked);
    let outline = outline_of(text, &[]);
    places.iter().map(|&at| question(&outline, at)).collect()
}

fn runs_once(outline: &Outline, at: u32) -> bool {
    outline.runner_of(at) == Runner::RunsOnce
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
        "(function unused() { $a })()",
        "(() => { for (;;) $a })()",
        "(function () { (() => $a)() }).call(this)",
        "class A { static b = $a }",
        "class A { static { $a } }",
        "(() => { class A { [$a]() {} } })()",
        "(() => { class $A extends B { constructor() {} } })()",
    ];
    let maybe_more = [
        "$a",
        "(function again() { $a; again() })()",
        "run(() => $a)",
        "for (;;) (() => $a)()",
        "function b() { (() => $a)() }",
        "class A { b = $a }",
        "class A { static b = () => $a }",
        "class A { static b() { $a } }",
        "(() => { class $A extends B {} })()",
        "(() => { ^class extends B {} })()",
        "function b() { class A { static { $a } } }",
    ];
    for (texts, expected) in [(&once[..], true), (&maybe_more[..], false)] {
        for text in texts {
            let found = answers(text, runs_once);
            assert_eq!(found, [expected], "{text}");
        }
    }
}

#[test]
fn function_with_one_call_runs_as_often_as_that() {
    let once = [
        "function main() { $a } main()",
        "async function main() { $a } await main()",
        "const main = () => $a; main()",
        "function b() { $a } function main() { b() } main()",
        "function b() { $a } if (c) b(); else b()",
        "function b() { $a } switch (c) { case 1: b(); break; default: b() }",
        "function b() { $a } switch (c) { case 1: b(); case 2: { return } default: b() }",
        "function b() { $a } b.call(c)",
        "function b() { $a } setTimeout(b)",
        "b.then(() => $a)",
        "b.then(c, () => $a)",
        "b().catch(() => $a)",
        "b.once('c', () => $a)",
        "const b = setTimeout(() => $a); clearTimeout(b)",
        "setTimeout(() => $a); b.refresh()",
        "setTimeout(() => { $a; this.refresh() })",
        "setTimeout(function () { $a }); b.refresh()",
        "process.nextTick(() => $a)",
        "class B { once() {} } process.once('c', () => $a)",
        "(function () { $a; f(arguments) })()",
        "namespace B { function c() { $a } c() }",
        "new Promise(() => $a)",
        "function run(b) { b() } run(() => $a)",
        "class B { constructor() { $a } } new B()",
        "class B { c = $a } f(new B())",
        "class B { c() { $a } } new B().c()",
        "class B { c() { $a } } const b = new B(); b.c()",
        "class B { c() { this.#d() } #d() { $a } } new B().c()",
        "class B { static c() { $a } } B.c()",
        "setTimeout(function () { $a; this.refreshed() })",
        "class B { constructor() { $a } } f(new B()); c.constructor.name",
        "class B { constructor() { $a } } f(new B()); if (c.constructor === Object);",
        "class B { constructor() { $a } } f(new B()); if (c && c.constructor);",
        "class B { constructor() { $a } } f(new B()); typeof c.constructor",
        "class B { constructor() { $a } } f(new B()); c.constructor = d",
        "class B { constructor() { $a } } f(new B()); f({ constructor: c })",
        "class B { constructor() { $a } } f(new B()); f(C.prototype.constructor)",
        "class B { constructor() { $a } } f(new B()); class C { d() { new this.constructor() } }",
        "class B { constructor() { $a; if (!new.target) f(new.target.name) } } new B()",
        "function B() { $a } f(new B())",
    ];
    let maybe_more = [
        "function main() { $a }",
        "function main() { $a } main(); main()",
        "function main() { $a } for (;;) main()",
        "function main() { $a; main() } main()",
        "function main() { $a } f(main)",
        "function main() { $a } main(); main = f",
        "export function main() { $a }",
        "function b() { $a } function c() { b() } c(); c()",
        "function b() { $a } if (c) b(); if (d) b()",
        "function b() { $a } switch (c) { case 1: b(); default: b() }",
        "function b() { $a } switch (c) { case 1: break; case 2: b(); case 3: b() }",
        "function b() { $a } switch (c) { case b(): break; case b(): }",
        "function b() { $a } setInterval(b)",
        "setTimeout(function () { $a; this.refresh() })",
        "function b() { $a; this.refresh() } setTimeout(b)",
        "b.nextTick(() => $a)",
        "class B { once() {} } new B().once('d', () => $a)",
        "class B { then() {} } new B().then(() => $a)",
        "class B { then() {} } function c() { $a } new B().then(c)",
        "class B { then() {} } function c() { $a } new B().then(() => c())",
        "class B { then() {} } function c(d) { new B().then(d) } c(() => $a)",
        "b.on('c', () => $a)",
        "b.listen('c', () => $a)",
        "b.catch(() => $a)",
        "setTimeout(b, 0, () => $a)",
        "process.nextTick(b, () => $a)",
        "const b = setTimeout(() => { $a; b.refresh() })",
        "(function () { $a; setTimeout(arguments.callee) })()",
        "function b() { $a; setTimeout(arguments.callee) } b()",
        "namespace B { export function c() { $a } c() }",
        "namespace B { export class C { constructor() { $a } } new C() }",
        "class B { constructor() { $a } static c() { return new this() } } new B()",
        "class B { constructor() { $a } c() { new this.constructor() } } new B()",
        "class B { c() { $a } } new B().c(); for (;;) B.prototype.c()",
        "function run(b) { b(); b() } run(() => $a)",
        "function run(b) { for (;;) b() } run(() => $a)",
        "function run(b) { keep(b) } run(() => $a)",
        "function run(b) { f(arguments); b() } run(() => $a)",
        "class B { constructor() { $a } } new B(); new B()",
        "class B { c() { $a } } f(new B())",
        "class B { c() { $a } } const b = new B(); b.c(); f(b)",
        "class B { c() { $a } d() { f(this) } } new B().c()",
        "class B { c() { $a } } new B().c(); class D extends B {}",
        "class B extends C { d() { $a } } new B().d()",
        "@b class B { c() { $a } } new B().c()",
        "export class B { c() { $a } } new B().c()",
        "class B { constructor() { $a } } f(new B()); function c(d) { new d.constructor() }",
        "class B { c = $a } f(new B()); function c(d) { return d['constructor'] }",
        "class B { constructor() { $a } } f(new B()); const c = d && d.constructor",
        "class B { constructor() { $a } } f(new B()); f(c ? d.constructor : e)",
        "class B { constructor() { $a } } const { constructor: c } = new B()",
        "class B { constructor() { $a } } f(new B()); ({ constructor: c } = d)",
        "class B { constructor() { $a } } f(new B()); function c() { new this.constructor() }",
        "class B { constructor() { $a; new (new.target)() } } new B()",
        "function B() { $a } const b = new B(); new b.constructor()",
        "function B() { $a } const b = new B(); b.constructor.call(c)",
        "function b() { $a } class C { constructor() { b() } } f(new C()); new d.constructor()",
    ];
    for (texts, expected) in [(&once[..], true), (&maybe_more[..], false)] {
        for text in texts {
            assert_eq!(answers(text, runs_once), [expected], "{text}");
        }
    }
}

#[test]
fn other_files_can_repeat_a_callback() {
    let cases = [
        ("c.once('d', () => $a)", "f({ once(a, b) { g(b) } })", true),
        (
            "c.once('d', () => $a)",
            "f({ once(a, b) { this.on(a, b, true) } })",
            true,
        ),
        (
            "c.once('d', () => $a)",
            "f({ once(a, b) { this.on(a, b) } })",
            false,
        ),
        (
            "c.then(() => $a)",
            "f({ then(a) { setInterval(a) } })",
            false,
        ),
        ("f(setTimeout(() => $a))", "a.unref()", true),
        ("f(setTimeout(() => $a))", "a.refresh()", false),
        ("b.c = setTimeout(() => $a)", "a?.refresh()", false),
        ("b.c = setTimeout(() => $a)", "a.refresh?.()", false),
        ("b.c = setTimeout(() => $a)", "a['refresh']()", false),
        ("b.c = setTimeout(() => $a)", "({ refresh }) => {}", false),
        ("b.c = setTimeout(() => $a)", "a.refreshToken()", true),
        (
            "class B { d = $a } c(new B())",
            "a => new a.constructor()",
            false,
        ),
        (
            "class B { d = $a } const b = new B(); c.d(b)",
            "a => new a.constructor()",
            false,
        ),
        (
            "class B { d = $a; e() { c(this) } } new B()",
            "a => new a.constructor()",
            false,
        ),
        (
            "class B { d = $a } export const b = new B()",
            "a => new a.constructor()",
            true,
        ),
        (
            "export const b = setTimeout(() => $a)",
            "a.refresh()",
            false,
        ),
        ("setTimeout(() => $a)", "a.refresh()", true),
        ("setTimeout(() => $a).unref()", "a.refresh()", true),
        (
            "const b = setTimeout(() => $a); b.unref(); clearTimeout(b)",
            "a.refresh()",
            true,
        ),
    ];
    for (marked, package, expected) in cases {
        let (text, places) = text_and_places(&format!("const c = f(); {marked}"));
        let mut outlines = unlinked_outlines_of(&[text.as_bytes(), package.as_bytes()], &[]);
        Outline::link(&mut outlines, &run_serially);
        let outline = outlines[0].as_ref().expect("an outline");
        assert_eq!(runs_once(outline, places[0]), expected, "{marked}");
    }
}

#[test]
fn package_can_repeat_its_own_callback() {
    let cases = [
        ("", "f({ once(a, b) { g(b) } }).once('c', () => $d)", true),
        ("f({ once() {} })", "f().once('c', () => $d)", true),
        (
            "",
            "f({ once(a, b) { setInterval(b) } }).once('c', () => $d)",
            false,
        ),
        ("a.refresh()", "f(setTimeout(() => $d))", false),
        ("", "class B { c = $d } new B(); new e.constructor()", false),
        ("new a.constructor()", "class B { c = $d } new B()", false),
    ];
    for (program, marked, expected) in cases {
        let (text, places) = text_and_places(marked);
        let mut outlines = unlinked_outlines_of(&[program.as_bytes(), text.as_bytes()], &[]);
        Outline::link(&mut outlines, &run_serially);
        let outline = outlines[1].as_ref().expect("an outline");
        assert_eq!(runs_once(outline, places[0]), expected, "{marked}");
    }
}

#[test]
fn call_loops_if_it_does_so_before_it_returns() {
    let cases = [
        ("a.^reduce(() => {})", true),
        ("a.^map(Number)", true),
        ("a.^sort()", true),
        ("function b() { for (;;); } ^b(); b()", true),
        (
            "function b() { new Promise(() => { for (;;); }) } ^b(); b()",
            true,
        ),
        ("a.^map(b)", true),
        ("class C { d() { for (;;); } } a.^d()", true),
        ("class C { d() {} } a.^d()", false),
        ("a.^find(() => {})", true),
        ("a.^find(b)", false),
        ("a.^filter({ b })", false),
        (
            "function b() { setTimeout(() => { for (;;); }) } ^b(); b()",
            false,
        ),
        (
            "function b() { c.then(() => d.map(() => {})) } ^b(); b()",
            false,
        ),
        (
            "function b(c) { setTimeout(c) } function d() { b(() => { for (;;); }) } ^d(); d()",
            false,
        ),
    ];
    for (text, expected) in cases {
        let found = answers(text, Outline::is_call_that_loops);
        assert_eq!(found, [expected], "{text}");
    }
}

#[test]
fn list_is_older_unless_the_scope_has_just_made_it() {
    let older = [
        "function f(a) { a.^forEach(b) }",
        "function f(a) { a[0].^reduce(b) }",
        "function f(a) { a.filter(b)[0].^map(c) }",
        "function f(a) { Array.from(a.filter(b)).^some(c) }",
        "function f(a) { a.toSorted().^map(b) }",
        "const a = b.map(c); for (;;) a.^map(d)",
        "const a = b ? c.map(d) : null; for (;;) (a ?? []).^map(e)",
        "const a = b.filter(c); () => a.^map(d)",
        "function f(a) { a.^map(b) } f(c.filter(d))",
    ];
    let others = [
        "function f(a) { a.filter(b).^map(c) }",
        "function f(a) { a.map(b).^reduce(c) }",
        "function f(a) { a.filter(b).slice(1).^map(c) }",
        "function f(a) { const b = a.filter(c); b.^map(d) }",
        "function f(a) { a = a.filter(b); a.^map(c) }",
        "function f(a) { if (b) a = c.map(d); a.^map(e) }",
        "function f(a) { const b = c ? a.filter(d) : a; b.^map(e) }",
        "for (;;) { const a = b.map(c); a.^map(d) }",
        "function f(a) { a.^find(b) }",
        "function f(a) { a.^includes(b) }",
        "class A { b() { for (;;); } } function f(a) { a.^b(c) }",
    ];
    for (texts, expected) in [(&older[..], true), (&others[..], false)] {
        for text in texts {
            let found = answers(text, Outline::loops_over_older_list);
            assert_eq!(found, [expected], "{text}");
        }
    }
}

#[test]
fn callback_is_the_function_that_the_call_gets() {
    let has_callback = |outline: &Outline, at| outline.end_of_callback(at).is_some();
    let text = "a.^map(b => c); a.^map(d); a.^map(e); function e() {} a.^b(() => f)";
    assert_eq!(answers(text, has_callback), [true, false, true, false]);
    let short = [
        "a.^map(b => b.c + 1)",
        "a.^map(b => c.push(Math.abs(Number(b))))",
        "class C {} const d = () => 1; a.^map(b => new C(d()))",
        "function b(c) { return c.d } a.^map(b)",
    ];
    let maybe_long = [
        "a.^map(b)",
        "a.^map(b => b.c())",
        "a.^map(b => String(b))",
        "a.^map(b => new Date(b))",
        "a.^map(b => { if (b) for (;;) c() })",
        "function b(c) { return d(c) } a.^map(b)",
    ];
    for (texts, expected) in [(&short[..], true), (&maybe_long[..], false)] {
        for text in texts {
            let found = answers(text, Outline::has_short_callback);
            assert_eq!(found, [expected], "{text}");
        }
    }
}

#[test]
fn pair_is_an_array_literal_with_two_elements() {
    let text = "^[a, b]; ^[a]; ^[a, b, c]; [^a, b]";
    assert_eq!(answers(text, Outline::is_pair), [true, false, false, false]);
}

#[test]
fn code_is_beside_a_loop_if_its_scope_tends_to_get_there() {
    let long_test = format!("for (;;) {{ ^a; if ({}b) for (;;); }}", "!".repeat(20));
    let beside = [
        "for (;;) { ^a; for (;;); }",
        "for (;;) { while (b); ^a }",
        "for (const ^a of b) for (const c in a);",
        "for (;;) for (let i = ^a; ; );",
        "for (;;) { if (^a()) continue; do ; while (b) }",
        "for (;;) { ^a; if (b.c) for (;;); }",
        "for (;;) { ^a; if (b()) for (;;); else break }",
        "for (;;) ^a + b.reduce(c)",
        "b.forEach(() => { ^a; for (;;); })",
        "function f() { ^a; for (;;); }",
        "function f() { for (;;); } for (;;) f(^a)",
        "class C { d() { for (;;); } } for (;;) b.d(^a)",
        "function f() { ^a } for (;;) { f(); for (;;); }",
        "for (;;) { (() => ^a)(); for (;;); }",
        "for (;;) { ^a; if (b() === 0) continue; for (;;); }",
        "for (;;) { ^a; if (b() != null) continue; for (;;); }",
        "for (;;) { ^a; if (b() !== 0 && c()) continue; for (;;); }",
        "for (;;) { ^a; if (b.c !== 0) continue; for (;;); }",
        "for (;;) { ^a; if (b.c === 1 && b.d > 2) for (;;); }",
        "function f() { if (b.c !== 0) return; for (;;); } for (;;) f(^a)",
        "for (;;) { ^a; if (b() !== 0) break; for (;;); }",
        "for (;;) { ^a; for (;;); if (b() !== 0) continue }",
        "for (;;) { ^a; { if (b()) { if (c() !== 0) continue } } for (;;); }",
        "function f() { for (;;) { ^a; if (b()) for (;;); else return } }",
        "c: for (;;) { ^a; if (b()) for (;;); else break c }",
        "function f() { if (b()) for (;;); else throw c } for (;;) f(^a)",
    ];
    for text in beside {
        assert_eq!(answers(text, Outline::is_beside_loop), [true], "{text}");
    }
    let apart = [
        "^a; for (;;);",
        "for (;;) ^a",
        "for (;;) for (;;) ^a",
        "for (;;) for (; ^a; );",
        "for (;;) { ^a; if (b()) for (;;); }",
        "for (;;) { ^a; b() && c.map(d) }",
        "for (;;) { ^a; try {} catch { for (;;); } }",
        "for (;;) { ^a; () => { for (;;); } }",
        "function f() { if (b()) for (;;); } for (;;) f(^a)",
        "class C { d() {} } for (;;) b.d(^a)",
        "class C { get() { for (;;); } } for (;;) b.get(^a)",
        "function f() { ^a } for (;;) { f(); f(); for (;;); }",
        "function f() { ^a } for (;;) { g(f); for (;;); }",
        "for (;;) { ^a; if (b() !== 0) continue; for (;;); }",
        "for (;;) { ^a; if (b() % 9) continue; c.map(d) }",
        "for (;;) { ^a; if (!(b() === 0)) continue; for (;;); }",
        "for (;;) { ^a; if (b() !== 0 || c()) { d(); continue } for (;;); }",
        "function f() { if (b() !== 0) return; for (;;); } for (;;) f(^a)",
        "function f(b) { if (b % 9) return; for (;;); } for (let i = 0; ; i++) { f(i); ^a }",
        "for (;;) { ^a; b.c++; if (b.c === 1) for (;;); }",
        "for (const b of c) { ^a; if (b.d === 1) for (;;); }",
        "function f() { if (b()) for (;;); else return } for (;;) f(^a)",
        "for (;;) { ^a; c: { if (b()) for (;;); else break c } }",
        "for (;;) { ^a; switch (c) { default: if (b()) for (;;); else break } }",
        &long_test,
    ];
    for text in apart {
        assert_eq!(answers(text, Outline::is_beside_loop), [false], "{text}");
    }
}

#[test]
fn runner_leads_to_the_call() {
    let at = |text: &str, name: &str| {
        strings::last_index_of(text.as_bytes(), name.as_bytes()).expect("a place") as u32
    };
    let text = "function b() { $a } for (;;) b()";
    let only_call = Runner::OnlyCall { at: at(text, "b") };
    assert_eq!(answers(text, Outline::runner_of), [only_call]);
    let call = Some(at(text, "b"));
    assert_eq!(outline_of(text, &[]).only_call_at(at(text, "b")), call);

    let text = "class B { c = 1 } for (;;) ^new ^B()";
    let found = answers(text, Outline::only_call_at);
    assert!(found[0].is_some() && found[0] == found[1], "{found:?}");

    for text in [
        "function b() { $a } for (;;) setTimeout(b)",
        "function b() { $a } for (;;) b.call(c)",
    ] {
        let only_use = Runner::OnlyUse { at: at(text, "b") };
        assert_eq!(answers(text, Outline::runner_of), [only_use], "{text}");
    }

    for text in [
        "b.forEach(() => $a)",
        "Array.from(b, () => $a)",
        "_.map(b, () => $a)",
        "_.reduce(b, () => $a, 0)",
    ] {
        let found = answers(text, Outline::runner_of);
        let [Runner::Callback { call_at, .. }] = found[..] else {
            panic!("{text}: {found:?}");
        };
        assert_eq!(call_at, at(text, ".") + 1, "{text}");
    }
    for text in [
        "b.reduce(c, () => $a)",
        "b.map(() => c, () => $a)",
        "class B { then() {} } class C { static d() { $a } } new B().then(C.d)",
        "class B { then() {} } class C { d() { $a } } const e = new C(); new B().then(e.d)",
    ] {
        assert_eq!(answers(text, Outline::runner_of), [Runner::Unknown]);
    }
    assert_eq!(
        answers("for (;;) $a", Outline::runner_of),
        [Runner::TopLevel]
    );
}

#[test]
fn code_is_beside_a_wait_if_it_cannot_run_without_it() {
    let beside = [
        "for (;;) { $a; await b }",
        "for (;;) { await b; $a }",
        "for (;;) console.log($a)",
        "for (;;) { $a; process.stdout.write(b) }",
        "for (;;) { $a; fs.readFileSync(b) }",
        "for (;;) { $a; fetch(b) }",
        "for await (const b of c) $a",
        "for (;;) { if (b) { $a; await c } }",
        "for (;;) { if (b) continue; $a; await c }",
        "for (;;) { $a; for (;;) { break } await b }",
        "for (;;) { $a; switch (b) { case 1: break } await c }",
        "for (;;) switch (b) { case 1: $a; await c }",
        "async function b() { $a; await c }",
        "function b() { $a; try { statSync(c) } catch {} }",
        "for (;;) { $a; if (b) throw c; await d }",
        "for (;;) { $a; try { if (b) throw c } catch {} await d }",
        "for (;;) { b: { if (c) break b; await d; $a } }",
        "for (;;) { b: { await c; break b } $a }",
        "for (;;) { try { if (b) continue; await c } finally {} $a }",
        "for (;;) { if (b) continue; try { await c } finally { $a } }",
        "for (;;) { $a; [b] = [c = await d] }",
        "for (;;) try { JSON.parse(b) } catch { $a }",
        "for (;;) try { b.c } catch { $a }",
        "const b = f(); for (;;) try { await b() } catch { $a }",
        "const b = f(); for (;;) try { await c; b() } catch { $a }",
        "const b = f(); for (;;) { await c; try { b() } catch { $a } }",
        "const b = f(); for (;;) { try { b(); await c } catch {} $a }",
        "const b = f(); for (;;) try { b(); await c } catch {} finally { $a }",
        "const b = f(); for (;;) try { b() } catch { $a; await c }",
        "function b() { $a } for (;;) { b(); await c }",
        "function b() { $a } function c() { b() } for (;;) { c(); await d }",
        "for (;;) { (() => $a)(); await b }",
        "function b() { $a } for (;;) try { JSON.parse(c) } catch { b() }",
        "(async () => { for (;;) { $a; (() => { return })(); await b } })()",
        "const b = f(); for (;;) { $a; b.statSync() }",
        "const b = { statSync: () => fs.statSync() }; for (;;) { $a; b.statSync() }",
        "f({ statSync() {} }); for (;;) { $a; fs.statSync() }",
        "import b from 'node:fs'; f({ statSync() {} }); for (;;) { $a; b.statSync() }",
        "const b = require('fs'); f({ statSync() {} }); for (;;) { $a; b.statSync() }",
        "const b = g(require('fs')); f({ statSync() {} }); for (;;) { $a; b.default.statSync() }",
        "const { statSync } = await import('fs'); f({ statSync() {} }); for (;;) { $a; statSync() }",
        "for (;;) { class B{static{$a}c(){}} await d }",
        "for (;;) await b, new function () { $a }",
    ];
    let apart = [
        "for (;;) { $a; if (b) await c }",
        "for (;;) { $a; b && await c }",
        "for (;;) { $a; switch (b) { case 1: await c } }",
        "for (;;) switch (b) { case 1: $a; break; case 2: await c }",
        "for (;;) { $a; switch (b) { case 1: continue } await c }",
        "b: for (;;) { $a; for (;;) { continue b } await c }",
        "for (;;) { $a; if (b) continue; await c }",
        "for (;;) { if ($a) break; await c }",
        "for (;;) { await b; for (;;) $a }",
        "for (;;) { $a; for (;;) await b }",
        "for (;;) { $a; () => console.log(b) }",
        "for (;;) { $a; try {} catch { await b } }",
        "for (;;) { $a; stream.write(b) }",
        "await b; for (;;) $a",
        "async function b() { if ($a) return; await c }",
        "const console = b; for (;;) { $a; console.log(c) }",
        "for (;;) { $a; console.assert(b) }",
        "for (;;) { $a; addSync(b) }",
        "function statSync() {} for (;;) { $a; statSync(b) }",
        "for (;;) { $a; if (b) { const { c = await d } = e } }",
        "for (;;) { $a; if (b) { class C extends (await d) {} } }",
        "function b(c = console.log(d)) { $a }",
        "for (;;) { $a; b?.c(await d) }",
        "for (;;) { $a; b?.[await c] }",
        "for (;;) { $a; b?.readFileSync(c) }",
        "for (;;) { $a; try { if (b) throw c; await d } catch {} }",
        "for (;;) { try { if (b) throw c; await d } catch {} $a }",
        "for (;;) { b: { if (c) break b; await d } $a }",
        "for (;;) { b: { if (c) break b; if (d) continue; await e } $a }",
        "for (;;) { try { if (b) continue; await c } finally { $a } }",
        "for (;;) { $a; [b = await c] = d }",
        "for (;;) { $a; ({ b = await c } = d) }",
        "for (;;) { $a; ({ b: c = await d } = e) }",
        "await b; class $A extends B {}",
        "for (;;) try { throw b } catch { $a }",
        "try { JSON.parse(b) } catch { for (;;) $a }",
        "const b = f(); for (;;) try { b() } catch { $a }",
        "const b = f(); for (;;) try { b(); await c } catch { $a }",
        "const b = f(); for (;;) try { new b(); try { await c } catch {} } catch { $a }",
        "function b() { for (;;) $a } for (;;) { b(); await c }",
        "function b() { $a } for (;;) { b(); await c } for (;;) b()",
        "function b() { $a } for (;;) { c.forEach(b); await d }",
        "for (;;) (() => { if ($a) return; console.log(b) })()",
        "const b = { statSync() {} }; for (;;) { $a; b.statSync() }",
        "const b = { statSync() {} }; for (;;) { $a; b['statSync']() }",
        "class B { statSync() {} c() { for (;;) { $a; this.statSync() } } }",
        "const b = require('c'); f({ statSync() {} }); for (;;) { $a; b.statSync() }",
        "import b from 'c'; f({ statSync() {} }); for (;;) { $a; b.statSync() }",
        "function b(c){class D{static{$a}e(){}}const d=new D;if(c)console.log(d.e())}",
        "for (;;) f(() => new function () { $a }, await b)",
    ];
    for (texts, expected) in [(&beside[..], true), (&apart[..], false)] {
        for text in texts {
            assert_eq!(answers(text, Outline::is_beside_wait), [expected], "{text}");
        }
    }
}

#[test]
fn package_can_have_a_function_with_the_name_of_a_blocking_one() {
    let (text, places) = text_and_places("import { statSync } from 'b'; for (;;) $a + statSync()");
    for (package, expected) in [
        ("export function statSync() {}", false),
        ("exports.statSync = () => {}", false),
        ("export function statSync() { return fs.statSync() }", true),
        ("export function lstatSync() {}", true),
    ] {
        let mut outlines = unlinked_outlines_of(&[text.as_bytes(), package.as_bytes()], &[]);
        Outline::link(&mut outlines, &run_serially);
        let outline = outlines[0].as_ref().expect("an outline");
        assert_eq!(outline.is_beside_wait(places[0]), expected, "{package}");
    }
}

fn pace_at(outline: &Outline, at: u32, loop_depth: u32) -> Pace {
    let reading = outline.reading_at(at);
    reading.map_or(Pace::Unknown, |it| it.paces.at_depth(loop_depth))
}

fn expect_pace(pace: Pace, loop_depth: u32, texts: &[&str]) {
    for text in texts {
        let found = answers(text, |outline, at| pace_at(outline, at, loop_depth));
        assert_eq!(found, [pace], "{text}");
    }
}

#[test]
fn value_that_a_loop_renews_is_seen_once() {
    let texts = [
        "const a = f(); for (const b of a) ^b.c",
        "const a = f(); for (const ^b of a);",
        "const a = f(); for (const { ^b } of a);",
        "const a = f(); for (const [b] of a) ^b.c",
        "const a = f(); for (const b of a) for (const c of b.d) ^c.e",
        "const a = f(); for (const b of a.c ?? []) ^b.d",
        "const a = f(); for (const b of a.filter(g)) ^b.c",
        "const a = f(); for (const b of Object.values(a)) ^b.c",
        "const a = f(); for (const b in a) ^a[b]",
        "const a = f(); for (const b of Object.keys(a)) ^a[b]",
        "const a = f(); for (let i = 0; i < 9; i++) ^a[i]",
        "const a = f(); for (let i = 0; i < 9; i++) a[^i].b",
        "const a = f(); for (let i = 0; i < 9; i += 2) ^a[i + 1]",
        "const a = f(); for (let i = 0; i < ^a.length; i++);",
        "const a = f(); let b; while ((b = a.pop())) ^b.c",
        "const a = f(); a.forEach(b => ^b.c)",
        "const a = f(); a.reduce((b, c) => ^c.d, 0)",
        "const a = f(); function g(b) { ^b.c } for (const b of a) g(b)",
        "let a = f(); while (a) a = ^a.next",
        "for (;;) { const a = f(); ^a.b }",
        "for (;;) { const a = await f(); ^a.b }",
        "for (;;) { let a; a = f(); ^a.b }",
        "for (;;) { let a; switch (b) { case 1: a = f(); ^a.b } }",
        "for (;;) f(^).a",
        "const a = f(); for (let i = 0; ; i++) for (let j = 0; ; j++) ^a[i * 9 + j]",
        "const a = f(); for (let i = 0; ; i += 9) for (let j = 0; ; j++) ^a[i + j]",
        "const a = f(); for (const b of a) { ^b.c; a.push(d) }",
        "const a = []; for (;;) a.push(b); for (const c of a) ^c.d",
        "const a = f(); for (let i = 0; ; i++) { a.b(); a.c[^i].d }",
        "const a = f(); for (let i = 0; ; i++) { a[^i].b; a[i] = c }",
        "const a = f(); for (let i = 0; ; i++) { a.at(i^).b; a.push(c) }",
        "const a = f(); let i = 0; for (;;) { ^a[i]; i++ }",
        "const a = f(); let i = 0; for (;;) { ^a[i]; if (b()) i++; else i += 2 }",
        "const a = f(); let i = 0; for (;;) { ^a[i]; if (b()) i++; else break }",
        "const a = f(); let i = 0; for (;;) if (b()) ^a[i++]",
        "const a = f(); let i = 0; for (;;) { ^a[i]; i++; if (b()) i++ }",
        "const a = f(); let i = 0; while (i < 9) { ^a[i]; if (b()) i++ }",
        "const a = f(); for (let i = 0; ; i++) for (let j = 0; j < 9; j++) ^a[i * 9 + j]",
        "const a = f(); for (let i = 0; ; i++) for (let j = 0; j < 8; j++) ^a[9 * i + j]",
        "const a = f(), b = 9; for (let i = 0; ; i++) for (let j = 0; j < b; j++) ^a[i * b + 1 + j]",
        "const a = f(); for (let i = 0; ; i += b) for (let j = 0; j < b; j++) ^a[j + i]",
        "const a = f(); for (let i = 0; ; i += 9) for (let j = i; j < i + 9; j++) ^a[j]",
        "const a = f(); for (let i = 0; i < 9; i++) for (let j = i; j < b; j += 9) ^a[j]",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < 9; j++) a[^i][j]",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < i + 9; j++) a[^i][j]",
        "const a = f(); for (const b of a) for (let c = b.first; c; c = c.next) ^c.d",
        "const a = f(); for (const b of a) for (const c in b) ^b[c]",
        "const a = f(); for (const b of a) for (const c of Object.keys(b)) b[^c].d",
        "const a = f(); for (const b in c) ^a[b]",
        "const a = f(); for (let i = 0; ; i++) ^a[i * i]",
        "const a = f(); for (let i = 0; ; i += 9) for (const b of a.slice(i, i + 9)) ^b.c",
        "const a = f(); for (let i = 0; ; i += 9) for (const b of a.slice(i, 9 + i)) ^b.c",
        "const a = f(); for (let i = 0; ; i += 9) for (const b of a.slice(i, i + 8)) ^b.c",
        "const a = f(); for (let i = 0; ; i++) for (const b of a.slice(i * 9, (i + 1) * 9)) ^b.c",
        "const a = f(); for (let i = 0; ; i++) for (const b of a[i].slice(i)) ^b.c",
    ];
    expect_pace(Pace::Once, 1, &texts);
}

#[test]
fn value_that_a_loop_keeps_is_seen_again() {
    let texts = [
        "const a = f(); for (;;) ^a.b",
        "const a = f(); for (;;) a.^b.c",
        "const a = f(); for (;;) ^a[0]",
        "const a = f(); for (;;) for (const b of a) ^b.c",
        "const a = f(); for (;;) for (const ^b of a);",
        "const a = f(); for (;;) g.push(Number(^a.b))",
        "const { a } = f(); for (;;) ^a.b",
        "const a = f(), b = { a }; for (;;) b.^a.c",
        "for (;;) process.^env.A",
        "function g(a) { for (;;) ^a.b }",
        "const a = f(); for (const b of c.filter(d => g(d))) ^a.e",
        "class A { constructor() { this.b = g; for (;;) this.^b.c } }",
        "const a = f(); for (let i = 0; ; i++) for (let j = i + 1; j < a.length; j++) ^a[j]",
        "const a = f(); for (let i = 0; ; i++) for (let j = i - 1; j >= 0; j--) ^a[j]",
        "const a = f(); for (let i = 0; ; i += 2) for (let j = i; 9 > j; j++) ^a[j]",
        "const a = f(); for (let i = 0; ; i++) { let j = i; while (j !== 9) ^a[j++] }",
        "const a = f(); a.forEach((b, i) => { for (let j = i; j < 9; j++) ^a[j] })",
        "const a = [], b = f().c[a.length]; a.push(b); for (;;) ^b.d",
        "const a = []; a.length; const b = f().c[a.length]; a.push(b); for (;;) ^b.d",
        "const a = f(); for (let i = 0; ; i++) for (const b of a.slice(i + 1)) ^b.c",
        "const a = f(); for (let i = 0; ; i++) for (const b of a.slice(0, i)) ^b.c",
        "const a = f(); for (let i = 0; ; i++) for (const b of a.slice(-i)) ^b.c",
        "const a = f(); for (let i = 0; ; i++) for (const b of a.slice(i, 9).filter(g)) ^b.c",
        "const a = f(); for (let i = 0; ; i++) { const b = a.slice(i); for (let j = 0; j < b.length; j++) b[^j].c }",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < 9; j++) { ^a[j]; continue }",
        "const a = f(); for (let i = 0; ; i++) b: for (let j = i; j < 9; j++) { ^a[j]; for (;;) continue b }",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < 9; j++) { ^a[j]; for (;;) break }",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < 9; j++) switch (^a[j]) { case 1: break }",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < 9; j++) b: { ^a[j]; break b }",
    ];
    expect_pace(Pace::EachPass, 1, &texts);
    let among_calls = [
        "const a = f(); for (;;) { ^a.b; g() }",
        "const a = f(); for (;;) { ^a.b; await g }",
        "const a = f(); for (;;) { ^a.b; new G() }",
        "const a = f(); function g() { ^a.b } for (;;) g()",
        "const a = f(); for (let i = 0; ; i++) a.slice(i).forEach(b => ^b.c)",
        "const a = f(); for (let i = 0; ; i++) a.slice(i).^forEach(g)",
    ];
    expect_pace(Pace::EachPassAmongCalls, 1, &among_calls);
}

#[test]
fn pace_is_unknown_where_the_value_may_change_or_come_back() {
    let texts = [
        "const a = f(); for (const b of g()) ^a[b.c]",
        "const a = f(); for (let i = 0; i < 9; i++) ^a[i % 2]",
        "const a = f(); a.sort((b, c) => 0); function g() { a.pop() } f(g); for (;;) a[^0].b",
        "let a = f(); for (;;) { ^a.b; if (c) a = g() }",
        "let a = f(); function g() { a = f() } for (;;) ^a.b",
        "let a = f(); eval(b); for (;;) ^a.b",
        "const a = f(); function g() { a.b = 1 } f(g); for (;;) a.^b.c",
        "class A { b() { return ^this.c } }",
        "const a = f(); for (const b of a) for (;;) ^b.c",
        "for (;;) { const a = f(); for (;;) ^a.b }",
        "for (;;) { let a; switch (b) { case 1: a = f() } ^a.b }",
        "const a = f(); for (let i = 0; ; i++) for (let j = 0; ; j++) ^a[i + j]",
        "const a = f(); for (let i = 0; ; i += 1) for (let j = 0; ; j++) ^a[i + 1 - j]",
        "const a = f(); for (let i = 0; ; i++) b.map((c, j) => ^a[i + j])",
        "const a = f(); let i = 0; for (;;) { ^a[i]; if (b()) i++ }",
        "const a = f(); let i = 0; for (;;) { ^a[i]; b() && i++ }",
        "const a = f(); let i = 0; for (;;) { ^a[i]; i += 1; if (i > 8) i -= 8 }",
        "let a = f(); for (;;) { ^a.b; if (c()) a = a.next }",
        "const a = f(); for (;;) { a.^b.c; [a.b] = g }",
        "const a = f(); for (;;) { a.^b.c; ({ d: a.b } = g) }",
        "const a = f(); for (;;) { a.^b.c; for (a.b of g); }",
        "const a = f(); for (;;) { a.^b.c; Object.assign(a, g) }",
        "const a = f(); for (;;) { a[^0].b; if (c()) a.shift() }",
        "const a = f(); for (;;) { a.sort(); for (const b of a) ^b.c }",
        "const a = { b: f() }, g = f(); for (;;) { a.^b.c; g(a) }",
        "class A { constructor() { for (;;) { this.^b.c; this.b = g } } }",
        "const a = f(); class B { then() {} } function c() { ^a.d } function e() { c() } new B().then(e)",
        "const a = f(); for (let i = 0; ; i++) for (let j = 0; j < 9; j++) ^a[i * 2 + j]",
        "const a = f(); for (let i = 0; ; i++) for (let j = 0; j < b; j++) ^a[i * c + j]",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < i + 9; j++) ^a[j]",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < 9 && b; j++) ^a[j]",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < 9; j++) if (^a[j]) break",
        "const a = f(); for (let i = 0; i < 9; i++) for (let j = i; j < b; j += 2) ^a[j]",
        "const a = f(); for (let i = 0; ; ) { let j = i; while (j < 9) ^a[j++]; i = j }",
        "const a = f(); for (const b of a) for (let c = b; c; c = c.up) ^c.d",
        "const a = f(); for (const b of a) for (let c = b.up; c; c = c.up) ^c.d",
        "const a = f(); for (const b of c) for (const d in b) ^a[d]",
        "const a = f(); for (const b of c) for (const d of Object.keys(b)) a[^d].e",
        "const a = f(); for (const b of c) Object.keys(b).forEach(d => ^a[d])",
        "const a = f(); for (let i = 0; ; i++) for (let j = 0; ; j++) ^a[i * j]",
        "const a = f(); for (let i = 0; ; i++) for (const b of a.slice(i, i + 9)) ^b.c",
        "const a = f(); for (let i = 0; ; i += 2) for (const b of a.slice(i, i + 9)) ^b.c",
        "const a = f(); for (let i = 0; ; i += 2) for (let j = i; j < i + 9; j++) ^a[j]",
        "const a = f(); for (let i = 0; ; i += 2) for (let j = i; j < Math.min(i + 9, b); j++) ^a[j]",
        "const a = f(); for (let i = 0; ; i++) for (const b of a.slice(i)) if (^b.c) break",
        "const a = f(); for (let i = 0; ; i++) for (const b of a.slice(i).slice(0, 9)) ^b.c",
        "const a = f(); for (let i = 0; ; i++) a.slice(i).some(b => ^b.c)",
        "const a = f(); for (let i = 0; ; i++) a.slice(i).^find(b => b.c)",
        "const a = f(); for (let i = 0; ; i++) a.slice(i)[^0].c",
        "const a = f(); let i = 0; function g() { i++ } for (;;) for (const b of a.slice(i, i + 9)) ^b.c",
        "const a = f(); b: for (let i = 0; ; i++) for (let j = i; j < 9; j++) if (^a[j]) continue b",
        "const a = f(); for (let i = 0; ; i++) b: for (let j = i; j < 9; j++) switch (^a[j]) { case 1: break b }",
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < 9; j++) { if (^a[j]) continue; break }",
        "const a = f(); for (let i = 0; ; i++) b: for (let j = i; j < 9; j++) { ^a[j]; for (;;) break b }",
        "const a = f(); (() => { for (let i = 0; ; i++) for (let j = i; j < 9; j++) { ^a[j]; for (;;) return } })()",
    ];
    expect_pace(Pace::Unknown, 1, &texts);
}

#[test]
fn list_may_get_other_elements_under_another_name() {
    let (list, lists) = (
        "for (const c of a) ^c.d",
        "for (const c of a) for (const d of c) ^d.e",
    );
    let cases = [
        ("const a = [], b = a;", "b.push(f());", list),
        ("const a = []; let b = a;", "b[0] = f();", list),
        ("const a = [], b = { a };", "b.a.push(f());", list),
        (
            "const a = []; function b() { return a }",
            "b().push(f());",
            list,
        ),
        ("const a = [], b = [];", "(f() ? a : b).push(f());", list),
        ("const a = []; function b() { a.push(f()) }", "b();", list),
        (
            "const a = []; function b() { a.push(f()) } b();",
            "b();",
            list,
        ),
        (
            "const a = []; const b = () => a.push(f()), g = () => b();",
            "g();",
            list,
        ),
        ("const a = []; function b(g) { g.push(f()) }", "b(a);", list),
        (
            "const a = f(); function b(g) { g.shift() } b([]);",
            "b(a);",
            list,
        ),
        ("const a = [[]];", "a[0].push(f());", lists),
        ("const a = [[]];", "a[0][1] = f();", lists),
        ("const a = [[]];", "a.at(0).pop();", lists),
        ("const a = [[]];", "const b = a[0]; b.push(f());", lists),
        ("const a = [[]];", "for (const b of a) b.push(f());", lists),
        ("const a = [[]];", "a.forEach(b => b.push(f()));", lists),
        ("const a = [[]];", "a.slice()[0].push(f());", lists),
        ("const a = new Map();", "a.get(0).push(f());", lists),
        (
            "const a = [[]]; function b(g) { g.push(f()) } b([]);",
            "b(a[0]);",
            lists,
        ),
        (
            "const a = [[]]; function b(g) { g[0].push(f()) } b([]);",
            "b(a);",
            lists,
        ),
    ];
    for (before, change, read) in cases {
        let inside = format!("{before} for (;;) {{ {change} {read} }}");
        expect_pace(Pace::Unknown, 1, &[&inside]);
        let in_front = format!("{before} for (;;) {{ {change} }} for (;;) {read}");
        expect_pace(Pace::EachPass, 1, &[&in_front]);
    }
    let same_elements = [
        "const a = [[]]; for (;;) { a[0].slice().push(b); for (const c of a) for (const d of c) ^d.e }",
        "const a = [[]]; for (;;) { a[0].push(1, 'b'); for (const c of a) for (const d of c) ^d.e }",
        "const a = [[]]; for (;;) { a[0][1] += b; for (const c of a) for (const d of c) ^d.e }",
        "const a = [[]]; for (;;) { a[0][1] = b * 2; for (const c of a) for (const d of c) ^d.e }",
        "const a = [], b = a.slice(); for (;;) { b.push(g); for (const c of a) ^c.d }",
    ];
    expect_pace(Pace::EachPass, 1, &same_elements);
}

#[test]
fn function_that_changes_a_list_may_run_at_any_time() {
    let texts = [
        "const a = []; export function b() { a.pop() } for (;;) for (const c of a) ^c.d",
        "const a = []; function b() { a.pop() } f(b); for (;;) for (const c of a) ^c.d",
        "const a = []; function b() { a.pop() } setTimeout(b); for (;;) for (const c of a) ^c.d",
        "const a = []; function* b() { a.pop() } b(); for (;;) for (const c of a) ^c.d",
        "const a = []; async function b() { for (;;) a.push(await f()) } b(); for (;;) for (const c of a) ^c.d",
        "const a = []; async function b() { for (;;) a.push(await f()) } const g = () => b(); g(); for (;;) for (const c of a) ^c.d",
        "const a = []; function b() { a.pop() } b(); export function g() { for (const c of a) ^c.d }",
        "const a = []; export function g() { for (const c of a) ^c.d } for (;;) { a.pop(); g() }",
        "const a = []; export function g() { for (const c of a) ^c.d } for (;;) a.push(await f())",
        "const a = []; function g() { for (const c of a) ^c.d } g(); for (;;) { a.pop(); g() }",
    ];
    expect_pace(Pace::Unknown, 1, &texts);
    let done = [
        "const a = []; async function b() { for (;;) a.push(await f()) } await b(); for (;;) for (const c of a) ^c.d",
        "const a = []; async function b() { a.push(await f()) } b(); for (;;) for (const c of a) ^c.d",
    ];
    expect_pace(Pace::EachPass, 1, &done);
    let filled = [
        "const a = []; for (;;) a.push(f()); export function g() { for (const c of a) ^c.d }",
        "const a = []; function b() { a.pop() } b(); function g() { for (const c of a) ^c.d } for (;;) g(), g()",
    ];
    expect_pace(Pace::EachCall, 1, &filled);
}

#[test]
fn function_that_only_reads_its_argument_leaves_it_alone() {
    let called = |function: &str| {
        format!("const a = [f()]; {function} for (;;) {{ b(a); for (const c of a) ^c.d }}")
    };
    let read = [
        "function b(e) { for (const g of e) h(g) }",
        "function b(e) { return e.length + e[0] }",
        "const b = e => e.map(h);",
        "function b(e) { return g(e) } function g(h) { return h[0] }",
        "function b(e) { console.log(e) }",
        "function b(e) { return [...e].sort() }",
    ];
    for function in read {
        expect_pace(Pace::EachPassAmongCalls, 1, &[&called(function)]);
    }
    let touched = [
        "function b(e) { e.pop() }",
        "function b(e) { e.g() }",
        "function b(e) { return e }",
        "function b(e) { kept = e }",
        "function b(e) { const g = e; g.h() }",
        "function b(e) { b.g(e) }",
        "function b(e) { b(e) }",
        "function b(e) { Object.assign(e, g) }",
        "function b(e) { arguments[0].pop() }",
        "function b(...e) { e[0].pop() }",
        "function b({ length }) {}",
        "function b() {}",
        "function b(e) { eval(g) }",
        "let b = f(); b = f();",
    ];
    for function in touched {
        expect_pace(Pace::Unknown, 1, &[&called(function)]);
    }
    let method = "const a = [f()]; class B { b(e) { for (const c of e) ^c.d } } const g = new B(); for (;;) g.b(a)";
    expect_pace(Pace::EachPassAmongCalls, 1, &[method]);
}

#[test]
fn field_that_only_changes_in_front_of_a_loop_stays() {
    let cases = [
        ("const a = f();", "a.b = g;"),
        ("const a = f();", "a.b.push(g);"),
        ("const a = f(), h = a.b;", "h.push(g);"),
        ("const a = f(), { b } = a;", "b.push(g);"),
        ("const a = f();", "for (const h of a.b) h.push(g);"),
        ("const a = f(); function h() { a.b = g }", "h();"),
        (
            "const a = f(); function h(i) { i.push(g) } h([]);",
            "h(a.b);",
        ),
        (
            "class A { b; set(h) { this.b = h } } const a = new A();",
            "a.set(g);",
        ),
    ];
    for (before, change) in cases {
        let read = "for (const c of a.b) ^c.d";
        let inside = format!("{before} for (;;) {{ {change} {read} }}");
        expect_pace(Pace::Unknown, 1, &[&inside]);
        let in_front = format!("{before} for (;;) {{ {change} }} for (;;) {read}");
        expect_pace(Pace::EachPass, 1, &[&in_front]);
    }
    let out_of_sight = [
        "const a = f(); export function g(h) { h.b = 1 } for (;;) a.^b.c",
        "const a = f(); for (;;) a.b = g; export function h() { for (;;) a.^b.c }",
        "const a = f(); class G { get b() {} } for (;;) a.^b.c",
    ];
    expect_pace(Pace::Unknown, 1, &out_of_sight);
    let key = "const a = [], g = f(); for (;;) { a[g.b].push(h); g.^b.c }";
    expect_pace(Pace::EachPass, 1, &[key]);
}

#[test]
fn loop_in_a_package_may_end_early_too() {
    let (text, places) = text_and_places(
        "const a = f(); for (let i = 0; ; i++) for (let j = i; j < 9; j++) if (^a[j]) break",
    );
    let outlines = unlinked_outlines_of(&[b"", text.as_bytes()], &[]);
    let outline = outlines[1].as_ref().expect("an outline");
    assert_eq!(pace_at(outline, places[0], 1), Pace::Unknown);
}

#[test]
fn access_out_of_loops_goes_by_the_function() {
    expect_pace(Pace::Once, 0, &["const a = f(); for (;;) ^a.b"]);
    expect_pace(Pace::Once, 0, &["export function g(a) { for (;;) ^a.b }"]);
    expect_pace(
        Pace::EachCall,
        0,
        &["const a = f(); export function g() { ^a.b }"],
    );
    expect_pace(Pace::EachPass, 0, &["const a = f(); b.forEach(() => ^a.b)"]);
    let touched = "const a = f(); function g() { a.^b.c } for (;;) { g(); a.d() }";
    expect_pace(Pace::Unknown, 0, &[touched]);
    expect_pace(
        Pace::Once,
        0,
        &["const a = f(); for (;;) { a.^b.c; a.d() }"],
    );
}

#[test]
fn field_that_a_package_changes_is_one_of_its_own() {
    let (reader, places) = text_and_places("const a = f(); for (;;) a.^b.c");
    let writer = "export function g(d) { d.b = 1 }";
    let pace = |texts: [&str; 2], module: usize| {
        let mut outlines = unlinked_outlines_of(&texts.map(str::as_bytes), &[]);
        Outline::link(&mut outlines, &run_serially);
        pace_at(outlines[module].as_ref().expect("an outline"), places[0], 1)
    };
    assert_eq!(pace([&reader, writer], 0), Pace::EachPass);
    assert_eq!(pace([writer, &reader], 1), Pace::Unknown);
}

#[test]
fn source_is_where_the_outermost_value_comes_from() {
    use SourceKind::{
        Argument, ArgumentOfCallback, Data, Expression, Global, Import, ImportOfRuntime,
        ObjectLiteral, SeenByEval,
    };
    let cases = [
        ("const a = f(); a.^b.c", Expression, "f()"),
        ("const a = { b: f() }; a.^b.c", Expression, "f()"),
        ("const a = require(b); ^a.c()", Expression, "require(b)"),
        ("const a = JSON.parse(b); ^a.c", Data, "JSON.parse(b)"),
        ("const a = fs.statSync(b); ^a.c", Data, "fs.statSync(b)"),
        ("process.^env.A", Data, "process.env"),
        ("^process.exit()", Global, "process"),
        ("const a = {}; ^a[b] = c", ObjectLiteral, "{}"),
        ("import a from 'a'; ^a.b", Import, ""),
        ("import a from 'node:a'; ^a.b", ImportOfRuntime, ""),
        ("function g(a) { ^a.b }", Argument, "function g(a) { a.b }"),
        ("function g(a) { ^a.b } g(f())", Expression, "f()"),
        ("f(a => ^a.b)", ArgumentOfCallback, "a => a.b"),
        ("f().then(a => ^a.b)", Expression, "f()"),
        (
            "const a = []; eval(b); for (const c of a) () => ^c.d",
            SeenByEval,
            "a",
        ),
    ];
    for (marked, kind, source) in cases {
        let (text, _) = text_and_places(marked);
        let found = answers(marked, |outline, at| {
            let reading = outline.reading_at(at).expect("a reading");
            let range = reading.source.start as usize..reading.source.end as usize;
            (reading.source_kind, &text[range])
        });
        assert_eq!(found, [(kind, source)], "{marked}");
    }
}

#[test]
fn last_property_of_a_literal_counts_unless_a_spread_follows() {
    for others in [String::new(), "c: 1, ".repeat(40)] {
        let source_behind = |properties: &str| {
            let marked = format!("const a = {{ {properties} {others} }}; a.^b.d");
            let (text, _) = text_and_places(&marked);
            let start_at = |outline: &Outline, at| Some(outline.reading_at(at)?.source.start);
            answers(&marked, start_at)[0].map(|it| text.as_bytes()[it as usize])
        };
        assert_eq!(source_behind("b: f(), b: g(),"), Some(b'g'));
        assert_eq!(source_behind("...e, b: f(),"), Some(b'f'));
        assert_eq!(source_behind("b: f(), ...e,"), Some(b'{'));
        assert_eq!(source_behind("b() {},"), Some(b'{'));
    }
}

#[test]
fn accesses_to_one_value_take_one_path() {
    let text = "const a = f(); for (const b of a) { ^b.c; ^b['c']; ^b.d; const { ^c } = b }";
    let paths = answers(text, |outline, at| outline.reading_at(at).map(|it| it.path));
    let is_like_first: Vec<bool> = paths.iter().map(|&it| it == paths[0]).collect();
    assert_eq!(is_like_first, [true, true, false, true]);
    let apart = [
        "let a = null, b = null; if (c) a = b = f(); for (;;) ^a.d = ^b.d",
        "let a, b; if (c) a = b = f(); for (;;) ^a.d = ^b.d",
        "let a = f(), b = a; if (c) b = g(); for (;;) ^a.d = ^b.d",
        "for (;;) f()^.d()^.d",
        "try {} catch ({ ^a }) {} try {} catch ({ ^a }) {}",
    ];
    for text in apart {
        let (text, places) = text_and_places(text);
        let outline = outline_of(&text, &[]);
        let path_at = |at| (outline.readings.iter()).rfind(|it| it.reported_at <= at);
        let paths = [places[0], places[1]].map(|at| path_at(at).map(|it| it.path));
        assert!(paths[0] != paths[1] || paths[0].is_none(), "{text}");
    }
}

#[test]
fn entry_has_paces_if_the_same_value_is_put_in_again() {
    use Pace::{EachCall, EachPass, Unknown};
    let cases = [
        (
            "const a = ^f(); for (;;) for (const b of [...a]) ^b.c",
            Some(EachPass),
        ),
        (
            "const a = ^f(); for (;;) { const b = { ...a, d }; ^b.c }",
            Some(EachPass),
        ),
        (
            "const a = ^f(), b = []; for (;;) b.push(a); for (const c of b) ^c.d",
            Some(EachPass),
        ),
        (
            "const a = ^f(); export function g() { for (const b of [...a]) ^b.c }",
            Some(EachCall),
        ),
        (
            "const a = ^f(); for (;;) for (const b of [...a.d]) ^b.c",
            Some(Unknown),
        ),
        ("const a = ^f(); for (const b of [...a]) ^b.c", None),
        (
            "const a = ^f(); for (const b of a) { const c = { ...b }; ^c.d }",
            None,
        ),
        ("for (;;) for (const b of [...^f()]) ^b.c", None),
        (
            "for (;;) { const a = ^f(); for (const b of [...a]) ^b.c }",
            None,
        ),
    ];
    for (marked, expected) in cases {
        let (text, places) = text_and_places(marked);
        let outline = outline_of(text, &[]);
        let reading = outline.reading_at(places[1]).expect("a reading");
        let paces = outline.paces_of_entry(places[0], &reading.source);
        assert_eq!(paces.map(|it| it.at_depth(1)), expected, "{marked}");
    }
}

#[test]
fn work_on_bigints_covers_the_formula() {
    use WorkOnBigInts::{Arithmetic, Comparison};
    let cases = [
        ("let a = 0n; for (;;) a += ^b", Some(Arithmetic)),
        ("let a = 0n; for (;;) a += ^b.c", Some(Arithmetic)),
        ("let a = 0n; for (;;) a = ^b * c", Some(Arithmetic)),
        (
            "let a = BigInt(0); for (;;) a += BigInt(^b.c)",
            Some(Arithmetic),
        ),
        ("for (;;) (^a * b) % 9n", Some(Arithmetic)),
        ("for (;;) (^a & 1n) === 1n", Some(Arithmetic)),
        ("function f(a: bigint) { return ^a * b }", Some(Arithmetic)),
        (
            "function f(a: bigint[]) { for (const b of a) ^b * c }",
            Some(Arithmetic),
        ),
        (
            "class A { b: bigint | null } for (;;) ^c * d.b",
            Some(Arithmetic),
        ),
        (
            "const a = process.hrtime.bigint(); for (;;) ^a - b",
            Some(Arithmetic),
        ),
        ("for (;;) ^a.readBigInt64LE(0) - b", Some(Arithmetic)),
        ("for (;;) ^a.b < 9n", Some(Comparison)),
        ("for (;;) ^a === 9n", Some(Comparison)),
        ("let a = 0n, b = 0; for (;;) b += ^c", None),
        ("let a = 0n; for (;;) ^b + a + 'c'", None),
        ("function f(a: bigint[]) { return ^a.length * b }", None),
        ("let a = 0n; for (;;) ^b + Number(a)", None),
    ];
    for (text, work) in cases {
        assert_eq!(answers(text, Outline::work_on_bigints_at), [work], "{text}");
    }
}

#[test]
fn code_is_beside_a_yield_if_its_loop_tends_to_get_there() {
    let beside = [
        "^function* f() { for (;;) yield ^a.b }",
        "export ^function* f() { for (;;) { ^a.b; yield } }",
        "const f = ^function* () { for (;;) { if (b()) break; yield ^a.b } }",
        "class A { static ^*f() { for (;;) yield ^a.b } }",
        "^function* f() { for (;;) yield g() } function g() { return ^a.b }",
    ];
    for marked in beside {
        let (text, places) = text_and_places(marked);
        let outline = outline_of(text, &[]);
        assert!(outline.is_generator(places[0]), "{marked}");
        let found = outline.generator_that_yields_beside(places[1]);
        assert_eq!(found, Some(places[0]), "{marked}");
    }
    let apart = [
        "function* f() { yield ^a.b }",
        "function* f() { for (;;) if (^a.b()) yield }",
        "function* f() { for (;;) { if (^a.b()) continue; yield } }",
        "function* f() { for (;;) { for (;;) ^a.b; yield } }",
    ];
    for text in apart {
        let found = answers(text, Outline::generator_that_yields_beside);
        assert_eq!(found, [None], "{text}");
    }
}

#[test]
fn place_is_out_of_reach_if_it_takes_an_exception() {
    let loops = |outline: &Outline, at| outline.reach_of(at).map(|it| it.loops);
    let cases = [
        ("for (;;) ^a", Some(1)),
        ("for (;;) if (b) { ^a; break }", Some(0)),
        ("for (;;) if (b) { ^a; continue }", Some(1)),
        ("b: for (;;) for (;;) if (c) { ^a; continue b }", Some(1)),
        ("for (;;) b: for (;;) if (c) { ^a; continue b }", Some(2)),
        ("for (;;) throw ^a", None),
        ("for (;;) if (b) { if (c) throw ^a; break }", None),
        ("for (;;) if (b) { if (c) throw d; ^a; break }", Some(0)),
        ("for (;;) if (b) { if (c) { ^a; break } throw d }", None),
    ];
    for (text, expected) in cases {
        assert_eq!(answers(text, loops), [expected], "{text}");
    }
}

#[test]
fn share_says_what_else_an_access_sees() {
    use Share::{All, ManyAmongOthers, OneAmongOthers, Unknown};
    let cases = [
        ("const a = ^f(); for (const b of a) ^b.c", All),
        (
            "const a = []; for (;;) a.push(^f()); for (const b of a) ^b.c",
            All,
        ),
        (
            "const a = [{}, ^f()]; for (const b of a) ^b.c",
            OneAmongOthers,
        ),
        (
            "const a = [{}], d = ^f(); a.push(d); for (const b of a) ^b.c",
            OneAmongOthers,
        ),
        (
            "const a = new Map(); a.set(1, {}); a.set(2, ^f()); for (const b of a.values()) ^b.c",
            OneAmongOthers,
        ),
        (
            "const a = [{}]; for (;;) a.push(^f()); for (const b of a) ^b.c",
            ManyAmongOthers,
        ),
        (
            "const a = [{}, ...^f()]; for (const b of a) ^b.c",
            ManyAmongOthers,
        ),
        ("const a = ^f().map(b => b.c); for (const b of a) ^b.c", All),
        (
            "const a = [^f()]; for (;;) { const b = a.pop(); ^b.c; a.push(...b.d) }",
            All,
        ),
        (
            "const a = [{}, ^f()]; for (const b of a) { ^b.c; a.push(b.d) }",
            ManyAmongOthers,
        ),
        (
            "const a = [^f()]; for (;;) { const b = a.shift(); ^b.c; a.push(b) }",
            ManyAmongOthers,
        ),
        ("^f(); const a = g(); for (const b of a) ^b.c", Unknown),
    ];
    let share = |marked| {
        let (text, places) = text_and_places(marked);
        let outline = outline_of(text, &[]);
        let reading = outline.reading_at(places[1]).expect("a reading");
        outline.share_of(places[0], &reading.source)
    };
    for (marked, expected) in cases {
        assert_eq!(share(marked), expected, "{marked}");
    }
    let copies = "const a = ^f().map(b => ({ c: 1 })); for (const b of a) ^b.c";
    assert_eq!(share(copies), Share::OnlyTheList { call_at: 14 });
    let numbers = "const a = ^f().map(b => b.c | 0); for (const ^b of a);";
    assert_eq!(share(numbers), Share::OnlyTheList { call_at: 14 });
}

fn long_body() -> String {
    "c * d; ".repeat(60)
}

#[test]
fn read_has_a_part_in_its_loop() {
    use Part::{ChangingField, SameBehindCondition as Behind, SameInLoop};
    use Part::{ElementAtIndex, List, ListOfInnerLoop, NextElement, Other};
    let long = format!("for (;;) for (;;) {{ ^a.b; {} }}", long_body());
    let text = "b".repeat(400_000);
    let long_in_long_text = format!("{long} '{text}'");
    let short_in_long_text = format!("for (;;) for (;;) ^a.b; '{text}'; {}", long_body());
    let cases = [
        ("for (const ^b of a);", NextElement),
        ("try { for (const ^b of a); } catch {}", NextElement),
        ("for (const ^b of a) for (;;) b + 1", NextElement),
        ("for (const ^b of a) b[i++]", NextElement),
        ("for (let i = 0; ; i++) ^a[i]", ElementAtIndex),
        ("for (let i = 0; ; i++) ^a[i - 1]", ElementAtIndex),
        ("for (let i = 0; ; i++) ^a[(i * 7) % 9]", ElementAtIndex),
        ("for (let i = 0; ; i = i + 1) ^a[i]", ElementAtIndex),
        ("for (let i = 0; ; i++) ^a[Math.min(i, 9)]", ElementAtIndex),
        ("let i = a.length; while (i--) ^a[i]", ElementAtIndex),
        ("for (;;) ^a[0]", ElementAtIndex),
        ("for (const b of a) ^b[0]", ElementAtIndex),
        (
            "for (let i = 0; ; i++) try { ^a[i] } catch {}",
            ElementAtIndex,
        ),
        ("for (let i = 0; ; i++) ^a[i].b[i]", ElementAtIndex),
        (
            "export function g(b, c) { for (let i = c; ; i++) ^b[i] }",
            ElementAtIndex,
        ),
        ("for (let i = 0; i < ^a.length; i++) a[i]", List),
        ("for (let i = 0; ; i++) ^a.b[i]", List),
        ("for (let i = 0; ; i++) ^a.b.c[i]", List),
        ("for (;;) for (const b of ^a.c);", List),
        ("for (;;) { const b = ^a.c; for (const d of b); }", List),
        ("for (;;) { const { ^b } = a; for (const c of b); }", List),
        (
            "function g(b) { for (const c of b); } for (;;) g(^a.d)",
            List,
        ),
        ("for (const ^b of a) for (const c of b);", ListOfInnerLoop),
        ("for (const b of a) for (const c of ^b.d);", ListOfInnerLoop),
        (
            "for (const b of a) for (let i = 0; ; i++) ^b.c[i]",
            ListOfInnerLoop,
        ),
        (
            "for (let i = 0; ; i++) for (let j = 0; ; j++) ^a[i][j]",
            ListOfInnerLoop,
        ),
        (
            "for (const { ^b } of a) for (const c of b);",
            ListOfInnerLoop,
        ),
        ("for (;;) for (;;) ^a.b", SameInLoop),
        ("for (;;) for (;;) a.^b.c", SameInLoop),
        ("for (;;) for (;;) { const { ^b } = a }", SameInLoop),
        ("for (const b of a) for (;;) ^b.c", SameInLoop),
        ("c.forEach(() => { for (;;) ^a.b })", SameInLoop),
        ("for (;;) for (;;) if (^a.b) g()", SameInLoop),
        ("for (;;) for (;;) if (c()) ^a.b; else break", SameInLoop),
        ("for (;;) for (;;) { if (c()) break; ^a.b }", SameInLoop),
        ("for (;;) for (;; ^a.b) if (c()) continue", SameInLoop),
        (
            "for (;;) d: for (;;) { if (c()) break d; ^a.b }",
            SameInLoop,
        ),
        (
            "d: for (;;) for (;;) { if (c()) continue d; ^a.b }",
            SameInLoop,
        ),
        ("for (;;) for (;;) if (a.c) ^a.b", SameInLoop),
        ("for (;;) for (;;) !a.c && ^a.b", SameInLoop),
        ("for (;;) for (;;) a.c ?? ^a.b", SameInLoop),
        ("for (;;) for (;;) if (a.c && !a.d) ^a.b", SameInLoop),
        ("for (;;) for (;;) if (a.c != null) ^a.b", SameInLoop),
        ("for (;;) for (;;) if (a.c === undefined) ^a.b", SameInLoop),
        ("for (;;) for (;;) if (typeof a.c === 'd') ^a.b", SameInLoop),
        ("for (;;) for (;;) if ('c' in a) ^a.b", SameInLoop),
        ("for (;;) for (;;) if (c() || d()) ^a.b", SameInLoop),
        ("for (;;) for (;;) if (c() && d()); else ^a.b", SameInLoop),
        ("for (;;) for (;;) !(c() && d()) ? ^a.b : 0", SameInLoop),
        ("for (;;) for (;;) { if (a.c) continue; ^a.b }", SameInLoop),
        (
            "for (;;) for (;;) { if (c() && d()) continue; ^a.b }",
            SameInLoop,
        ),
        (
            "for (;;) for (;;) { if (c()) { if (d()) continue } ^a.b }",
            SameInLoop,
        ),
        (
            "for (;;) for (;;) switch (c()) { case 1: case 2: ^a.b }",
            SameInLoop,
        ),
        ("for (;;) for (let i = 0; ; i++) if (c[i]) ^a.b", SameInLoop),
        (
            "for (;;) for (let i = 0; ; i++) if (c[i + 1]) ^a.b",
            SameInLoop,
        ),
        ("for (;;) () => { for (;;) ^a.b }", SameInLoop),
        ("function g() { for (;;) ^a.b } for (;;) g()", SameInLoop),
        ("class C { d() { for (;;) ^this.b } }", SameInLoop),
        ("class C { static b } for (;;) for (;;) ^C.b", SameInLoop),
        ("for (;;) for (;;) ^a.b = 1", SameInLoop),
        ("for (;;) for (;;) ^a.b += 1", ChangingField),
        ("for (;;) for (;;) ^a.b++", ChangingField),
        ("for (;;) for (;;) a.b = ^a.b + 1", ChangingField),
        ("function g() { for (;;) ^a.b } g()", Other),
        (&short_in_long_text, SameInLoop),
        ("for (;;) for (;;) if (c()) ^a.b", Behind),
        ("for (;;) for (;;) { a.b; if (c()) ^a.b }", Behind),
        ("for (;;) for (;;) if (c()) ^a.b; else a.b", Behind),
        ("for (;;) for (;;) if (c()) ^a.b; else continue", Behind),
        ("for (;;) for (;;) if (c()) { const { ^b } = a }", Behind),
        ("for (;;) for (;;) c() ? ^a.b : 0", Behind),
        ("for (;;) for (;;) c() && ^a.b", Behind),
        ("for (;;) for (;;) if (a.c > 1) ^a.b", Behind),
        ("for (;;) for (;;) if (a.c === 1) ^a.b", Behind),
        ("for (;;) for (;;) if (a.c.length) ^a.b", Behind),
        ("for (;;) for (;;) if (a.c[0]) ^a.b", Behind),
        ("for (;;) for (;;) if (a.c && d()) ^a.b", Behind),
        ("for (;;) for (;;) if (c() || d()); else ^a.b", Behind),
        ("for (;;) for (;;) switch (c()) { case 1: ^a.b }", Behind),
        (
            "for (;;) for (;;) switch (a.c) { case 1: break; case 2: ^a.b }",
            Behind,
        ),
        ("for (;;) for (;;) { if (c()) continue; ^a.b }", Behind),
        (
            "for (;;) for (;;) { if (c()); else continue; ^a.b }",
            Behind,
        ),
        (
            "for (;;) for (;;) { if (c() || d()) continue; ^a.b }",
            Behind,
        ),
        ("for (;;) for (;;) d: { if (c()) break d; ^a.b }", Behind),
        ("for (;;) d: for (;;) { if (c()) continue d; ^a.b }", Behind),
        ("for (;;) for (let i = 0; ; i++) if (c[i * 4]) ^a.b", Behind),
        (
            "for (;;) for (let i = 0; ; i++) if (i % 3) c[i] = ^a.b",
            Behind,
        ),
        ("for (let i = 0; ; i++) for (;;) if (c[i]) ^a.b", Behind),
        ("for (;;) for (const c of d) if (c) ^a.b", Behind),
        (&long_in_long_text, Other),
        ("for (;;) ^a.b", Other),
        ("for (;;) for (;;) ^a.b()", Other),
        ("for (;;) for (;;) ^a?.b", Other),
        ("for (;;) for (;;) Math.max(^a.b, 1)", SameInLoop),
        ("for (;;) for (;;) Number(^a.b)", Other),
        ("for (;;) for (;;) new C(^a.b)", Other),
        ("for (;;) for (;;) ^process.exitCode", Other),
        ("for (;;) for (;;) ^(0, a).b", Other),
        ("for (;;) for (;;) { const { ...^b } = a }", Other),
        ("for (;;) for (;;) { ^a.b; try {} catch {} }", Other),
        ("try { for (;;) for (;;) ^a.b } finally {}", Other),
        ("for (;;) for (const b of a) ^b.c", Other),
        (&long, Other),
        ("for await (const ^b of a);", Other),
        ("for (const [^b] of a);", Other),
        ("for (const b of a) ^b.length", Other),
        ("for (const b in a) ^a[b]", Other),
        ("for (const b of g()) ^a[b]", Other),
        ("for (let i = 0; ; i++) ^a['b' + i]", Other),
        ("for (let i = ''; ; i += 'b') ^a[i]", Other),
        ("for (let i = 'b'; ; i += 1) ^a[i]", Other),
        ("for (let i = 0; ; i = g()) ^a[i]", Other),
        ("for (let i = 0; ; i++) () => ^a[i]", Other),
        ("try { for (let i = 0; ; i++) ^a[i] } catch {}", Other),
        ("for (const b of a.c) ^a.d", Other),
        ("for (const b of a.c); for (;;) g(^a.c)", Other),
        ("for (let i = 0; ; i++) a[^i].b[i]", Other),
    ];
    for (text, expected) in cases {
        let found = answers(
            &format!("const a = f(); let i = 0; {text}"),
            |outline, at| outline.reading_at(at).map_or(Other, |it| it.part),
        );
        assert_eq!(found, [expected], "{text}");
    }
    let found = answers(
        "const a = f(); for (;;) for (;;) `${^a.b}`",
        |outline, at| outline.reading_at(at).map(|it| it.part),
    );
    assert_eq!(found, [None, Some(Other)]);
}

#[test]
fn use_of_the_elements_tells_what_they_are() {
    use Items::{Lists, Objects, Plain};
    let cases = [
        ("for (const ^b of a) b.c", Objects),
        ("for (const ^b of a) b.map(g)", Objects),
        ("for (const ^b of a) { const { c } = b }", Objects),
        ("for (const ^b of a); for (const c of a) c.d", Objects),
        ("for (let i = 0; ; i++) ^a[i].b", Objects),
        ("for (let i = 0; i < ^a.length; i++) a[i].b", Objects),
        ("for (;;) for (const b of ^a.c) b.d", Objects),
        ("for (const ^b of a) b[0]", Objects),
        ("for (const ^b of a) b[c]", Objects),
        ("for (const b of a) for (const ^c of b) c.d", Objects),
        ("for (const ^b of a) for (const c of b);", Lists),
        ("for (const b of a) for (const ^c of b);", Lists),
        ("for (const b of a) for (let i = 0; ; i++) ^b[i]", Lists),
        ("for (let i = 0; ; i++) ^a[i][i]", Lists),
        ("for (const ^b of a) b + 1", Plain),
        ("for (const ^b of a) b.length", Plain),
        ("for (const ^b of a) b.toFixed()", Plain),
        ("for (const ^b of a) b.startsWith(c)", Plain),
        ("for (const b of a) for (const ^c of b.d);", Plain),
        (
            "class B { c() { for (const ^d of this.e); } f() { for (const d of this.e) d.g } }",
            Objects,
        ),
        (
            "class B { c() { for (const ^d of this.e); } } class F { c() { for (const d of this.e) d.g } }",
            Plain,
        ),
    ];
    for (text, expected) in cases {
        let found = answers(&format!("const a = f(); {text}"), |outline, at| {
            outline.reading_at(at).map(|it| it.items)
        });
        assert_eq!(found, [Some(expected)], "{text}");
    }
}

#[test]
fn key_that_changes_counts_for_what_is_behind_it() {
    use Key::{Name, OwnName, Unknown};
    let cases = [
        ("for (const b in a) ^a[b]", Some(OwnName)),
        ("for (const b of Object.keys(a)) ^a[b]", Some(OwnName)),
        ("Object.keys(a).forEach(b => ^a[b])", Some(OwnName)),
        ("for (const b in a) a[^b].c", Some(OwnName)),
        ("for (const b in a) ^a[b + 'c']", Some(Name)),
        ("for (const b in c) ^a[b]", Some(Name)),
        ("for (let i = 0; ; i++) ^a['b' + i]", Some(Name)),
        ("for (const b of c) ^a[String(b)]", Some(Name)),
        ("Object.keys(c).forEach(b => ^a[b])", Some(Name)),
        ("for (const b of c) ^a[b]", Some(Unknown)),
        ("for (const b of c) { const d = a[b]; ^d.e }", Some(Unknown)),
        (
            "for (const b of c) for (const d of a[b]) ^d.e",
            Some(Unknown),
        ),
        ("export function g(b) { return ^a[b] }", Some(Unknown)),
        ("export function g(b: number) { return ^a[b] }", None),
        ("for (const b of c) { const d = a[b]; for (;;) ^d.e }", None),
        ("const b = g(); for (;;) ^a[b]", None),
        ("for (let i = 0; ; i++) ^a[i]", None),
        ("for (const b of c) ^a[b.charCodeAt(0)]", None),
        ("c.forEach((b, i) => ^a[i])", Some(Unknown)),
        ("_.map(c, (b, i) => ^a[i])", Some(Unknown)),
        ("c.map((b, i) => ^a[i])", None),
        ("Array.from(c, (b, i) => ^a[i])", None),
        ("[...c].forEach((b, i) => ^a[i])", None),
        ("c.filter(d).forEach((b, i) => ^a[i])", None),
        ("JSON.parse(c).forEach((b, i) => ^a[i])", None),
        (
            "export function g(c: string[]) { c.forEach((b, i) => ^a[i]) }",
            None,
        ),
    ];
    for (text, expected) in cases {
        let found = answers(&format!("const a = f(); {text}"), |outline, at| {
            outline.reading_at(at).and_then(|it| it.key)
        });
        assert_eq!(found, [expected], "{text}");
    }
}

#[test]
fn operands_are_kept_where_a_loop_may_get_one_faster() {
    use Role::{ElementAt, FieldAt, Other, ResultOfCallAt, Target, Text};
    let element = |is_in_simple_loop| Role::Element { is_in_simple_loop };
    let (simple, not_simple) = (element(true), element(false));
    let long = format!("for (const b of f()) {{ t += ^b; {} }}", long_body());
    let cases: [(&str, &[Role]); 41] = [
        ("for (const b of f()) t += ^b", &[simple]),
        ("for (const b of f()) t += ^b!", &[simple]),
        ("for (const b of f()) t += b ?? ^0", &[simple]),
        ("for (const b of f()) t = ^(t + b) % 9", &[simple]),
        ("for (const b of f()) ^-b", &[simple]),
        ("for (const b of f()) Math.^max(b, 1)", &[simple]),
        ("for (const b of f()) ^b + 1 + Number(c)", &[simple]),
        ("for (const b of f()) ^b + c.length", &[simple, Other]),
        ("for (const b of f()) ^b < c", &[simple, Other]),
        ("for (const b of f()) ^'c' + b", &[Text, simple]),
        (
            "for (const b of f()) this.c += ^b",
            &[Target, Other, simple],
        ),
        (
            "for (const b of f()) this.c = ^this.c + b",
            &[Target, Other, simple],
        ),
        ("for (const b of f()) this.c -= ^b", &[Other, simple]),
        ("for (const b of f()) c[d] += ^b", &[Other, simple]),
        ("for (const b of f()) for (;;) ^b + 1", &[not_simple]),
        ("for (const b of f()) { ^b + 1; for (;;); }", &[not_simple]),
        (
            "for (const b of f()) try { ^b + 1 } catch {}",
            &[not_simple],
        ),
        (
            "try { for (const b of f()) ^b + 1 } catch {}",
            &[not_simple],
        ),
        (&long, &[not_simple]),
        ("for (let i = 0; ; i++) t += ^a[i]", &[ElementAt(54)]),
        ("for (let i = 0; ; i++) t += ^a.b[i]", &[ElementAt(56)]),
        (
            "for (;;) { const b = a[0]; for (;;) ^b + 1 }",
            &[ElementAt(47)],
        ),
        ("for (;;) for (;;) t += ^a.b", &[FieldAt(49)]),
        ("for (;;) t += ^a.reduce(() => {})", &[ResultOfCallAt(42)]),
        (
            "for (;;) { const b = a.sort(); ^b + 1 }",
            &[ResultOfCallAt(49)],
        ),
        ("for (;;) t += ^a.sum()", &[ResultOfCallAt(42)]),
        ("for (;;) t += ^a.get()", &[]),
        (
            "const b = { c: 1 }; for (;;) for (;;) t += ^b.c",
            &[FieldAt(69)],
        ),
        (
            "for (;;) for (;;) { const b = a.b; for (;;) ^b + 1 }",
            &[Other],
        ),
        ("for (;;) { const b = a.sort(); for (;;) ^b + 1 }", &[Other]),
        ("for (const b of f()) t += ^a[b]", &[Other]),
        ("f().forEach(b => t += ^a[b])", &[Other]),
        ("for (;;) t += ^a.b", &[Other]),
        ("for (const b of f()) ^b.c + 1", &[Other]),
        ("for (const b of f()) ^new B(b) + 1", &[]),
        ("for (const b of f()) t += a ?? ^b.c", &[Other, Other]),
        ("for (const b of f()) t += b.c ? a : ^1", &[Other]),
        ("for (const b of f()) () => ^b + 1", &[Other]),
        ("for (let b of f()) { if (c) b = g(); ^b + 1 }", &[Other]),
        ("const b = a[0]; for (;;) ^b + 1", &[Other]),
        ("f().forEach(b => ^b + 1)", &[Other]),
    ];
    for (text, expected) in cases {
        let found = answers(
            &format!("const a = f(); let t = 0; {text}"),
            |outline, at| {
                let operands = outline.operands_at(at).iter();
                operands.map(|it| it.role).collect::<Vec<_>>()
            },
        );
        assert_eq!(found, [expected], "{text}");
    }
}

#[test]
fn operand_stays_if_the_innermost_loop_keeps_it() {
    let stays = [
        "for (;;) ^a & 1",
        "for (;;) ^a.b < 1",
        "for (;;) Math.^max(a, 1)",
        "for (const b of a) { const c = b.d; for (;;) ^c & 1 }",
        "function g() { return ^a & 1 } g(); g()",
        "function g(b) { return ^b & 1 } for (;;) g(a)",
        "export function g(b) { for (;;) ^b & 1 }",
        "class B { c() { for (;;) ^this.d & 1 } }",
        "c.forEach(() => ^a & 1)",
    ];
    let changes = [
        "for (const b of a) ^b & 1",
        "for (;;) for (const b of a) ^b.c & 1",
        "for (;;) ^f() & 1",
        "for (;;) { ^a.b & 1; a.b = f() }",
        "let b = f(); function g() { b = f() } for (;;) ^b & 1",
        "function g(b) { return ^b & 1 } g(a); g(a)",
        "function g(b) { return ^b & 1 } for (const c of a) g(c)",
        "class B { c() { return ^this.d & 1 } }",
        "a.forEach(b => ^b & 1)",
    ];
    for (texts, expected) in [(&stays[..], true), (&changes[..], false)] {
        for text in texts {
            let found = answers(&format!("const a = f(); {text}"), |outline, at| {
                outline.operands_at(at).iter().any(|it| it.stays)
            });
            assert_eq!(found, [expected], "{text}");
        }
    }
}

#[test]
fn operand_does_not_stay_in_a_field_that_another_file_changes() {
    let (reader, places) = text_and_places("const a = f(); for (;;) { g(a); ^a.b & 1 }");
    for (writer, stays) in [("c => { c.b++ }", false), ("c => { c.d++ }", true)] {
        let mut outlines = unlinked_outlines_of(&[reader.as_bytes(), writer.as_bytes()], &[]);
        (outlines.iter_mut().flatten()).for_each(|it| it.is_in_program = true);
        Outline::link(&mut outlines, &run_serially);
        let outline = outlines[0].as_ref().expect("an outline");
        let operands = outline.operands_at(places[0]).iter();
        let found: Vec<_> = operands.map(|it| (it.stays, it.is_overwritten)).collect();
        assert_eq!(found, [(stays, !stays)], "{writer}");
    }
}

#[test]
fn operand_is_a_date_if_the_file_says_so() {
    let dates = [
        "for (;;) ^-new Date()",
        "const a = new Date(); for (const b of c) ^b < a",
        "const a = []; a.push(new Date()); for (const b of a) ^b < c()",
        "const a = [new Date()]; for (let i = 0; ; i++) ^a[i] - c()",
        "export function a(b: Date) { return ^b < c() }",
        "export function a(b: Date[], i: number) { return ^b[i] < c() }",
        "class A { b: Date | null } for (const c of d) ^c.b < e()",
    ];
    let others = [
        "for (;;) ^-new Data()",
        "class Date {} for (;;) ^-new Date()",
        "const a = [new Date()]; for (const b of a) ^b.c < d()",
        "export function a(b: DateRange) { return ^b < c() }",
        "export function a(b: Date[]) { return ^b.length < c() }",
    ];
    for (texts, expected) in [(&dates[..], true), (&others[..], false)] {
        for text in texts {
            let found = answers(text, |outline, at| {
                outline.operands_at(at).iter().any(|it| it.is_date)
            });
            assert_eq!(found, [expected], "{text}");
        }
    }
}

#[test]
fn addition_says_what_it_adds() {
    use Addition::{OfFloat, OfTexts, Other, ToSum};
    let cases = [
        ("t += ^a", Some(ToSum)),
        ("t += ^1 + a", Some(ToSum)),
        ("t += 1 + (^a + b)", Some(ToSum)),
        ("t += a ?? ^0", Some(ToSum)),
        ("t = ^t + a", Some(ToSum)),
        ("t = ^a + t", Some(ToSum)),
        ("a.b += ^c", Some(ToSum)),
        ("a.b = ^a.b + c", Some(ToSum)),
        ("a.reduce((b, c) => ^b + c, 0)", Some(ToSum)),
        ("a.reduce((b, c) => ^c.d + b)", Some(ToSum)),
        ("a.reduce((b, c) => ^b + c, '')", Some(OfTexts)),
        ("a.reduce((b, c) => ^b + 1, 0)", Some(Other)),
        ("a.reduce((b, c) => ^c + d, 0)", Some(Other)),
        ("a.map((b, c) => ^b + d)", Some(Other)),
        ("a.b = ^a.c + d", Some(Other)),
        ("t = ^a + b", Some(Other)),
        ("t = ^t + 1", Some(Other)),
        ("f(^a + 1)", Some(Other)),
        ("t += ^a & 1", None),
        ("t += ^a.length", None),
        ("t -= ^a", None),
        ("f(^a + 0.5)", Some(OfFloat)),
        ("f(^a + -0.5)", Some(OfFloat)),
        ("f(^a + 4294967296)", Some(OfFloat)),
        ("f(^a + h)", Some(OfFloat)),
        ("f(^a + (h - 1))", Some(OfFloat)),
        ("f(^h + a.length)", Some(OfFloat)),
        ("t += ^a + h", Some(OfFloat)),
        ("g += ^a", Some(OfFloat)),
        ("a.b += ^0.5", Some(OfFloat)),
        ("a.reduce((b, c) => ^b + c, 0.5)", Some(OfFloat)),
        ("f(^a + 1.0)", Some(Other)),
        ("f(^a + ~h)", Some(Other)),
        ("f(^a + h * 2)", Some(Other)),
        ("f(^a * 2 + h)", Some(Other)),
        ("{ f(^a + g); g = b }", Some(Other)),
        ("s += ^a", Some(OfTexts)),
        ("s += ^h", Some(OfTexts)),
        ("t += ^a + ' '", Some(OfTexts)),
        ("t += a ? 'b' : ^c", Some(OfTexts)),
        ("f(^'a' + b)", Some(OfTexts)),
        ("f(^a + b + `c`)", Some(OfTexts)),
        ("{ let a = f(); a += '_'; f(^a + b) }", Some(OfTexts)),
    ];
    for (text, expected) in cases {
        let text = format!("let t = 0, s = '', g = 0.5; const h = 0.5; for (;;) {text}");
        assert_eq!(answers(&text, Outline::addition_at), [expected], "{text}");
    }
    assert_eq!(answers("t += ^a", Outline::addition_at), [None]);
}

#[test]
fn sums_in_sums_take_linear_time() {
    let left = ["b"; 2000].join(" + ");
    let right = "b + (".repeat(200) + "b" + &")".repeat(200);
    for sum in [left, right] {
        let outline = outline_of(format!("for (const b of a) {sum}"), &[]);
        assert!(outline.operands.len() < 10_000);
    }
}

#[test]
fn handover_has_a_place_a_kind_and_a_subject() {
    use HandoverKind::{Builtin, Call, Cast, Console, Decorator, Import, Store, Throw};
    let cases = [
        ("@^b class ^A {}", Decorator),
        ("class ^A { @^b c() {} }", Decorator),
        ("const ^A = @^b class {}", Decorator),
        ("const A = @^b class ^C {}", Decorator),
        ("const a = JSON.parse(b) as ^^A[]", Cast),
        ("const a: ^^A = await b.json()", Cast),
        ("const a = JSON.parse(b) as ^^A<string>", Cast),
        ("const a = JSON.parse(b) as ^c.^A", Cast),
        ("function g(): ^Promise<^A> { return b.json() }", Cast),
        ("class B { json() {} } const a: ^^A = c.json()", Cast),
        ("import b from 'b'; const a: ^^A = b()", Cast),
        ("const a = new ^A(), b = f(); b(^a)", Call),
        ("const a = [new ^A()], b = f(); b(^a[0])", Call),
        ("const a = new ^A(), b = f(); b({ c: ^a })", Call),
        ("const a = new ^A(), b = f(); b({ ...^a })", Call),
        ("const a = new ^A(), b = f(); b(() => ^a)", Call),
        ("function g(a: ^A, b) { b(^a) }", Call),
        ("class ^A { b(c) { c(^this) } }", Call),
        ("const ^A = class { b(c) { c(^this) } }", Call),
        ("const A = class ^B {}, c = f(); c(^new A())", Call),
        ("const a = ^{ c: 1 }, b = f(); b(^a)", Call),
        ("const a = ^[1], b = f(); b(^a)", Call),
        ("const a = new ^A(); b.c = ^a", Store),
        ("import b from 'b'; const a = new ^A(); b.c(^a)", Import),
        ("const a = new ^A(); throw ^a", Throw),
        ("const a = new ^A(); structuredClone(^a)", Builtin),
        ("const a = new ^A(); console.log(^a)", Console),
        (
            "const a = new ^A(); function b() { return ^a } setInterval(b)",
            Builtin,
        ),
        (
            "function b(c) { console.log(c) } const a = new ^A(); b(^a); b(1)",
            Console,
        ),
        (
            "const b = (c, ...d) => console.log(...d), a = new ^A(); b(1, 2, ^a)",
            Console,
        ),
        (
            "function b(c) { d(c) } function d(e) { throw e } const a = new ^A(); b(^a); b(1)",
            Throw,
        ),
        (
            "class B { c(d) { console.log(d) } } const a = new ^A(); this.c(^a)",
            Console,
        ),
        (
            "class B { c(d) { this.e(d) } e(f) { throw f } } const a = new ^A(); this.c(^a)",
            Throw,
        ),
    ];
    for (marked, kind) in cases {
        let (text, places) = text_and_places(marked);
        let found = outline_of(text, &[]).handovers.into_iter().any(|it| {
            let subject = match it.subject {
                Subject::TypeNamedAt(at) => at,
                Subject::ObjectLiteralAt(at) | Subject::ArrayLiteralAt(at) => at,
                Subject::Field(_) => return false,
            };
            it.to.kind == kind && places == [it.at.min(subject), it.at.max(subject)]
        });
        assert!(found, "{marked}");
    }
    let without = [
        "function b(c) {} b(new A())",
        "function b(c, d) { console.log(d) } b(new A(), 1); b(new A(), 2)",
        "function b(c) { console.log(c.d) } b(new A()); b(new A())",
        "function b(c) { this.push(c) } b(new A()); b(new A())",
        "class B {} new B(new A())",
        "const a = new A(); JSON.stringify(a); Object.keys(a); new Set([a])",
        "const a = new A(), b = f(); b(a.c)",
        "const a = [new A()]; a.map(b => b)",
        "function b() {} const a = b() as A",
        "class A { static b() {} static c(): A { return A.b() } }",
        "class B { c() {} } function d(e) { const a: A = e.c() }",
        "const a = JSON.parse(b) as any",
    ];
    for text in without {
        assert!(outline_of(text, &[]).handovers.is_empty(), "{text}");
    }
    let text = "class A { b: B; c; d(e) { e(this.b); e(this.c) } }";
    assert_eq!(outline_of(text, &[]).handovers.len(), 1);
}

#[test]
fn arguments_of_one_call_take_linear_time() {
    let text = format!("f({}^() => a)", "() => a, ".repeat(50_000));
    assert_eq!(answers(&text, Outline::runner_of), [Runner::Unknown]);
}

#[test]
fn name_of_a_method_leads_to_a_relay_if_it_is_unique() {
    let kinds = |text| {
        let handovers = outline_of(text, &[]).handovers.into_iter();
        handovers.map(|it| it.to.kind).collect::<Vec<_>>()
    };
    let twice = "class B { c(d) { console.log(d) } } class E { c(d) {} } this.c(new A())";
    assert_eq!(kinds(twice), [HandoverKind::Call]);
    let of_array = "class B { push(d) { console.log(d) } } this.push(new A())";
    assert_eq!(kinds(of_array), [HandoverKind::Call]);
}

#[test]
fn literals_that_refer_to_each_other_take_linear_time() {
    let mut text = String::from("const a0 = { b: f() };");
    for index in 1..40 {
        let before = format!("a{}.b", index - 1);
        let arguments = [&before[..]; 5].join(", ");
        text += &format!("const a{index} = {{ b: {before}.slice({arguments}) }};");
    }
    text += "for (const c of g()) ^c.d";
    expect_pace(Pace::Once, 1, &[&text]);
}

#[test]
fn package_hands_over_no_object_of_the_program() {
    let text = b"const a = new A(); console.log(a)";
    let outlines = unlinked_outlines_of(&[text, text], &[]);
    let counts = outlines.iter().flatten().map(|it| it.handovers.len());
    assert_eq!(counts.collect::<Vec<_>>(), [1, 0]);
}

#[test]
fn foreign_call_has_arguments_and_no_function_in_sight() {
    let text = "class A {} function b() {} d.$e(); d.$f(g); ^b(g); new ^A(g); new $H(g); $i";
    assert_eq!(
        answers(text, Outline::is_foreign_call),
        [false, true, false, false, true, false]
    );
}

#[test]
fn call_may_reach_an_own_function_by_a_parameter_or_a_name() {
    let text = "function a(b) { ^b() } class C { step() {} map() {} } f(d => ^d()); e.^step(); e.^map(); e.^g()";
    assert_eq!(
        answers(text, Outline::may_call_own_function),
        [true, false, true, false, false]
    );
}

#[test]
fn places_that_only_need_a_mark_are_found() {
    let text = "let $a; { let $b; eval(c) } { let $d } { let $e; eval(f) }";
    assert_eq!(
        answers(text, Outline::eval_that_sees),
        [Some(18), Some(18), None, Some(49)]
    );
    let text = "function a() { for (;;); } function b() {} ^a(); ^b(); c.^reduce(d); c.^e(d)";
    assert_eq!(
        answers(text, Outline::is_call_that_loops),
        [true, false, true, false]
    );
    let text = "({ get $a() {}, set $b(c) {}, $d() {} }); class E { get $f() {} }";
    assert_eq!(
        answers(text, Outline::is_accessor_of_literal),
        [true, true, false, false]
    );
    let text = "a.^json(); JSON.^parse(b); ^readFileSync(c); a.^spawn()";
    assert_eq!(
        answers(text, Outline::makes_data),
        [true, true, true, false]
    );
    let (text, places) =
        text_and_places("Object.^assign(a, b); Object.assign({}, b); Reflect.^set(a)");
    assert_eq!(outline_of(text, &[]).calls_that_change_shapes(), places);
}

#[test]
fn module_inside_a_bundle_has_a_top_level_too() {
    let text = "wrap({ a() { (() => b)() } })";
    let place = strings::index_of_char_usize(text.as_bytes(), b'b').expect("a place") as u32;
    let runs_once = |modules| runs_once(&outline_of(text, modules), place);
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
fn operator_converts_if_its_result_is_kept() {
    let text =
        "f($a | 0, $b >>> 0, ~^~c, ^+d, ^(e + g) | 0, $h + i | 0, $j | 1, ^-k, ^(l | 0) + m)";
    assert_eq!(
        answers(text, Outline::is_conversion),
        [true, true, true, true, true, false, false, false, false]
    );
    let text = "a += b ? c : ^+d; a += b ?? ^+c; f(^-a | 0, ^+a | 0, b ? c : ^+d)";
    assert_eq!(
        answers(text, Outline::is_conversion),
        [false, false, false, true, true]
    );
    let text = "f($a.b | 0, +$c.d); e += $g.h | 0";
    assert_eq!(answers(text, Outline::is_copied), [true, true, false]);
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
fn load_covers_its_keyword_and_what_gets_its_result() {
    use Load::{BuiltinModule, DataFile, LikeStaticImport, OtherModule};
    let load_at = |outline: &Outline, at| outline.load_at(at).map(|it| it.0);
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
        ("import(a.json5)", Some(OtherModule)),
        ("import(a + '.json')", Some(DataFile)),
        ("require(join(a, 'b.json'))", Some(DataFile)),
        ("import.meta.require(a)", Some(OtherModule)),
        ("module.require('fs')", Some(BuiltinModule)),
        ("createRequire(a)(b)", Some(OtherModule)),
        ("a.createRequire(b)('fs')", Some(BuiltinModule)),
        ("a(b); const a = createRequire(c)", Some(OtherModule)),
        ("a(b); const a = import.meta.require", Some(OtherModule)),
        ("a.require(b)", None),
        ("createRequire(a)", None),
    ];
    for (text, load) in cases {
        assert_eq!(load_at(&outline_of(text, &[]), 0), load, "{text}");
    }
    let cases = [
        ("await ^import('./a')", LikeStaticImport),
        ("const { ^a } = await import('../a')", LikeStaticImport),
        ("f((await ^import('./a')).b)", LikeStaticImport),
        (
            "import 'b'; const c = 1; function d() { e() } await ^import('./a')",
            LikeStaticImport,
        ),
        (
            "export function b() {} await ^import('./a'); export const c = 1",
            LikeStaticImport,
        ),
        ("b(); await ^import('./a')", OtherModule),
        ("b.c = 1; await ^import('./a')", OtherModule),
        ("if (b) throw c; await ^import('./a')", OtherModule),
        ("f(b(), await ^import('./a'))", OtherModule),
        ("await import('./b'); await ^import('./a')", OtherModule),
        ("export const b = 1; await ^import('./a')", OtherModule),
        ("await ^import('./a'); import 'b'", OtherModule),
        ("await ^import('./a'); export * from 'b'", OtherModule),
        ("await ^import('./a'); export { c } from 'b'", OtherModule),
        (
            "export * from 'b'; await ^import('./a'); export type { C } from 'c'; export {}",
            LikeStaticImport,
        ),
        ("await ^import('a')", OtherModule),
        ("await ^import('./' + a)", OtherModule),
        ("if (a) await ^import('./a')", OtherModule),
        ("try { await ^import('./a') } catch {}", OtherModule),
        ("for (;;) await ^import('./a')", OtherModule),
        ("async function a() { await ^import('./a') }", OtherModule),
    ];
    for (text, load) in cases {
        assert_eq!(answers(text, load_at), [Some(load)], "{text}");
    }
    let text = "const { $a } = require($b), { $c } = await import('fs'), { $e } = f; $g";
    assert_eq!(
        answers(text, load_at),
        [Some(OtherModule), None, Some(BuiltinModule), None, None]
    );
    let holders = [
        "const ^a = b ? ^require(c) : d",
        "const ^a = b ?? (await ^import(c))",
        "^let a; try { a = ^require(b) } catch {}",
        "let a, ^b; b = ^require(c)",
        "^function a(b) { return ^require(b) }",
        "const a = ^b => ^require(b)",
    ];
    for marked in holders {
        let load = text_and_places(marked).1[1];
        let found = answers(marked, Outline::load_at);
        assert_eq!(found, [Some((OtherModule, load)); 2], "{marked}");
    }
    let others = [
        "const ^a = require(b) ? c : d",
        "const ^a = require(b).c",
        "const ^a = b(require(c))",
        "^let a, b; b = require(c)",
        "^function a(b) { require(b) }",
    ];
    for marked in others {
        assert_eq!(answers(marked, load_at), [None], "{marked}");
    }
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
