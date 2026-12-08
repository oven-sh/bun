use core::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;

use bun_bundler::Transpiler;
#[cfg(not(windows))]
use bun_collections::StringHashMap;
use bun_collections::StringSet;
use bun_core::{Output, ZBox};
use bun_paths::Path;
#[cfg(not(windows))]
use bun_ptr::BackRef;
use bun_resolver::Resolver;
#[cfg(not(windows))]
use bun_resolver::fs::PathName;
use bun_resolver::fs::{self as Fs, FileSystem};
use bun_sys::Fd;
use bun_watcher::WatchItemColumns as _;
use bun_watcher::{Op as WatchOp, OwnedWatcher, Watcher};

use crate::virtual_machine::{HotReload, VirtualMachine};
use bun_event_loop::task_tag;

bun_core::declare_scope!(hot_reloader, visible);

use bun_core::env::IS_KQUEUE;

/// `bun run` and `bun test` with `--hot` or `--watch`.
pub fn enable_hot_module_reloading(
    vm: &VirtualMachine,
    entry_path: Option<&'static [u8]>,
    trigger_file: Option<ZBox>,
) {
    if vm.is_watcher_enabled() {
        return;
    }
    let reloader = HotReloader {
        reload_immediately: vm.hot_reload.get() == HotReload::Watch,
        verbose: vm.log.level.get().at_least(bun_ast::Level::Info),
        main: MainFile::init(entry_path.unwrap_or(b"")),
        reload_handle: Some(vm.handle()),
        changed_paths: ChangedPaths {
            trigger_file,
            ..Default::default()
        },
        ..HotReloader::new(vm.transpiler.get())
    };
    let watcher = reloader.start();
    vm.transpiler
        .with_mut(|t| t.resolver.watcher = Some(Arc::clone(&watcher)));
    vm.bun_watcher.set(Some(watcher));
}

/// `bun build --watch`.
pub fn enable_hot_module_reloading_for_bundler(transpiler: &mut Transpiler<'_>) -> OwnedWatcher {
    let watcher = HotReloader::new(transpiler).start();
    transpiler.resolver.watcher = Some(Arc::clone(&watcher));
    watcher
}

static RELOADS: AtomicBool = AtomicBool::new(false);

/// For the VM that runs macros, if the program or the build reloads. It only tells the user to restart.
pub fn watch_macros() -> Option<OwnedWatcher> {
    if !RELOADS.load(Ordering::Relaxed) {
        return None;
    }
    let top_level_dir = FileSystem::get().top_level_dir();
    let watcher = Watcher::init(Box::new(MacroWatcher), top_level_dir).ok()?;
    watcher.start().ok()?;
    Some(watcher)
}

struct MacroWatcher;

impl bun_watcher::WatcherContext for MacroWatcher {
    fn on_error(&mut self, _: bun_sys::Error) {}

    fn on_file_update(
        &mut self,
        events: &[bun_watcher::WatchEvent],
        changed_files: &[&[u8]],
        watchlist: &bun_watcher::WatchList,
        evictions: &mut bun_watcher::Evictions,
    ) {
        let paths = watchlist.items_file_path();
        // Each file warns once.
        let mut evict = |index: usize| {
            let index = index as bun_watcher::WatchItemIndex;
            if !evictions.as_slice().contains(&index) {
                evictions.append_assume_capacity(index);
            }
        };
        for event in events {
            let index = event.index as usize;
            // See `HotReloader::on_file_update`.
            let Some(path) = paths.get(index) else {
                continue;
            };
            if watchlist.items_kind()[index] == bun_watcher::Kind::File {
                if (event.op).intersects(WatchOp::WRITE | WatchOp::DELETE | WatchOp::RENAME) {
                    evict(index);
                }
                continue;
            }
            // While a file is open, inotify sends it no event if another one is renamed to its path.
            for name in event.names(changed_files) {
                let mut file = Path::from(&**path);
                file.push(name);
                if let Some(index) = paths.iter().position(|it| **it == *file.as_bytes()) {
                    evict(index);
                }
            }
        }
        if evictions.as_slice().is_empty() {
            return;
        }
        // `--watch` may be about to replace the process for the same edit, and `--hot` to clear the screen.
        std::thread::sleep(std::time::Duration::from_millis(300));
        let top_level_dir = FileSystem::get().top_level_dir();
        for index in evictions.as_slice() {
            let path = Path::relative(top_level_dir, &paths[*index as usize]);
            bun_core::warn!(
                "A macro uses \"{}\", which has changed. Restart to apply the change.",
                bstr::BStr::new(path.as_bytes())
            );
        }
    }
}

