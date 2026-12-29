//! The [`Resolver`] state machine: import-path resolution against the on-disk
//! filesystem, `node_modules` tree, `tsconfig.json` paths, package `exports`,
//! `browser` maps, and the standalone (compiled) module graph. Holds the
//! `Resolver` struct and its impl,
//! plus the local helper shims (`bun_paths` value-dispatch joins,
//! `bun_sys` dir-open wrappers, `FdExt`) and threadlocal scratch buffers.

use crate::node_error::Refusal;
use crate::{is_package_path, is_package_path_not_absolute};

use core::cell::{OnceCell, UnsafeCell};
use core::ptr::NonNull;
use core::sync::atomic::{AtomicUsize, Ordering};
use std::io::Write as _;
use std::sync::Arc;

// ── Cross-crate type surface ──────────────────────────────────────────────
// Higher-tier symbols are reached through lower-tier crates:
//   • install value types + AutoInstaller trait — bun_install_types (MOVE_DOWN)
//   • HardcodedModule alias table              — bun_resolve_builtins
//   • StandaloneModuleGraph                    — trait below; impl in bun_standalone_graph
//   • perf / crash_handler                     — real bun_perf / bun_crash_handler
use ::bun_install_types::resolver_hooks as Install;
use ::bun_install_types::resolver_hooks::{AutoInstaller, Resolution};
use ::bun_semver as Semver;

// LAYERING: `PackageManager.initWithRuntime` lives in
// `bun_install`, which depends on this crate. It and `Dependency.parse` are defined
// in `bun_install::auto_installer` and resolved at link time.
bun_core::declare_linked! {
    /// SAFETY: impl reborrows `&mut *env`, which
    /// must point at process-lifetime Transpiler-owned storage; the
    /// returned `NonNull` names the `'static` `PackageManager` singleton.
    /// The manager stores `log`; only the calling thread may access that field.
    /// Errs when the one-time init fails (e.g. the top-level directory is
    /// unreadable) or auto-install is off; the failure is sticky across calls.
    unsafe fn __bun_resolver_init_package_manager(
        log: &'static bun_ast::Log,
        bun_install: Option<&bun_options_types::schema::api::BunInstall>,
        env: NonNull<bun_dotenv::Loader>,
        prefer_offline: bool,
        importer_dir: &[u8],
    ) -> crate::CrateResult<NonNull<dyn AutoInstaller>>;

    /// `Dependency.parse` with no `PackageManager`, which it only uses to record `npm:` aliases.
    fn __bun_resolver_parse_dependency(
        name: Semver::String,
        name_hash: Install::PackageNameHash,
        version: &[u8],
        sliced: &Semver::SlicedString,
        log: Option<&bun_ast::Log>,
    ) -> Option<Dependency::Version>;
}
use crate::cache::Set as CacheSet;
use crate::compiled_program::{LoadKind, PackageLookup};
use ::bun_resolve_builtins::node_builtins::NODE_BUILTIN_PATTERNS;
use ::bun_resolve_builtins::{Alias as HardcodedAlias, Cfg as HardcodedAliasCfg};

/// `Dependency` namespace as the body spells it (`Dependency::Version` /
/// `Dependency::Behavior`). Re-exports the canonical `bun_install_types` items.
pub mod Dependency {
    pub use ::bun_install_types::resolver_hooks::{
        Behavior, Dependency, DependencyVersion as Version, DependencyVersionTag,
    };
    pub mod version {
        pub use ::bun_install_types::resolver_hooks::DependencyVersionTag as Tag;
    }
}

mod strings {
    pub(super) use bun_core::strings::*;

    pub(super) fn path_contains_node_modules_folder(path: &[u8]) -> bool {
        contains(path, bun_paths::NODE_MODULES_NEEDLE)
    }
}
// bun_sys shim — adds the `std.fs`-shaped dir-open surface the resolver names
// (`openDirAbsoluteZ`) on top of the real `::bun_sys` crate.
// `open` / `open_dir_for_iteration` / `OpenDirOptions` /
// `iterate_dir` are now provided by the `pub use ::bun_sys::*` glob.
mod bun_sys {
    pub(super) use ::bun_sys::*;

    /// `open(path, O_DIRECTORY|O_RDONLY|O_CLOEXEC[|O_NOFOLLOW])`.
    /// `opts.iterate` is a no-op on POSIX (just an open mode hint).
    #[cfg(not(windows))]
    pub(super) fn open_dir_absolute_z(
        path: &::bun_core::ZStr,
        opts: OpenDirOptions,
    ) -> crate::CrateResult<Fd> {
        #[cfg(unix)]
        let nofollow = if opts.no_follow { libc::O_NOFOLLOW } else { 0 };
        #[cfg(not(unix))]
        let nofollow = {
            let _ = opts;
            0
        };
        ::bun_sys::open(path, O::DIRECTORY | O::CLOEXEC | O::RDONLY | nofollow, 0)
            .map_err(Into::into)
    }
    // `iterate_dir` / `dir_iterator::WrappedIterator` are real ports in
    // `::bun_sys::dir_iterator` (POSIX getdents / Windows NtQueryDirectoryFile)
    // and reach this module via the `pub use ::bun_sys::*` glob above.
}

/// Lets the resolver body spell `::bun_sys::close` as `fd.close()`.
trait FdExt: Sized {
    fn close(self);
}
impl FdExt for ::bun_sys::Fd {
    #[inline]
    fn close(self) {
        let _ = ::bun_sys::close(self);
    }
}
trait FdZero {
    const ZERO: ::bun_sys::Fd;
}
impl FdZero for ::bun_sys::Fd {
    const ZERO: ::bun_sys::Fd = ::bun_sys::Fd::INVALID;
}

use ::bun_ast::import_record as ast;
use ::bun_core::{FeatureFlags, Generation, StackCheck, UnwrapOrOom as _};
use bun_ast::Msg;
use bun_collections::BoundedArray;
use bun_dotenv::env_loader as DotEnv;
use bun_paths::portable::from_portable_rooted;
use bun_paths::{MAX_PATH_BYTES, PathBuffer, SEP, SEP_STR, StackPath};
use bun_perf::system_timer::Timer;
use bun_sys::Fd as FD;
use bun_threading::Mutex;
use std::borrow::Cow;

use crate::browser_map::{BrowserPathKind, Remapped, path_as_spelled_in_scope};
use crate::esm_failure::EsmFailure;
use crate::fs as Fs;
use crate::node_fallbacks as NodeFallbackModules;
use crate::package_json::{ESModule, Package, PackageJSON};
use crate::tsconfig_json::{StatedJsx, TSConfigJSON};

pub use crate::data_url::DataURL;
pub use crate::dir_info as DirInfo;
pub use crate::dir_info::DirInfoRef;
pub use ::bun_options_types::global_cache::GlobalCache;

// Sibling resolver modules. They retain the same item names so cross-references
// inside `impl Resolver` resolve unchanged.
use crate::options;
use crate::result::{
    DebugLogs, DirEntryResolveQueueItem, ExternalKind, FlushMode, HasDebugLogs, Indented,
    LoadResult, MatchResult, MatchStatus, PathPair, Result, ResultFlags, ResultUnion,
};
use crate::standalone_module_graph::StandaloneModuleGraph;
use bun_alloc as allocators;
use bun_core::scoped::SetForScope;
// `bun.resolver.SideEffects` — same type as `Result.primary_side_effects_data`
// (re-exported from `bun_ast`; see `result.rs`).
use bun_ast::SideEffects;

/// Leaks `pkg`: the DirInfo cache holds it for the life of the process.
fn intern_package_json(pkg: PackageJSON) -> &'static PackageJSON {
    let pkg = Box::leak(Box::new(pkg));
    bun_core::asan::ignore_object(core::ptr::from_ref(pkg).cast());
    pkg
}

// `bun_core::declare_scope!` emits the per-scope `static ScopedLogger`; the
// `debuglog!` macro forwards to the real `bun_core::scoped_log!` so debug builds
// emit and release builds dead-strip (PORTING.md §Logging).
//
bun_core::define_scoped_log!(debuglog, Resolver, hidden);

// Used by `bustDirCache`. Same `Resolver` tag as `debuglog` above (so
// `BUN_DEBUG_Resolver` controls both) but visible by default. `declare_scope!`
// derives the tag from the static's ident, so this one is hand-declared to
// keep the printed tag identical.
#[allow(non_upper_case_globals)]
static ResolverDev: bun_core::output::ScopedLogger =
    bun_core::output::ScopedLogger::new("Resolver", bun_core::output::Visibility::Visible);

// NOTE: `Path` in the body is the `'static`-interned variant (paths borrow
// DirnameStore/FilenameStore). Alias here so the ~80 bare-`Path` use sites
// resolve without a per-site lifetime annotation.
type Path = crate::fs::Path<'static>;

/// A temporary threadlocal buffer with a lifetime more than the current
/// function call.
///
/// These used to be individual `threadlocal var x: bun.PathBuffer = undefined`
/// declarations. On Windows each `PathBuffer` is 96 KB (vs 4 KB on POSIX) and
/// PE/COFF has no TLS-BSS, so 25 of them here cost ~2.5 MB of raw zeros in
/// bun.exe and in every thread's TLS block. Grouping them behind a lazily
/// allocated pointer brings that down to 8 bytes. See `bun.ThreadlocalBuffers`.
///
/// Experimenting with making this one struct instead of a bunch of different
/// threadlocal vars yielded no performance improvement on macOS when bundling
/// 10 copies of Three.js. Potentially revisit after https://github.com/oven-sh/bun/issues/2716
pub struct Bufs {
    pub(crate) extension_path: StackPath<MAX_PATH_BYTES>,
    pub(crate) tsconfig_match_full_buf: AbsPath,
    pub(crate) tsconfig_match_full_buf3: PathBuffer,

    pub(crate) esm_absolute_package_path: AbsPath,
    pub(crate) esm_absolute_package_path_joined: AbsPath,

    // NOTE: `DirEntryResolveQueueItem` holds
    // `&'static [u8]` fields, so a zeroed bit-pattern is UB. Use
    // `MaybeUninit` and `assume_init_ref` at the (linear write-then-read)
    // use site in `dir_info_cached_miss`.
    pub(crate) dir_entry_paths_to_resolve: [core::mem::MaybeUninit<DirEntryResolveQueueItem>; 256],
    pub(crate) open_dirs: [FD; 256],
    pub(crate) resolve_without_remapping: AbsPath,
    pub(crate) index: AbsPath,
    pub(crate) dir_info_uncached_filename: AbsPath,
    pub(crate) dir_info_uncached_path: PathBuffer,
    pub(crate) relative_abs_path: AbsPath,
    pub(crate) load_as_file_or_directory_via_tsconfig_base_path: AbsPath,
    pub(crate) node_modules_check: AbsPath,
    pub(crate) field_abs_path: AbsPath,
    pub(crate) tsconfig_path_abs: AbsPath,
    pub(crate) remap_path: AbsPath,
    pub(crate) load_as_file: StackPath<MAX_PATH_BYTES>,

    #[cfg(windows)]
    pub(crate) win32_normalized_dir_info_cache: StackPath<MAX_PATH_BYTES>,
}
// The `bufs!()` macro hands out `&mut` to a
// single field. This relies on the caller never holding two `bufs!()` borrows
// simultaneously across the same field.
thread_local! {
    static BUFS: OnceCell<Box<UnsafeCell<Bufs>>> = const { OnceCell::new() };
}

#[inline(always)]
fn bufs_storage_get() -> *mut Bufs {
    BUFS.with(|bufs| bufs.get_or_init(bufs_storage_init).get())
}

fn bufs_storage_init() -> Box<UnsafeCell<Bufs>> {
    // SAFETY: every field of `Bufs` is a byte/integer array (`PathBuffer` =
    // `[u8; N]`, `[FD; 256]` where `Fd` is a `#[repr(transparent)]`
    // integer newtype with no niche), `[MaybeUninit<_>; 256]` or a `Zeroable` path, so the
    // all-zero bit-pattern is a valid `Bufs`. `new_zeroed` (not `new_uninit`)
    // because integers must be initialized: a never-written `[u8; N]` is UB
    // even though every bit pattern is a valid `u8`. Runs once per thread;
    // `alloc_zeroed` of ~100 KiB is usually fresh OS-zeroed pages.
    unsafe { Box::new_zeroed().assume_init() }
}

/// `bufs(.field)` → `bufs!(field)` returns `&mut <field type>`.
/// // SAFETY: callers must not alias the same field; threadlocal so no cross-thread races.
macro_rules! bufs {
    ($field:ident) => {
        // SAFETY: threadlocal storage; callers must not alias the same field within one call frame.
        unsafe { &mut (*bufs_storage_get()).$field }
    };
}

/// `MAX_PATH_BYTES` and a NUL: a file is looked up in its directory's listing, so the path need not fit a syscall.
type AbsPath = StackPath<{ MAX_PATH_BYTES + 1 }>;

/// `x/` is not tried with an extension. On Windows that takes `x\`.
fn ends_with_sep(parts: &[&[u8]]) -> bool {
    let last = parts.iter().rfind(|part| !part.is_empty());
    last.is_some_and(|last| last.ends_with(&[SEP]))
}

/// `Path::resolve`, but `x/` (`x\` on Windows) keeps its separator if only empty parts follow.
pub fn resolve_keeping_sep(parts: &[&[u8]]) -> bun_paths::Path {
    let mut path = bun_paths::Path::resolve(parts);
    if ends_with_sep(parts) {
        path.push_trailing_sep();
    }
    path
}

/// [`resolve_keeping_sep`] against the working directory.
fn abs_path_in<'b>(path: &'b mut AbsPath, parts: &[&[u8]]) -> Option<&'b mut AbsPath> {
    path.clear();
    if !bun_paths::is_fully_qualified(parts.first()?) {
        path.set(bun_core::top_level_dir()).ok()?;
    }
    path.resolve_in_place(parts).ok()?;
    if ends_with_sep(parts) {
        path.push_trailing_sep().ok()?;
    }
    Some(path)
}

fn with_suffix_in<'b>(
    path: &'b mut StackPath<MAX_PATH_BYTES>,
    name: &[u8],
    suffix: &[u8],
) -> Option<&'b [u8]> {
    path.set(name).ok()?;
    path.extend_from_slice(suffix).ok()?;
    Some(path)
}

/// The path that `specifier` spells. As in Node, `import` takes a URL, where `\` is `/` after the name of the package, and `require` takes a path.
pub fn path_of_specifier(specifier: &[u8], kind: ast::ImportKind) -> Cow<'_, [u8]> {
    if kind.is_common_js() || kind.is_entry_point() {
        return Cow::Borrowed(specifier);
    }
    let names_package =
        || Package::parse_name(specifier).is_some_and(|name| !strings::contains_char(name, b'\\'));
    match from_portable_rooted(specifier) {
        Cow::Owned(path)
            if kind.is_from_css() || specifier.starts_with(b"..\\") || names_package() =>
        {
            Cow::Owned(path)
        }
        _ => Cow::Borrowed(specifier),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum WrittenIn {
    Code,
    BrowserField,
    ImportsField,
}

/// A package path, as it is looked for in one directory after the other.
struct PackageQuery<'a> {
    esm: Option<Package<'a>>,
    /// See [`path_in_node_modules`].
    as_path: &'a [u8],
    kind: ast::ImportKind,
    global_cache: GlobalCache,
    written_in: WrittenIn,
}

/// What follows `node_modules/`. `a\b` is no package, so this is the only way to it.
pub(crate) fn path_in_node_modules(
    specifier: &[u8],
    kind: ast::ImportKind,
    written_in: WrittenIn,
) -> Cow<'_, [u8]> {
    match written_in != WrittenIn::Code || !(kind.is_common_js() || kind.is_entry_point()) {
        true => from_portable_rooted(specifier),
        false => Cow::Borrowed(specifier),
    }
}

/// TypeScript reads `\` as `/` in what it appends to `baseUrl` and `paths`. An entry point is not its to read.
fn path_for_tsconfig(text: &[u8], as_written: bool) -> Cow<'_, [u8]> {
    if cfg!(windows) || as_written {
        return Cow::Borrowed(text);
    }
    strings::replace_char(text, b'\\', b'/')
}

// This is a global so even if multiple resolvers are created, the mutex will still work
static RESOLVER_MUTEX: Mutex = Mutex::new();

static BIN_FOLDERS: bun_threading::Guarded<BoundedArray<&'static [u8], 128>> =
    bun_threading::Guarded::new(BoundedArray::new());

/// <https://nodejs.org/api/modules.html#loading-from-the-global-folders>, without `NODE_PATH`.
pub fn global_folders() -> impl Iterator<Item = Vec<u8>> {
    let home = bun_core::env_var::HOME
        .get()
        .filter(|_| bun_core::env_var::node_trusts_environment());
    let exe = bun_core::self_exe_path()
        .ok()
        .and_then(|it| bun_paths::dirname(it.as_bytes()));
    let lib = if cfg!(windows) {
        "lib/node"
    } else {
        "../lib/node"
    };
    [
        (home, ".node_modules"),
        (home, ".node_libraries"),
        (exe, lib),
    ]
    .into_iter()
    // All three depend on how the caller started the process.
    .filter(|_| bun_core::env_var::is_trusted())
    .filter_map(|(base, folder)| {
        let base = base.filter(|it| bun_paths::is_absolute(it))?;
        let path: bun_paths::Path = bun_paths::Path::resolve(&[base, folder.as_bytes()]);
        Some(path.to_vec())
    })
}

fn has_global_paths() -> bool {
    bun_core::node_module_flags::GLOBAL_SEARCH_PATHS.load(core::sync::atomic::Ordering::Relaxed)
}

fn node_path_folders(node_path: &[u8]) -> impl Iterator<Item = std::borrow::Cow<'_, [u8]>> {
    strings::tokenize(node_path, if cfg!(windows) { b";" } else { b":" })
        .map(|path| bun_sys::typed_spelling(bun_core::top_level_dir(), path, from_portable_rooted))
}

pub struct Resolver<'a> {
    pub opts: options::BundleOptions,
    pub log: &'a bun_ast::Log,
    // allocator dropped — global mimalloc
    /// NOTE: saved/restored across nested resolves.
    /// Stored as a `Copy` enum tag (no self-reference) and resolved on demand
    /// via [`Self::extension_order`] / [`options::BundleOptions::ext_order_slice`].
    pub(crate) extension_order: options::ExtOrder,
    pub(crate) timer: Timer,

    pub care_about_bin_folder: bool,
    pub care_about_scripts: bool,
    /// Fill in what package.json and tsconfig.json say of the resolved file? The runtime only reads the path.
    pub care_about_path_attributes: bool,

    /// Read the "browser" field in package.json files?
    /// For Bun's runtime, we don't.
    pub(crate) care_about_browser_field: bool,

    pub debug_logs: Option<DebugLogs>,
    pub elapsed: u64, // tracing

    pub watcher: Option<Arc<bun_watcher::Watcher>>,

    pub caches: CacheSet,
    pub generation: Generation,

    /// Auto-install backend. `bun_install::PackageManager` implements
    /// [`AutoInstaller`]; the resolver only sees the trait object so it stays
    /// below `bun_install` in the dep graph. `None` until the auto-install
    /// path is first reached: [`get_package_manager`] then initializes the
    /// singleton through the link-time `__bun_resolver_init_package_manager`
    /// factory and caches the pointer here. A failed init (e.g. unreadable
    /// top-level directory) is returned as an error and leaves this `None`.
    pub package_manager: Option<NonNull<dyn AutoInstaller>>,
    /// Stored by the package manager on creation. `None` except in the VM of the CLI thread.
    pub package_manager_log: Option<&'static bun_ast::Log>,
    /// Read by the package manager on creation.
    pub install: Option<Box<bun_options_types::schema::api::BunInstall>>,
    // Stored as `NonNull` (not `&'a Loader`) because the same allocation is
    // mutably reborrowed via `Transpiler.env: *mut Loader` after this field is
    // set (e.g. bake/production/mod.rs assigns this then calls `configure_defines()`
    // → `run_env_loader()` which takes `&mut *self.env`). Holding a live
    // `&Loader` across that `&mut Loader` would be aliased-&mut UB; a raw
    // pointer carries no aliasing guarantee.
    pub env_loader: Option<NonNull<DotEnv::Loader>>,
    pub store_fd: bool,

    pub standalone_module_graph: Option<&'static dyn StandaloneModuleGraph>,
    /// `Resolver::pass_over_outfile`
    pub(crate) outfile_of_build: Option<&'static [u8]>,

    // These are sets that represent various conditions for the "exports" field
    // in package.json.
    // esm_conditions_default: bun.StringHashMap(bool),
    // esm_conditions_import: bun.StringHashMap(bool),
    // esm_conditions_require: bun.StringHashMap(bool),

    // A special filtered import order for CSS "@import" imports.
    //
    // The "resolve extensions" setting determines the order of implicit
    // extensions to try when resolving imports with the extension omitted.
    // Sometimes people create a JavaScript/TypeScript file and a CSS file with
    // the same name when they create a component. At a high level, users expect
    // implicit extensions to resolve to the JS file when being imported from JS
    // and to resolve to the CSS file when being imported from CSS.
    //
    // Different bundlers handle this in different ways. Parcel handles this by
    // having the resolver prefer the same extension as the importing file in
    // front of the configured "resolve extensions" order. Webpack's "css-loader"
    // plugin just explicitly configures a special "resolve extensions" order
    // consisting of only ".css" for CSS files.
    //
    // It's unclear what behavior is best here. What we currently do is to create
    // a special filtered version of the configured "resolve extensions" order
    // for CSS files that filters out any extension that has been explicitly
    // configured with a non-CSS loader. This still gives users control over the
    // order but avoids the scenario where we match an import in a CSS file to a
    // JavaScript-related file. It's probably not perfect with plugins in the
    // picture but it's better than some alternatives and probably pretty good.
    // atImportExtensionOrder []string

    // This mutex serves two purposes. First of all, it guards access to "dirCache"
    // which is potentially mutated during path resolution. But this mutex is also
    // necessary for performance. The "React admin" benchmark mysteriously runs
    // twice as fast when this mutex is locked around the whole resolve operation
    // instead of around individual accesses to "dirCache". For some reason,
    // reducing parallelism in the resolver helps the rest of the bundler go
    // faster. I'm not sure why this is but please don't change this unless you
    // do a lot of testing with various benchmarks and there aren't any regressions.
    pub(crate) mutex: &'static Mutex,

    /// This cache maps a directory path to information about that directory and
    /// all parent directories. When interacting with this structure, make sure
    /// to validate your keys with `Resolver.assertValidCacheKey`
    pub(crate) dir_cache: &'static DirInfo::HashMap,

    /// This is set to false for the runtime. The runtime should choose "main"
    /// over "module" in package.json
    pub prefer_module_field: bool,
    /// Resolves what this process runs, not what it builds.
    pub is_for_runtime: bool,
    /// The entry points of `Bun.build()` are not the main module of the process that calls it.
    pub ignores_preserve_symlinks_main: bool,

    /// This is an array of paths to resolve against. Used for passing an
    /// object '{ paths: string[] }' to `require` and `resolve`; This field
    /// is overwritten while the resolution happens.
    ///
    /// When this is null, it is as if it is set to `&.{ path.dirname(referrer) }`.
    pub custom_dir_paths: Option<&'a [bun_core::String]>,

    /// The importer is a file that the executable loaded from disk, so files on disk take precedence over compiled ones.
    pub resolves_for_code_from_disk: bool,
    /// During `Module._findPath()`, whose caller lists the folders.
    pub skips_global_folders: bool,

    /// Folders of packages that such importers requested by name: second instances of compiled packages.
    packages_of_code_from_disk: Vec<Box<[u8]>>,

    /// What the executable was searched for and doesn't contain, which stays the same while it runs.
    packages_not_in_executable: bun_collections::StringHashMap<PackageLookup>,

    /// What the folders were like when `note_folder_version` was last called for them.
    folder_versions: bun_collections::StringHashMap<FolderVersion>,

    /// See `note_stated_jsx`.
    pub stated_jsx: StatedJsx,

    /// Why "exports" or "imports" led to no file: the first time since this was last `None`.
    pub esm_failure: Option<EsmFailure>,

    pub findings: crate::node_error::Findings,

    pub(crate) failed_to_read_package_json: bool,
}

static DIR_CACHE_BUST_COUNT: AtomicUsize = AtomicUsize::new(0);

/// Differs once an entry was added to a folder or removed from it.
#[derive(Copy, Clone, PartialEq, Eq)]
struct FolderVersion {
    device: u64,
    inode: u64,
    changed: (i64, i64),
}

impl FolderVersion {
    /// `None` also if the folder has just changed: its next change could have the same time.
    fn read(path: &[u8]) -> Option<Self> {
        /// More than the resolution of the times that are trusted.
        const SETTLING_TIME: std::time::Duration = std::time::Duration::from_secs(3);
        let path = bun_core::ZBox::from_bytes(path);
        #[cfg(windows)]
        let stat = bun_sys::windows::stat_with_exact_times(&path)?;
        #[cfg(not(windows))]
        let stat = bun_sys::stat(&path).ok()?;
        #[cfg(not(windows))]
        if !bun_sys::has_exact_times(&path) {
            return None;
        }
        let stat = bun_sys::PosixStat::init(&stat);
        let changed = stat.ctime();
        let settled_at = std::time::Duration::from_secs(u64::try_from(changed.sec).ok()?)
            .saturating_add(SETTLING_TIME);
        let now = std::time::UNIX_EPOCH.elapsed().ok()?;
        (settled_at < now).then_some(Self {
            device: stat.dev,
            inode: stat.ino,
            changed: (changed.sec, changed.nsec),
        })
    }
}

/// The key in `packages_not_in_executable`. A program may require an optional package again and again.
fn key_of_missed_package(source_dir: &[u8], import_path: &[u8], kind: ast::ImportKind) -> Vec<u8> {
    let length = import_path.len().to_ne_bytes();
    [&[kind as u8][..], &length, import_path, source_dir].concat()
}

impl HasDebugLogs for Resolver<'_> {
    fn debug_logs(&mut self) -> Option<&mut DebugLogs> {
        self.debug_logs.as_mut()
    }
}

/// The module of `CompiledProgram::entry_point_from_working_directory`.
pub fn entry_point_from_working_directory(
    graph: &'static dyn StandaloneModuleGraph,
    specifier: &[u8],
) -> Option<&'static [u8]> {
    let public_root = graph.base_public_path_with_default_suffix();
    let program = graph.compiled_program()?;
    let entry_point = program.entry_point_from_working_directory(public_root, specifier)?;
    Some(entry_point.module_path)
}

