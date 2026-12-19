use core::mem::MaybeUninit;
use core::ops::Deref;
use core::sync::atomic::{AtomicBool, AtomicU8, Ordering};

use bun_alloc::{AllocError, allocators};
use bun_core::strings;
use bun_core::vec::{BorrowedBuf, append_with};
use bun_core::{AtomicFd, Generation};
use bun_paths::MAX_PATH_BYTES;
use bun_ptr::Interned;
use bun_sys::{self, Fd};
use bun_threading::guarded::GuardedLock;
use bun_threading::{Guarded, Mutex};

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

/// `last` if it is a copy of `real_path`, or else a new one.
pub(crate) fn store_symlink(real_path: &[u8], last: Interned) -> Result<Interned, AllocError> {
    match last.as_bytes() == real_path {
        true => Ok(last),
        false => (filename_store_backing().append(&real_path)).map(Interned::from_static),
    }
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

/// Decouples `Entry::kind`/`symlink` (the lazy-stat path) from the concrete
/// `RealFS` type; the inline-`fs::RealFS` in `lib.rs` impls this by forwarding
/// to `RealFS::kind`.
pub trait EntryKindResolver {
    /// Runs with the entry locked, so it must not ask for that entry's kind or symlink.
    fn resolve_kind(
        &self,
        dir: &[u8],
        base: &[u8],
        existing_fd: Fd,
        store_fd: bool,
        last_symlink: Interned,
    ) -> crate::CrateResult<EntryStat>;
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

pub struct EntryStat {
    pub(crate) symlink: Interned,
    pub(crate) fd: Fd,
    pub(crate) kind: EntryKind,
}

/// A bust makes the entry forget them. The copies stay, for the case that they turn out to be the same.
#[derive(Default)]
pub struct EntryPaths {
    /// The real path.
    symlink: Interned,
    abs_path: Interned,
    has_symlink: bool,
    has_abs_path: bool,
}

pub struct Entry {
    pub dir: &'static [u8],

    pub base_: strings::StringOrTinyString,

    // Necessary because the hash table uses it as a key
    pub(crate) base_lowercase_: strings::StringOrTinyString,

    /// Whether `base_` and `base_lowercase_` are the same.
    names_match: bool,

    /// Its mutex also serializes the writes to the fields below.
    paths: Guarded<EntryPaths>,
    kind: AtomicU8,
    fd: AtomicFd,
    pub need_stat: AtomicBool,
}

impl Entry {
    #[inline(always)]
    fn store(
        dir: &'static [u8],
        base_: strings::StringOrTinyString,
        base_lowercase_: strings::StringOrTinyString,
        names_match: bool,
        kind: Option<EntryKind>,
    ) -> Result<&'static Entry, AllocError> {
        let slot = dir_entry::EntryStore::instance().append_uninit()?;
        Ok(slot.write(Entry {
            base_,
            base_lowercase_,
            names_match,
            dir,
            // Call "stat" lazily for performance. The "@material-ui/icons" package
            // contains a directory with over 11,000 entries in it and running "stat"
            // for each entry was a big performance issue for that package.
            need_stat: AtomicBool::new(kind.is_none()),
            paths: Guarded::new(EntryPaths::default()),
            // if kind is null, we have set need_stat above, so we
            // store an arbitrary kind
            kind: AtomicU8::new(kind.unwrap_or(EntryKind::File) as u8),
            fd: AtomicFd::new(Fd::INVALID.0),
        }))
    }

    #[inline]
    pub fn lock(&self) -> GuardedLock<'_, EntryPaths, Mutex> {
        self.paths.lock()
    }

    #[inline(always)]
    pub fn fd(&self) -> Fd {
        Fd::from_native(self.fd.load(Ordering::SeqCst))
    }

    #[inline(always)]
    pub fn set_fd_locked(&self, fd: Fd) {
        debug_assert!(self.paths.is_held_by_current_thread());
        self.fd.store(fd.0, Ordering::SeqCst);
    }

    pub(crate) fn set_symlink(&self, real_path: &[u8]) -> crate::CrateResult<&'static [u8]> {
        let mut paths = self.lock();
        paths.symlink = store_symlink(real_path, paths.symlink)?;
        paths.has_symlink = true;
        Ok(paths.symlink.as_bytes())
    }

    fn forget_paths(&self) {
        let mut paths = self.lock();
        if paths.has_symlink {
            // A thread that holds the entry already must not take a link for a file.
            self.need_stat.store(true, Ordering::Release);
        }
        (paths.has_symlink, paths.has_abs_path) = (false, false);
        self.set_fd_locked(Fd::INVALID);
    }

    #[inline(always)]
    fn cached_kind(&self) -> EntryKind {
        const DIR: u8 = EntryKind::Dir as u8;
        const FILE: u8 = EntryKind::File as u8;
        match self.kind.load(Ordering::SeqCst) {
            DIR => EntryKind::Dir,
            FILE => EntryKind::File,
            _ => EntryKind::Dangling,
        }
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

    pub fn has_abs_path(&self) -> bool {
        self.lock().has_abs_path
    }

    /// What was filled last, also if it was forgotten since. Empty if nothing was.
    pub fn last_abs_path(&self) -> Interned {
        self.lock().abs_path
    }

    /// Returns `abs_path`, calling `fill` under the lock to compute it the first time.
    /// Nothing else writes `abs_path`, and a failed `fill` doesn't publish anything.
    pub fn abs_path_or_try_fill<P: Deref<Target: AsRef<[u8]>>>(
        &self,
        fill: impl FnOnce() -> Option<P>,
    ) -> Option<Interned> {
        let mut paths = self.lock();
        if !paths.has_abs_path {
            let filled = fill()?;
            let path = (*filled).as_ref();
            if paths.abs_path.as_bytes() != path {
                let stored = crate::fs::DirnameStore::instance().append(path);
                paths.abs_path = Interned::from_static(bun_core::handle_oom(stored));
            }
            paths.has_abs_path = true;
        }
        Some(paths.abs_path)
    }

    pub fn abs_path_or_fill<P: Deref<Target: AsRef<[u8]>>>(
        &self,
        fill: impl FnOnce() -> P,
    ) -> Interned {
        (self.abs_path_or_try_fill(|| Some(fill()))).expect("the fill does not fail")
    }

    /// Stat-on-first-use.
    // Generic over `R: EntryKindResolver` so this block is independent of
    // which `RealFS` copy `fs` points at (see file-top comment).
    pub fn kind<R: EntryKindResolver>(&self, fs: &R, store_fd: bool) -> EntryKind {
        if self.need_stat.load(Ordering::Acquire) {
            // This is technically incorrect, but we are choosing not to handle errors here
            let _ = self.stat_if_needed(&mut self.lock(), fs, store_fd);
        }
        self.cached_kind()
    }

    /// See [`Entry::kind`].
    pub fn symlink<R: EntryKindResolver>(&self, fs: &R, store_fd: bool) -> &'static [u8] {
        let mut paths = self.lock();
        match self.stat_if_needed(&mut paths, fs, store_fd) {
            Ok(()) if paths.has_symlink => paths.symlink.as_bytes(),
            // An error can happen if the file was deleted between the time the directory
            // was scanned and the time it was read
            _ => b"",
        }
    }

    fn stat_if_needed<R: EntryKindResolver>(
        &self,
        paths: &mut GuardedLock<'_, EntryPaths, Mutex>,
        fs: &R,
        store_fd: bool,
    ) -> crate::CrateResult<()> {
        // Relaxed: every write happens under the lock, which we hold.
        if !self.need_stat.load(Ordering::Relaxed) {
            return Ok(());
        }
        let result = fs.resolve_kind(self.dir, self.base(), self.fd(), store_fd, paths.symlink);
        // Its target can come later, and that doesn't change the directory of the link.
        let is_dangling = matches!(&result, Ok(stat) if stat.kind == EntryKind::Dangling);
        if let Ok(stat) = &result {
            paths.has_symlink = !stat.symlink.is_empty();
            if paths.has_symlink {
                paths.symlink = stat.symlink;
            }
            self.set_fd_locked(stat.fd);
            self.kind.store(stat.kind as u8, Ordering::SeqCst);
        }
        // Release: a reader that sees `false` reads `kind` without the lock.
        self.need_stat.store(is_dangling, Ordering::Release);
        result.map(drop)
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
    /// By name, the entries that `data` has no place for, since it has one that differs only in case. A name that was
    /// asked for and has no entry of its own has that one here.
    shadowed: Guarded<dir_entry::EntryMap>,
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
            shadowed: Guarded::new(dir_entry::EntryMap::default()),
            generation,
            fd: Fd::INVALID,
        }
    }

    pub(crate) fn forget_paths(&self) {
        (self.data.values().chain(self.shadowed.lock().values()))
            .for_each(|entry| entry.forget_paths());
    }

    /// `dir` is read without the lock, and `newer` has the same.
    pub(crate) fn replace_with(&mut self, newer: DirEntry) {
        DirEntry {
            dir: _,
            fd: self.fd,
            generation: self.generation,
            data: self.data,
            shadowed: self.shadowed,
        } = newer;
    }

    // Compatibility wrapper for callers outside the `readdir` hot loop —
    // resolves the `FilenameStore` singleton on demand. Hot-loop callers
    // should hoist `FilenameStoreAppender::new()` once and call
    // `add_entry_with_store` directly.

    /// Returns the stored entry, or `None` for a kind that is not kept (a device, a socket, ...).
    /// `previous` is an older listing with the same `dir`.
    pub(crate) fn add_entry_with_store(
        &mut self,
        previous: Option<&DirEntry>,
        entry: &bun_sys::dir_iterator::IteratorResult<'_>,
        filename_store: &mut FilenameStoreAppender,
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
            // `data` keys are the lowercased basenames, so an exact match on
            // `name_lc` is the case-insensitive match — and reuses
            // `name_hash` instead of re-hashing.
            let same_name = previous.and_then(|previous| {
                let &existing = previous.data.get_hashed(name_hash, name_lc)?;
                match existing.base() == name_slice {
                    true => Some(existing),
                    false => (previous.shadowed.lock().get(name_slice).copied())
                        .filter(|entry| entry.base() == name_slice),
                }
            });
            if let Some(existing) = same_name {
                let _guard = existing.lock();
                // `dir` stays: `self` has the `dir` of `previous`.

                // Relaxed load: every write happens under the lock, which we hold.
                existing.need_stat.store(
                    existing.need_stat.load(Ordering::Relaxed)
                        || found_kind.is_none()
                        || Some(existing.cached_kind()) != found_kind,
                    Ordering::Release,
                );
                break 'brk existing;
            }

            // name_slice only lives for the duration of the iteration.
            let base_ =
                strings::StringOrTinyString::init_append_if_needed(name_slice, filename_store)?;
            // `name_lc` aliases `name_slice` if the name has no uppercase bytes: reuse `base_`.
            let names_match = core::ptr::eq(name_lc.as_ptr(), name_slice.as_ptr());
            let base_lowercase_ = if names_match {
                base_
            } else {
                strings::StringOrTinyString::init_append_if_needed(name_lc, filename_store)?
            };
            Entry::store(self.dir, base_, base_lowercase_, names_match, found_kind)?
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
        if let Some(shadowed) = self.data.put_static_key_hashed(name_hash, key, stored) {
            (self.shadowed.get_mut()).put_static_key(shadowed.base(), shadowed);
        }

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
    // lookup key is the lowercased basename; a query that no entry is named
    // returns one that differs from it only in case.
    pub fn get(&self, query_: &[u8]) -> Option<EntryLookup> {
        Self::debug_assert_entries_locked();
        if query_.is_empty() || query_.len() > MAX_PATH_BYTES {
            return None;
        }
        if !strings::has_ascii_uppercase(query_) {
            return self.get_lowercase(query_);
        }
        let mut path_buffer;
        let short = strings::ascii_lowercase_buf::<64>(query_);
        let query = match &short {
            Some((name, length)) => &name[..*length],
            None => {
                path_buffer = bun_paths::path_buffer_pool::get();
                strings::copy_lowercase(query_, &mut path_buffer[..])
            }
        };
        let &entry = self.data.get(query)?;
        Some(self.entry_named(query_, entry.base() == query_, entry))
    }

    #[inline]
    fn get_lowercase(&self, query: &[u8]) -> Option<EntryLookup> {
        let &entry = self.data.get(query)?;
        Some(self.entry_named(query, entry.names_match, entry))
    }

    /// `entry` has the name, but for its case unless `is_same_case`.
    #[inline]
    fn entry_named(&self, name: &[u8], is_same_case: bool, entry: &'static Entry) -> EntryLookup {
        let entry = match is_same_case {
            true => entry,
            false => self.entry_in_other_case(name, entry).unwrap_or(entry),
        };
        EntryLookup { entry }
    }

    /// The entry that is named exactly so, if there is one now.
    #[cold]
    fn entry_in_other_case(&self, name: &[u8], listed: &'static Entry) -> Option<&'static Entry> {
        let mut shadowed = self.shadowed.lock();
        if let Some(&entry) = shadowed.get(name) {
            return Some(entry);
        }
        let entry = match self.unlisted_entry(name, listed) {
            Some(entry) => entry,
            // A build has listings of its own, and asks the disk once for each name.
            None if self.generation != 0 => listed,
            None => return None,
        };
        let name = match entry.base() == name {
            true => entry.base(),
            false => filename_store_backing().append(&name).ok()?,
        };
        shadowed.put_static_key(name, entry);
        Some(entry)
    }

    /// A folder on Windows ignores case.
    #[cfg(windows)]
    fn unlisted_entry(&self, _: &[u8], _: &'static Entry) -> Option<&'static Entry> {
        None
    }

    /// An entry for what has been made since the folder was read. It is `listed` where the disk ignores case.
    #[cfg(not(windows))]
    fn unlisted_entry(&self, name: &[u8], listed: &'static Entry) -> Option<&'static Entry> {
        let stat = |path: bun_paths::Path| bun_sys::lstat(&path).ok();
        let made = stat(join_dir_entry(self.dir, name)?)?;
        let is_listed = (listed.build_abs_path().and_then(stat))
            .is_some_and(|it| (it.st_dev, it.st_ino) == (made.st_dev, made.st_ino));
        if is_listed {
            return Some(listed);
        }
        let kind = match bun_sys::kind_from_mode(made.st_mode as _) {
            bun_sys::FileKind::Directory => Some(EntryKind::Dir),
            bun_sys::FileKind::File => Some(EntryKind::File),
            bun_sys::FileKind::SymLink => None,
            _ => return None,
        };
        let mut store = FilenameStoreAppender::new();
        let base = strings::StringOrTinyString::init_append_if_needed(name, &mut store).ok()?;
        let names_match = !strings::has_ascii_uppercase(name);
        Entry::store(self.dir, base, listed.base_lowercase_, names_match, kind).ok()
    }

    /// Looks up a cached entry by name. Takes a `&'static [u8]` that is
    /// already lowercase, so no per-call lowercasing buffer is needed.
    pub(crate) fn get_comptime_query(&self, query_lower: &'static [u8]) -> Option<EntryLookup> {
        Self::debug_assert_entries_locked();
        self.get_lowercase(query_lower)
    }

    /// True if a cached entry exists for the given already-lowercase name.
    pub fn has_comptime_query(&self, query_lower: &'static [u8]) -> bool {
        Self::debug_assert_entries_locked();
        self.data.contains_key(query_lower)
    }
}

// `data` drops itself and `dir` is interned in DirnameStore (see the comment
// on `DirEntry::dir`). Body would be empty, so no `impl Drop`.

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forgotten_paths_are_computed_again_and_stored_only_if_they_differ() {
        let name = strings::StringOrTinyString::init_append_if_needed(
            b"a",
            &mut FilenameStoreAppender::new(),
        )
        .unwrap();
        let entry = Entry {
            dir: b"/",
            base_: name,
            base_lowercase_: name,
            names_match: true,
            paths: Guarded::new(EntryPaths::default()),
            kind: AtomicU8::new(EntryKind::File as u8),
            fd: AtomicFd::new(Fd::INVALID.0),
            need_stat: AtomicBool::new(false),
        };
        let fill = |path: &[u8]| {
            let abs_path = entry.abs_path_or_fill(|| path).as_bytes();
            [abs_path, entry.set_symlink(path).unwrap()].map(core::ptr::from_ref)
        };
        let first = fill(b"/A");
        assert_eq!(entry.abs_path_or_fill(|| &b"/a"[..]).as_bytes(), b"/A");

        entry.forget_paths();
        assert!(!entry.has_abs_path() && !entry.lock().has_symlink);
        assert!(entry.need_stat.load(Ordering::Relaxed));
        assert_eq!(entry.last_abs_path().as_bytes(), b"/A");
        assert_eq!(fill(b"/A"), first);

        entry.forget_paths();
        fill(b"/a");
        assert_eq!(entry.last_abs_path().as_bytes(), b"/a");
        assert_eq!(entry.lock().symlink.as_bytes(), b"/a");
    }
}
