// Portions of this file are derived from works under the MIT License:
//
// Copyright (c) 2023 Devon Govett
// Copyright (c) 2023 Stephen Gregoratto
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

use crate::matcher::{Dots, Shape};
use bun_collections::AutoBitSet;
use bun_core::Error;
use bun_core::UnwrapOrOom as _;
use bun_core::define_scoped_log;
use bun_core::env::IS_WINDOWS;
use bun_core::strings;
use bun_core::{ZBox, ZStr};
use bun_paths::{MAX_PATH_BYTES, Path};
use bun_sys::dir_iterator as DirIterator;
use bun_sys::{self as Syscall, Dir, E, Error as SysError, O, Result as Maybe, S, Stat};

// const Codepoint = u32;

define_scoped_log!(log, Glob, visible);

fn dummy_filter_false(_val: &[u8]) -> bool {
    false
}

/// Not every [`Accessor`] makes a syscall that says so, or lets the walk go on after it.
#[cold]
fn name_too_long(path: &[u8]) -> SysError {
    SysError::from_code(E::ENAMETOOLONG, Syscall::Tag::open).with_path(path)
}

#[cfg(windows)]
pub(crate) fn statat_windows(fd: Syscall::Fd, path: &ZStr) -> Maybe<Stat> {
    let dir = Syscall::get_fd_path_owned(fd)?;
    Syscall::stat(&bun_paths::Path::join(&[&dir, path]))
}

// ─────────────────────────────────────────────────────────────────────────────
// Accessor trait
// ─────────────────────────────────────────────────────────────────────────────

pub trait Accessor {
    /// True when the dir iterator's `kind` is resolved through symlinks (a
    /// symlinked directory is reported as `Directory`, never `SymLink`), so the
    /// Directory descent arm must run the followed-link ancestor check itself.
    const ENTRY_KIND_FOLLOWS_SYMLINKS: bool = true;
    /// An open directory. Dropping it closes it.
    type Handle;
    type DirIter: AccessorDirIter<Handle = Self::Handle>;

    fn open(path: &ZStr) -> Result<Maybe<Self::Handle>, Error>;
    fn openat(handle: &Self::Handle, path: &ZStr) -> Result<Maybe<Self::Handle>, Error>;
    fn statat(handle: &Self::Handle, path: &ZStr) -> Maybe<Stat>;
    /// Like statat but does not follow symlinks.
    fn lstatat(handle: &Self::Handle, path: &ZStr) -> Maybe<Stat>;
}

pub trait AccessorDirIter {
    type Handle;
    fn next(&mut self) -> Maybe<Option<AccessorDirEntry<'_>>>;
    /// `dir` stays open for as long as the iterator is used.
    fn iterate(dir: &Self::Handle) -> Self;
    #[cfg(windows)]
    fn set_name_filter(&mut self, _filter: Option<&[u16]>) {
        // default: no-op (only SyscallAccessor uses this)
    }
}

pub struct AccessorDirEntry<'a> {
    pub name: &'a [u8],
    pub kind: AccessorEntryKind<'a>,
}

pub enum AccessorEntryKind<'a> {
    File,
    Directory {
        /// For accessors with [`Accessor::ENTRY_KIND_FOLLOWS_SYMLINKS`]: the
        /// already-resolved real path of the entry's target when the entry itself
        /// is a symlink to this directory. `None` for
        /// non-symlinks and for accessors that never resolve targets. Must come
        /// from data the accessor already holds — the walker uses it for the
        /// followed-link ancestor check without issuing any extra syscall.
        symlink_target: Option<&'a [u8]>,
    },
    SymLink,
    Unknown,
    /// A device, a pipe, a socket: never matched.
    Special,
}

