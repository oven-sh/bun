//! What `tlsSocket.getPeerCertificate()` returns.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    EC_curve_nid2nist, EVP_MD, EVP_sha1, EVP_sha256, EVP_sha512, MarkPopErrorOnReturn, Validity,
    X509, X509_NAME,
};
use bun_collections::StringArrayHashMap;
use bun_core::EncodedSlice;
use bun_crypto::x509::{self, Charset, Malformed};

use crate::bindgen::{JsHeap, JsLocal, JsScope, Result};
use crate::generated_bindgen::legacy_certificate::LegacyCertificate;
use crate::{JSGlobalObject, JSObject, JSString, JSValue, JsResult};

/// A name to `tls.checkServerIdentity()`, which so does not look at the subject, and matches no host.
const MALFORMED_SUBJECT_ALT_NAME: &[u8] = b"DNS:";

fn create_record<'a, T>(
    heap: &JsHeap<'a>,
    entries: &StringArrayHashMap<Vec<T>>,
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
        // The error takes memory too. This one is made once what has been parsed is freed.
        Charset::Latin1 => Ok(heap.try_copy_latin1(text).ok_or(AllocError)?.as_value()),
        Charset::Utf8 => Ok(heap.create_utf8_string(text)?.as_value()),
    }
}

fn create_name<'a>(heap: &JsHeap<'a>, name: &X509_NAME) -> Result<'a, JsLocal<'a, JSObject>> {
    let mut attributes = StringArrayHashMap::<Vec<_>>::default();
    for entry in name.entries() {
        if let Some(value) = x509::attribute_value(entry)? {
            let key = x509::attribute_key(entry);
            attributes.get_or_put(&key)?.value_ptr.push(value);
        }
    }
    create_record(heap, &attributes, |values| match values {
        [(text, charset)] => create_text(heap, text, *charset),
        _ => (heap.create_array(values, |heap, it| create_text(heap, &it.0, it.1)))
            .map(JsLocal::as_value),
    })
}

fn create_info_access<'a>(heap: &JsHeap<'a>, certificate: &X509) -> Result<'a, JsLocal<'a>> {
    let mut methods = StringArrayHashMap::<Vec<_>>::default();
    let has_methods = x509::for_each_access_method(certificate, |method, location| {
        let key = x509::try_concat(&[method, b" - ", location.kind.as_bytes()])?;
        let locations = methods.get_or_put(&key)?.value_ptr;
        locations.try_reserve(1).map_err(|_| AllocError)?;
        locations.push((x509::try_concat(&[&location.text])?, location.charset));
        Ok(())
    })?;
    if !has_methods {
        return Ok(JsLocal::UNDEFINED);
    }
    let record = create_record(heap, &methods, |locations| {
        let array = heap.create_array(locations, |heap, it| create_text(heap, &it.0, it.1));
        array.map(JsLocal::as_value)
    });
    record.map(JsLocal::as_value)
}

impl<'a> JsHeap<'a> {
    pub fn create_extended_key_usage(&self, certificate: &X509) -> Result<'a, JsLocal<'a>> {
        let _pop = MarkPopErrorOnReturn::enter();
        let Some(usages) = certificate.extended_key_usage() else {
            return Ok(JsLocal::UNDEFINED);
        };
        let array = self.create_array(usages.iter(), |heap, it| {
            create_text(heap, &x509::oid(it), Charset::Latin1)
        });
        array.map(JsLocal::as_value)
    }

    pub fn create_fingerprint(
        &self,
        certificate: &X509,
        md: &EVP_MD,
    ) -> Result<'a, JsLocal<'a, JSString>> {
        let digest = certificate.fingerprint(md).ok_or(AllocError)?;
        let digits = |byte: u8| [byte >> 4, byte & 15].map(|it| b"0123456789ABCDEF"[it as usize]);
        self.try_create_latin1_string_with(3 * digest.len() - 1, |mut to| {
            to.append(&digits(digest[0]));
            for &byte in &digest[1..] {
                let [high, low] = digits(byte);
                to.append(&[b':', high, low]);
            }
        })
    }

    pub fn create_legacy_certificate(&self, certificate: &X509) -> Result<'a, JsLocal<'a>> {
        let _pop = MarkPopErrorOnReturn::enter();
        let ascii = |text: Option<&[u8]>| self.try_create_latin1_string(text.ok_or(AllocError)?);
        let time = |which| ascii(certificate.print_time(which).as_deref());
        let fingerprint = |md| self.create_fingerprint(certificate, md);
        let mut object = LegacyCertificate {
            subject: create_name(self, certificate.subject())?,
            issuer: create_name(self, certificate.issuer())?,
            subjectaltname: match x509::subject_alt_name(certificate) {
                Ok(None) => JsLocal::UNDEFINED,
                Ok(Some(names)) => self.create_utf8_string(&names)?.as_value(),
                Err(Malformed) => ascii(Some(MALFORMED_SUBJECT_ALT_NAME))?.as_value(),
            },
            info_access: create_info_access(self, certificate)?,
            modulus: None,
            exponent: None,
            bits: None,
            pubkey: None,
            asn1_curve: None,
            nist_curve: None,
            valid_from: time(Validity::NotBefore)?,
            valid_to: time(Validity::NotAfter)?,
            fingerprint: fingerprint(EVP_sha1())?,
            fingerprint256: fingerprint(EVP_sha256())?,
            fingerprint512: fingerprint(EVP_sha512())?,
            ext_key_usage: self.create_extended_key_usage(certificate)?,
            serial_number: ascii(x509::serial_number(certificate).as_deref())?,
            raw: self.create_buffer(&certificate.to_der().ok_or(AllocError)?)?,
            ca: x509::is_ca(certificate),
        };
        let Some(key) = certificate.public_key() else {
            return object.into_js(self);
        };
        if let Some(rsa) = key.rsa() {
            let exponent = x509::hex_digits(rsa.e()).map(|it| [b"0x", &*it].concat());
            object.modulus = Some(ascii(x509::hex_digits(rsa.n()).as_deref())?);
            object.exponent = Some(ascii(exponent.as_deref())?);
            object.bits = Some(rsa.bits());
            object.pubkey = Some(self.create_buffer(&key.marshal_spki().ok_or(AllocError)?)?);
        } else if let Some(ec) = key.ec_key() {
            let group = ec.group();
            let point = (ec.public_key()).and_then(|it| group.encode_point(it, ec.point_form()));
            let nist_name = EC_curve_nid2nist(group.curve_name()).map(|it| it.to_cstr().to_bytes());
            let name = |name: Option<&[u8]>| name.map(|it| self.create_latin1_string(it));
            object.bits = Some(group.order().num_bits());
            object.pubkey = point.map(|it| self.create_buffer(&it)).transpose()?;
            object.asn1_curve = name(bun_crypto::ec::short_name(group));
            object.nist_curve = name(nist_name);
        }
        object.into_js(self)
    }
}

impl JSGlobalObject {
    pub fn create_legacy_certificate(&self, certificate: &X509) -> JsResult<JSValue> {
        JsScope::of(self, |cx| {
            let object = cx.heap.create_legacy_certificate(certificate);
            (object.map(JsLocal::to_js)).map_err(|error| error.into_js_error(cx.global()))
        })
    }
}
