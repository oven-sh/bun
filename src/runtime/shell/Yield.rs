//! Trampoline continuation for the shell interpreter.
//!
//! See the doc comment on `Yield` for the design. The Rust port carries
//! `NodeId`s (indices into `Interpreter::nodes`) instead of `&mut State`
//! borrows — the only `&mut` is the `&mut Interpreter` borrowed per step by
//! `run`.

use core::cell::Cell;
use std::rc::Rc;

use crate::shell::builtin::Builtin;
use crate::shell::interpreter::{Interpreter, NodeId, ShellInterpreter, StateKind, log};
use crate::shell::io_reader::IOReader;
use crate::shell::io_writer::{ChildPtr, IOWriter, on_io_writer_chunk};
use crate::shell::states::cmd::{Cmd, JsRedirect};
use crate::shell::states::pipeline::Pipeline;
use crate::shell::stdin_pipe::StdinPipe;
use crate::shell::{ExitCode, ShellErr};

/// A "continuation" of the shell interpreter. Shell state-machine functions
/// return a `Yield`; `Yield::run` is the trampoline that
/// drives execution without blowing up the call stack.
///
/// Variants name the *next state to step* by `NodeId`. The trampoline looks
/// up the node and matches on its kind (hoisted dispatch — see
/// `Interpreter::next_node`).
#[must_use]
#[derive(strum::IntoStaticStr)]
// OnIoWriterChunk's `err` is constructed inline at several sites in IOWriter.rs;
// boxing it would add an allocation to the synchronous-write fast path for no win.
#[allow(clippy::large_enum_variant)]
pub(crate) enum Yield {
    /// Step the node at this id (`Interpreter::next_node`).
    Next(NodeId),
    /// IOWriter completed a chunk synchronously; fire `on_io_writer_chunk` on
    /// the registered child at top-of-stack.
    OnIoWriterChunk {
        child: ChildPtr,
        written: usize,
        // `bun_sys::SystemError`, consistent with the rest of the shell
        // subsystem (IOWriter/IOReader/Builtin); converted to a JS error at
        // the throw boundary.
        err: Option<bun_sys::SystemError>,
    },
    /// Execution is waiting on async IO (epoll/kqueue/IOCP). The caller's task
    /// callback will resume by calling `.run()` again later.
    Suspended,
    /// The node threw a JS exception; `ShellInterpreter::fail` winds the script down.
    Failed(NodeId),
    Done,

    // These can re-enter the interpreter, so they run outside the borrow.
    Throw(NodeId, ShellErr),
    Finish(ExitCode),
    Spawn(NodeId),
    /// Applies the redirect, then starts the builtin.
    BuiltinJsRedirect(NodeId, JsRedirect),
    /// The command is over. Steps it again without the pipe.
    FinishStdinPipe(NodeId, StdinPipe),
    /// See `IOReader::read_file`.
    #[cfg(not(windows))]
    ReadFile(Rc<IOReader>),
    /// See `IOReader::finish_listeners`.
    OnIoReaderDone(Rc<IOReader>, Option<bun_sys::Error>),
    /// See `IOWriter::fail_pending_writers`.
    OnIoWriterError(Rc<IOWriter>, bun_sys::Error, ChildPtr),
}

impl Yield {
    #[inline]
    pub(crate) const fn suspended() -> Yield {
        Yield::Suspended
    }
    #[inline]
    pub(crate) const fn done() -> Yield {
        Yield::Done
    }
}

thread_local! {
    /// Debug-only re-entrancy guard.
    static DBG_CATCH_EXEC_WITHIN_EXEC: Cell<usize> = const { Cell::new(0) };
}

/// RAII re-entrancy depth guard: increments the thread-local depth counter on
/// construction, decrements on `Drop`. Debug-only (no-op in release).
struct DbgDepthGuard;

impl DbgDepthGuard {
    /// Ideally 1, but resolving the JS Promise in `ShellInterpreter::finish` can
    /// re-enter another shell script.
    const MAX_DEPTH: usize = 2;

    #[inline]
    fn enter(tag: &'static str) -> Self {
        if cfg!(debug_assertions) {
            let n = DBG_CATCH_EXEC_WITHIN_EXEC.get();
            log!("Yield({}) depth = {} + 1", tag, n);
            debug_assert!(n <= Self::MAX_DEPTH);
            DBG_CATCH_EXEC_WITHIN_EXEC.set(n + 1);
        }
        Self
    }
}

