//! RFC 7517.

use bun_core::strings::CodeUnits;
use bun_core::{WTFString, WTFStringImplExt as _};

use crate::ErrorKind::{Data, Operation};
use crate::error::invalid_key_data;
use crate::{Algorithm, Attributes, Family, Hash, JsonString, Result, Secret, Usages};

#[derive(Clone, Copy)]
pub struct KeyOps {
    pub usages: Usages,
    /// Also among the operations that are no usage.
    pub has_duplicates: bool,
}

pub struct Jwk<Text, Bytes> {
    pub alg: Option<Text>,
    pub crv: Option<Text>,
    pub d: Option<Bytes>,
    pub dp: Option<Bytes>,
    pub dq: Option<Bytes>,
    pub e: Option<Bytes>,
    pub ext: Option<bool>,
    pub k: Option<Bytes>,
    pub key_ops: Option<KeyOps>,
    pub kty: Option<Text>,
    pub n: Option<Bytes>,
    pub has_oth: bool,
    pub p: Option<Bytes>,
    pub r#priv: Option<Bytes>,
    pub r#pub: Option<Bytes>,
    pub q: Option<Bytes>,
    pub qi: Option<Bytes>,
    pub r#use: Option<Text>,
    pub x: Option<Bytes>,
    pub y: Option<Bytes>,
}

pub enum JwkString {
    FromScript(WTFString),
    Unwrapped(JsonString),
}

/// Its bytes are not decoded yet.
pub type ImportedJwk = Jwk<JwkString, JwkString>;
/// Its bytes are not encoded yet.
pub type ExportedJwk = Jwk<&'static str, Secret>;

impl<Text, Bytes> Jwk<Text, Bytes> {
    pub const EMPTY: Self = Self {
        alg: None,
        crv: None,
        d: None,
        dp: None,
        dq: None,
        e: None,
        ext: None,
        k: None,
        key_ops: None,
        kty: None,
        n: None,
        has_oth: false,
        p: None,
        r#priv: None,
        r#pub: None,
        q: None,
        qi: None,
        r#use: None,
        x: None,
        y: None,
    };
}

impl ExportedJwk {
    pub(crate) fn new(kty: &'static str, attributes: Attributes) -> Box<Self> {
        Box::new(Self {
            kty: Some(kty),
            ext: Some(attributes.is_extractable),
            key_ops: Some(KeyOps {
                usages: attributes.usages,
                has_duplicates: false,
            }),
            ..Self::EMPTY
        })
    }
}

/// A member of an [`ImportedJwk`].
pub(crate) trait Member {
    fn is(&self, ascii: &str) -> bool;
    fn is_absent_or(&self, ascii: &str) -> bool;
    /// base64url, with any number of `=` after it. The bits that are left over are ignored.
    fn decode(&self) -> Option<Secret>;
    /// As `Buffer.from(text, "base64")`.
    fn decode_leniently(&self) -> Option<Secret>;
}

impl Member for Option<JwkString> {
    fn is(&self, ascii: &str) -> bool {
        (self.as_ref()).is_some_and(|it| match it {
            JwkString::FromScript(it) => it.to_encoded_slice().eq_ascii(ascii.as_bytes()),
            JwkString::Unwrapped(it) => it.code_units().eq(ascii.bytes().map(u16::from)),
        })
    }

    fn is_absent_or(&self, ascii: &str) -> bool {
        self.is_none() || self.is(ascii)
    }

    fn decode(&self) -> Option<Secret> {
        with_bytes(
            self.as_ref()?,
            |unit| unit.min(0xff) as u8,
            decode_base64url,
        )
    }

    fn decode_leniently(&self) -> Option<Secret> {
        let decode = |text: &[u8]| {
            let mut bytes = Secret::try_zeroed(text.len())?;
            let len = bun_base64::decode_lenient(&mut bytes, text, bun_base64::Alphabet::Standard);
            Some(bytes.truncated(len))
        };
        with_bytes(self.as_ref()?, |unit| unit as u8, decode)
    }
}

fn with_bytes(
    text: &JwkString,
    narrow: fn(u16) -> u8,
    f: impl FnOnce(&[u8]) -> Option<Secret>,
) -> Option<Secret> {
    let narrowed = |len, units: &mut dyn Iterator<Item = u16>| {
        let mut bytes = Secret::try_zeroed(len)?;
        (bytes.iter_mut().zip(units)).for_each(|(byte, unit)| *byte = narrow(unit));
        Some(bytes)
    };
    match text {
        JwkString::FromScript(it) => match it.to_encoded_slice().code_units() {
            CodeUnits::U8(latin1) => f(latin1),
            CodeUnits::U16(utf16) => f(&narrowed(utf16.len(), &mut utf16.iter().copied())?),
        },
        JwkString::Unwrapped(it) => match it.ascii() {
            Some(ascii) => f(ascii),
            None => f(&narrowed(it.code_units().count(), &mut it.code_units())?),
        },
    }
}

