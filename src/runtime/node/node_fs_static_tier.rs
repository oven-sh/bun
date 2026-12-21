//! `NodeFS` without the engine, for `static_tier/natives/StaticFiles.cpp`.
//! `packages/bun-static/runtime/system/files.js` checks the arguments and makes objects of the results.

use core::ffi::c_void;

use bun_core::String as BunString;
use bun_core::vec::{BorrowedBuf, append_with};
use bun_sys::{self as sys, E, Fd, FileKind, Maybe, Mode, TimeLike};

use super::fs::{
    self as node_fs, NodeFS, OwnedBytes, StatOrNotFound, StringOrBytes, StringOrUndefined, args,
    constants, ret,
};
use super::stat::{Stats, StatsKind};
use super::statfs::StatFS;
use super::static_codecs::Lent;
use super::types::{
    Encoding, FileSystemFlags, Flavor, PathLike, PathOrFileDescriptor, StringOrBuffer,
};
use crate::api::glob;
use crate::generated_bindgen::glob::GlobScanOptions;
use crate::webcore::blob::{self, copy_file::CopyFile};

#[repr(C)]
struct Request {
    name: Lent<u8>,
    /// Unless there is a descriptor.
    path: Lent<u8>,
    /// Another path, or the bytes to write or to fill.
    other: Lent<u8>,
    numbers: [f64; 4],
    fd: i32,
}

/// A list of the caller's.
#[repr(C)]
struct Reply {
    list: *mut c_void,
    add_number: extern "C" fn(*mut c_void, f64),
    add_text: extern "C" fn(*mut c_void, &BunString),
    add_bytes: extern "C" fn(*mut c_void, *const u8, usize),
    adopt_bytes: extern "C" fn(*mut c_void, *mut u8, usize, unsafe extern "C" fn(*mut u8)),
    adopt_descriptor: extern "C" fn(*mut c_void, i32),
}
unsafe extern "C" fn release(bytes: *mut u8) {
    // SAFETY: `Reply::either` has taken them from a `Box` that is not empty.
    unsafe { bun_alloc::default_alloc::free(bytes.cast()) }
}
impl Reply {
    fn number(&self, x: f64) {
        (self.add_number)(self.list, x);
    }
    /// The program closes it.
    fn adopt_descriptor(&self, fd: Fd) {
        (self.adopt_descriptor)(self.list, fd.native());
    }
    /// As text if a double would round it.
    fn integer(&self, x: u64) {
        match x >> 53 {
            0 => self.number(x as f64),
            _ => self.utf8(x.to_string().as_bytes()),
        }
    }
    fn text(&self, text: &BunString) {
        (self.add_text)(self.list, text);
    }
    fn utf8(&self, text: &[u8]) {
        self.text(&BunString::clone_utf8(text));
    }
    fn bytes(&self, bytes: &[u8]) {
        (self.add_bytes)(self.list, bytes.as_ptr(), bytes.len());
    }
    fn either(&self, x: StringOrBytes) {
        match x {
            StringOrBytes::String(text) => self.text(&text.into_parts().1),
            StringOrBytes::Bytes(OwnedBytes::Heap(bytes)) if !bytes.is_empty() => {
                let bytes = Box::into_raw(bytes);
                (self.adopt_bytes)(self.list, bytes.cast(), bytes.len(), release)
            }
            bytes => self.bytes(bytes.slice()),
        }
    }
    fn stats(&self, stats: &Stats) {
        let s = match stats {
            Stats::Big(it) => &it.value,
            Stats::Small(it) => &it.value,
        };
        for x in [
            s.dev, s.ino, s.mode, s.nlink, s.uid, s.gid, s.rdev, s.size, s.blksize, s.blocks,
        ] {
            self.integer(x);
        }
        for time in [s.atim, s.mtim, s.ctim, s.birthtim] {
            self.number(time.sec as f64);
            self.number(time.nsec as f64);
        }
    }
    fn found(&self, found: StatOrNotFound) {
        if let StatOrNotFound::Stats(stats) = found {
            self.stats(&stats);
        }
    }
    fn entries(&self, entries: ret::Readdir) {
        match entries {
            ret::Readdir::Files(names) => names.iter().for_each(|it| self.text(it)),
            ret::Readdir::Buffers(names) => names.iter().for_each(|it| self.bytes(it)),
            ret::Readdir::WithFileTypes(entries) => {
                use FileKind::*;
                // In the order of UV_DIRENT_*.
                let kinds = [
                    Unknown,
                    File,
                    Directory,
                    SymLink,
                    NamedPipe,
                    UnixDomainSocket,
                    CharacterDevice,
                    BlockDevice,
                ];
                for (n, entry) in entries.iter().enumerate() {
                    self.text(&entry.name);
                    self.number(kinds.iter().position(|it| *it == entry.kind).unwrap_or(0) as f64);
                    if n > 0 && entry.path.eql(&entries[n - 1].path) {
                        self.number(0.0)
                    } else {
                        self.text(&entry.path)
                    }
                }
            }
        }
    }
}

