//! Starting bundles: choosing entry points, the bundle queue, and plugin loading.

use super::*;
use bun_core::UnwrapOrOom as _;
use bun_ptr::detach_lifetime_mut;

impl DevServer {
    pub(super) fn append_route_entry_points_if_not_stale(
        &mut self,
        entry_points: &mut EntryPointList,
        rbi: route_bundle::Index,
    ) {
        let server_file_names = self.graphs.server.bundled_files.keys();
        let client_file_names = self.graphs.client.bundled_files.keys();

        // Build a list of all files that have not yet been bundled.
        // Note: split borrow — `route_bundle_ptr`/`type_ptr` are `&mut self`;
        // index `route_bundles`/`types` immutably so the SoA key slices above stay live.
        match &self.route_bundles[rbi.get() as usize].data {
            route_bundle::Data::Framework(bundle) => {
                let mut route = self.router.route_ptr(bundle.route_index);
                let router_type = self.router.type_ptr_const(route.r#type);
                let (rt_server_file, rt_client_file) =
                    (router_type.server_file, router_type.client_file);
                self.append_opaque_entry_point::<{ bake::Side::Server }>(
                    server_file_names,
                    entry_points,
                    OpaqueFileIdOrOptional::Id(rt_server_file),
                );
                self.append_opaque_entry_point::<{ bake::Side::Client }>(
                    client_file_names,
                    entry_points,
                    rt_client_file,
                );
                self.append_opaque_entry_point::<{ bake::Side::Server }>(
                    server_file_names,
                    entry_points,
                    route.file_page,
                );
                self.append_opaque_entry_point::<{ bake::Side::Server }>(
                    server_file_names,
                    entry_points,
                    route.file_layout,
                );
                while let Some(parent_index) = route.parent {
                    route = self.router.route_ptr(parent_index);
                    self.append_opaque_entry_point::<{ bake::Side::Server }>(
                        server_file_names,
                        entry_points,
                        route.file_layout,
                    );
                }
                // A router whose pages also run in the browser: the same files, in the client graph.
                for path in self.client_page_files(bundle.route_index).iter() {
                    let file = self.graphs.client.bundled_files.get(path, None);
                    if file.is_none_or(incremental_graph::File::is_stale) {
                        entry_points.append_js(path, bake::Graph::Client);
                    }
                }
            }
            route_bundle::Data::Html(html) => {
                entry_points.append_html(&html.html_bundle.bundle.path);
            }
        }

        self.append_tailwind_entry_points(entry_points);
    }

    /// The set names stylesheets by path: every css module of each path is bundled again.
    pub(super) fn append_tailwind_entry_points(&self, entry_points: &mut EntryPointList) {
        if let Some(map) = &self.has_tailwind_plugin_hack {
            for abs_path in map.keys() {
                self.graphs
                    .client
                    .append_css_modules_of_path(abs_path, entry_points);
            }
        }
    }
}

#[derive(Copy, Clone)]
pub(crate) struct CacheEntry {
    pub(crate) kind: FileKind,
}

impl DevServer {
    pub(crate) fn is_file_cached(
        &mut self,
        path: &[u8],
        key_loader: Option<Loader>,
        side: bake::Graph,
    ) -> Option<CacheEntry> {
        // Barrel files with deferred records must always be re-parsed.
        if self.barrel_files_with_deferrals.contains_key(path) {
            return None;
        }

        let _g = self.graph_safety_lock.guard();

        let file = match side {
            bake::Graph::Client => self.graphs.client.bundled_files.get(path, key_loader),
            bake::Graph::Server | bake::Graph::Ssr => {
                self.graphs.server.bundled_files.get(path, key_loader)
            }
        }?;
        // The server and SSR graphs share one record per file.
        let bundled_for_side = match side {
            bake::Graph::Client => true,
            bake::Graph::Server => file.is_rsc,
            bake::Graph::Ssr => file.is_ssr,
        };
        (!file.is_stale() && bundled_for_side).then(|| CacheEntry {
            kind: file.file_kind(),
        })
    }

