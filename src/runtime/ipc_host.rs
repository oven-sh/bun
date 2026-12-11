//! Child-side IPC channel state and JS host entry points for `crate::ipc`.
//!
//! The VM records only a `PendingIpc { fd, advanced }` at env load; the
//! channel itself (one per JS thread) lives here.

use core::sync::atomic::Ordering;
use std::collections::VecDeque;

use crate::ipc::{
    self as IPC, DecodedIPCMessage, Handle, IsInternal, SendQueue, SerializeAndSendResult,
};
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::js_threads::SharedCell;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSGlobalObject, JSValue, JsClass, JsResult, Ticket, js_threads};
use bun_ptr::Attached;
use bun_threading::Guarded;

use crate::generated_bindgen::ipc_host::{MessageTarget, ReceivedMessage};
use crate::socket::Listener;

bun_core::define_scoped_log!(log, IPC, visible);

// `jsc.VirtualMachine.Process__emitErrorEvent` — implemented in C++
// (`BunProcess.cpp`); declared here per the same convention as
// `node_cluster_binding.rs`.
unsafe extern "C" {
    safe fn Process__emitErrorEvent(global: &JSGlobalObject, value: JSValue);
}

#[derive(Copy, Clone, Eq, PartialEq)]
pub(crate) enum FromEnum {
    SubprocessExited,
    Subprocess,
    Process,
}

pub(crate) fn emit_process_error_event<'a>(cx: &mut JsScope<'a>, error: JsLocal<'a>) {
    Process__emitErrorEvent(cx.global(), error.to_js());
}

pub(crate) fn emit_process_disconnect_event(cx: &mut JsScope<'_>) {
    Process__emitDisconnectEvent(cx.global());
}

fn do_send_err(
    global_object: &JSGlobalObject,
    callback: JSValue,
    ex: JSValue,
    from: FromEnum,
) -> JsResult<bool> {
    if callback.is_callable() {
        JSValue::call_next_tick_1(callback, global_object, ex)?;
        return Ok(false);
    }
    if from == FromEnum::Process {
        let target = bun_jsc::JSFunction::create(
            global_object,
            "",
            crate::generated_bindgen::ipc_host::Bun__IPC__emitProcessErrorEvent,
            1,
            Default::default(),
        );
        JSValue::call_next_tick_1(target, global_object, ex)?;
        return Ok(false);
    }
    // Bun.spawn().send() should throw an error (unless callback is passed)
    Err(global_object.throw_value(ex))
}

struct MessageOfThread {
    data: bun_io::StreamBuffer,
    callback: Option<SharedCell>,
    _main_thread: Ticket,
}

impl MessageOfThread {
    fn send(self, ipc: Option<&SendQueue>, global: &JSGlobalObject) -> JsResult<()> {
        let message = IPC::SendHandle {
            data: self.data,
            handle: None,
            callbacks: self.callback.map_or(IPC::CallbackList::None, |it| {
                IPC::CallbackList::Callback(it.get(global.bun_vm()).protected())
            }),
        };
        SendQueue::send_serialized(ipc, global, message)
    }
}

/// What `Thread`s have passed to `process.send()`. Only the main thread has the channel.
static MESSAGES_OF_THREADS: Guarded<VecDeque<MessageOfThread>> = Guarded::new(VecDeque::new());

#[cold]
fn send_through_main_thread(
    global: &JSGlobalObject,
    message: JSValue,
    is_internal: IsInternal,
    callback: JSValue,
) -> SerializeAndSendResult {
    let mode = match global.bun_vm().realm_state().ipc_is_advanced.get() {
        Some(true) => IPC::Mode::Advanced,
        _ => IPC::Mode::Json,
    };
    let mut data = Default::default();
    if IPC::serialize(mode, &mut data, global, message, is_internal).is_err() {
        return SerializeAndSendResult::Failure;
    }
    let vm = global.bun_vm();
    let message = MessageOfThread {
        data,
        callback: (callback.is_callable())
            .then(|| SharedCell::new(vm, callback.with_async_context_if_needed(global))),
        _main_thread: vm.ticket_of_root(),
    };
    MESSAGES_OF_THREADS.lock().push_back(message);
    js_threads::post_to_root(global, JSValue::UNDEFINED, |global, _| {
        send_messages_of_threads(global)
    });
    SerializeAndSendResult::Success
}

/// Before the main thread sends or disconnects too, since it can have joined the sender.
fn send_messages_of_threads(global: &JSGlobalObject) -> JsResult<()> {
    let vm = global.bun_vm();
    if !js_threads::enabled() || !vm.is_main_thread.get() {
        return Ok(());
    }
    let count = MESSAGES_OF_THREADS.lock().len();
    for message in (0..count).map_while(|_| MESSAGES_OF_THREADS.lock().pop_front()) {
        message.send(get_ipc_instance(vm).map(IPCInstance::data), global)?;
    }
    Ok(())
}

