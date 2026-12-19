// Most of this code should be rewritten.
// - Usage of jsc.Strong.Optional here is likely to cause memory leaks.
// - These sequence numbers and ACKs shouldn't exist from JavaScript's perspective
//   at all. It should happen in the protocol before it reaches JS.
// - We should not be creating JSFunction's in process.nextTick.

use crate::ipc::{IsInternal, SerializeAndSendResult};
use bun_jsc::bindgen::{Callable, JsLocal, JsScope};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSGlobalObject, JSObject, JSValue, JsResult, StrongOptional};

use crate::api::bun::subprocess::Subprocess;
use crate::generated_bindgen::node_cluster_binding::{
    BindAddress, BindAddressType, BindResult, BoundHandle,
};

// Struct lives in `crate::ipc` —
// `SendQueue` stores one inline so it must live at that tier. Re-exported here so
// existing `bun_runtime` paths (`node_cluster_binding::InternalMsgHolder`) keep working.
pub(crate) use crate::ipc::InternalMsgHolder;

bun_output::declare_scope!(IPC, visible);

// ArrayHashMap::new() is not const, so the global is lazily seeded on first
// access via `with_child_singleton()`.
// One for each JS thread: a `Strong` belongs to the VM that made it.
#[thread_local]
pub(crate) static CHILD_SINGLETON: bun_ptr::JsCell<Option<InternalMsgHolder>> =
    bun_ptr::JsCell::new(None);

#[inline]
fn with_child_singleton<R>(f: impl FnOnce(&mut InternalMsgHolder) -> R) -> R {
    CHILD_SINGLETON.with_mut(|singleton| f(singleton.get_or_insert_default()))
}

pub(crate) fn on_internal_message_child<'a>(
    cx: &mut JsScope<'a>,
    worker: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> JsResult<()> {
    bun_output::scoped_log!(IPC, "onInternalMessageChild");
    let global = cx.global();
    let messages = with_child_singleton(|singleton| {
        // TODO: we should not create two jsc.Strong.Optional here. If absolutely necessary, a single Array. should be all we use.
        singleton.worker = StrongOptional::create(worker.to_js(), global);
        singleton.cb = StrongOptional::create(callback.to_js(), global);
        core::mem::take(&mut singleton.messages)
    });
    for message in messages {
        if let Some(message) = message.get() {
            handle_internal_message_child(global, message, JSValue::NULL)?;
        }
    }
    Ok(())
}

pub(crate) fn is_child_listening() -> bool {
    with_child_singleton(|singleton| singleton.is_ready())
}

pub(crate) fn handle_internal_message_child(
    global: &JSGlobalObject,
    message: JSValue,
    handle: JSValue,
) -> JsResult<()> {
    bun_output::scoped_log!(IPC, "handleInternalMessageChild");

    // A worker that hasn't loaded node:cluster has no server to close first. If it loads later, it finds the message.
    if !is_child_listening()
        && message.is_object()
        && let Some(act) = message.get(global, "act")?
        && act.is_string()
        && act.to_bun_string(global)?.eq_ascii(b"disconnect")
    {
        crate::hw_exports::close_child_ipc(global);
    }

    let listener = with_child_singleton(|it| it.cb.get().zip(it.worker.get()));
    let Some((cb, worker)) = listener else {
        // Queued messages drop their handle; the cluster listener is
        // installed before any handle-bearing reply can arrive.
        with_child_singleton(|singleton| singleton.enqueue(message, global));
        return Ok(());
    };
    global.bun_vm().event_loop().run_callback(
        bun_event_loop::ContextId::NONE,
        cb,
        global,
        worker,
        &[message, handle],
    );
    Ok(())
}

