// The socket is read after the last call that may close it.

use core::cell::Cell;

unsafe extern "C" {
    safe fn convert_in_script(value: u64) -> u32;
    safe fn set_membership(socket: i32, address: u32) -> i32;
}

pub struct UdpSocket {
    socket: Cell<Option<i32>>,
}

impl UdpSocket {
    #[mordant::requires(self.socket.get() == Some(socket))]
    #[mordant::trusted("the call returns")]
    fn join(&self, socket: i32, address: u32) -> i32 {
        set_membership(socket, address)
    }

    pub fn add_membership(&self, address: u64) -> Option<i32> {
        let address = convert_in_script(address);
        let socket = self.socket.get()?;
        Some(self.join(socket, address))
    }
}
//~ note: `proved_cell_read_after_conversion`: proved 0 function(s), and checked 1 caller(s)
//~ trusted: `UdpSocket::join`
//~ assumed: cells are written by one thread, and not by unsafe code or an allocator, and unsafe code doesn't cast a struct with cells to another one
//~ assumed: code that isn't analyzed preserves type invariants, and writes only to cells and through the `&mut` references passed to it
//~ assumed: the attributes of proved_cell_read_after_conversion::UdpSocket::join, and that it writes only to cells and through the `&mut` passed to it
