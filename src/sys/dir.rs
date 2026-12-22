//! `bun.sys.Dir` — directory handle + helpers.
//!
//! Owns the descriptor; closes it on Drop (even 0-2 on POSIX, but not the
//! `AT_FDCWD` sentinel). Use [`Dir::into_raw`] to hand the fd off,
//! [`Dir::borrow`] for a non-owning `&Dir` view of someone else's fd.

use super::*;
use bun_core::ZBox;
use bun_paths::Path;

/// How often and how long to wait for other programs that create files in a directory while it is deleted.
/// `maxRetries` and `retryDelay` of `fs.rm()`.
#[derive(Clone, Copy)]
pub struct DeleteRetries {
    pub max: u32,
    /// In milliseconds, and longer by as much with each retry.
    pub delay: u32,
}

/// 2.1 seconds in total.
const DELETE_TREE_RETRIES: DeleteRetries = DeleteRetries { max: 20, delay: 10 };

/// The attempts to empty one directory.
#[derive(Default)]
pub struct DeleteAttempts {
    pub deleted: usize,
    deleted_before: Option<usize>,
    retries: u32,
}

impl DeleteAttempts {
    /// For a directory that is not empty after its entries were deleted: other programs can create files in it, and a file system can
    /// keep listing an entry that it does not find. It is worth another attempt as long as each one finds less to delete.
    /// Returns false when there is none left.
    pub fn start_next(&mut self, retries: DeleteRetries) -> bool {
        let deleted = core::mem::take(&mut self.deleted);
        if self.deleted_before.is_none_or(|before| deleted < before) {
            self.deleted_before = Some(deleted);
            return true;
        }
        if self.retries == retries.max {
            return false;
        }
        self.retries += 1;
        self.deleted_before = None;
        let delay = u64::from(self.retries) * u64::from(retries.delay);
        std::thread::sleep(core::time::Duration::from_millis(delay));
        true
    }
}

/// Gives out the entries of a directory that is emptied while it is listed.
pub struct ReadAhead {
    ends_at_directory: bool,
    has_more: bool,
    /// How often the iterator was asked for more than it had.
    buffers: u32,
    /// The entries after `DIRECT_BUFFERS`, read before any of them is deleted: a listing has no end while files are created faster than
    /// deleted. For each one whether it is a directory, the length of its name with the NUL, and the name.
    entries: Vec<u8>,
    position: usize,
}

impl ReadAhead {
    /// 128 KB of a listing, about 4,000 files. Most directories end before that, and none of their names is kept.
    const DIRECT_BUFFERS: u32 = 16;

    /// `ends_at_directory` is for a caller that lists everything again after the first directory.
    pub const fn new(ends_at_directory: bool) -> Self {
        Self {
            ends_at_directory,
            has_more: true,
            buffers: 0,
            entries: Vec::new(),
            position: 0,
        }
    }

    /// The next name, and whether it is listed as a directory.
    #[inline]
    pub fn next<'a>(
        &'a mut self,
        iterator: &'a mut dir_iterator::WrappedIterator,
    ) -> Maybe<Option<(&'a ZStr, bool)>> {
        if self.position == self.entries.len() && self.has_more {
            let needs_more = !iterator.has_buffered();
            if !needs_more || self.buffers < Self::DIRECT_BUFFERS {
                self.buffers += u32::from(needs_more);
                let entry = Self::next_of(iterator)?;
                return Ok(entry.map(|(name, kind)| (name, kind == EntryKind::Directory)));
            }
            self.read(iterator)?;
        }
        let entries = &self.entries[self.position..];
        let Some((&[is_directory, low, high], name)) = entries.split_first_chunk() else {
            return Ok(None);
        };
        let length = usize::from(u16::from_le_bytes([low, high]));
        self.position += 3 + length;
        let name = ZStr::from_slice_with_nul(&name[..length]);
        Ok(Some((name, is_directory != 0)))
    }

    fn read(&mut self, iterator: &mut dir_iterator::WrappedIterator) -> Maybe<()> {
        self.entries.clear();
        self.position = 0;
        self.has_more = false;
        while let Some((name, kind)) = Self::next_of(iterator)? {
            let name = name.as_bytes_with_nul();
            let is_directory = kind == EntryKind::Directory;
            let [low, high] = (name.len() as u16).to_le_bytes();
            let header = [u8::from(is_directory), low, high];
            self.entries.extend_from_slice(&header);
            self.entries.extend_from_slice(name);
            if is_directory && self.ends_at_directory {
                self.has_more = true;
                break;
            }
        }
        Ok(())
    }

    #[inline(always)]
    fn next_of(iterator: &mut dir_iterator::WrappedIterator) -> Maybe<Option<(&ZStr, EntryKind)>> {
        match iterator.next() {
            Ok(Some(entry)) => Ok(Some((entry.name.as_zstr(), entry.kind()))),
            Ok(None) => Ok(None),
            Err(err) if err.get_errno() == E::ENOENT => Ok(None),
            Err(err) => Err(err),
        }
    }
}

