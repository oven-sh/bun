//! Starting bundles: choosing entry points, the bundle queue, and plugin loading.

use super::*;
use bun_ptr::detach_lifetime_mut;

impl DevServer {
    pub(super) fn append_route_entry_points_if_not_stale(
        &mut self,
        entry_points: &mut EntryPointList,
        rbi: route_bundle::Index,
    ) -> crate::Result<()> {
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
                )?;
                self.append_opaque_entry_point::<{ bake::Side::Client }>(
                    client_file_names,
                    entry_points,
                    rt_client_file,
                )?;
                self.append_opaque_entry_point::<{ bake::Side::Server }>(
                    server_file_names,
                    entry_points,
                    route.file_page,
                )?;
                self.append_opaque_entry_point::<{ bake::Side::Server }>(
                    server_file_names,
                    entry_points,
                    route.file_layout,
                )?;
                while let Some(parent_index) = route.parent {
                    route = self.router.route_ptr(parent_index);
                    self.append_opaque_entry_point::<{ bake::Side::Server }>(
                        server_file_names,
                        entry_points,
                        route.file_layout,
                    )?;
                }
                // A router whose pages also run in the browser: the same files, in the client graph.
                for path in self.client_page_files(bundle.route_index).iter() {
                    let stale = match self.graphs.client.get_file_index(path) {
                        Some(index) => self.graphs.client.is_stale_for_route(index.get() as usize),
                        None => true,
                    };
                    if stale {
                        entry_points.append_js(path, bake::Graph::Client)?;
                    }
                }
            }
            route_bundle::Data::Html(html) => {
                entry_points.append_html(&html.html_bundle.bundle.path)?;
            }
        }

        if let Some(map) = &self.has_tailwind_plugin_hack {
            for abs_path in map.keys() {
                let Some(file) = self.graphs.client.bundled_files.get(abs_path) else {
                    continue;
                };
                if file.kind == FileKind::Css {
                    entry_points.append_css(abs_path).expect("oom");
                }
            }
        }
        Ok(())
    }
}

#[derive(Copy, Clone)]
pub(crate) struct CacheEntry {
    pub(crate) kind: FileKind,
    /// The module was made with what the import asks for: see `incremental_graph::Built::is`.
    pub(crate) exact: bool,
    /// See `Graphs::import_of_waiting_file`.
    pub(crate) waits: Option<bool>,
}

impl DevServer {
    /// `request` is what the import in `importer` asks for: see `incremental_graph::Edge::request`.
    pub(crate) fn is_file_cached(
        &mut self,
        path: &[u8],
        side: bake::Graph,
        importer: &[u8],
        request: Option<Loader>,
    ) -> Option<CacheEntry> {
        // Barrel files with deferred records must always be re-parsed. One that waits is asked
        // like any other file.
        let parsed_again = self.barrel_files_with_deferrals.contains_key(path);

        let _g = self.graph_safety_lock.guard();

        macro_rules! check {
            ($g:expr, |$file:ident| $bundled_for_side:expr) => {{
                let g = $g;
                let index = g.bundled_files.get_index(path)?;
                let index =
                    incremental_graph::FileIndex::init(u32::try_from(index).expect("int cast"));
                let $file = g.get_file_by_index(index);
                if g.stale_files.is_set(index.get() as usize) {
                    let counts =
                        self.graphs
                            .import_of_waiting_file(&self.router, index, importer)?;
                    return Some(CacheEntry {
                        kind: $file.file_kind(),
                        exact: false,
                        waits: Some(counts),
                    });
                }
                if parsed_again || !$bundled_for_side {
                    return None;
                }
                return Some(CacheEntry {
                    kind: $file.file_kind(),
                    exact: $file.built.is(request),
                    waits: None,
                });
            }};
        }
        match side {
            bake::Graph::Client => check!(&self.graphs.client, |file| true),
            // The server and SSR graphs share one record per file. Only a JS record tracks which graph bundled it.
            bake::Graph::Server | bake::Graph::Ssr => check!(&self.graphs.server, |file| {
                file.file_kind() != FileKind::Js
                    || if side == bake::Graph::Ssr {
                        file.is_ssr
                    } else {
                        file.is_rsc
                    }
            }),
        }
    }

