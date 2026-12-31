//! The keys of RSASSA-PKCS1-v1_5, RSA-PSS and RSA-OAEP.

use bun_boringssl::pkey::{Der, Kind, Trailing};

use crate::ErrorKind::Operation;
use crate::error::{invalid_key_data, invalid_key_type};
use crate::jwk::{Member as _, alg_with_hash};
use crate::key::Material;
use crate::{
    Algorithm, Exported, ExportedJwk, Format, Hash, ImportedJwk, Key, KeyData, KeyType, PKey,
    Result, RsaPrivate,
};

pub(crate) fn check_generation(bits: u32, exponent: Option<u32>) -> Result<()> {
    Operation.unless(bits >= 512, "algorithm.modulusLength must be at least 512")?;
    let exponent = exponent.ok_or_else(|| {
        Operation.with("algorithm.publicExponent must fit in an unsigned 32-bit integer")
    })?;
    Operation.unless(exponent >= 3, "algorithm.publicExponent must be at least 3")?;
    Operation.unless(exponent % 2 == 1, "algorithm.publicExponent must be odd")
}

pub(crate) fn import(algorithm: Algorithm, hash: Hash, data: &KeyData<'_>) -> Result<Material> {
    let key = match data {
        KeyData::Jwk(jwk) => {
            jwk.check_alg(alg_with_hash(algorithm, hash))?;
            from_jwk(jwk)
        }
        KeyData::Bytes(Format::Pkcs8, der) => PKey::from_pkcs8_info(der, Trailing::Ignore),
        KeyData::Bytes(_, der) => PKey::from_der(Der::Spki, der, Trailing::Ignore),
    };
    let key = key.ok_or_else(invalid_key_data)?;
    if !key.is(Kind::Rsa) {
        return Err(invalid_key_type());
    }
    Ok(Material::Rsa(hash, key))
}

fn from_jwk(jwk: &ImportedJwk) -> Option<PKey> {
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
    PKey::from_rsa_numbers(n.strip_prefix(&[0]).unwrap_or(&n), &e, private.as_ref())
}

pub(crate) fn export(key: &Key, hash: Hash, rsa: &PKey, format: Format) -> Option<Exported> {
    let n = rsa.rsa_modulus().filter(|it| it.bits() != 0)?;
    match format {
        Format::Pkcs8 => rsa.to_der(Der::Pkcs8).map(Exported::Bytes),
        Format::Jwk => {
            let mut jwk = ExportedJwk::new("RSA", key.attributes);
            jwk.alg = alg_with_hash(key.attributes.algorithm, hash);
            jwk.n = Some(n.to_bytes()?);
            jwk.e = Some(rsa.rsa_exponent()?.to_bytes()?);
            if key.kind == KeyType::Private {
                let it = rsa.rsa_private_numbers()?;
                (jwk.d, jwk.p, jwk.q) = (Some(it.d), Some(it.p), Some(it.q));
                (jwk.dp, jwk.dq, jwk.qi) = (Some(it.dp), Some(it.dq), Some(it.qi));
            }
            Some(Exported::Jwk(jwk))
        }
        _ => rsa.to_der(Der::Spki).map(Exported::Bytes),
    }
}
