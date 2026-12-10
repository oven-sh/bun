//! HTTP/3 client over lsquic via packages/bun-usockets/src/quic.cpp.
//!
//! One `ClientContext` per HTTP-thread loop wraps the lsquic client engine;
//! each `ClientSession` is one QUIC connection to an origin and multiplexes
//! `Stream`s, each bound 1:1 to an `HTTPClient`. The result-delivery surface
//! is the same one H2 uses (`handleResponseMetadata` / `handleResponseBody` /
//! `InFlightRequest::finish`), so redirect, decompression, and FetchTasklet plumbing
//! are shared with HTTP/1.1.
//!
//! Layout mirrors `h2_client/`:
//!   - `Stream`         — one in-flight request
//!   - `ClientSession`  — one QUIC connection (pooled per origin)
//!   - `ClientContext`  — process-global lsquic engine + session registry
//!   - `encode`         — request header/body framing onto a quic.Stream
//!   - `callbacks`      — lsquic → Rust glue (on_hsk_done / on_stream_* / …)
//!   - `PendingConnect` — DNS-pending connect resolution
//!
//! `--trim` cuts this module at its functions' symbols (`FetchHttp3` in src/trim/features/web.def), so the ones called from outside are `#[inline(never)]`.

use core::sync::atomic::AtomicU32;

#[path = "h3_client/AltSvc.rs"]
pub mod alt_svc;
#[path = "h3_client/callbacks.rs"]
pub(crate) mod callbacks;
#[path = "h3_client/ClientContext.rs"]
pub(crate) mod client_context;
#[path = "h3_client/ClientSession.rs"]
pub mod client_session;
#[path = "h3_client/encode.rs"]
pub(crate) mod encode;
#[path = "h3_client/PendingConnect.rs"]
pub mod pending_connect;
#[path = "h3_client/Stream.rs"]
pub mod stream;

// Single `Output.scoped(.h3_client, .hidden)` for the whole module tree:
// the submodules share one `really_disable`/`is_visible_once`/lock by
// declaring it once here and importing it in each child.
bun_core::declare_scope!(h3_client, hidden);

pub(crate) use client_context::ClientContext;
pub use client_session::ClientSession;
pub use pending_connect::PendingConnect;

/// Live-object counters for the leak test in fetch-http3-client.test.ts.
/// Incremented at allocation, decremented in deinit. Read from the JS thread
/// via `bun_http_jsc`'s `h3_live_counts` so they must be atomic.
// Lower-case names kept so cross-crate readers (`bun_http_jsc`) and the gated
// submodules share one identifier; SCREAMING_SNAKE aliases preserved for the
// existing internal references.
#[allow(non_upper_case_globals)]
pub static live_sessions: AtomicU32 = AtomicU32::new(0);
#[allow(non_upper_case_globals)]
pub static live_streams: AtomicU32 = AtomicU32::new(0);
pub use live_streams as LIVE_STREAMS;
