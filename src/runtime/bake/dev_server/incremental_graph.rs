//! `DevServer.IncrementalGraph(side)` — data-oriented module graph with
//! perfect incremental tracking: edge lists, chunk receipt, dependency
//! tracing, and bundle emission.
//!
//! The graph is parameterized over `bake::Side`; `File` would resolve to
//! either `ServerFile` (boundary flags) or `ClientFile` (code + source map),
//! but stable Rust has no const-generic-enum struct selection, so the `File`
//! payload is folded into a single struct carrying both field sets and
//! per-side behaviour is dispatched on the `SIDE` const parameter.

use core::ops::ControlFlow;
use std::io::Write as _;

use bun_ast::Loader;
use bun_bundler::options_impl::TargetExt as _;
use bun_collections::{ArrayHashMap, DynamicBitSet};
use bun_core::strings;

use super::bundle::entry_point_list;
use super::module_table::{Entry, ModuleTable};
use super::{
    Assets, CLIENT_PREFIX, ChunkKind, DevServer, EntryPointList, FileKind, GraphTraceState,
    IncrementalResult, RouteIndexAndRecurseFlag, SerializedFailure, TraceImportGoal,
    from_opaque_file_id, packed_map, relative_path, route_bundle, serialized_failure,
    source_map_store,
};
use crate::bake::dev_server::{CachedFileIndex, HotUpdateContext};
use crate::bake::{self, Side};

/// `bun.GenericIndex(u30, File)` — file index into `bundled_files`.
///
/// Const-generic over `bake::Side` so that the server and client graphs'
/// `FileIndex` are distinct types.
pub(crate) struct SideMarker<const SIDE: bake::Side>;
pub(crate) type FileIndex<const SIDE: bake::Side> = bun_core::GenericIndex<u32, SideMarker<SIDE>>;
/// Alias used by `Graphs::route_lookup`.
pub(crate) type ServerFileIndex = FileIndex<{ bake::Side::Server }>;
pub(crate) type ClientFileIndex = FileIndex<{ bake::Side::Client }>;

#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum AnyFileIndex {
    Client(ClientFileIndex),
    Server(ServerFileIndex),
}

/// `bun.GenericIndex(u32, Edge)`.
pub(crate) enum EdgeMarker {}
pub(crate) type EdgeIndex = bun_core::GenericIndex<u32, EdgeMarker>;

/// One edge in the import graph. `File` objects act as nodes in a directional
/// many-to-many graph, where edges represent the imports between modules. A
/// `dependency` is a file that must be notified when `imported` changes. This
/// is implemented using an array of `Edge` objects that act as linked-list
/// nodes; each file stores the first import and dependency (`EdgeLists`).
#[derive(Copy, Clone)]
pub(crate) struct Edge<const SIDE: bake::Side> {
    /// The file with the import statement.
    pub(crate) dependency: FileIndex<SIDE>,
    /// The file the import statement references.
    pub(crate) imported: FileIndex<SIDE>,
    /// Next edge in the "imports" linked list for the `dependency` file.
    pub(crate) next_import: Option<EdgeIndex>,
    /// Next edge in the "dependencies" linked list for the `imported` file.
    pub(crate) next_dependency: Option<EdgeIndex>,
    /// Previous edge in the "dependencies" linked list for the `imported` file.
    /// Enables O(1) removal from the middle of the list.
    pub(crate) prev_dependency: Option<EdgeIndex>,
    /// `dependency` names `imported` in `import.meta.hot.accept`.
    is_accepted: bool,
}

/// Heads of one file's two edge linked lists.
#[derive(Copy, Clone, Default)]
pub(crate) struct EdgeLists {
    /// Start of the "dependencies" linked list (files that import this file).
    pub(crate) first_dep: Option<EdgeIndex>,
    /// Start of the "imports" linked list (files this file imports).
    pub(crate) first_import: Option<EdgeIndex>,
}

#[derive(Default)]
pub(crate) enum Content {
    #[default]
    Unknown,
    /// When stale, the code is "", otherwise it contains at least one
    /// non-whitespace character (empty chunks contain a function wrapper).
    Js(Box<[u8]>),
    /// A module whose loader isn't JavaScript-like. Only copied files are in `Graphs::assets`.
    Asset(Box<[u8]>),
    /// First file in a CSS bundle (the one HTML/JS points into). Re-bundles
    /// of any downstream `CssChild` re-queue the root.
    CssRoot(u64),
    CssChild,
}

impl Content {
    #[inline]
    fn js_code(&self) -> Option<&[u8]> {
        match self {
            Content::Js(c) | Content::Asset(c) => Some(c),
            _ => None,
        }
    }
    #[inline]
    fn kind(&self) -> FileKind {
        match self {
            Content::Unknown => FileKind::Unknown,
            Content::Js(_) => FileKind::Js,
            Content::Asset(_) => FileKind::Asset,
            Content::CssRoot(_) | Content::CssChild => FileKind::Css,
        }
    }
}

#[derive(Copy, Clone, Eq, PartialEq)]
enum BuildState {
    /// The next bundle that reaches the file must build it.
    Stale,
    /// Stale, and the failure can be looked up in `Graphs::bundling_failures`.
    Failed,
    Built,
}

/// Per-file metadata, folded across both sides; per-side fields are simply
/// unused on the other side (costs ~24 bytes/file on the server graph versus
/// a per-side layout).
pub(crate) struct File {
    /// Server-side `kind`. For client side this mirrors `content.kind()`.
    pub(crate) kind: FileKind,
    state: BuildState,
    /// Hash of the JavaScript of the last build that succeeded.
    code_hash: u64,
    /// Whether that build changed the JavaScript.
    code_changed: bool,
    // ── server-side ────────────────────────────────────────────────────
    pub(crate) is_rsc: bool,
    pub(crate) is_ssr: bool,
    pub(crate) is_client_component_boundary: bool,
    pub(crate) route: RouteKind,
    // ── client-side ────────────────────────────────────────────────────
    pub(crate) is_hmr_root: bool,
    pub(crate) is_special_framework_file: bool,
    pub(crate) html_route_bundle_index: Option<route_bundle::Index>,
    pub(crate) source_map: packed_map::Shared,
    pub(crate) content: Content,
}

impl File {
    #[inline]
    pub(crate) fn file_kind(&self) -> FileKind {
        self.kind
    }

    pub(crate) fn is_stale(&self) -> bool {
        self.state != BuildState::Built
    }

    pub(crate) fn failed(&self) -> bool {
        self.state == BuildState::Failed
    }

    /// True if a rebuild must enqueue this file for the SSR graph. Parsing a client component
    /// boundary for the server already queues its SSR copy.
    #[inline]
    fn rebundles_for_ssr_graph(&self) -> bool {
        self.is_ssr && !self.is_client_component_boundary
    }

    /// `ServerFile.stopsDependencyTrace` / `ClientFile.stopsDependencyTrace`.
    #[inline]
    fn stops_dependency_trace(&self, side: Side) -> bool {
        match side {
            Side::Server => self.is_client_component_boundary,
            Side::Client => false,
        }
    }

    fn set_code(&mut self, code: &[u8]) {
        let hash = bun_wyhash::hash(code);
        self.code_changed = self.code_hash != hash;
        self.code_hash = hash;
    }

    /// Frees what a client file holds; a css root stays one. Returns whether it was a css child.
    fn free_content(&mut self) -> bool {
        let _ = self.source_map.take();
        if let Content::CssRoot(_) = self.content {
            self.kind = FileKind::Css;
            return false;
        }
        self.kind = FileKind::Unknown;
        matches!(core::mem::take(&mut self.content), Content::CssChild)
    }
}

impl Default for File {
    fn default() -> Self {
        Self {
            kind: FileKind::Unknown,
            state: BuildState::Stale,
            code_hash: 0,
            code_changed: false,
            is_rsc: false,
            is_ssr: false,
            is_client_component_boundary: false,
            route: RouteKind::NotRoute,
            is_hmr_root: false,
            is_special_framework_file: false,
            html_route_bundle_index: None,
            source_map: Default::default(),
            content: Content::Unknown,
        }
    }
}

/// Pairs a server file with its source map for the chunk currently being
/// assembled.
pub(crate) struct CurrentChunkSourceMapData {
    pub(crate) file_index: ServerFileIndex,
    pub(crate) source_map: packed_map::Shared,
}

// ──────────────────────────────────────────────────────────────────────────
// Method-argument types (formerly re-exported from `incremental_graph_body`)
// ──────────────────────────────────────────────────────────────────────────

#[derive(Copy, Clone, Eq, PartialEq)]
pub(crate) enum ProcessMode {
    Normal,
    Css,
}

#[derive(Copy, Clone, Eq, PartialEq)]
pub(crate) enum TraceDependencyGoal {
    StopAtBoundary,
    NoStop,
}

#[derive(Copy, Clone, Eq, PartialEq)]
enum EdgeAttachmentMode {
    JsOrHtml,
    Css,
}

#[derive(Copy, Clone, Eq, PartialEq)]
enum EdgeAttachmentResult {
    Continue,
    Stop,
}

/// `Route` on the server must also be registered in `Graphs::route_lookup`.
#[derive(Copy, Clone, Eq, PartialEq)]
pub(crate) enum RouteKind {
    NotRoute,
    Route,
}

#[derive(Copy, Clone)]
pub(crate) enum InsertFailureKey<'a> {
    /// A module that may not be in the graph yet, plus the graph the failed task was queued for.
    AbsPath(&'a [u8], Option<Loader>, bake::Graph),
    /// Raw file index into the `bundled_files` of `SIDE`. The record keeps its graph flags.
    Index(u32),
}

pub(crate) struct ReceiveChunkSourceMap {
    pub(crate) chunk: bun_sourcemap::Chunk,
    pub(crate) escaped_source: Option<Box<[u8]>>,
}

pub(crate) enum ReceiveChunkContent {
    Js {
        /// Allocated by `dev.arena()`; ownership transferred to the graph
        /// (client) or to `current_chunk_code` (server).
        code: Box<[u8]>,
        source_map: Option<ReceiveChunkSourceMap>,
    },
    Css(u64),
}

pub(crate) struct TakeJSBundleOptionsClient<'a> {
    pub(crate) chunk: ClientChunk<'a>,
    pub(crate) script_id: source_map_store::Key,
}

pub(crate) enum ClientChunk<'a> {
    InitialResponse(InitialResponse<'a>),
    HmrChunk,
}

pub(crate) struct InitialResponse<'a> {
    /// `Graphs::root`
    pub(crate) root: &'a [u8],
    /// `DevServer::configuration_hash_key`
    pub(crate) configuration_hash_key: &'a [u8; 16],
    pub(crate) entry_point: &'a [u8],
    pub(crate) react_refresh_entry_point: &'a [u8],
    pub(crate) console_log: bool,
    /// The page and layouts of a route whose pages also run in the browser: `config.route`.
    pub(crate) route_page_files: Option<&'a super::router_glue::ClientPageFiles>,
}

pub(crate) struct TakeJSBundleOptionsServer {
    pub(crate) kind: ChunkKind,
}

#[repr(C)]
#[derive(Default)]
struct TempLookup {
    edge_index: EdgeIndex,
    seen: bool,
}

/// Which copy of a server file `process_chunk_dependencies` has: see there.
#[derive(Copy, Clone)]
enum ServerCopy {
    /// The file is in one server graph, or no module has a key loader.
    Only,
    /// The first of this bundle, which can be the only one that the bundle built.
    First,
    Second,
}

