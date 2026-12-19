//! The handle of `Cipheriv` and `Decipheriv`, `getCiphers()`, `getCipherInfo()` and encryption with RSA.

#![forbid(unsafe_code)]

use core::cell::Cell;
use core::fmt::Display;
use core::mem::MaybeUninit;
use core::sync::atomic::{AtomicUsize, Ordering};

use bun_boringssl_sys::{
    CipherCtx, CipherDirection, CipherInitError, ClearErrorOnReturn, EVP_CIPH_GCM_MODE,
    EVP_CIPH_STREAM_CIPHER, EVP_CIPHER, EVP_MAX_BLOCK_LENGTH, EVP_MAX_IV_LENGTH, EVP_MD,
    EVP_get_cipherbynid, MarkPopErrorOnReturn, OBJ_nid2sn, PkeyOperation, PublicKeyCipher,
    RSA_PKCS1_OAEP_PADDING, RSA_PKCS1_PADDING, cipher_names,
};
use bun_core::vec::BorrowedBuf;
use bun_core::{EncodedSlice, RacyBytes};
use bun_crypto::{CryptoErrorStore, cipher, digest};
use bun_jsc::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{BuiltinName, ErrorCode, JSObject, JSValue, JsCell};

use super::byte_source::{ByteSource, CalledFrom, StringOrBufferSource, get_array_buffer_or_view};
use super::key_input::{KeyInputContext, PreparedAsymmetricKey, PreparedSecretKey};
use super::util::{
    Text, check_size_int32, cipher_by_name, get_named_if_truthy, get_named_or_undefined,
    get_string_option, invalid_key_length, not_one_of, take_crypto_error, take_crypto_error_or,
};
use crate::generated_bindgen::node_crypto_binding::CipherInfo;

/// Also the default.
const MAX_AUTH_TAG_LENGTH: usize = 16;

#[derive(Clone, Copy)]
enum AuthTagState {
    NotAuthenticatedMode,
    Unknown,
    SetByUser,
    Computed([u8; MAX_AUTH_TAG_LENGTH]),
}

pub(crate) struct Cipher {
    ctx: JsCell<Option<CipherCtx>>,
    estimated_size: AtomicUsize,
    auth_tag_state: Cell<AuthTagState>,
    /// Neither checked nor read unless the mode has a tag.
    auth_tag_length: u8,
    direction: CipherDirection,
}

#[cold]
fn invalid_state<'a>(heap: &JsHeap<'a>, operation: &str) -> Error<'a> {
    let message = format_args!("Invalid state for operation {operation}");
    heap.error_with_code(ErrorCode::CRYPTO_INVALID_STATE, message)
}

#[cold]
fn invalid_auth_tag_length<'a>(heap: &JsHeap<'a>, length: usize) -> Error<'a> {
    let message = format_args!("Invalid authentication tag length: {length}");
    heap.error_with_code(ErrorCode::CRYPTO_INVALID_AUTH_TAG, message)
}

#[cold]
fn take_crypto_error_with_full_stack_or<'a>(
    cx: &mut JsScope<'a>,
    default_message: &str,
) -> Error<'a> {
    cx.crypto_error(
        &CryptoErrorStore::capture_keeping_primary(),
        default_message,
    )
}

/// NIST SP 800-38D, 5.2.1.2
fn is_valid_gcm_tag_length(length: u32) -> bool {
    matches!(length, 4 | 8 | 12..=16)
}

#[inline]
fn get_uint_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, Option<u32>> {
    if options.is_undefined() {
        return Ok(None);
    }
    get_uint_option_slow(cx, options, key)
}

fn get_uint_option_slow<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, Option<u32>> {
    let value = get_named_if_truthy(cx, options, key)?;
    if value.is_undefined_or_null() {
        return Ok(None);
    }
    match value.to_js().get_number() {
        Some(number) if f64::from(number as u32) == number => Ok(Some(number as u32)),
        _ => Err(cx.invalid_arg_value(&format_args!("options.{key}"), value)),
    }
}

