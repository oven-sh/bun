use core::convert::Infallible;
use core::ops::Range;

use bun_core::Stdio;
use bun_jsc::job::{CancelTokens, OwnedJob, Running};
use bun_jsc::{
    JSGlobalObject, JSPromise, JSPromiseStrong, JSValue, Job, JsResult, JsThread, SysErrorJsc as _,
};
use bun_ptr::{BackRef, RefPtr};
use bun_sys::windows_format::open_flags::SEQUENTIAL;
use bun_sys::{self as sys, E, Mode, O};

use super::blocking::run_and_finish;
use super::job_file::{JobFile, Target};
use crate::node::fs::DEFAULT_PERMISSION;
use crate::webcore::blob::write_file::settle;
use crate::webcore::blob::{Blob, SizeType, Store};
use crate::webcore::node_types::PathOrFileDescriptor;

const OPEN_FLAGS: i32 = O::TRUNC | SEQUENTIAL;

pub(crate) struct WriteFile {
    source: RefPtr<Store>,
    /// Byte range within `source`.
    range: Range<usize>,
    mkdirp: bool,
    /// The permissions of the destination, if the open creates it.
    mode: Mode,
    target: Target,
    /// Set if `target` is open already.
    file: Option<JobFile>,
    result: sys::Result<()>,
}

impl OwnedJob for WriteFile {
    type OffThread = Self;
    type Js = (JSPromiseStrong, BackRef<JSGlobalObject>);
    type Shared = CancelTokens;
    type Resume = Infallible;
    const OUTLIVES_SCRIPT: bool = false;
    /// A Worker completes its writes before it exits.
    const SHOULD_RUN_DURING_TEARDOWN: bool = true;

    fn run(mut job: Running<Self>) {
        let this = job.off();
        let open = || JobFile::open_destination(&this.target, OPEN_FLAGS, this.mkdirp, this.mode);
        let file = this.file.take().map_or_else(open, Ok);
        // A bad descriptor is reported by the write.
        let can_block = matches!(file.as_ref().map(JobFile::can_block), Ok(Ok(true)));
        run_and_finish(job, can_block, move |this, io| {
            let bytes = &this.source.shared_view()[this.range.clone()];
            this.result = file.and_then(|file| file.write_all(bytes, can_block.then_some(io)));
        });
    }

    fn resume(_: Running<Self>, with: Infallible) {
        match with {}
    }

    fn then(this: Self, (mut promise, global): Self::Js, _: &JsThread<'_>) -> JsResult<()> {
        let result = match this.result {
            Ok(()) => {
                this.target.note_written();
                Ok(this.range.len() as SizeType)
            }
            Err(err) => Err(this.target.attach_path_or_fd(&err).into()),
        };
        drop((this.target, this.source));
        settle(promise.swap(), global.get(), result)
    }
}

impl WriteFile {
    /// `source` is the store of `source_blob`. Returns the promise.
    pub(crate) fn start(
        destination: RefPtr<Store>,
        source: RefPtr<Store>,
        source_blob: &Blob,
        mkdirp: bool,
        mode: Mode,
        cx: &JsThread<'_>,
    ) -> JSValue {
        let start = (source_blob.offset.get() as usize).min(source.shared_view().len());
        let range = start..start + source_blob.shared_view().len();
        let target = Target::new(&destination.data.as_file().pathlike);
        Self::schedule(source, range, mkdirp, mode, target, None, cx)
    }

    fn schedule(
        source: RefPtr<Store>,
        range: Range<usize>,
        mkdirp: bool,
        mode: Mode,
        target: Target,
        file: Option<JobFile>,
        cx: &JsThread<'_>,
    ) -> JSValue {
        target.mark_busy();
        let write = WriteFile {
            source,
            range,
            mkdirp,
            mode,
            target,
            file,
            result: Ok(()),
        };
        let promise = JSPromiseStrong::init(cx.global());
        let value = promise.value();
        Job::<Self>::schedule(cx, write, (promise, BackRef::new(cx.global())));
        value
    }

    /// Writes on this thread, except to a pipe, whose reader may be waiting for it. `None` leaves the write to `start`.
    pub(crate) fn start_small(
        pathlike: &PathOrFileDescriptor<'_>,
        bytes: &[u8],
        mode: Option<Mode>,
        global: &JSGlobalObject,
    ) -> Option<JSValue> {
        let mode = mode.unwrap_or(DEFAULT_PERMISSION);
        let target = Target::new(pathlike);
        let is_allowed = match &target {
            Target::Fd(fd) => {
                matches!(fd.stdio_tag(), Some(Stdio::StdOut | Stdio::StdErr))
                    || sys::windows::is_disk_file(*fd)
            }
            Target::Path { resolved_path, .. } => {
                (resolved_path.as_ref()).is_ok_and(|path| !sys::windows::is_device_path(path))
            }
        };
        if !is_allowed {
            return None;
        }
        let result = match JobFile::open_destination(&target, OPEN_FLAGS, false, mode) {
            Err(err) if err.get_errno() == E::ENOENT => return None,
            // Through a link. Another open would be another connection.
            Ok(file) if !file.is_borrowed() && matches!(file.can_block(), Ok(true)) => {
                let (source, cx) = (Store::init(bytes.to_vec()), global.js_thread_of_caller());
                let range = 0..bytes.len();
                return Some(Self::schedule(
                    source,
                    range,
                    false,
                    mode,
                    target,
                    Some(file),
                    &cx,
                ));
            }
            file => file.and_then(|file| file.write_all(bytes, None)),
        };
        Some(match result {
            Ok(()) => {
                target.note_written();
                JSPromise::resolved_promise_value(global, JSValue::js_number(bytes.len() as f64))
            }
            Err(err) => {
                let err = target.attach_path_or_fd(&err).to_js(global);
                JSPromise::rejected_promise(global, err).to_js()
            }
        })
    }
}