/// `bun test --changed --watch` reruns for these only, not for every change git knows of.
#[derive(Default)]
struct ChangedPaths {
    /// The restarted process reads and deletes it. Nothing is recorded without one.
    trigger_file: Option<ZBox>,
    paths: StringSet,
}

impl ChangedPaths {
    fn record(&mut self, path: &[u8]) {
        if self.trigger_file.is_some() && !path.is_empty() {
            bun_core::handle_oom(self.paths.insert(path));
        }
    }

    /// Best-effort: if the write fails, the new process falls back to querying git.
    fn write_trigger_file(&self) {
        let Some(trigger_file) = &self.trigger_file else {
            return;
        };
        if self.paths.is_empty() {
            return;
        }

        let mut buf: Vec<u8> = Vec::new();
        for p in self.paths.keys() {
            if buf.try_reserve(p.len() + 1).is_err() {
                return;
            }
            buf.extend_from_slice(p);
            buf.push(b'\n');
        }
        let _ = bun_sys::File::write_file(Fd::cwd(), trigger_file, &buf);
    }
}

unsafe extern "C" {
    safe fn BunDebugger__willHotReload();
}

struct HotReloader {
    /// Replace the process instead of evaluating the entry point again.
    reload_immediately: bool,
    clear_screen: bool,
    /// A copy for the watcher thread: the transpiler belongs to another one.
    #[cfg(not(windows))]
    loaders: bun_ast::LoaderHashTable,
    verbose: bool,

    main: MainFile,

    #[cfg(not(windows))]
    tombstones: StringHashMap<BackRef<Fs::EntriesOption>>,

    /// `None` for `bun build --watch`, which replaces the process before it would post a task.
    reload_handle: Option<crate::VmHandle>,

    changed_paths: ChangedPaths,
}

#[derive(Default)]
struct MainFile {
    /// Hash of the directory path, with its trailing `/`.
    dir_hash: bun_watcher::HashType,

    #[cfg(not(windows))]
    file: &'static [u8],
    hash: bun_watcher::HashType,

    /// On macOS, vim's atomic save triggers a race condition:
    /// 1. Old file gets NOTE_RENAME (file renamed to temp name: a.js -> a.js~)
    /// 2. We receive the event and would normally trigger reload immediately
    /// 3. But the new file hasn't been created yet - reload fails with ENOENT
    /// 4. New file gets created and written (a.js)
    /// 5. Parent directory gets NOTE_WRITE
    ///
    /// To fix this: when the entrypoint gets NOTE_RENAME, we set this flag
    /// and skip the reload. Then when the parent directory gets NOTE_WRITE,
    /// we check if the file exists and trigger the reload.
    is_waiting_for_dir_change: bool,
}

impl MainFile {
    fn init(file: &'static [u8]) -> MainFile {
        let mut main = MainFile {
            #[cfg(not(windows))]
            file,
            hash: if !file.is_empty() {
                Watcher::get_hash(file)
            } else {
                0
            },
            ..Default::default()
        };

        if let Some(dir) = bun_paths::dirname(file) {
            debug_assert!(bun_core::is_slice_in_buffer(dir, file));
            debug_assert!(file.len() > dir.len() + 1);
            main.dir_hash = Watcher::get_hash(&file[0..dir.len() + 1]);
        }

        main
    }
}

/// Reloads that the watcher thread asked for and the JS thread has not started.
static PENDING_RELOADS: AtomicU32 = AtomicU32::new(0);

/// Posted by the watcher thread. `--watch` posts it only if `--watch-kill-signal` has listeners.
pub struct HotReloadTask;

impl bun_event_loop::BoxedTask for HotReloadTask {
    const TAG: bun_event_loop::TaskTag = task_tag::HotReloadTask;
    fn release_unrun(self: Box<Self>) {}
    /// Reloads the realm.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl HotReloadTask {
    pub fn run(vm: &VirtualMachine) {
        // Since we rely on the event loop for hot reloads, there can be
        // a delay before the next reload begins. In the time between the
        // last reload and the next one, we shouldn't schedule any more
        // hot reloads. Since we reload literally everything, we don't
        // need to worry about missing any changes.
        //
        // Note that we set the count _before_ we reload, so that if we
        // get another hot reload request while we're reloading, we'll
        // still enqueue it.
        while PENDING_RELOADS.swap(0, Ordering::Relaxed) > 0 {
            vm.reload();
        }
    }
}

