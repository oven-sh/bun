//! Finishes closing the connections that a Thread's server leaves behind: sends their last bytes, and waits for the
//! peer, whose input would otherwise reset them.
//!
//! The Thread cannot wait for that, because the peer may be joining it. A native thread does, with descriptors and
//! bytes alone, so that no VM has to stay usable.

use bun_core::{Output, Timespec, TimespecMockMode};
use bun_sys::posix::{POLL_IN, POLL_OUT, PollFd, RlimitResource, getrlimit, poll};
use bun_sys::{E, File};
use bun_threading::Guarded;
use bun_uws::socket_group::ClosingSocket;
use bun_uws::{Loop, SocketGroup};

unsafe extern "C" {
    safe fn bsd_undelivered_bytes(fd: i32) -> i32;
    safe fn bsd_shutdown_socket(fd: i32);
}

/// A peer has this long, and earns more by taking output. It does that in bursts, however steadily it reads.
const GRACE_MS: u64 = 16_000;
const BYTES_TO_EARN_MS: u64 = 16;
const MOST_EARNED_MS: u64 = 32_000;
const LONGEST_POLL_MS: u64 = 500;

struct Connection {
    socket: File,
    output: Vec<u8>,
    sent: usize,
    has_input_ended: bool,
    /// What the peer had yet to take when the deadline was set.
    undelivered: usize,
    deadline_ms: u64,
}

struct Queue {
    added: Vec<Connection>,
    /// How many the native thread has taken and not closed.
    taken: usize,
    waker: File,
}

/// Some while the native thread runs.
static QUEUE: Guarded<Option<Queue>> = Guarded::new(None);

fn now_ms() -> u64 {
    Timespec::now(TimespecMockMode::ForceRealTime).ns() / 1_000_000
}

fn back_off() {
    std::thread::sleep(core::time::Duration::from_millis(1));
}

#[inline(never)]
pub(crate) fn take_from_loop(loop_: &Loop) {
    let mut sockets = Vec::new();
    let mut next = loop_.internal_loop_data.head();
    // SAFETY: a group that is linked in a loop is alive.
    while let Some(group) = unsafe { next.as_ref() } {
        sockets.append(&mut group.closing_sockets());
        next = group.next();
    }
    take(sockets);
}

#[inline(never)]
pub fn take_from_group(group: &SocketGroup) {
    take(group.closing_sockets());
}

/// Those that there is no room for stay in their group.
fn take(sockets: Vec<ClosingSocket<'_>>) {
    for socket in sockets {
        let limit = getrlimit(RlimitResource::NOFILE).map_or(0, |it| (it.cur / 4) as usize);
        // Its `poll()` takes at most `OPEN_MAX` descriptors.
        #[cfg(target_os = "macos")]
        let limit = limit.min(10_000);
        let mut guard = QUEUE.lock();
        if guard.is_none() {
            *guard = try_start();
        }
        let Some(queue) = &mut *guard else { return };
        if queue.taken + queue.added.len() >= limit {
            return;
        }
        let Some(fd) = socket.fd() else { continue };
        let Ok(copy) = bun_sys::dup_at_least(fd, 3).map(File::from_fd) else {
            return;
        };
        let output = socket.take_output();
        let is_whole = output.is_some();
        if let Some(output) = output {
            if queue.added.is_empty() {
                // If this fails, the native thread still wakes up within `LONGEST_POLL_MS`.
                #[cfg_attr(mordant, allow(result_let_go))]
                let _ = bun_sys::send_non_block(queue.waker.handle(), &[0]);
            }
            let mut connection = Connection {
                socket: copy,
                output,
                sent: 0,
                has_input_ended: false,
                undelivered: 0,
                deadline_ms: now_ms() + GRACE_MS,
            };
            connection.did_send(0);
            connection.undelivered = connection.count_undelivered();
            queue.added.push(connection);
        }
        drop(guard);
        socket.close(is_whole);
    }
}

