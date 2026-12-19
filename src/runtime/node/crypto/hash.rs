//! The handles of `Hash` and `Hmac`, `crypto.hash()` and `getHashes()`.

#![forbid(unsafe_code)]

use core::cell::Cell;
use core::sync::atomic::{AtomicUsize, Ordering};

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    ClearErrorOnReturn, DigestCtx, ERR_LIB_EVP, EVP_MD, EVP_R_NOT_XOF_OR_INVALID_LENGTH, HmacCtx,
    put_error,
};
use bun_core::{EncodedSlice, SensitiveBytes, strings};
use bun_crypto::digest;
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JsCell, WrapperGuard};

use super::byte_source::{CalledFrom, StringOrBufferSource};
use super::key_input::PreparedSecretKey;
use super::string_bytes::{encode, encoding_by_name};
use super::util::{
    Text, digest_by_name, get_named_or_undefined, get_string_option, take_crypto_error_or,
};
use crate::crypto::crypto_hasher::CryptoHasherZig;
use crate::crypto::evp;
use crate::node::Encoding;

#[cold]
fn hash_finalized<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = format_args!("Digest already called");
    heap.error_with_code(ErrorCode::CRYPTO_HASH_FINALIZED, message)
}

#[cold]
fn hash_update_failed<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = format_args!("Hash update failed");
    heap.error_with_code(ErrorCode::CRYPTO_HASH_UPDATE_FAILED, message)
}

/// `` encoding && `${encoding}` ``. An unknown encoding is `"buffer"`.
#[inline]
fn parse_digest_encoding<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Encoding> {
    if !value.to_boolean() {
        return Ok(Encoding::Buffer);
    }
    let encoding_name = value.to_string(cx)?;
    Ok(encoding_by_name(&cx.heap, encoding_name)?.unwrap_or(Encoding::Buffer))
}

enum HashBackend {
    Evp(&'static EVP_MD),
    /// Digests that BoringSSL does not have.
    RustCrypto(CryptoHasherZig),
}

#[derive(Clone, Copy)]
enum SupportedLength {
    Fixed(usize),
    /// Holds the default length.
    Xof(usize),
}

impl SupportedLength {
    fn from_hasher(hasher: &CryptoHasherZig) -> Self {
        if hasher.is_xof() {
            Self::Xof(hasher.digest_length.into())
        } else {
            Self::Fixed(hasher.digest_length.into())
        }
    }

    fn default_length(self) -> usize {
        match self {
            Self::Fixed(length) | Self::Xof(length) => length,
        }
    }

    fn allows(self, length: usize) -> bool {
        match self {
            Self::Fixed(fixed) => length == fixed,
            Self::Xof(_) => true,
        }
    }
}

impl HashBackend {
    #[inline]
    fn from_name(name: &[u8]) -> Option<Self> {
        (digest::by_name(name).map(Self::Evp))
            .or_else(|| CryptoHasherZig::init(name).map(Self::RustCrypto))
    }

