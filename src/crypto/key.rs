//! Keys and their encodings.

use core::ffi::c_int;

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    Asn1Format, BioBytes, ClearErrorOnReturn, ERR_LIB_EVP, ERR_LIB_PEM, ERR_PACK, ERR_clear_error,
    ERR_get_error, ERR_peek_error, EVP_PKEY, EVP_PKEY_DH, EVP_PKEY_DSA, EVP_PKEY_EC,
    EVP_PKEY_ED25519, EVP_PKEY_ML_DSA_44, EVP_PKEY_ML_DSA_65, EVP_PKEY_ML_DSA_87,
    EVP_PKEY_ML_KEM_768, EVP_PKEY_ML_KEM_1024, EVP_PKEY_RSA, EVP_PKEY_X25519,
    EVP_R_UNSUPPORTED_ALGORITHM, KeyEncryption, KeyGenerator, MarkPopErrorOnReturn, OwnedBignum,
    OwnedDh, OwnedEvpPkey, OwnedX509, PEM_R_BAD_PASSWORD_READ, PEM_R_NO_START_LINE,
    PointConversionForm, RSA_F4, constant_time_eq, parse_pem, put_error, rand_bytes_buf,
};
use bun_core::{RacyBytes, SensitiveBytes};
use bun_ptr::{RefPtr, ThreadSafeRefCount};
use strum::VariantArray as _;

use crate::{ErrorQueue, ExportRawError, ParseKeyError, der};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum KeyType {
    Public,
    Private,
    Secret,
}

impl KeyType {
    pub fn name(self) -> &'static str {
        match self {
            Self::Public => "public",
            Self::Private => "private",
            Self::Secret => "secret",
        }
    }
}

#[derive(bun_ptr::ThreadSafeRefCounted)]
pub struct SecretKey {
    ref_count: ThreadSafeRefCount<Self>,
    bytes: SensitiveBytes,
}

impl SecretKey {
    pub fn new(mut bytes: SensitiveBytes) -> RefPtr<Self> {
        bytes.shrink();
        let ref_count = ThreadSafeRefCount::init();
        RefPtr::new(Self { ref_count, bytes })
    }
}

impl core::ops::Deref for SecretKey {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        &self.bytes
    }
}

#[derive(Clone)]
pub enum Key {
    /// It may share the `EVP_PKEY` of the private key that it was made from.
    Public(OwnedEvpPkey),
    Private(OwnedEvpPkey),
    Secret(RefPtr<SecretKey>),
}

impl Key {
    pub fn new_secret(bytes: SensitiveBytes) -> Self {
        Self::Secret(SecretKey::new(bytes))
    }

    pub fn generate_secret(len: usize) -> Result<Self, AllocError> {
        let mut bytes = SensitiveBytes::try_with_capacity(len)?;
        bytes.append_with(len, rand_bytes_buf);
        Ok(Self::new_secret(bytes))
    }

    pub fn key_type(&self) -> KeyType {
        match self {
            Self::Public(_) => KeyType::Public,
            Self::Private(_) => KeyType::Private,
            Self::Secret(_) => KeyType::Secret,
        }
    }

    pub fn estimated_size(&self) -> usize {
        match self {
            Self::Public(key) | Self::Private(key) => key.size(),
            Self::Secret(secret) => size_of::<SecretKey>() + secret.len(),
        }
    }

    pub fn as_asymmetric(&self) -> Option<&OwnedEvpPkey> {
        match self {
            Self::Public(key) | Self::Private(key) => Some(key),
            Self::Secret(_) => None,
        }
    }

    pub fn asymmetric_algorithm(&self) -> Option<AsymmetricAlgorithm> {
        AsymmetricAlgorithm::from_pkey(self.as_asymmetric()?)
    }
}

/// As in Node, private keys are equal if their public keys are.
impl PartialEq for Key {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Secret(a), Self::Secret(b)) => constant_time_eq(a, b),
            (Self::Public(a), Self::Public(b)) | (Self::Private(a), Self::Private(b)) => {
                a.public_eq(b)
            }
            _ => false,
        }
    }
}

/// Of `d` for Ed25519 and X25519 (RFC 8037, 2).
pub(crate) const OKP_PRIVATE_KEY_LENGTH: usize = 32;

#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr, strum::VariantArray)]
pub enum AsymmetricAlgorithm {
    #[strum(serialize = "rsa")]
    Rsa,
    #[strum(serialize = "dsa")]
    Dsa,
    #[strum(serialize = "dh")]
    Dh,
    #[strum(serialize = "ec")]
    Ec,
    #[strum(serialize = "ed25519")]
    Ed25519,
    #[strum(serialize = "x25519")]
    X25519,
    #[strum(serialize = "ml-dsa-44")]
    MlDsa44,
    #[strum(serialize = "ml-dsa-65")]
    MlDsa65,
    #[strum(serialize = "ml-dsa-87")]
    MlDsa87,
    #[strum(serialize = "ml-kem-768")]
    MlKem768,
    #[strum(serialize = "ml-kem-1024")]
    MlKem1024,
}

