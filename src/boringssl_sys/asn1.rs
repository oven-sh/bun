//! Tags, strings, times and object identifiers of ASN.1.

use core::ffi::{c_char, c_int, c_ulong};
use core::ptr::null_mut;

use bun_core::CStrRef;

use crate::boringssl::{ASN1_STRING, NID_undef, OBJ_obj2nid};
use crate::{ASN1_OBJECT, ASN1_STRING_to_UTF8, BIO, BioBytes, OpensslBytes};

pub const V_ASN1_CONSTRUCTED: c_int = 0x20;
pub const V_ASN1_INTEGER: c_int = 2;
pub const V_ASN1_SEQUENCE: c_int = 16;

pub const ASN1_STRFLGS_ESC_2253: c_ulong = 1;
pub const ASN1_STRFLGS_ESC_CTRL: c_ulong = 2;
pub const ASN1_STRFLGS_ESC_MSB: c_ulong = 4;
pub const ASN1_STRFLGS_UTF8_CONVERT: c_ulong = 0x10;

bun_opaque::opaque_handle! {
    /// A UTCTime or a GeneralizedTime.
    pub struct ASN1_TIME;
}

unsafe extern "C" {
    pub safe fn OBJ_nid2sn(nid: c_int) -> Option<CStrRef<'static>>;
    pub safe fn OBJ_nid2ln(nid: c_int) -> Option<CStrRef<'static>>;
    safe fn OBJ_sn2nid(short_name: CStrRef<'_>) -> c_int;
    fn OBJ_obj2txt(
        out: *mut c_char,
        out_len: c_int,
        obj: &ASN1_OBJECT,
        always_return_oid: c_int,
    ) -> c_int;
    safe fn ASN1_TIME_print(bio: &BIO, time: &ASN1_TIME) -> c_int;
    safe fn ASN1_TIME_to_posix(time: &ASN1_TIME, out: &mut i64) -> c_int;
}

pub(crate) fn unless_undef(nid: c_int) -> Option<c_int> {
    (nid != NID_undef).then_some(nid)
}

pub fn sn2nid(name: CStrRef<'_>) -> Option<c_int> {
    unless_undef(OBJ_sn2nid(name))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum OidFormat {
    Dotted,
    NameOrDotted,
}

impl ASN1_OBJECT {
    pub fn nid(&self) -> Option<c_int> {
        // SAFETY: it only reads the object.
        unless_undef(unsafe { OBJ_obj2nid(self) })
    }

    /// `OBJ_obj2txt`, which truncates the text to `buf.len() - 1` bytes.
    pub fn to_text<'a>(&self, buf: &'a mut [u8], format: OidFormat) -> Option<&'a [u8]> {
        let capacity = c_int::try_from(buf.len()).ok()?;
        let always_return_oid = c_int::from(format == OidFormat::Dotted);
        // SAFETY: it writes `capacity` bytes at most.
        let len =
            unsafe { OBJ_obj2txt(buf.as_mut_ptr().cast(), capacity, self, always_return_oid) };
        (len >= 0).then(|| bun_core::slice_to_nul(buf))
    }
}

impl ASN1_TIME {
    /// `ASN1_TIME_print`, which prints `Bad time value` if it fails.
    pub fn print(&self) -> Option<BioBytes> {
        BioBytes::try_new_with(|bio| {
            ASN1_TIME_print(bio, self);
            true
        })
    }

    pub fn to_posix(&self) -> Option<i64> {
        let mut seconds = 0;
        (ASN1_TIME_to_posix(self, &mut seconds) == 1).then_some(seconds)
    }
}

impl ASN1_STRING {
    pub(crate) fn as_bytes(&self) -> &[u8] {
        // SAFETY: only BoringSSL makes one, and it owns that many bytes.
        unsafe { bun_core::ffi::slice(self.data, self.length as usize) }
    }

    pub(crate) fn to_utf8(&self) -> Option<OpensslBytes> {
        let mut utf8 = null_mut();
        // SAFETY: it allocates `len` bytes, or leaves `utf8` as it is.
        unsafe {
            let len = ASN1_STRING_to_UTF8(&raw mut utf8, self);
            OpensslBytes::from_raw(utf8, len as usize)
        }
    }
}
