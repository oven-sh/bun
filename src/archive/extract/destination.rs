//! The directory that an archive is extracted to.

use core::sync::atomic::{AtomicBool, Ordering};

use bun_alloc::AllocError;
#[cfg(unix)]
use bun_core::ZStr;
use bun_core::strings::{self, NormalizationForm};
#[cfg(unix)]
use bun_paths::{MAX_PATH_BYTES, fs::FileSystem};
use bun_paths::{OSPath, OSPathChar, Path};
#[cfg(unix)]
use bun_sys::beneath::{self, Symlinks};
use bun_sys::{Dir, E, Fd, FdDirExt as _, File, Mode, O, S, Stat, Tag, TimeLike};
#[cfg(unix)]
use bun_sys::{Tmpfile, UnlinkOnDrop};

use crate::Failure;
#[cfg(windows)]
use crate::make_path_u16;
#[cfg(unix)]
use crate::{directory_mode, is_symlink_target_safe};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Selected,
    NotSelected,
    /// Whatever else selects it.
    Excluded,
}

/// Decides by the [`destination_of`] an entry.
pub type Filter<'a> = &'a dyn Fn(&[u8]) -> Verdict;

/// A directory goes by its name with or without the slash.
#[optimize(size)]
pub(crate) fn selects(filter: Filter<'_>, destination: &[u8]) -> bool {
    let Some(name) = destination.strip_suffix(b"/") else {
        return filter(destination) == Verdict::Selected;
    };
    let verdicts = [destination, name].map(filter);
    verdicts.contains(&Verdict::Selected) && !verdicts.contains(&Verdict::Excluded)
}

/// A symlink can stand for a directory.
#[optimize(size)]
pub(crate) fn is_excluded(filter: Filter<'_>, path: &[u8], is_file: bool) -> bool {
    let mut as_directory = Path::from(path);
    as_directory.extend_from_slice(b"/");
    filter(path) == Verdict::Excluded || (!is_file && filter(&as_directory) == Verdict::Excluded)
}

/// Whether `filter` selects what the symlink at `path` leads to.
#[cfg(unix)]
#[optimize(size)]
fn selects_target(filter: Filter<'_>, path: &[u8], target: &[u8]) -> bool {
    let mut target = Path::join(&[bun_paths::dirname_or_root(path), target]);
    let len = strings::trim_right(&target, b"/").len();
    target.truncate(len);
    if target.as_bytes() == b"." {
        return filter(b"") == Verdict::Selected;
    }
    let as_file = filter(&target);
    target.extend_from_slice(b"/");
    let verdicts = [as_file, filter(&target)];
    verdicts.contains(&Verdict::Selected) && !verdicts.contains(&Verdict::Excluded)
}

/// Whether there can be a symlink from `path` to `target`.
#[cfg(unix)]
fn may_lead(filter: Option<Filter<'_>>, path: &[u8], target: &[u8]) -> bool {
    filter.is_none_or(|filter| {
        !is_excluded(filter, path, false) && selects_target(filter, path, target)
    })
}

fn with_room(len: usize) -> Result<Vec<u8>, AllocError> {
    let mut path = Vec::new();
    path.try_reserve_exact(len).map_err(|_| AllocError)?;
    Ok(path)
}

