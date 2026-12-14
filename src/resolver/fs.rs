use core::mem::MaybeUninit;
use core::sync::atomic::{AtomicU32, Ordering};
use std::io::Write as _;
use std::sync::OnceLock;

use bun_alloc::{AllocError, allocators};
use bun_core::Generation;
use bun_core::strings;
use bun_core::vec::{BorrowedBuf, append_with};
use bun_paths::MAX_PATH_BYTES;
use bun_ptr::Interned;
use bun_sys::{self, Fd};
use bun_threading::Mutex;

use crate::noted_names;

// scope tag renamed `fs` → `Fs` so it doesn't collide with `fs:` fn
// params (the `declare_scope!` macro emits a `static` with the tag name, and
// edition-2024 forbids fn params shadowing statics).
bun_core::define_scoped_log!(debug, Fs, hidden);

// `bun.strings.BOM` — BOM detection + UTF-16-LE-to-UTF-8 re-encoding
// (simdutf-backed). The canonical implementation lives in
// `bun_core::strings`; `bun_resolver::fs_full::BOM` re-exports it.
pub use bun_core::strings::BOM;

/// The absolute path of the entry `name` of `dir`. `None` if it is longer than `MAX_PATH_BYTES`.
pub fn join_dir_entry(dir: &[u8], name: &[u8]) -> Option<bun_paths::Path> {
    let mut path = bun_paths::Path::resolve(&[bun_core::top_level_dir(), dir]);
    path.push(name);
    // `<=`: the resolver's buffers need no NUL.
    (path.len() <= MAX_PATH_BYTES).then_some(path)
}

mod preallocate {
    pub(crate) mod counts {
        pub(crate) const FILES: usize = 4096;
    }
}

pub(crate) type FilenameStoreBacking =
    &'static allocators::BSSStringList<{ preallocate::counts::FILES * 2 }, { 64 + 1 }>;
pub(crate) type EntryStoreBacking = allocators::BSSList<Entry, { preallocate::counts::FILES * 2 }>;

// Per-monomorphization singleton storage, emitted at the declare site via
// `bss_*!` macros. Each declare site owns its own storage:
// `crate::fs::FilenameStore` re-exports `filename_store_backing` from here so
// it and `FilenameStoreAppender` share one store.
bun_alloc::bss_string_list! { pub filename_store_backing : preallocate::counts::FILES * 2, 64 + 1 }
bun_alloc::bss_list! { pub entry_store_backing : Entry, preallocate::counts::FILES * 2 }

/// Pre-resolved `FilenameStore` appender for the `readdir` hot loop.
///
/// `FilenameStore::append` re-evaluates `filename_store_backing()`
/// (a `bss_singleton!` accessor: `Once::call_once` + `AtomicPtr::load`) on every
/// call. `add_entry` runs once per directory entry, so for the
/// @material-ui/icons-style 11,000-entry directories that's 11,000+ redundant
/// `Once` atomic checks per directory. Resolving once up front and carrying the
/// handle across the loop drops that to a single check per `readdir`.
pub struct FilenameStoreAppender {
    backing: FilenameStoreBacking,
}
impl FilenameStoreAppender {
    #[inline]
    pub(crate) fn new() -> Self {
        // One `Once` check, hoisted out of the per-entry loop.
        Self {
            backing: filename_store_backing(),
        }
    }
}
impl strings::Appender for FilenameStoreAppender {
    #[inline]
    fn append(&mut self, s: &[u8]) -> core::result::Result<&'static [u8], AllocError> {
        self.backing.append(&s)
    }
}

// dirname_store/filename_store are &'static singletons —
// nothing owned to free, so no `impl Drop`.

// ══════════════════════════════════════════════════════════════════════════
// CANONICAL Entry / DirEntry / EntryLookup family.
//
// This is the SINGLE definition. The inline `pub mod fs { … }` block in
// `lib.rs` re-exports these via `pub use crate::fs_full::{…}` and deletes its
// own copies (and its second `bss_list!{entry_store_backing}` singleton).
//
// `Entry::kind`/`symlink` are decoupled from the concrete `RealFS` type via the
// `EntryKindResolver` trait so this block does not depend on `crate::fs::RealFS`.
// ══════════════════════════════════════════════════════════════════════════

/// Whether `path` is a file, through a symlink. A listing keeps no socket and no device.
fn is_file_on_disk(path: &bun_core::ZStr) -> bool {
    #[cfg(windows)]
    return bun_sys::get_file_attributes(path)
        .is_some_and(|found| matches!(found.kind, bun_sys::ExistsAtType::File));
    #[cfg(not(windows))]
    return bun_sys::stat(path)
        .is_ok_and(|stat| bun_sys::is_regular_file(stat.st_mode as bun_sys::Mode));
}

