// Derived from WebKit. The copyright notices and the licenses are in src/webcrypto/lib.rs.

//! BoringSSL's parser for a `SEQUENCE` of anything.

use core::ffi::{c_int, c_long, c_void};
use core::ptr::null_mut;

use bun_core::ffi;

const V_ASN1_BIT_STRING: c_int = 3;
const V_ASN1_OBJECT: c_int = 6;
const V_ASN1_SEQUENCE: c_int = 16;

bun_opaque::opaque_handle! {
    pub struct Elements;
}

bun_opaque::owned_handle! {
    pub Sequence(Elements) => free_sequence;
}

/// `ASN1_TYPE`. boringssl_assertions.cpp asserts the layout.
#[repr(C)]
struct Any {
    tag: c_int,
    /// A union, which is this pointer for the tags above.
    value: *const c_void,
}

unsafe extern "C" {
    fn d2i_ASN1_SEQUENCE_ANY(
        out: *mut c_void,
        input: &mut *const u8,
        len: c_long,
    ) -> Option<Sequence>;
    safe fn OPENSSL_sk_num(elements: &Elements) -> usize;
    safe fn OPENSSL_sk_value(elements: &Elements, index: usize) -> *mut Any;
    fn OPENSSL_sk_free(elements: *mut Elements);
    fn ASN1_TYPE_free(any: *mut Any);
    fn ASN1_STRING_get0_data(string: *const c_void) -> *const u8;
    fn ASN1_STRING_length(string: *const c_void) -> c_int;
    fn OBJ_get0_data(object: *const c_void) -> *const u8;
    fn OBJ_length(object: *const c_void) -> usize;
}

unsafe fn free_sequence(elements: *mut Elements) {
    // SAFETY: the caller owns the list, which owns what is in it.
    unsafe {
        for index in 0..OPENSSL_sk_num(&*elements) {
            ASN1_TYPE_free(OPENSSL_sk_value(&*elements, index));
        }
        OPENSSL_sk_free(elements);
    }
}

pub enum Element<'a> {
    /// With its header, for [`Sequence::parse`].
    Sequence(&'a [u8]),
    ObjectIdentifier(&'a [u8]),
    BitString(&'a [u8]),
    Other,
}

impl Sequence {
    /// All of `input`.
    pub fn parse(input: &[u8]) -> Option<Self> {
        let (mut next, len) = (input.as_ptr(), input.len().try_into().ok()?);
        // SAFETY: a slice.
        let sequence = unsafe { d2i_ASN1_SEQUENCE_ANY(null_mut(), &mut next, len) }?;
        (next == input.as_ptr_range().end).then_some(sequence)
    }

    /// `None` unless there are exactly two.
    pub fn as_pair(&self) -> Option<[Element<'_>; 2]> {
        if OPENSSL_sk_num(self) != 2 {
            return None;
        }
        // SAFETY: both exist, `self` owns their bytes, and the tag says what the union is.
        Some([0, 1].map(|index| unsafe {
            let any = OPENSSL_sk_value(self, index);
            let string =
                |it| ffi::slice(ASN1_STRING_get0_data(it), ASN1_STRING_length(it) as usize);
            let object = |it| ffi::slice(OBJ_get0_data(it), OBJ_length(it));
            match (*any).tag {
                V_ASN1_SEQUENCE => Element::Sequence(string((*any).value)),
                V_ASN1_BIT_STRING => Element::BitString(string((*any).value)),
                V_ASN1_OBJECT => Element::ObjectIdentifier(object((*any).value)),
                _ => Element::Other,
            }
        }))
    }
}
