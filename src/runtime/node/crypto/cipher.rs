//! The handle of `Cipheriv` and `Decipheriv`, and encryption with RSA.

#![forbid(unsafe_code)]

use core::cell::Cell;
use core::mem::MaybeUninit;

use bun_boringssl_sys::{
    CipherCtx, CipherDirection, CipherInitError, ClearErrorOnReturn, EVP_CIPH_GCM_MODE,
    EVP_CIPH_STREAM_CIPHER, EVP_CIPHER, EVP_MAX_BLOCK_LENGTH, EVP_MD, EVP_get_cipherbynid,
    MarkPopErrorOnReturn, OBJ_nid2sn, PkeyCipher, PkeyOperation, RSA_PKCS1_OAEP_PADDING,
    RSA_PKCS1_PADDING, cipher_names,
};
use bun_core::RacyBytes;
use bun_core::vec::{BorrowedBuf, BorrowedCursor};
use bun_crypto::{ErrorQueue, cipher, digest};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result, to_js};
use bun_jsc::{BuiltinName, ErrorCode, JSArray, JSObject, JSValue};

use super::byte_source::{ByteSource, Bytes, Caller, for_each_copied_chunk};
use super::cell::TakeCell;
use super::key_input::{KeyInputContext, PreparedAsymmetricKey, PreparedSecretKey};
use super::util::{
    Buffer, Text, check_size_int32, cipher_by_name, create_name_list, error_with_code, get_option,
    get_string_option, get_uint_option, invalid_key_length, take_crypto_error,
    take_crypto_error_or, validate_optional_one_of, validate_optional_string, validate_options,
};
use crate::generated_bindgen::node_crypto_binding::CipherInfo;

/// Also the default.
const MAX_AUTH_TAG_LENGTH: usize = 16;

#[derive(Clone, Copy)]
enum AuthTagState {
    /// The mode has none.
    Absent,
    Unknown,
    Set,
    Computed([u8; MAX_AUTH_TAG_LENGTH]),
}

pub(crate) struct Cipher {
    ctx: TakeCell<CipherCtx>,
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
fn unsupported_state<'a>(cx: &mut JsScope<'a>, default_message: &str) -> Error<'a> {
    cx.crypto_error(&ErrorQueue::take_with_full_stack(), default_message)
}

