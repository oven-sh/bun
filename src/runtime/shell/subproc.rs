use core::cell::{Cell, RefCell};
use std::rc::Rc;

use crate::api::bun::process::SpawnResultExt as _;
use crate::api::bun::process::{self as bun_process, SpawnOptions, Status};
use crate::api::bun::subprocess as JscSubprocess;
use crate::shell::interpreter::{Interpreter, NodeId, ShellInterpreter, ShellInterpreterPtr};
use crate::shell::io_writer::{self, IOWriter};
use crate::shell::states::cmd::Cmd;
use crate::shell::{self as sh, Yield};
use bun_alloc::Arena;
use bun_collections::VecExt;
use bun_core::{CStrList, CStrRef};
use bun_io::{BufferedReader, IoEvent, Owner, PollTag, ReadResult, ReadState};
use bun_jsc::{self as jsc, EventLoopHandle};
use bun_ptr::{AliasableBox, OptionCellExt as _};
use bun_spawn::ffi::BUN_DEFAULT_PATH_FOR_SPAWN;
use bun_spawn::subprocess::PipeState;
use bun_sys::{self, SystemError};

use crate::api::bun_spawn::stdio::{self, Stdio};
use crate::shell::util::OutKind;

/// Local helper: `OutKind` → tag-name string for logs.
#[inline]
fn out_kind_str(k: OutKind) -> &'static str {
    match k {
        OutKind::Stdout => "stdout",
        OutKind::Stderr => "stderr",
    }
}

/// Local helper: `ReadState` → tag-name string for logs.
#[inline]
fn read_state_str(s: ReadState) -> &'static str {
    match s {
        ReadState::Progress => "progress",
        ReadState::Eof => "eof",
        _ => "drained",
    }
}

use JscSubprocess::StaticPipeWriter;
pub(crate) use JscSubprocess::StdioKind;

use crate::shell::ShellErr;

pub(crate) use JscSubprocess::StdioResult;

bun_output::define_scoped_log!(log, SHELL_SUBPROC, visible);

/// Used for captured writer
#[derive(Default)]
pub(crate) struct ShellIO {
    pub(crate) stdout: Option<Rc<IOWriter>>,
    pub(crate) stderr: Option<Rc<IOWriter>>,
}

// Note: with `Rc<IOWriter>` the only correct way to
// retain is to *clone the Rc and keep it*; a freestanding `ref()` that
// discards the clone is a no-op. Callers hold their own `Rc` clones and
// `ShellIO`'s `Drop` releases them — no explicit ref/deref methods.

// ───────────────────────────────────────────────────────────────────────────
// ShellSubprocess
// ───────────────────────────────────────────────────────────────────────────

/// Backref from a heap-allocated [`ShellSubprocess`] to its owning `Cmd`.
/// Spec stores `cmd_parent: *ShellCmd` directly. In the NodeId-arena port the
/// `Cmd` lives **inline** in `Interpreter::nodes: Vec<Node>`, so a raw `*mut
/// Cmd` taken at spawn time dangles the moment a later `alloc_node` grows the
/// `Vec` (long pipelines hit this — every piped command pushes new Expansion /
/// Cmd nodes while earlier subprocesses' PipeReaders are still registered in
/// epoll). Store `(interp, NodeId)` instead and resolve through the arena at
/// each use site.
#[derive(Clone, Copy)]
pub(crate) struct CmdHandle {
    interp: ShellInterpreterPtr,
    id: NodeId,
}

impl CmdHandle {
    /// The `< ${buffer}` stdin writer closed. May free the subprocess.
    pub(crate) fn on_stdin_writer_close(self) {
        log!("onStdinWriterClose(cmd={})", self.id);
        self.resume(|interp| Cmd::buffered_input_close(interp, self.id));
    }

    /// Only for I/O and exit callbacks of the subprocess.
    fn resume(self, f: impl FnOnce(&mut Interpreter) -> Yield) {
        // SAFETY: the interpreter owns the subprocess.
        unsafe { self.interp.get() }.resume(f);
    }

