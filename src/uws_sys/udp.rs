use core::ffi::{c_char, c_int, c_ushort, c_void};
use core::marker::PhantomData;
use core::ops::Range;

use bun_core::ffi::FfiSlice;
use bun_core::{CStrRef, ZStr, cast_fn_ptr};

use crate::app::ListenError;
use crate::{LIBUS_SOCKET_DESCRIPTOR, Loop, thunk};
// `sockaddr_storage` is not in `libc` on Windows; route through the leaf
// ws2_32 shim there. Both definitions are 128-byte 8-aligned POD.
#[cfg(windows)]
pub use bun_windows_sys::ws2_32::sockaddr_storage;
#[cfg(not(windows))]
pub use libc::sockaddr_storage;

bun_opaque::opaque_handle! {
    /// An open `us_udp_socket_t`. uSockets frees a closed one at the end of the tick.
    pub struct Socket;
}

#[cfg(proof)]
pub mod proof {
    #[mordant::trusted("the state is in `us_udp_socket_t`")]
    pub fn is_open(_socket: &super::Socket) -> bool {
        true
    }
}

bun_opaque::owned_handle! {
    /// Closed on drop, which runs its close callback.
    pub OwnedSocket(Socket) => us_udp_socket_close;
}

/// The socket passed to callbacks. It can be closed during the callback, so only the user data is exposed.
#[repr(transparent)]
pub struct WithUser<U>(Socket, PhantomData<U>);

impl<U> WithUser<U> {
    pub fn user(&self) -> &U {
        // SAFETY: a `&WithUser<U>` only comes from C, in the callbacks of a socket whose user data is a `*const U`.
        unsafe { &*us_udp_socket_user(&self.0).cast() }
    }
}

pub(crate) type DataCb<U> = extern "C" fn(&WithUser<U>, &PacketBuffer, c_int);
type EventCb<U> = extern "C" fn(&WithUser<U>);
pub(crate) type RecvErrorCb<U> = extern "C" fn(&WithUser<U>, c_int, c_int);

#[derive(Clone, Copy)]
pub enum HostOrFd<'a> {
    Host {
        host: &'a ZStr,
        port: c_ushort,
        options: c_int,
    },
    /// Already created, and usually bound. See `us_create_udp_socket_from_fd`.
    Fd { fd: c_int, shared: bool },
}

/// Mirrors `struct us_udp_datagram_t`.
#[repr(C)]
pub struct Datagram<'a> {
    pub payload: FfiSlice<'a>,
    pub address: Peer<'a>,
}
bun_opaque::assert_ffi_layout!(Datagram<'static>, 24, 8; address @ 16);

#[repr(C)]
pub union Peer<'a> {
    /// `None` sends to the peer of a connected socket.
    pub storage: Option<&'a sockaddr_storage>,
    pub inet: &'a InetSockaddr,
}

/// A `sockaddr` with its family set, in a buffer at least as large as `sockaddr_in6`.
#[repr(C)]
pub struct InetSockaddr([u32; 0]);

