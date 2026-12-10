//! The classes of WebCrypto and `node:crypto` that hold a key, taken apart and put together.

use bun_core::RacyBytes;
use bun_core::ffi::FfiSlice;

use crate::bindgen::{JsCellClass, JsHeap, JsLocal, Maybe};
use crate::{JSString, JSValue, JsResult};

bun_opaque::opaque_handle! {
    pub struct JSCryptoKey;
    pub struct JSKeyObject;
    pub struct JSX509Certificate;
    pub struct RawKeyParts;
}

bun_opaque::owned_handle! {
    /// They are overwritten when it is dropped.
    pub KeyParts(RawKeyParts) => Bun__KeyParts__delete;
}

/// `WebCore::CryptoKeyType`.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum KeyType {
    Public,
    Private,
    Secret,
}

/// `WebCore::CryptoKeyClass`.
#[repr(i32)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum KeyClass {
    Aes,
    Akp,
    Ec,
    Hmac,
    Okp,
    Rsa,
    Raw,
}

/// `WebCore::CryptoAlgorithmIdentifier`.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Algorithm {
    None,
    RsaesPkcs1V15,
    RsassaPkcs1V15,
    RsaPss,
    RsaOaep,
    Ecdsa,
    Ecdh,
    AesCtr,
    AesCbc,
    AesGcm,
    AesCfb,
    AesKw,
    Hmac,
    Sha1,
    Sha224,
    Sha256,
    Sha384,
    Sha512,
    Sha3_256,
    Sha3_384,
    Sha3_512,
    Hkdf,
    Pbkdf2,
    Ed25519,
    X25519,
    ChaCha20Poly1305,
    MlDsa44,
    MlDsa65,
    MlDsa87,
    MlKem768,
    MlKem1024,
}

#[repr(C)]
pub struct CryptoKeyProperties {
    /// `WebCore::CryptoKeyUsageBitmap`.
    pub usages: i32,
    pub class: KeyClass,
    pub algorithm: Algorithm,
    /// `None` unless the class is HMAC or RSA.
    pub hash: Algorithm,
    pub is_private: bool,
    pub is_extractable: bool,
    /// Zero unless it is an HMAC key whose length is no multiple of 8.
    pub length_bits: u32,
}

unsafe extern "C" {
    fn Bun__KeyParts__delete(parts: *mut RawKeyParts);
    safe fn Bun__KeyParts__count(parts: &RawKeyParts) -> usize;
    safe fn Bun__KeyParts__at(parts: &RawKeyParts, index: usize) -> FfiSlice<'_>;
    safe fn WebCore__JSCryptoKey__isInstance(value: JSValue) -> bool;
    safe fn WebCore__JSCryptoKey__isExtractable(key: JsLocal<'_, JSCryptoKey>) -> bool;
    safe fn WebCore__JSCryptoKey__export(
        key: JsLocal<'_, JSCryptoKey>,
        properties: &mut CryptoKeyProperties,
    ) -> Option<KeyParts>;
    safe fn WebCore__JSCryptoKey__tryImport<'a>(
        heap: &JsHeap<'a>,
        properties: &CryptoKeyProperties,
        curve: Maybe<'a, JSString>,
        parts: &FfiSlice<'_, RacyBytes<'_>>,
    ) -> Maybe<'a, JSCryptoKey>;
    safe fn Bun__JSKeyObject__isInstance(value: JSValue) -> bool;
    safe fn Bun__JSKeyObject__type(key: JsLocal<'_, JSKeyObject>) -> KeyType;
    safe fn Bun__JSKeyObject__export(key: JsLocal<'_, JSKeyObject>) -> Option<KeyParts>;
    safe fn Bun__JSKeyObject__tryImport<'a>(
        heap: &JsHeap<'a>,
        kind: KeyType,
        key: &RacyBytes<'_>,
    ) -> Maybe<'a, JSKeyObject>;
    safe fn Bun__JSX509Certificate__isInstance(value: JSValue) -> bool;
    safe fn Bun__JSX509Certificate__export(
        certificate: JsLocal<'_, JSX509Certificate>,
    ) -> Option<KeyParts>;
    safe fn Bun__JSX509Certificate__tryImport<'a>(
        heap: &JsHeap<'a>,
        der: &RacyBytes<'_>,
    ) -> Maybe<'a, JSX509Certificate>;
}

// SAFETY: C++ asks the class of the cell.
unsafe impl JsCellClass for JSCryptoKey {
    fn is_instance(value: JSValue) -> bool {
        WebCore__JSCryptoKey__isInstance(value)
    }
}

// SAFETY: as above.
unsafe impl JsCellClass for JSKeyObject {
    fn is_instance(value: JSValue) -> bool {
        Bun__JSKeyObject__isInstance(value)
    }
}

// SAFETY: as above.
unsafe impl JsCellClass for JSX509Certificate {
    fn is_instance(value: JSValue) -> bool {
        Bun__JSX509Certificate__isInstance(value)
    }
}

impl KeyParts {
    pub fn count(&self) -> usize {
        Bun__KeyParts__count(self)
    }

    /// Aborts if there is no such part.
    pub fn at(&self, index: usize) -> &[u8] {
        Bun__KeyParts__at(self, index).as_slice()
    }
}

impl JsLocal<'_, JSCryptoKey> {
    pub fn is_extractable(self) -> bool {
        WebCore__JSCryptoKey__isExtractable(self)
    }

    /// An EC key has two parts, the name of its curve first. An RSA key has its numbers. Any other has one.
    pub fn export(self) -> Option<(CryptoKeyProperties, KeyParts)> {
        let mut properties = CryptoKeyProperties {
            usages: 0,
            class: KeyClass::Raw,
            algorithm: Algorithm::None,
            hash: Algorithm::None,
            is_private: false,
            is_extractable: false,
            length_bits: 0,
        };
        let parts = WebCore__JSCryptoKey__export(self, &mut properties)?;
        Some((properties, parts))
    }
}

impl JsLocal<'_, JSKeyObject> {
    pub fn key_type(self) -> KeyType {
        Bun__JSKeyObject__type(self)
    }

    /// One part: the secret, or PEM.
    pub fn export(self) -> Option<KeyParts> {
        Bun__JSKeyObject__export(self)
    }
}

impl JsLocal<'_, JSX509Certificate> {
    /// One part: DER.
    pub fn export(self) -> Option<KeyParts> {
        Bun__JSX509Certificate__export(self)
    }
}

/// `None` unless all of it makes a key.
impl<'a> JsHeap<'a> {
    pub fn try_import_crypto_key(
        &self,
        properties: &CryptoKeyProperties,
        curve: Option<JsLocal<'a, JSString>>,
        parts: &[RacyBytes<'_>],
    ) -> JsResult<Option<JsLocal<'a, JSCryptoKey>>> {
        self.unless_thrown(|| {
            WebCore__JSCryptoKey__tryImport(self, properties, curve.into(), &parts.into()).get()
        })
    }

    pub fn try_import_key_object(
        &self,
        kind: KeyType,
        key: RacyBytes<'_>,
    ) -> JsResult<Option<JsLocal<'a, JSKeyObject>>> {
        self.unless_thrown(|| Bun__JSKeyObject__tryImport(self, kind, &key).get())
    }

    pub fn try_import_certificate(
        &self,
        der: RacyBytes<'_>,
    ) -> JsResult<Option<JsLocal<'a, JSX509Certificate>>> {
        self.unless_thrown(|| Bun__JSX509Certificate__tryImport(self, &der).get())
    }
}