/// Decouples `Entry::kind`/`symlink` (the lazy-stat path) from the concrete
/// `RealFS` type; the inline-`fs::RealFS` in `lib.rs` impls this by forwarding
/// to `RealFS::kind`.
pub trait EntryKindResolver {
    /// Runs with the entry's `mutex` held, so it must not ask for that entry's kind or symlink.
    fn resolve_kind(
        &self,
        dir: &[u8],
        base: &[u8],
        existing_fd: Fd,
        store_fd: bool,
    ) -> crate::CrateResult<EntryCache>;
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum EntryKind {
    Dir,
    File,
    /// A symlink whose target doesn't exist. It's treated like a missing entry, which is how
    /// `stat()` reports it.
    Dangling,
}

#[derive(Clone, Copy)]
pub struct EntryCache {
    pub(crate) symlink: Interned,
    /// Too much code expects this to be 0
    /// don't make it bun.invalid_fd
    pub fd: Fd,
    pub(crate) kind: EntryKind,
}

// `cache` / `need_stat` are lazily populated by `Entry::kind` /
// `Entry::symlink` while callers hold a shared
// `&Entry`. `EntryCache` is `Copy`, so `Cell` gives us safe
// `.get()/.set()` through `&self` — the per-entry `mutex` serializes every
// rewrite of these fields across threads (the `unsafe impl Sync for Entry`
// below opts back in under that external-locking discipline). `need_stat`
// is atomic because the `kind()`/`symlink()` fast path reads it without the
// mutex: the Release store after the `cache` write paired with the Acquire
// load is what publishes `cache` to those lock-free readers.
//
// `need_stat` is bit 0 of `state`. The other bits are for `Entry::is_shadowed_by`
// and change without the mutex, so no write of `state` is a plain store.
pub struct Entry {
    pub(crate) cache: core::cell::Cell<EntryCache>,
    pub dir: &'static [u8],

    pub base_: strings::StringOrTinyString,

    // Necessary because the hash table uses it as a key
    pub(crate) base_lowercase_: strings::StringOrTinyString,

    pub mutex: Mutex,
    state: AtomicU32,

    abs_path: OnceLock<Interned>,
}

const NEED_STAT: u32 = 1;
const STOOD_IN_FOR: u32 = StoodInFor::ALL;
const STAMP_SHIFT: u32 = u32::BITS - noted_names::STAMP_BITS;
const _: () = assert!(NEED_STAT | STOOD_IN_FOR < 1 << STAMP_SHIFT);

/// A name that the listing lacks and that a file with another extension is taken for.
/// With the name of that file, each says which name was asked for.
#[derive(Clone, Copy)]
#[repr(u32)]
pub(crate) enum StoodInFor {
    /// `x`, for `x.ts`.
    NoExtension = 1 << 1,
    /// `x.js`, for `x.ts`, `x.tsx` or `x.mts`.
    Js = 1 << 2,
    Jsx = 1 << 3,
    /// `x.mjs` for `x.mts`, `x.cjs` for `x.cts`.
    MjsOrCjs = 1 << 4,
}

impl StoodInFor {
    const ALL: u32 =
        Self::NoExtension as u32 | Self::Js as u32 | Self::Jsx as u32 | Self::MjsOrCjs as u32;

    /// For the file that has `extension` more than the name that was asked for.
    /// `None` for `.d.ts`: `x` and `x.d` could both mean `x.d.ts` then.
    pub(crate) fn without(extension: &[u8]) -> Option<Self> {
        let has_one_dot = strings::last_index_of_char(extension, b'.') == Some(0);
        has_one_dot.then_some(Self::NoExtension)
    }

    /// For a file that `rewritten_file_extensions` gives for `extension`.
    pub(crate) fn rewritten(extension: &[u8]) -> Option<Self> {
        match extension {
            b".js" => Some(Self::Js),
            b".jsx" => Some(Self::Jsx),
            b".mjs" | b".cjs" => Some(Self::MjsOrCjs),
            _ => None,
        }
    }
}

impl Entry {
    /// Snapshot of the lazily-populated stat cache. `EntryCache` is `Copy`
    /// (3 word-sized fields), so by-value return is free and avoids the
    /// `&self → &interior` aliasing hazard the old `UnsafeCell` accessor had.
    #[inline(always)]
    pub fn cache(&self) -> EntryCache {
        self.cache.get()
    }

