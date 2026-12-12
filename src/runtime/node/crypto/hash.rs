//! The handles of `Hash` and `Hmac`, and `crypto.hash()`.

#![forbid(unsafe_code)]

use core::cell::Cell;
use core::sync::atomic::{AtomicUsize, Ordering};

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    ClearErrorOnReturn, DigestContext, ERR_LIB_EVP, EVP_MAX_MD_SIZE, EVP_MD,
    EVP_R_NOT_XOF_OR_INVALID_LENGTH, HmacContext, put_error,
};
use bun_core::{EncodedSlice, SensitiveBytes};
use bun_crypto::digest;
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSObject};

use super::arguments::{
    Context, Input, State, Text, digest_named, encode, encoding_named, error, feed_copies,
    is_keyword, library_error,
};
use super::key_input::Secret;
use crate::crypto::crypto_hasher::CryptoHasherZig;
use crate::node::Encoding;

#[cold]
fn already_digested<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    error(
        heap,
        ErrorCode::CRYPTO_HASH_FINALIZED,
        "Digest already called",
    )
}

/// A stream passes the failure to its callback.
#[cold]
fn update_failed<'a>(heap: &JsHeap<'a>, is_from_stream: bool) -> Result<'a, bool> {
    match is_from_stream {
        true => Ok(false),
        false => Err(error(
            heap,
            ErrorCode::CRYPTO_HASH_UPDATE_FAILED,
            "Hash update failed",
        )),
    }
}

/// What is not known is `"buffer"`.
#[inline]
fn encoding_of_digest<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Encoding> {
    if !value.to_boolean() {
        return Ok(Encoding::Buffer);
    }
    let name = value.to_string(cx)?;
    Ok(encoding_named(&cx.heap, name)?.unwrap_or(Encoding::Buffer))
}

enum Algorithm {
    Library(&'static EVP_MD),
    /// What BoringSSL does not have.
    Other(CryptoHasherZig),
}

impl Algorithm {
    #[inline]
    fn named(name: &[u8]) -> Option<Self> {
        (digest::by_name(name).map(Self::Library))
            .or_else(|| CryptoHasherZig::init(name).map(Self::Other))
    }