    fn supported_length(&self) -> SupportedLength {
        match self {
            Self::Evp(md) => SupportedLength::Fixed(md.size()),
            Self::RustCrypto(hasher) => SupportedLength::from_hasher(hasher),
        }
    }
}

fn finish_rust_crypto(
    hasher: &mut CryptoHasherZig,
    length: usize,
) -> core::result::Result<SensitiveBytes, AllocError> {
    let mut digest = SensitiveBytes::try_zeroed(length)?;
    hasher.final_with_len(&mut digest, length);
    Ok(digest)
}

/// Zeroed on drop: the digest of a secret can be a key.
struct InlineDigest(evp::Digest);

impl Drop for InlineDigest {
    fn drop(&mut self) {
        bun_core::secure_zero(&mut self.0);
    }
}

/// The digest is kept, because a stream and `digest()` can both ask for it.
enum HashState {
    Evp(DigestCtx),
    RustCrypto(CryptoHasherZig),
    InlineDigest(InlineDigest),
    HeapDigest(SensitiveBytes),
}

pub(crate) struct Hash {
    state: JsCell<HashState>,
    estimated_size: AtomicUsize,
    output_length: u32,
    is_finalized: Cell<bool>,
}

impl Hash {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        const UNSUPPORTED_DIGEST: &str = "Digest method not supported";
        enum HashSource<'a> {
            CopyOf(WrapperGuard<'a, Hash>),
            Named(HashBackend),
        }
        let source = match algorithm.as_class_ref::<Self>() {
            Some(original) => HashSource::CopyOf(original),
            None => {
                let name = cx.validate_string(algorithm, &"algorithm")?;
                let backend = name.with_first_characters(&cx.heap, HashBackend::from_name)?;
                HashSource::Named(
                    backend.ok_or_else(|| cx.heap.error(format_args!("{UNSUPPORTED_DIGEST}")))?,
                )
            }
        };
        let supported_length = match &source {
            HashSource::Named(backend) => backend.supported_length(),
            HashSource::CopyOf(original) => match original.state.get() {
                _ if original.is_finalized.get() => return Err(hash_finalized(&cx.heap)),
                HashState::Evp(ctx) => SupportedLength::Fixed(ctx.md().size()),
                HashState::RustCrypto(hasher) => SupportedLength::from_hasher(hasher),
                // The stream has ended. Node returns a copy that cannot be used.
                HashState::InlineDigest(_) | HashState::HeapDigest(_) => {
                    return Err(hash_finalized(&cx.heap));
                }
            },
        };
        let output_length = get_named_or_undefined(cx, options.downcast(), "outputLength")?;
        let output_length = cx
            .validate_optional_uint32(output_length, &"options.outputLength")?
            .unwrap_or_else(|| supported_length.default_length() as u32);
        if !supported_length.allows(output_length as usize) {
            let _clear = ClearErrorOnReturn::new();
            // https://github.com/nodejs/node/blob/2a6f90813f4802def79f2df1bfe20e95df279abf/src/crypto/crypto_hash.cc#L346
            put_error(ERR_LIB_EVP, EVP_R_NOT_XOF_OR_INVALID_LENGTH);
            return Err(take_crypto_error_or(cx, UNSUPPORTED_DIGEST));
        }
        let (state, size) = match source {
            HashSource::Named(HashBackend::Evp(md)) => (
                HashState::Evp(DigestCtx::new(md)),
                DigestCtx::ESTIMATED_SIZE,
            ),
            HashSource::Named(HashBackend::RustCrypto(hasher)) => {
                (HashState::RustCrypto(hasher), 0)
            }
            // An `outputLength` getter may have finalized `original`.
            HashSource::CopyOf(original) => match original.state.get() {
                HashState::Evp(it) => (HashState::Evp(it.clone()), DigestCtx::ESTIMATED_SIZE),
                HashState::RustCrypto(it) => (HashState::RustCrypto(it.copy()), 0),
                HashState::InlineDigest(_) | HashState::HeapDigest(_) => {
                    return Err(cx.heap.error(format_args!("Digest copy error")));
                }
            },
        };
        Ok(Self {
            state: JsCell::new(state),
            estimated_size: AtomicUsize::new(size + output_length as usize),
            output_length,
            is_finalized: Cell::new(false),
        })
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size.load(Ordering::Relaxed)
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, bool> {
        let caller = CalledFrom::new(is_from_stream);
        if self.is_finalized.get() && caller == CalledFrom::PublicMethod {
            return Err(hash_finalized(&cx.heap));
        }
        let data = StringOrBufferSource::from_update_args(cx, data, encoding, caller)?;
        let heap = &cx.heap;
        let mut has_failed = false;
        data.for_each_chunk(heap, |chunk| {
            self.state.with_mut(|state| match state {
                HashState::Evp(ctx) => ctx.update(chunk.into()),
                HashState::RustCrypto(hasher) => hasher.update(chunk),
                // OpenSSL takes empty input after the end: https://github.com/openssl/openssl/blob/openssl-3.5.0/crypto/evp/digest.c#L387-L393
                _ => has_failed |= !chunk.is_empty(),
            });
        })?;
        if has_failed {
            return caller.fail_update(heap, hash_update_failed);
        }
        Ok(true)
    }

