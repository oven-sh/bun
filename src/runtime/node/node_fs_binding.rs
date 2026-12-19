use bun_jsc::bindgen::{JsLocal, JsPayload as _, JsScope, JsWrapper};
use bun_jsc::call_frame::ArgumentsSlice;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{
    JSGlobalObject, JSPromise, JSValue, JsError, JsResult, SysErrorJsc as _, bun_string_jsc,
    js_threads,
};
use bun_sys::Maybe;
use bun_sys_jsc::SystemErrorJsc as _;

use crate::generated_bindgen::node_fs_binding::RmOptions;
use crate::node::ThreadIsolated;
use crate::node::fs::{
    self, AsyncCpTask, AsyncReaddirRecursiveTask, Flavor, FsArgument, FsReturn, NodeFS,
    NodeFSDispatch, NodeFSFunctionEnum, Op, args, async_, move_waiting_descriptors, ret,
};
use crate::node::types::PathOrFileDescriptor;

// The (`args::*`, `ret::*`, `NodeFS::<method>`, `async_::*`) quadruples are
// spelled out once in `node_fs.rs` (the `NodeFS::dispatch` table +
// `async_::*` aliases) and reused here via the `node_fs_bindings!` macro at
// the bottom of this file.

unsafe extern "C" {
    /// Only ever true in a compiled program.
    safe fn Bun__AOT__tryThrowWithoutError(global: &JSGlobalObject) -> bool;
}

/// Returns bindings to call jsc.Node.fs.NodeFS.<function>.
/// Async calls use a thread pool.

