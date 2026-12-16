//! google/brotli

use crate::assume_written;
use bun_brotli::DecodeStatus;
use std::ffi::{CStr, c_char, c_void};
use std::marker::PhantomData;
use std::ptr::null_mut;

#[repr(C)]
struct Dictionary {
    size_bits_by_length: [u8; 32],
    offsets_by_length: [u32; 32],
    size: usize,
    data: *const u8,
}

type Opaque = *mut c_void;

unsafe extern "C" {
    safe static _kBrotliContextLookupTable: [[[u8; 256]; 2]; 4];
    safe fn BrotliGetDictionary() -> &'static Dictionary;
    safe fn BrotliGetTransforms() -> Opaque;
    fn BrotliTransformDictionaryWord(
        out: *mut u8,
        word: *const u8,
        len: i32,
        all: Opaque,
        index: i32,
    ) -> i32;
    fn BrotliDecoderCreateInstance(alloc: Opaque, free: Opaque, opaque: Opaque) -> Opaque;
    fn BrotliDecoderDestroyInstance(state: Opaque);
    fn BrotliDecoderSetParameter(state: Opaque, key: u32, value: u32) -> i32;
    fn BrotliDecoderAttachDictionary(state: Opaque, kind: u32, len: usize, bytes: *const u8)
    -> i32;
    fn BrotliDecoderGetErrorCode(state: Opaque) -> i32;
    safe fn BrotliDecoderErrorString(code: i32) -> *const c_char;
    fn BrotliDecoderHasMoreOutput(state: Opaque) -> i32;
    fn BrotliDecoderDecompressStream(
        state: Opaque,
        input_len: &mut usize,
        input: &mut *const u8,
        room: &mut usize,
        output: &mut *mut u8,
        total: *mut usize,
    ) -> i32;
    fn BrotliEncoderCompress(
        quality: i32,
        window_bits: i32,
        mode: i32,
        input_len: usize,
        input: *const u8,
        output_len: &mut usize,
        output: *mut u8,
    ) -> i32;
}

pub const TRANSFORMS: usize = 121;

pub fn context(mode: usize, last: u8, second_last: u8) -> usize {
    let [of_last, of_second_last] = &_kBrotliContextLookupTable[mode];
    usize::from(of_last[usize::from(last)] | of_second_last[usize::from(second_last)])
}

pub fn all_words() -> &'static [u8] {
    let words = BrotliGetDictionary();
    // SAFETY: a static array.
    unsafe { std::slice::from_raw_parts(words.data, words.size) }
}

/// Zero if there are no words of that length.
pub fn index_bits(length: usize) -> usize {
    (BrotliGetDictionary().size_bits_by_length.get(length)).map_or(0, |&it| it.into())
}

pub fn append_word(length: usize, address: usize, out: &mut Vec<u8>) {
    let bits = index_bits(length);
    let (index, transform) = (address % (1 << bits), address >> bits);
    assert!(bits != 0 && transform < TRANSFORMS);
    let start = BrotliGetDictionary().offsets_by_length[length] as usize + length * index;
    let (word, mut room) = (&all_words()[start..][..length], [0; 64]);
    // SAFETY: the result is shorter.
    let len = unsafe {
        let all = BrotliGetTransforms();
        BrotliTransformDictionaryWord(
            room.as_mut_ptr(),
            word.as_ptr(),
            length as i32,
            all,
            transform as i32,
        )
    };
    out.extend_from_slice(&room[..len as usize]);
}

pub fn compress(quality: usize, window_bits: usize, mode: usize, input: &[u8]) -> Vec<u8> {
    let mut out = vec![0; input.len() + input.len() / 8 + 1024];
    let mut len = out.len();
    let [quality, window_bits, mode] = [quality, window_bits, mode].map(|it| it as i32);
    // SAFETY: two slices.
    let is_done = unsafe {
        BrotliEncoderCompress(
            quality,
            window_bits,
            mode,
            input.len(),
            input.as_ptr(),
            &mut len,
            out.as_mut_ptr(),
        )
    };
    assert!(is_done != 0);
    out.truncate(len);
    assume_written(&out);
    out
}

pub fn error_name(code: i32) -> &'static [u8] {
    // SAFETY: a string literal.
    unsafe { CStr::from_ptr(BrotliDecoderErrorString(code)) }.to_bytes()
}

pub struct Decoder<'a>(Opaque, PhantomData<&'a [u8]>);

impl<'a> Decoder<'a> {
    pub fn new(dictionary: &'a [u8], parameters: [u32; 2]) -> Self {
        // SAFETY: the dictionary outlives the state.
        unsafe {
            let state = BrotliDecoderCreateInstance(null_mut(), null_mut(), null_mut());
            assert!(
                BrotliDecoderAttachDictionary(state, 0, dictionary.len(), dictionary.as_ptr()) != 0
            );
            for (key, value) in (0..).zip(parameters) {
                assert!(BrotliDecoderSetParameter(state, key, value) != 0);
            }
            Self(state, PhantomData)
        }
    }

    pub fn has_more_output(&self) -> bool {
        // SAFETY: a live state.
        unsafe { BrotliDecoderHasMoreOutput(self.0) != 0 }
    }

    /// Appends up to `room` bytes.
    pub fn step(
        &mut self,
        input: &mut &[u8],
        out: &mut Vec<u8>,
        room: usize,
    ) -> Result<DecodeStatus, i32> {
        out.reserve(room);
        let (mut left, mut next) = (input.len(), input.as_ptr());
        let (mut room_left, mut end) = (room, out.as_mut_ptr_range().end);
        // SAFETY: a slice, and spare capacity that it fills.
        unsafe {
            let result = BrotliDecoderDecompressStream(
                self.0,
                &mut left,
                &mut next,
                &mut room_left,
                &mut end,
                null_mut(),
            );
            let before = out.len();
            out.set_len(before + room - room_left);
            assume_written(&out[before..]);
            *input = &input[input.len() - left..];
            match result {
                1 => Ok(DecodeStatus::Finished),
                2 => Ok(DecodeStatus::NeedsInput),
                3 => Ok(DecodeStatus::NeedsOutput),
                _ => Err(BrotliDecoderGetErrorCode(self.0)),
            }
        }
    }

    /// Only needs output if `out` got `max` long.
    pub fn drain(
        &mut self,
        input: &mut &[u8],
        out: &mut Vec<u8>,
        max: usize,
    ) -> Result<DecodeStatus, i32> {
        loop {
            let status = self.step(input, out, (max - out.len()).min(out.len() + 4096))?;
            if status != DecodeStatus::NeedsOutput && !self.has_more_output() {
                return Ok(status);
            }
            if out.len() == max {
                return Ok(DecodeStatus::NeedsOutput);
            }
        }
    }
}

impl Drop for Decoder<'_> {
    fn drop(&mut self) {
        // SAFETY: a live state.
        unsafe { BrotliDecoderDestroyInstance(self.0) };
    }
}
