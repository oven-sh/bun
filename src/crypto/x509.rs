//! Certificates, as Node.js prints them.

use std::borrow::Cow;
use std::io::Write;

use bun_alloc::AllocError;
use bun_boringssl::{Charset, print_alt_name};
use bun_boringssl_sys::{
    ASN1_OBJECT, ASN1_STRFLGS_ESC_2253, ASN1_STRFLGS_ESC_CTRL, ASN1_STRFLGS_ESC_MSB,
    ASN1_STRFLGS_UTF8_CONVERT, BIGNUM, BioBytes, ClearErrorOnReturn, ERR_LIB_PEM, ERR_PACK,
    ERR_get_error, ERR_peek_last_error, EXFLAG_BCONS, GeneralName, MarkPopErrorOnReturn,
    OBJ_nid2sn, OidFormat, OpensslBytes, OwnedX509, PEM_R_NO_START_LINE, SanLookup, X509,
    X509_NAME, X509_NAME_ENTRY, XN_FLAG_FN_SN, XN_FLAG_RFC2253, XN_FLAG_SEP_MULTILINE,
};
use bun_core::RacyBytes;
use bun_core::vec::{try_concat, try_extend_from_slices};

use crate::CryptoErrorStore;

const UNSUPPORTED: &[u8] = b"<unsupported>";

// They bound the text of an object identifier, and include the NUL. Node 26 has no bound.
const OID_BUFFER_SIZE: usize = 256;
const OBJECT_NAME_BUFFER_SIZE: usize = 80;
const SIGNATURE_ALGORITHM_OID_BUFFER_SIZE: usize = 128;

/// DER or PEM. Exact DER skips the PEM reader, and reports the error that the reader would have left.
pub fn parse(data: RacyBytes<'_>) -> Result<OwnedX509, CryptoErrorStore> {
    let _clear = ClearErrorOnReturn::new();
    let data = crate::skip_byte_order_mark(data);
    let der = crate::der::leading_sequence(data);
    let cert = match der.filter(|it| it.len() == data.len()) {
        Some(der) => OwnedX509::from_der(der).ok_or(ERR_PACK(ERR_LIB_PEM, PEM_R_NO_START_LINE)),
        None => (OwnedX509::from_pem(data).or_else(|| OwnedX509::from_der(der?)))
            .ok_or_else(ERR_get_error),
    };
    cert.map_err(CryptoErrorStore::from_primary_error)
}

#[derive(Debug, thiserror::Error)]
pub enum ParseCertificatesError {
    #[error("Failed to parse certificate")]
    Parse(CryptoErrorStore),
    #[error(transparent)]
    Alloc(#[from] AllocError),
}

/// Skips PEM blocks that are not certificates.
pub fn for_each_pem_certificate(
    pems: RacyBytes<'_>,
    f: impl FnMut(OwnedX509) -> Result<(), AllocError>,
) -> Result<(), ParseCertificatesError> {
    let _clear = ClearErrorOnReturn::new();
    (OwnedX509::iter_from_pem(pems).ok_or(AllocError)?).try_for_each(f)?;
    let error = ERR_peek_last_error();
    if error == 0 || error == ERR_PACK(ERR_LIB_PEM, PEM_R_NO_START_LINE) {
        return Ok(());
    }
    Err(ParseCertificatesError::Parse(
        CryptoErrorStore::from_primary_error(error),
    ))
}

/// In dotted decimals, truncated.
pub fn oid_to_text(object: &ASN1_OBJECT) -> Option<Vec<u8>> {
    (object.to_text(&mut [0; OID_BUFFER_SIZE], OidFormat::Dotted)).map(<[u8]>::to_vec)
}

/// `None` if it is too long.
pub fn signature_algorithm_oid(cert: &X509) -> Option<Vec<u8>> {
    let _pop = MarkPopErrorOnReturn::new();
    oid_to_text(cert.signature_algorithm())
        .filter(|it| it.len() < SIGNATURE_ALGORITHM_OID_BUFFER_SIZE)
}

/// Like `CN`, or the truncated object identifier if it has no name.
pub fn attribute_type_name(entry: &X509_NAME_ENTRY) -> Option<Cow<'static, [u8]>> {
    let object = entry.object();
    match object.nid().and_then(OBJ_nid2sn) {
        Some(name) => Some(name.to_cstr().to_bytes().into()),
        None => Some(
            object
                .to_text(&mut [0; OBJECT_NAME_BUFFER_SIZE], OidFormat::Dotted)?
                .to_vec()
                .into(),
        ),
    }
}

