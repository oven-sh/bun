use super::*;
use crate::builtins::resolve::ModuleObjectUse;

fn with_long<R>(setup: Setup, source: &str, then: impl FnOnce(&Case<'_, '_>) -> R) -> R {
    with_parts(setup, source, Some(&[source]), then)
}

fn row(operand: &str, operator: &str, count: usize) -> String {
    vec![operand; count].join(operator)
}

fn adds(case: &Case<'_, '_>, holder: BuiltinId, name: &str) -> bool {
    let name = case.atoms.intern(name.as_bytes());
    case.resolved.names_added().contains(&(holder, name))
}

#[test]
fn mocks_that_are_made_of_one_another() {
    let source = "import { spyOn } from 'bun:test'; function f() { const a = b.clone(), b = a.clone(); a.mockReturnThis(); } spyOn(console, 'log');";
    with_long(TEST_RUN, source, |case| {
        assert!(case.resolved.exposed().contains(&BuiltinId::Console));
    });
}

#[test]
fn mock_that_is_handed_on_through_many_constants() {
    let mut source =
        String::from("import { jest, spyOn } from 'bun:test'; const m0 = jest.fn();\n");
    for index in 1..40 {
        source += &format!("const m{index} = m{}.mockName('a');\n", index - 1);
    }
    source += "m39.mockReturnThis(); spyOn(console, 'log');";
    with_long(TEST_RUN, &source, |case| {
        assert!(!case.resolved.exposed().contains(&BuiltinId::Console));
    });
}

#[test]
fn constants_that_hold_one_symbol_as_keys() {
    let count = 4_000;
    let mut source = String::from("const s0 = Symbol.iterator, list = [];\n");
    for index in 1..count {
        source += &format!("const s{index} = s{};\nlist[s{index}];\n", index - 1);
    }
    with_long(PROGRAM, &source, |case| {
        assert!(!case.resolved.uses().lets_in_what_nobody_names);
    });
}

#[test]
fn a_module_object_that_is_passed_to_one_function_many_times() {
    let count = 16_000;
    let (uses, calls) = ("m.exports;\n".repeat(count), "f(module);\n".repeat(count));
    let source = format!("function f(m) {{ {uses} }}\n{calls}");
    with_long(SCRIPT, &source, |case| {
        let mentions = case.resolved.module_object_mentions().iter();
        let kept = mentions.filter(|it| it.object_use == ModuleObjectUse::Object);
        assert_eq!(kept.count(), count);
    });
}

#[test]
fn exports_that_are_given_by_descriptors() {
    let source = "Object.defineProperty(module, 'exports', { value: 1, configurable: true });\n";
    let count = 10_000;
    with_long(SCRIPT, &source.repeat(count), |case| {
        let mentions = case.resolved.module_object_mentions();
        assert_eq!(mentions.len(), count);
        assert!(
            mentions
                .iter()
                .all(|it| it.object_use == ModuleObjectUse::Object)
        );
    });
    let reads_this = "Object.defineProperty(module, 'exports', { get() { return this; } });";
    with_long(SCRIPT, reads_this, |case| {
        let mentions = case.resolved.module_object_mentions();
        assert_eq!(mentions[0].object_use, ModuleObjectUse::Escaped);
    });
}

#[test]
fn this_in_a_long_row_of_operators() {
    let sloppy = format!("function f() {{ return {}; }}", row("this.a", "+", 30_000));
    with_long(SCRIPT, &sloppy, |_| {});
    for (head, is_global) in [("", true), ("'use strict';", false)] {
        let source = format!(
            "{head} function f() {{ return {} + g(this); }}",
            row("this.a", "+", 100)
        );
        with_long(SCRIPT, &source, |case| {
            assert_eq!(case.resolved.exposes_global_object(), is_global, "{head}");
        });
    }
}

#[test]
fn built_ins_in_a_long_row_of_operators() {
    let source = format!("var found = {};", row("module.parent", "||", 20_000));
    with_long(SCRIPT, &source, |_| {});
    for count in [1, 40, 80] {
        let source = format!("f({});", row("process", "||", count));
        with_long(PROGRAM, &source, |case| {
            assert!(
                case.resolved.exposed().contains(&BuiltinId::Process),
                "{count}"
            );
        });
        let source = format!("({}) === null;", row("process", "||", count));
        with_long(PROGRAM, &source, |case| {
            assert!(
                !case.resolved.exposed().contains(&BuiltinId::Process),
                "{count}"
            );
        });
    }
}

