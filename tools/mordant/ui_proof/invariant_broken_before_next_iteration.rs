#[mordant::requires(holds)]
fn shown(holds: bool) {}

#[mordant::invariant(self.left == self.right)]
pub struct Pair {
    left: bool,
    right: bool,
}

impl Drop for Pair {
    fn drop(&mut self) {
        shown(self.left == self.right);
    }
}

pub fn caller(count: u8, breaks: bool) {
    let mut pair = Box::new(Pair { left: true, right: true });
    let mut at = 0;
    while at < count {
        pair = Box::new(Pair { left: true, right: true }); //~ the invariant of `alloc::boxed::Box<invariant_broken_before_next_iteration::Pair>` may not hold //~ counterexample
        if breaks {
            pair.left = false;
        } else {
            drop(pair);
            let mut inner = 0;
            while inner < count {
                inner += 1;
            }
        }
        at += 1;
    }
} //~ the invariant of `alloc::boxed::Box<invariant_broken_before_next_iteration::Pair>` may not hold //~ counterexample
