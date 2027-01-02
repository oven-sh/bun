// Converting the argument may run code that closes the socket.

use core::cell::Cell;

unsafe extern "C" {
    safe fn convert_in_script(value: u64) -> u32;
    safe fn set_membership(socket: i32, address: u32) -> i32;
}

pub struct UdpSocket {
    socket: Cell<Option<i32>>,
}

impl UdpSocket {
    #[mordant::requires(self.socket.get() == Some(socket))] //~ not proved
    #[mordant::trusted("the call returns")]
    fn join(&self, socket: i32, address: u32) -> i32 {
        set_membership(socket, address)
    }

    pub fn add_membership(&self, address: u64) -> Option<i32> {
        let socket = self.socket.get()?;
        let address = convert_in_script(address);
        Some(self.join(socket, address)) //~ `requires` of `join` may not hold, because an earlier call may write any cell (`convert_in_script`) //~ counterexample
    }
}
