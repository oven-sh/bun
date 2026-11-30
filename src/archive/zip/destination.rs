//! The directory that an archive is extracted to.

use bun_core::strings;
use bun_paths::{OSPath, OSPathChar, Path};
#[cfg(unix)]
use bun_sys::beneath::{self, Symlinks};
use bun_sys::{Dir, E, Fd, FdDirExt as _, File, Mode, O, S, Stat, Tag};

use crate::Failure;
#[cfg(windows)]
use crate::make_path_u16;
#[cfg(unix)]
use crate::{DeferredSymlink, directory_mode, is_symlink_target_safe, pack::USUAL_PERMISSIONS};

/// Decides by the [`destination_of`] an entry.
pub type Filter<'a> = &'a dyn Fn(&[u8]) -> bool;

/// Both slashes separate, and `..` stops at the top. With a `/` between the names, and nowhere else.
pub fn resolved(name: &[u8]) -> Vec<u8> {
    let mut path = Vec::with_capacity(name.len() + 1);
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
    path
}

/// With `_` where 7-Zip puts it: NT takes some of these names, but what goes through Win32 does not find them.
fn legal_on_windows(path: &[u8]) -> Vec<u8> {
    let mut legal = Vec::with_capacity(path.len() + 1);
    for name in strings::tokenize(path, b"/") {
        let (start, kept) = (legal.len(), strings::trim_right(name, b". ").len());
        legal.extend(name.iter().enumerate().map(|(at, &byte)| {
            match at >= kept || byte < 32 || strings::contains_char(b"\"*:<>?|", byte) {
                true => b'_',
                false => byte,
            }
        }));
        if bun_paths::portable::names_windows_device(&legal[start..]) {
            legal.insert(start, b'_');
        }
        legal.push(b'/');
    }
    legal.pop();
    legal
}

/// Where an entry is extracted, written with `/`, and with one at the end of a directory. `None` for one to skip.
pub fn destination_of(name: &[u8], is_directory: bool) -> Option<Vec<u8>> {
    let mut path = resolved(name);
    if path.is_empty() {
        return None;
    }
    if cfg!(windows) {
        path = legal_on_windows(&path);
    }
    if is_directory {
        path.push(b'/');
    }
    Some(path)
}

pub(super) fn path_for(destination: &[u8]) -> bun_sys::Result<OSPath> {
    let destination = strings::trim_right(destination, b"/");
    (OSPath::from(&*bun_paths::to_native(destination)).check_len())
        .map_err(|_| bun_sys::Error::from_code(E::ENAMETOOLONG, Tag::open).with_path(destination))
}

pub(super) fn with_path(err: &bun_sys::Error, path: &OSPath) -> bun_sys::Error {
    err.with_path(&Path::from(path))
}

pub(super) struct Destination(Dir);

impl Destination {
    pub(super) fn make(root: &[u8]) -> bun_sys::Result<Self> {
        let mut root = Path::from(root);
        root.add_current_drive();
        let _ = Fd::cwd().make_path(&root);
        Dir::open(&root).map(Self)
    }

    fn stat(&self, path: &[OSPathChar]) -> bun_sys::Result<Stat> {
        bun_sys::fstatat(&self.0, &Path::from(path))
    }

    /// Makes the directory that `path` is in. Returns a number that is the same for all that leads there.
    pub(super) fn make_folder_of(&self, path: &OSPath) -> u64 {
        let stat = match path.dirname() {
            None => bun_sys::fstat(self.0.fd()),
            // If this fails, the file tries again, and gets to tell what is wrong.
            Some(folder) => (self.stat(folder))
                .or_else(|_| self.make_parents(path).and_then(|()| self.stat(folder))),
        };
        stat.map_or(0, |stat| stat.st_ino as _)
    }

    /// What is in the way is removed, and not written to: it can have other names, be a pipe, or be the archive.
    fn make_way(&self, path: &OSPath) -> bun_sys::Result<()> {
        match self.stat(path) {
            // Also a symlink to one, which another thread can be on its way through.
            Ok(stat) if S::ISDIR(stat.st_mode as _) => {
                Err(bun_sys::Error::from_code(E::EISDIR, Tag::open))
            }
            _ => self.remove_file(path),
        }
    }

    pub(super) fn create_file(&self, path: &OSPath, perm: Option<Mode>) -> bun_sys::Result<File> {
        let create = || self.create_new_file(path, perm);
        let created = create().or_else(|err| match err.get_errno() {
            E::EEXIST => self.make_way(path).and_then(|()| create()),
            E::ENOENT => self.make_parents(path).and_then(|()| create()),
            _ => Err(err),
        });
        (created.map(File::from_fd)).map_err(|err| with_path(&err, path))
    }
}

const CREATE: i32 = O::WRONLY | O::CREAT | O::EXCL;

