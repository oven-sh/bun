use super::support::rechecks_of_bun_check;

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
