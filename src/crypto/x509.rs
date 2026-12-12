//! Certificates, as Node.js spells them out.

use core::ffi::{c_int, c_ulong};
use std::borrow::Cow;
use std::io::Write;

use bun_alloc::AllocError;
use bun_boringssl_sys::*;
use bun_core::RacyBytes;

use crate::error::Errors;

const UNSUPPORTED: &[u8] = b"<unsupported>";

/// DER or PEM.
pub fn parse(data: RacyBytes<'_>) -> Result<OwnedX509, Errors> {
    let _clear = ClearErrorOnReturn::enter();
    let data = crate::skip_byte_order_mark(data);
    let der = crate::first_sequence(data);
    let certificate = match der.filter(|it| it.len() == data.len()) {
        Some(all) => OwnedX509::from_der(all).ok_or(ERR_PACK(ERR_LIB_PEM, PEM_R_NO_START_LINE)),
        None => (OwnedX509::read_pem(data).or_else(|| OwnedX509::from_der(der?)))
            .ok_or_else(ERR_get_error),
    };
    certificate.map_err(|error| {
        ERR_clear_error();
        Errors::take_with(error)
    })
}

/// For all the certificates in `pems`, skipping what is something else.
pub fn parse_all(
    pems: RacyBytes<'_>,
    each: impl FnMut(OwnedX509) -> Result<(), AllocError>,
) -> Result<Result<(), Errors>, AllocError> {
    let _clear = ClearErrorOnReturn::enter();
    OwnedX509::read_pems(MemBio::new(pems).ok_or(AllocError)?).try_for_each(each)?;
    let error = ERR_peek_last_error();
    ERR_clear_error();
    let is_at_end = error == 0 || error == ERR_PACK(ERR_LIB_PEM, PEM_R_NO_START_LINE);
    Ok((is_at_end.then_some(())).ok_or_else(|| Errors::take_with(error)))
}

/// `digits` are those of base 128. It takes quadratic time.
fn write_large_component(digits: &[u8], mut less: u64, text: &mut Vec<u8>) {
    const BASE: u64 = 10u64.pow(17);
    let mut limbs = Vec::new();
    for &digit in digits {
        let mut carry = u64::from(digit & 0x7f);
        for limb in &mut limbs {
            let value = *limb * 128 + carry;
            (*limb, carry) = (value % BASE, value / BASE);
        }
        if carry != 0 {
            limbs.push(carry);
        }
    }
    for limb in &mut limbs {
        let borrows = *limb < less;
        *limb = *limb + if borrows { BASE } else { 0 } - less;
        less = borrows.into();
    }
    let mut limbs = limbs.iter().rev().skip_while(|&&it| it == 0);
    _ = write!(text, ".{}", limbs.next().unwrap_or(&0));
    limbs.for_each(|limb| _ = write!(text, "{limb:017}"));
}

/// In dotted decimals. BoringSSL's function gives up on a component of more than 64 bits, like a UUID.
pub fn oid(object: &ASN1_OBJECT) -> Cow<'static, [u8]> {
    /// As in OpenSSL.
    const LONGEST: usize = 586;
    if object.der().len() > LONGEST {
        return UNSUPPORTED.into();
    }
    let mut text = Vec::new();
    for digits in object.der().split_inclusive(|&it| it < 0x80) {
        let small = (digits.len() <= 9)
            .then(|| (digits.iter()).fold(0, |value, &it| value << 7 | u64::from(it & 0x7f)));
        let mut less = 0;
        if text.is_empty() {
            let first = small.map_or(2, |it| (it / 40).min(2));
            text.push(b'0' + first as u8);
            less = first * 40;
        }
        match small {
            Some(component) => _ = write!(text, ".{}", component - less),
            None => write_large_component(digits, less, &mut text),
        }
    }
    text.into()
}

