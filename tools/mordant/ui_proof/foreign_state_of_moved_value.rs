use std::cell::UnsafeCell;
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
    #[mordant::requires(proof::is_open(self))] //~ not proved
    fn join(&self, group: u32) {
        socket_join(self, group);
    }
}

#[mordant::trusted("C")]
#[mordant::ensures(!result || proof::is_open(socket))]
fn is_open(socket: &Socket) -> bool {
    to_number(0) == 0
}

pub fn join(one: &mut Socket, other: &mut Socket) {
    if is_open(one) {
        std::mem::swap(one, other);
        other.join(1); //~ `requires` of `join` may not hold, because a write through a pointer may change the foreign object //~ counterexample
    }
}
