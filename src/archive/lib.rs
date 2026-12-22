//! Moves archives to and from the disk. The formats themselves are `bun_tar`'s and `bun_zip`'s.
#![forbid(unsafe_code)]
#![warn(unused_must_use)]
// `#[optimize(size)]` is for what is large, and not where the time goes.

use bun_alloc::AllocError;
use bun_collections::StringArrayHashMap;
use bun_core::{LosslessFrom, MutableString, strings};
use bun_core::{Output, slice_as_bytes};
use bun_paths::{MAX_PATH_BYTES, OSPath, OSPathChar, PATH_MAX_WIDE, Path, SEP};
#[cfg(unix)]
use bun_sys::beneath::{self, Symlinks};
use bun_sys::{self, Fd, FdExt, File};
use bun_wyhash::hash;

mod crew;
pub mod error;
pub use error::{Error, Failure, ReadDataError, Result};
pub mod extract;
pub mod input;
mod npm_path;
pub use npm_path::{normalize_npm_entry_path, npm_entry_destination};
pub mod pack;
pub mod zip;

pub use bun_tar as tar;
use bun_tar::{Dialect, Entry, Event, MemoryDecoder, Options};

/// The entry's path the way the file system takes it. `buf` is scratch space for Windows.
#[cfg(not(windows))]
pub fn os_path<'a>(
    entry: &'a Entry,
    _buf: &'a mut Vec<OSPathChar>,
) -> Result<&'a [OSPathChar], AllocError> {
    Ok(entry.path())
}
#[cfg(windows)]
pub fn os_path<'a>(
    entry: &'a Entry,
    buf: &'a mut Vec<OSPathChar>,
) -> Result<&'a [OSPathChar], AllocError> {
    buf.clear();
    bun_tar::compose::to_utf16(entry, buf).map_err(|_| AllocError)?;
    Ok(buf)
}

/// The entry's path as a program sees it: the name [`os_path`] gives the file, in UTF-8 on Windows.
#[cfg(not(windows))]
pub fn display_path(entry: &Entry) -> Result<std::borrow::Cow<'_, [u8]>, AllocError> {
    Ok(entry.path().into())
}
#[cfg(windows)]
pub fn display_path(entry: &Entry) -> Result<std::borrow::Cow<'_, [u8]>, AllocError> {
    let mut wide = Vec::new();
    Ok(strings::to_utf8_list_with_type(Vec::new(), os_path(entry, &mut wide)?)?.into())
}

/// A reader for an archive that is all in memory, gzipped or not. Fails for what is not one.
pub fn open_memory(bytes: &[u8], dialect: Dialect) -> bun_tar::Result<MemoryDecoder<'_>> {
    MemoryDecoder::new(bytes, Options::for_host(dialect))
}

/// Writes the contents of the current entry to `file`.
fn read_data_into(
    reader: &mut MemoryDecoder<'_>,
    file: File,
    strategy: &mut WriteStrategy,
) -> Result<File, ReadDataError> {
    let mut writer = EntryWriter::new(file);
    loop {
        match reader.next()? {
            Event::Data { offset, bytes } => writer.write(strategy, offset, bytes)?,
            Event::EndOfEntry { size } => break writer.finish(size)?,
            Event::NeedInput | Event::Entry(_) | Event::EndOfArchive => break,
        }
    }
    Ok(writer.file)
}

fn log_archive_error(path: &[OSPathChar], err: impl core::fmt::Display) {
    Output::err(
        "archive error",
        "extracting {}: {}",
        (bun_core::fmt::fmt_os_path(path, Default::default()), err),
    );
}

/// One per extraction. Once `pwrite` fails, later entries don't try it again.
pub struct WriteStrategy {
    pub pwrite: bool,
}

impl Default for WriteStrategy {
    fn default() -> Self {
        Self { pwrite: cfg!(unix) }
    }
}

/// Never sizes a write or an allocation from the entry header or the sparse map, because
/// nothing verifies them.
pub struct EntryWriter {
    file: File,
    /// One past the last byte written.
    end: i64,
    /// The file position, which only `write` and `lseek` move.
    cursor: i64,
    #[cfg(windows)]
    marked_sparse: bool,
}