impl HotReloader {
    fn reload(&self) {
        crate::mark_binding!();

        // With --watch-kill-signal listeners registered, reload via the event
        // loop so the JS thread emits them before execve (node runs the child's
        // handlers on kill); otherwise execve immediately (node's default kill).
        if self.reload_immediately && !crate::posix_signal_handle::watch_kill_signal_has_listeners()
        {
            crate::node_compile_cache::persist_now();
            Output::flush();
            self.changed_paths.write_trigger_file();
            bun_removable_features::removable_body!(HotReload, Abort, {
                bun_core::reload_process(self.clear_screen, false);
            });
            unreachable!();
        }

        let handle = (self.reload_handle.as_ref()).expect("set for a reloader that posts");
        PENDING_RELOADS.fetch_add(1, Ordering::Relaxed);

        BunDebugger__willHotReload();
        let _ = handle.post::<HotReloadTask>(Box::new(HotReloadTask));

        // The JS thread emits kill-signal listeners then execve; if it's stuck in sync code it
        // never drains the posted task. Arm a one-shot timer that forces the reload after a
        // bounded window (node's watcher SIGKILLs an unresponsive child after its grace period).
        if self.reload_immediately {
            arm_watch_reload_grace_timer(self.clear_screen);
        }
    }
}

static WATCH_RELOAD_GRACE_ARMED: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

fn arm_watch_reload_grace_timer(clear_screen: bool) {
    if WATCH_RELOAD_GRACE_ARMED.load(core::sync::atomic::Ordering::Relaxed) {
        return;
    }
    let reload_started = bun_core::is_process_reload_in_progress_on_another_thread;
    let handler_running = crate::posix_signal_handle::is_emitting_watch_kill_signal;
    let force = move || -> ! {
        // Same as the sibling reload paths: execve never reaches on_exit, so
        // flush the compile cache first (safe off the JS thread; generation
        // runs on its own worker VM).
        crate::node_compile_cache::persist_now();
        Output::flush();
        bun_removable_features::removable_body!(HotReload, Abort, {
            bun_core::reload_process(clear_screen, false);
        });
        unreachable!();
    };
    let spawned = std::thread::Builder::new()
        .name("WatchReloadGrace".into())
        .spawn(move || {
            // `force()` clears the terminal through this thread's `Output`
            // writers, which print nothing until the thread is configured.
            Output::Source::configure_thread_no_js();
            const STEP_MS: u64 = 10;
            // Budget to drain the posted HotReloadTask; extended once when
            // the kill-signal emit is observed so a bounded synchronous
            // handler has time to finish before being torn down mid-run.
            const DRAIN_MS: u64 = 500;
            const HANDLER_MS: u64 = 2000;
            let mut deadline = DRAIN_MS;
            let mut extended = false;
            let mut waited = 0u64;
            while waited < deadline {
                if reload_started() {
                    // execve prep has begun; park until it tears this thread down.
                    loop {
                        std::thread::sleep(std::time::Duration::from_secs(3600));
                    }
                }
                if !extended && handler_running() {
                    deadline = waited + HANDLER_MS;
                    extended = true;
                }
                std::thread::sleep(std::time::Duration::from_millis(STEP_MS));
                waited += STEP_MS;
            }
            // Deadline hit without reload_process starting: either the task
            // never drained, or the handler itself is wedged. Force it (node
            // SIGKILLs the child after its own grace period either way).
            force();
        })
        .is_ok();
    if spawned {
        WATCH_RELOAD_GRACE_ARMED.store(true, core::sync::atomic::Ordering::Relaxed);
    } else {
        force();
    }
}

impl HotReloader {
    fn debug(args: core::fmt::Arguments<'_>) {
        bun_core::pretty_errorln!("<cyan>watcher<r><d>:<r> {}", args);
    }

    fn new(transpiler: &Transpiler<'_>) -> Self {
        Self {
            reload_immediately: true,
            clear_screen: !transpiler
                .env()
                .has_set_no_clear_terminal_on_reload(!Output::enable_ansi_colors_stdout()),
            #[cfg(not(windows))]
            loaders: bun_core::handle_oom(transpiler.options.loaders.clone()),
            verbose: false,
            main: MainFile::default(),
            #[cfg(not(windows))]
            tombstones: StringHashMap::default(),
            reload_handle: None,
            changed_paths: ChangedPaths::default(),
        }
    }

