use core::cell::Cell;

use bun_jsc::bindgen::{JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper};
use bun_jsc::call_frame::ArgumentsSlice;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSGlobalObject, JSPromise, JSValue, JsCell, JsResult, SysErrorJsc as _};
use bun_sys::{Fd, Maybe};
use bun_sys_jsc::{FdJsc as _, SystemErrorJsc as _};

use crate::generated_bindgen::node_fs_binding::RmOptions;
use crate::node::ThreadIsolated;
use crate::node::fs::{
    self, AsyncCpTask, AsyncReaddirRecursiveTask, Flavor, FsArgument, FsReturn, NodeFS,
    NodeFSDispatch, NodeFSFunctionEnum, Op, args, async_, move_waiting_descriptors, ret,
};

// The (`args::*`, `ret::*`, `NodeFS::<method>`, `async_::*`) quadruples are
// spelled out once in `node_fs.rs` (the `NodeFS::dispatch` table +
// `async_::*` aliases) and reused here via the `node_fs_bindings!` macro at
// the bottom of this file.

/// Returns bindings to call jsc.Node.fs.NodeFS.<function>.
/// Async calls use a thread pool.

fn run_sync_with<R: FsReturn, A: FsArgument>(
    cx: &mut JsScope<'_>,
    args: &[JsLocal<'_>],
    dispatch: impl FnOnce(&A) -> Maybe<R>,
) -> JsResult<JSValue> {
    let global = cx.global();
    let vm: &VirtualMachine = global.bun_vm();
    let mut slice = ArgumentsSlice::init(vm, JsLocal::to_js_slice(args));
    let args = <A as FsArgument>::from_js(global, &mut slice)?;
    move_waiting_descriptors();
    match dispatch(&args) {
        Err(err) => Err(global.throw_value(err.to_js(global))),
        Ok(res) => res.fs_to_js(global),
    }
}

/// `Bindings(FunctionEnum).runSync`.
fn run_sync<R: FsReturn, A: FsArgument, const F: NodeFSFunctionEnum>(
    this: &Binding,
    cx: &mut JsScope<'_>,
    args: &[JsLocal<'_>],
) -> JsResult<JSValue>
where
    Op<{ F }>: NodeFSDispatch<R, A>,
{
    // R-2: `JsCell::with_mut` scopes the `&mut NodeFS` to the blocking
    // syscall; `dispatch` never re-enters JS, and `Maybe<R>` is fully owned
    // (`sys::Error.path` is `Box<[u8]>`, not a borrow into `sync_error_buf`).
    run_sync_with::<R, A>(cx, args, |args| {
        this.node_fs
            .with_mut(|nfs| NodeFS::dispatch::<R, A, F>(nfs, args, Flavor::Sync))
    })
}

/// A synchronous `node:fs` function for compiled code. It has no binding object and uses the `NodeFS` of the VM.
fn run_sync_function<R: FsReturn, A: FsArgument, const F: NodeFSFunctionEnum>(
    cx: &mut JsScope<'_>,
    args: &[JsLocal<'_>],
) -> JsResult<JSValue>
where
    Op<{ F }>: NodeFSDispatch<R, A>,
{
    let vm = cx.global().bun_vm();
    run_sync_with::<R, A>(cx, args, |args| {
        crate::jsc_hooks::with_node_fs(vm, |node_fs| {
            node_fs.vm = Some(vm);
            NodeFS::dispatch::<R, A, F>(node_fs, args, Flavor::Sync)
        })
    })
}

macro_rules! sync_functions {
    ( $( $name:ident => $F:ident, $Args:ty, $Ret:ty ; )* ) => {
        $(
            pub(crate) fn $name(cx: &mut JsScope<'_>, args: &[JsLocal<'_>]) -> JsResult<JSValue> {
                run_sync_function::<$Ret, $Args, { NodeFSFunctionEnum::$F }>(cx, args)
            }
        )*
    };
}

sync_functions! {
    append_file_sync => AppendFile, args::AppendFile<'static>, ret::AppendFile;
    chmod_sync       => Chmod,      args::Chmod<'static>,      ret::Chmod;
    close_sync       => Close,      args::Close,               ret::Close;
    exists_sync      => Exists,     args::Exists<'static>,     ret::Exists;
    fstat_sync       => Fstat,      args::Fstat,               ret::Fstat;
    lstat_sync       => Lstat,      args::Lstat<'static>,      ret::Lstat;
    readdir_sync     => Readdir,    args::Readdir<'static>,    ret::Readdir;
    read_file_sync   => ReadFile,   args::ReadFile<'static>,   ret::ReadFile;
    stat_sync        => Stat,       args::Stat<'static>,       ret::Stat;
}

/// Which arm of an async binding was called.
#[derive(Clone, Copy)]
enum AsyncArm {
    /// `node:fs/promises`: returns a promise.
    Promise,
    /// Argument 0 is the callback. `fs.promises` forwards user arguments, so a trailing function cannot mark this arm.
    Callback,
}

/// The arguments of the operation, and the callback for [`AsyncArm::Callback`].
fn split_callback<'a>(
    global: &JSGlobalObject,
    args: &'a [JsLocal<'_>],
    arm: AsyncArm,
) -> JsResult<(Option<JSValue>, &'a [JSValue])> {
    let arguments = JsLocal::to_js_slice(args);
    match arm {
        AsyncArm::Promise => Ok((None, arguments)),
        AsyncArm::Callback => match arguments.split_first() {
            Some((callback, rest)) if callback.is_callable() => Ok((Some(*callback), rest)),
            _ => Err(global.throw_invalid_arguments(format_args!("callback must be a function"))),
        },
    }
}

