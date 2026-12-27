//! <https://w3c.github.io/webcrypto/#algorithm-normalization-normalize-an-algorithm>
//!
//! A getter sees the order of the statements here: the members are converted, the lengths of the
//! buffers are checked, and last the hash is normalized.

use std::sync::Arc;

use bun_core::WTFString;
use bun_webcrypto::ErrorKind::NotSupported;
use bun_webcrypto::{
    Algorithm, CipherParams, DeriveParams, Error, Family, GenerateParams, Hash, ImportParams, Key,
    LengthParams, SignParams, Source as _,
};

use super::CryptoKey;
use super::convert::{BigInteger, Buffer, Convert, Dictionary, Member, object};
use super::settle::{Failure, Fallible};
use crate::bindgen::{JsLocal, JsScope, Result};
use crate::{ErrorCode, JSObject, JSString};

/// A longer one is not worth transcoding.
pub(super) const MAX_NAME_LEN: usize = 32;

/// `AlgorithmIdentifier`.
#[derive(Clone, Copy)]
pub(super) enum Identifier<'a> {
    Object(JsLocal<'a, JSObject>),
    String(JsLocal<'a, JSString>),
}

impl<'a> Convert<'a> for Identifier<'a> {
    const NAME: &'static str = "(object or DOMString)";
    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        match value.downcast() {
            Some(object) => Buffer::in_union(&cx.heap, value).map(|_| Self::Object(object)),
            None => to_string(cx, value).map(Self::String),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Name {
    Keyed(Algorithm),
    Hash(Hash),
    RsaesPkcs1,
    Unknown,
}

bun_core::comptime_string_map! {
    /// In lowercase.
    static NAMES: Name = {
        b"hmac" => Name::Keyed(Algorithm::Hmac),
        b"aes-gcm" => Name::Keyed(Algorithm::AesGcm),
        b"aes-cbc" => Name::Keyed(Algorithm::AesCbc),
        b"aes-ctr" => Name::Keyed(Algorithm::AesCtr),
        b"aes-cfb-8" => Name::Keyed(Algorithm::AesCfb8),
        b"aes-kw" => Name::Keyed(Algorithm::AesKw),
        b"chacha20-poly1305" => Name::Keyed(Algorithm::ChaCha20Poly1305),
        b"hkdf" => Name::Keyed(Algorithm::Hkdf),
        b"pbkdf2" => Name::Keyed(Algorithm::Pbkdf2),
        b"ecdsa" => Name::Keyed(Algorithm::Ecdsa),
        b"ecdh" => Name::Keyed(Algorithm::Ecdh),
        b"ed25519" => Name::Keyed(Algorithm::Ed25519),
        b"x25519" => Name::Keyed(Algorithm::X25519),
        b"rsassa-pkcs1-v1_5" => Name::Keyed(Algorithm::RsassaPkcs1),
        b"rsa-pss" => Name::Keyed(Algorithm::RsaPss),
        b"rsa-oaep" => Name::Keyed(Algorithm::RsaOaep),
        b"ml-dsa-44" => Name::Keyed(Algorithm::MlDsa44),
        b"ml-dsa-65" => Name::Keyed(Algorithm::MlDsa65),
        b"ml-dsa-87" => Name::Keyed(Algorithm::MlDsa87),
        b"ml-kem-768" => Name::Keyed(Algorithm::MlKem768),
        b"ml-kem-1024" => Name::Keyed(Algorithm::MlKem1024),
        b"sha-256" => Name::Hash(Hash::Sha256),
        b"sha-1" => Name::Hash(Hash::Sha1),
        b"sha-512" => Name::Hash(Hash::Sha512),
        b"sha-384" => Name::Hash(Hash::Sha384),
        b"sha-224" => Name::Hash(Hash::Sha224),
        b"sha3-256" => Name::Hash(Hash::Sha3_256),
        b"sha3-384" => Name::Hash(Hash::Sha3_384),
        b"sha3-512" => Name::Hash(Hash::Sha3_512),
        b"rsaes-pkcs1-v1_5" => Name::RsaesPkcs1,
    };
}

/// Every algorithm has a row, and the row has its name.
const _: () = {
    let mut rows = __ComptimeStringMap_NAMES::ENTRIES;
    let mut named = 0;
    while let [(key, name), rest @ ..] = rows {
        rows = rest;
        let mut letters = *key;
        while let [letter, rest @ ..] = letters {
            assert!(!letter.is_ascii_uppercase());
            letters = rest;
        }
        let name = match name {
            Name::Keyed(algorithm) => algorithm.name(),
            Name::Hash(hash) => hash.name(),
            Name::RsaesPkcs1 | Name::Unknown => continue,
        };
        assert!(key.eq_ignore_ascii_case(name.as_bytes()));
        named += 1;
    }
    assert!(named == Algorithm::ALL.len() + Hash::ALL.len());
};

impl Name {
    #[inline(never)]
    fn of(name: &bun_core::String) -> Self {
        bun_removable_features::removable_definition!(WebCrypto, Self::of);
        if name.length() > MAX_NAME_LEN {
            return Self::Unknown;
        }
        name.in_map_case_insensitive(&NAMES)
            .unwrap_or(Self::Unknown)
    }

    fn keyed<'a>(self) -> Fallible<'a, Algorithm> {
        match self {
            Self::Keyed(algorithm) => Ok(algorithm),
            _ => Err(unrecognized()),
        }
    }

    /// For an operation that RSAES-PKCS1-v1_5 once had.
    fn keyed_unless_deprecated<'a>(self) -> Fallible<'a, Algorithm> {
        NotSupported.unless(
            self != Self::RsaesPkcs1,
            "RSAES-PKCS1-v1_5 support is deprecated",
        )?;
        self.keyed()
    }
}

fn unrecognized<'a>() -> Failure<'a> {
    Error::unrecognized_algorithm().into()
}

fn check_lens<'a>(buffers: &[Option<Buffer<'a>>]) -> Fallible<'a, ()> {
    Ok(buffers.iter().flatten().try_for_each(|it| it.check_len())?)
}

