//! Gives an existing file a new text. Until all of it is written, the old text stays.

use crate::{E, Error, Fd, File, Maybe, Mode, O, Stat, Tag, Tmpfile};
use bun_core::{FileKind, ZBox, ZStr};
use bun_paths::{Path, path_buffer_pool};
use core::sync::atomic::{AtomicU32, Ordering};

pub enum OverwriteError {
    /// The file can't be opened for writing, or it isn't a regular file.
    NotOpened(Error),
    /// The file has its old text.
    NotWritten(Error),
    /// The old text could not be put back.
    Damaged(Error),
}

/// Returns a name for a temporary file. It's short and doesn't reuse any of the target file's name, which may already
/// be at the maximum length. The counter makes names unique within a run. The random number doesn't: every thread
/// generates the same sequence, and two threads can write the same file if they reached it by different paths. `bun pm
/// pack` leaves out files with such a name.
fn temporary_name() -> String {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let count = COUNT.fetch_add(1, Ordering::Relaxed);
    format!(".bun-write-{:016x}{count:x}.tmp", bun_core::fast_random())
}

/// `path` in the form that `rename` doesn't limit to 260 characters.
#[cfg(windows)]
fn namespaced(path: &[u8]) -> Path {
    let path = match path {
        [b'\\', b'\\', b'?' | b'.', b'\\', ..] => path.to_vec(),
        [b'\\', b'\\', share @ ..] => [br"\\?\UNC\", share].concat(),
        _ => [br"\\?\", path].concat(),
    };
    Path::from(&path).check_len().unwrap_or_default()
}

/// Renames the file at `from` to `to`, replacing any file there.
fn rename(from: &ZStr, to: &[u8]) -> Maybe<()> {
    let renamed = crate::renameat(Fd::cwd(), from, Fd::cwd(), &Path::from(to));
    // On Windows, `renameat` can also replace a file that's open for reading. Not every file system supports it.
    #[cfg(windows)]
    let renamed = renamed.or_else(|_| crate::rename(&namespaced(from.as_bytes()), &namespaced(to)));
    renamed
}

/// Returns a file's extended attributes: tags, ACL, security label. A file renamed over it doesn't inherit them. `None`
/// if they can't be read.
#[cfg(unix)]
fn attributes(file: &File) -> Option<Vec<(Vec<u8>, Vec<u8>)>> {
    crate::extended_attributes(file.handle()).ok()
}

/// A file's metadata before it's replaced.
struct Before {
    stat: Stat,
    #[cfg(unix)]
    attributes: Option<Vec<(Vec<u8>, Vec<u8>)>>,
}

impl Before {
    fn of(real: &[u8]) -> Maybe<Before> {
        // If you can't write a file, you shouldn't be able to replace it either. Windows can't rename over an open file.
        let file = File::openat(Fd::cwd(), real, O::RDWR | O::CLOEXEC | O::NOFOLLOW, 0)?;
        let stat = file.stat()?;
        if crate::kind_from_mode(stat.st_mode as _) != FileKind::File {
            return Err(Error::from_code(E::EINVAL, Tag::open));
        }
        Ok(Before {
            stat,
            #[cfg(unix)]
            attributes: attributes(&file),
        })
    }
}

/// Writes a temporary file next to the one at `real`, then renames it over `real`. `old` is the existing file's
/// metadata. Returns `false` if nothing changed: the directory isn't writable, the disk is full, the new file would have
/// a different owner or lack one of the old file's attributes, or the old file is in use.
fn replace(real: &[u8], text: &[u8], old: &Before) -> Maybe<bool> {
    let before = &old.stat;
    let directory = &real[..real.len() - bun_paths::basename(real).len()];
    let name = [directory, temporary_name().as_bytes(), b"\0"].concat();
    let mode = before.st_mode as Mode & 0o7777;
    let temporary = Tmpfile::open(
        Fd::cwd(),
        ZBox::from_vec_with_nul(name),
        O::RDWR | O::CREAT | O::EXCL | O::CLOEXEC,
        mode,
    )?;
    let file = &temporary.file;
    let created = file.stat()?;
    if (created.st_uid, created.st_gid) != (before.st_uid, before.st_gid) {
        return Ok(false);
    }
    // The directory gives a new file its label and default ACL, normally the same ones it gave the old file.
    #[cfg(unix)]
    {
        if old.attributes.is_none() || attributes(file) != old.attributes {
            return Ok(false);
        }
    }
    // Restore the bits that `umask` cleared.
    if cfg!(unix) && created.st_mode as Mode & 0o7777 != mode {
        crate::fchmod(file.handle(), mode)?;
    }
    file.write_all(text)?;
    let temporary = temporary.close();
    rename(&temporary, real)?;
    temporary.keep();
    Ok(true)
}

/// Writes `text` at offset 0 of `file`. On failure, returns the error and the number of bytes already written.
fn write_at_start(file: &File, text: &[u8]) -> Result<(), (Error, usize)> {
    let mut bytes_written = 0;
    while bytes_written < text.len() {
        match crate::pwrite(file.handle(), &text[bytes_written..], bytes_written as i64) {
            Ok(0) => return Err((Error::from_code(E::EIO, Tag::write), bytes_written)),
            Ok(count) => bytes_written += count,
            Err(error) => return Err((error, bytes_written)),
        }
    }
    Ok(())
}

/// Overwrites the file at `real` with `text`. Truncates it to the new length only after all of `text` is written. If
/// the write fails partway (disk full, quota, file size limit), restores the old text.
fn overwrite_in_place(real: &[u8], text: &[u8]) -> Result<(), OverwriteError> {
    let flags = O::RDWR | O::CLOEXEC | O::NOFOLLOW;
    let (file, old) = File::openat(Fd::cwd(), real, flags, 0)
        .and_then(|file| file.read_to_end().map(|old| (file, old)))
        .map_err(OverwriteError::NotOpened)?;
    let truncate_to = |length: usize| crate::ftruncate(file.handle(), length as i64);
    let (error, bytes_written) = match write_at_start(&file, text) {
        Ok(()) => match truncate_to(text.len()) {
            Ok(()) => return Ok(()),
            Err(error) => (error, text.len()),
        },
        Err(failed) => failed,
    };
    // Restore only the overwritten bytes. A file size limit also rejects rewriting existing bytes past the limit, and
    // on macOS it rejects truncating to the file's current length if that is past the limit.
    let restored = write_at_start(&file, &old[..bytes_written.min(old.len())])
        .map_err(|(error, _)| error)
        .and_then(|()| match bytes_written > old.len() {
            true => truncate_to(old.len()),
            false => Ok(()),
        });
    Err(match restored {
        Ok(()) => OverwriteError::NotWritten(error),
        Err(_) => OverwriteError::Damaged(error),
    })
}

/// Replaces the text of the file at `real`, a native path with symlinks resolved. Renames a new file over it, so no
/// reader sees partial text, if that preserves everything else about the file. Otherwise overwrites it in place.
pub fn overwrite(real: &[u8], text: &[u8]) -> Result<(), OverwriteError> {
    let before = Before::of(real).map_err(OverwriteError::NotOpened)?;
    // Renaming over one hard link would detach it from the others.
    if before.stat.st_nlink <= 1 && replace(real, text, &before).unwrap_or(false) {
        return Ok(());
    }
    overwrite_in_place(real, text)
}

impl File {
    /// [`File::write_file`] for a file whose old text must not be lost: if the process ends or the disk is full before
    /// all of `text` is written, the file keeps what it had. Symlinks and hard links to it stay.
    pub fn replace_text(path: &ZStr, text: &[u8]) -> Maybe<()> {
        let mut buffer = path_buffer_pool::get();
        let Ok(real) = crate::realpath(path, &mut buffer) else {
            return File::write_file(Fd::cwd(), path, text);
        };
        match overwrite(real, text) {
            Ok(()) => Ok(()),
            Err(OverwriteError::NotOpened(_)) => File::write_file(Fd::cwd(), path, text),
            Err(OverwriteError::NotWritten(error) | OverwriteError::Damaged(error)) => Err(error),
        }
    }
}
