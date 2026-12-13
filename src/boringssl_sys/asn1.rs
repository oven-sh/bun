//! Tags, strings and object identifiers of ASN.1.

use core::ffi::{c_int, c_ulong};

use bun_core::CStrRef;

use crate::boringssl::{NID_undef, OBJ_obj2nid};
use crate::{ASN1_OBJECT, asn1_string_st};

pub const V_ASN1_CONSTRUCTED: c_int = 0x20;
pub const V_ASN1_INTEGER: c_int = 2;
pub const V_ASN1_BIT_STRING: c_int = 3;
pub const V_ASN1_OBJECT: c_int = 6;
pub const V_ASN1_UTF8STRING: c_int = 12;
pub const V_ASN1_SEQUENCE: c_int = 16;
pub const V_ASN1_NUMERICSTRING: c_int = 18;
pub const V_ASN1_PRINTABLESTRING: c_int = 19;
pub const V_ASN1_T61STRING: c_int = 20;
pub const V_ASN1_IA5STRING: c_int = 22;
pub const V_ASN1_UTCTIME: c_int = 23;
pub const V_ASN1_GENERALIZEDTIME: c_int = 24;
pub const V_ASN1_VISIBLESTRING: c_int = 26;
pub const V_ASN1_UNIVERSALSTRING: c_int = 28;
pub const V_ASN1_BMPSTRING: c_int = 30;

pub const ASN1_STRFLGS_ESC_2253: c_ulong = 1;
pub const ASN1_STRFLGS_ESC_CTRL: c_ulong = 2;
pub const ASN1_STRFLGS_UTF8_CONVERT: c_ulong = 0x10;
pub const ASN1_STRFLGS_DUMP_ALL: c_ulong = 0x80;
pub const ASN1_STRFLGS_DUMP_UNKNOWN: c_ulong = 0x100;
pub const ASN1_STRFLGS_DUMP_DER: c_ulong = 0x200;

unsafe extern "C" {
    pub safe fn OBJ_nid2sn(nid: c_int) -> Option<CStrRef<'static>>;
    pub safe fn OBJ_nid2ln(nid: c_int) -> Option<CStrRef<'static>>;
    safe fn OBJ_sn2nid(short_name: CStrRef<'_>) -> c_int;
    safe fn OBJ_get0_data(obj: &ASN1_OBJECT) -> *const u8;
    safe fn OBJ_length(obj: &ASN1_OBJECT) -> usize;
}

pub(crate) fn unless_undefined(nid: c_int) -> Option<c_int> {
    (nid != NID_undef).then_some(nid)
}

/// `OBJ_sn2nid`
pub fn nid_by_short_name(name: CStrRef<'_>) -> Option<c_int> {
    unless_undefined(OBJ_sn2nid(name))
}

impl ASN1_OBJECT {
    pub fn nid(&self) -> Option<c_int> {
        // SAFETY: it only reads the object.
        unless_undefined(unsafe { OBJ_obj2nid(self) })
    }

    /// Of the DER, without the tag and the length.
    pub fn contents(&self) -> &[u8] {
        // SAFETY: the object owns them.
        unsafe { bun_core::ffi::slice(OBJ_get0_data(self), OBJ_length(self)) }
    }
}

impl asn1_string_st {
    pub(crate) fn bytes(&self) -> &[u8] {
        // SAFETY: only BoringSSL makes one, and it owns that many bytes.
        unsafe { bun_core::ffi::slice(self.data, self.length as usize) }
    }
}
