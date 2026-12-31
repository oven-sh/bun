//! Resolves the paths an archive or a URL names without leaving a directory, whatever symlinks are on disk.

use bun_core::{ZStr, strings};
use bun_paths::{MAX_PATH_BYTES, Path, path_buffer_pool};

use crate::{Dir, E, Error, Fd, Maybe, Mode, O, Tag, TimeLike};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Symlinks {
    /// No constraint and no cost, for a `dir` that holds no symlink.
    Follow,
    /// Followed while relative and in `dir`.
    FollowInside,
    /// Followed as if `dir` were `/`, which is also its own parent.
    FollowAsRoot,
    Refuse,
}

/// Enough to look names up in a directory that its archive made unreadable.
#[cfg(any(target_os = "linux", target_os = "android"))]
const SEARCH: i32 = O::PATH | O::DIRECTORY;
#[cfg(not(any(target_os = "linux", target_os = "android")))]
const SEARCH: i32 = libc::O_SEARCH | O::DIRECTORY;

// <sys/fcntl.h> and <sys/errno.h> of the macOS 26 SDK.
#[cfg(target_os = "macos")]
const O_RESOLVE_BENEATH: i32 = 0x0000_1000;
#[cfg(target_os = "macos")]
const ENOTCAPABLE: i32 = 107;
#[cfg(not(any(target_os = "linux", target_os = "android", target_os = "macos")))]
use libc::{ENOTCAPABLE, O_RESOLVE_BENEATH};

/// As many as the kernel follows for one path.
const SYMLINKS_LIMIT: u32 = if cfg!(any(target_os = "linux", target_os = "android")) {
    40
} else {
    32
};

/// How many names are looked up for one path where the kernel does not follow the symlinks. Each takes all in front of it along.
const LOOKUPS_LIMIT: usize = 1 << 16;

/// A `path` that would leave `dir` is `EXDEV`, and a symlink that is not followed `ELOOP` or `ENOTDIR`.
pub fn openat(dir: Fd, path: &ZStr, flags: i32, mode: Mode, symlinks: Symlinks) -> Maybe<Fd> {
    if symlinks == Symlinks::Follow {
        return crate::openat(dir, path, flags, mode);
    }
    refuse_absolute_and_dot_dot(path.as_bytes(), Tag::open)?;
    match openat_by_kernel(dir, path, flags, mode, symlinks) {
        Some(Err(err)) if err.get_errno() == E::EAGAIN => {}
        // `O_RESOLVE_BENEATH` opens what `RESOLVE_IN_ROOT` would, except where it refuses to leave `dir`.
        Some(Err(err)) if symlinks == Symlinks::FollowAsRoot && err.get_errno() == E::EXDEV => {}
        Some(result) => return result,
        None => {}
    }
    match open_without_symlinks(dir, path, flags, mode) {
        Err(err)
            if symlinks != Symlinks::Refuse
                && matches!(err.get_errno(), E::ELOOP | E::ENOTDIR | E::EMLINK) => {}
        result => return result,
    }
    let resolved = resolve_symlinks(dir, path, flags, symlinks, Missing::Last)?;
    open_without_symlinks(dir, ZStr::from_slice_with_nul(&resolved), flags, mode)
        .map_err(|e| e.with_path(path.as_bytes()))
}

/// Twins of the calls of this crate for a path that `realpath` has returned. None follows a symlink that has appeared in
/// it since: one in front of the last name is `ELOOP` or `ENOTDIR`.
pub mod real_path {
    use bun_core::{ZStr, zstr};

    use super::{SEARCH, z};
    use crate::{Dir, E, Fd, Maybe, Mode, Stat, Tag, TimeLike};

