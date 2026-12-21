//! Raw `spawn_process_posix` + option/result types — split out of
//! `bun_spawn::process` so the fd/action plumbing has no event-loop
//! dependency. `Process`/`Poller`/`WaiterThread`/`sync` stay in `bun_spawn`.

#[cfg(unix)]
use core::ffi::CStr;
#[cfg(unix)]
use core::sync::atomic::Ordering;
#[cfg(windows)]
use std::os::windows::io::{BorrowedHandle, OwnedHandle};

use bun_core::CStrRef;
#[cfg(target_os = "macos")]
use bun_core::Output;
#[cfg(unix)]
use bun_core::{CStrList, ZBox, ZStr};
#[cfg(windows)]
use bun_sys::windows::process::InheritedHandles;
use bun_sys::{self, Fd, File, PosixStat};

#[cfg(not(windows))]
use crate::posix_spawn::posix_spawn;
#[cfg(unix)]
use posix_spawn::{Actions as PosixSpawnActions, Attr as PosixSpawnAttr};

// ──────────────────────────────────────────────────────────────────────────
// PID / fd width aliases
// ──────────────────────────────────────────────────────────────────────────

#[cfg(unix)]
pub type PidT = libc::pid_t;
#[cfg(windows)]
pub type PidT = i32;

#[cfg(unix)]
pub type FdT = libc::c_int;

// ──────────────────────────────────────────────────────────────────────────
// Rusage — platform-uniform resource-usage struct
//
// One Bun-level type per target. On every Unix this is `libc::rusage` —
// the libc crate defines `rusage` on FreeBSD with
// the standard `ru_*` field names, so no hand-rolled FreeBSD struct is
// needed. On Windows it is the value-typed `WinRusage` below.
// ──────────────────────────────────────────────────────────────────────────

#[derive(Default, Clone, Copy)]
pub struct WinTimeval {
    pub(crate) sec: i64,
    pub(crate) usec: i64,
}

#[derive(Default, Clone, Copy)]
pub struct WinRusage {
    pub(crate) utime: WinTimeval,
    pub(crate) stime: WinTimeval,
    pub(crate) maxrss: u64,
    // ixrss, idrss, isrss, minflt, majflt, nswap: always zero — omitted
    pub(crate) inblock: u64,
    pub(crate) oublock: u64,
    // msgsnd, msgrcv, nsignals, nvcsw, nivcsw: always zero — omitted
}

#[cfg(windows)]
pub fn process_rusage(process: bun_sys::windows::HANDLE) -> WinRusage {
    let mut usage_info = Rusage::default();
    // We at least get process times
    if let Ok(times) = bun_sys::windows::GetProcessTimes(process) {
        // FILETIME is in 100-nanosecond ticks. 1 s = 10_000_000 ticks; 1 µs =
        // 10 ticks. A `ticks % 1_000_000` computation here would be
        // unit-mismatched (a 100-ns tick count modulo a microsecond
        // denominator): a 178 125 µs run (1_781_250 ticks) would report as
        // 781_250 µs, which is what tips the "does not use 100% cpu >
        // install" test (`cpuTime.total < 750_000`) on Windows aarch64.
        // Convert correctly: `(ticks % 10_000_000) / 10`.
        usage_info.stime.sec = (times.kernel / 10_000_000) as i64;
        usage_info.stime.usec = ((times.kernel % 10_000_000) / 10) as i64;
        usage_info.utime.sec = (times.user / 10_000_000) as i64;
        usage_info.utime.usec = ((times.user % 10_000_000) / 10) as i64;
    }
    let counters = bun_sys::windows::GetProcessIoCounters(process).unwrap_or_default();
    usage_info.inblock = counters.ReadOperationCount;
    usage_info.oublock = counters.WriteOperationCount;

    let Ok(memory) = bun_sys::windows::GetProcessMemoryInfo(process) else {
        return usage_info;
    };
    usage_info.maxrss = memory.PeakWorkingSetSize as u64;

    usage_info
}

#[cfg(windows)]
pub type Rusage = WinRusage;
#[cfg(unix)]
pub type Rusage = libc::rusage;

bun_core::impl_zeroable!(WinRusage);

#[inline]
pub fn rusage_zeroed() -> Rusage {
    bun_core::ffi::zeroed()
}

/// Platform-uniform field accessors over [`Rusage`]. The underlying alias has
/// divergent field names (`ru_*` on every Unix `libc::rusage`; bare names on
/// `WinRusage` with several always-zero/absent counters). This trait gives
/// JS-facing getters one cfg-free body with uniform names.
pub trait RusageFields {
    fn utime_sec(&self) -> i64;
    fn utime_usec(&self) -> i64;
    fn stime_sec(&self) -> i64;
    fn stime_usec(&self) -> i64;
    fn maxrss(&self) -> f64;
    fn ixrss(&self) -> f64;
    fn nswap(&self) -> f64;
    fn inblock(&self) -> f64;
    fn oublock(&self) -> f64;
    fn msgsnd(&self) -> f64;
    fn msgrcv(&self) -> f64;
    fn nsignals(&self) -> f64;
    fn nvcsw(&self) -> f64;
    fn nivcsw(&self) -> f64;
}