impl OwnedSocket {
    /// SAFETY: `user` is valid until `close_cb` has run, and while a callback uses it. `close_cb`
    /// calls [`into_raw`](Self::into_raw) unless the result is already being dropped. A callback
    /// calls [`user`](WithUser::user) only on entry.
    pub unsafe fn create<U, H: Fn(&WithUser<U>, Packets<'_>) + Copy + 'static>(
        loop_: &'static Loop,
        _data_cb: H,
        drain_cb: EventCb<U>,
        close_cb: EventCb<U>,
        recv_error_cb: RecvErrorCb<U>,
        host_or_fd: HostOrFd<'_>,
        user: *const U,
    ) -> Result<Self, ListenError> {
        let user = user.cast_mut().cast();
        let mut failure = ListenError::default();
        // SAFETY: the casts only erase `U`. C reads `host` and writes `failure` during the call.
        // `user` is the caller's contract.
        let socket = unsafe {
            let data_cb = cast_fn_ptr::<DataCb<U>, DataCb<c_void>>(on_data::<U, H>);
            let drain_cb = cast_fn_ptr::<EventCb<U>, EventCb<c_void>>(drain_cb);
            let close_cb = cast_fn_ptr::<EventCb<U>, EventCb<c_void>>(close_cb);
            let recv_error_cb = cast_fn_ptr::<RecvErrorCb<U>, RecvErrorCb<c_void>>(recv_error_cb);
            match host_or_fd {
                HostOrFd::Host {
                    host,
                    port,
                    options,
                } => us_create_udp_socket(
                    loop_,
                    data_cb,
                    drain_cb,
                    close_cb,
                    Some(recv_error_cb),
                    host.as_ptr(),
                    port,
                    options,
                    &raw mut failure.error,
                    &raw mut failure.dns_error,
                    user,
                ),
                HostOrFd::Fd { fd, shared } => us_create_udp_socket_from_fd(
                    loop_,
                    data_cb,
                    drain_cb,
                    close_cb,
                    recv_error_cb,
                    fd as LIBUS_SOCKET_DESCRIPTOR,
                    shared as c_int,
                    &raw mut failure.error,
                    user,
                ),
            }
        };
        socket.ok_or(failure)
    }

    /// For the close callback, where uSockets is already closing the socket.
    pub fn into_raw(self) -> *mut Socket {
        core::mem::ManuallyDrop::new(self).as_mut_ptr()
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SocketBuffer {
    /// `SO_SNDBUF`
    Send,
    /// `SO_RCVBUF`
    Receive,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Membership {
    Add,
    Drop,
}

impl Socket {
    pub fn send(&self, datagrams: &[Datagram<'_>]) -> c_int {
        let num = c_int::try_from(datagrams.len()).expect("int cast");
        // SAFETY: `datagrams` has `num` elements, and C only reads them during the call.
        unsafe { us_udp_socket_send(self, datagrams.as_ptr(), num) }
    }

    /// Get the bound port in host byte order
    pub fn bound_port(&self) -> c_int {
        us_udp_socket_bound_port(self)
    }

    /// Returns the number of bytes written: 4, 16, or 0 on error or for a non-IP family.
    pub fn bound_ip(&self, buf: &mut [u8; 16]) -> usize {
        us_udp_socket_bound_ip(self, buf)
    }

    /// Returns the number of bytes written: 4, 16, or 0 on error or for a non-IP family.
    pub fn remote_ip(&self, buf: &mut [u8; 16]) -> usize {
        us_udp_socket_remote_ip(self, buf)
    }

    pub fn connect(&self, hostname: &ZStr, port: c_ushort) -> c_int {
        us_udp_socket_connect(self, hostname.into(), port)
    }

    #[mordant::trusted("calls uSockets")]
    #[mordant::requires(proof::is_open(self))]
    pub fn disconnect(&self) -> c_int {
        us_udp_socket_disconnect(self)
    }

    /// SO_RCVBUF / SO_SNDBUF. `size == 0` reads the current value, non-zero sets
    /// it (without re-reading, like libuv). Returns 0 and writes the resulting
    /// value to `out`, or the failing setsockopt/getsockopt result.
    pub fn buffer_size(&self, buffer: SocketBuffer, size: i32, out: &mut c_int) -> c_int {
        us_udp_socket_buffer_size(self, (buffer == SocketBuffer::Receive) as c_int, size, out)
    }

    /// Underlying socket descriptor.
    pub fn fd(&self) -> c_int {
        let raw: LIBUS_SOCKET_DESCRIPTOR = us_udp_socket_fd(self);
        #[cfg(not(windows))]
        {
            raw
        }
        #[cfg(windows)]
        {
            // A Windows SOCKET fits in 32 bits in practice; node's JS-facing
            // fd contract is a small integer.
            raw as c_int
        }
    }

    pub fn set_broadcast(&self, enabled: bool) -> c_int {
        us_udp_socket_set_broadcast(self, enabled as c_int)
    }

    pub fn set_unicast_ttl(&self, ttl: i32) -> c_int {
        us_udp_socket_set_ttl_unicast(self, ttl as c_int)
    }

    pub fn set_multicast_ttl(&self, ttl: i32) -> c_int {
        us_udp_socket_set_ttl_multicast(self, ttl as c_int)
    }

    pub fn set_multicast_loopback(&self, enabled: bool) -> c_int {
        us_udp_socket_set_multicast_loopback(self, enabled as c_int)
    }

    #[mordant::trusted("calls uSockets")]
    #[mordant::requires(proof::is_open(self))]
    pub fn set_multicast_interface(&self, iface: &sockaddr_storage) -> c_int {
        us_udp_socket_set_multicast_interface(self, iface)
    }

    #[mordant::trusted("calls uSockets")]
    #[mordant::requires(proof::is_open(self))]
    pub fn set_membership(
        &self,
        address: &sockaddr_storage,
        iface: Option<&sockaddr_storage>,
        change: Membership,
    ) -> c_int {
        us_udp_socket_set_membership(self, address, iface, (change == Membership::Drop) as c_int)
    }

    #[mordant::trusted("calls uSockets")]
    #[mordant::requires(proof::is_open(self))]
    pub fn set_source_specific_membership(
        &self,
        source: &sockaddr_storage,
        group: &sockaddr_storage,
        iface: Option<&sockaddr_storage>,
        change: Membership,
    ) -> c_int {
        let drop = (change == Membership::Drop) as c_int;
        us_udp_socket_set_source_specific_membership(self, source, group, iface, drop)
    }
}

unsafe extern "C" {
    fn us_create_udp_socket(
        loop_: &Loop,
        data_cb: DataCb<c_void>,
        drain_cb: EventCb<c_void>,
        close_cb: EventCb<c_void>,
        recv_error_cb: Option<RecvErrorCb<c_void>>,
        host: *const c_char,
        port: c_ushort,
        options: c_int,
        error: *mut c_int,
        dns_error: *mut c_int,
        user_data: *mut c_void,
    ) -> Option<OwnedSocket>;
    safe fn us_udp_socket_connect(socket: &Socket, hostname: CStrRef<'_>, port: c_ushort) -> c_int;
    safe fn us_udp_socket_disconnect(socket: &Socket) -> c_int;
    fn us_udp_socket_send(socket: &Socket, datagrams: *const Datagram<'_>, num: c_int) -> c_int;
    safe fn us_udp_socket_user(socket: &Socket) -> *mut c_void;
    safe fn us_udp_socket_bound_port(socket: &Socket) -> c_int;
    safe fn us_udp_socket_bound_ip(socket: &Socket, buf: &mut [u8; 16]) -> usize;
    safe fn us_udp_socket_remote_ip(socket: &Socket, buf: &mut [u8; 16]) -> usize;
    fn us_udp_socket_close(socket: *mut Socket);
    safe fn us_udp_socket_set_broadcast(socket: &Socket, enabled: c_int) -> c_int;
    safe fn us_udp_socket_buffer_size(
        socket: &Socket,
        is_recv: c_int,
        size: c_int,
        out: &mut c_int,
    ) -> c_int;
    safe fn us_udp_socket_fd(socket: &Socket) -> LIBUS_SOCKET_DESCRIPTOR;
    fn us_create_udp_socket_from_fd(
        loop_: &Loop,
        data_cb: DataCb<c_void>,
        drain_cb: EventCb<c_void>,
        close_cb: EventCb<c_void>,
        recv_error_cb: RecvErrorCb<c_void>,
        fd: LIBUS_SOCKET_DESCRIPTOR,
        shared: c_int,
        err: *mut c_int,
        user_data: *mut c_void,
    ) -> Option<OwnedSocket>;
    safe fn us_udp_socket_set_ttl_unicast(socket: &Socket, ttl: c_int) -> c_int;
    safe fn us_udp_socket_set_ttl_multicast(socket: &Socket, ttl: c_int) -> c_int;
    safe fn us_udp_socket_set_multicast_loopback(socket: &Socket, enabled: c_int) -> c_int;
    safe fn us_udp_socket_set_multicast_interface(
        socket: &Socket,
        iface: &sockaddr_storage,
    ) -> c_int;
    // `Option<&sockaddr_storage>` is FFI-safe (null-pointer niche → `*const`);
    // the C side reads through `iface` only when non-null. With every pointer
    // arg either a reference or a niche-optimized `Option<&T>`, the validity
    // proof is in the type signature — no remaining preconditions, so `safe fn`.
    safe fn us_udp_socket_set_membership(
        socket: &Socket,
        address: &sockaddr_storage,
        iface: Option<&sockaddr_storage>,
        drop: c_int,
    ) -> c_int;
    safe fn us_udp_socket_set_source_specific_membership(
        socket: &Socket,
        source: &sockaddr_storage,
        group: &sockaddr_storage,
        iface: Option<&sockaddr_storage>,
        drop: c_int,
    ) -> c_int;
}

/// Raw-descriptor helpers exposed for `internal/dgram`'s UDP wrap so it does
/// not hand-roll socket()/bind()/setsockopt() and diverge from bsd.cpp's
/// platform gates (SO_REUSEPORT vs SO_REUSEADDR, CLOEXEC, EINTR retry).
/// POSIX-only; the JS layer reports ENOTSUP on Windows.
#[cfg(not(windows))]
pub mod raw {
    use super::LIBUS_SOCKET_DESCRIPTOR;
    use core::ffi::{c_int, c_void};

    unsafe extern "C" {
        pub safe fn bsd_create_socket(
            domain: c_int,
            type_: c_int,
            protocol: c_int,
            err: &mut c_int,
        ) -> LIBUS_SOCKET_DESCRIPTOR;
        pub safe fn bsd_close_socket(fd: LIBUS_SOCKET_DESCRIPTOR);
        pub safe fn bsd_set_reuseaddr(fd: LIBUS_SOCKET_DESCRIPTOR) -> c_int;
        /// SAFETY: `addr` must point to `addrlen` bytes of a `sockaddr_in`/`in6`.
        pub unsafe fn bsd_bind_udp_fd(
            fd: LIBUS_SOCKET_DESCRIPTOR,
            addr: *const c_void,
            addrlen: c_int,
            flags: c_int,
        ) -> c_int;
    }
}

bun_opaque::opaque_handle! {
    /// Opaque uSockets UDP packet buffer (`us_udp_packet_buffer_t`).
    pub(crate) struct PacketBuffer;
}

pub(crate) extern "C" fn on_data<U, H: Fn(&WithUser<U>, Packets<'_>) + Copy + 'static>(
    socket: &WithUser<U>,
    buf: &PacketBuffer,
    count: c_int,
) {
    let indices = 0..count;
    thunk::zst::<H>()(socket, Packets { buf, indices });
}

/// The packets of one read, borrowed by the data callback.
pub struct Packets<'a> {
    buf: &'a PacketBuffer,
    indices: Range<c_int>,
}

impl<'a> Iterator for Packets<'a> {
    type Item = Packet<'a>;

    fn next(&mut self) -> Option<Packet<'a>> {
        let buf = self.buf;
        self.indices.next().map(|index| Packet { buf, index })
    }
}

#[derive(Clone, Copy)]
pub struct Packet<'a> {
    buf: &'a PacketBuffer,
    index: c_int,
}

impl<'a> Packet<'a> {
    /// On Windows the bytes past the address are uninitialized: the storage must not be copied.
    pub fn peer(self) -> &'a sockaddr_storage {
        // SAFETY: `index` is below the count that came with `buf`. The address is a part of `buf`,
        // which only the frame that calls `on_data` has.
        unsafe { &*us_udp_packet_buffer_peer(self.buf, self.index) }
    }

    pub fn payload(self) -> &'a [u8] {
        // SAFETY: `index` is below the count that came with `buf`, so the read wrote `len` bytes there.
        unsafe {
            let payload = us_udp_packet_buffer_payload(self.buf, self.index);
            let len = us_udp_packet_buffer_payload_length(self.buf, self.index);
            core::slice::from_raw_parts(payload, usize::try_from(len).expect("int cast"))
        }
    }

    pub fn is_truncated(self) -> bool {
        // SAFETY: `index` is below the count that came with `buf`.
        unsafe { us_udp_packet_buffer_truncated(self.buf, self.index) != 0 }
    }
}

unsafe extern "C" {
    fn us_udp_packet_buffer_peer(buf: &PacketBuffer, index: c_int) -> *const sockaddr_storage;
    fn us_udp_packet_buffer_payload(buf: &PacketBuffer, index: c_int) -> *const u8;
    fn us_udp_packet_buffer_payload_length(buf: &PacketBuffer, index: c_int) -> c_int;
    fn us_udp_packet_buffer_truncated(buf: &PacketBuffer, index: c_int) -> c_int;
}
