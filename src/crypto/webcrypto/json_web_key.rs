//! What the Web Crypto API adds to JSON Web Keys.

use bun_alloc::AllocError;
use bun_base64::{Alphabet, url_safe_encode_len};
use bun_boringssl_sys::RsaPrivateComponents;
use bun_core::{SensitiveBytes, String, WTFString, WTFStringImplExt as _};
use bun_simdutf_sys::simdutf;
use bun_sort::SortByNumber as _;
use hashbrown::HashTable;
use hashbrown::hash_table::Entry;

use super::error::{INVALID_KEY_DATA, ensure};
use super::{
    Algorithm, Cause, CryptoKey, Error, ErrorKind, KeyClass, KeyUsage, KeyUsages,
    NormalizedAlgorithm, Params, Result,
};
use crate::base64;
use crate::jwk::{self, MemberName, MemberValue, Members};
use crate::key::{KeyObjectData, KeyType, OKP_PRIVATE_KEY_LENGTH};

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
    has_found_duplicate: bool,
}

impl KeyOps {
    pub fn add(&mut self, name: WTFString) -> Result<(), AllocError> {
        if self.has_found_duplicate {
            return Ok(());
        }
        if let Some(usage) = KeyUsage::from_name(name.to_encoded_slice()) {
            self.has_found_duplicate = !self.known.insert(usage);
            return Ok(());
        }
        // A run of equal names, like the holes of a sparse array, is caught without storing it.
        self.has_found_duplicate = (self.unknown.last()).is_some_and(|it| it.eq_code_units(&name));
        let len = self.unknown.len();
        if len == self.unknown.capacity() {
            // Grows more often than by doubling, so that this tends to run out of memory before JavaScriptCore, which aborts.
            (self.unknown.try_reserve_exact(len / 2 + 4)).map_err(|_| AllocError)?;
        }
        self.unknown.push(name);
        Ok(())
    }