fn validate_one_of<'a>(
    cx: &mut JsScope<'a>,
    value: Text<'a>,
    name: &dyn Display,
    one_of: &[&str],
) -> Result<'a, ()> {
    if value.with_first_characters(&cx.heap, |text| {
        one_of.iter().any(|it| it.as_bytes() == text)
    })? {
        return Ok(());
    }
    Err(not_one_of(cx, value.as_value(), name, one_of))
}

impl Cipher {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        is_decipher: bool,
        name: JsLocal<'a>,
        key: JsLocal<'a>,
        iv: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        // Only validated: BoringSSL lacks these ciphers.
        const CTS_MODES: [&str; 3] = ["CS1", "CS2", "CS3"];
        const XTS_STANDARDS: [&str; 2] = ["GB", "IEEE"];
        /// `GCM_IV_MAX_SIZE` of OpenSSL. BoringSSL has no limit.
        const MAX_GCM_IV_LENGTH: usize = 128;

        let direction = if is_decipher {
            CipherDirection::Decrypt
        } else {
            CipherDirection::Encrypt
        };
        let name = cx.validate_string(name, &"cipher")?;
        let encoding = get_string_option(cx, options, "encoding")?;
        let key = PreparedSecretKey::from_js(cx, key, encoding)?;
        let iv = if iv.to_js().is_null() {
            None
        } else {
            Some(get_array_buffer_or_view(cx, iv, &"iv", None)?.throw_if_detached(&cx.heap)?)
        };
        let auth_tag_length = get_uint_option(cx, options, "authTagLength")?;
        let cts_mode = get_string_option(cx, options, "ctsMode")?;
        let xts_standard = get_string_option(cx, options, "xtsStandard")?;
        if let Some(cts_mode) = cts_mode {
            validate_one_of(cx, cts_mode, &"options.ctsMode", &CTS_MODES)?;
        }
        if let Some(xts_standard) = xts_standard {
            validate_one_of(cx, xts_standard, &"options.xtsStandard", &XTS_STANDARDS)?;
        }

        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let key = key.to_byte_source(heap)?;
        let iv_bytes = StringOrBufferSource::to_byte_source_or_empty(iv, heap)?;
        check_size_int32(heap, iv_bytes.len(), "iv is too big")?;
        let cipher = cipher_by_name(heap, name)?;

        // For a cipher that wants an IV and ignores it.
        let zero_iv = [0; EVP_MAX_IV_LENGTH];
        let iv = if iv_bytes.is_empty() && cipher::expected_iv_length(cipher) == 0 {
            RacyBytes::from(&zero_iv[..cipher.iv_length()])
        } else {
            iv_bytes.as_racy_bytes()
        };
        // The other modes reject such a length too.
        let ctx = if iv.len() > MAX_GCM_IV_LENGTH {
            Err(CipherInitError::InvalidIvLength)
        } else {
            CipherCtx::new(cipher, direction, key.as_racy_bytes(), iv)
        };
        drop((key, iv_bytes));
        let is_gcm = cipher.mode() == EVP_CIPH_GCM_MODE;
        let auth_tag_length = auth_tag_length.unwrap_or(MAX_AUTH_TAG_LENGTH as u32);
        let unsupported_option = |suffix| {
            heap.error_with_code_around(ErrorCode::CRYPTO_UNSUPPORTED_OPERATION, "", name, suffix)
        };
        // In the order of Node's checks.
        match ctx {
            Err(CipherInitError::InvalidIvLength) => {
                let message = format_args!("Invalid initialization vector");
                Err(heap.error_with_code(ErrorCode::CRYPTO_INVALID_IV, message))
            }
            _ if cts_mode.is_some() => {
                Err(unsupported_option(" does not support the ctsMode option"))
            }
            _ if xts_standard.is_some() => Err(unsupported_option(
                " does not support the xtsStandard option",
            )),
            _ if is_gcm && !is_valid_gcm_tag_length(auth_tag_length) => {
                Err(invalid_auth_tag_length(heap, auth_tag_length as usize))
            }
            Err(CipherInitError::InvalidKeyLength) => Err(invalid_key_length(heap)),
            Err(CipherInitError::Failed) => {
                Err(take_crypto_error_or(cx, "Failed to initialize cipher"))
            }
            Ok(ctx) => Ok(Self {
                ctx: JsCell::new(Some(ctx)),
                estimated_size: AtomicUsize::new(CipherCtx::ESTIMATED_SIZE),
                auth_tag_state: Cell::new(if is_gcm {
                    AuthTagState::Unknown
                } else {
                    AuthTagState::NotAuthenticatedMode
                }),
                auth_tag_length: auth_tag_length as u8,
                direction,
            }),
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size.load(Ordering::Relaxed)
    }