impl Drop for DbgDepthGuard {
    #[inline]
    fn drop(&mut self) {
        if cfg!(debug_assertions) {
            DBG_CATCH_EXEC_WITHIN_EXEC.set(DBG_CATCH_EXEC_WITHIN_EXEC.get() - 1);
        }
    }
}

impl Yield {
    /// Trampoline: drive the interpreter until it suspends/finishes.
    pub(crate) fn run(self, interp: &ShellInterpreter) {
        let tag: &'static str = (&self).into();
        let _depth = DbgDepthGuard::enter(tag);

        // A pipeline starts multiple "threads" of execution (`cmd1 | cmd2 | cmd3`).
        // We start cmd1, return to the pipeline, start cmd2, etc. — so we keep
        // a small stack of pipeline NodeIds to resume.
        let mut pipeline_stack: Vec<NodeId> = Vec::new();
        let mut rejection = None;

        // Tail-call trampoline: `loop { state = match state { ... } }`.
        let mut state = self;
        loop {
            state = match state {
                Yield::Next(id) => interp.with_mut(|interp| {
                    if matches!(interp.node(id).kind(), StateKind::Pipeline) {
                        let done = Pipeline::is_done(interp, id);
                        if done {
                            // remove before stepping (next() will deinit it)
                            if let Some(idx) = pipeline_stack.iter().position(|p| *p == id) {
                                pipeline_stack.remove(idx);
                            }
                        } else {
                            debug_assert!(!pipeline_stack.contains(&id));
                            pipeline_stack.push(id);
                        }
                    }
                    interp.next_node(id)
                }),
                Yield::OnIoWriterChunk {
                    child,
                    written,
                    err,
                } => interp.with_mut(|interp| on_io_writer_chunk(interp, child, written, err)),
                Yield::Failed(id) => interp.fail(id, &mut rejection),
                // `with_mut` panics after `finish`.
                Yield::Suspended | Yield::Done if pipeline_stack.is_empty() => break,
                Yield::Suspended | Yield::Done => interp
                    .with_mut(|interp| Self::drain_pipelines(interp, &mut pipeline_stack))
                    .unwrap_or(Yield::Done),
                Yield::Throw(id, err) => {
                    interp.throw(err);
                    Yield::Failed(id)
                }
                Yield::Finish(exit_code) => interp.finish(exit_code),
                Yield::Spawn(cmd) => Cmd::spawn(interp, cmd),
                Yield::BuiltinJsRedirect(cmd, redirect) => {
                    match Builtin::init_js_redirect(interp, cmd, redirect) {
                        Ok(None) => interp.with_mut(|interp| Builtin::start(interp, cmd)),
                        Ok(Some(failed)) => failed,
                        Err(_) => Yield::Failed(cmd),
                    }
                }
                Yield::FinishStdinPipe(cmd, pipe) => match interp.finish_stdin_pipe(pipe) {
                    Ok(()) => Yield::Next(cmd),
                    Err(_) => Yield::Failed(cmd),
                },
                #[cfg(not(windows))]
                Yield::ReadFile(reader) => reader.read_file(interp),
                Yield::OnIoReaderDone(reader, err) => reader.finish_listeners(interp, err.as_ref()),
                // `None`: an inline completion made `child` cancel its chunks, so it has finished.
                Yield::OnIoWriterError(writer, err, child) => writer
                    .fail_pending_writers(interp, &err, Some(child))
                    .unwrap_or(Yield::Done),
            };
        }
        if let Some(rejection) = rejection {
            interp.reject(rejection);
        }
    }

    fn drain_pipelines(
        interp: &mut Interpreter,
        pipeline_stack: &mut Vec<NodeId>,
    ) -> Option<Yield> {
        while let Some(&id) = pipeline_stack.last() {
            if Pipeline::is_starting_cmds(interp, id) {
                return Some(interp.next_node(id));
            }
            pipeline_stack.pop();
            if Pipeline::is_done(interp, id) {
                return Some(interp.next_node(id));
            }
        }
        None
    }
}
