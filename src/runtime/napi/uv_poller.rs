//! Watches the sockets of `uv_poll_t` handles (uv.rs). Every `Err` is a `UV_E*` code.

use core::ffi::c_int;

#[cfg(unix)]
pub(super) use posix::Poller;
#[cfg(windows)]
pub(super) use windows::Poller;

/// `uv_os_sock_t`.
#[cfg(unix)]
pub(super) type Socket = c_int;
#[cfg(windows)]
pub(super) type Socket = usize;

bitflags::bitflags! {
    /// `enum uv_poll_event`.
    #[derive(Clone, Copy)]
    pub(super) struct Events: c_int {
        const READABLE = 1;
        const WRITABLE = 2;
        const DISCONNECT = 4;
        const PRIORITIZED = 8;
    }
}

#[derive(Clone, Copy)]
pub(super) enum Outcome {
    /// Can have events that were not asked for.
    Events(Events),
    Error(c_int),
    /// The addon closed the socket without stopping its handle.
    #[cfg(windows)]
    Closed,
}

pub(super) type Ready = (Socket, Outcome);

#[cfg(unix)]
mod posix {
    use core::ffi::c_int;
    use std::sync::OnceLock;

    use bun_io::{OwnedFilePoll, Owner, PollKind, PollTag};
    use bun_jsc::JsCell;
    use bun_sys::{Fd, File, Maybe};

    use super::{Events, Ready, Socket, queue};

    fn uv_result<T>(result: Maybe<T>) -> Result<T, c_int> {
        result.map_err(|err| -c_int::from(err.errno))
    }

    #[derive(Default)]
    pub(in crate::napi) struct Poller {
        /// Watches `queue` while a handle is started. Only for the loop's thread.
        file_poll: JsCell<Option<OwnedFilePoll>>,
        /// Not the event loop's epoll or kqueue: that takes an fd only once, and keeps those of paused sockets.
        queue: OnceLock<File>,
    }

    impl Poller {
        fn queue(&self) -> Result<Fd, c_int> {
            if let Some(queue) = self.queue.get() {
                return Ok(queue.fd());
            }
            let queue = uv_result(queue::create())?;
            Ok(self.queue.get_or_init(|| queue).fd())
        }

        /// Checks that `socket`, which is not added, can be watched, and makes it non-blocking.
        pub(in crate::napi) fn prepare(&self, socket: Socket) -> Result<(), c_int> {
            if socket < 0 {
                return Err(-bun_sys::UV_E::BADF);
            }
            let fd = Fd::from_native(socket);
            #[cfg(any(target_os = "macos", target_os = "freebsd"))]
            uv_result(queue::check_file_type(fd))?;
            self.add(socket, Events::READABLE)?;
            self.remove(socket);
            // For a kqueue, macOS sets the flag and then fails with ENOTTY. The second call finds it set.
            uv_result(bun_sys::set_nonblocking(fd).or_else(|_| bun_sys::set_nonblocking(fd)))
        }

        pub(in crate::napi) fn add(&self, socket: Socket, events: Events) -> Result<(), c_int> {
            uv_result(queue::add(self.queue()?, socket, events))
        }

        pub(in crate::napi) fn remove(&self, socket: Socket) {
            if let Some(queue) = self.queue.get() {
                queue::remove(queue.fd(), socket);
            }
        }

        /// Doesn't wait.
        pub(in crate::napi) fn take_ready(&self, ready: &mut Vec<Ready>) {
            if let Some(queue) = self.queue.get() {
                queue::take_ready(queue.fd(), ready);
            }
        }

        /// Has the event loop of this thread call `UvLoop::run_polls` while a socket is ready.
        pub(in crate::napi) fn register(&self) -> Result<(), c_int> {
            if self.file_poll.get().is_some() {
                return Ok(());
            }
            let owner = Owner::new(PollTag::UvPoll, core::ptr::null_mut());
            // SAFETY: `__bun_run_io` doesn't read the pointer for this tag.
            let poll = unsafe { OwnedFilePoll::new(bun_io::js_vm_ctx(), self.queue()?, owner) };
            uv_result(poll.register(PollKind::Readable, false))?;
            self.file_poll.set(Some(poll));
            Ok(())
        }

        pub(in crate::napi) fn unregister_all(&self) {
            self.file_poll.set(None);
        }
    }
}

/// The rest stay ready for the next iteration of the event loop.
#[cfg(unix)]
const MAX_EVENTS: usize = 256;

#[cfg(any(target_os = "linux", target_os = "android"))]
mod queue {
    use bun_sys::linux::{self, EPOLL, epoll_event};
    use bun_sys::{E, Error, Fd, Maybe, Tag, UV_E};

    use super::{Events, MAX_EVENTS, Outcome, Ready, Socket};