#[test]
fn constants_that_hold_one_prototype() {
    for count in [10, 40_000] {
        let mut source = String::from("const p0 = Object.getPrototypeOf(process);\n");
        for index in 1..count {
            source += &format!("const p{index} = p{};\n", index - 1);
        }
        with_long(PROGRAM, &source, |case| {
            assert!(
                !case.resolved.exposed().contains(&BuiltinId::Process),
                "{count}"
            );
        });
    }
}

#[test]
fn stores_behind_long_rows_of_tests() {
    for (operator, test, is_replaced) in [
        ("&&", "!Array.prototype.at", false),
        ("&&", "Array.prototype.at", true),
        ("||", "!Array.prototype.at", true),
    ] {
        let operands = row("globalThis.a", operator, 15_000);
        let source = format!("if ({test} {operator} {operands}) Array.prototype.at = f;");
        with_long(TEST_RUN, &source, |case| {
            let replaced = case.resolved.replaced_members();
            let is_listed = replaced.contains(&BuiltinId::ArrayPrototypeAt);
            assert_eq!(is_listed, is_replaced, "{operator} {test}");
        });
    }
}

#[test]
fn keys_that_are_passed_from_function_to_function() {
    let count = 10_000;
    let mut source = String::new();
    for index in 0..count {
        source += &format!("function f{index}(key) {{ f{}(key) }}\n", index + 1);
    }
    source += &format!(
        "function f{count}(key) {{ Object.defineProperty(globalThis, key, {{}}) }} f0('Map');"
    );
    with_long(TEST_RUN, &source, |case| {
        assert!(case.resolved.replaced_members().contains(&BuiltinId::Map));
        assert!(case.resolved.opened_holders().is_empty());
    });
}

const PUT: &str = "function put(key) { Object.defineProperty(globalThis, key, {}); Object.defineProperty(Function.prototype, key, {}); }\n";

#[test]
fn keys_that_many_callers_pass() {
    for count in [10, 400] {
        let mut source = String::from(PUT);
        source += "function plant(way) { const above = Reflect.get({ own: 1 }, way); above.planted = 1; }\n";
        for index in 0..count {
            source += &format!("function w{index}(key) {{ put(key); }} w{index}('p{index}');\n");
            source += &format!("function v{index}(key) {{ plant(key); }} v{index}('__proto__');\n");
        }
        source += "put('Map'); put('polluted');";
        with_long(TEST_RUN, &source, |case| {
            assert!(
                case.resolved.replaced_members().contains(&BuiltinId::Map),
                "{count}"
            );
            assert!(
                adds(case, BuiltinId::FunctionPrototype, "polluted"),
                "{count}"
            );
            assert!(adds(case, BuiltinId::ObjectPrototype, "planted"), "{count}");
        });
        with_long(PROGRAM, &source, |case| {
            assert!(
                adds(case, BuiltinId::FunctionPrototype, "polluted"),
                "{count}"
            );
        });
    }
}

#[test]
fn objects_of_many_parts() {
    for count in [10, 400] {
        let mut source = String::from("const first = { Map: 1, polluted: 1 };\n");
        let mut parts = String::from("...first");
        for index in 0..count {
            source += &format!("const o{index} = {{ k{index}: 1 }};\n");
            parts += &format!(", ...o{index}");
        }
        source += &format!(
            "Object.assign(globalThis, {{ {parts} }}); Object.assign(Function.prototype, {{ {parts} }});"
        );
        with_long(TEST_RUN, &source, |case| {
            assert!(
                case.resolved.replaced_members().contains(&BuiltinId::Map),
                "{count}"
            );
            assert!(
                adds(case, BuiltinId::FunctionPrototype, "polluted"),
                "{count}"
            );
        });
        with_long(PROGRAM, &source, |case| {
            assert!(
                adds(case, BuiltinId::FunctionPrototype, "polluted"),
                "{count}"
            );
        });
    }
}

