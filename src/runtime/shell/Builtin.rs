//! A builtin command runs inside a `Cmd` state node and is reached through that node's `NodeId`.

use bstr::BStr;
use bun_jsc::PinnedArrayBuffer;
use core::fmt;
use core::sync::atomic::{AtomicBool, AtomicUsize};
use std::rc::Rc;

use crate::node::fs::{note_shell_redirect, open_embedded_shell_operand, refuse_shell_redirect};
use crate::shell::ExitCode;
use crate::shell::ast;
use crate::shell::builtins::batch::Batch;
use crate::shell::builtins::{
    basename, cat, cd, cp, dirname, echo, exit, export, ls, mkdir, mv, pwd, rm, seq, touch, which,
    yes,
};
use crate::shell::interpreter::{
    EnvId, Interpreter, NodeId, ShellExecEnv, ShellInterpreter, is_pollable_from_mode, shell_openat,
};
use crate::shell::io::{InKind, OutKind};
use crate::shell::io_reader::IOReader;
use crate::shell::io_writer::{self, IOWriter};
use crate::shell::states::cmd::{Cmd, CmdState, Exec, JsRedirect};
use crate::shell::stdin_pipe::StdinPipe;
use crate::shell::yield_::Yield;
use crate::webcore::blob::store::Data;
use crate::webcore::file_reader::Lazy;
use crate::webcore::node_types::PathOrFileDescriptor;

pub(crate) type Arg = Vec<u8>;
/// Arguments not yet processed.
pub(crate) type Args = std::vec::IntoIter<Arg>;

pub(crate) struct Builtin {
    kind: Kind,
    pub(crate) stdin: BuiltinInput,
    stdout: BuiltinIO,
    stderr: BuiltinIO,
    pub(crate) state: State,
    /// Reports a [`Batch`] still waits for. A pool task adds the ones it causes before it reports.
    pub(crate) running: AtomicUsize,
    /// Tells the pool tasks of `rm` and `mv` that one of them has failed.
    pub(crate) stop: AtomicBool,
}

/// What a builtin keeps between events.
pub(crate) enum State {
    /// No write is in flight.
    Idle,
    /// The last write is in flight.
    Exiting(ExitCode),
    Batch(Batch),
    Cat(cat::Cat),
    Mv(mv::Mv),
    Which {
        args: Args,
        missing: bool,
    },
    /// Stdout is an fd. The line, tiled out to ~BUFSIZ.
    Yes(Vec<u8>),
}

macro_rules! shell_builtins {
    ($( $kind:ident $name:literal $start:expr, )*) => {
        #[repr(u8)]
        #[derive(Clone, Copy, PartialEq, Eq, Debug)]
        pub(crate) enum Kind { $( $kind, )* }

        impl Kind {
            pub(crate) fn as_str(self) -> &'static str {
                match self { $( Kind::$kind => $name, )* }
            }

            /// No POSIX gating.
            fn from_argv0_raw(s: &[u8]) -> Option<Kind> {
                $( if s == $name.as_bytes() { return Some(Kind::$kind); } )*
                None
            }
        }

        impl Builtin {
            pub(crate) fn start(interp: &mut Interpreter, cmd: NodeId) -> Yield {
                let args = &mut core::mem::take(&mut interp.as_cmd_mut(cmd).args);
                args.remove(0);
                for arg in args.iter_mut() {
                    arg.truncate(bun_core::ffi::slice_to_nul(arg).len());
                }
                match Self::of(interp, cmd).kind { $( Kind::$kind => $start(interp, cmd, args), )* }
            }
        }
    };
}

shell_builtins! {
    True     "true"     |interp, cmd, _| Builtin::done(interp, cmd, 0),
    False    "false"    |interp, cmd, _| Builtin::done(interp, cmd, 1),
    Pwd      "pwd"      pwd::start,
    Exit     "exit"     exit::start,
    Basename "basename" basename::start,
    Dirname  "dirname"  dirname::start,
    Cd       "cd"       cd::start,
    Echo     "echo"     echo::start,
    Export   "export"   export::start,
    Cat      "cat"      cat::start,
    Mv       "mv"       mv::start,
    Rm       "rm"       rm::start,
    Which    "which"    which::start,
    Ls       "ls"       ls::start,
    Mkdir    "mkdir"    mkdir::start,
    Touch    "touch"    touch::start,
    Cp       "cp"       cp::start,
    Seq      "seq"      seq::start,
    Yes      "yes"      yes::start,
}

