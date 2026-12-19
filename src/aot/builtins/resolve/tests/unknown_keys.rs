use super::*;
use crate::builtins::{AsksOfText, RuntimeUses};

fn uses_of_text_that_only_may_hand_values_to_natives() -> RuntimeUses {
    RuntimeUses {
        asks: AsksOfText {
            may_hand_values_to_natives: true,
            ..AsksOfText::default()
        },
        ..RuntimeUses::default()
    }
}

const SPELL_WHAT_NO_BINDING_STANDS_FOR: &[(&str, BuiltinId)] = &[
    ("f.sort();", BuiltinId::ArrayPrototypeSort),
    ("f?.sort();", BuiltinId::ArrayPrototypeSort),
    ("f['call'];", BuiltinId::FunctionPrototypeCall),
    ("f[Symbol.iterator];", BuiltinId::ArrayIteratorPrototypeNext),
    (
        "const steps = Symbol.iterator; f[steps];",
        BuiltinId::ArrayIteratorPrototypeNext,
    ),
    (
        "const { iterator } = Symbol; f[iterator];",
        BuiltinId::ArrayIteratorPrototypeNext,
    ),
    (
        "const Marks = Symbol; f[Marks.iterator];",
        BuiltinId::ArrayIteratorPrototypeNext,
    ),
    (
        "const steps = Symbol?.iterator; f[steps];",
        BuiltinId::ArrayIteratorPrototypeNext,
    ),
    (
        "const steps = Symbol.iterator; const { [steps]: taken } = f;",
        BuiltinId::ArrayIteratorPrototypeNext,
    ),
    ("const { map } = f;", BuiltinId::ArrayPrototypeMap),
    ("const { a: { map: m } } = f;", BuiltinId::ArrayPrototypeMap),
    ("function h({ map }) {}", BuiltinId::ArrayPrototypeMap),
    ("let map; ({ map } = f);", BuiltinId::ArrayPrototypeMap),
    ("let map; for ({ map } of f);", BuiltinId::ArrayPrototypeMap),
    (
        "for (const item of f) g(item);",
        BuiltinId::ArrayIteratorPrototypeNext,
    ),
    ("[...f];", BuiltinId::ArrayIteratorPrototypeNext),
    ("g(...f);", BuiltinId::ArrayIteratorPrototypeNext),
    ("const [first] = f;", BuiltinId::ArrayIteratorPrototypeNext),
    (
        "let first; [first] = f;",
        BuiltinId::ArrayIteratorPrototypeNext,
    ),
    (
        "function* h() { yield* f; }",
        BuiltinId::ArrayIteratorPrototypeNext,
    ),
    (
        "function* h() { yield f; }",
        BuiltinId::GeneratorPrototypeNext,
    ),
    ("async function h() {}", BuiltinId::PromiseAll),
    ("f.then(g);", BuiltinId::PromiseAll),
    ("f.try(g);", BuiltinId::PromiseAll),
    ("f.constructor.name;", BuiltinId::PromiseAll),
    ("export const awaited = await f;", BuiltinId::PromiseAll),
    ("import(f);", BuiltinId::PromiseAll),
    (
        "{ using held = f; }",
        BuiltinId::DisposableStackPrototypeDispose,
    ),
];

fn answer(uses: &RuntimeUses) -> RuntimeUses {
    match uses.asks == AsksOfText::default() {
        true => uses.clone(),
        false => RuntimeUses::of_asks(&uses.asks, Platforms::LINUX),
    }
}

fn holds_code_of(uses: &RuntimeUses, id: BuiltinId) -> bool {
    let mut own = table::entry(id).implemented_by().iter();
    assert!(own.len() > 0, "{}", table::text_of(id));
    own.all(|function| uses.functions.contains(function))
}

#[test]
fn a_name_off_a_value_that_no_binding_stands_for_asks_for_the_members_of_that_name() {
    for setup in [PROGRAM, RUNTIME] {
        for &(source, member) in SPELL_WHAT_NO_BINDING_STANDS_FOR {
            with_case(setup, source, |case| {
                let uses = answer(case.resolved.uses());
                assert!(holds_code_of(&uses, member), "{source}");
                assert!(
                    !holds_code_of(&uses, BuiltinId::ArrayPrototypeFlatMap),
                    "{source}"
                );
                assert!(!case.resolved.uses().lets_in_what_nobody_names, "{source}");
            });
        }
    }
}

