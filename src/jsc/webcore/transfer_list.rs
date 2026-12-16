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
    let not_iterable_error = |heap: &JsHeap<'a>| not_iterable(heap, name);
    read_iterable_with_errors(cx, value, &not_iterable_error, &error_for_primitive, list)
}

fn read_iterable_with_errors<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    not_iterable_error: &dyn Fn(&JsHeap<'a>) -> Error<'a>,
    error_for_primitive: &dyn Fn(&JsHeap<'a>) -> Error<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    if read_plain_array(value, list) {
        return Ok(());
    }
    let missing = |cx: &JsScope<'a>| not_iterable_error(&cx.heap);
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

/// The second argument of `structuredClone()`, with the errors of Node. It is neither `undefined` nor `null`, as for all that follow.
pub(super) fn read_for_structured_clone<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    let error = |heap: &JsHeap<'a>, what: core::fmt::Arguments<'_>| {
        let message = format_args!("Failed to execute 'structuredClone': {what}");
        heap.error_with_code(ErrorCode::INVALID_ARG_TYPE, message)
    };
    let Some(options) = options.downcast::<JSObject>() else {
        let what = format_args!("Options cannot be converted to a dictionary");
        return Err(error(&cx.heap, what));
    };
    let transfer = options.get_named(cx, "transfer")?;
    if transfer.is_undefined() {
        return Ok(());
    }
    let not_iterable_error = |heap: &JsHeap<'a>| {
        let what = format_args!("transfer in Options cannot be converted to sequence.");
        error(heap, what)
    };
    let error_for_primitive = |heap: &JsHeap<'a>| {
        let index = list.len();
        let what = format_args!("transfer in Options[{index}] is not an object.");
        error(heap, what)
    };
    read_iterable_with_errors(
        cx,
        transfer,
        &not_iterable_error,
        &error_for_primitive,
        list,
    )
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

/// The second argument of `worker.postMessage()` and of the global `postMessage()`.
pub(super) fn read_for_worker<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    list: List<'_, 'a>,
) -> Result<'a, ()> {
    if read_plain_array(value, list) {
        return Ok(());
    }
    let object = value.downcast::<JSObject>();
    let object = object.ok_or_else(|| type_error(&cx.heap))?;
    let method = object.get(cx, BuiltinName::iterator)?;
    if method.is_undefined_or_null() {
        return read_member(cx, object, type_error, list);
    }
    let message = format_args!("Symbol.iterator property should be callable");
    let method = (method.as_callable()).ok_or_else(|| cx.heap.type_error(message))?;
    Ok(object.try_for_each_with(cx, method, |cx, item| {
        (item.downcast().map(|it| list.push(it)))
            .ok_or_else(|| type_error(&cx.heap).into_js_error(cx.global()))
    })?)
}
