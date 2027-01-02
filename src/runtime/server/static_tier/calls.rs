//! The values that go to and from "StaticServers.cpp".

use core::ffi::c_void;
use core::marker::PhantomData;
use std::borrow::Cow;

use bun_core::strings;

#[repr(u32)]
#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Number,
    Bytes,
    Latin1,
    Utf16,
    /// Only on the way to JavaScript.
    Utf8,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub(super) struct Lent<'a> {
    kind: Kind,
    number: f64,
    data: *const u8,
    /// In code units.
    length: usize,
    _of: PhantomData<&'a [u8]>,
}

unsafe extern "C" {
    fn Bun__StaticServer__callBack(values: *const Lent<'_>, count: usize, may_refuse: bool) -> f64;
    fn Bun__StaticServer__give(results: *mut c_void, value: &Lent<'_>);
}

impl<'a> Lent<'a> {
    fn new<T>(kind: Kind, units: &'a [T]) -> Self {
        Self {
            kind,
            number: 0.0,
            data: units.as_ptr().cast(),
            length: units.len(),
            _of: PhantomData,
        }
    }

    pub(super) fn number(number: impl Into<f64>) -> Self {
        Self {
            number: number.into(),
            ..Self::new::<u8>(Kind::Number, &[])
        }
    }

    pub(super) fn bytes(bytes: &'a [u8]) -> Self {
        Self::new(Kind::Bytes, bytes)
    }

    /// For an event that gives a Uint8Array, not a Buffer.
    pub(super) fn plain_bytes(bytes: &'a [u8]) -> Self {
        Self {
            number: 1.0,
            ..Self::bytes(bytes)
        }
    }

    pub(super) fn latin1(text: &'a [u8]) -> Self {
        Self::new(Kind::Latin1, text)
    }

    pub(super) fn utf16(text: &'a [u16]) -> Self {
        Self::new(Kind::Utf16, text)
    }

    pub(super) fn utf8(text: &'a [u8]) -> Self {
        Self::new(Kind::Utf8, text)
    }

    pub(super) fn is_text(self) -> bool {
        matches!(self.kind, Kind::Latin1 | Kind::Utf16)
    }

    /// Bytes or 8-bit text as they are. Empty for anything else.
    pub(super) fn narrow(self) -> &'a [u8] {
        match self.kind {
            // SAFETY: whoever has lent the value keeps that many bytes for 'a.
            Kind::Bytes | Kind::Latin1 => unsafe { bun_core::ffi::slice(self.data, self.length) },
            _ => b"",
        }
    }

    fn wide(self) -> Option<&'a [u16]> {
        // SAFETY: as in "narrow".
        (self.kind == Kind::Utf16)
            .then(|| unsafe { bun_core::ffi::slice(self.data.cast(), self.length) })
    }

    pub(super) fn to_utf8(self) -> Cow<'a, [u8]> {
        let text = match self.wide() {
            Some(wide) => bun_core::EncodedSlice::utf16(wide),
            None if self.kind == Kind::Latin1 && !strings::is_all_ascii(self.narrow()) => {
                bun_core::EncodedSlice::latin1(self.narrow())
            }
            None => return Cow::Borrowed(self.narrow()),
        };
        Cow::Owned(text.to_owned_slice())
    }

    /// For the text of fields, which has one byte in each character.
    pub(super) fn to_latin1(self) -> Cow<'a, [u8]> {
        match self.wide() {
            Some(wide) => wide
                .iter()
                .map(|&unit| u8::try_from(unit).unwrap_or(b'?'))
                .collect(),
            None => Cow::Borrowed(self.narrow()),
        }
    }
}

/// The arguments of a native function, which it takes in order. One that is missing or of another kind is 0 or empty.
pub(super) struct Call<'a> {
    arguments: core::slice::Iter<'a, Lent<'a>>,
    results: *mut c_void,
}

impl<'a> Call<'a> {
    /// # Safety
    /// The three are what "callRust" passes, and the value does not outlive that call.
    pub(super) unsafe fn new(
        arguments: *const Lent<'a>,
        count: usize,
        results: *mut c_void,
    ) -> Self {
        Self {
            // SAFETY: the contract of the function.
            arguments: unsafe { bun_core::ffi::slice(arguments, count) }.iter(),
            results,
        }
    }

    pub(super) fn any(&mut self) -> Lent<'a> {
        self.arguments
            .next()
            .copied()
            .unwrap_or_else(|| Lent::number(0))
    }

    pub(super) fn number(&mut self) -> f64 {
        self.any().number
    }

    pub(super) fn count(&mut self) -> u64 {
        self.number() as u64
    }

    pub(super) fn flag(&mut self) -> bool {
        self.number() != 0.0
    }

    pub(super) fn utf8(&mut self) -> Cow<'a, [u8]> {
        self.any().to_utf8()
    }

    /// Bytes to fill. It has to be the only argument that is not a number.
    pub(super) fn room(&mut self) -> &'a mut [u8] {
        let given = self.any();
        match given.kind {
            // SAFETY: they are those of an array, which nothing else uses during the call.
            Kind::Bytes => unsafe {
                core::slice::from_raw_parts_mut(given.data.cast_mut(), given.length)
            },
            _ => &mut [],
        }
    }

    pub(super) fn latin1(&mut self) -> Cow<'a, [u8]> {
        self.any().to_latin1()
    }

    /// Makes the result an array, and adds a number or a text to it.
    pub(super) fn give(&self, value: Lent<'_>) {
        assert!(value.kind != Kind::Bytes);
        // SAFETY: the list lives as long as the call, and gets a copy.
        unsafe { Bun__StaticServer__give(self.results, &value) }
    }

    pub(super) fn give_bytes(&self, bytes: &'static [u8]) {
        // SAFETY: the list lives as long as the call, and the bytes longer.
        unsafe { Bun__StaticServer__give(self.results, &Lent::bytes(bytes)) }
    }
}

/// Returns NaN unless the callback has run to its end.
pub(super) fn call_back(values: &[Lent<'_>], may_refuse: bool) -> f64 {
    // SAFETY: it reads that many values, and copies them before any JavaScript runs.
    unsafe { Bun__StaticServer__callBack(values.as_ptr(), values.len(), may_refuse) }
}

/// With `may_refuse`, it returns this if there is no memory for the values. As in `Natives.h`.
pub(super) const NO_ROOM: f64 = f64::NEG_INFINITY;

/// The fields of a message as JavaScript has them: each name and each value ends in a line feed.
pub(super) fn fields_in(lines: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    let mut lines = strings::split(lines, b"\n");
    core::iter::from_fn(move || Some((lines.next()?, lines.next()?)))
}