fn try_start() -> Option<Queue> {
    let pair = bun_sys::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, true);
    let [waker, woken] = pair.ok()?.map(File::from_fd);
    // It holds no state of a VM.
    std::thread::Builder::new()
        .name("ClosingSockets".into())
        .stack_size(512 * 1024)
        .spawn(move || run(&woken))
        .ok()?;
    Some(Queue {
        added: Vec::new(),
        taken: 0,
        waker,
    })
}

fn run(woken: &File) {
    Output::Source::configure_thread_no_js();
    let (mut all, mut scratch) = (Vec::new(), vec![0; 64 * 1024]);
    loop {
        #[cfg_attr(mordant, allow(result_let_go))] // It is empty unless this thread was woken.
        let _ = bun_sys::read(woken.handle(), &mut scratch);
        let mut guard = QUEUE.lock();
        let queue = guard.as_mut().expect("only this thread removes it");
        all.append(&mut queue.added);
        queue.taken = all.len();
        let Some(deadline) = all.iter().map(|it| it.deadline_ms).min() else {
            *guard = None;
            return;
        };
        drop(guard);

        let mut polls: Vec<_> = (all.iter().map(|it| (&it.socket, it.events())))
            .chain([(woken, POLL_IN)])
            .map(|(file, events)| PollFd {
                fd: file.handle().native(),
                events,
                revents: 0,
            })
            .collect();
        let timeout_ms = deadline.saturating_sub(now_ms()).min(LONGEST_POLL_MS);
        let result = poll(&mut polls, timeout_ms as i32);
        // This slows down a peer that floods. To stop reading would hang one that has to finish an upload.
        if result.is_err()
            || polls
                .iter()
                .take(all.len())
                .any(|it| it.revents & POLL_IN != 0)
        {
            back_off();
        }
        let (now, mut polls) = (now_ms(), polls.iter());
        all.retain_mut(|it| {
            (polls.next()).is_some_and(|poll| it.advance(poll.revents, now, &mut scratch))
        });
    }
}

impl Connection {
    fn events(&self) -> i16 {
        let input = if self.has_input_ended { 0 } else { POLL_IN };
        input | if self.output.is_empty() { 0 } else { POLL_OUT }
    }

    fn did_send(&mut self, count: usize) {
        self.sent += count;
        if self.sent == self.output.len() {
            (self.output, self.sent) = (Vec::new(), 0);
            bsd_shutdown_socket(self.socket.handle().native());
        }
    }

    fn count_undelivered(&self) -> usize {
        let in_kernel = bsd_undelivered_bytes(self.socket.handle().native()).max(0) as usize;
        self.output.len() - self.sent + in_kernel
    }

    fn add_earned_time(&mut self, now: u64) {
        let left = self.count_undelivered();
        let taken = core::mem::replace(&mut self.undelivered, left).saturating_sub(left);
        self.deadline_ms = now + (taken as u64 / BYTES_TO_EARN_MS).min(MOST_EARNED_MS);
    }

    /// False once both sides have ended, or the connection has failed or timed out.
    fn advance(&mut self, ready: i16, now: u64, scratch: &mut [u8]) -> bool {
        if ready & !POLL_IN != 0 && !self.output.is_empty() {
            let rest = &self.output[self.sent..];
            // macOS refuses more.
            let rest = &rest[..rest.len().min(i32::MAX as usize)];
            match bun_sys::send_non_block(self.socket.handle(), rest).map_err(|it| it.get_errno()) {
                // See `us_internal_reject_excess_send`.
                Ok(count) if count <= rest.len() => self.did_send(count),
                Err(E::EAGAIN | E::ENOBUFS | E::ENOMEM | E::EPROTOTYPE) => back_off(),
                _ => return false,
            }
        }
        if ready & !POLL_OUT != 0 {
            match bun_sys::read(self.socket.handle(), scratch) {
                Ok(count) => self.has_input_ended = count == 0,
                Err(error) if error.is_retry() => {}
                Err(_) => return false,
            }
        }
        if now >= self.deadline_ms {
            self.add_earned_time(now);
        }
        now < self.deadline_ms && !(self.has_input_ended && self.output.is_empty())
    }
}