    pub fn open(path: &ZStr, flags: i32, mode: Mode) -> Maybe<Fd> {
        let below = bun_core::strings::trim_left(path.as_bytes(), b"/");
        super::refuse_absolute_and_dot_dot(below, Tag::open)?;
        #[cfg(target_os = "macos")]
        let opened = super::open_without_symlinks(Fd::cwd(), path, flags, mode);
        #[cfg(not(target_os = "macos"))]
        let opened = {
            // `openat2` takes a mode only for what it creates.
            let mode = if flags & crate::O::CREAT != 0 {
                mode
            } else {
                0
            };
            super::openat_by_kernel(Fd::cwd(), path, flags, mode, super::Symlinks::Refuse)
                .unwrap_or_else(|| {
                    let root = Dir::from_fd(crate::open(zstr!("/"), SEARCH, 0)?);
                    let below = match path.len() {
                        0 | 1 => zstr!("."),
                        _ => path.substring(1),
                    };
                    super::open_component_by_component(root.fd(), below, flags, mode)
                })
        };
        // What is missing stays `ENOENT` behind a link too, which is also how an embedded file is found.
        opened.map_err(|err| match err.get_errno() {
            E::ELOOP | E::ENOTDIR | E::EMLINK => crate::stat(path)
                .err()
                .filter(|missing| missing.get_errno() == E::ENOENT)
                .unwrap_or(err),
            _ => err,
        })
    }

    fn in_parent<T>(path: &ZStr, f: impl FnOnce(Fd, &ZStr) -> Maybe<T>) -> Maybe<T> {
        let parent = z(bun_paths::dirname_or_root(path.as_bytes()), Tag::open)?;
        let parent = Dir::from_fd(open(&parent, SEARCH, 0)?);
        match bun_paths::basename(path.as_bytes()) {
            b"" => f(parent.fd(), zstr!(".")),
            name => f(parent.fd(), &z(name, Tag::open)?),
        }
    }

    pub fn link(from: &ZStr, to: &ZStr) -> Maybe<()> {
        in_parent(from, |from_dir, from| {
            in_parent(to, |to_dir, to| crate::linkat(from_dir, from, to_dir, to))
        })
    }

    pub fn lstat(path: &ZStr) -> Maybe<Stat> {
        in_parent(path, crate::lstatat)
    }

    pub fn mkdir(path: &ZStr, mode: Mode) -> Maybe<()> {
        in_parent(path, |dir, name| crate::mkdirat(dir, name, mode))
    }

    pub fn readlink(path: &ZStr, buf: &mut [u8]) -> Maybe<usize> {
        in_parent(path, |dir, name| crate::readlinkat(dir, name, buf))
    }

    pub fn rename(from: &ZStr, to: &ZStr) -> Maybe<()> {
        in_parent(from, |from_dir, from| {
            in_parent(to, |to_dir, to| crate::renameat(from_dir, from, to_dir, to))
        })
    }

    pub fn rmdir(path: &ZStr) -> Maybe<()> {
        in_parent(path, crate::rmdirat)
    }

    pub fn symlink(target: &ZStr, path: &ZStr) -> Maybe<()> {
        in_parent(path, |dir, name| crate::symlinkat(target, dir, name))
    }

    pub fn unlink(path: &ZStr) -> Maybe<()> {
        in_parent(path, crate::unlinkat)
    }

    pub fn utimens(path: &ZStr, atime: TimeLike, mtime: TimeLike) -> Maybe<()> {
        in_parent(path, |dir, name| crate::lutimensat(dir, name, atime, mtime))
    }
}

fn open_without_symlinks(dir: Fd, path: &ZStr, flags: i32, mode: Mode) -> Maybe<Fd> {
    #[cfg(target_os = "macos")]
    return crate::openat(dir, path, flags | O::NOFOLLOW_ANY, mode);
    #[cfg(not(target_os = "macos"))]
    open_component_by_component(dir, path, flags, mode)
}

/// `None` where the kernel cannot do this.
fn openat_by_kernel(
    dir: Fd,
    path: &ZStr,
    flags: i32,
    mode: Mode,
    symlinks: Symlinks,
) -> Option<Maybe<Fd>> {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        use crate::linux_syscall::ResolveFlags;
        let resolve = ResolveFlags::NO_MAGICLINKS
            | match symlinks {
                Symlinks::FollowAsRoot => ResolveFlags::IN_ROOT,
                // `openat` has refused it. `real_path` has not.
                Symlinks::Refuse if path.as_bytes().starts_with(b"/") => ResolveFlags::NO_SYMLINKS,
                Symlinks::Refuse => ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS,
                _ => ResolveFlags::BENEATH,
            };
        let result = crate::openat2_if_available(dir, path, flags, mode, resolve)?;
        Some(result.map_err(|e| Error::from_code_int(e, Tag::open).with_path(path.as_bytes())))
    }
    #[cfg(target_os = "macos")]
    {
        let resolve = match (kernel_resolves_beneath(dir), symlinks) {
            (Err(err), _) => return Some(Err(err)),
            (Ok(false), _) => return None,
            (Ok(true), Symlinks::Refuse) => O_RESOLVE_BENEATH | O::NOFOLLOW_ANY,
            (Ok(true), _) => O_RESOLVE_BENEATH,
        };
        Some(crate::openat(dir, path, flags | resolve, mode).map_err(not_capable_is_exdev))
    }
    #[cfg(not(any(target_os = "linux", target_os = "android", target_os = "macos")))]
    {
        if symlinks == Symlinks::Refuse || !kernel_may_resolve() {
            return None;
        }
        Some(
            crate::openat(dir, path, flags | O_RESOLVE_BENEATH, mode).map_err(not_capable_is_exdev),
        )
    }
}

