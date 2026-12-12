//! The handle of `Cipheriv` and `Decipheriv`, and encryption with RSA.

#![forbid(unsafe_code)]

use core::cell::Cell;
use core::mem::MaybeUninit;

use bun_boringssl_sys::{
    CipherContext, CipherInitError, ClearErrorOnReturn, Direction, ERR_peek_error,
    EVP_CIPH_GCM_MODE, EVP_CIPH_STREAM_CIPHER, EVP_CIPHER, EVP_MAX_BLOCK_LENGTH, EVP_MD,
    EVP_get_cipherbynid, KeyOperation, KeyTransform, MarkPopErrorOnReturn, OBJ_nid2sn,
    RSA_PKCS1_OAEP_PADDING, RSA_PKCS1_PADDING,
};
use bun_core::RacyBytes;
use bun_core::vec::BorrowedBuf;
use bun_crypto::cipher;
use bun_crypto::error::Errors;
use bun_jsc::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result, to_js};
use bun_jsc::{BuiltinName, ErrorCode, JSArray, JSObject, JSValue};

use super::arguments::{
    Bytes, Context, Input, Text, atom, check_length, check_size, error, error_naming,
    explained_error, feed_copies, keyword, library_error, member, optional_object, string_option,
    uint_option,
};
use super::key_input::{Asymmetric, Purpose, Secret};
use crate::generated_bindgen::node_crypto_binding::CipherInfo;

type Buffer<'a> = JsLocal<'a, BufferSource>;

const LONGEST_TAG: usize = 16;

#[derive(Clone, Copy)]
enum Tag {
    /// The mode has none.
    Absent,
    Pending,
    Set,
    Computed([u8; LONGEST_TAG]),
}

pub(crate) struct Cipher {
    context: Context<CipherContext>,
    tag: Cell<Tag>,
    tag_length: u8,
    direction: Direction,
}

#[cold]
fn invalid_state<'a>(heap: &JsHeap<'a>, operation: &str) -> Error<'a> {
    let message = format_args!("Invalid state for operation {operation}");
    heap.error_with_code(ErrorCode::CRYPTO_INVALID_STATE, message)
}

#[cold]
fn invalid_tag_length<'a>(heap: &JsHeap<'a>, length: usize) -> Error<'a> {
    let message = format_args!("Invalid authentication tag length: {length}");
    heap.error_with_code(ErrorCode::CRYPTO_INVALID_AUTH_TAG, message)
}

/// The stack has the error that is reported, too.
#[cold]
fn unsupported_state<'a>(cx: &mut JsScope<'a>, fallback: &str) -> Error<'a> {
    cx.crypto_error(&Errors::take_with(ERR_peek_error()), fallback)
}

