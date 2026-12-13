//! Certificates, as Node.js prints them.

use core::ffi::{c_int, c_ulong};
use std::borrow::Cow;
use std::io::Write;

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    ASN1_OBJECT, ASN1_STRFLGS_DUMP_ALL, ASN1_STRFLGS_DUMP_DER, ASN1_STRFLGS_DUMP_UNKNOWN,
    ASN1_STRFLGS_ESC_2253, ASN1_STRFLGS_ESC_CTRL, ASN1_STRFLGS_UTF8_CONVERT, BIGNUM, BioBytes,
    ClearErrorOnReturn, ERR_LIB_PEM, ERR_PACK, ERR_get_error, ERR_peek_last_error, EXFLAG_BCONS,
    GENERAL_NAME, GeneralName, MarkPopErrorOnReturn, MemBio, OBJ_nid2ln, OBJ_nid2sn, OpensslBytes,
    OwnedX509, PEM_R_NO_START_LINE, SanLookup, V_ASN1_BMPSTRING, V_ASN1_GENERALIZEDTIME,
    V_ASN1_IA5STRING, V_ASN1_NUMERICSTRING, V_ASN1_PRINTABLESTRING, V_ASN1_T61STRING,
    V_ASN1_UNIVERSALSTRING, V_ASN1_UTCTIME, V_ASN1_UTF8STRING, V_ASN1_VISIBLESTRING, X509,
    X509_NAME, X509_NAME_ENTRY,
};
use bun_core::RacyBytes;
use bun_core::vec::{try_concat, try_extend};

use crate::{ErrorQueue, ParseCertificatesError, SubjectAltNameError};

const UNSUPPORTED: &[u8] = b"<unsupported>";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Charset {
    Latin1,
    Utf8,
}

/// DER or PEM.
pub fn parse(data: RacyBytes<'_>) -> Result<OwnedX509, ErrorQueue> {
    let _clear = ClearErrorOnReturn::new();
    let data = crate::without_utf8_bom(data);
    let der = crate::der::first_sequence(data);
    let cert = match der.filter(|it| it.len() == data.len()) {
        Some(der) => OwnedX509::from_der(der).ok_or(ERR_PACK(ERR_LIB_PEM, PEM_R_NO_START_LINE)),
        None => (OwnedX509::from_pem(data).or_else(|| OwnedX509::from_der(der?)))
            .ok_or_else(ERR_get_error),
    };
    cert.map_err(ErrorQueue::from_packed_error)
}

/// Skips PEM blocks that are not certificates.
pub fn parse_all(
    pems: RacyBytes<'_>,
    f: impl FnMut(OwnedX509) -> Result<(), AllocError>,
) -> Result<(), ParseCertificatesError> {
    let _clear = ClearErrorOnReturn::new();
    OwnedX509::iter_from_pem(MemBio::new(pems).ok_or(AllocError)?).try_for_each(f)?;
    let error = ERR_peek_last_error();
    if error == 0 || error == ERR_PACK(ERR_LIB_PEM, PEM_R_NO_START_LINE) {
        return Ok(());
    }
    Err(ParseCertificatesError::Openssl(
        ErrorQueue::from_packed_error(error),
    ))
}

/// `digits` are base 128. Takes quadratic time.
fn write_large_component(digits: &[u8], mut offset: u64, text: &mut Vec<u8>) {
    /// The largest power of 10 with `BASE * 128 <= u64::MAX`.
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
        let borrow = *limb < offset;
        *limb = *limb + if borrow { BASE } else { 0 } - offset;
        offset = borrow.into();
    }
    let mut limbs = limbs.iter().rev().skip_while(|&&it| it == 0);
    _ = write!(text, ".{}", limbs.next().unwrap_or(&0));
    limbs.for_each(|limb| _ = write!(text, "{limb:017}"));
}

/// In dotted decimals. `OBJ_obj2txt` gives up on a component of more than 64 bits, like a UUID.
pub fn oid_to_text(object: &ASN1_OBJECT) -> Cow<'static, [u8]> {
    /// OpenSSL's limit: 128 components of 32 bits (RFC 2578, 3.5).
    const MAX_LENGTH: usize = (128 * 32usize).div_ceil(7);
    const MAX_DIGITS_IN_U64: usize = 64 / 7;
    if object.as_bytes().len() > MAX_LENGTH {
        return UNSUPPORTED.into();
    }
    let mut text = Vec::new();
    for digits in object.as_bytes().split_inclusive(|&it| it < 0x80) {
        let value = (digits.len() <= MAX_DIGITS_IN_U64)
            .then(|| (digits.iter()).fold(0, |acc, &it| acc << 7 | u64::from(it & 0x7f)));
        let mut offset = 0;
        // The first two components share their digits (X.690, 8.19.4).
        if text.is_empty() {
            let first = value.map_or(2, |it| (it / 40).min(2));
            text.push(b'0' + first as u8);
            offset = first * 40;
        }
        match value {
            Some(component) => _ = write!(text, ".{}", component - offset),
            None => write_large_component(digits, offset, &mut text),
        }
    }
    text.into()
}