const ASK_NOTHING: &[&str] = &[
    "f.made_up_name();",
    "f.get(g);",
    "f[0];",
    "f[-1];",
    "f[g.length - 1];",
    "f[g % 3];",
    "f[g >>> h];",
    "f[+g];",
    "f[g | 0];",
    "for (let i = 0; i < 3; i++) f[i];",
    "let i = 0; i += 2; i = i * 2 + 1; f[i];",
    "var i = 0; var i = 1; f[i++];",
];

const KEYS_THAT_NOBODY_KNOWS: &[&str] = &[
    "f[key];",
    "for (const k in f) g(f[k]);",
    "for (const k in f) g[k]();",
    "let k; for (k in f) g(f[k]);",
    "f[names[0]];",
    "const { [key]: taken } = f;",
    "const { [+g]: taken } = f;",
    "let i = 0; i++; const { [i]: taken } = f;",
    "let i = 0; i++; let taken; ({ [i]: taken } = f);",
    "var steps = Symbol.iterator; f[steps];",
    "var steps = Symbol.iterator; const again = steps; f[again];",
    "f[globalThis.Symbol?.iterator];",
    "const steps = globalThis?.Symbol.iterator; f[steps];",
    "const Marks = globalThis.Symbol; const steps = Marks?.iterator; f[steps];",
    "let i = 0; i = g(); f[i];",
    "let i = 0, j = g(); i = j + 1; j = i + 1; f[i];",
    "for (var k = 0 in g) f[k];",
    "function h(k = g) { var k; f[k]; }",
    "function h(k = 0) { var k; var k = g; f[k]; }",
    "namespace N { export let i = 0; f[i]; }",
    "let i = 0; i += g(); f[i];",
    "let i = 0; [i] = g; f[i];",
    "function h(i) { f[i]; }",
    "for (const k in f) f[k + k];",
    "let k = 'a'; for (k in f) f[k];",
    "let k; for (k in f); k = g(); f[k];",
    "for (const k of g) f[k];",
    "f[typeof g];",
    "Reflect.get(f, g);",
    "Object.getOwnPropertyDescriptor(f, g);",
    "f.getOwnPropertyDescriptors(g);",
];

#[test]
fn what_the_text_of_a_program_asks_is_kept_and_what_a_text_of_the_library_asks_is_answered() {
    for source in [
        "f.sort();",
        "JSON.stringify(f);",
        "for (const item of f) g(item);",
    ] {
        with_case(PROGRAM, source, |case| {
            let uses = case.resolved.uses();
            assert!(uses.functions.is_empty(), "{source}");
            assert_ne!(uses.asks, AsksOfText::default(), "{source}");
            assert!(answer(uses).modules.is_empty(), "{source}");
        });
    }
    for source in ["f.sort();", "for (const item of f) g(item);"] {
        with_case(RUNTIME, source, |case| {
            let uses = case.resolved.uses();
            assert!(!uses.functions.is_empty(), "{source}");
            assert_eq!(uses.asks, AsksOfText::default(), "{source}");
        });
    }
}

const KEYS_THAT_MAY_BE_BIG_NUMBERS: &[&str] = &[
    "f[g % h];",
    "f[g * h];",
    "f[g >> h];",
    "f[-g];",
    "f[~g];",
    "f[1n];",
];

#[test]
fn a_key_that_may_be_a_big_number_is_one_that_nobody_knows_in_the_text_of_a_program() {
    for source in KEYS_THAT_MAY_BE_BIG_NUMBERS {
        with_case(PROGRAM, source, |case| {
            assert!(case.resolved.uses().lets_in_what_nobody_names, "{source}");
        });
        with_case(RUNTIME, source, |case| {
            assert_eq!(*case.resolved.uses(), RuntimeUses::default(), "{source}");
        });
    }
}