/// Whether there is an option that is for ciphers that BoringSSL does not have.
fn has_option<'a>(
    cx: &mut JsScope<'a>,
    key: &str,
    value: JsLocal<'a>,
    (values, listed): (&[(&str, ())], &str),
) -> Result<'a, bool> {
    if value.is_undefined() || keyword(&cx.heap, value, values)?.is_some() {
        return Ok(!value.is_undefined());
    }
    let reason = format_args!("must be one of: {listed}");
    Err(cx.invalid_arg_value_because(&format_args!("options.{key}"), value, &reason))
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
        const CTS_MODES: (&[(&str, ())], &str) = (
            &[("CS1", ()), ("CS2", ()), ("CS3", ())],
            "'CS1', 'CS2', 'CS3'",
        );
        const XTS_STANDARDS: (&[(&str, ())], &str) = (&[("GB", ()), ("IEEE", ())], "'GB', 'IEEE'");
        const LONGEST_GCM_IV: usize = 128;

        let name = cx.validate_string(name, &"cipher")?;
        let encoding = string_option(cx, options, "encoding")?;
        let key = Secret::new(cx, key, encoding)?;
        let iv = match iv.to_js().is_null() {
            true => None,
            false => Some(Input::attached(cx, iv, &"iv", JsLocal::UNDEFINED)?),
        };
        let tag_length = uint_option(cx, options, "authTagLength")?;
        let cts_mode = string_option(cx, options, "ctsMode")?;
        let xts_standard = string_option(cx, options, "xtsStandard")?;
        let has_cts_mode = has_option(cx, "ctsMode", cts_mode, CTS_MODES)?;
        let has_xts_standard = has_option(cx, "xtsStandard", xts_standard, XTS_STANDARDS)?;

        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        let key = key.read(heap)?;
        let given_iv = iv.map_or(Ok(Bytes::Borrowed(&[])), |it| it.read(heap))?;
        check_size(heap, given_iv.len(), "iv")?;
        let cipher = name
            .look_up(heap, cipher::by_name)?
            .ok_or_else(|| error(heap, ErrorCode::CRYPTO_UNKNOWN_CIPHER, "Unknown cipher"))?;

        let direction = match is_decipher {
            true => Direction::Decrypt,
            false => Direction::Encrypt,
        };
        let ignored_iv = [0; EVP_MAX_BLOCK_LENGTH];
        let iv = match given_iv.len() == 0 && cipher::iv_length(cipher) == 0 {
            true => RacyBytes::from(&ignored_iv[..cipher.iv_length()]),
            false => given_iv.racy(),
        };
        let context = match iv.len() > LONGEST_GCM_IV {
            true => Err(CipherInitError::IvLength),
            false => CipherContext::new(cipher, direction, key.racy(), iv),
        };
        drop((key, given_iv));
        let is_gcm = cipher.mode() == EVP_CIPH_GCM_MODE;
        match (context, tag_length.unwrap_or(LONGEST_TAG as u32)) {
            (Err(CipherInitError::IvLength), _) => {
                let message = "Invalid initialization vector";
                Err(error(heap, ErrorCode::CRYPTO_INVALID_IV, message))
            }
            _ if has_cts_mode || has_xts_standard => {
                let text = match has_cts_mode {
                    true => " does not support the ctsMode option",
                    false => " does not support the xtsStandard option",
                };
                let code = ErrorCode::CRYPTO_UNSUPPORTED_OPERATION;
                Err(error_naming(heap, code, "", name, text))
            }
            (_, length) if is_gcm && !matches!(length, 4 | 8 | 12..=16) => {
                Err(invalid_tag_length(heap, length as usize))
            }
            (Err(CipherInitError::KeyLength), _) => Err(error(
                heap,
                ErrorCode::CRYPTO_INVALID_KEYLEN,
                "Invalid key length",
            )),
            (Err(CipherInitError::Other), _) => {
                Err(library_error(cx, "Failed to initialize cipher"))
            }
            (Ok(context), length) => Ok(Self {
                context: Context::new(context),
                tag: Cell::new(if is_gcm { Tag::Pending } else { Tag::Absent }),
                tag_length: length as u8,
                direction,
            }),
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        usize::from(self.context.is_held()) * CipherContext::SIZE
    }

    /// It reads the bytes once for that, and again to decrypt them.
    fn authenticates_input(&self) -> bool {
        matches!(
            (self.tag.get(), self.direction),
            (Tag::Pending | Tag::Set, Direction::Decrypt)
        )
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, Buffer<'a>> {
        let data = Input::chunk(cx, data, encoding, is_from_stream)?;
        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        let output = data.unless_detached(heap)?.with(heap, |data| {
            check_length(heap, data.len(), "data")?;
            let room = (self.context.get(heap))
                .filter(|it| i32::try_from(data.len() + it.cipher().block_size()).is_ok())
                .map(|it| it.max_next_update(data.len()));
            match room {
                Some(room) => heap.create_buffer_with(room, |mut out| {
                    let ok = self.context.with(heap, |context| {
                        if !self.authenticates_input() {
                            return context.update(data, out);
                        }
                        let mut ok = true;
                        feed_copies(data, &mut |it| ok &= context.update(it, out.reborrow()));
                        ok
                    });
                    ok == Some(true)
                }),
                None => Ok(None),
            }
        })??;
        output.ok_or_else(|| unsupported_state(cx, "Trying to add data in unsupported state"))
    }

    pub(crate) fn r#final<'a>(&self, cx: &mut JsScope<'a>) -> Result<'a, Buffer<'a>> {
        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        let Some(mut context) = self.context.take() else {
            return Err(error(
                heap,
                ErrorCode::CRYPTO_INVALID_STATE,
                "Invalid state",
            ));
        };
        let mut room = [MaybeUninit::uninit(); 2 * EVP_MAX_BLOCK_LENGTH];
        let mut output = BorrowedBuf::from(&mut room[..]);
        let mut ok = context.finish(output.unfilled());
        if ok
            && matches!(
                (self.tag.get(), self.direction),
                (Tag::Pending, Direction::Encrypt)
            )
        {
            let mut tag = [0; LONGEST_TAG];
            let room = &mut tag[..self.tag_length.into()];
            ok = context.write_tag(BorrowedBuf::from(room).unfilled());
            if ok {
                self.tag.set(Tag::Computed(tag));
            }
        }
        match (ok, self.tag.get()) {
            (true, _) => {
                let buffer = match self.direction {
                    Direction::Encrypt => heap.create_buffer(output.filled()),
                    Direction::Decrypt => heap.create_buffer_for_secret(output.filled()),
                };
                bun_core::secure_zero(output.filled_mut());
                buffer
            }
            (false, Tag::Absent) => Err(unsupported_state(cx, "Unsupported state")),
            (false, _) => {
                let message = "Unsupported state or unable to authenticate data";
                Err(unsupported_state(cx, message))
            }
        }
    }

    pub(crate) fn set_auto_padding<'a>(&self, heap: &JsHeap<'a>, padding: bool) -> Result<'a, ()> {
        (self.context.with(heap, |it| it.set_padding(padding)))
            .ok_or_else(|| invalid_state(heap, "setAutoPadding"))
    }

    pub(crate) fn get_auth_tag<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Buffer<'a>> {
        match self.tag.get() {
            Tag::Computed(tag) => heap.create_buffer(&tag[..self.tag_length.into()]),
            _ => Err(invalid_state(heap, "getAuthTag")),
        }
    }

    pub(crate) fn set_auth_tag<'a>(
        &self,
        cx: &mut JsScope<'a>,
        tag: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let (tag, heap) = (Input::attached(cx, tag, &"buffer", encoding)?, &cx.heap);
        if !self.context.is_held()
            || !matches!(
                (self.tag.get(), self.direction),
                (Tag::Pending, Direction::Decrypt)
            )
        {
            return Err(invalid_state(heap, "setAuthTag"));
        }
        let tag = tag.read(heap)?;
        check_size(heap, tag.len(), "buffer")?;
        if tag.len() != self.tag_length.into() {
            return Err(invalid_tag_length(heap, tag.len()));
        }
        let _clear = ClearErrorOnReturn::enter();
        if self.context.with(heap, |it| it.set_tag(tag.racy())) != Some(true) {
            return Err(invalid_state(heap, "setAuthTag"));
        }
        self.tag.set(Tag::Set);
        Ok(())
    }

    pub(crate) fn set_aad<'a>(
        &self,
        cx: &mut JsScope<'a>,
        aad: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let encoding = string_option(cx, options, "encoding")?;
        uint_option(cx, options, "plaintextLength")?;
        let (aad, heap) = (Input::attached(cx, aad, &"aadbuf", encoding)?, &cx.heap);
        let _pop = MarkPopErrorOnReturn::enter();
        aad.with(heap, |aad| {
            check_size(heap, aad.len(), "buffer")?;
            if matches!(self.tag.get(), Tag::Absent)
                || self.context.with(heap, |it| it.update_aad(aad)) != Some(true)
            {
                return Err(invalid_state(heap, "setAAD"));
            }
            Ok(())
        })?
    }
}