impl<'a> Identifier<'a> {
    fn name(self, cx: &mut JsScope<'a>) -> Result<'a, Name> {
        let name = match self {
            Self::String(name) => name,
            Self::Object(object) => {
                let it = Dictionary::new(object, "CryptoAlgorithmParameters");
                let name = it.get(cx, Member::Name)?;
                convert_name(cx, it, name)?
            }
        };
        Ok(Name::of(&*name.view(&cx.heap)?))
    }

    /// A string is `{ name }`, which can inherit the other members.
    fn to_dictionary(self, cx: &JsScope<'a>, name: &'static str) -> Result<'a, Dictionary<'a>> {
        let object = match self {
            Self::Object(object) => object,
            Self::String(name) => object(&cx.heap, &[(Member::Name, name.as_value())])?,
        };
        Ok(Dictionary::new(object, name))
    }

    /// It has `name` too, which is read a second time and ignored.
    fn dictionary(self, cx: &mut JsScope<'a>, name: &'static str) -> Result<'a, Dictionary<'a>> {
        let it = self.to_dictionary(cx, name)?;
        let name = it.get(cx, Member::Name)?;
        convert_name(cx, it, name)?;
        Ok(it)
    }

    fn only_hash(self, cx: &mut JsScope<'a>, name: &'static str) -> Fallible<'a, Hash> {
        let hash: Self = self.dictionary(cx, name)?.required(cx, Member::Hash)?;
        hash.for_digest(cx)
    }