/// NIST SP 800-38D, 5.2.1.2
fn is_valid_gcm_tag_length(length: u32) -> bool {
    matches!(length, 4 | 8 | 12..=16)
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
        const CTS_MODES: [(&str, ()); 3] = [("CS1", ()), ("CS2", ()), ("CS3", ())];
        const XTS_STANDARDS: [(&str, ()); 2] = [("GB", ()), ("IEEE", ())];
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
            let encoding = JsLocal::UNDEFINED;
            Some(ByteSource::validate_attached(cx, iv, &"iv", encoding)?)
        };
        let auth_tag_length = get_uint_option(cx, options, "authTagLength")?;
        let cts_mode = get_string_option(cx, options, "ctsMode")?;
        let xts_standard = get_string_option(cx, options, "xtsStandard")?;
        let cts_mode = validate_optional_one_of(cx, cts_mode, &"options.ctsMode", &CTS_MODES)?;
        let xts_standard =
            validate_optional_one_of(cx, xts_standard, &"options.xtsStandard", &XTS_STANDARDS)?;

        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let key = key.read(heap)?;
        let iv_bytes = ByteSource::read_or_empty(iv, heap)?;
        check_size_int32(heap, iv_bytes.len(), "iv is too big")?;
        let cipher = cipher_by_name(heap, name)?;

        // For a cipher that wants an IV and ignores it.
        let zero_iv = [0; EVP_MAX_BLOCK_LENGTH];
        let iv = if iv_bytes.is_empty() && cipher::expected_iv_length(cipher) == 0 {
            RacyBytes::from(&zero_iv[..cipher.iv_length()])
        } else {
            iv_bytes.as_racy_bytes()
        };
        let ctx = if iv.len() > MAX_GCM_IV_LENGTH {
            Err(CipherInitError::InvalidIvLength)
        } else {
            CipherCtx::new(cipher, direction, key.as_racy_bytes(), iv)
        };
        drop((key, iv_bytes));
        let is_gcm = cipher.mode() == EVP_CIPH_GCM_MODE;
        let auth_tag_length = auth_tag_length.unwrap_or(MAX_AUTH_TAG_LENGTH as u32);
        let unsupported_option =
            |text| heap.error_with_string(ErrorCode::CRYPTO_UNSUPPORTED_OPERATION, "", name, text);
        // In the order of Node's checks.
        match ctx {
            Err(CipherInitError::InvalidIvLength) => {
                let message = "Invalid initialization vector";
                Err(error_with_code(heap, ErrorCode::CRYPTO_INVALID_IV, message))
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
                ctx: TakeCell::new(ctx),
                auth_tag_state: Cell::new(if is_gcm {
                    AuthTagState::Unknown
                } else {
                    AuthTagState::Absent
                }),
                auth_tag_length: auth_tag_length as u8,
                direction,
            }),
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.ctx.estimated_size(CipherCtx::HEAP_SIZE)
    }

    fn update_into(
        &self,
        heap: &JsHeap<'_>,
        data: RacyBytes<'_>,
        mut out: BorrowedCursor<'_, u8>,
    ) -> bool {
        let (AuthTagState::Unknown | AuthTagState::Set, CipherDirection::Decrypt) =
            (self.auth_tag_state.get(), self.direction)
        else {
            return self.ctx.with_mut(heap, |it| it.update(data, out)) == Some(true);
        };
        // GCM reads each byte twice: for the tag, and to decrypt it.
        let ok = self.ctx.with_mut(heap, |ctx| {
            let mut ok = true;
            for_each_copied_chunk(data, |it| {
                ok &= ctx.update(it.into(), out.reborrow());
            });
            ok
        }) == Some(true);
        if !ok {
            // The tag would cover chunks that the caller does not get.
            drop(self.ctx.take());
        }
        ok
    }

    fn update_bytes<'a>(
        &self,
        heap: &JsHeap<'a>,
        data: RacyBytes<'_>,
    ) -> Result<'a, Option<Buffer<'a>>> {
        check_size_int32(heap, data.len(), "data is too long")?;
        let Some(capacity) = (self.ctx.get(heap))
            .filter(|it| i32::try_from(data.len() + it.cipher().block_size()).is_ok())
            .map(|it| it.max_next_update(data.len()))
        else {
            return Ok(None);
        };
        heap.create_sensitive_buffer_with(capacity, |out| self.update_into(heap, data, out))
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, Buffer<'a>> {
        let caller = Caller::new(is_from_stream);
        let data = ByteSource::from_update_args(cx, data, encoding, caller)?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let data = data.require_attached(heap)?;
        let output = data.with_racy_bytes(heap, |data| self.update_bytes(heap, data))??;
        output.ok_or_else(|| unsupported_state(cx, "Trying to add data in unsupported state"))
    }

    pub(crate) fn r#final<'a>(&self, cx: &mut JsScope<'a>) -> Result<'a, Buffer<'a>> {
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let Some(mut ctx) = self.ctx.take() else {
            // Node makes this check in C++, where the message has no operation name.
            let code = ErrorCode::CRYPTO_INVALID_STATE;
            return Err(error_with_code(heap, code, "Invalid state"));
        };
        // The last block, and one that was held back.
        let mut blocks = [MaybeUninit::uninit(); 2 * EVP_MAX_BLOCK_LENGTH];
        let mut output = BorrowedBuf::from(&mut blocks[..]);
        let mut ok = ctx.finish(output.unfilled());
        if ok
            && matches!(
                (self.auth_tag_state.get(), self.direction),
                (AuthTagState::Unknown, CipherDirection::Encrypt)
            )
        {
            let mut tag = [0; MAX_AUTH_TAG_LENGTH];
            let tag_bytes = &mut tag[..self.auth_tag_length.into()];
            ok = ctx.write_tag(BorrowedBuf::from(tag_bytes).unfilled());
            if ok {
                self.auth_tag_state.set(AuthTagState::Computed(tag));
            }
        }
        match (ok, self.auth_tag_state.get()) {
            (true, _) => {
                let buffer = match self.direction {
                    CipherDirection::Encrypt => heap.create_buffer(output.filled()),
                    CipherDirection::Decrypt => heap.create_sensitive_buffer(output.filled()),
                };
                bun_core::secure_zero(output.filled_mut());
                buffer
            }
            (false, AuthTagState::Absent) => Err(unsupported_state(cx, "Unsupported state")),
            (false, _) => {
                let message = "Unsupported state or unable to authenticate data";
                Err(unsupported_state(cx, message))
            }
        }
    }

    pub(crate) fn set_auto_padding<'a>(&self, heap: &JsHeap<'a>, padding: bool) -> Result<'a, ()> {
        (self.ctx.with_mut(heap, |it| it.set_padding(padding)))
            .ok_or_else(|| invalid_state(heap, "setAutoPadding"))
    }

    pub(crate) fn get_auth_tag<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Buffer<'a>> {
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
        let tag = ByteSource::validate_attached(cx, tag, &"buffer", encoding)?;
        let heap = &cx.heap;
        if self.ctx.is_taken()
            || !matches!(
                (self.auth_tag_state.get(), self.direction),
                (AuthTagState::Unknown, CipherDirection::Decrypt)
            )
        {
            return Err(invalid_state(heap, "setAuthTag"));
        }
        let tag = tag.read(heap)?;
        check_size_int32(heap, tag.len(), "buffer is too big")?;
        if tag.len() != self.auth_tag_length.into() {
            return Err(invalid_auth_tag_length(heap, tag.len()));
        }
        let _clear = ClearErrorOnReturn::new();
        if self
            .ctx
            .with_mut(heap, |it| it.set_tag(tag.as_racy_bytes()))
            != Some(true)
        {
            return Err(invalid_state(heap, "setAuthTag"));
        }
        self.auth_tag_state.set(AuthTagState::Set);
        Ok(())
    }

    pub(crate) fn set_aad<'a>(
        &self,
        cx: &mut JsScope<'a>,
        aad: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let encoding = get_string_option(cx, options, "encoding")?;
        get_uint_option(cx, options, "plaintextLength")?;
        let aad = ByteSource::validate_attached(cx, aad, &"aadbuf", encoding)?;
        let heap = &cx.heap;
        let _pop = MarkPopErrorOnReturn::new();
        aad.with_racy_bytes(heap, |aad| {
            check_size_int32(heap, aad.len(), "buffer is too big")?;
            if matches!(self.auth_tag_state.get(), AuthTagState::Absent)
                || self.ctx.with_mut(heap, |it| it.update_aad(aad)) != Some(true)
            {
                return Err(invalid_state(heap, "setAAD"));
            }
            Ok(())
        })?
    }
}

