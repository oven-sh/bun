// The measure decreases at each recursive call.

#[mordant::ensures(result <= 8)]
pub fn digits(n: u8) -> u32 {
    digits_from(n, 0)
}

#[mordant::requires(seen <= 8 && u32::from(n) < 256 >> seen)]
#[mordant::ensures(result <= 8)]
#[mordant::decreases(n)]
fn digits_from(n: u8, seen: u32) -> u32 {
    if n == 0 {
        seen
    } else {
        digits_from(n / 2, seen + 1)
    }
}
//~ note: `proved_recursion`: proved 2 function(s), and checked 0 caller(s)
