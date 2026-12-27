//! <https://w3c.github.io/webcrypto/#algorithm-normalization-normalize-an-algorithm>
//!
//! A getter sees the order of the statements here: the members are converted, the lengths of the
//! buffers are checked, the hash is normalized, and last the buffers are copied.

use std::sync::Arc;

use bun_core::{WTFString, WTFStringImplExt as _};
use bun_webcrypto::ErrorKind::NotSupported;
use bun_webcrypto::{
    self as webcrypto, Algorithm, CipherParams, Curve, DeriveParams, Error, Family, GenerateParams,
    Hash, ImportParams, Key, LengthParams, RsaPadding, SignParams, Xof, XofAlgorithm,
};

use super::CryptoKey;
use super::convert::{
    AnyBuffer, BigInteger, Buffer, Convert, Dictionary, Extent, Member, Place, object,
};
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

    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>, _: Place) -> Result<'a, Self> {
        Self::new(cx, value)
    }
}

impl<'a> Convert<'a> for JsLocal<'a, JSString> {
    const NAME: &'static str = WTFString::NAME;

    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>, _: Place) -> Result<'a, Self> {
        Ok(value.to_string(cx)?)
    }
}

/// `public` of `EcdhKeyDeriveParams`.
struct PublicKey(Arc<Key>);

impl<'a> Convert<'a> for PublicKey {
    const NAME: &'static str = "CryptoKey";

    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>, _: Place) -> Result<'a, Self> {
        CryptoKey::of(value).map(Self).ok_or_else(|| {
            let message =
                format_args!("Member EcdhKeyDeriveParams.public must be an instance of CryptoKey");
            cx.heap
                .error_with_code(ErrorCode::ERR_INVALID_ARG_TYPE, message)
        })
    }
}

