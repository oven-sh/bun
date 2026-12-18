//! Bun's cross-platform filesystem watcher. Runs on its own thread.

use core::fmt;
use std::borrow::Cow;
use std::sync::Arc;

use bun_collections::{BoundedArray, HashMap, IdentityContext, MultiArrayList};
use bun_core::{ZBox, feature_flags, output as Output, strings, zstr};
use bun_errno::SystemErrno;
use bun_sys::{self as sys, CloseOnDrop, File};
use bun_threading::Guarded;

use crate::watcher_trace as WatcherTrace;

// Android: same kernel inotify ABI as glibc/musl Linux, so list both.
#[cfg(any(target_os = "linux", target_os = "android"))]
use crate::inotify_watcher as platform;
#[cfg(any(target_os = "macos", target_os = "freebsd"))]
use crate::kevent_watcher as platform;
#[cfg(windows)]
use crate::windows_watcher as platform;
use bun_collections::index_sort;
#[cfg(any(target_os = "linux", target_os = "android"))]
use platform::watch_loop;
#[cfg(target_arch = "wasm32")]
compile_error!("Unsupported platform");

bun_core::define_scoped_log!(log, watcher, visible);

// ─── constants ────────────────────────────────────────────────────────────

pub const MAX_COUNT: usize = 128;

#[cfg(any(target_os = "macos", target_os = "freebsd"))]
pub const REQUIRES_FILE_DESCRIPTORS: bool = true;
#[cfg(not(any(target_os = "macos", target_os = "freebsd")))]
pub const REQUIRES_FILE_DESCRIPTORS: bool = false;

/// True if events match watch items by path, so an item keeps working after its file is deleted
/// and recreated.
pub const WATCHES_BY_PATH: bool = cfg!(windows);

/// Open flags for an fd that exists only to receive kqueue VNODE events.
/// Darwin has O_EVTONLY (no read/write access requested); FreeBSD has no
/// equivalent, so the watch fd is a plain O_RDONLY. `O_CLOEXEC` keeps the fd
/// out of the image that `--watch` and `--hot` `execve` into on reload.
#[cfg(target_os = "macos")]
pub const WATCH_OPEN_FLAGS: i32 = libc::O_EVTONLY | bun_sys::O::CLOEXEC;
#[cfg(not(target_os = "macos"))]
pub const WATCH_OPEN_FLAGS: i32 = bun_sys::O::RDONLY | bun_sys::O::CLOEXEC;

pub type Event = WatchEvent;
pub type WatchList = MultiArrayList<WatchItem>;
pub type HashType = u32;
pub type WatchItemIndex = u32;
pub const MAX_EVICTION_COUNT: usize = 8096;
/// The items to stop watching once `on_file_update` returns.
pub type Evictions = BoundedArray<WatchItemIndex, MAX_EVICTION_COUNT>;

const NO_WATCH_ITEM: WatchItemIndex = WatchItemIndex::MAX;

// TODO: some platform-specific behavior is implemented in
// this file instead of the platform-specific file.
// ideally, the constants above can be inlined
pub(crate) type Platform = platform::Platform;

// ─── Watcher ──────────────────────────────────────────────────────────────

/// What the watcher thread shares with the threads that add files.
pub struct Watcher {
    #[cfg(not(windows))]
    pub(crate) platform: Platform,
    #[cfg(windows)]
    pub(crate) port: Arc<std::os::windows::io::OwnedHandle>,
    /// Locked while a `WatcherContext` method runs.
    pub(crate) state: Guarded<State>,
    cwd: &'static [u8],
    /// Cleared when the `OwnedWatcher` drops, polled by `watch_loop`.
    pub(crate) running: bun_core::AtomicCell<bool>,
}

/// Ends the watcher thread when it drops. The context is not called after that.
#[must_use]
pub struct OwnedWatcher(Arc<Watcher>);

impl core::ops::Deref for OwnedWatcher {
    type Target = Arc<Watcher>;
    fn deref(&self) -> &Arc<Watcher> {
        &self.0
    }
}

impl Drop for OwnedWatcher {
    fn drop(&mut self) {
        let _state = self.state.lock();
        self.running.store(false);
        self.wake();
    }
}

pub(crate) struct State {
    pub(crate) watchlist: WatchList,
    /// Where `watchlist` has the item with a hash.
    indices: HashMap<HashType, WatchItemIndex, IdentityContext<HashType>>,
    evictions: Evictions,
    missing_files: Vec<MissingFile>,
    /// `Some` until `thread_main` takes it.
    thread: Option<Box<WatcherThread>>,
}

/// What only the watcher thread uses.
pub(crate) struct WatcherThread {
    pub(crate) watch_events: [WatchEvent; MAX_COUNT],
    #[cfg(windows)]
    pub(crate) platform: Platform,
    ctx: Box<dyn WatcherContext>,
}

