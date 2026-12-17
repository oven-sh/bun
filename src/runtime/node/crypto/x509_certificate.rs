//! `X509Certificate`, and the parser of `tls.setDefaultCACertificates()`.

#![forbid(unsafe_code)]

use core::net::IpAddr;

use bun_alloc::AllocError;
use bun_boringssl::{check_x509_host, host_check};
use bun_boringssl_sys::{
    CheckMatch, ClearErrorOnReturn, EVP_sha1, EVP_sha256, EVP_sha512, MarkPopErrorOnReturn,
    OBJ_nid2ln, OwnedEvpPkey, OwnedX509, ValidityBound, X509, X509_NAME,
};
use bun_collections::StringSet;
use bun_core::EncodedSlice;
use bun_core::time::MS_PER_S;
use bun_crypto::key::Key;
use bun_crypto::{ParseCertificatesError, SubjectAltNameError, x509};
use bun_jsc::ErrorCode;
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use bun_jsc::js_object::Identifier;
use bun_jsc::legacy_certificate::SharedMembers;

use super::byte_source::{ByteSource, Bytes};
use super::key_object::KeyObject;
use super::util::{
    Buffer, EXPECTED_STRING_OR_VIEW, Text, default_error_message, error_with_code, lookup_keyword,
    operation_failed, take_crypto_error, validate_options,
};
use crate::generated_bindgen::x509_certificate::js_X509Certificate;

pub(crate) struct X509Certificate {
    x509: OwnedX509,
    /// Cached: computing it encodes the certificate.
    estimated_size: usize,
}

type Object<'a> = JsWrapper<'a, X509Certificate>;

#[cold]
fn x509_operation_failed<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    operation_failed(heap, "Operation failed")
}

#[cold]
fn invalid_name<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    error_with_code(heap, ErrorCode::INVALID_ARG_VALUE, "Invalid name")
}

fn create_ascii_string<'a>(heap: &JsHeap<'a>, text: Option<&[u8]>) -> Result<'a, Text<'a>> {
    heap.try_create_latin1_string(text.ok_or_else(|| x509_operation_failed(heap))?)
}

fn create_optional_string<'a>(
    heap: &JsHeap<'a>,
    text: Option<&[u8]>,
) -> Result<'a, Option<Text<'a>>> {
    text.map(|it| heap.create_utf8_string(it)).transpose()
}

fn create_multiline_name<'a>(heap: &JsHeap<'a>, name: &X509_NAME) -> Result<'a, Option<Text<'a>>> {
    create_optional_string(heap, x509::print_name_multiline(name).as_deref())
}

fn match_to_result<'a, T>(heap: &JsHeap<'a>, result: CheckMatch<T>) -> Result<'a, Option<T>> {
    match result {
        CheckMatch::Match(found) => Ok(Some(found)),
        CheckMatch::NoMatch => Ok(None),
        CheckMatch::InvalidName => Err(invalid_name(heap)),
        CheckMatch::OperationFailed => Err(x509_operation_failed(heap)),
    }
}

/// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/crypto/x509.js#L59-L86
fn parse_check_flags<'a>(cx: &mut JsScope<'a>, options: JsLocal<'a>) -> Result<'a, u32> {
    const SUBJECT_FLAGS: [(&str, u32); 3] = [
        ("default", 0),
        ("always", host_check::ALWAYS_CHECK_SUBJECT),
        ("never", host_check::NEVER_CHECK_SUBJECT),
    ];
    /// The option, the value that sets the flag, and the flag.
    const BOOLEAN_FLAGS: [(&str, bool, u32); 4] = [
        ("wildcards", false, host_check::NO_WILDCARDS),
        ("partialWildcards", false, host_check::NO_PARTIAL_WILDCARDS),
        (
            "multiLabelWildcards",
            true,
            host_check::MULTI_LABEL_WILDCARDS,
        ),
        (
            "singleLabelSubdomains",
            true,
            host_check::SINGLE_LABEL_SUBDOMAINS,
        ),
    ];
    let Some(options) = validate_options(cx, options)? else {
        return Ok(0);
    };
    // Node reads them from `{ ...options }`.
    let mut get_own = |name: &str| -> Result<'a, _> {
        let name = Identifier::new(&cx.heap, EncodedSlice::latin1(name.as_bytes()));
        let value = options.get_if_own_enumerable(cx, &name)?;
        cx.heap.release(name)?;
        Ok(value.unwrap_or(JsLocal::UNDEFINED))
    };
    let subject = get_own("subject")?;
    let mut values = [JsLocal::UNDEFINED; BOOLEAN_FLAGS.len()];
    for (value, (name, ..)) in values.iter_mut().zip(BOOLEAN_FLAGS) {
        *value = get_own(name)?;
    }
    if !subject.is_undefined() {
        cx.validate_string(subject, &"options.subject")?;
    }
    let mut flags = 0;
    for (value, (name, enabling_value, flag)) in values.into_iter().zip(BOOLEAN_FLAGS) {
        if !value.is_undefined()
            && cx.validate_boolean(value, &format_args!("options.{name}"))? == enabling_value
        {
            flags |= flag;
        }
    }
    match lookup_keyword(&cx.heap, subject, &SUBJECT_FLAGS)? {
        Some(flag) => Ok(flags | flag),
        None if subject.is_undefined() => Ok(flags),
        None => Err(cx.invalid_arg_value(&"options.subject", subject)),
    }
}

