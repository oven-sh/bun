//! What `tlsSocket.getPeerCertificate()` and `x509.toLegacyObject()` return, and the parts that `X509Certificate` shares.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl::{Charset, MALFORMED_SUBJECT_ALT_NAME};
use bun_boringssl_sys::{
    ASN1_TIME, DerOrPem, EC_curve_nid2nist, EVP_MD, EVP_sha1, EVP_sha256, EVP_sha512,
    MarkPopErrorOnReturn, PointConversionForm, X509, X509_NAME,
};
use bun_collections::StringArrayHashMap;
use bun_collections::smallvec::SmallVec;
use bun_core::EncodedSlice;
use bun_core::fmt::hex_byte_upper;
use bun_core::vec::try_concat;
use bun_crypto::ec;
use bun_crypto::x509::{self, SubjectAltNameError};

use crate::bindgen::{BufferSource, JsHeap, JsLocal, JsScope, Result};
use crate::generated_bindgen::x509_jsc::X509LegacyObject;
use crate::{JSGlobalObject, JSObject, JSString, JSValue, JsResult};

type ValuesByKey<T> = StringArrayHashMap<SmallVec<[T; 1]>>;

fn create_record<'a, T>(
    heap: &JsHeap<'a>,
    values_by_key: &ValuesByKey<T>,
    values_to_js: impl Fn(&[T]) -> Result<'a, JsLocal<'a>>,
) -> Result<'a, JsLocal<'a, JSObject>> {
    let record = heap.create_object_without_prototype();
    for (key, values) in values_by_key.iter() {
        (record.upcast()).put(heap, EncodedSlice::latin1(key), values_to_js(values)?)?;
    }
    Ok(record.as_seen().upcast())
}

fn create_string_in_charset<'a>(
    heap: &JsHeap<'a>,
    text: &[u8],
    charset: Charset,
) -> Result<'a, JsLocal<'a>> {
    match charset {
        // Fails with `AllocError`, so the JS error is created after the caller frees its buffers.
        Charset::Latin1 => Ok(heap
            .try_create_string(EncodedSlice::latin1(text))?
            .as_value()),
        Charset::Utf8 => Ok(heap.create_utf8_string(text)?.as_value()),
    }
}

fn create_name<'a>(heap: &JsHeap<'a>, name: &X509_NAME) -> Result<'a, JsLocal<'a, JSObject>> {
    let mut attributes = ValuesByKey::default();
    for entry in name.entries() {
        if let (Some(key), Some(value)) = (x509::attribute_type_name(entry), entry.value_to_utf8())
        {
            attributes.entry_ref(&key).or_default().push(value);
        }
    }
    create_record(heap, &attributes, |values| match values {
        [text] => create_string_in_charset(heap, text, Charset::Utf8),
        _ => (heap.create_array(values, |heap, it| {
            create_string_in_charset(heap, it, Charset::Utf8)
        }))
        .map(JsLocal::as_value),
    })
}

fn create_info_access<'a>(heap: &JsHeap<'a>, cert: &X509) -> Result<'a, JsLocal<'a>> {
    let mut methods = ValuesByKey::default();
    let has_entries = x509::for_each_info_access(cert, |method, location| {
        let key = try_concat(&[method, b" - ", location.prefix.as_bytes()])?;
        let locations = methods.entry_ref(&key).or_default();
        locations.try_reserve(1).map_err(|_| AllocError)?;
        locations.push((try_concat(&[&location.text])?, location.charset));
        Ok(())
    })?;
    if !has_entries {
        return Ok(JsLocal::UNDEFINED);
    }
    let record = create_record(heap, &methods, |locations| {
        let array = heap.create_array(locations, |heap, (text, charset)| {
            create_string_in_charset(heap, text, *charset)
        });
        array.map(JsLocal::as_value)
    });
    record.map(JsLocal::as_value)
}

/// The members that an `X509Certificate` has too.
pub struct X509CertificateStrings<'a> {
    pub subject_alt_name: core::result::Result<JsLocal<'a>, SubjectAltNameError>,
    pub valid_from: JsLocal<'a, JSString>,
    pub valid_to: JsLocal<'a, JSString>,
    pub fingerprint: JsLocal<'a, JSString>,
    pub fingerprint256: JsLocal<'a, JSString>,
    pub fingerprint512: JsLocal<'a, JSString>,
    pub serial_number: JsLocal<'a, JSString>,
}

impl<'a> X509CertificateStrings<'a> {
    fn new(heap: &JsHeap<'a>, cert: &X509) -> Result<'a, Self> {
        let _pop = MarkPopErrorOnReturn::new();
        let print =
            |time: &ASN1_TIME| heap.try_create_latin1_string(&time.print().ok_or(AllocError)?);
        Ok(Self {
            subject_alt_name: create_subject_alt_name(heap, cert)?,
            valid_from: print(cert.not_before())?,
            valid_to: print(cert.not_after())?,
            fingerprint: create_fingerprint(heap, cert, EVP_sha1())?,
            fingerprint256: create_fingerprint(heap, cert, EVP_sha256())?,
            fingerprint512: create_fingerprint(heap, cert, EVP_sha512())?,
            serial_number: heap
                .try_create_latin1_string(&x509::serial_number_hex(cert).ok_or(AllocError)?)?,
        })
    }
}

pub fn create_extended_key_usage<'a>(heap: &JsHeap<'a>, cert: &X509) -> Result<'a, JsLocal<'a>> {
    let _pop = MarkPopErrorOnReturn::new();
    let Some(usages) = cert.extended_key_usage() else {
        return Ok(JsLocal::UNDEFINED);
    };
    let array = heap.create_array(usages.iter().filter_map(x509::oid_to_text), |heap, it| {
        create_string_in_charset(heap, &it, Charset::Latin1)
    });
    array.map(JsLocal::as_value)
}

