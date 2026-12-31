use core::ffi::{c_char, c_int, c_long, c_void};
use core::ptr::{self, NonNull};
use core::sync::atomic::{AtomicPtr, AtomicUsize, Ordering};
use core::time::Duration;

use bun_core::{ZBox, zstr};
use bun_ptr::AliasableBox;
use bun_sys::darwin::{EV, EVFILT, NOTE};
use bun_sys::{CloseOnDrop, DynLib, E, Fd, RTLD};
use bun_threading::{Guarded, Mutex, Semaphore, UnboundedQueue};
use bun_watcher::WatchItemKind;

// Both siblings are wired into `crate::node`, and intra-crate module cycles
// are fine in Rust, so import the real shapes instead of mirroring them.
use super::node_fs_watcher::WatchEventKind;
use super::path_watcher::PathWatcherManager;

type CFAbsoluteTime = f64;
pub(crate) type CFTimeInterval = f64;

pub(crate) type FSEventStreamEventFlags = c_int;
pub(crate) type CFIndex = c_long;

pub(crate) type FSEventStreamCreateFlags = u32;
pub(crate) type FSEventStreamEventId = u64;

pub(crate) type CFArrayRef = *mut c_void;
pub(crate) type CFAllocatorRef = *mut c_void;
pub(crate) type CFRunLoopRef = *mut c_void;
pub(crate) type CFRunLoopSourceRef = *mut c_void;
pub(crate) type CFStringRef = *mut c_void;
pub(crate) type CFTypeRef = *mut c_void;
pub(crate) type FSEventStreamRef = *mut c_void;
pub(crate) type FSEventStreamCallback = unsafe extern "C" fn(
    FSEventStreamRef,
    *mut c_void,
    usize,
    *mut c_void,
    *mut FSEventStreamEventFlags,
    *mut FSEventStreamEventId,
);

// we only care about info and perform
#[repr(C)]
pub(crate) struct CFRunLoopSourceContext {
    pub(crate) version: CFIndex,
    pub(crate) info: *mut c_void,
    pub(crate) retain: Option<unsafe extern "C" fn(*const c_void) -> *const c_void>,
    pub(crate) release: Option<unsafe extern "C" fn(*const c_void)>,
    pub(crate) copy_description: Option<unsafe extern "C" fn(*const c_void) -> *mut c_void>,
    pub(crate) equal: Option<unsafe extern "C" fn(*const c_void, *const c_void) -> u8>,
    pub(crate) hash: Option<unsafe extern "C" fn(*const c_void) -> usize>,
    pub(crate) schedule: Option<unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void)>,
    pub(crate) cancel: Option<unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void)>,
    pub(crate) perform: unsafe extern "C" fn(*mut c_void),
}

#[repr(C)]
struct FSEventStreamContext {
    version: CFIndex,
    info: *mut c_void,
    retain: *const c_void,
    release: *const c_void,
    copy_description: *const c_void,
}

const K_FS_EVENT_STREAM_CREATE_FLAG_NO_DEFER: c_int = 2;
const K_FS_EVENT_STREAM_CREATE_FLAG_FILE_EVENTS: c_int = 16;

const K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_CHANGE_OWNER: c_int = 0x4000;
const K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_CREATED: c_int = 0x100;
const K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_FINDER_INFO_MOD: c_int = 0x2000;
const K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_INODE_META_MOD: c_int = 0x400;
const K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_IS_DIR: c_int = 0x20000;
const K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_MODIFIED: c_int = 0x1000;
const K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_REMOVED: c_int = 0x200;
const K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_RENAMED: c_int = 0x800;
const K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_XATTR_MOD: c_int = 0x8000;

const K_FS_EVENTS_MODIFIED: c_int = K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_CHANGE_OWNER
    | K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_FINDER_INFO_MOD
    | K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_INODE_META_MOD
    | K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_MODIFIED
    | K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_XATTR_MOD;

const K_FS_EVENTS_RENAMED: c_int = K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_CREATED
    | K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_REMOVED
    | K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_RENAMED;

static FSEVENTS_DEFAULT_LOOP_MUTEX: Mutex = Mutex::new();
static FSEVENTS_DEFAULT_LOOP: std::sync::OnceLock<&'static FSEventsLoop> =
    std::sync::OnceLock::new();

