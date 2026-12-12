//! The codecs of TLS certificate compression (RFC 8879), for `us_ssl_ctx_add_cert_compression`.

use core::ffi::{c_int, c_void};

use bun_boringssl_sys::SSL_CTX;
use bun_removable_features::{Feature, is_removed};
use bun_uws_sys::socket_context::c::us_ssl_ctx_add_cert_compression;

const ZLIB: c_int = 1;
const BROTLI: c_int = 2;
const ZSTD: c_int = 3;

pub(crate) fn is_available(algorithm: c_int) -> bool {
    match algorithm {
        ZLIB | ZSTD => true,
        BROTLI => !is_removed(Feature::BrotliEncoder) && !is_removed(Feature::BrotliDecoder),
        _ => false,
    }
}

/// `tls.getCertificateCompressionAlgorithms()`
pub(crate) fn algorithms() -> impl Iterator<Item = &'static str> {
    [(ZLIB, "zlib"), (BROTLI, "brotli"), (ZSTD, "zstd")]
        .into_iter()
        .filter_map(|(algorithm, name)| is_available(algorithm).then_some(name))
}

/// `packed`: how many algorithms, then their ids, a byte each.
pub(crate) fn enable(ctx: &SSL_CTX, packed: u32) -> bool {
    let [length, algorithms @ ..] = packed.to_le_bytes();
    (algorithms.into_iter().take(length.into()).map(c_int::from))
        .filter(|&algorithm| is_available(algorithm))
        .all(|algorithm| us_ssl_ctx_add_cert_compression(ctx, algorithm) == 1)
}

fn compress(algorithm: c_int, mut input: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    match algorithm {
        ZLIB => {
            use bun_zlib::deflate::Container;
            use bun_zlib::one_shot::{Level, compress_to_vec};
            return compress_to_vec(input, Container::Zlib, Level::DEFAULT).ok();
        }
        BROTLI => {
            use bun_brotli::{EncodeStatus, Encoder, Operation, max_compressed_size};
            let bound = max_compressed_size(input.len());
            out.try_reserve_exact(bound).ok()?;
            // It runs in every handshake.
            let mut encoder = Encoder::with_quality(4);
            let status = bun_core::vec::append_with(&mut out, bound, |room| {
                encoder.compress(Operation::Finish, &mut input, room)
            });
            matches!(status, Ok(EncodeStatus::Done)).then_some(())?;
        }
        _ => bun_zstd::compress_append(&mut out, input, bun_zstd::DEFAULT_LEVEL).ok()?,
    }
    Some(out)
}

fn decompress(algorithm: c_int, mut input: &[u8], length: usize) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    // One byte of room tells a stream that is too long.
    out.try_reserve_exact(length + 1).ok()?;
    match algorithm {
        ZLIB => {
            use bun_zlib::inflate::{Container, Inflater, Status};
            let status =
                Inflater::new(Container::Zlib).inflate_to_vec(&mut input, &mut out, length + 1);
            matches!(status, Ok(Status::StreamEnd)).then_some(())?;
        }
        BROTLI => {
            bun_brotli::StreamingDecoder::default()
                .decompress(input, &mut out, length + 1, true)
                .ok()?;
        }
        _ => {
            let room = &mut out.spare_capacity_mut()[..length];
            bun_zstd::decompress_exact(room, input).then_some(())?;
            // SAFETY: `decompress_exact` initialized them.
            unsafe { out.set_len(length) };
        }
    }
    (out.len() == length).then_some(out)
}

/// Decompresses to `decompressed_length` bytes, or compresses if that is negative. Hands the result to `take` and returns what it returns, or 0.
///
/// # Safety
/// `input` is readable for `input_length` bytes, and `ctx` is what `take` expects.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__transcodeCertificate(
    algorithm: c_int,
    input: *const u8,
    input_length: usize,
    decompressed_length: isize,
    ctx: *mut c_void,
    take: unsafe extern "C" fn(ctx: *mut c_void, data: *const u8, length: usize) -> c_int,
) -> c_int {
    // SAFETY: fn contract.
    let input = unsafe { bun_core::ffi::slice(input, input_length) };
    let output = match usize::try_from(decompressed_length) {
        Ok(length) => decompress(algorithm, input, length),
        Err(_) => compress(algorithm, input),
    };
    // SAFETY: fn contract.
    output.map_or(0, |bytes| unsafe { take(ctx, bytes.as_ptr(), bytes.len()) })
}