#[repr(transparent)]
pub struct Dir {
    pub fd: Fd,
}

impl Drop for Dir {
    #[inline(never)]
    fn drop(&mut self) {
        if self.fd != Fd::cwd() {
            let _ = close(self.fd);
        }
    }
}

/// Options for `Dir::make_open_path`.
#[derive(Clone, Copy, Default)]
pub struct OpenDirOptions {
    pub iterate: bool,
    pub no_follow: bool,
}

impl Dir {
    #[inline]
    pub fn from_fd(fd: Fd) -> Self {
        Self { fd }
    }
    #[inline]
    pub fn fd(&self) -> Fd {
        self.fd
    }
    /// Wraps the `Fd::cwd()` sentinel, which `Drop` skips.
    #[inline]
    pub fn cwd() -> Self {
        Self { fd: Fd::cwd() }
    }
    /// Open `path` relative to cwd. `O_DIRECTORY | O_RDONLY | O_CLOEXEC`.
    #[inline]
    pub fn open(path: &[u8]) -> Maybe<Self> {
        open_dir_at(Fd::cwd(), path).map(Self::from_fd)
    }
    /// Open `sub_path` relative to this dir.
    #[inline]
    pub fn open_at(&self, sub_path: &[u8]) -> Maybe<Self> {
        open_dir_at(self.fd, sub_path).map(Self::from_fd)
    }
    /// Open `sub_path` relative to this dir with explicit flags. `O_DIRECTORY`
    /// is always added.
    #[inline]
    pub fn open_at_with(&self, sub_path: &[u8], flags: i32) -> Maybe<Self> {
        openat_a(self.fd, sub_path, flags | O::DIRECTORY, 0).map(Self::from_fd)
    }
    /// Open `sub_path` relative to this dir as a [`File`].
    #[inline]
    pub fn open_file(&self, sub_path: &[u8], flags: i32, mode: Mode) -> Maybe<File> {
        File::openat(self.fd, sub_path, flags, mode)
    }
    /// Resolve this dir's absolute path via `/proc/self/fd` (Linux),
    /// `F_GETPATH` (macOS), or `GetFinalPathNameByHandle` (Windows).
    #[inline]
    pub fn get_fd_path<'b>(&self, buf: &'b mut bun_paths::PathBuffer) -> Maybe<&'b mut [u8]> {
        get_fd_path(self.fd, buf)
    }
    /// Disarm the drop guard and return the raw [`Fd`]. The caller takes over
    /// the descriptor's lifecycle.
    #[inline]
    pub fn into_raw(self) -> Fd {
        core::mem::ManuallyDrop::new(self).fd
    }
    /// Non-owning `&Dir` view of an [`Fd`]. Mirrors `Path::new(&OsStr)`.
    #[inline]
    pub fn borrow(fd: &Fd) -> &Dir {
        // SAFETY: `Dir` is `#[repr(transparent)]` over `Fd`.
        unsafe { &*(core::ptr::from_ref(fd).cast::<Dir>()) }
    }

    /// `mkdir -p` relative to this dir.
    #[inline]
    pub fn make_path(&self, sub_path: &[u8]) -> Maybe<()> {
        mkdir_recursive_at(self.fd, sub_path)
    }
    /// Try opening the directory first; on ENOENT, `make_path`
    /// then open it.
    pub fn make_open_path(&self, sub_path: &[u8], _opts: OpenDirOptions) -> Maybe<Dir> {
        match open_dir_at(self.fd, sub_path) {
            Ok(fd) => Ok(Dir::from_fd(fd)),
            Err(e) if e.get_errno() == E::ENOENT => {
                mkdir_recursive_at(self.fd, sub_path)?;
                open_dir_at(self.fd, sub_path).map(Dir::from_fd)
            }
            Err(e) => Err(e),
        }
    }
    /// Deletes everything inside this directory through its open handle, never through its path.
    /// Continues past an entry that cannot be deleted, and returns the first error.
    pub fn delete_children(&self) -> Maybe<()> {
        // On POSIX, a listing resumes where the last one through this handle stopped, so rewind.
        // On Windows, every listing starts from the beginning.
        #[cfg(not(windows))]
        set_file_offset(self.fd, 0)?;
        let mut names: Vec<Vec<u8>> = Vec::new();
        let mut entries = dir_iterator::iterate(self.fd);
        while let Some(entry) = entries.next()? {
            names.push(entry.name.slice_u8().to_vec());
        }
        let mut result = Ok(());
        for name in &names {
            let deleted = self.delete_tree(name);
            result = result.and(deleted);
        }
        result
    }
    /// Recursive `rm -rf`
    /// (stack-based depth-first walk). Fails with `ENOTEMPTY` if other programs don't stop creating files in a directory.
    pub fn delete_tree(&self, sub_path: &[u8]) -> Maybe<()> {
        // `delete_tree_open_initial_subpath` — try unlinking as a file first; if
        // that yields IsDir/EPERM, open it as an iterable directory.
        let sub_path = ZBox::from_bytes(sub_path);
        let initial = match self.delete_tree_open_initial_subpath(&sub_path)? {
            Some(d) => d,
            None => return Ok(()),
        };

        struct StackItem {
            name: ZBox,
            parent_dir: Fd,
            iter: dir_iterator::WrappedIterator,
            read_ahead: ReadAhead,
            dir: Dir,
            attempts: DeleteAttempts,
        }
        impl StackItem {
            fn new(name: ZBox, parent_dir: Fd, dir: Dir, attempts: DeleteAttempts) -> Self {
                Self {
                    name,
                    parent_dir,
                    iter: dir_iterator::iterate(dir.fd),
                    read_ahead: ReadAhead::new(false),
                    dir,
                    attempts,
                }
            }
        }
        let mut stack = Vec::<StackItem>::with_capacity(16);
        stack.push(StackItem::new(
            sub_path,
            self.fd,
            initial,
            DeleteAttempts::default(),
        ));

        'process_stack: while let Some(top) = stack.last_mut() {
            let dir = top.dir.fd;
            while let Some((entry_name, mut treat_as_dir)) = top.read_ahead.next(&mut top.iter)? {
                // Set on EPERM, returned on ENOTDIR: the entry is a file that cannot be deleted.
                let mut unlink_err: Option<Error> = None;
                'handle_entry: loop {
                    if treat_as_dir {
                        let new_dir = match openat(
                            dir,
                            entry_name,
                            O::DIRECTORY | O::RDONLY | O::CLOEXEC | O::NOFOLLOW,
                            0,
                        ) {
                            Ok(fd) => Dir::from_fd(fd),
                            Err(e) => match e.get_errno() {
                                E::ENOTDIR => match unlink_err.take() {
                                    Some(unlink_err) => return Err(unlink_err),
                                    None => {
                                        treat_as_dir = false;
                                        continue 'handle_entry;
                                    }
                                },
                                // That's fine, we were trying to remove this directory anyway.
                                E::ENOENT => break 'handle_entry,
                                _ => return Err(e),
                            },
                        };
                        let name = entry_name.to_zbox();
                        // The `Vec` grows as needed, so no fixed-depth limit.
                        stack.push(StackItem::new(
                            name,
                            dir,
                            new_dir,
                            DeleteAttempts::default(),
                        ));
                        continue 'process_stack;
                    } else {
                        match unlinkat(dir, entry_name) {
                            Ok(()) => {
                                top.attempts.deleted += 1;
                                break 'handle_entry;
                            }
                            Err(e) => match e.get_errno() {
                                E::ENOENT => break 'handle_entry,
                                // EISDIR (Linux) / EPERM (POSIX rmdir-required)
                                E::EISDIR => {
                                    treat_as_dir = true;
                                    continue 'handle_entry;
                                }
                                E::EPERM => {
                                    unlink_err = Some(e);
                                    treat_as_dir = true;
                                    continue 'handle_entry;
                                }
                                _ => return Err(e),
                            },
                        }
                    }
                }
            }

            // Reached the end of the directory entries — exhausted; remove the
            // directory itself. On Windows we must close before removing.
            let parent_dir = top.parent_dir;
            let name = core::mem::take(&mut top.name);
            let mut attempts = core::mem::take(&mut top.attempts);
            stack.truncate(stack.len() - 1);

            let mut need_to_retry = false;
            match rmdirat(parent_dir, &name) {
                Ok(()) => {
                    if let Some(parent) = stack.last_mut() {
                        parent.attempts.deleted += 1;
                    }
                }
                Err(e) => match e.get_errno() {
                    E::ENOENT => {}
                    E::ENOTEMPTY if attempts.start_next(DELETE_TREE_RETRIES) => {
                        need_to_retry = true;
                    }
                    _ => return Err(e),
                },
            }

            if need_to_retry {
                // Since we closed the handle, we need to re-open the dir and list it again.
                let new_dir = match openat(
                    parent_dir,
                    &name,
                    O::DIRECTORY | O::RDONLY | O::CLOEXEC | O::NOFOLLOW,
                    0,
                ) {
                    Ok(fd) => Dir::from_fd(fd),
                    Err(e) => match e.get_errno() {
                        E::ENOTDIR => {
                            // Racing fs: it became a file; unlink it.
                            match unlinkat(parent_dir, &name) {
                                Ok(()) => continue 'process_stack,
                                Err(e2) => match e2.get_errno() {
                                    E::ENOENT => continue 'process_stack,
                                    _ => return Err(e2),
                                },
                            }
                        }
                        E::ENOENT => continue 'process_stack,
                        _ => return Err(e),
                    },
                };
                stack.push(StackItem::new(name, parent_dir, new_dir, attempts));
                continue 'process_stack;
            }
        }
        Ok(())
    }

    /// Try removing
    /// `sub_path` as a file; on `EISDIR`/`EPERM` open it as an iterable
    /// directory and return it. Returns `None` when removal succeeded or
    /// the path doesn't exist.
    fn delete_tree_open_initial_subpath(&self, sub_path: &ZStr) -> Maybe<Option<Dir>> {
        let mut unlink_err: Option<Error> = None;
        loop {
            match unlinkat(self.fd, sub_path) {
                Ok(()) => return Ok(None),
                Err(e) => match e.get_errno() {
                    E::ENOENT => return Ok(None),
                    // Linux: EISDIR. POSIX: EPERM when target is a directory.
                    E::EISDIR => {}
                    // Returned on ENOTDIR: the path is a file that cannot be deleted.
                    E::EPERM => unlink_err = Some(e),
                    _ => return Err(e),
                },
            }
            match openat(
                self.fd,
                sub_path,
                O::DIRECTORY | O::RDONLY | O::CLOEXEC | O::NOFOLLOW,
                0,
            ) {
                Ok(fd) => return Ok(Some(Dir::from_fd(fd))),
                Err(e) => match e.get_errno() {
                    E::ENOENT => return Ok(None),
                    E::ENOTDIR => match unlink_err.take() {
                        Some(unlink_err) => return Err(unlink_err),
                        None => continue,
                    },
                    _ => return Err(e),
                },
            }
        }
    }
}

