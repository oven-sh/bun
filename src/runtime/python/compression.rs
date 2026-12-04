//! What modules/Compression.cpp calls. The results are zlib's, or a negated `ZSTD_ErrorCode` or `lzma_ret`.

use core::ffi::c_int;
use core::slice;

use bun_core::vec::BorrowedBuf;
use bun_lzma::{Compressor, Decompressor, Filter};
use bun_zlib::{Deflater, Inflater, deflate, inflate};
use bun_zstd::{Decoder, DigestedDictionary, Encoder, EndDirective, Output};

const OK: c_int = 0;
const END: c_int = 1;
const NEEDS_DICTIONARY: c_int = 2;

pub(crate) enum Codec {
    Deflate(Box<Deflater>),
    Inflate(Box<Inflater>),
    Encode(Box<Encoder>),
    Decode(Box<Decoder>),
    Digested(DigestedDictionary),
    Bzip(Box<bun_bzip2::Encoder>),
    Bunzip(Box<bun_bzip2::Decoder>),
    Lzma(Box<Compressor>),
    Unlzma(Box<Decompressor>),
}

#[repr(C)]
pub(crate) struct Io {
    input: *const u8,
    input_len: usize,
    output: *mut u8,
    output_len: usize,
    message: *const u8,
    message_len: usize,
}

impl Io {
    fn zlib(&mut self, result: bun_zlib::Result<c_int>) -> c_int {
        result.unwrap_or_else(|error| match error {
            bun_zlib::Error::Damaged(damage) => self.fail(-3, damage.message().as_bytes()),
            bun_zlib::Error::WrongDictionary => -3,
            bun_zlib::Error::Alloc(_) => -4,
            bun_zlib::Error::InputAfterFinish => -5,
            _ => -2,
        })
    }

    fn zstd(&mut self, result: Result<c_int, bun_zstd::Error>) -> c_int {
        result.unwrap_or_else(|error| self.fail(-(error as c_int), error.message().to_bytes()))
    }

