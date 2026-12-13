//! Created lazily, referenced by `HttpThread::h3_context`. Owns the lsquic
//! client engine and the live-session registry. Never freed — the engine
//! lives for the process, same as the HTTP thread itself.

use core::cell::RefCell;
use core::ptr::NonNull;

use bun_ptr::{CellExt as _, RefPtr};
use bun_uws::quic;
use bun_uws::quic::context::ConnectResult;

use super::callbacks;
use super::client_session::{ClientSession, quic_socket_mut};
use super::pending_connect::PendingConnect;
use crate::ssl_config::SSLConfig;
use crate::{HTTPThread, InFlightRequest};

use crate::h3_client::h3_client;

pub(crate) struct ClientContext {
    qctx: &'static quic::Context,
    sessions: RefCell<Vec<RefPtr<ClientSession>>>,
}

impl ClientContext {
    pub(crate) fn get_or_create(thread: &HTTPThread) -> Option<&'static ClientContext> {
        if let Some(this) = thread.h3_context.get() {
            return Some(this);
        }
        let qctx = quic::Context::create_client()?;
        callbacks::register(qctx);
        let this = Box::leak(Box::new(ClientContext {
            qctx,
            sessions: RefCell::default(),
        }));
        thread.h3_context.set(Some(this));
        Some(this)
    }

    /// Find or open a connection to `port` on the host of `client` and queue `client` on it.
    pub(crate) fn connect(
        &self,
        mut client: InFlightRequest,
        port: u16,
    ) -> Result<(), (InFlightRequest, crate::Error)> {
        let hostname = bun_url::strip_ipv6_brackets(client.url.get().hostname);
        let reject = client.flags.reject_unauthorized;
        // Same gate as `HTTPThread::connect`: `rejectUnauthorized` alone stays on the default context.
        let tls_props = client
            .tls_props
            .clone()
            .filter(|tls| tls.get().requires_custom_request_ctx);
        let tls_props_ptr = SSLConfig::raw_ptr(tls_props.as_ref());
        if let Some(s) = self.sessions.borrow().iter().find(|s| {
            s.matches(hostname, port, reject, tls_props_ptr, client.pool.id) && s.has_headroom()
        }) {
            bun_core::scoped_log!(
                h3_client,
                "reuse session {}:{}",
                bstr::BStr::new(hostname),
                port,
            );
            s.enqueue(client);
            return Ok(());
        }

        // Owned NUL-terminated buffer: copy the bytes
        // verbatim (interior NUL allowed) then append a sentinel; lsquic reads
        // it as a C string so an interior NUL truncates on the C side. This is
        // deliberately not `CString::new`, which would reject interior NUL
        // and diverge by failing.
        // Resolution and certificate verification name an IPv6 literal without its brackets.
        let mut host_buf = hostname.to_vec();
        host_buf.push(0);
        let host_z = std::ffi::CStr::from_bytes_until_nul(&host_buf).expect("nul appended above");
        let hostname = &host_buf[..host_buf.len() - 1];
        client.trace(|_| crate::request_trace::Event::Connecting);
        let ssl_ctx = tls_props
            .as_ref()
            .map(|tls| client.thread().quic_ssl_ctx(tls))
            .transpose();
        let ssl_ctx = match ssl_ctx {
            Ok(ssl_ctx) => ssl_ctx,
            Err(err) => return Err((client, err)),
        };
        let sni = tls_props
            .as_ref()
            .and_then(|tls| tls.get().server_name_cstr())
            .filter(|name| !name.to_bytes().is_empty())
            .unwrap_or(host_z);
        let session = ClientSession::new(
            client.thread(),
            hostname.into(),
            port,
            reject,
            tls_props.clone(),
            client.pool.id,
        );
        session
            .registry_index
            .set(u32::try_from(self.sessions.borrow().len()).expect("int cast"));
        self.sessions.borrow_mut().push(session.clone());
        session.enqueue(client);

        let result = self
            .qctx
            .connect(host_z, port, sni, reject, ssl_ctx.as_ref());
        match result {
            ConnectResult::Socket(qs) => {
                session.qsocket.set(NonNull::new(qs));
                // `qs` is a fresh lsquic-owned socket — route the backref deref
                // through the centralised [`quic_socket_mut`] accessor and use
                // the safe `&mut` ext-slot accessor it exposes (sized for
                // `*mut ClientSession` in `get_or_create`).
                *quic_socket_mut(qs).ext() = NonNull::new(session.as_ptr().cast());
                bun_core::scoped_log!(
                    h3_client,
                    "connect {}:{} (sync)",
                    bstr::BStr::new(hostname),
                    port,
                );
            }
            ConnectResult::Pending(pending) => {
                bun_core::scoped_log!(
                    h3_client,
                    "connect {}:{} (dns pending)",
                    bstr::BStr::new(hostname),
                    port,
                );
                PendingConnect::register(session, pending);
            }
            ConnectResult::Err => {
                bun_core::scoped_log!(
                    h3_client,
                    "connect {}:{} failed",
                    bstr::BStr::new(hostname),
                    port,
                );
                let mut stream = (session.pending.with_taken(Vec::pop)).expect("enqueued above");
                let client = stream.client.take().expect("enqueued above");
                PendingConnect::fail_session(&session, crate::Error::ConnectionRefused);
                return Err((client, crate::Error::ConnectionRefused));
            }
        }
        Ok(())
    }

    /// Returns the registry's ref, which the caller holds while it empties `pending`.
    #[must_use]
    pub(crate) fn unregister(&self, session: &ClientSession) -> Option<RefPtr<ClientSession>> {
        let mut sessions = self.sessions.borrow_mut();
        let i = session.registry_index.get() as usize;
        if i >= sessions.len() || !core::ptr::eq(sessions[i].as_ptr(), session) {
            return None;
        }
        let registry_ref = sessions.swap_remove(i);
        if let Some(swapped_in) = sessions.get(i) {
            (swapped_in.registry_index).set(session.registry_index.get());
        }
        session.registry_index.set(u32::MAX);
        Some(registry_ref)
    }

    /// Close the connections of fetch session `pool_id` that carry no request.
    #[inline(never)]
    pub(crate) fn close_idle_sessions(&self, pool_id: u64) {
        for s in self.sessions.borrow().iter() {
            s.close_if_idle(pool_id);
        }
    }
}