fn name_or_oid(
    object: &ASN1_OBJECT,
    name: impl Fn(c_int) -> Option<bun_core::CStrRef<'static>>,
) -> Cow<'static, [u8]> {
    match Some(object.nid()).filter(|&nid| nid != 0).and_then(name) {
        Some(name) => name.to_cstr().to_bytes().into(),
        None => oid(object),
    }
}

/// What the type of an attribute of a name goes by.
pub fn attribute_key(entry: &X509_NAME_ENTRY) -> Cow<'static, [u8]> {
    name_or_oid(entry.object(), OBJ_nid2sn)
}

/// `None` if it is not text. BoringSSL's function refuses a byte order mark, which its parser takes.
pub fn attribute_value(
    entry: &X509_NAME_ENTRY,
) -> Result<Option<(Cow<'_, [u8]>, Charset)>, AllocError> {
    const UTF8_STRING: c_int = 12;
    const UNIVERSAL_STRING: c_int = 28;
    const BMP_STRING: c_int = 30;
    fn utf8(
        code_points: impl ExactSizeIterator<Item = u32>,
    ) -> Result<(Cow<'static, [u8]>, Charset), AllocError> {
        let mut text = String::new();
        (text.try_reserve_exact(4 * code_points.len())).map_err(|_| AllocError)?;
        text.extend(
            code_points.map(|it| char::from_u32(it).unwrap_or(char::REPLACEMENT_CHARACTER)),
        );
        Ok((text.into_bytes().into(), Charset::Utf8))
    }
    Ok(Some(match entry.value() {
        (UTF8_STRING, text) => (text.into(), Charset::Utf8),
        (18..=20 | 22..=24 | 26, text) => (text.into(), Charset::Latin1),
        (UNIVERSAL_STRING, text) => {
            utf8((text.as_chunks().0.iter()).map(|&it| u32::from_be_bytes(it)))?
        }
        (BMP_STRING, text) => {
            utf8((text.as_chunks().0.iter()).map(|&it| u16::from_be_bytes(it).into()))?
        }
        _ => return Ok(None),
    }))
}

/// `X509_NAME_print_ex`, but for the object identifiers that it cuts or leaves out.
fn print_name<'a>(
    entries: impl Iterator<Item = &'a X509_NAME_ENTRY>,
    [within_set, between_sets]: [&[u8]; 2],
    flags: impl Fn(&X509_NAME_ENTRY) -> c_ulong,
) -> Option<BioBytes> {
    let (mut out, mut previous) = (BioBytes::new()?, None);
    for entry in entries {
        match previous.replace(entry.set()) {
            None => {}
            set if set == previous => out.append(within_set)?,
            Some(_) => out.append(between_sets)?,
        }
        out.append(&attribute_key(entry))?;
        out.append(b"=")?;
        entry.print_value(&mut out, flags(entry))?;
    }
    Some(out)
}

pub fn multiline(name: &X509_NAME) -> Option<BioBytes> {
    let _pop = MarkPopErrorOnReturn::enter();
    print_name(name.entries(), [b" + ", b"\n"], |_| {
        ASN1_STRFLGS_ESC_2253 | ASN1_STRFLGS_ESC_CTRL | ASN1_STRFLGS_UTF8_CONVERT
    })
}

/// `XN_FLAG_RFC2253`, but for the escapes that are left to JSON.
fn rfc2253_within_json(name: &X509_NAME) -> Option<BioBytes> {
    print_name(name.entries().rev(), [b"+", b","], |entry| {
        ASN1_STRFLGS_ESC_2253
            | ASN1_STRFLGS_UTF8_CONVERT
            | ASN1_STRFLGS_DUMP_DER
            | match entry.object().nid() {
                NID_undef => ASN1_STRFLGS_DUMP_ALL,
                _ => ASN1_STRFLGS_DUMP_UNKNOWN,
            }
    })
}

pub fn try_concat(parts: &[&[u8]]) -> Result<Vec<u8>, AllocError> {
    let mut all = Vec::new();
    try_append(&mut all, parts).map(|()| all)
}