    /// May free the subprocess.
    fn on_process_exit(self, was_foreground: bool, status: &Status) {
        log!("onProcessExit(cmd={})", self.id);
        let interrupted = was_foreground && bun_spawn::ctrl_c::child_died_of_it(status);
        let exit_code: Option<u8> = 'brk: {
            if let Status::Exited(exited) = &status {
                #[cfg(windows)]
                if exited.raw == bun_sys::windows::STATUS_CONTROL_C_EXIT {
                    break 'brk Some(bun_sys::SignalCode::SIGINT.to_exit_code());
                }
                break 'brk Some(exited.code);
            }

            // How it ended is not known. The command has to finish all the same.
            if matches!(status, Status::Err(_)) {
                break 'brk Some(1);
            }

            if let Some(code) = status.signal().map(|signal| signal.to_exit_code()) {
                break 'brk Some(code);
            }

            break 'brk None;
        };

        let Some(code) = exit_code else { return };
        self.resume(|interp| Cmd::on_exit(interp, self.id, code.into(), interrupted));
    }
}

pub(crate) struct ShellSubprocess {
    cmd_parent: CmdHandle,
    process: bun_process::ProcessHandle,

    /// `Some` until the `< ${buffer}` is written.
    stdin: Option<StaticPipeWriter>,
    /// `Some` until the `Cmd` takes the output.
    stdout: Option<Rc<PipeReader>>,
    stderr: Option<Rc<PipeReader>>,

    ctrl_c_child: Option<bun_spawn::ctrl_c::Child>,

    /// A child a `Bun.ModuleGraph`'s script started with `Bun.$` is killed with the graph.
    abort_handle: jsc::AbortHandleOf<Self>,
}

jsc::impl_abort_handle_owner!(ShellSubprocess, abort_handle, |this, cause| {
    // A child outlives the VM that spawned it, as one `Bun.spawn` started does.
    if !matches!(
        cause,
        jsc::AbortCause::ContextStopped(jsc::StopReason::VmTeardown)
    ) {
        // SAFETY: trait contract — `this` is live.
        unsafe { (*this).kill() };
    }
});

impl Drop for ShellSubprocess {
    fn drop(&mut self) {
        self.readers().for_each(|pipe| pipe.detach());
        log!("Deinit");
    }
}

bun_spawn::link_impl_ProcessExit! {
    Shell for ShellSubprocess => |this| {
        on_process_exit(status, _rusage) => ShellSubprocess::on_process_exit(this, &status),
    }
}

impl ShellSubprocess {
    /// # Safety
    /// `this` installed the exit handler. It may be freed.
    #[inline(never)]
    unsafe fn on_process_exit(this: *mut Self, status: &Status) {
        use bun_removable_features::removable_definition;
        // The commands that run a script of `package.json` run it in the shell.
        removable_definition!(Shell, Self::on_process_exit);
        removable_definition!(Tools, Self::on_process_exit);
        removable_definition!(Install, Self::on_process_exit);
        removable_definition!(Create, Self::on_process_exit);
        // SAFETY: fn contract. Copied out: the callee may free `*this`.
        let (was_foreground, cmd) =
            unsafe { ((*this).ctrl_c_child.take().is_some(), (*this).cmd_parent) };
        cmd.on_process_exit(was_foreground, status)
    }

    /// Returns the `Cmd` to call `on_stdin_writer_close` on.
    #[must_use]
    pub(crate) fn on_stdin_io(&mut self, event: IoEvent) -> Option<CmdHandle> {
        self.stdin
            .take_if(|stdin| stdin.on_io(event) == PipeState::Closed)
            .map(|_| self.cmd_parent)
    }

    pub(crate) fn has_stdin_writer(&self) -> bool {
        self.stdin.is_some()
    }

    pub(crate) fn reader_mut(&mut self, kind: OutKind) -> &mut Option<Rc<PipeReader>> {
        match kind {
            OutKind::Stdout => &mut self.stdout,
            OutKind::Stderr => &mut self.stderr,
        }
    }

    fn readers(&self) -> impl Iterator<Item = &Rc<PipeReader>> {
        self.stdout.iter().chain(&self.stderr)
    }

    /// Cloned: `PipeReader::start` can drop the slot's `Rc`.
    pub(crate) fn clone_readers(&self) -> [Option<Rc<PipeReader>>; 2] {
        [self.stdout.clone(), self.stderr.clone()]
    }

    pub(crate) fn kill(&self) {
        if !self.process.has_exited() {
            let _ = self.process.kill(bun_core::SignalCode::SIGKILL as u8);
        }
    }