    /// The length of the digest, and whether it can be another.
    fn output(&self) -> (usize, bool) {
        match self {
            Self::Library(md) => (md.size(), false),
            Self::Other(hasher) => output_of(hasher),
        }
    }
}

fn output_of(hasher: &CryptoHasherZig) -> (usize, bool) {
    (hasher.digest_length.into(), hasher.is_xof())
}

fn squeeze(
    hasher: &mut CryptoHasherZig,
    length: usize,
) -> core::result::Result<SensitiveBytes, AllocError> {
    let mut digest = SensitiveBytes::from(bun_core::vec::try_zeroed(length)?);
    hasher.final_with_len(&mut digest, length);
    Ok(digest)
}

struct ShortDigest([u8; EVP_MAX_MD_SIZE as usize]);

impl Drop for ShortDigest {
    fn drop(&mut self) {
        bun_core::secure_zero(&mut self.0);
    }
}

enum Stage {
    Library(DigestContext),
    Other(CryptoHasherZig),
    /// A stream and `digest()` can both ask for it.
    Short(ShortDigest),
    Long(SensitiveBytes),
}

pub(crate) struct Hash {
    state: State<Stage>,
    /// For the collector's threads.
    size: AtomicUsize,
    length: u32,
    is_finalized: Cell<bool>,
}

impl Hash {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        const NOT_SUPPORTED: &str = "Digest method not supported";
        enum Source<T> {
            Original(T),
            Named(Algorithm),
        }
        let source = match algorithm.as_class_ref::<Self>() {
            Some(original) => Source::Original(original),
            None => {
                let name = cx.validate_string(algorithm, &"algorithm")?;
                let algorithm = name.look_up(&cx.heap, Algorithm::named)?;
                Source::Named(
                    algorithm.ok_or_else(|| cx.heap.error(format_args!("{NOT_SUPPORTED}")))?,
                )
            }
        };
        let (usual_length, is_xof) = match &source {
            Source::Named(algorithm) => algorithm.output(),
            Source::Original(original) => match original.state.get(&cx.heap) {
                _ if original.is_finalized.get() => return Err(already_digested(&cx.heap)),
                Stage::Library(context) => (context.md().size(), false),
                Stage::Other(hasher) => output_of(hasher),
                Stage::Short(_) | Stage::Long(_) => return Err(already_digested(&cx.heap)),
            },
        };
        let mut length = usual_length as u32;
        if let Some(options) = options.downcast::<JSObject>() {
            let asked_for = options.get_named(cx, "outputLength")?;
            if !asked_for.is_undefined() {
                length = cx.validate_uint32(asked_for, &"options.outputLength")?;
            }
        }
        if !is_xof && length as usize != usual_length {
            let _clear = ClearErrorOnReturn::enter();
            put_error(ERR_LIB_EVP, EVP_R_NOT_XOF_OR_INVALID_LENGTH);
            return Err(library_error(cx, NOT_SUPPORTED));
        }
        let (state, size) = match source {
            Source::Named(Algorithm::Library(md)) => {
                (Stage::Library(DigestContext::new(md)), DigestContext::SIZE)
            }
            Source::Named(Algorithm::Other(hasher)) => (Stage::Other(hasher), 0),
            // The getter can have used it.
            Source::Original(original) => match original.state.get(&cx.heap) {
                Stage::Library(it) => (Stage::Library(it.clone()), DigestContext::SIZE),
                Stage::Other(it) => (Stage::Other(it.copy()), 0),
                Stage::Short(_) | Stage::Long(_) => {
                    return Err(cx.heap.error(format_args!("Digest copy error")));
                }
            },
        };
        Ok(Self {
            state: State::new(state),
            size: AtomicUsize::new(size + length as usize),
            length,
            is_finalized: Cell::new(false),
        })
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.size.load(Ordering::Relaxed)
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, bool> {
        if self.is_finalized.get() && !is_from_stream {
            return Err(already_digested(&cx.heap));
        }
        let (data, heap) = (Input::chunk(cx, data, encoding, is_from_stream)?, &cx.heap);
        let mut has_failed = false;
        match self.state.get(&cx.heap) {
            Stage::Other(_) => data.feed_stable(heap, &mut |piece| {
                self.state.with(&cx.heap, |state| match state {
                    Stage::Other(hasher) => hasher.update(piece),
                    _ => has_failed = true,
                });
            })?,
            _ => data.feed(heap, |piece| {
                self.state.with(&cx.heap, |state| match state {
                    Stage::Library(context) => context.update(piece),
                    _ => has_failed |= !piece.is_empty(),
                });
            })?,
        }
        match has_failed {
            true => update_failed(heap, is_from_stream),
            false => Ok(true),
        }
    }

    pub(crate) fn digest<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, JsLocal<'a>> {
        if self.is_finalized.get() && !is_from_stream {
            return Err(already_digested(&cx.heap));
        }
        let (encoding, length) = (encoding_of_digest(cx, encoding)?, self.length as usize);
        self.state.with(&cx.heap, |state| {
            match state {
                Stage::Library(_) => {
                    let before = core::mem::replace(state, Stage::Short(ShortDigest([0; _])));
                    if let (Stage::Library(context), Stage::Short(digest)) = (before, state) {
                        digest.0[..length].copy_from_slice(&context.finish());
                    }
                }
                Stage::Other(hasher) if length != 0 => {
                    *state = Stage::Long(squeeze(hasher, length)?);
                }
                Stage::Other(_) | Stage::Short(_) | Stage::Long(_) => {}
            }
            Ok::<_, AllocError>(())
        })?;
        self.size.store(length, Ordering::Relaxed);
        if !is_from_stream {
            self.is_finalized.set(true);
        }
        let digest = match self.state.get(&cx.heap) {
            Stage::Short(digest) => &digest.0[..length],
            Stage::Long(digest) => digest,
            Stage::Other(_) => &[],
            Stage::Library(_) => unreachable!(),
        };
        encode(&cx.heap, digest, encoding)
    }
}