pub fn print_name_multiline(name: &X509_NAME) -> Option<BioBytes> {
    let _pop = MarkPopErrorOnReturn::new();
    name.print(
        ASN1_STRFLGS_ESC_2253
            | ASN1_STRFLGS_ESC_CTRL
            | ASN1_STRFLGS_UTF8_CONVERT
            | XN_FLAG_SEP_MULTILINE
            | XN_FLAG_FN_SN,
    )
}

/// Without the escapes that JSON quoting adds later.
fn print_name_rfc2253_within_json(name: &X509_NAME) -> Option<BioBytes> {
    name.print(XN_FLAG_RFC2253 & !ASN1_STRFLGS_ESC_MSB & !ASN1_STRFLGS_ESC_CTRL)
}

pub struct PrintableGeneralName<'a> {
    pub prefix: &'static str,
    pub text: Cow<'a, [u8]>,
    pub charset: Charset,
}

impl<'a> PrintableGeneralName<'a> {
    /// `None` if it cannot be printed.
    fn from_general_name(name: GeneralName<'a>) -> Result<Option<Self>, AllocError> {
        let unsupported = Cow::from(UNSUPPORTED);
        let (prefix, text) = match name {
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
            GeneralName::RegisteredId(id) => {
                ("Registered ID", oid_to_text(id).unwrap_or_default().into())
            }
            GeneralName::Ip(octets) => ("IP Address", ip_to_text(octets)),
            GeneralName::OtherName => ("othername", unsupported),
            GeneralName::X400 => ("X400Name", unsupported),
            GeneralName::EdiParty => ("EdiPartyName", unsupported),
        };
        Ok(Some(Self {
            prefix,
            text,
            charset: Charset::Latin1,
        }))
    }

    fn print(&self, out: &mut Vec<u8>) -> Result<(), AllocError> {
        try_extend_from_slices(out, &[self.prefix.as_bytes(), b":"])?;
        print_alt_name(&self.text, self.charset, |it| {
            try_extend_from_slices(out, &[it])
        })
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

/// One error for every failure, so that a host is never matched against a partial list.
#[derive(Debug, Clone, Copy, thiserror::Error)]
#[error("Failed to format subject alternative name")]
pub struct SubjectAltNameError;

impl From<AllocError> for SubjectAltNameError {
    fn from(_: AllocError) -> Self {
        Self
    }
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
            try_extend_from_slices(&mut text, &[b", "])?;
        }
        PrintableGeneralName::from_general_name(name)?
            .ok_or(SubjectAltNameError)?
            .print(&mut text)?;
    }
    Ok(Some(text))
}

/// `false` if there is no entry, or one cannot be printed.
pub fn for_each_info_access(
    cert: &X509,
    mut f: impl FnMut(&[u8], PrintableGeneralName<'_>) -> Result<(), AllocError>,
) -> Result<bool, AllocError> {
    let _pop = MarkPopErrorOnReturn::new();
    let info_access = cert.info_access();
    let mut has_any = false;
    for (method, location) in info_access.iter().flat_map(|it| it.iter()) {
        let Some(location) = PrintableGeneralName::from_general_name(location)? else {
            return Ok(false);
        };
        let mut buf = [0; OBJECT_NAME_BUFFER_SIZE];
        let method = method.to_text(&mut buf, OidFormat::NameOrDotted);
        f(method.unwrap_or_default(), location)?;
        has_any = true;
    }
    Ok(has_any)
}

pub fn print_info_access(cert: &X509) -> Result<Option<Vec<u8>>, AllocError> {
    let mut text = Vec::new();
    let has_printed = for_each_info_access(cert, |method, location| {
        try_extend_from_slices(&mut text, &[method, b" - "])?;
        location.print(&mut text)?;
        try_extend_from_slices(&mut text, &[b"\n"])
    })?;
    Ok(has_printed.then_some(text))
}

/// In upper case, as OpenSSL's `BN_bn2hex`.
pub fn serial_number_hex(cert: &X509) -> Option<OpensslBytes> {
    let _pop = MarkPopErrorOnReturn::new();
    let mut hex = cert.serial_number()?.to_hex()?;
    hex.make_ascii_uppercase();
    Some(hex)
}

/// As OpenSSL's `BN_print`: in upper case, without a leading zero.
pub fn print_bignum(number: &BIGNUM) -> Option<Vec<u8>> {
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
