use std::cell::{Cell, UnsafeCell};
use std::marker::PhantomData;

#[cfg(proof)]
mod proof {
    #[mordant::trusted("the state is in C")]
    pub fn number(socket: &super::Socket) -> u8 {
        0
    }

    #[mordant::trusted("the state is in C")]
    #[mordant::requires(false)]
    pub fn is_open(socket: &super::Socket) -> bool {
        true
    }

    #[mordant::trusted("the state is in the cell")]
    pub fn is_set(flag: &super::Flag) -> bool {
        true
    }
}

pub struct Socket(UnsafeCell<[u8; 0]>, PhantomData<*mut u8>);
pub struct Flag(UnsafeCell<()>, PhantomData<*mut u8>, Cell<bool>);

#[mordant::requires(proof::number(socket) == 1)] //~ not supported by `prove`: the signature of `foreign_state_with_other_signature::proof::number` (it has to return `bool` and have no other attribute)
fn first(socket: &Socket) {}

#[mordant::requires(proof::is_open(socket))] //~ not supported by `prove`: the signature of `foreign_state_with_other_signature::proof::is_open` (it has to return `bool` and have no other attribute)
fn open(socket: &Socket) {}

#[mordant::requires(proof::is_set(flag))] //~ not supported by `prove`: a cell or a pointer in the signature of `foreign_state_with_other_signature::proof::is_set`
#[mordant::ensures(proof::is_set(flag))]
fn clear(flag: &Flag) {
    flag.2.set(false);
}