/// Parameterized via `adt_const_params` on `bake::Side`; `File` itself is
/// still the folded union (see TODO above) until a trait dispatch picks the
/// per-side layout.
#[derive(Default)]
pub(crate) struct IncrementalGraph<const SIDE: bake::Side> {
    /// One row per module. Paths are absolute for the "file" namespace (owned). Index = `FileIndex`.
    pub(crate) bundled_files: ModuleTable<File>,
    /// Parallel to `bundled_files`; the heads of each file's lists in `edges`.
    pub(crate) edge_lists: Vec<EdgeLists>,
    /// Edge storage; indices into this are `EdgeIndex`.
    pub(crate) edges: Vec<Edge<SIDE>>,
    /// Freed edge slots for reuse by `new_edge`.
    pub(crate) edges_free_list: Vec<EdgeIndex>,
    /// The modules that lost an importer since `retire_orphans` ran, listed only while a module has a key loader; a deleted file adds to it before its bundle starts.
    pub(crate) lost_importer: Vec<FileIndex<SIDE>>,
    // ── per-bundle scratch (`current_chunk_*`) ─────────────────────────
    /// Total byte length of the current JS chunk being assembled.
    pub(crate) current_chunk_len: usize,
    /// Client side: file indices contributing to the current chunk (emit order).
    /// Server side: unused (server stores code slices in `current_chunk_code`).
    pub(crate) current_chunk_parts: Vec<FileIndex<SIDE>>,
    /// Client side: the files of the chunk that were bundled again with the same output, in the chunk's order.
    /// After `settle_unchanged_files`, the ones that it took out. After `offer_unchanged_files`, the end of the chunk.
    pub(crate) unchanged_files: Vec<FileIndex<SIDE>>,
    /// Server side: owned code slices contributing to the current chunk.
    /// Client side: unused.
    pub(crate) current_chunk_code: Vec<Box<[u8]>>,
    /// Server side: `{file_index, source_map}` parallel to `current_chunk_code`.
    pub(crate) current_chunk_source_maps: Vec<CurrentChunkSourceMapData>,
    /// Client side: CSS asset content-hashes referenced by the current chunk.
    pub(crate) current_css_files: Vec<u64>,
    /// Client side: the ids of the modules that `retire_orphans` took out of the graph, kept until a hot update with a JavaScript chunk tells the open pages.
    pub(crate) retired_module_ids: Vec<Box<[u8]>>,
}

/// The client and server graphs, and the state their methods share.
pub(crate) struct Graphs {
    /// Absolute path to the project root. The HMR runtime's module IDs are relative to it.
    pub(crate) root: Box<[u8]>,
    pub(crate) client: IncrementalGraph<{ Side::Client }>,
    pub(crate) server: IncrementalGraph<{ Side::Server }>,
    /// State populated during bundling and hot updates. Often cleared
    pub(crate) incremental_result: IncrementalResult,
    /// Route index by file, including layouts and unbundled routes.
    pub(crate) route_lookup: ArrayHashMap<ServerFileIndex, RouteIndexAndRecurseFlag>,
    /// Accessible via `/_bun/asset/<key>`.
    pub(crate) assets: Assets,
    /// Kept until the file is rebuilt, in the wire format that the HMR runtime expects.
    pub(crate) bundling_failures: ArrayHashMap<serialized_failure::OwnerPacked, SerializedFailure>,
}

impl Graphs {
    pub(crate) fn abs_path(&self, file: AnyFileIndex) -> &[u8] {
        match file {
            AnyFileIndex::Client(index) => &self.client.bundled_files.keys()[index.get() as usize],
            AnyFileIndex::Server(index) => &self.server.bundled_files.keys()[index.get() as usize],
        }
    }
}

impl AsMut<IncrementalGraph<{ Side::Client }>> for Graphs {
    fn as_mut(&mut self) -> &mut IncrementalGraph<{ Side::Client }> {
        &mut self.client
    }
}

impl AsMut<IncrementalGraph<{ Side::Server }>> for Graphs {
    fn as_mut(&mut self) -> &mut IncrementalGraph<{ Side::Server }> {
        &mut self.server
    }
}

/// The chunk and its source map are byte-identical to `existing`.
fn js_content_is_unchanged(
    existing: &File,
    ctx: &HotUpdateContext<'_>,
    index: bun_ast::Index,
    content: &ReceiveChunkContent,
) -> bool {
    let ReceiveChunkContent::Js { code, source_map } = content else {
        return false;
    };
    let old_code = match &existing.content {
        Content::Js(c) if ctx.loaders[index.get() as usize].is_javascript_like() => c,
        Content::Asset(c) if !ctx.loaders[index.get() as usize].is_javascript_like() => c,
        _ => return false,
    };
    if old_code.len() != code.len() || **old_code != **code {
        return false;
    }
    match (&existing.source_map, source_map) {
        (packed_map::Shared::Some(old), Some(new)) => {
            old.vlq() == new.chunk.buffer.list.as_slice()
                && new
                    .escaped_source
                    .as_deref()
                    .is_some_and(|s| s == old.quoted_contents())
        }
        (packed_map::Shared::LineCount(_), Some(new)) => new.chunk.buffer.len() == 0,
        (packed_map::Shared::LineCount(_), None) => true,
        _ => false,
    }
}

/// Byte-count breakdown of an incremental graph's memory usage (graph
/// structures, cached code, source maps).
#[derive(Default, Clone, Copy)]
pub(crate) struct GraphMemoryCost {
    pub(crate) graph: usize,
    pub(crate) code: usize,
    pub(crate) source_maps: usize,
}

impl<const SIDE: bake::Side> IncrementalGraph<SIDE> {
    /// `IncrementalGraph(side).getFileByIndex` — direct value-slot accessor.
    #[inline]
    pub(crate) fn get_file_by_index(&self, index: FileIndex<SIDE>) -> &File {
        &self.bundled_files.values()[index.get() as usize]
    }

    /// A `key_loader` of `None` names the module that the path's own loader makes.
    #[inline]
    pub(crate) fn get_file_index(
        &self,
        abs_path: &[u8],
        key_loader: Option<Loader>,
    ) -> Option<FileIndex<SIDE>> {
        self.bundled_files
            .get_index(abs_path, key_loader)
            .map(|i| FileIndex::init(i as u32))
    }

    /// The id of module `index` in the HMR runtime: `pretty` of its path as the bundler prints it.
    pub(crate) fn module_id<'b>(
        &'b self,
        root: &[u8],
        buf: &'b mut bun_paths::Path,
        index: FileIndex<SIDE>,
    ) -> std::borrow::Cow<'b, [u8]> {
        let i = index.get() as usize;
        let key: &'b [u8] = &self.bundled_files.keys()[i];
        let id = relative_path(root, buf, key);
        match self.bundled_files.key_loader_at(i) {
            // A key outside the `file` namespace is the module's `pretty`, which has the type.
            Some(loader) if bun_paths::is_absolute(key) => {
                bun_bundler::BundleV2::pretty_with_key_loader(id, b"", loader).into()
            }
            _ => id.into(),
        }
    }

    /// `None` for an html file that is not the file of a route.
    pub(crate) fn html_route_bundle_index(
        &self,
        index: FileIndex<SIDE>,
    ) -> Option<route_bundle::Index> {
        self.bundled_files.values()[index.get() as usize].html_route_bundle_index
    }

    pub(crate) fn mark_stale(&mut self, index: usize) {
        let file = &mut self.bundled_files.values_mut()[index];
        if !file.is_stale() {
            file.state = BuildState::Stale;
        }
    }

    // ── per-bundle scratch accessors (kept for existing call sites) ────────

    /// Does NOT count `size_of::<Self>()`.
    pub(crate) fn memory_cost_detailed(&self) -> GraphMemoryCost {
        use core::mem::size_of;
        let mut graph: usize = 0;
        let mut code: usize = 0;
        let mut source_maps: usize = 0;
        // Approximate the map's memory usage via key+value slice cost.
        graph += self.bundled_files.len() * (size_of::<Box<[u8]>>() + size_of::<File>());
        graph += self.bundled_files.key_loaders_cost();
        graph += self.edge_lists.capacity() * size_of::<EdgeLists>();
        graph += self.edges.capacity() * size_of::<Edge<SIDE>>();
        graph += self.edges_free_list.capacity() * size_of::<EdgeIndex>();
        graph += self.lost_importer.capacity() * size_of::<FileIndex<SIDE>>();
        match SIDE {
            Side::Client => {
                graph += self.current_chunk_parts.capacity() * size_of::<FileIndex<SIDE>>();
                graph += self.current_css_files.capacity() * size_of::<u64>();
                graph += self.retired_module_ids.capacity() * size_of::<Box<[u8]>>();
                for f in self.bundled_files.values() {
                    if let Some(c) = f.content.js_code() {
                        code += c.len();
                    }
                    source_maps += f.source_map.memory_cost();
                }
            }
            Side::Server => {
                graph += self.current_chunk_code.capacity() * size_of::<Box<[u8]>>();
                graph += self.current_chunk_source_maps.capacity()
                    * size_of::<CurrentChunkSourceMapData>();
                for item in &self.current_chunk_source_maps {
                    source_maps += item.source_map.memory_cost();
                }
            }
        }
        GraphMemoryCost {
            graph,
            code,
            source_maps,
        }
    }

    /// Clears the per-bundle mutation tracking (`current_chunk_*`) without
    /// touching the persisted file/edge storage.
    pub(crate) fn reset(&mut self) {
        self.current_chunk_len = 0;
        match SIDE {
            Side::Client => {
                self.current_css_files.clear();
            }
            Side::Server => {
                // `Box<[u8]>` drops on clear; ditto `Shared` in source_maps.
                self.current_chunk_code.clear();
                self.current_chunk_source_maps.clear();
            }
        }
        self.current_chunk_parts.clear();
        self.unchanged_files.clear();
    }

    /// Once every chunk is in, an unchanged module that imports no changed module of the chunk, at any depth, leaves it.
    pub(crate) fn settle_unchanged_files(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
    ) -> Result<(), bun_alloc::AllocError> {
        debug_assert!(matches!(SIDE, Side::Client));
        if self.unchanged_files.is_empty() {
            return Ok(());
        }
        // The walk goes through any file: a plain file between the two can run again or forward a new value.
        let mut reached = DynamicBitSet::init_empty(self.bundled_files.len())?;
        let mut unchanged = self.unchanged_files.iter().peekable();
        let mut queue: Vec<FileIndex<SIDE>> = Vec::new();
        for &part in &self.current_chunk_parts {
            if unchanged.next_if(|file| file.get() == part.get()).is_none() {
                queue.push(part);
            }
        }
        while let Some(imported) = queue.pop() {
            let mut it = self.edge_lists[imported.get() as usize].first_dep;
            while let Some(edge_index) = it {
                let edge = self.edges[edge_index.get() as usize];
                it = edge.next_dependency;
                if !reached.is_set(edge.dependency.get() as usize) {
                    reached.set(edge.dependency.get() as usize);
                    queue.push(edge.dependency);
                }
            }
        }
        let files = self.bundled_files.values();
        let mut unchanged = self.unchanged_files.iter().peekable();
        let mut removed_len = 0;
        self.current_chunk_parts.retain(|part| {
            let i = part.get() as usize;
            if unchanged.next_if(|file| file.get() == part.get()).is_none() || reached.is_set(i) {
                return true;
            }
            removed_len += files[i].content.js_code().map_or(0, |code| code.len());
            if i < ctx.client_files_updated.bit_length() {
                ctx.client_files_updated.unset(i);
            }
            false
        });
        self.current_chunk_len -= removed_len;
        self.unchanged_files
            .retain(|file| !reached.is_set(file.get() as usize));
        Ok(())
    }

    fn push_chunk_part(&mut self, ctx: &mut HotUpdateContext<'_>, file_index: FileIndex<SIDE>) {
        let i = file_index.get() as usize;
        let code = self.bundled_files.values()[i].content.js_code();
        self.current_chunk_len += code.map_or(0, |code| code.len());
        self.current_chunk_parts.push(file_index);
        if i < ctx.client_files_updated.bit_length() {
            ctx.client_files_updated.set(i);
        }
    }

    fn new_edge(&mut self, edge: Edge<SIDE>) -> EdgeIndex {
        if let Some(index) = self.edges_free_list.pop() {
            self.edges[index.get() as usize] = edge;
            return index;
        }
        let index = EdgeIndex::init(u32::try_from(self.edges.len()).expect("int cast"));
        self.edges.push(edge);
        index
    }

    /// Does nothing besides release the `Edge` for reallocation by `new_edge`.
    /// Caller must detach the dependency from the linked list it is in.
    fn free_edge(&mut self, edge_index: EdgeIndex) {
        if edge_index.get() as usize == self.edges.len() - 1 {
            self.edges.pop();
        } else {
            // Leak on OOM is fine; next GC cycle reclaims it.
            self.edges_free_list.push(edge_index);
        }
    }

    /// When we delete an edge, connect its `prev_dependency` to its
    /// `next_dependency` (and vice versa). Does NOT touch the import list.
    fn disconnect_edge_from_dependency_list(&mut self, edge_index: EdgeIndex) {
        let edge = self.edges[edge_index.get() as usize];
        // Without a keyed row no path has two modules, and `retire_orphans` takes none.
        if self.bundled_files.has_keyed_rows() {
            self.lost_importer.push(edge.imported);
        }
        if let Some(prev) = edge.prev_dependency {
            self.edges[prev.get() as usize].next_dependency = edge.next_dependency;
            if let Some(next) = edge.next_dependency {
                self.edges[next.get() as usize].prev_dependency = edge.prev_dependency;
            }
        } else {
            // No prev → must be the head of the `imported` file's dependency list.
            let first_dep = &mut self.edge_lists[edge.imported.get() as usize].first_dep;
            debug_assert_eq!(*first_dep, Some(edge_index));
            if let Some(next) = edge.next_dependency {
                self.edges[next.get() as usize].prev_dependency = None;
                *first_dep = Some(next);
            } else {
                *first_dep = None;
            }
        }
    }

    /// Frees the edges from a file to what it imports.
    fn disconnect_imports(&mut self, file_index: FileIndex<SIDE>) {
        let mut it = self.edge_lists[file_index.get() as usize]
            .first_import
            .take();
        while let Some(edge_index) = it {
            let dep = self.edges[edge_index.get() as usize];
            it = dep.next_import;
            debug_assert_eq!(dep.dependency.get(), file_index.get());
            self.disconnect_edge_from_dependency_list(edge_index);
            self.free_edge(edge_index);
        }
    }

    /// Tombstones the slot without a swap-remove or reuse: FrameworkRouter, SerializedFailure and DirectoryWatchStore hold FileIndices into this graph.
    fn tombstone(&mut self, file_index: FileIndex<SIDE>) {
        let lists = &self.edge_lists[file_index.get() as usize];
        debug_assert!(lists.first_dep.is_none());
        debug_assert!(lists.first_import.is_none());
        self.bundled_files.tombstone(file_index.get() as usize);
    }

    fn is_imported(&self, file_index: FileIndex<SIDE>) -> bool {
        self.edge_lists[file_index.get() as usize]
            .first_dep
            .is_some()
    }

    /// Whether no module imports `file_index` and it has a key loader or shares its path with another module: only then can the import that named it name another module now.
    fn is_retire_candidate(&self, file_index: FileIndex<SIDE>) -> bool {
        let i = file_index.get() as usize;
        let files = &self.bundled_files;
        // A tombstone has no path.
        !files.keys()[i].is_empty()
            && !self.is_imported(file_index)
            && (files.key_loader_at(i).is_some() || files.path_has_other_module(i))
    }

    /// Takes what this bundle made for a file out of the chunk.
    fn remove_from_chunk(&mut self, file_index: FileIndex<SIDE>) {
        match SIDE {
            Side::Client => {
                let file = &self.bundled_files.values()[file_index.get() as usize];
                let code_len = file.content.js_code().map_or(0, <[u8]>::len);
                let parts = self.current_chunk_parts.len();
                self.current_chunk_parts.retain(|part| *part != file_index);
                let removed = parts - self.current_chunk_parts.len();
                self.current_chunk_len = self.current_chunk_len.saturating_sub(removed * code_len);
                self.unchanged_files
                    .retain(|unchanged| *unchanged != file_index);
            }
            Side::Server => {
                let mut i = 0;
                while i < self.current_chunk_source_maps.len() {
                    if self.current_chunk_source_maps[i].file_index.get() != file_index.get() {
                        i += 1;
                        continue;
                    }
                    let _ = self.current_chunk_source_maps.remove(i);
                    self.current_chunk_len -= self.current_chunk_code.remove(i).len();
                }
            }
        }
    }
}

