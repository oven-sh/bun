//! `node:dtls`: DTLS 1.2 of BoringSSL over a UDP socket of the event loop.

mod context;
mod cookie;
mod endpoint;
mod ffi;
mod session;

pub(crate) use context::Context;
pub(crate) use endpoint::Endpoint;
pub(crate) use session::Session;

/// The first argument of `dispatch` in src/js/internal/dtls/dtls.ts.
#[derive(Clone, Copy)]
enum Event {
    SessionNew,
    EndpointError,
    EndpointLost,
    Handshake,
    Message,
    Keylog,
    Error,
    Thrown,
    Close,
}

fn now_ns() -> u64 {
    bun_core::Timespec::now(bun_core::TimespecMockMode::ForceRealTime).ns()
}

fn add(counter: &core::cell::Cell<u64>, amount: u64) {
    counter.set(counter.get().wrapping_add(amount));
}

fn uv_message(error: &bun_sys::Error) -> &'static str {
    error
        .uv_code_label()
        .map_or("unknown error", |(_, label)| label)
}