    /// For an import in `importer` that `is_file_cached` answered with a module of another loader.
    /// True when the file is bundled again with what the import asks for: see
    /// `Graphs::import_changes_loader`. The file is then stale for the rest of the bundle.
    pub(crate) fn bundle_again_for_import(
        &mut self,
        path: &[u8],
        side: bake::Graph,
        importer: &[u8],
        request: Option<Loader>,
    ) -> bool {
        let _g = self.graph_safety_lock.guard();
        macro_rules! check {
            ($g:ident, $side:expr) => {{
                let Some(index) = self.graphs.$g.get_file_index(path) else {
                    return false;
                };
                if !self.graphs.import_changes_loader::<{ $side }>(
                    &self.router,
                    index,
                    importer,
                    request,
                ) {
                    return false;
                }
                self.graphs.$g.stale_files.set(index.get() as usize);
                if let Some(bundle) = &mut self.current_bundle {
                    bundle
                        .stale_for_imports
                        .push((importer.into(), $side, index.get()));
                }
                true
            }};
        }
        match side {
            bake::Graph::Client => check!(client, bake::Side::Client),
            bake::Graph::Server | bake::Graph::Ssr => check!(server, bake::Side::Server),
        }
    }

    /// The first pass over the imports of `importer` failed, so the bundler makes none of the
    /// modules that the pass asked for. A module that `bundle_again_for_import` made stale for
    /// it is cached again: the last good module of `importer` still runs with it, and another
    /// import asks `Graphs::import_changes_loader` before it changes.
    pub(crate) fn import_pass_failed(&mut self, importer: &[u8], side: bake::Graph) {
        let _g = self.graph_safety_lock.guard();
        let Some(bundle) = &mut self.current_bundle else {
            return;
        };
        let side = match side {
            bake::Graph::Client => bake::Side::Client,
            bake::Graph::Server | bake::Graph::Ssr => bake::Side::Server,
        };
        let graphs = &mut self.graphs;
        bundle.stale_for_imports.retain(|(asked_by, graph, file)| {
            if *graph != side || **asked_by != *importer {
                return true;
            }
            match side {
                bake::Side::Client => graphs.client.stale_files.unset(*file as usize),
                bake::Side::Server => graphs.server.stale_files.unset(*file as usize),
            }
            false
        });
    }

    /// For an entry point that waits, when the scan is idle: see
    /// `Graphs::loader_of_waiting_file`.
    pub(crate) fn loader_of_waiting_entry(
        &mut self,
        path: &[u8],
        side: bake::Graph,
        asks: bundler::bake_types::ImportAsks,
    ) -> Option<Loader> {
        use serialized_failure::{Owner, OwnerPacked};

        let _g = self.graph_safety_lock.guard();
        // The importers that failed in this bundle: in a first pass over their imports, or in
        // their parse.
        let unresolved = self
            .current_bundle
            .as_ref()
            .map(|bundle| &bundle.resolution_failure_entries)
            .filter(|entries| !entries.is_empty());
        let unparsed = &self.graphs.incremental_result.failures_added;
        let any_failed = unresolved.is_some() || !unparsed.is_empty();
        let failed = |side: bake::Side, importer: u32| {
            unresolved.is_some_and(|entries| {
                entries
                    .get(&OwnerPacked::new(side, importer))
                    .is_some_and(Log::has_errors)
            }) || unparsed
                .iter()
                .any(|failure| match (side, failure.get_owner()) {
                    (bake::Side::Client, Owner::Client(index)) => index.get() == importer,
                    (bake::Side::Server, Owner::Server(index)) => index.get() == importer,
                    _ => false,
                })
        };
        match side {
            bake::Graph::Client => {
                let index = self.graphs.client.get_file_index(path)?;
                let failed = |importer: incremental_graph::ClientFileIndex| {
                    failed(bake::Side::Client, importer.get())
                };
                self.graphs.loader_of_waiting_file(
                    &self.router,
                    index,
                    asks,
                    any_failed.then_some(&failed),
                )
            }
            bake::Graph::Server | bake::Graph::Ssr => {
                let index = self.graphs.server.get_file_index(path)?;
                let failed = |importer: incremental_graph::ServerFileIndex| {
                    failed(bake::Side::Server, importer.get())
                };
                self.graphs.loader_of_waiting_file(
                    &self.router,
                    index,
                    asks,
                    any_failed.then_some(&failed),
                )
            }
        }
    }