pub(crate) fn send_helper_primary<'a>(
    cx: &mut JsScope<'a>,
    process_handle: Option<&bun_ptr::RefPtr<Subprocess>>,
    message: JsLocal<'a, JSObject>,
    handle: Option<JsLocal<'a, JSObject>>,
    callback: Option<JsLocal<'a, Callable>>,
) -> JsResult<Option<bool>> {
    bun_output::scoped_log!(IPC, "sendHelperPrimary");

    // `cluster.Worker({ process })` accepts any object, so `process[kHandle]`
    // is `undefined` unless `cluster.fork()` created the process; Node's
    // `sendHelper` returns false for a worker with no IPC channel.
    let Some(subprocess) = process_handle else {
        return Ok(None);
    };
    let global = cx.global();
    let message = message.to_js();

    let Some(ipc_data) = subprocess.ipc() else {
        return Ok(None);
    };

    let mut native_handle: Option<crate::ipc::Handle> = None;
    if let Some(handle) = handle {
        let handle = handle.to_js();
        let Some(fd_value) = handle.get(global, "fd")? else {
            return Err(global.throw(format_args!("cluster handle is missing 'fd'")));
        };
        if !fd_value.is_number() {
            return Err(global.throw_invalid_argument_type_value("handle.fd", "number", fd_value));
        }
        #[cfg(not(windows))]
        let native_fd = {
            let raw_fd = fd_value.to_int32();
            if raw_fd < 0 {
                return Ok(None);
            }
            bun_sys::Fd::from_crt(raw_fd)
        };
        #[cfg(windows)]
        let native_fd = {
            let raw = fd_value.to_number(global)?;
            if !(raw.is_finite() && raw >= 0.0) {
                return Ok(None);
            }
            bun_sys::Fd::from_system(raw as u64 as usize as *mut core::ffi::c_void)
        };
        message.put(global, b"$hasHandle", JSValue::TRUE);
        #[cfg(windows)]
        {
            if subprocess.has_exited() {
                return Ok(None);
            }
            let peer_pid = subprocess.pid() as u32;
            native_handle = crate::ipc::Handle::init_export(native_fd, peer_pid, handle, false);
            if native_handle.is_none() {
                return Ok(None);
            }
        }
        #[cfg(not(windows))]
        {
            native_handle = match crate::ipc::Handle::init_dup(native_fd, handle, false) {
                Ok(h) => Some(h),
                Err(_) => return Ok(None),
            };
        }
    }
    let this_seq = ipc_data.internal_msg_queue.with_mut(|q| {
        let seq = q.seq;
        if let Some(callback) = callback
            && !ipc_data.close_event_sent.get()
        {
            q.callbacks
                .put(seq, StrongOptional::create(callback.to_js(), global));
        }
        q.seq = seq.wrapping_add(1);
        seq
    });
    if callback.is_some() {
        if let Some(h) = &mut native_handle {
            h.cluster_seq = Some(this_seq);
        }
    }

    // sequence number for InternalMsgHolder
    message.put(global, b"seq", JSValue::js_number(this_seq as f64));

    // similar code as bun.jsc.Subprocess.doSend
    #[cfg(debug_assertions)]
    {
        let mut formatter = bun_jsc::console_object::Formatter::new(global);
        bun_output::scoped_log!(
            IPC,
            "primary: {}",
            bun_jsc::console_object::formatter::ZigFormatter::new(&mut formatter, message)
        );
    }

    let success = ipc_data.serialize_and_send(
        global,
        message,
        IsInternal::Internal,
        JSValue::NULL,
        native_handle,
    );
    Ok(match success {
        SerializeAndSendResult::Success => Some(true),
        SerializeAndSendResult::Backoff => Some(false),
        SerializeAndSendResult::Failure => None,
    })
}

pub(crate) fn on_internal_message_primary<'a>(
    cx: &mut JsScope<'a>,
    handle: Option<&bun_ptr::RefPtr<Subprocess>>,
    worker: JsLocal<'a>,
    callback: JsLocal<'a>,
) {
    // Same guard as `send_helper_primary`: nothing to subscribe to when the
    // worker's process has no native child handle.
    let Some(subprocess) = handle else {
        return;
    };
    let Some(ipc_data) = subprocess.ipc() else {
        return;
    };
    let global = cx.global();
    // TODO: remove these strongs.
    ipc_data.internal_msg_queue.with_mut(|q| {
        q.worker = StrongOptional::create(worker.to_js(), global);
        q.cb = StrongOptional::create(callback.to_js(), global);
    });
}