#[cfg(unix)]
pub const AT_REMOVEDIR: i32 = libc::AT_REMOVEDIR;
#[cfg(windows)]
pub const AT_REMOVEDIR: i32 = 0x200;

/// `rmdirat` — `unlinkat(dir, path, AT_REMOVEDIR)`.
#[inline]
pub fn rmdirat(dirfd: impl AsFd, path: &ZStr) -> Maybe<()> {
    let dirfd = dirfd.as_fd();
    unlinkat_with_flags(dirfd, path, AT_REMOVEDIR)
}

/// File-creation flags — subset used by `create_file_z` callers
/// (e.g. the package-manager repository/directories code).
#[derive(Clone, Copy, Default)]
pub struct CreateFlags {
    pub truncate: bool,
    /// Open for reading as well as writing (defaults to false).
    pub read: bool,
}

impl Dir {
    /// Single-level `mkdirat` (mode 0o755) relative to
    /// this dir. Unlike `make_path`, does NOT create intermediate directories
    /// and surfaces `EEXIST` for callers to branch on.
    pub fn make_dir(&self, sub_path: &[u8]) -> core::result::Result<(), bun_errno::SystemErrno> {
        match mkdirat(self.fd, &Path::from(sub_path), 0o755) {
            Ok(()) => Ok(()),
            Err(e) if e.get_errno() == E::EEXIST => Err(bun_errno::SystemErrno::EEXIST),
            Err(e) => Err(e.into()),
        }
    }