impl<'a> Resolver<'a> {
    /// Per-worker constructor — replaces the bundler's prior bitwise
    /// copy-from-`from` for the resolver
    /// portion. Every `Copy` / raw-pointer field is copied from `from`; the
    /// `watcher` is cloned, and the per-worker `caches` (which drop the
    /// `Json` cache's `MimallocArena`) and `debug_logs`/`timer` are freshly
    /// constructed so nothing the parent owns is aliased into the worker.
    ///
    /// `opts` and `log` are supplied by the caller (the worker projects a
    /// fresh `BundleOptions` subset and arena-allocates its own `Log`).
    pub fn for_worker(
        from: &Resolver<'a>,
        log: &'a bun_ast::Log,
        mut opts: options::BundleOptions,
    ) -> Resolver<'a> {
        opts.tsconfig_override_json
            .clone_from(&from.opts.tsconfig_override_json);
        Resolver {
            opts,
            log,
            // The thread of `from` writes this field while it resolves.
            extension_order: options::ExtOrder::DefaultDefault,
            timer: Timer::start(),
            care_about_bin_folder: from.care_about_bin_folder,
            care_about_scripts: from.care_about_scripts,
            care_about_path_attributes: from.care_about_path_attributes,
            care_about_browser_field: from.care_about_browser_field,
            // `DebugLogs` owns Vecs — per-worker fresh.
            debug_logs: None,
            elapsed: 0,
            watcher: from.watcher.clone(),
            caches: CacheSet::init(),
            generation: from.generation,
            package_manager: from.package_manager,
            package_manager_log: None,
            install: None,
            env_loader: from.env_loader,
            store_fd: from.store_fd,
            standalone_module_graph: from.standalone_module_graph,
            outfile_of_build: from.outfile_of_build,
            mutex: from.mutex,
            dir_cache: from.dir_cache,
            prefer_module_field: from.prefer_module_field,
            is_for_runtime: from.is_for_runtime,
            ignores_preserve_symlinks_main: from.ignores_preserve_symlinks_main,
            // Transient per-resolve scratch (only set for `require(..., {paths})`);
            // never carried across worker init.
            custom_dir_paths: None,
            resolves_for_code_from_disk: false,
            skips_global_folders: false,
            packages_of_code_from_disk: Vec::new(),
            packages_not_in_executable: bun_collections::StringHashMap::new(),
            folder_versions: bun_collections::StringHashMap::new(),
            stated_jsx: from.stated_jsx,
            esm_failure: None,
            findings: Default::default(),
            failed_to_read_package_json: false,
        }
    }

    #[inline(always)]
    pub(crate) fn fs(&self) -> &'static Fs::FileSystem {
        Fs::FileSystem::get()
    }

    #[inline(always)]
    pub(crate) fn rfs(&self) -> &'static Fs::file_system::RealFS {
        &self.fs().fs
    }

    /// Lazily initializing
    /// `PackageManager.initWithRuntime` here directly would
    /// be a `bun_resolver → bun_install` cycle, so the lazy init is
    /// dispatched through [`__bun_resolver_init_package_manager`], a factory that performs
    /// `HTTPThread.init` + `PackageManager.initWithRuntime` and returns the
    /// process-static singleton as a `dyn AutoInstaller`. Reached from
    /// the auto-install path (`load_node_modules` global-cache block) when
    /// [`use_package_manager`] is `true`. Errs (without caching, but sticky
    /// inside the factory) when the one-time init fails, e.g. the top-level
    /// directory was deleted or is unreadable — callers surface that as a
    /// resolve failure rather than panicking.
    pub fn get_package_manager(&mut self) -> crate::CrateResult<*mut dyn AutoInstaller> {
        let top_level_dir = self.fs().top_level_dir();
        self.get_package_manager_for(top_level_dir)
    }

    /// The package manager is created once per process, by the first call. It uses the registries,
    /// credentials and lockfile of the project of `importer_dir`, the importing file's directory.
    fn get_package_manager_for(
        &mut self,
        importer_dir: &[u8],
    ) -> crate::CrateResult<*mut dyn AutoInstaller> {
        if let Some(pm) = self.package_manager {
            return Ok(pm.as_ptr());
        }
        let log = self.package_manager_log.ok_or(crate::Error::Unusable)?;
        let env: NonNull<DotEnv::Loader> = self
            .env_loader
            .expect("Resolver.env_loader must be set before auto-install");
        // SAFETY: `env` points at process-lifetime storage (Transpiler-owned). The returned pointer
        // names the `PackageManager` singleton (`'static`). `log` is this thread's.
        let pm: NonNull<dyn AutoInstaller> = unsafe {
            bun_removable_features::call_removable!(
                Install,
                Abort,
                __bun_resolver_init_package_manager,
                log,
                self.install.as_deref(),
                env,
                self.opts.install_preference
                    == bun_options_types::offline_mode::OfflineMode::Offline,
                importer_dir,
            )
        }?;
        self.package_manager = Some(pm);
        Ok(pm.as_ptr())
    }

    /// Safe accessor for the optional [`AutoInstaller`] back-reference.
    ///
    /// Single `unsafe` deref site for the `package_manager:
    /// Option<NonNull<dyn AutoInstaller>>` field. The pointee is the
    /// process-static `PackageManager` singleton (set via
    /// [`get_package_manager`](Self::get_package_manager) /
    /// `__bun_resolver_init_package_manager`), so it strictly outlives the
    /// resolver. `&mut self` ensures the returned `&mut dyn AutoInstaller` is
    /// the only live reference for its lifetime.
    #[inline]
    pub(crate) fn auto_installer(&mut self) -> Option<&mut dyn AutoInstaller> {
        // SAFETY: BACKREF — `package_manager` names the bun_install-owned
        // singleton, live for the resolver's lifetime once installed; `&mut
        // self` ⇒ exclusive access to the only Rust handle.
        self.package_manager.map(|mut pm| unsafe { pm.as_mut() })
    }

    /// The project's package.json is parsed before the first bare import creates the manager.
    pub(crate) fn parse_dependency(
        &mut self,
        name: Semver::String,
        name_hash: Install::PackageNameHash,
        version: &[u8],
        sliced: &Semver::SlicedString,
        log: Option<&bun_ast::Log>,
        // The package manager only records the `npm:` aliases of the project's own package.json
        // files. An alias that an installed package declares applies to that package alone.
        is_project: bool,
    ) -> Option<Dependency::Version> {
        match self.auto_installer().filter(|_| is_project) {
            Some(pm) => pm.parse_dependency(name, Some(name_hash), version, sliced, log),
            // `bun run --filter` (Tools) calls this too: the parser is removed only with both.
            None if bun_removable_features::is_removed(
                bun_removable_features::Feature::Install,
            ) =>
            {
                bun_removable_features::call_removable!(
                    Tools,
                    Abort,
                    __bun_resolver_parse_dependency,
                    name,
                    name_hash,
                    version,
                    sliced,
                    log,
                )
            }
            None => bun_removable_features::call_removable!(
                Install,
                Abort,
                __bun_resolver_parse_dependency,
                name,
                name_hash,
                version,
                sliced,
                log,
            ),
        }
    }

    /// Safe read-only accessor for the optional `DotEnv::Loader` back-reference.
    ///
    /// Single `unsafe` deref site for the `env_loader: Option<NonNull<_>>`
    /// field. The pointee is the Transpiler-owned loader (set from
    /// `transpiler.env`) and strictly outlives the resolver. Only called once
    /// resolution has begun (after `run_env_loader()`), so no `&mut Loader` is
    /// live concurrently — see the field comment for why this is *not* stored
    /// as `Option<&'a Loader>`.
    #[inline]
    pub(crate) fn env_loader(&self) -> Option<&'a DotEnv::Loader> {
        // SAFETY: BACKREF — `env_loader` names the Transpiler-owned
        // `DotEnv::Loader`, live for the resolver's lifetime `'a`; resolution
        // never mutates the env, so no `&mut Loader` overlaps this shared
        // borrow. Returned as `&'a` (not tied to `&self`) so callers may keep
        // the env borrow across `&mut self` resolver calls.
        self.env_loader.map(|p| unsafe { p.as_ref() })
    }

    #[inline]
    pub(crate) fn use_package_manager(&self) -> bool {
        // TODO: make this configurable. the rationale for disabling
        // auto-install in standalone mode is that such executable must either:
        //
        // - bundle the dependency itself. dynamic `require`/`import` could be
        //   changed to bundle potential dependencies specified in package.json
        //
        // - want to load the user's node_modules, which is what currently happens.
        //
        // auto install, as of writing, is also quite buggy and untested, it always
        // installs the latest version regardless of a user's package.json or specifier.
        // in addition to being not fully stable, it is completely unexpected to invoke
        // a package manager after bundling an executable. if enough people run into
        // this, we could implement point 1
        if self.standalone_module_graph.is_some()
            || bun_removable_features::is_removed(bun_removable_features::Feature::Install)
            || !bun_core::env_var::is_trusted()
        {
            return false;
        }

        self.opts.global_cache.is_enabled()
    }

    pub fn init1(log: &'a bun_ast::Log, opts: options::BundleOptions) -> Self {
        // resolver_Mutex_loaded check elided; static is const-inited in Rust.

        let care_about_browser_field = opts.target == options::Target::Browser;
        Resolver {
            // allocator dropped
            dir_cache: DirInfo::hash_map_instance(),
            mutex: &RESOLVER_MUTEX,
            caches: CacheSet::init(),
            opts,
            timer: Timer::start(),
            log,
            extension_order: options::ExtOrder::DefaultDefault,
            care_about_browser_field,
            care_about_bin_folder: false,
            care_about_scripts: false,
            care_about_path_attributes: true,
            debug_logs: None,
            elapsed: 0,
            watcher: None,
            generation: 0,
            package_manager: None,
            package_manager_log: None,
            install: None,
            env_loader: None,
            store_fd: false,
            standalone_module_graph: None,
            outfile_of_build: None,
            prefer_module_field: true,
            is_for_runtime: false,
            ignores_preserve_symlinks_main: false,
            custom_dir_paths: None,
            resolves_for_code_from_disk: false,
            skips_global_folders: false,
            packages_of_code_from_disk: Vec::new(),
            packages_not_in_executable: bun_collections::StringHashMap::new(),
            folder_versions: bun_collections::StringHashMap::new(),
            stated_jsx: StatedJsx::default(),
            esm_failure: None,
            findings: Default::default(),
            failed_to_read_package_json: false,
        }
    }

    pub(crate) fn is_external_pattern(&self, import_path: &[u8]) -> bool {
        if self.opts.packages == options::Packages::External && is_package_path(import_path) {
            return true;
        }
        self.opts.external.matches_pattern(import_path)
    }

    /// Resolves `import_path` via the enclosing tsconfig's `paths`. Returns
    /// the `MatchResult` iff a key matches AND the mapped target exists on
    /// disk. Used to let path-aliased local files win over `packages=external`
    /// without breaking catch-all `"*"` paths entries that only cover ambient
    /// type stubs.
    pub(crate) fn resolve_via_tsconfig_paths(
        &mut self,
        source_dir: &[u8],
        import_path: &[u8],
        kind: ast::ImportKind,
        out: &mut MatchResult,
    ) -> MatchStatus {
        if source_dir.is_empty() {
            return MatchStatus::NotFound;
        }
        if !bun_paths::is_absolute(source_dir) {
            return MatchStatus::NotFound;
        }
        let Some(dir_info) = self.dir_info_cached(source_dir).ok().flatten() else {
            return MatchStatus::NotFound;
        };
        match self.match_paths_of_dir(dir_info, import_path, kind, out) {
            Some(_) => MatchStatus::Success,
            None => MatchStatus::NotFound,
        }
    }

    /// The tsconfig whose `paths` led to `out`.
    fn match_paths_of_dir(
        &mut self,
        dir_info: DirInfoRef,
        import_path: &[u8],
        kind: ast::ImportKind,
        out: &mut MatchResult,
    ) -> Option<TSConfigRef> {
        for dir in [self.real_dir_of_preserved_link(dir_info), Some(dir_info)] {
            if let Some(tsconfig) = dir.and_then(|dir| self.enclosing_tsconfig_json(dir))
                && tsconfig.paths.count() > 0
                && self
                    .match_tsconfig_paths(&tsconfig, import_path, kind, kind.is_entry_point(), out)
                    .is_success()
            {
                self.keep_behind_preserved_link(dir_info, out);
                return Some(tsconfig);
            }
        }
        None
    }

    /// The tsconfig.json of a linked package, and the files that it extends, are where the package really is.
    pub(crate) fn real_dir_of_preserved_link(&mut self, dir: DirInfoRef) -> Option<DirInfoRef> {
        if !self.opts.preserve_symlinks_in_results || dir.abs_real_path.is_empty() {
            return None;
        }
        self.read_dir_info_ignore_error(dir.abs_real_path)
    }

    /// A relative import from `dir` finds the same file through the link, and the two have to be one module.
    #[optimize(size)]
    fn keep_behind_preserved_link(&mut self, dir: DirInfoRef, found: &mut MatchResult) {
        if !self.opts.preserve_symlinks_in_results {
            return;
        }
        for path in found.path_pair.iter_mut() {
            if let Some(linked) = path_through_link(dir, path.text)
                && let Some(file) = self.load_as_file(&linked, self.extension_order)
            {
                *path = Fs::Path::init(file.path);
            }
        }
    }

    /// The enclosing tsconfig's `paths` lead from `import_path` to a file on disk.
    pub fn is_named_by_tsconfig(
        &mut self,
        source_dir: &[u8],
        import_path: &[u8],
        kind: ast::ImportKind,
    ) -> bool {
        let mut found = MatchResult::default();
        self.resolve_via_tsconfig_paths(source_dir, import_path, kind, &mut found)
            .is_success()
    }

    pub(crate) fn flush_debug_logs(&mut self, flush_mode: FlushMode) {
        let log = self.log;
        if let Some(debug) = self.debug_logs.as_mut() {
            // NOTE: only consume `what`/`notes` inside
            // the arm that actually emits, so the success-at-non-verbose path touches
            // nothing. `add_range_debug_with_notes`/`add_verbose_with_notes` take
            // `&'static [u8]`; bypass them and build the `Msg` directly so the Log owns
            // the `what` buffer via `Data.text: Cow::Owned` (no `Box::leak`, PORTING.md
            // §Forbidden). The `should_print` gate mirrors the bypassed wrappers.
            if flush_mode == FlushMode::Fail {
                if bun_ast::Kind::Debug.should_print(log.level.get()) {
                    let what = core::mem::take(&mut debug.what);
                    let notes = core::mem::take(&mut debug.notes).into_boxed_slice();
                    log.add_msg(Msg {
                        kind: bun_ast::Kind::Debug,
                        data: bun_ast::range_data(
                            None,
                            bun_ast::Range {
                                loc: bun_ast::Loc::default(),
                                ..Default::default()
                            },
                            what,
                        ),
                        notes,
                        ..Default::default()
                    });
                }
            } else if (log.level.get() as u32) <= (bun_ast::Level::Verbose as u32) {
                if bun_ast::Kind::Verbose.should_print(log.level.get()) {
                    let what = core::mem::take(&mut debug.what);
                    let notes = core::mem::take(&mut debug.notes).into_boxed_slice();
                    log.add_msg(Msg {
                        kind: bun_ast::Kind::Verbose,
                        data: bun_ast::range_data(
                            None,
                            bun_ast::Range {
                                loc: bun_ast::Loc::EMPTY,
                                ..Default::default()
                            },
                            what,
                        ),
                        notes,
                        ..Default::default()
                    });
                }
            }
        }
    }

    // var tracing_start: i128 — unused; dropped.

    /// The module of the executable that `specifier` names from `source_dir`, found as `bun run` finds a file: as spelled, with each extension, then the main file or the index file of a directory.
    pub fn resolve_embedded_module(
        &self,
        source_dir: &[u8],
        specifier: &[u8],
        kind: ast::ImportKind,
    ) -> Option<&'static [u8]> {
        let search = crate::compiled_program::ExtensionSearch {
            extensions: self.opts.ext_order_slice(self.extension_order),
            extra_extensions: &self.opts.extra_cjs_extensions,
            rewritten_extensions: &|extension, path| {
                rewritten_file_extensions(extension, || {
                    strings::path_contains_node_modules_folder(path)
                })
            },
        };
        self.standalone_module_graph?.resolve_module(
            source_dir,
            &path_of_specifier(specifier, kind),
            load_kind(kind),
            &search,
        )
    }

    /// The module of the executable that a bare `specifier` names from `source_dir`: an entry point, by the name of its package.
    pub fn resolve_embedded_package(
        &self,
        source_dir: &[u8],
        specifier: &[u8],
        kind: ast::ImportKind,
    ) -> PackageLookup {
        let search = crate::compiled_program::ExtensionSearch {
            extensions: self.opts.ext_order_slice(self.extension_order),
            extra_extensions: &self.opts.extra_cjs_extensions,
            rewritten_extensions: &|extension, path| {
                rewritten_file_extensions(extension, || {
                    strings::path_contains_node_modules_folder(path)
                })
            },
        };
        let Some(graph) = self.standalone_module_graph else {
            return PackageLookup::Unknown;
        };
        graph.resolve_package(source_dir, specifier, load_kind(kind), &search)
    }

    /// What the executable holds under `import_path` for whoever looks from `source_dir`.
    fn look_in_executable(
        &mut self,
        source_dir: &[u8],
        import_path: &[u8],
        kind: ast::ImportKind,
    ) -> PackageLookup {
        // Code from disk, `paths` and `require.extensions` may change the answer.
        let is_remembered = !self.resolves_for_code_from_disk
            && self.custom_dir_paths.is_none()
            && self.opts.extra_cjs_extensions.is_empty()
            && is_package_path(import_path)
            && import_path.len() < bun_paths::MAX_PATH_BYTES
            && ::bun_options_types::standalone_path::is_bun_standalone_file_path(source_dir);
        if !is_remembered {
            return self.search_executable(source_dir, import_path, kind);
        }
        let key = key_of_missed_package(source_dir, import_path, kind);
        if let Some(&missed) = self.packages_not_in_executable.get(&key[..]) {
            return missed;
        }
        let found = self.search_executable(source_dir, import_path, kind);
        if !matches!(found, PackageLookup::Found(_)) {
            // A program may make the names from what it is asked for, so that there is no end of them.
            const MAX_REMEMBERED: usize = 1024;
            if self.packages_not_in_executable.len() >= MAX_REMEMBERED {
                self.packages_not_in_executable.clear();
            }
            let _ = self.packages_not_in_executable.put(&key, found);
        }
        found
    }

    fn search_executable(
        &self,
        source_dir: &[u8],
        import_path: &[u8],
        kind: ast::ImportKind,
    ) -> PackageLookup {
        let Some(graph) = self.standalone_module_graph else {
            return PackageLookup::Unknown;
        };
        if self.resolves_for_code_from_disk
            && !::bun_options_types::standalone_path::is_bun_standalone_file_path(source_dir)
            && !::bun_options_types::standalone_path::is_bun_standalone_file_path(import_path)
        {
            return PackageLookup::Unknown;
        }
        let followed = graph.compiled_program().and_then(|program| {
            let public_root = graph.base_public_path_with_default_suffix();
            // A path that the program has from `__filename` is of the build machine.
            let known_to_program = program.public_path_of_source(public_root, source_dir);
            program.find_name_that_build_followed(
                public_root,
                known_to_program.as_deref().unwrap_or(source_dir),
                import_path,
                load_kind(kind),
            )
        });
        if let Some(file_name) = followed.filter(|_| self.custom_dir_paths.is_none()) {
            return PackageLookup::Found(file_name);
        }
        let is_left_outside = graph.compiled_program().is_some_and(|program| {
            let public_root = graph.base_public_path_with_default_suffix();
            program.leaves_outside(source_dir, import_path)
                || program.looks_for_package_from_disk(public_root, source_dir, import_path)
        });
        if is_left_outside {
            return PackageLookup::Unknown;
        }
        let look = |kind| match self.resolve_embedded_module(source_dir, import_path, kind) {
            Some(file_name) => PackageLookup::Found(file_name),
            None => self.resolve_embedded_package(source_dir, import_path, kind),
        };
        match look(kind) {
            // The disk does not answer to `a\b` for what the executable holds as `a/b`. A compiled program does as `bun run`.
            PackageLookup::Unknown
                if cfg!(not(windows)) && strings::contains_char(import_path, b'\\') =>
            {
                match look(ast::ImportKind::Dynamic) {
                    PackageLookup::Found(_) if graph.compiled_program().is_some() => {
                        PackageLookup::Refused(crate::package_json::Status::ModuleNotFound)
                    }
                    converted => converted,
                }
            }
            found => found,
        }
    }

    /// Whether an importer from disk gets `path` from disk although it is compiled: if it belongs to a package that such importers request by name.
    /// Code from disk may not load any other compiled file.
    fn finds_second_instance(
        &mut self,
        source_dir: &[u8],
        import_path: &[u8],
        path: &[u8],
    ) -> bool {
        if !self.resolves_for_code_from_disk {
            return false;
        }
        let Some(folder) = installed_package_folder(path) else {
            return false;
        };
        let mut packages = self.packages_of_code_from_disk.iter();
        if packages.any(|package| **package == *folder) {
            return true;
        }
        let is_own_file =
            source_dir.starts_with(folder) || *source_dir == folder[..folder.len() - 1];
        if is_own_file || !bun_paths::is_package_path(import_path) {
            return false;
        }
        self.packages_of_code_from_disk.push(folder.into());
        true
    }

    /// `bun run` looks for a relative name beside the importer, and no folder on disk is known to stand for that of a file of the executable.
    /// With `--aot-allow-code-from-disk` the build has written down where its root lay.
    pub fn looks_in_executable_alone(&self, source_dir: &[u8], import_path: &[u8]) -> bool {
        self.custom_dir_paths.is_none()
            && self.looks_in_executable_alone_from(source_dir, import_path)
    }

    /// The same for one folder, be it the importer's or one that `require.resolve(name, { paths })` was given.
    fn looks_in_executable_alone_from(&self, source_dir: &[u8], import_path: &[u8]) -> bool {
        let graph = self.standalone_module_graph;
        let program = graph.and_then(|graph| graph.compiled_program());
        program.is_some_and(|program| {
            !program.allows_code_from_disk
                && ::bun_options_types::standalone_path::is_bun_standalone_file_path(source_dir)
                && crate::compiled_program::is_relative_specifier(import_path)
                && !program.leaves_outside(source_dir, import_path)
        })
    }

    /// The same from one of the folders that `require.resolve(name, { paths })` was given, in a compiled program.
    /// `None`: the executable says nothing, and the search goes on.
    fn look_in_executable_from_given_folder(
        &mut self,
        folder: &[u8],
        import_path: &[u8],
        kind: ast::ImportKind,
    ) -> Option<ResultUnion<'static>> {
        let is_compiled =
            (self.standalone_module_graph).is_some_and(|graph| graph.compiled_program().is_some());
        if !is_compiled {
            return None;
        }
        match self.look_in_executable(folder, import_path, kind) {
            PackageLookup::Found(file_name) => {
                let found = Self::result_of_module_in_executable(file_name, kind);
                Some(ResultUnion::Success(found))
            }
            PackageLookup::Unknown => None,
            refused => Some(self.refuse(refused)),
        }
    }

    fn refuse(&mut self, refused: PackageLookup) -> ResultUnion<'static> {
        let status = match refused {
            PackageLookup::Refused(reason) => reason,
            _ => crate::package_json::Status::PackagePathNotExported,
        };
        self.esm_failure.get_or_insert_with(|| EsmFailure {
            resolution: crate::package_json::Resolution {
                status,
                ..Default::default()
            },
            lookup: None,
        });
        ResultUnion::NotFound
    }

    /// Where the disk is asked for what is looked for from `folder`. A folder of the executable stands for one on disk, as it does for a module that imports.
    fn folder_on_disk_of_given_folder<'f>(&self, folder: &'f [u8]) -> std::borrow::Cow<'f, [u8]> {
        let graph = (self.standalone_module_graph).filter(|graph| {
            graph.compiled_program().is_some()
                && ::bun_options_types::standalone_path::is_bun_standalone_file_path(folder)
                && bun_core::env_var::is_trusted()
        });
        let Some(graph) = graph else {
            return std::borrow::Cow::Borrowed(folder);
        };
        let root_on_disk = graph.root_on_disk();
        let base = root_on_disk
            .as_deref()
            .unwrap_or_else(|| Fs::FileSystem::get().top_level_dir());
        // The deepest comes first. The root directory has no folder below the root.
        let folders = graph.directories_of_importer(folder, base);
        std::borrow::Cow::Owned(folders.into_iter().next().unwrap_or_else(|| base.to_vec()))
    }

    fn result_of_module_in_executable(
        file_name: &'static [u8],
        kind: ast::ImportKind,
    ) -> Result<'static> {
        Result {
            import_kind: kind,
            path_pair: PathPair {
                primary: Path::init(file_name),
                secondary: None,
            },
            module_type: options::ModuleType::Esm,
            flags: ResultFlags::IS_STANDALONE_MODULE,
            ..Default::default()
        }
    }

    /// The module of `CompiledProgram::resolve_entry_point`.
    pub fn resolve_embedded_entry_point(&self, specifier: &[u8]) -> Option<&'static [u8]> {
        let search = crate::compiled_program::ExtensionSearch {
            extensions: self.opts.ext_order_slice(self.extension_order),
            extra_extensions: &self.opts.extra_cjs_extensions,
            rewritten_extensions: &|extension, path| {
                rewritten_file_extensions(extension, || {
                    strings::path_contains_node_modules_folder(path)
                })
            },
        };
        let graph = self.standalone_module_graph?;
        let public_root = graph.base_public_path_with_default_suffix();
        let program = graph.compiled_program()?;
        let entry_point = program.resolve_entry_point(public_root, specifier, &search)?;
        Some(entry_point.module_path)
    }

    /// The module of `CompiledProgram::entry_point_from_working_directory`.
    pub fn resolve_embedded_entry_point_from_working_directory(
        &self,
        specifier: &[u8],
    ) -> Option<&'static [u8]> {
        entry_point_from_working_directory(self.standalone_module_graph?, specifier)
    }

    /// What an executable compiled in place holds under the path that `specifier` names from `source_dir`: a compiled module, then a file that `--asset` gave it.
    fn resolve_at_source_path(
        &self,
        source_dir: &[u8],
        specifier: &[u8],
        kind: ast::ImportKind,
    ) -> Option<&'static [u8]> {
        let graph = self.standalone_module_graph?;
        let program = graph
            .compiled_program()
            .filter(|program| program.preserves_source_paths)?;
        let is_relative =
            matches!(specifier, [b'.', s, ..] | [b'.', b'.', s, ..] if bun_paths::is_sep(*s));
        if !is_relative && !bun_paths::is_absolute(specifier) {
            return None;
        }
        let specifier: &[u8] = &path_of_specifier(specifier, kind);
        let path: &[u8] = &resolve_keeping_sep(&[source_dir, specifier]);
        let search = crate::compiled_program::ExtensionSearch {
            extensions: self.opts.ext_order_slice(self.extension_order),
            extra_extensions: &self.opts.extra_cjs_extensions,
            rewritten_extensions: &|extension, path| {
                rewritten_file_extensions(extension, || {
                    strings::path_contains_node_modules_folder(path)
                })
            },
        };
        let how = crate::compiled_program::HowNamed {
            names_directory: Self::import_path_names_directory(specifier),
            load_kind: load_kind(kind),
        };
        program
            .resolve_module_at_source_path(path, how, &search)
            .or_else(|| graph.file_at_source_path(path))
    }

    /// `extension_order` gets its value back on drop.
    #[must_use]
    fn extension_order_scope(&mut self) -> impl core::ops::DerefMut<Target = Self> {
        SetForScope::saving(self, |this| &mut this.extension_order)
    }

    pub fn resolve_and_auto_install<'r>(
        &mut self,
        source_dir: &[u8],
        import_path: &'r [u8],
        kind: ast::ImportKind,
        global_cache: GlobalCache,
    ) -> ResultUnion<'r> {
        let _tracer = ::bun_perf::trace(::bun_perf::PerfEvent::ModuleResolverResolve);

        // Only setting 'current_action' in debug mode because module resolution
        // is done very often, and has a very low crash rate.
        #[cfg(debug_assertions)]
        ::bun_crash_handler::scoped_action!(::bun_crash_handler::Action::Resolver);

        #[cfg(debug_assertions)]
        if bun_core::debug_flags::has_resolve_breakpoint(import_path) {
            bun_core::debug!(
                "Resolving <green>{}<r> from <blue>{}<r>",
                bstr::BStr::new(import_path),
                bstr::BStr::new(source_dir),
            );
            // Trap into an attached debugger.
            core::arch::breakpoint();
        }

        let mut scope = self.extension_order_scope();
        let this = &mut *scope;
        this.extension_order = match kind {
            ast::ImportKind::Url | ast::ImportKind::AtConditional | ast::ImportKind::At => {
                options::ExtOrder::Css
            }
            ast::ImportKind::EntryPointBuild
            | ast::ImportKind::EntryPointRun
            | ast::ImportKind::Stmt
            | ast::ImportKind::Dynamic => options::ExtOrder::DefaultEsm,
            _ if !this.opts.extension_order.required_by_package.is_empty()
                && strings::path_contains_node_modules_folder(source_dir) =>
            {
                options::ExtOrder::RequiredByPackage
            }
            _ => options::ExtOrder::DefaultDefault,
        };

        // `elapsed` is only printed at this level.
        let is_timed = FeatureFlags::TRACING && this.log.level.get().at_least(bun_ast::Level::Info);
        if is_timed {
            this.timer.reset();
        }

        // The tracing-elapsed accumulation fires on EVERY return path.
        let mut traced = scopeguard::guard(this, |this| {
            if is_timed {
                this.elapsed += this.timer.read();
            }
        });
        let this = &mut **traced;

        if this.log.level.get() == bun_ast::Level::Verbose {
            if this.debug_logs.is_some() {
                // deinit → drop
                this.debug_logs = None;
            }
            this.debug_logs = Some(DebugLogs::init());
        }

        if import_path.is_empty() {
            return ResultUnion::NotFound;
        }

        if this.opts.mark_builtins_as_external {
            if import_path.starts_with(b"node:")
                || import_path.starts_with(b"bun:")
                || HardcodedAlias::has(
                    import_path,
                    this.opts.target,
                    HardcodedAliasCfg {
                        rewrite_jest_for_tests: this.opts.rewrite_jest_for_tests,
                        is_for_runtime: this.is_for_runtime,
                    },
                )
                // Node's `--expose-internals`.
                || (import_path.starts_with(b"internal/")
                    && ::bun_resolve_builtins::expose_internals_enabled())
            {
                return ResultUnion::Success(Result {
                    import_kind: kind,
                    path_pair: PathPair {
                        primary: Fs::Path::init(import_path),
                        secondary: None,
                    },
                    module_type: options::ModuleType::Cjs,
                    primary_side_effects_data: SideEffects::NoSideEffectsPureData,
                    flags: ResultFlags::IS_EXTERNAL,
                    ..Default::default()
                });
            }
        }

        // #29590: a tsconfig `paths` key can look bare (e.g. "@/*") and
        // otherwise collide with `packages=external + isPackagePath`. Try
        // the alias first, but only follow it when it actually resolves to
        // a file on disk — a catch-all `"*": ["./types/*"]` for ambient
        // .d.ts stubs must still let real bare imports stay external.
        if !kind.is_entry_point()
            && this.opts.packages == options::Packages::External
            && is_package_path(import_path)
            && !this.opts.external.matches_pattern(import_path)
        {
            let mut res = MatchResult::default();
            if this
                .resolve_via_tsconfig_paths(source_dir, import_path, kind, &mut res)
                .is_success()
            {
                if let Some(debug) = this.debug_logs.as_mut() {
                    debug.add_note(
                        b"Resolved via tsconfig.json \"paths\" before applying packages=external"
                            .to_vec(),
                    );
                }
                this.flush_debug_logs(FlushMode::Success);
                let mut result = Result {
                    import_kind: kind,
                    path_pair: res.path_pair,
                    package_json: res.package_json,
                    dirname_fd: res.dirname_fd,
                    file_fd: res.file_fd,
                    jsx: this.opts.jsx.clone(),
                    ..Default::default()
                };
                if let Err(err) = this.finalize_result(&mut result, kind) {
                    return ResultUnion::Failure(err);
                }
                // A library's "sideEffects" is about its output, and does not drop its `import "@/setup"`.
                result.primary_side_effects_data = SideEffects::HasSideEffects;
                return ResultUnion::Success(result);
            }
        }

        // Certain types of URLs default to being external for convenience,
        // while these rules should not be applied to the entrypoint as it is never external (#12734)
        if !kind.is_entry_point()
            && (this.is_external_pattern(import_path)
            // "fill: url(#filter);"
            || (kind.is_from_css() && import_path.starts_with(b"#"))
            // "background: url(http://example.com/images/image.png);"
            || import_path.starts_with(b"http://")
            // "background: url(https://example.com/images/image.png);"
            || import_path.starts_with(b"https://")
            // "background: url(//example.com/images/image.png);"
            || import_path.starts_with(b"//"))
        {
            if let Some(debug) = this.debug_logs.as_mut() {
                debug.add_note(b"Marking this path as implicitly external".to_vec());
            }
            this.flush_debug_logs(FlushMode::Success);

            return ResultUnion::Success(Result {
                import_kind: kind,
                path_pair: PathPair {
                    primary: Fs::Path::init(import_path),
                    secondary: None,
                },
                module_type: if !kind.is_from_css() {
                    options::ModuleType::Esm
                } else {
                    options::ModuleType::Unknown
                },
                flags: ResultFlags::IS_EXTERNAL,
                ..Default::default()
            });
        }

        match DataURL::parse(import_path) {
            Err(_) => {
                // Malformed data URL (e.g. "data:" with no comma). For url()
                // tokens pass it through as external like http:// above; for
                // JS imports the bundler surfaces a resolve error.
                if kind.is_from_css() {
                    if let Some(debug) = this.debug_logs.as_mut() {
                        debug.add_note(b"Marking malformed \"dataurl\" as external".to_vec());
                    }
                    this.flush_debug_logs(FlushMode::Success);
                    return ResultUnion::Success(Result {
                        import_kind: kind,
                        path_pair: PathPair {
                            primary: Fs::Path::init(import_path),
                            secondary: None,
                        },
                        module_type: options::ModuleType::Unknown,
                        flags: ResultFlags::IS_EXTERNAL,
                        ..Default::default()
                    });
                }
                return ResultUnion::Failure(crate::Error::InvalidDataURL);
            }
            Ok(Some(data_url)) => {
                // "import 'data:text/javascript,console.log(123)';"
                // "@import 'data:text/css,body{background:white}';"
                let mime = data_url.decode_mime_type();
                use ::bun_http_types::MimeType::Category;
                if matches!(
                    mime.category,
                    Category::Javascript | Category::Css | Category::Json | Category::Text
                ) {
                    if let Some(debug) = this.debug_logs.as_mut() {
                        debug.add_note(b"Putting this path in the \"dataurl\" namespace".to_vec());
                    }
                    this.flush_debug_logs(FlushMode::Success);

                    return ResultUnion::Success(Result {
                        path_pair: PathPair {
                            primary: Fs::Path::init_with_namespace(import_path, b"dataurl"),
                            secondary: None,
                        },
                        ..Default::default()
                    });
                }

                // "background: url(data:image/png;base64,iVBORw0KGgo=);"
                if let Some(debug) = this.debug_logs.as_mut() {
                    debug.add_note(b"Marking this \"dataurl\" as external".to_vec());
                }
                this.flush_debug_logs(FlushMode::Success);

                return ResultUnion::Success(Result {
                    path_pair: PathPair {
                        primary: Fs::Path::init_with_namespace(import_path, b"dataurl"),
                        secondary: None,
                    },
                    flags: ResultFlags::IS_EXTERNAL,
                    ..Default::default()
                });
            }
            Ok(None) => {}
        }

        // When using `bun build --compile`, module resolution is never
        // relative to our special /$bunfs/ directory.
        //
        // It's always relative to the current working directory of the project root.
        //
        // ...unless you pass a relative path that exists in the standalone module graph executable.
        let source_dir_with_drive;
        let importer_directory: Vec<u8>;
        let mut looks_beside_source = false;
        let avoids_working_directory = !bun_core::env_var::is_trusted()
            && this.custom_dir_paths.is_none()
            && !bun_paths::is_absolute(import_path);
        let source_dir_normalized: &[u8] = 'brk: {
            if let Some(graph) = this.standalone_module_graph {
                let specifier_is_embedded_path =
                    ::bun_options_types::standalone_path::is_bun_standalone_file_path(import_path);
                // `require.resolve("dep", { paths: [folder] })` says where to look from, and what the importer's own folder finds is another file:
                // resolve_without_symlinks() asks the executable from each of the folders in its turn. A whole path is looked for from nowhere.
                let looks_from_given_folders = graph.compiled_program().is_some()
                    && this.custom_dir_paths.is_some()
                    && !bun_paths::is_absolute(import_path);
                let embedded = match looks_from_given_folders {
                    true => PackageLookup::Unknown,
                    false => this.look_in_executable(source_dir, import_path, kind),
                };
                if let PackageLookup::Hidden | PackageLookup::Refused(_) = embedded {
                    return this.refuse(embedded);
                }
                if let PackageLookup::Found(file_name) = embedded {
                    return ResultUnion::Success(Self::result_of_module_in_executable(
                        file_name, kind,
                    ));
                }
                if specifier_is_embedded_path
                    || ::bun_options_types::standalone_path::is_bun_standalone_file_path(source_dir)
                {
                    if specifier_is_embedded_path
                        || avoids_working_directory
                        || this.looks_in_executable_alone(source_dir, import_path)
                    {
                        return ResultUnion::NotFound;
                    }
                    let top_level_dir = Fs::FileSystem::get().top_level_dir();
                    let root_on_disk = graph.root_on_disk();
                    let mut directories = graph
                        .directories_of_importer(
                            source_dir,
                            root_on_disk.as_deref().unwrap_or(top_level_dir),
                        )
                        .into_iter();
                    if let Some(directory) = directories
                        .find(|directory| this.read_dir_info_ignore_error(directory).is_some())
                    {
                        importer_directory = directory;
                        looks_beside_source = true;
                        break 'brk &importer_directory[..];
                    }
                    break 'brk top_level_dir;
                }
            }

            if avoids_working_directory && !bun_paths::is_absolute(source_dir) {
                return ResultUnion::NotFound;
            }

            // Fail now if there is no directory to resolve in. This can happen for
            // virtual modules (e.g. stdin) if a resolve directory is not specified.
            //
            // TODO: This is skipped for now because it is impossible to set a
            // resolveDir so we default to the top level directory instead (this
            // is backwards compat with Bun 1.0 behavior)
            // See https://github.com/oven-sh/bun/issues/8994 for more details.
            if source_dir.is_empty() {
                // if let Some(debug) = self.debug_logs.as_mut() {
                //     debug.add_note(b"Cannot resolve this path without a directory".to_vec());
                //     let _ = self.flush_debug_logs(FlushMode::Fail);
                // }
                // return ResultUnion::Failure(crate::Error::MissingResolveDir);
                break 'brk Fs::FileSystem::get().top_level_dir();
            }

            // This can also be hit if you use plugins with non-file namespaces,
            // or call the module resolver from javascript (Bun.resolveSync)
            // with a faulty parent specifier.
            if !bun_paths::is_absolute(source_dir) {
                // if let Some(debug) = self.debug_logs.as_mut() {
                //     debug.add_note(b"Cannot resolve this path without an absolute directory".to_vec());
                //     let _ = self.flush_debug_logs(FlushMode::Fail);
                // }
                // return ResultUnion::Failure(crate::Error::InvalidResolveDir);
                break 'brk Fs::FileSystem::get().top_level_dir();
            }

            if bun_paths::is_fully_qualified(source_dir) {
                break 'brk source_dir;
            }
            source_dir_with_drive =
                bun_paths::Path::resolve(&[bun_core::top_level_dir(), source_dir]);
            &source_dir_with_drive
        };

        // A path with a null byte cannot exist on the filesystem. Continuing
        // anyways would cause assertion failures.
        if strings::index_of_char(import_path, 0).is_some() {
            this.flush_debug_logs(FlushMode::Fail);
            return ResultUnion::NotFound;
        }

        let mut tmp =
            this.resolve_without_symlinks(source_dir_normalized, import_path, kind, global_cache);
        // `bun build --compile` looks from the working directory. A package name has been walked up for, and what ended that walk stands.
        if looks_beside_source
            && matches!(tmp, ResultUnion::NotFound)
            && crate::compiled_program::is_relative_specifier(import_path)
            && this.custom_dir_paths.is_none()
        {
            let top_level_dir = Fs::FileSystem::get().top_level_dir();
            tmp = this.resolve_without_symlinks(top_level_dir, import_path, kind, global_cache);
        }
        if matches!(tmp, ResultUnion::NotFound)
            && let Some(path) =
                this.resolve_at_source_path(source_dir_normalized, import_path, kind)
        {
            return ResultUnion::Success(Result {
                import_kind: kind,
                path_pair: PathPair {
                    primary: Path::init(path),
                    secondary: None,
                },
                ..Default::default()
            });
        }

        // Fragments in URLs in CSS imports are technically expected to work
        if matches!(tmp, ResultUnion::NotFound) && kind.is_from_css() {
            'try_without_suffix: {
                // If resolution failed, try again with the URL query and/or hash removed
                let maybe_suffix = strings::index_of_any(import_path, b"?#");
                let Some(suffix) = maybe_suffix else {
                    break 'try_without_suffix;
                };
                if suffix < 1 {
                    break 'try_without_suffix;
                }

                if let Some(debug) = this.debug_logs.as_mut() {
                    debug.add_note_fmt(format_args!(
                        "Retrying resolution after removing the suffix {}",
                        bstr::BStr::new(&import_path[suffix..])
                    ));
                }
                let result2 = this.resolve_without_symlinks(
                    source_dir_normalized,
                    &import_path[0..suffix],
                    kind,
                    global_cache,
                );
                if matches!(result2, ResultUnion::NotFound) {
                    break 'try_without_suffix;
                }
                tmp = result2;
            }
        }

        match tmp {
            ResultUnion::Success(mut result) => {
                if result.path_pair.primary.namespace() != b"node"
                    && !result.flags.is_standalone_module()
                {
                    if let Err(err) = this.finalize_result(&mut result, kind) {
                        return ResultUnion::Failure(err);
                    }
                    // The name of a package leads to a file on disk. Where that file was compiled, the module of the executable answers.
                    let is_left_to_disk = this.standalone_module_graph.is_some_and(|graph| {
                        let public_root = graph.base_public_path_with_default_suffix();
                        graph.compiled_program().is_some_and(|program| {
                            program.leaves_package_to_disk(public_root, source_dir, import_path)
                        })
                    });
                    let found = result.path().map(|path| path.text());
                    let is_second_instance = found.is_some_and(|path| {
                        this.finds_second_instance(source_dir, import_path, path)
                    });
                    let found = found
                        .filter(|_| !is_left_to_disk && !is_second_instance)
                        .and_then(|path| this.resolve_embedded_module(b"", path, kind));
                    if let Some(module) = found {
                        result.path_pair = PathPair {
                            primary: Path::init(module),
                            secondary: None,
                        };
                        result.module_type = options::ModuleType::Esm;
                        result.flags |= ResultFlags::IS_STANDALONE_MODULE;
                    }
                }

                this.flush_debug_logs(FlushMode::Success);
                result.import_kind = kind;
                if cfg!(debug_assertions) {
                    // `debuglog!` self-gates on `debug_assertions`, the outer `if`
                    // dead-strips the `resolved_text` computation in release too.
                    let resolved_text: &[u8] =
                        result.path().map_or(&b"<NULL>"[..], |path| path.text());
                    let opts = bun_core::fmt::PathFormatOptions::default;
                    if let Some(secondary) = result.path_pair.secondary.as_ref() {
                        debuglog!(
                            "resolve({}, from: {}, {}) = {} (secondary: {})",
                            bun_core::fmt::fmt_path(import_path, opts()),
                            bun_core::fmt::fmt_path(source_dir, opts()),
                            bstr::BStr::new(kind.label()),
                            bun_core::fmt::fmt_path(resolved_text, opts()),
                            bun_core::fmt::fmt_path(secondary.text(), opts()),
                        );
                    } else {
                        debuglog!(
                            "resolve({}, from: {}, {}) = {}",
                            bun_core::fmt::fmt_path(import_path, opts()),
                            bun_core::fmt::fmt_path(source_dir, opts()),
                            bstr::BStr::new(kind.label()),
                            bun_core::fmt::fmt_path(resolved_text, opts()),
                        );
                    }
                }
                ResultUnion::Success(result)
            }
            ResultUnion::Failure(e) => {
                this.flush_debug_logs(FlushMode::Fail);
                ResultUnion::Failure(e)
            }
            ResultUnion::NotFound => {
                this.flush_debug_logs(FlushMode::Fail);
                ResultUnion::NotFound
            }
        }
    }

    pub fn resolve<'r>(
        &mut self,
        source_dir: &[u8],
        import_path: &'r [u8],
        kind: ast::ImportKind,
    ) -> crate::CrateResult<Result<'r>> {
        match self.resolve_and_auto_install(source_dir, import_path, kind, GlobalCache::disable) {
            ResultUnion::Success(result) => Ok(result),
            ResultUnion::NotFound => Err(crate::Error::ModuleNotFound),
            ResultUnion::Failure(e) => Err(e),
        }
    }

    /// Runs a resolution but also checking if a Bun Bake framework has an
    /// override. This is used in one place in the bundler.
    pub fn resolve_with_framework<'r>(
        &mut self,
        source_dir: &[u8],
        import_path: &'r [u8],
        kind: ast::ImportKind,
    ) -> crate::CrateResult<Result<'r>> {
        if let Some(f) = self.opts.framework.as_ref() {
            if let Some(mod_) = f.built_in_modules.get(import_path) {
                match mod_ {
                    // TYPE_ONLY(b0): BuiltInModule relocated bun_runtime::bake::framework → bun_options_types (T3)
                    bun_options_types::BuiltInModule::Code(_) => {
                        return Ok(Result {
                            import_kind: kind,
                            path_pair: PathPair {
                                primary: Fs::Path::init_with_namespace(import_path, b"node"),
                                secondary: None,
                            },
                            module_type: options::ModuleType::Esm,
                            primary_side_effects_data: SideEffects::NoSideEffectsPureData,
                            flags: ResultFlags::default(),
                            ..Default::default()
                        });
                    }
                    bun_options_types::BuiltInModule::Import(path) => {
                        // NOTE: copy out `path` so the `&self.opts.framework` borrow
                        // ends before `self.resolve(&mut self, ...)`.
                        // SAFETY: `path` borrows `self.opts.framework`, which lives for the
                        // resolver's lifetime; the `'static` erase only releases the `&self` borrow.
                        let path: &'static [u8] =
                            unsafe { &*std::ptr::from_ref::<[u8]>(path.as_ref()) };
                        let top = self.fs().top_level_dir();
                        return self.resolve(top, path, ast::ImportKind::EntryPointBuild);
                    }
                }
            }
        }
        self.resolve(source_dir, import_path, kind)
    }

    pub(crate) fn finalize_result(
        &mut self,
        result: &mut Result,
        kind: ast::ImportKind,
    ) -> crate::CrateResult<()> {
        if result.flags.is_external() {
            return Ok(());
        }

        let mut module_type = result.module_type;
        let mut is_primary = true;
        for path in result.path_pair.iter_mut() {
            let (found_at, name) = (path.text, path.name());
            let primary = core::mem::take(&mut is_primary);
            let Ok(Some(mut dir)) = self.read_dir_info(name.dir) else {
                continue;
            };

            // Probe the listing in one `entries` critical section: a
            // concurrent resolver at another generation rewrites this `DirEntry`'s
            // map in place under that lock. The entry stays valid after
            // unlock (EntryStore-owned).
            if !self.opts.preserve_symlinks_in_results
                && let Some(query) = dir.get_entry(self.generation, name.filename)
            {
                let symlink_path = query.entry().symlink(self.rfs(), self.store_fd);
                let is_preserved = match kind.is_entry_point() {
                    true => {
                        !self.ignores_preserve_symlinks_main
                            && bun_core::node_module_flags::PRESERVE_SYMLINKS_MAIN
                                .load(core::sync::atomic::Ordering::Relaxed)
                    }
                    false => self.opts.preserve_symlinks,
                };
                if !symlink_path.is_empty() && !is_preserved {
                    path.set_realpath(symlink_path);
                    if !result.file_fd.is_valid() {
                        result.file_fd = query.entry().fd();
                    }

                    if let Some(debug) = self.debug_logs.as_mut() {
                        debug.add_note_fmt(format_args!(
                            "Resolved symlink \"{}\" to \"{}\"",
                            bstr::BStr::new(path.text()),
                            bstr::BStr::new(symlink_path)
                        ));
                    }
                } else if !is_preserved
                    && !dir.abs_real_path.is_empty()
                    // When the directory is a symlink, we don't need to call getFdPath.
                    && let Some(real_path) =
                        Fs::join_dir_entry(dir.abs_real_path, query.entry().base())
                    // `open` needs room for the NUL.
                    && real_path.len() < bun_paths::MAX_PATH_BYTES
                {
                    let store_fd = self.store_fd;

                    if !query.entry().fd().is_valid() && store_fd {
                        // I/O errors propagate so `resolveAndAutoInstall` can
                        // return them as `Result.Union.failure` — never
                        // panic on EACCES/EMFILE/ELOOP here.
                        let file = bun_sys::open(&real_path, bun_sys::O::RDONLY, 0)
                            .map_err(Into::<crate::Error>::into)?;
                        {
                            // Every cached-`Entry` rewrite takes the per-entry mutex.
                            let _entry_guard = query.entry().lock();
                            query.entry().set_fd_locked(file);
                        }
                        Fs::FileSystem::set_max_fd(file.native());
                    }

                    // NOTE: snapshot `need_to_close_files` so the guard does not borrow `self`.
                    let need_close = self.rfs().need_to_close_files();
                    let e = query.entry();
                    scopeguard::defer! {
                        if need_close {
                            // Every cached-`Entry` rewrite takes the per-entry mutex.
                            let _entry_guard = e.lock();
                            let fd = e.fd();
                            if fd.is_valid() {
                                fd.close();
                                e.set_fd_locked(FD::INVALID);
                            }
                        }
                    }

                    let entries_map = self.rfs().entries.lock();
                    // Another thread can have busted `dir`. Its successor has the same entries.
                    let symlink = match self.dir_cache.get(dir.abs_path) {
                        Some(cached) if core::ptr::eq(cached, dir) => {
                            query.entry().set_symlink(&real_path)?
                        }
                        _ => Fs::FilenameStore::instance().append_slice(&real_path)?,
                    };
                    drop(entries_map);
                    if let Some(debug) = self.debug_logs.as_mut() {
                        debug.add_note_fmt(format_args!(
                            "Resolved symlink \"{}\" to \"{}\"",
                            bstr::BStr::new(symlink),
                            bstr::BStr::new(path.text())
                        ));
                    }
                    if !result.file_fd.is_valid() && store_fd {
                        result.file_fd = query.entry().fd();
                    }

                    path.set_realpath(symlink);
                }
            }

            // Path attributes are only taken from the primary path
            if !primary || !self.care_about_path_attributes {
                continue;
            }

            // Look up the directory over again if it was changed
            let found_in = dir;
            let mut path_in_dir = found_at;
            if path.is_symlink
                // Unlike in esbuild, not for a package of an isolated install, which is the same in its store.
                && !(result.package_json.is_some() && dir.is_inside_node_modules() && path.is_node_module())
                && let Ok(Some(real_dir)) = self.read_dir_info(path.name().dir)
            {
                dir = real_dir;
                path_in_dir = path.text;
            }

            // Node reads "type" from the nearest package.json, named or not.
            if !kind.is_from_css() {
                module_type = (dir.package_json_for_module_type)
                    .map_or(options::ModuleType::Unknown, |pkg| pkg.module_type);
            }

            result.primary_side_effects_data =
                primary_side_effects(dir, path_in_dir, result.package_json, found_at);
            result.package_json = (result.package_json)
                .filter(|pkg| !pkg.name.is_empty() && !self.care_about_bin_folder)
                .or(dir.enclosing_package_json);

            let dir = self.real_dir_of_preserved_link(dir).unwrap_or(dir);
            if let Some(own) = self.aot_package_config(path.text()) {
                result.jsx = own.merge_jsx(options::jsx::Pragma {
                    development: result.jsx.development,
                    ..Default::default()
                });
                result.ts_config = own.settings();
            } else if let Some(tsconfig) = (self.enclosing_tsconfig_json(dir))
                // Unlike in esbuild: with none of its own, it has that of the project that links to it, as in tsc and `bun run`.
                .filter(|it| !found_at.starts_with(Fs::Path::init(&it.abs_path).source_dir()))
                .or_else(|| self.enclosing_tsconfig_json(found_in))
            {
                result.jsx =
                    tsconfig.merge_jsx_under(&self.stated_jsx, core::mem::take(&mut result.jsx));
                result.ts_config = tsconfig.settings();
                // Likewise the decorators of a linked source folder, if its own says nothing of them.
                if tsconfig.experimental_decorators.is_none()
                    && !core::ptr::eq(dir, found_in)
                    && !found_in.is_inside_node_modules()
                    && let Some(of_link) = self.enclosing_tsconfig_json(found_in)
                    && of_link.experimental_decorators == Some(true)
                {
                    let mut settings = of_link.settings();
                    settings.emit_decorator_metadata = tsconfig
                        .emit_decorator_metadata
                        .or(settings.emit_decorator_metadata);
                    settings.use_define_for_class_fields = tsconfig
                        .use_define_for_class_fields
                        .or(settings.use_define_for_class_fields);
                    result.ts_config = settings;
                }
            }
        }

        // The extension wins over a package.json "type".
        if !kind.is_from_css() {
            if let Some(from_ext) = module_type_from_ext(result.path_pair.primary.name().ext) {
                module_type = from_ext;
            }
        }

        result.module_type = module_type;
        Ok(())
    }

    pub(crate) fn resolve_without_symlinks<'r>(
        &mut self,
        source_dir: &[u8],
        input_import_path: &'r [u8],
        kind: ast::ImportKind,
        global_cache: GlobalCache,
    ) -> ResultUnion<'r> {
        debug_assert!(bun_paths::is_absolute(source_dir));

        let mut import_path = input_import_path;

        // This implements the module resolution algorithm from node.js, which is
        // described here: https://nodejs.org/api/modules.html#modules_all_together
        let mut result = Result {
            path_pair: PathPair {
                primary: Path::empty(),
                secondary: None,
            },
            ..Default::default()
        };

        // Return early if this is already an absolute path. In addition to asking
        // the file system whether this is an absolute path, we also explicitly check
        // whether it starts with a "/" and consider that an absolute path too. This
        // is because relative paths can technically start with a "/" on Windows
        // because it's not an absolute path on Windows. Then people might write code
        // with imports that start with a "/" that works fine on Windows only to
        // experience unexpected build failures later on other operating systems.
        // Treating these paths as absolute paths on all platforms means Windows
        // users will not be able to accidentally make use of these paths.
        if bun_paths::is_absolute(import_path) {
            // Collapse relative directory specifiers if they exist. Extremely
            // loose check to avoid always doing this copy, but avoid spending
            // too much time on the check.
            if strings::index_of(import_path, b"..").is_some() {
                let Some(abs) = abs_path_in(bufs!(relative_abs_path), &[import_path]) else {
                    return ResultUnion::NotFound;
                };
                if Self::import_path_names_directory(import_path)
                    && abs.push_trailing_sep().is_err()
                {
                    return ResultUnion::NotFound;
                }
                import_path = abs;
            }

            if let Some(debug) = self.debug_logs.as_mut() {
                debug.add_note_fmt(format_args!(
                    "The import \"{}\" is being treated as an absolute path",
                    bstr::BStr::new(import_path)
                ));
            }

            // First, check path overrides from the nearest enclosing TypeScript "tsconfig.json" file
            // For an entry point, a preload or a Worker, that is the file in the working directory.
            if bun_core::env_var::is_trusted()
                && self.opts.load_tsconfig_json
                && let Ok(Some(dir_info)) = self.dir_info_cached(source_dir)
            {
                let mut res = MatchResult::default();
                if let Some(tsconfig) =
                    self.match_paths_of_dir(dir_info, import_path, kind, &mut res)
                {
                    // We don't set the directory fd here because it might remap an entirely different directory
                    return ResultUnion::Success(Result {
                        path_pair: res.path_pair,
                        package_json: res.package_json,
                        dirname_fd: res.dirname_fd,
                        file_fd: res.file_fd,
                        jsx: tsconfig.merge_jsx_under(&self.stated_jsx, self.opts.jsx.clone()),
                        ..Default::default()
                    });
                }
            }

            if !kind.is_entry_point()
                && self.opts.external.abs_paths.count() > 0
                && self.opts.external.abs_paths.contains(import_path)
            {
                // If the string literal in the source text is an absolute path and has
                // been marked as an external module, mark it as *not* an absolute path.
                // That way we preserve the literal text in the output and don't generate
                // a relative path from the output directory to that path.
                if let Some(debug) = self.debug_logs.as_mut() {
                    debug.add_note_fmt(format_args!(
                        "The path \"{}\" is marked as external by the user",
                        bstr::BStr::new(import_path)
                    ));
                }

                return Result::external(import_path);
            }

            // Run node's resolution rules (e.g. adding ".js")
            if !bun_paths::is_fully_qualified(import_path)
                && let Some(with_drive) =
                    abs_path_in(bufs!(node_modules_check), &[source_dir, import_path])
            {
                if Self::import_path_names_directory(import_path)
                    && with_drive.push_trailing_sep().is_err()
                {
                    return ResultUnion::NotFound;
                }
                import_path = with_drive;
            }
            let mut entry = MatchResult::default();
            let is_found = {
                let mut this = self.extension_order_scope();
                if !matches!(this.extension_order, options::ExtOrder::RequiredByPackage)
                    && (strings::path_contains_node_modules_folder(import_path)
                        || (cfg!(windows) && strings::contains(import_path, b"/node_modules/")))
                {
                    this.extension_order = this.opts.extension_order.kind(kind, true);
                }
                this.load_as_file_or_directory(import_path, kind, &mut entry)
                    .is_success()
            };
            if is_found {
                return ResultUnion::Success(Result {
                    dirname_fd: entry.dirname_fd,
                    path_pair: entry.path_pair,
                    package_json: entry.package_json,
                    file_fd: entry.file_fd,
                    jsx: self.opts.jsx.clone(),
                    ..Default::default()
                });
            }

            return ResultUnion::NotFound;
        }

        // Check both relative and package paths for CSS URL tokens, with relative
        // paths taking precedence over package paths to match Webpack behavior.
        let is_package_path_ =
            kind != ast::ImportKind::EntryPointRun && is_package_path_not_absolute(import_path);
        // An entry point needs no "./" if it is an exact match for an existing file.
        // esbuild takes one without an extension too, but that may be the executable of the last `--compile`.
        let names_file = || {
            let path = bun_paths::Path::resolve(&[source_dir, import_path]);
            !bun_paths::extension(import_path).is_empty()
                && matches!(
                    bun_sys::exists_at_type(FD::cwd(), &path),
                    Ok(bun_sys::ExistsAtType::File)
                )
        };
        let check_relative =
            !is_package_path_ || kind.is_from_css() || (kind.is_entry_point() && names_file());
        let check_package = is_package_path_;

        if check_relative {
            if let Some(custom_paths) = self.custom_dir_paths {
                // @branchHint(.unlikely)
                bun_core::hint::cold();
                for custom_path in custom_paths {
                    let custom_utf8 = custom_path.to_utf8();
                    // From each folder in its turn: the disk, as in an executable built without --aot, then what the executable holds there.
                    // Where no folder on disk is known to stand for a folder of the executable, the disk is not asked: the working directory is none.
                    if !self.looks_in_executable_alone_from(custom_utf8.slice(), import_path) {
                        let on_disk = self.folder_on_disk_of_given_folder(custom_utf8.slice());
                        match self.check_relative_path(&on_disk, import_path, kind, global_cache) {
                            ResultUnion::Success(res) => return ResultUnion::Success(res),
                            ResultUnion::Failure(p) => return ResultUnion::Failure(p),
                            ResultUnion::NotFound => {}
                        }
                    }
                    if let Some(answer) = self.look_in_executable_from_given_folder(
                        custom_utf8.slice(),
                        import_path,
                        kind,
                    ) {
                        return answer;
                    }
                }
                debug_assert!(!check_package); // always from JavaScript
                return ResultUnion::NotFound; // bail out now since there isn't anywhere else to check
            } else {
                match self.check_relative_path(source_dir, import_path, kind, global_cache) {
                    ResultUnion::Success(res) => return ResultUnion::Success(res),
                    ResultUnion::Failure(p) => return ResultUnion::Failure(p),
                    ResultUnion::NotFound => {}
                }
            }
        }

        if check_package {
            if self.opts.polyfill_node_globals {
                let had_node_prefix = import_path.starts_with(b"node:");
                let import_path_without_node_prefix: &[u8] = if had_node_prefix {
                    &import_path[b"node:".len()..]
                } else {
                    import_path
                };

                // The importer's package.json "browser" map wins over the builtin
                // polyfill. The lookup uses the bare name so it matches the same
                // spellings the polyfill table below does.
                let bare_name = path_of_specifier(import_path_without_node_prefix, kind);
                let browser_map_overrides_builtin =
                    (self.dir_info_cached(source_dir).ok().flatten())
                        .and_then(|dir| {
                            self.check_browser_map(dir, &bare_name, BrowserPathKind::PackagePath)
                        })
                        .is_some();

                if browser_map_overrides_builtin {
                    // check_package_path re-runs this lookup; give it the bare name.
                    import_path = import_path_without_node_prefix;
                } else if self.opts.external.package_of(import_path).is_none()
                    || kind.is_entry_point()
                    // The polyfills are written against each other.
                    || NodeFallbackModules::is_polyfill_dir(source_dir)
                {
                    result.jsx = self.opts.jsx.clone();

                    if let Some(fallback_module) =
                        NodeFallbackModules::map().get(import_path_without_node_prefix)
                    {
                        result.path_pair.primary = fallback_module.path;
                        result.module_type = options::ModuleType::Cjs;
                        result.package_json = Some(fallback_module.package_json);
                        return ResultUnion::Success(result);
                    }

                    if had_node_prefix {
                        // Module resolution fails automatically for unknown node builtins
                        if !HardcodedAlias::has(
                            import_path_without_node_prefix,
                            options::Target::Node,
                            HardcodedAliasCfg::default(),
                        ) {
                            return ResultUnion::NotFound;
                        }

                        // Valid node:* modules becomes {} in the output
                        return stubbed_builtin(import_path_without_node_prefix);
                    }

                    // Always mark "fs" as disabled, matching Webpack v4 behavior
                    if matches!(import_path, b"fs" | b"fs/promises") {
                        return stubbed_builtin(import_path);
                    }
                }
            }

            // Check for external packages first
            if !kind.is_entry_point() && self.opts.external.matches_package(import_path) {
                if let Some(debug) = self.debug_logs.as_mut() {
                    debug.add_note_fmt(format_args!(
                        "The path \"{}\" was marked as external by the user",
                        bstr::BStr::new(import_path)
                    ));
                }
                return Result::external(import_path);
            }

            if let Some(custom_paths) = self.custom_dir_paths {
                bun_core::hint::cold();
                for custom_path in custom_paths {
                    let custom_utf8 = custom_path.to_utf8();
                    // From each folder in its turn. From a folder on disk: the disk, as in an executable built without --aot, then what the executable
                    // holds there. From a folder of the executable: the executable first, as for a file of it that imports.
                    let given = custom_utf8.slice();
                    let is_of_executable =
                        ::bun_options_types::standalone_path::is_bun_standalone_file_path(given);
                    if is_of_executable
                        && let Some(answer) =
                            self.look_in_executable_from_given_folder(given, import_path, kind)
                    {
                        return answer;
                    }
                    let on_disk = self.folder_on_disk_of_given_folder(given);
                    match self.check_package_path(&on_disk, import_path, kind, global_cache) {
                        ResultUnion::Success(res) => return ResultUnion::Success(res),
                        ResultUnion::Failure(p) => return ResultUnion::Failure(p),
                        ResultUnion::NotFound => {}
                    }
                    if !is_of_executable
                        && let Some(answer) =
                            self.look_in_executable_from_given_folder(given, import_path, kind)
                    {
                        return answer;
                    }
                }
            } else {
                match self.check_package_path(source_dir, import_path, kind, global_cache) {
                    ResultUnion::Success(res) => return ResultUnion::Success(res),
                    ResultUnion::Failure(p) => return ResultUnion::Failure(p),
                    ResultUnion::NotFound => {}
                }
            }

            // With no such package, "fs/x" may be a builtin of a later Node.js.
            let name = Package::parse_name(import_path).unwrap_or_default();
            if self.opts.polyfill_node_globals && name == b"fs" {
                return stubbed_builtin(import_path);
            }
            if self.opts.external.node_builtins
                && !kind.is_entry_point()
                && !import_path.ends_with(b"/")
                && NODE_BUILTIN_PATTERNS.contains(&name)
            {
                return Result::external(import_path);
            }
        }

        ResultUnion::NotFound
    }

    /// Whether an import specifier explicitly names a directory: a trailing
    /// separator, `.`, `..`, or a path ending in `/.` or `/..`.
    pub(crate) fn import_path_names_directory(import_path: &[u8]) -> bool {
        let Some(&last) = import_path.last() else {
            return false;
        };
        if bun_paths::is_sep(last) {
            return true;
        }
        let rest = if let Some(r) = import_path.strip_suffix(b"..") {
            r
        } else if let Some(r) = import_path.strip_suffix(b".") {
            r
        } else {
            return false;
        };
        rest.is_empty() || bun_paths::has_trailing_sep(rest)
    }

    pub(crate) fn check_relative_path(
        &mut self,
        source_dir: &[u8],
        import_path: &[u8],
        kind: ast::ImportKind,
        global_cache: GlobalCache,
    ) -> ResultUnion<'static> {
        let import_path: &[u8] = &path_of_specifier(import_path, kind);
        let Some(joined) = abs_path_in(bufs!(relative_abs_path), &[source_dir, import_path]) else {
            return ResultUnion::NotFound;
        };
        let abs_path: &[u8] = joined;

        if !kind.is_entry_point()
            && self.opts.external.abs_paths.count() > 0
            && self.opts.external.abs_paths.contains(abs_path)
        {
            // If the string literal in the source text is an absolute path and has
            // been marked as an external module, mark it as *not* an absolute path.
            // That way we preserve the literal text in the output and don't generate
            // a relative path from the output directory to that path.
            if let Some(debug) = self.debug_logs.as_mut() {
                debug.add_note_fmt(format_args!(
                    "The path \"{}\" is marked as external by the user",
                    bstr::BStr::new(abs_path)
                ));
            }

            let abs_path = bun_core::handle_oom(self.fs().dirname_store.append_slice(abs_path));
            return Result::external(abs_path);
        }

        // Check the "browser" map
        if let Some(remapped) = self.remap_file(abs_path, kind, global_cache) {
            return self.result_of_match(remapped);
        }

        let mut scope = self.extension_order_scope();
        let this = &mut *scope;
        if strings::path_contains_node_modules_folder(abs_path) {
            this.extension_order = this.opts.extension_order.kind(kind, true);
        }

        // Re-append the separator the join stripped so "." resolves like "./".
        if Self::import_path_names_directory(import_path) && joined.push_trailing_sep().is_err() {
            return ResultUnion::NotFound;
        }

        let mut res = MatchResult::default();
        if this
            .load_as_file_or_directory(joined, kind, &mut res)
            .is_success()
        {
            ResultUnion::Success(Result {
                path_pair: res.path_pair,
                dirname_fd: res.dirname_fd,
                package_json: res.package_json,
                jsx: this.opts.jsx.clone(),
                ..Default::default()
            })
        } else {
            ResultUnion::NotFound
        }
    }

    pub(crate) fn check_package_path<'r>(
        &mut self,
        source_dir: &[u8],
        unremapped_import_path: &'r [u8],
        kind: ast::ImportKind,
        global_cache: GlobalCache,
    ) -> ResultUnion<'r> {
        let mut import_path = unremapped_import_path;
        let mut source_dir_info: DirInfoRef = match self.dir_info_cached(source_dir) {
            Err(_) => return ResultUnion::NotFound,
            Ok(Some(d)) => d,
            Ok(None) => 'dir: {
                // It is possible to resolve with a source file that does not exist:
                // A. Bundler plugin refers to a non-existing `resolveDir`.
                // B. `createRequire()` is called with a path that does not exist. This was
                //    hit in Nuxt, specifically the `vite-node` dependency [1].
                //
                // Normally it would make sense to always bail here, but in the case of
                // resolving "hello" from "/project/nonexistent_dir/index.ts", resolution
                // should still query "/project/node_modules" and "/node_modules"
                //
                // For case B in Node.js, they use `_resolveLookupPaths` in
                // combination with `_nodeModulePaths` to collect a listing of
                // all possible parent `node_modules` [2]. Bun has a much smarter
                // approach that caches directory entries, but it (correctly) does
                // not cache non-existing directories. To successfully resolve this,
                // Bun finds the nearest existing directory, and uses that as the base
                // for `node_modules` resolution. Since that directory entry knows how
                // to resolve concrete node_modules, this iteration stops at the first
                // existing directory, regardless of what it is.
                //
                // The resulting `source_dir_info` cannot resolve relative files.
                //
                // [1]: https://github.com/oven-sh/bun/issues/16705
                // [2]: https://github.com/nodejs/node/blob/e346323109b49fa6b9a4705f4e3816fc3a30c151/lib/internal/modules/cjs/loader.js#L1934
                debug_assert!(is_package_path(import_path));
                let mut closest_dir = source_dir;
                // `dirname` returns `None` once the entire directory tree
                // has been visited. `None` is theoretically impossible since
                // the drive root should always exist.
                while let Some(current) = bun_paths::dirname(closest_dir) {
                    match self.dir_info_cached(current) {
                        Err(_) => return ResultUnion::NotFound,
                        Ok(Some(dir)) => break 'dir dir,
                        Ok(None) => {}
                    }
                    closest_dir = current;
                }
                return ResultUnion::NotFound;
            }
        };

        // Support remapping one package path to another via the "browser" field
        let mut written_in = WrittenIn::Code;
        let as_path = path_of_specifier(import_path, kind);
        let remapped =
            self.check_browser_map(source_dir_info, &as_path, BrowserPathKind::PackagePath);
        if let Some(Remapped::To { scope, path }) = remapped {
            // "browser": {"module": "./some-file"}
            // "browser": {"module": "another-module"}
            import_path = path;
            source_dir_info = scope;
            written_in = WrittenIn::BrowserField;
        }

        let mut res = MatchResult::default();
        let status = self.resolve_without_remapping(
            source_dir_info,
            import_path,
            kind,
            global_cache,
            written_in,
            &mut res,
        );

        // "browser": {"module": false}
        if let Some(Remapped::Disabled) = remapped {
            let mut result = Result::default();
            result.path_pair.primary = match status {
                MatchStatus::Success => res.path_pair.primary,
                _ => Fs::Path::init(import_path),
            };
            result.path_pair.primary.is_disabled = true;
            return ResultUnion::Success(result);
        }

        match status {
            MatchStatus::Success => {
                // Like webpack and unlike esbuild, remap the file that "exports", "imports" or "baseUrl" led to too.
                let found = res.path_pair.primary;
                if self.care_about_browser_field
                    && !found.is_disabled
                    && !res.is_remapped
                    && let Some(path) = match (res.package_json, remapped) {
                        (Some(_), _) => Some(found.text),
                        (None, None) => {
                            path_as_spelled_in_scope(source_dir_info, &as_path, found.text)
                        }
                        (None, Some(_)) => None,
                    }
                    && let Some(remapped) = self.remap_file(path, kind, global_cache)
                {
                    res = remapped;
                }
                self.result_of_match(res)
            }
            MatchStatus::Failure(p) => ResultUnion::Failure(p),
            MatchStatus::NotFound => ResultUnion::NotFound,
        }
    }

    /// Directory cache keys must follow the following rules. If the rules are broken,
    /// then there will be conflicting cache entries, and trying to bust the cache may not work.
    ///
    /// When an incorrect cache key is used, this assertion will trip; ignoring it allows
    /// very very subtle cache invalidation issues to happen, which will cause modules to
    /// mysteriously fail to resolve.
    ///
    /// The rules for this changed in https://github.com/oven-sh/bun/pull/9144 after multiple
    /// cache issues were found on Windows. These issues extended to other platforms because
    /// we never checked if the cache key was following the rules.
    ///
    /// CACHE KEY RULES:
    /// A cache key must use native slashes, and must NOT end with a trailing slash.
    /// But drive roots MUST have a trailing slash ('/' and 'C:\')
    /// UNC paths, even if the root, must not have the trailing slash.
    ///
    /// The helper function bun_paths::without_trailing_sep can be used
    /// to remove the trailing slash from a path
    pub(crate) fn assert_valid_cache_key(path: &[u8]) {
        if cfg!(debug_assertions) {
            if path != bun_paths::without_trailing_sep(path) {
                panic!(
                    "Internal Assertion Failure: Invalid cache key \"{}\"\nSee Resolver.assertValidCacheKey for details.",
                    bstr::BStr::new(path)
                );
            }
        }
    }

    /// Bust the directory cache for the given path, which may end in a separator.
    pub fn bust_dir_cache(&mut self, path: &[u8]) -> bool {
        Self::bust_dir_cache_in(self.rfs(), path)
    }

    /// [`Self::bust_dir_cache`], unless the folder has the same entries as at the last call.
    pub fn bust_dir_cache_if_changed(&mut self, path: &[u8]) -> bool {
        if strings::contains_char(path, 0) {
            return false;
        }
        let path = bun_paths::without_trailing_sep(path);
        self.note_folder_version(path) && self.bust_dir_cache(path)
    }

    /// Whether the folder can have other entries than at the last call. Then the caller has to bust it.
    fn note_folder_version(&mut self, path: &[u8]) -> bool {
        let version = FolderVersion::read(path);
        if version.is_some() && self.folder_versions.get(path) == version.as_ref() {
            return false;
        }
        match version {
            Some(version) => self.folder_versions.put(path, version),
            None => _ = self.folder_versions.remove(path),
        }
        true
    }

    /// The same for the configuration files in it.
    fn note_versions_of_folder_and_config(&mut self, path: &[u8]) -> bool {
        let known = self.dir_cache.get(path);
        let has =
            |name: &[u8]| known.is_some_and(|it| it.get_entry(self.generation, name).is_some());
        let has_package_json = has(b"package.json");
        // A tsconfig.json can extend others.
        let is_outdated = has(b"tsconfig.json") || has(b"jsconfig.json");
        let package_json = bun_paths::Path::from_parts(&[path, b"package.json"]);
        self.note_folder_version(path)
            | (has_package_json && self.note_folder_version(&package_json))
            | is_outdated
    }

    /// For a file that was not found at `path`: whether the folders that lead there from `source_dir` can have changed since they were
    /// read. Then they are busted. Both paths are absolute and normalized.
    pub fn bust_dir_cache_of_new_file(&mut self, source_dir: &[u8], path: &[u8]) -> bool {
        if strings::contains_char(path, 0) {
            return false;
        }
        // `./hello` can be `./hello/index.js`.
        let is_folder = bun_sys::directory_exists_at(FD::cwd(), &bun_core::ZBox::from_bytes(path));
        let mut busted = self.bust_dir_cache_of_new_main_file(path);
        busted |= is_folder.unwrap_or(false)
            && self.note_versions_of_folder_and_config(path)
            && self.bust_dir_cache(path);
        for folder in bun_paths::ancestors(path).skip(1) {
            if !self.note_versions_of_folder_and_config(folder) || !self.bust_dir_cache(folder) {
                break;
            }
            busted = true;
            // The folder around a link knows where the link leads.
            if bun_paths::strip_prefix(folder, source_dir).is_none_or(<[u8]>::is_empty) {
                break;
            }
        }
        busted
    }

    /// The same for a file of an installed package, whose configuration files are read only once while its folder stays the same.
    fn bust_dir_cache_of_new_file_of_package(&mut self, package: &[u8], path: &[u8]) -> bool {
        if strings::contains_char(path, 0) {
            return false;
        }
        let is_folder = bun_sys::directory_exists_at(FD::cwd(), &bun_core::ZBox::from_bytes(path));
        let mut busted = is_folder.unwrap_or(false) && self.bust_dir_cache_if_changed(path);
        for folder in bun_paths::ancestors(path).skip(1) {
            if folder.len() < package.len() || !self.bust_dir_cache_if_changed(folder) {
                break;
            }
            busted = true;
        }
        busted
    }

    /// The same for the file that "main" in the package.json of `folder` names.
    fn bust_dir_cache_of_new_main_file(&mut self, folder: &[u8]) -> bool {
        let Some(main) = (self.dir_cache.get(folder))
            .and_then(|info| info.package_json)
            .and_then(|package_json| package_json.main_fields.get(&b"main"[..]))
        else {
            return false;
        };
        let main = bun_paths::Path::resolve(&[folder, &main[..]]);
        self.bust_dir_cache_of_new_file_of_package(folder, &main)
    }

    /// The same for the file that "exports" or "imports" led to in the last lookup.
    pub fn bust_dir_cache_of_new_target(&mut self) -> bool {
        // Not taken: an executable gets the code of its error from it.
        let Some(EsmFailure {
            resolution,
            lookup: Some((package_json, _)),
        }) = &self.esm_failure
        else {
            return false;
        };
        let target = bun_paths::without_leading_sep(&resolution.path);
        let Some(package) = bun_paths::dirname(package_json.source.path.text) else {
            return false;
        };
        if target.is_empty() {
            return false;
        }
        let target = bun_paths::Path::resolve(&[package, target]);
        self.bust_dir_cache_of_new_file_of_package(package, &target)
    }

    /// For a package that was not found from `source_dir`: whether it was installed or changed after the folders around it were read.
    /// Then their listings are thrown away, and so is each `DirInfo` from `source_dir` up to the folder with the `node_modules`: each holds its parent.
    pub fn bust_dir_cache_of_new_package(
        &mut self,
        source_dir: &[u8],
        specifier: &[u8],
        kind: ast::ImportKind,
    ) -> bool {
        if specifier.starts_with(b"#")
            || strings::contains_char(specifier, 0)
            || strings::contains_char(source_dir, 0)
            || !is_package_path(specifier)
            || !bun_paths::is_absolute(source_dir)
        {
            return false;
        }
        let path = path_of_specifier(specifier, kind);
        let name = match crate::package_json::Package::parse_name(&path) {
            Some(name) if !name.is_empty() => name,
            _ => return false,
        };
        // As `dir_info_cached_maybe_log` spells it.
        #[cfg(windows)]
        let source_dir = &bun_paths::Path::resolve(&[self.fs().top_level_dir(), source_dir]);
        let source_dir = bun_paths::without_trailing_sep(source_dir);
        let Some(folder) = self.find_folder_with_package(source_dir, name) else {
            return self.bust_dir_cache_of_new_global_package(name, &path, kind);
        };
        let package = bun_paths::Path::resolve(&[folder, b"node_modules", name]);
        let requested = bun_paths::Path::resolve(&[folder, b"node_modules", &path]);
        if self.finds_package_folder(source_dir, folder, package.as_bytes()) {
            return self.bust_dir_cache_of_known_package(&package, &requested);
        }
        let modules = bun_paths::Path::resolve(&[folder, b"node_modules"]);
        let around = || {
            let sources =
                bun_paths::ancestors(source_dir).take_while(|it| it.len() >= folder.len());
            let wanted =
                bun_paths::ancestors(&requested).take_while(|it| it.len() >= modules.len());
            sources.chain(wanted)
        };
        // A `source_dir` that does not exist and a package that cannot be read come here at each call.
        let mut is_outdated = false;
        for it in around() {
            is_outdated |= self.is_dir_cache_outdated(it);
        }
        if !is_outdated {
            return false;
        }
        let mut busted = false;
        for it in around() {
            busted |= self.bust_dir_cache(it);
        }
        busted
    }

    /// It may have been read while it was being installed.
    fn bust_dir_cache_of_known_package(&mut self, package: &[u8], requested: &[u8]) -> bool {
        self.bust_dir_cache_of_new_main_file(requested)
            | self.bust_dir_cache_of_new_file_of_package(package, requested)
            | self.bust_dir_cache_if_changed(package)
    }

    /// [`Self::bust_dir_cache_of_new_package`] for `NODE_PATH` and the global folders.
    fn bust_dir_cache_of_new_global_package(
        &mut self,
        name: &[u8],
        path: &[u8],
        kind: ast::ImportKind,
    ) -> bool {
        let cwd = bun_core::top_level_dir();
        // `load_package` has just asked the disk for a scoped package in `NODE_PATH`.
        let node_path = match name.starts_with(b"@") {
            true => b"",
            false => self.searched_node_path(),
        };
        let global_folders = self.searched_global_folders(kind).iter().map(Into::into);
        let mut busted = false;
        for folder in node_path_folders(node_path).chain(global_folders) {
            let package = bun_paths::Path::resolve(&[cwd, &folder, name]);
            if self.dir_cache.get(&package).is_some() {
                // Probing for an optional file of a package stays free of system calls.
                if path != name {
                    break;
                }
                busted |= self.bust_dir_cache_of_known_package(&package, &package);
            } else if bun_sys::directory_exists_at(FD::cwd(), &package).unwrap_or(false)
                && self.is_dir_cache_outdated(&package)
            {
                let requested = bun_paths::Path::resolve(&[cwd, &folder, path]);
                // The first folder that is known has a listing without the new one, which can be a link.
                for it in bun_paths::ancestors(&requested) {
                    let is_known = it.len() < package.len() && self.dir_cache.get(it).is_some();
                    busted |= self.bust_dir_cache(it);
                    if is_known {
                        break;
                    }
                }
            }
        }
        busted
    }

    fn searched_node_path(&self) -> &'a [u8] {
        let is_node = self.is_for_runtime && bun_core::node_module_flags::pretends_to_be_node();
        (self.env_loader())
            .and_then(|env| env.get(b"NODE_PATH"))
            .filter(|_| has_global_paths() || !is_node)
            .unwrap_or(b"")
    }

    fn searched_global_folders(&self, kind: ast::ImportKind) -> &'static [Vec<u8>] {
        // Looked for once, unlike in Node.js: they rarely exist, and every failed require() gets here.
        static GLOBAL_FOLDERS: std::sync::LazyLock<Vec<Vec<u8>>> = std::sync::LazyLock::new(|| {
            global_folders()
                .filter(|path| bun_sys::exists(path))
                .collect()
        });
        let is_searched = has_global_paths()
            && self.is_for_runtime
            && !self.skips_global_folders
            && matches!(
                kind,
                ast::ImportKind::Require | ast::ImportKind::RequireResolve
            );
        if is_searched { &GLOBAL_FOLDERS } else { &[] }
    }

    /// The nearest folder around `source_dir` where the disk has the package in `node_modules`.
    /// Package managers install beside a package.json or where a `node_modules` is already, so nothing is asked of the other folders.
    /// An executable reads no package.json, and the program may run in the folder of its user.
    fn find_folder_with_package<'d>(
        &mut self,
        source_dir: &'d [u8],
        name: &[u8],
    ) -> Option<&'d [u8]> {
        let mut folders: Vec<&'d [u8]> = Vec::new();
        if self.opts.load_package_json {
            let known = self.read_dir_info_ignore_error(source_dir);
            let known = core::iter::successors(known, |info| info.parent)
                .filter(|info| info.package_json.is_some() || info.has_node_modules())
                .map(|info| bun_paths::without_trailing_sep(info.abs_path));
            folders.extend(known);
        }
        match folders.first().copied() {
            None => folders.extend(bun_paths::ancestors(source_dir)),
            Some(first) if first != source_dir => folders.insert(0, source_dir),
            Some(_) => {}
        }
        let is_installed_in = |folder: &&[u8]| {
            let package = bun_paths::Path::from_parts(&[*folder, b"node_modules", name]);
            bun_paths::basename(folder) != b"node_modules"
                && bun_sys::directory_exists_at(FD::cwd(), &package).unwrap_or(false)
        };
        folders.into_iter().find(is_installed_in)
    }

    /// Whether the caches know `package`, which lies in the `node_modules` of `folder`, and lead there from `source_dir`.
    fn finds_package_folder(&mut self, source_dir: &[u8], folder: &[u8], package: &[u8]) -> bool {
        let mut around = self.read_dir_info_ignore_error(source_dir);
        while let Some(info) = around
            && bun_paths::without_trailing_sep(info.abs_path) != folder
        {
            around = info.parent;
        }
        around.is_some_and(|info| info.has_node_modules())
            && self.read_dir_info_ignore_error(package).is_some()
    }

    /// Whether reading `path` again can make a difference. Then the caller has to bust it.
    fn is_dir_cache_outdated(&mut self, path: &[u8]) -> bool {
        let Some(info) = self.read_dir_info_ignore_error(path) else {
            return (self.rfs().open_dir(path).map(bun_sys::Dir::from_fd)).is_ok();
        };
        let has_lost_parent = bun_paths::dirname(path).is_some_and(|parent| {
            !(info.parent.zip(self.dir_cache.get(parent))).is_some_and(|(a, b)| core::ptr::eq(a, b))
        });
        self.note_folder_version(path) || has_lost_parent
    }

    /// How many folders were busted, by any thread. A lookup that failed has to be repeated if this has changed since it began:
    /// another thread can have busted the listing that it saw, and then `bust_dir_cache` finds nothing to remove.
    pub fn dir_cache_bust_count() -> usize {
        DIR_CACHE_BUST_COUNT.load(Ordering::Relaxed)
    }

    /// [`Self::bust_dir_cache`] without a resolver: both caches are process-wide.
    pub fn bust_dir_cache_in(fs: &Fs::file_system::RealFS, path: &[u8]) -> bool {
        let path = bun_paths::without_trailing_sep(path);
        Self::assert_valid_cache_key(path);
        // One critical section: while a `DirInfo` is cached, its listing has not been busted.
        let mut entries_map = fs.entries.lock();
        let first_bust = entries_map.remove(path);
        let second_bust = DirInfo::hash_map_instance().remove(path);
        if first_bust || second_bust {
            // The locks of the caches order this with a lookup that saw what was removed.
            DIR_CACHE_BUST_COUNT.fetch_add(1, Ordering::Relaxed);
        }
        drop(entries_map);
        bun_core::scoped_log!(
            ResolverDev,
            "Bust {} = {}, {}",
            bstr::BStr::new(path),
            first_bust,
            second_bust
        );
        first_bust || second_bust
    }

    /// bust both the named file and a parent directory, because `./hello` can resolve
    /// to `./hello.js` or `./hello/index.js`
    pub fn bust_dir_cache_from_specifier(
        &mut self,
        import_source_file: &[u8],
        specifier: &[u8],
        kind: ast::ImportKind,
    ) -> bool {
        if bun_paths::is_absolute(specifier) {
            return self.bust_dir_cache_and_parent(specifier);
        }

        if !bun_paths::is_absolute(import_source_file) {
            return false;
        }
        if !(specifier.starts_with(b"./") || specifier.starts_with(b"../")) {
            return self.bust_dir_cache_for_new_node_modules(import_source_file);
        }
        let specifier = path_of_specifier(specifier, kind);
        let joined = bun_paths::Path::resolve(&[import_source_file, b"..", &specifier]);
        self.bust_dir_cache_and_parent(&joined)
    }

    /// The first dependency of the package of `file` makes a "node_modules" that its `DirInfo` lacks.
    fn bust_dir_cache_for_new_node_modules(&mut self, file: &[u8]) -> bool {
        // A plugin can write `/` in the path of a file.
        #[cfg(windows)]
        let file = &bun_paths::Path::resolve(&[file]);
        let cached = self.dir_cache.get_or_put(bun_paths::dirname_or_root(file));
        let dirs = core::iter::successors(cached.value(), |dir| dir.parent);
        let Some(package) = (dirs.clone())
            .find(|dir| dir.package_json.is_some_and(|pkg| !pkg.name.is_empty()))
            .filter(|dir| !dir.has_node_modules())
        else {
            return false;
        };
        let node_modules = bun_paths::Path::resolve(&[package.abs_path, b"node_modules"]);
        if !matches!(
            bun_sys::exists_at_type(FD::cwd(), &node_modules),
            Ok(bun_sys::ExistsAtType::Directory)
        ) {
            return false;
        }
        // Each of these leads to the stale one through `parent`.
        for dir in dirs.take_while(|dir| !core::ptr::eq(*dir, package)) {
            self.bust_dir_cache(dir.abs_path);
        }
        self.bust_dir_cache(package.abs_path);
        true
    }

    fn bust_dir_cache_and_parent(&mut self, path: &[u8]) -> bool {
        let a = bun_paths::dirname(path).is_some_and(|dir| self.bust_dir_cache(dir));
        let b = self.bust_dir_cache(path);
        a || b
    }

    pub(crate) fn load_node_modules(
        &mut self,
        import_path: &[u8],
        kind: ast::ImportKind,
        dir_info: DirInfoRef,
        global_cache: GlobalCache,
        written_in: WrittenIn,
        out: &mut MatchResult,
    ) -> MatchStatus {
        // First, check path overrides from the nearest enclosing TypeScript "tsconfig.json" file
        let as_written = kind.is_entry_point() && written_in == WrittenIn::Code;
        for dir in [self.real_dir_of_preserved_link(dir_info), Some(dir_info)] {
            if let Some(dir) = dir
                && let Some(tsconfig) = self.enclosing_tsconfig_json(dir)
                && (self.load_via_tsconfig(&tsconfig, import_path, kind, as_written, out))
                    .is_success()
            {
                if !Self::tsconfig_yields_to_packages(&tsconfig, dir, import_path, out)
                    || !self.is_installed(import_path, kind, dir_info, written_in)
                {
                    self.keep_behind_preserved_link(dir_info, out);
                    return MatchStatus::Success;
                }
                *out = MatchResult::default();
            }
        }
        self.load_package(import_path, kind, dir_info, global_cache, written_in, out)
    }

    fn is_installed(
        &mut self,
        import_path: &[u8],
        kind: ast::ImportKind,
        dir_info: DirInfoRef,
        written_in: WrittenIn,
    ) -> bool {
        let (no_install, out) = (GlobalCache::disable, &mut MatchResult::default());
        (self.load_package(import_path, kind, dir_info, no_install, written_in, out)).is_success()
    }

    fn load_via_tsconfig(
        &mut self,
        tsconfig: &TSConfigJSON,
        import_path: &[u8],
        kind: ast::ImportKind,
        as_written: bool,
        out: &mut MatchResult,
    ) -> MatchStatus {
        // Try path substitutions first
        if tsconfig.paths.count() > 0
            && (self.match_tsconfig_paths(tsconfig, import_path, kind, as_written, out))
                .is_success()
        {
            return MatchStatus::Success;
        }

        // Try looking up the path relative to the base URL
        if tsconfig.has_base_url()
            && let Some(abs) = abs_path_in(
                bufs!(load_as_file_or_directory_via_tsconfig_base_path),
                &[
                    &tsconfig.base_url,
                    &path_for_tsconfig(import_path, as_written),
                ],
            )
            && self.load_as_file_or_directory(abs, kind, out).is_success()
        {
            return MatchStatus::Success;
        }
        MatchStatus::NotFound
    }

    /// Whether the package that Node.js would load goes before what `tsconfig` has `found`.
    fn tsconfig_yields_to_packages(
        tsconfig: &TSConfigRef,
        dir_info: DirInfoRef,
        import_path: &[u8],
        found: &MatchResult,
    ) -> bool {
        // esbuild has no tsconfig.json inside node_modules at all, but Bun programs rely on it there.
        if !dir_info.is_inside_node_modules() {
            return false;
        }
        // A package's own is for its sources, which Bun runs as they are.
        if matches!(tsconfig, TSConfigRef::OfDirectory(it) if it.is_inside_node_modules()) {
            // JavaScript in the top folder of the key's file is one of the sources, and shares their copy.
            let is_among_sources = || {
                core::iter::successors(Some(dir_info), |dir| dir.parent)
                    .take_while(|dir| dir.package_json.is_none())
                    .last()
                    .is_some_and(|top| {
                        bun_paths::strip_prefix(found.path_pair.primary.text, top.abs_path)
                            .is_some()
                    })
            };
            // A key for its own name, its "imports" or a file of another package would load a second copy.
            let is_alias_within = |dir: DirInfoRef| {
                tsconfig.has_paths_key_for(import_path)
                    && bun_paths::strip_prefix(found.path_pair.primary.text, dir.abs_path).is_some()
                    && dir.enclosing_package_json.map(|pkg| &*pkg.name)
                        != Package::parse_name(import_path)
                    && (!import_path.starts_with(b"#") || is_among_sources())
            };
            return !dir_info.flags.contains(DirInfo::Flag::HasPackageSources)
                && !core::iter::successors(Some(dir_info), |dir| dir.parent)
                    .find(|dir| dir.tsconfig_json.is_some())
                    .is_some_and(is_alias_within);
        }
        // With the program's, its dependencies get the same "react" as it does.
        !tsconfig.has_paths_key_for(import_path) && !found.path_pair.primary.is_node_module()
    }

    fn load_package(
        &mut self,
        import_path: &[u8],
        kind: ast::ImportKind,
        _dir_info: DirInfoRef,
        global_cache: GlobalCache,
        written_in: WrittenIn,
        out: &mut MatchResult,
    ) -> MatchStatus {
        let mut dir_info: DirInfoRef = _dir_info;
        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Searching for {} in \"node_modules\" directories starting from \"{}\"",
                bstr::BStr::new(import_path),
                bstr::BStr::new(dir_info.abs_path)
            ));
        }
        let mut indented = Indented::new(self);
        let this = &mut *indented;

        // Find the parent directory with the "package.json" file
        let enclosing_package = core::iter::successors(Some(dir_info), |dir| dir.parent)
            .find_map(|dir| Some((dir, dir.package_json?)));

        // Check for subpath imports: https://nodejs.org/api/packages.html#subpath-imports
        if let Some((package_dir, package_json)) = enclosing_package
            && import_path.starts_with(b"#")
            && written_in != WrittenIn::ImportsField
            && package_json.imports.is_some()
        {
            return this.load_package_imports(import_path, package_dir, kind, global_cache, out);
        }

        let mut subpath_buf = [0; 512];
        let esm_ = Package::parse(import_path, &mut subpath_buf);
        let as_path: &[u8] = &path_in_node_modules(import_path, kind, written_in);
        let query = PackageQuery {
            esm: esm_,
            as_path,
            kind,
            global_cache,
            written_in,
        };

        let source_dir_info = dir_info;
        let mut any_node_modules_folder = false;
        let use_node_module_resolver = global_cache != GlobalCache::force;

        if use_node_module_resolver {
            // https://nodejs.org/api/packages.html#packages_self_referencing_a_package_using_its_name
            if let Some((package_dir, package_json)) = enclosing_package
                && Package::parse_name(import_path) == Some(&package_json.name)
                && let Some(esm) = esm_
                // `DirInfo::parent` still leads to what `bust_dir_cache` removed.
                && let Ok(Some(package_dir)) = this.dir_info_cached(package_dir.abs_path)
                && let Some(status) = this.esm_resolve_algorithm(esm, package_dir, kind, out)
            {
                return status;
            }

            // Then check for the package in any enclosing "node_modules" directories
            loop {
                // Skip directories that are themselves called "node_modules", since we
                // don't ever want to search for "node_modules/node_modules"
                if dir_info.has_node_modules() {
                    any_node_modules_folder = true;
                    let abs_dir = [dir_info.abs_path, b"node_modules"];
                    if let Some(status) = this.try_to_resolve_package(abs_dir, &query, out) {
                        return status;
                    }
                }

                match dir_info.parent {
                    Some(p) => dir_info = p,
                    None => break,
                }
            }

            // The walk ended at a package in the global cache, which has no parent directory info.
            // Any `node_modules` seen on the way came in its tarball, so auto-install stays on.
            if (dir_info.package_json)
                .is_some_and(|package_json| package_json.package_manager_package_id.is_some())
            {
                any_node_modules_folder = false;
            }
        }

        // try resolve from `NODE_PATH`
        // https://nodejs.org/api/modules.html#loading-from-the-global-folders
        let node_path = this.searched_node_path();
        if !node_path.is_empty() {
            let cwd = bun_core::top_level_dir();
            for path in node_path_folders(node_path) {
                // The cache would go on missing a scope that the running program installs.
                let is_missing = |name: &[u8]| {
                    if this.care_about_path_attributes || !name.starts_with(b"@") {
                        return false;
                    }
                    let dir = bun_paths::Path::resolve(&[cwd, &path, name]);
                    let known = this.dir_cache.get_or_put(&dir);
                    if known.value().is_some() {
                        return false;
                    }
                    if !bun_sys::exists_z(&dir) {
                        return true;
                    }
                    if known.has_checked_if_exists() {
                        let scope = bun_paths::dirname_or_root(&dir).len();
                        let requested = bun_paths::Path::resolve(&[cwd, &path, as_path]);
                        for missed in bun_paths::ancestors(requested.as_bytes())
                            .take_while(|it| it.len() >= scope)
                        {
                            Self::bust_dir_cache_in(this.rfs(), missed);
                        }
                    }
                    false
                };
                let esm = esm_.filter(|esm| esm.version.is_empty() && !is_missing(esm.name));
                let query = PackageQuery { esm, ..query };
                let status = match this.try_to_resolve_package([&path, b""], &query, out) {
                    // NODE_PATH often names source folders, so unlike in Node.js "exports" hides no file here.
                    Some(MatchStatus::NotFound) => {
                        let query = PackageQuery { esm: None, ..query };
                        this.try_to_resolve_package([&path, b""], &query, out)
                    }
                    status => status,
                };
                if let Some(status) = status {
                    return status;
                }
            }
        }

        for folder in this.searched_global_folders(kind) {
            if let Some(status) = this.try_to_resolve_package([folder, b""], &query, out) {
                return status;
            }
        }

        dir_info = source_dir_info;

        // this is the magic!
        if global_cache.can_use(any_node_modules_folder)
            && this.use_package_manager()
            && let Some(esm_ref) = esm_.as_ref()
            && strings::is_npm_package_name(esm_ref.name)
            // `require("a/b\\c")` misses what the project has under `a/b/c`.
            && (cfg!(windows) || !strings::contains_char(as_path, b'\\'))
        {
            let esm = esm_ref.with_auto_version();
            'load_module_from_cache: {
                // If the source directory doesn't have a node_modules directory, we can
                // check the global cache directory for a package.json file.
                //
                // NOTE (Stacked Borrows): `get_package_manager` returns the
                // `*mut dyn AutoInstaller` raw pointer; the body below re-borrows
                // `self` for `enqueue_dependency_to_resolve` / `debug_logs` /
                // `log`. The PackageManager lives in a separate allocation, so
                // derive a raw pointer once and re-borrow per use — disjoint
                // from `self`'s storage.
                let manager = this.get_package_manager_for(source_dir_info.abs_path);
                let manager_ptr: *mut dyn AutoInstaller = match manager {
                    Ok(pm) => pm,
                    Err(err) => {
                        // One-time init reads the top-level directory, which
                        // can fail at runtime (cwd deleted, EACCES, a dropped
                        // network drive). Report it as a catchable resolve
                        // error; the `Metadata::Resolve` msg carries the text
                        // for `import.meta.resolveSync` & co.
                        let top_level_dir = this.fs().top_level_dir();
                        let off_because = match err {
                            crate::Error::SecurityScannerConfigured => {
                                Some("a security scanner is configured")
                            }
                            crate::Error::UnreadableConfig => {
                                Some("a package.json or bunfig.toml cannot be read or parsed")
                            }
                            _ => None,
                        };
                        let log = this.log;
                        let add = |text: core::fmt::Arguments<'_>| {
                            log.add_resolve_error(
                                None,
                                bun_ast::Range::NONE,
                                text,
                                import_path,
                                kind,
                                bun_ast::Error::ModuleNotFound,
                            );
                        };
                        match off_because {
                            Some(reason) => add(format_args!(
                                "Cannot find package \"{}\": auto-install is off because {}. Run \"bun install\"",
                                bstr::BStr::new(import_path),
                                reason
                            )),
                            None => add(format_args!(
                                "Cannot read directory \"{}\": {} while resolving \"{}\"",
                                bstr::BStr::new(top_level_dir),
                                bstr::BStr::new(err.name()),
                                bstr::BStr::new(import_path)
                            )),
                        }
                        return MatchStatus::Failure(err);
                    }
                };
                macro_rules! manager {
                    () => {
                        // SAFETY: re-borrowed narrowly per use; PackageManager outlives resolver.
                        unsafe { &mut *manager_ptr }
                    };
                }
                let mut dependency_version = Dependency::Version::default();
                let mut dependency_behavior = Dependency::Behavior::PROD;
                let installed_buf: Vec<u8>;
                let mut string_buf: &[u8] = esm.version;
                // The directory of the project's package.json that lists the package. A relative
                // path in the dependency's version, as in `file:../foo`, is resolved from here.
                let mut package_json_dir: Option<&[u8]> = None;

                // const initial_pending_tasks = manager.pending_tasks;
                let listed_package_id: Option<Install::PackageID> = 'brk: {
                    // A version in the import specifier takes priority over package.json and the
                    // lockfile.
                    let mut listing_dir = esm_ref.version.is_empty().then_some(dir_info);
                    // Walk up from the source directory to the nearest package.json that lists the
                    // package.
                    while let Some(dir) = listing_dir
                        && let Some(package_json) = dir.package_json_for_dependencies
                    {
                        // check if this package.json was already added to the lockfile
                        // and try to look up the dependency from there
                        let id_in_lockfile = package_json.package_manager_package_id.get();

                        let dependencies_list: &[Dependency::Dependency] =
                            if let Some(id) = id_in_lockfile {
                                let dependencies = manager!().lockfile_package_dependencies(id);

                                // try to find this package name in the dependencies of the enclosing package
                                string_buf = manager!().lockfile_string_bytes();
                                dependencies.get(manager!().lockfile_dependencies_buf())
                            } else {
                                // If you don't specify a version, default to the one chosen in your package.json
                                string_buf = &package_json.dependencies.source_buf;
                                package_json.dependencies.map.values()
                            };

                        for (dependency_id, dependency) in dependencies_list.iter().enumerate() {
                            if !strings::eql_long(dependency.name.slice(string_buf), esm.name) {
                                continue;
                            }

                            dependency_version = dependency.version.clone();
                            dependency_behavior = dependency.behavior;

                            if let Some(id) = id_in_lockfile {
                                let resolutions = manager!().lockfile_package_resolutions(id);

                                // found it!
                                break 'brk resolutions.get(manager!().lockfile_resolutions_buf())
                                    [dependency_id]
                                    .get();
                            }

                            if !package_json.source.path.is_node_module() {
                                package_json_dir =
                                    bun_paths::dirname(package_json.source.path.text);
                            }
                            break 'brk None;
                        }

                        let installed = package_json.installed_dependency_versions(esm.name);
                        for (range, behavior) in installed.filter(|_| id_in_lockfile.is_none()) {
                            let buf = [esm.name, range].concat();
                            let (name, range) = buf.split_at(esm.name.len());
                            let version = bun_removable_features::call_removable!(
                                Install,
                                Abort,
                                __bun_resolver_parse_dependency,
                                Semver::String::init(&buf, name),
                                Semver::semver_string::Builder::string_hash(name),
                                range,
                                &Semver::SlicedString::init(&buf, range),
                                Some(this.log),
                            );
                            if let Some(version) = version {
                                dependency_version = version;
                                dependency_behavior = behavior;
                                installed_buf = buf;
                                string_buf = &installed_buf;
                                break 'brk None;
                            }
                        }

                        listing_dir =
                            core::iter::successors(dir.parent, |up| up.parent).find(|up| {
                                up.package_json_for_dependencies
                                    .is_none_or(|it| !core::ptr::eq(it, package_json))
                            });
                    }

                    // If we get here, it means that the lockfile doesn't have this package at all.
                    // we know nothing
                    break 'brk None;
                };

                // Now, there are two possible states:
                // 1) We have resolved the package ID, either from the
                //    lockfile globally OR from the particular package.json
                //    dependencies list
                //
                // 2) We parsed the Dependency.Version but there is no
                //    existing resolved package ID

                // If its an exact version, we can just immediately look it up in the global cache and resolve from there
                // If the resolved package ID is _not_ invalid, we can just check

                // If this returns null, then it means we need to *resolve* the package
                // Even after resolution, we might still need to download the package
                // There are two steps here! Two steps!
                let package_dir_info = 'package_dir_info: {
                    // A workspace, a `file:` folder or a `link:` target is loaded from where it is
                    // on disk, so there is nothing to resolve or download.
                    if listed_package_id.is_none()
                        && esm_ref.version.is_empty()
                        && let Some(folder) = manager!().project_folder(
                            esm.name,
                            &dependency_version,
                            string_buf,
                            package_json_dir,
                        )
                    {
                        let found = this.dir_info_cached(&folder);
                        if !matches!(found, Ok(Some(_))) {
                            this.log.add_error_fmt(
                                None,
                                bun_ast::Loc::EMPTY,
                                format_args!(
                                    "\"{}@{}\": folder \"{}\" does not exist",
                                    bstr::BStr::new(esm.name),
                                    bstr::BStr::new(dependency_version.literal.slice(string_buf)),
                                    bstr::BStr::new(folder.as_bytes()),
                                ),
                            );
                        }
                        break 'package_dir_info found;
                    }

                    let (resolved_package_id, resolution) = 'brk: {
                        if let Some(id) = listed_package_id {
                            break 'brk (id, manager!().lockfile_package_resolution(id));
                        }

                        if dependency_version.tag() == Dependency::version::Tag::Uninitialized {
                            let sliced_string =
                                Semver::SlicedString::init(esm.version, esm.version);
                            string_buf = esm.version;
                            dependency_version = match manager!().parse_dependency(
                                Semver::String::init(esm.name, esm.name),
                                None,
                                esm.version,
                                &sliced_string,
                                Some(this.log),
                            ) {
                                Some(v) => v,
                                None => break 'load_module_from_cache,
                            };
                        }

                        if let Some(id) =
                            manager!().lockfile_resolve(esm.name, &dependency_version, string_buf)
                        {
                            break 'brk (id, manager!().lockfile_package_resolution(id));
                        }

                        // unsupported or not found dependency, we might need to install it to the cache
                        match this.enqueue_dependency_to_resolve(
                            package_json_dir,
                            &esm,
                            dependency_behavior,
                            &dependency_version,
                            string_buf,
                        ) {
                            Some(res) => break 'brk res,
                            // The registry has no such package or version, or the install failed.
                            // The reason is already in the log.
                            None => {
                                return MatchStatus::NotFound;
                            }
                        }
                    };

                    let found = manager!().path_for_resolution(resolved_package_id, &resolution);
                    let dir_path_for_resolution = match found {
                        Ok(p) => p,
                        Err(err) => {
                            // `path_for_resolution` downloads a missing package itself. One that is
                            // `Done` and still has no folder is disabled (not for this platform).
                            if err == bun_core::Error::FileNotFound
                                && manager!().get_preinstall_state(resolved_package_id)
                                    == Install::PreinstallState::Done
                            {
                                // NOTE: `MatchResult.path_pair` is `Path<'static>`;
                                // intern `import_path` so the disabled-module record
                                // outlives this frame.
                                let interned = Fs::file_system::DirnameStore::instance()
                                    .append_slice(import_path)
                                    .unwrap_or_oom();
                                let mut path = Fs::Path::init(interned);
                                path.is_disabled = true;
                                *out = MatchResult {
                                    path_pair: PathPair {
                                        primary: path,
                                        secondary: None,
                                    },
                                    ..Default::default()
                                };
                                return MatchStatus::Success;
                            }

                            // The reason is already in the log.
                            return MatchStatus::NotFound;
                        }
                    };

                    // The path is empty for a resolution that has no folder in the cache, such as a
                    // git checkout.
                    if dir_path_for_resolution.is_empty() {
                        return MatchStatus::NotFound;
                    }

                    this.dir_info_for_resolution(&dir_path_for_resolution, resolved_package_id)
                };

                match package_dir_info {
                    Ok(dir_info_to_use_) => {
                        if let Some(pkg_dir_info) = dir_info_to_use_ {
                            if let Some(status) =
                                this.esm_resolve_algorithm(esm, pkg_dir_info, kind, out)
                            {
                                return status;
                            }

                            let Some(abs_path) = abs_path_in(
                                bufs!(node_modules_check),
                                &[
                                    pkg_dir_info.abs_path,
                                    &path_in_node_modules(esm.subpath, kind, written_in),
                                ],
                            ) else {
                                return MatchStatus::NotFound;
                            };
                            let abs_path: &[u8] = abs_path;
                            if let Some(debug) = this.debug_logs.as_mut() {
                                debug.add_note_fmt(format_args!(
                                    "Checking for a package in the directory \"{}\"",
                                    bstr::BStr::new(abs_path)
                                ));
                            }

                            if this
                                .load_as_file_or_directory(abs_path, kind, out)
                                .is_success()
                            {
                                return MatchStatus::Success;
                            }
                        }
                    }
                    Err(err) => {
                        return MatchStatus::Failure(err);
                    }
                }
            }
        }

        MatchStatus::NotFound
    }

    /// Looks for the package in the directory that `abs_dir` joins to. `None`: the search goes on.
    fn try_to_resolve_package(
        &mut self,
        abs_dir: [&[u8]; 2],
        query: &PackageQuery<'_>,
        out: &mut MatchResult,
    ) -> Option<MatchStatus> {
        let kind = query.kind;
        let parts = [abs_dir[0], abs_dir[1], query.as_path];
        let copy;
        let mut abs_path: &[u8] = abs_path_in(bufs!(node_modules_check), &parts)?;
        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Checking for a package in the directory \"{}\"",
                bstr::BStr::new(abs_path)
            ));
        }

        let mut scope = self.extension_order_scope();
        let this = &mut *scope;

        // Try node's new package resolution rules
        if let Some(esm) = query.esm
            // This join can fail even though `abs_path` fit, because `<name>/..` normalizes to a shorter path.
            && let Some(abs_package_path) = abs_path_in(
                bufs!(esm_absolute_package_path),
                &[abs_dir[0], abs_dir[1], esm.name],
            )
            && let Ok(Some(pkg_dir_info)) = this.dir_info_cached(abs_package_path)
        {
            // Check the "exports" map
            if let Some(status) = this.esm_resolve_algorithm(esm, pkg_dir_info, kind, out) {
                return Some(status);
            }

            if abs_dir[1] == b"node_modules" {
                this.extension_order = this.opts.extension_order.kind(kind, true);
            }

            // Check the "browser" map
            match this.check_browser_map(pkg_dir_info, abs_path, BrowserPathKind::AbsolutePath) {
                None => {}
                // `"./a": "pkg/a"` would never end.
                Some(Remapped::To { path, .. })
                    if query.written_in != WrittenIn::Code && is_package_path(path) => {}
                Some(remapped) => {
                    // Looking for another package reuses the buffer of `abs_path`.
                    copy = abs_path.to_vec();
                    abs_path = &copy;
                    let status =
                        this.load_remapped(abs_path, remapped, kind, query.global_cache, out);
                    if status.is_success() {
                        out.is_remapped |=
                            matches!(remapped, Remapped::To { path, .. } if !is_package_path(path));
                        return Some(status);
                    }
                }
            }
        }

        // Try node's old package resolution rules
        Some(this.load_as_file_or_directory(abs_path, kind, out)).filter(MatchStatus::is_success)
    }

    /// `None` if the package in `pkg_dir_info` has no "exports" map.
    fn esm_resolve_algorithm(
        &mut self,
        esm: Package<'_>,
        pkg_dir_info: DirInfoRef,
        kind: ast::ImportKind,
        out: &mut MatchResult,
    ) -> Option<MatchStatus> {
        let package_json = pkg_dir_info.package_json?;
        let exports_map = package_json.exports.as_ref()?;

        let mut scope = self.extension_order_scope();
        let this = &mut *scope;
        this.extension_order = this.opts.extension_order.kind(kind, true);

        // Some popular packages forget to include the extension in their
        // exports map, so we try again without the extension.
        //
        // This is useful for browser-like environments
        // where you want a file extension in the URL
        // pathname by convention. Vite does this.
        //
        // React is an example of a package that doesn't include file extensions.
        // {
        //     "exports": {
        //         ".": "./index.js",
        //         "./jsx-runtime": "./jsx-runtime.js",
        //     }
        // }
        //
        // We limit this behavior just to ".js" files.
        let without_js = (esm.subpath.strip_suffix(b".js")).filter(|it| !it.ends_with(b"/"));
        for subpath in core::iter::once(esm.subpath).chain(without_js) {
            // Resolve against the path "/", then join it with the absolute
            // directory path. This is done because ESM package resolution uses
            // URLs while our path resolution uses file system paths. We don't
            // want problems due to Windows paths, which are very unlike URL
            // paths. We also want to avoid any "%" characters in the absolute
            // directory path accidentally being interpreted as URL escapes.
            let esm_resolution = ESModule {
                conditions: this.opts.conditions.of_exports(kind),
                debug_logs: this.debug_logs.as_mut(),
                stack_check: StackCheck::init(),
            }
            .resolve(b"/", subpath, &exports_map.root);

            let status = this.handle_esm_resolution(
                esm_resolution,
                pkg_dir_info.abs_path,
                kind,
                package_json,
                esm.subpath,
                out,
            );
            if status.is_success() {
                return Some(status);
            }
        }

        // if they hid "package.json" from "exports", still allow importing it.
        if esm.subpath == b"./package.json" {
            *out = MatchResult {
                path_pair: PathPair {
                    primary: Path::init(package_json.source.path.text),
                    secondary: None,
                },
                dirname_fd: pkg_dir_info.get_file_descriptor(),
                package_json: Some(package_json),
                ..Default::default()
            };
            return Some(MatchStatus::Success);
        }

        Some(MatchStatus::NotFound)
    }

    fn dir_info_for_resolution(
        &mut self,
        dir_path_maybe_trail_slash: &[u8],
        package_id: Install::PackageID,
    ) -> crate::CrateResult<Option<DirInfoRef>> {
        debug_assert!(self.package_manager.is_some());

        let dir_path = bun_paths::without_trailing_sep(dir_path_maybe_trail_slash);

        Self::assert_valid_cache_key(dir_path);
        let dir_cache_info_result = self.dir_cache.get_or_put(dir_path);
        if let Some(dir_info) = dir_cache_info_result.value() {
            // we've already looked up this package before
            return Ok(Some(dir_info));
        }
        // Hold the `entries` lock across the in-place `DirEntry` rewrite below and
        // the `dir_info_uncached` call, mirroring `dir_info_cached_miss`: the
        // route loaders iterate the `DirEntry.data` map under this lock.
        let mut entries_map = self.rfs().entries.lock();
        let mut cached_dir_entry_result = entries_map.get_or_put(dir_path);

        let open_dir = match bun_sys::open_dir_for_iteration(FD::cwd(), dir_path) {
            Ok(d) => d,
            Err(err) => {
                // TODO: handle this error better
                let _ = self.log.add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!("Unable to open directory: {}", bstr::BStr::new(err.name())),
                );
                return Err(err.into());
            }
        };
        let close_dir = bun_sys::CloseOnDrop::new(open_dir);

        let dir_entries_option =
            match entries_map.fresh_listing(&cached_dir_entry_result, self.generation) {
                Some(cached) => cached,
                None => {
                    let listing = entries_map.read_listing(
                        &mut cached_dir_entry_result,
                        dir_path,
                        self.generation,
                        open_dir,
                        self.store_fd,
                    )?;
                    if self.store_fd {
                        let _stored = close_dir.into_raw();
                    }
                    listing
                }
            };

        // SAFETY: ARENA — `dir_entries_option` is a slot in `rfs.entries` (BSSMap) and
        // outlives the resolver. Hoist the `&'static [u8] dir` read out so no `&EntriesOption`
        // temporary is live when the raw `*mut` is passed below (avoids a needless Unique
        // retag that would pop the shared tag mid-argument-list under Stacked Borrows).
        let dir_entries_dir = unsafe { &*dir_entries_option }.entries().dir;
        self.dir_info_uncached(
            &mut entries_map,
            dir_entries_dir,
            // already `*mut EntriesOption` — pass raw, no intermediate `&mut` retag
            dir_entries_option,
            &dir_cache_info_result,
            cached_dir_entry_result.index,
            // Packages in the global disk cache are top-level, we shouldn't try
            // to check for a parent package.json
            None,
            open_dir,
            Some(package_id),
        )
        .map(Some)
    }

    fn enqueue_dependency_to_resolve(
        &mut self,
        package_json_dir: Option<&[u8]>,
        esm: &crate::package_json::Package<'_>,
        behavior: Dependency::Behavior,
        version: &Dependency::Version,
        version_buf: &[u8],
    ) -> Option<(Install::PackageID, Resolution)> {
        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Enqueueing pending dependency \"{}@{}\"",
                bstr::BStr::new(esm.name),
                bstr::BStr::new(esm.version)
            ));
        }

        // NOTE: see `manager_ptr` note in `load_node_modules` — split the
        // `&mut self` borrow by holding the PackageManager via raw pointer.
        // Init failure is unreachable in practice (`load_node_modules`
        // initialized the manager before calling here), but propagate rather
        // than unwrap so the invariant isn't load-bearing for safety.
        let pm_ptr: *mut dyn AutoInstaller = self.get_package_manager().ok()?;
        macro_rules! pm {
            () => {
                // SAFETY: PackageManager lives in a separate allocation; disjoint from `self`.
                unsafe { &mut *pm_ptr }
            };
        }
        // we should never be trying to resolve a dependency that is already resolved
        debug_assert!(
            pm!()
                .lockfile_resolve(esm.name, version, version_buf)
                .is_none()
        );

        // All packages are enqueued to the root
        // because we download all the npm package dependencies
        match pm!().enqueue_dependency_to_root(
            esm.name,
            version,
            version_buf,
            package_json_dir,
            behavior,
        ) {
            Install::EnqueueResult::Resolution {
                package_id,
                resolution,
            } => Some((package_id, resolution)),
            Install::EnqueueResult::NotFound | Install::EnqueueResult::Failure(_) => None,
        }
    }

    fn handle_esm_resolution(
        &mut self,
        mut esm_resolution: crate::package_json::Resolution,
        abs_package_path: &[u8],
        kind: ast::ImportKind,
        package_json: &'static PackageJSON,
        key: &[u8],
        out: &mut MatchResult,
    ) -> MatchStatus {
        use crate::package_json::Status;
        if self.is_for_runtime
            && bun_core::node_module_flags::pretends_to_be_node()
            && esm_resolution.status == Status::ExactEndsWithStar
            && strings::contains(key, b"//")
        {
            self.findings.double_slash_warning.get_or_insert_with(|| {
                crate::node_error::double_slash_warning(package_json, key, &esm_resolution.path)
            });
            // No extension is guessed for it.
            esm_resolution.status = Status::Exact;
        }
        let status = self.load_esm_resolution(
            &mut esm_resolution,
            abs_package_path,
            kind,
            package_json,
            out,
        );
        if !status.is_success() {
            self.findings.refusal.get_or_insert_with(|| {
                let map = match key.starts_with(b"#") {
                    true => &package_json.imports,
                    false => &package_json.exports,
                };
                let path = package_json.source.path.text;
                Box::new(Refusal::new(&esm_resolution, path, map.as_ref(), key))
            });
            self.esm_failure.get_or_insert_with(|| EsmFailure {
                resolution: esm_resolution,
                lookup: Some((package_json, key.into())),
            });
        }
        status
    }

    fn load_esm_resolution(
        &mut self,
        esm_resolution: &mut crate::package_json::Resolution,
        abs_package_path: &[u8],
        kind: ast::ImportKind,
        package_json: &'static PackageJSON,
        out: &mut MatchResult,
    ) -> MatchStatus {
        use crate::package_json::Status;
        if !((matches!(
            esm_resolution.status,
            Status::Inexact | Status::Exact | Status::ExactEndsWithStar
        )) && !esm_resolution.path.is_empty()
            && esm_resolution.path[0] == SEP)
        {
            return MatchStatus::NotFound;
        }

        let abs_esm_path: &[u8] = match abs_path_in(
            bufs!(esm_absolute_package_path_joined),
            &[
                abs_package_path,
                bun_paths::without_leading_sep(&esm_resolution.path),
            ],
        ) {
            Some(p) => p,
            None => {
                esm_resolution.status = Status::ModuleNotFound;
                return MatchStatus::NotFound;
            }
        };

        match esm_resolution.status {
            Status::Exact | Status::ExactEndsWithStar => {
                let resolved_dir_info = match self
                    .dir_info_cached(bun_paths::dirname(abs_esm_path).unwrap())
                    .ok()
                    .flatten()
                {
                    Some(d) => d,
                    None => {
                        esm_resolution.status = Status::ModuleNotFound;
                        return MatchStatus::NotFound;
                    }
                };
                let extension_order: options::ExtOrder =
                    if kind == ast::ImportKind::At || kind == ast::ImportKind::AtConditional {
                        self.extension_order
                    } else {
                        self.opts
                            .extension_order
                            .kind(kind, resolved_dir_info.is_inside_node_modules())
                    };

                let base = bun_paths::basename(abs_esm_path);
                // One `entries` critical section for the probe and the
                // listing fd: a concurrent resolver at another generation
                // rewrites the `DirEntry` in place under that lock. The entry
                // stays valid after unlock (EntryStore-owned).
                let looked_up = {
                    let mut entries_map = self.rfs().entries.lock();
                    resolved_dir_info
                        .get_entries(&mut entries_map, self.generation)
                        .map(|entries| (entries.get(base), entries.fd))
                };
                let Some((entry_lookup, dirname_fd)) = looked_up else {
                    esm_resolution.status = Status::ModuleNotFound;
                    return MatchStatus::NotFound;
                };
                let entry_kind = entry_lookup
                    .as_ref()
                    .map(|q| q.entry().kind(self.rfs(), self.store_fd));
                let entry_query = match entry_lookup {
                    Some(q) if entry_kind != Some(Fs::file_system::EntryKind::Dangling) => q,
                    _ => {
                        let ends_with_star = esm_resolution.status == Status::ExactEndsWithStar;
                        esm_resolution.status = Status::ModuleNotFound;

                        if self.probe_target_extensions(
                            resolved_dir_info,
                            dirname_fd,
                            package_json,
                            base,
                            extension_order,
                            ends_with_star,
                            out,
                        ) {
                            return MatchStatus::Success;
                        }
                        return MatchStatus::NotFound;
                    }
                };

                if entry_kind == Some(Fs::file_system::EntryKind::Dir) {
                    let ends_with_star = esm_resolution.status == Status::ExactEndsWithStar;
                    if ends_with_star
                        && self.probe_target_extensions(
                            resolved_dir_info,
                            dirname_fd,
                            package_json,
                            base,
                            extension_order,
                            true,
                            out,
                        )
                    {
                        return MatchStatus::Success;
                    }
                    esm_resolution.status = Status::UnsupportedDirectoryImport;
                    return MatchStatus::NotFound;
                }

                let absolute_out_path: &[u8] = entry_query
                    .entry()
                    .abs_path_or_fill(|| abs_esm_path)
                    .as_bytes();

                *out = MatchResult {
                    path_pair: PathPair {
                        primary: Path::init_with_namespace(absolute_out_path, b"file"),
                        secondary: None,
                    },
                    dirname_fd,
                    file_fd: entry_query.entry().fd(),
                    package_json: Some(resolved_dir_info.package_json.unwrap_or(package_json)),
                    ..Default::default()
                };
                MatchStatus::Success
            }
            Status::Inexact => {
                // If this was resolved against an expansion key ending in a "/"
                // instead of a "*", we need to try CommonJS-style implicit
                // extension and/or directory detection.
                if self
                    .load_as_file_or_directory(abs_esm_path, kind, out)
                    .is_success()
                {
                    out.package_json = out.package_json.or(Some(package_json));
                    return MatchStatus::Success;
                }
                esm_resolution.status = Status::ModuleNotFound;
                MatchStatus::NotFound
            }
            _ => unreachable!(),
        }
    }

    /// `exports`/`imports` target isn't a file: probe extensions like `load_as_file` does.
    /// `is_wildcard` enables the extensionless probe (oven-sh/bun#29679). The
    /// TypeScript rewrite (oven-sh/bun#10001) runs for every target, as in esbuild.
    ///
    /// Each probe goes through [`DirInfo::get_entry`] so the map walk happens
    /// under the `entries` lock; `dirname_fd` was captured under the caller's
    /// critical section.
    fn probe_target_extensions(
        &mut self,
        resolved_dir_info: DirInfoRef,
        dirname_fd: FD,
        package_json: &'static PackageJSON,
        base: &[u8],
        extension_order: options::ExtOrder,
        is_wildcard: bool,
        out: &mut MatchResult,
    ) -> bool {
        if is_wildcard && bun_paths::extension(base).is_empty() {
            for ext in self.opts.ext_order_slice(extension_order).iter() {
                let Some(file_name) = with_suffix_in(bufs!(load_as_file), base, ext) else {
                    continue;
                };
                if let Some(ext_query) = resolved_dir_info.get_entry(self.generation, file_name) {
                    if ext_query.entry().kind(self.rfs(), self.store_fd)
                        == Fs::file_system::EntryKind::File
                    {
                        if let Some(debug) = self.debug_logs.as_mut() {
                            debug.add_note_fmt(format_args!(
                                "Resolved to \"{}\" by adding extension \"{}\"",
                                bstr::BStr::new(file_name),
                                bstr::BStr::new(ext)
                            ));
                        }
                        return self.build_wildcard_match(
                            resolved_dir_info,
                            dirname_fd,
                            package_json,
                            &ext_query,
                            out,
                        );
                    }
                }
            }
        }

        if let Some(last_dot) = strings::last_index_of_char(base, b'.') {
            let ext = &base[last_dot..];
            // `bun run --aot` finds `x.mts` for "./x.mjs" in a package too, like `bun build --compile --aot`.
            let ts_exts = rewritten_file_extensions(ext, || {
                (resolved_dir_info.is_node_modules() || resolved_dir_info.is_inside_node_modules())
                    && !self.opts.conditions.import.contains_key(b"aot")
            });

            if !ts_exts.is_empty() {
                let segment = &base[..last_dot];
                for &replacement in ts_exts.iter() {
                    let Some(file_name) = with_suffix_in(bufs!(load_as_file), segment, replacement)
                    else {
                        continue;
                    };
                    if let Some(ts_query) = resolved_dir_info.get_entry(self.generation, file_name)
                    {
                        if ts_query.entry().kind(self.rfs(), self.store_fd)
                            == Fs::file_system::EntryKind::File
                        {
                            if let Some(debug) = self.debug_logs.as_mut() {
                                debug.add_note_fmt(format_args!(
                                    "Rewrote \"{}\" to \"{}\"",
                                    bstr::BStr::new(base),
                                    bstr::BStr::new(file_name)
                                ));
                            }
                            return self.build_wildcard_match(
                                resolved_dir_info,
                                dirname_fd,
                                package_json,
                                &ts_query,
                                out,
                            );
                        }
                    }
                }
            }
        }

        false
    }

    fn build_wildcard_match(
        &mut self,
        resolved_dir_info: DirInfoRef,
        dirname_fd: FD,
        package_json: &'static PackageJSON,
        query: &crate::fs::EntryLookup,
        out: &mut MatchResult,
    ) -> bool {
        let Some(abs_path) =
            (query.entry()).abs_path_or_try_fill(|| query.entry().build_abs_path())
        else {
            return false;
        };
        let abs_path: &[u8] = abs_path.as_bytes();

        *out = MatchResult {
            path_pair: PathPair {
                primary: Path::init_with_namespace(abs_path, b"file"),
                secondary: None,
            },
            dirname_fd,
            file_fd: query.entry().fd(),
            package_json: Some(resolved_dir_info.package_json.unwrap_or(package_json)),
            ..Default::default()
        };
        true
    }

    pub(crate) fn resolve_without_remapping(
        &mut self,
        source_dir_info: DirInfoRef,
        import_path: &[u8],
        kind: ast::ImportKind,
        global_cache: GlobalCache,
        written_in: WrittenIn,
        out: &mut MatchResult,
    ) -> MatchStatus {
        if is_package_path(import_path) {
            self.load_node_modules(
                import_path,
                kind,
                source_dir_info,
                global_cache,
                written_in,
                out,
            )
        } else {
            let Some(resolved) = abs_path_in(
                bufs!(resolve_without_remapping),
                &[source_dir_info.abs_path, import_path],
            ) else {
                return MatchStatus::NotFound;
            };
            self.load_as_file_or_directory(resolved, kind, out)
        }
    }

    pub(crate) fn parse_tsconfig(
        &mut self,
        file: &[u8],
        dirname_fd: FD,
    ) -> crate::CrateResult<Option<Box<TSConfigJSON>>> {
        if strings::contains_char(file, 0) {
            return Err(crate::Error::Sys(bun_errno::SystemErrno::ENOENT));
        }
        // Since tsconfig.json is cached permanently, in our DirEntries cache
        // we must use the global allocator
        let contents = crate::cache::Fs::read_file_and_close(file, dirname_fd)?;
        Ok(self.parse_tsconfig_contents(file, contents))
    }

    fn parse_tsconfig_contents(
        &mut self,
        file: &[u8],
        contents: Vec<u8>,
    ) -> Option<Box<TSConfigJSON>> {
        // `TSConfigJSON` owns copies of every field, so the bytes drop with `source`.
        let source = bun_ast::Source::init_path_string_owned(file, contents);
        let file_dir = source.path.source_dir();

        let result = TSConfigJSON::parse(self.log, &source, &mut self.caches.json);
        // It tells sources apart by their addresses, which the next one can have.
        self.log.line_column_tracker.set(None);
        let mut result = result?;

        // `baseUrl` can be longer than a path buffer. Joins against it are checked, so a long one never matches.
        let in_file_dir = |path: &[u8]| -> Box<[u8]> {
            let parts = [bun_core::top_level_dir(), file_dir, path];
            resolve_keeping_sep(&parts).as_bytes().into()
        };
        if result.has_base_url() {
            // this might leak
            if !bun_paths::is_absolute(&result.base_url) {
                result.base_url = in_file_dir(&result.base_url);
            }
        }

        if result.paths.count() > 0
            && (result.base_url_for_paths.is_empty()
                || !bun_paths::is_absolute(&result.base_url_for_paths))
        {
            // this might leak
            result.base_url_for_paths = in_file_dir(&result.base_url);
        }

        // NOTE: return the `Box` so the caller (`dir_info_uncached`) takes
        // ownership — intermediate configs in an extends-chain are dropped,
        // the final one is interned into the DirInfo cache.
        Some(result)
    }

    /// One of them may not exist.
    pub fn bin_dirs() -> Vec<&'static [u8]> {
        BIN_FOLDERS.lock().const_slice().to_vec()
    }

    fn add_bin_dir(&self, bin_path: &[u8]) {
        let mut folders = BIN_FOLDERS.lock();
        if !folders.const_slice().contains(&bin_path)
            && let Ok(stored) = self.fs().dirname_store.append_slice(bin_path)
        {
            let _ = folders.append(stored);
        }
    }

    pub(crate) fn parse_package_json<const ALLOW_DEPENDENCIES: bool>(
        &mut self,
        file: &[u8],
        dirname_fd: FD,
        package_id: Option<Install::PackageID>,
        last: Option<&'static PackageJSON>,
    ) -> Option<&'static PackageJSON> {
        use crate::package_json::{IncludeDependencies, IncludeScripts, ParseOptions};
        let depends_on_lockfile =
            ALLOW_DEPENDENCIES && (package_id.is_some() || self.package_manager.is_some());
        let options = (last.is_some() && !depends_on_lockfile).then(|| {
            Box::new(ParseOptions {
                includes_dependencies: ALLOW_DEPENDENCIES,
                includes_scripts: self.care_about_scripts,
                main_fields: self.opts.main_fields.clone(),
                log_level: self.log.level.get(),
            })
        });
        if let (Some(last), Some(options)) = (last, &options)
            && last.reusable_with.get() == Some(options)
            && crate::cache::Fs::read_file_and_close(last.source.path.text, dirname_fd)
                .is_ok_and(|contents| *contents == *last.source_contents)
        {
            return Some(last);
        }
        let logged_before = self.log.msgs.len();

        // NOTE: `IncludeDependencies` is a
        // const generic on `PackageJSON::parse`, `IncludeScripts` is runtime (it only
        // gates one branch).
        let include_scripts = if self.care_about_scripts {
            IncludeScripts::IncludeScripts
        } else {
            IncludeScripts::IgnoreScripts
        };
        let known_path = last.map(|last| last.source.path.text);
        let pkg = if ALLOW_DEPENDENCIES {
            PackageJSON::parse::<{ IncludeDependencies::Local }>(
                self,
                file,
                dirname_fd,
                package_id,
                include_scripts,
                known_path,
            )
        } else {
            PackageJSON::parse::<{ IncludeDependencies::None }>(
                self,
                file,
                dirname_fd,
                package_id,
                include_scripts,
                known_path,
            )
        };
        let pkg = pkg?;

        let pkg = match last {
            Some(last) if last.is_same_as(&pkg) => last,
            _ => intern_package_json(pkg),
        };
        // One that has logged is parsed again: its warnings are the notes of the error.
        if let Some(options) = options
            && self.log.msgs.len() == logged_before
            && !(pkg.exports.iter().chain(&pkg.imports)).any(|map| map.is_cut_off)
            // How an absolute target is spelled depends on which files exist.
            && !(pkg.main_fields.values().iter())
                .chain(pkg.browser_map.values())
                .any(|target| bun_paths::is_absolute(target))
        {
            pkg.reusable_with.get_or_init(|| options);
        }
        Some(pkg)
    }

    fn dir_info_cached(&mut self, path: &[u8]) -> crate::CrateResult<Option<DirInfoRef>> {
        self.dir_info_cached_maybe_log(true, path)
    }

    pub fn read_dir_info(&mut self, path: &[u8]) -> crate::CrateResult<Option<DirInfoRef>> {
        self.dir_info_cached_maybe_log(false, path)
    }

    /// Like `readDirInfo`, but returns `null` instead of throwing an error.
    pub fn read_dir_info_ignore_error(&mut self, path: &[u8]) -> Option<DirInfoRef> {
        self.dir_info_cached_maybe_log(false, path).ok().flatten()
    }

    // NOTE: `follow_symlinks` is `true` at every call
    // site, so it's dropped here; `enable_logging` is a plain runtime parameter
    // (it gates one cold error-formatting branch) so this large dir-walk function
    // monomorphizes to a single copy instead of two faulted in at startup.
    fn dir_info_cached_maybe_log(
        &mut self,
        enable_logging: bool,
        raw_input_path: &[u8],
    ) -> crate::CrateResult<Option<DirInfoRef>> {
        // `self.mutex` is `&'static Mutex` (Copy) — bind it first so the guard
        // doesn't keep `self` borrowed across the body.
        let _unlock = self.mutex.lock_guard();
        let mut input_path = raw_input_path;

        if is_dot_slash(input_path) || input_path == b"." {
            input_path = self.fs().top_level_dir();
        }

        // A path longer than MAX_PATH_BYTES cannot name a real directory.
        // Bailing here also prevents overflowing `dir_info_uncached_path`
        // below when called with user-controlled absolute import paths.
        if input_path.len() >= MAX_PATH_BYTES {
            return Ok(None);
        }

        // `PathName::init` leaves `.dir` empty when the separator is the
        // leading one (e.g. `/a.js`) or the path has no separator at all
        // (virtual/plugin specifiers). Callers like `finalize_result` pass
        // that `.dir` straight through and already treat `None` as "skip",
        // so return it here instead of walking the cache with an empty key.
        // https://github.com/oven-sh/bun/issues/30429
        if input_path.is_empty() {
            return Ok(None);
        }

        #[cfg(windows)]
        {
            let normalized = bufs!(win32_normalized_dir_info_cache);
            normalized.clear();
            if normalized.resolve_in_place(&[input_path]).is_err() {
                return Ok(None);
            }
            input_path = normalized;

            // Filter out \\hello\, a UNC server path but without a share.
            // When there isn't a share name, such path is not considered to exist.
            if input_path.starts_with(b"\\\\") && strings::tokenize(input_path, b"\\").count() < 2 {
                return Ok(None);
            }
        }

        // A non-absolute path has no DirInfo. Every caller already routes
        // `Ok(None)` into its fallback, so bail instead of panicking on a
        // path shape the caller produced.
        if !bun_paths::is_absolute(input_path) {
            return Ok(None);
        }

        let path_without_trailing_slash = bun_paths::without_trailing_sep(input_path);
        Self::assert_valid_cache_key(path_without_trailing_slash);
        let top_result = self.dir_cache.get_or_put(path_without_trailing_slash);
        if top_result.has_checked_if_exists() {
            return Ok(top_result.value());
        }

        self.dir_info_cached_miss(enable_logging, input_path, top_result)
    }

    /// Cold tail of [`dir_info_cached_maybe_log`]: the directory walk +
    /// `readdir` + `dir_info_uncached` fill that runs only on a cache miss.
    /// Split out so the hot cache-hit path above doesn't pay the ~8.6 KB stack
    /// frame (and the per-page stack-probe sequence) that the readdir
    /// temporaries below force on every call.
    #[cold]
    #[inline(never)]
    fn dir_info_cached_miss(
        &mut self,
        enable_logging: bool,
        input_path: &[u8],
        top_result: allocators::OnceResult<DirInfo::DirInfo>,
    ) -> crate::CrateResult<Option<DirInfoRef>> {
        // It can come from a package.json or a tsconfig.json, and `open()` would stop there.
        if strings::contains_char(input_path, 0) {
            self.dir_cache.mark_not_found(&top_result);
            return Ok(None);
        }

        let dir_info_uncached_path_buf = bufs!(dir_info_uncached_path);

        let mut i: usize = 1;
        let queue = bufs!(dir_entry_paths_to_resolve);
        let input_path_len = input_path.len();
        dir_info_uncached_path_buf[..input_path_len].copy_from_slice(input_path);
        // The slice spans one byte past the copied path so the NUL-splice/restore at
        // `input_path_len` (queue index 0, processed last in the open-dir loop below)
        // writes through `path`'s own provenance. `input_path_len < MAX_PATH_BYTES`
        // (checked in `dir_info_cached_maybe_log`), so `input_path_len + 1` is
        // in-bounds of the `MAX_PATH_BYTES` buffer, which outlives this fn.
        let path: &mut [u8] = &mut dir_info_uncached_path_buf[..input_path_len + 1];

        // `DirEntry::dir` may lack the separator, and a `DirInfo` takes no memory only if it is spelled as before.
        let last_path = |result: &allocators::OnceResult<DirInfo::DirInfo>| {
            (self.dir_cache.removed_value(result))
                .map(|busted| busted.abs_path)
                .filter(|path| path.ends_with(&[SEP]))
                .unwrap_or_default()
        };

        queue[0].write(DirEntryResolveQueueItem {
            safe_path: last_path(&top_result),
            result: top_result,
            path_len: input_path_len,
            fd: FD::INVALID,
        });

        let mut top_parent = None;

        let mut entries_map = self.rfs().entries.lock();

        for top in bun_paths::ancestors(&path[..input_path_len]).skip(1) {
            let result = self.dir_cache.get_or_put(top);

            if result.has_checked_if_exists() {
                top_parent = result.value();
                break;
            }
            // Path has more uncached components than our fixed queue can hold.
            // This only happens for user-controlled absolute import paths with
            // hundreds of short components — no real directory is this deep.
            if i >= queue.len() {
                return Ok(None);
            }
            let slot = queue[i].write(DirEntryResolveQueueItem {
                path_len: top.len(),
                safe_path: last_path(&result),
                result,
                fd: FD::INVALID,
            });

            if let Some(top_entry) = entries_map.get(top) {
                match top_entry {
                    Fs::file_system::real_fs::EntriesOption::Entries(entries) => {
                        if slot.safe_path.is_empty() {
                            slot.safe_path = entries.dir;
                        }
                        slot.fd = entries.fd;
                    }
                    Fs::file_system::real_fs::EntriesOption::Err(err) => {
                        debuglog!(
                            "Failed to load DirEntry {}  {} - {}",
                            bstr::BStr::new(top),
                            bstr::BStr::new(err.original_err.name()),
                            bstr::BStr::new(err.canonical_error.name())
                        );
                        if top == bun_paths::root(top) {
                            return Err(err.canonical_error);
                        }
                        break;
                    }
                }
            }
            i += 1;
        }

        let mut queue_slice_len = i;
        debug_assert!(queue_slice_len > 0);
        let open_dir_count = core::cell::Cell::new(0usize);

        // When this function halts, any item not processed means it's not found.
        // NOTE: capture only what the cleanup needs by-value (store_fd) / by-Cell
        // (open_dir_count) so the guard doesn't pin `&mut self` across the loop
        // body. `need_to_close_files()` is evaluated AT DROP TIME,
        // not snapshotted up-front — the loop body calls
        // `Fs.FileSystem.setMaxFd()` which can flip `needToCloseFiles()`
        // mid-walk.
        let close_dirs_store_fd = self.store_fd;
        scopeguard::defer! {
            let n = open_dir_count.get();
            if n > 0 && (!close_dirs_store_fd || Fs::FileSystem::get().fs.need_to_close_files()) {
                let open_dirs = &bufs!(open_dirs)[0..n];
                for open_dir in open_dirs {
                    open_dir.close();
                }
            }
        }

        // We want to walk in a straight line from the topmost directory to the desired directory
        // For each directory we visit, we get the entries, but not traverse into child directories
        // (unless those child directories are in the queue)
        // We go top-down instead of bottom-up to increase odds of reusing previously open file handles
        // "/home/jarred/Code/node_modules/react/cjs/react.development.js"
        //       ^
        // If we start there, we will traverse all of /home/jarred, including e.g. /home/jarred/Downloads
        // which is completely irrelevant.

        // After much experimentation...
        // - fts_open is not the fastest way to read directories. fts actually just uses readdir!!
        // - remember
        let mut _safe_path: Option<&'static [u8]> = None;

        // Start at the top.
        while queue_slice_len > 0 {
            // SAFETY: every slot in `0..queue_slice_len` was `.write()`-initialised above.
            let queue_top = unsafe { queue[queue_slice_len - 1].assume_init_ref() };
            queue_slice_len -= 1;

            let open_dir: FD = if queue_top.fd.is_valid() {
                queue_top.fd
            } else {
                'open_dir: {
                    // This saves us N copies of .toPosixPath
                    // which was likely the perf gain from resolving directories relative to the parent directory, anyway.
                    // `queue_top.path_len` is ≤ `input_path_len` < `path.len()` for
                    // every queue item, so this indexes in-bounds (the +1 sentinel slot for
                    // queue index 0 — see the `path` construction above).
                    let nul_at = queue_top.path_len;
                    let prev_char = path[nul_at];
                    let sentinel = bun_core::ZStr::nul_terminate(path, nul_at);

                    #[cfg(unix)]
                    let open_req: crate::CrateResult<FD> = {
                        bun_sys::open_dir_absolute_z(
                            sentinel,
                            bun_sys::OpenDirOptions {
                                no_follow: false,
                                iterate: true,
                            },
                        )
                    };
                    #[cfg(windows)]
                    let open_req: crate::CrateResult<FD> = {
                        bun_sys::open_dir_at_windows_a(
                            FD::INVALID,
                            sentinel.as_bytes(),
                            bun_sys::WindowsOpenDirOptions {
                                iterable: true,
                                no_follow: false,
                                ..Default::default()
                            },
                        )
                        .map_err(Into::into)
                    };

                    bun_core::scoped_log!(
                        crate::fs_full::Fs,
                        "open({})",
                        bstr::BStr::new(sentinel.as_bytes()),
                    );
                    // Restore the byte we NUL-terminated above.
                    // No early-return path exists between the write and here, so a guard is unnecessary.
                    path[nul_at] = prev_char;
                    let queue_top_path = &path[..nul_at];

                    match open_req {
                        Ok(fd) => break 'open_dir fd,
                        Err(err) => {
                            // Ignore "ENOTDIR" here so that calling "ReadDirectory" on a file behaves
                            // as if there is nothing there at all instead of causing an error due to
                            // the directory actually being a file. This is a workaround for situations
                            // where people try to import from a path containing a file as a parent
                            // directory. The "pnpm" package manager generates a faulty "NODE_PATH"
                            // list which contains such paths and treating them as missing means we just
                            // ignore them during path resolution.
                            if err == crate::Error::Sys(bun_errno::SystemErrno::ENOTDIR)
                                || err == crate::Error::Sys(bun_errno::SystemErrno::EISDIR)
                            {
                                return Ok(None);
                            }
                            // A permission-denied ancestor (sandboxed drive roots, x-only
                            // shared dirs) is treated as opaque and empty, like the
                            // ENOTDIR tolerance; the requested directory itself stays fatal.
                            if queue_slice_len > 0
                                && matches!(
                                    err,
                                    crate::Error::Sys(bun_errno::SystemErrno::EPERM)
                                        | crate::Error::Sys(bun_errno::SystemErrno::EACCES)
                                )
                            {
                                debuglog!(
                                    "treating permission-denied ancestor \"{}\" as empty: {}",
                                    bstr::BStr::new(queue_top_path),
                                    bstr::BStr::new(err.name())
                                );
                                break 'open_dir FD::INVALID;
                            }
                            let cached_dir_entry_result = entries_map.get_or_put(queue_top_path);
                            // If we don't properly cache not found, then we repeatedly attempt to open the same directories,
                            // which causes a perf trace that looks like this stupidity;
                            //
                            //   openat(dfd: CWD, filename: "node_modules/react", flags: RDONLY|DIRECTORY) = -1 ENOENT (No such file or directory)
                            //   ...
                            self.dir_cache.mark_not_found(&queue_top.result);
                            entries_map.mark_not_found(cached_dir_entry_result);
                            if err != crate::Error::Sys(bun_errno::SystemErrno::ENOENT) {
                                if enable_logging {
                                    let pretty = queue_top_path;
                                    let _ = self.log.add_error_fmt(
                                        None,
                                        bun_ast::Loc::default(),
                                        format_args!(
                                            "Cannot read directory \"{}\": {}",
                                            bstr::BStr::new(pretty),
                                            bstr::BStr::new(err.name())
                                        ),
                                    );
                                }
                            }

                            return Ok(None);
                        }
                    }
                }
            };

            // `open_dir` is INVALID for a permission-denied ancestor treated as
            // an opaque directory; there is nothing to track or close then.
            if !queue_top.fd.is_valid() && open_dir.is_valid() {
                Fs::FileSystem::set_max_fd(open_dir.native());
                // these objects mostly just wrap the file descriptor, so it's fine to keep it.
                bufs!(open_dirs)[open_dir_count.get()] = open_dir;
                open_dir_count.set(open_dir_count.get() + 1);
            }

            let dir_path: &'static [u8] = if !queue_top.safe_path.is_empty() {
                queue_top.safe_path
            } else {
                // ensure trailing slash
                if _safe_path.is_none() {
                    // Now that we've opened the topmost directory successfully, it's reasonable to store the slice.
                    // `path` spans `input_path_len + 1` for the NUL-splice above; the
                    // logical input is `path[..input_path_len]`.
                    let input = &path[..input_path_len];
                    if input[input.len() - 1] != SEP {
                        let parts: [&[u8]; 2] = [input, SEP_STR.as_bytes()];
                        _safe_path = Some(self.fs().dirname_store.append_parts(&parts)?);
                    } else {
                        _safe_path = Some(self.fs().dirname_store.append_slice(input)?);
                    }
                }

                // Every path in the queue is a start of the input.
                let safe_path = _safe_path.unwrap();
                let mut end = queue_top.path_len;

                // Directories must always end in a trailing slash or else various bugs can occur.
                // This covers "what happens when the trailing"
                end += usize::from(
                    safe_path.len() > end
                        && end > 0
                        && safe_path[end - 1] != SEP
                        && safe_path[end] == SEP,
                );
                &safe_path[..end]
            };

            let mut cached_dir_entry_result = entries_map.get_or_put(dir_path);

            let dir_entries_option =
                match entries_map.fresh_listing(&cached_dir_entry_result, self.generation) {
                    Some(cached) => cached,
                    // A permission-denied ancestor has no fd to enumerate; its
                    // entry set stays empty.
                    None => entries_map.read_listing(
                        &mut cached_dir_entry_result,
                        dir_path,
                        self.generation,
                        open_dir,
                        self.store_fd,
                    )?,
                };

            top_parent = Some(self.dir_info_uncached(
                &mut entries_map,
                dir_path,
                // SAFETY: ARENA — `dir_entries_option` is a slot in `rfs.entries` (BSSMap) and outlives the resolver.
                dir_entries_option,
                &queue_top.result,
                cached_dir_entry_result.index,
                top_parent,
                open_dir,
                None,
            )?);

            if queue_slice_len == 0 {
                return Ok(top_parent);

                // Is the directory we're searching for actually a file?
            } else if queue_slice_len == 1 {
                // (Unimplemented fast path: if this directory's entries already
                // contain the next queue entry's basename, the "directory" being
                // searched for is actually a file and resolution could bail early.)
            }
        }

        unreachable!()
    }

    // This closely follows the behavior of "tryLoadModuleUsingPaths()" in the
    // official TypeScript compiler
    pub(crate) fn match_tsconfig_paths(
        &mut self,
        tsconfig: &TSConfigJSON,
        path: &[u8],
        kind: ast::ImportKind,
        as_written: bool,
        out: &mut MatchResult,
    ) -> MatchStatus {
        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Matching \"{}\" against \"paths\" in \"{}\"",
                bstr::BStr::new(path),
                bstr::BStr::new(&tsconfig.abs_path)
            ));
        }

        let abs_base_url = tsconfig.abs_base_url_for_paths();

        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Using \"{}\" as \"baseURL\"",
                bstr::BStr::new(abs_base_url)
            ));
        }

        // Check for exact matches first
        {
            // NOTE: ArrayHashMap has no `&self` (key,value) iterator; zip the
            // parallel `keys()`/`values()` slices (insertion order).
            for (key, value) in tsconfig
                .paths
                .keys()
                .iter()
                .zip(tsconfig.paths.values().iter())
            {
                if strings::eql_long(key, path) {
                    for original_path in value.iter() {
                        if self.is_type_only_tsconfig_path(original_path) {
                            continue;
                        }

                        let mut absolute_original_path: &[u8] = original_path;

                        if !bun_paths::is_absolute(absolute_original_path) {
                            let parts: [&[u8]; 2] = [abs_base_url, original_path.as_ref()];
                            match abs_path_in(bufs!(tsconfig_path_abs), &parts) {
                                Some(p) => absolute_original_path = p,
                                None => continue,
                            }
                        }

                        if self
                            .load_as_file_or_directory(absolute_original_path, kind, out)
                            .is_success()
                        {
                            return MatchStatus::Success;
                        }
                    }
                }
            }
        }

        // If there is at least one match, only consider the one with the longest
        // prefix. This matches the behavior of the TypeScript compiler.
        if let Some(longest_match) = tsconfig.match_paths_wildcard(path) {
            if let Some(debug) = self.debug_logs.as_mut() {
                debug.add_note_fmt(format_args!(
                    "Found a fuzzy match for \"{}*{}\" in \"paths\"",
                    bstr::BStr::new(longest_match.prefix),
                    bstr::BStr::new(longest_match.suffix)
                ));
            }

            // Swap out the "*" in the original path for whatever the "*" matched
            let matched_text =
                &path[longest_match.prefix.len()..path.len() - longest_match.suffix.len()];
            let matched_text: &[u8] = &path_for_tsconfig(matched_text, as_written);

            for original_path in longest_match.original_paths.iter() {
                if self.is_type_only_tsconfig_path(original_path) {
                    continue;
                }

                // Build the substituted target path as a contiguous string. The
                // previous implementation split the target at '*' and rejoined
                // the pieces via the path joiner, which inserts a separator
                // between parts and so only worked when '*' sat on a segment
                // boundary. Substitute textually instead, then resolve once.
                let substituted_buf = bufs!(tsconfig_match_full_buf3);
                let substituted: &[u8] =
                    if let Some(star) = strings::index_of_char(original_path, b'*') {
                        let star = star as usize;
                        let before = &original_path[..star];
                        let after = &original_path[star + 1..];
                        let total = before.len() + matched_text.len() + after.len();
                        if total > substituted_buf.len() {
                            continue;
                        }
                        ::bun_core::concat_into(substituted_buf, &[before, matched_text, after]);
                        &substituted_buf[..total]
                    } else {
                        original_path
                    };

                // An absolute template (e.g. an expanded `${configDir}/src/*`)
                // is normalized on its own; a relative one joins `baseUrl` —
                // even when the substituted text happens to start with a
                // separator (key "~*" → target "*", import "~/util" →
                // matched_text "/util"), so strip leading separators first
                // since the joiner resets on a rooted part.
                let parts: [&[u8]; 2] = if bun_paths::is_absolute(original_path) {
                    [b"", substituted]
                } else {
                    [abs_base_url, bun_paths::without_leading_sep(substituted)]
                };
                let Some(absolute_original_path) =
                    abs_path_in(bufs!(tsconfig_match_full_buf), &parts)
                else {
                    continue;
                };

                if self
                    .load_as_file_or_directory(absolute_original_path, kind, out)
                    .is_success()
                {
                    return MatchStatus::Success;
                }
            }
        }

        MatchStatus::NotFound
    }

    /// A `paths` substitution written as a declaration file exists for type checking
    /// only. Skip it, like esbuild's `matchTSConfigPaths` (which checks `.d.ts` only).
    /// This looks at the tsconfig text, not the `*` expansion: `"@/*": ["./src/*"]`
    /// must still resolve `import "@/env.d.ts"`.
    pub(crate) fn is_type_only_tsconfig_path(&mut self, substitution: &[u8]) -> bool {
        const DECLARATION_EXTS: [&[u8]; 3] = [b".d.ts", b".d.mts", b".d.cts"];
        let Some(ext) = DECLARATION_EXTS.iter().find(|ext| {
            substitution
                .len()
                .checked_sub(ext.len())
                .is_some_and(|start| substitution[start..].eq_ignore_ascii_case(ext))
        }) else {
            return false;
        };
        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Ignoring substitution \"{}\" because it ends in \"{}\"",
                bstr::BStr::new(substitution),
                bstr::BStr::new(ext)
            ));
        }
        true
    }

    pub(crate) fn load_package_imports(
        &mut self,
        import_path: &[u8],
        dir_info: DirInfoRef,
        kind: ast::ImportKind,
        global_cache: GlobalCache,
        out: &mut MatchResult,
    ) -> MatchStatus {
        let package_json = dir_info.package_json.unwrap();
        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Looking for {} in \"imports\" map in {}",
                bstr::BStr::new(import_path),
                bstr::BStr::new(package_json.source.path.text)
            ));
        }
        let mut indented = Indented::new(self);
        let this = &mut *indented;
        let imports_map = package_json.imports.as_ref().unwrap();

        // NOTE: keeping the `ESModule`'s borrow of `self.debug_logs` alive
        // across the subsequent `&mut self` calls would be aliased-&mut UB, so
        // the `ESModule` is constructed as a temporary whose
        // borrow of `self.debug_logs` ends as soon as `resolve_imports` returns.
        let mut esm_resolution = ESModule {
            conditions: match kind {
                ast::ImportKind::Require | ast::ImportKind::RequireResolve => {
                    &this.opts.conditions.require
                }
                _ => &this.opts.conditions.import,
            },
            debug_logs: this.debug_logs.as_mut(),
            stack_check: StackCheck::init(),
        }
        .resolve_imports(import_path, &imports_map.root);

        if esm_resolution.status == crate::package_json::Status::PackageResolve {
            // https://github.com/oven-sh/bun/issues/4972
            // Resolve a subpath import to a Bun or Node.js builtin
            //
            // Code example:
            //
            //     import { readFileSync } from '#fs';
            //
            // package.json:
            //
            //     "imports": {
            //       "#fs": "node:fs"
            //     }
            //
            if this.opts.mark_builtins_as_external || this.opts.target.is_bun() {
                if let Some(alias) = HardcodedAlias::get(
                    &esm_resolution.path,
                    this.opts.target,
                    HardcodedAliasCfg {
                        rewrite_jest_for_tests: false,
                        is_for_runtime: this.is_for_runtime,
                    },
                ) {
                    *out = MatchResult {
                        path_pair: PathPair {
                            primary: Fs::Path::init(alias.path.as_bytes()),
                            secondary: None,
                        },
                        external_kind: ExternalKind::ExternalRewritePath,
                        ..Default::default()
                    };
                    return MatchStatus::Success;
                }
            }

            let status = this.load_node_modules(
                &esm_resolution.path,
                kind,
                dir_info,
                global_cache,
                WrittenIn::ImportsField,
                out,
            );
            // Unless it is a URL, it names a package.
            if !matches!(status, MatchStatus::NotFound)
                || !strings::contains_char(&esm_resolution.path, b':')
            {
                this.findings.import_targets_package = true;
                return status;
            }
            esm_resolution.status = crate::package_json::Status::InvalidPackageTarget;
        }

        this.handle_esm_resolution(
            esm_resolution,
            package_json.source.path.name().dir,
            kind,
            package_json,
            import_path,
            out,
        )
    }

    fn match_disabled(&self, abs_path: &[u8], out: &mut MatchResult) -> MatchStatus {
        let abs_path = bun_core::handle_oom(self.fs().dirname_store.append_slice(abs_path));
        *out = MatchResult::default();
        out.path_pair.primary = Path::init(abs_path);
        out.path_pair.primary.is_disabled = true;
        MatchStatus::Success
    }

    /// Loads what the "browser" map has in place of `abs_path`.
    fn load_remapped(
        &mut self,
        abs_path: &[u8],
        remapped: Remapped,
        kind: ast::ImportKind,
        global_cache: GlobalCache,
        out: &mut MatchResult,
    ) -> MatchStatus {
        match remapped {
            Remapped::Disabled => self.match_disabled(abs_path, out),
            Remapped::To { scope, path } => {
                let written_in = WrittenIn::BrowserField;
                self.resolve_without_remapping(scope, path, kind, global_cache, written_in, out)
            }
        }
    }

    /// What the "browser" map of its own directory has in place of `abs_path`, if that can be found.
    fn remap_file(
        &mut self,
        abs_path: &[u8],
        kind: ast::ImportKind,
        global_cache: GlobalCache,
    ) -> Option<MatchResult> {
        if !self.care_about_browser_field {
            return None;
        }
        let dir_info = (self.dir_info_cached(bun_paths::dirname_or_root(abs_path))).ok()??;
        let remapped = self.check_browser_map(dir_info, abs_path, BrowserPathKind::AbsolutePath)?;
        let mut out = MatchResult::default();
        let status = self.load_remapped(abs_path, remapped, kind, global_cache, &mut out);
        status.is_success().then_some(out)
    }

    fn result_of_match(&self, found: MatchResult) -> ResultUnion<'static> {
        let mut flags = ResultFlags::default();
        flags.set_external_kind(found.external_kind);
        ResultUnion::Success(Result {
            path_pair: found.path_pair,
            dirname_fd: found.dirname_fd,
            file_fd: found.file_fd,
            package_json: found.package_json,
            jsx: self.opts.jsx.clone(),
            flags,
            ..Default::default()
        })
    }

    pub(crate) fn load_from_main_field(
        &mut self,
        path: &[u8],
        dir_info: DirInfoRef,
        _field_rel_path: &[u8],
        field: &[u8],
        extension_order: options::ExtOrder,
        out: &mut MatchResult,
    ) -> MatchStatus {
        let field_rel_path = _field_rel_path;
        // Is this a directory?
        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Found main field \"{}\" with path \"{}\"",
                bstr::BStr::new(field),
                bstr::BStr::new(field_rel_path)
            ));
        }
        let mut indented = Indented::new(self);
        let this = &mut *indented;

        // The field comes from package.json and can be any length.
        let Some(mut field_abs_path) = abs_path_in(bufs!(field_abs_path), &[path, field_rel_path])
        else {
            return MatchStatus::NotFound;
        };

        // Potentially remap using the "browser" field
        match this.check_browser_map(dir_info, field_abs_path, BrowserPathKind::AbsolutePath) {
            None => {}
            Some(Remapped::Disabled) => return this.match_disabled(field_abs_path, out),
            Some(Remapped::To { scope, path }) => {
                let parts = [scope.abs_path, &from_portable_rooted(path)];
                field_abs_path = match abs_path_in(field_abs_path, &parts) {
                    Some(remapped) => remapped,
                    None => return MatchStatus::NotFound,
                };
            }
        }

        let field_abs_path: &[u8] = field_abs_path;
        // Is this a file?
        if let Some(result) = this.load_as_file(field_abs_path, extension_order) {
            if let Some(package_json) = dir_info.package_json {
                *out = MatchResult {
                    path_pair: PathPair {
                        primary: Fs::Path::init(result.path),
                        secondary: None,
                    },
                    package_json: Some(package_json),
                    dirname_fd: result.dirname_fd,
                    ..Default::default()
                };
                return MatchStatus::Success;
            }

            *out = MatchResult {
                path_pair: PathPair {
                    primary: Fs::Path::init(result.path),
                    secondary: None,
                },
                dirname_fd: result.dirname_fd,
                ..Default::default()
            };
            return MatchStatus::Success;
        }

        // Is it a directory with an index?
        let Some(field_dir_info) = this.dir_info_cached(field_abs_path).ok().flatten() else {
            return MatchStatus::NotFound;
        };

        this.load_as_index_with_browser_remapping(
            field_dir_info,
            field_abs_path,
            extension_order,
            out,
        )
    }

    // node_module_paths / Resolver__propForRequireMainPaths: see src/jsc/resolver_jsc.rs
    // (exported to C++ only)

    pub(crate) fn load_as_index(
        &mut self,
        dir_info: DirInfoRef,
        extension_order: options::ExtOrder,
        out: &mut MatchResult,
    ) -> MatchStatus {
        // Try the "index" file with extensions
        // Iterate by index: the borrow of `self.opts` ends before `load_index_file` takes `&mut self`.
        let n = self.opts.ext_order_slice(extension_order).len();
        for i in 0..n + self.opts.extra_cjs_extensions.len() {
            let ext = self.opts.ext_order_slice(extension_order).get(i);
            let ext = ext.unwrap_or_else(|| &self.opts.extra_cjs_extensions[i - n]);
            if let Some(base) = with_suffix_in(bufs!(extension_path), b"index", ext)
                && self.load_index_file(dir_info, base, out).is_success()
            {
                return MatchStatus::Success;
            }
        }

        MatchStatus::NotFound
    }

    fn load_index_file(
        &mut self,
        dir_info: DirInfoRef,
        base: &[u8],
        out: &mut MatchResult,
    ) -> MatchStatus {
        // Lookup + listing fd in one critical section (see `DirInfo::get_entry`
        // for the rewrite this guards against); the fd gate matches
        // `DirInfo::get_file_descriptor`.
        let looked_up = {
            let mut entries_map = self.rfs().entries.lock();
            dir_info
                .get_entries(&mut entries_map, self.generation)
                .map(|entries| {
                    (
                        entries.get(base),
                        if FeatureFlags::STORE_FILE_DESCRIPTORS {
                            entries.fd
                        } else {
                            FD::INVALID
                        },
                    )
                })
        };
        if let Some((Some(lookup), dirname_fd)) = looked_up {
            if lookup.entry().kind(self.rfs(), self.store_fd) == Fs::file_system::EntryKind::File {
                let Some(out_buf) = lookup.entry().abs_path_or_try_fill(|| {
                    abs_path_in(bufs!(index), &[dir_info.abs_path, base]).map(|path| &**path)
                }) else {
                    return MatchStatus::NotFound;
                };
                let out_buf: &[u8] = out_buf.as_bytes();

                if let Some(debug) = self.debug_logs.as_mut() {
                    debug
                        .add_note_fmt(format_args!("Found file: \"{}\"", bstr::BStr::new(out_buf)));
                }

                if let Some(package_json) = dir_info.package_json {
                    *out = MatchResult {
                        path_pair: PathPair {
                            primary: Path::init(out_buf),
                            secondary: None,
                        },
                        package_json: Some(package_json),
                        dirname_fd,
                        ..Default::default()
                    };
                    return MatchStatus::Success;
                }

                *out = MatchResult {
                    path_pair: PathPair {
                        primary: Path::init(out_buf),
                        secondary: None,
                    },
                    dirname_fd,
                    ..Default::default()
                };
                return MatchStatus::Success;
            }
        }

        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Failed to find file: \"{}/{}\"",
                bstr::BStr::new(dir_info.abs_path),
                bstr::BStr::new(base)
            ));
        }

        MatchStatus::NotFound
    }

    pub(crate) fn load_as_index_with_browser_remapping(
        &mut self,
        dir_info: DirInfoRef,
        path: &[u8],
        extension_order: options::ExtOrder,
        out: &mut MatchResult,
    ) -> MatchStatus {
        // Potentially remap using the "browser" field
        if self.care_about_browser_field
            && let Some(abs_path) = abs_path_in(bufs!(remap_path), &[path, b"index"])
            && let Some(remapped) =
                self.check_browser_map(dir_info, abs_path, BrowserPathKind::AbsolutePath)
        {
            let Remapped::To { scope, path } = remapped else {
                return self.match_disabled(abs_path, out);
            };
            let parts = [scope.abs_path, &from_portable_rooted(path)];
            let Some(remapped_abs) = abs_path_in(abs_path, &parts) else {
                return MatchStatus::NotFound;
            };

            // Is this a file?
            if let Some(file_result) = self.load_as_file(remapped_abs, extension_order) {
                *out = MatchResult {
                    dirname_fd: file_result.dirname_fd,
                    path_pair: PathPair {
                        primary: Path::init(file_result.path),
                        secondary: None,
                    },
                    ..Default::default()
                };
                return MatchStatus::Success;
            }

            // Is it a directory with an index?
            return match self.dir_info_cached(remapped_abs) {
                Ok(Some(dir_info)) => self.load_as_index(dir_info, extension_order, out),
                _ => MatchStatus::NotFound,
            };
        }

        self.load_as_index(dir_info, extension_order, out)
    }

    pub(crate) fn load_as_file_or_directory(
        &mut self,
        path: &[u8],
        kind: ast::ImportKind,
        out: &mut MatchResult,
    ) -> MatchStatus {
        let extension_order = self.extension_order;

        // Is this a file?
        if let Some(file) = self.load_as_file(path, extension_order) {
            // Determine the package folder by looking at the last node_modules/ folder in the path
            let nm_seg = const_format::concatcp!("node_modules", SEP_STR).as_bytes();
            if let Some(last_node_modules_folder) = strings::last_index_of(file.path, nm_seg) {
                let node_modules_folder_offset = last_node_modules_folder + nm_seg.len();
                // Determine the package name by looking at the next separator
                if let Some(package_name_length) =
                    strings::index_of_char(&file.path[node_modules_folder_offset..], SEP)
                {
                    if let Ok(Some(package_dir_info)) = self.dir_info_cached(
                        &file.path[0..node_modules_folder_offset + package_name_length as usize],
                    ) {
                        if let Some(package_json) = package_dir_info.package_json {
                            *out = MatchResult {
                                path_pair: PathPair {
                                    primary: Path::init(file.path),
                                    secondary: None,
                                },
                                dirname_fd: file.dirname_fd,
                                package_json: Some(package_json),
                                file_fd: file.file_fd,
                                ..Default::default()
                            };
                            return MatchStatus::Success;
                        }
                    }
                }
            }

            debug_assert!(bun_paths::is_absolute(file.path));

            *out = MatchResult {
                path_pair: PathPair {
                    primary: Path::init(file.path),
                    secondary: None,
                },
                dirname_fd: file.dirname_fd,
                file_fd: file.file_fd,
                ..Default::default()
            };
            return MatchStatus::Success;
        }

        // Is this a directory?
        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Attempting to load \"{}\" as a directory",
                bstr::BStr::new(path)
            ));
        }
        let mut indented = Indented::new(self);
        let this = &mut *indented;

        let dir_info: DirInfoRef = match this.dir_info_cached(path) {
            Ok(Some(d)) => d,
            Ok(None) => return MatchStatus::NotFound,
            Err(_err) => {
                #[cfg(debug_assertions)]
                bun_core::pretty_errorln!(
                    "err: {} reading {}",
                    bstr::BStr::new(_err.name()),
                    bstr::BStr::new(path)
                );
                return MatchStatus::NotFound;
            }
        };
        let mut package_json: Option<&'static PackageJSON> = None;
        if (dir_info.flags).contains(DirInfo::Flags::HasUnreadablePackageJson) {
            this.findings.folder_with_unreadable_package_json = Some(dir_info.abs_path);
        }

        // Try using the main field(s) from "package.json"
        if let Some(pkg_json) = dir_info.package_json {
            package_json = Some(pkg_json);
            if pkg_json.main_fields.count() > 0 {
                let main_field_values = &pkg_json.main_fields;
                let mf_ext_order = options::ExtOrder::MainField;
                // The bundler projects "user did not pass --main-fields" as an
                // explicit bool because the owned `Box<[Box<[u8]>]>` can never
                // alias a static default to compare pointers against.
                let auto_main = this.opts.main_fields_is_default;

                if let Some(debug) = this.debug_logs.as_mut() {
                    debug.add_note_fmt(format_args!(
                        "Searching for main fields in \"{}\"",
                        bstr::BStr::new(pkg_json.source.path.text)
                    ));
                }

                for i in 0..this.opts.main_fields.len() {
                    let key: &[u8] = &this.opts.main_fields[i];
                    // The key stored in the package's map does not borrow `this`.
                    let (key, field_rel_path) = match main_field_values.get_index(key) {
                        Some(index) => (
                            &*main_field_values.keys()[index],
                            &*main_field_values.values()[index],
                        ),
                        None => {
                            if let Some(debug) = this.debug_logs.as_mut() {
                                debug.add_note_fmt(format_args!(
                                    "Did not find main field \"{}\"",
                                    bstr::BStr::new(key)
                                ));
                            }
                            continue;
                        }
                    };

                    if !this
                        .load_from_main_field(
                            path,
                            dir_info,
                            field_rel_path,
                            key,
                            if key == b"main" {
                                mf_ext_order
                            } else {
                                extension_order
                            },
                            out,
                        )
                        .is_success()
                    {
                        continue;
                    }

                    // If the user did not manually configure a "main" field order, then
                    // use a special per-module automatic algorithm to decide whether to
                    // use "module" or "main" based on whether the package is imported
                    // using "import" or "require".
                    //
                    // "jsnext:main" is the historical name for "module" (same semantics:
                    // an ESM entry point) and is in the browser default main-field list,
                    // so it needs the same fallback or `require("pkg")` on a package
                    // that only has `jsnext:main` + `main` (e.g. moment) resolves to the
                    // ESM file and hands back `{ default }` instead of the CJS export.
                    if auto_main && (key == b"module" || key == b"jsnext:main") {
                        let mut auto_main_result = MatchResult::default();
                        let mut auto_main_found = false;

                        if let Some(main_rel_path) = main_field_values.get(b"main".as_slice()) {
                            if !main_rel_path.is_empty() {
                                auto_main_found = this
                                    .load_from_main_field(
                                        path,
                                        dir_info,
                                        main_rel_path,
                                        b"main",
                                        mf_ext_order,
                                        &mut auto_main_result,
                                    )
                                    .is_success();
                            }
                        } else {
                            // Some packages have a "module" field without a "main" field but
                            // still have an implicit "index.js" file. In that case, treat that
                            // as the value for "main".
                            auto_main_found = this
                                .load_as_index_with_browser_remapping(
                                    dir_info,
                                    path,
                                    mf_ext_order,
                                    &mut auto_main_result,
                                )
                                .is_success();
                        }

                        if auto_main_found {
                            // If both the "main" and "module" fields exist, use "main" if the
                            // path is for "require" and "module" if the path is for "import".
                            // If we're using "module", return enough information to be able to
                            // fall back to "main" later if something ended up using "require()"
                            // with this same path. The goal of this code is to avoid having
                            // both the "module" file and the "main" file in the bundle at the
                            // same time.
                            //
                            // Additionally, if this is for the runtime, use the "main" field.
                            // If it doesn't exist, the "module" field will be used.
                            if this.prefer_module_field && kind != ast::ImportKind::Require {
                                if let Some(debug) = this.debug_logs.as_mut() {
                                    debug.add_note_fmt(format_args!(
                                        "Resolved to \"{}\" using the \"{}\" field in \"{}\"",
                                        bstr::BStr::new(out.path_pair.primary.text()),
                                        bstr::BStr::new(key),
                                        bstr::BStr::new(pkg_json.source.path.text)
                                    ));
                                    debug.add_note_fmt(format_args!(
                                        "The fallback path in case of \"require\" is {}",
                                        bstr::BStr::new(auto_main_result.path_pair.primary.text())
                                    ));
                                }

                                let primary =
                                    core::mem::replace(&mut out.path_pair.primary, Path::empty());
                                *out = MatchResult {
                                    path_pair: PathPair {
                                        primary,
                                        secondary: Some(auto_main_result.path_pair.primary),
                                    },
                                    dirname_fd: out.dirname_fd,
                                    package_json,
                                    file_fd: auto_main_result.file_fd,
                                    ..Default::default()
                                };
                                return MatchStatus::Success;
                            } else {
                                if let Some(debug) = this.debug_logs.as_mut() {
                                    debug.add_note_fmt(format_args!(
                                        "Resolved to \"{}\" using the \"main\" field in \"{}\"",
                                        bstr::BStr::new(auto_main_result.path_pair.primary.text()),
                                        bstr::BStr::new(pkg_json.source.path.text)
                                    ));
                                }
                                auto_main_result.package_json = package_json;
                                *out = auto_main_result;
                                return MatchStatus::Success;
                            }
                        }
                    }

                    out.package_json = out.package_json.or(package_json);
                    this.findings.package_with_legacy_main =
                        package_json.filter(|_| key == b"main");
                    return MatchStatus::Success;
                }
            }
        }

        // Look for an "index" file with known extensions
        if this
            .load_as_index_with_browser_remapping(dir_info, path, extension_order, out)
            .is_success()
        {
            out.package_json = out.package_json.or(package_json);
            this.findings.package_with_legacy_main = package_json;
            if kind.is_common_js() {
                this.findings.package_with_invalid_main =
                    package_json.filter(|it| !it.main().is_empty());
            }
            return MatchStatus::Success;
        }

        (this.findings.folder_without_entry_point).get_or_insert(dir_info);
        MatchStatus::NotFound
    }

    pub(crate) fn load_as_file(
        &mut self,
        path: &[u8],
        extension_order: options::ExtOrder,
    ) -> Option<LoadResult> {
        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Attempting to load \"{}\" as a file",
                bstr::BStr::new(path)
            ));
        }
        let mut indented = Indented::new(self);
        let this = &mut *indented;

        let dir_path = bun_paths::without_trailing_sep(bun_paths::dirname(path).unwrap_or(path));

        // PORT — `dir_entry` is a slot in the BSSMap singleton (ARENA, see
        // LIFETIMES.tsv); wrap in `BackRef` so later `&mut self` calls
        // (debug_logs / load_extension / dirname_store) don't trip borrowck
        // while each read goes through safe `BackRef: Deref` (pointee outlives
        // holder by ARENA invariant).
        let dir_entry = bun_ptr::BackRef::new(
            this.rfs()
                .read_directory(dir_path, None, this.generation, this.store_fd)
                .ok()?,
        );

        if let Fs::file_system::real_fs::EntriesOption::Err(err) = dir_entry.get() {
            match err.original_err {
                crate::Error::Sys(bun_errno::SystemErrno::ENOENT)
                | crate::Error::Sys(bun_errno::SystemErrno::ENOTDIR) => {}
                _ => {
                    let _ = this.log.add_error_fmt(
                        None,
                        bun_ast::Loc::EMPTY,
                        format_args!(
                            "Cannot read directory \"{}\": {}",
                            bstr::BStr::new(dir_path),
                            bstr::BStr::new(err.original_err.name())
                        ),
                    );
                }
            }
            return None;
        }

        // The name of a share is not an entry of the share.
        let base = bun_paths::components(path).next_back().unwrap_or_default();

        // Try the plain path without any extensions
        if let Some(debug) = this.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Checking for file \"{}\" ",
                bstr::BStr::new(base)
            ));
        }

        // Each probe of the listing goes through `EntriesOption::lookup`, a
        // single `entries` critical section (see its doc for the
        // in-place rewrite this guards against).
        let (plain_query, plain_dirname_fd) = dir_entry.get().lookup(base);
        if let Some(query) = plain_query {
            if query.entry().kind(this.rfs(), this.store_fd) == Fs::file_system::EntryKind::File {
                if let Some(debug) = this.debug_logs.as_mut() {
                    debug.add_note_fmt(format_args!("Found file \"{}\" ", bstr::BStr::new(base)));
                }

                let abs_path =
                    (query.entry()).abs_path_or_try_fill(|| query.entry().build_abs_path())?;

                // The listing ignores case, so the test is made on what it answers.
                let is_outfile_of_build = this.outfile_of_build.is_some_and(|outfile| {
                    crate::compiled_program::compare_source_paths(outfile, abs_path.as_bytes())
                        .is_eq()
                });
                if !is_outfile_of_build {
                    return Some(LoadResult {
                        path: abs_path.as_bytes(),
                        dirname_fd: plain_dirname_fd,
                        file_fd: query.entry().fd(),
                    });
                }
            }
        }

        // Try the path with extensions
        let candidate = bufs!(load_as_file);
        if candidate.set(path).is_err() {
            return None;
        }
        let base_start = path.len() - base.len();
        // Iterate by index: the borrow of `this.opts` ends before `load_extension` takes `&mut self`.
        for i in 0..this.opts.ext_order_slice(extension_order).len() {
            let ext = &this.opts.ext_order_slice(extension_order)[i];
            let mut buffer = candidate.save();
            if buffer.extend_from_slice(ext).is_ok()
                && let Some(result) = this.load_extension(&buffer, base_start, dir_entry)
            {
                return Some(result);
            }
        }

        for i in 0..this.opts.extra_cjs_extensions.len() {
            let ext = &this.opts.extra_cjs_extensions[i];
            let mut buffer = candidate.save();
            if buffer.extend_from_slice(ext).is_ok()
                && let Some(result) = this.load_extension(&buffer, base_start, dir_entry)
            {
                return Some(result);
            }
        }

        // TypeScript-specific behavior: try rewriting ".js" to ".ts".
        if let Some(last_dot) = strings::last_index_of_char(base, b'.') {
            let ext = &base[last_dot..base.len()];
            let exts = rewritten_file_extensions(ext, || {
                strings::path_contains_node_modules_folder(path)
                    && !this.opts.conditions.import.contains_key(b"aot")
            });
            if !exts.is_empty() {
                for ext_to_replace in exts {
                    candidate.truncate(base_start);
                    if candidate.extend_from_slice(&base[..last_dot]).is_err()
                        || candidate.extend_from_slice(ext_to_replace).is_err()
                    {
                        continue;
                    }
                    let file_name = &candidate[base_start..];

                    let (ts_query, ts_dirname_fd) = dir_entry.get().lookup(file_name);
                    if let Some(query) = ts_query {
                        if query.entry().kind(this.rfs(), this.store_fd)
                            == Fs::file_system::EntryKind::File
                        {
                            if let Some(debug) = this.debug_logs.as_mut() {
                                debug.add_note_fmt(format_args!(
                                    "Rewrote to \"{}\" ",
                                    bstr::BStr::new(file_name)
                                ));
                            }

                            return Some(LoadResult {
                                path: query
                                    .entry()
                                    .abs_path_or_fill(|| {
                                        let mut path = bun_paths::Path::from(query.entry().dir);
                                        path.push(file_name);
                                        path
                                    })
                                    .as_bytes(),
                                dirname_fd: ts_dirname_fd,
                                file_fd: query.entry().fd(),
                            });
                        }
                    }
                    if let Some(debug) = this.debug_logs.as_mut() {
                        debug.add_note_fmt(format_args!(
                            "Failed to rewrite \"{}\" ",
                            bstr::BStr::new(base)
                        ));
                    }
                }
            }
        }

        if let Some(debug) = this.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Failed to find \"{}\" ",
                bstr::BStr::new(path)
            ));
        }

        if FeatureFlags::WATCH_DIRECTORIES {
            // For existent directories which don't find a match
            // Start watching it automatically,
            if let Some(watcher) = this.watcher.as_ref() {
                if let Some(dir) = dir_entry.get().dir() {
                    watch_directory(watcher, dir);
                }
            }
        }
        None
    }

    fn load_extension(
        &mut self,
        path: &[u8],
        base_start: usize,
        dir_entry: bun_ptr::BackRef<Fs::file_system::real_fs::EntriesOption>,
    ) -> Option<LoadResult> {
        let file_name = &path[base_start..];

        if let Some(debug) = self.debug_logs.as_mut() {
            debug.add_note_fmt(format_args!(
                "Checking for file \"{}\" ",
                bstr::BStr::new(path)
            ));
        }

        let (ext_query, dirname_fd) = dir_entry.get().lookup(file_name);
        if let Some(query) = ext_query {
            if query.entry().kind(self.rfs(), self.store_fd) == Fs::file_system::EntryKind::File {
                if let Some(debug) = self.debug_logs.as_mut() {
                    debug.add_note_fmt(format_args!("Found file \"{}\" ", bstr::BStr::new(path)));
                }

                // now that we've found it, we allocate it.
                return Some(LoadResult {
                    path: query.entry().abs_path_or_fill(|| path).as_bytes(),
                    dirname_fd,
                    file_fd: query.entry().fd(),
                });
            }
        }

        None
    }

    fn dir_info_uncached(
        &mut self,
        entries_map: &mut Fs::EntriesMap,
        path: &'static [u8],
        _entries: *mut Fs::file_system::real_fs::EntriesOption,
        result: &allocators::OnceResult<DirInfo::DirInfo>,
        dir_entry_index: allocators::IndexType,
        parent: Option<DirInfoRef>,
        fd: FD,
        package_id: Option<Install::PackageID>,
    ) -> crate::CrateResult<DirInfoRef> {
        // SAFETY: `_entries` is a live slot (caller contract); the payload
        // `DirEntry` is a separate process-lifetime allocation, so the shared
        // `BackRef` survives entries-map traffic. All uses below are `&self`
        // reads under the `entries` lock.
        let dir_entries = bun_ptr::BackRef::new(unsafe { &*_entries }.entries());
        macro_rules! entries {
            () => {
                dir_entries.get()
            };
        }

        let busted = self.dir_cache.removed_value(result);
        // The JSON parser puts nodes in the thread's store, which only the next transpile resets.
        let parses_again = busted.is_some()
            && [&b"package.json"[..], b"tsconfig.json", b"jsconfig.json"]
                .into_iter()
                .any(|name| entries!().has_comptime_query(name));
        let arena = parses_again.then(bun_alloc::Arena::new);
        let mut ast_memory = arena.as_ref().map(bun_ast::ASTMemoryAllocator::borrowing);
        let _ast_scope = ast_memory.as_mut().map(bun_ast::ASTMemoryAllocator::enter);
        let mut info = DirInfo::DirInfo {
            abs_path: path,
            // .abs_real_path = path,
            parent,
            entries: dir_entry_index,
            ..Default::default()
        };

        // A "node_modules" directory isn't allowed to directly contain another "node_modules" directory
        let base = bun_paths::basename(path);

        info.flags
            .set_present(DirInfo::Flag::IsNodeModules, base == b"node_modules");

        // if (entries != null) {
        if !info.is_node_modules() {
            if let Some(entry) = entries!().get_comptime_query(b"node_modules") {
                info.flags.set_present(
                    DirInfo::Flag::HasNodeModules,
                    entry.entry().kind(self.rfs(), self.store_fd)
                        == Fs::file_system::EntryKind::Dir,
                );
            }
        }

        if self.care_about_bin_folder {
            if info.has_node_modules() {
                self.add_bin_dir(&bun_paths::Path::from_parts(&[path, b"node_modules/.bin"]));
            } else if info.is_node_modules() && entries!().has_comptime_query(b".bin") {
                self.add_bin_dir(&bun_paths::Path::from_parts(&[path, b".bin"]));
            }
        }
        // }

        if let Some(parent_) = parent {
            // Propagate the browser scope into child directories
            info.parent_browser_scope = parent_.get_enclosing_browser_scope();
            info.enclosing_tsconfig_json = parent_.enclosing_tsconfig_json;

            if let Some(parent_package_json) = parent_.package_json {
                // https://github.com/oven-sh/bun/issues/229
                if !parent_package_json.name.is_empty() || self.care_about_bin_folder {
                    info.enclosing_package_json = Some(parent_package_json);
                }

                if parent_package_json.lists_dependencies() {
                    info.package_json_for_dependencies = Some(parent_package_json);
                }
            }

            info.enclosing_package_json = info
                .enclosing_package_json
                .or(parent_.enclosing_package_json);
            info.package_json_for_dependencies = info
                .package_json_for_dependencies
                .or(parent_.package_json_for_dependencies);

            // Make sure "absRealPath" is the real path of the directory (resolving any symlinks)
            if !self.opts.preserve_symlinks {
                if let Some(parent_entries) = parent_.get_entries(entries_map, self.generation) {
                    if let Some(lookup) = parent_entries.get(base) {
                        let entries_fd = entries!().fd;
                        if entries_fd.is_valid() && !lookup.entry().fd().is_valid() && self.store_fd
                        {
                            // Every cached-`Entry` rewrite takes the per-entry mutex.
                            let _entry_guard = lookup.entry().lock();
                            lookup.entry().set_fd_locked(entries_fd);
                        }

                        let mut symlink = lookup.entry().symlink(self.rfs(), self.store_fd);
                        if !symlink.is_empty() {
                            if let Some(logs) = self.debug_logs.as_mut() {
                                let mut buf = Vec::new();
                                let _ = write!(
                                    &mut buf,
                                    "Resolved symlink \"{}\" to \"{}\"",
                                    bstr::BStr::new(path),
                                    bstr::BStr::new(symlink)
                                );
                                logs.add_note(buf);
                            }
                            info.abs_real_path = symlink;
                        } else if !parent_.abs_real_path.is_empty()
                            && let Some(joined) = Fs::join_dir_entry(parent_.abs_real_path, base)
                        {
                            symlink = lookup.entry().set_symlink(&joined)?;

                            if let Some(logs) = self.debug_logs.as_mut() {
                                let mut buf = Vec::new();
                                let _ = write!(
                                    &mut buf,
                                    "Resolved symlink \"{}\" to \"{}\"",
                                    bstr::BStr::new(path),
                                    bstr::BStr::new(symlink)
                                );
                                logs.add_note(buf);
                            }
                            info.abs_real_path = symlink;
                        }
                    }
                }
            }

            if parent_.is_node_modules() || parent_.is_inside_node_modules() {
                info.flags
                    .set_present(DirInfo::Flag::InsideNodeModules, true);
            }
        }

        // Record if this directory has a package.json file
        if self.opts.load_package_json {
            if let Some(lookup) = entries!().get_comptime_query(b"package.json") {
                if lookup.entry().kind(self.rfs(), self.store_fd)
                    == Fs::file_system::EntryKind::File
                {
                    let last = busted.and_then(|busted| busted.package_json);
                    // A package in the global cache has a `package_id`, and keeps it even if its
                    // tarball shipped a `node_modules` folder.
                    info.package_json = if self.use_package_manager()
                        && (package_id.is_some() || !info.has_node_modules())
                        && !info.is_node_modules()
                    {
                        self.parse_package_json::<true>(
                            path,
                            if FeatureFlags::STORE_FILE_DESCRIPTORS {
                                fd
                            } else {
                                FD::INVALID
                            },
                            package_id,
                            last,
                        )
                    } else {
                        self.parse_package_json::<false>(
                            path,
                            if FeatureFlags::STORE_FILE_DESCRIPTORS {
                                fd
                            } else {
                                FD::INVALID
                            },
                            None,
                            last,
                        )
                    };

                    info.flags.set_present(
                        DirInfo::Flags::HasUnreadablePackageJson,
                        core::mem::take(&mut self.failed_to_read_package_json),
                    );

                    if let Some(pkg) = info.package_json {
                        if pkg.browser_map.count() > 0 {
                            info.flags.insert(DirInfo::Flag::IsBrowserScope);
                        }

                        if !pkg.name.is_empty() || self.care_about_bin_folder {
                            info.enclosing_package_json = Some(pkg);
                        }

                        if pkg.lists_dependencies() {
                            info.package_json_for_dependencies = Some(pkg);
                        }

                        if let Some(logs) = self.debug_logs.as_mut() {
                            logs.add_note_fmt(format_args!(
                                "Resolved package.json in \"{}\"",
                                bstr::BStr::new(path)
                            ));
                        }
                    }
                }
            }
        }

        info.package_json_for_module_type = info
            .package_json
            .or_else(|| parent.and_then(|parent_| parent_.package_json_for_module_type));

        // Record if this directory has a tsconfig.json or jsconfig.json file
        if self.opts.load_tsconfig_json {
            let mut tsconfig_path = None;
            if let Some(lookup) = entries!().get_comptime_query(b"tsconfig.json") {
                if lookup.entry().kind(self.rfs(), self.store_fd)
                    == Fs::file_system::EntryKind::File
                {
                    let parts = [path, b"tsconfig.json".as_slice()];
                    tsconfig_path = abs_path_in(bufs!(dir_info_uncached_filename), &parts);
                }
            }
            if tsconfig_path.is_none() {
                if let Some(lookup) = entries!().get_comptime_query(b"jsconfig.json") {
                    if lookup.entry().kind(self.rfs(), self.store_fd)
                        == Fs::file_system::EntryKind::File
                    {
                        let parts = [path, b"jsconfig.json".as_slice()];
                        tsconfig_path = abs_path_in(bufs!(dir_info_uncached_filename), &parts);
                    }
                }
            }

            if let Some(tsconfigpath) = tsconfig_path {
                let fd = if FeatureFlags::STORE_FILE_DESCRIPTORS {
                    fd
                } else {
                    FD::ZERO
                };
                let is_of_dependency = info.is_node_modules() || info.is_inside_node_modules();
                // It is for the resolvers that read it. What is wrong with it is not an error of
                // one that reads another in its place.
                let is_ignored = is_of_dependency || self.opts.overrides_tsconfig();
                let _ignored = is_ignored.then(|| self.log.set_for_scope(bun_ast::Log::init()));
                // A cycle, or too long a chain, leaves the directory with the configuration around it.
                if let Ok(mut tsconfig) = self.load_tsconfig(tsconfigpath, fd) {
                    if let Some(tsconfig) = tsconfig.as_deref_mut()
                        && !info.abs_real_path.is_empty()
                    {
                        tsconfig.name_jsx_files_by_real_path();
                    }
                    let last = busted.and_then(|busted| busted.tsconfig_json);
                    info.tsconfig_json = tsconfig.map(|it| match last {
                        Some(last) if *last == *it => {
                            TSConfigJSON::destroy(it);
                            last
                        }
                        // A leaked Box, interned into DirInfo: it outlives the resolver.
                        _ => &*Box::leak(it),
                    });
                    info.enclosing_tsconfig_json = info.tsconfig_json;
                }
            }
        }

        if let Some(tsconfig) = info.enclosing_tsconfig_json
            && (tsconfig.has_base_url() || tsconfig.paths.count() > 0)
            && tsconfig.is_inside_node_modules()
        {
            let is_source = |name: &[u8]| {
                name.ends_with(b".jsx")
                    || (is_typescript_path(name) && !bun_paths::stem(name).ends_with(b".d"))
            };
            let has_sources = tsconfig.abs_path.ends_with(b"jsconfig.json")
                || entries!().data.iter().any(|(name, _)| is_source(name));
            (info.flags).set_present(DirInfo::Flag::HasPackageSources, has_sources);
        }

        // If another thread cached the directory meanwhile, the value with a package ID wins.
        Ok(self.dir_cache.put(result, info, package_id.is_some())?)
    }

    /// The configuration file at `tsconfigpath`, with what it inherits from those that it extends.
    fn load_tsconfig(
        &mut self,
        tsconfigpath: &[u8],
        fd: FD,
    ) -> crate::CrateResult<Option<Box<TSConfigJSON>>> {
        let parsed_tsconfig: Option<Box<TSConfigJSON>> = match self.parse_tsconfig(tsconfigpath, fd)
        {
            Ok(v) => v,
            Err(err) => {
                let pretty = tsconfigpath;
                if err == crate::Error::Sys(bun_errno::SystemErrno::ENOENT) {
                    let _ = self.log.add_error_fmt(
                        None,
                        bun_ast::Loc::EMPTY,
                        format_args!("Cannot find tsconfig file {}", bun_core::fmt::quote(pretty)),
                    );
                } else if err != crate::Error::ParseErrorAlreadyLogged
                    && err != crate::Error::Sys(bun_errno::SystemErrno::EISDIR)
                {
                    let _ = self.log.add_error_fmt(
                        None,
                        bun_ast::Loc::EMPTY,
                        format_args!(
                            "Cannot read file {}: {}",
                            bun_core::fmt::quote(pretty),
                            bstr::BStr::new(err.name())
                        ),
                    );
                }
                None
            }
        };
        self.follow_tsconfig_extends(parsed_tsconfig)
    }

    fn follow_tsconfig_extends(
        &mut self,
        parsed_tsconfig: Option<Box<TSConfigJSON>>,
    ) -> crate::CrateResult<Option<Box<TSConfigJSON>>> {
        if let Some(mut current) = parsed_tsconfig {
            // With `current`, a chain of up to 64 configs.
            let mut parent_configs: BoundedArray<Box<TSConfigJSON>, 63> = BoundedArray::default();
            while !current.extends.is_empty() {
                let extended = resolve_keeping_sep(&[&current.abs_path, b"..", &current.extends]);
                if (parent_configs.iter().chain([&current])).any(|it| *extended == *it.abs_path) {
                    return Err(crate::Error::UnreadableConfig);
                }
                let parent_config_maybe = match self.parse_tsconfig(&extended, FD::INVALID) {
                    Ok(v) => v,
                    Err(err) => {
                        let _ = self.log.add_debug_fmt(
                            None,
                            bun_ast::Loc::EMPTY,
                            format_args!(
                                "{} loading tsconfig.json extends {}",
                                bstr::BStr::new(err.name()),
                                bun_core::fmt::quote(&extended)
                            ),
                        );
                        break;
                    }
                };
                if let Some(parent_config) = parent_config_maybe {
                    parent_configs.append(core::mem::replace(&mut current, parent_config))?;
                } else {
                    break;
                }
            }

            let mut merged_config = current;
            merged_config.jsx_files =
                vec![(merged_config.abs_path.clone(), merged_config.jsx_flags)];
            // starting from the base config (end of the list)
            // successively apply the inheritable attributes to the next config
            while let Some(mut parent_config) = parent_configs.pop() {
                let mc = &mut *merged_config;
                if let Some(v) = parent_config.emit_decorator_metadata {
                    mc.emit_decorator_metadata = Some(v);
                }
                if let Some(v) = parent_config.experimental_decorators {
                    mc.experimental_decorators = Some(v);
                }
                if let Some(v) = parent_config.use_define_for_class_fields {
                    mc.use_define_for_class_fields = Some(v);
                }
                if !parent_config.base_url.is_empty() {
                    mc.base_url = core::mem::take(&mut parent_config.base_url);
                }
                mc.jsx = parent_config.merge_jsx(mc.jsx.clone());
                mc.jsx_flags.insert_all(parent_config.jsx_flags);
                for (_, of_file) in &mut mc.jsx_files {
                    of_file.remove_all(parent_config.jsx_flags);
                }
                let path = parent_config.abs_path.clone();
                mc.jsx_files.push((path, parent_config.jsx_flags));

                if let Some(value) = parent_config.preserve_imports_not_used_as_values {
                    mc.preserve_imports_not_used_as_values = Some(value);
                }
                mc.abs_path = core::mem::take(&mut parent_config.abs_path);

                // TypeScript replaces paths across extends (child overrides parent
                // entirely), so when a more-specific config defines paths, replace
                // rather than merge. base_url_for_paths is set whenever the paths
                // key is present in the JSON (even if empty), so it discriminates
                // "not defined" from "defined as {}" — the latter clears inherited
                // paths per TypeScript semantics.
                if !parent_config.base_url_for_paths.is_empty() {
                    // The previous merged_config.paths is being replaced;
                    // dropping the map frees the values automatically, so the
                    // PathsMap from the deeper config doesn't leak.
                    mc.paths = core::mem::take(&mut parent_config.paths);
                    mc.base_url_for_paths = core::mem::take(&mut parent_config.base_url_for_paths);
                } else {
                    // paths were not moved to merged_config, so they're still owned
                    // by parent_config. base_url_for_paths.len == 0 implies the map
                    // is empty (it's only set when the `paths` key is present in the
                    // JSON), so this is a no-op but documents the ownership.
                    // (Drop handles parent_config.paths.)
                }
                // `destroy` logs what tsconfig-extends-leak.test.ts counts.
                TSConfigJSON::destroy(parent_config);
            }
            return Ok(Some(merged_config));
        }
        Ok(None)
    }

    /// `opts.tsconfig_override`, which this resolver and its workers read in place of the
    /// configuration file of every directory. It is not in `DirInfo`, which every resolver of the
    /// process shares: the runtime, and every `Bun.build`. `None`: there is none.
    pub fn tsconfig_override(&mut self) -> Option<Option<Arc<TSConfigJSON>>> {
        if !self.opts.load_tsconfig_json || !self.opts.overrides_tsconfig() {
            return None;
        }
        if self.opts.tsconfig_override_json.is_none() {
            self.opts.tsconfig_override_json = Some(self.parse_tsconfig_override().map(Arc::from));
        }
        self.opts.tsconfig_override_json.clone()
    }

    fn parse_tsconfig_override(&mut self) -> Option<Box<TSConfigJSON>> {
        if let Some(raw) = &self.opts.tsconfig_raw {
            let path =
                bun_paths::Path::from_parts(&[bun_core::top_level_dir(), b"<tsconfig.json>"]);
            let parsed = self.parse_tsconfig_contents(&path, raw.to_vec());
            return self.follow_tsconfig_extends(parsed).ok().flatten();
        }
        let mut path = bun_paths::Path::from(self.opts.tsconfig_override.as_deref()?);
        // As for `tsc -p`, and for the type check.
        if !strings::contains_char(path.as_bytes(), 0)
            && bun_sys::directory_exists_at(FD::cwd(), &path).unwrap_or(false)
        {
            path.resolve_in_place(&[b"tsconfig.json"]);
        }
        self.load_tsconfig(&path, FD::INVALID).ok().flatten()
    }

    /// The `compilerOptions` that decide how the TypeScript file at `path` becomes JavaScript, if it is in a package with
    /// the "aot" condition and this resolver reads that condition: those of the package's own `package.json`. No
    /// `tsconfig.json` and no flag does, so the package answers alike in every program that installs it.
    /// `None`: another file, or a file of the package that the program runs in.
    pub fn aot_package_config(&mut self, path: &[u8]) -> Option<Arc<TSConfigJSON>> {
        if !is_typescript_path(path) || !self.opts.conditions.import.contains_key(b"aot") {
            return None;
        }
        let directory = bun_paths::dirname(path)?;
        let known =
            (AOT_PACKAGE_CONFIGS.lock().as_ref()).and_then(|all| all.get(directory).cloned());
        if let Some(known) = known {
            return known;
        }
        // Not under the lock: this takes the resolver's own.
        let found = self.find_aot_package_config(directory);
        let mut all = AOT_PACKAGE_CONFIGS.lock();
        all.get_or_insert_default().put(directory, found.clone());
        found
    }

    fn find_aot_package_config(&mut self, directory: &[u8]) -> Option<Arc<TSConfigJSON>> {
        let names_aot = |manifest: &PackageJSON| {
            [&manifest.exports, &manifest.imports]
                .into_iter()
                .flatten()
                .any(|table| table.names_condition(b"aot"))
        };
        let mut manifests: Vec<&'static PackageJSON> = Vec::new();
        let mut package = None;
        let mut next = self.read_dir_info_ignore_error(directory);
        while let Some(info) = next.filter(|info| !info.is_node_modules()) {
            if let Some(manifest) = info.package_json {
                manifests.push(manifest);
                let speaks_for_package = manifest.exports.is_some() || names_aot(manifest);
                if package.is_none() && speaks_for_package {
                    package = Some((info.abs_path, names_aot(manifest)));
                }
            }
            next = info.parent;
        }
        let (package_directory, true) = package? else {
            return None;
        };
        let working_directory = self.fs().top_level_dir();
        if bun_paths::is_parent_or_equal(package_directory, working_directory)
            != bun_paths::ParentEqual::Unrelated
        {
            return None;
        }
        let stated = manifests.into_iter().find_map(|manifest| {
            let parsed = self.parse_tsconfig(manifest.source.path.text, FD::INVALID);
            parsed.ok().flatten().filter(|it| it.has_compiler_options)
        });
        Some(Arc::from(stated.unwrap_or_default()))
    }

    /// `DirInfo::enclosing_tsconfig_json`, for this resolver.
    pub(crate) fn enclosing_tsconfig_json(
        &mut self,
        dir_info: &DirInfo::DirInfo,
    ) -> Option<TSConfigRef> {
        match self.tsconfig_override() {
            Some(it) => it.map(TSConfigRef::Override),
            None => dir_info
                .enclosing_tsconfig_json
                .map(TSConfigRef::OfDirectory),
        }
    }

    /// The tsconfig.json of the project, which is the nearest to `working_directory`, and the files that it extends do
    /// not decide the JSX options that `user` states.
    pub fn note_stated_jsx(
        &mut self,
        user: &::bun_options_types::schema::api::Jsx,
        working_directory: &DirInfo::DirInfo,
    ) {
        self.stated_jsx = StatedJsx {
            fields: StatedJsx::fields_of(user),
            project: match self.tsconfig_override() {
                Some(_) => None,
                None => working_directory.enclosing_tsconfig_json,
            },
        };
    }

    /// `DirInfo::tsconfig_json`, for this resolver.
    pub fn tsconfig_json(&mut self, dir_info: &DirInfo::DirInfo) -> Option<TSConfigRef> {
        match self.tsconfig_override() {
            Some(it) => it.map(TSConfigRef::Override),
            None => dir_info.tsconfig_json.map(TSConfigRef::OfDirectory),
        }
    }
}

