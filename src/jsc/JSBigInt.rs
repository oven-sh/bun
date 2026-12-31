use core::cmp::Ordering;

use crate::bindgen::{JsHeap, JsLocal, Maybe};
use crate::{JSGlobalObject, JSValue, JsResult};
use bun_core::{RacyBytes, String as BunString};

bun_opaque::opaque_handle! {
    /// Opaque JSC BigInt cell. Always used behind a reference (`&JSBigInt`).
    /// A reference keeps the cell alive only from the stack, whatever its lifetime.
    pub struct JSBigInt;
}

unsafe extern "C" {
    safe fn JSC__JSBigInt__orderDouble(this: &JSBigInt, num: f64) -> i8;
    safe fn JSC__JSBigInt__orderUint64(this: &JSBigInt, num: u64) -> i8;
    safe fn JSC__JSBigInt__orderInt64(this: &JSBigInt, num: i64) -> i8;
    safe fn JSC__JSBigInt__toInt64(this: &JSBigInt) -> i64;
    safe fn JSC__JSBigInt__toString(this: &JSBigInt, global: &JSGlobalObject) -> BunString;
}

/// Types that can be compared against a `JSBigInt` via the FFI order functions.
pub trait BigIntOrderable: Copy {
    fn raw_order(self, this: &JSBigInt) -> i8;
}

impl BigIntOrderable for f64 {
    #[inline]
    fn raw_order(self, this: &JSBigInt) -> i8 {
        debug_assert!(!self.is_nan());
        JSC__JSBigInt__orderDouble(this, self)
    }
}

impl BigIntOrderable for u64 {
    #[inline]
    fn raw_order(self, this: &JSBigInt) -> i8 {
        JSC__JSBigInt__orderUint64(this, self)
    }
}

impl BigIntOrderable for i64 {
    #[inline]
    fn raw_order(self, this: &JSBigInt) -> i8 {
        JSC__JSBigInt__orderInt64(this, self)
    }
}

impl JSBigInt {
    pub fn from_js(value: &JSValue) -> Option<&JSBigInt> {
        value.as_big_int()
    }

    pub fn order<T: BigIntOrderable>(&self, num: T) -> Ordering {
        let result = num.raw_order(self);
        if result == 0 {
            return Ordering::Equal;
        }
        if result < 0 {
            return Ordering::Less;
        }
        Ordering::Greater
    }

    pub fn to_int64(&self) -> i64 {
        JSC__JSBigInt__toInt64(self)
    }

    pub fn to_string(&self, global: &JSGlobalObject) -> JsResult<BunString> {
        crate::host_fn::from_js_host_call_generic(global, || JSC__JSBigInt__toString(self, global))
    }
}

unsafe extern "C" {
    safe fn JSC__JSBigInt__sign(this: JsLocal<'_, JSBigInt>) -> bool;
    safe fn JSC__JSBigInt__length(this: JsLocal<'_, JSBigInt>) -> u32;
    safe fn JSC__JSBigInt__digit(this: JsLocal<'_, JSBigInt>, index: u32) -> u64;
    safe fn JSC__JSBigInt__tryCreateFromDigits<'a>(
        heap: &JsHeap<'a>,
        is_negative: bool,
        digits: &RacyBytes<'_>,
    ) -> Maybe<'a, JSBigInt>;
}

impl JsLocal<'_, JSBigInt> {
    pub fn is_negative(self) -> bool {
        JSC__JSBigInt__sign(self)
    }

    /// Of the magnitude, the lowest first.
    pub fn digits(self) -> impl ExactSizeIterator<Item = u64> {
        (0..JSC__JSBigInt__length(self)).map(move |index| JSC__JSBigInt__digit(self, index))
    }
}

impl<'a> JsHeap<'a> {
    /// `None` if there are too many digits, or if there is no memory.
    pub fn try_create_big_int(
        &self,
        is_negative: bool,
        digits: RacyBytes<'_>,
    ) -> Option<JsLocal<'a, JSBigInt>> {
        JSC__JSBigInt__tryCreateFromDigits(self, is_negative, &digits).get()
    }
}