const TEXTS_UNDER_WHICH_AN_EVALUATOR_HANGS: &[&str] = &[
    "f('constructor');",
    "const a = 'constructor';",
    "f(`constructor`);",
    "f('con' + 'structor');",
    "a === 'constructor';",
    "f(`constructor${a}`);",
    "f(`${a}constructor`);",
    "f(`${a}constructor${b}`);",
    "f(['a', 'constructor', 'b'].join('.'));",
    "const words = ['constructor', 'length'];",
    "({ constructor: 1 });",
    "f({ 'constructor': a });",
    "f({ constructor() {} });",
    "f(function constructor() {});",
    "function constructor() {}",
    "f(class constructor {});",
    "class constructor {}",
    "class A { static constructor() {} }",
    "const constructor = () => {};",
    "function g(constructor = () => {}) {}",
    "constructor = function () {};",
    "switch (a) { case 'constructor': }",
    "enum Part { constructor }",
];

#[test]
fn a_text_that_a_program_spells_and_under_which_an_evaluator_hangs_is_a_name_read() {
    for source in TEXTS_UNDER_WHICH_AN_EVALUATOR_HANGS {
        with_case(PROGRAM, source, |case| {
            let asks = &case.resolved.uses().asks;
            let held = RuntimeUses::of_asks(asks, Platforms::LINUX);
            assert!(holds_code_of(&held, BuiltinId::Promise), "{source}");
        });
        with_case(RUNTIME, source, |case| {
            assert_eq!(*case.resolved.uses(), RuntimeUses::default(), "{source}");
        });
    }
    for source in ["f('flatMap');", "f('then');", "({ eval: 1 });"] {
        with_case(PROGRAM, source, |case| {
            let expected = uses_of_text_that_only_may_hand_values_to_natives();
            assert_eq!(*case.resolved.uses(), expected, "{source}");
        });
    }
}

#[test]
fn the_constructor_of_a_class_spells_no_name_under_which_an_evaluator_hangs() {
    for source in [
        "class A { constructor() {} }",
        "f(class { 'constructor'() {} });",
    ] {
        with_case(PROGRAM, source, |case| {
            let asks = &case.resolved.uses().asks;
            assert!(asks.members_read.is_empty(), "{source}");
        });
    }
}

#[test]
fn one_name_under_which_text_is_evaluated_off_the_global_object_brings_code_of_the_language() {
    use crate::builtins::runtime_uses::is_name_of_language_member_with_code;
    let flags_of = |id: BuiltinId| table::entry(id).flags;
    let mut names: Vec<&[u8]> = Vec::new();
    for id in BuiltinId::ALL {
        let entry = table::entry(id);
        let is_global = |holder| flags_of(holder).contains(table::BuiltinFlags::IS_GLOBAL_OBJECT);
        if flags_of(table::canonical_id(id)).contains(table::BuiltinFlags::EVALUATES_TEXT)
            && entry.holder.is_some_and(|holder| !is_global(holder))
            && is_name_of_language_member_with_code(entry.name)
        {
            names.push(table::text_of_name(entry.name));
        }
    }
    names.sort_unstable();
    names.dedup();
    assert_eq!(names, [b"constructor".as_slice()]);
}

#[test]
fn one_text_under_which_an_evaluator_hangs_brings_code_of_the_language() {
    use crate::builtins::runtime_uses::{
        is_name_of_language_member_with_code, is_name_under_which_evaluator_hangs,
    };
    let names = BuiltinId::ALL.into_iter().map(|id| table::entry(id).name);
    let names = names.filter(|&name| is_name_under_which_evaluator_hangs(name));
    let names = names.filter(|&name| is_name_of_language_member_with_code(name));
    let mut names: Vec<&[u8]> = names.map(table::text_of_name).collect();
    names.sort_unstable();
    names.dedup();
    assert_eq!(names, [b"constructor".as_slice()]);
}

#[test]
fn a_text_that_is_not_asked_names_the_entries_that_it_names_when_it_is_asked() {
    const NOT_ASKED: Setup = Setup {
        is_text_asked: false,
        ..PROGRAM
    };
    for source in [
        "[1].flatMap(f); Promise.all([]);",
        "Array.from(f); g.then(h); for (const a of b) {}",
        "process.nextTick(f); g[h];",
    ] {
        let asked = with_case(PROGRAM, source, |case| case.resolved.uses().clone());
        let not_asked = with_case(NOT_ASKED, source, |case| case.resolved.uses().clone());
        assert_eq!(asked.functions, not_asked.functions, "{source}");
        assert_eq!(asked.modules, not_asked.modules, "{source}");
        assert_eq!(asked.exports_read, not_asked.exports_read, "{source}");
        let AsksOfText {
            members_read,
            members_named: _,
            escaped_objects: _,
            reads_by_unknown_key,
            syntax,
            may_hand_values_to_natives: _,
            roads_to_namespaces: _,
            namespace_names_read: _,
        } = not_asked.asks;
        assert!(
            members_read.is_empty() && !reads_by_unknown_key && syntax.is_empty(),
            "{source}"
        );
    }
}