    pub(crate) fn r#ref(&self) {
        self.process.enable_keeping_event_loop_alive();
        self.readers().for_each(|pipe| pipe.reader.update_ref(true));
    }

    /// This disables the keeping process alive flag on the poll and also in the stdout and stderr
    pub(crate) fn unref(&self) {
        self.process.disable_keeping_event_loop_alive();
        self.readers()
            .for_each(|pipe| pipe.reader.update_ref(false));
    }

    /// Reports the exit status after `watch()` failed.
    pub(crate) fn reap(interp: &ShellInterpreter, cmd: NodeId) {
        let mut rusage = bun_process::rusage_zeroed();
        let exit = interp.with_mut(|interp| {
            let process = &Cmd::subprocess(interp, cmd).process;
            match process.status() {
                Some(status) => Some(process.on_exit(status.clone())),
                None => process.wait(false, &mut rusage),
            }
        });
        if let Some(exit) = exit {
            exit.dispatch(&rusage);
        }
    }

    /// Tear down a subprocess whose stdin writer start() failed. Ends the child, marks pending pipe
    /// readers as errored so PipeReader.deinit's done-assert passes, drops the exit handler so
    /// a later onProcessExit doesn't touch the freed Subprocess, then deinits.
    fn abort_after_failed_start(this: AliasableBox<Self>) {
        for pipe in this.readers() {
            // `start()` failed before any reader callback registered.
            debug_assert_eq!(Rc::strong_count(pipe), 1);
            if pipe.state.get() == PipeReaderState::Pending {
                pipe.state.set(PipeReaderState::Err);
            }
        }
        // Nothing reports its exit from here on, so nothing would reap it either.
        let _ = this
            .process
            .kill_and_reap(&mut bun_process::rusage_zeroed());
        this.process.set_exit_handler_default();
        drop(this);
    }

    /// Stop stdio still active because the `Cmd` is deinited mid-flight (VM
    /// shutdown); a no-op after a normal close. Readers stop without firing
    /// `on_reader_done`, queued capture chunks are cancelled.
    pub(crate) fn deinit_in_flight_io(&self) {
        for pipe in self.readers() {
            if pipe.state.get() == PipeReaderState::Pending {
                // Closes without calling `on_reader_done`. `Err` satisfies the assertion in `Drop`.
                pipe.reader.deinit();
                pipe.state.set(PipeReaderState::Err);
            }
            pipe.cancel_captured_chunks();
        }
    }

    /// `Heap::lastChanceToFinalize` deletes the `JSC::ArrayBuffer` impls
    /// before the sweep that reaches us, so dropping the redirect target's
    /// [`PinnedArrayBuffer`](jsc::PinnedArrayBuffer) would write to a
    /// freed impl; defuse it.
    ///
    /// VM-shutdown finalizer only (on a live heap this would leak the pin and
    /// GC root).
    pub(crate) fn defuse_array_buffer_unpins(&self) {
        for pipe in self.readers() {
            if let BufferedOutput::ArrayBuffer { buf, .. } = &mut *pipe.buffered_output.borrow_mut()
            {
                buf.defuse();
            }
        }
    }

    /// The caller starts the [readers](Self::clone_readers) once the `Cmd` owns the result.
    // `sh::Result`'s `ShellErr` is a shared shell-wide error type defined in
    // `shell_body.rs`; boxing it here would change `pub fn` signatures across
    // every `?`-propagating shell caller.
    #[allow(clippy::result_large_err)]
    pub(crate) fn spawn_async(
        interp: &ShellInterpreter,
        shellio: &ShellIO,
        mut spawn_args: SpawnArgs<'_>,
        cmd: NodeId,
    ) -> sh::Result<(AliasableBox<Self>, Spawned)> {
        let event_loop = interp.event_loop;
        let cmd_parent = CmdHandle {
            interp: ShellInterpreterPtr::new(interp),
            id: cmd,
        };
        #[cfg(unix)]
        let no_sigpipe = if let Some(iowriter) = &shellio.stdout {
            !iowriter.is_socket()
        } else {
            true
        };

        let mut spawn_option = |i: usize| match spawn_args.stdio[i].as_spawn_option(i as i32) {
            stdio::ResultT::Result(opt) => Ok(opt),
            stdio::ResultT::Err(e) => Err(ShellErr::Custom(Box::<[u8]>::from(e.to_str()))),
        };

        let spawn_options = SpawnOptions {
            stdin: spawn_option(0)?,
            stdout: spawn_option(1)?,
            stderr: spawn_option(2)?,
            cwd: spawn_args.cwd,
            #[cfg(unix)]
            no_sigpipe,
            #[cfg(windows)]
            inherited_handles: if matches!(event_loop, EventLoopHandle::Mini(_)) {
                bun_sys::windows::process::InheritedHandles::All
            } else {
                bun_sys::windows::process::InheritedHandles::Explicit(None)
            },
            ..Default::default()
        };

        let argv = CStrList::from_unterminated(&mut spawn_args.argv);
        let envp = CStrList::from_unterminated(&mut spawn_args.env_array);

        let ctrl_c_child = spawn_args.foreground.then(bun_spawn::ctrl_c::Child::enter);
        crate::node::fs::note_process_start();
        let mut spawn_result = match bun_process::spawn_process(&spawn_options, argv, Some(envp)) {
            Err(err) => {
                let mut msg = Vec::<u8>::new();
                use std::io::Write;
                let _ = write!(&mut msg, "Failed to spawn process: {}", err.name());
                return Err(ShellErr::Custom(msg.into_boxed_slice()));
            }
            Ok(Err(err)) => return Err(ShellErr::Sys(err.to_shell_system_error())),
            Ok(Ok(result)) => result,
        };

        let stdio0 = core::mem::replace(&mut spawn_args.stdio[0], Stdio::Ignore);

        // `to_process_handle` consumes the result for pid/pidfd; pull the fd handles out first.
        let spawn_stdin = spawn_result.stdin.take();
        let spawn_stdout = spawn_result.stdout.take();
        let spawn_stderr = spawn_result.stderr.take();

        let mut this = AliasableBox::new(ShellSubprocess {
            cmd_parent,
            process: spawn_result.to_process_handle(event_loop),
            stdin: None,
            stdout: PipeReader::init(
                OutKind::Stdout,
                &spawn_args.stdio[1],
                spawn_args.redirect_stdout.take(),
                shellio.stdout.as_ref(),
                event_loop,
                spawn_stdout,
                cmd_parent,
            ),
            stderr: PipeReader::init(
                OutKind::Stderr,
                &spawn_args.stdio[2],
                spawn_args.redirect_stderr.take(),
                shellio.stderr.as_ref(),
                event_loop,
                spawn_stderr,
                cmd_parent,
            ),
            ctrl_c_child,
            abort_handle: jsc::AbortHandle::for_owner::<ShellSubprocess>(),
        });
        match stdio0 {
            Stdio::Blob(blob) => {
                let owner = Owner::new(PollTag::ShellStdinWriter, this.as_ptr().cast());
                // SAFETY: the writer is a field of its owner.
                this.stdin = Some(unsafe { StaticPipeWriter::create(owner, spawn_stdin, blob) });
            }
            Stdio::Fd(_) | Stdio::Inherit | Stdio::Path(_) | Stdio::Ignore => {}
            Stdio::Ipc | Stdio::Capture => {}
            Stdio::Pipe | Stdio::ReadableStream(_) | Stdio::SocketFd | Stdio::Dup2(_) => {
                unreachable!("the shell pipes stdin from a blob only")
            }
            #[cfg(any(target_os = "linux", target_os = "android"))]
            Stdio::Memfd(_) => unreachable!("the shell makes no memfd"),
        }
        // SAFETY: the process handle is a field of `this`, and clears the handler on drop.
        let handler = unsafe { bun_spawn::ProcessExit::of(this.as_ptr()) };
        this.process.set_exit_handler(handler);
        if let Some(id) = interp.context.get() {
            // Freed already (the graph was collected): `interrupted()` ends the script.
            if let Some(context) = jsc::virtual_machine::VirtualMachine::get().graph_context(id) {
                // SAFETY: `this` is a live heap allocation, and its abort handle is disarmed on drop.
                unsafe { jsc::AbortHandle::arm_owner(this.as_ptr(), context) };
            }
        }

        let spawned = match this.process.watch() {
            Ok(()) => Spawned::Watched,
            Err(_) => Spawned::Unwatched,
        };

        match this.stdin.as_ref().map(|stdin| stdin.start(event_loop)) {
            None | Some(Ok(PipeState::Open)) => {}
            Some(Ok(PipeState::Closed)) => this.stdin = None,
            Some(Err(err)) => {
                Self::abort_after_failed_start(this);
                return Err(ShellErr::Sys(err.to_shell_system_error()));
            }
        }

        log!("returning");

        Ok((this, spawned))
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Spawned {
    Watched,
    /// No exit event will come, so the caller has to [reap](ShellSubprocess::reap) it.
    Unwatched,
}

// ───────────────────────────────────────────────────────────────────────────
// SpawnArgs
// ───────────────────────────────────────────────────────────────────────────

pub(crate) struct SpawnArgs<'a> {
    /// Shared borrow: arena alloc methods take `&self`, and a `&'a Arena`
    /// (being `Copy`) lets `fill_env` hand back `&'a [u8]` slices without
    /// the unsafe pointer round-trip the `&'a mut Arena` reborrow forced.
    pub(crate) arena: &'a Arena,
    /// The argv for `spawn_process`, without its terminator. Built by the
    /// caller from `Cmd.args` (each `Vec<u8>` NUL-terminated).
    pub(crate) argv: Vec<Option<CStrRef<'a>>>,

    pub(crate) env_array: Vec<Option<CStrRef<'a>>>,
    pub(crate) cwd: Box<[u8]>,
    pub(crate) foreground: bool,
    pub(crate) stdio: [Stdio; 3],
    /// `> ${arraybuffer}` redirect targets; the matching `stdio` slot is `Pipe`.
    pub(crate) redirect_stdout: Option<jsc::PinnedArrayBuffer>,
    pub(crate) redirect_stderr: Option<jsc::PinnedArrayBuffer>,
    pub path: &'a [u8],
    // ipc_mode: IPCMode,
    // ipc_callback: JSValue,
}

