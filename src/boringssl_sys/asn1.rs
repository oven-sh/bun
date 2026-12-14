//! Tags, strings and object identifiers of ASN.1.

use core::ffi::{c_char, c_int, c_long, c_ulong, c_void};
use core::ptr::null_mut;

use bun_core::CStrRef;

use crate::boringssl::{
    NID_undef, OBJ_obj2nid, OPENSSL_sk_free_func, sk_num, sk_pop_free_ex, sk_value,
};
use crate::{ASN1_OBJECT, asn1_string_st};

pub const V_ASN1_CONSTRUCTED: c_int = 0x20;
pub const V_ASN1_INTEGER: c_int = 2;
const V_ASN1_BIT_STRING: c_int = 3;
const V_ASN1_OBJECT: c_int = 6;
pub const V_ASN1_SEQUENCE: c_int = 16;

pub const ASN1_STRFLGS_ESC_2253: c_ulong = 1;
pub const ASN1_STRFLGS_ESC_CTRL: c_ulong = 2;
pub const ASN1_STRFLGS_ESC_MSB: c_ulong = 4;
pub const ASN1_STRFLGS_UTF8_CONVERT: c_ulong = 0x10;

#[repr(C)]
struct ASN1_TYPE {
    r#type: c_int,
    value: *const c_void,
}

bun_opaque::assert_ffi_layout!(ASN1_TYPE, 16, 8; r#type @ 0, value @ 8);

bun_opaque::opaque_handle! {
    /// `STACK_OF(ASN1_TYPE)`
    pub struct ASN1_SEQUENCE_ANY;
}

bun_opaque::owned_handle! {
    pub OwnedAsn1Sequence(ASN1_SEQUENCE_ANY) => sk_ASN1_TYPE_pop_free;
}

unsafe extern "C" {
    pub safe fn OBJ_nid2sn(nid: c_int) -> Option<CStrRef<'static>>;
    pub safe fn OBJ_nid2ln(nid: c_int) -> Option<CStrRef<'static>>;
    safe fn OBJ_sn2nid(short_name: CStrRef<'_>) -> c_int;
    safe fn OBJ_get0_data(obj: &ASN1_OBJECT) -> *const u8;
    safe fn OBJ_length(obj: &ASN1_OBJECT) -> usize;
    fn OBJ_obj2txt(
        out: *mut c_char,
        out_len: c_int,
        obj: &ASN1_OBJECT,
        always_return_oid: c_int,
    ) -> c_int;
    fn d2i_ASN1_SEQUENCE_ANY(
        out: *mut *mut ASN1_SEQUENCE_ANY,
        inp: &mut *const u8,
        len: c_long,
    ) -> Option<OwnedAsn1Sequence>;
    fn ASN1_TYPE_free(value: *mut ASN1_TYPE);
}

/// SAFETY: the caller gives up `sequence`.
unsafe fn sk_ASN1_TYPE_pop_free(sequence: *mut ASN1_SEQUENCE_ANY) {
    unsafe extern "C" fn free_element(_: OPENSSL_sk_free_func, element: *mut c_void) {
        // SAFETY: the stack owns its elements.
        unsafe { ASN1_TYPE_free(element.cast()) }
    }
    // SAFETY: forwarded. The last argument is only passed on to `free_element`.
    unsafe { sk_pop_free_ex(sequence.cast(), Some(free_element), None) }
}

pub(crate) fn checked_nid(nid: c_int) -> Option<c_int> {
    (nid != NID_undef).then_some(nid)
}

/// `OBJ_sn2nid`
pub fn nid_by_short_name(name: CStrRef<'_>) -> Option<c_int> {
    checked_nid(OBJ_sn2nid(name))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ObjectFormat {
    /// Dotted decimals.
    Oid,
    NameOrOid,
}

impl ASN1_OBJECT {
    pub fn nid(&self) -> Option<c_int> {
        // SAFETY: it only reads the object.
        checked_nid(unsafe { OBJ_obj2nid(self) })
    }

    /// The DER contents, without tag and length.
    pub fn as_bytes(&self) -> &[u8] {
        // SAFETY: the object owns them.
        unsafe { bun_core::ffi::slice(OBJ_get0_data(self), OBJ_length(self)) }
    }

    /// `OBJ_obj2txt`, which truncates the text to `buf.len() - 1` bytes.
    pub fn to_text<'a>(&self, buf: &'a mut [u8], format: ObjectFormat) -> Option<&'a [u8]> {
        let capacity = c_int::try_from(buf.len()).ok()?;
        let always_return_oid = c_int::from(format == ObjectFormat::Oid);
        // SAFETY: it writes `capacity` bytes at most.
        let len =
            unsafe { OBJ_obj2txt(buf.as_mut_ptr().cast(), capacity, self, always_return_oid) };
        Some(&buf[..usize::try_from(len).ok()?.min(buf.len().saturating_sub(1))])
    }
}

pub enum Asn1Value<'a> {
    /// The whole element, with tag and length.
    Sequence(&'a [u8]),
    Object(&'a ASN1_OBJECT),
    BitString(&'a [u8]),
    Other,
}

impl OwnedAsn1Sequence {
    /// `d2i_ASN1_SEQUENCE_ANY`. Leaves what follows the sequence in `der`.
    pub fn parse(der: &mut &[u8]) -> Option<Self> {
        let len = c_long::try_from(der.len()).ok()?;
        let mut next = der.as_ptr();
        // SAFETY: BoringSSL reads `len` bytes at most.
        let sequence = unsafe { d2i_ASN1_SEQUENCE_ANY(null_mut(), &mut next, len)? };
        *der = &der[next.addr() - der.as_ptr().addr()..];
        Some(sequence)
    }
}

impl ASN1_SEQUENCE_ANY {
    /// `None` unless there are `N` elements.
    pub fn elements<const N: usize>(&self) -> Option<[Asn1Value<'_>; N]> {
        let stack = self.as_mut_ptr().cast();
        // SAFETY: it is a stack that owns such elements, whose type tells what the value is.
        unsafe {
            (sk_num(stack) == N).then(|| {
                core::array::from_fn(|index| {
                    let element = &*sk_value(stack, index).cast::<ASN1_TYPE>();
                    let bytes = || (*element.value.cast::<asn1_string_st>()).as_bytes();
                    match element.r#type {
                        V_ASN1_SEQUENCE => Asn1Value::Sequence(bytes()),
                        V_ASN1_OBJECT => Asn1Value::Object(&*element.value.cast()),
                        V_ASN1_BIT_STRING => Asn1Value::BitString(bytes()),
                        _ => Asn1Value::Other,
                    }
                })
            })
        }
    }
}

impl asn1_string_st {
    pub(crate) fn as_bytes(&self) -> &[u8] {
        // SAFETY: only BoringSSL makes one, and it owns that many bytes.
        unsafe { bun_core::ffi::slice(self.data, self.length as usize) }
    }
}