fn take_messages_of_threads(vm: &VirtualMachine) -> VecDeque<MessageOfThread> {
    if !js_threads::enabled() || !vm.is_main_thread.get() {
        return VecDeque::new();
    }
    core::mem::take(&mut *MESSAGES_OF_THREADS.lock())
}

/// `RuntimeHooks::send_last_messages_of_threads`
pub(crate) fn send_last_messages_of_threads(vm: &VirtualMachine) {
    #[inline(never)]
    fn send_all(vm: &VirtualMachine) {
        for mut message in take_messages_of_threads(vm) {
            let ipc = get_ipc_instance(vm).map(IPCInstance::data);
            if ipc.is_some_and(SendQueue::is_connected) {
                message.callback = None;
                crate::dispatch::fold(message.send(ipc, vm.global()));
            }
        }
    }
    bun_removable_features::call_removable!(Ipc, ReturnDefault, send_all, vm);
}

pub(crate) fn release_for_vm_teardown(vm: &VirtualMachine) {
    drop(take_messages_of_threads(vm));
}

fn note_disconnected(vm: &VirtualMachine) {
    if js_threads::enabled() {
        (vm.realm_state().ipc_is_disconnected).store(true, Ordering::SeqCst);
    }
}

pub(crate) fn disconnect(global: &JSGlobalObject) {
    let vm = global.bun_vm();
    note_disconnected(vm);
    if vm.is_js_thread() {
        return js_threads::post_to_root(global, JSValue::UNDEFINED, |global, _| {
            disconnect(global);
            Ok(())
        });
    }
    crate::dispatch::fold(send_messages_of_threads(global));
    if let Some(ipc) = get_ipc_instance(vm) {
        ipc.data().disconnect();
    }
}