fn name_or_oid(
    object: &ASN1_OBJECT,
    nid_to_name: impl Fn(c_int) -> Option<bun_core::CStrRef<'static>>,
) -> Cow<'static, [u8]> {
    match object.nid().and_then(nid_to_name) {
        Some(name) => name.to_cstr().to_bytes().into(),
        None => oid_to_text(object),
    }
}

/// Like `CN`, or the object identifier if it has no name.
pub fn attribute_type(entry: &X509_NAME_ENTRY) -> Cow<'static, [u8]> {
    name_or_oid(entry.object(), OBJ_nid2sn)
}

/// `None` if it is not text. `ASN1_STRING_to_UTF8` refuses a byte order mark, which the parser takes.
pub fn attribute_value(
    entry: &X509_NAME_ENTRY,
) -> Result<Option<(Cow<'_, [u8]>, Charset)>, AllocError> {
    fn encode_utf8(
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
        (V_ASN1_UTF8STRING, text) => (text.into(), Charset::Utf8),
        (
            V_ASN1_NUMERICSTRING
            | V_ASN1_PRINTABLESTRING
            | V_ASN1_T61STRING
            | V_ASN1_IA5STRING
            | V_ASN1_UTCTIME
            | V_ASN1_GENERALIZEDTIME
            | V_ASN1_VISIBLESTRING,
            text,
        ) => (text.into(), Charset::Latin1),
        (V_ASN1_UNIVERSALSTRING, text) => {
            encode_utf8((text.as_chunks().0.iter()).map(|&it| u32::from_be_bytes(it)))?
        }
        (V_ASN1_BMPSTRING, text) => {
            encode_utf8((text.as_chunks().0.iter()).map(|&it| u16::from_be_bytes(it).into()))?
        }
        _ => return Ok(None),
    }))
}

/// `X509_NAME_print_ex`, without truncating or omitting long OIDs.
fn print_name<'a>(
    entries: impl Iterator<Item = &'a X509_NAME_ENTRY>,
    multi_value_separator: &[u8],
    rdn_separator: &[u8],
    flags: impl Fn(&X509_NAME_ENTRY) -> c_ulong,
) -> Option<BioBytes> {
    let mut out = BioBytes::new()?;
    let mut previous = None;
    for entry in entries {
        let rdn = entry.rdn_index();
        match previous.replace(rdn) {
            None => {}
            Some(previous) if previous == rdn => out.append(multi_value_separator)?,
            Some(_) => out.append(rdn_separator)?,
        }
        out.append(&attribute_type(entry))?;
        out.append(b"=")?;
        entry.print_value(&mut out, flags(entry))?;
    }
    Some(out)
}

pub fn print_name_multiline(name: &X509_NAME) -> Option<BioBytes> {
    let _pop = MarkPopErrorOnReturn::new();
    print_name(name.entries(), b" + ", b"\n", |_| {
        ASN1_STRFLGS_ESC_2253 | ASN1_STRFLGS_ESC_CTRL | ASN1_STRFLGS_UTF8_CONVERT
    })
}

/// `XN_FLAG_RFC2253` minus the escapes that JSON quoting adds later.
fn print_name_rfc2253_within_json(name: &X509_NAME) -> Option<BioBytes> {
    print_name(name.entries().rev(), b"+", b",", |entry| {
        ASN1_STRFLGS_ESC_2253
            | ASN1_STRFLGS_UTF8_CONVERT
            | ASN1_STRFLGS_DUMP_DER
            | match entry.object().nid() {
                None => ASN1_STRFLGS_DUMP_ALL,
                Some(_) => ASN1_STRFLGS_DUMP_UNKNOWN,
            }
    })
}

pub struct AltName<'a> {
    pub prefix: &'static str,
    pub text: Cow<'a, [u8]>,
    pub charset: Charset,
}

impl<'a> AltName<'a> {
    /// `None` if it cannot be printed.
    fn from_general_name(name: &'a GENERAL_NAME) -> Result<Option<Self>, AllocError> {
        let unsupported = Cow::from(UNSUPPORTED);
        let (prefix, text) = match name.value() {
            GeneralName::Dns(name) => ("DNS", name.into()),
            GeneralName::Email(name) => ("email", name.into()),
            GeneralName::Uri(name) => ("URI", name.into()),
            GeneralName::Directory(name) => {
                let text = print_name_rfc2253_within_json(name).map(|it| try_concat(&[&it]));
                return Ok(text.transpose()?.map(|text| Self {
                    prefix: "DirName",
                    text: text.into(),
                    charset: Charset::Utf8,
                }));
            }
            GeneralName::RegisteredId(id) => ("Registered ID", oid_to_text(id)),
            GeneralName::Ip(octets) => ("IP Address", ip_to_text(octets)),
            GeneralName::OtherName => ("othername", unsupported),
            GeneralName::X400 => ("X400Name", unsupported),
            GeneralName::EdiParty => ("EdiPartyName", unsupported),
        };
        let charset = Charset::Latin1;
        Ok(Some(Self {
            prefix,
            text,
            charset,
        }))
    }