#[cfg(unix)]
impl RusageFields for libc::rusage {
    // `tv_sec`/`tv_usec` are `i64` on linux but `i32` on darwin (`suseconds_t`);
    // the `as i64` is required for the latter and a no-op on the former.
    #[inline]
    fn utime_sec(&self) -> i64 {
        self.ru_utime.tv_sec
    }
    #[inline]
    fn utime_usec(&self) -> i64 {
        self.ru_utime.tv_usec as i64
    }
    #[inline]
    fn stime_sec(&self) -> i64 {
        self.ru_stime.tv_sec
    }
    #[inline]
    fn stime_usec(&self) -> i64 {
        self.ru_stime.tv_usec as i64
    }
    /// Bytes. `ru_maxrss` is bytes on Apple platforms but kilobytes on
    /// Linux/BSD.
    #[inline]
    fn maxrss(&self) -> f64 {
        if cfg!(target_vendor = "apple") {
            self.ru_maxrss as f64
        } else {
            (self.ru_maxrss as f64) * 1024.0
        }
    }
    #[inline]
    fn ixrss(&self) -> f64 {
        self.ru_ixrss as f64
    }
    #[inline]
    fn nswap(&self) -> f64 {
        self.ru_nswap as f64
    }
    #[inline]
    fn inblock(&self) -> f64 {
        self.ru_inblock as f64
    }
    #[inline]
    fn oublock(&self) -> f64 {
        self.ru_oublock as f64
    }
    #[inline]
    fn msgsnd(&self) -> f64 {
        self.ru_msgsnd as f64
    }
    #[inline]
    fn msgrcv(&self) -> f64 {
        self.ru_msgrcv as f64
    }
    #[inline]
    fn nsignals(&self) -> f64 {
        self.ru_nsignals as f64
    }
    #[inline]
    fn nvcsw(&self) -> f64 {
        self.ru_nvcsw as f64
    }
    #[inline]
    fn nivcsw(&self) -> f64 {
        self.ru_nivcsw as f64
    }
}

impl RusageFields for WinRusage {
    #[inline]
    fn utime_sec(&self) -> i64 {
        self.utime.sec
    }
    #[inline]
    fn utime_usec(&self) -> i64 {
        self.utime.usec
    }
    #[inline]
    fn stime_sec(&self) -> i64 {
        self.stime.sec
    }
    #[inline]
    fn stime_usec(&self) -> i64 {
        self.stime.usec
    }
    #[inline]
    fn maxrss(&self) -> f64 {
        self.maxrss as f64
    }
    // These counters do not exist on Windows — always zero.
    #[inline]
    fn ixrss(&self) -> f64 {
        0.0
    }
    #[inline]
    fn nswap(&self) -> f64 {
        0.0
    }
    #[inline]
    fn inblock(&self) -> f64 {
        self.inblock as f64
    }
    #[inline]
    fn oublock(&self) -> f64 {
        self.oublock as f64
    }
    #[inline]
    fn msgsnd(&self) -> f64 {
        0.0
    }
    #[inline]
    fn msgrcv(&self) -> f64 {
        0.0
    }
    #[inline]
    fn nsignals(&self) -> f64 {
        0.0
    }
    #[inline]
    fn nvcsw(&self) -> f64 {
        0.0
    }
    #[inline]
    fn nivcsw(&self) -> f64 {
        0.0
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Spawn option / result types
// ──────────────────────────────────────────────────────────────────────────

pub struct SpawnOptions<'a> {
    pub stdin: Stdio,
    pub stdout: Stdio,
    pub stderr: Stdio,
    pub ipc: Option<Fd>,
    pub extra_fds: Box<[Stdio]>,
    pub cwd: Box<[u8]>,
    pub detached: bool,
    /// Run the child as this user id (`setuid` after fork, `ENOTSUP` on Windows, like Node).
    pub uid: Option<u32>,
    /// Run the child as this group id (`setgid` after fork, `ENOTSUP` on Windows, like Node).
    pub gid: Option<u32>,
    pub argv0: Option<CStrRef<'a>>,
    pub stream: bool,
    pub sync: bool,
    pub can_block_entire_thread_to_reduce_cpu_usage_in_fast_path: bool,
    /// Apple Extension: If this bit is set, rather
    /// than returning to the caller, posix_spawn(2)
    /// and posix_spawnp(2) will behave as a more
    /// featureful execve(2).
    pub use_execve_on_macos: bool,
    /// If we need to call `socketpair()`, this
    /// sets SO_NOSIGPIPE when true.
    ///
    /// If false, this avoids setting SO_NOSIGPIPE
    /// for stdout. This is used to preserve
    /// consistent shell semantics.
    pub no_sigpipe: bool,
    /// setpgid(0, 0) in the child so it leads its own process group. The parent
    /// can then `kill(-pid, sig)` to signal the child and all its descendants.
    /// Not exposed to JS yet.
    pub new_process_group: bool,
    /// PTY slave fd for controlling terminal setup (-1 if not using PTY).
    pub pty_slave_fd: i32,
    /// Linux only. When non-null, the child sets PR_SET_PDEATHSIG to this
    /// signal between vfork and exec in posix_spawn_bun, so the kernel kills
    /// it when the spawning thread dies. When null, defaults to SIGKILL if
    /// no-orphans mode is enabled (see `ParentDeathWatchdog`), else 0 (no
    /// PDEATHSIG). Not exposed to JS yet.
    pub linux_pdeathsig: Option<u8>,
    /// Linux only. Directory fd of a cgroup the child starts inside
    /// (`CLONE_INTO_CGROUP`, else a pre-exec write to `tasks` or `cgroup.procs`). Caller owns the fd.
    pub cgroup_fd: Option<Fd>,
    #[cfg(windows)]
    pub verbatim_arguments: bool,
    #[cfg(windows)]
    pub hide_window: bool,
    /// ConPTY supplies stdin, stdout and stderr.
    #[cfg(windows)]
    pub pseudoconsole: Option<&'a bun_sys::windows::PseudoConsole>,
    #[cfg(windows)]
    pub job: Option<BorrowedHandle<'a>>,
    /// `All` is for commands that only run other commands, one spawn at a time.
    #[cfg(windows)]
    pub inherited_handles: InheritedHandles,
}

impl SpawnOptions<'_> {
    /// Empties the files that stdout and stderr are redirected to, as `>` does in a shell. `program` is what the child executes.
    ///
    /// Right before the start, and not if that is certain to fail. The child reports why, since it opens the files itself. A file that is in use keeps its content: `/dev/stdout` can be the log of this process.
    #[cfg(unix)]
    fn empty_output_files(&self, program: &CStr) {
        let stdio = [&self.stdout, &self.stderr].into_iter();
        let mut outputs: Vec<_> = stdio
            .filter_map(|stdio| self.stat_path(stdio))
            .filter(|(_, found)| has_content(found))
            .collect();
        if outputs.is_empty() {
            return;
        }
        let inputs = core::iter::once(&self.stdin).chain(&*self.extra_fds);
        let in_use = self.files_in_use(inputs.filter_map(|stdio| Some(self.stat_path(stdio)?.1)));
        outputs.retain(|(_, found)| !in_use.contains(&(found.dev, found.ino)));
        if outputs.is_empty() || !self.can_start(program) {
            return;
        }
        for (path, found) in outputs {
            let flags = bun_sys::O::WRONLY | bun_sys::O::NONBLOCK | bun_sys::O::NOCTTY;
            if let Ok(file) = File::open(&path, flags | bun_sys::O::CLOEXEC, 0)
                && let Ok(opened) = file.stat().map(|stat| PosixStat::init(&stat))
                && (opened.dev, opened.ino) == (found.dev, found.ino)
            {
                let _ = bun_sys::ftruncate(file.fd(), 0);
            }
        }
    }