/// To look names up in.
pub fn open_dir(dir: Fd, path: &ZStr, symlinks: Symlinks) -> Maybe<Dir> {
    openat(dir, path, SEARCH, 0, symlinks).map(Dir::from_fd)
}

pub fn mkdirat(dir: Fd, path: &[u8], mode: Mode, symlinks: Symlinks) -> Maybe<()> {
    in_parent(dir, path, symlinks, Tag::mkdir, |parent, name| {
        crate::mkdirat(parent, name, mode)
    })
}

fn symlinkat(target: &ZStr, dir: Fd, path: &[u8], symlinks: Symlinks) -> Maybe<()> {
    in_parent(dir, path, symlinks, Tag::symlinkat, |parent, name| {
        // No kernel makes `a/l` of `a/l/`, and a caller that checked the target took the link to be in `a/l`.
        if path.last() == Some(&b'/') {
            return Err(Error::from_code(E::ENOENT, Tag::symlinkat).with_path(path));
        }
        crate::symlinkat(target, parent, name)
    })
}

/// Follows the symlinks that lead to `path` while they stay in `dir`, and then asks `is_safe` about the path without them, which is where the new one will be.
pub fn symlinkat_where_safe(
    target: &ZStr,
    dir: Fd,
    path: &[u8],
    is_safe: &dyn Fn(&[u8]) -> bool,
) -> Maybe<()> {
    let result = symlinkat(target, dir, path, Symlinks::Refuse);
    let (Err(err), Some(slash)) = (&result, strings::last_index_of_char(path, b'/')) else {
        return result;
    };
    if !matches!(err.get_errno(), E::ELOOP | E::ENOTDIR | E::EMLINK) {
        return result;
    }
    let parent = z(&path[..slash], Tag::symlinkat)?;
    let mut resolved = resolve_symlinks(dir, &parent, 0, Symlinks::FollowInside, Missing::Last)?;
    resolved.pop();
    let resolved = Path::join(&[&resolved, &path[slash + 1..]]);
    if !is_safe(&resolved) {
        return Err(Error::from_code(E::EXDEV, Tag::symlinkat).with_path(path));
    }
    symlinkat(target, dir, &resolved, Symlinks::Refuse).map_err(|e| e.with_path(path))
}

pub fn unlinkat(dir: Fd, path: &[u8], symlinks: Symlinks) -> Maybe<()> {
    in_parent(dir, path, symlinks, Tag::unlink, crate::unlinkat)
}

/// Of a symlink, and not of what it leads to.
pub fn lutimens(dir: Fd, path: &[u8], atime: TimeLike, mtime: TimeLike) -> Maybe<()> {
    in_parent(
        dir,
        path,
        Symlinks::FollowInside,
        Tag::utimensat,
        |parent, name| crate::lutimensat(parent, name, atime, mtime),
    )
}

/// `mkdir -p`
pub fn make_path(dir: Fd, path: &[u8], symlinks: Symlinks) -> Maybe<()> {
    crate::mkdir_recursive_with(path, |prefix| mkdirat(dir, prefix, 0o755, symlinks))
}

/// No flag constrains how `f` resolves a path, and macOS follows a name that ends in `/`.
fn in_parent<T>(
    dir: Fd,
    path: &[u8],
    symlinks: Symlinks,
    tag: Tag,
    f: impl FnOnce(Fd, &ZStr) -> Maybe<T>,
) -> Maybe<T> {
    if symlinks == Symlinks::Follow {
        return f(dir, &z(path, tag)?);
    }
    refuse_absolute_and_dot_dot(path, tag)?;
    let path = strings::trim_right(path, b"/");
    let Some(slash) = strings::last_index_of_char(path, b'/') else {
        return f(dir, &z(path, tag)?);
    };
    let parent = open_dir(dir, &z(&path[..slash], tag)?, symlinks)?;
    f(parent.fd(), &z(&path[slash + 1..], tag)?).map_err(|e| e.with_path(path))
}

