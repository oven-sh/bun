use std::collections::{BTreeMap, VecDeque};
use std::rc::Rc;

use bun_bundler::Transpiler;
use bun_bundler::options::BundleOptions;
use bun_collections::{HashMap, StringSet, index_sort};
use bun_core::{StringOrTinyString, strings};
use bun_output::{declare_scope, scoped_log};
use bun_paths::{Path, basename, components, dirname_or_root, strip_prefix};
use bun_ptr::Interned;
use bun_resolver::fs::{self as fs, DirEntryIterator, EntriesOption, FileSystem};
use bun_sys::{Dir, Fd};

declare_scope!(jest, hidden);

pub(crate) struct Scanner<'a> {
    /// Memory is borrowed.
    pub(crate) exclusion_names: &'a [&'a [u8]],
    /// When this list is empty, no filters are applied.
    /// "test" suffixes (e.g. .spec.*) are always applied when traversing directories.
    filter_names: &'a [Box<[u8]>],
    sorted_filters: SortedFilters<'a>,
    /// Glob patterns for paths to ignore. Matched against the path relative to the
    /// project root (top_level_dir). When a file matches any pattern, it is excluded.
    pub(crate) path_ignore_patterns: &'a [bun_glob::Prepared<&'a [u8]>],
    pub(crate) dirs_to_scan: Fifo,
    /// Paths to test files found while scanning.
    pub(crate) test_files: Vec<Interned>,
    first_found_by: HashMap<&'static [u8], FoundBy>,
    pub(crate) options: &'a BundleOptions<'a>,
    pub(crate) has_iterated: bool,
    pub(crate) search_count: usize,
    /// The directory being iterated; its fd closes once every child `ScanEntry` has been opened.
    current_dir: Option<Rc<Dir>>,
    /// The path passed to `scan`.
    root_path: Path,
    resolved_root: Option<Rc<ResolvedDir>>,
    /// Ordered by path, shortest first, because `--shard` needs the same result for any `readdir` order.
    symlinked_dirs_to_scan: BTreeMap<(usize, Box<[u8]>), SymlinkedScanEntry>,
    current_symlinked_dir: Option<Rc<ResolvedDir>>,
    /// Real paths of scanned directories that are part of a symlink cycle.
    dirs_in_cycles: StringSet,
    /// Of the `SymlinkToAncestor` entries that were scanned.
    scanned_target_keys: StringSet,
}

/// The filters in a form that takes one lookup per position of a path. There can be hundreds, such as a list of test files.
#[derive(Default)]
struct SortedFilters<'a> {
    /// Sorted, without the empty one and without those that start with another filter, since they match nothing more.
    filters: Vec<&'a [u8]>,
    has_empty: bool,
}

