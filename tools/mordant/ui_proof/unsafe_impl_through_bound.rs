/// # Safety
/// All zeros is a valid value.
pub unsafe trait Zeroable {}

trait Plain {}

pub trait Has {
    type It;
}

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

pub struct Holder<T: Has>(pub T::It);

unsafe impl<T: Plain> Zeroable for [T; 2] {}
unsafe impl<T: Has> Zeroable for Holder<T> {}

impl Plain for Positive {} //~ an `unsafe impl` relies on this trait, so this may let safe code create a value that breaks an invariant
impl Has for () { //~ an `unsafe impl` relies on this trait, so this may let safe code create a value that breaks an invariant
    type It = Positive;
}

#[mordant::ensures(true)]
pub fn share(by: &Positive) -> u8 {
    100 / by.0
}
