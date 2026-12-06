use std::rc::Rc;

use bun_core::ZStr;

use crate::shell::ExitCode;
use crate::shell::builtin::{
    Arg, Args, BadFlag, Builtin, BuiltinInput, IoKind, Kind, Sink, State, split_flags,
};
use crate::shell::interpreter::{Interpreter, NodeId, shell_openat};
use crate::shell::io_reader::{ChildPtr as ReaderChildPtr, IOReader, ReaderTag};
use crate::shell::yield_::Yield;

/// One input on its way to stdout.
pub(crate) struct Cat {
    reader: Rc<IOReader>,
    files: Args,
    /// Chunks queued on stdout and not written yet.
    pending: usize,
    /// What the reader finished with, 0 at EOF.
    ended: Option<ExitCode>,
}

pub(crate) fn start(interp: &mut Interpreter, cmd: NodeId, args: &mut Vec<Arg>) -> Yield {
    if let ([flag, ..], _) = split_flags(args) {
        return Builtin::fail_flag(interp, cmd, reject(flag));
    }
    if !args.is_empty() {
        return Cat::open(interp, cmd, core::mem::take(args).into_iter());
    }
    let stdin = &mut Builtin::of_mut(interp, cmd).stdin;
    if let BuiltinInput::Fd(reader) = stdin {
        let reader = Rc::clone(reader);
        return Cat::read(interp, cmd, reader, Args::default());
    }
    let stdin = core::mem::replace(stdin, BuiltinInput::Ignore);
    let input = match &stdin {
        BuiltinInput::ArrayBuf { buf } => buf.slice(),
        BuiltinInput::Blob(blob) => blob.blob.shared_view(),
        BuiltinInput::Fd(_) | BuiltinInput::Ignore => b"",
    };
    let next = Builtin::finish(interp, cmd, IoKind::Stdout, input, 0);
    Builtin::of_mut(interp, cmd).stdin = stdin;
    next
}

fn reject(flag: &[u8]) -> BadFlag<'_> {
    match flag {
        [] | [_] => BadFlag::Illegal(flag),
        [_, b'b' | b'e' | b'n' | b's' | b't' | b'u' | b'v', ..] => BadFlag::Unsupported(&flag[..2]),
        [_, _, rest @ ..] => BadFlag::Illegal(rest),
    }
}

fn listener(cmd: NodeId) -> ReaderChildPtr {
    ReaderChildPtr {
        node: cmd,
        tag: ReaderTag::Cat,
    }
}

impl Cat {
    fn of<'a>(interp: &'a mut Interpreter, cmd: NodeId) -> Option<&'a mut Cat> {
        match &mut Builtin::of_mut(interp, cmd).state {
            State::Cat(cat) => Some(cat),
            _ => None,
        }
    }

    fn open(interp: &mut Interpreter, cmd: NodeId, mut files: Args) -> Yield {
        // Closes the previous file first.
        Builtin::of_mut(interp, cmd).state = State::Idle;
        let Some(mut path) = files.next() else {
            return Builtin::done(interp, cmd, 0);
        };
        path.push(0);
        let path = ZStr::from_slice_with_nul(&path);
        match shell_openat(Builtin::cwd(interp, cmd), path, bun_sys::O::RDONLY, 0) {
            Ok(fd) => {
                let reader = interp.init_exclusive_reader(bun_sys::File::from_fd(fd));
                Self::read(interp, cmd, reader, files)
            }
            Err(e) => {
                #[cfg(windows)]
                let e = if e.path.starts_with(b"\\\\?\\GLOBALROOT") {
                    let cwd = Builtin::cwd(interp, cmd);
                    match bun_sys::path_at(cwd, &[b"/", &**path].concat()) {
                        Ok(shown) if !bun_paths::is_absolute(path) => e.with_path(&shown),
                        _ => e.with_path(path),
                    }
                } else {
                    e
                };
                Builtin::finish(interp, cmd, IoKind::Stderr, &Kind::Cat.task_error(&e), 1)
            }
        }
    }

    fn read(interp: &mut Interpreter, cmd: NodeId, reader: Rc<IOReader>, files: Args) -> Yield {
        reader.add_reader(listener(cmd));
        let next = reader.start();
        Builtin::of_mut(interp, cmd).state = State::Cat(Cat {
            reader,
            files,
            pending: 0,
            ended: None,
        });
        next
    }

    fn step(interp: &mut Interpreter, cmd: NodeId) -> Yield {
        let Some(cat) = Self::of(interp, cmd) else {
            return Yield::suspended();
        };
        match cat.ended {
            _ if cat.pending > 0 => Yield::suspended(),
            None => cat.reader.resume(),
            Some(0) => {
                let files = core::mem::take(&mut cat.files);
                Self::open(interp, cmd, files)
            }
            Some(errno) => Builtin::done(interp, cmd, errno),
        }
    }

    pub(crate) fn on_write(
        interp: &mut Interpreter,
        cmd: NodeId,
        failed: Option<ExitCode>,
    ) -> Yield {
        let Some(exit_code) = failed else {
            if let Some(cat) = Self::of(interp, cmd) {
                cat.pending = cat.pending.saturating_sub(1);
            }
            return Self::step(interp, cmd);
        };
        if let (Sink::Fd(fd), _) = Builtin::sink_and_state(interp, cmd, IoKind::Stdout) {
            fd.cancel_queued();
        }
        if let Some(cat) = Self::of(interp, cmd) {
            cat.reader.remove_reader(listener(cmd));
        }
        Builtin::done(interp, cmd, exit_code)
    }

    /// The reader pauses while every `cat` on it still writes.
    pub(crate) fn awaits_write(interp: &Interpreter, cmd: NodeId) -> bool {
        matches!(&Builtin::of(interp, cmd).state, State::Cat(cat) if cat.pending > 0)
    }

    pub(crate) fn on_io_reader_chunk(
        interp: &mut Interpreter,
        cmd: NodeId,
        chunk: &[u8],
        remove: &mut bool,
    ) -> Yield {
        *remove = false;
        match Builtin::sink_and_state(interp, cmd, IoKind::Stdout) {
            (Sink::Fd(fd), State::Cat(cat)) => {
                cat.pending += 1;
                fd.enqueue(chunk)
            }
            (Sink::Fd(_), _) => Yield::done(),
            (Sink::Memory(memory), _) => {
                let _ = memory.write(chunk);
                Yield::done()
            }
        }
    }

    pub(crate) fn on_io_reader_done(
        interp: &mut Interpreter,
        cmd: NodeId,
        err: Option<bun_sys::SystemError>,
    ) -> Yield {
        // A read error ends the input like EOF does: the chunks already queued are still written.
        if let Some(cat) = Self::of(interp, cmd) {
            cat.ended = Some(err.map_or(0, |e| e.get_errno() as ExitCode));
        }
        Self::step(interp, cmd)
    }
}
