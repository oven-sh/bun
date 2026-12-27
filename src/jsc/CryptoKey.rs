//! The classes of `node:crypto` that hold a key, taken apart and put together, and what they ask of a `CryptoKey`.

use bun_core::RacyBytes;
use bun_core::ffi::FfiSlice;
pub use bun_webcrypto::KeyType;
use bun_webcrypto::PKey;

use crate::bindgen::{JsCellClass, JsHeap, JsLocal, JsScope, JsWrapper, Maybe};
use crate::webcore::CryptoKey;
use crate::{JSGlobalObject, JSObject, JSValue, JsResult};

bun_opaque::opaque_handle! {
    pub struct JSKeyObject;
    pub struct JSX509Certificate;
    pub struct RawExportedKey;
}

bun_opaque::owned_handle! {
    /// It is overwritten when it is dropped.
    pub ExportedKey(RawExportedKey) => Bun__ExportedKey__delete;
}

unsafe extern "C" {
    fn Bun__ExportedKey__delete(key: *mut RawExportedKey);
    safe fn Bun__ExportedKey__bytes(key: &RawExportedKey) -> FfiSlice<'_>;
    safe fn Bun__createCryptoError<'a>(global: &JSGlobalObject, code: u32) -> Maybe<'a>;
    safe fn Bun__tryParseSecretJSON<'a>(heap: &JsHeap<'a>, utf8: &FfiSlice<'_>) -> Maybe<'a>;
    safe fn Bun__clearPrototypeOfParsedJSON<'a>(heap: &JsHeap<'a>, object: JsLocal<'a, JSObject>);
    safe fn Bun__JSKeyObject__asymmetricKey(key: JsLocal<'_, JSKeyObject>) -> Option<PKey>;
    safe fn Bun__JSKeyObject__isInstance(value: JSValue) -> bool;
    safe fn Bun__JSKeyObject__type(key: JsLocal<'_, JSKeyObject>) -> KeyType;
    safe fn Bun__JSKeyObject__export(key: JsLocal<'_, JSKeyObject>) -> Option<ExportedKey>;
    safe fn Bun__JSKeyObject__tryImport<'a>(
        heap: &JsHeap<'a>,
        kind: KeyType,
        key: &RacyBytes<'_>,
    ) -> Maybe<'a, JSKeyObject>;
    safe fn Bun__JSX509Certificate__isInstance(value: JSValue) -> bool;
    safe fn Bun__JSX509Certificate__export(
        certificate: JsLocal<'_, JSX509Certificate>,
    ) -> Option<ExportedKey>;
    safe fn Bun__JSX509Certificate__tryImport<'a>(
        heap: &JsHeap<'a>,
        der: &RacyBytes<'_>,
    ) -> Maybe<'a, JSX509Certificate>;
}

// SAFETY: C++ asks the class of the cell.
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

impl ExportedKey {
    pub fn bytes(&self) -> &[u8] {
        Bun__ExportedKey__bytes(self).as_slice()
    }
}

/// Empty unless it is a secret key.
#[unsafe(no_mangle)]
extern "C" fn Bun__CryptoKey__secret(key: JsWrapper<'_, CryptoKey>) -> FfiSlice<'_> {
    // SAFETY: a `CryptoKey` never changes, and the caller keeps it alive while it reads the bytes.
    let key = unsafe { key.payload_ref() };
    FfiSlice::new(key.key().secret().unwrap_or_default())
}

#[unsafe(no_mangle)]
extern "C" fn Bun__CryptoKey__toPKey(key: JsWrapper<'_, CryptoKey>) -> Option<PKey> {
    key.payload_guard().key().to_pkey()
}

impl<'a> JsScope<'a> {
    /// What `node:crypto` throws for an error of BoringSSL.
    pub(crate) fn create_crypto_error(&mut self, code: u32) -> JsResult<JsLocal<'a>> {
        let global = self.global();
        crate::call_null_is_throw(global, || Bun__createCryptoError(global, code).get())
    }
}

impl<'a> JsHeap<'a> {
    /// It makes no `SyntaxError`, which would quote the text.
    pub(crate) fn try_parse_secret_json(&self, utf8: &[u8]) -> JsResult<Option<JsLocal<'a>>> {
        self.unless_thrown(|| Bun__tryParseSecretJSON(self, &utf8.into()).get())
    }

    /// Of a part of what that has returned.
    pub(crate) fn clear_prototype_of_parsed_json(&self, object: JsLocal<'a, JSObject>) {
        Bun__clearPrototypeOfParsedJSON(self, object);
    }
}

impl JsLocal<'_, JSKeyObject> {
    pub fn key_type(self) -> KeyType {
        Bun__JSKeyObject__type(self)
    }

    pub(crate) fn asymmetric_key(self) -> Option<PKey> {
        Bun__JSKeyObject__asymmetricKey(self)
    }

    /// The secret, or PEM.
    pub fn export(self) -> Option<ExportedKey> {
        Bun__JSKeyObject__export(self)
    }
}

impl JsLocal<'_, JSX509Certificate> {
    /// DER.
    pub fn export(self) -> Option<ExportedKey> {
        Bun__JSX509Certificate__export(self)
    }
}

/// `None` unless all of it makes a key.
impl<'a> JsHeap<'a> {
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
