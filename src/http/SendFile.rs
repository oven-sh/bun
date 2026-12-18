use bun_core::{RacyCell, feature_flags};
use bun_sys::{self, Fd};
use bun_url::URL;

use crate::Protocol;

// Allocated at the first copy: the executable's zero-filled data is the one mapping that can't opt out of transparent huge pages.
static COPY_BUFFER: RacyCell<Option<Box<[u8]>>> = RacyCell::new(None);

pub struct SendFile {
    pub file: bun_sys::File,
    pub remain: usize,
    pub offset: usize,
    pub content_size: usize,
    /// Whether the last turn ended while the connection had room left.
    pub has_room: bool,
}

/// A receiver that takes everything at once would keep the HTTP thread here, and every other request waiting, until the end of the file.
const MAX_COPIED_IN_ONE_TURN: usize = 1024 * 1024;

impl SendFile {
    /// Over TLS it goes out in chunks, read as the connection takes them. An HTTP/2 or HTTP/3 session needs the body in memory.
    pub fn is_eligible(url: &URL, forced_protocol: Option<Protocol>) -> bool {
        // `if cfg!()` is fine here: both branches type-check (no platform-only items referenced).
        if cfg!(windows) || !feature_flags::STREAMING_FILE_UPLOADS_FOR_HTTP_CLIENT {
            return false;
        }
        let is_https_1 = url.is_https()
            && match forced_protocol {
                None => !crate::offers_h2_by_default(),
                Some(protocol) => protocol == Protocol::Http1_1,
            };
        (url.is_http() || is_https_1) && url.href.len() > 0
    }

    /// Moves the cursor back to the first byte so a redirect or a retry can send the body again.
    pub(crate) fn rewind(&mut self) {
        self.offset -= self.content_size - self.remain;
        self.remain = self.content_size;
        self.has_room = false;
    }

    /// The head promised `content_size` bytes, and the file can have become shorter since it was measured.
    fn at_end_of_file(&self) -> Status {
        if self.remain == 0 {
            Status::Done
        } else {
            Status::Err(crate::Error::RequestBodyLengthMismatch)
        }
    }

    /// `pread` + `send`, for a connection `sendfile(2)` can't write to. Nothing here touches `self` after `send` fails.
    pub(crate) fn write_copy(
        &mut self,
        mut send: impl FnMut(&[u8]) -> crate::Result<usize>,
    ) -> Status {
        // SAFETY: only the HTTP thread sends requests, and every pass refills the buffer before `send` reads it.
        let buf = unsafe { &mut *COPY_BUFFER.get() }
            .get_or_insert_with(|| vec![0; 256 * 1024].into_boxed_slice());
        // Start small and double. A writable event can mean very little room.
        let mut chunk = match core::mem::take(&mut self.has_room) {
            true => buf.len(),
            false => 16 * 1024,
        };
        let mut copied = 0;
        loop {
            if copied >= MAX_COPIED_IN_ONE_TURN && self.remain > 0 {
                self.has_room = true;
                return Status::NextTurn;
            }
            let want = chunk.min(self.remain);
            if want == 0 {
                return Status::Done;
            }
            let offset = i64::try_from(self.offset).expect("int cast");
            let read = match bun_sys::pread(self.file.fd(), &mut buf[..want], offset) {
                Ok(0) => return self.at_end_of_file(),
                Ok(n) => n,
                Err(err) => return Status::Err(bun_errno::SystemErrno::from(err).into()),
            };
            let wrote = match send(&buf[..read]) {
                Ok(n) => n,
                Err(err) => return Status::Err(err),
            };
            self.offset += wrote;
            self.remain -= wrote;
            copied += wrote;
            if wrote < read {
                return Status::Again;
            }
            chunk = (chunk * 2).min(buf.len());
        }
    }

    // Takes the resolved fd directly rather than the socket; callers pass
    // `socket.fd()`.
    pub(crate) fn write(&mut self, socket_fd: Fd) -> Status {
        // Clamp `remain` so the signed sendfile count cannot overflow.
        let adjusted_count_temporary: u64 = (self.remain as u64).min(i64::MAX as u64);
        let adjusted_count: u64 = adjusted_count_temporary;

        // Android: same kernel `sendfile(2)` ABI, dispatched via `bun_sys::linux`'s
        // raw-syscall thunk (no libc difference matters here).
        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            let _ = adjusted_count; // unused on Linux path
            let mut signed_offset: i64 = i64::try_from(self.offset).expect("int cast");
            let begin = self.offset;
            // this does the syscall directly, without libc
            let val = bun_sys::linux::sendfile(
                socket_fd.native(),
                self.file.fd().native(),
                Some(&mut signed_offset),
                self.remain,
            );
            self.offset = u64::try_from(signed_offset).expect("int cast") as usize;

            let errcode = bun_sys::get_errno(val);
            // The send buffer is full, for example with this request's own head.
            if errcode == bun_sys::E::EAGAIN {
                return Status::Again;
            }

            self.remain = (self.remain as u64)
                .saturating_sub((self.offset as u64).saturating_sub(begin as u64))
                as usize;

            if errcode != bun_sys::E::SUCCESS || self.remain == 0 || val == 0 {
                if errcode == bun_sys::E::SUCCESS {
                    return self.at_end_of_file();
                }

                return Status::Err(bun_errno::from_errno(errcode as i32).into());
            }
        }

        #[cfg(target_os = "freebsd")]
        {
            let mut sbytes: i64 = 0; // C off_t
            // Same-width signedness flip; `as` is a bit-reinterpret here.
            let signed_offset: i64 = self.offset as u64 as i64;
            // FreeBSD: sendfile(fd, s, offset, nbytes, *sbytes, flags)
            let errcode = bun_sys::get_errno(bun_sys::c::sendfile(
                self.file.fd().native(),
                socket_fd.native(),
                signed_offset,
                adjusted_count as usize,
                &mut sbytes,
                0,
            ));
            let wrote: u64 = u64::try_from(sbytes).expect("int cast");
            self.offset = (self.offset as u64).saturating_add(wrote) as usize;
            self.remain = (self.remain as u64).saturating_sub(wrote) as usize;
            if errcode != bun_sys::E::EAGAIN || self.remain == 0 || sbytes == 0 {
                if errcode == bun_sys::E::SUCCESS {
                    return self.at_end_of_file();
                }
                return Status::Err(bun_errno::from_errno(errcode as i32).into());
            }
        }

        #[cfg(any(windows, target_os = "macos"))]
        {
            let _ = (socket_fd, adjusted_count);
        }

        Status::Again
    }
}

pub(crate) enum Status {
    Done,
    Err(crate::Error),
    Again,
    /// The connection has room left, so it doesn't poll for writable.
    NextTurn,
}
