//! Making sure a route is bundled before it is served, and queueing requests while it builds.

use super::*;
use bun_core::UnwrapOrOom as _;

pub(super) struct RequestEnsureRouteBundledCtx<'a> {
    pub(super) req: &'a Request,
    pub(super) resp: AnyResponse<'a>,
    pub(super) kind: deferred_request::HandlerKind,
    pub(super) route_bundle_index: route_bundle::Index,
}

impl RequestEnsureRouteBundledCtx<'_> {
    fn on_defer(
        &mut self,
        dev: &mut DevServer,
        bundle_field: BundleQueueType,
    ) -> JsResult<Deferral> {
        Ok(dev.defer_request(
            bundle_field,
            self.route_bundle_index,
            self.kind,
            self.req,
            self.resp,
        )?)
    }

    fn on_loaded(&mut self, dev: &mut DevServer) -> JsResult<()> {
        match self.kind {
            deferred_request::HandlerKind::ServerHandler => {
                let req = SavedRequestUnion::Stack(self.req);
                dev.on_framework_request_with_bundle(self.route_bundle_index, req, self.resp)
            }
            deferred_request::HandlerKind::BundledHtmlPage => {
                let method = Method::which(self.req.method()).unwrap_or(Method::POST);
                dev.on_html_request_with_bundle(self.route_bundle_index, self.resp, method);
                Ok(())
            }
        }
    }

    fn on_plugin_error(&mut self) -> JsResult<()> {
        self.resp.write_status(b"500 Internal Server Error");
        self.resp.end(b"Plugin Error", false);
        Ok(())
    }

    fn to_dev_response(&mut self) -> AnyResponse<'_> {
        self.resp
    }
}

