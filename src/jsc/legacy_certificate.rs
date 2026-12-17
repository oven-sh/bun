//! What `tlsSocket.getPeerCertificate()` and `x509.toLegacyObject()` return, and the parts that `X509Certificate` shares.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    EC_curve_nid2nist, EVP_MD, EVP_sha1, EVP_sha256, EVP_sha512, MarkPopErrorOnReturn,
    ValidityBound, X509, X509_NAME,
};
use bun_collections::StringArrayHashMap;
use bun_collections::smallvec::SmallVec;
use bun_core::EncodedSlice;
use bun_core::fmt::hex_byte_upper;
use bun_core::vec::try_concat;
use bun_crypto::x509::{self, Charset};
use bun_crypto::{SubjectAltNameError, ec};

use crate::bindgen::{BufferSource, JsHeap, JsLocal, JsScope, Result};
use crate::generated_bindgen::legacy_certificate::LegacyCertificate;
use crate::{JSGlobalObject, JSObject, JSString, JSValue, JsResult};

/// A DNS name that matches no host, so `tls.checkServerIdentity()` does not fall back to the common name.
const MALFORMED_SUBJECT_ALT_NAME: &[u8] = b"DNS:";

type Entries<T> = StringArrayHashMap<SmallVec<[T; 1]>>;

fn create_record<'a, T>(
    heap: &JsHeap<'a>,
    entries: &Entries<T>,
    create: impl Fn(&[T]) -> Result<'a, JsLocal<'a>>,
) -> Result<'a, JsLocal<'a, JSObject>> {
    let record = heap.create_object_without_prototype();
    for (key, values) in entries.iter() {
        (record.upcast()).put(heap, EncodedSlice::latin1(key), create(values)?)?;
    }
    Ok(record.as_seen().upcast())
}

fn create_text<'a>(heap: &JsHeap<'a>, text: &[u8], charset: Charset) -> Result<'a, JsLocal<'a>> {
    match charset {
        // Fails with `AllocError`, so the JS error is created after the caller frees its buffers.
        Charset::Latin1 => Ok(heap
            .try_create_string(EncodedSlice::latin1(text))?
            .as_value()),
        Charset::Utf8 => Ok(heap.create_utf8_string(text)?.as_value()),
    }
}

fn create_x509_name<'a>(heap: &JsHeap<'a>, name: &X509_NAME) -> Result<'a, JsLocal<'a, JSObject>> {
    let mut attributes = Entries::default();
    for entry in name.entries() {
        if let (Some(key), Some(value)) = (x509::attribute_type(entry), entry.value_to_utf8()) {
            attributes.entry_ref(&key).or_default().push(value);
        }
    }
    create_record(heap, &attributes, |values| match values {
        [text] => create_text(heap, text, Charset::Utf8),
        _ => (heap.create_array(values, |heap, it| create_text(heap, it, Charset::Utf8)))
            .map(JsLocal::as_value),
    })
}

fn create_info_access<'a>(heap: &JsHeap<'a>, cert: &X509) -> Result<'a, JsLocal<'a>> {
    let mut methods = Entries::default();
    let ok = x509::for_each_info_access(cert, |method, location| {
        let key = try_concat(&[method, b" - ", location.prefix.as_bytes()])?;
        let locations = methods.entry_ref(&key).or_default();
        locations.try_reserve(1).map_err(|_| AllocError)?;
        locations.push((try_concat(&[&location.text])?, location.charset));
        Ok(())
    })?;
    if !ok {
        return Ok(JsLocal::UNDEFINED);
    }
    let record = create_record(heap, &methods, |locations| {
        let array = heap.create_array(locations, |heap, it| create_text(heap, &it.0, it.1));
        array.map(JsLocal::as_value)
    });
    record.map(JsLocal::as_value)
}

fn create_ascii<'a>(heap: &JsHeap<'a>, text: Option<&[u8]>) -> Result<'a, JsLocal<'a, JSString>> {
    heap.try_create_latin1_string(text.ok_or(AllocError)?)
}

/// The members that `X509Certificate` caches.
pub struct SharedMembers<'a> {
    /// `None` if it is malformed.
    pub subject_alt_name: Option<JsLocal<'a>>,
    pub valid_from: JsLocal<'a, JSString>,
    pub valid_to: JsLocal<'a, JSString>,
    pub fingerprint: JsLocal<'a, JSString>,
    pub fingerprint256: JsLocal<'a, JSString>,
    pub fingerprint512: JsLocal<'a, JSString>,
    pub serial_number: JsLocal<'a, JSString>,
}