    fn fail(&mut self, code: c_int, message: &'static [u8]) -> c_int {
        (self.message, self.message_len) = (message.as_ptr(), message.len());
        code
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__newDeflater(
    level: c_int,
    window_bits: c_int,
    memory_level: c_int,
    strategy: c_int,
) -> Option<Box<Codec>> {
    let (container, window_bits) = match window_bits {
        ..0 => (deflate::Container::Raw, window_bits.checked_neg()?),
        0..16 => (deflate::Container::Zlib, window_bits),
        _ => (deflate::Container::Gzip, window_bits - 16),
    };
    let options = deflate::Options {
        level: level.try_into().ok()?,
        strategy: strategy.try_into().ok()?,
        window_bits: window_bits.try_into().ok()?,
        memory_level: memory_level.try_into().ok()?,
    };
    let deflater = Deflater::new(container, options).ok()?;
    Some(Box::new(Codec::Deflate(deflater)))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__newInflater(window_bits: c_int) -> Option<Box<Codec>> {
    let inflater = Inflater::from_zlib_window_bits(window_bits).ok()?;
    Some(Box::new(Codec::Inflate(Box::new(inflater))))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__newZstd(compresses: bool) -> Box<Codec> {
    Box::new(match compresses {
        true => Codec::Encode(Box::new(Encoder::new(bun_zstd::DEFAULT_LEVEL))),
        false => Codec::Decode(Box::new(Decoder::new())),
    })
}

/// Level 0 decompresses.
#[unsafe(no_mangle)]
extern "C" fn Bun__Python__newBzip2(level: u8) -> Box<Codec> {
    Box::new(match level {
        0 => Codec::Bunzip(Box::default()),
        _ => Codec::Bzip(Box::new(bun_bzip2::Encoder::new(level))),
    })
}

fn lzma(result: bun_lzma::Result<c_int>) -> c_int {
    result.unwrap_or_else(|error| -(error as c_int))
}

/// `option` is the check, or the memory limit.
#[unsafe(no_mangle)]
extern "C" fn Bun__Python__newLzma(
    codec: &mut Option<Box<Codec>>,
    compresses: bool,
    format: c_int,
    option: u64,
    filters: &[Filter; 4],
    count: usize,
) -> c_int {
    let (compress, decompress) = (
        |it| Codec::Lzma(Box::new(it)),
        |it| Codec::Unlzma(Box::new(it)),
    );
    let result = match (compresses, format) {
        (true, 1) => Compressor::xz(&filters[..count], option as u32).map(compress),
        (true, 2) => Compressor::alone(&filters[0]).map(compress),
        (true, _) => Compressor::raw(&filters[..count]).map(compress),
        (false, 0) => Ok(decompress(Decompressor::any(option))),
        (false, 1) => Ok(decompress(Decompressor::xz(option))),
        (false, 2) => Ok(decompress(Decompressor::alone(option))),
        (false, _) => Decompressor::raw(&filters[..count]).map(decompress),
    };
    lzma(result.map(|it| *codec = Some(Box::new(it))).map(|()| OK))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__lzmaCheck(codec: &Codec) -> u32 {
    match codec {
        Codec::Unlzma(decompressor) => decompressor.check().unwrap_or(16),
        _ => 16,
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__applyLzmaPreset(filter: &mut Filter, preset: u32) -> bool {
    Filter::preset(filter.id, preset)
        .map(|it| *filter = it)
        .is_some()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__encodeFilter(filter: &Filter, out: &mut [u8; 5]) -> c_int {
    let properties = filter
        .properties()
        .inspect(|it| out[..it.len()].copy_from_slice(it));
    lzma(properties.map(|it| it.len() as c_int))
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__decodeFilter(filter: &mut Filter, io: &Io) -> c_int {
    // SAFETY: the caller passes a live, non-null buffer.
    let properties = unsafe { slice::from_raw_parts(io.input, io.input_len) };
    lzma(
        Filter::from_properties(filter.id, properties)
            .map(|it| *filter = it)
            .map(|()| OK),
    )
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__copyCodec(codec: &Codec) -> Option<Box<Codec>> {
    Some(Box::new(match codec {
        Codec::Deflate(deflater) => Codec::Deflate(deflater.duplicate().ok()?),
        Codec::Inflate(inflater) => Codec::Inflate(Box::new(inflater.duplicate().ok()?)),
        _ => return None,
    }))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__freeCodec(_: Option<Box<Codec>>) {}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__digestDictionary(io: &Io, level: c_int) -> Option<Box<Codec>> {
    // SAFETY: the caller passes a live, non-null buffer.
    let bytes = unsafe { slice::from_raw_parts(io.input, io.input_len) };
    Some(Box::new(Codec::Digested(
        DigestedDictionary::new(bytes, level).ok()?,
    )))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__useDictionary(codec: &mut Codec, digested: &Codec) {
    if let (Codec::Encode(encoder), Codec::Digested(digested)) = (codec, digested) {
        _ = encoder.use_dictionary(digested);
    }
}

/// Without `content`, it is chosen from the samples.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__buildDictionary(
    io: &mut Io,
    lens: *const usize,
    count: usize,
    content: Option<&Io>,
    level: c_int,
) -> c_int {
    // SAFETY: the caller passes live, non-null buffers.
    let (samples, lens, content) = unsafe {
        (
            slice::from_raw_parts(io.input, io.input_len),
            slice::from_raw_parts(lens, count),
            content.map(|it| slice::from_raw_parts(it.input, it.input_len)),
        )
    };
    let result = match content {
        Some(content) => {
            bun_zstd::finalize_dictionary(content, samples, lens, io.output_len, level)
        }
        None => bun_zstd::train_dictionary(samples, lens, io.output_len),
    };
    if let Ok(dictionary) = &result {
        io.output_len = io.output_len.min(dictionary.len());
        // SAFETY: both have that length.
        unsafe {
            io.output
                .copy_from_nonoverlapping(dictionary.as_ptr(), io.output_len)
        };
    }
    io.zstd(result.map(|_| OK))
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__setDictionary(
    codec: &mut Codec,
    io: &mut Io,
    is_prefix: bool,
) -> c_int {
    // SAFETY: the caller passes a live, non-null buffer.
    let bytes = unsafe { slice::from_raw_parts(io.input, io.input_len) };
    match codec {
        Codec::Deflate(deflater) => io.zlib(deflater.set_dictionary(bytes).map(|()| OK)),
        Codec::Inflate(inflater) => io.zlib(inflater.set_dictionary(bytes).map(|()| OK)),
        Codec::Encode(encoder) if is_prefix => io.zstd(encoder.load_prefix(bytes).map(|()| OK)),
        Codec::Decode(decoder) if is_prefix => {
            io.zstd(decoder.load_raw_dictionary(bytes).map(|()| OK))
        }
        Codec::Encode(encoder) => io.zstd(encoder.load_dictionary(bytes).map(|()| OK)),
        Codec::Decode(decoder) => io.zstd(decoder.load_dictionary(bytes).map(|()| OK)),
        _ => OK,
    }
}

/// Key 0 stands for the pledged size.
#[unsafe(no_mangle)]
extern "C" fn Bun__Python__setParameter(
    codec: &mut Codec,
    io: &mut Io,
    key: u32,
    value: i64,
) -> c_int {
    let result = match codec {
        Codec::Encode(encoder) if key == 0 => {
            encoder.set_pledged_len((value != -1).then_some(value as u64))
        }
        Codec::Encode(encoder) => encoder.set_parameter(key, value as i32),
        Codec::Decode(decoder) => decoder.set_parameter(key, value as i32),
        _ => Ok(()),
    };
    io.zstd(result.map(|()| OK))
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__stepCodec(codec: &mut Codec, io: &mut Io, flush: c_int) -> c_int {
    // SAFETY: the caller passes two live, non-null, initialized buffers that do not overlap.
    let (mut input, mut output) = unsafe {
        (
            slice::from_raw_parts(io.input, io.input_len),
            slice::from_raw_parts_mut(io.output, io.output_len),
        )
    };
    let (result, written);
    match codec {
        Codec::Deflate(deflater) => {
            use deflate::Flush::*;
            let Some(&flush) = [None, Partial, Sync, Full, Finish, Block].get(flush as usize)
            else {
                return -2;
            };
            let mut out = BorrowedBuf::from(output);
            let status = deflater.deflate(&mut input, out.unfilled(), flush);
            result = io.zlib(status.map(|status| (status == deflate::Status::StreamEnd).into()));
            written = out.len();
        }
        Codec::Inflate(inflater) => {
            let mut out = BorrowedBuf::from(output);
            let status = inflater.inflate(&mut input, out.unfilled());
            result = io.zlib(status.map(|status| match status {
                inflate::Status::StreamEnd => END,
                inflate::Status::NeedsDictionary => NEEDS_DICTIONARY,
                _ => OK,
            }));
            written = out.len();
        }
        Codec::Encode(encoder) => {
            let mut out = Output::slice(output);
            let directive = match flush {
                0 => EndDirective::Continue,
                1 => EndDirective::Flush,
                _ => EndDirective::End,
            };
            let (consumed, status) = encoder.step(input, &mut out, directive);
            if status.is_err() {
                encoder.reset_session();
            }
            result = io.zstd(status.map(|status| (status == bun_zstd::Status::Complete).into()));
            (input, written) = (&input[consumed..], out.written());
        }
        Codec::Decode(decoder) => {
            let mut out = Output::slice(output);
            let (consumed, status) = decoder.step(input, &mut out);
            if status.is_err() {
                decoder.reset_session();
            }
            result = io.zstd(status.map(|status| (status == bun_zstd::Status::Complete).into()));
            (input, written) = (&input[consumed..], out.written());
        }
        Codec::Digested(_) => return -2,
        Codec::Bzip(encoder) => {
            result = encoder.step(&mut input, &mut output, flush != 0).into();
            written = io.output_len - output.len();
        }
        Codec::Bunzip(decoder) => {
            result = decoder
                .step(&mut input, &mut output)
                .map_or(-3, c_int::from);
            written = io.output_len - output.len();
        }
        Codec::Lzma(compressor) => {
            result = lzma(
                compressor
                    .step(&mut input, &mut output, flush != 0)
                    .map(c_int::from),
            );
            written = io.output_len - output.len();
        }
        Codec::Unlzma(decompressor) => {
            result = lzma(decompressor.step(&mut input, &mut output).map(c_int::from));
            written = io.output_len - output.len();
        }
    }
    (io.input, io.input_len) = (input.as_ptr(), input.len());
    (io.output, io.output_len) = (io.output.wrapping_add(written), io.output_len - written);
    result
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__zstdFrameSize(bytes: *const u8, len: usize) -> isize {
    // SAFETY: the caller passes a live, non-null buffer.
    let frames = bun_zstd::split_first_frame(unsafe { slice::from_raw_parts(bytes, len) });
    frames.map_or(-1, |(first, _)| first.len() as isize)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__checksum(
    is_crc: bool,
    start: u32,
    bytes: *const u8,
    len: usize,
) -> u32 {
    // SAFETY: the caller passes a live, non-null buffer.
    let bytes = unsafe { slice::from_raw_parts(bytes, len) };
    match is_crc {
        true => bun_highway::checksums::crc32(start, bytes),
        false => bun_highway::checksums::adler32(start, bytes),
    }
}
