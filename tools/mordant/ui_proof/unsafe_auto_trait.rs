#![feature(auto_traits)] //~ `prove` doesn't support this feature

/// # Safety
/// All zeros is a valid value.
pub unsafe auto trait Zeroable {}

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

#[mordant::ensures(true)]
pub fn share(by: &Positive) -> u8 {
    100 / by.0
}
