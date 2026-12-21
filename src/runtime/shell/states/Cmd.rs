//! A shell primarily runs commands, so this is the main state node.
//!
//! Execution proceeds: expand assigns → expand redirect → expand argv atoms
//! → resolve to builtin or spawn subprocess → await exit.

use crate::node::PathOrFileDescriptor;
use crate::node::fs::{note_shell_redirect, open_embedded_shell_operand, refuse_shell_redirect};
use crate::shell::ExitCode;
use crate::shell::ast::{self, IoKind};
use crate::shell::builtin::{Builtin, Kind as BuiltinKind};
use crate::shell::interpreter::{
    EnvId, Interpreter, Node, NodeId, OwnedFd, ShellInterpreter, StateKind, log, redirection_openat,
};
use crate::shell::io::{IO, OutKind as IoOutKind};
use crate::shell::states::assigns::{AssignCtx, Assigns};
use crate::shell::states::base::Base;
use crate::shell::states::expansion::Expansion;
use crate::shell::stdin_pipe::{Opened, StdinPipe, blob_in_cwd};
use crate::shell::subproc::{ShellIO, ShellSubprocess, SpawnArgs, Spawned, StdioKind};
use crate::shell::util::{OutKind, Stdio};
use crate::shell::yield_::Yield;
use crate::webcore::blob::store::Data;
use bun_core::strings::trim_suffix;
use bun_ptr::AliasableBox;

pub(crate) struct Cmd<'a> {
    pub(crate) base: Base,
    pub node: &'a ast::Cmd<'a>,
    /// Declared before `io`: a running child is killed before its pipes are closed.
    pub(crate) exec: Exec,
    pub(crate) io: IO,
    /// `Some` while a body is piped into stdin.
    pub(crate) stdin_pipe: Option<StdinPipe>,
    pub(crate) state: CmdState,
    pub args: Vec<Vec<u8>>,
    pub(crate) redirection_file: Vec<u8>,
    pub(crate) exit_code: Option<ExitCode>,
    /// `ctrl_c::count()` at the creation: a redirection is not opened once it has changed.
    pub(crate) ctrl_c_count: u32,
}

#[derive(Default, strum::IntoStaticStr)]
pub enum CmdState {
    #[default]
    Idle,
    ExpandingAssigns,
    ExpandingArgs {
        idx: u32,
    },
    ExpandingRedirect {
        idx: u32,
    },
    Exec,
    WaitingWriteErr,
    Done,
}

#[derive(Default)]
pub(crate) enum Exec {
    #[default]
    None,
    Builtin(Box<Builtin>),
    Subproc(SubprocExec),
}

pub(crate) struct SubprocExec {
    child: AliasableBox<ShellSubprocess>,
    buffered_closed: BufferedIoClosed,
    /// True until `Cmd::spawn` returns, which then continues from `Cmd::state`.
    is_spawning: bool,
}

impl Drop for SubprocExec {
    fn drop(&mut self) {
        self.child.kill();
        self.child.unref();
        // Only the VM-shutdown path has stdio in flight.
        self.child.deinit_in_flight_io();
    }
}

/// `> ${arraybuffer}`, `< ${blob}`, …
pub(crate) type JsRedirect = (ast::RedirectFlags, ast::JSBuf);

/// Tracks which subprocess stdio pipes are still open. Each `Option` is `None`
/// if that fd was *not* piped (e.g. inherited / fd-backed), so it never gates
/// completion. `Some(closed)` means it was piped and must be closed before
/// [`Cmd::has_finished`] returns true.
#[derive(Default)]
pub(crate) struct BufferedIoClosed {
    pub(crate) stdin: Option<bool>,
    pub(crate) stdout: Option<bool>,
    pub(crate) stderr: Option<bool>,
}

const STDIN_NO: usize = 0;
const STDOUT_NO: usize = 1;
const STDERR_NO: usize = 2;

impl BufferedIoClosed {
    /// Build the per-fd closed/buffering state from the command's `Stdio` triple.
    fn from_stdio(io: &[Stdio; 3]) -> Self {
        Self {
            stdin: io[STDIN_NO].is_piped().then_some(false),
            stdout: io[STDOUT_NO].is_piped().then_some(false),
            stderr: io[STDERR_NO].is_piped().then_some(false),
        }
    }

    /// True once stdin, stdout, and stderr have all been closed.
    fn all_closed(&self) -> bool {
        let stdin_closed = self.stdin.unwrap_or(true);
        let stdout_closed = self.stdout.unwrap_or(true);
        let stderr_closed = self.stderr.unwrap_or(true);
        let ret = stdin_closed && stdout_closed && stderr_closed;
        log!(
            "BufferedIOClosed all_closed={} stdin={} stdout={} stderr={}",
            ret,
            stdin_closed,
            stdout_closed,
            stderr_closed
        );
        ret
    }