/// A `Thread` that sends to the parent process has no `ipc`.
pub(crate) fn do_send(
    ipc: Option<&SendQueue>,
    global_object: &JSGlobalObject,
    [mut message, mut handle, options_, mut callback]: [JSValue; 4],
    from: FromEnum,
    peer_pid: u32,
) -> JsResult<bool> {
    #[cfg(not(windows))]
    let _ = peer_pid;

    let mut is_internal = IsInternal::External;
    if handle.is_callable() {
        callback = handle;
        handle = JSValue::UNDEFINED;
    } else if options_.is_callable() {
        callback = options_;
    } else if !options_.is_undefined() {
        global_object.validate_object("options", options_, Default::default())?;
        if options_
            .fast_get(global_object, bun_jsc::BuiltinName::internal)?
            .is_some_and(|v| v.to_boolean())
        {
            is_internal = IsInternal::Internal;
        }
    }

    let connected = match from {
        FromEnum::Process if js_threads::enabled() => global_object_connected_ipc(global_object),
        _ => ipc.is_some_and(SendQueue::is_connected),
    };
    if !connected {
        let msg = match from {
            FromEnum::Process => "Channel closed",
            FromEnum::Subprocess => "Subprocess.send() can only be used if an IPC channel is open.",
            FromEnum::SubprocessExited => {
                "Subprocess.send() cannot be used after the process has exited."
            }
        };
        let ex = global_object
            .err(
                bun_jsc::ErrorCode::IPC_CHANNEL_CLOSED,
                format_args!("{}", msg),
            )
            .to_js();
        return do_send_err(global_object, callback, ex, from);
    }

    if message.is_undefined() {
        return Err(global_object.throw_missing_arguments_value(&["message"]));
    }
    if !message.is_string()
        && !message.is_object()
        && !message.is_number()
        && !message.is_boolean()
        && !message.is_null()
    {
        return Err(global_object.throw_invalid_argument_type_value_one_of(
            b"message",
            b"string, object, number, or boolean",
            message,
        ));
    }

    let original_message = message;
    if !handle.is_undefined_or_null() {
        if ipc.is_none() {
            return Err(js_threads::throw_concurrent_access_error(
                global_object,
                "Only the main thread can pass a handle to process.send()",
            ));
        }
        let serialized_array: JSValue =
            IPC::ipc_serialize(global_object, message, handle, options_)?;
        if serialized_array.is_undefined_or_null() {
            handle = JSValue::UNDEFINED;
        } else {
            let serialized_handle = serialized_array.get_index(global_object, 0)?;
            let serialized_message = serialized_array.get_index(global_object, 1)?;
            handle = serialized_handle;
            message = serialized_message;
        }
    }

    let mut zig_handle: Option<Handle> = None;
    let mut pause_target = JSValue::UNDEFINED;
    let mut dup_err: Option<bun_sys::Error> = None;
    if !handle.is_undefined_or_null() {
        if let Some(listener) = Listener::from_js(&handle) {
            log!("got listener");
            match listener.listener.get() {
                crate::socket::listener::ListenerType::Uws(socket_uws) => {
                    // may need to handle ssl case
                    socket_uws.set_shared();
                    let fd = socket_uws.fd();
                    #[cfg(not(windows))]
                    match Handle::init_dup(fd, handle, false) {
                        Ok(h) => zig_handle = Some(h),
                        Err(e) => dup_err = Some(e),
                    }
                    #[cfg(windows)]
                    {
                        zig_handle = Handle::init_export(fd, peer_pid, handle, false);
                    }
                }
                #[cfg(windows)]
                crate::socket::listener::ListenerType::NamedPipe { .. } => {}
                crate::socket::listener::ListenerType::None => {}
            }
        } else if let Some(socket) = crate::socket::TCPSocket::from_js(&handle) {
            let fd = socket.socket.get().fd();
            if fd != bun_sys::Fd::INVALID {
                log!("got tcp socket fd");
                let keep_open = !options_.is_undefined_or_null()
                    && options_
                        .get(global_object, "keepOpen")?
                        .is_some_and(|v| v.to_boolean());
                if !keep_open {
                    pause_target = handle;
                }
                #[cfg(not(windows))]
                match Handle::init_dup(fd, handle, !keep_open) {
                    Ok(h) => zig_handle = Some(h),
                    Err(e) => dup_err = Some(e),
                }
                #[cfg(windows)]
                {
                    zig_handle = Handle::init_export(fd, peer_pid, handle, !keep_open);
                }
            }
        } else if let Some(udp) = handle.as_class_ref::<crate::socket::UDPSocket>() {
            if let Some(fd) = udp.native_fd() {
                log!("got udp socket fd");
                #[cfg(not(windows))]
                match Handle::init_dup(fd, handle, false) {
                    Ok(h) => zig_handle = Some(h),
                    Err(e) => dup_err = Some(e),
                }
                // The IPC frame format only carries TCP sockets.
                #[cfg(windows)]
                {
                    let _ = fd;
                    dup_err = Some(bun_sys::Error::from_code(
                        bun_sys::E::ENOTSUP,
                        bun_sys::Tag::write,
                    ));
                }
            }
        }
    }
    // serialize() already detached a non-keepOpen net.Socket; if it is not sent after all, close it
    // here (node: postSend on error). The handle's `close()`/`pause()` are calls of their own: what
    // one throws is reported (this host function is its landing frame), and the send goes on to
    // deliver its own result.
    let call_handle_method =
        |global_object: &JSGlobalObject, target: JSValue, name: &'static str| -> JsResult<()> {
            if target.is_object() {
                if let Some(f) = target.get(global_object, name)? {
                    if f.is_callable() {
                        crate::dispatch::fold(f.call(global_object, target, &[]).map(drop));
                    }
                }
            }
            Ok(())
        };
    let close_detached = |global_object: &JSGlobalObject, target: JSValue| {
        call_handle_method(global_object, target, "close")
    };

    if let Some(e) = dup_err {
        use bun_jsc::SysErrorJsc as _;
        close_detached(global_object, pause_target)?;
        return do_send_err(global_object, callback, e.to_js(global_object), from);
    }

    if zig_handle.is_none() {
        message = original_message;
        close_detached(global_object, pause_target)?;
        pause_target = JSValue::UNDEFINED;
    }

    let status = match ipc {
        Some(ipc) => {
            ipc.serialize_and_send(global_object, message, is_internal, callback, zig_handle)
        }
        None => send_through_main_thread(global_object, message, is_internal, callback),
    };

    if status != SerializeAndSendResult::Failure {
        call_handle_method(global_object, pause_target, "pause")?;
    }

    if status == SerializeAndSendResult::Failure {
        // The serializer rejected the message (cyclic JSON, uncloneable value): that is the error.
        let rejected = global_object.try_take_exception();
        close_detached(global_object, pause_target)?;
        if let Some(rejected) = rejected {
            return Err(global_object.throw_value(rejected));
        }
        let ex = global_object.create_type_error_instance(format_args!("process.send() failed"));
        ex.put(
            global_object,
            b"syscall",
            global_object.common_strings().write(),
        );
        return do_send_err(global_object, callback, ex, from);
    }

    // in the success or backoff case, serializeAndSend will handle calling the callback
    Ok(status == SerializeAndSendResult::Success)
}

