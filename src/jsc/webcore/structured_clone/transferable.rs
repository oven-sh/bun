//! Objects that script clones or transfers, like a `FileHandle` or a stream: see `internal/worker/js_transferable`.

use core::cell::Cell;
use core::sync::atomic::{AtomicI64, Ordering};

use super::{Failure, Result};
use crate::bindgen::{JsHeap, JsLocal, JsScope, JsWrapper};
use crate::webcore::MessagePortRef;
use crate::webcore_types::serializable;
use crate::{JSArray, JSObject, MarkedList};

/// The bits of a mode.
pub(super) const TRANSFERABLE: i32 = 1;
pub(super) const CLONEABLE: i32 = 2;

/// The port that it is, or stands for in a `vm` context.
pub(crate) fn port_of<'a>(
    heap: &JsHeap<'a>,
    object: JsLocal<'a, JSObject>,
) -> Option<JsWrapper<'a, MessagePortRef>> {
    (object.as_wrapper()).or_else(|| object.transfer_mode(heap).as_wrapper())
}

/// Whether it can be in a transfer list, without being a buffer or a port.
pub(crate) fn is_js_transferable<'a>(heap: &JsHeap<'a>, object: JsLocal<'a, JSObject>) -> bool {
    object.transfer_mode(heap).as_int32() == Some(TRANSFERABLE)
}

/// Whether its properties are not what a clone takes.
#[inline]
pub(super) fn is_marked<'a>(heap: &JsHeap<'a>, object: JsLocal<'a, JSObject>) -> bool {
    !object.transfer_mode(heap).is_undefined()
}

fn call_hook<'a>(
    cx: &mut JsScope<'a>,
    name: &'static str,
    arguments: &[JsLocal<'a>],
) -> Result<JsLocal<'a>> {
    let cx = cx.default_realm();
    let hooks = cx.transfer_hooks()?;
    let hook = hooks.get_named(cx, name)?.as_callable();
    let result = hook.ok_or(Failure::Unspecified)?.call(cx, hooks, arguments);
    Ok(result.map_err(|error| error.into_js_error(cx.global()))?)
}

/// The objects that must be transferred along with `object`.
pub(super) fn nested_transferables<'a>(
    cx: &mut JsScope<'a>,
    object: JsLocal<'a, JSObject>,
) -> Result<Option<JsLocal<'a, JSArray>>> {
    Ok(call_hook(cx, "transferList", &[object.as_value()])?.downcast())
}

/// What a message has of such an object, beside its data.
pub(super) struct Transferable {
    /// `module:Class`
    deserialize_info: Box<[u8]>,
    /// Negative if there is none, or if the receiver has taken it.
    descriptor: AtomicI64,
    is_socket: bool,
}

impl Drop for Transferable {
    fn drop(&mut self) {
        if let descriptor @ 0.. = *self.descriptor.get_mut() {
            serializable::close_descriptor(descriptor, self.is_socket);
        }
    }
}

/// The objects of the receiver, by the index of their [`Transferable`].
pub(super) struct Received<'l, 'a> {
    objects: MarkedList<'l, JsLocal<'a>>,
    is_referenced: Box<[Cell<bool>]>,
    /// For the reader to fill.
    pub(super) data: MarkedList<'l, JsLocal<'a>>,
}

impl<'a> Received<'_, 'a> {
    pub(super) fn count(&self) -> usize {
        self.objects.len()
    }

    pub(super) fn mark_referenced(&self, index: usize) -> Option<JsLocal<'a>> {
        self.is_referenced.get(index)?.set(true);
        self.objects.get(index)
    }
}

impl Transferable {
    /// With its data. Unless it `is_listed`, `object` stays what it is.
    pub(super) fn of<'a>(
        cx: &mut JsScope<'a>,
        object: JsLocal<'a>,
        is_listed: bool,
    ) -> Result<(Self, JsLocal<'a>)> {
        let hook = if is_listed { "transfer" } else { "clone" };
        let result = call_hook(cx, hook, &[object])?.downcast::<JSObject>();
        let result = result.ok_or(Failure::Unspecified)?;
        let descriptor = result.get_named(cx, "descriptor")?.to_js();
        let mut this = Self {
            deserialize_info: Box::default(),
            descriptor: AtomicI64::new(match descriptor.is_any_int() {
                true => descriptor.to_int64(),
                false => -1,
            }),
            is_socket: result.get_named(cx, "isSocket")?.to_boolean(),
        };
        let info = result.get_named(cx, "deserializeInfo")?.to_js();
        this.deserialize_info = info.to_utf8(cx.global())?[..].into();
        Ok((this, result.get_named(cx, "data")?))
    }

    /// `read` gives the value of the message.
    pub(super) fn receive<'a>(
        cx: &mut JsScope<'a>,
        all: &[Self],
        read: impl FnOnce(&JsHeap<'a>, &Received<'_, 'a>) -> Result<JsLocal<'a>>,
    ) -> Result<JsLocal<'a>> {
        MarkedList::scope(|objects| {
            MarkedList::scope(|data| {
                for it in all {
                    let info = cx.heap.create_latin1_string(&it.deserialize_info);
                    objects.push(call_hook(cx, "create", &[info.as_value()])?);
                }
                let received = Received {
                    objects,
                    is_referenced: all.iter().map(|_| Cell::new(false)).collect(),
                    data,
                };
                let value = read(&cx.heap, &received)?;
                for (index, it) in all.iter().enumerate() {
                    // Nobody could close it: it ends with the message.
                    if it.descriptor.load(Ordering::Relaxed) >= 0
                        && !received.is_referenced[index].get()
                    {
                        continue;
                    }
                    it.descriptor.store(-1, Ordering::Relaxed);
                    let arguments = objects.get(index).zip(data.get(index));
                    let arguments: [_; 2] = arguments.ok_or(Failure::Invalid)?.into();
                    call_hook(cx, "deserialize", &arguments)?;
                }
                Ok(value)
            })
        })
    }
}
