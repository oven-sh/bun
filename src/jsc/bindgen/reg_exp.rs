use core::marker::PhantomData;

use bun_collections::smallvec::SmallVec;
use bun_core::{EncodedSlice, String};

use super::{Error, InvariantLifetime, JsHandle, JsHeap, JsLocal, Maybe, NotSend, Result};
use crate::regular_expression::Flags;
use crate::{JSGlobalObject, JSString, JSValue};

/// A `JSC::RegExp`, the compiled pattern behind a `RegExp` object, held by a host call. It is a cell, but no JS value.
#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct JsRegExp<'a>(JSValue, InvariantLifetime<'a>, NotSend);

// SAFETY: `repr(transparent)`.
unsafe impl JsHandle for JsRegExp<'_> {}

/// Where each group starts and ends, in code units. The start of one that took no part is negative.
pub type Captures = SmallVec<[[i32; 2]; 8]>;

unsafe extern "C" {
    safe fn JSC__RegExp__create(global: &JSGlobalObject, pattern: &String, flags: u8) -> JSValue;
    fn JSC__RegExp__test(
        reg_exp: JSValue,
        global: &JSGlobalObject,
        input: &EncodedSlice<'_>,
    ) -> bool;
    fn JSC__RegExp__exec(
        reg_exp: JSValue,
        global: &JSGlobalObject,
        input: &EncodedSlice<'_>,
        count: &mut u32,
    ) -> *const [i32; 2];
}

impl<'a> JsHeap<'a> {
    /// `None` if `pattern` is not valid.
    #[inline]
    pub fn create_reg_exp(&self, pattern: &String, flags: &[Flags]) -> Option<JsRegExp<'a>> {
        let flags = flags.iter().fold(0, |all, &flag| all | flag as u8);
        let reg_exp = JSC__RegExp__create(self.global_object(), pattern, flags);
        (!reg_exp.is_empty()).then_some(JsRegExp(reg_exp, PhantomData, PhantomData))
    }
}

/// `input` is Latin-1 or UTF-16.
impl<'a> JsRegExp<'a> {
    /// Whether it matches, with code that records no groups.
    #[inline]
    pub fn test(self, heap: &JsHeap<'a>, input: EncodedSlice<'_>) -> Result<'a, bool> {
        let global = heap.global_object();
        // SAFETY: `self` is a `JSC::RegExp`.
        crate::call_check_slow(global, || unsafe {
            JSC__RegExp__test(self.0, global, &input)
        })
        .map_err(Error::pending)
    }

    /// Whether it matches. If so, its groups are appended to `captures`.
    #[inline]
    pub fn exec(
        self,
        heap: &JsHeap<'a>,
        input: EncodedSlice<'_>,
        captures: Option<&mut Captures>,
    ) -> Result<'a, bool> {
        let global = heap.global_object();
        crate::call_check_slow(global, || {
            let mut count = 0;
            // SAFETY: `self` is a `JSC::RegExp`.
            let groups = unsafe { JSC__RegExp__exec(self.0, global, &input, &mut count) };
            if groups.is_null() {
                return false;
            }
            if let Some(captures) = captures {
                // SAFETY: the cell owns `count` pairs there, and nothing matches while they are copied.
                captures.extend_from_slice(unsafe {
                    core::slice::from_raw_parts(groups, count as usize)
                });
            }
            true
        })
        .map_err(Error::pending)
    }
}

bun_opaque::opaque_handle! {
    /// `JSC::RegExpObject`.
    pub struct RegExpObject;
}

unsafe extern "C" {
    safe fn JSC__RegExpObject__pattern(object: JsLocal<'_, RegExpObject>) -> String;
    safe fn JSC__RegExpObject__flags(
        object: JsLocal<'_, RegExpObject>,
        flags: &mut [u8; 16],
    ) -> usize;
    safe fn JSC__RegExpObject__copy<'a>(
        object: JsLocal<'a, RegExpObject>,
        heap: &JsHeap<'a>,
    ) -> JsLocal<'a, RegExpObject>;
    safe fn JSC__RegExpObject__tryCreate<'a>(
        heap: &JsHeap<'a>,
        pattern: JsLocal<'a, JSString>,
        flags: JsLocal<'a, JSString>,
    ) -> Maybe<'a, RegExpObject>;
}

impl<'a> JsLocal<'a, RegExpObject> {
    /// As it was written.
    pub fn pattern(self) -> String {
        JSC__RegExpObject__pattern(self)
    }

    pub fn flags(self, letters: &mut [u8; 16]) -> &[u8] {
        let count = JSC__RegExpObject__flags(self, letters);
        &letters[..count]
    }

    /// With the same pattern and flags.
    pub fn copy(self, heap: &JsHeap<'a>) -> Self {
        JSC__RegExpObject__copy(self, heap)
    }
}

impl<'a> JsHeap<'a> {
    /// `None` if either is not valid.
    pub fn create_reg_exp_object(
        &self,
        pattern: JsLocal<'a, JSString>,
        flags: JsLocal<'a, JSString>,
    ) -> Option<JsLocal<'a, RegExpObject>> {
        JSC__RegExpObject__tryCreate(self, pattern, flags).get()
    }
}