    /// `None` is Node's `kErrorState`.
    fn update_bytes<'a>(
        &self,
        heap: &JsHeap<'a>,
        data: RacyBytes<'_>,
    ) -> Result<'a, Option<JsLocal<'a, BufferSource>>> {
        check_size_int32(heap, data.len(), "data is too long")?;
        let Some(capacity) = (self.ctx.get().as_ref())
            .filter(|it| i32::try_from(data.len() + it.block_size()).is_ok())
            .map(|it| it.max_next_update(data.len()))
        else {
            return Ok(None);
        };
        heap.create_non_moving_buffer_with(capacity, |out| {
            (self.ctx).with_mut(|ctx| ctx.as_mut().is_some_and(|it| it.update(data, out)))
        })
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, JsLocal<'a, BufferSource>> {
        let caller = CalledFrom::new(is_from_stream);
        let data = StringOrBufferSource::from_update_args(cx, data, encoding, caller)?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let data = data.throw_if_detached(heap)?;
        let output = data.with_racy_bytes(heap, |data| self.update_bytes(heap, data))??;
        output.ok_or_else(|| {
            take_crypto_error_with_full_stack_or(cx, "Trying to add data in unsupported state")
        })
    }

    pub(crate) fn r#final<'a>(
        &self,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, JsLocal<'a, BufferSource>> {
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let Some(mut ctx) = self.ctx.take() else {
            // Node makes this check in C++, where the message has no operation name.
            let code = ErrorCode::CRYPTO_INVALID_STATE;
            return Err(heap.error_with_code(code, format_args!("Invalid state")));
        };
        self.estimated_size.store(0, Ordering::Relaxed);
        // The last block, and one that was held back.
        let mut blocks = [MaybeUninit::uninit(); 2 * EVP_MAX_BLOCK_LENGTH];
        let mut output = BorrowedBuf::from(&mut blocks[..]);
        let mut ok = ctx.finish(output.unfilled());
        if ok
            && matches!(self.auth_tag_state.get(), AuthTagState::Unknown)
            && matches!(self.direction, CipherDirection::Encrypt)
        {
            let mut tag = [0; MAX_AUTH_TAG_LENGTH];
            let tag_bytes = &mut tag[..self.auth_tag_length.into()];
            ok = ctx.get_tag(BorrowedBuf::from(tag_bytes).unfilled());
            if ok {
                self.auth_tag_state.set(AuthTagState::Computed(tag));
            }
        }
        match (ok, self.auth_tag_state.get()) {
            (true, _) => {
                let buffer = match self.direction {
                    CipherDirection::Encrypt => heap.create_buffer(output.filled()),
                    CipherDirection::Decrypt => heap.create_non_moving_buffer(output.filled()),
                };
                bun_core::secure_zero(output.filled_mut());
                buffer
            }
            (false, AuthTagState::NotAuthenticatedMode) => Err(
                take_crypto_error_with_full_stack_or(cx, "Unsupported state"),
            ),
            (false, _) => {
                let message = "Unsupported state or unable to authenticate data";
                Err(take_crypto_error_with_full_stack_or(cx, message))
            }
        }
    }

    pub(crate) fn set_auto_padding<'a>(
        &self,
        heap: &JsHeap<'a>,
        auto_padding: bool,
    ) -> Result<'a, ()> {
        self.ctx
            .with_mut(|ctx| ctx.as_mut().map(|it| it.set_padding(auto_padding)))
            .ok_or_else(|| invalid_state(heap, "setAutoPadding"))
    }

    pub(crate) fn get_auth_tag<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, BufferSource>> {
        match self.auth_tag_state.get() {
            AuthTagState::Computed(tag) => heap.create_buffer(&tag[..self.auth_tag_length.into()]),
            _ => Err(invalid_state(heap, "getAuthTag")),
        }
    }

    pub(crate) fn set_auth_tag<'a>(
        &self,
        cx: &mut JsScope<'a>,
        tag: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let tag = get_array_buffer_or_view(cx, tag, &"buffer", encoding.as_string())?
            .throw_if_detached(&cx.heap)?;
        let heap = &cx.heap;
        if self.ctx.get().is_none()
            || !matches!(self.auth_tag_state.get(), AuthTagState::Unknown)
            || !matches!(self.direction, CipherDirection::Decrypt)
        {
            return Err(invalid_state(heap, "setAuthTag"));
        }
        let tag = tag.to_byte_source(heap)?;
        check_size_int32(heap, tag.len(), "buffer is too big")?;
        if tag.len() != self.auth_tag_length.into() {
            return Err(invalid_auth_tag_length(heap, tag.len()));
        }
        let _clear = ClearErrorOnReturn::new();
        let tag = tag.as_racy_bytes();
        if !(self.ctx).with_mut(|ctx| ctx.as_mut().is_some_and(|it| it.set_tag(tag))) {
            return Err(invalid_state(heap, "setAuthTag"));
        }
        self.auth_tag_state.set(AuthTagState::SetByUser);
        Ok(())
    }

    pub(crate) fn set_aad<'a>(
        &self,
        cx: &mut JsScope<'a>,
        aad: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let encoding = get_string_option(cx, options, "encoding")?;
        // Only validated: it is for CCM.
        get_uint_option(cx, options, "plaintextLength")?;
        let aad =
            get_array_buffer_or_view(cx, aad, &"aadbuf", encoding)?.throw_if_detached(&cx.heap)?;
        let heap = &cx.heap;
        let _pop = MarkPopErrorOnReturn::new();
        aad.with_racy_bytes(heap, |aad| {
            check_size_int32(heap, aad.len(), "buffer is too big")?;
            if matches!(
                self.auth_tag_state.get(),
                AuthTagState::NotAuthenticatedMode
            ) || !(self.ctx).with_mut(|ctx| ctx.as_mut().is_some_and(|it| it.update_aad(aad)))
            {
                return Err(invalid_state(heap, "setAAD"));
            }
            Ok(())
        })?
    }
}

