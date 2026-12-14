use std::collections::{BTreeSet, VecDeque};
use std::rc::Rc;

use bun_alloc::AllocError;
use bun_bundler::Transpiler;
use bun_bundler::options::BundleOptions;
use bun_collections::{HashMap, index_sort};
use bun_core::{StringOrTinyString, strings};
use bun_output::{declare_scope, scoped_log};
use bun_paths::Path;
use bun_ptr::Interned;
use bun_resolver::fs::{self as fs, DirEntryIterator, EntriesOption, FileSystem};
use bun_sys::{Dir, Fd};

declare_scope!(jest, hidden);

pub(crate) struct Scanner<'a> {
    /// Memory is borrowed.
    pub(crate) exclusion_names: &'a [&'a [u8]],
    /// When this list is empty, no filters are applied.
    /// "test" suffixes (e.g. .spec.*) are always applied when traversing directories.
    pub(crate) filter_names: &'a [Box<[u8]>],
    /// Glob patterns for paths to ignore. Matched against the path relative to the
    /// project root (top_level_dir). When a file matches any pattern, it is excluded.
    pub(crate) path_ignore_patterns: &'a [bun_glob::Prepared<&'a [u8]>],
    pub(crate) dirs_to_scan: Fifo,
    /// Paths to test files found while scanning.
    pub(crate) test_files: Vec<Interned>,
    pub(crate) options: &'a BundleOptions<'a>,
    pub(crate) has_iterated: bool,
    pub(crate) search_count: usize,
    /// The directory being iterated; its fd closes once every child `ScanEntry` has been opened.
    current_dir: Option<Rc<Dir>>,
    /// The links to directories and what is below them, shortest path first. Which path to a directory
    /// is taken cannot depend on the order of a listing: `--shard` needs the same paths everywhere.
    dirs_behind_links: BTreeSet<(usize, Box<[u8]>)>,
    is_behind_link: bool,
    scanned_behind_links: HashMap<ScannedDir<'a>, ()>,
}

/// Filters and ignore patterns match a path as it is spelled. Two spellings find the same files only if
/// both have got as far.
#[derive(PartialEq, Eq, Hash)]
struct ScannedDir<'a> {
    real_path: Box<[u8]>,
    filter: FilterProgress<'a>,
    ignore: Vec<bool>,
}