    /// `symlinkat(target, self.fd, link)`. The
    /// `is_directory` flag is a no-op on POSIX;
    /// on Windows callers use `windows::create_junction` instead.
    pub fn sym_link(&self, target: &[u8], link_name: &[u8], _is_directory: bool) -> Maybe<()> {
        let target = Path::from(target);
        let link_name = Path::from(link_name);
        symlinkat(&target, self.fd, &link_name)
    }

    /// Create (or truncate) `sub_path` relative to
    /// this dir and return a `File` handle: `O_CREAT`,
    /// `O_WRONLY` (or `O_RDWR` if `flags.read`), `O_TRUNC` if `flags.truncate`.
    pub fn create_file_z(&self, sub_path: &ZStr, flags: CreateFlags) -> Maybe<File> {
        let mut o = O::CREAT | O::CLOEXEC;
        o |= if flags.read { O::RDWR } else { O::WRONLY };
        if flags.truncate {
            o |= O::TRUNC;
        }
        let fd = openat(self.fd, sub_path, o, 0o666)?;
        Ok(File::from_fd(fd))
    }

    /// `unlinkat(self.fd, sub_path, 0)`.
    #[inline]
    pub fn delete_file_z(&self, sub_path: &ZStr) -> Maybe<()> {
        unlinkat(self.fd, sub_path)
    }

