//! A body from a file, a pipe or a socket. "FileResponseStream" is the model, but reads through the event loop of a VM.

use bun_sys::{Fd, File};
use bun_uws::{AnyResponse, WriteResult};

use super::calls::{Call, Lent};
use super::exchange::{Exchange, Rest, break_off};
use super::{DONE, Event, Id, Outcome, STATE, emit};
use crate::server::range_request;

const READ_SIZE: u64 = 64 * 1024;
const MIN_SENDFILE: u64 = 1 << 20;
/// Then other connections get their turn.
const MAX_READS: usize = 64;

pub(super) struct Sending {
    file: File,
    offset: u64,
    /// None for a file that is not a regular one.
    remaining: Option<u64>,
    /// Where such a file ends at the latest.
    end: u64,
    uses_sendfile: bool,
    is_watched: bool,
}

impl Drop for Sending {
    fn drop(&mut self) {
        self.watch(None);
    }
}

fn last_errno() -> i32 {
    std::io::Error::last_os_error()
        .raw_os_error()
        .unwrap_or(libc::EIO)
}

/// Opens a path, or duplicates a descriptor, for the next answer. Returns its size, Infinity if it has none, or a negative errno.
pub(super) fn open(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    let (path, fd) = (call.any(), call.number() as i32);
    let opened = if fd < 0 {
        let flags = bun_sys::O::RDONLY | bun_sys::O::NONBLOCK | bun_sys::O::CLOEXEC;
        let path = bun_core::ZBox::from_bytes(&*path.to_utf8());
        File::open(path.as_zstr(), flags, 0)
    } else {
        bun_sys::dup(Fd::from_native(fd)).map(File::from_fd)
    };
    let (stat, file) = match opened.and_then(|file| Ok((file.stat()?, file))) {
        Ok(both) => both,
        Err(error) => return Some(-f64::from(error.errno)),
    };
    if bun_sys::S::ISDIR(stat.st_mode) {
        return Some((-libc::EISDIR).into());
    }
    bun_sys::uncollected::note(file.fd());
    exchange.opened.set(Some(file));
    Some(if bun_sys::S::ISREG(stat.st_mode) {
        stat.st_size as f64
    } else {
        f64::INFINITY
    })
}

/// Takes the size, Range, If-Range, ETag and Last-Modified. Gives the first and the last byte, or returns 0 for all and 1 for none.
pub(super) fn range(call: &mut Call<'_>) -> Outcome {
    let (size, range, condition) = (call.count(), call.latin1(), call.latin1());
    let (etag, last_modified) = (call.latin1(), call.latin1());
    if !condition.is_empty() {
        let etag = (!etag.is_empty()).then_some(&*etag);
        let is_date = !last_modified.is_empty();
        let last_modified = is_date
            .then(|| crate::jsc_hooks::parse_http_date(&last_modified))
            .flatten();
        if !range_request::if_range_matches(&condition, etag, last_modified) {
            return DONE;
        }
    }
    match range_request::parse(&range, size) {
        range_request::Result::None => {}
        range_request::Result::Satisfiable { start, end } => {
            call.give(Lent::number(start as f64));
            call.give(Lent::number(end as f64));
        }
        range_request::Result::Unsatisfiable => return Some(1.0),
    }
    DONE
}

/// The fields have been written.
pub(super) fn start(exchange: &Exchange, file: File, offset: u64, length: Option<u64>, end: u64) {
    let Some(response) = exchange.response.get() else {
        return;
    };
    if response.is_closed() {
        return exchange.finish();
    }
    response.reset_timeout();
    if length.is_some() {
        response.mark_fixed_length_file_body();
    }
    let uses_sendfile = matches!(response, AnyResponse::TCP(_)) && length >= Some(MIN_SENDFILE);
    if uses_sendfile {
        response.prepare_for_sendfile();
    }
    Box::new(Sending {
        file,
        offset,
        remaining: length,
        end,
        uses_sendfile,
        is_watched: false,
    })
    .send(exchange);
}

/// The file has become readable.
pub(super) fn send_more(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    match exchange.rest.take() {
        Rest::File(sending) => sending.send(&exchange),
        rest => exchange.rest.set(rest),
    }
    Some(exchange.outcome())
}

impl Sending {
    /// This runs no code of the program.
    fn watch(&mut self, exchange: Option<Id>) {
        if core::mem::replace(&mut self.is_watched, exchange.is_some()) != self.is_watched {
            emit(
                Event::Watch,
                exchange.unwrap_or(Id(0)),
                &[Lent::number(self.file.fd().native())],
            );
        }
    }