fn path_of(bytes: &[u8]) -> Maybe<PathLike<'_>> {
    let refusal = |errno| Err(sys::Error::from_code(errno, sys::Tag::open).with_path(bytes));
    if bytes.len() >= bun_paths::MAX_PATH_BYTES {
        return refusal(E::ENAMETOOLONG);
    }
    if bun_core::strings::contains_char(bytes, 0) {
        return refusal(E::EINVAL);
    }
    Ok(PathLike::borrowed(bytes))
}

fn wait_for_room(fd: Fd) -> Maybe<()> {
    let mut event = libc::epoll_event {
        events: libc::EPOLLOUT as u32,
        u64: 0,
    };
    // SAFETY: there is one event, and the new descriptor is ours.
    unsafe {
        let epoll = libc::epoll_create1(libc::EPOLL_CLOEXEC);
        if epoll < 0 {
            return Err(sys::Error::new(E::EMFILE, sys::Tag::epoll_ctl));
        }
        if libc::epoll_ctl(epoll, libc::EPOLL_CTL_ADD, fd.native(), &raw mut event) == 0 {
            libc::epoll_wait(epoll, &raw mut event, 1, -1);
        }
        libc::close(epoll);
    }
    Ok(())
}

fn size_of_regular(stat: Maybe<sys::Stat>) -> Option<u64> {
    let stat = stat.ok()?;
    sys::S::ISREG(stat.st_mode).then_some(stat.st_size as u64)
}

/// As `ReadFile::read_slice`: other slices of the descriptor may be read at the same time. A negative limit is none.
fn read_slice(fd: Fd, size: u64, offset: u64, limit: f64, reply: &Reply) -> Maybe<()> {
    let limit = if limit < 0.0 {
        usize::MAX
    } else {
        limit as usize
    };
    let mut bytes = Vec::new();
    let mut room = (size.saturating_sub(offset) as usize + 16).min(limit);
    while bytes.len() < limit {
        bytes
            .try_reserve(room)
            .map_err(|_| sys::Error::from_code(E::ENOMEM, sys::Tag::read))?;
        let (left, position) = (limit - bytes.len(), offset as i64 + bytes.len() as i64);
        if append_with(&mut bytes, left, |spare| {
            node_fs::pread_descriptor(fd, spare, position)
        })? == 0
        {
            break;
        }
        room = 1;
    }
    let _ = sys::set_file_offset(fd, offset + bytes.len() as u64);
    reply.either(StringOrBytes::Bytes(OwnedBytes::Heap(bytes.into())));
    Ok(())
}

/// `write_bytes_to_file_fast` if it must not wait, and otherwise `WriteFile`. Replies with how much has been written.
/// A path that has no room for the rest stays open, or the reader of a FIFO would see its end. Its descriptor comes next.
fn write_blob(
    file: &PathOrFileDescriptor,
    bytes: &[u8],
    [waits, mut mkdirp, is_known_pipe]: [bool; 3],
    reply: &Reply,
) -> Maybe<()> {
    let (fd, opened) = match file {
        PathOrFileDescriptor::Fd(fd) => (*fd, None),
        PathOrFileDescriptor::Path(path) => {
            let (flag, mode) = if waits {
                (sys::O::TRUNC, node_fs::DEFAULT_PERMISSION)
            } else {
                (0, 0o664)
            };
            let flags = flag | sys::O::WRONLY | sys::O::CREAT | sys::O::NONBLOCK | sys::O::CLOEXEC;
            let open = || sys::File::open(&bun_paths::Path::from(path.slice()), flags, mode);
            let opened = blob::creating_parents(&mut mkdirp, path.slice(), open)?;
            node_fs::note_opened_for_write(path.slice(), true);
            (opened.fd(), Some(opened))
        }
    };
    if is_known_pipe {
        wait_for_room(fd)?;
    }
    let mut count = 0;
    while count < bytes.len() {
        match sys::write(fd, &bytes[count..]) {
            Ok(0) => break,
            Ok(more) => count += more,
            Err(error) if error.get_errno() != E::EAGAIN => return Err(error),
            Err(_) if !waits => {
                reply.integer(count as u64);
                if let Some(opened) = opened {
                    reply.adopt_descriptor(opened.into_raw());
                }
                return Ok(());
            }
            Err(_) => wait_for_room(fd)?,
        }
    }
    if is_known_pipe {
        wait_for_room(fd)?;
    }
    if opened.is_some() && !waits {
        let _ = sys::ftruncate(fd, count as i64);
    }
    reply.integer(count as u64);
    Ok(())
}

