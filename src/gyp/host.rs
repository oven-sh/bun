//! What a process would have: other builds run in this one, so nothing here changes it.

use std::sync::OnceLock;

use bstr::BStr;
use bun_core::{CStringList, ZStr, strings};
use bun_paths::Path;
use bun_spawn::{SpawnOptions, SpawnResult, Stdio};
use bun_sys::{E, Fd, File, Maybe, O};

use crate::error::{Result, gyp_error, spend, unsupported};
use crate::value::Value;

pub enum Output {
    Inherit,
    Ignore,
    /// Both streams. Not a pipe, which only ends after the servers that some compilers start.
    Collect(File),
}

impl Output {
    pub fn collect_in(directory: &[u8]) -> Option<Self> {
        let name = format!(".{:x}", bun_core::fast_random());
        let path = Path::from_parts(&[directory, name.as_bytes()]);
        let flags = O::RDWR | O::CREAT | O::EXCL | O::APPEND | O::CLOEXEC;
        let file = File::open(&path, flags, 0o600).ok()?;
        bun_sys::unlink(&path).ok()?;
        Some(Self::Collect(file))
    }

    pub(crate) fn collected(&self) -> Vec<u8> {
        match self {
            Self::Collect(file) => (file.seek_to(0))
                .and_then(|()| file.read_to_end())
                .unwrap_or_default(),
            Self::Inherit | Self::Ignore => Vec::new(),
        }
    }
}

/// In place of one that was not found.
pub(crate) const PYTHON: &[u8] = b"python";

