/// # Safety
/// All zeros is a valid value of each type that is involved.
pub unsafe trait Zeroable<T = ()> {}

/// # Safety
/// As above.
pub unsafe trait Makes {
    type Made;
}

/// # Safety
/// As above.
pub unsafe trait Fills: Has {}

pub trait Has {
    type It;
}

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

pub struct Projected<T>(pub <T as Has>::It);
pub struct Boxed(pub Box<Positive>);

impl<T> Has for T {
    type It = Positive;
}

unsafe impl Zeroable<Positive> for u8 {} //~ this `unsafe impl` may let safe code create a value that breaks an invariant
unsafe impl Zeroable for <() as Has>::It {} //~ this `unsafe impl` may let safe code create a value that breaks an invariant
unsafe impl<T> Zeroable for Projected<T> {} //~ this `unsafe impl` may let safe code create a value that breaks an invariant
unsafe impl Zeroable<Box<u8>> for Boxed {} //~ this `unsafe impl` may let safe code create a value that breaks an invariant
unsafe impl Fills for u8 {} //~ this `unsafe impl` may let safe code create a value that breaks an invariant
unsafe impl Makes for u8 { //~ this `unsafe impl` may let safe code create a value that breaks an invariant
    type Made = Positive;
}

#[mordant::ensures(true)]
pub fn share(by: &Positive) -> u8 {
    100 / by.0
}
