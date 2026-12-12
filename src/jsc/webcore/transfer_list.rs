//! The ways in which script says what to transfer.

use super::structured_clone::{Failure, TransferList};
use crate::bindgen::{Error, IntoError as _, JsHeap, JsLocal, JsScope, OrdinaryElements, Result};
use crate::{BuiltinName, ErrorCode, JSArray, JSObject, MarkedList};

type List<'l, 'a> = MarkedList<'l, JsLocal<'a, JSObject>>;

pub(super) fn unless_empty<'l, 'a>(list: List<'l, 'a>) -> TransferList<'l, 'a> {
    (list.len() > 0).then_some(list)
}

#[cold]
pub(super) fn type_error<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    heap.type_error(format_args!("Type error"))
}

/// False, and `list` stays empty, unless it is an array of objects that can be read without running script.
fn read_plain_array<'a>(value: JsLocal<'a>, list: List<'_, 'a>) -> bool {
    let array = value.downcast::<JSArray>();
    let Some(array) = array.filter(|it| it.is_iterated_unobservably()) else {
        return false;
    };
    let elements = array.upcast::<OrdinaryElements>();
    for index in 0..array.length() {
        let Some(object) = elements.direct_element(index).downcast() else {
            list.truncate(0);
            return false;
        };
        list.push(object);
    }
    true
}

/// `value`, if it can be a `sequence<T>` of WebIDL.
pub(super) fn as_sequence<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<'a, JsLocal<'a>> {
    if value.downcast::<JSObject>().is_none() {
        return Err(heap.invalid_arguments(format_args!("Value is not a sequence")));
    }
    Ok(value)
}

pub(super) fn for_each_in_sequence<'a, T>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    convert: impl Fn(JsLocal<'a>) -> Option<T>,
    mut each: impl FnMut(T),
) -> Result<'a, ()> {
    let value = as_sequence(&cx.heap, value)?;
    Ok(value.try_for_each(cx, |cx, item| {
        (convert(item).map(&mut each))
            .ok_or_else(|| type_error(&cx.heap).into_js_error(cx.global()))
    })?)
}

/// `sequence<object>`
pub(super) fn read_sequence<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    if read_plain_array(value, list) {
        return Ok(());
    }
    for_each_in_sequence(cx, value, JsLocal::downcast, |it| list.push(it))
}

#[cold]
fn not_iterable<'a>(heap: &JsHeap<'a>, name: &str) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::INVALID_ARG_TYPE,
        format_args!("Optional {name} argument must be an iterable"),
    )
}

/// `ReadIterable` of Node's src/node_messaging.cc.
fn read_iterable<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &str,
    error_for_primitive: fn(&JsHeap<'a>) -> Error<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    if read_plain_array(value, list) {
        return Ok(());
    }
    let missing = |cx: &JsScope<'a>| not_iterable(&cx.heap, name);
    let iterable = value.downcast::<JSObject>().ok_or_else(|| missing(cx))?;
    let method = iterable.get(cx, BuiltinName::iterator)?.as_callable();
    let iterator = method.ok_or_else(|| missing(cx))?.call(cx, iterable, &[])?;
    let iterator = iterator.downcast::<JSObject>().ok_or_else(|| missing(cx))?;
    let next = iterator.get(cx, BuiltinName::next)?.as_callable();
    let next = next.ok_or_else(|| missing(cx))?;
    loop {
        let result = next.call(cx, iterator, &[])?.downcast::<JSObject>();
        let result = result.ok_or_else(|| missing(cx))?;
        let Some(item) = result.value_of_iterator_result(cx)? else {
            return Ok(());
        };
        list.push(
            item.downcast()
                .ok_or_else(|| error_for_primitive(&cx.heap))?,
        );
    }
}

fn read_member<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    error_for_primitive: fn(&JsHeap<'a>) -> Error<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    let transfer = options.get_named(cx, "transfer")?;
    if transfer.is_undefined() {
        return Ok(());
    }
    read_iterable(cx, transfer, "options.transfer", error_for_primitive, list)
}

/// `StructuredSerializeOptions`, which is neither `undefined` nor `null`, as for all that follow.
pub(super) fn read_options<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    let options = options.downcast().ok_or_else(|| type_error(&cx.heap))?;
    read_member(cx, options, type_error, list)
}

/// The second argument of `port.postMessage()`.
pub(super) fn read_for_port<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    if read_plain_array(value, list) {
        return Ok(());
    }
    let Some(options) = value.downcast() else {
        return Err(not_iterable(&cx.heap, "transferList"));
    };
    let invalid = |heap: &JsHeap<'a>| Failure::InvalidTransferable.into_error(heap);
    if value.is_iterable(cx)? {
        read_iterable(cx, value, "transferList", invalid, list)
    } else {
        read_member(cx, options, invalid, list)
    }
}

/// The second argument of `worker.postMessage()`.
pub(super) fn read_for_worker<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    if value.is_iterable(cx)? {
        return read_sequence(cx, value, list);
    }
    let options = value.downcast::<JSObject>();
    let options = options.ok_or_else(|| type_error(&cx.heap))?;
    match options.get_named_if_exists(cx, "transfer")? {
        Some(transfer) => read_sequence(cx, transfer, list),
        None => Ok(()),
    }
}

/// The second argument of the global `postMessage()`.
pub(super) fn read_for_global_scope<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    if value.is_iterable(cx)? {
        read_sequence(cx, value, list)
    } else {
        read_options(cx, value, list)
    }
}
