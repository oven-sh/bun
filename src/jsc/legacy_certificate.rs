//! What `tlsSocket.getPeerCertificate()` and `x509.toLegacyObject()` return, and the parts that `X509Certificate` shares.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    EC_curve_nid2nist, EVP_MD, EVP_sha1, EVP_sha256, EVP_sha512, MarkPopErrorOnReturn,
    ValidityBound, X509, X509_NAME,
};
use bun_core::fmt::hex_byte_upper;
use bun_core::vec::try_concat;
use bun_core::{EncodedSlice, StringView};
use bun_crypto::x509::{self, Charset};
use bun_crypto::{SubjectAltNameError, ec};

use crate::bindgen::{JsHeap, JsLocal, JsScope, Result};
use crate::generated_bindgen::legacy_certificate::LegacyCertificate;
use crate::js_object::Identifier;
use crate::{JSGlobalObject, JSObject, JSString, JSValue, JsResult};

/// A DNS name that matches no host, so `tls.checkServerIdentity()` does not fall back to the common name.
const MALFORMED_SUBJECT_ALT_NAME: &[u8] = b"DNS:";

/// A key that comes again gets an array.
fn put_one_or_array<'a>(
    cx: &mut JsScope<'a>,
    record: JsLocal<'a, JSObject>,
    key: &[u8],
    value: JsLocal<'a>,
) -> Result<'a, ()> {
    let key = StringView::from_encoded(EncodedSlice::latin1(key));
    (record.to_js()).put_bun_string_one_or_array(cx.global(), &key, value.to_js())?;
    Ok(())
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

fn create_x509_name<'a>(
    cx: &mut JsScope<'a>,
    name: &X509_NAME,
) -> Result<'a, JsLocal<'a, JSObject>> {
    let record = cx.heap.create_object_without_prototype().as_seen().upcast();
    for entry in name.entries() {
        if let (Some(key), Some(value)) = (x509::attribute_type(entry), entry.value_to_utf8()) {
            let value = create_text(&cx.heap, &value, Charset::Utf8)?;
            put_one_or_array(cx, record, &key, value)?;
        }
    }
    Ok(record)
}

fn create_info_access<'a>(cx: &mut JsScope<'a>, cert: &X509) -> Result<'a, JsLocal<'a>> {
    let record: JsLocal<'a, JSObject> =
        cx.heap.create_object_without_prototype().as_seen().upcast();
    let ok = x509::for_each_info_access(cert, |method, location| {
        let heap = &cx.heap;
        let key = try_concat(&[method, b" - ", location.prefix.as_bytes()])?;
        let name = Identifier::new(heap, EncodedSlice::latin1(&key));
        let mut value = create_text(heap, &location.text, location.charset)?;
        if record.get_direct_by_identifier(heap, &name).is_empty() {
            value = heap.create_array([value], |_, it| Ok(it))?.as_value();
        }
        put_one_or_array(cx, record, &key, value)
    })?;
    Ok(if ok {
        record.as_value()
    } else {
        JsLocal::UNDEFINED
    })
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

    /// `None` if it is malformed, `undefined` if it is absent.
    pub fn create_x509_subject_alt_name(&self, cert: &X509) -> Result<'a, Option<JsLocal<'a>>> {
        Ok(match x509::print_subject_alt_name(cert) {
            Ok(None) => Some(JsLocal::UNDEFINED),
            Ok(Some(names)) => Some(self.create_utf8_string(&names)?.as_value()),
            Err(SubjectAltNameError) => None,
        })
    }
}

impl<'a> JsScope<'a> {
    pub fn create_legacy_certificate(
        &mut self,
        cert: &X509,
        shared: &SharedMembers<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let _pop = MarkPopErrorOnReturn::new();
        let subject = create_x509_name(self, cert.subject())?;
        let issuer = create_x509_name(self, cert.issuer())?;
        let info_access = create_info_access(self, cert)?;
        let heap = &self.heap;
        let ascii = |text: Option<&[u8]>| create_ascii(heap, text);
        let mut object = LegacyCertificate {
            subject,
            issuer,
            subjectaltname: (shared.subject_alt_name).unwrap_or_else(|| {
                heap.create_latin1_string(MALFORMED_SUBJECT_ALT_NAME)
                    .as_value()
            }),
            info_access,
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
            ext_key_usage: heap.create_extended_key_usage(cert)?,
            serial_number: shared.serial_number,
            raw: heap.create_buffer(&cert.to_der().ok_or(AllocError)?)?,
            ca: x509::is_ca(cert),
        };
        let Some(key) = cert.public_key() else {
            return object.into_js(heap);
        };
        if let Some(rsa) = key.rsa() {
            let exponent = x509::to_minimal_hex(rsa.e()).map(|it| [b"0x", &*it].concat());
            object.modulus = Some(ascii(x509::to_minimal_hex(rsa.n()).as_deref())?);
            object.exponent = Some(ascii(exponent.as_deref())?);
            object.bits = Some(rsa.bits());
            object.pubkey = Some(heap.create_buffer(&key.to_spki_der().ok_or(AllocError)?)?);
        } else if let Some(ec) = key.ec_key() {
            let group = ec.group();
            let point = (ec.public_key()).and_then(|it| group.encode_point(it, ec.point_form()));
            let nist_name = EC_curve_nid2nist(group.curve_nid()).map(|it| it.to_cstr().to_bytes());
            let optional_string =
                |text: Option<&[u8]>| text.map(|it| heap.create_latin1_string(it));
            object.bits = Some(group.order().num_bits());
            object.pubkey = point.map(|it| heap.create_buffer(&it)).transpose()?;
            object.asn1_curve = optional_string(ec::short_name(group));
            object.nist_curve = optional_string(nist_name);
        }
        object.into_js(heap)
    }
}

pub fn to_js(cert: &X509, global: &JSGlobalObject) -> JsResult<JSValue> {
    JsScope::of(global, |cx| {
        let object = SharedMembers::new(&cx.heap, cert)
            .and_then(|shared| cx.create_legacy_certificate(cert, &shared));
        (object.map(JsLocal::to_js)).map_err(|error| error.into_js_error(cx.global()))
    })
}