const PROGRAMS_THAT_CHANGE_THE_HOLDER: &[&str] = &[
    "Object.freeze(Temporal);",
    "Object.defineProperty(Temporal, 1, { value: 5 });",
    "Object.defineProperty(Temporal, 'zone', { value: 5 });",
    "Object.defineProperties(Temporal, { zone: { value: 5 } });",
    "Object.setPrototypeOf(Temporal, null);",
    "Temporal.zone = 1;",
    "Temporal[1] = 1;",
    "delete Temporal.zone;",
    "globalThis.Temporal = 5;",
    "globalThis.Temporal ??= {};",
    "if (!globalThis.Temporal) globalThis.Temporal = [];",
    "Temporal = 5;",
    "const g = globalThis; g.Temporal = 5;",
    "globalThis['Temporal'] = 5;",
    "globalThis.Temporal.PlainTime = f();",
    "const copy = { ...Temporal };",
    "for (const name in Temporal) f(name);",
    "f(Temporal);",
    "Object.freeze(Temporal.PlainTime);",
    "const { PlainTime } = Temporal; Object.freeze(PlainTime);",
    "const Times = Temporal; Times.zone = 1;",
];

/// What such a store lays on the global object may read it as its `this`, and a delete hands it on.
const HAND_THE_GLOBAL_OBJECT_ON: &[&str] = &[
    "globalThis.Temporal = f();",
    "globalThis.Temporal ??= f();",
    "if (!globalThis.Temporal) globalThis.Temporal = f();",
    "delete globalThis.Temporal;",
];

const CHANGE_NO_BUILT_IN: &[&str] = &[
    "Object.freeze(Math);",
    "globalThis.__DEV__ = true;",
    "globalThis.__DEV__ ??= {};",
    "globalThis.count = (globalThis.count ?? 0) + 1;",
    "globalThis['__DEV__'] = [];",
    "const g = globalThis; g.__DEV__ = true;",
];

#[test]
fn a_member_of_an_object_that_the_program_changes_asks_for_its_name() {
    for source in HAND_THE_GLOBAL_OBJECT_ON {
        with_case(PROGRAM, source, |case| {
            assert!(case.resolved.uses().lets_in_what_nobody_names, "{source}");
        });
    }
    let holds_from = |asks: &AsksOfText| {
        let uses = RuntimeUses::of_asks(asks, Platforms::LINUX);
        holds_code_of(&uses, BuiltinId::IteratorFrom)
    };
    const CALL: &str = "Temporal.PlainTime.from(a);";
    let of_call = with_case(PROGRAM, CALL, |case| case.resolved.uses().asks.clone());
    assert!(!holds_from(&of_call));
    for source in PROGRAMS_THAT_CHANGE_THE_HOLDER {
        let mut asks = with_case(PROGRAM, source, |case| case.resolved.uses().asks.clone());
        assert!(!holds_from(&asks), "{source}");
        asks.add(&of_call);
        assert!(holds_from(&asks), "{source}");
    }
    for source in CHANGE_NO_BUILT_IN {
        let mut asks = with_case(PROGRAM, source, |case| case.resolved.uses().asks.clone());
        asks.add(&of_call);
        assert!(!holds_from(&asks), "{source}");
    }
}

#[test]
fn a_key_that_is_a_number_asks_nothing() {
    for source in ASK_NOTHING {
        with_case(PROGRAM, source, |case| {
            let expected = uses_of_text_that_only_may_hand_values_to_natives();
            let mut uses = case.resolved.uses().clone();
            // Names that namespaces have too are told, and ask for nothing where no road leads to a namespace.
            uses.asks.namespace_names_read.clear();
            assert_eq!(uses, expected, "{source}");
        });
        with_case(RUNTIME, source, |case| {
            assert_eq!(*case.resolved.uses(), RuntimeUses::default(), "{source}");
        });
    }
}