// Clone/Copy: bitwise OK — resolved fn pointers plus a framework-static
// `*const CFStringRef`; the dlopen handle they came from is leaked (never
// dlclosed), so copies stay valid for the process lifetime.
#[derive(Clone, Copy)]
pub(crate) struct CoreFoundation {
    pub(crate) array_create: unsafe extern "C" fn(
        CFAllocatorRef,
        *mut *mut c_void,
        CFIndex,
        *const c_void,
    ) -> CFArrayRef,
    pub(crate) retain: unsafe extern "C" fn(CFTypeRef) -> CFTypeRef,
    pub(crate) release: unsafe extern "C" fn(CFTypeRef),

    pub(crate) run_loop_add_source:
        unsafe extern "C" fn(CFRunLoopRef, CFRunLoopSourceRef, CFStringRef),
    pub(crate) run_loop_get_current: unsafe extern "C" fn() -> CFRunLoopRef,
    pub(crate) run_loop_remove_source:
        unsafe extern "C" fn(CFRunLoopRef, CFRunLoopSourceRef, CFStringRef),
    pub(crate) run_loop_run: unsafe extern "C" fn(),
    pub(crate) run_loop_source_create: unsafe extern "C" fn(
        CFAllocatorRef,
        CFIndex,
        *mut CFRunLoopSourceContext,
    ) -> CFRunLoopSourceRef,
    pub(crate) run_loop_source_signal: unsafe extern "C" fn(CFRunLoopSourceRef),
    pub(crate) run_loop_stop: unsafe extern "C" fn(CFRunLoopRef),
    pub(crate) run_loop_wake_up: unsafe extern "C" fn(CFRunLoopRef),
    pub(crate) string_create_with_file_system_representation:
        unsafe extern "C" fn(CFAllocatorRef, *const u8) -> CFStringRef,
    pub(crate) run_loop_default_mode: *const CFStringRef,
}

// SAFETY: `run_loop_default_mode` points at a process-static CFStringRef
// inside the loaded (never-dlclosed) framework; every other field is a
// resolved fn pointer. Sharing/sending bitwise copies across threads is sound.
unsafe impl Send for CoreFoundation {}
// SAFETY: all fields are immutable process-lifetime data (framework-static
// `*const CFStringRef`, resolved fn pointers); none provide interior
// mutability, so concurrent `&CoreFoundation` access is sound.
unsafe impl Sync for CoreFoundation {}

impl CoreFoundation {
    pub(crate) fn get() -> CoreFoundation {
        *FSEVENTS_CF.get_or_init(init_core_foundation)
    }
}

// Clone/Copy: bitwise OK — resolved fn pointers (from a leaked, never-dlclosed
// dlopen handle) plus a `u64` sentinel.
#[derive(Clone, Copy)]
pub(crate) struct CoreServices {
    pub(crate) fs_event_stream_create: unsafe extern "C" fn(
        CFAllocatorRef,
        FSEventStreamCallback,
        *mut c_void,
        CFArrayRef,
        FSEventStreamEventId,
        CFTimeInterval,
        FSEventStreamCreateFlags,
    ) -> FSEventStreamRef,
    pub(crate) fs_event_stream_invalidate: unsafe extern "C" fn(FSEventStreamRef),
    pub(crate) fs_event_stream_release: unsafe extern "C" fn(FSEventStreamRef),
    pub(crate) fs_event_stream_schedule_with_run_loop:
        unsafe extern "C" fn(FSEventStreamRef, CFRunLoopRef, CFStringRef),
    pub(crate) fs_event_stream_start: unsafe extern "C" fn(FSEventStreamRef) -> c_int,
    pub(crate) fs_event_stream_stop: unsafe extern "C" fn(FSEventStreamRef),
    // libuv set it to -1 so the actual value is this
    pub(crate) k_fs_event_stream_event_id_since_now: FSEventStreamEventId,
}

impl CoreServices {
    pub(crate) fn get() -> CoreServices {
        *FSEVENTS_CS.get_or_init(init_core_services)
    }
}

// Write-once fn-ptr tables; `OnceLock` provides the one-init + acquire/release
// publish that the prior RacyCell + hand-rolled double-checked-lock encoded.
static FSEVENTS_CF: std::sync::OnceLock<CoreFoundation> = std::sync::OnceLock::new();
static FSEVENTS_CS: std::sync::OnceLock<CoreServices> = std::sync::OnceLock::new();