    /// Open `sub_path` as an iterable, no-follow `Dir` handle with sub-path
    /// access.
    ///
    /// On POSIX, `iterate` is advisory and `no_follow` adds `O_NOFOLLOW` (the handle is
    /// opened with `O_DIRECTORY | O_RDONLY | O_CLOEXEC` regardless). On Windows
    /// the flags select the access mask: `iterate` adds `FILE_LIST_DIRECTORY`,
    /// and the handle is opened **without** `read_only` so the caller may
    /// create/rename children — unlike the read-only `open_dir_*` iteration
    /// helpers.
    #[inline]
    pub fn open_dir(&self, sub_path: &[u8], opts: OpenDirOptions) -> Maybe<Dir> {
        #[cfg(windows)]
        {
            return open_dir_at_windows_a(
                self.fd,
                sub_path,
                WindowsOpenDirOptions {
                    iterable: opts.iterate,
                    no_follow: opts.no_follow,
                    ..Default::default()
                },
            )
            .map(Dir::from_fd)
            .map_err(Into::into);
        }
        #[cfg(not(windows))]
        {
            let no_follow = if opts.no_follow { O::NOFOLLOW } else { 0 };
            openat_a(
                self.fd,
                sub_path,
                O::DIRECTORY | O::CLOEXEC | O::RDONLY | no_follow,
                0,
            )
            .map(Dir::from_fd)
        }
    }
}

