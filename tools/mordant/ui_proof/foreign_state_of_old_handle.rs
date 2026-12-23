#[cfg(proof)]
mod proof {
    #[mordant::trusted("the state is in C")]
    pub fn is_open(socket: &super::Socket) -> bool {
        true
    }
}

pub struct Socket(std::cell::UnsafeCell<[u8; 0]>, std::marker::PhantomData<*mut u8>);

#[mordant::trusted("C")]
#[mordant::ensures(true)]
fn close(socket: &Socket) {}

#[mordant::ensures(proof::is_open(socket) == proof::is_open(old(socket)))] //~ not supported by `prove`: saving a value that contains a cell or a foreign object with `old(..)` or `let` (use `cell.get()`)
fn unchanged(socket: &Socket) {
    close(socket);
}
