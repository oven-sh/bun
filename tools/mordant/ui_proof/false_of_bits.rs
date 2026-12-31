// False claims about bit operations.

#[mordant::ensures(int(result) == 128 * int(high) + int(low))] //~ not proved
pub fn overlapping(high: u8, low: u8) -> u16 { //~ `ensures` may not hold //~ counterexample
    u16::from(high) << 7 | u16::from(low)
}

#[mordant::ensures(result <= one)] //~ not proved
pub fn both(one: i32, other: i32) -> i32 { //~ `ensures` may not hold //~ counterexample
    one & other
}
