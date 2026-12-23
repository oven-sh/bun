//! Writes the entries of an archive into a new directory. For a large archive, an idle thread of a
//! pool does that while the calling thread goes on decompressing.
//!
//! One thread writes at a time, so the system calls are in the order of the archive. That decides
//! what two names for one file leave behind, and on btrfs more writers are slower than one.

use std::sync::Arc;

use bun_errno::SystemErrno;
use bun_paths::{OSPath, OSPathChar};
use bun_sys::{Fd, Mode};
use bun_threading::serial_queue::{Consumer, SerialQueue};
use bun_threading::{Guarded, ThreadPool};

use crate::{EntryWriter, WriteStrategy, only_resource_failure};

#[derive(Clone)]
pub struct WriteError {
    pub errno: SystemErrno,
    pub path: Vec<OSPathChar>,
}

impl WriteError {
    #[cold]
    fn new(err: bun_sys::Error, path: &OSPath) -> Self {
        Self {
            errno: err.into(),
            path: path.to_vec(),
        }
    }
}

type Result<T> = core::result::Result<T, WriteError>;

/// Work is measured in bytes written. This is added for each system call.
const STEP_COST: usize = 4 * 1024;
/// Most packages are done before this, without a copy or a second thread.
const MIN_COST_TO_SHARE: usize = 1024 * 1024;
const BATCH_COST: usize = 256 * 1024;
/// The write that fills a batch is usually at most one block of the gzip decoder.
const BATCH_CAPACITY: usize = BATCH_COST + 64 * 1024;
const MAX_WAITING_BATCHES: usize = 8;

enum Step {
    MakeDirectory { path: OSPath, perm: Mode },
    Create { path: OSPath, perm: Mode },
    Write { offset: i64, len: usize },
    Close { size: i64 },
}

#[derive(Default)]
struct Batch {
    steps: Vec<Step>,
    /// What the `Write` steps write, back to back.
    bytes: Vec<u8>,
}

/// Written and emptied, to be filled again.
type SpareBatches = Arc<Guarded<Vec<Batch>>>;

struct Output {
    dir: Fd,
    file: Option<(EntryWriter, OSPath)>,
    strategy: WriteStrategy,
    spare: SpareBatches,
}

impl Output {
    /// A `Write` takes its bytes off the front of `bytes`.
    fn apply(&mut self, step: Step, bytes: &mut &[u8]) -> Result<()> {
        match step {
            Step::MakeDirectory { path, perm } => {
                only_resource_failure(make_directory(self.dir, &path, perm))
                    .map_err(|err| WriteError::new(err, &path))?;
            }
            Step::Create { path, perm } => {
                let file = crate::create_file(
                    self.dir,
                    &path,
                    perm,
                    #[cfg(not(windows))]
                    bun_sys::beneath::Symlinks::Follow,
                )
                .map_err(|err| WriteError::new(err, &path))?;
                self.file = Some((EntryWriter::new(file), path));
            }
            Step::Write { offset, len } => {
                let data = bytes.split_off(..len).expect("added with the step");
                let (file, path) = self.file.as_mut().expect("`create` comes first");
                file.write(&mut self.strategy, offset, data)
                    .map_err(|err| WriteError::new(err, path))?;
            }
            Step::Close { size } => {
                let (mut file, path) = self.file.take().expect("`create` comes first");
                file.finish(size)
                    .map_err(|err| WriteError::new(err, &path))?;
            }
        }
        Ok(())
    }
}

impl Consumer for Output {
    type Item = Batch;
    type Error = WriteError;

    fn consume(&mut self, mut batch: Batch) -> Result<()> {
        let mut bytes = &batch.bytes[..];
        for step in batch.steps.drain(..) {
            self.apply(step, &mut bytes)?;
        }
        batch.bytes.clear();
        self.spare.lock().push(batch);
        Ok(())
    }
}

#[cfg(not(windows))]
fn make_directory(dir: Fd, path: &OSPath, perm: Mode) -> bun_sys::Maybe<()> {
    use bun_sys::{E, FdDirExt};
    let made = bun_sys::mkdirat_z(dir, path, crate::directory_mode(perm));
    if let Err(err) = &made
        && !matches!(err.get_errno(), E::EEXIST | E::ENOTDIR)
        && let Some(parent) = bun_paths::dirname(path)
    {
        only_resource_failure(dir.make_path(parent))?;
        return bun_sys::mkdirat_z(dir, path, 0o777);
    }
    made
}

#[cfg(windows)]
fn make_directory(dir: Fd, path: &OSPath, _perm: Mode) -> bun_sys::Maybe<()> {
    bun_sys::make_path::make_path(bun_sys::Dir::borrow(&dir), &path[..])
}

/// Each file is a `create`, any number of `write`s and a `close`. An error is final, and may be that
/// of an earlier call. Once this is dropped, no file is open and no thread uses the directory.
pub struct TreeWriter {
    queue: SerialQueue<Output>,
    /// Follows what is in `queue`.
    batch: Batch,
    spare: SpareBatches,
    total_cost: usize,
}

impl TreeWriter {
    /// `dir` outlives this and holds no symlinks. No path may climb out of it.
    pub fn new(dir: Fd, pool: &'static ThreadPool) -> Self {
        let spare = Arc::new(Guarded::new(Vec::new()));
        let output = Output {
            dir,
            file: None,
            strategy: WriteStrategy::default(),
            spare: Arc::clone(&spare),
        };
        Self {
            queue: SerialQueue::new(pool, MAX_WAITING_BATCHES, output),
            batch: Batch::default(),
            spare,
            total_cost: 0,
        }
    }

    /// Only a resource failure, like a full disk, is an error. Otherwise it is creating a file in it that fails.
    pub fn make_directory(&mut self, path: OSPath, perm: Mode) -> Result<()> {
        self.add(Step::MakeDirectory { path, perm }, &[])
    }

    pub fn create(&mut self, path: OSPath, perm: Mode) -> Result<()> {
        self.add(Step::Create { path, perm }, &[])
    }

    pub fn write(&mut self, mut offset: i64, bytes: &[u8]) -> Result<()> {
        for piece in bytes.chunks(BATCH_COST) {
            let len = piece.len();
            self.add(Step::Write { offset, len }, piece)?;
            offset = offset.saturating_add(len as i64);
        }
        Ok(())
    }

    /// Extends the open file to `size` and closes it.
    pub fn close(&mut self, size: i64) -> Result<()> {
        self.add(Step::Close { size }, &[])
    }

    /// Returns when everything so far is written.
    pub fn flush(&mut self) -> Result<()> {
        let batch = core::mem::take(&mut self.batch);
        self.queue.with_consumer(|output| output.consume(batch))
    }

    fn add(&mut self, step: Step, mut bytes: &[u8]) -> Result<()> {
        let Self { queue, batch, .. } = self;
        self.total_cost = self.total_cost.saturating_add(STEP_COST + bytes.len());
        if batch.steps.is_empty() && !queue.should_push(self.total_cost >= MIN_COST_TO_SHARE) {
            return queue.with_consumer(|output| output.apply(step, &mut bytes));
        }

        batch.steps.push(step);
        if batch.bytes.is_empty() && !bytes.is_empty() {
            batch.bytes.reserve_exact(BATCH_CAPACITY);
        }
        batch.bytes.extend_from_slice(bytes);
        if batch.steps.len() * STEP_COST + batch.bytes.len() >= BATCH_COST {
            queue.push(core::mem::take(batch))?;
            *batch = self.spare.lock().pop().unwrap_or_default();
        }
        Ok(())
    }
}
