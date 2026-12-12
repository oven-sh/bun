//! `X509Certificate`, and the functions of `Certificate`.

#![forbid(unsafe_code)]

use core::ffi::c_int;
use core::net::IpAddr;

use bun_alloc::AllocError;
use bun_boringssl::{HostMatch, check_host, host_check};
use bun_boringssl_sys::{
    ClearErrorOnReturn, EVP_sha1, EVP_sha256, EVP_sha512, OBJ_nid2ln, OwnedX509, PKey, Validity,
    X509, X509_NAME, X509_check_issued, X509_check_private_key, X509_verify,
};
use bun_collections::StringSet;
use bun_core::{EncodedSlice, RacyBytes};
use bun_crypto::key::Key;
use bun_crypto::spkac;
use bun_crypto::x509::{self, Malformed};
use bun_jsc::bindgen::{
    BufferSource, Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result, to_js,
};
use bun_jsc::js_object::Identifier;
use bun_jsc::{ErrorCode, WrapperGuard};

use super::arguments::{
    Bytes, Input, Text, error, explained_error, keyword, operation_failed, optional_object,
    unexplained,
};
use super::key_object::KeyObject;

pub(crate) struct X509Certificate {
    x509: OwnedX509,
    size: usize,
}

#[cold]
fn failed<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    operation_failed(heap, "Operation failed")
}

#[cold]
fn invalid_name<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    error(heap, ErrorCode::INVALID_ARG_VALUE, "Invalid name")
}

fn ascii<'a>(heap: &JsHeap<'a>, text: Option<&[u8]>) -> Result<'a, Text<'a>> {
    heap.try_create_latin1_string(text.ok_or_else(|| failed(heap))?)
}

fn optional_text<'a>(heap: &JsHeap<'a>, text: Option<&[u8]>) -> Result<'a, Option<Text<'a>>> {
    text.map(|it| heap.create_utf8_string(it)).transpose()
}

/// `name` if that is what an `X509_check_*` function has found.
fn if_found<'a>(heap: &JsHeap<'a>, result: c_int, name: Text<'a>) -> Result<'a, Option<Text<'a>>> {
    match result {
        0 => Ok(None),
        1 => Ok(Some(name)),
        -2 => Err(invalid_name(heap)),
        _ => Err(failed(heap)),
    }
}

fn check_flags<'a>(cx: &mut JsScope<'a>, options: JsLocal<'a>) -> Result<'a, u32> {
    const SUBJECT: [(&str, u32); 3] = [
        ("default", 0),
        ("always", host_check::ALWAYS_CHECK_SUBJECT),
        ("never", host_check::NEVER_CHECK_SUBJECT),
    ];
    const SWITCHES: [(&str, bool, u32); 4] = [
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
    let Some(options) = optional_object(cx, options)? else {
        return Ok(0);
    };
    let mut own = |name: &str| {
        let name = Identifier::new(&cx.heap, EncodedSlice::latin1(name.as_bytes()));
        let value = options.get_if_own_enumerable(cx, &name);
        value.map(|it| it.unwrap_or(JsLocal::UNDEFINED))
    };
    let subject = own("subject")?;
    let mut values = [JsLocal::UNDEFINED; SWITCHES.len()];
    for (value, (name, ..)) in values.iter_mut().zip(SWITCHES) {
        *value = own(name)?;
    }
    if !subject.is_undefined() {
        cx.validate_string(subject, &"options.subject")?;
    }
    let mut flags = 0;
    for (value, (name, sets_flag_if, flag)) in values.into_iter().zip(SWITCHES) {
        if !value.is_undefined()
            && cx.validate_boolean(value, &format_args!("options.{name}"))? == sets_flag_if
        {
            flags |= flag;
        }
    }
    match keyword(&cx.heap, subject, &SUBJECT)? {
        Some(flag) => Ok(flags | flag),
        None if subject.is_undefined() => Ok(flags),
        None => Err(cx.invalid_arg_value(&"options.subject", subject)),
    }
}

fn key_object<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
) -> Result<'a, WrapperGuard<'a, KeyObject>> {
    (value.as_class_ref())
        .ok_or_else(|| cx.invalid_arg_type(&"pkey", "an instance of KeyObject", value))
}

impl X509Certificate {
    fn new(x509: OwnedX509) -> Self {
        let size = x509.der_len();
        Self { x509, size }
    }

