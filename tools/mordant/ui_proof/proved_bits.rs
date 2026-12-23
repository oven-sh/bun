// True claims about bit operations.

#[mordant::ensures(int(result) == 256 * int(high) + int(low))]
pub fn joined(high: u8, low: u8) -> u16 {
    u16::from(high) << 8 | u16::from(low)
}

#[mordant::ensures(result <= one && result <= other)]
pub fn both(one: u32, other: u32) -> u32 {
    one & other
}
//~ note: `proved_bits`: proved 2 function(s), and checked 0 caller(s)