/// `Bindings(FunctionEnum).runAsync` for every operation except `.cp` /
/// `.readdir` (those have bespoke entry points below).
fn run_async<A: FsArgument>(
    cx: &mut JsScope<'_>,
    args: &[JsLocal<'_>],
    arm: AsyncArm,
    schedule: fn(
        &bun_jsc::JsThread<'_>,
        ThreadIsolated<A>,
        &VirtualMachine,
        Option<JSValue>,
    ) -> JSValue,
) -> JsResult<JSValue> {
    let cx = cx.js_thread();
    let global = cx.global();
    let (callback, arguments) = split_callback(global, args, arm)?;
    let args = match parse_async_args::<A>(global, arguments)? {
        ParsedAsyncArgs::Args(args) => args,
        ParsedAsyncArgs::Rejected(error) => return reject_before_schedule(global, callback, error),
    };
    let vm: &VirtualMachine = global.bun_vm();
    move_waiting_descriptors();
    Ok(schedule(&cx, args, vm, callback))
}

enum ParsedAsyncArgs<A> {
    Args(ThreadIsolated<A>),
    /// The operation fails without being scheduled (an aborted signal, a path that is too long).
    Rejected(JSValue),
}

/// Parses an async binding's arguments. A validation error is thrown, as node does for both arms.
fn parse_async_args<A: FsArgument>(
    global: &JSGlobalObject,
    arguments: &[JSValue],
) -> JsResult<ParsedAsyncArgs<A>> {
    let vm: &VirtualMachine = global.bun_vm();
    let mut slice = ArgumentsSlice::init(vm, arguments);
    let args = A::from_js_async(global, &mut slice)?;

    if A::HAVE_ABORT_SIGNAL {
        if let Some(abort_error) = args
            .signal()
            .and_then(|signal| signal.node_abort_error_if_aborted(global))
        {
            return Ok(ParsedAsyncArgs::Rejected(abort_error));
        }
    }
    if let Some(err) = slice.deferred_error.take() {
        return Ok(ParsedAsyncArgs::Rejected((*err).to_error_instance(global)));
    }
    Ok(ParsedAsyncArgs::Args(args))
}

/// An error found before scheduling.
fn reject_before_schedule(
    global: &JSGlobalObject,
    callback: Option<JSValue>,
    error: JSValue,
) -> JsResult<JSValue> {
    match callback {
        None => Ok(JSPromise::rejected_promise(global, error).to_js()),
        Some(callback) => {
            JSValue::call_next_tick_1(callback, global, error)?;
            Ok(JSValue::UNDEFINED)
        }
    }
}

// Every JS-exposed binding takes `&self`; the
// single mutable field `node_fs` is wrapped in `JsCell` so the
// `sync_error_buf` scratch buffer and `&mut NodeFS` syscall dispatches are
// projected through interior mutability instead of `&mut Binding`.
pub(crate) struct Binding {
    pub(crate) node_fs: JsCell<NodeFS>,
}

impl Drop for Binding {
    fn drop(&mut self) {
        let path = &self.node_fs.get().sync_error_buf;
        bun_core::asan::unregister_root_region((&raw const *path).cast(), size_of_val(path));
    }
}

impl Binding {
    pub(crate) fn get_dirent(&self, cx: &mut JsScope<'_>) -> JSValue {
        crate::node::Dirent::get_constructor(cx.global())
    }

    pub(crate) fn get_stats(&self, cx: &mut JsScope<'_>) -> JSValue {
        crate::node::StatsSmall::get_constructor(cx.global())
    }

    // ── Hand-written bindings for ops outside `NodeFSFunctionEnum` ────────

    /// `callAsync(.cp)`.
    pub(crate) fn cp(&self, cx: &mut JsScope<'_>, args: &[JsLocal<'_>]) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global = cx.global();
        let arguments = JsLocal::to_js_slice(args);
        let cp_args = match parse_async_args::<args::Cp<'static>>(global, arguments)? {
            ParsedAsyncArgs::Args(args) => args,
            ParsedAsyncArgs::Rejected(error) => return reject_before_schedule(global, None, error),
        };
        let vm: &VirtualMachine = global.bun_vm();
        Ok(AsyncCpTask::create(&cx, cp_args, vm))
    }

    /// `callSync(.cp)`.
    pub(crate) fn cp_sync(&self, cx: &mut JsScope<'_>, args: &[JsLocal<'_>]) -> JsResult<JSValue> {
        let global = cx.global();
        let vm: &VirtualMachine = global.bun_vm();
        let mut slice = ArgumentsSlice::init(vm, JsLocal::to_js_slice(args));

        // `defer args.deinit()` → `Drop` on `cp_args` (its `PathLike` fields).
        let cp_args = args::Cp::from_js(global, &mut slice)?;

        // R-2: blocking syscall — `&mut NodeFS` scoped to the call, no JS re-entry.
        match self.node_fs.with_mut(|nfs| nfs.cp(&cp_args, Flavor::Sync)) {
            Err(ref err) => Err(global.throw_value(err.to_js(global))),
            Ok(()) => Ok(JSValue::UNDEFINED),
        }
    }

    /// `callAsync(.readdir)` — `args.recursive` selects
    /// `AsyncReaddirRecursiveTask` instead of the generic `AsyncFSTask`.
    pub(crate) fn readdir(&self, cx: &mut JsScope<'_>, args: &[JsLocal<'_>]) -> JsResult<JSValue> {
        self.run_readdir(cx, args, AsyncArm::Promise)
    }

    pub(crate) fn readdir_cb(
        &self,
        cx: &mut JsScope<'_>,
        args: &[JsLocal<'_>],
    ) -> JsResult<JSValue> {
        self.run_readdir(cx, args, AsyncArm::Callback)
    }

    fn run_readdir(
        &self,
        cx: &mut JsScope<'_>,
        args: &[JsLocal<'_>],
        arm: AsyncArm,
    ) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global = cx.global();
        let (callback, arguments) = split_callback(global, args, arm)?;
        let rd_args = match parse_async_args::<args::Readdir<'static>>(global, arguments)? {
            ParsedAsyncArgs::Args(args) => args,
            ParsedAsyncArgs::Rejected(error) => {
                return reject_before_schedule(global, callback, error);
            }
        };
        let vm: &VirtualMachine = global.bun_vm();
        // /$bunfs/ is in-memory; readdir_inner handles it (recursive included).
        let is_bunfs = bun_standalone_graph::Graph::get_ref()
            .is_some_and(|graph| graph.owns_directory(rd_args.path.slice()));
        if rd_args.recursive && !is_bunfs {
            return Ok(AsyncReaddirRecursiveTask::create(
                &cx, &rd_args, vm, callback,
            ));
        }
        Ok(async_::Readdir::schedule(&cx, rd_args, vm, callback))
    }

    /// `callSync(.watch)` — `args::Watch` borrows `globalThis` so it can't go
    /// through `FsArgument`/`dispatch`; call the inherent method directly.
    pub(crate) fn watch(&self, cx: &mut JsScope<'_>, args: &[JsLocal<'_>]) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global = cx.global();
        let mut slice = ArgumentsSlice::init(cx.vm(), JsLocal::to_js_slice(args));

        let watch_args = fs::Watcher::Arguments::from_js(&cx, &mut slice)?;

        // R-2: `NodeFS::watch` only reads `self.vm` (no scratch-buffer write);
        // scoped via `with_mut` so the borrow cannot outlive the call.
        match self
            .node_fs
            .with_mut(|nfs| nfs.watch(watch_args, Flavor::Sync))
        {
            Err(ref err) => Err(global.throw_value(err.to_js(global))),
            Ok(res) => Ok(res),
        }
    }

    /// `callSync(.watchFile)`.
    pub(crate) fn watch_file(
        &self,
        cx: &mut JsScope<'_>,
        args: &[JsLocal<'_>],
    ) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global = cx.global();
        let mut slice = ArgumentsSlice::init(cx.vm(), JsLocal::to_js_slice(args));

        let wf_args = fs::StatWatcher::Arguments::from_js(&cx, &mut slice)?;

        match self
            .node_fs
            .with_mut(|nfs| nfs.watch_file(wf_args, Flavor::Sync))
        {
            Err(ref err) => Err(global.throw_value(err.to_js(global))),
            Ok(res) => Ok(res),
        }
    }
}

