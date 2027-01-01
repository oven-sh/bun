// The first iteration may close the socket.

use core::cell::Cell;

unsafe extern "C" {
    safe fn call_script(packet: u32);
}

pub struct Socket {
    closed: Cell<bool>,
}

impl Socket {
    #[mordant::requires(!self.closed.get())] //~ not proved
    #[mordant::trusted("the call returns")]
    fn emit(&self, packet: u32) {
        call_script(packet);
    }

    pub fn emit_all(&self, packets: &[u32]) {
        if self.closed.get() {
            return;
        }
        for &packet in packets {
            self.emit(packet); //~ `requires` of `emit` may not hold, because an earlier iteration may write any cell //~ counterexample
        }
    }
}
