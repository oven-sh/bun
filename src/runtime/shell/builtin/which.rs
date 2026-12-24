//! 1 arg  => returns absolute path of the arg (not found becomes exit code 1)
//!
//! N args => returns absolute path of each separated by newline, if any path
//! is not found, exit code becomes 1, but continues execution until all args
//! are processed.

use std::io::Write as _;

use bstr::BStr;

use crate::shell::ExitCode;
use crate::shell::builtin::{Arg, Args, Builtin, IoKind, Sink, State};
use crate::shell::interpreter::{Interpreter, NodeId};
use crate::shell::yield_::Yield;

pub(crate) fn start(interp: &mut Interpreter, cmd: NodeId, args: &mut Vec<Arg>) -> Yield {
    if args.is_empty() {
        return Builtin::finish(interp, cmd, IoKind::Stdout, b"\n", 1);
    }
    print(interp, cmd, core::mem::take(args).into_iter(), false)
}

/// One write per argument when stdout is a file descriptor.
pub(crate) fn print(
    interp: &mut Interpreter,
    cmd: NodeId,
    mut args: Args,
    mut missing: bool,
) -> Yield {
    let is_fd = matches!(
        Builtin::sink_and_state(interp, cmd, IoKind::Stdout).0,
        Sink::Fd(_)
    );
    let shell = Builtin::shell(interp, cmd);
    let (path_env, cwd) = (shell.export_env.get(b"PATH"), shell.cwd());
    let mut out = Vec::new();
    for arg in args.by_ref() {
        let found = bun_which::which(path_env.unwrap_or_default(), cwd, &arg);
        missing |= found.is_none();
        let _ = match &found {
            Some(path) => (out.write_all(path.as_bytes())).and_then(|()| writeln!(out)),
            None if is_fd => writeln!(out, "{} not found", BStr::new(&arg)),
            // Only captured output has the prefix.
            None => writeln!(out, "which: {} not found", BStr::new(&arg)),
        };
        if is_fd {
            break;
        }
    }
    match Builtin::sink_and_state(interp, cmd, IoKind::Stdout) {
        (Sink::Fd(_), _) if out.is_empty() => {}
        (Sink::Fd(fd), state) => {
            *state = State::Which { args, missing };
            return fd.enqueue(&out);
        }
        (Sink::Memory(memory), _) => drop(memory.write(&out)),
    }
    Builtin::done(interp, cmd, ExitCode::from(missing))
}
