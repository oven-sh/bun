//! How a program tells the process that restarts it which files it depends on: `<changed>:<size>:<content>:<path>\0` on a pipe.

use core::sync::atomic::{AtomicBool, Ordering};
use std::io::Write as _;

use bun_collections::StringSet;
use bun_core::strings;
use bun_sys::{Fd, File, O};
use bun_threading::Guarded;

/// Tells one state of a file from another. The default is for a file that is missing.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct Stamp {
    changed: u64,
    size: u64,
    /// A hash, if the next write could still get the same `changed`. Otherwise 0.
    content: u64,
}

/// In nanoseconds. FAT has the coarsest. Linux before 6.13 counts timer ticks on every file system.
const MAX_TIMESTAMP_GRANULARITY_NS: i128 = 2_000_000_000;
const MAX_HASHED_FILE_SIZE: u64 = 1024 * 1024;

impl Stamp {
    pub fn of(path: &[u8]) -> Stamp {
        let time = bun_core::time::nano_timestamp();
        let (mut stamp, is_file) = Stamp::without_content(path);
        if is_file && stamp.is_recent_at(time) {
            stamp.content = stamp.hash(path);
        }
        stamp
    }

    /// Whether the file at `path` is another than the one that got `self`.
    pub fn update(&mut self, path: &[u8], compares_content: bool) -> bool {
        let time = bun_core::time::nano_timestamp();
        let (now, is_file) = Stamp::without_content(path);
        let compares_content = compares_content && is_file && self.content != 0;
        let differs = (now.changed, now.size) != (self.changed, self.size)
            || (compares_content && self.content != now.hash(path));
        if differs || (compares_content && !now.is_recent_at(time)) {
            *self = now;
        }
        differs
    }

    /// Whether the stamp has no hash although the file changed too recently for its time to be reliable.
    pub fn needs_content_hash(self) -> bool {
        self.content == 0 && self.is_recent_at(bun_core::time::nano_timestamp())
    }

    fn without_content(path: &[u8]) -> (Stamp, bool) {
        bun_sys::stat(&bun_paths::Path::from(path)).map_or_else(
            |_| (Stamp::default(), false),
            |stat| {
                let stamp = Stamp {
                    changed: bun_sys::stat_ctime(&stat).ns(),
                    size: stat.st_size as u64,
                    content: 0,
                };
                (stamp, bun_sys::is_regular_file(stat.st_mode as _))
            },
        )
    }

    fn is_recent_at(self, time: i128) -> bool {
        time - i128::from(self.changed) <= MAX_TIMESTAMP_GRANULARITY_NS
    }

    fn hash(self, path: &[u8]) -> u64 {
        if self.size > MAX_HASHED_FILE_SIZE {
            return 0;
        }
        File::openat(Fd::cwd(), path, O::RDONLY | O::NONBLOCK, 0)
            .and_then(|file| file.read_to_end())
            .map_or(0, |bytes| bun_wyhash::hash(&bytes) | 1)
    }

    pub fn is_empty(self) -> bool {
        self.size == 0
    }
}

#[unsafe(export_name = "Bun__reportsDependencies")]
static IS_REPORTING: AtomicBool = AtomicBool::new(false);

struct Reporter {
    pipe: File,
    reported: StringSet,
}

static REPORTER: Guarded<Option<Reporter>> = Guarded::new(None);

pub fn start_reporting(pipe: Fd) {
    #[cfg(unix)]
    if bun_sys::set_close_on_exec(pipe).is_err() {
        return;
    }
    *REPORTER.lock() = Some(Reporter {
        pipe: File::from_fd(pipe),
        reported: StringSet::default(),
    });
    IS_REPORTING.store(true, Ordering::Relaxed);
}

#[inline]
pub fn is_reporting() -> bool {
    IS_REPORTING.load(Ordering::Relaxed)
}

/// The file can change before the report arrives. The reader then finds another stamp.
#[cold]
pub fn report(path: &[u8]) {
    if !bun_paths::is_absolute(path)
        || strings::contains_char(path, 0)
        || bun_paths::components(path).any(|name| name == b"node_modules")
    {
        return;
    }
    if let Some(reporter) = &mut *REPORTER.lock()
        && !reporter.reported.contains(path)
    {
        reporter.reported.insert(path);
        let Stamp {
            changed,
            size,
            content,
        } = Stamp::of(path);
        let mut record = Vec::with_capacity(path.len() + 64);
        let _ = write!(record, "{changed}:{size}:{content}:");
        record.extend_from_slice(path);
        record.push(0);
        // Fails once the reader is gone.
        #[cfg_attr(mordant, allow(failed_write_let_go))]
        let _ = reporter.pipe.write_all(&record);
    }
}

/// A record without a path.
#[derive(Clone, Copy)]
pub enum Notice {
    KeepScreen,
    /// Of a thread. Understood for the main thread.
    Starting,
    Ending,
    /// Closes one of the two.
    Settled,
}

#[inline]
pub fn notify(notice: Notice) {
    #[cold]
    fn write(notice: Notice) {
        if let Some(reporter) = &*REPORTER.lock() {
            let record = [b'0' + notice as u8, b':', b'0', b':', b'0', b':', 0];
            // Fails once the reader is gone.
            #[cfg_attr(mordant, allow(failed_write_let_go))]
            let _ = reporter.pipe.write_all(&record);
        }
    }
    if is_reporting() {
        write(notice);
    }
}

pub enum Report<'a> {
    File(&'a [u8], Stamp),
    Notice(Notice),
}

/// Until the last writer has closed the pipe.
pub fn read_reports(pipe: &File, mut on_report: impl FnMut(Report<'_>)) {
    let mut pending = Vec::new();
    let mut chunk = [0u8; 4096];
    // A broken pipe has no more reports either.
    #[cfg_attr(mordant, allow(error_taken_as_absent))]
    while let Ok(len @ 1..) = pipe.read(&mut chunk) {
        pending.extend_from_slice(&chunk[..len]);
        let Some(end) = strings::last_index_of_char(&pending, 0) else {
            continue;
        };
        for record in strings::split(&pending[..end], b"\0") {
            if let Some((changed, rest)) = strings::split_once_char(record, b':')
                && let Some((size, rest)) = strings::split_once_char(rest, b':')
                && let Some((content, path)) = strings::split_once_char(rest, b':')
                && let Ok(changed) = bun_core::fmt::parse_int(changed, 10)
                && let Ok(size) = bun_core::fmt::parse_int(size, 10)
                && let Ok(content) = bun_core::fmt::parse_int(content, 10)
            {
                let stamp = Stamp {
                    changed,
                    size,
                    content,
                };
                on_report(match (path, changed) {
                    (b"", 0) => Report::Notice(Notice::KeepScreen),
                    (b"", 1) => Report::Notice(Notice::Starting),
                    (b"", 2) => Report::Notice(Notice::Ending),
                    (b"", _) => Report::Notice(Notice::Settled),
                    _ => Report::File(path, stamp),
                });
            }
        }
        pending.drain(..=end);
    }
}
