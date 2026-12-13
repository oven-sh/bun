//! The handles of `Hash` and `Hmac`, and `crypto.hash()`.

#![forbid(unsafe_code)]

use core::cell::Cell;
use core::sync::atomic::{AtomicUsize, Ordering};

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    ClearErrorOnReturn, DigestCtx, ERR_LIB_EVP, EVP_MAX_MD_SIZE, EVP_MD,
    EVP_R_NOT_XOF_OR_INVALID_LENGTH, HmacCtx, put_error,
};
use bun_core::{EncodedSlice, SensitiveBytes};
use bun_crypto::digest;
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSArray, JSObject};

use super::arguments::{
    Text, create_name_list, digest_by_name, encode, encoding_by_name, error_with_code, is_keyword,
    string_option, take_crypto_error_or,
};
use super::byte_source::{ByteSource, CalledBy, feed_copies};
use super::cell::{Consumable, HeapBoundCell};
use super::key_input::PreparedSecretKey;
use crate::crypto::crypto_hasher::CryptoHasherZig;
use crate::node::Encoding;

#[cold]
fn already_digested<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = "Digest already called";
    error_with_code(heap, ErrorCode::CRYPTO_HASH_FINALIZED, message)
}

#[cold]
fn update_failed<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = "Hash update failed";
    error_with_code(heap, ErrorCode::CRYPTO_HASH_UPDATE_FAILED, message)
}

impl CalledBy {
    /// A stream is told `false`.
    #[cold]
    fn refuse_update<'a>(
        self,
        heap: &JsHeap<'a>,
        error: fn(&JsHeap<'a>) -> Error<'a>,
    ) -> Result<'a, bool> {
        match self {
            Self::Method => Err(error(heap)),
            Self::Stream => Ok(false),
        }
    }
}

/// `` encoding && `${encoding}` ``. What is not known is `"buffer"`.
#[inline]
fn parse_digest_encoding<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Encoding> {
    if !value.to_boolean() {
        return Ok(Encoding::Buffer);
    }
    let name = value.to_string(cx)?;
    Ok(encoding_by_name(&cx.heap, name)?.unwrap_or(Encoding::Buffer))
}

enum HashAlgorithm {
    Evp(&'static EVP_MD),
    /// What BoringSSL does not have.
    RustCrypto(CryptoHasherZig),
}

#[derive(Clone, Copy)]
enum OutputLength {
    Fixed(usize),
    /// With the default.
    Extendable(usize),
}

impl OutputLength {
    fn of(hasher: &CryptoHasherZig) -> Self {
        if hasher.is_xof() {
            Self::Extendable(hasher.digest_length.into())
        } else {
            Self::Fixed(hasher.digest_length.into())
        }
    }

    fn default_length(self) -> usize {
        match self {
            Self::Fixed(length) | Self::Extendable(length) => length,
        }
    }

    fn allows(self, length: usize) -> bool {
        match self {
            Self::Fixed(fixed) => length == fixed,
            Self::Extendable(_) => true,
        }
    }
}

impl HashAlgorithm {
    #[inline]
    fn by_name(name: &[u8]) -> Option<Self> {
        (digest::by_name(name).map(Self::Evp))
            .or_else(|| CryptoHasherZig::init(name).map(Self::RustCrypto))
    }