impl<'a> SpawnArgs<'a> {
    pub(crate) fn default<const IS_SYNC: bool>(
        arena: &'a Arena,
        interp: &'a ShellInterpreter,
    ) -> SpawnArgs<'a> {
        let path = match interp.event_loop {
            EventLoopHandle::Js { .. } => jsc::virtual_machine::VirtualMachine::get()
                .env_loader()
                .get(b"PATH"),
            #[cfg(windows)]
            EventLoopHandle::Mini(_) => interp.inherited_path(),
            // `fill_env` reads `PATH` from `export_env`.
            #[cfg(not(windows))]
            EventLoopHandle::Mini(_) => None,
        };
        let mut out = SpawnArgs {
            arena,
            argv: Vec::new(),

            env_array: Vec::new(),
            cwd: Box::default(),
            foreground: true,
            stdio: [Stdio::Ignore, Stdio::Pipe, Stdio::Inherit],
            redirect_stdout: None,
            redirect_stderr: None,
            // PATH unset → fall back to _PATH_DEFPATH on POSIX (Android often
            // has no PATH). PATH="" (explicit empty) is preserved — that's a
            // deliberate "search nothing" and substituting a default would
            // change argv[0] resolution on existing platforms.
            path: match path {
                Some(path) => path,
                None if cfg!(unix) => BUN_DEFAULT_PATH_FOR_SPAWN.to_cstr().to_bytes(),
                None => b"",
            },
            // .ipc_mode = IPCMode.none,
            // .ipc_callback = .zero,
        };