pub(crate) fn handle_internal_message_primary(
    global: &JSGlobalObject,
    subprocess: &Subprocess,
    message: JSValue,
) -> JsResult<()> {
    let Some(ipc_data) = subprocess.ipc() else {
        return Ok(());
    };

    if !message.is_object() || !ipc_data.internal_msg_queue.get().is_ready() {
        return Ok(());
    }

    let event_loop = global.bun_vm().event_loop();

    // TODO: investigate if "ack" and "seq" are observable and if they're not, remove them entirely.
    if let Some(p) = message.get(global, "ack")? {
        if let Some(ack) = p.get_int32() {
            let entry = ipc_data.internal_msg_queue.with_mut(|q| {
                let cb = q.callbacks.get(&ack).and_then(|s| s.get());
                q.callbacks.swap_remove(&ack);
                cb.zip(q.worker.get())
            });
            if let Some((cb, worker)) = entry {
                event_loop.run_callback(
                    subprocess.context,
                    cb,
                    global,
                    worker,
                    &[
                        message,
                        JSValue::NULL, // handle
                    ],
                );
                return Ok(());
            }
        }
    }
    let (cb, worker) = {
        let q = ipc_data.internal_msg_queue.get();
        (q.cb.get().unwrap(), q.worker.get().unwrap())
    };
    event_loop.run_callback(
        subprocess.context,
        cb,
        global,
        worker,
        &[
            message,
            JSValue::NULL, // handle
        ],
    );
    Ok(())
}

//
//
//

pub(crate) fn set_ref(enabled: bool) {
    let vm = VirtualMachine::get();
    vm.channel_ref_overridden.set(true);
    if enabled {
        vm.channel_ref.ref_(vm.loop_ctx());
    } else {
        vm.channel_ref.unref(vm.loop_ctx());
    }
}

pub(crate) fn count_ref(is_added: bool) {
    let vm = VirtualMachine::get();
    vm.channel_counted_refs
        .update(|refs| if is_added { refs + 1 } else { refs - 1 });
    // A channel that is not open would never see the parent disconnect. It takes the ref when it opens.
    if !is_added || crate::ipc_host::was_channel_opened() {
        update_channel_ref(vm, is_added);
    }
}

// HOST_EXPORT(Bun__didChangeChannelListeners, c)
pub(crate) fn did_change_channel_listeners(global: &JSGlobalObject, count: i32, is_added: bool) {
    let vm = global.bun_vm();
    vm.channel_listeners.set(count);
    update_channel_ref(vm, is_added);
}

pub(crate) fn update_channel_ref(vm: &VirtualMachine, is_added: bool) {
    if vm.channel_ref_overridden.get() {
        return;
    }
    let counted = vm.channel_counted_refs.get();
    let mut refs = i64::from(vm.channel_listeners.get()) + counted;
    // What a program takes away, it takes from Node's count, which has both listeners of a cluster worker.
    if counted < 0 {
        if should_ignore_one_disconnect_event_listener(vm.global()) {
            refs += 1;
        } else if is_cluster_worker_yet_to_be_set_up(vm.global()) {
            refs += 2;
        }
    }
    if is_added && refs > 0 {
        vm.channel_ref.ref_(vm.loop_ctx());
    } else if !is_added && refs <= 0 {
        vm.channel_ref.unref(vm.loop_ctx());
    }
}

pub(crate) fn channel_ignore_one_disconnect_event_listener() {
    let vm = VirtualMachine::get();
    vm.channel_ref_should_ignore_one_disconnect_event_listener
        .set(true);
}

/// Node sets every worker up at startup, which adds a 'message' and a 'disconnect' listener.
// HOST_EXPORT(Bun__isClusterWorkerYetToBeSetUp, c)
pub(crate) fn is_cluster_worker_yet_to_be_set_up(global: &JSGlobalObject) -> bool {
    !should_ignore_one_disconnect_event_listener(global)
        && bun_core::env_var::NODE_UNIQUE_ID.get_not_empty().is_some()
        && bun_core::env_var::BUN_CHANNEL_NOT_CLUSTER.get().is_none()
}

