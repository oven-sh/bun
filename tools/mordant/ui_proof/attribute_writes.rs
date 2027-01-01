// An attribute can't change program state.

#[mordant::ensures(result == 0)]
pub fn same(mut n: u8) -> u8 { //~ `n` declared here, outside the closure
    #[mordant::by(n = 0)] //~ cannot assign to value, as it is a captured variable in a `Fn` closure //~ cannot assign //~ in this closure //~ expects `Fn` instead of `FnMut`
    let copy = n;
    n += 0;
    copy
}
