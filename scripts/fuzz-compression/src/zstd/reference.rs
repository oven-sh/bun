//! The C library. Errors are values of `ZSTD_ErrorCode`.

use std::ffi::{CStr, c_char, c_void};

use crate::{assert_written, assume_written};

#[repr(C)]
struct Buffer {
    start: *const u8,
    len: usize,
    position: usize,
}

unsafe extern "C" {
    safe fn ZSTD_createDCtx() -> *mut c_void;
    fn ZSTD_freeDCtx(it: *mut c_void) -> usize;
    fn ZSTD_DCtx_reset(it: *mut c_void, what: u32) -> usize;
    fn ZSTD_DCtx_setParameter(it: *mut c_void, key: u32, value: i32) -> usize;
    fn ZSTD_DCtx_loadDictionary_advanced(
        it: *mut c_void,
        start: *const u8,
        len: usize,
        by: u32,
        kind: u32,
    ) -> usize;
    fn ZSTD_decompressDCtx(
        it: *mut c_void,
        out: *mut u8,
        room: usize,
        src: *const u8,
        len: usize,
    ) -> usize;
    fn ZSTD_decompressStream(it: *mut c_void, out: &mut Buffer, src: &mut Buffer) -> usize;
    safe fn ZSTD_createCCtx() -> *mut c_void;
    fn ZSTD_freeCCtx(it: *mut c_void) -> usize;
    fn ZSTD_CCtx_setParameter(it: *mut c_void, key: u32, value: i32) -> usize;
    safe fn ZSTD_getErrorString(code: u32) -> *const c_char;
    safe fn ZSTD_compressBound(len: usize) -> usize;
    fn ZSTD_findDecompressedSize(src: *const u8, len: usize) -> u64;
    fn ZSTD_getFrameContentSize(src: *const u8, len: usize) -> u64;
    fn ZSTD_findFrameCompressedSize(src: *const u8, len: usize) -> usize;
    fn HUF_readStats(
        weights: &mut [u8; 256],
        room: usize,
        ranks: &mut [u32; 16],
        count: &mut u32,
        log: &mut u32,
        src: *const u8,
        len: usize,
    ) -> usize;
    fn FSE_readNCount(
        counts: &mut [i16; 256],
        last: &mut u32,
        log: &mut u32,
        src: *const u8,
        len: usize,
    ) -> usize;
    fn ZSTD_XXH64(src: *const u8, len: usize, seed: u64) -> u64;
}

fn checked(value: usize) -> Result<usize, u8> {
    match value.wrapping_neg() {
        code @ 1..120 => Err(code as u8),
        _ => Ok(value),
    }
}

pub struct Decoder(*mut c_void);

impl Decoder {
    /// Fails if `dictionary` is not valid.
    pub fn new(dictionary: &[u8], is_raw: bool) -> Result<Self, u8> {
        let this = Self(ZSTD_createDCtx());
        let (start, len) = (dictionary.as_ptr(), dictionary.len());
        // SAFETY: a slice, which it copies.
        checked(unsafe {
            ZSTD_DCtx_loadDictionary_advanced(this.0, start, len, 0, is_raw.into())
        })?;
        Ok(this)
    }

    pub fn set_parameter(&mut self, key: u32, value: i32) -> Result<(), u8> {
        // SAFETY: a context.
        checked(unsafe { ZSTD_DCtx_setParameter(self.0, key, value) }).map(drop)
    }

    pub fn reset_session(&mut self) {
        // SAFETY: a context.
        unsafe { ZSTD_DCtx_reset(self.0, 1) };
    }

    pub fn decompress(&mut self, src: &[u8], room: usize) -> Result<Vec<u8>, u8> {
        let mut out = Vec::with_capacity(room + 1);
        // SAFETY: there is room, and it tells how much it wrote.
        unsafe {
            let len = ZSTD_decompressDCtx(self.0, out.as_mut_ptr(), room, src.as_ptr(), src.len());
            out.set_len(checked(len)?);
        }
        assume_written(&out);
        Ok(out)
    }

