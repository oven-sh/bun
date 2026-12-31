use bun_collections::HashMap;
use bun_core::strings;
use bun_core::{Output, feature_flags};
use bun_uws::AnyWebSocket;
use bun_uws_sys::router::{Router, Routes as _};
use bun_uws_sys::web_socket::{Event, UserData};
use bun_uws_sys::{Opcode, SendStatus, WebSocketBehavior};

use crate::timer::EventLoopTimerState;

use super::source_map_store::{self, RemoveOrUpgradeMode};
use super::{ConsoleLogKind, DevServer, HmrTopic, IncomingMessageId, MessageId};
use crate::bake::dev_server::HmrTopicBits;

// Struct definition lives in `dev_server/mod.rs` so the public
// `crate::bake::dev_server::HmrSocket` path and these impl blocks name a
// single type (no cross-type pointer casts).
pub(crate) use super::HmrSocket;
use super::*;

struct InvalidMessage;

/// Room for the bundle of a large route. Each page that has stopped reading can hold this much memory.
const MAX_UNREAD_BYTES: u32 = 64 * 1024 * 1024;

impl HmrSocket {
    fn new(dev: *mut DevServer) -> Box<HmrSocket> {
        Box::new(HmrSocket {
            dev,
            subscriptions: HmrTopicBits::empty(),
            active_route: None,
            referenced_source_maps: HashMap::default(),
            underlying: None,
            inspector_connection_id: -1,
        })
    }

    fn on_open(&mut self, dev: &DevServer, ws: &AnyWebSocket) {
        let mut header = [0u8; 1 + DevServer::CONFIGURATION_HASH_KEY_LEN];
        header[0] = MessageId::Version.char();
        header[1..].copy_from_slice(&dev.configuration_hash_key);
        let send_status = ws.send(&header, Opcode::Binary, false);
        self.underlying = Some(ws.us_socket());

        if send_status != SendStatus::Dropped {
            // Notify inspector about client connection
            if let Some(agent) = dev.inspector() {
                self.inspector_connection_id = agent.next_connection_id();
                agent
                    .notify_client_connected(dev.inspector_server_id, self.inspector_connection_id);
            }
        }
    }