    pub(crate) fn digest<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, JsLocal<'a>> {
        let caller = CalledFrom::new(is_from_stream);
        if self.is_finalized.get() && caller == CalledFrom::PublicMethod {
            return Err(hash_finalized(&cx.heap));
        }
        let encoding = parse_digest_encoding(cx, encoding)?;
        let length = self.output_length as usize;
        self.state.with_mut(|state| {
            match state {
                HashState::Evp(_) => {
                    // Filled in place, so that no move leaves a copy on the stack.
                    let previous =
                        core::mem::replace(state, HashState::InlineDigest(InlineDigest([0; _])));
                    if let (HashState::Evp(ctx), HashState::InlineDigest(digest)) =
                        (previous, state)
                    {
                        digest.0[..length].copy_from_slice(&ctx.finish());
                    }
                }
                HashState::RustCrypto(hasher) if length != 0 => {
                    *state = HashState::HeapDigest(finish_rust_crypto(hasher, length)?);
                }
                HashState::RustCrypto(_)
                | HashState::InlineDigest(_)
                | HashState::HeapDigest(_) => {}
            }
            Ok::<_, AllocError>(())
        })?;
        self.estimated_size.store(length, Ordering::Relaxed);
        // Only `digest()` sets `kFinalized`: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/crypto/hash.js#L129-L160
        if caller == CalledFrom::PublicMethod {
            self.is_finalized.set(true);
        }
        let digest = match self.state.get() {
            HashState::InlineDigest(digest) => &digest.0[..length],
            HashState::HeapDigest(digest) => digest,
            HashState::RustCrypto(_) => &[],
            HashState::Evp(_) => unreachable!(),
        };
        encode(&cx.heap, digest, encoding)
    }
}

#[derive(Clone, Copy)]
enum OneShotInput<'h, 'a> {
    Bytes(&'h [u8]),
    String(Text<'a>),
}

/// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_hash.cc#L362-L501
fn one_shot_digest<'a>(
    heap: &JsHeap<'a>,
    algorithm: Text<'a>,
    input: OneShotInput<'_, 'a>,
    encoding: Text<'a>,
    output_length: Option<u32>,
    has_digest_options: bool,
) -> Result<'a, JsLocal<'a>> {
    let digest_error = |prefix: &str, suffix: &str| match algorithm.view(heap) {
        Ok(algorithm) => {
            let [prefix, suffix] = [prefix, suffix].map(|it| EncodedSlice::latin1(it.as_bytes()));
            heap.error_of_parts([prefix, algorithm.to_encoded_slice(), suffix])
        }
        Err(error) => error,
    };
    let backend = algorithm
        .with_first_characters(heap, HashBackend::from_name)?
        .ok_or_else(|| digest_error("Digest method ", " is not supported"))?;
    let encoding = encoding_by_name(heap, encoding)?.unwrap_or(Encoding::Buffer);
    let supported_length = backend.supported_length();
    let length = output_length.map_or_else(|| supported_length.default_length(), |it| it as usize);
    if !supported_length.allows(length) {
        let prefix = format!("Output length {length} is invalid for ");
        return Err(digest_error(&prefix, ", which does not support XOF"));
    }
    // Only cSHAKE has options, and BoringSSL lacks it.
    if has_digest_options {
        return Err(heap.error(format_args!("Digest options are not supported")));
    }
    if length == 0 {
        return encode(heap, &[], encoding);
    }
    let converted;
    let input = match input {
        OneShotInput::Bytes(bytes) => bytes,
        OneShotInput::String(text) => match text.resolved_latin1(heap)?.map(|it| it.characters()) {
            Some(ascii) if strings::is_all_ascii(ascii) => ascii,
            _ => {
                converted =
                    StringOrBufferSource::from_string(text, Encoding::Utf8).to_byte_source(heap)?;
                converted.as_slice()
            }
        },
    };
    match backend {
        HashBackend::Evp(md) => encode(heap, &md.digest(input.into()), encoding),
        HashBackend::RustCrypto(mut hasher) => {
            hasher.update(input);
            encode(heap, &finish_rust_crypto(&mut hasher, length)?, encoding)
        }
    }
}

pub(crate) fn one_shot_digest_bytes<'a>(
    heap: &JsHeap<'a>,
    algorithm: Text<'a>,
    input: &[u8],
    encoding: Text<'a>,
    output_length: Option<u32>,
    has_digest_options: bool,
) -> Result<'a, JsLocal<'a>> {
    let input = OneShotInput::Bytes(input);
    one_shot_digest(
        heap,
        algorithm,
        input,
        encoding,
        output_length,
        has_digest_options,
    )
}