    fn aes_length(self, cx: &mut JsScope<'a>) -> Result<'a, u16> {
        self.dictionary(cx, "AesKeyParams")?
            .required(cx, Member::Length)
    }

    fn named_curve(self, cx: &mut JsScope<'a>) -> Result<'a, WTFString> {
        self.dictionary(cx, "EcKeyParams")?
            .required(cx, Member::NamedCurve)
    }

    fn hmac(self, cx: &mut JsScope<'a>) -> Fallible<'a, (Hash, Option<u32>)> {
        let it = self.dictionary(cx, "HmacKeyParams")?;
        let hash: Self = it.required(cx, Member::Hash)?;
        let length = it.optional(cx, Member::Length)?;
        Ok((hash.for_digest(cx)?, length))
    }

    fn aead(
        self,
        cx: &mut JsScope<'a>,
        name: &'static str,
    ) -> Fallible<'a, CipherParams<Buffer<'a>>> {
        let it = self.dictionary(cx, name)?;
        let additional_data = it.optional(cx, Member::AdditionalData)?;
        let iv = it.required(cx, Member::Iv)?;
        let tag_length = it.optional(cx, Member::TagLength)?;
        check_lens(&[additional_data, Some(iv)])?;
        Ok(CipherParams::Aead {
            additional_data,
            iv,
            tag_length,
        })
    }

    /// Both members are read before either is converted, and an error calls `public` `publicKey`.
    fn public_key(self, cx: &mut JsScope<'a>, name: &'static str) -> Result<'a, Arc<Key>> {
        let it = self.to_dictionary(cx, name)?;
        let (algorithm, key) = (it.get(cx, Member::Name)?, it.get(cx, Member::Public)?);
        convert_name(cx, it, algorithm)?;
        let key = key.ok_or_else(|| it.missing(&cx.heap, Member::PublicKey, "CryptoKey"))?;
        CryptoKey::of(key).ok_or_else(|| {
            let message = format_args!("Member {name}.publicKey must be an instance of CryptoKey");
            cx.heap
                .error_with_code(ErrorCode::ERR_INVALID_ARG_TYPE, message)
        })
    }

    pub(super) fn for_digest(self, cx: &mut JsScope<'a>) -> Fallible<'a, Hash> {
        match self.name(cx)? {
            Name::Hash(hash) => Ok(hash),
            _ => Err(unrecognized()),
        }
    }

    pub(super) fn for_cipher(
        self,
        cx: &mut JsScope<'a>,
    ) -> Fallible<'a, (Algorithm, CipherParams<Buffer<'a>>)> {
        let algorithm = self.name(cx)?.keyed_unless_deprecated()?;
        let params = match algorithm {
            Algorithm::AesGcm => self.aead(cx, "AesGcmParams")?,
            Algorithm::ChaCha20Poly1305 => self.aead(cx, "AeadParams")?,
            Algorithm::AesCbc | Algorithm::AesCfb8 => {
                let iv: Buffer<'a> = self
                    .dictionary(cx, "AesCbcCfbParams")?
                    .required(cx, Member::Iv)?;
                iv.check_len()?;
                CipherParams::Iv { iv }
            }
            Algorithm::AesCtr => {
                let it = self.dictionary(cx, "AesCtrParams")?;
                let counter: Buffer<'a> = it.required(cx, Member::Counter)?;
                let length = it.required(cx, Member::Length)?;
                counter.check_len()?;
                CipherParams::Counter { counter, length }
            }
            Algorithm::RsaOaep => {
                let label = self
                    .dictionary(cx, "RsaOaepParams")?
                    .optional(cx, Member::Label)?;
                check_lens(&[label])?;
                CipherParams::Oaep { label }
            }
            _ => return Err(unrecognized()),
        };
        Ok((algorithm, params))
    }

    pub(super) fn is_key_wrap(self, cx: &mut JsScope<'a>) -> Fallible<'a, bool> {
        Ok(self.name(cx)? == Name::Keyed(Algorithm::AesKw))
    }

    /// AES-KW, which has no parameters, or else a cipher.
    pub(super) fn for_wrapping(
        self,
        cx: &mut JsScope<'a>,
    ) -> Fallible<'a, (Algorithm, Option<CipherParams<Buffer<'a>>>)> {
        if self.is_key_wrap(cx)? {
            return Ok((Algorithm::AesKw, None));
        }
        let (algorithm, params) = self.for_cipher(cx)?;
        Ok((algorithm, Some(params)))
    }

    pub(super) fn for_signature(
        self,
        cx: &mut JsScope<'a>,
    ) -> Fallible<'a, (Algorithm, SignParams<Buffer<'a>>)> {
        let algorithm = self.name(cx)?.keyed()?;
        let params = match algorithm {
            Algorithm::Hmac => SignParams::Hmac,
            Algorithm::RsassaPkcs1 => SignParams::RsassaPkcs1,
            Algorithm::Ed25519 => SignParams::Ed25519,
            Algorithm::Ecdsa => SignParams::Ecdsa {
                hash: self.only_hash(cx, "EcdsaParams")?,
            },
            Algorithm::RsaPss => SignParams::RsaPss {
                salt_length: self
                    .dictionary(cx, "RsaPssParams")?
                    .required(cx, Member::SaltLength)?,
            },
            Algorithm::MlDsa44 | Algorithm::MlDsa65 | Algorithm::MlDsa87 => {
                let context = self
                    .dictionary(cx, "ContextParams")?
                    .optional(cx, Member::Context)?;
                check_lens(&[context])?;
                SignParams::MlDsa { context }
            }
            _ => return Err(unrecognized()),
        };
        Ok((algorithm, params))
    }

    pub(super) fn for_generation(
        self,
        cx: &mut JsScope<'a>,
    ) -> Fallible<'a, (Algorithm, GenerateParams)> {
        let algorithm = self.name(cx)?.keyed_unless_deprecated()?;
        let params = match algorithm.family() {
            Family::ChaCha | Family::Okp(_) | Family::Akp(_) => GenerateParams::None,
            Family::Aes => GenerateParams::Aes {
                length: self.aes_length(cx)?,
            },
            Family::Ec => GenerateParams::Ec {
                named_curve: self.named_curve(cx)?,
            },
            Family::Hmac => {
                let (hash, length) = self.hmac(cx)?;
                GenerateParams::Hmac { hash, length }
            }
            Family::Rsa => {
                let it = self.dictionary(cx, "RsaHashedKeyGenParams")?;
                let modulus_length = it.required(cx, Member::ModulusLength)?;
                let BigInteger(exponent) = it.required(cx, Member::PublicExponent)?;
                let hash: Self = it.required(cx, Member::Hash)?;
                exponent.check_len()?;
                GenerateParams::Rsa {
                    hash: hash.for_digest(cx)?,
                    modulus_length,
                    public_exponent: exponent.copy()?,
                }
            }
            Family::Kdf => return Err(unrecognized()),
        };
        Ok((algorithm, params))
    }

