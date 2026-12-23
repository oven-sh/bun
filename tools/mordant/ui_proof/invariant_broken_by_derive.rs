// Derived code has to establish the invariant too.

#[derive(Default)] //~ the invariant of `invariant_broken_by_derive::Positive` may not hold
#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);
