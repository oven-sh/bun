use bun_boringssl::pkey::{Der, Kind};
use bun_core::WTFString;

use crate::ErrorKind::{InvalidAccess, NotSupported, Operation, Syntax};
use crate::error::{OrFail as _, invalid_key_type, with_own_error_queue};
use crate::{
    Algorithm, Curve, Error, ExportedJwk, Family, Format, Hash, ImportedJwk, KeyType, PKey, Result,
    Secret, Usages, akp, ec, okp, rsa, symmetric,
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
    Hmac(Hash, Secret),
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
    Aes {
        length: u16,
    },
    Hmac {
        hash: Hash,
        length: Option<u32>,
    },
    Rsa {
        hash: Hash,
        modulus_length: u32,
        public_exponent: Vec<u8>,
    },
    Ec {
        named_curve: WTFString,
    },
}

pub enum ImportParams {
    None,
    Hmac { hash: Hash, length: Option<u32> },
    Rsa { hash: Hash },
    Ec { named_curve: WTFString },
}

pub enum Generated {
    Secret(Key),
    Pair { private: Key, public: Key },
}

#[derive(Clone, Copy)]
pub enum KeyData<'a> {
    Bytes(Format, &'a [u8]),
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

impl KeyData<'_> {
    /// Of an RSA, EC or OKP key.
    pub(crate) fn key_type(self) -> Option<KeyType> {
        match self {
            Self::Jwk(jwk) => Some(jwk.key_type()),
            Self::Bytes(Format::Raw | Format::Spki, _) => Some(KeyType::Public),
            Self::Bytes(Format::Pkcs8, _) => Some(KeyType::Private),
            Self::Bytes(..) => None,
        }
    }
}