    fn append_opaque_entry_point<const SIDE: bake::Side>(
        &self,
        file_names: &[Box<[u8]>],
        entry_points: &mut EntryPointList,
        optional_id: impl Into<OpaqueFileIdOrOptional>,
    ) {
        let file = match optional_id.into() {
            OpaqueFileIdOrOptional::Optional(o) => match o {
                Some(f) => f,
                None => return,
            },
            OpaqueFileIdOrOptional::Id(f) => f,
        };

        let file_index = from_opaque_file_id::<SIDE>(file);
        let files = match SIDE {
            bake::Side::Server => self.graphs.server.bundled_files.values(),
            bake::Side::Client => self.graphs.client.bundled_files.values(),
        };
        if files[file_index.get() as usize].is_stale() {
            entry_points.append_js(&file_names[file_index.get() as usize], SIDE.graph());
        }
    }

    pub(crate) fn route_bundle_ptr(&mut self, idx: route_bundle::Index) -> &mut RouteBundle {
        &mut self.route_bundles[idx.get() as usize]
    }
}

#[repr(transparent)]
#[derive(Copy, Clone)]
pub(crate) struct RouteIndexAndRecurseFlag(pub u32);

impl RouteIndexAndRecurseFlag {
    pub(crate) fn new(route_index: router::RouteIndex, should_recurse_when_visiting: bool) -> Self {
        RouteIndexAndRecurseFlag(
            (route_index.get() & 0x7FFF_FFFF) | ((should_recurse_when_visiting as u32) << 31),
        )
    }
    pub(crate) fn route_index(self) -> router::RouteIndex {
        router::RouteIndex::init(self.0 & 0x7FFF_FFFF)
    }
    pub(crate) fn should_recurse_when_visiting(self) -> bool {
        (self.0 >> 31) != 0
    }
}

/// Bake needs to specify which graph (client/server/ssr) each entry point is.
#[derive(Default)]
pub(crate) struct EntryPointList {
    pub(crate) set: bun_collections::StringArrayHashMap<entry_point_list::Flags>,
    /// The modules with a key loader. `set` has the others, so this has no heap block in a project without one.
    pub(crate) keyed: Vec<entry_point_list::KeyedEntry>,
}

pub(crate) mod entry_point_list {
    pub(crate) struct KeyedEntry {
        pub(crate) path: Box<[u8]>,
        pub(crate) loader: bun_ast::Loader,
        pub(crate) flags: Flags,
    }

    bitflags::bitflags! {
        #[derive(Copy, Clone)]
        #[repr(transparent)]
        pub struct Flags: u8 {
            const CLIENT = 1 << 0;
            const SERVER = 1 << 1;
            const SSR = 1 << 2;
            /// When this is set, also set CLIENT
            const CSS = 1 << 3;
            /// The html file of a route. When this is set, also set CLIENT
            const HTML = 1 << 4;
        }
    }
}

impl EntryPointList {
    pub(crate) fn empty() -> EntryPointList {
        EntryPointList::default()
    }

    pub(crate) fn append_js(&mut self, abs_path: &[u8], side: bake::Graph) {
        self.append(
            abs_path,
            match side {
                bake::Graph::Server => entry_point_list::Flags::SERVER,
                bake::Graph::Client => entry_point_list::Flags::CLIENT,
                bake::Graph::Ssr => entry_point_list::Flags::SSR,
            },
        )
    }

    pub(crate) fn append_css(&mut self, abs_path: &[u8]) {
        self.append(
            abs_path,
            entry_point_list::Flags::CLIENT | entry_point_list::Flags::CSS,
        )
    }

    /// The html file of a route: an import attribute or a bunfig `[loader]` entry may have made it html.
    pub(crate) fn append_html(&mut self, abs_path: &[u8]) {
        self.append(
            abs_path,
            entry_point_list::Flags::CLIENT | entry_point_list::Flags::HTML,
        )
    }

