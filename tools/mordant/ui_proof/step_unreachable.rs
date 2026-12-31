// The `by` is unreachable, so nothing checks it.

#[mordant::ensures(result == n)]
#[allow(unreachable_code)]
pub fn early(n: u8) -> u8 {
    return n;
    #[mordant::by(assert!(false))] //~ this attribute wasn't checked, so nothing is proved about it
    let copy = n;
    copy
}