    pub(crate) fn create<'a>(heap: &JsHeap<'a>, x509: OwnedX509) -> JsWrapper<'a, Self> {
        Self::new(x509).into_js(heap.default_realm())
    }

    pub(crate) fn x509(&self) -> &X509 {
        &self.x509
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.size
    }

    pub(crate) fn constructor<'a>(cx: &mut JsScope<'a>, buffer: JsLocal<'a>) -> Result<'a, Self> {
        let Some(input) = Input::of(&cx.heap, buffer, JsLocal::UNDEFINED)? else {
            let expected = "of type string or an instance of Buffer, TypedArray, or DataView";
            return Err(cx.invalid_arg_type(&"buffer", expected, buffer));
        };
        let parsed = x509::parse(input.read_within_string_limit(&cx.heap)?.racy());
        match parsed {
            Ok(x509) => Ok(Self::new(x509)),
            Err(errors) => Err(cx.crypto_error(&errors, &unexplained())),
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
        let flags = check_flags(cx, options)?;
        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        let Ok(mut utf8) = Bytes::of_text_within_string_limit(email.view(heap)?) else {
            return Ok(None);
        };
        if_found(heap, self.x509.check_email(utf8.stable()?, flags), email)
    }

    pub(crate) fn check_host<'a>(
        &self,
        cx: &mut JsScope<'a>,
        name: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Option<Text<'a>>> {
        let name = cx.validate_string(name, &"name")?;
        let flags = check_flags(cx, options)?;
        if name.is_empty() {
            return Ok(None);
        }
        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        let Ok(mut utf8) = Bytes::of_text_within_string_limit(name.view(heap)?) else {
            return Ok(None);
        };
        match check_host(&self.x509, utf8.stable()?, flags) {
            HostMatch::Name(name) => heap.create_utf8_string(&name).map(Some),
            HostMatch::None => Ok(None),
            HostMatch::InvalidHost => Err(invalid_name(heap)),
        }
    }

    pub(crate) fn check_ip<'a>(
        &self,
        cx: &mut JsScope<'a>,
        ip: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Option<Text<'a>>> {
        let ip = cx.validate_string(ip, &"ip")?;
        check_flags(cx, options)?;
        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        let result = match ip.look_up(heap, bun_core::ip_address::parse_strict)? {
            Some(IpAddr::V4(address)) => self.x509.check_ip(&address.octets(), 0),
            Some(IpAddr::V6(address)) => self.x509.check_ip(&address.octets(), 0),
            None => return Err(invalid_name(heap)),
        };
        if_found(heap, result, ip)
    }

    pub(crate) fn check_issued<'a>(
        &self,
        cx: &mut JsScope<'a>,
        other: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let Some(issuer) = other.as_class_ref::<Self>() else {
            return Err(cx.invalid_arg_type(&"otherCert", "an instance of X509Certificate", other));
        };
        let _clear = ClearErrorOnReturn::enter();
        Ok(X509_check_issued(&issuer.x509, &self.x509) == 0)
    }

    pub(crate) fn check_private_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        pkey: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let _clear = ClearErrorOnReturn::enter();
        match key_object(cx, pkey)?.key() {
            Key::Private(key) => Ok(X509_check_private_key(&self.x509, key) == 1),
            _ => Err(cx.invalid_arg_value(&"pkey", pkey)),
        }
    }

    pub(crate) fn verify<'a>(&self, cx: &mut JsScope<'a>, pkey: JsLocal<'a>) -> Result<'a, bool> {
        let _clear = ClearErrorOnReturn::enter();
        match key_object(cx, pkey)?.key() {
            Key::Public(key) => Ok(X509_verify(&self.x509, key) == 1),
            _ => Err(cx.invalid_arg_value(&"pkey", pkey)),
        }
    }

    pub(crate) fn get_fingerprint<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        heap.create_fingerprint(&self.x509, EVP_sha1())
    }

    pub(crate) fn get_fingerprint256<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        heap.create_fingerprint(&self.x509, EVP_sha256())
    }

    pub(crate) fn get_fingerprint512<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        heap.create_fingerprint(&self.x509, EVP_sha512())
    }

    pub(crate) fn get_info_access<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Option<Text<'a>>> {
        optional_text(heap, x509::info_access(&self.x509)?.as_deref())
    }

    fn name<'a>(heap: &JsHeap<'a>, name: &X509_NAME) -> Result<'a, Option<Text<'a>>> {
        optional_text(heap, x509::multiline(name).as_deref())
    }

    pub(crate) fn get_issuer<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Option<Text<'a>>> {
        Self::name(heap, self.x509.issuer())
    }

    pub(crate) fn get_subject<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Option<Text<'a>>> {
        Self::name(heap, self.x509.subject())
    }

    /// `node:tls` defines the property on the certificates of a peer.
    pub(crate) fn get_issuer_certificate<'a>(&self, _: &JsHeap<'a>) -> JsLocal<'a> {
        JsLocal::UNDEFINED
    }

    pub(crate) fn get_key_usage<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        heap.create_extended_key_usage(&self.x509)
    }

    pub(crate) fn get_public_key<'a>(&self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a>> {
        let _clear = ClearErrorOnReturn::enter();
        let key = self.x509.public_key().map(PKey::retain);
        let key = key.ok_or_else(|| explained_error(cx))?;
        Ok(KeyObject::create(&cx.heap, Key::Public(key))
            .as_value()
            .as_value())
    }

    pub(crate) fn get_raw<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, BufferSource>> {
        heap.create_buffer(&self.x509.to_der().ok_or(AllocError)?)
    }

    pub(crate) fn get_serial_number<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        ascii(heap, x509::serial_number(&self.x509).as_deref())
    }

    pub(crate) fn get_signature_algorithm<'a>(&self, heap: &JsHeap<'a>) -> Option<Text<'a>> {
        let nid = Some(self.x509.signature_nid()).filter(|&it| it != 0)?;
        Some(heap.create_latin1_string(OBJ_nid2ln(nid)?.to_cstr().to_bytes()))
    }

    pub(crate) fn get_signature_algorithm_oid<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Text<'a>> {
        heap.try_create_latin1_string(&x509::oid(self.x509.signature_algorithm()))
    }

    pub(crate) fn get_subject_alt_name<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Option<Text<'a>>> {
        match x509::subject_alt_name(&self.x509) {
            Ok(names) => optional_text(heap, names.as_deref()),
            Err(Malformed) => Err(operation_failed(
                heap,
                "Failed to format subject alternative name",
            )),
        }
    }

    pub(crate) fn to_pem<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        heap.try_create_latin1_string(&self.x509.to_pem().ok_or(AllocError)?)
    }

    pub(crate) fn to_legacy_object<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        heap.create_legacy_certificate(&self.x509)
    }

    fn time<'a>(&self, heap: &JsHeap<'a>, which: Validity) -> Result<'a, Text<'a>> {
        let _clear = ClearErrorOnReturn::enter();
        ascii(heap, self.x509.print_time(which).as_deref())
    }

    fn time_value(&self, which: Validity) -> f64 {
        (self.x509.posix_time(which)).map_or(f64::NAN, |seconds| seconds as f64 * 1000.0)
    }

    pub(crate) fn get_valid_from<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        self.time(heap, Validity::NotBefore)
    }

    pub(crate) fn get_valid_from_date(&self) -> f64 {
        self.time_value(Validity::NotBefore)
    }

    pub(crate) fn get_valid_to<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        self.time(heap, Validity::NotAfter)
    }

    pub(crate) fn get_valid_to_date(&self) -> f64 {
        self.time_value(Validity::NotAfter)
    }
}