    /// Mark stdin closed.
    fn close_stdin(&mut self) {
        self.stdin = Some(true);
    }
}

impl<'a> Cmd<'a> {
    pub(crate) fn init(
        interp: &mut Interpreter<'a>,
        shell: EnvId,
        node: &'a ast::Cmd<'a>,
        parent: NodeId,
        io: IO,
    ) -> NodeId {
        interp.alloc_node(Node::Cmd(Cmd {
            base: Base::new(parent, shell),
            node,
            io,
            stdin_pipe: None,
            state: CmdState::Idle,
            args: Vec::new(),
            redirection_file: Vec::new(),
            exec: Exec::None,
            exit_code: None,
            ctrl_c_count: bun_spawn::ctrl_c::count(),
        }))
    }

    pub(crate) fn start(_interp: &Interpreter, this: NodeId) -> Yield {
        Yield::Next(this)
    }

    pub(crate) fn next(interp: &mut Interpreter, this: NodeId) -> Yield {
        loop {
            let (shell, n) = {
                let me = interp.as_cmd(this);
                (me.base.shell, me.node)
            };
            log!(
                "Cmd {} next state={}",
                this,
                <&'static str>::from(&interp.as_cmd(this).state)
            );
            if interp.failed()
                && !matches!(
                    interp.as_cmd(this).state,
                    CmdState::WaitingWriteErr | CmdState::Done
                )
            {
                // The script failed: expand nothing more and do not spawn.
                let me = interp.as_cmd_mut(this);
                me.exit_code = Some(1);
                me.state = CmdState::Done;
                continue;
            }
            match interp.as_cmd(this).state {
                CmdState::Idle => {
                    // What `A=1 cmd` gave the command before.
                    interp.envs[shell].cmd_local_env.clear();
                    if !n.assigns.is_empty() {
                        interp.as_cmd_mut(this).state = CmdState::ExpandingAssigns;
                        let child = Assigns::init(interp, shell, n.assigns, this, AssignCtx::Cmd);
                        return Assigns::start(interp, child);
                    }
                    interp.as_cmd_mut(this).state = CmdState::ExpandingRedirect { idx: 0 };
                    continue;
                }
                CmdState::ExpandingAssigns => {
                    interp.as_cmd_mut(this).state = CmdState::ExpandingRedirect { idx: 0 };
                    continue;
                }
                CmdState::ExpandingRedirect { idx } => {
                    match &n.redirect_file {
                        Some(ast::Redirect::Atom(atom)) if idx == 0 => {
                            let child = Expansion::init(interp, shell, atom, this, false);
                            return Expansion::start(interp, child);
                        }
                        // JsBuf redirects don't need expansion; nor does the
                        // "already expanded" re-entry (`idx > 0`).
                        _ => {}
                    }
                    interp.as_cmd_mut(this).state = CmdState::ExpandingArgs { idx: 0 };
                    continue;
                }
                CmdState::ExpandingArgs { idx } => {
                    let args = n.name_and_args;
                    if (idx as usize) >= args.len() {
                        interp.as_cmd_mut(this).state = CmdState::Exec;
                        continue;
                    }
                    let assign_ctx = idx > 0
                        && is_declaration_utility(&args[0])
                        && is_assignment_word(&args[idx as usize]);
                    let atom = &args[idx as usize];
                    let child = Expansion::init(interp, shell, atom, this, assign_ctx);
                    return Expansion::start(interp, child);
                }
                CmdState::Exec => {
                    return Self::transition_to_exec(interp, this);
                }
                CmdState::WaitingWriteErr => return Yield::suspended(),
                CmdState::Done => {
                    if let Some(pipe) = interp.as_cmd_mut(this).stdin_pipe.take() {
                        return Yield::FinishStdinPipe(this, pipe);
                    }
                    let exit = interp.as_cmd(this).exit_code.unwrap_or(0);
                    let parent = interp.as_cmd(this).base.parent;
                    return interp.child_done(parent, this, exit);
                }
            }
        }
    }

    /// IOWriter completion callback for the error message written in
    /// `WaitingWriteErr`: throw on write failure, otherwise finish the Cmd
    /// with exit code 1.
    pub(crate) fn on_io_writer_chunk(
        interp: &mut Interpreter,
        this: NodeId,
        _written: usize,
        e: Option<bun_sys::SystemError>,
    ) -> Yield {
        if let Some(err) = e {
            return Yield::Throw(this, crate::shell::ShellErr::from_system(err));
        }
        debug_assert!(matches!(
            interp.as_cmd(this).state,
            CmdState::WaitingWriteErr
        ));
        let parent = interp.as_cmd(this).base.parent;
        interp.child_done(parent, this, 1)
    }