/// [`Resolver::aot_package_config`] by directory. Empty without the "aot" condition. Like `DirInfo`, it belongs to no
/// resolver: the runtime transpiles on other threads with copies of one.
static AOT_PACKAGE_CONFIGS: bun_threading::Guarded<
    Option<bun_collections::StringHashMap<Option<Arc<TSConfigJSON>>>>,
> = bun_threading::Guarded::new(None);

fn is_typescript_path(path: &[u8]) -> bool {
    [&b".ts"[..], b".tsx", b".mts", b".cts"]
        .iter()
        .any(|extension| path.ends_with(extension))
}

/// The configuration file that applies in a directory.
pub enum TSConfigRef {
    /// `DirInfo` keeps it for as long as the process lasts.
    OfDirectory(&'static TSConfigJSON),
    /// `Resolver::tsconfig_override`
    Override(Arc<TSConfigJSON>),
}

impl core::ops::Deref for TSConfigRef {
    type Target = TSConfigJSON;
    #[inline]
    fn deref(&self) -> &TSConfigJSON {
        match self {
            TSConfigRef::OfDirectory(it) => it,
            TSConfigRef::Override(it) => it,
        }
    }
}

/// A Node.js builtin that has no polyfill for the browser.
fn stubbed_builtin(name: &[u8]) -> ResultUnion<'_> {
    let mut result = Result::default();
    result.path_pair.primary = Fs::Path::init_with_namespace(name, b"node");
    result.path_pair.primary.is_disabled = true;
    ResultUnion::Success(result)
}

