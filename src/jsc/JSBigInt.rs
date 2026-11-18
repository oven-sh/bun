use core::cmp::Ordering;

use crate::{JSGlobalObject, JSValue, JsResult};
use bun_core::String as BunString;

bun_opaque::opaque_handle! {
    /// Opaque JSC BigInt cell. Always used behind a reference (`&JSBigInt`).
    /// A reference keeps the cell alive only from the stack, whatever its lifetime.
    pub struct JSBigInt;
}

unsafe extern "C" {
    safe fn JSC__JSBigInt__orderInt64(this: &JSBigInt, num: i64) -> i8;
    safe fn JSC__JSBigInt__toInt64(this: &JSBigInt) -> i64;
    safe fn JSC__JSBigInt__toString(this: &JSBigInt, global: &JSGlobalObject) -> BunString;
}

impl JSBigInt {
    pub fn from_js(value: &JSValue) -> Option<&JSBigInt> {
        value.as_big_int()
    }

    pub fn order(&self, num: i64) -> Ordering {
        let result = JSC__JSBigInt__orderInt64(self, num);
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