impl EntryWriter {
    pub fn new(file: File) -> Self {
        Self {
            file,
            end: 0,
            cursor: 0,
            #[cfg(windows)]
            marked_sparse: false,
        }
    }

    /// NTFS gives a range that nothing writes real clusters unless the file is marked sparse.
    #[inline]
    fn before_hole(&mut self) {
        #[cfg(windows)]
        if !self.marked_sparse {
            self.marked_sparse = true;
            // A volume without sparse file support refuses the mark. The hole then takes up
            // disk space.
            let _ = bun_sys::set_sparse(self.file.fd());
        }
    }

    pub fn write(
        &mut self,
        strategy: &mut WriteStrategy,
        offset: i64,
        data: &[u8],
    ) -> bun_sys::Maybe<()> {
        if data.is_empty() {
            return Ok(());
        }

        #[cfg(unix)]
        if strategy.pwrite {
            match self.file.pwrite_all(data, offset) {
                Ok(()) => {
                    self.end = self.end.max(offset + data.len() as i64);
                    return Ok(());
                }
                Err(_) => {
                    strategy.pwrite = false;
                    bun_core::debug_warn!(
                        "archive: falling back to write() after pwrite() failure",
                    );
                }
            }
        }
        #[cfg(not(unix))]
        let _ = strategy;

        if offset != self.cursor {
            if offset > self.end {
                self.before_hole();
            }
            self.file.seek_to(offset as u64)?;
            self.cursor = offset;
        }

        self.file.write_all(data)?;
        self.cursor += data.len() as i64;
        self.end = self.end.max(self.cursor);
        Ok(())
    }

    /// `end` is the length of the file, which the last write need not have reached.
    pub fn finish(&mut self, end: i64) -> bun_sys::Maybe<()> {
        if end > self.end {
            self.before_hole();
            bun_sys::ftruncate(self.file.fd(), end)?;
            self.end = end;
        }
        Ok(())
    }
}

/// `mkdirat` mode for a directory entry. `perm` is whatever the header
/// encoded (a GNU base-256 field need not fit in `0o7777`), so mask it, then
/// make readable directories listable like node-tar does:
/// https://github.com/npm/node-tar/blob/main/lib/mode-fix.js
#[cfg(not(windows))]
pub fn directory_mode(perm: bun_sys::Mode) -> bun_sys::Mode {
    let mut mode = perm & 0o7777;
    if (mode & 0o400) != 0 {
        mode |= 0o100;
    }
    if (mode & 0o40) != 0 {
        mode |= 0o10;
    }
    if (mode & 0o4) != 0 {
        mode |= 0o1;
    }
    mode
}

const MAX_OS_PATH: usize = if cfg!(windows) {
    PATH_MAX_WIDE
} else {
    MAX_PATH_BYTES
};

/// Where the entry `name` of a package is extracted. Both slashes separate, and `..` stops at the destination. Empty for an entry to skip, as on Windows one that has a root, and `None` for a name that is too long.
pub fn unrooted_entry_destination(name: &[OSPathChar]) -> Option<OSPath> {
    if name.len() >= MAX_OS_PATH {
        return None;
    }
    let mut path = OSPath::new();
    #[cfg(not(windows))]
    path.push_inside(&strings::replace_char(name, b'\\', b'/'));
    #[cfg(windows)]
    {
        path.push_inside(name);
        // How `push_inside` spells a name that starts with a drive.
        if path.starts_with(bun_core::w!(".\\")) {
            path.clear();
        }
    }
    if name.last() == Some(&(SEP as OSPathChar)) {
        path.push_trailing_sep();
    }
    if cfg!(windows) && !bun_paths::root(name).is_empty() {
        path.clear();
    }
    Some(path)
}

/// An entry's path without its first `count` components. `None` if it has fewer.
pub fn skip_path_components(mut path: &[OSPathChar], count: usize) -> Option<&[OSPathChar]> {
    let sep = b'/' as OSPathChar;
    let leading_seps = |path: &[OSPathChar]| path.iter().take_while(|c| **c == sep).count();
    path = &path[leading_seps(path)..];
    for _ in 0..count {
        if path.is_empty() {
            return None;
        }
        path = &path[strings::index_of_scalar(path, sep).unwrap_or(path.len())..];
        path = &path[leading_seps(path)..];
    }
    Some(path)
}