fn init_core_foundation() -> CoreFoundation {
    let path =
        zstr!("/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation");
    let load = || {
        // SAFETY: a framework of the system, which stays loaded, and the types that its headers give the symbols.
        unsafe {
            let cf = DynLib::open_with_flags(path, RTLD::LAZY | RTLD::LOCAL)?.leak();
            Some(CoreFoundation {
                array_create: cf.lookup_as(zstr!("CFArrayCreate"))?,
                retain: cf.lookup_as(zstr!("CFRetain"))?,
                release: cf.lookup_as(zstr!("CFRelease"))?,
                run_loop_add_source: cf.lookup_as(zstr!("CFRunLoopAddSource"))?,
                run_loop_get_current: cf.lookup_as(zstr!("CFRunLoopGetCurrent"))?,
                run_loop_remove_source: cf.lookup_as(zstr!("CFRunLoopRemoveSource"))?,
                run_loop_run: cf.lookup_as(zstr!("CFRunLoopRun"))?,
                run_loop_source_create: cf.lookup_as(zstr!("CFRunLoopSourceCreate"))?,
                run_loop_source_signal: cf.lookup_as(zstr!("CFRunLoopSourceSignal"))?,
                run_loop_stop: cf.lookup_as(zstr!("CFRunLoopStop"))?,
                run_loop_wake_up: cf.lookup_as(zstr!("CFRunLoopWakeUp"))?,
                string_create_with_file_system_representation: cf
                    .lookup_as(zstr!("CFStringCreateWithFileSystemRepresentation"))?,
                run_loop_default_mode: cf.lookup_as(zstr!("kCFRunLoopDefaultMode"))?,
            })
        }
    };
    load().expect("Cannot Load CoreFoundation")
}

fn init_core_services() -> CoreServices {
    let path = zstr!("/System/Library/Frameworks/CoreServices.framework/Versions/A/CoreServices");
    let load = || {
        // SAFETY: as in `init_core_foundation`.
        unsafe {
            let cs = DynLib::open_with_flags(path, RTLD::LAZY | RTLD::LOCAL)?.leak();
            Some(CoreServices {
                fs_event_stream_create: cs.lookup_as(zstr!("FSEventStreamCreate"))?,
                fs_event_stream_invalidate: cs.lookup_as(zstr!("FSEventStreamInvalidate"))?,
                fs_event_stream_release: cs.lookup_as(zstr!("FSEventStreamRelease"))?,
                fs_event_stream_schedule_with_run_loop: cs
                    .lookup_as(zstr!("FSEventStreamScheduleWithRunLoop"))?,
                fs_event_stream_start: cs.lookup_as(zstr!("FSEventStreamStart"))?,
                fs_event_stream_stop: cs.lookup_as(zstr!("FSEventStreamStop"))?,
                k_fs_event_stream_event_id_since_now: 18446744073709551615,
            })
        }
    };
    load().expect("Cannot Load CoreServices")
}

pub(crate) struct FSEventsLoop {
    signal_source: AtomicPtr<c_void>,
    loop_: AtomicPtr<c_void>,
    state: Guarded<FSEventsLoopState>,
    sem: Semaphore,
    tasks: UnboundedQueue<Box<ConcurrentTask>>,
    thread: Guarded<Option<std::thread::JoinHandle<()>>>,
}

#[derive(PartialEq)]
enum Phase {
    Idle,
    Scheduled,
    ShutDown,
}

struct FSEventsLoopState {
    phase: Phase,
    /// `None` while the CF thread rebuilds them. Those calls wait for fseventsd, which may never answer.
    streams: Option<Vec<StartedStream>>,
}

/// How often fseventsd has restarted. The `info` of a stream has this above the stream's index.
static DAEMON_RESTARTS: AtomicUsize = AtomicUsize::new(0);
const INDEX_BITS: u32 = 32;

const RETRY_INTERVAL: Duration = Duration::from_millis(100);
const MAX_POLL_INTERVAL: Duration = Duration::from_secs(1);
/// Limited, because the streams that did start deliver nothing while the others are tried again.
const RECONNECT_TIMEOUT: Duration = Duration::from_secs(5);

fn watch_daemon_exit(kqueue: Fd) -> Result<(), E> {
    let mut change: libc::kevent = bun_core::ffi::zeroed();
    change.ident = daemon_pid()? as usize;
    change.filter = EVFILT::PROC;
    change.flags = EV::ADD | EV::ONESHOT;
    change.fflags = NOTE::EXIT;
    // SAFETY: nothing reads `udata`.
    match unsafe { bun_sys::kevent(kqueue, &[change], &mut [], None) } {
        Ok(_) => Ok(()),
        Err(err) => Err(err.get_errno()),
    }
}

