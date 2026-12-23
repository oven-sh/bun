#[mordant::requires(n > 0)]
#[mordant::ensures(result < n)]
pub fn half(n: u32) -> u32 {
    n / 2
}

#[cfg(proof)]
pub mod proof {
    pub fn limit() -> u32 {
        1
    }
}
