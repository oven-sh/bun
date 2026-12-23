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
        "function b() { $a } b.call(c)",
        "function b() { $a } setTimeout(b)",
        "b.then(() => $a)",
        "b.then(c, () => $a)",
        "b().catch(() => $a)",
        "b.once('c', () => $a)",
        "const b = setTimeout(() => $a); clearTimeout(b)",
        "setTimeout(() => $a); b.refresh()",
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
        "function b() { $a } setInterval(b)",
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
    ];
    for (texts, expected) in [(&once[..], true), (&maybe_more[..], false)] {
        for text in texts {
            assert_eq!(answers(text, runs_once), [expected], "{text}");
        }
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
    assert!(outline_of(text, &[]).is_only_call(at(text, "b")));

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
    for text in ["b.reduce(c, () => $a)", "b.map(() => c, () => $a)"] {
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
    ];
    for (texts, expected) in [(&beside[..], true), (&apart[..], false)] {
        for text in texts {
            assert_eq!(answers(text, Outline::is_beside_wait), [expected], "{text}");
        }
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
    ];
    expect_pace(Pace::EachPass, 1, &texts);
    let among_calls = [
        "const a = f(); for (;;) { ^a.b; g() }",
        "const a = f(); for (;;) { ^a.b; await g }",
        "const a = f(); for (;;) { ^a.b; new G() }",
        "const a = f(); function g() { ^a.b } for (;;) g()",
    ];
    expect_pace(Pace::EachPassAmongCalls, 1, &among_calls);
}

#[test]
fn pace_is_unknown_where_the_value_may_change_or_come_back() {
    let texts = [
        "const a = f(); for (const b of g()) ^a[b.c]",
        "const a = f(); for (let i = 0; i < 9; i++) ^a[i % 2]",
        "const a = f(); a.sort((b, c) => 0); function g() { a.pop() } for (;;) a[^0].b",
        "let a = f(); for (;;) { ^a.b; if (c) a = g() }",
        "let a = f(); function g() { a = f() } for (;;) ^a.b",
        "let a = f(); eval(b); for (;;) ^a.b",
        "const a = f(); function g() { a.b = 1 } for (;;) a.^b.c",
        "class A { b() { return ^this.c } }",
        "const a = f(); for (const b of a) for (;;) ^b.c",
        "for (;;) { const a = f(); for (;;) ^a.b }",
        "for (;;) { let a; switch (b) { case 1: a = f() } ^a.b }",
    ];
    expect_pace(Pace::Unknown, 1, &texts);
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
        Argument, ArgumentOfCallback, Data, Expression, Global, Import, ObjectLiteral,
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
        ("function g(a) { ^a.b }", Argument, "function g(a) { a.b }"),
        ("function g(a) { ^a.b } g(f())", Expression, "f()"),
        ("f(a => ^a.b)", ArgumentOfCallback, "a => a.b"),
        ("f().then(a => ^a.b)", Expression, "f()"),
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
fn accesses_to_one_value_take_one_path() {
    let text = "const a = f(); for (const b of a) { ^b.c; ^b['c']; ^b.d; const { ^c } = b }";
    let paths = answers(text, |outline, at| outline.reading_at(at).map(|it| it.path));
    let is_like_first: Vec<bool> = paths.iter().map(|&it| it == paths[0]).collect();
    assert_eq!(is_like_first, [true, true, false, true]);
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
        ("^f(); const a = g(); for (const b of a) ^b.c", Unknown),
    ];
    let share = |marked| {
        let (text, places) = text_and_places(marked);
        let outline = outline_of(text, &[]);
        outline.share_of(places[0], outline.reading_at(places[1]).expect("a reading"))
    };
    for (marked, expected) in cases {
        assert_eq!(share(marked), expected, "{marked}");
    }
    let copies = "const a = ^f().map(b => ({ c: 1 })); for (const b of a) ^b.c";
    assert_eq!(share(copies), Share::OnlyTheList { call_at: 14 });
}

#[test]
fn handover_has_a_place_a_kind_and_a_subject() {
    use HandoverKind::{Builtin, Call, Cast, Console, Decorator, Import, Store, Throw};
    let cases = [
        ("@^b class ^A {}", Decorator),
        ("class ^A { @^b c() {} }", Decorator),
        ("const a = JSON.parse(b) as ^^A[]", Cast),
        ("const a: ^^A = await b.json()", Cast),
        ("const a = JSON.parse(b) as ^^A<string>", Cast),
        ("const a = JSON.parse(b) as ^c.^A", Cast),
        ("function g(): ^Promise<^A> { return b.json() }", Cast),
        ("const a = new ^A(), b = f(); b(^a)", Call),
        ("const a = [new ^A()], b = f(); b(^a[0])", Call),
        ("const a = new ^A(), b = f(); b({ c: ^a })", Call),
        ("const a = new ^A(), b = f(); b({ ...^a })", Call),
        ("const a = new ^A(), b = f(); b(() => ^a)", Call),
        ("function g(a: ^A, b) { b(^a) }", Call),
        ("class ^A { b(c) { c(^this) } }", Call),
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
        "const a = JSON.parse(b) as any",
    ];
    for text in without {
        assert!(outline_of(text, &[]).handovers.is_empty(), "{text}");
    }
    let text = "class A { b: B; c; d(e) { e(this.b); e(this.c) } }";
    assert_eq!(outline_of(text, &[]).handovers.len(), 1);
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
    assert_eq!(
        answers(text, Outline::may_call_own_function_of_any_name),
        [true, false, true, true, false]
    );
    let text = "class A { b(c) { ^c(); this.^b(); d.^b(); ^b() } } e(f => ^f())";
    assert_eq!(
        answers(text, Outline::calls_parameter_or_member_of_this),
        [true, true, false, false, false]
    );
    let text =
        "function a(b) { ^b() } function c(d) { ^d() } const e = f => ^f(); a(c); g({ e }); a(a)";
    assert_eq!(
        answers(text, Outline::calls_parameter_of_function_given_away),
        [true, true, true]
    );
    let text = "function a(b) { ^b() } const c = d => ^d(); a(c(e))";
    assert_eq!(
        answers(text, Outline::calls_parameter_of_function_given_away),
        [false, false]
    );
}

#[test]
fn places_that_only_need_a_mark_are_found() {
    let text = "let $a; { let $b; eval(c) } { let $d }";
    assert_eq!(answers(text, Outline::is_seen_by_eval), [true, true, false]);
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