    /// Appends up to `room` bytes. Returns how much it consumed, and whether a frame is over.
    pub fn step(
        &mut self,
        src: &[u8],
        out: &mut Vec<u8>,
        room: usize,
    ) -> Result<(usize, bool), u8> {
        out.reserve(room + 1);
        let buffer = |start, len| Buffer {
            start,
            len,
            position: 0,
        };
        let mut to = buffer(
            out.spare_capacity_mut().as_mut_ptr().cast_const().cast(),
            room,
        );
        let mut from = buffer(src.as_ptr(), src.len());
        // SAFETY: the same.
        let hint = unsafe {
            let hint = checked(ZSTD_decompressStream(self.0, &mut to, &mut from))?;
            out.set_len(out.len() + to.position);
            hint
        };
        assume_written(&out[out.len() - to.position..]);
        Ok((from.position, hint == 0))
    }
}

impl Drop for Decoder {
    fn drop(&mut self) {
        // SAFETY: a context.
        unsafe { ZSTD_freeDCtx(self.0) };
    }
}

/// Does not copy `dictionary`.
pub fn decompress_with(dictionary: &[u8], src: &[u8], room: usize) -> Result<Vec<u8>, u8> {
    let mut decoder = Decoder(ZSTD_createDCtx());
    // SAFETY: a slice that outlives the context.
    checked(unsafe {
        ZSTD_DCtx_loadDictionary_advanced(decoder.0, dictionary.as_ptr(), dictionary.len(), 1, 0)
    })?;
    decoder.decompress(src, room)
}

pub struct Encoder(*mut c_void);

impl Default for Encoder {
    fn default() -> Self {
        Self(ZSTD_createCCtx())
    }
}

impl Encoder {
    pub fn set_parameter(&mut self, key: u32, value: i32) -> Result<(), u8> {
        // SAFETY: a context.
        checked(unsafe { ZSTD_CCtx_setParameter(self.0, key, value) }).map(drop)
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        // SAFETY: a context.
        unsafe { ZSTD_freeCCtx(self.0) };
    }
}

pub fn message(code: u8) -> &'static CStr {
    // SAFETY: a literal.
    unsafe { CStr::from_ptr(ZSTD_getErrorString(code.into())) }
}

pub fn compress_bound(len: usize) -> Option<usize> {
    checked(ZSTD_compressBound(len)).ok()
}

pub fn decompressed_size(src: &[u8]) -> u64 {
    // SAFETY: a slice.
    unsafe { ZSTD_findDecompressedSize(src.as_ptr(), src.len()) }
}

pub fn frame_content_size(src: &[u8]) -> u64 {
    // SAFETY: a slice.
    unsafe { ZSTD_getFrameContentSize(src.as_ptr(), src.len()) }
}

pub fn frame_len(src: &[u8]) -> Result<usize, u8> {
    // SAFETY: a slice.
    checked(unsafe { ZSTD_findFrameCompressedSize(src.as_ptr(), src.len()) })
}

/// With the length of the longest code, and that of the description.
pub fn huffman_weights(src: &[u8]) -> Result<(Vec<u8>, u32, usize), u8> {
    let (mut weights, mut count, mut log) = ([0; 256], 0, 0);
    // SAFETY: the lengths are those of the buffers.
    let len = unsafe {
        HUF_readStats(
            &mut weights,
            256,
            &mut [0; 16],
            &mut count,
            &mut log,
            src.as_ptr(),
            src.len(),
        )
    };
    Ok((weights[..count as usize].to_vec(), log, checked(len)?))
}

/// With the log of their sum, and the length of the description.
pub fn normalized_counts(src: &[u8], last_allowed: u8) -> Result<(Vec<i16>, u32, usize), u8> {
    let (mut counts, mut last, mut log) = ([0; 256], last_allowed.into(), 0);
    // SAFETY: the same.
    let len = checked(unsafe {
        FSE_readNCount(&mut counts, &mut last, &mut log, src.as_ptr(), src.len())
    })?;
    Ok((counts[..=last as usize].to_vec(), log, len))
}

pub fn hash(src: &[u8]) -> u64 {
    assert_written(src);
    // SAFETY: a slice.
    unsafe { ZSTD_XXH64(src.as_ptr(), src.len(), 0) }
}
