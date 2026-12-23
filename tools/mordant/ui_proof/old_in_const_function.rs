// A saved value would have to be computed at compile time.

#[mordant::ensures(result == 0)] //~ mordant: a `const fn` can't save a value with `by(let ..)`, or with `old(..)` in its body
pub const fn down(mut count: u8) -> u8 {
    #[mordant::invariant(count <= old(count))] //~ cannot call non-const function `mordant_ghost::__kept::<u8, {closure@cases/old_in_const_function/old_in_const_function.rs:5:38: 5:45}>` in constant functions
    while count > 0 {
        count -= 1;
    }
    count
}