#[derive(Copy, Clone)]
pub(super) enum BundleQueueType {
    NextBundle,
    CurrentBundle,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Deferral {
    Queued,
    /// The response is already written (413, 400) or closed, so nothing waits for a bundle.
    Answered,
}

pub(super) fn ensure_route_is_bundled(
    dev: &mut DevServer,
    route_bundle_index: route_bundle::Index,
    ctx: &mut RequestEnsureRouteBundledCtx<'_>,
) -> JsResult<()> {
    debug_assert!(dev.magic == Magic::Valid);
    debug_assert!(dev.server.is_some());
    let mut state = dev.route_bundle_ptr(route_bundle_index).server_state;
    let mut _pending = None;
    'sw: loop {
        match state {
            route_bundle::State::Unqueued => {
                // We already are bundling something, defer the request
                if dev.current_bundle.is_some() {
                    if ctx.on_defer(dev, BundleQueueType::NextBundle)? == Deferral::Answered {
                        return Ok(());
                    }
                    dev.next_bundle.route_queue.put(route_bundle_index, ())?;
                    dev.route_bundle_ptr(route_bundle_index).server_state =
                        route_bundle::State::DeferredToNextBundle;
                    return Ok(());
                }

                // No current bundle, we'll create a bundle with just this route, but first:
                // If plugins are not yet loaded, prepare them.
                let mut plugin = dev.plugin_state;
                'plugin: loop {
                    match plugin {
                        PluginState::Unknown => {
                            if dev.plugins.is_some() {
                                // Framework-provided plugin is likely going to be phased out later
                                dev.plugin_state = PluginState::Loaded;
                            } else {
                                // TODO: implement a proper solution here
                                // `vm()` is the centralized JSC_BORROW accessor (one
                                // `unsafe` site for the field); the borrow is dropped
                                // before the assignment so no overlap with `&mut dev`.
                                let vm = dev.vm();
                                let has_tailwind = vm
                                    .transpiler
                                    .get()
                                    .options
                                    .serve_plugins
                                    .iter()
                                    .flatten()
                                    .chain(vm.bake_config_plugin_names.get().iter())
                                    .find(|p| strings::includes(p, b"tailwind"))
                                    .map(|_| Default::default());
                                dev.has_tailwind_plugin_hack = has_tailwind;

                                // A plugin can stop the server, which frees `dev` with its last request.
                                _pending = dev.server.map(PendingRequest::new);
                                let load_result: crate::server::GetOrStartLoadResult = dev
                                    .server
                                    .as_ref()
                                    .expect("infallible: server bound")
                                    .get_or_load_plugins(
                                        crate::server::ServePluginsCallback::DevServer,
                                    );
                                match load_result {
                                    crate::server::GetOrStartLoadResult::Pending => {
                                        dev.plugin_state = PluginState::Pending;
                                        plugin = PluginState::Pending;
                                        continue 'plugin;
                                    }
                                    crate::server::GetOrStartLoadResult::Err => {
                                        dev.plugin_state = PluginState::Err;
                                        plugin = PluginState::Err;
                                        continue 'plugin;
                                    }
                                    crate::server::GetOrStartLoadResult::Ready(ready) => {
                                        dev.plugin_state = PluginState::Loaded;
                                        dev.plugins =
                                            ready.map(|ready| Plugins::Borrowed(ready.into()));
                                    }
                                }
                            }
                            break 'plugin;
                        }
                        PluginState::Pending => {
                            if ctx.on_defer(dev, BundleQueueType::NextBundle)? == Deferral::Answered
                            {
                                return Ok(());
                            }
                            dev.next_bundle.route_queue.put(route_bundle_index, ())?;
                            dev.route_bundle_ptr(route_bundle_index).server_state =
                                route_bundle::State::DeferredToNextBundle;
                            return Ok(());
                        }
                        PluginState::Err => {
                            // TODO: render plugin error page
                            ctx.on_plugin_error()?;
                            return Ok(());
                        }
                        PluginState::Loaded => break 'plugin,
                    }
                }

                // Prepare a bundle with just this route.
                let mut entry_points = EntryPointList::empty();
                dev.append_route_entry_points_if_not_stale(&mut entry_points, route_bundle_index)?;

                // If all files were already bundled (possible with layouts),
                // then no entry points will be queued up here. That does
                // not mean the route is ready for presentation.
                if entry_points.set.is_empty() {
                    if !dev.graphs.bundling_failures.is_empty() {
                        dev.route_bundle_ptr(route_bundle_index).server_state =
                            route_bundle::State::PossibleBundlingFailures;
                        state = route_bundle::State::PossibleBundlingFailures;
                        continue 'sw;
                    } else {
                        dev.route_bundle_ptr(route_bundle_index).server_state =
                            route_bundle::State::Loaded;
                        state = route_bundle::State::Loaded;
                        continue 'sw;
                    }
                }

                // A bundle moves a route out of `Bundling` only through the requests that wait for it.
                if ctx.on_defer(dev, BundleQueueType::NextBundle)? == Deferral::Answered {
                    return Ok(());
                }
                dev.next_bundle.route_queue.put(route_bundle_index, ())?;
                dev.route_bundle_ptr(route_bundle_index).server_state =
                    route_bundle::State::Bundling;

                dev.start_async_bundle(entry_points, false, Instant::now())
                    .unwrap_or_oom();
                return Ok(());
            }
            route_bundle::State::DeferredToNextBundle => {
                debug_assert!(
                    dev.next_bundle
                        .route_queue
                        .get(&route_bundle_index)
                        .is_some()
                );
                ctx.on_defer(dev, BundleQueueType::NextBundle)?;
                return Ok(());
            }
            route_bundle::State::Bundling => {
                debug_assert!(dev.current_bundle.is_some());
                ctx.on_defer(dev, BundleQueueType::CurrentBundle)?;
                return Ok(());
            }
            route_bundle::State::PossibleBundlingFailures => {
                if !dev.graphs.bundling_failures.is_empty() {
                    // Trace the graph to see if there are any failures that are
                    // reachable by this route.
                    match check_route_failures(dev, route_bundle_index, ctx.to_dev_response())? {
                        CheckResult::Stop => return Ok(()),
                        CheckResult::Ok => {} // Errors were cleared or not in the way.
                        CheckResult::Rebuild => {
                            state = route_bundle::State::Unqueued;
                            continue 'sw;
                        }
                    }
                }

                dev.route_bundle_ptr(route_bundle_index).server_state = route_bundle::State::Loaded;
                state = route_bundle::State::Loaded;
                continue 'sw;
            }
            route_bundle::State::Loaded => {
                ctx.on_loaded(dev)?;
                return Ok(());
            }
        }
    }
}

