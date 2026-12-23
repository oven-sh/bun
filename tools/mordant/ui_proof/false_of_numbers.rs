// False claims about integer methods.

#[mordant::ensures(result < 8)] //~ not proved
pub fn leading(n: u8) -> u32 { //~ `ensures` may not hold //~ counterexample
    n.leading_zeros()
}

#[mordant::ensures(result < 8)] //~ not proved
pub fn trailing(n: u8) -> u32 { //~ `ensures` may not hold //~ counterexample
    n.trailing_zeros()
}

#[mordant::ensures(result > 0)] //~ not proved
pub fn ones(n: u8) -> u32 { //~ `ensures` may not hold //~ counterexample
    n.count_ones()
}

#[mordant::ensures(int(result) == int(n) % 128 * 2)] //~ not proved
pub fn rotated(n: u8) -> u8 { //~ `ensures` may not hold //~ counterexample
    n.rotate_left(1)
}

#[mordant::ensures(result.is_some() == (n <= 8))] //~ not proved
pub fn power(n: u32) -> Option<u8> { //~ `ensures` may not hold //~ counterexample
    2u8.checked_pow(n)
}

#[mordant::ensures(result == n)] //~ not proved
pub fn not_zero(n: u8) -> u8 { //~ `ensures` may not hold //~ counterexample
    std::num::NonZero::new(n).map_or(1, |it| it.get())
}

#[mordant::ensures(implies!(n < 0x10000, result.is_some()))] //~ not proved
pub fn letter(n: u32) -> Option<char> { //~ `ensures` may not hold //~ counterexample
    char::from_u32(n)
}