    pub(crate) fn child_done(
        interp: &mut Interpreter,
        this: NodeId,
        child: NodeId,
        exit_code: ExitCode,
    ) -> Yield {
        let child_kind = interp.node(child).kind();
        // A nonzero exit from an
        // Assigns or Expansion child aborts the command — write the failing
        // error to stderr and finish with exit 1. Do NOT advance idx.
        if exit_code != 0 && matches!(child_kind, StateKind::Assign | StateKind::Expansion) {
            // Pull the expansion error out
            // before deiniting the child, then write it to stderr via
            // `writeFailingError("{f}\n", err)` and finish with exit 1.
            let err = if matches!(child_kind, StateKind::Expansion) {
                Expansion::take_err(interp, child)
            } else {
                None
            };
            interp.deinit_node(child);
            if let Some(err) = err {
                return Builtin::cmd_write_failing_error(interp, this, format_args!("{}\n", err));
            }
            let me = interp.as_cmd_mut(this);
            me.exit_code = Some(1);
            me.state = CmdState::Done;
            return Yield::Next(this);
        }
        // A Ctrl+C that the command of an expansion handled is used up with it, as in `propagate_interrupt`.
        if bun_spawn::ctrl_c::Child::alive() == 0 {
            interp.as_cmd_mut(this).ctrl_c_count = bun_spawn::ctrl_c::count();
        }
        // Collect output from Expansion children before freeing them; then
        // advance the state machine.
        if matches!(child_kind, StateKind::Expansion) {
            let out = Expansion::take_out(interp, child);
            match interp.as_cmd_mut(this).state {
                CmdState::ExpandingArgs { ref mut idx } => {
                    *idx += 1;
                    let new_idx = *idx;
                    // When the sole
                    // `name_and_args` atom is a `.simple == .cmd_subst`, stash
                    // `e.out_exit_code` so an empty-argv command consisting
                    // only of `$(cmd)` propagates `cmd`'s exit code via the
                    // empty-argv0 branch in `transition_to_exec` (POSIX: "if
                    // there is no command name, but the command contained a
                    // command substitution, the command shall complete with
                    // the exit status of the last command substitution
                    // performed").
                    {
                        let n = interp.as_cmd(this).node;
                        if new_idx == 1
                            && let [ast::Atom::Simple(ast::SimpleAtom::CmdSubst(_))] =
                                n.name_and_args
                        {
                            interp.as_cmd_mut(this).exit_code = Some(out.out_exit_code);
                        }
                    }
                    // `out.bounds` splits the expansion into multiple argv
                    // words (glob/IFS).
                    let me = interp.as_cmd_mut(this);
                    if out.bounds.is_empty() {
                        // An empty
                        // expansion that did *not* see a `""` literal pushes
                        // no arg at all — `$unset` vanishes, only `""` yields
                        // an empty argv word.
                        if !out.buf.is_empty() || out.has_quoted_empty {
                            me.args.push(out.buf);
                        }
                    } else {
                        let mut prev = 0usize;
                        for &b in &out.bounds {
                            me.args.push(out.buf[prev..b as usize].to_vec());
                            prev = b as usize;
                        }
                        me.args.push(out.buf[prev..].to_vec());
                    }
                }
                CmdState::ExpandingRedirect { ref mut idx } => {
                    *idx += 1;
                    // Zero words or >1 word (glob/brace split) leave the buffer
                    // empty so the ambiguous-redirect check in
                    // `Builtin::init_redirections` / `init_subproc_redirections` fires.
                    let mut buf = if out.bounds.is_empty() {
                        out.buf
                    } else {
                        Vec::new()
                    };
                    if !buf.is_empty() && buf.last() != Some(&0) {
                        buf.push(0);
                    }
                    interp.as_cmd_mut(this).redirection_file = buf;
                }
                _ => {}
            }
        }
        interp.deinit_node(child);
        Yield::Next(this)
    }

    /// Resolves argv[0] to a builtin or falls through to subprocess spawn
    /// (still gated).
    fn transition_to_exec(interp: &mut Interpreter, this: NodeId) -> Yield {
        // Empty/null argv[0] → exit
        // with the exit code from a sole command-substitution (stashed by
        // `child_done` from `Expansion::out_exit_code`), else 0.
        let me = interp.as_cmd(this);
        let first_arg = me.args.first().map_or(&b""[..], |a| trim_suffix(a, b"\0"));
        if first_arg.is_empty() {
            let exit = me.exit_code.unwrap_or(0);
            let parent = me.base.parent;
            return interp.child_done(parent, this, exit);
        }

        if let Some(kind) = BuiltinKind::from_argv0(first_arg) {
            log!("Cmd {} exec builtin={:?}", this, kind);
            if let Some(y) = Builtin::init(interp, this, kind) {
                return y;
            }
            debug_assert!(matches!(interp.as_cmd(this).exec, Exec::Builtin(_)));
            return Builtin::start(interp, this);
        }

        Yield::Spawn(this)
    }

