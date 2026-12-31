//! The `message` handler of a `ServerWebSocket`.

use bun_jsc::JSGlobalObject;
use bun_removable_features::removable_body_behind_value;
use bun_telemetry::{Instrument, SpanContext, SpanKind};
use bun_uws_sys::Opcode;

use crate::context::Parent;
use crate::held::HeldSpan;
use crate::native;

/// The span of the request that was upgraded, which messages link to: as its children they would make a trace without
/// an end. One word, null if there was none.
pub struct TracedSocket(Option<Box<SpanContext>>);

impl TracedSocket {
    /// While the handler of the upgrade runs.
    #[inline(always)]
    pub fn new(global: &JSGlobalObject) -> TracedSocket {
        if !bun_telemetry::enabled(Instrument::WebSocket) {
            return TracedSocket(None);
        }
        removable_body_behind_value!(Telemetry, {
            TracedSocket(native::active_span_context(global).map(Box::new))
        })
    }

    #[inline(always)]
    pub fn begin_message(&self, global: &JSGlobalObject, opcode: Opcode, len: usize) -> HeldSpan {
        let instrument = Instrument::WebSocket;
        if !bun_telemetry::enabled(instrument) {
            return HeldSpan::default();
        }
        removable_body_behind_value!(Telemetry, {
            let is_wanted = self.0.is_some() || bun_telemetry::allows_root(instrument);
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
                if let Some(upgrade) = &self.0 {
                    r.begin_link(upgrade, b"");
                }
            });
            span
        })
    }
}