/// `O_NOFOLLOW` covers only the last component, so each one is opened by a call of its own.
#[cfg(not(target_os = "macos"))]
fn open_component_by_component(dir: Fd, path: &ZStr, flags: i32, mode: Mode) -> Maybe<Fd> {
    let with_path = |e: Error| e.with_path(path.as_bytes());
    let mut names = strings::split(path.as_bytes(), b"/")
        .filter(|name| !name.is_empty())
        .peekable();
    let mut opened: Option<Dir> = None;
    while let Some(name) = names.next() {
        let current = opened.as_ref().map_or(dir, Dir::fd);
        if names.peek().is_none() {
            // `names` drops a last `/`, which the kernel takes to name a directory.
            let flags = match path.as_bytes().last() {
                Some(b'/') if flags & O::CREAT != 0 => {
                    return Err(with_path(Error::from_code(E::EISDIR, Tag::open)));
                }
                Some(b'/') => flags | O::DIRECTORY,
                _ => flags,
            };
            return crate::openat_a(current, name, flags | O::NOFOLLOW, mode).map_err(with_path);
        }
        let next = crate::openat_a(current, name, SEARCH | O::NOFOLLOW, 0).map_err(with_path)?;
        opened = Some(Dir::from_fd(next));
    }
    Err(with_path(Error::from_code(E::ENOENT, Tag::open)))
}

/// Where [`make_path`] would make `path`, as long as the disk does not change. `.` for `dir` itself.
pub fn real_path(dir: Fd, path: &[u8]) -> Maybe<Vec<u8>> {
    let path = z(path, Tag::open)?;
    let mut resolved = resolve_symlinks(dir, &path, 0, Symlinks::FollowInside, Missing::Any)?;
    resolved.pop();
    Ok(resolved)
}

/// Which names need not exist.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Missing {
    Last,
    Any,
}

#[derive(PartialEq, Eq)]
enum Tail {
    Nothing,
    Slash,
    Dot,
}

