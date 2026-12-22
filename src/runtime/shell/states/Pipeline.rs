use bun_sys::{File, SignalCode};

use crate::shell::ExitCode;
use crate::shell::ast;
use crate::shell::interpreter::{EnvId, Interpreter, Node, NodeId, log};
use crate::shell::io::{IO, InKind, OutKind};
use crate::shell::io_writer;
use crate::shell::states::base::Base;
use crate::shell::states::cmd::Cmd;
use crate::shell::states::cond_expr::CondExpr;
use crate::shell::states::r#if::If;
use crate::shell::states::subshell::Subshell;
use crate::shell::yield_::Yield;

pub(crate) struct Pipeline<'a> {
    pub(crate) base: Base,
    pub node: &'a ast::Pipeline<'a>,
    pub(crate) io: IO,
    pub(crate) exited_count: u32,
    /// `None` until `setup_commands` has inited every child.
    pub(crate) cmds: Option<Box<[CmdOrResult]>>,
    pub(crate) state: PipelineState,
    /// `ctrl_c::count()` before the first member started.
    ctrl_c_count: u32,
}

pub(crate) enum CmdOrResult {
    Cmd(NodeId),
    Result(ExitCode),
}

pub(crate) enum PipelineState {
    /// `idx` is the next `cmds[]` slot to start.
    StartingCmds {
        idx: u32,
    },
    Pending,
    WaitingWriteErr,
    Done {
        exit_code: ExitCode,
    },
}

impl Default for PipelineState {
    fn default() -> Self {
        Self::StartingCmds { idx: 0 }
    }
}

impl<'a> Pipeline<'a> {
    pub(crate) fn init(
        interp: &mut Interpreter<'a>,
        shell: EnvId,
        node: &'a ast::Pipeline<'a>,
        parent: NodeId,
        io: IO,
    ) -> NodeId {
        interp.alloc_node(Node::Pipeline(Pipeline {
            base: Base::new(parent, shell),
            node,
            io,
            exited_count: 0,
            cmds: None,
            state: PipelineState::default(),
            ctrl_c_count: 0,
        }))
    }

    pub(crate) fn start(_interp: &Interpreter, this: NodeId) -> Yield {
        Yield::Next(this)
    }

    /// Queried by the trampoline (`Yield::run`) to manage the pipeline stack.
    #[inline]
    pub(crate) fn is_done(interp: &Interpreter, this: NodeId) -> bool {
        matches!(interp.as_pipeline(this).state, PipelineState::Done { .. })
    }

    #[inline]
    pub(crate) fn is_starting_cmds(interp: &Interpreter, this: NodeId) -> bool {
        matches!(
            interp.as_pipeline(this).state,
            PipelineState::StartingCmds { .. }
        )
    }

    pub(crate) fn next(interp: &mut Interpreter, this: NodeId) -> Yield {
        match interp.as_pipeline(this).state {
            PipelineState::StartingCmds { idx } => Self::next_starting(interp, this, idx),
            PipelineState::Pending | PipelineState::WaitingWriteErr => Yield::suspended(),
            PipelineState::Done { exit_code } => {
                let parent = interp.as_pipeline(this).base.parent;
                interp.child_done(parent, this, exit_code)
            }
        }
    }

    /// Starts ONE child per call; `drain_pipelines` (Yield.rs) re-enters
    /// `Pipeline::next` for the next one once the current child suspends.
    fn next_starting(interp: &mut Interpreter, this: NodeId, idx: u32) -> Yield {
        if interp.failed() {
            // A nested pipeline's member failed while this one was still starting.
            if interp.as_pipeline(this).cmds.is_none() {
                return Self::finish(interp, this, 1);
            }
            Self::release_unstarted(interp, this, 1);
            return Self::finish_if_all_exited(interp, this);
        }
        if interp.as_pipeline(this).cmds.is_none() {
            debug_assert_eq!(idx, 0);
            interp.as_pipeline_mut(this).ctrl_c_count = bun_spawn::ctrl_c::count();
            if let Some(y) = Self::setup_commands(interp, this) {
                return y;
            }
        }

        let next = {
            let me = interp.as_pipeline(this);
            let cmds = me.cmds.as_deref().expect("set by setup_commands");
            cmds.get(idx as usize).map(|slot| match slot {
                CmdOrResult::Cmd(id) => *id,
                CmdOrResult::Result(_) => {
                    unreachable!("pipeline child {} finished before it was started", idx)
                }
            })
        };
        let Some(child) = next else {
            // All children started; wait for their `child_done` callbacks.
            interp.as_pipeline_mut(this).state = PipelineState::Pending;
            return Yield::suspended();
        };
        if interp.as_pipeline(this).ctrl_c_count != bun_spawn::ctrl_c::count() {
            // bash starts every member before it waits for one, so Ctrl+C reaches them all.
            Self::release_unstarted(interp, this, SignalCode::SIGINT.to_exit_code().into());
            interp.as_pipeline_mut(this).base.interrupted = true;
            return Self::finish_if_all_exited(interp, this);
        }
        interp.as_pipeline_mut(this).state = PipelineState::StartingCmds { idx: idx + 1 };
        interp.start_node(child)
    }