/// `EPERM`: a sandbox hides the processes of the system.
fn daemon_pid() -> Result<c_int, E> {
    use bun_sys::c;
    const LAUNCHD: c_int = 1;

    let info = |pid| {
        const SIZE: c_int = size_of::<c::struct_proc_bsdshortinfo>() as c_int;
        let mut info: c::struct_proc_bsdshortinfo = bun_core::ffi::zeroed();
        let buffer = (&raw mut info).cast();
        // SAFETY: `buffer` has `SIZE` bytes.
        let written = unsafe { c::proc_pidinfo(pid, c::PROC_PIDT_SHORTBSDINFO, 0, buffer, SIZE) };
        (written == SIZE).then_some(info)
    };
    if info(LAUNCHD).is_none() {
        return Err(E::EPERM);
    }

    // SAFETY: without a buffer it returns an upper bound of the count.
    let capacity = unsafe { c::proc_listchildpids(LAUNCHD, ptr::null_mut(), 0) };
    let mut pids: Vec<c_int> = vec![0; capacity.max(0) as usize];
    let size = size_of_val(pids.as_slice()) as c_int;
    // SAFETY: `pids` has `size` bytes.
    let count = unsafe { c::proc_listchildpids(LAUNCHD, pids.as_mut_ptr().cast(), size) };
    if count <= 0 {
        return Err(E::EPERM);
    }
    pids.truncate(count as usize);

    // Oldest first: it usually runs since boot.
    let mut infos = pids.iter().rev().filter_map(|&pid| info(pid));
    infos
        .find(|info| info.pbsi_uid == 0 && info.pbsi_comm.starts_with(b"fseventsd\0"))
        .map(|info| info.pbsi_pid as c_int)
        .ok_or(E::ESRCH)
}

/// The array does not retain the strings in it.
struct StreamPaths {
    strings: Vec<CFStringRef>,
    array: CFArrayRef,
}

impl Drop for StreamPaths {
    fn drop(&mut self) {
        let cf = CoreFoundation::get();
        for &object in self.strings.iter().chain([&self.array]) {
            if !object.is_null() {
                // SAFETY: from a `Create` function, and released nowhere else.
                unsafe { (cf.release)(object) };
            }
        }
    }
}

struct EventStream(NonNull<c_void>);

impl Drop for EventStream {
    fn drop(&mut self) {
        let cs = CoreServices::get();
        // SAFETY: from `FSEventStreamCreate`, and scheduled on the run loop of this thread.
        unsafe {
            (cs.fs_event_stream_invalidate)(self.0.as_ptr());
            (cs.fs_event_stream_release)(self.0.as_ptr());
        }
    }
}

struct StartedStream {
    stream: EventStream,
    _paths: StreamPaths,
}

impl Drop for StartedStream {
    fn drop(&mut self) {
        // SAFETY: `FSEventStreamStart` succeeded.
        unsafe { (CoreServices::get().fs_event_stream_stop)(self.stream.0.as_ptr()) };
    }
}

// SAFETY: a stream holds no VM state, and is made, used and dropped on the CF thread.
unsafe impl Send for StartedStream {}

pub(crate) struct Task {
    pub ctx: &'static FSEventsLoop,
    pub callback: fn(&FSEventsLoop),
}

impl Task {
    pub(crate) fn run(&mut self) {
        (self.callback)(self.ctx);
    }

    pub(crate) fn new(ctx: &'static FSEventsLoop, callback: fn(&FSEventsLoop)) -> Task {
        Task { ctx, callback }
    }
}

pub(crate) struct ConcurrentTask {
    pub task: Task,
    pub(crate) next: bun_threading::Link<ConcurrentTask>,
}

bun_core::intrusive_field!(ConcurrentTask, next: bun_threading::Link<Self>);