fn try_append(out: &mut Vec<u8>, parts: &[&[u8]]) -> Result<(), AllocError> {
    (out.try_reserve(parts.iter().map(|it| it.len()).sum())).map_err(|_| AllocError)?;
    parts.iter().for_each(|it| out.extend_from_slice(it));
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Charset {
    Latin1,
    Utf8,
}

pub struct AltName<'a> {
    pub kind: &'static str,
    pub text: Cow<'a, [u8]>,
    pub charset: Charset,
}

impl<'a> AltName<'a> {
    /// `None` if it cannot be spelled out.
    fn of(name: &'a GENERAL_NAME) -> Result<Option<Self>, AllocError> {
        let unsupported = Cow::from(UNSUPPORTED);
        let (kind, text) = match name.value() {
            GeneralName::Dns(name) => ("DNS", name.into()),
            GeneralName::Email(name) => ("email", name.into()),
            GeneralName::Uri(name) => ("URI", name.into()),
            GeneralName::Directory(name) => {
                let text = rfc2253_within_json(name).map(|it| try_concat(&[&it]));
                return Ok(text.transpose()?.map(|text| Self {
                    kind: "DirName",
                    text: text.into(),
                    charset: Charset::Utf8,
                }));
            }
            GeneralName::RegisteredId(id) => ("Registered ID", oid(id)),
            GeneralName::Ip(octets) => ("IP Address", ip_address(octets).into_bytes().into()),
            GeneralName::Other => ("othername", unsupported),
            GeneralName::X400 => ("X400Name", unsupported),
            GeneralName::EdiParty => ("EdiPartyName", unsupported),
        };
        let charset = Charset::Latin1;
        Ok(Some(Self {
            kind,
            text,
            charset,
        }))
    }

    /// The text is a JSON string, if it could be taken for something else otherwise.
    fn print(&self, out: &mut Vec<u8>) -> Result<(), AllocError> {
        try_append(out, &[self.kind.as_bytes(), b":"])?;
        let is_printable =
            |byte| matches!(byte, b' '..=b'~') || (self.charset == Charset::Utf8 && byte >= 0x80);
        let is_safe = |&byte| is_printable(byte) && !matches!(byte, b'"' | b'\\' | b',' | b'\'');
        if self.text.iter().all(is_safe) {
            return try_append(out, &[&self.text]);
        }
        let escaped = self.text.iter().filter(|it| !is_safe(it)).count();
        (out.try_reserve(2 + self.text.len() + 5 * escaped)).map_err(|_| AllocError)?;
        out.push(b'"');
        for &byte in &*self.text {
            match byte {
                b'\\' | b'"' => out.extend_from_slice(&[b'\\', byte]),
                _ if byte != b',' && is_printable(byte) => out.push(byte),
                _ => _ = write!(out, "\\u00{byte:02x}"),
            }
        }
        out.push(b'"');
        Ok(())
    }
}

fn ip_address(octets: &[u8]) -> String {
    match *octets {
        [a, b, c, d] => format!("{a}.{b}.{c}.{d}"),
        _ if octets.len() == 16 => (octets.as_chunks().0.iter())
            .map(|&pair| format!("{:X}", u16::from_be_bytes(pair)))
            .collect::<Vec<_>>()
            .join(":"),
        _ => "<invalid>".into(),
    }
}

pub struct Malformed;

impl From<AllocError> for Malformed {
    fn from(_: AllocError) -> Self {
        Self
    }
}

pub fn subject_alt_name(certificate: &X509) -> Result<Option<Vec<u8>>, Malformed> {
    let _pop = MarkPopErrorOnReturn::enter();
    let names = match certificate.subject_alt_names() {
        SanLookup::Absent => return Ok(None),
        SanLookup::Invalid => return Err(Malformed),
        SanLookup::Names(names) => names,
    };
    let mut text = Vec::new();
    for name in names.iter() {
        if !text.is_empty() {
            try_append(&mut text, &[b", "])?;
        }
        AltName::of(name)?.ok_or(Malformed)?.print(&mut text)?;
    }
    Ok(Some(text))
}

