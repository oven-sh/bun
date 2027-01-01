// Each `ensures` would be true of any function.

#[cfg(proof)]
mod proof {
    pub(super) fn old(n: u8) -> u8 {
        n
    }
}

#[mordant::ensures(return true || result == 2)] //~ mordant: `return` isn't allowed inside this attribute
pub fn returns() -> u8 {
    1
}

#[mordant::ensures(*n == proof::old(*n))] //~ mordant: `old(..)` and `iterations()` aren't allowed in this position, nor `old(..)` on `result`
pub fn another_old(n: &mut u8) {
    *n ^= 1;
}