    /// Deduplictes requests to bundle the same file twice.
    pub(crate) fn append(&mut self, abs_path: &[u8], flags: entry_point_list::Flags) {
        *self.set.entry_ref(abs_path).or_insert(flags) |= flags;
    }

    /// `append` for the module of `abs_path` with the key loader `loader`.
    pub(crate) fn append_keyed(
        &mut self,
        abs_path: &[u8],
        loader: Loader,
        flags: entry_point_list::Flags,
    ) {
        let existing = (self.keyed.iter_mut())
            .find(|entry| entry.loader == loader && *entry.path == *abs_path);
        match existing {
            Some(entry) => entry.flags |= flags,
            None => self.keyed.push(entry_point_list::KeyedEntry {
                path: abs_path.into(),
                loader,
                flags,
            }),
        }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.set.is_empty() && self.keyed.is_empty()
    }
}

impl DevServer {
    pub(crate) fn put_or_overwrite_asset(
        &mut self,
        path: &bun_bundler::bun_fs::Path<'_>,
        key_loader: Option<Loader>,
        contents: crate::webcore::blob::Any,
        content_hash: u64,
    ) {
        let _g = self.graph_safety_lock.guard();
        self.replace_asset_path(
            path.text,
            key_loader,
            contents,
            &MimeType::by_extension(path.name().ext_without_leading_dot()),
            content_hash,
        );
    }

    pub(crate) fn on_plugins_resolved(
        &mut self,
        plugins: ::core::ptr::NonNull<crate::api::js_bundler::Plugin>,
    ) {
        self.plugins = Some(Plugins::Borrowed(plugins));
        self.plugin_state = PluginState::Loaded;
        self.start_next_bundle_if_present();
    }

    pub(crate) fn on_plugins_rejected(&mut self) {
        self.plugin_state = PluginState::Err;
        // Completing the last request on a stopped server frees `self`, so count as a pending request until the end.
        let _pending = self.server.map(PendingRequest::new);
        while let Some(item) = self.next_bundle.requests.pop_first() {
            item.take_handler().fail();
        }
        // Reset these routes so their next request gets the plugin error.
        for &route_bundle_index in self.next_bundle.route_queue.keys() {
            self.route_bundles[route_bundle_index.get() as usize].server_state =
                route_bundle::State::Unqueued;
        }
        self.next_bundle.route_queue.clear_retaining_capacity();
        // TODO: allow recovery from this state
    }
}

#[derive(Default)]
pub(crate) struct TestingBatch {
    /// Keys are borrowed.
    pub(crate) entry_points: EntryPointList,
}

impl TestingBatch {
    pub(crate) fn empty() -> TestingBatch {
        TestingBatch {
            entry_points: EntryPointList::empty(),
        }
    }