/// Generates the sync, promise and callback member of each op.
/// Each row supplies the `(args, ret, NodeFSFunctionEnum)` triple for one op.
macro_rules! node_fs_bindings {
    ( $( $sync:ident / $async_:ident / $callback:ident => $F:ident, $Args:ty, $Ret:ty ; )* ) => {
        impl Binding {
            $(
                pub(crate) fn $sync(
                    &self,
                    cx: &mut JsScope<'_>,
                    args: &[JsLocal<'_>],
                ) -> JsResult<JSValue> {
                    run_sync::<$Ret, $Args, { NodeFSFunctionEnum::$F }>(self, cx, args)
                }
                pub(crate) fn $async_(
                    &self,
                    cx: &mut JsScope<'_>,
                    args: &[JsLocal<'_>],
                ) -> JsResult<JSValue> {
                    run_async::<$Args>(cx, args, AsyncArm::Promise, async_::$F::schedule)
                }
                pub(crate) fn $callback(
                    &self,
                    cx: &mut JsScope<'_>,
                    args: &[JsLocal<'_>],
                ) -> JsResult<JSValue> {
                    run_async::<$Args>(cx, args, AsyncArm::Callback, async_::$F::schedule)
                }
            )*
        }
    };
}

#[rustfmt::skip]
node_fs_bindings! {
    access_sync          / access          / access_cb          => Access,            args::Access<'static>,     ret::Access;
    append_file_sync     / append_file     / append_file_cb     => AppendFile,        args::AppendFile<'static>, ret::AppendFile;
    close_sync           / close           / close_cb           => Close,             args::Close,               ret::Close;
    copy_file_sync       / copy_file       / copy_file_cb       => CopyFile,          args::CopyFile<'static>,   ret::CopyFile;
    exists_sync          / exists          / exists_cb          => Exists,            args::Exists<'static>,     ret::Exists;
    chown_sync           / chown           / chown_cb           => Chown,             args::Chown<'static>,      ret::Chown;
    chmod_sync           / chmod           / chmod_cb           => Chmod,             args::Chmod<'static>,      ret::Chmod;
    fchmod_sync          / fchmod          / fchmod_cb          => Fchmod,            args::FChmod,              ret::Fchmod;
    fchown_sync          / fchown          / fchown_cb          => Fchown,            args::Fchown,              ret::Fchown;
    fstat_sync           / fstat           / fstat_cb           => Fstat,             args::Fstat,               ret::Fstat;
    fsync_sync           / fsync           / fsync_cb           => Fsync,             args::Fsync,               ret::Fsync;
    ftruncate_sync       / ftruncate       / ftruncate_cb       => Ftruncate,         args::FTruncate,           ret::Ftruncate;
    futimes_sync         / futimes         / futimes_cb         => Futimes,           args::Futimes,             ret::Futimes;
    lchmod_sync          / lchmod          / lchmod_cb          => Lchmod,            args::LCHmod<'static>,     ret::Lchmod;
    lchown_sync          / lchown          / lchown_cb          => Lchown,            args::LChown<'static>,     ret::Lchown;
    link_sync            / link            / link_cb            => Link,              args::Link<'static>,       ret::Link;
    lstat_sync           / lstat           / lstat_cb           => Lstat,             args::Lstat<'static>,      ret::Lstat;
    mkdir_sync           / mkdir           / mkdir_cb           => Mkdir,             args::Mkdir<'static>,      ret::Mkdir;
    mkdtemp_sync         / mkdtemp         / mkdtemp_cb         => Mkdtemp,           args::MkdirTemp<'static>,  ret::Mkdtemp;
    open_sync            / open            / open_cb            => Open,              args::Open<'static>,       ret::Open;
    read_sync            / read            / read_cb            => Read,              args::Read,                ret::Read;
    write_sync           / write           / write_cb           => Write,             args::Write<'static>,      ret::Write;
    read_file_sync       / read_file       / read_file_cb       => ReadFile,          args::ReadFile<'static>,   ret::ReadFile;
    write_file_sync      / write_file      / write_file_cb      => WriteFile,         args::WriteFile<'static>,  ret::WriteFile;
    readlink_sync        / readlink        / readlink_cb        => Readlink,          args::Readlink<'static>,   ret::Readlink;
    rm_sync              / rm              / rm_cb              => Rm,                args::Rm<'static>,         ret::Rm;
    rmdir_sync           / rmdir           / rmdir_cb           => Rmdir,             args::RmDir<'static>,      ret::Rmdir;
    realpath_sync        / realpath        / realpath_cb        => RealpathNonNative, args::Realpath<'static>,   ret::Realpath;
    realpath_native_sync / realpath_native / realpath_native_cb => Realpath,          args::Realpath<'static>,   ret::Realpath;
    rename_sync          / rename          / rename_cb          => Rename,            args::Rename<'static>,     ret::Rename;
    stat_sync            / stat            / stat_cb            => Stat,              args::Stat<'static>,       ret::Stat;
    statfs_sync          / statfs          / statfs_cb          => Statfs,            args::StatFS<'static>,     ret::StatFS;
    symlink_sync         / symlink         / symlink_cb         => Symlink,           args::Symlink<'static>,    ret::Symlink;
    truncate_sync        / truncate        / truncate_cb        => Truncate,          args::Truncate<'static>,   ret::Truncate;
    unlink_sync          / unlink          / unlink_cb          => Unlink,            args::Unlink<'static>,     ret::Unlink;
    utimes_sync          / utimes          / utimes_cb          => Utimes,            args::Utimes<'static>,     ret::Utimes;
    lutimes_sync         / lutimes         / lutimes_cb         => Lutimes,           args::Lutimes<'static>,    ret::Lutimes;
    writev_sync          / writev          / writev_cb          => Writev,            args::Writev,              ret::Writev;
    readv_sync           / readv           / readv_cb           => Readv,             args::Readv,               ret::Readv;
    fdatasync_sync       / fdatasync       / fdatasync_cb       => Fdatasync,         args::FdataSync,           ret::Fdatasync;
}

// `readdirSync` goes through the generic sync path; only the async side is
// special-cased above.
impl Binding {
    pub(crate) fn readdir_sync(
        &self,
        cx: &mut JsScope<'_>,
        args: &[JsLocal<'_>],
    ) -> JsResult<JSValue> {
        run_sync::<ret::Readdir, args::Readdir<'static>, { NodeFSFunctionEnum::Readdir }>(
            self, cx, args,
        )
    }
    // pub const statfs = callAsync(.statfs);
    // pub const statfsSync = callSync(.statfs);
}

pub(crate) fn binding<'a>(cx: &mut JsScope<'a>) -> JsWrapper<'a, Binding> {
    let wrapper = Binding {
        node_fs: JsCell::new(NodeFS {
            vm: Some(cx.global().bun_vm()),
            ..Default::default()
        }),
    }
    .into_js(&cx.heap);
    let binding = wrapper.payload_guard();
    let path = &binding.node_fs.get().sync_error_buf;
    // LSAN does not scan the JS heap, and the VM that runs macros is never torn down.
    bun_core::asan::register_root_region((&raw const *path).cast(), size_of_val(path));
    wrapper
}

/// `fs.promises.open()`: `fs.open()` whose descriptor a [`FileHandleFd`] owns from the start.
pub(crate) fn open_file_handle(cx: &mut JsScope<'_>, args: &[JsLocal<'_>]) -> JsResult<JSValue> {
    run_async::<args::Open<'static>>(
        cx,
        args,
        AsyncArm::Promise,
        async_::OpenFileHandle::schedule,
    )
}

