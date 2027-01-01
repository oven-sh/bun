//! The reference.

use std::ffi::{CStr, c_char, c_int, c_ulong};

use crate::assume_written;

pub const STREAM_END: c_int = 1;
pub const NEED_DICT: c_int = 2;
pub const DATA_ERROR: c_int = -3;
pub const FINISH: c_int = 4;
pub const BLOCK: c_int = 5;

#[repr(C)]
#[derive(Default)]
struct Stream {
    next_in: *const u8,
    avail_in: u32,
    total_in: c_ulong,
    next_out: *mut u8,
    avail_out: u32,
    total_out: c_ulong,
    msg: *const c_char,
    state_and_allocator: [usize; 4],
    data_type: c_int,
    adler: c_ulong,
    reserved: c_ulong,
}

unsafe extern "C" {
    safe fn zlibVersion() -> *const c_char;
    fn inflateInit2_(it: &mut Stream, bits: c_int, version: *const c_char, size: c_int) -> c_int;
    fn inflateSetDictionary(it: &mut Stream, bytes: *const u8, len: u32) -> c_int;
    fn inflateValidate(it: &mut Stream, check: c_int) -> c_int;
    fn inflateSyncPoint(it: &Stream) -> c_int;
    fn inflate(it: &mut Stream, flush: c_int) -> c_int;
    /// Built with `-DINFLATE_STRICT`, from the same sources.
    fn z_inflate(it: &mut Stream, flush: c_int) -> c_int;
    fn inflateEnd(it: &mut Stream) -> c_int;
    fn deflateInit2_(
        it: &mut Stream,
        level: c_int,
        method: c_int,
        bits: c_int,
        memory: c_int,
        strategy: c_int,
        version: *const c_char,
        size: c_int,
    ) -> c_int;
    fn deflate(it: &mut Stream, flush: c_int) -> c_int;
    fn deflateEnd(it: &mut Stream) -> c_int;
    fn crc32_z(crc: c_ulong, bytes: *const u8, len: usize) -> c_ulong;
    fn adler32_z(adler: c_ulong, bytes: *const u8, len: usize) -> c_ulong;
}

pub fn crc32(crc: u32, bytes: &[u8]) -> u32 {
    // SAFETY: a slice.
    unsafe { crc32_z(crc.into(), bytes.as_ptr(), bytes.len()) as u32 }
}

pub fn adler32(adler: u32, bytes: &[u8]) -> u32 {
    // SAFETY: a slice.
    unsafe { adler32_z(adler.into(), bytes.as_ptr(), bytes.len()) as u32 }
}

pub fn header(window_bits: i32, dictionary: &[u8]) -> Vec<u8> {
    let flags = (window_bits as u16 - 8) << 12 | 8 << 8 | u16::from(!dictionary.is_empty()) << 5;
    let id = (!dictionary.is_empty()).then(|| adler32(1, dictionary).to_be_bytes());
    let flags = flags.next_multiple_of(31).to_be_bytes();
    flags.into_iter().chain(id.into_iter().flatten()).collect()
}

impl Stream {
    /// Returns the code, and how much has been written.
    fn step(
        &mut self,
        step: unsafe extern "C" fn(&mut Stream, c_int) -> c_int,
        input: &mut &[u8],
        out: &mut [u8],
        flush: c_int,
    ) -> (c_int, usize) {
        (self.next_in, self.avail_in) = (input.as_ptr(), input.len() as u32);
        (self.next_out, self.avail_out) = (out.as_mut_ptr(), out.len() as u32);
        // SAFETY: two slices.
        let code = unsafe { step(self, flush) };
        *input = &input[input.len() - self.avail_in as usize..];
        assume_written(&out[..out.len() - self.avail_out as usize]);
        (code, out.len() - self.avail_out as usize)
    }
}

pub struct Inflater(Box<Stream>);

impl Inflater {
    pub fn new(window_bits: i32) -> Option<Self> {
        let mut stream = Box::<Stream>::default();
        let size = size_of::<Stream>() as c_int;
        // SAFETY: it does not move.
        let code = unsafe { inflateInit2_(&mut stream, window_bits, zlibVersion(), size) };
        (code == 0).then(|| Self(stream))
    }

    pub fn ignore_checksums(&mut self) {
        // SAFETY: it has been initialized.
        unsafe { inflateValidate(&mut self.0, 0) };
    }

    pub fn set_dictionary(&mut self, bytes: &[u8]) -> c_int {
        // SAFETY: a slice.
        unsafe { inflateSetDictionary(&mut self.0, bytes.as_ptr(), bytes.len() as u32) }
    }

    pub fn inflate(&mut self, input: &mut &[u8], out: &mut [u8], flush: c_int) -> (c_int, usize) {
        self.0.step(inflate, input, out, flush)
    }

    /// Refuses distances beyond the window in the header.
    pub fn inflate_strictly(
        &mut self,
        input: &mut &[u8],
        out: &mut [u8],
        flush: c_int,
    ) -> (c_int, usize) {
        self.0.step(z_inflate, input, out, flush)
    }

    pub fn is_at_block_end(&self) -> bool {
        self.0.data_type & 128 != 0
    }

    /// In front of the length of a stored block.
    pub fn is_at_sync_point(&self) -> bool {
        // SAFETY: it has been initialized.
        unsafe { inflateSyncPoint(&self.0) == 1 }
    }

    /// After `DATA_ERROR`.
    pub fn message(&self) -> &'static str {
        // SAFETY: a literal.
        let message = unsafe { CStr::from_ptr(self.0.msg) };
        assume_written(message.to_bytes());
        message.to_str().unwrap()
    }
}

impl Drop for Inflater {
    fn drop(&mut self) {
        // SAFETY: it has been initialized.
        unsafe { inflateEnd(&mut self.0) };
    }
}

/// A raw stream, with `flush` after each `step` bytes.
pub fn compress(input: &[u8], [level, memory, strategy, flush]: [i32; 4], step: usize) -> Vec<u8> {
    let (mut stream, size) = (Stream::default(), size_of::<Stream>() as c_int);
    let version = zlibVersion();
    // SAFETY: it does not move.
    let code =
        unsafe { deflateInit2_(&mut stream, level, 8, -15, memory, strategy, version, size) };
    assert_eq!(code, 0);
    let (mut out, mut len) = (vec![0; 2 * input.len() + 16 * (input.len() / step) + 99], 0);
    for mut piece in input.chunks(step) {
        len += stream.step(deflate, &mut piece, &mut out[len..], flush).1;
    }
    len += stream
        .step(deflate, &mut &[][..], &mut out[len..], FINISH)
        .1;
    out.truncate(len);
    // SAFETY: it has been initialized.
    unsafe { deflateEnd(&mut stream) };
    out
}