    /// Update a single cache field. Read-modify-write is fine: callers hold
    /// the per-entry `mutex` so no torn writes; `EntryCache` is `Copy`.
    #[inline(always)]
    pub fn set_cache_fd(&self, fd: Fd) {
        let mut c = self.cache.get();
        c.fd = fd;
        self.cache.set(c);
    }

    #[inline(always)]
    pub(crate) fn set_cache_symlink(&self, symlink: Interned) {
        let mut c = self.cache.get();
        c.symlink = symlink;
        self.cache.set(c);
    }

    #[inline]
    pub fn base(&self) -> &[u8] {
        self.base_.slice()
    }

    #[inline]
    pub fn base_lowercase(&self) -> &[u8] {
        self.base_lowercase_.slice()
    }

    /// Interned in DirnameStore.
    #[inline]
    pub fn dir(&self) -> &'static [u8] {
        self.dir
    }

    /// `None` if it is too long.
    #[inline]
    pub fn build_abs_path(&self) -> Option<bun_paths::Path> {
        join_dir_entry(self.dir, self.base())
    }

    /// Returns `Interned::EMPTY` until a fill has been published. Lock-free.
    #[inline]
    pub fn abs_path(&self) -> Interned {
        self.abs_path.get().copied().unwrap_or(Interned::EMPTY)
    }

    /// Returns `abs_path`, calling `fill` under `mutex` to compute it the first time.
    /// Nothing else writes `abs_path`, and a failed `fill` doesn't publish anything.
    pub fn abs_path_or_try_fill<E>(
        &self,
        fill: impl FnOnce() -> Result<Interned, E>,
    ) -> Result<Interned, E> {
        if let Some(p) = self.abs_path.get() {
            return Ok(*p);
        }
        let _guard = self.mutex.lock_guard();
        if let Some(p) = self.abs_path.get() {
            return Ok(*p);
        }
        let p = fill()?;
        Ok(*self.abs_path.get_or_init(|| p))
    }

    pub fn abs_path_or_fill(&self, fill: impl FnOnce() -> Interned) -> Interned {
        let Ok(p) = self.abs_path_or_try_fill(|| Ok::<_, core::convert::Infallible>(fill()));
        p
    }

    #[inline]
    fn needs_stat(&self, order: Ordering) -> bool {
        self.state.load(order) & NEED_STAT != 0
    }

    /// The next `kind` or `symlink` asks the disk again. The caller holds `mutex`.
    pub fn set_needs_stat(&self) {
        self.state.fetch_or(NEED_STAT, Ordering::Release);
    }

    /// This entry is about to be taken for `exact`, a name that the listing of its directory
    /// lacks. Returns whether that listing is out of date: `exact` is a file now.
    ///
    /// Asks the disk only if this process has created a file of that name since the listing
    /// was read, or since the disk last said no. `name` is then asked which name `exact` is,
    /// and `real_dir` for the directory as the resolver names its files, if that is not
    /// `dir`: behind a link that leads elsewhere now, a file that the resolver could not
    /// name is none.
    #[inline]
    pub(crate) fn is_shadowed_by(
        &self,
        exact: &[u8],
        name: impl FnOnce() -> Option<StoodInFor>,
        real_dir: impl FnOnce() -> Option<&'static [u8]>,
    ) -> bool {
        let state = self.state.load(Ordering::Relaxed);
        let stamp = state >> STAMP_SHIFT;
        if state & STOOD_IN_FOR == STOOD_IN_FOR && !noted_names::CREATED.any_since(stamp) {
            return false;
        }
        let Some(name) = name() else {
            return false;
        };
        if state & name as u32 != 0 && !noted_names::CREATED.since(exact, stamp) {
            return false;
        }
        self.is_shadowed_on_disk_by(exact, name, real_dir().unwrap_or(self.dir))
    }

    #[cold]
    fn is_shadowed_on_disk_by(&self, exact: &[u8], name: StoodInFor, dir: &[u8]) -> bool {
        let asked_at = noted_names::now();
        let is_file = join_dir_entry(dir, exact).is_some_and(|path| is_file_on_disk(&path));
        debug!(
            "stat({}/{}) before {} is taken for it: {}",
            bstr::BStr::new(dir),
            bstr::BStr::new(exact),
            bstr::BStr::new(self.base()),
            if is_file { "a file" } else { "no file" },
        );
        if !is_file {
            self.set_asked_disk_at(asked_at, name as u32);
        }
        is_file
    }