    /// Closing the socket frees `self`, so the caller does it.
    fn on_message(
        &mut self,
        dev: &mut DevServer,
        ws: &AnyWebSocket,
        msg: &[u8],
    ) -> Result<(), InvalidMessage> {
        if msg.is_empty() {
            return Err(InvalidMessage);
        }

        // `msg[0]` may be any byte. Transmuting an out-of-range u8 into a
        // #[repr(u8)] enum is UB regardless of a wildcard match arm — match on
        // the raw byte instead.
        match msg[0] {
            x if x == IncomingMessageId::Init as u8 => {
                if msg.len() != 9 {
                    return Err(InvalidMessage);
                }
                let mut generation_bytes = [0u8; 4];
                if strings::decode_hex_to_bytes(&mut generation_bytes, &msg[1..]).is_err() {
                    return Err(InvalidMessage);
                }
                let generation = u32::from_ne_bytes(generation_bytes);
                let source_map_id = source_map_store::Key::init((generation as u64) << 32);
                if dev
                    .source_maps
                    .remove_or_upgrade_weak_ref(source_map_id, RemoveOrUpgradeMode::Upgrade)
                {
                    self.referenced_source_maps.insert(source_map_id, ());
                }
            }
            x if x == IncomingMessageId::Subscribe as u8 => {
                let mut new_bits = HmrTopicBits::empty();
                let topics = &msg[1..];
                if topics.len() > HmrTopic::MAX_COUNT {
                    return Ok(());
                }
                for &ch in topics {
                    if let Some(topic) = HmrTopic::from_u8(ch) {
                        new_bits.insert(topic.as_bit());
                    }
                }
                for &field in HmrTopic::ALL {
                    let bit = field.as_bit();
                    if new_bits.contains(bit) && !self.subscriptions.contains(bit) {
                        let _ = ws.subscribe(&field.uws_topic());

                        // on-subscribe hooks
                        if feature_flags::BAKE_DEBUGGING_FEATURES {
                            match field {
                                HmrTopic::IncrementalVisualizer => {
                                    dev.emit_incremental_visualizer_events += 1;
                                }
                                HmrTopic::MemoryVisualizer => {
                                    dev.emit_memory_visualizer_events += 1;
                                    dev.emit_memory_visualizer_message();
                                    if dev.emit_memory_visualizer_events == 1 {
                                        debug_assert!(
                                            dev.memory_visualizer_timer.state.get()
                                                != EventLoopTimerState::ACTIVE
                                        );
                                        let next = bun_core::Timespec::ms_from_now(
                                            bun_core::TimespecMockMode::ForceRealTime,
                                            1000,
                                        );
                                        crate::jsc_hooks::timer_all().update(
                                            OwnedTimer::node(
                                                &raw const dev.memory_visualizer_timer,
                                            ),
                                            &next,
                                        );
                                    }
                                }
                                _ => {}
                            }
                        }
                    } else if !new_bits.contains(bit) && self.subscriptions.contains(bit) {
                        let _ = ws.unsubscribe(&field.uws_topic());
                    }
                }
                Self::on_unsubscribe(dev, !new_bits & self.subscriptions);
                self.subscriptions = new_bits;
            }
            x if x == IncomingMessageId::SetUrl as u8 => {
                let pattern = &msg[1..];
                // `match_slow` requires an absolute path; these are peer bytes.
                if pattern.first() != Some(&b'/') {
                    return Err(InvalidMessage);
                }
                let maybe_rbi = dev.route_to_bundle_index_slow(pattern);
                if let Some(agent) = dev.inspector() {
                    if self.inspector_connection_id > -1 {
                        let pattern_str = bun_core::StringView::from_bytes(pattern);
                        agent.notify_client_navigated(
                            dev.inspector_server_id,
                            self.inspector_connection_id,
                            &pattern_str,
                            maybe_rbi.map(|i| i.get() as i32).unwrap_or(-1),
                        );
                    }
                }
                let Some(rbi) = maybe_rbi else {
                    return Ok(());
                };
                if let Some(old) = self.active_route {
                    if old == rbi {
                        return Ok(());
                    }
                    dev.route_bundle_ptr(old).active_viewers -= 1;
                }
                dev.route_bundle_ptr(rbi).active_viewers += 1;
                self.active_route = Some(rbi);
                let mut response = [0u8; 5];
                response[0] = MessageId::SetUrlResponse.char();
                response[1..].copy_from_slice(&rbi.get().to_ne_bytes());

                let _ = ws.send(&response, Opcode::Binary, false);
            }
            x if x == IncomingMessageId::TestingBatchEvents as u8 => {
                match &mut dev.testing_batch_events {
                    super::TestingBatchEvents::Disabled => {
                        if dev.current_bundle.is_some() {
                            dev.testing_batch_events = super::TestingBatchEvents::EnableAfterBundle;
                        } else {
                            dev.testing_batch_events =
                                super::TestingBatchEvents::Enabled(Default::default());
                            dev.publish(
                                HmrTopic::TestingWatchSynchronization,
                                &[MessageId::TestingWatchSynchronization.char(), 0],
                                bun_uws::Opcode::Binary,
                            );
                        }
                    }
                    super::TestingBatchEvents::EnableAfterBundle
                    | super::TestingBatchEvents::ReleaseAfterBundle(_) => {
                        // A duplicate `H` is a protocol violation, not an invariant.
                        return Err(InvalidMessage);
                    }
                    super::TestingBatchEvents::Enabled(batch) => {
                        let batch = core::mem::take(batch);
                        dev.testing_batch_events = super::TestingBatchEvents::Disabled;

                        // An unbundled route's request can start a bundle;
                        // `start_async_bundle` requires none in flight.
                        if dev.current_bundle.is_some() {
                            dev.testing_batch_events =
                                super::TestingBatchEvents::ReleaseAfterBundle(batch);
                            return Ok(());
                        }

                        dev.release_testing_batch(batch);
                    }
                }
            }
            x if x == IncomingMessageId::ConsoleLog as u8 => {
                if msg.len() < 2 {
                    return Err(InvalidMessage);
                }

                let kind = match msg[1] {
                    b'l' => ConsoleLogKind::Log,
                    b'e' => ConsoleLogKind::Err,
                    _ => {
                        return Err(InvalidMessage);
                    }
                };

                let data = &msg[2..];

                if let Some(agent) = dev.inspector() {
                    let log_str = bun_core::StringView::from_bytes(data);
                    agent.notify_console_log(dev.inspector_server_id, kind as u8, &log_str);
                }

                if dev.broadcast_console_log_from_browser_to_server {
                    let arena = bun_alloc::Arena::new();
                    let data = super::error_report_request::sanitize_for_terminal(data, &arena);
                    match kind {
                        ConsoleLogKind::Log => {
                            bun_core::pretty!("<r><d>[browser]<r> {}<r>\n", bstr::BStr::new(data));
                        }
                        ConsoleLogKind::Err => {
                            bun_core::pretty_error!(
                                "<r><d>[browser]<r> {}<r>\n",
                                bstr::BStr::new(data)
                            );
                        }
                    }
                    Output::flush();
                }
            }
            x if x == IncomingMessageId::UnrefSourceMap as u8 => {
                let payload = &msg[1..];
                let Ok(bytes) = <[u8; 8]>::try_from(payload.get(0..8).unwrap_or(&[])) else {
                    return Err(InvalidMessage);
                };
                let source_map_id = source_map_store::Key::init(u64::from_le_bytes(bytes));
                let Some(kv) = self.referenced_source_maps.remove_entry(&source_map_id) else {
                    bun_core::debug_warn!(
                        "unref_source_map: no entry found: {:x}\n",
                        source_map_id.get()
                    );
                    return Ok(()); // no entry may happen.
                };
                dev.source_maps.unref(kv.0);
            }
            _ => return Err(InvalidMessage),
        }
        Ok(())
    }

