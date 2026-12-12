use bun_boringssl_sys::*;
use bun_core::SensitiveBytes;
use bun_sort::SortByNumber as _;

use super::{CryptoKey, Error, ErrorKind, Family, Format, Result, check};
use crate::jwk::{self, Members, Name, Value};
use crate::key::{self, Key};

pub enum Exported<'k> {
    Bytes(SensitiveBytes),
    /// In the order of the alphabet.
    Jwk(Members<'k>),
}

/// With spaces up to a multiple of `block` bytes.
pub fn to_json(members: &Members<'_>, block: usize) -> Result<SensitiveBytes> {
    const ROOM_FOR_USAGES: usize = 192;
    const ROOM_FOR_MEMBER: usize = 32;
    let bytes = members.iter().filter_map(|it| it.1.bytes());
    let room = bytes.map(jwk::encoded_len).sum::<usize>()
        + members.len() * ROOM_FOR_MEMBER
        + ROOM_FOR_USAGES
        + block;
    let mut json =
        SensitiveBytes::try_with_capacity(room).map_err(|_| Error::operation_failed())?;
    json.append_with(room, |mut to| {
        for (index, (name, value)) in members.iter().enumerate() {
            to.append(if index == 0 { b"{\"" } else { b",\"" });
            to.append(name.text().as_bytes());
            to.append(b"\":");
            match value {
                Value::True => to.append(b"true"),
                Value::Operations(usages) => {
                    to.append(b"[");
                    for (index, name) in usages.names().enumerate() {
                        to.append(if index == 0 { b"\"" } else { b",\"" });
                        to.append(name.as_bytes());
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
        while !(room - to.capacity()).is_multiple_of(block) {
            to.append(b" ");
        }
    });
    Ok(json)
}

/// With the public key, which is not compressed.
pub fn to_pkcs8(key: &EVP_PKEY) -> Option<OpensslBytes> {
    let Some(ec) = key.ec_key() else {
        return key.marshal_pkcs8();
    };
    let mut copy = ec.try_clone()?;
    copy.reset_encoding();
    PKey::from_ec_key(copy)?.marshal_pkcs8()
}

fn to_jwk(key: &CryptoKey) -> Option<Members<'_>> {
    let len = match &key.key {
        Key::Secret(secret) => secret.len(),
        _ => 0,
    };
    let alg = key.algorithm.jwk_alg(key.hash, len);
    let mut members = jwk::export(&key.key).ok()?;
    members.extend(alg.map(|alg| (Name::Alg, Value::Text(alg))));
    members.push((Name::Ext, Value::True));
    members.push((Name::KeyOps, Value::Operations(key.usages)));
    members.sort_by_number(|it| it.0 as u8);
    Some(members)
}

pub fn export_key(format: Format, key: &CryptoKey) -> Result<Exported<'_>> {
    const PUBLIC: &str = "Key must be a public key";
    const PRIVATE: &str = "Key must be a private key";
    let (name, family) = (key.algorithm.name(), key.algorithm.family());
    if matches!(family, Family::Derivation) {
        return Err(ErrorKind::NotSupported.with(format!("{name} key export is not supported")));
    }
    check(
        key.is_extractable,
        ErrorKind::InvalidAccess,
        "key is not extractable",
    )?;
    if !matches!(
        format,
        Format::RawPublic | Format::RawPrivate | Format::RawSeed
    ) && (key.key.as_asymmetric()).is_some_and(|it| it.rsa().is_some() && it.size() == 0)
    {
        return Err(Error::operation_failed());
    }
    let _clear = ClearErrorOnReturn::enter();
    let copy = |bytes: &[u8]| SensitiveBytes::try_copy(bytes).ok();
    let bytes = match (format, family, &key.key) {
        (Format::Jwk, ..) => {
            return to_jwk(key)
                .map(Exported::Jwk)
                .ok_or_else(Error::operation_failed);
        }
        (Format::RawSecret, _, Key::Secret(secret))
        | (Format::Raw, Family::Aes | Family::Hmac, Key::Secret(secret)) => copy(secret),
        (Format::Spki, _, Key::Public(_) | Key::Private(_)) => {
            (key.require_public(PUBLIC)?.marshal_spki()).and_then(|it| copy(&it))
        }
        (Format::Pkcs8, _, Key::Public(_) | Key::Private(_)) => {
            to_pkcs8(key.require_private(PRIVATE)?).and_then(|it| copy(&it))
        }
        (Format::Raw | Format::RawPublic, Family::Ec | Family::OctetKeyPair(_), _)
        | (Format::RawPublic, Family::PostQuantum(_), _) => {
            let raw = key::raw_public(key.require_public(PUBLIC)?, PointForm::Uncompressed);
            raw.ok().map(Into::into)
        }
        (Format::RawSeed, Family::PostQuantum(_), _) => {
            key.require_private(PRIVATE)?.private_seed()
        }
        _ => {
            let (kind, format) = (key.key_type().name(), format.name());
            return Err(ErrorKind::NotSupported.with(format!(
                "Unable to export {name} {kind} key using {format} format"
            )));
        }
    };
    let failed = || Error::operation_failed_because("Failed to encode key");
    bytes.map(Exported::Bytes).ok_or_else(failed)
}