impl Graphs {
    /// Takes the failure of a file that leaves its graph out of the failures, also if this bundle added it.
    fn retract_failure<const SIDE: Side>(&mut self, file_index: FileIndex<SIDE>)
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        if !self.as_mut().bundled_files.values()[file_index.get() as usize].failed() {
            return;
        }
        let owner = serialized_failure::OwnerPacked::new(SIDE, file_index.get());
        if let Some((_, failure)) = self.bundling_failures.fetch_swap_remove(&owner) {
            self.incremental_result.failures_removed.push(failure);
        }
        let owner = match SIDE {
            Side::Server => serialized_failure::Owner::Server(FileIndex::init(file_index.get())),
            Side::Client => serialized_failure::Owner::Client(FileIndex::init(file_index.get())),
        }
        .encode();
        let added = &mut self.incremental_result.failures_added;
        added.retain(|failure| failure.get_owner().encode() != owner);
    }
}

impl DevServer {
    /// Takes a file that no module imports out of its graph.
    fn disconnect_and_delete_file(&mut self, file: AnyFileIndex) {
        match file {
            AnyFileIndex::Client(index) => self.graphs.client.disconnect_imports(index),
            AnyFileIndex::Server(index) => self.graphs.server.disconnect_imports(index),
        }
        self.remove_dependencies_for_file(file);
        match file {
            AnyFileIndex::Client(index) => self.graphs.client.tombstone(index),
            AnyFileIndex::Server(index) => self.graphs.server.tombstone(index),
        }
    }

    /// Whether the dev server bundles a browser module also when no module imports it.
    fn is_client_root(&self, index: ClientFileIndex) -> bool {
        let Graphs { client, server, .. } = &self.graphs;
        let i = index.get() as usize;
        let file = &client.bundled_files.values()[i];
        if file.html_route_bundle_index.is_some()
            || file.is_hmr_root
            || file.is_special_framework_file
        {
            return true;
        }
        // A router type holds its client entry by index. No flag of the row says so.
        if (self.router.types.iter()).any(|router_type| {
            (router_type.client_file)
                .is_some_and(|id| from_opaque_file_id::<{ Side::Client }>(id) == index)
        }) {
            return true;
        }
        let path = &client.bundled_files.keys()[i];
        let refresh = self.framework.react_fast_refresh.as_ref();
        if refresh.is_some_and(|refresh| *refresh.import_source == **path) {
            return true;
        }
        // The server graph reaches the browser's row of a page, a stylesheet or an asset by its key.
        let twin = server.get_file_index(path, client.bundled_files.key_loader_at(i));
        twin.is_some_and(|twin| {
            server.get_file_by_index(twin).route == RouteKind::Route || server.is_imported(twin)
        })
    }

    /// A module that lost its last importer leaves its graph, the failures and the browser if it has a key loader or its path has another module. Runs when every importer of the bundle has its edges.
    pub(crate) fn retire_orphans(&mut self) {
        self.graph_safety_lock.assert_locked();

        // The server graph first: the module it retires can be what kept the browser's row of the same key.
        let mut named_by_this_bundle = Vec::new();
        while let Some(index) = self.graphs.server.lost_importer.pop() {
            let (i, graphs) = (index.get() as usize, &mut self.graphs);
            let file = &graphs.server.bundled_files.values()[i];
            // The router holds its entry, pages and layouts by index.
            if !graphs.server.is_retire_candidate(index)
                || file.route == RouteKind::Route
                || file.is_client_component_boundary
            {
                continue;
            }
            // `finalize_bundle` still reads the id of a client component that this bundle removed from its row.
            if (graphs.incremental_result.client_components_removed).contains(&index) {
                named_by_this_bundle.push(index);
                continue;
            }
            let path = &graphs.server.bundled_files.keys()[i];
            let key_loader = graphs.server.bundled_files.key_loader_at(i);
            if let Some(twin) = graphs.client.get_file_index(path, key_loader) {
                graphs.client.lost_importer.push(twin);
            }
            graphs.retract_failure(index);
            graphs.server.remove_from_chunk(index);
            self.disconnect_and_delete_file(AnyFileIndex::Server(index));
            self.graphs.server.bundled_files.values_mut()[i] = File::default();
        }
        self.graphs.server.lost_importer = named_by_this_bundle;

        while let Some(index) = self.graphs.client.lost_importer.pop() {
            if !self.graphs.client.is_retire_candidate(index) || self.is_client_root(index) {
                continue;
            }
            let (i, graphs) = (index.get() as usize, &mut self.graphs);
            let files = &graphs.client.bundled_files;
            let is_stylesheet = |row: usize| files.values()[row].file_kind() == FileKind::Css;
            let path = &files.keys()[i];
            let key_loader = files.key_loader_at(i);
            if is_stylesheet(i) {
                // The list names stylesheets by path.
                if let Some(stylesheets) = &mut self.has_tailwind_plugin_hack
                    && !(files.modules_of_path(path).into_iter())
                        .any(|row| row != i && is_stylesheet(row))
                {
                    let _ = stylesheets.swap_remove(path);
                }
            } else {
                let mut buf = bun_paths::Path::new();
                let id = graphs.client.module_id(&graphs.root, &mut buf, index);
                let id = id.into_owned().into_boxed_slice();
                graphs.client.retired_module_ids.push(id);
            }
            graphs.assets.unref_by_path(path, key_loader);
            graphs.retract_failure(index);
            graphs.client.remove_from_chunk(index);
            self.disconnect_and_delete_file(AnyFileIndex::Client(index));
            self.graphs.client.bundled_files.values_mut()[i] = File::default();
        }
    }
}

impl<const SIDE: bake::Side> IncrementalGraph<SIDE> {
    // ────────────────────────────────────────────────────────────────────────
    // receiveChunk
    // ────────────────────────────────────────────────────────────────────────