#[test]
fn a_variable_that_holds_the_global_object_brings_the_members_of_namespaces() {
    for (source, is_held) in [
        ("const g = globalThis; f(() => g.parseInt);", true),
        ("const g = self;", true),
        ("f(() => globalThis.parseInt);", false),
        ("const { Reflect: r } = globalThis;", false),
    ] {
        with_case(PROGRAM, source, |case| {
            let is_found = holds_code_of(case.resolved.uses(), BuiltinId::ReflectGet);
            assert_eq!(is_found, is_held, "{source}");
        });
    }
}

const READ_FROM_OFF_A_VARIABLE_THAT_MAY_BE_UNDEFINED: &[&str] = &[
    "const Kind = globalThis?.Uint8Array; function h() { return Kind.from(f); }",
    "const Kind = globalThis?.Uint8Array; function h() { return Kind['from'](f); }",
    "const Kind = globalThis?.Uint8Array; const again = Kind; function h() { return again.from(f); }",
];

const READ_FROM_OFF_A_KNOWN_BUILTIN: &[&str] = &[
    "const Kind = Uint8Array; function h() { return Kind.from(f); }",
    "globalThis?.Uint8Array.from(f);",
];

#[test]
fn a_name_off_a_variable_that_may_be_undefined_asks_for_the_members_of_that_name() {
    for source in READ_FROM_OFF_A_VARIABLE_THAT_MAY_BE_UNDEFINED {
        with_case(PROGRAM, source, |case| {
            let uses = answer(case.resolved.uses());
            assert!(holds_code_of(&uses, BuiltinId::ArrayFrom), "{source}");
            let flat_map = BuiltinId::ArrayPrototypeFlatMap;
            assert!(!holds_code_of(&uses, flat_map), "{source}");
        });
    }
    for source in READ_FROM_OFF_A_KNOWN_BUILTIN {
        with_case(PROGRAM, source, |case| {
            let uses = answer(case.resolved.uses());
            assert!(!holds_code_of(&uses, BuiltinId::ArrayFrom), "{source}");
        });
    }
}

const COME_BY_NAMESPACES_AND_READ_GET: &[&str] = &[
    "Object.getPrototypeOf(Object.getPrototypeOf(parseInt)).get;",
    "const { getPrototypeOf } = Object; getPrototypeOf(getPrototypeOf(parseInt)).get();",
    "f(parseInt); const { get } = Object.getPrototypeOf(g);",
    "f.up = parseInt; g.__proto__['get'];",
    "parseInt.__proto__.__proto__?.get;",
];

const COME_BY_NO_NAMESPACE_OR_READ_NO_SUCH_NAME: &[&str] = &[
    "Object.getPrototypeOf(f) === Object.prototype; g.get();",
    "f(parseInt).get();",
    "(() => 1).__proto__.get;",
    "Object.getPrototypeOf(Object.getPrototypeOf(parseInt)).size;",
];

#[test]
fn a_program_that_climbs_off_a_builtin_asks_for_the_members_of_namespaces_that_it_names() {
    let asks_of =
        |source: &str| with_case(PROGRAM, source, |case| case.resolved.uses().asks.clone());
    let held = |asks: &AsksOfText| RuntimeUses::of_asks(asks, Platforms::LINUX);
    for source in COME_BY_NAMESPACES_AND_READ_GET {
        let uses = held(&asks_of(source));
        assert!(holds_code_of(&uses, BuiltinId::ReflectGet), "{source}");
        assert!(holds_code_of(&uses, BuiltinId::PromiseAll), "{source}");
    }
    for source in COME_BY_NO_NAMESPACE_OR_READ_NO_SUCH_NAME {
        let uses = held(&asks_of(source));
        assert!(!holds_code_of(&uses, BuiltinId::ReflectGet), "{source}");
    }
    let uses = held(&asks_of("Object.getPrototypeOf(parseInt).apply;"));
    assert!(holds_code_of(&uses, BuiltinId::ReflectApply));
    assert!(!holds_code_of(&uses, BuiltinId::PromiseAll));
    let mut of_files = asks_of("export const up = x => Object.getPrototypeOf(x);");
    of_files.add(&asks_of("f(parseInt);"));
    of_files.add(&asks_of("f.get();"));
    assert!(holds_code_of(&held(&of_files), BuiltinId::ReflectGet));
}