impl FSEventsLoop {
    fn cf_thread_loop(&'static self) {
        bun_core::Output::Source::configure_named_thread(zstr!("CFThreadLoop"));

        let cf = CoreFoundation::get();
        let signal_source = self.signal_source.load(Ordering::Relaxed);

        // SAFETY: CF fn pointers loaded via dlsym; signal_source is valid
        unsafe {
            // Retain the run loop so it outlives this thread's pthread-TSD destructor; `shutdown()` releases it after `thread.join()`.
            let loop_ = (cf.retain)((cf.run_loop_get_current)());
            self.loop_.store(loop_, Ordering::Release);

            (cf.run_loop_add_source)(loop_, signal_source, *cf.run_loop_default_mode);

            self.sem.post();

            (cf.run_loop_run)();
            (cf.run_loop_remove_source)(loop_, signal_source, *cf.run_loop_default_mode);
        }
    }

    /// FSEvents reconnects a stream to a new fseventsd only from the main thread's run loop, which Bun does not run.
    fn daemon_thread_loop(&'static self) {
        let Ok(kqueue) = bun_sys::kqueue() else {
            return;
        };
        let _close = CloseOnDrop::new(kqueue);
        let enqueue = |callback: fn(&FSEventsLoop)| {
            // Held, so that `shutdown` does not release what this signals.
            let state = self.state.lock();
            if state.phase != Phase::ShutDown {
                self.enqueue_task_concurrent(Task::new(self, callback));
            }
        };
        let mut was_down = false;
        loop {
            let mut delay = RETRY_INTERVAL;
            let watched = loop {
                match watch_daemon_exit(kqueue) {
                    // launchd can take 10 seconds to start it again.
                    Err(E::ESRCH) => std::thread::sleep(delay),
                    result => break result,
                }
                delay = MAX_POLL_INTERVAL.min(delay * 2);
                was_down = true;
            };
            if was_down {
                enqueue(FSEventsLoop::reconnect);
            }
            let mut events: [libc::kevent; 1] = [bun_core::ffi::zeroed()];
            if watched.is_err() || bun_sys::kevent_wait(kqueue, &mut events, None).is_err() {
                return;
            }
            enqueue(FSEventsLoop::retire_streams);
            was_down = true;
        }
    }

    // Runs in CF thread, executed after `enqueueTaskConcurrent()`. Body
    // discharges its own preconditions; safe `extern "C" fn` coerces to the
    // `CFRunLoopSourceContext.perform` fn-pointer slot.
    extern "C" fn cf_loop_callback(arg: *mut c_void) {
        if arg.is_null() {
            return;
        }
        // SAFETY: `arg` is the leaked `&'static FSEventsLoop` set as `ctx.info` in `init()`.
        let this: &FSEventsLoop = unsafe { &*arg.cast::<FSEventsLoop>() };

        for mut concurrent in this.tasks.pop_batch() {
            concurrent.task.run();
        }
    }

    pub(crate) fn init() -> crate::Result<&'static FSEventsLoop> {
        let owned = AliasableBox::new(FSEventsLoop {
            signal_source: AtomicPtr::new(ptr::null_mut()),
            loop_: AtomicPtr::new(ptr::null_mut()),
            sem: Semaphore::default(),
            tasks: UnboundedQueue::default(),
            thread: Guarded::new(None),
            state: Guarded::new(FSEventsLoopState {
                phase: Phase::Idle,
                streams: Some(Vec::new()),
            }),
        });
        // SAFETY: leaked once the CF thread has it, and not used after an early return.
        let this: &'static FSEventsLoop = unsafe { &*owned.as_ptr() };

        let cf = CoreFoundation::get();

        let mut ctx = CFRunLoopSourceContext {
            version: 0,
            info: core::ptr::from_ref::<FSEventsLoop>(this)
                .cast_mut()
                .cast::<c_void>(),
            retain: None,
            release: None,
            copy_description: None,
            equal: None,
            hash: None,
            schedule: None,
            cancel: None,
            perform: Self::cf_loop_callback,
        };

        // SAFETY: ctx is stack-local and outlives the call; CF copies it
        let signal_source =
            unsafe { (cf.run_loop_source_create)(ptr::null_mut(), 0, &raw mut ctx) };
        if signal_source.is_null() {
            return Err(crate::Error::FailedToCreateCoreFoudationSourceLoop);
        }
        this.signal_source.store(signal_source, Ordering::Relaxed);

        let handle = match std::thread::Builder::new()
            .name("CFThreadLoop".into())
            .spawn(move || this.cf_thread_loop())
        {
            Ok(handle) => handle,
            Err(_) => {
                // SAFETY: the source was never scheduled on a run loop.
                unsafe { (cf.release)(signal_source.cast()) };
                return Err(crate::Error::FailedToSpawnFSEventsThread);
            }
        };
        owned.into_raw();
        *this.thread.lock() = Some(handle);