    /// The entry points as the bundler takes them, each with the loader that
    /// `Graphs::rebundle_loader` gives it, and with the graphs in which its parse waits for
    /// what the imports of the bundle ask for (`Graphs::waits_for_imports`).
    fn entry_points_for_bundler<'a>(
        &mut self,
        entry_points: &'a EntryPointList,
    ) -> Vec<bundler::bake_types::EntryPoint<'a>> {
        use bun_sort::SortByNumber as _;
        use bundler::bake_types::{EntryPoint, EntryPointFlags};
        use entry_point_list::Flags;

        let _g = self.graph_safety_lock.guard();
        let has_requests = self.graphs.has_requests();
        let mut list = Vec::with_capacity(entry_points.set.len());
        let (mut client_waits, mut server_waits) = (Vec::new(), Vec::new());
        for (path, &flags) in entry_points.set.iter() {
            let mut entry = EntryPoint {
                abs_path: path,
                flags: EntryPointFlags(flags.difference(Flags::HTML | Flags::CHANGED).bits()),
                waits: EntryPointFlags(0),
                client_loader: flags.contains(Flags::HTML).then_some(Loader::Html),
                server_loader: None,
            };
            if has_requests {
                let (graphs, router) = (&self.graphs, &self.router);
                if flags.contains(Flags::CLIENT)
                    && !flags.contains(Flags::HTML)
                    && let Some(index) = graphs.client.get_file_index(path)
                {
                    entry.client_loader = graphs.rebundle_loader(router, index);
                    if let Some(waiting) = graphs.waits_for_imports(
                        router,
                        index,
                        entry_points,
                        &self.client_transpiler.options.loaders,
                    ) {
                        entry.waits.0 |= Flags::CLIENT.bits();
                        client_waits.push(waiting);
                    }
                }
                if flags.intersects(Flags::SERVER | Flags::SSR)
                    && let Some(index) = graphs.server.get_file_index(path)
                {
                    entry.server_loader = graphs.rebundle_loader(router, index);
                    if let Some(waiting) = graphs.waits_for_imports(
                        router,
                        index,
                        entry_points,
                        &self.server_transpiler.options.loaders,
                    ) {
                        entry.waits.0 |= (flags & (Flags::SERVER | Flags::SSR)).bits();
                        server_waits.push(waiting);
                    }
                }
                if entry.waits.0 != 0 {
                    // The resolver reads the directory again before an import of the file
                    // resolves: the file can be back, or gone.
                    let dir = bun_paths::dirname(path).unwrap_or(path);
                    let _ = self.server_transpiler.resolver.bust_dir_cache(dir);
                }
            }
            list.push(entry);
        }
        client_waits.sort_by_number(|waiting| waiting.index);
        server_waits.sort_by_number(|waiting| waiting.index);
        self.graphs.client.waiting_for_imports = client_waits;
        self.graphs.server.waiting_for_imports = server_waits;
        list
    }

    fn append_opaque_entry_point<const SIDE: bake::Side>(
        &self,
        file_names: &[Box<[u8]>],
        entry_points: &mut EntryPointList,
        optional_id: impl Into<OpaqueFileIdOrOptional>,
    ) -> crate::Result<()> {
        let file = match optional_id.into() {
            OpaqueFileIdOrOptional::Optional(o) => match o {
                Some(f) => f,
                None => return Ok(()),
            },
            OpaqueFileIdOrOptional::Id(f) => f,
        };

        let file_index = from_opaque_file_id::<SIDE>(file);
        let stale = match SIDE {
            bake::Side::Server => self
                .graphs
                .server
                .is_stale_for_route(file_index.get() as usize),
            bake::Side::Client => self
                .graphs
                .client
                .is_stale_for_route(file_index.get() as usize),
        };
        if stale {
            entry_points.append_js(&file_names[file_index.get() as usize], SIDE.graph())?;
        }
        Ok(())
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
}