impl Kind {
    /// Left to the system binary unless the experimental feature flag is set.
    pub(crate) const DISABLED_ON_POSIX: &'static [Kind] = &[Kind::Cat, Kind::Cp];

    fn force_enable_on_posix() -> bool {
        bun_core::env_var::feature_flag::BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS
            .get()
            .unwrap_or(false)
    }

    /// Maps argv[0] to a builtin kind, or `None` to fall through to
    /// subprocess spawn.
    pub(crate) fn from_argv0(s: &[u8]) -> Option<Kind> {
        let result = Self::from_argv0_raw(s)?;
        if cfg!(windows) || Self::force_enable_on_posix() {
            return Some(result);
        }
        if Self::DISABLED_ON_POSIX.contains(&result) {
            return None;
        }
        Some(result)
    }

    fn exit_code_of_failed_write(self, err: &bun_sys::SystemError) -> ExitCode {
        match self {
            // The negated errno, wrapped.
            Kind::Echo | Kind::Which => err.errno as ExitCode,
            Kind::Cat | Kind::Rm => err.get_errno() as ExitCode,
            _ => 1,
        }
    }

    /// `"{kind}: {args}"`
    pub(crate) fn message(self, args: fmt::Arguments<'_>) -> Vec<u8> {
        format!("{}: {args}", self.as_str()).into_bytes()
    }

    /// In the words of GNU coreutils.
    pub(crate) fn task_error(self, err: &bun_sys::Error) -> Vec<u8> {
        let words = err
            .get_error_code_tag_name()
            .and_then(|(_, errno)| bun_sys::coreutils_error_map::get(errno));
        match words {
            Some(words) if err.path.is_empty() => self.message(format_args!("{words}\n")),
            Some(words) => self.message(format_args!("{}: {words}\n", BStr::new(&err.path))),
            None => self.message(format_args!("unknown error {}\n", err.errno)),
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) enum BadFlag<'a> {
    Illegal(&'a [u8]),
    Unsupported(&'a [u8]),
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum IoKind {
    Stdout,
    Stderr,
}

/// One output stream of a builtin (stdout or stderr).
enum BuiltinIO {
    Fd(Rc<IOWriter>),
    /// Which buffer of the shell env it appends to: `2>&1` aims stderr at stdout's.
    Buf(EnvId, IoKind),
    ArrayBuf {
        buf: PinnedArrayBuffer,
        i: u32,
    },
    Discard,
}

/// Input stream of a builtin.
pub(crate) enum BuiltinInput {
    Fd(Rc<IOReader>),
    ArrayBuf { buf: PinnedArrayBuffer },
    Blob(Box<crate::webcore::Blob>),
    Ignore,
}

impl BuiltinIO {
    /// From the Cmd's IO::OutKind. `Rc::clone` bumps
    /// the `IOWriter` refcount; `Drop` decrements it symmetrically. `target`
    /// is the shell-env bytelist this stream flushes to (Stdout or Stderr).
    fn from_out_kind(ok: &OutKind, target: IoKind) -> BuiltinIO {
        match ok {
            OutKind::Fd(fd) => BuiltinIO::Fd(Rc::clone(fd)),
            OutKind::Pipe(env) => BuiltinIO::Buf(*env, target),
        }
    }
}

/// Where a write goes.
pub(crate) enum Sink<'a> {
    Fd(FdSink<'a>),
    Memory(MemorySink<'a>),
}

pub(crate) struct FdSink<'a> {
    writer: &'a Rc<IOWriter>,
    child: io_writer::ChildPtr,
}

impl FdSink<'_> {
    pub(crate) fn enqueue(self, buf: &[u8]) -> Yield {
        self.writer.enqueue(self.child, buf)
    }

    pub(crate) fn cancel_queued(self) {
        self.writer.cancel_chunks(self.child);
    }
}

pub(crate) struct MemorySink<'a>(Memory<'a>);

enum Memory<'a> {
    Captured(&'a mut Vec<u8>),
    ArrayBuf {
        buf: &'a mut PinnedArrayBuffer,
        i: &'a mut u32,
    },
    Discard,
}

impl MemorySink<'_> {
    /// `ENOSPC` once an ArrayBuffer is full.
    pub(crate) fn write(self, bytes: &[u8]) -> bun_sys::Result<()> {
        match self.0 {
            Memory::Captured(captured) => captured.extend_from_slice(bytes),
            Memory::ArrayBuf { buf, i } => {
                // JS can resize the buffer between chunks.
                let dst = buf.live_slice_mut().get_mut(*i as usize..);
                let Some(dst) = dst.filter(|dst| !dst.is_empty()) else {
                    use bun_sys::{E, Error, Tag};
                    return Err(Error::from_code(E::ENOSPC, Tag::write));
                };
                let len = dst.len().min(bytes.len());
                dst[..len].copy_from_slice(&bytes[..len]);
                *i = i.saturating_add(len as u32);
            }
            Memory::Discard => {}
        }
        Ok(())
    }
}

impl BuiltinInput {
    fn from_in_kind(ik: &InKind) -> BuiltinInput {
        match ik {
            // `Rc::clone` bumps the IOReader refcount.
            InKind::Fd(r) => BuiltinInput::Fd(Rc::clone(r)),
        }
    }
}

/// The leading arguments that start with `-`, and the operands.
pub(crate) fn split_flags(args: &[Arg]) -> (&[Arg], &[Arg]) {
    args.split_at(args.iter().take_while(|arg| arg.starts_with(b"-")).count())
}

impl Builtin {
    /// `PinnedArrayBuffer::drop`'s unpin would write to a `JSC::ArrayBuffer`
    /// impl the heap sweep already deleted; see
    /// `ShellSubprocess::defuse_array_buffer_unpins`. VM-shutdown finalizer
    /// only.
    pub(crate) fn defuse_array_buf_pins(&mut self) {
        if let BuiltinInput::ArrayBuf { buf, .. } = &mut self.stdin {
            buf.defuse();
        }
        if let BuiltinIO::ArrayBuf { buf, .. } = &mut self.stdout {
            buf.defuse();
        }
        if let BuiltinIO::ArrayBuf { buf, .. } = &mut self.stderr {
            buf.defuse();
        }
    }

