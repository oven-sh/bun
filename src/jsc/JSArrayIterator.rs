use bun_jsc::{JSGlobalObject, JSObject, JSValue, JsResult};

pub struct JSArrayIterator<'a> {
    pub i: u32,
    pub len: u32,
    array: JSValue,
    pub global: &'a JSGlobalObject,
    /// Direct pointer into the JSArray butterfly when the array has Int32 or
    /// Contiguous storage and a sane prototype chain. Holes are encoded as 0.
    fast: Option<*const JSValue>,
}

impl<'a> JSArrayIterator<'a> {
    /// An array of the same elements whose iteration runs no user JS and gives the same values every
    /// time, until user JS runs. With threads it is a copy.
    pub fn stable_array(&self) -> Option<JSValue> {
        if crate::js_threads::enabled() {
            let copy = Bun__JSArray__tryCopyWithoutHoles(self.array, self.global);
            return (!copy.is_empty()).then_some(copy);
        }
        self.fast.map(|_| self.array)
    }

    pub fn init(value: JSValue, global: &'a JSGlobalObject) -> JsResult<JSArrayIterator<'a>> {
        let mut length: u32 = 0;
        let elements = Bun__JSArray__getContiguousVector(value, &mut length);
        if !elements.is_null() {
            return Ok(JSArrayIterator {
                i: 0,
                len: length,
                array: value,
                global,
                fast: Some(elements),
            });
        }
        Ok(JSArrayIterator {
            i: 0,
            len: value.get_length(global)? as u32,
            array: value,
            global,
            fast: None,
        })
    }

    /// The length of `value`, and its element if it has exactly one.
    #[inline]
    pub fn sole_element(
        value: JSValue,
        global: &'a JSGlobalObject,
    ) -> JsResult<(u32, Option<JSValue>)> {
        let mut length: u32 = 0;
        let elements = Bun__JSArray__getContiguousVector(value, &mut length);
        if elements.is_null() {
            return Self::sole_element_slow(value, global);
        }
        if length != 1 {
            return Ok((length, None));
        }
        // SAFETY: there is one element, and nothing ran since that could change the array.
        Ok((1, Some(hole_to_undefined(unsafe { *elements }))))
    }

    #[inline(never)]
    fn sole_element_slow(
        value: JSValue,
        global: &'a JSGlobalObject,
    ) -> JsResult<(u32, Option<JSValue>)> {
        let mut iter = Self::resume(value, global, 0, value.get_length(global)? as u32);
        let element = if iter.len == 1 { iter.next()? } else { None };
        Ok((iter.len, element))
    }

    /// Goes on from the `i` and `len` of an earlier iterator of `array`.
    pub fn resume(array: JSValue, global: &'a JSGlobalObject, i: u32, len: u32) -> Self {
        JSArrayIterator {
            i,
            len,
            array,
            global,
            fast: None,
        }
    }

    pub fn next(&mut self) -> JsResult<Option<JSValue>> {
        if !(self.i < self.len) {
            return Ok(None);
        }
        let i = self.i;
        self.i += 1;
        if let Some(elements) = self.fast {
            if Bun__JSArray__contiguousVectorIsStillValid(self.array, elements, self.len) {
                // SAFETY: validity check above guarantees `elements[0..self.len]`
                // still backs the array's butterfly; `i < self.len`.
                let val = unsafe { *elements.add(i as usize) };
                return Ok(Some(hole_to_undefined(val)));
            }
            self.fast = None;
        }
        Ok(Some(JSObject::get_index(self.array, self.global, i)?))
    }
}

#[inline]
fn hole_to_undefined(element: JSValue) -> JSValue {
    if element.is_empty() {
        JSValue::UNDEFINED
    } else {
        element
    }
}

unsafe extern "C" {
    safe fn Bun__JSArray__tryCopyWithoutHoles(value: JSValue, global: &JSGlobalObject) -> JSValue;
    safe fn Bun__JSArray__getContiguousVector(value: JSValue, out_len: &mut u32) -> *const JSValue;
    // safe: by-value `JSValue`/`u32`; `elements` is only pointer-compared against
    // the array's current butterfly storage (bindings.cpp `== expected`), never
    // dereferenced — no validity precondition.
    safe fn Bun__JSArray__contiguousVectorIsStillValid(
        value: JSValue,
        elements: *const JSValue,
        len: u32,
    ) -> bool;
}
