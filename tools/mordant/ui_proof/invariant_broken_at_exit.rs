#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

#[mordant::trusted("promises nothing")]
fn check(is_ok: bool) {
    assert!(is_ok);
}

pub fn around_call(it: &mut Positive, is_ok: bool) {
    it.0 = 0;
    check(is_ok); //~ the invariant of `invariant_broken_at_exit::Positive` may not hold //~ counterexample
    it.0 = 1;
}
