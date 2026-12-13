//! What the Web Crypto API adds to JSON Web Keys.

use core::cmp::Ordering;
use std::collections::BTreeSet;

use bun_boringssl_sys::RsaPrivateComponents;
use bun_core::{SensitiveBytes, String, WTFString};
use bun_sort::SortByNumber as _;

use super::error::{INVALID_KEY_DATA, check};
use super::{
    Algorithm, Cause, CryptoKey, Error, ErrorKind, Family, KeyUsage, KeyUsages,
    NormalizedAlgorithm, Params, Result,
};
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

/// The hash saves comparing long names. A tree, because script can choose names whose hashes collide.
struct HashedName(u32, String);

impl Ord for HashedName {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.0.cmp(&other.0))
            .then_with(|| (self.1.to_encoded_slice()).cmp_code_units(other.1.to_encoded_slice()))
    }
}

impl PartialOrd for HashedName {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for HashedName {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other).is_eq()
    }
}

impl Eq for HashedName {}

#[derive(Default)]
pub struct KeyOps {
    known: KeyUsages,
    unknown: BTreeSet<HashedName>,
    has_duplicate: bool,
}

impl KeyOps {
    pub fn add(&mut self, name: WTFString) {
        if self.has_duplicate {
            return;
        }
        let (hash, name) = (name.hash(), String::from_wtf(name));
        self.has_duplicate = !match KeyUsage::from_name(&name) {
            Some(usage) => self.known.insert(usage),
            None => self.unknown.insert(HashedName(hash, name)),
        };
    }
}

fn member_equals(member: Option<&String>, expected: &str) -> bool {
    member.is_some_and(|it| it.eq_ascii(expected.as_bytes()))
}

fn decode(member: Option<&String>) -> Option<SensitiveBytes> {
    jwk::decode(member?.to_encoded_slice()).ok()
}

