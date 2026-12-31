use bun_boringssl::pkey::{Der, Kind};

use crate::ErrorKind::{Data, InvalidAccess, NotSupported, Operation, Syntax};
use crate::error::{OrFail as _, invalid_key_type, with_own_error_queue};
use crate::{
    Algorithm, Curve, Error, ExportedJwk, Family, Format, Hash, ImportedJwk, KeyType, LengthParams,
    PKey, Result, Secret, Usages, akp, ec, okp, rsa, symmetric,
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Attributes {
    pub algorithm: Algorithm,
    pub is_extractable: bool,
    pub usages: Usages,
}

pub(crate) enum Material {
    /// AES, ChaCha20-Poly1305, HKDF and PBKDF2.
    Bytes(Secret),
    /// With the length in bits if that is no multiple of 8.
    Hmac(Hash, Secret, Option<u32>),
    Rsa(Hash, PKey),
    Ec(Curve, PKey),
    /// 32 bytes, but a private Ed25519 key is its seed and then its public key.
    Okp(Kind, Secret),
    Akp(PKey),
}

/// One that was deserialized can have any usages, so an operation checks the type too.
pub struct Key {
    pub(crate) attributes: Attributes,
    pub(crate) kind: KeyType,
    pub(crate) material: Material,
    /// Stored, so that the garbage collector does not call BoringSSL, which `--trim` can remove.
    material_size: usize,
}

pub enum GenerateParams {
    None,
    Secret(LengthParams),
    Rsa {
        hash: Hash,
        modulus_length: u32,
        /// `None` if it has more than 32 bits.
        public_exponent: Option<u32>,
    },
    /// `None` for a name that is not known.
    Ec {
        curve: Option<Curve>,
    },
}

impl GenerateParams {
    pub fn check(&self) -> Result<()> {
        match *self {
            Self::None => Ok(()),
            Self::Secret(length) => length.bits().map(drop),
            Self::Rsa {
                modulus_length,
                public_exponent,
                ..
            } => rsa::check_generation(modulus_length, public_exponent),
            Self::Ec { curve } => ec::recognized(curve).map(drop),
        }
    }
}

#[derive(Clone, Copy)]
pub enum ImportParams {
    None,
    Hmac {
        hash: Hash,
        length: Option<u32>,
    },
    Rsa {
        hash: Hash,
    },
    /// `None` for a name that is not known.
    Ec {
        curve: Option<Curve>,
    },
}

impl ImportParams {
    pub fn check(self) -> Result<()> {
        match self {
            Self::None | Self::Rsa { .. } => Ok(()),
            Self::Hmac { length, .. } => {
                Data.unless(length != Some(0), "HmacImportParams.length cannot be 0")
            }
            Self::Ec { curve } => ec::recognized(curve).map(drop),
        }
    }
}

pub enum Generated {
    Secret(Key),
    Pair { private: Key, public: Key },
}

pub enum KeyData<'a> {
    Bytes(Format, Secret),
    Jwk(&'a ImportedJwk),
}

pub enum Exported {
    Bytes(Secret),
    Jwk(Box<ExportedJwk>),
}

/// What `key.algorithm` has besides the name.
pub enum Details {
    None,
    Aes {
        length: u32,
    },
    Hmac {
        hash: Hash,
        length: u32,
    },
    Rsa {
        hash: Hash,
        modulus_length: u32,
        public_exponent: Secret,
    },
    Ec {
        curve: Curve,
    },
}

impl Attributes {
    pub(crate) fn key(self, kind: KeyType, material: Material) -> Key {
        let material_size = match &material {
            Material::Bytes(it) | Material::Hmac(_, it, _) | Material::Okp(_, it) => it.len(),
            Material::Rsa(_, key) => key.rsa_numbers_len().unwrap_or(0),
            // x, y and d.
            Material::Ec(curve, _) => 3 * curve.byte_len(),
            Material::Akp(_) => akp::estimated_size(self.algorithm, kind),
        };
        Key {
            attributes: self,
            kind,
            material,
            material_size,
        }
    }

    pub(crate) fn pair(self, private: Material, public: Material) -> Generated {
        let half = |kind: KeyType, is_extractable, material| {
            let usages = self.usages & kind.usages();
            Self {
                is_extractable,
                usages,
                ..self
            }
            .key(kind, material)
        };
        Generated::Pair {
            private: half(KeyType::Private, self.is_extractable, private),
            public: half(KeyType::Public, true, public),
        }
    }

    fn pair_of(
        self,
        private: Option<PKey>,
        material: impl Fn(PKey) -> Material,
    ) -> Result<Generated> {
        let private = private.or_fail()?;
        let public = private.to_public().or_fail()?;
        Ok(self.pair(material(private), material(public)))
    }

    fn check_usages(self, allowed: Usages) -> Result<()> {
        if (self.algorithm.usages() & allowed).contains(self.usages) {
            return Ok(());
        }
        // As in Node.js.
        let article = if self.algorithm.family() == Family::Kdf {
            "a "
        } else {
            ""
        };
        let name = self.algorithm.name();
        Err(Syntax.with(format!("Unsupported key usage for {article}{name} key")))
    }

    /// Checks the format and the usages. Returns the type of the key.
    fn check_import(self, data: &KeyData<'_>) -> Result<KeyType> {
        use Family::{Akp, ChaCha, Ec, Kdf, Okp};
        use Format::{Jwk, Pkcs8, Raw, RawPublic, RawSecret, RawSeed, Spki};
        let (name, family) = (self.algorithm.name(), self.algorithm.family());
        let (format, has_private_member) = match (data, family) {
            (KeyData::Bytes(format, _), _) => (*format, false),
            (KeyData::Jwk(jwk), Akp(_)) => (Jwk, jwk.r#priv.is_some()),
            (KeyData::Jwk(jwk), _) => (Jwk, jwk.d.is_some()),
        };
        let unable = || {
            let format = format.name();
            NotSupported.with(format!("Unable to import {name} using {format} format"))
        };
        if !self.algorithm.has_key_pairs() {
            if family == Kdf && self.is_extractable {
                return Err(Syntax.with(format!("{name} keys are not extractable")));
            }
            self.check_usages(KeyType::Secret.usages())?;
            return match (format, family) {
                (Raw, ChaCha) | (Jwk, Kdf) => Err(unable()),
                (Raw | RawSecret | Jwk, _) => Ok(KeyType::Secret),
                (Spki | Pkcs8 | RawPublic | RawSeed, _) => Err(unable()),
            };
        }
        let kind = match (format, family) {
            (Jwk, _) if has_private_member => KeyType::Private,
            (Pkcs8, _) | (RawSeed, Akp(_)) => KeyType::Private,
            (Jwk | Spki, _) | (Raw, Ec | Okp(_)) | (RawPublic, Ec | Okp(_) | Akp(_)) => {
                KeyType::Public
            }
            _ => return Err(unable()),
        };
        self.check_usages(kind.usages())?;
        Ok(kind)
    }
}

impl Error {
    pub fn unrecognized_algorithm() -> Self {
        NotSupported.with("Unrecognized algorithm name")
    }
}

impl Key {
    pub fn attributes(&self) -> Attributes {
        self.attributes
    }

    pub fn kind(&self) -> KeyType {
        self.kind
    }

    pub fn estimated_size(&self) -> usize {
        size_of::<Self>() + self.material_size
    }

    pub fn hash(&self) -> Option<Hash> {
        match self.material {
            Material::Hmac(hash, ..) | Material::Rsa(hash, _) => Some(hash),
            _ => None,
        }
    }

    /// In bits, of an HMAC key that ends within a byte.
    pub fn partial_byte_length(&self) -> Option<u32> {
        match self.material {
            Material::Hmac(_, _, bits) => bits,
            _ => None,
        }
    }

    pub fn details(&self) -> Option<Details> {
        // An `unsigned long`, which wraps.
        let bits = |bytes: &[u8]| (bytes.len() * 8) as u32;
        Some(match &self.material {
            Material::Bytes(bytes) if self.attributes.algorithm.family() == Family::Aes => {
                Details::Aes {
                    length: bits(bytes),
                }
            }
            Material::Hmac(hash, bytes, length) => Details::Hmac {
                hash: *hash,
                length: length.unwrap_or_else(|| bits(bytes)),
            },
            Material::Rsa(hash, key) => Details::Rsa {
                hash: *hash,
                modulus_length: key.rsa_modulus()?.bits(),
                public_exponent: key.rsa_exponent()?.to_bytes()?,
            },
            Material::Ec(curve, _) => Details::Ec { curve: *curve },
            Material::Bytes(_) | Material::Okp(..) | Material::Akp(_) => Details::None,
        })
    }

    pub(crate) fn check_kind(&self, kind: KeyType) -> Result<()> {
        if self.kind != kind {
            return Err(InvalidAccess.with(format!("Key must be a {} key", kind.name())));
        }
        Ok(())
    }

    pub fn generate(attributes: Attributes, params: &GenerateParams) -> Result<Generated> {
        use GenerateParams as Params;
        attributes.check_usages(Usages::all())?;
        params.check()?;
        let kind = if attributes.algorithm.has_key_pairs() {
            KeyType::Private
        } else {
            KeyType::Secret
        };
        Syntax.unless(
            attributes.usages.intersects(kind.usages()),
            "Usages cannot be empty when creating a key.",
        )?;
        with_own_error_queue(|| match (attributes.algorithm.family(), params) {
            (_, &Params::Secret(length)) => Ok(Generated::Secret(
                attributes.key(kind, symmetric::generate(length)?),
            )),
            (
                Family::Rsa,
                &Params::Rsa {
                    hash,
                    modulus_length,
                    public_exponent,
                },
            ) => {
                let private = public_exponent.and_then(|it| PKey::generate_rsa(modulus_length, it));
                attributes.pair_of(private, |it| Material::Rsa(hash, it))
            }
            (Family::Ec, &Params::Ec { curve: Some(curve) }) => {
                attributes.pair_of(PKey::generate_ec(curve), |it| Material::Ec(curve, it))
            }
            (Family::Okp(kind), Params::None) => okp::generate(attributes, kind).or_fail(),
            (Family::Akp(kind), Params::None) => {
                attributes.pair_of(PKey::generate(kind), Material::Akp)
            }
            _ => Err(NotSupported.into()),
        })
    }

    pub fn import(attributes: Attributes, params: ImportParams, data: KeyData<'_>) -> Result<Self> {
        use ImportParams as Params;
        params.check()?;
        let kind = attributes.check_import(&data)?;
        if let KeyData::Jwk(jwk) = data {
            jwk.check(attributes)?;
        }
        let algorithm = attributes.algorithm;
        let material = with_own_error_queue(|| match (algorithm.family(), params, data) {
            (Family::Aes, Params::None, data) => symmetric::import_aes(algorithm, data),
            (Family::ChaCha, Params::None, data) => symmetric::import_chacha(data),
            (Family::Kdf, Params::None, KeyData::Bytes(_, bytes)) => Ok(Material::Bytes(bytes)),
            (Family::Hmac, Params::Hmac { hash, length }, data) => {
                symmetric::import_hmac(hash, length, data)
            }
            (Family::Rsa, Params::Rsa { hash }, data) => rsa::import(algorithm, hash, &data),
            (Family::Ec, Params::Ec { curve: Some(curve) }, data) => {
                ec::import(algorithm, curve, &data)
            }
            (Family::Okp(kind), Params::None, data) => okp::import(algorithm, kind, &data),
            (Family::Akp(kind), Params::None, data) => akp::import(algorithm, kind, &data),
            _ => Err(NotSupported.into()),
        })?;
        attributes.key(kind, material).with_usages()
    }

    fn with_usages(self) -> Result<Self> {
        if self.kind != KeyType::Public && self.attributes.usages.is_empty() {
            let kind = self.kind.name();
            return Err(Syntax.with(format!(
                "Usages cannot be empty when importing a {kind} key."
            )));
        }
        Ok(self)
    }

    pub fn check_export(&self, format: Format) -> Result<()> {
        use Family::{Akp, ChaCha, Ec, Okp};
        use Format::{Jwk, Pkcs8, Raw, RawPublic, RawSecret, RawSeed, Spki};
        let algorithm = self.attributes.algorithm;
        let name = algorithm.name();
        if !algorithm.is_exportable() {
            return Err(NotSupported.with(format!("{name} key export is not supported")));
        }
        InvalidAccess.unless(self.attributes.is_extractable, "key is not extractable")?;
        let is_secret = self.kind == KeyType::Secret;
        match (format, algorithm.family()) {
            (Jwk, _) => Ok(()),
            (RawSecret, _) if is_secret => Ok(()),
            (Raw, family) if is_secret && family != ChaCha => Ok(()),
            (Spki, _) if !is_secret => self.check_kind(KeyType::Public),
            (Pkcs8, _) if !is_secret => self.check_kind(KeyType::Private),
            (Raw, Ec | Okp(_)) | (RawPublic, Ec | Okp(_) | Akp(_)) => {
                self.check_kind(KeyType::Public)
            }
            (RawSeed, Akp(_)) => self.check_kind(KeyType::Private),
            _ => {
                let (kind, format) = (self.kind.name(), format.name());
                Err(NotSupported.with(format!(
                    "Unable to export {name} {kind} key using {format} format"
                )))
            }
        }
    }

    pub fn export(&self, format: Format) -> Result<Exported> {
        self.check_export(format)?;
        match &self.material {
            Material::Bytes(bytes) | Material::Hmac(_, bytes, _) => {
                symmetric::export(self, bytes, format)
            }
            Material::Rsa(hash, key) => rsa::export(self, *hash, key, format),
            Material::Ec(curve, key) => ec::export(self, *curve, key, format),
            Material::Okp(kind, bytes) => okp::export(self, *kind, bytes, format),
            Material::Akp(key) => akp::export(self, key, format),
        }
        .or_fail()
    }

    pub fn to_public(&self, usages: Usages) -> Result<Self> {
        let refusal = if self.kind == KeyType::Secret {
            NotSupported
        } else {
            InvalidAccess
        };
        refusal.unless(self.kind == KeyType::Private, "key must be a private key")?;
        let attributes = Attributes {
            is_extractable: true,
            usages,
            ..self.attributes
        };
        attributes.check_usages(KeyType::Public.usages())?;
        let material = match &self.material {
            // The numbers of a JWK have not been through the checks of the parser.
            &Material::Rsa(hash, ref key) => {
                let spki = key.to_der(Der::Spki).or_fail()?;
                return Self::import(
                    attributes,
                    ImportParams::Rsa { hash },
                    KeyData::Bytes(Format::Spki, spki),
                );
            }
            &Material::Ec(curve, ref key) => {
                let public = key
                    .ec_point()
                    .and_then(|it| PKey::from_ec_point(curve, &it));
                Material::Ec(curve, public.or_fail()?)
            }
            Material::Okp(kind, bytes) => {
                Material::Okp(*kind, okp::public_of(*kind, bytes).or_fail()?)
            }
            Material::Akp(key) => Material::Akp(key.to_public().or_fail()?),
            Material::Bytes(_) | Material::Hmac(..) => return Err(NotSupported.into()),
        };
        Ok(attributes.key(KeyType::Public, material))
    }

    // ── `KeyObject` of node:crypto, which does not ask whether a key is extractable ──

    pub fn secret(&self) -> Option<&[u8]> {
        match &self.material {
            Material::Bytes(bytes) | Material::Hmac(_, bytes, _) => Some(bytes),
            _ => None,
        }
    }

    pub fn to_pkey(&self) -> Option<PKey> {
        match &self.material {
            Material::Rsa(_, key) | Material::Ec(_, key) | Material::Akp(key) => Some(key.clone()),
            Material::Okp(kind, bytes) => okp::to_pkey(*kind, self.kind, bytes),
            Material::Bytes(_) | Material::Hmac(..) => None,
        }
    }

    pub fn from_secret(
        attributes: Attributes,
        params: ImportParams,
        secret: &[u8],
    ) -> Result<Self> {
        // Node.js has no AES-CFB-8.
        if attributes.algorithm.has_key_pairs() || attributes.algorithm == Algorithm::AesCfb8 {
            return Err(Error::unrecognized_algorithm());
        }
        Self::import(
            attributes,
            params,
            KeyData::Bytes(Format::RawSecret, Secret::try_copy(secret).or_fail()?),
        )
    }

    pub fn from_pkey(
        attributes: Attributes,
        params: ImportParams,
        kind: KeyType,
        key: PKey,
    ) -> Result<Self> {
        if !attributes.algorithm.has_key_pairs() {
            return Err(Error::unrecognized_algorithm());
        }
        if let Family::Akp(expected) = attributes.algorithm.family() {
            attributes.check_usages(kind.usages())?;
            if !key.is(expected) {
                return Err(invalid_key_type());
            }
            return attributes.key(kind, Material::Akp(key)).with_usages();
        }
        let (der, format) = match kind {
            KeyType::Public => (Der::Spki, Format::Spki),
            KeyType::Private => (Der::Pkcs8, Format::Pkcs8),
            KeyType::Secret => return Err(Operation.into()),
        };
        Self::import(
            attributes,
            params,
            KeyData::Bytes(format, key.to_der(der).or_fail()?),
        )
    }
}