// HOST_EXPORT(Bun__shouldIgnoreOneDisconnectEventListener, c)
pub(crate) fn should_ignore_one_disconnect_event_listener(global: &JSGlobalObject) -> bool {
    let vm = global.bun_vm();
    vm.channel_ref_should_ignore_one_disconnect_event_listener
        .get()
}

pub(crate) fn cluster_raw_bind<'a>(
    cx: &mut JsScope<'a>,
    address_type: BindAddressType<'a>,
    address: BindAddress<'a>,
    port: f64,
    flags: i32,
    #[cfg_attr(not(windows), expect(unused_variables))] is_shared: bool,
) -> JsResult<BindResult> {
    crate::permission::check(cx.global(), crate::permission::Scope::Net, b"")?;
    let port = port as i32;

    #[cfg(windows)]
    {
        match address_type {
            BindAddressType::Udp(_) => return Ok(BindResult::Errno(-bun_sys::UV_E::NOTSUP)),
            BindAddressType::Family(family) if family == -1.0 => {
                return Ok(BindResult::Errno(-bun_sys::UV_E::NOTSUP));
            }
            BindAddressType::Family(_) | BindAddressType::Ignored(_) => {}
        }

        let (host_owned, fallback_host) = match address {
            BindAddress::Text(host) => (bun_core::ZBox::from_bytes(host), None),
            BindAddress::Ignored(_) => (bun_core::ZBox::from_bytes(b"::"), Some(c"0.0.0.0")),
        };

        let options: core::ffi::c_int = if flags & 1 != 0 {
            bun_uws::LIBUS_SOCKET_IPV6_ONLY
        } else {
            0
        };

        let mut out_port: core::ffi::c_int = 0;
        let mut err: core::ffi::c_int = 0;
        let mut fd = bun_uws::socket_transfer::bsd_create_bound_socket(
            host_owned.as_zstr().into(),
            if port >= 0 { port } else { 0 },
            options,
            is_shared.into(),
            &mut out_port,
            &mut err,
        );
        const WSAEADDRINUSE: core::ffi::c_int = 10048;
        if fd == bun_uws::LIBUS_SOCKET_DESCRIPTOR::MAX && err != WSAEADDRINUSE {
            if let Some(v4) = fallback_host {
                let mut err2: core::ffi::c_int = 0;
                let retry = bun_uws::socket_transfer::bsd_create_bound_socket(
                    v4.into(),
                    if port >= 0 { port } else { 0 },
                    options,
                    is_shared.into(),
                    &mut out_port,
                    &mut err2,
                );
                if retry != bun_uws::LIBUS_SOCKET_DESCRIPTOR::MAX {
                    err = 0;
                    fd = retry;
                }
            }
        }
        if fd == bun_uws::LIBUS_SOCKET_DESCRIPTOR::MAX {
            return Ok(BindResult::Errno(match err {
                0 => bun_errno::uv::UV_UNKNOWN,
                err => bun_errno::uv_translate_sys_error(err),
            }));
        }

        return Ok(BindResult::Handle(BoundHandle {
            fd: fd as u64,
            port: out_port,
        }));
    }
    #[cfg(not(windows))]
    {
        use bun_sys::Fd;
        use bun_sys::net::{Address, bind, getsockname, setsockopt_int};
        use core::ffi::c_int;
        use core::net::{Ipv4Addr, Ipv6Addr};

        use bun_uws::udp::raw::{bsd_close_socket, bsd_create_socket};

        fn create_and_bind(
            family: c_int,
            socktype: c_int,
            flags: i32,
            address: &[u8],
        ) -> Result<Fd, i32> {
            let mut err: c_int = 0;
            let fd = bsd_create_socket(family, socktype, 0, &mut err);
            if fd < 0 {
                return Err(-err);
            }
            let fd = Fd::from_native(fd);

            let is_udp = socktype == libc::SOCK_DGRAM;
            if !is_udp || flags & 0x4 != 0 {
                #[cfg(any(target_os = "macos", target_os = "ios", target_os = "freebsd"))]
                if is_udp {
                    let _ = setsockopt_int(fd, libc::SOL_SOCKET, libc::SO_REUSEPORT, 1);
                }
                let _ = setsockopt_int(fd, libc::SOL_SOCKET, libc::SO_REUSEADDR, 1);
            }
            if !is_udp
                && flags & 0x2 != 0
                && let Err(err) = setsockopt_int(fd, libc::SOL_SOCKET, libc::SO_REUSEPORT, 1)
            {
                bsd_close_socket(fd.native());
                return Err(-i32::from(err.errno));
            }
            if family == libc::AF_INET6 {
                let _ = setsockopt_int(fd, libc::IPPROTO_IPV6, libc::IPV6_V6ONLY, flags & 0x1);
            }

            if let Err(err) = bind(fd, address) {
                bsd_close_socket(fd.native());
                return Err(-i32::from(err.errno));
            }
            Ok(fd)
        }

        fn bind_pipe(address: BindAddress<'_>) -> BindResult {
            let BindAddress::Text(path_bytes) = address else {
                return BindResult::Errno(-(libc::EINVAL));
            };
            let mut err: c_int = 0;
            // SAFETY: `path_bytes` is readable for its length, and `err` is a live local.
            let fd = unsafe {
                bun_uws::socket_transfer::bsd_create_bound_socket_unix(
                    path_bytes.as_ptr().cast(),
                    path_bytes.len(),
                    &raw mut err,
                )
            };
            if fd < 0 {
                return BindResult::Errno(-err);
            }
            BindResult::Handle(BoundHandle {
                fd: fd as u64,
                port: -1,
            })
        }

        let (family, socktype) = match address_type {
            BindAddressType::Udp(b"udp6") => (libc::AF_INET6, libc::SOCK_DGRAM),
            BindAddressType::Udp(_) => (libc::AF_INET, libc::SOCK_DGRAM),
            BindAddressType::Family(6.0) => (libc::AF_INET6, libc::SOCK_STREAM),
            BindAddressType::Family(-1.0) => return Ok(bind_pipe(address)),
            BindAddressType::Family(_) | BindAddressType::Ignored(_) => {
                (libc::AF_INET, libc::SOCK_STREAM)
            }
        };

        let bound = if let BindAddress::Text(addr_bytes) = address {
            let mut addr_z: [u8; 256] = [0; 256];
            let Some(host) = bun_core::strings::copy_z(&mut addr_z, addr_bytes) else {
                return Ok(BindResult::Errno(-(libc::EINVAL)));
            };

            let parsed = bun_core::ip_address::parse_strict(addr_bytes)
                .filter(|ip| ip.is_ipv6() == (family == libc::AF_INET6));
            let address = if let Some(ip) = parsed {
                Address::from_ip(ip, port as u16)
            } else {
                let mut hints: libc::addrinfo = bun_core::ffi::zeroed();
                hints.ai_family = family;
                hints.ai_socktype = socktype;
                let list = bun_dns::AddrInfoList::lookup(Some(host), None, Some(&hints));
                let Some(first) = list.iter().flat_map(|list| list.addresses()).next() else {
                    return Ok(BindResult::Errno(-(libc::EINVAL)));
                };
                let mut address = Address::from_bytes(first);
                address.set_port(port as u16);
                address
            };
            create_and_bind(family, socktype, flags, address.as_bytes())
        } else {
            let any6 = Address::from_ip(Ipv6Addr::UNSPECIFIED.into(), port as u16);
            match create_and_bind(libc::AF_INET6, socktype, flags, any6.as_bytes()) {
                Err(e) if e != -(libc::EADDRINUSE) => {
                    let any4 = Address::from_ip(Ipv4Addr::UNSPECIFIED.into(), port as u16);
                    create_and_bind(libc::AF_INET, socktype, flags, any4.as_bytes())
                }
                result => result,
            }
        };
        let fd = match bound {
            Ok(fd) => fd,
            Err(e) => return Ok(BindResult::Errno(e)),
        };

        let bound_port = getsockname(fd).ok().and_then(|addr| addr.port());
        Ok(BindResult::Handle(BoundHandle {
            fd: fd.native() as u64,
            port: bound_port.map_or(port, i32::from),
        }))
    }
}

