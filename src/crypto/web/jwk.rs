//! What the Web Crypto API adds to JSON Web Keys.

use bun_alloc::AllocError;
use bun_boringssl_sys::RsaPrivateComponents;
use bun_core::{SensitiveBytes, String, StringView, WTFString, WTFStringImplExt as _};
use bun_sort::SortByNumber as _;
use hashbrown::HashTable;
use hashbrown::hash_table::Entry;

use super::error::{INVALID_KEY_DATA, ensure};
use super::{
    Algorithm, Cause, CryptoKey, Error, ErrorKind, KeyClass, KeyUsage, KeyUsages,
    NormalizedAlgorithm, Params, Result,
};
use crate::decode_base64_strict;
use crate::jwk::{self, Member, Members, Value};
use crate::key::{Key, OKP_PRIVATE_KEY_LENGTH};

pub struct JsonWebKey {
    pub alg: Option<String>,
    pub crv: Option<String>,
    pub d: Option<String>,
    pub dp: Option<String>,
    pub dq: Option<String>,
    pub e: Option<String>,
    pub ext: Option<bool>,
    pub k: Option<String>,
    pub key_ops: Option<KeyOps>,
    pub kty: Option<String>,
    pub n: Option<String>,
    pub has_oth: bool,
    pub p: Option<String>,
    pub r#priv: Option<String>,
    pub r#pub: Option<String>,
    pub q: Option<String>,
    pub qi: Option<String>,
    pub r#use: Option<String>,
    pub x: Option<String>,
    pub y: Option<String>,
}

#[derive(Default)]
pub struct KeyOps {
    known: KeyUsages,
    unknown: Vec<WTFString>,
    has_obvious_duplicate: bool,
}

impl KeyOps {
    pub fn add(&mut self, name: WTFString) -> core::result::Result<(), AllocError> {
        if self.has_obvious_duplicate {
            return Ok(());
        }
        if let Some(usage) = KeyUsage::from_name(&StringView::from_encoded(name.to_encoded_slice()))
        {
            self.has_obvious_duplicate = !self.known.insert(usage);
            return Ok(());
        }
        // So the holes of a sparse array take no memory.
        self.has_obvious_duplicate =
            (self.unknown.last()).is_some_and(|it| it.eq_code_units(&name));
        let len = self.unknown.len();
        if len == self.unknown.capacity() {
            // By half, so that it is more often refused before the engine is, which aborts.
            (self.unknown.try_reserve_exact(len / 2 + 4)).map_err(|_| AllocError)?;
        }
        self.unknown.push(name);
        Ok(())
    }

    fn has_duplicate(&self) -> core::result::Result<bool, AllocError> {
        // The hash has 24 bits, and the table also reads the highest of 64.
        let hash = |it: &&WTFString| u64::from(it.hash()).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        if self.has_obvious_duplicate {
            return Ok(true);
        }
        let mut seen = HashTable::new();
        for name in &self.unknown {
            seen.try_reserve(1, hash).map_err(|_| AllocError)?;
            match seen.entry(hash(&name), |it| it.eq_code_units(name), hash) {
                Entry::Occupied(_) => return Ok(true),
                Entry::Vacant(entry) => entry.insert(name),
            };
        }
        Ok(false)
    }
}

fn member_equals(member: Option<&String>, expected: &str) -> bool {
    member.is_some_and(|it| it.eq_ascii(expected.as_bytes()))
}

fn decode_member(member: Option<&String>) -> Option<SensitiveBytes> {
    decode_base64_strict(member?.to_encoded_slice()).ok()?
}

fn decode_member_lenient(member: Option<&String>) -> Option<SensitiveBytes> {
    jwk::decode_base64url(member?.to_encoded_slice()).ok()
}

/// `None` if it is present but invalid.
fn decode_optional_member(
    member: Option<&String>,
    decode: fn(Option<&String>) -> Option<SensitiveBytes>,
) -> Option<Option<SensitiveBytes>> {
    match member {
        Some(_) => decode(member).map(Some),
        None => Some(None),
    }
}

