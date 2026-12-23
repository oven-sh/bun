use std::cell::{Cell, UnsafeCell};
use std::marker::PhantomData;

#[cfg(proof)]
mod proof {
    #[mordant::trusted("the state is in C")]
    pub fn is_open(socket: &super::Socket) -> bool {
        true
    }
}

#[repr(C)]
pub struct Socket(UnsafeCell<[u8; 0]>, PhantomData<*mut u8>);

unsafe extern "C" {
    safe fn to_number(value: u64) -> u32;
    safe fn socket_join(socket: &Socket, group: u32);
}

impl Socket {
    #[mordant::trusted("C")]
    #[mordant::requires(proof::is_open(self))] //~ not proved //~ not proved
    fn join(&self, group: u32) {
        socket_join(self, group);
    }
}

pub struct Udp {
    open: Cell<*const Socket>,
    count: Cell<u32>,
}

impl Udp {
    #[mordant::trusted("`open` is null once the socket is closed")]
    #[mordant::ensures(match result { Some(it) => proof::is_open(it), None => true })]
    fn socket(&self) -> Option<&Socket> {
        unsafe { self.open.get().as_ref() }
    }

    pub fn join_converted(&self, group: u64, converts: bool) {
        let Some(socket) = self.socket() else { return };
        let group = if converts { to_number(group) } else { 0 };
        if converts {
            socket.join(group); //~ `requires` of `join` may not hold, because an earlier call may change the foreign object (`socket`) //~ counterexample
        }
    }

    pub fn join(&self, group: u64) {
        let Some(socket) = self.socket() else { return };
        let group = to_number(group);
        socket.join(group); //~ `requires` of `join` may not hold, because an earlier call may change the foreign object (`to_number`) //~ counterexample
    }
}