impl From<bun_sys::FileKind> for AccessorEntryKind<'_> {
    #[inline]
    fn from(kind: bun_sys::FileKind) -> Self {
        use bun_sys::FileKind as K;
        match kind {
            K::File => Self::File,
            K::Directory => Self::Directory {
                symlink_target: None,
            },
            K::SymLink => Self::SymLink,
            K::Unknown => Self::Unknown,
            K::BlockDevice
            | K::CharacterDevice
            | K::NamedPipe
            | K::UnixDomainSocket
            | K::Whiteout
            | K::Door
            | K::EventPort => Self::Special,
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// SyscallAccessor
// ─────────────────────────────────────────────────────────────────────────────

pub struct SyscallAccessor;

pub struct SyscallDirIter {
    value: DirIterator::WrappedIterator,
}

impl AccessorDirIter for SyscallDirIter {
    type Handle = Dir;

    #[inline]
    fn next(&mut self) -> Maybe<Option<AccessorDirEntry<'_>>> {
        Ok(self.value.next()?.map(|entry| AccessorDirEntry {
            name: entry.name.slice_u8(),
            kind: entry.kind().into(),
        }))
    }

    #[inline]
    fn iterate(dir: &Dir) -> Self {
        SyscallDirIter {
            value: DirIterator::iterate(dir.fd()),
        }
    }

    #[cfg(windows)]
    #[inline]
    fn set_name_filter(&mut self, filter: Option<&[u16]>) {
        self.value.set_name_filter(filter);
    }
}

impl Accessor for SyscallAccessor {
    // readdir / lstat report symlinks as `SymLink`, so every symlinked
    // directory flows through the (already checked) Symlink work-item arm.
    const ENTRY_KIND_FOLLOWS_SYMLINKS: bool = false;
    type Handle = Dir;
    type DirIter = SyscallDirIter;

    fn open(path: &ZStr) -> Result<Maybe<Dir>, Error> {
        Ok(Syscall::open(path, O::DIRECTORY | O::RDONLY, 0).map(Dir::from_fd))
    }

    fn statat(handle: &Dir, path: &ZStr) -> Maybe<Stat> {
        #[cfg(windows)]
        {
            return statat_windows(handle.fd(), path);
        }
        #[cfg(not(windows))]
        Syscall::fstatat(handle.fd(), path)
    }

    /// Like statat but does not follow symlinks.
    fn lstatat(handle: &Dir, path: &ZStr) -> Maybe<Stat> {
        #[cfg(windows)]
        {
            return statat_windows(handle.fd(), path);
        }
        #[cfg(not(windows))]
        Syscall::lstatat(handle.fd(), path)
    }

    fn openat(handle: &Dir, path: &ZStr) -> Result<Maybe<Dir>, Error> {
        Ok(Syscall::openat(handle.fd(), path, O::DIRECTORY | O::RDONLY, 0).map(Dir::from_fd))
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// DirEntryAccessor
// ─────────────────────────────────────────────────────────────────────────────
// MOVED: `DirEntryAccessor` lives in `bun_resolver::dir_entry_accessor` —
// the full DirEntry cache (`DirEntry`, `EntryMap`, `read_directory`,
// `EntriesOption`) is owned by `bun_resolver` (higher-tier). Per PORTING.md
// §Dispatch this is the "low-tier owns the trait, high-tier owns the impl"
// case: the `Accessor` trait is exported here and `bun_resolver` provides
// `impl bun_glob::walk::Accessor for DirEntryAccessor`. Keeping it in
// `bun_glob` would create an upward dependency edge (bun_glob → bun_resolver).

// ─────────────────────────────────────────────────────────────────────────────
// GlobWalker_
// ─────────────────────────────────────────────────────────────────────────────

// `ignore_filter_fn` is lowered to a runtime fn-pointer field because Rust
// const-generic fn pointers are unstable.
//
// `MatchedPath` was `[]const u8` or `[:0]const u8` depending on `sentinel`.
// Without the arena, matched paths are heap-owned; we use `Box<[u8]>` and
// include a trailing NUL byte when `SENTINEL == true`.
pub type MatchedPath = Box<[u8]>;

type IgnoreFilterFn = fn(&[u8]) -> bool;

/// Set of active component indices during traversal. At `**/X`
/// boundaries the walker needs to both advance past X and keep the
/// outer `**` alive; rather than visiting the directory twice, both
/// states are tracked in one set and evaluated in a single readdir.
///
/// Uses AutoBitSet (inline up to 127 bits, heap-backed beyond) so any
/// component count works.
pub type ComponentSet = AutoBitSet;

#[derive(Clone, Copy, Default)]
pub struct Options {
    pub dot: bool,
    pub absolute: bool,
    pub follow_symlinks: bool,
    pub error_on_broken_symlinks: bool,
    pub only_files: bool,
}

/// What `**` does at a link to a directory, with `follow_symlinks`.
#[derive(Clone, Copy)]
pub enum Globstar {
    FollowsSymlinks,
    /// As in esbuild: linked packages have exponentially many paths. Unlike there, any other
    /// component still follows a link, since it can only match one.
    StopsAtSymlinks,
}

pub struct GlobWalker<A: Accessor, const SENTINEL: bool> {
    // PERF: per-walk allocations (paths, workbuf, matchedPaths) use the
    // global allocator; an arena could bulk-free them — profile if hot.
    /// not owned by this struct
    pub(crate) pattern: Box<[u8]>,

    pub(crate) end_byte_of_basename_excluding_special_syntax: u32,
    pub(crate) basename_excluding_special_syntax_component_idx: usize,

    pub(crate) pattern_components: Vec<Component>,
    /// `Shape::of` each component's pattern, so matching an entry doesn't parse the groups again.
    component_shapes: Vec<Shape>,
    pub matched_paths: MatchedMap,

    pub(crate) dot: bool,
    pub(crate) absolute: bool,

    pub(crate) cwd: Box<[u8]>,
    /// From `bind_root`: the absolute path that the walk opens in place of `cwd`. Errors still show `cwd`.
    bound_root: Option<ZBox>,
    pub(crate) follow_symlinks: bool,
    pub globstar: Globstar,
    /// Without `follow_symlinks`: a link that a component other than `**` matches is followed, not only one that is named.
    follow_matched_symlinks: bool,
    pub(crate) error_on_broken_symlinks: bool,
    pub(crate) only_files: bool,

    // iteration state
    pub(crate) workbuf: Vec<WorkItem<A>>,

    followed_links: Vec<FollowedLink>,

    is_ignored: IgnoreFilterFn,

    _accessor: core::marker::PhantomData<A>,
}

/// Array hashmap used as a set (values are the keys)
/// to store matched paths and prevent duplicates
///
/// All matched paths are UTF-8 (DirIterator converts them on windows)
///
/// Multiple patterns are not supported so right now this is
/// only possible when running a pattern like:
///
/// `foo/**/*`
///
/// Use `.keys()` to get the matched paths
// `to_js_array` lives in a `*_jsc` crate
// (per PORTING.md §Strings, `.toJS` is only callable there), so the JS-array
// fast path moves up-tier anyway and there's no win keeping `BunString` keys
// here. Use `StringArrayHashMap<()>` (boxed `[u8]` keys); the JSC consumer
// rebuilds `BunString`s from `.keys()`. Default hashing includes the trailing
// NUL when `SENTINEL == true`. For keys produced by `join` (the
// `prepare_matched_path` path) probe and stored key both carry the NUL, so
// dedupe is exact there. The symlink path is the exception:
// `prepare_matched_path_symlink` probes with `ZStr::as_bytes()` (NUL-less)
// while its stored keys come from `dupe_z` (NUL included), so in SENTINEL
// mode symlink-match probes never hit and symlink dedupe silently misses —
// a known quirk deliberately left as-is.
type MatchedMap = bun_collections::StringArrayHashMap<()>;

/// The glob walker references the .directory.path so its not safe to
/// copy/move this
pub enum IterState<A: Accessor> {
    /// Pops the next item off the work stack
    GetNext,

    /// Currently iterating over a directory
    Directory(Directory<A>),

    /// Two particular cases where this is used:
    ///
    /// 1. A pattern with no special glob syntax was supplied, for example: `/Users/zackradisic/foo/bar`
    ///
    ///    In that case, the mere existence of the file/dir counts as a match, so we can eschew directory
    ///    iterating and walking for a simple stat call to the path.
    ///
    /// 2. Pattern ending in literal optimization
    ///
    ///    With a pattern like: `packages/**/package.json`, once the iteration component index reaches
    ///    the final component, which is a literal string ("package.json"), we can similarly make a
    ///    single stat call to complete the pattern.
    Matched(MatchedPath),
}

pub struct Directory<A: Accessor> {
    /// `None` is the iterator's `cwd_fd`.
    pub(crate) fd: Option<A::Handle>,
    pub(crate) iter: A::DirIter,
    pub(crate) path: Path,

    /// Active component indices. Multiple indices mean one readdir
    /// evaluates all of them instead of revisiting the directory.
    pub(crate) active: ComponentSet,
}

// ─────────────────────────────────────────────────────────────────────────────
// Iterator
// ─────────────────────────────────────────────────────────────────────────────

pub struct Iterator<'a, A: Accessor, const SENTINEL: bool> {
    pub(crate) walker: &'a mut GlobWalker<A, SENTINEL>,
    pub(crate) iter_state: IterState<A>,
    /// `init` opens it unless there is nothing to walk.
    pub(crate) cwd_fd: Option<A::Handle>,

    #[cfg(windows)]
    pub(crate) nt_filter_buf: [u16; 256],
}

impl<'a, A: Accessor, const SENTINEL: bool> Iterator<'a, A, SENTINEL> {
    pub fn new(walker: &'a mut GlobWalker<A, SENTINEL>) -> Self {
        Self {
            walker,
            iter_state: IterState::GetNext,
            cwd_fd: None,
            #[cfg(windows)]
            nt_filter_buf: [0; 256],
        }
    }

    pub fn init(&mut self) -> Result<Maybe<()>, Error> {
        log!(
            "Iterator init pattern={}",
            bstr::BStr::new(&self.walker.pattern)
        );
        let mut was_absolute = false;
        let root_work_item: WorkItem<A> = 'brk: {
            if !bun_paths::is_absolute(&self.walker.pattern) {
                break 'brk WorkItem::new(
                    self.walker.cwd.clone(),
                    self.walker.single_set(0),
                    WorkItemKind::Directory,
                );
            }

            was_absolute = true;

            let mut path_without_special_syntax: &[u8] = &self.walker.pattern
                [0..self.walker.end_byte_of_basename_excluding_special_syntax as usize];
            let mut starting_component_idx =
                self.walker.basename_excluding_special_syntax_component_idx;

            if path_without_special_syntax.is_empty() {
                path_without_special_syntax = if !IS_WINDOWS {
                    b"/"
                } else {
                    bun_paths::root(&self.walker.cwd)
                };
            } else {
                // Skip the components associated with the literal path
                starting_component_idx += 1;

                // This means we got a pattern without any special glob syntax, for example:
                // `/Users/zackradisic/foo/bar`
                //
                // In that case we don't need to do any walking and can just open up the FS entry
                if starting_component_idx >= self.walker.pattern_components.len() {
                    // Matched-path payload must respect SENTINEL. The open()
                    // probe always needs a NUL — use a separate `ZBox` for it so
                    // SENTINEL=false matched paths don't carry a spurious 0x00.
                    let path = dupe_matched::<SENTINEL>(path_without_special_syntax);
                    let pathz = ZBox::from_bytes(path_without_special_syntax);
                    if let Err(e) = A::open(&pathz)?
                        && e.get_errno() != E::ENOTDIR
                    {
                        // Doesn't exist
                        if e.get_errno() == E::ENOENT {
                            self.iter_state = IterState::GetNext;
                            return Ok(Ok(()));
                        }
                        return Ok(Err(e.with_path(matched_as_slice::<SENTINEL>(&path))));
                    }
                    self.iter_state = IterState::Matched(path);
                    return Ok(Ok(()));
                }

                // In the above branch, if `starting_component_idx >= pattern_components.len` then
                // it should also mean that `end_byte_of_basename_excluding_special_syntax >= pattern.len`
                //
                // So if we see that `end_byte_of_basename_excluding_special_syntax < self.walker.pattern.len` we
                // miscalculated the values
                debug_assert!(
                    (self.walker.end_byte_of_basename_excluding_special_syntax as usize)
                        < self.walker.pattern.len()
                );
            }

            WorkItem::new(
                Box::from(path_without_special_syntax),
                self.walker.single_set(starting_component_idx),
                WorkItemKind::Directory,
            )
        };

        let root_path = &root_work_item.path;
        if root_path.len() >= MAX_PATH_BYTES {
            return Ok(Err(name_too_long(root_path)));
        }
        let opened = match self.walker.bound_root.take() {
            Some(bound) => match A::open(&bound)? {
                // A directory above the working directory that the process cannot search: `cwd` opens without going through it.
                Err(err) if err.get_errno() == E::EACCES => A::open(&Path::from(root_path))?,
                opened => opened,
            },
            None => A::open(&Path::from(root_path))?,
        };
        let cwd_fd = match opened {
            Err(err) => return Ok(Err(err.with_path(root_path))),
            Ok(fd) => fd,
        };

        self.cwd_fd = Some(cwd_fd);

        let trans = if was_absolute {
            self.transition_to_dir_iter_state::<false>(root_work_item)?
        } else {
            self.transition_to_dir_iter_state::<true>(root_work_item)?
        };
        if let Err(err) = trans {
            return Ok(Err(err));
        }

        Ok(Ok(()))
    }

    fn transition_to_dir_iter_state<const ROOT: bool>(
        &mut self,
        work_item: WorkItem<A>,
    ) -> Result<Maybe<()>, Error> {
        // For SENTINEL=true, `MatchedPath`-derived WorkItem paths carry a trailing
        // NUL in their `.len()`; the logical path drops it (see `work_item_logical_path`).
        let work_item_path: &[u8] = work_item_logical_path(&work_item.path);
        log!("transition => {}", bstr::BStr::new(work_item_path));
        // Build the Directory in a local and assign at the end (borrowck:
        // mutating `iter_state` in place would overlap the `self.walker` borrow).
        let mut dir_path = Path::new();
        if !ROOT || self.walker.absolute {
            if work_item_path.len() >= MAX_PATH_BYTES {
                return Ok(Err(name_too_long(work_item_path)));
            }
            dir_path.set(work_item_path);
        }

        let mut had_dot_dot = false;
        // Single-index sets (the initial WorkItem) may point to Dot/DotBack
        // or collapsible `**` runs. Multi-index sets only arise mid-traversal
        // after `**/X` boundaries and are already past any Dots.
        let active: ComponentSet = 'set: {
            if work_item.active.count() == 1
                && let Some(single) = work_item.active.find_first_set()
            {
                let norm = match self.walker.skip_special_components(single, &mut dir_path) {
                    Err(e) => {
                        return Ok(Err(e));
                    }
                    Ok(skipped) => {
                        had_dot_dot = skipped.had_dot_dot;
                        skipped.component_idx
                    }
                };
                if norm >= self.walker.pattern_components.len() {
                    self.iter_state = IterState::GetNext;
                    return Ok(Ok(()));
                }
                break 'set self.walker.single_set(norm);
            }
            // Multi-index sets are already normalized by eval_dir.
            work_item.active
        };

        let cwd_fd = self.cwd_fd.as_ref().expect("opened by init");
        let opened = match work_item.fd {
            None if !ROOT || had_dot_dot => match A::openat(cwd_fd, &dir_path)? {
                Err(err) => {
                    return Ok(Err(err.with_path(dir_path.as_bytes())));
                }
                Ok(fd) => Some(fd),
            },
            opened => opened,
        };
        let fd = opened.as_ref().unwrap_or(cwd_fd);

        // Literal-tail optimization: if the only active index is the last
        // component and it is a Literal, statat() instead of iterating.
        // Skip for multi-index masks since each index has different needs.
        if active.count() == 1
            && let Some(idx) = active.find_first_set()
        {
            if idx == self.walker.pattern_components.len().saturating_sub(1)
                && self.walker.pattern_components[idx].syntax_hint == SyntaxHint::Literal
            {
                let pathz = ZBox::from_bytes(
                    self.walker.pattern_components[idx].pattern_slice(&self.walker.pattern),
                );
                let stat_result: Stat = match A::statat(fd, &pathz) {
                    Err(e_) => {
                        let e: SysError = e_;
                        if e.get_errno() == E::ENOENT {
                            self.iter_state = IterState::GetNext;
                            return Ok(Ok(()));
                        }
                        let full_path = self.walker.join(dir_path.as_bytes(), pathz.as_bytes());
                        return Ok(Err(e.with_path(matched_as_slice::<SENTINEL>(&full_path))));
                    }
                    Ok(stat) => stat,
                };
                let mode = stat_result.st_mode as u32;
                let matches = (S::ISDIR(mode) && !self.walker.only_files)
                    || S::ISREG(mode)
                    || !self.walker.only_files;
                if matches {
                    if let Some(path) = self
                        .walker
                        .prepare_matched_path(pathz.as_bytes(), dir_path.as_bytes())
                    {
                        self.iter_state = IterState::Matched(path);
                    } else {
                        self.iter_state = IterState::GetNext;
                    }
                } else {
                    self.iter_state = IterState::GetNext;
                }
                return Ok(Ok(()));
            }
        }

        log!(
            "Transition(dirpath={}, active_count={})",
            bstr::BStr::new(dir_path.as_bytes()),
            active.count()
        );

        let iterator = A::DirIter::iterate(fd);
        #[cfg(windows)]
        let mut iterator = iterator;
        #[cfg(windows)]
        {
            // computeNtFilter operates on a single pattern component.
            // When multiple indices are active (e.g. after `**`), the
            // kernel filter could hide entries needed by other indices,
            // so skip it. The filter is purely an optimization;
            // matchPatternImpl still runs for correctness.
            let filter: Option<&[u16]> = if active.count() == 1
                && let Some(single) = active.find_first_set()
            {
                self.compute_nt_filter(single)
            } else {
                None
            };
            iterator.set_name_filter(filter);
        }

        self.iter_state = IterState::Directory(Directory {
            fd: opened,
            iter: iterator,
            path: dir_path,
            active,
        });

        Ok(Ok(()))
    }

    /// Compute an optional NtQueryDirectoryFile FileName filter for the current
    /// pattern component. The kernel filter is used purely as a pre-filter;
    /// matchPatternImpl still runs on every returned entry for correctness
    /// (case sensitivity, 8.3 aliases, etc). We only emit a filter when the
    /// NT match is guaranteed to be a superset of the glob match.
    #[cfg(windows)]
    fn compute_nt_filter(&mut self, component_idx: usize) -> Option<&[u16]> {
        let comp = &self.walker.pattern_components[component_idx];
        match comp.syntax_hint {
            // `*` and `**` match everything; a filter gains nothing and for `**`
            // would incorrectly hide subdirectories we need to recurse into.
            SyntaxHint::Single | SyntaxHint::Double | SyntaxHint::Dot | SyntaxHint::DotBack => {
                return None;
            }
            _ => {}
        }

        let slice = comp.pattern_slice(&self.walker.pattern);
        if slice.is_empty() || slice.len() > self.nt_filter_buf.len() {
            return None;
        }

        // Only `*` and literals are safe to lower. Reject anything NT cannot
        // express (`[` `{` `\` `!`, and `(` `|` for groups like `@(a|b)`) or where
        // NT semantics under-match glob
        // (`?` matches one UTF-16 code unit, glob matches one codepoint).
        // `<` `>` `"` are NT wildcards; treating them as literals would over-match,
        // but they are invalid in Windows filenames so such a pattern never matches
        // anyway.
        if strings::index_of_any(slice, b"?[{\\!<>\"(|").is_some() {
            return None;
        }

        let wide = strings::convert_utf8_to_utf16_in_buffer(&mut self.nt_filter_buf, slice);
        Some(wide)
    }

    /// Whether the walk followed a symlink to reach the directory that contains the latest match.
    pub fn followed_link(&self) -> bool {
        !self.walker.followed_links.is_empty()
    }

    pub fn next(&mut self) -> Result<Maybe<Option<MatchedPath>>, Error> {
        'outer: loop {
            // Note: reshaped for borrowck — take/replace iter_state where needed.
            match &mut self.iter_state {
                IterState::Matched(path) => {
                    let path = core::mem::take(path);
                    self.iter_state = IterState::GetNext;
                    return Ok(Ok(Some(path)));
                }
                IterState::GetNext => {
                    // Done
                    let Some(mut work_item) = self.walker.workbuf.pop() else {
                        return Ok(Ok(None));
                    };
                    // The workbuf is LIFO, so `followed_links_len` restores the
                    // exact followed-link ancestor chain of this work item.
                    self.walker
                        .followed_links
                        .truncate(work_item.followed_links_len);
                    if let Some(link) = work_item.followed_link.take() {
                        self.walker.followed_links.push(link);
                    }
                    match work_item.kind {
                        WorkItemKind::Directory => {
                            if let Err(err) =
                                self.transition_to_dir_iter_state::<false>(work_item)?
                            {
                                return Ok(Err(err));
                            }
                            continue;
                        }
                        WorkItemKind::Symlink { entry_start } => {
                            // For SENTINEL=true the joined symlink path carries a trailing
                            // NUL in `.len()`; drop it (see `work_item_logical_path`) so the
                            // NUL re-written at `[len]` below isn't left embedded in the path.
                            let work_item_path: &[u8] = work_item_logical_path(&work_item.path);
                            if work_item_path.len() >= MAX_PATH_BYTES {
                                return Ok(Err(name_too_long(work_item_path)));
                            }
                            let mut symlink_full_path = Path::from(work_item_path);
                            // Note: reshaped for borrowck — entry_name is a sub-slice
                            // of symlink_full_path; capture range and re-slice later.
                            let entry_start = entry_start as usize;

                            let active: ComponentSet = {
                                let walker = &*self.walker;
                                if work_item.active.count() == 1
                                    && let Some(single) = work_item.active.find_first_set()
                                {
                                    let norm = match walker
                                        .skip_special_components(single, &mut symlink_full_path)
                                    {
                                        Err(e) => return Ok(Err(e)),
                                        Ok(skipped) => skipped.component_idx,
                                    };
                                    if norm >= walker.pattern_components.len() {
                                        self.iter_state = IterState::GetNext;
                                        continue;
                                    }
                                    walker.single_set(norm)
                                } else {
                                    work_item.active
                                }
                            };

                            let symlink_full_path_z: &ZStr = &symlink_full_path;
                            let entry_name: &[u8] = &symlink_full_path_z[entry_start..];

                            self.iter_state = IterState::GetNext;
                            let cwd_fd = self.cwd_fd.as_ref().expect("opened by init");
                            let maybe_dir_fd: Option<A::Handle> =
                                match A::openat(cwd_fd, symlink_full_path_z)? {
                                    Err(err) => 'brk: {
                                        if err.get_errno() == E::ENOTDIR {
                                            break 'brk None;
                                        }
                                        if self.walker.error_on_broken_symlinks {
                                            return Ok(Err(
                                                err.with_path(symlink_full_path_z.as_bytes())
                                            ));
                                        }
                                        if !self.walker.only_files
                                            && self.walker.eval_file(&active, entry_name)
                                        {
                                            match self.walker.prepare_matched_path_symlink(
                                                symlink_full_path_z.as_bytes(),
                                            ) {
                                                Some(p) => return Ok(Ok(Some(p))),
                                                None => continue 'outer,
                                            }
                                        }
                                        continue 'outer;
                                    }
                                    Ok(fd) => Some(fd),
                                };

                            let Some(dir_fd) = maybe_dir_fd else {
                                // Symlink target is a file
                                if self.walker.eval_file(&active, entry_name) {
                                    match self.walker.prepare_matched_path_symlink(
                                        symlink_full_path_z.as_bytes(),
                                    ) {
                                        Some(p) => return Ok(Ok(Some(p))),
                                        None => continue,
                                    }
                                }
                                continue;
                            };

                            let active = match self.walker.globstar {
                                Globstar::StopsAtSymlinks
                                    if self.walker.is_symlink(symlink_full_path_z) =>
                                {
                                    self.walker.after_globstars(&active)
                                }
                                Globstar::StopsAtSymlinks | Globstar::FollowsSymlinks => active,
                            };
                            let DirMatch { child, add_dir } =
                                self.walker.eval_dir(&active, entry_name);
                            let mut followed_link: Option<FollowedLink> = None;
                            let descend = child.count() != 0
                                && if self.walker.followed_links.is_empty() {
                                    // No followed ancestor exists, so this descent
                                    // cannot be a cycle: defer identifying the target
                                    // (record its logical path) so the walk performs
                                    // no stat unless a nested followed link needs it.
                                    followed_link =
                                        Some(FollowedLink::Pending(symlink_full_path_z.to_zbox()));
                                    true
                                } else {
                                    match A::statat(&dir_fd, bun_core::zstr!(".")) {
                                        Ok(target) => {
                                            self.walker.resolve_pending_followed_links(cwd_fd);
                                            match self
                                                .walker
                                                .check_followed_link(FollowedLink::Target(target))
                                            {
                                                Some(link) => {
                                                    followed_link = Some(link);
                                                    true
                                                }
                                                None => false,
                                            }
                                        }
                                        Err(_) => true,
                                    }
                                };
                            if descend {
                                self.walker.push_work_item(
                                    WorkItem::new_with_fd(
                                        work_item.path,
                                        child,
                                        WorkItemKind::Directory,
                                        dir_fd,
                                    ),
                                    followed_link,
                                );
                            }

                            if add_dir && !self.walker.only_files {
                                match self
                                    .walker
                                    .prepare_matched_path_symlink(symlink_full_path_z.as_bytes())
                                {
                                    Some(p) => return Ok(Ok(Some(p))),
                                    None => continue,
                                }
                            }

                            continue;
                        }
                    }
                }
                IterState::Directory(dir) => {
                    let entry = match dir.iter.next() {
                        Err(err) => {
                            let err = err.with_path(&dir.path);
                            self.iter_state = IterState::GetNext;
                            return Ok(Err(err));
                        }
                        Ok(ent) => ent,
                    };
                    let Some(entry) = entry else {
                        self.iter_state = IterState::GetNext;
                        continue;
                    };
                    let entry_name = entry.name;
                    // A closure: an entry that does not match needs no bounds check.
                    let dir_path = || dir.path.as_bytes();
                    log!(
                        "dir: {} entry: {}",
                        bstr::BStr::new(dir_path()),
                        bstr::BStr::new(entry_name)
                    );

                    let active = dir.active.clone().unwrap_or_oom();
                    match entry.kind {
                        AccessorEntryKind::File => {
                            if self.walker.eval_file(&active, entry_name) {
                                match self.walker.prepare_matched_path(entry_name, dir_path()) {
                                    Some(prepared) => return Ok(Ok(Some(prepared))),
                                    None => continue,
                                }
                            }
                            continue;
                        }
                        AccessorEntryKind::Directory { symlink_target } => {
                            let DirMatch { child, add_dir } =
                                self.walker.eval_dir(&active, entry_name);
                            if child.count() != 0 {
                                let mut followed_link: Option<FollowedLink> = None;
                                if self
                                    .walker
                                    .should_descend_resolved_dir(symlink_target, &mut followed_link)
                                {
                                    let subdir_entry_name =
                                        self.walker.join(dir_path(), entry_name);
                                    self.walker.push_work_item(
                                        WorkItem::new(
                                            subdir_entry_name,
                                            child,
                                            WorkItemKind::Directory,
                                        ),
                                        followed_link,
                                    );
                                }
                            }
                            if add_dir && !self.walker.only_files {
                                match self.walker.prepare_matched_path(entry_name, dir_path()) {
                                    Some(prepared_path) => {
                                        return Ok(Ok(Some(prepared_path)));
                                    }
                                    None => continue,
                                }
                            }
                            continue;
                        }
                        AccessorEntryKind::SymLink => {
                            // Follow the link when follow_symlinks is enabled, or
                            // when the pattern names this segment literally. The
                            // followSymlinks option governs wildcard traversal,
                            // not explicitly-spelled path segments.
                            let follow_active: Option<ComponentSet> = if self.walker.follow_symlinks
                            {
                                self.walker
                                    .eval_impl(&active, entry_name)
                                    .then(|| active.clone().unwrap_or_oom())
                            } else {
                                let subset = self.walker.eval_literal_subset(&active, entry_name);
                                (subset.count() != 0).then_some(subset)
                            };

                            if let Some(follow_active) = follow_active {
                                self.walker.push_symlink_work_item(
                                    dir_path(),
                                    entry_name,
                                    follow_active,
                                );
                                continue;
                            }

                            if self.walker.only_files {
                                continue;
                            }

                            if self.walker.eval_file(&active, entry_name) {
                                match self.walker.prepare_matched_path(entry_name, dir_path()) {
                                    Some(prepared_path) => {
                                        return Ok(Ok(Some(prepared_path)));
                                    }
                                    None => continue,
                                }
                            }
                            continue;
                        }
                        AccessorEntryKind::Unknown => {
                            if !self.walker.eval_impl(&active, entry_name) {
                                continue;
                            }

                            let name_z = ZBox::from_bytes(entry_name);
                            let dir_fd = dir.fd.as_ref().or(self.cwd_fd.as_ref());
                            let stat_result = A::lstatat(dir_fd.expect("opened by init"), &name_z);
                            let real_kind = match stat_result {
                                Ok(st) => bun_sys::kind_from_mode(st.st_mode as bun_sys::Mode),
                                Err(_) => continue,
                            };

                            match real_kind {
                                bun_sys::FileKind::File => {
                                    if self.walker.eval_file(&active, entry_name) {
                                        match self
                                            .walker
                                            .prepare_matched_path(entry_name, dir_path())
                                        {
                                            Some(prepared) => {
                                                return Ok(Ok(Some(prepared)));
                                            }
                                            None => continue,
                                        }
                                    }
                                }
                                bun_sys::FileKind::Directory => {
                                    // `lstatat` never reports a symlinked directory as
                                    // `Directory`, so no followed-link check is needed here.
                                    let DirMatch { child, add_dir } =
                                        self.walker.eval_dir(&active, entry_name);
                                    if child.count() != 0 {
                                        let subdir_entry_name =
                                            self.walker.join(dir_path(), entry_name);
                                        self.walker.push_work_item(
                                            WorkItem::new(
                                                subdir_entry_name,
                                                child,
                                                WorkItemKind::Directory,
                                            ),
                                            None,
                                        );
                                    }
                                    if add_dir && !self.walker.only_files {
                                        match self
                                            .walker
                                            .prepare_matched_path(entry_name, dir_path())
                                        {
                                            Some(prepared_path) => {
                                                return Ok(Ok(Some(prepared_path)));
                                            }
                                            None => continue,
                                        }
                                    }
                                }
                                bun_sys::FileKind::SymLink => {
                                    let follow_active: Option<ComponentSet> =
                                        if self.walker.follow_symlinks {
                                            Some(active.clone().unwrap_or_oom())
                                        } else {
                                            let subset = self
                                                .walker
                                                .eval_literal_subset(&active, entry_name);
                                            (subset.count() != 0).then_some(subset)
                                        };
                                    if let Some(follow_active) = follow_active {
                                        self.walker.push_symlink_work_item(
                                            dir_path(),
                                            entry_name,
                                            follow_active,
                                        );
                                    } else if !self.walker.only_files {
                                        if self.walker.eval_file(&active, entry_name) {
                                            match self
                                                .walker
                                                .prepare_matched_path(entry_name, dir_path())
                                            {
                                                Some(prepared_path) => {
                                                    return Ok(Ok(Some(prepared_path)));
                                                }
                                                None => continue,
                                            }
                                        }
                                    }
                                }
                                _ => {}
                            }
                            continue;
                        }
                        AccessorEntryKind::Special => continue,
                    }
                }
            }
        }
    }
}

