//! The codecs of `node:zlib` without the engine, for `static_tier/natives/StaticCompression.cpp`.

use core::cell::Cell;
use core::ffi::{c_char, c_int, c_void};

use bun_core::vec::BorrowedBuf;

use super::node_zlib_binding::{CompressionContext, Error, NodeMode, Unseen, crc32};
use super::{native_brotli_impl as brotli, native_zlib_impl as zlib, native_zstd_impl as zstd};

enum Codec {
    Zlib(zlib::Context),
    Brotli(brotli::Context),
    Zstd(zstd::Context),
}
macro_rules! with_context {
    ($codec:expr, $it:ident => $body:expr) => {
        match $codec {
            Codec::Zlib($it) => $body,
            Codec::Brotli($it) => $body,
            Codec::Zstd($it) => $body,
        }
    };
}

/// Memory that the caller lends for one call. An output overlaps no input.
#[repr(C)]
pub(super) struct Lent<T>(*mut T, usize);
impl<T> Lent<T> {
    pub(super) fn get(&self) -> &[T] {
        match self.1 {
            0 => &[],
            // SAFETY: the type's contract.
            len => unsafe { core::slice::from_raw_parts(self.0, len) },
        }
    }
    pub(super) fn get_mut(&mut self) -> &mut [T] {
        match self.1 {
            0 => &mut [],
            // SAFETY: the type's contract.
            len => unsafe { core::slice::from_raw_parts_mut(self.0, len) },
        }
    }
}

/// What is left of the output and of the input, unless there is a `code`.
#[repr(C)]
#[derive(Default)]
struct Outcome {
    left: [usize; 2],
    code: *const c_char,
    message: *const u8,
    message_len: usize,
    errno: c_int,
}
fn outcome(result: Result<[usize; 2], Error>) -> Outcome {
    match result {
        Ok(left) => Outcome {
            left,
            ..Outcome::default()
        },
        Err(error) => Outcome {
            left: [0; 2],
            code: error.code.as_ptr(),
            message: error.msg.as_ptr(),
            message_len: error.msg.len(),
            errno: error.err,
        },
    }
}

/// A parameter of brotli or zstd that is -1 is not set, nor is a negative size.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__create(
    mode: u8,
    parameters: &Lent<c_int>,
    size: f64,
    dictionary: &Lent<u8>,
) -> Option<Box<Codec>> {
    let mut given = (0..).zip(parameters.get()).filter(|it| *it.1 != -1);
    let codec = match (NodeMode::from_int(mode), parameters.get()) {
        (NodeMode::NONE, _) => return None,
        (mode @ (NodeMode::BROTLI_DECODE | NodeMode::BROTLI_ENCODE), _) => {
            let mut it = brotli::Context::new(mode);
            it.init(dictionary.get()).ok()?;
            given
                .all(|(key, value)| it.set_params(key, value.cast_unsigned()))
                .then_some(Codec::Brotli(it))?
        }
        (mode @ (NodeMode::ZSTD_COMPRESS | NodeMode::ZSTD_DECOMPRESS), _) => {
            let mut it = zstd::Context::new(mode);
            it.init((size >= 0.0).then_some(size as u64), dictionary.get())
                .ok()?;
            given
                .all(|(key, value)| it.set_params(key, value.cast_unsigned()))
                .then_some(Codec::Zstd(it))?
        }
        (mode, &[window_bits, level, memory_level, strategy]) => {
            let mut it = zlib::Context::new(mode);
            it.init(level, window_bits, memory_level, strategy, dictionary.get())
                .ok()?;
            Codec::Zlib(it)
        }
        _ => return None,
    };
    Some(Box::new(codec))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__destroy(_: Box<Codec>) {}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__step(
    codec: &mut Codec,
    flush: u32,
    input: &Lent<u8>,
    out: &mut Lent<u8>,
) -> Outcome {
    fn step<C: CompressionContext>(
        it: &mut C,
        flush: u32,
        input: &[u8],
        out: &mut [u8],
    ) -> Result<[usize; 2], Error> {
        if !C::flush_value_is_valid(flush) {
            return Err(Error::init(
                c"Invalid flush value",
                -2,
                c"ERR_INVALID_ARG_VALUE",
            ));
        }
        it.set_flush(flush.cast_signed());
        it.do_work(input, BorrowedBuf::from(out).unfilled());
        it.write_result()
    }
    outcome(with_context!(codec, it => step(it, flush, input.get(), out.get_mut())))
}

/// Owns the bytes that a `Taker` gets.
struct Output(Vec<u8>);
type Taker = extern "C" fn(*mut c_void, *mut u8, usize, usize, Box<Output>);

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__freeOutput(output: Option<Box<Output>>) {
    drop(output.map(|it| it.0));
}

/// Calls `take` with the output and what is left of the input, unless the work has to be done in steps.
/// Before that, `frees_state` gives up the memory of the codec.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__whole(
    codec: &mut Codec,
    input: &Lent<u8>,
    max: usize,
    frees_state: bool,
    to: *mut c_void,
    take: Taker,
) {
    let (input, mut out) = (input.get(), Vec::new());
    let is_zstd = matches!(codec, Codec::Zstd(_));
    let result = with_context!(codec, it => {
        let may_fit = it.is_encoder() || it.announced_len(input) <= max;
        if is_zstd && !may_fit {
            return;
        }
        // Bytes behind a gzip stream pass for its length, so a short try is still worth it.
        let max = if may_fit { max } else { max / 16 };
        it.can_do_all_work(input.len()).then(|| it.do_all_work(input, &mut out, max))
    });
    if let Some(Some(Ok(left))) = result {
        if frees_state {
            with_context!(codec, it => it.free_state());
        }
        take(to, out.as_mut_ptr(), out.len(), left, Box::new(Output(out)));
    }
}