const ONLY_CALL_BUILT_INS_WITH_WRITTEN_PRIMITIVES: &[&str] = &[
    "",
    "console.log(1);",
    "console.log('a', 2, true, false, null);",
    "console.log('a'); console.table('b');",
    "console['log'](1);",
    "if (console.log('a')) console.log('b');",
    "while (false) console.log('a');",
    "let a = 1; const b = 'b';",
    "class A {}",
    "throw 'a';",
];

const MAY_HAND_A_VALUE_TO_A_NATIVE: &[&str] = &[
    "console.log(a);",
    "function h(console) { console.log(1); }",
    "console.log([1]);",
    "console.log({ a: 1 });",
    "console.log(() => {});",
    "console.log(String(f));",
    "console.log(process.title);",
    "console.log(console.log);",
    "console.log(Math);",
    "console.log(...a);",
    "const log = console.log; log(1);",
    "const a = setTimeout(() => {}, 1);",
    "new Map();",
    "f(1);",
    "a.b(1);",
    "'a'.at(0);",
    "console.log`a`;",
    "console.log(this);",
];

#[test]
fn a_text_that_only_calls_built_ins_with_written_primitives_asks_nothing_of_any_operand() {
    for source in ONLY_CALL_BUILT_INS_WITH_WRITTEN_PRIMITIVES {
        with_case(PROGRAM, source, |case| {
            assert_eq!(*case.resolved.uses(), RuntimeUses::default(), "{source}");
        });
    }
    for source in MAY_HAND_A_VALUE_TO_A_NATIVE {
        with_case(PROGRAM, source, |case| {
            let uses = case.resolved.uses();
            let is_loud = uses.asks.may_hand_values_to_natives || uses.lets_in_what_nobody_names;
            assert!(is_loud, "{source}");
        });
    }
}

#[test]
fn a_key_that_nobody_knows_lets_in_what_nobody_names_and_in_the_library_asks_for_the_language() {
    for source in KEYS_THAT_NOBODY_KNOWS {
        with_case(PROGRAM, source, |case| {
            assert!(case.resolved.uses().lets_in_what_nobody_names, "{source}");
        });
        with_case(RUNTIME, source, |case| {
            let uses = case.resolved.uses();
            for member in [BuiltinId::ArrayPrototypeFlatMap, BuiltinId::PromiseAll] {
                assert!(holds_code_of(uses, member), "{source}");
            }
            assert!(!uses.lets_in_what_nobody_names, "{source}");
        });
    }
}

#[test]
fn what_any_operand_may_be_asked_for_is_held_where_a_value_may_reach_native_code() {
    let of_quiet_texts = RuntimeUses::of_asks(&AsksOfText::default(), Platforms::LINUX);
    assert_eq!(of_quiet_texts, RuntimeUses::default());
    let asks = uses_of_text_that_only_may_hand_values_to_natives().asks;
    let held = RuntimeUses::of_asks(&asks, Platforms::LINUX);
    for member in [
        BuiltinId::ArrayIteratorPrototypeNext,
        BuiltinId::GeneratorPrototypeNext,
        BuiltinId::GeneratorPrototypeReturn,
        BuiltinId::GeneratorPrototypeThrow,
        BuiltinId::DisposableStackPrototypeDispose,
    ] {
        assert!(holds_code_of(&held, member), "{}", table::text_of(member));
    }
    assert!(!holds_code_of(&held, BuiltinId::ArrayPrototypeFlatMap));
    assert!(!holds_code_of(&held, BuiltinId::PromiseAll));
    assert!(held.modules.is_empty());
}

#[test]
fn what_any_operand_is_asked_for_makes_no_promise() {
    let found = table::FUNCTIONS_FOUND_ON_ANY_OPERAND;
    assert!(!found.is_empty());
    let prototypes = table::PROTOTYPES_THAT_COME_WITH_FIRST_PROMISE;
    assert!(prototypes.contains(&BuiltinId::PromisePrototype));
    let mut asked = 0;
    for member in BuiltinId::ALL {
        let entry = table::entry(member);
        let own = entry.implemented_by();
        if own.is_empty()
            || !entry
                .holder
                .is_some_and(|holder| prototypes.contains(&holder))
        {
            continue;
        }
        asked += 1;
        let mut own = own.iter();
        assert!(
            !own.all(|function| found.contains(function)),
            "{}",
            table::text_of(member)
        );
    }
    assert!(asked > 10, "{asked}");
}

