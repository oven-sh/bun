//! `us_quic_driver_t` and `us_quic_udp_t`, which every lsquic engine in Bun runs on. The HTTP/3 contexts use them from C, `node:quic` from here.

use core::ffi::{c_char, c_int, c_void};

use bun_boringssl_sys::SSL_CTX;

use crate::app::ListenError;
use crate::{Loop, udp};

bun_opaque::opaque_handle! {
    /// Owns lsquic engines and their UDP sockets, sends their packets and runs them from the loop.
    pub struct Driver;
    /// A driver's UDP socket. Valid until `Driver::close`.
    pub struct Udp;
}

bun_opaque::owned_handle! { pub OwnedDriver(Driver) => us_quic_driver_free; }

/// `enum us_quic_pass_point`.
#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum PassPoint {
    BeforePoll,
    /// The loop has dispatched what the poll returned.
    AfterPoll,
    AfterMicrotasks,
}

/// Runs the owner's engines if they have work. Returns the µs until they want the next pass, or -1. It may free the driver.
/// The poll's timeout predates `BeforePoll`, so a pass that ran the application's code there returns 0.
pub type Pass = extern "C" fn(driver: &Driver, point: PassPoint) -> c_int;

unsafe extern "C" {
    safe fn us_quic_driver_create(
        loop_: &'static Loop,
        pass: Pass,
        owner: *mut c_void,
    ) -> OwnedDriver;
    fn us_quic_driver_close(driver: &Driver);
    fn us_quic_driver_free(driver: *mut Driver);
    safe fn us_quic_driver_owner(driver: &Driver) -> *mut c_void;
    fn us_quic_driver_remove_engine(driver: *mut Driver, engine: *mut c_void);
    safe fn us_quic_driver_process(driver: &Driver);
    safe fn us_quic_driver_next_tick_us(driver: &Driver) -> c_int;
    safe fn us_quic_driver_set_pending(driver: &Driver);
    safe fn us_quic_driver_is_pending(driver: &Driver) -> c_int;
    fn us_quic_driver_set_ssl_ctx(driver: *mut Driver, ssl_ctx: *mut SSL_CTX);
    fn us_quic_udp_create(
        driver: &Driver,
        host: *const c_char,
        port: c_int,
        flags: c_int,
        error: *mut c_int,
        dns_error: *mut c_int,
        on_data: udp::DataCb<Udp>,
        on_recv_error: udp::RecvErrorCb<Udp>,
        recv_buffer: c_int,
    ) -> Option<&Udp>;
    safe fn us_quic_udp_owner(udp: &Udp) -> *mut c_void;
    safe fn us_quic_udp_socket(udp: &Udp) -> Option<&udp::Socket>;
    safe fn us_quic_udp_local(udp: &Udp) -> &udp::sockaddr_storage;
    fn us_quic_udp_count_sent(udp: *mut Udp, packets: *mut u64, bytes: *mut u64);
    fn us_quic_udp_connect(
        udp: *mut Udp,
        engine: *mut c_void,
        peer: *const c_void,
        ssl_ctx: *mut SSL_CTX,
        conn_ctx: *mut c_void,
        sni: *const c_char,
        session_resume: *const u8,
        session_resume_len: usize,
    ) -> *mut c_void;
}

impl OwnedDriver {
    /// `pass` runs before and after each poll of `loop_` and, while the driver is pending, after a microtask drain and at exit.
    pub fn new(loop_: &'static Loop, pass: Pass, owner: *mut c_void) -> Self {
        us_quic_driver_create(loop_, pass, owner)
    }
}

impl Driver {
    /// Closes the UDP sockets and destroys the engines. `pass` keeps running.
    /// SAFETY: no engine is on the stack, and no engine or `Udp` of this driver is used afterwards.
    pub unsafe fn close(&self) {
        // SAFETY: caller contract.
        unsafe { us_quic_driver_close(self) }
    }

    pub fn owner(&self) -> *mut c_void {
        us_quic_driver_owner(self)
    }