/// A file that was not found, by the paths that it can have.
struct MissingFile(Vec<MissingPath>);

struct MissingPath {
    path: ZBox,
    is_file: bool,
}

/// Called on the watcher thread, which owns it.
pub trait WatcherContext: Send {
    fn on_file_update(
        &mut self,
        events: &[WatchEvent],
        changed_files: &[&[u8]],
        watchlist: &WatchList,
        evictions: &mut Evictions,
    );
    /// `paths` were in a folder that was moved away, or were missing until now.
    fn on_files_moved_or_created(&mut self, paths: &[Vec<u8>]);
    fn on_error(&mut self, err: sys::Error);
}

impl Watcher {
    /// Does not start the watcher thread.
    pub fn init(
        ctx: Box<dyn WatcherContext>,
        top_level_dir: &'static [u8],
    ) -> Result<OwnedWatcher, crate::Error> {
        #[cfg_attr(not(windows), expect(unused_mut))]
        let mut thread = Box::new(WatcherThread {
            watch_events: [WatchEvent::default(); MAX_COUNT],
            #[cfg(windows)]
            platform: Platform::new(top_level_dir)?,
            ctx,
        });
        // Changes made before the first read are not reported. `watch_loop` retries and reports a failure.
        #[cfg(windows)]
        let _ = thread.platform.watcher.prepare();
        let this = Arc::new(Watcher {
            #[cfg(not(windows))]
            platform: Platform::new(top_level_dir)?,
            #[cfg(windows)]
            port: Arc::clone(&thread.platform.port),
            state: Guarded::new(State::new(thread)),
            cwd: top_level_dir,
            running: bun_core::AtomicCell::new(true),
        });

        // Initialize trace file if BUN_WATCHER_TRACE env var is set
        WatcherTrace::init();

        Ok(OwnedWatcher(this))
    }

    /// Hands `watch_events[..event_count]` to the trace writer and to `on_file_update`.
    /// The system has stopped watching the items in `ended`.
    pub(crate) fn dispatch_file_updates(
        &self,
        thread: &mut WatcherThread,
        event_count: usize,
        changed_files: &[&[u8]],
        ended: &[WatchItemIndex],
    ) {
        let state = &mut *self.state.lock();
        if !self.running.load() {
            return;
        }
        let events = &thread.watch_events[..event_count];
        if !events.is_empty() {
            WatcherTrace::write_events(&state.watchlist, events, changed_files);
            thread.ctx.on_file_update(
                events,
                changed_files,
                &state.watchlist,
                &mut state.evictions,
            );
        }
        for &index in ended {
            let _ = state.evictions.append(index);
        }
        let deleted_files = state.deleted_files();
        state.evict_deleted_folders(events, changed_files);
        let moved_folders = match WATCHES_BY_PATH {
            true => Vec::new(),
            false => state.moved_folders(events),
        };
        self.flush_evictions(state);

        let mut paths = Vec::new();
        for folder in &moved_folders {
            self.remove_folder(state, folder, &mut paths);
        }
        for path in deleted_files {
            self.add_missing_file(state, MissingFile::new(&[path]));
        }
        self.find_missing_files(state, &mut paths);
        if !paths.is_empty() {
            thread.ctx.on_files_moved_or_created(&paths);
        }
    }

    /// Removes the items in `folder` and adds the paths of the files to `removed`.
    fn remove_folder(&self, state: &mut State, folder: &[u8], removed: &mut Vec<Vec<u8>>) {
        let folder = bun_paths::without_trailing_sep(folder);
        for index in (0..state.watchlist.len()).rev() {
            let path = &state.watchlist.items_file_path()[index];
            if bun_paths::strip_prefix(path, folder).is_none() {
                continue;
            }
            if state.watchlist.items_kind()[index] == WatchItemKind::File {
                removed.push(path.to_vec());
            }
            self.swap_remove(state, index as WatchItemIndex);
        }
    }

    /// Moves those that are there now to `found`.
    fn find_missing_files(&self, state: &mut State, found: &mut Vec<Vec<u8>>) {
        let mut missing_files = core::mem::take(&mut state.missing_files);
        missing_files.retain_mut(|file| {
            // First, as what is created in a folder before that is not reported.
            self.watch_folders_of(state, file);
            let path = file.find();
            found.extend(path.map(<[u8]>::to_vec));
            path.is_none()
        });
        state.missing_files = missing_files;
    }

    /// Calls `on_files_moved_or_created` once there is a file at one of `paths` where there was none during this call.
    /// So look for the file after it.
    pub fn watch_missing_file(&self, paths: &[Box<[u8]>]) {
        let mut file = MissingFile::new(paths);
        let _ = file.find();
        self.add_missing_file(&mut self.state.lock(), file);
    }

    fn add_missing_file(&self, state: &mut State, file: MissingFile) {
        self.watch_folders_of(state, &file);
        let known = (state.missing_files.iter_mut()).find(|it| it.first() == file.first());
        match known {
            Some(known) => *known = file,
            None => state.missing_files.push(file),
        }
    }

