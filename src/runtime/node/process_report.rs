//! The `libuv` section of `process.report`: what the event loop of this thread waits for.

use core::ffi::c_void;

use bun_core::{String as BunString, Timespec, TimespecMockMode};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSValue, JsClass};
use bun_uws::{OpenSocket, SocketKind};

use crate::api::bun::subprocess::Subprocess;
use crate::node::node_fs_stat_watcher::StatWatcher;
use crate::node::node_fs_watcher::FSWatcher;
use crate::server::{DebugHTTPSServer, DebugHTTPServer, HTTPSServer, HTTPServer, NewServer};
use crate::socket::udp_socket::UDPSocket;
use crate::socket::{Listener, NewSocket, TCPSocket, TLSSocket, listener::ListenerType};

/// `ReportedHandle::Kind` in BunProcessReportHandles.cpp
#[repr(u8)]
#[derive(Clone, Copy)]
enum Kind {
    Stream,
    Datagram,
    Process,
    FsEvent,
    FsPoll,
    Timer,
    Loop,
}

/// `ReportedHandle` in BunProcessReportHandles.cpp
#[repr(C)]
struct Handle {
    kind: Kind,
    is_active: bool,
    is_referenced: bool,
    is_readable: bool,
    is_writable: bool,
    fd_or_pid: i32,
    address: usize,
    /// The bytes yet to be written, the milliseconds until the timer fires, or the idle seconds of the loop.
    amount: f64,
    path: BunString,
}

impl Handle {
    fn new<T>(kind: Kind, owner: &T, is_referenced: bool) -> Self {
        Self {
            kind,
            is_active: true,
            is_referenced,
            is_readable: false,
            is_writable: false,
            fd_or_pid: -1,
            address: core::ptr::from_ref(owner) as usize,
            amount: 0.0,
            path: BunString::EMPTY,
        }
    }

    #[optimize(size)]
    fn of_socket(socket: &OpenSocket, is_referenced: bool, write_queue_size: u64) -> Self {
        Self {
            is_readable: socket.is_readable,
            is_writable: socket.is_writable,
            fd_or_pid: socket.fd,
            address: socket.address,
            amount: write_queue_size as f64,
            ..Self::new(Kind::Stream, socket, is_referenced)
        }
    }
}

struct OwnedSocket {
    fd: i32,
    is_referenced: bool,
    write_queue_size: u64,
}

#[optimize(size)]
fn socket<const SSL: bool>(socket: &NewSocket<SSL>) -> Option<OwnedSocket> {
    let fd = socket.socket.get().fd();
    fd.is_valid().then(|| OwnedSocket {
        fd: fd.native(),
        is_referenced: socket.is_reffed(),
        write_queue_size: socket.write_queue_size(),
    })
}

#[optimize(size)]
fn listener(listener: &Listener) -> Option<OwnedSocket> {
    let ListenerType::Uws(socket) = listener.listener.get() else {
        return None;
    };
    Some(OwnedSocket {
        fd: socket.fd().native(),
        is_referenced: listener.poll_ref.is_active(),
        write_queue_size: 0,
    })
}

#[optimize(size)]
fn server<const SSL: bool, const DEBUG: bool>(
    server: &NewServer<SSL, DEBUG>,
) -> Option<OwnedSocket> {
    Some(OwnedSocket {
        fd: server.listener_fd()?.native(),
        is_referenced: server.poll_ref.is_active(),
        write_queue_size: 0,
    })
}

#[optimize(size)]
fn channel_to_child(child: &Subprocess<'static>) -> Option<OwnedSocket> {
    Some(OwnedSocket {
        fd: child.ipc()?.fd()?.native(),
        is_referenced: child.process.keeps_event_loop_alive(),
        write_queue_size: 0,
    })
}

#[optimize(size)]
fn of<T: JsClass, R>(object: JSValue, describe: impl FnOnce(&T) -> Option<R>) -> Option<R> {
    describe(&*object.as_class_ref::<T>()?)
}

