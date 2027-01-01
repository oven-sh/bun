// rustc type-checks the attributes.

#[mordant::ensures(result <= m)] //~ cannot find value `m` in this scope //~ not found in this scope
pub fn half(n: u32) -> u32 {
    n / 2
}