    fn advance(&mut self, count: usize) {
        self.offset += count as u64;
        self.remaining = self.remaining.map(|remaining| remaining - count as u64);
    }

    /// A file that has become shorter than the Content-Length leaves the connection unusable.
    fn closes(&self, response: AnyResponse) -> bool {
        self.remaining > Some(0) || response.should_close_connection()
    }

    /// Whether it has no more than what has just been read. An error is left to the next read.
    #[cfg_attr(mordant, allow(error_taken_as_absent))]
    fn is_at_end(&self, buffer: &Vec<u8>) -> bool {
        self.remaining.map_or(self.offset == self.end, |remaining| {
            remaining == 0
                || (buffer.len() < buffer.capacity()
                    && matches!(
                        bun_sys::pread(self.file.fd(), &mut [0], self.offset as _),
                        Ok(0)
                    ))
        })
    }

    /// Fills the buffer up to its capacity. The error is an errno.
    fn read(&mut self, buffer: &mut Vec<u8>) -> Result<(), i32> {
        let fd = self.file.fd();
        let mut poll = libc::pollfd {
            fd: fd.native(),
            events: libc::POLLIN,
            revents: 0,
        };
        // A descriptor of the program may block.
        // SAFETY: the list has one entry.
        if self.remaining.is_none() && unsafe { libc::poll(&raw mut poll, 1, 0) } <= 0 {
            return Err(libc::EAGAIN);
        }
        buffer.clear();
        let limit = self
            .remaining
            .unwrap_or_else(|| READ_SIZE.min(self.end - self.offset)) as usize;
        let count = bun_core::vec::append_with(buffer, limit, |room| match self.remaining {
            Some(_) => bun_sys::pread_buf(fd, room, self.offset as i64),
            None => bun_sys::read_buf(fd, room),
        })
        .map_err(|error| i32::from(error.errno))?;
        self.advance(count);
        Ok(())
    }

    pub(super) fn send(mut self: Box<Self>, exchange: &Exchange) {
        if self.uses_sendfile {
            return self.send_directly(exchange);
        }
        let mut buffer =
            Vec::with_capacity(self.remaining.unwrap_or(READ_SIZE).min(READ_SIZE) as usize);
        let mut reads = 0;
        while let Some(response) = exchange.response.get() {
            match self.read(&mut buffer) {
                Err(libc::EINTR) => continue,
                Err(libc::EAGAIN) => {
                    response.commit_head();
                    self.watch(Some(exchange.id));
                    return exchange.wait_for_socket(Rest::File(self));
                }
                Err(_) => return break_off(exchange),
                Ok(()) => reads += 1,
            }
            if buffer.is_empty() || self.is_at_end(&buffer) {
                exchange.finish();
                return response.corked(|| response.end(&buffer, self.closes(response)));
            }
            let mut is_blocked = false;
            response.corked(|| {
                is_blocked = matches!(response.write(&buffer), WriteResult::Backpressure(_))
            });
            let gives_way =
                reads >= MAX_READS && matches!(exchange.response.get(), Some(AnyResponse::TCP(_)));
            if gives_way {
                response.request_writable();
            }
            if is_blocked || gives_way {
                self.watch(None);
                return exchange.wait_for_socket(Rest::File(self));
            }
        }
    }

    fn send_directly(mut self: Box<Self>, exchange: &Exchange) {
        let Some(response) = exchange.response.get() else {
            return;
        };
        if response.get_buffered_amount() == 0 {
            let (mut offset, limit) = (
                self.offset as i64,
                self.remaining.unwrap_or(0).min(i32::MAX as u64),
            );
            let (socket, file) = (
                response.get_native_handle().native(),
                self.file.fd().native(),
            );
            // SAFETY: it only writes to the offset.
            let count = unsafe { libc::sendfile(socket, file, &raw mut offset, limit as usize) };
            match usize::try_from(count).map_err(|_| last_errno()) {
                Ok(count) => {
                    self.advance(count);
                    if count == 0 || self.remaining == Some(0) {
                        exchange.finish();
                        response.end_send_file(self.offset, self.closes(response));
                        return response.close_if_done_and_marked();
                    }
                }
                Err(libc::EAGAIN | libc::EINTR) => {}
                Err(libc::EINVAL | libc::ENOSYS | libc::ENOTSUP | libc::EPERM) => {
                    self.uses_sendfile = false;
                    return self.send(exchange);
                }
                Err(_) => return break_off(exchange),
            }
        }
        exchange.wait_for_socket(Rest::File(self));
        response.request_writable();
    }
}
