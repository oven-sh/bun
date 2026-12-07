//! Carries stdin/stdout/stderr for a state node.
//!
//! `IO` is a plain `Clone` value; `IOReader`/`IOWriter` are `Rc`-refcounted.

use crate::api::bun_spawn::stdio::Stdio;
use crate::shell::interpreter::EnvId;
use crate::shell::io_reader::IOReader;
use crate::shell::io_writer::IOWriter;
use crate::shell::shell_body::subproc::ShellIO;

#[derive(Clone)]
pub(crate) struct IO {
    pub(crate) stdin: InKind,
    pub(crate) stdout: OutKind,
    pub(crate) stderr: OutKind,
}

impl IO {
    /// Sum of stdin/stdout/stderr.
    pub(crate) fn memory_cost(&self) -> usize {
        let mut size = core::mem::size_of::<IO>();
        size += self.stdin.memory_cost();
        size += self.stdout.memory_cost();
        size += self.stderr.memory_cost();
        size
    }

    /// Maps the state-node IO triple onto
    /// `subproc::Stdio` for [`ShellSubprocess::spawn_async`], and stashes the
    /// owning `IOWriter` `Rc`s on `shellio` so [`PipeReader`]'s captured-writer
    /// path can tee subprocess output back into the JS-side buffers.
    pub(crate) fn to_subproc_stdio(&self, stdio: &mut [Stdio; 3], shellio: &mut ShellIO) {
        stdio[0] = self.stdin.to_subproc_stdio();
        stdio[1] = self.stdout.to_subproc_stdio(&mut shellio.stdout);
        stdio[2] = self.stderr.to_subproc_stdio(&mut shellio.stderr);
    }
}

#[derive(Clone)]
pub(crate) enum InKind {
    Fd(std::rc::Rc<IOReader>),
}

/// Write to a file descriptor (via `IOWriter`), tee into a captured buffer,
/// or pipe to a subprocess.
#[derive(Clone)]
pub(crate) enum OutKind {
    Fd(std::rc::Rc<IOWriter>),
    /// Appends to a buffer of this env.
    Pipe(EnvId),
}

impl InKind {
    fn memory_cost(&self) -> usize {
        match self {
            InKind::Fd(r) => r.memory_cost(),
        }
    }

    fn to_subproc_stdio(&self) -> Stdio {
        match self {
            InKind::Fd(r) => Stdio::Fd(r.fd()),
        }
    }
}

impl OutKind {
    fn memory_cost(&self) -> usize {
        match self {
            OutKind::Fd(fd) => fd.memory_cost(),
            _ => 0,
        }
    }

    /// Retains the `IOWriter` Rc on
    /// `shellio` so the subprocess's `PipeReader::captured_writer` can drain
    /// captured bytes into it after the spawn returns.
    fn to_subproc_stdio(&self, shellio: &mut Option<std::rc::Rc<IOWriter>>) -> Stdio {
        match self {
            OutKind::Fd(val) => {
                *shellio = Some(std::rc::Rc::clone(val));
                if val.captured.is_some() {
                    Stdio::Capture
                } else {
                    Stdio::Fd(val.fd())
                }
            }
            OutKind::Pipe(_) => Stdio::Pipe,
        }
    }
}