/// `false` if there is no method, or if one cannot be spelled out.
pub fn for_each_access_method(
    certificate: &X509,
    mut each: impl FnMut(&[u8], AltName<'_>) -> Result<(), AllocError>,
) -> Result<bool, AllocError> {
    let _pop = MarkPopErrorOnReturn::enter();
    let (methods, mut has_any) = (certificate.info_access(), false);
    for (method, location) in methods.iter().flat_map(|it| it.iter()) {
        let Some(location) = AltName::of(location)? else {
            return Ok(false);
        };
        let name = |nid| OBJ_nid2ln(nid).or_else(|| OBJ_nid2sn(nid));
        each(&name_or_oid(method, name), location)?;
        has_any = true;
    }
    Ok(has_any)
}

/// A line for each method.
pub fn info_access(certificate: &X509) -> Result<Option<Vec<u8>>, AllocError> {
    let mut text = Vec::new();
    let has_any = for_each_access_method(certificate, |method, location| {
        try_append(&mut text, &[method, b" - "])?;
        location.print(&mut text)?;
        try_append(&mut text, &[b"\n"])
    })?;
    Ok(has_any.then_some(text))
}

/// Two digits for each byte.
pub fn serial_number(certificate: &X509) -> Option<OpensslBytes> {
    let _pop = MarkPopErrorOnReturn::enter();
    let mut hex = certificate.serial_number()?.to_hex()?;
    hex.make_ascii_uppercase();
    Some(hex)
}

/// Without a leading zero.
pub fn hex_digits(number: &BIGNUM) -> Option<Vec<u8>> {
    let hex = number.to_hex()?;
    let digits = match &*hex {
        [b'0', rest @ ..] if !rest.is_empty() => rest,
        digits => digits,
    };
    Some(digits.to_ascii_uppercase())
}

pub fn is_ca(certificate: &X509) -> bool {
    let _pop = MarkPopErrorOnReturn::enter();
    X509_check_ca(certificate) == 1 && X509_get_extension_flags(certificate) & EXFLAG_BCONS != 0
}

/// The name of an `X509_V_ERR_*`.
pub fn validation_error_code(error: i32) -> &'static str {
    match error {
        2 => "UNABLE_TO_GET_ISSUER_CERT",
        3 => "UNABLE_TO_GET_CRL",
        4 => "UNABLE_TO_DECRYPT_CERT_SIGNATURE",
        5 => "UNABLE_TO_DECRYPT_CRL_SIGNATURE",
        6 => "UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY",
        7 => "CERT_SIGNATURE_FAILURE",
        8 => "CRL_SIGNATURE_FAILURE",
        9 => "CERT_NOT_YET_VALID",
        10 => "CERT_HAS_EXPIRED",
        11 => "CRL_NOT_YET_VALID",
        12 => "CRL_HAS_EXPIRED",
        13 => "ERROR_IN_CERT_NOT_BEFORE_FIELD",
        14 => "ERROR_IN_CERT_NOT_AFTER_FIELD",
        15 => "ERROR_IN_CRL_LAST_UPDATE_FIELD",
        16 => "ERROR_IN_CRL_NEXT_UPDATE_FIELD",
        17 => "OUT_OF_MEM",
        18 => "DEPTH_ZERO_SELF_SIGNED_CERT",
        19 => "SELF_SIGNED_CERT_IN_CHAIN",
        20 => "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
        21 => "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
        22 => "CERT_CHAIN_TOO_LONG",
        23 => "CERT_REVOKED",
        24 => "INVALID_CA",
        25 => "PATH_LENGTH_EXCEEDED",
        26 => "INVALID_PURPOSE",
        27 => "CERT_UNTRUSTED",
        28 => "CERT_REJECTED",
        62 => "HOSTNAME_MISMATCH",
        _ => "UNSPECIFIED",
    }
}