#[cfg(unix)]
impl Destination {
    fn make_parents(&self, path: &OSPath) -> bun_sys::Result<()> {
        let parent = bun_paths::dirname(path).unwrap_or_default();
        beneath::make_path(self.0.fd(), parent, Symlinks::FollowInside)
    }

    pub(super) fn make_directory(&self, path: &OSPath, perm: Option<Mode>) -> bun_sys::Result<()> {
        // There are files to be put in it.
        let mode = perm.map_or(0o755, |perm| directory_mode(perm) | 0o700);
        let make = || beneath::mkdirat(self.0.fd(), path, mode, Symlinks::FollowInside);
        let made = make().or_else(|err| match err.get_errno() {
            E::ENOENT => self.make_parents(path).and_then(|()| make()),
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

    fn create_new_file(&self, path: &OSPath, perm: Option<Mode>) -> bun_sys::Result<Fd> {
        let mode = perm.unwrap_or(USUAL_PERMISSIONS);
        beneath::openat(self.0.fd(), path, CREATE, mode, Symlinks::FollowInside)
    }

    pub(super) fn remove_file(&self, path: &OSPath) -> bun_sys::Result<()> {
        beneath::unlinkat(self.0.fd(), path, Symlinks::FollowInside)
    }
}

#[cfg(windows)]
impl Destination {
    fn make_parents(&self, path: &OSPath) -> bun_sys::Result<()> {
        make_path_u16(self.0.fd(), bun_paths::dirname(path).unwrap_or_default())
    }

    pub(super) fn make_directory(&self, path: &OSPath, _: Option<Mode>) -> bun_sys::Result<()> {
        make_path_u16(self.0.fd(), path).map_err(|err| with_path(&err, path))
    }

    fn create_new_file(&self, path: &OSPath, _: Option<Mode>) -> bun_sys::Result<Fd> {
        bun_sys::openat_windows(self.0.fd(), path, CREATE | O::NOFOLLOW, 0)
    }

    pub(super) fn remove_file(&self, path: &OSPath) -> bun_sys::Result<()> {
        bun_sys::unlinkat(self.0.fd(), &Path::from(path))
    }
}

/// They are made last, so that nothing is extracted through them. On Windows, where that takes a privilege, they are not made.
#[derive(Default)]
pub(super) struct DeferredSymlinks {
    #[cfg(unix)]
    all: Vec<DeferredSymlink>,
    #[cfg(unix)]
    bytes: usize,
}

#[cfg(unix)]
impl DeferredSymlinks {
    pub(super) fn add(&mut self, path: &OSPath, target: &[u8]) -> Result<(), Failure> {
        /// In bytes of memory. Targets take next to nothing once they are compressed.
        const LIMIT: usize = 128 * 1024 * 1024;
        if strings::contains_char(target, 0) || !is_symlink_target_safe(path, target) {
            return Ok(());
        }
        self.bytes += size_of::<DeferredSymlink>() + path.len() + target.len();
        if self.bytes > LIMIT {
            return Err(Failure::TooManySymlinks);
        }
        self.all.push(DeferredSymlink::new(path, target));
        Ok(())
    }

    /// Returns how many there are now. They do not replace a file that `may_be_extracted`, which `files()` would show.
    pub(super) fn create(
        &self,
        destination: &Destination,
        may_be_extracted: impl Fn(&OSPath) -> bool,
    ) -> u32 {
        let is_file = |path: &OSPath| {
            bun_sys::lstatat(&destination.0, path).is_ok_and(|stat| S::ISREG(stat.st_mode as _))
        };
        let mut path = OSPath::new();
        for symlink in &self.all {
            path.set(symlink.path.as_bytes());
            let _ = destination.make_parents(&path);
        }
        let is_created = |symlink: &&DeferredSymlink| {
            path.set(symlink.path.as_bytes());
            let target = symlink.target.as_zstr();
            let is_safe = |path: &[u8]| is_symlink_target_safe(path, target.as_bytes());
            let create =
                || beneath::symlinkat_where_safe(target, destination.0.fd(), &path, is_safe);
            let created = create().or_else(|err| match err.get_errno() {
                E::EEXIST if !(is_file(&path) && may_be_extracted(&path)) => {
                    destination.remove_file(&path).and_then(|()| create())
                }
                _ => Err(err),
            });
            created.is_ok()
        };
        self.all.iter().filter(is_created).count() as u32
    }
}

#[cfg(windows)]
impl DeferredSymlinks {
    pub(super) fn add(&mut self, _path: &OSPath, _target: &[u8]) -> Result<(), Failure> {
        Ok(())
    }

    pub(super) fn create(&self, _: &Destination, _: impl Fn(&OSPath) -> bool) -> u32 {
        0
    }
}
