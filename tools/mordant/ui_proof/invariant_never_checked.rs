// No checked function uses the type, so the invariant is never checked.

#[mordant::invariant(self.0 > 0)] //~ this attribute wasn't checked, so nothing is proved about it
pub struct Positive(u8);