        // sync threads
        this.sem.wait();

        // Watching works without it, until fseventsd restarts.
        let _ = std::thread::Builder::new()
            .name("fseventsd exit".into())
            .stack_size(256 * 1024)
            .spawn(move || this.daemon_thread_loop());
        Ok(this)
    }

    fn enqueue_task_concurrent(&self, task: Task) {
        let cf = CoreFoundation::get();
        self.tasks.push(Box::new(ConcurrentTask {
            task,
            next: bun_threading::Link::new(),
        }));
        let signal_source = self.signal_source.load(Ordering::Relaxed);
        let loop_ = self.loop_.load(Ordering::Acquire);
        // SAFETY: CF fn pointers loaded via dlsym; handles valid per above.
        unsafe {
            (cf.run_loop_source_signal)(signal_source);
            (cf.run_loop_wake_up)(loop_);
        }
    }

    // Runs in CF thread, when there're events in FSEventStream. Body discharges
    // its own preconditions; safe `extern "C" fn` coerces to the
    // `FSEventStreamCallback` pointer type.
    extern "C" fn events_cb(
        _: FSEventStreamRef,
        info: *mut c_void,
        num_events: usize,
        event_paths: *mut c_void,
        event_flags: *mut FSEventStreamEventFlags,
        _: *mut FSEventStreamEventId,
    ) {
        let paths_ptr = event_paths as *const *const c_char;
        // SAFETY: event_paths is a `char **` of length num_events per FSEvents API
        let paths = unsafe { bun_core::ffi::slice(paths_ptr, num_events) };
        // SAFETY: event_flags is an array of length num_events per FSEvents API
        let event_flags = unsafe { bun_core::ffi::slice(event_flags.cast_const(), num_events) };

        if info.addr() >> INDEX_BITS != DAEMON_RESTARTS.load(Ordering::SeqCst) {
            return;
        }
        let index = info.addr() & ((1 << INDEX_BITS) - 1);

        for watcher in PathWatcherManager::lock().watchers_of_stream(index) {
            let watcher_path = watcher.path.as_bytes();

            for (i, path_ptr) in paths.iter().enumerate() {
                let mut flags = event_flags[i];
                // SAFETY: each path_ptr is a NUL-terminated C string from FSEvents
                let mut path = unsafe { bun_core::ffi::cstr(*path_ptr) }.to_bytes();
                // Filter out paths that are outside watcher's request
                let Some(rest) = path.strip_prefix(watcher_path) else {
                    continue;
                };
                if !matches!(rest.first(), None | Some(b'/')) && !watcher_path.ends_with(b"/") {
                    continue;
                }
                let kind = match flags & K_FS_EVENT_STREAM_EVENT_FLAG_ITEM_IS_DIR {
                    0 => WatchItemKind::File,
                    _ => WatchItemKind::Directory,
                };

                // Remove common prefix, unless the watched folder is "/"
                if !matches!(watcher_path, [b'/']) {
                    path = &path[watcher_path.len()..];

                    // Ignore events with path equal to directory itself
                    if path.len() <= 1 && kind == WatchItemKind::Directory {
                        continue;
                    }

                    if path.is_empty() {
                        // Since we're using fsevents to watch the file itself watcher_path == path, and we now need to get the basename of the file back
                        let basename = bun_core::strings::last_index_of_char(watcher_path, b'/')
                            .unwrap_or(watcher_path.len());
                        path = &watcher_path[basename..];
                        // Created and Removed seem to be always set, but don't make sense
                        flags &= !K_FS_EVENTS_RENAMED;
                    }

                    if path.first() == Some(&b'/') {
                        // Skip forward slash
                        path = &path[1..];
                    }
                }

                // Do not emit events from subdirectories (without option set)
                if path.is_empty()
                    || (bun_core::strings::index_of_char_usize(path, b'/').is_some()
                        && !watcher.recursive)
                {
                    continue;
                }

                let mut is_rename = true;

                if (flags & K_FS_EVENTS_RENAMED) == 0 {
                    if (flags & K_FS_EVENTS_MODIFIED) != 0 || kind == WatchItemKind::File {
                        is_rename = false;
                    }
                }

                let event_type: WatchEventKind = if is_rename {
                    WatchEventKind::Rename
                } else {
                    WatchEventKind::Change
                };
                watcher.emit(event_type, path, kind);
            }
            watcher.flush();
        }
    }

    // Runs on CF Thread
    fn schedule(&self) {
        if self.state.lock().phase == Phase::ShutDown {
            return;
        }
        // Before `streams` is taken, so that the process does not exit in the middle of `dlopen`.
        CoreServices::get();
        // Not held while the streams are rebuilt, which is slow: `reschedule` takes it on the JS thread.
        let mut state = self.state.lock();
        if state.phase == Phase::ShutDown {
            return;
        }
        state.phase = Phase::Idle;
        let previous = state.streams.take();
        drop(state);
        drop(previous);

        let count = PathWatcherManager::lock().stream_count();
        let streams = (0..count).filter_map(|i| self.start_stream(i)).collect();
        let mut state = self.state.lock();
        if state.phase == Phase::ShutDown {
            // `shutdown` did not wait, so no callback may run any more.
            drop(state);
            loop {
                std::thread::park();
            }
        }
        state.streams = Some(streams);
    }

    // Runs on CF Thread, after fseventsd has exited
    fn retire_streams(&self) {
        DAEMON_RESTARTS.fetch_add(1, Ordering::SeqCst);
        if let Some(streams) = &mut self.state.lock().streams {
            // Never released: native code that runs the main thread's run loop can make FSEvents use them there at any time.
            core::mem::take(streams).leak();
        }
    }

    // Runs on CF Thread, once there is a new fseventsd
    fn reconnect(&self) {
        for _ in 0..RECONNECT_TIMEOUT.as_millis() / RETRY_INTERVAL.as_millis() {
            self.schedule();
            if self.has_all_streams() {
                break;
            }
            // Every process is connecting to it at once.
            std::thread::sleep(RETRY_INTERVAL);
        }
        if self.state.lock().phase == Phase::ShutDown {
            return;
        }
        let manager = PathWatcherManager::lock();
        for index in 0..manager.stream_count() {
            for watcher in manager.watchers_of_stream(index) {
                watcher.emit_overflow();
                watcher.flush();
            }
        }
    }

    /// None is needed after `shutdown`.
    fn has_all_streams(&self) -> bool {
        let manager = PathWatcherManager::lock();
        let needed = (0..manager.stream_count())
            .filter(|&index| manager.watchers_of_stream(index).next().is_some())
            .count();
        drop(manager);
        let state = self.state.lock();
        state.phase == Phase::ShutDown
            || (state.streams.as_ref()).is_some_and(|it| it.len() >= needed)
    }

    fn start_stream(&self, index: usize) -> Option<StartedStream> {
        let cf = CoreFoundation::get();
        let cs = CoreServices::get();

        // SAFETY: all CF/CS calls below operate on handles we own
        unsafe {
            let manager = PathWatcherManager::lock();
            let mut paths = StreamPaths {
                strings: Vec::new(),
                array: ptr::null_mut(),
            };
            for watcher in manager.watchers_of_stream(index) {
                // A FIFO is watched through its directory, so that nothing has to open it.
                let parent = watcher
                    .is_fifo
                    .then(|| bun_paths::dirname(watcher.path.as_bytes()).map(ZBox::from_bytes))
                    .flatten();
                // SAFETY: a `ZBox` is NUL-terminated.
                paths
                    .strings
                    .push((cf.string_create_with_file_system_representation)(
                        ptr::null_mut(),
                        parent.as_ref().unwrap_or(&watcher.path).as_ptr().cast(),
                    ));
            }
            drop(manager);
            if paths.strings.is_empty() {
                return None;
            }

            paths.array = (cf.array_create)(
                ptr::null_mut(),
                paths.strings.as_mut_ptr(),
                paths.strings.len() as CFIndex,
                ptr::null(),
            );
            let latency: CFAbsoluteTime = 0.05;
            // Explanation of selected flags:
            // 1. NoDefer - without this flag, events that are happening continuously
            //    (i.e. each event is happening after time interval less than `latency`,
            //    counted from previous event), will be deferred and passed to callback
            //    once they'll either fill whole OS buffer, or when this continuous stream
            //    will stop (i.e. there'll be delay between events, bigger than
            //    `latency`).
            //    Specifying this flag will invoke callback after `latency` time passed
            //    since event.
            // 2. FileEvents - fire callback for file changes too (by default it is firing
            //    it only for directory changes).
            //
            let flags: FSEventStreamCreateFlags = (K_FS_EVENT_STREAM_CREATE_FLAG_NO_DEFER
                | K_FS_EVENT_STREAM_CREATE_FLAG_FILE_EVENTS)
                as FSEventStreamCreateFlags;

            //
            // NOTE: It might sound like a good idea to remember last seen StreamEventId,
            // but in reality one dir might have last StreamEventId less than, the other,
            // that is being watched now. Which will cause FSEventStream API to report
            // changes to files from the past.
            //
            let mut context = FSEventStreamContext {
                version: 0,
                info: ptr::without_provenance_mut(
                    (DAEMON_RESTARTS.load(Ordering::SeqCst) << INDEX_BITS) | index,
                ),
                retain: ptr::null(),
                release: ptr::null(),
                copy_description: ptr::null(),
            };
            let r#ref = (cs.fs_event_stream_create)(
                ptr::null_mut(),
                Self::events_cb,
                (&raw mut context).cast(),
                paths.array,
                cs.k_fs_event_stream_event_id_since_now,
                latency,
                flags,
            );
            let Some(stream) = NonNull::new(r#ref).map(EventStream) else {
                // FSEventStreamCreate can fail under rapid stream churn (resource
                // exhaustion); passing NULL into ScheduleWithRunLoop crashes the CF thread.
                return None;
            };

            (cs.fs_event_stream_schedule_with_run_loop)(
                r#ref,
                self.loop_.load(Ordering::Relaxed),
                *cf.run_loop_default_mode,
            );
            if (cs.fs_event_stream_start)(r#ref) == 0 {
                return None;
            }
            Some(StartedStream {
                stream,
                _paths: paths,
            })
        }
    }

    fn reschedule(&'static self) {
        let mut state = self.state.lock();
        if state.phase != Phase::Idle {
            return;
        }
        state.phase = Phase::Scheduled;
        self.enqueue_task_concurrent(Task::new(self, FSEventsLoop::schedule));
    }

    // Runs on CF loop to close the loop
    fn stop(&self) {
        let cf = CoreFoundation::get();
        // SAFETY: runs on the CF thread — this is our own run loop.
        unsafe { (cf.run_loop_stop)(self.loop_.load(Ordering::Relaxed)) };
    }

    /// No callback runs after this returns. A CF thread that is rebuilding the streams is left running, and parks afterwards.
    fn shutdown(&'static self) {
        let Some(thread) = self.thread.lock().take() else {
            return; // already shut down
        };
        let mut state = self.state.lock();
        // From here on `reschedule` returns before it signals `signal_source` and `loop_`, released below.
        state.phase = Phase::ShutDown;
        if state.streams.is_none() {
            return;
        }
        drop(state);
        // signal close and wait
        self.enqueue_task_concurrent(Task::new(self, FSEventsLoop::stop));
        let _ = thread.join();

        let cf = CoreFoundation::get();
        let loop_ = self.loop_.swap(ptr::null_mut(), Ordering::Relaxed);
        debug_assert!(!loop_.is_null());
        // SAFETY: retained in `cf_thread_loop`; sole owner after join.
        unsafe { (cf.release)(loop_) };

        let signal_source = self.signal_source.swap(ptr::null_mut(), Ordering::Relaxed);
        debug_assert!(!signal_source.is_null());
        // SAFETY: signal_source is a valid CF object until released here
        unsafe { (cf.release)(signal_source) };
    }
}

pub(crate) fn start() -> crate::Result<()> {
    if FSEVENTS_DEFAULT_LOOP.get().is_some() {
        return Ok(());
    }
    let _guard = FSEVENTS_DEFAULT_LOOP_MUTEX.lock_guard();
    if FSEVENTS_DEFAULT_LOOP.get().is_none() {
        let _ = FSEVENTS_DEFAULT_LOOP.set(FSEventsLoop::init()?);
        bun_core::Global::add_pre_exit_callback(close_and_wait_on_exit);
    }
    Ok(())
}

/// Rebuilds the streams for the paths that are watched now.
pub(crate) fn reschedule() {
    FSEVENTS_DEFAULT_LOOP.wait().reschedule();
}

extern "C" fn close_and_wait_on_exit() {
    close_and_wait()
}

fn close_and_wait() {
    if let Some(&loop_) = FSEVENTS_DEFAULT_LOOP.get() {
        let _guard = FSEVENTS_DEFAULT_LOOP_MUTEX.lock_guard();
        loop_.shutdown();
    }
}
