// A minimal example.

#[mordant::requires(n > 0)]
#[mordant::ensures(result < n)]
fn half(n: u32) -> u32 {
    n / 2
}

pub fn half_or_zero(n: u32) -> u32 {
    if n > 0 { half(n) } else { 0 }
}
//~ note: `proved_half`: proved 1 function(s), and checked 1 caller(s)