    /// Ensures a bundled chunk has an entry in `bundled_files`. Returns whether it already had one.
    fn get_or_put_chunk_file(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        index: bun_ast::Index,
        content: &ReceiveChunkContent,
    ) -> (FileIndex<SIDE>, bool) {
        let path = &ctx.sources[index.get() as usize].path;
        let key = path.key_for_incremental_graph();

        if cfg!(debug_assertions) {
            if let ReceiveChunkContent::Js { code, .. } = content {
                if strings::is_all_whitespace(code) {
                    bun_core::Output::panic(format_args!(
                        "Empty chunk is impossible: {} {}",
                        bstr::BStr::new(key),
                        match SIDE {
                            Side::Client => "client",
                            Side::Server => "server",
                        },
                    ));
                }
            }
        }

        let key_loader = ctx.key_loaders[index.get() as usize];
        let entry = self.bundled_files.entry(key, key_loader);
        let file_index = FileIndex::<SIDE>::init(entry.index() as u32);
        let found_existing = matches!(entry, Entry::Occupied(_));
        if let Entry::Vacant(entry) = entry {
            entry.insert(File::default());
            self.edge_lists.push(EdgeLists::default());
        }

        *ctx.get_cached_index(SIDE, index) =
            CachedFileIndex::from(Some::<FileIndex<SIDE>>(file_index));

        (file_index, found_existing)
    }
}

/// The server graph that a chunk was bundled for.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum ServerGraph {
    Rsc,
    Ssr,
}

impl DevServer {
    /// The code is kept in `current_chunk_code` until `reset`.
    pub(crate) fn receive_server_chunk(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        index: bun_ast::Index,
        content: ReceiveChunkContent,
        server_graph: ServerGraph,
    ) {
        self.graph_safety_lock.assert_locked();
        let graph = &mut self.graphs.server;
        let (file_index, found_existing) = graph.get_or_put_chunk_file(ctx, index, &content);

        let new_kind = match &content {
            ReceiveChunkContent::Js { .. } => FileKind::Js,
            ReceiveChunkContent::Css(_) => FileKind::Css,
        };
        let scb = ctx.server_to_client_bitset.is_set(index.get() as usize);
        let f = &mut graph.bundled_files.values_mut()[file_index.get() as usize];
        let result = &mut self.graphs.incremental_result;
        if !found_existing {
            *f = File {
                kind: new_kind,
                state: BuildState::Built,
                is_rsc: server_graph == ServerGraph::Rsc,
                is_ssr: server_graph == ServerGraph::Ssr,
                is_client_component_boundary: scb,
                route: RouteKind::NotRoute,
                ..Default::default()
            };
            if scb {
                result.client_components_added.push(file_index);
            }
        } else {
            f.kind = new_kind;
            match server_graph {
                ServerGraph::Ssr => f.is_ssr = true,
                ServerGraph::Rsc => f.is_rsc = true,
            }

            if core::mem::replace(&mut f.state, BuildState::Built) == BuildState::Failed {
                let owner = serialized_failure::OwnerPacked::new(Side::Server, file_index.get());
                let kv = self.graphs.bundling_failures.fetch_swap_remove(&owner);
                let kv = kv.unwrap_or_else(|| {
                    bun_core::Output::panic(format_args!("Missing failure in IncrementalGraph",))
                });
                result.failures_removed.push(kv.1);
            }

            if scb {
                f.is_client_component_boundary = true;
                result.client_components_added.push(file_index);
            } else if server_graph == ServerGraph::Rsc
                && core::mem::take(&mut f.is_client_component_boundary)
            {
                result.client_components_removed.push(file_index);
                let key = &graph.bundled_files.keys()[file_index.get() as usize];
                let key_loader = graph.bundled_files.key_loader_at(file_index.get() as usize);
                let client = &mut self.graphs.client;
                if let Some(client_index) = client.get_file_index(key, key_loader) {
                    let i = client_index.get() as usize;
                    if client.edge_lists[i].first_dep.is_some() {
                        // Another client component imports it.
                        client.bundled_files.values_mut()[i].is_hmr_root = false;
                    } else {
                        self.disconnect_and_delete_file(AnyFileIndex::Client(client_index));
                    }
                }
            }
        }

        let graph = &mut self.graphs.server;
        if let ReceiveChunkContent::Js { code, source_map } = content {
            let code_len = code.len();
            graph.bundled_files.values_mut()[file_index.get() as usize].set_code(&code);
            let line_count = strings::count_char(&code, b'\n') as u32;
            graph.current_chunk_code.push(code);
            graph.current_chunk_len += code_len;

            let packed = match source_map {
                Some(ReceiveChunkSourceMap {
                    mut chunk,
                    escaped_source: Some(escaped_source),
                }) if chunk.buffer.len() > 0 => packed_map::Shared::Some(
                    packed_map::PackedMap::new_non_empty(&mut chunk, escaped_source),
                ),
                _ => packed_map::Shared::LineCount(packed_map::LineCount::init(line_count)),
            };
            graph
                .current_chunk_source_maps
                .push(CurrentChunkSourceMapData {
                    file_index,
                    source_map: packed,
                });
        }
    }

    /// The graph takes ownership of the code.
    pub(crate) fn receive_client_chunk(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        index: bun_ast::Index,
        content: ReceiveChunkContent,
    ) {
        self.graph_safety_lock.assert_locked();
        let graph = &mut self.graphs.client;
        let (file_index, _) = graph.get_or_put_chunk_file(ctx, index, &content);

        let file = &mut graph.bundled_files.values_mut()[file_index.get() as usize];
        if let ReceiveChunkContent::Js { code, .. } = &content {
            file.set_code(code);
        }
        let existing = &*file;
        // Bundled again only because an importer was, with the same output. A stale file always goes in.
        if !existing.is_stale()
            && existing.is_hmr_root == ctx.server_to_client_bitset.is_set(index.get() as usize)
            && js_content_is_unchanged(existing, ctx, index, &content)
        {
            graph.unchanged_files.push(file_index);
            graph.push_chunk_part(ctx, file_index);
            return;
        }

        let File {
            state,
            code_hash,
            code_changed,
            html_route_bundle_index,
            is_special_framework_file,
            ..
        } = *existing;

        if state == BuildState::Failed {
            let owner = serialized_failure::OwnerPacked::new(Side::Client, file_index.get());
            let kv = self.graphs.bundling_failures.fetch_swap_remove(&owner);
            let kv = kv.unwrap_or_else(|| {
                bun_core::Output::panic(format_args!(
                    "Missing SerializedFailure in IncrementalGraph",
                ))
            });
            self.graphs.incremental_result.failures_removed.push(kv.1);
        }

        let (new_content, new_source_map, is_js) = match content {
            ReceiveChunkContent::Css(css) => {
                (Content::CssRoot(css), packed_map::Shared::None, false)
            }
            ReceiveChunkContent::Js { code, source_map } => {
                let kind = if ctx.loaders[index.get() as usize].is_javascript_like() {
                    Content::Js(code)
                } else {
                    Content::Asset(code)
                };
                if source_map.is_some() {
                    debug_assert!(html_route_bundle_index.is_none()); // suspect behind #17956
                }
                let sm = match source_map {
                    Some(mut sm) if sm.chunk.buffer.len() > 0 => {
                        packed_map::Shared::Some(packed_map::PackedMap::new_non_empty(
                            &mut sm.chunk,
                            sm.escaped_source.take().expect("escaped_source"),
                        ))
                    }
                    _ => {
                        // Source-map concatenation needs to know how many newlines to skip.
                        let count = match &kind {
                            Content::Js(c) | Content::Asset(c) => {
                                strings::count_char(&c[..], b'\n') as u32
                            }
                            _ => 0,
                        };
                        packed_map::Shared::LineCount(packed_map::LineCount::init(count))
                    }
                };
                (kind, sm, true)
            }
        };

        graph.bundled_files.values_mut()[file_index.get() as usize] = File {
            kind: new_content.kind(),
            state: BuildState::Built,
            code_hash,
            code_changed,
            is_rsc: false,
            is_ssr: false,
            is_client_component_boundary: false,
            route: RouteKind::NotRoute,
            is_hmr_root: ctx.server_to_client_bitset.is_set(index.get() as usize),
            is_special_framework_file,
            html_route_bundle_index,
            source_map: new_source_map,
            content: new_content,
        };

        if is_js {
            graph.push_chunk_part(ctx, file_index);
        }
    }

    /// A new import can reach an unchanged module that a page never got, and only the page knows which it has.
    /// So when imports changed, the unchanged modules follow the hot update, for the pages that lack them.
    pub(crate) fn offer_unchanged_files(&mut self) {
        let client = &mut self.graphs.client;
        // Server code reaches only a client component. A `clientPages` page loads again only if its update has no code.
        let may_be_reached = !client.current_chunk_parts.is_empty()
            || (client.unchanged_files.iter()).any(|&it| client.get_file_by_index(it).is_hmr_root);
        if !may_be_reached || !self.graphs.incremental_result.had_adjusted_edges {
            client.unchanged_files.clear();
        }
        for &index in &client.unchanged_files {
            let file = &client.bundled_files.values()[index.get() as usize];
            client.current_chunk_len += file.content.js_code().map_or(0, <[u8]>::len);
            client.current_chunk_parts.push(index);
        }
    }

    /// An edit to a page of a `clientPages` router can change only what runs on the server, such as
    /// its data loader. Takes the browser copy of such a page out of the hot update, so that the
    /// browser loads the page again.
    pub(crate) fn leave_out_pages_that_changed_on_server_only(&mut self) {
        let Some(framework) = self.client_transpiler.options.framework.as_deref() else {
            return;
        };
        let Graphs { client, server, .. } = &mut self.graphs;
        let table = &client.bundled_files;
        let (keys, files) = (table.keys(), table.values());
        let mut chunk_len = client.current_chunk_len;
        client.current_chunk_parts.retain(|index| {
            let i = index.get() as usize;
            let (key, file) = (&keys[i], &files[i]);
            let changed_on_server_only = !file.code_changed
                && framework.client_page_server_exports(key).is_some()
                && (server.bundled_files.get(key, table.key_loader_at(i)))
                    .is_some_and(|file| file.code_changed);
            if changed_on_server_only {
                chunk_len -= file.content.js_code().map_or(0, <[u8]>::len);
            }
            !changed_on_server_only
        });
        client.current_chunk_len = chunk_len;
    }
}

impl Graphs {
    // ────────────────────────────────────────────────────────────────────────
    // processChunkDependencies
    // ────────────────────────────────────────────────────────────────────────

    /// Second pass of IncrementalGraph indexing: updates dependency information
    /// for each file and resolves what the HMR roots are.
    pub(crate) fn process_chunk_dependencies<const SIDE: Side>(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        mode: ProcessMode,
        bundle_graph_index: impl Into<bun_ast::Index>,
    ) -> Result<(), crate::Error>
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        let bundle_graph_index: bun_ast::Index = bundle_graph_index.into();
        let file_index: FileIndex<SIDE> = ctx
            .get_cached_index(SIDE, bundle_graph_index)
            .unwrap::<SIDE>()
            .expect("unresolved index"); // do not process for failed chunks

        // Build a map from the existing import list. Later, entries that
        // were not marked as `.seen = true` will be freed.
        let mut quick_lookup: ArrayHashMap<FileIndex<SIDE>, TempLookup> = ArrayHashMap::default();
        let graph = self.as_mut();
        {
            let mut it = graph.edge_lists[file_index.get() as usize].first_import;
            while let Some(edge_index) = it {
                let dep = graph.edges[edge_index.get() as usize];
                it = dep.next_import;
                debug_assert_eq!(dep.dependency.get(), file_index.get());
                quick_lookup.put_no_clobber(
                    dep.imported,
                    TempLookup {
                        seen: false,
                        edge_index,
                    },
                );
            }
        }

        // `process_chunk_import_records` appends new entries (always seen=true).
        // Snapshot the length so the new ones are ignored when removing edges.
        let quick_lookup_values_to_care_len = quick_lookup.count();

        // A new import linked list is constructed from scratch.
        let mut new_imports: Option<EdgeIndex> = None;

