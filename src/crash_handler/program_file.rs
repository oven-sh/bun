//! `--aot-program-file` maps the program from a file, and the system lets other processes write there.

use std::sync::OnceLock;

use bun_sys::{Fd, PosixStat};

struct ProgramFile {
    descriptor: Fd,
    opened: PosixStat,
    path: &'static [u8],
}

static PROGRAM_FILE: OnceLock<ProgramFile> = OnceLock::new();

fn stat(descriptor: Fd) -> Option<PosixStat> {
    Some(PosixStat::init(&bun_sys::fstat(descriptor).ok()?))
}

pub fn watch_program_file(descriptor: Fd, path: &'static [u8]) {
    if let Some(opened) = stat(descriptor) {
        let _ = PROGRAM_FILE.set(ProgramFile {
            descriptor,
            opened,
            path,
        });
    }
}

pub(crate) fn path_if_written_over() -> Option<&'static [u8]> {
    let file = PROGRAM_FILE.get()?;
    let (now, opened) = (stat(file.descriptor)?, &file.opened);
    // A program can close any descriptor, and another file then gets the number.
    let is_same_file = (now.dev, now.ino) == (opened.dev, opened.ino);
    (is_same_file && (now.size, now.mtim) != (opened.size, opened.mtim)).then_some(file.path)
}