    fn on_unsubscribe(dev: &mut DevServer, field: HmrTopicBits) {
        if feature_flags::BAKE_DEBUGGING_FEATURES {
            if field.contains(HmrTopic::IncrementalVisualizer.as_bit()) {
                dev.emit_incremental_visualizer_events -= 1;
            }
            if field.contains(HmrTopic::MemoryVisualizer.as_bit()) {
                dev.emit_memory_visualizer_events -= 1;
                if dev.emit_memory_visualizer_events == 0 {
                    dev.memory_visualizer_timer.disarm();
                }
            }
        }
    }

    /// Drops this socket's visualizer subscriptions, `active_viewers` count and source map refs.
    fn release(&self, dev: &mut DevServer) {
        Self::on_unsubscribe(dev, self.subscriptions);

        if self.inspector_connection_id > -1 {
            // Notify inspector about client disconnection
            if let Some(agent) = dev.inspector() {
                agent.notify_client_disconnected(
                    dev.inspector_server_id,
                    self.inspector_connection_id,
                );
            }
        }

        if let Some(old) = self.active_route {
            dev.route_bundle_ptr(old).active_viewers -= 1;
        }

        for key in self.referenced_source_maps.keys() {
            dev.source_maps.unref(*key);
        }
    }
}

impl bun_uws_sys::web_socket::WebSocketHandler for HmrSocket {
    #[inline]
    fn on_event(this: UserData<'_, Self>, ws: &AnyWebSocket, event: Event<'_>) {
        let this = this.into_ptr();
        match event {
            // SAFETY: `this` is the `Box` allocated by the upgrade handler, live until `Close`. The dev server
            // closes its sockets before it is freed, and the upgrade handler keeps it alive without
            // borrowing it.
            Event::Open => unsafe { (*this).on_open(&*(*this).dev, ws) },
            Event::Message(message, _) => {
                // SAFETY: `this` and `dev` are live, see `Open`. The borrows end with the call, and their aliasing
                // requirements are no stricter than those of the HTTP handlers (see `set_routes`).
                if unsafe { (*this).on_message(&mut *(*this).dev, ws, message) }.is_err() {
                    ws.close();
                }
            }
            Event::Close(..) => {
                // SAFETY: `this` comes from `into_raw` in the upgrade handler, and uWS no longer uses it. `dev`
                // is live or null. For aliasing, see `Message`.
                let (dev, socket) = unsafe { ((*this).dev.as_mut(), bun_core::heap::take(this)) };
                if let Some(dev) = dev {
                    let removed = dev.active_websocket_connections.remove(&this);
                    debug_assert!(removed.is_some());
                    socket.release(dev);
                }
            }
            Event::Drain | Event::Ping(_) | Event::Pong(_) => {}
        }
    }
}

