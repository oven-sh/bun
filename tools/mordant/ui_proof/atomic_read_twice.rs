// Another thread can write between the two loads.

use core::sync::atomic::{AtomicU8, Ordering};

#[mordant::ensures(result)]
pub fn stays(n: &AtomicU8) -> bool {
    n.load(Ordering::Relaxed) == n.load(Ordering::Relaxed) //~ not supported by `prove`: a raw pointer, inside `core::sync::atomic::Atomic::<u8>::load`
}