        // The two copies of a file that both server graphs bundle share one row and each comes here, so while a module has a key loader (`retire_orphans` reads the edges then) an edge of that row is freed only when both copies came and neither has the import.
        let mut copy = ServerCopy::Only;
        if mode == ProcessMode::Normal && matches!(SIDE, Side::Server) {
            let i = file_index.get() as usize;
            let file = &graph.bundled_files.values()[i];
            if file.is_rsc && file.is_ssr && graph.bundled_files.has_keyed_rows() {
                copy = if ctx.server_seen_bit_set.is_set_allow_out_of_bound(i, false) {
                    ServerCopy::Second
                } else {
                    ServerCopy::First
                };
                if i < ctx.server_seen_bit_set.bit_length() {
                    ctx.server_seen_bit_set.set(i);
                }
            }
        }

        match mode {
            ProcessMode::Normal => self.process_chunk_import_records(
                ctx,
                &mut quick_lookup,
                &mut new_imports,
                file_index,
                bundle_graph_index,
            )?,
            ProcessMode::Css => self.process_css_chunk_import_records(
                ctx,
                &mut quick_lookup,
                &mut new_imports,
                file_index,
                bundle_graph_index,
            )?,
        }

        // Clear the old head before freeing so `check_edge_removal` wouldn't
        // see a stale reference.
        self.as_mut().edge_lists[file_index.get() as usize].first_import = None;

        // '.seen = false' means an import was removed and should be freed.
        let mut imports_changed = quick_lookup.count() != quick_lookup_values_to_care_len;
        for val in &quick_lookup.values()[0..quick_lookup_values_to_care_len] {
            if val.seen {
                continue;
            }
            let unseen_by_first_copy = &mut ctx.server_edges_unseen_by_first_copy;
            let other_copy_may_import = match copy {
                ServerCopy::Only => false,
                ServerCopy::First => {
                    unseen_by_first_copy.push(val.edge_index);
                    true
                }
                ServerCopy::Second => {
                    let at = (unseen_by_first_copy.iter()).position(|edge| *edge == val.edge_index);
                    at.map(|at| unseen_by_first_copy.swap_remove(at)).is_none()
                }
            };
            if other_copy_may_import {
                let graph = self.as_mut();
                graph.edges[val.edge_index.get() as usize].next_import = new_imports;
                new_imports = Some(val.edge_index);
                continue;
            }
            imports_changed = true;
            self.incremental_result.had_adjusted_edges = true;
            let graph = self.as_mut();
            graph.disconnect_edge_from_dependency_list(val.edge_index);
            graph.free_edge(val.edge_index);
        }

        self.as_mut().edge_lists[file_index.get() as usize].first_import = new_imports;

        // A module that the hot update left out, with the imports it had, changes no route.
        if matches!(SIDE, Side::Client)
            && mode == ProcessMode::Normal
            && !imports_changed
            && !ctx
                .client_files_updated
                .is_set_allow_out_of_bound(file_index.get() as usize, true)
        {
            return Ok(());
        }

