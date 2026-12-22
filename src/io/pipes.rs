#[cfg(not(windows))]
use core::cell::Cell;

#[cfg(not(windows))]
use bun_ptr::CellExt as _;
#[cfg(not(windows))]
use bun_sys::{self as sys, Fd, MaybeOwnedFile};

#[cfg(target_os = "macos")]
use crate::fifo_watch::FifoWatch;
#[cfg(not(windows))]
use crate::posix_event_loop::OneShotFlag;
#[cfg(not(windows))]
use crate::{EventLoopHandle, FilePoll, FilePollFlag, OwnedFilePoll, Owner, PollKind};

/// An fd, and its poll once it is waited on.
#[cfg(not(windows))]
pub(crate) struct PipeHandle {
    /// `INVALID` when closed.
    file: Cell<MaybeOwnedFile>,
    poll: Cell<PollOrOwner>,
    /// What the poll waits for in place of a named pipe.
    #[cfg(target_os = "macos")]
    fifo_watch: Cell<Option<FifoWatch>>,
}

/// The owner is stored in the poll while there is one.
#[cfg(not(windows))]
enum PollOrOwner {
    /// Forced: the kernel keeps a fired poll for as long as the file is open.
    Poll(OwnedFilePoll<true>),
    Owner(Owner),
}

#[cfg(not(windows))]
impl Default for PollOrOwner {
    fn default() -> Self {
        Self::Owner(Owner::NULL)
    }
}

#[cfg(not(windows))]
impl PipeHandle {
    pub(crate) const fn closed() -> Self {
        Self {
            file: Cell::new(MaybeOwnedFile::INVALID),
            poll: Cell::new(PollOrOwner::Owner(Owner::NULL)),
            #[cfg(target_os = "macos")]
            fifo_watch: Cell::new(None),
        }
    }

    /// `None` without a poll. The cell is empty and `owner()` is NULL while `f` runs.
    pub(crate) fn with_poll<R>(&self, f: impl FnOnce(&FilePoll) -> R) -> Option<R> {
        self.poll.with_taken(|poll| match poll {
            PollOrOwner::Poll(poll) => Some(f(poll)),
            PollOrOwner::Owner(_) => None,
        })
    }

    fn take_poll(&self) -> Option<OwnedFilePoll<true>> {
        let owner = PollOrOwner::Owner(self.owner());
        match self.poll.replace(owner) {
            PollOrOwner::Poll(poll) => Some(poll),
            PollOrOwner::Owner(_) => None,
        }
    }

    /// # Safety
    /// `owner.ptr` points to a live value of the type `__bun_run_io` casts `owner.tag` to, until `self`
    /// is dropped or has another owner.
    pub(crate) unsafe fn set_owner(&self, owner: Owner) {
        self.poll.with_taken(|poll| match poll {
            // SAFETY: caller contract. The poll leaves `self` by `take_from` alone, which replaces its owner.
            PollOrOwner::Poll(poll) => unsafe { poll.set_owner(owner) },
            PollOrOwner::Owner(previous) => *previous = owner,
        });
    }

    pub(crate) fn owner(&self) -> Owner {
        self.poll.with_taken(|poll| match poll {
            PollOrOwner::Poll(poll) => poll.owner(),
            PollOrOwner::Owner(owner) => *owner,
        })
    }

    pub(crate) fn get_fd(&self) -> Fd {
        self.file.with_taken(|file| file.fd())
    }

    pub(crate) fn owns_file(&self) -> bool {
        self.file.with_taken(|file| file.is_owned())
    }

    pub(crate) fn is_closed(&self) -> bool {
        self.get_fd() == Fd::INVALID
    }

    pub(crate) fn has_poll(&self) -> bool {
        self.with_poll(|_| ()).is_some()
    }

    pub(crate) fn is_watching(&self) -> bool {
        self.with_poll(FilePoll::is_watching) == Some(true)
    }

    /// Does nothing without a poll.
    pub(crate) fn set_poll_flag(&self, flag: FilePollFlag) {
        self.with_poll(|poll| poll.set_flag(flag));
    }

    pub(crate) fn set_file(&self, file: MaybeOwnedFile) {
        self.close();
        self.file.set(file);
    }

    /// Releases the poll.
    pub(crate) fn take_file(&self) -> MaybeOwnedFile {
        drop(self.take_poll());
        #[cfg(target_os = "macos")]
        drop(self.fifo_watch.take());
        self.file.take()
    }

    pub(crate) fn add_poll(&self, ev: EventLoopHandle) {
        self.add_poll_of(ev, self.get_fd());
    }

    fn add_poll_of(&self, ev: EventLoopHandle, fd: Fd) {
        // SAFETY: `set_owner`'s contract. Nothing is dispatched to `Owner::NULL`.
        let poll = unsafe { OwnedFilePoll::new(ev, fd, self.owner()) };
        self.poll.set(PollOrOwner::Poll(poll));
    }