        if IS_SYNC {
            out.stdio[1] = Stdio::Pipe;
            out.stdio[2] = Stdio::Pipe;
        }
        out
    }

    /// `object_iter` should be a some type with the following fields:
    /// - `next() bool`
    pub(crate) fn fill_env<const DISABLE_PATH_LOOKUP_FOR_ARV0: bool>(
        &mut self,
        env_iter: &mut crate::shell::env_map::Iterator<'_, '_>,
    ) {
        // Note: `bun_collections::array_hash_map::Iter` doesn't impl
        // `ExactSizeIterator`; use `size_hint` for the reservation.
        self.env_array
            .reserve_exact(env_iter.size_hint().0.saturating_sub(self.env_array.len()));

        if DISABLE_PATH_LOOKUP_FOR_ARV0 {
            // If the env object does not include a $PATH, it must disable path lookup for argv[0]
            self.path = b"";
        }

        while let Some(entry) = env_iter.next() {
            let key = entry.key_ptr.slice();
            let value = entry.value_ptr.slice();

            // Build a NUL-terminated `key=value` string in the spawn arena.
            // Bumpalo owns the bytes; freed when the spawn arena is reset.
            let len = key.len() + 1 + value.len();
            // `self.arena: &'a Arena` is `Copy`, so binding it yields the full
            // `'a` lifetime independent of the `&mut self` reborrow — the
            // returned slice is naturally `&'a mut [u8]`.
            let arena: &'a Arena = self.arena;
            let line: &'a mut [u8] = arena.alloc_slice_fill_default(len + 1);
            line[..key.len()].copy_from_slice(key);
            line[key.len()] = b'=';
            line[key.len() + 1..len].copy_from_slice(value);
            line[len] = 0;
            let line: &'a [u8] = line;

            if key == b"PATH" {
                self.path = &line[b"PATH=".len()..len];
            }

            (self.env_array).push(Some(CStrRef::from_slice_with_nul(line)));
        }
    }
}