    /// Returns false if it is certain that the child will not find its directory, the program or one of its files.
    #[cfg(unix)]
    fn can_start(&self, program: &CStr) -> bool {
        // The child has changed its directory by the time it looks for the program.
        let in_cwd = |path: &[u8]| match self.cwd.is_empty() || path.starts_with(b"/") {
            true => ZBox::from_bytes(path),
            false => ZBox::from_bytes([&self.cwd[..], b"/", path].concat()),
        };
        let stdio = [&self.stdout, &self.stderr].map(|stdio| (stdio, bun_sys::O::WRONLY));
        let extra = self.extra_fds.iter();
        let mut files = (stdio.into_iter()).chain(extra.map(|stdio| (stdio, bun_sys::O::RDWR)));
        bun_sys::stat(&in_cwd(b".")).is_ok()
            && files.all(|(stdio, access)| match stdio {
                Stdio::Path(path) => can_open(&self.path_in_child(path), access),
                Stdio::Pipe(fd) => bun_sys::get_fcntl_flags(*fd).is_ok(),
                _ => true,
            })
            && bun_sys::stat(&in_cwd(program.to_bytes())).is_ok_and(|stat| {
                let mode = stat.st_mode as bun_sys::Mode;
                bun_sys::is_regular_file(mode) && mode & 0o111 != 0
            })
    }

    /// Those of the opened files for stdout and stderr that `>` would empty in a shell. `files` has the index of the descriptor for each.
    #[cfg(windows)]
    pub fn files_to_empty(&self, files: Vec<(usize, File)>) -> Vec<File> {
        let stat = |file: &File| Some(PosixStat::init(&file.stat().ok()?));
        let (mut outputs, inputs): (Vec<_>, Vec<_>) = files
            .into_iter()
            .partition(|(index, _)| matches!(index, 1 | 2));
        outputs.retain(|(_, file)| stat(file).is_some_and(|found| has_content(&found)));
        if !outputs.is_empty() {
            let in_use = self.files_in_use(inputs.iter().filter_map(|(_, file)| stat(file)));
            outputs.retain(|(_, file)| {
                stat(file).is_some_and(|found| !in_use.contains(&(found.dev, found.ino)))
            });
        }
        outputs.into_iter().map(|(_, file)| file).collect()
    }

    /// Whether stdout and stderr are the same path. They are opened once then, so that neither writes over the other.
    pub fn shares_output_file(&self) -> bool {
        matches!((&self.stdout, &self.stderr), (Stdio::Path(stdout), Stdio::Path(stderr)) if stdout == stderr)
    }

    /// The device and inode of each file that the child reads, which are `inputs`, or that a descriptor of this process is open for.
    fn files_in_use(&self, inputs: impl Iterator<Item = PosixStat>) -> Vec<(u64, u64)> {
        let stat_fd = |fd| Some(PosixStat::init(&bun_sys::fstat(fd).ok()?));
        let own = [Fd::stdin(), Fd::stdout(), Fd::stderr()].map(stat_fd);
        let stdio = [&self.stdin, &self.stdout, &self.stderr].into_iter();
        let given = stdio.chain(&*self.extra_fds).map(|stdio| match stdio {
            Stdio::Pipe(fd) => stat_fd(*fd),
            _ => None,
        });
        let found = own.into_iter().chain(given).flatten().chain(inputs);
        found.map(|stat| (stat.dev, stat.ino)).collect()
    }

    #[cfg(unix)]
    fn stat_path(&self, stdio: &Stdio) -> Option<(ZBox, PosixStat)> {
        let Stdio::Path(path) = stdio else {
            return None;
        };
        let path = self.path_in_child(path);
        let stat = PosixStat::init(&bun_sys::stat(&path).ok()?);
        Some((path, stat))
    }