pub(crate) fn get_ciphers<'a>(heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSArray>> {
    heap.create_array(bun_boringssl_sys::cipher_names(), |heap, name| {
        Ok(heap.create_latin1_string(name).as_value())
    })
}

pub(crate) fn get_cipher_info<'a>(
    cx: &mut JsScope<'a>,
    name_or_nid: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, Option<CipherInfo<'a>>> {
    let options = optional_object(cx, options)?;
    let lengths = [
        (member(cx, options, "keyLength")?, "options.keyLength"),
        (member(cx, options, "ivLength")?, "options.ivLength"),
    ];
    let mut tested = [None; 2];
    for (tested, (value, name)) in tested.iter_mut().zip(lengths) {
        if !value.is_undefined() {
            *tested = Some(cx.validate_uint32(value, &name)?);
        }
    }
    let cipher: Option<&'static EVP_CIPHER> = if let Some(name) = name_or_nid.as_string() {
        name.look_up(&cx.heap, cipher::by_name)?
    } else if let Some(nid) = name_or_nid.to_js().get_number() {
        EVP_get_cipherbynid(nid as i32).filter(|_| f64::from(nid as i32) == nid)
    } else {
        return Err(cx.invalid_arg_type(&"nameOrNid", "one of type string or number", name_or_nid));
    };
    let Some(cipher) = cipher else {
        return Ok(None);
    };
    let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
    let usual_iv_length = cipher::iv_length(cipher) as u32;
    let iv_length = tested[1].unwrap_or(usual_iv_length);
    if tested[0].is_some_and(|it| !cipher.takes_key_length(it as usize))
        || iv_length != usual_iv_length && cipher.mode() != EVP_CIPH_GCM_MODE
    {
        return Ok(None);
    }
    let number_if = |is_there: bool, number: u32| match is_there {
        true => to_js::u32(heap, number),
        false => Ok(JsLocal::UNDEFINED),
    };
    let name = OBJ_nid2sn(cipher.nid()).map_or(&[][..], |it| it.to_cstr().to_bytes());
    let has_blocks = cipher.mode() != EVP_CIPH_STREAM_CIPHER;
    Ok(Some(CipherInfo {
        mode: atom(heap, cipher::mode_label(cipher).as_bytes()),
        name: heap.create_latin1_string(&name.to_ascii_lowercase()),
        nid: cipher.nid(),
        key_length: tested[0].unwrap_or_else(|| cipher.key_length() as u32),
        block_size: number_if(has_blocks, cipher.block_size() as u32)?,
        iv_length: number_if(iv_length != 0, iv_length)?,
    }))
}