    fn watch_folders_of(&self, state: &mut State, file: &MissingFile) {
        let mut last_folder = None;
        for MissingPath { path, .. } in &file.0 {
            let folder = bun_paths::dirname_or_root(path.as_bytes());
            if last_folder.replace(folder) != Some(folder) {
                self.watch_nearest_folder(state, folder);
            }
        }
    }

    /// Watches `folder`, or the nearest one around it that exists.
    fn watch_nearest_folder(&self, state: &mut State, folder: &[u8]) {
        let mut nearest = None;
        loop {
            let watched = bun_paths::ancestors(folder).find(|it| self.watch_folder(state, it));
            // One more time if it is another: the folder in it can have been created before the watch began.
            if watched.is_none()
                || watched == Some(folder)
                || nearest.replace(watched) == Some(watched)
            {
                return;
            }
        }
    }

    /// Returns whether it is watched now.
    fn watch_folder(&self, state: &mut State, folder: &[u8]) -> bool {
        let mut path = bun_paths::Path::from(folder);
        path.push_trailing_sep();
        let hash = Self::get_hash(path.as_bytes());
        if state.index_of(hash).is_some() {
            return true;
        }
        if WATCHES_BY_PATH
            && bun_paths::is_parent_or_equal(self.top_level_dir(), path.as_bytes())
                == bun_paths::ParentEqual::Unrelated
        {
            return false;
        }
        (state.watchlist)
            .ensure_unused_capacity(1)
            .unwrap_or_else(|_| bun_core::out_of_memory());
        self.append_directory_assume_capacity(state, path.as_bytes(), copy_path, hash)
            .is_ok()
    }

    pub fn start(self: &Arc<Self>) -> Result<(), crate::Error> {
        let spawn = || {
            let this = Arc::clone(self);
            std::thread::Builder::new()
                .name("FileWatcher".into())
                .spawn(move || this.thread_main())
        };
        // A --watch reload execve's and immediately re-enters here; under CI load the first
        // pthread_create can see a transient EAGAIN before the old image's threads are reaped.
        // One short retry covers that without masking real resource exhaustion.
        let handle = spawn().or_else(|first| {
            std::thread::sleep(std::time::Duration::from_millis(10));
            spawn().map_err(|_| first)
        });
        handle.map(drop).map_err(|e| {
            crate::Error::Sys(SystemErrno::from_io_error(&e).unwrap_or(SystemErrno::EAGAIN))
        })
    }

    pub fn get_hash(filepath: &[u8]) -> HashType {
        bun_wyhash::hash(filepath) as HashType
    }

    fn thread_main(&self) {
        Output::Source::configure_named_thread(zstr!("File Watcher"));

        log!("Watcher started");

        let thread = self.state.lock().thread.take();
        let mut thread = thread.expect("a watcher is started once");
        if let Err(err) = watch_loop(self, &mut thread) {
            let _state = self.state.lock();
            if self.running.load() {
                thread.ctx.on_error(err);
            }
        }
        // An idle bundler worker can hold the last `Arc`.
        if !self.running.load() {
            self.state.lock().clear();
        }

        Output::flush();
    }

    fn flush_evictions(&self, state: &mut State) {
        if state.evictions.is_empty() {
            return;
        }
        let mut evictions = core::mem::replace(&mut state.evictions, Evictions::new());

        // swapRemove messes up the order
        // But, it only messes up the order if any elements in the list appear after the item being removed
        // So if we just sort the list by the biggest index first, that should be fine
        index_sort::sort_slice_by(&mut evictions, |a, b| b.cmp(a));

        let mut last_item = NO_WATCH_ITEM;
        for &item in evictions.iter() {
            // Stale udata from a kevent can point past the compacted watchlist.
            if item == last_item || state.watchlist.len() <= item as usize {
                continue;
            }
            self.swap_remove(state, item);
            last_item = item;
        }
    }

    /// Puts the last item at `index`.
    fn swap_remove(&self, state: &mut State, index: WatchItemIndex) {
        let State {
            watchlist, indices, ..
        } = state;
        let removed = watchlist.swap_remove(index as usize);
        indices.remove(&removed.hash);
        drop(removed);
        if let Some(&moved) = watchlist.items_hash().get(index as usize) {
            indices.insert(moved, index);
        }

        // swapRemove put a different entry at `index`, but its kqueue registration still
        // carries its old `udata` (= pre-swap index). Rewrite it so subsequent kevents
        // route to the right module; EV_ADD on an existing (ident, filter) replaces in
        // place. See #29524.
        #[cfg(any(target_os = "macos", target_os = "freebsd"))]
        if let Some(Some(moved)) = watchlist.items_file().get(index as usize) {
            self.add_file_descriptor_to_kqueue_without_checks(moved, index as usize);
        }
    }