    /// The path of the file that the child gets for `path`. A relative one is in the child's directory only if it is opened after the `chdir()`.
    #[cfg(unix)]
    fn path_in_child(&self, path: &[u8]) -> ZBox {
        let is_opened_in_cwd =
            !posix_spawn::uses_system_spawn(self.pty_slave_fd, self.uid, self.gid);
        match is_opened_in_cwd && !self.cwd.is_empty() && !path.starts_with(b"/") {
            true => ZBox::from_bytes([&self.cwd[..], b"/", path].concat()),
            false => ZBox::from_bytes(path),
        }
    }

    /// Fails if the file for stdin cannot be read. The child opens it itself, and its error would not tell the file from the command.
    #[cfg(unix)]
    fn check_stdin_file(&self) -> bun_sys::Result<()> {
        let Stdio::Path(path) = &self.stdin else {
            return Ok(());
        };
        let path = self.path_in_child(path);
        let stat = bun_sys::stat(&path).map_err(|err| {
            let has_cwd =
                self.cwd.is_empty() || bun_sys::stat(&ZBox::from_bytes(&self.cwd)).is_ok();
            let missing = if has_cwd { path.as_bytes() } else { &self.cwd };
            err.with_path_and_syscall(missing, bun_sys::Tag::open)
        })?;
        let stat = PosixStat::init(&stat);
        match bun_sys::kind_from_mode(stat.mode as bun_sys::Mode) {
            bun_sys::FileKind::Directory => {
                let err = bun_sys::Error::from_code(bun_sys::E::EISDIR, bun_sys::Tag::read);
                Err(err.with_path(path.as_bytes()))
            }
            bun_sys::FileKind::File => {
                File::open(&path, bun_sys::O::RDONLY | bun_sys::O::CLOEXEC, 0)
                    .map(drop)
                    .map_err(|err| err.with_path(path.as_bytes()))
            }
            // To open a FIFO would let its writer go on.
            _ => Ok(()),
        }
    }
}

fn has_content(stat: &PosixStat) -> bool {
    stat.size > 0 && bun_sys::kind_from_mode(stat.mode as bun_sys::Mode) == bun_sys::FileKind::File
}

/// Whether the child can open the file for its output. Creates a missing one, as the child would.
#[cfg(unix)]
fn can_open(path: &ZStr, access: i32) -> bool {
    let mode = match access {
        bun_sys::O::RDWR => libc::R_OK | libc::W_OK,
        _ => libc::W_OK,
    };
    let is_folder = |stat: bun_sys::Stat| bun_sys::S::ISDIR(stat.st_mode as _);
    if bun_sys::access(path, mode).is_ok() {
        return !bun_sys::stat(path).is_ok_and(is_folder);
    }
    // Only now, since closing a file drops the `fcntl()` locks that this process has on it. `access()` can be wrong about a network folder.
    let flags = access | bun_sys::O::CREAT | bun_sys::O::NONBLOCK | bun_sys::O::NOCTTY;
    File::open(path, flags | bun_sys::O::CLOEXEC, 0o664).is_ok()
}

impl Default for SpawnOptions<'_> {
    fn default() -> Self {
        Self {
            stdin: Stdio::Inherit,
            stdout: Stdio::Inherit,
            stderr: Stdio::Inherit,
            ipc: None,
            extra_fds: Box::default(),
            cwd: Box::default(),
            detached: false,
            uid: None,
            gid: None,
            argv0: None,
            stream: true,
            sync: false,
            can_block_entire_thread_to_reduce_cpu_usage_in_fast_path: false,
            use_execve_on_macos: false,
            no_sigpipe: true,
            new_process_group: false,
            pty_slave_fd: -1,
            linux_pdeathsig: None,
            cgroup_fd: None,
            #[cfg(windows)]
            verbatim_arguments: false,
            #[cfg(windows)]
            hide_window: true,
            #[cfg(windows)]
            pseudoconsole: None,
            #[cfg(windows)]
            job: None,
            #[cfg(windows)]
            inherited_handles: InheritedHandles::Explicit(None),
        }
    }
}

/// `bun.jsc.Subprocess.StdioKind` — defined here (not in `subprocess`) to keep
/// the spawn-sys layer leaf. Re-exported up through `bun_spawn::process` →
/// `bun_runtime::api::{bun_process, JscSubprocess}` → `shell::subproc`.
///
/// `EnumSetType` is load-bearing for `Subprocess::closed`.
/// (`EnumSetType` auto-supplies `Copy + Clone + Eq + PartialEq`; do not add
/// `#[repr(u8)]` — the derive forbids it, and no caller casts `as u8`.)
#[derive(enumset::EnumSetType, Debug)]
#[enumset(repr = "u8")]
pub enum StdioKind {
    Stdin,
    Stdout,
    Stderr,
}

impl StdioKind {
    #[inline]
    pub fn to_fd(self) -> Fd {
        match self {
            StdioKind::Stdin => Fd::stdin(),
            StdioKind::Stdout => Fd::stdout(),
            StdioKind::Stderr => Fd::stderr(),
        }
    }
}

#[derive(Clone, Copy)]
pub struct Dup2 {
    pub out: StdioKind,
    pub to: StdioKind,
}

pub enum Stdio {
    Path(Box<[u8]>),
    Inherit,
    Ignore,
    Buffer,
    /// Like `Buffer`, and only valid in `extra_fds`.
    SocketFd,
    Ipc,
    Pipe(Fd),
    // TODO: remove this entry, it doesn't seem to be used
    Dup2(Dup2),
}