/// Owns the descriptor of a `FileHandle` of `node:fs/promises`, as the native `FileHandle` of Node.js does. A
/// descriptor that script has not taken back with `release()` is closed when the object is collected, or when the
/// heap of its thread is destroyed: a Worker that exits leaves no `FileHandle` open.
pub(crate) struct FileHandleFd {
    fd: Cell<Option<Fd>>,
    /// What was opened, for [`FileHandleCollected`]. Empty for a descriptor that was adopted.
    path: Box<[u8]>,
}

impl FileHandleFd {
    /// The object for what `fs.promises.open()` opened. On Windows the number it gives script is the C runtime's.
    pub(crate) fn create(
        global: &JSGlobalObject,
        file: bun_sys::File,
        path: Box<[u8]>,
    ) -> JsResult<JSValue> {
        let number = file.into_raw().to_js(global);
        let Some(fd) = Fd::from_js(number) else {
            // There was no room for it in the table of the C runtime, and `to_js` threw that.
            return Err(bun_jsc::JsError::Thrown);
        };
        let owner = Self {
            fd: Cell::new(Some(fd)),
            path,
        };
        Ok(owner.into_js_wrapper(global).to_js())
    }

    pub(crate) fn get_fd(&self) -> i32 {
        self.fd.get().map_or(-1, Fd::crt)
    }