    /// Register a file descriptor with kqueue on macOS without validation.
    ///
    /// Preconditions (caller must ensure):
    /// - `watchlist_id` matches the entry's index in the watchlist
    ///
    /// Safe to call on an already-registered `file`: `EV_ADD` on an existing
    /// `(ident, filter)` replaces the registration in place, which `flush_evictions`
    /// relies on to rewrite `udata` after `swap_remove`. Adding a
    /// skip-if-registered guard here silently reintroduces #29524.
    ///
    /// Does not propagate kevent registration errors.
    #[cfg(any(target_os = "macos", target_os = "freebsd"))]
    fn add_file_descriptor_to_kqueue_without_checks(&self, file: &File, watchlist_id: usize) {
        use libc::{EV_ADD, EV_CLEAR, EV_ENABLE, EVFILT_VNODE, kevent as KEvent};
        use libc::{NOTE_DELETE, NOTE_RENAME, NOTE_WRITE};

        // https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/kqueue.2.html
        let mut event: KEvent = bun_core::ffi::zeroed();

        event.flags = (EV_ADD | EV_CLEAR | EV_ENABLE) as _;
        // we want to know about the vnode
        event.filter = EVFILT_VNODE as _;

        event.fflags = (NOTE_WRITE | NOTE_RENAME | NOTE_DELETE) as _;

        // id
        event.ident = usize::try_from(file.fd().native()).expect("int cast");

        // Store the index for fast filtering later
        event.udata = watchlist_id as _;

        // This took a lot of work to figure out the right permutation
        // Basically:
        // - We register the event here.
        // our while(true) loop above receives notification of changes to any of the events created here.
        // SAFETY: only `watch_loop_cycle` waits on this kqueue, and it reads `udata` as an index.
        let _ = unsafe { bun_sys::kevent(self.platform.fd.fd(), &[event], &mut [], None) };
    }

    fn append_file_assume_capacity<'a>(
        &self,
        state: &mut State,
        file: Option<CloseOnDrop>,
        file_path: &'a [u8],
        to_static: fn(&'a [u8]) -> Cow<'static, [u8]>,
        hash: HashType,
        parent_hash: HashType,
    ) -> sys::Result<()> {
        #[cfg(windows)]
        {
            // on windows we can only watch items that are in the directory tree of the top level dir
            let rel = bun_paths::is_parent_or_equal(self.top_level_dir(), file_path);
            if rel == bun_paths::ParentEqual::Unrelated {
                bun_core::warn!(
                    "File {} is not in the project directory and will not be watched\n",
                    bstr::BStr::new(file_path)
                );
                return Ok(());
            }
        }

        #[cfg(any(target_os = "macos", target_os = "freebsd"))]
        if let Some(file) = &file {
            self.add_file_descriptor_to_kqueue_without_checks(file, state.watchlist.len());
        }
        #[cfg(any(target_os = "linux", target_os = "android"))]
        let eventlist_index = self
            .platform
            .watch_path(&bun_paths::Path::from(file_path))?;

        state.append_assume_capacity(WatchItem {
            file_path: to_static(file_path),
            file,
            hash,
            parent_hash,
            kind: WatchItemKind::File,
            #[cfg(any(target_os = "linux", target_os = "android"))]
            eventlist_index,
        });
        Ok(())
    }

    fn append_directory_assume_capacity<'a>(
        &self,
        state: &mut State,
        file_path: &'a [u8],
        to_static: fn(&'a [u8]) -> Cow<'static, [u8]>,
        hash: HashType,
    ) -> sys::Result<()> {
        #[cfg(windows)]
        {
            let rel = bun_paths::is_parent_or_equal(self.top_level_dir(), file_path);
            if rel == bun_paths::ParentEqual::Unrelated {
                bun_core::warn!(
                    "Directory {} is not in the project directory and will not be watched\n",
                    bstr::BStr::new(file_path)
                );
                return Ok(());
            }
        }

        // inotify does not report that a folder was deleted while it is open.
        #[cfg(any(target_os = "linux", target_os = "android"))]
        let dir = None;
        #[cfg(any(target_os = "macos", target_os = "freebsd"))]
        let dir = Some(CloseOnDrop::new(sys::open_dir_absolute(file_path)?));
        // An open folder can be in the way of removing or renaming it. `O::DIRECTORY` would also ask for `FILE_TRAVERSE`.
        #[cfg(windows)]
        let dir = {
            let flags = sys::O::RDONLY | sys::O::CLOEXEC;
            drop(CloseOnDrop::new(sys::open_a(file_path, flags, 0)?));
            None
        };

        let parent_hash =
            Self::get_hash(bun_paths::fs::PathName::init(file_path).dir_with_trailing_slash());

        #[cfg(any(target_os = "macos", target_os = "freebsd"))]
        if let Some(dir) = &dir {
            self.add_file_descriptor_to_kqueue_without_checks(dir, state.watchlist.len());
        }
        #[cfg(any(target_os = "linux", target_os = "android"))]
        let eventlist_index = {
            let trimmed = if file_path.len() > 1 {
                strings::trim_right(file_path, &[0, b'/'])
            } else {
                file_path
            };
            self.platform
                .watch_dir(&bun_paths::Path::from(trimmed))
                .map_err(|e| e.with_path(file_path))?
        };

        state.append_assume_capacity(WatchItem {
            file_path: to_static(file_path),
            file: dir,
            hash,
            parent_hash,
            kind: WatchItemKind::Directory,
            #[cfg(any(target_os = "linux", target_os = "android"))]
            eventlist_index,
        });
        Ok(())
    }

