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
    #[mordant::requires(proof::is_open(self))]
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

    pub fn join(&self, group: u64) {
        let group = to_number(group);
        let Some(socket) = self.socket() else { return };
        self.count.set(1);
        socket.join(group);
    }
}
//~ note: `proved_foreign_state`: proved 0 function(s), and checked 1 caller(s)
//~ trusted: `proof::is_open`
//~ trusted: `Socket::join`
//~ trusted: `Udp::socket`
//~ assumed: cells are written by one thread, and not by unsafe code or an allocator, and unsafe code doesn't cast a struct with cells to another one
//~ assumed: code that isn't analyzed preserves type invariants, and writes only to cells and through the `&mut` references passed to it
//~ assumed: the attributes of proved_foreign_state::Socket::join, and that it writes only to cells and through the `&mut` passed to it
//~ assumed: the attributes of proved_foreign_state::Udp::socket, and that it writes only to cells and through the `&mut` passed to it
//~ assumed: the result of proved_foreign_state::proof::is_open only changes during calls from this thread to foreign or trusted code other than the allocator