/// `real_path` by way of a link at or above `dir`.
pub(crate) fn path_through_link(dir: DirInfoRef, real_path: &[u8]) -> Option<bun_paths::Path> {
    core::iter::successors(Some(dir), |dir| dir.parent)
        .take_while(|dir| !dir.abs_real_path.is_empty())
        .find_map(|dir| {
            let rest = bun_paths::strip_prefix(real_path, dir.abs_real_path)?;
            Some(bun_paths::Path::resolve(&[dir.abs_path, rest]))
        })
}

/// Looks up the file `path` of `dir` in the "sideEffects" of the nearest package.json.
/// Unlike in esbuild, `found_by`, which led to the file at `found_at`, can keep it too, and one
/// without a name only drops it if that agrees.
fn primary_side_effects(
    dir: DirInfoRef,
    path: &[u8],
    found_by: Option<&PackageJSON>,
    found_at: &[u8],
) -> SideEffects {
    use crate::package_json::SideEffects::{False, Listed};
    const KEPT: SideEffects = SideEffects::HasSideEffects;

    let said = found_by.and_then(|pkg| pkg.side_effects_of(found_at));
    if said == Some(KEPT) {
        return KEPT;
    }
    // What is in "node_modules/pkg/dist/node_modules" without a package.json takes the `false` of "pkg".
    let is_vendored = |dir: DirInfoRef| {
        dir.is_inside_node_modules()
            && dir.parent.is_some_and(|it| it.package_json.is_none())
            && dir
                .enclosing_package_json
                .is_some_and(|it| matches!(it.side_effects, False))
    };
    core::iter::successors(Some(dir), |dir| dir.parent)
        .skip_while(|dir| {
            dir.package_json.is_none() && (!dir.is_node_modules() || is_vendored(dir))
        })
        .take_while(|dir| !dir.is_node_modules())
        .find_map(|dir| {
            let pkg = dir.package_json?;
            // A copy in "dist" may have a list that names nothing from there.
            match (&pkg.side_effects, dir.enclosing_package_json) {
                (Listed { .. }, Some(named))
                    if pkg.name.is_empty()
                        && matches!(named.side_effects, Listed { .. })
                        && named.side_effects_of(path) == Some(KEPT) =>
                {
                    Some(KEPT)
                }
                _ if found_by.is_some_and(|it| core::ptr::eq(it, pkg)) && path == found_at => said,
                _ => (pkg.side_effects_of(path))
                    .filter(|it| said.is_some() || !pkg.name.is_empty() || *it == KEPT),
            }
        })
        .unwrap_or(KEPT)
}

