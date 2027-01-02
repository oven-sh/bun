// Another function writes the field through a `&mut`.

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

pub fn take(it: &mut Positive) -> u8 { //~ the invariant of `invariant_broken_by_replace::Positive` may not hold //~ counterexample
    core::mem::take(&mut it.0)
}
