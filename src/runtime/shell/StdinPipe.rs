//! `< ${response}` when the body is a stream: it is piped into the command's stdin as it arrives.

use bun_jsc::js_promise::Status;
use bun_jsc::{JSGlobalObject, JSValue, JsResult, Strong, SysErrorJsc as _};
use bun_ptr::RefPtr;
use bun_sys::File;

use crate::node::{PathLike, PathOrFileDescriptor};
use crate::shell::builtin::Builtin;
use crate::shell::interpreter::{NodeId, ShellInterpreter};
use crate::shell::states::cmd::JsRedirect;
use crate::webcore::blob::store::{self, Data, Store, StoreExt as _};
use crate::webcore::blob::{Blob, is_file_slice};
use crate::webcore::file_reader::Lazy;
use crate::webcore::file_sink::FileSink;
use crate::webcore::{ReadableStream, body};

pub(crate) struct StdinPipe {
    sink: RefPtr<FileSink>,
    /// Settled once the body has ended or failed, or the command's end is closed.
    done: Strong,
}

impl StdinPipe {
    /// Makes a slice of a file behave like `< path`: its path is relative to the shell's directory, and the result is
    /// the message for the failed command if the file can't be opened.
    pub(crate) fn locate_slice(
        interp: &ShellInterpreter,
        cmd: NodeId,
        (redirect, object): JsRedirect,
    ) -> JsResult<Option<String>> {
        let (_, object) = interp.global_and_jsobj(object.idx)?;
        let Some(body) = body::Value::from_request_or_response(object) else {
            return Ok(None);
        };
        // SAFETY: the script's object keeps its body alive, and no script runs while it is borrowed.
        let body = unsafe { &mut *body };
        if !redirect.stdin() {
            return Ok(None);
        }
        body.to_blob_if_possible();
        let body::Value::Blob(blob) = body else {
            return Ok(None);
        };
        let Some(PathOrFileDescriptor::Path(path)) = file_of(blob).map(|file| &file.pathlike)
        else {
            return Ok(None);
        };
        if !is_file_slice(blob) {
            return Ok(None);
        }
        let written = path.slice().to_vec();
        if !bun_paths::is_absolute(&written) {
            let resolved = interp.with_mut(|interp| {
                bun_paths::Path::resolve_as_os(Builtin::shell(interp, cmd).cwd(), &written)
            });
            let path = PathLike::owned(resolved.as_bytes().to_vec());
            let store = Store::init_file(PathOrFileDescriptor::Path(path), None);
            blob.store.set(store.ok());
        }
        let Some(Err(err)) = file_of(blob).map(Lazy::open_file_blob) else {
            return Ok(None);
        };
        let message = err.to_shell_system_error().message;
        let (message, written) = (
            bstr::BStr::new(message.byte_slice()),
            bstr::BStr::new(&written),
        );
        Ok(Some(format!("bun: {message}: {written}")))
    }

    /// Also returns the command's end. `None` if `body` has its bytes at hand. A file counts unless `streams_files`, and a slice of one never does.
    pub(crate) fn open(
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
            && (streams_files && (blob.needs_to_read_file() || blob.is_s3()) || is_file_slice(blob))
        {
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

fn file_of(blob: &Blob) -> Option<&store::File> {
    match &blob.store()?.data {
        Data::File(file) => Some(file),
        _ => None,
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