#[optimize(size)]
fn owned_socket(object: JSValue) -> Option<OwnedSocket> {
    of::<TCPSocket, _>(object, socket)
        .or_else(|| of::<TLSSocket, _>(object, socket))
        .or_else(|| of::<Listener, _>(object, listener))
        .or_else(|| of::<HTTPServer, _>(object, server))
        .or_else(|| of::<HTTPSServer, _>(object, server))
        .or_else(|| of::<DebugHTTPServer, _>(object, server))
        .or_else(|| of::<DebugHTTPSServer, _>(object, server))
        .or_else(|| of::<Subprocess<'static>, _>(object, channel_to_child))
}

#[optimize(size)]
fn handle(object: JSValue) -> Option<Handle> {
    let udp = |socket: &UDPSocket| {
        let fd = socket.get_fd();
        (fd >= 0).then(|| Handle {
            fd_or_pid: fd,
            ..Handle::new(Kind::Datagram, socket, socket.poll_ref.is_active())
        })
    };
    let process = |child: &Subprocess<'static>| {
        (!child.has_exited()).then(|| Handle {
            fd_or_pid: child.pid(),
            ..Handle::new(Kind::Process, child, child.process.keeps_event_loop_alive())
        })
    };
    let fs_event = |watcher: &FSWatcher| {
        Some(Handle {
            path: BunString::clone_utf8(watcher.watched_path()?),
            ..Handle::new(Kind::FsEvent, watcher, watcher.keeps_event_loop_alive())
        })
    };
    let fs_poll = |watcher: &StatWatcher| {
        Some(Handle {
            path: BunString::clone_utf8(watcher.watched_path()?),
            ..Handle::new(Kind::FsPoll, watcher, watcher.keeps_event_loop_alive())
        })
    };
    of(object, udp)
        .or_else(|| of(object, process))
        .or_else(|| of(object, fs_event))
        .or_else(|| of(object, fs_poll))
}

/// # Safety
/// `objects` points at `count` live values. `report` takes `context`, and borrows the handle.
#[unsafe(no_mangle)]
#[optimize(size)]
unsafe extern "C" fn Bun__describeHandlesForReport(
    vm: &VirtualMachine,
    objects: *const JSValue,
    count: usize,
    context: *mut c_void,
    report: unsafe extern "C" fn(*mut c_void, &Handle),
) {
    // SAFETY: fn contract.
    let objects = unsafe { bun_core::ffi::slice(objects, count) };
    // SAFETY: fn contract.
    let report = |handle: Handle| unsafe { report(context, &handle) };

    let timers = crate::jsc_hooks::timer_all_of(vm);
    let due = timers.first_deadline();
    let now = Timespec::now(TimespecMockMode::ForceRealTime);
    report(Handle {
        is_active: due.is_some(),
        amount: due.map_or(0.0, |due| (due.ms() - now.ms()) as f64),
        ..Handle::new(Kind::Timer, timers, timers.active_timer_count.get() > 0)
    });

    objects.iter().copied().filter_map(handle).for_each(report);

    let owned: Vec<_> = objects.iter().copied().filter_map(owned_socket).collect();
    vm.uws_loop().for_each_socket(&mut |_, ref socket| {
        report(match owned.iter().find(|owned| owned.fd == socket.fd) {
            Some(owned) => Handle::of_socket(socket, owned.is_referenced, owned.write_queue_size),
            None if socket.kind == SocketKind::SpawnIpc => {
                Handle::of_socket(socket, vm.channel_ref.is_active(), 0)
            }
            None => Handle::of_socket(socket, true, 0),
        });
    });
    // All threads share those of fetch().
    if vm.worker_ref().is_none() {
        for (socket, is_in_use) in &bun_http::http_thread::open_sockets() {
            report(Handle::of_socket(socket, *is_in_use, 0));
        }
    }

    let times = (vm.node_timing.utilization()).idle_and_active(vm.origin_timer);
    report(Handle {
        is_active: vm.is_event_loop_alive(),
        amount: times.map_or(0.0, |(idle, _)| idle / 1e3),
        ..Handle::new(Kind::Loop, vm.uws_loop(), false)
    });
}