    /// Destroys `engine`, one of this driver's. No engine may be on the stack.
    pub unsafe fn remove_engine(&self, engine: *mut c_void) {
        // SAFETY: caller contract.
        unsafe { us_quic_driver_remove_engine(self.as_mut_ptr(), engine) }
    }

    /// `lsquic_engine_process_conns` on every engine. Does nothing while an engine is on the stack.
    pub fn process(&self) {
        us_quic_driver_process(self)
    }

    /// The µs until an engine wants the next `process`, or -1.
    pub fn next_tick_us(&self) -> c_int {
        us_quic_driver_next_tick_us(self)
    }

    /// The owner queued work in an engine. `process` clears it.
    pub fn set_pending(&self) {
        us_quic_driver_set_pending(self)
    }

    pub fn is_pending(&self) -> bool {
        us_quic_driver_is_pending(self) != 0
    }

    /// What a server engine starts a handshake with, before SNI. `ssl_ctx` must outlive the engines.
    pub unsafe fn set_ssl_ctx(&self, ssl_ctx: *mut SSL_CTX) {
        // SAFETY: caller contract.
        unsafe { us_quic_driver_set_ssl_ctx(self.as_mut_ptr(), ssl_ctx) }
    }

    /// Binds a UDP socket to the NUL-terminated `host`. Its user data is the returned `Udp`.
    /// `recv_buffer` is the `SO_RCVBUF` to ask for when the socket has less, or 0 for the OS default.
    /// SAFETY: a callback does not use the `Udp` after the driver is closed or dropped.
    pub unsafe fn create_udp<H: Fn(&udp::WithUser<Udp>, udp::Packets<'_>) + Copy + 'static>(
        &self,
        host: *const c_char,
        port: u16,
        flags: c_int,
        _on_data: H,
        on_recv_error: udp::RecvErrorCb<Udp>,
        recv_buffer: c_int,
    ) -> Result<&Udp, ListenError> {
        let mut failure = ListenError::default();
        // SAFETY: caller contract. C writes `failure` during the call.
        let udp = unsafe {
            us_quic_udp_create(
                self,
                host,
                c_int::from(port),
                flags,
                &raw mut failure.error,
                &raw mut failure.dns_error,
                udp::on_data::<Udp, H>,
                on_recv_error,
                recv_buffer,
            )
        };
        udp.ok_or(failure)
    }
}

impl Udp {
    /// The `owner` of this socket's driver.
    pub fn owner(&self) -> *mut c_void {
        us_quic_udp_owner(self)
    }

    /// `None` once the fd has closed.
    pub fn socket(&self) -> Option<&udp::Socket> {
        us_quic_udp_socket(self)
    }

    /// The bound `sockaddr`, which is the `sa_local` of every `lsquic_engine_packet_in` call for this socket.
    pub fn local(&self) -> udp::sockaddr_storage {
        *us_quic_udp_local(self)
    }

    /// Adds every datagram this socket sends to the two counters, which must stay valid until `Driver::close`.
    pub unsafe fn count_sent(&self, packets: *mut u64, bytes: *mut u64) {
        // SAFETY: caller contract.
        unsafe { us_quic_udp_count_sent(self.as_mut_ptr(), packets, bytes) }
    }

    /// `lsquic_engine_connect` on `engine`, one of the driver's, from this socket. Returns the `lsquic_conn_t`, or null. `sni` is null or NUL-terminated.
    pub unsafe fn connect(
        &self,
        engine: *mut c_void,
        peer: *const c_void,
        ssl_ctx: *mut SSL_CTX,
        conn_ctx: *mut c_void,
        sni: *const c_char,
        session_resume: &[u8],
    ) -> *mut c_void {
        // SAFETY: caller contract. lsquic copies `session_resume`.
        unsafe {
            us_quic_udp_connect(
                self.as_mut_ptr(),
                engine,
                peer,
                ssl_ctx,
                conn_ctx,
                sni,
                if session_resume.is_empty() {
                    core::ptr::null()
                } else {
                    session_resume.as_ptr()
                },
                session_resume.len(),
            )
        }
    }
}
