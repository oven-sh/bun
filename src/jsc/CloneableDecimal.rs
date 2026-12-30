use bun_core::ffi::FfiSlice;
use bun_core::{RacyBytes, String};

use crate::JSValue;
use crate::bindgen::{JsCellClass, JsHeap, JsLocal, Maybe};

bun_opaque::opaque_handle! {
    /// A `JSC::DecimalObject`, where `BUN_JSC_useDecimalStructuredClone` is on.
    pub(crate) struct CloneableDecimal;
}

unsafe extern "C" {
    safe fn Bun__CloneableDecimal__isInstance(value: JSValue) -> bool;
    safe fn Bun__CloneableDecimal__text(decimal: JsLocal<'_, CloneableDecimal>) -> String;
    safe fn Bun__CloneableDecimal__tryCreate<'a>(
        heap: &JsHeap<'a>,
        text: &FfiSlice<'_>,
    ) -> Maybe<'a, CloneableDecimal>;
}

// SAFETY: C++ asks the class of the cell.
unsafe impl JsCellClass for CloneableDecimal {
    #[inline]
    fn is_instance(value: JSValue) -> bool {
        Bun__CloneableDecimal__isInstance(value)
    }
}

impl JsLocal<'_, CloneableDecimal> {
    /// It is exact, and ASCII.
    pub(crate) fn text(self) -> String {
        Bun__CloneableDecimal__text(self)
    }
}

impl<'a> JsHeap<'a> {
    /// `None` if that is not the text of a `Decimal`, or if the option is off.
    pub(crate) fn try_create_cloned_decimal(
        &self,
        text: RacyBytes<'_>,
    ) -> Option<JsLocal<'a, CloneableDecimal>> {
        // A sign, 34 digits, a point and an exponent like `e-6143`.
        let mut longest = [0; 42];
        let copy = longest.get_mut(..text.len())?;
        text.copy_to(copy);
        Bun__CloneableDecimal__tryCreate(self, &FfiSlice::new(copy)).get()
    }
}
