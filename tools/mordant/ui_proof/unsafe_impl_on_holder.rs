/// # Safety
/// All zeros is a valid value.
pub unsafe trait Zeroable {}

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

pub struct Holder {
    pub inner: Positive,
}

unsafe impl Zeroable for Holder {} //~ this `unsafe impl` may let safe code create a value that breaks an invariant
unsafe impl Zeroable for [Positive; 2] {} //~ this `unsafe impl` may let safe code create a value that breaks an invariant

#[mordant::ensures(true)]
pub fn share(by: &Positive) -> u8 {
    100 / by.0
}