    pub(crate) fn append(&mut self, entry_points: &EntryPointList) {
        debug_assert!(!entry_points.is_empty());
        for (k, v) in entry_points
            .set
            .keys()
            .iter()
            .zip(entry_points.set.values())
        {
            self.entry_points.append(k, *v);
        }
        for entry in &entry_points.keyed {
            self.entry_points
                .append_keyed(&entry.path, entry.loader, entry.flags);
        }
    }
}

impl DevServer {
    #[inline(never)]
    pub(crate) fn start_async_bundle(
        &mut self,
        entry_points: EntryPointList,
        had_reload_event: bool,
        timer: Instant,
    ) -> crate::Result<()> {
        bun_removable_features::removable_definition!(Bundler, Self::start_async_bundle);
        debug_assert!(self.current_bundle.is_none());
        debug_assert!(!entry_points.is_empty());
        self.log.clear_and_free();

        // Notify inspector about bundle start
        if let Some(agent) = self.inspector() {
            let mut trigger_files: Vec<BunString> =
                Vec::with_capacity(entry_points.set.len() + entry_points.keyed.len());
            for key in entry_points.set.keys() {
                trigger_files.push(BunString::clone_utf8(key));
            }
            for (i, entry) in entry_points.keyed.iter().enumerate() {
                // One file can be in the list under more than one key loader.
                let listed = entry_points.set.contains_key(&*entry.path)
                    || (entry_points.keyed[..i].iter()).any(|other| other.path == entry.path);
                if !listed {
                    trigger_files.push(BunString::clone_utf8(&entry.path));
                }
            }
            agent.notify_bundle_start(self.inspector_server_id, &mut trigger_files);
        }

        self.graphs.incremental_result.reset();

        let pending_request = self.server.map(PendingRequest::new);

        // Boxed so its address is stable: `bv2.graph.heap: &'static Arena`
        // borrows it (self-ref via `CurrentBundle`, see Note on
        // `CurrentBundle.bv2`).
        let heap: Box<bun_alloc::MimallocArena> = Box::new(bun_alloc::MimallocArena::new());
        // Borrows `heap`, so AST nodes built during bundle setup
        // live exactly as long as the bundle. The `AstAllocState` is taken
        // into `CurrentBundle` on success and recycled on error paths.
        let mut ast_memory_store = bun_ast::ASTMemoryAllocator::borrowing(&heap);
        let ast_scope = ast_memory_store.enter();

        let heap_ptr: *const bun_alloc::Arena = &raw const *heap;
        // SAFETY: `heap` is `Box`-allocated above and moved into
        // `CurrentBundle` (which also owns `bv2`); the boxed arena's address
        // is stable for the lifetime of `bv2.graph.heap`'s borrow.
        let heap_ref: &'static bun_alloc::Arena = unsafe { &*heap_ptr };
        let event_loop =
            heap_ref.alloc(bun_event_loop::AnyEventLoop::js(self.vm().event_loop_ptr()));
        // SAFETY: `self` holds the transpilers at a fixed address and outlives every use of `bv2`.
        // Until `bv2` is dropped, nothing else uses the client and SSR ones. `self` still uses the
        // server one on this thread (`finalize_bundle`).
        let (ssr_transpiler, server_transpiler, client_transpiler) = unsafe {
            (
                self.ssr_transpiler
                    .as_mut()
                    .map(|ssr| detach_lifetime_mut(ssr)),
                detach_lifetime_mut(&mut self.server_transpiler),
                detach_lifetime_mut(&mut self.client_transpiler),
            )
        };
        let framework = server_transpiler.options.framework.clone();
        let mut bv2: Box<BundleV2<'static>> = BundleV2::init(
            server_transpiler,
            Some(bundler::bundle_v2::BakeOptions {
                framework: framework.expect("set by DevServer::init"),
                client_transpiler,
                ssr_transpiler,
                plugins: self.plugins.as_ref().map(Plugins::as_non_null),
            }),
            heap_ref,
            event_loop,
            Some(bun_threading::work_pool::WorkPool::get()),
            heap_ref,
        );
        bv2.bun_watcher = Some(Arc::clone(&self.bun_watcher));

        {
            let _g = self.graph_safety_lock.guard();
            self.graphs.client.reset();
            self.graphs.server.reset();
        }