    // Below is platform-independent

    fn append_file<'a>(
        &self,
        state: &mut State,
        file: Option<CloseOnDrop>,
        file_path: &'a [u8],
        to_static: fn(&'a [u8]) -> Cow<'static, [u8]>,
        hash: HashType,
    ) -> sys::Result<()> {
        debug_assert!(file_path.len() > 1);
        let pathname = bun_paths::fs::PathName::init(file_path);

        let parent_dir = pathname.dir_with_trailing_slash();
        let parent_dir_hash: HashType = Self::get_hash(parent_dir);

        let append_parent_dir = feature_flags::WATCH_DIRECTORIES
            && self.is_eligible_directory(parent_dir)
            && state.index_of(parent_dir_hash).is_none();
        // Abort on OOM:
        // `MultiArrayList::ensure_unused_capacity` returns `Err(AllocError)` on
        // allocation failure (does NOT abort), so discarding it would let the
        // following `append_assume_capacity` write past capacity.
        (state.watchlist)
            .ensure_unused_capacity(1 + usize::from(append_parent_dir))
            .unwrap_or_else(|_| bun_core::out_of_memory());

        if append_parent_dir {
            self.append_directory_assume_capacity(state, parent_dir, to_static, parent_dir_hash)
                .map_err(|err| err.with_path(parent_dir))?;
        }

        self.append_file_assume_capacity(state, file, file_path, to_static, hash, parent_dir_hash)
            .map_err(|err| err.with_path(file_path))?;
        if append_parent_dir {
            self.watch_folders_around(state, parent_dir);
        }

        let cwd_len_with_slash = if self.cwd[self.cwd.len() - 1] == b'/' {
            self.cwd.len()
        } else {
            self.cwd.len() + 1
        };
        let display_path =
            if file_path.len() > cwd_len_with_slash && file_path.starts_with(self.cwd) {
                &file_path[cwd_len_with_slash..]
            } else {
                file_path
            };
        log!(
            "<d>Added <b>{}<r><d> to watch list.<r>",
            bstr::BStr::new(display_path)
        );

        Ok(())
    }

    /// When one of them is moved, the folders and files in it get no event.
    fn watch_folders_around(&self, state: &mut State, folder: &[u8]) {
        let folder = bun_paths::without_trailing_sep(folder);
        for parent in bun_paths::ancestors(folder).skip(1) {
            let mut path = bun_paths::Path::from(parent);
            path.push_trailing_sep();
            if !self.is_eligible_directory(path.as_bytes())
                || (state.index_of(Self::get_hash(path.as_bytes()))).is_some()
                || !self.watch_folder(state, parent)
            {
                break;
            }
        }
    }

    #[inline]
    fn is_eligible_directory(&self, dir: &[u8]) -> bool {
        strings::contains(dir, self.top_level_dir()) && !strings::contains(dir, b"node_modules")
    }

    #[inline]
    fn top_level_dir(&self) -> &[u8] {
        self.cwd
    }

    pub fn add_directory(&self, file_path: &[u8], hash: HashType) -> sys::Result<()> {
        self.add_directory_with(file_path, copy_path, hash)
    }

    fn add_directory_with<'a>(
        &self,
        file_path: &'a [u8],
        to_static: fn(&'a [u8]) -> Cow<'static, [u8]>,
        hash: HashType,
    ) -> sys::Result<()> {
        let state = &mut *self.state.lock();
        if let Some(index) = state.index_of(hash) {
            state.keep(index);
            return Ok(());
        }
        (state.watchlist)
            .ensure_unused_capacity(1)
            .unwrap_or_else(|_| bun_core::out_of_memory());
        self.append_directory_assume_capacity(state, file_path, to_static, hash)
    }