    /// This entry is about to be the answer for its own name. Returns whether the listing of
    /// its directory is out of date: the file is gone.
    ///
    /// Asks the disk only if this process has removed a file of that name since the listing
    /// was read, or since the disk last said that it is there. `real_dir` is as for
    /// [`Self::is_shadowed_by`].
    #[inline]
    pub(crate) fn is_removed(&self, real_dir: impl FnOnce() -> Option<&'static [u8]>) -> bool {
        let stamp = self.state.load(Ordering::Relaxed) >> STAMP_SHIFT;
        if !noted_names::REMOVED.any_since(stamp) || !noted_names::REMOVED.since(self.base(), stamp)
        {
            return false;
        }
        self.is_removed_on_disk(real_dir().unwrap_or(self.dir))
    }

    #[cold]
    fn is_removed_on_disk(&self, dir: &[u8]) -> bool {
        let asked_at = noted_names::now();
        let is_file = join_dir_entry(dir, self.base()).is_some_and(|path| is_file_on_disk(&path));
        debug!(
            "stat({}/{}) before it is the answer: {}",
            bstr::BStr::new(dir),
            bstr::BStr::new(self.base()),
            if is_file { "a file" } else { "no file" },
        );
        if is_file {
            self.set_asked_disk_at(asked_at, 0);
        }
        !is_file
    }

    /// [`Self::is_removed`], and no file with another extension is there to take its place:
    /// it stays the answer, as for a file that anything else has removed.
    pub(crate) fn keep_removed(&self) {
        self.set_asked_disk_at(noted_names::now(), 0);
    }

    /// At `asked_at` none of `names` was a file. What the disk said of other names before that is out of date.
    fn set_asked_disk_at(&self, asked_at: noted_names::Stamp, names: u32) {
        let _ = self
            .state
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |state| {
                let known_at = state >> STAMP_SHIFT;
                let known = match known_at == asked_at {
                    true => state & STOOD_IN_FOR,
                    false => 0,
                };
                (known_at <= asked_at)
                    .then_some(asked_at << STAMP_SHIFT | known | names | state & NEED_STAT)
            });
    }

    /// Stat-on-first-use.
    // `Entry` lives in the EntryStore BSSMap singleton. The lazy-stat rewrite
    // of `need_stat` / `cache` is serialized on the per-entry `mutex` here
    // (double-checked: the cached fast path stays lock-free).
    // Generic over `R: EntryKindResolver` so this block is independent of
    // which `RealFS` copy `fs` points at (see file-top comment).
    pub fn kind<R: EntryKindResolver>(&self, fs: &R, store_fd: bool) -> EntryKind {
        if self.needs_stat(Ordering::Acquire) {
            let _guard = self.mutex.lock_guard();
            // Relaxed: every write happens under `mutex`, which we hold.
            if self.needs_stat(Ordering::Relaxed) {
                // This is technically incorrect, but we are choosing not to handle errors here
                match fs.resolve_kind(self.dir, self.base(), self.cache().fd, store_fd) {
                    Ok(c) => self.cache.set(c),
                    Err(_) => {
                        self.state.fetch_and(!NEED_STAT, Ordering::Release);
                        return self.cache().kind;
                    }
                }
                // Clear the flag only after the `cache` write: lock-free readers
                // that observe `false` skip the mutex, so this Release store is
                // what publishes `cache` to them.
                self.state.fetch_and(!NEED_STAT, Ordering::Release);
            }
        }
        self.cache().kind
    }

    /// See [`Entry::kind`].
    pub(crate) fn symlink<R: EntryKindResolver>(&self, fs: &R, store_fd: bool) -> &'static [u8] {
        if self.needs_stat(Ordering::Acquire) {
            let _guard = self.mutex.lock_guard();
            // Relaxed: every write happens under `mutex`, which we hold.
            if self.needs_stat(Ordering::Relaxed) {
                // This error can happen if the file was deleted between the time the directory
                // was scanned and the time it was read
                match fs.resolve_kind(self.dir, self.base(), self.cache().fd, store_fd) {
                    Ok(c) => self.cache.set(c),
                    Err(_) => {
                        self.state.fetch_and(!NEED_STAT, Ordering::Release);
                        return b"";
                    }
                }
                // See `Entry::kind`: Release-publish `cache` before the flag clear.
                self.state.fetch_and(!NEED_STAT, Ordering::Release);
            }
        }
        self.cache().symlink.as_bytes()
    }
}

pub struct EntryLookup {
    entry: &'static Entry,
}

