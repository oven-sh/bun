use core::convert::Infallible;

use bun_core::vec::append_with;
use bun_jsc::job::{CancelTokens, OwnedJob, Running};
use bun_jsc::{JSTimeType, Job, JsResult, JsThread};
use bun_ptr::RefPtr;
use bun_sys::windows::named_pipe;
use bun_sys::{self as sys, Stat};

use super::blocking::{BlockingIo, run_and_finish};
use super::job_file::{JobFile, Target, strip_error_context};
use crate::node::fs::error_for_caller;
use crate::webcore::blob::read_file::{
    PendingReadFileCompletion, ReadFileCompletion, directory_error,
};
use crate::webcore::blob::{Blob, SizeType, Store, own_place, part_of_file, stat_to_js_mtime};
use crate::webcore::node_types::PathOrFileDescriptor;

const MAX_BUFFER_LEN: usize = bun_jsc::ArrayBuffer::MAX_SIZE as usize;

pub(crate) struct ReadFile {
    store: RefPtr<Store>,
    target: Target,
    /// `own_place`.
    start: Option<SizeType>,
    max_length: SizeType,
    result: Result<Vec<u8>, Failure>,
    /// Copied to the store in `then`.
    last_modified: Option<JSTimeType>,
}

enum Failure {
    Directory,
    System(sys::Error),
}

impl OwnedJob for ReadFile {
    type OffThread = Self;
    type Js = PendingReadFileCompletion;
    type Shared = CancelTokens;
    type Resume = Infallible;
    const OUTLIVES_SCRIPT: bool = false;

    fn run(mut job: Running<Self>) {
        let opened = job.off().open();
        let can_block = matches!(&opened, Ok((_, stat)) if !sys::S::ISREG(stat.st_mode as _));
        run_and_finish(job, can_block, move |this, io| {
            this.result = opened.and_then(|(file, stat)| {
                let result = if can_block {
                    read_stream(&file, this.start.unwrap_or(0), this.max_length as usize, io)
                } else {
                    this.read_regular_file(&file, stat.st_size)
                };
                result.map_err(|err| Failure::System(strip_error_context(&err)))
            });
        });
    }

    fn resume(_: Running<Self>, with: Infallible) {
        match with {}
    }

    fn then(this: Self, completion: Self::Js, _: &JsThread<'_>) -> JsResult<()> {
        if let Some(last_modified) = this.last_modified {
            this.store.data.as_file().set_last_modified(last_modified);
        }
        let result = match this.result {
            Ok(bytes) => Ok(bytes.into()),
            Err(Failure::Directory) => Err(directory_error(pathlike(&this.store))),
            Err(Failure::System(err)) => Err(match pathlike(&this.store) {
                PathOrFileDescriptor::Path(path) => error_for_caller([Some(path), None], err),
                PathOrFileDescriptor::Fd(_) => err,
            }
            .into()),
        };
        completion.complete(result)
    }
}

fn pathlike(store: &Store) -> &PathOrFileDescriptor<'static> {
    &store.data.as_file().pathlike
}

impl ReadFile {
    pub(crate) fn start(blob: &Blob, completion: Box<dyn ReadFileCompletion>, cx: &JsThread<'_>) {
        let store = blob.store().expect("infallible: store present").clone();
        let (_, max_length) = part_of_file(blob);
        let read = ReadFile {
            target: Target::new(pathlike(&store)),
            store,
            start: own_place(blob),
            max_length,
            result: Ok(Vec::new()),
            last_modified: None,
        };
        read.target.mark_busy();
        Job::<Self>::schedule(cx, read, PendingReadFileCompletion::new(completion));
    }

    fn open(&mut self) -> Result<(JobFile, Stat), Failure> {
        let file = JobFile::open_source(&self.target).map_err(Failure::System)?;
        let stat = (file.stat()).map_err(|err| Failure::System(strip_error_context(&err)))?;
        self.last_modified = Some(stat_to_js_mtime(&stat));
        if sys::S::ISDIR(stat.st_mode as _) {
            return Err(Failure::Directory);
        }
        Ok((file, stat))
    }

    fn read_regular_file(&self, file: &JobFile, size: u64) -> sys::Result<Vec<u8>> {
        let position = match self.start {
            Some(start) => start,
            None if file.is_borrowed() => sys::lseek(file.fd(), 0, libc::SEEK_CUR)? as u64,
            None => 0,
        };
        let len = size.saturating_sub(position).min(self.max_length) as usize;
        let mut bytes = Vec::new();
        if len == 0 {
            return Ok(bytes);
        }
        if len > MAX_BUFFER_LEN || bytes.try_reserve_exact(len).is_err() {
            return Err(sys::Error::oom());
        }
        append_with(&mut bytes, len, |spare| match self.start {
            Some(start) => file.pread_all_buf(spare, start),
            None => file.read_all_buf(spare),
        })?;
        Ok(bytes)
    }
}

fn read_stream(
    file: &JobFile,
    offset: u64,
    max_length: usize,
    io: &BlockingIo,
) -> sys::Result<Vec<u8>> {
    const MIN_READ_LEN: usize = 64 * 1024;
    /// Above a power of two, so that a large power-of-two input reaches EOF without another doubling.
    const INITIAL_CAPACITY: usize = MIN_READ_LEN + 4 * 1024;
    /// The kernel probes every page of the buffer before each read.
    const MAX_READ_LEN: usize = 1024 * 1024;

    let max_read_len = MAX_READ_LEN.min(named_pipe::max_transfer_len(file.fd().native()));
    let mut bytes = Vec::with_capacity(max_length.min(INITIAL_CAPACITY));
    while bytes.len() < max_length {
        let remaining = max_length - bytes.len();
        if bytes.len() > MAX_BUFFER_LEN || bytes.try_reserve(remaining.min(MIN_READ_LEN)).is_err() {
            return Err(sys::Error::oom());
        }
        let offset = offset + bytes.len() as u64;
        let bytes_read = append_with(&mut bytes, remaining.min(max_read_len), |spare| {
            io.read(file.fd(), spare, Some(offset))
        })?;
        if bytes_read == 0 {
            break;
        }
    }
    bytes.shrink_to_fit();
    Ok(bytes)
}