pub(crate) fn get_ciphers() -> impl IntoIterator<Item = impl AsRef<[u8]>> {
    cipher_names()
}

pub(crate) fn get_cipher_info<'a>(
    cx: &mut JsScope<'a>,
    name_or_nid: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, Option<CipherInfo<'a>>> {
    let options = cx.validate_optional_object(options, &"options")?;
    let key_length = get_named_or_undefined(cx, options, "keyLength")?;
    let iv_length = get_named_or_undefined(cx, options, "ivLength")?;
    let key_length = cx.validate_optional_uint32(key_length, &"options.keyLength")?;
    let iv_length = cx.validate_optional_uint32(iv_length, &"options.ivLength")?;
    let cipher: Option<&'static EVP_CIPHER> = if let Some(name) = name_or_nid.as_string() {
        name.with_first_characters(&cx.heap, cipher::by_name)?
    } else if let Some(nid) = name_or_nid.to_js().get_number() {
        EVP_get_cipherbynid(nid as i32).filter(|_| f64::from(nid as i32) == nid)
    } else {
        return Err(cx.invalid_arg_type(&"nameOrNid", "one of type string or number", name_or_nid));
    };
    let Some(cipher) = cipher else {
        return Ok(None);
    };
    let heap = &cx.heap;
    let _clear = ClearErrorOnReturn::new();
    let default_iv_length = cipher::expected_iv_length(cipher) as u32;
    let iv_length = iv_length.unwrap_or(default_iv_length);
    if key_length.is_some_and(|it| !cipher.supports_key_length(it as usize))
        || (iv_length != default_iv_length && cipher.mode() != EVP_CIPH_GCM_MODE)
    {
        return Ok(None);
    }
    let number_or_undefined =
        |number: Option<u32>| number.map_or(JsLocal::UNDEFINED, |it| JsLocal::number(it.into()));
    let name = OBJ_nid2sn(cipher.nid()).map_or(&[][..], |it| it.to_cstr().to_bytes());
    let is_block_cipher = cipher.mode() != EVP_CIPH_STREAM_CIPHER;
    Ok(Some(CipherInfo {
        mode: heap
            .create_atom_string(EncodedSlice::latin1(cipher::mode_label(cipher).as_bytes()))
            .upcast(),
        name: heap.create_latin1_string(&name.to_ascii_lowercase()),
        nid: cipher.nid(),
        key_length: key_length.unwrap_or_else(|| cipher.key_length() as u32),
        block_size: number_or_undefined(is_block_cipher.then(|| cipher.block_size() as u32)),
        iv_length: number_or_undefined(Some(iv_length).filter(|&it| it != 0)),
    }))
}