/// The same for paths that a file system may take for the same: it can ignore case, and how characters are composed.
#[optimize(size)]
pub fn folded(path: &[u8]) -> Path {
    /// No file system has longer names, and marks take long to put in order.
    const MAX_NAME_LEN: usize = 4 * 255;
    let is_ignored_by_hfs = |c: &char| matches!(c, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{206a}'..='\u{206f}' | '\u{feff}');
    let mut folded = Path::new();
    for name in strings::split(path, b"/") {
        if name.is_ascii() || name.len() > MAX_NAME_LEN {
            folded.extend_from_slice(name);
        } else {
            let name = strings::normalize(name, NormalizationForm::Nfd);
            let chars = name.utf8_chunks().flat_map(|chunk| chunk.valid().chars());
            let chars = chars.filter(|c| !is_ignored_by_hfs(c));
            for c in (chars.flat_map(char::to_lowercase)).flat_map(char::to_uppercase) {
                folded.extend_from_slice(c.encode_utf8(&mut [0; 4]).as_bytes());
            }
        }
        folded.extend_from_slice(b"/");
    }
    folded.truncate(folded.len() - 1);
    folded.as_mut_slice().make_ascii_lowercase();
    folded
}

/// Both slashes separate, and `..` stops at the top. With a `/` between the names, and nowhere else.
pub fn resolved(name: &[u8]) -> Result<Vec<u8>, AllocError> {
    let mut path = with_room(name.len() + 1)?;
    for part in strings::tokenize_any(name, b"/\\") {
        match part {
            b"." => {}
            b".." => path.truncate(strings::last_index_of_char(&path, b'/').unwrap_or(0)),
            part => {
                if !path.is_empty() {
                    path.push(b'/');
                }
                path.extend_from_slice(part);
            }
        }
    }
    Ok(path)
}

/// Of a name like `PROGRA~1`, which NTFS and FAT give to what has a longer one.
fn tilde_of_short_name(name: &[u8]) -> Option<usize> {
    let stem = strings::split(name, b".").next()?;
    let tilde = strings::last_index_of_char(stem, b'~')?;
    let number = &stem[tilde + 1..];
    let is_short = stem.iter().filter(|&&byte| byte & 0xc0 != 0x80).count() <= 8;
    (is_short && !number.is_empty() && number.iter().all(u8::is_ascii_digit)).then_some(tilde)
}

/// With `_` where 7-Zip puts it: NT takes some of these names, but what goes through Win32 does not find them.
fn legal_on_windows(path: &[u8]) -> Result<Vec<u8>, AllocError> {
    let mut legal = with_room(path.len() + strings::count_char(path, b'/') + 2)?;
    for name in strings::tokenize(path, b"/") {
        let (start, kept) = (legal.len(), strings::trim_right(name, b". ").len());
        legal.extend(name.iter().enumerate().map(|(at, &byte)| {
            match at >= kept || byte < 32 || strings::contains_char(b"\"*:<>?|", byte) {
                true => b'_',
                false => byte,
            }
        }));
        if let Some(tilde) = tilde_of_short_name(&legal[start..]) {
            legal[start + tilde] = b'_';
        }
        if bun_paths::portable::names_windows_device(&legal[start..]) {
            legal.insert(start, b'_');
        }
        legal.push(b'/');
    }
    legal.pop();
    Ok(legal)
}

/// To macOS, `a/..namedfork/rsrc` is a part of `a`.
fn make_legal_on_macos(mut path: &mut [u8]) {
    while !path.is_empty() {
        let len = strings::index_of_char_usize(path, b'/').map_or(path.len(), |slash| slash + 1);
        let (name, rest) = path.split_at_mut(len);
        if strings::trim_right(name, b"/").eq_ignore_ascii_case(b"..namedfork") {
            name[0] = b'_';
        }
        path = rest;
    }
}

/// Where an entry is extracted, written with `/`, and with one at the end of a directory. `None` for one to skip.
pub fn destination_of(name: &[u8], is_directory: bool) -> Result<Option<Vec<u8>>, AllocError> {
    let mut path = resolved(name)?;
    if path.is_empty() {
        return Ok(None);
    }
    if cfg!(windows) {
        path = legal_on_windows(&path)?;
    }
    if cfg!(target_os = "macos") {
        make_legal_on_macos(&mut path);
    }
    if is_directory {
        path.push(b'/');
    }
    Ok(Some(path))
}

/// A system call takes a walk through all of them.
const MAX_DEPTH: usize = 256;

/// What DEFLATE can make of an archive of `len` bytes, 258 bytes of 2 bits.
pub(crate) fn most_contents_of(len: u64) -> u64 {
    len.saturating_mul(1032).max(64 * 1024 * 1024)
}

/// On disk. In an archive, it takes 2 bytes of a name.
pub(crate) const DIRECTORY_LEN: u64 = 4096;

pub(crate) fn path_for(destination: &[u8]) -> bun_sys::Result<OSPath> {
    let destination = strings::trim_right(destination, b"/");
    let path = OSPath::from(&*bun_paths::to_native(destination)).check_len();
    (path.ok())
        .filter(|_| strings::count_char(destination, b'/') < MAX_DEPTH)
        .ok_or_else(|| bun_sys::Error::from_code(E::ENAMETOOLONG, Tag::open).with_path(destination))
}

/// Tells files apart, whatever they are called.
pub(crate) type Identity = (u64, u64);

/// Not every file system has a number for every file.
pub(crate) fn identity(stat: &Stat) -> Option<Identity> {
    /// https://github.com/apple-oss-distributions/msdosfs/blob/msdosfs-503.0.1/msdosfs.kextproj/msdosfs.kmodproj/fat.h
    const EMPTY_ON_FAT: u64 = 999_999_999;
    let number = stat.st_ino as u64;
    let is_shared = cfg!(target_os = "macos") && number == EMPTY_ON_FAT;
    (number != 0 && number != u64::MAX && !is_shared).then_some((stat.st_dev as _, number))
}

#[cold]
pub(crate) fn with_path(err: &bun_sys::Error, path: &OSPath) -> bun_sys::Error {
    err.with_path(&Path::from(path))
}

fn time_of(ms: i64) -> TimeLike {
    TimeLike {
        sec: ms.div_euclid(1000),
        nsec: ms.rem_euclid(1000) * 1_000_000,
    }
}

/// With whether a file has taken the place of something, and the time at which all counts as accessed.
pub(crate) struct Destination(Dir, AtomicBool, TimeLike);

impl Destination {
    pub(crate) fn make(root: &[u8]) -> bun_sys::Result<Self> {
        let mut root = Path::from(root);
        root.add_current_drive();
        let made = Fd::cwd().make_path(&root);
        let opened = Dir::open(&root).map_err(|err| match err.get_errno() {
            E::ENOENT => made.err().unwrap_or(err),
            _ => err,
        });
        let now = time_of(bun_core::time::milli_timestamp());
        opened.map(|dir| Self(dir, AtomicBool::new(false), now))
    }

    pub(crate) fn is_empty(&self) -> bool {
        matches!(bun_sys::iterate_dir(self.0.fd()).next(), Ok(None))
    }

    pub(crate) fn has_made_way(&self) -> bool {
        self.1.load(Ordering::Relaxed)
    }

    fn stat(&self, path: &[OSPathChar]) -> bun_sys::Result<Stat> {
        bun_sys::fstatat(&self.0, &Path::from(path))
    }

    /// Not of what has hard links, which has been there before.
    pub(crate) fn has(&self, path: &OSPath) -> bool {
        bun_sys::lstatat(&self.0, &Path::from(path)).is_ok()
    }

    pub(crate) fn identity_of(&self, path: &OSPath) -> Option<Identity> {
        let stat = bun_sys::lstatat(&self.0, &Path::from(path)).ok();
        identity(&stat.filter(|it| it.st_nlink <= 1)?)
    }

    /// If this fails, the file tries again, and gets to tell what is wrong.
    pub(crate) fn make_folder_of(&self, path: &OSPath, made: Made<'_>) {
        if path.dirname().is_some_and(|it| self.stat(it).is_err()) {
            let _ = self.make_parents(path, made);
        }
    }

    /// After the last write. Not every file system takes every time, or any, and some say so with `EIO`.
    pub(crate) fn set_modified(&self, file: Fd, ms: Option<i64>) {
        if let Some(ms) = ms {
            let _ = bun_sys::futimens(file, self.2, time_of(ms));
        }
    }

    /// Once all is in it.
    pub(crate) fn set_modified_of_directory(&self, path: &OSPath, ms: Option<i64>) {
        if ms.is_some()
            && let Ok(directory) = self.open_to_change(path)
        {
            self.set_modified(directory.fd(), ms);
        }
    }

    /// What is in the way is removed, and not written to: it can have other names, be a pipe, or be the archive.
    fn make_way(&self, path: &OSPath) -> bun_sys::Result<()> {
        match self.stat(path) {
            // Also a symlink to one, which another thread can be on its way through.
            Ok(stat) if S::ISDIR(stat.st_mode as _) => {
                Err(bun_sys::Error::from_code(E::EISDIR, Tag::open))
            }
            _ => {
                self.1.store(true, Ordering::Relaxed);
                self.remove_file(path).or_else(|err| match err.get_errno() {
                    E::ENOENT => Ok(()),
                    _ => Err(err),
                })
            }
        }
    }

    pub(crate) fn create_file(&self, path: &OSPath, perm: Option<Mode>) -> bun_sys::Result<File> {
        /// Others can be extracting to the same place.
        const ATTEMPTS: usize = 16;
        let mut created = self.create_new_file(path, perm);
        for attempt in 1..ATTEMPTS {
            let prepared = match created.as_ref().map_err(bun_sys::Error::get_errno) {
                Err(E::EEXIST) => self.make_way(path),
                Err(E::ENOENT) if attempt == 1 => self.make_parents(path, &mut |_| {}),
                _ => break,
            };
            prepared.map_err(|err| with_path(&err, path))?;
            created = self.create_new_file(path, perm);
        }
        (created.map(File::from_fd)).map_err(|err| with_path(&err, path))
    }

    /// Makes `path` another name of what [`file_to_link`](Self::file_to_link) found at `target`, or a copy of it where there can be none.
    #[optimize(size)]
    pub(crate) fn link_file(
        &self,
        target: &OSPath,
        mut found: Found,
        path: &OSPath,
        is_ours: IsOurs<'_>,
        copies_left: &mut u64,
    ) -> Result<Linked, Failure> {
        /// Others can be extracting to the same place.
        const ATTEMPTS: usize = 16;
        let mut linked = self.link(&found, target, path);
        for attempt in 1..ATTEMPTS {
            let prepared = match linked.as_ref().map_err(bun_sys::Error::get_errno) {
                // Removing what is in the way would remove the file.
                Err(E::EEXIST) if self.is_at(&found, target, path) => return Ok(Linked::Name),
                Err(E::EEXIST) => self.make_way(path),
                Err(E::ENOENT) if attempt == 1 => self.make_parents(path, &mut |_| {}),
                Err(E::ENOENT) => match self.file_to_link(target, is_ours) {
                    Ok(Some(again)) => {
                        found = again;
                        Ok(())
                    }
                    Ok(None) => return Ok(Linked::Gone),
                    Err(err) => return Err(Failure::Write(err)),
                },
                _ => break,
            };
            prepared.map_err(|err| Failure::Write(with_path(&err, path)))?;
            linked = self.link(&found, target, path);
        }
        match linked {
            Ok(()) => Ok(Linked::Name),
            Err(err) if can_be_copy(&err) => self.copy_file(target, &found, path, copies_left),
            Err(err) => Err(Failure::Write(with_path(&err, path))),
        }
    }

    /// Whether the file `found` at `target` is what is at `path`. Where files have no numbers, a name that differs only in case is the same file.
    fn is_at(&self, found: &Found, target: &OSPath, path: &OSPath) -> bool {
        match identity(&found.stat) {
            Some(file) => (bun_sys::lstatat(&self.0, &Path::from(path)).ok())
                .is_some_and(|there| identity(&there) == Some(file)),
            None => folded(&Path::from(target)).as_bytes() == folded(&Path::from(path)).as_bytes(),
        }
    }

    /// `copies_left` is in bytes: the archive has not compressed what these take. Holes are not kept.
    fn copy_to(
        &self,
        source: &File,
        len: u64,
        path: &OSPath,
        perm: Option<Mode>,
        copies_left: &mut u64,
    ) -> Result<Linked, Failure> {
        *copies_left = (copies_left.checked_sub(len)).ok_or(Failure::TooManyHardLinks)?;
        let file = self.create_file(path, perm).map_err(Failure::Write)?;
        match bun_sys::copy_file(source.fd(), file.fd()) {
            Ok(()) => Ok(Linked::Copy(file)),
            Err(err) => {
                let _ = self.remove_file(path);
                Err(Failure::Write(with_path(&err, path)))
            }
        }
    }
}

/// What a hard link has become.
pub(crate) enum Linked {
    /// Another name of the file.
    Name,
    /// A file of its own with the same bytes.
    Copy(File),
    /// Nothing: somebody else has taken the file away.
    Gone,
}

/// A regular file that a hard link can be to.
pub(crate) struct Found {
    stat: Stat,
    /// What the name can no longer be taken from: on Linux to link, without access to its bytes, and on Windows to copy.
    #[cfg(any(target_os = "linux", target_os = "android", windows))]
    file: File,
}

/// Whether a copy can stand in for a hard link that failed this way: the file system has none, or no more for this file, or the two are on different ones.
fn can_be_copy(err: &bun_sys::Error) -> bool {
    // On Windows the link goes by full paths, which have more ways to fail than what is open.
    cfg!(windows)
        // `beneath` has another use for `EXDEV`.
        || (err.syscall == Tag::link
            && (matches!(
                err.get_errno(),
                E::EXDEV | E::EACCES | E::EPERM | E::ENOTSUP | E::ENOSYS | E::EMLINK
            ) || err.get_errno() == E::EOPNOTSUPP))
}

/// Whether a file is one that this extraction has written.
pub(crate) type IsOurs<'a> = &'a dyn Fn(&Stat) -> bool;

/// Is told of each directory that was not there.
type Made<'a> = &'a mut dyn FnMut(&[OSPathChar]);

const CREATE: i32 = O::WRONLY | O::CREAT | O::EXCL;
/// For what the archive has no permissions for, less the umask.
#[cfg(unix)]
const ANY_FILE: Mode = 0o666;
#[cfg(unix)]
const ANY_DIRECTORY: Mode = 0o777;

/// There are files to be put in it.
#[cfg(unix)]
fn mode_of_directory(perm: Option<Mode>) -> Mode {
    perm.map_or(ANY_DIRECTORY, |perm| directory_mode(perm) | 0o700)
}

#[cfg(unix)]
impl Destination {
    /// `None` if there are none on the way to `folder`.
    pub(crate) fn where_symlinks_lead(&self, folder: &[u8]) -> Option<bun_sys::Result<Vec<u8>>> {
        if folder.is_empty() {
            return None;
        }
        let opened = beneath::open_dir(self.0.fd(), &Path::from(folder), Symlinks::Refuse);
        if opened.err()?.get_errno() == E::ENOENT {
            return None;
        }
        let real = beneath::real_path(self.0.fd(), folder);
        Some(real).filter(|real| !real.as_ref().is_ok_and(|real| real == folder))
    }

    #[optimize(size)]
    fn make_parents(&self, path: &[u8], made: Made<'_>) -> bun_sys::Result<()> {
        let Some(parent) = bun_paths::dirname(path) else {
            return Ok(());
        };
        let mut make =
            |dir, name, links, len| match beneath::mkdirat(dir, name, ANY_DIRECTORY, links) {
                Err(err) if err.get_errno() == E::EEXIST => Ok(()),
                result => result.map(|()| made(&parent[..len])),
            };
        match make(self.0.fd(), parent, Symlinks::FollowInside, parent.len()) {
            Err(err) if err.get_errno() == E::ENOENT => {}
            result => return result,
        }
        // Each in the one before, and not from the top again.
        let (mut above, mut len) = (None, 0);
        for name in strings::split(parent, b"/") {
            len += name.len() + 1;
            let dir = above.as_ref().unwrap_or(&self.0).fd();
            let open = || beneath::open_dir(dir, &Path::from(name), Symlinks::Refuse);
            let opened = open().or_else(|err| match err.get_errno() {
                E::ENOENT => make(dir, name, Symlinks::Refuse, len - 1).and_then(|()| open()),
                _ => {
                    let so_far = Path::from(&parent[..len - 1]);
                    beneath::open_dir(self.0.fd(), &so_far, Symlinks::FollowInside)
                }
            });
            above = Some(opened?);
        }
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn make_directory(&self, path: &OSPath, perm: Option<Mode>) -> bun_sys::Result<()> {
        let mode = mode_of_directory(perm);
        let make = || beneath::mkdirat(self.0.fd(), path, mode, Symlinks::FollowInside);
        let made = make().or_else(|err| match err.get_errno() {
            E::ENOENT => (self.make_parents(path, &mut |_| {})).and_then(|()| make()),
            _ => Err(err),
        });
        let made = made.or_else(|err| match err.get_errno() {
            E::EEXIST => match beneath::open_dir(self.0.fd(), path, Symlinks::FollowInside) {
                Ok(_) => Ok(()),
                Err(leaves) if leaves.get_errno() == E::EXDEV => Err(leaves),
                Err(_) => Err(err),
            },
            _ => Err(err),
        });
        made.map_err(|err| err.with_path(path))
    }

    fn open_to_change(&self, path: &OSPath) -> bun_sys::Result<File> {
        let flags = O::RDONLY | O::DIRECTORY;
        beneath::openat(self.0.fd(), path, flags, 0, Symlinks::FollowInside).map(File::from_fd)
    }

    /// Of a directory that was made before its permissions were known, which left it with all that the umask allows.
    pub(crate) fn take_permissions(&self, path: &OSPath, perm: Mode) -> bun_sys::Result<()> {
        let taken = self.open_to_change(path).and_then(|directory| {
            let has = bun_sys::fstat(directory.fd())?.st_mode as Mode & 0o7777;
            let kept = has & (mode_of_directory(Some(perm)) | 0o7000);
            if kept == has {
                return Ok(());
            }
            bun_sys::fchmod(directory.fd(), kept).or_else(|err| match err.get_errno() {
                // FAT has none.
                E::EPERM | E::ENOTSUP | E::ENOSYS => Ok(()),
                _ => Err(err),
            })
        });
        taken.map_err(|err| err.with_path(path))
    }

    fn create_new_file(&self, path: &OSPath, perm: Option<Mode>) -> bun_sys::Result<Fd> {
        let mode = perm.unwrap_or(ANY_FILE);
        beneath::openat(self.0.fd(), path, CREATE, mode, Symlinks::FollowInside)
    }

    pub(crate) fn remove_file(&self, path: &OSPath) -> bun_sys::Result<()> {
        beneath::unlinkat(self.0.fd(), path, Symlinks::FollowInside)
    }

    /// Of a regular file that no symlink leads to, and only if it `is_ours`: a hard link to anything else would give a name to what the archive did not bring.
    #[optimize(size)]
    pub(crate) fn file_to_link(
        &self,
        target: &OSPath,
        is_ours: IsOurs<'_>,
    ) -> bun_sys::Result<Option<Found>> {
        match self.look_at(target) {
            Ok(found) if S::ISREG(found.stat.st_mode as _) && is_ours(&found.stat) => {
                Ok(Some(found))
            }
            Ok(_) => Ok(None),
            Err(err) => match err.get_errno() {
                E::ENOSPC | E::EDQUOT | E::EIO | E::ENOMEM | E::EMFILE | E::ENFILE => {
                    Err(with_path(&err, target))
                }
                _ => Ok(None),
            },
        }
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn look_at(&self, target: &OSPath) -> bun_sys::Result<Found> {
        let flags = O::PATH | O::NOFOLLOW;
        let file = beneath::openat(self.0.fd(), target, flags, 0, Symlinks::Refuse)?;
        let file = File::from_fd(file);
        Ok(Found {
            stat: bun_sys::fstat(file.fd())?,
            file,
        })
    }

    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    fn look_at(&self, target: &OSPath) -> bun_sys::Result<Found> {
        let stat = beneath::lstatat(self.0.fd(), target, Symlinks::Refuse)?;
        Ok(Found { stat })
    }

    /// Of the file that was looked at, which its name can no longer be of.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn link(&self, found: &Found, target: &OSPath, path: &OSPath) -> bun_sys::Result<()> {
        let (file, root) = (found.file.fd(), self.0.fd());
        match beneath::link_open_file(file, root, path, Symlinks::FollowInside) {
            Err(err)
                if err.syscall == Tag::link
                    && err.get_errno() == E::ENOENT
                    && bun_sys::fstat(file).is_ok_and(|stat| stat.st_nlink > 0) =>
            {
                self.link_by_name(target, path)
            }
            linked => linked,
        }
    }

    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    fn link(&self, _: &Found, target: &OSPath, path: &OSPath) -> bun_sys::Result<()> {
        self.link_by_name(target, path)
    }

    /// Where the kernel links no open file. The name can be of a symlink by now, and a hard link to that is not left in place.
    fn link_by_name(&self, target: &OSPath, path: &OSPath) -> bun_sys::Result<()> {
        beneath::linkat(self.0.fd(), target, path, Symlinks::FollowInside)?;
        match beneath::lstatat(self.0.fd(), path, Symlinks::FollowInside) {
            Ok(stat) if !S::ISREG(stat.st_mode as _) => {
                let _ = self.remove_file(path);
                Err(bun_sys::Error::from_code(E::ENOENT, Tag::link))
            }
            _ => Ok(()),
        }
    }

    #[optimize(size)]
    fn copy_file(
        &self,
        target: &OSPath,
        found: &Found,
        path: &OSPath,
        copies_left: &mut u64,
    ) -> Result<Linked, Failure> {
        // A pipe that has taken the place of the file does not keep this waiting.
        let flags = O::RDONLY | O::NONBLOCK;
        let opened = beneath::openat(self.0.fd(), target, flags, 0, Symlinks::Refuse)
            .map(File::from_fd)
            .and_then(|source| Ok((bun_sys::fstat(source.fd())?, source)));
        let (stat, source) = match opened {
            Ok((stat, source)) if identity(&stat) == identity(&found.stat) => (stat, source),
            Ok(_) => return Ok(Linked::Gone),
            Err(err) if err.get_errno() == E::ENOENT => return Ok(Linked::Gone),
            Err(err) => return Err(Failure::Write(with_path(&err, target))),
        };
        let perm = stat.st_mode as Mode & 0o777;
        self.copy_to(&source, stat.st_size as u64, path, Some(perm), copies_left)
    }

    /// With the directory that `path` is in, its path without symlinks, and a name that is not taken there.
    #[optimize(size)]
    fn beside(
        &self,
        path: &[u8],
        then: &dyn Fn(Fd, &[u8], &ZStr) -> bun_sys::Result<()>,
    ) -> bun_sys::Result<()> {
        let real = beneath::real_path(self.0.fd(), bun_paths::dirname(path).unwrap_or(b"."))?;
        let parent = beneath::open_dir(self.0.fd(), &Path::from(&*real), Symlinks::Refuse)?;
        let mut buffer = [0; 64];
        let draft = FileSystem::tmpname(b"tmp", &mut buffer, bun_core::fast_random());
        then(parent.fd(), &real, draft.expect("it is shorter"))
    }

    /// What is there stays if that fails.
    fn replace_with_symlink(
        &self,
        path: &[u8],
        target: &ZStr,
        is_safe: &dyn Fn(&[u8]) -> bool,
    ) -> bun_sys::Result<()> {
        self.beside(path, &|parent, real, draft| {
            let name = Path::from(bun_paths::basename(path));
            if !is_safe(&Path::join(&[real, &name])) {
                return Err(bun_sys::Error::from_code(E::EXDEV, Tag::symlink));
            }
            bun_sys::symlinkat(target, parent, draft)?;
            UnlinkOnDrop::new(parent, draft).rename_to(parent, &name)
        })
    }

    fn takes_files_beside(&self, path: &[u8]) -> bool {
        (self.beside(path, &|parent, _, draft| {
            Tmpfile::open(parent, draft, CREATE, 0o600).map(drop)
        }))
        .is_ok()
    }
}

#[cfg(windows)]
impl Destination {
    pub(crate) fn where_symlinks_lead(&self, _: &[u16]) -> Option<bun_sys::Result<Vec<u8>>> {
        None
    }

    /// There is no telling which were there.
    fn make_parents(&self, path: &OSPath, made: Made<'_>) -> bun_sys::Result<()> {
        let parent = bun_paths::dirname(path).unwrap_or_default();
        make_path_u16(self.0.fd(), parent)?;
        bun_paths::ancestors(parent).for_each(made);
        Ok(())
    }

    pub(crate) fn make_directory(&self, path: &OSPath, _: Option<Mode>) -> bun_sys::Result<()> {
        make_path_u16(self.0.fd(), path).map_err(|err| with_path(&err, path))
    }

    fn open_to_change(&self, path: &OSPath) -> bun_sys::Result<File> {
        use bun_sys::windows as w;
        let options = bun_sys::NtCreateFileOptions {
            access_mask: w::FILE_WRITE_ATTRIBUTES | w::SYNCHRONIZE,
            disposition: w::FILE_OPEN,
            options: w::FILE_DIRECTORY_FILE
                | w::FILE_OPEN_REPARSE_POINT
                | w::FILE_SYNCHRONOUS_IO_NONALERT,
            ..Default::default()
        };
        bun_sys::open_file_at_windows(self.0.fd(), path, options).map(File::from_fd)
    }

    pub(crate) fn take_permissions(&self, _: &OSPath, _: Mode) -> bun_sys::Result<()> {
        Ok(())
    }

    fn create_new_file(&self, path: &OSPath, _: Option<Mode>) -> bun_sys::Result<Fd> {
        bun_sys::openat_windows(self.0.fd(), path, CREATE | O::NOFOLLOW, 0)
    }

    pub(crate) fn remove_file(&self, path: &OSPath) -> bun_sys::Result<()> {
        bun_sys::unlinkat(self.0.fd(), &Path::from(path))
    }

    /// The caller knows by its name that the file is one that this extraction has written.
    pub(crate) fn file_to_link(
        &self,
        target: &OSPath,
        _: IsOurs<'_>,
    ) -> bun_sys::Result<Option<Found>> {
        let opened = bun_sys::openat_windows(self.0.fd(), target, O::RDONLY | O::NOFOLLOW, 0);
        let found = (opened.map(File::from_fd).ok())
            .and_then(|file| Some((bun_sys::fstat(file.fd()).ok()?, file)));
        Ok(found
            .filter(|(stat, _)| S::ISREG(stat.st_mode as _))
            .map(|(stat, file)| Found { stat, file }))
    }

    /// `CreateHardLinkW` takes no directory to start from.
    fn link(&self, _: &Found, target: &OSPath, path: &OSPath) -> bun_sys::Result<()> {
        let mut buffer = bun_paths::w_path_buffer_pool::get();
        let root = bun_sys::get_fd_path_w(self.0.fd(), &mut buffer.0[..])?;
        let in_root = |path: &OSPath| {
            let mut full = OSPath::from(&*root);
            full.push(&**path);
            full.make_long_path();
            full
        };
        bun_sys::link_w(&in_root(target), &in_root(path))
    }

    fn copy_file(
        &self,
        _: &OSPath,
        found: &Found,
        path: &OSPath,
        copies_left: &mut u64,
    ) -> Result<Linked, Failure> {
        let len = found.stat.st_size as u64;
        self.copy_to(&found.file, len, path, None, copies_left)
    }
}

/// Whether a symlink has to leave it in its place.
type IsKept<'a> = &'a dyn Fn(&Stat) -> bool;

/// They are made last, so that nothing is extracted through them. On Windows, where that takes a privilege, they are not made.
#[derive(Default)]
pub(crate) struct DeferredSymlinks {
    /// A path and a target for each, with a NUL behind both.
    #[cfg(unix)]
    all: Vec<u8>,
    #[cfg(unix)]
    modified: Vec<Option<i64>>,
}

#[cfg(unix)]
impl DeferredSymlinks {
    /// Returns whether it is one to make.
    pub(crate) fn add(
        &mut self,
        path: &OSPath,
        target: &[u8],
        modified: Option<i64>,
        filter: Option<Filter<'_>>,
    ) -> Result<bool, Failure> {
        /// In bytes of memory. Targets take next to nothing once they are compressed.
        const LIMIT: usize = 128 * 1024 * 1024;
        let mut target = Path::from(target);
        if cfg!(target_os = "macos") {
            make_legal_on_macos(target.as_mut_slice());
        }
        let target = target.as_bytes();
        if target.len() >= MAX_PATH_BYTES
            || strings::count_char(target, b'/') >= MAX_DEPTH
            || strings::contains_char(target, 0)
            || !is_symlink_target_safe(path, target)
            || !may_lead(filter, path, target)
        {
            return Ok(false);
        }
        let len = path.len() + target.len() + 2;
        if self.all.len() + size_of_val(&*self.modified) + len > LIMIT {
            return Err(Failure::TooManySymlinks);
        }
        self.all.try_reserve(len)?;
        for part in [path.as_bytes(), b"\0", target, b"\0"] {
            self.all.extend_from_slice(part);
        }
        self.modified.try_reserve(1)?;
        self.modified.push(modified);
        Ok(true)
    }

    fn iter(&self) -> impl Iterator<Item = (&ZStr, &ZStr)> {
        let mut rest = self.all.as_slice();
        let mut take = move || {
            let first;
            (first, rest) = rest.split_at(strings::index_of_char_usize(rest, 0)? + 1);
            Some(ZStr::from_slice_with_nul(first))
        };
        core::iter::from_fn(move || Some((take()?, take()?)))
    }

    pub(crate) fn paths(&self) -> impl Iterator<Item = &[OSPathChar]> {
        self.iter().map(|(path, _)| path.as_bytes())
    }

    /// Whether something is in the place of one.
    pub(crate) fn may_replace(&self, destination: &Destination) -> bool {
        (self.iter()).any(|(path, _)| bun_sys::lstatat(&destination.0, path).is_ok())
    }

    /// Returns how many there are now.
    #[optimize(size)]
    pub(crate) fn create(
        &self,
        destination: &Destination,
        is_kept: IsKept<'_>,
        filter: Option<Filter<'_>>,
    ) -> bun_sys::Result<u32> {
        let root = destination.0.fd();
        let may_replace =
            |path: &ZStr| bun_sys::lstatat(root, path).is_ok_and(|stat| !is_kept(&stat));
        let is_done = |result: bun_sys::Result<()>, path: &ZStr| {
            let Err(err) = result else {
                return Ok(true);
            };
            // Otherwise it has no place there, or the file system has none, which each says in its own way.
            let is_about_disk = match err.get_errno() {
                E::EACCES | E::EPERM | E::EROFS => !destination.takes_files_beside(path.as_bytes()),
                E::ENOSPC | E::EDQUOT | E::EIO | E::ENOMEM | E::EMFILE | E::ENFILE => true,
                _ => false,
            };
            match is_about_disk {
                true => Err(err.with_path(path)),
                false => Ok(false),
            }
        };
        for (path, _) in self.iter() {
            is_done(destination.make_parents(path.as_bytes(), &mut |_| {}), path)?;
        }
        let mut count = 0;
        for ((path, target), modified) in self.iter().zip(&self.modified) {
            let is_safe = |path: &[u8]| {
                is_symlink_target_safe(path, target.as_bytes())
                    && may_lead(filter, path, target.as_bytes())
            };
            let create = || beneath::symlinkat_where_safe(target, root, path.as_bytes(), &is_safe);
            let created = create().or_else(|err| match err.get_errno() {
                E::EEXIST if may_replace(path) => {
                    destination.replace_with_symlink(path, target, &is_safe)
                }
                _ => Err(err),
            });
            if let (Ok(()), &Some(ms)) = (&created, modified) {
                let _ = beneath::lutimens(root, path.as_bytes(), destination.2, time_of(ms));
            }
            count += u32::from(is_done(created, path)?);
        }
        Ok(count)
    }
}

#[cfg(windows)]
impl DeferredSymlinks {
    pub(crate) fn add(
        &mut self,
        _: &OSPath,
        _: &[u8],
        _: Option<i64>,
        _: Option<Filter<'_>>,
    ) -> Result<bool, Failure> {
        Ok(false)
    }

    pub(crate) fn paths(&self) -> impl Iterator<Item = &[OSPathChar]> {
        core::iter::empty()
    }

    pub(crate) fn may_replace(&self, _: &Destination) -> bool {
        false
    }

    pub(crate) fn create(
        &self,
        _: &Destination,
        _: IsKept<'_>,
        _: Option<Filter<'_>>,
    ) -> bun_sys::Result<u32> {
        Ok(0)
    }
}