    const EVENTS: [(Events, u32); 4] = [
        (Events::READABLE, EPOLL::IN),
        (Events::WRITABLE, EPOLL::OUT),
        (Events::DISCONNECT, libc::EPOLLRDHUP as u32),
        (Events::PRIORITIZED, EPOLL::PRI),
    ];

    pub(super) use bun_io::fd_wait::new_epoll as create;

    pub(super) fn add(queue: Fd, socket: Socket, events: Events) -> Maybe<()> {
        let wanted = EVENTS.iter().filter(|(event, _)| events.contains(*event));
        let wanted = wanted.fold(0, |bits, (_, bit)| bits | bit);
        let event = epoll_event {
            events: wanted,
            u64: (u64::from(wanted) << 32) | u64::from(socket.cast_unsigned()),
        };
        // SAFETY: only `take_ready` waits on `queue`, and it reads `u64` as numbers.
        let ctl = |op| unsafe { linux::epoll_ctl(queue.native(), op, socket, &event) };
        match bun_sys::get_errno(ctl(EPOLL::CTL_ADD)) {
            E::SUCCESS => Ok(()),
            // An entry outlives its fd while a duplicate is open, and a new duplicate can get the same number.
            E::EEXIST if ctl(EPOLL::CTL_MOD) == 0 => Ok(()),
            errno => Err(Error::from_code(errno, Tag::epoll_ctl)),
        }
    }

    pub(super) fn remove(queue: Fd, socket: Socket) {
        // Fails if the addon has closed the socket.
        let _ = linux::epoll_ctl_del(queue.native(), socket);
    }

    pub(super) fn take_ready(queue: Fd, ready: &mut Vec<Ready>) {
        let mut events: [epoll_event; MAX_EVENTS] = bun_core::ffi::zeroed();
        // SAFETY: `events` is writable for its length.
        let count =
            unsafe { libc::epoll_wait(queue.native(), events.as_mut_ptr(), MAX_EVENTS as _, 0) };
        let events = &events[..usize::try_from(count).unwrap_or(0)];
        ready.extend(events.iter().map(to_ready));
    }

    /// libuv's `uv__io_poll`, then https://github.com/libuv/libuv/blob/v1.51.0/src/unix/poll.c#L29-L64
    fn to_ready(event: &epoll_event) -> Ready {
        let (socket, wanted) = (event.u64 as Socket, (event.u64 >> 32) as u32);
        let bits = match event.events {
            // The addon's next read or write finds the error or hangup.
            bits @ (EPOLL::ERR | EPOLL::HUP) => bits | wanted,
            bits => bits,
        };
        // sysfs reports a change as `ERR | PRI`.
        if bits & (EPOLL::ERR | EPOLL::PRI) == EPOLL::ERR {
            return (socket, Outcome::Error(-UV_E::BADF));
        }
        let ready = EVENTS.iter().filter(|(_, bit)| bits & bit != 0);
        let events = ready.map(|(event, _)| *event).collect();
        (socket, Outcome::Events(events))
    }
}

#[cfg(any(target_os = "macos", target_os = "freebsd"))]
mod queue {
    use bun_sys::{E, Error, Fd, File, Maybe, Mode, S, Tag};

    use super::{Events, MAX_EVENTS, Outcome, Ready, Socket};

    const FILTERS: [(Events, i16); 2] = [
        (Events::READABLE, libc::EVFILT_READ),
        (Events::WRITABLE, libc::EVFILT_WRITE),
    ];

    pub(super) fn create() -> Maybe<File> {
        bun_sys::kqueue().map(File::from_fd)
    }

    /// kqueue takes files, directories and macOS's named FIFOs but reports them wrongly, so `uv__io_check_fd` refuses them.
    pub(super) fn check_file_type(fd: Fd) -> Maybe<()> {
        let mode = Mode::from(bun_sys::fstat(fd)?.st_mode);
        let is_named_fifo = || S::ISFIFO(mode) && bun_sys::get_fd_path_owned(fd).is_ok();
        if S::ISREG(mode) || S::ISDIR(mode) || (cfg!(target_os = "macos") && is_named_fifo()) {
            return Err(Error::from_code(E::EINVAL, Tag::kevent));
        }
        Ok(())
    }

    fn change(queue: Fd, socket: Socket, filter: i16, flags: u16) -> Maybe<()> {
        let change = libc::kevent {
            ident: socket as usize,
            filter,
            flags,
            ..bun_core::ffi::zeroed()
        };
        // SAFETY: only `take_ready` waits on `queue`, and it doesn't read `udata`.
        unsafe { bun_sys::kevent(queue, &[change], &mut [], None) }.map(drop)
    }

    pub(super) fn add(queue: Fd, socket: Socket, events: Events) -> Maybe<()> {
        FILTERS
            .iter()
            .filter(|(event, _)| events.contains(*event))
            .try_for_each(|&(_, filter)| change(queue, socket, filter, libc::EV_ADD))
            .inspect_err(|_| remove(queue, socket))
    }