        // Follow this file to the route / HMR root to mark it stale.
        self.trace_dependencies(
            file_index,
            ctx.gts,
            TraceDependencyGoal::StopAtBoundary,
            file_index,
        );
        Ok(())
    }

    fn process_chunk_import_records<const SIDE: Side>(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        quick_lookup: &mut ArrayHashMap<FileIndex<SIDE>, TempLookup>,
        new_imports: &mut Option<EdgeIndex>,
        file_index: FileIndex<SIDE>,
        index: bun_ast::Index,
    ) -> Result<(), crate::Error>
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        debug_assert!(index.is_valid());
        debug_assert!(!ctx.loaders[index.get() as usize].is_css());

        let records_len = ctx.import_records[index.get() as usize].len();
        for i in 0..records_len {
            // Note: snapshot the fields we need so the shared borrow
            // on `ctx.import_records` ends before `process_edge_attachment`
            // takes `&mut ctx`.
            let (flags, src, key, key_loader) = {
                let ir = &ctx.import_records[index.get() as usize].as_slice()[i];
                // If an `onResolve` plugin resolved the import, `ir.path` is still the specifier.
                let path = if ir.source_index.is_valid() {
                    &ctx.sources[ir.source_index.get() as usize].path
                } else {
                    &ir.path
                };
                let key = path.key_for_incremental_graph();
                (ir.flags, ir.source_index, key, ctx.import_key_loader(ir))
            };
            let _ = self.process_edge_attachment(
                ctx,
                quick_lookup,
                new_imports,
                file_index,
                flags,
                src,
                key,
                key_loader,
                EdgeAttachmentMode::JsOrHtml,
            )?;
        }
        Ok(())
    }

    fn process_css_chunk_import_records<const SIDE: Side>(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        quick_lookup: &mut ArrayHashMap<FileIndex<SIDE>, TempLookup>,
        new_imports: &mut Option<EdgeIndex>,
        file_index: FileIndex<SIDE>,
        bundler_index: bun_ast::Index,
    ) -> Result<(), crate::Error>
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        debug_assert!(bundler_index.is_valid());
        debug_assert!(ctx.loaders[bundler_index.get() as usize].is_css());

        // Queue avoids stack overflow; `process_edge_attachment` stops at a file
        // this walk has already seen.
        let mut queue: Vec<bun_ast::Index> = Vec::new();
        queue.push(bundler_index);

        while let Some(idx) = queue.pop() {
            let records_len = ctx.import_records[idx.get() as usize].len();
            for i in 0..records_len {
                let (flags, src, key, key_loader) = {
                    let ir = &ctx.import_records[idx.get() as usize].as_slice()[i];
                    let key = ir.path.key_for_incremental_graph();
                    (ir.flags, ir.source_index, key, ctx.import_key_loader(ir))
                };
                let result = self.process_edge_attachment(
                    ctx,
                    quick_lookup,
                    new_imports,
                    file_index,
                    flags,
                    src,
                    key,
                    key_loader,
                    EdgeAttachmentMode::Css,
                )?;
                if result == EdgeAttachmentResult::Continue && src.is_valid() {
                    queue.push(src);
                }
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn process_edge_attachment<const SIDE: Side>(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        quick_lookup: &mut ArrayHashMap<FileIndex<SIDE>, TempLookup>,
        new_imports: &mut Option<EdgeIndex>,
        file_index: FileIndex<SIDE>,
        ir_flags: bun_ast::ImportRecordFlags,
        ir_source_index: bun_ast::Index,
        key: &[u8],
        key_loader: Option<Loader>,
        mode: EdgeAttachmentMode,
    ) -> Result<EdgeAttachmentResult, crate::Error>
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        // Duplicated import records are marked unused by `ConvertESMExportsForHmr`.
        if ir_flags.contains(bun_ast::ImportRecordFlags::IS_UNUSED) {
            return Ok(EdgeAttachmentResult::Stop);
        }
        if ir_source_index.is_runtime() {
            return Ok(EdgeAttachmentResult::Stop);
        }

        // Locate the FileIndex from bundle_v2's Source.Index.
        let imported_file_index: FileIndex<SIDE> = 'brk: {
            if ir_source_index.is_valid() {
                let kind = if mode == EdgeAttachmentMode::Css {
                    if ctx.loaders[ir_source_index.get() as usize].is_css() {
                        FileKind::Css
                    } else {
                        FileKind::Asset
                    }
                } else {
                    FileKind::Unknown
                };
                if let Some(i) = ctx.get_cached_index(SIDE, ir_source_index).unwrap::<SIDE>() {
                    break 'brk i;
                } else if mode == EdgeAttachmentMode::Css {
                    let index = self.as_mut().insert_empty(key, key_loader, kind);
                    ctx.gts.resize(SIDE, index.get() as usize + 1)?;
                    if kind == FileKind::Css {
                        self.receive_css_child(index);
                        if self.recovered_on_server(ctx, ir_source_index, key, key_loader) {
                            self.insert_css_file_on_server(ctx, ir_source_index, key, key_loader);
                        }
                    }
                    break 'brk index;
                }
            }
            match mode {
                // Invalid source indices in CSS are external URLs.
                EdgeAttachmentMode::Css => return Ok(EdgeAttachmentResult::Stop),
                // Check IncrementalGraph for a file from a prior build.
                EdgeAttachmentMode::JsOrHtml => {
                    match self.as_mut().get_file_index(key, key_loader) {
                        Some(i) => i,
                        None => return Ok(EdgeAttachmentResult::Continue),
                    }
                }
            }
        };

        let graph = self.as_mut();
        debug_assert!((imported_file_index.get() as usize) < graph.bundled_files.len());

        // Only a root is bundled again with the files that `@import` it, and can be linked then.
        if ir_flags.contains(bun_ast::ImportRecordFlags::HAS_PATH_OF_FAILED_STYLESHEET) {
            let file = &graph.bundled_files.values()[imported_file_index.get() as usize];
            if !(file.failed() && matches!(file.content, Content::CssRoot(_))) {
                return Ok(EdgeAttachmentResult::Continue);
            }
        }

        let is_accepted = ir_flags.contains(bun_ast::ImportRecordFlags::IS_HOT_ACCEPTED);
        let gop = quick_lookup.get_or_put(imported_file_index);
        if gop.found_existing {
            let ei = gop.value_ptr.edge_index;
            let edge = &mut graph.edges[ei.get() as usize];
            // Ends the walk of circular `@import`s. Each css root walks on its own, because two roots
            // of one bundle can import the same file and both need the edge.
            if gop.value_ptr.seen {
                edge.is_accepted |= is_accepted;
                return Ok(EdgeAttachmentResult::Stop);
            }
            gop.value_ptr.seen = true;
            edge.is_accepted = is_accepted;
            edge.next_import = *new_imports;
            *new_imports = Some(ei);
        } else {
            // A new edge is needed to represent the dependency and import.
            let first_dep = graph.edge_lists[imported_file_index.get() as usize].first_dep;
            let edge = graph.new_edge(Edge {
                next_import: *new_imports,
                next_dependency: first_dep,
                prev_dependency: None,
                imported: imported_file_index,
                dependency: file_index,
                is_accepted,
            });
            if let Some(dep) = first_dep {
                graph.edges[dep.get() as usize].prev_dependency = Some(edge);
            }
            *new_imports = Some(edge);
            graph.edge_lists[imported_file_index.get() as usize].first_dep = Some(edge);

            self.incremental_result.had_adjusted_edges = true;

            *gop.value_ptr = TempLookup {
                edge_index: edge,
                seen: true,
            };
        }
        Ok(EdgeAttachmentResult::Continue)
    }

    /// An `@import`ed stylesheet gets no `receive_client_chunk`, so the pass over its root's imports
    /// keeps it a css child and clears a failure that this bundle did not repeat.
    fn receive_css_child<const SIDE: Side>(&mut self, index: FileIndex<SIDE>)
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        let file = &mut self.as_mut().bundled_files.values_mut()[index.get() as usize];
        match file.content {
            Content::Unknown => {
                file.kind = FileKind::Css;
                file.content = Content::CssChild;
            }
            Content::CssChild => {}
            _ => return,
        }
        if !file.failed() {
            return;
        }
        let owner = serialized_failure::Owner::Client(ClientFileIndex::init(index.get()));
        if self.incremental_result.added_failure_for(owner) {
            return;
        }
        self.as_mut().bundled_files.values_mut()[index.get() as usize].state = BuildState::Stale;
        let owner = serialized_failure::OwnerPacked::new(Side::Client, index.get());
        if let Some(kv) = self.bundling_failures.fetch_swap_remove(&owner) {
            self.incremental_result.failures_removed.push(kv.1);
        }
    }

    // ────────────────────────────────────────────────────────────────────────
    // traceDependencies / traceImports
    // ────────────────────────────────────────────────────────────────────────

    /// Walks dependents (importers) outward from `file_index`, marking
    /// visited files in `gts` to find the routes/HMR roots affected by a
    /// change.
    pub(crate) fn trace_dependencies<const SIDE: Side>(
        &mut self,
        file_index: FileIndex<SIDE>,
        gts: &mut GraphTraceState,
        goal: TraceDependencyGoal,
        from_file_index: FileIndex<SIDE>,
    ) where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        if gts.bits(SIDE).is_set(file_index.get() as usize) {
            return;
        }
        gts.bits(SIDE).set(file_index.get() as usize);

        match SIDE {
            Side::Server => self.visit_server_dependency(ServerFileIndex::init(file_index.get())),
            Side::Client => {
                let file = ClientFileIndex::init(file_index.get());
                let from = ClientFileIndex::init(from_file_index.get());
                if self
                    .visit_client_dependency(file, gts, goal, from)
                    .is_break()
                {
                    return;
                }
            }
        }

        let graph = self.as_mut();

        // Certain files do not propagate updates to dependencies.
        if goal == TraceDependencyGoal::StopAtBoundary {
            if graph.bundled_files.values()[file_index.get() as usize].stops_dependency_trace(SIDE)
            {
                return;
            }
        }

        // Recurse.
        let mut it = graph.edge_lists[file_index.get() as usize].first_dep;
        while let Some(dep_index) = it {
            let edge = self.as_mut().edges[dep_index.get() as usize];
            it = edge.next_dependency;
            self.trace_dependencies(edge.dependency, gts, goal, file_index);
        }
    }

    fn visit_server_dependency(&mut self, file_index: ServerFileIndex) {
        let (route, is_scb) = {
            let file = &self.server.bundled_files.values()[file_index.get() as usize];
            (file.route, file.is_client_component_boundary)
        };
        if route == RouteKind::Route {
            let route_index = self
                .route_lookup
                .get(&file_index)
                .copied()
                .unwrap_or_else(|| {
                    bun_core::Output::panic(format_args!(
                        "Route not in lookup index: {} {:?}",
                        file_index.get(),
                        bstr::BStr::new(
                            &self.server.bundled_files.keys()[file_index.get() as usize]
                        ),
                    ))
                });
            self.incremental_result
                .framework_routes_affected
                .push(route_index);
        }
        if is_scb {
            self.incremental_result
                .client_components_affected
                .push(file_index);
        }
    }

    fn visit_client_dependency(
        &mut self,
        file_index: ClientFileIndex,
        gts: &mut GraphTraceState,
        goal: TraceDependencyGoal,
        from_file_index: ClientFileIndex,
    ) -> ControlFlow<()> {
        let (is_hmr_root, html_rbi) = {
            let file = &self.client.bundled_files.values()[file_index.get() as usize];
            (file.is_hmr_root, file.html_route_bundle_index)
        };
        if is_hmr_root {
            let key = &self.client.bundled_files.keys()[file_index.get() as usize];
            let key_loader = self
                .client
                .bundled_files
                .key_loader_at(file_index.get() as usize);
            if let Some(index) = self.server.get_file_index(key, key_loader) {
                self.trace_dependencies(index, gts, goal, index);
            }
        } else if let Some(route_bundle_index) = html_rbi {
            // HTML modified or asset modified → hard reload; else soft.
            let hard = from_file_index == file_index
                || matches!(
                    self.client.bundled_files.values()[from_file_index.get() as usize].content,
                    Content::Asset(_),
                );
            let ir = &mut self.incremental_result;
            if hard {
                ir.html_routes_hard_affected.push(route_bundle_index);
            } else {
                ir.html_routes_soft_affected.push(route_bundle_index);
            }
            if goal == TraceDependencyGoal::StopAtBoundary {
                return ControlFlow::Break(());
            }
        }
        ControlFlow::Continue(())
    }

    /// Walks imports inward from `file_index`, marking visited files in
    /// `gts` to collect everything a bundle for this file must include.
    pub(crate) fn trace_imports<const SIDE: Side>(
        &mut self,
        file_index: FileIndex<SIDE>,
        gts: &mut GraphTraceState,
        goal: TraceImportGoal,
    ) where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        if gts.bits(SIDE).is_set(file_index.get() as usize) {
            return;
        }
        gts.bits(SIDE).set(file_index.get() as usize);

        match SIDE {
            Side::Server => {
                self.visit_server_import(ServerFileIndex::init(file_index.get()), gts, goal)
            }
            Side::Client => {
                let file = ClientFileIndex::init(file_index.get());
                if self.visit_client_import(file, gts, goal).is_break() {
                    return;
                }
            }
        }

        // Recurse.
        let mut it = self.as_mut().edge_lists[file_index.get() as usize].first_import;
        while let Some(dep_index) = it {
            let edge = self.as_mut().edges[dep_index.get() as usize];
            it = edge.next_import;
            self.trace_imports(edge.imported, gts, goal);
        }
    }

    fn visit_server_import(
        &mut self,
        file_index: ServerFileIndex,
        gts: &mut GraphTraceState,
        goal: TraceImportGoal,
    ) {
        let (is_scb, kind, failed) = {
            let f = &self.server.bundled_files.values()[file_index.get() as usize];
            (f.is_client_component_boundary, f.kind, f.failed())
        };
        if is_scb || kind == FileKind::Css {
            let key = &self.server.bundled_files.keys()[file_index.get() as usize];
            let key_loader = self
                .server
                .bundled_files
                .key_loader_at(file_index.get() as usize);
            if let Some(index) = self.client.get_file_index(key, key_loader) {
                self.trace_imports(index, gts, goal);
            }

            if cfg!(debug_assertions) && kind == FileKind::Css {
                // Server CSS files never have imports.
                let lists = &self.server.edge_lists[file_index.get() as usize];
                debug_assert!(lists.first_import.is_none());
            }
        }
        if goal == TraceImportGoal::FindErrors && failed {
            let owner = serialized_failure::OwnerPacked::new(Side::Server, file_index.get());
            let fail = self
                .bundling_failures
                .get(&owner)
                .cloned()
                .expect("Failed to get bundling failure");
            gts.failures.push(fail);
        }
    }

    fn visit_client_import(
        &mut self,
        file_index: ClientFileIndex,
        gts: &mut GraphTraceState,
        goal: TraceImportGoal,
    ) -> ControlFlow<()> {
        // A failed css root keeps its `CssRoot` content, so check for failures before the css check.
        if goal == TraceImportGoal::FindErrors
            && self.client.bundled_files.values()[file_index.get() as usize].failed()
        {
            let owner = serialized_failure::OwnerPacked::new(Side::Client, file_index.get());
            let fail = self
                .bundling_failures
                .get(&owner)
                .cloned()
                .expect("Failed to get bundling failure");
            gts.failures.push(fail);
            return ControlFlow::Break(());
        }

        {
            let f = &self.client.bundled_files.values()[file_index.get() as usize];
            match &f.content {
                Content::CssChild => {
                    debug_assert!(
                        goal == TraceImportGoal::FindErrors,
                        "only CSS roots should be found by tracing"
                    );
                }
                Content::CssRoot(id) => {
                    if goal == TraceImportGoal::FindCss {
                        self.client.current_css_files.push(*id);
                    }
                    // CSS can't import JS, but an `@import` can fail to parse.
                    if goal != TraceImportGoal::FindErrors {
                        return ControlFlow::Break(());
                    }
                }
                _ => {}
            }
        }

        if goal == TraceImportGoal::FindClientModules {
            let len = self.client.bundled_files.values()[file_index.get() as usize]
                .content
                .js_code()
                .map(|c| c.len())
                .unwrap_or(0);
            self.client.current_chunk_parts.push(file_index);
            self.client.current_chunk_len += len;
        }
        ControlFlow::Continue(())
    }

    // ────────────────────────────────────────────────────────────────────────
    // insertStale / insertEmpty / insertCssFileOnServer / insertFailure
    // ────────────────────────────────────────────────────────────────────────

    /// `IncrementalGraph(side).insertStale` — adds a file to the graph in the
    /// stale state without bundled content. Thin forwarder (spec :1295).
    pub(crate) fn insert_stale<const SIDE: Side>(
        &mut self,
        abs_path: &[u8],
        key_loader: Option<Loader>,
        bake_graph: bake::Graph,
    ) -> FileIndex<SIDE>
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        self.insert_stale_extra(abs_path, key_loader, bake_graph, RouteKind::NotRoute)
    }

    /// `IncrementalGraph(side).insertStaleExtra` (spec :1300).
    pub(crate) fn insert_stale_extra<const SIDE: Side>(
        &mut self,
        abs_path: &[u8],
        key_loader: Option<Loader>,
        bake_graph: bake::Graph,
        route: RouteKind,
    ) -> FileIndex<SIDE>
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        debug_assert!(match SIDE {
            Side::Client => bake_graph == bake::Graph::Client,
            Side::Server => bake_graph != bake::Graph::Client,
        });
        let graph = self.as_mut();
        let entry = graph.bundled_files.entry(abs_path, key_loader);
        let idx = entry.index();
        let found_existing = matches!(entry, Entry::Occupied(_));
        match entry {
            Entry::Occupied(file) => {
                if matches!(SIDE, Side::Server) && route == RouteKind::Route {
                    file.into_mut().route = RouteKind::Route;
                }
            }
            Entry::Vacant(file) => {
                file.insert(File::default());
                graph.edge_lists.push(EdgeLists::default());
            }
        }
        graph.mark_stale(idx);

        match SIDE {
            Side::Client => {
                // The rebuild replaces a css root's asset (`replace_asset_path`) or drops it (`insert_failure`).
                if graph.bundled_files.values_mut()[idx].free_content() {
                    self.assets.unref_by_path(abs_path, key_loader);
                }
            }
            Side::Server => {
                let is_ssr_graph = bake_graph == bake::Graph::Ssr;
                if !found_existing {
                    graph.bundled_files.values_mut()[idx] = File {
                        kind: FileKind::Unknown,
                        is_rsc: !is_ssr_graph,
                        is_ssr: is_ssr_graph,
                        route,
                        is_client_component_boundary: false,
                        ..Default::default()
                    };
                } else if is_ssr_graph {
                    graph.bundled_files.values_mut()[idx].is_ssr = true;
                } else {
                    graph.bundled_files.values_mut()[idx].is_rsc = true;
                }
            }
        }
        FileIndex::init(idx as u32)
    }
}

impl<const SIDE: bake::Side> IncrementalGraph<SIDE> {
    /// `IncrementalGraph(side).insertEmpty(abs_path, kind)` (spec :1354).
    pub(crate) fn insert_empty(
        &mut self,
        abs_path: &[u8],
        key_loader: Option<Loader>,
        kind: FileKind,
    ) -> FileIndex<SIDE> {
        let entry = self.bundled_files.entry(abs_path, key_loader);
        let idx = entry.index();
        if let Entry::Vacant(entry) = entry {
            entry.insert(match SIDE {
                Side::Client => File {
                    kind,
                    content: match kind {
                        FileKind::Unknown => Content::Unknown,
                        FileKind::Js => Content::Js(Box::default()),
                        FileKind::Asset => Content::Asset(Box::default()),
                        FileKind::Css => Content::CssChild,
                    },
                    ..Default::default()
                },
                Side::Server => File {
                    kind,
                    ..Default::default()
                },
            });
            self.edge_lists.push(EdgeLists::default());
        }
        FileIndex::init(idx as u32)
    }

