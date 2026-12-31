/// # Safety
/// Zero is a valid value.
pub unsafe trait Zeroable {}

// SAFETY: this is wrong on purpose.
unsafe impl Zeroable for below::Positive {} //~ this `unsafe impl` may let safe code create a value that breaks an invariant
