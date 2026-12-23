// Each iteration tests the state again.

use core::cell::Cell;

unsafe extern "C" {
    safe fn call_script(packet: u32);
}

pub struct Socket {
    closed: Cell<bool>,
}

impl Socket {
    #[mordant::requires(!self.closed.get())]
    #[mordant::trusted("the call returns")]
    fn emit(&self, packet: u32) {
        call_script(packet);
    }

    pub fn emit_all(&self, packets: &[u32]) {
        for &packet in packets {
            if self.closed.get() {
                break;
            }
            self.emit(packet);
        }
    }
}
//~ note: `proved_cell_tested_each_iteration`: proved 0 function(s), and checked 1 caller(s)
//~ trusted: `Socket::emit`
//~ assumed: cells are written by one thread, and not by unsafe code or an allocator, and unsafe code doesn't cast a struct with cells to another one
//~ assumed: the attributes of proved_cell_tested_each_iteration::Socket::emit, and that it writes only to cells and through the `&mut` passed to it
//~ assumed: the built-in model of mordant_model::iter_new
//~ assumed: the built-in model of mordant_model::iter_next
