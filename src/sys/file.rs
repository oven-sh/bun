//! `bun.sys.File` — high-level file handle.
//!
//! Owns the fd; Drop is [`FdExt::close`]. Use [`File::into_raw`] to hand it off,
//! [`File::borrow`] for a non-owning `&File` view of someone else's fd.
//! All methods preserve OS errno via [`crate::Maybe`].

use super::*;

#[repr(transparent)]
pub struct File {
    pub handle: Fd,
}

#[cfg(windows)]
impl From<std::os::windows::io::OwnedHandle> for File {
    fn from(handle: std::os::windows::io::OwnedHandle) -> Self {
        Self::from_fd(Fd::from_system(handle.into_raw_handle()))
    }
}

impl Drop for File {
    #[inline(never)]
    fn drop(&mut self) {
        self.handle.close();
    }
}

/// A [`File`], or a descriptor that someone else closes.
pub enum MaybeOwnedFile {
    Owned(File),
    Borrowed(Fd),
}

impl MaybeOwnedFile {
    pub const INVALID: Self = Self::Borrowed(Fd::INVALID);

    pub fn is_owned(&self) -> bool {
        matches!(self, Self::Owned(_))
    }
}

impl Default for MaybeOwnedFile {
    fn default() -> Self {
        Self::INVALID
    }
}

impl From<File> for MaybeOwnedFile {
    fn from(file: File) -> Self {
        Self::Owned(file)
    }
}

impl core::ops::Deref for MaybeOwnedFile {
    type Target = File;
    fn deref(&self) -> &File {
        match self {
            Self::Owned(file) => file,
            Self::Borrowed(fd) => File::borrow(fd),
        }
    }
}

/// `{ bytes, err? }` pair so callers can recover the partially-read
/// buffer even on error.
#[derive(Default)]
pub struct ReadToEndResult {
    pub bytes: Vec<u8>,
    pub err: Option<Error>,
}

// `File` high-level helpers — wrap the syscall surface above.
impl File {
    // ── construction / identity ──────────────────────────────────────────
    /// Take ownership of an open fd.
    #[inline]
    pub fn from_fd(fd: Fd) -> Self {
        Self { handle: fd }
    }
    /// The underlying [`Fd`]. Does not affect ownership.
    #[inline]
    pub fn handle(&self) -> Fd {
        self.handle
    }
    /// Alias for [`File::handle`].
    #[inline]
    pub fn fd(&self) -> Fd {
        self.handle
    }
    /// Disarm the drop guard and return the raw [`Fd`]. The caller takes over
    /// the descriptor's lifecycle.
    #[inline]
    pub fn into_raw(self) -> Fd {
        core::mem::ManuallyDrop::new(self).handle
    }
    /// Converts a `HANDLE` to a CRT descriptor, the number that JavaScript uses. `None` if the CRT cannot allocate one.
    pub fn make_crt_owned(self) -> Option<Self> {
        #[cfg(windows)]
        if self.handle.kind() == bun_core::FdKind::System {
            let crt_fd = crate::windows::open_osfhandle(self.handle.native());
            return (crt_fd != -1).then(|| {
                self.into_raw();
                Self::from_fd(Fd::from_crt(crt_fd))
            });
        }
        Some(self)
    }
    /// Non-owning `&File` view of an [`Fd`]. Mirrors `Path::new(&OsStr)`.
    #[inline]
    pub fn borrow(fd: &Fd) -> &File {
        // SAFETY: `File` is `#[repr(transparent)]` over `Fd`.
        unsafe { &*(core::ptr::from_ref(fd).cast::<File>()) }
    }

