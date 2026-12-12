//! For the methods that `util.inspect` calls.

use bun_core::{EncodedSlice, WTFString, WTFStringImplExt as _};

use crate::bindgen::{JsLocal, JsScope, Result};
use crate::js_object::Inherited;
use crate::{BuiltinName, JSObject, JSString, JsResult};

/// As `getConstructorName` of Node's lib/internal/util/inspect.js.
pub(super) fn constructor_name<'a>(
    cx: &mut JsScope<'a>,
    object: JsLocal<'a, JSObject>,
    fallback: &'static str,
) -> Result<'a, WTFString> {
    let mut next = Some(object);
    while let Some(object) = next {
        if let Some(class) = object.own_constructor(cx)?.and_then(JsLocal::as_callable)
            && let Some(name) = (class.upcast::<JSObject>().get(cx, BuiltinName::name)?).as_string()
            && !name.is_empty()
        {
            return Ok(name.as_value().to_wtf_string(cx)?);
        }
        next = object.prototype(cx)?;
    }
    Ok(WTFString::try_from_latin1(fallback.as_bytes())?)
}

/// `{ ...options, depth }`, with what `options` inherits. `depth` is called between the two.
pub(super) fn options_with_depth<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    depth: impl FnOnce(&mut JsScope<'a>, JsLocal<'a, JSObject>) -> JsResult<Option<f64>>,
) -> JsResult<JsLocal<'a>> {
    let (copy, depth) = match options.downcast::<JSObject>() {
        None => (cx.heap.create_empty_object(), None),
        Some(options) => (
            options.copy_enumerable_properties(cx, Inherited::Include)?,
            depth(cx, options)?,
        ),
    };
    let depth = depth.map_or(JsLocal::NULL, JsLocal::number);
    copy.to_js().put(cx.global(), b"depth", depth.to_js());
    Ok(copy.as_value())
}

/// As `customInspect` of Node's lib/internal/webstreams/util.js, once `depth` has been looked at.
pub(super) fn named_data<'a>(
    cx: &mut JsScope<'a>,
    name: &WTFString,
    data: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, JsLocal<'a, JSString>> {
    let options = options_with_depth(cx, options, |cx, options| {
        let depth = options.get_named(cx, "depth")?;
        if depth.is_undefined_or_null() {
            return Ok(None);
        }
        Ok(Some(depth.to_js().to_number(cx.global())? - 1.0))
    })?;
    let inspect = cx.util_inspect_function()?;
    let inspected = inspect.call(cx, JsLocal::UNDEFINED, &[data, options])?;
    let inspected = inspected.to_wtf_string(cx)?;
    let text = WTFString::try_concat([
        name.to_encoded_slice(),
        EncodedSlice::latin1(b" "),
        inspected.to_encoded_slice(),
    ])?;
    Ok(cx.heap.adopt_string(text))
}
