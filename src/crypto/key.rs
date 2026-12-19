//! Keys and their encodings.

use core::ffi::c_int;

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    BioBytes, ClearErrorOnReturn, DerOrPem, ERR_LIB_PEM, ERR_PACK, ERR_clear_error, ERR_get_error,
    ERR_peek_error, EVP_PKEY, EVP_PKEY_DH, EVP_PKEY_DSA, EVP_PKEY_EC, EVP_PKEY_ED25519,
    EVP_PKEY_ML_DSA_44, EVP_PKEY_ML_DSA_65, EVP_PKEY_ML_DSA_87, EVP_PKEY_ML_KEM_768,
    EVP_PKEY_ML_KEM_1024, EVP_PKEY_RSA, EVP_PKEY_X25519, KeyEncryption, MarkPopErrorOnReturn,
    OwnedEvpPkey, OwnedX509, PEM_R_BAD_PASSWORD_READ, PEM_R_NO_START_LINE, PointConversionForm,
    constant_time_eq, parse_pem, rand_bytes_buf,
};
use bun_core::{RacyBytes, SensitiveBytes};
use bun_ptr::{RefPtr, ThreadSafeRefCount};
use strum::VariantArray as _;

use crate::{CryptoErrorStore, OpensslError, der};

#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
#[strum(serialize_all = "lowercase")]
pub enum KeyType {
    Public,
    Private,
    Secret,
}

impl KeyType {
    pub fn name(self) -> &'static str {
        self.into()
    }
}

#[derive(bun_ptr::ThreadSafeRefCounted)]
pub struct SecretKey {
    ref_count: ThreadSafeRefCount<Self>,
    bytes: SensitiveBytes,
}

impl SecretKey {
    pub fn new(mut bytes: SensitiveBytes) -> RefPtr<Self> {
        bytes.shrink_if_half_unused();
        RefPtr::new(Self {
            ref_count: ThreadSafeRefCount::init(),
            bytes,
        })
    }
}

impl core::ops::Deref for SecretKey {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        &self.bytes
    }
}

/// What a `KeyObject` and a `CryptoKey` hold.
#[derive(Clone)]
pub enum KeyObjectData {
    /// It may share the `EVP_PKEY` of the private key that it was made from.
    Public(OwnedEvpPkey),
    Private(OwnedEvpPkey),
    Secret(RefPtr<SecretKey>),
}

impl KeyObjectData {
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

    pub fn asymmetric_key_type(&self) -> Option<AsymmetricKeyType> {
        AsymmetricKeyType::from_pkey(self.as_asymmetric()?)
    }
}

/// As in Node, private keys are equal if their public keys are.
impl PartialEq for KeyObjectData {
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
pub enum AsymmetricKeyType {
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

impl AsymmetricKeyType {
    pub fn from_pkey(key: &EVP_PKEY) -> Option<Self> {
        let id = key.id();
        (Self::VARIANTS.iter().copied()).find(|it| it.id() == id)
    }

    pub fn from_name(name: &[u8]) -> Option<Self> {
        (Self::VARIANTS.iter().copied()).find(|it| it.name().as_bytes() == name)
    }

    pub fn from_jwk_crv_or_alg(name: &[u8]) -> Option<Self> {
        (Self::VARIANTS.iter().copied())
            .find(|it| it.jwk_crv_or_alg().map(str::as_bytes) == Some(name))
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

    pub fn name(self) -> &'static str {
        self.into()
    }

    /// `crv` of an OKP JWK, or `alg` of an AKP JWK.
    pub(crate) fn jwk_crv_or_alg(self) -> Option<&'static str> {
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

    /// ML-DSA and ML-KEM, whose private keys BoringSSL keeps as seeds.
    pub fn is_pqc(self) -> bool {
        self.is_ml_dsa() || matches!(self, Self::MlKem768 | Self::MlKem1024)
    }

    pub fn import_raw_public(self, raw: &[u8]) -> Option<OwnedEvpPkey> {
        OwnedEvpPkey::from_raw_public_key(self.id(), raw)
    }

