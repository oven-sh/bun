use super::support::rechecks_of_bun_check;

const IN_PROGRAM_ORDER: u32 = 1;
const LAST_FILE_FIRST: u32 = u32::MAX;

fn check_in_both_orders(text: &str) -> [(usize, Vec<String>); 2] {
    let files = [
        ("a.ts", "export {};\n"),
        ("b.ts", text),
        ("c.ts", "export const later = [{ value: 1 }];\n"),
    ];
    [IN_PROGRAM_ORDER, LAST_FILE_FIRST].map(|order| rechecks_of_bun_check(&files, order))
}

// `forEach` of `Symbols` is another instantiation than `forEach` of `Table<string, number>`, because `Table` has two
// declarations. Which of them TypeScript creates first decides whether an inference that has come from one to the other
// goes on, and what earlier files ask for may decide that. Here it finds the same in both.
#[test]
fn a_file_is_not_checked_again_where_an_inference_finds_the_same_either_way() {
    let checked = check_in_both_orders(
        "interface ReadonlyTable<K, V> { forEach(callback: (value: V, key: K, table: ReadonlyTable<K, V>) => void): void }
interface Table<K, V> { forEach(callback: (value: V, key: K, table: Table<K, V>) => void): void }
interface Table<K, V> { size: number }
interface Symbols extends Table<string, number> {}
declare const symbols: Symbols;
declare function entry<K, V>(table: ReadonlyTable<K, V>): [K, V];
export const found: null = entry(symbols);
",
    );
    let error = "Type '[string, number]' is not assignable to type 'null'.".to_owned();
    assert_eq!(checked, [(0, vec![error.clone()]), (0, vec![error])]);
}

#[test]
fn a_file_is_checked_again_where_an_inference_finds_more_if_it_goes_on() {
    let checked = check_in_both_orders(
        "interface Wrapped<T> { get(): T }
interface Wrapper<T> { get(): T }
declare function unwrap<T>(twice: Wrapper<Wrapper<T>>): T[];
interface A { a: 1 }
interface B { b: 1 }
declare const inner: Wrapped<A>, outer: Wrapped<Wrapped<A>>;
inner.get;
export const afterAccess: null = unwrap(outer);
declare const unread: Wrapped<Wrapped<B>>;
export const withoutAccess: null = unwrap(unread);
",
    );
    let errors = [
        "Type 'A[]' is not assignable to type 'null'.",
        "Type 'unknown[]' is not assignable to type 'null'.",
    ];
    let errors = errors.map(str::to_owned).to_vec();
    assert_eq!(checked, [(0, errors.clone()), (1, errors)]);
}

// `take` makes the inference again that comes after `forEach` of `Table<string, number>` in the inference from `table`,
// unless that one has gone on.
#[test]
fn a_file_is_checked_again_where_an_inference_comes_to_the_same_types_another_way() {
    let checked = check_in_both_orders(
        "interface ReadonlyTable<K, V> { forEach(callback: (value: V, key: K, table: ReadonlyTable<K, V>) => void): void }
interface Table<K, V> { forEach(callback: (value: V, key: K, table: Table<K, V>) => void): void }
interface Table<K, V> { own?: number }
interface Symbols extends Table<string, number> {}
type Callback<F> = F extends (callback: infer C) => void ? C : never;
interface Source { table: Symbols; take(callback: Callback<Table<string, number>[\"forEach\"]>): void }
interface Target<K, V> {
  table: ReadonlyTable<K, V>;
  take(callback: Callback<ReadonlyTable<K, V>[\"forEach\"]>): void;
}
declare const source: Source;
declare function entry<K, V>(target: Target<K, V>): [K, V];
export const found: null = entry(source);
",
    );
    let error = "Type '[string, number]' is not assignable to type 'null'.".to_owned();
    assert_eq!(checked, [(0, vec![error.clone()]), (1, vec![error])]);
}