pub(crate) fn get_ciphers<'a>(heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSArray>> {
    create_name_list(heap, cipher_names())
}

pub(crate) fn get_cipher_info<'a>(
    cx: &mut JsScope<'a>,
    name_or_nid: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, Option<CipherInfo<'a>>> {
    let options = validate_options(cx, options)?;
    let key_length = get_option(cx, options, "keyLength")?;
    let iv_length = get_option(cx, options, "ivLength")?;
    let mut validate_optional_uint32 = |value: JsLocal<'a>, name: &str| {
        if value.is_undefined() {
            return Ok(None);
        }
        cx.validate_uint32(value, &name).map(Some)
    };
    let key_length = validate_optional_uint32(key_length, "options.keyLength")?;
    let iv_length = validate_optional_uint32(iv_length, "options.ivLength")?;
    let cipher: Option<&'static EVP_CIPHER> = if let Some(name) = name_or_nid.as_string() {
        name.lookup(&cx.heap, cipher::by_name)?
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
    let optional_to_js =
        |number: Option<u32>| number.map_or(Ok(JsLocal::UNDEFINED), |it| to_js::u32(heap, it));
    let name = OBJ_nid2sn(cipher.nid()).map_or(&[][..], |it| it.to_cstr().to_bytes());
    let is_block_cipher = cipher.mode() != EVP_CIPH_STREAM_CIPHER;
    Ok(Some(CipherInfo {
        mode: heap
            .create_latin1_atom_string(cipher::mode_label(cipher).as_bytes())
            .upcast(),
        name: heap.create_latin1_string(&name.to_ascii_lowercase()),
        nid: cipher.nid(),
        key_length: key_length.unwrap_or_else(|| cipher.key_length() as u32),
        block_size: optional_to_js(is_block_cipher.then(|| cipher.block_size() as u32))?,
        iv_length: optional_to_js(Some(iv_length).filter(|&it| it != 0))?,
    }))
}

#[derive(Default)]
struct RsaCipherOptions<'a> {
    padding: Option<i32>,
    oaep_hash: Option<Text<'a>>,
    mgf1_hash: Option<Text<'a>>,
    encoding: Option<JsLocal<'a>>,
    oaep_label: Option<ByteSource<'a>>,
}

impl<'a> RsaCipherOptions<'a> {
    fn from_js(cx: &mut JsScope<'a>, key: JsLocal<'a, JSObject>) -> Result<'a, Self> {
        let padding = key.get_named(cx, "padding")?;
        let oaep_hash = key.get_named(cx, "oaepHash")?;
        let mgf1_hash = key.get_named(cx, "mgf1Hash")?;
        let encoding = key.get(cx, BuiltinName::encoding)?;
        let oaep_label = key.get_named(cx, "oaepLabel")?;
        let oaep_hash = validate_optional_string(cx, oaep_hash, "key.oaepHash")?;
        let mgf1_hash = validate_optional_string(cx, mgf1_hash, "key.mgf1Hash")?;
        let oaep_label = if oaep_label.is_undefined() {
            None
        } else {
            let name = "key.oaepLabel";
            Some(ByteSource::validate(cx, oaep_label, &name, encoding)?)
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
            encoding: Some(encoding),
            oaep_label,
        })
    }
}

