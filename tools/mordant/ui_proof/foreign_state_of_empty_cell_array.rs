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
pub struct Socket([UnsafeCell<u8>; 0], PhantomData<*mut u8>);

unsafe extern "C" {
    safe fn to_number(value: u64) -> u32;
    safe fn socket_join(socket: &Socket, group: u32);
}

impl Socket {
    #[mordant::trusted("C")]
    #[mordant::requires(proof::is_open(self))] //~ not supported by `prove`: a cell or a pointer in the signature of `foreign_state_of_empty_cell_array::proof::is_open`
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
    #[mordant::ensures(match result { Some(it) => proof::is_open(it), None => true })] //~ not supported by `prove`: a cell or a pointer in the signature of `foreign_state_of_empty_cell_array::proof::is_open`
    fn socket(&self) -> Option<&Socket> {
        unsafe { self.open.get().as_ref() }
    }

    pub fn join(&self, other: &Socket) {
        if self.socket().is_some() {
            other.join(1);
        }
    }
}