impl DevServer {
    pub(super) fn set_hmr_route<const SSL: bool>(&mut self, router: Router<'_, uws::NewApp<SSL>>) {
        let path = const_format::concatcp!(INTERNAL_PREFIX, "/hmr").as_bytes();
        let dev = std::ptr::from_mut::<Self>(self);
        let behavior = WebSocketBehavior {
            max_backpressure: MAX_UNREAD_BYTES,
            // A page that missed a message is out of date, and it reloads when it connects again.
            close_on_backpressure_limit: true,
            ..Default::default()
        };
        let router = router.for_web_sockets::<HmrSocket>(behavior, dev.cast());
        let get = Some(Method::GET);
        router.route_raw(get, path, dev, |this, req, (res, upgrade_ctx)| {
            // SAFETY: `this` is the live DevServer registered for the upgrade callback.
            // `res.upgrade(..)` synchronously runs `on_open`, which reads the DevServer through
            // the socket's backref, so the borrows below are scoped to their statements.
            if !is_allowed_dev_host(unsafe { &*this }, req) {
                host_forbidden(res.into());
                return;
            }
            if !is_allowed_dev_origin(req) {
                origin_forbidden(res.into());
                return;
            }
            let dw = bun_core::heap::into_raw(HmrSocket::new(this));
            // SAFETY: `this` is live (see above).
            let server = unsafe {
                let _ = (*this).active_websocket_connections.insert(dw, ());
                (*this).server.unwrap()
            };
            // `upgrade` ends the HTTP connection, and a stopped server frees `this` with its last one.
            let _pending = PendingRequest::new(server);
            // SAFETY: `upgrade_ctx` is this route's context, whose handler frees `dw` on `Close` and retains no
            // `UserData`. `res` is not used afterwards.
            let upgraded = unsafe {
                res.upgrade(
                    dw.cast(),
                    req.header(b"sec-websocket-key").unwrap_or(b""),
                    req.header(b"sec-websocket-protocol").unwrap_or(b""),
                    req.header(b"sec-websocket-extension").unwrap_or(b""),
                    upgrade_ctx,
                )
            };
            if !upgraded {
                // The connection was already closed, so uWS never stored `dw` and `Close` won't come.
                // SAFETY: `this` is live (see above).
                let _ = unsafe { (*this).active_websocket_connections.remove(&dw) };
                // SAFETY: `dw` was allocated above and nothing else owns it.
                drop(unsafe { bun_core::heap::take(dw) });
            }
        });
    }

    pub(crate) fn close_hmr_sockets(&mut self) {
        for &s in ::core::mem::take(&mut self.active_websocket_connections).keys() {
            // SAFETY: a socket is live until it is closed. The borrow ends before that.
            let socket = unsafe { &mut *s };
            socket.release(self);
            socket.dev = ::core::ptr::null_mut();
            if let Some(websocket) = socket.underlying {
                // SAFETY: `on_open` stored this upgraded socket, and the `Close` event removes its entry from the map.
                unsafe { bun_uws::AnyWebSocket::from_us_socket(websocket) }.close();
            }
        }
    }

    pub(crate) fn publish(&self, topic: HmrTopic, message: &[u8], opcode: Opcode) {
        if let Some(s) = &self.server {
            let _ = s.publish(&topic.uws_topic(), message, opcode, false);
        }
    }

    pub(crate) fn num_subscribers(&self, topic: HmrTopic) -> u32 {
        if let Some(s) = &self.server {
            s.num_subscribers(&topic.uws_topic())
        } else {
            0
        }
    }

    /// Either of two conditions make this true:
    /// - The inspector is enabled
    /// - The user passed "console": true in serve options
    pub(super) fn should_receive_console_log_from_browser(&self) -> bool {
        self.inspector().is_some() || self.broadcast_console_log_from_browser_to_server
    }
}
