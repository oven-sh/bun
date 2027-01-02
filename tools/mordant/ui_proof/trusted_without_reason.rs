// `trusted` needs a reason.

#[mordant::trusted("")] //~ mordant: give a reason: `trusted("..")`
#[mordant::ensures(result == 0)]
pub fn zero() -> u8 {
    0
}