/// `None` if it is there, and cannot be decoded.
fn decode_optional(member: Option<&String>) -> Option<Option<SensitiveBytes>> {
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
        let (kty, required): (_, &[_]) = match algorithm.family() {
            Family::Rsa if self.d.is_none() => ("RSA", &[&self.n, &self.e]),
            Family::Rsa => (
                "RSA",
                &[
                    &self.n, &self.e, &self.p, &self.q, &self.dp, &self.dq, &self.qi,
                ],
            ),
            Family::Ec => ("EC", &[&self.crv, &self.x, &self.y]),
            Family::Okp(_) => ("OKP", &[&self.crv, &self.x]),
            Family::Akp(_) => ("AKP", &[&self.alg, &self.r#pub]),
            _ => ("oct", &[&self.k]),
        };
        check(self.kty.is_some(), DataError, INVALID_KEY_DATA)?;
        check(
            member_equals(self.kty.as_ref(), kty),
            DataError,
            "Invalid JWK \"kty\" Parameter",
        )?;
        check(
            required.iter().all(|it| it.is_some()),
            DataError,
            INVALID_KEY_DATA,
        )?;
        let expected_use = if algorithm.allowed_usages().private.contains(KeyUsage::Sign) {
            "sig"
        } else {
            "enc"
        };
        check(
            usages.is_empty()
                || self.r#use.is_none()
                || member_equals(self.r#use.as_ref(), expected_use),
            DataError,
            "Invalid JWK \"use\" Parameter",
        )?;
        if let Some(operations) = &self.key_ops {
            check(
                !operations.has_duplicate,
                DataError,
                "Duplicate key operation",
            )?;
            check(
                operations.known.is_superset(usages),
                DataError,
                "Key operations and usage mismatch",
            )?;
        }
        check(
            !is_extractable || self.ext != Some(false),
            DataError,
            "JWK \"ext\" Parameter and extractable mismatch",
        )
    }

    pub(super) fn check_alg(&self, expected: Option<&str>) -> Result<()> {
        let matches =
            self.alg.is_none() || expected.is_some_and(|it| member_equals(self.alg.as_ref(), it));
        let message = "JWK \"alg\" does not match the requested algorithm";
        check(matches, ErrorKind::DataError, message)
    }

    pub(super) fn to_secret(&self) -> Result<SensitiveBytes> {
        decode(self.k.as_ref()).ok_or_else(Error::operation_failed)
    }

    fn to_rsa_key(&self) -> Option<Key> {
        let (n, e) = (decode(self.n.as_ref())?, decode(self.e.as_ref())?);
        // RFC 7518, 6.3.1.1
        let n = n.strip_prefix(&[0]).unwrap_or(&n);
        // BoringSSL has no multi-prime RSA.
        if n.is_empty() || e.is_empty() || self.has_oth {
            return None;
        }
        if self.d.is_none() {
            return jwk::import_rsa(n, &e, None);
        }
        let part = |member| decode(member).filter(|it| !it.is_empty());
        let (d, p, q) = (
            part(self.d.as_ref())?,
            part(self.p.as_ref())?,
            part(self.q.as_ref())?,
        );
        let (dp, dq, qi) = (
            part(self.dp.as_ref())?,
            part(self.dq.as_ref())?,
            part(self.qi.as_ref())?,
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
        let (key, invalid) = match (algorithm.family(), &normalized.params) {
            (Family::Okp(key_algorithm), _) => {
                let message = "JWK \"crv\" Parameter and algorithm name mismatch";
                check(
                    member_equals(self.crv.as_ref(), algorithm.name()),
                    DataError,
                    message,
                )?;
                if algorithm == Algorithm::Ed25519 && !member_equals(self.alg.as_ref(), "EdDSA") {
                    self.check_alg(Some("Ed25519"))?;
                }
                let import = || {
                    let (x, d) = (decode(self.x.as_ref())?, decode_optional(self.d.as_ref())?);
                    // Other libraries append the public key to the seed.
                    let seed = (d.as_deref()).and_then(|it| it.strip_suffix(&x[..]));
                    let seed = seed.filter(|it| {
                        it.len() == OKP_PRIVATE_KEY_LENGTH && algorithm == Algorithm::Ed25519
                    });
                    jwk::import_raw(key_algorithm, &x, seed.or(d.as_deref()))
                };
                (import(), "Invalid JWK OKP key")
            }
            (Family::Akp(key_algorithm), _) => {
                let message = "JWK \"alg\" Parameter and algorithm name mismatch";
                check(
                    member_equals(self.alg.as_ref(), algorithm.name()),
                    DataError,
                    message,
                )?;
                let import = || {
                    let (public, seed) = (
                        decode(self.r#pub.as_ref())?,
                        decode_optional(self.r#priv.as_ref())?,
                    );
                    jwk::import_raw(key_algorithm, &public, seed.as_deref())
                };
                (import(), "Invalid JWK AKP key")
            }
            (_, &Params::NamedCurve(Some(curve))) => {
                let message = "JWK \"crv\" does not match the requested algorithm";
                check(
                    member_equals(self.crv.as_ref(), curve.name()),
                    DataError,
                    message,
                )?;
                if algorithm == Algorithm::Ecdsa {
                    self.check_alg(Some(curve.jwk_alg()))?;
                }
                let import = || {
                    let (x, y, d) = (
                        decode(self.x.as_ref())?,
                        decode(self.y.as_ref())?,
                        decode_optional(self.d.as_ref())?,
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
        key.ok_or_else(|| Error::invalid_key_data(Cause::InvalidJwk(invalid)))
    }
}

/// In the order of the alphabet.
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

/// With spaces up to a multiple of `block` bytes.
pub fn jwk_to_json(members: &Members<'_>, block: usize) -> Result<SensitiveBytes> {
    const MAX_USAGES_LENGTH: usize = 192;
    const MAX_MEMBER_OVERHEAD: usize = 32;
    let bytes = members.iter().filter_map(|it| it.1.bytes());
    let capacity = bytes.map(jwk::encoded_len).sum::<usize>()
        + members.len() * MAX_MEMBER_OVERHEAD
        + MAX_USAGES_LENGTH
        + block;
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
                Value::Bytes(_) | Value::Secret(_) => {
                    to.append(b"\"");
                    jwk::encode(value.bytes().unwrap_or_default(), to.reborrow());
                    to.append(b"\"");
                }
            }
        }
        to.append(b"}");
        while !(capacity - to.capacity()).is_multiple_of(block) {
            to.append(b" ");
        }
    });
    Ok(json)
}