    pub fn open(path: &ZStr, flags: i32, mode: Mode) -> Maybe<Self> {
        open(path, flags, mode).map(Self::from_fd)
    }
    /// `openat` accepting a non-sentinel `&[u8]`; `&ZStr` callers
    /// deref-coerce to `&[u8]`.
    pub fn openat(dir: impl AsFd, path: &[u8], flags: i32, mode: Mode) -> Maybe<Self> {
        let dir = dir.as_fd();
        openat_a(dir, path, flags, mode).map(Self::from_fd)
    }
    /// snake_case alias for [`File::openat`].
    #[inline]
    pub fn open_at(dir: impl AsFd, path: &[u8], flags: i32, mode: Mode) -> Maybe<Self> {
        let dir = dir.as_fd();
        Self::openat(dir, path, flags, mode)
    }
    /// `openat` against cwd, auto-creating parent
    /// directories on the first failure (mkdir -p of `dirname(path)`, then
    /// retry once).
    #[inline]
    pub fn make_open(path: &[u8], flags: i32, mode: Mode) -> Maybe<Self> {
        Self::make_openat(Fd::cwd(), path, flags, mode)
    }
    /// `openat`; on failure, recursively create `dirname(path)` (errors from
    /// the mkdir are swallowed) then retry the open once. If `path` has no
    /// dirname, the original error is returned.
    pub(crate) fn make_openat(dir: impl AsFd, path: &[u8], flags: i32, mode: Mode) -> Maybe<Self> {
        let dir = dir.as_fd();
        match openat_a(dir, path, flags, mode) {
            Ok(fd) => Ok(Self::from_fd(fd)),
            Err(err) => {
                if let Some(dir_path) = bun_paths::dirname(path) {
                    let _ = mkdir_recursive_at(dir, dir_path);
                    return openat_a(dir, path, flags, mode).map(Self::from_fd);
                }
                Err(err)
            }
        }
    }
    /// Create a file at `path` relative to `dir`, optionally truncating.
    pub fn create(dir: impl AsFd, path: &[u8], truncate: bool) -> Maybe<Self> {
        let dir = dir.as_fd();
        let flags = O::WRONLY | O::CREAT | O::CLOEXEC | if truncate { O::TRUNC } else { 0 };
        openat_a(dir, path, flags, 0o666).map(Self::from_fd)
    }
    /// Windows wide-path variant of [`File::create`] (truncating, write-only).
    #[cfg(windows)]
    pub fn create_w(dir: impl AsFd, path: &[u16]) -> Maybe<Self> {
        let dir = dir.as_fd();
        let flags = O::WRONLY | O::CREAT | O::CLOEXEC | O::TRUNC;
        openat_windows(dir, path, flags, 0o666).map(Self::from_fd)
    }
    /// `openat` accepting
    /// the platform-native NUL-terminated path type (`ZStr` POSIX / `WStr`
    /// Windows). Returns a `File` wrapper around the opened fd.
    #[inline]
    pub fn openat_os_path(
        dir: impl AsFd,
        path: &bun_paths::OSPathSliceZ,
        flags: i32,
        mode: Mode,
    ) -> Maybe<File> {
        let dir = dir.as_fd();
        openat_os_path(dir, path, flags, mode).map(|fd| File { handle: fd })
    }