#[derive(Default)]
struct RsaCipherOptions<'a> {
    padding: Option<i32>,
    oaep_hash: Option<Text<'a>>,
    mgf1_hash: Option<Text<'a>>,
    encoding: Option<Text<'a>>,
    oaep_label: Option<StringOrBufferSource<'a>>,
}

impl<'a> RsaCipherOptions<'a> {
    fn from_js(cx: &mut JsScope<'a>, key: JsLocal<'a, JSObject>) -> Result<'a, Self> {
        let padding = key.get_named(cx, "padding")?;
        let oaep_hash = key.get_named(cx, "oaepHash")?;
        let mgf1_hash = key.get_named(cx, "mgf1Hash")?;
        let encoding = key.get(cx, BuiltinName::encoding)?.as_string();
        let oaep_label = key.get_named(cx, "oaepLabel")?;
        let oaep_hash = cx.validate_optional_string(oaep_hash, &"key.oaepHash")?;
        let mgf1_hash = cx.validate_optional_string(mgf1_hash, &"key.mgf1Hash")?;
        let oaep_label = if oaep_label.is_undefined() {
            None
        } else {
            Some(get_array_buffer_or_view(
                cx,
                oaep_label,
                &"key.oaepLabel",
                encoding,
            )?)
        };
        // `key.padding || defaultPadding`
        let padding = if padding.to_boolean() {
            // `coerce_f64` throws for a BigInt, and `coerce_to_i32` would accept one.
            let number = JSValue::js_number(padding.to_js().coerce_f64(cx.global())?);
            Some(number.coerce_to_i32(cx.global())?)
        } else {
            None
        };
        Ok(Self {
            padding,
            oaep_hash,
            mgf1_hash,
            encoding,
            oaep_label,
        })
    }
}

fn oaep_digest_by_name<'a>(
    heap: &JsHeap<'a>,
    name: Option<Text<'a>>,
) -> Result<'a, Option<&'static EVP_MD>> {
    let Some(name) = name else {
        return Ok(None);
    };
    match name.with_first_characters(heap, digest::by_name)? {
        Some(md) => Ok(Some(md)),
        None => Err(heap.error_with_code(
            ErrorCode::OSSL_EVP_INVALID_DIGEST,
            format_args!("Invalid digest used"),
        )),
    }
}

