//! What a process would have: other builds run in this one, so nothing here changes it.

use std::sync::OnceLock;

use bstr::BStr;
use bun_core::{CStringList, ZStr, strings};
use bun_paths::Path;
use bun_spawn_sys::{SpawnOptions, Stdio};
use bun_sys::{E, Fd, File, Maybe, O};

use crate::error::{Result, gyp_error, spend, unsupported};
use crate::shell;

pub enum Output {
    Inherit,
    Ignore,
    /// Gets both streams.
    To(File),
}

impl Output {
    /// With the file to read afterwards.
    pub fn to_memfd() -> Option<(Self, File)> {
        if !bun_sys::can_use_memfd() {
            return None;
        }
        let flags = bun_sys::MemfdFlags::NonExecutable;
        let memfd = File::from_fd(bun_sys::memfd_create(c"node-gyp".into(), flags).ok()?);
        // The kernel does not lock the position of a memfd, and compilers write side by side.
        bun_sys::set_append(memfd.fd()).ok()?;
        let written = File::from_fd(bun_sys::dup(memfd.fd()).ok()?);
        Some((Self::To(written), memfd))
    }
}

pub(crate) struct Host {
    /// Without symlinks.
    pub(crate) cwd: Vec<u8>,
    pub(crate) env: bun_dotenv::Map,
    pub(crate) inherits_stdin: bool,
    pub(crate) output: Output,
    /// A `python3` that was taken for its name, and whether it works.
    pub(crate) unchecked_python: Option<(Path, OnceLock<bool>)>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Exit {
    Code(i32),
    Signal(i32),
}

impl core::fmt::Display for Exit {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match *self {
            Self::Code(code) => write!(f, "exit code {code}"),
            Self::Signal(signal) => match bun_sys::SignalCode(signal as u8).name() {
                Some(name) => f.write_str(name),
                None => write!(f, "signal {signal}"),
            },
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Streams {
    Show,
    CaptureStdout,
    CaptureStdoutQuietly,
}

const SH: &ZStr = bun_core::zstr!("/bin/sh");

/// MAX_ARG_STRLEN, which counts the NUL.
const MAX_ARGUMENT_BYTES: usize = 128 * 1024;

/// `sh` has a meaning of its own for words like `command` and `a=b`, and a package that is not trusted can put
/// programs of these names on the PATH.
fn is_program_in_every_shell(name: &[u8]) -> bool {
    const PROGRAMS: [&[u8]; 8] = [
        b"ar", b"cc", b"ccache", b"clang", b"gcc", b"node", b"python", b"python3",
    ];
    PROGRAMS.contains(&name)
        || (strings::index_of_any(name, b"/-+").is_some() && !strings::contains_char(name, b'='))
}

pub(crate) fn realpath(path: &ZStr) -> Maybe<Vec<u8>> {
    let mut buffer = bun_paths::path_buffer_pool::get();
    bun_sys::realpath(path, &mut buffer).map(<[u8]>::to_vec)
}

pub(crate) fn mtime(path: &ZStr) -> Option<(i64, i64)> {
    let time = bun_sys::stat_mtime(&bun_sys::stat(path).ok()?);
    Some((time.sec, time.nsec))
}

pub(crate) fn remove_file(path: &ZStr) -> Maybe<()> {
    match bun_sys::unlink(path) {
        Err(err) if err.get_errno() != E::ENOENT => Err(err),
        _ => Ok(()),
    }
}

/// Not the parents: if `bun install` removes the package during the build, it stays removed.
pub(crate) fn make_directory(path: &ZStr) -> Maybe<()> {
    match bun_sys::mkdir(path, 0o777) {
        Err(err) if err.get_errno() != E::EEXIST => Err(err),
        _ => Ok(()),
    }
}

fn read_to_end(file: &File) -> Maybe<Vec<u8>> {
    const LIMIT: usize = 64 << 20;
    let (mut contents, mut chunk) = (Vec::new(), [0; 16 << 10]);
    while contents.len() <= LIMIT {
        match file.read(&mut chunk)? {
            0 => {
                spend(contents.len());
                return Ok(contents);
            }
            len => contents.extend_from_slice(&chunk[..len]),
        }
    }
    Err(bun_sys::Error::from_code(E::EFBIG, bun_sys::Tag::read))
}

/// As `sh` does when it starts. Compilers write it into the debug information.
pub(crate) fn set_pwd(env: &mut bun_dotenv::Map, cwd: &[u8]) -> Maybe<()> {
    let real_cwd = realpath(&Path::from(cwd))?;
    let is_cwd = |pwd: &[u8]| {
        pwd.starts_with(b"/") && realpath(&Path::from(pwd)).is_ok_and(|it| it == real_cwd)
    };
    if !env.get(b"PWD").is_some_and(is_cwd) {
        env.put(b"PWD", &real_cwd);
    }
    Ok(())
}

pub(crate) fn read_file(path: &ZStr) -> Maybe<Vec<u8>> {
    read_to_end(&File::open(path, O::RDONLY | O::CLOEXEC, 0)?).map_err(|err| err.with_path(path))
}

pub(crate) fn write_file(path: &ZStr, contents: &[u8]) -> Maybe<()> {
    File::create(Fd::cwd(), path, true)?.write_all(contents)
}

/// Python's `os.path.join`.
pub(crate) fn join_path(a: &[u8], b: &[u8]) -> Vec<u8> {
    if b.starts_with(b"/") || a.is_empty() {
        return b.to_vec();
    }
    [a, b"/", b].concat()
}

/// Python's `os.path.normpath`.
pub(crate) fn normpath(path: &[u8]) -> Vec<u8> {
    bun_paths::without_trailing_sep(&Path::join(&[path])).to_vec()
}

impl Host {
    /// Leaves `..` to the kernel.
    pub(crate) fn path(&self, path: &[u8]) -> Path {
        Path::from(&join_path(&self.cwd, path))
    }

