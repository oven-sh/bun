use super::support::{check_only, with_look_for_type_errors};

const GLOBALS: [&str; 12] = [
    "Array<T> { length: number; [index: number]: T }",
    "Boolean {}",
    "Function {}",
    "IArguments {}",
    "Number {}",
    "RegExp {}",
    "String {}",
    "Symbol {}",
    "Object {}",
    "CallableFunction {}",
    "NewableFunction {}",
    "SymbolConstructor {}",
];

/// The codes for `main`, which declares the interface `declared` alone, or adds to the one in the globals.
fn codes_of(main: &str, declared: &str, adds: bool) -> Vec<u32> {
    let mut globals = String::from("declare var Symbol: SymbolConstructor;\n");
    for interface in GLOBALS {
        let name = interface.split([' ', '<']).next();
        if adds || name != Some(declared) {
            globals.push_str(&format!("interface {interface}\n"));
        }
    }
    let files = [("main.ts", main), ("globals.d.ts", &globals[..])];
    with_look_for_type_errors(&files, &["./main.ts"], |program| {
        check_only(program).codes()
    })
}

#[test]
fn a_global_interface_may_name_a_member_by_a_property_that_symbol_lacks() {
    for interface in [
        "Function",
        "CallableFunction",
        "NewableFunction",
        "Object",
        "SymbolConstructor",
    ] {
        for member in [
            "[Symbol.missing]: number",
            "readonly [Symbol.missing]?: this",
            "[Symbol.missing](): void; own: 1",
        ] {
            for adds in [false, true] {
                let main = format!(
                    "export {{}};\ndeclare global {{\n  interface {interface} {{ {member} }}\n}}\n"
                );
                assert_eq!(codes_of(&main, interface, adds), [2339], "{main} {adds}");
            }
        }
    }
}

#[test]
fn the_constructor_of_symbols_may_name_a_member_by_any_symbol() {
    let main = "declare const some: symbol;
declare global {
  interface SymbolConstructor { readonly iterator: unique symbol; [some]: any; [Symbol.iterator]: string }
}
export const first: string = Symbol[Symbol.iterator];
export const second: number = Symbol.iterator;
";
    for adds in [false, true] {
        assert_eq!(codes_of(main, "SymbolConstructor", adds), [2322], "{adds}");
    }
}

#[test]
fn the_names_of_many_members_are_resolved_once() {
    for extends in ["", " extends Function"] {
        let (mut symbols, mut members) = (String::new(), String::new());
        for i in 0..16 {
            symbols.push_str(&format!("readonly s{i}: unique symbol; "));
            members.push_str(&format!("[Symbol.s{i}]: {i}; "));
        }
        let main = format!(
            "export const last: 15 = Symbol[Symbol.s15];
declare global {{
  interface SymbolConstructor {{ {symbols} }}
  interface SymbolConstructor{extends} {{ {members} [Symbol.missing]: any }}
}}
"
        );
        assert_eq!(codes_of(&main, "SymbolConstructor", true), [2339], "{main}");
    }
}