    /// Fills `spawn_args`. `Some(yield)` when a failing-error write was queued.
    fn init_subproc(
        interp: &mut Interpreter,
        this: NodeId,
        args: &mut [Vec<u8>],
        spawn_args: &mut SpawnArgs<'_>,
        shellio: &mut ShellIO,
        redirection_fd: &mut Option<OwnedFd>,
    ) -> Option<Yield> {
        let me = interp.nodes[this.idx()].as_cmd_mut();
        let env = &mut interp.envs[me.base.shell];
        // NUL-terminate every arg for the argv of a subprocess.
        for a in args.iter_mut() {
            if a.last() != Some(&0) {
                a.push(0);
            }
        }
        let first_arg = trim_suffix(&args[0], b"\0");

        // Two entries for one name leave it to the program which of them it reads.
        {
            let local = &env.cmd_local_env;
            spawn_args.fill_env(
                env.export_env
                    .iter()
                    .filter(|(key, _)| !local.contains(key)),
            );
            spawn_args.fill_env(local.iter());
        }

        // Resolve argv[0] via PATH (`bun_which::which`).
        let resolved: Option<Vec<u8>> = {
            match bun_which::which(spawn_args.path, env.cwd(), first_arg) {
                Some(z) => Some(z.as_bytes().to_vec()),
                None if first_arg == b"bun" || first_arg == b"bun-debug" => {
                    bun_core::self_exe_path()
                        .ok()
                        .map(|z| z.as_bytes().to_vec())
                }
                None => None,
            }
        };
        let Some(mut resolved) = resolved else {
            // writeFailingError("bun: command not found: {s}\n") →
            // `.waiting_write_err` → onIOWriterChunk → `parent.childDone(this, 1)`.
            return Some(Builtin::cmd_write_failing_error(
                interp,
                this,
                format_args!("bun: command not found: {}\n", bstr::BStr::new(first_arg)),
            ));
        };
        // See `bun_which::is_batch_file`.
        if cfg!(windows) && bun_which::is_batch_file(&resolved) {
            let mut rest = args.iter().skip(1).map(|a| trim_suffix(a, b"\0"));
            if let Some(arg) = rest.find(|a| bun_which::batch_arg_has_cmd_metachars(a)) {
                return Some(Builtin::cmd_write_failing_error(
                    interp,
                    this,
                    format_args!(
                        "bun: refusing to pass argument with cmd.exe special characters to a batch file: {}\n",
                        bstr::BStr::new(arg)
                    ),
                ));
            }
        }
        // Replace argv[0] with the resolved absolute path (NUL-terminated for
        // `execve`).
        resolved.push(0);
        args[0] = resolved;
        spawn_args.cwd = env.cwd().into();

        // Convert shell IO → subprocess stdio.
        me.io.to_subproc_stdio(&mut spawn_args.stdio, shellio);

        spawn_args.foreground = !interp.in_background(this);

        // Apply file/`2>&1` redirects on
        // top of the IO-derived stdio.
        let argv0 = trim_suffix(&args[0], b"\0");
        Self::init_subproc_redirections(interp, this, argv0, &mut spawn_args.stdio, redirection_fd)
    }

