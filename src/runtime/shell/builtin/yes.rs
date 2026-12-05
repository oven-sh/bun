use crate::shell::builtin::{Arg, Builtin, IoKind, Sink, State};
use crate::shell::interpreter::{Interpreter, NodeId, ShellInterpreterPtr};
use crate::shell::yield_::Yield;

use bun_event_loop::AnyTaskWithExtraContext::{AnyTaskWithExtraContext, MiniTask};
use bun_event_loop::{BoxedTask, TaskTag, task_tag};

pub(crate) fn start(interp: &mut Interpreter, cmd: NodeId, args: &[Arg]) -> Yield {
    let mut line = Vec::new();
    for arg in args {
        line.extend_from_slice(arg);
        line.push(b' ');
    }
    match line.last_mut() {
        Some(last) => *last = b'\n',
        None => line.extend_from_slice(b"y\n"),
    }

    const BUFSIZ: usize = 8192;
    let chunk = line.repeat((BUFSIZ / line.len()).max(1));
    if let (Sink::Fd(_), state) = Builtin::sink_and_state(interp, cmd, IoKind::Stdout) {
        *state = State::Yes(chunk);
        return write(interp, cmd);
    }
    let task = YesTask {
        chunk,
        interp: interp.owner(),
        cmd,
        mini_task: AnyTaskWithExtraContext::default(),
    };
    Box::new(task).write(interp)
}

pub(crate) fn write(interp: &mut Interpreter, cmd: NodeId) -> Yield {
    match Builtin::sink_and_state(interp, cmd, IoKind::Stdout) {
        (Sink::Fd(fd), State::Yes(chunk)) => fd.enqueue(chunk),
        _ => Yield::suspended(),
    }
}

/// `yes` to memory, where no write completes later.
pub(crate) struct YesTask {
    chunk: Vec<u8>,
    /// Live when the task runs: the interpreter waits for `cmd`, which only this task can finish.
    interp: ShellInterpreterPtr,
    cmd: NodeId,
    mini_task: AnyTaskWithExtraContext,
}

impl YesTask {
    /// Writes four chunks, then yields to the event loop.
    fn write(self: Box<Self>, interp: &mut Interpreter) -> Yield {
        let cmd = self.cmd;
        for _ in 0..4 {
            if let (Sink::Memory(memory), _) = Builtin::sink_and_state(interp, cmd, IoKind::Stdout)
                && let Err(e) = memory.write(&self.chunk)
            {
                let name = bstr::BStr::new(e.name());
                return Builtin::fail(interp, cmd, format_args!("{name}\n"));
            }
        }
        interp.enqueue_task_after_yield(self, |this| &mut this.mini_task);
        Yield::suspended()
    }
}

impl BoxedTask for YesTask {
    const TAG: TaskTag = task_tag::ShellYesTask;
    fn release_unrun(self: Box<Self>) {}
    /// See [`ShellTask`](crate::shell::interpreter::ShellTask): a step of a shell script always runs.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl MiniTask for YesTask {
    fn run_from_main_thread(self: Box<Self>) {
        // SAFETY: the interpreter is live (see `YesTask::interp`), and this runs on its thread.
        let interp = unsafe { self.interp.get() };
        interp.resume(|interp| self.write(interp));
    }
}