    /// Construct a `Builtin` for `kind`, install it into the owning Cmd's
    /// `exec` slot, then wire up file/jsbuf/`2>&1` redirections. Returns
    /// `None` (meaning: caller should now call `Builtin::start`). A
    /// `Some(yield)` return means setup wrote a failing error (or has a JS redirect to apply) and
    /// the caller should propagate that yield instead.
    pub(crate) fn init(interp: &mut Interpreter, cmd: NodeId, kind: Kind) -> Option<Yield> {
        let me = interp.as_cmd(cmd);
        let builtin = Box::new(Builtin {
            kind,
            stdin: BuiltinInput::from_in_kind(&me.io.stdin),
            stdout: BuiltinIO::from_out_kind(&me.io.stdout, IoKind::Stdout),
            stderr: BuiltinIO::from_out_kind(&me.io.stderr, IoKind::Stderr),
            state: State::Idle,
            running: AtomicUsize::new(0),
            stop: AtomicBool::new(false),
        });
        interp.as_cmd_mut(cmd).exec = Exec::Builtin(builtin);

        Self::init_redirections(interp, cmd, kind)
    }

    /// Opens redirect files / handles
    /// `2>&1` (`duplicate_out`).
    fn init_redirections(interp: &mut Interpreter, cmd: NodeId, kind: Kind) -> Option<Yield> {
        let node = interp.as_cmd(cmd).node;
        let redirect = node.redirect;

        match &node.redirect_file {
            Some(ast::Redirect::Atom(_)) => {
                // ── File redirect (`> path` / `< path` / `>> path` / `&> path`).
                if interp.as_cmd(cmd).redirection_file.is_empty() {
                    return Some(Self::cmd_write_failing_error(
                        interp,
                        cmd,
                        format_args!("bun: ambiguous redirect: at `{}`\n", kind.as_str()),
                    ));
                }

                // `redirection_file` was NUL-terminated by Expansion; build a
                // `&ZStr` over it (path = bytes excluding the trailing NUL).
                // Clone the path bytes so the
                // `&mut interp` open call below doesn't overlap a borrow into
                // the Cmd node.
                let raw = &interp.as_cmd(cmd).redirection_file;
                let path: &bun_core::ZStr = &bun_core::ZBox::from_bytes(&raw[..raw.len() - 1]);
                let perm: bun_sys::Mode = 0o666;
                let cwd_fd = Self::cwd(interp, cmd);

                if redirect.stdin() {
                    let flags = redirect.to_flags();
                    let opened = shell_openat(cwd_fd, path, flags, perm).or_else(|error| {
                        let cwd = Self::shell(interp, cmd).cwd();
                        open_embedded_shell_operand(cwd, path.as_bytes(), flags, error)
                    });
                    match opened {
                        Err(e) => {
                            let sys = e.to_shell_system_error();
                            return Some(Self::cmd_write_failing_error(
                                interp,
                                cmd,
                                format_args!(
                                    "bun: {}: {}",
                                    bstr::BStr::new(sys.message.byte_slice()),
                                    bstr::BStr::new(path.as_bytes()),
                                ),
                            ));
                        }
                        Ok(f) => {
                            let r = interp.init_exclusive_reader(bun_sys::File::from_fd(f));
                            Self::of_mut(interp, cmd).stdin = BuiltinInput::Fd(r);
                            return None;
                        }
                    }
                }

                let cwd = Self::shell(interp, cmd).cwd();
                let refused = refuse_shell_redirect(cwd, path.as_bytes(), redirect.to_flags());
                let result = refused.and_then(|()| {
                    bun_io::open_for_writing_impl(
                        cwd_fd,
                        &path,
                        redirect.to_flags(),
                        perm,
                        false,
                        is_pollable_from_mode,
                        shell_openat,
                    )
                });
                let opened = match result {
                    Err(e) => {
                        let sys = e.to_shell_system_error();
                        return Some(Self::cmd_write_failing_error(
                            interp,
                            cmd,
                            format_args!(
                                "bun: {}: {}",
                                bstr::BStr::new(sys.message.byte_slice()),
                                bstr::BStr::new(path.as_bytes()),
                            ),
                        ));
                    }
                    Ok(f) => {
                        note_shell_redirect(cwd, path.as_bytes(), redirect.to_flags());
                        f
                    }
                };

                // Honor the `target` computed by `open_for_writing_impl` on
                // POSIX so a FIFO/socket target (whose fd is now O_NONBLOCK)
                // takes the pollable path.
                #[cfg(not(windows))]
                let polling = match opened.target {
                    bun_io::WriteTarget::File => io_writer::Polling::Off,
                    bun_io::WriteTarget::Pipe | bun_io::WriteTarget::Tty => {
                        io_writer::Polling::Fifo
                    }
                    bun_io::WriteTarget::Socket => io_writer::Polling::Socket,
                };
                #[cfg(windows)]
                let polling = if bun_sys::windows::is_disk_file(opened.file.fd()) {
                    io_writer::Polling::Off
                } else {
                    io_writer::Polling::Fifo
                };
                let redirect_writer = interp.init_writer(
                    opened.file,
                    io_writer::Flags {
                        polling,
                        #[cfg(not(windows))]
                        nonblock: opened.nonblocking,
                        ..Default::default()
                    },
                );

                if redirect.stdout() {
                    Self::of_mut(interp, cmd).stdout = BuiltinIO::Fd(Rc::clone(&redirect_writer));
                }
                if redirect.stderr() {
                    Self::of_mut(interp, cmd).stderr = BuiltinIO::Fd(redirect_writer);
                }
            }
            Some(ast::Redirect::JsBuf(jsbuf)) => {
                return Some(Yield::BuiltinJsRedirect(cmd, (redirect, *jsbuf)));
            }
            None if redirect.duplicate_out() => {
                // `2>&1` (stderr=true,dup_out=true) → stderr := stdout
                // `1>&2` (stdout=true,dup_out=true) → stdout := stderr
                let io = &interp.as_cmd(cmd).io;
                if redirect.stdout() {
                    let stdout = BuiltinIO::from_out_kind(&io.stdout, IoKind::Stdout);
                    Self::of_mut(interp, cmd).stderr = stdout;
                } else if redirect.stderr() {
                    let stderr = BuiltinIO::from_out_kind(&io.stderr, IoKind::Stderr);
                    Self::of_mut(interp, cmd).stdout = stderr;
                }
            }
            None => {}
        }

        None
    }