/// Returns 0 if `fd` is an unconnected socket of the wanted type that this thread doesn't listen on, or a negative errno.
pub(crate) fn cluster_validate_fd(fd: f64, want_dgram: bool) -> i32 {
    #[cfg(not(windows))]
    {
        let number = fd;
        let fd = number as i32;
        // Reject a fractional fd like 3.5 instead of truncating it.
        if f64::from(fd) != number {
            return -bun_sys::UV_E::INVAL;
        }
        if fd < 0 {
            return -bun_sys::UV_E::BADF;
        }
        let wanted = if want_dgram {
            libc::SOCK_DGRAM
        } else {
            libc::SOCK_STREAM
        };
        let fd = bun_sys::Fd::from_native(fd);
        // node's createServerHandle: EINVAL for anything that cannot listen (e.g. a connected stdio socketpair), fd left untouched.
        if bun_sys::net::socket_type(fd) != Some(wanted)
            || (!want_dgram && bun_sys::net::is_connected(fd))
        {
            return -bun_sys::UV_E::INVAL;
        }
        if !want_dgram && VirtualMachine::get().uws_loop().listens_on(fd.native()) {
            return -bun_sys::UV_E::EXIST;
        }
        0
    }
    #[cfg(windows)]
    {
        let _ = (fd, want_dgram);
        -bun_sys::UV_E::INVAL
    }
}

