use super::support::rechecks_of_bun_check;

const IN_PROGRAM_ORDER: u32 = 1;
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
        for order in [IN_PROGRAM_ORDER, LAST_FILE_FIRST] {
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