    /// JS object redirect (`> ${arraybuf}` / `> ${blob}`). `Some` if the command failed.
    pub(crate) fn init_js_redirect(
        interp: &ShellInterpreter,
        cmd: NodeId,
        (redirect, jsbuf): JsRedirect,
    ) -> crate::jsc::JsResult<Option<Yield>> {
        if let Some(message) = StdinPipe::locate_slice(interp, cmd, (redirect, jsbuf))? {
            return Ok(Some(interp.with_mut(|interp| {
                Self::cmd_write_failing_error(interp, cmd, format_args!("{message}"))
            })));
        }
        let (global, jsval) = interp.global_and_jsobj(jsbuf.idx)?;
        let set_stdin = |it| interp.with_mut(|interp| Self::of_mut(interp, cmd).stdin = it);
        let set_stdout = |it| interp.with_mut(|interp| Self::of_mut(interp, cmd).stdout = it);
        let set_stderr = |it| interp.with_mut(|interp| Self::of_mut(interp, cmd).stderr = it);

        if jsval.js_type().is_array_buffer_like() {
            // Each slot gets its own pin + GC root.
            let root = || {
                PinnedArrayBuffer::root(global, jsval).ok_or_else(|| global.throw_out_of_memory())
            };
            if redirect.stdin() {
                set_stdin(BuiltinInput::ArrayBuf { buf: root()? });
            }
            if redirect.stdout() {
                set_stdout(BuiltinIO::ArrayBuf { buf: root()?, i: 0 });
            }
            if redirect.stderr() {
                set_stderr(BuiltinIO::ArrayBuf { buf: root()?, i: 0 });
            }
        } else if let Some(body) = crate::webcore::body::Value::from_request_or_response(jsval) {
            // SAFETY: returned a live JSC-owned `*mut Value` borrowed
            // from a Response/Request wrapper.
            let body = unsafe { &mut *body };
            let is_file_blob = matches!(body, crate::webcore::body::Value::Blob(b)
                if !b.needs_to_read_file());
            if (redirect.stdout() || redirect.stderr()) && !is_file_blob {
                return Err(global.throw(format_args!(
                    "Cannot redirect stdout/stderr to an immutable blob. Expected a file"
                )));
            }
            if redirect.stdin() {
                body.to_blob_if_possible();
            }
            let store = match body {
                crate::webcore::body::Value::Blob(blob) => blob.store().cloned(),
                _ => None,
            };
            let piped = match redirect.stdin() {
                true => StdinPipe::open(interp, global, body, true),
                false => Ok(None),
            };
            let piped = match piped {
                Ok(piped) => piped,
                Err(thrown) => {
                    let Some(Data::File(file)) = store.as_ref().map(|store| &store.data) else {
                        return Err(thrown);
                    };
                    let (PathOrFileDescriptor::Path(path), Err(err)) =
                        (&file.pathlike, Lazy::open_file_blob(file))
                    else {
                        return Err(thrown);
                    };
                    if !matches!(thrown, crate::jsc::JsError::Thrown)
                        || !global.clear_exception_except_termination()
                    {
                        return Err(thrown);
                    }
                    // As for `< path`.
                    return Ok(Some(interp.with_mut(|interp| {
                        let message = err.to_shell_system_error().message;
                        let (message, path) = (message.byte_slice(), path.slice());
                        Self::cmd_write_failing_error(
                            interp,
                            cmd,
                            format_args!(
                                "bun: {}: {}",
                                bstr::BStr::new(message),
                                bstr::BStr::new(path)
                            ),
                        )
                    })));
                }
            };
            if let Some((pipe, stdin)) = piped {
                interp.with_mut(|interp| {
                    let reader = interp.init_exclusive_reader(stdin);
                    Self::of_mut(interp, cmd).stdin = BuiltinInput::Fd(reader);
                    interp.as_cmd_mut(cmd).stdin_pipe = Some(pipe);
                });
                return Ok(None);
            }
            let blob = body.use_();
            if redirect.stdin() {
                set_stdin(BuiltinInput::Blob(Box::new(blob)));
            }
            if redirect.stdout() {
                set_stdout(BuiltinIO::Discard);
            }
            if redirect.stderr() {
                set_stderr(BuiltinIO::Discard);
            }
        } else if let Some(blob_ref) = jsval.as_class_ref::<crate::webcore::Blob>() {
            if (redirect.stdout() || redirect.stderr()) && !blob_ref.needs_to_read_file() {
                return Err(global.throw(format_args!(
                    "Cannot redirect stdout/stderr to an immutable blob. Expected a file"
                )));
            }
            if redirect.stdin() {
                set_stdin(BuiltinInput::Blob(Box::new(blob_ref.dupe())));
            } else if redirect.stdout() {
                set_stdout(BuiltinIO::Discard);
            } else if redirect.stderr() {
                set_stderr(BuiltinIO::Discard);
            }
        } else {
            return Err(global.throw(format_args!(
                "Unknown JS value used in shell: {}",
                jsval.fmt_string(global)
            )));
        }

        Ok(None)
    }