fn run_sync_with<R: FsReturn, A: FsArgument>(
    cx: &mut JsScope<'_>,
    args: &[JsLocal<'_>],
    may_wait_for_peer: bool,
    dispatch: impl Fn(&mut NodeFS, &A) -> Maybe<R>,
) -> JsResult<JSValue> {
    if js_threads::enabled() {
        return run_sync_with_threads(cx, args, may_wait_for_peer, dispatch);
    }
    let global = cx.global();
    let vm = global.bun_vm();
    let mut slice = ArgumentsSlice::init(vm, JsLocal::to_js_slice(args));
    let args = <A as FsArgument>::from_js(global, &mut slice)?;

    move_waiting_descriptors();
    match dispatch_here(vm, |node_fs| dispatch(node_fs, &args)) {
        Err(_) if Bun__AOT__tryThrowWithoutError(global) => Err(JsError::Thrown),
        Err(err) => Err(global.throw_value(err.to_js(global))),
        Ok(res) => res.fs_to_js(global),
    }
}

/// There is a copy of this for each function, so all that needs neither type is elsewhere.
#[cold]
#[inline(never)]
fn run_sync_with_threads<R: FsReturn, A: FsArgument>(
    cx: &mut JsScope<'_>,
    args: &[JsLocal<'_>],
    may_wait_for_peer: bool,
    dispatch: impl Fn(&mut NodeFS, &A) -> Maybe<R>,
) -> JsResult<JSValue> {
    let global = cx.global();
    let vm = global.bun_vm();
    let arguments = JsLocal::to_js_slice(args);
    let mut slice = ArgumentsSlice::init(vm, arguments);
    // Other threads run script during the call, so buffers are pinned as they are for the thread pool.
    let pins_buffers = lends_buffer(arguments);
    if pins_buffers {
        slice.call = bun_jsc::CallKind::Async {
            deferred_error: None,
        };
    }
    let mut args = <A as FsArgument>::from_js(global, &mut slice)?;
    if pins_buffers {
        throw_deferred_error(global, &mut slice)?;
    }

    move_waiting_descriptors();
    let (mut opened, mut result) = (None, None);
    let elsewhere =
        may_wait_for_peer && js_threads::shares_vm() && !is_brief(vm, &mut args, &mut opened);
    dispatch_with_threads(global, elsewhere, opened, &mut |node_fs| {
        dispatch(node_fs, &args).map(|it| result = Some(it))
    })?;
    let result = result.expect("the call succeeded");
    if pins_buffers {
        args.write_back(result.bytes_read());
    }
    result.fs_to_js(global)
}

#[inline(never)]
fn throw_deferred_error(global: &JSGlobalObject, slice: &mut ArgumentsSlice<'_>) -> JsResult<()> {
    if let bun_jsc::CallKind::Async { deferred_error } = &mut slice.call
        && let Some(err) = deferred_error.take()
    {
        return Err(global.throw_value((*err).to_error_instance(global)));
    }
    Ok(())
}

#[inline(never)]
fn dispatch_with_threads(
    global: &JSGlobalObject,
    elsewhere: bool,
    opened: Opened,
    dispatch: &mut dyn FnMut(&mut NodeFS) -> Maybe<()>,
) -> JsResult<()> {
    let vm = global.bun_vm();
    let result = if elsewhere {
        // SAFETY: the thread pool makes the same calls, with such a `NodeFS`.
        unsafe { js_threads::blocking_elsewhere(|| dispatch(&mut NodeFS::default())) }
    } else {
        js_threads::blocking(|| dispatch_here(vm, dispatch))
    };
    let Err(err) = result else { return Ok(()) };
    if Bun__AOT__tryThrowWithoutError(global) {
        return Err(JsError::Thrown);
    }
    let err = match &opened {
        Some((_, PathOrFileDescriptor::Path(path))) => err.with_path(path.slice()),
        _ => err,
    };
    drop(opened);
    Err(global.throw_value(err.to_js(global)))
}

#[inline(always)]
fn dispatch_here<R>(vm: &'static VirtualMachine, dispatch: impl FnOnce(&mut NodeFS) -> R) -> R {
    crate::jsc_hooks::with_node_fs(vm, |node_fs| {
        node_fs.vm = Some(vm);
        dispatch(node_fs)
    })
}

/// A file, and the argument that its descriptor has replaced.
type Opened = Option<(bun_sys::File, PathOrFileDescriptor<'static>)>;

#[cfg(not(target_os = "linux"))]
fn is_brief(_: &'static VirtualMachine, _: &mut dyn core::any::Any, _: &mut Opened) -> bool {
    false
}

/// `None` for the whole file.
#[cfg(target_os = "linux")]
pub(crate) fn is_short_and_local(fd: bun_sys::Fd, length: Option<u64>) -> bool {
    use bun_sys::local_file::{self, Mount};

    const MAX_LENGTH: u64 = 1 << 20;
    #[thread_local]
    static RECENT: core::cell::Cell<[Option<(Mount, bool)>; 8]> = core::cell::Cell::new([None; 8]);

    let Some((mount, size)) = local_file::mount_and_size_if_regular(fd) else {
        return false;
    };
    if length.unwrap_or(size) > MAX_LENGTH {
        return false;
    }
    let mut recent = RECENT.get();
    if let Some((_, is_local)) = recent.iter().flatten().find(|it| it.0 == mount) {
        return *is_local;
    }
    // SAFETY: it only makes a system call.
    let is_local =
        unsafe { js_threads::blocking_elsewhere(|| local_file::is_on_local_file_system(fd)) };
    recent.rotate_right(1);
    recent[0] = Some((mount, is_local));
    RECENT.set(recent);
    is_local
}

/// Whether the other Threads of the VM can wait for the call, which then cannot be waiting for them.
#[cfg(target_os = "linux")]
fn is_brief(
    vm: &'static VirtualMachine,
    args: &mut dyn core::any::Any,
    opened: &mut Opened,
) -> bool {
    use crate::node::types::PathLikeExt as _;
    use bun_sys::local_file;

    if let Some(read) = args.downcast_ref::<args::Read>() {
        return is_short_and_local(read.fd, Some(read.length));
    }
    if let Some(write) = args.downcast_ref::<args::Write<'static>>() {
        let length = write.length.min(write.buffer.slice().len() as u64);
        return is_short_and_local(write.fd, Some(length));
    }
    let Some(read) = args.downcast_mut::<args::ReadFile<'static>>() else {
        return false;
    };
    let path = match &read.path {
        PathOrFileDescriptor::Fd(fd) => return is_short_and_local(*fd, None),
        PathOrFileDescriptor::Path(path) => path,
    };
    if read.flag.as_int() != bun_sys::O::RDONLY
        || bun_standalone_graph::is_bun_standalone_file_path(path.slice())
    {
        return false;
    }
    *opened = dispatch_here(vm, |node_fs| {
        local_file::find_in_cache(path.slice_z(&mut node_fs.sync_error_buf))
    })
    .filter(|found| is_short_and_local(found.fd(), None))
    .and_then(|found| local_file::reopen_for_reading(&found))
    .map(|file| {
        let path = core::mem::replace(&mut read.path, PathOrFileDescriptor::Fd(file.fd()));
        (file, path)
    });
    opened.is_some()
}

#[inline(never)]
fn lends_buffer(arguments: &[JSValue]) -> bool {
    (arguments.iter()).any(|value| {
        value.is_cell() && (value.js_type().is_array_buffer_like() || value.js_type().is_array())
    })
}

/// `Bindings(FunctionEnum).runSync`.
fn run_sync<R: FsReturn, A: FsArgument, const F: NodeFSFunctionEnum>(
    cx: &mut JsScope<'_>,
    args: &[JsLocal<'_>],
) -> JsResult<JSValue>
where
    Op<{ F }>: NodeFSDispatch<R, A>,
{
    use NodeFSFunctionEnum::{AppendFile, Open, Read, ReadFile, Readv, Write, WriteFile, Writev};
    let may_wait_for_peer = matches!(
        F,
        AppendFile | Open | Read | ReadFile | Readv | Write | WriteFile | Writev
    );
    run_sync_with::<R, A>(cx, args, may_wait_for_peer, |node_fs, args| {
        NodeFS::dispatch::<R, A, F>(node_fs, args, Flavor::Sync)
    })
}

/// The synchronous `node:fs` functions for compiled code, which has no binding object.
macro_rules! sync_functions {
    ( $( $name:ident => $F:ident, $Args:ty, $Ret:ty ; )* ) => {
        $(
            pub(crate) fn $name(cx: &mut JsScope<'_>, args: &[JsLocal<'_>]) -> JsResult<JSValue> {
                run_sync::<$Ret, $Args, { NodeFSFunctionEnum::$F }>(cx, args)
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
    read_file_sync   => ReadFile,   args::ReadFile<'static>,   ret::ReadFileSync;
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

// `run_async` is compiled once for each operation, so what doesn't depend on the operation is not inlined into it.

/// The arguments of the operation, and the callback for [`AsyncArm::Callback`].
#[inline(never)]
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
    move_waiting_descriptors_of_process();
    Ok(schedule(&cx, args, vm, callback))
}

#[inline(never)]
fn move_waiting_descriptors_of_process() {
    move_waiting_descriptors();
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
    let args = match A::from_js_async(global, &mut slice) {
        Ok(args) => args,
        Err(error) => {
            drop_arguments(slice);
            return Err(error);
        }
    };
    let error = take_deferred_error(global, slice);

    if A::HAVE_ABORT_SIGNAL {
        if let Some(abort_error) = args
            .signal()
            .and_then(|signal| signal.node_abort_error_if_aborted(global))
        {
            return Ok(ParsedAsyncArgs::Rejected(abort_error));
        }
    }
    if let Some(error) = error {
        return Ok(ParsedAsyncArgs::Rejected(error));
    }
    Ok(ParsedAsyncArgs::Args(args))
}

#[inline(never)]
fn take_deferred_error(global: &JSGlobalObject, slice: ArgumentsSlice<'_>) -> Option<JSValue> {
    match slice.call {
        bun_jsc::CallKind::Async {
            deferred_error: Some(err),
        } => Some((*err).to_error_instance(global)),
        _ => None,
    }
}

#[inline(never)]
fn drop_arguments(slice: ArgumentsSlice<'_>) {
    drop(slice);
}

/// An error found before scheduling.
#[inline(never)]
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

/// Has no state, since every thread of the realm uses the one object.
pub(crate) struct Binding;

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
        run_sync_with::<(), args::Cp<'static>>(cx, args, false, |node_fs, args| {
            node_fs.cp(args, Flavor::Sync)
        })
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

        match NodeFS::watch(watch_args) {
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
        let mut slice = ArgumentsSlice::init(cx.vm(), JsLocal::to_js_slice(args));

        Ok(fs::StatWatcher::Arguments::from_js(&cx, &mut slice)?.create_stat_watcher())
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
                    run_sync::<$Ret, $Args, { NodeFSFunctionEnum::$F }>(cx, args)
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
    read_file_sync       / read_file       / read_file_cb       => ReadFile,          args::ReadFile<'static>,   ret::ReadFileSync;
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
        run_sync::<ret::Readdir, args::Readdir<'static>, { NodeFSFunctionEnum::Readdir }>(cx, args)
    }
    // pub const statfs = callAsync(.statfs);
    // pub const statfsSync = callSync(.statfs);
}

pub(crate) fn binding<'a>(cx: &mut JsScope<'a>) -> JsWrapper<'a, Binding> {
    Binding.into_js(&cx.heap)
}

pub(crate) fn find_embedded_file(cx: &mut JsScope<'_>, path: &[u8]) -> JsResult<JSValue> {
    match fs::find_embedded_file(path) {
        Some(fs::EmbeddedFile::Bytes(bytes)) => bytes.fs_to_js(cx.global()),
        Some(fs::EmbeddedFile::OnDisk(path)) => {
            bun_string_jsc::create_utf8_for_js(cx.global(), &path)
        }
        None => Ok(JSValue::UNDEFINED),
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
