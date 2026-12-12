use core::fmt::{self, Write};

use crate::options::Opt;
use crate::{commons, os};

/// Writes into a buffer and counts what does not fit.
pub(crate) struct Text<'a> {
    buffer: &'a mut [u8],
    pub(crate) needed: usize,
}

impl<'a> Text<'a> {
    pub(crate) fn new(buffer: &'a mut [u8]) -> Self {
        Text { buffer, needed: 0 }
    }

    pub(crate) fn push(&mut self, bytes: &[u8]) {
        let end = self.needed + bytes.len();
        if let Some(room) = self.buffer.get_mut(self.needed..end) {
            room.copy_from_slice(bytes);
        }
        self.needed = end;
    }

    pub(crate) fn finish(self) -> Option<&'a [u8]> {
        self.buffer.get(..self.needed)
    }
}

impl Write for Text<'_> {
    fn write_str(&mut self, text: &str) -> fmt::Result {
        self.push(text.as_bytes());
        Ok(())
    }
}

#[cold]
pub(crate) fn print(message: fmt::Arguments<'_>) {
    let mut buffer = [0; 256];
    let mut text = Text::new(&mut buffer);
    _ = writeln!(text, "malloc: {message}");
    os::write_to_stderr(text.finish().unwrap_or_default());
}

#[cold]
pub(crate) fn warn(message: fmt::Arguments<'_>) {
    if Opt::ShowErrors.is_on() || Opt::Verbose.is_on() {
        print(message);
    }
}

#[derive(Clone, Copy)]
pub(crate) enum Misuse {
    NotLive,
    NotABlock,
    WrongSize,
    Overflow,
    DeadHeap,
}

/// The address is not in the panic's message, which a crash report uploads.
#[cold]
#[inline(never)]
pub(crate) fn misuse(what: Misuse, address: usize) -> ! {
    // The panic allocates, perhaps with a lock held for which a turn at the commons waits.
    if commons::ENABLED && os::tls::get().is_started() {
        os::tls::get().stop_sharing_slabs();
    }
    let what = match what {
        Misuse::NotLive => "double free or use of a freed block",
        Misuse::NotABlock => "pointer is not the start of an allocated block",
        Misuse::WrongSize => "block freed with a size or alignment it does not have",
        Misuse::Overflow => "write past the end of a block",
        Misuse::DeadHeap => "use of a destroyed heap",
    };
    print(format_args!("{what}: {address:#x}"));
    panic!("malloc: {what}");
}
