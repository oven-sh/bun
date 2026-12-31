use super::support::{from_check_of_build, rechecks_of_bun_check};

// For `Request::order`.
const LARGEST_FILE_FIRST: u32 = 1;
const IN_PROGRAM_ORDER: u32 = 3;
const LAST_FILE_FIRST: u32 = u32::MAX;

/// What `bun check` reports for a project with `text` in its second file of three. It has to be the same with one thread
/// and with several, whichever file is checked first, and no file may be checked again.
#[track_caller]
fn check_in_every_order(text: &str) -> Vec<String> {
    let files = [
        ("a.ts", "export {};\n"),
        ("b.ts", text),
        ("c.ts", "export const later = [{ value: 1 }];\n"),
    ];
    let mut reported = None;
    for threads in [1, 4] {
        for order in [LARGEST_FILE_FIRST, IN_PROGRAM_ORDER, LAST_FILE_FIRST] {
            let (rechecks, found) = rechecks_of_bun_check(&files, threads, order);
            assert_eq!(rechecks, 0, "{threads} threads, order {order}");
            let first = reported.get_or_insert_with(|| found.clone());
            assert_eq!(*first, found, "{threads} threads, order {order}");
        }
    }
    reported.unwrap_or_default()
}

// The signature of `either.f` has a clone of `U` from `Failed<0>` and one from `Failed<1>`.
#[test]
fn no_file_is_checked_again_where_the_order_of_clones_of_a_type_parameter_counts() {
    let reported = check_in_every_order(
        "interface Failed<T> { f<U>(a: (error: T) => U): Failed<U> }
interface Done<T> { f(a: (error: T) => unknown): Failed<T> }
declare const either: Failed<0> | Failed<1> | Done<2>;
export const found: null = either.f((error) => error);
",
    );
    assert_eq!(reported.len(), 1, "{reported:?}");
}

// What `nested` returns is a function type that is built from another one of the same declaration. So TypeScript has
// created the inner one first, whatever has been asked for.
#[test]
fn no_file_is_checked_again_where_a_function_type_is_built_from_another() {
    let reported = check_in_every_order(
        "declare function wrap<A, R>(body: (argument: A) => R): (argument: A) => R;
function nested<T>(example?: T) {
  return wrap((_: null) => wrap((value: T) => value));
}
const ofString = nested('' as string);
export const inferred: typeof ofString = nested();
",
    );
    assert_eq!(reported, [""; 0]);
}

// A file that isn't closed can have to wait for all files before it.
#[test]
fn only_a_file_that_takes_part_in_a_build_opens_the_package_by_its_name() {
    let is_closed_beside = |file: (&str, &str)| {
        let files = [
            (
                "package.json",
                r#"{ "name": "shapes", "exports": "./dist/index.js" }"#,
            ),
            ("src/index.ts", "export * from './shape';"),
            (
                "src/shape.ts",
                "export interface Shape {} export const shape = 1;",
            ),
            ("examples/b.ts", "export {};"),
            file,
        ];
        from_check_of_build(&files, |files| {
            let shape = files.by_path.get(b"/project/src/shape.ts");
            files.is_closed(shape.expect("it is included"))
        })
    };
    let left_out = [
        ("examples/a.ts", "import 'shapes';"),
        (
            "examples/a.ts",
            "import 'shapes'; import './b'; import './b.js';",
        ),
        (
            "examples/a.ts",
            "import './b'; import 'shapes'; import './b.js';",
        ),
        (
            "examples/a.ts",
            "import './b'; import './b.js'; import 'shapes';",
        ),
        ("examples/a.ts", "export * from 'shapes';"),
        (
            "test/a.ts",
            "import * as all from 'shapes'; export default all.shape;",
        ),
        (
            "test/a.ts",
            "export {}; declare module 'shapes' { interface Shape { a: 1 } }",
        ),
    ];
    assert_eq!(left_out.map(is_closed_beside), [true; 7]);
    let with_a_global_or_a_path = [
        ("test/a.ts", "declare var all: typeof import('shapes');"),
        (
            "test/a.ts",
            "import { shape } from '../src'; import 'shapes'; const all = { shape }; export default all.shape;",
        ),
    ];
    assert_eq!(with_a_global_or_a_path.map(is_closed_beside), [false; 2]);
}

// Whoever has them can ask for the types of both symbols.
#[test]
fn a_file_outside_of_a_build_has_no_export_collisions_of_the_package() {
    let files = [
        (
            "package.json",
            r#"{ "name": "shapes", "exports": "./dist/index.js" }"#,
        ),
        ("src/index.ts", "export * from './a'; export * from './b';"),
        ("src/a.ts", "export const twice = 1;"),
        ("src/b.ts", "export const twice = 2;"),
        ("examples/a.ts", "export * from 'shapes';"),
        ("examples/b.ts", "export * from './a';"),
        (
            "examples/c.ts",
            "export * from '../src/a'; export * from '../src/b'; export * from 'shapes';",
        ),
    ];
    let collisions = from_check_of_build(&files, |files| {
        ["src/index", "examples/a", "examples/b", "examples/c"].map(|path| {
            let file = files.by_path.get(format!("/project/{path}.ts").as_bytes());
            let module = files.file_symbol(file.expect("it is included"));
            files.module_links(module).export_collisions.len()
        })
    });
    assert_eq!(collisions, [1, 0, 0, 1]);
}