    // ── read / write ─────────────────────────────────────────────────────
    pub fn read(&self, buf: &mut [u8]) -> Maybe<usize> {
        read(self.handle, buf)
    }
    pub fn write_all(&self, mut buf: &[u8]) -> Maybe<()> {
        self.write_all_advancing(&mut buf)
    }
    /// `buf` is left with what did not reach the file.
    pub fn write_all_advancing(&self, buf: &mut &[u8]) -> Maybe<()> {
        while !buf.is_empty() {
            let n = write(self.handle, buf)?;
            if n == 0 {
                return Ok(());
            }
            *buf = &buf[n..];
        }
        Ok(())
    }
    /// Loop `read()` into a **fixed** caller-owned slice until EOF or full.
    /// Returns total bytes read.
    pub fn read_all(&self, buf: &mut [u8]) -> Maybe<usize> {
        self.read_all_buf(BorrowedBuf::from(buf).unfilled())
    }
    pub fn read_all_buf(&self, mut cursor: BorrowedCursor<'_, u8>) -> Maybe<usize> {
        let start = cursor.written();
        while cursor.capacity() != 0 && read_buf(self.handle, cursor.reborrow())? != 0 {}
        Ok(cursor.written() - start)
    }
    /// Growable-`Vec` variant (was previously misnamed `read_all`). Kept for
    /// callers that want cursor-relative streaming into an existing `Vec`.
    pub fn read_to_end_into(&self, buf: &mut Vec<u8>) -> Maybe<usize> {
        read_fill_vec(buf, 8192, |dst, _| read_buf(self.handle, dst))
    }
    pub fn read_to_end(&self) -> Maybe<Vec<u8>> {
        let mut v = Vec::new();
        // fstat-presized, pread-from-0; not a cursor read.
        self.read_to_end_with_array_list(&mut v, SizeHint::UnknownSize)?;
        Ok(v)
    }
    /// Like [`File::read_to_end`] but
    /// reserves only 64 bytes initially instead of fstat-presizing; for files
    /// callers expect to be tiny (`.bun-tag`, lockfile markers, etc.).
    pub fn read_to_end_small(&self) -> Maybe<Vec<u8>> {
        let mut v = Vec::new();
        self.read_to_end_with_array_list(&mut v, SizeHint::ProbablySmall)?;
        Ok(v)
    }
    /// `File.readToEndWithArrayList(buf, hint)` — like `read_all` but takes a
    /// `SizeHint` so callers can pre-reserve. Returns total bytes appended.
    /// `ProbablySmall` reserves 64; `UnknownSize` fstats and reserves
    /// `size+16`.
    pub fn read_to_end_with_array_list(&self, list: &mut Vec<u8>, hint: SizeHint) -> Maybe<usize> {
        match hint {
            SizeHint::ProbablySmall => {
                if list.try_reserve(64).is_err() {
                    return Err(Error::oom());
                }
            }
            SizeHint::UnknownSize => {
                // `st_size` is only a hint (sparse files, racing writers, /proc):
                // reserve fallibly so an absurd size surfaces as ENOMEM to the
                // caller instead of aborting the process in `handle_alloc_error`.
                let want = self
                    .get_end_pos()?
                    .saturating_add(16)
                    .saturating_sub(list.len());
                if list.try_reserve_exact(want).is_err() {
                    return Err(Error::oom());
                }
            }
        }
        read_fill_vec(list, 16, |dst, off| {
            #[cfg(unix)]
            {
                pread_buf(self.handle, dst, off)
            }
            #[cfg(not(unix))]
            {
                let _ = off;
                read_buf(self.handle, dst)
            }
        })
    }
    pub fn pwrite_all(&self, mut buf: &[u8], mut off: i64) -> Maybe<()> {
        while !buf.is_empty() {
            let n = pwrite_no_restore(self.handle, buf, off)?;
            if n == 0 {
                return Ok(());
            }
            buf = &buf[n..];
            off += n as i64;
        }
        Ok(())
    }
    /// Loop `pread()` from `offset` until `buf` is
    /// full or EOF. Returns total bytes read (may be `< buf.len()` on EOF).
    pub fn pread_all(&self, buf: &mut [u8], offset: u64) -> Maybe<usize> {
        self.pread_all_buf(BorrowedBuf::from(buf).unfilled(), offset)
    }
    pub fn pread_all_buf(&self, mut cursor: BorrowedCursor<'_, u8>, offset: u64) -> Maybe<usize> {
        let start = cursor.written();
        while cursor.capacity() != 0 {
            let at = offset as i64 + (cursor.written() - start) as i64;
            if pread_no_restore_buf(self.handle, cursor.reborrow(), at)? == 0 {
                break;
            }
        }
        Ok(cursor.written() - start)
    }

