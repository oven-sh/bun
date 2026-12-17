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
use bun_bundler::bake_types::SSR_PREFIX;
use bun_bundler::bundle_v2::CssExports;
use bun_bundler::options_impl::TargetExt as _;
use bun_collections::{ArrayHashMap, DynamicBitSet, MapEntry, StringArrayHashMap};
use bun_core::strings;

use super::{
    Assets, CLIENT_PREFIX, ChunkKind, DevServer, EntryPointList, FileKind, GraphTraceState,
    IncrementalResult, RouteIndexAndRecurseFlag, SerializedFailure, TraceImportGoal, packed_map,
    relative_path, route_bundle, serialized_failure, source_map_store,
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
    /// False if only the styles of a stylesheet are needed.
    loads_module: bool,
    /// An import attribute can pick it, and a file that changed is bundled without its importers.
    loader: Option<Loader>,
    /// A file that failed does not tell.
    imports_stylesheet: bool,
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
    CssRoot {
        asset_id: u64,
        /// The module that JavaScript imports. Empty until a build succeeds.
        code: Box<[u8]>,
    },
    CssChild,
}

impl Content {
    pub(crate) fn is_css_root(&self) -> bool {
        matches!(self, Content::CssRoot { .. })
    }
    #[inline]
    fn js_code(&self) -> Option<&[u8]> {
        match self {
            Content::Js(c) | Content::Asset(c) | Content::CssRoot { code: c, .. } => Some(c),
            Content::Unknown | Content::CssChild => None,
        }
    }
    #[inline]
    fn kind(&self) -> FileKind {
        match self {
            Content::Unknown => FileKind::Unknown,
            Content::Js(_) => FileKind::Js,
            Content::Asset(_) => FileKind::Asset,
            Content::CssRoot { .. } | Content::CssChild => FileKind::Css,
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

    fn take_css_root_code(&mut self) -> Box<[u8]> {
        match &mut self.content {
            Content::CssRoot { code, .. } => core::mem::take(code),
            _ => Box::default(),
        }
    }

    /// Frees what a client file holds; a css root stays one. Returns whether it was a css child.
    fn free_content(&mut self) -> bool {
        let _ = self.source_map.take();
        if let Content::CssRoot { .. } = self.content {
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
    Js,
    Html,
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
    /// A file that may not be in the graph yet, plus the graph the failed task was queued for.
    AbsPath(&'a [u8], bake::Graph),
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
    Css {
        asset_id: u64,
        module: CssModule,
    },
}

/// What JavaScript imports from a stylesheet.
pub(crate) struct CssModule {
    pub(crate) code: Box<[u8]>,
    /// See `CssExports`. It does not replace the module of an earlier build.
    pub(crate) is_partial: bool,
}

/// The HMR runtime compares `cssNames` to tell if the importers have to run again.
pub(crate) fn write_css_module(
    w: &mut Vec<u8>,
    id: &[u8],
    exports: &CssExports,
) -> crate::Result<()> {
    w.extend_from_slice(b"  ");
    bun_js_printer::write_json_string::<_, { bun_js_printer::Encoding::Utf8 }>(id, w)?;
    w.extend_from_slice(b": Object.assign(function(hmr) {\n    hmr.cjs.exports = ");
    w.extend_from_slice(&exports.object_literal);
    let names = bun_wyhash::hash(&exports.object_literal);
    let _ = write!(w, ";\n  }}, {{ cssNames: \"{names:x}\" }}),\n");
    Ok(())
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

/// Parameterized via `adt_const_params` on `bake::Side`; `File` itself is
/// still the folded union (see TODO above) until a trait dispatch picks the
/// per-side layout.
#[derive(Default)]
pub(crate) struct IncrementalGraph<const SIDE: bake::Side> {
    /// Keys are absolute paths for the "file" namespace (owned). Index = `FileIndex`.
    pub(crate) bundled_files: StringArrayHashMap<File>,
    /// Parallel to `bundled_files`; the heads of each file's lists in `edges`.
    pub(crate) edge_lists: Vec<EdgeLists>,
    /// Edge storage; indices into this are `EdgeIndex`.
    pub(crate) edges: Vec<Edge<SIDE>>,
    /// Freed edge slots for reuse by `new_edge`.
    pub(crate) edges_free_list: Vec<EdgeIndex>,
    /// For `release_unused_stylesheets`.
    removed_edges: Vec<Edge<SIDE>>,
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

impl AsRef<IncrementalGraph<{ Side::Client }>> for Graphs {
    fn as_ref(&self) -> &IncrementalGraph<{ Side::Client }> {
        &self.client
    }
}

impl AsRef<IncrementalGraph<{ Side::Server }>> for Graphs {
    fn as_ref(&self) -> &IncrementalGraph<{ Side::Server }> {
        &self.server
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

    /// `IncrementalGraph(side).getFileIndex(abs_path)` — path → `FileIndex` lookup.
    #[inline]
    pub(crate) fn get_file_index(&self, abs_path: &[u8]) -> Option<FileIndex<SIDE>> {
        self.bundled_files
            .get_index(abs_path)
            .map(|i| FileIndex::init(i as u32))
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
        graph += self.bundled_files.count() * (size_of::<Box<[u8]>>() + size_of::<File>());
        graph += self.edge_lists.capacity() * size_of::<EdgeLists>();
        graph += self.edges.capacity() * size_of::<Edge<SIDE>>();
        graph += self.edges_free_list.capacity() * size_of::<EdgeIndex>();
        match SIDE {
            Side::Client => {
                graph += self.current_chunk_parts.capacity() * size_of::<FileIndex<SIDE>>();
                graph += self.current_css_files.capacity() * size_of::<u64>();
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
        self.removed_edges.push(edge);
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

    /// The edges from the files that import `file_index`.
    fn importers(&self, file_index: usize) -> impl Iterator<Item = &Edge<SIDE>> + Clone {
        let edge = |index: Option<EdgeIndex>| Some(&self.edges[index?.get() as usize]);
        core::iter::successors(edge(self.edge_lists[file_index].first_dep), move |it| {
            edge(it.next_dependency)
        })
    }

    /// `None` if there are none, or they disagree.
    fn loader_of_importers(&self, file_index: usize, path_loader: Loader) -> Option<Loader> {
        let mut loaders =
            (self.importers(file_index)).map(|edge| path_loader.overridden_by(edge.loader));
        let first = loaders.next()?;
        loaders.all(|loader| loader == first).then_some(first)
    }

    fn can_change_loader(&self, file_index: usize, path_loader: Loader, to: Loader) -> bool {
        self.importers(file_index).all(|edge| {
            path_loader.overridden_by(edge.loader) != to
                && self.get_file_by_index(edge.dependency).is_stale()
        })
    }
}

impl DevServer {
    fn disconnect_and_delete_client_file(&mut self, file_index: ClientFileIndex) {
        self.graphs.client.disconnect_imports(file_index);

        self.remove_dependencies_for_file(file_index);

        // Free the key string and tombstone the slot. Cannot swap-remove since
        // FrameworkRouter / SerializedFailure / DirectoryWatchStore hold FileIndices into this graph.
        // Tombstoned slots are not reused; a free-list is a pending idea.
        let graph = &mut self.graphs.client;
        graph.bundled_files.keys_mut()[file_index.get() as usize] = Box::default();
        let lists = &graph.edge_lists[file_index.get() as usize];
        debug_assert!(lists.first_dep.is_none());
        debug_assert!(lists.first_import.is_none());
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
        content: Option<&ReceiveChunkContent>,
    ) -> (FileIndex<SIDE>, bool) {
        let path = &ctx.sources[index.get() as usize].path;
        let key = path.key_for_incremental_graph();

        if cfg!(debug_assertions) {
            if let Some(ReceiveChunkContent::Js { code, .. }) = content {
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

        let entry = self.bundled_files.entry_ref(key);
        let file_index = FileIndex::<SIDE>::init(entry.index() as u32);
        let found_existing = matches!(entry, MapEntry::Occupied(_));
        if let MapEntry::Vacant(entry) = entry {
            entry.insert(File::default());
            self.edge_lists.push(EdgeLists::default());
        }

        *ctx.get_cached_index(SIDE, index) =
            CachedFileIndex::from(Some::<FileIndex<SIDE>>(file_index));

        (file_index, found_existing)
    }
}

impl IncrementalGraph<{ Side::Server }> {
    fn push_to_current_chunk(
        &mut self,
        file_index: ServerFileIndex,
        code: Box<[u8]>,
        source_map: packed_map::Shared,
    ) {
        self.current_chunk_len += code.len();
        self.current_chunk_code.push(code);
        self.current_chunk_source_maps
            .push(CurrentChunkSourceMapData {
                file_index,
                source_map,
            });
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
        let (file_index, found_existing) = graph.get_or_put_chunk_file(ctx, index, Some(&content));

        let new_kind = match &content {
            ReceiveChunkContent::Js { .. } => FileKind::Js,
            ReceiveChunkContent::Css { .. } => FileKind::Css,
        };
        let scb = ctx.server_to_client_bitset.is_set(index.get() as usize);
        let f = &mut graph.bundled_files.values_mut()[file_index.get() as usize];
        let result = &mut self.graphs.incremental_result;
        let mut failed = false;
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

            failed = core::mem::replace(&mut f.state, BuildState::Built) == BuildState::Failed;

            if scb {
                f.is_client_component_boundary = true;
                result.client_components_added.push(file_index);
            } else if server_graph == ServerGraph::Rsc
                && core::mem::take(&mut f.is_client_component_boundary)
            {
                result.client_components_removed.push(file_index);
                let key = &graph.bundled_files.keys()[file_index.get() as usize];
                let client = &mut self.graphs.client;
                if let Some(client_index) = client.get_file_index(key) {
                    let i = client_index.get() as usize;
                    if client.edge_lists[i].first_dep.is_some() {
                        // Another client component imports it.
                        client.bundled_files.values_mut()[i].is_hmr_root = false;
                    } else {
                        self.disconnect_and_delete_client_file(client_index);
                    }
                }
            }
        }

        if failed {
            self.graphs.remove_failure(Side::Server, file_index.get());
        }

        let graph = &mut self.graphs.server;
        if let ReceiveChunkContent::Js { code, source_map } = content {
            graph.bundled_files.values_mut()[file_index.get() as usize].set_code(&code);
            let packed = match source_map {
                Some(ReceiveChunkSourceMap {
                    mut chunk,
                    escaped_source: Some(escaped_source),
                }) if chunk.buffer.len() > 0 => packed_map::Shared::Some(
                    packed_map::PackedMap::new_non_empty(&mut chunk, escaped_source),
                ),
                _ => packed_map::Shared::of_generated_code(&code),
            };
            graph.push_to_current_chunk(file_index, code, packed);
        }
    }

    /// The graph takes ownership of the code.
    pub(crate) fn receive_client_chunk(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        index: bun_ast::Index,
        mut content: ReceiveChunkContent,
    ) {
        self.graph_safety_lock.assert_locked();
        let graph = &mut self.graphs.client;
        let (file_index, _) = graph.get_or_put_chunk_file(ctx, index, Some(&content));

        let file = &mut graph.bundled_files.values_mut()[file_index.get() as usize];
        match &mut content {
            ReceiveChunkContent::Js { code, .. } => file.set_code(code),
            ReceiveChunkContent::Css { module, .. } => {
                let earlier_code = file.take_css_root_code();
                if module.is_partial && !earlier_code.is_empty() {
                    module.code = earlier_code;
                }
                file.set_code(&module.code);
            }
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

        let (new_content, new_source_map, is_js) = match content {
            ReceiveChunkContent::Css {
                asset_id,
                module: CssModule { code, .. },
            } => {
                if code_changed {
                    ctx.css_modules_to_send.put(file_index, ());
                }
                let source_map = packed_map::Shared::of_generated_code(&code);
                (Content::CssRoot { asset_id, code }, source_map, false)
            }
            ReceiveChunkContent::Js { code, source_map } => {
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
                    _ => packed_map::Shared::of_generated_code(&code),
                };
                let kind = if ctx.loaders[index.get() as usize].is_javascript_like() {
                    Content::Js(code)
                } else {
                    Content::Asset(code)
                };
                (kind, sm, true)
            }
        };

        let file = &mut graph.bundled_files.values_mut()[file_index.get() as usize];
        // The pages that import it link one stylesheet more or less.
        self.graphs.incremental_result.had_adjusted_edges |=
            file.content.is_css_root() != new_content.is_css_root();
        *file = File {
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

        if state == BuildState::Failed {
            self.graphs.remove_failure(Side::Client, file_index.get());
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
        for i in 0..client.unchanged_files.len() {
            let mut it = client.edge_lists[client.unchanged_files[i].get() as usize].first_import;
            while let Some(edge_index) = it {
                let edge = client.edges[edge_index.get() as usize];
                it = edge.next_import;
                let imported = client.get_file_by_index(edge.imported);
                if edge.loads_module
                    && imported.content.is_css_root()
                    && !client.current_chunk_parts.contains(&edge.imported)
                    && !client.unchanged_files.contains(&edge.imported)
                {
                    client.unchanged_files.push(edge.imported);
                }
            }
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
        let (keys, files) = (client.bundled_files.keys(), client.bundled_files.values());
        let mut chunk_len = client.current_chunk_len;
        client.current_chunk_parts.retain(|index| {
            let (key, file) = (&keys[index.get() as usize], &files[index.get() as usize]);
            let changed_on_server_only = !file.code_changed
                && framework.client_page_server_exports(key).is_some()
                && (server.bundled_files.get(key)).is_some_and(|file| file.code_changed);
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

        if mode == ProcessMode::Normal && matches!(SIDE, Side::Server) {
            if ctx.server_seen_bit_set.is_set(file_index.get() as usize) {
                graph.edge_lists[file_index.get() as usize].first_import = new_imports;
                return Ok(());
            }
            // RSC+SSR dual-index dispatch (`ctx.scbs.getSSRIndex`) is
            // intentionally not implemented.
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
            if !val.seen {
                imports_changed = true;
                self.incremental_result.had_adjusted_edges = true;
                let graph = self.as_mut();
                graph.disconnect_edge_from_dependency_list(val.edge_index);
                graph.free_edge(val.edge_index);
            }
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

        let mode = match ctx.loaders[index.get() as usize] {
            Loader::Html => EdgeAttachmentMode::Html,
            _ => EdgeAttachmentMode::Js,
        };
        let import_records = ctx.import_records;
        for record in &import_records[index.get() as usize] {
            let _ = self.process_edge_attachment(
                ctx,
                quick_lookup,
                new_imports,
                file_index,
                record,
                mode,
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

        let import_records = ctx.import_records;
        while let Some(idx) = queue.pop() {
            for record in &import_records[idx.get() as usize] {
                let result = self.process_edge_attachment(
                    ctx,
                    quick_lookup,
                    new_imports,
                    file_index,
                    record,
                    EdgeAttachmentMode::Css,
                )?;
                if result == EdgeAttachmentResult::Continue && record.source_index.is_valid() {
                    queue.push(record.source_index);
                }
            }
        }
        Ok(())
    }

    fn process_edge_attachment<const SIDE: Side>(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        quick_lookup: &mut ArrayHashMap<FileIndex<SIDE>, TempLookup>,
        new_imports: &mut Option<EdgeIndex>,
        file_index: FileIndex<SIDE>,
        record: &bun_ast::ImportRecord<'_>,
        mode: EdgeAttachmentMode,
    ) -> Result<EdgeAttachmentResult, crate::Error>
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        let (ir_flags, ir_source_index) = (record.flags, record.source_index);
        // Duplicated import records are marked unused by `ConvertESMExportsForHmr`.
        if ir_flags.contains(bun_ast::ImportRecordFlags::IS_UNUSED) {
            return Ok(EdgeAttachmentResult::Stop);
        }
        if ir_source_index.is_runtime() {
            return Ok(EdgeAttachmentResult::Stop);
        }

        // If an `onResolve` plugin resolved the import, `record.path` is still the specifier.
        let key = match ir_source_index.is_valid() {
            true => &ctx.sources[ir_source_index.get() as usize].path,
            false => &record.path,
        }
        .key_for_incremental_graph();

        // Locate the FileIndex from bundle_v2's Source.Index.
        let imported_file_index: FileIndex<SIDE> = 'brk: {
            if ir_source_index.is_valid() {
                if let Some(i) = ctx.get_cached_index(SIDE, ir_source_index).unwrap::<SIDE>() {
                    break 'brk i;
                } else if mode == EdgeAttachmentMode::Css {
                    let loader = ctx.loaders[ir_source_index.get() as usize];
                    // A script is an error. An asset is bundled on its own, which may only work on the server.
                    let kind = match loader.is_css() || loader.is_javascript_like() {
                        true => FileKind::Css,
                        false => FileKind::Asset,
                    };
                    let index = self.as_mut().insert_empty(key, kind);
                    ctx.gts.resize(SIDE, index.get() as usize + 1)?;
                    if loader.is_css() {
                        self.receive_css_child(index);
                        if self.child_recovered_on_server(ctx, ir_source_index, key) {
                            self.receive_css_file_on_server(ctx, ir_source_index);
                        }
                    }
                    break 'brk index;
                }
            }
            match mode {
                // Invalid source indices in CSS are external URLs.
                EdgeAttachmentMode::Css => return Ok(EdgeAttachmentResult::Stop),
                // Check IncrementalGraph for a file from a prior build.
                EdgeAttachmentMode::Js | EdgeAttachmentMode::Html => {
                    match self.as_mut().get_file_index(key) {
                        Some(i) => i,
                        None => return Ok(EdgeAttachmentResult::Continue),
                    }
                }
            }
        };

        let graph = self.as_mut();
        debug_assert!((imported_file_index.get() as usize) < graph.bundled_files.count());

        let is_accepted = ir_flags.contains(bun_ast::ImportRecordFlags::IS_HOT_ACCEPTED);
        let loads_module = mode == EdgeAttachmentMode::Js && !record.only_links_stylesheet();
        let imports_stylesheet = match mode {
            // The loader is not a css one yet if an `onLoad` plugin threw.
            EdgeAttachmentMode::Css => {
                let loader = ctx.loaders[ir_source_index.get() as usize];
                record.kind != bun_ast::ImportKind::Url
                    && !loader.is_javascript_like()
                    && loader != Loader::Html
            }
            _ => ir_flags.contains(bun_ast::ImportRecordFlags::IMPORTS_STYLESHEET),
        };
        let loader = (record.loader).filter(|it| it.is_css() || !imports_stylesheet);
        let mut loaded_module_before = false;
        let mut result = EdgeAttachmentResult::Continue;
        let gop = quick_lookup.get_or_put(imported_file_index);
        if gop.found_existing {
            let ei = gop.value_ptr.edge_index;
            let edge = &mut graph.edges[ei.get() as usize];
            loaded_module_before = edge.loads_module;
            // Ends the walk of circular `@import`s. Each css root walks on its own, because two roots
            // of one bundle can import the same file and both need the edge.
            if gop.value_ptr.seen {
                edge.is_accepted |= is_accepted;
                edge.loads_module |= loads_module;
                edge.loader = edge.loader.filter(|_| edge.loader == loader);
                result = EdgeAttachmentResult::Stop;
            } else {
                gop.value_ptr.seen = true;
                edge.is_accepted = is_accepted;
                edge.loads_module = loads_module;
                edge.loader = loader;
                edge.imports_stylesheet = imports_stylesheet;
                edge.next_import = *new_imports;
                *new_imports = Some(ei);
            }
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
                loads_module,
                loader,
                imports_stylesheet,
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
        let imported = self.as_mut().get_file_by_index(imported_file_index);
        // The page may not have the module.
        if imported.content.is_css_root() && loads_module && !loaded_module_before {
            (ctx.css_modules_to_send).put(ClientFileIndex::init(imported_file_index.get()), ());
        }
        Ok(result)
    }

    /// An edit that keeps the names swaps the styles, and sends no JavaScript.
    pub(crate) fn add_css_modules_to_client_chunk(&mut self, ctx: &HotUpdateContext<'_>) {
        let graph = &mut self.client;
        for &module in ctx.css_modules_to_send.keys() {
            let code = graph.get_file_by_index(module).content.js_code();
            let len = code.map_or(0, <[u8]>::len);
            if len > 0 && (graph.importers(module.get() as usize)).any(|it| it.loads_module) {
                graph.current_chunk_parts.push(module);
                graph.current_chunk_len += len;
            }
        }
    }

    /// One build serves both server graphs.
    pub(crate) fn add_css_module_to_server_chunk(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        index: bun_ast::Index,
        path_loader: Loader,
        has_ssr_graph: bool,
        exports: &CssExports,
    ) -> crate::Result<()> {
        let file_index = (ctx.get_cached_index(Side::Server, index))
            .unwrap::<{ Side::Server }>()
            .expect("unresolved index");
        let graph = &mut self.server;
        let file = graph.get_file_by_index(file_index);
        if file.failed() || (exports.is_partial && file.code_hash != 0) {
            return Ok(());
        }

        // What `with { type: "text" }` gives has the same id.
        let (mut for_rsc, mut for_ssr) = (true, has_ssr_graph);
        for edge in graph.importers(file_index.get() as usize) {
            let loader = path_loader.overridden_by(edge.loader);
            if loader != path_loader && !loader.is_css() {
                let importer = graph.get_file_by_index(edge.dependency);
                let is_only_ssr = has_ssr_graph && importer.is_client_component_boundary;
                for_rsc &= !importer.is_rsc || is_only_ssr;
                for_ssr &= !importer.is_ssr;
            }
        }
        let id = ctx.module_id_without_ssr_prefix(index);
        let mut code = Vec::new();
        if for_rsc {
            write_css_module(&mut code, id, exports)?;
        }
        if for_ssr {
            write_css_module(&mut code, &[SSR_PREFIX, id].concat(), exports)?;
        }

        let file = &mut graph.bundled_files.values_mut()[file_index.get() as usize];
        file.set_code(&code);
        if !file.code_changed || code.is_empty() {
            return Ok(());
        }
        let source_map = packed_map::Shared::of_generated_code(&code);
        graph.push_to_current_chunk(file_index, code.into_boxed_slice(), source_map);

        // Finds the routes that render the names.
        let importers: Vec<ServerFileIndex> = (graph.importers(file_index.get() as usize))
            .filter(|it| it.loads_module)
            .map(|it| it.dependency)
            .collect();
        for importer in importers {
            let goal = TraceDependencyGoal::StopAtBoundary;
            self.trace_dependencies(importer, ctx.gts, goal, file_index);
        }
        Ok(())
    }

    fn is_imported_from_outside_css(&self, file: ClientFileIndex) -> bool {
        let (client, server, i) = (&self.client, &self.server, file.get() as usize);
        (client.importers(i))
            .any(|edge| client.get_file_by_index(edge.dependency).kind != FileKind::Css)
            || (server
                .bundled_files
                .get_index(&client.bundled_files.keys()[i]))
            .is_some_and(|it| server.importers(it).next().is_some())
    }

    /// Stops to bundle the stylesheets that nothing uses any more, and drops their failures.
    pub(crate) fn release_unused_stylesheets(&mut self) {
        for edge in core::mem::take(&mut self.server.removed_edges) {
            let i = edge.imported.get() as usize;
            let on_client = (self.client).get_file_index(&self.server.bundled_files.keys()[i]);
            match on_client {
                Some(file) => self.release_stylesheet_if_unused(file, edge.imports_stylesheet),
                None if edge.imports_stylesheet && self.server.importers(i).next().is_none() => {
                    self.release_stylesheet_on_server(i)
                }
                None => {}
            }
        }
        while let Some(edge) = self.client.removed_edges.pop() {
            self.release_stylesheet_if_unused(edge.imported, edge.imports_stylesheet);
        }
    }

    fn release_stylesheet_if_unused(&mut self, index: ClientFileIndex, was_imported_as_one: bool) {
        let i = index.get() as usize;
        let is_stylesheet = match self.client.get_file_by_index(index).kind {
            FileKind::Unknown => was_imported_as_one,
            kind => kind == FileKind::Css,
        };
        // A root has an edge to all that it imports at any depth, which can be itself.
        if !is_stylesheet
            || self.is_imported_from_outside_css(index)
            || (self.client.importers(i))
                .any(|edge| self.is_imported_from_outside_css(edge.dependency))
        {
            return;
        }
        self.client.disconnect_imports(index);
        let file = &mut self.client.bundled_files.values_mut()[i];
        file.kind = FileKind::Css;
        file.content = Content::CssChild;
        file.source_map = packed_map::Shared::None;
        if core::mem::replace(&mut file.state, BuildState::Stale) == BuildState::Failed {
            self.retract_failure(Side::Client, index.get());
        }
        let key = &self.client.bundled_files.keys()[i];
        if let Some(on_server) = self.server.bundled_files.get_index(key) {
            self.release_stylesheet_on_server(on_server);
        }
    }

    fn release_stylesheet_on_server(&mut self, i: usize) {
        let file = &mut self.server.bundled_files.values_mut()[i];
        if file.kind != FileKind::Js
            && file.route == RouteKind::NotRoute
            && core::mem::take(file).failed()
        {
            self.retract_failure(Side::Server, i as u32);
        }
    }

    /// Whether an import can have a bundled file built again with another loader, as no importer that is up to date loses by it.
    pub(crate) fn can_change_loader(
        &self,
        path: &[u8],
        graph: bake::Graph,
        path_loader: Loader,
        to: Loader,
    ) -> bool {
        let on_server = self.server.bundled_files.get_index(path);
        if graph != bake::Graph::Client {
            return on_server.is_none_or(|it| self.server.can_change_loader(it, path_loader, to));
        }
        let server_links_it = on_server.is_some_and(|it| {
            self.server.bundled_files.values()[it].kind == FileKind::Css
                && self.server.importers(it).next().is_some()
        });
        !server_links_it
            && (self.client.bundled_files.get_index(path))
                .is_none_or(|it| self.client.can_change_loader(it, path_loader, to))
    }

    /// Only for stylesheets: a route or an entry point is used in ways that no import tells.
    pub(crate) fn loader_of_importers(
        &self,
        path: &[u8],
        graph: bake::Graph,
        path_loader: Loader,
    ) -> Option<Loader> {
        let differs = |it: &Loader| *it != path_loader && (it.is_css() || path_loader.is_css());
        if graph == bake::Graph::Client {
            let index = self.client.bundled_files.get_index(path)?;
            // The client bundles the stylesheets of the server too.
            if self.client.importers(index).next().is_some() {
                return (self.client.loader_of_importers(index, path_loader)).filter(differs);
            }
        }
        let index = self.server.bundled_files.get_index(path)?;
        (self.server.loader_of_importers(index, path_loader)).filter(differs)
    }

    /// An `@import`ed stylesheet gets no `receive_client_chunk`, so the pass over its root's imports
    /// keeps it a css child and clears a failure that this bundle did not repeat.
    fn receive_css_child<const SIDE: Side>(&mut self, index: FileIndex<SIDE>)
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        let becomes_root = self.is_imported_from_outside_css(ClientFileIndex::init(index.get()));
        let graph = self.as_mut();
        let file = &mut graph.bundled_files.values_mut()[index.get() as usize];
        match file.content {
            Content::Unknown if !becomes_root => {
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
        self.remove_failure(Side::Client, index.get());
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
        let (is_hmr_root, is_css_root, html_rbi) = {
            let file = &self.client.bundled_files.values()[file_index.get() as usize];
            let is_css_root = file.content.is_css_root();
            (file.is_hmr_root, is_css_root, file.html_route_bundle_index)
        };
        // A stylesheet that fails breaks the server routes that link it too.
        if is_hmr_root || (is_css_root && goal == TraceDependencyGoal::NoStop) {
            let key = &self.client.bundled_files.keys()[file_index.get() as usize];
            if let Some(index) = self.server.get_file_index(key) {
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
            if let Some(index) = self.client.get_file_index(key) {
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

        let content = &self.client.bundled_files.values()[file_index.get() as usize].content;
        if goal == TraceImportGoal::FindClientModules {
            self.client.current_chunk_len += content.js_code().map_or(0, <[u8]>::len);
            self.client.current_chunk_parts.push(file_index);
        }

        match content {
            Content::CssChild => {
                debug_assert!(
                    goal == TraceImportGoal::FindErrors,
                    "only CSS roots should be found by tracing"
                );
            }
            Content::CssRoot { asset_id, .. } => {
                if goal == TraceImportGoal::FindCss {
                    self.client.current_css_files.push(*asset_id);
                }
                // CSS can't import JS, but an `@import` can fail to parse.
                if goal != TraceImportGoal::FindErrors {
                    return ControlFlow::Break(());
                }
            }
            _ => {}
        }
        ControlFlow::Continue(())
    }

    // ────────────────────────────────────────────────────────────────────────
    // insertStale / insertEmpty / insertFailure
    // ────────────────────────────────────────────────────────────────────────

    /// `IncrementalGraph(side).insertStale` — adds a file to the graph in the
    /// stale state without bundled content. Thin forwarder (spec :1295).
    pub(crate) fn insert_stale<const SIDE: Side>(
        &mut self,
        abs_path: &[u8],
        bake_graph: bake::Graph,
    ) -> FileIndex<SIDE>
    where
        Self: AsMut<IncrementalGraph<SIDE>>,
    {
        self.insert_stale_extra(abs_path, bake_graph, RouteKind::NotRoute)
    }

    /// `IncrementalGraph(side).insertStaleExtra` (spec :1300).
    pub(crate) fn insert_stale_extra<const SIDE: Side>(
        &mut self,
        abs_path: &[u8],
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
        let entry = graph.bundled_files.entry_ref(abs_path);
        let idx = entry.index();
        let found_existing = matches!(entry, MapEntry::Occupied(_));
        match entry {
            MapEntry::Occupied(file) => {
                if matches!(SIDE, Side::Server) && route == RouteKind::Route {
                    file.into_mut().route = RouteKind::Route;
                }
            }
            MapEntry::Vacant(file) => {
                file.insert(File::default());
                graph.edge_lists.push(EdgeLists::default());
            }
        }
        graph.mark_stale(idx);

        match SIDE {
            Side::Client => {
                // The rebuild replaces a css root's asset (`replace_asset_path`) or drops it (`insert_failure`).
                if graph.bundled_files.values_mut()[idx].free_content() {
                    self.assets.unref_by_path(abs_path);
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
    pub(crate) fn insert_empty(&mut self, abs_path: &[u8], kind: FileKind) -> FileIndex<SIDE> {
        let entry = self.bundled_files.entry_ref(abs_path);
        let idx = entry.index();
        if let MapEntry::Vacant(entry) = entry {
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

    /// Lets a trace still find the stylesheet of a chunk that failed. `asset_id` is the hash of its path.
    pub(crate) fn restore_failed_css_root(&mut self, index: FileIndex<SIDE>, asset_id: u64) {
        debug_assert!(matches!(SIDE, Side::Client));
        let f = &mut self.bundled_files.values_mut()[index.get() as usize];
        debug_assert!(f.failed());
        f.kind = FileKind::Css;
        let code = f.take_css_root_code();
        f.source_map = packed_map::Shared::of_generated_code(&code);
        f.content = Content::CssRoot { asset_id, code };
    }
}

impl Graphs {
    /// The styles live on the client. The record stays stale: it has no module for `with { type: "text" }`.
    pub(crate) fn receive_css_file_on_server(
        &mut self,
        ctx: &mut HotUpdateContext<'_>,
        index: bun_ast::Index,
    ) {
        let graph = &mut self.server;
        let (file_index, _) = graph.get_or_put_chunk_file(ctx, index, None);
        let owner = serialized_failure::Owner::Server(file_index);
        if self.incremental_result.added_failure_for(owner) {
            return;
        }
        // A plugin can have loaded it as a script before.
        graph.disconnect_imports(file_index);

        let file = &mut graph.bundled_files.values_mut()[file_index.get() as usize];
        let failed = file.failed();
        let is_css = file.kind == FileKind::Css;
        // Neither `is_rsc` nor `is_ssr`: the client's rebuild is the one for all graphs.
        *file = File {
            kind: FileKind::Css,
            code_hash: if is_css { file.code_hash } else { 0 },
            ..Default::default()
        };
        if failed {
            self.remove_failure(Side::Server, file_index.get());
        }
    }

    /// A stylesheet that a server file imports is parsed for the server graph, which then owns its failure.
    fn child_recovered_on_server(
        &self,
        ctx: &HotUpdateContext<'_>,
        index: bun_ast::Index,
        abs_path: &[u8],
    ) -> bool {
        ctx.targets[index.get() as usize].bake_graph() != bake::Graph::Client
            && (self.server.bundled_files.get_index(abs_path)).is_some_and(|it| {
                // If a script imports it too, it still needs a chunk.
                self.server.bundled_files.values()[it].failed()
                    && self.server.importers(it).next().is_none()
            })
    }

    /// For a file that was `BuildState::Failed`.
    fn remove_failure(&mut self, side: Side, file_index: u32) {
        let owner = serialized_failure::OwnerPacked::new(side, file_index);
        let (_, failure) = (self.bundling_failures.fetch_swap_remove(&owner))
            .expect("Missing SerializedFailure in IncrementalGraph");
        self.incremental_result.failures_removed.push(failure);
    }

    /// Like `remove_failure`, and the failure can be from this bundle.
    fn retract_failure(&mut self, side: Side, file_index: u32) {
        self.remove_failure(side, file_index);
        let result = &mut self.incremental_result;
        let owner = result.failures_removed.last().unwrap().get_owner().encode();
        (result.failures_added).retain(|failure| failure.get_owner().encode() != owner);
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
            InsertFailureKey::AbsPath(abs_path, bake_graph) => {
                let entry = graph.bundled_files.entry_ref(abs_path);
                let i = entry.index();
                if let MapEntry::Vacant(entry) = entry {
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
                    self.assets
                        .unref_by_path(&self.client.bundled_files.keys()[idx]);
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

impl Graphs {
    // ────────────────────────────────────────────────────────────────────────
    // onFileDeleted / invalidate
    // ────────────────────────────────────────────────────────────────────────

    /// `IncrementalGraph(side).onFileDeleted` (spec :1528).
    pub(crate) fn on_file_deleted<const SIDE: Side>(
        &mut self,
        abs_path: &[u8],
        bv2: &mut bun_bundler::BundleV2<'_>,
    ) where
        Self: AsMut<IncrementalGraph<SIDE>> + AsRef<IncrementalGraph<SIDE>>,
    {
        let Some(index) = self.as_ref().get_file_index(abs_path) else {
            return;
        };

        self.as_mut().disconnect_imports(index);

        // Rebuild all dependencies.
        let graph = self.as_ref();
        for dep in graph.importers(index.get() as usize) {
            debug_assert_eq!(dep.imported.get(), index.get());
            let key = &graph.bundled_files.keys()[dep.dependency.get() as usize];
            let file = &graph.bundled_files.values()[dep.dependency.get() as usize];
            let path_loader = bv2.requested_file_loader(&bun_paths::fs::Path::init(key), None);
            let mut enqueue = |target: bun_ast::Target| {
                let loader = match file.html_route_bundle_index {
                    Some(_) => Some(Loader::Html),
                    // It has an import, so it is not data.
                    None => (self.loader_of_importers(key, target.bake_graph(), path_loader))
                        .filter(|it| it.is_css()),
                };
                bun_core::handle_oom(
                    bv2.enqueue_file_from_dev_server_incremental_graph_invalidation(
                        key, target, loader,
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

        // Bust the resolution cache of the dir containing this file.
        let dirname = bun_paths::dirname(abs_path).unwrap_or(abs_path);
        let _ = bv2.transpiler.resolver.bust_dir_cache(dirname);

        // Clear the cached entry from the path→source-index maps.
        for map in bv2.graph.build_graphs.values_mut() {
            map.remove(abs_path);
        }
    }
}

impl<const SIDE: bake::Side> IncrementalGraph<SIDE> {
    /// See `EntryPointList::append_html`.
    fn append_client_entry_point(&self, entry_points: &mut EntryPointList, index: usize) {
        debug_assert!(matches!(SIDE, Side::Client));
        let abs_path = &self.bundled_files.keys()[index];
        if self.bundled_files.values()[index]
            .html_route_bundle_index
            .is_some()
        {
            entry_points.append_html(abs_path)
        } else {
            entry_points.append_js(abs_path, bake::Graph::Client)
        }
    }

    /// `IncrementalGraph(side).invalidate` (spec :1589). Given a set of paths,
    /// mark the relevant files as stale and append them into `entry_points`.
    pub(crate) fn invalidate(&mut self, paths: &[Box<[u8]>], entry_points: &mut EntryPointList) {
        for path in paths {
            let Some(index) = self.bundled_files.get_index(path) else {
                continue;
            };
            self.mark_stale(index);
            // Store the graph-owned key, not the incoming `path` (which may be
            // freed before `entry_points` is consumed).
            let owned_path = &self.bundled_files.keys()[index];
            match SIDE {
                Side::Client => match &self.bundled_files.values()[index].content {
                    Content::CssRoot { .. } | Content::CssChild => {
                        if self.bundled_files.values()[index].content.is_css_root() {
                            entry_points.append_js(owned_path, bake::Graph::Client);
                        }
                        let mut it = self.edge_lists[index].first_dep;
                        while let Some(edge_index) = it {
                            let entry = self.edges[edge_index.get() as usize];
                            let dep = entry.dependency;
                            // The code of a script or page doesn't depend on what its stylesheet contains.
                            if self.get_file_by_index(dep).content.is_css_root() {
                                self.mark_stale(dep.get() as usize);
                                let k = &self.bundled_files.keys()[dep.get() as usize];
                                entry_points.append_js(k, bake::Graph::Client);
                            }
                            it = entry.next_dependency;
                        }
                    }
                    Content::Asset(_) => {
                        // First, so that it runs before the importers that read it.
                        self.append_client_entry_point(entry_points, index);
                        let mut it = self.edge_lists[index].first_dep;
                        while let Some(edge_index) = it {
                            let entry = self.edges[edge_index.get() as usize];
                            it = entry.next_dependency;
                            if entry.is_accepted {
                                continue;
                            }
                            let dep = entry.dependency;
                            self.mark_stale(dep.get() as usize);
                            let k = &self.bundled_files.keys()[dep.get() as usize];
                            if self.get_file_by_index(dep).content.is_css_root() {
                                entry_points.append_js(k, bake::Graph::Client);
                            } else {
                                self.append_client_entry_point(entry_points, dep.get() as usize);
                            }
                        }
                    }
                    // When re-bundling SCBs, only bundle the server.
                    Content::Js(_) | Content::Unknown => {
                        if !self.bundled_files.values()[index].is_hmr_root {
                            self.append_client_entry_point(entry_points, index);
                        }
                        // A stylesheet that failed is `Unknown`.
                        for edge in self.importers(index) {
                            if self
                                .get_file_by_index(edge.dependency)
                                .content
                                .is_css_root()
                            {
                                let keys = self.bundled_files.keys();
                                let key = &keys[edge.dependency.get() as usize];
                                entry_points.append_js(key, bake::Graph::Client);
                            }
                        }
                    }
                },
                Side::Server => {
                    let f = &self.bundled_files.values()[index];
                    if f.is_rsc {
                        entry_points.append_js(owned_path, bake::Graph::Server);
                    }
                    if f.rebundles_for_ssr_graph() {
                        entry_points.append_js(owned_path, bake::Graph::Ssr);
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
                end_list.extend_from_slice(b"\")");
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