    /// As `add_poll`, for a named pipe.
    #[cfg(target_os = "macos")]
    pub(crate) fn add_fifo_poll(&self, ev: EventLoopHandle) -> sys::Result<()> {
        let watch = FifoWatch::new(self.get_fd())?;
        self.add_poll_of(ev, watch.fd());
        self.fifo_watch.set(Some(watch));
        Ok(())
    }

    /// Leaves `other` closed. Both keep their owner.
    pub(crate) fn take_from(&self, other: &PipeHandle) {
        self.set_file(other.file.take());
        if let Some(poll) = other.take_poll() {
            // SAFETY: `set_owner`'s contract.
            unsafe { poll.set_owner(self.owner()) };
            self.poll.set(PollOrOwner::Poll(poll));
        }
        #[cfg(target_os = "macos")]
        self.fifo_watch.set(other.fifo_watch.take());
    }

    /// Asks for one event. Does nothing without a poll.
    pub(crate) fn register(&self, kind: PollKind) -> sys::Result<()> {
        #[cfg(target_os = "macos")]
        self.fifo_watch.with_taken(|watch| {
            if let Some(watch) = watch {
                watch.arm();
            }
        });
        self.with_poll(|poll| poll.register_with(kind, OneShotFlag::Dispatch))
            .unwrap_or(Ok(()))
    }

    /// `false` if it was closed already.
    pub(crate) fn close(&self) -> bool {
        #[cfg(not(target_os = "macos"))]
        let close_async = true;
        // kqueue misses the EOF of a non-blocking FIFO whose write end closes on another thread just before the read end is re-armed.
        #[cfg(target_os = "macos")]
        let close_async = self.with_poll(|poll| {
            poll.has_flag(FilePollFlag::PollWritable) && poll.has_flag(FilePollFlag::Nonblocking)
        }) != Some(true);
        match self.take_file() {
            MaybeOwnedFile::Owned(file) if close_async => crate::closer::Closer::close(file),
            MaybeOwnedFile::Owned(file) => drop(file),
            MaybeOwnedFile::Borrowed(fd) => return fd != Fd::INVALID,
        }
        true
    }

    /// A borrowed fd keeps its poll, to be used again.
    pub(crate) fn close_if_owned(&self) {
        if self.owns_file() {
            self.close();
        }
    }
}

#[cfg(not(windows))]
impl Drop for PipeHandle {
    fn drop(&mut self) {
        self.close();
    }
}

/// Kind of fd a `FilePoll` (or pipe reader/writer) is wrapping.
#[derive(Copy, Clone, Eq, PartialEq)]
pub enum FileType {
    File,
    Pipe,
    NonblockingPipe,
    Socket,
}

#[cfg(not(windows))]
impl FileType {
    pub(crate) fn is_blocking(self) -> bool {
        self == FileType::Pipe
    }
}

#[derive(Copy, Clone, Eq, PartialEq)]
pub enum ReadState {
    /// The most common scenario
    /// Neither EOF nor EAGAIN
    Progress,

    /// Received a 0-byte read, or the reader's limit or byte budget is used up: nothing more will be read
    Eof,

    /// Received an EAGAIN, or a socket has had its share of this turn of the event loop
    Drained,
}

/// One delivery from a `BufferedReader`. The variant says who owns the bytes, so a consumer never has to work that out from the pointer.
pub enum Chunk<'a> {
    /// The loop's shared scratch: gone once the closure returns. Copy what you keep.
    #[cfg(not(windows))]
    Scratch(&'a [u8]),
    /// The reader's own buffer, which it clears and reuses after the call. Copy what you keep, or `take()` it when moving beats copying.
    Buffer(&'a mut Vec<u8>),
    /// The reader is finished with these bytes (EOF, limit, error, budget): yours to move.
    Owned(Vec<u8>),
}

impl Chunk<'_> {
    /// The bytes as an owned `Vec`, moving rather than copying where the variant allows.
    pub fn take(self) -> Vec<u8> {
        match self {
            #[cfg(not(windows))]
            Chunk::Scratch(bytes) => bytes.to_vec(),
            Chunk::Buffer(buffer) => core::mem::take(buffer),
            Chunk::Owned(buffer) => buffer,
        }
    }

    pub fn is_owned(&self) -> bool {
        matches!(self, Chunk::Owned(_))
    }
}

impl core::ops::Deref for Chunk<'_> {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        match self {
            #[cfg(not(windows))]
            Chunk::Scratch(bytes) => bytes,
            Chunk::Buffer(buffer) => buffer,
            Chunk::Owned(buffer) => buffer,
        }
    }
}
