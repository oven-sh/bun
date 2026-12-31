#[mordant::invariant(self.n < 10)]
pub struct Small {
    n: u8,
}

pub fn run(all: &mut [Small; 2], first: bool, write: fn(&mut u8)) {
    write(if first { &mut all[0].n } else { &mut all[1].n }); //~ the invariant of `[caller_passes_field_of_item::Small; 2]` may not hold, because a call through a pointer may write behind a reference //~ counterexample
}
