use bun_boringssl_sys::OwnedSslCtx;
use bun_jsc::rare_data::SocketGroups;
use bun_jsc::{JSGlobalObject, JSValue, SystemError};
use bun_sql::shared::SSLMode;
use bun_uws::{self as uws, AnySocket, InitializedGroup, SocketOwner};

use crate::jsc::api::server_config::SSLConfig;
use crate::jsc::{VirtualMachine, verify_error_to_js};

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

pub(crate) fn handshake_error_to_js(
    err: &uws::us_bun_verify_error_t,
    tls_config: &SSLConfig,
    global: &JSGlobalObject,
) -> JSValue {
    const HINT: &[u8] = b". To trust this server, pass its CA certificate as tls.ca. To connect without verifying it, set tls.rejectUnauthorized to false";
    let is_unknown_ca = matches!(
        err.code_bytes(),
        b"DEPTH_ZERO_SELF_SIGNED_CERT"
            | b"SELF_SIGNED_CERT_IN_CHAIN"
            | b"UNABLE_TO_GET_ISSUER_CERT"
            | b"UNABLE_TO_GET_ISSUER_CERT_LOCALLY"
            | b"UNABLE_TO_VERIFY_LEAF_SIGNATURE"
    );
    if !is_unknown_ca || tls_config.has_ca() || !verifies_certificate(tls_config) {
        return verify_error_to_js(err, global);
    }
    SystemError {
        code: bun_core::String::clone_utf8(err.code_bytes()),
        message: bun_core::String::clone_utf8(&[err.reason_bytes(), HINT].concat()),
        ..Default::default()
    }
    .to_error_instance(global)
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
