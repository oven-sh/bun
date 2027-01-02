// Each step uses the last value several times.

macro_rules! five_times {
    ($($step:tt)*) => { $($step)* $($step)* $($step)* $($step)* $($step)* };
}

#[mordant::ensures(true)]
pub fn xorshift(mut x: u64) -> u64 {
    five_times! { five_times! { x ^= x << 13; x ^= x >> 7; x ^= x << 17; } }
    x
}
//~ note: `proved_shared_terms`: proved 1 function(s), and checked 0 caller(s)
