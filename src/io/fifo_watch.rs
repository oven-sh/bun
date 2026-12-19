//! macOS: waits for named pipes.
//!
//! kqueue doesn't report that the last writer of a named pipe has closed it, and neither does poll(2), which is built on
//! it. select(2) does, so one thread waits in it for all of them.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

use bun_sys::{self as sys, E, Fd};
use bun_threading::Guarded;

use crate::fd_wait::JobFd;

/// Reports through a socket, which a kqueue can wait for, that a named pipe has bytes or has ended.
pub(crate) struct FifoWatch {
    entry: Arc<Entry>,
    reports: JobFd,
}

struct Entry {
    /// A duplicate, so that the owner can close its own at any time.
    fifo: JobFd,
    reports: JobFd,
    is_armed: AtomicBool,
}

struct Watcher {
    entries: Vec<Arc<Entry>>,
    /// Ends a select(2) that doesn't have all armed entries. `None` until there is a thread.
    waker: Option<JobFd>,
}

static WATCHER: Guarded<Watcher> = Guarded::new(Watcher {
    entries: Vec::new(),
    waker: None,
});

impl FifoWatch {
    pub(crate) fn new(fifo: Fd) -> sys::Result<Self> {
        let fifo = JobFd::opened(sys::File::from_fd(sys::dup(fifo)?));
        let SocketPair { ours, theirs } = socket_pair()?;
        let entry = Arc::new(Entry {
            fifo,
            reports: theirs,
            is_armed: AtomicBool::new(false),
        });
        let mut watcher = WATCHER.lock();
        watcher.start_thread()?;
        watcher.entries.push(Arc::clone(&entry));
        Ok(Self {
            entry,
            reports: ours,
        })
    }

    /// Readable once there is a report.
    pub(crate) fn fd(&self) -> Fd {
        self.reports.get()
    }

    /// Asks for one report. An earlier one is taken back.
    pub(crate) fn arm(&self) {
        drain(&self.reports);
        if !self.entry.is_armed.swap(true, SeqCst) {
            WATCHER.lock().wake();
        }
    }
}

impl Drop for FifoWatch {
    fn drop(&mut self) {
        let mut watcher = WATCHER.lock();
        (watcher.entries).retain(|entry| !Arc::ptr_eq(entry, &self.entry));
        watcher.wake();
    }
}

impl Watcher {
    fn start_thread(&mut self) -> sys::Result<()> {
        if self.waker.is_some() {
            return Ok(());
        }
        let SocketPair { ours, theirs } = socket_pair()?;
        std::thread::Builder::new()
            .stack_size(512 * 1024)
            .spawn(move || {
                bun_core::Output::Source::configure_named_thread(bun_core::zstr!("FIFO Watcher"));
                wait_for_fifos(&theirs);
            })
            .map_err(|err| {
                sys::Error::from_code_int(
                    err.raw_os_error().unwrap_or(libc::EAGAIN),
                    sys::Tag::pthread_create,
                )
            })?;
        self.waker = Some(ours);
        Ok(())
    }

    fn wake(&self) {
        if let Some(waker) = &self.waker {
            notify(waker);
        }
    }
}

fn wait_for_fifos(waker: &JobFd) {
    loop {
        let armed: Vec<Arc<Entry>> = (WATCHER.lock().entries.iter())
            .filter(|entry| entry.is_armed.load(SeqCst))
            .cloned()
            .collect();
        let fds: Vec<Fd> = core::iter::once(waker.get())
            .chain(armed.iter().map(|entry| entry.fifo.get()))
            .collect();
        let Ok(is_ready) = select_readable(&fds, None) else {
            if let Err(err) = select_readable(&fds[..1], Some(NOW)) {
                bun_core::Output::panic(format_args!("select: {:?}", err.get_errno()));
            }
            // Script can close any descriptor by its number. Like kqueue, this then reports nothing more about it.
            for entry in &armed {
                if select_readable(&[entry.fifo.get()], Some(NOW)).is_err() {
                    entry.is_armed.store(false, SeqCst);
                }
            }
            continue;
        };
        if is_ready[0] {
            drain(waker);
        }
        for (entry, is_ready) in armed.iter().zip(&is_ready[1..]) {
            if *is_ready {
                entry.is_armed.store(false, SeqCst);
                notify(&entry.reports);
            }
        }
    }
}

/// A pipe in the file system. What pipe(2) makes is on no device.
pub(crate) fn is_fifo(fd: Fd) -> bool {
    sys::fstat(fd).is_ok_and(|stat| sys::S::ISFIFO(stat.st_mode as _) && stat.st_dev != 0)
}

/// Whether `fifo` has bytes or has ended. An error is left to read().
///
/// A read that finds no bytes makes the kernel forget that the last writer has gone, so this comes before every read.
pub(crate) fn is_fifo_readable(fifo: Fd) -> bool {
    select_readable(&[fifo], Some(NOW)).map_or(true, |is_ready| is_ready[0])
}

const NOW: libc::timeval = libc::timeval {
    tv_sec: 0,
    tv_usec: 0,
};

/// Waits without end if `timeout` is `None`.
fn select_readable(fds: &[Fd], timeout: Option<libc::timeval>) -> sys::Result<Vec<bool>> {
    unsafe extern "C" {
        /// Takes descriptors from `FD_SETSIZE` on, unlike `select`.
        #[link_name = "select$DARWIN_EXTSN"]
        fn select_unlimited(
            count: libc::c_int,
            readable: *mut u32,
            writable: *mut u32,
            failed: *mut u32,
            timeout: *const libc::timeval,
        ) -> libc::c_int;
    }

    let count = fds.iter().map(|fd| fd.native() + 1).max().unwrap_or(0);
    let place = |fd: &Fd| (fd.native() as usize / 32, 1u32 << (fd.native() % 32));
    let timeout = (timeout.as_ref()).map_or(core::ptr::null(), core::ptr::from_ref);
    loop {
        let mut readable = vec![0u32; (count as usize).div_ceil(32)];
        for (word, bit) in fds.iter().map(place) {
            readable[word] |= bit;
        }
        let none = core::ptr::null_mut();
        // SAFETY: `readable` has a bit for each descriptor below `count`.
        let rc = unsafe { select_unlimited(count, readable.as_mut_ptr(), none, none, timeout) };
        match sys::get_errno(rc) {
            E::SUCCESS => {
                let is_ready = |(word, bit): (usize, u32)| readable[word] & bit != 0;
                return Ok(fds.iter().map(place).map(is_ready).collect());
            }
            E::EINTR => {}
            err => return Err(sys::Error::from_code(err, sys::Tag::poll)),
        }
    }
}

struct SocketPair {
    ours: JobFd,
    theirs: JobFd,
}

fn socket_pair() -> sys::Result<SocketPair> {
    let pair = sys::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, true)?;
    let [ours, theirs] = pair.map(|fd| JobFd::opened(sys::File::from_fd(fd)));
    Ok(SocketPair { ours, theirs })
}

/// A socket that takes no more bytes has some that aren't read yet, and one that is closed has nobody to tell.
fn notify(socket: &JobFd) {
    let _ = sys::send_non_block(socket.get(), &[0]);
}

fn drain(socket: &JobFd) {
    while sys::read(socket.get(), &mut [0; 64]).is_ok_and(|count| count == 64) {}
}
