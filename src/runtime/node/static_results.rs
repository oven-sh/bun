//! How Rust gives a list to a native of the static tier. `StaticResults.h` is the other side.

use core::ffi::c_void;

use bun_core::ffi::FfiSlice;

#[repr(u8)]
pub(crate) enum Item {
    Number,
    Bytes,
    Latin1,
    /// Makes one list of that many of the last items.
    Group,
}

#[repr(C)]
pub(crate) struct Results {
    list: *mut c_void,
    add: extern "C" fn(*mut c_void, Item, f64, FfiSlice<'_>),
}

impl Results {
    pub(crate) fn add(&self, item: Item, number: f64, bytes: &[u8]) {
        (self.add)(self.list, item, number, FfiSlice::new(bytes));
    }
}