const ARE_QUIET_BY_SYNTAX_AND_BRING_CODE_OR_EXPOSE: &[&str] = &[
    "Promise.resolve(1);",
    "Array.from('ab');",
    "Object.keys('ab');",
    "process.allowedNodeEnvironmentFlags;",
];

#[test]
fn a_text_that_is_quiet_by_its_syntax_and_brings_code_of_the_library_may_hand_values_to_natives() {
    for source in ARE_QUIET_BY_SYNTAX_AND_BRING_CODE_OR_EXPOSE {
        with_case(PROGRAM, source, |case| {
            let uses = case.resolved.uses();
            let is_loud = uses.asks.may_hand_values_to_natives || uses.lets_in_what_nobody_names;
            assert!(is_loud, "{source}");
        });
    }
}

#[test]
fn a_program_that_may_evaluate_text_or_lay_a_method_for_the_printer_says_so() {
    let lets_in = |setup: Setup, source: &str| {
        with_case(setup, source, |case| {
            case.resolved.uses().lets_in_what_nobody_names
        })
    };
    for source in [
        "eval(f);",
        "new Function(f);",
        "f.constructor('return 1');",
        "new f.constructor();",
        "const made = f.constructor;",
        "const { constructor } = f;",
        "const made = f['constructor'];",
        "const key = 'constructor'; f[key]('return 1');",
        "const key = 'constructor'; const { [key]: made } = f;",
        "const key = 'constructor'; let made; ({ [key]: made } = f);",
        "g(f.constructor);",
        "Symbol.for('nodejs.util.inspect.custom');",
        "Symbol.for(f);",
        "Reflect.has(f, 'a');",
        "f.for('nodejs.util.inspect.custom');",
        "const register = f.constructor.for;",
        "const made = (f.constructor ||= null);",
        "g(Symbol.for);",
        "g(Symbol);",
        "Symbol[f];",
        "Reflect.get(Symbol, 'for');",
        "Object.getOwnPropertyDescriptor(Symbol, 'for');",
        "class Kind extends Symbol {}",
        "Bun.inspect.custom;",
        "Buffer;",
    ] {
        assert!(lets_in(PROGRAM, source), "{source}");
        assert!(!lets_in(RUNTIME, source), "{source}");
    }
    for source in [
        "f.constructor.name;",
        "f.constructor === g;",
        "f['constructor'] === g;",
        "typeof f.constructor;",
        "Symbol.for('a made-up text');",
        "Symbol.iterator;",
        "JSON.stringify(f);",
        "f.constructor = g;",
        "Symbol('a made-up text');",
        "typeof Symbol;",
        "f instanceof Symbol;",
        "console.log(f);",
    ] {
        assert!(!lets_in(PROGRAM, source), "{source}");
    }
}

#[test]
fn tested_evaluator_evaluates_nothing() {
    let evaluator_comes_out =
        |source: &str| with_case(PROGRAM, source, |case| case.resolved.evaluator_comes_out());
    for source in [
        "eval(f);",
        "(0, eval)(f);",
        "new Function(f);",
        "Function(f)();",
        "const made = Function; made(f);",
        "let made = null; made = Function; made(f);",
        "g(Function);",
        "g(eval);",
        "f.made = eval;",
        "[Function];",
        "({ Function });",
        "class Made extends Function {}",
        "Function.call(null, f);",
        "Function.apply(null, [f]);",
        "Function.bind(null, f);",
        "Function.prototype.constructor(f);",
        "Function.prototype.call.call(Function, null, f);",
        "Reflect.construct(Function, [f]);",
        "Reflect.apply(eval, null, [f]);",
        "Reflect.get(globalThis, 'Function')(f);",
        "globalThis['Function'](f);",
        "globalThis.Function(f);",
        "const { Function: made } = globalThis; made(f);",
        "const { eval: run } = globalThis; run(f);",
        "Function?.(f);",
        "(Function || g)(f);",
        "(f ? Function : g)(f);",
        "Function`f`;",
        "function made() { return Function; }",
        "export { Function as Made } from 'f'; export default Function;",
        "f.map(Function);",
        "throw Function;",
    ] {
        assert!(evaluator_comes_out(source), "{source}");
    }
    for source in [
        "f instanceof Function;",
        "typeof Function;",
        "typeof eval === 'function';",
        "f.constructor === Function;",
        "if (Function) g();",
        "Function.prototype.call.bind(f);",
        "Function.prototype.toString.call(f);",
        "g(Function.prototype.apply);",
        "const { call } = Function.prototype;",
    ] {
        assert!(!evaluator_comes_out(source), "{source}");
    }
}