// ───────────────────────────────────────────────────────────────────────────
// PipeReader
// ───────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
#[strum(serialize_all = "lowercase")]
enum PipeReaderState {
    Pending,
    Done,
    Err,
}

pub(crate) struct PipeReader {
    reader: BufferedReader,
    /// `None` after `detach`.
    cmd: Cell<Option<NodeId>>,
    event_loop: EventLoopHandle,
    state: Cell<PipeReaderState>,
    /// The read error, until `take_captured_error` takes it.
    err: Cell<Option<Box<SystemError>>>,
    stdio_result: Cell<StdioResult>,
    out_type: OutKind,
    captured_writer: CapturedWriter,
    pub(crate) buffered_output: RefCell<BufferedOutput>,
    /// Backref so async read/write callbacks can drive `Yield::run`. See
    /// `IOWriter::interp` / `IOReader::interp` for the same pattern. Wired
    /// from `CmdHandle::interp` at `PipeReader::init` time.
    interp: ShellInterpreterPtr,
}

pub(crate) enum BufferedOutput {
    Bytelist(Vec<u8>),
    ArrayBuffer { buf: jsc::PinnedArrayBuffer, i: u32 },
}

impl Default for BufferedOutput {
    fn default() -> Self {
        BufferedOutput::Bytelist(Vec::<u8>::default())
    }
}

impl BufferedOutput {
    #[inline]
    pub(crate) fn len(&self) -> usize {
        match self {
            BufferedOutput::Bytelist(b) => b.len() as usize,
            BufferedOutput::ArrayBuffer { i, .. } => *i as usize,
        }
    }

    /// Returns the bytes the command has written so far. With `2>&1 ${buf}`, the tee reads them from the `ArrayBuffer`.
    pub(crate) fn slice(&self) -> &[u8] {
        match self {
            BufferedOutput::Bytelist(b) => b.slice(),
            BufferedOutput::ArrayBuffer { buf, i } => {
                let live = buf.live_slice();
                &live[..(*i as usize).min(live.len())]
            }
        }
    }

    pub(crate) fn append(&mut self, bytes: &[u8]) {
        match self {
            BufferedOutput::Bytelist(b) => {
                let _ = b.append_slice(bytes); // OOM/capacity: fire-and-forget
            }
            BufferedOutput::ArrayBuffer { buf, i } => {
                // JS can resize the buffer between chunks.
                let array_buf_slice = buf.live_slice_mut();
                let idx = *i as usize;
                // TODO: We should probably throw error here?
                if idx >= array_buf_slice.len() {
                    return;
                }
                let length = (array_buf_slice.len() - idx).min(bytes.len());
                array_buf_slice[idx..idx + length].copy_from_slice(&bytes[..length]);
                *i += u32::try_from(length).expect("int cast");
            }
        }
    }
}

struct CapturedWriter {
    writer: Option<Rc<IOWriter>>,
    written: Cell<usize>,
    err: Cell<Option<SystemError>>,
}

impl PipeReader {
    /// The writer to tee into, and this reader's `ChildPtr`.
    fn tee_target(&self) -> Option<(&Rc<IOWriter>, io_writer::ChildPtr)> {
        let tag = io_writer::WriterTag::Subproc(self.out_type);
        let writer = self.captured_writer.writer.as_ref()?;
        Some((writer, io_writer::ChildPtr::new(self.cmd.get()?, tag)))
    }

