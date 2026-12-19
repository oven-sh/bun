//! Tags, strings, times, sequences and object identifiers of ASN.1.

use core::ffi::{c_char, c_int, c_long, c_ulong, c_void};
use core::ptr::null_mut;

use bun_core::CStrRef;

use crate::boringssl::{
    ASN1_STRING, NID_undef, OBJ_obj2nid, OPENSSL_sk_free_func, sk_iter, sk_pop_free_ex,
};
use crate::{ASN1_OBJECT, ASN1_STRING_to_UTF8, BIO, BioBytes, OpensslBytes};

pub const V_ASN1_CONSTRUCTED: c_int = 0x20;
pub const V_ASN1_INTEGER: c_int = 2;
const V_ASN1_BIT_STRING: c_int = 3;
const V_ASN1_OBJECT: c_int = 6;
pub const V_ASN1_SEQUENCE: c_int = 16;

pub const ASN1_STRFLGS_ESC_2253: c_ulong = 1;
pub const ASN1_STRFLGS_ESC_CTRL: c_ulong = 2;
pub const ASN1_STRFLGS_ESC_MSB: c_ulong = 4;
pub const ASN1_STRFLGS_UTF8_CONVERT: c_ulong = 0x10;

/// The fields of `ASN1_TYPE`.
#[repr(C)]
struct asn1_type_st {
    r#type: c_int,
    value: *const c_void,
}

bun_opaque::assert_ffi_layout!(asn1_type_st, 16, 8; r#type @ 0, value @ 8);

bun_opaque::opaque_handle! {
    /// `STACK_OF(ASN1_TYPE)`
    pub struct ASN1_SEQUENCE_ANY;
    /// A UTCTime or a GeneralizedTime.
    pub struct ASN1_TIME;
}

bun_opaque::owned_handle! {
    pub OwnedAsn1Sequence(ASN1_SEQUENCE_ANY) => free_asn1_sequence;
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
    fn ASN1_TYPE_free(value: *mut asn1_type_st);
    safe fn ASN1_TIME_print(bio: &BIO, time: &ASN1_TIME) -> c_int;
    safe fn ASN1_TIME_to_posix(time: &ASN1_TIME, out: &mut i64) -> c_int;
}

/// SAFETY: the caller gives up `sequence`.
unsafe fn free_asn1_sequence(sequence: *mut ASN1_SEQUENCE_ANY) {
    unsafe extern "C" fn free_element(_: OPENSSL_sk_free_func, element: *mut c_void) {
        // SAFETY: the stack owns its elements.
        unsafe { ASN1_TYPE_free(element.cast()) }
    }
    // SAFETY: forwarded. The last argument is only passed on to `free_element`.
    unsafe { sk_pop_free_ex(sequence.cast(), Some(free_element), None) }
}

type D2iFn<T, R> = unsafe extern "C" fn(*mut *mut T, &mut *const u8, c_long) -> R;

/// Leaves what follows the value in `der`.
///
/// SAFETY: `d2i` is a `d2i_*` function, and `R` owns its result.
pub(crate) unsafe fn parse_with_d2i<T, R>(der: &mut &[u8], d2i: D2iFn<T, Option<R>>) -> Option<R> {
    let len = c_long::try_from(der.len()).ok()?;
    let mut next = der.as_ptr();
    // SAFETY: it reads `len` bytes at most.
    let value = unsafe { d2i(null_mut(), &mut next, len)? };
    *der = &der[next.addr() - der.as_ptr().addr()..];
    Some(value)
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

    /// The DER contents, without tag and length.
    pub fn as_bytes(&self) -> &[u8] {
        // SAFETY: the object owns them.
        unsafe { bun_core::ffi::slice(OBJ_get0_data(self), OBJ_length(self)) }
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
        // SAFETY: it allocates the sequence, which `Self` frees.
        unsafe { parse_with_d2i(der, d2i_ASN1_SEQUENCE_ANY) }
    }
}

impl ASN1_SEQUENCE_ANY {
    /// `None` unless there are `N` elements.
    pub fn to_array<const N: usize>(&self) -> Option<[Asn1Value<'_>; N]> {
        // SAFETY: it is a stack that owns such elements.
        let mut elements = unsafe { sk_iter(self.as_mut_ptr().cast()) }.map(asn1_type_st::value);
        (elements.len() == N)
            .then(|| core::array::from_fn(|_| elements.next().unwrap_or(Asn1Value::Other)))
    }
}

impl asn1_type_st {
    fn value(&self) -> Asn1Value<'_> {
        // SAFETY: only BoringSSL makes one. The type tells what the value is, which it owns.
        unsafe {
            let bytes = || (*self.value.cast::<ASN1_STRING>()).as_bytes();
            match self.r#type {
                V_ASN1_SEQUENCE => Asn1Value::Sequence(bytes()),
                V_ASN1_OBJECT => Asn1Value::Object(&*self.value.cast()),
                V_ASN1_BIT_STRING => Asn1Value::BitString(bytes()),
                _ => Asn1Value::Other,
            }
        }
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