impl DevServer {
    fn defer_request(
        &mut self,
        bundle_field: BundleQueueType,
        route_bundle_index: route_bundle::Index,
        kind: deferred_request::HandlerKind,
        req: &Request,
        resp: AnyResponse,
    ) -> crate::Result<Deferral> {
        // An abort callback that is registered after the connection has closed is never called.
        if resp.is_closed() {
            return Ok(Deferral::Answered);
        }
        let method = Method::which(req.method()).unwrap_or(Method::GET);

        match kind {
            deferred_request::HandlerKind::BundledHtmlPage => {
                let handler = Handler::BundledHtmlPage(ResponseAndMethod {
                    // SAFETY: `resp` is not closed (checked above). The abort callback drops `handler`, and every
                    // other caller of `take_handler` responds immediately.
                    response: unsafe { uws::StoredResponse::new(resp) },
                    method,
                });
                let deferred = self.queue_request(bundle_field, route_bundle_index, handler);
                resp.on_aborted(
                    |deferred: *mut deferred_request::Node, _| {
                        // SAFETY: the list lets go of the request after the response has ended.
                        unsafe { (*deferred).value.on_abort() }
                    },
                    deferred.as_ptr(),
                );
                resp.suspend_timeout();
            }
            deferred_request::HandlerKind::ServerHandler => {
                let global = self.vm().global();
                let Some(saved) = self
                    .server
                    .as_ref()
                    .unwrap()
                    .prepare_and_save_js_request_context(req, resp, global, Some(method))?
                else {
                    return Ok(Deferral::Answered);
                };
                let ctx = *saved.ctx;
                let handler = Handler::ServerHandler(saved);
                let deferred = self.queue_request(bundle_field, route_bundle_index, handler);
                ctx.set_deferred_request(deferred.clone());
            }
        }
        Ok(Deferral::Queued)
    }
}

enum CheckResult {
    Stop,
    Ok,
    Rebuild,
}

pub(super) fn trace_route_failures(
    dev: &mut DevServer,
    route_bundle_index: route_bundle::Index,
) -> crate::Result<GraphTraceState> {
    let mut gts = dev.graphs.init_graph_trace_state(0)?;
    let _lock_guard = dev.graph_safety_lock.guard();
    match &dev.route_bundles[route_bundle_index.get() as usize].data {
        route_bundle::Data::Framework(fw) => {
            dev.trace_all_route_imports(fw.route_index, &mut gts, TraceImportGoal::FindErrors)?
        }
        route_bundle::Data::Html(html) => {
            dev.graphs
                .trace_imports(html.bundled_file, &mut gts, TraceImportGoal::FindErrors)?
        }
    }
    Ok(gts)
}

fn check_route_failures(
    dev: &mut DevServer,
    route_bundle_index: route_bundle::Index,
    resp: AnyResponse,
) -> crate::Result<CheckResult> {
    let gts = trace_route_failures(dev, route_bundle_index)?;
    let _lock_guard = dev.graph_safety_lock.guard();
    if !gts.failures.is_empty() {
        // See comment on this field for information
        if !dev.assume_perfect_incremental_bundling {
            // Cache bust EVERYTHING reachable
            {
                let mut it = gts.client_bits.iterator::<true, true>();
                while let Some(file_index) = it.next() {
                    dev.graphs.client.stale_files.set(file_index);
                }
            }
            {
                let mut it = gts.server_bits.iterator::<true, true>();
                while let Some(file_index) = it.next() {
                    dev.graphs.server.stale_files.set(file_index);
                }
            }
            return Ok(CheckResult::Rebuild);
        }

        dev.send_serialized_failures(resp, &gts.failures, None)?;
        Ok(CheckResult::Stop)
    } else {
        // Failures are unreachable by this route, so it is OK to load.
        Ok(CheckResult::Ok)
    }
}

