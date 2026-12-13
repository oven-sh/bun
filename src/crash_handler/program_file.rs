//! `--aot-program-file` maps the program from a file, and the system lets other processes write there.

use core::sync::atomic::{AtomicU8, Ordering};
use std::sync::OnceLock;

use bun_sys::{Fd, Mmap, PosixStat};

/// The trailer, which names the build.
const SIZE_OF_END: usize = 128;

struct ProgramFile {
    descriptor: Fd,
    opened: PosixStat,
    path: &'static [u8],
    /// In a private page of the file. Linux drops those, the program's too, where `cp` cuts the file short, even if the same bytes follow.
    inverted_end: &'static [AtomicU8; SIZE_OF_END],
}

static PROGRAM_FILE: OnceLock<ProgramFile> = OnceLock::new();

fn stat(descriptor: Fd) -> Option<PosixStat> {
    Some(PosixStat::init(&bun_sys::fstat(descriptor).ok()?))
}

fn place_of_end(file: &PosixStat) -> i64 {
    file.size.saturating_sub(SIZE_OF_END as u64) as i64
}

pub fn watch_program_file(descriptor: Fd, path: &'static [u8]) {
    if let Some(opened) = stat(descriptor)
        && let Ok(end) = Mmap::new(
            SIZE_OF_END,
            libc::PROT_READ | libc::PROT_WRITE,
            libc::MAP_PRIVATE,
            descriptor,
            place_of_end(&opened),
        )
    {
        // SAFETY: that many bytes stay mapped, and atomics may change under a reference.
        let inverted_end: &[AtomicU8; SIZE_OF_END] = unsafe { end.into_raw().cast().as_ref() };
        for byte in inverted_end {
            byte.fetch_xor(!0, Ordering::Relaxed);
        }
        let _ = PROGRAM_FILE.set(ProgramFile {
            descriptor,
            opened,
            path,
            inverted_end,
        });
    }
}

/// The times of the file don't tell: `touch` changes them, and `cp -p` puts them back.
pub(crate) fn path_if_written_over() -> Option<&'static [u8]> {
    let file = PROGRAM_FILE.get()?;
    let (now, opened) = (stat(file.descriptor)?, &file.opened);
    // A program can close any descriptor, and another file then gets the number.
    if (now.dev, now.ino) != (opened.dev, opened.ino) {
        return None;
    }
    if now.size != opened.size {
        return Some(file.path);
    }
    let mut end = [0; SIZE_OF_END];
    bun_sys::pread(file.descriptor, &mut end, place_of_end(opened)).ok()?;
    let inverted_end = (file.inverted_end.iter()).map(|byte| byte.load(Ordering::Relaxed));
    inverted_end.ne(end.map(|byte| !byte)).then_some(file.path)
}