#[derive(Default)]
struct RsaOptions<'a> {
    padding: Option<i32>,
    oaep_hash: Option<Text<'a>>,
    mgf1_hash: Option<Text<'a>>,
    encoding: Option<JsLocal<'a>>,
    oaep_label: Option<Input<'a>>,
}

impl<'a> RsaOptions<'a> {
    fn read(cx: &mut JsScope<'a>, key: JsLocal<'a, JSObject>) -> Result<'a, Self> {
        let padding = key.get_named(cx, "padding")?;
        let oaep_hash = key.get_named(cx, "oaepHash")?;
        let mgf1_hash = key.get_named(cx, "mgf1Hash")?;
        let encoding = key.get(cx, BuiltinName::encoding)?;
        let oaep_label = key.get_named(cx, "oaepLabel")?;
        let mut name = |value: JsLocal<'a>, name: &str| match value.is_undefined() {
            true => Ok(None),
            false => cx.validate_string(value, &name).map(Some),
        };
        Ok(Self {
            oaep_hash: name(oaep_hash, "key.oaepHash")?,
            mgf1_hash: name(mgf1_hash, "key.mgf1Hash")?,
            encoding: Some(encoding),
            oaep_label: match oaep_label.is_undefined() {
                true => None,
                false => Some(Input::new(cx, oaep_label, &"key.oaepLabel", encoding)?),
            },
            padding: match padding.to_boolean() {
                true => {
                    let number = JSValue::js_number(padding.to_js().coerce_f64(cx.global())?);
                    Some(number.coerce_to_i32(cx.global())?)
                }
                false => None,
            },
        })
    }
}

