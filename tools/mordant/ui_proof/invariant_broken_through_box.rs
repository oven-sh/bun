// The write goes through the `Box` in the field.

#[mordant::invariant(*self.boxed < 10)]
pub struct Digit {
    boxed: Box<u8>,
}

pub fn set(digit: &mut Digit) { //~ the invariant of `invariant_broken_through_box::Digit` may not hold //~ counterexample
    *digit.boxed = 200;
}
