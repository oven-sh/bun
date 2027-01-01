// The attribute is false for 1.

#[mordant::ensures(result < n || n == 0)] //~ not proved
pub fn half(n: u32) -> u32 { //~ `ensures` may not hold //~ counterexample
    n / 2 + 1
}