pub(super) enum DigestParams {
    Hash(Hash),
    Xof(Xof),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Name {
    Keyed(Algorithm),
    Hash(Hash),
    Xof(XofAlgorithm),
    RsaesPkcs1,
    Unknown,
}

impl Name {
    #[inline(never)]
    fn of(name: &bun_core::String) -> Self {
        bun_removable_features::removable_definition!(WebCrypto, Self::of);
        if name.length() > MAX_NAME_LEN {
            return Self::Unknown;
        }
        let name = name.to_utf8();
        let is = |known: &str| name.eq_ignore_ascii_case(known.as_bytes());
        if let Some(&hash) = Hash::ALL.iter().find(|it| is(it.name())) {
            return Self::Hash(hash);
        }
        if let Some(&algorithm) = Algorithm::ALL.iter().find(|it| is(it.name())) {
            return Self::Keyed(algorithm);
        }
        match XofAlgorithm::ALL.iter().find(|it| is(it.name())) {
            Some(&algorithm) => Self::Xof(algorithm),
            None if is("RSAES-PKCS1-v1_5") => Self::RsaesPkcs1,
            None => Self::Unknown,
        }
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

fn copy_if_any(buffer: Option<Buffer<'_>>, extent: Extent) -> webcrypto::Result<Vec<u8>> {
    buffer.map_or_else(|| Ok(Vec::new()), |it| it.copy(extent))
}

impl<'a> Identifier<'a> {
    pub(super) fn new(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        let Some(object) = value.downcast() else {
            return Ok(Self::String(value.to_string(cx)?));
        };
        match AnyBuffer::of(value) {
            Some(it) if it.is_resizable => {
                let view = if it.is_view { "View" } else { "" };
                Err(cx
                    .heap
                    .type_error(format_args!("ArrayBuffer{view} cannot be resizable")))
            }
            _ => Ok(Self::Object(object)),
        }
    }

    fn name(self, cx: &mut JsScope<'a>) -> Result<'a, Name> {
        let name = match self {
            Self::String(name) => name,
            Self::Object(object) => {
                Dictionary::new(object, "CryptoAlgorithmParameters").required(cx, Member::Name)?
            }
        };
        Ok(Name::of(&*name.view(&cx.heap)?))
    }

    /// A string is `{ name }`, which can inherit the other members.
    fn dictionary(self, cx: &JsScope<'a>, name: &'static str) -> Result<'a, Dictionary<'a>> {
        let object = match self {
            Self::Object(object) => object,
            Self::String(name) => object(&cx.heap, &[(Member::Name, name.as_value())])?,
        };
        Ok(Dictionary::new(object, name))
    }

    /// As the `hash` of the dictionary with that name.
    fn for_hash_of(self, cx: &mut JsScope<'a>, name: &str) -> Fallible<'a, Hash> {
        match self.for_digest(cx, Extent::Prefix)? {
            DigestParams::Hash(hash) => Ok(hash),
            DigestParams::Xof(_) => Err(NotSupported
                .with(format!("Only SHA hashes are supported in {name}"))
                .into()),
        }
    }

    fn only_hash(self, cx: &mut JsScope<'a>, name: &'static str) -> Fallible<'a, Hash> {
        let hash: Self = self.dictionary(cx, name)?.required(cx, Member::Hash)?;
        hash.for_hash_of(cx, name)
    }

    fn aes_length(self, cx: &mut JsScope<'a>) -> Result<'a, LengthParams> {
        let length = self
            .dictionary(cx, "AesKeyParams")?
            .required(cx, Member::Length)?;
        Ok(LengthParams::Aes { length })
    }

    fn named_curve(self, cx: &mut JsScope<'a>) -> Result<'a, Option<Curve>> {
        let name: WTFString = self
            .dictionary(cx, "EcKeyParams")?
            .required(cx, Member::NamedCurve)?;
        let name = name.to_encoded_slice();
        Ok((Curve::ALL.into_iter()).find(|it| name.eq_ascii(it.name().as_bytes())))
    }

    fn hmac(self, cx: &mut JsScope<'a>, name: &'static str) -> Fallible<'a, (Hash, Option<u32>)> {
        let it = self.dictionary(cx, name)?;
        let hash: Self = it.required(cx, Member::Hash)?;
        let length = it.optional(cx, Member::Length)?;
        Ok((hash.for_hash_of(cx, name)?, length))
    }

    fn aead(
        self,
        cx: &mut JsScope<'a>,
        name: &'static str,
        extent: Extent,
    ) -> Fallible<'a, CipherParams> {
        let it = self.dictionary(cx, name)?;
        let additional_data: Option<Buffer<'a>> = it.optional(cx, Member::AdditionalData)?;
        let iv: Buffer<'a> = it.required(cx, Member::Iv)?;
        let tag_length = it.optional(cx, Member::TagLength)?;
        additional_data.as_ref().map_or(Ok(()), Buffer::check_len)?;
        Ok(CipherParams::Aead {
            iv: iv.copy(extent)?,
            additional_data: copy_if_any(additional_data, extent)?,
            tag_length,
        })
    }

    #[cold]
    fn xof(
        self,
        cx: &mut JsScope<'a>,
        algorithm: XofAlgorithm,
        extent: Extent,
    ) -> Fallible<'a, Xof> {
        let it = self.dictionary(cx, algorithm.dictionary_name())?;
        let (mut domain_separation, mut customization) = (None, None);
        if algorithm.is_turbo_shake() {
            domain_separation = it.optional(cx, Member::DomainSeparation)?;
        } else {
            customization = it.optional(cx, Member::Customization)?;
        }
        Ok(Xof {
            algorithm,
            output_length: it.required(cx, Member::OutputLength)?,
            domain_separation,
            customization: copy_if_any(customization, extent)?,
        })
    }

    pub(super) fn for_digest(
        self,
        cx: &mut JsScope<'a>,
        extent: Extent,
    ) -> Fallible<'a, DigestParams> {
        match self.name(cx)? {
            Name::Hash(hash) => Ok(DigestParams::Hash(hash)),
            Name::Xof(algorithm) => self.xof(cx, algorithm, extent).map(DigestParams::Xof),
            _ => Err(unrecognized()),
        }
    }

    pub(super) fn for_cipher(
        self,
        cx: &mut JsScope<'a>,
        extent: Extent,
    ) -> Fallible<'a, (Algorithm, CipherParams)> {
        let algorithm = self.name(cx)?.keyed_unless_deprecated()?;
        let params = match algorithm {
            Algorithm::AesGcm => self.aead(cx, "AesGcmParams", extent)?,
            Algorithm::ChaCha20Poly1305 => self.aead(cx, "AeadParams", extent)?,
            Algorithm::AesCbc | Algorithm::AesCfb8 => {
                let iv: Buffer<'a> = self
                    .dictionary(cx, "AesCbcCfbParams")?
                    .required(cx, Member::Iv)?;
                CipherParams::Iv {
                    iv: iv.copy(extent)?,
                }
            }
            Algorithm::AesCtr => {
                let it = self.dictionary(cx, "AesCtrParams")?;
                let counter: Buffer<'a> = it.required(cx, Member::Counter)?;
                CipherParams::Counter {
                    length: it.required(cx, Member::Length)?,
                    counter: counter.copy(extent)?,
                }
            }
            Algorithm::RsaOaep => {
                let label = self
                    .dictionary(cx, "RsaOaepParams")?
                    .optional(cx, Member::Label)?;
                CipherParams::Oaep {
                    label: copy_if_any(label, extent)?,
                }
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
    ) -> Fallible<'a, (Algorithm, Option<CipherParams>)> {
        if self.is_key_wrap(cx)? {
            return Ok((Algorithm::AesKw, None));
        }
        let (algorithm, params) = self.for_cipher(cx, Extent::All)?;
        Ok((algorithm, Some(params)))
    }

    pub(super) fn for_signature(
        self,
        cx: &mut JsScope<'a>,
        extent: Extent,
    ) -> Fallible<'a, (Algorithm, SignParams)> {
        let algorithm = self.name(cx)?.keyed()?;
        let params = match algorithm {
            Algorithm::Hmac => SignParams::Hmac,
            Algorithm::RsassaPkcs1 => SignParams::Rsa(RsaPadding::Pkcs1),
            Algorithm::Ed25519 => SignParams::Ed25519,
            Algorithm::Ecdsa => SignParams::Ecdsa(self.only_hash(cx, "EcdsaParams")?),
            Algorithm::RsaPss => SignParams::Rsa(RsaPadding::Pss {
                salt_len: self
                    .dictionary(cx, "RsaPssParams")?
                    .required(cx, Member::SaltLength)?,
            }),
            Algorithm::MlDsa44 | Algorithm::MlDsa65 | Algorithm::MlDsa87 => {
                let context = self
                    .dictionary(cx, "ContextParams")?
                    .optional(cx, Member::Context)?;
                SignParams::MlDsa {
                    context: copy_if_any(context, extent)?,
                }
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
            Family::Okp(_) | Family::Akp(_) => GenerateParams::None,
            Family::ChaCha => GenerateParams::Secret(LengthParams::ChaCha),
            Family::Aes => GenerateParams::Secret(self.aes_length(cx)?),
            Family::Ec => GenerateParams::Ec {
                curve: self.named_curve(cx)?,
            },
            Family::Hmac => {
                let (hash, length) = self.hmac(cx, "HmacKeyGenParams")?;
                GenerateParams::Secret(LengthParams::Hmac { hash, length })
            }
            Family::Rsa => {
                let name = "RsaHashedKeyGenParams";
                let it = self.dictionary(cx, name)?;
                let modulus_length = it.required(cx, Member::ModulusLength)?;
                let exponent: BigInteger<'a> = it.required(cx, Member::PublicExponent)?;
                let hash: Self = it.required(cx, Member::Hash)?;
                exponent.0.check_len()?;
                GenerateParams::Rsa {
                    hash: hash.for_hash_of(cx, name)?,
                    modulus_length,
                    public_exponent: exponent.to_u32(&cx.heap),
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
                curve: self.named_curve(cx)?,
            },
            Family::Hmac => {
                let (hash, length) = self.hmac(cx, "HmacImportParams")?;
                ImportParams::Hmac { hash, length }
            }
        };
        Ok((algorithm, params))
    }

    pub(super) fn for_export(self, cx: &mut JsScope<'a>) -> Fallible<'a, Algorithm> {
        match self.name(cx)? {
            Name::Keyed(it) if it.is_exportable() => Ok(it),
            _ => Err(unrecognized()),
        }
    }

    pub(super) fn for_key_length(self, cx: &mut JsScope<'a>) -> Fallible<'a, LengthParams> {
        Ok(match self.name(cx)?.keyed()?.family() {
            Family::ChaCha => LengthParams::ChaCha,
            Family::Kdf => LengthParams::Kdf,
            Family::Aes => self.aes_length(cx)?,
            Family::Hmac => {
                let (hash, length) = self.hmac(cx, "HmacImportParams")?;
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
        extent: Extent,
    ) -> Fallible<'a, (Algorithm, DeriveParams)> {
        let algorithm = self.name(cx)?.keyed()?;
        let params = match algorithm {
            Algorithm::Ecdh | Algorithm::X25519 => {
                let PublicKey(public) = self
                    .dictionary(cx, "EcdhKeyDeriveParams")?
                    .required(cx, Member::Public)?;
                DeriveParams::Agreement { public }
            }
            Algorithm::Hkdf => {
                let name = "HkdfParams";
                let it = self.dictionary(cx, name)?;
                let hash: Self = it.required(cx, Member::Hash)?;
                let info: Buffer<'a> = it.required(cx, Member::Info)?;
                let salt: Buffer<'a> = it.required(cx, Member::Salt)?;
                info.check_len()?;
                salt.check_len()?;
                DeriveParams::Hkdf {
                    hash: hash.for_hash_of(cx, name)?,
                    salt: salt.copy(extent)?.into(),
                    info: info.copy(extent)?,
                }
            }
            Algorithm::Pbkdf2 => {
                let name = "Pbkdf2Params";
                let it = self.dictionary(cx, name)?;
                let hash: Self = it.required(cx, Member::Hash)?;
                let iterations = it.required(cx, Member::Iterations)?;
                let salt: Buffer<'a> = it.required(cx, Member::Salt)?;
                salt.check_len()?;
                DeriveParams::Pbkdf2 {
                    hash: hash.for_hash_of(cx, name)?,
                    iterations,
                    salt: salt.copy(extent)?,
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
