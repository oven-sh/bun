//! Keys, and the forms that they are stored in.

use core::ffi::c_int;

use bun_alloc::AllocError;
use bun_boringssl_sys::*;
use bun_core::{RacyBytes, SensitiveBytes};
use bun_ptr::{RefPtr, ThreadSafeRefCount};

use crate::error::Errors;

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
pub struct Secret {
    ref_count: ThreadSafeRefCount<Self>,
    bytes: SensitiveBytes,
}

impl Secret {
    pub fn new(mut bytes: SensitiveBytes) -> RefPtr<Self> {
        bytes.shrink();
        let ref_count = ThreadSafeRefCount::init();
        RefPtr::new(Self { ref_count, bytes })
    }
}

impl core::ops::Deref for Secret {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        &self.bytes
    }
}

#[derive(Clone)]
pub enum Key {
    /// It may share the `EVP_PKEY` of the private key that it was made from.
    Public(PKey),
    Private(PKey),
    Secret(RefPtr<Secret>),
}

impl Key {
    pub fn secret(bytes: SensitiveBytes) -> Self {
        Self::Secret(Secret::new(bytes))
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
            Self::Secret(secret) => size_of::<Secret>() + secret.len(),
        }
    }

    pub fn as_asymmetric(&self) -> Option<&PKey> {
        match self {
            Self::Public(key) | Self::Private(key) => Some(key),
            Self::Secret(_) => None,
        }
    }
}

impl PartialEq for Key {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Secret(a), Self::Secret(b)) => constant_time_eq(a, b),
            (Self::Public(a), Self::Public(b)) | (Self::Private(a), Self::Private(b)) => {
                a.has_same_public_key(b)
            }
            _ => false,
        }
    }
}

/// What BoringSSL makes keys for.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Algorithm {
    Rsa,
    Dsa,
    Dh,
    Ec,
    Ed25519,
    X25519,
    MlDsa44,
    MlDsa65,
    MlDsa87,
    MlKem768,
    MlKem1024,
}

impl Algorithm {
    /// In the order of the variants: `EVP_PKEY_*`, `asymmetricKeyType`, and what a JWK calls it.
    const ALL: [(Self, c_int, &str, &str); 11] = [
        (Self::Rsa, EVP_PKEY_RSA, "rsa", "RSA"),
        (Self::Dsa, EVP_PKEY_DSA, "dsa", "DSA"),
        (Self::Dh, EVP_PKEY_DH, "dh", "DH"),
        (Self::Ec, EVP_PKEY_EC, "ec", "EC"),
        (Self::Ed25519, EVP_PKEY_ED25519, "ed25519", "Ed25519"),
        (Self::X25519, EVP_PKEY_X25519, "x25519", "X25519"),
        (Self::MlDsa44, EVP_PKEY_ML_DSA_44, "ml-dsa-44", "ML-DSA-44"),
        (Self::MlDsa65, EVP_PKEY_ML_DSA_65, "ml-dsa-65", "ML-DSA-65"),
        (Self::MlDsa87, EVP_PKEY_ML_DSA_87, "ml-dsa-87", "ML-DSA-87"),
        (
            Self::MlKem768,
            EVP_PKEY_ML_KEM_768,
            "ml-kem-768",
            "ML-KEM-768",
        ),
        (
            Self::MlKem1024,
            EVP_PKEY_ML_KEM_1024,
            "ml-kem-1024",
            "ML-KEM-1024",
        ),
    ];

    pub fn of(key: &EVP_PKEY) -> Option<Self> {
        let id = key.id();
        Self::ALL.iter().find(|it| it.1 == id).map(|it| it.0)
    }

    pub fn from_type_name(name: &[u8]) -> Option<Self> {
        let found = Self::ALL.iter().find(|it| it.2.as_bytes() == name);
        found.map(|it| it.0)
    }

    pub fn from_jwk_name(name: &[u8]) -> Option<Self> {
        let found = Self::ALL.iter().find(|it| it.3.as_bytes() == name);
        found.map(|it| it.0)
    }

    pub fn id(self) -> c_int {
        Self::ALL[self as usize].1
    }

