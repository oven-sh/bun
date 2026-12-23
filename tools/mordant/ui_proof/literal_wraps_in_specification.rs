#![allow(overflowing_literals)]

#[cfg(proof)]
mod proof {
    pub(super) const MOST: i8 = 128; //~ this literal is out of range for `i8`
    pub(super) const LEAST: i8 = -128;
    pub(super) const LARGE: f32 = 1e40; //~ this literal is out of range for `f32`

    pub(super) fn is_large(n: u8) -> bool {
        n >= 256 //~ this literal is out of range for `u8`
    }

    pub(super) fn is_round(n: u8) -> bool {
        matches!(n, 256) //~ this literal is out of range for `u8`
    }
}

#[mordant::ensures(proof::is_large(result) && proof::is_round(0) && proof::MOST == proof::LEAST)]
pub fn any(n: u8) -> u8 {
    n
}