impl AsymmetricAlgorithm {
    fn find(predicate: impl Fn(Self) -> bool) -> Option<Self> {
        Self::VARIANTS.iter().copied().find(|&it| predicate(it))
    }

    pub fn from_pkey(key: &EVP_PKEY) -> Option<Self> {
        let id = key.id();
        Self::find(|it| it.id() == id)
    }

    pub fn from_key_type_name(name: &[u8]) -> Option<Self> {
        Self::find(|it| it.key_type_name().as_bytes() == name)
    }

    pub fn from_jwk_name(name: &[u8]) -> Option<Self> {
        Self::find(|it| it.jwk_name().map(str::as_bytes) == Some(name))
    }

    /// `EVP_PKEY_*`
    pub(crate) fn id(self) -> c_int {
        match self {
            Self::Rsa => EVP_PKEY_RSA,
            Self::Dsa => EVP_PKEY_DSA,
            Self::Dh => EVP_PKEY_DH,
            Self::Ec => EVP_PKEY_EC,
            Self::Ed25519 => EVP_PKEY_ED25519,
            Self::X25519 => EVP_PKEY_X25519,
            Self::MlDsa44 => EVP_PKEY_ML_DSA_44,
            Self::MlDsa65 => EVP_PKEY_ML_DSA_65,
            Self::MlDsa87 => EVP_PKEY_ML_DSA_87,
            Self::MlKem768 => EVP_PKEY_ML_KEM_768,
            Self::MlKem1024 => EVP_PKEY_ML_KEM_1024,
        }
    }