/// Above 63 if it is not in the alphabet. There is no table: the index would be a part of a key.
#[inline]
fn sextet(character: u8) -> u8 {
    let one_based = |first: u8, count: u8, value: u8| {
        let offset = character.wrapping_sub(first);
        u8::from(offset < count).wrapping_neg() & offset.wrapping_add(value + 1)
    };
    let letter = one_based(b'A', 26, 0) | one_based(b'a', 26, 26);
    let other = one_based(b'0', 10, 52) | one_based(b'-', 1, 62) | one_based(b'_', 1, 63);
    (letter | other).wrapping_sub(1)
}

fn decode_base64url(padded: &[u8]) -> Option<Secret> {
    let mut text = padded;
    while let [rest @ .., b'='] = text {
        text = rest;
    }
    if text.len() % 4 == 1 || text.is_empty() != padded.is_empty() {
        return None;
    }
    let mut bytes = Secret::try_padded(&[text], b'A', text.len().next_multiple_of(4))?;
    let mut all = 0;
    for byte in bytes.iter_mut() {
        *byte = sextet(*byte);
        all |= *byte;
    }
    for group in 0..bytes.len() / 4 {
        let [a, b, c, d] = *bytes[4 * group..].first_chunk()?;
        *bytes[3 * group..].first_chunk_mut()? =
            [(a << 2) | (b >> 4), (b << 4) | (c >> 2), (c << 6) | d];
    }
    (all < 64).then(|| bytes.truncated(text.len() * 3 / 4))
}

pub fn encode_base64url(bytes: &[u8]) -> Result<Secret> {
    Operation.unless((bytes.len() * 4).div_ceil(3) <= crate::max_output_len(), "")?;
    let mut text = Secret::try_zeroed(bun_base64::url_safe_encode_len(bytes)).ok_or(Operation)?;
    let len = bun_base64::encode_url_safe(&mut text, bytes);
    Ok(text.truncated(len))
}

/// The `alg` of an HMAC or RSA key.
pub(crate) fn alg_with_hash(algorithm: Algorithm, hash: Hash) -> Option<&'static str> {
    let [sha1, sha224, sha256, sha384, sha512] = match algorithm {
        Algorithm::Hmac => ["HS1", "HS224", "HS256", "HS384", "HS512"],
        Algorithm::RsassaPkcs1 => ["RS1", "RS224", "RS256", "RS384", "RS512"],
        Algorithm::RsaPss => ["PS1", "PS224", "PS256", "PS384", "PS512"],
        Algorithm::RsaOaep => [
            "RSA-OAEP",
            "RSA-OAEP-224",
            "RSA-OAEP-256",
            "RSA-OAEP-384",
            "RSA-OAEP-512",
        ],
        _ => return None,
    };
    match hash {
        Hash::Sha1 => Some(sha1),
        Hash::Sha224 => Some(sha224),
        Hash::Sha256 => Some(sha256),
        Hash::Sha384 => Some(sha384),
        Hash::Sha512 => Some(sha512),
        Hash::Sha3_256 | Hash::Sha3_384 | Hash::Sha3_512 => None,
    }
}

pub(crate) const ALG_MISMATCH: &str = "JWK \"alg\" does not match the requested algorithm";

impl ImportedJwk {
    pub(crate) fn check_alg(&self, expected: Option<&str>) -> Result<()> {
        Data.unless(
            self.alg.is_none() || expected.is_some_and(|it| self.alg.is(it)),
            ALG_MISMATCH,
        )
    }

    /// `kty`, that the members which that requires are there, `use`, `key_ops` and `ext`.
    pub(crate) fn check(&self, attributes: Attributes) -> Result<()> {
        let has = |members: &[&Option<JwkString>]| members.iter().all(|it| it.is_some());
        let (kty, is_complete) = match attributes.algorithm.family() {
            Family::Rsa => (
                "RSA",
                has(&[&self.n, &self.e])
                    && (self.d.is_none() || has(&[&self.p, &self.q, &self.dp, &self.dq, &self.qi])),
            ),
            Family::Ec => ("EC", has(&[&self.crv, &self.x, &self.y])),
            Family::Okp(_) => ("OKP", has(&[&self.crv, &self.x])),
            Family::Akp(_) => ("AKP", has(&[&self.alg, &self.r#pub])),
            Family::Aes | Family::ChaCha | Family::Hmac | Family::Kdf => ("oct", self.k.is_some()),
        };
        Data.unless(self.kty.is_absent_or(kty), "Invalid JWK \"kty\" Parameter")?;
        if self.kty.is_none() || !is_complete {
            return Err(invalid_key_data());
        }
        let signs = attributes.algorithm.usages().contains(Usages::SIGN);
        Data.unless(
            self.r#use.is_absent_or(if signs { "sig" } else { "enc" })
                || attributes.usages.is_empty(),
            "Invalid JWK \"use\" Parameter",
        )?;
        if let Some(ops) = self.key_ops {
            Data.unless(!ops.has_duplicates, "Duplicate key operation")?;
            Data.unless(
                ops.usages.contains(attributes.usages),
                "Key operations and usage mismatch",
            )?;
        }
        Data.unless(
            self.ext != Some(false) || !attributes.is_extractable,
            "JWK \"ext\" Parameter and extractable mismatch",
        )
    }
}