#[derive(Default)]
pub struct SpawnResult {
    pub pid: PidT,
    #[cfg(any(target_os = "linux", target_os = "android"))]
    pub pidfd: Option<File>,
    #[cfg(windows)]
    pub handle: Option<OwnedHandle>,
    /// The parent's end of a [`Stdio::Buffer`].
    pub stdin: Option<File>,
    pub stdout: Option<File>,
    pub stderr: Option<File>,
    pub extra_pipes: Vec<ExtraPipe>,
    pub memfds: [bool; 3],
    // ESRCH can happen when requesting the pidfd
    pub has_exited: bool,
}

/// Entry in `extra_pipes` for a stdio slot at index >= 3.
pub enum ExtraPipe {
    /// We created this fd (e.g. socketpair for `"pipe"`).
    OwnedFd(File),
    /// The caller supplied this fd in the stdio array; expose it via
    /// `Subprocess.stdio[N]` but never close it — the caller retains ownership.
    UnownedFd(Fd),
    /// Nothing to expose for this slot (`"ignore"`, `"inherit"`, a path, or
    /// the IPC channel after ownership has been transferred to uSockets).
    Unavailable,
}

impl ExtraPipe {
    pub fn fd(&self) -> Fd {
        match self {
            ExtraPipe::OwnedFd(file) => file.fd(),
            ExtraPipe::UnownedFd(fd) => *fd,
            ExtraPipe::Unavailable => Fd::INVALID,
        }
    }

    pub fn into_raw(self) -> Fd {
        match self {
            ExtraPipe::OwnedFd(file) => file.into_raw(),
            other => other.fd(),
        }
    }

    pub fn into_owned(self) -> Option<File> {
        match self {
            ExtraPipe::OwnedFd(file) => Some(file),
            _ => None,
        }
    }

    /// Whoever is told the number closes the descriptor from now on.
    pub fn release_to_caller(&mut self) {
        *self = match core::mem::replace(self, ExtraPipe::Unavailable) {
            ExtraPipe::OwnedFd(file) => ExtraPipe::UnownedFd(file.into_raw()),
            other => other,
        };
    }
}