    pub(super) fn remove(queue: Fd, socket: Socket) {
        for (_, filter) in FILTERS {
            // Fails if the filter was not added, or the addon has closed the socket, which removed it.
            let _ = change(queue, socket, filter, libc::EV_DELETE);
        }
    }

    pub(super) fn take_ready(queue: Fd, ready: &mut Vec<Ready>) {
        let mut events: [libc::kevent; MAX_EVENTS] = bun_core::ffi::zeroed();
        let timeout = libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        // SAFETY: registers nothing.
        let count = unsafe { bun_sys::kevent(queue, &[], &mut events, Some(&timeout)) };
        ready.extend(events[..count.unwrap_or(0)].iter().map(to_ready));
    }

    fn to_ready(event: &libc::kevent) -> Ready {
        let events = match (event.filter, event.flags & libc::EV_EOF) {
            (libc::EVFILT_WRITE, _) => Events::WRITABLE,
            (_, 0) => Events::READABLE,
            _ => Events::READABLE | Events::DISCONNECT,
        };
        (event.ident as Socket, Outcome::Events(events))
    }
}

#[cfg(windows)]
mod windows {
    use core::ffi::c_int;
    use std::rc::Rc;

    use bun_collections::HashMap;
    use bun_iocp::{Readiness, ReadinessHandler, SocketRegistration};
    use bun_jsc::JsCell;
    use bun_sys::UV_E;
    use bun_sys::windows::{Win32Error, Win32ErrorExt, ws2_32};

    use super::{Events, Outcome, Ready, Socket};

    /// https://github.com/libuv/libuv/blob/v1.51.0/src/win/poll.c#L113-L123
    const EVENTS: [(Events, Readiness); 3] = [
        (
            Events::READABLE,
            Readiness::RECEIVE
                .union(Readiness::DISCONNECT)
                .union(Readiness::ACCEPT)
                .union(Readiness::ABORT),
        ),
        (
            Events::WRITABLE,
            Readiness::SEND.union(Readiness::CONNECT_FAIL),
        ),
        (Events::DISCONNECT, Readiness::DISCONNECT),
    ];

    fn uv_error(err: Win32Error) -> c_int {
        bun_errno::errno_to_uv(err.to_node_errno())
    }

    fn to_ready(socket: Socket, bits: Readiness) -> Ready {
        if bits.contains(Readiness::POLL_FAILED) {
            return (socket, Outcome::Error(-UV_E::BADF));
        }
        if bits.contains(Readiness::LOCAL_CLOSE) {
            return (socket, Outcome::Closed);
        }
        let ready = EVENTS.iter().filter(|(_, bit)| bits.intersects(*bit));
        let events = ready.map(|(event, _)| *event).collect();
        (socket, Outcome::Events(events))
    }

    #[derive(Default)]
    pub(in crate::napi) struct Poller {
        /// Only for the loop's thread.
        registrations: JsCell<HashMap<Socket, SocketRegistration>>,
    }

    impl Poller {
        /// Checks that `socket` is a socket, and makes it non-blocking.
        pub(in crate::napi) fn prepare(&self, socket: Socket) -> Result<(), c_int> {
            ws2_32::ensure_started();
            // SAFETY: FIONBIO reads a `u_long`.
            match unsafe { ws2_32::ioctlsocket(socket, ws2_32::FIONBIO, &mut 1) } {
                0 => Ok(()),
                _ => Err(uv_error(Win32Error::get())),
            }
        }

        /// Has the event loop of this thread call `on_ready` while `socket` is ready.
        pub(in crate::napi) fn register(
            &self,
            socket: Socket,
            events: Events,
            on_ready: fn(Ready),
        ) -> Result<(), c_int> {
            let wanted = EVENTS.iter().filter(|(event, _)| events.contains(*event));
            let wanted = wanted.fold(Readiness::LOCAL_CLOSE, |bits, &(_, bit)| bits | bit);
            // A new registration would drop an event that is already queued.
            if let Some(registration) = self.registrations.get().get(&socket) {
                registration.set_interest(wanted);
                return Ok(());
            }
            let handler =
                ReadinessHandler::Callback(Rc::new(move |bits| on_ready(to_ready(socket, bits))));
            let port = bun_uws::Loop::get().port();
            let registration = SocketRegistration::new(port, socket, handler).map_err(uv_error)?;
            registration.set_interest(wanted);
            self.registrations
                .with_mut(|registrations| registrations.put(socket, registration));
            Ok(())
        }

        pub(in crate::napi) fn unregister(&self, socket: Socket) {
            self.registrations
                .with_mut(|registrations| registrations.remove(&socket));
        }

        pub(in crate::napi) fn unregister_all(&self) {
            self.registrations.take();
        }
    }
}
