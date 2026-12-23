#![allow(overflowing_literals)]

#[mordant::ensures(result >= 256)] //~ this literal is out of range for `u8`
pub fn any(n: u8) -> u8 {
    n
}
