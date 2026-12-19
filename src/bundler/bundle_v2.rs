// ══════════════════════════════════════════════════════════════════════════
// `BundleV2` struct definition. `bun_resolver` is a direct dep, so
// `Transpiler` (which embeds `Resolver`) is referenceable here. Most method
// bodies live in the `bv2_impl` module below.
// ══════════════════════════════════════════════════════════════════════════

use core::ptr::NonNull;
use core::sync::atomic::AtomicU32;

use bun_collections::ArrayHashMap;
use bun_core::ThreadLock;
use bun_threading::WaitGroup;

// `bake_types` / `dispatch` are canonically defined in `bv2_impl` below
// (the full versions); re-exported here so the crate-root `lib.rs` modules and
// the outer `BundleV2` struct see exactly the same types as the impl bodies.
pub use bv2_impl::api;
pub use bv2_impl::bake_types;
pub use bv2_impl::dispatch;
pub(crate) use bv2_impl::write_metafile_output;
pub use bv2_impl::{
    CompileResult, ContentHasher, ImportTracker, PartRange, StableRef, WrapKind,
    generic_path_with_pretty_initialized, loader_from_hashbang, target_from_hashbang,
};
pub use bv2_impl::{DevServerInput, DevServerOutput, ImportTrackerIterator, ImportTrackerStatus};
// Flatten the impl-body module into this file's namespace so external callers
// (`bun_runtime::cli::*`, `linker_context::*`) reference items as
// `bundle_v2::Foo` rather than naming the implementation submodule.
use self::bake_types as bake;
pub use bv2_impl::{BuildResult, DependenciesScannerResult};

use crate::DeferredBatchTask::DeferredBatchTask;
use crate::Graph::Graph;
use crate::IndexInt;
use crate::PathToSourceIndexMap::{ModuleMap, PathToSourceIndexMap};
use crate::barrel_imports::RequestedExports;
use crate::cache::ExternalFreeFunction;
use crate::options::{self, Target};
use crate::transpiler::Transpiler;

// ── re-exports so callers can reference these via `bundle_v2::…` ──
pub use crate::ParseTask;

/// `jsc::api::JSBundler::Plugin` — re-exported from the canonical def below.
pub use api::JSBundler::Plugin as JSBundlerPlugin;

/// `jsc::api::JSBundler::FileMap` — re-exported from the canonical def below.
pub use api::JSBundler::FileMap;

/// The import records of one file that are at the onResolve plugins.
#[derive(Clone, Copy, Default)]
pub(crate) struct RecordsAtPlugins {
    /// The answers that are still to come.
    pub(crate) pending: u32,
    /// An answer gave a record its module.
    pub(crate) patched: bool,
}

pub struct BundleV2<'a> {
    pub transpiler: &'a mut Transpiler<'a>,
    pub(crate) target_transpilers: TargetTranspilers<'a>,
    /// Before what tasks borrow: dropping it joins the threads of a pool it owns.
    pub graph: Graph<'a>,
    /// When Bun Bake is used, the resolved framework is passed here.
    pub(crate) framework: Option<std::sync::Arc<bake::Framework>>,
    /// The loop that runs this bundle pass. Other threads only post to it.
    pub(crate) r#loop: &'a bun_event_loop::AnyEventLoop,
    pub(crate) has_any_css_locals: AtomicU32,
    /// The order files of `--bytecode-order` / `compile.bytecodeOrder`, read and merged when the bundle started.
    pub(crate) bytecode_order: Option<crate::bytecode_order::BytecodeOrder>,
    /// For the linker's source map tasks. Here because the linker may move while they run.
    pub(crate) line_offset_wait_group: WaitGroup,
    pub(crate) quoted_contents_wait_group: WaitGroup,
    pub bun_watcher: Option<std::sync::Arc<bun_watcher::Watcher>>,
    pub plugins: Option<NonNull<JSBundlerPlugin>>,
    pub completion: Option<dispatch::CompletionHandle<'a>>,
    /// When this bundle's owning loop is a JS event loop (bake / dev server):
    /// how parse worker threads deliver work back to it.
    pub js_poster: Option<bun_event_loop::JsPoster>,
    /// Whose script the plugins' `onResolve` / `onLoad` callbacks continue: the context that called
    /// `Bun.build`. Once it has stopped a request is answered as cancelled instead of reaching them.
    pub plugin_context: bun_event_loop::ContextId,
    /// CYCLEBREAK GENUINE: erased `bake::DevServer` (see `dispatch::DevServerHandle`).
    /// Set by `start_from_bake_dev_server`. Such a bundle finishes asynchronously.
    pub(crate) dev_server: Option<dispatch::DevServerHandle>,
    /// In-memory files that can be used as entrypoints or imported.
    /// This is a pointer to the FileMap in the completion config.
    pub file_map: Option<&'a FileMap>,
    pub(crate) source_code_length: usize,

    /// The queue of `resolve_records_of_parsed_file`, kept for its capacity.
    pub(crate) late_resolve_queue: ResolveQueue<'a>,

    /// The files that have import records at the onResolve plugins, by source index.
    pub(crate) records_at_plugins: ArrayHashMap<IndexInt, RecordsAtPlugins>,
    /// The `resolveDir` that an onLoad callback returned for a module.
    resolve_dirs_from_plugins: ArrayHashMap<IndexInt, &'a [u8]>,

    /// The entry point patterns at the onResolve plugins: the first place held in `graph.entry_points`, and the matches.
    globs_at_plugins: Vec<(u32, Vec<Box<[u8]>>)>,

    pub(crate) imports_of_copies: Vec<crate::scanned_imports::ImportOfCopy>,

    /// By source index.
    data_of_on_load: bun_hash::FxHashMap<u32, bun_resolver::PluginData>,
    pub plugin_data: crate::plugin_data::PluginDataSlots,

    /// Allocations not tracked by a threadlocal heap.
    pub(crate) free_list: Vec<Box<[u8]>>,

    /// See the comment in `Chunk.OutputPiece`.
    pub(crate) unique_key: u64,
    pub(crate) dynamic_import_entry_points: ArrayHashMap<IndexInt, ()>,

    pub(crate) finalizers: Vec<ExternalFreeFunction>,

    pub(crate) drain_defer_task: DeferredBatchTask,

    pub(crate) thread_lock: ThreadLock,

    /// If false we can skip TLA validation and propagation.
    pub(crate) has_any_top_level_await_modules: bool,

    /// Barrel optimization: tracks which exports have been requested from each
    /// module encountered during barrel BFS. Keys are source indices. Values
    /// track requested export names for deduplication and cycle detection.
    /// Persists across calls to `scheduleBarrelDeferredImports` so cross-file
    /// deduplication is free.
    ///
    /// Indexed by `source_index` (dense `0..module_count`); a `Vec<Option<_>>`
    /// instead of a hash map because the key space is
    /// dense and this is probed once per import in `on_parse_task_complete`
    /// (the main-thread parse-phase throughput limiter).
    pub(crate) requested_exports: Vec<Option<RequestedExports>>,
}

/// For the files whose target is not the one of `BundleV2::transpiler`.
#[derive(Default)]
pub(crate) struct TargetTranspilers<'a> {
    /// For the browser's files of a server-side build.
    client: Option<ClientTranspiler<'a>>,
    /// See `bake.Framework.ServerComponents.separate_ssr_graph`.
    ssr: Option<&'a mut Transpiler<'a>>,
}

enum ClientTranspiler<'a> {
    Borrowed(&'a mut Transpiler<'a>),
    Owned(Box<Transpiler<'a>>),
}

impl<'a> TargetTranspilers<'a> {
    fn client(&self) -> Option<&Transpiler<'a>> {
        self.client.as_ref().map(|client| match client {
            ClientTranspiler::Borrowed(client) => &**client,
            ClientTranspiler::Owned(client) => &**client,
        })
    }

    fn ensure_client(
        &mut self,
        main: &Transpiler<'a>,
        arena: &'a bun_alloc::Arena,
    ) -> &mut Transpiler<'a> {
        let client = self.client.get_or_insert_with(|| {
            ClientTranspiler::Owned(BundleV2::create_client_transpiler(main, arena))
        });
        match client {
            ClientTranspiler::Borrowed(client) => client,
            ClientTranspiler::Owned(client) => client,
        }
    }

    /// `for_target`, for a target that has files.
    pub(crate) fn existing<'t>(
        &'t self,
        main: &'t Transpiler<'a>,
        target: Target,
    ) -> &'t Transpiler<'a> {
        match target {
            Target::Browser if main.options.target.is_server_side() => self.client(),
            Target::ServerComponentsSsr => self.ssr.as_deref(),
            _ => None,
        }
        .unwrap_or(main)
    }

    /// `BundleV2::transpiler_for_target`, borrowing only these fields.
    fn for_target<'t>(
        &'t mut self,
        main: &'t mut Transpiler<'a>,
        arena: &'a bun_alloc::Arena,
        target: options::Target,
    ) -> &'t mut Transpiler<'a> {
        match target {
            Target::Browser if main.options.target.is_server_side() => {
                self.ensure_client(main, arena)
            }
            Target::ServerComponentsSsr => self.ssr.as_deref_mut().unwrap_or(main),
            _ => main,
        }
    }
}

bun_core::declare_scope!(Bundle, visible);
bun_core::declare_scope!(scan_counter, visible);

/// Dedups by module key during a single `on_parse_task_complete` pass.
pub(crate) type ResolveQueue<'a> = ModuleMap<Box<ParseTask<'a>>>;

/// `with { type: "json" }` on package.json or tsconfig.json, which are jsonc by default, is not a second module.
/// Neither is `with { type: "js" }` on a .js file, which is jsx by default, nor another language of a script.
fn is_path_loader(loader: bun_ast::Loader, path_loader: bun_ast::Loader) -> bool {
    use bun_ast::Loader;
    loader == path_loader
        || (matches!(loader, Loader::Json | Loader::Jsonc)
            && matches!(path_loader, Loader::Json | Loader::Jsonc))
        || (loader.is_javascript_like() && path_loader.is_javascript_like())
}

/// Whether an import with this `type` attribute and one without it are the same module.
pub(crate) fn is_redundant_type(value: &[u8], path_loader: Option<bun_ast::Loader>) -> bool {
    let own = path_loader.unwrap_or(bun_ast::Loader::File);
    bun_ast::Loader::from_type_attribute(value)
        .is_some_and(|it| is_path_loader(own.overridden_by(Some(it)), own))
}

/// The key loader of a record's module (see `ModuleMap`).
fn import_record_key_loader(
    import_record: &mut bun_ast::ImportRecord,
    path_loader: bun_ast::Loader,
    target: Target,
    untyped_in_dev_server: bool,
) -> Option<bun_ast::Loader> {
    use bun_ast::Loader;
    let loader = import_record.loader.unwrap_or(path_loader);
    // In the dev server only a `type` that the source has gives a module a key.
    let bare_path_only = untyped_in_dev_server
        // The linker finds a server-side HTML import's manifest and browser entry point by bare path.
        || (loader == Loader::Html && target.is_server_side());
    if bare_path_only || is_path_loader(loader, path_loader) {
        return None;
    }
    import_record
        .flags
        .insert(bun_ast::ImportRecordFlags::KEYED_BY_LOADER);
    Some(loader)
}

pub struct BakeOptions<'a> {
    pub framework: std::sync::Arc<bake::Framework>,
    pub client_transpiler: &'a mut Transpiler<'a>,
    /// `Some` with a separate SSR graph.
    pub ssr_transpiler: Option<&'a mut Transpiler<'a>>,
    pub plugins: Option<NonNull<JSBundlerPlugin>>,
}

impl<'a> BundleV2<'a> {
    #[inline]
    pub(crate) fn transpiler(&self) -> &Transpiler<'a> {
        &*self.transpiler
    }

    #[inline]
    pub fn any_loop(&self) -> &bun_event_loop::AnyEventLoop {
        self.r#loop
    }

    #[inline]
    pub(crate) fn dev_server_handle(&self) -> Option<&dispatch::DevServerHandle> {
        self.dev_server.as_ref()
    }

    #[inline]
    pub(crate) fn client_transpiler_ref(&self) -> Option<&Transpiler<'a>> {
        self.target_transpilers.client()
    }

    /// Safe projection of the `plugins` backref (opaque C++ `BunPlugin`).
    /// Set once in `init` from `BakeOptions` / completion config; live for the
    /// bundle pass.
    #[inline]
    pub fn plugins(&self) -> Option<&JSBundlerPlugin> {
        // SAFETY: BACKREF — opaque C++ object owned by the completion task /
        // bake DevServer, outlives the bundle pass.
        self.plugins.map(|p| unsafe { p.as_ref() })
    }

    #[inline]
    pub(crate) fn path_to_source_index_map(
        &mut self,
        target: options::Target,
    ) -> &mut PathToSourceIndexMap {
        self.graph.path_to_source_index_map(target)
    }

    /// `bun build --app`: one copy of a stylesheet for every graph. Only an import that the onResolve plugins declined gets this.
    pub(crate) fn share_stylesheet_source_index_across_graphs(
        &mut self,
        target: options::Target,
        loader: options::Loader,
        path: &bun_paths::fs::Path,
        key_loader: Option<options::Loader>,
        source_index: IndexInt,
    ) {
        // Only a plain `.css` file prints the same in every graph; the dev server's IncrementalGraph tracks a stylesheet per importing graph, and a plugin namespace can turn the same path text into anything.
        if self.framework.is_none()
            || self.dev_server.is_some()
            || !loader.is_css()
            || !path.is_file()
        {
            return;
        }
        let main_target = self.transpiler.options.target;
        let separate_ssr = self
            .framework
            .as_ref()
            .and_then(|f| f.server_components.as_ref())
            .is_some_and(|sc| sc.separate_ssr_graph);
        let (ta, tb) = match target {
            Target::Browser => (main_target, Target::ServerComponentsSsr),
            Target::ServerComponentsSsr => (main_target, Target::Browser),
            _ => (Target::Browser, Target::ServerComponentsSsr),
        };
        for other in [Some(ta), separate_ssr.then_some(tb)].into_iter().flatten() {
            self.graph
                .path_to_source_index_map(other)
                .entry_ref_keyed(path, key_loader)
                .or_insert(source_index);
        }
    }

    pub(crate) fn transpiler_for_target(&mut self, target: options::Target) -> &mut Transpiler<'a> {
        self.target_transpilers
            .for_target(self.transpiler, self.graph.heap, target)
    }
}
// ══════════════════════════════════════════════════════════════════════════
// `BundleV2` method bodies + supporting types.
// ══════════════════════════════════════════════════════════════════════════

pub mod bv2_impl {
    use super::ResolveQueue;
    use crate::IndexInt;
    use crate::mal_prelude::*;
    use bun_collections::string_hash_map::EntryRef;
    // This is Bun's JavaScript/TypeScript bundler
    //
    // A lot of the implementation is based on the Go implementation of esbuild. Thank you Evan Wallace.
    //
    // # Memory management
    //
    // Manually freeing memory is error-prone and tedious, but garbage collection
    // is slow and reference counting incurs a performance penalty.
    //
    // Bun's bundler relies on mimalloc's threadlocal heaps as arena allocators.
    //
    // When a new thread is spawned for a bundling job, it is given a threadlocal
    // heap and all allocations are done on that heap. When the job is done, the
    // threadlocal heap is destroyed and all memory is freed.
    //
    // There are a few careful gotchas to keep in mind:
    //
    // - A threadlocal heap cannot allocate memory on a different thread than the one that
    //   created it. You will get a segfault if you try to do that.
    //
    // - Since the heaps are destroyed at the end of bundling, any globally shared
    //   references to data must NOT be allocated on a threadlocal heap.
    //
    //   For example, package.json and tsconfig.json read from the filesystem must be
    //   use the global arena (bun.default_allocator) because bun's directory
    //   entry cache and module resolution cache are globally shared across all
    //   threads.
    //
    //   Additionally, `LinkerContext`'s arena is also threadlocal.
    //
    // - Globally allocated data must be in a cache & reused, or we will create an infinite
    //   memory leak over time. To do that, we have a DirnameStore, FilenameStore, and the other
    //   data structures related to `BSSMap`. This still leaks memory, but not very
    //   much since it only allocates the first time around.
    //
    // In development, it is strongly recommended to use either a debug build of
    // mimalloc or Valgrind to help catch memory issues
    // To use a debug build of mimalloc:
    //
    //     make mimalloc-debug
    //

    use core::cell::OnceCell;
    use core::ptr::NonNull;
    use std::io::Write as _;

    use crate::Graph::InputFileColumns;
    use crate::Index;
    use crate::JSAst;
    use crate::bun_fs as Fs;
    use crate::options_impl::TargetExt;
    use crate::transpiler::Transpiler;

    use crate::import_record;
    use bun_alloc::{AllocError, Arena as ThreadLocalArena};

    use self::bake_types as bake;
    use crate::Error;
    use bun_ast::server_component_boundary;
    use bun_ast::{Binding, E, Expr, G, S};
    use bun_ast::{ExportsKind, ImportKind, ImportRecord};
    use bun_collections::{ArrayHashMap, DynamicBitSet, VecExt};
    use bun_core::strings;
    use bun_core::{FeatureFlags, Output};
    use bun_resolver::DataURL;
    use bun_resolver::fs::PathResolverExt as _;
    use bun_resolver::{self as _resolver, is_package_path};
    use bun_threading::ThreadPool as ThreadPoolLib;

    /// CYCLEBREAK(b0) TYPE_ONLY: pure value types from bake that bundler needs without
    /// depending on the full DevServer. Move-in pass keeps these as the canonical defs;
    /// bun_bake (post tier-6 collapse: bun_runtime::bake) re-exports from here.
    pub mod bake_types {
        #[repr(u8)]
        #[derive(Copy, Clone, Eq, PartialEq, Hash, Debug, core::marker::ConstParamTy)]
        pub enum Side {
            Client = 0,
            Server = 1,
        }
        #[repr(u8)]
        #[derive(Copy, Clone, Eq, PartialEq, Debug)]
        pub enum Graph {
            Client = 0,
            Server = 1,
            Ssr = 2,
        }
        /// Used for the per-file `// path (target)` comment
        /// in postProcessJSChunk and friends.
        impl From<Graph> for &'static str {
            fn from(g: Graph) -> Self {
                match g {
                    Graph::Client => "client",
                    Graph::Server => "server",
                    Graph::Ssr => "ssr",
                }
            }
        }
        impl Side {
            pub fn graph(self) -> Graph {
                match self {
                    Side::Client => Graph::Client,
                    Side::Server => Graph::Server,
                }
            }
        }
        /// The type of `CacheEntry.kind`.
        #[repr(u8)]
        #[derive(Copy, Clone, Eq, PartialEq, Debug)]
        pub enum CacheKind {
            Unknown = 0,
            Js = 1,
            Asset = 2,
            Css = 3,
        }
        #[derive(Copy, Clone)]
        pub struct CacheEntry {
            pub kind: CacheKind,
        }
        /// INTERNAL_PREFIX ++ "/asset" = "/_bun/asset".
        pub(crate) const ASSET_PREFIX: &str = "/_bun/asset";

        /// TYPE_ONLY moved
        /// down to bundler (T5); bake (in runtime, T6) constructs values of this type.
        #[derive(Clone)]
        pub enum BuiltInModule {
            Import(std::borrow::Cow<'static, [u8]>),
            /// `Cow::Borrowed` is one of Bun's embedded sources.
            Code(std::borrow::Cow<'static, [u8]>),
        }

        /// `EntryPointList` flags.
        #[repr(transparent)]
        #[derive(Copy, Clone, Default, Eq, PartialEq)]
        pub struct EntryPointFlags(pub u8);
        impl EntryPointFlags {
            pub(crate) const CLIENT: u8 = 1 << 0;
            pub(crate) const SERVER: u8 = 1 << 1;
            pub(crate) const SSR: u8 = 1 << 2;
            /// When set, `.CLIENT` is also set.
            pub(crate) const CSS: u8 = 1 << 3;
            /// The html file of a route. When set, `.CLIENT` is also set.
            pub(crate) const HTML: u8 = 1 << 4;
            #[inline]
            pub(crate) fn client(self) -> bool {
                self.0 & Self::CLIENT != 0
            }
            #[inline]
            pub(crate) fn server(self) -> bool {
                self.0 & Self::SERVER != 0
            }
            #[inline]
            pub(crate) fn ssr(self) -> bool {
                self.0 & Self::SSR != 0
            }
            #[inline]
            pub(crate) fn css(self) -> bool {
                self.0 & Self::CSS != 0
            }
            #[inline]
            pub(crate) fn html(self) -> bool {
                self.0 & Self::HTML != 0
            }
        }

        /// TYPE_ONLY moved down; bundler
        /// reads `.set` (count/keys/values) in `enqueue_entry_points_dev_server`.
        #[derive(Default)]
        pub struct EntryPointList {
            pub set: bun_collections::StringArrayHashMap<EntryPointFlags>,
            /// The modules with a key loader (see `ModuleMap`). `set` has the others.
            pub keyed: Vec<KeyedEntryPoint>,
        }
        pub struct KeyedEntryPoint {
            pub path: Box<[u8]>,
            pub loader: bun_ast::Loader,
            pub flags: EntryPointFlags,
        }
        impl EntryPointList {
            pub fn empty() -> Self {
                Self::default()
            }

            pub fn is_empty(&self) -> bool {
                self.set.is_empty() && self.keyed.is_empty()
            }
        }

        /// TYPE_ONLY subset of the `Framework` fields
        /// the bundler/parser actually consult; `file_system_router_types`
        /// stays in T6 because only `bake::router` reads it.
        #[non_exhaustive]
        pub struct Framework {
            pub(crate) built_in_modules: bun_collections::StringArrayHashMap<BuiltInModule>,
            /// Mirrors `Framework.server_components`.
            pub(crate) server_components: Option<ServerComponents>,
            /// Mirrors `Framework.react_fast_refresh` — read by the parser
            /// (`js_parser/ast/Parser.rs:1997` resolves `framework.react_fast_refresh
            /// .import_source`) when `features.react_fast_refresh` is on.
            pub(crate) react_fast_refresh: Option<ReactFastRefresh>,
            /// The routers with `clientPages`. In the browser build, the files under them lose
            /// their router's `serverExports`, and the imports that only those use.
            pub(crate) client_page_dirs: Vec<ClientPageDir>,
        }
        pub struct ClientPageDir {
            /// Absolute.
            pub dir: Box<[u8]>,
            pub server_exports: Vec<Box<[u8]>>,
        }
        impl Framework {
            /// Construct the bundler-side TYPE_ONLY view. Called from
            /// `bun_runtime::bake::Framework::as_bundler_view`; the
            /// runtime owns the canonical `bake.Framework` and projects the
            /// fields the bundler reads.
            pub fn new(
                built_in_modules: bun_collections::StringArrayHashMap<BuiltInModule>,
                server_components: Option<ServerComponents>,
                react_fast_refresh: Option<ReactFastRefresh>,
                client_page_dirs: Vec<ClientPageDir>,
            ) -> Self {
                Self {
                    built_in_modules,
                    server_components,
                    react_fast_refresh,
                    client_page_dirs,
                }
            }

            /// The `serverExports` of the `clientPages` router whose folder holds `path`: the
            /// deepest, when the folders of routers are nested.
            pub fn client_page_server_exports(&self, path: &[u8]) -> Option<&[Box<[u8]>]> {
                self.client_page_dirs
                    .iter()
                    .filter(|cp| {
                        path.len() > cp.dir.len()
                            && path.starts_with(&cp.dir)
                            && bun_paths::is_sep(path[cp.dir.len()])
                    })
                    .max_by_key(|cp| cp.dir.len())
                    .map(|cp| &*cp.server_exports)
            }
        }
        /// `Framework.ServerComponents` — full string
        /// surface so the parser-side projection (ParseTask.rs `run_with_source_code`)
        /// can forward user-configured `serverRegisterServerReference` /
        /// `clientRegisterServerReference` instead of hardcoding defaults.
        #[derive(Default, Clone)]
        pub struct ServerComponents {
            pub separate_ssr_graph: bool,
            pub server_runtime_import: Box<[u8]>,
            pub server_register_client_reference: Box<[u8]>,
            pub server_register_server_reference: Box<[u8]>,
            pub client_register_server_reference: Box<[u8]>,
        }
        #[derive(Clone)]
        pub struct ReactFastRefresh {
            pub import_source: Box<[u8]>,
        }

        /// TYPE_ONLY moved down so the
        /// linker can splice the runtime preamble without depending on bun_bake.
        #[derive(Clone, Copy)]
        pub struct HmrRuntime {
            pub(crate) code: &'static [u8],
        }
        impl HmrRuntime {
            pub(crate) const fn init(code: &'static [u8]) -> Self {
                Self { code }
            }
        }
        /// Alias used at the crate root (`crate::HmrRuntimeSide`); identical to `Side`.
        pub(crate) type HmrRuntimeSide = Side;

        /// `bake.client.js`, the dev-server client runtime. It is shipped to the
        /// browser rather than run by Bun, so release builds embed it compressed;
        /// this is the one place it is inflated (`bake` reads it through here too).
        pub fn bake_client_js() -> &'static [u8] {
            let with_nul = bake_client_js_with_nul();
            &with_nul[..with_nul.len() - 1]
        }

        /// [`bake_client_js`] followed by a NUL byte.
        pub fn bake_client_js_with_nul() -> &'static [u8] {
            bun_zstd::embed_compressed!(codegen_nul "bake.client.js")
        }

        /// MOVE_DOWN bake→bundler:
        /// the codegen'd `bake.client.js` / `bake.server.js` are loaded via
        /// `bun_core::runtime_embed_file!` (same per-site `OnceLock<String>` cache
        /// `js_parser/runtime.rs` uses for `runtime.out.js`), so the storage lives
        /// HERE — no upward link to `bun_runtime`. `bun_runtime::bake` keeps its
        /// own `&'static ZStr` flavour for JSC/C++ handoff; this bundler-side copy
        /// only needs `&[u8]` for the chunk preamble + sourcemap line skip, so the
        /// NUL-termination dance is unnecessary. Per-side `OnceLock<HmrRuntime>`
        /// memoizes the `\n` count (`runtime_embed_file!` already caches the file
        /// load, this caches the `init` scan so repeat calls are a `Copy`).
        pub(crate) fn get_hmr_runtime(side: Side) -> HmrRuntime {
            static CLIENT: std::sync::OnceLock<HmrRuntime> = std::sync::OnceLock::new();
            static SERVER: std::sync::OnceLock<HmrRuntime> = std::sync::OnceLock::new();
            match side {
                Side::Client => *CLIENT.get_or_init(|| HmrRuntime::init(bake_client_js())),
                // Server runtime is loaded once; non-eager.
                Side::Server => *SERVER.get_or_init(|| {
                    HmrRuntime::init(
                        bun_core::runtime_embed_file!(Codegen, "bake.server.js").as_bytes(),
                    )
                }),
            }
        }

        /// `bun_ast::Source` is not `const`-constructible (owns a `fs::Path`), so these
        /// are lazy statics.
        pub(crate) static SERVER_VIRTUAL_SOURCE: std::sync::LazyLock<bun_ast::Source> =
            std::sync::LazyLock::new(|| {
                // Inlined because `bun_paths::fs::Path<'static>` is the local TYPE_ONLY stub and
                // does not expose a built-in-path constructor.
                bun_ast::Source {
                    path: bun_paths::fs::Path {
                        pretty: b"bun:bake/server",
                        text: b"_bun/bake/server",
                        namespace: b"bun",
                        is_disabled: false,
                        ignored_suffix_len: 0,
                        is_symlink: true,
                    },
                    index: bun_ast::Index(crate::Index::BAKE_SERVER_DATA.get()),
                    ..Default::default()
                }
            });
        pub(crate) static CLIENT_VIRTUAL_SOURCE: std::sync::LazyLock<bun_ast::Source> =
            std::sync::LazyLock::new(|| bun_ast::Source {
                path: bun_paths::fs::Path {
                    pretty: b"bun:bake/client",
                    text: b"_bun/bake/client",
                    namespace: b"bun",
                    is_disabled: false,
                    ignored_suffix_len: 0,
                    is_symlink: true,
                },
                index: bun_ast::Index(crate::Index::BAKE_CLIENT_DATA.get()),
                ..Default::default()
            });

        /// `EntryPointMap`.
        /// Lives in the bundler (lower tier) so both `bun_runtime::bake::production`
        /// and `BundleV2::generate_from_bake_production_cli` share ONE nominal type
        /// (PORTING.md §Layering).
        pub mod production {
            use bun_collections::array_hash_map::{ArrayHashContext as _, AutoContext};

            use super::Side;

            /// `OpaqueFileId` is the insertion index into `EntryPointMap.files`.
            /// This is the same newtype as `router::OpaqueFileId`; the
            /// bake crate re-exports that one and converts via `.get()` only at
            /// the FFI boundary.
            #[repr(transparent)]
            #[derive(Copy, Clone, Eq, PartialEq, Hash)]
            pub struct OpaqueFileId(pub(crate) u32);
            impl OpaqueFileId {
                #[inline]
                pub(crate) const fn init(i: u32) -> Self {
                    Self(i)
                }
                #[inline]
                pub const fn get(self) -> u32 {
                    self.0
                }
            }

            /// The key of `EntryPointMap.files`. A lookup borrows its path.
            #[derive(Hash, PartialEq, Eq)]
            pub struct InputFile<P = Box<[u8]>> {
                pub abs_path: P,
                pub(crate) side: Side,
            }

            /// Value side is `OutputFile.Index` — left as a placeholder until the
            /// bundle is indexed; the bundler never reads it.
            pub use crate::output_file::Index as OutputFileIndex;

            pub type EntryPointHashMap = bun_collections::ArrayHashMap<InputFile, OutputFileIndex>;