pub(crate) struct Host {
    /// As `process.cwd()` has it: without symlinks, except on Windows.
    pub(crate) cwd: Vec<u8>,
    pub(crate) env: bun_dotenv::Map,
    pub(crate) inherits_stdin: bool,
    pub(crate) output: Output,
    /// A `python3` that was taken for its name, and whether it works.
    #[cfg(unix)]
    pub(crate) unchecked_python: Option<(Path, OnceLock<bool>)>,
    #[cfg(windows)]
    pub(crate) default_python: OnceLock<Vec<u8>>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Exit {
    Code(u32),
    #[cfg(unix)]
    Signal(i32),
}

impl core::fmt::Display for Exit {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match *self {
            Self::Code(code) => write!(f, "exit code {code}"),
            #[cfg(unix)]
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

pub(crate) struct Invocation<'a> {
    pub(crate) program: &'a ZStr,
    pub(crate) argv: &'a [&'a [u8]],
    /// Absolute.
    pub(crate) cwd: &'a [u8],
    pub(crate) streams: Streams,
    pub(crate) exported: &'a [Variable],
    /// `argv` is joined with spaces, without quoting it.
    #[cfg(windows)]
    pub(crate) is_command_line: bool,
}

pub(crate) type Variable = (Vec<u8>, Vec<u8>);

#[cfg(unix)]
fn wait_for(child: &SpawnResult) -> Maybe<Exit> {
    let status = bun_spawn_sys::posix_spawn::posix_spawn::wait4(child.pid, 0, None)?.status as i32;
    Ok(if libc::WIFSIGNALED(status) {
        Exit::Signal(libc::WTERMSIG(status))
    } else {
        Exit::Code(libc::WEXITSTATUS(status) as u32)
    })
}

#[cfg(unix)]
fn kill(child: &SpawnResult) {
    bun_spawn_sys::ffi::kill(child.pid, libc::SIGKILL);
}

#[cfg(windows)]
fn handle_of(child: &SpawnResult) -> bun_sys::windows::HANDLE {
    use std::os::windows::io::AsRawHandle;
    (child.handle.as_ref()).map_or(bun_sys::windows::INVALID_HANDLE_VALUE, |it| {
        it.as_raw_handle()
    })
}

#[cfg(windows)]
fn wait_for(child: &SpawnResult) -> Maybe<Exit> {
    use bun_sys::windows;
    windows::kernel32::WaitForSingleObject(handle_of(child), windows::INFINITE);
    (windows::process::exit_code(handle_of(child)).map(Exit::Code))
        .map_err(|err| bun_sys::Error::from_win32(err, bun_sys::Tag::waitpid))
}

#[cfg(windows)]
fn kill(child: &SpawnResult) {
    let signal = bun_sys::SignalCode::SIGKILL.0.into();
    let _ = bun_sys::windows::process::kill(handle_of(child), signal);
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
#[cfg(unix)]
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
    if bun_paths::is_fully_qualified(b) || a.is_empty() {
        return b.to_vec();
    }
    if bun_paths::has_leading_sep(b) {
        return [bun_paths::volume(a), b].concat();
    }
    if bun_paths::has_trailing_sep(a) {
        return [a, b].concat();
    }
    [a, bun_paths::SEP_STR.as_bytes(), b].concat()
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

    /// What `process.cwd()` is in `directory`.
    pub(crate) fn as_process_cwd(&self, directory: &[u8]) -> Option<Vec<u8>> {
        if cfg!(windows) {
            return Some(self.resolve(&[directory]).to_vec());
        }
        realpath(&self.path(directory)).ok()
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
        let name = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
        (self.non_empty_env(name.as_bytes())).ok_or_else(|| unsupported!("running without ${name}"))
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
            Output::Collect(file) => file,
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
        self.invoke(&Invocation {
            program,
            argv: &Vec::from_iter(argv.iter().map(AsRef::as_ref)),
            cwd,
            streams,
            exported: &[],
            #[cfg(windows)]
            is_command_line: false,
        })
    }

    pub(crate) fn invoke(&self, invocation: &Invocation<'_>) -> Result<(Exit, Vec<u8>)> {
        let (program, cwd, streams) = (invocation.program, invocation.cwd, invocation.streams);
        let argv = CStringList::from_parts(invocation.argv.iter().map(|arg| [*arg]));

        let mut env = self.env.clone_with_allocator();
        for (name, value) in invocation.exported {
            env.put(name, value);
        }
        #[cfg(unix)]
        set_pwd(&mut env, cwd)?;
        let envp = env.to_envp();

        let shown = || match &self.output {
            Output::Inherit => Stdio::Inherit,
            Output::Ignore => Stdio::Ignore,
            Output::Collect(file) => Stdio::Pipe(file.fd()),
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
            #[cfg(windows)]
            verbatim_arguments: invocation.is_command_line,
            ..Default::default()
        };
        let child = bun_spawn::spawn_process(&options, argv.as_list(), Some(envp.as_list()))
            .map_err(|err| gyp_error!("Could not run {}: {}", BStr::new(program), err.name()))??;

        let read = pipe.map(|[read, write]| {
            drop(write);
            read_to_end(&read)
        });
        if let Some(Err(_)) = read {
            kill(&child);
        }
        let exit = wait_for(&child)?;
        let stdout = read.transpose()?.unwrap_or_default();
        if strings::contains_char(&stdout, 0) {
            let program = BStr::new(program.as_bytes());
            return Err(unsupported!("a null byte in the output of {program}"));
        }
        Ok((exit, stdout))
    }

    /// A package that is not trusted can have a bin of that name.
    pub(crate) fn which_python(&self, name: &[u8]) -> Option<Path> {
        let path = bun_which::strip_bin_dirs(self.env.get(b"PATH").unwrap_or_default());
        bun_which::which(&path, &self.cwd, name)
    }

    /// `None` if it does not run, or is too old.
    pub(crate) fn python_executable(&self, name: &[u8], options: &[&[u8]]) -> Option<Vec<u8>> {
        let path = self.which_python(name)?;
        let code = "import sys; sys.stdout.buffer.write(\
            sys.executable.encode('utf-8') if sys.version_info >= (3, 6) else b'')";
        let argv = [&[path.as_bytes()], options, &[b"-c", code.as_bytes()]].concat();
        match self.run(&path, &argv, &self.cwd, Streams::CaptureStdoutQuietly) {
            Ok((Exit::Code(0), stdout)) => {
                Some(stdout.trim_ascii().to_vec()).filter(|it| !it.is_empty())
            }
            _ => None,
        }
    }

    /// Most packages never run it, so it is only tried once a .gyp file refers to it. Returns the value for that.
    #[cfg(unix)]
    pub(crate) fn check_python(&self, value: Value) -> Result<Value> {
        match &self.unchecked_python {
            Some((path, works))
                if !works.get_or_init(|| self.python_executable(path, &[]).is_some()) =>
            {
                Err(unsupported!("the broken {}", BStr::new(path.as_bytes())))
            }
            _ => Ok(value),
        }
    }

    #[cfg(windows)]
    pub(crate) fn check_python(&self, value: Value) -> Result<Value> {
        Ok(match value {
            Value::Str(it) if *it == *PYTHON => self.default_python().into(),
            value => value,
        })
    }

    /// The name tells nothing: Windows has a `python.exe` that only points to its store.
    #[cfg(windows)]
    pub(crate) fn default_python(&self) -> &[u8] {
        let on_path: [(&[u8], &[&[u8]]); 3] =
            [(b"py.exe", &[b"-3"]), (b"python3", &[]), (PYTHON, &[])];
        let places: [(&[u8], &str, &str); 5] = [
            (b"LOCALAPPDATA", r"\Programs\Python", ""),
            (b"ProgramW6432", "", ""),
            (b"LOCALAPPDATA", r"\Programs\Python", "-32"),
            (b"ProgramW6432", "", "-32"),
            (b"ProgramFiles(x86)", "", "-32"),
        ];
        let installed = |version| {
            places.iter().find_map(|(variable, below, suffix)| {
                let rest = format!(r"{below}\Python{version}{suffix}\python.exe");
                let path = [self.non_empty_env(variable)?, rest.as_bytes()].concat();
                self.python_executable(&path, &[])
            })
        };
        self.default_python.get_or_init(|| {
            (on_path.into_iter())
                .find_map(|(name, options)| self.python_executable(name, options))
                .or_else(|| ["311", "310", "39", "38"].into_iter().find_map(installed))
                .unwrap_or_else(|| PYTHON.to_vec())
        })
    }
}