// `Fd` parity: `Fd::cwd().make_open_path(..)` / `.make_path(..)` are used by
// `bun_install` and `bun_bundler` directly on `Fd`. Extension trait so we
// don't fight with `bun_core`'s inherent impl.
pub trait FdDirExt: Copy {
    fn make_path(self, sub_path: &[u8]) -> Maybe<()>;
    fn make_open_path(self, sub_path: &[u8]) -> Maybe<Dir>;
    fn from_std_dir(dir: &Dir) -> Self;
}
impl FdDirExt for Fd {
    #[inline]
    fn make_path(self, sub_path: &[u8]) -> Maybe<()> {
        mkdir_recursive_at(self, sub_path)
    }
    #[inline]
    fn make_open_path(self, sub_path: &[u8]) -> Maybe<Dir> {
        Dir::borrow(&self).make_open_path(sub_path, OpenDirOptions::default())
    }
    #[inline]
    fn from_std_dir(dir: &Dir) -> Fd {
        dir.fd
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file::tests::FD_TEST_LOCK;

    fn open_cwd() -> Dir {
        Dir::open(b".").unwrap()
    }

    #[test]
    fn drop_closes_fd() {
        let _g = FD_TEST_LOCK.lock();
        let raw = {
            let dir = open_cwd();
            dir.fd()
        };
        assert!(fstat(raw).is_err());
    }

    #[test]
    fn into_raw_disarms_drop() {
        let _g = FD_TEST_LOCK.lock();
        let dir = open_cwd();
        let raw = dir.into_raw();
        // `dir` has been forgotten; the fd is still open.
        assert!(fstat(raw).is_ok());
        let _ = close(raw);
    }

    #[test]
    fn borrow_does_not_close() {
        let _g = FD_TEST_LOCK.lock();
        let dir = open_cwd();
        let raw = dir.fd();
        {
            let view = Dir::borrow(&raw);
            let _ = view;
        }
        // The borrow dropped, but the fd is still open.
        assert!(fstat(raw).is_ok());
    }

    #[test]
    fn dropping_cwd_sentinel_is_safe() {
        let _g = FD_TEST_LOCK.lock();
        // `Dir::cwd()` wraps `AT_FDCWD`. Dropping it must be a no-op — it must
        // not close fd 0 (or any other low fd that `AT_FDCWD` could collide
        // with after a wraparound).
        for _ in 0..16 {
            let _ = Dir::cwd();
        }
        // Still able to open files relative to cwd.
        assert!(Dir::cwd().open_at(b".").is_ok());
    }

    #[test]
    #[cfg(unix)]
    fn long_path_is_not_truncated() {
        let path = [&b"/".repeat(bun_paths::MAX_PATH_BYTES), &b"name"[..]].concat();
        let errno = |result: Maybe<()>| result.unwrap_err().get_errno();
        let in_missing = [&b"missing"[..], &path].concat();
        assert_eq!(errno(Dir::cwd().delete_tree(&in_missing)), E::ENAMETOOLONG);
        assert_eq!(
            errno(Dir::cwd().sym_link(b"a", &path, false)),
            E::ENAMETOOLONG
        );
        assert_eq!(Dir::cwd().make_dir(&path), Err(E::ENAMETOOLONG));
    }
}