#[derive(PartialEq, Eq, Hash)]
enum FilterProgress<'a> {
    /// Every path below the directory passes.
    Matched,
    /// The longest start of a filter that the path of the directory ends with.
    Started(&'a [u8]),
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
    pub(crate) fn init(
        transpiler: &'a Transpiler,
        initial_results_capacity: usize,
    ) -> Result<Scanner<'a>, AllocError> {
        let results = Vec::with_capacity(initial_results_capacity);
        Ok(Scanner {
            exclusion_names: &[],
            filter_names: &[],
            path_ignore_patterns: &[],
            dirs_to_scan: Fifo::new(),
            options: &transpiler.options,
            test_files: results,
            has_iterated: false,
            search_count: 0,
            current_dir: None,
            dirs_behind_links: BTreeSet::new(),
            is_behind_link: false,
            scanned_behind_links: HashMap::default(),
        })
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

    /// Take the list of test files out of this scanner. Caller owns the returned
    /// allocation.
    pub(crate) fn take_found_test_files(&mut self) -> Result<Box<[Interned]>, AllocError> {
        Ok(core::mem::take(&mut self.test_files).into_boxed_slice())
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
                    self.test_files.push(rel_path);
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

        // you typed "." and we already scanned it
        if !self.has_iterated {
            if let EntriesOption::Entries(entries) = root {
                // Collect first so `self.next(…)` doesn't overlap the
                // `entries.data` borrow.
                // this branch is taken when the resolver already has
                // `path` cached (e.g. `run_env_loader`/`read_dir_info` read the
                // cwd before the scanner runs), so `read_directory_with_iterator`
                // returned the cached `EntryMap` without invoking `iterator.next`.
                // Hash-map iteration order is not stable. Sort by (lowercased)
                // base name so test-file discovery order is deterministic —
                // regression/issue/26851 relies on `a_*.test` running before
                // `b_*.test` under `--bail`.
                let mut entries: Vec<&fs::Entry> = entries.data.values().copied().collect();
                index_sort::sort_slice_by(&mut entries, |a, b| {
                    a.base_lowercase().cmp(b.base_lowercase())
                });
                for entry in entries {
                    self.next(entry);
                }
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

        self.is_behind_link = true;
        while let Some((_, path)) = self.dirs_behind_links.pop_first() {
            if let Ok(dir) = open_dir(Fd::cwd(), &path)
                && !self.was_scanned_behind_link(&dir, &path)?
            {
                self.scan_dir(dir, &path)?;
            }
        }
        self.is_behind_link = false;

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

    /// Links can lead to one directory by any number of paths, or in a circle.
    fn was_scanned_behind_link(&mut self, dir: &Dir, path: &[u8]) -> Result<bool, AllocError> {
        let mut buf = bun_paths::path_buffer_pool::get();
        let Ok(real_path) = bun_sys::get_fd_path(dir.fd, &mut buf) else {
            return Ok(false);
        };
        let mut relative = Path::relative(self.top_level_dir(), path);
        relative.push_trailing_sep();
        let scanned = self.scanned_behind_links.get_or_put(ScannedDir {
            real_path: (&*real_path).into(),
            filter: self.filter_progress(&relative),
            ignore: self.ignore_progress(&relative),
        })?;
        Ok(scanned.found_existing)
    }

    fn filter_progress(&self, dir: &[u8]) -> FilterProgress<'a> {
        if self.does_path_match_filter(dir) {
            return FilterProgress::Matched;
        }

        let mut started: &[u8] = b"";
        for filter in self.filter_names {
            if let Some(len) = (started.len() + 1..filter.len())
                .rev()
                .find(|&len| dir.ends_with(&filter[..len]))
            {
                started = &filter[..len];
            }
        }
        FilterProgress::Started(started)
    }

    /// Whether the start of each pattern, up to each of its `/`, matches `dir`.
    fn ignore_progress(&self, dir: &[u8]) -> Vec<bool> {
        let mut matches = Vec::new();
        for pattern in self.path_ignore_patterns {
            let mut start = Vec::new();
            for part in pattern.pattern().split_inclusive(|&byte| byte == b'/') {
                start.extend_from_slice(part);
                matches.push(bun_glob::r#match(&start, dir).matches());
                // The `/` can be between braces.
                start.push(b'}');
                matches.push(bun_glob::r#match(&start, dir).matches());
                start.pop();
            }
        }
        matches
    }

    /// `handle` stays owned by the caller; the resolver caches the listing but not the fd.
    #[optimize(size)]
    fn read_dir_with_name(
        &mut self,
        name: &[u8],
        handle: Option<Fd>,
    ) -> crate::Result<&'static EntriesOption> {
        self.fs()
            .fs
            .read_directory_with_iterator(name, handle, 0, false, self)
            .map_err(Into::into)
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

    pub(crate) fn does_absolute_path_match_filter(&self, name: &[u8]) -> bool {
        if self.filter_names.is_empty() {
            return true;
        }

        for filter_name in self.filter_names {
            if strings::starts_with(name, filter_name) {
                return true;
            }
        }

        false
    }

    pub(crate) fn does_path_match_filter(&self, name: &[u8]) -> bool {
        if self.filter_names.is_empty() {
            return true;
        }

        for filter_name in self.filter_names {
            if strings::index_of(name, filter_name).is_some() {
                return true;
            }
        }

        false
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
                if (!name.is_empty() && name[0] == b'.') || name == b"node_modules" {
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

                if self.is_behind_link || !entry.symlink(&self.fs().fs, false).is_empty() {
                    self.dirs_behind_links
                        .insert((dir_path.len(), dir_path.as_bytes().into()));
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
                if !entry.abs_path().is_empty() {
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

                let stored = match self.filename_store().append_slice(path) {
                    Ok(s) => s,
                    Err(_) => bun_core::out_of_memory(),
                };
                let abs_path = entry.abs_path_or_fill(|| Interned::from_static(stored));
                self.test_files.push(abs_path);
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
