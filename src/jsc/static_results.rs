//! How Rust gives a list to a native of the static tier. `StaticResults.h` is the other side.

use core::ffi::c_void;

use bun_core::ffi::FfiSlice;

#[repr(u8)]
pub enum Item {
    Number,
    Bytes,
    Latin1,
    /// Makes one list of that many of the last items.
    Group,
    Utf8,
    Null,
    Boolean,
    /// Like `Bytes` and `Utf8`, for bytes that outlast the call. The receiver may zero them.
    LentBytes,
    LentUtf8,
}

#[repr(C)]
pub struct Results {
    list: *mut c_void,
    add: extern "C" fn(*mut c_void, Item, f64, FfiSlice<'_>),
}

impl Results {
    pub fn add(&self, item: Item, number: f64, bytes: &[u8]) {
        (self.add)(self.list, item, number, FfiSlice::new(bytes));
    }
}

/// The caller gets this list if it has items, and else the number that the function returns.
#[repr(transparent)]
pub struct List(Results);

impl List {
    fn with(&self, item: Item, number: f64, bytes: &[u8]) -> &Self {
        self.0.add(item, number, bytes);
        self
    }

    pub fn number(&self, number: impl Into<f64>) -> &Self {
        self.with(Item::Number, number.into(), b"")
    }

    pub fn bytes(&self, bytes: &[u8]) -> &Self {
        self.with(Item::Bytes, 0.0, bytes)
    }

    pub fn text(&self, utf8: &[u8]) -> &Self {
        self.with(Item::Utf8, 0.0, utf8)
    }

    /// Saves a copy.
    ///
    /// # Safety
    /// The bytes must stay where they are until the next call of a native, and are not to be read again.
    pub unsafe fn lend(&self, bytes: &mut [u8], is_text: bool) -> &Self {
        self.with(
            if is_text {
                Item::LentUtf8
            } else {
                Item::LentBytes
            },
            0.0,
            bytes,
        )
    }

    /// Sends what the socket takes at once, unless it is negative. Gives the next piece of the rest. Returns the length of both.
    pub fn output(&self, socket: i32, bytes: &[u8]) -> usize {
        const PIECE: usize = 1 << 17;
        let sent = match socket {
            0.. => bun_sys::send_non_block(bun_sys::Fd::from_native(socket), bytes).unwrap_or(0),
            _ => 0,
        };
        let end = bytes.len().min(sent + PIECE);
        if sent < end {
            self.bytes(&bytes[sent..end]);
        }
        end
    }

    pub fn null(&self) -> &Self {
        self.with(Item::Null, 0.0, b"")
    }

    pub fn boolean(&self, it: bool) -> &Self {
        self.with(Item::Boolean, it.into(), b"")
    }

    pub fn group(&self, count: usize) -> &Self {
        self.with(Item::Group, count as f64, b"")
    }
}
