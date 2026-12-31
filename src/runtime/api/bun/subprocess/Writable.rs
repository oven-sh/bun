use bun_io::{Owner, PollTag};
use bun_jsc::SysErrorJsc as _;
use bun_jsc::{JSGlobalObject, JSValue, JsResult, event_loop::EventLoop};
use bun_ptr::RefPtr;
use bun_sys::{self, Fd};

use crate::api::bun_spawn::stdio::Stdio;
use crate::node::types::FdJsc;
use crate::webcore::file_sink::FileSink;

use super::{Flags, StaticPipeWriter, StdioResult, Subprocess};

pub(crate) enum Writable {
    Pipe(RefPtr<FileSink>),
    Fd(Fd),
    Buffer(StaticPipeWriter),
    #[cfg(any(target_os = "linux", target_os = "android"))]
    Memfd {
        _file: bun_sys::File,
    },
    Inherit,
    Ignore,
}

impl Writable {
    pub(crate) fn memory_cost(&self) -> usize {
        match self {
            Writable::Pipe(pipe) => pipe.memory_cost(),
            Writable::Buffer(buffer) => buffer.memory_cost(),
            // TODO: memfd
            _ => 0,
        }
    }

    pub(crate) fn has_pending_activity(&self) -> bool {
        match self {
            Writable::Pipe(_) => false,

            // we mark them as .ignore when they are closed, so this must be true
            Writable::Buffer(_) => true,
            _ => false,
        }
    }

    pub(crate) fn r#ref(&mut self) {
        match self {
            Writable::Pipe(pipe) => {
                pipe.update_ref(true);
            }
            Writable::Buffer(buffer) => {
                buffer.update_ref(true);
            }
            _ => {}
        }
    }

    pub(crate) fn unref(&mut self) {
        match self {
            Writable::Pipe(pipe) => {
                pipe.update_ref(false);
            }
            Writable::Buffer(buffer) => {
                buffer.update_ref(false);
            }
            _ => {}
        }
    }

    pub(crate) fn on_close(process: &Subprocess, _: Option<bun_sys::Error>) {
        process.stdin.set(Writable::Ignore);
        process.on_stdin_destroyed();
    }

    /// # Safety
    /// The result becomes `subprocess.stdin`.
    pub(crate) unsafe fn init(
        mut stdio: Stdio,
        event_loop: &EventLoop,
        subprocess: &RefPtr<Subprocess>,
        result: StdioResult,
        promise_for_stream: &mut JSValue,
    ) -> JsResult<Writable> {
        let global = event_loop.global_ref();

        let evtloop = event_loop.as_handle();
        let owner = Owner::new(PollTag::SubprocessStdinWriter, subprocess.as_ptr().cast());
        // SAFETY: fn contract.
        let create_writer = |result, blob| unsafe { StaticPipeWriter::create(owner, result, blob) };

        match stdio {
            Stdio::Dup2(_) => panic!("TODO dup2 stdio"),
            Stdio::Pipe | Stdio::ReadableStream(_) | Stdio::FileSlice(_) => {
                let pipe = result.unwrap();
                if matches!(stdio, Stdio::Pipe) {
                    let _ = bun_sys::set_nonblocking(pipe.fd());
                }
                let pipe_ref = match FileSink::create_with_pipe(evtloop, pipe) {
                    Ok(pipe_ref) => pipe_ref,
                    Err(err) => {
                        if let Stdio::ReadableStream(rs) | Stdio::FileSlice(rs) = &mut stdio {
                            rs.cancel(global)?;
                        }
                        return Err(global.throw_value(err.to_js(global)));
                    }
                };

                subprocess.update_flags(|f| f.remove(Flags::HAS_STDIN_DESTRUCTOR_CALLED));

                if let Stdio::ReadableStream(rs) | Stdio::FileSlice(rs) = &mut stdio {
                    *promise_for_stream = if bun_jsc::js_threads::enabled() {
                        pipe_ref.assign_to_stream_with_threads(&subprocess.process, rs, global)?
                    } else {
                        pipe_ref.assign_to_stream(rs, global)?
                    };
                }

                Ok(Writable::Pipe(pipe_ref))
            }

            Stdio::Blob(blob) => Ok(Writable::Buffer(create_writer(result, blob))),
            #[cfg(any(target_os = "linux", target_os = "android"))]
            Stdio::Memfd(_file) => Ok(Writable::Memfd { _file }),
            Stdio::Fd(fd) => Ok(Writable::Fd(fd)),
            Stdio::Inherit => Ok(Writable::Inherit),
            Stdio::Path(_) | Stdio::OwnedFd(_) | Stdio::Ignore => Ok(Writable::Ignore),
            Stdio::Ipc | Stdio::Capture => Ok(Writable::Ignore),
            // Rejected at i < 3 in Stdio::extract(); stdin never sees this.
            Stdio::SocketFd => unreachable!("SocketFd at stdin"),
        }
    }

    pub(crate) fn to_js(subprocess: &RefPtr<Subprocess>, global_this: &JSGlobalObject) -> JSValue {
        // Take only the parent and project `stdin` here so no two `&mut`
        // overlap at any point.
        match subprocess.stdin.replace(Writable::Ignore) {
            Writable::Fd(fd) => {
                subprocess.stdin.set(Writable::Fd(fd));
                fd.to_js(global_this)
            }
            #[cfg(any(target_os = "linux", target_os = "android"))]
            memfd @ Writable::Memfd { .. } => {
                subprocess.stdin.set(memfd);
                JSValue::UNDEFINED
            }
            Writable::Ignore => JSValue::UNDEFINED,
            Writable::Buffer(buffer) => {
                subprocess.stdin.set(Writable::Buffer(buffer));
                JSValue::UNDEFINED
            }
            Writable::Inherit => {
                subprocess.stdin.set(Writable::Inherit);
                JSValue::UNDEFINED
            }
            Writable::Pipe(pipe_ref) => {
                if let Some(status) = subprocess.process().status()
                    && !subprocess
                        .flags
                        .get()
                        .contains(Flags::HAS_STDIN_DESTRUCTOR_CALLED)
                {
                    pipe_ref.on_attached_process_exit(status);
                    // The wrapper takes `pipe_ref`'s ref.
                    pipe_ref.to_js(global_this)
                } else {
                    subprocess.update_flags(|f| f.set(Flags::HAS_STDIN_DESTRUCTOR_CALLED, false));
                    subprocess.detach_stdin_source(&pipe_ref);
                    // The wrapper takes `pipe_ref`'s ref.
                    pipe_ref.to_js_for_subprocess(global_this, subprocess.clone())
                }
            }
        }
    }

    pub(crate) fn finalize(subprocess: &Subprocess) {
        match subprocess.stdin.replace(Writable::Ignore) {
            Writable::Pipe(pipe) => subprocess.detach_stdin_source(&pipe),
            #[cfg(any(target_os = "linux", target_os = "android"))]
            Writable::Memfd { .. } => {}
            Writable::Buffer(_) | Writable::Ignore => {}
            Writable::Fd(fd) => {
                subprocess.stdin.set(Writable::Fd(fd));
            }
            Writable::Inherit => {
                subprocess.stdin.set(Writable::Inherit);
            }
        }
    }
}