pub(crate) fn emit_handle_ipc_message<'a>(
    cx: &mut JsScope<'a>,
    target: MessageTarget<'a>,
    message: ReceivedMessage<'a>,
    handle: JsLocal<'a>,
) -> JsResult<()> {
    let global_this = cx.global();
    let handle = handle.to_js();
    let (message, is_object) = match message {
        ReceivedMessage::Object(object) => (object.to_js(), true),
        ReceivedMessage::Primitive(primitive) => (primitive.to_js(), false),
    };
    match target {
        MessageTarget::Subprocess(subprocess) => {
            subprocess.handle_ipc_message(&DecodedIPCMessage::Data(message), handle)?;
        }
        MessageTarget::Missing | MessageTarget::Ignored(_) => {}
        MessageTarget::ThisProcess => {
            // Cluster-internal replies that carried a descriptor (shared dgram
            // sockets) are marked with cmd: "NODE_CLUSTER"; hand them straight to
            // the cluster's internal-message dispatcher instead of emitting a
            // process 'message' event, mirroring Node's NODE_-prefix routing.
            if is_object {
                if let Some(cmd) = message.get(global_this, "cmd")? {
                    if cmd.is_string() {
                        let cmd_str = cmd.to_bun_string(global_this)?;
                        if cmd_str.eq_ascii(b"NODE_CLUSTER") {
                            crate::node::node_cluster_binding::handle_internal_message_child(
                                global_this,
                                message,
                                handle,
                            )?;
                            return Ok(());
                        }
                    }
                }
            }
            let vm = global_this.bun_vm();
            if get_ipc_instance(vm).is_none() {
                // Channel already gone: a handle that finished adopting after EOF is still delivered, as in node.
                Process__emitMessageEvent(global_this, message, handle);
                return Ok(());
            }
            IPCInstance::handle_ipc_message(&DecodedIPCMessage::Data(message), handle)?;
        }
    }
    Ok(())
}

pub(crate) fn send<'a>(
    cx: &mut JsScope<'a>,
    message: JsLocal<'a>,
    handle: JsLocal<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> JsResult<bool> {
    bun_jsc::mark_binding!();
    let global = cx.global();
    let vm = global.bun_vm();
    send_messages_of_threads(global)?;
    let ipc = get_ipc_instance(vm).map(IPCInstance::data);
    #[cfg(windows)]
    let peer_pid = ipc.map_or(0, SendQueue::parent_pid);
    #[cfg(not(windows))]
    let peer_pid = 0;
    do_send(
        ipc,
        global,
        [
            message.to_js(),
            handle.to_js(),
            options.to_js(),
            callback.to_js(),
        ],
        FromEnum::Process,
        peer_pid,
    )
}

// `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle, so
// `&JSGlobalObject` is ABI-identical to a non-null `JSGlobalObject*` and C++
// mutating VM/process state through it is interior mutation invisible to Rust.
unsafe extern "C" {
    safe fn Process__emitMessageEvent(global: &JSGlobalObject, value: JSValue, handle: JSValue);
    safe fn Process__emitDisconnectEvent(global: &JSGlobalObject);
}

/// Child-side IPC channel: the send queue for the inherited channel fd.
pub(crate) struct IPCInstance {
    pub data: Attached<SendQueue>,
}

/// One channel per JS thread; the VMs of Workers and macros record no `PendingIpc`, so theirs stay `None`.
#[thread_local]
static CHANNEL: core::cell::Cell<Option<&'static IPCInstance>> = core::cell::Cell::new(None);

impl IPCInstance {
    #[inline]
    pub(crate) fn data(&self) -> &SendQueue {
        &self.data
    }

    /// Dispatches a decoded IPC message (and optional handle) to the JS `process` listeners.
    pub(crate) fn handle_ipc_message(message: &DecodedIPCMessage, handle: JSValue) -> JsResult<()> {
        let vm = VirtualMachine::get();
        let global_this = vm.global();

        match *message {
            DecodedIPCMessage::Version(v) => {
                bun_core::scoped_log!(IPC, "Parent IPC version is {}", v);
            }
            DecodedIPCMessage::Data(data) => {
                bun_core::scoped_log!(IPC, "Received IPC message from parent");
                let _entered = vm.enter_event_loop_scope();
                Process__emitMessageEvent(global_this, data, handle);
            }
            DecodedIPCMessage::Internal(data) => {
                bun_core::scoped_log!(IPC, "Received IPC internal message from parent");
                let _entered = vm.enter_event_loop_scope();
                crate::node::node_cluster_binding::handle_internal_message_child(
                    global_this,
                    data,
                    handle,
                )?;
            }
        }
        Ok(())
    }