/// The most input that is not worth a thread, or -1.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__quickLength(codec: &Codec) -> c_int {
    with_context!(codec, it => it.quick_input_len()).map_or(-1, |len| len as c_int)
}

/// What all the frames of zstd claim to hold. Infinite if one does not say.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__lengthOfZstd(input: &Lent<u8>) -> f64 {
    bun_zstd::declared_len(input.get()).map_or(f64::INFINITY, |len| len as f64)
}

/// What the end of a gzip stream claims, if the codec would take all of it at once. Otherwise 0.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__lengthOfGzip(codec: &Codec, input: &Lent<u8>) -> usize {
    match codec {
        Codec::Zlib(it) if it.can_do_all_work(input.1) => it.announced_len(input.get()),
        _ => 0,
    }
}

/// Whether the input is a single gzip stream, which has filled `out`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__gunzipExactly(input: &Lent<u8>, out: &mut Lent<u8>) -> bool {
    use bun_zlib::inflate::{Container, Inflater, Status};
    let (mut input, mut out) = (input.get(), BorrowedBuf::from(out.get_mut()));
    let mut inflater = Box::new(Inflater::new(Container::Gzip));
    let status = inflater.inflate(&mut input, out.unfilled());
    status == Ok(Status::StreamEnd) && input.is_empty() && out.len() == out.capacity()
}

/// What `library: "libdeflate"` selects.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__oneShot(
    is_gzip: bool,
    input: &Lent<u8>,
    level: c_int,
    to: *mut c_void,
    take: Taker,
) {
    use bun_zlib::deflate::Container::{Gzip, Raw};
    use bun_zlib::one_shot::{Level, compress_to_vec};
    if let Some(level) = Level::new(level)
        && let Ok(mut out) = compress_to_vec(input.get(), if is_gzip { Gzip } else { Raw }, level)
    {
        take(to, out.as_mut_ptr(), out.len(), 0, Box::new(Output(out)));
    }
}

/// For `static_tier/cold.h`. The size of a zstd frame, or 0 if that does not fit.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__compress(input: &Lent<u8>, out: &mut Lent<u8>) -> usize {
    let mut out = bun_zstd::Output::slice(out.get_mut());
    bun_zstd::compress(input.get(), &mut out, 1).map_or(0, |()| out.written())
}

std::thread_local! {
    static SPARE_TABLES: Cell<bun_zstd::SpareTables> = Cell::default();
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__expand(input: &Lent<u8>, out: &mut Lent<u8>) -> bool {
    let (mut spare, mut out) = (SPARE_TABLES.take(), bun_zstd::Output::slice(out.get_mut()));
    let result = bun_zstd::decompress_with(&mut spare, input.get(), &mut out, None);
    SPARE_TABLES.set(spare);
    result.is_ok() && out.room() == 0
}

/// What this thread keeps for its next stream.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__freeSpare() {
    SPARE_TABLES.take();
    bun_zlib::inflate::free_spare_memory();
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__reset(codec: &mut Codec) -> Outcome {
    let unseen = Unseen {
        output: false,
        error: false,
    };
    outcome(with_context!(codec, it => it.reset(unseen)).map(|()| [0; 2]))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__change(
    codec: &mut Codec,
    level: c_int,
    strategy: c_int,
) -> Outcome {
    match codec {
        Codec::Zlib(it) => outcome(it.set_params(level, strategy).map(|()| [0; 2])),
        _ => Outcome::default(),
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticCodec__crc32(data: &Lent<u8>, value: u32) -> u32 {
    crc32(data.get(), value)
}