    /// Makes the entry point of a chunk that failed to print a css root again, so a trace
    /// still finds the stylesheet. `id` is the hash of its path.
    pub(crate) fn restore_failed_css_root(&mut self, index: FileIndex<SIDE>, id: u64) {
        debug_assert!(matches!(SIDE, Side::Client));
        let f = &mut self.bundled_files.values_mut()[index.get() as usize];
        debug_assert!(f.failed());
        f.kind = FileKind::Css;
        f.content = Content::CssRoot(id);
    }
}

impl Graphs {
    /// `IncrementalGraph(.server).insertCssFileOnServer` (spec :1390).
    /// Server CSS files are just targets for graph traversal; content lives
    /// only on the client. The record stays stale: it has no module for `with { type: "text" }`.
    pub(crate) fn insert_css_file_on_server(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        index: bun_ast::Index,
        abs_path: &[u8],
        key_loader: Option<Loader>,
    ) {
        let entry = self.server.bundled_files.entry(abs_path, key_loader);
        let file_index = ServerFileIndex::init(entry.index() as u32);
        *ctx.get_cached_index(Side::Server, index) = CachedFileIndex::from(Some(file_index));
        let owner = serialized_failure::Owner::Server(file_index);
        if self.incremental_result.added_failure_for(owner) {
            return;
        }
        if let Entry::Vacant(_) = entry {
            self.server.edge_lists.push(EdgeLists::default());
        }
        entry.insert(File {
            kind: FileKind::Css,
            ..Default::default()
        });
        let owner = serialized_failure::OwnerPacked::new(Side::Server, file_index.get());
        if let Some(kv) = self.bundling_failures.fetch_swap_remove(&owner) {
            self.incremental_result.failures_removed.push(kv.1);
        }
    }

    /// A stylesheet that a server file imports is parsed for the server graph, which then owns its failure.
    pub(crate) fn recovered_on_server(
        &self,
        ctx: &HotUpdateContext<'_>,
        index: bun_ast::Index,
        abs_path: &[u8],
        key_loader: Option<Loader>,
    ) -> bool {
        ctx.targets[index.get() as usize].bake_graph() != bake::Graph::Client
            && (self.server.bundled_files.get(abs_path, key_loader)).is_some_and(File::failed)
    }

    /// `IncrementalGraph(side).insertFailure` (spec :1419).
    pub(crate) fn insert_failure<const SIDE: Side>(
        &mut self,
        key: InsertFailureKey<'_>,
        log: &bun_ast::Log,
    ) where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        let graph = self.as_mut();
        let (idx, parsed_for) = match key {
            InsertFailureKey::AbsPath(abs_path, key_loader, bake_graph) => {
                let entry = graph.bundled_files.entry(abs_path, key_loader);
                let i = entry.index();
                if let Entry::Vacant(entry) = entry {
                    entry.insert(File::default());
                    graph.edge_lists.push(EdgeLists::default());
                }
                (i, Some(bake_graph))
            }
            InsertFailureKey::Index(i) => (i as usize, None),
        };

        let file = &mut graph.bundled_files.values_mut()[idx];
        file.state = BuildState::Failed;
        match SIDE {
            Side::Client => {
                if file.free_content() || file.kind == FileKind::Css {
                    let files = &self.client.bundled_files;
                    self.assets
                        .unref_by_path(&files.keys()[idx], files.key_loader_at(idx));
                }
            }
            Side::Server => match parsed_for {
                Some(bake::Graph::Ssr) => file.is_ssr = true,
                Some(_) => file.is_rsc = true,
                None => {}
            },
        }

        let fail_owner = serialized_failure::OwnerPacked::new(SIDE, idx as u32);

        // Errors print straight to the terminal; a stdio manager that could
        // re-render the error list alongside a REPL is a pending idea.
        let _ = log.print(bun_core::Output::error_writer());

        let failure = {
            let mut buf = bun_paths::Path::new();
            let key = match SIDE {
                Side::Server => &self.server.bundled_files.keys()[idx],
                Side::Client => &self.client.bundled_files.keys()[idx],
            };
            let owner_display_name = relative_path(&self.root, &mut buf, key);
            let owner = match SIDE {
                Side::Server => serialized_failure::Owner::Server(FileIndex::init(idx as u32)),
                Side::Client => serialized_failure::Owner::Client(FileIndex::init(idx as u32)),
            };
            (log.msgs).with_taken(|msgs| {
                SerializedFailure::init_from_log(owner, owner_display_name, msgs)
            })
        };
        self.incremental_result.failures_added.push(failure.clone());
        if let Some(replaced) = self.bundling_failures.insert(fail_owner, failure) {
            self.incremental_result.failures_removed.push(replaced);
        }
    }
}

impl<const SIDE: bake::Side> IncrementalGraph<SIDE> {
    // ────────────────────────────────────────────────────────────────────────
    // onFileDeleted / invalidate
    // ────────────────────────────────────────────────────────────────────────

    /// `IncrementalGraph(side).onFileDeleted` (spec :1528). A file is gone, so every module of its path is.
    pub(crate) fn on_file_deleted(&mut self, abs_path: &[u8], bv2: &mut bun_bundler::BundleV2<'_>) {
        let modules = self.bundled_files.modules_of_path(abs_path);
        if modules.is_empty() {
            return;
        }

        // Disconnect all imports.
        for &index in &modules {
            self.disconnect_imports(FileIndex::init(index as u32));
        }

        // Rebuild all dependencies.
        for &index in &modules {
            let mut it = self.edge_lists[index].first_dep;
            while let Some(edge_index) = it {
                let dep = self.edges[edge_index.get() as usize];
                it = dep.next_dependency;
                debug_assert_eq!(dep.imported.get() as usize, index);
                let importer = dep.dependency.get() as usize;
                let key = &self.bundled_files.keys()[importer];
                let key_loader = self.bundled_files.key_loader_at(importer);
                let file = &self.bundled_files.values()[importer];
                let loader = file
                    .html_route_bundle_index
                    .is_some()
                    .then_some(bun_ast::Loader::Html);
                let mut enqueue = |target| {
                    bun_core::handle_oom(
                        bv2.enqueue_file_from_dev_server_incremental_graph_invalidation(
                            key, target, loader, key_loader,
                        ),
                    )
                };
                match SIDE {
                    Side::Client => enqueue(bun_ast::Target::Browser),
                    Side::Server => {
                        if file.is_rsc {
                            enqueue(bun_ast::Target::Bun);
                        }
                        if file.rebundles_for_ssr_graph() {
                            enqueue(bun_ast::Target::ServerComponentsSsr);
                        }
                    }
                }
            }
        }

        // Bust the resolution cache of the dir containing this file.
        let dirname = bun_paths::dirname(abs_path).unwrap_or(abs_path);
        let _ = bv2.transpiler.resolver.bust_dir_cache(dirname);

        // Clear the cached entries from the path→source-index maps: `remove` drops every key loader of the path.
        for map in bv2.graph.build_graphs.values_mut() {
            map.remove(abs_path);
        }
    }

    /// Appends row `index` as a css entry point. A row with a key loader is bundled again under that loader.
    fn append_css_entry_point(&self, entry_points: &mut EntryPointList, index: usize) {
        let abs_path = &self.bundled_files.keys()[index];
        match self.bundled_files.key_loader_at(index) {
            None => entry_points.append_css(abs_path),
            Some(loader) => entry_points.append_keyed(
                abs_path,
                loader,
                entry_point_list::Flags::CLIENT | entry_point_list::Flags::CSS,
            ),
        }
    }

    /// See `EntryPointList::append_html`. The html file of a route has no key loader.
    fn append_client_entry_point(&self, entry_points: &mut EntryPointList, index: usize) {
        debug_assert!(matches!(SIDE, Side::Client));
        let abs_path = &self.bundled_files.keys()[index];
        if let Some(loader) = self.bundled_files.key_loader_at(index) {
            entry_points.append_keyed(abs_path, loader, entry_point_list::Flags::CLIENT)
        } else if self.bundled_files.values()[index]
            .html_route_bundle_index
            .is_some()
        {
            entry_points.append_html(abs_path)
        } else {
            entry_points.append_js(abs_path, bake::Graph::Client)
        }
    }

    fn append_server_entry_point(
        &self,
        entry_points: &mut EntryPointList,
        index: usize,
        graph: bake::Graph,
    ) {
        debug_assert!(matches!(SIDE, Side::Server));
        let abs_path = &self.bundled_files.keys()[index];
        match self.bundled_files.key_loader_at(index) {
            None => entry_points.append_js(abs_path, graph),
            Some(loader) => entry_points.append_keyed(
                abs_path,
                loader,
                match graph {
                    bake::Graph::Ssr => entry_point_list::Flags::SSR,
                    _ => entry_point_list::Flags::SERVER,
                },
            ),
        }
    }

    /// Appends each module of `abs_path` that is css as a css entry point.
    pub(crate) fn append_css_modules_of_path(
        &self,
        abs_path: &[u8],
        entry_points: &mut EntryPointList,
    ) {
        debug_assert!(matches!(SIDE, Side::Client));
        for index in self.bundled_files.modules_of_path(abs_path) {
            if self.bundled_files.values()[index].file_kind() == FileKind::Css {
                self.append_css_entry_point(entry_points, index);
            }
        }
    }

    /// `IncrementalGraph(side).invalidate` (spec :1589). Given a set of paths,
    /// mark the modules of each path as stale and append them into `entry_points`.
    pub(crate) fn invalidate(&mut self, paths: &[Box<[u8]>], entry_points: &mut EntryPointList) {
        for path in paths {
            for index in self.bundled_files.modules_of_path(path) {
                self.mark_stale(index);
                match SIDE {
                    Side::Client => match &self.bundled_files.values()[index].content {
                        Content::CssRoot(_) | Content::CssChild => {
                            if matches!(
                                self.bundled_files.values()[index].content,
                                Content::CssRoot(_),
                            ) {
                                self.append_css_entry_point(entry_points, index);
                            }
                            let mut it = self.edge_lists[index].first_dep;
                            while let Some(edge_index) = it {
                                let entry = self.edges[edge_index.get() as usize];
                                let dep = entry.dependency.get() as usize;
                                // The code of a script or page doesn't depend on what its stylesheet contains.
                                if matches!(
                                    self.bundled_files.values()[dep].content,
                                    Content::CssRoot(_),
                                ) {
                                    self.mark_stale(dep);
                                    self.append_css_entry_point(entry_points, dep);
                                }
                                it = entry.next_dependency;
                            }
                        }
                        Content::Asset(_) => {
                            let mut it = self.edge_lists[index].first_dep;
                            while let Some(edge_index) = it {
                                let entry = self.edges[edge_index.get() as usize];
                                it = entry.next_dependency;
                                if entry.is_accepted {
                                    continue;
                                }
                                let dep = entry.dependency.get() as usize;
                                self.mark_stale(dep);
                                if matches!(
                                    self.bundled_files.values()[dep].content,
                                    Content::CssRoot(_),
                                ) {
                                    self.append_css_entry_point(entry_points, dep);
                                } else {
                                    self.append_client_entry_point(entry_points, dep);
                                }
                            }
                            self.append_client_entry_point(entry_points, index);
                        }
                        // When re-bundling SCBs, only bundle the server.
                        Content::Js(_) | Content::Unknown => {
                            if !self.bundled_files.values()[index].is_hmr_root {
                                self.append_client_entry_point(entry_points, index);
                            }
                        }
                    },
                    Side::Server => {
                        let f = &self.bundled_files.values()[index];
                        if f.is_rsc {
                            self.append_server_entry_point(
                                entry_points,
                                index,
                                bake::Graph::Server,
                            );
                        }
                        if f.rebundles_for_ssr_graph() {
                            self.append_server_entry_point(entry_points, index, bake::Graph::Ssr);
                        }
                    }
                }
            }
        }
    }