impl JsonWebKey {
    pub(super) fn validate(
        &self,
        algorithm: Algorithm,
        is_extractable: bool,
        usages: KeyUsages,
    ) -> Result<()> {
        use ErrorKind::DataError;
        let (kty, required): (_, &[_]) = match algorithm.key_class() {
            KeyClass::Rsa if self.d.is_none() => ("RSA", &[&self.n, &self.e]),
            KeyClass::Rsa => (
                "RSA",
                &[
                    &self.n, &self.e, &self.p, &self.q, &self.dp, &self.dq, &self.qi,
                ],
            ),
            KeyClass::Ec => ("EC", &[&self.crv, &self.x, &self.y]),
            KeyClass::Okp(_) => ("OKP", &[&self.crv, &self.x]),
            KeyClass::Akp(_) => ("AKP", &[&self.alg, &self.r#pub]),
            _ => ("oct", &[&self.k]),
        };
        ensure(self.kty.is_some(), DataError, INVALID_KEY_DATA)?;
        ensure(
            member_equals(self.kty.as_ref(), kty),
            DataError,
            "Invalid JWK \"kty\" Parameter",
        )?;
        ensure(
            required.iter().all(|it| it.is_some()),
            DataError,
            INVALID_KEY_DATA,
        )?;
        let expected_use = if algorithm.allowed_usages().private.contains(KeyUsage::Sign) {
            "sig"
        } else {
            "enc"
        };
        ensure(
            usages.is_empty()
                || self.r#use.is_none()
                || member_equals(self.r#use.as_ref(), expected_use),
            DataError,
            "Invalid JWK \"use\" Parameter",
        )?;
        if let Some(key_ops) = &self.key_ops {
            ensure(
                !key_ops.has_duplicate()?,
                DataError,
                "Duplicate key operation",
            )?;
            ensure(
                key_ops.known.is_superset(usages),
                DataError,
                "Key operations and usage mismatch",
            )?;
        }
        ensure(
            !is_extractable || self.ext != Some(false),
            DataError,
            "JWK \"ext\" Parameter and extractable mismatch",
        )
    }

    pub(super) fn check_alg(&self, expected: Option<&str>) -> Result<()> {
        let matches =
            self.alg.is_none() || expected.is_some_and(|it| member_equals(self.alg.as_ref(), it));
        let message = "JWK \"alg\" does not match the requested algorithm";
        ensure(matches, ErrorKind::DataError, message)
    }

    /// `None` if it is not base64.
    pub(super) fn to_secret(&self) -> Result<Option<SensitiveBytes>> {
        let k = self.k.as_ref().ok_or_else(Error::operation_failed)?;
        Ok(decode_base64_strict(k.to_encoded_slice())?)
    }

    fn to_rsa_key(&self) -> Option<Key> {
        let (n, e) = (
            decode_member(self.n.as_ref())?,
            decode_member(self.e.as_ref())?,
        );
        // RFC 7518, 6.3.1.1
        let n = n.strip_prefix(&[0]).unwrap_or(&n);
        // BoringSSL has no multi-prime RSA.
        if n.is_empty() || e.is_empty() || self.has_oth {
            return None;
        }
        if self.d.is_none() {
            return jwk::import_rsa(n, &e, None);
        }
        let component = |member| decode_member(member).filter(|it| !it.is_empty());
        let (d, p, q) = (
            component(self.d.as_ref())?,
            component(self.p.as_ref())?,
            component(self.q.as_ref())?,
        );
        let (dp, dq, qi) = (
            component(self.dp.as_ref())?,
            component(self.dq.as_ref())?,
            component(self.qi.as_ref())?,
        );
        let components = RsaPrivateComponents {
            d: &*d,
            p: &p,
            q: &q,
            dp: &dp,
            dq: &dq,
            qi: &qi,
        };
        jwk::import_rsa(n, &e, Some(components))
    }

    pub(super) fn to_asymmetric_key(&self, normalized: &NormalizedAlgorithm) -> Result<Key> {
        use ErrorKind::DataError;
        let algorithm = normalized.algorithm;
        let (key, error_message) = match (algorithm.key_class(), &normalized.params) {
            (KeyClass::Okp(key_algorithm), _) => {
                let message = "JWK \"crv\" Parameter and algorithm name mismatch";
                ensure(
                    member_equals(self.crv.as_ref(), algorithm.name()),
                    DataError,
                    message,
                )?;
                if algorithm == Algorithm::Ed25519 && !member_equals(self.alg.as_ref(), "EdDSA") {
                    self.check_alg(Some("Ed25519"))?;
                }
                let import = || {
                    let (x, d) = (
                        decode_member_lenient(self.x.as_ref())?,
                        decode_optional_member(self.d.as_ref(), decode_member_lenient)?,
                    );
                    // Other libraries append the public key to the seed.
                    let seed = (d.as_deref()).and_then(|it| it.strip_suffix(&x[..]));
                    let seed = seed.filter(|it| {
                        it.len() == OKP_PRIVATE_KEY_LENGTH && algorithm == Algorithm::Ed25519
                    });
                    jwk::import_okp_or_akp(key_algorithm, &x, seed.or(d.as_deref()))
                };
                (import(), "Invalid JWK OKP key")
            }
            (KeyClass::Akp(key_algorithm), _) => {
                let message = "JWK \"alg\" Parameter and algorithm name mismatch";
                ensure(
                    member_equals(self.alg.as_ref(), algorithm.name()),
                    DataError,
                    message,
                )?;
                let import = || {
                    let (public, seed) = (
                        decode_member(self.r#pub.as_ref())?,
                        decode_optional_member(self.r#priv.as_ref(), decode_member)?,
                    );
                    jwk::import_okp_or_akp(key_algorithm, &public, seed.as_deref())
                };
                (import(), "Invalid JWK AKP key")
            }
            (_, &Params::NamedCurve(Some(curve))) => {
                let message = "JWK \"crv\" does not match the requested algorithm";
                ensure(
                    member_equals(self.crv.as_ref(), curve.name()),
                    DataError,
                    message,
                )?;
                if algorithm == Algorithm::Ecdsa {
                    self.check_alg(Some(curve.jwk_alg()))?;
                }
                let import = || {
                    let (x, y, d) = (
                        decode_member(self.x.as_ref())?,
                        decode_member(self.y.as_ref())?,
                        decode_optional_member(self.d.as_ref(), decode_member)?,
                    );
                    jwk::import_ec(curve.nid(), &x, &y, d.as_deref())
                };
                (import(), "Invalid JWK EC key")
            }
            _ => {
                self.check_alg(algorithm.jwk_alg(normalized.hash(), 0))?;
                (self.to_rsa_key(), "Invalid JWK RSA key")
            }
        };
        key.ok_or_else(|| Error::invalid_key_data(Cause::InvalidJwk(error_message)))
    }
}

/// Alphabetical.
pub(super) fn export_jwk(key: &CryptoKey) -> Option<Members<'_>> {
    let len = match &key.key {
        Key::Secret(secret) => secret.len(),
        _ => 0,
    };
    let alg = key.algorithm.jwk_alg(key.hash, len);
    let mut members = jwk::export(&key.key).ok()?;
    members.extend(alg.map(|alg| (Member::Alg, Value::Text(alg))));
    members.push((Member::Ext, Value::True));
    members.push((Member::KeyOps, Value::KeyOps(key.usages)));
    members.sort_by_number(|it| it.0 as u8);
    Some(members)
}

/// Padded with spaces to a multiple of `block_size`.
pub fn jwk_to_json(members: &Members<'_>, block_size: usize) -> Result<SensitiveBytes> {
    const MAX_USAGES_LENGTH: usize = 192;
    const MAX_MEMBER_OVERHEAD: usize = 32;
    let bytes = members.iter().filter_map(|it| it.1.as_bytes());
    let capacity = bytes.map(jwk::base64url_len).sum::<usize>()
        + members.len() * MAX_MEMBER_OVERHEAD
        + MAX_USAGES_LENGTH
        + block_size;
    let mut json = SensitiveBytes::try_with_capacity(capacity)?;
    json.append_with(capacity, |mut to| {
        for (index, (member, value)) in members.iter().enumerate() {
            to.append(if index == 0 { b"{\"" } else { b",\"" });
            to.append(member.name().as_bytes());
            to.append(b"\":");
            match value {
                Value::True => to.append(b"true"),
                Value::KeyOps(usages) => {
                    to.append(b"[");
                    for (index, usage) in usages.iter().enumerate() {
                        to.append(if index == 0 { b"\"" } else { b",\"" });
                        to.append(usage.name().as_bytes());
                        to.append(b"\"");
                    }
                    to.append(b"]");
                }
                Value::Text(text) => {
                    to.append(b"\"");
                    to.append(text.as_bytes());
                    to.append(b"\"");
                }
                Value::Bytes(_) | Value::BorrowedBytes(_) => {
                    to.append(b"\"");
                    jwk::encode_base64url(value.as_bytes().unwrap_or_default(), to.reborrow());
                    to.append(b"\"");
                }
            }
        }
        to.append(b"}");
        while !(capacity - to.capacity()).is_multiple_of(block_size) {
            to.append(b" ");
        }
    });
    Ok(json)
}