pub(crate) mod entry_point_list {
    bitflags::bitflags! {
        #[derive(Default, Copy, Clone)]
        #[repr(transparent)]
        pub struct Flags: u8 {
            const CLIENT = 1 << 0;
            const SERVER = 1 << 1;
            const SSR = 1 << 2;
            /// When this is set, also set CLIENT
            const CSS = 1 << 3;
            /// The html file of a route. When this is set, also set CLIENT
            const HTML = 1 << 4;
            /// The hot reload event names the file: its import records can differ from its
            /// edges. Set with a graph.
            const CHANGED = 1 << 5;
        }
    }
}

impl EntryPointList {
    pub(crate) fn empty() -> EntryPointList {
        EntryPointList::default()
    }

    pub(crate) fn append_js(&mut self, abs_path: &[u8], side: bake::Graph) -> crate::Result<()> {
        self.append(
            abs_path,
            match side {
                bake::Graph::Server => entry_point_list::Flags::SERVER,
                bake::Graph::Client => entry_point_list::Flags::CLIENT,
                bake::Graph::Ssr => entry_point_list::Flags::SSR,
            },
        )
    }

    pub(crate) fn append_css(&mut self, abs_path: &[u8]) -> crate::Result<()> {
        self.append(
            abs_path,
            entry_point_list::Flags::CLIENT | entry_point_list::Flags::CSS,
        )
    }

    /// The html file of a route: an import attribute or a bunfig `[loader]` entry may have made it html.
    pub(crate) fn append_html(&mut self, abs_path: &[u8]) -> crate::Result<()> {
        self.append(
            abs_path,
            entry_point_list::Flags::CLIENT | entry_point_list::Flags::HTML,
        )
    }

    /// Deduplictes requests to bundle the same file twice.
    pub(crate) fn append(
        &mut self,
        abs_path: &[u8],
        flags: entry_point_list::Flags,
    ) -> crate::Result<()> {
        let gop = self.set.get_or_put(abs_path)?;
        if gop.found_existing {
            *gop.value_ptr |= flags;
        } else {
            *gop.value_ptr = flags;
        }
        Ok(())
    }
}

impl DevServer {
    pub(crate) fn put_or_overwrite_asset(
        &mut self,
        path: &bun_bundler::bun_fs::Path<'_>,
        contents: crate::webcore::blob::Any,
        content_hash: u64,
    ) -> crate::Result<()> {
        let _g = self.graph_safety_lock.guard();
        let _ = self.replace_asset_path(
            path.text,
            contents,
            &MimeType::by_extension(path.name().ext_without_leading_dot()),
            content_hash,
        )?;
        Ok(())
    }

    pub(crate) fn on_plugins_resolved(
        &mut self,
        plugins: ::core::ptr::NonNull<crate::api::js_bundler::Plugin>,
    ) -> crate::Result<()> {
        self.plugins = Some(Plugins::Borrowed(plugins));
        self.plugin_state = PluginState::Loaded;
        self.start_next_bundle_if_present();
        Ok(())
    }