/// `path` without its symlinks and with a NUL. Only what refuses symlinks may use it: the disk can change after this has read it.
fn resolve_symlinks(
    dir: Fd,
    path: &ZStr,
    flags: i32,
    symlinks: Symlinks,
    missing: Missing,
) -> Maybe<Vec<u8>> {
    let mut lookups = 0;
    let mut read_link = |path: &mut Vec<u8>, target: &mut [u8]| {
        lookups += strings::count_char(path, b'/') + 1;
        if lookups > LOOKUPS_LIMIT {
            return Err(Error::from_code(E::ELOOP, Tag::open));
        }
        let len = path.len();
        path.push(0);
        let result = crate::readlinkat(dir, ZStr::nul_terminate(path, len), target);
        path.pop();
        result
    };
    let with_path = |e: Error| e.with_path(path.as_bytes());
    let fail = |e: E| Err(with_path(Error::from_code(e, Tag::open)));
    let exclusive = flags & (O::CREAT | O::EXCL) == O::CREAT | O::EXCL;
    let mut target_buf = path_buffer_pool::get();
    let mut resolved: Vec<u8> = Vec::with_capacity(path.len() + 3);
    let mut tail = Tail::Nothing;
    let mut spliced: Vec<u8>;
    let mut rest = path.as_bytes();
    let mut followed = 0;
    loop {
        rest = strings::trim_left(rest, b"/");
        let (name, after) =
            rest.split_at(strings::index_of_char_usize(rest, b'/').unwrap_or(rest.len()));
        let parent = resolved.len();
        if name.is_empty() {
            break;
        }
        if matches!(name, b"." | b"..") {
            // The kernel looks these up in a directory, and `EINVAL` says that `x/.` is one.
            if !resolved.is_empty() && tail != Tail::Dot {
                resolved.extend_from_slice(b"/.");
                let looked_up = read_link(&mut resolved, &mut target_buf.0);
                resolved.truncate(parent);
                match looked_up {
                    Err(err) if err.get_errno() != E::EINVAL => return Err(with_path(err)),
                    _ => {}
                }
            }
            // Only the target of a symlink has one.
            if name == b".." {
                if resolved.is_empty() && symlinks != Symlinks::FollowAsRoot {
                    return fail(E::EXDEV);
                }
                resolved.truncate(strings::last_index_of_char(&resolved, b'/').unwrap_or(0));
            }
            tail = Tail::Dot;
            rest = after;
            continue;
        }
        if !resolved.is_empty() {
            resolved.push(b'/');
        }
        resolved.extend_from_slice(name);
        let last = strings::trim_left(after, b"/").is_empty();
        let may_be_missing = last || missing == Missing::Any;
        let len = match read_link(&mut resolved, &mut target_buf.0) {
            // `O_EXCL` is about the symlink itself.
            Ok(len) if !(last && exclusive) => len,
            Err(err)
                if err.get_errno() != E::EINVAL
                    && !(may_be_missing && err.get_errno() == E::ENOENT) =>
            {
                return Err(with_path(err));
            }
            _ => {
                tail = match after.is_empty() {
                    true => Tail::Nothing,
                    false => Tail::Slash,
                };
                rest = after;
                continue;
            }
        };
        resolved.truncate(parent);
        followed += 1;
        match target_buf.0[..len].first() {
            _ if followed > SYMLINKS_LIMIT => return fail(E::ELOOP),
            None => return fail(E::ENOENT),
            Some(b'/') if symlinks == Symlinks::FollowAsRoot => resolved.clear(),
            Some(b'/') => return fail(E::EXDEV),
            Some(_) => {}
        }
        let mut next = Vec::with_capacity(len + after.len());
        next.extend_from_slice(&target_buf.0[..len]);
        next.extend_from_slice(after);
        spliced = next;
        rest = &spliced;
    }
    if resolved.is_empty() {
        resolved.push(b'.');
    } else {
        resolved.extend_from_slice(match tail {
            Tail::Nothing => b"",
            Tail::Slash => b"/",
            Tail::Dot => b"/.",
        });
    }
    resolved.push(0);
    Ok(resolved)
}

fn refuse_absolute_and_dot_dot(path: &[u8], tag: Tag) -> Maybe<()> {
    if path.first() == Some(&b'/')
        || (strings::contains(path, b"..") && strings::split(path, b"/").any(|name| name == b".."))
    {
        return Err(Error::from_code(E::EXDEV, tag).with_path(path));
    }
    Ok(())
}

/// The kernel's limit also holds where the components are opened one by one.
fn z(path: &[u8], tag: Tag) -> Maybe<Path> {
    if path.len() >= MAX_PATH_BYTES {
        return Err(Error::from_code(E::ENAMETOOLONG, tag).with_path(path));
    }
    Ok(Path::from(path))
}

#[cfg(not(any(target_os = "linux", target_os = "android")))]
fn kernel_may_resolve() -> bool {
    !bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH
        .get()
        .unwrap_or(false)
}

/// Refusing to leave `dir` the way macOS 26 does. 15.4 documents other semantics, and older kernels ignore the flag.
#[cfg(target_os = "macos")]
fn kernel_resolves_beneath(dir: Fd) -> Maybe<bool> {
    static CACHED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    if let Some(known) = CACHED.get() {
        return Ok(*known);
    }
    let leave = || crate::openat(dir, bun_core::zstr!(".."), SEARCH | O_RESOLVE_BENEATH, 0);
    let known = kernel_may_resolve()
        && match leave().map(crate::CloseOnDrop::new) {
            Ok(_) => false,
            Err(err) => match i32::from(err.errno) {
                ENOTCAPABLE => true,
                // These say nothing about the flag, so they are not remembered.
                libc::EMFILE
                | libc::ENFILE
                | libc::ENOMEM
                | libc::EBADF
                | libc::ENOTDIR
                | libc::EIO
                | libc::ESTALE
                | libc::ETIMEDOUT => {
                    return Err(err);
                }
                _ => false,
            },
        };
    Ok(*CACHED.get_or_init(|| known))
}

#[cfg(not(any(target_os = "linux", target_os = "android")))]
fn not_capable_is_exdev(mut err: Error) -> Error {
    if i32::from(err.errno) == ENOTCAPABLE {
        err.errno = E::EXDEV as _;
    }
    err
}