impl EntryLookup {
    /// Shared borrow of the looked-up `Entry`.
    #[inline(always)]
    pub fn entry(&self) -> &'static Entry {
        self.entry
    }
}

/// `DirEntry` companion items: the entry map, the global entry store, and the
/// error pair type.
pub mod dir_entry {
    use super::{Entry, EntryStoreBacking};

    /// Lowercased-basename → entry map backing `DirEntry::data`.
    pub(crate) type EntryMap = bun_collections::StringHashMap<&'static Entry>;

    /// Process-wide append-only store that owns all `Entry` allocations.
    /// ZST handle resolving to the `entry_store_backing()` singleton.
    pub(crate) struct EntryStore(());

    impl EntryStore {
        #[inline]
        pub(crate) fn instance() -> &'static EntryStoreBacking {
            super::entry_store_backing()
        }
    }

    /// Directory-read failure: the original error plus the error for the
    /// canonicalized path.
    #[derive(Clone, Copy)]
    pub struct Err {
        pub original_err: crate::Error,
        pub canonical_error: crate::Error,
    }
}

/// Per-entry hook invoked by `readdir`.
pub trait DirEntryIterator {
    fn next(&mut self, entry: &Entry);
}

impl DirEntryIterator for () {
    fn next(&mut self, _entry: &Entry) {}
}

pub struct DirEntry {
    // `dir` is interned in
    // DirnameStore (a process-lifetime BSSList), so `&'static` is correct.
    pub dir: &'static [u8],
    pub fd: Fd,
    pub(crate) generation: Generation,
    pub data: dir_entry::EntryMap,
}

impl DirEntry {
    /// A build takes no listing but its own: another one can have run while its plugins wrote files.
    #[inline]
    pub(crate) fn is_stale_for(&self, generation: Generation) -> bool {
        generation != 0 && self.generation != generation
    }

    pub(crate) fn init(dir: &'static [u8], generation: Generation) -> DirEntry {
        DirEntry {
            dir,
            data: dir_entry::EntryMap::default(),
            generation,
            fd: Fd::INVALID,
        }
    }

    // Compatibility wrapper for callers outside the `readdir` hot loop —
    // resolves the `FilenameStore` singleton on demand. Hot-loop callers
    // should hoist `FilenameStoreAppender::new()` once and call
    // `add_entry_with_store` directly.

