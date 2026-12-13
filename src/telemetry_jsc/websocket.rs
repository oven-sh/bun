//! The `message` handler of a `ServerWebSocket`.

use bun_jsc::JSGlobalObject;
use bun_removable_features::removable_body_behind_value;
use bun_telemetry::{Instrument, SpanContext, SpanKind};
use bun_uws_sys::Opcode;

use crate::context::Parent;
use crate::held::HeldSpan;
use crate::native;

struct Traced {
    /// Messages link to the request that was upgraded. As its children they would make a trace without an end.
    upgrade: Option<SpanContext>,
}

/// One word, null while tracing is off.
pub struct TracedSocket(Option<Box<Traced>>);

impl TracedSocket {
    /// While the handler of the upgrade runs.
    #[inline(always)]
    pub fn new(global: &JSGlobalObject) -> TracedSocket {
        TracedSocket(bun_telemetry::enabled(Instrument::WebSocket).then(|| {
            removable_body_behind_value!(Telemetry, {
                Box::new(Traced {
                    upgrade: native::active_span_context(global),
                })
            })
        }))
    }

    #[inline(always)]
    pub fn begin_message(&self, global: &JSGlobalObject, opcode: Opcode, len: usize) -> HeldSpan {
        let Some(traced) = &self.0 else {
            return HeldSpan::default();
        };
        removable_body_behind_value!(Telemetry, {
            let instrument = Instrument::WebSocket;
            let is_wanted = bun_telemetry::enabled(instrument)
                && (traced.upgrade.is_some() || bun_telemetry::allows_root(instrument));
            let Some(data) = is_wanted
                .then(|| {
                    native::start_under(global, Parent::default(), instrument, SpanKind::Server)
                })
                .flatten()
            else {
                return HeldSpan::default();
            };
            let span = HeldSpan::new(global, data);
            span.describe(|r| {
                r.set_name(b"websocket.message");
                // There is no semantic convention yet. These are the names of dd-trace's plugin for ws.
                r.attr(
                    "websocket.message.type",
                    match opcode {
                        Opcode::Binary => "binary",
                        _ => "text",
                    },
                );
                r.attr("websocket.message.length", len as i64);
                if let Some(upgrade) = &traced.upgrade {
                    r.begin_link(upgrade, b"");
                }
            });
            span
        })
    }
}