pub(crate) fn one_shot_digest<'a>(
    heap: &JsHeap<'a>,
    name: Text<'a>,
    input: &[u8],
    encoding: Text<'a>,
    output_length: Option<u32>,
    has_digest_options: bool,
) -> Result<'a, JsLocal<'a>> {
    let naming = |before: &str, after: &str| match name.view(heap) {
        Ok(name) => {
            let [before, after] = [before, after].map(|it| EncodedSlice::latin1(it.as_bytes()));
            heap.error_of_parts([before, name.to_encoded_slice(), after])
        }
        Err(error) => error,
    };
    let algorithm = name
        .look_up(heap, Algorithm::named)?
        .ok_or_else(|| naming("Digest method ", " is not supported"))?;
    let encoding = encoding_named(heap, encoding)?.unwrap_or(Encoding::Buffer);
    let (usual_length, is_xof) = algorithm.output();
    let length = output_length.map_or(usual_length, |it| it as usize);
    if !is_xof && length != usual_length {
        let before = format!("Output length {length} is invalid for ");
        return Err(naming(&before, ", which does not support XOF"));
    }
    if has_digest_options {
        return Err(heap.error(format_args!("Digest options are not supported")));
    }
    match algorithm {
        Algorithm::Library(md) => encode(heap, &md.digest(input), encoding),
        Algorithm::Other(mut hasher) => {
            hasher.update(input);
            encode(heap, &squeeze(&mut hasher, length)?, encoding)
        }
    }
}

pub(crate) fn get_hashes<'a>(heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, bun_jsc::JSArray>> {
    heap.create_array(digest::NAMES, |heap, name| {
        Ok(heap.create_latin1_string(name.as_bytes()).as_value())
    })
}

pub(crate) struct Hmac(Context<HmacContext>);

impl Hmac {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
        key: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        let algorithm = cx.validate_string(algorithm, &"hmac")?;
        let encoding = super::arguments::string_option(cx, options, "encoding")?;
        let key = Secret::new(cx, key, encoding)?;
        let heap = &cx.heap;
        let context = key.with(heap, |key| {
            let md = digest_named(heap, algorithm)?;
            if key.len() <= md.block_size() {
                return Ok(HmacContext::new(md, key));
            }
            // It stands for its digest, and a digest can read a byte again.
            let mut digest = DigestContext::new(md);
            feed_copies(key, &mut |piece| digest.update(piece));
            Ok(HmacContext::new(md, &*digest.finish()))
        })?;
        match context {
            Some(context) => Ok(Self(Context::new(context))),
            None => Err(library_error(cx, "Failed to initialize HMAC context")),
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        usize::from(self.0.is_held()) * HmacContext::SIZE
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, bool> {
        if !self.0.is_held() {
            return match is_from_stream {
                true => Ok(false),
                false => Err(already_digested(&cx.heap)),
            };
        }
        let data = Input::chunk(cx, data, encoding, is_from_stream)?;
        data.feed(&cx.heap, |piece| {
            self.0.with(&cx.heap, |context| context.update(piece));
        })?;
        Ok(true)
    }

    pub(crate) fn digest<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        if !self.0.is_held() {
            return match encoding.to_boolean() && !is_keyword(&cx.heap, encoding, "buffer")? {
                true => Ok(cx.heap.empty_string().as_value()),
                false => encode(&cx.heap, &[], Encoding::Buffer),
            };
        }
        let encoding = encoding_of_digest(cx, encoding)?;
        match self.0.take() {
            Some(context) => encode(&cx.heap, &context.finish(), encoding),
            None => encode(&cx.heap, &[], encoding),
        }
    }
}