/// Replies with the count, or with the fields of the error. The source is a path or else a descriptor.
fn copy_blob(
    to: &PathOrFileDescriptor,
    from: &[u8],
    [fd, offset, limit, flags]: [f64; 4],
    reply: &Reply,
) {
    // As in `writes.js`. The bits below are the mode.
    const HAS_MODE: u32 = 0o1000;
    const CREATES_PATH: u32 = 0o2000;
    const KNOWN_KIND: u32 = 0o170000;
    let named = |path: &[u8]| PathOrFileDescriptor::Path(PathLike::owned(path.to_vec()));
    let files = [
        match to {
            PathOrFileDescriptor::Fd(fd) => PathOrFileDescriptor::Fd(*fd),
            PathOrFileDescriptor::Path(path) => named(path.slice()),
        },
        if fd < 0.0 {
            named(from)
        } else {
            PathOrFileDescriptor::Fd(Fd::from_native(fd as i32))
        },
    ];
    let flags = flags as u32;
    let mode = (flags & HAS_MODE != 0).then_some(flags & 0o777);
    match CopyFile::without_engine(
        files,
        [offset as u64, limit as u64],
        flags & CREATES_PATH != 0,
        mode,
        flags & KNOWN_KIND,
    ) {
        Ok(count) => reply.integer(count),
        Err(error) => {
            reply.number(error.errno.into());
            reply.number(error.fd.into());
            for text in [&error.message, &error.code, &error.path, &error.syscall] {
                reply.text(text);
            }
        }
    }
}

/// Replies with the paths and 1, or with nothing for the engine. The first `size` bytes of `texts` are the pattern, and the rest is the current directory.
fn scan(cwd: &[u8], texts: &[u8], size: usize, flags: u32, reply: &Reply) -> Maybe<()> {
    // As in `globs.js`.
    let [
        only_files,
        throw_error_on_broken_symlink,
        follow_symlinks,
        absolute,
        dot,
    ] = [1, 2, 4, 8, 16].map(|bit| flags & bit != 0);
    let options = GlobScanOptions {
        only_files,
        throw_error_on_broken_symlink,
        follow_symlinks,
        absolute,
        dot,
        cwd: None,
    };
    let (pattern, current) = texts.split_at(size);
    let result =
        glob::scan_without_engine([pattern, cwd, current], &options, &mut |it| reply.utf8(it));
    result.map_or(Ok(()), |it| it.map(|()| reply.integer(1)))
}