impl<'a> SharedMembers<'a> {
    fn new(heap: &JsHeap<'a>, cert: &X509) -> Result<'a, Self> {
        let _pop = MarkPopErrorOnReturn::new();
        let time = |bound| create_ascii(heap, cert.print_time(bound).as_deref());
        Ok(Self {
            subject_alt_name: heap.create_x509_subject_alt_name(cert)?,
            valid_from: time(ValidityBound::NotBefore)?,
            valid_to: time(ValidityBound::NotAfter)?,
            fingerprint: heap.create_x509_fingerprint(cert, EVP_sha1())?,
            fingerprint256: heap.create_x509_fingerprint(cert, EVP_sha256())?,
            fingerprint512: heap.create_x509_fingerprint(cert, EVP_sha512())?,
            serial_number: create_ascii(heap, x509::serial_number_hex(cert).as_deref())?,
        })
    }
}

impl<'a> JsHeap<'a> {
    pub fn create_extended_key_usage(&self, cert: &X509) -> Result<'a, JsLocal<'a>> {
        let _pop = MarkPopErrorOnReturn::new();
        let Some(usages) = cert.extended_key_usage() else {
            return Ok(JsLocal::UNDEFINED);
        };
        let array = self.create_array(usages.iter().filter_map(x509::oid_to_text), |heap, it| {
            create_text(heap, &it, Charset::Latin1)
        });
        array.map(JsLocal::as_value)
    }

    pub fn create_x509_fingerprint(
        &self,
        cert: &X509,
        md: &EVP_MD,
    ) -> Result<'a, JsLocal<'a, JSString>> {
        let digest = cert.fingerprint(md).ok_or(AllocError)?;
        self.try_create_latin1_string_with(3 * digest.len() - 1, |mut to| {
            to.append(&hex_byte_upper(digest[0]));
            for &byte in &digest[1..] {
                let [high, low] = hex_byte_upper(byte);
                to.append(&[b':', high, low]);
            }
        })
    }

    pub fn create_x509_raw(&self, cert: &X509) -> Result<'a, JsLocal<'a, BufferSource>> {
        self.create_buffer(&cert.to_der().ok_or(AllocError)?)
    }

    /// `None` if it is malformed, `undefined` if it is absent.
    pub fn create_x509_subject_alt_name(&self, cert: &X509) -> Result<'a, Option<JsLocal<'a>>> {
        Ok(match x509::print_subject_alt_name(cert) {
            Ok(None) => Some(JsLocal::UNDEFINED),
            Ok(Some(names)) => Some(self.create_utf8_string(&names)?.as_value()),
            Err(SubjectAltNameError) => None,
        })
    }

    pub fn create_legacy_certificate(
        &self,
        cert: &X509,
        shared: &SharedMembers<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let _pop = MarkPopErrorOnReturn::new();
        let ascii = |text: Option<&[u8]>| create_ascii(self, text);
        let mut object = LegacyCertificate {
            subject: create_x509_name(self, cert.subject())?,
            issuer: create_x509_name(self, cert.issuer())?,
            subjectaltname: match shared.subject_alt_name {
                Some(names) => names,
                None => ascii(Some(MALFORMED_SUBJECT_ALT_NAME))?.as_value(),
            },
            info_access: create_info_access(self, cert)?,
            modulus: None,
            exponent: None,
            bits: None,
            pubkey: None,
            asn1_curve: None,
            nist_curve: None,
            valid_from: shared.valid_from,
            valid_to: shared.valid_to,
            fingerprint: shared.fingerprint,
            fingerprint256: shared.fingerprint256,
            fingerprint512: shared.fingerprint512,
            ext_key_usage: self.create_extended_key_usage(cert)?,
            serial_number: shared.serial_number,
            raw: self.create_x509_raw(cert)?,
            ca: x509::is_ca(cert),
        };
        let Some(key) = cert.public_key() else {
            return object.into_js(self);
        };
        if let Some(rsa) = key.rsa() {
            let exponent = x509::to_minimal_hex(rsa.e()).map(|it| [b"0x", &*it].concat());
            object.modulus = Some(ascii(x509::to_minimal_hex(rsa.n()).as_deref())?);
            object.exponent = Some(ascii(exponent.as_deref())?);
            object.bits = Some(rsa.bits());
            object.pubkey = Some(self.create_buffer(&key.to_spki_der().ok_or(AllocError)?)?);
        } else if let Some(ec) = key.ec_key() {
            let group = ec.group();
            let point = (ec.public_key()).and_then(|it| group.encode_point(it, ec.point_form()));
            let nist_name = EC_curve_nid2nist(group.curve_nid()).map(|it| it.to_cstr().to_bytes());
            let optional_string =
                |text: Option<&[u8]>| text.map(|it| self.create_latin1_string(it));
            object.bits = Some(group.order().num_bits());
            object.pubkey = point.map(|it| self.create_buffer(&it)).transpose()?;
            object.asn1_curve = optional_string(ec::short_name(group));
            object.nist_curve = optional_string(nist_name);
        }
        object.into_js(self)
    }
}

pub fn to_js(cert: &X509, global: &JSGlobalObject) -> JsResult<JSValue> {
    JsScope::of(global, |cx| {
        let object = SharedMembers::new(&cx.heap, cert)
            .and_then(|shared| cx.heap.create_legacy_certificate(cert, &shared));
        (object.map(JsLocal::to_js)).map_err(|error| error.into_js_error(cx.global()))
    })
}