    fn start(self) -> OwnedWatcher {
        let watcher = match Watcher::init(Box::new(self), FileSystem::get().top_level_dir()) {
            Ok(w) => w,
            Err(err) => {
                bun_core::pretty_errorln!(
                    "<red>error<r><d>:<r> Failed to enable File Watcher: {}",
                    err.name()
                );
                Output::flush();
                bun_core::Global::exit(1);
            }
        };

        if let Err(err) = watcher.start() {
            bun_core::handle_error_return_trace(&err);
            bun_core::pretty_errorln!(
                "<red>error<r><d>:<r> Failed to start File Watcher: {}",
                err.name()
            );
            Output::flush();
            bun_core::Global::exit(1);
        }
        RELOADS.store(true, Ordering::Relaxed);
        watcher
    }

    #[cfg(not(windows))]
    fn put_tombstone(&mut self, key: &[u8], value: BackRef<Fs::EntriesOption>) {
        self.tombstones.put(key, value).expect("unreachable");
    }

    #[cfg(not(windows))]
    fn get_tombstone(&mut self, key: &[u8]) -> Option<BackRef<Fs::EntriesOption>> {
        self.tombstones.get(key).copied()
    }

    /// Returns `key`'s cached listing, or `None` if it isn't cached or the cached result is a read error.
    /// Resolver threads rewrite the cache under `entries_mutex`. The slot is never freed.
    #[cfg(not(windows))]
    fn cached_dir_entry(
        rfs: &mut Fs::file_system::RealFS,
        key: &[u8],
    ) -> Option<BackRef<Fs::EntriesOption>> {
        let _entries_lock = rfs.entries_mutex.lock_guard();
        match rfs.entries.get(key) {
            Some(existing @ Fs::EntriesOption::Entries(_)) => Some(BackRef::new(existing)),
            _ => None,
        }
    }
}

impl bun_watcher::WatcherContext for HotReloader {
    fn on_error(&mut self, err: bun_sys::Error) {
        // `bun_sys::Error::name()` does the errno→tag-name lookup.
        Output::err(err.name(), "Watcher crashed", ());
        if cfg!(debug_assertions) {
            panic!("Watcher crash");
        }
    }