    pub(crate) fn resolve(&self, parts: &[&[u8]]) -> Path {
        let mut path = Path::from(&self.cwd);
        path.resolve_in_place(parts);
        path
    }

    pub(crate) fn exists(&self, path: &[u8]) -> bool {
        bun_sys::exists_z(&self.path(path))
    }

    /// gyp's `RelativePath`. Empty if they are the same.
    pub(crate) fn relative_path(&self, path: &[u8], relative_to: &[u8]) -> Vec<u8> {
        let real = |path: &[u8]| {
            let path = self.resolve(&[path]);
            let existing = bun_paths::ancestors(&path).find_map(|ancestor| {
                let real = realpath(&Path::from(ancestor)).ok()?;
                Some(Path::from_parts(&[&real, &path[ancestor.len()..]]))
            });
            existing.unwrap_or(path)
        };
        Path::relative(&real(relative_to), &real(path)).to_vec()
    }

    pub(crate) fn non_empty_env(&self, name: &[u8]) -> Option<&[u8]> {
        self.env.get(name).filter(|value| !value.is_empty())
    }

    pub(crate) fn home(&self) -> Result<&[u8]> {
        (self.non_empty_env(b"HOME")).ok_or_else(|| unsupported!("running without $HOME"))
    }

    pub(crate) fn expand_home(&self, path: &[u8]) -> Result<Vec<u8>> {
        match path.strip_prefix(b"~") {
            Some(rest) => Ok([self.home()?, rest].concat()),
            None => Ok(path.to_vec()),
        }
    }

    pub(crate) fn which(&self, program: &[u8], cwd: &[u8]) -> Option<Path> {
        bun_which::which(self.env.get(b"PATH").unwrap_or_default(), cwd, program)
    }

    fn print(&self, inherited: Fd, line: core::fmt::Arguments<'_>) {
        let file = match &self.output {
            Output::Inherit => File::borrow(&inherited),
            Output::Ignore => return,
            Output::To(file) => file,
        };
        // A reader that went away is no reason to stop the build.
        let _ = file.write_all(format!("{line}\n").as_bytes());
    }

    pub(crate) fn print_stdout(&self, line: core::fmt::Arguments<'_>) {
        self.print(Fd::stdout(), line);
    }

    pub(crate) fn print_stderr(&self, line: core::fmt::Arguments<'_>) {
        self.print(Fd::stderr(), line);
    }