impl<'a, A: Accessor, const SENTINEL: bool> Drop for Iterator<'a, A, SENTINEL> {
    fn drop(&mut self) {
        // The walker outlives the walk, and what is left to visit can hold a directory open.
        self.walker.workbuf.clear();
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// WorkItem
// ─────────────────────────────────────────────────────────────────────────────

/// Identity of a symlinked directory on the current work item's ancestor chain.
/// A walker only ever produces one variant (its accessor either stats followed
/// targets or caches their real paths), so the two never need to compare equal.
enum FollowedLink {
    /// Followed target not yet identified: the NUL-terminated logical path the
    /// walker opened. Stat'd (once, in place) only if a nested followed link
    /// later needs the ancestor comparison, so a followed link with no
    /// followed-link descendant costs no extra syscall.
    Pending(ZBox),
    /// `(st_dev, st_ino)` of the followed target (Symlink work-item arm).
    Target(Stat),
    /// Accessor-cached real path of the followed target
    /// ([`AccessorEntryKind::Directory`]).
    RealPath(Box<[u8]>),
}

impl FollowedLink {
    /// `Pending` entries are resolved to `Target` before any comparison; one
    /// that cannot be resolved never matches (the descent proceeds).
    fn same_target(&self, other: &FollowedLink) -> bool {
        match (self, other) {
            (Self::Target(a), Self::Target(b)) => a.st_dev == b.st_dev && a.st_ino == b.st_ino,
            (Self::RealPath(a), Self::RealPath(b)) => a == b,
            _ => false,
        }
    }
}

pub struct WorkItem<A: Accessor> {
    pub(crate) path: Box<[u8]>,
    /// Bitmask of active component indices.
    pub(crate) active: ComponentSet,
    pub(crate) kind: WorkItemKind,
    pub(crate) fd: Option<A::Handle>,
    /// `followed_links.len()` when this item was pushed: the length of its
    /// followed-link ancestor chain, restored by truncation when it is popped.
    followed_links_len: usize,
    /// The followed link this item descends into, pushed onto `followed_links`
    /// (after the truncation above) when it is popped.
    followed_link: Option<FollowedLink>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum WorkItemKind {
    Directory,
    Symlink {
        /// Where the link's own name starts in the path.
        entry_start: u32,
    },
}

impl<A: Accessor> WorkItem<A> {
    fn new(path: Box<[u8]>, active: ComponentSet, kind: WorkItemKind) -> Self {
        Self {
            path,
            active,
            kind,
            fd: None,
            followed_links_len: 0,
            followed_link: None,
        }
    }

    fn new_with_fd(
        path: Box<[u8]>,
        active: ComponentSet,
        kind: WorkItemKind,
        fd: A::Handle,
    ) -> Self {
        Self {
            fd: Some(fd),
            ..Self::new(path, active, kind)
        }
    }
}

struct Skipped {
    /// The component to go on at.
    component_idx: usize,
    had_dot_dot: bool,
}

struct DirMatch {
    /// The child's active set (union of all recursion targets).
    child: ComponentSet,
    /// Some index says the directory itself is a match.
    add_dir: bool,
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

/// A component is each part of a glob pattern, separated by directory
/// separator:
/// `src/**/*.ts` -> `src`, `**`, `*.ts`
#[derive(Clone, Copy)]
pub struct Component {
    pub(crate) start: u32,
    pub(crate) len: u32,
    /// Position in `pattern_components`.
    index: u32,

    pub(crate) syntax_hint: SyntaxHint,
    pub(crate) trailing_sep: bool,
}

impl Default for Component {
    fn default() -> Self {
        Self {
            start: 0,
            len: 0,
            index: 0,
            syntax_hint: SyntaxHint::None,
            trailing_sep: false,
        }
    }
}

impl Component {
    pub(crate) fn pattern_slice<'a>(&self, pattern: &'a [u8]) -> &'a [u8] {
        let end = (self.start + self.len - u32::from(self.trailing_sep)) as usize;
        &pattern[self.start as usize..end]
    }
}

#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
pub enum SyntaxHint {
    None,
    Single,
    Double,
    /// Uses special fast-path matching for components like: `*.ts`
    WildcardFilepath,
    /// Uses special fast-patch matching for literal components e.g.
    /// "node_modules", becomes memcmp
    Literal,
    /// ./fixtures/*.ts
    /// ^
    Dot,
    /// ../
    DotBack,
}

impl SyntaxHint {
    fn is_special_syntax(self) -> bool {
        !matches!(self, SyntaxHint::Literal)
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// GlobWalker impl
// ─────────────────────────────────────────────────────────────────────────────

impl<A: Accessor, const SENTINEL: bool> GlobWalker<A, SENTINEL> {
    /// The arena parameter is dereferenced and copied if all allocations go well and nothing goes wrong
    // Note: out-param constructor reshaped to return Self.
    pub fn init(
        pattern: &[u8],
        options: Options,
        ignore_filter_fn: Option<IgnoreFilterFn>,
    ) -> Self {
        // `bun_paths::fs::FileSystem` (singleton holds only the cwd string; the
        // DirEntry cache stays in `bun_resolver`).
        Self::init_with_cwd(
            pattern,
            bun_paths::fs::FileSystem::instance().top_level_dir(),
            options,
            ignore_filter_fn,
        )
    }

    pub(crate) fn debug_pattern_components(&self) {
        let pattern = &self.pattern;
        let components = &self.pattern_components;
        let ptr = std::ptr::from_ref(self) as usize;
        log!("GlobWalker(0x{:x}) components:", ptr);
        for cmp in components.iter() {
            match cmp.syntax_hint {
                SyntaxHint::Single => log!("  *"),
                SyntaxHint::Double => log!("  **"),
                SyntaxHint::Dot => log!("  ."),
                SyntaxHint::DotBack => log!("  ../"),
                SyntaxHint::Literal | SyntaxHint::WildcardFilepath | SyntaxHint::None => log!(
                    "  hint={} component_str={}",
                    <&'static str>::from(cmp.syntax_hint),
                    bstr::BStr::new(cmp.pattern_slice(pattern))
                ),
            }
        }
    }

    /// `cwd` should be allocated with the arena
    /// The arena parameter is dereferenced and copied if all allocations go well and nothing goes wrong
    // Note: out-param constructor reshaped to return Self.
    pub fn init_with_cwd(
        pattern: &[u8],
        cwd: &[u8],
        options: Options,
        ignore_filter_fn: Option<IgnoreFilterFn>,
    ) -> Self {
        log!("initWithCwd(cwd={})", bstr::BStr::new(cwd));
        let mut this = Self {
            cwd: Box::from(cwd),
            bound_root: None,
            pattern: Box::from(pattern),
            dot: options.dot,
            absolute: options.absolute,
            follow_symlinks: options.follow_symlinks,
            error_on_broken_symlinks: options.error_on_broken_symlinks,
            only_files: options.only_files,
            basename_excluding_special_syntax_component_idx: 0,
            end_byte_of_basename_excluding_special_syntax: 0,
            pattern_components: Vec::new(),
            component_shapes: Vec::new(),
            matched_paths: MatchedMap::default(),
            workbuf: Vec::new(),
            globstar: Globstar::FollowsSymlinks,
            follow_matched_symlinks: false,
            followed_links: Vec::new(),
            is_ignored: ignore_filter_fn.unwrap_or(dummy_filter_false),
            _accessor: core::marker::PhantomData,
        };

        Self::build_pattern_components(
            &mut this.pattern_components,
            &this.pattern,
            &mut this.end_byte_of_basename_excluding_special_syntax,
            &mut this.basename_excluding_special_syntax_component_idx,
        );
        for (index, component) in this.pattern_components.iter_mut().enumerate() {
            component.index = index as u32;
            this.component_shapes
                .push(Shape::of(component.pattern_slice(&this.pattern)));
        }

        // copy arena after all allocations are successful

        if cfg!(debug_assertions) {
            this.debug_pattern_components();
        }

        this
    }

    /// For a walk that another thread starts: a `process.chdir()` can come before it opens a relative `cwd`.
    pub fn bind_root(&mut self) {
        if bun_paths::is_absolute(&self.pattern) || bun_paths::is_fully_qualified(&self.cwd) {
            return;
        }
        let mut buf = bun_paths::path_buffer_pool::get();
        // Without a path for the working directory, or with one too long to join, the walk opens `cwd` as it is.
        let Ok(working_directory) = Syscall::getcwd_z(&mut buf) else {
            return;
        };
        // `D:a` on Windows starts at the directory that drive `D:` has, which is known for the working directory's drive alone.
        let volume = bun_paths::volume(&self.cwd);
        if !volume.is_empty() && !volume.eq_ignore_ascii_case(bun_paths::volume(working_directory))
        {
            return;
        }
        // `resolve` takes a leading `..` out of the text. The working directory can be gone when the walk starts.
        let bound = Path::resolve(&[working_directory.as_bytes(), &self.cwd]);
        if bound.len() < MAX_PATH_BYTES {
            self.bound_root = Some(bound.to_zbox());
        }
    }

    pub fn walk(&mut self) -> Result<Maybe<()>, Error> {
        if self.pattern_components.is_empty() {
            return Ok(Ok(()));
        }

        let mut iter = Iterator::new(self);
        if let Err(err) = iter.init()? {
            return Ok(Err(err));
        }

        loop {
            let path = match iter.next()? {
                Err(err) => return Ok(Err(err)),
                Ok(matched_path) => matched_path,
            };
            let Some(path) = path else { break };
            log!("walker: matched path: {}", bstr::BStr::new(&path));
            // The paths are already put into self.matched_paths, which we use for the output,
            // so we don't need to do anything here
        }

        Ok(Ok(()))
    }

    fn collapse_dots(&self, idx: usize, dir_path: &mut Path) -> Maybe<Skipped> {
        let mut component_idx = idx;
        let mut had_dot_dot = false;
        while let Some(component) = self.pattern_components.get(component_idx) {
            let dots: &[u8] = match component.syntax_hint {
                SyntaxHint::Dot => b"/.",
                SyntaxHint::DotBack => {
                    had_dot_dot = true;
                    b"/.."
                }
                _ => break,
            };
            // On Windows `//.` starts a device path.
            let has_sep = self.absolute && bun_paths::has_trailing_sep(dir_path);
            let start = usize::from(dir_path.is_empty() || has_sep);
            dir_path.extend_from_slice(&dots[start..]);
            component_idx += 1;
        }

        if dir_path.len() >= MAX_PATH_BYTES {
            return Err(name_too_long(dir_path));
        }
        Ok(Skipped {
            component_idx,
            had_dot_dot,
        })
    }

    // NOTE you must check that the pattern at `idx` has `syntax_hint == .Double` first
    fn collapse_successive_double_wildcards(&self, idx: usize) -> usize {
        let mut component_idx = idx;
        // Collapse successive double wildcards
        while component_idx + 1 < self.pattern_components.len()
            && self.pattern_components[component_idx + 1].syntax_hint == SyntaxHint::Double
        {
            component_idx += 1;
        }
        component_idx
    }

    fn skip_special_components(&self, work_item_idx: usize, dir_path: &mut Path) -> Maybe<Skipped> {
        let hint_at = |idx: usize| Some(self.pattern_components.get(idx)?.syntax_hint);

        // Skip `.` and `..` while also appending them to `dir_path`
        let mut skipped = match hint_at(work_item_idx) {
            Some(SyntaxHint::Dot | SyntaxHint::DotBack) => {
                self.collapse_dots(work_item_idx, dir_path)?
            }
            _ => Skipped {
                component_idx: work_item_idx,
                had_dot_dot: false,
            },
        };

        // Skip to the last `**` if there is a chain of them
        if hint_at(skipped.component_idx) == Some(SyntaxHint::Double) {
            skipped.component_idx =
                self.collapse_successive_double_wildcards(skipped.component_idx);
        }

        Ok(skipped)
    }

    fn match_pattern_dir(
        &self,
        pattern: &Component,
        next_pattern: Option<&Component>,
        entry_name: &[u8],
        component_idx: usize,
        add: &mut bool,
    ) -> Option<usize> {
        if (self.is_ignored)(entry_name) {
            return None;
        }

        let hidden = !self.dot && Self::starts_with_dot(entry_name);

        // Handle double wildcard `**`, this could possibly
        // propagate the `**` to the directory's children
        if pattern.syntax_hint == SyntaxHint::Double {
            // Stop the double wildcard if it matches the pattern afer it
            // Example: src/**/*.js
            // - Matches: src/bun.js/
            //            src/bun.js/foo/bar/baz.js
            if let Some(next_pattern) = next_pattern
                && self.match_pattern_impl(next_pattern, entry_name)
            {
                // But if the next pattern is the last
                // component, it should match and propagate the
                // double wildcard recursion to the directory's
                // children
                if component_idx + 1 == self.pattern_components.len() - 1 {
                    *add = true;
                    // Matched via the explicit next segment; don't keep the
                    // wildcard recursion alive through a hidden directory.
                    if hidden {
                        return None;
                    }
                    return Some(0);
                }

                // In the normal case skip over the next pattern
                // since we matched it, example:
                // BEFORE: src/**/node_modules/**/*.js
                //              ^
                //  AFTER: src/**/node_modules/**/*.js
                //                             ^
                return Some(2);
            }

            // `**` on its own does not match dotfiles without `dot: true`.
            if hidden {
                return None;
            }

            if next_pattern.is_none() {
                *add = true;
            }

            return Some(0);
        }

        // For non-`**` components the dot check lives in match_pattern_impl,
        // which lets patterns that explicitly start with `.` through.
        let matches = self.match_pattern_impl(pattern, entry_name);
        if matches {
            if next_pattern.is_none() {
                *add = true;
                return None;
            }
            return Some(1);
        }

        None
    }

    /// A file can only match if:
    /// a) it matches against the last pattern, or
    /// b) it matches the next pattern, provided the current
    ///    pattern is a double wildcard and the next pattern is
    ///    not a double wildcard
    ///
    /// Examples:
    /// a -> `src/foo/index.ts` matches
    /// b -> `src/**/*.ts` (on 2nd pattern) matches
    fn match_pattern_file(
        &self,
        entry_name: &[u8],
        component_idx: usize,
        pattern: &Component,
        next_pattern: Option<&Component>,
    ) -> bool {
        if pattern.trailing_sep {
            return false;
        }

        // Handle case b)
        if let Some(next_pattern) = next_pattern {
            return pattern.syntax_hint == SyntaxHint::Double
                && component_idx + 1 == self.pattern_components.len().saturating_sub(1)
                && next_pattern.syntax_hint != SyntaxHint::Double
                && self.match_pattern_impl(next_pattern, entry_name);
        }

        // Handle case a)
        self.match_pattern_impl(pattern, entry_name)
    }

    fn match_pattern_impl(&self, pattern_component: &Component, filepath: &[u8]) -> bool {
        log!("matchPatternImpl: {}", bstr::BStr::new(filepath));
        // A pattern segment that itself starts with a literal `.` opts into
        // matching dotfiles for that segment, regardless of the `dot` flag.
        if !self.dot
            && Self::starts_with_dot(filepath)
            && !Self::starts_with_dot(pattern_component.pattern_slice(&self.pattern))
        {
            return false;
        }
        if (self.is_ignored)(filepath) {
            return false;
        }

        match pattern_component.syntax_hint {
            SyntaxHint::Double | SyntaxHint::Single => true,
            SyntaxHint::WildcardFilepath => {
                match_wildcard_filepath(pattern_component.pattern_slice(&self.pattern), filepath)
            }
            SyntaxHint::Literal => {
                match_wildcard_literal(pattern_component.pattern_slice(&self.pattern), filepath)
            }
            _ => self.match_pattern_slow(pattern_component, filepath),
        }
    }

    fn match_pattern_slow(&self, pattern_component: &Component, filepath: &[u8]) -> bool {
        crate::matcher::match_prepared::<{ cfg!(windows) }>(
            pattern_component.pattern_slice(&self.pattern),
            &self.component_shapes[pattern_component.index as usize],
            filepath,
            Dots::Match,
        )
        .matches()
    }

    /// Create an empty ComponentSet sized for this pattern.
    fn make_set(&self) -> ComponentSet {
        ComponentSet::init_empty(self.pattern_components.len()).unwrap_or_oom()
    }

    fn single_set(&self, idx: usize) -> ComponentSet {
        let mut s = self.make_set();
        s.set(idx);
        s
    }

    /// Evaluate a directory entry against all active component indices.
    fn eval_dir(&self, active: &ComponentSet, entry_name: &[u8]) -> DirMatch {
        let mut child = self.make_set();
        let mut add_dir = false;
        let comps = &self.pattern_components;
        let hidden = !self.dot && Self::starts_with_dot(entry_name);
        let mut it = active.iterator::<true, true>();
        while let Some(idx) = it.next() {
            let pattern = &comps[idx];
            let next_pattern = comps.get(idx + 1);
            let mut add_this = false;
            if let Some(bump) =
                self.match_pattern_dir(pattern, next_pattern, entry_name, idx, &mut add_this)
            {
                child.set(self.normalize_idx(idx + bump));
                // At `**/X` boundaries, keep the outer `**` alive unless
                // idx+2 is itself `**` (whose recursion already covers it, if it follows a link named X)
                // or the entry is hidden (a `**` must not traverse dotdirs).
                if bump == 2
                    && !hidden
                    && (comps[idx + 2].syntax_hint != SyntaxHint::Double
                        || matches!(self.globstar, Globstar::StopsAtSymlinks))
                {
                    child.set(idx);
                }
            }
            add_dir |= add_this;
        }
        DirMatch { child, add_dir }
    }

    fn eval_file(&self, active: &ComponentSet, entry_name: &[u8]) -> bool {
        let comps = &self.pattern_components;
        let mut it = active.iterator::<true, true>();
        while let Some(idx) = it.next() {
            let pattern = &comps[idx];
            let next_pattern = comps.get(idx + 1);
            if self.match_pattern_file(entry_name, idx, pattern, next_pattern) {
                return true;
            }
        }
        false
    }

    fn eval_impl(&self, active: &ComponentSet, entry_name: &[u8]) -> bool {
        let comps = &self.pattern_components;
        let mut it = active.iterator::<true, true>();
        while let Some(idx) = it.next() {
            let comp = &comps[idx];
            if self.match_pattern_impl(comp, entry_name) {
                return true;
            }
            // Mirror match_pattern_dir's `**/X` peek so the SymLink/Unknown
            // pre-filter doesn't drop entries eval_dir would accept.
            if comp.syntax_hint == SyntaxHint::Double
                && idx + 1 < comps.len()
                && self.match_pattern_impl(&comps[idx + 1], entry_name)
            {
                return true;
            }
        }
        false
    }

    /// Subset of `active` whose components are non-wildcard literals that
    /// match `entry_name`. Used to descend into a symlinked directory that the
    /// pattern names explicitly even when `follow_symlinks` is off.
    fn eval_literal_subset(&self, active: &ComponentSet, entry_name: &[u8]) -> ComponentSet {
        let mut subset = self.make_set();
        let mut it = active.iterator::<true, true>();
        while let Some(idx) = it.next() {
            let comp = &self.pattern_components[idx];
            let may_follow = match comp.syntax_hint {
                SyntaxHint::Literal => true,
                SyntaxHint::Double => false,
                _ => self.follow_matched_symlinks,
            };
            if may_follow && self.match_pattern_impl(comp, entry_name) {
                subset.set(idx);
            }
        }
        subset
    }

    /// Windows lists every reparse point as a link, a OneDrive folder too, and `A::lstatat` follows links there.
    fn is_symlink(&self, path: &[u8]) -> bool {
        Syscall::lstat(&Path::resolve(&[&self.cwd, path]))
            .is_ok_and(|it| S::ISLNK(it.st_mode as u32))
    }

    /// `active` when each `**` in it matches nothing more.
    fn after_globstars(&self, active: &ComponentSet) -> ComponentSet {
        let comps = &self.pattern_components;
        let mut rest = self.make_set();
        let mut it = active.iterator::<true, true>();
        while let Some(idx) = it.next() {
            if let Some(next) =
                (idx..comps.len()).find(|&i| comps[i].syntax_hint != SyntaxHint::Double)
            {
                rest.set(next);
            }
        }
        rest
    }

    /// As npm's workspaces: `packages/*` has a member that is a link, `packages/**` does not go through one.
    pub fn follow_matched_symlinks(&mut self) {
        self.follow_matched_symlinks = true;
    }

    #[inline]
    fn normalize_idx(&self, idx: usize) -> usize {
        if idx < self.pattern_components.len()
            && self.pattern_components[idx].syntax_hint == SyntaxHint::Double
        {
            return self.collapse_successive_double_wildcards(idx);
        }
        idx
    }

    fn prepare_matched_path_symlink(&mut self, symlink_full_path: &[u8]) -> Option<MatchedPath> {
        // PERF: two lookups here (contains_key + insert); profile if hot.
        if self.matched_paths.contains_key(symlink_full_path) {
            log!(
                "(dupe) prepared match: {}",
                bstr::BStr::new(symlink_full_path)
            );
            return None;
        }
        if !SENTINEL {
            let slice: Box<[u8]> = Box::from(symlink_full_path);
            self.matched_paths.insert(&slice, ());
            return Some(slice);
        }
        let slicez = dupe_z(symlink_full_path);
        self.matched_paths.insert(&slicez, ());
        Some(slicez)
    }

    fn prepare_matched_path(&mut self, entry_name: &[u8], dir_name: &[u8]) -> Option<MatchedPath> {
        let name_matched_path = self.join(dir_name, entry_name);
        if self.matched_paths.insert(&name_matched_path, ()).is_some() {
            log!(
                "(dupe) prepared match: {}",
                bstr::BStr::new(&name_matched_path)
            );
            return None;
        }
        // if SENTINEL { return name[0..name.len()-1 :0]; }
        log!("prepared match: {}", bstr::BStr::new(&name_matched_path));
        Some(name_matched_path)
    }

    #[inline]
    fn join(&self, dir: &[u8], name: &[u8]) -> Box<[u8]> {
        if self.absolute {
            return dupe_matched::<SENTINEL>(&bun_paths::Path::join(&[dir, name]));
        }
        // Both stay as the pattern spells them: `name` can be `.`.
        let mut path = bun_paths::Path::from(dir);
        if !name.is_empty() {
            path.push_trailing_sep();
            path.extend_from_slice(name);
        }
        dupe_matched::<SENTINEL>(&path)
    }

    fn push_symlink_work_item(&mut self, dir_path: &[u8], entry_name: &[u8], active: ComponentSet) {
        let subdir_entry_name = self.join(dir_path, entry_name);
        let joined = work_item_logical_path(&subdir_entry_name);
        let entry_start: u32 =
            u32::try_from(joined.len() - bun_paths::basename(joined).len()).unwrap();
        self.push_work_item(
            WorkItem::new(
                subdir_entry_name,
                active,
                WorkItemKind::Symlink { entry_start },
            ),
            None,
        );
    }

    /// Single push site: snapshots the followed-link ancestor chain (and the
    /// link `item` itself descends into) so the pop site can restore it.
    fn push_work_item(&mut self, mut item: WorkItem<A>, followed_link: Option<FollowedLink>) {
        item.followed_links_len = self.followed_links.len();
        item.followed_link = followed_link;
        self.workbuf.push(item);
    }

    /// Identify `Pending` ancestors in place (each is stat'd at most once) so
    /// the chain can be compared by `(st_dev, st_ino)`. Only called when a
    /// nested followed link actually needs the comparison.
    fn resolve_pending_followed_links(&mut self, cwd_fd: &A::Handle) {
        for link in &mut self.followed_links {
            if let FollowedLink::Pending(path) = link {
                if let Ok(target) = A::statat(cwd_fd, path) {
                    *link = FollowedLink::Target(target);
                }
            }
        }
    }

    /// `followed_links` holds exactly the ancestor chain of the work item
    /// being processed, so a match means descending re-enters it.
    fn is_followed_link_cycle(&self, target: &FollowedLink) -> bool {
        self.followed_links
            .iter()
            .any(|followed| followed.same_target(target))
    }

    /// Returns the record to attach to the descent's work item, or `None` when
    /// `target` is already on the followed-link ancestor chain (a cycle).
    fn check_followed_link(&self, target: FollowedLink) -> Option<FollowedLink> {
        if self.is_followed_link_cycle(&target) {
            return None;
        }
        Some(target)
    }

    /// Accessors with [`Accessor::ENTRY_KIND_FOLLOWS_SYMLINKS`] report a
    /// symlinked directory as `Directory`, so it never reaches the Symlink
    /// work-item arm's ancestor check; run the same check here on the
    /// accessor's already-resolved target (no extra syscall).
    fn should_descend_resolved_dir(
        &self,
        entry_symlink_target: Option<&[u8]>,
        followed_link: &mut Option<FollowedLink>,
    ) -> bool {
        if !A::ENTRY_KIND_FOLLOWS_SYMLINKS {
            return true;
        }
        let Some(target) = entry_symlink_target else {
            return true;
        };
        match self.check_followed_link(FollowedLink::RealPath(Box::from(target))) {
            Some(link) => {
                *followed_link = Some(link);
                true
            }
            None => false,
        }
    }

    #[inline]
    fn starts_with_dot(filepath: &[u8]) -> bool {
        filepath.first() == Some(&b'.')
    }

    const SYNTAX_TOKENS: &'static [u8] = b"*[{?!";

    fn check_special_syntax(pattern: &[u8]) -> bool {
        strings::index_of_any(pattern, Self::SYNTAX_TOKENS).is_some()
            || crate::has_extglob_prefix(pattern)
    }

    fn make_component(pattern: &[u8], start_byte: u32, end_byte: u32) -> Option<Component> {
        let mut component = Component {
            start: start_byte,
            len: end_byte - start_byte,
            ..Default::default()
        };
        if component.len == 0 {
            return None;
        }

        'out: {
            let comp_slice =
                &pattern[component.start as usize..(component.start + component.len) as usize];
            if comp_slice == b"." {
                component.syntax_hint = SyntaxHint::Dot;
                break 'out;
            }
            if comp_slice == b".." {
                component.syntax_hint = SyntaxHint::DotBack;
                break 'out;
            }

            if !Self::check_special_syntax(comp_slice) {
                component.syntax_hint = SyntaxHint::Literal;
                break 'out;
            }

            match component.len {
                1 => {
                    if pattern[component.start as usize] == b'*' {
                        component.syntax_hint = SyntaxHint::Single;
                    }
                    break 'out;
                }
                2 => {
                    if pattern[component.start as usize] == b'*'
                        && pattern[(component.start + 1) as usize] == b'*'
                    {
                        component.syntax_hint = SyntaxHint::Double;
                        break 'out;
                    }
                }
                _ => {}
            }

            'out_of_check_wildcard_filepath: {
                if component.len > 1
                    && pattern[component.start as usize] == b'*'
                    && pattern[(component.start + 1) as usize] == b'.'
                    && ((component.start + 2) as usize) < pattern.len()
                {
                    for &c in &pattern[(component.start + 2) as usize..] {
                        match c {
                            // The fast path checks that path[1..] == pattern[1..],
                            // this will obviously not work if additional
                            // glob syntax is present in the pattern, so we
                            // must not apply this optimization if we see
                            // special glob syntax.
                            //
                            // This is not a complete check, there can be
                            // false negatives, but that's okay, it just
                            // means we don't apply the optimization.
                            //
                            // We also don't need to look for the `!` token,
                            // because that only applies negation if at the
                            // beginning of the string.
                            b'[' | b'{' | b'?' | b'*' | b'(' => {
                                break 'out_of_check_wildcard_filepath;
                            }
                            _ => {}
                        }
                    }
                    component.syntax_hint = SyntaxHint::WildcardFilepath;
                    break 'out;
                }
            }
        }

        let last_idx = (component.start + component.len).saturating_sub(1) as usize;
        if pattern[last_idx] == b'/' {
            component.trailing_sep = true;
        } else {
            #[cfg(windows)]
            {
                component.trailing_sep = pattern[last_idx] == b'\\';
            }
        }

        Some(component)
    }

    fn build_pattern_components(
        pattern_components: &mut Vec<Component>,
        pattern: &[u8],
        end_byte_of_basename_excluding_special_syntax: &mut u32,
        basename_excluding_special_syntax_component_idx: &mut usize,
    ) {
        let mut start_byte: u32 = 0;
        let pattern_len: u32 = u32::try_from(pattern.len()).expect("int cast");

        let mut prev_is_backslash = false;
        let mut saw_special = false;
        let mut i: u32 = 0;
        let mut width: u32 = 0;
        while (i as usize) < pattern.len() {
            let c = pattern[i as usize];
            width = u32::from(strings::wtf8_byte_sequence_length(c));

            if bun_paths::is_sep(c) {
                let mut end_byte = i;
                // is last char
                if (i + width) as usize == pattern.len() {
                    end_byte += width;
                }
                if let Some(component) = Self::make_component(pattern, start_byte, end_byte) {
                    saw_special = saw_special || component.syntax_hint.is_special_syntax();
                    if !saw_special {
                        *basename_excluding_special_syntax_component_idx = pattern_components.len();
                        *end_byte_of_basename_excluding_special_syntax =
                            (i + width).min(pattern_len);
                    }
                    pattern_components.push(component);
                }
                start_byte = i + width;
            } else if c == b'\\' {
                if prev_is_backslash {
                    prev_is_backslash = false;
                    i += 1;
                    continue;
                }
                prev_is_backslash = true;
            }
            // TODO: Support other escaping glob syntax
            i += 1;
        }
        debug_assert!(i == 0 || i as usize == pattern.len());
        i = i.saturating_sub(1);

        if let Some(component) = Self::make_component(pattern, start_byte, pattern_len) {
            saw_special = saw_special || component.syntax_hint.is_special_syntax();
            if !saw_special {
                *basename_excluding_special_syntax_component_idx = pattern_components.len();
                *end_byte_of_basename_excluding_special_syntax = (i + width).min(pattern_len);
            }
            pattern_components.push(component);
        } else if !saw_special {
            *basename_excluding_special_syntax_component_idx = pattern_components.len();
            *end_byte_of_basename_excluding_special_syntax = (i + width).min(pattern_len);
        }
    }
}

// Drop frees Vec/Box fields automatically.
impl<A: Accessor, const SENTINEL: bool> Drop for GlobWalker<A, SENTINEL> {
    fn drop(&mut self) {
        log!("GlobWalker.deinit");
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Free functions
// ─────────────────────────────────────────────────────────────────────────────

pub(crate) fn match_wildcard_filepath(glob: &[u8], path: &[u8]) -> bool {
    path.ends_with(&glob[1..])
}

pub(crate) fn match_wildcard_literal(literal: &[u8], path: &[u8]) -> bool {
    literal == path
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/// `allocator.dupeZ(u8, s)` — returns owned bytes with trailing NUL included
/// at index `len()-1`. Kept as `Box<[u8]>` (not `ZBox`) so `dupe_matched` can
/// store sentinel and non-sentinel payloads in the same `MatchedPath` shape.
#[inline]
fn dupe_z(s: &[u8]) -> Box<[u8]> {
    ZBox::from_bytes(s).into_boxed_slice_with_nul()
}

/// Allocate a matched-path payload: when `SENTINEL` is true the box has a
/// trailing NUL at `len()-1`; when false it does not.
#[inline]
fn dupe_matched<const SENTINEL: bool>(s: &[u8]) -> Box<[u8]> {
    if SENTINEL {
        dupe_z(s)
    } else {
        Box::<[u8]>::from(s)
    }
}

/// Slice of a `dupe_matched` payload that excludes the trailing NUL (when
/// `SENTINEL`), suitable for `e.with_path` and other `[]const u8` consumers.
#[inline]
fn matched_as_slice<const SENTINEL: bool>(p: &[u8]) -> &[u8] {
    if SENTINEL && let [rest @ .., _] = p {
        rest
    } else {
        p
    }
}

/// The logical path stored in a [`WorkItem`], excluding any trailing NUL.
///
/// For `SENTINEL == true`, `MatchedPath` boxes produced by [`GlobWalker::join`]
/// carry a trailing NUL inside their `.len()`.
/// Root `WorkItem`s (and `SENTINEL == false` walks) instead hold a plain
/// path with no NUL. A real filesystem path can never contain (let alone end
/// in) a NUL byte, so a single trailing NUL is unambiguously the sentinel; we
/// strip it here to recover the logical length.
/// Without this, the NUL would be copied into the directory-path buffer and end
/// up *embedded* in every path joined onto it (e.g. `assets/*` matching as
/// `assets\0/file-1`, which truncates to `assets` when used as a C string).
#[inline]
fn work_item_logical_path(path: &[u8]) -> &[u8] {
    if path.last() == Some(&0) {
        &path[..path.len() - 1]
    } else {
        path
    }
}