    fn output_length(&self) -> OutputLength {
        match self {
            Self::Evp(md) => OutputLength::Fixed(md.size()),
            Self::RustCrypto(hasher) => OutputLength::of(hasher),
        }
    }
}

fn finish_into_bytes(
    hasher: &mut CryptoHasherZig,
    length: usize,
) -> core::result::Result<SensitiveBytes, AllocError> {
    let mut digest = SensitiveBytes::try_zeroed(length)?;
    hasher.final_with_len(&mut digest, length);
    Ok(digest)
}

struct InlineDigest([u8; EVP_MAX_MD_SIZE as usize]);

impl Drop for InlineDigest {
    fn drop(&mut self) {
        bun_core::secure_zero(&mut self.0);
    }
}

/// The digest is kept, because a stream and `digest()` can both ask for it.
enum Stage {
    Evp(DigestCtx),
    RustCrypto(CryptoHasherZig),
    InlineDigest(InlineDigest),
    BoxedDigest(SensitiveBytes),
}

pub(crate) struct Hash {
    state: HeapBoundCell<Stage>,
    /// The collector's threads read it too. To them it is a hint, so it is relaxed.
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
        const NOT_SUPPORTED: &str = "Digest method not supported";
        enum HashSource<T> {
            Original(T),
            Named(HashAlgorithm),
        }
        let source = match algorithm.as_class_ref::<Self>() {
            Some(original) => HashSource::Original(original),
            None => {
                let name = cx.validate_string(algorithm, &"algorithm")?;
                let algorithm = name.look_up(&cx.heap, HashAlgorithm::by_name)?;
                HashSource::Named(
                    algorithm.ok_or_else(|| cx.heap.error(format_args!("{NOT_SUPPORTED}")))?,
                )
            }
        };
        let allowed = match &source {
            HashSource::Named(algorithm) => algorithm.output_length(),
            HashSource::Original(original) => match original.state.get(&cx.heap) {
                _ if original.is_finalized.get() => return Err(already_digested(&cx.heap)),
                Stage::Evp(context) => OutputLength::Fixed(context.md().size()),
                Stage::RustCrypto(hasher) => OutputLength::of(hasher),
                // The stream has ended. Node returns a copy that cannot be used.
                Stage::InlineDigest(_) | Stage::BoxedDigest(_) => {
                    return Err(already_digested(&cx.heap));
                }
            },
        };
        let mut output_length = allowed.default_length() as u32;
        if let Some(options) = options.downcast::<JSObject>() {
            let value = options.get_named(cx, "outputLength")?;
            if !value.is_undefined() {
                output_length = cx.validate_uint32(value, &"options.outputLength")?;
            }
        }
        if !allowed.allows(output_length as usize) {
            let _clear = ClearErrorOnReturn::enter();
            // https://github.com/nodejs/node/blob/2a6f90813f4802def79f2df1bfe20e95df279abf/src/crypto/crypto_hash.cc#L346
            put_error(ERR_LIB_EVP, EVP_R_NOT_XOF_OR_INVALID_LENGTH);
            return Err(take_crypto_error_or(cx, NOT_SUPPORTED));
        }
        let (state, size) = match source {
            HashSource::Named(HashAlgorithm::Evp(md)) => {
                (Stage::Evp(DigestCtx::new(md)), DigestCtx::HEAP_SIZE)
            }
            HashSource::Named(HashAlgorithm::RustCrypto(hasher)) => (Stage::RustCrypto(hasher), 0),
            // An `outputLength` getter can have digested `original`.
            HashSource::Original(original) => match original.state.get(&cx.heap) {
                Stage::Evp(it) => (Stage::Evp(it.clone()), DigestCtx::HEAP_SIZE),
                Stage::RustCrypto(it) => (Stage::RustCrypto(it.copy()), 0),
                Stage::InlineDigest(_) | Stage::BoxedDigest(_) => {
                    return Err(cx.heap.error(format_args!("Digest copy error")));
                }
            },
        };
        Ok(Self {
            state: HeapBoundCell::new(state),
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
        let called_by = CalledBy::new(is_from_stream);
        if self.is_finalized.get() && called_by == CalledBy::Method {
            return Err(already_digested(&cx.heap));
        }
        let data = ByteSource::from_update_args(cx, data, encoding, called_by)?;
        let heap = &cx.heap;
        let mut has_failed = false;
        match self.state.get(heap) {
            Stage::RustCrypto(_) => data.feed_stable(heap, &mut |piece| {
                self.state.with_mut(heap, |state| match state {
                    Stage::RustCrypto(hasher) => hasher.update(piece),
                    _ => has_failed = true,
                });
            })?,
            _ => data.feed(heap, |piece| {
                self.state.with_mut(heap, |state| match state {
                    Stage::Evp(context) => context.update(piece),
                    // https://github.com/openssl/openssl/blob/openssl-3.5.0/crypto/evp/digest.c#L387-L393
                    _ => has_failed |= !piece.is_empty(),
                });
            })?,
        }
        if has_failed {
            return called_by.refuse_update(heap, update_failed);
        }
        Ok(true)
    }

    pub(crate) fn digest<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, JsLocal<'a>> {
        let called_by = CalledBy::new(is_from_stream);
        if self.is_finalized.get() && called_by == CalledBy::Method {
            return Err(already_digested(&cx.heap));
        }
        let encoding = parse_digest_encoding(cx, encoding)?;
        let length = self.output_length as usize;
        self.state.with_mut(&cx.heap, |state| {
            match state {
                Stage::Evp(_) => {
                    let before =
                        core::mem::replace(state, Stage::InlineDigest(InlineDigest([0; _])));
                    if let (Stage::Evp(context), Stage::InlineDigest(digest)) = (before, state) {
                        digest.0[..length].copy_from_slice(&context.finish());
                    }
                }
                Stage::RustCrypto(hasher) if length != 0 => {
                    *state = Stage::BoxedDigest(finish_into_bytes(hasher, length)?);
                }
                Stage::RustCrypto(_) | Stage::InlineDigest(_) | Stage::BoxedDigest(_) => {}
            }
            Ok::<_, AllocError>(())
        })?;
        self.estimated_size.store(length, Ordering::Relaxed);
        // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/crypto/hash.js#L129-L160
        if called_by == CalledBy::Method {
            self.is_finalized.set(true);
        }
        let digest = match self.state.get(&cx.heap) {
            Stage::InlineDigest(digest) => &digest.0[..length],
            Stage::BoxedDigest(digest) => digest,
            Stage::RustCrypto(_) => &[],
            Stage::Evp(_) => unreachable!(),
        };
        encode(&cx.heap, digest, encoding)
    }
}

/// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_hash.cc#L362-L501
pub(crate) fn one_shot_digest<'a>(
    heap: &JsHeap<'a>,
    name: Text<'a>,
    input: &[u8],
    encoding: Text<'a>,
    output_length: Option<u32>,
    has_digest_options: bool,
) -> Result<'a, JsLocal<'a>> {
    let error_naming = |before: &str, after: &str| match name.view(heap) {
        Ok(name) => {
            let [before, after] = [before, after].map(|it| EncodedSlice::latin1(it.as_bytes()));
            heap.error_of_parts([before, name.to_encoded_slice(), after])
        }
        Err(error) => error,
    };
    let algorithm = name
        .look_up(heap, HashAlgorithm::by_name)?
        .ok_or_else(|| error_naming("Digest method ", " is not supported"))?;
    let encoding = encoding_by_name(heap, encoding)?.unwrap_or(Encoding::Buffer);
    let allowed = algorithm.output_length();
    let length = output_length.map_or_else(|| allowed.default_length(), |it| it as usize);
    if !allowed.allows(length) {
        let before = format!("Output length {length} is invalid for ");
        return Err(error_naming(&before, ", which does not support XOF"));
    }
    // They are for cSHAKE, which BoringSSL does not have.
    if has_digest_options {
        return Err(heap.error(format_args!("Digest options are not supported")));
    }
    match algorithm {
        HashAlgorithm::Evp(md) => encode(heap, &md.digest(input.into()), encoding),
        HashAlgorithm::RustCrypto(mut hasher) => {
            hasher.update(input);
            encode(heap, &finish_into_bytes(&mut hasher, length)?, encoding)
        }
    }
}

