#![allow(overflowing_literals)]

#[mordant::ensures(result >= 256)] //~ literal out of range for `u8`
pub fn any(n: u8) -> u8 {
    n
}