impl<'a> SortedFilters<'a> {
    fn new(names: &'a [Box<[u8]>]) -> SortedFilters<'a> {
        let mut filters: Vec<&[u8]> = names.iter().map(|name| &**name).collect();
        index_sort::sort_slice_by(&mut filters, |a, b| a.cmp(b));
        let empty = filters.partition_point(|filter| filter.is_empty());
        filters.drain(..empty);
        filters.dedup_by(|filter, before| strings::starts_with(filter, before));
        SortedFilters {
            filters,
            has_empty: empty > 0,
        }
    }

    /// Whether `text` starts with a filter. No filter starts with another one, so only the last one that sorts up to `text` can
    /// match.
    fn matches_start_of(&self, text: &[u8]) -> bool {
        let end = self.filters.partition_point(|&filter| filter <= text);
        end > 0 && strings::starts_with(text, self.filters[end - 1])
    }

    fn matches_part_of(&self, text: &[u8]) -> bool {
        match self.filters[..] {
            [] => false,
            [filter] => strings::contains(text, filter),
            _ => (0..text.len()).any(|at| self.matches_start_of(&text[at..])),
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum FoundBy {
    Name,
    Listing,
}

struct ResolvedDir {
    real_path: Box<[u8]>,
    /// The directory this one was listed in, which for a symlink is not the parent of `real_path`.
    parent: Option<Rc<ResolvedDir>>,
}

impl ResolvedDir {
    fn child_at(self: &Rc<Self>, real_path: &[u8]) -> Rc<ResolvedDir> {
        Rc::new(ResolvedDir {
            real_path: real_path.into(),
            parent: Some(Rc::clone(self)),
        })
    }

    fn child_named(self: &Rc<Self>, name: &[u8]) -> Rc<ResolvedDir> {
        self.child_at(&Path::join(&[&self.real_path, name]))
    }

    /// Starts with `self`, like [`bun_paths::ancestors`].
    fn ancestors(&self) -> impl Iterator<Item = &ResolvedDir> {
        core::iter::successors(Some(self), |dir| dir.parent.as_deref())
    }

    fn is_at_or_above_ancestor(&self) -> bool {
        (self.ancestors().skip(1))
            .any(|ancestor| strip_prefix(&ancestor.real_path, &self.real_path).is_some())
    }
}

/// A directory whose path below the root has a symlink in it.
struct SymlinkedScanEntry {
    dir: Rc<ResolvedDir>,
    kind: SymlinkedScanEntryKind,
}

enum SymlinkedScanEntryKind {
    Directory,
    Symlink,
    /// A `Symlink` whose target [`ResolvedDir::is_at_or_above_ancestor`].
    SymlinkToAncestor {
        target_key: Vec<u8>,
    },
    /// A symlink inside a symlinked directory.
    NestedSymlink,
}

// FIFO queue of scan entries (pop_front / push_back).
pub(crate) type Fifo = VecDeque<ScanEntry>;

pub(crate) struct ScanEntry {
    /// `None` for children of the root, which are opened by absolute path.
    pub(crate) relative_dir: Option<Rc<Dir>>,
    // `'static` is sound here: borrows from FileSystem.dirname_store, a
    // process-lifetime arena that is never reset.
    pub(crate) dir_path: &'static [u8],
    pub name: StringOrTinyString,
}

#[derive(thiserror::Error, Debug)]
pub(crate) enum ScanError {
    /// The entrypoint does not exist or does not fit a `PathBuffer`; never returned for subdirectories.
    #[error("DoesNotExist")]
    DoesNotExist,
    #[error("OutOfMemory")]
    OutOfMemory,
}
bun_core::oom_from_alloc!(ScanError);

impl DirEntryIterator for Scanner<'_> {
    fn next(&mut self, entry: &fs::Entry) {
        Scanner::next(self, entry)
    }
}

impl<'a> Scanner<'a> {
    pub(crate) fn init(transpiler: &'a Transpiler, initial_results_capacity: usize) -> Scanner<'a> {
        let results = Vec::with_capacity(initial_results_capacity);
        Scanner {
            exclusion_names: &[],
            filter_names: &[],
            sorted_filters: SortedFilters::default(),
            path_ignore_patterns: &[],
            dirs_to_scan: Fifo::new(),
            options: &transpiler.options,
            test_files: results,
            first_found_by: HashMap::new(),
            has_iterated: false,
            search_count: 0,
            current_dir: None,
            root_path: Path::new(),
            resolved_root: None,
            symlinked_dirs_to_scan: BTreeMap::new(),
            current_symlinked_dir: None,
            dirs_in_cycles: StringSet::new(),
            scanned_target_keys: StringSet::new(),
        }
    }

    pub(crate) fn set_filter_names(&mut self, names: &'a [Box<[u8]>]) {
        self.filter_names = names;
        self.sorted_filters = SortedFilters::new(names);
    }

    #[inline]
    pub(crate) fn fs(&self) -> &'static FileSystem {
        FileSystem::get()
    }

    #[inline]
    fn top_level_dir(&self) -> &'static [u8] {
        bun_core::top_level_dir()
    }

    #[inline]
    fn filename_store(&self) -> &'static fs::FilenameStore {
        fs::FilenameStore::instance()
    }

    /// One argument can name a file in the directory that another one names.
    fn add_test_file(&mut self, path: Interned, by: FoundBy) {
        if *self.first_found_by.entry(path.as_bytes()).or_insert(by) == by {
            self.test_files.push(path);
        }
    }

    /// Take the list of test files out of this scanner. Caller owns the returned
    /// allocation.
    pub(crate) fn take_found_test_files(&mut self) -> Box<[Interned]> {
        core::mem::take(&mut self.test_files).into_boxed_slice()
    }

    #[optimize(size)]
    pub(crate) fn scan(&mut self, path_literal: &[u8]) -> Result<(), ScanError> {
        // One of several paths that is not found is no error.
        let cwd = self.top_level_dir();
        let spelling =
            bun_sys::typed_spelling(cwd, path_literal, bun_paths::portable::from_portable_rooted);
        let mut path = Path::resolve(&[cwd, &spelling]);
        path.copy_trailing_sep_from(path_literal);
        if path.len() > bun_paths::MAX_PATH_BYTES {
            return Err(ScanError::DoesNotExist);
        }
        let path: &[u8] = &path;
        self.root_path = Path::from(path);
        self.resolved_root = None;
        self.dirs_in_cycles = StringSet::new();
        self.scanned_target_keys = StringSet::new();

        let root = self
            .read_dir_with_name(path, None)
            .map_err(|_| ScanError::OutOfMemory)?;

        if let EntriesOption::Err(root_err) = root {
            let e = root_err.original_err;
            if e == bun_resolver::Error::Sys(bun_errno::SystemErrno::ENOTDIR) {
                if self.is_test_file(path) {
                    let stored = self
                        .filename_store()
                        .append_slice(path)
                        .map_err(|_| ScanError::OutOfMemory)?;
                    let rel_path = Interned::from_static(stored);
                    self.add_test_file(rel_path, FoundBy::Name);
                }
            } else if e == bun_resolver::Error::Sys(bun_errno::SystemErrno::ENOENT) {
                return Err(ScanError::DoesNotExist);
            } else {
                scoped_log!(
                    jest,
                    "Scanner.readDirWithName('{}') -> {}",
                    bstr::BStr::new(path),
                    root_err.original_err.name()
                );
            }
        }

        while let Some(entry) = self.dirs_to_scan.pop_front() {
            let Some(path2) = fs::join_dir_entry(entry.dir_path, entry.name.slice()) else {
                continue;
            };
            let (parent, rel_path): (Fd, &[u8]) = match &entry.relative_dir {
                Some(parent) => (parent.fd, entry.name.slice()),
                None => (Fd::cwd(), &path2),
            };
            let opened = open_dir(parent, rel_path);
            // Dropping `entry` releases the parent fd once its last child is opened.
            drop(entry);
            if let Ok(dir) = opened {
                self.scan_dir(dir, &path2)?;
            }
        }

        while let Some(((_, dir_path), entry)) = self.symlinked_dirs_to_scan.pop_first() {
            if self.reenters_cycle(&entry) {
                continue;
            }
            if let SymlinkedScanEntryKind::SymlinkToAncestor { target_key } = &entry.kind {
                self.scanned_target_keys.insert(target_key);
            }
            if let Ok(dir) = open_dir(Fd::cwd(), &dir_path) {
                self.current_symlinked_dir = Some(entry.dir);
                let result = self.scan_dir(dir, &dir_path);
                self.current_symlinked_dir = None;
                result?;
            }
        }

        Ok(())
    }

    fn scan_dir(&mut self, dir: Dir, path: &[u8]) -> Result<(), ScanError> {
        let path = self
            .fs()
            .dirname_store
            .append_slice(path)
            .map_err(|_| ScanError::OutOfMemory)?;
        let dir = Rc::new(dir);
        self.current_dir = Some(Rc::clone(&dir));
        let result = self.read_dir_with_name(path, Some(dir.fd));
        self.current_dir = None;
        result.map(drop).map_err(|_| ScanError::OutOfMemory)
    }

    /// `symlink_target` is empty unless `dir_path` is a symlink.
    #[cold]
    fn enqueue_symlinked_dir(&mut self, dir_path: &[u8], symlink_target: &[u8]) {
        let entry = if let Some(parent) = &self.current_symlinked_dir {
            let entry = if symlink_target.is_empty() {
                SymlinkedScanEntry {
                    dir: parent.child_named(basename(dir_path)),
                    kind: SymlinkedScanEntryKind::Directory,
                }
            } else {
                SymlinkedScanEntry {
                    dir: parent.child_at(symlink_target),
                    kind: SymlinkedScanEntryKind::NestedSymlink,
                }
            };
            if let Some(cycle_start) =
                (parent.ancestors()).position(|ancestor| ancestor.real_path == entry.dir.real_path)
            {
                for dir in parent.ancestors().take(cycle_start + 1) {
                    self.dirs_in_cycles.insert(&dir.real_path);
                }
                return;
            }
            entry
        } else {
            let parent = self.resolve_from_root(dirname_or_root(dir_path));
            let dir = parent.child_at(symlink_target);
            let kind = if dir.is_at_or_above_ancestor() {
                SymlinkedScanEntryKind::SymlinkToAncestor {
                    target_key: self.target_key(dir_path, symlink_target),
                }
            } else {
                SymlinkedScanEntryKind::Symlink
            };
            SymlinkedScanEntry { dir, kind }
        };
        self.symlinked_dirs_to_scan
            .insert((dir_path.len(), dir_path.into()), entry);
    }

    /// `dir_path` has no symlink in it below the root.
    fn resolve_from_root(&mut self, dir_path: &[u8]) -> Rc<ResolvedDir> {
        let root = self.resolved_root.get_or_insert_with(|| {
            let mut buf = bun_paths::path_buffer_pool::get();
            let real_path = open_dir(Fd::cwd(), &self.root_path)
                .and_then(|root| bun_sys::get_fd_path(root.fd, &mut buf))
                .map_or(self.root_path.as_bytes(), |real_path| real_path);
            Rc::new(ResolvedDir {
                real_path: real_path.into(),
                parent: None,
            })
        });
        components(strip_prefix(dir_path, &self.root_path).unwrap_or_default())
            .fold(Rc::clone(root), |dir, name| dir.child_named(name))
    }

    /// Equal for symlinks to one target below which every filter matches the same files.
    fn target_key(&self, symlink_path: &[u8], symlink_target: &[u8]) -> Vec<u8> {
        let mut rel_path = Path::relative(self.top_level_dir(), symlink_path);
        rel_path.push_trailing_sep();
        let mut key = symlink_target.to_vec();
        for filter_name in self.filter_names {
            let matched_len = if strings::index_of(&rel_path, filter_name).is_some() {
                filter_name.len()
            } else {
                (1..filter_name.len())
                    .rfind(|&len| strings::ends_with(&rel_path, &filter_name[..len]))
                    .unwrap_or(0)
            };
            key.extend_from_slice(&matched_len.to_ne_bytes());
        }
        key
    }

    /// The ancestor check alone leaves n! paths through n directories that symlink to each other.
    fn reenters_cycle(&self, entry: &SymlinkedScanEntry) -> bool {
        let is_in_cycle = |dir: &ResolvedDir| self.dirs_in_cycles.contains(&dir.real_path);
        is_in_cycle(&entry.dir)
            && match &entry.kind {
                SymlinkedScanEntryKind::Directory | SymlinkedScanEntryKind::Symlink => false,
                SymlinkedScanEntryKind::SymlinkToAncestor { target_key } => {
                    self.scanned_target_keys.contains(target_key)
                }
                SymlinkedScanEntryKind::NestedSymlink => {
                    entry.dir.parent.as_deref().is_some_and(is_in_cycle)
                        || entry.dir.is_at_or_above_ancestor()
                }
            }
    }

    /// `handle` stays owned by the caller; the resolver caches the listing but not the fd.
    #[optimize(size)]
    fn read_dir_with_name(
        &mut self,
        name: &[u8],
        handle: Option<Fd>,
    ) -> crate::Result<&'static EntriesOption> {
        self.has_iterated = false;
        let listing = (self.fs().fs).read_directory_with_iterator(name, handle, 0, false, self)?;

        // The resolver doesn't iterate a listing that it has cached, such as that of the cwd.
        if !self.has_iterated
            && let EntriesOption::Entries(entries) = listing
        {
            // The order of the map is not stable, and regression/issue/26851 relies on the order of names.
            let mut entries: Vec<&fs::Entry> = entries.data.values().copied().collect();
            index_sort::sort_slice_by(&mut entries, |a, b| {
                a.base_lowercase().cmp(b.base_lowercase())
            });
            for entry in entries {
                self.next(entry);
            }
        }
        Ok(listing)
    }