    /// Sets the owning Cmd's state to
    /// `WaitingWriteErr` and writes to the *Cmd's* `io.stderr` (not the
    /// builtin's, which may already have been redirected).
    pub(crate) fn cmd_write_failing_error(
        interp: &mut Interpreter,
        cmd: NodeId,
        args: core::fmt::Arguments<'_>,
    ) -> Yield {
        use std::io::Write as _;
        let mut buf = Vec::new();
        let _ = buf.write_fmt(args);
        let me = interp.as_cmd_mut(cmd);
        if let OutKind::Fd(fd) = &me.io.stderr {
            me.state = CmdState::WaitingWriteErr;
            let child = io_writer::ChildPtr::new(cmd, io_writer::WriterTag::Cmd);
            return fd.enqueue(child, &buf);
        }
        // No-IO path: append to the shell env's captured stderr and finish
        // synchronously with exit 1 (Cmd::on_io_writer_chunk's behaviour).
        if let OutKind::Pipe(env) = interp.as_cmd(cmd).io.stderr {
            interp.envs[env].buffered_stderr.extend_from_slice(&buf);
        }
        let parent = interp.as_cmd(cmd).base.parent;
        interp.child_done(parent, cmd, 1)
    }

    pub(crate) fn done(interp: &mut Interpreter, cmd: NodeId, exit_code: ExitCode) -> Yield {
        Cmd::on_exec_done(interp, cmd, exit_code)
    }