    // ── seek / stat / kind ───────────────────────────────────────────────
    /// `lseek(SEEK_SET)`.
    #[inline]
    pub fn seek_to(&self, offset: u64) -> Maybe<()> {
        set_file_offset(self.handle, offset)
    }
    /// Current file position via `lseek(0, SEEK_CUR)`.
    /// On Windows this routes through `SetFilePointerEx(.., FILE_CURRENT)` (whence
    /// values match: `SEEK_CUR == FILE_CURRENT == 1`).
    #[inline]
    pub fn get_pos(&self) -> Maybe<u64> {
        lseek(self.handle, 0, libc::SEEK_CUR).map(|p| p as u64)
    }
    /// The file's size in bytes.
    pub fn get_end_pos(&self) -> Maybe<usize> {
        get_file_size(self.handle).map(|n| n as usize)
    }
    pub fn stat(&self) -> Maybe<Stat> {
        fstat(self.handle)
    }
    /// Be careful about using this on Linux or macOS — calls `fstat()`
    /// internally there. On Windows it routes through `GetFileType`.
    pub fn kind(&self) -> Maybe<FileKind> {
        #[cfg(windows)]
        {
            let rt = windows::GetFileType(self.handle.native());
            if rt == windows::FILE_TYPE_UNKNOWN {
                let err = windows::Win32Error::get();
                if err != windows::Win32Error::SUCCESS {
                    return Err(Error::from_win32(err, Tag::fstat));
                }
            }
            Ok(match rt {
                windows::FILE_TYPE_CHAR => FileKind::CharacterDevice,
                windows::FILE_TYPE_REMOTE | windows::FILE_TYPE_DISK => FileKind::File,
                windows::FILE_TYPE_PIPE => FileKind::NamedPipe,
                windows::FILE_TYPE_UNKNOWN => FileKind::Unknown,
                _ => FileKind::File,
            })
        }
        #[cfg(not(windows))]
        {
            let st = self.stat()?;
            // An unrecognized `st_mode & IFMT` falls back to `File`, not
            // `Unknown`. `kind_from_mode` returns `Unknown` for that case, so
            // post-process here.
            let k = kind_from_mode(st.st_mode as Mode);
            Ok(if matches!(k, FileKind::Unknown) {
                FileKind::File
            } else {
                k
            })
        }
    }
    /// `bun.sys.File.getPath` — `getFdPath(self.handle, buf)`.
    #[inline]
    pub fn get_path<'a>(&self, buf: &'a mut bun_paths::PathBuffer) -> Maybe<&'a [u8]> {
        get_fd_path(self.handle, buf).map(|s| &*s)
    }

    // ── one-shot path helpers (open + io + close) ───────────────────────
    /// Open + read + close. Accepts `&[u8]`; `&ZStr` callers deref-coerce.
    pub fn read_from(dir: impl AsFd, path: &[u8]) -> Maybe<Vec<u8>> {
        let dir = dir.as_fd();
        let f = Self::openat(dir, path, O::RDONLY, 0)?;
        // `Drop` closes the fd on all paths (no leak on read failure).
        f.read_to_end()
    }
    /// The first bytes of the file, at most as many as `buffer` holds.
    pub fn read_start<'a>(dir: impl AsFd, path: &[u8], buffer: &'a mut [u8]) -> Maybe<&'a [u8]> {
        // Without `O_NONBLOCK`, opening a named pipe waits for a writer.
        let file = Self::openat(dir.as_fd(), path, O::RDONLY | O::NONBLOCK, 0)?;
        let length = file.read_all(buffer)?;
        Ok(&buffer[..length])
    }
    /// Normalize a
    /// user-provided relative path against the resolver's cached
    /// `top_level_dir` (NOT a fresh `getcwd()`), then `readFrom`.
    ///
    /// The cached `top_level_dir` lives in `bun_resolver::fs` (T5), which
    /// `bun_sys` (T1) must not depend on, so callers pass it explicitly.
    pub fn read_from_user_input(
        dir: impl AsFd,
        top_level_dir: &[u8],
        input_path: &[u8],
    ) -> Maybe<Vec<u8>> {
        let dir = dir.as_fd();
        let mut path = bun_paths::Path::resolve(&[top_level_dir, input_path]);
        path.copy_trailing_sep_from(input_path);
        Self::read_from(dir, &path)
    }
    /// `bun.sys.File.writeFile` — open + write + close.
    pub fn write_file(dir: impl AsFd, path: &ZStr, data: &[u8]) -> Maybe<()> {
        let dir = dir.as_fd();
        // `Drop` closes the fd on all paths.
        let f = Self::openat(dir, path, O::WRONLY | O::CREAT | O::TRUNC, 0o664)?;
        f.write_all(data)
    }
    /// [`File::write_file`] by way of [`File::overwrite`].
    pub fn overwrite_file(dir: impl AsFd, path: &ZStr, data: &[u8]) -> Maybe<()> {
        let file = Self::openat(dir.as_fd(), path, O::RDWR | O::CREAT, 0o664)?;
        file.overwrite(&file.read_to_end()?, data)
    }
    /// Replaces `old`, the text of the file. If that fails (full disk, quota, file size limit), it
    /// tries to put `old` back.
    pub fn overwrite(&self, old: &[u8], data: &[u8]) -> Maybe<()> {
        let mut written = 0;
        let result = loop {
            if written == data.len() {
                if written >= old.len() {
                    return Ok(());
                }
                break ftruncate(self.handle, written as i64);
            }
            match pwrite(self.handle, &data[written..], written as i64) {
                Ok(0) => break Err(Error::from_code(E::EIO, Tag::write)),
                Ok(count) => written += count,
                Err(err) => break Err(err),
            }
        };
        if result.is_err() {
            // A file size limit also refuses to rewrite the old bytes that are past it.
            let _ = self.pwrite_all(&old[..written.min(old.len())], 0);
            if written > old.len() {
                let _ = ftruncate(self.handle, old.len() as i64);
            }
        }
        result
    }
    /// Like [`File::write_file`] but takes the platform-native path type so Windows
    /// callers can pass a `&WStr` without round-tripping through UTF-8.
    #[cfg(windows)]
    pub fn write_file_os_path(
        dir: impl AsFd,
        path: &bun_paths::OSPathSliceZ,
        data: &[u8],
    ) -> Maybe<()> {
        let dir = dir.as_fd();
        let file = File::openat_os_path(dir, path, O::WRONLY | O::CREAT | O::TRUNC, 0o664)?;
        file.write_all(data)
    }

    // ── std::io adapters ─────────────────────────────────────────────────
    /// Buffered writer (`std::io::BufWriter`) wrapping this fd.
    pub fn buffered_writer(&self) -> std::io::BufWriter<FileWriter> {
        std::io::BufWriter::new(FileWriter(self.handle))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Serialize fd-touching tests: `cargo test` runs `#[test]` fns as
    /// threads in one process; a sibling test's `open()` between a `Drop`
    /// close and the `fstat` assertion could be allocated the just-closed fd
    /// (POSIX lowest-fd guarantee), making the assertion spuriously fail.
    pub(crate) static FD_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn open_cwd() -> File {
        File::open(bun_core::zstr!("."), O::RDONLY, 0).unwrap()
    }

    #[test]
    fn drop_closes_fd() {
        let _g = FD_TEST_LOCK.lock();
        let raw = {
            let f = open_cwd();
            f.fd()
        };
        assert!(fstat(raw).is_err());
    }

    #[test]
    fn into_raw_disarms_drop() {
        let _g = FD_TEST_LOCK.lock();
        let f = open_cwd();
        let raw = f.into_raw();
        assert!(fstat(raw).is_ok());
        let _ = close(raw);
    }

    #[test]
    fn borrow_does_not_close() {
        let _g = FD_TEST_LOCK.lock();
        let f = open_cwd();
        let raw = f.fd();
        {
            let view = File::borrow(&raw);
            let _ = view;
        }
        assert!(fstat(raw).is_ok());
    }

    #[test]
    fn dropping_stdio_is_safe() {
        let _g = FD_TEST_LOCK.lock();
        drop(File::from_fd(Fd::stdout()));
        assert!(fstat(Fd::stdout()).is_ok());
    }
}