    /// `cwd` is absolute.
    pub(crate) fn run(
        &self,
        program: &ZStr,
        argv: &[impl AsRef<[u8]>],
        cwd: &[u8],
        streams: Streams,
    ) -> Result<(Exit, Vec<u8>)> {
        let argv = CStringList::from_parts(argv.iter().map(|arg| [arg.as_ref()]));

        let mut env = self.env.clone_with_allocator();
        set_pwd(&mut env, cwd)?;
        let envp = env.to_envp();

        let shown = || match &self.output {
            Output::Inherit => Stdio::Inherit,
            Output::Ignore => Stdio::Ignore,
            Output::To(file) => Stdio::Pipe(file.fd()),
        };
        let pipe = match streams {
            Streams::Show => None,
            _ => Some(bun_sys::pipe()?.map(File::from_fd)),
        };
        let options = SpawnOptions {
            stdin: if self.inherits_stdin {
                Stdio::Inherit
            } else {
                Stdio::Ignore
            },
            stdout: (pipe.as_ref()).map_or_else(shown, |[_, write]| Stdio::Pipe(write.fd())),
            stderr: match streams {
                Streams::CaptureStdoutQuietly => Stdio::Ignore,
                _ => shown(),
            },
            cwd: cwd.into(),
            argv0: Some(program.into()),
            sync: true,
            can_block_entire_thread_to_reduce_cpu_usage_in_fast_path: true,
            // It is sent when this thread ends, which waits for the child.
            linux_pdeathsig: Some(bun_sys::SignalCode::SIGKILL.0),
            ..Default::default()
        };
        let child = bun_spawn_sys::spawn_process_posix(
            &options,
            argv.as_list(),
            Some(envp.as_list()),
        )
        .map_err(|err| gyp_error!("Could not run {}: {}", BStr::new(program), err.name()))??;

        let read = pipe.map(|[read, write]| {
            drop(write);
            read_to_end(&read)
        });
        if let Some(Err(_)) = read {
            bun_spawn_sys::ffi::kill(child.pid, libc::SIGKILL);
        }
        let status =
            bun_spawn_sys::posix_spawn::posix_spawn::wait4(child.pid, 0, None)?.status as i32;
        let stdout = read.transpose()?.unwrap_or_default();
        if strings::contains_char(&stdout, 0) {
            let program = BStr::new(program.as_bytes());
            return Err(unsupported!("a null byte in the output of {program}"));
        }
        let exit = if libc::WIFSIGNALED(status) {
            Exit::Signal(libc::WTERMSIG(status))
        } else {
            Exit::Code(libc::WEXITSTATUS(status))
        };
        Ok((exit, stdout))
    }

    /// `None` if it takes `sh` to run `command`.
    fn run_without_sh(
        &self,
        command: &[u8],
        cwd: &[u8],
        streams: Streams,
    ) -> Option<Result<(Exit, Vec<u8>)>> {
        let argv = shell::simple_command(command)?;
        let name = argv.first().filter(|it| is_program_in_every_shell(it))?;
        match self.run(&self.which(name, cwd)?, &argv, cwd, streams) {
            // `sh` runs a script that has no `#!`, and has the usual words for the other cases.
            Err(crate::error::Error::Sys(err)) if err.syscall == bun_sys::Tag::posix_spawn => None,
            result => Some(result),
        }
    }

    /// `sh -c command`
    pub(crate) fn capture_shell(&self, command: &[u8], cwd: &[u8]) -> Result<(Exit, Vec<u8>)> {
        let streams = Streams::CaptureStdout;
        (self.run_without_sh(command, cwd, streams))
            .unwrap_or_else(|| self.run(SH, &[SH.as_bytes(), b"-c", command], cwd, streams))
    }

    /// `sh -c command`. A command that is too long for that goes into `script`.
    pub(crate) fn run_shell(&self, command: &[u8], cwd: &[u8], script: &ZStr) -> Result<Exit> {
        let (exit, _) = match self.run_without_sh(command, cwd, Streams::Show) {
            Some(result) => result?,
            None if command.len() >= MAX_ARGUMENT_BYTES => {
                write_file(script, command)?;
                self.run(SH, &[SH.as_bytes(), script], cwd, Streams::Show)?
            }
            None => self.run(SH, &[SH.as_bytes(), b"-c", command], cwd, Streams::Show)?,
        };
        Ok(exit)
    }

    /// `None` if it does not run, or is too old.
    pub(crate) fn python_executable(&self, path: &ZStr) -> Option<Vec<u8>> {
        let code =
            "import sys; sys.stdout.write(sys.executable if sys.version_info >= (3, 6) else '')";
        let argv: [&[u8]; 3] = [path, b"-c", code.as_bytes()];
        let (_, stdout) = (self.run(path, &argv, &self.cwd, Streams::CaptureStdoutQuietly)).ok()?;
        Some(stdout.trim_ascii().to_vec()).filter(|it| !it.is_empty())
    }