    /// `asymmetricKeyType`
    pub fn key_type_name(self) -> &'static str {
        self.into()
    }

    /// `crv` of an OKP JWK, or `alg` of an AKP JWK.
    pub(crate) fn jwk_name(self) -> Option<&'static str> {
        Some(match self {
            Self::Rsa | Self::Dsa | Self::Dh | Self::Ec => return None,
            Self::Ed25519 => "Ed25519",
            Self::X25519 => "X25519",
            Self::MlDsa44 => "ML-DSA-44",
            Self::MlDsa65 => "ML-DSA-65",
            Self::MlDsa87 => "ML-DSA-87",
            Self::MlKem768 => "ML-KEM-768",
            Self::MlKem1024 => "ML-KEM-1024",
        })
    }

    pub fn is_okp(self) -> bool {
        matches!(self, Self::Ed25519 | Self::X25519)
    }

    pub(crate) fn is_ml_dsa(self) -> bool {
        matches!(self, Self::MlDsa44 | Self::MlDsa65 | Self::MlDsa87)
    }

    /// The private key is a seed.
    pub fn is_pqc(self) -> bool {
        self.is_ml_dsa() || matches!(self, Self::MlKem768 | Self::MlKem1024)
    }

    pub fn import_raw_public(self, raw: &[u8]) -> Option<OwnedEvpPkey> {
        OwnedEvpPkey::from_raw_public_key(self.id(), raw)
    }

    /// From the bytes of an octet key pair's private key, or from a seed.
    pub fn import_raw_private(self, raw: &[u8]) -> Option<OwnedEvpPkey> {
        if self.is_pqc() {
            OwnedEvpPkey::from_private_seed(self.id(), raw)
        } else {
            OwnedEvpPkey::from_raw_private_key(self.id(), raw)
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum EncodingType {
    Pkcs1,
    Pkcs8,
    Spki,
    Sec1,
}

#[derive(Clone, Copy)]
pub enum InputFormat {
    Pem,
    Der(EncodingType),
}

/// An encrypted one starts with an algorithm, the other with a version.
fn is_encrypted_pkcs8(data: RacyBytes<'_>) -> bool {
    matches!(der::peek_sequence_contents(data), Some([tag]) if tag != der::INTEGER)
}

/// A private key starts with a version, a public key with a modulus.
fn is_pkcs1_private_key(data: RacyBytes<'_>) -> bool {
    matches!(
        der::peek_sequence_contents(data),
        Some([der::INTEGER, 1, 0 | 1])
    )
}

/// Empty if the first SEQUENCE is missing, truncated or too long.
fn copy_sequence(data: RacyBytes<'_>) -> Result<SensitiveBytes, AllocError> {
    /// What BoringSSL's `d2i_*_bio` pass to `BIO_read_asn1` (crypto/x509/x_all.cc).
    const MAX_LENGTH: usize = 100 * 1024;
    let sequence = der::first_sequence(data).filter(|it| it.len() <= MAX_LENGTH);
    sequence.map_or(Ok(SensitiveBytes::default()), SensitiveBytes::try_copy)
}

pub fn parse_private(
    data: RacyBytes<'_>,
    format: InputFormat,
    passphrase: Option<&[u8]>,
) -> Result<OwnedEvpPkey, ParseKeyError> {
    let _clear = ClearErrorOnReturn::new();
    let key = match format {
        InputFormat::Pem => {
            OwnedEvpPkey::from_private_key_pem(crate::without_utf8_bom(data), passphrase)
        }
        InputFormat::Der(EncodingType::Pkcs1) => OwnedEvpPkey::from_private_key_der(data),
        InputFormat::Der(EncodingType::Pkcs8) if is_encrypted_pkcs8(data) => {
            OwnedEvpPkey::from_encrypted_pkcs8_der(data, passphrase)
        }
        InputFormat::Der(EncodingType::Pkcs8) => OwnedEvpPkey::from_pkcs8_der(data),
        // `d2i_PrivateKey_bio` counts the elements, and mistakes a key without its optional `publicKey` for RSA.
        InputFormat::Der(EncodingType::Sec1) => {
            OwnedEvpPkey::from_ec_private_key_der(&copy_sequence(data)?).or_else(|| {
                ERR_clear_error();
                OwnedEvpPkey::from_private_key_der(data)
            })
        }
        InputFormat::Der(EncodingType::Spki) => None,
    };
    match (key, ERR_peek_error()) {
        (Some(key), 0) => Ok(key),
        (_, error)
            if error == ERR_PACK(ERR_LIB_PEM, PEM_R_BAD_PASSWORD_READ) && passphrase.is_none() =>
        {
            Err(ParseKeyError::NeedsPassphrase)
        }
        _ => Err((ErrorQueue::take_with_full_stack()
            .with_default_message("Failed to read private key"))
        .into()),
    }
}

fn parse_public_pem(pem: RacyBytes<'_>) -> Option<OwnedEvpPkey> {
    let pem = crate::without_utf8_bom(pem);
    parse_pem(pem, c"PUBLIC KEY".into(), |mut der| {
        OwnedEvpPkey::parse_spki(&mut der)
    })
    .or_else(|| {
        parse_pem(
            pem,
            c"RSA PUBLIC KEY".into(),
            OwnedEvpPkey::from_pkcs1_public_key_der,
        )
    })
    .or_else(|| {
        parse_pem(pem, c"CERTIFICATE".into(), |der| {
            OwnedX509::from_der(der)?
                .public_key()
                .map(OwnedEvpPkey::retain)
        })
    })
}

pub fn parse_public_or_private(
    data: RacyBytes<'_>,
    format: InputFormat,
    passphrase: Option<&[u8]>,
) -> Result<OwnedEvpPkey, ParseKeyError> {
    let _clear = ClearErrorOnReturn::new();
    let key = match format {
        InputFormat::Pem => {
            if let Some(key) = parse_public_pem(data) {
                return Ok(key);
            }
            let public_key_error = ErrorQueue::take_with_full_stack();
            return match parse_private(data, format, passphrase) {
                // Not a private key either, so report the public key's error.
                Err(ParseKeyError::Openssl(error))
                    if error.queue.matches(ERR_LIB_PEM, PEM_R_NO_START_LINE)
                        && !public_key_error.is_empty() =>
                {
                    Err(public_key_error
                        .with_default_message(error.default_message)
                        .into())
                }
                result => result,
            };
        }
        InputFormat::Der(EncodingType::Spki) => {
            OwnedEvpPkey::parse_spki(&mut &*copy_sequence(data)?)
        }
        InputFormat::Der(EncodingType::Pkcs1) if !is_pkcs1_private_key(data) => {
            OwnedEvpPkey::from_pkcs1_public_key_der(&copy_sequence(data)?)
        }
        InputFormat::Der(_) => return parse_private(data, format, passphrase),
    };
    key.ok_or_else(|| {
        (ErrorQueue::take_stack_only().with_default_message("Failed to read asymmetric key")).into()
    })
}

/// Only the oldest error is reported.
fn try_write(write: impl FnOnce() -> Option<BioBytes>) -> Result<BioBytes, ErrorQueue> {
    let _clear = ClearErrorOnReturn::new();
    write().ok_or_else(|| ErrorQueue::from_packed_error(ERR_get_error()))
}

pub fn write_public(
    key: &EVP_PKEY,
    format: Asn1Format,
    encoding: EncodingType,
) -> Result<BioBytes, ErrorQueue> {
    try_write(|| match encoding {
        EncodingType::Pkcs1 => key.rsa()?.to_pkcs1_public_key(format),
        _ => key.to_spki(format),
    })
}

pub fn write_private(
    key: &EVP_PKEY,
    format: Asn1Format,
    encoding: EncodingType,
    encryption: Option<KeyEncryption<'_>>,
) -> Result<BioBytes, ErrorQueue> {
    try_write(|| match (encoding, format) {
        (EncodingType::Pkcs1, Asn1Format::Der) => key.rsa()?.to_pkcs1_private_key_der(),
        (EncodingType::Pkcs1, Asn1Format::Pem) => key.rsa()?.to_pkcs1_private_key_pem(encryption),
        (EncodingType::Pkcs8, _) => key.to_pkcs8(format, encryption),
        (EncodingType::Sec1, Asn1Format::Der) => key.ec_key()?.to_sec1_der(),
        (EncodingType::Sec1, Asn1Format::Pem) => key.ec_key()?.to_sec1_pem(encryption),
        (EncodingType::Spki, _) => None,
    })
}

pub fn export_raw_public(
    key: &EVP_PKEY,
    form: PointConversionForm,
) -> Result<Vec<u8>, ExportRawError> {
    let _pop = MarkPopErrorOnReturn::new();
    let raw = match AsymmetricAlgorithm::from_pkey(key) {
        Some(AsymmetricAlgorithm::Ec) => {
            (key.ec_key()).and_then(|ec| ec.group().encode_point(ec.public_key()?, form))
        }
        Some(it) if it.is_okp() || it.is_pqc() => key.raw_public_key(),
        _ => return Err(ExportRawError::Incompatible),
    };
    raw.ok_or(ExportRawError::Failed("Failed to get raw public key"))
}

pub fn export_raw_private(key: &EVP_PKEY) -> Result<SensitiveBytes, ExportRawError> {
    let _pop = MarkPopErrorOnReturn::new();
    match AsymmetricAlgorithm::from_pkey(key) {
        Some(AsymmetricAlgorithm::Ec) => (key.ec_key())
            .and_then(|ec| (ec.private_key()?).to_be_bytes_padded(ec.group().order().num_bytes()))
            .ok_or(ExportRawError::Failed("Failed to export EC private key")),
        Some(it) if it.is_okp() => {
            (key.raw_private_key()).ok_or(ExportRawError::Failed("Failed to get raw private key"))
        }
        _ => Err(ExportRawError::Incompatible),
    }
}

pub fn export_raw_seed(key: &EVP_PKEY) -> Result<SensitiveBytes, ExportRawError> {
    let _pop = MarkPopErrorOnReturn::new();
    match AsymmetricAlgorithm::from_pkey(key) {
        Some(it) if it.is_pqc() => {
            (key.private_seed()).ok_or(ExportRawError::Failed("Failed to get raw seed"))
        }
        _ => Err(ExportRawError::Incompatible),
    }
}

pub enum KeyGenParams {
    Rsa {
        bits: c_int,
        exponent: u32,
    },
    Ec {
        nid: c_int,
        param_encoding: c_int,
    },
    Dh {
        prime: OwnedBignum,
        generator: u64,
    },
    Nid(AsymmetricAlgorithm),
    /// What OpenSSL can generate, and BoringSSL cannot.
    Unsupported,
}

impl KeyGenParams {
    pub fn generate_key(self) -> Option<OwnedEvpPkey> {
        match self {
            Self::Rsa { bits, exponent } => {
                let mut keygen = KeyGenerator::new(EVP_PKEY_RSA)?;
                if !keygen.set_rsa_keygen_bits(bits) {
                    return None;
                }
                // `RSA_F4` is BoringSSL's default.
                if exponent != RSA_F4
                    && !keygen.set_rsa_keygen_pubexp(OwnedBignum::from_word(exponent.into())?)
                {
                    return None;
                }
                keygen.generate()
            }
            Self::Ec {
                nid,
                param_encoding,
            } => {
                let mut keygen = KeyGenerator::new(EVP_PKEY_EC)?;
                (keygen.set_ec_parameters(nid, param_encoding)).then(|| keygen.generate())?
            }
            Self::Dh { prime, generator } => {
                OwnedEvpPkey::generate_dh(OwnedDh::new(prime, OwnedBignum::from_word(generator)?)?)
            }
            Self::Nid(algorithm) => KeyGenerator::new(algorithm.id())?.generate(),
            Self::Unsupported => {
                put_error(ERR_LIB_EVP, EVP_R_UNSUPPORTED_ALGORITHM);
                None
            }
        }
    }
}