#[rustfmt::skip]
fn run(request: &mut Request, reply: &Reply) -> Maybe<()> {
    const SYNC: Flavor = Flavor::Sync;
    let (fs, name, [a, b, c, d]) = (&mut NodeFS::default(), request.name.get(), request.numbers);
    let has_fd = request.fd >= 0;
    let (fd, path) = (if has_fd { Fd::from_native(request.fd) } else { Fd::INVALID }, path_of(request.path.get())?);
    if name == b"read" {
        let bytes = request.other.get_mut().get_mut(a as usize..(a + b) as usize).unwrap_or_default();
        let count = match c {
            _ if bytes.is_empty() => Ok(0),
            0.0.. => sys::pread(fd, bytes, c as i64),
            _ => node_fs::read_descriptor(fd, BorrowedBuf::from(bytes).unfilled()),
        };
        return count.map(|it| reply.integer(it as u64)).map_err(|it| sys::Error { syscall: sys::Tag::read, ..it });
    }

    let other = request.other.get();
    let file = |path| if has_fd { PathOrFileDescriptor::Fd(fd) } else { PathOrFileDescriptor::Path(path) };
    let encoding = || Encoding::from(other).unwrap_or(Encoding::Utf8);
    let (flags, mode, uid, gid) = (FileSystemFlags::from_validated(a as i32), b as Mode, a as i64 as u32, b as i64 as u32);
    let (atime, mtime) = (TimeLike { sec: a as i64, nsec: b as i64 }, TimeLike { sec: c as i64, nsec: d as i64 });
    let stat = |path| args::Stat { path, stats_kind: StatsKind::Small, throw_if_no_entry: a != 0.0 };
    let removal = |path| args::RmDir { path, recursive: a != 0.0, force: b != 0.0, max_retries: c as u32, retry_delay: d as u32 };
    let contents = |path| args::WriteFile {
        flag: flags, mode, file: file(path), flush: c != 0.0, data: StringOrBuffer::borrowed(other), dirfd: Fd::cwd(), signal: None,
    };
    match name {
        b"access" => _ = fs.access(&args::Access { path, mode: flags }, SYNC)?,
        b"appendFile" => fs.append_file(&args::AppendFile(contents(path)), SYNC)?,
        b"chmod" => fs.chmod(&args::Chmod { path, mode }, SYNC)?,
        b"chown" => fs.chown(&args::Chown { path, uid, gid }, SYNC)?,
        b"close" => fs.close(&args::Close { fd }, SYNC)?,
        b"copyFile" => fs.copy_file(&args::CopyFile { src: path, dest: path_of(other)?, mode: constants::Copyfile::from_raw(a as i32) }, SYNC)?,
        b"copyBlob" => copy_blob(&file(path), path_of(other)?.slice(), request.numbers, reply),
        b"cp" => {
            let flags = args::CpFlags { recursive: a != 0.0, error_on_exist: b != 0.0, force: c != 0.0 };
            fs.cp(&args::Cp { src: path, dest: path_of(other)?, flags }, SYNC)?;
        }
        b"exists" => reply.integer(fs.exists(&args::Exists { path: Some(path) }, SYNC)?.into()),
        b"fchmod" => fs.fchmod(&args::FChmod { fd, mode }, SYNC)?,
        b"fchown" => fs.fchown(&args::Fchown { fd, uid, gid }, SYNC)?,
        b"fdatasync" => fs.fdatasync(&args::FdataSync { fd }, SYNC)?,
        b"fstat" => reply.stats(&fs.fstat(&args::Fstat { fd, stats_kind: StatsKind::Small }, SYNC)?),
        b"fsync" => fs.fsync(&args::Fsync { fd }, SYNC)?,
        b"ftruncate" => fs.ftruncate(&args::FTruncate { fd, len: Some(a as u64) }, SYNC)?,
        b"futimes" => fs.futimes(&args::Futimes { fd, atime, mtime }, SYNC)?,
        b"glob" => scan(path.slice(), other, a as usize, b as u32, reply)?,
        b"lchown" => fs.lchown(&args::Chown { path, uid, gid }, SYNC)?,
        b"link" => fs.link(&args::Link { old_path: path, new_path: path_of(other)? }, SYNC)?,
        b"lstat" => reply.found(fs.lstat(&stat(path), SYNC)?),
        b"lutimes" => fs.lutimes(&args::Lutimes { path, atime, mtime }, SYNC)?,
        b"mkdir" => if let StringOrUndefined::String(first) = fs.mkdir(&args::Mkdir { path, recursive: a != 0.0, mode, always_return_none: false }, SYNC)? {
            reply.text(&first);
        },
        b"mkdtemp" => reply.either(fs.mkdtemp(&args::MkdirTemp { prefix: path, encoding: encoding() }, SYNC)?),
        b"open" => reply.adopt_descriptor(fs.open(&args::Open { path, path_with_drive: None, flags, mode }, SYNC)?.into_raw()),
        b"readdir" => reply.entries(fs.readdir(&args::Readdir { path, encoding: encoding(), recursive: a != 0.0, with_file_types: b != 0.0 }, SYNC)?),
        b"readFile" => {
            let args = args::ReadFile { path: file(path), encoding: encoding(), flag: flags, limit_size_for_javascript: true, ..Default::default() };
            reply.either(fs.read_file(&args, SYNC)?);
        }
        b"readPart" if a > 0.0 && has_fd && let Some(size) = size_of_regular(sys::fstat(fd)) => read_slice(fd, size, a as u64, b, reply)?,
        // No file system can seek behind its largest file.
        b"readPart" if a > i32::MAX.into() && !has_fd && let name = bun_paths::Path::from(path.slice())
            && let Some(size) = size_of_regular(sys::stat(&name))
            && let Ok(opened) = sys::File::open(&name, sys::O::RDONLY | sys::O::CLOEXEC, 0) => read_slice(opened.fd(), size, a as u64, b, reply)?,
        b"readPart" => {
            let args = args::ReadFile { path: file(path), encoding: Encoding::Buffer, offset: a as u64, max_size: (b >= 0.0).then_some(b as u64), ..Default::default() };
            reply.either(fs.read_file(&args, SYNC)?);
        }
        b"readlink" => reply.either(fs.readlink(&args::Readlink { path, encoding: encoding() }, SYNC)?),
        b"realpath" => reply.either(fs.realpath_non_native(&args::Realpath { path, encoding: encoding() }, SYNC)?),
        b"realpathNative" => reply.either(fs.realpath(&args::Realpath { path, encoding: encoding() }, SYNC)?),
        b"rename" => fs.rename(&args::Rename { old_path: path, new_path: path_of(other)? }, SYNC)?,
        b"rm" => fs.rm(&args::Rm(removal(path)), SYNC)?,
        b"rmdir" => fs.rmdir(&removal(path), SYNC)?,
        b"stat" => reply.found(fs.stat(&stat(path), SYNC)?),
        b"statfs" => if let StatFS::Big(s) = fs.statfs(&args::StatFS { path, path_with_drive: None, stats_kind: StatsKind::Big }, SYNC)? {
            for x in [s._fstype, s._bsize, s._frsize, s._blocks, s._bfree, s._bavail, s._files, s._ffree] {
                reply.integer(x as u64);
            }
        },
        b"symlink" => fs.symlink(&args::Symlink { target_path: path_of(other)?, new_path: path }, SYNC)?,
        b"truncate" => fs.truncate(&args::Truncate { path: file(path), len: a as u64, flags: 0 }, SYNC)?,
        b"unlink" => fs.unlink(&args::Unlink { path }, SYNC)?,
        b"utimes" => fs.utimes(&args::Lutimes { path, atime, mtime }, SYNC)?,
        b"write" => {
            let rest = other.get(a as usize..).unwrap_or_default();
            let args = args::Write::of_bytes(fd, rest.get(..b as usize).unwrap_or(rest), (c >= 0.0).then_some(c as i64));
            reply.integer(fs.write(&args, SYNC)?.bytes_written);
        }
        b"writeBlob" => write_blob(&file(path), other, [a, b, c].map(|it| it != 0.0), reply)?,
        b"writeFile" => fs.write_file(&contents(path), SYNC)?,
        _ => return Err(sys::Error::from_code(E::ENOSYS, sys::Tag::open)),
    }
    Ok(())
}