    pub(crate) fn spawn(interp: &ShellInterpreter, this: NodeId) -> Yield {
        let (mut args, js_redirect) = interp.with_mut(|interp| {
            let me = interp.as_cmd_mut(this);
            let js_redirect = match me.node.redirect_file {
                Some(ast::Redirect::JsBuf(jsbuf)) => Some((me.node.redirect, jsbuf)),
                _ => None,
            };
            (core::mem::take(&mut me.args), js_redirect)
        });
        let arena = bun_alloc::Arena::new();
        let mut spawn_args = SpawnArgs::default::<false>(&arena, interp);
        let mut shellio = ShellIO::default();
        let mut redirection_fd = None;
        if let Some(y) = interp.with_mut(|interp| {
            let fd = &mut redirection_fd;
            Self::init_subproc(interp, this, &mut args, &mut spawn_args, &mut shellio, fd)
        }) {
            return y;
        }
        // The command's end of the pipe, open until it has its own copy.
        let mut _stdin = None;
        if let Some(redirect) = js_redirect {
            let output_path = match Self::output_path_of_response(interp, redirect) {
                Ok(path) => path,
                Err(_) => return Yield::Failed(this),
            };
            if let Some(path) = output_path {
                if let Some(y) = interp.with_mut(|interp| {
                    let (stdio, fd) = (&mut spawn_args.stdio, &mut redirection_fd);
                    Self::open_redirection_file(interp, this, &path, stdio, fd)
                }) {
                    return y;
                }
            } else {
                match Self::init_subproc_js_redirect(interp, redirect, &mut spawn_args) {
                    Ok(Opened::AtHand) => {}
                    Ok(Opened::Piped(pipe, stdin)) => {
                        spawn_args.stdio[STDIN_NO] = Stdio::Fd(stdin.fd());
                        _stdin = Some(stdin);
                        interp.with_mut(|interp| interp.as_cmd_mut(this).stdin_pipe = Some(pipe));
                    }
                    Ok(Opened::Unreadable(message)) => {
                        return interp.with_mut(|interp| {
                            Builtin::cmd_write_failing_error(
                                interp,
                                this,
                                format_args!("{message}"),
                            )
                        });
                    }
                    Err(_) => return Yield::Failed(this),
                }
            }
        }

        let buffered_closed = BufferedIoClosed::from_stdio(&spawn_args.stdio);
        spawn_args.argv.reserve_exact(args.len() + 1);
        for arg in &args {
            let arg = bun_core::CStrRef::from_slice_with_nul(arg);
            spawn_args.argv.push(Some(arg));
        }

        let spawn_result = ShellSubprocess::spawn_async(interp, &shellio, spawn_args, this);
        let (child, spawned, readers) = match spawn_result {
            Ok(result) => result,
            Err(e) => {
                drop((shellio, redirection_fd));
                drop(arena);
                if let Some(pipe) =
                    interp.with_mut(|interp| interp.as_cmd_mut(this).stdin_pipe.take())
                {
                    pipe.cancel();
                }
                return interp.with_mut(|interp| {
                    Builtin::cmd_write_failing_error(interp, this, format_args!("{}\n", e))
                });
            }
        };
        let is_stdin_closed = buffered_closed.stdin.is_some() && !child.has_stdin_writer();
        interp.with_mut(|interp| {
            interp.as_cmd_mut(this).exec = Exec::Subproc(SubprocExec {
                child,
                buffered_closed,
                is_spawning: true,
            });
            if is_stdin_closed {
                // Always `Suspended` while `is_spawning`.
                let _ = Self::buffered_input_close(interp, this);
            }
        });
        for reader in readers.into_iter().flatten() {
            reader.start(interp);
        }
        drop((shellio, redirection_fd));
        interp.with_mut(|interp| Self::subprocess(interp, this).r#ref());
        drop(arena);

        if spawned == Spawned::Unwatched {
            ShellSubprocess::reap(interp, this);
        }

        interp.with_mut(|interp| {
            let me = interp.as_cmd_mut(this);
            if let Exec::Subproc(sub) = &mut me.exec {
                sub.is_spawning = false;
            }
            if matches!(me.state, CmdState::Done) {
                return Yield::Next(this);
            }
            Yield::suspended()
        })
    }

    /// Applies `> file` and `2>&1` to the stdio triple. `Some(yield)` when a failing-error write was queued.
    fn init_subproc_redirections(
        interp: &mut Interpreter,
        this: NodeId,
        argv0: &[u8],
        stdio: &mut [Stdio; 3],
        redirection_fd: &mut Option<OwnedFd>,
    ) -> Option<Yield> {
        let node = interp.as_cmd(this).node;
        let flags = node.redirect;

        let Some(redirect) = &node.redirect_file else {
            if flags.duplicate_out() {
                if flags.stdout() {
                    stdio[STDERR_NO] = Stdio::Dup2(crate::api::bun_spawn::stdio::Dup2 {
                        out: StdioKind::Stderr,
                        to: StdioKind::Stdout,
                    });
                }
                if flags.stderr() {
                    stdio[STDOUT_NO] = Stdio::Dup2(crate::api::bun_spawn::stdio::Dup2 {
                        out: StdioKind::Stdout,
                        to: StdioKind::Stderr,
                    });
                }
            }
            return None;
        };

        match redirect {
            // See `init_subproc_js_redirect`.
            ast::Redirect::JsBuf(_) => {}
            ast::Redirect::Atom(_) => {
                if interp.as_cmd(this).redirection_file.is_empty() {
                    return Some(Builtin::cmd_write_failing_error(
                        interp,
                        this,
                        format_args!("bun: ambiguous redirect: at `{}`\n", bstr::BStr::new(argv0)),
                    ));
                }
                let raw = &interp.as_cmd(this).redirection_file;
                let path = &bun_core::ZBox::from_bytes(&raw[..raw.len() - 1]);
                return Self::open_redirection_file(interp, this, path, stdio, redirection_fd);
            }
        }
        None
    }

    /// Opens `path` for the command, with the flags of `>` or `>>`. `Some(yield)` when a failing-error write was queued.
    fn open_redirection_file(
        interp: &mut Interpreter,
        this: NodeId,
        path: &bun_core::ZStr,
        stdio: &mut [Stdio; 3],
        redirection_fd: &mut Option<OwnedFd>,
    ) -> Option<Yield> {
        let flags = interp.as_cmd(this).node.redirect;
        log!("Expanded Redirect: {}\n", bstr::BStr::new(path.as_bytes()));
        let shell = Builtin::shell(interp, this);
        let cwd_fd = shell.cwd_fd.fd();
        let refused = refuse_shell_redirect(shell.cwd(), path.as_bytes(), flags.to_flags());
        let ctrl_c_count = interp.as_cmd(this).ctrl_c_count;
        let opened = refused
            .and_then(|()| redirection_openat(cwd_fd, path, flags.to_flags(), 0o666, ctrl_c_count));
        let opened = opened.inspect(|_| {
            note_shell_redirect(shell.cwd(), path.as_bytes(), flags.to_flags());
        });
        let opened = opened.or_else(|error| {
            open_embedded_shell_operand(shell.cwd(), path.as_bytes(), flags.to_flags(), error)
        });
        let redirfd = match opened {
            Ok(fd) => redirection_fd.insert(OwnedFd(fd)),
            Err(e) => return Some(Builtin::redirection_failed(interp, this, &e, path)),
        };
        set_stdio_from_redirect(stdio, flags, redirfd.fd());
        None
    }

    /// The path, if output goes into the file of a `Response`, as in `>> ${new Response(Bun.file(path))}`.
    pub(crate) fn output_path_of_response(
        interp: &ShellInterpreter,
        (flags, val): JsRedirect,
    ) -> crate::jsc::JsResult<Option<bun_core::ZBox>> {
        if flags.stdin() {
            return Ok(None);
        }
        let (_, jsval) = interp.global_and_jsobj(val.idx)?;
        let Some(response) = jsval.as_class_ref::<crate::webcore::Response>() else {
            return Ok(None);
        };
        let body = response.get_body_value();
        body.to_blob_if_possible();
        let crate::webcore::body::Value::Blob(blob) = body else {
            return Ok(None);
        };
        Ok(match blob.store.get().as_deref().map(|store| &store.data) {
            Some(Data::File(file)) => match &file.pathlike {
                PathOrFileDescriptor::Path(path) => Some(bun_core::ZBox::from_bytes(path.slice())),
                PathOrFileDescriptor::Fd(_) => None,
            },
            _ => None,
        })
    }

    fn init_subproc_js_redirect(
        interp: &ShellInterpreter,
        (flags, val): JsRedirect,
        spawn_args: &mut SpawnArgs<'_>,
    ) -> crate::jsc::JsResult<Opened> {
        let stdio = &mut spawn_args.stdio;
        let (global, jsval) = interp.global_and_jsobj(val.idx)?;

        if let Some(buf) = jsval.as_array_buffer(global) {
            if flags.stdin() {
                let bytes = buf.byte_slice();
                // An empty buffer delivers EOF immediately, as in `Stdio::extract_blob`.
                stdio[STDIN_NO] = if bytes.is_empty() {
                    Stdio::Ignore
                } else {
                    Stdio::Blob(crate::webcore::blob::Any::from_owned_slice(bytes.to_vec()))
                };
            }
            let mut redirect_out = |fd: usize, slot: &mut Option<crate::jsc::PinnedArrayBuffer>| {
                let Some(buf) = crate::jsc::PinnedArrayBuffer::root(global, jsval) else {
                    return Err(global.throw_out_of_memory());
                };
                stdio[fd] = Stdio::Pipe;
                *slot = Some(buf);
                Ok(())
            };
            if flags.duplicate_out() || flags.stdout() {
                redirect_out(STDOUT_NO, &mut spawn_args.redirect_stdout)?;
            }
            if flags.duplicate_out() || flags.stderr() {
                redirect_out(STDERR_NO, &mut spawn_args.redirect_stderr)?;
            }
        } else if let Some(blob_ref) = jsval.as_class_ref::<crate::webcore::Blob>() {
            let mut blob = blob_ref.dupe();
            if flags.stdin()
                && (crate::webcore::blob::is_slice_of_its_own(&blob)
                    || blob.is_slice_of_found_file.get())
            {
                blob = match blob_in_cwd(&blob, &spawn_args.cwd) {
                    Ok(blob) => blob,
                    Err(message) => return Ok(Opened::Unreadable(message)),
                };
            }
            if flags.stdin()
                && (crate::webcore::blob::is_slice_of_its_own(&blob)
                    || blob.is_slice_of_found_file.get()
                    || blob.is_parts())
            {
                let mut body = crate::webcore::body::Value::Blob(blob);
                return StdinPipe::open(interp, global, &mut body, true);
            }
            if flags.stdin() {
                stdio[STDIN_NO].extract_blob(
                    global,
                    crate::webcore::blob::Any::Blob(blob),
                    STDIN_NO as i32,
                )?;
            } else if flags.stdout() {
                stdio[STDOUT_NO].extract_blob(
                    global,
                    crate::webcore::blob::Any::Blob(blob),
                    STDOUT_NO as i32,
                )?;
            } else if flags.stderr() {
                stdio[STDERR_NO].extract_blob(
                    global,
                    crate::webcore::blob::Any::Blob(blob),
                    STDERR_NO as i32,
                )?;
            }
        } else if let Some(req) = jsval.as_class_ref::<crate::webcore::Response>() {
            req.get_body_value().to_blob_if_possible();
            if flags.stdin() {
                let body = req.get_body_value();
                let is_file_slice = matches!(&*body, crate::webcore::body::Value::Blob(blob) if crate::webcore::blob::is_slice_of_its_own(blob) || blob.is_slice_of_found_file.get());
                match StdinPipe::open(interp, global, body, is_file_slice)? {
                    Opened::AtHand => {}
                    opened => return Ok(opened),
                }
                let b = req.get_body_value().use_as_any_blob();
                stdio[STDIN_NO].extract_blob(global, b, STDIN_NO as i32)?;
            }
            if flags.stdout() {
                let b = req.get_body_value().use_as_any_blob();
                stdio[STDOUT_NO].extract_blob(global, b, STDOUT_NO as i32)?;
            }
            if flags.stderr() {
                let b = req.get_body_value().use_as_any_blob();
                stdio[STDERR_NO].extract_blob(global, b, STDERR_NO as i32)?;
            }
        } else {
            return Err(global.throw(format_args!(
                "Unknown JS value used in shell: {}",
                jsval.fmt_string(global)
            )));
        }
        Ok(Opened::AtHand)
    }

    /// Called by `Builtin::done` / subprocess exit handler.
    pub(crate) fn on_exec_done(
        interp: &mut Interpreter,
        this: NodeId,
        exit_code: ExitCode,
    ) -> Yield {
        log!("Cmd {} execDone exit={}", this, exit_code);
        {
            let me = interp.as_cmd_mut(this);
            me.exit_code = Some(exit_code);
            me.state = CmdState::Done;
        }
        Yield::Next(this)
    }

    /// Drops `exec` for the VM-shutdown finalizer: defuses the
    /// `> ${arraybuffer}` unpins first — the heap sweep already deleted the
    /// `JSC::ArrayBuffer` impls they would write to.
    pub(crate) fn deinit_from_finalizer(&mut self) {
        match &mut self.exec {
            Exec::Builtin(b) => b.defuse_array_buf_pins(),
            Exec::Subproc(sub) => sub.child.defuse_array_buffer_unpins(),
            Exec::None => {}
        }
        self.exec = Exec::None;
    }

    /// The script failed: stop the subprocess. Its exit finishes the Cmd through `on_exit`.
    pub(crate) fn kill_subprocess(&self) {
        if let Exec::Subproc(sub) = &self.exec {
            sub.child.kill();
        }
    }

    // ── Subprocess callbacks ──────────────────────────────────────────────

    #[track_caller]
    pub(crate) fn subprocess<'s>(interp: &'s Interpreter, this: NodeId) -> &'s ShellSubprocess {
        match &interp.as_cmd(this).exec {
            Exec::Subproc(sub) => &sub.child,
            _ => unreachable!("Cmd {} is not running a subprocess", this),
        }
    }

    /// True once the command has both an exit code and (for subprocesses)
    /// all buffered stdio closed.
    pub(crate) fn has_finished(&self) -> bool {
        log!("Cmd has_finished exit_code={:?}", self.exit_code);
        if self.exit_code.is_none() {
            return false;
        }
        match &self.exec {
            Exec::None => true,
            Exec::Builtin(_) => false,
            Exec::Subproc(sub) => sub.buffered_closed.all_closed(),
        }
    }

    /// Mark the subprocess's buffered stdin as closed.
    pub(crate) fn buffered_input_close(interp: &mut Interpreter, this: NodeId) -> Yield {
        let me = interp.as_cmd_mut(this);
        let Exec::Subproc(sub) = &mut me.exec else {
            return Yield::suspended();
        };
        sub.buffered_closed.close_stdin();
        me.finish_if_done(this)
    }

    /// A chunk of the subprocess's output has been written to the shell's own stdout/stderr.
    pub(crate) fn on_captured_writer_chunk(
        interp: &mut Interpreter,
        this: NodeId,
        kind: OutKind,
        written: usize,
        err: Option<bun_sys::SystemError>,
    ) -> Yield {
        let Exec::Subproc(sub) = &mut interp.as_cmd_mut(this).exec else {
            return Yield::suspended();
        };
        let Some(pipe) = sub.child.reader_mut(kind) else {
            return Yield::suspended();
        };
        pipe.on_iowriter_chunk(written, err);
        if !pipe.is_done() {
            return Yield::suspended();
        }
        Self::buffered_output_close(interp, this, kind)
    }

    /// Mark the subprocess's buffered stdout/stderr as closed (flushing the
    /// captured bytes into the shell buffers).
    pub(crate) fn buffered_output_close(
        interp: &mut Interpreter,
        this: NodeId,
        kind: OutKind,
    ) -> Yield {
        log!("cmd close buffered {:?}", kind);
        let me = interp.nodes[this.idx()].as_cmd_mut();
        let Exec::Subproc(sub) = &mut me.exec else {
            return Yield::suspended();
        };
        let Some(pipe) = sub.child.reader_mut(kind).take() else {
            return Yield::suspended();
        };
        let (closed, io, io_kind) = match kind {
            OutKind::Stdout => (
                &mut sub.buffered_closed.stdout,
                &me.io.stdout,
                IoKind::Stdout,
            ),
            OutKind::Stderr => (
                &mut sub.buffered_closed.stderr,
                &me.io.stderr,
                IoKind::Stderr,
            ),
        };
        *closed = Some(true);
        pipe.detach();
        if let Some(e) = pipe.take_captured_error() {
            me.exit_code = Some(e.get_errno() as ExitCode);
        }
        let output = pipe.buffered_output.take();
        match (io, kind) {
            _ if me.node.redirect.redirects_elsewhere(io_kind) => {}
            (IoOutKind::Fd(writer), _) => writer.capture(output.slice()),
            // Quiet, or inside a cmd substitution.
            (&IoOutKind::Pipe(env), OutKind::Stdout) => {
                let buffered = &mut interp.envs[env].buffered_stdout;
                buffered.extend_from_slice(output.slice());
            }
            (&IoOutKind::Pipe(env), OutKind::Stderr) => {
                let buffered = &mut interp.envs[env].buffered_stderr;
                buffered.extend_from_slice(output.slice());
            }
        }
        me.finish_if_done(this)
    }

    /// Called by `CmdHandle::on_process_exit`.
    pub(crate) fn on_exit(
        interp: &mut Interpreter,
        this: NodeId,
        exit_code: ExitCode,
        interrupted: bool,
    ) -> Yield {
        log!("cmd exit code={}", exit_code);
        let me = interp.as_cmd_mut(this);
        me.base.interrupted |= interrupted;
        // Keep the errno a stdio error already recorded.
        if me.exit_code.is_none() {
            me.exit_code = Some(exit_code);
        }
        me.finish_if_done(this)
    }

    /// `Done` once the exit code and every piped stdio are in; the caller runs
    /// the Yield.
    fn finish_if_done(&mut self, this: NodeId) -> Yield {
        if matches!(self.state, CmdState::Done) || !self.has_finished() {
            return Yield::suspended();
        }
        self.state = CmdState::Done;
        match &self.exec {
            Exec::Subproc(sub) if !sub.is_spawning => Yield::Next(this),
            // Builtins finish through `Builtin::done`.
            _ => Yield::suspended(),
        }
    }
}