    /// The number, which is from here on closed by whom script gives it to. -1 if it was given before.
    pub(crate) fn release(&self) -> i32 {
        self.fd.take().map_or(-1, Fd::crt)
    }
}

impl Drop for FileHandleFd {
    fn drop(&mut self) {
        let Some(fd) = self.fd.take() else { return };
        bun_jsc::close_fd_of_script(fd);
        FileHandleCollected::schedule(fd, core::mem::take(&mut self.path));
    }
}

/// A [`FileHandleFd`] for a descriptor that has its number already: a `FileHandle` that arrives from another thread,
/// or one that takes its descriptor back because the transfer failed.
pub(crate) fn adopt_file_handle<'a>(heap: &JsHeap<'a>, fd: i32) -> JsWrapper<'a, FileHandleFd> {
    let fd = Fd::from_crt(fd);
    if let Some(worker) = VirtualMachine::get().worker_ref() {
        worker.take_fd_in_transit(fd);
    }
    let owner = FileHandleFd {
        fd: Cell::new(Some(fd)),
        path: Box::default(),
    };
    owner.into_js(heap)
}

/// The error for a `FileHandle` that was collected before it was closed. Node's `~FileHandle` throws it from an
/// immediate and not from the collection, and so does this.
pub(crate) struct FileHandleCollected {
    fd: i32,
    path: Box<[u8]>,
}