pub(crate) fn get_hashes<'a>(heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSArray>> {
    create_name_list(heap, digest::NAMES)
}

pub(crate) struct Hmac(Consumable<HmacCtx>);

impl Hmac {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
        key: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        let algorithm = cx.validate_string(algorithm, &"hmac")?;
        let encoding = string_option(cx, options, "encoding")?;
        let key = PreparedSecretKey::new(cx, key, encoding)?;
        let heap = &cx.heap;
        let context = key.with_racy_bytes(heap, |key| {
            let md = digest_by_name(heap, algorithm)?;
            if key.len() <= md.block_size() {
                return Ok(HmacCtx::new(md, key));
            }
            // RFC 2104, 3: it is replaced by its digest, which can read a byte twice.
            let mut digest = DigestCtx::new(md);
            feed_copies(key, &mut |piece| digest.update(piece.into()));
            Ok(HmacCtx::new(md, digest.finish()[..].into()))
        })?;
        match context {
            Some(context) => Ok(Self(Consumable::new(context))),
            None => Err(take_crypto_error_or(
                cx,
                "Failed to initialize HMAC context",
            )),
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.0.size_if_held(HmacCtx::HEAP_SIZE)
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, bool> {
        let called_by = CalledBy::new(is_from_stream);
        if !self.0.is_held() {
            return called_by.refuse_update(&cx.heap, already_digested);
        }
        let data = ByteSource::from_update_args(cx, data, encoding, called_by)?;
        data.feed(&cx.heap, |piece| {
            self.0.with_mut(&cx.heap, |context| context.update(piece));
        })?;
        Ok(true)
    }

    pub(crate) fn digest<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        if !self.0.is_held() {
            if encoding.to_boolean() && !is_keyword(&cx.heap, encoding, "buffer")? {
                return Ok(cx.heap.empty_string().as_value());
            }
            return encode(&cx.heap, &[], Encoding::Buffer);
        }
        let encoding = parse_digest_encoding(cx, encoding)?;
        match self.0.take() {
            Some(context) => encode(&cx.heap, &context.finish(), encoding),
            // The `toString()` of the encoding has taken the digest.
            None => encode(&cx.heap, &[], encoding),
        }
    }
}
