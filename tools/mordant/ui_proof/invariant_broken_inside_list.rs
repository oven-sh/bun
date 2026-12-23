// An element is changed in place.

#[mordant::invariant(self.0 > 0)]
pub struct Positive(u8);

pub fn clear_first(all: &mut [Positive]) { //~ the invariant of `[invariant_broken_inside_list::Positive]` may not hold //~ counterexample
    if let [first, ..] = all {
        first.0 = 0;
    }
}