    fn on_file_update(
        &mut self,
        events: &[bun_watcher::WatchEvent],
        changed_files: &[&[u8]],
        watchlist: &bun_watcher::WatchList,
        evictions: &mut bun_watcher::Evictions,
    ) {
        let file_paths = watchlist.items_file_path();
        let kinds = watchlist.items_kind();
        let hashes = watchlist.items_hash();
        let parents = watchlist.items_parent_hash();
        let files = watchlist.items_file();
        let mut changed = false;
        let fs: &mut FileSystem = FileSystem::instance();
        let top_level_dir = fs.top_level_dir();
        let rfs: &mut Fs::file_system::RealFS = &mut fs.fs;
        #[cfg(windows)]
        let _ = (changed_files, parents, files);
        #[cfg(not(windows))]
        let mut changed_path = Path::new();

        for event in events.iter() {
            // Stale udata: kevent.udata can outlive a swapRemove in flushEvictions.
            if event.index as usize >= file_paths.len() {
                continue;
            }
            let file_path: &[u8] = &file_paths[event.index as usize];
            let kind = kinds[event.index as usize];

            // so it's consistent with the rest
            // if we use .extname we might run into an issue with whether or not the "." is included.
            // let path = Fs::PathName::init(file_path);
            let current_hash = hashes[event.index as usize];

            match kind {
                bun_watcher::Kind::File => {
                    if !bun_watcher::WATCHES_BY_PATH
                        && (event.op.contains(WatchOp::DELETE)
                            || (event.op.contains(WatchOp::RENAME) && IS_KQUEUE))
                    {
                        evictions.append_assume_capacity(event.index);
                    }

                    if self.verbose {
                        Self::debug(format_args!(
                            "File changed: {}",
                            bstr::BStr::new(Path::relative(top_level_dir, file_path).as_bytes())
                        ));
                    }

                    if event
                        .op
                        .intersects(WatchOp::WRITE | WatchOp::DELETE | WatchOp::RENAME)
                    {
                        self.changed_paths.record(file_path);
                        if IS_KQUEUE {
                            if event.op.contains(WatchOp::RENAME) {
                                // Special case for entrypoint: defer reload until we get
                                // a directory write event confirming the file exists.
                                // This handles vim's save process which renames the old file
                                // before the new file is re-created with a different inode.
                                if self.main.hash == current_hash && !self.reload_immediately {
                                    self.main.is_waiting_for_dir_change = true;
                                    continue;
                                }
                            }

                            // If we got a write event after rename, the file is back - proceed with reload
                            if self.main.is_waiting_for_dir_change && self.main.hash == current_hash
                            {
                                self.main.is_waiting_for_dir_change = false;
                            }
                        }

                        changed = true;
                    }
                }
                bun_watcher::Kind::Directory => {
                    #[cfg(windows)]
                    {
                        // on windows we receive file events for all items affected by a directory change
                        // so we only need to clear the directory cache. all other effects will be handled
                        // by the file events
                        let _ = Resolver::bust_dir_cache_in(rfs, file_path);
                        continue;
                    }
                    #[cfg(not(windows))]
                    {
                        let mut affected_buf: [&[u8]; 128] = [b"".as_slice(); 128];
                        let mut entries_option: Option<BackRef<Fs::EntriesOption>> = None;

                        let affected: &[&[u8]] = 'brk: {
                            if IS_KQUEUE {
                                if let Some(existing) = Self::cached_dir_entry(rfs, file_path) {
                                    self.put_tombstone(file_path, existing);
                                    entries_option = Some(existing);
                                } else if let Some(existing) = self.get_tombstone(file_path) {
                                    entries_option = Some(existing);
                                }

                                if event.op.contains(WatchOp::WRITE) {
                                    // An atomic save (vim) renames the entrypoint away, then creates it again.
                                    if self.main.is_waiting_for_dir_change
                                        && self.main.dir_hash == current_hash
                                        && files[event.index as usize].is_some()
                                    {
                                        self.main.is_waiting_for_dir_change = false;
                                        self.changed_paths.record(self.main.file);
                                        changed = true;
                                    }
                                }

                                let mut affected_i: usize = 0;

                                // if a file descriptor is stale, we need to close it
                                if event.op.contains(WatchOp::DELETE) && entries_option.is_some() {
                                    for (entry_id, parent_hash) in parents.iter().enumerate() {
                                        if *parent_hash == current_hash {
                                            let affected_path: &[u8] = &file_paths[entry_id];
                                            let path = Path::from(affected_path);
                                            if bun_sys::access(&path, libc::F_OK).is_ok() {
                                                continue;
                                            }

                                            affected_buf[affected_i] =
                                                &affected_path[file_path.len()..];
                                            affected_i += 1;
                                            if affected_i >= affected_buf.len() {
                                                break;
                                            }
                                        }
                                    }
                                }

                                break 'brk &affected_buf[0..affected_i];
                            }

                            event.names(changed_files)
                        };

                        if !affected.is_empty() && !IS_KQUEUE {
                            if let Some(existing) = Self::cached_dir_entry(rfs, file_path) {
                                self.put_tombstone(file_path, existing);
                                entries_option = Some(existing);
                            } else if let Some(existing) = self.get_tombstone(file_path) {
                                entries_option = Some(existing);
                            }
                        }

                        let _ = Resolver::bust_dir_cache_in(rfs, file_path);

                        // The watched entrypoint has a per-file inotify watch on its inode.
                        // An atomic rename (`rename(tmp, entrypoint)`) or a rm+recreate over
                        // the entrypoint replaces that inode, so the kernel drops the
                        // per-file watch (IN_DELETE_SELF + IN_IGNORED). When the file event
                        // and this directory event land in separate inotify-read batches,
                        // `flush_evictions` runs in between and the entry is gone from the
                        // watchlist before the recreated file is seen below — so the reload
                        // for the recreated entrypoint would be dropped and `--hot` would
                        // deadlock waiting for a reload that never happens.
                        //
                        // Recover the same way the kqueue path does (see
                        // `is_waiting_for_dir_change` above): if this directory event names
                        // the entrypoint and the file now exists, enqueue an entrypoint
                        // reload unconditionally — `main.hash` is a stored field, independent
                        // of whether the per-file watchlist entry survived. The per-file
                        // watch itself is re-armed on the JS thread by
                        // `VirtualMachine::add_main_to_watcher_if_needed` after the reload.
                        if !IS_KQUEUE && self.main.hash != 0 && self.main.dir_hash == current_hash {
                            let main_basename = bun_paths::basename(self.main.file);
                            for &changed_name in affected {
                                if changed_name != main_basename {
                                    continue;
                                }
                                if bun_sys::exists(self.main.file) {
                                    self.changed_paths.record(self.main.file);
                                    changed = true;
                                }
                                break;
                            }
                        }

                        if let Some(dir_ent) = entries_option {
                            let mut last_file_hash: bun_watcher::HashType =
                                bun_watcher::HashType::MAX;

                            for &changed_name in affected {
                                if changed_name.is_empty()
                                    || changed_name[0] == b'~'
                                    || changed_name[0] == b'.'
                                {
                                    continue;
                                }

                                let loader = self
                                    .loaders
                                    .get(PathName::find_extname(changed_name))
                                    .copied()
                                    .unwrap_or(bun_ast::Loader::File);
                                // Note: the post-assignment `_ = prev_entry_id`
                                // below documents the intentional dead store.
                                let mut prev_entry_id: usize = usize::MAX;
                                if loader != bun_ast::Loader::File {
                                    // Both arms of `'brk` assign these before
                                    // any read.
                                    let path_string: bun_ptr::Interned;
                                    let file_hash: bun_watcher::HashType;
                                    let abs_path: &[u8] = 'brk: {
                                        // Probe `.data` under `entries_mutex`; a
                                        // resolver at a newer generation rewrites
                                        // the map in place under that lock. The
                                        // entry stays valid after unlock
                                        // (EntryStore-owned).
                                        let looked_up = {
                                            let _entries_lock = rfs.entries_mutex.lock_guard();
                                            (dir_ent.try_entries().ok())
                                                .and_then(|it| it.get(changed_name))
                                        };
                                        if let Some(file_ent) = looked_up {
                                            // reset the file descriptor
                                            let ent = file_ent.entry();
                                            {
                                                // Every cached-`Entry` rewrite takes
                                                // the per-entry mutex.
                                                let _entry_guard = ent.mutex.lock_guard();
                                                ent.set_cache_fd(Fd::INVALID);
                                                ent.need_stat.store(
                                                    true,
                                                    core::sync::atomic::Ordering::Release,
                                                );
                                            }
                                            path_string = ent.abs_path();
                                            file_hash = Watcher::get_hash(path_string.as_bytes());
                                            for (entry_id, hash) in hashes.iter().enumerate() {
                                                if *hash == file_hash {
                                                    if files[entry_id].is_some() {
                                                        if prev_entry_id != entry_id {
                                                            self.changed_paths
                                                                .record(path_string.as_bytes());
                                                            changed = true;
                                                            if self.verbose {
                                                                Self::debug(format_args!(
                                                                    "Removing file: {}",
                                                                    bstr::BStr::new(
                                                                        path_string.as_bytes()
                                                                    )
                                                                ));
                                                            }
                                                            evictions.append_assume_capacity(
                                                                entry_id
                                                                    as bun_watcher::WatchItemIndex,
                                                            );
                                                        }
                                                    }

                                                    prev_entry_id = entry_id;
                                                    _ = prev_entry_id;
                                                    break;
                                                }
                                            }

                                            break 'brk path_string.as_bytes();
                                        } else {
                                            changed_path.set(file_path);
                                            changed_path.push(changed_name);
                                            file_hash = Watcher::get_hash(&changed_path);
                                            break 'brk &changed_path;
                                        }
                                    };

                                    // skip consecutive duplicates
                                    if last_file_hash == file_hash {
                                        continue;
                                    }
                                    last_file_hash = file_hash;

                                    if self.verbose {
                                        Self::debug(format_args!(
                                            "File change: {}",
                                            bstr::BStr::new(
                                                Path::relative(top_level_dir, abs_path).as_bytes()
                                            )
                                        ));
                                    }
                                }
                            }
                        }

                        if self.verbose {
                            Self::debug(format_args!(
                                "Dir change: {} (affecting {})",
                                bstr::BStr::new(
                                    Path::relative(top_level_dir, file_path).as_bytes()
                                ),
                                affected.len()
                            ));
                        }
                    }
                }
            }
        }

        Output::flush();
        if changed {
            self.reload();
        }
    }
}
