//! What script in a worker has to reach its parent, and the native part of `node:worker_threads`.

use bun_core::{SharedString, String as BunString};

use super::broadcast_channel::BroadcastChannelRef;
use super::envelope::Envelope;
use super::global_scope::GlobalScope;
use super::message_port::{MessagePort, MessagePortRef};
use super::structured_clone::port_of;
use super::transfer_list;
use super::worker::Worker;
use crate::bindgen::{Callable, IntoError as _, JsHeap, JsLocal, JsScope, Result};
use crate::generated_bindgen::message_port::{
    js_BroadcastChannel, js_MessageChannel, js_MessagePort,
};
use crate::generated_bindgen::worker::{self as generated, MessageFromPort, js_Worker};
use crate::virtual_machine::{MainEntryPoint, VirtualMachine};
use crate::web_worker::WorkerKind;
use crate::{JSFunction, JSHostFn, JSMap, JSObject, JsResult, MarkedList, WeakDomContext};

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
            transfer_list::read_for_worker(cx, options, list)?;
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
    let context = WeakDomContext::of_realm(&cx.heap);
    let pair = worker.and_then(|it| it.mailbox.take_data());
    let pair = pair.map(|it| it.into_value(cx, &context));
    let pair = pair.transpose().map_err(|it| it.into_error(&cx.heap))?;
    let [worker_data, environment_data] = match pair {
        Some(pair) => [element(cx, pair, 0)?, element(cx, pair, 1)?],
        None => [JsLocal::NULL; 2],
    };
    let heap = &cx.heap;
    let environment_data = environment_data.downcast::<JSMap>();
    let environment_data = environment_data.unwrap_or_else(|| heap.create_map().as_seen());
    let environment_data = environment_data.as_value();
    GlobalScope::set_environment_data(heap, environment_data);
    GlobalScope::did_load_worker_threads(heap);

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

pub(crate) fn configure<'a>(
    heap: &JsHeap<'a>,
    runs_script: bool,
    preloads: Vec<BunString>,
    report_error: JsLocal<'a, Callable>,
) {
    let vm = VirtualMachine::get();
    if runs_script {
        vm.main_entry_point.set(MainEntryPoint::NodeWorker);
    }
    let preloads = preloads.into_iter().map(|it| it.to_owned_slice().into());
    vm.preload.with_mut(|list| list.extend(preloads));
    GlobalScope::set_error_reporter(heap, report_error);
}

pub(crate) fn add_unmanaged_fd(fd: u32) -> bool {
    let worker = VirtualMachine::get().worker_ref();
    worker.is_some_and(|it| it.unmanaged_fds.lock().insert(fd, ()).is_none())
}

pub(crate) fn remove_unmanaged_fd(fd: u32) -> bool {
    let worker = VirtualMachine::get().worker_ref();
    worker.is_some_and(|it| it.unmanaged_fds.lock().swap_remove(&fd))
}

pub(crate) fn worker_without_script<'a>(
    heap: &JsHeap<'a>,
    url: &BunString,
) -> Result<'a, JsLocal<'a>> {
    Ok(Worker::without_script(heap, url)?.as_value().as_value())
}

pub(crate) fn transfer_port<'a>(
    heap: &JsHeap<'a>,
    port: Option<JsLocal<'a, JSObject>>,
) -> JsLocal<'a> {
    let port = port.and_then(|it| port_of(heap, it));
    let Some(port) = port.filter(|it| !it.payload_guard().is_gone()) else {
        return JsLocal::UNDEFINED;
    };
    let end = MessagePort::disentangle(port, heap).into_end();
    let port = MessagePort::create(heap, &WeakDomContext::current(heap), end);
    port.as_value().as_value()
}

pub(crate) fn move_port_to_vm_context<'a>(
    heap: &JsHeap<'a>,
    port: JsLocal<'a>,
    wrap: JsLocal<'a, Callable>,
    emit: JsLocal<'a, Callable>,
) {
    if let Some(port) = port.as_wrapper() {
        MessagePort::move_to_vm_context(port, heap, [wrap, emit]);
    }
}

pub(crate) fn receive_message_on_port<'a>(
    cx: &mut JsScope<'a>,
    port: Option<JsLocal<'a>>,
) -> Result<'a, JsLocal<'a>> {
    let Some(value) = port else {
        let message = format_args!("receiveMessageOnPort needs 1 argument");
        return Err(cx.heap.type_error(message));
    };
    let message = if let Some(port) = value.downcast().and_then(|it| port_of(&cx.heap, it)) {
        MessagePort::receive(port, cx)
    } else if let Some(channel) = value.as_wrapper::<BroadcastChannelRef>() {
        channel.payload_guard().receive(cx)
    } else {
        return Err(cx.heap.invalid_arguments(format_args!(
            "The \"port\" argument must be a MessagePort instance"
        )));
    };
    match message.transpose()? {
        Some(message) => MessageFromPort { message }.into_js(&cx.heap),
        None => Ok(JsLocal::UNDEFINED),
    }
}

pub(crate) fn is_message_port_active(port: JsLocal<'_>) -> Option<bool> {
    let Some(port) = port.as_wrapper::<MessagePortRef>() else {
        return Some(false);
    };
    let port = port.payload_guard();
    (!port.is_gone()).then(|| port.is_active())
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