#[test]
fn function_constructor_may_evaluate_source() {
    let may_evaluate = |source: &str| {
        with_case(PROGRAM, source, |case| {
            case.resolved.may_call_unnamed_evaluator(case.hir)
        })
    };
    for source in [
        "f.constructor(text);",
        "exports.twice = function () {}; exports.twice.constructor(text);",
        "function twice() {} twice.constructor(text);",
        "new (() => {}).constructor(text);",
        "Object.constructor(text);",
        "f['constructor'](text);",
        "const { constructor } = f;",
        "const { constructor: made } = function () {};",
        "g(f.constructor);",
        "f.constructor.call(null, text);",
        "f.constructor.bind(null, text);",
        "const made = f.constructor;",
        "Reflect.get(f, 'constructor');",
    ] {
        assert!(may_evaluate(source), "{source}");
    }
    for source in [
        "f.constructor === g;",
        "typeof f.constructor;",
        "f.prototype.constructor = f;",
        "f.constructor.kind;",
        "class Made { constructor() {} }",
    ] {
        assert!(!may_evaluate(source), "{source}");
    }
}

#[test]
fn a_variable_that_the_function_of_a_block_is_stored_into_is_a_key_that_nobody_knows() {
    for source in [
        "var i = 0; { function i() {} } f[i];",
        "var i = 0; if (g) function i() {} f[i];",
        "function h() { var i = 0; { function i() {} } return f[i]; }",
        "var i = 0; { function i() {} } const j = i; f[j];",
    ] {
        with_case(SCRIPT, source, |case| {
            assert!(case.resolved.uses().lets_in_what_nobody_names, "{source}");
        });
    }
}

#[test]
fn the_names_behind_the_first_of_a_path_written_for_jsx_are_names_that_the_text_reads() {
    const ELEMENTS: Setup = Setup {
        path: "/project/a.tsx",
        ..PROGRAM
    };
    for (source, is_read) in [
        (
            "/** @jsxRuntime classic */\n/** @jsx list.at */\nconst list = [1]; <a />;",
            true,
        ),
        (
            "/** @jsxRuntime classic */\n/** @jsx make */\n/** @jsxFrag list.at */\nconst list = [1]; <></>;",
            true,
        ),
        (
            "/** @jsxRuntime classic */\n/** @jsx list.at */\nconst list = [1];",
            false,
        ),
    ] {
        with_case(ELEMENTS, source, |case| {
            let members_read = &case.resolved.uses().asks.members_read;
            assert_eq!(!members_read.is_empty(), is_read, "{source}");
        });
    }
}

#[test]
fn key_of_metadata_comes_from_symbol_for_alone() {
    let may_make = |source: &str| {
        with_case(PROGRAM, source, |case| {
            case.resolved.may_make_key_of_metadata() || case.resolved.may_set_symbol_metadata()
        })
    };
    for source in [
        "Symbol.for('Symbol.metadata');",
        "Symbol.for('Symbol.' + 'metadata');",
        "Symbol.for(f);",
        "Symbol['for'](f);",
        "Symbol[f](g);",
        "g(Symbol.for);",
        "const register = Symbol.for; register(f);",
        "f.constructor.for('Symbol.metadata');",
        "const register = f.constructor.for;",
    ] {
        assert!(may_make(source), "{source}");
    }
    for source in [
        "Symbol.for('nodejs.util.inspect.custom');",
        "typeof Symbol.for;",
        "Symbol('Symbol.metadata');",
        "Symbol.iterator;",
        "f.metadata;",
    ] {
        assert!(!may_make(source), "{source}");
    }
}