impl SpawnResult {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn pidfd_flags_for_linux() -> u32 {
        // PIDFD_NONBLOCK is only supported on kernel 5.10+ (the EINVAL retry
        // in `pifd_from_pid` still covers misdetection by retrying with 0).
        let kernel = bun_core::linux_kernel_version();
        if (kernel.major, kernel.minor) >= (5, 10) {
            bun_sys::O::NONBLOCK as u32
        } else {
            0
        }
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    pub(crate) fn pifd_from_pid(&mut self) -> bun_sys::Result<File> {
        if crate::waiter_thread_flag::get() {
            return Err(bun_sys::Error::from_code(
                bun_sys::E::ENOSYS,
                bun_sys::Tag::pidfd_open,
            ));
        }

        let pidfd_flags = Self::pidfd_flags_for_linux();

        let attempt = 'brk: {
            let rc = bun_sys::pidfd_open(self.pid, pidfd_flags);
            if let Err(e) = &rc {
                if e.get_errno() == bun_sys::E::EINVAL {
                    // Retry once, incase they don't support PIDFD_NONBLOCK.
                    break 'brk bun_sys::pidfd_open(self.pid, 0);
                }
            }
            rc
        };
        match attempt {
            Err(err) => {
                match err.get_errno() {
                    // seccomp filters can be used to block this system call or pidfd's altogether
                    // https://github.com/moby/moby/issues/42680
                    // so let's treat a bunch of these as actually meaning we should use the waiter thread fallback instead.
                    bun_sys::E::ENOSYS
                    // EOPNOTSUPP == ENOTSUP on Linux (both 95).
                    | bun_sys::E::ENOTSUP
                    | bun_sys::E::EPERM
                    | bun_sys::E::EACCES
                    | bun_sys::E::EINVAL => {
                        crate::waiter_thread_flag::set();
                        return Err(err);
                    }

                    // No such process can happen if it exited between the time we got the pid and called pidfd_open
                    // Until we switch to CLONE_PIDFD, this needs to be handled separately.
                    bun_sys::E::ESRCH => {}

                    // The spawn fails below. Kill first: a child that waits on a pipe this process holds would block wait4 forever.
                    _ => {
                        // `self.pid` is the un-reaped child posix_spawn just returned.
                        crate::ffi::kill(self.pid, libc::SIGKILL);
                        let _ = posix_spawn::wait4(self.pid, 0, None);
                    }
                }
                Err(err)
            }
            Ok(fd) => Ok(File::from_fd(fd)),
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// spawn_process_posix — the fd/action plumbing + posix_spawn call
// ──────────────────────────────────────────────────────────────────────────

// Apple `<spawn.h>` extensions not exported by the `libc` crate.
#[cfg(target_os = "macos")]
const POSIX_SPAWN_CLOEXEC_DEFAULT: i32 = 0x4000; // _POSIX_SPAWN_CLOEXEC_DEFAULT
#[cfg(target_os = "macos")]
const POSIX_SPAWN_SETEXEC: i32 = 0x0040; // POSIX_SPAWN_SETEXEC

/// What `spawn_process_posix` does to descriptors once the child has them.
#[cfg(unix)]
struct PosixSpawnFdGuard {
    to_set_cloexec: Vec<Fd>,
    to_close_at_end: Vec<File>,
}

#[cfg(unix)]
impl PosixSpawnFdGuard {
    /// File actions run in slot order, so an earlier slot's `close`/`dup2` would hit a `dup2` source numbered at or below `max_slot`; dup it above every slot first, like libuv.
    fn source_above_slots(&mut self, max_slot: i32, src: Fd) -> bun_sys::Result<Fd> {
        if src.native() > max_slot {
            return Ok(src);
        }
        let moved = bun_sys::dup_at_least(src, max_slot + 1)?;
        self.to_close_at_end.push(File::from_fd(moved));
        Ok(moved)
    }
}

#[cfg(unix)]
impl Drop for PosixSpawnFdGuard {
    fn drop(&mut self) {
        for fd in self.to_set_cloexec.iter() {
            let _ = bun_sys::set_close_on_exec(*fd);
        }
    }
}

/// Without `envp`, the child inherits the environment of this process.
#[cfg(unix)]
pub fn spawn_process_posix(
    options: &SpawnOptions<'_>,
    argv: CStrList<'_>,
    envp: Option<CStrList<'_>>,
) -> crate::Result<bun_sys::Result<SpawnResult>> {
    bun_analytics::features::spawn.fetch_add(1, Ordering::Relaxed);
    let mut actions = PosixSpawnActions::init();

    let mut attr = PosixSpawnAttr::init();

    // libc 0.2.x exposes the `POSIX_SPAWN_SETSIG*` flags for glibc/musl/macOS
    // but not for Android. Bionic's `<spawn.h>` uses the same values as glibc
    // (`0x04`/`0x08`) — they're POSIX-mandated bit flags, not OS-specific.
    #[cfg(not(target_os = "android"))]
    let (setsigdef, setsigmask) = (libc::POSIX_SPAWN_SETSIGDEF, libc::POSIX_SPAWN_SETSIGMASK);
    #[cfg(target_os = "android")]
    let (setsigdef, setsigmask) = (0x04_i32, 0x08_i32);
    let flags: i32 = {
        #[cfg(any(target_os = "linux", target_os = "android", target_os = "macos"))]
        let mut f: i32 = setsigdef | setsigmask;
        #[cfg(not(any(target_os = "linux", target_os = "android", target_os = "macos")))]
        let f: i32 = setsigdef | setsigmask;

        #[cfg(target_os = "macos")]
        {
            f |= POSIX_SPAWN_CLOEXEC_DEFAULT;

            if options.use_execve_on_macos {
                f |= POSIX_SPAWN_SETEXEC;

                if matches!(options.stdin, Stdio::Buffer)
                    || matches!(options.stdout, Stdio::Buffer)
                    || matches!(options.stderr, Stdio::Buffer)
                {
                    Output::panic(format_args!(
                        "Internal error: stdin, stdout, and stderr cannot be buffered when use_execve_on_macos is true",
                    ));
                }
            }
        }

        if options.detached {
            #[cfg(any(target_os = "linux", target_os = "android"))]
            {
                // glibc/musl/bionic <spawn.h> all define POSIX_SPAWN_SETSID as 0x80;
                // the libc crate only exposes it for `target_os = "linux"`.
                f |= 0x80;
            }
            #[cfg(target_os = "macos")]
            {
                // Darwin <spawn.h>: 0x0400 (libc crate omits the constant).
                f |= 0x0400;
            }
            attr.detached = true;
        }
        f
    };

    // Pass PTY slave fd to attr for controlling terminal setup
    attr.pty_slave_fd = options.pty_slave_fd;
    attr.new_process_group = options.new_process_group;
    attr.uid = options.uid;
    attr.gid = options.gid;
    attr.cgroup_fd = options.cgroup_fd.map_or(-1, |fd| fd.native());

    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        // Explicit per-spawn value wins; otherwise no-orphans mode defaults
        // every child to SIGKILL-on-parent-death so non-Bun descendants are
        // covered without relying on env-var inheritance, and the prctl happens
        // in the vfork child before exec so there's no startup race.
        attr.linux_pdeathsig = if let Some(sig) = options.linux_pdeathsig {
            i32::from(sig)
        } else if crate::pdeathsig::should_default() {
            libc::SIGKILL
        } else {
            0
        };
    }

    if !options.cwd.is_empty() {
        actions.chdir(&options.cwd)?;
    }
    let mut spawned = SpawnResult::default();
    let mut extra_fds: Vec<ExtraPipe> = Vec::new();
    // Declared after `spawned`, so that it drops while the memfds are open.
    let mut cleanup = PosixSpawnFdGuard {
        to_set_cloexec: Vec::new(),
        to_close_at_end: Vec::new(),
    };

    attr.set(flags as _);
    attr.reset_signals();

    // Highest child fd that a file action targets: stderr, or the last extra slot.
    let Ok(max_slot) = FdT::try_from(2 + options.extra_fds.len()) else {
        return Ok(Err(bun_sys::Error::from_code(
            bun_sys::E::EMFILE,
            bun_sys::Tag::posix_spawn,
        )));
    };

    if let Some(ipc) = options.ipc {
        actions.inherit(ipc);
    }

    let stdio_options: [&Stdio; 3] = [&options.stdin, &options.stdout, &options.stderr];
    // Probed before this function creates any fd: a socketpair end can land on a closed slot number and make that slot look open.
    let inherits_closed_fd = |stdio: &Stdio, slot: usize| {
        matches!(stdio, Stdio::Inherit)
            && bun_sys::get_fcntl_flags(Fd::from_native(slot as FdT)).is_err()
    };
    let closed_stdio: [bool; 3] = core::array::from_fn(|i| inherits_closed_fd(stdio_options[i], i));
    if options
        .extra_fds
        .iter()
        .enumerate()
        .any(|(i, stdio)| inherits_closed_fd(stdio, 3 + i))
    {
        return Ok(Err(bun_sys::Error::from_code(
            bun_sys::E::EBADF,
            bun_sys::Tag::posix_spawn,
        )));
    }
    if let Err(err) = options.check_stdin_file() {
        return Ok(Err(err));
    }

    // Reshaped for borrowck: we
    // index spawned.{stdin,stdout,stderr} via a helper closure.
    let mut dup_stdout_to_stderr: bool = false;

    // The label is only referenced from the Linux memfd fast-path below.
    #[cfg_attr(
        not(any(target_os = "linux", target_os = "android")),
        allow(unused_labels)
    )]
    'stdio: for (i, fileno) in [0, 1, 2].map(Fd::from_native).into_iter().enumerate() {
        let flag = if i == 0 {
            bun_sys::O::RDONLY
        } else {
            bun_sys::O::WRONLY
        };

