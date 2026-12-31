//! The keys of RSASSA-PKCS1-v1_5, RSA-PSS and RSA-OAEP.

use bun_boringssl::pkey::{Der, Kind, Trailing};

use crate::ErrorKind::{NotSupported, Operation};
use crate::error::{OrFail as _, invalid_key_data, invalid_key_type};
use crate::jwk::{Member as _, alg_with_hash};
use crate::key::Material;
use crate::{
    Attributes, Exported, ExportedJwk, Format, Hash, ImportedJwk, Key, KeyData, KeyType, PKey,
    Result, RsaPrivate, Secret,
};

pub(crate) fn generate(bits: u32, exponent: &[u8]) -> Option<PKey> {
    let append = |number: u32, &byte: &u8| Some(number.checked_mul(256)? | u32::from(byte));
    let exponent = exponent.iter().try_fold(0, append);
    PKey::generate_rsa(bits, exponent.filter(|&it| it >= 3 && it % 2 == 1)?)
}

pub(crate) fn import(attributes: Attributes, hash: Hash, data: KeyData<'_>) -> Result<Key> {
    let Some(kind) = data
        .key_type()
        .filter(|_| !matches!(data, KeyData::Bytes(Format::Raw, _)))
    else {
        return Err(attributes.algorithm.unable_to_import(Format::Raw));
    };
    attributes.check_usages_to_import(kind)?;
    let key = match data {
        KeyData::Jwk(jwk) => {
            jwk.check_use(attributes)?;
            jwk.check_alg(alg_with_hash(attributes.algorithm, hash))?;
            from_jwk(attributes, jwk)
        }
        KeyData::Bytes(Format::Pkcs8, der) => PKey::from_pkcs8_info(der, Trailing::Ignore),
        KeyData::Bytes(_, der) => PKey::from_der(Der::Spki, der, Trailing::Ignore),
    };
    let key = key.ok_or_else(invalid_key_data)?;
    if !key.is(Kind::Rsa) {
        return Err(invalid_key_type());
    }
    Ok(attributes.key(kind, Material::Rsa(hash, key)))
}

fn from_jwk(attributes: Attributes, jwk: &ImportedJwk) -> Option<PKey> {
    jwk.check("RSA", &[], attributes).ok()?;
    // BoringSSL has no multi-prime RSA.
    if jwk.has_oth {
        return None;
    }
    let (n, e) = (jwk.n.decode()?, jwk.e.decode()?);
    let ImportedJwk {
        d,
        p,
        q,
        dp,
        dq,
        qi,
        ..
    } = jwk;
    let private = match d {
        Some(_) => Some(
            RsaPrivate {
                d,
                p,
                q,
                dp,
                dq,
                qi,
            }
            .try_map(|it| it.decode())?,
        ),
        None => None,
    };
    // RFC 7518, 6.3.1.1.
    from_numbers(n.strip_prefix(&[0]).unwrap_or(&n), &e, private.as_ref())
}

/// No number may be without bytes.
pub(crate) fn from_numbers(
    n: &[u8],
    e: &[u8],
    private: Option<&RsaPrivate<Secret>>,
) -> Option<PKey> {
    let has_bytes = |number: &[u8]| (!number.is_empty()).then_some(());
    has_bytes(n)?;
    has_bytes(e)?;
    if let Some(private) = private {
        private.try_map(|it| has_bytes(it))?;
    }
    PKey::from_rsa_numbers(n, e, private)
}

pub(crate) fn export(key: &Key, hash: Hash, rsa: &PKey, format: Format) -> Result<Exported> {
    let n = rsa.rsa_modulus().or_fail()?;
    Operation.unless(n.bits() != 0, "")?;
    match format {
        Format::Spki => key.export_if(KeyType::Public, || rsa.to_der(Der::Spki)),
        Format::Pkcs8 => key.export_if(KeyType::Private, || rsa.to_der(Der::Pkcs8)),
        Format::Jwk => {
            let mut jwk = ExportedJwk::new("RSA", key.attributes);
            jwk.alg = alg_with_hash(key.attributes.algorithm, hash);
            jwk.n = Some(n.to_bytes().or_fail()?);
            jwk.e = Some(rsa.rsa_exponent().and_then(|it| it.to_bytes()).or_fail()?);
            if key.kind == KeyType::Private {
                let it = rsa.rsa_private_numbers().or_fail()?;
                (jwk.d, jwk.p, jwk.q) = (Some(it.d), Some(it.p), Some(it.q));
                (jwk.dp, jwk.dq, jwk.qi) = (Some(it.dp), Some(it.dq), Some(it.qi));
            }
            Ok(Exported::Jwk(jwk))
        }
        _ => Err(NotSupported.into()),
    }
}