fn run_rsa_cipher<'a>(
    cx: &mut JsScope<'a>,
    operation: PkeyOperation,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, JsLocal<'a, BufferSource>> {
    let (key_context, key_name) = match operation {
        PkeyOperation::Encrypt | PkeyOperation::VerifyRecover => {
            (KeyInputContext::ConsumePublic, "key")
        }
        PkeyOperation::Decrypt | PkeyOperation::Sign => {
            (KeyInputContext::ConsumePrivate, "privateKey")
        }
    };
    let supports_oaep = matches!(operation, PkeyOperation::Encrypt | PkeyOperation::Decrypt);
    let prepared = PreparedAsymmetricKey::from_js(cx, key, key_context, key_name)?;
    let options = match key.downcast::<JSObject>() {
        Some(key) => RsaCipherOptions::from_js(cx, key)?,
        None => RsaCipherOptions::default(),
    };
    let buffer = get_array_buffer_or_view(cx, buffer, &"buffer", options.encoding)?;

    let mut oaep_md = oaep_digest_by_name(&cx.heap, options.oaep_hash)?;
    let mut mgf1_md = oaep_digest_by_name(&cx.heap, options.mgf1_hash)?;
    let key = prepared.into_asymmetric_key(cx)?;
    let padding = options.padding.unwrap_or(if supports_oaep {
        RSA_PKCS1_OAEP_PADDING
    } else {
        RSA_PKCS1_PADDING
    });

    let _clear = ClearErrorOnReturn::new();
    let output = {
        let heap = &cx.heap;
        let buffer = buffer.to_byte_source(heap)?;
        check_size_int32(heap, buffer.len(), "buffer is too long")?;
        let mut label = StringOrBufferSource::to_byte_source_or_empty(options.oaep_label, heap)?;
        check_size_int32(heap, label.len(), "oaepLabel is too big")?;
        // OpenSSL ignores the options of OAEP for another padding, and BoringSSL fails.
        if supports_oaep && padding != RSA_PKCS1_OAEP_PADDING {
            (oaep_md, mgf1_md, label) = (None, None, ByteSource::EMPTY);
        }
        let pkey_cipher = PublicKeyCipher::new(&key, operation);
        if pkey_cipher.is_some()
            && matches!(operation, PkeyOperation::Decrypt)
            && padding == RSA_PKCS1_PADDING
        {
            let message =
                format_args!("RSA_PKCS1_PADDING is no longer supported for private decryption");
            return Err(heap.error_with_code(ErrorCode::INVALID_ARG_VALUE, message));
        }
        pkey_cipher.and_then(|pkey_cipher| {
            let ctx = pkey_cipher.pkey_ctx();
            let ok = ctx.set_rsa_padding(padding)
                && oaep_md.is_none_or(|md| ctx.set_rsa_oaep_md(md))
                && mgf1_md.is_none_or(|md| ctx.set_rsa_mgf1_md(md))
                && ctx.set_rsa_oaep_label(label.as_racy_bytes());
            ok.then(|| pkey_cipher.cipher(buffer.as_slice()))?
        })
    };
    let output = output.ok_or_else(|| take_crypto_error(cx))?;
    cx.heap.create_non_moving_buffer(&output)
}

pub(crate) fn public_encrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, JsLocal<'a, BufferSource>> {
    run_rsa_cipher(cx, PkeyOperation::Encrypt, key, buffer)
}

pub(crate) fn public_decrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, JsLocal<'a, BufferSource>> {
    run_rsa_cipher(cx, PkeyOperation::VerifyRecover, key, buffer)
}

pub(crate) fn private_encrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, JsLocal<'a, BufferSource>> {
    run_rsa_cipher(cx, PkeyOperation::Sign, key, buffer)
}

pub(crate) fn private_decrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, JsLocal<'a, BufferSource>> {
    run_rsa_cipher(cx, PkeyOperation::Decrypt, key, buffer)
}