impl DevServer {
    pub(crate) fn respond_for_html_bundle(
        &mut self,
        html: &bun_ptr::RefPtr<HTMLBundleRoute>,
        req: &Request,
        resp: AnyResponse,
    ) -> Result<(), AllocError> {
        if !is_allowed_dev_host(self, req) {
            host_forbidden(resp);
            return Ok(());
        }
        let route_bundle_index = self
            .get_or_put_route_bundle(route_bundle::UnresolvedIndex::Html(html))
            .map_err(|_| AllocError)?;
        let mut ctx = RequestEnsureRouteBundledCtx {
            req,
            resp,
            kind: deferred_request::HandlerKind::BundledHtmlPage,
            route_bundle_index,
        };
        let rbi = ctx.route_bundle_index;
        match ensure_route_is_bundled(self, rbi, &mut ctx) {
            Ok(()) => {}
            // This is the dev server's entry from Bun.serve's static-route
            // trampoline (`StaticRouteLike`, which otherwise never enters
            // JS): what bundling left pending is folded at this boundary.
            Err(err @ (jsc::JsError::Thrown | jsc::JsError::Terminated)) => {
                crate::dispatch::fold(Err(err))
            }
            Err(jsc::JsError::OutOfMemory) => return Err(AllocError),
        }
        Ok(())
    }

    pub(super) fn get_or_put_route_bundle(
        &mut self,
        route: route_bundle::UnresolvedIndex<'_>,
    ) -> crate::Result<route_bundle::Index> {
        let index_location: &::core::cell::Cell<route_bundle::IndexOptional> = match &route {
            route_bundle::UnresolvedIndex::Framework(route_index) => {
                ::core::cell::Cell::from_mut(&mut self.router.route_ptr_mut(*route_index).bundle)
            }
            route_bundle::UnresolvedIndex::Html(html) => &html.dev_server_id,
        };
        if let Some(bundle_index) = index_location.get() {
            return Ok(bundle_index);
        }

        let _g = self.graph_safety_lock.guard();

        // A file delivers its html to one route bundle only: a route `server.reload()` re-registers reuses it.
        if let route_bundle::UnresolvedIndex::Html(html) = route {
            if let Some(existing) = self
                .graphs
                .client
                .bundled_files
                .get(&html.bundle.path)
                .and_then(|file| file.html_route_bundle_index)
            {
                html.dev_server_id.set(Some(existing));
                return Ok(existing);
            }
        }

        let bundle_index =
            route_bundle::Index::init(u32::try_from(self.route_bundles.len()).expect("int cast"));

        self.route_bundles.reserve(1);
        self.route_bundles.push(RouteBundle {
            data: match route {
                route_bundle::UnresolvedIndex::Framework(route_index) => {
                    route_bundle::Data::Framework(route_bundle::Framework {
                        route_index,
                        cached_module_list: jsc::StrongOptional::empty(),
                        cached_client_bundle_url: jsc::StrongOptional::empty(),
                        cached_css_file_array: jsc::StrongOptional::empty(),
                    })
                }
                route_bundle::UnresolvedIndex::Html(html) => 'brk: {
                    let incremental_graph_index =
                        self.graphs.insert_stale_extra::<{ Side::Client }>(
                            &html.bundle.path,
                            bake::Graph::Client,
                            incremental_graph::RouteKind::Route,
                        )?;
                    let file = &mut self.graphs.client.bundled_files.values_mut()
                        [incremental_graph_index.get() as usize];
                    file.html_route_bundle_index = Some(bundle_index);
                    break 'brk route_bundle::Data::Html(route_bundle::Html {
                        html_bundle: html.clone(),
                        bundled_file: incremental_graph_index,
                        bundled_html: None,
                        cached_response: None,
                    });
                }
            },
            client_script_generation: {
                let mut buf = [0u8; 4];
                bun_boringssl_sys::rand_bytes(&mut buf);
                u32::from_ne_bytes(buf)
            },
            server_state: route_bundle::State::Unqueued,
            client_bundle: None,
            active_viewers: 0,
        });
        index_location.set(Some(bundle_index));
        Ok(bundle_index)
    }
}