#[test]
fn objects_that_spread_one_another() {
    let mut source = String::from("const o0 = { log: 1 };\n");
    let count = 1_500;
    for index in 1..count {
        source += &format!("const o{index} = {{ ...o{} }};\n", index - 1);
    }
    source += &format!("Object.assign(console, o{});", count - 1);
    with_long(TEST_RUN, &source, |case| {
        assert!(
            case.resolved
                .replaced_members()
                .contains(&BuiltinId::ConsoleLog)
        );
    });
}

#[test]
fn rows_of_mixed_operators_answer_as_short_ones() {
    let exposes = |source: &str| {
        with_long(PROGRAM, source, |case| {
            case.resolved.exposed().contains(&BuiltinId::Process)
        })
    };
    for count in [1, 40, 200] {
        for operator in ["||", "&&", "??"] {
            let before = row("a", operator, count);
            let behind = row("b", operator, count);
            let comes_out = operator != "&&";
            for (source, expected) in [
                (format!("f({before} {operator} process);"), true),
                (format!("f(process {operator} {behind});"), comes_out),
                (
                    format!("f({before} {operator} process {operator} {behind});"),
                    comes_out,
                ),
                (
                    format!("if ({before} {operator} process {operator} {behind}) f();"),
                    false,
                ),
                (format!("f(c ? ({before} {operator} process) : 1);"), true),
                (format!("f((process {operator} {behind}) && 1);"), false),
            ] {
                assert_eq!(exposes(&source), expected, "{source}");
            }
        }
    }
}

#[test]
fn module_objects_in_rows_are_only_tested() {
    for count in [1, 40, 200] {
        let row = row("require.main", "||", count);
        for (source, expected) in [
            (format!("if ({row}) f();"), ModuleObjectUse::Tested),
            (format!("({row}) == null;"), ModuleObjectUse::Tested),
            (format!("f({row});"), ModuleObjectUse::Escaped),
        ] {
            with_long(SCRIPT, &source, |case| {
                let mentions = case.resolved.module_object_mentions();
                let uses = || mentions.iter().filter(|it| it.object_use == expected);
                assert_eq!(uses().count(), count, "{source}");
            });
        }
    }
}

#[test]
fn operators_that_ask_code_above_process_do_so_behind_rows() {
    for count in [1, 40, 200] {
        let row = row("process", "||", count);
        for (source, expected) in [
            (format!("f(`${{{row}}}`);"), true),
            (format!("f(({row}) + 1);"), true),
            (format!("f(({row}) === 1);"), false),
        ] {
            with_long(PROGRAM, &source, |case| {
                let reaches = case.resolved.process_reaches_code_on_its_prototypes();
                assert_eq!(reaches, expected, "{source}");
            });
        }
    }
}

#[test]
fn this_of_a_strict_function_in_a_sloppy_file() {
    for (directive, is_global) in [("", true), ("'use strict';", false)] {
        let row = row("this.a", "+", 100);
        let source = format!("function f() {{ {directive} return g(this) + {row} + g(this); }}");
        with_long(SCRIPT, &source, |case| {
            assert_eq!(case.resolved.exposes_global_object(), is_global, "{source}");
        });
    }
}

#[test]
fn names_that_callers_spell_are_noted_beside_those_nobody_knows() {
    for source in [
        "function put(p) { Object.assign(globalThis, { [p]: 1 }); } put('Map'); put(unknown);",
        "function put(p) { Object.assign(globalThis, { [p]: 1, [p]: 2 }); } put('Map'); put(unknown);",
        "function put(p) { Object.assign(globalThis, { [p]: 1 }); } put(unknown); put('Map');",
    ] {
        with_long(TEST_RUN, source, |case| {
            assert_eq!(
                case.resolved.opened_holders(),
                [BuiltinId::GlobalThis],
                "{source}"
            );
            assert!(
                case.resolved.replaced_members().contains(&BuiltinId::Map),
                "{source}"
            );
        });
    }
}

#[test]
fn object_of_many_keys_that_one_parameter_passes() {
    let (functions, keys) = (2_000, 2_000);
    let mut source = String::new();
    for index in 0..functions {
        source += &format!("function f{index}(key) {{ f{}(key) }}\n", index + 1);
    }
    let written = "[key]: 1, ".repeat(keys);
    source += &format!(
        "function f{functions}(key) {{ Object.assign(globalThis, {{ {written} }}) }} f0('Map');"
    );
    with_long(TEST_RUN, &source, |case| {
        assert!(case.resolved.replaced_members().contains(&BuiltinId::Map));
    });
}