    /// Lazily watch a file by path (slow path).
    ///
    /// This function is used when a file needs to be watched but was not
    /// encountered during the normal import graph traversal. On macOS, it
    /// opens a file descriptor with O_EVTONLY to obtain an inode reference.
    ///
    /// Thread-safe: uses internal locking to prevent race conditions.
    ///
    /// Returns:
    /// - true if the file is successfully added to the watchlist or already watched
    /// - false if the file cannot be opened or added to the watchlist
    pub fn add_file_by_path_slow(&self, file_path: &[u8]) -> bool {
        if file_path.is_empty() {
            return false;
        }
        let hash = Self::get_hash(file_path);

        // Only open fd if we might need it
        #[cfg(any(target_os = "macos", target_os = "freebsd"))]
        let file = {
            if self.state.lock().index_of(hash).is_some() {
                return true;
            }
            match File::open(&bun_paths::Path::from(file_path), WATCH_OPEN_FLAGS, 0) {
                Ok(opened) => Some(opened),
                Err(_) => return false,
            }
        };
        #[cfg(not(any(target_os = "macos", target_os = "freebsd")))]
        let file = None;

        self.add_file(file, file_path, hash).is_ok()
    }

    /// Closes `file` unless the watchlist keeps it.
    pub fn add_file(
        &self,
        file: Option<File>,
        file_path: &[u8],
        hash: HashType,
    ) -> sys::Result<()> {
        self.add_file_with(file, file_path, copy_path, hash)
    }

    /// [`Self::add_file`] without the copy of the path.
    pub fn add_file_static(
        &self,
        file: Option<File>,
        file_path: &'static [u8],
        hash: HashType,
    ) -> sys::Result<()> {
        self.add_file_with(file, file_path, Cow::Borrowed, hash)
    }

    fn add_file_with<'a>(
        &self,
        file: Option<File>,
        file_path: &'a [u8],
        to_static: fn(&'a [u8]) -> Cow<'static, [u8]>,
        hash: HashType,
    ) -> sys::Result<()> {
        // Windows may refuse to put another file in the place of one that is open, and inotify does not report that it was deleted.
        let file = file.filter(|_| REQUIRES_FILE_DESCRIPTORS);
        let file = file.map(CloseOnDrop::from);
        let state = &mut *self.state.lock();
        if state.index_of(hash).is_some() {
            return Ok(());
        }

        self.append_file(state, file, file_path, to_static, hash)
    }

    /// Stops watching the item with `hash` after the next change, unless `add_directory` is called for it before that.
    /// The watcher thread can be about to report events by their position in the list.
    pub fn remove(&self, hash: HashType) {
        let state = &mut *self.state.lock();
        if let Some(index) = state.index_of(hash) {
            let _ = state.evictions.append(index);
        }
    }

    pub fn on_maybe_watch_directory(&self, file_path: &'static [u8]) {
        // We don't want to watch:
        // - Directories outside the root directory
        // - Directories inside node_modules
        if !strings::contains(file_path, b"node_modules")
            && strings::contains(file_path, self.top_level_dir())
        {
            let hash = Self::get_hash(file_path);
            let _ = self.add_directory_with(file_path, Cow::Borrowed, hash);
        }
    }
}

impl State {
    fn new(thread: Box<WatcherThread>) -> Self {
        Self {
            watchlist: WatchList::default(),
            indices: HashMap::new(),
            evictions: Evictions::new(),
            missing_files: Vec::new(),
            thread: Some(thread),
        }
    }

    fn index_of(&self, hash: HashType) -> Option<WatchItemIndex> {
        self.indices.get(&hash).copied()
    }

    /// The files that are about to be evicted and are gone, not replaced.
    fn deleted_files(&self) -> Vec<Box<[u8]>> {
        let kinds = self.watchlist.items_kind();
        let paths = self.watchlist.items_file_path();
        (self.evictions.iter())
            .map(|&index| index as usize)
            .filter(|&index| kinds.get(index) == Some(&WatchItemKind::File))
            .map(|index| &paths[index][..])
            .filter(|path| !sys::exists(path))
            .map(Box::from)
            .collect()
    }

    /// A folder gets no event of its own when it is deleted while somebody has it open, but the one around it does.
    fn evict_deleted_folders(&mut self, events: &[WatchEvent], changed_files: &[&[u8]]) {
        for event in events.iter().filter(|it| it.op.contains(Op::DELETE)) {
            for name in event.names(changed_files) {
                let Some(folder) = self.watchlist.items_file_path().get(event.index as usize)
                else {
                    continue;
                };
                let mut path = bun_paths::Path::from_parts(&[&folder[..], name]);
                let hash = Watcher::get_hash(path.as_bytes());
                path.push_trailing_sep();
                let hash_with_sep = Watcher::get_hash(path.as_bytes());
                let indices = [hash, hash_with_sep].map(|it| self.index_of(it));
                for index in indices.into_iter().flatten() {
                    if self.watchlist.items_kind()[index as usize] == WatchItemKind::Directory {
                        let _ = self.evictions.append(index);
                    }
                }
            }
        }
    }

    /// The folders of which `events` say that they have another path now.
    fn moved_folders(&self, events: &[WatchEvent]) -> Vec<Vec<u8>> {
        let kinds = self.watchlist.items_kind();
        (events.iter())
            .filter(|it| it.op.contains(Op::RENAME))
            .filter(|it| kinds.get(it.index as usize) == Some(&WatchItemKind::Directory))
            .map(|it| self.watchlist.items_file_path()[it.index as usize].to_vec())
            .collect()
    }