pub(crate) fn parse_ca_certificates<'a>(
    cx: &mut JsScope<'a>,
    certs: JsLocal<'a>,
) -> Result<'a, impl IntoIterator<Item = Box<[u8]>> + use<>> {
    let mut pems = StringSet::new();
    let mut add = |cx: &mut JsScope<'a>, cert: JsLocal<'a>| {
        let parsed = {
            let heap = &cx.heap;
            let refuse = |why: &str| Err(heap.type_error(format_args!("{why}")));
            let cert = match Input::of(heap, cert, JsLocal::UNDEFINED)? {
                Some(input) if input.is_detached() => {
                    return refuse("certificate buffer is detached");
                }
                Some(cert) => cert.read(heap)?,
                None => return refuse("expected a string or ArrayBufferView"),
            };
            if i32::try_from(cert.len()).is_err() {
                return refuse("certificate is too large");
            }
            x509::parse_all(cert.racy(), |x509| {
                pems.insert(&x509.to_pem().ok_or(AllocError)?)
            })?
        };
        parsed.map_err(|errors| cx.crypto_error(&errors, &unexplained()))
    };
    certs.try_for_each(cx, |cx, cert| {
        add(cx, cert).map_err(|error: Error<'a>| error.into_js_error(cx.global()))
    })?;
    Ok(pems.keys().to_vec())
}

/// An empty string stands for what cannot be read.
fn read_spkac<'a>(
    heap: &JsHeap<'a>,
    spkac: JsLocal<'a, BufferSource>,
    read: impl FnOnce(RacyBytes<'_>) -> Option<Result<'a, JsLocal<'a>>>,
) -> Result<'a, JsLocal<'a>> {
    let spkac = Input::from(spkac).read(heap)?;
    if i32::try_from(spkac.len()).is_err() {
        return Err(error(heap, ErrorCode::OUT_OF_RANGE, "spkac is too large"));
    }
    let spkac = Some(spkac.racy()).filter(|it| !it.is_empty());
    (spkac.and_then(read)).unwrap_or_else(|| Ok(heap.empty_string().as_value()))
}

pub(crate) fn cert_verify_spkac<'a>(
    heap: &JsHeap<'a>,
    spkac: JsLocal<'a, BufferSource>,
) -> Result<'a, JsLocal<'a>> {
    read_spkac(heap, spkac, |it| Some(to_js::bool(heap, spkac::verify(it))))
}

pub(crate) fn cert_export_public_key<'a>(
    heap: &JsHeap<'a>,
    spkac: JsLocal<'a, BufferSource>,
) -> Result<'a, JsLocal<'a>> {
    read_spkac(heap, spkac, |it| {
        Some(
            heap.create_buffer(&spkac::public_key_pem(it)?)
                .map(JsLocal::as_value),
        )
    })
}

pub(crate) fn cert_export_challenge<'a>(
    heap: &JsHeap<'a>,
    spkac: JsLocal<'a, BufferSource>,
) -> Result<'a, JsLocal<'a>> {
    read_spkac(heap, spkac, |it| {
        Some(
            heap.create_buffer(&spkac::challenge(it)?)
                .map(JsLocal::as_value),
        )
    })
}