    /// Creates the pipes and inits every child without starting any, so a
    /// failed pipe or dup finishes the pipeline (`Some(yield)`) while no child
    /// runs a subtree that `deinit` cannot reach.
    fn setup_commands(interp: &mut Interpreter, this: NodeId) -> Option<Yield> {
        let (node, shell) = (
            interp.as_pipeline(this).node,
            interp.as_pipeline(this).base.shell,
        );
        let items: &[ast::PipelineItem] = node.items;
        let cmd_count = items
            .iter()
            .filter(|it| !matches!(it, ast::PipelineItem::Assigns(_)))
            .count();

        if cmd_count == 0 {
            // An empty pipeline finishes with 0.
            return Some(Self::finish(interp, this, 0));
        }

        let mut pipes: Vec<[File; 2]> = Vec::with_capacity(cmd_count - 1);
        for _ in 0..cmd_count - 1 {
            // On POSIX use a
            // UNIX stream socketpair via `socketpairForShell` — on macOS
            // that variant intentionally skips SO_NOSIGPIPE so the
            // subprocess writing to a closed read end is killed by SIGPIPE
            // (like a real shell) instead of seeing EPIPE and printing
            // "Broken pipe" to stderr; on Windows use pipe().
            #[cfg(windows)]
            let r = bun_sys::pipe();
            #[cfg(unix)]
            let r = bun_sys::socketpair_for_shell(libc::AF_UNIX, libc::SOCK_STREAM, 0, false);
            match r {
                Ok(p) => pipes.push(p.map(File::from_fd)),
                Err(e) => {
                    drop(pipes);
                    let sys_err = e.to_shell_system_error();
                    return Some(Self::write_failing_error(
                        interp,
                        this,
                        format_args!("bun: {}\n", sys_err.message),
                    ));
                }
            }
        }

        let mut pipes = pipes.into_iter();
        let mut read_end: Option<File> = None;
        let mut cmds: Vec<CmdOrResult> = Vec::with_capacity(cmd_count);
        for item in items {
            if matches!(item, ast::PipelineItem::Assigns(_)) {
                continue;
            }
            let child_io = {
                let me = interp.as_pipeline(this);
                let stdin = if let Some(read_end) = read_end.take() {
                    InKind::Fd(interp.init_reader(read_end))
                } else {
                    me.io.stdin.clone()
                };
                let stdout = if let Some([read, write]) = pipes.next() {
                    read_end = Some(read);
                    // The POSIX pipe is actually a socketpair end (see above).
                    let w = interp.init_writer(
                        write,
                        io_writer::Flags {
                            #[cfg(windows)]
                            polling: io_writer::Polling::Fifo,
                            #[cfg(not(windows))]
                            polling: io_writer::Polling::Socket,
                            ..Default::default()
                        },
                    );
                    OutKind::Fd(w)
                } else {
                    me.io.stdout.clone()
                };
                IO {
                    stdin,
                    stdout,
                    stderr: me.io.stderr.clone(),
                }
            };

            // Each pipeline child gets its own duped env (var assignments
            // inside a pipeline must not leak to siblings or the parent).
            let env = match interp.envs[shell].dupe_for_subshell() {
                Ok(d) => d,
                Err(e) => {
                    drop((child_io, read_end, pipes));
                    interp.as_pipeline_mut(this).cmds = Some(cmds.into_boxed_slice());
                    let sys_err = e.to_shell_system_error();
                    return Some(Self::write_failing_error(
                        interp,
                        this,
                        format_args!("bun: {}\n", sys_err.message),
                    ));
                }
            };

            let id = match *item {
                ast::PipelineItem::Cmd(c) => Cmd::init(interp, shell, c, this, child_io),
                ast::PipelineItem::Subshell(s) => {
                    let id = Subshell::init(interp, env, s, this, child_io);
                    cmds.push(CmdOrResult::Cmd(id));
                    continue;
                }
                ast::PipelineItem::If(f) => If::init(interp, shell, f, this, child_io),
                ast::PipelineItem::CondExpr(c) => CondExpr::init(interp, shell, c, this, child_io),
                ast::PipelineItem::Assigns(_) => unreachable!("skipped above"),
            };
            interp.set_own_env(id, env);
            cmds.push(CmdOrResult::Cmd(id));
        }
        interp.as_pipeline_mut(this).cmds = Some(cmds.into_boxed_slice());
        None
    }

    /// Mark the pipeline done with `exit_code`. Returns `Next(this)` so the
    /// trampoline sees `is_done`, removes us from `pipeline_stack`, and
    /// `next()` reports to the parent. Calling `child_done(parent, ..)`
    /// directly would free this node while it is still on `pipeline_stack`.
    fn finish(interp: &mut Interpreter, this: NodeId, exit_code: ExitCode) -> Yield {
        interp.as_pipeline_mut(this).state = PipelineState::Done { exit_code };
        Yield::Next(this)
    }