    /// Undoes [`Watcher::remove`].
    fn keep(&mut self, index: WatchItemIndex) {
        while let Some(at) = self.evictions.iter().position(|&it| it == index) {
            if let Some(last) = self.evictions.pop()
                && let Some(slot) = self.evictions.slice().get_mut(at)
            {
                *slot = last;
            }
        }
    }

    fn append_assume_capacity(&mut self, item: WatchItem) {
        let index = self.watchlist.len() as WatchItemIndex;
        self.indices.insert(item.hash, index);
        self.watchlist.append_assume_capacity(item);
        debug_assert_eq!(self.indices.len(), self.watchlist.len());
    }

    fn clear(&mut self) {
        self.watchlist.drop_elements();
        self.indices.clear();
    }
}

impl MissingFile {
    fn new(paths: &[Box<[u8]>]) -> Self {
        let paths = paths.iter().map(|path| MissingPath {
            path: ZBox::from_bytes(path),
            is_file: false,
        });
        Self(paths.collect())
    }

    fn first(&self) -> Option<&[u8]> {
        self.0.first().map(|it| it.path.as_bytes())
    }

    /// A path with a file that was not there at the last call.
    fn find(&mut self) -> Option<&[u8]> {
        let mut found = None;
        for MissingPath { path, is_file } in &mut self.0 {
            let exists = sys::exists_at_type(sys::Fd::cwd(), path);
            let was_file =
                core::mem::replace(is_file, matches!(exists, Ok(sys::ExistsAtType::File)));
            if *is_file && !was_file && found.is_none() {
                found = Some(path.as_bytes());
            }
        }
        found
    }
}

impl Drop for State {
    fn drop(&mut self) {
        self.watchlist.drop_elements();
    }
}

#[cfg(not(any(target_os = "linux", target_os = "android")))]
fn watch_loop(this: &Watcher, thread: &mut WatcherThread) -> sys::Result<()> {
    while this.running.load() {
        platform::watch_loop_cycle(this, thread)?;
    }
    Ok(())
}

fn copy_path(path: &[u8]) -> Cow<'static, [u8]> {
    Cow::Owned(path.to_vec())
}

// ─── WatchEvent ───────────────────────────────────────────────────────────

#[derive(Clone, Copy, Default)]
pub struct WatchEvent {
    pub index: WatchItemIndex,
    pub op: Op,
    pub(crate) name_off: u8,
    pub(crate) name_len: u8,
}