        // LAYERING: `bun_bundler::bake_types::EntryPointList` is the TYPE_ONLY
        // mirror of this file's `EntryPointList` (moved down so `bun_bundler`
        // can name it without depending on `bun_runtime`). Convert by value —
        // both `Flags` are `#[repr(transparent)] u8` with identical bit layout.
        let start_data = bv2.start_from_bake_dev_server(self.bundler_handle(), &{
            let mut bt = bundler::bake_types::EntryPointList::empty();
            for (k, v) in entry_points.set.iter() {
                bt.set
                    .put(k, bundler::bake_types::EntryPointFlags(v.bits()));
            }
            for entry in &entry_points.keyed {
                bt.keyed.push(bundler::bake_types::KeyedEntryPoint {
                    path: entry.path.clone(),
                    loader: entry.loader,
                    flags: bundler::bake_types::EntryPointFlags(entry.flags.bits()),
                });
            }
            bt
        })?;
        drop(entry_points);
        // End the AST scope and move its state into the bundle so the small
        // `AstVec`s built during setup stay alive until the bundle completes.
        drop(ast_scope);
        let ast_alloc_state = ast_memory_store.into_ast_state();
        self.current_bundle = Some(CurrentBundle {
            _bv2: bv2,
            _heap: heap,
            _ast_alloc_state: ast_alloc_state,
            timer,
            start_data,
            had_reload_event,
            requests: ::core::mem::take(&mut self.next_bundle.requests),
            script_requests: Vec::new(),
            resolution_failure_entries: Default::default(),
            pending_request,
            _in_flight: BundleInFlight::new(self.vm()),
        });

        self.next_bundle.route_queue.clear_retaining_capacity();
        Ok(())
    }

    /// Bundle the files a testing batch collected, or report an empty batch.
    pub(crate) fn release_testing_batch(&mut self, batch: TestingBatch) {
        debug_assert!(self.current_bundle.is_none());
        if batch.entry_points.is_empty() {
            self.publish(
                HmrTopic::TestingWatchSynchronization,
                &[MessageId::TestingWatchSynchronization.char(), 2],
                Opcode::Binary,
            );
            return;
        }

        self.start_async_bundle(batch.entry_points, true, Instant::now())
            .unwrap_or_oom();
    }

    pub(super) fn start_next_bundle_if_present(&mut self) {
        debug_assert!(self.magic == Magic::Valid);
        // Clear the current bundle
        debug_assert!(self.current_bundle.is_none());

        // If there were pending requests, begin another bundle.
        if self.next_bundle.has_reload_event || self.next_bundle.requests.first().is_some() {
            let mut entry_points = EntryPointList::empty();

            let is_reload = core::mem::take(&mut self.next_bundle.has_reload_event);
            let timer = if is_reload {
                self.process_reload_events(&mut entry_points)
            } else {
                Instant::now()
            };

            // Note: iterate by index — `route_bundle_ptr` /
            // `append_route_entry_points_if_not_stale` need `&mut self`,
            // conflicting with the `keys()` iterator borrow.
            for i in 0..self.next_bundle.route_queue.len() {
                let route_bundle_index = self.next_bundle.route_queue.keys()[i];
                let rb = self.route_bundle_ptr(route_bundle_index);
                rb.server_state = route_bundle::State::Bundling;
                self.append_route_entry_points_if_not_stale(&mut entry_points, route_bundle_index);
            }

            // The bundle that just finished may have already bundled every file in the queued framework
            // routes. Waiting requests are only answered when a bundle finishes, so bundle their pages again.
            if entry_points.is_empty() {
                for i in 0..self.next_bundle.route_queue.len() {
                    let route_bundle_index = self.next_bundle.route_queue.keys()[i];
                    if let route_bundle::Data::Framework(bundle) =
                        &self.route_bundles[route_bundle_index.get() as usize].data
                    {
                        let route = self.router.route_ptr(bundle.route_index);
                        let file = route.file_page.unwrap_or_else(|| {
                            self.router.type_ptr_const(route.r#type).server_file
                        });
                        let file_index = from_opaque_file_id::<{ bake::Side::Server }>(file);
                        self.graphs.server.mark_stale(file_index.get() as usize);
                    }
                    self.append_route_entry_points_if_not_stale(
                        &mut entry_points,
                        route_bundle_index,
                    );
                }
            }

            if !entry_points.is_empty() {
                self.start_async_bundle(entry_points, is_reload, timer)
                    .unwrap_or_oom();
            }

            self.next_bundle.route_queue.clear_retaining_capacity();
        }
    }
}
