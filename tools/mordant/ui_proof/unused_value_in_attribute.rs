#[mordant::ensures({ result == 1; result == n })] //~ this value is unused, so nothing is proved about it. Use `assert!`
pub fn same(n: u8) -> u8 {
    #[mordant::by(n > 3)] //~ this value is unused, so nothing is proved about it. Use `assert!`
    let same = n;
    same
}