    // ────────────────────────────────────────────────────────────────────────
    // takeJSBundle / takeSourceMap
    // ────────────────────────────────────────────────────────────────────────

    /// `IncrementalGraph(.server).takeJSBundle` — server-side overload.
    pub(crate) fn take_js_bundle_server(&mut self, opts: &TakeJSBundleOptionsServer) -> Vec<u8> {
        let mut chunk = Vec::new();
        self.take_js_bundle_to_list_server(&mut chunk, opts);
        chunk
    }

    /// `IncrementalGraph(.client).takeJSBundle` — client-side overload (kept
    /// under the side-agnostic name for existing call sites).
    pub(crate) fn take_js_bundle(
        &self,
        opts: &TakeJSBundleOptionsClient,
    ) -> Result<Vec<u8>, crate::Error> {
        let mut chunk = Vec::new();
        self.take_js_bundle_to_list(&mut chunk, opts)?;
        Ok(chunk)
    }

    /// `IncrementalGraph(.client).takeJSBundleToList` (spec :1713).
    pub(crate) fn take_js_bundle_to_list(
        &self,
        list: &mut Vec<u8>,
        options: &TakeJSBundleOptionsClient,
    ) -> Result<(), crate::Error> {
        debug_assert!(matches!(SIDE, Side::Client));
        debug_assert!(self.current_chunk_len > 0);

        let runtime: bake::HmrRuntime = match options.chunk {
            ClientChunk::InitialResponse(_) => bake::get_hmr_runtime(Side::Client),
            ClientChunk::HmrChunk => bake::HmrRuntime {
                code: bun_core::zstr!("self[Symbol.for(\"bun:hmr\")]({\n"),
                line_count: 1,
            },
        };

        let mut end_list: Vec<u8> = Vec::with_capacity(256);
        match &options.chunk {
            ClientChunk::InitialResponse(initial) => {
                end_list.extend_from_slice(b"}, {\n  main: ");
                if !initial.entry_point.is_empty() {
                    let mut buf = bun_paths::Path::new();
                    let rel = relative_path(initial.root, &mut buf, initial.entry_point);
                    bun_js_printer::write_json_string::<_, { bun_js_printer::Encoding::Utf8 }>(
                        rel,
                        &mut end_list,
                    )?;
                } else {
                    end_list.extend_from_slice(b"null");
                }
                end_list.extend_from_slice(b",\n  bun: \"");
                end_list.extend_from_slice(
                    bun_core::Global::package_json_version_with_canary.as_bytes(),
                );
                end_list.extend_from_slice(b"\"");
                end_list.extend_from_slice(b",\n  generation: \"");
                let generation: u32 = (options.script_id.get() >> 32) as u32;
                let _ = write!(
                    end_list,
                    "{}",
                    bun_core::fmt::hex_lower(&generation.to_ne_bytes())
                );
                end_list.extend_from_slice(b"\",\n  version: \"");
                end_list.extend_from_slice(initial.configuration_hash_key);
                if initial.console_log {
                    end_list.extend_from_slice(b"\",\n  console: true");
                } else {
                    end_list.extend_from_slice(b"\",\n  console: false");
                }
                if !initial.react_refresh_entry_point.is_empty() {
                    end_list.extend_from_slice(b",\n  refresh: ");
                    let mut buf = bun_paths::Path::new();
                    let rel =
                        relative_path(initial.root, &mut buf, initial.react_refresh_entry_point);
                    bun_js_printer::write_json_string::<_, { bun_js_printer::Encoding::Utf8 }>(
                        rel,
                        &mut end_list,
                    )?;
                }
                if let Some(files) = initial.route_page_files {
                    let write_id = |end_list: &mut Vec<u8>, abs: &[u8]| -> crate::Result<()> {
                        let mut buf = bun_paths::Path::new();
                        let rel = relative_path(initial.root, &mut buf, abs);
                        bun_js_printer::write_json_string::<_, { bun_js_printer::Encoding::Utf8 }>(
                            rel, end_list,
                        )?;
                        Ok(())
                    };
                    end_list.extend_from_slice(b",\n  route: { page: ");
                    match &files.page {
                        Some(page) => write_id(&mut end_list, page)?,
                        None => end_list.extend_from_slice(b"null"),
                    }
                    end_list.extend_from_slice(b", layouts: [");
                    for (i, layout) in files.layouts.iter().enumerate() {
                        if i > 0 {
                            end_list.extend_from_slice(b", ");
                        }
                        write_id(&mut end_list, layout)?;
                    }
                    end_list.extend_from_slice(b"] }");
                }
                end_list.extend_from_slice(b"\n})");
            }
            ClientChunk::HmrChunk => {
                end_list.extend_from_slice(b"}, \"");
                let _ = write!(
                    end_list,
                    "{}",
                    bun_core::fmt::hex_lower(&options.script_id.get().to_ne_bytes())
                );
                end_list.push(b'"');
                // The modules that the browser must drop. Not written by an update that retires no module.
                for (i, id) in self.retired_module_ids.iter().enumerate() {
                    let separator: &[u8] = if i == 0 { b", [" } else { b", " };
                    end_list.extend_from_slice(separator);
                    bun_js_printer::write_json_string::<_, { bun_js_printer::Encoding::Utf8 }>(
                        id,
                        &mut end_list,
                    )?;
                }
                if !self.retired_module_ids.is_empty() {
                    end_list.push(b']');
                }
                end_list.push(b')');
            }
        }
        // sourceMappingURL footer (client only).
        end_list.extend_from_slice(b"\n//# sourceMappingURL=");
        end_list.extend_from_slice(CLIENT_PREFIX.as_bytes());
        end_list.push(b'/');
        let _ = write!(
            end_list,
            "{}",
            bun_core::fmt::hex_lower(&options.script_id.get().to_ne_bytes())
        );
        end_list.extend_from_slice(b".js.map\n");

        let runtime_code = runtime.code.as_bytes();
        let start = list.len();
        // No line break: the source map counts the lines of the parts.
        let separator: &[u8] = match options.chunk {
            ClientChunk::InitialResponse(_) => b"",
            ClientChunk::HmrChunk => b"}, {",
        };
        let need = self.current_chunk_len + runtime_code.len() + separator.len() + end_list.len();
        if start == 0 {
            list.reserve_exact(need);
        } else {
            list.reserve(need);
        }
        list.extend_from_slice(runtime_code);
        let write_parts = |list: &mut Vec<u8>, parts: &[FileIndex<SIDE>]| {
            for entry in parts {
                let file = &self.bundled_files.values()[entry.get() as usize];
                list.extend_from_slice(file.content.js_code().unwrap_or_default());
            }
        };
        let parts = &self.current_chunk_parts;
        let (changed, unchanged) = parts.split_at(parts.len() - self.unchanged_files.len());
        write_parts(list, changed);
        list.extend_from_slice(separator);
        write_parts(list, unchanged);
        list.extend_from_slice(&end_list);

        let _ = start;
        Ok(())
    }

    /// `IncrementalGraph(.server).takeJSBundleToList` (spec :1713).
    fn take_js_bundle_to_list_server(
        &mut self,
        list: &mut Vec<u8>,
        options: &TakeJSBundleOptionsServer,
    ) {
        debug_assert!(matches!(SIDE, Side::Server));
        debug_assert!(self.current_chunk_len > 0);

        let runtime: bake::HmrRuntime = match options.kind {
            ChunkKind::InitialResponse => bake::get_hmr_runtime(Side::Server),
            ChunkKind::HmrChunk => bake::HmrRuntime {
                code: bun_core::zstr!("({"),
                line_count: 0,
            },
        };
        // Server `.InitialResponse` is unreachable per spec; only HmrChunk hits
        // the end-builder.
        let end: &[u8] = b"})";

        let runtime_code = runtime.code.as_bytes();
        let start = list.len();
        list.reserve_exact(self.current_chunk_len + runtime_code.len() + end.len());
        list.extend_from_slice(runtime_code);
        for code in &self.current_chunk_code {
            list.extend_from_slice(code);
        }
        list.extend_from_slice(end);

        let _ = start;
    }

    /// `IncrementalGraph(side).takeSourceMap` (spec :1843).
    /// Fills in all fields of `out` except `ref_count`.
    pub(crate) fn take_source_map(&mut self, out: &mut source_map_store::Entry) {
        let paths = self.bundled_files.keys();
        match SIDE {
            Side::Client => {
                let mut file_paths: Vec<Box<[u8]>> =
                    Vec::with_capacity(self.current_chunk_parts.len());
                let mut contained_maps: Vec<packed_map::Shared> =
                    Vec::with_capacity(self.current_chunk_parts.len());
                let mut overlapping_memory_cost: usize = 0;

                for file_index in &self.current_chunk_parts {
                    // Borrowing slice headers from `bundled_files.keys()`
                    // would be self-referential w.r.t. `DevServer`, so own a
                    // copy. Paths are short and source-map entries are
                    // infrequent — profile if hot.
                    file_paths.push(Box::<[u8]>::from(&*paths[file_index.get() as usize]));
                    let sm = self.bundled_files.values()[file_index.get() as usize]
                        .source_map
                        .clone();
                    if let Some(map) = sm.get() {
                        overlapping_memory_cost += map.memory_cost();
                    }
                    contained_maps.push(sm);
                }
                overlapping_memory_cost += contained_maps.capacity()
                    * core::mem::size_of::<packed_map::Shared>()
                    + file_paths.len() * core::mem::size_of::<Box<[u8]>>();

                let ref_count = out.ref_count;
                *out = source_map_store::Entry {
                    ref_count,
                    paths: file_paths.into_boxed_slice(),
                    files: contained_maps,
                    overlapping_memory_cost: overlapping_memory_cost as u32,
                };
            }
            Side::Server => {
                let mut file_paths: Vec<Box<[u8]>> =
                    Vec::with_capacity(self.current_chunk_source_maps.len());
                let mut contained_maps: Vec<packed_map::Shared> =
                    Vec::with_capacity(self.current_chunk_source_maps.len());
                let mut overlapping_memory_cost: u32 = 0;

                for item in &self.current_chunk_source_maps {
                    file_paths.push(Box::<[u8]>::from(&*paths[item.file_index.get() as usize]));
                    contained_maps.push(item.source_map.clone());
                    overlapping_memory_cost += item.source_map.memory_cost() as u32;
                }
                overlapping_memory_cost += (contained_maps.capacity()
                    * core::mem::size_of::<packed_map::Shared>()
                    + file_paths.len() * core::mem::size_of::<Box<[u8]>>())
                    as u32;

                *out = source_map_store::Entry {
                    ref_count: out.ref_count,
                    paths: file_paths.into_boxed_slice(),
                    files: contained_maps,
                    overlapping_memory_cost,
                };
            }
        }
    }
}

// A module's key loader is a column of `ModuleTable`, so that these do not grow.
const _: () = assert!(core::mem::size_of::<File>() == 72);
const _: () = assert!(core::mem::size_of::<Edge<{ Side::Client }>>() == 36);
const _: () = assert!(core::mem::size_of::<Edge<{ Side::Server }>>() == 36);
const _: () = assert!(core::mem::size_of::<Option<bun_bundler::bake_types::CacheEntry>>() == 1);