    fn do_write(&self, interp: &ShellInterpreter, chunk: &[u8]) {
        let Some((writer, child)) = self.tee_target() else {
            return;
        };
        if self.captured_writer.err.is_some() {
            return;
        }
        log!(
            "CapturedWriter(0x{:x}, {}) doWrite len={} parent_amount={}",
            std::ptr::from_ref(self) as usize,
            out_kind_str(self.out_type),
            chunk.len(),
            self.buffered_output.borrow().len()
        );
        writer.enqueue(child, chunk).run(interp);
    }

    fn cancel_captured_chunks(&self) {
        if let Some((writer, child)) = self.tee_target() {
            writer.cancel_chunks(child);
        }
    }

    pub(crate) fn on_iowriter_chunk(&self, amount: usize, err: Option<SystemError>) {
        self.captured_writer.written.update(|n| n + amount);
        log!(
            "CapturedWriter({:x}, {}) onWrite({}, has_err={}) total_written={} total_to_write={}",
            std::ptr::from_ref(self) as usize,
            out_kind_str(self.out_type),
            amount,
            err.is_some(),
            self.captured_writer.written.get(),
            self.buffered_output.borrow().len()
        );
        if err.is_some() {
            self.captured_writer.err.set(err);
            // The Cmd can free this PipeReader next, so the chunks still queued must not call back.
            self.cancel_captured_chunks();
        }
    }

    fn captured_writer_done(&self) -> bool {
        let cw = &self.captured_writer;
        cw.writer.is_none()
            || cw.err.is_some()
            || cw.written.get() >= self.buffered_output.borrow().len()
    }

    pub(crate) fn detach(&self) {
        log!(
            "PipeReader(0x{:x}, {}) detach()",
            std::ptr::from_ref(self) as usize,
            out_kind_str(self.out_type)
        );
        // A late `on_reader_done`/`on_reader_error` must not reach a node that reuses the id.
        self.cmd.set(None);
    }

    pub(crate) fn is_done(&self) -> bool {
        log!(
            "PipeReader(0x{:x}, {}) isDone() state={} captured_writer_done={}",
            std::ptr::from_ref(self) as usize,
            out_kind_str(self.out_type),
            <&'static str>::from(self.state.get()),
            self.captured_writer_done()
        );
        self.state.get() != PipeReaderState::Pending && self.captured_writer_done()
    }

    /// `None` if `stdio` is not a pipe that the shell reads.
    fn init(
        out_type: OutKind,
        stdio: &Stdio,
        redirect_buf: Option<jsc::PinnedArrayBuffer>,
        shellio: Option<&Rc<IOWriter>>,
        event_loop: EventLoopHandle,
        result: StdioResult,
        cmd: CmdHandle,
    ) -> Option<Rc<PipeReader>> {
        debug_assert!(redirect_buf.is_none() || matches!(stdio, Stdio::Pipe | Stdio::Capture));
        let capture = match stdio {
            Stdio::Pipe => None,
            Stdio::Capture => shellio.cloned(),
            Stdio::Inherit | Stdio::Ipc | Stdio::Dup2(_) | Stdio::Ignore => return None,
            Stdio::Path(_) | Stdio::Fd(_) | Stdio::Blob(_) => return None,
            Stdio::ReadableStream(_) | Stdio::SocketFd => return None,
            #[cfg(any(target_os = "linux", target_os = "android"))]
            Stdio::Memfd(_) => unreachable!("the shell makes no memfd"),
        };

        let rc = Rc::new(PipeReader {
            cmd: Cell::new(Some(cmd.id)),
            reader: BufferedReader::init(),
            event_loop,
            stdio_result: Cell::new(result),
            out_type,
            state: Cell::new(PipeReaderState::Pending),
            err: Cell::new(None),
            captured_writer: CapturedWriter {
                writer: capture,
                written: Cell::new(0),
                err: Cell::new(None),
            },
            buffered_output: RefCell::new(match redirect_buf {
                Some(buf) => BufferedOutput::ArrayBuffer { buf, i: 0 },
                None => BufferedOutput::default(),
            }),
            interp: cmd.interp,
        });
        let this_ptr: *mut PipeReader = Rc::as_ptr(&rc).cast_mut();
        log!(
            "PipeReader(0x{:x}, {}) create()",
            this_ptr as usize,
            out_kind_str(out_type)
        );
        let owner = Owner::new(PollTag::ShellPipeReader, this_ptr.cast());
        // SAFETY: `owner` points to the heap allocation that holds this reader.
        unsafe { rc.reader.set_owner(owner) };
        Some(rc)
    }