#[inline]
fn is_dot_slash(path: &[u8]) -> bool {
    matches!(path, [b'.', sep] if bun_paths::is_sep(*sep))
}

bun_core::comptime_string_map! {
    static MODULE_TYPE_FROM_EXT: options::ModuleType = {
        b".mjs" => options::ModuleType::Esm,
        b".mts" => options::ModuleType::Esm,
        b".cjs" => options::ModuleType::Cjs,
        b".cts" => options::ModuleType::Cjs,
    };
}

/// `.mjs`/`.mts` are ESM, `.cjs`/`.cts` are CommonJS, anything else is `None`.
#[inline]
pub fn module_type_from_ext(ext: &[u8]) -> Option<options::ModuleType> {
    MODULE_TYPE_FROM_EXT.get(ext).copied()
}

fn load_kind(kind: ast::ImportKind) -> LoadKind {
    match kind {
        ast::ImportKind::Require | ast::ImportKind::RequireResolve => LoadKind::Require,
        _ => LoadKind::Import,
    }
}

/// The package folder in node_modules that contains `path`, with a trailing separator.
fn installed_package_folder(path: &[u8]) -> Option<&[u8]> {
    let needle = bun_paths::NODE_MODULES_NEEDLE;
    let start = strings::last_index_of(path, needle)? + needle.len();
    let is_scoped = path.get(start) == Some(&b'@');
    let end = path[start..]
        .iter()
        .enumerate()
        .filter(|(_, byte)| bun_paths::is_sep(**byte))
        .nth(usize::from(is_scoped))?
        .0;
    Some(&path[..=start + end])
}