/// Returns the first component of an entry's path, which is the archive's root folder.
pub fn first_path_component(path: &[OSPathChar]) -> &[OSPathChar] {
    let sep = b'/' as OSPathChar;
    let start = path.iter().take_while(|c| **c == sep).count();
    let rest = &path[start..];
    &rest[..strings::index_of_scalar(rest, sep).unwrap_or(rest.len())]
}

/// What is made before an entry is: everything up to the last separator, so `a/b` for `a/b/`.
#[cfg(unix)]
fn folder_of_entry(path: &[u8]) -> &[u8] {
    match bun_paths::has_trailing_sep(path) {
        true => bun_paths::without_trailing_sep(path),
        false => bun_paths::dirname_or_root(path),
    }
}

/// Validates that a symlink target doesn't escape the extraction directory.
/// Returns true if the symlink is safe (target stays within extraction dir),
/// false if it would escape (e.g., via ../ traversal or absolute path).
///
/// The check works by normalizing `symlink_dir/link_target` as a relative
/// path with leading `..` preserved; the target is unsafe if the result
/// climbs above the extraction root.
#[cfg(unix)]
pub fn is_symlink_target_safe(symlink_path: &[u8], link_target_bytes: &[u8]) -> bool {
    // Absolute symlink targets are never safe - they could point anywhere
    if matches!(link_target_bytes.first(), None | Some(b'/')) {
        return false;
    }

    let mut seen_named_component = false;
    for component in strings::split(link_target_bytes, b"/") {
        match component {
            b"" | b"." => {}
            b".." => {
                if seen_named_component {
                    return false;
                }
            }
            _ => seen_named_component = true,
        }
    }

    // Relative, because `..` stops at the root of an absolute path.
    let symlink_dir = folder_of_entry(symlink_path);
    let resolved = Path::join(&[symlink_dir, link_target_bytes]);
    resolved.len() < MAX_PATH_BYTES && !bun_paths::climbs_out(&resolved)
}

#[cfg(unix)]
pub struct DeferredSymlink {
    path: bun_core::ZBox,
    target: bun_core::ZBox,
}

#[cfg(unix)]
impl DeferredSymlink {
    pub fn new(path: &[u8], target: &[u8]) -> Self {
        Self {
            path: bun_core::ZBox::from_bytes(path),
            target: bun_core::ZBox::from_bytes(target),
        }
    }
}

/// The disk or the process has failed, so it is not about what the entry says or what the file system supports.
#[cfg(unix)]
fn is_resource_failure(errno: bun_sys::E) -> bool {
    use bun_sys::E;
    matches!(
        errno,
        E::ENOSPC | E::EDQUOT | E::EIO | E::ENOMEM | E::EMFILE | E::ENFILE
    )
}

#[cfg(unix)]
fn only_resource_failure(result: bun_sys::Result<()>) -> bun_sys::Result<()> {
    result.or_else(|err| match is_resource_failure(err.get_errno()) {
        true => Err(err),
        false => Ok(()),
    })
}