/// True when argv0 is the literal word `export`, the only declaration
/// builtin the Bun shell has.
fn is_declaration_utility(argv0: &ast::Atom) -> bool {
    matches!(argv0, ast::Atom::Simple(ast::SimpleAtom::Text(t)) if **t == b"export"[..])
}

/// True when the word starts with a literal `NAME=` prefix where `NAME` is a
/// valid shell identifier. A name produced by an expansion does not count,
/// like in bash.
fn is_assignment_word(atom: &ast::Atom) -> bool {
    let first = match atom {
        ast::Atom::Simple(s) => s,
        ast::Atom::Compound(c) => match c.atoms.first() {
            Some(s) => s,
            None => return false,
        },
    };
    let ast::SimpleAtom::Text(text) = first else {
        return false;
    };
    let Some(eq) = bun_core::strings::index_of_char_usize(text, b'=') else {
        return false;
    };
    let name = &text[..eq];
    let Some((&head, tail)) = name.split_first() else {
        return false;
    };
    (head.is_ascii_alphabetic() || head == b'_')
        && tail.iter().all(|&b| b.is_ascii_alphanumeric() || b == b'_')
}

fn set_stdio_from_redirect(stdio: &mut [Stdio; 3], flags: ast::RedirectFlags, fd: bun_sys::Fd) {
    if flags.stdin() {
        stdio[0] = Stdio::Fd(fd);
    }
    if flags.duplicate_out() {
        stdio[1] = Stdio::Fd(fd);
        stdio[2] = Stdio::Fd(fd);
    } else {
        if flags.stdout() {
            stdio[1] = Stdio::Fd(fd);
        }
        if flags.stderr() {
            stdio[2] = Stdio::Fd(fd);
        }
    }
}
