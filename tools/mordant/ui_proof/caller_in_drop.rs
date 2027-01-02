// A `Drop` impl has to satisfy the `requires` like any other caller.

#[mordant::requires(n > 0)] //~ not proved
fn positive(n: u8) -> u8 {
    n - 1
}

pub struct Held(pub u8);

impl Drop for Held {
    fn drop(&mut self) {
        self.0 = positive(self.0); //~ `requires` of `positive` may not hold //~ counterexample
    }
}