/// `is_symlink_target_safe` takes a symlink to be where its path says, so it is asked again about one that symlinks lead to.
#[cfg(unix)]
pub fn create_deferred_symlinks(
    dir_fd: Fd,
    symlinks: &[DeferredSymlink],
    // If it is given, a symlink takes the place of any other file.
    mut extracted: Option<Vec<extract::Identity>>,
    on_skipped: &mut dyn FnMut(&[u8], &[u8]),
) -> bun_sys::Result<u32> {
    for symlink in symlinks {
        let dirname = folder_of_entry(symlink.path.as_bytes());
        if !dirname.is_empty() {
            only_resource_failure(beneath::make_path(dir_fd, dirname, Symlinks::FollowInside))?;
        }
    }

    let mut created: u32 = 0;
    for symlink in symlinks {
        let (target, path) = (symlink.target.as_zstr(), symlink.path.as_bytes());
        let is_safe = |path: &[u8]| is_symlink_target_safe(path, target.as_bytes());
        let identity = || {
            let stat = bun_sys::lstatat(dir_fd, symlink.path.as_zstr()).ok()?;
            extract::identity(&stat).filter(|_| !bun_sys::S::ISDIR(stat.st_mode as _))
        };
        let mut result = beneath::symlinkat_where_safe(target, dir_fd, path, &is_safe);
        if let Some(extracted) = &mut extracted {
            // Where case is ignored, `readme.md -> README.md` has the place of what it leads to.
            if matches!(&result, Err(err) if err.get_errno() == bun_sys::E::EEXIST)
                && identity().is_some_and(|it| !extracted.contains(&it))
            {
                result = extract::Destination::replace_with_symlink(dir_fd, path, target, &is_safe);
            }
            extracted.extend(identity().filter(|_| result.is_ok()));
        }
        match result {
            Ok(()) => created += 1,
            Err(err) if is_resource_failure(err.get_errno()) => return Err(err),
            Err(err) if err.syscall == bun_sys::Tag::rename => return Err(err),
            Err(_) => on_skipped(path, target.as_bytes()),
        }
    }
    Ok(created)
}

#[cfg(windows)]
fn make_path_u16(dir_fd: Fd, sub_path: &[u16]) -> bun_sys::Maybe<()> {
    use bun_sys::{WindowsOpenDirOp, WindowsOpenDirOptions, open_dir_at_windows};
    let opts = WindowsOpenDirOptions {
        op: WindowsOpenDirOp::OpenOrCreate,
        ..Default::default()
    };
    bun_sys::mkdir_recursive_with(sub_path, |prefix| {
        open_dir_at_windows(dir_fd, prefix, opts).map(|fd| drop(File::from_fd(fd)))
    })
}

pub struct Archiver;

pub mod archiver {
    use super::*;

    pub struct Context {
        pub pluckers: Vec<Plucker>,
        pub overwrite_list: StringArrayHashMap<()>,
    }

    pub struct Plucker {
        pub contents: MutableString,
        pub(crate) filename_hash: u64,
        /// The file `contents` has been written to.
        pub file: Option<File>,
    }

    impl Plucker {
        pub fn init(filepath: &[OSPathChar], estimated_size: usize) -> Plucker {
            Plucker {
                contents: MutableString::init(estimated_size),
                filename_hash: hash(slice_as_bytes(filepath)),
                file: None,
            }
        }
    }

    #[derive(Clone, Copy, Default)]
    pub struct ExtractOptions {
        pub depth_to_skip: usize,
        pub log: bool,
        pub npm: bool,
        pub skip_symlinks: bool,
        /// A symlink takes the place of a file that was in the destination.
        pub symlinks_replace_files: bool,
        /// Only this call writes to the destination, so it holds no symlink until the last entry is out.
        pub new_destination: bool,
    }
}

pub use archiver::{Context, ExtractOptions, Plucker};

pub trait ArchiveAppender {
    /// Mirrors `@hasDecl(Child, "onFirstDirectoryName")`.
    const HAS_ON_FIRST_DIRECTORY_NAME: bool = false;

    fn needs_first_dirname(&self) -> bool {
        false
    }
    fn on_first_directory_name(&mut self, _name: &[u8]) {}

    /// See [`tar::Reader::skipped_header`].
    fn on_skipped_header(&mut self) {}

    /// It can still be skipped.
    fn on_symlink(&mut self, _path: &[OSPathChar]) {}

    fn on_skipped_symlink(&mut self, _path: &[OSPathChar], _target: &[u8]) {}
}

impl ArchiveAppender for () {}

