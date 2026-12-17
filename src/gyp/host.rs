//! What a process would have: other builds run in this one, so nothing here changes it.

use bstr::BStr;
use bun_core::{CStringList, ZStr, strings};
use bun_paths::Path;
use bun_spawn_sys::{SpawnOptions, Stdio};
use bun_sys::{E, Fd, File, Maybe, O};

use crate::error::{Budget, Result, gyp_error, unsupported};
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
    pub(crate) budget: Budget,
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

/// MAX_ARG_STRLEN, which counts the NUL.
const MAX_ARGUMENT_BYTES: usize = 128 * 1024;

/// Built into `sh`, and not quite like the programs of these names.
const SHELL_BUILTINS: [&[u8]; 6] = [b"echo", b"kill", b"printf", b"pwd", b"test", b"time"];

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

pub(crate) fn read_file(path: &ZStr) -> Maybe<Vec<u8>> {
    File::read_from(Fd::cwd(), path)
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

        // `sh` does this too. Compilers write it into the debug information.
        let real_cwd = realpath(&Path::from(cwd))?;
        let mut env = self.env.clone_with_allocator();
        let is_cwd = |pwd: &[u8]| {
            pwd.starts_with(b"/") && realpath(&Path::from(pwd)).is_ok_and(|it| it == real_cwd)
        };
        if !env.get(b"PWD").is_some_and(is_cwd) {
            env.put(b"PWD", &real_cwd);
        }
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

        let mut stdout = Vec::new();
        let read = pipe.map(|[read, write]| {
            drop(write);
            read.read_to_end_into(&mut stdout)
        });
        let status =
            bun_spawn_sys::posix_spawn::posix_spawn::wait4(child.pid, 0, None)?.status as i32;
        read.transpose()?;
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

    /// `sh -c command`, without `sh` if it can. A command that is too long goes into `script`.
    pub(crate) fn run_shell(
        &self,
        command: &[u8],
        cwd: &[u8],
        streams: Streams,
        script: Option<&ZStr>,
    ) -> Result<(Exit, Vec<u8>)> {
        if let Some(argv) = shell::simple_command(command)
            && let Some(name) = argv.first()
            && !SHELL_BUILTINS.contains(&name.as_slice())
            && let Some(program) = self.which(name, cwd)
        {
            match self.run(&program, &argv, cwd, streams) {
                // `sh` runs a script that has no `#!`, and has the usual words for the other cases.
                Err(crate::error::Error::Sys(err)) if err.syscall == bun_sys::Tag::posix_spawn => {}
                result => return result,
            }
        }
        let sh = bun_core::zstr!("/bin/sh");
        match script.filter(|_| command.len() >= MAX_ARGUMENT_BYTES) {
            Some(script) => {
                write_file(script, command)?;
                self.run(sh, &[sh.as_bytes(), script], cwd, streams)
            }
            None => self.run(sh, &[sh.as_bytes(), b"-c", command], cwd, streams),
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

/// `ln -f from to || (rm -rf to && cp -af from to)`
pub(crate) fn link_or_copy(from: &ZStr, to: &ZStr) -> Maybe<()> {
    let refused = |errno, path: &[u8]| {
        bun_sys::Error::from_code(errno, bun_sys::Tag::copyfile).with_path(path)
    };
    if bun_sys::Dir::open(to).is_ok() && !bun_sys::S::ISDIR(bun_sys::lstat(from)?.st_mode) {
        let inside = Path::from_parts(&[to, bun_paths::basename(from)]);
        if remove_file(&inside)
            .and_then(|()| bun_sys::link(from, &inside))
            .is_ok()
        {
            return Ok(());
        }
    }
    // As `rm` does.
    if matches!(bun_paths::basename(to), b"" | b"." | b"..") {
        return Err(refused(E::EINVAL, to));
    }
    let identity = |path: &ZStr| bun_sys::lstat(path).map(|stat| (stat.st_dev, stat.st_ino));
    if identity(to).is_ok_and(|to| identity(from).is_ok_and(|from| from == to)) {
        return Ok(());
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
