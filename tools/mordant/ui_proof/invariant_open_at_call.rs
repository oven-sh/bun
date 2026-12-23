// The callee assumes the invariant, which is broken at the call.

#[mordant::invariant(self.at < 4)]
pub struct Four {
    items: [u8; 4],
    at: usize,
}

impl Four {
    #[mordant::ensures(true)]
    pub fn get(&self) -> u8 {
        self.items[self.at]
    }

    pub fn peek_behind(&mut self) -> u8 {
        self.at = 4;
        let item = self.get(); //~ the invariant of `&invariant_open_at_call::Four` may not hold //~ counterexample
        self.at = 0;
        item
    }
}

unsafe extern "C" {
    safe fn run();
}

pub fn run_behind(mut four: Four) {
    four.at = 4;
    run() //~ the invariant of `invariant_open_at_call::Four` may not hold //~ counterexample
}