impl Archiver {
    pub fn get_overwriting_file_list<const DEPTH_TO_SKIP: usize>(
        file_buffer: &[u8],
        root: &[u8],
        ctx: &mut Context,
        // Called with every entry that `extract_to_dir` makes below `root`.
        is_in_the_way: &mut dyn FnMut(&[u8], bun_sys::FileKind) -> bun_sys::Result<bool>,
    ) -> crate::Result<()> {
        // if the destination doesn't exist, we skip the whole thing since nothing can overwrite it.
        if bun_sys::Dir::open(root).is_err() {
            return Ok(());
        }

        let mut reader = open_memory(file_buffer, Dialect::General)?;
        let mut os_path_buf: Vec<OSPathChar> = Vec::new();

        while let Some(entry) = reader.next_entry()? {
            let name = skip_path_components(os_path(entry, &mut os_path_buf)?, DEPTH_TO_SKIP);
            let Some(destination) = name.and_then(unrooted_entry_destination) else {
                continue;
            };
            if destination.is_empty() {
                continue;
            }
            let pathname: &[u8] = &Path::from(&destination);
            let first_sep = strings::index_of_char_usize(pathname, SEP);

            let is_made = match entry.kind() {
                bun_sys::FileKind::File | bun_sys::FileKind::Directory => true,
                #[cfg(unix)]
                bun_sys::FileKind::SymLink => {
                    is_symlink_target_safe(pathname, entry.symlink().unwrap_or_default())
                }
                _ => false,
            };

            if is_made && is_in_the_way(pathname, entry.kind())? {
                let path_to_use = first_sep.map_or(pathname, |sep| &pathname[..=sep]);

                ctx.overwrite_list.insert(path_to_use, ());
            }
        }

        Ok(())
    }

