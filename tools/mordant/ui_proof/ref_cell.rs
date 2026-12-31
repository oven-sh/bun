// `borrow` panics if the cell is mutably borrowed.

use core::cell::RefCell;

#[mordant::ensures(true)]
pub fn read(n: &RefCell<u8>) -> u8 {
    *n.borrow() //~ not supported by `prove`: a raw pointer, inside `core::cell::RefCell::<T>::borrow`
}
