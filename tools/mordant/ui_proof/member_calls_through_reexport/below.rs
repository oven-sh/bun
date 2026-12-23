#[mordant::requires(n > 0)] //~ not proved
#[mordant::ensures(result < n)]
pub fn half(n: u32) -> u32 {
    n / 2
}
