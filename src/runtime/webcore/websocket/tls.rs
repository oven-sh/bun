//! Whether the peer of a TLS session is who script asked for.

use bun_boringssl as boringssl;
use bun_jsc::bindgen::JsHeap;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{ContextId, JSGlobalObject, JSValue, JsResult, legacy_certificate};
use bun_uws::ClientTls;

use super::{Flags, Route, WebSocket, js};

/// Whose certificate a TLS handshake presented.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum TlsPeer {
    /// The WebSocket server, reached directly or inside a proxy tunnel.
    Target,
    /// An HTTPS proxy. `tls.checkServerIdentity` is for the target only, as in fetch. The proxy
    /// has `proxy.tls.checkServerIdentity`.
    Proxy,
}

/// Who decides whether a certificate whose chain verified names the server.
enum NameCheck {
    /// `rejectUnauthorized: false` and no callback.
    Nobody,
    BuiltIn,
    /// The peer's `checkServerIdentity`. Without `enforce` it still runs, as in Node, and its verdict is dropped.
    Callback {
        callback: JSValue,
        enforce: bool,
    },
}

#[derive(Clone, Copy)]
pub(super) enum TlsHandshake {
    /// `checkServerIdentity` runs in the context of the script that made the WebSocket.
    First { context: ContextId, peer: TlsPeer },
    /// On the connected client's socket. BoringSSL refuses a changed certificate here.
    Renegotiation,
}

impl WebSocket {
    /// `proxy.tls` sets it for the proxy and `tls` for the target. Without `proxy.tls`, `tls` sets both.
    pub(super) fn reject_unauthorized(&self, peer: TlsPeer) -> bool {
        self.has(match peer {
            TlsPeer::Target => Flags::REJECTS_UNAUTHORIZED,
            TlsPeer::Proxy => Flags::PROXY_REJECTS_UNAUTHORIZED,
        })
    }

    /// Rooted through the JS object, which is alive while the socket is.
    fn check_server_identity(&self, peer: TlsPeer) -> Option<JSValue> {
        let heap = JsHeap::from_global(VirtualMachine::get().global());
        let this = self.object(heap)?;
        let callback = match peer {
            TlsPeer::Target => js::check_server_identity(this, heap),
            TlsPeer::Proxy => js::proxy_check_server_identity(this, heap),
        };
        callback.map(|it| it.to_js())
    }

    fn name_check(&self, peer: TlsPeer) -> NameCheck {
        let enforce = self.reject_unauthorized(peer);
        match self.check_server_identity(peer) {
            Some(callback) => NameCheck::Callback { callback, enforce },
            None if enforce => NameCheck::BuiltIn,
            None => NameCheck::Nobody,
        }
    }

    /// The name check inside the handshake. `Unchecked` leaves the name to `accepts_tls_peer`.
    pub(super) fn server_identity(
        &self,
        peer: TlsPeer,
        ssl: &mut boringssl::c::SSL,
        hostname: &[u8],
    ) -> boringssl::ServerIdentity {
        match self.name_check(peer) {
            NameCheck::BuiltIn => boringssl::server_identity(ssl, Some(hostname)),
            NameCheck::Nobody | NameCheck::Callback { .. } => boringssl::ServerIdentity::Unchecked,
        }
    }

    /// The one verdict on a completed TLS handshake. May run JS that closes the WebSocket.
    pub(super) fn accepts_tls_peer(
        &self,
        handshake: TlsHandshake,
        tls: &dyn ClientTls,
        chain_verified: bool,
        hostname: &[u8],
    ) -> bool {
        let peer = match handshake {
            TlsHandshake::First { peer, .. } => peer,
            // Without a tunnel, that socket goes to the target or to the HTTPS proxy of a ws:// target.
            TlsHandshake::Renegotiation if self.route == Route::ProxyTls => TlsPeer::Proxy,
            TlsHandshake::Renegotiation => TlsPeer::Target,
        };
        if !chain_verified {
            // As in Node, the callback never sees a chain that did not verify.
            return !self.reject_unauthorized(peer);
        }
        match (self.name_check(peer), handshake) {
            (NameCheck::Nobody, _) | (NameCheck::Callback { .. }, TlsHandshake::Renegotiation) => {
                true
            }
            (NameCheck::BuiltIn, _) => !hostname.is_empty() && tls.peer_is(hostname),
            (NameCheck::Callback { callback, enforce }, TlsHandshake::First { context, .. }) => {
                // Before the 101 the upgrade client hears of a renegotiation too.
                tls.has_renegotiated()
                    || run_check_server_identity(context, callback, tls, hostname)
                    || !enforce
            }
        }
    }
}

fn run_check_server_identity(
    context: ContextId,
    callback: JSValue,
    tls: &dyn ClientTls,
    hostname: &[u8],
) -> bool {
    let vm = VirtualMachine::get();
    let _context = vm.enter_context(context);
    let _scope = vm.enter_event_loop_scope();
    match call_check_server_identity(vm.global(), callback, tls, hostname) {
        Ok(approved) => approved,
        Err(err) => {
            let _ = bun_jsc::task::report_error_or_terminate(vm.global(), err);
            false
        }
    }
}

/// `Ok(true)` only if the callback ran and returned a falsy value.
fn call_check_server_identity(
    global: &JSGlobalObject,
    callback: JSValue,
    tls: &dyn ClientTls,
    hostname: &[u8],
) -> JsResult<bool> {
    let Some(cert) = tls.peer_certificate() else {
        return Ok(false);
    };
    let js_cert = legacy_certificate::to_js(&cert, global)?;
    let js_hostname = bun_jsc::bun_string_jsc::create_utf8_for_js(global, hostname)?;
    let verdict = callback.call(global, JSValue::UNDEFINED, &[js_hostname, js_cert])?;
    js_hostname.ensure_still_alive();
    js_cert.ensure_still_alive();
    if callback.call_may_have_been_dropped(global) {
        return Ok(false);
    }
    // As in `tls.connect()` (src/js/node/net.ts), any truthy verdict rejects: an async callback's Promise too.
    Ok(!verdict.is_truthy())
}