    pub(super) fn for_import(
        self,
        cx: &mut JsScope<'a>,
    ) -> Fallible<'a, (Algorithm, ImportParams)> {
        let algorithm = self.name(cx)?.keyed_unless_deprecated()?;
        let params = match algorithm.family() {
            Family::Aes | Family::ChaCha | Family::Kdf | Family::Okp(_) | Family::Akp(_) => {
                ImportParams::None
            }
            Family::Rsa => ImportParams::Rsa {
                hash: self.only_hash(cx, "RsaHashedImportParams")?,
            },
            Family::Ec => ImportParams::Ec {
                named_curve: self.named_curve(cx)?,
            },
            Family::Hmac => {
                let (hash, length) = self.hmac(cx)?;
                ImportParams::Hmac { hash, length }
            }
        };
        Ok((algorithm, params))
    }

    pub(super) fn for_key_length(self, cx: &mut JsScope<'a>) -> Fallible<'a, LengthParams> {
        Ok(match self.name(cx)?.keyed()?.family() {
            Family::ChaCha => LengthParams::ChaCha,
            Family::Kdf => LengthParams::Kdf,
            Family::Aes => LengthParams::Aes {
                length: self.aes_length(cx)?,
            },
            Family::Hmac => {
                let (hash, length) = self.hmac(cx)?;
                LengthParams::Hmac { hash, length }
            }
            Family::Rsa | Family::Ec | Family::Okp(_) | Family::Akp(_) => {
                return Err(unrecognized());
            }
        })
    }

    pub(super) fn for_derivation(
        self,
        cx: &mut JsScope<'a>,
    ) -> Fallible<'a, (Algorithm, DeriveParams<Buffer<'a>>)> {
        let algorithm = self.name(cx)?.keyed()?;
        let params = match algorithm {
            Algorithm::Ecdh => DeriveParams::Agreement {
                public: self.public_key(cx, "EcdhKeyDeriveParams")?,
            },
            Algorithm::X25519 => DeriveParams::Agreement {
                public: self.public_key(cx, "X25519Params")?,
            },
            Algorithm::Hkdf => {
                let it = self.dictionary(cx, "HkdfParams")?;
                let hash: Self = it.required(cx, Member::Hash)?;
                let info = it.required(cx, Member::Info)?;
                let salt = it.required(cx, Member::Salt)?;
                check_lens(&[Some(info), Some(salt)])?;
                DeriveParams::Hkdf {
                    hash: hash.for_digest(cx)?,
                    info,
                    salt,
                }
            }
            Algorithm::Pbkdf2 => {
                let it = self.dictionary(cx, "Pbkdf2Params")?;
                let hash: Self = it.required(cx, Member::Hash)?;
                let iterations = it.required(cx, Member::Iterations)?;
                let salt: Buffer<'a> = it.required(cx, Member::Salt)?;
                salt.check_len()?;
                DeriveParams::Pbkdf2 {
                    hash: hash.for_digest(cx)?,
                    iterations,
                    salt,
                }
            }
            _ => return Err(unrecognized()),
        };
        Ok((algorithm, params))
    }

    pub(super) fn for_kem(self, cx: &mut JsScope<'a>) -> Fallible<'a, Algorithm> {
        match self.name(cx)? {
            Name::Keyed(it @ (Algorithm::MlKem768 | Algorithm::MlKem1024)) => Ok(it),
            _ => Err(unrecognized()),
        }
    }
}

fn convert_name<'a>(
    cx: &mut JsScope<'a>,
    dictionary: Dictionary<'a>,
    name: Option<JsLocal<'a>>,
) -> Result<'a, JsLocal<'a, JSString>> {
    match name {
        Some(name) => to_string(cx, name),
        None => Err(dictionary.missing(&cx.heap, Member::Name, WTFString::NAME)),
    }
}

/// `ToString`, without the call for the usual string. A rope is resolved, or fails, here.
fn to_string<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, JsLocal<'a, JSString>> {
    match value.as_string() {
        Some(string) if string.flat_latin1().is_some() => Ok(string),
        _ => Ok(value.to_string(cx)?),
    }
}
