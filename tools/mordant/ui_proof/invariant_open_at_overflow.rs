// With overflow checks on, a panic hook can exit, which drops the thread-locals.

#[mordant::invariant(self.at < 4)]
pub struct Four {
    at: usize,
}

impl Four {
    pub fn next(&mut self, n: u8) -> u8 {
        self.at = 4;
        let next = n + 1; //~ the invariant of `invariant_open_at_overflow::Four` may not hold //~ counterexample
        self.at = 0;
        next
    }

    pub fn size(&mut self, n: i8) -> i8 {
        self.at = 4;
        let size = n.abs(); //~ the invariant of `invariant_open_at_overflow::Four` may not hold //~ counterexample
        self.at = 0;
        size
    }
}
