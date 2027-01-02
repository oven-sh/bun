/// # Safety
/// The byte at the offset can have any value.
pub unsafe trait HasByte {
    fn offset() -> usize;
}

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

pub struct Holder(pub Positive);

unsafe impl HasByte for Holder { //~ this `unsafe impl` may let safe code create a value that breaks an invariant
    fn offset() -> usize {
        0
    }
}

#[mordant::ensures(true)]
pub fn share(by: &Positive) -> u8 {
    100 / by.0
}