pub(crate) fn one_shot_digest_string<'a>(
    heap: &JsHeap<'a>,
    algorithm: Text<'a>,
    input: Text<'a>,
    encoding: Text<'a>,
    output_length: Option<u32>,
    has_digest_options: bool,
) -> Result<'a, JsLocal<'a>> {
    let input = OneShotInput::String(input);
    one_shot_digest(
        heap,
        algorithm,
        input,
        encoding,
        output_length,
        has_digest_options,
    )
}

pub(crate) fn get_hashes() -> impl IntoIterator<Item = impl AsRef<[u8]>> {
    digest::NAMES
}

pub(crate) struct Hmac {
    ctx: JsCell<Option<HmacCtx>>,
    estimated_size: AtomicUsize,
}

impl Hmac {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
        key: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        let algorithm = cx.validate_string(algorithm, &"hmac")?;
        let encoding = get_string_option(cx, options, "encoding")?;
        let key = PreparedSecretKey::from_js(cx, key, encoding)?;
        let heap = &cx.heap;
        let ctx = key.with_racy_bytes(heap, |key| {
            Ok(HmacCtx::new(digest_by_name(heap, algorithm)?, key))
        })?;
        match ctx {
            Some(ctx) => Ok(Self {
                ctx: JsCell::new(Some(ctx)),
                estimated_size: AtomicUsize::new(HmacCtx::ESTIMATED_SIZE),
            }),
            None => Err(take_crypto_error_or(
                cx,
                "Failed to initialize HMAC context",
            )),
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size.load(Ordering::Relaxed)
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, bool> {
        let caller = CalledFrom::new(is_from_stream);
        if self.ctx.get().is_none() {
            return caller.fail_update(&cx.heap, hash_finalized);
        }
        let data = StringOrBufferSource::from_update_args(cx, data, encoding, caller)?;
        data.for_each_chunk(&cx.heap, |chunk| {
            (self.ctx).with_mut(|ctx| ctx.as_mut().map(|it| it.update(chunk.into())));
        })?;
        Ok(true)
    }

    pub(crate) fn digest<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        if self.ctx.get().is_none() {
            let is_buffer = match encoding.as_string() {
                Some(encoding_name) => encoding_name.view(&cx.heap)?.eq_ascii(b"buffer"),
                None => false,
            };
            if encoding.to_boolean() && !is_buffer {
                return Ok(cx.heap.empty_string().as_value());
            }
            return encode(&cx.heap, &[], Encoding::Buffer);
        }
        let encoding = parse_digest_encoding(cx, encoding)?;
        self.estimated_size.store(0, Ordering::Relaxed);
        match self.ctx.take() {
            Some(ctx) => encode(&cx.heap, &ctx.finish(), encoding),
            // The encoding's `toString()` called `digest()`.
            None => encode(&cx.heap, &[], encoding),
        }
    }
}
