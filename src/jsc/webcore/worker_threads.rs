//! What script in a worker has to reach its parent, and the native part of `node:worker_threads`.

use bun_core::SharedString;

use super::broadcast_channel::BroadcastChannelRef;
use super::envelope::Envelope;
use super::global_scope::GlobalScope;
use super::message_port::MessagePortRef;
use super::transfer_list;
use crate::bindgen::{IntoError as _, JsHeap, JsLocal, JsScope, Result};
use crate::generated_bindgen::message_port::{
    js_BroadcastChannel, js_MessageChannel, js_MessagePort,
};
use crate::generated_bindgen::worker::{self as generated, MessageFromPort, js_Worker};
use crate::virtual_machine::VirtualMachine;
use crate::web_worker::WorkerKind;
use crate::{
    JSFunction, JSGlobalObject, JSHostFn, JSMap, JSObject, JSValue, JsResult, MarkedList,
    WeakDomContext,
};

pub(crate) fn post_message<'a>(
    cx: &mut JsScope<'a>,
    message: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, ()> {
    let Some(worker) = VirtualMachine::get().worker_ref() else {
        return Ok(());
    };
    let envelope = if options.is_undefined_or_null() {
        Envelope::new(cx, message, None)
    } else {
        MarkedList::scope(|list| {
            transfer_list::read_for_global_scope(cx, options, list)?;
            Result::Ok(Envelope::new(
                cx,
                message,
                transfer_list::unless_empty(list),
            ))
        })?
    };
    let envelope = envelope.map_err(|failure| failure.into_error(&cx.heap))?;
    worker.mailbox.send_to_parent(envelope);
    Ok(())
}

fn element<'a>(cx: &mut JsScope<'a>, array: JsLocal<'a>, index: u32) -> JsResult<JsLocal<'a>> {
    let value = array.to_js().get_direct_index(cx.global(), index)?;
    Ok(JsLocal::new(&cx.heap, value))
}

pub(crate) fn binding<'a>(cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a>> {
    let worker = VirtualMachine::get().worker_ref();
    let heap = &cx.heap;
    let pair = worker.and_then(|it| it.mailbox.take_data());
    let pair = pair.map(|it| it.into_value(heap, &WeakDomContext::of_realm(heap)));
    let pair = pair.transpose().map_err(|it| it.into_error(heap))?;
    let [worker_data, environment_data] = match pair {
        Some(pair) => [element(cx, pair, 0)?, element(cx, pair, 1)?],
        None => [JsLocal::NULL; 2],
    };
    let heap = &cx.heap;
    let environment_data = environment_data.downcast::<JSMap>();
    let environment_data = environment_data.unwrap_or_else(|| heap.create_map().as_seen());
    let environment_data = environment_data.as_value();
    GlobalScope::set_environment_data(heap, environment_data);

    let name = worker.and_then(|it| it.options.name.as_ref());
    let name = name.map(|it| heap.adopt_shared_string(SharedString::clone(it)));
    let name = name.unwrap_or_else(|| heap.empty_string());
    let mut function = |name, implementation: JSHostFn| {
        let function = JSFunction::create(cx.global(), name, implementation, 1, Default::default());
        JsLocal::new(&cx.heap, function)
    };
    let values = [
        worker_data,
        JsLocal::number(worker.map_or(0, |it| it.thread_id()).into()),
        function(
            "receiveMessageOnPort",
            generated::Bun__WorkerThreads__receiveMessageOnPort,
        ),
        environment_data,
        name.as_value(),
        function(
            "isMessagePortActive",
            generated::Bun__WorkerThreads__isMessagePortActive,
        ),
        function(
            "markAsUntransferable",
            generated::Bun__WorkerThreads__markAsUntransferable,
        ),
        function(
            "isMarkedAsUntransferable",
            generated::Bun__WorkerThreads__isMarkedAsUntransferable,
        ),
        function(
            "markAsUncloneable",
            generated::Bun__WorkerThreads__markAsUncloneable,
        ),
        function(
            "setEntryEvaluatedHook",
            generated::Bun__WorkerThreads__setEntryEvaluatedHook,
        ),
        JsLocal::boolean(worker.is_some_and(|it| it.options.kind == WorkerKind::Node)),
        function(
            "setParentPort",
            generated::Bun__WorkerThreads__setParentPort,
        ),
        function(
            "setStdioPorts",
            generated::Bun__WorkerThreads__setStdioPorts,
        ),
        js_MessagePort::constructor(&cx.heap),
        js_MessageChannel::constructor(&cx.heap),
        js_BroadcastChannel::constructor(&cx.heap),
        js_Worker::constructor(&cx.heap),
    ];
    let array = cx.heap.create_array(values, |_, value| Ok(value))?;
    Ok(array.as_value())
}