pub fn create_fingerprint<'a>(
    heap: &JsHeap<'a>,
    cert: &X509,
    md: &EVP_MD,
) -> Result<'a, JsLocal<'a, JSString>> {
    let digest = cert.digest(md).ok_or(AllocError)?;
    heap.try_create_latin1_string_with("XX:".len() * digest.len() - ":".len(), |mut out| {
        out.append(&hex_byte_upper(digest[0]));
        for &byte in &digest[1..] {
            let [high, low] = hex_byte_upper(byte);
            out.append(&[b':', high, low]);
        }
    })
}

pub fn create_raw<'a>(heap: &JsHeap<'a>, cert: &X509) -> Result<'a, JsLocal<'a, BufferSource>> {
    heap.create_buffer(&cert.to_der().ok_or(AllocError)?)
}

/// `undefined` if it is absent.
pub fn create_subject_alt_name<'a>(
    heap: &JsHeap<'a>,
    cert: &X509,
) -> Result<'a, core::result::Result<JsLocal<'a>, SubjectAltNameError>> {
    Ok(match x509::print_subject_alt_name(cert) {
        Ok(None) => Ok(JsLocal::UNDEFINED),
        Ok(Some(names)) => Ok(heap.create_utf8_string(&names)?.as_value()),
        Err(error) => Err(error),
    })
}

pub fn create_legacy_object<'a>(
    heap: &JsHeap<'a>,
    cert: &X509,
    strings: &X509CertificateStrings<'a>,
) -> Result<'a, JsLocal<'a>> {
    let _pop = MarkPopErrorOnReturn::new();
    let mut object = X509LegacyObject {
        subject: create_name(heap, cert.subject_name())?,
        issuer: create_name(heap, cert.issuer_name())?,
        subjectaltname: match strings.subject_alt_name {
            Ok(names) => names,
            Err(SubjectAltNameError) => {
                (heap.try_create_latin1_string(MALFORMED_SUBJECT_ALT_NAME.as_bytes())?).as_value()
            }
        },
        info_access: create_info_access(heap, cert)?,
        modulus: None,
        exponent: None,
        bits: None,
        pubkey: None,
        asn1_curve: None,
        nist_curve: None,
        valid_from: strings.valid_from,
        valid_to: strings.valid_to,
        fingerprint: strings.fingerprint,
        fingerprint256: strings.fingerprint256,
        fingerprint512: strings.fingerprint512,
        ext_key_usage: create_extended_key_usage(heap, cert)?,
        serial_number: strings.serial_number,
        raw: create_raw(heap, cert)?,
        ca: x509::is_ca(cert),
    };
    let Some(key) = cert.public_key() else {
        return object.into_js(heap);
    };
    if let Some(rsa) = key.rsa() {
        let modulus = x509::print_bignum(rsa.n()).ok_or(AllocError)?;
        let exponent = [b"0x", &*x509::print_bignum(rsa.e()).ok_or(AllocError)?].concat();
        object.modulus = Some(heap.try_create_latin1_string(&modulus)?);
        object.exponent = Some(heap.try_create_latin1_string(&exponent)?);
        object.bits = Some(rsa.bits());
        object.pubkey = Some(heap.create_buffer(&key.to_spki(DerOrPem::Der).ok_or(AllocError)?)?);
    } else if let Some(ec_key) = key.ec_key() {
        let group = ec_key.group();
        let point = (ec_key.public_key())
            .and_then(|it| group.encode_point(it, PointConversionForm::Uncompressed));
        let nist_name = EC_curve_nid2nist(group.curve_nid()).map(|it| it.to_cstr().to_bytes());
        let optional_latin1 = |text: Option<&[u8]>| text.map(|it| heap.create_latin1_string(it));
        object.bits = Some(group.order().num_bits());
        object.pubkey = point.map(|it| heap.create_buffer(&it)).transpose()?;
        object.asn1_curve = optional_latin1(ec::curve_short_name(group));
        object.nist_curve = optional_latin1(nist_name);
    }
    object.into_js(heap)
}

pub fn to_legacy_object(cert: &X509, global: &JSGlobalObject) -> JsResult<JSValue> {
    JsScope::of(global, |cx| {
        let object = X509CertificateStrings::new(&cx.heap, cert)
            .and_then(|strings| create_legacy_object(&cx.heap, cert, &strings));
        (object.map(JsLocal::to_js)).map_err(|error| error.into_js_error(cx.global()))
    })
}
