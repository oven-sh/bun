// The result has no value at entry.

#[mordant::ensures(result == old(result))] //~ mordant: `old(..)` and `iterations()` aren't allowed in this position, nor `old(..)` on `result`
pub fn any(n: u8) -> u8 {
    n
}