impl X509Certificate {
    fn new(x509: OwnedX509) -> Self {
        Self {
            estimated_size: x509.der_len(),
            x509,
        }
    }

    pub(crate) fn create<'a>(heap: &JsHeap<'a>, x509: OwnedX509) -> Object<'a> {
        Self::new(x509).into_js(heap.default_realm())
    }

    pub(crate) fn x509(&self) -> &X509 {
        &self.x509
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size
    }

    pub(crate) fn constructor<'a>(cx: &mut JsScope<'a>, buffer: JsLocal<'a>) -> Result<'a, Self> {
        let Some(input) = ByteSource::from_js(&cx.heap, buffer, JsLocal::UNDEFINED)? else {
            return Err(cx.invalid_arg_type(&"buffer", EXPECTED_STRING_OR_VIEW, buffer));
        };
        let parsed = x509::parse(input.read_utf8_bounded(&cx.heap)?.as_racy_bytes());
        match parsed {
            Ok(x509) => Ok(Self::new(x509)),
            Err(queue) => Err(cx.crypto_error(&queue, &default_error_message())),
        }
    }

    pub(crate) fn get_ca(&self) -> bool {
        x509::is_ca(&self.x509)
    }

    pub(crate) fn check_email<'a>(
        &self,
        cx: &mut JsScope<'a>,
        email: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Option<Text<'a>>> {
        let email = cx.validate_string(email, &"email")?;
        let flags = parse_check_flags(cx, options)?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        // A string too long to convert cannot be in the certificate.
        let Ok(utf8) = Bytes::from_text_bounded(email.view(heap)?) else {
            return Ok(None);
        };
        let result = self.x509.check_email(utf8.as_slice(), flags);
        Ok(match_to_result(heap, result)?.map(|()| email))
    }

    pub(crate) fn check_host<'a>(
        &self,
        cx: &mut JsScope<'a>,
        name: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Option<Text<'a>>> {
        let name = cx.validate_string(name, &"name")?;
        let flags = parse_check_flags(cx, options)?;
        // An empty string, or one too long to convert, cannot be in the certificate.
        if name.is_empty() {
            return Ok(None);
        }
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let Ok(utf8) = Bytes::from_text_bounded(name.view(heap)?) else {
            return Ok(None);
        };
        let result = check_x509_host(&self.x509, utf8.as_slice(), flags);
        create_optional_string(heap, match_to_result(heap, result)?.as_deref())
    }

    pub(crate) fn check_ip<'a>(
        &self,
        cx: &mut JsScope<'a>,
        ip: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Option<Text<'a>>> {
        let ip = cx.validate_string(ip, &"ip")?;
        // The options are validated, but do not affect the result.
        parse_check_flags(cx, options)?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let result = match ip.lookup(heap, bun_core::ip_address::parse_strict)? {
            Some(IpAddr::V4(address)) => self.x509.check_ip(&address.octets()),
            Some(IpAddr::V6(address)) => self.x509.check_ip(&address.octets()),
            None => return Err(invalid_name(heap)),
        };
        Ok(match_to_result(heap, result)?.map(|()| ip))
    }

    pub(crate) fn check_issued<'a>(
        &self,
        cx: &mut JsScope<'a>,
        other_cert: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let Some(issuer) = other_cert.as_class_ref::<Self>() else {
            return Err(cx.invalid_arg_type(
                &"otherCert",
                "an instance of X509Certificate",
                other_cert,
            ));
        };
        let _clear = ClearErrorOnReturn::new();
        Ok(self.x509.is_issued_by(&issuer.x509))
    }

    pub(crate) fn check_private_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        pkey: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let _clear = ClearErrorOnReturn::new();
        match KeyObject::validate(cx, pkey, &"pkey")?.key() {
            Key::Private(key) => Ok(self.x509.check_private_key(key)),
            _ => Err(cx.invalid_arg_value(&"pkey", pkey)),
        }
    }

    pub(crate) fn verify<'a>(&self, cx: &mut JsScope<'a>, pkey: JsLocal<'a>) -> Result<'a, bool> {
        let _clear = ClearErrorOnReturn::new();
        match KeyObject::validate(cx, pkey, &"pkey")?.key() {
            Key::Public(key) => Ok(self.x509.verify(key)),
            _ => Err(cx.invalid_arg_value(&"pkey", pkey)),
        }
    }

    pub(crate) fn get_fingerprint<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        heap.create_x509_fingerprint(&self.x509, EVP_sha1())
    }

    pub(crate) fn get_fingerprint256<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        heap.create_x509_fingerprint(&self.x509, EVP_sha256())
    }

    pub(crate) fn get_fingerprint512<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        heap.create_x509_fingerprint(&self.x509, EVP_sha512())
    }

    pub(crate) fn get_info_access<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Option<Text<'a>>> {
        create_optional_string(heap, x509::print_info_access(&self.x509)?.as_deref())
    }

    pub(crate) fn get_issuer<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Option<Text<'a>>> {
        create_multiline_name(heap, self.x509.issuer())
    }

    pub(crate) fn get_subject<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Option<Text<'a>>> {
        create_multiline_name(heap, self.x509.subject())
    }

    /// `node:tls` defines the property on the certificates of a peer.
    pub(crate) fn get_issuer_certificate<'a>(&self, _: &JsHeap<'a>) -> JsLocal<'a> {
        JsLocal::UNDEFINED
    }

    pub(crate) fn get_key_usage<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        heap.create_extended_key_usage(&self.x509)
    }

    pub(crate) fn get_public_key<'a>(&self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a>> {
        let _clear = ClearErrorOnReturn::new();
        let key = self.x509.public_key().map(OwnedEvpPkey::retain);
        let key = key.ok_or_else(|| take_crypto_error(cx))?;
        let key = KeyObject::create(&cx.heap, Key::Public(key));
        Ok(key.as_value().as_value())
    }

    pub(crate) fn get_raw<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Buffer<'a>> {
        heap.create_x509_raw(&self.x509)
    }

    pub(crate) fn get_serial_number<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        create_ascii_string(heap, x509::serial_number_hex(&self.x509).as_deref())
    }

    pub(crate) fn get_signature_algorithm<'a>(&self, heap: &JsHeap<'a>) -> Option<Text<'a>> {
        let name = OBJ_nid2ln(self.x509.signature_nid()?)?;
        Some(heap.create_latin1_string(name.to_cstr().to_bytes()))
    }

    pub(crate) fn get_signature_algorithm_oid<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Option<Text<'a>>> {
        create_optional_string(heap, x509::signature_algorithm_oid(&self.x509).as_deref())
    }

    pub(crate) fn get_subject_alt_name<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Option<Text<'a>>> {
        match heap.create_x509_subject_alt_name(&self.x509)? {
            Some(names) => Ok(names.as_string()),
            None => {
                let code = ErrorCode::CRYPTO_OPERATION_FAILED;
                Err(heap.error_with_code(code, format_args!("{SubjectAltNameError}")))
            }
        }
    }

    pub(crate) fn to_pem<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        heap.try_create_latin1_string(&self.x509.to_pem().ok_or(AllocError)?)
    }

    pub(crate) fn to_legacy_object<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        use js_X509Certificate as js;
        let _pop = MarkPopErrorOnReturn::new();
        let cached = |get: fn(Object<'a>, &JsHeap<'a>) -> Option<JsLocal<'a>>,
                      set: fn(Object<'a>, &JsHeap<'a>, Text<'a>),
                      create: fn(&Self, &JsHeap<'a>) -> Result<'a, Text<'a>>| {
            match get(this, heap).and_then(JsLocal::as_string) {
                Some(text) => Ok(text),
                None => create(self, heap).inspect(|&text| set(this, heap, text)),
            }
        };
        let shared = SharedMembers {
            subject_alt_name: match js::subject_alt_name(this, heap) {
                None => (heap.create_x509_subject_alt_name(&self.x509)?)
                    .inspect(|&names| js::set_subject_alt_name(this, heap, names)),
                names => names,
            },
            valid_from: cached(js::valid_from, js::set_valid_from, Self::get_valid_from)?,
            valid_to: cached(js::valid_to, js::set_valid_to, Self::get_valid_to)?,
            fingerprint: cached(js::fingerprint, js::set_fingerprint, Self::get_fingerprint)?,
            fingerprint256: cached(
                js::fingerprint256,
                js::set_fingerprint256,
                Self::get_fingerprint256,
            )?,
            fingerprint512: cached(
                js::fingerprint512,
                js::set_fingerprint512,
                Self::get_fingerprint512,
            )?,
            serial_number: cached(
                js::serial_number,
                js::set_serial_number,
                Self::get_serial_number,
            )?,
        };
        heap.create_legacy_certificate(&self.x509, &shared)
    }

    fn create_time_string<'a>(
        &self,
        heap: &JsHeap<'a>,
        bound: ValidityBound,
    ) -> Result<'a, Text<'a>> {
        let _clear = ClearErrorOnReturn::new();
        create_ascii_string(heap, self.x509.print_time(bound).as_deref())
    }

    fn time_ms(&self, bound: ValidityBound) -> f64 {
        (self.x509.posix_time(bound)).map_or(f64::NAN, |seconds| seconds as f64 * MS_PER_S as f64)
    }

    pub(crate) fn get_valid_from<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        self.create_time_string(heap, ValidityBound::NotBefore)
    }

    pub(crate) fn get_valid_from_date(&self) -> f64 {
        self.time_ms(ValidityBound::NotBefore)
    }

    pub(crate) fn get_valid_to<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        self.create_time_string(heap, ValidityBound::NotAfter)
    }

    pub(crate) fn get_valid_to_date(&self) -> f64 {
        self.time_ms(ValidityBound::NotAfter)
    }
}

