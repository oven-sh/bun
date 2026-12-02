use core::cell::Cell;
use std::os::windows::io::OwnedHandle;
use std::rc::Rc;

use bun_windows_sys::{NT_ERROR, NTSTATUS, Win32Error};

use crate::{Completion, Handle, OverlappedFile, Port, Request};

struct Reader {
    file: OverlappedFile,
    request: Cell<Option<Request>>,
    contents: Cell<Vec<u8>>,
    error: Cell<Option<Win32Error>>,
}

impl Reader {
    fn read(self: &Rc<Self>, mut contents: Vec<u8>) {
        contents.reserve(64 * 1024);
        let this = Rc::clone(self);
        let done = move |completion: Completion| {
            if NT_ERROR(completion.status) {
                this.finish(completion);
            } else {
                this.read(completion.buffer);
            }
        };
        match self.file.read(contents, usize::MAX, done) {
            Ok(request) => self.request.set(Some(request)),
            Err(completion) => self.finish(completion),
        }
    }

    fn finish(&self, completion: Completion) {
        if completion.status != NTSTATUS::PIPE_BROKEN {
            let err = Win32Error::from_ntstatus(completion.status);
            self.error.set(Some(err));
        }
        self.contents.set(completion.buffer);
    }
}

/// Returns once the write ends of all `pipes` are closed. The pipes are used as in [`OverlappedFile::new_exclusive`].
pub fn read_to_end<const N: usize>(
    pipes: [Option<OwnedHandle>; N],
) -> Result<[Vec<u8>; N], Win32Error> {
    if pipes.iter().all(Option::is_none) {
        return Ok([const { Vec::new() }; N]);
    }
    let port = Port::new()?;
    let readers = pipes.map(|pipe| {
        let handle = Handle::from_owned(pipe?);
        let reader = Rc::new(Reader {
            file: OverlappedFile::new_exclusive(&port, handle),
            request: Cell::new(None),
            contents: Cell::default(),
            error: Cell::new(None),
        });
        reader.read(Vec::new());
        Some(reader)
    });
    let error = || readers.iter().flatten().find_map(|it| it.error.get());
    while port.callback_count() > 0 && error().is_none() {
        port.wait(None, None);
        port.dispatch(|_| {});
    }
    if let Some(err) = error() {
        port.shutdown();
        return Err(err);
    }
    Ok(readers.map(|reader| reader.map_or_default(|reader| reader.contents.take())))
}