    pub(crate) fn on_plugins_rejected(&mut self) -> crate::Result<()> {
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
        Ok(())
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

    pub(crate) fn append(&mut self, entry_points: &EntryPointList) -> crate::Result<()> {
        debug_assert!(!entry_points.set.is_empty());
        for (k, v) in entry_points
            .set
            .keys()
            .iter()
            .zip(entry_points.set.values())
        {
            self.entry_points.append(k, *v)?;
        }
        Ok(())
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
        debug_assert!(!entry_points.set.is_empty());
        self.log.clear_and_free();

        // Notify inspector about bundle start
        if let Some(agent) = self.inspector() {
            let mut trigger_files: Vec<BunString> = Vec::with_capacity(entry_points.set.len());
            for key in entry_points.set.keys() {
                trigger_files.push(BunString::clone_utf8(key));
            }
            agent.notify_bundle_start(self.inspector_server_id, &mut trigger_files);
        }

        self.graphs.incremental_result.reset();
        // Before the bundle has the transpilers: this can read a directory again.
        let bundler_entry_points = self.entry_points_for_bundler(&entry_points);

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

        // The bundler stores
        // `Option<NonNull<AnyEventLoop>>`. Park the value in `heap`
        // — bumpalo chunks are heap-allocated, so the address is stable across
        // the move of `heap` into `bv2.graph.heap` and lives exactly as long
        // as `bv2`.
        let event_loop: bun_bundler::linker_context_mod::EventLoop =
            Some(::core::ptr::NonNull::from(heap.alloc(
                bun_event_loop::AnyEventLoop::js(self.vm().event_loop_ptr()),
            )));

        let heap_ptr: *const bun_alloc::Arena = &raw const *heap;
        // SAFETY: `heap` is `Box`-allocated above and moved into
        // `CurrentBundle` (which also owns `bv2`); the boxed arena's address
        // is stable for the lifetime of `bv2.graph.heap`'s borrow.
        let heap_ref: &'static bun_alloc::Arena = unsafe { &*heap_ptr };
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
            Some(::core::ptr::NonNull::from(
                bun_threading::work_pool::WorkPool::get(),
            )),
            heap_ref,
        );
        bv2.bun_watcher = Some(Arc::clone(&self.bun_watcher));
        bv2.asynchronous = true;
        bv2.dev_server = Some(self.bundler_handle());

        {
            let _g = self.graph_safety_lock.guard();
            self.graphs.client.reset();
            self.graphs.server.reset();
        }

        // LAYERING: `bun_bundler::bake_types::EntryPointFlags` is the TYPE_ONLY
        // mirror of `entry_point_list::Flags` without `HTML` and `CHANGED` (moved down so
        // `bun_bundler` can name it without depending on `bun_runtime`). Both are
        // `#[repr(transparent)] u8` with identical bit layout.
        let start_data = bv2.start_from_bake_dev_server(&bundler_entry_points)?;
        drop(bundler_entry_points);
        drop(entry_points);
        // End the AST scope and move its state into the bundle so the small
        // `AstVec`s built during setup stay alive until the bundle completes.
        drop(ast_scope);
        let ast_alloc_state = ast_memory_store.take_ast_state();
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
            stale_for_imports: Vec::new(),
            pending_request,
        });

        self.next_bundle.route_queue.clear_retaining_capacity();
        Ok(())
    }

    /// Bundle the files a testing batch collected, or report an empty batch.
    pub(crate) fn release_testing_batch(&mut self, batch: TestingBatch) {
        debug_assert!(self.current_bundle.is_none());
        if batch.entry_points.set.count() == 0 {
            self.publish(
                HmrTopic::TestingWatchSynchronization,
                &[MessageId::TestingWatchSynchronization.char(), 2],
                Opcode::Binary,
            );
            return;
        }

        self.start_async_bundle(batch.entry_points, true, Instant::now())
            // bun.handleOom(err) — Rust aborts on OOM by default
            .expect("OOM");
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
                self.append_route_entry_points_if_not_stale(&mut entry_points, route_bundle_index)
                    .expect("oom");
            }

            // The bundle that just finished may have already bundled every file in the queued framework
            // routes. Waiting requests are only answered when a bundle finishes, so bundle their pages again.
            if entry_points.set.is_empty() {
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
                        self.graphs
                            .server
                            .stale_files
                            .set(file_index.get() as usize);
                    }
                    self.append_route_entry_points_if_not_stale(
                        &mut entry_points,
                        route_bundle_index,
                    )
                    .expect("oom");
                }
            }

            if !entry_points.set.is_empty() {
                self.start_async_bundle(entry_points, is_reload, timer)
                    .expect("oom");
            }

            self.next_bundle.route_queue.clear_retaining_capacity();
        }
    }
}