    /// Tears down the IPC channel and emits the disconnect events on `process`.
    pub(crate) fn handle_ipc_close() {
        bun_core::scoped_log!(IPC, "IPCInstance#handleIPCClose");
        let vm = VirtualMachine::get();
        note_disconnected(vm);
        crate::jsc_hooks::ipc_child_singleton_deinit();
        {
            let _entered = vm.enter_event_loop_scope();
            // On the next tick, so that it comes after the callbacks of the messages that never went out.
            let emit = bun_jsc::JSFunction::create(
                vm.global(),
                "",
                crate::generated_bindgen::ipc_host::Bun__IPC__emitProcessDisconnectEvent,
                0,
                Default::default(),
            );
            if let Err(err) = JSValue::call_next_tick_1(emit, vm.global(), JSValue::UNDEFINED) {
                let _ = bun_jsc::task::report_error_or_terminate(vm.global(), err);
            }
        }
        // Group is embedded in RareData and shared with subprocess IPC; nothing
        // to free here.
        vm.channel_ref.disable();
    }
}

/// Returns the initialized IPC instance, lazily creating it from the VM's
/// recorded `PendingIpc`.
pub(crate) fn get_ipc_instance(vm: &VirtualMachine) -> Option<&'static IPCInstance> {
    if let Some(inst) = CHANNEL.get() {
        return Some(inst);
    }
    if bun_removable_features::is_removed(bun_removable_features::Feature::Ipc)
        && bun_removable_features::is_removed(bun_removable_features::Feature::Spawn)
    {
        return None;
    }
    let pending = vm.pending_ipc.take()?;
    let fd = pending.fd;
    let mode = if pending.advanced {
        IPC::Mode::Advanced
    } else {
        IPC::Mode::Json
    };
    bun_core::scoped_log!(IPC, "getIPCInstance {:?}", fd);

    vm.event_loop().ensure_waker();

    #[cfg(not(windows))]
    let data = {
        let Ok(data) = SendQueue::open(mode, Some(IPC::SendQueueOwner::Instance), vm, fd) else {
            bun_core::warn!("Unable to start IPC socket");
            return None;
        };
        if let Some(socket) = data.get_socket() {
            socket.set_timeout(0);
        }

        data
    };

    #[cfg(windows)]
    let data = {
        let data = SendQueue::new(mode, Some(IPC::SendQueueOwner::Instance));
        if data.windows_configure_client(fd).is_err() {
            bun_core::warn!("Unable to start IPC pipe '{:?}'", fd);
            return None;
        }

        data
    };

    let instance: &'static IPCInstance = Box::leak(Box::new(IPCInstance { data }));
    CHANNEL.set(Some(instance));

    instance.data().write_version_packet(vm.global());

    Some(instance)
}

// HOST_EXPORT(Bun__GlobalObject__connectedIPC, c)
pub(crate) fn global_object_connected_ipc(global: &JSGlobalObject) -> bool {
    let realm = global.bun_vm().realm_state();
    if realm.ipc_is_disconnected.load(Ordering::SeqCst) {
        return false;
    }
    match CHANNEL.get() {
        Some(inst) => inst.data().is_connected(),
        None => global_object_has_ipc(global),
    }
}

// HOST_EXPORT(Bun__GlobalObject__hasIPC, c)
pub(crate) fn global_object_has_ipc(global: &JSGlobalObject) -> bool {
    let vm = global.bun_vm();
    if vm.is_js_thread() {
        return vm.realm_state().ipc_is_advanced.get().is_some();
    }
    CHANNEL.get().is_some() || vm.pending_ipc.get().is_some()
}

/// When IPC environment variables are passed, the socket is not immediately opened,
/// but rather we wait for process.on('message') or process.send() to be called, THEN
/// we open the socket. This is to avoid missing messages at the start of the program.
// HOST_EXPORT(Bun__ensureProcessIPCInitialized, c)
pub(crate) fn ensure_process_ipc_initialized(global: &JSGlobalObject) {
    let _ = get_ipc_instance(global.bun_vm());
}

// HOST_EXPORT(Bun__deliverHeldIPCMessage, c)
pub(crate) fn deliver_held_ipc_message(global: &JSGlobalObject, message: JSValue, fd: JSValue) {
    crate::dispatch::fold(if fd.is_undefined() {
        IPCInstance::handle_ipc_message(&DecodedIPCMessage::Data(message), fd)
    } else {
        IPC::deliver_held_handle(global, message, fd)
    });
}
