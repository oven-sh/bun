#![feature(rustc_attrs)]

#[rustc_force_inline]
#[mordant::trusted("does nothing")]
fn nothing() {}

#[mordant::ensures(result == 1)]
pub fn zero() -> u8 {
    nothing(); //~ not supported by `prove`: calling `trusted_function_forced_inline::nothing`, which is trusted and has no contract. If it never panics and terminates, add `ensures(true)`, or call it through a trusted function that has a contract
    0
}
