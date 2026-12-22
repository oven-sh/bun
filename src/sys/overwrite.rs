//! Gives an existing file a new text. Until all of it is written, the old text stays.

use crate::{E, Error, Fd, File, Maybe, O, Tag};
#[cfg(unix)]
use crate::{Mode, Tmpfile};
#[cfg(unix)]
use bun_core::ZBox;
use bun_core::{FileKind, ZStr};
#[cfg(unix)]
use bun_paths::Path;
use bun_paths::path_buffer_pool;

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
#[cfg(unix)]
fn temporary_name() -> String {
    use core::sync::atomic::{AtomicU32, Ordering};
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let count = COUNT.fetch_add(1, Ordering::Relaxed);
    format!(".bun-write-{:016x}{count:x}.tmp", bun_core::fast_random())
}

/// Returns what a file renamed over this one would lack unless it has the same: tags, ACL, security label. `None` if they
/// can't be read.
#[cfg(unix)]
fn attributes(file: &File) -> Option<Vec<(Vec<u8>, Vec<u8>)>> {
    let attributes = crate::extended_attributes(file.handle()).ok()?;
    #[cfg(target_os = "macos")]
    let attributes = {
        let mut attributes = attributes;
        attributes.push((b"ACL".to_vec(), access_control_list(file)?));
        attributes
    };
    Some(attributes)
}

/// Returns a file's ACL as text, empty if it has none. On macOS it isn't among the extended attributes.
#[cfg(target_os = "macos")]
fn access_control_list(file: &File) -> Option<Vec<u8>> {
    use core::ffi::{CStr, c_char, c_int, c_void};
    unsafe extern "C" {
        fn acl_get_fd(fd: c_int) -> *mut c_void;
        fn acl_to_text(acl: *mut c_void, length: *mut isize) -> *mut c_char;
        fn acl_free(object: *mut c_void) -> c_int;
    }
    // SAFETY: `file` is open.
    let acl = unsafe { acl_get_fd(file.handle().native()) };
    if acl.is_null() {
        // The last two: a file system without ACLs.
        return [libc::ENOENT, libc::ENOTSUP, libc::EOPNOTSUPP]
            .contains(&crate::last_errno())
            .then(Vec::new);
    }
    // SAFETY: `acl` is an ACL. The length may be null.
    let text = unsafe { acl_to_text(acl, core::ptr::null_mut()) };
    // SAFETY: a text that isn't null ends with a NUL.
    let copy = (!text.is_null()).then(|| unsafe { CStr::from_ptr(text) }.to_bytes().to_vec());
    for object in [text.cast::<c_void>(), acl] {
        if !object.is_null() {
            // SAFETY: the two calls above allocated it, and nothing uses it anymore.
            unsafe { acl_free(object) };
        }
    }
    copy
}

/// Opens the regular file at `path` for reading and writing.
fn open_regular_file(path: &[u8]) -> Maybe<File> {
    let file = File::openat(Fd::cwd(), path, O::RDWR | O::CLOEXEC | O::NOFOLLOW, 0)?;
    if crate::kind_from_mode(file.stat()?.st_mode as _) != FileKind::File {
        return Err(Error::from_code(E::EINVAL, Tag::open));
    }
    Ok(file)
}

/// Writes a temporary file next to `old`, the file at `real`, then renames it over `real`. Returns `false` if nothing
/// changed: `old` has several names, the directory isn't writable, the disk is full, or the new file would have a
/// different owner or lack one of the old file's attributes.
#[cfg(unix)]
fn replace(real: &[u8], text: &[u8], old: &File) -> Maybe<bool> {
    let before = old.stat()?;
    // Renaming over one hard link would detach it from the others.
    if before.st_nlink > 1 {
        return Ok(false);
    }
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
    // Such as the one that hides a file.
    #[cfg(any(target_os = "macos", target_os = "freebsd"))]
    if created.st_flags != before.st_flags {
        return Ok(false);
    }
    // The directory gives a new file its label and default ACL, normally the same ones it gave the old file.
    let kept = attributes(old);
    if kept.is_none() || attributes(file) != kept {
        return Ok(false);
    }
    // Restore the bits that `umask` cleared.
    if created.st_mode as Mode & 0o7777 != mode {
        crate::fchmod(file.handle(), mode)?;
    }
    file.write_all(text)?;
    let temporary = temporary.close();
    crate::renameat(Fd::cwd(), &temporary, Fd::cwd(), &Path::from(real))?;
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

/// Overwrites `file` with `text`. Truncates it to the new length only after all of `text` is written. If the write fails
/// partway (disk full, quota, file size limit), restores the old text.
fn overwrite_in_place(file: &File, text: &[u8]) -> Result<(), OverwriteError> {
    let old = file.read_to_end().map_err(OverwriteError::NotOpened)?;
    // Line ends also cover what a shorter text leaves of the old one, until the file is truncated. The process could end
    // before that.
    #[cfg(windows)]
    let covering = {
        let mut covering = text.to_vec();
        covering.resize(text.len().max(old.len()), b'\n');
        covering
    };
    #[cfg(windows)]
    let covering = &covering[..];
    #[cfg(unix)]
    let covering = text;
    let truncate_to = |length: usize| crate::ftruncate(file.handle(), length as i64);
    let (error, bytes_written) = match write_at_start(file, covering) {
        Ok(()) => match truncate_to(text.len()) {
            Ok(()) => return Ok(()),
            Err(error) => (error, covering.len()),
        },
        Err(failed) => failed,
    };
    // Restore only the overwritten bytes. A file size limit also rejects rewriting existing bytes past the limit, and
    // on macOS it rejects truncating to the file's current length if that is past the limit.
    let restored = write_at_start(file, &old[..bytes_written.min(old.len())])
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
/// reader sees partial text, if that preserves everything else about the file. Otherwise overwrites it in place. On
/// Windows it always does: a new file doesn't have the owner, ACL, attributes and alternate streams of the old one.
pub fn overwrite(real: &[u8], text: &[u8]) -> Result<(), OverwriteError> {
    // If you can't write a file, you shouldn't be able to replace it either.
    let file = open_regular_file(real).map_err(OverwriteError::NotOpened)?;
    #[cfg(unix)]
    if replace(real, text, &file).unwrap_or(false) {
        return Ok(());
    }
    overwrite_in_place(&file, text)
}

impl File {
    /// [`File::write_file`] for a file whose old text must not be lost: if the disk is full before all of `text` is
    /// written, the file keeps what it had. Symlinks and hard links to it stay.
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