    fn has_duplicate(&self) -> Result<bool, AllocError> {
        // `WTFString::hash` has 24 bits, and hashbrown takes its tag from the top bits of 64.
        let hash = |it: &&WTFString| u64::from(it.hash()).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        if self.has_found_duplicate {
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

fn decode_member_forgiving(member: Option<&String>) -> Option<SensitiveBytes> {
    base64::decode_forgiving(member?.to_encoded_slice()).ok()?
}

fn decode_member_lenient(member: Option<&String>) -> Option<SensitiveBytes> {
    base64::decode_lenient(member?.to_encoded_slice(), Alphabet::UrlSafe).ok()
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
    pub(super) fn key_type(&self, class: KeyClass) -> KeyType {
        let private_member = match class {
            KeyClass::Akp(_) => &self.r#priv,
            _ => &self.d,
        };
        match private_member {
            Some(_) => KeyType::Private,
            None => KeyType::Public,
        }
    }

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
            KeyClass::Aes | KeyClass::Hmac | KeyClass::ChaCha20Poly1305 | KeyClass::Kdf => {
                ("oct", &[&self.k])
            }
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
        let expected_use = if algorithm
            .allowed_usages()
            .private_or_secret
            .contains(KeyUsage::Sign)
        {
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
        ensure(
            self.alg.is_none() || expected.is_some_and(|it| member_equals(self.alg.as_ref(), it)),
            ErrorKind::DataError,
            "JWK \"alg\" does not match the requested algorithm",
        )
    }

    /// `None` if it is not base64.
    pub(super) fn to_secret_bytes(&self) -> Result<Option<SensitiveBytes>> {
        let k = self.k.as_ref().ok_or_else(Error::operation_failed)?;
        Ok(base64::decode_forgiving(k.to_encoded_slice())?)
    }

    fn to_rsa_key(&self) -> Option<KeyObjectData> {
        let (n, e) = (
            decode_member_forgiving(self.n.as_ref())?,
            decode_member_forgiving(self.e.as_ref())?,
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
        let component = |member| decode_member_forgiving(member).filter(|it| !it.is_empty());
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

    pub(super) fn to_asymmetric_key(
        &self,
        normalized: &NormalizedAlgorithm,
    ) -> Result<KeyObjectData> {
        use ErrorKind::DataError;
        let algorithm = normalized.identifier;
        let (key, error_message) = match (algorithm.key_class(), &normalized.params) {
            (KeyClass::Okp(asymmetric_key_type), _) => {
                ensure(
                    member_equals(self.crv.as_ref(), algorithm.name()),
                    DataError,
                    "JWK \"crv\" Parameter and algorithm name mismatch",
                )?;
                if algorithm == Algorithm::Ed25519 && !member_equals(self.alg.as_ref(), "EdDSA") {
                    self.check_alg(Some("Ed25519"))?;
                }
                let import = || {
                    // Node decodes them as `Buffer.from()` does.
                    let (x, d) = (
                        decode_member_lenient(self.x.as_ref())?,
                        decode_optional_member(self.d.as_ref(), decode_member_lenient)?,
                    );
                    // Other libraries append the public key to the seed.
                    let seed = (d.as_deref()).and_then(|it| it.strip_suffix(&x[..]));
                    let seed = seed.filter(|it| {
                        it.len() == OKP_PRIVATE_KEY_LENGTH && algorithm == Algorithm::Ed25519
                    });
                    jwk::import_okp_or_akp(asymmetric_key_type, &x, seed.or(d.as_deref()))
                };
                (import(), "Invalid JWK OKP key")
            }
            (KeyClass::Akp(asymmetric_key_type), _) => {
                ensure(
                    member_equals(self.alg.as_ref(), algorithm.name()),
                    DataError,
                    "JWK \"alg\" Parameter and algorithm name mismatch",
                )?;
                let import = || {
                    let (public, seed) = (
                        decode_member_forgiving(self.r#pub.as_ref())?,
                        decode_optional_member(self.r#priv.as_ref(), decode_member_forgiving)?,
                    );
                    jwk::import_okp_or_akp(asymmetric_key_type, &public, seed.as_deref())
                };
                (import(), "Invalid JWK AKP key")
            }
            (
                KeyClass::Ec,
                &Params::EcKey {
                    named_curve: Some(curve),
                },
            ) => {
                ensure(
                    member_equals(self.crv.as_ref(), curve.name()),
                    DataError,
                    "JWK \"crv\" does not match the requested algorithm",
                )?;
                if algorithm == Algorithm::Ecdsa {
                    self.check_alg(Some(curve.jwk_alg()))?;
                }
                let import = || {
                    let (x, y, d) = (
                        decode_member_forgiving(self.x.as_ref())?,
                        decode_member_forgiving(self.y.as_ref())?,
                        decode_optional_member(self.d.as_ref(), decode_member_forgiving)?,
                    );
                    jwk::import_ec(curve.nid(), &x, &y, d.as_deref())
                };
                (import(), "Invalid JWK EC key")
            }
            (KeyClass::Rsa, _) => {
                self.check_alg(algorithm.jwk_alg(normalized.hash(), None))?;
                (self.to_rsa_key(), "Invalid JWK RSA key")
            }
            _ => return Err(Error::operation_failed()),
        };
        key.ok_or_else(|| Error::invalid_key_data(Cause::InvalidJwk(error_message)))
    }
}

pub(super) fn export_jwk(key: &CryptoKey) -> Option<Members<'_>> {
    let secret_key_len = match &key.handle {
        KeyObjectData::Secret(secret) => Some(secret.len()),
        KeyObjectData::Public(_) | KeyObjectData::Private(_) => None,
    };
    let alg = key.algorithm.jwk_alg(key.hash, secret_key_len);
    let mut members = jwk::export(&key.handle).ok()?;
    members.extend(alg.map(|alg| (MemberName::Alg, MemberValue::Text(alg))));
    members.push((MemberName::Ext, MemberValue::Ext));
    members.push((MemberName::KeyOps, MemberValue::KeyOps(key.usages)));
    members.sort_by_number(|&(name, _)| name as u8);
    Some(members)
}

/// Padded with spaces to a multiple of `block_size`.
pub fn jwk_to_padded_json(members: &Members<'_>, block_size: usize) -> Result<SensitiveBytes> {
    let max_member_len = |(name, value): &(MemberName, MemberValue<'_>)| {
        let value_len = match value {
            MemberValue::Ext => "true".len(),
            MemberValue::KeyOps(usages) => (usages.iter())
                .map(|it| r#","""#.len() + it.name().len())
                .sum(),
            MemberValue::Text(text) => text.len(),
            MemberValue::Bytes(bytes) => url_safe_encode_len(bytes),
            MemberValue::BorrowedBytes(bytes) => url_safe_encode_len(bytes),
        };
        r#","":"""#.len() + name.as_str().len() + value_len
    };
    let capacity = members.iter().map(max_member_len).sum::<usize>() + "}".len() + block_size;
    let mut json = SensitiveBytes::try_with_capacity(capacity)?;
    json.append_with(capacity, |mut out| {
        for (index, (name, value)) in members.iter().enumerate() {
            out.append(if index == 0 { b"{\"" } else { b",\"" });
            out.append(name.as_str().as_bytes());
            out.append(b"\":");
            match value {
                MemberValue::Ext => out.append(b"true"),
                MemberValue::KeyOps(usages) => {
                    out.append(b"[");
                    for (index, usage) in usages.iter().enumerate() {
                        out.append(if index == 0 { b"\"" } else { b",\"" });
                        out.append(usage.name().as_bytes());
                        out.append(b"\"");
                    }
                    out.append(b"]");
                }
                MemberValue::Text(text) => {
                    out.append(b"\"");
                    out.append(text.as_bytes());
                    out.append(b"\"");
                }
                MemberValue::Bytes(_) | MemberValue::BorrowedBytes(_) => {
                    out.append(b"\"");
                    let bytes = value.as_bytes().unwrap_or_default();
                    simdutf::base64::encode(bytes, out.reborrow(), Alphabet::UrlSafe);
                    out.append(b"\"");
                }
            }
        }
        out.append(b"}");
        while !(capacity - out.capacity()).is_multiple_of(block_size) {
            out.append(b" ");
        }
    });
    Ok(json)
}