/// Never connected. A socket that has lost its peer has no peer name either, but it has the rest of its input to read.
pub(crate) fn is_unconnected_stream(fd: f64) -> bool {
    #[cfg(not(windows))]
    {
        use bun_sys::posix::{PollFd, poll};
        let has_input = || {
            let mut fds = [PollFd {
                fd: fd as i32,
                events: libc::POLLIN,
                revents: 0,
            }];
            poll(&mut fds, 0).is_ok() && fds[0].revents & libc::POLLIN != 0
        };
        cluster_validate_fd(fd, false) == 0 && !has_input()
    }
    #[cfg(windows)]
    {
        let _ = fd;
        false
    }
}

pub(crate) fn cluster_close_handle(fd: f64) {
    if fd.is_finite() && fd >= 0.0 {
        bun_uws::socket_transfer::bsd_close_socket(fd as u64 as bun_uws::LIBUS_SOCKET_DESCRIPTOR);
    }
}

pub(crate) fn reserve_named_pipe(cx: &mut JsScope<'_>, path: &[u8]) -> JsResult<f64> {
    crate::permission::check(cx.global(), crate::permission::Scope::Net, path)?;
    #[cfg(windows)]
    {
        use std::os::windows::io::IntoRawHandle as _;
        Ok(match bun_io::PipeServer::reserve(path) {
            Ok(handle) => handle.into_raw_handle().expose_provenance() as f64,
            Err(err) => f64::from(err.js_errno()),
        })
    }
    #[cfg(not(windows))]
    Ok(f64::from(-bun_sys::UV_E::NOTSUP))
}

pub(crate) fn release_named_pipe(handle: f64) {
    #[cfg(windows)]
    {
        use std::os::windows::io::{FromRawHandle as _, OwnedHandle};
        let handle = core::ptr::with_exposed_provenance_mut(handle as usize);
        // SAFETY: `bound_handle.ts` passes what `reserve_named_pipe` returned, once.
        drop(unsafe { OwnedHandle::from_raw_handle(handle) });
    }
    #[cfg(not(windows))]
    let _ = handle;
}

pub(crate) fn cluster_sock_name(cx: &mut JsScope<'_>, fd: f64) -> JsResult<JSValue> {
    let address = bun_sys::net::getsockname(bun_sys::Fd::from_native(fd as _)).ok();
    (address.as_ref().and_then(|it| it.octets_and_port()))
        .and_then(|(ip, port)| crate::socket::SocketAddress::init(ip, port).ok())
        .map_or(Ok(JSValue::UNDEFINED), |it| it.into_dto(cx.global()))
}