            #[derive(Default)]
            pub struct EntryPointMap {
                pub root: Box<[u8]>,
                /// `OpaqueFileId` is the insertion index into this map.
                pub files: EntryPointHashMap,
            }
            impl EntryPointMap {
                pub fn get_or_put_entry_point(
                    &mut self,
                    abs_path: &[u8],
                    side: Side,
                ) -> OpaqueFileId {
                    let hash = AutoContext.hash(&InputFile { abs_path, side });
                    let eql = |key: &InputFile, _| key.side == side && *key.abs_path == *abs_path;
                    if let Some(index) = self.files.get_index_adapted_raw(hash, eql) {
                        return OpaqueFileId::init(index as u32);
                    }
                    let key = InputFile {
                        abs_path: abs_path.into(),
                        side,
                    };
                    let index = self.files.count();
                    // Value is the post-bundle output index; left as a placeholder until
                    // the bundle is indexed.
                    self.files.put_no_clobber(key, OutputFileIndex::init(0));
                    OpaqueFileId::init(index as u32)
                }
            }
        }
    }
    use self::api as jsc_api;
    use self::api::JSBundler::{LoadAnswered, ResolveAnswered};

    /// CYCLEBREAK(b0) TYPE_ONLY: data-only halves of `jsc::api::JSBundler` and
    /// `jsc::api::BuildArtifact` that the bundler reads/constructs without touching
    /// JSC. The JS-thread halves (dispatch onto the JS event loop, `toJS`, plugin
    /// FFI bodies) stay in tier-6 (`bun_runtime::api`) and re-export these.
    pub mod api {
        /// `JSBundler` — TYPE_ONLY subset.
        /// Exposed as a module (not a struct) so callers can write
        /// `api::JSBundler::Load` / `api::JSBundler::Resolve::MiniImportRecord`.
        #[allow(non_snake_case)]
        pub mod JSBundler {
            use super::super::BundleV2;
            use crate::options::{Loader, Target};
            use crate::options_impl::TargetExt as _;
            use crate::parse_task::ParseTask;
            use bun_ast::ImportKind;
            use bun_core::String as BunString;
            use bun_resolver::fs::PathResolverExt as _;
            use core::mem::transmute;

            // `Plugin = opaque {}` — backed by C++ `BunPlugin`. The bundler calls
            // `has_load_matches` / `has_resolve_matches` / `match_on_load` / `match_on_resolve` directly
            // (no JSC types needed — only `BunString` / boxed requests). The
            // JSC-aware methods (`add_plugin`, `global_object`, …) are
            // added by `bun_runtime` via the `PluginJscExt` extension trait so
            // this crate stays free of `JSValue` / `JSGlobalObject`.
            bun_opaque::opaque_handle! { pub struct Plugin; }
            unsafe extern "C" {
                // The three `safe fn`s below take only references, boxes and by-value
                // scalars: every pointer the C++ side reads is guaranteed valid by
                // the type system, so there is no caller-side precondition left to
                // discharge.
                #[link_name = "JSBundlerPlugin__anyLoadMatches"]
                safe fn JSBundlerPlugin__anyLoadMatches(
                    this: &Plugin,
                    namespace: &mut BunString,
                    path: &mut BunString,
                ) -> bool;
                #[link_name = "JSBundlerPlugin__anyResolveMatches"]
                safe fn JSBundlerPlugin__anyResolveMatches(
                    this: &Plugin,
                    importer_namespace: bun_core::ffi::FfiSlice<'_>,
                    path: &mut BunString,
                ) -> bool;
                #[allow(improper_ctypes)] // C++ only hands `request` back, with its one answer.
                #[link_name = "JSBundlerPlugin__matchOnLoad"]
                safe fn JSBundlerPlugin__matchOnLoad(
                    this: &Plugin,
                    namespace_string: &mut BunString,
                    path: &mut BunString,
                    request: Box<Load<'_>>,
                    default_loader: u8,
                    graph: u8,
                );
                #[allow(improper_ctypes)] // As above.
                #[link_name = "JSBundlerPlugin__matchOnResolve"]
                safe fn JSBundlerPlugin__matchOnResolve(
                    this: &Plugin,
                    namespace_string: &mut BunString,
                    path: &mut BunString,
                    importer: &mut BunString,
                    resolve_dir: &mut BunString,
                    request: Box<Resolve<'_>>,
                    kind: u8,
                    graph: u8,
                );
                #[link_name = "JSBundlerPlugin__drainDeferred"]
                safe fn JSBundlerPlugin__drainDeferred(this: &Plugin, rejected: bool);
                #[link_name = "JSBundlerPlugin__hasOnBeforeParsePlugins"]
                safe fn JSBundlerPlugin__hasOnBeforeParsePlugins(this: &Plugin) -> i32;
                #[link_name = "JSBundlerPlugin__freezeFilters"]
                safe fn JSBundlerPlugin__freezeFilters(this: &Plugin);
                // `ctx`/`args`/`result` are opaque cookies the C++ side round-trips
                // to Rust-registered native-plugin callbacks without dereferencing
                // in `JSBundlerPlugin.cpp` itself (same posture as `matchOnLoad`
                // above); `&Plugin`/`&BunString` discharge the only direct C++-side
                // dereferences, and `should_continue_running` validity is upheld by
                // the `&Cell<i32>` borrow in the safe wrapper — no caller-side
                // precondition remains, so `safe fn`.
                #[link_name = "JSBundlerPlugin__callOnBeforeParsePlugins"]
                safe fn JSBundlerPlugin__callOnBeforeParsePlugins(
                    this: &Plugin,
                    ctx: *mut core::ffi::c_void,
                    namespace: &BunString,
                    path: &BunString,
                    args: *mut core::ffi::c_void,
                    result: *mut core::ffi::c_void,
                    should_continue_running: *mut i32,
                ) -> i32;
            }
            impl Plugin {
                /// `Plugin.drainDeferred` — resolve every onLoad
                /// `.defer()` promise. The
                /// only bundler caller (`DeferredBatch::run_on_js_thread`)
                /// ignores failures, so the void FFI call is the observable
                /// behaviour at this tier.
                pub(crate) fn drain_deferred(&self, rejected: bool) {
                    JSBundlerPlugin__drainDeferred(self, rejected)
                }

                #[inline]
                pub(crate) fn has_on_before_parse_plugins(&self) -> bool {
                    JSBundlerPlugin__hasOnBeforeParsePlugins(self) != 0
                }

                /// Call on the JS thread before a bundle pass. After this, `addFilter` and `onBeforeParse` throw.
                pub fn freeze_filters(&self) {
                    JSBundlerPlugin__freezeFilters(self)
                }

                #[inline]
                pub(crate) fn call_on_before_parse_plugins(
                    &self,
                    ctx: *mut core::ffi::c_void,
                    namespace: &BunString,
                    path: &BunString,
                    args: *mut crate::parse_task::parse_worker::OnBeforeParseArguments,
                    result: *mut crate::parse_task::parse_worker::OnBeforeParseResult,
                    should_continue_running: &core::cell::Cell<i32>,
                ) -> i32 {
                    // `Cell<i32>` is repr(transparent) over `UnsafeCell<i32>`;
                    // `.as_ptr()` yields the `*mut i32` C++ expects, kept valid
                    // for the duration of the call by the `&Cell` borrow.
                    JSBundlerPlugin__callOnBeforeParsePlugins(
                        self,
                        ctx,
                        namespace,
                        path,
                        args.cast(),
                        result.cast(),
                        should_continue_running.as_ptr(),
                    )
                }

                /// Whether an onLoad filter matches the module.
                pub(crate) fn has_load_matches(&self, path: &crate::bun_fs::Path) -> bool {
                    let mut namespace_string = if path.is_file() {
                        BunString::EMPTY
                    } else {
                        BunString::clone_utf8(path.namespace)
                    };
                    let mut path_string = BunString::clone_utf8(path.text);
                    JSBundlerPlugin__anyLoadMatches(self, &mut namespace_string, &mut path_string)
                }

                /// Whether an onResolve filter matches the specifier. A filter with a namespace is for the
                /// importers in that namespace. `importer_namespace`: see `MiniImportRecord`.
                pub(crate) fn has_resolve_matches(
                    &self,
                    importer_namespace: &[u8],
                    specifier: &[u8],
                ) -> bool {
                    let importer_namespace: &[u8] =
                        if bun_paths::fs::is_file_namespace(importer_namespace) {
                            b""
                        } else {
                            importer_namespace
                        };
                    let mut path_string = BunString::clone_utf8(specifier);
                    JSBundlerPlugin__anyResolveMatches(
                        self,
                        importer_namespace.into(),
                        &mut path_string,
                    )
                }

                fn match_on_load(&self, load: Box<Load<'_>>) {
                    let _tracer = bun_core::perf::trace("JSBundler.matchOnLoad");
                    let path = load.owner.path();
                    let mut namespace_string = match path.namespace {
                        b"" => BunString::static_("file"),
                        namespace => BunString::clone_utf8(namespace),
                    };
                    let mut path_string = BunString::clone_utf8(path.text);
                    let default_loader = load.path_loader.unwrap_or(Loader::Js);
                    let graph = load.owner.target().bake_graph();
                    JSBundlerPlugin__matchOnLoad(
                        self,
                        &mut namespace_string,
                        &mut path_string,
                        load,
                        default_loader as u8,
                        graph as u8,
                    );
                }

                fn match_on_resolve(&self, resolve: Box<Resolve<'_>>) {
                    let _tracer = bun_core::perf::trace("JSBundler.matchOnResolve");
                    let record = &resolve.import_record;
                    let mut namespace_string =
                        if bun_paths::fs::is_file_namespace(record.importer_namespace) {
                            BunString::static_("file")
                        } else {
                            BunString::clone_utf8(record.importer_namespace)
                        };
                    let mut path_string = BunString::clone_utf8(record.specifier);
                    let mut importer_string = BunString::clone_utf8(record.source_file);
                    let mut resolve_dir_string = BunString::clone_utf8(record.resolve_dir);
                    let kind = record.kind;
                    let graph = record.original_target.bake_graph();
                    JSBundlerPlugin__matchOnResolve(
                        self,
                        &mut namespace_string,
                        &mut path_string,
                        &mut importer_string,
                        &mut resolve_dir_string,
                        resolve,
                        kind as u8,
                        graph as u8,
                    );
                }
            }

            /// Mirrors `JSBundler.FileMap` — virtual in-memory files for the build.
            /// The bundler only ever reads `.slice()`, so the moved-down map
            /// stores raw bytes.
            /// `bun_runtime`'s `from_js` parses JS values via `BlobOrStringOrBuffer`
            /// in async (owning-copy) mode and inserts the extracted bytes here.
            #[derive(Default)]
            pub struct FileMap {
                pub map: bun_collections::StringHashMap<Box<[u8]>>,
            }
            impl FileMap {
                /// A key has forward slashes, but in names that the disk has. On Windows its drive letter is uppercase.
                pub fn key(path: &[u8]) -> std::borrow::Cow<'_, [u8]> {
                    use bun_paths::portable::from_portable_rooted;
                    let mut key = match bun_paths::to_portable(path) {
                        std::borrow::Cow::Borrowed(path) => {
                            bun_sys::converted_spelling(path, from_portable_rooted)
                        }
                        converted => converted,
                    };
                    if cfg!(windows) && matches!(*key, [b'a'..=b'z', b':', b'/', ..]) {
                        key.to_mut()[0].make_ascii_uppercase();
                    }
                    key
                }
                fn get_key_value(&self, specifier: &[u8]) -> Option<(&[u8], &[u8])> {
                    if self.map.is_empty() {
                        return None;
                    }
                    let (key, value) = self.map.get_key_value(&*Self::key(specifier))?;
                    Some((key.as_ref(), value.as_ref()))
                }
                pub(crate) fn get(&self, specifier: &[u8]) -> Option<&[u8]> {
                    self.get_key_value(specifier).map(|(_, value)| value)
                }
                #[inline]
                pub fn contains(&self, specifier: &[u8]) -> bool {
                    self.get_key_value(specifier).is_some()
                }
                /// Returns a `resolver::Result` for a file in the map, or `None` if
                /// not found. Handles direct key matches and relative specifiers
                /// joined against `resolve_dir`, or `dirname(source_file)` without one
                /// (with Windows drive-letter / separator normalization).
                ///
                /// The result borrows a copy of the matched key in `arena`, not the map's key storage.
                pub(crate) fn resolve<'b>(
                    &self,
                    arena: &'b bun_alloc::Arena,
                    source_file: &[u8],
                    resolve_dir: Option<&[u8]>,
                    specifier: &[u8],
                    kind: ImportKind,
                ) -> Option<bun_resolver::Result<'b>> {
                    if self.map.is_empty() {
                        return None;
                    }

                    let dupe = |key: &[u8]| -> &'b [u8] { arena.alloc_slice_copy(key) };

                    // Direct key match. Return the map-owned key, not the parameter.
                    if let Some((key, _)) = self.get_key_value(specifier) {
                        return Some(Self::result_for_key(dupe(key)));
                    }

                    if specifier.is_empty() || bun_paths::portable::is_absolute(specifier) {
                        return None;
                    }
                    let (from, to_dir): (&[u8], &[u8]) = match resolve_dir {
                        Some(dir) => (dir, b""),
                        None => (source_file, b".."),
                    };
                    // A key keeps the root it was written with: `/a` on Windows, `C:/a` on POSIX.
                    let base = match bun_paths::portable::is_absolute(from) {
                        true => b"",
                        false => bun_resolver::fs::FileSystem::get().top_level_dir(),
                    };
                    let specifier = bun_resolver::path_of_specifier(specifier, kind);
                    let parts = [base, from, to_dir, &specifier];
                    let mut joined = bun_paths::Path::resolve(&parts);
                    joined.copy_trailing_sep_from(&specifier);
                    let (key, _) = self.get_key_value(&joined)?;
                    Some(Self::result_for_key(dupe(key)))
                }

                #[inline]
                fn result_for_key(key: &[u8]) -> bun_resolver::Result<'_> {
                    bun_resolver::Result {
                        path_pair: bun_resolver::PathPair {
                            primary: crate::bun_fs::Path::init_with_namespace(key, b"file"),
                            ..Default::default()
                        },
                        module_type: crate::options::ModuleType::Unknown,
                        ..Default::default()
                    }
                }
            }

            /// The namespace of an importer as onResolve plugins are told it: `args.namespace`, and what a filter
            /// with a namespace is compared with. It is the importer's own namespace when an onLoad plugin gave the
            /// importer's contents. Every other importer is told as a file: a file, and a module that bun reads
            /// itself (the runtime, a node fallback, a data: URL), whatever the name of its namespace.
            pub(crate) fn importer_namespace_for_plugins(
                namespace: &[u8],
                is_loaded_by_plugin: bool,
            ) -> &[u8] {
                if is_loaded_by_plugin {
                    namespace
                } else {
                    b"file"
                }
            }

            /// An entry point has no importer. onResolve plugins are told this namespace for it.
            pub(crate) const ENTRY_POINT_IMPORTER_NAMESPACE: &[u8] = b"file";

            /// The keys and values of import attributes, for the plugins' thread.
            pub type With = Vec<(Vec<u8>, Vec<u8>)>;

            pub(crate) fn with_of(attributes: bun_ast::ImportAttributes) -> With {
                (attributes.entries.iter())
                    .map(|entry| (entry.key.to_vec(), entry.value.to_vec()))
                    .collect()
            }

            /// Snapshot of an import record handed to onResolve plugins.
            pub struct MiniImportRecord<'a> {
                pub(crate) kind: ImportKind,
                pub source_file: &'a [u8],
                /// The `resolveDir` that an onLoad callback returned for the importer, or empty.
                pub(crate) resolve_dir: &'a [u8],
                /// From `importer_namespace_for_plugins`, or `ENTRY_POINT_IMPORTER_NAMESPACE`.
                pub(crate) importer_namespace: &'a [u8],
                pub(crate) plugin_data: Option<bun_resolver::PluginData>,
                pub(crate) specifier: &'a [u8],
                pub with: With,
                pub(crate) importer_source_index: u32,
                /// For an entry point: the place held for it in `graph.entry_points`, or `u32::MAX`.
                pub(crate) import_record_index: u32,
                pub(crate) range: bun_ast::Range,
                pub original_target: Target,
                /// Set for the html file of a dev server route, see `BundleV2::requested_file_loader`.
                pub(crate) loader: Option<Loader>,
                /// The key loader of a dev server entry point. An import's key loader is in its import record.
                pub(crate) key_loader: Option<Loader>,
            }

            /// Mirrors `JSBundler.Resolve.Value.success` payload.
            #[derive(Clone, Default)]
            pub struct ResolveSuccess {
                pub path: Box<[u8]>,
                pub namespace: Box<[u8]>,
                pub suffix: Box<[u8]>,
                pub external: bool,
                pub is_side_effect_free: bool,
            }
            /// Mirrors `JSBundler.Resolve.Value` (`union(enum)`).
            #[derive(Default)]
            pub enum ResolveValue {
                Err(bun_ast::Msg),
                Success(ResolveSuccess),
                NoMatch,
                #[default]
                Pending,
            }

            fn cancelled_msg(file: &[u8]) -> bun_ast::Msg {
                bun_ast::Msg {
                    data: bun_ast::Data {
                        text: std::borrow::Cow::Borrowed(
                            b"Bun.build was cancelled: the VM that owns its plugins shut down",
                        ),
                        location: Some(bun_ast::Location {
                            file: Box::from(file),
                            line: -1,
                            column: -1,
                            ..Default::default()
                        }),
                    },
                    ..Default::default()
                }
            }

            #[derive(Copy, Clone)]
            pub(crate) enum ResolveOwner {
                Bundle,
                Waiter(core::ptr::NonNull<crate::aot::plugins::PluginWaiter>),
                /// One request of a batch, and its place there.
                Batch(core::ptr::NonNull<crate::aot::plugins::ResolveBatch>, usize),
            }

            /// Both `js_task` and `task`
            /// are the real lower-tier `bun_event_loop` types, so `dispatch()` /
            /// `run_on_js_thread()` are implemented inherently (no T6 hook).
            pub struct Resolve<'a> {
                pub bv2: *mut BundleV2<'static>,
                pub import_record: MiniImportRecord<'a>,
                pub value: ResolveValue,
                /// The `errors` and `warnings` that the callbacks returned.
                pub messages: Vec<bun_ast::Msg>,
                pub returned_data: Option<bun_resolver::PluginData>,
                pub(crate) owner: ResolveOwner,
                /// `jsc.AnyEventLoop.Task` — intrusive node for the Mini-loop queue.
                pub(crate) task: bun_event_loop::AnyTaskWithExtraContext::AnyTaskWithExtraContext,
            }
            impl bun_event_loop::BoxedTask for Resolve<'static> {
                const TAG: bun_event_loop::TaskTag =
                    bun_event_loop::task_tag::BundleV2PluginResolve;
                /// The hop to the plugins' VM was released unrun by that VM's teardown (its thread): the
                /// plugins will never see the request, so it is answered here — as cancelled — and handed
                /// back to the bundle thread, which is waiting for it.
                fn release_unrun(self: Box<Self>) {
                    self.answer_cancelled();
                }
                /// The plugins' callbacks continue the script that started the build.
                fn context(&self) -> bun_event_loop::ContextId {
                    // SAFETY: `bv2` is the live bundle waiting for this request, and the
                    // field is set before any request is dispatched.
                    unsafe { (*self.bv2).plugin_context }
                }
            }
            /// The plugins answered a [`Resolve`]: the hop back to the loop that runs the bundle, when
            /// that is a JS loop. Same pointer as the request, its own tag.
            #[repr(transparent)]
            pub struct ResolveAnswered(Resolve<'static>);
            impl bun_event_loop::BoxedTask for ResolveAnswered {
                const TAG: bun_event_loop::TaskTag =
                    bun_event_loop::task_tag::BundleV2PluginResolveAnswered;
                /// The VM that runs the bundle is going: the answer goes to nobody.
                fn release_unrun(self: Box<Self>) {}
                /// A step of the bundle.
                fn context(&self) -> bun_event_loop::ContextId {
                    bun_event_loop::ContextId::NONE
                }
            }
            impl ResolveAnswered {
                pub fn run(self) {
                    // SAFETY: `bv2` is a live backref set in `Resolve::init`.
                    let bv2 = unsafe { &mut *self.0.bv2 };
                    BundleV2::on_resolve(self.0, bv2);
                }
            }
            impl<'a> Resolve<'a> {
                pub(crate) fn init(bv2: &mut BundleV2<'_>, record: MiniImportRecord<'a>) -> Self {
                    Self {
                    bv2: std::ptr::from_mut::<BundleV2<'_>>(bv2).cast::<BundleV2<'static>>(),
                    import_record: record,
                    value: ResolveValue::Pending,
                    messages: Vec::new(),
                    returned_data: None,
                    owner: ResolveOwner::Bundle,
                    task: bun_event_loop::AnyTaskWithExtraContext::AnyTaskWithExtraContext::default(),
                }
                }
                /// Hands the request over to the plugins' (JS) thread, which answers it exactly once — the
                /// `onResolve` chain's answer, or "cancelled" once that VM is shutting down — unless the pass
                /// is already cancelled: then it is never handed over and the bundle thread answers it itself,
                /// through its own queue like every other answer (not here, mid-caller).
                pub(crate) fn dispatch(self: Box<Self>, bv2: &mut BundleV2<'a>) {
                    if bv2.graph.cancelled {
                        return self.answer_cancelled();
                    }
                    // SAFETY: the pass cannot finish before this is answered, so `'a` outlasts it.
                    let request = unsafe { transmute::<Box<Self>, Box<Resolve<'static>>>(self) };
                    bv2.js_loop_for_plugins().post_boxed(request);
                }
                /// The plugins can no longer answer this request (their VM is shutting down, or the pass
                /// was cancelled before it was handed over): answer it as cancelled, from whichever thread
                /// holds it, through the bundle thread's queue like every other answer.
                pub fn answer_cancelled(mut self: Box<Self>) {
                    self.value = ResolveValue::Err(cancelled_msg(self.import_record.source_file));
                    // SAFETY: `bv2` outlives every request of its pass (it cannot finish before this answer).
                    unsafe { &*self.bv2 }.on_resolve_async(self);
                }
                pub fn run_on_js_thread(self: Box<Self>) {
                    // SAFETY: `bv2` is a valid backref set by `init`.
                    let plugins = unsafe { &*self.bv2 }.plugins();
                    plugins.expect("plugins").match_on_resolve(self);
                }
            }

            /// Mirrors `JSBundler.Load.Value.success` payload.
            #[derive(Clone, Default)]
            pub struct LoadSuccess {
                pub source_code: Box<[u8]>,
                pub loader: Loader,
                /// Absolute. Empty if the callback did not return one.
                pub resolve_dir: Box<[u8]>,
            }
            /// Mirrors `JSBundler.Load.Value` (`union(enum)`).
            #[derive(Default)]
            pub enum LoadValue {
                Err(bun_ast::Msg),
                Success(LoadSuccess),
                #[default]
                Pending,
                NoMatch,
            }

            /// Who gets the answer, and what names the file.
            pub enum LoadOwner<'a> {
                Bundle(Box<ParseTask<'a>>),
                Waiter {
                    waiter: core::ptr::NonNull<crate::aot::plugins::PluginWaiter>,
                    path: Box<[u8]>,
                    namespace: Box<[u8]>,
                    with: With,
                },
            }
            impl LoadOwner<'_> {
                pub fn target(&self) -> Target {
                    match self {
                        LoadOwner::Bundle(task) => task.known_target,
                        LoadOwner::Waiter { .. } => Target::Bun,
                    }
                }

                /// `None`: not loaded for an import.
                pub fn with(&self) -> Option<With> {
                    match self {
                        LoadOwner::Bundle(task) => task.import_attributes.map(with_of),
                        LoadOwner::Waiter { with, .. } => Some(with.clone()),
                    }
                }

                pub fn path(&self) -> crate::bun_fs::Path<'_> {
                    match self {
                        LoadOwner::Bundle(task) => task.path,
                        LoadOwner::Waiter {
                            path, namespace, ..
                        } => crate::bun_fs::Path::init_with_namespace(path, namespace),
                    }
                }
            }

            /// Task driving an onLoad plugin invocation for one source file.
            pub struct Load<'a> {
                pub bv2: *mut BundleV2<'static>,
                path_loader: Option<Loader>,
                /// The key loader of the module that is loaded (see `ModuleMap`).
                key_loader: Option<Loader>,
                pub value: LoadValue,
                /// As `Resolve::messages`.
                pub messages: Vec<bun_ast::Msg>,
                pub returned_data: Option<bun_resolver::PluginData>,
                pub owner: LoadOwner<'a>,
                pub reads_attributes: bool,
                /// Defer may only be called once.
                pub called_defer: bool,
                /// The `Graph::defer_epoch` that a `.defer()` falls in: it cannot end while this load is pending.
                pub(crate) defer_epoch: u32,
                /// Intrusive node for the Mini-loop queue: carries this load's answer back to the bundle
                /// thread (`on_load_async`).
                pub task: bun_event_loop::AnyTaskWithExtraContext::AnyTaskWithExtraContext,
                /// A second node for `.defer()`'s notification: it can still be queued when the plugin
                /// answers, and one node cannot sit in the queue twice.
                pub defer_task: bun_event_loop::AnyTaskWithExtraContext::AnyTaskWithExtraContext,
            }
            impl<'a> Load<'a> {
                pub(crate) fn init(
                    bv2: &mut BundleV2<'_>,
                    owner: LoadOwner<'a>,
                    key_loader: Option<Loader>,
                ) -> Self {
                    let path_loader = owner.path().loader(&bv2.transpiler.options.loaders);
                    Self {
                    bv2: std::ptr::from_mut::<BundleV2<'_>>(bv2).cast::<BundleV2<'static>>(),
                    path_loader,
                    key_loader,
                    value: LoadValue::Pending,
                    messages: Vec::new(),
                    returned_data: None,
                    owner,
                    reads_attributes: false,
                    called_defer: false,
                    defer_epoch: bv2.graph.defer_epoch,
                    task: bun_event_loop::AnyTaskWithExtraContext::AnyTaskWithExtraContext::default(),
                    defer_task: bun_event_loop::AnyTaskWithExtraContext::AnyTaskWithExtraContext::default(),
                }
                }
                pub fn is_redundant_type(&self, value: &[u8]) -> bool {
                    crate::bundle_v2::is_redundant_type(value, self.path_loader)
                }
                pub fn key_loader(&self) -> Option<Loader> {
                    self.key_loader
                }
                /// Hops to the JS thread to call the `onLoad` plugin chain —
                /// unless the pass is already cancelled: see `Resolve::dispatch`.
                pub(crate) fn dispatch(self: Box<Self>, bv2: &mut BundleV2<'a>) {
                    if bv2.graph.cancelled {
                        return self.answer_cancelled();
                    }
                    // SAFETY: as `Resolve::dispatch`.
                    let request = unsafe { transmute::<Box<Self>, Box<Load<'static>>>(self) };
                    bv2.js_loop_for_plugins().post_boxed(request);
                }
                /// As `Resolve::answer_cancelled`.
                pub fn answer_cancelled(mut self: Box<Self>) {
                    self.value = LoadValue::Err(cancelled_msg(self.owner.path().text));
                    // SAFETY: as `Resolve::answer_cancelled`.
                    unsafe { &*self.bv2 }.on_load_async(self);
                }
                pub fn run_on_js_thread(self: Box<Self>) {
                    // SAFETY: `bv2` is a valid backref set by `init`.
                    let plugins = unsafe { &*self.bv2 }.plugins();
                    plugins.expect("plugins").match_on_load(self);
                }
            }
            impl bun_event_loop::BoxedTask for Load<'static> {
                const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::BundleV2PluginLoad;
                /// As `Resolve::release_unrun`.
                fn release_unrun(self: Box<Self>) {
                    self.answer_cancelled();
                }
                /// As `Resolve::context`.
                fn context(&self) -> bun_event_loop::ContextId {
                    // SAFETY: as `Resolve::context`.
                    unsafe { (*self.bv2).plugin_context }
                }
            }
            /// The plugins answered a [`Load`]: as [`ResolveAnswered`].
            #[repr(transparent)]
            pub struct LoadAnswered(Load<'static>);
            impl bun_event_loop::BoxedTask for LoadAnswered {
                const TAG: bun_event_loop::TaskTag =
                    bun_event_loop::task_tag::BundleV2PluginLoadAnswered;
                /// As `ResolveAnswered::release_unrun`.
                fn release_unrun(self: Box<Self>) {}
                /// A step of the bundle.
                fn context(&self) -> bun_event_loop::ContextId {
                    bun_event_loop::ContextId::NONE
                }
            }
            impl LoadAnswered {
                pub fn run(self) {
                    // SAFETY: `bv2` is a live backref set in `Load::init`.
                    let bv2 = unsafe { &mut *self.0.bv2 };
                    BundleV2::on_load(self.0, bv2);
                }
            }
            /// A plugin `.defer()`red a [`Load`]: the notice to the loop that runs the bundle, when
            /// that is a JS loop.
            pub struct LoadDeferred(*mut BundleV2<'static>);
            impl bun_event_loop::Taskable for LoadDeferred {
                const TAG: bun_event_loop::TaskTag =
                    bun_event_loop::task_tag::BundleV2PluginLoadDeferred;
                type Payload = Self;
                fn release_unrun(_: Self) {}
                /// A step of the bundle.
                fn context(_: &Self) -> bun_event_loop::ContextId {
                    bun_event_loop::ContextId::NONE
                }
            }
            impl LoadDeferred {
                /// SAFETY: it is queued once, for the bundle's thread, ahead of the answer to `load`.
                pub unsafe fn new(load: &Load<'_>) -> Self {
                    Self(load.bv2)
                }
                #[inline(never)]
                pub fn run(self) {
                    bun_removable_features::removable_definition!(Bundler, Self::run);
                    // SAFETY: the pass cannot finish before the answer, which is still to come.
                    unsafe { &mut *self.0 }.on_notify_defer();
                }
            }
        }
    }

    use crate::AstBuilder::AstBuilder;
    use crate::DeferredBatchTask::DeferredBatchTask;
    use crate::Graph::Graph;
    use crate::LinkerContext;
    use crate::LinkerGraph;
    use crate::PathToSourceIndexMap::PathToSourceIndexMap;
    use crate::ServerComponentParseTask::ServerComponentParseTask;
    use crate::barrel_imports;

    use crate::chunk::{self, Chunk, ChunkOutput};
    use crate::linker_context::generate_chunks_in_parallel::{
        generate_compile_results, post_process_css_chunks,
    };
    use crate::options::{self, Loader, Target};
    use crate::parse_task::{self, ParseTask};
    use crate::thread_pool::ThreadPool;

    bun_core::declare_scope!(Bundle, visible);
    bun_core::declare_scope!(scan_counter, visible);
    bun_core::declare_scope!(ReachableFiles, visible);
    bun_core::declare_scope!(watcher, visible);

    pub use bun_js_printer::MangledProps;

    // ══════════════════════════════════════════════════════════════════════════
    // CYCLEBREAK §Dispatch — vtables/hooks for T6 GENUINE deps (jsc/bake/runtime).
    // Low tier (bundler) names no high-tier types. High tier (runtime) provides
    // static instances and registers hooks at init. See PORTING.md §Dispatch.
    // ══════════════════════════════════════════════════════════════════════════
    pub mod dispatch {
        use core::sync::atomic::{AtomicBool, Ordering};

        pub use crate::DevServerHandle;

        bun_opaque::opaque_handle! {
            /// Opaque `JSC::EncoderStringTable` — one instance shared by every chunk's `encodeCodeBlock` in a `--compile --bytecode` build.
            pub struct EncoderStringTable;
            /// Opaque `JSC::BytecodeLinkEncoder` — every chunk of a `--compile --bytecode` link encoded into one payload (`bytecode_order`).
            pub struct BytecodeLinkEncoder;
        }

        bun_core::declare_linked! {
            /// Defined in `bun_jsc::cached_bytecode`. Generic
            /// "generate JSC bytecode off the main JS thread" helper — marks the
            /// calling thread as bytecode-only, initializes JSC, generates, and
            /// returns an owned copy of the bytes. Definer-prefixed (`__bun_jsc_*`).
            fn __bun_jsc_generate_cached_bytecode(
                format: crate::options_impl::Format,
                source: &[u8],
                source_provider_url: &bun_core::String,
                depth: u32,
                optimize: bool,
                external_strings: Option<core::ptr::NonNull<EncoderStringTable>>,
            ) -> Option<Box<[u8]>>;

            /// Defined in `bun_jsc::cached_bytecode`: this executable's builtins section
            /// (`bun_exe_format::builtins`).
            fn __bun_jsc_host_builtins() -> &'static [u8];
            /// Bytecode for this executable's internal module `id`, as InternalModuleRegistry consumes it.
            fn __bun_jsc_generate_internal_module_bytecode(
                id: u32,
                depth: u32,
                external_strings: Option<core::ptr::NonNull<EncoderStringTable>>,
            ) -> Option<Box<[u8]>>;
            /// Same, for another executable's internal module given its source, registry name, url and source stamp.
            fn __bun_jsc_generate_internal_module_bytecode_from_source(
                source: &[u8],
                name: &[u8],
                url: &[u8],
                source_stamp: u32,
                depth: u32,
                external_strings: Option<core::ptr::NonNull<EncoderStringTable>>,
            ) -> Option<Box<[u8]>>;

            fn __bun_jsc_encoder_string_table_new() -> core::ptr::NonNull<EncoderStringTable>;
            fn __bun_jsc_encoder_string_table_take(
                table: core::ptr::NonNull<EncoderStringTable>,
                hot_strings: &[u64],
            ) -> Box<[u8]>;
            fn __bun_jsc_bytecode_link_encoder_new(
                external_strings: core::ptr::NonNull<EncoderStringTable>,
                hot_functions: &[u64],
                known_functions: &[u64],
                evaluated_modules: &[u64],
                not_evaluated_modules: &[u64],
            ) -> core::ptr::NonNull<BytecodeLinkEncoder>;
            fn __bun_jsc_bytecode_link_encoder_destroy(
                encoder: core::ptr::NonNull<BytecodeLinkEncoder>,
            );
            fn __bun_jsc_bytecode_link_encoder_add_module(
                encoder: core::ptr::NonNull<BytecodeLinkEncoder>,
                format: crate::options_impl::Format,
                source: &[u8],
                source_provider_url: &bun_core::String,
                depth: u32,
                optimize: bool,
                names: &crate::bytecode_order::CodeNamesRef<'_>,
            ) -> bool;
            fn __bun_jsc_bytecode_link_encoder_add_internal_module(
                encoder: core::ptr::NonNull<BytecodeLinkEncoder>,
                id: u32,
                depth: u32,
                names: &crate::bytecode_order::CodeNamesRef<'_>,
            ) -> bool;
            fn __bun_jsc_bytecode_link_encoder_add_internal_module_from_source(
                encoder: core::ptr::NonNull<BytecodeLinkEncoder>,
                source: &[u8],
                name: &[u8],
                url: &[u8],
                source_stamp: u32,
                depth: u32,
                names: &crate::bytecode_order::CodeNamesRef<'_>,
            ) -> bool;
            fn __bun_jsc_bytecode_link_encoder_finish(
                encoder: core::ptr::NonNull<BytecodeLinkEncoder>,
                module_count: usize,
            ) -> Option<crate::bytecode_order::LinkedPayload>;
            /// The runtime-resolvable slot for one module-info string (`EncoderStringTable::slotFor`).
            fn __bun_jsc_encoder_string_table_slot(
                table: core::ptr::NonNull<EncoderStringTable>,
                wtf8: &[u8],
            ) -> u32;
            /// `WTF::StringImpl::hash()` of the string with these WTF-8 contents.
            fn __bun_jsc_wtf_string_hash(wtf8: &[u8]) -> u32;
        }

        /// `WTF::StringImpl::hash()` of a WTF-8 string, as JSC hashes the atom it becomes at runtime.
        #[inline]
        pub(crate) fn wtf_string_hash(wtf8: &[u8]) -> u32 {
            __bun_jsc_wtf_string_hash(wtf8)
        }

        /// Bytecode generation entry point for the linker: marks the calling
        /// thread as bundler-for-bytecode-cache, initializes JSC, and generates.
        #[inline]
        pub(crate) fn generate_cached_bytecode(
            format: crate::options_impl::Format,
            source: &[u8],
            source_provider_url: &bun_core::String,
            depth: u32,
            optimize: bool,
            external_strings: Option<core::ptr::NonNull<EncoderStringTable>>,
        ) -> Option<Box<[u8]>> {
            // A CJS chunk is wrapped in `(function(exports, require, module, ...) {})`, so the module's top level is one function deep.
            let depth = match format {
                crate::options_impl::Format::Cjs => depth.saturating_add(1),
                _ => depth,
            };
            __bun_jsc_generate_cached_bytecode(
                format,
                source,
                source_provider_url,
                depth,
                optimize,
                external_strings,
            )
        }

        /// Owns a `JSC::EncoderStringTable` for one link; `take()` serializes and frees it, `Drop` frees it on early return.
        pub(crate) struct EncoderStringTableHandle(Option<core::ptr::NonNull<EncoderStringTable>>);

        impl EncoderStringTableHandle {
            #[inline]
            pub(crate) fn new() -> Self {
                Self(Some(__bun_jsc_encoder_string_table_new()))
            }
            #[inline]
            pub(crate) fn get(&self) -> Option<core::ptr::NonNull<EncoderStringTable>> {
                self.0
            }
            /// `hot_strings`: a payload order file's strings (`bytecode_order`), whose records go first.
            #[inline]
            pub(crate) fn take(mut self, hot_strings: &[u64]) -> Box<[u8]> {
                __bun_jsc_encoder_string_table_take(self.0.take().expect("taken once"), hot_strings)
            }
            #[inline]
            pub(crate) fn slot(&self, wtf8: &[u8]) -> u32 {
                __bun_jsc_encoder_string_table_slot(self.0.expect("not yet taken"), wtf8)
            }
        }

        impl Drop for EncoderStringTableHandle {
            fn drop(&mut self) {
                if let Some(table) = self.0.take() {
                    drop(__bun_jsc_encoder_string_table_take(table, &[]));
                }
            }
        }

        /// Owns a `JSC::BytecodeLinkEncoder`. Lives and dies on the thread that created it (it uses that thread's bytecode VM).
        pub(crate) struct BytecodeLinkEncoderHandle {
            encoder: core::ptr::NonNull<BytecodeLinkEncoder>,
            module_count: usize,
        }

        impl BytecodeLinkEncoderHandle {
            pub(crate) fn new(
                external_strings: core::ptr::NonNull<EncoderStringTable>,
                order: &crate::bytecode_order::BytecodeOrder,
            ) -> Self {
                Self {
                    encoder: __bun_jsc_bytecode_link_encoder_new(
                        external_strings,
                        &order.hot_functions,
                        &order.known_functions,
                        &order.evaluated_modules,
                        &order.not_evaluated_modules,
                    ),
                    module_count: 0,
                }
            }
            /// Same arguments as `generate_cached_bytecode`, and what an order file calls the chunk's code; false on a
            /// parse error. A module's position among the successful calls is its index into `finish()`'s lists.
            pub(crate) fn add_module(
                &mut self,
                format: crate::options_impl::Format,
                source: &[u8],
                source_provider_url: &bun_core::String,
                depth: u32,
                optimize: bool,
                names: Option<&crate::bytecode_order::CodeNames>,
            ) -> bool {
                let depth = match format {
                    crate::options_impl::Format::Cjs => depth.saturating_add(1),
                    _ => depth,
                };
                let ok = __bun_jsc_bytecode_link_encoder_add_module(
                    self.encoder,
                    format,
                    source,
                    source_provider_url,
                    depth,
                    optimize,
                    &names.into(),
                );
                self.module_count += ok as usize;
                ok
            }
            /// An internal module (this executable's, or with `target_source_stamp` another executable's) as its
            /// builtins section has it, as one more module of the link.
            pub(crate) fn add_internal_module(
                &mut self,
                id: u32,
                module: &bun_exe_format::builtins::Module<'_>,
                target_source_stamp: Option<u32>,
                depth: u32,
                names: Option<&crate::bytecode_order::CodeNames>,
            ) -> bool {
                let names = names.into();
                let ok = match target_source_stamp {
                    Some(source_stamp) => {
                        __bun_jsc_bytecode_link_encoder_add_internal_module_from_source(
                            self.encoder,
                            module.source,
                            module.name,
                            module.url,
                            source_stamp,
                            depth,
                            &names,
                        )
                    }
                    None => __bun_jsc_bytecode_link_encoder_add_internal_module(
                        self.encoder,
                        id,
                        depth,
                        &names,
                    ),
                };
                self.module_count += ok as usize;
                ok
            }
            pub(crate) fn finish(&mut self) -> Option<crate::bytecode_order::LinkedPayload> {
                __bun_jsc_bytecode_link_encoder_finish(self.encoder, self.module_count)
            }
        }

        impl Drop for BytecodeLinkEncoderHandle {
            fn drop(&mut self) {
                __bun_jsc_bytecode_link_encoder_destroy(self.encoder);
            }
        }

        #[inline]
        pub(crate) fn host_builtins() -> &'static [u8] {
            __bun_jsc_host_builtins()
        }

        #[inline]
        pub(crate) fn generate_internal_module_bytecode(
            id: u32,
            depth: u32,
            external_strings: Option<core::ptr::NonNull<EncoderStringTable>>,
        ) -> Option<Box<[u8]>> {
            __bun_jsc_generate_internal_module_bytecode(id, depth, external_strings)
        }

        #[inline]
        pub(crate) fn generate_internal_module_bytecode_from_source(
            module: &bun_exe_format::builtins::Module<'_>,
            source_stamp: u32,
            depth: u32,
            external_strings: Option<core::ptr::NonNull<EncoderStringTable>>,
        ) -> Option<Box<[u8]>> {
            __bun_jsc_generate_internal_module_bytecode_from_source(
                module.source,
                module.name,
                module.url,
                source_stamp,
                depth,
                external_strings,
            )
        }

        /// How a `Bun.build` reaches the VM that called it, which owns the plugins.
        #[derive(Copy, Clone)]
        pub struct CompletionHandle<'a> {
            /// That VM is shutting down: stop waiting for the plugins' answers and fail the build.
            pub cancelled: &'a AtomicBool,
            pub poster: &'a dyn bun_event_loop::PostToJs,
            pub turn: &'a dyn Turn,
            /// The builds of a server's routes share its plugins, and can overlap.
            pub build_id: u32,
        }
        impl CompletionHandle<'_> {
            pub(crate) fn is_cancelled(&self) -> bool {
                self.cancelled.load(Ordering::SeqCst)
            }

            pub(crate) fn wait_for_plugins<R>(&self, wait: impl FnOnce() -> R) -> R {
                self.turn.wait_begins();
                let result = wait();
                self.turn.wait_ends();
                result
            }
        }

        /// One `Bun.build()` works at a time. Another one may while this one waits for its plugins.
        pub trait Turn: Sync {
            fn wait_begins(&self);
            /// Blocks until the build may work again.
            fn wait_ends(&self);
            /// On the plugins' thread, before the build is woken.
            fn answer_sent(&self);
            fn answer_taken(&self);
        }
    }

    /// Logs resolver errors that `resolve()` returns without writing to any
    /// log so `has_errors()` actually fires. Returns `true` when `err` is one
    /// of those.
    #[cold]
    pub(crate) fn log_unhandled_resolve_error(
        log: &bun_ast::Log,
        source: Option<&bun_ast::Source>,
        range: bun_ast::Range,
        err: _resolver::Error,
        specifier: &[u8],
        kind: ImportKind,
        report: bool,
    ) -> bool {
        if err == _resolver::Error::InvalidDataURL {
            if report {
                bun_ast::Log::add_resolve_error_with_text_dupe(
                    log,
                    source,
                    range,
                    format_args!(
                        "Could not resolve data URL: \"{}\"",
                        bstr::BStr::new(specifier)
                    ),
                    specifier,
                    kind,
                );
            }
            return true;
        }
        // Other errors are logged by the resolver before it returns Failure.
        false
    }

    // Unified with the canonical definitions at the parent module level (this
    // avoids two distinct nominal `BundleV2`/`BakeOptions` types
    // that previously caused widespread "expected `BundleV2`, found `BundleV2`"
    // errors in cross-module call sites).
    pub use super::{BakeOptions, BundleV2};

    impl<'a> BundleV2<'a> {
        pub(crate) fn js_loop_for_plugins(&self) -> &dyn bun_event_loop::PostToJs {
            debug_assert!(self.plugins.is_some());
            match self.completion {
                Some(completion) => completion.poster,
                // From bake, where the loop running the bundle also runs the plugins.
                None => (self.js_poster.as_deref())
                    .expect("No JavaScript event loop for transpiler plugins to run on"),
            }
        }

        fn ensure_client_transpiler(&mut self) {
            self.target_transpilers
                .ensure_client(self.transpiler, self.graph.heap);
        }

        #[cold]
        pub(super) fn create_client_transpiler(
            this_transpiler: &Transpiler<'a>,
            arena: &'a bun_alloc::Arena,
        ) -> Box<Transpiler<'a>> {
            // Builds a fresh owned `Transpiler` via `Transpiler::for_worker`
            // (per-field deep clone), mutates the browser-specific options with
            // ordinary assignment (every field is owned by the clone, so `Drop` on
            // the overwritten value is correct), then boxes it on the global heap
            // (NOT the bump arena — the clone holds `Box`/`Vec`/`MimallocArena`
            // fields that need `Drop` to run).

            // `arena` is only the scratch param for `Transpiler::for_worker`; the
            // returned `Transpiler` itself is NOT placed in it.
            let this_compile = this_transpiler.options.compile_mode.is_executable();
            let this_env = this_transpiler.env;

            let mut ct = Transpiler::for_worker(this_transpiler, arena, this_transpiler.log());

            ct.options.target = Target::Browser;
            // Don't inherit SSR mode from the server target: the SSR pass
            // drops hook setter bindings, which is invalid for browser code.
            if ct.options.react_compiler.is_ssr() {
                ct.options.react_compiler = bun_ast::runtime::ReactCompilerMode::Client;
            }
            ct.options.main_fields = Target::Browser
                .default_main_fields()
                .iter()
                .map(|s| s.as_bytes().to_vec().into_boxed_slice())
                .collect();
            ct.options.conditions =
                options::ESMConditions::init(Target::Browser.default_conditions(), false, &[]);

            // We need to make sure it has [hash] in the names so we don't get conflicts.
            if this_compile {
                ct.options.asset_naming = options::PathTemplate::ASSET
                    .data
                    .to_vec()
                    .into_boxed_slice();
                ct.options.chunk_naming = options::PathTemplate::CHUNK
                    .data
                    .to_vec()
                    .into_boxed_slice();
                ct.options.entry_naming = b"./[name]-[hash].[ext]".to_vec().into_boxed_slice();
                // Use "/" so that asset URLs in HTML are absolute (e.g. "/chunk-abc.js"
                // instead of "./chunk-abc.js"). Relative paths break when the HTML is
                // served from a nested route like "/foo/".
                ct.options.public_path = b"/".to_vec().into_boxed_slice();
                crate::defines::narrow_compile_defines(&mut ct.options.define);
            }

            // `Box` (global mimalloc heap) so `Drop` runs on the
            // deep-cloned `BundleOptions`/`Resolver` fields; `arena.alloc` would
            // leak them (bumpalo never drops).
            let mut boxed: Box<Transpiler<'a>> = Box::new(ct);

            // Re-project the resolver subset now that `target`/`conditions` etc.
            // have been overwritten for the browser.
            boxed.sync_resolver_opts();
            boxed.resolver.env_loader = NonNull::new(this_env.cast());

            boxed
        }

        /// The key loader of a source (see `ModuleMap`). `u32::MAX`, the importer of an entry point, has none.
        fn key_loader_of(&self, source_index: IndexInt) -> Option<Loader> {
            let key_loaders = self.graph.input_files.items_key_loader();
            key_loaders.get(source_index as usize).copied().flatten()
        }

        /// By calling this function, it implies that the returned log *will* be
        /// written to. For DevServer, this allocates a per-file log for the sources
        /// it is called on. Function must be called on the bundle thread.
        pub fn log_for_resolution_failures(
            &mut self,
            abs_path: &[u8],
            key_loader: Option<Loader>,
            bake_graph: bake::Graph,
        ) -> &bun_ast::Log {
            Self::log_for_resolution_failures_impl(
                &mut self.dev_server,
                &mut self.transpiler,
                abs_path,
                key_loader,
                bake_graph,
            )
        }

        /// `log_for_resolution_failures`, borrowing only these fields.
        fn log_for_resolution_failures_impl<'s>(
            dev_server: &'s mut Option<dispatch::DevServerHandle>,
            transpiler: &'s mut &mut Transpiler<'_>,
            abs_path: &[u8],
            key_loader: Option<Loader>,
            bake_graph: bake::Graph,
        ) -> &'s bun_ast::Log {
            if let Some(dev) = dev_server {
                // CYCLEBREAK GENUINE: DevServer → vtable.
                // SAFETY: owner is a live *mut DevServer per handle invariant.
                return unsafe {
                    &*dev.log_for_resolution_failures(abs_path, key_loader, bake_graph)
                };
            }
            transpiler.log()
        }
    }

    pub(crate) struct ReachableFileVisitor<'a, 'bump> {
        pub(crate) reachable: Vec<Index>,
        pub(crate) visited: DynamicBitSet,
        pub(crate) all_import_records: &'a mut [import_record::List<'bump>],
        pub(crate) all_loaders: &'a [Loader],
        pub(crate) all_css_source_indices: &'a [Option<Index>],
        pub(crate) all_urls_for_css: &'a [&'a [u8]],
        pub(crate) redirects: &'a [u32],
        pub(crate) dynamic_import_entry_points: &'a mut ArrayHashMap<IndexInt, ()>,
        pub(crate) split_require: bool,
        pub(crate) all_exports_kinds: &'a [ExportsKind],
        pub(crate) all_targets: &'a [Target],
        /// Files which are Server Component Boundaries
        pub(crate) scb_bitset: Option<DynamicBitSet>,
        pub(crate) scb_list: &'a server_component_boundary::List,

        /// Files inlined in CSS whose output path a JS or HTML importer or their own entry point chunk prints
        pub(crate) additional_files_needed_outside_css: &'a mut DynamicBitSet,
        /// Files which are imported by CSS and inlined in CSS
        pub(crate) additional_files_imported_by_css_and_inlined: &'a mut DynamicBitSet,

        pub(crate) stack: Vec<ReachFrame>,
    }

    #[derive(Copy, Clone)]
    pub enum ReachFrame {
        Enter {
            source_index: Index,
            was_dynamic_import: bool,
        },
        Leave {
            source_index: Index,
            was_dynamic_import: bool,
        },
    }

    impl ReachableFileVisitor<'_, '_> {
        const MAX_REDIRECTS: usize = 64;

        // Find all files reachable from all entry points. This order should be
        // deterministic given that the entry point order is deterministic, since the
        // returned order is the postorder of the graph traversal and import record
        // order within a given file is deterministic.
        //
        // Explicit-stack DFS (was per-edge recursive). `Enter` does the
        // pre-order work and queues successors; `Leave` performs the
        // post-order append. Successors are pushed in pop order then the tail
        // is reversed so LIFO pop reproduces the original recursion order.
        pub(crate) fn visit<const CHECK_DYNAMIC_IMPORTS: bool>(
            &mut self,
            source_index: Index,
            was_dynamic_import: bool,
        ) {
            debug_assert!(self.stack.is_empty());
            self.stack.push(ReachFrame::Enter {
                source_index,
                was_dynamic_import,
            });

            while let Some(frame) = self.stack.pop() {
                let (source_index, was_dynamic_import) = match frame {
                    ReachFrame::Leave {
                        source_index,
                        was_dynamic_import,
                    } => {
                        // Each file must come after its dependencies
                        self.reachable.push(source_index);
                        if CHECK_DYNAMIC_IMPORTS && was_dynamic_import {
                            self.dynamic_import_entry_points.put(source_index.get(), ());
                        }
                        continue;
                    }
                    ReachFrame::Enter {
                        source_index,
                        was_dynamic_import,
                    } => (source_index, was_dynamic_import),
                };

                if source_index.is_invalid() {
                    continue;
                }

                if self.visited.is_set(source_index.get() as usize) {
                    if CHECK_DYNAMIC_IMPORTS && was_dynamic_import {
                        self.dynamic_import_entry_points.put(source_index.get(), ());
                    }
                    continue;
                }
                self.visited.set(source_index.get() as usize);

                let mark = self.stack.len();

                if let Some(scb_bitset) = &self.scb_bitset {
                    if scb_bitset.is_set(source_index.get() as usize) {
                        let scb_index = self
                            .scb_list
                            .get_index(source_index.get())
                            .expect("unreachable");
                        self.stack.push(ReachFrame::Enter {
                            source_index: Index::init(
                                self.scb_list.list.items_reference_source_index()[scb_index],
                            ),
                            was_dynamic_import: false,
                        });
                        self.stack.push(ReachFrame::Enter {
                            source_index: Index::init(
                                self.scb_list.list.items_ssr_source_index()[scb_index],
                            ),
                            was_dynamic_import: false,
                        });
                    }
                }

                if let Some(css) = self.all_css_source_indices[source_index.get() as usize] {
                    self.stack.push(ReachFrame::Enter {
                        source_index: css,
                        was_dynamic_import: false,
                    });
                }

                let is_css = self.all_loaders[source_index.get() as usize].is_css();

                let import_record_list_id = source_index;
                let mut has_redirect = false;
                // when there are no import records, v index will be invalid
                if (import_record_list_id.get() as usize) < self.all_import_records.len() {
                    let import_records_len = self.all_import_records
                        [import_record_list_id.get() as usize]
                        .len() as usize;
                    for ir_idx in 0..import_records_len {
                        let import_record = &mut self.all_import_records
                            [import_record_list_id.get() as usize]
                            .as_mut_slice()[ir_idx];
                        let mut other_source = import_record.source_index;
                        if other_source.is_valid() {
                            let mut redirect_count: usize = 0;
                            while let Some(redirect_id) =
                                get_redirect_id(self.redirects[other_source.get() as usize])
                            {
                                let (other_src_idx, other_path) = {
                                    let other_import_records = self.all_import_records
                                        [other_source.get() as usize]
                                        .as_slice();
                                    let other_import_record =
                                        &other_import_records[redirect_id as usize];
                                    (other_import_record.source_index, other_import_record.path)
                                };
                                let import_record = &mut self.all_import_records
                                    [import_record_list_id.get() as usize]
                                    .as_mut_slice()[ir_idx];
                                import_record.source_index = other_src_idx;
                                // `require.resolve()` gives the path of the file that redirects.
                                if import_record.kind != ImportKind::RequireResolve {
                                    import_record.path = other_path;
                                }
                                import_record.attributes = Default::default();
                                other_source = other_src_idx;
                                if redirect_count == Self::MAX_REDIRECTS {
                                    import_record.path.is_disabled = true;
                                    import_record.source_index = Index::INVALID;
                                    break;
                                }

                                // Handle redirects to a builtin or external module
                                // https://github.com/oven-sh/bun/issues/3764
                                if !other_source.is_valid() {
                                    break;
                                }
                                redirect_count += 1;
                            }

                            let import_record = &mut self.all_import_records
                                [import_record_list_id.get() as usize]
                                .as_mut_slice()[ir_idx];
                            // Mark who imports a file whose URL is inlined for CSS
                            let is_inlined = import_record.source_index.is_valid()
                                && !self.all_urls_for_css
                                    [import_record.source_index.get() as usize]
                                    .is_empty();
                            if is_css && is_inlined {
                                self.additional_files_imported_by_css_and_inlined
                                    .set(import_record.source_index.get() as usize);
                            } else if is_inlined {
                                self.additional_files_needed_outside_css
                                    .set(import_record.source_index.get() as usize);
                            }

                            let next_source = import_record.source_index;
                            // The importing file's own target decides: a server
                            // build's browser-side files cannot call `import.meta.require`.
                            let target_is_bun = self.split_require
                                && self.all_targets[source_index.get() as usize].is_bun();
                            let mut was_dynamic_import = CHECK_DYNAMIC_IMPORTS
                                && import_record.kind.can_be_lazy_chunk(target_is_bun)
                                && import_record.phase != bun_ast::ImportPhase::Source;
                            // A `require()` splits only when it targets another ES
                            // module; the flag is the linker's and printer's signal.
                            if was_dynamic_import && import_record.kind == ImportKind::Require {
                                was_dynamic_import = next_source.is_valid()
                                    && next_source != import_record_list_id
                                    && self.all_exports_kinds[next_source.get() as usize]
                                        == ExportsKind::Esm;
                                if was_dynamic_import {
                                    import_record
                                        .flags
                                        .insert(bun_ast::ImportRecordFlags::CROSS_CHUNK_REQUIRE);
                                }
                            }
                            self.stack.push(ReachFrame::Enter {
                                source_index: next_source,
                                was_dynamic_import,
                            });
                        }
                    }

                    // Redirects replace the source file with another file
                    if let Some(redirect_id) =
                        get_redirect_id(self.redirects[source_index.get() as usize])
                    {
                        let redirect_source_index = self.all_import_records
                            [source_index.get() as usize]
                            .as_slice()[redirect_id as usize]
                            .source_index
                            .get();
                        self.stack.push(ReachFrame::Enter {
                            source_index: Index::source(redirect_source_index),
                            was_dynamic_import,
                        });
                        has_redirect = true;
                    }
                }

                if !has_redirect {
                    self.stack.push(ReachFrame::Leave {
                        source_index,
                        was_dynamic_import,
                    });
                }

                self.stack[mark..].reverse();
            }
        }
    }

    impl<'a> BundleV2<'a> {
        /// Chooses what each `require.resolve()` of a bundled file prints: the path that it resolved
        /// to, or its specifier.
        ///
        /// An entry point keeps its specifier where that finds its output. So does a package that the
        /// bundle also imports: its path is only good on this machine.
        ///
        /// This must not depend on which file was parsed first. Once a file that only redirects
        /// (`module.exports = require("./lib")`) is parsed, imports of it get the index of its target.
        fn choose_require_resolve_specifiers(&mut self) -> Result<(), Error> {
            let sources = self.graph.input_files.items_source();
            let redirects = self.graph.ast.items_redirect_import_record_index();
            let import_records = self.graph.ast.items_import_records();
            let redirect_of = |index: usize| {
                let record = get_redirect_id(redirects[index])?;
                import_records[index].as_slice().get(record as usize)
            };
            let target_of = |record: &ImportRecord| {
                let mut index = record.source_index.get() as usize;
                if index >= sources.len() {
                    return None;
                }
                for _ in 0..ReachableFileVisitor::MAX_REDIRECTS {
                    match redirect_of(index) {
                        Some(next) if (next.source_index.get() as usize) < sources.len() => {
                            index = next.source_index.get() as usize;
                        }
                        _ => break,
                    }
                }
                Some(index)
            };

            let mut imported = DynamicBitSet::init_empty(sources.len())?;
            let mut has_require_resolve = false;
            for (index, records) in import_records.iter().enumerate() {
                for (i, record) in records.as_slice().iter().enumerate() {
                    if record.kind == ImportKind::RequireResolve {
                        has_require_resolve = true;
                    } else if get_redirect_id(redirects[index]) != Some(i as u32)
                        && let Some(target) = target_of(record)
                    {
                        imported.set(target);
                    }
                }
            }
            if !has_require_resolve {
                return Ok(());
            }

            let entry_points: std::collections::BTreeSet<&[u8]> = (self.graph.entry_points.iter())
                .filter_map(|it| sources.get(it.get() as usize))
                .map(|source| source.path.text)
                .collect();
            let is_executable = self.transpiler.options.compile_mode.is_executable();
            let specifier_finds_output = |importer: usize, specifier: &[u8]| {
                if !specifier.starts_with(b".") {
                    return true;
                }
                // The output of any other file can be in another folder than its source.
                let importer = &sources[importer].path;
                let folder = importer.name().dir;
                let is_next_to_outputs = entry_points.contains(importer.text)
                    || (entry_points.iter()).all(|it| Fs::Path::init(it).name().dir == folder);
                // An executable also finds an output by the extension of its source.
                let extension = bun_paths::extension(specifier);
                is_next_to_outputs
                    && (is_executable || matches!(extension, b"" | b".js" | b".css" | b".html"))
            };
            let mut keep_specifier: Vec<(usize, usize)> = Vec::new();
            for (index, records) in import_records.iter().enumerate() {
                for (i, record) in records.as_slice().iter().enumerate() {
                    if record.kind == ImportKind::RequireResolve
                        && !record.original_path.is_empty()
                        && let Some(target) = target_of(record)
                        && ((entry_points.contains(record.path.text)
                            && specifier_finds_output(index, record.original_path))
                            || (imported.is_set(target)
                                && record.path.is_node_module()
                                && is_package_path(record.original_path)))
                    {
                        keep_specifier.push((index, i));
                    }
                }
            }
            let import_records = self.graph.ast.items_import_records_mut();
            for (index, i) in keep_specifier {
                let record = &mut import_records[index].as_mut_slice()[i];
                record.path.text = record.original_path;
            }
            Ok(())
        }

        pub(crate) fn find_reachable_files(&mut self) -> Result<Box<[Index]>, Error> {
            // RAII guard — `Ctx` ends the span on Drop.
            let _trace = crate::perf::trace("Bundler.findReachableFiles");

            self.choose_require_resolve_specifiers()?;

            // Create a quick index for server-component boundaries.
            // We need to mark the generated files as reachable, or else many files will appear missing.
            let scb_bitset = if self.graph.server_component_boundaries.list.len() > 0 {
                Some(
                    self.graph
                        .server_component_boundaries
                        .bit_set(self.graph.input_files.len())?,
                )
            } else {
                None
            };

            let mut additional_files_needed_outside_css =
                DynamicBitSet::init_empty(self.graph.input_files.len())?;
            for entry_point in self.graph.entry_points.iter() {
                additional_files_needed_outside_css.set(entry_point.get() as usize);
            }
            let mut additional_files_imported_by_css_and_inlined =
                DynamicBitSet::init_empty(self.graph.input_files.len())?;

            self.dynamic_import_entry_points = ArrayHashMap::new();

            let ast = self.graph.ast.split_mut();
            let all_urls_for_css = &*ast.url_for_css;

            let mut visitor = ReachableFileVisitor {
                reachable: Vec::with_capacity(self.graph.entry_points.len() + 1),
                visited: DynamicBitSet::init_empty(self.graph.input_files.len())?,
                redirects: ast.redirect_import_record_index,
                all_import_records: ast.import_records,
                all_loaders: self.graph.input_files.items_loader(),
                all_css_source_indices: self.graph.input_files.items_css_source_index(),
                all_urls_for_css,
                dynamic_import_entry_points: &mut self.dynamic_import_entry_points,
                split_require: self.transpiler.options.split_require,
                all_exports_kinds: ast.exports_kind,
                all_targets: ast.target,
                scb_bitset,
                scb_list: &self.graph.server_component_boundaries,
                additional_files_needed_outside_css: &mut additional_files_needed_outside_css,
                additional_files_imported_by_css_and_inlined:
                    &mut additional_files_imported_by_css_and_inlined,
                stack: Vec::new(),
            };

            // If we don't include the runtime, __toESM or __toCommonJS will not get
            // imported and weird things will happen
            visitor.visit::<false>(Index::RUNTIME, false);

            if self.transpiler.options.code_splitting {
                for entry_point in self.graph.entry_points.iter().copied() {
                    visitor.visit::<true>(entry_point, false);
                }
            } else {
                for entry_point in self.graph.entry_points.iter().copied() {
                    visitor.visit::<false>(entry_point, false);
                }
            }

            if bun_core::env::IS_DEBUG && ReachableFiles.is_visible() {
                bun_core::scoped_log!(
                    ReachableFiles,
                    "Reachable count: {} / {}",
                    visitor.reachable.len(),
                    self.graph.input_files.len()
                );
                let sources = self.graph.input_files.items_source();
                let targets = visitor.all_targets;
                for idx in visitor.reachable.iter() {
                    let source = &sources[idx.get() as usize];
                    bun_core::scoped_log!(
                        ReachableFiles,
                        "reachable file: #{} {} ({}) target=.{}",
                        source.index.0,
                        bun_core::fmt::quote(source.path.pretty),
                        bstr::BStr::new(&source.path.text),
                        <&'static str>::from(targets[idx.get() as usize]),
                    );
                }
            }

            // reshaped for borrowck — release the visitor's `&mut`
            // borrows on the two bitsets and `input_files` columns before the
            // cleanup loop reads them.
            let ReachableFileVisitor { reachable, .. } = visitor;

            let input_files_cols = self.graph.input_files.split_mut();
            let additional_files: &mut [bun_alloc::AstVec<crate::AdditionalFile>] =
                input_files_cols.additional_files;
            let unique_keys: &mut [Box<[u8], bun_alloc::AstAlloc>] =
                input_files_cols.unique_key_for_additional_file;
            let content_hashes: &mut [u64] = input_files_cols.content_hash_for_additional_file;
            for (index, url_for_css) in all_urls_for_css.iter().enumerate() {
                if !url_for_css.is_empty() {
                    // We like to inline additional files in CSS if they fit a size threshold
                    // If we do inline a file in CSS, and nothing else prints its path, then we don't need to copy the additional file into the output directory
                    if additional_files_imported_by_css_and_inlined.is_set(index)
                        && !additional_files_needed_outside_css.is_set(index)
                    {
                        additional_files[index].clear_retaining_capacity();
                        unique_keys[index] = bun_alloc::AstAlloc::vec().into_boxed_slice();
                        content_hashes[index] = 0;
                    }
                }
            }

            self.point_source_phase_imports_at_copies(&reachable);
            self.point_imports_at_copied_files(&reachable);
            self.validate_imports(&reachable)?;

            Ok(reachable.into_boxed_slice())
        }

        fn is_done(&mut self) -> bool {
            self.thread_lock.assert_locked();

            if !self.graph.cancelled && self.completion.as_ref().is_some_and(|c| c.is_cancelled()) {
                // The VM that owns the plugins is shutting down. It answers every request the plugins still
                // hold — and every hop that never reached them — as cancelled, on its own thread like any
                // other answer; the pass keeps consuming answers until none is pending, hands nothing further
                // to that VM (`dispatch()`), and fails as a whole at its next checkpoint.
                self.graph.cancelled = true;
                self.transpiler.log().add_error(
                    None,
                    bun_ast::Loc::EMPTY,
                    &b"Bun.build was cancelled: the VM that owns its plugins shut down"[..],
                );
            }

            if self.graph.pending_items == 0 {
                if self.drain_deferred_tasks() {
                    return false;
                }
                return true;
            }

            false
        }

        pub(crate) fn wait_for_parse(&mut self) {
            let any_loop = self.r#loop;
            while !self.is_done() {
                let graph = &self.graph;
                if graph.plugin_requests == graph.pending_items + graph.deferred_pending
                    && let (Some(completion), bun_event_loop::AnyEventLoop::Mini(mini)) =
                        (self.completion, any_loop)
                    && !mini.has_tasks()
                {
                    completion.wait_for_plugins(|| mini.wait_for_tasks());
                    continue;
                }
                any_loop.tick(core::ptr::from_mut(self).cast());
            }
            bun_core::scoped_log!(
                Bundle,
                "Parsed {} files, producing {} ASTs",
                self.graph.input_files.len(),
                self.graph.ast.len()
            );
            // A place held for an entry point that the onResolve plugins left without a module.
            self.graph
                .entry_points
                .retain(|entry_point| entry_point.is_valid());
            self.report_conflicting_attributes();
        }

        /// Callers require an entry point, so none after parsing means one was dropped without an error.
        pub(crate) fn fail_if_no_entry_points(&self) -> Result<(), Error> {
            if !self.graph.entry_points.is_empty() {
                return Ok(());
            }
            self.transpiler.log().add_error(
                None,
                bun_ast::Loc::EMPTY,
                "None of the entry points could be bundled",
            );
            Err(crate::Error::BuildFailed)
        }

        /// `BundleOptions::type_check`. Every file is parsed, so the pool is idle and the text of
        /// each file is in the graph.
        fn type_check(&mut self) -> Result<(), Error> {
            use crate::aot::data_values::write_json_with_type_of;
            use bun_sema::check::Linkage;
            let Some(type_check) = self.transpiler.options.type_check else {
                return Ok(());
            };
            let sources = self.graph.input_files.items_source();
            let loaders = self.graph.input_files.items_loader();
            let import_records = self.graph.ast.items_import_records();
            let flags = self.graph.input_files.items_flags();
            let is_loaded_by_plugin = |index: usize| {
                flags[index].contains(crate::Graph::InputFileFlags::IS_LOADED_BY_PLUGIN)
            };
            // What cannot be named stands for what it imports: a page, and what only a plugin can
            // read, like `App.svelte`. What a plugin makes of that imports the plugin's own runtime,
            // which is not of the project.
            let mut named: Vec<usize> = Vec::new();
            let mut is_named = vec![false; sources.len()];
            // A page that a server imports is in the graph like one that is an entry point.
            let pages = (0..sources.len()).filter(|&index| loaders[index] == Loader::Html);
            let entry_points = self.graph.entry_points.iter();
            let mut pending: Vec<usize> = (entry_points.map(|it| it.get() as usize))
                .chain(pages)
                .collect();
            pending.reverse();
            while let Some(index) = pending.pop() {
                if std::mem::replace(&mut is_named[index], true) {
                    continue;
                }
                named.push(index);
                if loaders[index] == Loader::Html || is_loaded_by_plugin(index) {
                    let records = import_records[index].as_slice().iter().rev();
                    pending.extend(
                        (records.map(|record| record.source_index))
                            .filter(|imported| imported.is_valid())
                            .map(|imported| imported.get() as usize)
                            .filter(|&imported| !sources[imported].path.is_node_module()),
                    );
                }
            }
            let mut entry_points = (named.iter().copied())
                .filter(|&index| {
                    loaders[index].is_javascript_like_or_json() && sources[index].path.is_file()
                })
                .map(|index| sources[index].path.text);
            let values: Vec<_> = (self.graph.entry_points.iter())
                .map(|it| it.get() as usize)
                .filter(|&index| {
                    self.transpiler.options.is_library
                        && loaders[index].is_javascript_like_or_json()
                        && !loaders[index].is_javascript_like()
                        && sources[index].path.is_file()
                })
                .filter_map(|index| {
                    let part = self.graph.ast.items_parts()[index].as_slice().get(1)?;
                    let bun_ast::StmtData::SLazyExport(value) = part.stmts.first()?.data else {
                        return None;
                    };
                    // An empty file can have no value.
                    if let bun_ast::ExprData::EUndefined(_) = *value {
                        return None;
                    }
                    let mut json = Vec::new();
                    write_json_with_type_of(&value, 0, self.graph.heap, &mut json);
                    Some((sources[index].path.text, json))
                })
                .collect();
            // The types are those of what is written, as in `bun check`, not of what a plugin makes
            // of it. What only a plugin provides is written nowhere else.
            let mut sources = (sources.iter().zip(loaders).zip(flags))
                .filter(|((source, loader), flags)| {
                    loader.is_javascript_like_or_json()
                        && source.path.is_file()
                        && !(flags.contains(crate::Graph::InputFileFlags::IS_LOADED_BY_PLUGIN)
                            && bun_sys::exists(source.path.text))
                })
                .map(|((source, loader), _)| (source.path.text, source.contents(), *loader));
            let unresolved =
                bun_ast::ImportRecordFlags::IS_UNUSED | bun_ast::ImportRecordFlags::IS_INTERNAL;
            let linkages: std::collections::BTreeMap<&[u8], Linkage> = (import_records.iter())
                .zip(self.graph.input_files.items_source())
                .filter(|(_, importer)| !importer.path.is_node_module())
                .flat_map(|(records, _)| records.as_slice())
                .filter(|record| !record.flags.intersects(unresolved))
                .map(|record| match record.source_index.is_valid() {
                    true => (record.original_path, Linkage::Bundled),
                    false => (record.original_path, Linkage::External),
                })
                .collect();
            let external = &self.transpiler.options.external;
            let linkage_of = |specifier: &[u8]| match linkages.get(specifier) {
                Some(&linkage) => Some(linkage),
                None => {
                    options::is_marked_external(external, specifier).then_some(Linkage::External)
                }
            };
            let checked = options::TypeChecked {
                cwd: Fs::FileSystem::get().top_level_dir(),
                tsconfig: self.transpiler.options.tsconfig_override.as_deref(),
                conditions: &self.transpiler.options.custom_conditions,
                loaders: &self.transpiler.options.loaders,
                entry_points: &mut entry_points,
                sources: &mut sources,
                values: &values,
                completion: self.completion,
                outdir: &self.transpiler.options.output_dir,
                root_dir: Some(&self.transpiler.options.root_dir),
                linkage_of: &linkage_of,
                declared_exports: &mut self.graph.declared_exports,
            };
            if type_check(checked, self.transpiler.log()) {
                return Ok(());
            }
            Err(crate::Error::BuildFailed)
        }

        /// `BUN_THREADPOOL_STATS=1` instrumentation hook — dump aggregate worker
        /// idle/busy time since the previous call. No-op when env var unset.
        #[inline]
        pub(crate) fn dump_pool_stats(&self, label: &str) {
            self.graph.pool().worker_pool().dump_stats(label);
        }

        pub(crate) fn scan_for_secondary_paths(&mut self) {
            if !self.graph.has_any_secondary_paths {
                // Assert the boolean is accurate.
                #[cfg(debug_assertions)]
                for secondary_path in self.graph.input_files.items_secondary_path() {
                    if !secondary_path.is_empty() {
                        panic!("secondary_path is not empty");
                    }
                }
                // No dual package hazard. Do nothing.
                return;
            }

            // Now that all files have been scanned, look for packages that are imported
            // both with "import" and "require". Rewrite any imports that reference the
            // "module" package.json field to the "main" package.json field instead.
            //
            // This attempts to automatically avoid the "dual package hazard" where a
            // package has both a CommonJS module version and an ECMAScript module
            // version and exports a non-object in CommonJS (often a function). If we
            // pick the "module" field and the package is imported with "require" then
            // code expecting a function will crash.
            let ast = self.graph.ast.split_mut();
            let (ast_import_records, targets) = (ast.import_records, ast.target);
            let max_valid_source_index = Index::init(self.graph.input_files.len());
            let secondary_paths = self.graph.input_files.items_secondary_path();
            let sources = self.graph.input_files.items_source();

            debug_assert_eq!(ast_import_records.len(), targets.len());
            for (ast_import_record_list, target) in
                ast_import_records.iter_mut().zip(targets.iter())
            {
                let import_records = ast_import_record_list.as_mut_slice();
                let path_to_source_index_map = &self.graph.build_graphs[*target];
                for import_record in import_records.iter_mut() {
                    let source_index = import_record.source_index.get();
                    if source_index >= max_valid_source_index.get()
                        || import_record.phase == bun_ast::ImportPhase::Source
                    {
                        continue;
                    }
                    // A second entry file of a package replaces the module of the default loader only.
                    if import_record
                        .flags
                        .contains(bun_ast::ImportRecordFlags::KEYED_BY_LOADER)
                    {
                        continue;
                    }
                    let secondary_path: &[u8] = &secondary_paths[source_index as usize];
                    if !secondary_path.is_empty() {
                        let Some(secondary_source_index) =
                            path_to_source_index_map.get(secondary_path)
                        else {
                            continue;
                        };
                        import_record.source_index = Index::init(secondary_source_index);
                        // Keep path in sync for determinism, diagnostics, and dev tooling.
                        import_record.path = sources[secondary_source_index as usize].path;
                    }
                }
            }
        }

        pub fn pretty_path_ending(key_loader: Loader, ignored_suffix: &[u8]) -> Vec<u8> {
            let name = key_loader.type_attribute().as_bytes();
            [b" with { type: '", name, b"' }", ignored_suffix].concat()
        }

        /// Like esbuild: when one pretty path is in the build under two key loaders, the modules with a key loader become `d.json with { type: 'text' }`.
        pub(crate) fn disambiguate_pretty_paths(&mut self) {
            if !self.graph.has_any_key_loaders {
                return;
            }
            let heap = self.graph.heap;
            let columns = self.graph.input_files.split_mut();
            let (sources, key_loaders) = (columns.source, &*columns.key_loader);

            // Pretty path of a module with a key loader → (the first such loader, another key loader has this path too).
            let mut names: bun_collections::StringHashMap<(Loader, bool)> = Default::default();
            for (source, key_loader) in sources.iter().zip(key_loaders) {
                let Some(loader) = *key_loader else { continue };
                let name = names
                    .entry_ref(source.path.pretty)
                    .or_insert((loader, false));
                if name.0 != loader {
                    name.1 = true;
                }
            }
            for (source, key_loader) in sources.iter().zip(key_loaders) {
                if key_loader.is_none() {
                    if let Some(name) = names.get_mut(source.path.pretty) {
                        name.1 = true;
                    }
                }
            }

            let targets = self.graph.ast.items_target();
            for (i, (source, key_loader)) in sources.iter_mut().zip(key_loaders).enumerate() {
                let Some(loader) = *key_loader else { continue };
                if !names.get(source.path.pretty).is_some_and(|name| name.1) {
                    continue;
                }
                if source.path.is_file() && source.path.pretty.as_ptr() == source.path.text.as_ptr()
                {
                    // The linker would give this path its pretty form later, as it does for the other module.
                    source.path = generic_path_with_pretty_initialized(
                        &source.path,
                        targets[i],
                        Fs::FileSystem::get().top_level_dir(),
                        heap,
                    )
                    .expect("oom");
                }
                let suffix = source.path.ignored_suffix();
                let mut pretty: Vec<u8> = source.path.pretty.to_vec();
                pretty.truncate(pretty.len() - suffix.len());
                pretty.extend_from_slice(&Self::pretty_path_ending(loader, suffix));
                source.path.pretty = heap.alloc_slice_copy(&pretty);
            }
        }

        /// `loader`: see `requested_file_loader`. `key_loader`: the module's key in the incremental graph, which is its loader too.
        pub fn enqueue_file_from_dev_server_incremental_graph_invalidation(
            &mut self,
            path_slice: &[u8],
            target: options::Target,
            loader: Option<Loader>,
            key_loader: Option<Loader>,
        ) -> Result<(), Error> {
            // TODO: plugins with non-file namespaces
            let key = Fs::Path::init(path_slice);
            // borrowck: get-then-put (instead of a single get-or-put) so the map
            // borrow doesn't span the resolver / `&mut self` calls below.
            if self
                .path_to_source_index_map(target)
                .get_keyed(&key, key_loader)
                .is_some()
            {
                return Ok(());
            }
            let dot_slash = OnceCell::new();
            let result = match self
                .transpiler_for_target(target)
                .resolve_entry_point(path_slice, &dot_slash)
            {
                Ok(r) => r,
                Err(_) => return Ok(()),
            };
            self.increment_scan_counter();
            let source_index = Index::source(self.graph.input_files.len() as u32);
            let loader =
                self.requested_file_loader(&result.path_pair.primary, loader.or(key_loader));

            let path =
                self.dev_server_module_path(&result.path_pair.primary, target, key_loader)?;
            path.assert_pretty_is_valid();
            self.path_to_source_index_map(target)
                .put_keyed(&key, key_loader, source_index.get());
            let _ = self.graph.ast.append(JSAst::empty_in(self.graph.heap)); // OOM/capacity: fire-and-forget

            self.graph.input_files.append(crate::Graph::InputFile {
                source: bun_ast::Source {
                    path,
                    contents: std::borrow::Cow::Borrowed(&b""[..]),
                    index: bun_ast::Index(source_index.get()),
                    ..Default::default()
                },
                loader,
                side_effects: result.primary_side_effects_data,
                key_loader,
                ..Default::default()
            })?;
            self.graph.has_any_key_loaders |= key_loader.is_some();
            let mut task = Box::new(ParseTask::init(&result, path, source_index, self));
            task.loader = Some(loader);
            task.known_target = target;
            task.jsx.development = self
                .transpiler_for_target(target)
                .options
                .forced_jsx_development();

            // Handle onLoad plugins as entry points
            if let Some(task) = self.enqueue_on_load_plugin_if_needed(task, key_loader) {
                if loader.should_copy_for_bundling() {
                    let additional_files: &mut bun_alloc::AstVec<crate::AdditionalFile> =
                        &mut self.graph.input_files.items_additional_files_mut()
                            [source_index.get() as usize];
                    additional_files
                        .push(crate::AdditionalFile::SourceIndex(task.source_index.get()));
                    self.graph.input_files.items_side_effects_mut()[source_index.get() as usize] =
                        bun_ast::SideEffects::NoSideEffectsPureData;
                    self.graph.estimated_file_loader_count += 1;
                }

                self.graph.pool().schedule(task);
            }
            Ok(())
        }

        /// The dev server passes `Loader::Html` for the html file of a route: its extension need not be `.html`.
        fn requested_file_loader(&self, path: &Fs::Path<'_>, loader: Option<Loader>) -> Loader {
            loader
                .or_else(|| path.loader(&self.transpiler.options.loaders))
                .or_else(|| {
                    // A command-line tool such as `node_modules/.bin/acorn` has no extension.
                    let is_on_disk =
                        path.is_file() && !self.file_map.is_some_and(|it| it.contains(path.text));
                    match is_on_disk && bun_paths::extension(path.text).is_empty() {
                        true => loader_from_hashbang(path.text),
                        false => None,
                    }
                })
                .unwrap_or(Loader::File)
        }

        /// `loader`: see `requested_file_loader`.
        pub(crate) fn enqueue_entry_item(
            &mut self,
            result: &_resolver::Result<'_>,
            is_entry_point: bool,
            target: options::Target,
            loader: Option<Loader>,
        ) -> Result<Option<IndexInt>, Error> {
            self.enqueue_entry_item_impl(
                result,
                is_entry_point,
                target,
                loader,
                EntryPathSource::Resolver,
                None,
            )
        }

        /// `key_loader`: the key of a dev server module that has one (see `ModuleMap`).
        fn enqueue_entry_item_impl(
            &mut self,
            result: &_resolver::Result<'_>,
            is_entry_point: bool,
            target: options::Target,
            loader: Option<Loader>,
            path_source: EntryPathSource,
            key_loader: Option<Loader>,
        ) -> Result<Option<IndexInt>, Error> {
            let path = result.path_const().expect(
                "resolve_entry_point rejects disabled results and FileMap results have a path",
            );

            // The path of a file in memory is its key in `files`, as the caller wrote it.
            if path_source == EntryPathSource::Resolver
                && !self.file_map.is_some_and(|files| files.contains(path.text))
            {
                path.assert_file_path_is_absolute();
            }
            // borrowck: get-then-put instead of a single get-or-put.
            if self
                .path_to_source_index_map(target)
                .get_keyed(path, key_loader)
                .is_some()
            {
                return Ok(None);
            }
            self.increment_scan_counter();
            let source_index = Index::source(self.graph.input_files.len() as u32);

            let loader = self.requested_file_loader(path, loader);

            let path = self.dev_server_module_path(path, target, key_loader)?;
            path.assert_pretty_is_valid();
            self.path_to_source_index_map(target)
                .put_keyed(&path, key_loader, source_index.get());
            let _ = self.graph.ast.append(JSAst::empty_in(self.graph.heap)); // OOM/capacity: fire-and-forget

            let side_effects = result.primary_side_effects_data;
            self.graph.input_files.append(crate::Graph::InputFile {
                source: bun_ast::Source {
                    path,
                    contents: std::borrow::Cow::Borrowed(&b""[..]),
                    index: bun_ast::Index(source_index.get()),
                    ..Default::default()
                },
                loader,
                side_effects,
                key_loader,
                ..Default::default()
            })?;
            self.graph.has_any_key_loaders |= key_loader.is_some();
            let mut task = Box::new(ParseTask::init(result, path, source_index, self));
            task.loader = Some(loader);
            task.is_entry_point = is_entry_point;
            task.known_target = target;
            task.jsx.development = self
                .transpiler_for_target(target)
                .options
                .forced_jsx_development();

            // Handle onLoad plugins as entry points
            if let Some(task) = self.enqueue_on_load_plugin_if_needed(task, key_loader) {
                if loader.should_copy_for_bundling() {
                    let additional_files: &mut bun_alloc::AstVec<crate::AdditionalFile> =
                        &mut self.graph.input_files.items_additional_files_mut()
                            [source_index.get() as usize];
                    additional_files
                        .push(crate::AdditionalFile::SourceIndex(task.source_index.get()));
                    self.graph.input_files.items_side_effects_mut()[source_index.get() as usize] =
                        bun_ast::SideEffects::NoSideEffectsPureData;
                    self.graph.estimated_file_loader_count += 1;
                }

                self.graph.pool().schedule(task);
            }

            self.graph
                .entry_points
                .push(bun_ast::Index::init(source_index.get()));

            Ok(Some(source_index.get()))
        }

        /// `heap` is not freed when the BundleV2 drops
        pub fn init(
            transpiler: &'a mut Transpiler<'a>,
            bake_options: Option<BakeOptions<'a>>,
            alloc: &bun_alloc::Arena,
            event_loop: &'a bun_event_loop::AnyEventLoop,
            thread_pool: Option<&'a ThreadPoolLib>,
            heap: &'a ThreadLocalArena,
        ) -> Box<BundleV2<'a>> {
            let this = Self::init_without_starting_threads(
                transpiler,
                bake_options,
                alloc,
                event_loop,
                thread_pool,
                heap,
            );
            this.graph.pool().start();
            this
        }

        /// Like `init`, for a bundle that may have nothing to parse: the pool starts each thread when there is a task for it.
        pub fn init_without_starting_threads(
            transpiler: &'a mut Transpiler<'a>,
            bake_options: Option<BakeOptions<'a>>,
            _alloc: &bun_alloc::Arena,
            event_loop: &'a bun_event_loop::AnyEventLoop,
            thread_pool: Option<&'a ThreadPoolLib>,
            heap: &'a ThreadLocalArena,
        ) -> Box<BundleV2<'a>> {
            // The Box is heap-owned and dropped by the caller.
            transpiler.options.mark_builtins_as_external =
                transpiler.options.target.is_bun() || transpiler.options.target == Target::Node;
            transpiler.resolver.opts.mark_builtins_as_external =
                transpiler.options.target.is_bun() || transpiler.options.target == Target::Node;

            let mut this = Box::new(BundleV2 {
                transpiler,
                target_transpilers: Default::default(),
                framework: None,
                graph: Graph::new(heap, ThreadPool::init(thread_pool)),
                r#loop: event_loop,
                has_any_css_locals: Default::default(),
                bytecode_order: None,
                line_offset_wait_group: Default::default(),
                quoted_contents_wait_group: Default::default(),
                bun_watcher: None,
                plugins: None,
                completion: None,
                js_poster: event_loop.js_poster(),
                plugin_context: bun_event_loop::ContextId::NONE,
                dev_server: None,
                file_map: None,
                source_code_length: 0,
                thread_lock: bun_core::ThreadLock::init_locked(),
                late_resolve_queue: ResolveQueue::default(),
                records_at_plugins: ArrayHashMap::new(),
                resolve_dirs_from_plugins: ArrayHashMap::new(),
                globs_at_plugins: Vec::new(),
                imports_of_copies: Vec::new(),
                data_of_on_load: Default::default(),
                plugin_data: Default::default(),
                free_list: Vec::new(),
                unique_key: 0,
                dynamic_import_entry_points: ArrayHashMap::new(),
                finalizers: Vec::new(),
                drain_defer_task: DeferredBatchTask::default(),
                has_any_top_level_await_modules: false,
                requested_exports: Vec::new(),
            });
            if let Some(bo) = bake_options {
                debug_assert_eq!(
                    bo.ssr_transpiler.is_some(),
                    (bo.framework.server_components.as_ref())
                        .is_some_and(|sc| sc.separate_ssr_graph)
                );
                debug_assert!(
                    !this.transpiler.options.server_components
                        || core::iter::once(&bo.client_transpiler)
                            .chain(&bo.ssr_transpiler)
                            .all(|other| other.options.server_components)
                );
                this.target_transpilers = super::TargetTranspilers {
                    client: Some(super::ClientTranspiler::Borrowed(bo.client_transpiler)),
                    ssr: bo.ssr_transpiler,
                };
                this.framework = Some(bo.framework);
                this.plugins = bo.plugins;
                if let Some(plugins) = this.plugins() {
                    plugins.freeze_filters();
                }
            }

            // Bake forbids tree-shaking since every export must always exist in
            // case a future module starts depending on it.
            let tree_shaking = this.transpiler.options.tree_shaking_override
                != options::TreeShaking::Never
                && this.transpiler.options.output_format != options::Format::InternalBakeDev;
            this.transpiler.options.tree_shaking = tree_shaking;
            this.transpiler.resolver.opts.tree_shaking = tree_shaking;

            // Cross-chunk imports/exports are only generated for ESM (see
            // computeCrossChunkDependencies). Reject other formats up front
            // rather than panicking later. Matches esbuild.
            if this.transpiler.options.code_splitting
                && this.transpiler.options.output_format != options::Format::Esm
            {
                this.transpiler.log().add_error(
                    None,
                    bun_ast::Loc::EMPTY,
                    "Code splitting is currently only supported when format is set to \"esm\"",
                );
            }

            // Read now, once and in full (a pipe will do): a path that is wrong fails the build here, before anything
            // is parsed, not after the link.
            if this.transpiler.options.bytecode
                && this.transpiler.options.compile_mode.is_executable()
            {
                let paths = this
                    .transpiler
                    .options
                    .bytecode_order
                    .iter()
                    .map(|path| &path[..]);
                match crate::bytecode_order::BytecodeOrder::load(paths) {
                    Ok((order, without_hints)) => {
                        for (path, unusable) in without_hints {
                            this.transpiler.log().add_warning_fmt(
                                None,
                                bun_ast::Loc::EMPTY,
                                format_args!(
                                    "the bytecode order file {} {}",
                                    bstr::BStr::new(path),
                                    unusable.why()
                                ),
                            );
                        }
                        this.bytecode_order = order;
                    }
                    Err((path, err)) => {
                        this.transpiler.log().add_error_fmt(
                            None,
                            bun_ast::Loc::EMPTY,
                            format_args!(
                                "cannot read the bytecode order file {}: {}",
                                bstr::BStr::new(path),
                                err
                            ),
                        );
                    }
                }
            }

            this
        }

        pub(crate) fn arena(&self) -> &'a bun_alloc::Arena {
            self.graph.heap
        }

        pub(crate) fn increment_scan_counter(&mut self) {
            self.thread_lock.assert_locked();
            self.graph.pending_items += 1;
            bun_core::scoped_log!(
                scan_counter,
                ".pending_items + 1 = {}",
                self.graph.pending_items
            );
        }

        pub(crate) fn decrement_scan_counter(&mut self) {
            self.thread_lock.assert_locked();
            debug_assert!(self.graph.pending_items > 0);
            self.graph.pending_items -= 1;
            bun_core::scoped_log!(
                scan_counter,
                ".pending_items - 1 = {}",
                self.graph.pending_items
            );
            self.on_after_decrement_scan_counter();
        }

        #[inline(never)]
        pub(crate) fn on_after_decrement_scan_counter(&mut self) {
            bun_removable_features::removable_definition!(
                Bundler,
                Self::on_after_decrement_scan_counter
            );
            if let Some(dev) = self.dev_server
                && self.is_done()
            {
                dev.finish_async_bundle(self).expect("oom");
            }
        }

        // A const-generic enum param with variant-dependent data cannot be
        // expressed on stable Rust, so this is split into three monomorphic fns.
        pub(crate) fn enqueue_entry_points_normal<P: AsRef<[u8]>>(
            &mut self,
            data: &[P],
        ) -> Result<(), Error> {
            self.enqueue_entry_points_common()?;
            // (variant != .dev_server)
            self.reserve_source_indexes_for_bake()?;

            // Setup entry points
            let num_entry_points = data.len();
            self.graph.entry_points.reserve(num_entry_points);
            self.graph
                .input_files
                .ensure_unused_capacity(num_entry_points)?;

            for entry_point in data {
                let entry_point: &[u8] = entry_point.as_ref();
                if self.enqueue_entry_point_on_resolve_plugin_if_needed(
                    entry_point,
                    self.transpiler.options.target,
                    None,
                    None,
                    Some(self.graph.entry_points.len()),
                ) {
                    // The entry point keeps its place in the order of the request until the answer lands.
                    let slot = self.graph.entry_points.len();
                    let files = crate::entry_point_globs::expand_one(
                        entry_point,
                        self.file_map,
                        bun_glob::walk::Globstar::StopsAtSymlinks,
                    );
                    let end = slot + files.as_ref().map_or(1, Vec::len);
                    self.graph.entry_points.resize(end, bun_ast::Index::INVALID);
                    if let Some(files) = files {
                        self.globs_at_plugins.push((slot as u32, files));
                    }
                    continue;
                }

                let _ = self.enqueue_unmatched_entry_point(entry_point)?;
            }
            Ok(())
        }

        #[optimize(size)]
        fn enqueue_declined_entry_point(&mut self, entry_point: &[u8], slot: u32) {
            if let Some(glob) = self.globs_at_plugins.iter().position(|it| it.0 == slot) {
                let (_, files) = self.globs_at_plugins.swap_remove(glob);
                for (file, slot) in files.iter().zip(slot..) {
                    if !self.enqueue_entry_point_on_resolve_plugin_if_needed(
                        file,
                        self.transpiler.options.target,
                        None,
                        None,
                        Some(slot as usize),
                    ) {
                        self.enqueue_declined_entry_point(file, slot);
                    }
                }
                return;
            }
            match self.enqueue_unmatched_entry_point(entry_point) {
                Ok(EntryPointModule::New) => {
                    if let Some(source_index) = self.graph.entry_points.pop() {
                        self.set_entry_point(slot, source_index);
                    }
                }
                Ok(EntryPointModule::Existing(index)) => {
                    let entry_points = &mut self.graph.entry_points;
                    match entry_points.iter().position(|it| it.get() == index) {
                        // It is listed twice. The first place counts, whichever answer came first.
                        Some(at) => entry_points.swap(at, at.min(slot as usize)),
                        // An import made the module first. It is an entry point too.
                        None => self.set_existing_entry_point(slot, index),
                    }
                }
                _ => {}
            }
        }

        /// An entry point that no onResolve plugin resolves.
        fn enqueue_unmatched_entry_point(
            &mut self,
            entry_point: &[u8],
        ) -> Result<EntryPointModule, Error> {
            // Check FileMap first for in-memory entry points
            if let Some(file_map) = self.file_map {
                if let Some(mut file_map_result) = file_map.resolve(
                    self.arena(),
                    b"",
                    None,
                    entry_point,
                    ImportKind::EntryPointBuild,
                ) {
                    let target = match file_map_result.path_const() {
                        Some(path) => self.target_of_entry_point(path),
                        None => self.transpiler.options.target,
                    };
                    (self.transpiler_for_target(target))
                        .configure_virtual_module(&mut file_map_result);
                    return self.enqueue_entry_point_module(&file_map_result, target);
                }
            }

            let dot_slash = OnceCell::new();
            let resolved = match self.transpiler.resolve_entry_point(entry_point, &dot_slash) {
                Ok(r) => r,
                Err(_) => return Ok(EntryPointModule::None),
            };

            let target = match resolved.path_const() {
                Some(path) => self.target_of_entry_point(path),
                None => self.transpiler.options.target,
            };
            self.enqueue_entry_point_module(&resolved, target)
        }

        fn enqueue_entry_point_module(
            &mut self,
            resolved: &_resolver::Result<'_>,
            target: options::Target,
        ) -> Result<EntryPointModule, Error> {
            if self
                .enqueue_entry_item(resolved, true, target, None)?
                .is_some()
            {
                return Ok(EntryPointModule::New);
            }
            let existing = match resolved.path_const() {
                Some(path) => self.path_to_source_index_map(target).get_path(path),
                None => None,
            };
            Ok(existing.map_or(EntryPointModule::None, EntryPointModule::Existing))
        }

        /// An HTML entry point is a page for the browser, also when the build is for a server.
        fn target_of_entry_point(&mut self, path: &Fs::Path) -> options::Target {
            let main_target = self.transpiler.options.target;
            if main_target.is_server_side()
                && path.loader(&self.transpiler.options.loaders) == Some(Loader::Html)
            {
                self.ensure_client_transpiler();
                return Target::Browser;
            }
            main_target
        }

        /// An onLoad plugin made something else of an HTML entry point: it is no page. See `target_of_entry_point`.
        fn build_entry_point_for_main_target(&mut self, task: &mut ParseTask<'_>) {
            let main_target = self.transpiler.options.target;
            if !task.is_entry_point
                || self.framework.is_some()
                || self.dev_server.is_some()
                || task.known_target != Target::Browser
                || !main_target.is_server_side()
                || task.path.loader(&self.transpiler.options.loaders) != Some(Loader::Html)
            {
                return;
            }
            let source_index = task.source_index.get();
            let path = self.graph.input_files.items_source()[source_index as usize].path;
            // A server file imports the page: its manifest needs the page in the browser graph.
            if self
                .path_to_source_index_map(main_target)
                .get_path(&path)
                .is_some()
            {
                return;
            }
            self.path_to_source_index_map(Target::Browser)
                .remove_path(&path);
            self.path_to_source_index_map(main_target)
                .put_path(&path, source_index);
            task.known_target = main_target;
        }

        /// Puts the module of a plugin-routed entry point in the place held for it, or at the end of the list.
        fn set_entry_point(&mut self, slot: u32, source_index: bun_ast::Index) {
            match self.graph.entry_points.get_mut(slot as usize) {
                Some(held) => *held = source_index,
                None => self.graph.entry_points.push(source_index),
            }
        }

        /// The module of a plugin-routed entry point, which an import made first. It can be a barrel
        /// with re-exports that no import asked for.
        fn set_existing_entry_point(&mut self, slot: u32, source_index: IndexInt) {
            self.set_entry_point(slot, bun_ast::Index::init(source_index));
            barrel_imports::request_every_export(self, source_index);
            self.schedule_barrel_imports_after_plugin_resolve(source_index);
        }

        /// An onResolve callback named the module of an entry point: `answer` holds its path.
        fn enqueue_answered_entry_point(
            &mut self,
            record: &jsc_api::JSBundler::MiniImportRecord<'a>,
            answer: &_resolver::Result<'a>,
        ) {
            let path = answer.path_pair.primary;
            let target = if self.framework.is_none() {
                self.target_of_entry_point(&path)
            } else {
                record.original_target
            };
            // A file that a plugin resolved the record to instead keeps its own loader and has no key.
            let same_file = path.text == record.specifier;
            let loader = record.loader.filter(|_| same_file);
            let key_loader = record.key_loader.filter(|_| same_file);
            let mut made_by_import = false;
            let source_index = match self.enqueue_entry_item_impl(
                answer,
                true,
                target,
                loader,
                EntryPathSource::OnResolvePlugin,
                key_loader,
            ) {
                Ok(Some(source_index)) => {
                    // It takes the place held for it, not the end of the list.
                    self.graph.entry_points.pop();
                    source_index
                }
                // An import made the module first. It is an entry point too.
                Ok(None) => match self
                    .path_to_source_index_map(target)
                    .get_keyed(&path, key_loader)
                {
                    Some(source_index) => {
                        made_by_import = true;
                        source_index
                    }
                    None => return,
                },
                Err(_) => return,
            };
            if !self
                .graph
                .entry_points
                .iter()
                .any(|entry_point| entry_point.get() == source_index)
            {
                let slot = record.import_record_index;
                if made_by_import {
                    self.set_existing_entry_point(slot, source_index);
                } else {
                    self.set_entry_point(slot, bun_ast::Index::init(source_index));
                }
            }
            // The name the entry point was asked for by names its output file.
            self.graph
                .entry_point_original_names
                .put(source_index, record.specifier);
        }

        pub(crate) fn enqueue_entry_points_dev_server(
            &mut self,
            dev_server: dispatch::DevServerHandle,
            files: &bake_types::EntryPointList,
            css_data: &mut ArrayHashMap<Index, CssEntryPointMeta>,
        ) -> Result<(), Error> {
            self.enqueue_entry_points_common()?;

            let num_entry_points = files.set.count() + files.keyed.len();
            self.graph.entry_points.reserve(num_entry_points);
            self.graph
                .input_files
                .ensure_unused_capacity(num_entry_points)?;

            debug_assert_eq!(files.set.keys().len(), files.set.values().len());
            let bare = (files.set.keys().iter())
                .zip(files.set.values())
                .map(|(abs_path, flags)| (&**abs_path, None::<Loader>, *flags));
            let keyed =
                (files.keyed.iter()).map(|entry| (&*entry.path, Some(entry.loader), entry.flags));
            for (abs_path, key_loader, flags) in bare.chain(keyed) {
                let server_target = self.transpiler.options.target;
                // A module with a key loader is built by that loader in each graph.
                let client_loader = key_loader.or(flags.html().then_some(Loader::Html));

                struct TargetCheck {
                    should_dispatch: bool,
                    target: options::Target,
                    loader: Option<Loader>,
                }
                let targets_to_check = [
                    TargetCheck {
                        should_dispatch: flags.client(),
                        target: Target::Browser,
                        loader: client_loader,
                    },
                    TargetCheck {
                        should_dispatch: flags.server(),
                        target: server_target,
                        loader: key_loader,
                    },
                    TargetCheck {
                        should_dispatch: flags.ssr(),
                        target: Target::ServerComponentsSsr,
                        loader: key_loader,
                    },
                ];

                let mut any_plugin_matched = false;
                for target_info in &targets_to_check {
                    if target_info.should_dispatch {
                        if self.enqueue_entry_point_on_resolve_plugin_if_needed(
                            abs_path,
                            target_info.target,
                            target_info.loader,
                            key_loader,
                            None,
                        ) {
                            any_plugin_matched = true;
                        }
                    }
                }

                if any_plugin_matched {
                    continue;
                }

                // Fall back to normal resolution if no plugins matched
                let dot_slash = OnceCell::new();
                // Ensure we have the proper conditions set for client-side entrypoints.
                let transpiler = if flags.client() && !flags.server() && !flags.ssr() {
                    self.transpiler_for_target(Target::Browser)
                } else {
                    &mut *self.transpiler
                };
                let resolved = match transpiler.resolve_entry_point(abs_path, &dot_slash) {
                    Ok(r) => r,
                    Err(err) => {
                        let log = transpiler.log();
                        dev_server
                            .handle_parse_task_failure(
                                err,
                                if flags.client() {
                                    bake::Graph::Client
                                } else {
                                    bake::Graph::Server
                                },
                                abs_path,
                                key_loader,
                                log,
                                std::ptr::from_mut(self),
                            )
                            .expect("oom");
                        log.reset();
                        continue;
                    }
                };

                if flags.client() {
                    'brk: {
                        let Some(source_index) = self.enqueue_entry_item_impl(
                            &resolved,
                            true,
                            Target::Browser,
                            client_loader,
                            EntryPathSource::Resolver,
                            key_loader,
                        )?
                        else {
                            break 'brk;
                        };
                        if flags.css() {
                            css_data.put_no_clobber(
                                Index::init(source_index),
                                CssEntryPointMeta {
                                    imported_on_server: false,
                                },
                            );
                        }
                    }
                }
                if flags.server() {
                    let _ = self.enqueue_entry_item_impl(
                        &resolved,
                        true,
                        self.transpiler.options.target,
                        key_loader,
                        EntryPathSource::Resolver,
                        key_loader,
                    )?;
                }
                if flags.ssr() {
                    let _ = self.enqueue_entry_item_impl(
                        &resolved,
                        true,
                        Target::ServerComponentsSsr,
                        key_loader,
                        EntryPathSource::Resolver,
                        key_loader,
                    )?;
                }
            }
            Ok(())
        }

        pub(crate) fn enqueue_entry_points_bake_production(
            &mut self,
            data: &bake_types::production::EntryPointMap,
        ) -> Result<(), Error> {
            self.enqueue_entry_points_common()?;
            self.reserve_source_indexes_for_bake()?;

            let num_entry_points = data.files.count();
            self.graph.entry_points.reserve(num_entry_points);
            self.graph
                .input_files
                .ensure_unused_capacity(num_entry_points)?;

            for key in data.files.keys() {
                let abs_path = &*key.abs_path;
                let target = match key.side {
                    bake::Side::Client => Target::Browser,
                    bake::Side::Server => self.transpiler.options.target,
                };

                if self.enqueue_entry_point_on_resolve_plugin_if_needed(
                    abs_path, target, None, None, None,
                ) {
                    continue;
                }

                // no plugins matched
                let dot_slash = OnceCell::new();
                let resolved = match self.transpiler.resolve_entry_point(abs_path, &dot_slash) {
                    Ok(r) => r,
                    Err(_) => continue,
                };

                // TODO: wrap client files so the exports arent preserved.
                let Some(_) = self.enqueue_entry_item(&resolved, true, target, None)? else {
                    continue;
                };
            }
            Ok(())
        }

        /// Common prelude shared by all enqueue_entry_points_* variants: add the runtime task.
        fn enqueue_entry_points_common(&mut self) -> Result<(), Error> {
            // Add the runtime
            let rt = ParseTask::get_runtime_source(
                self.transpiler.options.target,
                self.transpiler.options.output_format,
            );
            self.graph.input_files.append(crate::Graph::InputFile {
                source: rt.source,
                loader: Loader::Js,
                side_effects: bun_ast::SideEffects::NoSideEffectsPureData,
                ..Default::default()
            })?;

            // try this.graph.entry_points.append(arena, Index.runtime);
            let _ = self.graph.ast.append(JSAst::empty_in(self.graph.heap)); // OOM/capacity: fire-and-forget
            self.path_to_source_index_map(self.transpiler.options.target)
                .put(&b"bun:wrap"[..], Index::RUNTIME.get());
            let mut runtime_parse_task = Box::new(rt.parse_task);
            runtime_parse_task.ctx = Some(bun_ptr::ParentRef::from_ref_mut(self));
            runtime_parse_task.loader = Some(Loader::Js);
            self.increment_scan_counter();
            self.graph.pool().schedule(runtime_parse_task);
            Ok(())
        }

        pub(crate) fn create_linker_graph(&mut self) -> Result<LinkerGraph<'a>, Error> {
            let _trace = crate::perf::trace("Bundler.cloneAST");
            Ok(self.linker_graph_of(self.graph.ast.clone()?))
        }

        /// Saves the copy of `create_linker_graph`, and can leave `graph.ast` empty.
        fn take_linker_graph(&mut self) -> Result<LinkerGraph<'a>, Error> {
            // `source_map_comment` and `StaticRouteVisitor` read `graph.ast` during the link.
            if self.transpiler.options.output.input_sourcemaps || self.framework.is_some() {
                return self.create_linker_graph();
            }
            let ast = core::mem::take(&mut self.graph.ast);
            Ok(self.linker_graph_of(ast))
        }

        #[inline(never)]
        fn linker_graph_of(
            &self,
            ast: bun_collections::MultiArrayList<JSAst<'a>>,
        ) -> LinkerGraph<'a> {
            let mut linker_graph = LinkerGraph::new(self.graph.heap);
            linker_graph.ast = ast;

            for module_scope in linker_graph.ast.items_module_scope_mut() {
                if FeatureFlags::HELP_CATCH_MEMORY_ISSUES {
                    /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */
                }

                module_scope.generated = module_scope.generated.clone();
            }

            // Some parts of the AST are owned by worker allocators at this point.
            // Transfer ownership to the graph heap.
            linker_graph.take_ast_ownership();
            linker_graph
        }

        /// This generates the two asts for 'bun:bake/client' and 'bun:bake/server'. Both are generated
        /// at the same time in one pass over the SCB list.
        pub(crate) fn process_server_component_manifest_files(&mut self) -> Result<(), AllocError> {
            // If a server components is not configured, do nothing
            let Some(fw) = &self.framework else {
                return Ok(());
            };
            let Some(sc) = &fw.server_components else {
                return Ok(());
            };

            if !self.graph.kit_referenced_server_data && !self.graph.kit_referenced_client_data {
                return Ok(());
            }

            let alloc = self.arena();

            let hmr = self.transpiler.options.hot_module_reloading;
            let mut server = AstBuilder::init(alloc, &bake::SERVER_VIRTUAL_SOURCE, hmr)?;
            let mut client = AstBuilder::init(alloc, &bake::CLIENT_VIRTUAL_SOURCE, hmr)?;

            let mut server_manifest_props: Vec<G::Property> = Vec::new();
            let mut client_manifest_props: Vec<G::Property> = Vec::new();

            let scbs = &self.graph.server_component_boundaries.list;
            let named_exports_array = self.graph.ast.items_named_exports();

            let id_string = server.new_expr(E::EString {
                data: b"id".into(),
                ..Default::default()
            });
            let name_string = server.new_expr(E::EString {
                data: b"name".into(),
                ..Default::default()
            });
            let chunks_string = server.new_expr(E::EString {
                data: b"chunks".into(),
                ..Default::default()
            });
            let specifier_string = server.new_expr(E::EString {
                data: b"specifier".into(),
                ..Default::default()
            });
            let empty_array = server.new_expr(E::Array::default());

            for ((r#use, source_id), ssr_index) in scbs
                .items_use_directive()
                .iter()
                .zip(scbs.items_source_index().iter())
                .zip(scbs.items_ssr_source_index().iter())
            {
                if *r#use == bun_ast::UseDirective::Client {
                    // TODO: this file is being generated far too early. we
                    // don't know which exports are dead and which exports are
                    // live. Tree-shaking figures that out. However, tree-shaking
                    // happens after import binding, which would require this ast.
                    //
                    // The plan: change this to generate a stub ast which only has
                    // `export const serverManifest = undefined;`, and then
                    // re-generate this file later with the properly decided
                    // manifest. However, I will probably reconsider how this
                    // manifest is being generated when I write the whole
                    // "production build" part of Bake.

                    let keys = named_exports_array[*source_id as usize].keys();
                    let mut client_manifest_items: Box<[G::Property]> =
                        vec![G::Property::default(); keys.len()].into();

                    if !sc.separate_ssr_graph {
                        bun_core::todo_panic!("separate_ssr_graph=false");
                    }

                    let client_path = server.new_expr(E::EString {
                        data: bun_ast::StoreStr::new(
                            alloc.alloc_slice_copy(
                                format!(
                                    "{}",
                                    chunk::UniqueKey {
                                        prefix: self.unique_key,
                                        kind: chunk::QueryKind::Scb,
                                        index: *source_id
                                    }
                                )
                                .as_bytes(),
                            ),
                        ),
                        ..Default::default()
                    });
                    let ssr_path = server.new_expr(E::EString {
                        data: bun_ast::StoreStr::new(
                            alloc.alloc_slice_copy(
                                format!(
                                    "{}",
                                    chunk::UniqueKey {
                                        prefix: self.unique_key,
                                        kind: chunk::QueryKind::Scb,
                                        index: *ssr_index
                                    }
                                )
                                .as_bytes(),
                            ),
                        ),
                        ..Default::default()
                    });

                    debug_assert_eq!(keys.len(), client_manifest_items.len());
                    for (export_name_string, client_item) in
                        keys.iter().zip(client_manifest_items.iter_mut())
                    {
                        let server_key_string = bun_ast::StoreStr::new(
                            alloc.alloc_slice_copy(
                                format!(
                                    "{}#{}",
                                    chunk::UniqueKey {
                                        prefix: self.unique_key,
                                        kind: chunk::QueryKind::Scb,
                                        index: *source_id
                                    },
                                    bstr::BStr::new(export_name_string),
                                )
                                .as_bytes(),
                            ),
                        );
                        let export_name = server.new_expr(E::EString {
                            data: bun_ast::StoreStr::new(export_name_string),
                            ..Default::default()
                        });

                        // write dependencies on the underlying module, not the proxy
                        server_manifest_props.push(G::Property {
                            key: Some(server.new_expr(E::EString {
                                data: server_key_string,
                                ..Default::default()
                            })),
                            value: Some(server.new_expr(E::Object {
                                properties: bun_alloc::AstAlloc::vec_from_iter([
                                    G::Property {
                                        key: Some(id_string),
                                        value: Some(client_path),
                                        ..Default::default()
                                    },
                                    G::Property {
                                        key: Some(name_string),
                                        value: Some(export_name),
                                        ..Default::default()
                                    },
                                    G::Property {
                                        key: Some(chunks_string),
                                        value: Some(empty_array),
                                        ..Default::default()
                                    },
                                ]),
                                ..Default::default()
                            })),
                            ..Default::default()
                        });
                        *client_item = G::Property {
                            key: Some(export_name),
                            value: Some(server.new_expr(E::Object {
                                properties: bun_alloc::AstAlloc::vec_from_iter([
                                    G::Property {
                                        key: Some(name_string),
                                        value: Some(export_name),
                                        ..Default::default()
                                    },
                                    G::Property {
                                        key: Some(specifier_string),
                                        value: Some(ssr_path),
                                        ..Default::default()
                                    },
                                ]),
                                ..Default::default()
                            })),
                            ..Default::default()
                        };
                    }

                    client_manifest_props.push(G::Property {
                        key: Some(client_path),
                        value: Some(server.new_expr(E::Object {
                            properties: bun_alloc::AstAlloc::vec_from_iter(client_manifest_items),
                            ..Default::default()
                        })),
                        ..Default::default()
                    });
                } else {
                    bun_core::todo_panic!("\"use server\"");
                }
            }

            let server_manifest_ref =
                server.new_symbol(bun_ast::symbol::Kind::Other, b"serverManifest")?;
            let server_manifest_value = server.new_expr(E::Object {
                properties: bun_alloc::AstAlloc::vec_from_iter(server_manifest_props),
                ..Default::default()
            });
            server.append_stmt(S::Local {
                kind: bun_ast::s::Kind::KConst,
                decls: bun_alloc::AstAlloc::vec_from_iter([G::Decl {
                    binding: Binding::alloc(
                        alloc,
                        bun_ast::b::Identifier {
                            r#ref: server_manifest_ref,
                        },
                        bun_ast::Loc::EMPTY,
                    ),
                    value: Some(server_manifest_value),
                }]),
                is_export: true,
                ..Default::default()
            });
            let ssr_manifest_ref =
                server.new_symbol(bun_ast::symbol::Kind::Other, b"ssrManifest")?;
            let ssr_manifest_value = server.new_expr(E::Object {
                properties: bun_alloc::AstAlloc::vec_from_iter(client_manifest_props),
                ..Default::default()
            });
            server.append_stmt(S::Local {
                kind: bun_ast::s::Kind::KConst,
                decls: bun_alloc::AstAlloc::vec_from_iter([G::Decl {
                    binding: Binding::alloc(
                        alloc,
                        bun_ast::b::Identifier {
                            r#ref: ssr_manifest_ref,
                        },
                        bun_ast::Loc::EMPTY,
                    ),
                    value: Some(ssr_manifest_value),
                }]),
                is_export: true,
                ..Default::default()
            });

            let server_ast: JSAst = server.to_bundled_ast(Target::Bun)?;
            let client_ast: JSAst = client.to_bundled_ast(Target::Browser)?;
            self.graph
                .ast
                .set(Index::BAKE_SERVER_DATA.get() as usize, server_ast);
            self.graph
                .ast
                .set(Index::BAKE_CLIENT_DATA.get() as usize, client_ast);
            Ok(())
        }

        pub(crate) fn enqueue_parse_task2(
            &mut self,
            source: &mut bun_ast::Source<'a>,
            loader: Loader,
            known_target: options::Target,
            module_type: options::ModuleType,
            tsconfig_options: parse_task::TsconfigOptions,
            key_loader: Option<Loader>,
        ) -> Result<IndexInt, AllocError> {
            let source_index = Index::init(u32::try_from(self.graph.ast.len()).expect("int cast"));
            let _ = self.graph.ast.append(JSAst::empty_in(self.graph.heap)); // OOM/capacity: fire-and-forget

            // `pretty`/`namespace` MUST
            // be preserved here (the SCB `separate_ssr_graph=false` caller passes a
            // source whose path went through `path_with_pretty_initialized`, and
            // `ParseTask::run` builds the `Source` from `task.path` then swaps it
            // back into `input_files`, so dropping `pretty` would surface the
            // absolute path as the dev-server module key).
            let task_path = source.path;
            let contents: &'a [u8] = match &source.contents {
                std::borrow::Cow::Borrowed(contents) => contents,
                std::borrow::Cow::Owned(contents) => self.arena().alloc_slice_copy(contents),
            };
            self.graph.input_files.append(crate::Graph::InputFile {
                source: core::mem::take(source),
                loader,
                side_effects: loader.side_effects(),
                // Outside the dev server a key on the row of a copy changes the paths in the output
                // (`disambiguate_pretty_paths`).
                key_loader: key_loader.filter(|_| self.dev_server.is_some()),
                ..Default::default()
            })?;
            let mut jsx = tsconfig_options.jsx;
            jsx.development = self
                .transpiler_for_target(known_target)
                .options
                .forced_jsx_development();
            let task = Box::new(ParseTask {
                ctx: Some(bun_ptr::ParentRef::from_ref_mut(self)),
                path: task_path,
                contents_or_fd: parse_task::ContentsOrFd::Contents(contents),
                side_effects: bun_ast::SideEffects::HasSideEffects,
                jsx,
                source_index: bun_ast::Index::init(source_index.get()),
                module_type,
                ts_config: tsconfig_options.ts_config,
                package_version: bun_ast::StoreStr::EMPTY,
                loader: Some(loader),
                known_target,
                ..Default::default()
            });

            self.increment_scan_counter();

            // Handle onLoad plugins
            if let Some(task) = self.enqueue_on_load_plugin_if_needed(task, key_loader) {
                if loader.should_copy_for_bundling() {
                    let additional_files: &mut bun_alloc::AstVec<crate::AdditionalFile> =
                        &mut self.graph.input_files.items_additional_files_mut()
                            [source_index.get() as usize];
                    additional_files.push(crate::AdditionalFile::SourceIndex(source_index.get()));
                    self.graph.input_files.items_side_effects_mut()[source_index.get() as usize] =
                        bun_ast::SideEffects::NoSideEffectsPureData;
                    self.graph.estimated_file_loader_count += 1;
                }

                self.graph.pool().schedule(task);
            }
            Ok(source_index.get())
        }

        /// Enqueue a ServerComponentParseTask.
        /// `source_without_index` is copied and assigned a new source index. That index is returned.
        pub(crate) fn enqueue_server_component_generated_file(
            &mut self,
            data: crate::ServerComponentParseTask::Data<'a>,
            source_without_index: bun_ast::Source<'a>,
            key_loader: Option<Loader>,
        ) -> Result<IndexInt, AllocError> {
            let mut new_source = source_without_index;
            let source_index = u32::try_from(self.graph.input_files.len()).expect("int cast");
            new_source.index = bun_ast::Index(source_index);
            // `bun_ast::Source: !Clone` — manually dup the (all-Clone) fields.
            let task_source = bun_ast::Source {
                path: new_source.path,
                contents: new_source.contents.clone(),
                identifier_name: new_source.identifier_name.clone(),
                index: new_source.index,
            };
            self.graph.input_files.append(crate::Graph::InputFile {
                source: new_source,
                loader: Loader::Js,
                side_effects: bun_ast::SideEffects::HasSideEffects,
                key_loader,
                ..Default::default()
            })?;
            let _ = self.graph.ast.append(JSAst::empty_in(self.graph.heap)); // OOM/capacity: fire-and-forget

            // The pool's callback takes the box back.
            let task = bun_core::heap::into_raw(Box::new(ServerComponentParseTask {
                data,
                ctx: Some(bun_ptr::ParentRef::from_ref_mut(self)),
                source: task_source,
                // `..Default::default()` supplies `task: ThreadPoolTask { callback: task_callback_wrap }`.
                ..Default::default()
            }));

            self.increment_scan_counter();

            // SAFETY: a field of the box above. The bundle waits for the task.
            let batch = unsafe { bun_threading::thread_pool::Batch::from(&raw mut (*task).task) };
            self.graph.pool().worker_pool().schedule(batch);

            Ok(source_index)
        }
    }

    pub struct DependenciesScannerResult<'r, 'a> {
        pub dependencies: bun_collections::StringSet,
        pub reachable_files: &'r [Index],
        pub bundle_v2: &'r mut BundleV2<'a>,
        pub linker_graph: &'r LinkerGraph<'a>,
    }

    impl<'a> BundleV2<'a> {
        pub(crate) fn get_all_dependencies<'r>(
            &'r mut self,
            linker_graph: &'r LinkerGraph<'a>,
            reachable_files: &'r [Index],
        ) -> DependenciesScannerResult<'r, 'a> {
            // Find all external dependencies from reachable files
            let mut external_deps = bun_collections::StringSet::new();

            let import_records = self.graph.ast.items_import_records();

            // Check for either node or bun builtins
            // We don't use the list from .bun because that includes third-party packages in some cases.
            let is_builtin = |specifier: &[u8]| {
                bun_resolve_builtins::HardcodedModule::Alias::has(
                    specifier,
                    Target::Node,
                    Default::default(),
                ) || specifier.starts_with(b"bun:")
                    || specifier == b"bun"
            };

            let sources = self.graph.input_files.items_source();

            for source_index in reachable_files {
                let records: &[ImportRecord] =
                    import_records[source_index.get() as usize].as_slice();
                // A package may import itself by name, which is not a dependency to install. The
                // resolver already read this directory while bundling, so this is a cache hit.
                let own_name: &[u8] = self
                    .transpiler
                    .resolver
                    .read_dir_info_ignore_error(
                        sources[source_index.get() as usize].path.source_dir(),
                    )
                    .and_then(|dir| dir.enclosing_package_json)
                    .map_or(&b""[..], |package_json| &*package_json.name);
                for record in records {
                    if !record.source_index.is_valid()
                        && record.tag == bun_ast::ImportRecordTag::None
                        && !record
                            .flags
                            .contains(bun_ast::ImportRecordFlags::IMPORTS_BUNDLED_SOURCE)
                    {
                        let path: &[u8] = record.path.text;
                        // Record the package name only: `lodash/debounce` is part of `lodash`.
                        if let Some(name) = bun_resolver::package_json::Package::parse_name(path)
                            && name != own_name
                            && !is_builtin(path)
                            && !is_builtin(name)
                            // An npm scope is never empty, so `@/x` can only be a tsconfig `paths`
                            // alias that matched nothing.
                            && !name.starts_with(b"@/")
                            && strings::is_npm_package_name_ignore_length(name)
                        {
                            external_deps.insert(name);
                        }
                    }
                }
            }
            DependenciesScannerResult {
                dependencies: external_deps,
                bundle_v2: self,
                linker_graph,
                reachable_files,
            }
        }

        pub fn generate_from_cli(
            transpiler: &'a mut Transpiler<'a>,
            alloc: &'a bun_alloc::Arena,
            event_loop: &'a bun_event_loop::AnyEventLoop,
            reachable_files_count: &mut usize,
            minify_duration: &mut u64,
            source_code_size: &mut u64,
            analyze: Option<
                impl FnOnce(&mut DependenciesScannerResult<'_, '_>) -> Result<(), Error>,
            >,
        ) -> Result<BuildResult, Error> {
            let entry_points = core::mem::take(&mut transpiler.options.entry_points);
            // The linker's `destination_dir` reads the first one.
            transpiler.options.entry_points = entry_points.iter().take(1).cloned().collect();
            let mut this = BundleV2::init(transpiler, None, alloc, event_loop, None, alloc);
            this.unique_key = generate_unique_key();
            this.bun_watcher
                .clone_from(&this.transpiler.resolver.watcher);

            if this.transpiler.log().has_errors() {
                return Err(crate::Error::BuildFailed);
            }

            this.enqueue_entry_points_normal(&entry_points)?;

            // Like `run_from_js_in_new_thread`: drain the pool, then report entry point errors.
            this.wait_for_parse();
            this.dump_pool_stats("parse");

            *minify_duration = (((bun_core::time::nano_timestamp() as i64)
                - (bun_core::start_time() as i64))
                / (bun_core::time::NS_PER_MS as i64)) as u64;
            *source_code_size = this.source_code_length as u64;

            if this.transpiler.log().has_errors() {
                return Err(crate::Error::BuildFailed);
            }
            this.fail_if_no_entry_points()?;
            this.type_check()?;

            this.scan_for_secondary_paths();
            this.bundle_source_phase_imports()?;
            this.disambiguate_pretty_paths();

            this.process_server_component_manifest_files()?;
            this.generate_js_stubs_for_css()?;

            let reachable_files = this.find_reachable_files()?;
            let css_source_indices = this.graph.input_files.items_css_source_index();
            *reachable_files_count = (reachable_files.iter())
                .filter(|file| !file.is_runtime())
                .filter(|file| css_source_indices[file.get() as usize].is_none())
                .count();

            let additional_output_files = this.process_files_to_copy(&reachable_files)?;

            this.add_server_component_boundaries_as_extra_entry_points();

            let mut linker_graph = match analyze {
                Some(_) => this.create_linker_graph()?,
                None => this.take_linker_graph()?,
            };
            linker_graph.additional_output_files = additional_output_files;

            let mut linker = LinkerContext::load(&this, linker_graph, &reachable_files)?;
            let mut chunks = linker.link(this.transpiler.log())?;
            this.dump_pool_stats("link");

            // Do this at the very end, after processing all the imports/exports so that we can follow exports as needed.
            if let Some(analyze) = analyze {
                drop(chunks);
                let linker_graph = linker.into_graph();
                analyze(&mut this.get_all_dependencies(&linker_graph, &reachable_files))?;
                return Ok(BuildResult {
                    output_files: Vec::new(),
                    metafile: None,
                    metafile_markdown: None,
                });
            }

            let output_files = crate::linker_context_mod::generate_chunks_in_parallel(
                &mut linker,
                this.transpiler.log(),
                &mut chunks,
            )?;
            this.dump_pool_stats("print");

            // Generate metafile if requested (the CLI build command writes the files)
            let metafile: Option<Box<[u8]>> = if linker.options.metafile {
                match crate::linker_context::metafile_builder::generate(&linker, &chunks) {
                    Ok(m) => Some(m),
                    Err(err) => {
                        bun_core::warn!("Failed to generate metafile: {}", err);
                        None
                    }
                }
            } else {
                None
            };

            drop((chunks, linker));
            this.graph.drop_css_rules();

            // Markdown is generated later by the CLI build command
            Ok(BuildResult {
                output_files,
                metafile,
                metafile_markdown: None,
            })
        }

        /// Build only the parse graph for the given entry points and return the
        /// BundleV2 instance. No linking or code generation is performed; this is
        /// used by `bun test --changed` to walk import records and compute which
        /// test entry points transitively depend on a given set of source files.
        ///
        /// The caller owns the returned BundleV2. Dupe anything needed out of
        /// the graph and then drop it — the
        /// AST columns (`Vec<Symbol>` / `Vec<Part>` / …) live on
        /// the global heap, not in `graph.heap`, so leaving the bundle alive is
        /// not a bounded arena leak. The
        /// worker pool is owned (created with `thread_pool: None`), so tearing
        /// it down does not touch the runtime VM's parse threads.
        pub fn scan_module_graph_from_cli(
            transpiler: &'a mut Transpiler<'a>,
            alloc: &'a bun_alloc::Arena,
            event_loop: &'a bun_event_loop::AnyEventLoop,
            entry_points: &[&[u8]],
        ) -> Result<Box<BundleV2<'a>>, Error> {
            let mut this = BundleV2::init(transpiler, None, alloc, event_loop, None, alloc);
            this.unique_key = generate_unique_key();

            if this.transpiler.log().has_errors() {
                return Err(crate::Error::BuildFailed);
            }

            // enqueueEntryPoints schedules the runtime task before any fallible
            // allocation. If a later allocation fails we must still drain the
            // pool so workers aren't left holding pointers into the caller's
            // stack-allocated Transpiler.
            if let Err(err) = this.enqueue_entry_points_normal(entry_points) {
                this.wait_for_parse();
                return Err(err);
            }

            // Even if entry point resolution produced errors we still wait for
            // all enqueued parse tasks to finish so the graph is consistent.
            this.wait_for_parse();

            Ok(this)
        }

        pub fn generate_from_bake_production_cli(
            entry_points: &bake_types::production::EntryPointMap,
            server_transpiler: &'a mut Transpiler<'a>,
            bake_options: BakeOptions<'a>,
            alloc: &'a bun_alloc::Arena,
            event_loop: &'a bun_event_loop::AnyEventLoop,
        ) -> Result<Vec<options::OutputFile>, Error> {
            let mut this = BundleV2::init(
                server_transpiler,
                Some(bake_options),
                alloc,
                event_loop,
                None,
                alloc,
            );
            this.unique_key = generate_unique_key();

            if this.transpiler.log().has_errors() {
                return Err(crate::Error::BuildFailed);
            }

            this.enqueue_entry_points_bake_production(entry_points)?;

            // Drain the pool, then report entry point errors (as `generate_from_cli` does).
            this.wait_for_parse();

            if this.transpiler.log().has_errors() {
                return Err(crate::Error::BuildFailed);
            }

            this.scan_for_secondary_paths();
            this.bundle_source_phase_imports()?;
            this.disambiguate_pretty_paths();

            this.process_server_component_manifest_files()?;
            this.generate_js_stubs_for_css()?;

            let reachable_files = this.find_reachable_files()?;

            let additional_output_files = this.process_files_to_copy(&reachable_files)?;

            this.add_server_component_boundaries_as_extra_entry_points();

            let mut linker_graph = this.create_linker_graph()?;
            linker_graph.additional_output_files = additional_output_files;

            let mut linker = LinkerContext::load(&this, linker_graph, &reachable_files)?;
            let mut chunks = linker.link(this.transpiler.log())?;

            if chunks.is_empty() {
                return Ok(Vec::new());
            }

            crate::linker_context_mod::generate_chunks_in_parallel(
                &mut linker,
                this.transpiler.log(),
                &mut chunks,
            )
        }

        pub(crate) fn add_server_component_boundaries_as_extra_entry_points(&mut self) {
            // Prepare server component boundaries. Each boundary turns into two
            // entry points, a client entrypoint and a server entrypoint.
            //
            // TODO: This should be able to group components by the user specified
            // entry points. This way, using two component files in a route does not
            // create two separate chunks. (note: bake passes each route as an entrypoint)
            {
                let scbs = &self.graph.server_component_boundaries;
                self.graph.entry_points.reserve(scbs.list.len() * 2);
                debug_assert_eq!(
                    scbs.list.items_source_index().len(),
                    scbs.list.items_ssr_source_index().len()
                );
                for (original_index, ssr_index) in scbs
                    .list
                    .items_source_index()
                    .iter()
                    .zip(scbs.list.items_ssr_source_index().iter())
                {
                    for idx in [*original_index, *ssr_index] {
                        self.graph.entry_points.push(bun_ast::Index::init(idx));
                    }
                }
            }
        }

        pub(crate) fn process_files_to_copy(
            &mut self,
            reachable_files: &[Index],
        ) -> Result<Vec<options::OutputFile>, Error> {
            let mut additional_output_files: Vec<options::OutputFile> = Vec::new();
            if self.graph.estimated_file_loader_count > 0 {
                let input_files = self.graph.input_files.split_mut();
                let unique_key_for_additional_files = &*input_files.unique_key_for_additional_file;
                let content_hashes_for_additional_files =
                    &*input_files.content_hash_for_additional_file;
                let sources = input_files.source;
                let additional_files = input_files.additional_files;
                let loaders = &*input_files.loader;
                let targets = self.graph.ast.items_target();
                let mut has_unusable_output_path = false;
                let is_executable = self.transpiler.options.compile_mode.is_executable();
                // Without an output directory the paths are only returned, so they can have any length.
                let opens_output_paths =
                    !self.transpiler.resolver.opts.output_dir.is_empty() || is_executable;
                // With the "copy" loader the file is the entry point itself: it gets no chunk.
                let mut copied_entry_points = DynamicBitSet::init_empty(loaders.len())?;
                self.graph.entry_points.retain(|entry_point| {
                    let index = entry_point.get() as usize;
                    if loaders[index] == Loader::Copy {
                        copied_entry_points.set(index);
                    }
                    loaders[index] != Loader::Copy
                });
                if copied_entry_points.count() > 0 && (is_executable || self.framework.is_some()) {
                    self.transpiler.log().add_error(
                        None,
                        bun_ast::Loc::EMPTY,
                        b"The entry point of an executable or of a route cannot use the \"copy\" loader",
                    );
                    return Err(crate::Error::BuildFailed);
                }
                let mut templates: Vec<(usize, options::PathTemplate)> = Vec::new();

                for reachable_source in reachable_files {
                    let index = reachable_source.get() as usize;
                    let key: &[u8] = &unique_key_for_additional_files[index];
                    if !key.is_empty() {
                        let loader = loaders[index];
                        let target = targets[index];
                        let mut template: options::PathTemplate = if loader == Loader::Text {
                            // Text modules ignore `--asset-naming`: without `[hash]`
                            // two same-named files would share one path.
                            options::PathTemplate::ASSET.into()
                        } else if copied_entry_points.is_set(index) {
                            self.transpiler.entry_naming_template()
                        } else {
                            let mut template: options::PathTemplate =
                                if self.graph.html_imports.len() != 0
                                    && self.transpiler.options.asset_naming.is_empty()
                                {
                                    options::PathTemplate::ASSET_WITH_TARGET.into()
                                } else {
                                    options::PathTemplate::ASSET.into()
                                };

                            let asset_naming = &self
                                .target_transpilers
                                .for_target(self.transpiler, self.graph.heap, target)
                                .options
                                .asset_naming;
                            if !asset_naming.is_empty() {
                                template.data.clone_from(asset_naming);
                            }
                            template
                        };

                        {
                            let source = &sources[index];
                            // TODO: outbase
                            let relative = bun_paths::Path::relative(
                                &self.transpiler.options.root_dir,
                                source.path.text,
                            );
                            let pathname = Fs::PathName::init(&relative);

                            template.placeholder.name = pathname.base.to_vec().into_boxed_slice();
                            template.placeholder.dir = pathname.dir.to_vec().into_boxed_slice();
                            // In an executable `node:fs` finds `D:/a/b.txt`, and not `./b.txt`.
                            if bun_paths::is_absolute(&relative) && !is_executable {
                                template.resolve_dir(&self.transpiler.options.root_dir);
                            } else if self.transpiler.options.preserve_symlinks
                                && bun_paths::climbs_out(&relative)
                            {
                                template.follow_links_in_dir(&self.transpiler.options.root_dir);
                            }
                            if pathname.ext.is_empty() && copied_entry_points.is_set(index) {
                                template.remove_extension();
                            }
                            let mut ext: &[u8] = pathname.ext;
                            if let [b'.', rest @ ..] = ext {
                                ext = rest;
                            }
                            template.placeholder.ext = ext.to_vec().into_boxed_slice();
                            template.placeholder.replace_backslashes();

                            if template.needs(options::PlaceholderField::Hash) {
                                template.placeholder.hash = Some(
                                    template
                                        .content_hash(content_hashes_for_additional_files[index]),
                                );
                            }

                            if template.needs(options::PlaceholderField::Target) {
                                template.placeholder.target = target.naming_placeholder().into();
                            }
                        }
                        templates.push((index, template));
                    }
                }

                // Two assets whose hashes differ only past `[hash]`'s width get wider names.
                {
                    let hashed: Vec<usize> = (0..templates.len())
                        .filter(|&i| templates[i].1.placeholder.hash.is_some())
                        .collect();
                    let mut names: Vec<bun_core::fmt::ContentHash> = hashed
                        .iter()
                        .map(|&i| templates[i].1.placeholder.hash.unwrap())
                        .collect();
                    while bun_core::fmt::ContentHash::widen_to_distinguish(&mut names) {}
                    for (&i, name) in hashed.iter().zip(names) {
                        templates[i].1.placeholder.hash = Some(name);
                    }
                }

                // The output path of a copied file -> its output file and its module.
                let mut copied: bun_collections::StringHashMap<(u32, usize)> = Default::default();
                for (index, mut template) in templates {
                    let loader = loaders[index];
                    {
                        let content_hash = content_hashes_for_additional_files[index];
                        let is_imported_as_source = input_files.flags[index]
                            .contains(crate::Graph::InputFileFlags::IS_IMPORTED_AS_SOURCE);
                        let print = |template: &options::PathTemplate| -> Box<[u8]> {
                            let mut v = Vec::new();
                            template.print(&mut v, !is_executable).expect("oom");
                            if is_imported_as_source {
                                crate::source_phase_imports::make_importable(&mut v);
                            }
                            // Like a chunk's `final_rel_path`: `/`-separated on every platform.
                            bun_paths::to_portable_in_place::<u8>(&mut v);
                            v.into_boxed_slice()
                        };
                        let mut output_path = print(&template);

                        // One file under two `with { type }` loaders is two modules of the same bytes.
                        if let Some(&(output_file, other)) = copied.get(&*output_path)
                            && content_hashes_for_additional_files[other] == content_hash
                            && sources[other].path.text == sources[index].path.text
                        {
                            // An executable reads the loader of an embedded file when it runs.
                            if !is_executable || loaders[other] == loader {
                                // The manifest of a page lists the copies of the modules in its own graph.
                                if targets[index] == Target::Browser
                                    && targets[other] != Target::Browser
                                {
                                    additional_output_files[output_file as usize].source_index =
                                        crate::output_file::Index::init(index as u32).to_optional();
                                }
                                additional_files[index]
                                    .push(crate::AdditionalFile::OutputFile(output_file));
                                continue;
                            }
                            template.placeholder.hash = Some(template.content_hash(!content_hash));
                            output_path = print(&template);
                        }
                        copied.put(&output_path, (additional_output_files.len() as u32, index));
                        let source = &mut sources[index];

                        if opens_output_paths
                            && !template.check_output_path(
                                self.transpiler.log(),
                                source.path.pretty,
                                &output_path,
                            )
                        {
                            has_unusable_output_path = true;
                            continue;
                        }

                        // Hand the existing `source.contents` buffer to the
                        // OutputFile — no copy: move the contents
                        // out instead of `to_vec()`-cloning,
                        // which is prohibitively expensive for large assets.
                        let contents_len = source.contents.len();
                        let contents = match core::mem::take(&mut source.contents) {
                            std::borrow::Cow::Owned(v) => v.into_boxed_slice(),
                            std::borrow::Cow::Borrowed(b) => Box::<[u8]>::from(b),
                        };

                        let mut output_file =
                            options::OutputFile::init(crate::output_file::Options {
                                source_index: crate::output_file::Index::init(index as u32)
                                    .to_optional(),
                                data: crate::output_file::OptionsData::Buffer { data: contents },
                                size: Some(contents_len),
                                output_path,
                                input_path: source.path.text.to_vec().into_boxed_slice(),
                                input_loader: Loader::File,
                                output_kind: if copied_entry_points.is_set(index) {
                                    crate::options::OutputKind::EntryPoint
                                } else {
                                    crate::options::OutputKind::Asset
                                },
                                loader,
                                hash: Some(
                                    template
                                        .content_hash(content_hashes_for_additional_files[index]),
                                ),
                                side: Some(crate::options::Side::Client),
                                entry_point_index: None,
                                is_executable: false,
                                ..Default::default()
                            });
                        if !source.path.is_file() {
                            output_file.plugin_module = Some(source.path.pretty.into());
                        }
                        additional_output_files.push(output_file);
                        additional_files[index].push(crate::AdditionalFile::OutputFile(
                            (additional_output_files.len() - 1) as u32,
                        ));
                    }
                }

                if has_unusable_output_path {
                    return Err(crate::Error::BuildFailed);
                }
            }
            Ok(additional_output_files)
        }

        /// See [`dispatch::Turn::answer_sent`].
        pub fn answer_sent(&self) {
            if let Some(completion) = self.completion {
                completion.turn.answer_sent();
            }
        }

        fn answer_taken(&self) {
            if let Some(completion) = self.completion {
                completion.turn.answer_taken();
            }
        }

        pub fn on_load_async(&self, mut load: Box<jsc_api::JSBundler::Load>) {
            if let Some(error) = load.messages.pop_if(|msg| msg.kind == bun_ast::Kind::Err) {
                load.value = jsc_api::JSBundler::LoadValue::Err(error);
            }
            self.plugin_data.add_load(&load);
            if let jsc_api::JSBundler::LoadOwner::Waiter { waiter, .. } = load.owner {
                // SAFETY: `aot::plugins` frees no waiter before the build shuts down, and that waits
                // for this call, the one answer of the request.
                unsafe { waiter.as_ref() }
                    .with_messages(load.messages)
                    .answer_load(load.value);
                return;
            }
            self.answer_sent();
            let load = bun_core::heap::into_raw(load);
            // Dispatch to the loop that *owns* `BundleV2`.
            // For `Bun.build` this is a Mini loop running on the bundler thread, so
            // `on_load` must land there — not on the JS plugin loop — or it will
            // mutate `graph` / allocate from `graph.heap` off-thread.
            match self.any_loop() {
                bun_event_loop::AnyEventLoop::Js { .. } => {
                    // SAFETY: `repr(transparent)`, and the pass cannot finish before it has run.
                    let answered = unsafe { bun_core::heap::take(load.cast::<LoadAnswered>()) };
                    let poster = self
                        .js_poster
                        .as_ref()
                        .expect("JS-owned bundle has a poster");
                    poster.post_boxed(answered);
                }
                bun_event_loop::AnyEventLoop::Mini(mini) => {
                    // SAFETY: `task` is the field at that offset; `on_load_mini` takes the box back.
                    unsafe {
                        mini.enqueue_task_concurrent_with_extra_ctx::<jsc_api::JSBundler::Load, BundleV2<'static>>(
                            load,
                            on_load_mini,
                            core::mem::offset_of!(jsc_api::JSBundler::Load, task),
                        );
                    }
                }
            }
        }

        pub fn on_resolve_async(&self, mut resolve: Box<jsc_api::JSBundler::Resolve>) {
            if let Some(error) = resolve
                .messages
                .pop_if(|msg| msg.kind == bun_ast::Kind::Err)
            {
                resolve.value = jsc_api::JSBundler::ResolveValue::Err(error);
            }
            self.plugin_data.add_resolve(&mut resolve);
            if let jsc_api::JSBundler::ResolveOwner::Waiter(waiter) = resolve.owner {
                // SAFETY: as in `on_load_async`.
                unsafe { waiter.as_ref() }
                    .with_messages(resolve.messages)
                    .answer_resolve(resolve.value);
                return;
            }
            if let jsc_api::JSBundler::ResolveOwner::Batch(batch, place) = resolve.owner {
                // SAFETY: `PluginRequests::resolve_all` keeps the batch until each of its requests is answered.
                unsafe { batch.as_ref() }.answer(place, resolve.value, resolve.messages);
                return;
            }
            self.answer_sent();
            let resolve = bun_core::heap::into_raw(resolve);
            // See `on_load_async` — must dispatch on the bundler's own loop.
            match self.any_loop() {
                bun_event_loop::AnyEventLoop::Js { .. } => {
                    // SAFETY: as in `on_load_async`.
                    let answered =
                        unsafe { bun_core::heap::take(resolve.cast::<ResolveAnswered>()) };
                    let poster = self
                        .js_poster
                        .as_ref()
                        .expect("JS-owned bundle has a poster");
                    poster.post_boxed(answered);
                }
                bun_event_loop::AnyEventLoop::Mini(mini) => {
                    // SAFETY: `task` is the field at that offset; `on_resolve_mini` takes the box back.
                    unsafe {
                        mini.enqueue_task_concurrent_with_extra_ctx::<jsc_api::JSBundler::Resolve, BundleV2<'_>>(
                            resolve,
                            on_resolve_mini,
                            core::mem::offset_of!(jsc_api::JSBundler::Resolve, task),
                        );
                    }
                }
            }
        }
    }

    fn on_load_mini(load: *mut jsc_api::JSBundler::Load, this: *mut BundleV2<'static>) {
        // SAFETY: callback contract — `load` is the box passed to
        // `enqueue_task_concurrent_with_extra_ctx`; `this` is the BundleV2 the
        // mini loop's `tick` supplies as ParentContext.
        let (load, this) = unsafe { (bun_core::heap::take(load), &mut *this) };
        BundleV2::on_load(*load, this);
    }

    fn on_resolve_mini<'a>(resolve: *mut jsc_api::JSBundler::Resolve<'a>, this: *mut BundleV2<'a>) {
        // SAFETY: see `on_load_mini`.
        let (resolve, this) = unsafe { (bun_core::heap::take(resolve), &mut *this) };
        BundleV2::on_resolve(*resolve, this);
    }

    impl<'a> BundleV2<'a> {
        #[inline(never)]
        pub(crate) fn on_load(load: jsc_api::JSBundler::Load, this: &mut BundleV2) {
            bun_removable_features::removable_definition!(Bundler, Self::on_load);
            let jsc_api::JSBundler::LoadOwner::Bundle(mut parse_task) = load.owner else {
                unreachable!("`on_load_async` answers a waiter");
            };
            let (source_index, path) = (parse_task.source_index, parse_task.path);
            if load.reads_attributes {
                this.graph.input_files.items_flags_mut()[source_index.get() as usize]
                    .insert(crate::Graph::InputFileFlags::DEPENDS_ON_ATTRIBUTES);
            }
            this.graph.plugin_requests -= 1;
            this.answer_taken();
            if load.called_defer && load.defer_epoch == this.graph.defer_epoch {
                // Answered while `.defer()`red and before that batch was drained (cancelled, or a plugin
                // that did not wait): its unit is still parked in `deferred_pending`; move it back so this
                // answer accounts for it like any other.
                this.graph.deferred_pending -= 1;
                this.graph.pending_items += 1;
            }
            bun_core::scoped_log!(
                Bundle,
                "onLoad: ({}, {:?})",
                source_index.get(),
                core::mem::discriminant(&load.value)
            );
            // `helpCatchMemoryIssues` was a mimalloc TLH probe; bumpalo has no equivalent.
            let _ = FeatureFlags::HELP_CATCH_MEMORY_ISSUES;
            let log = this.transpiler.log();

            let errors = bun_ast::Log::init();
            for msg in load.messages {
                match msg.kind {
                    bun_ast::Kind::Err => errors.add_and_count(msg),
                    _ => log.add_and_count(msg),
                }
            }

            // TODO: watcher

            match load.value {
                jsc_api::JSBundler::LoadValue::NoMatch => {
                    let source =
                        &this.graph.input_files.items_source()[source_index.get() as usize];
                    // If it's a file namespace, we should run it through the parser like normal.
                    // The file could be on disk.
                    if source.path.is_file() {
                        if parse_task.on_load_decides_html_import
                            && !this.html_import_after_on_load(&mut parse_task)
                        {
                            this.decrement_scan_counter();
                            return;
                        }
                        // The enqueue site left the asset bookkeeping to the plugin's answer.
                        let index = parse_task.source_index.get() as usize;
                        if this.graph.input_files.items_loader()[index].should_copy_for_bundling() {
                            this.graph.input_files.items_side_effects_mut()[index] =
                                bun_ast::SideEffects::NoSideEffectsPureData;
                            this.graph.estimated_file_loader_count += 1;
                        }
                        this.graph.pool().schedule(parse_task);
                        return;
                    }

                    // When it's not a file, this is a build error and we should report it.
                    // we have no way of loading non-files.
                    let _ = log.add_error_fmt(
                        Some(source),
                        bun_ast::Loc::EMPTY,
                        format_args!(
                            "Could not load {}: it is in the namespace {}, and no onLoad plugin loaded it",
                            bun_core::fmt::quote(source.path.pretty),
                            bun_core::fmt::quote(source.path.namespace),
                        ),
                    );

                    // An error occurred, prevent spinning the event loop forever
                    this.decrement_scan_counter();
                }
                jsc_api::JSBundler::LoadValue::Success(code) => {
                    // `code`: LoadSuccess { source_code, loader }
                    if code.loader == Loader::Html
                        && parse_task.on_load_decides_html_import
                        && !this.html_import_after_on_load(&mut parse_task)
                    {
                        this.decrement_scan_counter();
                        return;
                    }
                    let source_index = parse_task.source_index;
                    if let Some(data) = load.returned_data {
                        this.data_of_on_load.insert(source_index.get(), data);
                    }
                    if !code.resolve_dir.is_empty() {
                        let resolve_dir = this.arena().alloc_slice_copy(&code.resolve_dir);
                        parse_task.resolve_dir = Some(code.resolve_dir);
                        this.resolve_dirs_from_plugins
                            .put(source_index.get(), resolve_dir);
                    }
                    // When a plugin returns a file loader, we always need to populate additional_files
                    let should_copy_for_bundling = code.loader.should_copy_for_bundling();
                    if should_copy_for_bundling {
                        let additional_files: &mut bun_alloc::AstVec<crate::AdditionalFile> =
                            &mut this.graph.input_files.items_additional_files_mut()
                                [source_index.get() as usize];
                        let _ = additional_files
                            .push(crate::AdditionalFile::SourceIndex(source_index.get()));
                        this.graph.input_files.items_side_effects_mut()
                            [source_index.get() as usize] =
                            bun_ast::SideEffects::NoSideEffectsPureData;
                        this.graph.estimated_file_loader_count += 1;
                    }
                    if code.loader != Loader::Html {
                        this.build_entry_point_for_main_target(&mut parse_task);
                    }
                    this.graph.input_files.items_loader_mut()[source_index.get() as usize] =
                        code.loader;
                    this.graph.input_files.items_flags_mut()[source_index.get() as usize]
                        .insert(crate::Graph::InputFileFlags::IS_LOADED_BY_PLUGIN);
                    // For copied assets keep the bytes Owned in `source.contents`
                    // so `process_files_to_copy` can `mem::take` them zero-copy
                    // (it would otherwise clone the whole asset). For everything
                    // else, park them in `free_list` (drained at the very end of
                    // the bundle's drop) and borrow, so the per-file
                    // teardown loop is a no-op for the common no-plugin path.
                    // SAFETY: the boxed slice is heap-stable under either owner
                    // for as long as the parser holds the borrow.
                    let source_code: &'static [u8] =
                        unsafe { bun_ptr::detach_lifetime_ref::<[u8]>(&*code.source_code) };
                    this.graph.input_files.items_source_mut()[source_index.get() as usize]
                        .contents = if should_copy_for_bundling {
                        std::borrow::Cow::Owned(code.source_code.into_vec())
                    } else {
                        this.free_list.push(code.source_code);
                        std::borrow::Cow::Borrowed(source_code)
                    };
                    parse_task.loader = Some(code.loader);
                    parse_task.contents_or_fd = parse_task::ContentsOrFd::Contents(source_code);
                    this.graph.pool().schedule(parse_task);

                    if let Some(bun_watcher) = &this.bun_watcher {
                        'add_watchers: {
                            if !this.should_add_watcher_plugin(path.namespace, path.text) {
                                break 'add_watchers;
                            }

                            // TODO: support explicit watchFiles array. this is not done
                            // right now because DevServer requires a table to map
                            // watched files and dirs to their respective dependants.
                            let file = if bun_watcher::REQUIRES_FILE_DESCRIPTORS {
                                match bun_sys::File::open(
                                    &bun_paths::Path::from(path.text),
                                    bun_watcher::WATCH_OPEN_FLAGS,
                                    0,
                                ) {
                                    bun_sys::Result::Ok(file) => Some(file),
                                    bun_sys::Result::Err(_) => break 'add_watchers,
                                }
                            } else {
                                None
                            };

                            // Failures to watch are intentionally ignored.
                            let _ = bun_watcher.add_file(
                                file,
                                path.text,
                                bun_wyhash::hash(path.text) as u32,
                            );
                        }
                    }
                }
                jsc_api::JSBundler::LoadValue::Err(msg) => {
                    errors.add_and_count(msg);
                    if let Some(dev) = this.dev_server {
                        let source =
                            &this.graph.input_files.items_source()[source_index.get() as usize];
                        dev.handle_parse_task_failure(
                            crate::Error::Plugin,
                            parse_task.known_target.bake_graph(),
                            source.path.key_for_incremental_graph(),
                            this.key_loader_of(source_index.get()),
                            &raw const errors,
                            this,
                        )
                        .expect("oom");
                    } else {
                        errors.append_to(log);
                    }

                    // An error occurred, prevent spinning the event loop forever
                    this.decrement_scan_counter();
                }
                jsc_api::JSBundler::LoadValue::Pending => unreachable!(),
            }
        }
    }

    impl<'a> BundleV2<'a> {
        /// An onResolve answer gave an import record of this file its module.
        fn record_patched_by_plugin_answer(&mut self, importer_source_index: IndexInt) {
            if let Some(at_plugins) = self.records_at_plugins.get_mut(&importer_source_index) {
                at_plugins.patched = true;
            }
        }

        /// Runs the barrel pass that skipped the plugin-routed records of the file (#40606), once all of them are back.
        fn plugin_answer_done(&mut self, importer_source_index: IndexInt) {
            let Some(at_plugins) = self.records_at_plugins.get_mut(&importer_source_index) else {
                return;
            };
            at_plugins.pending -= 1;
            if at_plugins.pending > 0 {
                return;
            }
            let patched = at_plugins.patched;
            self.records_at_plugins.swap_remove(&importer_source_index);
            if patched {
                self.schedule_barrel_imports_after_plugin_resolve(importer_source_index);
            }
        }

        /// Re-run the idempotent barrel seeding pass after a plugin `onResolve` result patches a record that the importer's parse-completion pass saw unresolved and skipped (#40606).
        fn schedule_barrel_imports_after_plugin_resolve(
            &mut self,
            importer_source_index: IndexInt,
        ) {
            if !self.is_barrel_optimization_enabled() {
                return;
            }
            let idx = importer_source_index as usize;
            if idx >= self.graph.ast.len() {
                return;
            }
            let ast_target = self.graph.ast.items_target()[idx];
            let scheduled = barrel_imports::schedule_barrel_deferred_imports(
                self,
                importer_source_index,
                ast_target,
            )
            .expect("oom");
            // Barrel-scheduled parse tasks bypass the scan counter; account for them as `on_parse_task_complete` does.
            self.graph.pending_items += u32::try_from(scheduled).expect("int cast");
        }

        fn log_on_resolve_message(
            &mut self,
            record: &jsc_api::JSBundler::MiniImportRecord,
            mut msg: bun_ast::Msg,
        ) {
            if msg.data.location.is_none() {
                let sources = self.graph.input_files.items_source();
                let importer = sources.get(record.importer_source_index as usize);
                let log = self.transpiler.log();
                msg.data.location = log.tracked_range_data(importer, record.range, b"").location;
            }
            if msg.kind == bun_ast::Kind::Err {
                self.log_for_resolution_failures(
                    record.source_file,
                    self.key_loader_of(record.importer_source_index),
                    record.original_target.bake_graph(),
                )
                .add_and_count(msg);
            } else {
                self.transpiler.log().add_and_count(msg);
            }
        }

        #[inline(never)]
        pub(crate) fn on_resolve(resolve: jsc_api::JSBundler::Resolve<'a>, this: &mut Self) {
            bun_removable_features::removable_definition!(Bundler, Self::on_resolve);
            this.graph.plugin_requests -= 1;
            this.answer_taken();
            debug_assert!(matches!(
                resolve.owner,
                jsc_api::JSBundler::ResolveOwner::Bundle
            ));
            let importer_source_index = resolve.import_record.importer_source_index;
            // Runs last: the decrement can finish a dev server bundle, which frees `this`.
            let mut this = scopeguard::guard(this, |this| {
                // Before the decrement: the barrel pass can schedule parse tasks.
                this.plugin_answer_done(importer_source_index);
                this.decrement_scan_counter();
            });
            let this: &mut BundleV2 = &mut **this;
            bun_core::scoped_log!(
                Bundle,
                "onResolve: ({} from {}, {:?})",
                bstr::BStr::new(resolve.import_record.specifier),
                bstr::BStr::new(resolve.import_record.importer_namespace),
                core::mem::discriminant(&resolve.value)
            );

            // `helpCatchMemoryIssues` was a mimalloc TLH probe; bumpalo has no equivalent.
            let _ = FeatureFlags::HELP_CATCH_MEMORY_ISSUES;

            for msg in resolve.messages {
                this.log_on_resolve_message(&resolve.import_record, msg);
            }

            match resolve.value {
                jsc_api::JSBundler::ResolveValue::NoMatch => {
                    // The plugins did not name a module: the record resolves like any other. That also holds for a
                    // record written in a module of a plugin namespace.
                    if resolve.import_record.kind == ImportKind::EntryPointBuild {
                        if this.framework.is_none() {
                            // `Bun.build` and `bun build`: the entry point goes on as if no plugin matched it.
                            this.enqueue_declined_entry_point(
                                resolve.import_record.specifier,
                                resolve.import_record.import_record_index,
                            );
                            return;
                        }

                        let target = resolve.import_record.original_target;
                        let dot_slash = OnceCell::new();
                        let Ok(resolved) = this
                            .transpiler_for_target(target)
                            .resolve_entry_point(resolve.import_record.specifier, &dot_slash)
                        else {
                            return;
                        };
                        let Ok(source_index) = this.enqueue_entry_item_impl(
                            &resolved,
                            true,
                            target,
                            resolve.import_record.loader,
                            EntryPathSource::Resolver,
                            resolve.import_record.key_loader,
                        ) else {
                            return;
                        };

                        // Store the original entry point name for virtual entries that fall back to file resolution
                        if let Some(idx) = source_index {
                            let _ = this
                                .graph
                                .entry_point_original_names
                                .put(idx, resolve.import_record.specifier);
                        }
                        return;
                    }

                    let scheduled = this.resolve_records_of_parsed_file(
                        resolve.import_record.importer_source_index,
                        resolve.import_record.original_target,
                        &[resolve.import_record.import_record_index],
                        PluginAnswer::Declined,
                    );
                    this.graph.pending_items += u32::try_from(scheduled).expect("int cast");
                    this.record_patched_by_plugin_answer(
                        resolve.import_record.importer_source_index,
                    );
                }
                jsc_api::JSBundler::ResolveValue::Success(result) => {
                    let mut path = Fs::Path::init(&result.path);
                    if result.namespace.is_empty() || result.namespace.as_ref() == b"file" {
                        path.namespace = b"file";
                    } else {
                        path.namespace = &result.namespace;
                    }
                    // Pages and the modules of the dev server are known by their path alone.
                    if !result.suffix.is_empty()
                        && !result.external
                        && this.dev_server.is_none()
                        && path.loader(&this.transpiler.options.loaders) != Some(Loader::Html)
                    {
                        path.set_ignored_suffix(&result.suffix);
                    }
                    let path = path_in_arena(&path, this.arena());
                    let target = resolve.import_record.original_target;
                    let is_entry_point = resolve.import_record.kind == ImportKind::EntryPointBuild;

                    if result.external {
                        if is_entry_point {
                            let log = this.log_for_resolution_failures(
                                resolve.import_record.source_file,
                                None,
                                target.bake_graph(),
                            );
                            log.add_error_fmt(
                                None,
                                bun_ast::Loc::EMPTY,
                                format_args!(
                                    "The entry point {} cannot be marked as external",
                                    bun_core::fmt::quote(resolve.import_record.specifier),
                                ),
                            );
                        } else {
                            // Like esbuild, print the external import with the path the plugin returned.
                            // Answers run as posted tasks, after the importer's records are on the graph.
                            let import_record: &mut ImportRecord =
                                &mut this.graph.ast.items_import_records_mut()
                                    [resolve.import_record.importer_source_index as usize]
                                    .as_mut_slice()
                                    [resolve.import_record.import_record_index as usize];
                            // Node.js and browsers reject `type: "json"` once "./a.json" is "./a.js" or "./a.json?module".
                            if !target.is_bun()
                                && path.text != resolve.import_record.specifier
                                && let Some(attribute) = import_record.attributes.find(b"type")
                                && let Some(url) = strings::split(path.text, b"#").next()
                                && (strings::contains_char(url, b'?')
                                    || bun_paths::extension(url).strip_prefix(b".")
                                        != Some(attribute.value))
                            {
                                import_record.set_attributes(Default::default());
                            }
                            import_record.path = path;
                            if result.is_side_effect_free {
                                import_record.flags.insert(
                                    bun_ast::ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS,
                                );
                            }
                            import_record
                                .flags
                                .remove(bun_ast::ImportRecordFlags::AT_ON_RESOLVE_PLUGINS);
                        }
                        return;
                    }

                    // The resolver is not asked about the path of a plugin: no package.json settings.
                    let mut answer = _resolver::Result {
                        path_pair: _resolver::PathPair {
                            primary: path,
                            secondary: None,
                        },
                        // Without its suffix this is the plain module, which the data is not for.
                        plugin_data: resolve
                            .returned_data
                            .filter(|_| path.ignored_suffix() == &*result.suffix),
                        primary_side_effects_data: if result.is_side_effect_free {
                            bun_ast::SideEffects::NoSideEffectsPlugin
                        } else {
                            bun_ast::SideEffects::HasSideEffects
                        },
                        ..Default::default()
                    };
                    (this.transpiler_for_target(target)).configure_virtual_module(&mut answer);
                    if is_entry_point {
                        this.enqueue_answered_entry_point(&resolve.import_record, &answer);
                    } else {
                        let record = &mut this.graph.ast.items_import_records_mut()
                            [importer_source_index as usize]
                            .as_mut_slice()
                            [resolve.import_record.import_record_index as usize];
                        if record.kind == ImportKind::Url && !path.ignored_suffix().is_empty() {
                            record.path.set_ignored_suffix(path.ignored_suffix());
                        }
                        let scheduled = this.resolve_records_of_parsed_file(
                            resolve.import_record.importer_source_index,
                            target,
                            &[resolve.import_record.import_record_index],
                            PluginAnswer::Path(&mut answer),
                        );
                        this.graph.pending_items += u32::try_from(scheduled).expect("int cast");
                        this.record_patched_by_plugin_answer(
                            resolve.import_record.importer_source_index,
                        );
                    }
                }
                jsc_api::JSBundler::ResolveValue::Err(err) => {
                    this.log_on_resolve_message(&resolve.import_record, err);
                }
                jsc_api::JSBundler::ResolveValue::Pending => unreachable!(),
            }
        }
    }

    impl Drop for BundleV2<'_> {
        fn drop(&mut self) {
            // Dropping the linker waits too, but leaking it does not.
            self.line_offset_wait_group.wait();
            self.quoted_contents_wait_group.wait();
            // The last IO callback may still be using the worker pool that `graph` frees.
            self.graph.pool().wait_for_io_tasks();

            // We do this before the rest to make it harder for any dangling pointers to data to be used in there.
            self.finalizers.clear();

            // Plugin file/asset-loader bytes that `process_files_to_copy` will
            // `mem::take` are stored as `Cow::Owned` so that handoff is zero-copy.
            // Everything else is `Cow::Borrowed` (file reads land in the worker
            // arena; non-asset plugin bytes are owned by `free_list`), so this loop
            // is N×branch with no work for plugin-free bundles.
            for s in self.graph.input_files.items_source_mut() {
                if matches!(s.contents, std::borrow::Cow::Owned(_)) {
                    s.contents = std::borrow::Cow::Borrowed(b"");
                }
            }

            // Every per-element
            // payload (file contents, quoted source-map JSON, line-offset tables, …)
            // lives in `this.graph.heap` / a per-worker `mi_heap_t`, so the
            // arena teardown bulk-frees them:
            // `LinkerGraph.File.line_offset_table`
            // is `List<AstAlloc>` (slab + `columns_for_non_ascii` payloads in the
            // worker AST heap, see `SourceMapTasks`), and every
            // `MultiArrayList<BundledAst>` / `JSMeta` / `InputFile` column —
            // `quoted_source_contents`, `Part`s, `NamedImport`s, `Scope`s,
            // `ImportData`/`ExportData`, `ArrayHashMap` buckets — is `AstAlloc`-
            // backed. The slab-only `MultiArrayList::drop` strands nothing on the
            // global heap; `mi_heap_destroy` on the AST arenas reclaims all of it.
        }
    }

    impl<'a> BundleV2<'a> {
        pub fn run_from_js_in_new_thread(
            &mut self,
            entry_points: &[&[u8]],
        ) -> Result<BuildResult, Error> {
            self.unique_key = generate_unique_key();

            if self.transpiler.log().has_errors() {
                return Err(crate::Error::BuildFailed);
            }

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            self.enqueue_entry_points_normal(entry_points)?;

            // We must wait for all the parse tasks to complete, even if there are errors.
            self.wait_for_parse();

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            if self.transpiler.log().has_errors() {
                return Err(crate::Error::BuildFailed);
            }
            self.fail_if_no_entry_points()?;
            self.type_check()?;

            self.scan_for_secondary_paths();
            self.bundle_source_phase_imports()?;
            self.disambiguate_pretty_paths();

            self.process_server_component_manifest_files()?;
            self.generate_js_stubs_for_css()?;

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            let reachable_files = self.find_reachable_files()?;

            let additional_output_files = self.process_files_to_copy(&reachable_files)?;

            self.add_server_component_boundaries_as_extra_entry_points();

            let mut linker_graph = self.take_linker_graph()?;
            linker_graph.additional_output_files = additional_output_files;

            let mut linker = LinkerContext::load(self, linker_graph, &reachable_files)?;
            let mut chunks = linker.link(self.transpiler.log())?;

            if self.transpiler.log().has_errors() {
                return Err(crate::Error::BuildFailed);
            }

            let mut output_files = crate::linker_context_mod::generate_chunks_in_parallel(
                &mut linker,
                self.transpiler.log(),
                &mut chunks,
            )?;

            // Generate metafile if requested
            let metafile: Option<Box<[u8]>> = if linker.options.metafile {
                match crate::linker_context::metafile_builder::generate(&linker, &chunks) {
                    Ok(m) => Some(m),
                    Err(err) => {
                        bun_core::warn!("Failed to generate metafile: {}", err.name());
                        None
                    }
                }
            } else {
                None
            };

            drop((chunks, linker));
            self.graph.drop_css_rules();

            // Generate markdown if metafile was generated and path specified
            let metafile_markdown: Option<Box<[u8]>> = match &metafile {
                Some(mf) if !self.transpiler.options.metafile_markdown_path.is_empty() => {
                    match crate::linker_context::metafile_builder::generate_markdown(mf) {
                        Ok(m) => Some(m),
                        Err(err) => {
                            bun_core::warn!("Failed to generate metafile markdown: {}", err);
                            None
                        }
                    }
                }
                _ => None,
            };

            // Write metafile outputs to disk and add them as OutputFiles.
            // Metafile paths are relative to outdir, like all other output files.
            let outdir = &self.transpiler.resolver.opts.output_dir;
            if !self.transpiler.options.metafile_json_path.is_empty() {
                if let Some(mf) = &metafile {
                    write_metafile_output(
                        &mut output_files,
                        outdir,
                        &self.transpiler.options.metafile_json_path,
                        mf,
                        crate::options::OutputKind::MetafileJson,
                    );
                }
            }
            if !self.transpiler.options.metafile_markdown_path.is_empty() {
                if let Some(md) = &metafile_markdown {
                    write_metafile_output(
                        &mut output_files,
                        outdir,
                        &self.transpiler.options.metafile_markdown_path,
                        md,
                        crate::options::OutputKind::MetafileMarkdown,
                    );
                }
            }

            Ok(BuildResult {
                output_files,
                metafile,
                metafile_markdown,
            })
        }
    }

    /// Writes a metafile (JSON or markdown) to disk and appends it to the output_files list.
    /// Metafile paths are relative to outdir, like all other output files.
    pub(crate) fn write_metafile_output(
        output_files: &mut Vec<options::OutputFile>,
        outdir: &[u8],
        file_path: &[u8],
        content: &[u8],
        output_kind: crate::options::OutputKind,
    ) {
        if !outdir.is_empty() {
            // Open the output directory and write the metafile relative to it,
            // routed through `bun_sys::File`.
            let written = match bun_paths::Path::join(&[outdir, file_path]).check_len() {
                Ok(joined) => {
                    if let Some(parent) = joined.dirname() {
                        let _ = bun_sys::mkdir_recursive(parent);
                    }
                    crate::output_file::write(bun_core::Fd::cwd(), &joined, content, false)
                }
                Err(_) => Err(bun_sys::Error::from_code(
                    bun_sys::E::ENAMETOOLONG,
                    bun_sys::Tag::open,
                )),
            };
            match written {
                Ok(()) => {}
                Err(err) => {
                    bun_core::warn!(
                        "Failed to write metafile to '{}': {}",
                        bstr::BStr::new(file_path),
                        err
                    );
                }
            }
        }

        // Add as OutputFile so it appears in result.outputs
        let is_json = output_kind == crate::options::OutputKind::MetafileJson;
        output_files.push(options::OutputFile::init(crate::output_file::Options {
            loader: if is_json { Loader::Json } else { Loader::File },
            input_loader: if is_json { Loader::Json } else { Loader::File },
            input_path: Box::<[u8]>::from(if is_json {
                b"metafile.json".as_slice()
            } else {
                b"metafile.md".as_slice()
            }),
            output_path: Box::<[u8]>::from(file_path),
            data: crate::output_file::OptionsData::Saved(content.len()),
            output_kind,
            is_executable: false,
            side: None,
            entry_point_index: None,
            ..Default::default()
        }));
    }

    impl<'a> BundleV2<'a> {
        fn should_add_watcher_plugin(&self, namespace: &[u8], path: &[u8]) -> bool {
            namespace == b"file" && bun_paths::is_absolute(path) && self.should_add_watcher(path)
        }

        fn should_add_watcher(&self, path: &[u8]) -> bool {
            if self.dev_server.is_some() {
                strings::index_of(path, b"/node_modules/").is_none()
                    && !(cfg!(windows) && strings::contains(path, bun_paths::NODE_MODULES_NEEDLE))
            } else {
                true // `bun build --watch` has always watched node_modules
            }
        }

        /// Dev Server uses this instead to run a subset of the transpiler, and to run it asynchronously.
        pub fn start_from_bake_dev_server(
            &mut self,
            dev_server: dispatch::DevServerHandle,
            bake_entry_points: &bake_types::EntryPointList,
        ) -> Result<DevServerInput, Error> {
            self.dev_server = Some(dev_server);
            self.unique_key = generate_unique_key();

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            let mut ctx = DevServerInput {
                css_entry_points: ArrayHashMap::new(),
            };
            self.enqueue_entry_points_dev_server(
                dev_server,
                bake_entry_points,
                &mut ctx.css_entry_points,
            )?;

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            Ok(ctx)
        }

        /// The inner result is that of `finalize_bundle`.
        pub fn finish_from_bake_dev_server(
            &mut self,
            dev_server: &dispatch::DevServerHandle,
            mut start: DevServerInput,
            had_sent_hmr_event: &mut bool,
        ) -> Result<Result<(), AllocError>, AllocError> {
            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            self.dynamic_import_entry_points = ArrayHashMap::new();
            let mut html_files: ArrayHashMap<Index, ()> = ArrayHashMap::new();

            // Separate non-failing files into two lists: JS and CSS
            let js_reachable_files: &[Index] = 'reachable_files: {
                let css_file_count = self.graph.css_file_count as usize;
                let mut css_total_files: Vec<Index> = Vec::with_capacity(css_file_count);
                start.css_entry_points.reserve(css_file_count);
                let mut js_files: Vec<Index> =
                    Vec::with_capacity(self.graph.ast.len() - css_file_count - 1);

                for index in 1..self.graph.ast.len() {
                    let ast = self.graph.ast.split_mut();
                    let loaders = self.graph.input_files.items_loader();
                    let sources = self.graph.input_files.items_source();
                    let import_records = &mut ast.import_records[index];
                    let target = ast.target[index];
                    // Dev Server proceeds even with failed files.
                    // These files are filtered out via the lack of any parts.
                    //
                    // Actual empty files will contain a part exporting an empty object.
                    if ast.parts[index].len() != 0 {
                        if self.graph.css_asts[index].is_some() {
                            // CSS has restrictions on what files can be imported.
                            // This means the file can become an error after
                            // resolution, which is not usually the case.
                            css_total_files
                                .push(Index::init(u32::try_from(index).expect("int cast")));
                            let log = bun_ast::Log::init();
                            if LinkerContext::scan_css_imports(
                                u32::try_from(index).expect("int cast"),
                                import_records.as_slice(),
                                &self.graph.css_asts,
                                sources,
                                loaders,
                                &log,
                            ) == crate::linker_context_mod::ScanCssImportsResult::Errors
                            {
                                // TODO: it could be possible for a plugin to change
                                // the type of loader from whatever it was into a
                                // css-compatible loader.
                                dev_server
                                    .handle_parse_task_failure(
                                        crate::Error::InvalidCssImport,
                                        bake::Graph::Client,
                                        sources[index].path.text,
                                        self.graph.input_files.items_key_loader()[index],
                                        &raw const log,
                                        self,
                                    )
                                    .map_err(|_| AllocError)?;
                                // Since there is an error, do not treat it as a
                                // valid CSS chunk.
                                let _ = start.css_entry_points.swap_remove(&Index::init(
                                    u32::try_from(index).expect("int cast"),
                                ));
                            }
                        } else {
                            // HTML files are special cased because they correspond
                            // to routes in DevServer. They have a JS chunk too,
                            // derived off of the import record list.
                            if loaders[index] == Loader::Html {
                                html_files
                                    .put(Index::init(u32::try_from(index).expect("int cast")), ());
                            } else {
                                js_files.push(Index::init(u32::try_from(index).expect("int cast")));

                                // Part liveness for HMR is seeded after `LinkerContext::load`
                                // (every part of every JS file is marked live).
                            }

                            // Discover all CSS roots.
                            for record in import_records.as_mut_slice() {
                                if !record.source_index.is_valid() {
                                    continue;
                                }
                                if !loaders[record.source_index.get() as usize].is_css() {
                                    continue;
                                }
                                if ast.parts[record.source_index.get() as usize].len() == 0 {
                                    // The record can still hold the specifier as written, and without
                                    // an index the dev server finds the stylesheet by this path.
                                    let path = sources[record.source_index.get() as usize].path;
                                    if path.is_file() && path.text != record.path.text {
                                        record.path = path;
                                        record.flags.insert(
                                            bun_ast::ImportRecordFlags::HAS_PATH_OF_FAILED_STYLESHEET,
                                        );
                                    }
                                    record.source_index = Index::INVALID;
                                    // The importer isn't bundled again when the stylesheet is fixed, so its
                                    // output must treat this import the same as a stylesheet that didn't fail.
                                    record.path.is_disabled = true;
                                    continue;
                                }

                                let entry = start.css_entry_points.entry(record.source_index);
                                if target != Target::Browser {
                                    entry.insert(CssEntryPointMeta {
                                        imported_on_server: true,
                                    });
                                } else {
                                    entry.or_insert(CssEntryPointMeta {
                                        imported_on_server: false,
                                    });
                                }
                            }
                        }
                    } else {
                        // Treat empty CSS files for removal.
                        let _ = start
                            .css_entry_points
                            .swap_remove(&Index::init(u32::try_from(index).expect("int cast")));
                    }
                }

                // Find CSS entry points. Originally, this was computed up front, but
                // failed files do not remember their loader, and plugins can
                // asynchronously decide a file is CSS.
                let css = &self.graph.css_asts;
                for entry_point in &self.graph.entry_points {
                    if css[entry_point.get() as usize].is_some() {
                        start.css_entry_points.put(
                            Index::init(entry_point.get()),
                            CssEntryPointMeta {
                                imported_on_server: false,
                            },
                        );
                    }
                }

                break 'reachable_files self.arena().alloc_slice_copy(&js_files);
            };

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            // HMR skips most of the linker! All linking errors are converted into
            // runtime errors to avoid a more complicated dependency graph. For
            // example, if you remove an exported symbol, we only rebuild the
            // changed file, then detect the missing export at runtime.
            //
            // Additionally, notice that we run this code generation even if we have
            // files that failed. This allows having a large build graph (importing
            // a new npm dependency), where one file that fails doesnt prevent the
            // passing files to get cached in the incremental graph.

            // The linker still has to be initialized as code generation expects
            // much of its state to be valid memory, even if empty.
            let linker_graph = self.create_linker_graph().map_err(|_| AllocError)?;
            let mut linker = LinkerContext::load(self, linker_graph, js_reachable_files)
                .map_err(|_| AllocError)?;

            // HMR skips tree-shaking, so size and seed the part-liveness bitsets
            // here: every part of every JS file is considered live.
            {
                let parts_col = linker.graph.ast.items_parts();
                let mut parts_live: Vec<bun_collections::AutoBitSet> =
                    Vec::with_capacity(parts_col.len());
                for parts in parts_col {
                    parts_live.push(bun_collections::AutoBitSet::init_empty(parts.len())?);
                }
                for &idx in js_reachable_files {
                    parts_live[idx.get() as usize].set_all(true);
                }
                linker.graph.parts_live = parts_live;
            }

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            // Compute line offset tables and quoted contents, used in source maps.
            // Quoted contents will be default-allocated
            if cfg!(debug_assertions) {
                for idx in js_reachable_files {
                    debug_assert!(self.graph.ast.items_parts()[idx.get() as usize].len() != 0); // will create a memory leak
                }
            }
            linker.compute_data_for_source_map();

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            // Generate chunks
            let js_part_ranges = self
                .arena()
                .alloc_slice_fill_default::<crate::PartRange>(js_reachable_files.len());
            let parts = self.graph.ast.items_parts();
            debug_assert_eq!(js_reachable_files.len(), js_part_ranges.len());
            for (source_index, part_range) in
                js_reachable_files.iter().zip(js_part_ranges.iter_mut())
            {
                *part_range = crate::PartRange {
                    source_index: *source_index,
                    part_index_begin: 0,
                    part_index_end: parts[source_index.get() as usize].len() as u32,
                };
            }

            let mut chunks: Vec<Chunk> =
                Vec::with_capacity(1 + start.css_entry_points.count() + html_files.count());

            // First is a chunk to contain all JavaScript modules.
            chunks.push(Chunk {
                entry_point: chunk::EntryPoint::entry_point(0, 0),
                content: chunk::Content::Javascript(chunk::JavaScriptChunk {
                    files_in_chunk_order: js_reachable_files
                        .iter()
                        .map(|i| i.get())
                        .collect::<Vec<u32>>()
                        .into_boxed_slice(),
                    parts_in_chunk_in_order: js_part_ranges.to_vec().into_boxed_slice(),
                    ..Default::default()
                }),
                ..Chunk::default()
            });

            // Then all the distinct CSS bundles (these are JS->CSS, not CSS->CSS)
            let mut css_too_deep = Vec::new();
            for entry_point in start.css_entry_points.keys() {
                match crate::linker_context::find_imported_files_in_css_order::find_imported_files_in_css_order(&linker, &[*entry_point]) {
                    Ok(order) => chunks.push(Chunk {
                        entry_point: chunk::EntryPoint::non_entry_point(
                            entry_point.get(),
                            entry_point.get(),
                        ),
                        content: chunk::Content::Css(chunk::CssChunk {
                            imports_in_chunk_in_order: order,
                        }),
                        ..Chunk::default()
                    }),
                    Err(too_deep) => css_too_deep.push((*entry_point, too_deep)),
                }
            }

            // Then all HTML files
            for source_index in html_files.keys() {
                chunks.push(Chunk {
                    entry_point: chunk::EntryPoint::non_entry_point(
                        source_index.get(),
                        source_index.get(),
                    ),
                    content: chunk::Content::Html,
                    ..Chunk::default()
                });
            }

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            let trace = bun_core::perf::trace("Bundler.generateChunksInParallel");
            let first_html_chunk = chunks.len() - html_files.count();
            let mut outputs: Vec<_> = (0..first_html_chunk)
                .map(|_| ChunkOutput::default())
                .collect();
            let log = self.transpiler.log();
            let mut compile_results =
                generate_compile_results(&mut linker, log, &mut chunks, &mut outputs);
            let first_html_result = compile_results.len() - html_files.count();
            let (results, html_compile_results) = compile_results.split_at_mut(first_html_result);
            post_process_css_chunks(&linker, &chunks, &mut outputs, results);
            drop(trace);

            /* arena: help_catch_memory_issues — no-op (mimalloc TLH check) */

            // Nothing reads it after printing.
            outputs[0].renamer = Default::default();
            let linker_graph = linker.into_graph();

            // An `@import` chain that is too deep has no chunk. It is reported like an invalid import.
            for (entry_point, too_deep) in css_too_deep {
                let sources = self.graph.input_files.items_source();
                let log = bun_ast::Log::init();
                too_deep.add_to_log(sources, &log);
                dev_server
                    .handle_parse_task_failure(
                        crate::Error::InvalidCssImport,
                        bake::Graph::Client,
                        sources[entry_point.get() as usize].path.text,
                        self.graph.input_files.items_key_loader()[entry_point.get() as usize],
                        &raw const log,
                        self,
                    )
                    .map_err(|_| AllocError)?;
                let _ = start.css_entry_points.ordered_remove(&entry_point);
            }

            let finalized = dev_server.finalize_bundle(
                self,
                DevServerOutput {
                    chunks,
                    chunk_outputs: outputs,
                    html_compile_results,
                    linker_graph: &linker_graph,
                    css_file_list: start.css_entry_points,
                },
                had_sent_hmr_event,
            );
            Ok(finalized.map_err(|_| AllocError))
        }

        pub(crate) fn enqueue_on_resolve_plugin_if_needed(
            &mut self,
            source_index: IndexInt,
            import_record: &mut ImportRecord<'a>,
            importer: &Fs::Path<'a>,
            import_record_index: u32,
            original_target: options::Target,
            plugin_answer: &PluginAnswer,
        ) -> bool {
            if let Some(plugins) = self.plugins() {
                // The plugins get each record once.
                if !matches!(plugin_answer, PluginAnswer::NotAsked) {
                    return false;
                }
                let importer_namespace = jsc_api::JSBundler::importer_namespace_for_plugins(
                    importer.namespace,
                    self.graph.input_files.items_flags()[source_index as usize]
                        .contains(crate::Graph::InputFileFlags::IS_LOADED_BY_PLUGIN),
                );
                if plugins.has_resolve_matches(importer_namespace, import_record.path.text) {
                    // This is where onResolve plugins are enqueued
                    bun_core::scoped_log!(
                        Bundle,
                        "enqueue onResolve: {} from {}:{}",
                        bstr::BStr::new(&import_record.path.text),
                        bstr::BStr::new(importer_namespace),
                        bstr::BStr::new(importer.text)
                    );
                    self.increment_scan_counter();
                    import_record
                        .flags
                        .insert(bun_ast::ImportRecordFlags::AT_ON_RESOLVE_PLUGINS);
                    self.records_at_plugins
                        .entry(source_index)
                        .or_default()
                        .pending += 1;

                    self.dispatch_resolve(jsc_api::JSBundler::MiniImportRecord {
                        kind: import_record.kind,
                        source_file: importer.text,
                        resolve_dir: self
                            .resolve_dirs_from_plugins
                            .get(&source_index)
                            .copied()
                            .unwrap_or_default(),
                        importer_namespace,
                        plugin_data: self.data_of_on_load.get(&source_index).copied(),
                        specifier: import_record.path.text,
                        with: jsc_api::JSBundler::with_of(import_record.attributes),
                        importer_source_index: source_index,
                        import_record_index,
                        range: import_record.range,
                        original_target,
                        loader: None,
                        key_loader: None,
                    });
                    return true;
                }
            }

            false
        }

        /// `loader`: see `requested_file_loader`.
        /// `key_loader`: the key loader of a dev server module that has one (see `ModuleMap`).
        /// `slot`: the place in `graph.entry_points` held for the module of the answer. `None`: the end.
        pub(crate) fn enqueue_entry_point_on_resolve_plugin_if_needed(
            &mut self,
            entry_point: &[u8],
            target: options::Target,
            loader: Option<Loader>,
            key_loader: Option<Loader>,
            slot: Option<usize>,
        ) -> bool {
            if let Some(plugins) = self.plugins() {
                let importer_namespace = jsc_api::JSBundler::ENTRY_POINT_IMPORTER_NAMESPACE;
                if plugins.has_resolve_matches(importer_namespace, entry_point) {
                    bun_core::scoped_log!(
                        Bundle,
                        "Entry point '{}' plugin match",
                        bstr::BStr::new(entry_point)
                    );

                    self.increment_scan_counter();

                    self.dispatch_resolve(jsc_api::JSBundler::MiniImportRecord {
                        kind: ImportKind::EntryPointBuild,
                        source_file: b"", // No importer for entry points
                        resolve_dir: b"",
                        importer_namespace,
                        plugin_data: None,
                        specifier: self.arena().alloc_slice_copy(entry_point),
                        with: Default::default(),
                        importer_source_index: u32::MAX, // Sentinel value for entry points
                        import_record_index: slot.map_or(u32::MAX, |slot| slot as u32),
                        range: bun_ast::Range::NONE,
                        original_target: target,
                        loader,
                        key_loader,
                    });
                    return true;
                }
            }
            false
        }

        /// True when the import went to the onResolve plugins and an onLoad plugin has a filter for the file.
        fn on_load_decides_html_import(
            &self,
            plugin_answer: &PluginAnswer<'_, '_>,
            path: &Fs::Path<'_>,
        ) -> bool {
            !matches!(plugin_answer, PluginAnswer::NotAsked)
                && self
                    .plugins()
                    .is_some_and(|plugins| plugins.has_load_matches(path))
        }

        fn dispatch_resolve(&mut self, record: jsc_api::JSBundler::MiniImportRecord<'a>) {
            self.graph.plugin_requests += 1;
            Box::new(jsc_api::JSBundler::Resolve::init(self, record)).dispatch(self);
        }

        /// `None`: a `Load` took the task. Otherwise the caller schedules it.
        #[must_use]
        pub(crate) fn enqueue_on_load_plugin_if_needed(
            &mut self,
            mut parse: Box<ParseTask<'a>>,
            key_loader: Option<Loader>,
        ) -> Option<Box<ParseTask<'a>>> {
            if let Some(plugins) = self.plugins()
                && plugins.has_load_matches(&parse.path)
            {
                // This is where onLoad plugins are enqueued
                bun_core::scoped_log!(
                    Bundle,
                    "enqueue onLoad: {}:{}",
                    bstr::BStr::new(&parse.path.namespace),
                    bstr::BStr::new(&parse.path.text)
                );
                let owner = jsc_api::JSBundler::LoadOwner::Bundle(parse);
                self.graph.plugin_requests += 1;
                Box::new(jsc_api::JSBundler::Load::init(self, owner, key_loader)).dispatch(self);
                return None;
            }

            if parse.path.namespace == b"dataurl" {
                let Ok(Some(data_url)) = DataURL::parse(parse.path.text) else {
                    return Some(parse);
                };
                let Ok(maybe_decoded) = data_url.decode_data() else {
                    return Some(parse);
                };
                // The SAME allocation is both tracked for free at `deinit` and
                // borrowed as the parse-task contents. `free_list` owns it for the
                // bundle's lifetime; `ParseTask` is strictly shorter-lived, so the
                // raw-slice borrow is sound. No clone, no leak.
                self.free_list.push(maybe_decoded.into_boxed_slice());
                // SAFETY: `free_list` is append-only until `BundleV2::drop`
                // (after all ParseTasks have completed); the `Box<[u8]>` is heap-stable.
                let decoded: &'static [u8] =
                    unsafe { bun_ptr::detach_lifetime_ref::<[u8]>(self.free_list.last().unwrap()) };
                parse.contents_or_fd = parse_task::ContentsOrFd::Contents(decoded);
                if parse
                    .import_attributes
                    .is_some_and(|it| matches!(it.loader(), Some(Loader::Text | Loader::Binary)))
                {
                    return Some(parse);
                }
                parse.loader = Some(match data_url.decode_mime_type().category {
                    bun_http_types::MimeType::Category::Javascript => Loader::Js,
                    bun_http_types::MimeType::Category::Css => Loader::Css,
                    bun_http_types::MimeType::Category::Json => Loader::Json,
                    _ => parse.loader.unwrap_or(Loader::File),
                });
            }

            Some(parse)
        }

        pub(crate) fn path_with_pretty_initialized(
            &self,
            path: &Fs::Path<'_>,
            target: options::Target,
        ) -> Result<Fs::Path<'a>, Error> {
            generic_path_with_pretty_initialized(
                path,
                target,
                Fs::FileSystem::get().top_level_dir(),
                self.graph.heap,
            )
        }

        /// `path_with_pretty_initialized` for the dev server, where `pretty` is the id of the
        /// module: with a key it ends in the type, as in `d.json with { type: 'text' }`.
        pub(crate) fn dev_server_module_path(
            &self,
            path: &Fs::Path<'_>,
            target: options::Target,
            key_loader: Option<Loader>,
        ) -> Result<Fs::Path<'a>, Error> {
            let mut path = self.path_with_pretty_initialized(path, target)?;
            if let Some(loader) = key_loader
                && self.dev_server.is_some()
            {
                let pretty =
                    Self::pretty_with_key_loader(path.pretty, path.ignored_suffix(), loader);
                path.pretty = self.graph.heap.alloc_slice_copy(&pretty);
            }
            Ok(path)
        }

        /// The dev server's id of a module with a key loader. `pretty` ends in `ignored_suffix`.
        pub fn pretty_with_key_loader(
            pretty: &[u8],
            ignored_suffix: &[u8],
            key_loader: Loader,
        ) -> Vec<u8> {
            let mut id = pretty[..pretty.len() - ignored_suffix.len()].to_vec();
            id.extend_from_slice(&Self::pretty_path_ending(key_loader, ignored_suffix));
            id
        }

        fn reserve_source_indexes_for_bake(&mut self) -> Result<(), Error> {
            let Some(fw) = &self.framework else {
                return Ok(());
            };
            if fw.server_components.is_none() {
                return Ok(());
            }

            // Call this after
            debug_assert!(self.graph.input_files.len() == 1);
            debug_assert!(self.graph.ast.len() == 1);

            self.graph.ast.ensure_unused_capacity(2)?;
            self.graph.input_files.ensure_unused_capacity(2)?;

            // The statics are `LazyLock<Source>` and `Source` is not `Clone`, so
            // rebuild an owned `Source` from the static's clonable fields
            // (`path`, `index`).
            let server_source = bun_ast::Source {
                path: bake::SERVER_VIRTUAL_SOURCE.path,
                index: bake::SERVER_VIRTUAL_SOURCE.index,
                ..Default::default()
            };
            let client_source = bun_ast::Source {
                path: bake::CLIENT_VIRTUAL_SOURCE.path,
                index: bake::CLIENT_VIRTUAL_SOURCE.index,
                ..Default::default()
            };

            // OOM/capacity: fire-and-forget
            let _ = self.graph.input_files.append(crate::Graph::InputFile {
                source: server_source,
                loader: Loader::Js,
                side_effects: bun_ast::SideEffects::NoSideEffectsPureData,
                ..Default::default()
            });
            // OOM/capacity: fire-and-forget
            let _ = self.graph.input_files.append(crate::Graph::InputFile {
                source: client_source,
                loader: Loader::Js,
                side_effects: bun_ast::SideEffects::NoSideEffectsPureData,
                ..Default::default()
            });

            debug_assert!(
                self.graph.input_files.items_source()[Index::BAKE_SERVER_DATA.get() as usize]
                    .index
                    .0
                    == Index::BAKE_SERVER_DATA.get()
            );
            debug_assert!(
                self.graph.input_files.items_source()[Index::BAKE_CLIENT_DATA.get() as usize]
                    .index
                    .0
                    == Index::BAKE_CLIENT_DATA.get()
            );

            let _ = self.graph.ast.append(JSAst::empty_in(self.graph.heap));
            let _ = self.graph.ast.append(JSAst::empty_in(self.graph.heap));
            Ok(())
        }

        // See barrel_imports.rs for barrel optimization implementation.
        // `pub use` is not
        // permitted in `impl` blocks; the underlying fns live in `barrel_imports` and
        // take `&mut BundleV2` directly — callers reach them as free functions.
        // (was: pub use barrel_imports::{apply_barrel_optimization, schedule_barrel_deferred_imports})

        /// Returns true when barrel optimization is enabled. Barrel optimization
        /// can apply to any package with sideEffects: false or listed in
        /// optimize_imports, so it is always enabled during bundling.
        fn is_barrel_optimization_enabled(&self) -> bool {
            true
        }

        // TODO: remove ResolveQueue
        //
        // Moving this to the Bundle thread was a significant perf improvement on Linux for first builds
        //
        // The problem is that module resolution has many mutexes.
        // The downside is cached resolutions are faster to do in threads since they only lock very briefly.
        fn run_resolution_for_parse_task(
            parse_result: &mut parse_task::Result<'a>,
            this: &mut BundleV2<'a>,
            resolve_queue: &mut ResolveQueue<'a>,
        ) {
            let result = match &mut parse_result.value {
                parse_task::ResultValue::Success(r) => r,
                _ => unreachable!(),
            };
            // Capture these before resolveImportRecords, since on error we overwrite
            // parse_result.value (invalidating the `result` pointer).
            let source_index = result.source.index;
            let target = result.ast.target;
            let last_error = this.resolve_import_records(
                &mut ResolveImportRecordCtx {
                    import_records: &mut result.ast.import_records,
                    source: &result.source,
                    loader: result.loader,
                    target,
                    only_records: None,
                    plugin_answer: PluginAnswer::NotAsked,
                },
                resolve_queue,
            );

            if let Some(err) = last_error {
                bun_core::scoped_log!(Bundle, "failed with error: {}", err.name());
                resolve_queue.clear();

                // A failed file's imports are not followed: the queue is cleared
                // above. That includes the records barrel optimization deferred, so
                // a later request must not un-defer them. (The graph row keeps only
                // the records: it has no `target` to resolve them against.)
                for record in result.ast.import_records.iter_mut() {
                    record
                        .flags
                        .remove(bun_ast::ImportRecordFlags::IS_BARREL_DEFERRED);
                }

                // Preserve the parsed import_records on the graph so any plugin
                // onResolve tasks already dispatched for *other* records in this
                // same file can still dereference
                // `graph.ast.items(.import_records)[importer_source_index]` when
                // they complete. Without this, the graph entry stays at
                // JSAst.empty and the deferred plugin callback index-out-of-
                // bounds crashes in BundleV2.onResolve. In a
                // non-dev build the linker never runs after this error
                // (`transpiler.log().errors > 0` aborts before link time). The
                // dev server does link with failed files, but it filters them
                // out by their empty `parts` list and never reads a failed
                // file's import_records, so saving them is safe.
                let result_heap = *result.ast.import_records.allocator();
                this.graph.ast.items_import_records_mut()[source_index.0 as usize] =
                    core::mem::replace(
                        &mut result.ast.import_records,
                        bun_alloc::ArenaVec::new_in(result_heap),
                    );

                // Drops `result.stylesheet` too: `finish_from_bake_dev_server` treats an entry point that has one as parsed CSS.
                parse_result.value = parse_task::ResultValue::Err(parse_task::ResultError {
                    err,
                    step: crate::parse_task::Step::Resolve,
                    log: bun_ast::Log::init(),
                    source_index: bun_ast::Index(source_index.0),
                    target,
                });
            }
        }
    }

    /// What `resolve_import_records` makes of the import of an HTML file.
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum HtmlImport {
        /// An import like any other.
        No,
        /// Server build: the import is the manifest of the page, an entry point of the browser graph.
        Manifest,
        /// The file gets an ordinary row, and `BundleV2::on_load` decides: see `on_load_decides_html_import`.
        AfterOnLoad,
    }

    const DEV_SERVER_HTML_IMPORT_ERROR: &str = "Browser builds cannot import HTML files.";

    /// Who named the path of an entry point.
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum EntryPathSource {
        /// The path is absolute, or a key of `files`.
        Resolver,
        /// The path can be anything.
        OnResolvePlugin,
    }

    /// What `enqueue_unmatched_entry_point` found for an entry point.
    pub(crate) enum EntryPointModule {
        /// `enqueue_entry_item` made the module and added it to `graph.entry_points`.
        New,
        /// Another import or entry point made the module.
        Existing(IndexInt),
        None,
    }

    /// What the `onResolve` plugins said about the import record of a pass.
    pub(crate) enum PluginAnswer<'r, 'a> {
        /// The plugins have not seen the records of this pass.
        NotAsked,
        /// Every callback returned nothing for the one record of this pass. It resolves like any other record.
        Declined,
        /// A callback named the module of the one record of this pass. This stands in for the resolver's answer.
        Path(&'r mut _resolver::Result<'a>),
    }

    pub(crate) struct ResolveImportRecordCtx<'r, 'a> {
        pub(crate) import_records: &'r mut [ImportRecord<'a>],
        pub(crate) source: &'r bun_ast::Source<'a>,
        pub(crate) loader: Loader,
        pub(crate) target: options::Target,
        /// See `only_selected_record`.
        pub(crate) only_records: Option<&'r [u32]>,
        pub(crate) plugin_answer: PluginAnswer<'r, 'a>,
    }

    /// `only_records`: barrel un-deferral passes the ascending indices of the records
    /// it just un-deferred. A missing `source_index` does not mean a record is still
    /// unresolved (external, failed, or waiting for an onResolve plugin).
    #[inline]
    fn only_selected_record(only_records: Option<&[u32]>, record_index: usize) -> bool {
        only_records.is_none_or(|only| only.binary_search(&(record_index as u32)).is_ok())
    }

    impl<'a> BundleV2<'a> {
        /// Resolve all unresolved import records for a module, or only `ctx.only_records`.
        /// Skips records that are already resolved (valid source_index), unused, or internal.
        /// Adds the new modules to `resolve_queue`, returns any fatal error. Also used by `resolve_records_of_parsed_file`.
        pub(crate) fn resolve_import_records(
            &mut self,
            ctx: &mut ResolveImportRecordCtx<'_, 'a>,
            resolve_queue: &mut ResolveQueue<'a>,
        ) -> Option<Error> {
            let heap = self.graph.heap;
            let source = ctx.source;
            let loader = ctx.loader;
            let plugin_resolve_dir = self
                .resolve_dirs_from_plugins
                .get(&source.index.get())
                .copied();
            let source_dir = plugin_resolve_dir.unwrap_or_else(|| source.path.source_dir());
            let only_records = ctx.only_records;
            debug_assert!(only_records.is_none_or(<[u32]>::is_sorted));
            let mut estimated_resolve_queue_count: usize = 0;
            for import_record in ctx.import_records.iter_mut() {
                if import_record
                    .flags
                    .contains(bun_ast::ImportRecordFlags::IS_INTERNAL)
                {
                    import_record.tag = bun_ast::ImportRecordTag::Runtime;
                    import_record.source_index = Index::RUNTIME;
                }

                // For non-dev-server builds, barrel-deferred records need their
                // source_index cleared so they don't get linked. For dev server,
                // skip this — is_unused is also set by ConvertESMExportsForHmr
                // deduplication, and clearing those source_indices breaks module
                // identity (e.g., __esModule on ESM namespace objects).
                if import_record
                    .flags
                    .contains(bun_ast::ImportRecordFlags::IS_UNUSED)
                    && self.dev_server.is_none()
                {
                    import_record.source_index = Index::INVALID;
                }

                estimated_resolve_queue_count += (!(import_record
                    .flags
                    .contains(bun_ast::ImportRecordFlags::IS_INTERNAL)
                    || import_record
                        .flags
                        .contains(bun_ast::ImportRecordFlags::IS_UNUSED)
                    || import_record.source_index.is_valid()))
                    as usize;
            }
            if let Some(only) = only_records {
                estimated_resolve_queue_count = estimated_resolve_queue_count.min(only.len());
            }
            resolve_queue.reserve(estimated_resolve_queue_count);

            let mut last_error: Option<Error> = None;
            let for_dev_server = self.dev_server.is_some();

            'outer: for (i, import_record) in ctx.import_records.iter_mut().enumerate() {
                if !only_selected_record(only_records, i) {
                    continue;
                }

                // Preserve original import specifier before resolution modifies path
                if import_record.original_path.is_empty() {
                    import_record.original_path = import_record.path.text;
                }

                if
                // Don't resolve TypeScript types
                import_record.flags.contains(bun_ast::ImportRecordFlags::IS_UNUSED)
                // Don't resolve the runtime
                || import_record.flags.contains(bun_ast::ImportRecordFlags::IS_INTERNAL)
                // Don't resolve pre-resolved imports
                || import_record.source_index.is_valid()
                {
                    continue;
                }

                // Read before `resolve_import`, which gives some records without a `type` a loader.
                let typed = for_dev_server && import_record.loader.is_some();

                // The dev server does not call `validate_imports`, and takes any message in this log for a failure.
                if for_dev_server
                    && import_record.phase == bun_ast::ImportPhase::Defer
                    && crate::scanned_imports::needs_its_phase(import_record)
                {
                    crate::scanned_imports::report_explicit_phase_import(
                        self.log_for_resolution_failures(
                            source.path.text,
                            self.key_loader_of(source.index.get()),
                            ctx.target.bake_graph(),
                        ),
                        source,
                        import_record,
                        options::Format::InternalBakeDev,
                    );
                    continue;
                }

                if let Some(fw) = &self.framework {
                    // In the dev server, the HMR runtime provides `bun:bake/client` and
                    // `bun:bake/server` to every framework. A production build has their data only
                    // with server components.
                    if fw.server_components.is_some() || self.dev_server.is_some() {
                        let is_server = ctx.target.is_server_side();
                        let src = if is_server {
                            &bake::SERVER_VIRTUAL_SOURCE
                        } else {
                            &bake::CLIENT_VIRTUAL_SOURCE
                        };
                        if import_record.path.text == src.path.pretty {
                            if self.dev_server.is_some() {
                                import_record.flags.insert(
                                    bun_ast::ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS,
                                );
                                import_record.source_index = Index::INVALID;
                            } else {
                                if is_server {
                                    self.graph.kit_referenced_server_data = true;
                                } else {
                                    self.graph.kit_referenced_client_data = true;
                                }
                                import_record.path.namespace = b"bun";
                                import_record.source_index = Index::source(src.index.0);
                            }
                            continue;
                        }
                    }
                }

                if import_record.path.text == b"bun:wrap" {
                    import_record.path.namespace = b"bun";
                    import_record.tag = bun_ast::ImportRecordTag::Runtime;
                    import_record.path.text = b"wrap";
                    import_record.source_index = Index::RUNTIME;
                    continue;
                }

                if ctx.target.is_bun() {
                    if let Some(replacement) = bun_resolve_builtins::HardcodedModule::Alias::get(
                        import_record.path.text,
                        Target::Bun,
                        bun_resolve_builtins::HardcodedModule::Cfg {
                            rewrite_jest_for_tests: self.transpiler.options.rewrite_jest_for_tests,
                        },
                    ) {
                        // When bundling node builtins, remove the "node:" prefix.
                        // This supports special use cases where the bundle is put
                        // into a non-node module resolver that doesn't support
                        // node's prefix. https://github.com/oven-sh/bun/issues/18545
                        import_record.path.text =
                            if replacement.provider == bun_resolve_builtins::Provider::Node {
                                &replacement.path.as_bytes()[5..]
                            } else {
                                replacement.path.as_bytes()
                            };
                        import_record.tag = replacement.tag;
                        import_record.source_index = Index::INVALID;
                        import_record
                            .flags
                            .insert(bun_ast::ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS);
                        continue;
                    }

                    if import_record.path.text.starts_with(b"bun:") {
                        if let Some(builtin) =
                            bun_resolve_builtins::HardcodedModule::Alias::bun_prefixed_builtin(
                                import_record.path.text,
                            )
                        {
                            import_record.path = bun_paths::fs::Path::init(builtin);
                        }
                        import_record.source_index = Index::INVALID;
                        import_record
                            .flags
                            .insert(bun_ast::ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS);

                        // don't link bun
                        continue;
                    }
                }

                // By default, we treat .sqlite files as external.
                if import_record.loader == Some(Loader::Sqlite) {
                    import_record
                        .flags
                        .insert(bun_ast::ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS);
                    continue;
                }

                if import_record.loader == Some(Loader::SqliteEmbedded) {
                    import_record
                        .flags
                        .insert(bun_ast::ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS);
                }

                if self.enqueue_on_resolve_plugin_if_needed(
                    source.index.0,
                    import_record,
                    &source.path,
                    i as u32,
                    ctx.target,
                    &ctx.plugin_answer,
                ) {
                    continue;
                }

                // `bake_graph` is the imported file's graph. Resolution failures are logged under the importer's graph.
                let (bake_graph, target) = if import_record.tag
                    == bun_ast::ImportRecordTag::BakeResolveToSsrGraph
                {
                    let Some(framework) = self.framework.as_ref() else {
                        self.log_for_resolution_failures(source.path.text, self.key_loader_of(source.index.get()), ctx.target.bake_graph()).add_error_fmt(
                            Some(source),
                            import_record.range.loc,
                            format_args!("The 'bunBakeGraph' import attribute cannot be used outside of a Bun Bake bundle"),
                        );
                        continue;
                    };

                    let is_supported = framework
                        .server_components
                        .as_ref()
                        .is_some_and(|sc| sc.separate_ssr_graph);
                    if !is_supported {
                        self.log_for_resolution_failures(source.path.text, self.key_loader_of(source.index.get()), ctx.target.bake_graph()).add_error_fmt(
                            Some(source),
                            import_record.range.loc,
                            format_args!("Framework does not have a separate SSR graph to put this import into"),
                        );
                        continue;
                    }

                    (bake::Graph::Ssr, Target::ServerComponentsSsr)
                } else {
                    (ctx.target.bake_graph(), ctx.target)
                };

                // Check the FileMap first for in-memory files
                if let Some(file_map) = self.file_map
                    && !matches!(ctx.plugin_answer, PluginAnswer::Path(_))
                {
                    if let Some(_file_map_result) = file_map.resolve(
                        heap,
                        source.path.text,
                        plugin_resolve_dir,
                        import_record.path.text,
                        import_record.kind,
                    ) {
                        let mut file_map_result = _file_map_result;
                        let mut path_primary = file_map_result.path_pair.primary;
                        let path_loader = Fs::Path::init(path_primary.text)
                            .loader(&self.transpiler_for_target(target).options.loaders)
                            .unwrap_or(Loader::File);
                        let import_record_loader = path_loader.overridden_by(import_record.loader);
                        import_record.loader = Some(import_record_loader);
                        let key_loader = super::import_record_key_loader(
                            import_record,
                            path_loader,
                            target,
                            for_dev_server && !typed,
                        );

                        if let Some(id) = self
                            .path_to_source_index_map(target)
                            .get_keyed(&path_primary, key_loader)
                        {
                            import_record.source_index = Index::init(id);
                            if import_record.kind == ImportKind::RequireResolve {
                                import_record.path = path_primary;
                            }
                            continue;
                        }

                        let key_path = path_primary;
                        let entry = match resolve_queue.entry_ref_keyed(&key_path, key_loader) {
                            EntryRef::Occupied(task) => {
                                import_record.path = task.path;
                                continue;
                            }
                            EntryRef::Vacant(entry) => entry,
                        };

                        let html_import = if import_record_loader != Loader::Html
                            || !target.is_server_side()
                            || self.dev_server.is_some()
                        {
                            HtmlImport::No
                        } else if self
                            .on_load_decides_html_import(&ctx.plugin_answer, &path_primary)
                        {
                            HtmlImport::AfterOnLoad
                        } else {
                            if import_record.kind == ImportKind::Stmt {
                                import_record.kind = ImportKind::HtmlManifest;
                            }
                            HtmlImport::Manifest
                        };

                        // For virtual files, use the path text as-is (no relative path computation needed).
                        path_primary.pretty = heap.alloc_slice_copy(path_primary.text);
                        import_record.path = path_primary;
                        bun_core::scoped_log!(
                            Bundle,
                            "created ParseTask from FileMap: {}",
                            bstr::BStr::new(&path_primary.text)
                        );
                        file_map_result.path_pair.primary = path_primary;
                        (self.transpiler_for_target(target))
                            .configure_virtual_module(&mut file_map_result);
                        let mut resolve_task = Box::new(ParseTask::init(
                            &file_map_result,
                            file_map_result.path_pair.primary,
                            bun_ast::Index::INVALID,
                            self,
                        ));
                        resolve_task.known_target = match html_import {
                            HtmlImport::Manifest => Target::Browser,
                            _ => target,
                        };
                        match html_import {
                            HtmlImport::No => {}
                            HtmlImport::Manifest => {
                                if self
                                    .generate_server_html_module(
                                        &path_primary,
                                        target,
                                        import_record,
                                    )
                                    .is_err()
                                {
                                    bun_core::out_of_memory();
                                }
                            }
                            HtmlImport::AfterOnLoad => {
                                resolve_task.on_load_decides_html_import = true
                            }
                        }
                        resolve_task.loader = Some(import_record_loader);
                        resolve_task.import_attributes = Some(import_record.attributes);
                        resolve_task.side_effects = bun_ast::SideEffects::HasSideEffects;
                        entry.insert(resolve_task);
                        continue;
                    }
                }

                let mut had_busted_dir_cache = false;
                let resolve_result: _resolver::Result<'a> = 'inner: loop {
                    // The module that an onResolve callback named stands in for the resolver's answer.
                    let resolved = match &mut ctx.plugin_answer {
                        PluginAnswer::Path(answer) => Ok(core::mem::take(&mut **answer)),
                        _ => crate::resolve_import::resolve_import(
                            self.transpiler_for_target(target),
                            heap,
                            source_dir,
                            import_record,
                        ),
                    };
                    match resolved {
                        Ok(r) => break r,
                        Err(err) => {
                            // SAFETY: `self` does not own the log, which is the dev server's log for this
                            // file or the transpiler's log. The code below neither moves nor frees it.
                            let log = unsafe {
                                bun_ptr::detach_lifetime_ref(self.log_for_resolution_failures(
                                    source.path.text,
                                    self.key_loader_of(source.index.get()),
                                    ctx.target.bake_graph(),
                                ))
                            };

                            // Only perform directory busting when hot-reloading is enabled
                            if err == _resolver::Error::ModuleNotFound {
                                if self.bun_watcher.is_some() {
                                    let specifier = import_record.path.text;
                                    // The directory of the source is not where a plugin has it resolve.
                                    let in_plugin_dir = plugin_resolve_dir
                                        .filter(|_| specifier.starts_with(b"."))
                                        .map(|dir| bun_paths::Path::resolve(&[dir, specifier]));
                                    let path_on_disk =
                                        in_plugin_dir.as_deref().map_or(specifier, |path| path);
                                    if !had_busted_dir_cache {
                                        bun_core::scoped_log!(
                                            watcher,
                                            "busting dir cache {} -> {}",
                                            bstr::BStr::new(&source.path.text),
                                            bstr::BStr::new(&import_record.path.text)
                                        );
                                        let resolver =
                                            &mut self.transpiler_for_target(target).resolver;
                                        let busted = resolver.bust_dir_cache_from_specifier(
                                            source.path.text,
                                            path_on_disk,
                                            import_record.kind,
                                        );
                                        let has_new_package = resolver
                                            .bust_dir_cache_of_new_package(
                                                source_dir,
                                                import_record.path.text,
                                                import_record.kind,
                                            );
                                        // Only re-query if we previously had something cached.
                                        if busted || has_new_package {
                                            had_busted_dir_cache = true;
                                            continue 'inner;
                                        }
                                    }
                                    if let Some(dev) = self.dev_server {
                                        // Tell DevServer about the resolution failure.
                                        dev.track_resolution_failure(
                                            source.path.text,
                                            self.key_loader_of(source.index.get()),
                                            &_resolver::path_of_specifier(
                                                path_on_disk,
                                                import_record.kind,
                                            ),
                                            import_record.kind,
                                            bake_graph,
                                            ctx.target.bake_graph(), // use the source file target not the altered one
                                            loader,
                                        )
                                        .expect("oom");
                                    }
                                }
                            }

                            // Disable failing packages from being printed.
                            // This may cause broken code to write.
                            // However, doing this means we tell them all the resolve errors
                            // Rather than just the first one.
                            import_record.path.is_disabled = true;
                            import_record
                                .flags
                                .insert(bun_ast::ImportRecordFlags::WAS_UNRESOLVED);

                            if err == _resolver::Error::ModuleNotFound {
                                let add_error = bun_ast::Log::add_resolve_error_with_text_dupe;

                                if !import_record
                                    .flags
                                    .contains(bun_ast::ImportRecordFlags::HANDLES_IMPORT_ERRORS)
                                    && !self.transpiler.options.ignore_module_resolution_errors
                                {
                                    last_error = Some(err.into());
                                    let notes = (self.transpiler_for_target(target).resolver)
                                        .explain_esm_failure(import_record.kind);
                                    if !notes.is_empty() {
                                        log.add_resolve_error_with_notes(
                                            Some(source),
                                            import_record.range,
                                            format_args!(
                                                "Could not resolve: \"{}\"",
                                                bstr::BStr::new(import_record.path.text)
                                            ),
                                            import_record.path.text,
                                            import_record.kind,
                                            bun_ast::Error::ModuleNotFound,
                                            notes,
                                        );
                                    } else if is_package_path(import_record.path.text) {
                                        if ctx.target == Target::Browser
                                            && options::is_node_builtin(import_record.path.text)
                                        {
                                            add_error(
                                                log,
                                                Some(source),
                                                import_record.range,
                                                format_args!(
                                                    "Browser build cannot {} Node.js builtin: \"{}\"{}",
                                                    bstr::BStr::new(
                                                        import_record.kind.error_label()
                                                    ),
                                                    bstr::BStr::new(&import_record.path.text),
                                                    if self.dev_server.is_none() {
                                                        ". To use Node.js builtins, set target to 'node' or 'bun'"
                                                    } else {
                                                        ""
                                                    },
                                                ),
                                                import_record.path.text,
                                                import_record.kind,
                                            );
                                        } else if !ctx.target.is_bun()
                                            && (import_record.path.text == b"bun"
                                                || import_record.path.text.starts_with(b"bun:"))
                                        {
                                            add_error(
                                                log,
                                                Some(source),
                                                import_record.range,
                                                format_args!(
                                                    "Browser build cannot {} Bun builtin: \"{}\"{}",
                                                    bstr::BStr::new(
                                                        import_record.kind.error_label()
                                                    ),
                                                    bstr::BStr::new(&import_record.path.text),
                                                    if self.dev_server.is_none() {
                                                        ". When bundling for Bun, set target to 'bun'"
                                                    } else {
                                                        ""
                                                    },
                                                ),
                                                import_record.path.text,
                                                import_record.kind,
                                            );
                                        } else {
                                            add_error(
                                                log,
                                                Some(source),
                                                import_record.range,
                                                format_args!(
                                                    "Could not resolve: \"{}\". Maybe you need to \"bun install\"?",
                                                    bstr::BStr::new(&import_record.path.text)
                                                ),
                                                import_record.path.text,
                                                import_record.kind,
                                            );
                                        }
                                    } else {
                                        let top_level_dir = Fs::FileSystem::get().top_level_dir();
                                        let text = import_record.path.text;
                                        let below_root = (text.strip_prefix(top_level_dir))
                                            .filter(|_| loader == Loader::Html)
                                            .map(bun_paths::to_portable);
                                        let specifier_to_use =
                                            below_root.as_deref().unwrap_or(text);
                                        add_error(
                                            log,
                                            Some(source),
                                            import_record.range,
                                            format_args!(
                                                "Could not resolve: \"{}\"",
                                                bstr::BStr::new(specifier_to_use)
                                            ),
                                            specifier_to_use,
                                            import_record.kind,
                                        );
                                    }
                                }
                            } else {
                                let report = !import_record
                                    .flags
                                    .contains(bun_ast::ImportRecordFlags::HANDLES_IMPORT_ERRORS)
                                    && !self.transpiler.options.ignore_module_resolution_errors;
                                let ours = log_unhandled_resolve_error(
                                    log,
                                    Some(source),
                                    import_record.range,
                                    err,
                                    import_record.path.text,
                                    import_record.kind,
                                    report,
                                );
                                if !ours || report {
                                    last_error = Some(err.into());
                                }
                            }
                            continue 'outer;
                        }
                    }
                };
                // if there were errors, lets go ahead and collect them all
                if last_error.is_some() {
                    continue;
                }

                let Some(path) = resolve_result.path_const() else {
                    import_record.path.is_disabled = true;
                    import_record.source_index = Index::INVALID;
                    continue;
                };

                if resolve_result.flags.is_external() {
                    if resolve_result.flags.external_kind()
                        == bun_resolver::ExternalKind::ExternalRewritePath
                        && !strings::eql_long(
                            resolve_result.path_pair.primary.text,
                            import_record.path.text,
                        )
                    {
                        import_record.path = resolve_result.path_pair.primary;
                    }
                    import_record.flags.set(
                        bun_ast::ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS,
                        resolve_result.primary_side_effects_data
                            != bun_ast::SideEffects::HasSideEffects,
                    );
                    import_record
                        .flags
                        .insert(bun_ast::ImportRecordFlags::IS_EXTERNAL);
                    continue;
                }

                // A module in a plugin's namespace has no path that `require.resolve()` could give.
                if import_record.kind == ImportKind::RequireResolve && !path.is_file() {
                    continue;
                }

                // A disabled module is empty under any `type`: it stays one module.
                let typed = typed && path.namespace != crate::resolve_import::DISABLED_NAMESPACE;
                // The path's loader and the key of a record with a written `type`. A record that the
                // dev server's cache answers below leaves with its loader and `KEYED_BY_LOADER` set.
                let typed_key = if typed {
                    let path_loader = path
                        .loader(&self.transpiler_for_target(target).options.loaders)
                        .unwrap_or(Loader::File);
                    import_record.loader = Some(path_loader.overridden_by(import_record.loader));
                    let key_loader =
                        super::import_record_key_loader(import_record, path_loader, target, false);
                    Some((path_loader, key_loader))
                } else {
                    None
                };

                let mut html_import = HtmlImport::No;
                if let Some(dev_server) = self.dev_server_handle() {
                    'brk: {
                        let is_html_import = path.loader(&self.transpiler.options.loaders)
                            == Some(Loader::Html)
                            && matches!(import_record.loader, None | Some(Loader::Html));
                        if is_html_import
                            && self.on_load_decides_html_import(&ctx.plugin_answer, path)
                        {
                            html_import = HtmlImport::AfterOnLoad;
                            break 'brk;
                        } else if is_html_import {
                            // This use case is currently not supported. This error
                            // blocks an assertion failure because the DevServer
                            // reserves the HTML file's spot in IncrementalGraph for the
                            // route definition.
                            let log = self.log_for_resolution_failures(
                                source.path.text,
                                self.key_loader_of(source.index.get()),
                                ctx.target.bake_graph(),
                            );
                            log.add_range_error_fmt(
                                Some(source),
                                import_record.range,
                                format_args!("{}", DEV_SERVER_HTML_IMPORT_ERROR),
                            );
                            continue 'outer;
                        }

                        if loader.is_css() {
                            // Do not use cached files for CSS.
                            break 'brk;
                        }

                        import_record.source_index = Index::INVALID;
                        let record_key_loader = typed_key.and_then(|(_, key_loader)| key_loader);

                        if path.namespace == crate::resolve_import::DISABLED_NAMESPACE
                            && let Ok(path) = self.path_with_pretty_initialized(path, target)
                            && loader != Loader::Html
                            && (dev_server.is_file_cached(
                                path.key_for_incremental_graph(),
                                record_key_loader,
                                bake_graph,
                            ))
                            .is_some()
                        {
                            import_record.path = path;
                            continue 'outer;
                        }

                        // An onResolve callback can name a module that the watcher never reports: the cache cannot tell when it is stale.
                        if !matches!(ctx.plugin_answer, PluginAnswer::Path(_))
                            && let Some(entry) =
                                dev_server.is_file_cached(path.text, record_key_loader, bake_graph)
                        {
                            let rel = bun_paths::Path::relative(
                                Fs::FileSystem::get().top_level_dir(),
                                path.text,
                            )
                            .into_portable();
                            // A cached JSON or text module is also an `Asset`, but it has no asset URL.
                            if loader == Loader::Html
                                && entry.kind == bake_types::CacheKind::Asset
                                && let Some(hash) =
                                    dev_server.asset_hash(path.text, record_key_loader)
                            {
                                // Overload `path.text` to point to the final URL
                                // This information cannot be queried while printing because a lock wouldn't get held.
                                import_record.path.text = path.text;
                                import_record.path.namespace = b"file";
                                import_record.path.pretty = self.arena().alloc_slice_copy(
                                    format!(
                                        "{}/{}{}",
                                        bake_types::ASSET_PREFIX,
                                        bun_core::fmt::bytes_to_hex_lower_string(
                                            &hash.to_ne_bytes()
                                        ),
                                        bstr::BStr::new(bun_paths::extension(path.text)),
                                    )
                                    .as_bytes(),
                                );
                                import_record.path.is_disabled = false;
                            } else {
                                import_record.path.text = path.text;
                                import_record.path.pretty = self.arena().alloc_slice_copy(&rel);
                                import_record.path = self
                                    .dev_server_module_path(
                                        path,
                                        target,
                                        import_record.key_loader(),
                                    )
                                    .expect("oom");
                                if loader == Loader::Html
                                    || entry.kind == bake_types::CacheKind::Css
                                {
                                    import_record.path.is_disabled = true;
                                }
                            }
                            continue 'outer;
                        }
                    }
                }

                let path_loader = match typed_key {
                    Some((path_loader, _)) => path_loader,
                    None => path
                        .loader(&self.transpiler_for_target(target).options.loaders)
                        .unwrap_or(Loader::File),
                };
                let import_record_loader = 'brk: {
                    let resolved_loader = path_loader.overridden_by(import_record.loader);
                    // When an HTML file references a URL asset (e.g. <link rel="manifest" href="./manifest.json" />),
                    // the file must be copied to the output directory as-is. If the resolved loader would
                    // parse/transform the file (e.g. .json, .toml) rather than copy it, force the .file loader
                    // so that `shouldCopyForBundling()` returns true and the asset is emitted.
                    // Only do this for HTML sources — CSS url() imports should retain their original behavior.
                    if loader == Loader::Html
                        && import_record.kind == ImportKind::Url
                        && !resolved_loader.should_copy_for_bundling()
                        && !resolved_loader.is_javascript_like()
                        && !resolved_loader.is_css()
                        && resolved_loader != Loader::Html
                    {
                        break 'brk Loader::File;
                    }
                    break 'brk resolved_loader;
                };
                import_record.loader = Some(import_record_loader);

                if import_record_loader == Loader::Html
                    && target.is_server_side()
                    && self.dev_server.is_none()
                {
                    html_import = HtmlImport::Manifest;
                }

                let key_loader = match typed_key {
                    Some((_, key_loader)) => key_loader,
                    None => super::import_record_key_loader(
                        import_record,
                        path_loader,
                        target,
                        for_dev_server && !typed,
                    ),
                };

                if let Some(id) = self
                    .path_to_source_index_map(target)
                    .get_keyed(path, key_loader)
                {
                    if self.dev_server.is_some() && loader != Loader::Html {
                        import_record.path =
                            self.graph.input_files.items_source()[id as usize].path;
                    } else {
                        import_record.source_index = Index::init(id);
                        if import_record.kind == ImportKind::RequireResolve {
                            import_record.path = self
                                .path_with_pretty_initialized(path, target)
                                .expect("oom");
                        }
                    }
                    continue;
                }

                if html_import == HtmlImport::Manifest {
                    if self.on_load_decides_html_import(&ctx.plugin_answer, path) {
                        html_import = HtmlImport::AfterOnLoad;
                    } else if import_record.kind == ImportKind::Stmt {
                        // The linker wraps or splits what a `require()` or an `import()` loads, and looks at its kind for that.
                        import_record.kind = ImportKind::HtmlManifest;
                    }
                }

                let entry = match resolve_queue.entry_ref_keyed(path, key_loader) {
                    EntryRef::Occupied(task) => {
                        import_record.path = task.path;
                        continue;
                    }
                    EntryRef::Vacant(entry) => entry,
                };

                let jsx_development = self
                    .transpiler_for_target(target)
                    .options
                    .forced_jsx_development();
                import_record.path = self
                    .dev_server_module_path(path, target, key_loader)
                    .expect("oom");
                bun_core::scoped_log!(Bundle, "created ParseTask: {}", bstr::BStr::new(&path.text));
                let mut resolve_task = Box::new(ParseTask::init(
                    &resolve_result,
                    import_record.path,
                    bun_ast::Index::INVALID,
                    self,
                ));

                resolve_task.known_target = if html_import == HtmlImport::Manifest
                    || import_record.kind == ImportKind::HtmlManifest
                {
                    Target::Browser
                } else {
                    target
                };

                resolve_task.jsx = resolve_result.jsx.clone();
                resolve_task.jsx.development = jsx_development;

                resolve_task.loader = Some(import_record_loader);
                resolve_task.import_attributes = Some(import_record.attributes);
                if let Some(secondary) = &resolve_result.path_pair.secondary {
                    if !secondary.is_disabled
                        && !core::ptr::eq(secondary, path)
                        && !strings::eql_long(secondary.text, path.text)
                    {
                        resolve_task.secondary_path_for_commonjs_interop = Some(*secondary);
                    }
                }

                match html_import {
                    HtmlImport::No => {}
                    HtmlImport::Manifest => {
                        // `path` can still lack its pretty form.
                        let page = import_record.path;
                        self.generate_server_html_module(&page, target, import_record)
                            .expect("unreachable");
                    }
                    HtmlImport::AfterOnLoad => resolve_task.on_load_decides_html_import = true,
                }
                entry.insert(resolve_task);
            }

            last_error
        }

        /// Process a resolve queue: create input file slots and schedule parse tasks.
        /// Returns the number of newly scheduled tasks (for pending_items accounting).
        pub(crate) fn process_resolve_queue(
            &mut self,
            resolve_queue: &mut ResolveQueue<'a>,
            target: options::Target,
            importer_source_index: IndexInt,
        ) -> i32 {
            let mut diff: i32 = 0;
            // reshaped for borrowck — `graph` and the
            // path map are both needed across the loop body. We (a) capture a raw self ptr for
            // ParseTask.ctx, (b) hoist dev_server check, and (c) scope the map
            // borrow to the `build_graphs` field so later `self.graph.*` writes don't overlap.
            let self_ptr = Some(bun_ptr::ParentRef::from_ref_mut(self));
            let dev_server_is_none = self.dev_server.is_none();
            let tasks = resolve_queue.drain();
            let count = tasks.size_hint().0;
            self.graph.build_graphs[target].reserve(count);
            bun_core::handle_oom(self.graph.input_files.ensure_unused_capacity(count));
            // A row is a kilobyte to copy, and costs nothing until it is written.
            let rows = self.graph.ast.len() + count;
            if rows > self.graph.ast.capacity() {
                bun_core::handle_oom(self.graph.ast.set_capacity(3 * rows));
            }
            for (key_namespace, key_text, key_loader, mut new_task) in tasks {
                let loader = new_task.loader.unwrap_or_else(|| {
                    new_task
                        .path
                        .loader(&self.transpiler.options.loaders)
                        .unwrap_or(Loader::File)
                });
                let is_html_entrypoint = loader == Loader::Html
                    && target.is_server_side()
                    && dev_server_is_none
                    && !new_task.on_load_decides_html_import;
                let map: &mut PathToSourceIndexMap = if is_html_entrypoint {
                    &mut self.graph.build_graphs[Target::Browser]
                } else {
                    &mut self.graph.build_graphs[target]
                };
                let existing = map.get_or_put_key(key_namespace, &key_text, key_loader);

                if !existing.found_existing {
                    let mut new_input_file = crate::Graph::InputFile {
                        source: bun_ast::Source::init_empty_file(new_task.path.text),
                        side_effects: new_task.side_effects,
                        secondary_path: if let Some(secondary_path) =
                            &new_task.secondary_path_for_commonjs_interop
                        {
                            bun_alloc::AstAlloc::vec_from_slice(secondary_path.text)
                        } else {
                            bun_alloc::AstAlloc::vec()
                        },
                        key_loader,
                        ..Default::default()
                    };

                    self.graph.has_any_secondary_paths = self.graph.has_any_secondary_paths
                        || !new_input_file.secondary_path.is_empty();
                    self.graph.has_any_key_loaders =
                        self.graph.has_any_key_loaders || key_loader.is_some();

                    new_input_file.source.index =
                        bun_ast::Index(self.graph.input_files.len() as u32);
                    new_input_file.source.path = new_task.path;
                    new_input_file.loader = loader;
                    let new_source_index: u32 = new_input_file.source.index.0;
                    new_task.source_index = bun_ast::Index(new_source_index);
                    new_task.ctx = self_ptr;
                    *existing.value_ptr = new_task.source_index.get();

                    diff += 1;

                    self.graph
                        .input_files
                        .append(new_input_file)
                        .expect("unreachable");
                    let _ = self.graph.ast.append(JSAst::empty_in(self.graph.heap)); // OOM/capacity: fire-and-forget

                    if is_html_entrypoint {
                        self.ensure_client_transpiler();
                        self.graph
                            .entry_points
                            .push(bun_ast::Index(new_source_index));
                    }

                    let Some(new_task) =
                        self.enqueue_on_load_plugin_if_needed(new_task, key_loader)
                    else {
                        continue;
                    };

                    if loader.should_copy_for_bundling() {
                        let additional_files: &mut bun_alloc::AstVec<crate::AdditionalFile> =
                            &mut self.graph.input_files.items_additional_files_mut()
                                [importer_source_index as usize];
                        additional_files.push(crate::AdditionalFile::SourceIndex(
                            new_task.source_index.get(),
                        ));
                        self.graph.input_files.items_side_effects_mut()
                            [new_task.source_index.get() as usize] =
                            bun_ast::SideEffects::NoSideEffectsPureData;
                        self.graph.estimated_file_loader_count += 1;
                    }

                    self.graph.pool().schedule(new_task);
                } else if loader.should_copy_for_bundling() {
                    let existing_idx = *existing.value_ptr;
                    let additional_files: &mut bun_alloc::AstVec<crate::AdditionalFile> =
                        &mut self.graph.input_files.items_additional_files_mut()
                            [importer_source_index as usize];
                    additional_files.push(crate::AdditionalFile::SourceIndex(existing_idx));
                    self.graph.estimated_file_loader_count += 1;
                }
            }
            diff
        }
    }

    /// Argument struct for `patch_import_record_source_indices` — pulled out so the
    /// borrow of `import_records` (a column of `graph.ast`) doesn't overlap the
    /// `&mut self` the body needs for `path_to_source_index_map`.
    #[derive(Clone, Copy)]
    pub struct PatchImportRecordsCtx<'a> {
        pub(crate) source_path: Fs::Path<'a>,
        pub(crate) source_key_loader: Option<Loader>,
        pub(crate) loader: Loader,
        pub(crate) target: options::Target,
        pub(crate) redirect_import_record_index: u32,
        /// See `only_selected_record`. `Some` also saves the source indices regardless
        /// of dev_server/loader: the barrel BFS follows them.
        pub(crate) only_records: Option<&'a [u32]>,
    }

    impl<'a> BundleV2<'a> {
        /// Patch source_index on import records from pathToSourceIndexMap. Called after
        /// processResolveQueue has registered new modules.
        pub(crate) fn patch_import_record_source_indices(
            &mut self,
            import_records: &mut import_record::List,
            ctx: &PatchImportRecordsCtx,
        ) {
            // Borrowck rejects holding a `&self.graph` alias
            // across the `&mut self.graph.build_graphs[...]` borrow
            // below, so address the disjoint `self.graph.*` fields directly instead.
            let input_file_loaders = self.graph.input_files.items_loader();
            debug_assert!(ctx.only_records.is_none_or(<[u32]>::is_sorted));
            let save_import_record_source_index = ctx.only_records.is_some()
                || self.dev_server.is_none()
                || ctx.loader == Loader::Html
                || ctx.loader.is_css();

            // Inlined `self.path_to_source_index_map(ctx.target)` (== `&mut self.graph.build_graphs[target]`)
            // so borrowck sees it as disjoint from `self.graph.input_files` above.
            let path_to_source_index_map = &mut self.graph.build_graphs[ctx.target];
            let mut patch = |i: usize, record: &mut ImportRecord| {
                let key_loader = record.key_loader();
                if let Some(source_index) =
                    path_to_source_index_map.get_keyed(&record.path, key_loader)
                    && !record.flags.intersects(
                        bun_ast::ImportRecordFlags::AT_ON_RESOLVE_PLUGINS
                            | bun_ast::ImportRecordFlags::IS_EXTERNAL,
                    )
                {
                    if save_import_record_source_index
                        || input_file_loaders[source_index as usize].is_css()
                    {
                        record.source_index.0 = source_index;
                    }

                    if let Some(compare) = get_redirect_id(ctx.redirect_import_record_index) {
                        // `report_conflicting_attributes` has to find every import of such a file.
                        let depends_on_attributes = |own: IndexInt| {
                            self.graph.input_files.items_flags()[own as usize]
                                .contains(crate::Graph::InputFileFlags::DEPENDS_ON_ATTRIBUTES)
                        };
                        if compare == i as u32
                            && !path_to_source_index_map
                                .get_keyed(&ctx.source_path, ctx.source_key_loader)
                                .is_some_and(depends_on_attributes)
                        {
                            path_to_source_index_map.put_keyed(
                                &ctx.source_path,
                                ctx.source_key_loader,
                                source_index,
                            );
                        }
                    }
                }
            };
            let import_records = import_records.as_mut_slice();
            match ctx.only_records {
                None => {
                    for (i, record) in import_records.iter_mut().enumerate() {
                        patch(i, record);
                    }
                }
                Some(only) => {
                    for &i in only {
                        patch(i as usize, &mut import_records[i as usize]);
                    }
                }
            }
        }

        /// The late pass for `records` of a parsed file (ascending; the one record of a plugin answer). Returns the number of new parse tasks.
        pub(crate) fn resolve_records_of_parsed_file(
            &mut self,
            importer: IndexInt,
            target: options::Target,
            records: &[u32],
            plugin_answer: PluginAnswer<'_, 'a>,
        ) -> i32 {
            let idx = importer as usize;
            let loader = self.graph.input_files.items_loader()[idx];
            // Move the records out so the `&mut self` calls below don't alias `graph.ast`.
            let heap = self.graph.heap;
            let mut import_records = core::mem::replace(
                &mut self.graph.ast.items_import_records_mut()[idx],
                bun_alloc::ArenaVec::new_in(heap),
            );
            let declined = matches!(plugin_answer, PluginAnswer::Declined);
            // The record that the plugins answered.
            let answered = match plugin_answer {
                PluginAnswer::NotAsked => None,
                PluginAnswer::Declined | PluginAnswer::Path(_) => {
                    let i = records[0] as usize;
                    if i >= import_records.len() {
                        debug_assert!(false, "an onResolve answer names a record of its importer");
                        self.graph.ast.items_import_records_mut()[idx] = import_records;
                        return 0;
                    }
                    let record = &mut import_records.as_mut_slice()[i];
                    debug_assert!(
                        !record.source_index.is_valid(),
                        "only the answer gives a record at the onResolve plugins its module"
                    );
                    record
                        .flags
                        .remove(bun_ast::ImportRecordFlags::AT_ON_RESOLVE_PLUGINS);
                    Some(i)
                }
            };
            // A copy: the row stays in place, because the pass reads it when a file imports itself.
            let source = {
                let row = &self.graph.input_files.items_source()[idx];
                bun_ast::Source {
                    path: row.path,
                    contents: row.contents.clone(),
                    index: row.index,
                    ..Default::default()
                }
            };

            let (pass_records, only_records): (&mut [ImportRecord<'a>], Option<&[u32]>) =
                match answered {
                    // The plugins answered one record: the pass visits it alone.
                    Some(i) => (
                        core::slice::from_mut(&mut import_records.as_mut_slice()[i]),
                        None,
                    ),
                    None => (import_records.as_mut_slice(), Some(records)),
                };
            // One queue serves every late pass: most of them add no module, or one.
            let mut resolve_queue = core::mem::take(&mut self.late_resolve_queue);
            let last_error = self.resolve_import_records(
                &mut ResolveImportRecordCtx {
                    import_records: pass_records,
                    source: &source,
                    loader,
                    target,
                    only_records,
                    plugin_answer,
                },
                &mut resolve_queue,
            );

            let scheduled = self.process_resolve_queue(&mut resolve_queue, target, importer);
            resolve_queue.clear();
            self.late_resolve_queue = resolve_queue;

            // The pass gave the answered record a module that exists. Its path is still the specifier as written, which can name another module.
            let has_module =
                answered.is_some_and(|i| import_records.as_slice()[i].source_index.is_valid());
            if !has_module {
                self.patch_import_record_source_indices(
                    &mut import_records,
                    &PatchImportRecordsCtx {
                        source_path: source.path,
                        source_key_loader: self.graph.input_files.items_key_loader()[idx],
                        loader,
                        target,
                        redirect_import_record_index: match answered {
                            Some(_) => self.graph.ast.items_redirect_import_record_index()[idx],
                            None => u32::MAX,
                        },
                        only_records: Some(records),
                    },
                );
            }

            if let Some(i) = answered {
                if last_error.is_some() && self.dev_server.is_some() {
                    // The dev server links failed files too, and skips a file that has no parts.
                    self.graph.ast.items_parts_mut()[idx].forget_elements();
                }
                let made = import_records.as_slice()[i].source_index;
                if declined && scheduled > 0 && made.is_valid() {
                    let row = made.get() as usize;
                    let made_loader = self.graph.input_files.items_loader()[row];
                    let made_path = self.graph.input_files.items_source()[row].path;
                    let made_key_loader = self.graph.input_files.items_key_loader()[row];
                    self.share_stylesheet_source_index_across_graphs(
                        target,
                        made_loader,
                        &made_path,
                        made_key_loader,
                        made.get(),
                    );
                }
            }

            self.graph.ast.items_import_records_mut()[idx] = import_records;

            scheduled
        }

        /// The lazy export of a page's manifest, for the row `source_index`: what a server-side import of an HTML file points at.
        fn html_import_manifest_ast(
            &mut self,
            path: &Fs::Path<'a>,
            source_index: IndexInt,
            target: options::Target,
        ) -> Result<(&'a bun_ast::Source<'a>, JSAst<'a>), Error> {
            let heap = self.graph.heap;
            let empty_html_file_source: &mut bun_ast::Source = heap.alloc(bun_ast::Source {
                path: *path,
                index: bun_ast::Index(source_index),
                contents: std::borrow::Cow::Borrowed(&b""[..]),
                ..Default::default()
            });
            let mut js_parser_options = bun_js_parser::ParserOptions::init(
                self.transpiler_for_target(target).options.jsx.clone(),
                Loader::Html,
            );
            js_parser_options.bundle = true;

            let unique_key: &[u8] = self.arena().alloc_slice_copy(
                format!(
                    "{}",
                    chunk::UniqueKey {
                        prefix: self.unique_key,
                        kind: chunk::QueryKind::HtmlImport,
                        index: self.graph.html_imports.len() as u32,
                    },
                )
                .as_bytes(),
            );

            let transpiler = self.transpiler_for_target(target);
            // SAFETY: `define` lives for `'a` (owned by the Transpiler).
            let define = unsafe { bun_ptr::detach_lifetime_ref(&*transpiler.options.define) };

            let ast_for_html_entrypoint = JSAst::init(
                bun_js_parser::new_lazy_export_ast(
                    heap,
                    define,
                    js_parser_options,
                    transpiler.log(),
                    Expr::init(
                        E::EString {
                            data: unique_key.into(),
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    ),
                    empty_html_file_source,
                    // We replace this runtime API call's ref later via .link on the Symbol.
                    b"__jsonParse",
                )
                .ok_or(Error::ParserError)?,
            );
            Ok((empty_html_file_source, ast_for_html_entrypoint))
        }

        fn generate_server_html_module(
            &mut self,
            path: &Fs::Path<'a>,
            target: options::Target,
            import_record: &mut ImportRecord,
        ) -> Result<(), Error> {
            // Create a separate "virtual" module that becomes the manifest later on, and add it to the graph.
            let fake_source_index = self.graph.input_files.len() as u32;
            let (empty_html_file_source, ast_for_html_entrypoint) =
                self.html_import_manifest_ast(path, fake_source_index, target)?;

            let fake_input_file = crate::Graph::InputFile {
                source: empty_html_file_source.clone(),
                side_effects: bun_ast::SideEffects::NoSideEffectsPureData,
                ..Default::default()
            };

            self.graph.input_files.append(fake_input_file)?;
            let _ = self.graph.ast.append(ast_for_html_entrypoint); // OOM/capacity: fire-and-forget

            import_record.source_index = Index::init(fake_source_index);
            self.path_to_source_index_map(target)
                .put_path(path, fake_source_index);
            self.graph.html_imports.push(fake_source_index);
            self.ensure_client_transpiler();
            Ok(())
        }

        /// An onLoad plugin left an imported HTML file HTML: makes the manifest (server build) or reports the dev server error. False: nothing to schedule.
        fn html_import_after_on_load(&mut self, task: &mut ParseTask<'_>) -> bool {
            task.on_load_decides_html_import = false;
            let manifest_index = task.source_index.get();
            let target = task.known_target;
            let path = self.graph.input_files.items_source()[manifest_index as usize].path;
            let side_effects = task.side_effects;

            // The imports that waited: the records that point at the row.
            let is_dev_server = self.dev_server.is_some();
            let mut waited: Vec<(usize, bun_ast::Range)> = Vec::new();
            for (importer, records) in self
                .graph
                .ast
                .items_import_records_mut()
                .iter_mut()
                .enumerate()
            {
                for record in records.as_mut_slice() {
                    if record.source_index.get() != manifest_index {
                        continue;
                    }
                    if is_dev_server {
                        record.source_index = Index::INVALID;
                        waited.push((importer, record.range));
                    } else if record.kind == ImportKind::Stmt {
                        record.kind = ImportKind::HtmlManifest;
                    }
                }
            }

            if is_dev_server {
                for (importer, range) in waited {
                    let importer_path = self.graph.input_files.items_source()[importer].path.text;
                    let importer_graph = self.graph.ast.items_target()[importer].bake_graph();
                    let importer_key_loader = self.graph.input_files.items_key_loader()[importer];
                    let log = Self::log_for_resolution_failures_impl(
                        &mut self.dev_server,
                        &mut self.transpiler,
                        importer_path,
                        importer_key_loader,
                        importer_graph,
                    );
                    log.add_range_error_fmt(
                        Some(&self.graph.input_files.items_source()[importer]),
                        range,
                        format_args!("{}", DEV_SERVER_HTML_IMPORT_ERROR),
                    );
                }
                // The file has no module. A later import of it makes a new row and gets the same error.
                self.graph
                    .path_to_source_index_map(target)
                    .remove_path(&path);
                return false;
            }

            let Ok((_, manifest_ast)) =
                self.html_import_manifest_ast(&path, manifest_index, target)
            else {
                return true;
            };
            let row = manifest_index as usize;
            self.graph.ast.set(row, manifest_ast);
            self.graph.input_files.items_side_effects_mut()[row] =
                bun_ast::SideEffects::NoSideEffectsPureData;
            self.graph.input_files.items_loader_mut()[row] = Loader::default();
            self.graph.html_imports.push(manifest_index);
            self.ensure_client_transpiler();

            let page_index = self.graph.input_files.len() as u32;
            {
                let EntryRef::Vacant(entry) = self
                    .graph
                    .path_to_source_index_map(Target::Browser)
                    .entry_ref_keyed(&path, None)
                else {
                    return false;
                };
                entry.insert(page_index);
            }
            self.graph
                .input_files
                .append(crate::Graph::InputFile {
                    source: bun_ast::Source {
                        path,
                        contents: std::borrow::Cow::Borrowed(&b""[..]),
                        index: bun_ast::Index(page_index),
                        ..Default::default()
                    },
                    loader: Loader::Html,
                    side_effects,
                    ..Default::default()
                })
                .expect("oom");
            let _ = self.graph.ast.append(JSAst::empty_in(self.graph.heap)); // OOM/capacity: fire-and-forget
            self.graph.entry_points.push(bun_ast::Index(page_index));

            task.source_index = bun_ast::Index(page_index);
            task.known_target = Target::Browser;
            true
        }
    }

    impl<'a> BundleV2<'a> {
        /// A load handed to the plugins called `.defer()`: its scan-counter unit is parked in
        /// `deferred_pending` until the deferred batch runs or its answer arrives. Bundle thread.
        pub fn on_notify_defer(&mut self) {
            self.thread_lock.assert_locked();
            self.answer_taken();
            self.graph.deferred_pending += 1;
            self.decrement_scan_counter();
        }

        #[inline(never)]
        pub(crate) fn on_parse_task_complete(
            mut parse_result: Box<parse_task::Result<'a>>,
            this: &mut BundleV2<'a>,
        ) {
            bun_removable_features::removable_definition!(Bundler, Self::on_parse_task_complete);
            let _trace = crate::perf::trace("Bundler.onParseTaskComplete");
            // Borrowck rejects holding a `&this.graph` alias
            // across the `this.*` method calls below (each takes
            // `&mut BundleV2`), so re-borrow `this.graph` at each use site instead.
            if parse_result.external.function.is_some() {
                let source = parse_result.value.source_index();
                let loader: Loader = this.graph.input_files.items_loader()[source as usize];
                // `InputFile.arena` column dropped in the Rust port;
                // stash the finalizer regardless so plugin-owned bytes are freed.
                let _ = loader;
                this.finalizers
                    .push(core::mem::take(&mut parse_result.external));
            }

            let mut diff: i32 = -1;
            // The pending-items adjustment is
            // hoisted to tail position (see end of fn) so a deferred closure doesn't
            // double-borrow `graph`/`this`.

            let mut resolve_queue = ResolveQueue::default();
            let mut process_log = true;

            if matches!(parse_result.value, parse_task::ResultValue::Success(_)) {
                barrel_imports::apply_barrel_optimization(this, &mut parse_result);
                Self::run_resolution_for_parse_task(&mut parse_result, this, &mut resolve_queue);
                if matches!(parse_result.value, parse_task::ResultValue::Err(_)) {
                    process_log = false;
                }
            }

            // To minimize contention, watchers are appended on the bundle thread.
            if let Some(bun_watcher) = &this.bun_watcher {
                if let Some(file) = parse_result.file_to_watch.take() {
                    let source_index = parse_result.value.source_index();
                    // borrowck — read the source path before
                    // `should_add_watcher(&self)` so the column borrow is released.
                    let source_path = this.graph.input_files.items_source()[source_index as usize]
                        .path
                        .text;
                    if this.should_add_watcher(source_path) {
                        match file {
                            bun_sys::MaybeOwnedFile::Borrowed(_) => {
                                let _ = bun_watcher.add_file_by_path_slow(source_path);
                            }
                            bun_sys::MaybeOwnedFile::Owned(file) => {
                                let hash = bun_wyhash::hash(source_path) as u32;
                                let _ = match Fs::as_interned_path(source_path) {
                                    Some(path) if !cfg!(windows) => {
                                        bun_watcher.add_file_static(Some(file), path, hash)
                                    }
                                    _ => bun_watcher.add_file(Some(file), source_path, hash),
                                };
                            }
                        }
                    }
                }
            }

            // By value: `value` must drop before `on_after_decrement_scan_counter`, which can free the bundle.
            match parse_result.value {
                parse_task::ResultValue::Empty {
                    source_index: empty_source_index,
                } => {
                    let empty_idx = empty_source_index.get() as usize;
                    this.graph.input_files.items_side_effects_mut()[empty_idx] =
                        bun_ast::SideEffects::NoSideEffectsEmptyAst;
                    if cfg!(debug_assertions) {
                        bun_core::scoped_log!(
                            Bundle,
                            "onParse({}, {}) = empty",
                            empty_idx,
                            bstr::BStr::new(
                                &this.graph.input_files.items_source()[empty_idx].path.text
                            )
                        );
                    }
                }
                parse_task::ResultValue::Success(mut result) => {
                    result.log.append_to(this.transpiler.log());

                    this.has_any_top_level_await_modules = this.has_any_top_level_await_modules
                        || !result.ast.top_level_await_keyword.is_empty();

                    // Warning: `input_files` and `ast` arrays may resize in this function call
                    // It is not safe to cache slices from them.
                    let result_source_index = result.source.index.0 as usize;
                    core::mem::swap(
                        &mut this.graph.input_files.items_source_mut()[result_source_index],
                        &mut result.source,
                    );
                    // `on_load` (copy-for-bundling path) parks plugin asset bytes
                    // as `Cow::Owned` directly in this slot and gives the ParseTask
                    // a borrowed alias. The full-Source swap just moved that owner
                    // into `result.source`; move it back for `process_files_to_copy`.
                    if matches!(result.source.contents, std::borrow::Cow::Owned(_)) {
                        core::mem::swap(
                            &mut this.graph.input_files.items_source_mut()[result_source_index]
                                .contents,
                            &mut result.source.contents,
                        );
                    }
                    // Borrowck forbids holding `&input_files.source[i]` while writing
                    // other `input_files` columns through the MultiArrayList accessor
                    // methods (each takes `&mut input_files`), so copy out the
                    // path text now and re-borrow `source` per-use below.
                    let source_path_text: &'a [u8] = this.graph.input_files.items_source()
                        [result_source_index]
                        .path
                        .text;
                    this.source_code_length += if result_source_index != 0 {
                        this.graph.input_files.items_source()[result_source_index]
                            .contents
                            .len()
                    } else {
                        0
                    };

                    this.graph
                        .input_files
                        .items_unique_key_for_additional_file_mut()[result_source_index] =
                        bun_alloc::AstAlloc::vec_from_slice(
                            result.unique_key_for_additional_file.slice(),
                        )
                        .into_boxed_slice();
                    this.graph
                        .input_files
                        .items_content_hash_for_additional_file_mut()[result_source_index] =
                        result.content_hash_for_additional_file;
                    if !result.unique_key_for_additional_file.is_empty()
                        && result.loader == Loader::Text
                    {
                        // `process_resolve_queue` only counts `should_copy_for_bundling()`
                        // loaders, and a zero count skips `process_files_to_copy`.
                        this.graph.estimated_file_loader_count += 1;
                    }
                    if !result.unique_key_for_additional_file.is_empty()
                        && result.loader.should_copy_for_bundling()
                    {
                        if let Some(dev) = this.dev_server {
                            let source =
                                &this.graph.input_files.items_source()[result_source_index];
                            dev.put_or_overwrite_asset(
                                &source.path,
                                this.graph.input_files.items_key_loader()[result_source_index],
                                // SAFETY: when shouldCopyForBundling is true, the
                                // contents are allocated by bun.default_allocator
                                &source.contents,
                                result.content_hash_for_additional_file,
                            )
                            .expect("oom");
                        }
                    }

                    // Record which loader we used for this file
                    this.graph.input_files.items_loader_mut()[result_source_index] = result.loader;

                    bun_core::scoped_log!(
                        Bundle,
                        "onParse({}, {}) = {} imports, {} exports",
                        result_source_index,
                        bstr::BStr::new(source_path_text),
                        result.ast.import_records.len() as usize,
                        result.ast.named_exports.count()
                    );

                    if let Some(stylesheet) = result.stylesheet {
                        this.graph.css_file_count += 1;
                        this.graph.css_asts.put(result_source_index, stylesheet);
                    }

                    diff += this.process_resolve_queue(
                        &mut resolve_queue,
                        result.ast.target,
                        result_source_index as IndexInt,
                    );

                    let result_heap = *result.ast.import_records.allocator();
                    let mut import_records = core::mem::replace(
                        &mut result.ast.import_records,
                        bun_alloc::ArenaVec::new_in(result_heap),
                    );
                    this.patch_import_record_source_indices(
                        &mut import_records,
                        &PatchImportRecordsCtx {
                            source_path: this.graph.input_files.items_source()[result_source_index]
                                .path,
                            source_key_loader: this.graph.input_files.items_key_loader()
                                [result_source_index],
                            loader: result.loader,
                            target: result.ast.target,
                            redirect_import_record_index: result.ast.redirect_import_record_index,
                            only_records: None,
                        },
                    );

                    // Set is_export_star_target for barrel optimization.
                    // In dev server mode, source_index is not saved on JS import
                    // records, so fall back to resolving via the path map.
                    // split-borrow `Graph` fields directly so the
                    // `&build_graphs[target]` lookup doesn't lock out
                    // `input_files.items_flags_mut()` (disjoint columns).
                    let result_ast_target = result.ast.target;
                    for star_record_idx in result.ast.export_star_import_records.iter() {
                        if (*star_record_idx as usize) < import_records.len() as usize {
                            let star_ir = &import_records.as_slice()[*star_record_idx as usize];
                            let star_source_index = if star_ir.source_index.is_valid() {
                                star_ir.source_index.get()
                            } else if let Some(idx) =
                                this.graph.build_graphs[result_ast_target].get_path(&star_ir.path)
                            {
                                idx
                            } else {
                                continue;
                            };
                            this.graph.input_files.items_flags_mut()[star_source_index as usize] |=
                                crate::Graph::InputFileFlags::IS_EXPORT_STAR_TARGET;
                        }
                    }
                    result.ast.import_records = import_records;

                    // `result.ast` is moved into `graph.ast` and `result.source` was
                    // swapped earlier, so snapshot the data the use-directive block
                    // needs *before* the move. Only paid for files that hit the SCB gate.
                    let named_exports_for_scb = if result.use_directive != crate::UseDirective::None
                        && {
                            let separate = this
                                .framework
                                .as_ref()
                                .unwrap()
                                .server_components
                                .as_ref()
                                .unwrap()
                                .separate_ssr_graph;
                            let is_client = result.use_directive == crate::UseDirective::Client;
                            let is_browser = result_ast_target == Target::Browser;
                            if separate {
                                is_client == is_browser
                            } else {
                                is_client != is_browser
                            }
                        } {
                        Some(result.ast.named_exports.clone())
                    } else {
                        None
                    };

                    this.graph.ast.set(result_source_index, result.ast);

                    // Barrel optimization: eagerly record import requests and
                    // un-defer barrel records that are now needed.
                    if this.is_barrel_optimization_enabled() {
                        diff += barrel_imports::schedule_barrel_deferred_imports(
                            this,
                            result_source_index as IndexInt,
                            result_ast_target,
                        )
                        .expect("oom");
                    }

                    if let Some(named_exports) = named_exports_for_scb {
                        if result.use_directive == crate::UseDirective::Server {
                            bun_core::todo_panic!("\"use server\"");
                        }

                        let separate_ssr_graph = this
                            .framework
                            .as_ref()
                            .unwrap()
                            .server_components
                            .as_ref()
                            .unwrap()
                            .separate_ssr_graph;

                        // `result.source` was swapped into
                        // `graph.input_files` earlier; re-borrow it from the SoA
                        // and `.clone()` where an owned copy is needed.
                        let source_loader: Loader =
                            this.graph.input_files.items_loader()[result_source_index];
                        let source_module_type: options::ModuleType =
                            this.graph.ast.items_module_type()[result_source_index];
                        let tsconfig_options =
                            result.client_copy_options.take().unwrap_or_default();
                        let tsconfig_options = *tsconfig_options;
                        let source_key_loader =
                            this.graph.input_files.items_key_loader()[result_source_index];
                        // Bun.build keeps the rows and the ids of the copies as they are.
                        let copy_key_loader =
                            source_key_loader.filter(|_| this.dev_server.is_some());

                        let (reference_source_index, ssr_index) = if separate_ssr_graph {
                            // Enqueue two files, one in server graph, one in ssr graph.
                            let other_source =
                                this.graph.input_files.items_source()[result_source_index].clone();
                            let scb_source =
                                this.graph.input_files.items_source()[result_source_index].clone();
                            let reference_source_index = this
                                .enqueue_server_component_generated_file(
                                    crate::ServerComponentParseTask::Data::ClientReferenceProxy(
                                        crate::ServerComponentParseTask::ReferenceProxy {
                                            other_source,
                                            named_exports,
                                        },
                                    ),
                                    scb_source,
                                    copy_key_loader,
                                )
                                .expect("oom");

                            let mut ssr_source =
                                this.graph.input_files.items_source()[result_source_index].clone();
                            // `path_with_pretty_initialized` takes/returns
                            // `Fs::Path` (`bun_resolver::fs::Path`); bridge through
                            // `fs_path_from_logger`/`fs_path_to_logger` until the
                            // three `Path` mirrors unify.
                            ssr_source.path = this
                                .dev_server_module_path(
                                    &ssr_source.path,
                                    Target::ServerComponentsSsr,
                                    copy_key_loader,
                                )
                                .expect("oom");
                            let ssr_index = this
                                .enqueue_parse_task2(
                                    &mut ssr_source,
                                    source_loader,
                                    Target::ServerComponentsSsr,
                                    source_module_type,
                                    tsconfig_options,
                                    source_key_loader,
                                )
                                .expect("oom");

                            (reference_source_index, ssr_index)
                        } else {
                            // Enqueue only one file
                            let mut server_source =
                                this.graph.input_files.items_source()[result_source_index].clone();
                            let server_target = this.transpiler.options.target;
                            server_source.path = this
                                .dev_server_module_path(
                                    &server_source.path,
                                    server_target,
                                    copy_key_loader,
                                )
                                .expect("oom");
                            let server_index = this
                                .enqueue_parse_task2(
                                    &mut server_source,
                                    source_loader,
                                    Target::Browser,
                                    source_module_type,
                                    tsconfig_options,
                                    source_key_loader,
                                )
                                .expect("oom");

                            (server_index, Index::INVALID.get())
                        };

                        let source_path =
                            this.graph.input_files.items_source()[result_source_index].path;
                        this.graph
                            .path_to_source_index_map(result_ast_target)
                            .put_keyed(&source_path, source_key_loader, reference_source_index);

                        this.graph
                            .server_component_boundaries
                            .put(
                                result_source_index as IndexInt,
                                result.use_directive,
                                reference_source_index,
                                ssr_index,
                            )
                            .expect("oom");
                    }
                }
                parse_task::ResultValue::Err(err) => {
                    if process_log {
                        if let Some(dev_server) = this.dev_server {
                            // Copy out the path slice so the `input_files`
                            // borrow ends before we coerce `this` to `*mut _`.
                            let abs_path: &'a [u8] = this.graph.input_files.items_source()
                                [err.source_index.get() as usize]
                                .path
                                .text;
                            dev_server
                                .handle_parse_task_failure(
                                    err.err,
                                    err.target.bake_graph(),
                                    abs_path,
                                    this.key_loader_of(err.source_index.get()),
                                    &raw const err.log,
                                    std::ptr::from_mut(this),
                                )
                                .expect("oom");
                        } else if !err.log.msgs.is_empty() {
                            err.log.append_to(this.transpiler.log());
                        } else {
                            let failed_to = match err.step {
                                crate::parse_task::Step::Pending => "read",
                                crate::parse_task::Step::Parse => "parse",
                                crate::parse_task::Step::Resolve => "resolve the imports of",
                            };
                            let path: &'a [u8] = this.graph.input_files.items_source()
                                [err.source_index.get() as usize]
                                .path
                                .pretty;
                            this.transpiler.log().add_error_fmt(
                                None,
                                bun_ast::Loc::EMPTY,
                                format_args!(
                                    "Could not {} {}: {}",
                                    failed_to,
                                    bun_core::fmt::quote(path),
                                    bun_core::coreutils_error_map::Described(err.err.name()),
                                ),
                            );
                        }
                    }

                    if cfg!(debug_assertions) && this.dev_server.is_some() {
                        debug_assert!(
                            this.graph.ast.items_parts()[err.source_index.get() as usize].len()
                                == 0
                        );
                    }
                }
            }

            // `defer { graph.pending_items += diff; if diff < 0 on_after_decrement }`
            bun_core::scoped_log!(
                scan_counter,
                "in parse task .pending_items += {} = {}\n",
                diff,
                i32::try_from(this.graph.pending_items).expect("int cast") + diff
            );
            this.graph.pending_items =
                u32::try_from(i32::try_from(this.graph.pending_items).expect("int cast") + diff)
                    .expect("int cast");
            if diff < 0 {
                this.on_after_decrement_scan_counter();
            }
        }
    }

    #[derive(Clone, Copy, Default)]
    pub struct PartRange {
        pub source_index: Index,
        pub(crate) part_index_begin: u32,
        pub(crate) part_index_end: u32,
    }

    #[repr(C, packed)]
    #[derive(Clone, Copy)]
    pub struct StableRef {
        pub(crate) stable_source_index: IndexInt,
        pub(crate) r#ref: bun_ast::Ref,
    }

    impl StableRef {
        pub(crate) fn is_less_than(_: (), a: StableRef, b: StableRef) -> bool {
            let (a_idx, b_idx) = (a.stable_source_index, b.stable_source_index);
            a_idx < b_idx
                || (a_idx == b_idx && { a.r#ref }.inner_index() < { b.r#ref }.inner_index())
        }
    }

    impl PartialEq for StableRef {
        #[inline]
        fn eq(&self, other: &Self) -> bool {
            let (a_idx, a_ref) = (self.stable_source_index, self.r#ref);
            let (b_idx, b_ref) = (other.stable_source_index, other.r#ref);
            a_idx == b_idx && a_ref == b_ref
        }
    }
    impl Eq for StableRef {}

    #[derive(Clone, Copy, Default, PartialEq, Eq)]
    pub struct ImportTracker {
        pub(crate) source_index: Index,
        pub(crate) name_loc: bun_ast::Loc,
        pub(crate) import_ref: bun_ast::Ref,
    }

    pub enum CompileResult {
        Javascript {
            source_index: IndexInt,
            result: bun_js_printer::PrintResult,
            /// The imports/exports the printer emitted for this part range.
            /// Only present when `LinkerOptions::generates_module_info()`;
            /// `post_process_js_chunk` appends these to the chunk's
            /// `ModuleInfo` in output order.
            module_info: Option<Box<crate::analyze_transpiled_module::ModuleInfo>>,
        },
        Css {
            result: crate::Result<crate::linker_context::find_duplicate_css_rules::PrintedCss>,
            source_index: IndexInt,
        },
        Html {
            source_index: IndexInt,
            code: Box<[u8]>,
            script_injection_offset: u32,
        },
    }

    impl CompileResult {
        pub(crate) fn source_index(&self) -> IndexInt {
            match self {
                CompileResult::Javascript { source_index, .. }
                | CompileResult::Css { source_index, .. }
                | CompileResult::Html { source_index, .. } => *source_index,
            }
        }

        pub fn code(&self) -> &[u8] {
            match self {
                CompileResult::Javascript { result, .. } => match result {
                    bun_js_printer::PrintResult::Result(r) => &r.code,
                    bun_js_printer::PrintResult::Err(_) => b"",
                },
                CompileResult::Css { result, .. } => match result {
                    Ok(css) => &css.code,
                    Err(_) => b"",
                },
                CompileResult::Html { code, .. } => code,
            }
        }

        pub(crate) fn into_code(self) -> Box<[u8]> {
            match self {
                CompileResult::Javascript { result, .. } => match result {
                    bun_js_printer::PrintResult::Result(r) => r.code,
                    bun_js_printer::PrintResult::Err(_) => Box::default(),
                },
                CompileResult::Css { result, .. } => result.map(|css| css.code).unwrap_or_default(),
                CompileResult::Html { code, .. } => code,
            }
        }

        pub fn source_map_chunk(&self) -> Option<&bun_sourcemap::Chunk> {
            match self {
                CompileResult::Javascript { result, .. } => match result {
                    bun_js_printer::PrintResult::Result(r) => r.source_map.as_ref(),
                    bun_js_printer::PrintResult::Err(_) => None,
                },
                CompileResult::Css { result, .. } => result.as_ref().ok()?.source_map.as_ref(),
                CompileResult::Html { .. } => None,
            }
        }
    }

    impl Default for CompileResult {
        fn default() -> Self {
            CompileResult::Javascript {
                source_index: 0,
                result: bun_js_printer::PrintResult::Result(
                    bun_js_printer::PrintResultSuccess::default(),
                ),
                module_info: None,
            }
        }
    }

    #[derive(Default)]
    pub struct ContentHasher {
        pub(crate) hasher: bun_hash::XxHash64Streaming,
    }
    bun_core::declare_scope!(ContentHasher, hidden);
    impl ContentHasher {
        pub(crate) fn write(&mut self, bytes: &[u8]) {
            bun_core::scoped_log!(
                ContentHasher,
                "HASH_UPDATE {}:\n{}\n----------\n",
                bytes.len(),
                bstr::BStr::new(bytes)
            );
            self.hasher.update(&(bytes.len() as u64).to_ne_bytes());
            self.hasher.update(bytes);
        }
        pub(crate) fn run(bytes: &[u8]) -> u64 {
            let mut h = ContentHasher::default();
            h.write(bytes);
            h.digest()
        }
        pub(crate) fn write_ints(&mut self, i: &[u32]) {
            bun_core::scoped_log!(ContentHasher, "HASH_UPDATE: {:?}\n", i);
            self.hasher.update(bun_core::slice_as_bytes(i));
        }
        pub(crate) fn digest(&self) -> u64 {
            self.hasher.digest()
        }
    }

    #[repr(u8)]
    #[derive(Clone, Copy, PartialEq, Eq, Default)]
    pub enum WrapKind {
        #[default]
        None = 0,
        Cjs,
        Esm,
    }

    pub fn target_from_hashbang(buffer: &[u8]) -> Option<options::Target> {
        const HB: &[u8] = b"#!/usr/bin/env bun";
        if buffer.len() > HB.len() && buffer.starts_with(HB) {
            match buffer[HB.len()] {
                b'\n' | b' ' => return Some(options::Target::Bun),
                _ => {}
            }
        }
        None
    }

    /// The loader of a file that begins with `#!/usr/bin/env node` or `#!/usr/local/bin/bun run`.
    pub fn loader_from_hashbang(path: &[u8]) -> Option<Loader> {
        let mut buffer = [0u8; 256];
        let start = bun_sys::File::read_start(bun_core::Fd::cwd(), path, &mut buffer).ok()?;
        let start = strings::without_utf8_bom(start).strip_prefix(b"#!")?;
        let line_length = strings::index_of_char_usize(start, b'\n').unwrap_or(start.len());
        start[..line_length]
            .split(u8::is_ascii_whitespace)
            .find_map(|word| match bun_paths::basename(word) {
                b"node" | b"nodejs" => Some(Loader::Js),
                b"bun" => Some(Loader::Tsx),
                _ => None,
            })
    }

    pub fn generic_path_with_pretty_initialized<'b>(
        path: &bun_paths::fs::Path<'_>,
        target: options::Target,
        top_level_dir: &[u8],
        bump: &'b bun_alloc::Arena,
    ) -> crate::Result<bun_paths::fs::Path<'b>> {
        use crate::bun_fs::PathResolverExt as _;
        use crate::bun_node_fallbacks;

        let is_node = path.namespace == b"node";
        if is_node
            && (strings::has_prefix(path.text, bun_node_fallbacks::IMPORT_PATH)
                || !bun_paths::is_absolute(path.text))
        {
            return Ok(path_in_arena(path, bump));
        }

        // `pretty` is only displayed, never opened, so it can be longer than MAX_PATH_BYTES.
        let ssr_prefix: &[u8] = if target == options::Target::ServerComponentsSsr {
            b"ssr:"
        } else {
            b""
        };
        let mut rel;
        let mut prefixed = Vec::new();
        let mut path_clone: crate::bun_fs::Path<'_> = *path;
        path_clone.pretty = if path.is_file() || is_node {
            rel = bun_paths::Path::relative(top_level_dir, path.text).into_portable();
            rel.prepend(ssr_prefix);
            rel.extend_from_slice(path.ignored_suffix());
            &rel
        } else {
            prefixed.reserve(ssr_prefix.len() + path.namespace.len() + 1 + path.text.len());
            prefixed.extend_from_slice(ssr_prefix);
            push_escaped_namespace(&mut prefixed, path.namespace);
            prefixed.extend_from_slice(b":");
            prefixed.extend_from_slice(path.text);
            prefixed.extend_from_slice(path.ignored_suffix());
            &prefixed
        };
        path_clone.dupe_alloc_fix_pretty(bump).map_err(Into::into)
    }

    /// `pretty` stays an alias of `text` if it is one: some readers compare the pointers.
    fn path_in_arena<'b>(
        path: &bun_paths::fs::Path<'_>,
        bump: &'b bun_alloc::Arena,
    ) -> bun_paths::fs::Path<'b> {
        let text: &'b [u8] = bump.alloc_slice_copy(path.text);
        bun_paths::fs::Path {
            pretty: if core::ptr::eq(path.pretty, path.text) {
                text
            } else {
                bump.alloc_slice_copy(path.pretty)
            },
            text,
            namespace: bump.alloc_slice_copy(path.namespace),
            is_disabled: path.is_disabled,
            is_symlink: path.is_symlink,
            ignored_suffix_len: path.ignored_suffix_len,
        }
    }

    fn push_escaped_namespace(out: &mut Vec<u8>, namespace: &[u8]) {
        let mut rest = namespace;
        while let Some(i) = strings::index_of_char(rest, b':') {
            out.extend_from_slice(&rest[..i as usize]);
            out.extend_from_slice(b"::");
            rest = &rest[i as usize + 1..];
        }
        out.extend_from_slice(rest);
    }

    #[repr(u8)]
    #[derive(Clone, Copy, PartialEq, Eq, Default)]
    pub enum ImportTrackerStatus {
        /// The imported file has no matching export
        #[default]
        NoMatch,

        /// The imported file has a matching export
        Found,

        /// The imported file is CommonJS and has unknown exports
        Cjs,

        /// The import is missing but there is a dynamic fallback object
        DynamicFallback,

        /// The import is missing but there is a dynamic fallback object
        /// and the file was originally CommonJS.
        DynamicFallbackInteropDefault,

        /// The import was treated as a CommonJS import but the file is known to have no exports
        CjsWithoutExports,

        /// The imported file is external and has unknown exports
        External,

        /// This is a missing re-export in a TypeScript file, so it's probably a type
        ProbablyTypescriptType,
    }

    pub struct ImportTrackerIterator<'a> {
        pub(crate) status: ImportTrackerStatus,
        pub(crate) value: crate::ImportTracker,
        /// `potentially_ambiguous_export_star_refs` of the export that was found.
        pub(crate) import_data: &'a [crate::ImportData],
        /// `Found` an `export default X` where `X` is an import in that file
        /// (`Ast::export_default_alias_of_import`).
        pub(crate) default_alias_of: bun_ast::Ref,
        /// `initialized_by` of the export that was found.
        pub(crate) initialized_by: Option<bun_ast::Dependency>,
    }

    impl Default for ImportTrackerIterator<'_> {
        fn default() -> Self {
            Self {
                status: ImportTrackerStatus::default(),
                value: crate::ImportTracker::default(),
                import_data: &[],
                default_alias_of: bun_ast::Ref::NONE,
                initialized_by: None,
            }
        }
    }

    fn get_redirect_id(id: u32) -> Option<u32> {
        if id == u32::MAX {
            return None;
        }
        Some(id)
    }

    #[derive(Clone, Copy)]
    pub struct CssEntryPointMeta {
        /// When this is true, a stub file is added to the Server's IncrementalGraph
        pub imported_on_server: bool,
    }

    /// The lifetime of this structure is tied to the bundler's arena
    #[derive(Default)]
    pub struct DevServerInput {
        pub(crate) css_entry_points: ArrayHashMap<Index, CssEntryPointMeta>,
    }

    /// `'a` is the bundler's arena, and `'r` borrows the compile results and the graph.
    pub struct DevServerOutput<'r, 'a> {
        /// `[js] | [css; ..] | [html; ..]`
        pub chunks: Vec<Chunk<'a>>,
        /// One for each JavaScript and CSS chunk.
        pub chunk_outputs: Vec<ChunkOutput<'r, 'a>>,
        /// One for each HTML chunk.
        pub html_compile_results: &'r mut [CompileResult],
        pub linker_graph: &'r LinkerGraph<'a>,
        pub css_file_list: ArrayHashMap<Index, CssEntryPointMeta>,
    }

    pub(crate) fn generate_unique_key() -> u64 {
        let key = bun_core::fast_random() & 0x0FFFFFFF_FFFFFFFF_u64;
        // without this check, putting unique_key in an object key would
        // sometimes get converted to an identifier. ensuring it starts
        // with a number forces that optimization off.
        if cfg!(debug_assertions) {
            let mut buf = [0u8; 16];
            let written = {
                let mut cursor = &mut buf[..];
                write!(cursor, "{:016x}", key).expect("unreachable");
                16 - cursor.len()
            };
            let hex = &buf[..written];
            match hex[0] {
                b'0'..=b'9' => {}
                _ => Output::panic(format_args!(
                    "unique key is a valid identifier: {}",
                    bstr::BStr::new(hex)
                )),
            }
        }
        key
    }

    /// Result of a `Bun.build` invocation handed back to the JS thread.
    pub struct BuildResult {
        pub output_files: Vec<crate::options::OutputFile>,
        pub metafile: Option<Box<[u8]>>,
        pub metafile_markdown: Option<Box<[u8]>>,
    }

    // re-exports
    pub use bun_ast::Loc;

    // C++ binding for lazy metafile getter (defined in BundlerMetafile.cpp)
    // Uses jsc.conv (SYSV_ABI on Windows x64) for proper calling convention
    // Sets up metafile object with { json: <lazy parsed>, markdown?: string }
}