    pub fn extract_to_dir<A: ArchiveAppender>(
        file_buffer: &[u8],
        dir: Fd,
        ctx: Option<&mut Context>,
        appender: &mut A,
        options: ExtractOptions,
    ) -> crate::Result<u32> {
        let dialect = if options.npm {
            Dialect::Npm
        } else {
            Dialect::General
        };
        let mut reader = open_memory(file_buffer, dialect)?;
        let mut os_path_buf: Vec<OSPathChar> = Vec::new();
        let mut count: u32 = 0;
        let dir_fd = dir;

        // reshaped for borrowck — ctx is Option<&mut>, rebound as needed
        let mut ctx = ctx;

        #[cfg(unix)]
        let mut deferred_symlinks: Vec<DeferredSymlink> = Vec::new();
        #[cfg(unix)]
        let mut extracted = options.symlinks_replace_files.then(Vec::new);

        #[cfg(unix)]
        let symlinks = if options.new_destination {
            Symlinks::Follow
        } else {
            Symlinks::FollowInside
        };

        let mut write_strategy = WriteStrategy::default();

        'loop_: while let Some(entry) = reader.next_entry()? {
            let pathname_z = os_path(entry, &mut os_path_buf)?;

            if A::HAS_ON_FIRST_DIRECTORY_NAME {
                if appender.needs_first_dirname() {
                    let root = first_path_component(pathname_z);
                    #[cfg(windows)]
                    {
                        let result = strings::to_utf8_list_with_type(Vec::new(), root)?;
                        // onFirstDirectoryName copies the contents of pathname to another buffer, safe to free
                        appender.on_first_directory_name(&result);
                    }
                    #[cfg(not(windows))]
                    {
                        appender.on_first_directory_name(root);
                    }
                }
            }

            let kind = entry.kind();

            if options.npm {
                // - ignore entries other than files (`true` can only be returned if type is file)
                //   https://github.com/npm/cli/blob/93883bb6459208a916584cad8c6c72a315cf32af/node_modules/pacote/lib/fetcher.js#L419-L441
                if kind != bun_sys::FileKind::File {
                    continue;
                }

                // TODO: .npmignore, or .gitignore if it doesn't exist
                // https://github.com/npm/cli/blob/93883bb6459208a916584cad8c6c72a315cf32af/node_modules/pacote/lib/fetcher.js#L434
            }

            if options.skip_symlinks && kind == bun_sys::FileKind::SymLink {
                continue;
            }

            let Some(pathname) = skip_path_components(pathname_z, options.depth_to_skip) else {
                continue;
            };
            let destination = if options.npm {
                debug_assert_eq!(options.depth_to_skip, 1);
                npm_entry_destination(entry)?
            } else {
                unrooted_entry_destination(pathname)
            };
            let Some(path) = destination else {
                if options.log {
                    bun_core::warn!(
                        "Skipping entry with a path longer than the maximum path length: {}\n",
                        bun_core::fmt::EscapeControlChars(bun_core::fmt::fmt_os_path(
                            pathname,
                            Default::default()
                        )),
                    );
                }
                continue;
            };
            if path.is_empty() {
                continue;
            }
            let path_slice: &[OSPathChar] = &path;

            if options.log {
                bun_core::prettyln!(
                    " {}",
                    bun_core::fmt::EscapeControlChars(bun_core::fmt::fmt_os_path(
                        path_slice,
                        Default::default()
                    ))
                );
            }

            count += 1;

            match kind {
                bun_sys::FileKind::Directory => {
                    #[cfg(windows)]
                    {
                        make_path_u16(dir, path_slice)?;
                    }
                    #[cfg(not(windows))]
                    {
                        let mode = directory_mode(entry.perm());
                        match beneath::mkdirat(dir_fd, path_slice, mode, symlinks) {
                            Ok(()) => {}
                            Err(err) => {
                                // It's possible for some tarballs to return a directory twice, with and
                                // without `./` in the beginning. So if it already exists, continue to the
                                // next entry.
                                match err.get_errno() {
                                    bun_sys::E::EEXIST | bun_sys::E::ENOTDIR => continue,
                                    _ => {}
                                }
                                let dirname = folder_of_entry(path_slice);
                                if dirname.is_empty() {
                                    return Err(err.into());
                                }
                                only_resource_failure(beneath::make_path(dir, dirname, symlinks))?;
                                let made = beneath::mkdirat(dir_fd, path_slice, 0o777, symlinks);
                                only_resource_failure(made)?;
                            }
                        }
                    }
                }
                bun_sys::FileKind::SymLink => {
                    let link_target = entry.symlink().unwrap_or_default();
                    #[cfg(unix)]
                    {
                        // Validate that the symlink target doesn't escape the extraction directory.
                        // This prevents path traversal attacks where a malicious tarball creates a symlink
                        // pointing outside (e.g., to /tmp), then writes files through that symlink.
                        if !is_symlink_target_safe(path_slice, link_target) {
                            // Skip symlinks that would escape the extraction directory
                            if options.log {
                                bun_core::warn!(
                                    "Skipping symlink with unsafe target: {} -> {}\n",
                                    bun_core::fmt::EscapeControlChars(bun_core::fmt::fmt_os_path(
                                        path_slice,
                                        Default::default(),
                                    )),
                                    bun_core::fmt::escape_control_chars(link_target),
                                );
                            }
                            appender.on_skipped_symlink(path_slice, link_target);
                            continue;
                        }
                        appender.on_symlink(path_slice);
                        deferred_symlinks.push(DeferredSymlink::new(path_slice, link_target));
                    }
                    #[cfg(not(unix))]
                    appender.on_skipped_symlink(path_slice, link_target);
                }
                bun_sys::FileKind::File => {
                    // first https://github.com/npm/cli/blob/feb54f7e9a39bd52519221bae4fafc8bc70f235e/node_modules/pacote/lib/fetcher.js#L65-L66
                    // this.fmode = opts.fmode || 0o666
                    //
                    // then https://github.com/npm/cli/blob/feb54f7e9a39bd52519221bae4fafc8bc70f235e/node_modules/pacote/lib/fetcher.js#L402-L411
                    //
                    // we simplify and turn it into `entry.mode || 0o666` because we aren't accepting a umask or fmask option.
                    #[cfg(not(windows))]
                    let mode: bun_sys::Mode = (entry.perm() & 0o777) | 0o666;

                    let flags = bun_sys::O::WRONLY | bun_sys::O::CREAT | bun_sys::O::TRUNC;

                    #[cfg(windows)]
                    let file_handle_native: Fd =
                        match bun_sys::openat_windows(dir_fd, path_slice, flags, 0) {
                            Ok(fd) => fd,
                            Err(e) => match e.get_errno() {
                                bun_sys::E::EPERM | bun_sys::E::ENOENT => {
                                    // `dirname` strips trailing separators.
                                    let Some(dirname) = bun_paths::dirname(path_slice) else {
                                        return Err(e.into());
                                    };
                                    let _ = make_path_u16(dir, dirname);
                                    bun_sys::openat_windows(dir_fd, path_slice, flags, 0)?
                                }
                                _ => return Err(e.into()),
                            },
                        };

                    #[cfg(not(windows))]
                    let file_handle_native: Fd = {
                        // dir.createFileZ(.{truncate, mode}) → bun_sys::openat
                        match beneath::openat(dir_fd, &path, flags, mode, symlinks) {
                            Ok(fd) => fd,
                            Err(err) => match err.get_errno() {
                                bun_sys::E::EACCES | bun_sys::E::EPERM | bun_sys::E::ENOENT => {
                                    let dirname = folder_of_entry(path_slice);
                                    if dirname.is_empty() {
                                        return Err(err.into());
                                    }
                                    let made = beneath::make_path(dir, dirname, symlinks);
                                    only_resource_failure(made)?;
                                    beneath::openat(dir_fd, &path, flags, mode, symlinks)?
                                }
                                _ => return Err(err.into()),
                            },
                        }
                    };

                    let mut output = File::from_fd(file_handle_native);
                    // On FAT a file gets its number with its first byte.
                    #[cfg_attr(windows, allow(unused_mut, unused_variables))]
                    let mut note_written = |file: &File| -> bun_sys::Result<()> {
                        #[cfg(unix)]
                        if let Some(extracted) = &mut extracted {
                            extracted.extend(extract::identity(&file.stat()?));
                        }
                        Ok(())
                    };

                    let size = usize::lossless_from(entry.size().max(0).unsigned_abs());

                    if size > 0 {
                        if let Some(ctx_) = ctx.as_deref_mut() {
                            let h: u64 = if !ctx_.pluckers.is_empty() {
                                hash(slice_as_bytes(path_slice))
                            } else {
                                0u64
                            };

                            for plucker_ in ctx_.pluckers.iter_mut() {
                                if plucker_.filename_hash == h {
                                    plucker_.contents.list.clear();
                                    if let Err(err) =
                                        reader.read_data(size, &mut plucker_.contents.list)
                                    {
                                        if options.log {
                                            log_archive_error(path_slice, err);
                                        }
                                        return Err(err.into());
                                    }
                                    output.write_all(&plucker_.contents.list)?;
                                    note_written(&output)?;
                                    plucker_.file =
                                        (!plucker_.contents.list.is_empty()).then_some(output);
                                    continue 'loop_;
                                }
                            }
                        }
                        output = read_data_into(&mut reader, output, &mut write_strategy)
                            .inspect_err(|err| {
                                if options.log {
                                    log_archive_error(path_slice, err);
                                }
                            })?;
                    }
                    note_written(&output)?;
                }
                _ => {}
            }
        }