impl DevServer {
    pub(crate) fn route_to_bundle_index_slow(
        &mut self,
        pattern: &[u8],
    ) -> Option<route_bundle::Index> {
        // In the order in which the server tries them: the file system routes handle "/*".
        if let Some(html) = self.html_router.get(pattern) {
            return Some(
                self.get_or_put_route_bundle(route_bundle::UnresolvedIndex::Html(&html))
                    .unwrap_or_oom(),
            );
        }
        let matched = self.router.match_slow(pattern, &mut Default::default());
        if let Some(route_index) = matched {
            return Some(
                self.get_or_put_route_bundle(route_bundle::UnresolvedIndex::Framework(route_index))
                    .unwrap_or_oom(),
            );
        }
        if let Some(html) = self.html_router.fallback.clone() {
            return Some(
                self.get_or_put_route_bundle(route_bundle::UnresolvedIndex::Html(&html))
                    .unwrap_or_oom(),
            );
        }
        None
    }
}

#[derive(Default)]
pub(crate) struct HTMLRouter {
    pub(crate) map: StringHashMap<bun_ptr::RefPtr<HTMLBundleRoute>>,
    /// If a catch-all route exists, it is not stored in map, but here.
    pub(crate) fallback: Option<bun_ptr::RefPtr<HTMLBundleRoute>>,
}

impl HTMLRouter {
    pub(crate) fn empty() -> HTMLRouter {
        HTMLRouter {
            map: StringHashMap::new(),
            fallback: None,
        }
    }

    /// The route that the server picks for `path`, other than `fallback`.
    pub(crate) fn get(&self, path: &[u8]) -> Option<bun_ptr::RefPtr<HTMLBundleRoute>> {
        if let Some(route) = self.map.get(path) {
            return Some(route.clone());
        }
        self.map
            .iter()
            .filter_map(|(pattern, route)| Some((match_pattern(pattern, path)?, pattern, route)))
            .max_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1[..].cmp(&a.1[..])))
            .map(|(_, _, route)| route.clone())
    }

    pub(crate) fn put(
        &mut self,
        path: &[u8],
        route: bun_ptr::RefPtr<HTMLBundleRoute>,
    ) -> crate::Result<()> {
        if path == b"/*" {
            self.fallback = Some(route);
        } else {
            self.map.put(path, route)?;
        }
        Ok(())
    }

    pub(crate) fn clear(&mut self) {
        self.map.clear();
        self.fallback = None;
    }
}

/// How well a `routes` pattern matches `path`: one byte per segment, where more is more specific, so
/// that the greatest of several matches is the one that the server picks.
fn match_pattern(pattern: &[u8], path: &[u8]) -> Option<Vec<u8>> {
    let mut path = strings::split(path, b"/");
    let mut pattern = strings::split(pattern, b"/");
    let mut ranks = Vec::new();
    while let Some(segment) = pattern.next() {
        let actual = path.next()?;
        if segment.first() == Some(&b'*') {
            ranks.push(0);
            return pattern.next().is_none().then_some(ranks);
        }
        ranks.push(match segment {
            [b':', ..] if !actual.is_empty() => 1,
            _ if segment == actual => 2,
            _ => return None,
        });
    }
    path.next().is_none().then_some(ranks)
}

// HTMLRouter::deinit → Drop on map