    /// Returns the stored entry, or `None` for a kind that is not kept (a device, a socket, ...).
    /// `listed_at` is [`noted_names::now`] from before the directory was read.
    pub(crate) fn add_entry_with_store(
        &mut self,
        prev_map: Option<&mut dir_entry::EntryMap>,
        entry: &bun_sys::dir_iterator::IteratorResult<'_>,
        filename_store: &mut FilenameStoreAppender,
        listed_at: noted_names::Stamp,
    ) -> crate::CrateResult<Option<&Entry>> {
        use bun_sys::FileKind as DK;
        let name_slice = entry.name.slice_u8();
        let found_kind: Option<EntryKind> = match entry.kind() {
            DK::Directory => Some(EntryKind::Dir),
            DK::File => Some(EntryKind::File),

            // For a symlink, we will need to stat the target later
            DK::SymLink
            // Some filesystems return `.unknown` from getdents() no matter the actual kind of the file
            // (often because it would be slow to look up the kind). If we get this, then code that
            // needs the kind will have to find it out later by calling stat().
            | DK::Unknown => None,

            DK::BlockDevice
            | DK::CharacterDevice
            | DK::NamedPipe
            | DK::UnixDomainSocket
            | DK::Whiteout
            | DK::Door
            | DK::EventPort => return Ok(None),
        };

        // Lowercase the entry basename once. The same bytes drive the
        // previous-generation case-insensitive probe, the new entry's
        // lowercased key, *and* the insert into `self.data` — and the hash is
        // computed once here (`name_hash`) rather than re-derived by the probe
        // and again by the insert. A stack scratch covers the common short
        // case (matches `DirEntry::get`); only a basename longer than
        // `MAX_PATH_BYTES` — which `getdents`/`FindNextFile` can't produce —
        // would touch the heap.
        let mut name_lc_buf = bun_paths::path_buffer_pool::get();
        let name_lc_heap: Option<bun_collections::StringHashMapContext::PrehashedCaseInsensitive> =
            if name_slice.len() <= MAX_PATH_BYTES {
                None
            } else {
                Some(
                    bun_collections::StringHashMapContext::PrehashedCaseInsensitive::init(
                        name_slice,
                    ),
                )
            };
        let name_lc: &[u8] = match &name_lc_heap {
            Some(p) => &p.input[..],
            None => strings::copy_lowercase_if_needed(name_slice, &mut name_lc_buf[..]),
        };
        let name_hash = self.data.hash_key(name_lc);

        let stored: &'static Entry = 'brk: {
            if let Some(map) = prev_map {
                // `data` keys are the lowercased basenames, so an exact match on
                // `name_lc` is the case-insensitive match — and reuses
                // `name_hash` instead of re-hashing.
                if let Some(&existing) = map.get_hashed(name_hash, name_lc) {
                    let _guard = existing.mutex.lock_guard();
                    // `dir` stays: `self` has the `dir` of the `DirEntry` that owns `map`.

                    // No cache rewrite here, even when the kind changed: a
                    // lock-free `kind()`/`symlink()` reader that already
                    // observed `need_stat == false` reads `cache` without the
                    // per-entry mutex, so overwriting it would race that read
                    // (a torn 16-byte `Interned` faults in `as_bytes`).
                    // Publishing `need_stat = true` instead routes every later
                    // reader through the mutex, where the lazy stat writes the
                    // fresh cache; a reader that raced the flag sees the old
                    // cache, stale but untorn.
                    if found_kind.is_none() || Some(existing.cache().kind) != found_kind {
                        existing.set_needs_stat();
                    }
                    break 'brk existing;
                }
            }

            let slot = dir_entry::EntryStore::instance().append_uninit()?;
            // name_slice only lives for the duration of the iteration.
            let base_ =
                strings::StringOrTinyString::init_append_if_needed(name_slice, filename_store)?;
            // `name_lc` aliases `name_slice` if the name has no uppercase bytes: reuse `base_`.
            let base_lowercase_ = if core::ptr::eq(name_lc.as_ptr(), name_slice.as_ptr()) {
                base_
            } else {
                strings::StringOrTinyString::init_append_if_needed(name_lc, filename_store)?
            };
            slot.write(Entry {
                base_,
                base_lowercase_,
                dir: self.dir,
                mutex: Mutex::new(),
                // Call "stat" lazily for performance. The "@material-ui/icons" package
                // contains a directory with over 11,000 entries in it and running "stat"
                // for each entry was a big performance issue for that package.
                state: AtomicU32::new(
                    listed_at << STAMP_SHIFT | STOOD_IN_FOR | u32::from(found_kind.is_none()),
                ),
                cache: core::cell::Cell::new(EntryCache {
                    symlink: Interned::EMPTY,
                    // if found_kind is null, we have set need_stat above, so we
                    // store an arbitrary kind
                    kind: found_kind.unwrap_or(EntryKind::File),
                    fd: Fd::INVALID,
                }),
                abs_path: OnceLock::new(),
            })
        };

        // PERF: the
        // generic `put` here would heap-box a second key copy. `base_lowercase`
        // points either into the `Entry`'s inline `StringOrTinyString` buffer
        // (≤31B names) or into the process-static `FilenameStore`; the `Entry`
        // itself lives in the process-lifetime `EntryStore` BSSList, so in
        // both cases the bytes are address-stable for the life of the process.
        let key = stored.base_lowercase();
        // `stored.base_lowercase()` equals `name_lc` byte-for-byte (a fresh
        // entry interned `name_lc`; a recycled one matched it exactly above), so
        // `name_hash` is its hash too — insert without re-hashing.
        self.data.put_static_key_hashed(name_hash, key, stored)?;

        Ok(Some(stored))
    }

    /// Debug-only contract check: every `.data` probe must run under
    /// the `entries` lock, because `entries_at` rewrites the `DirEntry` in place under
    /// that lock and frees the old map's buckets. This assert turns the next
    /// unlocked probe into a deterministic debug-build failure instead of a
    /// rare segfault.
    #[inline]
    fn debug_assert_entries_locked() {
        debug_assert!(
            crate::fs::FileSystem::get()
                .fs
                .entries
                .is_held_by_current_thread(),
            "DirEntry.data probed without the entries lock; a concurrent \
             stale-generation re-read frees the map's buckets in place"
        );
    }

    // `query_` borrow is detached from the returned `Entry` lifetime so callers
    // can pass a slice into the same threadlocal buffer they then mutate. The
    // lookup key is the lowercased basename; a case-mismatched query still
    // returns the stored entry.
    pub fn get(&self, query_: &[u8]) -> Option<EntryLookup> {
        Self::debug_assert_entries_locked();
        if query_.is_empty() || query_.len() > MAX_PATH_BYTES {
            return None;
        }
        let mut scratch_lookup_buffer = bun_paths::path_buffer_pool::get();

        let query = strings::copy_lowercase_if_needed(query_, &mut scratch_lookup_buffer[..]);
        let &entry = self.data.get(query)?;
        Some(EntryLookup { entry })
    }

