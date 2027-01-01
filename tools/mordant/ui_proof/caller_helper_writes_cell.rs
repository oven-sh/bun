use std::cell::Cell;

#[mordant::requires(open.get())] //~ not proved
fn send(open: &Cell<bool>) {}

unsafe extern "C" {
    fn poll();
}

fn wait() {
    unsafe { poll() }
}

pub fn run(open: &Cell<bool>) {
    if open.get() {
        wait();
        send(open); //~ `requires` of `send` may not hold, because an earlier call may write any cell (`wait`) //~ counterexample
    }
}