    /// Also reads the data that is already available.
    pub(crate) fn start(self: &Rc<Self>, interp: &ShellInterpreter) {
        let pipe = self.stdio_result.take().unwrap();
        let started = self
            .reader
            .start_exclusive_pipe(self.event_loop.as_event_loop_ctx(), pipe);
        match started {
            Ok(ReadResult::Pending) => {}
            Ok(result) => return self.on_read_result(interp, result),
            // Windows only. A read error, so that the `Cmd` is still alive when the child exits.
            Err(err) => {
                self.reader.deinit();
                return self.on_reader_error(interp, &err);
            }
        }
        // TODO: are these flags correct
        self.reader
            .update_flags(|f| f.insert(bun_io::ReaderFlags::SOCKET));
        self.read(interp, None);
    }

    /// The `Cmd` may drop every other `Rc`.
    pub(crate) fn on_io(self: &Rc<Self>, event: IoEvent) {
        // See `IOReader::on_io`.
        #[cfg(windows)]
        if let IoEvent::Read(bun_io::pipe_reader::ReadEvent::VmTeardown) = event {
            return self.reader.deinit();
        }
        // SAFETY: the interpreter owns the subprocess that owns this reader, see `CmdHandle::resume`.
        self.read(unsafe { self.interp.get() }, Some(event));
    }

    fn read(&self, interp: &ShellInterpreter, event: Option<IoEvent>) {
        let event_loop = self.event_loop.as_event_loop_ctx();
        let result = self.reader.read_chunks(event_loop, event, |chunk, state| {
            self.on_read_chunk(interp, &chunk, state)
        });
        self.on_read_result(interp, result);
    }

    fn on_read_result(&self, interp: &ShellInterpreter, result: ReadResult) {
        match result {
            ReadResult::Pending => {}
            ReadResult::Done => self.on_reader_done(interp),
            ReadResult::Err(err) => self.on_reader_error(interp, &err),
        }
    }

    fn on_read_chunk(&self, interp: &ShellInterpreter, chunk: &[u8], has_more: ReadState) -> bool {
        self.buffered_output.borrow_mut().append(chunk);
        log!(
            "PipeReader(0x{:x}, {}) onReadChunk(chunk_len={}, has_more={})",
            std::ptr::from_ref(self) as usize,
            out_kind_str(self.out_type),
            chunk.len(),
            read_state_str(has_more)
        );

        self.do_write(interp, chunk);

        // The read loop re-registers the poll itself based on the bool we return.
        has_more != ReadState::Eof
    }

    /// Tail shared by [`on_reader_done`] / [`on_reader_error`].
    fn signal_done_to_cmd(&self, interp: &ShellInterpreter) {
        if let Some(cmd) = self.cmd.get()
            && self.is_done()
        {
            interp.resume(|interp| Cmd::buffered_output_close(interp, cmd, self.out_type));
        }
    }

    fn on_reader_done(&self, interp: &ShellInterpreter) {
        log!(
            "onReaderDone(0x{:x}, {})",
            std::ptr::from_ref(self) as usize,
            out_kind_str(self.out_type)
        );
        drop(self.reader.take_buffer());
        self.err.set(None);
        self.state.set(PipeReaderState::Done);
        self.signal_done_to_cmd(interp);
    }

    pub(crate) fn take_captured_error(&self) -> Option<SystemError> {
        // The write error is returned only if the state is not already `Err`.
        if let Some(e) = self.captured_writer.err.take()
            && self.state.replace(PipeReaderState::Err) != PipeReaderState::Err
        {
            return Some(e);
        }
        self.err.take().map(|b| *b)
    }

    fn on_reader_error(&self, interp: &ShellInterpreter, err: &bun_sys::Error) {
        log!(
            "PipeReader(0x{:x}) onReaderError {:?}",
            std::ptr::from_ref(self) as usize,
            err
        );
        self.err.set(Some(Box::new(err.to_system_error())));
        self.state.set(PipeReaderState::Err);
        self.signal_done_to_cmd(interp);
    }
}

impl Drop for PipeReader {
    fn drop(&mut self) {
        log!(
            "PipeReader(0x{:x}, {}) deinit()",
            std::ptr::from_mut(self) as usize,
            out_kind_str(self.out_type)
        );
        debug_assert!(self.reader.is_done() || self.state.get() == PipeReaderState::Err);
    }
}
