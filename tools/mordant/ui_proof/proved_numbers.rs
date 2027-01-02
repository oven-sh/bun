// True claims about integer methods.

#[mordant::ensures((result == 0) == (n >= 128) && (result == 8) == (n == 0))]
pub fn leading(n: u8) -> u32 {
    n.leading_zeros()
}

#[mordant::ensures((result == 0) == (n % 2 == 1))]
pub fn trailing(n: u8) -> u32 {
    n.trailing_zeros()
}

#[mordant::ensures(result <= 8 && (result == 0) == (n == 0))]
pub fn ones(n: u8) -> u32 {
    n.count_ones()
}

#[mordant::ensures(int(result) == int(n) % 128 * 2 + int(n) / 128)]
pub fn rotated(n: u8) -> u8 {
    n.rotate_left(1)
}

#[mordant::ensures(result.is_some() == (n < 8))]
pub fn power(n: u32) -> Option<u8> {
    2u8.checked_pow(n)
}

#[mordant::ensures(result > 0 && implies!(n > 0, result == n))]
pub fn not_zero(n: u8) -> u8 {
    std::num::NonZero::new(n).map_or(1, |it| it.get())
}

#[mordant::ensures(implies!(n < 128, result.is_some()))]
pub fn letter(n: u32) -> Option<char> {
    char::from_u32(n)
}
//~ note: `proved_numbers`: proved 7 function(s), and checked 0 caller(s)
