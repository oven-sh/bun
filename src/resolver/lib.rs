#![allow(non_snake_case)]
#![allow(non_upper_case_globals)]
#![warn(unused_must_use)]
#![feature(adt_const_params)]
#![feature(core_io_borrowed_buf)]
#![cfg_attr(debug_assertions, feature(breakpoint))]
// ──────────────────────────────────────────────────────────────────────────
// Resolver body. Higher-tier deps are reached via lower-tier crates:
// bun_install -> bun_install_types::AutoInstaller trait; bun_standalone_graph ->
// crate::StandaloneModuleGraph trait; HardcodedModule -> bun_resolve_builtins.
// ──────────────────────────────────────────────────────────────────────────

// Submodules. `fs.rs` (full RealFS readdir/stat/kind path) is mounted as
// `fs_full`; the inline `pub mod fs` below remains the canonical type surface
// (FileSystem, RealFS, Path, PathName, Entry, DirEntry, EntryLookup,
// EntriesOption, Implementation) and re-exports from `fs_full`.
pub mod data_url;
pub mod dir_info;
pub mod error;

pub enum LinkedSignatures {}

#[path = "fs.rs"]
mod fs_full;
mod import_meta_glob;
pub mod node_error;
pub mod node_fallbacks;
pub mod package_json;
pub mod tsconfig_json;

pub use error::Error;
pub use error::Result as CrateResult;

// ── Re-exported resolver surface ──────────────────────────────────────────
// Real types live in the `resolver` / `result` / `options` /
// `standalone_module_graph` sibling modules; the header re-exports them so
// dependents see the same paths as the old stub surface.

/// Re-export real `GlobalCache`.
pub use bun_options_types::global_cache::GlobalCache;
/// Re-export real `DataURL`.
pub use data_url::DataURL;
/// Re-export real `DirInfo`.
pub use dir_info::DirInfo;
pub use dir_info::DirInfoRef;
/// Re-export real filesystem `Path`.
pub use fs::Path;
/// Re-export real `PackageJSON`.
pub use package_json::PackageJSON;
/// Re-export real `TSConfigJSON`.
pub use tsconfig_json::TSConfigJSON;

// Re-export the resolver implementation. `Resolver`, `Result`, `MatchResult`,
// `PathPair`, `DebugLogs`, `SideEffects`, etc. are defined in the `resolver` /
// `result` / `standalone_module_graph` sibling modules.
/// Re-export so dependents can spell `bun_resolver::install_types::AutoInstaller`.
pub use ::bun_install_types::resolver_hooks as install_types;
pub use resolver::{Bufs, Resolver, module_type_from_ext, path_of_specifier, resolve_keeping_sep};
pub use result::{
    DebugLogs, DirEntryResolveQueueItem, ExternalKind, FlushMode, LoadResult, MatchResult,
    MatchStatus, PathPair, PluginData, Result, ResultFlags, ResultUnion,
};
pub use standalone_module_graph::{LINKED_BYTECODE_REGION_COUNT, StandaloneModuleGraph};

/// `bun_resolver::fs` namespace; re-exports from `fs_full` plus the
/// in-tree types (`FileSystem`, `RealFS`, `Entry`, ...).
pub mod fs {
    use core::sync::atomic::{AtomicBool, AtomicU32, Ordering};

    use bun_core::ZStr;

    // ── DirnameStore / FilenameStore ─────────────────────────────────────
    // The resolver body interns paths via `dirname_store.append_slice` /
    // `append_parts`. Backed by `bun_alloc::BSSStringList` singletons emitted
    // via `bss_string_list!` (per-monomorphization static + first-call init).

    // `BSSStringList(2048, 128)` → `<{2048*2}, {128+1}>`
    bun_alloc::bss_string_list! { pub dirname_store_backing : 4096, 129 }
    // `bss_singleton!` emits one private `STORAGE` per declare site, so the
    // filename store is declared once, in `fs_full`, and shared with the
    // `readdir` appender (`FilenameStoreAppender`). A second declaration here
    // would be a separate store that `as_interned` cannot see into.
    pub use crate::fs_full::filename_store_backing;

    /// Port of `FileSystem.DirnameStore` (`BSSStringList<2048,128>`).
    pub struct DirnameStore(());
    /// Port of `FileSystem.FilenameStore` (`BSSStringList<4096,64>`).
    pub struct FilenameStore(());

    static DIRNAME_STORE_ZST: DirnameStore = DirnameStore(());
    static FILENAME_STORE_ZST: FilenameStore = FilenameStore(());