    /// Looks up a cached entry by name. Takes a `&'static [u8]` that is
    /// already lowercase, so no per-call lowercasing buffer is needed.
    pub(crate) fn get_comptime_query(&self, query_lower: &'static [u8]) -> Option<EntryLookup> {
        Self::debug_assert_entries_locked();
        let &entry = self.data.get(query_lower)?;
        Some(EntryLookup { entry })
    }

    /// True if a cached entry exists for the given already-lowercase name.
    pub fn has_comptime_query(&self, query_lower: &'static [u8]) -> bool {
        Self::debug_assert_entries_locked();
        self.data.contains_key(query_lower)
    }
}

// `data` drops itself and `dir` is interned in DirnameStore (see the comment
// on `DirEntry::dir`). Body would be empty, so no `impl Drop`.

#[derive(Default, Clone, Copy)]
pub struct ModKey {
    pub(crate) size: u64,
    pub(crate) mtime: i128,
}

impl ModKey {
    /// Writes `basename` + `-` + the hex hash into `out` and returns the
    /// written prefix.
    pub fn hash_name<'out>(
        &self,
        basename: &[u8],
        out: &'out mut [u8],
    ) -> crate::CrateResult<&'out [u8]> {
        let hex_int = self.hash();

        let len = out.len();
        let mut cursor = &mut out[..];
        // `BStr`'s `Display` would
        // lossily emit U+FFFD for non-UTF-8 bytes (and 1→3 expand), so write
        // the basename verbatim via raw `io::Write`.
        cursor
            .write_all(basename)
            .map_err(|_| crate::Error::Sys(bun_errno::SystemErrno::ENOSPC))?;
        cursor
            .write_all(b"-")
            .map_err(|_| crate::Error::Sys(bun_errno::SystemErrno::ENOSPC))?;
        write!(&mut cursor, "{:x}", hex_int)
            .map_err(|_| crate::Error::Sys(bun_errno::SystemErrno::ENOSPC))?;
        let written = len - cursor.len();
        Ok(&out[..written])
    }

    pub(crate) fn hash(&self) -> u64 {
        let mut hash_bytes = [0u8; 32];
        // We shouldn't just read the contents of the ModKey into memory
        // The hash should be deterministic across computers and operating systems.
        // inode is non-deterministic across volumes within the same compuiter
        // so if we're not going to do a full content hash, we should use mtime and size.
        // even mtime is debatable.
        hash_bytes[0..8].copy_from_slice(&self.size.to_le_bytes());
        hash_bytes[8..24].copy_from_slice(&self.mtime.to_le_bytes());
        debug_assert!(hash_bytes[24..].len() == 8);
        hash_bytes[24..32].copy_from_slice(&0u64.to_ne_bytes());
        bun_wyhash::hash(&hash_bytes)
    }
}

// SAFETY: `cache` is the only `!Sync` field. It is shared under the per-entry
// `mutex` discipline described on `Entry`.
unsafe impl Sync for Entry {}

// ══════════════════════════════════════════════════════════════════════════
// CANONICAL: read-file-with-handle (read → stat → read → BOM-strip)
// ══════════════════════════════════════════════════════════════════════════