/// TypeScript matches `./foo.js` with `./foo.ts` (microsoft/TypeScript#4595). This
/// is esbuild's `rewrittenFileExtensions` table plus Bun's `.js` → `.mts`
/// (oven-sh/bun#12580). `inside_node_modules` gates only `.mjs` and `.cjs`:
/// `DISABLE_AUTO_JS_TO_TS_IN_NODE_MODULES` never applied to `.js`/`.jsx`.
pub fn rewritten_file_extensions(
    ext: &[u8],
    inside_node_modules: impl Fn() -> bool,
) -> &'static [&'static [u8]] {
    match ext {
        // tsc tries `.ts` before `.tsx` even for a `.jsx` import.
        b".js" | b".jsx" => &[b".ts", b".tsx", b".mts"],
        b".mjs" | b".cjs"
            if FeatureFlags::DISABLE_AUTO_JS_TO_TS_IN_NODE_MODULES && inside_node_modules() =>
        {
            &[]
        }
        b".mjs" => &[b".mts"],
        b".cjs" => &[b".cts"],
        _ => &[],
    }
}

// Only the code of these features sets `Resolver::watcher`.
#[inline(never)]
fn watch_directory(watcher: &bun_watcher::Watcher, directory: &'static [u8]) {
    bun_removable_features::removable_definition!(HotReload, watch_directory);
    bun_removable_features::removable_definition!(Bundler, watch_directory);
    watcher.on_maybe_watch_directory(directory);
}