        if reader.skipped_header() {
            appender.on_skipped_header();
        }

        #[cfg(unix)]
        let mut on_skipped = |path: &[u8], target: &[u8]| {
            if options.log {
                bun_core::warn!(
                    "Skipping symlink that could not be created: {} -> {}\n",
                    bun_core::fmt::escape_control_chars(path),
                    bun_core::fmt::escape_control_chars(target),
                );
            }
            appender.on_skipped_symlink(path, target);
        };
        #[cfg(unix)]
        create_deferred_symlinks(dir_fd, &deferred_symlinks, extracted, &mut on_skipped)?;

        Ok(count)
    }

    pub fn extract_to_disk<A: ArchiveAppender>(
        file_buffer: &[u8],
        root: &[u8],
        ctx: Option<&mut Context>,
        appender: &mut A,
        options: ExtractOptions,
    ) -> crate::Result<u32> {
        let dir: Fd = 'brk: {
            let cwd = Fd::cwd();
            let _ = cwd.make_path_u8(root);

            if bun_paths::is_absolute(root) {
                break 'brk bun_sys::open_dir_absolute(root)?;
            } else {
                break 'brk bun_sys::open_dir_at(cwd, root)?;
            }
        };

        let dir = File::from_fd(dir);

        Self::extract_to_dir(file_buffer, dir.fd(), ctx, appender, options)
    }
}