impl Attributes {
    pub(crate) fn key(self, kind: KeyType, material: Material) -> Key {
        let material_size = match &material {
            Material::Bytes(it) | Material::Hmac(_, it) | Material::Okp(_, it) => it.len(),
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

    fn check_usages_to_generate(self) -> Result<()> {
        let name = self.algorithm.name();
        Err(match self.algorithm.family() {
            _ if self.algorithm.usages().contains(self.usages) => return Ok(()),
            Family::Aes => unsupported_usage("an ", "AES"),
            Family::Rsa => unsupported_usage("a ", "RSA"),
            Family::ChaCha | Family::Kdf => unsupported_usage("a ", name),
            Family::Hmac | Family::Akp(_) => unsupported_usage("an ", name),
            Family::Ec | Family::Okp(_) => Syntax.into(),
        })
    }

    pub(crate) fn check_usages_to_import(self, kind: KeyType) -> Result<()> {
        let name = self.algorithm.name();
        Err(match self.algorithm.family() {
            _ if (self.algorithm.usages() & kind.usages()).contains(self.usages) => return Ok(()),
            Family::Aes => unsupported_usage("an ", "AES"),
            Family::Hmac => unsupported_usage("", name),
            Family::ChaCha | Family::Kdf | Family::Akp(_) => unsupported_usage("a ", name),
            Family::Rsa | Family::Ec | Family::Okp(_) => unsupported_usage("an ", name),
        })
    }
}

/// The articles are those of Node.js.
fn unsupported_usage(article: &str, name: &str) -> Error {
    Syntax.with(format!("Unsupported key usage for {article}{name} key"))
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
            Material::Hmac(hash, _) | Material::Rsa(hash, _) => Some(hash),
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
            Material::Hmac(hash, bytes) => Details::Hmac {
                hash: *hash,
                length: bits(bytes),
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
        let message = match (&self.material, kind) {
            (Material::Akp(_), KeyType::Public) => "Key must be a public key",
            (Material::Akp(_), _) => "Key must be a private key",
            _ => "",
        };
        InvalidAccess.unless(self.kind == kind, message)
    }

    pub fn generate(attributes: Attributes, params: &GenerateParams) -> Result<Generated> {
        use GenerateParams as Params;
        let generated = with_own_error_queue(|| {
            attributes.check_usages_to_generate()?;
            let secret =
                |material| Ok(Generated::Secret(attributes.key(KeyType::Secret, material)));
            match (attributes.algorithm.family(), params) {
                (Family::Aes, &Params::Aes { length }) => secret(symmetric::generate_aes(length)?),
                (Family::ChaCha, Params::None) => secret(symmetric::generate_chacha()?),
                (Family::Hmac, &Params::Hmac { hash, length }) => {
                    secret(symmetric::generate_hmac(hash, length)?)
                }
                (
                    Family::Rsa,
                    Params::Rsa {
                        hash,
                        modulus_length,
                        public_exponent,
                    },
                ) => {
                    let private = rsa::generate(*modulus_length, public_exponent);
                    attributes.pair_of(private, |it| Material::Rsa(*hash, it))
                }
                (Family::Ec, Params::Ec { named_curve }) => {
                    let curve = ec::curve_named(named_curve).ok_or(NotSupported)?;
                    attributes.pair_of(PKey::generate_ec(curve), |it| Material::Ec(curve, it))
                }
                (Family::Okp(kind), Params::None) => okp::generate(attributes, kind).or_fail(),
                (Family::Akp(kind), Params::None) => {
                    attributes.pair_of(PKey::generate(kind), Material::Akp)
                }
                _ => Err(NotSupported.into()),
            }
        })?;
        let (Generated::Secret(key) | Generated::Pair { private: key, .. }) = &generated;
        Syntax.unless(
            !key.attributes.usages.is_empty(),
            "Usages cannot be empty when creating a key.",
        )?;
        Ok(generated)
    }

    /// A format that a program has named goes through [`Algorithm::import_format`] first.
    pub fn import(
        attributes: Attributes,
        params: &ImportParams,
        data: KeyData<'_>,
    ) -> Result<Self> {
        use ImportParams as Params;
        with_own_error_queue(|| match (attributes.algorithm.family(), params) {
            (Family::Aes, Params::None) => symmetric::import_aes(attributes, data),
            (Family::ChaCha, Params::None) => symmetric::import_chacha(attributes, data),
            (Family::Kdf, Params::None) => symmetric::import_kdf(attributes, data),
            (Family::Hmac, &Params::Hmac { hash, length }) => {
                symmetric::import_hmac(attributes, hash, length, data)
            }
            (Family::Rsa, &Params::Rsa { hash }) => rsa::import(attributes, hash, data),
            (Family::Ec, Params::Ec { named_curve }) => ec::import(attributes, named_curve, data),
            (Family::Okp(kind), Params::None) => okp::import(attributes, kind, data),
            (Family::Akp(kind), Params::None) => akp::import(attributes, kind, data),
            _ => Err(NotSupported.into()),
        })?
        .with_usages()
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

    pub fn export(&self, format: Format) -> Result<Exported> {
        NotSupported.unless(
            self.attributes.algorithm.is_exportable(),
            "The operation is not supported.",
        )?;
        InvalidAccess.unless(self.attributes.is_extractable, "key is not extractable")?;
        let format = match (&self.material, format) {
            (Material::Akp(_), _) => format,
            (Material::Ec(..) | Material::Okp(..), Format::RawPublic)
                if self.kind == KeyType::Public =>
            {
                Format::Raw
            }
            (_, Format::RawPublic | Format::RawSeed) => return Err(self.unable_to_export(format)),
            _ => format,
        };
        match &self.material {
            Material::Bytes(bytes) | Material::Hmac(_, bytes) => {
                symmetric::export(self, bytes, format)
            }
            Material::Rsa(hash, key) => rsa::export(self, *hash, key, format),
            Material::Ec(curve, key) => ec::export(self, *curve, key, format),
            Material::Okp(kind, bytes) => okp::export(self, *kind, bytes, format),
            Material::Akp(key) => akp::export(self, key, format),
        }
    }

    /// In a format that only a key of that `kind` has.
    pub(crate) fn export_if(
        &self,
        kind: KeyType,
        bytes: impl FnOnce() -> Option<Secret>,
    ) -> Result<Exported> {
        self.check_kind(kind)?;
        bytes().map(Exported::Bytes).or_fail()
    }

    pub(crate) fn unable_to_export(&self, format: Format) -> Error {
        let (name, kind, format) = (
            self.attributes.algorithm.name(),
            self.kind.name(),
            format.name(),
        );
        NotSupported.with(format!(
            "Unable to export {name} {kind} key using {format} format"
        ))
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
        attributes.check_usages_to_import(KeyType::Public)?;
        let material = match &self.material {
            // The numbers of a JWK have not been through the checks of the parser.
            &Material::Rsa(hash, ref key) => {
                let spki = key.to_der(Der::Spki).or_fail()?;
                return Self::import(
                    attributes,
                    &ImportParams::Rsa { hash },
                    KeyData::Bytes(Format::Spki, &spki),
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
            Material::Bytes(bytes) | Material::Hmac(_, bytes) => Some(bytes),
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
        params: &ImportParams,
        secret: &[u8],
    ) -> Result<Self> {
        // Node.js has no AES-CFB-8.
        if attributes.algorithm.has_key_pairs() || attributes.algorithm == Algorithm::AesCfb8 {
            return Err(Error::unrecognized_algorithm());
        }
        Self::import(
            attributes,
            params,
            KeyData::Bytes(Format::RawSecret, secret),
        )
    }

    pub fn from_pkey(
        attributes: Attributes,
        params: &ImportParams,
        kind: KeyType,
        key: PKey,
    ) -> Result<Self> {
        if !attributes.algorithm.has_key_pairs() {
            return Err(Error::unrecognized_algorithm());
        }
        if let Family::Akp(expected) = attributes.algorithm.family() {
            attributes.check_usages_to_import(kind)?;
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
            KeyData::Bytes(format, &key.to_der(der).or_fail()?),
        )
    }
}
