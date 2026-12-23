//! What touch, mkdir, ls, cp and rm share: pool tasks that each come back with something to print.

use core::sync::atomic::Ordering;
use std::collections::VecDeque;

use crate::shell::ExitCode;
use crate::shell::builtin::{Builtin, IoKind, Sink, State};
use crate::shell::interpreter::{Interpreter, NodeId};
use crate::shell::yield_::Yield;

#[derive(Default)]
pub(crate) struct Batch {
    failed: bool,
    /// An entry per write in flight. Any completion takes the oldest, and prints it if it is `Some`.
    writes: VecDeque<Option<Vec<u8>>>,
    #[cfg(windows)]
    pub(crate) ebusy: Option<Box<super::cp::Ebusy>>,
}

impl Batch {
    pub(crate) fn start(interp: &mut Interpreter, cmd: NodeId, tasks: usize) {
        let me = Builtin::of_mut(interp, cmd);
        *me.running.get_mut() = tasks;
        me.state = State::Batch(Batch::default());
    }

    pub(crate) fn of<'a>(interp: &'a mut Interpreter, cmd: NodeId) -> Option<&'a mut Batch> {
        match &mut Builtin::of_mut(interp, cmd).state {
            State::Batch(batch) => Some(batch),
            _ => None,
        }
    }

    pub(crate) fn report(
        interp: &mut Interpreter,
        cmd: NodeId,
        err: Option<Vec<u8>>,
        out: Vec<u8>,
    ) -> Yield {
        let me = Builtin::of_mut(interp, cmd);
        if let State::Batch(batch) = &mut me.state {
            me.running.fetch_sub(1, Ordering::SeqCst);
            batch.failed |= err.is_some();
        }
        Self::print(interp, cmd, err, out)
    }

    fn print(interp: &mut Interpreter, cmd: NodeId, err: Option<Vec<u8>>, out: Vec<u8>) -> Yield {
        if let Some(err) = err {
            match Builtin::sink_and_state(interp, cmd, IoKind::Stderr) {
                (Sink::Fd(fd), State::Batch(batch)) => {
                    batch.writes.push_back(Some(out));
                    return fd.enqueue(&err);
                }
                (Sink::Fd(_), _) => return Yield::suspended(),
                (Sink::Memory(memory), _) => drop(memory.write(&err)),
            }
        }
        match Builtin::sink_and_state(interp, cmd, IoKind::Stdout) {
            // An empty write completes at once, which releases what the oldest entry holds back.
            (Sink::Fd(fd), State::Batch(batch)) if !out.is_empty() || !batch.writes.is_empty() => {
                batch.writes.push_back(None);
                return fd.enqueue(&out);
            }
            (Sink::Fd(_), _) => {}
            (Sink::Memory(memory), _) => drop(memory.write(&out)),
        }
        Self::settle(interp, cmd)
    }

    /// Whether the write failed makes no difference.
    pub(crate) fn on_write(interp: &mut Interpreter, cmd: NodeId) -> Yield {
        match Self::of(interp, cmd).and_then(|batch| batch.writes.pop_front().flatten()) {
            Some(out) => Self::print(interp, cmd, None, out),
            None => Self::settle(interp, cmd),
        }
    }

    pub(crate) fn settle(interp: &mut Interpreter, cmd: NodeId) -> Yield {
        let me = Builtin::of_mut(interp, cmd);
        let State::Batch(batch) = &mut me.state else {
            return Yield::suspended();
        };
        if me.running.load(Ordering::SeqCst) > 0 || !batch.writes.is_empty() {
            return Yield::suspended();
        }
        // These errors do not change the exit code.
        #[cfg(windows)]
        if let Some(task) = batch.ebusy.as_mut().and_then(|it| it.next_failure()) {
            let (err, out) = task.take_report();
            drop(task);
            return Self::print(interp, cmd, err, out);
        }
        let exit_code = ExitCode::from(batch.failed);
        Builtin::done(interp, cmd, exit_code)
    }
}
