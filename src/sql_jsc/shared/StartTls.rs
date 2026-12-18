use bun_boringssl_sys::OwnedSslCtx;
use bun_jsc::rare_data::SocketGroups;
use bun_sql::shared::SSLMode;
use bun_uws::{self as uws, AnySocket, InitializedGroup, SocketOwner};

use crate::jsc::VirtualMachine;
use crate::jsc::api::server_config::SSLConfig;

pub(crate) enum StartTlsError {
    /// The socket is not a connected plain one.
    NotPlain,
    Failed,
}

/// A named `prefer` or `require` arrives as `rejectUnauthorized: false` (`handshakeOptions` in options.ts).
pub(crate) fn verifies_certificate(tls_config: &SSLConfig) -> bool {
    tls_config.reject_unauthorized() != 0
}

pub(crate) fn verifies_hostname(tls_config: &SSLConfig, ssl_mode: SSLMode) -> bool {
    verifies_certificate(tls_config) && ssl_mode != SSLMode::VerifyCa
}

/// Turns the plain socket of `owner` into a TLS client socket and starts the handshake.
pub(crate) fn start_tls<T: SocketOwner<false, Handle = AnySocket<'static>> + SocketOwner<true>>(
    owner: &T,
    group: for<'a> fn(&'a SocketGroups, &'static uws::Loop) -> InitializedGroup<'a>,
    secure: Option<&OwnedSslCtx>,
    tls_config: &SSLConfig,
) -> Result<(), StartTlsError> {
    let AnySocket::SocketTcp(tcp) = SocketOwner::<false>::socket(owner).get() else {
        return Err(StartTlsError::NotPlain);
    };
    let raw = tcp.socket.get().ok_or(StartTlsError::NotPlain)?;
    // SAFETY: a SQL connection only joins a group of its context's `SocketGroups`.
    let groups = unsafe { SocketGroups::of(raw) };
    let ssl_ctx = secure.expect("sslmode asks for TLS");
    group(groups, VirtualMachine::get().uws_loop())
        .adopt_tls(owner, ssl_ctx, tls_config.sni())
        .ok_or(StartTlsError::Failed)?;
    if verifies_certificate(tls_config) {
        uws::SocketTLS::from(raw).set_inline_reject();
    }
    raw.start_tls_handshake();
    Ok(())
}
