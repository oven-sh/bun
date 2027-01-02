/// # Safety
/// All zeros is a valid value.
pub unsafe trait Zeroable {}

mod sealed {
    pub struct Token;
    pub trait Sealed {}
    impl Sealed for Token {}
}

trait Erased {}

pub trait ByConstant {
    const TOKEN: sealed::Token;
}

pub trait ByType {
    type Token: sealed::Sealed;
}

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

unsafe impl Zeroable for dyn Erased {}
unsafe impl<T: ByConstant> Zeroable for [T; 1] {}
unsafe impl<T: ByType> Zeroable for [T; 2] {}

impl Erased for Positive {} //~ an `unsafe impl` relies on this trait, so this may let safe code create a value that breaks an invariant
impl ByConstant for Positive { //~ an `unsafe impl` relies on this trait, so this may let safe code create a value that breaks an invariant
    const TOKEN: sealed::Token = sealed::Token;
}
impl ByType for Positive { //~ an `unsafe impl` relies on this trait, so this may let safe code create a value that breaks an invariant
    type Token = sealed::Token;
}

#[mordant::ensures(true)]
pub fn share(by: &Positive) -> u8 {
    100 / by.0
}