fn digest_option<'a>(
    heap: &JsHeap<'a>,
    name: Option<Text<'a>>,
) -> Result<'a, Option<&'static EVP_MD>> {
    let Some(name) = name else {
        return Ok(None);
    };
    match name.look_up(heap, bun_crypto::digest::by_name)? {
        Some(md) => Ok(Some(md)),
        None => Err(error(
            heap,
            ErrorCode::OSSL_EVP_INVALID_DIGEST,
            "Invalid digest used",
        )),
    }
}

fn transform<'a>(
    cx: &mut JsScope<'a>,
    operation: KeyOperation,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    let (purpose, name) = match operation {
        KeyOperation::Encrypt | KeyOperation::VerifyRecover => (Purpose::ConsumePublic, "key"),
        KeyOperation::Decrypt | KeyOperation::Sign => (Purpose::ConsumePrivate, "privateKey"),
    };
    let is_cipher = matches!(operation, KeyOperation::Encrypt | KeyOperation::Decrypt);
    let prepared = Asymmetric::new(cx, key, purpose, name)?;
    let options = match key.downcast::<JSObject>() {
        Some(key) => RsaOptions::read(cx, key)?,
        None => RsaOptions::default(),
    };
    let encoding = options.encoding.unwrap_or(JsLocal::UNDEFINED);
    let buffer = Input::new(cx, buffer, &"buffer", encoding)?;

    let mut oaep_md = digest_option(&cx.heap, options.oaep_hash)?;
    let mut mgf1_md = digest_option(&cx.heap, options.mgf1_hash)?;
    let key = prepared.load(cx)?;
    let padding = options.padding.unwrap_or(match is_cipher {
        true => RSA_PKCS1_OAEP_PADDING,
        false => RSA_PKCS1_PADDING,
    });

    let _clear = ClearErrorOnReturn::enter();
    let output = {
        let heap = &cx.heap;
        let mut buffer = buffer.read(heap)?;
        check_length(heap, buffer.len(), "buffer")?;
        let mut label =
            (options.oaep_label).map_or(Ok(Bytes::Borrowed(&[])), |it| it.read(heap))?;
        check_size(heap, label.len(), "oaepLabel")?;
        // OpenSSL ignores them, and BoringSSL fails.
        if is_cipher && padding != RSA_PKCS1_OAEP_PADDING {
            (oaep_md, mgf1_md, label) = (None, None, Bytes::Borrowed(&[]));
        }
        let transform = KeyTransform::new(&key, operation);
        if matches!((&transform, operation), (Some(_), KeyOperation::Decrypt))
            && padding == RSA_PKCS1_PADDING
        {
            let message = "RSA_PKCS1_PADDING is no longer supported for private decryption";
            return Err(error(heap, ErrorCode::INVALID_ARG_VALUE, message));
        }
        let buffer = buffer.stable_within(key.size())?;
        transform.and_then(|transform| {
            let options = transform.options();
            let ok = options.set_rsa_padding(padding)
                && oaep_md.is_none_or(|md| options.set_rsa_oaep_md(md))
                && mgf1_md.is_none_or(|md| options.set_rsa_mgf1_md(md))
                && options.set_rsa_oaep_label(label.racy());
            ok.then(|| transform.run(buffer))?
        })
    };
    let output = output.ok_or_else(|| explained_error(cx))?;
    cx.heap.create_buffer_for_secret(&output)
}

pub(crate) fn public_encrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    transform(cx, KeyOperation::Encrypt, key, buffer)
}

pub(crate) fn public_decrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    transform(cx, KeyOperation::VerifyRecover, key, buffer)
}

pub(crate) fn private_encrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    transform(cx, KeyOperation::Sign, key, buffer)
}

pub(crate) fn private_decrypt<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    buffer: JsLocal<'a>,
) -> Result<'a, Buffer<'a>> {
    transform(cx, KeyOperation::Decrypt, key, buffer)
}
