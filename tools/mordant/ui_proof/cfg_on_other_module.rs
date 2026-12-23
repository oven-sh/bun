// Only a module named `proof` is enabled.

#[cfg(proof)] //~ this name is reserved for `#[cfg(proof)] mod proof` and `#[mordant::..]` attributes
mod helpers {
    #[mordant::ensures(false)] //~ this attribute wasn't checked, so nothing is proved about it
    pub fn anything() {}
}

#[mordant::ensures(result == 0)]
pub fn zero() -> u8 {
    0
}