    pub fn import_raw_private_or_seed(self, raw: &[u8]) -> Option<OwnedEvpPkey> {
        if self.is_pqc() {
            OwnedEvpPkey::from_private_seed(self.id(), raw)
        } else {
            OwnedEvpPkey::from_raw_private_key(self.id(), raw)
        }
    }
}

#[derive(Clone, Copy)]
pub enum PkEncodingType {
    Pkcs1,
    Pkcs8,
    Spki,
    Sec1,
}

#[derive(Clone, Copy)]
pub enum KeyInputFormat {
    Pem,
    Der(PkEncodingType),
}

/// An encrypted one starts with an algorithm, the other with a version.
fn is_encrypted_pkcs8(data: RacyBytes<'_>) -> bool {
    matches!(der::sequence_contents_prefix(data), Some([tag]) if tag != der::INTEGER)
}

/// A private key starts with a version, a public key with a modulus.
fn is_pkcs1_private_key(data: RacyBytes<'_>) -> bool {
    matches!(
        der::sequence_contents_prefix(data),
        Some([der::INTEGER, 1, 0 | 1])
    )
}

pub(crate) const READ_PRIVATE_KEY_FAILED: &str = "Failed to read private key";
pub(crate) const READ_PUBLIC_KEY_FAILED: &str = "Failed to read asymmetric key";

#[derive(Debug, thiserror::Error)]
pub enum ParseKeyError {
    #[error("Passphrase required for encrypted key")]
    NeedsPassphrase,
    #[error(transparent)]
    Openssl(#[from] OpensslError),
}

pub fn parse_private(
    data: &[u8],
    format: KeyInputFormat,
    passphrase: Option<&[u8]>,
) -> Result<OwnedEvpPkey, ParseKeyError> {
    let _clear = ClearErrorOnReturn::new();
    let key = match format {
        KeyInputFormat::Pem => {
            OwnedEvpPkey::from_private_key_pem(crate::skip_byte_order_mark(data.into()), passphrase)
        }
        KeyInputFormat::Der(PkEncodingType::Pkcs1) => {
            OwnedEvpPkey::from_private_key_der(data.into())
        }
        KeyInputFormat::Der(PkEncodingType::Pkcs8) if is_encrypted_pkcs8(data.into()) => {
            OwnedEvpPkey::from_encrypted_pkcs8_der(data.into(), passphrase)
        }
        KeyInputFormat::Der(PkEncodingType::Pkcs8) => OwnedEvpPkey::from_pkcs8_der(data.into()),
        // `d2i_PrivateKey_bio` counts the elements, and mistakes a key without its optional `publicKey` for RSA.
        KeyInputFormat::Der(PkEncodingType::Sec1) => OwnedEvpPkey::from_ec_private_key_der(data)
            .or_else(|| {
                ERR_clear_error();
                OwnedEvpPkey::from_private_key_der(data.into())
            }),
        KeyInputFormat::Der(PkEncodingType::Spki) => None,
    };
    match (key, ERR_peek_error()) {
        (Some(key), 0) => Ok(key),
        (_, error)
            if error == ERR_PACK(ERR_LIB_PEM, PEM_R_BAD_PASSWORD_READ) && passphrase.is_none() =>
        {
            Err(ParseKeyError::NeedsPassphrase)
        }
        _ => Err((CryptoErrorStore::capture_keeping_primary()
            .into_openssl_error(READ_PRIVATE_KEY_FAILED))
        .into()),
    }
}

fn parse_public_pem(pem: RacyBytes<'_>) -> Option<OwnedEvpPkey> {
    let pem = crate::skip_byte_order_mark(pem);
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
    data: &[u8],
    format: KeyInputFormat,
    passphrase: Option<&[u8]>,
) -> Result<OwnedEvpPkey, ParseKeyError> {
    let _clear = ClearErrorOnReturn::new();
    let key = match format {
        KeyInputFormat::Pem => {
            if let Some(key) = parse_public_pem(data.into()) {
                return Ok(key);
            }
            let public_key_error = CryptoErrorStore::capture_keeping_primary();
            return match parse_private(data, format, passphrase) {
                // Not a private key either, so report the public key's error.
                Err(ParseKeyError::Openssl(error))
                    if error
                        .errors
                        .primary_error_equals(ERR_LIB_PEM, PEM_R_NO_START_LINE)
                        && !public_key_error.is_empty() =>
                {
                    Err(public_key_error
                        .into_openssl_error(error.default_message)
                        .into())
                }
                result => result,
            };
        }
        KeyInputFormat::Der(PkEncodingType::Spki) => OwnedEvpPkey::parse_spki(&mut &*data),
        KeyInputFormat::Der(PkEncodingType::Pkcs1) if !is_pkcs1_private_key(data.into()) => {
            OwnedEvpPkey::from_pkcs1_public_key_der(data)
        }
        KeyInputFormat::Der(_) => return parse_private(data, format, passphrase),
    };
    key.ok_or_else(|| {
        (CryptoErrorStore::capture_without_primary().into_openssl_error(READ_PUBLIC_KEY_FAILED))
            .into()
    })
}

fn write_or_oldest_error(
    write: impl FnOnce() -> Option<BioBytes>,
) -> Result<BioBytes, CryptoErrorStore> {
    let _clear = ClearErrorOnReturn::new();
    write().ok_or_else(|| CryptoErrorStore::from_primary_error(ERR_get_error()))
}

pub fn write_public(
    key: &EVP_PKEY,
    format: DerOrPem,
    encoding_type: PkEncodingType,
) -> Result<BioBytes, CryptoErrorStore> {
    write_or_oldest_error(|| match encoding_type {
        PkEncodingType::Pkcs1 => key.rsa()?.to_pkcs1_public_key(format),
        PkEncodingType::Spki | PkEncodingType::Pkcs8 | PkEncodingType::Sec1 => key.to_spki(format),
    })
}

pub fn write_private(
    key: &EVP_PKEY,
    format: DerOrPem,
    encoding_type: PkEncodingType,
    encryption: Option<&KeyEncryption>,
) -> Result<BioBytes, CryptoErrorStore> {
    write_or_oldest_error(|| match (encoding_type, format) {
        (PkEncodingType::Pkcs1, DerOrPem::Der) => key.rsa()?.to_pkcs1_private_key_der(),
        (PkEncodingType::Pkcs1, DerOrPem::Pem) => key.rsa()?.to_pkcs1_private_key_pem(encryption),
        (PkEncodingType::Pkcs8, _) => key.to_pkcs8(format, encryption),
        (PkEncodingType::Sec1, DerOrPem::Der) => key.ec_key()?.to_sec1_der(),
        (PkEncodingType::Sec1, DerOrPem::Pem) => key.ec_key()?.to_sec1_pem(encryption),
        (PkEncodingType::Spki, _) => None,
    })
}

#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum ExportRawError {
    #[error("The selected key encoding is incompatible with the key type")]
    UnsupportedKeyType,
    #[error("{0}")]
    Failed(&'static str),
}

pub fn export_raw_public(
    key: &EVP_PKEY,
    point_form: PointConversionForm,
) -> Result<Vec<u8>, ExportRawError> {
    let _pop = MarkPopErrorOnReturn::new();
    let raw = match AsymmetricKeyType::from_pkey(key) {
        Some(AsymmetricKeyType::Ec) => {
            (key.ec_key()).and_then(|ec| ec.group().encode_point(ec.public_key()?, point_form))
        }
        Some(it) if it.is_okp() || it.is_pqc() => key.raw_public_key(),
        _ => return Err(ExportRawError::UnsupportedKeyType),
    };
    raw.ok_or(ExportRawError::Failed("Failed to get raw public key"))
}

pub fn export_raw_private(key: &EVP_PKEY) -> Result<SensitiveBytes, ExportRawError> {
    let _pop = MarkPopErrorOnReturn::new();
    match AsymmetricKeyType::from_pkey(key) {
        Some(AsymmetricKeyType::Ec) => (key.ec_key())
            .and_then(|ec| (ec.private_key()?).to_be_bytes_padded(ec.group().order().num_bytes()))
            .ok_or(ExportRawError::Failed("Failed to export EC private key")),
        Some(it) if it.is_okp() => {
            (key.raw_private_key()).ok_or(ExportRawError::Failed("Failed to get raw private key"))
        }
        _ => Err(ExportRawError::UnsupportedKeyType),
    }
}

pub fn export_raw_seed(key: &EVP_PKEY) -> Result<SensitiveBytes, ExportRawError> {
    let _pop = MarkPopErrorOnReturn::new();
    match AsymmetricKeyType::from_pkey(key) {
        Some(it) if it.is_pqc() => {
            (key.private_seed()).ok_or(ExportRawError::Failed("Failed to get raw seed"))
        }
        _ => Err(ExportRawError::UnsupportedKeyType),
    }
}