fn optional_digest_by_name<'a>(
    heap: &JsHeap<'a>,
    name: Option<Text<'a>>,
) -> Result<'a, Option<&'static EVP_MD>> {
    let Some(name) = name else {
        return Ok(None);
    };
    match name.lookup(heap, digest::by_name)? {
        Some(md) => Ok(Some(md)),
        None => Err(error_with_code(
            heap,
            ErrorCode::OSSL_EVP_INVALID_DIGEST,
            "Invalid digest used",
        )),
    }
}

fn rsa_cipher<'a>(
    cx: &mut JsScope<'a>,
    operation: PkeyOperation,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    let (key_context, name) = match operation {
        PkeyOperation::Encrypt | PkeyOperation::VerifyRecover => {
            (KeyInputContext::ConsumePublic, "key")
        }
        PkeyOperation::Decrypt | PkeyOperation::Sign => {
            (KeyInputContext::ConsumePrivate, "privateKey")
        }
    };
    let supports_oaep = matches!(operation, PkeyOperation::Encrypt | PkeyOperation::Decrypt);
    let prepared = PreparedAsymmetricKey::from_js(cx, key, key_context, name)?;
    let options = match key.downcast::<JSObject>() {
        Some(key) => RsaCipherOptions::from_js(cx, key)?,
        None => RsaCipherOptions::default(),
    };
    let encoding = options.encoding.unwrap_or(JsLocal::UNDEFINED);
    let buffer = ByteSource::validate(cx, buffer, &"buffer", encoding)?;

    let mut oaep_md = optional_digest_by_name(&cx.heap, options.oaep_hash)?;
    let mut mgf1_md = optional_digest_by_name(&cx.heap, options.mgf1_hash)?;
    let key = prepared.into_pkey(cx)?;
    let padding = options.padding.unwrap_or(if supports_oaep {
        RSA_PKCS1_OAEP_PADDING
    } else {
        RSA_PKCS1_PADDING
    });

    let _clear = ClearErrorOnReturn::new();
    let output = {
        let heap = &cx.heap;
        let mut buffer = buffer.read(heap)?;
        check_size_int32(heap, buffer.len(), "buffer is too long")?;
        let mut label = ByteSource::read_or_empty(options.oaep_label, heap)?;
        check_size_int32(heap, label.len(), "oaepLabel is too big")?;
        // OpenSSL ignores the options of OAEP for another padding, and BoringSSL fails.
        if supports_oaep && padding != RSA_PKCS1_OAEP_PADDING {
            (oaep_md, mgf1_md, label) = (None, None, Bytes::Borrowed(&[]));
        }
        let cipher = PkeyCipher::new(&key, operation);
        if matches!((&cipher, operation), (Some(_), PkeyOperation::Decrypt))
            && padding == RSA_PKCS1_PADDING
        {
            let message = "RSA_PKCS1_PADDING is no longer supported for private decryption";
            return Err(error_with_code(heap, ErrorCode::INVALID_ARG_VALUE, message));
        }
        let buffer = buffer.make_stable_prefix(key.size())?;
        cipher.and_then(|cipher| {
            let ctx = cipher.pkey_ctx();
            let ok = ctx.set_rsa_padding(padding)
                && oaep_md.is_none_or(|md| ctx.set_rsa_oaep_md(md))
                && mgf1_md.is_none_or(|md| ctx.set_rsa_mgf1_md(md))
                && ctx.set_rsa_oaep_label(label.as_racy_bytes());
            ok.then(|| cipher.run(buffer))?
        })
    };
    let output = output.ok_or_else(|| take_crypto_error(cx))?;
    cx.heap.create_sensitive_buffer(&output)
}

pub(crate) fn public_encrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    rsa_cipher(cx, PkeyOperation::Encrypt, key, buffer)
}

pub(crate) fn public_decrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    rsa_cipher(cx, PkeyOperation::VerifyRecover, key, buffer)
}

pub(crate) fn private_encrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    rsa_cipher(cx, PkeyOperation::Sign, key, buffer)
}

pub(crate) fn private_decrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    rsa_cipher(cx, PkeyOperation::Decrypt, key, buffer)
}