    /// Most packages never run it, so it is only tried once a .gyp file refers to it.
    pub(crate) fn check_python(&self) -> Result<()> {
        match &self.unchecked_python {
            Some((path, works))
                if !works.get_or_init(|| self.python_executable(path).is_some()) =>
            {
                Err(unsupported!("the broken {}", BStr::new(path.as_bytes())))
            }
            _ => Ok(()),
        }
    }
}

pub(crate) fn touch(path: &ZStr) -> Maybe<()> {
    let now = || bun_sys::TimeLike {
        sec: 0,
        nsec: bun_sys::UTIME_NOW,
    };
    match bun_sys::utimens(path, now(), now()) {
        Err(err) if err.get_errno() == E::ENOENT => {
            File::open(path, O::WRONLY | O::CREAT | O::CLOEXEC, 0o666).map(drop)
        }
        result => result,
    }
}

/// `ln -f from to || (rm -rf to && cp -af from to)`, but it does not remove `from`.
pub(crate) fn link_or_copy(from: &ZStr, to: &ZStr) -> Maybe<()> {
    let refused = |errno, path: &[u8]| {
        bun_sys::Error::from_code(errno, bun_sys::Tag::copyfile).with_path(path)
    };
    let identity = |path: &ZStr| bun_sys::lstat(path).map(|stat| (stat.st_dev, stat.st_ino));
    let is_same = |a: &ZStr, b: &ZStr| identity(a).is_ok_and(|a| identity(b).is_ok_and(|b| a == b));
    if bun_sys::Dir::open(to).is_ok() && !bun_sys::S::ISDIR(bun_sys::lstat(from)?.st_mode) {
        let inside = Path::from_parts(&[to, bun_paths::basename(from)]);
        let link = || remove_file(&inside).and_then(|()| bun_sys::link(from, &inside));
        if is_same(from, &inside) || link().is_ok() {
            return Ok(());
        }
    }
    // As `rm` does.
    if matches!(bun_paths::basename(to), b"" | b"." | b"..") {
        return Err(refused(E::EINVAL, to));
    }
    if is_same(from, to) {
        return Ok(());
    }
    let parent = realpath(&Path::from(bun_paths::dirname_or_root(from)))?;
    if bun_paths::ancestors(&parent).any(|ancestor| is_same(&Path::from(ancestor), to)) {
        return Err(refused(E::EINVAL, to));
    }
    bun_sys::delete_tree_absolute(to)?;
    if bun_sys::link(from, to).is_ok() {
        return Ok(());
    }

    let mut pending = vec![(Path::from(from), Path::from(to))];
    let mut directories = Vec::new();
    let mut copy_of_root = None;
    while let Some((from, to)) = pending.pop() {
        let stat = bun_sys::lstat(&from)?;
        if bun_sys::S::ISDIR(stat.st_mode) {
            // Into itself.
            if copy_of_root == Some((stat.st_dev, stat.st_ino)) {
                return Err(refused(E::EINVAL, &from));
            }
            let mut entries = bun_sys::dir_iterator::iterate_owned(bun_sys::Dir::open(&from)?);
            while let Some(entry) = entries.next()? {
                let name = entry.name.slice_u8();
                pending.push((
                    Path::from_parts(&[&from, name]),
                    Path::from_parts(&[&to, name]),
                ));
            }
            bun_sys::mkdir(&to, 0o700)?;
            copy_of_root = copy_of_root.or_else(|| identity(&to).ok());
            directories.push((to, stat));
            continue;
        }
        if bun_sys::S::ISLNK(stat.st_mode) {
            let mut buffer = bun_paths::path_buffer_pool::get();
            let len = bun_sys::readlink(&from, &mut buffer[..])?;
            bun_sys::symlink(&Path::from(&buffer[..len]), &to)?;
        } else if bun_sys::S::ISREG(stat.st_mode) {
            let source = File::open(&from, O::RDONLY | O::CLOEXEC, 0)?;
            let copy = File::open(&to, O::WRONLY | O::CREAT | O::EXCL | O::CLOEXEC, 0o600)?;
            bun_sys::copy_file(source.fd(), copy.fd())?;
        } else {
            return Err(refused(E::ENOTSUP, &from));
        }
        copy_mode_and_time(&to, &stat)?;
    }
    (directories.iter().rev()).try_for_each(|(to, stat)| copy_mode_and_time(to, stat))
}

fn copy_mode_and_time(to: &ZStr, from: &bun_sys::Stat) -> Maybe<()> {
    let time = |time: bun_core::Timespec| bun_sys::TimeLike {
        sec: time.sec,
        nsec: time.nsec,
    };
    if !bun_sys::S::ISLNK(from.st_mode) {
        // Not setuid and setgid, because the owner is not copied.
        bun_sys::chmod(to, from.st_mode & 0o1777)?;
    }
    let (atime, mtime) = (bun_sys::stat_atime(from), bun_sys::stat_mtime(from));
    bun_sys::lutimens(to, time(atime), time(mtime))
}