fn add_ca_certificates<'a>(
    cx: &mut JsScope<'a>,
    pems: &mut StringSet,
    cert: JsLocal<'a>,
) -> Result<'a, ()> {
    let heap = &cx.heap;
    let Some(cert) = ByteSource::from_js(heap, cert, JsLocal::UNDEFINED)? else {
        return Err(heap.type_error(format_args!("expected a string or ArrayBufferView")));
    };
    if cert.is_detached() {
        return Err(heap.type_error(format_args!("certificate buffer is detached")));
    }
    let parsed = {
        let cert = cert.read(heap)?;
        if i32::try_from(cert.len()).is_err() {
            return Err(heap.type_error(format_args!("certificate is too large")));
        }
        x509::parse_all(cert.as_racy_bytes(), |x509| {
            pems.insert(&x509.to_pem().ok_or(AllocError)?);
            Ok(())
        })
    };
    parsed.map_err(|error| match error {
        ParseCertificatesError::Openssl(queue) => cx.crypto_error(&queue, &default_error_message()),
        ParseCertificatesError::Alloc(error) => error.into(),
    })
}

pub(crate) fn parse_ca_certificates<'a>(
    cx: &mut JsScope<'a>,
    certs: JsLocal<'a>,
) -> Result<'a, impl IntoIterator<Item = Box<[u8]>> + use<>> {
    let mut pems = StringSet::new();
    certs.try_for_each(cx, |cx, cert| {
        add_ca_certificates(cx, &mut pems, cert).map_err(|error| error.into_js_error(cx.global()))
    })?;
    Ok(pems.keys().to_vec())
}
