use super::support::rechecks_of_bun_check;

/// What `bun check` reports if one thread visits `files`, which are in program order, in the order of the indices in `visits`.
fn check_in_order(files: &[(&str, &str)], visits: &[usize]) -> Vec<String> {
    // With this `Request::order`, the queue is sorted by a file's place, counted from 1, modulo the number of files. Empty files
    // move each one to a place that fits.
    let order = u32::MAX / files.len() as u32 + 1;
    let mut padded = Vec::new();
    for (index, &(name, text)) in files.iter().enumerate() {
        while visits[(padded.len() + 1) % files.len()] != index {
            padded.push((format!("{}-{}.ts", &name[..1], padded.len()), ""));
        }
        padded.push((name.to_owned(), text));
    }
    let padded: Vec<(&str, &str)> = padded.iter().map(|it| (it.0.as_str(), it.1)).collect();
    rechecks_of_bun_check(&padded, 1, order).1
}

/// `files` are named `a.ts` to `f.ts`.
#[track_caller]
fn assert_reported(files: &[(&str, &str)], visits: &[usize], expected: &[&str]) {
    assert_eq!(rechecks_of_bun_check(files, 1, 1).1, expected);
    assert_eq!(check_in_order(files, visits), expected, "{visits:?}");
}

// Because of its error, the checks of earlier files ignore what the check of this one has stored.
const WITH_ERROR: &str = "declare function wrap<T>(value: T): { value: T };
declare function id<T>(value: T): T;
var wrapped = wrap({ f: (x = id(1)) => 1 });
missing;
";

// `a.ts` computes `wrapped` again. Only its entries for the expressions are the first under their keys.
#[test]
fn an_entry_that_loses_to_an_ignored_one_is_found() {
    assert_reported(
        &[
            ("a.ts", "wrapped;"),
            ("b.ts", "wrapped.value.f('');"),
            ("c.ts", WITH_ERROR),
        ],
        &[2, 0, 1],
        &[
            "Argument of type 'string' is not assignable to parameter of type 'number'.",
            "Cannot find name 'missing'.",
        ],
    );
}

// The check of `d.ts` finds `faulty`, and no error. `a.ts` resolves the call again, on top of what that check has stored, and
// gets to the error on the way.
#[test]
fn a_check_that_another_task_has_built_on_is_not_ignored() {
    assert_reported(
        &[
            ("a.ts", "const first: never = wrapped;"),
            ("b.ts", "id<never>(wrapped);"),
            ("c.ts", "var faulty: Missing;"),
            (
                "d.ts",
                "declare function wrap<T>(value: T, other: unknown): { value: T };
declare function id<T>(value: T): T;
var wrapped = wrap({ f: (x = id(1)) => 1 }, faulty);",
            ),
        ],
        &[2, 3, 0, 1],
        &[
            "Type '{ value: { f: (x?: number) => 1; }; }' is not assignable to type 'never'.",
            "Argument of type '{ value: { f: (x?: number) => 1; }; }' is not assignable to parameter of type 'never'.",
            "Cannot find name 'Missing'.",
        ],
    );
}

// `b.ts` finds the type of `alias`, which the check of `c.ts` has stored, and not that of the parameter.
#[test]
fn a_function_is_checked_before_its_parameter_is_asked_for() {
    assert_reported(
        &[
            ("a.ts", "var alias = wrapped;"),
            ("b.ts", "id<never>(alias);"),
            ("c.ts", &format!("alias;\n{WITH_ERROR}")),
        ],
        &[2, 1, 0],
        &[
            "Argument of type '{ value: { f: (x?: number) => 1; }; }' is not assignable to parameter of type 'never'.",
            "Cannot find name 'missing'.",
        ],
    );
}

// The body of the function needs the type parameter that `b.ts` is asking about.
#[test]
fn a_function_is_checked_before_its_adopted_type_parameters_are_asked_for() {
    assert_reported(
        &[
            ("a.ts", "var alias = made;"),
            ("b.ts", "const count: number = alias.f(1).z;"),
            (
                "c.ts",
                "declare function make<F extends <Z>(z: Z) => unknown>(f: F): { f: F };
alias;
var made = make(z => ({ z }));
missing;",
            ),
        ],
        &[2, 1, 0],
        &["Cannot find name 'missing'."],
    );
}

// `exports.page` leads `a.js` to the parameter before anything has checked the call, in program order too.
#[test]
fn a_function_that_exports_its_parameter_is_not_checked_first() {
    let files = [
        (
            "tsconfig.json",
            r#"{ "compilerOptions": { "strict": true, "noLib": true, "noEmit": true, "types": [], "checkJs": true, "module": "preserve" },
"files": ["globals.d.ts", "functions.d.ts", "b.js", "a.js"] }"#,
        ),
        (
            "functions.d.ts",
            "declare function wrap<T>(value: T): T; declare function id<T>(value: T): T;",
        ),
        (
            "a.js",
            "const b = require('./b'); function f() { return b.page + 1; }",
        ),
        (
            "b.js",
            "require('./a');
const go = wrap((page = id(1)) => { exports.page = page; });
missing;",
        ),
    ];
    for order in [1, u32::MAX] {
        let (_, errors) = rechecks_of_bun_check(&files, 1, order);
        assert_eq!(
            errors,
            [
                "'b.page' is possibly 'undefined'.",
                "Cannot find name 'missing'."
            ],
            "{order}"
        );
    }
}

// To print `Far`, the check of `c.ts` resolves the exports of every module, and so it's the first to get to the cycle.
#[test]
fn a_cycle_is_entered_from_the_file_that_resolves_every_export() {
    for (exporter, importer) in [
        ("export default object.ring;", "import './e';"),
        (
            "export = object;",
            "export { ring } from './e'; import './f';",
        ),
    ] {
        let exporter =
            format!("import {{ ring }} from './d'; const object = {{ ring }}; {exporter}");
        assert_reported(
            &[
                ("a.ts", "export interface Far { far: 1 }"),
                (
                    "b.ts",
                    "import { Far } from './a'; export declare const far: Far;",
                ),
                (
                    "c.ts",
                    "import { far } from './b'; export const text: string = { far };",
                ),
                (
                    "d.ts",
                    "declare function run<T>(f: () => T): { value: T };
const early: unknown = ring.value;
export var ring = run(() => ring);",
                ),
                ("e.ts", &exporter),
                ("f.ts", importer),
            ],
            &[0, 1, 3, 2, 4, 5],
            &[
                "Type '{ far: Far; }' is not assignable to type 'string'.",
                "'ring' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
                "Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
            ],
        );
    }
}