impl bun_event_loop::BoxedTask for FileHandleCollected {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::FileHandleCollected;
    fn release_unrun(self: Box<Self>) {}
    /// The error is the thread's, like any that nothing caught.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl FileHandleCollected {
    fn schedule(fd: Fd, path: Box<[u8]>) {
        let event_loop = VirtualMachine::get().event_loop();
        // A thread that is ending closes what its script left open, and reports nothing.
        if event_loop.is_closed_for_tasks() {
            return;
        }
        let collected = Box::new(Self { fd: fd.crt(), path });
        event_loop.enqueue_task(bun_event_loop::Task::new::<Self>(collected));
    }

    pub(crate) fn report(self: Box<Self>, global: &JSGlobalObject) -> JsResult<()> {
        // https://github.com/nodejs/node/blob/v26.3.0/src/node_file.cc#L389-L396
        const MESSAGE: &str = "A FileHandle object was closed during garbage collection. This used to be allowed with a \
            deprecation warning but is now considered an error. Please close FileHandle objects explicitly. File descriptor: ";
        let code = bun_jsc::ErrorCode::ERR_INVALID_STATE;
        let path = bstr::BStr::new(&self.path);
        Err(if self.path.is_empty() {
            global
                .err(code, format_args!("{MESSAGE}{}", self.fd))
                .throw()
        } else {
            global
                .err(code, format_args!("{MESSAGE}{} ({path})", self.fd))
                .throw()
        })
    }
}