pub(crate) fn node_worker_constructor<'a>(heap: &JsHeap<'a>) -> JsLocal<'a> {
    js_Worker::constructor(heap)
}

pub(crate) fn receive_message_on_port<'a>(
    heap: &JsHeap<'a>,
    port: Option<JsLocal<'a>>,
) -> Result<'a, JsLocal<'a>> {
    let Some(value) = port else {
        return Err(heap.type_error(format_args!("receiveMessageOnPort needs 1 argument")));
    };
    if let Some(port) = value.as_wrapper::<MessagePortRef>() {
        return match port.payload_guard().receive(heap) {
            Some(Ok(message)) => MessageFromPort { message }.into_js(heap),
            Some(Err(failure)) => Err(failure.into_error(heap)),
            None => Ok(JsLocal::UNDEFINED),
        };
    }
    // TODO: support broadcast channels
    if value.as_wrapper::<BroadcastChannelRef>().is_some() {
        return Ok(JsLocal::UNDEFINED);
    }
    Err(heap.invalid_arguments(format_args!(
        "The \"port\" argument must be a MessagePort instance"
    )))
}

pub(crate) fn is_message_port_active(port: JsLocal<'_>) -> bool {
    (port.as_wrapper::<MessagePortRef>()).is_some_and(|it| it.payload_guard().is_active())
}

pub(crate) fn mark_as_untransferable<'a>(heap: &JsHeap<'a>, value: Option<JsLocal<'a, JSObject>>) {
    if let Some(object) = value {
        object.mark_as_untransferable(heap);
    }
}

pub(crate) fn is_marked_as_untransferable<'a>(
    heap: &JsHeap<'a>,
    value: Option<JsLocal<'a, JSObject>>,
) -> bool {
    value.is_some_and(|it| it.is_marked_as_untransferable(heap))
}

pub(crate) fn mark_as_uncloneable<'a>(heap: &JsHeap<'a>, value: Option<JsLocal<'a, JSObject>>) {
    if let Some(object) = value {
        object.mark_as_uncloneable(heap);
    }
}

pub(crate) fn set_entry_evaluated_hook<'a>(heap: &JsHeap<'a>, hook: Option<JsLocal<'a, JSObject>>) {
    if let Some(hook) = hook {
        GlobalScope::set_entry_evaluated_hook(heap, hook);
    }
}

pub(crate) fn set_parent_port<'a>(heap: &JsHeap<'a>, port: JsLocal<'a>) {
    if let Some(port) = port.as_wrapper() {
        GlobalScope::set_parent_port(heap, port);
    }
}

pub(crate) fn set_stdio_ports<'a>(heap: &JsHeap<'a>, ports: Option<JsLocal<'a, JSObject>>) {
    if let Some(ports) = ports {
        GlobalScope::set_stdio_ports(heap, ports);
    }
}

// HOST_EXPORT(Bun__WorkerThreads__shareOutput, c)
pub fn share_output(global: &JSGlobalObject, is_stderr: bool, port: JSValue) {
    if let Some(worker) = VirtualMachine::get().worker_ref()
        && let Some(port) =
            JsLocal::new(JsHeap::from_global(global), port).as_wrapper::<MessagePortRef>()
    {
        let _ = worker.mailbox.output[usize::from(is_stderr)].set(port.payload_guard().end.clone());
    }
}

// HOST_EXPORT(Bun__WorkerThreads__sendOutput, c)
pub fn send_output(global: &JSGlobalObject, is_stderr: bool, chunks: JSValue) -> JSValue {
    JsScope::of(global, |cx| {
        if let Some(worker) = VirtualMachine::get().worker_ref()
            && let Some(end) = worker.mailbox.output[usize::from(is_stderr)].get()
        {
            let chunks = JsLocal::new(&cx.heap, chunks);
            match Envelope::new(cx, chunks, None) {
                Ok(envelope) => end.send(envelope),
                Err(failure) => return failure.into_error(&cx.heap).into_host_fn_return(cx),
            }
        }
        JSValue::UNDEFINED
    })
}