    /// Look up the Builtin inside a Cmd's `exec` slot.
    #[inline]
    #[track_caller]
    pub(crate) fn of<'a>(interp: &'a Interpreter, cmd: NodeId) -> &'a Builtin {
        match &interp.as_cmd(cmd).exec {
            Exec::Builtin(b) => b,
            _ => panic!("Cmd {} is not running a builtin", cmd),
        }
    }

    #[inline]
    #[track_caller]
    pub(crate) fn of_mut<'a>(interp: &'a mut Interpreter, cmd: NodeId) -> &'a mut Builtin {
        match &mut interp.as_cmd_mut(cmd).exec {
            Exec::Builtin(b) => b,
            _ => panic!("Cmd {} is not running a builtin", cmd),
        }
    }

    /// Shell exec env of the owning Cmd.
    #[inline]
    pub(crate) fn shell<'s, 'a>(interp: &'s Interpreter<'a>, cmd: NodeId) -> &'s ShellExecEnv<'a> {
        &interp.envs[interp.as_cmd(cmd).base.shell]
    }

    #[inline]
    pub(crate) fn shell_mut<'s, 'a>(
        interp: &'s mut Interpreter<'a>,
        cmd: NodeId,
    ) -> &'s mut ShellExecEnv<'a> {
        let shell = interp.as_cmd(cmd).base.shell;
        &mut interp.envs[shell]
    }

    /// Cwd fd of the owning Cmd's shell env.
    #[inline]
    pub(crate) fn cwd(interp: &Interpreter, cmd: NodeId) -> bun_sys::Fd {
        Self::shell(interp, cmd).cwd_fd.fd()
    }

    pub(crate) fn sink_and_state<'a>(
        interp: &'a mut Interpreter,
        cmd: NodeId,
        to: IoKind,
    ) -> (Sink<'a>, &'a mut State) {
        let Exec::Builtin(me) = &mut interp.nodes[cmd.idx()].as_cmd_mut().exec else {
            panic!("Cmd {} is not running a builtin", cmd);
        };
        let out = match to {
            IoKind::Stdout => &mut me.stdout,
            IoKind::Stderr => &mut me.stderr,
        };
        let memory = match out {
            BuiltinIO::Fd(writer) => {
                let child = io_writer::ChildPtr::new(cmd, io_writer::WriterTag::Builtin);
                return (Sink::Fd(FdSink { writer, child }), &mut me.state);
            }
            &mut BuiltinIO::Buf(env, target) => Memory::Captured(match target {
                IoKind::Stdout => &mut interp.envs[env].buffered_stdout,
                IoKind::Stderr => &mut interp.envs[env].buffered_stderr,
            }),
            BuiltinIO::ArrayBuf { buf, i } => Memory::ArrayBuf { buf, i },
            BuiltinIO::Discard => Memory::Discard,
        };
        (Sink::Memory(MemorySink(memory)), &mut me.state)
    }

    /// Performs the last write. Drops the state, which must not own data that a task still uses.
    pub(crate) fn finish(
        interp: &mut Interpreter,
        cmd: NodeId,
        to: IoKind,
        buf: &[u8],
        exit_code: ExitCode,
    ) -> Yield {
        let (sink, state) = Self::sink_and_state(interp, cmd, to);
        *state = State::Exiting(exit_code);
        match sink {
            Sink::Fd(fd) => fd.enqueue(buf),
            Sink::Memory(memory) => {
                let _ = memory.write(buf);
                Self::done(interp, cmd, exit_code)
            }
        }
    }

    /// [`Self::finish`] with `"{kind}: {args}"` on stderr and exit code 1.
    pub(crate) fn fail(interp: &mut Interpreter, cmd: NodeId, args: fmt::Arguments<'_>) -> Yield {
        let message = Self::of(interp, cmd).kind.message(args);
        Self::finish(interp, cmd, IoKind::Stderr, &message, 1)
    }

    pub(crate) fn fail_usage(interp: &mut Interpreter, cmd: NodeId, usage: &[u8]) -> Yield {
        Self::finish(interp, cmd, IoKind::Stderr, usage, 1)
    }

    pub(crate) fn fail_flag(interp: &mut Interpreter, cmd: NodeId, flag: BadFlag<'_>) -> Yield {
        let (problem, flag) = match flag {
            BadFlag::Illegal(flag) => ("illegal option", flag),
            BadFlag::Unsupported(flag) => ("unsupported option, please open a GitHub issue", flag),
        };
        let flag = BStr::new(flag);
        Self::fail(interp, cmd, format_args!("{problem} -- {flag}\n"))
    }

    pub(crate) fn on_io_writer_chunk(
        interp: &mut Interpreter,
        cmd: NodeId,
        err: Option<bun_sys::SystemError>,
    ) -> Yield {
        let me = Self::of_mut(interp, cmd);
        let failed = err.map(|err| me.kind.exit_code_of_failed_write(&err));
        match (&mut me.state, failed) {
            (State::Batch(_), _) => Batch::on_write(interp, cmd),
            (State::Cat(_), _) => cat::Cat::on_write(interp, cmd, failed),
            (State::Exiting(_) | State::Which { .. } | State::Yes(_), Some(code))
            | (&mut State::Exiting(code), None) => Self::done(interp, cmd, code),
            (State::Which { args, missing }, None) => {
                let (args, missing) = (core::mem::take(args), *missing);
                which::print(interp, cmd, args, missing)
            }
            (State::Yes(_), None) => yes::write(interp, cmd),
            (State::Idle | State::Mv(_), _) => Yield::suspended(),
        }
    }
}