/// Test-only (`bun:internal-for-testing`): run `(path, options)` through the
/// exact argument parser `fs.rm` uses and return the parsed options, so node's
/// `internal/fs/utils` `validateRmOptionsSync` tests exercise the production
/// validation (including its rejection of own-but-`undefined` booleans).
pub(crate) fn rm_options_for_testing(
    cx: &mut JsScope<'_>,
    args: &[JsLocal<'_>],
) -> JsResult<RmOptions> {
    let global = cx.global();
    let vm: &VirtualMachine = global.bun_vm();
    let mut slice = ArgumentsSlice::init(vm, JsLocal::to_js_slice(args));
    let parsed = args::Rm::from_js(global, &mut slice)?;
    Ok(RmOptions {
        retry_delay: parsed.retry_delay,
        max_retries: parsed.max_retries,
        recursive: parsed.recursive,
        force: parsed.force,
    })
}

/// Wraps a raw Win32 `HANDLE` in a CRT fd that takes ownership of it. On error
/// the caller still owns the `HANDLE`.
/// https://github.com/nodejs/node/blob/98dbf6070e8439e530f1678b11962a0f3719e1f6/src/node_file.cc#L5691
pub(crate) fn windows_handle_to_fd(cx: &mut JsScope<'_>, handle: JsLocal<'_>) -> JsResult<i32> {
    let global = cx.global();

    #[cfg(not(windows))]
    {
        let _ = handle;
        return Err(global.throw(format_args!(
            "windowsHandle is not implemented on this platform"
        )));
    }

    #[cfg(windows)]
    {
        // `streams.ts` has already checked `typeof handle === "bigint"`.
        let value = handle.to_js();
        if !value.is_big_int_in_int64_range(i64::MIN, i64::MAX) {
            return Err(global
                .err(
                    bun_jsc::ErrorCode::ERR_OUT_OF_RANGE,
                    format_args!("windowsHandle does not fit into 64 bits"),
                )
                .throw());
        }
        let handle =
            bun_jsc::JSBigInt::from_js(&value).expect("windowsHandle is validated as a bigint");
        let fd =
            bun_sys::windows::open_osfhandle(handle.to_int64() as isize as *mut core::ffi::c_void);
        if fd == -1 {
            let err =
                bun_sys::Error::from_code_int(bun_sys::last_errno(), bun_sys::Tag::_open_osfhandle);
            return Err(global.throw_value(err.to_js(global)));
        }
        Ok(fd)
    }
}

/// Test-only (`bun:internal-for-testing`): run a flags value through the same
/// parser `fs.open` uses and return the numeric O_* mask, so node's
/// `internal/fs/utils` `stringToFlags` tests can assert the production mapping.
pub(crate) fn string_to_flags_for_testing(
    cx: &mut JsScope<'_>,
    flags: JsLocal<'_>,
) -> JsResult<i32> {
    use crate::node::types::FileSystemFlags;
    let flags = FileSystemFlags::from_js(cx.global(), flags.to_js())?.unwrap_or(FileSystemFlags::R);
    // On Windows the internal bun.O bits are POSIX-shaped and translated to the
    // MSVCRT `_O_*` values at the open boundary; node's stringToFlags and
    // fs.constants both speak MSVCRT, so translate here too.
    #[cfg(windows)]
    let bits = bun_sys::windows_format::open_flags::to_uv(flags.as_int());
    #[cfg(not(windows))]
    let bits = flags.as_int();
    Ok(bits)
}

pub(crate) fn create_memfd_for_testing(
    cx: &mut JsScope<'_>,
    size: Option<f64>,
) -> JsResult<Option<i32>> {
    let global = cx.global();
    let Some(size) = size else {
        return Ok(None);
    };

    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    {
        let _ = size;
        return Err(global.throw(format_args!(
            "memfd_create is not implemented on this platform"
        )));
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        match bun_sys::memfd_create(c"my_memfd".into(), bun_sys::MemfdFlags::NonExecutable) {
            Ok(fd) => {
                let _ = bun_sys::ftruncate(fd, size as i64);
                Ok(Some(fd.native() as i32))
            }
            Err(err) => Err(global.throw_value(err.to_js(global))),
        }
    }
}