/// Returns 0, or a negative errno with the name of the call and two paths as the reply.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticFiles__call(request: &mut Request, reply: &Reply) -> i32 {
    let Err(error) = run(request, reply) else {
        return 0;
    };
    reply.utf8(<&str>::from(error.syscall).as_bytes());
    reply.utf8(&error.path);
    reply.utf8(&error.dest);
    -i32::from(error.errno)
}

/// On the main thread, in front of each call.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticFiles__prepare(is_embedded: bool) {
    if is_embedded && bun_standalone_graph::Graph::get_ref().is_none() {
        let _ = bun_standalone_graph::Graph::from_executable();
    }
    node_fs::move_waiting_descriptors();
}

/// The count or a negative errno, for `static_tier/files.h`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticFiles__read(fd: i32, mut room: Lent<u8>) -> i64 {
    match node_fs::read_descriptor(
        Fd::from_native(fd),
        BorrowedBuf::from(room.get_mut()).unfilled(),
    ) {
        Ok(count) => count as i64,
        Err(error) => -i64::from(error.errno),
    }
}

#[repr(C)]
struct EmbeddedBytes(*const u8, usize);

/// The contents of an embedded file, for `static_tier/webassembly.h`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWasm__file(path: Lent<u8>, found: &mut EmbeddedBytes) {
    let graph = bun_standalone_graph::Graph::from_executable().and_then(Result::ok);
    if let Some(file) = graph.and_then(|graph| graph.find_ref(path.get())) {
        let contents = file.contents();
        *found = EmbeddedBytes(contents.as_ptr(), contents.len());
    }
}

/// The image of the engine's program, which has the code of its WebAssembly modules.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWasm__image(found: &mut EmbeddedBytes) {
    let graph = bun_standalone_graph::Graph::from_executable().and_then(Result::ok);
    if let Some(program) = graph.and_then(|graph| graph.compiled_program.as_ref()) {
        *found = EmbeddedBytes(program.image.as_ptr(), program.image.len());
    }
}

/// Whether the executable has no say about the path, for `static_tier/files.h`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticFiles__isOnlyOnDisk(path: Lent<u8>) -> bool {
    let path = path.get();
    !path.starts_with(b"/$bunfs")
        && !bun_standalone_graph::has_waiting_descriptors()
        && bun_standalone_graph::Graph::get_ref().is_none_or(|graph| !graph.may_answer_for(path))
}
