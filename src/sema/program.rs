//! Every file of the program, and its symbols once the files are linked together: which file an
//! import resolves to, which declarations in different files merge into one symbol, what an alias
//! resolves to.

mod aliases_in_progress;
mod ambient_patterns;
mod code_barrels;
mod code_file;
mod code_finish;
mod code_graph;
mod code_imports;
mod code_load;
mod code_order;
#[cfg(test)]
mod code_test_host;
mod code_types;
mod code_walk;
mod earlier_outputs;
mod explain_files;
mod late_parse;
mod projects;
mod retire;
pub mod surface;
mod trim;

use self::ambient_patterns::{AmbientPattern, PatternAugmentation};
pub use self::ambient_patterns::{ImportAttribute, ImportAttributes, ModuleAttribute};
pub use self::code_file::byte_range_of_node;
pub use self::code_graph::*;
pub use self::code_imports::{
    has_unread_options, may_name_type_at_run_time, writes_out_options_without_type,
};
pub use self::code_load::CompileInputs;
use self::earlier_outputs::PassedOn;
pub use self::earlier_outputs::{BuildFiles, BuildOutput, package_around, written_by_build};
pub use self::retire::{ModuleCell, ReadingTask, ReadingWithoutKeeping};
pub(crate) use self::retire::{forget_blocks_of, free_after_tasks};
pub use self::trim::Reparser;

use self::code_load::{
    BuildFile, CodeFiles, CodeLoadContext, CompileLoad, ModuleSlots, RootTables, TypesQuestion,
};
use crate::atom::{Atom, Interner, known};
use crate::bind::{self, BindExtent, Bound, Decl, ScopeId, ScopeKind, SymFlags, Symbol, SymbolId};
use crate::check::aot::{BuiltinTypeSymbols, COMPILER_DECLARATIONS_PATH};
use crate::check::errors::{SuggestionLookup, is_close};
use crate::check::spans::{Spans, skip_trivia, skip_trivia_back};
use crate::components::Components;
use crate::content_mapper::{self, DiagnosticDirective, ExternalDiagnostic, SpanMap};
use crate::fold::slice_in;
use crate::hir::{self, *};
use crate::json::Json;
use crate::resolve::{
    CaseSensitivity, DiagAndArgs, FileStamp, Host, INFERRED_TYPES_CONTAINING_FILE, JsxEmit,
    ModuleDetection, ModuleKind, Options, PackageId, ParseOptions, ProjectResolvers,
    ResolvedModule, Resolver, ScriptKind, ScriptTarget, Tracer, ancestors, contains_path,
    displayed_path, file_extension_is_one_of, file_path, format_by_extension, get_base_file_name,
    get_declaration_emit_extension_for_path, get_lib_file_name, get_relative_path_from_directory,
    has_trailing_directory_separator, has_ts_implementation_extension, inside, is_javascript,
    is_javascript_file, is_refused_network_path, is_relative, is_same_path, join, known_extension,
    parent_directory, path_is_relative, remove_file_extension, run_with_current_helpers,
    supported_extensions, to_file_name_lower_case, to_path, to_path_in, typescript_path,
};
use crate::session::{
    Arena, ArenaBox, ArenaHashMap, ArenaHashSet, ArenaVec, Session, map_in, set_in, transfer_arena,
    vec_from_iter_in,
};
use crate::table::{Bases, ByNode, ByNodeIndirect, Frozen, RawWord};
use crate::util::SharedSort;
use crate::util::{
    AppendVec, FxBuild, FxHashMap, FxHashSet, LONG_LIST, List, OrderedSet, ShardedMap, is_listed,
    out_of_bounds,
};
use crate::verify::{ConfigLocation, Problem};
use bstr::ByteSlice;
use bun_core::file_steps::{self, FileStep};
use bun_core::strings;
use bun_paths::fs::Path;
use bun_paths::path_buffer_pool;
use bun_threading::Guarded;
use smallvec::SmallVec;
use std::borrow::Cow;
use std::cell::UnsafeCell;
use std::hint::cold_path;
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};

#[derive(Copy, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub struct FileId(pub u32);
bun_sort::id_key! { FileId, |it| it.0, |number| FileId(number); }

impl FileId {
    #[inline]
    pub fn idx(self) -> usize {
        self.0 as usize
    }
}

/// A symbol of the program.
#[derive(Copy, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub struct Sym {
    pub file: FileId,
    pub id: SymbolId,
}
bun_sort::number_key! { Sym: (FileId, SymbolId), |it| (it.file, it.id); }

/// A symbol synthesized for an alias of a file, which no file declares (`SymbolFlagsTransient`):
/// the one `cloneTypeAsModuleType` creates for `import * as ns`, or `combineValueAndTypeSymbols`
/// for a name imported from `export = value`. It is stored in `bound.symbols` of the file of the
/// alias, after the binder's symbols.
#[derive(Copy, Clone)]
struct TransientSymbol {
    /// `exportTypeLinks.originatingImport`
    alias: SymbolId,
    symbol: SymbolId,
    /// `exportTypeLinks.target`, or the type symbol.
    target: Sym,
    kind: TransientKind,
}

/// What created a transient symbol.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum TransientKind {
    /// `cloneTypeAsModuleType`
    ModuleClone,
    /// `combineValueAndTypeSymbols`
    Combined,
}

/// An alias that may need a transient symbol, found by `Files::transient_candidates_of`.
enum TransientCandidate<'s> {
    /// The alias gets this symbol, which was built without resolving any alias.
    Known(TransientSymbol, Symbol<'s>),
    /// Some alias must be resolved first to decide if this one gets a symbol, and for which target.
    Unresolved(SymbolId),
    /// `Unresolved`, for a named import, with its `export_equals_module_of_named_import`.
    NamedImport(SymbolId, Sym),
}

fn add_transient_symbols<'s>(
    trees: &mut ModuleTrees<'s>,
    created: Vec<(TransientSymbol, Symbol<'s>)>,
    arena: &'s Arena,
) {
    trees.bound.symbols.reserve_exact(created.len());
    for (mut links, symbol) in created {
        links.symbol = SymbolId(trees.bound.symbols.len() as u32);
        trees.bound.symbols.push(symbol, arena);
        trees.transient_symbols.push(links);
    }
}

fn has_conditional_or_mapped_type(hir: &hir::File) -> bool {
    hir.types.iter().any(|node| {
        matches!(
            node.kind,
            TypeNodeKind::Cond { .. } | TypeNodeKind::Mapped(_)
        )
    })
}

/// To estimate `count_identifiers` for a file that `Files::awaits_parse`.
const BYTES_PER_IDENTIFIER: u32 = 40;

/// Counts the identifier expressions in a file.
fn count_identifiers(hir: &hir::File) -> u32 {
    let tags = hir.exprs.iter().map(|it| it.kind.tag());
    tags.filter(|&tag| tag == ExprTag::Ident).count() as u32
}

/// Calls `work(index, module)` for every module, in parallel on the host's threads. `index` doesn't
/// count `None` entries.
fn each_module<'s>(
    host: &dyn Host,
    modules: &mut [Option<ArenaBox<'s, ModuleWithTrees<'s>>>],
    work: &(dyn Fn(usize, &mut ModuleWithTrees<'s>) + Sync),
) {
    let modules: Vec<Guarded<&mut ArenaBox<'s, ModuleWithTrees<'s>>>> =
        modules.iter_mut().flatten().map(Guarded::new).collect();
    host.parallel(modules.len(), &|at| work(at, &mut modules[at].lock()));
}

/// Returns what `add(item, list)` adds to `list` for each of `items`, in their order. For an `add` that takes about a
/// microsecond, so a short list isn't worth waking threads for.
fn collect_in_parallel<I: Sync, T: Send>(
    host: &dyn Host,
    items: &[I],
    add: impl Fn(&I, &mut Vec<T>) + Sync,
) -> Vec<T> {
    const ITEMS_PER_TASK: usize = 128;
    let chunks: Vec<&[I]> = items.chunks(ITEMS_PER_TASK).collect();
    let lists: Vec<Guarded<Vec<T>>> = chunks.iter().map(|_| Guarded::new(Vec::new())).collect();
    let collect = |task: usize| {
        let mut list = Vec::new();
        chunks[task].iter().for_each(|item| add(item, &mut list));
        *lists[task].lock() = list;
    };
    match chunks.len() {
        count @ ..=4 => (0..count).for_each(collect),
        count => host.parallel(count, &collect),
    }
    let mut all = Vec::with_capacity(lists.iter().map(|list| list.lock().len()).sum());
    lists.iter().for_each(|list| all.append(&mut list.lock()));
    all
}

/// Like `Host::parallel` with one task per entry of `sizes`, but starts the largest tasks first so that none of them is left for the end.
fn parallel_largest_first(host: &dyn Host, sizes: &[usize], work: &(dyn Fn(usize) + Sync)) {
    /// Up to this count `Host::parallel` hands out one index at a time.
    const MOST_SHARES: usize = 1024;
    let mut order: Vec<u32> = (0..sizes.len() as u32).collect();
    order.shared_sort_unstable_by_key(|&task| (std::cmp::Reverse(sizes[task as usize]), task));
    let shares = order.len().min(MOST_SHARES);
    host.parallel(shares, &|share| {
        for &task in order[share..].iter().step_by(shares) {
            work(task as usize);
        }
    });
}

/// Moves `list` into `arena` at its final size.
#[inline]
fn few_in<T>(list: Vec<T>, arena: &Arena) -> ArenaFew<'_, T> {
    if list.is_empty() {
        return ArenaFew::default();
    }
    ArenaFew::from_iter_in(list.into_iter(), arena)
}

/// The tasks that read a file's HIR.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum TreeReaders {
    /// Any task whose files refer to it or see its globals.
    Referrers,
    /// No file refers to it, and it adds no globally visible declarations. So only the task that
    /// checks it reads its HIR, which is freed at the end of that task (`Files::free_tree`), and
    /// nothing that mentions one of its nodes is published. Not with `Options::emits_first`.
    OwnTask,
    /// Only in a build. No file refers to it either, but lowering any file can read its declarations
    /// (`BuiltinTypeSymbols`). So it's no leaf, and its HIR is freed once every file is lowered.
    EveryTask,
}

/// The files that can refer to the declarations of a file.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Exposure {
    /// `IsSourceFileDefaultLibrary`: one of TypeScript's own `lib.*.d.ts`, or the file that
    /// `libReplacement` reads in its place.
    DefaultLibrary,
    Open,
    /// Only files that import this module can refer to its declarations. Neither the module nor any file whose
    /// declarations can refer to it, directly or through other files, is a script or declares a global, an ambient module, a
    /// module augmentation or a UMD global, or is one of `Files::checked_to_resolve_exports`. A file that only loads its code at
    /// run time does not count.
    Closed,
}

/// What any task may read of any file. It stays as it is when the `ModuleTrees` are freed.
pub struct Module<'s> {
    /// `text`: `Path()`, which identifies the file. `pretty`: `FileName()`.
    pub path: Path<'s>,
    pub facts: TreeFacts,
    exposure: Exposure,
    /// The file that each specifier in this file resolves to, for each resolution mode it is used
    /// with there (`getModeForUsageLocation`).
    pub imports: ArenaHashMap<'s, (Atom, ResolutionMode), FileId>,
    /// The unresolved `/// <reference>`s: the position of the referenced name, and the diagnostic
    /// code.
    pub missing_references: ArenaFew<'s, (u32, u32)>,
    /// Under Node-style module resolution it is an ECMAScript module.
    pub is_esm: bool,
    /// Its file name or its package declares it an ECMAScript module, regardless of the module
    /// resolution mode. In that case it is only queried for packages.
    pub specifies_esm: bool,
    /// `GetImpliedNodeFormatForEmit`: the module format it is emitted as, if its file name or its
    /// package determines that.
    pub implied_format: ResolutionMode,
    /// `getModeForUsageLocation` for a plain `import` in it: the mode it is resolved in. The syntax
    /// that is emitted for it is `Files::emit_syntax_of_import`.
    pub default_mode: ResolutionMode,
    /// The `package.json` in `PackageJsonDirectory`, if it has no `PackageJsonType`. `NONE` otherwise. Also `NONE`
    /// unless `module` is `node16` or `node18`, because nothing else reads it.
    pub package_json_without_type: Atom,
    /// `GetNearestAncestorDirectoryWithPackageJson`: the directory of the `package.json` nearest to
    /// the file. `NONE` if there isn't one.
    pub package_json_directory: Atom,
    /// The specifiers that resolve to JavaScript without type declarations, with the resolution
    /// mode in which they do.
    pub untyped_imports: ArenaFew<'s, (Atom, ResolutionMode)>,
    /// For each of `untyped_imports`: the file it resolves to, and `PackageId.Name` of the package
    /// that file is in.
    pub untyped_import_files: ArenaFew<'s, (Atom, Option<Atom>)>,
    /// For `GetPackagesMap`: `PackageId.Name` of the resolutions of the file that have one, and
    /// whether `Extension` is `.d.ts`.
    pub resolved_packages: ArenaFew<'s, (Atom, bool)>,
    /// `AlternateResult` for those of `untyped_imports` that have one: the file with the types that
    /// is found if the `exports` of the package are ignored.
    pub untyped_import_alternates: ArenaFew<'s, (Atom, ResolutionMode, Atom)>,
    /// `GetResolutionDiagnostic`, `needJsx`: the specifiers that resolve to a `.tsx` or `.jsx` file
    /// while `jsx` isn't set, with the mode they are resolved in and `ResolvedFileName`. The file
    /// isn't added to the program because of them (6142).
    pub jsx_imports: ArenaFew<'s, (Atom, ResolutionMode, Atom)>,
    /// `GetResolutionDiagnostic`, `needResolveJsonModule`: the specifiers that resolve to a JSON
    /// file without `resolveJsonModule`, with the mode they are resolved in and
    /// `ResolvedFileName`. They resolve to no file (7042).
    pub json_imports: ArenaFew<'s, (Atom, ResolutionMode, Atom)>,
    /// `ResolvedUsingTsExtension`: the specifiers that resolve through a TypeScript extension
    /// written in the specifier itself, with the mode they are resolved in.
    pub ts_extension_imports: ArenaFew<'s, (Atom, ResolutionMode)>,
    /// `ResolvedUsingExtraExtensions`: the specifiers that end with a content mapper's extension and resolve to that
    /// file, with the mode they are resolved in.
    pub extra_extension_imports: ArenaFew<'s, (Atom, ResolutionMode)>,
    /// `GetResolutionDiagnostic`: the specifiers that resolve to a `.d.css.ts` file or the like
    /// without `allowArbitraryExtensions`, with the mode they are resolved in. They resolve to no
    /// file (6263).
    pub arbitrary_extension_imports: ArenaFew<'s, (Atom, ResolutionMode)>,
    /// For each of `arbitrary_extension_imports`: `ResolvedFileName`.
    pub arbitrary_extension_files: ArenaFew<'s, Atom>,
    /// `UnclaimedContentMapperFile`: the specifiers that resolve to nothing after the search skipped a file that no
    /// content mapper reads, with the mode they are resolved in and that file (18140).
    pub unclaimed_imports: ArenaFew<'s, (Atom, ResolutionMode, Atom)>,
    /// The relative specifiers without an extension, under Node-style module resolution, which
    /// requires one for `import`; and `getSuggestedImportExtension`, if a candidate file exists.
    pub extensionless_imports: ArenaFew<'s, (Atom, Option<&'static [u8]>)>,
    /// `ResolvedFileName` for the `imports` that resolve to a different file than the one in the
    /// program: a duplicate of a package file (the program has the copy that's kept) or a source of
    /// a referenced project (the program has its declaration file).
    pub redirected_imports: ArenaFew<'s, (Atom, ResolutionMode, Atom)>,
    /// The `imports` that resolve to a referenced project's declaration file, for which the source is loaded instead.
    pub project_reference_imports: ArenaFew<'s, (Atom, ResolutionMode)>,
    /// The `imports` that resolve to one of `BuildFiles::outputs`, for which the source is loaded instead.
    build_output_imports: ArenaFew<'s, (Atom, ResolutionMode)>,
    /// The specifiers that resolve to a source of a referenced project whose declaration file
    /// isn't in the program, with `OutputDts` and `ResolvedFileName`. They resolve to no file
    /// (6305).
    pub unbuilt_imports: ArenaFew<'s, (Atom, ResolutionMode, Atom, Atom)>,
    /// `outputFileToProjectReferenceSource`: a name of the source of a referenced project whose
    /// task was redirected to it. `NONE`: the program has no task for its source.
    pub project_reference_source: Atom,
    /// `GetRedirectForResolution`: the options of the referenced project it belongs to, as a
    /// source or as the declaration file that is read in place of one.
    pub redirect_for_resolution: Option<&'s Options>,
    /// The files it refers to, in order of reference: `/// <reference>`s, then imports.
    pub edges: &'s [FileId],
    /// `IsSourceFileFromExternalLibrary`: `lowestDepth > 0`, meaning every task for it was reached
    /// through a step into a `node_modules`.
    pub is_from_external_library: bool,
    pub tree_readers: TreeReaders,
    /// It imports from a file or an ambient module with an `export .. from` whose check doesn't resolve it (2439, 2858).
    /// Which names it imports is asked when that's checked: see `Checker::modules_is_imported_by_name`.
    pub imports_from_unresolved_reexports: bool,
    /// It adds no globally visible declarations, so it `is_leaf` if no file refers to it.
    adds_no_globals: bool,
    /// True if it contains a conditional or a mapped type node.
    has_conditional_or_mapped_type: AtomicBool,
    /// Result of `count_identifiers`, copied into `Files::sizes`.
    identifiers: u32,
    /// `contentMapperInfo`: set if a content mapper produced `hir.text`.
    pub content_mapped: Option<&'s ContentMapped>,
    /// `FileRole::of_tree`. What follows is of a compile build: see `code_graph.rs`.
    pub role: FileRole,
    /// `Some`: code edges reach the file.
    pub compiled: Option<&'s CompiledModule<'s>>,
    /// The files its import sites load at run time.
    pub code_edges: &'s [FileId],
    /// False: only code edges reach it, and no import of a checked file sees it.
    pub is_in_types_program: bool,
    /// True: `CodeHost::loader_of_code_in_place_of_typed_file` answers for it, so what it declares is what is expected of another file's code.
    pub runs_other_code: bool,
    /// True: it holds code that nothing in the program asks for, and is read for its types. No object of a class that it declares is ever made.
    pub holds_code_that_never_runs: bool,
}

/// The HIR and the binder's tables, which `Files::free_tree` and `ModuleCell::let_go` overwrite while other tasks run.
pub(crate) struct ModuleTrees<'s> {
    pub(crate) hir: hir::File<'s>,
    pub(crate) bound: Bound<'s>,
    /// Lives as long as `bound`. Whether an alias resolves to the symbol synthesized for it can
    /// only be decided from types.
    transient_symbols: ArenaVec<'s, TransientSymbol>,
    /// What `hir.text` borrows from, after `keep_text`.
    kept_text: Option<&'s Guarded<Vec<u8>>>,
    late_links: late_parse::LateLinks<'s>,
}

impl<'s> ModuleTrees<'s> {
    /// `keep_list` for the text, except that `Files::free_text` can free it before the session ends.
    fn keep_text(&mut self, session: &'s Session) {
        if let Cow::Owned(owned) = &mut self.hir.text
            && !owned.is_empty()
        {
            let kept = session.keep(Guarded::new(std::mem::take(owned)));
            let text = std::ptr::from_ref(kept.lock().as_slice());
            // SAFETY: only `Files::free_text` changes the vector, after it has ended this borrow.
            self.hir.text = Cow::Borrowed(unsafe { &*text });
            self.kept_text = Some(kept);
        }
    }
}

/// Copied from the `ModuleTrees`, for the tasks that ask about files whose trees they may not read.
#[derive(Copy, Clone)]
pub struct TreeFacts {
    pub kind: FileKind,
    pub source_len: u32,
    pub(crate) check_directive: Option<bool>,
    pub(crate) has_module_syntax: bool,
    has_commonjs_indicator: bool,
    pub(crate) has_export_stars: bool,
    /// The body has an `is_reexport_with_invalid_attributes`.
    has_reexports_with_invalid_attributes: bool,
    /// The length of `Bound::classes_of_private_names`.
    pub(crate) private_name_class_count: u32,
}

impl TreeFacts {
    fn of(hir: &hir::File<'_>, bound: &Bound<'_>) -> TreeFacts {
        TreeFacts {
            kind: hir.kind,
            source_len: hir.source_len,
            check_directive: hir.check_directive,
            has_module_syntax: hir.has_module_syntax,
            has_commonjs_indicator: bound.commonjs_indicator.is_some(),
            has_export_stars: !bound.export_stars.is_empty(),
            has_reexports_with_invalid_attributes: !hir.import_attributes.is_empty()
                && hir
                    .ids(hir.body)
                    .any(|s| is_reexport_with_invalid_attributes(hir, s)),
            private_name_class_count: bound.classes_of_private_names.len() as u32,
        }
    }
}

/// `export .. from "a" with { type: 1 }`: an attribute isn't a string literal (2858).
fn is_reexport_with_invalid_attributes(hir: &hir::File<'_>, s: StmtId) -> bool {
    let is_reexport = match hir[s].kind {
        StmtKind::ExportNamed(x) => hir[x].spec.is_some(),
        StmtKind::ExportStar { spec, .. } => spec.is_some(),
        _ => false,
    };
    if !is_reexport {
        return false;
    }
    let within = hir[s].loc;
    let is_string_literal = |value: ExprId| {
        matches!(hir[value].kind, ExprKind::String(_))
            && !is_parenthesized(hir, value)
            // A template without substitutions is a `String` too.
            && hir.text.get(hir[value].pos as usize) != Some(&b'`')
    };
    let mut all = hir.import_attributes.iter();
    let attributes = all.find(|it| (within.pos..within.end).contains(&it.0));
    attributes.is_some_and(|&(_, object)| match hir[object].kind {
        ExprKind::Object(attributes) => attributes
            .iter()
            .any(|attribute| !is_string_literal(hir[attribute].value)),
        _ => false,
    })
}

/// The trees lie beside the `Module`, so that a `&Module` does not lead to them.
struct ModuleWithTrees<'s> {
    module: Module<'s>,
    trees: UnsafeCell<ModuleTrees<'s>>,
}

impl<'s> ModuleWithTrees<'s> {
    fn set_trees(&mut self, hir: hir::File<'s>, bound: Bound<'s>) {
        self.module.facts = TreeFacts::of(&hir, &bound);
        let trees = self.trees.get_mut();
        (trees.hir, trees.bound) = (hir, bound);
    }
}

impl<'s> std::ops::Deref for ModuleWithTrees<'s> {
    type Target = Module<'s>;
    fn deref(&self) -> &Module<'s> {
        &self.module
    }
}

impl<'s> std::ops::DerefMut for ModuleWithTrees<'s> {
    fn deref_mut(&mut self) -> &mut Module<'s> {
        &mut self.module
    }
}

/// `ast.ContentMapperSourceFileInfo`
pub struct ContentMapped {
    /// The mapper's index in `Options::content_mappers`.
    pub mapper: usize,
    /// `VirtualFileName`: its extension says what language the generated text is in.
    pub virtual_file_name: Vec<u8>,
    /// `OriginalText`: the text of the file on disk. Empty for a supplemental file, whose canonical file has it.
    pub original_text: Cow<'static, [u8]>,
    pub transform: Transform,
    pub directives: Vec<DiagnosticDirective>,
    /// The mapper's syntax errors in the original text.
    pub diagnostics: Vec<ExternalDiagnostic>,
    /// `CanonicalSourceFile`: for a supplemental file, the name of the file on disk that it was generated from.
    pub canonical_file_name: Option<Vec<u8>>,
    /// `SupplementalSourceFiles`: their names.
    pub supplemental_file_names: Vec<Vec<u8>>,
}

pub enum Transform {
    Succeeded(SpanMap),
    /// `IsContentMapperFailureStub`. The generated text is empty.
    Failed {
        /// Why, unless that's reported elsewhere.
        error: Option<Problem>,
    },
}

impl Transform {
    pub fn span_map(&self) -> Option<&SpanMap> {
        match self {
            Transform::Succeeded(span_map) => Some(span_map),
            Transform::Failed { .. } => None,
        }
    }

    pub fn error(&self) -> Option<&Problem> {
        match self {
            Transform::Succeeded(_) => None,
            Transform::Failed { error } => error.as_ref(),
        }
    }
}

/// A file that a content mapper produced and that isn't loaded yet.
struct MappedSource {
    text: Vec<u8>,
    info: ContentMapped,
}

/// The content mappers of a program that's being loaded.
struct Mapping<'a> {
    project: content_mapper::Project<'a>,
    /// `Options::content_mapper_file_matcher`
    files: &'a content_mapper::FileMatcher,
    /// By file name.
    sources: Guarded<FxHashMap<Vec<u8>, MappedSource>>,
}

impl<'a> Mapping<'a> {
    /// Returns `None` unless the program has content mappers.
    fn new(host: &'a dyn Host, options: &'a Options) -> Option<Mapping<'a>> {
        let mappers = &options.content_mappers[..];
        let compiler_options = options.compiler_options_for_content_mappers.as_ref()?;
        let processes = host.content_mapper_processes();
        let config_file_name = &options.config_path;
        Some(Mapping {
            project: content_mapper::Project::new(
                processes,
                mappers,
                config_file_name,
                compiler_options,
            ),
            files: &options.content_mapper_file_matcher,
            sources: Guarded::new(FxHashMap::default()),
        })
    }

    /// True if a mapper produces the text of the file at `path`. In that case the text is ready when this returns, and
    /// the file on disk doesn't need to be read again.
    fn prepare(&self, host: &dyn Host, path: &[u8]) -> bool {
        if self.sources.lock().contains_key(path) {
            return true;
        }
        let Some(mapper) = self.files.mapper_for_file_name(path) else {
            return false;
        };
        let source = self.transform(host, mapper, path, host.read_source(path));
        self.sources.lock().insert(path.to_vec(), source);
        true
    }

    /// Returns the generated text of the file at `path`, if a mapper produces it.
    fn take(&self, host: &dyn Host, path: &[u8]) -> Option<MappedSource> {
        self.prepare(host, path)
            .then(|| self.sources.lock().remove(path))?
    }

    /// `parseContentMappedFile` for the file at `path`, which the mapper at the index `mapper` reads. Also stores the
    /// supplemental files in `sources`.
    fn transform(
        &self,
        host: &dyn Host,
        mapper: usize,
        path: &[u8],
        original_text: Cow<'static, [u8]>,
    ) -> MappedSource {
        let file_exists = |name: &[u8]| host.is_file(name);
        let outcome = (self.project).transform(mapper, path, &original_text, &file_exists);
        let transformed = match outcome {
            content_mapper::Outcome::Transformed(transformed) => *transformed,
            // `emptyContentMappedFile`
            content_mapper::Outcome::Failed { error } => {
                return MappedSource {
                    text: Vec::new(),
                    info: ContentMapped {
                        mapper,
                        virtual_file_name: [path, b".ts"].concat(),
                        original_text,
                        transform: Transform::Failed { error },
                        directives: Vec::new(),
                        diagnostics: Vec::new(),
                        canonical_file_name: None,
                        supplemental_file_names: Vec::new(),
                    },
                };
            }
        };
        let mut supplemental_file_names = Vec::new();
        for (index, output) in transformed.supplemental.into_iter().enumerate() {
            let name =
                content_mapper::supplemental_file_name(path, index, output.virtual_extension);
            let source = MappedSource {
                text: output.text,
                info: ContentMapped {
                    mapper,
                    virtual_file_name: name.clone(),
                    original_text: Cow::default(),
                    transform: Transform::Succeeded(output.span_map),
                    directives: output.directives,
                    diagnostics: Vec::new(),
                    canonical_file_name: Some(path.to_vec()),
                    supplemental_file_names: Vec::new(),
                },
            };
            self.sources.lock().insert(name.clone(), source);
            supplemental_file_names.push(name);
        }
        let canonical = transformed.canonical;
        MappedSource {
            text: canonical.text,
            info: ContentMapped {
                mapper,
                virtual_file_name: [path, canonical.virtual_extension].concat(),
                original_text,
                transform: Transform::Succeeded(canonical.span_map),
                directives: canonical.directives,
                diagnostics: transformed.diagnostics,
                canonical_file_name: None,
                supplemental_file_names,
            },
        }
    }
}

/// Reads the file at `path`, which no code loads, for `Files::load_one`. Returns `None` if a content mapper produces its
/// text.
fn read_to_load(
    host: &dyn Host,
    mapping: Option<&Mapping>,
    is_build: bool,
    path: &[u8],
) -> Option<Cow<'static, [u8]>> {
    match mapping.is_some_and(|mapping| mapping.prepare(host, path)) {
        true => None,
        false => Some(read_types_file(
            host,
            extent_to_read(host, is_build, path),
            path,
        )),
    }
}

/// The files of a directory come before the files of the directories in it.
fn compare_as_listed(left: &[u8], right: &[u8]) -> std::cmp::Ordering {
    let mut left = strings::split(left, b"/").peekable();
    let mut right = strings::split(right, b"/").peekable();
    loop {
        let (Some(left_name), Some(right_name)) = (left.next(), right.next()) else {
            return std::cmp::Ordering::Equal;
        };
        let (left_is_directory, right_is_directory) =
            (left.peek().is_some(), right.peek().is_some());
        if left_name != right_name || !left_is_directory || !right_is_directory {
            return left_is_directory
                .cmp(&right_is_directory)
                .then_with(|| left_name.cmp(right_name));
        }
    }
}

/// A build reads a file that it does not compile only if a file that it reads refers to it, and a project's `tsconfig.json` includes tests, scripts and other programs.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum BindTime {
    Now,
    /// Only `specifiers_of_closed_module` can wait.
    WhenReached,
    /// The text is `Host::read_part_seen_by_every_file`. The rest waits.
    PartNow,
    /// `Options::parses_leaves_when_checked`: once the load knows that it's no leaf.
    UnlessLeaf,
}

impl BindTime {
    pub(super) fn of_types_file(is_build: bool) -> BindTime {
        match is_build {
            true => BindTime::WhenReached,
            false => BindTime::Now,
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum TextExtent {
    Whole,
    /// `Host::read_part_seen_by_every_file`
    Part,
}

fn extent_to_read(host: &dyn Host, is_build: bool, path: &[u8]) -> TextExtent {
    match is_build && host.is_seen_in_part(path) {
        true => TextExtent::Part,
        false => TextExtent::Whole,
    }
}

/// The text of a file that no code loads.
fn read_types_file(host: &dyn Host, extent: TextExtent, path: &[u8]) -> Cow<'static, [u8]> {
    match extent {
        TextExtent::Part => host.read_part_seen_by_every_file(path),
        TextExtent::Whole => host.read_source(path),
    }
}

/// Held while tasks on the I/O threads and tasks on the host's threads wait for each other. Both
/// pools are bounded and process-wide. With two loads in flight, one load's readers could fill one
/// pool and the other load's processors the other pool, and then each would wait for tasks that
/// never start. Everything else that runs on the pools finishes without waiting.
static WAITS_ACROSS_POOLS: Guarded<()> = Guarded::new(());

/// What the statements at the top level of a TypeScript file declare that `bun run` drops.
fn find_erased_declarations(hir: &hir::File<'_>) -> FxHashSet<Decl> {
    let (mut found, mut names) = (FxHashSet::default(), Vec::new());
    for statement in hir.ids(hir.body).filter(|&it| hir.is_erased_statement(it)) {
        match hir[statement].kind {
            StmtKind::Interface(it) => drop(found.insert(Decl::Interface(it))),
            StmtKind::TypeAlias(it) => drop(found.insert(Decl::Alias(it))),
            StmtKind::Fn(it) => drop(found.insert(Decl::Fn(it))),
            StmtKind::Class(it) => drop(found.insert(Decl::Class(it))),
            StmtKind::Enum(it) => drop(found.insert(Decl::Enum(it))),
            StmtKind::Module(it) => drop(found.insert(Decl::Module(it))),
            StmtKind::Var(declarations) => {
                for declaration in declarations.iter() {
                    names_bound_by(hir, hir[declaration].pat, &mut names);
                }
                found.extend(names.drain(..).map(|(_, pattern)| Decl::Var(pattern)));
            }
            _ => {}
        }
    }
    found
}

/// Returns the stub that replaces a file's HIR when it's freed. The text is retained for the report.
fn stub_of<'s>(hir: &mut hir::File<'s>) -> hir::File<'s> {
    hir::File {
        text: std::mem::take(&mut hir.text),
        kind: hir.kind,
        source_len: hir.source_len,
        has_module_syntax: hir.has_module_syntax,
        is_forced_module: hir.is_forced_module,
        script_for_project: hir.script_for_project.map(|_| ScriptContent::Code),
        has_errors: hir.has_errors,
        ran_out_of_stack: hir.ran_out_of_stack,
        has_parse_diagnostics: hir.has_parse_diagnostics || hir.has_parse_or_grammar_diagnostics(),
        ..hir::File::empty_in(hir.arena())
    }
}

impl<'s> Module<'s> {
    /// `FileName()`: the file's name, as spelled where `collectFiles` first reaches it.
    #[inline]
    pub fn file_name(&self) -> &'s [u8] {
        self.path.pretty
    }
}

impl Module<'_> {
    /// `Exposure::DefaultLibrary`
    #[inline]
    pub fn is_lib(&self) -> bool {
        self.exposure == Exposure::DefaultLibrary
    }

    /// `Exposure::Closed`
    #[inline]
    pub(crate) fn is_closed(&self) -> bool {
        self.exposure == Exposure::Closed
    }

    /// True if `Checker::exporting_modules` resolves its exports.
    pub(crate) fn is_searched_for_exports(&self) -> bool {
        // A leaf file doesn't export aliases. The task that checks it frees its HIR (`Files::free_tree`).
        !self.is_leaf() && self.facts.has_module_syntax
    }

    fn expose(&mut self) {
        if self.is_closed() {
            self.exposure = Exposure::Open;
        }
    }

    /// `TreeReaders::OwnTask`
    #[inline]
    pub fn is_leaf(&self) -> bool {
        self.tree_readers == TreeReaders::OwnTask
    }

    /// Returns the name whose extension says what language the file is in: `VirtualFileName` for a file that a content
    /// mapper produced, and `FileName` for any other.
    pub fn language_file_name(&self) -> &[u8] {
        match self.content_mapped {
            Some(mapped) => &mapped.virtual_file_name,
            None => self.path.pretty,
        }
    }

    /// True if its top-level declarations are local to it.
    pub fn is_module(&self) -> bool {
        self.facts.has_module_syntax || self.is_commonjs()
    }

    /// True for JavaScript that contains `require(..)`, `module.exports = ..` or `exports.a = ..`,
    /// and has neither imports nor exports.
    pub fn is_commonjs(&self) -> bool {
        self.facts.has_commonjs_indicator
    }
}

/// `ast.SymbolTable`. Iteration is in insertion order, which is the same in every run.
pub struct SymbolMap<'s> {
    entries: ArenaVec<'s, (Atom, Sym)>,
    /// The index of a name in `entries`.
    index_by_name: ArenaHashMap<'s, Atom, u32>,
}

impl<'s> SymbolMap<'s> {
    /// Only the thread that owns `arena` may add to it.
    pub fn new_in(arena: &'s Arena) -> SymbolMap<'s> {
        SymbolMap {
            entries: ArenaVec::new_in(arena),
            index_by_name: map_in(arena),
        }
    }

    /// Allocates once, using the size hint of `symbols`.
    pub fn from_iter_in(
        symbols: impl IntoIterator<Item = (Atom, Sym)>,
        arena: &'s Arena,
    ) -> SymbolMap<'s> {
        let symbols = symbols.into_iter();
        let count = symbols.size_hint().0;
        let mut table = SymbolMap {
            entries: ArenaVec::with_capacity_in(count, arena),
            index_by_name: ArenaHashMap::with_capacity_and_hasher_in(count, FxBuild, arena),
        };
        for (name, symbol) in symbols {
            table.put(name, symbol);
        }
        table
    }

    fn from_exports_in_table(exports: Exports<'_, '_>, arena: &'s Arena) -> SymbolMap<'s> {
        debug_assert!(exports.form == SymbolForm::AsInTable);
        let count = exports.own.len() + exports.merged.len();
        let mut table = SymbolMap {
            entries: ArenaVec::with_capacity_in(count, arena),
            index_by_name: ArenaHashMap::with_capacity_and_hasher_in(count, FxBuild, arena),
        };
        let file = exports.file;
        for &(name, id) in exports.own {
            table.put(name, Sym { file, id });
        }
        for &(name, symbol) in exports.merged {
            table.put(name, symbol);
        }
        table
    }

    pub fn get(&self, name: Atom) -> Option<&Sym> {
        let entry_index = *self.index_by_name.get(&name)?;
        Some(&self.entries[entry_index as usize].1)
    }

    pub fn contains_key(&self, name: Atom) -> bool {
        self.index_by_name.contains_key(&name)
    }

    /// `Find`: the index of `name` in the order of iteration.
    pub fn position(&self, name: Atom) -> Option<usize> {
        self.index_by_name.get(&name).map(|&index| index as usize)
    }

    pub fn insert(&mut self, name: Atom, symbol: Sym) {
        self.put(name, symbol);
    }

    #[inline]
    fn put(&mut self, name: Atom, symbol: Sym) {
        match self.index_by_name.entry(name) {
            hashbrown::hash_map::Entry::Occupied(place) => {
                let entry_index = *place.get();
                self.entries[entry_index as usize].1 = symbol;
            }
            hashbrown::hash_map::Entry::Vacant(place) => {
                place.insert(self.entries.len() as u32);
                self.entries.push((name, symbol));
            }
        }
    }

    #[inline]
    fn find_or_insert(&mut self, name: Atom, symbol: Sym) -> (usize, Option<Sym>) {
        match self.index_by_name.entry(name) {
            hashbrown::hash_map::Entry::Occupied(place) => {
                let entry_index = *place.get() as usize;
                (entry_index, Some(self.entries[entry_index].1))
            }
            hashbrown::hash_map::Entry::Vacant(place) => {
                let entry_index = self.entries.len();
                place.insert(entry_index as u32);
                self.entries.push((name, symbol));
                (entry_index, None)
            }
        }
    }

    fn reserve(&mut self, additional: usize) {
        self.entries.reserve(additional);
        self.index_by_name.reserve(additional);
    }

    /// `extendExportSymbols` without a lookup table: adds the entries of `source` whose names are
    /// not in the table, but for `default`, which no `export *` passes on.
    fn extend_with_missing(&mut self, source: &SymbolMap<'_>) {
        if source.is_empty() {
            return;
        }
        self.reserve(source.len());
        for &(name, symbol) in source.iter() {
            if name == known::default {
                continue;
            }
            if let hashbrown::hash_map::Entry::Vacant(place) = self.index_by_name.entry(name) {
                place.insert(self.entries.len() as u32);
                self.entries.push((name, symbol));
            }
        }
    }
}

impl std::ops::Deref for SymbolMap<'_> {
    type Target = [(Atom, Sym)];
    fn deref(&self) -> &[(Atom, Sym)] {
        &self.entries
    }
}

/// A name in `Files::globals`.
pub struct GlobalName {
    pub name: Box<[u8]>,
    pub is_value: bool,
    /// A type or a namespace.
    pub is_type: bool,
    /// A `var` or a `let` declares it in one of the project's own files. Libraries and packages
    /// write `declare var` for nearly everything, so there it means nothing.
    pub is_writable: bool,
}

/// A table that `NameResolver.Resolve` searches.
#[derive(Copy, Clone)]
pub enum SymbolTable {
    /// `location.Locals()`
    Locals(FileId, ScopeId),
    /// `symbol.Exports`
    Exports(Sym),
    Globals,
}

/// The lookups `resolveEntityName` needs for the symbols it visits. The symbol tables implement
/// them as far as they can, and the checker implements them where the answer depends on types.
pub trait EntityNameLookup {
    /// `getSymbol`, given the table's entry.
    fn get_symbol(&mut self, table_entry: Option<Sym>, meaning: SymFlags) -> Option<Sym>;

    /// `resolveAlias`. `None`: `unknownSymbol`.
    fn resolve_alias(&mut self, alias: Sym) -> Option<Sym>;

    /// `SymbolReferenced`: `Resolve` has found `found` for the first name, looked up with `meaning`.
    fn first_name_resolved(&mut self, _found: Sym, _meaning: SymFlags) {}
}

/// `filesByPath`
pub struct ByPath<'s> {
    /// By `Path::text`.
    files: ArenaHashMap<'s, &'s [u8], FileId>,
    case_sensitivity: CaseSensitivity,
}

impl ByPath<'_> {
    /// The file with this name, in any spelling that the file system treats as the same.
    pub fn get(&self, file_name: &[u8]) -> Option<FileId> {
        if self.case_sensitivity == CaseSensitivity::Sensitive {
            return self.files.get(file_name).copied();
        }
        let mut buffer = path_buffer_pool::get();
        let path = to_path_in(file_name, CaseSensitivity::Insensitive, &mut buffer[..]);
        self.files.get(&path[..]).copied()
    }

    pub fn contains(&self, file_name: &[u8]) -> bool {
        self.get(file_name).is_some()
    }
}

/// Used instead of a file of the program for a related location in the configuration file.
pub const IN_CONFIGURATION: FileId = FileId(u32::MAX - 1);

#[derive(Copy, Clone, PartialEq, Eq)]
enum Phase {
    Loaded,
    /// The symbol merge is done: symbols no longer change.
    Merged,
    /// `link` has run too: every table is filled, and nothing is mutated from here on.
    Linked,
}

// The fields are laid out as declared: small ones that most accesses touch first, where x86-64 reaches them with a
// one-byte offset.
#[repr(C)]
pub struct Files<'s> {
    pub modules: ArenaVec<'s, ModuleCell<'s>>,
    pub options: &'s Options,
    pub globals: SymbolMap<'s>,
    /// `moduleSymbolLinks` of the modules whose exports `getExportsOfModule` resolved during the
    /// symbol merge, for an alias that `mergeSymbol` resolved. `resolvedExports` is a copy of the
    /// tables at that point: a name that a later augmentation adds to the module isn't in it, and
    /// is 2305 for an import. At the end of the merge they move to `Memo::module_links`.
    module_links_at_merge: Guarded<ArenaVec<'s, (Sym, ModuleSymbolLinks<'s>)>>,
    memo: Memo<'s>,
    /// The components of the import graph, which is the `edges` and `imports` of every file in `order`.
    pub components: Components<'s>,
    /// `CommonSourceDirectory` without its trailing `/`, if an output path depends on it.
    pub common_source_directory: Option<&'s [u8]>,
    /// `hasEmitBlockingDiagnostics`: the outputs that nothing is written to, because one is an input file or the output
    /// of two input files. Each is what `to_path` makes of its name. Sorted.
    emit_blocked: &'s [Vec<u8>],
    /// Indexes into `ambient_patterns`, bucketed by the last byte of the text after the `*`. Bucket 256 is for patterns
    /// that end with the `*`. A specifier ending in byte `b` can only match patterns in buckets `b` and 256. Empty
    /// until all patterns are known.
    ambient_patterns_by_end: &'s [&'s [u32]],
    /// The modules of `module_links_at_merge`.
    modules_resolved_at_merge: &'s [Sym],
    /// The aliases among `globals` whose target the symbol tables don't have: `export as namespace A` of a module
    /// whose `export =` resolves to a property. In the order of `globals`. Filled by `link`.
    pub global_aliases_resolved_by_types: &'s [Sym],
    /// The modules with one of `ModuleSymbolLinks::export_collisions` in another file. Filled by
    /// `link`.
    pub modules_with_nested_export_collisions: &'s [Sym],
    aliases_from_nested_export_collisions: &'s [(Sym, FileId)],
    /// Sorted by file and identifier. The runs for one identifier are in the order they began. Filled by `link`.
    failed_lookups: &'s [FailedLookup<'s>],
    /// The file order in which declarations of one symbol in several files are considered: it
    /// determines the order of overloads.
    pub order: &'s [FileId],
    /// The position of each file in the order in which the files are checked, indexed by `FileId`. That's its index in
    /// `order`, unless `Options::visits` asks for another order.
    ranks: &'s [u32],
    /// The files in the order in which they are checked.
    #[cfg(feature = "baselines")]
    visit_order: &'s [FileId],
    /// The index of each file in `order`, indexed by `FileId`.
    #[cfg(feature = "baselines")]
    program_ranks: &'s [u32],
    /// `global_type` of every name below `known::sym_iterator`, indexed by atom number.
    global_types: &'s [GlobalType],
    /// Errors in what the options refer to, not attributable to any file.
    program_errors: &'s [Problem],
    /// `GetIncludeProcessorDiagnostics`: errors about the inclusion of a file in the program,
    /// reported at the reference in another file. Each has that file and the span.
    include_errors: &'s [(FileId, u32, u32, Problem)],
    /// `getContentMapperModuleFormatDiagnostic` of the files that have one, sorted by file.
    module_format_errors: &'s [(FileId, Problem)],
    /// `DirectoriesByRealpath`: each directory that is known to be a symlink target, with a symlink
    /// to it, in order. The `package.json` of each is in `package_jsons` under the path of the
    /// symlink.
    pub linked_directories: &'s [(&'s [u8], &'s [u8])],
    /// (identifier expressions, type nodes) of each file, indexed by `FileId`. Used to estimate how much a file costs
    /// to check.
    pub sizes: &'s [(u32, u32)],
    /// The `traceResolution` log, in order.
    pub resolution_trace: &'s [DiagAndArgs],
    /// The fields of `Included` that come from `load`, saved for `explain_files`.
    starts: &'s [FileId],
    root_of_start: &'s [u32],
    root_file_names: &'s [Vec<u8>],
    /// `redirectFilesByPath`, in the order `collectFiles` reaches them: the name of a copy of a
    /// package file, and the copy that's in the program.
    package_copies: &'s [(&'s [u8], FileId)],
    /// `Included::explained_in_diagnostics` for the errors that `load` produced.
    explained_in_diagnostics: &'s [Vec<u8>],
    /// `globalThisSymbol`: a module symbol that no file declares, which is in `globals` and whose
    /// `Exports` are `globals`. A symbol of the first file.
    pub global_this_symbol: Sym,
    /// `undefinedSymbol`: a property symbol that no file declares. It is in `globals` unless a file
    /// declares the name there.
    pub undefined_symbol: Sym,
    /// `unknownSymbol`: the target of an alias that can't be resolved. It isn't in any table.
    pub unknown_symbol: Sym,
    /// `prototypeSymbol` of `bindClassLikeDeclaration`: the property `symbol.Exports["prototype"]`
    /// of a class, which has no declaration.
    /// Shared by all classes.
    pub prototype_symbol: Sym,
    libs_end: usize,
    roots_end: usize,
    /// `aliasSymbolLinks`. Filled by `link`.
    alias_symbol_links: ByNodeIndirect<Sym, AliasSymbolLinks, Frozen, &'s Session>,
    /// For `module_links` of a symbol that isn't a module.
    no_module_links: ModuleSymbolLinks<'s>,
    files_referred_to_beside_imports: OnceLock<FxHashMap<FileId, Vec<FileId>>>,
    pub atoms: Interner<'s>,
    ambient_modules: ArenaHashMap<'s, Atom, Sym>,
    /// Keyed by the declared name, what `declare module "a.svg"` in a module creates from `declare module "*.svg"`.
    pattern_augmentations: ArenaHashMap<'s, Atom, PatternAugmentation>,
    /// `mergedSymbols`
    merged_symbols: ArenaHashMap<'s, Sym, Sym>,
    /// `symbol.Declarations` of a transient symbol: the binder symbols that hold them, in merge
    /// order.
    merged_parts: ArenaHashMap<'s, Sym, ArenaVec<'s, Sym>>,
    /// The exports of a module or a namespace that couldn't merge with the export of the same name
    /// in another declaration.
    rejected_exports: ArenaHashSet<'s, Sym>,
    /// `symbol.Exports` of a transient symbol.
    merged_exports: ArenaHashMap<'s, Sym, SymbolMap<'s>>,
    /// `symbol.Members` of a transient symbol.
    merged_members: ArenaHashMap<'s, Sym, SymbolMap<'s>>,
    /// The files that declare one of `rejected_merges`. Filled by `link`.
    files_with_rejected_merges: ArenaHashSet<'s, FileId>,
    earlier_outputs: ArenaHashSet<'s, FileId>,
    /// What `unlink_files_outside_of_build` has taken out of `Module::imports`.
    unlinked_imports: ArenaHashMap<'s, (FileId, Atom, ResolutionMode), FileId>,
    /// Their augmentations aren't merged into what they reach by `Module::build_output_imports`.
    files_that_may_not_add: ArenaHashSet<'s, FileId>,
    /// An alias without a target, for each name that an `export *` of `unlinked_imports` passes on.
    pub(crate) unlinked_export: Sym,
    passed_on: Option<&'s PassedOn>,
    /// `symbol.Parent` of a transient symbol, where `mergeSymbolTable` has set it to a symbol of
    /// another file.
    parents_in_other_files: ArenaHashMap<'s, Sym, Sym>,
    /// The `package.json` of each `node_modules` package that contains a file of the program, and
    /// the one in `Module::package_json_directory` of each file, keyed by its directory.
    /// Declaration files and messages need module specifiers from their `exports` and `imports`.
    pub package_jsons: ArenaHashMap<'s, &'s [u8], &'s Json>,
    /// `redirectTargetsMap`: the paths of the duplicates of a package file, for which that file is
    /// in the program, in order.
    pub redirect_targets: ArenaHashMap<'s, FileId, &'s [&'s [u8]]>,
    /// `c.patternAmbientModules`
    ambient_patterns: ArenaVec<'s, AmbientPattern<'s>>,
    /// Only used during the symbol merge: see `redirect_name_to`.
    placeholders: ArenaVec<'s, (Sym, SymbolId)>,
    /// Only used during the symbol merge: the `exportSymbol` of each local symbol that was cloned, with the local
    /// symbol. The clone has none (`cloneSymbol`), so the identifiers in the file are the clone.
    cloned_locals: ArenaVec<'s, (Sym, SymbolId)>,
    pub rejected_merges: ArenaVec<'s, RejectedMerge<'s>>,
    /// `mergeModuleAugmentation`: the symbols of the augmentations whose module resolved to a
    /// non-module entity at the time (2671).
    pub augmentations_of_non_modules: ArenaVec<'s, Sym>,
    /// The aliases `resolveAlias` found to be circular (2303) while `mergeSymbol` resolved the target of a merge. Their
    /// links stay the same, even if the merge breaks the cycle.
    pub circular_at_merge: ArenaVec<'s, (Sym, AliasSymbolLinks)>,
    /// The collisions found by `mergeModuleAugmentation`, which collects the exports of the module before the merge.
    pub export_collisions_at_merge: ArenaVec<'s, ExportCollision>,
    /// The aliases that `mergeSymbol` resolved so that it could merge into their target, with the
    /// links they got then. `aliasTarget` has since become a part of a merged symbol
    /// (`cloneSymbol`), and `resolveAlias` doesn't call `getMergedSymbol`.
    resolved_at_merge: ArenaVec<'s, (Sym, AliasSymbolLinks)>,
    session: &'s Session,
    /// The arena of the thread that runs `load`. The tables below live in it, and only that thread
    /// adds to them, since every method that does takes `&mut self`.
    arena: &'s Arena,
    pub by_path: ByPath<'s>,
    /// `CodeGraph::EMPTY` unless it is a compile build.
    code_graph: CodeGraph<'s>,
    /// `UseCaseSensitiveFileNames`
    pub case_sensitivity: CaseSensitivity,
    /// `module_links_at_merge` is being filled.
    records_module_links: bool,
    /// Some file contains `export type * from`.
    has_type_only_stars: bool,
    phase: Phase,
    /// Some alias has a `combined_symbol`.
    has_symbols_to_combine: AtomicBool,
    /// Some file may have an `import * as ns` of a module with `export =`.
    may_import_namespace_of_export_equals: AtomicBool,
    /// See `has_disputed_synthetic_default`. Sorted. Filled by `link`.
    disputed_synthetic_defaults: &'s [Sym],
    /// The files that import those modules, sorted.
    files_disputing_synthetic_defaults: &'s [FileId],
    /// The `uses_of_synthetic_defaults` of those modules.
    uses_of_disputed_synthetic_defaults: &'s [(Sym, FileId, SyntheticDefaultUse)],
    /// Some module has `ModuleSymbolLinks::asks_for_types`.
    resolves_exports_by_types: AtomicBool,
    /// The global `Array` or `ReadonlyArray` declares a member whose name begins with a digit. Only
    /// then can `T[][0]` be anything but `T`.
    pub arrays_have_numeric_members: bool,
    /// `note_types_that_program_leads_to`
    leads_to_bun_types: bool,
    /// See `declarations_of_first_clone`.
    declarations_of_first_clone: ArenaHashMap<'s, Sym, usize>,
    /// What the content mappers' failures and responses add to `GetProgramDiagnostics`.
    pub content_mapper_errors: &'s content_mapper::Closed,
}

/// A package of declarations that a build names by itself where the project's `types` do not.
#[derive(Copy, Clone, PartialEq, Eq)]
enum TypesNamedByBuild {
    Bun,
    /// Bun's types refer to Node's, which refer to undici's.
    Node,
}

/// `Files::global_type`
#[derive(Copy, Clone)]
struct GlobalType {
    /// `getGlobalTypeSymbol`
    symbol: Option<Sym>,
    /// The number of its type parameters. `u8::MAX`: it isn't a class or interface.
    arity: u8,
}

/// Results derived from the symbol merge. `whole` is filled at the end of the merge, the others by
/// `link`. Until the merge has ended the tables have zero capacity, so nothing is stored.
struct Memo<'s> {
    /// Maps each `MERGED` symbol to the symbol it's a part of, which may be itself.
    whole: ByNode<Sym, Option<Sym>, Frozen, &'s Session>,
    /// `symbol_flags` of an alias, with `FLAGS_KNOWN` set.
    symbol_flags: ByNode<Sym, RawWord, Frozen, &'s Session>,
    /// The declarations of a symbol that has several.
    decls: ByNodeIndirect<Sym, &'s [(FileId, Decl)], Frozen, &'s Session>,
    /// `moduleSymbolLinks`
    module_links: ByNodeIndirect<Sym, ModuleSymbolLinks<'s>, Frozen, &'s Session>,
}

/// `ExportCollision`, one for each of its `exportsWithDuplicate`: 2308.
#[derive(Copy, Clone, Debug)]
pub struct ExportCollision {
    /// The `export *` that exports `name` again.
    pub duplicate: (FileId, StmtId),
    /// The `export *` that exported it first. `specifierText` is its specifier.
    pub first: (FileId, StmtId),
    pub name: Atom,
    /// `targetSymbol` and `sourceSymbol`.
    pub symbols: (Sym, Sym),
    /// True if only types can tell whether both `resolveSymbol` to the same symbol
    /// (`Resolve::may_need_types_to_resolve`). If they do, there's no error.
    pub needs_types: bool,
}

/// `ModuleSymbolLinks`. Allocated in the arena of the thread that computes them.
pub struct ModuleSymbolLinks<'s> {
    /// `getMergedSymbol` of each entry of `resolvedExports`. During the symbol merge, the entries themselves.
    pub resolved_exports: SymbolMap<'s>,
    /// The entries of `resolvedExports` that aren't their own merged symbol.
    unmerged_exports: &'s [(Atom, Sym)],
    /// `typeOnlyExportStarMap`: the `export type *`.
    pub type_only_export_star_map: ArenaHashMap<'s, Atom, (FileId, StmtId)>,
    /// The errors `getExportsOfModuleWorker` reports, for the `export *` declarations of the module and of every module
    /// that `visit` reaches from there. A module that was already visited exports nothing the second time, so these
    /// aren't the errors that module would get on its own.
    pub export_collisions: &'s [ExportCollision],
    /// The modules that `visit` came to, in its order, if there are several and `Resolve::finished_visit` may take `resolved_exports` for what `visit` returns for the module.
    visited: &'s [Sym],
    /// A clone that nothing was merged into has the same links. See `Files::module_of_clone`.
    is_shared_by_clones: bool,
    /// `getExportsOfModuleWorker` asks for types on the way: for the two symbols of a name that two `export *` bring,
    /// where only types tell whether they are the same (`ExportCollision::needs_types`), or for an alias that is
    /// exported next to an `export =` (`getSymbolFlags`).
    pub asks_for_types: bool,
}

impl<'s> ModuleSymbolLinks<'s> {
    /// The links of a symbol that exports nothing. Doesn't allocate.
    fn empty_in(arena: &'s Arena) -> ModuleSymbolLinks<'s> {
        ModuleSymbolLinks {
            resolved_exports: SymbolMap::new_in(arena),
            unmerged_exports: &[],
            type_only_export_star_map: map_in(arena),
            export_collisions: &[],
            visited: &[],
            is_shared_by_clones: false,
            asks_for_types: false,
        }
    }

    /// `resolvedExports[name]`
    fn export_in_table(&self, name: Atom) -> Option<Sym> {
        let unmerged = self.unmerged_exports.iter().find(|entry| entry.0 == name);
        match unmerged {
            Some(entry) => Some(entry.1),
            None => self.resolved_exports.get(name).copied(),
        }
    }

    /// `resolved_exports` is what `visit` would return for the module: it has been to none of `visited` yet.
    fn is_what_would_be_returned(&self, visit: &mut ExportsVisit<'s>) -> bool {
        let are_both_long = self.visited.len().min(visit.visited_symbols.len()) >= LONG_LIST;
        if are_both_long && visit.listed_symbols.is_empty() {
            visit.listed_symbols.extend(&visit.visited_symbols);
        }
        let is_new = |symbol: &Sym| match visit.listed_symbols.is_empty() {
            true => !visit.visited_symbols.contains(symbol),
            false => !visit.listed_symbols.contains(symbol),
        };
        !self.visited.is_empty()
            && self.unmerged_exports.is_empty()
            && self.visited.iter().all(is_new)
    }
}

/// The state of `getExportsOfModuleWorker` while `visit` traverses the modules.
struct ExportsVisit<'s> {
    /// For the tables that `visit` returns.
    arena: &'s Arena,
    visited_symbols: SmallVec<[Sym; 4]>,
    listed_symbols: FxHashSet<Sym>,
    non_type_only_modules: SmallVec<[Sym; 4]>,
    /// Becomes `ModuleSymbolLinks::type_only_export_star_map`.
    type_only_export_star_map: ArenaHashMap<'s, Atom, (FileId, StmtId)>,
    export_collisions: Vec<ExportCollision>,
    /// Two `export *` of one module have led to one name, so symbols were resolved.
    found_duplicate_name: bool,
    /// An `export *` has led back to the module that the visit began at.
    has_returned: bool,
}

/// Not a symbol flag.
const FLAGS_KNOWN: u32 = 1 << 31;

impl<'s> Memo<'s> {
    fn new_in(symbols: &Bases<&'s Session>, session: &'s Session) -> Memo<'s> {
        Memo {
            whole: ByNode::new_in(symbols, session),
            symbol_flags: ByNode::new_in(symbols, session),
            decls: ByNodeIndirect::new_in(symbols, session),
            module_links: ByNodeIndirect::new_in(symbols, session),
        }
    }
}

/// How `Exports` yields a symbol.
#[derive(Clone, Copy, PartialEq, Eq)]
enum SymbolForm {
    /// `getMergedSymbol` of it.
    Merged,
    /// As it is in the table.
    AsInTable,
}

/// `Files::each_export`. One of the two lists is empty.
struct Exports<'a, 's> {
    files: &'a Files<'s>,
    file: FileId,
    /// As produced by the binder.
    own: std::slice::Iter<'a, (Atom, SymbolId)>,
    merged: std::slice::Iter<'a, (Atom, Sym)>,
    form: SymbolForm,
}

impl Iterator for Exports<'_, '_> {
    type Item = (Atom, Sym);
    #[inline]
    fn next(&mut self) -> Option<(Atom, Sym)> {
        match self.own.next() {
            Some(&(name, id)) if self.form == SymbolForm::AsInTable => {
                let file = self.file;
                Some((name, Sym { file, id }))
            }
            Some(&(name, id)) => Some((name, self.files.sym(self.file, id))),
            None => match self.merged.next() {
                Some(&(name, symbol)) if self.form == SymbolForm::Merged => {
                    Some((name, self.files.canonical(symbol)))
                }
                merged => merged.copied(),
            },
        }
    }
    #[inline]
    fn size_hint(&self) -> (usize, Option<usize>) {
        let left = self.own.len() + self.merged.len();
        (left, Some(left))
    }
}

impl ExactSizeIterator for Exports<'_, '_> {}

/// A resolved entry of `resolutionsInFile`, and what the loader does with it.
#[derive(Copy, Clone)]
struct Resolution<'r> {
    spec: Atom,
    mode: ResolutionMode,
    /// The file `parseTask.load` reads for `ResolvedFileName`: `getParseFileRedirect` of it, or else the file itself.
    path: &'r [u8],
    /// `Some` if `shouldAddFile` and there is a file to read: `path`'s number from `prefetch_files`, or `NOT_NUMBERED`.
    file_to_add: Option<u32>,
    /// `increaseDepth`
    increases_depth: bool,
    /// `packageId` of the task for `path`. `redirectedParseTask` has none.
    package_id: Option<PackageId<'r>>,
    /// `resolveExternalModule` calls `GetSourceFileForResolvedModule` for it. Otherwise it resolves
    /// to no file, even if the file is in the program.
    is_importable: bool,
    /// The error of `parseTask.load` for an extension that the program doesn't support. The file isn't read.
    unsupported_extension: Option<UnsupportedExtension>,
}

/// `KnownPath::number` of a path that `prefetch_files` didn't number. It numbers each distinct path it
/// encounters, so equal numbers mean identical bytes. The loader threads compare paths anyway to
/// find new files. The single thread that assigns file ids then only has to compare numbers.
const NOT_NUMBERED: u32 = u32::MAX;

/// Data that `Files::load` records about a module while finishing it. A list of these is small enough to walk on one
/// thread.
struct ModuleSummary<'s> {
    file_name: &'s [u8],
    package_json_directory: Atom,
    /// `source_file_may_be_emitted`
    may_be_emitted: bool,
    /// Hash of the lowercased file name. 0 on a case-insensitive file system, where it isn't used.
    hash_of_name: u64,
    /// Length of `Bound::symbols`.
    symbols: usize,
    /// `identifiers` and `type_nodes` become the file's entry in `Files::sizes`.
    identifiers: u32,
    type_nodes: u32,
    edges: &'s [FileId],
    is_lib: bool,
    /// `Bound::extent`, before `Files::bind_reached`.
    extent: BindExtent,
    /// `edges`, followed by the files it imports.
    targets: Vec<FileId>,
    /// Sources of referenced projects that it imports, each with the declaration file that's read instead.
    built_imports: Vec<(Atom, FileId)>,
    /// The module is a leaf (`Module::is_leaf`) unless a file refers to it, or it imports from an ambient module that
    /// re-exports from a relative name.
    may_be_leaf: bool,
    /// See `TreeReaders::EveryTask`.
    lists_declarations_for_every_task: bool,
    may_be_unread: bool,
    /// And it imports from no ambient module that re-exports from a relative name.
    is_unread_unless_reached: bool,
    /// It declares globals or ambient modules, or augments them.
    declares_globals: bool,
    /// All of that is `declare module "name"` in a module.
    only_augments_modules: bool,
    /// It has an `export =`, or assigns to `exports`.
    is_commonjs: bool,
    /// It has an `export *`, or one of its exports is an alias.
    exports_aliases: bool,
    /// It has an `export default a.b` or an `export = a.b`.
    exports_property: bool,
    /// How many of `targets` a declaration of it can refer to: all but the code that its import sites load. All of them in a
    /// file outside the types program, whose imports get their types from that code.
    targets_of_declarations: usize,
}

/// (`Files::package_jsons`, `Files::linked_directories`)
type PackageTables<'s> = (
    ArenaHashMap<'s, &'s [u8], &'s Json>,
    &'s [(&'s [u8], &'s [u8])],
);

#[derive(Copy, Clone)]
struct UnsupportedExtension {
    code: u32,
    /// The first specifier in the file that is resolved like this, if there is one.
    span: Option<(u32, u32)>,
}

/// `parse_and_bind`'s result for a package file. It's the same for every copy of the file that has the same text.
struct Parse<'s> {
    hir: hir::File<'s>,
    bound: Bound<'s>,
    /// It's shared with the other programs of the `Run`, and `rename_private_names` has already run.
    is_shared: bool,
}

/// Everything `parse_and_bind` takes for a file besides its path and its text.
#[derive(Copy, Clone, PartialEq, Eq)]
struct ParseKey {
    options: ParseOptions,
    script_kind: Option<ScriptKind>,
    is_lib: bool,
    specifies_esm: bool,
    /// `Host::origin`
    origin: usize,
    extent: TextExtent,
}

type ParsesOfPath<'u> = Vec<(ParseKey, &'u Parse<'u>, bool), &'u Session>;

/// State shared by the programs of one request: the names, and each file parsed and bound once. Two
/// programs share a file if its path and its `ParseKey` are equal. It's read once, since a file
/// doesn't change during a request. The programs may run concurrently.
pub struct Run<'u> {
    session: &'u Session,
    /// `Interner::in_common`
    atoms: Interner<'u>,
    /// By path. The last element is true if the file couldn't be read: see `Host::read_source`.
    /// Allocated in `session`, like the files that it holds.
    parsed: ShardedMap<Vec<u8, &'u Session>, Guarded<ParsesOfPath<'u>>, &'u Session>,
    /// The paths (`tspath.Path`) whose text differs from what's on disk. They're parsed separately for each program.
    provided: FxHashSet<Vec<u8>>,
    /// Only declaration files are shared. Every other file is parsed for each program and freed with it.
    only_declaration_files: bool,
    only_folder: Option<&'static [u8]>,
    parses: AtomicUsize,
    bytes: AtomicUsize,
    /// The first `Host::origin` number that isn't taken.
    origins: AtomicUsize,
}

impl<'u> Run<'u> {
    pub fn new(session: &'u Session, provided: FxHashSet<Vec<u8>>) -> Run<'u> {
        Run {
            session,
            atoms: Interner::in_common(session),
            parsed: ShardedMap::new_in(session),
            provided,
            only_declaration_files: false,
            only_folder: None,
            parses: AtomicUsize::new(0),
            bytes: AtomicUsize::new(0),
            origins: AtomicUsize::new(1),
        }
    }

    /// Makes the programs share only declaration files.
    pub fn sharing_only_declaration_files(self) -> Run<'u> {
        Run {
            only_declaration_files: true,
            ..self
        }
    }

    pub fn of_libraries(
        session: &'u Session,
        atoms: Interner<'u>,
        folder: &'static [u8],
    ) -> Run<'u> {
        Run {
            session,
            atoms,
            parsed: ShardedMap::new_in(session),
            provided: FxHashSet::default(),
            only_declaration_files: true,
            only_folder: Some(folder),
            parses: AtomicUsize::new(0),
            bytes: AtomicUsize::new(0),
            origins: AtomicUsize::new(1),
        }
    }

    /// Reserves `count` numbers for `Host::origin` that no other host of the request uses, and returns the first.
    pub fn origins(&self, count: usize) -> usize {
        self.origins.fetch_add(count, Ordering::Relaxed)
    }

    /// Bytes allocated for the parsed files.
    pub fn bytes(&self) -> usize {
        self.bytes.load(Ordering::Relaxed)
    }

    /// How many files have been parsed.
    pub fn parses(&self) -> usize {
        self.parses.load(Ordering::Relaxed)
    }

    /// True if the file at `path` is shared by all programs.
    fn has_file(&self, host: &dyn Host, path: &[u8]) -> bool {
        let is_shared = !self.only_declaration_files
            || crate::resolve::is_declaration_file_name(path) && host.script_kind(path).is_none();
        is_shared
            && self
                .only_folder
                .is_none_or(|folder| path.starts_with(folder))
            && (self.provided.is_empty()
                || !(self.provided).contains(&*to_path(path, host.case_sensitivity())))
    }

    /// True if `parse` may be able to answer for `path` without its text.
    fn has(&self, path: &[u8]) -> bool {
        self.parsed.get_ref(path).is_some()
    }

    fn parse(
        &self,
        host: &dyn Host,
        path: &[u8],
        key: ParseKey,
        text: Option<Cow<'static, [u8]>>,
    ) -> &'u Parse<'u> {
        let path_parses = match self.parsed.get_ref(path) {
            Some(path_parses) => path_parses,
            None => self.parsed.insert_ref(
                path.to_vec_in(self.session),
                Guarded::new(Vec::new_in(self.session)),
            ),
        };
        // Held until the file is parsed, so a program that reaches it at the same time waits.
        let mut path_parses = path_parses.lock();
        if let Some(found) = path_parses.iter().find(|it| it.0 == key) {
            // Each program has to report the unreadable file, so this host's read has to fail too.
            if found.2 && text.is_none() && self.only_declaration_files {
                host.read_source(path);
            }
            return found.1;
        }
        self.parses.fetch_add(1, Ordering::Relaxed);
        let arena = self.session.arena();
        // Only this thread allocates in it.
        let before = match self.only_folder {
            Some(_) => 0,
            None => arena.allocated_bytes(),
        };
        let text = text.unwrap_or_else(|| read_types_file(host, key.extent, path));
        let is_unreadable = text.is_empty() && host.read(path).is_none();
        let (mut hir, bound) = Files::parse_and_bind(
            arena,
            host,
            key.options,
            &self.atoms,
            path,
            key.is_lib,
            key.specifies_esm,
            text,
            match key.extent {
                TextExtent::Part => BindTime::PartNow,
                TextExtent::Whole => BindTime::Now,
            },
        );
        rename_private_names(&mut hir, &bound, &self.atoms, path);
        // Nothing ever drops the `Parse`.
        keep_list(self.session, &mut hir.text);
        keep_list(self.session, &mut hir.diagnostics);
        keep_list(self.session, &mut hir.jsdoc_member_comments);
        keep_list(self.session, &mut hir.jsdoc_param_errors);
        let parse: &'u Parse<'u> = arena.alloc(Parse {
            hir,
            bound,
            is_shared: true,
        });
        path_parses.push((key, parse, is_unreadable));
        if self.only_folder.is_none() {
            let more = arena.allocated_bytes().saturating_sub(before);
            self.bytes.fetch_add(more, Ordering::Relaxed);
        }
        parse
    }
}

/// Moves an owned `list` into the session and borrows it back. The list is heap-allocated and a
/// program's files are never dropped, so it would leak otherwise.
fn keep_list<'s, T: Clone + Send + Sync + 'static>(session: &'s Session, list: &mut Cow<'s, [T]>) {
    if let Cow::Owned(owned) = list
        && !owned.is_empty()
    {
        *list = Cow::Borrowed(session.keep(std::mem::take(owned)));
    }
}

/// `'r`: the paths belong to the `Resolver`.
struct Loaded<'s, 'r> {
    /// Without `hir` and `bound` if `parse` has them. Boxed because it's large and moves from list to list.
    module: ArenaBox<'s, ModuleWithTrees<'s>>,
    /// Argument for `Prefetch::take_parse`: the `Parse` it shares with the other copies of the file.
    parse: Option<u32>,
    imports: Vec<Resolution<'r>>,
    /// (path, is a lib, `increaseDepth`, `packageId`)
    references: Vec<(&'r [u8], bool, bool, Option<PackageId<'r>>)>,
    /// `KnownPath::number` for each of `references`. Empty if they aren't numbered.
    reference_numbers: Vec<u32>,
    /// `SupplementalSourceFiles`: the files that a content mapper produced along with this one.
    supplemental: Vec<&'r [u8]>,
    /// The `/// <reference lib>` to a library that's replaced by a file with an extension that the program doesn't
    /// support, and the `/// <reference path>` to a file that no content mapper reads: its span, the file, and the
    /// error of `parseTask.load`. The file isn't read.
    unread_references: Vec<(u32, u32, &'r [u8], u32)>,
    /// `typeResolutionsTrace`
    type_resolutions_trace: Vec<DiagAndArgs>,
    /// `resolutionsTrace`
    resolutions_trace: Vec<DiagAndArgs>,
}

/// A file for `Files::prefetch_files` to load.
#[derive(Copy, Clone)]
struct ToLoad<'r> {
    path: &'r [u8],
    /// `KnownPath::number`
    number: u32,
    is_lib: bool,
    /// Index of its `PackageId` in `Prefetch::slots`.
    package: Option<u32>,
}

impl<'r> ToLoad<'r> {
    /// A file that shares its parse with no copy.
    fn unshared(path: &'r [u8], known: &KnownPath, is_lib: bool) -> ToLoad<'r> {
        ToLoad {
            path,
            number: known.number,
            is_lib,
            package: None,
        }
    }
}

/// `Files::prefetch_files`'s state for all copies of one package file.
enum ParseSlot<'s, 'r> {
    /// A thread is parsing one copy. These other copies were read in the meantime. They're moved
    /// back to `ready` when the parse is done.
    InProgress(Vec<(ToLoad<'r>, Option<Cow<'static, [u8]>>)>),
    Done {
        parse: Arc<Parse<'s>>,
        specifies_esm: bool,
        path: &'r [u8],
    },
}

/// The module names of a file that has many, for `Files::prefetch_files`. A barrel file can name ten thousand modules, and none
/// of their files is known until its names are resolved. So the threads that have nothing to load resolve some of them,
/// which fills the resolver's cache. The thread that loads the file then finds them there.
struct NamesToResolve<'r> {
    /// The file.
    path: &'r [u8],
    names: Vec<(Atom, ResolutionMode)>,
    /// The index of the first name that no thread has taken.
    next: AtomicUsize,
}

/// The parts of a step in the load of one long file, for the threads that have nothing to load.
struct SharedStep {
    /// Valid until `left` is 0.
    work: *const (dyn Fn(usize) + Sync),
    count: usize,
    /// The index of the first part that no thread has taken.
    next: AtomicUsize,
    /// How many parts haven't ended.
    left: Guarded<usize>,
    has_ended: bun_threading::Condvar,
    has_panicked: AtomicBool,
}

// SAFETY: `work` points to a `Sync` closure.
unsafe impl Send for SharedStep {}
// SAFETY: as above.
unsafe impl Sync for SharedStep {}

impl SharedStep {
    /// Returns when no part is left to take.
    fn help(&self) {
        loop {
            let part = self.next.fetch_add(1, Ordering::Relaxed);
            if part >= self.count {
                return;
            }
            // SAFETY: `left` counts this part.
            let work = std::panic::AssertUnwindSafe(|| unsafe { (*self.work)(part) });
            if std::panic::catch_unwind(work).is_err() {
                self.has_panicked.store(true, Ordering::Relaxed);
            }
            let mut left = self.left.lock();
            *left -= 1;
            if *left == 0 {
                self.has_ended.notify_all();
            }
        }
    }
}

/// What `Prefetch` knows about a path. Most imports lead to a file that's known, and take no lock.
/// The flags are `Relaxed`: a stale `false` only costs work, because `read_next` decides again under the lock.
struct KnownPath<'s, 'r> {
    /// Unique among the paths of one `Prefetch`.
    number: u32,
    /// It has been put in `PrefetchState::unread`, or never will be. Only set under the lock of the state.
    is_queued: AtomicBool,
    /// A thread has begun to process the file.
    is_begun: AtomicBool,
    /// A file that's loaded so far refers to it.
    is_referred_to: AtomicBool,
    /// From when the file is loaded until it's taken.
    loaded: Guarded<Option<Box<Loaded<'s, 'r>>>>,
}

impl KnownPath<'_, '_> {
    fn new(number: u32) -> Self {
        KnownPath {
            number,
            is_queued: AtomicBool::new(false),
            is_begun: AtomicBool::new(false),
            is_referred_to: AtomicBool::new(false),
            loaded: Guarded::new(None),
        }
    }
}

#[derive(Default)]
struct PrefetchState<'r> {
    shared_steps: Vec<Arc<SharedStep>>,
    to_resolve: Vec<Arc<NamesToResolve<'r>>>,
    /// The files that no thread has begun to read, indexed by `KnownPath::number`.
    unread: Vec<Option<ToLoad<'r>>>,
    /// Number of files in `unread`.
    unread_count: usize,
    /// The numbers of the files in `unread`. The last one is read first.
    ///
    /// `Files::load` walks the files depth first, and takes the last file that a file refers to first. The files are
    /// read in about that order, so that the walk keeps up with the threads that load. So a file is added again
    /// whenever another file refers to it, and the list also has numbers of files that are no longer in `unread`.
    to_read: Vec<u32>,
    /// Like `to_read`, for the libraries, which are read before any other file. The longest takes as long to load as the
    /// rest of a small program does on the other threads.
    libs_to_read: Vec<u32>,
    /// Files that have been read, with their text. The text is `None` if the run already has the
    /// file (see `Run::has`). The last one is processed first.
    ready: Vec<(ToLoad<'r>, Option<Cow<'static, [u8]>>)>,
    /// The number of the file that `Prefetch::take` is waiting for.
    awaited: Option<u32>,
    /// The index of that file in `ready`, if it's there. It's processed before the last one.
    awaited_in_ready: Option<usize>,
    /// Once the `awaited` file is loaded: how many files have been loaded since.
    loaded_since_awaited: Option<usize>,
    /// Number of files taken from `unread` that aren't loaded yet.
    in_progress: usize,
    /// Number of threads that wait for `Prefetch::has_work`.
    idle: usize,
    /// Files read during the code walk, with their stamp from just before the read.
    read_early: Vec<(ToLoad<'r>, FileStamp)>,
    /// Those of `read_early` that have changed since.
    stale: Vec<ToLoad<'r>>,
    /// Files the early load skipped.
    skipped_early: Vec<ToLoad<'r>>,
    is_paused: bool,
    /// `add_seed` is still called while threads load.
    expects_seeds: bool,
}

impl<'r> PrefetchState<'r> {
    /// True if there's nothing more to load and no thread is loading. Once true it stays true, because only a thread
    /// that's loading a file can find more files.
    fn is_done(&self) -> bool {
        self.in_progress == 0 && self.unread_count == 0 && !self.expects_seeds
    }

    /// `file` is read before every other file in `unread` but the libraries, unless a thread has already begun to read
    /// it. Returns true if it's new. Otherwise it stays as it was first given.
    fn read_next(&mut self, file: ToLoad<'r>, known: &KnownPath) -> bool {
        self.put_on_top(file);
        if known.is_queued.load(Ordering::Relaxed) {
            return false;
        }
        known.is_queued.store(true, Ordering::Relaxed);
        let at = file.number as usize;
        self.unread.resize(self.unread.len().max(at + 1), None);
        self.unread[at] = Some(file);
        self.unread_count += 1;
        true
    }

    fn put_on_top(&mut self, file: ToLoad<'r>) {
        match file.is_lib {
            true => self.libs_to_read.push(file.number),
            false => self.to_read.push(file.number),
        }
    }

    /// Call when `Prefetch::take` begins to wait for the file `number`. The walk can't go on without it, so it's
    /// loaded next.
    fn await_file(&mut self, number: u32) {
        (self.awaited, self.loaded_since_awaited) = (Some(number), None);
        self.to_read.push(number);
        self.awaited_in_ready = self.ready.iter().position(|it| it.0.number == number);
    }

    /// Call when the file `number` is loaded. Returns true if it's time to wake `Prefetch::take`.
    fn did_load(&mut self, number: u32) -> bool {
        /// The walk is much faster than the load. Woken for every file, it would interrupt a loading thread as often.
        const FILES_PER_WAKE: usize = 32;
        self.in_progress -= 1;
        if self.awaited == Some(number) {
            self.loaded_since_awaited = Some(0);
        }
        let is_due = |count: &mut usize| {
            *count += 1;
            *count >= FILES_PER_WAKE.min(self.unread_count)
        };
        self.loaded_since_awaited.take_if(is_due).is_some() || self.is_done()
    }

    fn add_ready(&mut self, file: ToLoad<'r>, text: Option<Cow<'static, [u8]>>) {
        if self.awaited == Some(file.number) {
            self.awaited_in_ready = Some(self.ready.len());
        }
        self.ready.push((file, text));
    }

    /// Removes and returns the file to process next.
    fn take_ready(&mut self) -> Option<(ToLoad<'r>, Option<Cow<'static, [u8]>>)> {
        match self.awaited_in_ready.take() {
            Some(at) => Some(self.ready.swap_remove(at)),
            None => self.ready.pop(),
        }
    }

    /// Removes and returns the file to read next.
    fn take_unread(&mut self) -> Option<ToLoad<'r>> {
        while let Some(number) = self.libs_to_read.pop().or_else(|| self.to_read.pop()) {
            if let Some(file) = self.remove_unread(number) {
                return Some(file);
            }
        }
        None
    }

    fn remove_unread(&mut self, number: u32) -> Option<ToLoad<'r>> {
        let file = self.unread.get_mut(number as usize)?.take()?;
        self.unread_count -= 1;
        Some(file)
    }

    /// Puts back a file that `take_unread` has returned and that's neither in `ready` nor loaded.
    fn read_again(&mut self, file: ToLoad<'r>) {
        self.unread[file.number as usize] = Some(file);
        self.unread_count += 1;
        self.put_on_top(file);
    }
}

/// The files that `Files::prefetch_files` loads. One thread consumes them in the order in which they refer
/// to each other. It can start before the last file is loaded.
///
/// That thread gets the same answers no matter when it asks. A loaded file stays until it's taken, and a file is only
/// reported as not loaded once all files are loaded.
struct Prefetch<'s, 'r> {
    /// Boxed because it's written all the time, and the fields next to it are read all the time.
    state: Box<Guarded<PrefetchState<'r>>>,
    /// The paths given to `new`.
    seeds: FxHashMap<&'r [u8], KnownPath<'s, 'r>>,
    other_paths: ShardedMap<&'r [u8], KnownPath<'s, 'r>>,
    next_number: AtomicU32,
    /// Maps `PackageId.String` to an index in `slots`.
    by_package_id: ShardedMap<Vec<u8>, u32>,
    slots: AppendVec<Guarded<Option<ParseSlot<'s, 'r>>>>,
    /// Wakes the threads that process files, when a file is ready or all files are loaded.
    has_work: bun_threading::Condvar,
    /// Wakes the threads that only read. It's a separate condvar because they can't do anything
    /// with a ready file.
    has_to_read: bun_threading::Condvar,
    /// Wakes the thread that calls `take`, and only that thread, when the file it's waiting for is loaded or all files
    /// are. If it waited on `has_work`, it could consume the single wake-up for a ready file, and that file would never
    /// be processed.
    has_loaded: bun_threading::Condvar,
}

impl<'s, 'r> Prefetch<'s, 'r> {
    /// Each seed is (path, is a lib). The last one is read first.
    fn new(seeds: Vec<(&'r [u8], bool)>) -> Prefetch<'s, 'r> {
        let mut state = PrefetchState::default();
        let mut known_seeds = FxHashMap::with_capacity_and_hasher(seeds.len(), FxBuild);
        // With room for what they import. It isn't touched unless it's needed.
        state.unread.reserve(2 * seeds.len());
        for (path, is_lib) in seeds {
            let next = KnownPath::new(known_seeds.len() as u32);
            let known = known_seeds.entry(path).or_insert(next);
            state.read_next(ToLoad::unshared(path, known, is_lib), known);
        }
        Prefetch {
            state: Box::new(Guarded::new(state)),
            next_number: AtomicU32::new(known_seeds.len() as u32),
            seeds: known_seeds,
            other_paths: ShardedMap::default(),
            by_package_id: ShardedMap::default(),
            slots: AppendVec::new(),
            has_work: bun_threading::Condvar::new(),
            has_to_read: bun_threading::Condvar::new(),
            has_loaded: bun_threading::Condvar::new(),
        }
    }

    fn known(&self, path: &'r [u8]) -> &KnownPath<'s, 'r> {
        let known = (self.seeds.get(path)).or_else(|| self.other_paths.get_ref(path));
        known.unwrap_or_else(|| {
            let number = self.next_number.fetch_add(1, Ordering::Relaxed);
            self.other_paths.insert_ref(path, KnownPath::new(number))
        })
    }

    /// `ToLoad::package`
    fn slot_of(&self, id: PackageId) -> u32 {
        let id = id.to_bytes();
        if let Some(&slot) = self.by_package_id.get_ref(&id) {
            return slot;
        }
        *(self.by_package_id).insert_ref(id, self.slots.push(Guarded::new(None)))
    }

    fn is_done(&self) -> bool {
        self.state.lock().is_done()
    }

    fn expecting_seeds() -> Prefetch<'s, 'r> {
        let prefetch = Prefetch::new(Vec::new());
        prefetch.state.lock().expects_seeds = true;
        prefetch
    }

    fn finish_seeds(&self) {
        self.state.lock().expects_seeds = false;
        self.wake_all();
    }

    fn wake_all(&self) {
        self.has_work.notify_all();
        self.has_to_read.notify_all();
    }

    /// A `util::InParallel`.
    fn in_parallel(&self, count: usize, work: &(dyn Fn(usize) + Sync), threads: usize) {
        if count < 2 {
            return (0..count).for_each(work);
        }
        let step = Arc::new(SharedStep {
            // SAFETY: only the lifetime changes, and this function returns after `left` is 0.
            work: unsafe {
                std::mem::transmute::<&(dyn Fn(usize) + Sync), *const (dyn Fn(usize) + Sync)>(work)
            },
            count,
            next: AtomicUsize::new(0),
            left: Guarded::new(count),
            has_ended: bun_threading::Condvar::new(),
            has_panicked: AtomicBool::new(false),
        });
        self.state.lock().shared_steps.push(Arc::clone(&step));
        notify_for_work(&self.has_work, (count - 1).min(11), threads);
        step.help();
        (self.state.lock().shared_steps).retain(|it| !Arc::ptr_eq(it, &step));
        let mut left = step.left.lock();
        while *left > 0 {
            step.has_ended.wait_guarded(&mut left);
        }
        assert!(!step.has_panicked.load(Ordering::Relaxed));
    }

    /// Moves up the long files among those that would be read last. Otherwise the load can end with one thread parsing
    /// megabytes. Call on one loading thread while the others load.
    fn hurry_long_files(&self, host: &dyn Host) {
        /// With fewer, the load is over before asking for the sizes pays off.
        const MIN_FILES: usize = 4096;
        const LONG: u64 = 128 << 10;
        let last: Vec<ToLoad<'r>> = {
            let unread = &self.state.lock().unread;
            if unread.len() < MIN_FILES {
                return;
            }
            let last = &unread[..unread.len() / 3];
            last.iter().flatten().copied().collect()
        };
        for file in last {
            if host.file_stamp(file.path).is_some_and(|it| it.size >= LONG) {
                // `take_unread` skips it if it has been taken since.
                self.state.lock().put_on_top(file);
            }
        }
    }

    /// Adjacent paths are in the same directory.
    const FILES_READ_IN_A_RUN: usize = 16;

    fn has_work_for_more_than(&self, loaders: usize) -> bool {
        let state = self.state.lock();
        state.unread_count + state.ready.len() > loaders * Self::FILES_READ_IN_A_RUN
    }

    /// Makes every `FileLoader::load` that would wait return instead.
    fn pause(&self) {
        self.state.lock().is_paused = true;
        self.wake_all();
    }

    /// Call when no thread is loading, before `finish_early_load`. The calling thread runs `meanwhile`.
    fn find_stale_files_while(&self, host: &dyn Host, meanwhile: &mut dyn FnMut()) {
        const FILES_PER_TASK: usize = 64;
        let read_early = std::mem::take(&mut self.state.lock().read_early);
        let stale: Guarded<Vec<ToLoad<'r>>> = Guarded::new(Vec::new());
        let tasks: Vec<&[(ToLoad<'r>, FileStamp)]> = read_early.chunks(FILES_PER_TASK).collect();
        let check = |task: usize| {
            for &(file, stamp) in tasks[task] {
                if stamp != FileStamp::IMMUTABLE && host.file_stamp(file.path) != Some(stamp) {
                    stale.lock().push(file);
                }
            }
        };
        host.parallel_while(tasks.len(), &check, meanwhile);
        self.state.lock().stale = std::mem::take(&mut *stale.lock());
    }

    /// Call when no thread is loading.
    fn finish_early_load(&self) -> bool {
        let mut state = self.state.lock();
        let state = &mut *state;
        let stale = std::mem::take(&mut state.stale);
        if stale.iter().any(|file| file.package.is_some()) {
            return false;
        }
        state.is_paused = false;
        for file in &stale {
            self.remove(file.path);
        }
        if !stale.is_empty() {
            let stale_paths: FxHashSet<&[u8]> = stale.iter().map(|file| file.path).collect();
            let ready_before = state.ready.len();
            state
                .ready
                .retain(|(file, _)| !stale_paths.contains(file.path));
            state.in_progress -= ready_before - state.ready.len();
        }
        let skipped_early = std::mem::take(&mut state.skipped_early);
        for file in stale.into_iter().chain(skipped_early) {
            state.read_again(file);
        }
        true
    }

    /// Blocks until all files are loaded.
    fn wait(&self) {
        let mut state = self.state.lock();
        (state.awaited, state.loaded_since_awaited) = (None, None);
        while !state.is_done() {
            self.has_loaded.wait_guarded(&mut state);
        }
    }

    /// Blocks until the file at `path` is loaded, then removes and returns it. Returns `None` if
    /// `prefetch_files` doesn't load that file, or loaded it with a different `is_lib`.
    fn take(&self, path: &'r [u8], is_lib: bool) -> Option<Box<Loaded<'s, 'r>>> {
        let known = self.known(path);
        let is_loaded = || known.loaded.lock().is_some();
        if !is_loaded() {
            let mut state = self.state.lock();
            while !is_loaded() && !state.is_done() {
                state.await_file(known.number);
                self.has_loaded.wait_guarded(&mut state);
            }
        }
        (known.loaded.lock()).take_if(|loaded| loaded.module.is_lib() == is_lib)
    }

    /// True if `take` would return the file. Call only after `wait`.
    fn has(&self, path: &'r [u8], is_lib: bool) -> bool {
        let loaded = self.known(path).loaded.lock();
        (loaded.as_ref()).is_some_and(|loaded| loaded.module.is_lib() == is_lib)
    }

    /// Call only after `wait`.
    fn insert(&self, path: &'r [u8], loaded: Box<Loaded<'s, 'r>>) {
        *self.known(path).loaded.lock() = Some(loaded);
    }

    /// Call only after `wait`.
    fn remove(&self, path: &'r [u8]) -> Option<Box<Loaded<'s, 'r>>> {
        self.known(path).loaded.lock().take()
    }

    /// Removes and returns the parse in `slot`, which is a `Loaded::parse`. Call only after `wait`, when no loader
    /// thread still has a clone of the `Arc`. A parse is a few thousand bytes, and this is the first time it's moved.
    fn take_parse(&self, slot: u32) -> Option<Parse<'s>> {
        let parse_slot = self.slots.get(slot).lock().take();
        match parse_slot {
            Some(ParseSlot::Done { parse, .. }) => Arc::into_inner(parse),
            _ => None,
        }
    }
}

/// What a thread does with the files that are to be loaded.
#[derive(Copy, Clone, PartialEq, Eq)]
enum LoadSteps {
    Read,
    Process,
    ReadAndProcess,
}

impl LoadSteps {
    fn reads(self) -> bool {
        self != Self::Process
    }

    fn processes(self) -> bool {
        self != Self::Read
    }
}

/// The steps of a load, for a host that logs them: `Host::log_steps_of_load`.
pub struct LoggedSteps<'h> {
    end_step: Option<Box<dyn FnMut(&str) + 'h>>,
}

impl<'h> LoggedSteps<'h> {
    pub fn begin<H: Host + ?Sized>(host: &'h H) -> LoggedSteps<'h> {
        LoggedSteps {
            end_step: host.log_steps_of_load(),
        }
    }

    /// `step` has run since the steps were made or since the step before it ended.
    pub fn end(&mut self, step: &str) {
        if let Some(end_step) = &mut self.end_step {
            end_step(step);
        }
    }
}

/// Wakes one of at most `threads` sleepers for each of `units` of work, any of which any of them can take. A thread that
/// wakes and finds nothing has taken the lock from the threads that work, once for each file and sleeper if all are woken.
fn notify_for_work(sleepers: &bun_threading::Condvar, units: usize, threads: usize) {
    if units >= threads {
        return sleepers.notify_all();
    }
    sleepers.notify_many(units);
}

#[derive(Copy, Clone)]
struct FileLoader<'a, 's, 'r, 'u> {
    session: &'s Session,
    run: Option<&'s Run<'u>>,
    host: &'a dyn Host,
    resolver: &'a Resolver<'r>,
    options: &'s Options,
    atoms: &'a Interner<'s>,
    mapping: Option<&'a Mapping<'a>>,
    build: Option<&'a CodeLoadContext<'a, 's, 'r>>,
    prefetch: &'a Prefetch<'s, 'r>,
    /// `Some` during the code walk: whether the walk has the file.
    is_code_file: Option<&'a (dyn Fn(&[u8]) -> bool + Sync)>,
}

impl<'s, 'r, 'u: 's> FileLoader<'_, 's, 'r, 'u> {
    /// Resolves the next few of `job.names`. Returns false if none is left.
    fn resolve_some(&self, job: &NamesToResolve<'r>) -> bool {
        const AT_A_TIME: usize = 32;
        let from = job.next.fetch_add(AT_A_TIME, Ordering::Relaxed);
        let names = job.names.get(from..).unwrap_or_default();
        let (resolver, importer) = self.resolver.redirect_for_resolution(job.path);
        for &(name, mode) in names.iter().take(AT_A_TIME) {
            let name = self.atoms.bytes(name);
            if !name.is_empty() {
                resolver.resolve_module_name(name, importer, mode);
            }
        }
        !names.is_empty()
    }

    /// Calls `then`. With `is_worth_it`, the other loading threads take parts of its long steps. That is more work in
    /// total, so it only pays off if they would otherwise end up waiting for this thread.
    fn with_helpers_if<R>(&self, is_worth_it: bool, then: &mut dyn FnMut() -> R) -> R {
        let threads = self.host.threads();
        if threads < 2 || !is_worth_it {
            return then();
        }
        let in_parallel: crate::util::InParallel<'_> =
            &|count, work| self.prefetch.in_parallel(count, work, threads);
        crate::util::lend_helpers(in_parallel, then)
    }

    /// With `once`, returns true after reading or processing one batch, or after one wait.
    fn load(&self, steps: LoadSteps, once: bool) -> bool {
        const RUN: usize = Prefetch::FILES_READ_IN_A_RUN;
        /// Contents that have been read occupy memory until they are processed.
        const AHEAD: usize = 256;
        let FileLoader {
            session,
            run,
            host,
            resolver,
            options,
            atoms,
            mapping,
            build,
            prefetch,
            is_code_file,
        } = *self;
        // Not shared if each copy is in the program, or if the log shows what each copy refers to.
        let shares_parses = !options.retains_duplicate_packages && !options.trace_resolution;
        let (reads, processes) = (steps.reads(), steps.processes());
        let Prefetch {
            state: shared,
            has_work,
            has_to_read,
            has_loaded,
            slots,
            ..
        } = prefetch;
        // A thread that only reads allocates nothing for the session, so it gets no arena.
        let mut arena = None;
        let mut state = shared.lock();
        let mut is_first = true;
        // Such a thread processes each file right after it has read it, while the text is in its cache. The files that
        // it has taken for that are neighbors, which use the same names and modules. The last one is next.
        let keeps_what_it_reads = steps == LoadSteps::ReadAndProcess
            && !once
            && is_code_file.is_none()
            && mapping.is_none();
        const TAKEN: usize = 4;
        let mut taken: SmallVec<[ToLoad<'r>; TAKEN]> = SmallVec::new();
        let read = |file: ToLoad<'r>| {
            let is_in_run = file.package.is_none() && run.is_some_and(|run| run.has(file.path));
            match is_in_run {
                true => None,
                false => self.with_helpers_if(file.is_lib, &mut || {
                    read_to_load(host, mapping, build.is_some(), file.path)
                }),
            }
        };
        let give_back = |state: &mut PrefetchState<'r>, taken: &mut SmallVec<_>| {
            state.in_progress -= taken.len();
            notify_for_work(has_work, taken.len(), host.threads());
            taken.drain(..).for_each(|file| state.read_again(file));
        };
        // Returns the state, locked.
        let mut parse_and_resolve = |file: ToLoad<'r>, text: Option<Cow<'static, [u8]>>| {
            let ToLoad {
                path,
                is_lib,
                package,
                ..
            } = file;
            let mut slot = package.map(|slot| slots.get(slot).lock());
            let parsed = match slot.as_deref_mut() {
                None => None,
                Some(Some(ParseSlot::InProgress(waiting))) => {
                    waiting.push((file, text));
                    drop(slot);
                    return shared.lock();
                }
                Some(Some(ParseSlot::Done {
                    parse,
                    specifies_esm,
                    path,
                })) => Some((Arc::clone(parse), *specifies_esm, *path)),
                Some(slot @ None) => {
                    *slot = Some(ParseSlot::InProgress(Vec::new()));
                    None
                }
            };
            drop(slot);
            let own = prefetch.known(path);
            own.is_begun.store(true, Ordering::Relaxed);
            let is_no_leaf =
                options.parses_leaves_when_checked && own.is_referred_to.load(Ordering::Relaxed);
            let arena = *arena.get_or_insert_with(|| session.arena());
            let resolve_ahead = |names: &[(Atom, ResolutionMode, NameUse)]| {
                const MANY: usize = 256;
                if names.len() < MANY {
                    return;
                }
                let job = Arc::new(NamesToResolve {
                    path,
                    names: names.iter().map(|it| (it.0, it.1)).collect(),
                    next: AtomicUsize::new(0),
                });
                shared.lock().to_resolve.push(Arc::clone(&job));
                has_work.notify_all();
                while self.resolve_some(&job) {}
                (shared.lock().to_resolve).retain(|it| !Arc::ptr_eq(it, &job));
            };
            let load_parsed = |specifies_esm: bool, parse: &Parse<'s>| {
                let mut loaded = Files::load_parsed(
                    arena,
                    host,
                    resolver,
                    options,
                    atoms,
                    path,
                    path,
                    is_lib,
                    specifies_esm,
                    Err(parse),
                    (build, None),
                    &resolve_ahead,
                );
                loaded.parse = package;
                loaded
            };
            let specifies_esm =
                package.is_some() && Files::specifies_esm(resolver, options, path, is_lib);
            let mut parsed_now = None;
            let loaded = match (package, parsed) {
                (Some(_), Some((parse, parsed_specifies_esm, parsed_path)))
                    if parsed_specifies_esm == specifies_esm
                            // A package file's text is always `Some`, because it has been read.
                            && *parse.hir.text == *text.as_deref().unwrap_or_default()
                            && get_base_file_name(parsed_path) == get_base_file_name(path) =>
                {
                    load_parsed(specifies_esm, &parse)
                }
                (Some(_), None) => {
                    let text = text.unwrap_or_default();
                    let parse = match run.filter(|run| run.has_file(host, path)) {
                        Some(run) => {
                            let key = ParseKey {
                                options: options.for_parsing(),
                                script_kind: host.script_kind(path),
                                is_lib,
                                specifies_esm,
                                origin: host.origin(path),
                                extent: TextExtent::Whole,
                            };
                            let parse = run.parse(host, path, key, Some(text));
                            Parse {
                                hir: parse.hir.share(arena),
                                bound: parse.bound.share(arena),
                                is_shared: true,
                            }
                        }
                        None => {
                            let (hir, bound) = Files::parse_and_bind(
                                arena,
                                host,
                                options.for_parsing(),
                                atoms,
                                path,
                                is_lib,
                                specifies_esm,
                                text,
                                BindTime::Now,
                            );
                            Parse {
                                hir,
                                bound,
                                is_shared: false,
                            }
                        }
                    };
                    let parse = Arc::new(parse);
                    let loaded = load_parsed(specifies_esm, &parse);
                    parsed_now = Some(ParseSlot::Done {
                        parse,
                        specifies_esm,
                        path,
                    });
                    loaded
                }
                _ => Files::load_one(
                    session,
                    arena,
                    run,
                    host,
                    resolver,
                    options,
                    atoms,
                    mapping,
                    path,
                    is_lib,
                    is_no_leaf,
                    text,
                    build,
                    &resolve_ahead,
                ),
            };
            let mut loaded = Box::new(loaded);
            let mut found: SmallVec<[(ToLoad<'r>, &KnownPath); 8]> = SmallVec::new();
            let mut refer_to = |path: &'r [u8], is_lib: bool, package_id: Option<PackageId>| {
                let known = prefetch.known(path);
                if !known.is_referred_to.load(Ordering::Relaxed) {
                    known.is_referred_to.store(true, Ordering::Relaxed);
                }
                if !known.is_begun.load(Ordering::Relaxed) {
                    let shared_as = package_id.filter(|_| {
                        shares_parses
                            && !known.is_queued.load(Ordering::Relaxed)
                            && (build.is_none() || crate::resolve::is_declaration_file_name(path))
                            && !options.is_content_mapped(path)
                    });
                    let file = ToLoad {
                        path,
                        number: known.number,
                        is_lib,
                        package: shared_as.map(|id| prefetch.slot_of(id)),
                    };
                    found.push((file, known));
                }
                known.number
            };
            // The sub tasks that don't depend on a file's depth in packages: all references, and these imports.
            loaded.reference_numbers = (loaded.references.iter())
                .map(|&(path, is_lib, _, package_id)| refer_to(path, is_lib, package_id))
                .collect();
            for it in &mut loaded.imports {
                if let Some(number) = &mut it.file_to_add
                    && it.unsupported_extension.is_none()
                    && !(is_javascript_file(host, it.path)
                        && strings::contains(it.path, b"/node_modules/"))
                {
                    *number = refer_to(it.path, false, it.package_id);
                }
            }
            for &path in &loaded.supplemental {
                let known = prefetch.known(path);
                found.push((ToLoad::unshared(path, known, false), known));
            }
            *own.loaded.lock() = Some(loaded);
            let finish = |(slot, done)| slots.get(slot).lock().replace(done);
            let waiting = match package.zip(parsed_now).and_then(finish) {
                Some(ParseSlot::InProgress(waiting)) => waiting,
                _ => Vec::new(),
            };
            let mut state = shared.lock();
            let mut found_to_read = 0usize;
            for (file, known) in found {
                found_to_read += usize::from(state.read_next(file, known));
            }
            let runs_to_read = match reads {
                true if keeps_what_it_reads => found_to_read,
                true => found_to_read.div_ceil(RUN),
                false => 0,
            };
            // This thread goes on with one of them, unless it returns now.
            let for_others = (runs_to_read + waiting.len()).saturating_sub(usize::from(!once));
            for (file, text) in waiting {
                state.add_ready(file, text);
            }
            let wakes_walk = state.did_load(file.number);
            if found_to_read > 0 || state.in_progress == 0 {
                has_to_read.notify_all();
            }
            let to_wake = match state.is_done() {
                true => usize::MAX,
                false => for_others.min(state.idle),
            };
            if !wakes_walk && to_wake == 0 {
                return state;
            }
            // These are system calls, which no other thread should wait for.
            drop(state);
            if wakes_walk {
                has_loaded.notify_all();
            }
            notify_for_work(has_work, to_wake, host.threads());
            shared.lock()
        };
        // `backlog`: how many files wait for a thread.
        let mut process =
            |file: ToLoad<'r>, mut text: Option<Cow<'static, [u8]>>, backlog: usize| {
                /// How much text a waiting file brings along, with all that it imports.
                const BYTES_PER_WAITING_FILE: usize = 256 << 10;
                /// A file of this length can take as long as the rest of a program, however many files that has.
                const VERY_LONG: usize = 3 << 19;
                let per_thread = backlog * BYTES_PER_WAITING_FILE / host.threads().max(1);
                let is_last_to_end = text
                    .as_ref()
                    .is_none_or(|it| it.len() >= per_thread.min(VERY_LONG));
                self.with_helpers_if(is_last_to_end, &mut || parse_and_resolve(file, text.take()))
            };
        loop {
            if once && !std::mem::replace(&mut is_first, false) {
                return true;
            }
            if processes && let Some(step) = state.shared_steps.first().cloned() {
                drop(state);
                step.help();
                state = shared.lock();
                state.shared_steps.retain(|it| !Arc::ptr_eq(it, &step));
            } else if processes && let Some(job) = state.to_resolve.last().cloned() {
                drop(state);
                let is_any_left = self.resolve_some(&job);
                state = shared.lock();
                if !is_any_left {
                    state.to_resolve.retain(|it| !Arc::ptr_eq(it, &job));
                }
            } else if keeps_what_it_reads
                && state.ready.is_empty()
                && state.unread_count + taken.len() != 0
            {
                /// Other files don't wait for a file of this length.
                const LONG: usize = 64 << 10;
                if taken.is_empty() {
                    let count = match state.libs_to_read.is_empty() {
                        true => (state.unread_count / (4 * host.threads())).clamp(1, TAKEN),
                        false => 1,
                    };
                    taken.extend((0..count).map_while(|_| state.take_unread()));
                    taken.reverse();
                    state.in_progress += taken.len();
                }
                let file = taken.pop().expect("`unread_count` isn't 0");
                if state.unread_count == 0 {
                    give_back(&mut state, &mut taken);
                }
                let backlog = state.unread_count;
                drop(state);
                let text = read(file);
                if !taken.is_empty() && text.as_ref().is_some_and(|text| text.len() >= LONG) {
                    give_back(&mut shared.lock(), &mut taken);
                }
                state = process(file, text, backlog);
            } else if reads
                && !keeps_what_it_reads
                && state.unread_count != 0
                && state.ready.len() <= AHEAD
            {
                let mut some: SmallVec<[ToLoad<'r>; RUN]> = SmallVec::new();
                // This thread waits for the mapper of a mapped file. So it reads that file last, and other threads
                // read what's behind it, so that a mapper gets many requests to work on.
                let mut mapped = None;
                while some.len() < RUN
                    && mapped.is_none()
                    && let Some(file) = state.take_unread()
                {
                    // A library is decompressed, which takes as long as reading many files.
                    if file.is_lib {
                        match some.is_empty() {
                            true => some.push(file),
                            false => state.read_again(file),
                        }
                        break;
                    }
                    match options.is_content_mapped(file.path) {
                        true => mapped = Some(file),
                        false => some.push(file),
                    }
                }
                state.in_progress += some.len() + usize::from(mapped.is_some());
                drop(state);
                // The first of them ends up behind the others in `ready`, so it's processed first.
                for file in some.into_iter().rev().chain(mapped) {
                    if let Some(is_code_file) = is_code_file {
                        // The walk may still find it as code, and a parse that copies of a package share can't be taken back.
                        let may_become_code = file.package.is_some()
                            && !crate::resolve::is_declaration_file_name(file.path);
                        // The mappers start with the load that follows the walk.
                        let is_mapped = options.is_content_mapped(file.path);
                        let stamp = match may_become_code || is_mapped || is_code_file(file.path) {
                            true => None,
                            false => host.file_stamp(file.path),
                        };
                        let Some(stamp) = stamp else {
                            let mut state = shared.lock();
                            state.skipped_early.push(file);
                            state.in_progress -= 1;
                            continue;
                        };
                        let extent = extent_to_read(host, build.is_some(), file.path);
                        let text = self.with_helpers_if(file.is_lib, &mut || {
                            read_types_file(host, extent, file.path)
                        });
                        let mut state = shared.lock();
                        state.read_early.push((file, stamp));
                        state.add_ready(file, Some(text));
                        drop(state);
                        has_work.notify_one();
                        continue;
                    }
                    let text = read(file);
                    shared.lock().add_ready(file, text);
                    has_work.notify_one();
                }
                state = shared.lock();
                if is_code_file.is_some() && state.in_progress == 0 {
                    prefetch.wake_all();
                }
            } else if processes && let Some((file, text)) = state.take_ready() {
                if state.ready.len() == AHEAD {
                    has_to_read.notify_all();
                }
                let backlog = state.unread_count + state.ready.len();
                drop(state);
                state = process(file, text, backlog);
            } else if state.is_done() {
                has_work.notify_all();
                has_to_read.notify_all();
                return false;
            } else if state.is_paused {
                return true;
            } else if processes {
                state.idle += 1;
                has_work.wait_guarded(&mut state);
                state.idle -= 1;
            } else {
                has_to_read.wait_guarded(&mut state);
            }
        }
    }
}

/// `rootTasks`, except for what the code walk adds.
struct RootFiles<'a, 's> {
    roots: &'a [Vec<u8>],
    /// `roots`, if this load listed them.
    listed_roots: Option<&'s [Vec<u8>]>,
    starts: Vec<FileId>,
    libs_end: usize,
    roots_end: usize,
    root_of_start: Vec<u32>,
    missing_roots: Vec<&'a [u8]>,
    without_file: Vec<(Visit, Problem)>,
    automatic_task: Option<FileId>,
    automatic_tracer: Option<Tracer>,
    automatic: Vec<SubTask>,
    seeds: Vec<(&'s [u8], bool)>,
}

/// A file that `Files::load` has found.
#[derive(Copy, Clone)]
struct FoundFile<'s> {
    path: Path<'s>,
    is_lib: bool,
    /// `parseTaskData.packageId`, of `first`, as an index into `Found::retained_copies`.
    package: Option<u32>,
    /// `taskDataByPath`: the first task for the file, under any spelling of its name.
    first: FileId,
    /// The task that loads it reads it. Otherwise it's only read if `collectFiles` needs it.
    is_read: bool,
    /// `Loaded::parse`, until `collectFiles` has given the module its `hir` and `bound`.
    parse: Option<u32>,
    /// `parseTask.loaded`, of `first`: a task for the file has run that wasn't elided.
    is_loaded: bool,
    /// `seen` of `collectFiles`, of `first`: the task it reached first, whose spelling becomes the file's name.
    named: Option<FileId>,
    /// `Module::edges`, where `collectFiles` can read them without a cache miss for each module.
    edges: &'s [FileId],
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum DepthStep {
    Level,
    /// `increaseDepth`
    Down,
    /// `increaseDepth` and `elideOnDepth`
    DownUnlessTooDeep,
}

impl DepthStep {
    fn of(increases_depth: bool) -> DepthStep {
        match increases_depth {
            true => DepthStep::Down,
            false => DepthStep::Level,
        }
    }

    fn of_import(host: &dyn Host, path: &[u8], increases_depth: bool) -> DepthStep {
        // `isJsFileFromNodeModules`
        match increases_depth
            && is_javascript_file(host, path)
            && strings::contains(path, b"/node_modules/")
        {
            true => DepthStep::DownUnlessTooDeep,
            false => DepthStep::of(increases_depth),
        }
    }

    fn levels(self) -> u32 {
        u32::from(self != DepthStep::Level)
    }
}

/// One of `parseTask.subTasks`, or of `rootTasks`.
#[derive(Copy, Clone)]
struct SubTask {
    file: FileId,
    step: DepthStep,
    /// `packageId`: `Found::package_of_task`.
    package: Option<u32>,
}

/// What one of `moduleNames` is written for.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum NameUse {
    /// A synthetic import, or one of `file.Imports()`.
    Import,
    /// It adds no file to the program.
    Augmentation,
}

/// `parseTask.subTasks` of a loaded task.
struct SubTasks {
    tasks: Vec<SubTask>,
    /// `startedSubTasks`
    has_started: bool,
}

struct FileNumbers<'s> {
    arena: &'s Arena,
    by_path: ByPath<'s>,
    by_name: FxHashMap<&'s [u8], FileId>,
}

impl<'s> FileNumbers<'s> {
    fn add(
        &mut self,
        path: &[u8],
        is_lib: bool,
        modules: &mut ModuleSlots<'s>,
        depths: &mut Vec<u32>,
        found: &mut Found<'s>,
    ) -> FileId {
        let case_sensitivity = self.by_path.case_sensitivity;
        let known = match case_sensitivity {
            CaseSensitivity::Sensitive => self.by_path.files.get(path),
            CaseSensitivity::Insensitive => self.by_name.get(path),
        };
        if let Some(&id) = known {
            return id;
        }
        let path = slice_in(path, self.arena);
        let interned_path = file_path(path, case_sensitivity, self.arena);
        let id = FileId(modules.len() as u32);
        let first = *self.by_path.files.entry(interned_path.text).or_insert(id);
        modules.push(None);
        depths.push(u32::MAX);
        if case_sensitivity == CaseSensitivity::Insensitive {
            self.by_name.insert(path, id);
        }
        found.files.push(FoundFile {
            path: interned_path,
            is_lib,
            package: None,
            first,
            is_read: first == id,
            parse: None,
            is_loaded: false,
            named: None,
            edges: &[],
        });
        id
    }

    fn forget_all(&mut self) {
        self.by_path.files.clear();
        self.by_name.clear();
    }
}

/// The bookkeeping of `Files::load` about the files it has found, besides the files themselves.
#[derive(Default)]
struct Found<'s> {
    /// By `FileId`.
    files: Vec<FoundFile<'s>>,
    /// The index in `retained_copies` for a `PackageId`.
    by_package_id: FxHashMap<Vec<u8>, u32>,
    /// `packageIdToSourceFile`: the copy of a package file that `collectFiles` reached first.
    retained_copies: Vec<Option<FileId>>,
}

impl Found<'_> {
    /// `package_id` of a task for `file`, as an index into `retained_copies`. Also `None` if the file already
    /// has an id, which it keeps.
    fn package_of_task(&mut self, file: FileId, package_id: Option<PackageId>) -> Option<u32> {
        let data = self.files[file.idx()].first;
        let id = package_id.filter(|_| self.files[data.idx()].package.is_none())?;
        let (version, peers) = (id.version, id.peer_dependencies);
        let key = [id.name, b"@", version, peers, b"/", id.sub_module_name].concat();
        let new = self.retained_copies.len() as u32;
        let index = *self.by_package_id.entry(key).or_insert(new);
        if index == new {
            self.retained_copies.push(None);
        }
        Some(index)
    }
}

/// `packageJsonInfoCache`, as far as `traceResolution` exposes it: a repeated lookup of a
/// `package.json` is logged as a cache hit. The cache fills in the order the tasks run, which isn't
/// the order `collectFiles` logs in.
#[derive(Default)]
struct PackageJsonInfoCache {
    /// By `tspath.Path`.
    cached: FxHashSet<Vec<u8>>,
    /// The directories that `GetPackageScopeForPath` has started from or walked through.
    with_scope: FxHashSet<Vec<u8>>,
}

impl PackageJsonInfoCache {
    /// `loadSourceFileMetaData`: looks for the scope of a file before anything in the file is
    /// resolved, and logs nothing.
    fn load_source_file_meta_data(&mut self, host: &dyn Host, file_name: &[u8]) {
        for dir in ancestors(parent_directory(file_name)) {
            if !self.with_scope.insert(dir.to_vec()) {
                break;
            }
            let package_json = inside(dir, b"package.json");
            let path = to_path(&package_json, host.case_sensitivity());
            self.cached.insert(path.into_owned());
            if host.is_file(&package_json) {
                break;
            }
        }
    }

    /// `getPackageJsonInfo` for each lookup in `traces`, where all of them are logged as cache hits.
    fn get_package_json_infos(&mut self, host: &dyn Host, traces: &mut [DiagAndArgs]) {
        for trace in traces {
            let first = match trace.code {
                6239 => 6099,
                6240 => 6096,
                _ => continue,
            };
            // From the displayed path to the checker's format.
            let package_json = join(b"/", &trace.args[0]);
            let path = to_path(&package_json, host.case_sensitivity());
            if self.cached.insert(path.into_owned()) {
                trace.code = first;
            }
        }
    }
}

/// `typeOnlyDeclaration`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TypeOnlyDeclaration {
    /// The alias, the file, and the alias's declaration in that file.
    Alias(Sym, FileId, Decl),
    /// The `export type *` through which a name is exported.
    ExportStar(FileId, StmtId),
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TypeOnlyKind {
    Import,
    Export,
}

impl TypeOnlyKind {
    /// "'{0}' cannot be used as a value because it was imported using 'import type'", or exported.
    pub(crate) fn code_of_use_as_value(self) -> u32 {
        match self {
            TypeOnlyKind::Export => 1362,
            TypeOnlyKind::Import => 1361,
        }
    }
}

impl TypeOnlyDeclaration {
    pub fn file(self) -> FileId {
        match self {
            TypeOnlyDeclaration::Alias(_, file, _) | TypeOnlyDeclaration::ExportStar(file, _) => {
                file
            }
        }
    }

    /// `Export`: `NodeKindIs(typeOnlyDeclaration, KindExportSpecifier, KindExportDeclaration, KindNamespaceExport)`
    pub fn kind(self) -> TypeOnlyKind {
        match self {
            TypeOnlyDeclaration::Alias(
                _,
                _,
                Decl::ImportDefault(_)
                | Decl::ImportNamespace(_)
                | Decl::ImportSpec(_)
                | Decl::ImportEquals(_),
            ) => TypeOnlyKind::Import,
            TypeOnlyDeclaration::Alias(..) | TypeOnlyDeclaration::ExportStar(..) => {
                TypeOnlyKind::Export
            }
        }
    }
}

/// A `mergeSymbol(target, source)` call for two symbols that exclude each other, with a snapshot of what it reads from
/// them. It reports immediately, and later merges add flags and declarations to either symbol.
#[derive(Copy, Clone, Debug)]
pub struct RejectedMerge<'s> {
    pub target: Sym,
    pub source: Sym,
    pub target_flags: SymFlags,
    pub source_flags: SymFlags,
    /// `target.Declarations`, as `Files::parts`.
    pub target_parts: &'s [Sym],
    pub source_parts: &'s [Sym],
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Circularity {
    /// `resolveAlias` reports 2303 at the declaration of the alias.
    Cycle,
    /// The stack ran out while the alias was in progress, where Go's would grow. It may be circular, and its file is
    /// reported as not fully checked instead of 2303.
    OutOfStack,
}

/// `AliasSymbolLinks`
#[derive(Copy, Clone, Default, Debug)]
pub struct AliasSymbolLinks {
    /// `getMergedSymbol` of the result of `getTargetOfAliasDeclaration`, which may itself be an
    /// alias. `Checker::resolve_alias` continues from it to the value: `getTypeOfAlias` has the
    /// symbol of the table, and `resolveAnonymousTypeMembers` reads the merged symbol of that.
    /// Not merged in links from the symbol merge (`Files::resolved_at_merge`).
    pub immediate_target: Option<Sym>,
    /// `aliasTarget`. `None`: `unknownSymbol`. For `import { a }` and `export { a } from` it's the
    /// symbol as stored in the module's table (`Resolve::module_export_in_table`).
    /// `resolveQualifiedName` reads that symbol's exports and `getDeclaredTypeOfSymbol` its
    /// declarations. After another alias it's a merged symbol (`resolveIndirectionAlias`).
    pub alias_target: Option<Sym>,
    pub type_only_declaration: Option<TypeOnlyDeclaration>,
    pub circularity: Option<Circularity>,
}

/// `excludeTypeOnlyMeanings` and `excludeLocalMeanings` of `getSymbolFlagsEx`.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum ExcludedMeanings {
    None,
    TypeOnly,
    Local,
}

/// A run of `getResolvedSymbol` that finds nothing, for the first identifier of an expression that
/// `getTargetOfAliasLikeExpression` checks. Each run reports, with the spelling suggestion it finds.
#[derive(Copy, Clone)]
pub struct FailedLookup<'s> {
    pub file: FileId,
    pub identifier: ExprId,
    /// The aliases for which `tryResolveAlias` returns nil during the run.
    pub aliases_in_progress: &'s [Sym],
}

/// The functions that resolve names, exports and aliases. Each of them can call `alias_links`, and
/// `alias_links` can call each of them.
///
/// They're written once, as provided methods, and the trait has two implementations.
/// `AliasResolver` computes the links, for the merge and the link step. `Linked` only reads them:
/// after the link step every alias and every module has its links, and `Files` is immutable.
trait Resolve<'s>: std::ops::Deref<Target = Files<'s>> {
    /// `resolveAlias`, with everything it stores in `aliasSymbolLinks`.
    fn alias_links(&self, sym: Sym) -> AliasSymbolLinks;

    /// `symbol_flags` of an alias for which `stored_symbol_flags` has nothing.
    fn symbol_flags_of_alias(&self, sym: Sym) -> SymFlags;

    /// The arena of the calling thread, for the links that are computed.
    fn arena(&self) -> &'s Arena;

    /// `moduleSymbolLinks.Get(module)`, filled in by `getExportsOfModule`. `read` must not resolve anything.
    fn with_module_links<R>(
        &self,
        module: Sym,
        read: impl FnOnce(&ModuleSymbolLinks<'s>) -> R,
    ) -> R;

    /// The links of `module` if they are final, and no query of this resolver is in progress in them.
    fn published_module_links(&self, _module: Sym) -> Option<&ModuleSymbolLinks<'s>> {
        None
    }

    /// Sets `ObjectFlagsMembersResolved` of the type of `symbol`. Returns true if it wasn't set before.
    fn set_members_resolved(&self, symbol: Sym) -> bool;

    /// Call when the members are resolved for which `set_members_resolved` has returned true.
    fn finish_members(&self, _symbol: Sym) {}

    /// Call before `steps` of work on the links of a symbol of `file`. False: the resolver has given up, and its results
    /// are dropped. See `Files::link_alone`.
    fn may_work(&self, _file: FileId, _steps: usize) -> bool {
        true
    }

    /// `may_work` for a loop over `entries` exports, declarations or the like.
    fn may_scan(&self, file: FileId, entries: usize) -> bool {
        self.may_work(file, entries / ENTRIES_PER_STEP)
    }

    /// `may_work` for `decls_of(symbol)`, which makes a new list each time until the link step is over.
    fn may_scan_decls(&self, _file: FileId, _symbol: Sym) -> bool {
        true
    }

    /// See `may_work`.
    fn has_given_up(&self) -> bool {
        false
    }

    /// `findResolutionCycleStartIndex(sym, TypeSystemPropertyNameAliasTarget) >= 0`
    fn is_alias_in_progress(&self, sym: Sym) -> bool;

    /// `symbolNodeLinks.Get(node).resolvedSymbol != nil` for the identifier `e` of `file`.
    fn has_resolved_symbol(&self, file: FileId, e: ExprId) -> bool;

    /// Sets `resolvedSymbol` of the identifier `e` of `file`.
    fn set_resolved_symbol(&self, file: FileId, e: ExprId);

    /// Records that a `FailedLookup` for the identifier `e` of `file` begins.
    fn note_failed_lookup(&self, file: FileId, e: ExprId);

    /// `getSymbol`: true if `sym`, found under a name, matches the requested `meaning`. An alias
    /// has the combined meanings of itself and of every symbol on the chain to its target.
    fn means(&self, sym: Sym, meaning: SymFlags) -> bool {
        if let Some(known) = self.has_meaning_by_own_flags(sym, meaning) {
            return known;
        }
        self.alias_means(sym, meaning)
    }

    fn alias_means(&self, sym: Sym, meaning: SymFlags) -> bool {
        self.symbol_flags(sym).intersects(meaning)
            || meaning.intersects(SymFlags::VALUE) && self.may_be_property_of_export_equals(sym)
    }

    /// `getSymbolFlags`: the combined flags of `sym` and of every symbol on the chain to its
    /// target. All flags if it can't be resolved.
    #[inline]
    fn symbol_flags(&self, sym: Sym) -> SymFlags {
        match self.stored_symbol_flags(sym) {
            Some(stored) => stored,
            None => self.symbol_flags_of_alias(sym),
        }
    }

    /// `getSymbolFlagsEx`
    fn symbol_flags_ex(&self, mut symbol: Sym, excluded: ExcludedMeanings) -> SymFlags {
        let mut own_flags = self.flags(symbol);
        let mut flags = match excluded {
            ExcludedMeanings::Local => SymFlags::empty(),
            ExcludedMeanings::None | ExcludedMeanings::TypeOnly => own_flags,
        };
        let mut seen_symbols: SmallVec<[Sym; 8]> = SmallVec::new();
        while own_flags.contains(SymFlags::ALIAS) {
            let links = self.alias_links(symbol);
            if excluded == ExcludedMeanings::TypeOnly && links.type_only_declaration.is_some() {
                break;
            }
            let Some(target) = links.alias_target else {
                return SymFlags::all();
            };
            let target = self.export_symbol_of_value_symbol_if_exported(target);
            let target_flags = self.flags(target);
            if target_flags.contains(SymFlags::ALIAS) {
                if target == symbol
                    || seen_symbols.contains(&target)
                    || !self.may_work(target.file, 1)
                {
                    break;
                }
                if seen_symbols.is_empty() {
                    seen_symbols.push(symbol);
                }
                seen_symbols.push(target);
            }
            flags |= target_flags;
            symbol = target;
            own_flags = target_flags;
        }
        flags
    }

    /// `getExternalModuleMember`: a name imported from `export = value` may be a property of the
    /// value, which only the type of the value determines. Returns true if `sym`, or an alias on
    /// the chain to its target, is such an import.
    fn may_be_property_of_export_equals(&self, mut sym: Sym) -> bool {
        for _ in 0..32 {
            if !self.flags(sym).contains(SymFlags::ALIAS) {
                return false;
            }
            if self.is_named_import_from_export_equals(sym) {
                return true;
            }
            match self.alias_target(sym) {
                Some(next) if next != sym => sym = next,
                _ => return false,
            }
        }
        false
    }

    /// True if `getTargetOfAliasDeclaration` of `sym` goes through `getExternalModuleMember` for a module that has
    /// `export =`, and `symbolFromVariable` may be a symbol that isn't in the tables.
    fn is_named_import_from_export_equals(&self, sym: Sym) -> bool {
        self.export_equals_module_of_named_import(sym)
            .is_some_and(|module| self.exports_a_value(module))
    }

    /// True if only its type tells which members the `export =` of `module` has.
    fn exports_a_value(&self, module: Sym) -> bool {
        // The properties of a namespace, a function, a class or an enum are its exports,
        // which are in the tables.
        let only_the_type_tells = SymFlags::VARIABLE | SymFlags::PROPERTY | SymFlags::ALIAS;
        self.flags(self.module_value(module))
            .intersects(only_the_type_tells)
    }

    /// `NameResolver.Resolve` without a `nameNotFoundMessage`: the symbol that `name` resolves to
    /// in `scope` of `file`.
    fn resolve_name(
        &self,
        file: FileId,
        scope: ScopeId,
        name: Atom,
        meaning: SymFlags,
    ) -> Option<Sym> {
        self.resolve(file, scope, name, meaning, false)
            .unwrap_or(None)
    }

    /// `NameResolver.Resolve`. `reports_errors`: `nameNotFoundMessage != nil`. `Err`: the error it
    /// reports where it returns nil for a specific reason, which replaces the error for an
    /// unresolved name, with `propertyWithInvalidInitializer` next to 2301 and 2844.
    fn resolve(
        &self,
        file: FileId,
        scope: ScopeId,
        name: Atom,
        meaning: SymFlags,
        reports_errors: bool,
    ) -> Result<Option<Sym>, (u32, MemberId)> {
        let scope = self.bound(file).scope_to_resolve_from(scope, name);
        // `getSymbol`
        let lookup = &mut |_: SymbolTable, table_entry: Option<Sym>, meaning: SymFlags| {
            table_entry.filter(|&sym| self.means(sym, meaning))
        };
        self.resolve_in_tables(file, scope, name, meaning, reports_errors, false, lookup)
    }

    /// `module`, or the target of its `export =`.
    fn module_value(&self, module: Sym) -> Sym {
        self.canonical(match self.export(module, known::export_equals) {
            // `resolveSymbolEx`
            Some(equals) => self.resolve_symbol(equals).unwrap_or(equals),
            None => module,
        })
    }

    /// `canHaveSyntheticDefault`: the module, or the target of its `export =`, if it can have a
    /// synthetic default.
    /// `usage`: the syntax the specifier is emitted as at the use site
    /// (`getEmitSyntaxForModuleSpecifierExpression`).
    fn synthetic_default(&self, usage: impl Usage, module: Sym) -> Option<Sym> {
        let exporter = self.module_value(module);
        self.synthetic_default_with(usage, module, &mut |name| {
            let export = self.export(exporter, name)?;
            Some(self.may_scan_decls(export.file, export) && self.has_syntactic_default(export))
        })
    }

    /// `getExportOfModule(symbol, "module.exports")`
    fn module_exports_export(&self, symbol: Sym) -> Option<Sym> {
        if !self.flags(symbol).intersects(SymFlags::MODULE) {
            return None;
        }
        self.module_export(symbol, self.module_exports_name()?)
    }

    /// `getTargetOfModuleDefault`: the target of `default` of `module` for an import or export
    /// declaration in `file`. A synthetic default takes precedence over a declared one.
    fn default_of_module(&self, file: FileId, module: Sym) -> Option<Sym> {
        // `resolveExportByName`: only the exports the module declares itself. With `export =` it's
        // a property of the value instead.
        if self.is_commonjs_import_of_esm_file(file, module)
            && self.export(module, known::export_equals).is_none()
            && let Some(name) = self.module_exports_name()
            && let Some(found) = self.export(module, name)
        {
            return Some(found);
        }
        self.resolve_export_by_name(module, known::default);
        if let Some(synthesized) = self.synthetic_default(file, module) {
            return Some(synthesized);
        }
        // `hasDefaultOnly`. A JSON file itself always has a synthetic default.
        if self.hir(module.file).kind != FileKind::Json
            && self.is_only_importable_as_default(file, module)
        {
            return Some(self.external_module_symbol(module));
        }
        // `resolveExportByName`: `moduleSymbol.Exports[name]`, not `getExportsOfModule`.
        if self.export(module, known::export_equals).is_none() {
            return self.export(module, known::default);
        }
        self.module_export(module, known::default)
    }

    /// `getSymbol(getExportsOfModule(module), name, ..)`, before the test of the meaning: once
    /// symbols are merged, `getMergedSymbol` of the entry.
    fn module_export(&self, module: Sym, name: Atom) -> Option<Sym> {
        let found = self.module_export_in_table(module, name)?;
        Some(if self.phase != Phase::Loaded {
            self.canonical(found)
        } else {
            found
        })
    }

    /// `getExportsOfModule(module)[name]`. The entry isn't its own merged symbol if a module
    /// augmentation has reached the declaration through a module that re-exports it: `mergeSymbol`
    /// clones the target of the alias, and only the augmented module's table has the clone.
    fn module_export_in_table(&self, module: Sym, name: Atom) -> Option<Sym> {
        self.module_export_in_table_with(module, name, None)
    }

    fn module_export_in_table_with(
        &self,
        module: Sym,
        name: Atom,
        has_export_equals: Option<bool>,
    ) -> Option<Sym> {
        let is_resolved_at_merge =
            self.records_module_links || self.modules_resolved_at_merge.contains(&module);
        let has_export_equals = || match has_export_equals {
            Some(known) => known,
            None => self.export(module, known::export_equals).is_some(),
        };
        // Without `export =`, the module's own exports are in the table unchanged, and without an
        // `export *` there are no others.
        if !is_resolved_at_merge && !has_export_equals() {
            if let Some(found) = self.export_in_table(module, name) {
                return Some(found);
            }
            if name == known::default || !self.has_export_stars(module) {
                return None;
            }
        }
        self.with_exports_of_module(module, |links| links.export_in_table(name))
    }

    /// `getExportsOfModule(module)`, also while symbols are merged. `read` must not resolve anything.
    fn with_exports_of_module<R>(
        &self,
        module: Sym,
        read: impl FnOnce(&ModuleSymbolLinks<'s>) -> R,
    ) -> R {
        if self.phase != Phase::Loaded {
            return self.with_module_links(module, read);
        }
        if !self.records_module_links && !self.modules_resolved_at_merge.contains(&module) {
            return read(&self.exports_of_module_worker(module));
        }
        // See `Files::module_links_at_merge`.
        {
            let stored = self.module_links_at_merge.lock();
            if let Some(links) = stored.iter().find(|links| links.0 == module) {
                return read(&links.1);
            }
        }
        // Not under the lock, because it resolves aliases, which can lead back here.
        let links = self.exports_of_module_worker(module);
        let result = read(&links);
        let mut stored = self.module_links_at_merge.lock();
        if !stored.iter().any(|links| links.0 == module) {
            stored.push((module, links));
        }
        result
    }

    /// `getExportsOfModuleWorker`
    fn exports_of_module_worker(&self, module: Sym) -> ModuleSymbolLinks<'s> {
        let arena = self.arena();
        let mut visit = ExportsVisit {
            arena,
            visited_symbols: SmallVec::new(),
            listed_symbols: FxHashSet::default(),
            non_type_only_modules: SmallVec::new(),
            type_only_export_star_map: map_in(arena),
            export_collisions: Vec::new(),
            found_duplicate_name: false,
            has_returned: false,
        };
        let has_export_equals = self.export(module, known::export_equals).is_some();
        // A module defined by an `export =` consists of one export that needs to be resolved.
        // `resolveExternalModuleSymbol` returns any other module as it is, merged or not.
        let value = match has_export_equals {
            true => self.module_value(module),
            false => module,
        };
        let mut resolved_exports = self
            .visit_exports(Some(value), None, false, &mut visit)
            .unwrap_or_else(|| SymbolMap::new_in(arena));
        let mut asks_for_types = visit.export_collisions.iter().any(|it| it.needs_types);
        // Its other exports are included if they are a type or a namespace and not a value.
        if has_export_equals && self.may_scan(module.file, self.each_export(module).len()) {
            for (name, symbol) in self.each_export(module) {
                if name == known::export_equals {
                    continue;
                }
                // `getSymbolFlags` resolves an alias.
                asks_for_types |= self.flags(symbol).contains(SymFlags::ALIAS);
                if resolved_exports.contains_key(name) {
                    continue;
                }
                let flags = self.symbol_flags(symbol);
                if flags.intersects(SymFlags::TYPE | SymFlags::NAMESPACE)
                    && !flags.intersects(SymFlags::VALUE)
                {
                    resolved_exports.insert(name, symbol);
                }
            }
        }
        if !visit.type_only_export_star_map.is_empty() {
            let mut non_type_only_names: FxHashSet<Atom> = FxHashSet::default();
            for &symbol in visit.non_type_only_modules.iter() {
                let names = self.each_export(symbol).map(|export| export.0);
                if !self.may_scan(module.file, names.len()) {
                    break;
                }
                non_type_only_names.extend(names);
            }
            visit
                .type_only_export_star_map
                .retain(|name, _| !non_type_only_names.contains(name));
        }
        if asks_for_types && !self.has_given_up() {
            self.resolves_exports_by_types
                .store(true, Ordering::Relaxed);
        }
        // Then the table follows from the tables of the files alone, and it is what `visit` returned.
        let is_reusable = visit.visited_symbols.len() > 1
            && !visit.found_duplicate_name
            && !self.has_type_only_stars
            && self.phase != Phase::Loaded
            && !has_export_equals;
        let links = ModuleSymbolLinks {
            resolved_exports,
            unmerged_exports: &[],
            type_only_export_star_map: visit.type_only_export_star_map,
            export_collisions: slice_in(&visit.export_collisions, arena),
            visited: match is_reusable {
                true => slice_in(&visit.visited_symbols, arena),
                false => &[],
            },
            is_shared_by_clones: self.phase != Phase::Loaded
                && !has_export_equals
                && !visit.has_returned
                && visit.export_collisions.is_empty(),
            asks_for_types,
        };
        if self.phase != Phase::Loaded {
            self.with_merged_exports(links)
        } else {
            links
        }
    }

    /// The links of `module` where `visit` would do for it what `getExportsOfModuleWorker` has done: it has been to none of those modules yet.
    fn finished_visit(
        &self,
        module: Sym,
        visit: &mut ExportsVisit<'s>,
    ) -> Option<&ModuleSymbolLinks<'s>> {
        if self.has_type_only_stars {
            return None;
        }
        let links = self.published_module_links(module)?;
        if !self.may_scan(visit.visited_symbols[0].file, links.visited.len()) {
            return None;
        }
        links.is_what_would_be_returned(visit).then_some(links)
    }

    /// `visit` of `getExportsOfModuleWorker`. `export_star`: the `export *` that led here.
    /// `is_type_only`: that one or an earlier one on the path has `type`.
    fn visit_exports(
        &self,
        symbol: Option<Sym>,
        export_star: Option<(FileId, StmtId)>,
        is_type_only: bool,
        visit: &mut ExportsVisit<'s>,
    ) -> Option<SymbolMap<'s>> {
        let symbol = symbol?;
        // Before the visited check: a plain `export *` reverts what an `export type *` of the same
        // module recorded.
        if !is_type_only {
            visit.non_type_only_modules.push(symbol);
        }
        if is_listed(&visit.visited_symbols, &mut visit.listed_symbols, symbol) {
            visit.has_returned |= visit.visited_symbols[0] == symbol;
            return None;
        }
        visit.visited_symbols.push(symbol);
        let own_exports = self.each_export_as(symbol, SymbolForm::AsInTable);
        let owner = visit.visited_symbols[0].file;
        // `export_stars_of` goes through every `export *` of these files.
        let may_find_stars = |part: &Sym| {
            self.may_work(part.file, 1)
                && self.may_scan(part.file, self.bound(part.file).export_stars.len())
        };
        if !self.may_work(owner, own_exports.len() / COPIES_PER_STEP)
            || !self.parts(symbol).iter().all(may_find_stars)
        {
            return None;
        }
        let mut symbols = SymbolMap::from_exports_in_table(own_exports, visit.arena);
        let mut nested_symbols = SymbolMap::new_in(visit.arena);
        // `ExportCollisionTable`: the `export *` that exported the name first.
        let mut lookup_table: Vec<(FileId, StmtId)> = Vec::new();
        let stars = self.export_stars_of(symbol);
        if !self.may_work(owner, stars.len()) {
            return None;
        }
        let is_only_star = stars.len() == 1;
        for node in stars {
            let StmtKind::ExportStar {
                type_only,
                spec,
                mode,
                ..
            } = self.hir(node.0)[node.1].kind
            else {
                continue;
            };
            let linked = self.module_of_export(node.0, node.1);
            let import = (node.0, spec, self.mode_of_import(node.0, mode));
            let unlinked = (self.unlinked_imports.get(&import)).filter(|_| linked.is_none());
            let resolved_module = linked.or_else(|| Some(self.file_symbol(*unlinked?)));
            let is_type_only = is_type_only || type_only;
            let finished = resolved_module.and_then(|module| self.finished_visit(module, visit));
            let visited_now;
            let exported = match finished {
                Some(links) => {
                    visit.visited_symbols.extend_from_slice(links.visited);
                    if !visit.listed_symbols.is_empty() {
                        visit.listed_symbols.extend(links.visited);
                    }
                    &links.resolved_exports
                }
                None => {
                    let collisions = visit.export_collisions.len();
                    let exported =
                        self.visit_exports(resolved_module, Some(node), is_type_only, visit);
                    if unlinked.is_some() {
                        visit.export_collisions.truncate(collisions);
                    }
                    let Some(exported) = exported else {
                        if self.has_given_up() {
                            return None;
                        }
                        continue;
                    };
                    visited_now = exported;
                    &visited_now
                }
            };
            if !self.may_work(owner, exported.len() / COPIES_PER_STEP) {
                return None;
            }
            // No name comes twice: in a row of files, each with a star over the one before, the two tables in between are most of the work.
            if is_only_star && unlinked.is_none() {
                symbols.extend_with_missing(exported);
                break;
            }
            nested_symbols.reserve(exported.len());
            lookup_table.reserve(exported.len());
            // `extendExportSymbols`
            for &(name, source) in exported.iter() {
                if name == known::default {
                    continue;
                }
                // The name stays taken, as it is in the file that is published.
                let source = unlinked.map_or(source, |_| self.unlinked_export);
                let (first, target) = nested_symbols.find_or_insert(name, source);
                let Some(target) = target else {
                    lookup_table.push(node);
                    continue;
                };
                if [target, source].contains(&self.unlinked_export) {
                    continue;
                }
                visit.found_duplicate_name = true;
                let is_same_symbol = self.resolve_symbol(target) == self.resolve_symbol(source);
                // The module's own exports take precedence.
                if name == known::export_equals || symbols.contains_key(name) {
                    continue;
                }
                let needs_types = target != source
                    && (self.may_need_types_to_resolve(target)
                        || self.may_need_types_to_resolve(source));
                if needs_types || !is_same_symbol {
                    visit.export_collisions.push(ExportCollision {
                        duplicate: node,
                        first: lookup_table[first],
                        name,
                        symbols: (target, source),
                        needs_types,
                    });
                }
            }
        }
        symbols.extend_with_missing(&nested_symbols);
        if let Some(star) = export_star
            && matches!(
                self.hir(star.0)[star.1].kind,
                StmtKind::ExportStar {
                    type_only: true,
                    ..
                }
            )
        {
            let names = symbols.iter().map(|export| (export.0, star));
            visit.type_only_export_star_map.extend(names);
        }
        Some(symbols)
    }

    /// `resolveSymbol`. `None`: `unknownSymbol`.
    fn resolve_symbol(&self, symbol: Sym) -> Option<Sym> {
        if self.is_non_local_alias(symbol) {
            self.resolve_alias(symbol)
        } else {
            Some(symbol)
        }
    }

    /// True if `resolveSymbol(sym)` may be a symbol that isn't in the tables, which
    /// `Checker::resolve_alias` finds from types. That's the case if, for `sym` or an alias on the
    /// chain to its target, `resolveESModuleSymbol` or `combineValueAndTypeSymbols` may create one,
    /// or the target may be a property.
    fn may_need_types_to_resolve(&self, mut sym: Sym) -> bool {
        for _ in 0..32 {
            if !self.is_non_local_alias(sym) {
                return false;
            }
            if matches!(
                self.declaration_of_alias_symbol(sym),
                Some((_, Decl::ImportNamespace(_) | Decl::ExportStarAs(_)))
            ) || self.is_named_import_from_export_equals(sym)
            {
                return true;
            }
            match self.alias_target(sym) {
                Some(next) if next != sym => sym = next,
                next => return next.is_none(),
            }
        }
        false
    }

    /// `typeOnlyExportStarMap[name]` of `module`: the `export type *` that is the only path through
    /// which it exports `name`.
    fn type_only_export_star(&self, module: Sym, name: Atom) -> Option<(FileId, StmtId)> {
        if !self.has_type_only_stars {
            return None;
        }
        // Its links may not be published yet. They'd have no such entry, and computing them resolves nothing.
        if self.phase == Phase::Merged
            && self.flags(module) & (SymFlags::VALUE_MODULE | SymFlags::MERGED)
                == SymFlags::VALUE_MODULE
            && !self.module(module.file).facts.has_export_stars
            && self.export(module, known::export_equals).is_none()
        {
            return None;
        }
        self.with_module_links(module, |links| {
            links.type_only_export_star_map.get(&name).copied()
        })
    }

    /// `A.B.C` in `scope`: every name but the last resolves as a namespace, and the last must have
    /// `meaning`.
    fn resolve_entity(
        &self,
        file: FileId,
        scope: ScopeId,
        names: &[Atom],
        meaning: SymFlags,
    ) -> Option<Sym> {
        self.resolve_entity_with(file, scope, names, meaning, false, &mut InTables(self))
    }

    /// `reports_errors`: `!ignoreErrors`.
    fn resolve_entity_with(
        &self,
        file: FileId,
        scope: ScopeId,
        names: &[Atom],
        meaning: SymFlags,
        reports_errors: bool,
        symbols: &mut dyn EntityNameLookup,
    ) -> Option<Sym> {
        let (&last, mut qualifiers) = names.split_last()?;
        // `NodeIsMissing(name)`: a declaration whose name is missing is named "".
        if names[0] == known::empty {
            return None;
        }
        let scope = self.bound(file).scope_to_resolve_from(scope, names[0]);
        let namespace = SymFlags::NAMESPACE;
        let meaning_of_first = if qualifiers.is_empty() {
            meaning
        } else {
            namespace
        };
        let lookup = &mut |_: SymbolTable, table_entry: Option<Sym>, meaning: SymFlags| {
            table_entry?;
            symbols.get_symbol(table_entry, meaning)
        };
        let first = self.resolve_in_tables(
            file,
            scope,
            names[0],
            meaning_of_first,
            reports_errors,
            false,
            lookup,
        );
        let first = first.unwrap_or(None);
        if let Some(found) = first {
            symbols.first_name_resolved(found, meaning_of_first);
        }
        if qualifiers.is_empty() {
            return first;
        }
        let first = match first {
            Some(found) => found,
            // `globalThis.A.B`
            None if qualifiers[0] == known::globalThis => match qualifiers.get(1) {
                None => {
                    let table_entry = self.globals.get(last).copied();
                    return symbols.get_symbol(table_entry, meaning);
                }
                Some(&next) => {
                    qualifiers = &qualifiers[1..];
                    let table_entry = self.globals.get(next).copied();
                    symbols.get_symbol(table_entry, namespace)?
                }
            },
            None => return None,
        };
        let mut container = self.resolve_alias_as_with(first, namespace, symbols)?;
        for &name in &qualifiers[1..] {
            container = self.member_as(container, name, namespace, symbols)?;
            container = self.resolve_alias_as_with(container, namespace, symbols)?;
        }
        self.member_as(container, last, meaning, symbols)
    }

    /// `resolveQualifiedName`: the export `name` of `namespace`, accepted only if it has the
    /// requested meaning.
    fn member_as(
        &self,
        namespace: Sym,
        name: Atom,
        meaning: SymFlags,
        symbols: &mut dyn EntityNameLookup,
    ) -> Option<Sym> {
        // `NodeIsMissing(right)`
        if name == known::empty {
            return None;
        }
        let table_entry = self.namespace_member(namespace, name);
        let found = symbols.get_symbol(table_entry, meaning);
        // A namespace that is merged with a re-export can be resolved further.
        if found.is_some() || !self.flags(namespace).contains(SymFlags::ALIAS) {
            return found;
        }
        let target = symbols.resolve_alias(namespace)?;
        let table_entry = self.namespace_member(target, name);
        symbols.get_symbol(table_entry, meaning)
    }

    /// A member of a namespace, a module or an enum.
    fn namespace_member(&self, container: Sym, name: Atom) -> Option<Sym> {
        if self.flags(container).intersects(SymFlags::MODULE) {
            return self.module_export(container, name);
        }
        self.export(container, name)
    }

    /// `resolveAlias`. `None`: `unknownSymbol`.
    fn resolve_alias(&self, sym: Sym) -> Option<Sym> {
        match self.stored_alias_target(sym) {
            Some(stored) => stored,
            None => self.alias_links(sym).alias_target,
        }
    }

    /// `Files::resolve_alias_as_with`, as far as the symbol tables can answer.
    fn resolve_alias_as(&self, sym: Sym, meaning: SymFlags) -> Option<Sym> {
        self.resolve_alias_as_with(sym, meaning, &mut InTables(self))
    }

    /// `tryResolveAlias`
    fn try_resolve_alias(&self, symbol: Sym) -> Option<AliasSymbolLinks> {
        (!self.is_alias_in_progress(symbol)).then(|| self.alias_links(symbol))
    }

    /// `getResolvedSymbol` of the identifier `e` in `scope` of `file`, limited to its side effects
    /// on aliases. It has no `resolvedSymbol` while the name is being looked up, so an alias that
    /// the lookup resolves can get here again.
    fn get_resolved_symbol(&self, file: FileId, e: ExprId, scope: ScopeId, name: Atom) {
        if self.has_resolved_symbol(file, e) {
            return;
        }
        let value = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
        if self.resolve_name(file, scope, name, value).is_none() {
            self.note_failed_lookup(file, e);
            self.on_failed_to_resolve_symbol(file, scope, name, value);
        }
        self.set_resolved_symbol(file, e);
    }

    /// `onFailedToResolveSymbol`, limited to its side effects on aliases: `getSymbol` resolves an
    /// alias of that name that doesn't have the meaning itself, and `getSpellingSuggestionForName`
    /// resolves every alias it inspects.
    fn on_failed_to_resolve_symbol(
        &self,
        file: FileId,
        scope: ScopeId,
        name: Atom,
        meaning: SymFlags,
    ) {
        // `checkAndReportErrorForUsingTypeAsNamespace`: the error is already determined.
        let types = SymFlags::TYPE.difference(SymFlags::NAMESPACE);
        if meaning == SymFlags::NAMESPACE && self.resolve_name(file, scope, name, types).is_some() {
            return;
        }
        // `getSymbolFlags` of what the name resolves to with another meaning. Also `None` for an
        // alias that doesn't resolve.
        let flags_as = |meaning: SymFlags| {
            let found = self.resolve_name(file, scope, name, meaning)?;
            Some(self.symbol_flags(found)).filter(|&flags| flags != SymFlags::all())
        };
        // `checkAndReportErrorForUsingNamespaceAsTypeOrValue`, for a `meaning` that includes values.
        let namespace = SymFlags::NAMESPACE_MODULE;
        if flags_as(namespace).is_some_and(|it| it.intersects(namespace)) {
            return;
        }
        // `checkAndReportErrorForExportingPrimitiveType`, `checkAndReportErrorForUsingTypeAsValue`
        if matches!(
            self.atoms.bytes(name),
            b"any" | b"string" | b"number" | b"boolean" | b"never" | b"unknown"
        ) {
            return;
        }
        let is_type_only =
            |it: SymFlags| it.intersects(SymFlags::TYPE) && !it.intersects(SymFlags::VALUE);
        if flags_as(SymFlags::TYPE.difference(SymFlags::VALUE)).is_some_and(is_type_only) {
            return;
        }
        // `checkAndReportErrorForUsingValueAsType`
        if meaning.intersects(SymFlags::TYPE.difference(SymFlags::NAMESPACE))
            && flags_as(SymFlags::VALUE.difference(SymFlags::TYPE))
                .is_some_and(|it| !it.intersects(SymFlags::NAMESPACE))
        {
            return;
        }
        // The search goes through every name in scope.
        if !self.may_work(file, usize::MAX) {
            return;
        }
        let name = (name, self.atoms.bytes(name));
        // Only called for the aliases that the search resolves. The suggestion itself is for the
        // error, which the checker reports.
        let _ = self.suggested_symbol_for_nonexistent_symbol(
            Some((file, scope)),
            name,
            meaning,
            &mut InTables(self),
            crate::check::errors::SuggestionGlobals::Searched,
        );
    }

    /// `resolveIndirectionAlias`. `type_only`: `typeOnlyDeclaration` of the source.
    fn resolve_indirection_alias(
        &self,
        target: Sym,
        type_only: &mut Option<TypeOnlyDeclaration>,
    ) -> Option<Sym> {
        let links = self.alias_links(target);
        *type_only = type_only.or(links.type_only_declaration);
        // `getMergedSymbol(resolveAlias(target))`: see `resolved_at_merge`.
        links.alias_target.map(|resolved| self.canonical(resolved))
    }

    /// `resolveESModuleSymbol`, limited to what the symbol tables can answer.
    /// `namespace_import_in`: the file, if `namespaceImport != nil`.
    fn resolve_es_module_symbol(
        &self,
        module: Sym,
        namespace_import_in: Option<FileId>,
        type_only: &mut Option<TypeOnlyDeclaration>,
    ) -> Sym {
        let symbol = self.external_module_symbol(module);
        self.resolve_es_module_symbol_from(symbol, module, namespace_import_in, type_only)
    }

    fn resolve_es_module_symbol_from(
        &self,
        mut symbol: Sym,
        module: Sym,
        namespace_import_in: Option<FileId>,
        type_only: &mut Option<TypeOnlyDeclaration>,
    ) -> Sym {
        if self.is_non_local_alias(symbol) {
            // Where the tables can't resolve further, types may be able to, so a caller that
            // continues from here does it one step at a time.
            symbol = (self.resolve_indirection_alias(symbol, type_only)).unwrap_or(symbol);
        }
        let Some(file) = namespace_import_in else {
            return symbol;
        };
        // `getTypeWithSyntheticDefaultOnly`: the only member is the synthetic `default`.
        if self.is_only_importable_as_default(file, module) {
            return symbol;
        }
        if !self.may_scan_decls(file, symbol) {
            return symbol;
        }
        // `hasSignatures(getTypeOfSymbol(symbol))`
        self.resolve_members_of_type_of_symbol(symbol);
        if !self.has_exports_for_members(symbol) || self.is_shorthand_ambient_module_symbol(symbol)
        {
            return symbol;
        }
        let has_signatures = SymFlags::FUNCTION | SymFlags::METHOD | SymFlags::CLASS;
        let has_signatures = self.flags(symbol).intersects(has_signatures);
        // True if `cloneTypeAsModuleType` is called with the type itself. With a synthetic default
        // the members of `moduleType` are the properties of the type, which are resolved, or none
        // while it's being resolved.
        let is_cloned = if self.is_commonjs_import_of_esm_file(file, module)
            && self.module_exports_export(symbol).is_some()
        {
            has_signatures
        } else {
            (has_signatures
                || self.type_of_symbol_has_property(symbol, known::default)
                || self.is_commonjs_to_node(file, module))
                && self.synthetic_default(file, module).is_none()
        };
        // `newAnonymousType` has no `ObjectFlagsMembersResolved` to check.
        if is_cloned {
            self.get_named_members(symbol);
        }
        symbol
    }

    /// `resolveStructuredTypeMembers(getTypeOfSymbol(symbol))`, limited to what it does to aliases,
    /// and to a type whose members are the exports of `symbol`.
    fn resolve_members_of_type_of_symbol(&self, symbol: Sym) {
        if self.has_exports_for_members(symbol) && self.set_members_resolved(symbol) {
            if self.may_scan_decls(symbol.file, symbol)
                && !self.is_shorthand_ambient_module_symbol(symbol)
            {
                self.get_named_members(symbol);
            }
            self.finish_members(symbol);
        }
    }

    /// `getNamedMembers(getExportsOfSymbol(symbol), ..)`, limited to what it does to aliases: it
    /// calls `symbolIsValue` on each, which resolves it if it's an alias.
    fn get_named_members(&self, symbol: Sym) {
        let flags = self.flags(symbol);
        let is_alias_only = |export: Sym| {
            let flags = self.flags(export);
            flags.contains(SymFlags::ALIAS) && !flags.intersects(SymFlags::VALUE)
        };
        // `getExportsOfSymbol`
        let aliases: SmallVec<[Sym; 8]> = if flags.intersects(SymFlags::MODULE) {
            self.with_exports_of_module(symbol, |links| {
                if !self.may_scan(symbol.file, links.resolved_exports.len()) {
                    return SmallVec::new();
                }
                let exports = links.resolved_exports.iter().map(|export| export.1);
                exports.filter(|&export| is_alias_only(export)).collect()
            })
        } else {
            let exports = self.each_export(symbol).map(|export| export.1);
            if !self.may_scan(symbol.file, exports.len()) {
                return;
            }
            exports.filter(|&export| is_alias_only(export)).collect()
        };
        if !self.may_work(symbol.file, aliases.len()) {
            return;
        }
        for alias in aliases {
            self.symbol_flags_ex(alias, ExcludedMeanings::TypeOnly);
        }
    }

    /// `getTypeOfFuncClassEnumModule`: true if the members of `getTypeOfSymbol(symbol)` are the exports of `symbol`.
    fn has_exports_for_members(&self, symbol: Sym) -> bool {
        let flags = self.flags(symbol);
        let has_exports = SymFlags::FUNCTION
            | SymFlags::METHOD
            | SymFlags::CLASS
            | SymFlags::ENUM
            | SymFlags::VALUE_MODULE;
        !flags.intersects(SymFlags::VARIABLE | SymFlags::PROPERTY) && flags.intersects(has_exports)
    }

    /// `resolveExportByName`, limited to what it does to aliases, which is nothing unless `module`
    /// has `export =`: `getPropertyOfTypeEx(getTypeOfSymbol(exportValue), name, ..)` resolves the
    /// members of the type, and calls `symbolIsValueEx` on the member `name`.
    fn resolve_export_by_name(&self, module: Sym, name: Atom) {
        if self.export(module, known::export_equals).is_none() {
            return;
        }
        let value = self.module_value(module);
        if !self.has_exports_for_members(value) {
            return;
        }
        self.resolve_members_of_type_of_symbol(value);
        self.type_of_symbol_has_property(value, name);
    }

    /// `getPropertyOfTypeEx(getTypeOfSymbol(symbol), name, ..) != nil`, where the members of the
    /// type are resolved and are the exports of `symbol`.
    fn type_of_symbol_has_property(&self, symbol: Sym, name: Atom) -> bool {
        // `getExportsOfSymbol`
        let member = self.namespace_member(symbol, name);
        // `symbolIsValueEx`
        member.is_some_and(|member| {
            let value = SymFlags::VALUE;
            self.flags(member).intersects(value)
                || self
                    .symbol_flags_ex(member, ExcludedMeanings::TypeOnly)
                    .intersects(value)
        })
    }

    /// `getImmediateAliasedSymbol`
    fn alias_target(&self, sym: Sym) -> Option<Sym> {
        self.alias_links(sym).immediate_target
    }

    /// `errorNoModuleMemberSymbol` for `name`, which `decl` of `file` imports from `module`,
    /// limited to its side effects on aliases: `reportNonExportedMember` resolves the local symbol
    /// of that name, and the exports it's compared with (`getSymbolIfSameReference`). Skipped with
    /// an `export =`, where only types tell whether there's a member.
    fn error_no_module_member_symbol(&self, file: FileId, decl: Decl, module: Sym, name: Atom) {
        if self.options.no_check
            || self.export(module, known::export_equals).is_some()
            || !matches!(decl, Decl::Require(_)) && self.is_only_importable_as_default(file, module)
        {
            return;
        }
        // `getSuggestedSymbolForNonexistentModule`: for an identifier, not for a string literal.
        let hir = self.hir(file);
        let start = match decl {
            Decl::ImportSpec(s) => hir[s].imported_pos,
            Decl::ExportSpec(s) => hir[s].local_pos,
            _ => u32::MAX,
        };
        let is_identifier = !matches!(hir.text.get(start as usize), Some(b'"' | b'\''));
        let text = self.atoms.bytes(name);
        let is_suggestion = |&(other, exported): &(Atom, Sym)| {
            self.flags(exported).intersects(SymFlags::MODULE_MEMBER)
                && is_close(text, self.atoms.bytes(other))
        };
        let has_suggestion = is_identifier
            && self.with_exports_of_module(module, |links| {
                self.may_work(file, links.resolved_exports.len())
                    && links.resolved_exports.iter().any(is_suggestion)
            });
        if has_suggestion
            || self.export(module, known::default).is_some()
            || !self.may_work(file, self.each_export(module).len())
        {
            return;
        }
        let Some(local) = self.local_of_module(module, name) else {
            return;
        };
        let resolved = |symbol: Sym| {
            let resolved = self.resolve_symbol(self.canonical(symbol));
            resolved.map(|resolved| self.canonical(resolved))
        };
        // `findInMap`. The entry for the `export *` declarations isn't an alias.
        let exports = self.exports(module);
        let is_exported = (exports.iter()).any(|&(_, it)| resolved(it) == resolved(local));
        if !is_exported && self.has_export_stars(module) {
            resolved(local);
        }
    }

    /// `getTargetOfAliasDeclaration` for the declaration `decl` in `file` of `sym`: one step, to a
    /// symbol that may itself be an alias.
    /// `type_only`: `typeOnlyDeclaration` of `sym`.
    fn target_of_alias_declaration(
        &self,
        sym: Sym,
        file: FileId,
        decl: Decl,
        external_module_member: Option<(Atom, ResolutionMode, Atom)>,
        type_only: &mut Option<TypeOnlyDeclaration>,
    ) -> Option<Sym> {
        let all = SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE;
        let node = (sym, file, decl);
        // `getTargetOfImportSpecifier`, `getTargetOfExportSpecifier`
        if let Some((.., name)) = external_module_member {
            let target = self
                .module_of_alias_declaration(file, decl)
                .and_then(|module| {
                    // For `has_export_stars`.
                    let stars = self.bound(module.file).export_stars.len();
                    if !self.may_scan(file, stars) || !self.may_scan_decls(file, module) {
                        return None;
                    }
                    // `{ default as d }` is another syntax for the default import, but not in a
                    // binding pattern.
                    if name == known::default && !matches!(decl, Decl::Require(_)) {
                        return self.default_of_module(file, module);
                    }
                    let export_equals = self.export(module, known::export_equals);
                    let symbol = export_equals.unwrap_or(module);
                    // `getExternalModuleMember`, `getExportOfModule`
                    self.resolve_es_module_symbol_from(symbol, module, None, type_only);
                    // `nameText != "" || name.Kind == KindStringLiteral`
                    if name.is_none() {
                        return None;
                    }
                    if self.is_shorthand_ambient_module_symbol(module) {
                        return Some(module);
                    }
                    let star = self.type_only_export_star(module, name);
                    self.mark_symbol_of_alias_declaration_if_type_only(node, star, type_only);
                    let has_export_equals = Some(export_equals.is_some());
                    let member = self.module_export_in_table_with(module, name, has_export_equals);
                    if member.is_none() {
                        self.error_no_module_member_symbol(file, decl, module, name);
                    }
                    member
                });
            self.mark_symbol_of_alias_declaration_if_type_only(node, None, type_only);
            return target;
        }
        let hir = self.hir(file);
        let bound = self.bound(file);
        let target = match decl {
            Decl::ImportDefault(import) if hir[import].phase == ImportPhase::Source => {
                let mut targets = bound.source_phase_targets.iter();
                let id = targets.find(|it| it.0 == import)?.1;
                return Some(Sym { file, id });
            }
            // `getTargetOfImportClause`: without the module nothing is marked.
            Decl::ImportDefault(import) => {
                let module = self.module_of_import(file, &hir[import])?;
                self.default_of_module(file, module)
            }
            // `getTargetOfNamespaceImport`
            Decl::ImportNamespace(import) => {
                self.module_of_import(file, &hir[import]).map(|module| {
                    // The `JSImportDeclaration` of an `@import` tag isn't an `ImportDeclaration`.
                    let is_import_declaration = !hir.is_in_jsdoc(hir[import].namespace_pos);
                    let import_in = is_import_declaration.then_some(file);
                    let symbol = self.resolve_es_module_symbol(module, import_in, type_only);
                    if self.is_commonjs_import_of_esm_file(file, module)
                        && let Some(found) = self.module_exports_export(symbol)
                    {
                        return found;
                    }
                    symbol
                })
            }
            Decl::ImportEquals(import) => match hir[import].target {
                ImportEqualsTarget::Require(spec) => self
                    .module_of_specifier_as(file, spec, self.mode_of_require(file))
                    .map(|module| self.required_module_symbol(module)),
                ImportEqualsTarget::Entity(names) => {
                    let names: SmallVec<[Atom; 4]> = hir.texts(names).collect();
                    // `getSymbolOfPartOfRightHandSideOfImportEquals`: `import a = b` resolves a
                    // namespace, `import a = b.c` any meaning.
                    let meaning = if names.len() == 1 {
                        SymFlags::NAMESPACE
                    } else {
                        all
                    };
                    let scope = bound.import_equals_scope[import.idx()];
                    // `resolveEntityName` resolves each alias it finds, also one that is merged with a namespace, and
                    // marks `getAliasDeclarationFromName(name)`.
                    for n in 1..=names.len() {
                        let meaning = match n == names.len() {
                            true => meaning,
                            false => SymFlags::NAMESPACE,
                        };
                        let found = self.resolve_entity(file, scope, &names[..n], meaning);
                        if let Some(found) = found
                            && self.flags(found).contains(SymFlags::ALIAS)
                        {
                            self.alias_links(found);
                            if self.is_type_only_import_or_export_declaration(file, decl) {
                                self.mark_symbol_of_alias_declaration_if_type_only(
                                    node, None, type_only,
                                );
                            }
                        }
                    }
                    let target = self.resolve_entity(file, scope, &names, meaning);
                    if target.is_none()
                        && self
                            .resolve_name(file, scope, names[0], SymFlags::NAMESPACE)
                            .is_none()
                    {
                        let namespace = SymFlags::NAMESPACE;
                        self.on_failed_to_resolve_symbol(file, scope, names[0], namespace);
                    }
                    return target;
                }
            },
            // `getTargetOfExportSpecifier` without `from`: `export { "a" as b }` refers to nothing.
            Decl::ExportSpec(spec)
                if matches!(
                    hir.text.get(hir[spec].local_pos as usize),
                    Some(b'"' | b'\'')
                ) =>
            {
                None
            }
            Decl::ExportSpec(spec) => {
                let scope = bound.export_scope[hir[spec].export.idx()];
                let target = self.resolve_name(file, scope, hir[spec].local, all);
                if target.is_none() {
                    self.on_failed_to_resolve_symbol(file, scope, hir[spec].local, all);
                }
                target
            }
            // `getTargetOfNamespaceExportDeclaration`: `resolveExternalModuleSymbol` merges an
            // `export =`, and returns `node.Parent.Symbol()` as it is.
            Decl::UmdGlobal(_) => {
                let module = Sym {
                    file,
                    id: bound.file_symbol,
                };
                let export_equals = self.export(module, known::export_equals);
                Some(export_equals.map_or(module, |it| self.canonical(it)))
            }
            // `getTargetOfNamespaceExport`
            Decl::ExportStarAs(stmt) => self
                .module_of_export(file, stmt)
                .map(|module| self.resolve_es_module_symbol(module, None, type_only)),
            // `getTargetOfImportEqualsDeclaration`: the whole required module.
            Decl::Require(pat) => {
                let (spec, _) = bound.required_by(hir, pat)?;
                self.module_of_specifier_as(file, spec, self.mode_of_require(file))
                    .map(|module| self.required_module_symbol(module))
            }
            // `getTargetOfExportAssignment`: an `export =` or `export default` in a namespace has no target.
            Decl::ExportExpr(stmt) if bound.parent_of_stmt(stmt).is_namespace(hir) => return None,
            _ => return self.target_of_alias_like_expression(file, decl),
        };
        self.mark_symbol_of_alias_declaration_if_type_only(node, None, type_only);
        target
    }

    /// `getTargetOfImportEqualsDeclaration`: the target of `import x = require(..)` and of `const x
    /// = require(..)` of `module`.
    fn required_module_symbol(&self, module: Sym) -> Sym {
        let resolved = self.external_module_symbol(module);
        // `require()` gives the value that a loader has made of data, as TypeScript's `export =` of a JSON file does.
        let is_made_by_loader =
            self.is_compiled(resolved.file) && self.hir(resolved.file).source_len == 0;
        if is_made_by_loader && let Some(value) = self.export(resolved, known::default) {
            return value;
        }
        self.module_exports_export(resolved).unwrap_or(resolved)
    }

    /// `getTargetOfExportAssignment`, `getTargetOfBinaryExpression`:
    /// `getTargetOfAliasLikeExpression`, limited to what the symbol tables can answer.
    fn target_of_alias_like_expression(&self, file: FileId, decl: Decl) -> Option<Sym> {
        let all = SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE;
        let hir = self.hir(file);
        let bound = self.bound(file);
        let e = alias_like_expression(hir, decl)?;
        // `getTargetOfAliasLikeExpression`: a class expression is its own symbol.
        if let ExprKind::Class(c) = hir[e].kind {
            return Some(self.sym(file, bound.class_symbol[c.idx()]));
        }
        let mut names: SmallVec<[Atom; 4]> = SmallVec::new();
        let mut at = e;
        loop {
            match hir[at].kind {
                ExprKind::Ident(name) => {
                    names.push(name);
                    break;
                }
                ExprKind::Dot { obj, name, .. } => {
                    names.push(name);
                    at = obj;
                }
                _ => return None,
            }
        }
        names.reverse();
        let scope = *bound.expr_scope.get(&e)?;
        let target = self.resolve_entity(file, scope, &names, all);
        // `checkExpressionCached(expression)`
        if target.is_none() {
            self.get_resolved_symbol(file, at, scope, names[0]);
        }
        target
    }

    /// `checkExportAssignment` of the statement `stmt`, limited to its side effects on aliases. It checks the
    /// expression first, also where the statement is misplaced or in a namespace.
    fn check_export_assignment(&self, file: FileId, stmt: StmtId) {
        // `resolveEntityName`, then `checkExpressionCached` of what isn't found. No alias is in progress for it here.
        self.target_of_alias_like_expression(file, Decl::ExportExpr(stmt));
    }
}

/// `EntityNameLookup` and `SuggestionLookup` as far as the symbol tables can answer.
struct InTables<'a, R: ?Sized>(&'a R);

impl<'s, R: Resolve<'s> + ?Sized> EntityNameLookup for InTables<'_, R> {
    fn get_symbol(&mut self, table_entry: Option<Sym>, meaning: SymFlags) -> Option<Sym> {
        table_entry.filter(|&sym| self.0.means(sym, meaning))
    }

    fn resolve_alias(&mut self, alias: Sym) -> Option<Sym> {
        self.0.alias_links(alias).alias_target
    }
}

impl<'s, R: Resolve<'s> + ?Sized> SuggestionLookup for InTables<'_, R> {
    fn try_resolve_alias(&mut self, candidate: Sym) -> Option<SymFlags> {
        let target = self.0.try_resolve_alias(candidate)?.alias_target;
        // `unknownSymbol`
        Some(target.map_or(SymFlags::PROPERTY, |target| self.0.flags(target)))
    }
}

/// `Resolve` after the link step.
#[derive(Copy, Clone)]
struct Linked<'a, 's>(&'a Files<'s>);

impl<'s> std::ops::Deref for Linked<'_, 's> {
    type Target = Files<'s>;
    #[inline(always)]
    fn deref(&self) -> &Files<'s> {
        self.0
    }
}

impl<'s> Resolve<'s> for Linked<'_, 's> {
    #[inline]
    fn alias_links(&self, sym: Sym) -> AliasSymbolLinks {
        let links = self.stored_alias_links(sym);
        debug_assert!(links.is_some() || !self.flags(sym).contains(SymFlags::ALIAS));
        match links {
            Some(&links) => links,
            None => AliasSymbolLinks::default(),
        }
    }

    fn resolve_alias_as(&self, mut sym: Sym, meaning: SymFlags) -> Option<Sym> {
        for _ in 0..32 {
            let flags = self.flags(sym);
            if flags.intersects(meaning) || !flags.contains(SymFlags::ALIAS) {
                return Some(sym);
            }
            let next = self.alias_links(sym).alias_target?;
            if next == sym {
                return None;
            }
            sym = next;
        }
        None
    }

    fn symbol_flags_of_alias(&self, sym: Sym) -> SymFlags {
        let stored = self.late_alias(sym).and_then(|alias| alias.flags);
        stored.unwrap_or_else(|| self.symbol_flags_ex(sym, ExcludedMeanings::None))
    }

    fn arena(&self) -> &'s Arena {
        self.0.thread_arena()
    }

    #[inline]
    fn with_module_links<R>(
        &self,
        module: Sym,
        read: impl FnOnce(&ModuleSymbolLinks<'s>) -> R,
    ) -> R {
        read(self.0.module_links(module))
    }

    /// Every alias already has its links.
    fn set_members_resolved(&self, _: Sym) -> bool {
        false
    }

    fn is_alias_in_progress(&self, _: Sym) -> bool {
        false
    }

    fn has_resolved_symbol(&self, _: FileId, _: ExprId) -> bool {
        true
    }

    fn set_resolved_symbol(&self, _: FileId, _: ExprId) {}

    fn note_failed_lookup(&self, _: FileId, _: ExprId) {}
}

/// `Resolve` while the tables are being filled. tsgo pushes `TypeSystemPropertyNameAliasTarget` on `typeResolutions`.
/// Here the aliases in progress belong to the resolver, which lives on one thread's stack.
///
/// It reads the tables first, then its own buffer. A result computed while reading an alias in
/// progress depends on where the cycle was entered, and it's stored like any other, as in tsgo. So
/// the result depends on the order in which a resolver is queried.
struct AliasResolver<'a, 's> {
    files: &'a Files<'s>,
    in_flight: std::cell::RefCell<aliases_in_progress::AliasesInProgress>,
    /// How many of `in_flight`, from the first, were in progress when the stack ran out.
    out_of_stack: std::cell::Cell<usize>,
    /// The number of times an alias was read while in progress, or was rejected because the stack
    /// has no room for it.
    cycles: std::cell::Cell<u32>,
    /// `None`: results are written to the tables immediately. For the merge, which is
    /// single-threaded.
    buffer: Option<std::cell::RefCell<Resolved<'s>>>,
    /// `Resolve::arena`, once it's been requested.
    arena: std::cell::OnceCell<&'s Arena>,
    /// The symbols whose type has `ObjectFlagsMembersResolved`. The value is true after `finish_members`.
    members_resolved: std::cell::RefCell<FxHashMap<Sym, bool>>,
    /// The identifiers passed to `get_resolved_symbol` that have a `resolvedSymbol`.
    resolved_symbols: std::cell::RefCell<FxHashSet<(FileId, ExprId)>>,
    /// The plan and the component this resolver links, if other components are linked and published concurrently.
    /// `None` if no other thread writes to the tables while this resolver is in use.
    scope: Option<(&'a LinkPlan<'s>, u32)>,
    extent: LinkExtent,
}

/// What an `AliasResolver` links.
enum LinkExtent {
    /// A share of a split component, or `WHOLE_COMPONENT`.
    Share(u32),
    /// In `Files::link_alone`. Then `AliasResolver::scope` names no component.
    Alone(Alone),
}

/// The attempt to link one file by itself.
struct Alone {
    file: FileId,
    /// How much more work on the links of other files it may repeat. An alias is one step. 0: it has given up.
    steps_left: std::cell::Cell<usize>,
}

/// Going through this many entries of a table takes about as long as resolving an alias.
const ENTRIES_PER_STEP: usize = 16;
/// So does copying this many into a new table.
const COPIES_PER_STEP: usize = 4;

/// State shared by the tasks of `Files::link_components`. Each task links one component and publishes its results for
/// that component's symbols as soon as it's done. No other task publishes results for those symbols.
///
/// A task's reads must not depend on how far other tasks have progressed. Of the link step's results, a task reads only
/// its own and those published by components at a lower level, waiting for them if necessary. It recomputes everything
/// else, even if the tables already have it. Entries stored by the merge are visible to every task.
struct LinkPlan<'s> {
    /// `Components::of_file`
    component_by_file: &'s [u32],
    /// `Component::level`, indexed by component.
    levels: Vec<u32>,
    /// Indexed by component.
    is_published: Vec<AtomicBool>,
    /// Number of tasks sleeping in `may_read`.
    asleep: Guarded<usize>,
    /// Wakes those tasks when a component is published.
    has_published: bun_threading::Condvar,
    /// Keys that the merge stored in `Files::alias_symbol_links`. `modules_at_merge` is the same for
    /// `Memo::module_links`.
    aliases_at_merge: FxHashSet<Sym>,
    modules_at_merge: FxHashSet<Sym>,
    /// For each file of a split component, the index of its share in `is_share_published`. Empty if no component is split.
    share_by_file: Vec<u32>,
    is_share_published: Vec<AtomicBool>,
    /// Indexed by file: `Files::link_alone` has published its results.
    is_linked_alone: Vec<AtomicBool>,
}

const WHOLE_COMPONENT: u32 = u32::MAX;
const MIN_FILES_TO_SPLIT: usize = 1024;
const MIN_FILES_IN_SHARE: usize = 256;

impl LinkPlan<'_> {
    fn is_linked_alone(&self, file: FileId) -> bool {
        self.is_linked_alone[file.idx()].load(Ordering::Acquire)
    }

    fn share_of(&self, file: FileId) -> u32 {
        self.share_by_file
            .get(file.idx())
            .copied()
            .unwrap_or(WHOLE_COMPONENT)
    }

    /// Returns `u32::MAX` for a file that isn't in a component. Those files are linked after all
    /// components.
    fn component_of(&self, file: FileId) -> u32 {
        self.component_by_file
            .get(file.idx())
            .copied()
            .unwrap_or(u32::MAX)
    }

    /// True if the task for component `own` may read the tables' entries for `file`'s symbols. Blocks until those
    /// entries are published.
    ///
    /// This can't deadlock. A task only waits for a lower level, and some thread is always working on the lowest
    /// unfinished component (`Files::link_components`). That component finishes without waiting, then the next one
    /// does.
    #[inline]
    fn may_read(&self, own: u32, own_share: u32, file: FileId) -> bool {
        let other = self.component_of(file);
        // Nothing is published for the task's own symbols until it ends, so this read is
        // deterministic.
        if other == own {
            if own_share == WHOLE_COMPONENT {
                return true;
            }
            let share = self.share_of(file);
            // A share only publishes results that don't depend on the order of the queries.
            return share == own_share
                || self.is_share_published[share as usize].load(Ordering::Acquire);
        }
        let level = self.levels.get(other as usize);
        if level.is_none_or(|&level| level >= self.levels[own as usize]) {
            return false;
        }
        if !self.is_published[other as usize].load(Ordering::Acquire) {
            self.wait_until_published(other);
        }
        true
    }

    #[cold]
    #[inline(never)]
    fn wait_until_published(&self, other: u32) {
        let is_published = || self.is_published[other as usize].load(Ordering::Acquire);
        pause_before_sleeping();
        // Recheck under the lock, which `set_published` acquires after its store. Either this
        // thread observes the store, or `set_published` observes `asleep > 0` and notifies.
        let mut asleep = self.asleep.lock();
        *asleep += 1;
        while !is_published() {
            self.has_published.wait_guarded(&mut asleep);
        }
        *asleep -= 1;
    }

    fn set_published(&self, component: u32) {
        self.is_published[component as usize].store(true, Ordering::Release);
        if *self.asleep.lock() > 0 {
            self.has_published.notify_all();
        }
    }
}

/// Candidates for `Files::modules_with_nested_export_collisions`, and the entries of
/// `Files::failed_lookups`.
type FoundByLink<'s> = Guarded<(Vec<Sym>, Vec<FailedLookup<'s>>)>;

/// `Resolved::decls` of each task.
type DeclsToPublish<'s> = Guarded<Vec<Vec<(Sym, &'s [(FileId, Decl)])>>>;

/// True if one of `module`'s export collisions has its duplicate `export *` in another file.
fn is_nested(&(module, links): &(&Sym, &ModuleSymbolLinks)) -> bool {
    let mut collisions = links.export_collisions.iter();
    collisions.any(|it| it.duplicate.0 != module.file)
}

/// Spins briefly. Called before a thread sleeps to wait for a short piece of work on another thread. The spin lasts
/// about as long as waking a sleeping thread. If there's still nothing to do afterwards, the caller sleeps. Spinning
/// longer would take CPU time from the thread it's waiting for, when the process is limited to fewer CPUs than it has
/// threads.
fn pause_before_sleeping() {
    for _ in 0..64 {
        std::hint::spin_loop();
    }
}

/// A link-step task's write buffer. It's dropped at the barrier after the step. What's published
/// from it lives in the arena of the thread that ran the task.
#[derive(Default)]
struct Resolved<'s> {
    alias_links: FxHashMap<Sym, AliasSymbolLinks>,
    symbol_flags: FxHashMap<Sym, SymFlags>,
    /// `alias_links` and `symbol_flags` are drained into these lists when the task ends. See
    /// `Files::resolve_files`.
    alias_links_in_order: Vec<(Sym, AliasSymbolLinks)>,
    symbol_flags_in_order: Vec<(Sym, SymFlags)>,
    module_links: FxHashMap<Sym, ModuleSymbolLinks<'s>>,
    decls: Vec<(Sym, &'s [(FileId, Decl)])>,
    failed_lookups: Vec<FailedLookup<'s>>,
    /// An alias was read while in progress, so the results depend on the order of the queries.
    has_cycles: bool,
}

impl<'s> std::ops::Deref for AliasResolver<'_, 's> {
    type Target = Files<'s>;
    #[inline(always)]
    fn deref(&self) -> &Files<'s> {
        self.files
    }
}

/// `$call` with `$resolver` bound to the implementation of `Resolve` for the phase that `$files` is in.
macro_rules! resolve {
    ($files:expr, $resolver:ident => $call:expr) => {
        if $files.phase == Phase::Linked {
            let $resolver = Linked($files);
            $call
        } else {
            resolve_before_link(|| {
                let $resolver = AliasResolver::new($files, None);
                $call
            })
        }
    };
}

#[cold]
#[inline(never)]
fn resolve_before_link<R>(resolve: impl FnOnce() -> R) -> R {
    resolve()
}

/// How a module is referenced, as input to `canHaveSyntheticDefault`: a resolution mode, or the
/// syntax a plain `import` in a file is emitted as.
pub trait Usage: Copy {
    fn mode(self, files: &Files) -> ResolutionMode;

    /// The file that has the reference, for `Files::module_options`. `None`: the options of the program.
    fn importer(self) -> Option<FileId> {
        None
    }
}

impl Usage for ResolutionMode {
    fn mode(self, _: &Files) -> ResolutionMode {
        self
    }
}

impl Usage for FileId {
    fn mode(self, files: &Files) -> ResolutionMode {
        files.emit_syntax_of_import(self)
    }

    fn importer(self) -> Option<FileId> {
        Some(self)
    }
}

impl Usage for (FileId, ResolutionMode) {
    fn mode(self, _: &Files) -> ResolutionMode {
        self.1
    }

    fn importer(self) -> Option<FileId> {
        Some(self.0)
    }
}

/// `GetJSXRuntimeImport` of `GetJSXImplicitImportBase`.
pub(crate) fn jsx_runtime_of(options: &Options, hir: &File, atoms: &Interner) -> Option<Vec<u8>> {
    if hir.jsx_pragmas.runtime == Some(JsxRuntimePragma::Classic) {
        return None;
    }
    let runtime: &[u8] = if options.jsx == JsxEmit::ReactJsxDev {
        b"jsx-dev-runtime"
    } else {
        b"jsx-runtime"
    };
    if hir.jsx_pragmas.import_source.is_some() {
        return Some([atoms.bytes(hir.jsx_pragmas.import_source), b"/", runtime].concat());
    }
    if !options.jsx_runtime.is_empty() {
        return Some(options.jsx_runtime.clone());
    }
    matches!(
        hir.jsx_pragmas.runtime,
        Some(JsxRuntimePragma::Automatic { .. })
    )
    .then(|| [&options.jsx_import_source[..], b"/", runtime].concat())
}

fn lib_file(options: &Options, lib: &[u8]) -> Vec<u8> {
    lib_file_in(&options.lib_dir, lib)
}

fn lib_file_in(directory: &[u8], lib: &[u8]) -> Vec<u8> {
    if lib.is_empty() {
        return [directory, b"/lib.d.ts"].concat();
    }
    [directory, b"/lib.", lib, b".d.ts"].concat()
}

/// True if `directory` has every file of `Options::libs`. The files they refer to are next to them.
pub fn has_libraries(host: &dyn Host, options: &Options, directory: &[u8]) -> bool {
    let mut files = (options.libs.iter()).map(|lib| lib_file_in(directory, lib_file_stem(lib)));
    files.all(|file| host.is_file(&file))
}

/// `GetLibFileName`: the `N` of the `lib.N.d.ts` that contains the library `lib`, a result of
/// `lib_name`.
fn lib_file_stem(lib: &[u8]) -> &[u8] {
    crate::resolve::LIB_FALLBACKS.get(lib).map_or(lib, |it| *it)
}

/// `GetLibFileName` of the name `reference_text` in a `/// <reference lib>`. An older TypeScript's library directory
/// has a library that moved later (`LIB_FALLBACKS`) under the name itself. Without either file, the name counts as
/// unknown too.
fn referenced_lib(host: &dyn Host, options: &Options, reference_text: &[u8]) -> Option<Vec<u8>> {
    let is_there = |lib: &Vec<u8>| host.is_file(&lib_file(options, lib));
    let lib = get_lib_file_name(reference_text)?;
    let unmoved = || Some(reference_text.to_ascii_lowercase()).filter(is_there);
    Some(lib).filter(is_there).or_else(unmoved)
}

/// `ForEachDynamicImportOrRequireCall`: it looks at each `import` and `require` in the text, and
/// takes the node around it (`GetNodeAtPosition`, which doesn't descend into tokens). So a call is
/// found one more time for each such word in its specifier, or in a comment inside or before it.
fn dynamic_imports<'a>(hir: &'a hir::File) -> Vec<&'a SpecifierUse> {
    let text = &hir.text[..];
    let uses = hir.specifier_uses.iter().filter(|u| u.kind.is_dynamic());
    let mut uses: Vec<&SpecifierUse> = uses.collect();
    uses.shared_sort_by_key(|u| u.pos);
    let words = find_import_or_require(text);
    // From `node.Pos()` to the first child that isn't a token. A call has none before the token
    // after its specifier. In an import type the specifier is in a `LiteralType`.
    let mut ranges: Vec<(usize, usize, &SpecifierUse)> = Vec::new();
    for &(at, end) in &words {
        let open = skip_trivia(text, end);
        if text.get(open) != Some(&b'(') {
            continue;
        }
        let specifier = skip_trivia(text, open + 1);
        let Ok(u) = uses.binary_search_by_key(&(specifier as u32), |u| u.pos) else {
            continue;
        };
        let mut end = open + 1;
        if uses[u].kind.is_call() {
            end = specifier + 1;
            while end < text.len() && text[end] != text[specifier] {
                end += if text[end] == b'\\' { 2 } else { 1 };
            }
            end = skip_trivia(text, end + 1);
        }
        ranges.push((skip_trivia_back(text, at), end, uses[u]));
    }
    let mut found = Vec::new();
    let mut ranges = ranges.iter().peekable();
    for &(at, _) in &words {
        while ranges.next_if(|range| range.1 <= at).is_some() {}
        if let Some(&&(start, _, u)) = ranges.peek()
            && start <= at
        {
            found.push(u);
        }
    }
    found
}

/// `collectModuleReferences`: `IsAmbientModule(node) && (inAmbientModule ||
/// HasSyntacticModifier(node, ModifierFlagsAmbient) || file.IsDeclarationFile)`
fn ambient_module(hir: &hir::File, s: StmtId, is_in_ambient_module: bool) -> Option<ModuleId> {
    let StmtKind::Module(m) = hir[s].kind else {
        return None;
    };
    let is_ambient = is_in_ambient_module
        || hir[m].flags.contains(Flags::AMBIENT)
        || hir.kind == FileKind::Declaration;
    (is_ambient && !matches!(hir[m].name, ModuleName::Ident(_))).then_some(m)
}

/// `collectModuleReferences`: the import and export statements that it visits, in order, each with its start, its end
/// and `inAmbientModule`. It visits the file's statements and, in a script, those of the ambient modules the file
/// declares. It doesn't visit module augmentations or namespaces.
fn module_references(hir: &hir::File) -> Vec<(u32, u32, bool)> {
    let mut references = Vec::with_capacity(hir.imports.len() + hir.exports.len());
    let mut visit = |s: StmtId, is_in_ambient_module: bool| {
        // `IsAnyImportOrReExport`
        let is_import_or_reexport = matches!(
            hir[s].kind,
            StmtKind::Import(_)
                | StmtKind::ImportEquals(_)
                | StmtKind::ExportNamed(_)
                | StmtKind::ExportStar { .. }
        );
        if is_import_or_reexport {
            references.push((hir[s].start, hir[s].loc.end, is_in_ambient_module));
        }
        is_import_or_reexport
    };
    for s in hir.ids(hir.body) {
        if !visit(s, false)
            && let Some(m) = ambient_module(hir, s, false)
            && !hir.is_module_for(hir[m].name)
        {
            for s in hir.ids(hir[m].body) {
                visit(s, true);
            }
        }
    }
    // The one for an `@import` inside a statement comes before that statement.
    if !references.is_sorted() {
        references.shared_sort_unstable();
    }
    references
}

/// True if `u` is one of `file.Imports()` that gets resolved, which a source phase import isn't. `visited`: the
/// `module_references` of the file.
fn is_among_imports(visited: &[(u32, u32, bool)], atoms: &Interner, u: &SpecifierUse) -> bool {
    if u.kind.is_source_phase() {
        return false;
    }
    // `ForEachDynamicImportOrRequireCall` looks at the whole text.
    if u.kind.is_dynamic() {
        return u.spec.is_some();
    }
    let after = visited.partition_point(|statement| statement.0 <= u.pos);
    after.checked_sub(1).is_some_and(|at| {
        let (_, end, is_in_ambient_module) = visited[at];
        // "Relative external module names are not permitted."
        u.pos < end && !(is_in_ambient_module && is_relative(atoms.bytes(u.spec)))
    })
}

/// `file.ModuleAugmentations` (`collectModuleReferences`), as the declarations whose names they are.
fn module_augmentations(hir: &hir::File, atoms: &Interner) -> Vec<ModuleId> {
    let mut augmentations = Vec::new();
    for s in hir.ids(hir.body) {
        let Some(m) = ambient_module(hir, s, false) else {
            continue;
        };
        if hir.is_module_for(hir[m].name) {
            augmentations.push(m);
            continue;
        }
        let nested = hir.ids(hir[m].body);
        let nested = nested.filter_map(|s| ambient_module(hir, s, true));
        augmentations.extend(nested.filter(|&nested| {
            !matches!(hir[nested].name, ModuleName::String(name) if is_relative(atoms.bytes(name)))
        }));
    }
    augmentations
}

/// `file.AmbientModuleNames` (`collectModuleReferences`)
fn ambient_module_names(hir: &hir::File) -> Vec<Atom> {
    if hir.has_module_syntax || hir.modules.is_empty() {
        return Vec::new();
    }
    let statements = hir.ids(hir.body);
    let declared = statements.filter_map(|s| ambient_module(hir, s, false));
    let names = declared.map(|m| match hir[m].name {
        ModuleName::String(name) | ModuleName::Ident(name) => name,
        ModuleName::Global => known::global,
    });
    names.collect()
}

/// True if `mergeModuleAugmentation` merges `symbol`, which a `declare global` or a `declare module
/// "m"` declares. It only does so for `symbol.Declarations[0]`, so that has to be one of
/// `collected`, the `module_augmentations` of the file.
fn merges_module_augmentation(bound: &Bound, collected: &[ModuleId], symbol: SymbolId) -> bool {
    matches!(
        bound.symbol(symbol).decls.first(),
        Some(Decl::Module(first)) if collected.contains(first)
    )
}

/// `resolveLibrary`'s arguments.
struct LibraryName {
    /// `getLibraryNameFromLibFileName`
    name: Vec<u8>,
    /// `getInferredLibraryNameResolveFrom`
    from: Vec<u8>,
}

fn library_name_and_resolve_from(options: &Options, lib: &[u8]) -> LibraryName {
    // `dom.iterable` is `@typescript/lib-dom/iterable`, `es2015.symbol.wellknown` is
    // `@typescript/lib-es2015/symbol-wellknown`.
    let mut name = b"@typescript/lib-".to_vec();
    for (i, part) in strings::split(lib, b".").enumerate() {
        match i {
            0 => {}
            1 => name.push(b'/'),
            _ => name.push(b'-'),
        }
        name.extend_from_slice(part);
    }
    let from = [
        &options.base_dir[..],
        b"/__lib_node_modules_lookup_lib.",
        lib,
        b".d.ts__.ts",
    ]
    .concat();
    LibraryName { name, from }
}

/// `pathForLibFile`: the path `lib.<lib>.d.ts` is read from. The task for it has a `libFile`,
/// replaced or not.
fn lib_path(resolver: &Resolver, options: &Options, lib: &[u8]) -> Vec<u8> {
    // `name != "lib.d.ts"`
    if options.lib_replacement && !lib.is_empty() {
        let LibraryName { name, from } = library_name_and_resolve_from(options, lib);
        // `resolveLibrary`: always resolved the way `require` resolves.
        if let Some(found) = resolver.resolve_module_name(&name, &from, ResolutionMode::Require) {
            return found.file_name.to_vec();
        }
    }
    lib_file(options, lib)
}

/// `pathForLibFile`, as far as `traceResolution` exposes it. The first time it's called for `lib`,
/// the resolution's lookups go through `cache`, and `libResolution.trace` is added to `resolutions`
/// (`pathForLibFileResolutions`), which is sorted by key.
fn trace_path_for_lib_file(
    host: &dyn Host,
    resolver: &Resolver,
    options: &Options,
    lib: &[u8],
    cache: &mut PackageJsonInfoCache,
    resolutions: &mut Vec<(Vec<u8>, Vec<DiagAndArgs>)>,
) {
    // `name != "lib.d.ts"`
    if !options.lib_replacement || lib.is_empty() {
        return;
    }
    let LibraryName { name, from } = library_name_and_resolve_from(options, lib);
    let key = to_path(&from, host.case_sensitivity()).into_owned();
    let Err(at) = resolutions.binary_search_by(|known| known.0.cmp(&key)) else {
        return;
    };
    let tracer = Tracer::default();
    resolver.trace_module_name_resolution(&name, &from, ResolutionMode::Require, &tracer);
    let mut trace = tracer.into_traces();
    cache.get_package_json_infos(host, &mut trace);
    resolutions.insert(at, (key, trace));
}

/// The tasks of `processAllProgramFiles` for the libraries: for each of `Options::libs` its reason,
/// `pathForLibFile`, and the error of `parseTask.load` for the extension of a file that replaces
/// it. Such a file isn't read.
fn lib_tasks(
    host: &dyn Host,
    resolver: &Resolver,
    options: &Options,
) -> impl Iterator<Item = (IncludeReason, Vec<u8>, Option<u32>)> {
    options.libs.iter().map(move |lib| {
        let stem = lib_file_stem(lib);
        let entry = [b"lib.", stem, b".d.ts"].concat();
        let reason = IncludeReason::LibFile(options.specifies_lib.then_some(entry));
        let path = lib_path(resolver, options, stem);
        let error = unsupported_extension_of_lib(host, options, &path);
        (reason, path, error)
    })
}

/// `load_error` for `path`, a result of `lib_path`.
fn unsupported_extension_of_lib(host: &dyn Host, options: &Options, path: &[u8]) -> Option<u32> {
    if !options.lib_replacement {
        return None;
    }
    load_error(host, options, path)
}

/// The first tests of `parseTask.load`: the error code for a file that a task doesn't read. A file with a content
/// mapper's extension needs a mapper that reads it, and any other needs an extension that the program supports.
fn load_error(host: &dyn Host, options: &Options, path: &[u8]) -> Option<u32> {
    if !has_extension(path) {
        return None;
    }
    if options.content_mapper_file_matcher.is_unclaimed(path) {
        return Some(18140);
    }
    unsupported_extension_error(options, path, host.case_sensitivity())
        .filter(|_| host.script_kind(path).is_none())
}

/// `HasExtension`
fn has_extension(path: &[u8]) -> bool {
    let path = path.strip_suffix(b"/").unwrap_or(path);
    for &byte in path.iter().rev() {
        match byte {
            b'.' => return true,
            b'/' => return false,
            _ => {}
        }
    }
    false
}

/// The first test of `getSourceFileFromReference`, which `parseTask.load` repeats: the error code for a file name
/// whose extension isn't supported (`isSupportedExtension` of `GetCanonicalFileName`). JavaScript needs `allowJs`, JSON
/// needs `resolveJsonModule`. `None` for a name without an extension.
fn unsupported_extension_error(
    options: &Options,
    path: &[u8],
    case_sensitivity: CaseSensitivity,
) -> Option<u32> {
    if !has_extension(path) {
        return None;
    }
    if case_sensitivity == CaseSensitivity::Sensitive {
        return unsupported_extension_error_of_canonical_name(options, path);
    }
    let mut buffer = path_buffer_pool::get();
    let canonical_file_name = to_path_in(path, CaseSensitivity::Insensitive, &mut buffer[..]);
    unsupported_extension_error_of_canonical_name(options, &canonical_file_name)
}

fn unsupported_extension_error_of_canonical_name(
    options: &Options,
    canonical_file_name: &[u8],
) -> Option<u32> {
    if has_ts_implementation_extension(canonical_file_name) {
        return None;
    }
    let options = options.config_for_source(canonical_file_name);
    let is_supported = options.allow_js && is_javascript(canonical_file_name)
        || options.resolve_json_module && canonical_file_name.ends_with(b".json")
        || content_mapper::has_extension_of(&options.content_mappers, canonical_file_name);
    if is_supported {
        return None;
    }
    Some(match is_javascript(canonical_file_name) {
        true => 6504,
        false => 6054,
    })
}

/// The full diagnostic for the error `code` that `referenced_file` returns for the file at `path`.
fn reference_problem(options: &Options, code: u32, path: &[u8]) -> Problem {
    let file_name = displayed_path(path);
    if matches!(code, 6504 | 6053 | 5116 | 18140) {
        return Problem::new(code, &[&file_name], ConfigLocation::Nowhere);
    }
    let extensions = quoted_supported_extensions(options);
    Problem::new(code, &[&file_name, &extensions], ConfigLocation::Nowhere)
}

/// `supportedExtensions` as 6054 and 6231 list them: TypeScript's own, then those of the content mappers.
pub(crate) fn quoted_supported_extensions(options: &Options) -> Vec<u8> {
    let mut extensions = supported_extensions(options).concat();
    extensions.extend(content_mapper::extensions_of(&options.content_mappers));
    [b"'", &extensions.join(&b"', '"[..])[..], b"'"].concat()
}

/// `resolveTripleslashPathReference`: the path that the `/// <reference path>` with the value
/// `reference_text` in the file at `from` refers to. `NormalizePath` keeps a separator at the end.
pub(crate) fn referenced_path(reference_text: &[u8], from: &[u8]) -> Vec<u8> {
    let mut path = join(parent_directory(from), reference_text);
    if has_trailing_directory_separator(reference_text) && !path.ends_with(b"/") {
        path.push(b'/');
    }
    path
}

/// `resolveTripleslashPathReference`: the file that a `/// <reference path>` in `from` resolves to,
/// where `name` is the referenced path; or else the error reported for it.
fn referenced_file(
    host: &dyn Host,
    options: &Options,
    name: &[u8],
    from: &[u8],
) -> Result<Vec<u8>, u32> {
    if is_refused_network_path(&displayed_path(name), &displayed_path(from)) {
        return Err(5116);
    }
    let found = source_file_from_reference(host, options, name)?;
    match is_same_path(&found, from, host.case_sensitivity()) {
        true => Err(1006),
        false => Ok(found),
    }
}

/// `getSourceFileFromReference`, after its test for a network path: the file at `name`, which may lack an extension, or
/// else the error.
fn source_file_from_reference(
    host: &dyn Host,
    options: &Options,
    name: &[u8],
) -> Result<Vec<u8>, u32> {
    let allow_non_ts_extensions = || host.script_kind(name).is_some();
    let case_sensitivity = host.case_sensitivity();
    // With an extension, it's that exact file or nothing.
    if has_extension(name) {
        if let Some(code) = unsupported_extension_error(options, name, case_sensitivity)
            && !allow_non_ts_extensions()
        {
            return Err(code);
        }
        if !host.is_file(name) {
            return Err(6053);
        }
        return Ok(name.to_vec());
    }
    if allow_non_ts_extensions() {
        return match host.is_file(name) {
            true => Ok(name.to_vec()),
            false => Err(6053),
        };
    }
    supported_extensions(options)[0]
        .iter()
        .map(|e| [name, &e[..]].concat())
        .find(|c| host.is_file(c))
        .ok_or(6231)
}

/// `UsesWildcardTypes`
fn uses_wildcard_types(options: &Options) -> bool {
    (options.types.iter().flatten()).any(|it| it == b"*")
}

/// The `N` of each `/// <reference lib="N" />` in the file at `path`.
pub fn libs_referenced_by(host: &dyn Host, path: &[u8]) -> Vec<Vec<u8>> {
    let Some(text) = host.read(path) else {
        return Vec::new();
    };
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let hir = host.parse(
        session.arena(),
        path,
        &text,
        &atoms,
        ParseOptions::default(),
    );
    let libs = (hir.references.iter()).filter(|it| it.0 == ReferenceKind::Lib);
    libs.map(|it| crate::resolve::lib_name(atoms.bytes(it.1)))
        .collect()
}

/// `GetAutomaticTypeDirectiveNames`: the entries of `compilerOptions.types`. A `*` in it represents
/// every package under the type roots.
fn automatic_type_directives(
    host: &dyn Host,
    resolver: &Resolver,
    options: &Options,
) -> Vec<Vec<u8>> {
    // Since TypeScript 6.0 nothing under `node_modules/@types` is included unless something
    // requests it.
    let Some(types) = &options.types else {
        return Vec::new();
    };
    if !uses_wildcard_types(options) {
        return types.clone();
    }
    let mut packages = Vec::new();
    for root in options.effective_type_roots() {
        let mut names = host.list_dir(&root);
        names.shared_sort_unstable();
        for name in names {
            if !host.is_dir(&inside(&root, &name)) {
                continue;
            }
            // `CombinePaths(root, normalized)`: a name can be a root (`c:`) or have a `\`.
            let dir = join(&root, &name);
            // `Typings.Null`: `"typings": null` is how a package declares that it isn't needed.
            // `Null` stays set whatever value follows for the same name.
            let is_not_needed_package = resolver.package_json(&dir).is_some_and(|fields| {
                let mut fields = fields.as_object().unwrap_or_default().iter();
                fields.any(|field| field.0 == b"typings" && field.1 == Json::Null)
            });
            let normalized = join(b"/", &name);
            let base_file_name = get_base_file_name(typescript_path(&normalized));
            if !is_not_needed_package && !base_file_name.starts_with(b".") {
                packages.push(base_file_name.to_vec());
            }
        }
    }
    let mut all: Vec<Vec<u8>> = Vec::new();
    for name in types {
        let names = if name == b"*" {
            packages.as_slice()
        } else {
            std::slice::from_ref(name)
        };
        for name in names {
            if !all.contains(name) {
                all.push(name.clone());
            }
        }
    }
    all
}

/// `GetPathComponents` of an absolute path: the root, then the names. The root is empty, or a
/// drive: `/c:/a` is `c:/a` to TypeScript.
fn components_of_path(path: &[u8]) -> Vec<&[u8]> {
    let mut parts: Vec<&[u8]> = strings::split(path, b"/")
        .filter(|part| !part.is_empty())
        .collect();
    let starts_with_drive = parts
        .first()
        .is_some_and(|first| matches!(first, [letter, b':'] if letter.is_ascii_alphabetic()));
    if !starts_with_drive {
        parts.insert(0, b"");
    }
    parts
}

/// `computeCommonSourceDirectoryOfFilenames`. `None`: the files have nothing in common, not even the drive.
fn common_directory_of(
    files: &[&[u8]],
    current_directory: &[u8],
    case_sensitivity: CaseSensitivity,
) -> Option<Vec<u8>> {
    fn directory(file: &[u8]) -> Vec<&[u8]> {
        let mut parts = components_of_path(file);
        parts.pop();
        parts
    }
    // "Can happen when all input files are .d.ts files"
    let Some((first, rest)) = files.split_first() else {
        return Some(current_directory.to_vec());
    };
    let mut common = directory(first);
    for file in rest {
        let parts = directory(file);
        let shared = common
            .iter()
            .zip(&parts)
            .take_while(|(a, b)| is_same_path(a, b, case_sensitivity))
            .count();
        if shared == 0 {
            return None;
        }
        common.truncate(shared);
    }
    Some(join(b"/", &common.join(&b"/"[..])))
}

/// `FileIncludeReason`
enum IncludeReason {
    /// `fileIncludeKindRootFile`: the index in `FileNames()`.
    RootFile(usize),
    /// `fileIncludeKindLibFile`: the entry of `lib`. `None`: it is the default library.
    LibFile(Option<Vec<u8>>),
    /// `fileIncludeKindAutomaticTypeDirectiveFile`: `typeReference` and `packageId.String()`.
    AutomaticTypeDirectiveFile(Vec<u8>, Option<Vec<u8>>),
    /// The kinds for which `isReferencedFile` is true.
    Reference(Reference),
    /// `fileIncludeKindContentMapperSupplemental`: `canonicalSourceFile`.
    ContentMapperSupplemental(FileId),
}

/// `referenceFileLocation`
struct Reference {
    target: FileId,
    /// The code of the message, in its variant without a package id. `fileIncludeKindImport`: 1393,
    /// 1395 for the helpers, 1397 for the JSX runtime. `fileIncludeKindReferenceFile`: 1400.
    /// `fileIncludeKindTypeReferenceDirective`: 1402. `fileIncludeKindLibReferenceDirective`: 1405.
    code: u32,
    from: FileId,
    start: u32,
    end: u32,
    /// `packageId.String()`
    package_id: Option<Vec<u8>>,
    /// `normalizedFilePath` of the task that `parseTask.redirect` has redirected to `target`.
    redirected_from: Option<Vec<u8>>,
}

impl Reference {
    /// `isSynthetic`
    fn is_synthetic(&self) -> bool {
        matches!(self.code, 1395 | 1397)
    }
}

/// One visit of `collectFiles` to a file.
struct Visit {
    reason: IncludeReason,
    /// `task.normalizedFilePath`
    name: Vec<u8>,
    /// How many visits came before it.
    order: usize,
}

impl Visit {
    /// `isReferencedFile`
    fn is_reference(&self) -> bool {
        matches!(self.reason, IncludeReason::Reference(_))
    }

    /// The location to report it at, if it has one.
    fn location(&self) -> Option<(FileId, u32, u32)> {
        match &self.reason {
            IncludeReason::Reference(it) if !it.is_synthetic() => Some((it.from, it.start, it.end)),
            _ => None,
        }
    }
}

/// How many times `ForEachDynamicImportOrRequireCall` adds the specifier `u` of a call to
/// `file.Imports()`: once for each `import` and `require` in the text at which `GetNodeAtPosition`
/// finds the call. A token isn't a node to it (`KindFirstNode`), so that covers the call's own
/// tokens, including the specifier, and the comments before and between them.
fn times_among_imports(hir: &File, calls: &ExprsByKind, text: &[u8], u: &SpecifierUse) -> usize {
    let is_match =
        |args: IdList<ExprId>| hir.ids(args).next().is_some_and(|it| hir[it].pos == u.pos);
    let calls_of_kind = match u.kind {
        SpecifierKind::ImportCall => calls.of(ExprTag::ImportCall),
        _ => calls.of(ExprTag::Call),
    };
    let found = calls_of_kind.iter().find_map(|&e| match hir[e].kind {
        ExprKind::ImportCall { args, .. } if is_match(args) => Some((e, args)),
        ExprKind::Call(call) if is_match(hir[call].args) => Some((e, hir[call].args)),
        _ => None,
    });
    let Some((call, args)) = found else {
        return 1;
    };
    let spans = Spans::of(hir);
    // `Loc`
    let range = |e: ExprId| {
        (
            skip_trivia_back(text, start_of(hir, e) as usize),
            spans.expr(e),
        )
    };
    let is_token = |e: &ExprId| {
        use ExprKind::*;
        !is_parenthesized(hir, *e)
            && matches!(
                hir[*e].kind,
                Missing
                    | Ident(_)
                    | PrivateIdentifier(_)
                    | This
                    | Super
                    | Null
                    | True
                    | False
                    | Number(_)
                    | String(_)
                    | BigInt(_)
                    | Regex { .. }
            )
    };
    let (mut at, end) = range(call);
    let mut times = 0;
    // In JavaScript the `/** */` before a statement are nodes of it (`includeJSDoc`).
    let start = start_of(hir, call);
    let is_first = |s: &Stmt| matches!(s.kind, StmtKind::Expr(e) if start_of(hir, e) == start);
    if hir.is_js() && hir.stmts.iter().any(is_first) {
        times += count_after_jsdoc(&text[at..start as usize]);
        at = start as usize;
    }
    for (from, to) in hir.ids(args).filter(|e| !is_token(e)).map(range) {
        times += find_import_or_require(&text[at..from.max(at)]).len();
        at = to.max(at);
    }
    (times + find_import_or_require(&text[at..end.max(at)]).len()).max(1)
}

/// Counts `find_import_or_require` in `trivia`, after the last `/** */` in it. `withJSDoc`: a `JSDoc`
/// begins where the one before it ends, and the first one where its host begins.
fn count_after_jsdoc(trivia: &[u8]) -> usize {
    // `isShebangTrivia`
    let mut at = match trivia.starts_with(b"#!") {
        true => strings::index_of_any(trivia, b"\n\r").unwrap_or(trivia.len()),
        false => 0,
    };
    let mut end_of_jsdoc = 0;
    while let Some(next) = strings::index_of_char_usize(&trivia[at..], b'/') {
        at += next;
        let rest = &trivia[at..];
        let end = match rest.get(1) {
            Some(b'/') => strings::index_of_any(rest, b"\n\r").unwrap_or(rest.len()),
            _ => {
                strings::index_of(&rest[2.min(rest.len())..], b"*/").map_or(rest.len(), |it| it + 4)
            }
        };
        at += end.max(1);
        // `/**/` isn't a JSDoc comment.
        if rest.starts_with(b"/**") && end > 4 {
            end_of_jsdoc = at;
        }
    }
    find_import_or_require(&trivia[end_of_jsdoc..]).len()
}

/// The matches of `findImportOrRequire` in `text`: the start and end of each word.
fn find_import_or_require(text: &[u8]) -> Vec<(usize, usize)> {
    let mut words: Vec<(usize, usize)> = Vec::new();
    let mut index = 0;
    while let Some(at) = strings::index_of_any(&text[index..], b"ir").map(|at| index + at) {
        let word: &[u8] = if text[at] == b'i' {
            b"import"
        } else {
            b"require"
        };
        index = if text[at..].starts_with(word) {
            words.push((at, at + word.len()));
            at + word.len()
        } else {
            at + 1
        };
    }
    words
}

/// The end of the string literal that starts at `start`.
fn end_of_string_literal(text: &[u8], start: u32) -> u32 {
    let Some(&quote) = text.get(start as usize) else {
        return start;
    };
    let mut at = start as usize + 1;
    while let Some(&c) = text.get(at) {
        at += 1;
        match c {
            b'\\' => at += 1,
            b'\n' => return at as u32 - 1,
            _ if c == quote => break,
            _ => {}
        }
    }
    at.min(text.len()) as u32
}

/// `getModeForUsageLocation`. `default_mode`: that of the file that contains the use.
pub(crate) fn mode_for_usage_location(
    options: &Options,
    default_mode: ResolutionMode,
    u: &SpecifierUse,
) -> ResolutionMode {
    match u.kind {
        _ if u.mode != ResolutionMode::None => u.mode,
        _ if !options.import_syntax_affects_module_resolution() => ResolutionMode::None,
        // `getEmitSyntaxForUsageLocationWorker`: the argument of `require()` is resolved as
        // CommonJS, whatever the file is emitted as.
        SpecifierKind::Require | SpecifierKind::RequireCall => ResolutionMode::Require,
        SpecifierKind::ImportCall => options.import_call_mode(default_mode),
        _ => default_mode,
    }
}

/// `GetImpliedNodeFormatForEmitWorker` over `loadSourceFileMetaData`: the format the file at `path`
/// is emitted as under `module: emit_module_kind`, if its name or its package determines that. The
/// meta data depend on the options of the program, which are those of `resolver`. The module kind
/// is that of the project the file belongs to (`getCompilerOptionsForFile`).
fn implied_node_format_for_emit(
    resolver: &Resolver,
    path: &[u8],
    is_lib: bool,
    emit_module_kind: ModuleKind,
) -> ResolutionMode {
    let by_extension = format_by_extension(path);
    // `parseTask.load`: `SourceFileMetaData{ImpliedNodeFormat: ResolutionModeCommonJS}`
    if is_lib {
        return if emit_module_kind.is_node() || by_extension == ResolutionMode::Require {
            ResolutionMode::Require
        } else {
            ResolutionMode::None
        };
    }
    if by_extension != ResolutionMode::None
        || !file_extension_is_one_of(path, &[b".ts", b".tsx", b".js", b".jsx"])
    {
        return by_extension;
    }
    // `PackageJsonType`
    let package_json_type =
        if resolver.options().resolves_like_node() || strings::contains(path, b"/node_modules/") {
            resolver.package_type(path)
        } else {
            ResolutionMode::None
        };
    if emit_module_kind.is_node() && package_json_type != ResolutionMode::Import {
        return ResolutionMode::Require;
    }
    package_json_type
}

/// `ResolvedModule.Extension`, as far as `GetResolutionDiagnostic` distinguishes extensions.
#[derive(Copy, Clone)]
enum Extension {
    /// `.ts`, `.mts`, `.cts`, and the declaration files of these.
    Ts,
    Tsx,
    Jsx,
    /// `.js`, `.mjs`, `.cjs`
    Js,
    Json,
    /// `.d.css.ts` and the like.
    Arbitrary,
}

impl Extension {
    fn of(host: &dyn Host, resolved: &ResolvedModule) -> Extension {
        let found = resolved.file_name;
        if is_javascript_file(host, found) {
            match found.ends_with(b".jsx") {
                true => Extension::Jsx,
                false => Extension::Js,
            }
        } else if resolved.has_arbitrary_extension {
            Extension::Arbitrary
        } else if found.ends_with(b".tsx") && !resolved.is_project_reference_redirect {
            Extension::Tsx
        } else if found.ends_with(b".json") {
            Extension::Json
        } else {
            Extension::Ts
        }
    }
}

/// `GetResolutionDiagnostic`: the code of the message. `file`: the importing file.
fn get_resolution_diagnostic(options: &Options, extension: Extension, file: &File) -> Option<u32> {
    let need_jsx = || (options.jsx == JsxEmit::None).then_some(6142);
    let need_allow_js = || {
        let is_allowed = options.allow_js || !options.specifies_no_implicit_any;
        (!is_allowed).then_some(7016)
    };
    let need_resolve_json_module = || (!options.resolve_json_module).then_some(7042);
    let need_allow_arbitrary_extensions = || {
        let is_declaration_file = file.kind == FileKind::Declaration;
        (!is_declaration_file && !options.allow_arbitrary_extensions).then_some(6263)
    };
    match extension {
        Extension::Ts => None,
        Extension::Tsx => need_jsx(),
        Extension::Jsx => need_jsx().or_else(need_allow_js),
        Extension::Js => need_allow_js(),
        Extension::Json => need_resolve_json_module(),
        Extension::Arbitrary => need_allow_arbitrary_extensions(),
    }
}

/// `resolveImportsAndModuleAugmentations`: with `importHelpers`, a file that can be emitted with
/// helpers imports `tslib`.
fn imports_helpers(options: &Options, hir: &File) -> bool {
    // A JSON file is bound as a module, and has no `ExternalModuleIndicator`.
    let is_external_module = hir.has_module_syntax && hir.kind != FileKind::Json;
    options.import_helpers
        && (hir.is_js()
            || hir.kind != FileKind::Declaration
                && (options.isolated_modules || is_external_module))
}

/// `addRootFileTask`: the file that's read for the root file `root`, or else the error. `Ok(None)`:
/// a declaration file that hasn't been built.
fn root_file_name(host: &dyn Host, options: &Options, root: &[u8]) -> Result<Option<Vec<u8>>, u32> {
    // A name on the command line is relative to the current directory, one in the configuration file to that file.
    let is_refused =
        |base: &[u8]| is_refused_network_path(&displayed_path(root), &displayed_path(base));
    if is_refused(&options.current_directory) && is_refused(&options.base_dir) {
        return Err(5116);
    }
    let found = source_file_from_reference(host, options, root)?;
    Ok(match options.parse_file_redirect(&found) {
        Some(output) => host.is_file(output).then(|| output.to_vec()),
        // `parseTask.load`: the task finds that no content mapper reads the file.
        None if options.content_mapper_file_matcher.is_unclaimed(&found) => return Err(18140),
        None => Some(found),
    })
}

/// `GetNormalizedAbsolutePathWithoutRoot`. `c:/a` is `/c:/a` here.
fn without_root(path: &[u8]) -> &[u8] {
    match path {
        [b'/', drive, b':', rest @ ..] if drive.is_ascii_alphabetic() => rest,
        _ => path,
    }
}

/// The parts of a program that the `includeProcessor` reads.
struct Included<'a, 's> {
    host: &'a dyn Host,
    options: &'a Options,
    atoms: &'a Interner<'s>,
    modules: &'a [ModuleCell<'s>],
    by_path: &'a ByPath<'s>,
    /// The names of the root files.
    roots: &'a [Vec<u8>],
    /// The files of `rootTasks`: the libraries up to `libs_end`, the root files up to `roots_end`,
    /// then what the automatic type directives resolve to.
    starts: &'a [FileId],
    libs_end: usize,
    roots_end: usize,
    /// For each of those root files, its index in `roots`.
    root_of_start: &'a [u32],
    /// The keys of `redirectAndFileFormat` that `createDiagnosticExplainingFile` has stored: a file
    /// name for each path.
    explained_in_diagnostics: std::cell::RefCell<Vec<Vec<u8>>>,
    /// The span of each entry of `files` and of `include` in the configuration file, which is
    /// parsed once for all of them. `None`: it can't be parsed.
    top_elements_in_configuration: std::cell::OnceCell<Option<[TopElements; 2]>>,
    /// `getMatchedFileSpec` for every path at once: maps a path to the first of
    /// `Options::file_specs` that has it.
    file_spec_by_path: std::cell::OnceCell<FxHashMap<Cow<'a, [u8]>, &'a [u8]>>,
}

type TopElements = FxHashMap<Vec<u8>, (u32, u32)>;

/// A problem with the inclusion of a file, and where it's reported if that's in a file.
type Explanation = (Option<(FileId, u32, u32)>, Problem);

/// The position of `Included::visits` in a file: the file, how many of its edges have been
/// followed, and its remaining references, if it refers to a file in `is_requested`.
type Frame = (
    FileId,
    usize,
    Option<std::vec::IntoIter<(Reference, Vec<u8>)>>,
);

impl<'s> Included<'_, 's> {
    /// `referenceFileLocation` of each reference in `file` to a file of the program, with
    /// `task.normalizedFilePath`, in the order of `parseTask.subTasks`. Only a reference to a file
    /// in `is_requested` gets its package id.
    fn references_in<'r>(
        &self,
        (program_resolver, project_resolvers): (&Resolver<'r>, &ProjectResolvers<'r>),
        file: FileId,
        is_requested: &[bool],
    ) -> Vec<(Reference, Vec<u8>)>
    where
        's: 'r,
    {
        let &Included {
            host,
            options: program_options,
            atoms,
            by_path,
            ..
        } = self;
        let module = &self.modules[file.idx()];
        let hir = &module.trees().hir;
        let text: &[u8] = &hir.text;
        let (resolver, from) =
            code_types::resolver_of_governed_module(project_resolvers, program_resolver, module);
        let options = resolver.options();
        let mut references = Vec::new();
        let mut refer = |name: Vec<u8>,
                         code: u32,
                         (start, end),
                         package_id: Option<Vec<u8>>,
                         redirected_from: Option<Vec<u8>>| {
            if let Some(target) = by_path.get(&name) {
                let reference = Reference {
                    target,
                    code,
                    from: file,
                    start,
                    end,
                    package_id,
                    redirected_from,
                };
                references.push((reference, name));
            }
        };
        // They are processed by kind: paths, then types, then libraries.
        for current_kind in [
            ReferenceKind::Path,
            ReferenceKind::Types,
            ReferenceKind::Lib,
        ] {
            for &(kind, value, pos, mode) in hir.references.iter() {
                // `noResolve`: only library references are still processed.
                if kind != current_kind || program_options.no_resolve && kind != ReferenceKind::Lib
                {
                    continue;
                }
                let value = atoms.bytes(value);
                let end = pos + value.len() as u32;
                let mut redirected_from = None;
                let (name, code) = match kind {
                    ReferenceKind::Path => {
                        let reference_path = referenced_path(value, module.file_name());
                        let found = referenced_file(
                            host,
                            program_options,
                            &reference_path,
                            module.file_name(),
                        )
                        .ok();
                        let found =
                            found.and_then(|it| match program_options.parse_file_redirect(&it) {
                                Some(output) => {
                                    redirected_from = Some(it);
                                    host.is_file(output).then(|| output.to_vec())
                                }
                                None => Some(it),
                            });
                        (found, 1400)
                    }
                    ReferenceKind::Types => {
                        // `getModeForTypeReferenceDirectiveInFile`
                        let mode = match mode {
                            ResolutionMode::None => module.implied_format,
                            mode => mode,
                        };
                        let found = resolver.resolve_type_reference_and_id(value, from, mode, None);
                        (found.map(|it| it.0), 1402)
                    }
                    ReferenceKind::Lib if program_options.no_lib => (None, 1405),
                    ReferenceKind::Lib => {
                        let lib = referenced_lib(host, program_options, value);
                        let found =
                            lib.map(|lib| lib_path(program_resolver, program_options, &lib));
                        (found, 1405)
                    }
                };
                // `getReferencedLocation`: only that of an import has a `packageId`.
                if let Some(name) = name {
                    refer(name, code, (pos, end), None, redirected_from);
                }
            }
        }
        // `resolveImportsAndModuleAugmentations`: the synthetic imports come first.
        let mut specifiers: Vec<(Atom, ResolutionMode, u32, u32, u32)> = Vec::new();
        if imports_helpers(options, hir) {
            specifiers.push((known::tslib, module.default_mode, 1395, 0, 0));
        }
        if crate::resolve::imports_jsx_runtime(module.language_file_name())
            && let Some(runtime) = jsx_runtime_of(options, hir, atoms)
        {
            specifiers.push((atoms.intern(&runtime), module.default_mode, 1397, 0, 0));
        }
        // `file.Imports()`: the specifiers of statements, then those of `import()`, the call and the type.
        let mut uses = hir.specifier_uses.to_vec();
        let visited = module_references(hir);
        uses.retain(|u| is_among_imports(&visited, atoms, u));
        uses.shared_sort_by_key(|u| (u.kind.is_dynamic(), u.pos));
        let calls = (uses.iter().any(|u| u.kind.is_call())).then(|| ExprsByKind::new(hir));
        for u in &uses {
            let mode = mode_for_usage_location(options, module.default_mode, u);
            let end = end_of_string_literal(text, u.pos);
            let times = calls.as_ref().filter(|_| u.kind.is_call());
            let times = times.map_or(1, |calls| times_among_imports(hir, calls, text, u));
            specifiers.extend(std::iter::repeat_n((u.spec, mode, 1393, u.pos, end), times));
        }
        for (spec, mode, code, start, end) in specifiers {
            let Some(&target) = module.imports.get(&(spec, mode)) else {
                continue;
            };
            // It may have no edge.
            if module.build_output_imports.contains(&(spec, mode)) {
                continue;
            }
            // Use the file's own name unless the target is in `is_requested`.
            let requested_resolution = is_requested[target.idx()].then(|| {
                resolver.resolve_module_name_with_package_id(atoms.bytes(spec), from, mode)
            });
            match requested_resolution.flatten() {
                Some((found, id)) => {
                    // The reason belongs to `redirectedParseTask`.
                    let redirect = program_options.parse_file_redirect(found.file_name);
                    let name = redirect.unwrap_or(found.file_name).to_vec();
                    let redirected_from = redirect.map(|_| found.file_name.to_vec());
                    refer(name, code, (start, end), id, redirected_from);
                }
                None => {
                    let name = self.modules[target.idx()].file_name().to_vec();
                    refer(name, code, (start, end), None, None);
                }
            }
        }
        references
    }

    /// `fileIncludeReasons` of the files in `is_requested`, indexed by file. `collectFiles` adds a task's
    /// reason every time it reaches the task, even if it has already visited the file. Both lists
    /// have one more entry after the files, for the root files that aren't found, which have a task
    /// too.
    fn visits<'r>(&self, resolver: &Resolver<'r>, is_requested: &[bool]) -> Vec<Vec<Visit>>
    where
        's: 'r,
    {
        self.visits_from(resolver, is_requested, None)
    }

    /// `visits`. `is_walked_from`: the only files whose `rootTasks` count, listed like `is_requested`. `None`: all do.
    fn visits_from<'r>(
        &self,
        resolver: &Resolver<'r>,
        is_requested: &[bool],
        is_walked_from: Option<&[bool]>,
    ) -> Vec<Vec<Visit>>
    where
        's: 'r,
    {
        let project_resolvers = ProjectResolvers::new();
        let &Included {
            host,
            options,
            modules,
            starts,
            ..
        } = self;
        let no_file = FileId(modules.len() as u32);
        let mut visits: Vec<Vec<Visit>> = (0..=modules.len()).map(|_| Vec::new()).collect();
        let mut order = 0;
        let mut visit = |file: FileId, reason: IncludeReason, name: Vec<u8>| {
            visits[file.idx()].push(Visit {
                reason,
                name,
                order,
            });
            order += 1;
        };
        // `rootTasks`: the root files, the libraries, what the automatic type directives resolve to.
        let (libs, rest) = starts.split_at(self.libs_end);
        let (roots, automatic) = rest.split_at(self.roots_end - self.libs_end);
        let mut tasks: Vec<(FileId, Option<(IncludeReason, Vec<u8>)>)> = Vec::new();
        let mut found = roots.iter().zip(self.root_of_start).peekable();
        for (index, root) in self.roots.iter().enumerate() {
            let start = found.next_if(|it| *it.1 as usize == index).map(|it| *it.0);
            let name = match start {
                Some(start) if !is_requested[start.idx()] => None,
                Some(_) => root_file_name(host, options, root).ok().flatten(),
                None if !is_requested[no_file.idx()] => continue,
                None => root_file_name(host, options, root)
                    .is_err()
                    .then(|| root.clone()),
            };
            let reason = name.map(|name| (IncludeReason::RootFile(index), name));
            tasks.push((start.unwrap_or(no_file), reason));
        }
        let read = lib_tasks(host, resolver, options).filter(|task| task.2.is_none());
        for (&start, (reason, name, _)) in libs.iter().zip(read) {
            tasks.push((start, is_requested[start.idx()].then_some((reason, name))));
        }
        if automatic.iter().any(|start| is_requested[start.idx()]) {
            // `addAutomaticTypeDirectiveTasks`
            let from = inside(&options.base_dir, INFERRED_TYPES_CONTAINING_FILE);
            let found = (automatic_type_directives(host, resolver, options).into_iter())
                .filter_map(|name| {
                    let mode = ResolutionMode::None;
                    let found = resolver.resolve_type_reference_and_id(&name, &from, mode, None);
                    found.map(|(path, _, id)| {
                        let id = id.map(PackageId::to_bytes);
                        (IncludeReason::AutomaticTypeDirectiveFile(name, id), path)
                    })
                });
            // Behind them: what the `types` of the governing projects of a build resolve to.
            tasks.extend(
                automatic
                    .iter()
                    .copied()
                    .zip(found.map(Some).chain(std::iter::repeat_with(|| None))),
            );
        } else {
            tasks.extend(automatic.iter().map(|&start| (start, None)));
        }
        let refers_to_requested =
            |file: FileId| (modules[file.idx()].edges.iter()).any(|edge| is_requested[edge.idx()]);
        let mut seen = vec![false; modules.len()];
        for (first, reason) in tasks {
            if is_walked_from.is_some_and(|is_walked_from| !is_walked_from[first.idx()]) {
                continue;
            }
            if let Some((reason, name)) = reason.filter(|_| is_requested[first.idx()]) {
                visit(first, reason, name);
            }
            if first == no_file {
                continue;
            }
            let frame = |file: FileId| -> Frame {
                let resolvers = (resolver, &project_resolvers);
                let references = || {
                    self.references_in(resolvers, file, is_requested)
                        .into_iter()
                };
                (file, 0, refers_to_requested(file).then(references))
            };
            let mut stack: Vec<Frame> = Vec::new();
            if !std::mem::replace(&mut seen[first.idx()], true) {
                stack.push(frame(first));
            }
            while let Some(top) = stack.last_mut() {
                let edges = modules[top.0.idx()].edges;
                let edge = edges.get(top.1).copied();
                // `subTasks` has a task for each reference. The reason of one that repeats an earlier
                // reference of the file is added when the traversal gets to it.
                while let Some(references) = &mut top.2
                    && let Some((next, _)) = references.as_slice().first()
                {
                    let is_repeated = edges[..top.1].contains(&next.target);
                    if !is_repeated && Some(next.target) != edge {
                        break;
                    }
                    if let Some((reference, name)) = references.next()
                        && is_requested[reference.target.idx()]
                    {
                        visit(reference.target, IncludeReason::Reference(reference), name);
                    }
                    if !is_repeated {
                        break;
                    }
                }
                let Some(edge) = edge else {
                    stack.pop();
                    continue;
                };
                top.1 += 1;
                let target = &modules[edge.idx()];
                if is_requested[edge.idx()]
                    && (target.content_mapped).is_some_and(|it| it.canonical_file_name.is_some())
                {
                    let reason = IncludeReason::ContentMapperSupplemental(top.0);
                    visit(edge, reason, target.file_name().to_vec());
                }
                if !std::mem::replace(&mut seen[edge.idx()], true) {
                    stack.push(frame(edge));
                }
            }
        }
        visits
    }

    /// `GetEmitScriptTarget().String()`
    fn emit_script_target(&self) -> Vec<u8> {
        let target = match self.options.target {
            ScriptTarget::None => ScriptTarget::ES2026,
            target => target,
        };
        let mut name = Vec::new();
        let _ = write!(name, "{target:?}");
        name
    }

    /// `computeDiagnostic`: the code and the arguments of the message for a reason.
    fn reason_message(&self, visit: &Visit, to_file_name: ToFileName<'_>) -> (u32, Vec<Vec<u8>>) {
        let options = self.options;
        let uses_wildcard = uses_wildcard_types(options);
        let with_id = |code: u32, mut args: Vec<Vec<u8>>, id: Option<&Vec<u8>>| {
            args.extend(id.cloned());
            (code + u32::from(id.is_some()), args)
        };
        match &visit.reason {
            &IncludeReason::RootFile(index) => {
                root_file_reason(self, &self.roots[index], to_file_name)
            }
            IncludeReason::LibFile(Some(entry)) => (1422, vec![entry.clone()]),
            IncludeReason::LibFile(None) => (1425, vec![self.emit_script_target()]),
            IncludeReason::AutomaticTypeDirectiveFile(name, id) => {
                let code = if uses_wildcard { 1420 } else { 1417 };
                with_id(code, vec![name.clone()], id.as_ref())
            }
            IncludeReason::Reference(it) => {
                let from = &self.modules[it.from.idx()];
                let hir = &from.trees().hir;
                // `referenceFileLocation.text`
                let location_text = match it.code {
                    1395 => b"\"tslib\"".to_vec(),
                    1397 => {
                        let runtime = jsx_runtime_of(options, hir, self.atoms);
                        [&b"\""[..], &runtime.unwrap_or_default(), b"\""].concat()
                    }
                    _ => (hir.text.get(it.start as usize..it.end as usize))
                        .unwrap_or_default()
                        .to_vec(),
                };
                with_id(
                    it.code,
                    vec![location_text, to_file_name(from.file_name())],
                    it.package_id.as_ref(),
                )
            }
            &IncludeReason::ContentMapperSupplemental(canonical) => {
                let canonical = self.modules[canonical.idx()].file_name();
                (18097, vec![to_file_name(canonical)])
            }
        }
    }

    /// `getMatchedFileSpec`: the first entry of `files` that refers to the file at `path`, as
    /// written. Its callers treat `""` as no match.
    fn matched_file_spec(&self, path: &[u8]) -> Option<&[u8]> {
        let case_sensitivity = self.host.case_sensitivity();
        let by_path = self.file_spec_by_path.get_or_init(|| {
            let mut by_path = FxHashMap::default();
            for (text, path) in &self.options.file_specs {
                let first = by_path.entry(to_path(path, case_sensitivity));
                first.or_insert(&text[..]);
            }
            by_path
        });
        let spec = by_path.get(&to_path(path, case_sensitivity)).copied();
        spec.filter(|spec| !spec.is_empty())
    }

    /// `toRelatedInfo`
    fn related_info(&self, visit: &Visit) -> Option<(FileId, u32, u32, u32)> {
        let options = self.options;
        let parsed = |then: &mut dyn FnMut(&crate::json::TsConfigSourceFile)| {
            let text = self.host.read(&options.config_path)?;
            let session = Session::new();
            then(&crate::json::TsConfigSourceFile::parse(
                self.host, &session, text,
            )?);
            Some(())
        };
        let in_configuration = |config_location: ConfigLocation, code: u32| {
            let mut span = None;
            parsed(&mut |file| {
                span = Problem::new(code, &[], config_location.clone()).span_in(file)
            });
            let (start, end) = span?;
            Some((IN_CONFIGURATION, start, end, code))
        };
        let top_element = |list: usize, spec: &[u8], code: u32| {
            let spans = self.top_elements_in_configuration.get_or_init(|| {
                let mut spans = None;
                parsed(&mut |file| {
                    let of = |name| crate::verify::spans_of_top_elements(file, name);
                    spans = Some([of(b"files"), of(b"include")]);
                });
                spans
            });
            let &(start, end) = spans.as_ref()?[list].get(spec)?;
            Some((IN_CONFIGURATION, start, end, code))
        };
        match &visit.reason {
            IncludeReason::Reference(it) => {
                let (file, start, end) = visit.location()?;
                let code = match it.code {
                    1400 => 1401,
                    1402 => 1404,
                    1405 => 1406,
                    _ => 1399,
                };
                Some((file, start, end, code))
            }
            _ if options.config_path.is_empty() => None,
            &IncludeReason::RootFile(index) => {
                match root_file_reason(self, &self.roots[index], &displayed_file_name) {
                    (1409, args) => top_element(0, &args[0], 1410),
                    (1407, args) => top_element(1, &args[0], 1408),
                    _ => None,
                }
            }
            IncludeReason::AutomaticTypeDirectiveFile(name, _) => {
                let config_location = ConfigLocation::Element(b"types", name.clone());
                (!uses_wildcard_types(options)).then(|| in_configuration(config_location, 1419))?
            }
            IncludeReason::LibFile(Some(entry)) => {
                in_configuration(ConfigLocation::Element(b"lib", entry.clone()), 1423)
            }
            IncludeReason::LibFile(None) => in_configuration(
                ConfigLocation::Element(b"target", self.emit_script_target()),
                1426,
            ),
            IncludeReason::ContentMapperSupplemental(_) => None,
        }
    }

    /// Groups `visits`, which are all to one file, by the path they used:
    /// `fileIncludeReasons[path]` for each path. A copy of a package file has its own path.
    fn by_path<'v>(&self, visits: &'v [Visit]) -> Vec<Vec<&'v Visit>> {
        let case_sensitivity = self.host.case_sensitivity();
        let mut by_path: Vec<Vec<&Visit>> = Vec::new();
        for visit in visits {
            let has_same_path =
                |it: &&mut Vec<&Visit>| is_same_path(&it[0].name, &visit.name, case_sensitivity);
            match by_path.iter_mut().find(has_same_path) {
                Some(visits) => visits.push(visit),
                None => by_path.push(vec![visit]),
            }
        }
        by_path
    }

    /// The `visits` that used the path of the file called `name`.
    fn by_path_of<'v>(&self, visits: &'v [Visit], name: &[u8]) -> Vec<&'v Visit> {
        let case_sensitivity = self.host.case_sensitivity();
        let is_match = |visit: &&Visit| is_same_path(&visit.name, name, case_sensitivity);
        visits.iter().filter(is_match).collect()
    }

    /// `createDiagnosticExplainingFile`: `visits` are the visits by one path, which represents
    /// `file`. `because`: `diagnosticReason`.
    fn explain(
        &self,
        resolver: &Resolver,
        file: FileId,
        visits: &[&Visit],
        because: Option<&Visit>,
        code: u32,
        args: &[&[u8]],
    ) -> Explanation {
        let is = |a: &Visit, b: &Visit| std::ptr::eq(a, b);
        let mut preferred_location = because.filter(|it| it.location().is_some());
        // `seenReasons`
        let other = because.filter(|&it| !visits.iter().any(|own| is(own, it)));
        let all: Vec<&Visit> = visits.iter().copied().chain(other).collect();
        let mut problem = Problem::new(code, args, ConfigLocation::Nowhere);
        for &visit in &all {
            // `processRelatedInfo`
            if preferred_location.is_none() && visit.location().is_some() {
                preferred_location = Some(visit);
            } else if !preferred_location.is_some_and(|it| is(it, visit)) {
                problem.related.extend(self.related_info(visit));
            }
        }
        if preferred_location.is_none() || all.len() != 1 {
            problem = problem.with(1, 1430, &[]);
            for visit in all {
                let (code, args) = self.reason_message(visit, &displayed_file_name);
                let args: Vec<&[u8]> = args.iter().map(Vec::as_slice).collect();
                problem = problem.with(2, code, &args);
            }
        }
        let location = preferred_location.and_then(Visit::location);
        let Some(module) = self.modules.get(file.idx()) else {
            return (location, problem);
        };
        let name = visits.first().map_or(module.path.pretty, |it| &it.name[..]);
        for (code, args) in self.explain_redirect_and_implied_format(resolver, module, name, None) {
            let args: Vec<&[u8]> = args.iter().map(Vec::as_slice).collect();
            problem = problem.with(1, code, &args);
        }
        (location, problem)
    }

    /// `explainRedirectAndImpliedFormat` for the path of `name`, the name of `module` or of a
    /// `redirectsFile` whose target is `module`: the code and the arguments of each message.
    /// `to_relative_file_name`: `toFileName` of `ExplainFiles`. `None` means the caller is
    /// `createDiagnosticExplainingFile`, which keeps names as they are. The result for a path is
    /// cached, so it has the names of the first caller. `ExplainFiles` calls last, and only once.
    fn explain_redirect_and_implied_format(
        &self,
        resolver: &Resolver,
        module: &Module,
        name: &[u8],
        to_relative_file_name: Option<ToFileName<'_>>,
    ) -> Vec<(u32, Vec<Vec<u8>>)> {
        let case_sensitivity = self.host.case_sensitivity();
        let mut explained = self.explained_in_diagnostics.borrow_mut();
        let is_explained = (explained.iter()).any(|it| is_same_path(it, name, case_sensitivity));
        let to_file_name: ToFileName<'_> = match to_relative_file_name {
            Some(to_relative_file_name) if !is_explained => to_relative_file_name,
            _ => &displayed_file_name,
        };
        if to_relative_file_name.is_none() && !is_explained {
            explained.push(name.to_vec());
        }
        let mut result = Vec::new();
        // `redirectFilesByPath`
        let is_redirects_file = !is_same_path(name, module.file_name(), case_sensitivity);
        if !is_redirects_file && module.project_reference_source.is_some() {
            let source = self.atoms.bytes(module.project_reference_source);
            result.push((1428, vec![to_file_name(source)]));
        }
        if is_redirects_file {
            result.push((1429, vec![to_file_name(module.file_name())]));
        } else {
            result.extend(implied_format_reason(
                resolver,
                self.options,
                module,
                to_file_name,
            ));
        }
        result
    }

    /// `createDiagnosticExplainingFile` for the `processingDiagnostics` of the tasks that don't
    /// read a file. `tasks`: the `diagnosticReason` and the message of each.
    fn explain_tasks_without_file(&self, tasks: &[(Visit, Problem)]) -> Vec<Explanation> {
        if tasks.is_empty() {
            return Vec::new();
        }
        let resolving = Session::new();
        let resolver = Resolver::new(&resolving, self.host, self.options);
        let no_file = FileId(self.modules.len() as u32);
        (tasks.iter())
            .map(|(because, message)| {
                let args: Vec<&[u8]> = message.args.iter().map(Vec::as_slice).collect();
                self.explain(&resolver, no_file, &[], Some(because), message.code, &args)
            })
            .collect()
    }

    /// Reports `code`, with the file and the path `arg` as arguments, for each source file that would be emitted and
    /// for which `is_wrong` returns true. `is_wrong`'s second argument is true for a root file.
    fn explain_source_files(
        &self,
        code: u32,
        arg: &[u8],
        is_wrong: &dyn Fn(&Module, bool) -> bool,
    ) -> Vec<Explanation> {
        let (options, modules) = (self.options, self.modules);
        let case_sensitivity = self.host.case_sensitivity();
        let mut is_root = vec![false; modules.len()];
        for root in self.roots {
            if let Some(id) = self.by_path.get(root) {
                is_root[id.idx()] = true;
            }
        }
        // A supplemental file is listed if its canonical file is.
        for (at, module) in modules.iter().enumerate() {
            let canonical = module
                .content_mapped
                .and_then(|it| it.canonical_file_name.as_ref());
            if let Some(canonical) = canonical.and_then(|name| self.by_path.get(name)) {
                is_root[at] = is_root[canonical.idx()];
            }
        }
        let mut is_reported: Vec<bool> = (modules.iter().zip(&is_root))
            .map(|(module, &is_root)| {
                source_file_may_be_emitted(options, module, case_sensitivity)
                    && is_wrong(module, is_root)
            })
            .collect();
        if !is_reported.contains(&true) {
            return Vec::new();
        }
        is_reported.push(false);
        let resolving = Session::new();
        let resolver = Resolver::new(&resolving, self.host, options);
        let visits = self.visits(&resolver, &is_reported);
        (modules.iter().zip(&visits).enumerate())
            .map(|(i, (module, visits))| (i, module, self.by_path_of(visits, module.file_name())))
            .filter(|(.., visits)| !visits.is_empty())
            .map(|(i, module, visits)| {
                let file = FileId(i as u32);
                self.explain(
                    &resolver,
                    file,
                    &visits,
                    None,
                    code,
                    &[&displayed_path(module.file_name()), &displayed_path(arg)],
                )
            })
            .collect()
    }

    /// `normalizedFilePath` of the task that `parseTask.redirect` has redirected to the task that `visit` reaches.
    fn redirected_from<'v>(&'v self, visit: &'v Visit) -> Option<&'v [u8]> {
        match &visit.reason {
            IncludeReason::Reference(it) => it.redirected_from.as_deref(),
            &IncludeReason::RootFile(index) => {
                let root = &self.roots[index][..];
                self.options.parse_file_redirect(root).map(|_| root)
            }
            _ => None,
        }
    }

    /// The files that the code of a compile build refers to, directly or through others, with one more entry after the
    /// files. The build reads the rest of its project for what they declare for every file, and the program has none of them.
    fn reached_from_code(&self) -> Vec<bool> {
        let compiled = (0u32..).zip(self.modules);
        let compiled = compiled.filter(|(_, module)| module.compiled.is_some());
        let mut pending: Vec<FileId> = compiled.map(|(file, _)| FileId(file)).collect();
        let mut is_reached = vec![false; self.modules.len() + 1];
        while let Some(file) = pending.pop() {
            if !std::mem::replace(&mut is_reached[file.idx()], true) {
                pending.extend(self.modules[file.idx()].edges);
            }
        }
        is_reached
    }

    /// `addProcessingDiagnosticsForFileCasing`, wherever `collectFiles` calls it. `respelled`: the
    /// files it reached under more than one spelling of their name. `case_variants`: the names that differ
    /// only in case, where that makes them the names of different files. In a compile build only `reached_from_code` counts.
    fn file_casing_errors(
        &self,
        respelled: &[FileId],
        case_variants: &[Vec<(&[u8], FileId)>],
        is_compile_build: bool,
    ) -> Vec<Explanation> {
        if respelled.is_empty() && case_variants.is_empty() {
            return Vec::new();
        }
        let mut is_requested = vec![false; self.modules.len() + 1];
        let case_variant_files = case_variants.iter().flatten().map(|it| &it.1);
        for file in respelled.iter().chain(case_variant_files) {
            is_requested[file.idx()] = true;
        }
        let resolving = Session::new();
        let resolver = Resolver::new(&resolving, self.host, self.options);
        let reached_from_code = is_compile_build.then(|| self.reached_from_code());
        let visits = self.visits_from(&resolver, &is_requested, reached_from_code.as_deref());
        let differs = |file: FileId, to_file: &[&Visit], visit: &Visit, is_referred_to: bool| {
            let (existing, name) = (
                displayed_path(&to_file[0].name),
                displayed_path(&visit.name),
            );
            let (code, args) = match !visit.is_reference() && is_referred_to {
                true => (1261, [&*existing, &*name]),
                false => (1149, [&*name, &*existing]),
            };
            self.explain(&resolver, file, to_file, Some(visit), code, &args)
        };
        let is_reference = |visit: &&Visit| visit.is_reference();
        let mut problems = Vec::new();
        // `seen[data]` has another name.
        let is_forced = self.options.force_consistent_casing_in_file_names != Some(false);
        for &file in respelled.iter().filter(|_| is_forced) {
            for to_file in self.by_path(&visits[file.idx()]) {
                for (i, &visit) in to_file.iter().enumerate().skip(1) {
                    // A different drive letter isn't an error.
                    if without_root(&visit.name) != without_root(&to_file[0].name) {
                        let is_referred_to = to_file[..=i].iter().any(is_reference);
                        problems.push(differs(file, &to_file, visit, is_referred_to));
                    }
                }
            }
        }
        // `seen[data]` of a task that is redirected, which has no reasons and no file.
        let no_file = FileId(self.modules.len() as u32);
        let case_sensitivity = self.host.case_sensitivity();
        for &file in respelled.iter().filter(|_| is_forced) {
            let mut seen: Vec<&[u8]> = Vec::new();
            for visit in &visits[file.idx()] {
                let Some(name) = self.redirected_from(visit) else {
                    continue;
                };
                let mut checked = seen.iter().copied();
                match checked.find(|it| is_same_path(it, name, case_sensitivity)) {
                    Some(checked_name) if without_root(checked_name) != without_root(name) => {
                        let names = (displayed_path(name), displayed_path(checked_name));
                        let (because, args) = (Some(visit), [&*names.0, &*names.1]);
                        problems.push(self.explain(&resolver, no_file, &[], because, 1149, &args));
                    }
                    Some(_) => {}
                    None => seen.push(name),
                }
            }
        }
        // `tasksSeenByNameIgnoreCase`
        for case_variants in case_variants {
            let mut each: Vec<(FileId, Vec<&Visit>)> = (case_variants.iter())
                .map(|&(name, file)| (file, self.by_path_of(&visits[file.idx()], name)))
                .filter(|it| !it.1.is_empty())
                .collect();
            each.shared_sort_by_key(|it| it.1[0].order);
            let Some(((file, to_file), others)) = each.split_first() else {
                continue;
            };
            for (_, to_other) in others {
                let visit = to_other[0];
                let mut before = to_file.iter().filter(|it| it.order < visit.order);
                problems.push(differs(*file, to_file, visit, before.any(is_reference)));
            }
        }
        problems
    }
}

/// `toFileName` of `computeDiagnostic` and `explainRedirectAndImpliedFormat`: how a message shows a file name.
type ToFileName<'a> = &'a dyn Fn(&[u8]) -> Vec<u8>;

/// `toFileName` of `toDiagnostic` without `relativeFileName`.
fn displayed_file_name(file_name: &[u8]) -> Vec<u8> {
    displayed_path(file_name).into_owned()
}

/// `computeDiagnostic` of `fileIncludeKindRootFile`: the code and the arguments of the message that
/// explains why the file at `path` is a root file.
fn root_file_reason(
    included: &Included,
    path: &[u8],
    to_file_name: ToFileName<'_>,
) -> (u32, Vec<Vec<u8>>) {
    let options = included.options;
    if options.config_path.is_empty() {
        return (1427, Vec::new());
    }
    if let Some(spec) = included.matched_file_spec(path) {
        return (1409, vec![spec.to_vec(), to_file_name(path)]);
    }
    if options.is_default_include_spec {
        return (1457, Vec::new());
    }
    match crate::config::matched_include_spec(
        &options.include_specs,
        &options.base_dir,
        path,
        included.host.case_sensitivity(),
    ) {
        Some(spec) => (
            1407,
            vec![spec.to_vec(), to_file_name(&options.config_path)],
        ),
        None => (1427, Vec::new()),
    }
}

/// `explainRedirectAndImpliedFormat`: the code and the arguments of the message that explains the
/// module format `module` is emitted as.
fn implied_format_reason(
    resolver: &Resolver,
    options: &Options,
    module: &Module,
    to_file_name: ToFileName<'_>,
) -> Option<(u32, Vec<Vec<u8>>)> {
    if !module.is_module() {
        return None;
    }
    // `loadSourceFileMetaData`, which `parseTask.load` doesn't call for a library.
    let scope = ancestors(parent_directory(module.file_name()))
        .filter(|_| !module.is_lib())
        .find_map(|dir| Some((resolver.package_json(dir)?, dir)))
        .map(|(json, dir)| (join(dir, b"package.json"), json));
    let is_type_recorded = options.resolves_like_node()
        && format_by_extension(module.language_file_name()) == ResolutionMode::None
        || strings::contains(module.file_name(), b"/node_modules/");
    let package_type = scope
        .as_ref()
        .filter(|_| is_type_recorded)
        .and_then(|scope| scope.1.get(b"type"))
        .and_then(Json::as_str)
        .unwrap_or(b"");
    let package_json = scope.as_ref().map(|scope| to_file_name(&scope.0));
    match (module.implied_format, package_json) {
        (ResolutionMode::Import, Some(path)) if package_type == b"module" => {
            Some((1458, vec![path]))
        }
        (ResolutionMode::Require, Some(path)) if !package_type.is_empty() => {
            Some((1459, vec![path]))
        }
        (ResolutionMode::Require, Some(path)) => Some((1460, vec![path])),
        (ResolutionMode::Require, None) => Some((1461, Vec::new())),
        _ => None,
    }
}

/// `sourceFileMayBeEmitted`
pub(crate) fn source_file_may_be_emitted(
    options: &Options,
    module: &Module,
    case_sensitivity: CaseSensitivity,
) -> bool {
    if module.facts.kind == FileKind::Declaration || module.is_from_external_library {
        return false;
    }
    // Whatever builds the original file writes its JavaScript. Only a declaration file is emitted for it here.
    if module.content_mapped.is_some() && !options.emits_declarations {
        return false;
    }
    // The referenced project emits its own sources.
    if options.is_source_of_referenced_project(module.file_name()) {
        return false;
    }
    // `GetCommonSourceDirectory`, if `rootDir` or the configuration file determines it.
    let common = match options.root_dir.as_slice() {
        b"" => parent_directory(&options.config_path),
        root_dir => root_dir,
    };
    // `GetSourceFilePathInNewDirWorker`: a JSON file outside that directory would overwrite itself.
    module.facts.kind != FileKind::Json
        || !options.out_dir.is_empty()
            && (common.is_empty()
                || contains_path(common, module.file_name(), case_sensitivity)
                    && !is_same_path(&options.out_dir, common, case_sensitivity))
}

/// `GetSourceFilePathInNewDir`: the path under `dir` that mirrors the path of `path` relative to
/// the common source directory. A file outside that directory keeps its path.
fn source_file_path_in_new_dir(
    dir: &[u8],
    path: &[u8],
    common: Option<&[u8]>,
    case_sensitivity: CaseSensitivity,
) -> Vec<u8> {
    match common {
        Some(common) if !dir.is_empty() && contains_path(common, path, case_sensitivity) => join(
            dir,
            path.get(common.len()..)
                .unwrap_or(b"")
                .trim_start_with(|c| c == '/'),
        ),
        _ => path.to_vec(),
    }
}

/// `getDeclarationEmitOutputFilePathForFileName`
pub fn declaration_emit_output_file_path(
    options: &Options,
    path: &[u8],
    common: Option<&[u8]>,
    case_sensitivity: CaseSensitivity,
) -> Vec<u8> {
    let dir = match options.declaration_dir.as_slice() {
        b"" => options.out_dir.as_slice(),
        _ if !options.emits_declarations => options.out_dir.as_slice(),
        declaration_dir => declaration_dir,
    };
    let moved = source_file_path_in_new_dir(dir, path, common, case_sensitivity);
    change_to_declaration_extension_for_source(options, &moved, path, case_sensitivity)
}

/// `ChangeToDeclarationExtension`
pub fn change_to_declaration_extension(
    options: &Options,
    path: &[u8],
    case_sensitivity: CaseSensitivity,
) -> Vec<u8> {
    change_to_declaration_extension_for_source(options, path, path, case_sensitivity)
}

/// `changeToDeclarationExtensionForSource`: returns the name of the declaration file that goes with `output`, which is
/// where the file at `source` is emitted. If a content mapper reads `source`, the name follows from the extension that
/// the mapper registers, and not from a longer one of a mapper that doesn't read the file.
pub fn change_to_declaration_extension_for_source(
    options: &Options,
    output: &[u8],
    source: &[u8],
    case_sensitivity: CaseSensitivity,
) -> Vec<u8> {
    let extension = options.content_mapper_extension_for_file_name(source);
    if extension.is_empty() {
        return change_to_plain_declaration_extension(output);
    }
    match rewrite_content_mapper_extension(options, output, extension, case_sensitivity) {
        Some(rewritten) => change_to_plain_declaration_extension(&rewritten),
        // `x.html` has the declaration file `x.d.html.ts`.
        None => {
            let stem = &output[..output.len().saturating_sub(extension.len())];
            [stem, b".d", extension, b".ts"].concat()
        }
    }
}

/// `rewriteContentMapperExtension`: returns `path` with `extension`, which a content mapper reads it with, replaced by
/// the extension of the file it's built into. `None` if that's the same.
fn rewrite_content_mapper_extension(
    options: &Options,
    path: &[u8],
    extension: &[u8],
    case_sensitivity: CaseSensitivity,
) -> Option<Vec<u8>> {
    let rewrites = content_mapper::filter_extension_rewrites(
        &options.content_mapper_extension_rewrites,
        extension,
        case_sensitivity,
    );
    content_mapper::rewrite_extension(path, rewrites, case_sensitivity)
}

/// `changeToDeclarationExtension`
fn change_to_plain_declaration_extension(path: &[u8]) -> Vec<u8> {
    let mut stem = remove_file_extension(path);
    if stem.len() == path.len() {
        // `AnyExtension`: from the last `.` of the base name on.
        let base = get_base_file_name(path);
        if let Some(dot) = strings::last_index_of_char(base, b'.') {
            stem = &path[..path.len() - (base.len() - dot)];
        }
    }
    [stem, &get_declaration_emit_extension_for_path(path)[..]].concat()
}

/// `GetExternalOutputFileName`: returns the file that whatever builds the original file at `path` writes, if the content
/// mapper that reads `path` says what extension that file has.
fn external_output_file_name(
    options: &Options,
    path: &[u8],
    common: Option<&[u8]>,
    case_sensitivity: CaseSensitivity,
) -> Option<Vec<u8>> {
    let extension = options.content_mapper_extension_for_file_name(path);
    if extension.is_empty() {
        return None;
    }
    let moved = source_file_path_in_new_dir(&options.out_dir, path, common, case_sensitivity);
    rewrite_content_mapper_extension(options, &moved, extension, case_sensitivity)
}

/// `GetOutputExtension`
pub fn get_output_extension(options: &Options, path: &[u8]) -> &'static [u8] {
    let is_one_of = |extensions: [&[u8]; 2]| file_extension_is_one_of(path, &extensions);
    if file_extension_is_one_of(path, &[b".json"]) {
        b".json"
    } else if options.jsx == JsxEmit::Preserve && is_one_of([b".jsx", b".tsx"]) {
        b".jsx"
    } else if is_one_of([b".mts", b".mjs"]) {
        b".mjs"
    } else if is_one_of([b".cts", b".cjs"]) {
        b".cjs"
    } else {
        b".js"
    }
}

/// `getOwnEmitOutputFilePathForFileName`
pub fn own_emit_output_file_path(
    options: &Options,
    path: &[u8],
    common: Option<&[u8]>,
    case_sensitivity: CaseSensitivity,
) -> Vec<u8> {
    let moved = source_file_path_in_new_dir(&options.out_dir, path, common, case_sensitivity);
    let extension = get_output_extension(options, path);
    [remove_file_extension(&moved), extension].concat()
}

/// The parts of `verifyCompilerOptions` that depend on which files are emitted and where: 6307 for
/// a source file that a composite project doesn't list, 6059 (`checkSourceFilesBelongToPath`) for
/// one that isn't under `rootDir`, 5009 and 5011 for the common source directory, and
/// `verifyEmitFilePath`, which is 5055 for an output file that's an input file and 5056 for one
/// that two input files are emitted to. Errors reported at a position in a file go to
/// `include_errors`, and the outputs that `blockEmittingOfFile` blocks to `emit_blocked`. Also returns
/// `CommonSourceDirectory`, if anything depends on it.
fn output_path_errors(
    included: &Included,
    summaries: &[ModuleSummary],
    include_errors: &mut Vec<(FileId, u32, u32, Problem)>,
    emit_blocked: &mut Vec<Vec<u8>>,
) -> (Vec<Problem>, Option<Vec<u8>>) {
    let &Included {
        host,
        options,
        modules,
        by_path,
        roots,
        ..
    } = included;
    let mut errors = Vec::new();
    let case_sensitivity = host.case_sensitivity();
    let declaration_dir = if options.emits_declarations {
        options.declaration_dir.as_slice()
    } else {
        b""
    };
    // `getContentMapperModuleFormatDiagnostic` asks for the declaration file of a mapped file, whether one is emitted
    // or not.
    let has_module_format_check = !options.declaration_dir.is_empty()
        && (modules.iter()).any(|module| {
            module.redirect_for_resolution.is_none() && has_module_format_check(module)
        });
    let depends_on_common_directory = options.has_common_directory() || has_module_format_check;
    if options.no_emit && !options.composite && !depends_on_common_directory {
        return (errors, None);
    }
    // See `Options::own_roots`.
    let reached_from_own_roots = options.own_roots.map(|count| {
        let own = roots.iter().take(count);
        let mut pending: Vec<FileId> = own.filter_map(|it| by_path.get(it)).collect();
        let mut is_reached = vec![false; modules.len()];
        while let Some(file) = pending.pop() {
            if !std::mem::replace(&mut is_reached[file.idx()], true) {
                pending.extend(modules[file.idx()].edges);
            }
        }
        is_reached
    });
    let is_own = |module: &Module| match &reached_from_own_roots {
        Some(is_reached) => {
            (by_path.get(module.file_name())).is_some_and(|file| is_reached[file.idx()])
        }
        None => true,
    };
    let (sources, paths): (Vec<&Module>, Vec<&[u8]>) = (modules.iter().zip(summaries))
        .filter(|(_, summary)| summary.may_be_emitted)
        .map(|(module, summary)| (&**module, summary.file_name))
        .filter(|(module, _)| is_own(module))
        .unzip();
    let explain = |code: u32, arg: &[u8], is_wrong: &dyn Fn(&Module, bool) -> bool| {
        included.explain_source_files(code, arg, is_wrong)
    };
    let mut explained = Vec::new();
    if options.composite {
        explained = explain(6307, options.config_path.as_slice(), &|module, is_root| {
            !is_root && is_own(module)
        });
    }
    // `CommonSourceDirectory`, if anything depends on it. `None`: there is none.
    let mut common = None;
    if depends_on_common_directory {
        let specified = if !options.root_dir.is_empty() {
            options.root_dir.as_slice()
        } else if !options.config_path.is_empty() {
            parent_directory(&options.config_path)
        } else {
            b""
        };
        if specified.is_empty() {
            common = common_directory_of(&paths, &options.current_directory, case_sensitivity);
        } else {
            let is_outside = |path: &[u8]| !contains_path(specified, path, case_sensitivity);
            if paths.iter().any(|path| is_outside(path)) {
                explained.extend(explain(6059, specified, &|module, _| {
                    is_outside(module.file_name()) && is_own(module)
                }));
            }
            common = Some(specified.to_vec());
        }
        if common.is_none() && !options.out_dir.is_empty() {
            errors.push(Problem::new(5009, &[], ConfigLocation::Key(b"outDir", b"")));
        }
    }
    for (at, problem) in explained {
        match at {
            Some((file, start, end)) => include_errors.push((file, start, end, problem)),
            None => errors.push(problem),
        }
    }
    if options.no_emit || options.is_only_checked {
        return (errors, common);
    }
    // Before TypeScript 6 it was the common directory of the sources, with or without a
    // configuration file.
    if !options.composite
        && options.root_dir.is_empty()
        && !options.config_path.is_empty()
        && (!options.out_dir.is_empty() || !declaration_dir.is_empty())
        && let Some(computed) =
            common_directory_of(&paths, &options.current_directory, case_sensitivity)
        && !is_same_path(
            &computed,
            parent_directory(&options.config_path),
            case_sensitivity,
        )
    {
        let (one, other): (&[u8], &[u8]) = if options.out_dir.is_empty() {
            (b"declarationDir", b"")
        } else {
            (b"outDir", b"declarationDir")
        };
        let config_name = &options.config_path
            [strings::last_index_of_char(&options.config_path, b'/').map_or(0, |i| i + 1)..];
        let relative =
            crate::verify::relative_from_file(&options.config_path, &computed, case_sensitivity);
        errors.push(
            Problem::new(
                5011,
                &[config_name, &relative],
                ConfigLocation::Key(one, other),
            )
            .with(1, 5111, &[]),
        );
    }
    if options.suppress_output_path_check {
        return (errors, common);
    }
    let mut seen: FxHashSet<Vec<u8>> = FxHashSet::default();
    let mut verify = |output: Vec<u8>| {
        let key = to_path(&output, case_sensitivity).into_owned();
        if by_path.contains(&output) {
            let problem = Problem::new(5055, &[&displayed_path(&output)], ConfigLocation::Nowhere);
            errors.push(if options.has_config_file {
                problem
            } else {
                problem.with(1, 5068, &[])
            });
            emit_blocked.push(key.clone());
        }
        if seen.contains(&key) {
            errors.push(Problem::new(
                5056,
                &[&displayed_path(&output)],
                ConfigLocation::Nowhere,
            ));
            emit_blocked.push(key);
        } else {
            seen.insert(key);
        }
    };
    let external_output = |module: &Module| {
        let (path, common) = (module.file_name(), common.as_deref());
        (module.content_mapped)
            .and_then(|_| external_output_file_name(options, path, common, case_sensitivity))
    };
    for module in sources {
        let path = module.file_name();
        let is_json = module.facts.kind == FileKind::Json;
        if !options.emit_declaration_only && module.content_mapped.is_none() {
            let output =
                own_emit_output_file_path(options, path, common.as_deref(), case_sensitivity);
            // A JSON file whose output path equals its input path isn't emitted.
            if !is_json || output != path {
                let map = [&output[..], b".map"].concat();
                verify(output);
                if options.writes_source_maps && !is_json {
                    verify(map);
                }
            }
        }
        if options.emits_declarations && !is_json {
            let output = declaration_emit_output_file_path(
                options,
                path,
                common.as_deref(),
                case_sensitivity,
            );
            let map = [&output[..], b".map"].concat();
            verify(output);
            if options.writes_declaration_maps {
                verify(map);
            }
        }
        external_output(module).map(&mut verify);
    }
    // `externalOutputSourceFiles`, minus the files above.
    if !options.emits_declarations {
        let is_external_output_source = |module: &&ModuleCell| {
            !module.is_from_external_library
                && !options.is_source_of_referenced_project(module.file_name())
        };
        let others = modules.iter().filter(is_external_output_source);
        others
            .filter_map(|module| external_output(module))
            .for_each(&mut verify);
    }
    if !options.build_info_file_name.is_empty() {
        verify(options.build_info_file_name.clone());
    }
    (errors, common)
}

/// True if `getContentMapperModuleFormatDiagnostic` compares the module formats of the file: a content mapper produced
/// its text, which isn't JSON, from a file on disk.
fn has_module_format_check(module: &Module) -> bool {
    module.facts.kind != FileKind::Json
        && (module.content_mapped).is_some_and(|mapped| {
            matches!(mapped.transform, Transform::Succeeded(_))
                && mapped.canonical_file_name.is_none()
        })
}

/// `getContentMapperModuleFormatDiagnostic` for every file: TS18125 for a file whose `VirtualFileName` has another
/// module format than the declaration file that's emitted for it. `common`: `CommonSourceDirectory`.
fn content_mapper_module_format_errors(
    included: &Included,
    resolver: &Resolver,
    common: Option<&[u8]>,
) -> Vec<(FileId, Problem)> {
    let case_sensitivity = included.host.case_sensitivity();
    let mut errors = Vec::new();
    for (at, module) in included.modules.iter().enumerate() {
        let Some(mapped) = module
            .content_mapped
            .filter(|_| has_module_format_check(module))
        else {
            continue;
        };
        // A file of a referenced project is emitted by that project.
        let (options, common) = match module.redirect_for_resolution {
            Some(redirect) => (
                redirect,
                Some(match redirect.root_dir.as_slice() {
                    b"" => parent_directory(&redirect.config_path),
                    root_dir => root_dir,
                }),
            ),
            None => (included.options, common),
        };
        // `GetOutputDeclarationFileNameWorker`
        let directory = match options.declaration_dir.as_slice() {
            b"" => options.out_dir.as_slice(),
            declaration_dir => declaration_dir,
        };
        let path = module.file_name();
        let moved = match common {
            Some(common) if !directory.is_empty() => {
                let relative = get_relative_path_from_directory(common, path, case_sensitivity);
                join(directory, &relative)
            }
            _ => path.to_vec(),
        };
        let declaration_path =
            change_to_declaration_extension_for_source(options, &moved, path, case_sensitivity);
        let virtual_file_name = &mapped.virtual_file_name;
        // `getContentMappedFileModuleFormat`
        if resolver.is_ecmascript_module(virtual_file_name)
            == resolver.is_ecmascript_module(&declaration_path)
        {
            continue;
        }
        let mapper = &included.options.content_mappers[mapped.mapper];
        let args: [&[u8]; 3] = [
            &mapper.name,
            known_extension(virtual_file_name),
            get_base_file_name(&declaration_path),
        ];
        let problem = Problem::new(18125, &args, ConfigLocation::Nowhere);
        errors.push((FileId(at as u32), problem));
    }
    errors
}

/// `GetSymbolNameForPrivateIdentifier`: `#x` is scoped to the class that declares it. From here on
/// it is spelled `\xFE#x@<hash of the path>.<class>` (`PRIVATE_NAME_PREFIX`), at its declaration
/// and at every reference. An `#x` that no enclosing class declares stays `#x`, which resolves to
/// nothing. A member of an interface, a type literal or an object literal is spelled like an `#x`
/// of the class that contains it.
fn rename_private_names(hir: &mut hir::File, bound: &Bound, atoms: &Interner, path: &[u8]) {
    rename_private_names_with(hir, bound, atoms, path, |_, class| Some(class));
}

/// `find_class`: the class of a reference, given the entry of `Bound::private_class` for it. `None`: it stays `#x`.
fn rename_private_names_with(
    hir: &mut hir::File,
    bound: &Bound,
    atoms: &Interner,
    path: &[u8],
    find_class: impl Fn(ExprId, ClassId) -> Option<ClassId>,
) {
    let file = crate::util::spread_hash(path);
    let mut renamed_names: FxHashMap<(u32, Atom), Atom> = FxHashMap::default();
    let mut renamed = |class: u32, name: Atom| {
        *renamed_names.entry((class, name)).or_insert_with(|| {
            let mut spelled = [&b"\xFE"[..], atoms.bytes(name)].concat();
            let _ = write!(spelled, "@{file:x}.{class}");
            atoms.intern(&spelled)
        })
    };
    for class in 0..hir.classes.len() {
        for member in hir.classes[class].members.iter() {
            if let PropKey::Private(name) = hir.members[member.idx()].key {
                hir.members[member.idx()].key = PropKey::Private(renamed(class as u32, name));
            }
        }
    }
    for &(decl, class) in bound.private_names_outside_class_bodies.iter() {
        let key = match decl {
            Decl::Member(m) => &mut hir.members[m.idx()].key,
            Decl::Property(p) => &mut hir.props[p.idx()].key,
            _ => continue,
        };
        if let PropKey::Private(name) = *key {
            *key = PropKey::Private(renamed(class.0, name));
        }
    }
    for (&e, &class) in bound.private_class.iter() {
        if let Some(class) = find_class(e, class)
            && let ExprKind::Dot { name, .. } | ExprKind::PrivateIdentifier(name) =
                &mut hir.exprs[e.idx()].kind
        {
            *name = renamed(class.0, *name);
        }
    }
}

/// The `e` of `export default e`, `export = e`, `module.exports = e` or `exports.x = e`, if `decl` is one of them.
pub(crate) fn alias_like_expression(hir: &File, decl: Decl) -> Option<ExprId> {
    match decl {
        Decl::ExportExpr(stmt) => match hir[stmt].kind {
            StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => Some(e),
            _ => None,
        },
        // `getTargetOfBinaryExpression`
        Decl::ModuleExports(assignment) | Decl::ExportsProperty(assignment) => {
            match hir[assignment].kind {
                ExprKind::Assign { value, .. } => Some(value),
                _ => None,
            }
        }
        _ => None,
    }
}

/// `getExcludedSymbolFlags`
pub(crate) fn get_excluded_symbol_flags(flags: SymFlags) -> SymFlags {
    [
        (
            SymFlags::BLOCK_SCOPED_VARIABLE,
            SymFlags::BLOCK_SCOPED_VARIABLE_EXCLUDES,
        ),
        (
            SymFlags::FUNCTION_SCOPED_VARIABLE,
            SymFlags::FUNCTION_SCOPED_VARIABLE_EXCLUDES,
        ),
        (SymFlags::PROPERTY, SymFlags::PROPERTY_EXCLUDES),
        (SymFlags::ENUM_MEMBER, SymFlags::ENUM_MEMBER_EXCLUDES),
        (SymFlags::FUNCTION, SymFlags::FUNCTION_EXCLUDES),
        (SymFlags::CLASS, SymFlags::CLASS_EXCLUDES),
        (SymFlags::INTERFACE, SymFlags::INTERFACE_EXCLUDES),
        (SymFlags::REGULAR_ENUM, SymFlags::REGULAR_ENUM_EXCLUDES),
        (SymFlags::CONST_ENUM, SymFlags::CONST_ENUM_EXCLUDES),
        (SymFlags::VALUE_MODULE, SymFlags::VALUE_MODULE_EXCLUDES),
        (SymFlags::METHOD, SymFlags::METHOD_EXCLUDES),
        (SymFlags::GET_ACCESSOR, SymFlags::GET_ACCESSOR_EXCLUDES),
        (SymFlags::SET_ACCESSOR, SymFlags::SET_ACCESSOR_EXCLUDES),
        (SymFlags::TYPE_PARAMETER, SymFlags::TYPE_PARAMETER_EXCLUDES),
        (SymFlags::TYPE_ALIAS, SymFlags::TYPE_ALIAS_EXCLUDES),
        (SymFlags::ALIAS, SymFlags::ALIAS_EXCLUDES),
    ]
    .iter()
    .filter(|kind| flags.contains(kind.0))
    .fold(SymFlags::empty(), |excluded, kind| excluded | kind.1)
    .difference(if flags.contains(SymFlags::REPLACEABLE_BY_METHOD) {
        SymFlags::METHOD
    } else {
        SymFlags::empty()
    })
}

#[derive(Copy, Clone)]
pub enum RootFileNames<'a> {
    Listed(&'a [Vec<u8>]),
    ListedAndFound(&'a [Vec<u8>], &'a dyn Fn() -> Option<Vec<Vec<u8>>>),
    /// Called once, beside the load of the code files of a compile build.
    Unlisted(&'a dyn Fn(&(dyn Fn(&[u8]) + Sync)) -> Vec<Vec<u8>>),
}

/// What an import of a module says of `canHaveSyntheticDefault`.
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
enum SyntheticDefaultUse {
    Known(bool),
    /// The properties of the type of an `export =` decide.
    ByType {
        asks_for_default: bool,
    },
}

impl<'s> Files<'s> {
    /// Loads `roots` and every file reachable from them. The HIR and the side tables of a file are
    /// in the arena of the thread that loads it.
    ///
    /// `run`: the request's `Run`, if the request has more programs than this one.
    pub fn load<'u: 's>(
        session: &'s Session,
        run: Option<&'s Run<'u>>,
        host: &dyn Host,
        options: Options,
        roots: &[Vec<u8>],
        // Called once all files are read and only this thread still allocates in `session`. The
        // argument is the number of bytes that are freed when the program is loaded.
        files_are_found: &dyn Fn(usize),
    ) -> Files<'s> {
        let roots = RootFileNames::Listed(roots);
        Self::load_with(session, run, host, options, roots, files_are_found, None)
    }

    /// `load`. `compile`: of a compile build, which also loads the files that run. See `code_load.rs`.
    fn load_with<'u: 's>(
        session: &'s Session,
        run: Option<&'s Run<'u>>,
        host: &dyn Host,
        options: Options,
        roots: RootFileNames<'_>,
        files_are_found: &dyn Fn(usize),
        compile: Option<CompileLoad<'_, 's>>,
    ) -> Files<'s> {
        let code_host = compile.map(|compile| compile.host);
        std::thread::scope(|scope| {
            let spawn_background_readers = |paths: Vec<Vec<u8>>| {
                let Some(code_host) = code_host else {
                    return;
                };
                let threads = paths.len().min(code_walk::MAX_BACKGROUND_READERS);
                let paths = Arc::new(Guarded::new(paths));
                for _ in 0..threads {
                    let paths = Arc::clone(&paths);
                    let thread = std::thread::Builder::new()
                        .stack_size(bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize);
                    let _ = thread.spawn_scoped(scope, move || {
                        bun_core::Output::Source::configure_named_thread(bun_core::zstr!("Plugin"));
                        loop {
                            let Some(path) = paths.lock().pop() else {
                                return;
                            };
                            code_host.read_in_background(&path);
                        }
                    });
                }
            };
            Self::load_in_scope(
                session,
                run,
                host,
                options,
                roots,
                files_are_found,
                compile,
                &spawn_background_readers,
            )
        })
    }

    fn load_in_scope<'u: 's>(
        session: &'s Session,
        run: Option<&'s Run<'u>>,
        host: &dyn Host,
        options: Options,
        root_file_names: RootFileNames<'_>,
        files_are_found: &dyn Fn(usize),
        compile: Option<CompileLoad<'_, 's>>,
        spawn_background_readers: code_walk::SpawnBackgroundReaders<'_>,
    ) -> Files<'s> {
        let mut steps = LoggedSteps::begin(host);
        let arena = session.arena();
        // Nothing ever drops `Files`.
        let options: &'s Options = session.keep(options);
        let atoms: Interner<'s> = match (compile, run) {
            (Some(compile), _) => compile.inputs.atoms,
            (None, Some(run)) => run.atoms,
            (None, None) => {
                const ATOMS_OF_LIBRARIES: usize = 48 << 10;
                const ATOMS_PER_ROOT: usize = 32;
                let roots = match root_file_names {
                    RootFileNames::Listed(roots) | RootFileNames::ListedAndFound(roots, _) => {
                        roots.len()
                    }
                    RootFileNames::Unlisted(_) => 0,
                };
                Interner::for_program(session, ATOMS_OF_LIBRARIES + roots * ATOMS_PER_ROOT)
            }
        };
        // Owns the paths that are only needed until every file is found. They're freed together below, before the first
        // file is checked. In `session` they would stay allocated until the end.
        let resolving = Session::new();
        let resolver = match compile {
            Some(compile) => {
                Resolver::for_compile(&resolving, compile.host, options, compile.inputs.code)
            }
            None => Resolver::new(&resolving, host, options),
        };
        let build =
            compile.map(|compile| CodeLoadContext::new(session, &resolver, options, compile));
        let case_sensitivity = host.case_sensitivity();
        let mut numbers = FileNumbers {
            arena,
            by_path: ByPath {
                files: map_in(arena),
                case_sensitivity,
            },
            by_name: FxHashMap::default(),
        };
        let mut all_found = Found::default();
        let mut modules: ModuleSlots = Vec::new();
        // `parseTaskData.lowestDepth`, indexed by `FoundFile::first`: the lowest number of steps
        // into packages (`increaseDepth`) that a task for the file has run at.
        let mut depths: Vec<u32> = Vec::new();

        let early_prefetch: OnceLock<Prefetch> = OnceLock::new();
        let mut find_root_files = |listed_anew: Option<&'s [Vec<u8>]>| {
            if listed_anew.is_some() {
                numbers.forget_all();
                all_found = Found::default();
                modules.clear();
                depths.clear();
            }
            let waits_for_its_name =
                |path: &[u8]| compile.is_some_and(|it| it.host.is_seen_only_by_name(path));
            type Roots<'a, 's> = (&'a [Vec<u8>], Option<&'s [Vec<u8>]>);
            let (roots, listed_roots): Roots<'_, 's> = match (listed_anew, root_file_names) {
                (Some(roots), _) => (roots, Some(roots)),
                (None, RootFileNames::Listed(roots) | RootFileNames::ListedAndFound(roots, _)) => {
                    (roots, None)
                }
                (None, RootFileNames::Unlisted(list)) => {
                    let prefetch = early_prefetch.get_or_init(Prefetch::expecting_seeds);
                    let load_early = |path: &[u8]| {
                        if !waits_for_its_name(path) {
                            prefetch.add_seed(resolver.keep(path), false);
                        }
                    };
                    let roots: &'s [Vec<u8>] = session.keep(list(&load_early));
                    (roots, Some(roots))
                }
            };
            let has_root_files = !roots.is_empty() || compile.is_some();
            let mut starts: Vec<FileId> = Vec::new();
            // `processAllProgramFiles`: without root files there are no libraries and no automatic type directives.
            let mut without_file: Vec<(Visit, Problem)> = Vec::new();
            let mut libs_without_file: Vec<(Visit, Problem)> = Vec::new();
            let because = |reason: IncludeReason, name: &[u8]| Visit {
                reason,
                name: name.to_vec(),
                order: 0,
            };
            // They have their numbers, so the files of the project are numbered alike whichever of them are read.
            let mut waiting_roots: FxHashSet<FileId> = FxHashSet::default();
            let libs = lib_tasks(host, &resolver, options).filter(|_| has_root_files);
            for (reason, path, error) in libs {
                match error {
                    Some(code) => {
                        let message = reference_problem(options, code, &path);
                        libs_without_file.push((because(reason, &path), message));
                    }
                    None => {
                        let file =
                            numbers.add(&path, true, &mut modules, &mut depths, &mut all_found);
                        match waits_for_its_name(&path) {
                            true => drop(waiting_roots.insert(file)),
                            false => starts.push(file),
                        }
                    }
                }
            }
            let libs_end = starts.len();
            let mut root_of_start: Vec<u32> = Vec::new();
            // Missing root files have a task too.
            let mut missing_roots: Vec<&[u8]> = Vec::new();
            let names = collect_in_parallel(host, roots, |root, names| {
                names.push(root_file_name(host, options, root));
            });
            numbers.by_path.files.reserve(roots.len());
            // With room for what they import. It isn't touched unless it's needed.
            all_found.files.reserve(2 * roots.len());
            modules.reserve(2 * roots.len());
            for (index, (root, name)) in roots.iter().zip(names).enumerate() {
                match name {
                    // Nothing is read.
                    Ok(None) => {}
                    Ok(Some(found)) => {
                        let file =
                            numbers.add(&found, false, &mut modules, &mut depths, &mut all_found);
                        // The root files are the first of `rootTasks`, and the first task for a file name is the one that is loaded (`loadedTask`): it has no `libFile`.
                        all_found.files[file.idx()].is_lib = false;
                        if waits_for_its_name(&found) {
                            waiting_roots.insert(file);
                            continue;
                        }
                        root_of_start.push(index as u32);
                        starts.push(file);
                    }
                    Err(code) => {
                        missing_roots.push(root);
                        // The code of a compile build says what the program is made of. The list of its project doesn't.
                        if compile.is_none() {
                            let message = reference_problem(options, code, root);
                            let reason = IncludeReason::RootFile(index);
                            without_file.push((because(reason, root), message));
                        }
                    }
                }
            }
            without_file.append(&mut libs_without_file);
            // `collectFiles`, `seen[data]`: of the tasks for one path only the first is walked, and the `processingDiagnostics` of the others are dropped.
            let mut walked: FxHashSet<Vec<u8>> = FxHashSet::default();
            without_file
                .retain(|(visit, _)| walked.insert(to_path(&visit.name, case_sensitivity).into()));
            let roots_end = starts.len();
            // `addAutomaticTypeDirectiveTasks`: the last of `rootTasks`, for this file name.
            let containing_file = inside(&options.base_dir, INFERRED_TYPES_CONTAINING_FILE);
            let is_containing_file = |found: &FoundFile| {
                is_same_path(found.path.pretty, &containing_file, case_sensitivity)
            };
            let has_automatic_task =
                has_root_files && !all_found.files.iter().any(is_containing_file);
            let directives = if has_automatic_task {
                automatic_type_directives(host, &resolver, options)
            } else {
                Vec::new()
            };
            // Its entry in `taskDataByPath`.
            let mut automatic_task = None;
            if has_automatic_task && host.is_file(&containing_file) {
                let task = numbers.add(
                    &containing_file,
                    false,
                    &mut modules,
                    &mut depths,
                    &mut all_found,
                );
                // The last of `rootTasks` runs first.
                all_found.files[task.idx()].is_read = false;
                all_found.files[task.idx()].is_loaded = true;
                depths[task.idx()] = 0;
                automatic_task = Some(task);
            }
            let automatic_tracer = options.trace_resolution.then(Tracer::default);
            // `subTasks` of that task.
            let mut automatic: Vec<SubTask> = Vec::new();
            for name in &directives {
                match resolver.resolve_type_reference_and_id(
                    name,
                    &containing_file,
                    ResolutionMode::None,
                    automatic_tracer.as_ref(),
                ) {
                    Some((path, is_external, package_id)) => {
                        let file =
                            numbers.add(&path, false, &mut modules, &mut depths, &mut all_found);
                        automatic.push(SubTask {
                            file,
                            step: DepthStep::of(is_external),
                            package: all_found.package_of_task(file, package_id),
                        });
                    }
                    // `*` matches whatever exists.
                    None if name == b"*" => {}
                    None => {
                        let reason = IncludeReason::AutomaticTypeDirectiveFile(name.clone(), None);
                        let message = Problem::new(2688, &[name], ConfigLocation::Nowhere);
                        without_file.push((because(reason, b""), message));
                    }
                }
            }
            let seeds: Vec<(&'s [u8], bool)> = (0u32..)
                .zip(&all_found.files)
                .filter(|(file, found)| found.is_read && !waiting_roots.contains(&FileId(*file)))
                .map(|(_, found)| (found.path.pretty, found.is_lib))
                .collect();
            RootFiles {
                roots,
                listed_roots,
                starts,
                libs_end,
                roots_end,
                root_of_start,
                missing_roots,
                without_file,
                automatic_task,
                automatic_tracer,
                automatic,
                seeds,
            }
        };
        let mut root_files = None;
        let mut code_files = build.as_ref().map(|build| {
            build.load_code_files(spawn_background_readers, &early_prefetch, &mut || {
                if root_files.is_none() {
                    host.run_regions_inline(&mut || root_files = Some(find_root_files(None)));
                    let prefetch = early_prefetch.get_or_init(Prefetch::expecting_seeds);
                    let seeds = root_files.iter().flat_map(|found: &RootFiles| &found.seeds);
                    for &(path, is_lib) in seeds {
                        prefetch.add_seed(path, is_lib);
                    }
                    prefetch.finish_seeds();
                }
            })
        });
        steps.end("files of code");
        let mut root_files = match root_files {
            Some(found) => found,
            None => {
                let found = find_root_files(None);
                if let Some(prefetch) = early_prefetch.get() {
                    for &(path, is_lib) in &found.seeds {
                        prefetch.add_seed(path, is_lib);
                    }
                    prefetch.finish_seeds();
                }
                found
            }
        };
        if let RootFileNames::ListedAndFound(_, list_with_found) = root_file_names
            && let Some(roots) = list_with_found()
        {
            root_files = find_root_files(Some(session.keep(roots)));
            if let Some(prefetch) = early_prefetch.get() {
                for &(path, is_lib) in &root_files.seeds {
                    prefetch.add_seed(path, is_lib);
                }
            }
        }
        let RootFiles {
            roots,
            listed_roots,
            mut starts,
            libs_end,
            roots_end,
            root_of_start,
            missing_roots,
            without_file,
            automatic_task,
            automatic_tracer,
            mut automatic,
            seeds,
        } = root_files;
        // Each gets a number. A table that grows in an arena leaves every smaller one behind.
        let code_file_count = code_files.as_ref().map_or(0, |it| it.entries.len());
        numbers.by_path.files.reserve(code_file_count);
        modules.reserve(code_file_count);
        depths.reserve(code_file_count);
        all_found.files.reserve(code_file_count);
        let mut add = |path: &[u8],
                       is_lib: bool,
                       modules: &mut ModuleSlots<'s>,
                       depths: &mut Vec<u32>,
                       found: &mut Found<'s>| {
            numbers.add(path, is_lib, modules, depths, found)
        };
        let has_root_files = !roots.is_empty() || compile.is_some();
        let mut program_errors = Vec::new();
        // A file is checked under the project that governs it, and the globals and modules that its `types` declare are what it was written against.
        for project in build.iter().flat_map(|build| build.projects.naming_types()) {
            let build = build.as_ref().expect("a project governs a file of a build");
            let resolver = build.project_resolvers.resolver_for(&resolver, project);
            let containing_file = inside(&project.base_dir, INFERRED_TYPES_CONTAINING_FILE);
            for name in automatic_type_directives(host, resolver, project) {
                let mode = ResolutionMode::None;
                let found =
                    resolver.resolve_type_reference_and_id(&name, &containing_file, mode, None);
                if let Some((path, is_external, package_id)) = found {
                    let file = add(&path, false, &mut modules, &mut depths, &mut all_found);
                    if automatic.iter().all(|task| task.file != file) {
                        automatic.push(SubTask {
                            file,
                            step: DepthStep::of(is_external),
                            package: all_found.package_of_task(file, package_id),
                        });
                    }
                }
            }
        }
        // So are those that the files which it lists declare, whether or not anything imports them.
        for root in build
            .iter()
            .flat_map(|build| build.projects.list_files(host))
        {
            let Ok(Some(path)) = root_file_name(host, options, &root) else {
                continue;
            };
            let known = modules.len();
            let file = add(&path, false, &mut modules, &mut depths, &mut all_found);
            if file.idx() == known {
                automatic.push(SubTask {
                    file,
                    step: DepthStep::Level,
                    package: None,
                });
            }
        }
        starts.extend(automatic.iter().map(|task| task.file));

        // Imports that are resolved without adding the file to the program: they resolve if the
        // file is in the program for another reason.
        let mut only_found: Vec<(FileId, Atom, ResolutionMode, &[u8])> = Vec::new();
        // `processingDiagnostics` of the tasks for imported files with an extension that the
        // program doesn't support, each at the import: the file and the span.
        let mut unsupported: Vec<(FileId, u32, u32, Problem)> = Vec::new();
        // `singleThreadedWorkGroup.fns`: the tasks that `filesParser.start` has queued, each with
        // the `depth` it was called with. The task that's queued last runs first. With several
        // threads tsgo runs them in any order.
        // A root that a compile loads only because it may be evaluated is no text of the program's own. It begins where a file
        // of a package does, so that what the program also loads has the depth that it has without this root.
        let is_evaluated_text = |file: FileId| {
            let name = all_found.files[file.idx()].path.pretty;
            compile.is_some_and(|compile| compile.host.is_evaluated_text(name))
        };
        let mut queued: Vec<(SubTask, u32)> = (starts[libs_end..roots_end].iter())
            .chain(&starts[..libs_end])
            .map(|&file| SubTask {
                file,
                step: DepthStep::of(is_evaluated_text(file)),
                package: None,
            })
            .chain(automatic)
            .map(|task| (task, 0))
            .collect();
        // `subTasks` of the loaded tasks that may still start them: those that haven't yet, and those above depth 0,
        // which start them again when they are reached at a lower depth.
        let mut sub_tasks_of: FxHashMap<FileId, SubTasks> = FxHashMap::default();
        // `subTasks` of one file. Reused for the next.
        let mut sub_tasks: Vec<SubTask> = Vec::new();
        let mut package_json_info_cache = PackageJsonInfoCache::default();
        // `pathForLibFileResolutions`. The libraries of the options are resolved while `rootTasks` is built.
        let mut lib_resolutions: Vec<(Vec<u8>, Vec<DiagAndArgs>)> = Vec::new();
        if options.trace_resolution && has_root_files {
            for lib in &options.libs {
                trace_path_for_lib_file(
                    host,
                    &resolver,
                    options,
                    lib_file_stem(lib),
                    &mut package_json_info_cache,
                    &mut lib_resolutions,
                );
            }
        }
        // The last of `rootTasks` runs first.
        let mut automatic_traces = automatic_tracer
            .map(Tracer::into_traces)
            .unwrap_or_default();
        package_json_info_cache.get_package_json_infos(host, &mut automatic_traces);
        let early_prefetch = early_prefetch.into_inner();
        let prefetch = match early_prefetch.filter(Prefetch::finish_early_load) {
            Some(prefetch) => prefetch,
            None => Prefetch::new(seeds),
        };
        // Only a build has tasks that aren't among `seeds`.
        for found in (queued.iter().filter(|_| compile.is_some()))
            .map(|it| &all_found.files[it.0.file.idx()])
            .filter(|found| found.is_read)
        {
            prefetch.add_seed(found.path.pretty, found.is_lib);
        }
        let content_mapping = Mapping::new(host, options);
        let mapping = content_mapping.as_ref();
        // True once `files_are_found` has been called.
        let mut are_found = false;
        // Indexed by `FileId`. `Some` for a file that still needs `hir` and `bound`: its `Loaded::parse`, or `None` if
        // another file gets that parse.
        let mut parses_to_take: Vec<Option<Option<u32>>> = Vec::new();
        // Indexed by `Loaded::parse`.
        let mut is_parse_taken: Vec<bool> = Vec::new();
        // `Module::edges` of one file. Reused for the next.
        let mut edges: Vec<FileId> = Vec::new();
        let mut edges_to_build_outputs: Vec<(usize, FileId)> = Vec::new();
        let mut edges_if_built: FxHashMap<FileId, &'s [FileId]> = FxHashMap::default();
        let mut traces: Vec<Vec<DiagAndArgs>> = Vec::new();
        // `rootTasks`: the root files, the libraries, the automatic type directives (`None`) and
        // what they resolve to.
        let mut root_tasks: Vec<Option<FileId>> = (starts[libs_end..roots_end].iter())
            .chain(&starts[..libs_end])
            .map(|&start| Some(start))
            .chain([None])
            .chain(starts[roots_end..].iter().map(|&start| Some(start)))
            .collect();
        if let Some(code_files) = &mut code_files {
            let tables = RootTables {
                host,
                modules: &mut modules,
                depths: &mut depths,
                found: &mut all_found,
                queued: &mut queued,
                root_tasks: &mut root_tasks,
            };
            code_files.register(&prefetch, &mut add, tables);
        }
        let mut next_root_task = 0;
        // (the edges of a file, how many of them have been followed)
        let mut stack: Vec<(&[FileId], usize)> = Vec::new();
        let mut seen: Vec<bool> = Vec::new();
        // `redirectFilesByPath`: a copy of a package file, and the one that is in the program.
        let mut redirects: Vec<(FileId, FileId)> = Vec::new();
        // `redirectFilesByPath`: the name of a copy of a package file, and the copy that is kept.
        let mut package_copies: Vec<(&'s [u8], FileId)> = Vec::new();
        // The files that `collectFiles` reaches under more than one spelling of their name.
        let mut respelled: Vec<FileId> = Vec::new();
        // The `traceResolution` log, in order.
        let mut log: Vec<DiagAndArgs> = Vec::new();
        // Caches `add`'s result for each path, indexed by `KnownPath::number`.
        let mut files_by_number: Vec<Option<FileId>> = Vec::new();
        let mut add_numbered = |number: u32,
                                path: &[u8],
                                is_lib: bool,
                                modules: &mut ModuleSlots<'s>,
                                depths: &mut Vec<u32>,
                                found: &mut Found<'s>|
         -> FileId {
            if number == NOT_NUMBERED {
                return add(path, is_lib, modules, depths, found);
            }
            let at = number as usize;
            if at >= files_by_number.len() {
                files_by_number.resize(at + 1, None);
            }
            *files_by_number[at].get_or_insert_with(|| add(path, is_lib, modules, depths, found))
        };
        let last_root = starts[..roots_end].iter().max().copied();
        // Runs on this thread while the other threads load. See `prefetch_files`.
        let mut put_in_order = |all_are_loaded: &mut dyn FnMut()| {
            // Loading has already finished, so nothing runs concurrently. Report that before
            // ordering any file.
            if prefetch.is_done() {
                all_are_loaded();
                are_found = true;
                files_are_found(resolving.allocated_bytes());
            }
            'load: loop {
                // `singleThreadedWorkGroup.RunAndWait`. The body is the function that
                // `filesParser.start` queues for a task.
                while let Some((task, depth)) = queued.pop() {
                    let is_elided = |task: SubTask, depth: u32| {
                        task.step == DepthStep::DownUnlessTooDeep
                            && depth > options.max_node_module_js_depth
                    };
                    let data = all_found.files[task.file.idx()].first;
                    // "Propagate packageId to data if we have one and data doesn't yet"
                    let found = &mut all_found.files[data.idx()];
                    found.package = found.package.or(task.package);
                    // A copy of the package doesn't take the place of what is being built.
                    if let Some(package) = found.package
                        && options.build_files.own_inputs.contains(found.path.pretty)
                    {
                        let named = *found.named.get_or_insert(data);
                        all_found.retained_copies[package as usize].get_or_insert(named);
                    }
                    let depth = depth + task.step.levels();
                    // "If we're seeing this task at a lower depth than before, reprocess its subtasks to
                    // ensure they are loaded."
                    let starts_sub_tasks = depth < depths[data.idx()];
                    if starts_sub_tasks {
                        depths[data.idx()] = depth;
                    }
                    if is_elided(task, depth) {
                        continue;
                    }
                    all_found.files[data.idx()].is_loaded = true;
                    // `data.tasks`
                    let tasks = [data, task.file];
                    for id in &tasks[usize::from(data == task.file)..] {
                        let FoundFile {
                            path: Path { pretty: path, .. },
                            is_lib,
                            is_read,
                            ..
                        } = all_found.files[id.idx()];
                        if !is_read {
                            continue;
                        }
                        if modules[id.idx()].is_some() {
                            if starts_sub_tasks && let Some(known) = sub_tasks_of.get_mut(id) {
                                known.has_started = true;
                                queued.extend(known.tasks.iter().map(|&task| (task, depth)));
                            }
                            continue;
                        }
                        let of_code = code_files.as_mut().zip(build.as_ref()).and_then(
                            |(code_files, build)| {
                                code_files.take_loaded_into_types_program(build, arena, *id)
                            },
                        );
                        let mut loaded = of_code.or_else(|| prefetch.take(path, is_lib));
                        if loaded.is_none() {
                            // `prefetch_files` couldn't predict this file. Load it now, along with the
                            // unpredicted files of the queued tasks.
                            prefetch.wait();
                            all_are_loaded();
                            let is_prefetched = |found: &FoundFile<'s>| {
                                prefetch.has(found.path.pretty, found.is_lib)
                            };
                            let mut missing: Vec<FileId> = (queued.iter())
                                .filter(|it| !is_elided(it.0, it.1 + it.0.step.levels()))
                                .map(|it| all_found.files[it.0.file.idx()].first)
                                .chain([*id])
                                .filter(|file| modules[file.idx()].is_none())
                                .filter(|&file| !CodeFiles::has_loaded(&code_files, file))
                                .collect();
                            missing.shared_sort_unstable();
                            missing.dedup();
                            let missing: Vec<&FoundFile> = (missing.iter())
                                .map(|file| &all_found.files[file.idx()])
                                .filter(|&found| found.is_read && !is_prefetched(found))
                                .collect();
                            let results: Vec<Guarded<Option<Box<Loaded>>>> =
                                missing.iter().map(|_| Guarded::new(None)).collect();
                            let paths: Vec<&[u8]> =
                                missing.iter().map(|it| it.path.pretty).collect();
                            host.parallel(paths.len(), &|at| {
                                let text = read_to_load(host, mapping, build.is_some(), paths[at]);
                                *results[at].lock() = Some(Box::new(Self::load_one(
                                    session,
                                    session.arena(),
                                    run,
                                    host,
                                    &resolver,
                                    options,
                                    &atoms,
                                    mapping,
                                    paths[at],
                                    missing[at].is_lib,
                                    false,
                                    text,
                                    build.as_ref(),
                                    &|_| (),
                                )));
                            });
                            for (&path, result) in paths.iter().zip(results) {
                                if let Some(loaded) = result.lock().take() {
                                    prefetch.insert(path, loaded);
                                }
                            }
                            loaded = prefetch.remove(path);
                        }
                        let Some(loaded) = loaded else {
                            continue;
                        };
                        let mut loaded = *loaded;
                        sub_tasks.clear();
                        let numbers = loaded.reference_numbers.iter().copied();
                        let numbers = numbers.chain(std::iter::repeat(NOT_NUMBERED));
                        for (reference, number) in loaded.references.iter().zip(numbers) {
                            let &(path, is_lib, increases_depth, package_id) = reference;
                            let file = add_numbered(
                                number,
                                path,
                                is_lib,
                                &mut modules,
                                &mut depths,
                                &mut all_found,
                            );
                            sub_tasks.push(SubTask {
                                file,
                                step: DepthStep::of(increases_depth),
                                package: all_found.package_of_task(file, package_id),
                            });
                        }
                        for &(start, end, path, code) in &loaded.unread_references {
                            // Only one task loads the file, so report this once, however many files
                            // refer to it.
                            let file_name = displayed_path(path);
                            let is_about_it = |message: &Problem| message.args[0] == *file_name;
                            let is_for_its_path =
                                |task: &Visit| is_same_path(&task.name, path, case_sensitivity);
                            if !unsupported.iter().any(|it| is_about_it(&it.3))
                                && !without_file.iter().any(|it| is_for_its_path(&it.0))
                            {
                                let problem = reference_problem(options, code, path);
                                unsupported.push((*id, start, end, problem));
                            }
                        }
                        // `load_one` created an empty map in another thread's arena. Replace it
                        // with one in this thread's.
                        loaded.module.imports = ArenaHashMap::with_capacity_and_hasher_in(
                            loaded.imports.len(),
                            FxBuild,
                            arena,
                        );
                        for resolution in &loaded.imports {
                            let &Resolution {
                                spec,
                                mode,
                                path,
                                increases_depth,
                                is_importable,
                                ..
                            } = resolution;
                            let Some(number) = resolution.file_to_add else {
                                if is_importable {
                                    only_found.push((*id, spec, mode, path));
                                }
                                continue;
                            };
                            if let Some(UnsupportedExtension { code, span }) =
                                resolution.unsupported_extension
                            {
                                // Only one task loads the file, so report this once, however many
                                // files refer to it.
                                if let Some((pos, end)) = span
                                    && !(unsupported.iter())
                                        .any(|it| it.3.args[0] == *displayed_path(path))
                                {
                                    let problem = reference_problem(options, code, path);
                                    unsupported.push((*id, pos, end, problem));
                                }
                                continue;
                            }
                            let file = add_numbered(
                                number,
                                path,
                                false,
                                &mut modules,
                                &mut depths,
                                &mut all_found,
                            );
                            if is_importable {
                                loaded.module.imports.insert((spec, mode), file);
                            }
                            if Some(all_found.files[file.idx()].first) <= last_root
                                && loaded.module.build_output_imports.contains(&(spec, mode))
                            {
                                edges_to_build_outputs.push((sub_tasks.len(), file));
                                continue;
                            }
                            sub_tasks.push(SubTask {
                                file,
                                step: DepthStep::of_import(host, path, increases_depth),
                                package: all_found.package_of_task(file, resolution.package_id),
                            });
                        }
                        for &path in &loaded.supplemental {
                            sub_tasks.push(SubTask {
                                file: add_numbered(
                                    NOT_NUMBERED,
                                    path,
                                    false,
                                    &mut modules,
                                    &mut depths,
                                    &mut all_found,
                                ),
                                step: DepthStep::Level,
                                package: None,
                            });
                        }
                        edges.clear();
                        edges.extend(sub_tasks.iter().map(|task| task.file));
                        loaded.module.edges = slice_in(&edges, arena);
                        if !edges_to_build_outputs.is_empty() {
                            for (at, file) in edges_to_build_outputs.drain(..).rev() {
                                edges.insert(at, file);
                            }
                            edges_if_built.insert(*id, slice_in(&edges, arena));
                        }
                        if options.trace_resolution {
                            // A library gets its `SourceFileMetaData` without a lookup.
                            if !is_lib {
                                package_json_info_cache.load_source_file_meta_data(host, path);
                            }
                            let mut file_trace = std::mem::take(&mut loaded.type_resolutions_trace);
                            package_json_info_cache.get_package_json_infos(host, &mut file_trace);
                            for &(kind, value, ..) in &loaded.module.trees.get_mut().hir.references
                            {
                                if kind == ReferenceKind::Lib
                                    && !options.no_lib
                                    && let Some(lib) =
                                        referenced_lib(host, options, atoms.bytes(value))
                                {
                                    trace_path_for_lib_file(
                                        host,
                                        &resolver,
                                        options,
                                        &lib,
                                        &mut package_json_info_cache,
                                        &mut lib_resolutions,
                                    );
                                }
                            }
                            let import_trace = &mut loaded.resolutions_trace;
                            package_json_info_cache.get_package_json_infos(host, import_trace);
                            file_trace.append(import_trace);
                            traces.resize_with(traces.len().max(id.idx() + 1), Vec::new);
                            traces[id.idx()] = file_trace;
                        }
                        loaded.module.path = all_found.files[id.idx()].path;
                        all_found.files[id.idx()].parse = loaded.parse;
                        all_found.files[id.idx()].edges = loaded.module.edges;
                        modules[id.idx()] = Some(loaded.module);
                        // `w.start(loader, taskByFileName.subTasks, data.lowestDepth)`
                        if starts_sub_tasks {
                            queued.extend(sub_tasks.iter().map(|&task| (task, depth)));
                        }
                        if !starts_sub_tasks || depth > 0 {
                            let known = SubTasks {
                                tasks: sub_tasks.clone(),
                                has_started: starts_sub_tasks,
                            };
                            sub_tasks_of.insert(*id, known);
                        }
                    }
                }
                // Copies of a package file share a parse. It can only be taken once all files are loaded.
                prefetch.wait();
                all_are_loaded();
                if !std::mem::replace(&mut are_found, true) {
                    files_are_found(resolving.allocated_bytes());
                }
                // Tests and examples don't change the order, which decides between overloads and between copies.
                if !edges_if_built.is_empty() {
                    let files = (0u32..).zip(&all_found.files);
                    let built =
                        files.filter(|it| options.build_files.built.contains(it.1.path.text));
                    let mut pending: Vec<FileId> = built.map(|it| FileId(it.0)).collect();
                    let mut is_built = vec![false; modules.len()];
                    while let Some(file) = pending.pop() {
                        if !std::mem::replace(&mut is_built[file.idx()], true)
                            && let Some(module) = &mut modules[file.idx()]
                        {
                            module.edges = edges_if_built.remove(&file).unwrap_or(module.edges);
                            all_found.files[file.idx()].edges = module.edges;
                            pending.extend(module.edges);
                        }
                    }
                }
                // The part of `collectFiles` that logs and picks which copy of a package file is in the program.
                // `declaration_order` does the ordering.
                seen.resize(modules.len(), false);
                traces.resize_with(modules.len(), Vec::new);
                parses_to_take.resize(modules.len(), None);
                loop {
                    let file = match stack.last_mut() {
                        Some(top) => {
                            let Some(&edge) = top.0.get(top.1) else {
                                stack.pop();
                                continue;
                            };
                            top.1 += 1;
                            edge
                        }
                        None => {
                            let Some(&task) = root_tasks.get(next_root_task) else {
                                if let Some(code_files) = &mut code_files {
                                    code_files.install_remaining_files(
                                        arena,
                                        &mut modules,
                                        &mut depths,
                                        &all_found,
                                        &mut seen,
                                    );
                                }
                                break 'load;
                            };
                            next_root_task += 1;
                            let Some(start) = task else {
                                log.append(&mut automatic_traces);
                                continue;
                            };
                            start
                        }
                    };
                    let FoundFile {
                        path: Path { pretty: path, .. },
                        first,
                        ..
                    } = all_found.files[file.idx()];
                    // `!task.loaded`
                    if !all_found.files[first.idx()].is_loaded {
                        continue;
                    }
                    // `seen[data]`
                    let named = *all_found.files[first.idx()].named.get_or_insert(file);
                    if named != file {
                        respelled.push(named);
                        if !std::mem::replace(&mut seen[file.idx()], true) {
                            redirects.push((file, named));
                        }
                        continue;
                    }
                    if seen[file.idx()] {
                        continue;
                    }
                    // `packageIdToSourceFile != nil && data.packageId.Name != ""`
                    if !options.retains_duplicate_packages
                        && let Some(package) = all_found.files[first.idx()].package
                        && (compile.is_none() || crate::resolve::is_declaration_file_name(path))
                    {
                        let retained_copy =
                            *all_found.retained_copies[package as usize].get_or_insert(file);
                        if retained_copy != file {
                            seen[file.idx()] = true;
                            redirects.push((file, retained_copy));
                            package_copies.push((path, retained_copy));
                            log.append(&mut traces[file.idx()]);
                            continue;
                        }
                    }
                    if Some(file) == automatic_task {
                        log.append(&mut automatic_traces);
                    } else if modules[file.idx()].is_none() {
                        // This copy is the one that's kept, but it hasn't been read. Queue its task again as if for the
                        // first time, then repeat this step.
                        match stack.last_mut() {
                            Some(top) => top.1 -= 1,
                            None => next_root_task -= 1,
                        }
                        all_found.files[file.idx()].is_read = true;
                        let task = SubTask {
                            file,
                            step: DepthStep::Level,
                            package: None,
                        };
                        queued.push((task, std::mem::replace(&mut depths[first.idx()], u32::MAX)));
                        continue 'load;
                    }
                    // This copy is in the program. Another file that shares the `Parse` has already taken it if the
                    // tasks gave them different package ids.
                    if let Some(slot) = all_found.files[file.idx()].parse.take() {
                        let at = slot as usize;
                        is_parse_taken.resize(is_parse_taken.len().max(at + 1), false);
                        let is_taken = std::mem::replace(&mut is_parse_taken[at], true);
                        parses_to_take[file.idx()] = Some((!is_taken).then_some(slot));
                    }
                    seen[file.idx()] = true;
                    log.append(&mut traces[file.idx()]);
                    // Sub tasks that were never started aren't loaded.
                    let has_started = sub_tasks_of.get(&file).is_none_or(|it| it.has_started);
                    let edges = match modules[file.idx()].as_ref().filter(|_| has_started) {
                        Some(_) => all_found.files[file.idx()].edges,
                        None if Some(file) == automatic_task => &starts[roots_end..],
                        None => &[],
                    };
                    stack.push((edges, 0));
                }
            }
        };
        steps.end("root files, numbers of the files of code");
        Self::prefetch_files(
            session,
            run,
            host,
            &resolver,
            options,
            &atoms,
            mapping,
            build.as_ref(),
            &prefetch,
            &mut put_in_order,
        );
        steps.end("files of types, in order");
        // Every file is loaded, so the mappers get no more requests from this program.
        let closed_mapping = content_mapping.map(|mapping| mapping.project.close());
        let closed_mapping = closed_mapping.unwrap_or_default();
        let FileNumbers {
            mut by_path,
            by_name,
            ..
        } = numbers;
        drop(by_name);
        // The task for the automatic type directives isn't a file.
        if let Some(task) = automatic_task {
            seen[task.idx()] = false;
        }
        for (file, known) in sub_tasks_of {
            if !known.has_started
                && let Some(module) = &mut modules[file.idx()]
            {
                module.edges = &[];
            }
        }
        // A spelling that `collectFiles` never reached still names the same file.
        for (task, found) in all_found.files.iter().enumerate() {
            if let Some(named) = all_found.files[found.first.idx()].named
                && named.idx() != task
                && !std::mem::replace(&mut seen[task], true)
            {
                redirects.push((FileId(task as u32), named));
            }
        }
        respelled.shared_sort_unstable();
        respelled.dedup();
        // Only the files that `collectFiles` reached are in the program, and only one copy of a
        // package file. The paths of the other copies map to that copy.
        if !redirects.is_empty() || !seen.iter().all(|&is_seen| is_seen) {
            let mut is_retained = seen;
            for &(copy, _) in &redirects {
                is_retained[copy.idx()] = false;
            }
            let mut renumbered: Vec<Option<FileId>> = vec![None; modules.len()];
            let retained_files = (0..modules.len()).filter(|&file| is_retained[file]);
            for (new, old) in retained_files.enumerate() {
                renumbered[old] = Some(FileId(new as u32));
            }
            for &(copy, retained_copy) in &redirects {
                renumbered[copy.idx()] = renumbered[retained_copy.idx()];
                // `lowestDepth` belongs to the path, however it is spelled. A copy of a package
                // file has its own.
                depths[retained_copy.idx()] =
                    depths[all_found.files[retained_copy.idx()].first.idx()];
            }
            if let Some(code_files) = &mut code_files {
                code_files.renumber(&renumbered);
            }
            let renumber = |file: FileId| renumbered[file.idx()].unwrap_or(file);
            let mut file = 0;
            modules.retain(|_| {
                file += 1;
                is_retained[file - 1]
            });
            each_module(host, &mut modules, &|_, module| {
                // An elided task doesn't load anything, so edges to it are dropped. `collectFiles`
                // continues from the task for the automatic type directives to its sub tasks, so an
                // edge to that task becomes edges to them.
                let mut edges: SmallVec<[FileId; 32]> = SmallVec::new();
                for edge in module.edges {
                    let tasks = match Some(*edge) == automatic_task {
                        true => &starts[roots_end..],
                        false => std::slice::from_ref(edge),
                    };
                    for task in tasks {
                        if let Some(new) = renumbered[task.idx()] {
                            edges.push(new);
                        }
                    }
                }
                module.edges = slice_in(&edges, session.arena());
                (module.imports).retain(|_, target| match renumbered[target.idx()] {
                    Some(new) => {
                        *target = new;
                        true
                    }
                    None => false,
                });
            });
            let mut file = 0;
            depths.retain(|_| {
                file += 1;
                is_retained[file - 1]
            });
            let mut file = 0;
            parses_to_take.retain(|_| {
                file += 1;
                is_retained[file - 1]
            });
            by_path
                .files
                .retain(|_, file| match renumbered[file.idx()] {
                    Some(new) => {
                        *file = new;
                        true
                    }
                    None => false,
                });
            for file in respelled
                .iter_mut()
                .chain(package_copies.iter_mut().map(|it| &mut it.1))
            {
                *file = renumber(*file);
            }
            only_found.retain_mut(|(file, ..)| {
                let is_in_program = is_retained[file.idx()];
                *file = renumber(*file);
                is_in_program
            });
            unsupported.retain_mut(|(file, ..)| {
                let is_in_program = is_retained[file.idx()];
                *file = renumber(*file);
                is_in_program
            });
            for start in &mut starts {
                *start = renumber(*start);
            }
        }
        program_errors.extend(resolver.resolution_problems());
        for (id, spec, mode, path) in only_found {
            if let Some(target) = by_path.get(path)
                && let Some(module) = &mut modules[id.idx()]
            {
                module.imports.insert((spec, mode), target);
            }
        }
        // `redirectFilesByPath`: the paths that alias a file that is stored under another path.
        let retained_copy_ids: FxHashSet<FileId> = package_copies.iter().map(|it| it.1).collect();
        let names_of_copies: FxHashSet<&[u8]> = package_copies.iter().map(|it| it.0).collect();
        let mut redirect_targets: ArenaHashMap<'s, FileId, &'s [&'s [u8]]> = map_in(arena);
        if !retained_copy_ids.is_empty() {
            let mut duplicates: FxHashMap<FileId, Vec<&'s [u8]>> = FxHashMap::default();
            for &(path, id) in &package_copies {
                duplicates.entry(id).or_default().push(path);
            }
            // What is being built is named by its own path.
            let is_built = |it: &Module| options.build_files.own_inputs.contains(it.file_name());
            duplicates.retain(|id, _| !modules[id.idx()].as_ref().is_some_and(|it| is_built(it)));
            for (id, mut paths) in duplicates {
                paths.shared_sort();
                redirect_targets.insert(id, slice_in(&paths, arena));
            }
        }
        // `tasksSeenByNameIgnoreCase`
        let hash_of_name = |name: &[u8]| match name.is_ascii() {
            true => bun_wyhash::hash_ascii_lowercase(0, name),
            false => bun_wyhash::hash_ascii_lowercase(0, &to_file_name_lower_case(name)),
        };
        let is_relative_name = |spec: Atom| is_relative(atoms.bytes(spec));
        let count = modules.len();
        let is_referred_to: Vec<AtomicBool> = (0..count).map(|_| AtomicBool::new(false)).collect();
        // Ambient modules with `export .. from "./relative"` (2439), and ambient modules and files with
        // `export .. from "a" with { type: 1 }` (2858). The other errors reported there depend on which files import
        // from them (`Checker::modules_is_imported_by_name`).
        let ambient_with_unresolved_reexports: Guarded<Vec<Atom>> = Guarded::new(Vec::new());
        let files_with_unresolved_reexports: Guarded<FxHashSet<FileId>> =
            Guarded::new(Default::default());
        let has_type_only_stars = AtomicBool::new(false);
        // `Checker::file_of_own_package` finds a file that no import resolves to.
        let may_be_imported_by_name = options.build_files.publishes_types;
        let summaries: Vec<Guarded<Option<ModuleSummary<'s>>>> =
            (0..count).map(|_| Guarded::new(None)).collect();
        steps.end("files that stay, with their new numbers");
        // All the work on a module that doesn't involve other modules. A module is thousands of bytes, so each
        // single-threaded walk over all of them costs at least one cache miss per module.
        each_module(host, &mut modules, &|at, module| {
            // The arena of the thread that runs this closure.
            let own = session.arena();
            if let Some(slot) = parses_to_take[at] {
                let parse = slot.and_then(|slot| prefetch.take_parse(slot));
                Self::set_parse(own, host, options, &atoms, module, parse);
            }
            if let Some(code_files) = &code_files {
                code_files.finish_module(FileId(at as u32), module, own);
            }
            module.is_from_external_library = depths[at] > 0;
            // `GetSourceFileForResolvedModule`: an import of a referenced project's source resolves to its declaration
            // file, if that file is in the program.
            let mut built_imports = Vec::new();
            if !module.unbuilt_imports.is_empty() {
                let reference_imports = module.unbuilt_imports.iter().copied();
                let (built, unbuilt): (Vec<_>, Vec<_>) =
                    reference_imports.partition(|it| module.imports.contains_key(&(it.0, it.1)));
                let targets = built.iter().map(|it| (it.3, module.imports[&(it.0, it.1)]));
                built_imports.extend(targets);
                let mut redirected = module.redirected_imports.to_vec();
                redirected.extend(built.into_iter().map(|it| (it.0, it.1, it.3)));
                module.redirected_imports = few_in(redirected, own);
                module.unbuilt_imports = few_in(unbuilt, own);
            }
            if !retained_copy_ids.is_empty() {
                let mut added = Vec::new();
                for (&(spec, mode), target) in &module.imports {
                    if !retained_copy_ids.contains(target) {
                        continue;
                    }
                    let (resolver, from) =
                        CodeLoadContext::resolver_of_module(build.as_ref(), &resolver, module);
                    if let Some(found) = resolver.resolve_module_name(atoms.bytes(spec), from, mode)
                        && names_of_copies.contains(found.file_name)
                    {
                        added.push((spec, mode, atoms.intern(found.file_name)));
                    }
                }
                if !added.is_empty() {
                    // `imports` is in another order in every run, and `Resolution::links` hashes this list.
                    added.shared_sort_by_key(|it| (atoms.bytes(it.0), it.1 as u8));
                    let mut redirected = module.redirected_imports.to_vec();
                    redirected.append(&mut added);
                    module.redirected_imports = few_in(redirected, own);
                }
            }
            let (module, trees) = (&module.module, module.trees.get_mut());
            keep_list(session, &mut trees.hir.diagnostics);
            keep_list(session, &mut trees.hir.jsdoc_member_comments);
            keep_list(session, &mut trees.hir.jsdoc_param_errors);
            // The merge appends symbols on the thread that called `load`, so move these lists to its arena. No other
            // list of a module grows after this.
            trees.bound.symbols.transfer_to(arena);
            transfer_arena(&mut trees.transient_symbols, arena);
            let (hir, bound) = (&trees.hir, &trees.bound);
            let target_count = module.edges.len() + module.imports.len() + module.code_edges.len();
            let mut targets: Vec<FileId> = Vec::with_capacity(target_count);
            targets.extend_from_slice(module.edges);
            targets.extend(module.imports.values().copied());
            targets.extend_from_slice(module.code_edges);
            let targets_of_declarations = match module.is_in_types_program {
                true => targets.len() - module.code_edges.len(),
                false => targets.len(),
            };
            for target in &targets {
                // A store would take the cache line away from every other thread.
                if !is_referred_to[target.idx()].load(Ordering::Relaxed) {
                    is_referred_to[target.idx()].store(true, Ordering::Relaxed);
                }
            }
            for declared in hir.modules.iter() {
                let ModuleName::String(name) = declared.name else {
                    continue;
                };
                let has_one = hir.ids(declared.body).any(|s| match hir[s].kind {
                    StmtKind::ExportNamed(x) if is_relative_name(hir[x].spec) => true,
                    StmtKind::ExportStar { spec, .. } if is_relative_name(spec) => true,
                    _ => is_reexport_with_invalid_attributes(hir, s),
                });
                if has_one {
                    ambient_with_unresolved_reexports.lock().push(name);
                }
            }
            if module.facts.has_reexports_with_invalid_attributes {
                let file = FileId(at as u32);
                files_with_unresolved_reexports.lock().insert(file);
            }
            // `getAlternativeContainingModules` searches the exports of every module of the
            // program for a symbol.
            let is_alternative_container = options.emits_declarations
                && hir.stmts.iter().any(|statement| match statement.kind {
                    StmtKind::ExportNamed(_) | StmtKind::ExportStar { .. } => true,
                    StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => {
                        expression_is_alias(hir, e)
                    }
                    StmtKind::ImportEquals(it) => hir[it].flags.contains(Flags::EXPORT),
                    _ => false,
                });
            // `checkExternalModuleExports` for a file with an `export *` reports in other files,
            // which look for such a file (`Checker::is_export_of_file_checked_before`).
            let may_be_leaf = module.adds_no_globals
                && !is_alternative_container
                && !may_be_imported_by_name
                && bound.export_stars.is_empty();
            let is_type_only = |&(_, star): &(SymbolId, StmtId)| {
                matches!(
                    hir[star].kind,
                    StmtKind::ExportStar {
                        type_only: true,
                        ..
                    }
                )
            };
            if bound.export_stars.iter().any(is_type_only) {
                has_type_only_stars.store(true, Ordering::Relaxed);
            }
            let may_be_unread = module.adds_no_globals
                && !is_alternative_container
                && code_files.is_some()
                && module.compiled.is_none()
                && matches!(hir.kind, FileKind::Code(_));
            let declares_globals = !module.is_module()
                || hir.script_for_project == Some(ScriptContent::CodeAndDeclarations)
                || !bound.global_augmentations.is_empty()
                || !bound.umd_globals.is_empty()
                || !bound.pattern_ambient_modules.is_empty();
            let exports = match bound.file_symbol.idx() < bound.symbols.len() {
                true => bound.table(bound.symbol(bound.file_symbol).exports),
                false => &[],
            };
            let exported = exports.iter().map(|it| it.1);
            let mut aliases = exported
                .filter(|&it| bound.symbol_flags(it).contains(SymFlags::ALIAS))
                .peekable();
            let is_property = |&decl: &Decl| {
                alias_like_expression(hir, decl)
                    .is_some_and(|e| !matches!(hir[e].kind, ExprKind::Ident(_)))
            };
            *summaries[at].lock() = Some(ModuleSummary {
                file_name: module.file_name(),
                package_json_directory: module.package_json_directory,
                may_be_emitted: source_file_may_be_emitted(options, module, case_sensitivity),
                hash_of_name: match case_sensitivity {
                    CaseSensitivity::Sensitive => hash_of_name(module.file_name()),
                    CaseSensitivity::Insensitive => 0,
                },
                symbols: bound.symbols.len(),
                identifiers: module.identifiers,
                type_nodes: hir.types.len() as u32,
                edges: module.edges,
                is_lib: module.is_lib(),
                extent: bound.extent,
                targets,
                built_imports,
                may_be_leaf,
                lists_declarations_for_every_task: module.compiled.is_some()
                    && BuiltinTypeSymbols::can_list_declarations_of(hir),
                may_be_unread,
                is_unread_unless_reached: false,
                declares_globals: declares_globals || !bound.ambient_modules.is_empty(),
                only_augments_modules: !declares_globals,
                is_commonjs: module.facts.has_commonjs_indicator
                    || exports.iter().any(|it| it.0 == known::export_equals),
                exports_aliases: module.facts.has_export_stars || aliases.peek().is_some(),
                exports_property: aliases.any(|it| bound.symbol(it).decls.iter().any(is_property)),
                targets_of_declarations,
            });
            // `Files::settle_text`
            if !may_be_unread {
                trees.keep_text(session);
            }
        });
        steps.end("each module by itself");
        let mut modules: ArenaVec<'s, ModuleCell<'s>> = vec_from_iter_in(
            (modules.into_iter()).map(|module| ModuleCell::new(module.unwrap())),
            arena,
        );
        let mut summaries: Vec<ModuleSummary<'s>> = (summaries.into_iter())
            .map(|mut summary| summary.get_mut().take().unwrap())
            .collect();
        // For each declaration file that's read instead of a source: a name of that source.
        let mut redirected_from: FxHashMap<FileId, Atom> = FxHashMap::default();
        for (&start, &root) in starts[libs_end..roots_end].iter().zip(&root_of_start) {
            let root = &roots[root as usize];
            if options.parse_file_redirect(root).is_some() {
                redirected_from.insert(start, atoms.intern(root));
            }
        }
        // Each source's task has its own `seen[data]`, so a second source for one target counts as
        // a second spelling of its name.
        let mut redirect = |source: Atom, target: FileId| {
            if *redirected_from.entry(target).or_insert(source) != source
                && !respelled.contains(&target)
            {
                respelled.push(target);
            }
        };
        let has_redirects = !options.referenced_projects.is_empty() && !options.no_resolve;
        for module in modules.iter().filter(|_| has_redirects) {
            let from = module.file_name();
            for &(kind, value, ..) in &module.trees().hir.references {
                if kind != ReferenceKind::Path {
                    continue;
                }
                let name = referenced_path(atoms.bytes(value), from);
                let Ok(source) = referenced_file(host, options, &name, from) else {
                    continue;
                };
                let output = options.parse_file_redirect(&source);
                if let Some(target) = output.and_then(|output| by_path.get(output)) {
                    redirect(atoms.intern(&source), target);
                }
            }
        }
        for &(source, target) in summaries.iter().flat_map(|summary| &summary.built_imports) {
            redirect(source, target);
        }
        for (target, source) in redirected_from {
            modules[target.idx()].project_reference_source = source;
        }
        let ambient_with_unresolved_reexports =
            std::mem::take(&mut *ambient_with_unresolved_reexports.lock());
        let files_with_unresolved_reexports =
            std::mem::take(&mut *files_with_unresolved_reexports.lock());
        let has_star = |name: &Atom| strings::contains_char(atoms.bytes(*name), b'*');
        let reexporting = || ambient_with_unresolved_reexports.iter().copied();
        let patterns: Vec<Atom> = reexporting().filter(has_star).collect();
        let names: FxHashSet<Atom> = reexporting().filter(|name| !has_star(name)).collect();
        let matches_pattern = |spec: Atom, name: Atom| {
            let (name, text) = (atoms.bytes(name), atoms.bytes(spec));
            let star = strings::index_of_char_usize(name, b'*').unwrap_or(name.len());
            let (prefix, suffix) = (&name[..star], name.get(star + 1..).unwrap_or_default());
            text.len() >= prefix.len() + suffix.len()
                && text.starts_with(prefix)
                && text.ends_with(suffix)
        };
        let is_reexporting = |spec: Atom| {
            names.contains(&spec) || patterns.iter().any(|&name| matches_pattern(spec, name))
        };
        let imports_from_one = |hir: &hir::File<'s>, bound: &Bound<'s>| match bound.extent {
            _ if ambient_with_unresolved_reexports.is_empty() => false,
            // The tree of a module that waits may be gone. These are the names in its import and export statements.
            BindExtent::Unbound => bound.specifiers.iter().any(|&it| is_reexporting(it)),
            BindExtent::Whole | BindExtent::Part => {
                hir.imports.iter().any(|it| is_reexporting(it.spec))
                    || hir.exports.iter().any(|it| is_reexporting(it.spec))
            }
        };
        if !ambient_with_unresolved_reexports.is_empty()
            || !files_with_unresolved_reexports.is_empty()
        {
            for module in &mut modules {
                let trees = module.trees();
                let mut imports = module.imports.values();
                module.imports_from_unresolved_reexports = imports
                    .any(|target| files_with_unresolved_reexports.contains(target))
                    || imports_from_one(&trees.hir, &trees.bound);
            }
        }
        // `Files::new_symbol` adds symbols that no file declares to the first file's symbols, so
        // the first file is never a leaf. No file is one if a task reads them all before they are checked
        // (`Checker::transform_before_check`).
        let may_have_leaves = !options.emits_first;
        #[cfg(feature = "baselines")]
        let may_have_leaves = may_have_leaves
            && !matches!(
                options.visits,
                crate::resolve::Visits::AfterQuestions(_) | crate::resolve::Visits::WithoutCheck(_)
            );
        for (i, summary) in summaries.iter().enumerate().skip(1) {
            if summary.may_be_leaf && may_have_leaves && !is_referred_to[i].load(Ordering::Relaxed)
            {
                let module = &mut modules[i];
                module.tree_readers = match (
                    module.imports_from_unresolved_reexports,
                    summary.lists_declarations_for_every_task,
                ) {
                    (true, _) => TreeReaders::Referrers,
                    (false, false) => TreeReaders::OwnTask,
                    (false, true) => TreeReaders::EveryTask,
                };
            }
        }
        let may_be_unread = summaries
            .iter_mut()
            .zip(&modules)
            .filter(|it| it.0.may_be_unread);
        for (summary, module) in may_be_unread {
            summary.is_unread_unless_reached = !module.imports_from_unresolved_reexports;
        }
        // What is bound looks into what it refers to.
        let waits = |file: usize| {
            file != 0
                && summaries[file].extent == BindExtent::Unbound
                && summaries[file].is_unread_unless_reached
        };
        #[derive(Copy, Clone, PartialEq, PartialOrd)]
        enum Read {
            No,
            /// `BindExtent::Part`, and no other file that is read names it.
            Part,
            Whole,
        }
        let is_all_read =
            (0..count).all(|file| !waits(file) && summaries[file].extent != BindExtent::Part);
        let mut is_read = vec![if is_all_read { Read::Whole } else { Read::No }; count];
        let others = (0..count).filter(|&file| !is_all_read && !waits(file));
        let mut pending: Vec<(FileId, bool)> =
            others.map(|file| (FileId(file as u32), false)).collect();
        while let Some((file, is_named)) = pending.pop() {
            let module = &modules[file.idx()];
            let now = match module.trees().bound.extent == BindExtent::Part && !is_named {
                true => Read::Part,
                false => Read::Whole,
            };
            if is_read[file.idx()] >= now {
                continue;
            }
            is_read[file.idx()] = now;
            let name = |&target: &FileId| (target, target != file);
            if now == Read::Whole {
                pending.extend(summaries[file.idx()].targets.iter().map(name));
                continue;
            }
            let path = module.path.pretty;
            let uses = module.trees().hir.specifier_uses.iter();
            let seen = uses.filter(|it| host.is_seen_by_every_file(path, it.pos));
            let seen: FxHashSet<Atom> = seen.map(|it| it.spec).collect();
            let imports = module.imports.iter().filter(|it| seen.contains(&it.0.0));
            pending.extend(module.edges.iter().chain(imports.map(|it| it.1)).map(name));
        }
        let unbound: Vec<Guarded<(bool, &mut ModuleCell<'s>, &mut ModuleSummary<'s>)>> = (modules
            .iter_mut())
        .zip(&mut summaries)
        .zip(is_read)
        .filter(|((module, summary), is_read)| match summary.extent {
            BindExtent::Unbound => !(options.parses_leaves_when_checked && module.is_leaf()),
            BindExtent::Part => *is_read == Read::Whole,
            BindExtent::Whole => false,
        })
        .map(|((module, summary), is_read)| Guarded::new((is_read != Read::No, module, summary)))
        .collect();
        let text_to_parse =
            |unbound: &Guarded<(bool, &mut ModuleCell<'s>, &mut ModuleSummary<'s>)>| {
                let unbound = unbound.lock();
                match unbound.0 {
                    true => unbound.1.facts.source_len as usize,
                    false => 0,
                }
            };
        let sizes: Vec<usize> = unbound.iter().map(text_to_parse).collect();
        parallel_largest_first(host, &sizes, &|at| {
            let mut unbound = unbound[at].lock();
            let (is_read, module, summary) = &mut *unbound;
            let module = &mut *module.module;
            if !*is_read {
                let stub = stub_of(&mut module.trees.get_mut().hir);
                let no_tables = Bound::empty_in(stub.arena());
                module.set_trees(stub, no_tables);
                module.tree_readers = TreeReaders::OwnTask;
                return;
            }
            let for_parsing = match &build {
                Some(build) => build.types_file_parse_options(module.file_name()),
                None => options.for_parsing(),
            };
            Self::bind_reached(session, run, host, for_parsing, &atoms, module);
            let ModuleTrees { hir, bound, .. } = module.trees.get_mut();
            keep_list(session, &mut hir.diagnostics);
            keep_list(session, &mut hir.jsdoc_member_comments);
            keep_list(session, &mut hir.jsdoc_param_errors);
            bound.symbols.transfer_to(arena);
            summary.symbols = bound.symbols.len();
            summary.type_nodes = hir.types.len() as u32;
            if options.parses_leaves_when_checked {
                summary.identifiers = count_identifiers(hir);
                let has_one = has_conditional_or_mapped_type(hir);
                *module.has_conditional_or_mapped_type.get_mut() = has_one;
            }
        });
        drop(unbound);
        steps.end("leaves, what is read, binding of what is reached");
        CodeLoadContext::finish(build);
        // `tasksSeenByNameIgnoreCase`: only where they are different files.
        let mut case_variants: Vec<Vec<(&[u8], FileId)>> = Vec::new();
        let no_file = FileId(count as u32);
        // Detects two missing roots that have the same path but are spelled differently.
        let mut spelled: FxHashMap<Cow<'_, [u8]>, &[u8]> = FxHashMap::default();
        let mut is_respelled = false;
        for &name in &missing_roots {
            let first = spelled.entry(to_path(name, case_sensitivity));
            is_respelled |= *first.or_insert(name) != name;
        }
        if is_respelled {
            respelled.push(no_file);
        }
        if case_sensitivity == CaseSensitivity::Sensitive {
            // (name, file, `hash_of_name`)
            let names = || {
                let program_names = summaries.iter().enumerate();
                let program_names =
                    program_names.map(|(i, it)| (it.file_name, FileId(i as u32), it.hash_of_name));
                let missing = missing_roots.iter().map(|&name| (name, no_file));
                let others = package_copies.iter().copied().chain(missing);
                program_names.chain(others.map(|(name, file)| (name, file, hash_of_name(name))))
            };
            let mut hashes: FxHashSet<u64> = FxHashSet::default();
            hashes.reserve(count);
            let repeated: FxHashSet<u64> = (names().map(|it| it.2))
                .filter(|&hash| !hashes.insert(hash))
                .collect();
            if !repeated.is_empty() {
                let mut by_lower_case: FxHashMap<Vec<u8>, Vec<(&[u8], FileId)>> =
                    FxHashMap::default();
                for (name, file, _) in names().filter(|it| repeated.contains(&it.2)) {
                    let names = by_lower_case
                        .entry(to_file_name_lower_case(name))
                        .or_default();
                    // `files` can list a missing file more than once: `a.ts` and `./a.ts`.
                    if !names.contains(&(name, file)) {
                        names.push((name, file));
                    }
                }
                case_variants.extend(by_lower_case.into_values().filter(|names| names.len() > 1));
            }
        }
        let mut include_errors = unsupported;
        let included = Included {
            host,
            options,
            atoms: &atoms,
            modules: &modules,
            by_path: &by_path,
            roots,
            starts: &starts,
            libs_end,
            roots_end,
            root_of_start: &root_of_start,
            explained_in_diagnostics: Default::default(),
            top_elements_in_configuration: Default::default(),
            file_spec_by_path: Default::default(),
        };
        // None of their reasons is a reference in a file.
        let explained = included.explain_tasks_without_file(&without_file);
        let mut program_errors: Vec<Problem> = (explained.into_iter())
            .map(|explanation| explanation.1)
            .chain(program_errors)
            .collect();
        let mut emit_blocked = Vec::new();
        let (output_path_errors, common_source_directory) = output_path_errors(
            &included,
            &summaries,
            &mut include_errors,
            &mut emit_blocked,
        );
        emit_blocked.shared_sort();
        emit_blocked.dedup();
        program_errors.extend(output_path_errors);
        let module_format_errors = content_mapper_module_format_errors(
            &included,
            &resolver,
            common_source_directory.as_deref(),
        );
        let casing_errors =
            included.file_casing_errors(&respelled, &case_variants, compile.is_some());
        for (at, problem) in casing_errors {
            match at {
                Some((file, start, end)) => include_errors.push((file, start, end, problem)),
                None => program_errors.push(problem),
            }
        }
        let explained_in_diagnostics = included.explained_in_diagnostics.into_inner();
        let symbols = Bases::new_in(summaries.iter().map(|summary| summary.symbols), &session);
        let memo = Memo::new_in(
            &Bases::new_in(summaries.iter().map(|_| 0), &session),
            session,
        );
        // It already has every atom in the files, since no file is added to the program from here on.
        let atoms = match run {
            Some(_) if compile.is_none() => Interner::over(session, atoms),
            _ => atoms,
        };
        let code_graph = CodeFiles::into_code_graph(code_files, &modules, session);
        let no_symbol = Sym {
            file: FileId(0),
            id: SymbolId::NONE,
        };
        let mut files = Files {
            session,
            arena,
            atoms,
            options,
            modules,
            by_path,
            globals: SymbolMap::new_in(arena),
            global_this_symbol: no_symbol,
            undefined_symbol: no_symbol,
            unknown_symbol: no_symbol,
            common_source_directory: common_source_directory
                .map(|it| &*arena.alloc_slice_copy(&it)),
            emit_blocked: session.keep(emit_blocked),
            case_sensitivity: host.case_sensitivity(),
            prototype_symbol: no_symbol,
            ambient_modules: map_in(arena),
            ambient_patterns: ArenaVec::new_in(arena),
            ambient_patterns_by_end: &[],
            pattern_augmentations: map_in(arena),
            merged_symbols: map_in(arena),
            merged_parts: map_in(arena),
            declarations_of_first_clone: map_in(arena),
            placeholders: ArenaVec::new_in(arena),
            cloned_locals: ArenaVec::new_in(arena),
            rejected_exports: set_in(arena),
            merged_exports: map_in(arena),
            merged_members: map_in(arena),
            rejected_merges: ArenaVec::new_in(arena),
            augmentations_of_non_modules: ArenaVec::new_in(arena),
            files_with_rejected_merges: set_in(arena),
            earlier_outputs: set_in(arena),
            unlinked_imports: map_in(arena),
            files_that_may_not_add: set_in(arena),
            unlinked_export: no_symbol,
            passed_on: None,
            circular_at_merge: ArenaVec::new_in(arena),
            export_collisions_at_merge: ArenaVec::new_in(arena),
            resolved_at_merge: ArenaVec::new_in(arena),
            module_links_at_merge: Guarded::new(ArenaVec::new_in(arena)),
            modules_resolved_at_merge: &[],
            records_module_links: false,
            global_aliases_resolved_by_types: &[],
            modules_with_nested_export_collisions: &[],
            aliases_from_nested_export_collisions: &[],
            failed_lookups: &[],
            parents_in_other_files: map_in(arena),

            has_type_only_stars: has_type_only_stars.into_inner(),
            alias_symbol_links: ByNodeIndirect::new_in(&symbols, session),
            phase: Phase::Loaded,
            no_module_links: ModuleSymbolLinks::empty_in(arena),
            files_referred_to_beside_imports: OnceLock::new(),
            has_symbols_to_combine: AtomicBool::new(false),
            may_import_namespace_of_export_equals: AtomicBool::new(false),
            disputed_synthetic_defaults: &[],
            files_disputing_synthetic_defaults: &[],
            uses_of_disputed_synthetic_defaults: &[],
            resolves_exports_by_types: AtomicBool::new(false),
            memo,
            order: &[],
            ranks: &[],
            #[cfg(feature = "baselines")]
            visit_order: &[],
            #[cfg(feature = "baselines")]
            program_ranks: &[],
            components: Components::EMPTY,
            global_types: &[],
            arrays_have_numeric_members: false,
            leads_to_bun_types: false,
            program_errors: session.keep(program_errors),
            content_mapper_errors: session.keep(closed_mapping),
            include_errors: session.keep(include_errors),
            module_format_errors: session.keep(module_format_errors),
            package_jsons: map_in(arena),
            linked_directories: &[],
            redirect_targets,
            sizes: arena
                .alloc_slice_fill_iter(summaries.iter().map(|it| (it.identifiers, it.type_nodes))),
            resolution_trace: &[],
            starts: slice_in(&starts, arena),
            libs_end,
            roots_end,
            root_of_start: slice_in(&root_of_start, arena),
            root_file_names: listed_roots.unwrap_or(&options.files),
            package_copies: slice_in(&package_copies, arena),
            explained_in_diagnostics: session.keep(explained_in_diagnostics),
            code_graph,
        };
        let order: &'s [FileId] = slice_in(&files.declaration_order(&starts, &summaries), arena);
        files.order = order;
        #[cfg(feature = "baselines")]
        {
            files.visit_order = order;
        }
        if options.trace_resolution {
            log.extend(
                lib_resolutions
                    .into_iter()
                    .flat_map(|resolution| resolution.1),
            );
            files.resolution_trace = session.keep(log);
        }
        let ranks = arena.alloc_slice_fill_copy(files.modules.len(), u32::MAX);
        for (rank, &file) in files.order.iter().enumerate() {
            ranks[file.idx()] = rank as u32;
        }
        files.ranks = ranks;
        #[cfg(feature = "baselines")]
        {
            files.program_ranks = files.ranks;
        }
        let declares_globals = |file: &FileId| summaries[file.idx()].declares_globals;
        let mut declaring: Vec<FileId> = order.iter().copied().filter(declares_globals).collect();
        // The compiler's declarations refer to the installed types, so those come first in `order`.
        let of_compiler = files.by_path.get(COMPILER_DECLARATIONS_PATH);
        if let Some(at) = declaring.iter().position(|&file| Some(file) == of_compiler) {
            let libs_end = declaring.partition_point(|file| summaries[file.idx()].is_lib);
            declaring[libs_end..=at].rotate_right(1);
        }
        // A declaration that every file can see can refer to anything its file imports, so every file can reach those
        // files too.
        let (mut is_exposed, mut pending) = (vec![false; files.modules.len()], declaring.clone());
        files.set_earlier_outputs_aside(host, &mut declaring);
        files.unlink_files_outside_of_build(host, &declaring, &mut summaries);
        let mut expose = |files: &mut Files<'s>, pending: &mut Vec<FileId>| {
            while let Some(file) = pending.pop() {
                if !std::mem::replace(&mut is_exposed[file.idx()], true) {
                    files.modules[file.idx()].expose();
                    let summary = &summaries[file.idx()];
                    pending.extend(&summary.targets[..summary.targets_of_declarations]);
                }
            }
        };
        expose(&mut files, &mut pending);
        steps.end("errors of the program, order of declarations");
        // While this thread merges the symbols, other threads do the work that needs neither the symbols nor this
        // thread.
        let components: Guarded<Option<Components<'s>>> = Guarded::new(None);
        let find_components = || {
            let imports = |file: FileId| summaries[file.idx()].targets.clone();
            *components.lock() = Some(Components::new(order, &imports, session.arena()));
        };
        let atoms = files.atoms;
        let leftovers = Guarded::new(Some((prefetch, resolver)));
        let package_tables: Guarded<Option<PackageTables<'s>>> = Guarded::new(None);
        let end_resolution = || {
            if let Some((_, resolver)) = &*leftovers.lock() {
                *package_tables.lock() =
                    Some(Self::package_tables(session, resolver, &atoms, &summaries));
            }
        };
        let side_jobs: [&(dyn Fn() + Sync); 2] = [&find_components, &end_resolution];
        host.parallel_while(side_jobs.len(), &|at| side_jobs[at](), &mut || {
            let last_resort = match options.declarations_of_last_resort.is_empty() {
                true => None,
                false => files.by_path.get(&options.declarations_of_last_resort[..]),
            };
            files.merge(host, &declaring, last_resort);
        });
        steps.end("merge beside components and tables of packages");
        files.components = components.lock().take().unwrap_or(Components::EMPTY);
        // A file comes after what it imports, unless they import each other. An import that adds no file to the program
        // (6142) is an exception, so whatever it leads to can be reached by the check of an earlier file.
        if !options.orders_files_as_listed {
            let rank = |file: FileId| files.ranks[file.idx()];
            let component_of = |file: FileId| files.components.of_file.get(file.idx());
            for &file in order {
                let summary = &summaries[file.idx()];
                let targets = &summary.targets[..summary.targets_of_declarations];
                pending.extend(targets.iter().copied().filter(|&target| {
                    rank(target) > rank(file)
                        && rank(target) != u32::MAX
                        && component_of(target) != component_of(file)
                }));
            }
            expose(&mut files, &mut pending);
        }
        if let Some((package_jsons, linked_directories)) = package_tables.lock().take() {
            (files.package_jsons, files.linked_directories) = (package_jsons, linked_directories);
        }
        // Also drops the files that `prefetch_files` loaded but that aren't in the program.
        let drop_leftovers = |_: usize| *leftovers.lock() = None;
        let mut nested = Vec::new();
        host.parallel_while(1, &drop_leftovers, &mut || nested = files.link(host));
        drop(leftovers);
        // Owns the resolver's paths. Freed on another thread during `finish_link`.
        let resolving = Guarded::new(Some(resolving));
        let free_paths = |_: usize| drop(resolving.lock().take());
        host.parallel_while(1, &free_paths, &mut || {
            files.finish_link(host, std::mem::take(&mut nested))
        });
        steps.end("link");
        // A leaf that nothing checks could as well be absent, and then a file that only such files refer to is one too.
        if summaries
            .iter()
            .any(|summary| summary.is_unread_unless_reached)
        {
            let mut is_reached = vec![false; files.modules.len()];
            let others = (0u32..).zip(&summaries);
            let others = others.filter(|it| it.0 == 0 || !it.1.is_unread_unless_reached);
            let mut pending: Vec<FileId> = others.map(|it| FileId(it.0)).collect();
            // `link` has found that they are no leaves.
            let no_leaves = files.modules_with_nested_export_collisions.iter();
            pending.extend(no_leaves.map(|module| module.file));
            while let Some(file) = pending.pop() {
                if !std::mem::replace(&mut is_reached[file.idx()], true) {
                    pending.extend(&summaries[file.idx()].targets);
                }
            }
            for (module, is_reached) in files.modules.iter_mut().zip(is_reached) {
                if !is_reached {
                    module.tree_readers = TreeReaders::OwnTask;
                }
            }
        }
        // Any file that prints a type can resolve the exports of every module (`Checker::exporting_modules`).
        if !files.is_compile_build() {
            pending = files.checked_to_resolve_exports(&summaries);
            expose(&mut files, &mut pending);
        }
        let known_names = (0..known::sym_iterator.0).map(Atom);
        files.global_types =
            arena.alloc_slice_fill_iter(known_names.map(|name| files.global_type(name)));
        let begins_with_digit = |member: &(Atom, Sym)| {
            let name = files.atoms.bytes(member.0);
            name.first().is_some_and(u8::is_ascii_digit)
        };
        files.arrays_have_numeric_members = [known::Array, known::ReadonlyArray]
            .into_iter()
            .filter_map(|name| files.global_type_symbol(name))
            .any(|array| files.members_in_table(array).iter().any(begins_with_digit));
        #[cfg(feature = "baselines")]
        files.set_visit_order(arena);
        files
    }

    /// True if `value` is a function of a declaration file and nothing else. Looking up a property of its type evaluates nothing.
    fn is_declared_function(&self, value: Sym) -> bool {
        self.flags(value) == SymFlags::FUNCTION
            && self.module(value.file).facts.kind == FileKind::Declaration
    }

    /// Returns the files of which `Checker::resolve_alias` may ask for a type when it resolves the exports of every module: those
    /// with `export default a.b`, and those with an `export =` whose properties another module exports.
    fn checked_to_resolve_exports(&self, summaries: &[ModuleSummary<'s>]) -> Vec<FileId> {
        let mut found = Vec::new();
        let mut follow = |exported: Sym| {
            let mut next = Some(exported);
            // Every alias in a cycle has a `circularity`, so the walk ends.
            while let Some(alias) = next.filter(|&it| self.is_non_local_alias(it))
                && let Some((file, decl)) = self.declaration_of_alias_symbol(alias)
            {
                let links = self.alias_links(alias);
                next = links
                    .immediate_target
                    .filter(|&it| it != alias && links.circularity.is_none());
                if next.is_none() && alias_like_expression(self.hir(file), decl).is_some() {
                    found.push(file);
                }
                let Some(module) = self.module_of_alias_declaration(file, decl) else {
                    continue;
                };
                if let Some(value) = self.export(module, known::export_equals)
                    && (next.is_none()
                        || self.combined_symbol(alias).is_some()
                        || matches!(decl, Decl::ImportNamespace(_) | Decl::ExportStarAs(_))
                        || !self.is_declared_function(self.module_value(module))
                        || self.module_links(module).asks_for_types)
                {
                    found.push(value.file);
                }
            }
        };
        let is_commonjs = |(summary, module): (&ModuleSummary<'s>, &ModuleCell<'s>)| {
            summary.is_commonjs && module.is_closed()
        };
        let is_commonjs: Vec<bool> = summaries
            .iter()
            .zip(self.modules.iter())
            .map(is_commonjs)
            .collect();
        for &file in self.order {
            let summary = &summaries[file.idx()];
            let imports_commonjs = || summary.targets.iter().any(|it| is_commonjs[it.idx()]);
            if (summary.exports_property || summary.exports_aliases && imports_commonjs())
                && self.module(file).is_searched_for_exports()
            {
                let module = self.file_symbol(file);
                let exports = self.exports_of_module(module).iter().map(|it| it.1);
                exports
                    .chain(self.export(module, known::export_equals))
                    .for_each(&mut follow);
            }
        }
        found
    }

    /// Applies `Options::visits`: `reverse` and `isolated` of TypeScript's tests check the files in another order than
    /// that of the program, or one of them alone.
    #[cfg(feature = "baselines")]
    fn set_visit_order(&mut self, arena: &'s Arena) {
        let visited: Vec<FileId> = match &self.options.visits {
            crate::resolve::Visits::EveryFile | crate::resolve::Visits::AfterQuestions(_) => return,
            crate::resolve::Visits::WithoutCheck(names) => {
                let mut order = self.order.to_vec();
                order.shared_sort_by_key(|&file| {
                    let name = self.module(file).file_name();
                    names.iter().take_while(|it| *it != name).count()
                });
                order
            }
            crate::resolve::Visits::LastFileFirst => self.order.iter().rev().copied().collect(),
            crate::resolve::Visits::Only(name) => {
                let is_named = |file: &FileId| self.module(*file).file_name() == &name[..];
                self.order.iter().copied().filter(is_named).collect()
            }
        };
        let ranks = arena.alloc_slice_fill_copy(self.modules.len(), u32::MAX);
        for (rank, &file) in visited.iter().enumerate() {
            ranks[file.idx()] = rank as u32;
        }
        (self.visit_order, self.ranks) = (slice_in(&visited, arena), ranks);
    }

    /// Loads the seeds of `prefetch` and every file that can be predicted from them to be in the
    /// program. Each file is loaded as soon as a reference to it is seen. A file's id, and which of
    /// two copies of the same package is used, depend on the order in which files refer to each
    /// other. `meanwhile` walks the files in that order on the calling thread. It calls
    /// `Prefetch::take` for each file, which blocks until the file is loaded.
    ///
    /// Loader threads never wait for `meanwhile`, and each one exits when there's nothing more to
    /// load, so `meanwhile` can't block forever. `meanwhile` calls its argument, any number of
    /// times, after `Prefetch::wait` has returned. After that no task here waits for another, so the
    /// calling thread releases `WAITS_ACROSS_POOLS`. That lets another load begin.
    ///
    /// `parseTask.load` parses every copy of a package file, and `collectFiles` drops all but one. Here one copy is
    /// parsed, and a copy with the same text reuses that result to find what it refers to from its own location.
    /// `Prefetch::take_parse` returns the result for a `Loaded::parse`.
    fn prefetch_files<'r, 'u: 's>(
        session: &'s Session,
        run: Option<&'s Run<'u>>,
        host: &dyn Host,
        resolver: &Resolver<'r>,
        options: &'s Options,
        atoms: &Interner<'s>,
        mapping: Option<&Mapping>,
        build: Option<&CodeLoadContext<'_, 's, 'r>>,
        prefetch: &Prefetch<'s, 'r>,
        meanwhile: &mut dyn FnMut(&mut dyn FnMut()),
    ) {
        let loader = FileLoader {
            session,
            run,
            host,
            resolver,
            options,
            atoms,
            mapping,
            build,
            prefetch,
            is_code_file: None,
        };
        let load = |steps: LoadSteps, once: bool| loader.load(steps, once);
        if prefetch.is_done() {
            return meanwhile(&mut || ());
        }
        let io = host.io_pool();
        let threads = host.threads();
        let mut pools_lock = io.map(|_| WAITS_ACROSS_POOLS.lock());
        let mut meanwhile = || meanwhile(&mut || drop(pools_lock.take()));
        let mut on_all_threads = |steps: LoadSteps| {
            let work = || {
                load(steps, false);
            };
            match host.helpers_now() {
                Some(_) => {
                    let mut step = || load(steps, true);
                    run_with_current_helpers(host, 0, &mut step, &work);
                    meanwhile();
                }
                None => {
                    let work = |thread: usize| {
                        // With fewer than four threads, few would be idle at the end.
                        if thread == 3 && steps == LoadSteps::ReadAndProcess {
                            prefetch.hurry_long_files(host);
                        }
                        work();
                    };
                    host.parallel_while(threads, &work, &mut meanwhile);
                }
            }
        };
        match io {
            Some(io) => io.each_while(
                (),
                |(), (), _| {
                    load(LoadSteps::Read, false);
                },
                &vec![(); io.max_threads()],
                || on_all_threads(LoadSteps::Process),
            ),
            // Any one of these finishes the load by itself.
            None => on_all_threads(LoadSteps::ReadAndProcess),
        }
    }

    /// Does everything that depends only on the file's text and on what kind of file it is. The
    /// caller that assigns the result to a file also calls `rename_private_names`.
    fn parse_and_bind(
        arena: &'s Arena,
        host: &dyn Host,
        options: ParseOptions,
        atoms: &Interner<'s>,
        path: &[u8],
        is_lib: bool,
        specifies_esm: bool,
        text: Cow<'s, [u8]>,
        bind_time: BindTime,
    ) -> (hir::File<'s>, Bound<'s>) {
        bun_core::current_work::working_on(bun_core::current_work::Step::Load, path, || {
            Self::parse_then_bind(
                arena,
                host,
                options,
                atoms,
                path,
                is_lib,
                specifies_esm,
                text,
                bind_time,
            )
        })
    }

    fn parse_then_bind(
        arena: &'s Arena,
        host: &dyn Host,
        options: ParseOptions,
        atoms: &Interner<'s>,
        path: &[u8],
        is_lib: bool,
        specifies_esm: bool,
        text: Cow<'s, [u8]>,
        bind_time: BindTime,
    ) -> (hir::File<'s>, Bound<'s>) {
        let _step = file_steps::count(FileStep::ParseTypes);
        let mut whole = None;
        let part = match bind_time {
            _ if is_lib => None,
            BindTime::WhenReached => host.parse_top_level(arena, path, &text, atoms, options),
            BindTime::UnlessLeaf => host.parse_head(arena, path, &text, atoms, options),
            BindTime::Now | BindTime::PartNow => None,
        };
        if let Some(mut hir) = part {
            // No task checks a file with `@ts-nocheck`.
            let can_wait = bind_time == BindTime::WhenReached || hir.check_directive != Some(false);
            if can_wait
                && hir.has_module_syntax
                && let Some(specifiers) = bind::specifiers_of_closed_module(&hir)
            {
                if !options.keeps_comments {
                    hir.comments = Default::default();
                }
                hir.text = text;
                return (hir, Bound::unbound_in(arena, specifiers));
            }
            whole = (hir.rare_syntax & hir::rare::LEFT_OUT == 0).then_some(hir);
        }
        let mut hir = whole.unwrap_or_else(|| host.parse(arena, path, &text, atoms, options));
        if !options.keeps_comments {
            hir.comments = Default::default();
        }
        if !is_lib || options.keeps_library_text {
            hir.text = text;
        }
        // `isFileProbablyExternalModule`
        if !hir.has_module_syntax && hir.rare_syntax & hir::rare::IMPORT_META != 0 {
            let is_import_meta = |e: &hir::Expr| matches!(e.kind, hir::ExprKind::ImportMeta);
            hir.has_module_syntax = hir.exprs.iter().any(is_import_meta);
        }
        // `getExternalModuleIndicator`: the other conditions that make a file without imports or
        // exports a module.
        if !hir.has_module_syntax && hir.kind != FileKind::Declaration {
            let has_jsx = (hir.exprs.iter()).any(|e| matches!(e.kind, hir::ExprKind::Jsx(_)));
            // Syntax in the file indicates it: a JSX tag that imports its factory.
            let is_indicated_by_syntax = options.module_detection == ModuleDetection::Auto
                && has_jsx
                && options.jsx_imports_its_factory;
            // `moduleDetection: force`, `isFileForcedToBeModuleByFormat`: the file itself is the
            // external module indicator.
            let detection = match hir.only_declares() {
                true => options.written_module_detection,
                false => options.module_detection,
            };
            let is_decreed_by = |detection: ModuleDetection| match detection {
                ModuleDetection::Force => true,
                ModuleDetection::Legacy => false,
                ModuleDetection::Auto => {
                    specifies_esm || format_by_extension(path) != ResolutionMode::None
                }
            };
            let is_decreed = is_decreed_by(detection);
            hir.has_module_syntax = is_indicated_by_syntax || is_decreed;
            hir.is_forced_module = !is_indicated_by_syntax && is_decreed;
            let written = options.written_module_detection;
            let imports_jsx_factory =
                written == ModuleDetection::Auto && has_jsx && options.jsx_imports_its_factory;
            hir.script_for_project =
                (hir.is_forced_module && !imports_jsx_factory && !is_decreed_by(written))
                    .then(|| hir.script_content());
        }
        if bind_time == BindTime::WhenReached
            && let Some(specifiers) = bind::specifiers_of_closed_module(&hir)
        {
            return (hir, Bound::unbound_in(arena, specifiers));
        }
        let mut bound = Self::bind_parsed(arena, host, options, atoms, path, &mut hir);
        bound.extent = match bind_time {
            BindTime::PartNow => BindExtent::Part,
            BindTime::Now | BindTime::WhenReached | BindTime::UnlessLeaf => BindExtent::Whole,
        };
        (hir, bound)
    }

    fn bind_parsed(
        arena: &'s Arena,
        host: &dyn Host,
        options: ParseOptions,
        atoms: &Interner<'s>,
        path: &[u8],
        hir: &mut hir::File<'s>,
    ) -> Bound<'s> {
        let bound = bind::bind(hir, options.bind, atoms, arena);
        if !bound.ran_out_of_stack {
            return bound;
        }
        // The same result as when the parser runs out of stack: an empty HIR, which `check_file` reports as not fully checked.
        *hir = hir::File {
            text: std::mem::take(&mut hir.text),
            source_len: hir.source_len,
            has_module_syntax: hir.has_module_syntax,
            has_errors: true,
            has_parse_diagnostics: true,
            ran_out_of_stack: true,
            ..host.parse(arena, path, b"", atoms, options)
        };
        bind::bind(hir, options.bind, atoms, arena)
    }

    /// For every `BindTime` but `Now`: a file that is read refers to the module.
    fn bind_reached<'u: 's>(
        session: &'s Session,
        run: Option<&'s Run<'u>>,
        host: &dyn Host,
        options: ParseOptions,
        atoms: &Interner<'s>,
        module: &mut ModuleWithTrees<'s>,
    ) {
        let (path, specifies_esm) = (module.path.pretty, module.specifies_esm);
        let trees = module.trees.get_mut();
        debug_assert!(trees.bound.extent != BindExtent::Whole);
        let arena = session.arena();
        if trees.bound.extent == BindExtent::Part
            && let Some(run) = run.filter(|run| run.has_file(host, path))
        {
            let key = ParseKey {
                options,
                script_kind: host.script_kind(path),
                is_lib: false,
                specifies_esm,
                origin: host.origin(path),
                extent: TextExtent::Whole,
            };
            let parse = run.parse(host, path, key, None);
            debug_assert!(parse.bound.specifiers[..] == trees.bound.specifiers[..]);
            module.set_trees(parse.hir.share(arena), parse.bound.share(arena));
            return;
        }
        // A module that waits has given up its tree, and its text unless other programs share it.
        let text = match trees.bound.extent == BindExtent::Part || trees.hir.text.is_empty() {
            true => host.read_source(path),
            false => std::mem::take(&mut trees.hir.text),
        };
        let (mut hir, bound) = Self::parse_and_bind(
            arena,
            host,
            options,
            atoms,
            path,
            false,
            specifies_esm,
            text,
            BindTime::Now,
        );
        rename_private_names(&mut hir, &bound, atoms, path);
        debug_assert!(
            hir.has_errors
                || hir.has_parse_diagnostics
                || bound.specifiers[..] == trees.bound.specifiers[..]
        );
        // `Module::missing_references` is about them.
        if hir.has_errors {
            hir.references = std::mem::take(&mut trees.hir.references);
        }
        module.set_trees(hir, bound);
    }

    /// Sets `hir` and `bound` of `module`, the copy of a package file that's in the program. If `parse`
    /// is `None`, another file took `prefetch_files`'s parse, so the file is read and parsed again. `arena`
    /// must belong to the calling thread.
    fn set_parse(
        arena: &'s Arena,
        host: &dyn Host,
        options: &Options,
        atoms: &Interner<'s>,
        module: &mut ModuleWithTrees<'s>,
        parse: Option<Parse<'s>>,
    ) {
        let path = module.file_name();
        let mut parse = parse.unwrap_or_else(|| {
            let (hir, bound) = Self::parse_and_bind(
                arena,
                host,
                options.for_parsing(),
                atoms,
                path,
                false,
                module.specifies_esm,
                host.read_source(path),
                BindTime::Now,
            );
            Parse {
                hir,
                bound,
                is_shared: false,
            }
        });
        // A parse from the run already went through `rename_private_names`, with the path of the copy that was parsed.
        // No other module has that path.
        if !parse.is_shared {
            rename_private_names(&mut parse.hir, &parse.bound, atoms, path);
        }
        module.set_trees(parse.hir, parse.bound);
    }

    /// Builds `Files::package_jsons` and `Files::linked_directories` in the calling thread's arena.
    fn package_tables(
        session: &'s Session,
        resolver: &Resolver,
        atoms: &Interner<'s>,
        summaries: &[ModuleSummary<'s>],
    ) -> PackageTables<'s> {
        let arena = session.arena();
        let mut package_jsons: FxHashMap<&'s [u8], Arc<Json>> = FxHashMap::default();
        let mut previous_scope = Atom::NONE;
        for summary in summaries {
            let path: &'s [u8] = summary.file_name;
            if strings::contains(path, b"/node_modules/")
                && let Some((_, _, end)) = crate::resolve::node_module_path_parts(path)
                && !package_jsons.contains_key(&path[..end])
                && let Some(json) = resolver.package_json(&path[..end])
            {
                package_jsons.insert(&path[..end], json);
            }
            let scope = summary.package_json_directory;
            if scope.is_some() && scope != std::mem::replace(&mut previous_scope, scope) {
                let directory = atoms.bytes(scope);
                if !package_jsons.contains_key(directory)
                    && let Some(json) = resolver.package_json(directory)
                {
                    package_jsons.insert(slice_in(directory, arena), json);
                }
            }
        }
        let mut linked_directories: &'s [(&'s [u8], &'s [u8])] = &[];
        let emitted = summaries.iter().filter(|summary| summary.may_be_emitted);
        let found = resolver.linked_directories(emitted.map(|summary| summary.file_name));
        if !found.is_empty() {
            let found = found.iter();
            linked_directories = arena.alloc_slice_fill_iter(
                found.map(|(real, link)| (slice_in(real, arena), slice_in(link, arena))),
            );
        }
        for &(_, link) in linked_directories {
            if !package_jsons.contains_key(link)
                && let Some(json) = resolver.package_json(link)
            {
                package_jsons.insert(link, json);
            }
        }
        let (directories, jsons): (Vec<&'s [u8]>, Vec<Arc<Json>>) =
            package_jsons.into_iter().unzip();
        let jsons = session.keep(jsons).iter().map(|json| &**json);
        let mut package_jsons: ArenaHashMap<'s, &'s [u8], &'s Json> = map_in(arena);
        package_jsons.extend(directories.into_iter().zip(jsons));
        (package_jsons, linked_directories)
    }

    /// Frees the HIR of `file`, whose `tree_readers` isn't `Referrers`. Its text is retained for the report.
    ///
    /// # Safety
    /// Only the task that checks `file` may call this, and only at the end of the task, because an
    /// entry of its buffer can hold a value that's bound to an earlier file of the task. If its readers
    /// are `EveryTask`, every task must have ended. No reference into its `ModuleTrees` may be alive on any thread.
    pub unsafe fn free_tree(&self, file: FileId) {
        let cell = &self.modules[file.idx()];
        debug_assert!(cell.tree_readers != TreeReaders::Referrers);
        // SAFETY: caller contract.
        let trees = unsafe { &mut *cell.module.trees.get() };
        // The load has left a stub of a module that was never bound.
        if trees.bound.symbols.len() > 0 || !trees.hir.stmts.is_empty() {
            trees.hir.clear_caches();
            trees.hir = stub_of(&mut trees.hir);
            trees.bound = Bound::empty_in(trees.hir.arena());
        }
        trees.transient_symbols.clear();
        trees.late_links = Default::default();
    }

    /// Frees the text of `file` after `free_tree`, unless other programs share it.
    ///
    /// # Safety
    /// No reference into the `ModuleTrees` or the text of `file` may be alive on any thread.
    pub unsafe fn free_text(&self, file: FileId) {
        // SAFETY: caller contract.
        let trees = unsafe { &mut *self.modules[file.idx()].module.trees.get() };
        if let Some(kept) = trees.kept_text.take() {
            trees.hir.text = Cow::default();
            *kept.lock() = Vec::new();
        }
    }

    /// Frees most of the HIR and of the binder's tables of every file. What is small waits for the end of the session.
    ///
    /// # Safety
    /// Every task has ended, and nothing reads a tree again. `index` is below `modules.len()`, and no two threads pass
    /// the same.
    pub unsafe fn free_long_lists(&self, index: usize) {
        self.forget_what_went(index);
        // SAFETY: caller contract.
        let trees = unsafe { &mut *self.modules[index].module.trees.get() };
        trees.hir.free_long_lists();
        trees.bound.free_long_lists();
    }

    /// The load of a build leaves the text of a source file that no code loads with the file.
    ///
    /// # Safety
    /// No reference into the `ModuleTrees` of `file` may be alive on any thread.
    pub unsafe fn settle_text(&self, file: FileId, is_read: bool) {
        // SAFETY: caller contract.
        let trees = unsafe { &mut *self.modules[file.idx()].module.trees.get() };
        match is_read {
            true => keep_list(self.session, &mut trees.hir.text),
            false => trees.hir.text = Cow::default(),
        }
    }

    /// `arena`: the calling thread's arena in `session`. `text`: `None` if the file hasn't been read yet.
    fn load_one<'r, 'u: 's>(
        session: &'s Session,
        arena: &'s Arena,
        run: Option<&'s Run<'u>>,
        host: &dyn Host,
        resolver: &Resolver<'r>,
        options: &'s Options,
        atoms: &Interner<'s>,
        mapping: Option<&Mapping>,
        path: &[u8],
        is_lib: bool,
        is_no_leaf: bool,
        text: Option<Cow<'static, [u8]>>,
        build: Option<&CodeLoadContext<'_, 's, 'r>>,
        resolve_ahead: &dyn Fn(&[(Atom, ResolutionMode, NameUse)]),
    ) -> Loaded<'s, 'r> {
        let _step = file_steps::count(FileStep::LoadTypes);
        if let Some(source) = mapping.and_then(|mapping| mapping.take(host, path)) {
            // `ParseResult`. The file's own name decided `ExternalModuleIndicatorOptions`, and no package makes a file with
            // such a name a module. The virtual extension can.
            let info = session.keep(source.info);
            let language_name = &info.virtual_file_name[..];
            let (is_lib, specifies_esm) = (false, false);
            let (mut hir, bound) = Self::parse_and_bind(
                arena,
                host,
                options.for_parsing(),
                atoms,
                language_name,
                is_lib,
                specifies_esm,
                Cow::Owned(source.text),
                BindTime::Now,
            );
            rename_private_names(&mut hir, &bound, atoms, path);
            hir.has_parse_diagnostics |=
                info.transform.error().is_some() || !info.diagnostics.is_empty();
            let mut loaded = Self::load_parsed(
                arena,
                host,
                resolver,
                options,
                atoms,
                path,
                language_name,
                false,
                Self::specifies_esm(resolver, options, language_name, false),
                Ok(Parse {
                    hir,
                    bound,
                    is_shared: false,
                }),
                (build, None),
                resolve_ahead,
            );
            loaded.module.content_mapped = Some(info);
            let supplemental = info.supplemental_file_names.iter();
            loaded.supplemental = supplemental.map(|name| resolver.keep(name)).collect();
            return loaded;
        }
        let specifies_esm = Self::specifies_esm(resolver, options, path, is_lib);
        let for_parsing = match build {
            Some(build) => build.types_file_parse_options(path),
            None => options.for_parsing(),
        };
        let extent = extent_to_read(host, build.is_some(), path);
        let parse = match run.filter(|run| run.has_file(host, path)) {
            Some(run) => {
                let key = ParseKey {
                    options: match run.only_folder {
                        Some(_) => ParseOptions {
                            experimental_decorators: false,
                            ..for_parsing
                        },
                        None => for_parsing,
                    },
                    script_kind: host.script_kind(path),
                    is_lib,
                    specifies_esm,
                    origin: host.origin(path),
                    extent,
                };
                let parse = run.parse(host, path, key, text);
                let mut hir = parse.hir.share(arena);
                hir.legacy_decorators = for_parsing.experimental_decorators;
                Parse {
                    hir,
                    bound: parse.bound.share(arena),
                    is_shared: true,
                }
            }
            None => {
                let text = text.unwrap_or_else(|| read_types_file(host, extent, path));
                let parse = |text, bind_time| {
                    Self::parse_and_bind(
                        arena,
                        host,
                        for_parsing,
                        atoms,
                        path,
                        is_lib,
                        specifies_esm,
                        text,
                        bind_time,
                    )
                };
                let bind_time = match extent {
                    TextExtent::Part => BindTime::PartNow,
                    TextExtent::Whole if options.parses_leaves_when_checked && !is_no_leaf => {
                        BindTime::UnlessLeaf
                    }
                    TextExtent::Whole => BindTime::of_types_file(build.is_some()),
                };
                let (mut hir, mut bound) = parse(text, bind_time);
                // `is_no_leaf` depends on timing, so the imports mustn't. After an error they can differ from the head's.
                if is_no_leaf && !is_lib && (hir.has_errors || hir.has_parse_diagnostics) {
                    (hir, bound) = parse(std::mem::take(&mut hir.text), BindTime::UnlessLeaf);
                }
                if bound.extent != BindExtent::Unbound {
                    rename_private_names(&mut hir, &bound, atoms, path);
                }
                Parse {
                    hir,
                    bound,
                    is_shared: false,
                }
            }
        };
        let waits_alone =
            parse.bound.extent == BindExtent::Unbound && !parse.is_shared && build.is_some();
        let mut loaded = Self::load_parsed(
            arena,
            host,
            resolver,
            options,
            atoms,
            path,
            path,
            is_lib,
            specifies_esm,
            Ok(parse),
            (build, None),
            resolve_ahead,
        );
        // A project lists far more files than a program reads, and the load holds them all until the last is in.
        // `bind_reached` reads a module that waits again, so what is left of one does not grow with its text.
        if waits_alone {
            let hir = &mut loaded.module.trees.get_mut().hir;
            hir.free_long_lists();
            hir.text = Cow::default();
        }
        loaded
    }

    /// `parseTask.load`: a library is given `SourceFileMetaData{ImpliedNodeFormat: CommonJS}`,
    /// whatever `package.json` is above it.
    /// `GetImpliedNodeFormatForFile`: a JSON file is neither kind of module, regardless of its
    /// package.
    fn specifies_esm(resolver: &Resolver, options: &Options, path: &[u8], is_lib: bool) -> bool {
        !is_lib
            && !path.ends_with(b".json")
            && (options.resolves_like_node() || strings::contains(path, b"/node_modules/"))
            && resolver.is_ecmascript_module(path)
    }

    /// Does everything that depends on where the file is. With `Err`, the returned module has no
    /// `hir` and `bound`. `resolve_ahead`: called with the module names before they're resolved one
    /// by one. It may resolve them. `language_name`: `Module::language_file_name`.
    fn load_parsed<'r>(
        arena: &'s Arena,
        host: &dyn Host,
        resolver: &Resolver<'r>,
        options: &'s Options,
        atoms: &Interner<'s>,
        path: &[u8],
        language_name: &[u8],
        is_lib: bool,
        specifies_esm: bool,
        parsed: Result<Parse<'s>, &Parse<'s>>,
        (build, mut code): BuildFile<'_, '_, 's, 'r>,
        resolve_ahead: &dyn Fn(&[(Atom, ResolutionMode, NameUse)]),
    ) -> Loaded<'s, 'r> {
        let (Ok(Parse { hir, bound, .. }) | Err(Parse { hir, bound, .. })) = &parsed;
        let role = FileRole::of_tree(hir);
        debug_assert!(build.is_some() || code.is_none());
        let is_esm = options.resolves_like_node() && specifies_esm;
        let package_json_without_type =
            if !is_lib && matches!(options.module, ModuleKind::Node16 | ModuleKind::Node18) {
                resolver
                    .package_json_without_type(path)
                    .map_or(Atom::NONE, |found| atoms.intern(&found))
            } else {
                Atom::NONE
            };
        // `optionsForFile`. Program-wide diagnostics still use the options of the program.
        let (program_options, program_resolver) = (options, resolver);
        let (resolver, from) = resolver.redirect_for_resolution(path);
        let options = resolver.options();
        let mut referenced = program_options.referenced_options.iter();
        let redirect_for_resolution = referenced.find(|&it| std::ptr::eq(it, options));
        let question = TypesQuestion {
            resolver,
            from,
            project: redirect_for_resolution,
        };
        let TypesQuestion {
            resolver,
            from,
            project: redirect_for_resolution,
        } = match build {
            Some(build) => build.types_question(role, path, code.as_deref(), question),
            None => question,
        };
        let options = resolver.options();
        let implied_format =
            implied_node_format_for_emit(program_resolver, language_name, is_lib, options.module);
        let default_mode = options.default_mode(implied_format);
        let visited = match hir.specifier_uses.is_empty() {
            true => Vec::new(),
            false => module_references(hir),
        };
        let is_import = |u: &SpecifierUse| is_among_imports(&visited, atoms, u);
        let mut extensionless_imports = Vec::new();
        // `moduleNames`, each with the mode it is resolved in.
        let mut module_names: Vec<(Atom, ResolutionMode, NameUse)> = Vec::new();
        if imports_helpers(options, hir) {
            module_names.push((known::tslib, default_mode, NameUse::Import));
        }
        // Interned whether or not it resolves: the checker passes it to `module_of_specifier`,
        // which only accepts published atoms.
        let runtime = jsx_runtime_of(options, hir, atoms);
        let runtime = runtime.map(|runtime| (atoms.intern(&runtime), runtime));
        let runtime = runtime.filter(|_| crate::resolve::imports_jsx_runtime(language_name));
        // Each entry of `moduleNames` is resolved, even one that repeats another.
        let (types_tracer, tracer) = (Tracer::default(), Tracer::default());
        // A name that the file itself declares as an ambient module isn't looked up on disk.
        let declared_here = ambient_module_names(hir);
        if program_options.trace_resolution {
            let trace = |name: &[u8], mode: ResolutionMode| {
                if declared_here.iter().any(|&it| atoms.bytes(it) == name) {
                    tracer.locally_declared_ambient_module(name, path);
                } else if !name.is_empty() {
                    resolver.trace_module_name_resolution(name, from, mode, &tracer);
                }
            };
            if imports_helpers(options, hir) {
                trace(b"tslib", default_mode);
            }
            if let Some((_, runtime)) = &runtime {
                trace(runtime, default_mode);
            }
            let statements = hir.specifier_uses.iter().filter(|u| !u.kind.is_dynamic());
            let mut statements: Vec<&SpecifierUse> = statements.collect();
            statements.shared_sort_by_key(|u| u.pos);
            let uses = statements.into_iter().chain(dynamic_imports(hir));
            for u in uses.filter(|u| is_import(u)) {
                let mode = mode_for_usage_location(options, default_mode, u);
                trace(atoms.bytes(u.spec), mode);
            }
            // `getModuleNames`: nothing is resolved for `declare global`.
            for augmentation in module_augmentations(hir, atoms) {
                if let ModuleName::String(name) = hir[augmentation].name {
                    trace(atoms.bytes(name), default_mode);
                }
            }
        }
        // `isExtensionlessRelativePathImport`, with the answer of `getSuggestedImportExtension`.
        let is_import_mode = |mode| mode == ResolutionMode::Import;
        let mut modes =
            (hir.specifier_uses.iter()).map(|u| mode_for_usage_location(options, default_mode, u));
        let needs_extensions = options.resolves_like_node()
            && (is_import_mode(default_mode)
                || modes.any(is_import_mode)
                || (hir.exprs.iter()).any(|e| matches!(e.kind, ExprKind::ImportCall { .. })));
        let extensionless_import = |spec: Atom| {
            let text = atoms.bytes(spec);
            if !needs_extensions
                || !path_is_relative(text)
                || strings::contains_char(get_base_file_name(text), b'.')
            {
                return None;
            }
            let stem = join(parent_directory(path), text);
            let for_tsx: &'static [u8] = if options.jsx == JsxEmit::Preserve {
                b".jsx"
            } else {
                b".js"
            };
            let suggested = [
                (&b".mts"[..], &b".mjs"[..]),
                (b".ts", b".js"),
                (b".cts", b".cjs"),
                (b".mjs", b".mjs"),
                (b".js", b".js"),
                (b".cjs", b".cjs"),
                (b".tsx", for_tsx),
                (b".jsx", b".jsx"),
                (b".json", b".json"),
            ]
            .into_iter()
            // `HasTrailingDirectorySeparator`: `./dir/` can't be a file name without its extension.
            .filter(|_| !matches!(text.last(), Some(b'/' | b'\\')))
            .find(|(e, _)| host.is_file(&[&stem[..], e].concat()));
            Some((spec, suggested.map(|found| found.1)))
        };
        if let Some((spec, _)) = runtime {
            extensionless_imports.extend(extensionless_import(spec));
            module_names.push((spec, default_mode, NameUse::Import));
        }
        // `file.Imports()`, then `file.ModuleAugmentations`, each with its sort key in that order.
        // The specifiers of statements come before those of `import()`, the call and the type.
        const AFTER_IMPORTS: (bool, u32) = (true, u32::MAX);
        let mut keyed_names: Vec<((bool, u32), (Atom, ResolutionMode, NameUse))> = Vec::new();
        // Groups the uses by specifier, each group in the order of `specifier_uses`. A barrel file has thousands of
        // specifiers, so a scan of all uses for each one is quadratic.
        let uses = hir.specifier_uses.iter().enumerate();
        let mut uses_by_specifier: Vec<(u32, u32)> =
            uses.map(|(at, u)| (u.spec.0, at as u32)).collect();
        uses_by_specifier.shared_sort_unstable();
        let uses_of = |spec: Atom| {
            let from = uses_by_specifier.partition_point(|it| it.0 < spec.0);
            let group = uses_by_specifier[from..].iter();
            let group = group.take_while(move |it| it.0 == spec.0);
            group.map(|it| &hir.specifier_uses[it.1 as usize])
        };
        // `collectModuleReferences`: of the imports in the body of a `declare module "m"` in a
        // script, only non-relative specifiers are resolved.
        let ambient = bound
            .ambient_specifiers
            .iter()
            .filter(|&&spec| !is_relative(atoms.bytes(spec)));
        for &spec in ambient
            .chain(&bound.specifiers)
            .chain(bound.module_augmentations.iter())
        {
            extensionless_imports.extend(extensionless_import(spec));
            // It's resolved in each mode that one of `file.Imports()` requests. Each mode is paired
            // with the sort key of its first use.
            let mut modes = [(default_mode, AFTER_IMPORTS); 3];
            let mut count = 0;
            for u in uses_of(spec).filter(|u| is_import(u)) {
                let mode = mode_for_usage_location(options, default_mode, u);
                let sort_key = (u.kind.is_dynamic(), u.pos);
                match modes[..count].iter_mut().find(|known| known.0 == mode) {
                    Some(known) => known.1 = known.1.min(sort_key),
                    None => {
                        modes[count] = (mode, sort_key);
                        count += 1;
                    }
                }
            }
            let imported = count;
            // A module augmentation resolves the module the way the file itself would, regardless
            // of other uses of the specifier. It doesn't add the file to the program.
            let is_module_name = bound.ambient_modules.iter().any(|m| m.0 == spec);
            if (count == 0 || is_module_name && hir.is_module_for(ModuleName::String(spec)))
                && !modes[..count].iter().any(|known| known.0 == default_mode)
            {
                modes[count] = (default_mode, AFTER_IMPORTS);
                count += 1;
            }
            for (i, &(mode, sort_key)) in modes[..count].iter().enumerate() {
                let name_use = match i < imported || !is_module_name {
                    true => NameUse::Import,
                    false => NameUse::Augmentation,
                };
                keyed_names.push((sort_key, (spec, mode, name_use)));
            }
        }
        if !keyed_names.is_sorted_by_key(|name| name.0) {
            keyed_names.shared_sort_by_key(|name| name.0);
        }
        module_names.extend(keyed_names.into_iter().map(|name| name.1));
        module_names.retain(|name| !declared_here.contains(&name.0));
        // An inferred file that runs sees what it runs with.
        let answers_from_code = (code.as_deref_mut())
            .is_some_and(|code| code.answer_types_from_code(role, &module_names));
        if answers_from_code {
            module_names.retain(|name| {
                let mut uses = uses_of(name.0).peekable();
                uses.peek().is_some() && uses.all(|u| hir.is_in_jsdoc(u.pos))
            });
            extensionless_imports.clear();
        }
        resolve_ahead(&module_names);
        let mut imports = Vec::new();
        let (mut untyped_imports, mut untyped_import_files) = (Vec::new(), Vec::new());
        let mut untyped_import_alternates = Vec::new();
        let mut resolved_packages: Vec<(Atom, bool)> = Vec::new();
        let (mut jsx_imports, mut json_imports) = (Vec::new(), Vec::new());
        let (mut arbitrary_extension_imports, mut arbitrary_extension_files) =
            (Vec::new(), Vec::new());
        let (mut ts_extension_imports, mut project_reference_imports) = (Vec::new(), Vec::new());
        let mut build_output_imports = Vec::new();
        let (mut unbuilt_imports, mut redirected_imports) = (Vec::new(), Vec::new());
        let (mut extra_extension_imports, mut unclaimed_imports) = (Vec::new(), Vec::new());
        for (spec, mode, name_use) in module_names {
            let text = atoms.bytes(spec);
            if text.is_empty() {
                continue;
            }
            if let (Some(build), Some(code)) = (build, code.as_deref_mut())
                && code.answer_types_from_data_loader(build.host, spec, mode)
            {
                continue;
            }
            let resolved = resolver.resolve_module_name(text, from, mode);
            // In a build: `bun check` resolves with the options of the program in every file, and a build reports no error that it does not.
            let resolved = resolved.or_else(|| {
                let is_governed = build.is_some() && !std::ptr::eq(resolver, program_resolver);
                let program = is_governed.then_some(program_resolver)?;
                program.resolve_module_name(text, from, mode)
            });
            let Some(resolved) = resolved else {
                if let Some(unclaimed) = resolver.unclaimed_content_mapper_file_of(text, from, mode)
                {
                    unclaimed_imports.push((spec, mode, atoms.intern(unclaimed)));
                }
                if let Some(code) = code.as_deref_mut() {
                    code.answer_types_from_named_loader(spec, mode);
                }
                continue;
            };
            let (key, found) = ((spec, mode), resolved.file_name);
            if let Some(id) = resolved.package_id {
                let package = (atoms.intern(id.name), found.ends_with(b".d.ts"));
                if !resolved_packages.contains(&package) {
                    resolved_packages.push(package);
                }
            }
            if resolved.using_ts_extension {
                ts_extension_imports.push(key);
            }
            if resolved.using_extra_extension {
                extra_extension_imports.push(key);
            }
            if resolved.is_project_reference_redirect {
                project_reference_imports.push(key);
            }
            if resolved.is_source_of_build_output {
                build_output_imports.push(key);
            }
            let extension = Extension::of(host, &resolved);
            // `!resolutionExtensionIsTSOrJson(Extension)`
            let is_javascript = matches!(extension, Extension::Js | Extension::Jsx);
            if is_javascript {
                untyped_imports.push(key);
                if let Some(types) = resolved.alternate_result {
                    untyped_import_alternates.push((spec, mode, atoms.intern(types)));
                }
                let package = resolved.package_id.map(|id| atoms.intern(id.name));
                untyped_import_files.push((atoms.intern(found), package));
            }
            // `resolveExternalModule` uses the program's options.
            let diagnostic = get_resolution_diagnostic(program_options, extension, hir);
            match diagnostic {
                Some(6142) => jsx_imports.push((spec, mode, atoms.intern(found))),
                Some(7042) => json_imports.push((spec, mode, atoms.intern(found))),
                Some(6263) => {
                    arbitrary_extension_imports.push(key);
                    arbitrary_extension_files.push(atoms.intern(found));
                }
                _ => {}
            }
            // "Don't treat redirected files as JS files."
            let is_js_file =
                is_javascript && !program_options.is_source_of_referenced_project(found);
            let should_add_file = name_use == NameUse::Import
                && get_resolution_diagnostic(options, extension, hir).is_none()
                && !options.no_resolve
                && !(program_options.imports_of_sources_add_no_file
                    && hir.kind != FileKind::Declaration
                    && !(resolved.is_external_library_import
                        && crate::resolve::is_declaration_file_name(found)))
                && !(is_js_file && !options.allow_js);
            // `parseTask.load`: the declaration file is read in place of a source of a referenced
            // project. Any other file needs an extension that the program supports.
            let redirect = program_options.parse_file_redirect(found);
            if let Some(output) = redirect {
                let source = atoms.intern(found);
                unbuilt_imports.push((spec, mode, atoms.intern(output), source));
            }
            let unsupported_extension = if should_add_file && redirect.is_none() {
                load_error(host, program_options, found)
            } else {
                None
            };
            let unsupported_extension = unsupported_extension.map(|code| {
                let mode_of = |u: &SpecifierUse| mode_for_usage_location(options, default_mode, u);
                let uses = hir.specifier_uses.iter();
                let uses = uses
                    .filter(|u| u.spec == spec && mode_of(u) == mode && !u.kind.is_source_phase());
                let first = uses.min_by_key(|u| u.pos);
                let span = first.map(|u| (u.pos, end_of_string_literal(&hir.text, u.pos)));
                UnsupportedExtension { code, span }
            });
            // The file that runs stands for its other names.
            let in_program = match (code.as_deref(), redirect) {
                (Some(code), None) => code.program_path(host, key, found),
                _ => found,
            };
            if in_program != found {
                redirected_imports.push((spec, mode, atoms.intern(found)));
            }
            imports.push(Resolution {
                spec,
                mode,
                path: redirect.map_or(in_program, |output| resolver.keep(output)),
                file_to_add: (should_add_file
                    && redirect.is_none_or(|output| host.is_file(output)))
                .then_some(NOT_NUMBERED),
                increases_depth: resolved.is_external_library_import,
                package_id: resolved.package_id.filter(|_| redirect.is_none()),
                is_importable: matches!(diagnostic, None | Some(6142)),
                unsupported_extension,
            });
        }
        // They are processed by kind: paths, then types, then libraries.
        let (mut references, mut types, mut libs) = (Vec::new(), Vec::new(), Vec::new());
        let (mut missing_references, mut unread_references) = (Vec::new(), Vec::new());
        for &(kind, value, pos, mode) in hir.references.iter().filter(|_| !answers_from_code) {
            // `noResolve`: only library references are still processed.
            if program_options.no_resolve
                && matches!(kind, ReferenceKind::Path | ReferenceKind::Types)
            {
                continue;
            }
            let value = atoms.bytes(value);
            match kind {
                ReferenceKind::Path => {
                    let written = referenced_path(value, path);
                    match referenced_file(host, program_options, &written, path) {
                        Ok(found) => match program_options.parse_file_redirect(&found) {
                            Some(output) if host.is_file(output) => {
                                references.push((resolver.keep(output), false, false, None));
                            }
                            Some(_) => {}
                            // `parseTask.load`: the task finds that no content mapper reads the file.
                            None if (program_options.content_mapper_file_matcher)
                                .is_unclaimed(&found) =>
                            {
                                let end = pos + value.len() as u32;
                                unread_references.push((pos, end, resolver.keep(&found), 18140));
                            }
                            None => references.push((resolver.keep(&found), false, false, None)),
                        },
                        Err(code) => missing_references.push((pos, code)),
                    }
                }
                ReferenceKind::Lib => {
                    if program_options.no_lib {
                        continue;
                    }
                    match referenced_lib(host, program_options, value) {
                        Some(lib) => {
                            let found = lib_path(program_resolver, program_options, &lib);
                            let found = resolver.keep(&found);
                            match unsupported_extension_of_lib(host, program_options, found) {
                                Some(code) => {
                                    let end = pos + value.len() as u32;
                                    unread_references.push((pos, end, found, code));
                                }
                                None => libs.push((found, true, false, None)),
                            }
                        }
                        None => missing_references.push((pos, 2726)),
                    }
                }
                ReferenceKind::Types => {
                    // `getModeForTypeReferenceDirectiveInFile`
                    let mode = if mode == ResolutionMode::None {
                        implied_format
                    } else {
                        mode
                    };
                    match resolver.resolve_type_reference_and_id(
                        value,
                        from,
                        mode,
                        program_options.trace_resolution.then_some(&types_tracer),
                    ) {
                        Some((found, is_external, package_id)) => {
                            types.push((resolver.keep(&found), false, is_external, package_id));
                        }
                        None => missing_references.push((pos, 2688)),
                    }
                }
            }
        }
        references.extend(types);
        references.extend(libs);
        let has_conditional_or_mapped_type = AtomicBool::new(has_conditional_or_mapped_type(hir));
        let identifiers = match bound.extent == BindExtent::Unbound && build.is_none() {
            true => hir.source_len / BYTES_PER_IDENTIFIER,
            false => count_identifiers(hir),
        };
        let exposure = if is_lib {
            Exposure::DefaultLibrary
        } else if (hir.has_module_syntax || bound.commonjs_indicator.is_some())
            && hir.script_for_project != Some(ScriptContent::CodeAndDeclarations)
            && bound.global_augmentations.is_empty()
            && bound.ambient_modules.is_empty()
            && bound.pattern_ambient_modules.is_empty()
            && bound.umd_globals.is_empty()
        {
            Exposure::Closed
        } else {
            Exposure::Open
        };
        let adds_no_globals = exposure == Exposure::Closed
            && matches!(hir.kind, FileKind::Code(ScriptKind::Ts | ScriptKind::Tsx))
            && hir.has_module_syntax;
        let (type_resolutions_trace, resolutions_trace) =
            (types_tracer.into_traces(), tracer.into_traces());
        let parse = parsed.unwrap_or_else(|_| Parse {
            hir: hir::File::empty_in(arena),
            bound: Bound::empty_in(arena),
            is_shared: false,
        });
        let module = Module {
            facts: TreeFacts::of(&parse.hir, &parse.bound),
            exposure,
            // `load` fills `path`, `imports` and `edges`.
            path: Path::init(b""),
            imports: map_in(arena),
            untyped_imports: few_in(untyped_imports, arena),
            untyped_import_files: few_in(untyped_import_files, arena),
            resolved_packages: few_in(resolved_packages, arena),
            untyped_import_alternates: few_in(untyped_import_alternates, arena),
            jsx_imports: few_in(jsx_imports, arena),
            json_imports: few_in(json_imports, arena),
            ts_extension_imports: few_in(ts_extension_imports, arena),
            extra_extension_imports: few_in(extra_extension_imports, arena),
            arbitrary_extension_imports: few_in(arbitrary_extension_imports, arena),
            arbitrary_extension_files: few_in(arbitrary_extension_files, arena),
            unclaimed_imports: few_in(unclaimed_imports, arena),
            extensionless_imports: few_in(extensionless_imports, arena),
            missing_references: few_in(missing_references, arena),
            is_esm,
            specifies_esm,
            implied_format,
            default_mode,
            package_json_without_type,
            package_json_directory: resolver
                .package_json_directory(path)
                .map_or(Atom::NONE, |directory| atoms.intern(directory)),
            edges: &[],
            redirected_imports: few_in(redirected_imports, arena),
            project_reference_imports: few_in(project_reference_imports, arena),
            build_output_imports: few_in(build_output_imports, arena),
            unbuilt_imports: few_in(unbuilt_imports, arena),
            project_reference_source: Atom::NONE,
            redirect_for_resolution,
            is_from_external_library: false,
            tree_readers: TreeReaders::Referrers,
            imports_from_unresolved_reexports: false,
            adds_no_globals,
            has_conditional_or_mapped_type,
            identifiers,
            content_mapped: None,
            role,
            compiled: None,
            code_edges: &[],
            is_in_types_program: true,
            runs_other_code: false,
            holds_code_that_never_runs: false,
        };
        let trees = UnsafeCell::new(ModuleTrees {
            hir: parse.hir,
            bound: parse.bound,
            transient_symbols: ArenaVec::new_in(arena),
            kept_text: None,
            late_links: Default::default(),
        });
        Loaded {
            module: ArenaBox::new_in(ModuleWithTrees { module, trees }, arena),
            parse: None,
            imports,
            references,
            reference_numbers: Vec::new(),
            supplemental: Vec::new(),
            unread_references,
            type_resolutions_trace,
            resolutions_trace,
        }
    }

    /// Errors in what the options refer to, not attributable to any file. Errors in the options
    /// themselves are in `options.problems`.
    pub fn program_problems(&self) -> &[Problem] {
        self.program_errors
    }

    /// A page that `file` imports represents its scripts.
    pub fn scripts_of_pages(&self, host: &dyn Host, file: FileId) -> Vec<Vec<u8>> {
        let directory = parent_directory(self.module(file).file_name());
        let specifiers = self.bound(file).specifiers.iter();
        (specifiers.map(|&it| self.atoms.bytes(it)))
            .filter(|it| it.ends_with(b".html") && is_relative(it))
            .flat_map(|page| host.scripts_of_page(&join(directory, page)))
            .collect()
    }

    /// `GetIncludeProcessorDiagnostics`: errors about the inclusion of a file in the program,
    /// reported at a reference to it in `file`. The second and the third fields are the span.
    pub fn include_problems_in(
        &self,
        file: FileId,
    ) -> impl Iterator<Item = &(FileId, u32, u32, Problem)> {
        self.include_errors
            .iter()
            .filter(move |problem| problem.0 == file)
    }

    /// `getContentMapperModuleFormatDiagnostic`: the problem with the module format of the text that a content mapper
    /// produced for `file`, if it has one. It's reported at the start of that text, with the file's syntax errors.
    pub fn module_format_problem(&self, file: FileId) -> Option<&Problem> {
        let errors = self.module_format_errors;
        let at = errors.binary_search_by_key(&file, |it| it.0).ok()?;
        Some(&errors[at].1)
    }

    /// The files with `GetIncludeProcessorDiagnostics`.
    pub fn files_with_include_problems(&self) -> Vec<FileId> {
        let with_errors = self.include_errors.iter().map(|it| it.0);
        let files = (0..self.modules.len()).map(|at| FileId(at as u32));
        let without_references = files.filter(|&it| !self.module(it).missing_references.is_empty());
        let mut files: Vec<FileId> = without_references.chain(with_errors).collect();
        files.shared_sort_unstable();
        files.dedup();
        files
    }

    /// The module that `file` imports implicitly for its JSX.
    pub fn jsx_runtime(&self, file: FileId) -> Option<Atom> {
        let module = &self.modules[file.idx()];
        if !crate::resolve::imports_jsx_runtime(module.language_file_name()) {
            return None;
        }
        let runtime = jsx_runtime_of(self.module_options(file), self.hir(file), &self.atoms)?;
        self.atoms.lookup(&runtime)
    }

    // ───────────────────────────── merging ─────────────────────────────

    #[inline]
    /// `rank_of_file`, indexed by file.
    pub(crate) fn ranks(&self) -> &'s [u32] {
        self.ranks
    }

    /// True for a module that exports nothing and declares nothing global. False while the file has no symbols.
    pub(crate) fn exposes_nothing(&self, file: FileId) -> bool {
        let module = self.module(file);
        module.adds_no_globals
            && !module.facts.has_export_stars
            && self.bound(file).symbols.len() != 0
            && self.each_export(self.file_symbol(file)).len() == 0
    }

    /// `Module::is_closed`
    #[cfg(any(test, feature = "test_support"))]
    pub fn is_closed(&self, file: FileId) -> bool {
        self.modules[file.idx()].is_closed()
    }

    /// The position of `file` in the order in which the files are checked. That's the order of the program, unless
    /// `Options::visits` asks for another one. `u32::MAX` for a file that is never checked.
    #[inline]
    pub fn rank_of_file(&self, file: FileId) -> u32 {
        self.ranks[file.idx()]
    }

    /// False if `Options::visits` asks for anything but a check of every file in the order of the program.
    #[inline]
    pub fn is_checked_in_program_order(&self) -> bool {
        #[cfg(feature = "baselines")]
        return matches!(self.options.visits, crate::resolve::Visits::EveryFile);
        #[cfg(not(feature = "baselines"))]
        true
    }

    /// The files in the order in which they are checked. `rank_of_file` is a file's index in it.
    #[inline]
    pub fn visit_order(&self) -> &'s [FileId] {
        #[cfg(feature = "baselines")]
        return self.visit_order;
        #[cfg(not(feature = "baselines"))]
        self.order
    }

    /// `fileIndexMap`: the index of `file` among the files of the program, which `compareNodes` uses.
    #[inline]
    pub fn index_in_program(&self, file: FileId) -> u32 {
        #[cfg(feature = "baselines")]
        return self.program_ranks[file.idx()];
        #[cfg(not(feature = "baselines"))]
        self.ranks[file.idx()]
    }

    /// `getDefaultLibFilePriority`
    fn default_lib_file_priority(&self, file: FileId) -> usize {
        let path = self.modules[file.idx()].file_name();
        let is_in_lib_dir = path
            .strip_prefix(self.options.lib_dir.trim_end_with(|c| c == '/'))
            .is_some_and(|rest| rest.starts_with(b"/"));
        if is_in_lib_dir {
            let basename =
                &path[strings::last_index_of_char(path, b'/').map_or(0, |slash| slash + 1)..];
            if basename == b"lib.d.ts" || basename == b"lib.es6.d.ts" {
                return 0;
            }
            let name = basename.strip_prefix(b"lib.").unwrap_or(basename);
            let name = name.strip_suffix(b".d.ts").unwrap_or(name);
            if let Some(index) = crate::resolve::LIBS.iter().position(|lib| lib == name) {
                return index + 1;
            }
        }
        crate::resolve::LIBS.len() + 2
    }

    /// `getProcessedFiles`: `collectFiles(rootTasks)` walks depth first from each task and lists a file after
    /// everything it refers to. The files with a `libFile` come first, sorted (`sortLibs`).
    fn declaration_order(&self, starts: &[FileId], summaries: &[ModuleSummary]) -> Vec<FileId> {
        let mut seen = vec![false; self.modules.len()];
        let mut libs = Vec::new();
        let mut others = Vec::new();
        // `rootTasks`: the root files, the libraries, what the automatic type directives resolve to.
        let root_tasks = (starts[self.libs_end..self.roots_end].iter())
            .chain(&starts[..self.libs_end])
            .chain(&starts[self.roots_end..]);
        for &start in root_tasks {
            // (file, how many of its edges have been followed)
            let mut stack: Vec<(FileId, usize)> = Vec::new();
            if !std::mem::replace(&mut seen[start.idx()], true) {
                stack.push((start, 0));
            }
            while let Some(top) = stack.last_mut() {
                let (file, next) = *top;
                match summaries[file.idx()].edges.get(next) {
                    Some(&edge) => {
                        top.1 += 1;
                        if !std::mem::replace(&mut seen[edge.idx()], true) {
                            stack.push((edge, 0));
                        }
                    }
                    None => {
                        if summaries[file.idx()].is_lib {
                            libs.push(file)
                        } else {
                            others.push(file)
                        }
                        stack.pop();
                    }
                }
            }
        }
        self.order_code_files(&mut seen, &mut libs, &mut others);
        if self.options.orders_files_as_listed {
            let path_of = |file: FileId| self.modules[file.idx()].file_name();
            others.shared_sort_by_as_go(|&left, &right| {
                compare_as_listed(path_of(left), path_of(right))
            });
        }
        libs.shared_sort_by_cached_key(|&file| self.default_lib_file_priority(file));
        libs.extend(others);
        libs
    }

    /// True if `mergeModuleAugmentation` merges `symbol` of `file`.
    pub fn merges_module_augmentation(&self, file: FileId, symbol: SymbolId) -> bool {
        let trees = self.trees(file);
        let collected = module_augmentations(&trees.hir, &self.atoms);
        merges_module_augmentation(&trees.bound, &collected, symbol)
    }

    /// `declaring` is `order` minus the modules without a global augmentation, an `export as namespace` or a
    /// `declare module`.
    /// `last_resort`: `Options::declarations_of_last_resort`.
    fn merge(&mut self, host: &dyn Host, declaring: &[FileId], last_resort: Option<FileId>) {
        self.records_module_links = true;
        self.make_global_this_symbol();
        // `initializeChecker`: file by file, the declarations of scripts and the names under which
        // modules are globally visible; then the global augmentations of modules.
        let passes =
            (declaring.iter().map(|&id| (id, false))).chain(declaring.iter().map(|&id| (id, true)));
        for (id, augmentations) in passes {
            if Some(id) == last_resort {
                continue;
            }
            let file = id.idx();
            let ModuleTrees { hir, bound, .. } = self.trees(id);
            let mut additions: Vec<(Atom, SymbolId)> = Vec::new();
            if !augmentations && !self.modules[file].is_module() {
                additions.extend(bound.table(bound.scopes[0].locals));
            }
            if augmentations && !bound.global_augmentations.is_empty() {
                let collected = module_augmentations(hir, &self.atoms);
                for &augmentation in &bound.global_augmentations {
                    if !merges_module_augmentation(bound, &collected, augmentation) {
                        continue;
                    }
                    let exports = bound.symbol(augmentation).exports;
                    additions.extend(bound.table(exports));
                }
            }
            for (name, s) in additions {
                let sym = Sym { file: id, id: s };
                // `mergeGlobalSymbol`
                let merged = match self.globals.get(name).copied() {
                    Some(existing) => self.merge_symbol(existing, sym, false),
                    None => self.get_merged_symbol(sym),
                };
                self.globals.insert(name, merged);
            }
            // The first declaration of a name owns it. What a later file declares under the name of
            // a module is merged into the module.
            if !augmentations {
                for &(name, symbol) in self.modules[file].trees().bound.umd_globals.iter() {
                    if !self.globals.contains_key(name) {
                        self.globals.insert(
                            name,
                            Sym {
                                file: id,
                                id: symbol,
                            },
                        );
                    }
                }
            }
        }
        // Such a name is global, as for the project of its file. Where TypeScript would report a duplicate it stays the
        // file's own, as in a module.
        for &id in declaring {
            let ModuleTrees { hir, bound, .. } = self.trees(id);
            if hir.script_for_project != Some(ScriptContent::CodeAndDeclarations) {
                continue;
            }
            let erased = find_erased_declarations(hir);
            let locals = bound.table(bound.scopes[0].locals).iter();
            let is_erased = |symbol: SymbolId| {
                bound
                    .symbol(symbol)
                    .decls
                    .iter()
                    .all(|it| erased.contains(it))
            };
            let found: Vec<(Atom, SymbolId)> = locals
                .copied()
                .filter(|&(_, symbol)| is_erased(symbol))
                .collect();
            for (name, symbol) in found {
                let own = Sym {
                    file: id,
                    id: symbol,
                };
                let merged = match self.globals.get(name).copied() {
                    Some(existing) if self.can_merge(existing, own) => {
                        self.merge_symbol(existing, own, false)
                    }
                    Some(_) => continue,
                    None => self.get_merged_symbol(own),
                };
                self.globals.insert(name, merged);
            }
        }
        if let Some(id) = last_resort {
            let bound = self.bound(id);
            let locals: Vec<(Atom, SymbolId)> = bound.table(bound.scopes[0].locals).to_vec();
            for (name, symbol) in locals {
                if !self.globals.contains_key(name) {
                    let merged = self.get_merged_symbol(Sym {
                        file: id,
                        id: symbol,
                    });
                    self.globals.insert(name, merged);
                }
            }
        }
        let mut augmentations: Vec<(FileId, Atom, Sym)> = Vec::new();
        for &id in declaring
            .iter()
            .filter(|&&id| Some(id) != last_resort)
            .chain(&last_resort)
        {
            let file = id.idx();
            self.add_pattern_ambient_modules(id);
            let mut collected: Option<Vec<ModuleId>> = None;
            for at in 0..self.bound(id).ambient_modules.len() {
                let (name, symbol, is_global) = self.bound(id).ambient_modules[at];
                let sym = Sym {
                    file: id,
                    id: symbol,
                };
                if !is_global {
                    let trees = self.trees(id);
                    let collected = collected
                        .get_or_insert_with(|| module_augmentations(&trees.hir, &self.atoms));
                    if merges_module_augmentation(&trees.bound, collected, symbol) {
                        augmentations.push((id, name, sym));
                    }
                    continue;
                }
                // `!IsExternalOrCommonJSModule(file)`: it is a local of a CommonJS module.
                if self.modules[file].is_commonjs() {
                    continue;
                }
                let merged = match self.ambient_modules.get(&name).copied() {
                    Some(_) if Some(id) == last_resort => continue,
                    Some(existing) => self.merge_symbol(existing, sym, false),
                    None => sym,
                };
                self.ambient_modules.insert(name, merged);
            }
        }
        self.merge_pattern_ambient_modules();
        for (file, name, sym) in augmentations {
            let (module, may_add) = (
                self.module(file),
                !self.files_that_may_not_add.contains(&file),
            );
            if !may_add
                && (module.build_output_imports).contains(&(name, module.default_mode))
                && !self.ambient_modules.contains_key(&name)
            {
                continue;
            }
            match self.module_of_specifier_as(file, name, module.default_mode) {
                // An augmentation of a module that is `export = ns` is merged into `ns`.
                Some(main_module) => {
                    let main_module = self.external_module_symbol_to_augment(main_module);
                    // `mergeModuleAugmentation`: a module whose `export =` target isn't a
                    // namespace can't be augmented.
                    if !self.flags(main_module).intersects(SymFlags::NAMESPACE) {
                        self.augmentations_of_non_modules.push(sym);
                        continue;
                    }
                    // `mergeModuleAugmentation`: an augmentation of `a.svg`, which only the pattern
                    // `*.svg` declares, isn't merged into the pattern. Instead the contents of the
                    // pattern are merged into the augmentation, which is registered under its own
                    // name.
                    if self.is_pattern_ambient_module(main_module) {
                        let merged = self.merge_symbol(sym, main_module, true);
                        let augmentation = PatternAugmentation {
                            merged,
                            target: main_module,
                        };
                        self.pattern_augmentations.insert(name, augmentation);
                        continue;
                    }
                    // An augmentation of a name that the module only re-exports with `export *` is
                    // merged into the symbol at its declaration.
                    // `getResolvedMembersOrExportsOfSymbol` calls `getExportsOfModuleWorker`, and
                    // stores nothing in `moduleSymbolLinks`.
                    let resolved_exports = if self.export_stars_of(main_module).is_empty() {
                        SymbolMap::new_in(self.arena)
                    } else {
                        let links = resolve!(&*self, resolver => resolver.exports_of_module_worker(main_module));
                        for collision in links.export_collisions {
                            let (target, source) = collision.symbols;
                            self.record_circular_aliases(target);
                            self.record_circular_aliases(source);
                            self.export_collisions_at_merge.push(*collision);
                        }
                        links.resolved_exports
                    };
                    for (name, addition) in self.exports_in_table(sym) {
                        if self.export(main_module, name).is_none()
                            && let Some(&found) = resolved_exports.get(name)
                        {
                            let resolved = match self.is_non_local_alias(found) {
                                true => self.resolve_alias_if_needed(found),
                                false => Some(found),
                            };
                            let Some(resolved) = resolved else {
                                self.record_circular_aliases(found);
                                continue;
                            };
                            if !may_add
                                && self.exports_only_by_build_outputs(main_module.file, resolved)
                            {
                                continue;
                            }
                            // `mergeSymbol`: symbols that can't merge stay separate, and the
                            // module has the augmentation's symbol under the name.
                            if self
                                .flags(resolved)
                                .intersects(get_excluded_symbol_flags(self.flags(addition)))
                            {
                                // `reportMergeSymbolError(target, source)`, where `target` is the
                                // entry: an alias isn't resolved.
                                let rejected_target = match self.is_non_local_alias(found) {
                                    true => found,
                                    false => self.canonical(resolved),
                                };
                                self.reject_merge(rejected_target, addition);
                                continue;
                            }
                            self.merge_symbol(found, addition, false);
                        }
                    }
                    self.merge_symbol(main_module, sym, false);
                }
                // `mergeModuleAugmentation`: an augmentation of a module that doesn't exist is
                // ignored.
                None => {}
            }
        }
        self.records_module_links = false;
        let at_merge = self.module_links_at_merge.get_mut().iter();
        if at_merge.len() != 0 {
            self.modules_resolved_at_merge = self
                .arena
                .alloc_slice_fill_iter(at_merge.map(|links| links.0));
        }
        for (index, module) in self.modules.iter().enumerate() {
            let file = FileId(index as u32);
            for &(import, taker) in module.trees().bound.names_taken_from_imports() {
                self.placeholders.push((Sym { file, id: import }, taker));
            }
        }
        // Each file is visited once, however many of its names are redirected.
        let mut placeholders =
            std::mem::replace(&mut self.placeholders, ArenaVec::new_in(self.arena));
        placeholders.shared_sort_unstable();
        for file_placeholders in placeholders.chunk_by(|a, b| a.0.file == b.0.file) {
            let is_placeholder = |symbol: &mut SymbolId| {
                if let Ok(i) = file_placeholders.binary_search_by_key(symbol, |s| s.0.id) {
                    *symbol = file_placeholders[i].1;
                }
            };
            let bound = &mut self.modules[file_placeholders[0].0.file.idx()]
                .trees_mut()
                .bound;
            bound.entries.make_owned_in(self.arena);
            (bound.expr_symbol).change_each_in(self.arena, is_placeholder);
            bound
                .entries
                .iter_mut()
                .map(|e| &mut e.1)
                .for_each(is_placeholder);
        }
        // The binder resolved the identifiers of the local symbols to the exports.
        let mut cloned_locals =
            std::mem::replace(&mut self.cloned_locals, ArenaVec::new_in(self.arena));
        cloned_locals.shared_sort_unstable();
        for file_locals in cloned_locals.chunk_by(|a, b| a.0.file == b.0.file) {
            let ModuleTrees { hir, bound, .. } =
                self.modules[file_locals[0].0.file.idx()].trees_mut();
            let names = file_locals.iter().map(|it| bound.symbol(it.1).name);
            let names: SmallVec<[Atom; 4]> = names.collect();
            let mut exprs = (0..).map(ExprId);
            (bound.expr_symbol).change_each_in(self.arena, |symbol| {
                let e = exprs.next();
                let first = file_locals.partition_point(|it| it.0.id < *symbol);
                if file_locals.get(first).is_none_or(|it| it.0.id != *symbol) {
                    return;
                }
                // Several local symbols can have one `exportSymbol`.
                if let Some(ExprKind::Ident(name)) = e.map(|e| hir[e].kind)
                    && let Some(local) = (first..file_locals.len())
                        .take_while(|&at| file_locals[at].0.id == *symbol)
                        .find(|&at| names[at] == name)
                {
                    *symbol = file_locals[local].1;
                }
            });
        }
        // `addUndefinedToGlobalsOrErrorOnRedeclaration`
        if !self.modules.is_empty() && !self.globals.contains_key(known::undefined) {
            self.globals.insert(known::undefined, self.undefined_symbol);
        }
        let counts = self.make_transient_symbols(host);
        // The target an alias resolved to during the symbol merge may since have become part of a merged symbol.
        let session = self.session;
        let symbols = Bases::new_in(counts.into_iter(), &session);
        self.alias_symbol_links = ByNodeIndirect::new_in(&symbols, session);
        for &(alias, links) in self.circular_at_merge.iter().chain(&self.resolved_at_merge) {
            self.alias_symbol_links.insert_ref(alias, links);
        }
        self.memo = Memo::new_in(&symbols, session);
        for &part in self.merged_symbols.keys() {
            self.memo.whole.insert(part, Some(self.canonical(part)));
        }
        for &whole in self.merged_parts.keys() {
            if !self.merged_symbols.contains_key(&whole) {
                self.memo.whole.insert(whole, Some(whole));
            }
        }
        let at_merge = ArenaVec::new_in(self.arena);
        for (module, links) in std::mem::replace(self.module_links_at_merge.get_mut(), at_merge) {
            let links = self.with_merged_exports(links);
            self.memo.module_links.insert_ref(module, links);
        }
        self.phase = Phase::Merged;
        self.free_identifiers_hidden_by_namespace_exports();
    }

    /// At a namespace or an enum, `NameResolver.Resolve` looks in the exports of the merged symbol before it continues in
    /// the enclosing scope. The binder only knows its own file's declarations. Where it has resolved an identifier to
    /// one outside of the namespace, and another file exports the name from there, the identifier becomes one that
    /// the file doesn't declare.
    fn free_identifiers_hidden_by_namespace_exports(&mut self) {
        for at in 0..self.modules.len() {
            let file = FileId(at as u32);
            let bound = self.bound(file);
            if bound.idents_out_of_namespaces.is_empty() {
                continue;
            }
            // A file refers to few names often.
            let mut known = FxHashMap::default();
            // Its buffer is dropped. A lookup that stored the links of an alias would decide where the link enters a
            // cycle of aliases.
            let resolver = AliasResolver::new(self, Some(Resolved::default()));
            // `getResolvedSymbol`: the local symbol of an export that a block of the file declares comes before the
            // exports of the merged symbol, also if that export can't merge with another file's.
            let meaning = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
            let is_hidden = |&&(e, scope): &&(ExprId, ScopeId)| {
                let ExprKind::Ident(name) = self.hir(file)[e].kind else {
                    return false;
                };
                *known.entry((scope, name)).or_insert_with(|| {
                    (resolver.resolve_name(file, scope, name, meaning))
                        .is_some_and(|found| found.file != file)
                })
            };
            let idents = bound.idents_out_of_namespaces.iter();
            let hidden: Vec<(ExprId, ScopeId)> = idents.filter(is_hidden).copied().collect();
            drop(resolver);
            if hidden.is_empty() {
                continue;
            }
            let is_hidden = |e: ExprId| hidden.binary_search_by_key(&e, |it| it.0).is_ok();
            let mut free: Vec<_> = bound.free_idents.iter().chain(&hidden).copied().collect();
            free.shared_sort_unstable_by_key(|it| it.0);
            let aliases = bound.alias_idents.iter().filter(|it| !is_hidden(it.0));
            let aliases: Vec<_> = aliases.copied().collect();
            let assignments = bound.assignments.iter().filter(|it| !is_hidden(it.1));
            let assignments: Vec<_> = assignments.copied().collect();
            let (arena, bound) = (self.arena, &mut self.modules[at].trees_mut().bound);
            bound.free_idents = Fixed::copied_in(arena, &free);
            bound.alias_idents = Fixed::copied_in(arena, &aliases);
            bound.assignments = Fixed::copied_in(arena, &assignments);
            let mut e = 0;
            bound.expr_symbol.change_each_in(arena, |symbol| {
                if is_hidden(ExprId(e)) {
                    *symbol = SymbolId::NONE;
                }
                e += 1;
            });
        }
    }

    /// Converts `links`, whose `resolved_exports` are the tables' entries, to the form that's
    /// stored once symbols are merged.
    fn with_merged_exports(&self, mut links: ModuleSymbolLinks<'s>) -> ModuleSymbolLinks<'s> {
        let mut unmerged = Vec::new();
        for at in 0..links.resolved_exports.len() {
            let (name, symbol) = links.resolved_exports[at];
            let merged = self.canonical(symbol);
            if merged != symbol {
                unmerged.push((name, symbol));
                links.resolved_exports.insert(name, merged);
            }
        }
        if !unmerged.is_empty() {
            links.unmerged_exports = slice_in(&unmerged, self.thread_arena());
        }
        links
    }

    fn symbols_mut(&mut self, file: FileId) -> &mut bind::Symbols<'s> {
        &mut self.modules[file.idx()].trees_mut().bound.symbols
    }

    /// `newSymbol`: a symbol of the first file.
    fn new_symbol(&mut self, flags: SymFlags, name: Atom) -> Sym {
        let arena = self.arena;
        let symbols = &mut self.modules[0].trees_mut().bound.symbols;
        let symbol = Symbol {
            name,
            flags: flags | SymFlags::TRANSIENT,
            decls: &[],
            value_declaration: u32::MAX,
            parent: SymbolId::NONE,
            exports: bind::TableId::NONE,
            members: bind::TableId::NONE,
            export_symbol: SymbolId::NONE,
        };
        symbols.push(symbol, arena);
        Sym {
            file: FileId(0),
            id: SymbolId(symbols.len() as u32 - 1),
        }
    }

    /// `NewChecker`: `c.unknownSymbol = c.newSymbol(ast.SymbolFlagsProperty, "unknown")`,
    /// `c.undefinedSymbol = c.newSymbol(ast.SymbolFlagsProperty, "undefined")`,
    /// `c.globalThisSymbol = c.newSymbolEx(ast.SymbolFlagsModule, "globalThis", ..)`, `c.globalThisSymbol.Exports = c.globals`
    fn make_global_this_symbol(&mut self) {
        if self.modules.is_empty() {
            return;
        }
        self.unknown_symbol = self.new_symbol(SymFlags::PROPERTY, known::unknown);
        self.prototype_symbol = self.new_symbol(SymFlags::PROPERTY, known::prototype);
        self.undefined_symbol = self.new_symbol(SymFlags::PROPERTY, known::undefined);
        self.global_this_symbol =
            self.new_symbol(SymFlags::MODULE | SymFlags::MERGED, known::globalThis);
        self.globals
            .insert(known::globalThis, self.global_this_symbol);
    }

    /// `symbol.Exports` of a transient symbol. `c.globalThisSymbol.Exports = c.globals`: they're
    /// the same table, even while the symbol merge fills it.
    fn merged_exports_of(&self, symbol: Sym) -> Option<&SymbolMap<'s>> {
        if symbol == self.global_this_symbol {
            Some(&self.globals)
        } else {
            self.merged_exports.get(&symbol)
        }
    }

    /// `target.Exports` of a transient symbol, during the symbol merge.
    fn exports_of_transient_symbol(&mut self, target: Sym) -> &mut SymbolMap<'s> {
        if target == self.global_this_symbol {
            &mut self.globals
        } else {
            let arena = self.arena;
            let exports = self.merged_exports.entry(target);
            exports.or_insert_with(|| SymbolMap::new_in(arena))
        }
    }

    /// `getMergedSymbol`
    pub(crate) fn get_merged_symbol(&self, sym: Sym) -> Sym {
        self.merged_symbols.get(&sym).copied().unwrap_or(sym)
    }

    /// `recordMergedSymbol`
    fn record_merged_symbol(&mut self, target: Sym, source: Sym) {
        *self.symbols_mut(source.file).flags_mut(source.id) |= SymFlags::MERGED;
        self.merged_symbols.insert(source, target);
    }

    /// `newSymbol(target.Flags, target.Name)`, for `alias`. Its other contents are read from
    /// `target` as long as nothing is merged into it: see `parts` and `holder_of_exports`.
    fn transient_symbol_for(
        &self,
        alias: SymbolId,
        target: Sym,
        kind: TransientKind,
    ) -> (TransientSymbol, Symbol<'s>) {
        let links = TransientSymbol {
            alias,
            symbol: SymbolId::NONE,
            target,
            kind,
        };
        let mut flags = self.flags(target) | SymFlags::MERGED | SymFlags::TRANSIENT;
        if kind == TransientKind::Combined {
            flags |= SymFlags::PROPERTY;
        }
        let symbol = Symbol {
            name: self.symbol(target).name,
            flags,
            decls: &[],
            value_declaration: self.symbol(target).value_declaration,
            parent: SymbolId::NONE,
            exports: bind::TableId::NONE,
            members: bind::TableId::NONE,
            export_symbol: SymbolId::NONE,
        };
        (links, symbol)
    }

    /// The symbol that `cloneTypeAsModuleType` creates from `symbol` for `originating_import`
    /// during the symbol merge, as a merge target: it gets a copy of the current contents of
    /// `symbol`. Unlike `clone_symbol` it leaves `symbol` unchanged, and no merge is recorded.
    fn clone_type_as_module_type(&mut self, symbol: Sym, originating_import: Sym) -> Sym {
        let kind = TransientKind::ModuleClone;
        let created = vec![self.transient_symbol_for(originating_import.id, symbol, kind)];
        let trees = self.modules[originating_import.file.idx()].trees_mut();
        add_transient_symbols(trees, created, self.arena);
        let clone = Sym {
            file: originating_import.file,
            id: SymbolId(trees.bound.symbols.len() as u32 - 1),
        };
        let parts = vec_from_iter_in(self.parts(symbol).iter().copied(), self.arena);
        self.merged_parts.insert(clone, parts);
        let exports = SymbolMap::from_iter_in(self.exports_in_table(symbol), self.arena);
        self.merged_exports.insert(clone, exports);
        clone
    }

    /// `resolveExternalModuleSymbol(mainModule)` of `mergeModuleAugmentation`. If the `export =` of `module` resolves
    /// through an `import * as ns`, `resolveESModuleSymbol` creates the clone now, from the current contents. Whether
    /// it does is decided from the symbol tables, because there are no types yet.
    fn external_module_symbol_to_augment(&mut self, module: Sym) -> Sym {
        let value = self.module_value(module);
        let Some(mut at) = self.export(module, known::export_equals) else {
            return value;
        };
        for _ in 0..32 {
            if !self.is_non_local_alias(at) {
                return value;
            }
            let import = self.declaration_of_alias_symbol(at);
            if let Some((file, Decl::ImportNamespace(import))) = import {
                let imported = self.module_of_import(file, &self.hir(file)[import]);
                // `hasSignatures(typ) || getPropertyOfType(typ, "default") != nil || isEsmCjsRef`
                if !self
                    .flags(value)
                    .intersects(SymFlags::FUNCTION | SymFlags::CLASS)
                    && self.export(value, known::default).is_none()
                    && !imported.is_some_and(|imported| self.is_commonjs_to_node(file, imported))
                {
                    return value;
                }
                let originating_import = self.canonical(at);
                return match self.module_clone(originating_import) {
                    Some(clone) => clone,
                    None => self.clone_type_as_module_type(value, originating_import),
                };
            }
            match self.alias_target(at) {
                Some(next) if next != at => at = next,
                _ => return value,
            }
        }
        value
    }

    /// `symbolFromModule` of `getExternalModuleMember` for `alias`, in the case where
    /// `combineValueAndTypeSymbols` creates a symbol from it if `symbolFromVariable` is a property.
    /// That's the case when it isn't a value.
    fn type_symbol_to_combine(&self, alias: Sym) -> Option<Sym> {
        if !self.is_named_import_from_export_equals(alias) {
            return None;
        }
        let (file, decl) = self.declaration_of_alias_symbol(alias)?;
        let (.., name) = self.external_module_member_of(file, decl)?;
        // `{ default as d }` is another syntax for the default import, but not in a binding
        // pattern.
        if name == known::default && !matches!(decl, Decl::Require(_)) {
            return None;
        }
        let module = self.module_of_alias_declaration(file, decl)?;
        // `getExportOfModule` ends in `resolveSymbol`: `namespace N { export { I as name } }`.
        let type_symbol = self.resolve_symbol(self.module_export(module, name)?)?;
        let type_symbol = self.canonical(type_symbol);
        let is_type = !self.flags(type_symbol).intersects(SymFlags::VALUE);
        is_type.then_some(type_symbol)
    }

    /// Returns the module that `getExternalModuleMember` reads `sym`'s name from, if that module has `export =`.
    /// Doesn't resolve any alias.
    fn export_equals_module_of_named_import(&self, sym: Sym) -> Option<Sym> {
        let (file, decl) = self.declaration_of_alias_symbol(sym)?;
        self.external_module_member_of(file, decl)?;
        let module = self.module_of_alias_declaration(file, decl)?;
        self.export(module, known::export_equals).map(|_| module)
    }

    /// Returns the `import * as ns` that declares `alias`, if there is one.
    fn namespace_import_of(&self, alias: Sym) -> Option<&Import> {
        let hir = self.hir(alias.file);
        let mut decls = self.symbol(alias).decls.iter();
        decls.find_map(|&decl| match decl {
            Decl::ImportNamespace(import) => Some(&hir[import]),
            _ => None,
        })
    }

    /// Returns the aliases of `file` that may get a transient symbol, in symbol order: every `import * as ns`, and
    /// every name imported from a module with `export =`.
    ///
    /// Doesn't resolve aliases, and doesn't read anything that `make_transient_symbols` changes when it adds symbols
    /// and resolves aliases. So the result doesn't depend on which files were processed earlier, or on which thread.
    fn transient_candidates_of(&self, file: FileId) -> Vec<TransientCandidate<'s>> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut found = Vec::new();
        let has_export_equals = |module: Option<Sym>| {
            module.is_some_and(|m| self.export(m, known::export_equals).is_some())
        };
        // Most files don't have a candidate, so skip the scan of their symbols. `hir.imports` and `hir.exports` have
        // the declarations that make an alias a candidate, anywhere in the file. `bound.specifiers` doesn't: it omits
        // an import in the body of an ambient module. `require` only declares an alias in JavaScript.
        let may_have_one = hir.is_js()
            || (hir.imports.iter()).any(|it| {
                it.namespace.is_some() || has_export_equals(self.module_of_import(file, it))
            })
            || (hir.exports.iter()).any(|it| {
                it.has_module_specifier && has_export_equals(self.module_of_export(file, it.stmt))
            });
        if !may_have_one {
            return found;
        }
        let mut last_asked: Option<((FileId, Atom, ResolutionMode), bool)> = None;
        for (id, symbol) in bound.symbols.iter().enumerate() {
            let id = SymbolId(id as u32);
            let alias = Sym { file, id };
            // One already exists if it was merged into during the symbol merge.
            if !symbol.flags.contains(SymFlags::ALIAS)
                || self.canonical(alias) != alias
                || (self.trees(file).transient_symbols.iter()).any(|created| created.alias == id)
            {
                if symbol.flags.contains(SymFlags::ALIAS) {
                    self.may_import_namespace_of_export_equals
                        .store(true, Ordering::Relaxed);
                }
                continue;
            }
            let Some(import) = self.namespace_import_of(alias) else {
                let Some((of, decl)) = self.declaration_of_alias_symbol(alias) else {
                    continue;
                };
                let Some((spec, mode, _)) = self.external_module_member_of(of, decl) else {
                    continue;
                };
                let asked = (of, spec, mode);
                let is_from_export_equals = match last_asked {
                    Some((last, answer)) if last == asked => answer,
                    _ => {
                        let module = self.module_of_specifier_as(of, spec, mode);
                        let answer =
                            module.is_some_and(|m| self.export(m, known::export_equals).is_some());
                        last_asked = Some((asked, answer));
                        answer
                    }
                };
                if is_from_export_equals
                    && let Some(module) = self.export_equals_module_of_named_import(alias)
                {
                    found.push(TransientCandidate::NamedImport(id, module));
                }
                continue;
            };
            let Some(module) = self.module_of_import(file, import) else {
                continue;
            };
            if self.export(module, known::export_equals).is_some() {
                self.may_import_namespace_of_export_equals
                    .store(true, Ordering::Relaxed);
                found.push(TransientCandidate::Unresolved(id));
                continue;
            }
            // Same as `module_value`, for a module without `export =`.
            let target = self.canonical(module);
            if !self.is_non_local_alias(target) {
                let (links, symbol) =
                    self.transient_symbol_for(id, target, TransientKind::ModuleClone);
                found.push(TransientCandidate::Known(links, symbol));
            }
        }
        found
    }

    /// Returns the transient symbol to create for alias `id` of `file`, which is a `TransientCandidate::Unresolved`. An
    /// `import * as ns` gets one, and so does a name for which `type_symbol_to_combine` returns a symbol.
    fn transient_symbol_of(
        &self,
        file: FileId,
        id: SymbolId,
    ) -> Option<(TransientSymbol, Symbol<'s>)> {
        let alias = Sym { file, id };
        let import = self.namespace_import_of(alias);
        let (target, kind) = match import {
            Some(import) => {
                let module = self.module_of_import(file, import);
                let target = module.map(|module| self.module_value(module));
                (target, TransientKind::ModuleClone)
            }
            None => (self.type_symbol_to_combine(alias), TransientKind::Combined),
        };
        let target = target.filter(|&target| !self.is_non_local_alias(target))?;
        Some(self.transient_symbol_for(id, target, kind))
    }

    /// Returns the transient symbols to create for `file`, given its candidates in `found`.
    fn transient_symbols_of(
        &self,
        file: FileId,
        found: Vec<TransientCandidate<'s>>,
    ) -> Vec<(TransientSymbol, Symbol<'s>)> {
        let mut created = Vec::new();
        for candidate in found {
            match candidate {
                TransientCandidate::Known(links, symbol) => created.push((links, symbol)),
                // `type_symbol_to_combine` asks this first. Here it doesn't have to read `file`.
                TransientCandidate::NamedImport(_, module) if !self.exports_a_value(module) => {}
                TransientCandidate::Unresolved(alias)
                | TransientCandidate::NamedImport(alias, _) => {
                    created.extend(self.transient_symbol_of(file, alias));
                }
            }
        }
        created
    }

    /// Creates the transient symbols now, because nothing can be added to the shared state once the merge has ended.
    ///
    /// An alias's target can depend on which aliases were resolved and which symbols were added before it, so that part
    /// runs file by file, in order. Few aliases need it.
    ///
    /// Returns the final symbol count of each file, indexed by `FileId`.
    fn make_transient_symbols(&mut self, host: &dyn Host) -> Vec<usize> {
        const NOT_COUNTED: usize = usize::MAX;
        let order = self.order;
        let found: Vec<Guarded<Vec<TransientCandidate<'s>>>> =
            order.iter().map(|_| Guarded::new(Vec::new())).collect();
        let counts: Vec<AtomicUsize> = (0..self.modules.len())
            .map(|_| AtomicUsize::new(NOT_COUNTED))
            .collect();
        let files = &*self;
        host.parallel(order.len(), &|at| {
            let file = order[at];
            *found[at].lock() = files.transient_candidates_of(file);
            let count = files.bound(file).symbols.len();
            counts[file.idx()].store(count, Ordering::Relaxed);
        });
        let mut counts: Vec<usize> = counts.into_iter().map(AtomicUsize::into_inner).collect();
        for (&file, mut found) in order.iter().zip(found) {
            let created = self.transient_symbols_of(file, std::mem::take(found.get_mut()));
            if created.is_empty() {
                continue;
            }
            *self.has_symbols_to_combine.get_mut() |=
                (created.iter()).any(|it| it.0.kind == TransientKind::Combined);
            counts[file.idx()] = counts[file.idx()].saturating_add(created.len());
            add_transient_symbols(self.modules[file.idx()].trees_mut(), created, self.arena);
        }
        for (count, module) in counts.iter_mut().zip(self.modules.iter()) {
            if *count == NOT_COUNTED {
                *count = module.trees().bound.symbols.len();
            }
        }
        counts
    }

    /// `cloneSymbol`. The clone is a symbol of the same file as `symbol`, so `decls`, `parent` and
    /// `exports` have the same meaning as for `symbol`. From now on `canonical` redirects past
    /// `symbol`. A clone that's cloned keeps its contents: its module's table still has it, so a later
    /// augmentation of that module is merged into it, and another alias for it clones it again.
    fn clone_symbol(&mut self, symbol: Sym) -> Sym {
        let arena = self.arena;
        let parts = self.merged_parts.get(&symbol);
        let parts = parts.map(|parts| vec_from_iter_in(parts.iter().copied(), arena));
        let copy = |table: &SymbolMap<'s>| SymbolMap::from_iter_in(table.iter().copied(), arena);
        let exports = self.merged_exports.get(&symbol).map(copy);
        let members = self.merged_members.get(&symbol).map(copy);
        let cloned = self.symbol(symbol);
        let is_clone = cloned.flags.contains(SymFlags::TRANSIENT);
        let is_exported = cloned.flags.contains(SymFlags::EXPORT_VALUE);
        let export = cloned.export_symbol.some().filter(|_| is_exported);
        let clone = Symbol {
            flags: cloned.flags | SymFlags::MERGED | SymFlags::TRANSIENT,
            decls: slice_in(cloned.decls, arena),
            export_symbol: SymbolId::NONE,
            ..cloned
        };
        if let Some(id) = export {
            let export = Sym {
                file: symbol.file,
                id,
            };
            self.cloned_locals.push((export, symbol.id));
        }
        let symbols = self.symbols_mut(symbol.file);
        let result = Sym {
            file: symbol.file,
            id: SymbolId(symbols.len() as u32),
        };
        symbols.push(clone, arena);
        let parts = parts.unwrap_or_else(|| vec_from_iter_in([symbol], arena));
        if is_clone {
            let earlier = self.declarations_of_first_clone.get(&symbol).copied();
            let count = earlier
                .unwrap_or_else(|| parts.iter().map(|&it| self.symbol(it).decls.len()).sum());
            self.declarations_of_first_clone.insert(result, count);
        }
        self.merged_parts.insert(result, parts);
        if let Some(exports) = exports {
            self.merged_exports.insert(result, exports);
        }
        if let Some(members) = members {
            self.merged_members.insert(result, members);
        }
        if let Some(&parent) = self.parents_in_other_files.get(&symbol) {
            self.parents_in_other_files.insert(result, parent);
        }
        self.record_merged_symbol(result, symbol);
        result
    }

    /// `merged.Parent = mergedParent` of `mergeSymbolTable`.
    fn set_parent(&mut self, merged: Sym, parent: Sym) {
        if merged.file == parent.file {
            self.parents_in_other_files.remove(&merged);
            self.symbols_mut(merged.file)
                .set_parent(merged.id, parent.id);
        } else {
            self.parents_in_other_files.insert(merged, parent);
        }
    }

    /// `symbol.Members`
    pub fn members_in_table(&self, sym: Sym) -> Vec<(Atom, Sym)> {
        match self.merged_members.get(&sym) {
            Some(table) => table.to_vec(),
            None => {
                let (file, bound) = (sym.file, self.bound(sym.file));
                bound
                    .table(bound.symbol(sym.id).members)
                    .iter()
                    .map(|&(n, id)| (n, Sym { file, id }))
                    .collect()
            }
        }
    }

    /// `symbol.Members[name]`
    pub fn member(&self, sym: Sym, name: Atom) -> Option<Sym> {
        match self.merged_members.get(&sym) {
            Some(table) => table.get(name).map(|&member| self.canonical(member)),
            None => {
                let bound = self.bound(sym.file);
                let member = bound.lookup(bound.symbol(sym.id).members, name)?;
                Some(self.sym(sym.file, member))
            }
        }
    }

    /// The index of `name` in `symbol.Members`, whose order is that of insertion.
    pub fn position_of_member(&self, sym: Sym, name: Atom) -> Option<usize> {
        match self.merged_members.get(&sym) {
            Some(table) => table.position(name),
            None => {
                let bound = self.bound(sym.file);
                bound.position_in_table(bound.symbol(sym.id).members, name)
            }
        }
    }

    /// `symbol.Members != nil`. `mergeSymbol` creates the table of the target for a source that
    /// has one.
    pub fn has_members_table(&self, sym: Sym) -> bool {
        let parts = self.parts(self.canonical(sym));
        parts.iter().any(|&it| self.symbol(it).members.is_some())
    }

    /// The two branches of `mergeSymbol` that report.
    fn reject_merge(&mut self, target: Sym, source: Sym) {
        let rejected_merge = RejectedMerge {
            target,
            source,
            target_flags: self.flags(target),
            source_flags: self.flags(source),
            target_parts: slice_in(&self.parts(target), self.arena),
            source_parts: slice_in(&self.parts(source), self.arena),
        };
        self.rejected_merges.push(rejected_merge);
    }

    /// True if `file` declares one of `rejected_merges`. There may be thousands of those, and every file queries this.
    pub fn has_rejected_merges(&self, file: FileId) -> bool {
        self.files_with_rejected_merges.contains(&file)
    }

    /// True if `sym` is an export of a module or a namespace that couldn't merge with the export of the same name in
    /// another declaration. The merged module or namespace has the other one under the name.
    pub fn is_rejected_export(&self, sym: Sym) -> bool {
        self.rejected_exports.contains(&sym)
    }

    /// `symbol.Exports`
    fn exports_in_table(&self, sym: Sym) -> Vec<(Atom, Sym)> {
        self.each_export_in_table(sym).collect()
    }

    /// True if `mergeSymbol` adds `source` to `target` itself and reports nothing about the two. A second declaration of
    /// a variable adds nothing to the first.
    fn can_merge(&self, target: Sym, source: Sym) -> bool {
        let (target_flags, source_flags) = (self.flags(target), self.flags(source));
        !self.is_non_local_alias(target)
            && !target_flags.intersects(get_excluded_symbol_flags(source_flags))
            && !(target_flags & source_flags).intersects(SymFlags::VARIABLE)
    }

    /// `mergeSymbol`. Returns the symbol that the table containing `target` holds from then on.
    fn merge_symbol(&mut self, mut target: Sym, source: Sym, unidirectional: bool) -> Sym {
        // `mergeModuleAugmentation`: the one symbol of several augmentations in a file is merged once.
        if source == target || self.get_merged_symbol(source) == target {
            return target;
        }
        let (target_flags, source_flags) = (self.flags(target), self.flags(source));
        let is_alias = self.is_non_local_alias(target);
        // "Assignment declarations are allowed to merge with variables, no matter what other flags they have."
        let is_excluded = |flags: SymFlags| {
            flags.intersects(get_excluded_symbol_flags(source_flags))
                && !(source_flags | flags).contains(SymFlags::ASSIGNMENT)
        };
        // `reportMergeSymbolError`
        if is_excluded(target_flags) {
            self.reject_merge(target, source);
            // A symbol that can't merge with the existing symbol of the name contributes nothing
            // to it: two classes, a class and a variable. It remains the symbol of its own
            // declarations, and the name continues to resolve to the first symbol wherever it is
            // used. Two aliases never merge, and nothing refers to a member by its name alone.
            if !is_alias && !unidirectional && !source_flags.intersects(SymFlags::CLASS_MEMBER) {
                for part in self.parts(source).into_vec() {
                    // `declareModuleMember`: the `locals` of the declaring block hold an `ExportValue` symbol whose
                    // `exportSymbol` is `part`, so there the name still resolves to `part` as a value.
                    match self.symbol(part).parent.is_some() {
                        true => _ = self.rejected_exports.insert(part),
                        false => self.redirect_name_to(part, target),
                    }
                }
            }
            return target;
        }
        if !target_flags.contains(SymFlags::TRANSIENT) {
            // `resolveSymbol`: a symbol merged into an alias is merged into the target of the
            // alias.
            let mut resolved = target;
            if is_alias {
                match self.resolve_alias(target) {
                    Some(found) if found == source => return source,
                    // If the two can't merge, the added symbol takes the name.
                    Some(found) if is_excluded(self.flags(found)) => {
                        self.reject_merge(target, source);
                        return source;
                    }
                    Some(found) => {
                        self.resolved_at_merge
                            .push((target, self.alias_links(target)));
                        resolved = found;
                    }
                    // It may be a property of a module's `export =` value, which only the type of
                    // that value determines. The alias continues to refer to it.
                    None if self.may_be_property_of_export_equals(target) => {}
                    // If the alias can't be resolved (`unknownSymbol`), the added symbol takes the
                    // name as well.
                    None => {
                        self.record_circular_aliases(target);
                        return source;
                    }
                }
            }
            target = self.clone_symbol(resolved);
        }
        // The name resolver hides an export only if `moduleExport.Flags == SymbolFlagsAlias`, and
        // `target` has `SymbolFlagsTransient`.
        let flags = self.symbols_mut(target.file).flags_mut(target.id);
        *flags = (*flags | source_flags).difference(SymFlags::EXPORT_ONLY);
        // `SetValueDeclaration(target, source.ValueDeclaration)`
        let own = self.value_declaration(target).map(|it| it.1);
        if let Some((_, declaration)) = self.value_declaration(source)
            && bind::replaces_value_declaration(own, declaration)
        {
            let parts = self.parts(target);
            let before: usize = parts.iter().map(|&it| self.symbol(it).decls.len()).sum();
            let index = before as u32 + self.symbol(source).value_declaration;
            (self.symbols_mut(target.file)).set_value_declaration(target.id, index);
        }
        let parts = self.parts(source).into_vec();
        let arena = self.arena;
        let merged_parts = self.merged_parts.entry(target);
        merged_parts
            .or_insert_with(|| ArenaVec::new_in(arena))
            .extend(parts);
        // `mergeSymbolTable(GetMembers(target), source.Members, ..)`
        let source_members = self.members_in_table(source);
        if !source_members.is_empty() && !self.merged_members.contains_key(&target) {
            let table = SymbolMap::from_iter_in(self.members_in_table(target), arena);
            self.merged_members.insert(target, table);
        }
        for (name, source_symbol) in source_members {
            let merged = match self.merged_members[&target].get(name).copied() {
                Some(existing) => self.merge_symbol(existing, source_symbol, unidirectional),
                None => self.get_merged_symbol(source_symbol),
            };
            let members = self.merged_members.entry(target);
            members
                .or_insert_with(|| SymbolMap::new_in(arena))
                .insert(name, merged);
        }
        let source_exports = self.exports_in_table(source);
        if !source_exports.is_empty() || self.symbol(target).exports.is_some() {
            if target != self.global_this_symbol && !self.merged_exports.contains_key(&target) {
                let table = SymbolMap::from_iter_in(self.exports_in_table(target), arena);
                self.merged_exports.insert(target, table);
            }
            // `mergeSymbolTable`
            for (name, source_symbol) in source_exports {
                let existing = self.exports_of_transient_symbol(target).get(name).copied();
                let merged = match existing {
                    Some(existing) => self.merge_symbol(existing, source_symbol, unidirectional),
                    None => self.get_merged_symbol(source_symbol),
                };
                // "If a merge was performed on the target symbol, set its parent to the merged
                // parent that initiated the merge of its exports."
                if existing.is_some()
                    && target != self.global_this_symbol
                    && self.flags(merged).contains(SymFlags::TRANSIENT)
                {
                    self.set_parent(merged, target);
                }
                self.exports_of_transient_symbol(target)
                    .insert(name, merged);
            }
        }
        if !unidirectional {
            self.record_merged_symbol(target, source);
        }
        target
    }

    /// Names are looked up in the table the two symbols were meant to share, which holds `target`.
    /// The binder resolved the names in the file of `rejected_symbol` to `rejected_symbol`. Those names get a
    /// placeholder symbol for `target` there, and the declarations of `rejected_symbol` keep their symbol.
    fn redirect_name_to(&mut self, rejected_symbol: Sym, target: Sym) {
        let arena = self.arena;
        let bound = &mut self.modules[rejected_symbol.file.idx()].trees_mut().bound;
        let placeholder = SymbolId(bound.symbols.len() as u32);
        let (name, parent) = {
            let symbol = bound.symbol(rejected_symbol.id);
            (symbol.name, symbol.parent)
        };
        let symbol = Symbol {
            name,
            flags: SymFlags::MERGED,
            decls: &[],
            value_declaration: u32::MAX,
            parent,
            exports: bind::TableId::NONE,
            members: bind::TableId::NONE,
            export_symbol: SymbolId::NONE,
        };
        bound.symbols.push(symbol, arena);
        self.placeholders.push((rejected_symbol, placeholder));
        self.merged_symbols.insert(
            Sym {
                file: rejected_symbol.file,
                id: placeholder,
            },
            target,
        );
    }

    /// Records the aliases that `resolveAlias(start)` found to be circular, a result that must
    /// persist after the merge.
    fn record_circular_aliases(&mut self, start: Sym) {
        let mut alias = start;
        while self.is_non_local_alias(alias) {
            let links = self.alias_links(alias);
            if links.circularity.is_some() {
                if self.circular_at_merge.iter().any(|it| it.0 == alias) {
                    return;
                }
                self.circular_at_merge.push((alias, links));
            }
            match links.immediate_target {
                Some(next) if links.circularity.is_some() || next != alias => alias = next,
                _ => return,
            }
        }
    }

    // ───────────────────────────── symbols ─────────────────────────────

    /// The calling thread's arena, for what a `&self` method stores. Finding it takes a lookup, so
    /// a caller that allocates more than once should keep the result.
    fn thread_arena(&self) -> &'s Arena {
        self.session.arena()
    }

    #[inline]
    pub fn module(&self, file: FileId) -> &Module<'s> {
        self.module_cell(file)
    }

    /// `IsCheckJSEnabledForFile`
    pub fn is_check_js(&self, file: FileId) -> bool {
        (self.module(file).facts.check_directive)
            .unwrap_or_else(|| self.options.check_js == Some(true))
    }

    /// `SkipTypeChecking`
    pub fn skips_type_checking(&self, file: FileId) -> bool {
        let (options, module) = (&self.options, self.module(file));
        let facts = &module.facts;
        options.no_check
            || options.skip_lib_check && facts.kind == FileKind::Declaration
            || options.skip_default_lib_check && module.is_lib()
            || self.is_earlier_output(file)
            || !(facts.check_directive)
                .unwrap_or_else(|| !facts.kind.is_js() || options.check_js != Some(false))
    }

    /// `GetSourceFileFromReference` for a `/// <reference path>` in `origin`.
    pub fn source_file_from_reference(
        &self,
        origin: FileId,
        reference_text: &[u8],
    ) -> Option<FileId> {
        let name = referenced_path(reference_text, self.module(origin).file_name());
        if has_extension(&name) {
            let case_sensitivity = self.case_sensitivity;
            if unsupported_extension_error(self.options, &name, case_sensitivity).is_some() {
                return None;
            }
            return self.by_path.get(&name);
        }
        let mut extensions = supported_extensions(self.options)[0].iter();
        extensions.find_map(|it| self.by_path.get(&[&name[..], &it[..]].concat()))
    }

    /// `GetSourceOfProjectReferenceIfOutputIncluded`
    pub fn source_of_project_reference_if_output_included(&self, file: FileId) -> &[u8] {
        let module = self.module(file);
        match module.project_reference_source.is_some() {
            true => self.atoms.bytes(module.project_reference_source),
            false => module.file_name(),
        }
    }

    /// `GetOutputPathsFor(file).JsFilePath()`: `None` if no JavaScript is emitted for `file`. A content mapper's own
    /// tool writes it for a mapped file, and a JSON file isn't written over itself.
    pub fn js_file_path(&self, file: FileId) -> Option<Vec<u8>> {
        let module = self.module(file);
        if self.options.emit_declaration_only || module.content_mapped.is_some() {
            return None;
        }
        let path = module.file_name();
        let (common, case_sensitivity) = (self.common_source_directory, self.case_sensitivity);
        let output = own_emit_output_file_path(self.options, path, common, case_sensitivity);
        let is_emitted_to_same_location =
            module.facts.kind == FileKind::Json && is_same_path(&output, path, case_sensitivity);
        (!is_emitted_to_same_location).then_some(output)
    }

    /// `IsEmitBlocked`
    pub fn is_emit_blocked(&self, output: &[u8]) -> bool {
        let key = to_path(output, self.case_sensitivity);
        (self.emit_blocked)
            .binary_search_by(|it| it[..].cmp(&key[..]))
            .is_ok()
    }

    /// `GetOutputPathsFor(file).DeclarationFilePath()`
    pub fn declaration_file_path(&self, file: FileId) -> Vec<u8> {
        declaration_emit_output_file_path(
            self.options,
            self.module(file).file_name(),
            self.common_source_directory,
            self.case_sensitivity,
        )
    }

    #[inline(always)]
    fn module_cell(&self, file: FileId) -> &ModuleCell<'s> {
        match self.modules[..].get(file.idx()) {
            Some(cell) => cell,
            None => out_of_bounds(),
        }
    }

    #[inline]
    fn trees(&self, file: FileId) -> &ModuleTrees<'s> {
        self.module_cell(file).trees()
    }

    #[inline]
    pub fn hir(&self, file: FileId) -> &hir::File<'s> {
        &self.trees(file).hir
    }

    #[inline]
    pub fn bound(&self, file: FileId) -> &Bound<'s> {
        &self.trees(file).bound
    }

    #[inline(always)]
    pub fn symbol(&self, sym: Sym) -> Symbol<'_> {
        self.module_cell(sym.file).trees().bound.symbol(sym.id)
    }

    #[inline]
    pub fn sym(&self, file: FileId, id: SymbolId) -> Sym {
        self.canonical(Sym { file, id })
    }

    #[inline]
    fn sym_in(&self, bound: &Bound<'s>, file: FileId, id: SymbolId) -> Sym {
        let sym = Sym { file, id };
        if bound.symbol(id).flags.contains(SymFlags::MERGED) {
            cold_path();
            return self.whole_of(sym);
        }
        sym
    }

    /// `getMergedSymbol`, applied repeatedly until it reaches a fixed point. A clone can be cloned
    /// again, and tsgo reaches the last one by calling it at each layer (`resolveEntityName`,
    /// `getSymbolOfDeclaration`, `getTypeFromClassOrInterfaceReference`).
    #[inline]
    pub fn canonical(&self, sym: Sym) -> Sym {
        if self.symbol(sym).flags.contains(SymFlags::MERGED) {
            cold_path();
            return self.whole_of(sym);
        }
        sym
    }

    /// `canonical` of a symbol that is `MERGED`.
    fn whole_of(&self, sym: Sym) -> Sym {
        match self.memo.whole.get(&sym) {
            Some(Some(whole)) => whole,
            _ => {
                let mut whole = sym;
                for _ in 0..32 {
                    match self.merged_symbols.get(&whole) {
                        Some(&next) => whole = next,
                        None => break,
                    }
                }
                whole
            }
        }
    }

    #[inline(always)]
    pub fn flags(&self, sym: Sym) -> SymFlags {
        self.symbol(sym).flags
    }

    /// `len(getSymbolOfDeclaration(d).Declarations)` for the first declaration `d` of `sym`, which is canonical, if
    /// that's fewer than `sym` has. `mergeSymbol` clones the target of an alias even if it's a clone already: an
    /// interface that `declare module "m"` has augmented is then augmented through a module that re-exports it.
    /// `getMergedSymbol` of the binder's symbol stays the first clone, without what's merged into the second one.
    pub fn declarations_of_first_clone(&self, sym: Sym) -> Option<usize> {
        self.declarations_of_first_clone.get(&sym).copied()
    }

    /// Returns every declaration of `sym`, which is canonical. The list is cached permanently if there are several.
    #[inline(never)]
    pub fn decls_of(&self, sym: Sym) -> List<'_, (FileId, Decl)> {
        let symbol = self.symbol(sym);
        if !symbol.flags.contains(SymFlags::MERGED) {
            match symbol.decls {
                [] => return List::Permanent(&[]),
                [decl] => return List::One((sym.file, *decl)),
                _ => {}
            }
        }
        self.several_decls_of(sym)
    }

    #[inline(never)]
    fn several_decls_of(&self, sym: Sym) -> List<'_, (FileId, Decl)> {
        match (self.memo.decls.get_ref(&sym)).or_else(|| self.late_decls(sym)) {
            Some(&cached_decls) => List::Permanent(cached_decls),
            // `link` hasn't reached it yet.
            None => {
                let mut decls = Vec::new();
                self.collect_decls(sym, &mut decls);
                List::from(decls)
            }
        }
    }

    /// Adds every declaration of `sym` to `decls`.
    fn collect_decls(&self, sym: Sym, decls: &mut Vec<(FileId, Decl)>) {
        for &part in self.parts(sym).iter() {
            decls.extend(
                self.symbol(part)
                    .decls
                    .iter()
                    .map(|&decl| (part.file, decl)),
            );
        }
    }

    /// `symbol.Exports[name]`, as stored in the table.
    pub fn export_in_table(&self, sym: Sym, name: Atom) -> Option<Sym> {
        let bound = self.bound(sym.file);
        let symbol = bound.symbol(sym.id);
        if symbol.flags.contains(SymFlags::MERGED) {
            cold_path();
            if let Some(table) = self.merged_exports_of(sym) {
                return table.get(name).copied();
            }
            if let Some(target) = self.target_of_module_clone(sym) {
                return self.export_in_table(target, name);
            }
        }
        Some(Sym {
            file: sym.file,
            id: bound.lookup(symbol.exports, name)?,
        })
    }

    pub fn export(&self, sym: Sym, name: Atom) -> Option<Sym> {
        let bound = self.bound(sym.file);
        let symbol = bound.symbol(sym.id);
        if !symbol.flags.contains(SymFlags::MERGED) {
            let (file, id) = (sym.file, bound.lookup(symbol.exports, name)?);
            return Some(match self.phase {
                Phase::Merged | Phase::Linked => self.sym_in(bound, file, id),
                Phase::Loaded => Sym { file, id },
            });
        }
        let found = self.export_in_table(sym, name)?;
        // `getExportsOfModule` returns the symbols as stored in the table, and `mergeSymbol` clones
        // one that isn't transient.
        Some(if self.phase != Phase::Loaded {
            self.canonical(found)
        } else {
            found
        })
    }

    /// The names that `sym` exports directly.
    pub fn exports(&self, sym: Sym) -> Vec<(Atom, Sym)> {
        self.each_export(sym).collect()
    }

    /// `exports`, as an iterator.
    pub fn each_export(&self, sym: Sym) -> impl ExactSizeIterator<Item = (Atom, Sym)> + '_ {
        // Like `export`: during the symbol merge, as stored in the table.
        self.each_export_as(
            sym,
            match self.phase {
                Phase::Merged | Phase::Linked => SymbolForm::Merged,
                Phase::Loaded => SymbolForm::AsInTable,
            },
        )
    }

    /// `symbol.Exports`
    pub(crate) fn each_export_in_table(
        &self,
        sym: Sym,
    ) -> impl ExactSizeIterator<Item = (Atom, Sym)> + '_ {
        self.each_export_as(sym, SymbolForm::AsInTable)
    }

    fn each_export_as(&self, sym: Sym, form: SymbolForm) -> Exports<'_, 's> {
        let sym = self.holder_of_exports(sym);
        let bound = self.bound(sym.file);
        let symbol = bound.symbol(sym.id);
        // `None`: the exports recorded by the binder.
        let merged = if symbol.flags.contains(SymFlags::MERGED) {
            self.merged_exports_of(sym)
        } else {
            None
        };
        let own: &[(Atom, SymbolId)] = match merged {
            Some(_) => &[],
            None => bound.table(symbol.exports),
        };
        Exports {
            files: self,
            file: sym.file,
            own: own.iter(),
            merged: merged.map_or(&[][..], |table| &table[..]).iter(),
            form,
        }
    }

    /// `moduleSymbol.ValueDeclaration.Locals()[name]`: a local declaration of the file, or of the
    /// first `declare module "m"`.
    pub fn local_of_module(&self, module: Sym, name: Atom) -> Option<Sym> {
        let &(of, decl) = self.decls_of(module).first()?;
        let bound = self.bound(of);
        let scope = match decl {
            Decl::File => 0,
            Decl::Module(m) => bound.module_scope[m.idx()].idx(),
            _ => return None,
        };
        let local = bound.lookup(bound.scopes.get(scope)?.locals, name)?;
        Some(self.sym(of, local))
    }

    /// `symbol.ValueDeclaration`
    #[inline(always)]
    pub fn value_declaration(&self, sym: Sym) -> Option<(FileId, Decl)> {
        let symbol = self.symbol(sym);
        let index = symbol.value_declaration as usize;
        if symbol.flags.contains(SymFlags::MERGED) {
            cold_path();
            return self.value_declaration_of_merged(sym, index);
        }
        symbol.decls.get(index).map(|&decl| (sym.file, decl))
    }

    #[inline(never)]
    fn value_declaration_of_merged(&self, sym: Sym, mut index: usize) -> Option<(FileId, Decl)> {
        // The symbol has no value declaration. An interface can have thousands of parts.
        if index == u32::MAX as usize {
            return None;
        }
        for &part in self.parts(sym).iter() {
            let decls = self.symbol(part).decls;
            match decls.get(index) {
                Some(&decl) => return Some((part.file, decl)),
                None => index -= decls.len(),
            }
        }
        None
    }

    pub fn parts(&self, sym: Sym) -> List<'_, Sym> {
        if self.symbol(sym).flags.contains(SymFlags::MERGED) {
            if let Some(parts) = self.merged_parts.get(&sym) {
                return List::Permanent(parts);
            }
            // `slices.Clone(symbol.Declarations)`
            if let Some(created) = self.transient_symbol(sym) {
                return self.parts(created.target);
            }
        }
        List::One(sym)
    }

    /// The global names: what a name can resolve to if no scope of its file declares it. Sorted by name. Returns `None`
    /// if an entry of `types` isn't installed, since what it declares is unknown.
    pub fn global_names(&self) -> Option<Vec<GlobalName>> {
        if self.program_errors.iter().any(|it| it.code == 2688) {
            return None;
        }
        let is_project_file = |file: FileId| {
            let module = self.module(file);
            !module.is_lib()
                && !module.is_from_external_library
                && !strings::contains(module.file_name(), b"/node_modules/")
        };
        let mut names = Vec::with_capacity(self.globals.len());
        for &(name, symbol) in self.globals.iter() {
            let text = self.atoms.bytes(name);
            // An ambient module is listed with its quotes, and the binder's internal names start
            // with a byte that no source text has.
            if matches!(text.first(), None | Some(b'"' | b'\'' | 0xFE)) {
                continue;
            }
            let symbol = self.canonical(symbol);
            let flags = self.symbol_flags(symbol);
            let is_variable = |part: &Sym| {
                let flags = self.flags(*part);
                flags.intersects(SymFlags::VARIABLE) && !flags.contains(SymFlags::CONST)
            };
            names.push(GlobalName {
                name: text.into(),
                is_value: flags.intersects(SymFlags::VALUE),
                is_type: flags.intersects(SymFlags::TYPE | SymFlags::NAMESPACE),
                is_writable: (self.parts(symbol).iter())
                    .any(|part| is_project_file(part.file) && is_variable(part)),
            });
        }
        names.shared_sort_by(|a, b| a.name.cmp(&b.name));
        Some(names)
    }

    pub fn global(&self, name: Atom, meaning: SymFlags) -> Option<Sym> {
        let sym = *self.globals.get(name)?;
        self.means(sym, meaning).then_some(sym)
    }

    fn global_type(&self, name: Atom) -> GlobalType {
        let symbol = self.global(name, SymFlags::TYPE);
        let generic = SymFlags::CLASS | SymFlags::INTERFACE;
        let generic = symbol.filter(|&sym| self.flags(sym).intersects(generic));
        let arity = generic.map(|sym| self.type_argument_arity(sym).1);
        GlobalType {
            symbol,
            arity: arity.map_or(u8::MAX, |arity| arity.min(usize::from(u8::MAX) - 1) as u8),
        }
    }

    /// `getGlobalTypeSymbol`
    #[inline]
    pub fn global_type_symbol(&self, name: Atom) -> Option<Sym> {
        match self.global_types.get(name.0 as usize) {
            Some(known) => known.symbol,
            None => self.global(name, SymFlags::TYPE),
        }
    }

    /// `getGlobalType`: the global class or interface `name` that has `arity` type parameters.
    /// `Err`: the error it reports with `reportErrors`, at `global_type_declaration` of the symbol
    /// with that name. 2318 isn't reported in any file.
    #[inline]
    pub fn get_global_type(&self, name: Atom, arity: usize) -> Result<Sym, (u32, Option<Sym>)> {
        let global = match self.global_types.get(name.0 as usize) {
            Some(&known) => known,
            None => self.global_type(name),
        };
        match global.symbol {
            None => Err((2318, None)),
            Some(symbol) if global.arity == u8::MAX => Err((2316, Some(symbol))),
            Some(symbol) if usize::from(global.arity) != arity => Err((2317, Some(symbol))),
            Some(symbol) => Ok(symbol),
        }
    }

    /// `getGlobalType` without `reportErrors`.
    #[inline]
    pub fn global_type_of_arity(&self, name: Atom, arity: usize) -> Option<Sym> {
        self.get_global_type(name, arity).ok()
    }

    /// `getGlobalTypeDeclaration`
    pub fn global_type_declaration(&self, symbol: Sym) -> Option<(FileId, Decl)> {
        let declarations = self.decls_of(symbol);
        let mut declarations = declarations.iter().copied();
        declarations.find(|it| {
            matches!(
                it.1,
                Decl::Class(_) | Decl::Interface(_) | Decl::Enum(_) | Decl::Alias(_)
            )
        })
    }

    /// True if `file` contains a conditional or a mapped type node.
    #[inline]
    pub fn has_conditional_or_mapped_type(&self, file: FileId) -> bool {
        (self.module(file).has_conditional_or_mapped_type).load(Ordering::Relaxed)
    }

    /// The type parameter list of a symbol with exactly one declaration.
    #[inline]
    pub(crate) fn only_type_param_list(&self, sym: Sym) -> Option<(FileId, Span<TypeParamId>)> {
        let ModuleTrees { hir, bound, .. } = self.trees(sym.file);
        let symbol = bound.symbol(sym.id);
        let [decl] = symbol.decls[..] else {
            return None;
        };
        if symbol.flags.contains(SymFlags::MERGED) {
            return None;
        }
        let params = match decl {
            Decl::Class(c) => hir[c].type_params,
            Decl::Interface(i) => hir[i].type_params,
            Decl::Alias(a) => hir[a].type_params,
            _ => Span::EMPTY,
        };
        Some((sym.file, params))
    }

    /// The type parameter lists of the declarations of a class, an interface or an alias.
    pub(crate) fn type_param_lists(
        &self,
        sym: Sym,
    ) -> SmallVec<[(FileId, Span<TypeParamId>, ()); 16]> {
        self.type_param_lists_with(sym, |_, _| ())
    }

    /// Each with its owner, see `type_param_owner`.
    pub(crate) fn type_param_lists_and_owners(
        &self,
        sym: Sym,
    ) -> SmallVec<[(FileId, Span<TypeParamId>, (bool, u32)); 16]> {
        self.type_param_lists_with(sym, |file, decl| self.type_param_owner(sym, file, decl))
    }

    #[inline(always)]
    fn type_param_lists_with<O>(
        &self,
        sym: Sym,
        owner: impl Fn(FileId, Decl) -> O,
    ) -> SmallVec<[(FileId, Span<TypeParamId>, O); 16]> {
        let mut lists = SmallVec::new();
        let generic = SymFlags::CLASS | SymFlags::INTERFACE | SymFlags::TYPE_ALIAS;
        if !self.flags(sym).intersects(generic) {
            return lists;
        }
        for &(file, decl) in self.decls_of(sym).iter() {
            let type_params = match decl {
                Decl::Class(c) => self.hir(file)[c].type_params,
                Decl::Interface(i) => self.hir(file)[i].type_params,
                Decl::Alias(a) => self.hir(file)[a].type_params,
                _ => continue,
            };
            lists.push((file, type_params, owner(file, decl)));
        }
        lists
    }

    /// Whether the declarations that `lists` are of, all of `sym`, can own their type parameters
    /// separately. Those of a merged symbol, whose lists can be in several files, don't.
    #[inline(always)]
    pub(crate) fn can_have_several_type_param_owners(
        &self,
        sym: Sym,
        lists: &[(FileId, Span<TypeParamId>, ())],
    ) -> bool {
        lists.len() > 1
            && lists.iter().all(|list| list.0 == sym.file)
            && lists.iter().any(|list| !list.1.is_empty())
            && !self.flags(sym).contains(SymFlags::MERGED)
    }

    /// Type parameters with the same name are one symbol if they have the same owner: those of the
    /// class and interface declarations of one symbol, not those of an exported declaration and a
    /// local one, and not those of an alias.
    fn type_param_owner(&self, sym: Sym, file: FileId, decl: Decl) -> (bool, u32) {
        let bound = self.bound(file);
        let own = match decl {
            Decl::Class(c) => bound.class_symbol[c.idx()],
            Decl::Interface(i) => bound.interface_symbol[i.idx()],
            Decl::Alias(a) => return (true, a.idx() as u32),
            _ => return (false, 0),
        };
        if own.is_none() || own == sym.id {
            return (false, 0);
        }
        (false, 1 + own.0)
    }

    /// The minimum and maximum number of type arguments of a reference to `sym`.
    pub(crate) fn type_argument_arity(&self, sym: Sym) -> (usize, usize) {
        match self.only_type_param_list(sym) {
            Some((file, params)) => self.arity_of_type_param_lists(&[(file, params, ())]),
            None => {
                let lists = self.type_param_lists(sym);
                if self.can_have_several_type_param_owners(sym, &lists) {
                    return self.type_argument_arity_by_owners(sym);
                }
                self.arity_of_type_param_lists(&lists)
            }
        }
    }

    #[inline(never)]
    fn type_argument_arity_by_owners(&self, sym: Sym) -> (usize, usize) {
        self.arity_of_type_param_lists(&self.type_param_lists_and_owners(sym))
    }

    fn arity_of_type_param_lists<O: Copy + Eq + std::hash::Hash>(
        &self,
        lists: &[(FileId, Span<TypeParamId>, O)],
    ) -> (usize, usize) {
        if lists.iter().all(|list| list.1.is_empty()) {
            return (0, 0);
        }
        // In a single list a type parameter without a name is its own symbol.
        let is_single_list = lists.len() == 1;
        // `appendTypeParameters`, `getMinTypeArgumentCount`, `hasTypeParameterDefault`: type
        // parameters with the same name and owner are one symbol, even within one list (`<T, T>`),
        // and it has a default if any of its declarations has one.
        let mut has_default_by_symbol: SmallVec<[bool; 4]> = SmallVec::new();
        // The names with their owners, and the index of each one's symbol in the list above.
        let (mut names, mut places) = (OrderedSet::default(), SmallVec::<[usize; 4]>::new());
        for &(file, params, owner) in lists {
            let hir = self.hir(file);
            for tp in params.iter() {
                let (name, has_default) = (hir[tp].name, hir[tp].default.is_some());
                let is_named = !is_single_list || (name != Atom::NONE && name != known::empty);
                if is_named {
                    let (index, is_new) = names.insert_full((name, owner));
                    if !is_new {
                        has_default_by_symbol[places[index]] |= has_default;
                        continue;
                    }
                    places.push(has_default_by_symbol.len());
                }
                has_default_by_symbol.push(has_default);
            }
        }
        (
            (has_default_by_symbol.iter())
                .rposition(|has_default| !has_default)
                .map_or(0, |last| last + 1),
            has_default_by_symbol.len(),
        )
    }

    /// `getParentOfSymbol`
    pub fn parent_of_symbol(&self, sym: Sym) -> Option<Sym> {
        let symbol = self.symbol(sym);
        // `mergeSymbolTable` only sets the parent of a transient symbol.
        if symbol.flags.contains(SymFlags::TRANSIENT)
            && let Some(&parent) = self.parents_in_other_files.get(&sym)
        {
            return Some(self.canonical(parent));
        }
        let parent = symbol.parent;
        parent.is_some().then(|| self.sym(sym.file, parent))
    }

    /// The raw `symbol.Parent` field, unlike `getParentOfSymbol`, which returns the merged parent. `mergeSymbolTable`
    /// only re-parents symbols that were actually merged. A symbol that exists only in the source table keeps its
    /// parent, for example the `declare module "m"` block that contains it.
    pub fn symbol_parent(&self, sym: Sym) -> Option<Sym> {
        let symbol = self.symbol(sym);
        // `mergeSymbolTable` only sets the parent of a transient symbol.
        if symbol.flags.contains(SymFlags::TRANSIENT)
            && let Some(&parent) = self.parents_in_other_files.get(&sym)
        {
            return Some(parent);
        }
        let (file, id) = (sym.file, symbol.parent);
        if id.is_some() {
            return Some(Sym { file, id });
        }
        // `cloneTypeAsModuleType`: `result.Parent = symbol.Parent`. `combineValueAndTypeSymbols`:
        // that of the type symbol, if the value symbol has none.
        let created = self.transient_symbol(sym)?;
        self.symbol_parent(created.target)
    }

    /// `getExportSymbolOfValueSymbolIfExported`
    pub fn export_symbol_of_value_symbol_if_exported(&self, sym: Sym) -> Sym {
        let exported = self
            .bound(sym.file)
            .export_symbol_of_value_symbol_if_exported(sym.id);
        self.sym(sym.file, exported)
    }

    /// The arguments `decl` passes to `getExternalModuleMember`, if it is `import { a }`, `export {
    /// a } from` or `const { a } = require(..)`: the module specifier, its resolution mode
    /// (`getModeForUsageLocation`), and the name.
    pub fn external_module_member_of(
        &self,
        file: FileId,
        decl: Decl,
    ) -> Option<(Atom, ResolutionMode, Atom)> {
        if !matches!(
            decl,
            Decl::ImportSpec(_) | Decl::ExportSpec(_) | Decl::Require(_)
        ) {
            return None;
        }
        let module = &self.modules[file.idx()];
        let ModuleTrees { hir, bound, .. } = module.trees();
        let mode_of_import = |specified_mode: ResolutionMode| match specified_mode {
            ResolutionMode::None => module.default_mode,
            _ => specified_mode,
        };
        match decl {
            Decl::ImportSpec(s) => {
                let import = &hir[hir[s].import];
                let mode = mode_of_import(import.mode);
                let name = if hir[s].is_name_missing() {
                    Atom::NONE
                } else {
                    hir[s].imported
                };
                Some((import.spec, mode, name))
            }
            Decl::ExportSpec(s) => {
                let export = &hir[hir[s].export];
                let mode = mode_of_import(export.mode);
                export
                    .has_module_specifier
                    .then_some((export.spec, mode, hir[s].local))
            }
            Decl::Require(pat) => {
                let (spec, name) = bound.required_by(hir, pat)?;
                Some((spec, self.mode_of_require(file), name?))
            }
            _ => None,
        }
    }

    /// `GetLocalSymbolForExportDefault(symbol).Name`
    fn name_of_local_symbol_for_export_default(&self, symbol: Sym) -> Option<Atom> {
        let declarations = self.decls_of(symbol);
        let &(file, first) = declarations.first()?;
        // `isExportDefaultSymbol`
        let modifiers = self.bound(file).modifier_flags(self.hir(file), first);
        if !modifiers.contains(Flags::DEFAULT) {
            return None;
        }
        // `declareModuleMember`: "No local symbol for an unnamed default!"
        declarations.iter().find_map(|&(file, declaration)| {
            let hir = self.hir(file);
            let name = match declaration {
                Decl::Fn(it) => hir[it].name,
                Decl::Class(it) => hir[it].name,
                Decl::Interface(it) => hir[it].name,
                _ => Atom::NONE,
            };
            name.is_some().then_some(name)
        })
    }

    /// `NameResolver.Resolve`. `lookup`: `NameResolver.Lookup`, which receives the table, its entry
    /// for `name`, and the meaning.
    pub fn resolve_with(
        &self,
        file: FileId,
        scope: ScopeId,
        name: Atom,
        meaning: SymFlags,
        reports_errors: bool,
        lookup: &mut dyn FnMut(SymbolTable, Option<Sym>, SymFlags) -> Option<Sym>,
    ) -> Result<Option<Sym>, (u32, MemberId)> {
        self.resolve_in_tables(file, scope, name, meaning, reports_errors, true, lookup)
    }

    fn resolve_in_tables(
        &self,
        file: FileId,
        mut scope: ScopeId,
        name: Atom,
        meaning: SymFlags,
        reports_errors: bool,
        looks_up_missing_names: bool,
        lookup: &mut dyn FnMut(SymbolTable, Option<Sym>, SymFlags) -> Option<Sym>,
    ) -> Result<Option<Sym>, (u32, MemberId)> {
        let bound = self.bound(file);
        let sym_of = |id: SymbolId| self.sym_in(bound, file, id);
        let is_looked_up =
            |table_entry: Option<Sym>| table_entry.is_some() || looks_up_missing_names;
        // `lastLocation`: the kind of the scope the search has just left.
        let mut from = ScopeKind::Block;
        while scope.is_some() {
            let s = &bound.scopes[scope.idx()];
            if meaning.contains(SymFlags::TYPE_PARAMETER)
                && matches!(
                    s.kind,
                    ScopeKind::StaticMember | ScopeKind::ComputedName | ScopeKind::BaseExpression
                )
                && let Some((code, container)) = bound.type_parameter_out_of_reach(scope)
            {
                let locals = bound.scopes[container.idx()].locals;
                let table_entry = bound.lookup(locals, name).map(sym_of);
                let table = SymbolTable::Locals(file, container);
                if is_looked_up(table_entry)
                    && lookup(table, table_entry, SymFlags::TYPE_PARAMETER).is_some()
                {
                    return Err((code, MemberId::NONE));
                }
            }
            if reports_errors
                && matches!(
                    s.kind,
                    ScopeKind::PropertyDeclaration(..) | ScopeKind::PropertyType(..)
                )
                && let Some(invalid) = bound.property_with_invalid_initializer(scope, name, meaning)
            {
                // Nil, regardless of what is found. The most recently recorded property, the
                // outermost, is the one the error refers to.
                let outer = self.resolve_in_tables(
                    file,
                    s.parent,
                    name,
                    meaning,
                    true,
                    looks_up_missing_names,
                    lookup,
                );
                return Err(outer.err().unwrap_or(invalid));
            }
            // The `infer`s of a conditional type are visible from its true branch, not from the
            // `extends` clause that declares them.
            let table_entry = match from {
                ScopeKind::Extends => None,
                _ => bound.lookup(s.locals, name).map(sym_of),
            };
            if !matches!(from, ScopeKind::Extends) && is_looked_up(table_entry) {
                let is_export_value_only =
                    table_entry.is_some_and(|sym| self.rejected_exports.contains(&sym));
                // `meaning&ast.SymbolFlagsType`: a type parameter of a class or an interface shares
                // a symbol with the member of the same name, which isn't in scope.
                let is_type_parameter =
                    matches!(s.kind, ScopeKind::Class(_) | ScopeKind::Interface(_))
                        && table_entry
                            .is_some_and(|sym| self.flags(sym).contains(SymFlags::TYPE_PARAMETER));
                let meaning = match (is_export_value_only, is_type_parameter) {
                    (true, _) => meaning & SymFlags::VALUE,
                    (false, true) => meaning & SymFlags::TYPE,
                    (false, false) => meaning,
                };
                if let Some(sym) = lookup(SymbolTable::Locals(file, scope), table_entry, meaning)
                    && bound.is_visible_from(from, self.flags(sym), meaning)
                {
                    return Ok(Some(sym));
                }
            }
            // The exports of a module, a namespace or an enum are in scope inside it, wherever they
            // were declared. `default` isn't a name.
            if s.symbol.is_some() && name != known::default {
                // Enum members are in scope in the enum, but not in a namespace merged with it.
                let visible = match s.kind {
                    ScopeKind::Enum(_) => meaning & SymFlags::ENUM_MEMBER,
                    _ => meaning & SymFlags::MODULE_MEMBER,
                };
                let of_scope = bound.symbol(s.symbol);
                let is_whole = !of_scope.flags.contains(SymFlags::MERGED);
                let container = match is_whole {
                    true => Sym { file, id: s.symbol },
                    false => self.whole_of(Sym { file, id: s.symbol }),
                };
                let export = |name: Atom| {
                    if !is_whole {
                        return self.export(container, name);
                    }
                    let id = bound.lookup(of_scope.exports, name)?;
                    Some(match self.phase {
                        Phase::Merged | Phase::Linked => sym_of(id),
                        Phase::Loaded => Sym { file, id },
                    })
                };
                let is_external_module = || bound.is_external_module(self.hir(file), scope);
                // "First see if the module has an export default and if the local name of that export default matches."
                if let Some(default) = export(known::default)
                    && self.flags(default).intersects(meaning)
                    && self.name_of_local_symbol_for_export_default(default) == Some(name)
                    && is_external_module()
                {
                    return Ok(Some(default));
                }
                let table_entry = export(name);
                // There, an entry that only an export specifier created isn't in scope. That is
                // decided before the alias is resolved, because its target may be the very name
                // being resolved.
                let is_purely_an_export_specifier = table_entry
                    .is_some_and(|sym| self.flags(sym).contains(SymFlags::EXPORT_ONLY))
                    && is_external_module();
                // A symbol found in the exports of a CommonJS module is only in scope if it is a type.
                let is_commonjs =
                    matches!(s.kind, ScopeKind::File) && bound.commonjs_indicator.is_some();
                if !is_purely_an_export_specifier
                    && is_looked_up(table_entry)
                    && let Some(sym) = lookup(SymbolTable::Exports(container), table_entry, visible)
                    && !(is_commonjs && !self.flags(sym).intersects(SymFlags::TYPE))
                {
                    return Ok(Some(sym));
                }
            }
            // The name of a method or an accessor is a child of it: its locals are searched. From
            // there `useResult` is false for a type and for a function scoped variable.
            if let ScopeKind::FunctionName(f) = s.kind {
                let function = bound.fns[f.idx()].scope;
                let locals = bound.scopes[function.idx()].locals;
                let table_entry = bound.lookup(locals, name).map(sym_of);
                if is_looked_up(table_entry)
                    && let Some(sym) =
                        lookup(SymbolTable::Locals(file, function), table_entry, meaning)
                {
                    let flags = self.flags(sym);
                    let is_function_scoped = (meaning & flags).intersects(SymFlags::VARIABLE)
                        && flags.intersects(SymFlags::FUNCTION_SCOPED_VARIABLE);
                    if !(meaning & flags).intersects(SymFlags::TYPE) && !is_function_scoped {
                        return Ok(Some(sym));
                    }
                }
            }
            from = s.kind;
            scope = s.parent;
        }
        let table_entry = self.globals.get(name).copied();
        if !is_looked_up(table_entry) {
            return Ok(None);
        }
        Ok(lookup(SymbolTable::Globals, table_entry, meaning))
    }

    // ───────────────────────────── modules and aliases ─────────────────────────────

    pub fn file_symbol(&self, file: FileId) -> Sym {
        self.sym(file, self.bound(file).file_symbol)
    }

    /// The module that `spec` resolves to in `file`, for callers that know the specifier but not
    /// its position: its resolution for a plain `import`, or else for whatever use requests it
    /// there.
    pub fn module_of_specifier(&self, file: FileId, spec: Atom) -> Option<Sym> {
        let module = self.module(file);
        let modes = [
            module.default_mode,
            ResolutionMode::Import,
            ResolutionMode::Require,
            ResolutionMode::None,
        ];
        let mode = modes
            .into_iter()
            .find(|&mode| module.imports.contains_key(&(spec, mode)))
            .unwrap_or(module.default_mode);
        self.module_of_specifier_as(file, spec, mode)
    }

    /// `getModeForUsageLocation` of an import or export declaration or an import type, where
    /// `specified_mode` is the mode it specifies.
    pub fn mode_of_import(&self, file: FileId, specified_mode: ResolutionMode) -> ResolutionMode {
        if specified_mode == ResolutionMode::None {
            self.module(file).default_mode
        } else {
            cold_path();
            specified_mode
        }
    }

    /// `getModeForUsageLocation` of the argument of `import()`.
    pub fn mode_of_import_call(&self, file: FileId) -> ResolutionMode {
        self.compiler_options_for_file(file)
            .import_call_mode(self.module(file).default_mode)
    }

    /// `getModeForUsageLocation` of the argument of `require()`, also in `import a = require()`.
    pub fn mode_of_require(&self, file: FileId) -> ResolutionMode {
        let options = self.compiler_options_for_file(file);
        if options.import_syntax_affects_module_resolution() {
            ResolutionMode::Require
        } else {
            ResolutionMode::None
        }
    }

    /// `GetEmitSyntaxForUsageLocation` of the specifier of a plain `import`.
    pub fn emit_syntax_of_import(&self, file: FileId) -> ResolutionMode {
        self.compiler_options_for_file(file)
            .emit_syntax_for_import(self.module(file).implied_format)
    }

    /// `GetEmitSyntaxForUsageLocation` of the argument of `import()`.
    pub fn emit_syntax_of_import_call(&self, file: FileId) -> ResolutionMode {
        self.compiler_options_for_file(file)
            .emit_syntax_for_import_call(self.emit_syntax_of_import(file))
    }

    /// `getCompilerOptionsForFile`: the options of the referenced project that `file` belongs to,
    /// or else those of the program.
    pub fn compiler_options_for_file(&self, file: FileId) -> &'s Options {
        self.module(file)
            .redirect_for_resolution
            .unwrap_or(self.options)
    }

    /// `GetDefaultResolutionModeForFile`
    pub fn default_resolution_mode_for_file(&self, file: FileId) -> ResolutionMode {
        let options = self.compiler_options_for_file(file);
        if options.import_syntax_affects_module_resolution() {
            self.module(file).implied_format
        } else {
            ResolutionMode::None
        }
    }

    /// `tryFindAmbientModule(moduleName, true /*withAugmentations*/)`: a relative name never
    /// matches.
    pub fn try_find_ambient_module(&self, spec: Atom) -> Option<Sym> {
        let &ambient = self.ambient_modules.get(&spec)?;
        (!is_relative(self.atoms.bytes(spec))).then(|| self.canonical(ambient))
    }

    /// True if some file may be `is_brought`.
    pub fn brings_declarations(&self) -> bool {
        self.options.type_root_of_last_resort.is_some() || self.names_types_that_nothing_leads_to()
    }

    fn names_types_that_nothing_leads_to(&self) -> bool {
        self.options.names_bun_types_by_itself && !self.leads_to_bun_types
    }

    fn types_named_by_build(&self, file: FileId) -> Option<TypesNamedByBuild> {
        let package = self.module(file).package_json_directory;
        let is_named = |name: &[u8]| self.atoms.bytes(package).ends_with(name);
        if package.is_none() {
            None
        } else if is_named(b"/@types/bun") || is_named(b"/bun-types") {
            Some(TypesNamedByBuild::Bun)
        } else if is_named(b"/@types/node") || is_named(b"/undici-types") {
            Some(TypesNamedByBuild::Node)
        } else {
            None
        }
    }

    /// TypeScript reads installed declarations that `types` do not name where its own program leads to them: from the
    /// roots of the project by an import in any form or by a `/// <reference types>`, in a package's declarations too. They
    /// are the project's own then. A build loads more than that: the source that a package runs, an entry point that the
    /// project leaves out. And it resolves otherwise: of a package that offers its source to a build, and of a referenced
    /// project, it reads the source where TypeScript reads the declarations. So the walk passes through the project's own
    /// sources and through declarations, and through nothing else: a hole here costs a report, never a build.
    pub fn note_types_that_program_leads_to(&mut self, is_root_of_project: &dyn Fn(&[u8]) -> bool) {
        if !self.options.names_bun_types_by_itself {
            return;
        }
        let is_read = |&file: &FileId| {
            let module = self.module(file);
            let is_of_project =
                !module.is_from_external_library && module.redirect_for_resolution.is_none();
            match module.role {
                FileRole::TypesOnly => true,
                FileRole::Checked => is_of_project,
                FileRole::Inferred => is_of_project && self.options.allow_js,
            }
        };
        let is_root = |&file: &FileId| is_root_of_project(self.module(file).file_name());
        let mut pending: Vec<FileId> = Vec::new();
        let mut is_reached = vec![false; self.modules.len()];
        let mut leads_to_bun_types = false;
        'roots: for index in 0..self.modules.len() {
            let file = FileId(index as u32);
            if is_reached[index] || !is_read(&file) || !is_root(&file) {
                continue;
            }
            pending.push(file);
            while let Some(file) = pending.pop() {
                if self.types_named_by_build(file) == Some(TypesNamedByBuild::Bun) {
                    leads_to_bun_types = true;
                    break 'roots;
                }
                if !std::mem::replace(&mut is_reached[file.idx()], true) {
                    pending.extend(self.module(file).edges.iter().copied().filter(is_read));
                }
            }
        }
        self.leads_to_bun_types = leads_to_bun_types;
    }

    /// True if the code of a compile build refers to the file, directly or through others.
    pub fn is_reached_from_code(&self, file: FileId) -> bool {
        let mut pending = self.compiled_files().to_vec();
        let mut is_reached = vec![false; self.modules.len()];
        while let Some(reached) = pending.pop() {
            if reached == file {
                return true;
            }
            if !std::mem::replace(&mut is_reached[reached.idx()], true) {
                pending.extend(self.module(reached).edges);
            }
        }
        false
    }

    /// A file of the declarations that a build brings along where the project has not installed them
    /// (`Options::type_root_of_last_resort`), or has neither named them (`Options::names_bun_types_by_itself`) nor leads to
    /// them.
    pub fn is_brought(&self, file: FileId) -> bool {
        if self.names_types_that_nothing_leads_to() {
            let types = self.options.types.as_deref().unwrap_or_default();
            let names_node = types.iter().any(|name| name == b"node");
            match self.types_named_by_build(file) {
                Some(TypesNamedByBuild::Bun) => return true,
                Some(TypesNamedByBuild::Node) if !names_node => return true,
                Some(TypesNamedByBuild::Node) | None => {}
            }
        }
        let Some(root) = &self.options.type_root_of_last_resort else {
            return false;
        };
        let packages = root.strip_suffix(b"@types").unwrap_or(root);
        self.module(file).file_name().starts_with(packages)
    }

    /// `Options::declarations_of_last_resort`
    pub fn is_of_last_resort(&self, file: FileId) -> bool {
        let path = &self.options.declarations_of_last_resort;
        !path.is_empty() && self.module(file).path.text == &path[..]
    }

    /// `resolveExternalModule`: the module that `spec` resolves to in `file` in `mode`, without import attributes.
    pub fn module_of_specifier_as(
        &self,
        file: FileId,
        spec: Atom,
        mode: ResolutionMode,
    ) -> Option<Sym> {
        self.module_of_specifier_with(file, spec, mode, &[])
    }

    /// `resolveExternalModule`: the module that `spec` resolves to in `file` in `mode`, where `attributes` is
    /// `importAttributesType`.
    pub fn module_of_specifier_with(
        &self,
        file: FileId,
        spec: Atom,
        mode: ResolutionMode,
        attributes: &[ImportAttribute],
    ) -> Option<Sym> {
        let is_empty = attributes.is_empty();
        self.module_of_specifier_where(file, spec, mode, is_empty, &mut |pattern| {
            ambient_patterns::is_assignable(attributes, pattern.attributes)
        })
    }

    /// `resolveExternalModule`, where `importAttributesType` is a type that only the checker knows, the one of `with`
    /// in the options of `import()`: `is_empty` is `isEmptyObjectType` of it, and `is_assignable_to` says whether it's
    /// assignable to `getTypeOfModuleImportAttributes` of a pattern ambient module.
    pub fn module_of_specifier_with_type(
        &self,
        file: FileId,
        spec: Atom,
        mode: ResolutionMode,
        is_empty: bool,
        is_assignable_to: &mut dyn FnMut(Sym) -> bool,
    ) -> Option<Sym> {
        self.module_of_specifier_where(file, spec, mode, is_empty, &mut |pattern| {
            is_assignable_to(self.canonical(pattern.symbol))
        })
    }

    /// `resolveExternalModule`. `is_empty` is `isEmptyObjectType(importAttributesType)`, and `is_assignable` is
    /// `isTypeAssignableTo(importAttributesType, moduleAttributesType)` for a pattern ambient module.
    fn module_of_specifier_where(
        &self,
        file: FileId,
        spec: Atom,
        mode: ResolutionMode,
        is_empty: bool,
        is_assignable: &mut dyn FnMut(&AmbientPattern<'s>) -> bool,
    ) -> Option<Sym> {
        // The specifier isn't a string literal (1141). No ambient pattern may match it.
        if spec.is_none() {
            return None;
        }
        let importer = self.module(file);
        let imported = importer.imports.get(&(spec, mode));
        let ambient = (self.try_find_ambient_module(spec))
            .filter(|ambient| imported.is_none() || !self.is_of_last_resort(ambient.file));
        let resolved = match ambient {
            Some(ambient) => {
                cold_path();
                Some(ambient)
            }
            None => imported.and_then(|&target| {
                (self.module(target).is_module())
                    .then(|| self.sym(target, self.bound(target).file_symbol))
            }),
        };
        // `LoadedCode::answer_types_from_named_loader` stands in where TypeScript has no answer, and a pattern is one.
        let is_made_by_loader = ambient.is_none()
            && imported.is_some_and(|&target| {
                importer.role != FileRole::Inferred
                    && self.is_compiled(target)
                    && self.module(target).facts.source_len == 0
            });
        // `tryResolvePatternAmbientModule`: "If a resolved symbol from regular module resolution exists and we have an
        // empty import attributes type, we prefer the resolved symbol." Nor does `resolveExternalModule` try a pattern
        // for a file that isn't a module (2306) unless the import has attributes.
        let is_answered = ambient.is_some()
            || imported.is_some()
            || self.unlinked_imports.contains_key(&(file, spec, mode));
        if is_answered && is_empty && !is_made_by_loader {
            return resolved;
        }
        cold_path();
        self.pattern_ambient_module(spec, is_assignable)
            .or(resolved)
    }

    /// `resolveExternalModuleName(node, node.ModuleSpecifier(), ..)` for an import declaration of `file`.
    pub fn module_of_import(&self, file: FileId, import: &Import) -> Option<Sym> {
        // `resolveExternalModuleNameWorker`
        if import.phase == ImportPhase::Source {
            cold_path();
            return None;
        }
        let mode = self.mode_of_import(file, import.mode);
        let attributes = self.hir(file).attributes_of_statement(import.stmt);
        let attributes = self.import_attributes(file, attributes);
        self.module_of_specifier_with(file, import.spec, mode, &attributes)
    }

    /// `resolveExternalModuleName(node, node.ModuleSpecifier(), ..)` for the export declaration `s` of `file`, which
    /// is `export { .. } from` or `export * from`.
    pub fn module_of_export(&self, file: FileId, s: StmtId) -> Option<Sym> {
        let hir = self.hir(file);
        let (spec, mode) = match hir[s].kind {
            StmtKind::ExportNamed(export) => (hir[export].spec, hir[export].mode),
            StmtKind::ExportStar { spec, mode, .. } => (spec, mode),
            _ => return None,
        };
        let attributes = self.import_attributes(file, hir.attributes_of_statement(s));
        let module = self.module_of_specifier_with(
            file,
            spec,
            self.mode_of_import(file, mode),
            &attributes,
        )?;
        // Without a pattern, tsc has the types of what is in the file. A build must not publish them for its text.
        let leaves_unparsed = |it: &ImportAttribute| {
            self.atoms.bytes(it.name) == b"type"
                && it.value.is_some_and(|value| {
                    matches!(
                        self.atoms.bytes(value),
                        b"text" | b"file" | b"bytes" | b"base64" | b"dataurl"
                    )
                })
        };
        let is_untyped = self.options.build_files.publishes_types
            && attributes.iter().any(leaves_unparsed)
            && self.module(module.file).facts.kind != FileKind::Declaration
            && self.attributes_of_module(module).is_empty();
        (!is_untyped).then_some(module)
    }

    /// The module that the alias declaration `decl` of `file` imports from or requires.
    pub fn module_of_alias_declaration(&self, file: FileId, decl: Decl) -> Option<Sym> {
        let hir = self.hir(file);
        match decl {
            Decl::ImportDefault(import) | Decl::ImportNamespace(import) => {
                self.module_of_import(file, &hir[import])
            }
            Decl::ImportSpec(specifier) => self.module_of_import(file, &hir[hir[specifier].import]),
            Decl::ExportSpec(specifier) => {
                self.module_of_export(file, hir[hir[specifier].export].stmt)
            }
            Decl::ExportStarAs(s) => self.module_of_export(file, s),
            Decl::Require(pat) => {
                let (spec, _) = self.bound(file).required_by(hir, pat)?;
                self.module_of_specifier_as(file, spec, self.mode_of_require(file))
            }
            _ => None,
        }
    }

    /// `resolveExternalModuleName(node, n.Argument.AsLiteralTypeNode().Literal, ..)` for the import type `node` of
    /// `file`.
    pub fn module_of_import_type(&self, file: FileId, node: TypeNodeId) -> Option<Sym> {
        let hir = self.hir(file);
        let TypeNodeKind::Import { spec, mode, .. } = hir[node].kind else {
            return None;
        };
        let attributes = self.import_attributes(file, hir.attributes_of_import_type(node));
        self.module_of_specifier_with(file, spec, self.mode_of_import(file, mode), &attributes)
    }

    /// `core.Some(symbol.Declarations, isSyntacticDefault)`
    pub fn has_syntactic_default(&self, symbol: Sym) -> bool {
        self.decls_of(symbol).iter().any(|&(file, decl)| {
            let hir = self.hir(file);
            match decl {
                Decl::ExportExpr(stmt) => matches!(hir[stmt].kind, StmtKind::ExportDefault(_)),
                Decl::ExportSpec(_) | Decl::ExportStarAs(_) => true,
                Decl::Fn(f) => hir[f].flags.contains(Flags::DEFAULT),
                Decl::Class(c) => hir[c].flags.contains(Flags::DEFAULT),
                Decl::Interface(i) => hir[i].flags.contains(Flags::DEFAULT),
                _ => false,
            }
        })
    }

    /// `resolve_export_by_name`: `resolveExportByName(module, name)`. `None` if there is none, or
    /// else `has_syntactic_default`. For a module that is `export =` it's a property of the type of
    /// the value, which the symbol tables can't answer.
    pub fn synthetic_default_with(
        &self,
        usage: impl Usage,
        module: Sym,
        resolve_export_by_name: &mut dyn FnMut(Atom) -> Option<bool>,
    ) -> Option<Sym> {
        let options = self.usage_options(usage);
        self.synthetic_default_in_mode(usage.mode(self), options, module, resolve_export_by_name)
    }

    /// `synthetic_default_with`, given the mode of its `usage` and the options of the file that has it.
    fn synthetic_default_in_mode(
        &self,
        usage: ResolutionMode,
        options: &Options,
        module: Sym,
        resolve_export_by_name: &mut dyn FnMut(Atom) -> Option<bool>,
    ) -> Option<Sym> {
        let is_file = self
            .symbol(module)
            .decls
            .iter()
            .any(|d| matches!(d, Decl::File));
        if is_file && usage == ResolutionMode::Import {
            let file = self.module(module.file);
            match file.implied_format {
                // For Node a CommonJS module is its own default, regardless of what it declares.
                ResolutionMode::Require if options.module.is_node() => {
                    return Some(self.external_module_symbol(module));
                }
                // Between ECMAScript modules there is no synthetic default.
                ResolutionMode::Import => return None,
                // `GetEmitModuleFormatOfFile`: a referenced project determines what its declaration
                // files are emitted as.
                ResolutionMode::None
                    if file.facts.kind == FileKind::Declaration
                        && file.redirect_for_resolution.is_some_and(|redirect| {
                            (ModuleKind::Es2015..=ModuleKind::EsNext).contains(&redirect.module)
                        }) =>
                {
                    return None;
                }
                _ => {}
            }
        }
        if options.forbids_synthetic_default_imports {
            return None;
        }
        let can = if !is_file || self.hir(module.file).kind == FileKind::Declaration {
            // A module that is only declared may have a synthetic default, unless it declares its
            // default or declares that it is an ECMAScript module.
            resolve_export_by_name(known::default) != Some(true)
                && self
                    .atoms
                    .lookup(b"__esModule")
                    .is_none_or(|name| resolve_export_by_name(name).is_none())
        } else if self.hir(module.file).is_js() {
            // A JavaScript file has one if it has no ECMAScript module syntax and doesn't declare
            // that it is an ECMAScript module.
            let of = self.hir(module.file);
            (!of.has_module_syntax || of.is_forced_module)
                && self
                    .atoms
                    .lookup(b"__esModule")
                    .is_none_or(|name| resolve_export_by_name(name).is_none())
        } else {
            // `hasExportAssignmentSymbol`: a TypeScript file declares its default explicitly,
            // unless it has `export =`.
            self.export(module, known::export_equals).is_some()
        };
        can.then(|| self.external_module_symbol(module))
    }

    /// `isOnlyImportableAsDefault`: for Node's `import` a JSON module has only a default export.
    pub fn is_only_importable_as_default(&self, usage: impl Usage, module: Sym) -> bool {
        self.usage_options(usage).module.is_node()
            && usage.mode(self) == ResolutionMode::Import
            && (self.source_file_of_module(module)).is_some_and(|file| self.is_json_module(file))
    }

    /// `GetSourceFileOfModule`
    fn source_file_of_module(&self, module: Sym) -> Option<FileId> {
        let declaration = self.value_declaration(module).or_else(|| {
            // `GetNonAugmentationDeclaration`
            let is_augmentation = |&(file, decl): &(FileId, Decl)| {
                matches!(decl, Decl::Module(m) if self.hir(file)[m].name == ModuleName::Global
                    || self.is_external_module_augmentation(file, m))
            };
            (self.decls_of(module).iter())
                .find(|&it| !is_augmentation(it))
                .copied()
        });
        declaration.map(|(file, _)| file)
    }

    /// `IsExternalModuleAugmentation`
    pub fn is_external_module_augmentation(&self, file: FileId, m: ModuleId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let is_ambient_module = |it: ModuleId| !matches!(hir[it].name, ModuleName::Ident(_));
        let parent = |it: ModuleId| bound.parent_of_stmt(hir[it].stmt);
        is_ambient_module(m)
            && match parent(m) {
                bind::Parent::File => hir.is_module_for(hir[m].name),
                bind::Parent::Module(enclosing_module) => {
                    is_ambient_module(enclosing_module)
                        && matches!(parent(enclosing_module), bind::Parent::File)
                        && !hir.is_module_for(hir[enclosing_module].name)
                }
                _ => false,
            }
    }

    /// `ast.IsJsonSourceFile(file) || tspath.GetDeclarationFileExtension(file.FileName()) ==
    /// ".d.json.ts"`
    pub fn is_json_module(&self, file: FileId) -> bool {
        let name = self.module(file).file_name();
        self.hir(file).kind == FileKind::Json
            || name.ends_with(b".d.json.ts")
                && crate::resolve::get_declaration_file_extension(name) == b".d.json.ts"
    }

    /// `isESMFormatImportImportingCommonjsFormatFile` for a plain `import` in `from`: a file that
    /// is emitted as CommonJS, imported by a file whose `import`s are emitted as `import`s.
    pub fn is_commonjs_to_node(&self, from: FileId, module: Sym) -> bool {
        self.symbol(module)
            .decls
            .iter()
            .any(|d| matches!(d, Decl::File))
            && self.emit_syntax_of_import(from) == ResolutionMode::Import
            && self.module(module.file).implied_format == ResolutionMode::Require
    }

    /// True if the import is emitted as `require` (`getEmitSyntaxForModuleSpecifierExpression`, see
    /// `synthetic_default` for `usage`), and `module` is a file that's emitted as an ECMAScript
    /// module (`GetImpliedNodeFormatForEmit`).
    pub fn is_commonjs_import_of_esm_file(&self, usage: impl Usage, module: Sym) -> bool {
        self.symbol(module)
            .decls
            .iter()
            .any(|d| matches!(d, Decl::File))
            && usage.mode(self) == ResolutionMode::Require
            && self.module(module.file).implied_format == ResolutionMode::Import
    }

    /// `InternalSymbolNameModuleExports`. From Node 20 on, `require` of an ECMAScript module returns its export named
    /// `"module.exports"`, if it has one. `None` unless `module` is `node20` .. `nodenext`.
    pub fn module_exports_name(&self) -> Option<Atom> {
        if !(ModuleKind::Node20..=ModuleKind::NodeNext).contains(&self.options.module) {
            return None;
        }
        self.atoms.lookup(b"module.exports")
    }

    /// The link step: resolves the aliases and the exports of every module. Returns the argument for `finish_link`.
    fn link(&mut self, host: &dyn Host) -> Vec<Sym> {
        // A file that's unreachable from every starting point is in `modules` but not in `order`.
        let unordered: Vec<FileId> = (0..self.modules.len() as u32)
            .map(FileId)
            .filter(|file| self.ranks[file.idx()] == u32::MAX)
            .collect();
        let at_merge = self.modules_resolved_at_merge.iter();
        let at_merge = at_merge.filter_map(|module| {
            let links = self.memo.module_links.get_ref(module)?;
            Some((module, links))
        });
        let nested: Vec<Sym> = at_merge.filter(is_nested).map(|it| *it.0).collect();
        let found = Guarded::new((nested, Vec::<FailedLookup>::new()));
        self.link_components(host, &unordered, &found);
        let (nested, mut failed_lookups) = std::mem::take(&mut *found.lock());
        failed_lookups.shared_sort_by_key(|it| (it.file, it.identifier));
        self.failed_lookups = slice_in(&failed_lookups, self.arena);
        self.phase = Phase::Linked;
        nested
    }

    /// Computes what follows from the links. `Files` is immutable afterwards. `nested`: the modules that are `is_nested`.
    fn finish_link(&mut self, host: &dyn Host, mut nested: Vec<Sym>) {
        nested.extend(self.parse_importers_of_export_collisions(host));
        nested.retain(|&module| self.canonical(module) == module);
        nested.shared_sort_unstable();
        nested.dedup();
        // One of these can be the symbol made for an `import * as ns`, which belongs to the importing file. Checking
        // any file with two `export *` reads its declarations, so the importing file can't be a leaf.
        for module in &nested {
            let module = &mut self.modules[module.file.idx()];
            module.tree_readers = TreeReaders::Referrers;
        }
        self.modules_with_nested_export_collisions = slice_in(&nested, self.arena);
        let rejected = self.rejected_merges.iter();
        let parts = rejected.flat_map(|it| it.target_parts.iter().chain(it.source_parts.iter()));
        self.files_with_rejected_merges
            .extend(parts.map(|part| part.file));
        let aliases = self.find_aliases_from_nested_export_collisions();
        self.aliases_from_nested_export_collisions = slice_in(&aliases, self.arena);
        let globals = self.globals.iter().map(|global| global.1);
        let by_types: Vec<Sym> = globals
            .filter(|&global| {
                self.flags(global).contains(SymFlags::ALIAS)
                    && (self.resolve_alias(global).is_none() || self.has_symbol_to_combine(global))
            })
            .collect();
        self.global_aliases_resolved_by_types = slice_in(&by_types, self.arena);
        self.find_disputed_synthetic_defaults(host);
    }

    /// `module_value`, or the symbol it's a clone of.
    fn module_value_before_cloning(&self, module: Sym) -> Sym {
        let value = self.module_value(module);
        self.target_of_module_clone(value).unwrap_or(value)
    }

    /// True if the namespace imports and `import()` calls of the program don't agree on whether the value of `module`
    /// has a synthetic default. The type of the value caches the answer for the one that's checked first.
    pub fn has_disputed_synthetic_default(&self, module: Sym) -> bool {
        !self.disputed_synthetic_defaults.is_empty()
            && (self.disputed_synthetic_defaults)
                .binary_search(&self.module_value_before_cloning(module))
                .is_ok()
    }

    pub fn files_disputing_synthetic_defaults(&self) -> &'s [FileId] {
        self.files_disputing_synthetic_defaults
    }

    /// Hash of the disputed modules and of what each import says of them, in program order. 0 if nothing is disputed.
    /// `other_path` replaces a file's path.
    pub fn hash_of_disputed_synthetic_defaults(
        &self,
        other_path: &dyn Fn(&[u8]) -> Option<Vec<u8>>,
    ) -> u64 {
        let path = |file: FileId| {
            let path = self.module(file).file_name();
            surface::hash_of_bytes(other_path(path).as_deref().unwrap_or(path))
        };
        (self.uses_of_disputed_synthetic_defaults.iter()).fold(0, |hash, &(value, file, answer)| {
            surface::hash_of(&(hash, path(value.file), path(file), answer))
        })
    }

    fn find_disputed_synthetic_defaults(&mut self, host: &dyn Host) {
        let mut uses = self.uses_of_synthetic_defaults(host);
        let mut answers: FxHashMap<Sym, SyntheticDefaultUse> = FxHashMap::default();
        let disputing = uses
            .iter()
            .filter(|&&(value, _, answer)| *answers.entry(value).or_insert(answer) != answer);
        let mut disputed: Vec<Sym> = disputing.map(|it| it.0).collect();
        if disputed.is_empty() {
            return;
        }
        disputed.shared_sort_unstable();
        disputed.dedup();
        uses.retain(|it| disputed.binary_search(&it.0).is_ok());
        self.uses_of_disputed_synthetic_defaults = slice_in(&uses, self.arena);
        let mut files: Vec<FileId> = uses.iter().map(|it| it.1).collect();
        files.shared_sort_unstable();
        files.dedup();
        self.files_disputing_synthetic_defaults = slice_in(&files, self.arena);
        self.disputed_synthetic_defaults = slice_in(&disputed, self.arena);
    }

    /// The value of each module that a namespace import or an `import()` names, the file, and whether the value has a
    /// synthetic default there. Empty if they can't disagree.
    fn uses_of_synthetic_defaults(
        &self,
        host: &dyn Host,
    ) -> Vec<(Sym, FileId, SyntheticDefaultUse)> {
        // In a compile build each file has the options of its own project.
        let uses_node_formats = AtomicBool::new(false);
        // Each with whether the module has an `export =`, and whether it's an `import()`.
        let uses = collect_in_parallel(host, self.order, |&file, uses| {
            if !uses_node_formats.load(Ordering::Relaxed)
                && self.module_options(file).module.is_node()
            {
                uses_node_formats.store(true, Ordering::Relaxed);
            }
            let hir = self.hir(file);
            let imports = hir.imports.iter().filter(|it| it.namespace.is_some());
            let imports = imports.map(|it| {
                let mode = self.mode_of_import(file, it.mode);
                (it.spec, mode, self.emit_syntax_of_import(file), false)
            });
            let calls = hir.specifier_uses.iter();
            let calls = calls.filter(|it| it.kind == SpecifierKind::ImportCall);
            let calls = calls.map(|it| {
                let mode = self.mode_of_import_call(file);
                (it.spec, mode, self.emit_syntax_of_import_call(file), true)
            });
            for (spec, mode, usage, is_call) in imports.chain(calls) {
                let Some(module) = self.module_of_specifier_as(file, spec, mode) else {
                    continue;
                };
                let value = self.module_value_before_cloning(module);
                let answer = self.synthetic_default_use((file, usage), module, value);
                let has_export_equals = self.export(module, known::export_equals).is_some();
                uses.push(((value, file, answer), has_export_equals, is_call));
            }
        });
        let uses_node_formats = uses_node_formats.into_inner();
        if !uses_node_formats
            && !(self.may_import_namespace_of_export_equals).load(Ordering::Relaxed)
            && !uses.iter().any(|it| it.1 && it.2)
        {
            return Vec::new();
        }
        let mut found: Vec<_> = uses.iter().filter(|it| it.1).map(|it| it.0).collect();
        // Without an `export =` a module is its own value, and only in Node's formats does the answer depend on the importer.
        if !found.is_empty() || uses_node_formats {
            found.extend(uses.iter().filter(|it| !it.1).map(|it| it.0));
        }
        found
    }

    fn synthetic_default_use(
        &self,
        usage: impl Usage,
        module: Sym,
        value: Sym,
    ) -> SyntheticDefaultUse {
        let is_typed = SymFlags::VARIABLE | SymFlags::PROPERTY | SymFlags::CLASS | SymFlags::ALIAS;
        if self.export(module, known::export_equals).is_none()
            || !self.flags(value).intersects(is_typed)
        {
            return SyntheticDefaultUse::Known(self.synthetic_default(usage, module).is_some());
        }
        let (mut asks_type, mut asks_for_default) = (false, false);
        let answer = self.synthetic_default_with(usage, module, &mut |name| {
            asks_type = true;
            asks_for_default |= name == known::default;
            None
        });
        match asks_type {
            true => SyntheticDefaultUse::ByType { asks_for_default },
            false => SyntheticDefaultUse::Known(answer.is_some()),
        }
    }

    fn find_aliases_from_nested_export_collisions(&self) -> Vec<(Sym, FileId)> {
        let nested = self.modules_with_nested_export_collisions;
        let mut found = Vec::new();
        if nested.is_empty() {
            return found;
        }
        for &file in self.order.iter() {
            let aliases = (self.bound(file).symbols).with_flags(SymFlags::ALIAS);
            for &decl in aliases.flat_map(|symbol| symbol.decls.iter()) {
                let reads_exports = match decl {
                    Decl::ImportNamespace(_) => true,
                    // `{ default as d }` is another syntax for the default import, except in a binding pattern.
                    _ => (self.external_module_member_of(file, decl)).is_some_and(|it| {
                        it.2 != known::default || matches!(decl, Decl::Require(_))
                    }),
                };
                if reads_exports
                    && let Some(module) = self.module_of_alias_declaration(file, decl)
                    && nested.binary_search(&module).is_ok()
                {
                    found.push((module, file));
                }
            }
        }
        found.shared_sort_unstable();
        found.dedup();
        found
    }

    /// The files in which the target of an alias is looked up in `getExportsOfModule(module)`, either by
    /// `getExternalModuleMember` or by `resolveESModuleSymbol` for `import * as ns`. `module` is one of
    /// `modules_with_nested_export_collisions`.
    pub fn files_with_alias_from_exports_of(&self, module: Sym) -> impl Iterator<Item = FileId> {
        let aliases = self.aliases_from_nested_export_collisions;
        let first = aliases.partition_point(|it| it.0 < module);
        let of_module = aliases[first..].iter().take_while(move |it| it.0 == module);
        of_module.map(|it| it.1)
    }

    /// First links the files that `link_alone` can, which are nearly all. The rest of this is about the others.
    ///
    /// Links each component as soon as the components it imports are published. Each component gets its own resolver
    /// and publishes immediately. There's no barrier, so a long chain of imports only delays the components that depend
    /// on it.
    ///
    /// The result depends only on the program, not on how the threads are scheduled, unless a chain of aliases is long
    /// enough to exhaust the stack (see `link_alone`):
    /// - The levels determine which results of other tasks a task reads. See `LinkPlan`.
    /// - A task starts with an empty buffer and processes its files in order.
    /// - A task publishes its results for the symbols of its own files, and keeps the failed lookups in those files. It
    ///   discards its results for aliases and modules of other files, because the tasks for those files compute them.
    /// - Its results for other symbols of other files are deferred until all tasks have ended. Then the first entry for a
    ///   key wins, with the components ordered by level.
    ///
    /// The order only saves work. An alias can depend on a file that its own file doesn't import: through an ambient
    /// module, a UMD global, an `import a = b.c` in a script, or a module augmentation. A task resolves for itself
    /// whatever it may not read.
    ///
    /// A thread that doesn't find a ready component exits if the remaining levels are too narrow for the threads still
    /// present. Otherwise it sleeps until more components are ready than the thread that made them ready can link
    /// itself. So a chain of modules is linked by one thread, which never waits.
    fn link_components(&self, host: &dyn Host, unordered: &[FileId], found: &FoundByLink<'s>) {
        use std::cmp::Reverse;
        let all = self.components.all;
        let at_merge = self.resolved_at_merge.iter().map(|it| it.0);
        // A large component is linked in shares, each a task of its own.
        struct Share<'s> {
            component: u32,
            files: &'s [FileId],
        }
        struct SplitComponent {
            shares: std::ops::Range<u32>,
            unfinished: AtomicU32,
        }
        let mut shares: Vec<Share<'s>> = Vec::new();
        let mut split: FxHashMap<u32, SplitComponent> = FxHashMap::default();
        let mut share_by_file: Vec<u32> = Vec::new();
        for (at, component) in all.iter().enumerate().filter(|_| host.threads() > 1) {
            if component.files.len() < MIN_FILES_TO_SPLIT {
                continue;
            }
            let count = (component.files.len() / MIN_FILES_IN_SHARE).min(2 * host.threads());
            let first = shares.len() as u32;
            share_by_file.resize(self.modules.len(), WHOLE_COMPONENT);
            for files in component
                .files
                .chunks(component.files.len().div_ceil(count))
            {
                for file in files {
                    share_by_file[file.idx()] = shares.len() as u32;
                }
                shares.push(Share {
                    component: at as u32,
                    files,
                });
            }
            let shares = first..shares.len() as u32;
            let unfinished = AtomicU32::new(shares.len() as u32);
            split.insert(at as u32, SplitComponent { shares, unfinished });
        }
        let share_has_cycles: Vec<AtomicBool> =
            shares.iter().map(|_| AtomicBool::new(false)).collect();
        let plan = LinkPlan {
            component_by_file: self.components.of_file,
            levels: all.iter().map(|it| it.level).collect(),
            is_published: all.iter().map(|_| AtomicBool::new(false)).collect(),
            asleep: Guarded::new(0),
            has_published: bun_threading::Condvar::new(),
            aliases_at_merge: at_merge
                .chain(self.circular_at_merge.iter().map(|it| it.0))
                .collect(),
            modules_at_merge: self.modules_resolved_at_merge.iter().copied().collect(),
            share_by_file,
            is_share_published: shares.iter().map(|_| AtomicBool::new(false)).collect(),
            is_linked_alone: self.ranks.iter().map(|_| AtomicBool::new(false)).collect(),
        };
        // `Files::decls_of` reads these without asking the plan, so they're only published after all tasks have ended.
        let decls: DeclsToPublish<'s> = Guarded::new(Vec::new());
        host.parallel(self.order.len(), &|at| {
            self.link_alone(self.order[at], &plan, &decls);
        });
        let is_left: Vec<bool> = (all.iter())
            .map(|it| !it.files.iter().all(|&file| plan.is_linked_alone(file)))
            .collect();
        for (is_published, &is_left) in plan.is_published.iter().zip(&is_left) {
            is_published.store(!is_left, Ordering::Relaxed);
        }
        let left: Vec<u32> = (0..all.len() as u32)
            .filter(|&at| is_left[at as usize])
            .collect();
        let imports_left = |at: u32| {
            let imports = all[at as usize].imports.iter();
            imports.filter(|&&it| is_left[it as usize])
        };
        // The importers of each component, in one flat list. `ends` delimits each component's
        // range.
        let mut ends = vec![0usize; all.len() + 1];
        for &imported in left.iter().flat_map(|&at| imports_left(at)) {
            ends[imported as usize] += 1;
        }
        let mut total = 0;
        for end in &mut ends {
            total += *end;
            *end = total;
        }
        let mut importers = vec![0u32; total];
        let mut waits_for: Vec<AtomicU32> = all.iter().map(|_| AtomicU32::new(0)).collect();
        for &at in left.iter().rev() {
            for &imported in imports_left(at) {
                ends[imported as usize] -= 1;
                importers[ends[imported as usize]] = at;
                *waits_for[at as usize].get_mut() += 1;
            }
        }
        // Each range was filled back to front, so `ends[at]` is now where range `at` starts.
        let importers_of = |at: usize| &importers[ends[at]..ends[at + 1]];
        // Sort key: level, then program order. The shares come after the components.
        let priority = |at: u32| Reverse(u64::from(plan.levels[at as usize]) << 32 | u64::from(at));
        let share_priority = |share: u32| {
            let level = plan.levels[shares[share as usize].component as usize];
            Reverse(u64::from(level) << 32 | (all.len() as u64 + u64::from(share)))
        };
        struct Queue {
            /// `priority` of each component that's ready to be linked.
            ready: std::collections::BinaryHeap<Reverse<u64>>,
            finished: usize,
            /// Number of components in each level that haven't been taken by a thread.
            not_taken: Vec<usize>,
            /// Lowest level with a nonzero `not_taken`.
            lowest: usize,
            /// Number of threads that have started and haven't exited.
            present: usize,
            /// Number of those threads sleeping because `ready` is empty.
            asleep: usize,
        }
        let levels = plan.levels.iter().map(|&it| it as usize + 1).max();
        let mut widths = vec![0usize; levels.unwrap_or(0)];
        for &at in &left {
            widths[plan.levels[at as usize] as usize] += 1;
        }
        for share in shares.iter().filter(|it| is_left[it.component as usize]) {
            widths[plan.levels[share.component as usize] as usize] += 1;
        }
        // `widest_from[level]` is the width of the widest level from `level` up. More threads than that can't all be
        // busy.
        let mut widest_from = vec![0usize; widths.len() + 1];
        for level in (0..widths.len()).rev() {
            widest_from[level] = widest_from[level + 1].max(widths[level]);
        }
        let first = (left.iter().copied()).filter(|&at| imports_left(at).next().is_none());
        let shared = Guarded::new(Queue {
            ready: first.map(priority).collect(),
            finished: all.len() - left.len(),
            not_taken: widths,
            lowest: 0,
            present: 0,
            asleep: 0,
        });
        // Wakes threads that sleep because `ready` is empty, when it's refilled or all components are finished.
        let has_tasks = bun_threading::Condvar::new();
        // (`priority` of the component, the share, its deferred results)
        let left_over: Guarded<Vec<(u64, u32, Resolved<'s>)>> = Guarded::new(Vec::new());
        // Links `files`, which are in component `at`, and publishes the results for the files that `is_in_share` accepts.
        let link_files =
            |at: u32, files: &[FileId], share: u32, is_in_share: &dyn Fn(FileId) -> bool| {
                let files = files.iter().copied();
                let files: SmallVec<[FileId; 4]> =
                    files.filter(|&file| !plan.is_linked_alone(file)).collect();
                let mut resolved = self.resolve_files(&files, Some((&plan, at)), share);
                if share != WHOLE_COMPONENT && resolved.has_cycles {
                    share_has_cycles[share as usize].store(true, Ordering::Relaxed);
                    return;
                }
                let mut symbol_decls = std::mem::take(&mut resolved.decls);
                symbol_decls.retain(|it| is_in_share(it.0.file));
                if !symbol_decls.is_empty() {
                    decls.lock().push(symbol_decls);
                }
                let mut nested = Vec::new();
                let mut failed_lookups = std::mem::take(&mut resolved.failed_lookups);
                failed_lookups
                    .retain(|it| plan.component_of(it.file) == at && is_in_share(it.file));
                let rest = self.publish_own(resolved, &plan, at, is_in_share, &mut nested);
                if !nested.is_empty() || !failed_lookups.is_empty() {
                    let mut found = found.lock();
                    found.0.append(&mut nested);
                    found.1.append(&mut failed_lookups);
                }
                if let Some(rest) = rest {
                    left_over.lock().push((priority(at).0, share, rest));
                }
            };
        const DECL_LISTS_PER_THREAD: usize = 32;
        let for_decls = decls.lock().len().div_ceil(DECL_LISTS_PER_THREAD);
        let workers = host.threads().min(widest_from[0].max(for_decls));
        host.parallel(workers, &|_| {
            let mut queue = shared.lock();
            queue.present += 1;
            let mut has_paused = false;
            let mut batch: Vec<u64> = Vec::new();
            loop {
                // Take the lowest component first. A thread that finishes a component pushes the components this made
                // ready and pops the lowest without releasing the lock. So some thread is always working on the lowest
                // unfinished component.
                let Some(Reverse(next)) = queue.ready.pop() else {
                    if queue.finished == all.len() {
                        break;
                    }
                    // The remaining levels can't keep all present threads busy, so this one exits. The rest never need
                    // to wake it.
                    let is_any_left = queue.lowest < queue.not_taken.len();
                    if is_any_left && queue.present > widest_from[queue.lowest] {
                        queue.present -= 1;
                        return;
                    }
                    if !std::mem::replace(&mut has_paused, true) {
                        drop(queue);
                        pause_before_sleeping();
                        queue = shared.lock();
                        continue;
                    }
                    queue.asleep += 1;
                    has_tasks.wait_guarded(&mut queue);
                    queue.asleep -= 1;
                    continue;
                };
                has_paused = false;
                // A package of ten thousand one-line modules is ten thousand components that are ready at the same
                // time. A thread takes its share of half of them, so that the threads don't queue up for the lock. The
                // share counts the threads that have yet to start, because the files without imports are all ready when
                // the first thread gets here. The components it takes are all on one level. A component only waits for
                // lower levels (`LinkPlan::may_read`), so none of them waits for what another one of them makes ready,
                // which this thread only queues when it's through with all of them.
                batch.clear();
                batch.push(next);
                let more = queue.ready.len() / (2 * workers);
                for _ in 0..more {
                    match queue.ready.peek() {
                        Some(it) if it.0 >> 32 == next >> 32 => batch.push(it.0),
                        _ => break,
                    }
                    queue.ready.pop();
                }
                for &next in &batch {
                    queue.not_taken[(next >> 32) as usize] -= 1;
                }
                while queue.not_taken.get(queue.lowest) == Some(&0) {
                    queue.lowest += 1;
                }
                drop(queue);
                let mut now_ready: SmallVec<[Reverse<u64>; 8]> = SmallVec::new();
                let mut finished = 0;
                for &next in &batch {
                    let mut at = next as u32;
                    if let Some(split) = split.get(&at) {
                        now_ready.extend(split.shares.clone().map(share_priority));
                        continue;
                    }
                    if let Some(share) = at.checked_sub(all.len() as u32) {
                        let Share { component, files } = shares[share as usize];
                        link_files(component, files, share, &|file| {
                            plan.share_of(file) == share
                        });
                        plan.is_share_published[share as usize].store(true, Ordering::Release);
                        let split = &split[&component];
                        if split.unfinished.fetch_sub(1, Ordering::AcqRel) != 1 {
                            continue;
                        }
                        at = component;
                        let has_cycles =
                            |share: u32| share_has_cycles[share as usize].load(Ordering::Relaxed);
                        if split.shares.clone().any(has_cycles) {
                            let files = all[at as usize].files;
                            link_files(at, files, WHOLE_COMPONENT, &|file| {
                                has_cycles(plan.share_of(file))
                            });
                        }
                    } else {
                        link_files(at, all[at as usize].files, WHOLE_COMPONENT, &|_| true);
                    }
                    finished += 1;
                    plan.set_published(at);
                    let is_ready =
                        |&&it: &&u32| waits_for[it as usize].fetch_sub(1, Ordering::AcqRel) == 1;
                    let importers = importers_of(at as usize).iter();
                    now_ready.extend(importers.filter(is_ready).map(|&it| priority(it)));
                }
                queue = shared.lock();
                queue.ready.extend(now_ready);
                queue.finished += finished;
                if queue.finished == all.len() {
                    has_tasks.notify_all();
                }
                // This thread pops one of them itself.
                for _ in 0..queue.ready.len().saturating_sub(1).min(queue.asleep) {
                    has_tasks.notify_one();
                }
            }
            drop(queue);
            loop {
                let symbol_decls = decls.lock().pop();
                let Some(symbol_decls) = symbol_decls else {
                    break;
                };
                self.memo.decls.insert_all(&symbol_decls);
            }
        });
        let mut left_over = std::mem::take(&mut *left_over.lock());
        left_over.shared_sort_unstable_by_key(|it| (it.0, it.1));
        let mut found = found.lock();
        let mut publish = |mut resolved: Resolved<'s>| {
            let links = resolved.module_links.iter();
            found.0.extend(links.filter(is_nested).map(|it| *it.0));
            found.1.append(&mut resolved.failed_lookups);
            self.publish(resolved);
        };
        left_over.into_iter().for_each(|it| publish(it.2));
        publish(self.resolve_files(unordered, None, WHOLE_COMPONENT));
    }

    /// Runs one task of the link step. First it computes the links of every alias of `files`, file
    /// by file in symbol order, because the order determines where a cycle is entered. Then, with
    /// nothing in progress, it computes everything else.
    fn resolve_files(
        &self,
        files: &[FileId],
        scope: Option<(&LinkPlan<'s>, u32)>,
        share: u32,
    ) -> Resolved<'s> {
        let mut resolver = AliasResolver::new(self, Some(Resolved::default()));
        resolver.scope = scope;
        resolver.extent = LinkExtent::Share(share);
        let resolved = self.resolve_files_with(resolver, files);
        resolved.expect("only `LinkExtent::Alone` gives up")
    }

    /// `resolve_files`. Returns `None` if `resolver` gives up.
    fn resolve_files_with(
        &self,
        resolver: AliasResolver<'_, 's>,
        files: &[FileId],
    ) -> Option<Resolved<'s>> {
        let arena = resolver.arena();
        let symbols = |&file: &FileId| {
            let symbols = self.bound(file).symbols.iter();
            (0u32..).zip(symbols).map(move |(id, symbol)| {
                let id = SymbolId(id);
                (Sym { file, id }, symbol)
            })
        };
        // Most symbols don't need linking. These are the ones that do.
        let mut linked: Vec<Sym> = Vec::new();
        // Nothing is checked at these, so a cycle isn't entered there.
        let mut unchecked: Vec<Sym> = Vec::new();
        for (sym, symbol) in files.iter().flat_map(symbols) {
            let kinds = SymFlags::ALIAS | SymFlags::MODULE | SymFlags::MERGED;
            if symbol.flags.intersects(kinds) || symbol.decls.len() > 1 {
                linked.push(sym);
            }
            if !symbol.flags.contains(SymFlags::ALIAS) {
                continue;
            }
            if self.skips_type_checking(sym.file) {
                unchecked.push(sym);
                continue;
            }
            // This is where the walk reaches an `ExportAssignment`, which declares one of these names.
            if symbol.name == known::default || symbol.name == known::export_equals {
                for &decl in symbol.decls {
                    if let Decl::ExportExpr(stmt) = decl {
                        resolver.check_export_assignment(sym.file, stmt);
                    }
                }
            }
            resolver.alias_links(sym);
        }
        for sym in unchecked {
            resolver.alias_links(sym);
        }
        if resolver.has_given_up() {
            return None;
        }
        let mut decls = Vec::new();
        let mut decl_buffer = Vec::new();
        for &sym in &linked {
            let symbol = self.symbol(sym);
            if symbol.flags.contains(SymFlags::ALIAS) {
                resolver.symbol_flags(sym);
            }
            if symbol.flags.intersects(SymFlags::MODULE) {
                resolver.with_module_links(sym, |_| ());
            }
            let has_several = symbol.flags.contains(SymFlags::MERGED) || symbol.decls.len() > 1;
            if has_several && self.canonical(sym) == sym {
                decl_buffer.clear();
                self.collect_decls(sym, &mut decl_buffer);
                decls.push((sym, slice_in(&decl_buffer, arena)));
            }
        }
        if resolver.has_given_up() {
            return None;
        }
        let has_cycles = resolver.cycles.get() > 0;
        let mut resolved = resolver
            .buffer
            .map(|it| it.into_inner())
            .unwrap_or_default();
        resolved.decls = decls;
        resolved.has_cycles = has_cycles;
        // Other threads wait for the one that publishes, and the tables are indexed by symbol. So the entries for the
        // symbols of `files` come first, in symbol order. A task has one entry per key, so the order doesn't matter
        // otherwise.
        let (alias_links, symbol_flags) = (&mut resolved.alias_links, &mut resolved.symbol_flags);
        resolved.alias_links_in_order.reserve(alias_links.len());
        resolved.symbol_flags_in_order.reserve(symbol_flags.len());
        for sym in &linked {
            if let Some(entry) = alias_links.remove_entry(sym) {
                resolved.alias_links_in_order.push(entry);
            }
            if let Some(entry) = symbol_flags.remove_entry(sym) {
                resolved.symbol_flags_in_order.push(entry);
            }
        }
        resolved.alias_links_in_order.extend(alias_links.drain());
        resolved.symbol_flags_in_order.extend(symbol_flags.drain());
        Some(resolved)
    }

    /// Tries to link `file` without waiting for any other. It computes for itself what other files haven't published
    /// yet.
    ///
    /// Links depend on the order of the queries only if their computation meets something that's in progress, or records
    /// what is. Then this gives up and leaves the file to its component. So what it publishes is what the component
    /// would, and leads into no cycle that the component could enter elsewhere without this file. It also gives up before
    /// it has repeated more work of other files than the size of this one warrants: every loop over a table of another file
    /// has to ask `Resolve::may_work` first, or n files that import one barrel of n files take n² steps.
    ///
    /// Which files it gives up on depends on timing, and so does how deep the recursion gets before it reaches published
    /// links. That shows only in whether a chain of many thousands of aliases ends in `Circularity::OutOfStack`.
    fn link_alone(&self, file: FileId, plan: &LinkPlan<'s>, decls: &DeclsToPublish<'s>) {
        const STEPS_FOR_ANY_FILE: usize = 64;
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut buffer = Resolved::default();
        if bound.extent != BindExtent::Unbound {
            let aliases = hir.imports.len() + hir.import_specs.len() + hir.export_specs.len();
            buffer.alias_links.reserve(aliases);
            buffer.symbol_flags.reserve(aliases);
        }
        let mut resolver = AliasResolver::new(self, Some(buffer));
        resolver.scope = Some((plan, u32::MAX));
        let steps = STEPS_FOR_ANY_FILE + bound.symbols.len() + 4 * bound.export_stars.len();
        // Any alias may have to go through the patterns to find its module.
        let for_patterns = self.ambient_patterns.len() / ENTRIES_PER_STEP;
        let steps = steps.saturating_sub(for_patterns).max(1);
        resolver.extent = LinkExtent::Alone(Alone {
            file,
            steps_left: steps.into(),
        });
        let Some(mut resolved) = self.resolve_files_with(resolver, &[file]) else {
            return;
        };
        // `publish_own` would return these.
        let has_no_task = |sym: Sym, kind| sym.file != file && !self.flags(sym).intersects(kind);
        if (resolved.alias_links_in_order.iter()).any(|it| has_no_task(it.0, SymFlags::ALIAS))
            || (resolved.module_links.iter())
                .any(|it| has_no_task(*it.0, SymFlags::MODULE) || is_nested(&it))
        {
            return;
        }
        if !resolved.decls.is_empty() {
            decls.lock().push(std::mem::take(&mut resolved.decls));
        }
        let component = plan.component_of(file);
        self.publish_own(resolved, plan, component, &|it| it == file, &mut Vec::new());
        plan.is_linked_alone[file.idx()].store(true, Ordering::Release);
    }

    /// Publishes the results of the task for component `own` for the symbols of its files. Adds the modules among them
    /// that are `is_nested` to `nested`. Returns its results for symbols of other files that are neither aliases nor
    /// modules, if there are any.
    fn publish_own(
        &self,
        resolved: Resolved<'s>,
        plan: &LinkPlan,
        own: u32,
        is_in_share: &dyn Fn(FileId) -> bool,
        nested: &mut Vec<Sym>,
    ) -> Option<Resolved<'s>> {
        let is_own = |sym: Sym| plan.component_of(sym.file) == own && is_in_share(sym.file);
        let mut rest = Resolved::default();
        let mut alias_links = resolved.alias_links_in_order;
        let of_others = alias_links.extract_if(.., |it| !is_own(it.0));
        rest.alias_links_in_order
            .extend(of_others.filter(|it| !self.flags(it.0).contains(SymFlags::ALIAS)));
        self.alias_symbol_links.insert_all(&alias_links);
        // Every key here is an alias, so none of them belongs in `rest`.
        for (sym, flags) in resolved.symbol_flags_in_order {
            if is_own(sym) {
                let known = RawWord(flags.bits() | FLAGS_KNOWN);
                self.memo.symbol_flags.insert(sym, known);
            }
        }
        for (module, links) in resolved.module_links {
            if is_own(module) {
                if is_nested(&(&module, &links)) {
                    nested.push(module);
                }
                self.memo.module_links.insert_ref(module, links);
            } else if !self.flags(module).intersects(SymFlags::MODULE) {
                rest.module_links.insert(module, links);
            }
        }
        let is_empty = rest.alias_links_in_order.is_empty() && rest.module_links.is_empty();
        (!is_empty).then_some(rest)
    }

    /// Publishes everything in `resolved`. Only called at a barrier, on one thread.
    fn publish(&self, resolved: Resolved<'s>) {
        for (sym, links) in resolved.alias_links_in_order {
            self.alias_symbol_links.insert_ref(sym, links);
        }
        for (sym, flags) in resolved.symbol_flags_in_order {
            let known = RawWord(flags.bits() | FLAGS_KNOWN);
            self.memo.symbol_flags.insert(sym, known);
        }
        for (module, links) in resolved.module_links {
            self.memo.module_links.insert_ref(module, links);
        }
        for (sym, decls) in resolved.decls {
            self.memo.decls.insert_ref(sym, decls);
        }
    }

    /// The `FailedLookup`s for the identifier `e` of `file`.
    pub fn failed_lookups_of(&self, file: FileId, e: ExprId) -> &'s [FailedLookup<'s>] {
        let all = match self.trees(file).late_links.failed_lookups {
            [] => self.failed_lookups,
            of_file => of_file,
        };
        let from = all.partition_point(|it| (it.file, it.identifier) < (file, e));
        let count = all[from..].partition_point(|it| (it.file, it.identifier) == (file, e));
        &all[from..from + count]
    }

    /// `means(sym, meaning)`, if no alias has to be resolved for it.
    #[inline]
    fn has_meaning_by_own_flags(&self, sym: Sym, meaning: SymFlags) -> Option<bool> {
        if meaning.is_empty() {
            return Some(false);
        }
        let flags = self.flags(sym);
        if flags.intersects(meaning) {
            return Some(true);
        }
        (!flags.contains(SymFlags::ALIAS)).then_some(false)
    }

    /// See `Resolve::means`.
    #[inline]
    pub fn means(&self, sym: Sym, meaning: SymFlags) -> bool {
        match self.has_meaning_by_own_flags(sym, meaning) {
            Some(known) => known,
            None => resolve!(self, resolver => resolver.alias_means(sym, meaning)),
        }
    }

    /// `symbol_flags(sym)`, if no alias has to be resolved for it.
    #[inline]
    fn stored_symbol_flags(&self, sym: Sym) -> Option<SymFlags> {
        let flags = self.flags(sym);
        if !flags.contains(SymFlags::ALIAS) {
            return Some(flags);
        }
        let stored = self.memo.symbol_flags.raw(sym);
        (stored != 0).then(|| SymFlags::from_bits_retain(stored & !FLAGS_KNOWN))
    }

    /// See `Resolve::symbol_flags`.
    #[inline]
    pub fn symbol_flags(&self, sym: Sym) -> SymFlags {
        match self.stored_symbol_flags(sym) {
            Some(stored) => stored,
            None => resolve!(self, resolver => resolver.symbol_flags_of_alias(sym)),
        }
    }

    /// `resolve_alias(sym)`, if no alias has to be resolved for it.
    #[inline]
    fn stored_alias_target(&self, sym: Sym) -> Option<Option<Sym>> {
        if !self.flags(sym).contains(SymFlags::ALIAS) {
            return Some(Some(sym));
        }
        Some(self.stored_alias_links(sym)?.alias_target)
    }

    #[inline]
    fn stored_alias_links(&self, alias: Sym) -> Option<&AliasSymbolLinks> {
        let links = self.alias_symbol_links.get_ref(&alias);
        links.or_else(|| Some(&self.late_alias(alias)?.links))
    }

    /// See `Resolve::resolve_alias`.
    #[inline]
    pub fn resolve_alias(&self, sym: Sym) -> Option<Sym> {
        match self.stored_alias_target(sym) {
            Some(stored) => stored,
            None => resolve!(self, resolver => resolver.alias_links(sym).alias_target),
        }
    }

    /// `canHaveSyntheticDefault`: see `Resolve::synthetic_default`.
    pub fn synthetic_default(&self, usage: impl Usage, module: Sym) -> Option<Sym> {
        resolve!(self, resolver => resolver.synthetic_default(usage, module))
    }

    /// `resolveEntityName`, `dontResolveAlias`. `reports_errors`: `!ignoreErrors`.
    #[inline]
    pub fn resolve_entity_with(
        &self,
        file: FileId,
        scope: ScopeId,
        names: &[Atom],
        meaning: SymFlags,
        reports_errors: bool,
        symbols: &mut dyn EntityNameLookup,
    ) -> Option<Sym> {
        resolve!(self, resolver => {
            resolver.resolve_entity_with(file, scope, names, meaning, reports_errors, symbols)
        })
    }

    pub fn resolve_alias_as(&self, sym: Sym, meaning: SymFlags) -> Option<Sym> {
        let flags = self.flags(sym);
        if flags.intersects(meaning) || !flags.contains(SymFlags::ALIAS) {
            return Some(sym);
        }
        resolve!(self, resolver => resolver.resolve_alias_as(sym, meaning))
    }

    /// The loop at the end of `resolveEntityName`: the first symbol on the alias chain from `sym`
    /// that has `meaning` itself; the end of the chain if none has.
    pub fn resolve_alias_as_with(
        &self,
        mut sym: Sym,
        meaning: SymFlags,
        symbols: &mut dyn EntityNameLookup,
    ) -> Option<Sym> {
        for _ in 0..32 {
            let flags = self.flags(sym);
            if flags.intersects(meaning) || !flags.contains(SymFlags::ALIAS) {
                return Some(sym);
            }
            let next = symbols.resolve_alias(sym)?;
            if next == sym {
                return None;
            }
            sym = next;
        }
        None
    }

    /// False if no module of the program has `ModuleSymbolLinks::asks_for_types`.
    pub fn may_resolve_exports_by_types(&self) -> bool {
        self.resolves_exports_by_types.load(Ordering::Relaxed)
    }

    /// `moduleSymbolLinks.Get(module)`, filled in by `getExportsOfModule`.
    pub fn module_links(&self, module: Sym) -> &ModuleSymbolLinks<'s> {
        debug_assert!(self.phase == Phase::Linked);
        let links = self.memo.module_links.get_ref(&module);
        let links = links
            .or_else(|| self.late_module_links(module))
            .or_else(|| {
                let cloned = self.module_of_clone(module)?;
                self.memo.module_links.get_ref(&cloned)
            });
        // `link` stores them for every symbol that has a flag of `SymFlags::MODULE`, or for the module that it clones.
        debug_assert!(links.is_some() || !self.flags(module).intersects(SymFlags::MODULE));
        links.unwrap_or(&self.no_module_links)
    }

    /// `getExportsOfModule`
    pub fn exports_of_module(&self, module: Sym) -> &[(Atom, Sym)] {
        &self.module_links(module).resolved_exports
    }

    /// The entries of `getExportsOfModule(module)` that aren't their own merged symbol.
    /// `exports_of_module` has the merged symbol instead.
    pub fn unmerged_exports_of_module(&self, module: Sym) -> &[(Atom, Sym)] {
        self.module_links(module).unmerged_exports
    }

    /// `symbol.Exports[InternalSymbolNameExportStar].Declarations`
    pub(crate) fn export_stars_of(&self, symbol: Sym) -> SmallVec<[(FileId, StmtId); 4]> {
        let mut stars = SmallVec::new();
        for &part in self.parts(symbol).iter() {
            for star in self.bound(part.file).export_stars.iter() {
                if star.0 == part.id {
                    stars.push((part.file, star.1));
                }
            }
        }
        stars
    }

    fn has_export_stars(&self, symbol: Sym) -> bool {
        self.parts(symbol).iter().any(|part| {
            let mut file_export_stars = self.bound(part.file).export_stars.iter();
            file_export_stars.any(|star| star.0 == part.id)
        })
    }

    pub fn is_type_only_star_export(&self, module: Sym, name: Atom) -> bool {
        self.type_only_export_star(module, name).is_some()
    }

    /// The end of the alias chain from `sym`: a symbol that isn't an alias at all, merged. tsgo has no such function,
    /// because its callers want a specific meaning, which `resolve_alias_as` handles.
    #[inline]
    pub fn resolve_alias_if_needed(&self, sym: Sym) -> Option<Sym> {
        let target = self.resolve_alias_as(sym, SymFlags::empty())?;
        // `mergeSymbol` needs `resolveSymbol(target)`.
        Some(if self.phase != Phase::Loaded {
            self.canonical(target)
        } else {
            target
        })
    }

    /// `getTypeOnlyAliasDeclarationEx(symbol, SymbolFlagsValue)`
    pub fn type_only_alias_declaration_ex(&self, mut symbol: Sym) -> Option<TypeOnlyDeclaration> {
        for _ in 0..32 {
            let flags = self.flags(symbol);
            if !flags.contains(SymFlags::ALIAS) || flags.intersects(SymFlags::VALUE) {
                return None;
            }
            let links = self.alias_links(symbol);
            if links.type_only_declaration.is_some() {
                return links.type_only_declaration;
            }
            symbol = links.alias_target?;
        }
        None
    }

    /// The record of `symbol`, if it was synthesized for an alias.
    fn transient_symbol(&self, symbol: Sym) -> Option<TransientSymbol> {
        if !self.flags(symbol).contains(SymFlags::TRANSIENT) {
            return None;
        }
        let mut created = self.trees(symbol.file).transient_symbols.iter();
        created.find(|created| created.symbol == symbol.id).copied()
    }

    fn transient_symbol_of_alias(&self, alias: Sym, kind: TransientKind) -> Option<Sym> {
        let mut created = self.trees(alias.file).transient_symbols.iter();
        let created = created.find(|created| created.alias == alias.id && created.kind == kind)?;
        Some(Sym {
            file: alias.file,
            id: created.symbol,
        })
    }

    /// The result of `resolveESModuleSymbol` for the alias of an `import * as ns`, if it isn't the
    /// module symbol itself.
    pub fn module_clone(&self, originating_import: Sym) -> Option<Sym> {
        self.transient_symbol_of_alias(originating_import, TransientKind::ModuleClone)
    }

    /// The result of `combineValueAndTypeSymbols` for `alias`, if the `export =` value has a
    /// property of that name.
    pub fn combined_symbol(&self, alias: Sym) -> Option<Sym> {
        self.transient_symbol_of_alias(alias, TransientKind::Combined)
    }

    /// True if `alias`, or an alias on the chain to its target, has a `combined_symbol`. In that
    /// case only types tell what `resolveAlias` and `getSymbolFlags` return for it.
    pub fn has_symbol_to_combine(&self, mut alias: Sym) -> bool {
        let mut links_followed = 0;
        while self.has_symbols_to_combine.load(Ordering::Relaxed)
            && links_followed < 32
            && self.flags(alias).contains(SymFlags::ALIAS)
        {
            if self.combined_symbol(alias).is_some() {
                return true;
            }
            let next = if self.phase == Phase::Linked {
                let links = self.stored_alias_links(alias);
                links.and_then(|links| links.immediate_target)
            } else {
                self.alias_target(alias)
            };
            let Some(next) = next else {
                return false;
            };
            alias = next;
            links_followed += 1;
        }
        false
    }

    /// `exportTypeLinks.target` of a symbol that `cloneTypeAsModuleType` created.
    pub fn target_of_module_clone(&self, symbol: Sym) -> Option<Sym> {
        let created = self.transient_symbol(symbol)?;
        (created.kind == TransientKind::ModuleClone).then_some(created.target)
    }

    /// The alias that `symbol` was synthesized for. For a module clone it is `exportTypeLinks.originatingImport`.
    pub fn alias_of_transient_symbol(&self, symbol: Sym) -> Option<(Sym, TransientKind)> {
        let created = self.transient_symbol(symbol)?;
        let alias = Sym {
            file: symbol.file,
            id: created.alias,
        };
        Some((alias, created.kind))
    }

    /// The module that `clone` was created from, unless something was merged into the clone. `getExportsOfModule` does
    /// the same for both. Every `import * as ns` has a clone: a table for each would take imports x exports.
    fn module_of_clone(&self, clone: Sym) -> Option<Sym> {
        if !self.flags(clone).contains(SymFlags::TRANSIENT)
            || self.merged_exports.contains_key(&clone)
            || self.merged_parts.contains_key(&clone)
        {
            return None;
        }
        self.target_of_module_clone(clone)
    }

    /// The symbol whose table is used as `Exports` of `sym`. `maps.Clone(symbol.Exports)`: a clone
    /// that nothing was merged into has the same entries as its original.
    fn holder_of_exports(&self, sym: Sym) -> Sym {
        if self.flags(sym).contains(SymFlags::TRANSIENT)
            && !self.merged_exports.contains_key(&sym)
            && let Some(target) = self.target_of_module_clone(sym)
        {
            return target;
        }
        sym
    }

    /// `IsNonLocalAlias(sym, Value | Type | Namespace)`: an alias and nothing else, or an alias
    /// merged with an assignment declaration.
    pub fn is_non_local_alias(&self, sym: Sym) -> bool {
        let flags = self.flags(sym);
        flags.contains(SymFlags::ALIAS)
            && (!flags.intersects(SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE)
                || flags.contains(SymFlags::ASSIGNMENT))
    }

    /// `IsTypeOnlyImportOrExportDeclaration`
    pub fn is_type_only_import_or_export_declaration(&self, file: FileId, decl: Decl) -> bool {
        let hir = self.hir(file);
        // What a rewrite has loaded and kept for its types was written as an import of values: `Import::loaded_as`.
        let is_type_only =
            |import: ImportId| hir[import].type_only && hir[import].loaded_as.is_none();
        match decl {
            Decl::ImportDefault(import) | Decl::ImportNamespace(import) => is_type_only(import),
            Decl::ImportSpec(s) => hir[s].type_only || is_type_only(hir[s].import),
            Decl::ImportEquals(import) => hir[import].flags.contains(Flags::TYPE_ONLY),
            Decl::ExportSpec(s) => hir[s].type_only || hir[hir[s].export].type_only,
            Decl::ExportStarAs(statement) => matches!(
                hir[statement].kind,
                StmtKind::ExportStar {
                    type_only: true,
                    ..
                }
            ),
            _ => false,
        }
    }

    /// `markSymbolOfAliasDeclarationIfTypeOnly` for the declaration `decl` in `file` of `sym`.
    fn mark_symbol_of_alias_declaration_if_type_only(
        &self,
        (sym, file, decl): (Sym, FileId, Decl),
        export_star_declaration: Option<(FileId, StmtId)>,
        type_only: &mut Option<TypeOnlyDeclaration>,
    ) {
        if type_only.is_some() {
            return;
        }
        *type_only = if self.is_type_only_import_or_export_declaration(file, decl) {
            Some(TypeOnlyDeclaration::Alias(sym, file, decl))
        } else {
            export_star_declaration.map(|(of, star)| TypeOnlyDeclaration::ExportStar(of, star))
        };
    }

    /// `resolveExternalModuleSymbol(module, dontResolveAlias)`: `module`, or its `export =` symbol,
    /// unresolved.
    fn external_module_symbol(&self, module: Sym) -> Sym {
        self.export(module, known::export_equals).unwrap_or(module)
    }

    /// `IsAliasSymbolDeclaration`
    pub fn is_alias_symbol_declaration(&self, file: FileId, decl: Decl) -> bool {
        match decl {
            Decl::ImportDefault(_)
            | Decl::ImportNamespace(_)
            | Decl::ImportSpec(_)
            | Decl::ImportEquals(_)
            | Decl::ExportSpec(_)
            | Decl::ExportStarAs(_)
            | Decl::UmdGlobal(_)
            | Decl::Require(_) => true,
            _ => {
                let hir = self.hir(file);
                alias_like_expression(hir, decl).is_some_and(|e| expression_is_alias(hir, e))
            }
        }
    }

    /// `getDeclarationOfAliasSymbol`: the last alias declaration of `sym`, in whichever file it is.
    /// `Symbol::decls` also lists the declarations `declareSymbolEx` rejected, which aren't
    /// declarations of the symbol. An import excludes every other alias (`AliasExcludes`), so an
    /// import that follows an alias declaration was rejected.
    pub fn declaration_of_alias_symbol(&self, sym: Sym) -> Option<(FileId, Decl)> {
        let decls = self.decls_of(sym);
        if let [(file, decl)] = decls[..] {
            let is_alias = self.is_alias_symbol_declaration(file, decl);
            return is_alias.then_some((file, decl));
        }
        (0..decls.len()).rev().find_map(|i| {
            let (file, decl) = decls[i];
            if !self.is_alias_symbol_declaration(file, decl) {
                return None;
            }
            let is_import = matches!(
                decl,
                Decl::ImportDefault(_)
                    | Decl::ImportNamespace(_)
                    | Decl::ImportSpec(_)
                    | Decl::ImportEquals(_)
                    | Decl::Require(_)
            );
            let is_rejected = is_import
                && decls[..i].iter().any(|&(other, earlier)| {
                    other == file && self.is_alias_symbol_declaration(other, earlier)
                });
            (!is_rejected).then_some((file, decl))
        })
    }

    /// `isShorthandAmbientModuleSymbol`: true if `ValueDeclaration`, which is the first of several
    /// module declarations, is `declare module "m";`.
    pub fn is_shorthand_ambient_module_symbol(&self, module: Sym) -> bool {
        matches!(
            self.decls_of(module).first(),
            Some(&(file, Decl::Module(id))) if !self.hir(file)[id].has_body
        )
    }

    /// `isModuleWrapperSymbol`: true if the first declaration of `symbol` is a file or a module declaration. A class
    /// or a function is one if a namespace that it merges with is declared before it.
    pub fn is_module_wrapper_symbol(&self, symbol: Sym) -> bool {
        matches!(
            self.decls_of(symbol).first(),
            Some((_, Decl::File | Decl::Module(_)))
        )
    }
}

impl<'a, 's> AliasResolver<'a, 's> {
    fn new(files: &'a Files<'s>, buffer: Option<Resolved<'s>>) -> AliasResolver<'a, 's> {
        AliasResolver {
            files,
            in_flight: Default::default(),
            out_of_stack: Default::default(),
            cycles: Default::default(),
            buffer: buffer.map(std::cell::RefCell::new),
            arena: Default::default(),
            members_resolved: Default::default(),
            resolved_symbols: Default::default(),
            scope: None,
            extent: LinkExtent::Share(WHOLE_COMPONENT),
        }
    }

    fn alone(&self) -> Option<&Alone> {
        match &self.extent {
            LinkExtent::Alone(alone) => Some(alone),
            LinkExtent::Share(_) => None,
        }
    }

    /// See `LinkPlan::may_read`. Always true without a `scope`.
    #[inline]
    fn may_read(&self, file: FileId) -> bool {
        self.scope.is_none_or(|(plan, own)| match &self.extent {
            LinkExtent::Alone(alone) => file == alone.file || plan.is_linked_alone(file),
            LinkExtent::Share(share) => plan.may_read(own, *share, file),
        })
    }

    /// Call where a result can depend on what else is in progress.
    fn note_dependence_on_order(&self) {
        if let Some(alone) = self.alone() {
            alone.steps_left.set(0);
        }
    }

    /// The module whose links are the links of `module`: see `ModuleSymbolLinks::is_shared_by_clones`.
    fn links_holder(&self, module: Sym) -> Sym {
        match self.module_of_clone(module) {
            Some(cloned) if self.with_module_links(cloned, |it| it.is_shared_by_clones) => cloned,
            _ => module,
        }
    }
}

impl<'s> Resolve<'s> for AliasResolver<'_, 's> {
    fn arena(&self) -> &'s Arena {
        self.arena.get_or_init(|| self.files.thread_arena())
    }

    fn symbol_flags(&self, sym: Sym) -> SymFlags {
        let flags = self.flags(sym);
        if !flags.contains(SymFlags::ALIAS) {
            return flags;
        }
        // The merge doesn't store any symbol flags, so only `may_read` matters here.
        let stored = match self.may_read(sym.file) {
            true => self.stored_symbol_flags(sym),
            false => None,
        };
        stored.unwrap_or_else(|| self.symbol_flags_of_alias(sym))
    }

    fn resolve_alias(&self, sym: Sym) -> Option<Sym> {
        match self.flags(sym).contains(SymFlags::ALIAS) {
            true => self.alias_links(sym).alias_target,
            false => Some(sym),
        }
    }

    fn alias_links(&self, sym: Sym) -> AliasSymbolLinks {
        let is_at_merge = || match self.scope {
            Some((plan, _)) => plan.aliases_at_merge.contains(&sym),
            // `Files::link_leaf`
            None if self.phase == Phase::Linked => {
                let mut at_merge = self.circular_at_merge.iter().chain(&self.resolved_at_merge);
                at_merge.any(|it| it.0 == sym)
            }
            None => true,
        };
        // A cycle of aliases can include a link that isn't an import, so it can span several components. Each
        // component's task walks the cycle itself: an alias is circular if it's in progress when the cycle closes.
        if (self.may_read(sym.file) || is_at_merge())
            && let Some(known) = self.alias_symbol_links.get_ref(&sym)
            && (known.circularity.is_none() || is_at_merge())
        {
            return *known;
        }
        if let Some(buffer) = &self.buffer
            && let Some(&known) = buffer.borrow().alias_links.get(&sym)
        {
            return known;
        }
        if !self.may_work(sym.file, 1) || !self.may_scan_decls(sym.file, sym) {
            return AliasSymbolLinks::default();
        }
        // `pushTypeResolution`: a read of an alias in progress forms a cycle with every alias
        // pushed since.
        let is_pushed = {
            let mut in_flight = self.in_flight.borrow_mut();
            let start = in_flight.place_of(sym);
            if let Some(start) = start {
                in_flight.note_cycle_from(start);
            }
            let is_pushed = start.is_none() && bun_core::StackCheck::init().is_safe_to_recurse();
            if is_pushed {
                in_flight.push(sym);
            } else if start.is_none() {
                self.out_of_stack.set(in_flight.len());
            }
            is_pushed
        };
        if !is_pushed {
            self.cycles.set(self.cycles.get() + 1);
            self.note_dependence_on_order();
            return AliasSymbolLinks::default();
        }
        let mut links = AliasSymbolLinks::default();
        if let Some((file, decl)) = self.declaration_of_alias_symbol(sym) {
            let type_only = &mut links.type_only_declaration;
            let member = self.external_module_member_of(file, decl);
            let target = self.target_of_alias_declaration(sym, file, decl, member, type_only);
            let merged = target.map(|target| self.canonical(target));
            // `getExternalModuleMember` returns the symbol as stored in the table of the module, and
            // `getTargetOfNamespaceExportDeclaration` the symbol of the file. `resolveEntityName`
            // and `resolveExternalModuleName` end with `getMergedSymbol`.
            let is_as_in_table = member.is_some() || matches!(decl, Decl::UmdGlobal(_));
            links.immediate_target = if is_as_in_table && self.phase == Phase::Loaded {
                target
            } else {
                merged
            };
            links.alias_target = match links.immediate_target {
                Some(target) if self.is_non_local_alias(target) => {
                    self.resolve_indirection_alias(target, type_only)
                }
                _ if is_as_in_table => target,
                target => target,
            };
        }
        // `popTypeResolution`
        let is_in_cycle = self.in_flight.borrow_mut().pop();
        let left = self.in_flight.borrow().len();
        if left < self.out_of_stack.get() {
            self.out_of_stack.set(left);
            links.circularity = Some(Circularity::OutOfStack);
        } else if is_in_cycle {
            links.circularity = Some(Circularity::Cycle);
        }
        if links.circularity.is_some() {
            links.alias_target = None;
        }
        match &self.buffer {
            Some(buffer) => *buffer.borrow_mut().alias_links.entry(sym).or_insert(links),
            None => self.alias_symbol_links.insert(sym, links),
        }
    }

    fn symbol_flags_of_alias(&self, sym: Sym) -> SymFlags {
        if let Some(buffer) = &self.buffer
            && let Some(&known) = buffer.borrow().symbol_flags.get(&sym)
        {
            return known;
        }
        let cycles = self.cycles.get();
        let flags = self.symbol_flags_ex(sym, ExcludedMeanings::None);
        // The flags of an alias in progress aren't its final flags.
        if self.cycles.get() == cycles {
            match &self.buffer {
                Some(buffer) => {
                    buffer.borrow_mut().symbol_flags.insert(sym, flags);
                }
                None => {
                    let known = RawWord(flags.bits() | FLAGS_KNOWN);
                    self.memo.symbol_flags.insert(sym, known);
                }
            }
        }
        flags
    }

    fn published_module_links(&self, module: Sym) -> Option<&ModuleSymbolLinks<'s>> {
        let (plan, own) = self.scope?;
        if plan.component_of(module.file) == own || !self.may_read(module.file) {
            return None;
        }
        self.memo.module_links.get_ref(&module)
    }

    fn with_module_links<R>(
        &self,
        module: Sym,
        read: impl FnOnce(&ModuleSymbolLinks<'s>) -> R,
    ) -> R {
        let module = self.links_holder(module);
        let is_at_merge = |(plan, _): (&LinkPlan, u32)| plan.modules_at_merge.contains(&module);
        if (self.may_read(module.file) || self.scope.is_some_and(is_at_merge))
            && let Some(published) = self.memo.module_links.get_ref(&module)
        {
            return read(published);
        }
        if let Some(buffer) = &self.buffer
            && let Some(own) = buffer.borrow().module_links.get(&module)
        {
            return read(own);
        }
        // It can re-enter here for the same module. The first finished result wins, as in the
        // tables.
        let links = self.exports_of_module_worker(module);
        match &self.buffer {
            Some(buffer) => read(
                buffer
                    .borrow_mut()
                    .module_links
                    .entry(module)
                    .or_insert(links),
            ),
            None => read(self.memo.module_links.insert_ref(module, links)),
        }
    }

    fn set_members_resolved(&self, symbol: Sym) -> bool {
        let mut members_resolved = self.members_resolved.borrow_mut();
        let Some(&is_finished) = members_resolved.get(&symbol) else {
            members_resolved.insert(symbol, false);
            return true;
        };
        if !is_finished {
            self.note_dependence_on_order();
        }
        false
    }

    fn finish_members(&self, symbol: Sym) {
        self.members_resolved.borrow_mut().insert(symbol, true);
    }

    fn may_work(&self, file: FileId, steps: usize) -> bool {
        if let Some(alone) = self.alone().filter(|alone| alone.file != file) {
            alone.steps_left.update(|left| left.saturating_sub(steps));
        }
        !self.has_given_up()
    }

    fn may_scan_decls(&self, file: FileId, symbol: Sym) -> bool {
        if self.alone().is_none_or(|alone| alone.file == file) {
            return true;
        }
        let parts = self.parts(symbol);
        self.may_scan(file, parts.len())
            && (parts.iter()).all(|&part| self.may_scan(file, self.symbol(part).decls.len()))
    }

    fn has_given_up(&self) -> bool {
        self.alone()
            .is_some_and(|alone| alone.steps_left.get() == 0)
    }

    fn is_alias_in_progress(&self, sym: Sym) -> bool {
        self.note_dependence_on_order();
        self.in_flight.borrow().place_of(sym).is_some()
    }

    fn has_resolved_symbol(&self, file: FileId, e: ExprId) -> bool {
        self.resolved_symbols.borrow().contains(&(file, e))
    }

    fn set_resolved_symbol(&self, file: FileId, e: ExprId) {
        self.resolved_symbols.borrow_mut().insert((file, e));
    }

    /// Only the link step records them.
    fn note_failed_lookup(&self, file: FileId, e: ExprId) {
        self.note_dependence_on_order();
        if let Some(buffer) = &self.buffer {
            let in_flight = self.in_flight.borrow();
            let in_progress: SmallVec<[Sym; 4]> = in_flight.aliases().iter().copied().collect();
            buffer.borrow_mut().failed_lookups.push(FailedLookup {
                file,
                identifier: e,
                aliases_in_progress: slice_in(&in_progress, self.arena()),
            });
        }
    }
}

/// Defines the methods of `Files` that resolve aliases. Each forwards to the `Resolve` method of the same name.
macro_rules! resolutions {
    ($($visibility:vis fn $name:ident($($argument:ident: $type:ty),*) -> $result:ty;)*) => {
        impl Files<'_> {
            $(
                #[doc = concat!("See `Resolve::", stringify!($name), "`.")]
                #[inline(never)]
                $visibility fn $name(&self, $($argument: $type),*) -> $result {
                    resolve!(self, resolver => resolver.$name($($argument),*))
                }
            )*
        }
    };
}

resolutions! {
    pub fn symbol_flags_ex(symbol: Sym, excluded: ExcludedMeanings) -> SymFlags;
    pub fn may_be_property_of_export_equals(sym: Sym) -> bool;
    fn is_named_import_from_export_equals(sym: Sym) -> bool;
    fn exports_a_value(module: Sym) -> bool;
    pub fn resolve_name(file: FileId, scope: ScopeId, name: Atom, meaning: SymFlags) -> Option<Sym>;
    pub fn resolve(
        file: FileId,
        scope: ScopeId,
        name: Atom,
        meaning: SymFlags,
        reports_errors: bool
    ) -> Result<Option<Sym>, (u32, MemberId)>;
    pub fn module_value(module: Sym) -> Sym;
    pub fn module_exports_export(symbol: Sym) -> Option<Sym>;
    pub fn module_export(module: Sym, name: Atom) -> Option<Sym>;
    pub fn resolve_symbol(symbol: Sym) -> Option<Sym>;
    pub fn type_only_export_star(module: Sym, name: Atom) -> Option<(FileId, StmtId)>;
    pub fn resolve_entity(
        file: FileId,
        scope: ScopeId,
        names: &[Atom],
        meaning: SymFlags
    ) -> Option<Sym>;
    pub fn namespace_member(container: Sym, name: Atom) -> Option<Sym>;

    pub fn alias_links(sym: Sym) -> AliasSymbolLinks;
    pub fn alias_target(sym: Sym) -> Option<Sym>;
}