    /// JSON-quotes the text if it has unsafe characters.
    fn print(&self, out: &mut Vec<u8>) -> Result<(), AllocError> {
        try_extend(out, &[self.prefix.as_bytes(), b":"])?;
        let is_printable =
            |byte| matches!(byte, b' '..=b'~') || (self.charset == Charset::Utf8 && byte >= 0x80);
        let is_safe = |&byte| is_printable(byte) && !matches!(byte, b'"' | b'\\' | b',' | b'\'');
        if self.text.iter().all(is_safe) {
            return try_extend(out, &[&self.text]);
        }
        let escaped_count = self.text.iter().filter(|it| !is_safe(it)).count();
        (out.try_reserve(2 + self.text.len() + 5 * escaped_count)).map_err(|_| AllocError)?;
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

fn ip_to_text(octets: &[u8]) -> Cow<'static, [u8]> {
    let mut text = Vec::new();
    if let [a, b, c, d] = octets {
        _ = write!(text, "{a}.{b}.{c}.{d}");
    } else if let Some(octets) = octets.as_array::<16>() {
        for (index, &pair) in octets.as_chunks().0.iter().enumerate() {
            let separator = if index == 0 { "" } else { ":" };
            _ = write!(text, "{separator}{:X}", u16::from_be_bytes(pair));
        }
    } else {
        return b"<invalid>".into();
    }
    text.into()
}

pub fn print_subject_alt_name(cert: &X509) -> Result<Option<Vec<u8>>, SubjectAltNameError> {
    let _pop = MarkPopErrorOnReturn::new();
    let names = match cert.subject_alt_names() {
        SanLookup::Absent => return Ok(None),
        SanLookup::Invalid => return Err(SubjectAltNameError),
        SanLookup::Names(names) => names,
    };
    let mut text = Vec::new();
    for name in names.iter() {
        if !text.is_empty() {
            try_extend(&mut text, &[b", "])?;
        }
        AltName::from_general_name(name)?
            .ok_or(SubjectAltNameError)?
            .print(&mut text)?;
    }
    Ok(Some(text))
}

/// `false` if there is no entry, or one cannot be printed.
pub fn for_each_info_access(
    cert: &X509,
    mut f: impl FnMut(&[u8], AltName<'_>) -> Result<(), AllocError>,
) -> Result<bool, AllocError> {
    let _pop = MarkPopErrorOnReturn::new();
    let info_access = cert.info_access();
    let mut has_any = false;
    for (method, location) in info_access.iter().flat_map(|it| it.iter()) {
        let Some(location) = AltName::from_general_name(location)? else {
            return Ok(false);
        };
        let nid_to_name = |nid| OBJ_nid2ln(nid).or_else(|| OBJ_nid2sn(nid));
        f(&name_or_oid(method, nid_to_name), location)?;
        has_any = true;
    }
    Ok(has_any)
}

pub fn print_info_access(cert: &X509) -> Result<Option<Vec<u8>>, AllocError> {
    let mut text = Vec::new();
    let ok = for_each_info_access(cert, |method, location| {
        try_extend(&mut text, &[method, b" - "])?;
        location.print(&mut text)?;
        try_extend(&mut text, &[b"\n"])
    })?;
    Ok(ok.then_some(text))
}

/// Two digits for each byte.
pub fn serial_number_hex(cert: &X509) -> Option<OpensslBytes> {
    let _pop = MarkPopErrorOnReturn::new();
    let mut hex = cert.serial_number()?.to_hex()?;
    hex.make_ascii_uppercase();
    Some(hex)
}

/// Without a leading zero.
pub fn to_minimal_hex(number: &BIGNUM) -> Option<Vec<u8>> {
    let hex = number.to_hex()?;
    let digits = match &*hex {
        [b'0', rest @ ..] if !rest.is_empty() => rest,
        digits => digits,
    };
    Some(digits.to_ascii_uppercase())
}

/// BoringSSL also answers 1 for a v1 root, where OpenSSL answers 3.
pub fn is_ca(cert: &X509) -> bool {
    let _pop = MarkPopErrorOnReturn::new();
    cert.check_ca() && cert.extension_flags() & EXFLAG_BCONS != 0
}
