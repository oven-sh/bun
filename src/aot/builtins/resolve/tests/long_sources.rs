use super::*;

fn with_long<R>(setup: Setup, source: &str, then: impl FnOnce(&Case<'_, '_>) -> R) -> R {
    with_parts(setup, source, Some(&[source]), then)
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
