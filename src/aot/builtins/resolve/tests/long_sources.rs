use super::*;
use crate::builtins::resolve::ModuleObjectUse;

fn with_long<R>(setup: Setup, source: &str, then: impl FnOnce(&Case<'_, '_>) -> R) -> R {
    with_parts(setup, source, Some(&[source]), then)
}

fn row(operand: &str, operator: &str, count: usize) -> String {
    vec![operand; count].join(operator)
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
fn this_of_a_strict_function_in_a_sloppy_file() {
    for (directive, is_global) in [("", true), ("'use strict';", false)] {
        let row = row("this.a", "+", 100);
        let source = format!("function f() {{ {directive} return g(this) + {row} + g(this); }}");
        with_long(SCRIPT, &source, |case| {
            assert_eq!(case.resolved.exposes_global_object(), is_global, "{source}");
        });
    }
}