    pub fn type_name(self) -> &'static str {
        Self::ALL[self as usize].2
    }

    pub fn jwk_name(self) -> &'static str {
        Self::ALL[self as usize].3
    }

    pub fn is_octet_key_pair(self) -> bool {
        matches!(self, Self::Ed25519 | Self::X25519)
    }

    pub fn is_ml_dsa(self) -> bool {
        matches!(self, Self::MlDsa44 | Self::MlDsa65 | Self::MlDsa87)
    }

    /// The private key is a seed.
    pub fn is_post_quantum(self) -> bool {
        self.is_ml_dsa() || matches!(self, Self::MlKem768 | Self::MlKem1024)
    }

    /// From the bytes of an octet key pair's private key, or from a seed.
    pub fn private_key_from(self, raw: &[u8]) -> Option<PKey> {
        match self.is_post_quantum() {
            true => PKey::from_private_seed(self.id(), raw),
            false => PKey::from_raw_private_key(self.id(), raw),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Encoding {
    Pkcs1,
    Pkcs8,
    Spki,
    Sec1,
}

#[derive(Clone, Copy)]
pub enum Stored {
    Pem,
    Der(Encoding),
}

pub enum ParseError {
    NeedsPassphrase,
    /// With what to say if BoringSSL has nothing to report.
    Failed(Errors, &'static str),
    OutOfMemory,
}

impl From<AllocError> for ParseError {
    fn from(_: AllocError) -> Self {
        Self::OutOfMemory
    }
}

fn start_of_contents<const N: usize>(der: RacyBytes<'_>) -> Option<[u8; N]> {
    let (header, _) = crate::sequence_lengths(der).filter(|it| it.1 >= N)?;
    der.split_at(header)?.1.first()
}

/// An encrypted one starts with an algorithm, the other with a version.
fn is_encrypted_pkcs8(der: RacyBytes<'_>) -> bool {
    matches!(start_of_contents(der), Some([tag]) if tag != 2)
}

/// A private key starts with a version, a public key with a modulus.
fn is_pkcs1_private_key(der: RacyBytes<'_>) -> bool {
    matches!(start_of_contents(der), Some([2, 1, 0 | 1]))
}

/// All that a parser can make use of. The limit is that of BoringSSL's functions that read from a `BIO`.
fn copy_sequence(der: RacyBytes<'_>) -> Result<SensitiveBytes, AllocError> {
    let sequence = crate::first_sequence(der).filter(|it| it.len() <= 100 * 1024);
    sequence.map_or(Ok(SensitiveBytes::default()), SensitiveBytes::try_copy)
}

pub fn parse_private(
    data: RacyBytes<'_>,
    stored: Stored,
    passphrase: Option<&[u8]>,
) -> Result<PKey, ParseError> {
    let _clear = ClearErrorOnReturn::enter();
    let key = match stored {
        Stored::Pem => PKey::read_private_key_pem(crate::skip_byte_order_mark(data), passphrase),
        Stored::Der(Encoding::Pkcs1) => PKey::read_private_key(data),
        Stored::Der(Encoding::Pkcs8) if is_encrypted_pkcs8(data) => {
            PKey::read_encrypted_pkcs8(data, passphrase)
        }
        Stored::Der(Encoding::Pkcs8) => PKey::read_pkcs8(data),
        Stored::Der(Encoding::Sec1) => {
            PKey::read_private_key_of(EVP_PKEY_EC, &copy_sequence(data)?).or_else(|| {
                ERR_clear_error();
                PKey::read_private_key(data)
            })
        }
        Stored::Der(Encoding::Spki) => None,
    };
    match (key, ERR_peek_error()) {
        (Some(key), 0) => Ok(key),
        (_, error)
            if error == ERR_PACK(ERR_LIB_PEM, PEM_R_BAD_PASSWORD_READ) && passphrase.is_none() =>
        {
            Err(ParseError::NeedsPassphrase)
        }
        (_, error) => Err(ParseError::Failed(
            Errors::take_with(error),
            "Failed to read private key",
        )),
    }
}

fn parse_public_pem(pem: RacyBytes<'_>) -> Option<PKey> {
    let pem = crate::skip_byte_order_mark(pem);
    parse_pem(pem, c"PUBLIC KEY".into(), |mut der| {
        PKey::parse_spki(&mut der)
    })
    .or_else(|| parse_pem(pem, c"RSA PUBLIC KEY".into(), PKey::read_pkcs1_public_key))
    .or_else(|| {
        parse_pem(pem, c"CERTIFICATE".into(), |der| {
            OwnedX509::from_der(der)?.public_key().map(PKey::retain)
        })
    })
}

pub fn parse_public_or_private(
    data: RacyBytes<'_>,
    stored: Stored,
    passphrase: Option<&[u8]>,
) -> Result<PKey, ParseError> {
    let _clear = ClearErrorOnReturn::enter();
    let key = match stored {
        Stored::Pem => {
            if let Some(key) = parse_public_pem(data) {
                return Ok(key);
            }
            let of_public_key = Errors::take_with(ERR_peek_error());
            return match parse_private(data, stored, passphrase) {
                Err(ParseError::Failed(errors, fallback))
                    if errors.is(ERR_LIB_PEM, PEM_R_NO_START_LINE) && !of_public_key.is_empty() =>
                {
                    Err(ParseError::Failed(of_public_key, fallback))
                }
                result => result,
            };
        }
        Stored::Der(Encoding::Spki) => PKey::parse_spki(&mut &*copy_sequence(data)?),
        Stored::Der(Encoding::Pkcs1) if !is_pkcs1_private_key(data) => {
            PKey::read_pkcs1_public_key(&copy_sequence(data)?)
        }
        Stored::Der(_) => return parse_private(data, stored, passphrase),
    };
    key.ok_or_else(|| ParseError::Failed(Errors::take_with(0), "Failed to read asymmetric key"))
}

/// Only the oldest error is reported.
fn write(write: impl FnOnce() -> Option<BioBytes>) -> Result<BioBytes, Errors> {
    let _clear = ClearErrorOnReturn::enter();
    write().ok_or_else(|| {
        let error = ERR_get_error();
        ERR_clear_error();
        Errors::take_with(error)
    })
}

pub fn write_public(
    key: &EVP_PKEY,
    container: Container,
    encoding: Encoding,
) -> Result<BioBytes, Errors> {
    write(|| match encoding {
        Encoding::Pkcs1 => key.rsa()?.write_pkcs1_public_key(container),
        _ => key.write_spki(container),
    })
}

pub fn write_private(
    key: &EVP_PKEY,
    container: Container,
    encoding: Encoding,
    encryption: Option<KeyEncryption<'_>>,
) -> Result<BioBytes, Errors> {
    write(|| match (encoding, container) {
        (Encoding::Pkcs1, Container::Der) => key.rsa()?.write_pkcs1_private_key_der(),
        (Encoding::Pkcs1, Container::Pem) => key.rsa()?.write_pkcs1_private_key_pem(encryption),
        (Encoding::Pkcs8, _) => key.write_pkcs8(container, encryption),
        (Encoding::Sec1, Container::Der) => key.ec_key()?.write_sec1_der(),
        (Encoding::Sec1, Container::Pem) => key.ec_key()?.write_sec1_pem(encryption),
        (Encoding::Spki, _) => None,
    })
}

pub enum RawError {
    /// Keys of that type do not have that form.
    Incompatible,
    Failed(&'static str),
}

pub fn raw_public(key: &EVP_PKEY, form: PointForm) -> Result<Vec<u8>, RawError> {
    let _pop = MarkPopErrorOnReturn::enter();
    let raw = match Algorithm::of(key) {
        Some(Algorithm::Ec) => {
            (key.ec_key()).and_then(|ec| ec.group().encode_point(ec.public_key()?, form))
        }
        Some(it) if it.is_octet_key_pair() || it.is_post_quantum() => key.raw_public_key(),
        _ => return Err(RawError::Incompatible),
    };
    raw.ok_or(RawError::Failed("Failed to get raw public key"))
}

pub fn raw_private(key: &EVP_PKEY) -> Result<SensitiveBytes, RawError> {
    let _pop = MarkPopErrorOnReturn::enter();
    match Algorithm::of(key) {
        Some(Algorithm::Ec) => (key.ec_key())
            .and_then(|ec| (ec.private_key()?).to_be_bytes_padded(ec.group().order().num_bytes()))
            .ok_or(RawError::Failed("Failed to export EC private key")),
        Some(it) if it.is_octet_key_pair() => {
            (key.raw_private_key()).ok_or(RawError::Failed("Failed to get raw private key"))
        }
        _ => Err(RawError::Incompatible),
    }
}

pub fn raw_seed(key: &EVP_PKEY) -> Result<SensitiveBytes, RawError> {
    let _pop = MarkPopErrorOnReturn::enter();
    match Algorithm::of(key) {
        Some(it) if it.is_post_quantum() => {
            (key.private_seed()).ok_or(RawError::Failed("Failed to get raw seed"))
        }
        _ => Err(RawError::Incompatible),
    }
}

/// `scalar` is as long as the order of the curve.
pub fn ec_from_raw_private(nid: c_int, scalar: &[u8]) -> Option<PKey> {
    if EC_GROUP::by_curve_name(nid)?.order().num_bytes() != scalar.len() {
        return None;
    }
    PKey::from_ec_key(crate::ec::private_key(
        nid,
        &*BigNum::from_be_bytes(scalar)?,
    )?)
}

pub enum Parameters {
    Rsa {
        bits: c_int,
        exponent: u32,
    },
    Ec {
        nid: c_int,
        encoding: c_int,
    },
    Dh {
        prime: BigNum,
        generator: u64,
    },
    Other(Algorithm),
    /// What OpenSSL can generate, and BoringSSL cannot.
    Unsupported,
}

impl Parameters {
    pub fn generate(self) -> Option<PKey> {
        match self {
            Self::Rsa { bits, exponent } => {
                let mut generator = KeyGenerator::new(EVP_PKEY_RSA)?;
                let ok = generator.set_rsa_bits(bits)
                    && (exponent == 0x10001
                        || generator.set_rsa_public_exponent(BigNum::from_word(exponent.into())?));
                ok.then(|| generator.generate())?
            }
            Self::Ec { nid, encoding } => {
                let mut generator = KeyGenerator::new(EVP_PKEY_EC)?;
                (generator.set_curve(nid, encoding)).then(|| generator.generate())?
            }
            Self::Dh { prime, generator } => {
                PKey::generate_dh(OwnedDh::new(prime, BigNum::from_word(generator)?)?)
            }
            Self::Other(algorithm) => KeyGenerator::new(algorithm.id())?.generate(),
            Self::Unsupported => {
                put_error(ERR_LIB_EVP, EVP_R_UNSUPPORTED_ALGORITHM);
                None
            }
        }
    }
}