        match stdio_options[i] {
            Stdio::Dup2(dup2) => {
                // This is a hack to get around the ordering of the spawn actions.
                // If stdout is set so that it redirects to stderr, the order of actions will be like this:
                // 0. dup2(stderr, stdout) - this makes stdout point to stderr
                // 1. setup stderr (will make stderr point to write end of `stderr_pipe_fds`)
                // This is actually wrong, 0 will execute before 1 so stdout ends up writing to stderr instead of the pipe
                // So we have to instead do `dup2(stderr_pipe_fd[1], stdout)`
                // Right now we only allow one output redirection so it's okay.
                if i == 1 && dup2.to == StdioKind::Stderr {
                    dup_stdout_to_stderr = true;
                } else {
                    actions.dup2(dup2.to.to_fd(), dup2.out.to_fd());
                }
            }
            Stdio::Inherit => {
                // A closed slot would inherit whatever fd is created later at that number (e.g. the ipc socketpair); libuv gives it /dev/null.
                if closed_stdio[i] {
                    actions.open_z(fileno, c"/dev/null", flag | bun_sys::O::CREAT, 0o664);
                } else {
                    // process.stdout/stderr put O_NONBLOCK on the shared description; libuv clears it for child fds 0-2 too.
                    let _ = bun_sys::update_nonblocking(fileno, false);
                    actions.inherit(fileno);
                }
            }
            Stdio::Ipc | Stdio::Ignore => {
                actions.open_z(fileno, c"/dev/null", flag | bun_sys::O::CREAT, 0o664);
            }
            Stdio::Path(_) if i == 2 && options.shares_output_file() => {
                actions.dup2(Fd::stdout(), Fd::stderr());
            }
            Stdio::Path(path) => {
                let create = if i == 0 { 0 } else { bun_sys::O::CREAT };
                actions.open(fileno, path, flag | create, 0o664)?;
            }
            Stdio::Buffer => {
                #[cfg(any(target_os = "linux", target_os = "android"))]
                'use_memfd: {
                    if !options.stream && i > 0 && bun_sys::can_use_memfd() {
                        // use memfd if we can
                        let label: &CStr = match i {
                            0 => c"spawn_stdio_stdin",
                            1 => c"spawn_stdio_stdout",
                            2 => c"spawn_stdio_stderr",
                            _ => c"spawn_stdio_generic",
                        };

                        let fd = match bun_sys::memfd_create(
                            label.into(),
                            bun_sys::MemfdFlags::CrossProcess,
                        ) {
                            Ok(fd) => fd,
                            Err(_) => break 'use_memfd,
                        };

                        set_spawned_stdio(&mut spawned, i, fd);
                        cleanup.to_set_cloexec.push(fd);
                        let src = match cleanup.source_above_slots(max_slot, fd) {
                            Ok(src) => src,
                            Err(e) => return Ok(Err(e)),
                        };
                        actions.dup2(src, fileno);
                        spawned.memfds[i] = true;
                        continue 'stdio;
                    }
                }

                let fds: [Fd; 2] = 'brk: {
                    let pair_result = if !options.no_sigpipe {
                        bun_sys::socketpair_for_shell(libc::AF_UNIX, libc::SOCK_STREAM, 0, false)
                    } else {
                        bun_sys::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, false)
                    };
                    let pair = match pair_result {
                        Ok(p) => p,
                        Err(e) => return Ok(Err(e)),
                    };
                    break 'brk [
                        pair[if i == 0 { 1 } else { 0 }],
                        pair[if i == 0 { 0 } else { 1 }],
                    ];
                };

                // Note: we intentionally do NOT call shutdown() on the
                // socketpair fds. On SOCK_STREAM socketpairs, shutdown(fd, SHUT_WR)
                // sends a FIN to the peer, which causes programs that poll the
                // write end for readability (e.g. Python's asyncio connect_write_pipe)
                // to interpret it as "connection closed" and tear down their transport.
                // The socketpair is already used unidirectionally by convention.
                #[cfg(target_os = "macos")]
                {
                    // macOS seems to default to around 8 KB for the buffer size
                    // this is comically small.
                    // TODO: investigate if this should be adjusted on Linux.
                    use bun_sys::net::setsockopt_int;
                    let (recv_fd, send_fd) = if i == 0 {
                        (fds[1], fds[0])
                    } else {
                        (fds[0], fds[1])
                    };
                    let _ = setsockopt_int(recv_fd, libc::SOL_SOCKET, libc::SO_RCVBUF, 1024 * 512);
                    let _ = setsockopt_int(send_fd, libc::SOL_SOCKET, libc::SO_SNDBUF, 1024 * 512);
                }

                cleanup.to_close_at_end.push(File::from_fd(fds[1]));
                set_spawned_stdio(&mut spawned, i, fds[0]);

                if !options.sync {
                    if let Err(e) = bun_sys::set_nonblocking(fds[0]) {
                        return Ok(Err(e));
                    }
                }

                let src = match cleanup.source_above_slots(max_slot, fds[1]) {
                    Ok(src) => src,
                    Err(e) => return Ok(Err(e)),
                };
                actions.dup2(src, fileno);
                if src == fds[1] {
                    actions.close(fds[1]);
                }
            }
            Stdio::Pipe(fd) => {
                let _ = bun_sys::update_nonblocking(*fd, false);
                let src = match cleanup.source_above_slots(max_slot, *fd) {
                    Ok(src) => src,
                    Err(e) => return Ok(Err(e)),
                };
                actions.dup2(src, fileno);
            }
            Stdio::SocketFd => {
                // Rejected at i < 3 in Stdio::extract(); unreachable here.
                unreachable!("SocketFd at stdin/stdout/stderr");
            }
        }
    }

    if dup_stdout_to_stderr {
        if let Stdio::Dup2(d) = stdio_options[1] {
            actions.dup2(d.to.to_fd(), d.out.to_fd());
        }
    }

    for (i, ipc) in options.extra_fds.iter().enumerate() {
        let fileno = Fd::from_native(FdT::try_from(3 + i).unwrap());

        match ipc {
            Stdio::Dup2(_) => panic!("TODO dup2 extra fd"),
            Stdio::Inherit => {
                actions.inherit(fileno);
                extra_fds.push(ExtraPipe::Unavailable);
            }
            Stdio::Ignore => {
                // Node leaves "ignore" at an extra slot closed in the child;
                // only fds 0-2 need a /dev/null placeholder. Close explicitly:
                // the post-exec close-range floor only covers higher fds.
                actions.close(fileno);
                extra_fds.push(ExtraPipe::Unavailable);
            }
            Stdio::Path(path) => {
                actions.open(fileno, path, bun_sys::O::RDWR | bun_sys::O::CREAT, 0o664)?;
                extra_fds.push(ExtraPipe::Unavailable);
            }
            Stdio::Ipc | Stdio::Buffer | Stdio::SocketFd => {
                // Only the parent's end goes nonblocking: a child that is not bun or node does a plain write(2) on its end, and libuv hands out a blocking one too.
                let fds: [Fd; 2] =
                    match bun_sys::socketpair(libc::AF_UNIX, libc::SOCK_STREAM, 0, false) {
                        Ok(p) => p,
                        Err(e) => return Ok(Err(e)),
                    };

                // As for stdin, stdout and stderr, but both ends read and write.
                #[cfg(target_os = "macos")]
                for fd in fds {
                    use bun_sys::net::setsockopt_int;
                    let _ = setsockopt_int(fd, libc::SOL_SOCKET, libc::SO_RCVBUF, 1024 * 512);
                    let _ = setsockopt_int(fd, libc::SOL_SOCKET, libc::SO_SNDBUF, 1024 * 512);
                }

                cleanup.to_close_at_end.push(File::from_fd(fds[1]));
                extra_fds.push(ExtraPipe::OwnedFd(File::from_fd(fds[0])));

                if !options.sync {
                    if let Err(e) = bun_sys::set_nonblocking(fds[0]) {
                        return Ok(Err(e));
                    }
                }

                let src = match cleanup.source_above_slots(max_slot, fds[1]) {
                    Ok(src) => src,
                    Err(e) => return Ok(Err(e)),
                };
                actions.dup2(src, fileno);
                if src == fds[1] {
                    actions.close(fds[1]);
                }
            }
            Stdio::Pipe(fd) => {
                let src = match cleanup.source_above_slots(max_slot, *fd) {
                    Ok(src) => src,
                    Err(e) => return Ok(Err(e)),
                };
                actions.dup2(src, fileno);
                // The fd was supplied by the caller (a number in the stdio array) and is
                // not owned by us. Record it so `stdio[N]` returns the caller's fd, but
                // mark it unowned so it stays open.
                extra_fds.push(ExtraPipe::UnownedFd(*fd));
            }
        }
    }

    let argv0 = options.argv0.or_else(|| argv.first());
    let argv0_cstr = argv0.expect("argv[0] is required").to_cstr();
    options.empty_output_files(argv0_cstr);
    let spawn_result = posix_spawn::spawn_z(argv0_cstr, Some(&actions), Some(&attr), argv, envp);

    match spawn_result {
        Err(err) => {
            return Ok(Err(err));
        }
        Ok(pid) => {
            spawned.pid = pid;
            spawned.extra_pipes = extra_fds;

            #[cfg(any(target_os = "linux", target_os = "android"))]
            {
                // If it's spawnSync and we want to block the entire thread
                // don't even bother with pidfd. It's not necessary.
                if !options.can_block_entire_thread_to_reduce_cpu_usage_in_fast_path {
                    // Get a pidfd, which is a file descriptor that represents a process.
                    // This lets us avoid a separate thread to wait on the process.
                    match spawned.pifd_from_pid() {
                        Ok(pidfd) => {
                            spawned.pidfd = Some(pidfd);
                        }
                        Err(err) => {
                            // we intentionally do not clean up any of the file descriptors in this case
                            // you could have data sitting in stdout, just waiting.
                            if err.get_errno() == bun_sys::E::ESRCH {
                                spawned.has_exited = true;
                                // a real error occurred. one we should not assume means pidfd_open is blocked.
                            } else if !crate::waiter_thread_flag::get() {
                                return Ok(Err(err));
                            }
                        }
                    }
                }
            }

            return Ok(Ok(spawned));
        }
    }
}

#[cfg(unix)]
fn set_spawned_stdio(spawned: &mut SpawnResult, i: usize, fd: Fd) {
    let file = Some(File::from_fd(fd));
    match i {
        0 => spawned.stdin = file,
        1 => spawned.stdout = file,
        2 => spawned.stderr = file,
        _ => unreachable!(),
    }
}