    /// Same shape as `Builtin::cmd_write_failing_error`: `.fd` stderr
    /// enqueues an async write and parks in `WaitingWriteErr` (resumed by
    /// `on_io_writer_chunk`); otherwise append to the captured stderr buffer
    /// and finish with exit 1.
    fn write_failing_error(
        interp: &mut Interpreter,
        this: NodeId,
        args: core::fmt::Arguments<'_>,
    ) -> Yield {
        use std::io::Write as _;
        let mut buf = Vec::new();
        let _ = buf.write_fmt(args);
        let me = interp.as_pipeline_mut(this);
        if let OutKind::Fd(fd) = &me.io.stderr {
            // Only the fd arm transitions state.
            me.state = PipelineState::WaitingWriteErr;
            let child = io_writer::ChildPtr::new(this, io_writer::WriterTag::Pipeline);
            return fd.enqueue(child, &buf);
        }
        if let OutKind::Pipe(env) = interp.as_pipeline(this).io.stderr {
            interp.envs[env].buffered_stderr.extend_from_slice(&buf);
        }
        Self::finish(interp, this, 1)
    }

    /// IOWriter completion callback for the error message written in
    /// `WaitingWriteErr`. The pipeline finishes with exit code 1 whether or
    /// not the write succeeded: the parent always needs a completion, and a
    /// failed stderr write has nowhere else to be reported.
    pub(crate) fn on_io_writer_chunk(
        interp: &mut Interpreter,
        this: NodeId,
        _written: usize,
        _err: Option<bun_sys::SystemError>,
    ) -> Yield {
        debug_assert!(matches!(
            interp.as_pipeline(this).state,
            PipelineState::WaitingWriteErr
        ));
        Self::finish(interp, this, 1)
    }

    pub(crate) fn child_done(
        interp: &mut Interpreter,
        this: NodeId,
        child: NodeId,
        exit_code: ExitCode,
    ) -> Yield {
        log!(
            "Pipeline {} childDone (child={} exit={})",
            this,
            child,
            exit_code
        );
        interp.deinit_node(child);
        // Find the child in `cmds` and replace with its result.
        Self::record_result(interp, this, child, exit_code);
        if interp.failed() {
            Self::release_unstarted(interp, this, 1);
        }
        Self::finish_if_all_exited(interp, this)
    }

    /// `Done` once every member reported, else keep waiting for the rest.
    fn finish_if_all_exited(interp: &mut Interpreter, this: NodeId) -> Yield {
        let me = interp.as_pipeline(this);
        let Some(cmds) = me.cmds.as_deref() else {
            return Yield::suspended();
        };
        if cmds.is_empty() || (me.exited_count as usize) < cmds.len() {
            return Yield::suspended();
        }
        // Exit code = last command's exit code (bash semantics).
        // For a single-runnable pipeline `last_exit_code` stays 0: only
        // inspect `cmds[len-1]` when `len >= 2`.
        let exit = if cmds.len() >= 2 {
            match cmds.last() {
                Some(CmdOrResult::Result(e)) => *e,
                _ => 0,
            }
        } else {
            0
        };
        interp.as_pipeline_mut(this).state = PipelineState::Done { exit_code: exit };
        Yield::Next(this)
    }

    fn record_result(interp: &mut Interpreter, this: NodeId, child: NodeId, exit_code: ExitCode) {
        let me = interp.as_pipeline_mut(this);
        me.exited_count += 1;
        if let Some(cmds) = &mut me.cmds {
            for slot in cmds.iter_mut() {
                if matches!(slot, CmdOrResult::Cmd(id) if *id == child) {
                    *slot = CmdOrResult::Result(exit_code);
                    break;
                }
            }
        }
    }

    /// Frees the members that never started so their pipe ends close. They count as ended with `exit_code`.
    fn release_unstarted(interp: &mut Interpreter, this: NodeId, exit_code: ExitCode) {
        let PipelineState::StartingCmds { idx } = interp.as_pipeline(this).state else {
            return;
        };
        let unstarted: Vec<NodeId> = interp
            .as_pipeline(this)
            .cmds
            .as_deref()
            .map(|cmds| {
                cmds.iter()
                    .skip(idx as usize)
                    .filter_map(|slot| match slot {
                        CmdOrResult::Cmd(id) => Some(*id),
                        CmdOrResult::Result(_) => None,
                    })
                    .collect()
            })
            .unwrap_or_default();
        for child in unstarted {
            log!("Pipeline {} release unstarted child {}", this, child);
            interp.deinit_node(child);
            Self::record_result(interp, this, child, exit_code);
        }
        interp.as_pipeline_mut(this).state = PipelineState::Pending;
    }

    pub(crate) fn deinit(interp: &mut Interpreter, this: NodeId) {
        log!("Pipeline {} deinit", this);
        // Only children that never started (setup failed) are still here.
        let cmds = interp.as_pipeline_mut(this).cmds.take();
        if let Some(cmds) = cmds {
            for c in cmds.into_vec() {
                if let CmdOrResult::Cmd(id) = c {
                    interp.deinit_node(id);
                }
            }
        }
    }
}
