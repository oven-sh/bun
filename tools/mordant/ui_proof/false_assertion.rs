// An assertion in `by` has to be proved before it is assumed.

#[mordant::ensures(result == 0)]
pub fn same(n: u8) -> u8 {
    #[mordant::by(assert!(n == 0))] //~ this assertion may not hold //~ counterexample
    let copy = n;
    copy
}