    pub(crate) fn could_be_test_file<const NEEDS_TEST_SUFFIX: bool>(&self, name: &[u8]) -> bool {
        let extname = bun_paths::extension(name);
        if extname.is_empty() || !self.options.loader(extname).is_javascript_like() {
            return false;
        }
        if !NEEDS_TEST_SUFFIX {
            return true;
        }
        let name_without_extension = &name[..name.len() - extname.len()];
        for suffix in TEST_NAME_SUFFIXES {
            if strings::ends_with(name_without_extension, suffix) {
                return true;
            }
        }

        false
    }

    fn does_absolute_path_match_filter(&self, name: &[u8]) -> bool {
        self.filter_names.is_empty()
            || self.sorted_filters.has_empty
            || self.sorted_filters.matches_start_of(name)
    }

    fn does_path_match_filter(&self, name: &[u8]) -> bool {
        self.filter_names.is_empty() || self.sorted_filters.matches_part_of(name)
    }

    /// Returns true if the given path matches any of the path ignore patterns.
    /// The path is matched as a relative path from the project root.
    #[optimize(size)]
    pub(crate) fn matches_path_ignore_pattern(&self, abs_path: &[u8]) -> bool {
        if self.path_ignore_patterns.is_empty() {
            return false;
        }
        let mut relative = Path::relative(self.top_level_dir(), abs_path);
        relative.extend_from_slice(b"/");
        let rel_path = &relative[..relative.len() - 1];
        let rel_with_slash = (!rel_path.is_empty()).then_some(relative.as_bytes());

        for pattern in self.path_ignore_patterns {
            if pattern.r#match(rel_path).matches() {
                return true;
            }
            // Only try trailing separator for ** patterns (e.g. "vendor/**").
            // Single-star patterns like "vendor/*" must not prune entire
            // directories because * doesn't cross directory boundaries.
            if let Some(p) = rel_with_slash {
                if strings::index_of(pattern.pattern(), b"**").is_some() {
                    if pattern.r#match(p).matches() {
                        return true;
                    }
                }
            }
        }
        false
    }

    pub(crate) fn is_test_file(&self, name: &[u8]) -> bool {
        self.could_be_test_file::<false>(name)
            && self.does_path_match_filter(name)
            && !self.matches_path_ignore_pattern(name)
    }

    fn next(&mut self, entry: &fs::Entry) {
        let name = entry.base_lowercase();
        self.has_iterated = true;
        match entry.kind(&self.fs().fs, false) {
            fs::EntryKind::Dir => {
                if name.first() == Some(&b'.') || name == b"node_modules" {
                    return;
                }

                debug_assert!(strings::index_of(name, bun_paths::NODE_MODULES_NEEDLE).is_none());

                for exclude_name in self.exclusion_names {
                    if strings::eql(exclude_name, name) {
                        return;
                    }
                }

                let Some(dir_path) = entry.build_abs_path() else {
                    return;
                };
                // Prune ignored directory trees early so we never traverse them.
                if self.matches_path_ignore_pattern(&dir_path) {
                    return;
                }

                self.search_count += 1;

                let symlink_target = entry.symlink(&self.fs().fs, false);
                if !symlink_target.is_empty() || self.current_symlinked_dir.is_some() {
                    self.enqueue_symlinked_dir(&dir_path, symlink_target);
                    return;
                }

                self.dirs_to_scan.push_back(ScanEntry {
                    relative_dir: self.current_dir.clone(),
                    name: entry.base_,
                    dir_path: entry.dir,
                });
            }
            fs::EntryKind::File => {
                // already seen it!
                if entry.has_abs_path() {
                    return;
                }

                self.search_count += 1;
                if !self.could_be_test_file::<true>(name) {
                    return;
                }

                let Some(path) = fs::join_dir_entry(entry.dir, entry.base()) else {
                    return;
                };
                let path: &[u8] = &path;

                if !self.does_absolute_path_match_filter(path)
                    && !self.does_path_match_filter(&Path::relative(self.top_level_dir(), path))
                {
                    return;
                }

                if self.matches_path_ignore_pattern(path) {
                    return;
                }

                let abs_path = entry.abs_path_or_fill(|| path);
                self.add_test_file(abs_path, FoundBy::Listing);
            }
            fs::EntryKind::Dangling => {}
        }
    }
}

fn open_dir(parent: Fd, path: &[u8]) -> bun_sys::Result<Dir> {
    #[cfg(not(windows))]
    let opened = bun_sys::open_dir_at(parent, path);
    #[cfg(windows)]
    let opened = bun_sys::open_dir_no_renaming_or_deleting_windows(parent, path);
    opened.map(Dir::from_fd)
}

pub(crate) const TEST_NAME_SUFFIXES: [&[u8]; 4] = [b".test", b"_test", b".spec", b"_spec"];
