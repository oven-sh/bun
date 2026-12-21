//! `< ${response}` when the body is a stream: it is piped into the command's stdin as it arrives.

use bstr::BStr;
use bun_jsc::js_promise::Status;
use bun_jsc::{JSGlobalObject, JSValue, JsError, JsResult, Strong, SysErrorJsc as _};
use bun_ptr::RefPtr;
use bun_sys::File;

use crate::shell::interpreter::ShellInterpreter;
use crate::webcore::blob::store::Data;
use crate::webcore::file_reader::Lazy;
use crate::webcore::file_sink::FileSink;
use crate::webcore::node_types::PathOrFileDescriptor;
use crate::webcore::{Blob, ReadableStream, body};

pub(crate) struct StdinPipe {
    sink: RefPtr<FileSink>,
    /// Settled once the body has ended or failed, or the command's end is closed.
    done: Strong,
}

/// What an input object gives a command.
pub(crate) enum Opened {
    /// The second is the command's end.
    Piped(StdinPipe, File),
    /// Its bytes are at hand.
    AtHand,
    /// The message that `< path` gives for its file.
    Unreadable(String),
}

/// `blob` after `<`, of the file that its relative path names in `cwd`. `Err` is the message if it isn't a part of that one.
pub(crate) fn blob_in_cwd(blob: &Blob, cwd: &[u8]) -> Result<Blob, String> {
    let Some(in_cwd) = crate::webcore::blob::file_in_cwd(blob, cwd) else {
        return Ok(blob.dupe());
    };
    if blob.is_slice_of_found_file.get()
        && !bun_sys::getcwd_alloc().is_ok_and(|program| program.as_bytes() == cwd)
        && crate::webcore::blob::is_of_another_file(blob, &in_cwd)
    {
        return Err(format!(
            "bun: {}: this slice is of the file in the program's working directory, which is not the shell's. Use an absolute path",
            BStr::new(blob.store_path().unwrap_or_default())
        ));
    }
    Ok(in_cwd)
}

impl StdinPipe {
    /// A file counts as at hand unless `streams_files`.
    pub(crate) fn open(
        interp: &ShellInterpreter,
        global: &JSGlobalObject,
        body: &mut body::Value,
        streams_files: bool,
    ) -> JsResult<Opened> {
        let store = match body {
            body::Value::Blob(blob) if streams_files => blob.store().cloned(),
            _ => None,
        };
        let thrown = match Self::open_stream(interp, global, body, streams_files) {
            Ok(Some((pipe, stdin))) => return Ok(Opened::Piped(pipe, stdin)),
            Ok(None) => return Ok(Opened::AtHand),
            Err(thrown) => thrown,
        };
        let Some(Data::File(file)) = store.as_ref().map(|store| &store.data) else {
            return Err(thrown);
        };
        let (PathOrFileDescriptor::Path(path), Err(err)) =
            (&file.pathlike, Lazy::open_file_blob(file))
        else {
            return Err(thrown);
        };
        if !matches!(thrown, JsError::Thrown) || !global.clear_exception_except_termination() {
            return Err(thrown);
        }
        let message = err.to_shell_system_error().message;
        Ok(Opened::Unreadable(format!(
            "bun: {}: {}",
            BStr::new(message.byte_slice()),
            BStr::new(path.as_written())
        )))
    }

    fn open_stream(
        interp: &ShellInterpreter,
        global: &JSGlobalObject,
        body: &mut body::Value,
        streams_files: bool,
    ) -> JsResult<Option<(StdinPipe, File)>> {
        let vm = global.bun_vm();
        let context = (interp.context.get()).and_then(|id| vm.graph_context(id));
        let cx = global.js_thread(context.unwrap_or_else(|| vm.root_context()));
        let mut stream = body.stream_unless_at_hand(&cx)?;
        if let body::Value::Blob(blob) = body
            && (blob.is_parts() || streams_files && (blob.needs_to_read_file() || blob.is_s3()))
        {
            if blob.needs_to_read_file() {
                crate::webcore::blob::read_to_its_end(blob);
            }
            stream = ReadableStream::from_js(body.to_readable_stream(&cx)?, global)?;
        }
        let Some(mut stream) = stream else {
            return Ok(None);
        };
        let opened = create_pipe().and_then(|[ours, theirs]| {
            Ok((FileSink::create_with_pipe(interp.event_loop, ours)?, theirs))
        });
        let (sink, theirs) = match opened {
            Ok(opened) => opened,
            Err(err) => return Err(global.throw_value(err.to_js(global))),
        };
        sink.close_with_graph(cx.context());
        let piped = {
            let _entered = interp.event_loop.entered();
            (sink.pipe_stream(&mut stream, global))
                .map(|done| {
                    if let Some(promise) = done.as_any_promise() {
                        promise.set_handled(global.vm());
                    }
                    Strong::create(done, global)
                })
                .map_err(|err| global.take_error(err))
        };
        let done = piped.map_err(|err| global.throw_value(err))?;
        let pipe = StdinPipe { sink, done };
        if let Some(err) = pipe.error(global) {
            return Err(global.throw_value(err));
        }
        Ok(Some((pipe, theirs)))
    }

    /// The command is over. Cancels a body that it did not read to the end, and throws if the body failed.
    pub(crate) fn finish(self, global: &JSGlobalObject) -> JsResult<()> {
        if let Some(err) = self.error(global) {
            return Err(global.throw_value(err));
        }
        self.cancel();
        Ok(())
    }

    /// Runs script. The command sees the end of its input.
    pub(crate) fn cancel(&self) {
        if self.status() == Some(Status::Pending) {
            self.sink.cancel_pipe();
        }
    }

    fn status(&self) -> Option<Status> {
        Some(self.done.get().as_any_promise()?.status())
    }

    /// The command may stop reading early, so a write that finds its end closed is not one.
    fn error(&self, global: &JSGlobalObject) -> Option<JSValue> {
        let done = self.done.get();
        let promise = done.as_any_promise()?;
        (promise.status() == Status::Rejected && !self.sink.reader_closed())
            .then(|| promise.result(global.vm()))
    }
}

/// Our end, then the command's.
#[cfg(unix)]
fn create_pipe() -> bun_sys::Result<[File; 2]> {
    let pair = bun_sys::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, false)?;
    let pair = pair.map(File::from_fd);
    bun_sys::set_nonblocking(pair[0].fd())?;
    // The default is 8 KB.
    #[cfg(target_os = "macos")]
    {
        use bun_sys::net::setsockopt_int;
        let size = 1024 * 512;
        let _ = setsockopt_int(pair[0].fd(), libc::SOL_SOCKET, libc::SO_SNDBUF, size);
        let _ = setsockopt_int(pair[1].fd(), libc::SOL_SOCKET, libc::SO_RCVBUF, size);
    }
    Ok(pair)
}

#[cfg(windows)]
fn create_pipe() -> bun_sys::Result<[File; 2]> {
    use bun_sys::windows::{PipeDirection, PipeMode, create_pipe_pair};
    let direction = PipeDirection::Outbound;
    let pair = create_pipe_pair(PipeMode::Overlapped, PipeMode::Synchronous, direction)
        .map_err(|err| bun_sys::Error::from_win32(err, bun_sys::Tag::pipe))?;
    Ok([pair.ours.into(), pair.theirs.into()])
}