impl WatchEvent {
    /// Names of the changed files inside a watched directory. Only inotify reports them.
    pub fn names<'a>(self, buf: &'a [&'a [u8]]) -> &'a [&'a [u8]] {
        if self.name_len == 0 {
            return &[];
        }
        &buf[self.name_off as usize..][..self.name_len as usize]
    }

    #[cfg(any(target_os = "linux", target_os = "android", windows))]
    pub(crate) fn sort_by_index(event: WatchEvent, rhs: WatchEvent) -> core::cmp::Ordering {
        event.index.cmp(&rhs.index)
    }

    pub(crate) fn merge(&mut self, other: WatchEvent) {
        self.name_len += other.name_len;
        self.op = Op::merge(self.op, other.op);
    }
}

bitflags::bitflags! {
    #[derive(Clone, Copy, Default, PartialEq, Eq)]
    pub struct Op: u8 {
        const DELETE   = 1 << 0;
        const METADATA = 1 << 1;
        const RENAME   = 1 << 2;
        const WRITE    = 1 << 3;
        const MOVE_TO  = 1 << 4;
        const CREATE   = 1 << 5;
        // bits 6..7 = _padding
    }
}

impl Op {
    pub(crate) fn merge(before: Op, after: Op) -> Op {
        before | after
    }
}

/// Lowercase name mapping for `Op` flags (used for trace output).
pub(crate) const OP_NAMES: &[(Op, &str)] = &[
    (Op::DELETE, "delete"),
    (Op::METADATA, "metadata"),
    (Op::RENAME, "rename"),
    (Op::WRITE, "write"),
    (Op::MOVE_TO, "move_to"),
    (Op::CREATE, "create"),
];

impl fmt::Display for Op {
    fn fmt(&self, w: &mut fmt::Formatter<'_>) -> fmt::Result {
        w.write_str("{")?;
        let mut first = true;
        for &(flag, name) in OP_NAMES {
            if self.contains(flag) {
                if !first {
                    w.write_str(",")?;
                }
                first = false;
                w.write_str(name)?;
            }
        }
        w.write_str("}")
    }
}

// ─── WatchItem ────────────────────────────────────────────────────────────

pub struct WatchItem {
    pub file_path: Cow<'static, [u8]>,
    // filepath hash for quick comparison
    pub hash: u32,
    /// Closing it ends a kqueue watch.
    pub file: Option<CloseOnDrop>,
    pub parent_hash: u32,
    pub kind: WatchItemKind,
    #[cfg(any(target_os = "linux", target_os = "android"))]
    pub eventlist_index: platform::EventListIndex,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum WatchItemKind {
    File,
    Directory,
}

/// Typed SoA column accessors — thin safe wrappers over the reflection-backed
/// `MultiArrayList::items::<"name", T>()` so callers don't repeat the type.
pub trait WatchItemColumns {
    fn items_file_path(&self) -> &[Cow<'static, [u8]>];
    fn items_hash(&self) -> &[u32];
    fn items_file(&self) -> &[Option<CloseOnDrop>];
    fn items_parent_hash(&self) -> &[u32];
    fn items_kind(&self) -> &[WatchItemKind];
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn items_eventlist_index(&self) -> &[platform::EventListIndex];
}

impl WatchItemColumns for WatchList {
    fn items_file_path(&self) -> &[Cow<'static, [u8]>] {
        self.items::<"file_path", Cow<'static, [u8]>>()
    }
    fn items_hash(&self) -> &[u32] {
        self.items::<"hash", u32>()
    }
    fn items_file(&self) -> &[Option<CloseOnDrop>] {
        self.items::<"file", Option<CloseOnDrop>>()
    }
    fn items_parent_hash(&self) -> &[u32] {
        self.items::<"parent_hash", u32>()
    }
    fn items_kind(&self) -> &[WatchItemKind] {
        self.items::<"kind", WatchItemKind>()
    }
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn items_eventlist_index(&self) -> &[platform::EventListIndex] {
        self.items::<"eventlist_index", platform::EventListIndex>()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bun_sema_standalone as _;

    struct IgnoresChanges;

    impl WatcherContext for IgnoresChanges {
        fn on_file_update(
            &mut self,
            _: &[WatchEvent],
            _: &[&[u8]],
            _: &WatchList,
            _: &mut Evictions,
        ) {
        }
        fn on_files_moved_or_created(&mut self, _: &[Vec<u8>]) {}
        fn on_error(&mut self, _: sys::Error) {}
    }

    struct Folders {
        watcher: OwnedWatcher,
        root: std::path::PathBuf,
    }

    impl Folders {
        fn new(test: &str, names: &[&str]) -> Folders {
            let root = std::env::temp_dir().join(format!("{test}-{}", std::process::id()));
            std::fs::create_dir_all(&root).unwrap();
            let path = root.to_str().unwrap().as_bytes().to_vec();
            let created = Watcher::init(Box::new(IgnoresChanges), path.leak());
            let folders = Folders {
                watcher: created.ok().unwrap(),
                root,
            };
            names.iter().for_each(|name| folders.add(name));
            folders
        }

        fn path(&self, name: &str) -> Vec<u8> {
            self.root.join(name).to_str().unwrap().as_bytes().to_vec()
        }

        fn add(&self, name: &str) {
            std::fs::create_dir_all(self.root.join(name)).unwrap();
            let path = self.path(name);
            let added = self.watcher.add_directory(&path, Watcher::get_hash(&path));
            assert!(added.is_ok());
        }

        fn remove(&self, name: &str) {
            self.watcher.remove(Watcher::get_hash(&self.path(name)));
        }

        fn change(&self) {
            self.watcher.flush_evictions(&mut self.watcher.state.lock());
        }

        fn watched<'a>(&self, names: &[&'a str]) -> Vec<&'a str> {
            let state = self.watcher.state.lock();
            assert_eq!(state.indices.len(), state.watchlist.len());
            let is_watched = |name: &&&str| {
                let path = self.path(name);
                let index = state.index_of(Watcher::get_hash(&path));
                index.is_some_and(|it| *state.watchlist.items_file_path()[it as usize] == path[..])
            };
            names.iter().filter(is_watched).copied().collect()
        }
    }

    impl Drop for Folders {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    const NAMES: [&str; 5] = ["a", "b", "c", "d", "e"];

    #[test]
    fn removes_a_folder_that_has_moved_in_the_list() {
        let folders = Folders::new("watcher-remove", &NAMES[..4]);
        folders.remove("a");
        folders.change();
        assert_eq!(folders.watched(&NAMES), ["b", "c", "d"]);
        folders.add("e");
        folders.remove("d");
        folders.change();
        assert_eq!(folders.watched(&NAMES), ["b", "c", "e"]);
    }

    #[test]
    fn keeps_a_folder_that_is_added_again() {
        let folders = Folders::new("watcher-keep", &NAMES);
        folders.remove("a");
        folders.remove("b");
        folders.remove("a");
        folders.add("a");
        folders.change();
        assert_eq!(folders.watched(&NAMES), ["a", "c", "d", "e"]);
    }
}