/// Arena-backed twin of [`read_file_contents`]: the returned bytes live
/// in `arena` so they are bulk-freed when the per-call `MimallocArena` is
/// `mi_heap_destroy`'d (`TranspilerJob::run` / `ParseTask`), instead of
/// round-tripping through the worker thread's *default* mimalloc heap (which
/// is never destroyed and retains the segment for the process lifetime).
///
/// A sentinel NUL is written after the last byte.
pub fn read_file_contents_in_arena<'a>(
    file: &bun_sys::File,
    arena: &'a bun_alloc::Arena,
    byte_order_mark: ByteOrderMark,
) -> crate::CrateResult<&'a [u8]> {
    crate::fs::FileSystem::set_max_fd(file.handle().native());

    let mut initial_buf = [const { MaybeUninit::uninit() }; 16384];
    let mut initial_buf = BorrowedBuf::from(&mut initial_buf[..]);

    // Optimization: don't call stat() unless the file is big enough that we
    // need to dynamically allocate memory to read it.
    let initial_len = file.read_all_buf(initial_buf.unfilled())?;
    let cap = if initial_len + 1 < initial_buf.capacity() {
        initial_len
    } else {
        let size = file.get_end_pos()?;
        debug!("stat({}) = {}", file.handle(), size);
        if size == 0 {
            return Ok(b"");
        }
        // A hot reload can write the file between `stat` and `read`. What it grew by is cut off.
        size.max(initial_len)
    };

    let slot = arena.alloc_uninit_slice::<u8>(cap + 1);
    slot[cap].write(0);
    let mut buf = BorrowedBuf::from(&mut slot[..cap]);
    buf.unfilled().append(initial_buf.filled());
    file.read_all_buf(buf.unfilled())?;
    let mut total = buf.len();
    debug!("read({}, {}) = {}", file.handle(), cap, total);
    if total < cap {
        buf.unfilled().append(&[0]);
    }

    let contents = buf.into_filled_mut();
    let is_converted = byte_order_mark == ByteOrderMark::Converted;
    if let Some(bom) = BOM::detect(&contents[..total]).filter(|_| is_converted) {
        debug!("Convert {} BOM", bom.tag_name());
        match bom {
            BOM::Utf8 => {
                let n = BOM::UTF8_BYTES.len();
                contents.copy_within(n..total, 0);
                total -= n;
                contents[total] = 0;
            }
            other => {
                // Rare path (UTF-16 source on the concurrent transpiler) —
                // re-encode via the global-heap helper, then copy into the
                // arena so the *retained* bytes still land there.
                let converted =
                    other.remove_and_convert_to_utf8_and_free(contents[..total].to_vec());
                let dst = arena.alloc_slice_fill_copy::<u8>(converted.len() + 1, 0);
                dst[..converted.len()].copy_from_slice(&converted);
                return Ok(&dst[..converted.len()]);
            }
        }
    }
    Ok(&contents[..total])
}

/// What becomes of a byte order mark at the start of a file that is read.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum ByteOrderMark {
    /// The bytes are handed on as they are on disk.
    Kept,
    /// The mark goes, and UTF-16 becomes UTF-8.
    Converted,
}

pub fn read_file_contents(file: &bun_sys::File) -> crate::CrateResult<Vec<u8>> {
    crate::fs::FileSystem::set_max_fd(file.handle().native());

    let mut initial_buf = [const { MaybeUninit::uninit() }; 16384];
    let mut initial_buf = BorrowedBuf::from(&mut initial_buf[..]);

    // Don't call stat() unless the file is too big for `initial_buf`.
    let read_count = file.read_all_buf(initial_buf.unfilled())?;
    if read_count + 1 < initial_buf.capacity() {
        // The NUL sentinel stays in the spare capacity.
        let mut allocation: Vec<u8> = Vec::with_capacity(read_count + 1);
        allocation.extend_from_slice(initial_buf.filled());
        allocation.push(0);
        allocation.truncate(read_count);

        if let Some(bom) = BOM::detect(&allocation) {
            debug!("Convert {} BOM", bom.tag_name());
            allocation = bom.remove_and_convert_to_utf8_and_free(allocation);
        }

        return Ok(allocation);
    }
    let initial_read = initial_buf.filled();

    let size = file.get_end_pos()?;
    debug!("stat({}) = {}", file.handle(), size);
    if size == 0 {
        return Ok(Vec::new());
    }

    let cap = size.max(initial_read.len());
    let mut buf: Vec<u8> = Vec::with_capacity(cap + 1);
    buf.extend_from_slice(initial_read);

    let tail_len = cap + 1 - initial_read.len();
    // stick a zero at the end
    buf.spare_capacity_mut()[tail_len - 1].write(0);
    let read_count = append_with(&mut buf, tail_len, |tail| file.read_all_buf(tail))?;
    debug!("read({}, {}) = {}", file.handle(), size, read_count);

    if let Some(bom) = BOM::detect(&buf) {
        debug!("Convert {} BOM", bom.tag_name());
        buf = bom.remove_and_convert_to_utf8_and_free(buf);
    }

    Ok(buf)
}

// `Path` / `PathName` — re-exported from the canonical `bun_paths::fs` via
// `crate::fs` (D090). This module (`fs_full`) is private + link-dead until
// re-exported wholesale; the local impl bodies (`dupe_alloc` full
// short-circuiting, `non_unique_name_string`, `json_stringify`, etc.) were
// never reachable and are dropped — `crate::fs::PathResolverExt` carries the
// live resolver-tier methods.

#[path = "fs/stat_hash.rs"]
pub mod stat_hash;