    macro_rules! string_store_impl {
        ($t:ty, $zst:ident, $backing:ident) => {
            impl $t {
                #[inline]
                pub fn instance() -> &'static Self {
                    &$zst
                }
                pub fn append_slice(&self, value: &[u8]) -> crate::CrateResult<&'static [u8]> {
                    $backing().append(&value).map_err(crate::Error::Alloc)
                }
                pub fn append_parts(&self, parts: &[&[u8]]) -> crate::CrateResult<&'static [u8]> {
                    $backing().append(&parts).map_err(crate::Error::Alloc)
                }
                /// Format into the store; no intermediate `String`.
                pub fn print(
                    &self,
                    args: core::fmt::Arguments<'_>,
                ) -> core::result::Result<&'static [u8], bun_alloc::AllocError> {
                    // The stack buffer avoids the length-counting pass unless the output is longer.
                    let mut scratch = bun_core::BoundedArray::<u8, 512>::new();
                    match core::fmt::write(&mut scratch, args) {
                        Ok(()) => $backing().append(&scratch.as_slice()),
                        Err(_) => $backing().append(&args),
                    }
                }
                /// `value` with the store's lifetime, if it already points into the store.
                #[inline]
                pub fn as_interned(&self, value: &[u8]) -> Option<&'static [u8]> {
                    $backing().as_interned(value)
                }
            }
        };
    }
    string_store_impl!(DirnameStore, DIRNAME_STORE_ZST, dirname_store_backing);
    string_store_impl!(FilenameStore, FILENAME_STORE_ZST, filename_store_backing);

    macro_rules! string_store_append_impl {
        ($t:ty, $backing:ident) => {
            impl $t {
                /// Interns `value` into the never-freed backing store and
                /// returns the `'static` copy.
                #[inline]
                pub fn append(
                    &self,
                    value: &[u8],
                ) -> core::result::Result<&'static [u8], bun_alloc::AllocError> {
                    $backing().append(&value)
                }
                /// Like `append`, but ASCII-lowercases `value` while copying
                /// it into the store.
                #[inline]
                pub fn append_lower_case(
                    &self,
                    value: &[u8],
                ) -> core::result::Result<&'static [u8], bun_alloc::AllocError> {
                    $backing().append_lower_case(value)
                }
            }
        };
    }
    string_store_append_impl!(DirnameStore, dirname_store_backing);
    string_store_append_impl!(FilenameStore, filename_store_backing);

    // ── FileSystem ───────────────────────────────────────────────────────

    /// Process-global filesystem facade for the resolver. Wraps the real-FS
    /// backend and the dirname/filename interning stores.
    pub struct FileSystem {
        pub fs: Implementation,
        pub dirname_store: &'static DirnameStore,
        pub filename_store: &'static FilenameStore,
    }

    static INSTANCE: FileSystem = FileSystem {
        fs: RealFS {
            entries: Guarded::new(EntriesMap::new()),
            #[cfg(not(windows))]
            file_limit: core::sync::atomic::AtomicUsize::new(0),
        },
        dirname_store: &DIRNAME_STORE_ZST,
        filename_store: &FILENAME_STORE_ZST,
    };
    pub static INSTANCE_LOADED: AtomicBool = AtomicBool::new(false);

    // Windows uses `HANDLE` (no monotone ordering); tracked POSIX-only.
    #[cfg(not(windows))]
    static MAX_FD: core::sync::atomic::AtomicI32 = core::sync::atomic::AtomicI32::new(0);

    static TMPNAME_ID_NUMBER: AtomicU32 = AtomicU32::new(0);

    impl FileSystem {
        /// Generates a unique NUL-terminated temp filename into `buf` from
        /// `extname`, `hash`, a per-process counter, and the current time.
        pub fn tmpname<'b>(
            extname: &[u8],
            buf: &'b mut [u8],
            hash: u64,
        ) -> crate::CrateResult<&'b ZStr> {
            // bun_core has no `time` module yet; use std directly.
            let nanos: u128 = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let hex_value: u64 = hash ^ (nanos as u64);

            bun_core::fmt::buf_print_z(
                buf,
                format_args!(
                    ".{:x}-{:X}.{}",
                    hex_value,
                    TMPNAME_ID_NUMBER.fetch_add(1, Ordering::Relaxed),
                    bstr::BStr::new(extname),
                ),
            )
            .map_err(|_| crate::Error::Sys(bun_errno::SystemErrno::ENOSPC))
        }

        /// The process-lifetime singleton.
        ///
        /// # Panics (debug)
        /// If `init()` has not been called yet.
        #[track_caller]
        #[inline]
        pub fn get() -> &'static FileSystem {
            debug_assert!(
                INSTANCE_LOADED.load(core::sync::atomic::Ordering::Acquire),
                "FileSystem::get() before FileSystem::init()"
            );
            &INSTANCE
        }

        /// Sets the top-level directory and `file_limit`, raising RLIMIT_NOFILE. Later calls do nothing.
        pub fn init(top_level_dir: Option<&[u8]>) -> crate::CrateResult<()> {
            Self::init_with_force::<false>(top_level_dir)
        }

        /// When `FORCE`, re-seeds
        /// the singleton even if already loaded — used by the router test
        /// harness which `chdir`s between fixtures and needs a fresh
        /// `top_level_dir`.
        pub(crate) fn init_with_force<const FORCE: bool>(
            top_level_dir: Option<&[u8]>,
        ) -> crate::CrateResult<()> {
            if INSTANCE_LOADED.load(Ordering::Acquire) && !FORCE {
                return Ok(());
            }
            let cwd: &'static [u8] = match top_level_dir {
                // intern into the process-lifetime `DirnameStore` so
                // callers may pass a borrowed path without leaking it themselves
                // (the singleton outlives every caller).
                Some(d) => DirnameStore::instance().append_slice(d)?,
                None => {
                    let mut buf = bun_paths::path_buffer_pool::get();
                    DirnameStore::instance().append_slice(bun_core::getcwd(&mut buf)?.as_bytes())?
                }
            };
            // Seed the lower-tier `bun_paths::fs::FileSystem` singleton with the
            // same cwd. In debug builds `Path::from_top_level_dir` needs `bun_paths::fs::FileSystem::
            // instance()` (a strict `OnceLock` — panics if unset), and the
            // doc-comment on that `init` names this as the intended seeding
            // point. This keeps both halves in lockstep.
            // The call is a no-op on subsequent inits (`OnceLock::set` returns
            // `Err`). `cwd` is passed as raw bytes — POSIX paths are not
            // guaranteed UTF-8, and the lower tier stores/serves bytes.
            bun_paths::fs::FileSystem::init(cwd);
            bun_core::set_top_level_dir(cwd);
            let _file_limit = RealFS::adjust_ulimit();
            #[cfg(not(windows))]
            INSTANCE.fs.file_limit.store(_file_limit, Ordering::Relaxed);
            INSTANCE_LOADED.store(true, Ordering::Release);
            // Initialize the store before a resolver thread uses it.
            let _ = dir_entry::EntryStore::instance();
            Ok(())
        }

        /// Records `_fd` as the highest file descriptor seen so far
        /// (POSIX-only; no-op on Windows).
        #[inline]
        pub fn set_max_fd(_fd: bun_sys::RawFd) {
            #[cfg(windows)]
            {
                return;
            }
            #[cfg(not(windows))]
            {
                if !bun_core::feature_flags::STORE_FILE_DESCRIPTORS {
                    return;
                }
                MAX_FD.fetch_max(_fd, Ordering::Relaxed);
            }
        }

        /// Highest fd seen via `set_max_fd`.
        #[inline]
        #[cfg(not(windows))]
        pub(crate) fn max_fd() -> bun_sys::RawFd {
            MAX_FD.load(Ordering::Relaxed)
        }

        /// Returns the process cwd. `process.chdir()` on any thread replaces it.
        #[inline]
        pub fn top_level_dir(&self) -> &'static [u8] {
            bun_core::top_level_dir()
        }

        /// `dir` must be `'static` and never written again (interned in
        /// `DirnameStore` or a process-lifetime buffer like `cwd_buf`).
        #[inline]
        pub fn set_top_level_dir(&self, dir: &'static [u8]) {
            bun_core::set_top_level_dir(dir);
        }

        /// `top_level_dir` with any trailing separator stripped (root `/` is
        /// left intact).
        pub fn top_level_dir_without_trailing_slash(&self) -> &'static [u8] {
            bun_paths::without_trailing_sep(self.top_level_dir())
        }

        /// The process-global directory-name interning store.
        #[inline]
        pub fn dirname_store(&self) -> &'static DirnameStore {
            self.dirname_store
        }
        /// The process-global file-name interning store.
        #[inline]
        pub fn filename_store(&self) -> &'static FilenameStore {
            self.filename_store
        }

        /// See `RealFS::staging_dir`.
        #[inline]
        pub fn staging_dir() -> Option<&'static [u8]> {
            RealFS::staging_dir()
        }

        /// Returns the cached
        /// `*EntriesOption` slot owned by the resolver's BSSMap singleton
        /// (process-lifetime).
        #[inline]
        pub fn read_directory(
            &self,
            dir: &[u8],
            generation: Generation,
            store_fd: bool,
        ) -> crate::CrateResult<&'static EntriesOption> {
            self.fs.read_directory(dir, None, generation, store_fd)
        }
    }

    // ── PathName / Path ──────────────────────────────────────────────────
    // CANONICAL: re-exported from `bun_paths::fs` (D090). The struct defs,
    // `init`/`is_file`/`source_dir`/etc, and `Default`/`Clone`/`Copy` derives
    // live there; only resolver-tier methods (those needing `FilenameStore`,
    // `bun_wyhash`, `bun_options_types`) remain here as an extension trait.
    pub use bun_paths::fs::{Path, PathName};

    /// `value` with the stores' lifetime, if it already points into the
    /// process-lifetime `DirnameStore` or `FilenameStore`. Only their fixed
    /// backing buffers are checked; a path that spilled into an overflow
    /// allocation reads as not interned.
    #[inline]
    pub fn as_interned_path(value: &[u8]) -> Option<&'static [u8]> {
        DirnameStore::instance()
            .as_interned(value)
            .or_else(|| FilenameStore::instance().as_interned(value))
    }

    /// Intern a `Path.namespace` for `dupe_alloc`. The common `file`/empty
    /// namespace is a static literal (no allocation); anything else is interned
    /// into the process-lifetime `FilenameStore`.
    #[inline]
    fn dupe_namespace(namespace: &[u8]) -> crate::CrateResult<&'static [u8]> {
        match namespace {
            b"" | b"file" => Ok(b"file"),
            ns => FilenameStore::instance().append_slice(ns),
        }
    }

    /// Resolver-tier `Path` methods that pull deps `bun_paths` can't
    /// reach (`FilenameStore`/`DirnameStore`, `bun_options_types`,
    /// `bun_string`). Import this trait to call `.loader()` / `.dupe_alloc()`
    /// on a `Path`.
    pub trait PathResolverExt<'a> {
        /// Intern `text`/`pretty` into the process-lifetime `FilenameStore`
        /// (reusing an already-interned `text`); when `pretty` is not a
        /// sub-string of `text`, `pretty` and any not-yet-interned
        /// `text`/`namespace` go in `alloc` (the per-build bundle arena)
        /// instead. See the impl for why.
        fn dupe_alloc<'b>(
            &self,
            alloc: &'b bun_alloc::MimallocArena,
        ) -> crate::CrateResult<Path<'b>>;
        fn dupe_alloc_fix_pretty<'b>(
            &self,
            alloc: &'b bun_alloc::MimallocArena,
        ) -> crate::CrateResult<Path<'b>>;
        fn loader(&self, loaders: &bun_ast::LoaderHashTable) -> Option<bun_ast::Loader>;
    }

    impl<'a> PathResolverExt<'a> for Path<'a> {
        /// Interns `text`/`pretty` into the
        /// process-static `FilenameStore`, or copies them into `alloc`.
        ///
        /// Short-circuit: if `text` (and, where relevant,
        /// `pretty`) already points into a process-lifetime store
        /// (`FilenameStore` or `DirnameStore`), the slices are already `'static`
        /// and we return the path unchanged instead of appending a duplicate.
        /// Skipping this check makes the append-only `FilenameStore` grow without
        /// bound across repeated in-process `Bun.build()` calls, eventually
        /// tripping the overflow-block cap (index-out-of-bounds panic).
        fn dupe_alloc<'b>(
            &self,
            alloc: &'b bun_alloc::MimallocArena,
        ) -> crate::CrateResult<Path<'b>> {
            let already_interned = |text: &'static [u8], pretty: &'static [u8]| Path::<'b> {
                text,
                pretty,
                namespace: match self.namespace {
                    b"" => b"",
                    b"file" => b"file",
                    ns => as_interned_path(ns).unwrap_or_else(|| alloc.alloc_slice_copy(ns)),
                },
                is_symlink: self.is_symlink,
                is_disabled: self.is_disabled,
                ignored_suffix_len: self.ignored_suffix_len,
            };

            if core::ptr::eq(self.text.as_ptr(), self.pretty.as_ptr())
                && self.text.len() == self.pretty.len()
            {
                if let Some(text) = as_interned_path(self.text) {
                    return Ok(already_interned(text, text));
                }
                // `Path::init` sets `pretty == text`, matching the aliased input.
                let text = FilenameStore::instance().append_slice(self.text)?;
                let mut new_path = Path::<'static>::init(text);
                new_path.namespace = dupe_namespace(self.namespace)?;
                new_path.is_symlink = self.is_symlink;
                new_path.is_disabled = self.is_disabled;
                new_path.ignored_suffix_len = self.ignored_suffix_len;
                Ok(new_path)
            } else if self.pretty.is_empty() {
                if let Some(text) = as_interned_path(self.text) {
                    return Ok(already_interned(text, b""));
                }
                let text = FilenameStore::instance().append_slice(self.text)?;
                let mut new_path = Path::<'static>::init(text);
                new_path.pretty = b"";
                new_path.namespace = dupe_namespace(self.namespace)?;
                new_path.is_symlink = self.is_symlink;
                new_path.is_disabled = self.is_disabled;
                new_path.ignored_suffix_len = self.ignored_suffix_len;
                Ok(new_path)
            } else if let Some([offset, len]) =
                bun_alloc::range_of_slice_in_buffer(self.pretty, self.text)
            {
                // `pretty` is a sub-slice of `text`.
                if let Some(text) = as_interned_path(self.text) {
                    return Ok(already_interned(
                        text,
                        &text[offset as usize..][..len as usize],
                    ));
                }
                let text = FilenameStore::instance().append_slice(self.text)?;
                let mut new_path = Path::<'static>::init(text);
                new_path.pretty = &text[offset as usize..][..len as usize];
                new_path.namespace = dupe_namespace(self.namespace)?;
                new_path.is_symlink = self.is_symlink;
                new_path.is_disabled = self.is_disabled;
                new_path.ignored_suffix_len = self.ignored_suffix_len;
                Ok(new_path)
            } else {
                if let (Some(text), Some(pretty)) =
                    (as_interned_path(self.text), as_interned_path(self.pretty))
                {
                    return Ok(already_interned(text, pretty));
                }
                let mut new_path =
                    if let Some(offset) = bun_core::strings::index_of(self.text, self.pretty) {
                        // `text` contains `pretty`; re-slice the interned copy.
                        let text = match as_interned_path(self.text) {
                            Some(text) => text,
                            None => FilenameStore::instance().append_slice(self.text)?,
                        };
                        let mut p = Path::<'static>::init(text);
                        p.pretty = &text[offset..][..self.pretty.len()];
                        p
                    } else {
                        // Disjoint `text`/`pretty`: a file outside `top_level_dir`
                        // (`pretty` starts with `../`) or a plugin module in a
                        // non-`file` namespace (`pretty` is `<ns>:<text>`). `pretty` is
                        // recomputed every build, and so are `text`/`namespace` unless
                        // the resolver already interned them, so they go in the
                        // per-build arena rather than growing the append-only stores
                        // on every `Bun.build()`. Holders that outlive the bundle (the
                        // file watcher) copy.
                        let arena_z = |s: &[u8]| -> &'b [u8] {
                            let buf: &'b mut [u8] = alloc.alloc_slice_fill_copy(s.len() + 1, 0u8);
                            buf[..s.len()].copy_from_slice(s);
                            &buf[..s.len()]
                        };
                        let mut p = Path::<'b>::init(
                            as_interned_path(self.text).unwrap_or_else(|| arena_z(self.text)),
                        );
                        p.pretty = arena_z(self.pretty);
                        p.namespace = match self.namespace {
                            b"" | b"file" => b"file",
                            ns => as_interned_path(ns).unwrap_or_else(|| arena_z(ns)),
                        };
                        p.is_symlink = self.is_symlink;
                        p.is_disabled = self.is_disabled;
                        p.ignored_suffix_len = self.ignored_suffix_len;
                        return Ok(p);
                    };
                new_path.namespace = dupe_namespace(self.namespace)?;
                new_path.is_symlink = self.is_symlink;
                new_path.is_disabled = self.is_disabled;
                new_path.ignored_suffix_len = self.ignored_suffix_len;
                Ok(new_path)
            }
        }

        fn dupe_alloc_fix_pretty<'b>(
            &self,
            alloc: &'b bun_alloc::MimallocArena,
        ) -> crate::CrateResult<Path<'b>> {
            #[cfg(not(windows))]
            {
                self.dupe_alloc(alloc)
            }
            #[cfg(windows)]
            {
                // If `pretty` contains no backslashes it is already POSIX-style.
                // Short-circuiting preserves the `pretty.ptr == text.ptr` aliasing
                // optimisation inside `dupe_alloc` and avoids a fresh FilenameStore alloc.
                if !bun_core::strings::contains_char(self.pretty, b'\\') {
                    return self.dupe_alloc(alloc);
                }
                let mut new = self.clone();
                new.pretty = b"";
                let mut new = new.dupe_alloc(alloc)?;
                // The posix-normalized
                // display path goes into the per-build arena, not the
                // process-lifetime `FilenameStore` (it is recomputed each build).
                let pretty: &'b mut [u8] = alloc.alloc_slice_copy(self.pretty);
                let suffix_start = pretty.len() - self.ignored_suffix().len();
                bun_paths::to_portable_in_place(&mut pretty[..suffix_start]);
                new.pretty = pretty;
                new.assert_pretty_is_valid();
                Ok(new)
            }
        }

        fn loader(&self, loaders: &bun_ast::LoaderHashTable) -> Option<bun_ast::Loader> {
            use bun_ast::Loader;
            if self.is_data_url() {
                return Some(Loader::Dataurl);
            }

            let name = self.name();
            let ext = name.ext;

            let result =
                Loader::from_file_extension(name.filename, |ext| loaders.get(ext).copied())
                    .or_else(|| Loader::from_string(ext));
            if result.is_none() || result == Some(Loader::Json) {
                let str = name.filename;
                if str == b"package.json" || str == b"bun.lock" {
                    return Some(Loader::Jsonc);
                }

                if str.ends_with(b".jsonc") {
                    return Some(Loader::Jsonc);
                }

                if str.starts_with(b"tsconfig.") || str.starts_with(b"jsconfig.") {
                    if str.ends_with(b".json") {
                        return Some(Loader::Jsonc);
                    }
                }
            }
            result
        }
    }

    // ── Entry / DirEntry / EntryKind ─────────────────────────────────────
    // Canonical definitions live in `fs.rs` (mounted as `crate::fs_full`).
    // Re-exported here so the public path `bun_resolver::fs::*` is preserved.
    pub use crate::fs_full::{
        DirEntry, DirEntryIterator, Entry, EntryKind, EntryLookup, EntryStat,
        FilenameStoreAppender, dir_entry, join_dir_entry,
    };

    use bun_core::Generation;
    use bun_ptr::Interned;
    use bun_sys::Fd;
    use bun_threading::Guarded;

    // Port of `threadlocal var temp_entries_option: EntriesOption = undefined` —
    // `read_directory*` returns a pointer into this when the entry-cache is
    // disabled or the path is `mark_not_found`. `RefCell` (not `UnsafeCell`) so
    // the per-thread unique-borrow is debug-checked; matches the sibling
    // `TEMP_ENTRIES_OPTION` in `fs.rs`.
    thread_local! {
        static TEMP_ENTRIES_OPTION: core::cell::RefCell<core::mem::MaybeUninit<EntriesOption>> =
            const { core::cell::RefCell::new(core::mem::MaybeUninit::uninit()) };
    }

    fn temp_entries_option_write(value: EntriesOption) -> &'static EntriesOption {
        TEMP_ENTRIES_OPTION.with_borrow_mut(|slot| {
            slot.write(value);
            // SAFETY: just wrote; threadlocal storage outlives the caller.
            // Re-erase to 'static for the BSSMap-shaped
            // unbounded `&EntriesOption` return type — the `RefMut` guard
            // drops immediately on return, so no live `RefCell` borrow aliases
            // the escaped reference.
            unsafe { &*slot.as_ptr() }
        })
    }

    // Modeled as
    // an unbounded `&mut DirEntry` so resolver match arms (`Entries(entries) =>
    // entries.dir`) auto-deref. The backing storage is the BSSMap singleton;
    // `'static` is the ARENA lifetime.
    pub enum EntriesOption {
        Entries(&'static mut DirEntry),
        Err(dir_entry::Err),
    }

    impl EntriesOption {
        // Payload is `&'static mut DirEntry`; auto-deref coerces to `&DirEntry` / `&mut DirEntry`.
        bun_core::enum_unwrap!(pub EntriesOption, Entries => fn entries / entries_mut -> DirEntry);

        /// The listing, or the error that reading the directory gave.
        pub fn try_entries(&self) -> crate::CrateResult<&DirEntry> {
            match self {
                EntriesOption::Entries(entries) => Ok(&**entries),
                EntriesOption::Err(err) => Err(err.canonical_error),
            }
        }

        pub(crate) fn as_entries(&self) -> Option<&DirEntry> {
            match self {
                EntriesOption::Entries(entries) => Some(&**entries),
                EntriesOption::Err(_) => None,
            }
        }

        /// Probe the cached listing for `query` and return the lookup plus the
        /// listing fd, in one `entries` critical section. A
        /// stale-generation re-read rewrites the slot's `DirEntry` (and frees
        /// the old map's buckets) in place under that lock, so the map must
        /// not be walked after unlock; the returned entry is
        /// EntryStore-owned and stays valid. The caller must NOT already hold
        /// the `entries` lock (it is non-recursive).
        pub(crate) fn lookup(&self, query: &[u8]) -> (Option<crate::fs_full::EntryLookup>, Fd) {
            let _lock = FileSystem::get().fs.entries.lock();
            match self {
                EntriesOption::Entries(entries) => (entries.get(query), entries.fd),
                EntriesOption::Err(_) => (None, Fd::INVALID),
            }
        }

        /// Listing dir snapshot under the `entries` lock (watch
        /// registration); `None` when the slot holds a read error.
        pub(crate) fn dir(&self) -> Option<&'static [u8]> {
            let _lock = FileSystem::get().fs.entries.lock();
            match self {
                EntriesOption::Entries(entries) => Some(entries.dir),
                EntriesOption::Err(_) => None,
            }
        }
    }

    /// Fixed-capacity (2048-entry) BSS-backed hash map for the directory-entry
    /// cache. Keys are not stored — only their hashes — so lookups cannot
    /// recover key bytes (`BSSMapInner` is the keyless inner shape).
    type EntriesOptionMap = bun_alloc::BSSMapInner<EntriesOption, 2048, true>;

    // Per-monomorphization singleton storage for `EntriesOption.Map`.
    bun_alloc::bss_map_inner! { entries_option_map : EntriesOption, 2048, true }

    /// Resolver-side wrapper over `EntriesOptionMap` exposing the BSSMap surface
    /// (`get`, `get_or_put`, `at_index`, `mark_not_found`). Every call resolves to
    /// the `entries_option_map()` singleton; this keeps
    /// `RealFS` small without inlining the (large) backing array.
    ///
    /// The only instance is in `RealFS::entries`.
    pub struct EntriesMap {
        /// The slot of each directory that was ever listed. Slots are never freed, so its next listing goes there.
        listings: bun_alloc::IndexMap,
        /// One slot for each error, which the directories share.
        errors: Vec<(crate::Error, bun_alloc::IndexType)>,
    }
    impl EntriesMap {
        const fn new() -> Self {
            Self {
                listings: bun_alloc::IndexMap::with_hasher(core::hash::BuildHasherDefault::new()),
                errors: Vec::new(),
            }
        }
        #[inline]
        fn inner(&mut self) -> &mut EntriesOptionMap {
            // SAFETY: the singleton is never freed, and `&mut self` proves that `entries` is locked.
            unsafe { &mut *entries_option_map() }
        }
        pub fn get(&mut self, key: &[u8]) -> Option<&mut EntriesOption> {
            self.inner().get(key)
        }
        pub(crate) fn get_or_put(&mut self, key: &[u8]) -> bun_alloc::Result {
            self.inner().get_or_put(key)
        }
        pub(crate) fn at_index(
            &mut self,
            index: bun_alloc::IndexType,
        ) -> Option<&mut EntriesOption> {
            self.inner().at_index(index)
        }
        pub(crate) fn mark_not_found(&mut self, result: bun_alloc::Result) {
            self.inner().mark_not_found(result)
        }
        pub(crate) fn remove(&mut self, key: &[u8]) -> bool {
            self.inner().remove(key)
        }

        /// The listing that the directory has, or had before it was busted. The next one takes over its name, its entries and its slot.
        fn listing_to_replace(&mut self, result: &bun_alloc::Result) -> Option<&mut DirEntry> {
            let index = *self.listings.get(&result.hash)?;
            let listing = self.at_index(index)?.entries_mut();
            if index != result.index {
                listing.forget_paths();
            }
            Some(listing)
        }

        fn put_listing(
            &mut self,
            result: &mut bun_alloc::Result,
            listing: DirEntry,
        ) -> crate::CrateResult<*mut EntriesOption> {
            if let Some(&index) = self.listings.get(&result.hash) {
                let slot = self.inner().link(result, index);
                slot.entries_mut().replace_with(listing);
                return Ok(std::ptr::from_mut(slot));
            }
            // Leaked: it lives as long as the `entries_option_map()` singleton.
            let listing = EntriesOption::Entries(Box::leak(Box::new(listing)));
            let slot = std::ptr::from_mut(self.inner().put(result, listing)?);
            self.listings.insert(result.hash, result.index);
            Ok(slot)
        }

        /// The slot of `result`, if its listing serves `generation`.
        pub(crate) fn fresh_listing(
            &mut self,
            result: &bun_alloc::Result,
            generation: Generation,
        ) -> Option<*mut EntriesOption> {
            let slot = self.at_index(result.index)?;
            let is_fresh = !slot.as_entries()?.is_stale_for(generation);
            is_fresh.then_some(std::ptr::from_mut(slot))
        }

        /// Caches the entries of `handle` up to the first that cannot be read. An invalid one has none.
        pub(crate) fn read_listing(
            &mut self,
            result: &mut bun_alloc::Result,
            dir: &[u8],
            generation: Generation,
            handle: Fd,
            store_fd: bool,
        ) -> crate::CrateResult<*mut EntriesOption> {
            let last = self.listing_to_replace(result).map(|last| &*last);
            let dir = match last {
                Some(last) => last.dir,
                None => DirnameStore::instance().append_slice(dir)?,
            };
            let mut listing = DirEntry::init(dir, generation);

            // Pre-size `data` so the per-entry inserts below skip the
            // 1→2→4→…→N hashbrown rehash cascade from an empty table. 64
            // covers a typical node_modules package dir; larger dirs
            // still rehash from there (cheap relative to starting at 0).
            listing
                .data
                .reserve(last.map_or(64, |last| last.data.count()));

            if handle.is_valid() {
                let mut iter = bun_sys::iterate_dir(handle);
                let mut filename_store = FilenameStoreAppender::new();
                while let Ok(Some(entry)) = iter.next() {
                    listing.add_entry_with_store(last, &entry, &mut filename_store)?;
                }
            }
            if store_fd {
                listing.fd = handle;
            }
            bun_core::scoped_log!(
                crate::fs_full::Fs,
                "readdir({}, {}) = {}",
                handle,
                bstr::BStr::new(dir),
                listing.data.count(),
            );
            self.put_listing(result, listing)
        }
    }

    /// The active filesystem backend (always the real filesystem).
    pub(crate) type Implementation = RealFS;

    // ── RealFS ───────────────────────────────────────────────────────────

    /// Real-filesystem backend: directory-entry cache plus fd-limit
    /// bookkeeping.
    pub struct RealFS {
        pub entries: Guarded<EntriesMap>,
        /// `Relaxed`: the value publishes no other memory.
        #[cfg(not(windows))]
        file_limit: core::sync::atomic::AtomicUsize,
    }

    impl RealFS {
        /// Port of `RealFS.adjustUlimit` — always try to max out how many
        /// files we can keep open. Returns 0 when the limit cannot be read:
        /// `need_to_close_files` is then always true and no fd stays cached.
        /// `--watch`/`--hot` register an imported module through its cached
        /// fd, so they then only see the entry point.
        pub(crate) fn adjust_ulimit() -> usize {
            #[cfg(not(unix))]
            {
                usize::MAX
            }
            #[cfg(unix)]
            {
                let resource = bun_sys::posix::RlimitResource::NOFILE;
                // Node ignores a failed getrlimit(RLIMIT_NOFILE) too (`PlatformInit`).
                let Ok(mut lim) = bun_sys::posix::getrlimit(resource) else {
                    return 0;
                };

                // Cap at 1<<20 to match Node.js. On macOS the hard limit defaults to
                // RLIM_INFINITY; raising soft anywhere near INT_MAX breaks child processes
                // that read the limit into an int.
                let target = {
                    // musl has extremely low defaults, so ensure at least 163840 there.
                    #[cfg(target_env = "musl")]
                    let max = lim.max.max(163_840);
                    #[cfg(not(target_env = "musl"))]
                    let max = lim.max;
                    max.min(1 << 20)
                };
                if lim.cur < target {
                    let mut raised = lim;
                    raised.cur = target;
                    // Don't lower the hard limit (Node only touches rlim_cur). The @max
                    // is for the musl branch above, which may raise past the current hard.
                    raised.max = lim.max.max(target);
                    if bun_sys::posix::setrlimit(resource, raised).is_ok() {
                        lim.cur = raised.cur;
                    }
                }
                usize::try_from(lim.cur).expect("int cast")
            }
        }

        /// `open(path, O_DIRECTORY)`.
        pub(crate) fn open_dir(&self, unsafe_dir_string: &[u8]) -> crate::CrateResult<Fd> {
            if bun_core::strings::contains_char(unsafe_dir_string, 0) {
                return Err(crate::Error::Sys(bun_errno::SystemErrno::ENOENT));
            }
            #[cfg(windows)]
            {
                // NtCreateFile with FILE_DIRECTORY_FILE/FILE_LIST_DIRECTORY so
                // the resulting handle is iterable for `readdir`.
                return bun_sys::open_dir_at_windows_a(
                    bun_sys::Fd::INVALID,
                    unsafe_dir_string,
                    bun_sys::WindowsOpenDirOptions {
                        iterable: true,
                        no_follow: false,
                        ..Default::default()
                    },
                )
                .map_err(Into::into);
            }
            #[cfg(not(windows))]
            {
                // `open(path, O_DIRECTORY)`; route through
                // `bun_sys::open_a` for the NUL-termination handling.
                bun_sys::open_a(unsafe_dir_string, bun_sys::O::DIRECTORY, 0).map_err(Into::into)
            }
        }

        /// Iterate `handle` and populate a
        /// fresh `DirEntry` (re-using the Entry slots of `previous` where the name matches).
        fn readdir<I: DirEntryIterator>(
            previous: Option<&DirEntry>,
            dir_: &'static [u8],
            generation: Generation,
            handle: &bun_sys::Dir,
            iterator: &mut I,
        ) -> crate::CrateResult<DirEntry> {
            let mut iter = bun_sys::iterate_dir(handle.fd());
            let mut dir = DirEntry::init(dir_, generation);
            dir.data
                .reserve(previous.map_or(0, |previous| previous.data.count()));
            let mut filename_store = FilenameStoreAppender::new();
            while let Some(entry_) = iter.next()? {
                // debug("readdir entry {}", BStr::new(entry_.name.slice()));
                if let Some(entry) =
                    dir.add_entry_with_store(previous, &entry_, &mut filename_store)?
                {
                    iterator.next(entry);
                }
            }

            // debug("readdir({}, {}) = {}", handle, dir_, dir.data.count());

            Ok(dir)
        }
    }

    impl EntriesMap {
        /// Cache (or threadlocal-
        /// stash) an `EntriesOption::Err` for `dir` and hand back its address.
        fn put_error(
            &mut self,
            dir: &[u8],
            err: crate::Error,
        ) -> crate::CrateResult<&'static EntriesOption> {
            let mut get_or_put_result = self.get_or_put(dir);
            if err == crate::Error::Sys(bun_errno::SystemErrno::ENOENT) {
                self.mark_not_found(get_or_put_result);
                return Ok(temp_entries_option_write(EntriesOption::Err(
                    dir_entry::Err {
                        original_err: err,
                        canonical_error: err,
                    },
                )));
            }
            let opt = match self.errors.iter().find(|(known, _)| *known == err) {
                Some(&(_, index)) => {
                    std::ptr::from_mut(self.inner().link(&mut get_or_put_result, index))
                }
                None => {
                    let value = EntriesOption::Err(dir_entry::Err {
                        original_err: err,
                        canonical_error: err,
                    });
                    let slot = std::ptr::from_mut(self.inner().put(&mut get_or_put_result, value)?);
                    self.errors.push((err, get_or_put_result.index));
                    slot
                }
            };
            // SAFETY: BSSMap-owned slot; outlives caller (process-static singleton).
            Ok(unsafe { &*opt })
        }
    }

    impl RealFS {
        /// A missing directory's `Err` is this thread's scratch slot; read it before the next call.
        pub fn read_directory(
            &self,
            dir_: &[u8],
            handle_: Option<Fd>,
            generation: Generation,
            store_fd: bool,
        ) -> crate::CrateResult<&'static EntriesOption> {
            self.read_directory_with_iterator(dir_, handle_, generation, store_fd, &mut ())
        }

        // One of the learnings here
        //
        //   Closing file descriptors yields significant performance benefits on Linux
        //
        // It was literally a 300% performance improvement to bundling.
        // https://twitter.com/jarredsumner/status/1655787337027309568
        // https://twitter.com/jarredsumner/status/1655714084569120770
        // https://twitter.com/jarredsumner/status/1655464485245845506
        pub fn read_directory_with_iterator<I: DirEntryIterator>(
            &self,
            dir_maybe_trail_slash: &[u8],
            maybe_handle: Option<Fd>,
            generation: Generation,
            store_fd: bool,
            iterator: &mut I,
        ) -> crate::CrateResult<&'static EntriesOption> {
            let dir = bun_paths::without_trailing_sep(dir_maybe_trail_slash);

            crate::Resolver::assert_valid_cache_key(dir);
            let mut entries_map = self.entries.lock();

            let mut cache_result = entries_map.get_or_put(dir);
            if cache_result.has_checked_if_exists() {
                if let Some(cached) = entries_map.at_index(cache_result.index) {
                    if !(cached.as_entries()).is_some_and(|it| it.is_stale_for(generation)) {
                        // SAFETY: BSSMap-owned slot; outlives caller (process-static singleton).
                        return Ok(unsafe { &*std::ptr::from_mut::<EntriesOption>(cached) });
                    }
                } else if cache_result.status == bun_alloc::ItemStatus::NotFound && generation == 0
                {
                    return Ok(temp_entries_option_write(EntriesOption::Err(
                        dir_entry::Err {
                            original_err: crate::Error::Sys(bun_errno::SystemErrno::ENOENT),
                            canonical_error: crate::Error::Sys(bun_errno::SystemErrno::ENOENT),
                        },
                    )));
                }
            }

            let had_handle = maybe_handle.is_some();
            let mut opened = None;
            let handle: &bun_sys::Dir = match &maybe_handle {
                Some(lent) => bun_sys::Dir::borrow(lent),
                None => match self.open_dir(dir) {
                    Ok(fd) => opened.insert(bun_sys::Dir::from_fd(fd)),
                    Err(err) => return entries_map.put_error(dir, err),
                },
            };

            let last = entries_map.listing_to_replace(&cache_result);

            // if we get this far, it's a real directory, so we can just store the dir name.
            // An in-place refresh always keeps the slot's existing interned name: callers
            // spell the same directory with and without a trailing slash, and rewriting
            // `dir` to the other spelling races every unlocked `Entry::dir()` reader.
            let dir: &'static [u8] = if let Some(last) = &last {
                last.dir
            } else if !had_handle {
                DirnameStore::instance().append_slice(dir_maybe_trail_slash)?
            } else {
                // Intern into DirnameStore so the cache entry never dangles —
                // `append_slice` is a bump-pointer copy, cost is bounded.
                DirnameStore::instance().append_slice(dir)?
            };

            // Cache miss: read the directory entries
            let mut entries =
                match Self::readdir(last.as_deref(), dir, generation, handle, iterator) {
                    Ok(e) => e,
                    Err(err) => {
                        if let Some(last) = last {
                            last.data.clear();
                        }
                        return entries_map.put_error(dir, err);
                    }
                };

            if let Some(opened) = opened.filter(|_| store_fd && !self.need_to_close_files()) {
                entries.fd = opened.into_raw();
                FileSystem::set_max_fd(entries.fd.native());
            }

            let out = entries_map.put_listing(&mut cache_result, entries)?;
            // SAFETY: BSSMap-owned slot; outlives caller (process-static singleton).
            Ok(unsafe { &*out })
        }

        /// lstat + (if symlink) open + fstat +
        /// readlink to populate an `EntryStat`. Windows: `GetFileAttributesW` +
        /// (if reparse point) `CreateFileW`-follow + `GetFinalPathNameByHandle`
        /// realpath.
        pub(crate) fn kind(
            &self,
            dir_: &[u8],
            base: &[u8],
            existing_fd: Fd,
            store_fd: bool,
            last_symlink: Interned,
        ) -> crate::CrateResult<EntryStat> {
            #[cfg(not(windows))]
            use bun_sys::{FileKind, kind_from_mode};

            let mut entry_stat = EntryStat {
                kind: EntryKind::File,
                symlink: Interned::EMPTY,
                fd: Fd::INVALID,
            };

            let Some(absolute_path) = join_dir_entry(dir_, base) else {
                return Err(crate::Error::Sys(bun_errno::SystemErrno::ENAMETOOLONG));
            };
            let absolute_path_c: &ZStr = &absolute_path;

            #[cfg(windows)]
            {
                use bun_sys::windows::{self as w, Win32ErrorExt as _};
                use std::os::windows::io::AsRawHandle as _;
                let _ = (existing_fd, store_fd);
                let file = bun_sys::get_file_attributes(absolute_path_c)
                    .ok_or(crate::Error::Sys(bun_errno::SystemErrno::ENOENT))?;
                // A Windows reparse point carries FILE_ATTRIBUTE_DIRECTORY iff
                // the link is a directory link (junctions always do; symlinks
                // do iff created with SYMBOLIC_LINK_FLAG_DIRECTORY; AppExec
                // links and file symlinks don't), so this is already the
                // correct `Entry.Kind` without following the chain.
                entry_stat.kind = match file.kind {
                    bun_sys::ExistsAtType::Directory => EntryKind::Dir,
                    bun_sys::ExistsAtType::File => EntryKind::File,
                };
                if !file.is_reparse_point {
                    return Ok(entry_stat);
                }

                // For the realpath, open the path and let the kernel follow
                // every hop, then `GetFinalPathNameByHandle` (same as libuv's
                // `uv_fs_realpath`). The previous manual readlink+join loop
                // resolved relative targets against `dirname(absolute_path_c)`,
                // but that path may itself contain unresolved intermediate
                // symlinks (e.g. with the isolated linker's global virtual
                // store, `node_modules/.bun/<pkg>` is a symlink into
                // `<cache>/links/`, and the dep symlinks inside point at
                // siblings via `..\..\<dep>-<hash>`). Windows resolves
                // relative reparse targets against the *real* parent, so the
                // join landed in the project-side `.bun/` instead of
                // `<cache>/links/`, the re-stat returned FileNotFound, the
                // error was swallowed at `Entry.kind`, and a directory symlink
                // was permanently misclassified as `.file` — surfacing as
                // EISDIR at module load time.
                let Ok(wpath) = bun_sys::long_path(absolute_path_c, bun_sys::Tag::open) else {
                    return Ok(entry_stat);
                };
                let owned = match w::CreateFileW(
                    &wpath,
                    0,
                    w::FILE_SHARE_READ | w::FILE_SHARE_WRITE | w::FILE_SHARE_DELETE,
                    w::OPEN_EXISTING,
                    // FILE_FLAG_BACKUP_SEMANTICS lets us open directories;
                    // omitting FILE_FLAG_OPEN_REPARSE_POINT makes Windows
                    // follow the full reparse chain to the final target.
                    w::FILE_FLAG_BACKUP_SEMANTICS,
                ) {
                    Ok(owned) => owned,
                    Err(err) => {
                        if is_dangling_link_error(err.to_e()) {
                            entry_stat.kind = EntryKind::Dangling;
                        }
                        // anything else keeps the kind from the link's own directory bit
                        return Ok(entry_stat);
                    }
                };
                let handle = owned.as_raw_handle();

                if let Ok(info) = w::GetFileInformationByHandle(handle) {
                    entry_stat.kind = if info.dwFileAttributes & w::FILE_ATTRIBUTE_DIRECTORY != 0 {
                        EntryKind::Dir
                    } else {
                        EntryKind::File
                    };
                }

                let mut buf2 = bun_paths::path_buffer_pool::get();
                if let Ok(real) = bun_sys::get_fd_path(Fd::from_system(handle), &mut buf2) {
                    entry_stat.symlink = crate::fs_full::store_symlink(real, last_symlink)?;
                }
                return Ok(entry_stat);
            }

            #[cfg(not(windows))]
            {
                let stat_ = bun_sys::lstat(absolute_path_c)?;
                let is_symlink =
                    kind_from_mode(stat_.st_mode as bun_sys::Mode) == FileKind::SymLink;
                let mut file_kind = kind_from_mode(stat_.st_mode as bun_sys::Mode);

                let mut symlink_buf;
                let mut symlink: &[u8] = b"";

                if is_symlink {
                    let mut opened = None;
                    let file: &bun_sys::File = if existing_fd.is_valid() {
                        bun_sys::File::borrow(&existing_fd)
                    } else {
                        let result = if store_fd {
                            bun_sys::open_file_absolute_z(
                                absolute_path_c,
                                bun_sys::OpenFlags::READ_ONLY,
                            )
                            .map(bun_sys::File::into_raw)
                        } else {
                            #[cfg(any(target_os = "linux", target_os = "android"))]
                            let access = bun_sys::O::PATH;
                            #[cfg(not(any(target_os = "linux", target_os = "android")))]
                            let access = bun_sys::O::RDONLY;
                            bun_sys::open(absolute_path_c, access | bun_sys::O::NOCTTY, 0)
                        };
                        match result {
                            Ok(fd) => opened.insert(bun_sys::CloseOnDrop::new(fd)),
                            Err(err) if is_dangling_link_error(err.get_errno()) => {
                                entry_stat.kind = EntryKind::Dangling;
                                return Ok(entry_stat);
                            }
                            Err(err) => return Err(err.into()),
                        }
                    };
                    FileSystem::set_max_fd(file.fd().native());

                    let file_stat = file.stat()?;
                    symlink_buf = bun_paths::path_buffer_pool::get();
                    symlink = bun_sys::get_fd_path(file.fd(), &mut symlink_buf)?;
                    entry_stat.fd = opened
                        .filter(|_| store_fd && !self.need_to_close_files())
                        .map_or(existing_fd, bun_sys::CloseOnDrop::into_raw);
                    file_kind = kind_from_mode(file_stat.st_mode as bun_sys::Mode);
                }

                debug_assert!(file_kind != FileKind::SymLink);

                entry_stat.kind = if file_kind == FileKind::Directory {
                    EntryKind::Dir
                } else {
                    EntryKind::File
                };
                if !symlink.is_empty() {
                    entry_stat.symlink = crate::fs_full::store_symlink(symlink, last_symlink)?;
                }

                Ok(entry_stat)
            }
        }
    }

    /// Returns true for the errors that `stat()` returns for a dangling symlink or a symlink loop.
    /// Other errors surface when the entry is read.
    fn is_dangling_link_error(errno: bun_sys::E) -> bool {
        matches!(
            errno,
            bun_sys::E::ENOENT | bun_sys::E::ENOTDIR | bun_sys::E::ELOOP
        )
    }

    impl crate::fs_full::EntryKindResolver for RealFS {
        #[inline(always)]
        fn resolve_kind(
            &self,
            dir: &[u8],
            base: &[u8],
            existing_fd: bun_sys::Fd,
            store_fd: bool,
            last_symlink: Interned,
        ) -> crate::CrateResult<EntryStat> {
            self.kind(dir, base, existing_fd, store_fd, last_symlink)
        }
    }

    impl RealFS {
        /// Whether cached file descriptors should be closed eagerly instead
        /// of kept open (fd budget exceeded or fd-storing disabled).
        #[inline]
        pub fn need_to_close_files(&self) -> bool {
            if !bun_core::feature_flags::STORE_FILE_DESCRIPTORS {
                return true;
            }

            #[cfg(windows)]
            {
                // 'false' is okay here because windows gives you a seemingly unlimited number of
                // open file handles, while posix has a lower limit. Handles are automatically
                // closed when the process exits. Handle ordering on Windows is non-monotone, so
                // MAX_FD tracking doesn't apply.
                return false;
            }

            #[cfg(not(windows))]
            {
                // If we're not near the max amount of open files, don't worry about it.
                let file_limit = self.file_limit.load(Ordering::Relaxed);
                !(file_limit > 254 && file_limit > (FileSystem::max_fd() as usize + 1) * 2)
            }
        }
    }

    impl EntriesMap {
        /// Index lookup with generation-check
        /// re-read (open + readdir + cache replace) when the cached listing is
        /// stale. The generation-stale branch drops the existing `DirEntry`
        /// (and the bucket allocation behind its `data` map) in place, and
        /// every `.data` reader holds the `entries` lock for the probe.
        pub(crate) fn entries_at(
            &mut self,
            index: bun_alloc::IndexType,
            generation: Generation,
        ) -> Option<&EntriesOption> {
            // Raw, so that `put_error` can borrow the map again.
            let result_ptr = std::ptr::from_mut::<EntriesOption>(self.at_index(index)?);
            // SAFETY: BSSMap-owned slot; uniquely held under the `entries` lock.
            if let EntriesOption::Entries(existing) = unsafe { &mut *result_ptr } {
                if existing.is_stale_for(generation) {
                    let e_ptr: *mut DirEntry = std::ptr::from_mut::<DirEntry>(*existing);
                    // SAFETY: BSSMap-owned `DirEntry` (boxed/leaked into `EntriesOption`); `entries` locked.
                    let dir = unsafe { (*e_ptr).dir };
                    // An error holds until the bust, as for those who ask by name.
                    if matches!(self.get(dir), Some(EntriesOption::Err(_))) {
                        return self.get(dir).map(|error| &*error);
                    }
                    let handle = match bun_sys::Dir::open(dir) {
                        Ok(handle) => handle,
                        Err(err) => {
                            // SAFETY: see above.
                            unsafe { (*e_ptr).data.clear() };
                            return self.put_error(dir, err.into()).ok();
                        }
                    };
                    // SAFETY: see above.
                    let prev = Some(unsafe { &*e_ptr });
                    match RealFS::readdir(prev, dir, generation, &handle, &mut ()) {
                        Ok(new_entry) => {
                            // SAFETY: see above — slot is exclusively owned here.
                            unsafe { (*e_ptr).replace_with(new_entry) };
                        }
                        Err(err) => {
                            // SAFETY: see above.
                            unsafe { (*e_ptr).data.clear() };
                            return self.put_error(dir, err).ok();
                        }
                    }
                }
            }
            // SAFETY: BSSMap-owned slot; outlives caller (process-static singleton).
            Some(unsafe { &*result_ptr })
        }
    }

    #[cfg(windows)]
    use bun_sys::windows::private_folder::TemporaryFolder;

    impl RealFS {
        fn platform_temp_dir_compute() -> &'static [u8] {
            use bun_core::env_var;
            // Try TMPDIR, TMP, and TEMP in that order, matching Node.js.
            // https://github.com/nodejs/node/blob/e172be269890702bf2ad06252f2f152e7604d76c/src/node_credentials.cc#L132
            if let Some(dir) = env_var::TMPDIR
                .get_not_empty()
                .or_else(|| env_var::TMP.get_not_empty())
                .or_else(|| env_var::TEMP.get_not_empty())
            {
                return bun_paths::without_trailing_sep(dir);
            }

            #[cfg(target_os = "windows")]
            {
                // https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-gettemppathw#remarks
                // The computed path borrows env-var storage joined with a literal,
                // so it must own its buffer. This runs once for the process via
                // `bun_core::Once` in `platform_temp_dir()`; the `OnceLock` here is
                // the allowed process-lifetime singleton (PORTING.md §Forbidden
                // exception), not a per-call leak.
                use bun_paths::Path;
                static OWNED: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
                return OWNED
                    .get_or_init(|| {
                        if let Some(windir) = (env_var::SYSTEMROOT.get_not_empty())
                            .or_else(|| env_var::WINDIR.get_not_empty())
                        {
                            return Path::from_parts(&[windir, b"Temp"]).to_vec();
                        }
                        if let Some(profile) = env_var::HOME.get_not_empty() {
                            return Path::resolve(&[profile, b"AppData/Local/Temp"]).to_vec();
                        }
                        let mut tmp_buf = bun_paths::path_buffer_pool::get();
                        let cwd = match bun_sys::getcwd(&mut tmp_buf[..]) {
                            Ok(len) => &tmp_buf[..len],
                            Err(_) => panic!("Failed to get cwd for platformTempDir"),
                        };
                        Path::resolve(&[cwd, b"/Windows/Temp"]).to_vec()
                    })
                    .as_slice();
            }
            #[cfg(target_os = "macos")]
            {
                return b"/private/tmp";
            }
            #[cfg(target_os = "android")]
            {
                return b"/data/local/tmp";
            }
            #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "android")))]
            {
                b"/tmp"
            }
        }

        /// Platform temp directory, computed once per process.
        #[cfg(not(windows))]
        pub fn platform_temp_dir() -> &'static [u8] {
            static ONCE: bun_core::Once<&'static [u8]> = bun_core::Once::new();
            ONCE.call(Self::platform_temp_dir_compute)
        }

        /// The one of the environment if no other user can write to it.
        #[cfg(windows)]
        pub fn platform_temp_dir() -> &'static [u8] {
            TemporaryFolder::of(Self::platform_temp_dir_compute()).path()
        }

        /// `platform_temp_dir`, if no other user can put anything in it and later processes of this user find it again.
        #[cfg(windows)]
        pub fn lasting_platform_temp_dir() -> Option<&'static [u8]> {
            TemporaryFolder::of(Self::platform_temp_dir_compute()).lasting_path()
        }

        /// That of a non-empty `BUN_TMPDIR`, or else the one behind `platform_temp_dir`.
        #[cfg(windows)]
        fn temporary_folder() -> &'static TemporaryFolder {
            let bun_tmpdir = bun_core::env_var::BUN_TMPDIR.get_not_empty();
            TemporaryFolder::of(bun_tmpdir.unwrap_or_else(Self::platform_temp_dir_compute))
        }

        /// Whether no other user can put anything in `tmpdir_path`.
        #[cfg(windows)]
        pub fn is_tmpdir_closed() -> bool {
            Self::temporary_folder().belongs_to_user()
        }

        /// The same as `platform_temp_dir` for a non-empty `BUN_TMPDIR`, falling back to that.
        #[cfg(windows)]
        pub fn tmpdir_path() -> &'static [u8] {
            Self::temporary_folder().path()
        }

        /// Non-empty `BUN_TMPDIR`, falling back to `platform_temp_dir`.
        #[cfg(not(windows))]
        pub fn tmpdir_path() -> &'static [u8] {
            bun_core::env_var::BUN_TMPDIR
                .get_not_empty()
                .unwrap_or_else(Self::platform_temp_dir)
        }

        pub fn get_default_temp_dir() -> &'static [u8] {
            match bun_core::env_var::BUN_TMPDIR.get() {
                Some(b"") => b"",
                _ => Self::tmpdir_path(),
            }
        }

        /// The folder in which files are made that are then renamed into another one. `None`: they are to be made in that one,
        /// because Windows leaves a renamed file the access list that it has.
        #[cfg(not(windows))]
        pub fn staging_dir() -> Option<&'static [u8]> {
            Some(Self::get_default_temp_dir()).filter(|dir| !dir.is_empty())
        }

        /// No other folder than that of the environment is looked for.
        #[cfg(windows)]
        pub fn staging_dir() -> Option<&'static [u8]> {
            match bun_core::env_var::BUN_TMPDIR.get() {
                Some(b"") => None,
                _ => Self::temporary_folder().preferred(),
            }
        }
    }

    // ── `file_system` namespace shim ─────────────────────────────────────
    // The resolver body addresses types via `Fs::file_system::*`. Re-export the
    // flat types under the nested module paths the body expects.
    /// Re-exports from the full `fs.rs` port: `BOM` (detect/strip tables) and
    /// the canonical read-file helpers, so `cache::Fs` (here and in
    /// `bun_bundler::cache`) routes through ONE body instead of inlining a
    /// subset of `readFileWithHandleAndAllocator`.
    pub use super::fs_full::{BOM, ByteOrderMark, read_file_contents, read_file_contents_in_arena};

    /// Re-export `StatHash` from the full `fs.rs` port so `bun_runtime::server::FileRoute`
    /// can hash mtimes/sizes without inlining the formatter.
    pub use super::fs_full::stat_hash;
    pub use super::fs_full::stat_hash::StatHash;

    pub mod file_system {
        pub use super::{DirEntry, DirnameStore, Entry, EntryKind, FilenameStore, RealFS};
        pub mod real_fs {
            pub use crate::fs::EntriesOption;
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_directory_takes_no_new_slot_between_a_listing_and_an_error() {
            let denied = crate::Error::Sys(bun_errno::SystemErrno::EACCES);
            let mut map = INSTANCE.fs.entries.lock();
            let list = |map: &mut EntriesMap| {
                let mut result = map.get_or_put(b"/a");
                map.read_listing(&mut result, b"/a", 0, Fd::INVALID, false)
                    .unwrap()
            };
            let listing = list(&mut map);
            let index = map.get_or_put(b"/a").index;
            let error = core::ptr::from_ref(map.put_error(b"/b", denied).unwrap());
            for is_busted in [false, true] {
                for is_listed in [false, false, true, true, false, true] {
                    assert!(!is_busted || map.remove(b"/a"));
                    match is_listed {
                        true => assert_eq!(list(&mut map), listing),
                        false => {
                            assert!(core::ptr::eq(map.put_error(b"/a", denied).unwrap(), error))
                        }
                    }
                    assert_eq!(map.get(b"/a").unwrap().try_entries().is_ok(), is_listed);
                    if !is_listed {
                        assert!(core::ptr::eq(map.entries_at(index, 1).unwrap(), error));
                    }
                }
            }
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// DirEntryAccessor — `bun_glob::walk::Accessor` impl backed by the resolver's
// DirEntry cache.
//
// Lives here (not in `bun_glob`) because it needs `fs::DirEntry`/
// `RealFS::read_directory`, and `bun_resolver` already depends on `bun_glob`.
// Low-tier crate owns the trait (`bun_glob::walk::Accessor`); high-tier crate
// owns this impl. See PORTING.md §Dispatch.
// ──────────────────────────────────────────────────────────────────────────
pub mod dir_entry_accessor {
    use crate::fs::{DirEntry, EntriesOption, Entry, EntryKind, FileSystem as FS};
    use bun_core::ZStr;
    use bun_glob::walk::{self, Accessor, AccessorDirIter};
    use bun_paths::Path;
    use bun_sys::{self as Syscall, Result as Maybe, Stat};

    pub struct DirEntryAccessor;

    pub struct DirEntryHandle {
        pub(crate) value: Option<&'static DirEntry>,
    }

    // `dir_entry::EntryMap` derefs to a `hashbrown` map; iterate that directly.
    type EntryMapIter = bun_collections::hashbrown::hash_map::Iter<
        'static,
        bun_collections::StringHashMapKey,
        &'static Entry,
    >;

    pub struct DirEntryDirIter {
        value: Option<EntryMapIter>,
    }

    impl AccessorDirIter for DirEntryDirIter {
        type Handle = DirEntryHandle;

        #[inline]
        fn next(&mut self) -> Maybe<Option<walk::AccessorDirEntry<'_>>> {
            if let Some(value) = &mut self.value {
                let Some((key, entry)) = value.next() else {
                    return Ok(None);
                };
                // This iterator holds a
                // live `.data` iterator across calls, which the `entries` lock
                // cannot cover; it is only sound on the single-threaded CLI
                // glob walk (`bun run --filter`), before any concurrent
                // resolver exists to rewrite the map.
                let kind = entry.kind(&FS::get().fs, true);
                // `Entry::kind` resolved through symlinks above; a non-empty
                // cached realpath is what records the entry as a symlink.
                let symlink_target = entry.symlink(&FS::get().fs, true);
                let kind = match kind {
                    EntryKind::File => walk::AccessorEntryKind::File,
                    EntryKind::Dir => walk::AccessorEntryKind::Directory {
                        symlink_target: (!symlink_target.is_empty()).then_some(symlink_target),
                    },
                    // The walker gets to apply its own broken-symlink handling.
                    EntryKind::Dangling => walk::AccessorEntryKind::SymLink,
                };
                Ok(Some(walk::AccessorDirEntry { name: key, kind }))
            } else {
                Ok(None)
            }
        }

        #[inline]
        fn iterate(dir: &DirEntryHandle) -> Self {
            let Some(entry) = dir.value else {
                return DirEntryDirIter { value: None };
            };
            DirEntryDirIter {
                value: Some(entry.data.iter()),
            }
        }
    }

    impl DirEntryAccessor {
        /// Joins `path` onto the handle's directory.
        fn full_path(handle: &DirEntryHandle, path: &[u8]) -> Path {
            match handle.value {
                Some(entry) if !bun_paths::is_absolute(path) => Path::join(&[entry.dir, path]),
                _ => Path::from(path),
            }
        }
    }

    impl Accessor for DirEntryAccessor {
        type Handle = DirEntryHandle;
        type DirIter = DirEntryDirIter;

        fn statat(handle: &DirEntryHandle, path_: &ZStr) -> Maybe<Stat> {
            Syscall::stat(&Self::full_path(handle, path_))
        }

        /// Like statat but does not follow symlinks.
        fn lstatat(handle: &DirEntryHandle, path_: &ZStr) -> Maybe<Stat> {
            match handle.value {
                Some(entry) => Syscall::lstatat(entry.fd, path_),
                None => Syscall::lstat(path_),
            }
        }

        fn open(path: &ZStr) -> Result<Maybe<DirEntryHandle>, bun_core::Error> {
            Self::openat(&DirEntryHandle { value: None }, path)
        }

        fn openat(
            handle: &DirEntryHandle,
            path_: &ZStr,
        ) -> Result<Maybe<DirEntryHandle>, bun_core::Error> {
            let path = Self::full_path(handle, path_);
            // TODO do we want to propagate ENOTDIR through the 'Maybe' to match the SyscallAccessor?
            // The glob implementation specifically checks for this error when dealing with symlinks
            // return Err(SysError::from_code(E::NOTDIR, Syscall::Tag::open));
            let res = FS::get()
                .fs
                .read_directory(path.as_bytes(), None, 0, false)
                .map_err(crate::Error::into_core)?;
            match res {
                EntriesOption::Entries(entry) => Ok(Ok(DirEntryHandle {
                    value: Some(&**entry),
                })),
                EntriesOption::Err(err) => Err(err.original_err.into_core()),
            }
        }
    }
}
pub use dir_entry_accessor::DirEntryAccessor;

// ──────────────────────────────────────────────────────────────────────────
// `cache` — `Set`/`Fs`/`Entry`/
// `Json`). These types live below `bun_bundler` in
// the crate graph because `Resolver.caches` is typed by them and the bundler
// constructs/assigns it (`transpiler.resolver.caches = Set::init()`). The
// bundler crate re-exports/extends these as `bun_bundler::cache::*`.
// ──────────────────────────────────────────────────────────────────────────
pub mod cache {
    use core::ffi::c_void;

    use bun_core::{Output, feature_flags};
    use bun_sys::{self, Fd};

    use crate::fs::{
        self as fs_mod, ByteOrderMark, read_file_contents, read_file_contents_in_arena,
    };
    pub use crate::tsconfig_json::JsonCache as Json;

    bun_core::declare_scope!(CacheFs, visible);

    /// Bundle of the per-transpiler caches.
    pub struct Set {
        pub json: Json,
    }

    impl Set {
        pub(crate) fn init() -> Set {
            Set { json: Json::init() }
        }
    }

    pub struct Fs;

    /// Runs the external destructor (`function(ctx)`) on drop, for foreign-owned
    /// source bytes; `NONE` when there is nothing external to free.
    #[repr(C)]
    pub struct ExternalFreeFunction {
        pub ctx: *mut c_void,
        pub function: Option<extern "C" fn(*mut c_void)>,
    }

    impl ExternalFreeFunction {
        pub const NONE: ExternalFreeFunction = ExternalFreeFunction {
            ctx: core::ptr::null_mut(),
            function: None,
        };
    }

    impl Drop for ExternalFreeFunction {
        fn drop(&mut self) {
            if let Some(function) = self.function {
                function(self.ctx);
            }
        }
    }

    impl Default for ExternalFreeFunction {
        fn default() -> Self {
            Self::NONE
        }
    }

    pub struct Entry<C> {
        pub contents: C,
        /// `None`: no file was read, or it is already closed.
        pub file: Option<bun_sys::MaybeOwnedFile>,
    }

    impl Fs {
        /// For a caller with no use for the descriptor.
        pub fn read_file_and_close(path: &[u8], dirname_fd: Fd) -> crate::CrateResult<Vec<u8>> {
            Ok(Self::read_file(path, dirname_fd, None, read_file_contents)?.contents)
        }

        pub fn read_file_into_arena<'a>(
            path: &[u8],
            dirname_fd: Fd,
            file_handle: Option<Fd>,
            arena: &'a bun_alloc::Arena,
            byte_order_mark: ByteOrderMark,
        ) -> crate::CrateResult<Entry<&'a [u8]>> {
            Self::read_file(path, dirname_fd, file_handle, |file| {
                read_file_contents_in_arena(file, arena, byte_order_mark)
            })
        }

        fn read_file<C>(
            path: &[u8],
            dirname_fd: Fd,
            file_handle: Option<Fd>,
            read: impl FnOnce(&bun_sys::File) -> crate::CrateResult<C>,
        ) -> crate::CrateResult<Entry<C>> {
            if bun_sys::permission::refuses(bun_sys::permission::Scope::FileSystemRead, path) {
                return Err(
                    bun_sys::Error::from_code(bun_sys::E::EACCES, bun_sys::Tag::open).into(),
                );
            }
            let will_close =
                fs_mod::FileSystem::get().fs.need_to_close_files() && file_handle.is_none();

            let file = if let Some(f) = file_handle {
                bun_sys::lseek(f, 0, libc::SEEK_SET).map_err(crate::Error::from)?;
                bun_sys::MaybeOwnedFile::Borrowed(f)
            } else if feature_flags::STORE_FILE_DESCRIPTORS && dirname_fd.is_valid() {
                match bun_sys::File::openat(
                    dirname_fd,
                    bun_paths::basename(path),
                    bun_sys::O::RDONLY,
                    0,
                ) {
                    Ok(file) => bun_sys::MaybeOwnedFile::Owned(file),
                    Err(err) if err.get_errno() == bun_sys::E::ENOENT => {
                        let handle = bun_sys::open_file(path, bun_sys::OpenFlags::READ_ONLY)
                            .map_err(crate::Error::from)?;
                        bun_core::pretty_errorln!(
                            "<r><d>Internal error: directory mismatch for directory \"{}\", fd {}<r>. You don't need to do anything, but this indicates a bug.",
                            bstr::BStr::new(path),
                            dirname_fd,
                        );
                        bun_sys::MaybeOwnedFile::Owned(handle)
                    }
                    Err(err) => return Err(err.into()),
                }
            } else {
                let handle = bun_sys::open_file(path, bun_sys::OpenFlags::READ_ONLY)
                    .map_err(crate::Error::from)?;
                bun_sys::MaybeOwnedFile::Owned(handle)
            };

            #[cfg(not(windows))] // skip on Windows because NTCreateFile will do it.
            bun_core::scoped_log!(
                CacheFs,
                "openat({}, {}) = {}",
                dirname_fd,
                bstr::BStr::new(path),
                file.fd()
            );

            let contents = read(&file).inspect_err(|err| {
                if cfg!(debug_assertions) {
                    Output::print_error(format_args!(
                        "{}: readFile error -- {}",
                        bstr::BStr::new(path),
                        bstr::BStr::new(err.name()),
                    ));
                }
            })?;

            if will_close {
                bun_core::scoped_log!(CacheFs, "read_file close({})", file.fd());
            }
            Ok(Entry {
                contents,
                file: (feature_flags::STORE_FILE_DESCRIPTORS && !will_close).then_some(file),
            })
        }
    }
}

pub use ::bun_paths::{is_package_path, is_package_path_not_absolute};

// Resolver implementation modules. Each file declares the sibling-crate `use`s
// it needs; cross-file references go through `crate::*` paths.
mod browser_map;
pub mod compiled_program;
pub mod esm_failure;
pub mod options;
pub mod package_names;
pub mod resolver;
pub mod result;
pub mod standalone_module_graph;
