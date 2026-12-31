//! `node --watch`, `--watch-path` and `watch` in Node's config file: this process runs no script. It starts the program, and starts it again when a file changes.
//! https://github.com/nodejs/node/blob/v26.12.1/lib/internal/main/watch_mode.js

use core::cell::RefCell;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::{Duration, Instant};

use bstr::BStr;
use bun_collections::StringArrayHashMap;
use bun_core::{CStrList, Global, Output, SignalCode, ZBox, env_var, strings};
use bun_paths::{ParentEqual, Path};
use bun_spawn::{SpawnOptions, SpawnResult, Stdio};
use bun_sys::{File, SystemErrno};
use bun_watcher::dependencies::{self, Notice, Report, Stamp};
use bun_watcher::{Kind, Op, OwnedWatcher, WatchItemColumns as _, Watcher};

use super::command::ContextData;
use super::node_options;

/// Waits for the other files of the same save.
const DEBOUNCE: Duration = Duration::from_millis(5);
/// For a file that was truncated or removed in order to be written again.
const EMPTY_FILE_DEBOUNCE: Duration = Duration::from_millis(200);
/// From the last report. Files that keep changing must not keep a short program from ever finishing.
const FINISH_TIMEOUT: Duration = Duration::from_millis(300);
/// Replaces `FINISH_TIMEOUT` while a thread starts. Also the limit on how long a restart is delayed.
const THREAD_START_TIMEOUT: Duration = Duration::from_millis(1000);
/// Replaces `THREAD_START_TIMEOUT` once a thread is exiting.
const THREAD_EXIT_TIMEOUT: Duration = Duration::from_millis(3000);
const TERMINATION_NOTICE_DELAY: Duration = Duration::from_millis(500);
const KILL_TIMEOUT: Duration = Duration::from_millis(2000);

const BLUE: &str = "\x1b[34m";
const GREEN: &str = "\x1b[32m";
const RED: &str = "\x1b[31m";

enum Event {
    /// `path` or something in it.
    Touched {
        path: Box<[u8]>,
        is_unwatched: bool,
    },
    Reported {
        run: u32,
        path: Box<[u8]>,
        stamp: Stamp,
    },
    Noticed {
        run: u32,
        notice: Notice,
    },
    Exited,
    /// With the program that the terminal may have sent it to as well, or 0.
    Signal(SignalCode, i32),
}

/// The pid of the most recently started child.
static CHILD_PID: core::sync::atomic::AtomicI32 = core::sync::atomic::AtomicI32::new(0);

struct Forwarder(Sender<Event>);

impl bun_watcher::WatcherContext for Forwarder {
    #[optimize(size)]
    fn on_file_update(
        &mut self,
        events: &[bun_watcher::WatchEvent],
        changed_files: &[&[u8]],
        watchlist: &bun_watcher::WatchList,
        evictions: &mut bun_watcher::Evictions,
    ) {
        for event in events {
            let Some(path) = watchlist.items_file_path().get(event.index as usize) else {
                continue;
            };
            // What is at this path may be another file by now.
            let is_unwatched =
                !bun_watcher::WATCHES_BY_PATH && event.op.intersects(Op::DELETE | Op::RENAME);
            if is_unwatched {
                evictions.append_assume_capacity(event.index);
            }
            let names = match watchlist.items_kind()[event.index as usize] {
                Kind::Directory => event.names(changed_files),
                Kind::File => &[],
            };
            for name in names {
                let _ = self.0.send(Event::Touched {
                    path: Box::from(&Path::from_parts(&[path, name])[..]),
                    is_unwatched: false,
                });
            }
            if is_unwatched || names.is_empty() {
                let path = strings::without_trailing_slash(path).into();
                let _ = self.0.send(Event::Touched { path, is_unwatched });
            }
        }
    }

    #[optimize(size)]
    fn on_error(&mut self, error: bun_sys::Error) {
        Output::err(error.name(), "Watcher crashed", ());
        Global::exit(1);
    }
}

#[optimize(size)]
fn start_watcher(
    sender: &Sender<Event>,
    root: &'static [u8],
) -> Result<OwnedWatcher, bun_watcher::Error> {
    let watcher = Watcher::init(Box::new(Forwarder(sender.clone())), root)?;
    watcher.report_every_change();
    watcher.start()?;
    Ok(watcher)
}

#[optimize(size)]
fn contains_path(parent: &[u8], path: &[u8]) -> bool {
    bun_paths::is_parent_or_equal(parent, path) != ParentEqual::Unrelated
}

struct Supervisor {
    /// The first is for the working directory. On Windows, each sees the tree below its root only.
    watchers: RefCell<Vec<OwnedWatcher>>,
    sender: Sender<Event>,
    events: Receiver<Event>,
    /// The files as the program has seen them.
    stamps: StringArrayHashMap<Stamp>,
    /// `--watch-path`, which takes the place of what the program reports.
    watched_paths: Vec<Path>,
    unwatched_directories: Vec<(Path, bun_watcher::Error)>,
    /// The entry point and the env files.
    known_files: Vec<Path>,
    argv: Vec<ZBox>,
    environment: Vec<ZBox>,
    /// Above the standard three, in rising order. The program gets them under the same numbers.
    inherited_fds: Vec<usize>,
    display_command: Vec<u8>,
    kill_signal: SignalCode,
    keeps_screen: bool,
    run: u32,
    child: Option<SpawnResult>,
    /// Of the last run. `None` if a signal ended it.
    exit_code: Option<u32>,
}

/// `entry_point`: if `bun run` has found it. The child gets what was typed and finds it again.
#[cold]
#[optimize(size)]
pub(crate) fn run(ctx: &ContextData, entry_point: Option<&[u8]>) -> ! {
    bun_removable_features::removable_body!(HotReload, Abort, { start(ctx, entry_point) });
    unreachable!()
}

#[inline(never)]
#[optimize(size)]
fn start(ctx: &ContextData, entry_point: Option<&[u8]>) {
    bun_removable_features::removable_definition!(Tools, start);
    let options = &ctx.runtime_options;
    let supervisor = Supervisor::new(ctx, entry_point);
    forward_signals(
        supervisor.sender.clone(),
        options.starts_inspector_on_signal || options.is_sigusr1_disabled,
    );
    supervisor.supervise();
}

#[optimize(size)]
fn check_options(has_file: bool) {
    let options = node_options::process();
    for (flag, name) in [
        ("--check", "--check"),
        ("[has_eval_string]", "--eval"),
        ("--interactive", "--interactive"),
        ("--test-force-exit", "--test-force-exit"),
    ] {
        if options.flag(flag) {
            let message = format!("either --watch or {name} can be used, not both");
            node_options::exit_with_error(message.as_bytes());
        }
    }
    if !has_file && options.list("--watch-path").next().is_none() {
        node_options::exit_with_error(b"--watch requires specifying a file");
    }
    if bun_sys::permission::refuses(bun_sys::permission::Scope::ChildProcess, b"") {
        Output::err_generic(
            "--watch needs --allow-child-process next to --permission",
            (),
        );
        Global::exit(1);
    }
}

/// Leaves out the flags in `boolean_flags`, and those in `value_flags` with their values.
#[optimize(size)]
pub(crate) fn without_flags<'a>(
    args: &[&'a [u8]],
    boolean_flags: &[&str],
    value_flags: &[&str],
) -> Vec<&'a [u8]> {
    let mut kept = Vec::with_capacity(args.len());
    let mut args = args.iter().copied();
    while let Some(arg) = args.next() {
        // An argument in BUN_OPTIONS can hold a flag, spaces and a value in quotes.
        let end = strings::index_of_any(arg, b"= ");
        let name = node_options::normalize(&arg[..end.unwrap_or(arg.len())]);
        let is_listed = |names: &[&str]| names.iter().any(|it| it.as_bytes() == name);
        if is_listed(value_flags) {
            if end.is_none() {
                args.next();
            }
        } else if !is_listed(boolean_flags) {
            kept.push(arg);
        }
    }
    kept
}

#[optimize(size)]
fn node_options_for_child(text: &[u8]) -> Vec<u8> {
    let args = node_options::split_environment_variable(text).unwrap_or_default();
    let args: Vec<&[u8]> = args.iter().map(Vec::as_slice).collect();
    let args = without_flags(
        &args,
        &["--watch", "--watch-preserve-output"],
        &["--watch-path", "--watch-kill-signal"],
    );
    let quoted = args.into_iter().map(|arg| {
        if strings::index_of_any(arg, b" \"").is_none() {
            return arg.to_vec();
        }
        let arg = strings::replace_owned(arg, b"\\", b"\\\\");
        [
            b"\"",
            &strings::replace_owned(&arg, b"\"", b"\\\"")[..],
            b"\"",
        ]
        .concat()
    });
    quoted.collect::<Vec<_>>().join(&b' ')
}

#[optimize(size)]
fn bun_options_for_child(text: &[u8]) -> Vec<u8> {
    let tokens: Vec<&[u8]> = strings::tokenize_any(text, b" \t\r\n").collect();
    let mut kept = Vec::new();
    let mut start = 0;
    // An argument ends at a space outside of quotes.
    let mut quote = None;
    for (index, token) in tokens.iter().enumerate() {
        for &byte in *token {
            match quote {
                None if matches!(byte, b'"' | b'\'') => quote = Some(byte),
                Some(open) if open == byte => quote = None,
                _ => {}
            }
        }
        if quote.is_none() || index + 1 == tokens.len() {
            kept.push(tokens[start..=index].join(&b' '));
            start = index + 1;
        }
    }
    let kept: Vec<&[u8]> = kept.iter().map(Vec::as_slice).collect();
    without_flags(&kept, &["--watch"], &["--watch-path", "--cwd"]).join(&b' ')
}

/// To call before this process opens anything that it keeps.
#[optimize(size)]
fn inherited_fds() -> Vec<usize> {
    let channel = env_var::NODE_CHANNEL_FD.get();
    let channel = channel.and_then(|fd| bun_core::fmt::parse_int::<u8>(fd, 10).ok());
    let is_open =
        |fd: u8| cfg!(unix) && bun_sys::get_fcntl_flags(bun_sys::Fd::from_crt(fd.into())).is_ok();
    (3..=u8::MAX)
        .filter(|&fd| channel == Some(fd) || is_open(fd))
        .map(usize::from)
        .collect()
}

#[optimize(size)]
fn environment_for_child(report_fd: usize) -> Vec<ZBox> {
    let own = [
        ("WATCH_REPORT_DEPENDENCIES", "1".to_owned()),
        ("BUN_INTERNAL_WATCHER_PID", std::process::id().to_string()),
        ("BUN_INTERNAL_WATCHER_FD", report_fd.to_string()),
    ];
    let entry = |name: &[u8], value: &[u8]| ZBox::from_bytes([name, b"=", value].concat());
    // SAFETY: copied here. Bun only calls `setenv` on the main thread, while it starts.
    let inherited = unsafe { bun_sys::environ() }.iter().filter_map(|it| {
        let (name, value) = strings::split_once_char(it.to_cstr().to_bytes(), b'=')?;
        match name {
            b"NODE_OPTIONS" => Some(entry(name, &node_options_for_child(value))),
            b"BUN_OPTIONS" => Some(entry(name, &bun_options_for_child(value))),
            _ if own.iter().any(|(it, _)| it.as_bytes() == name) => None,
            _ => Some(entry(name, value)),
        }
    });
    let own = (own.iter()).map(|(name, value)| entry(name.as_bytes(), value.as_bytes()));
    inherited.chain(own).collect()
}

/// `util.inspect(text)`
#[optimize(size)]
fn inspect(text: &[u8]) -> Vec<u8> {
    let quote = (*b"'\"`")
        .into_iter()
        .find(|&quote| {
            !strings::contains_char(text, quote)
                && (quote != b'`' || !strings::contains(text, b"${"))
        })
        .unwrap_or(b'\'');
    let mut out = vec![quote];
    for &byte in text {
        match byte {
            b'\n' => out.extend_from_slice(b"\\n"),
            b'\r' => out.extend_from_slice(b"\\r"),
            b'\t' => out.extend_from_slice(b"\\t"),
            0..=0x1f | 0x7f => out.extend_from_slice(format!("\\x{byte:02X}").as_bytes()),
            _ if byte == b'\\' || byte == quote => out.extend_from_slice(&[b'\\', byte]),
            _ => out.push(byte),
        }
    }
    out.push(quote);
    out
}

#[optimize(size)]
fn print_status(color: &str, text: core::fmt::Arguments<'_>) {
    match Output::enable_ansi_colors_stderr() {
        true => Output::print(format_args!("{color}{text}\x1b[39m\n")),
        false => Output::print(format_args!("{text}\n")),
    }
    Output::flush();
}

fn spawn_thread(body: impl FnOnce() + Send + 'static) {
    let builder = std::thread::Builder::new().stack_size(256 * 1024);
    if builder.name("Watch mode".into()).spawn(body).is_err() {
        Output::err_generic("--watch could not start a thread", ());
        Global::exit(1);
    }
}

/// macOS does not say that a signal comes from the terminal. It says when the program is sent a signal, but not which.
#[cfg(target_os = "macos")]
mod program_signals {
    use core::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    use bun_sys::{File, O};
    use bun_threading::Guarded;

    /// How far apart this process may hear of its own Ctrl+C and of the program's.
    /// In the foreground of a terminal, a `kill()` is handed on this much later.
    const WINDOW: Duration = Duration::from_millis(200);

    static LAST_SIGNAL_TIME: Guarded<Option<Instant>> = Guarded::new(None);
    static EXPECTS_OWN_SIGNAL: AtomicBool = AtomicBool::new(false);

    #[optimize(size)]
    pub(super) fn observe(pid: libc::pid_t) {
        EXPECTS_OWN_SIGNAL.store(false, Ordering::Relaxed);
        let Ok(queue) = bun_sys::kqueue().map(File::from_fd) else {
            return;
        };
        let mut change: libc::kevent = bun_core::ffi::zeroed();
        change.ident = pid as usize;
        change.filter = libc::EVFILT_PROC;
        change.flags = libc::EV_ADD | libc::EV_CLEAR;
        change.fflags = libc::NOTE_SIGNAL | libc::NOTE_EXIT;
        // SAFETY: nothing reads `udata`.
        if unsafe { bun_sys::kevent(queue.fd(), &[change], &mut [], None) }.is_err() {
            return;
        }
        super::spawn_thread(move || {
            let mut events: [libc::kevent; 1] = bun_core::ffi::zeroed();
            while let Ok(1) = bun_sys::kevent_wait(queue.fd(), &mut events, None) {
                let notes = events[0].fflags;
                if notes & libc::NOTE_SIGNAL != 0
                    && !EXPECTS_OWN_SIGNAL.swap(false, Ordering::Relaxed)
                {
                    *LAST_SIGNAL_TIME.lock() = Some(Instant::now());
                }
                if notes & libc::NOTE_EXIT != 0 {
                    break;
                }
            }
        });
    }

    pub(super) fn will_send() {
        EXPECTS_OWN_SIGNAL.store(true, Ordering::Relaxed);
    }

    /// Whether the terminal has sent the program the SIGINT that this process just got.
    #[optimize(size)]
    pub(super) fn received_ctrl_c() -> bool {
        let flags = O::RDONLY | O::NONBLOCK | O::NOCTTY | O::CLOEXEC;
        let is_in_foreground = File::open(bun_core::zstr!("/dev/tty"), flags, 0)
            // SAFETY: these only ask the kernel.
            .is_ok_and(|tty| unsafe { libc::tcgetpgrp(tty.fd().native()) == libc::getpgrp() });
        if !is_in_foreground {
            return false;
        }
        let asked = Instant::now();
        while LAST_SIGNAL_TIME
            .lock()
            .take()
            .is_none_or(|at| at + WINDOW < asked)
        {
            if asked.elapsed() >= WINDOW {
                return false;
            }
            std::thread::sleep(super::DEBOUNCE);
        }
        true
    }
}

#[cfg(unix)]
#[optimize(size)]
fn forward_signals(sender: Sender<Event>, ignores_inspector_signal: bool) {
    use core::ffi::c_int;
    use core::sync::atomic::{AtomicI32, Ordering};
    static PIPE: AtomicI32 = AtomicI32::new(-1);
    extern "C" fn on_signal(signal: c_int, _info: &libc::siginfo_t, _: *mut core::ffi::c_void) {
        #[cfg(target_os = "macos")]
        let may_be_from_terminal = true;
        // SI_KERNEL, which the libc crate lacks there.
        #[cfg(target_os = "freebsd")]
        let may_be_from_terminal = _info.si_code == 0x10006;
        #[cfg(any(target_os = "linux", target_os = "android"))]
        let may_be_from_terminal = _info.si_code == libc::SI_KERNEL;
        let program = match may_be_from_terminal {
            true => CHILD_PID.load(Ordering::Relaxed),
            false => 0,
        };
        let [a, b, c, d] = program.to_ne_bytes();
        let pipe = bun_sys::Fd::from_native(PIPE.load(Ordering::Relaxed));
        // A signal handler has no other way to report.
        #[cfg_attr(mordant, allow(failed_write_let_go))]
        let _ = bun_sys::write(pipe, &[signal as u8, a, b, c, d]);
    }
    let Ok([read_end, write_end]) = bun_sys::pipe() else {
        return;
    };
    PIPE.store(write_end.native(), Ordering::Relaxed);
    let ignored = ignores_inspector_signal.then_some(libc::SIGUSR1);
    for signal in [libc::SIGINT, libc::SIGTERM].into_iter().chain(ignored) {
        let mut action: libc::sigaction = bun_core::ffi::zeroed();
        action.sa_sigaction = on_signal as *const () as usize;
        action.sa_flags = libc::SA_RESTART | libc::SA_SIGINFO;
        // SAFETY: `action` is a valid disposition, and the handler only writes to a pipe.
        unsafe { libc::sigaction(signal, &raw const action, core::ptr::null_mut()) };
    }
    spawn_thread(move || {
        let mut message = [0u8; 5];
        let pipe = File::from_fd(read_end);
        // A blocking pipe whose two ends this process keeps open.
        #[cfg_attr(mordant, allow(error_taken_as_absent))]
        while let Ok(5) = pipe.read(&mut message) {
            let [signal, program @ ..] = message;
            let program = i32::from_ne_bytes(program);
            let _ = match c_int::from(signal) {
                libc::SIGINT => sender.send(Event::Signal(SignalCode::SIGINT, program)),
                libc::SIGTERM => sender.send(Event::Signal(SignalCode::SIGTERM, 0)),
                _ => Ok(()),
            };
        }
    });
    #[cfg(target_os = "macos")]
    if let Some(parent) = bun_io::parent_death_watchdog::ppid_to_watch() {
        spawn_thread(move || {
            while std::os::unix::process::parent_id() == parent as u32 {
                std::thread::sleep(EMPTY_FILE_DEBOUNCE);
            }
            bun_io::parent_death_watchdog::on_parent_exit();
        });
    }
}

#[cfg(windows)]
#[optimize(size)]
fn forward_signals(sender: Sender<Event>, _ignores_inspector_signal: bool) {
    use bun_sys::windows as w;
    static SENDER: std::sync::OnceLock<Sender<Event>> = std::sync::OnceLock::new();
    extern "system" fn on_console_ctrl(kind: w::DWORD) -> w::BOOL {
        match SENDER.get() {
            Some(sender) if kind == w::CTRL_C_EVENT => {
                // Only the first is left to the program. The next one ends it.
                let program = CHILD_PID.swap(0, core::sync::atomic::Ordering::Relaxed);
                let _ = sender.send(Event::Signal(SignalCode::SIGINT, program));
                w::TRUE
            }
            _ => w::FALSE,
        }
    }
    let _ = SENDER.set(sender);
    let _ = w::SetConsoleCtrlHandler(Some(on_console_ctrl), w::TRUE);
}

/// Leaves the child to [`reap`], so that its pid stays its own while [`kill`] may use it.
#[cfg(unix)]
#[optimize(size)]
fn report_exit(child: &SpawnResult, sender: Sender<Event>) {
    let pid = child.pid;
    spawn_thread(move || {
        let mut info = core::mem::MaybeUninit::<libc::siginfo_t>::zeroed();
        let flags = libc::WEXITED | libc::WNOWAIT;
        // SAFETY: `info` is a valid place for the answer.
        while unsafe { libc::waitid(libc::P_PID, pid as _, info.as_mut_ptr(), flags) } != 0
            && bun_sys::last_errno() == libc::EINTR
        {}
        let _ = sender.send(Event::Exited);
    });
}

#[cfg(unix)]
fn reap(child: &SpawnResult) -> Option<u32> {
    let status = bun_spawn::wait4(child.pid, 0, None);
    let status = status.ok()?.status as core::ffi::c_int;
    libc::WIFEXITED(status).then(|| libc::WEXITSTATUS(status) as u32)
}

#[cfg(unix)]
fn kill(child: &SpawnResult, signal: SignalCode) {
    #[cfg(target_os = "macos")]
    program_signals::will_send();
    bun_spawn::ffi::kill(child.pid, signal as _);
}

#[cfg(windows)]
fn process_handle(child: &SpawnResult) -> &std::os::windows::io::OwnedHandle {
    child.handle.as_ref().expect("set by spawn_process")
}

#[cfg(windows)]
#[optimize(size)]
fn report_exit(child: &SpawnResult, sender: Sender<Event>) {
    use bun_sys::windows as w;
    use std::os::windows::io::AsRawHandle as _;
    let handle = process_handle(child).try_clone();
    spawn_thread(move || {
        if let Ok(handle) = handle {
            w::kernel32::WaitForSingleObject(handle.as_raw_handle(), w::INFINITE);
            let _ = sender.send(Event::Exited);
        }
    });
}

#[cfg(windows)]
fn reap(child: &SpawnResult) -> Option<u32> {
    use std::os::windows::io::AsRawHandle as _;
    bun_sys::windows::process::exit_code(process_handle(child).as_raw_handle()).ok()
}

#[cfg(windows)]
fn kill(child: &SpawnResult, signal: SignalCode) {
    use std::os::windows::io::AsRawHandle as _;
    // Windows can only end a process. https://github.com/nodejs/node/blob/v26.12.1/src/process_wrap.cc#L366-L371
    let signal = match signal {
        SignalCode::SIGQUIT => signal,
        _ => SignalCode::SIGKILL,
    };
    // Fails for a program that has exited, which `Event::Exited` reports.
    #[cfg_attr(mordant, allow(result_let_go))]
    let _ = bun_sys::windows::process::kill(process_handle(child).as_raw_handle(), signal as _);
}

impl Supervisor {
    #[optimize(size)]
    fn new(ctx: &ContextData, entry_point: Option<&[u8]>) -> Supervisor {
        let options = node_options::process();
        let mut command: Vec<&[u8]> = match entry_point {
            Some(path) => vec![path],
            None => ctx.positionals.iter().map(|it| &**it).collect(),
        };
        command.extend(ctx.passthrough.iter().map(|it| &**it));
        check_options(!command.is_empty());

        let kill_signal = (options.text("--watch-kill-signal"))
            .map_or(SignalCode::SIGTERM, super::watch_kill_signal_or_exit);

        let mut cwd = bun_paths::path_buffer_pool::get();
        let cwd: &'static [u8] = Box::leak(super::getcwd_or_exe_dir(&mut cwd).into());
        let absolute = |path: &[u8]| Path::resolve(&[cwd, path]);
        let file = (command.first())
            .filter(|it| **it != b"-")
            .map(|it| absolute(it));
        if let (Some(file), Some(first)) = (&file, command.first_mut()) {
            *first = file;
        }

        let argv: Vec<&[u8]> = bun_core::argv().iter().collect();
        let (flags, seen_run, typed) = node_options::split_argv(&argv);
        let flags = flags.get(bun_core::bun_options_argc()..);
        // This process has changed its directory, which the child inherits.
        let value_flags = ["--watch-path", "--cwd"];
        let flags = without_flags(flags.unwrap_or_default(), &["--watch"], &value_flags);
        // The file can ask to watch, so the child gets what else it says.
        let config_file = [
            "--config-file",
            "--experimental-config-file",
            "--experimental-default-config-file",
        ];
        let mut cli_flags = without_flags(&flags, &config_file, &[]);
        let mut flags = match cli_flags.len() == flags.len() {
            true => Vec::new(),
            false => without_flags(node_options::preset_args(), &[], &value_flags),
        };
        flags.append(&mut cli_flags);
        let rest = match entry_point {
            Some(_) => typed,
            None => &command[..],
        };
        let run = (seen_run && entry_point.is_some()).then_some(&b"run"[..]);
        let argv = (argv[..1].iter().copied())
            .chain(flags)
            .chain(run)
            .chain(rest.iter().copied());

        let inherited_fds = inherited_fds();
        let mut environment = bun_dotenv::env_loader::Loader::init();
        environment.load_process();

        let (sender, events) = channel();
        let watcher = start_watcher(&sender, cwd).unwrap_or_else(|error| {
            Output::err_generic("Failed to enable File Watcher: {}", (error.name(),));
            Global::exit(1)
        });

        let watched_paths: Vec<Path> = options.list("--watch-path").map(absolute).collect();
        // Only Bun's own loader takes a list.
        let delimiter: &[u8] = if node_options::is_node() { b"\0" } else { b"," };
        let env_files = (options.list("--env-file"))
            .flat_map(|it| strings::split(it, delimiter))
            .filter(|it| !it.is_empty())
            .chain(options.list("--env-file-if-exists"));
        Supervisor {
            watchers: RefCell::new(vec![watcher]),
            sender,
            events,
            stamps: StringArrayHashMap::default(),
            known_files: (file
                .as_deref()
                .filter(|_| watched_paths.is_empty())
                .into_iter())
            .map(|it| Path::from(it.as_bytes()))
            .chain(env_files.map(absolute))
            .collect(),
            watched_paths,
            unwatched_directories: Vec::new(),
            argv: argv.map(ZBox::from_bytes).collect(),
            environment: environment_for_child(inherited_fds.last().map_or(3, |fd| fd + 1)),
            inherited_fds,
            display_command: inspect(&command.join(&b' ')),
            kill_signal,
            keeps_screen: ctx.debug.no_clear_screen
                || options.flag("--watch-preserve-output")
                || environment.has_set_no_clear_terminal_on_reload(false),
            run: 0,
            child: None,
            exit_code: None,
        }
    }

    #[optimize(size)]
    fn supervise(mut self) -> ! {
        bun_core::set_auto_reload_on_crash(false);
        for index in 0..self.watched_paths.len() {
            let path = Path::from(self.watched_paths[index].as_bytes());
            if let Err(error) = bun_sys::stat(&path) {
                Output::err(error.with_path(&path), "Failed to watch", ());
                Global::exit(1);
            }
            if !self.watch_tree(&path) {
                Global::exit(1);
            }
            if let Some((_, error)) =
                (self.unwatched_directories.iter()).find(|(it, _)| it.as_bytes() == path.as_bytes())
            {
                Output::err(
                    error.name(),
                    "Failed to watch '{}'",
                    (BStr::new(path.as_bytes()),),
                );
                Global::exit(1);
            }
        }
        loop {
            self.start();
            let trigger = self.wait_for_change();
            self.clear_screen();
            let trigger = inspect(&trigger);
            print_status(
                BLUE,
                format_args!("Change detected in {}", BStr::new(&trigger)),
            );
            let command = BStr::new(&self.display_command);
            print_status(GREEN, format_args!("Restarting {command}"));
            self.stop();
        }
    }

    #[optimize(size)]
    fn clear_screen(&self) {
        if !self.keeps_screen && Output::enable_ansi_colors_stderr() {
            Output::print(format_args!("\x1bc"));
        }
    }

    #[optimize(size)]
    fn start(&mut self) {
        self.run += 1;
        // For each run, because a restart clears the screen. One only: EMFILE can hit thousands.
        if let Some((directory, error)) = self.unwatched_directories.first() {
            bun_core::warn!(
                "{}: could not watch '{}', so some changes may be missed",
                error.name(),
                BStr::new(directory.as_bytes()),
            );
        }
        if self.watched_paths.is_empty() {
            self.stamps.clear();
        }
        for index in 0..self.stamps.count() {
            if self.stamps.values()[index].needs_content_hash() {
                self.stamps.values_mut()[index] = Stamp::of(&self.stamps.keys()[index]);
            }
        }
        for path in &self.known_files {
            self.watch_file(path);
            self.stamps.put(path, Stamp::of(path));
        }

        let fail = |error: &[u8]| -> ! {
            Output::err(error, "Failed to start the program", ());
            Global::exit(1)
        };
        let pipe = bun_sys::pipe().unwrap_or_else(|error| fail(error.name()));
        let [reports, write_end] = pipe.map(File::from_fd);
        let slots = 3..=self.inherited_fds.last().copied().unwrap_or(0);
        let mut extra_fds: Vec<_> = slots
            .map(|fd| match self.inherited_fds.contains(&fd) {
                true => Stdio::Inherit,
                false => Stdio::Ignore,
            })
            .collect();
        extra_fds.push(Stdio::Pipe(write_end.fd()));
        let executable = bun_core::self_exe_path();
        let executable = executable.unwrap_or_else(|error| fail(error.name().as_bytes()));
        let options = SpawnOptions {
            extra_fds: extra_fds.into(),
            argv0: Some(executable.into()),
            // Whatever ends this process ends the program, as if they were one.
            linux_pdeathsig: Some(SignalCode::SIGKILL as u8),
            ..Default::default()
        };
        let argv: Vec<_> = self.argv.iter().map(|it| it.as_zstr()).collect();
        let environment = self.environment.iter().map(|it| Some(it.as_zstr().into()));
        let environment: Vec<_> = environment.chain([None]).collect();
        let child = bun_spawn::spawn_process_z(&options, &argv, Some(CStrList::new(&environment)))
            .unwrap_or_else(|error| fail(error.name().as_bytes()))
            .unwrap_or_else(|error| fail(error.name()));
        CHILD_PID.store(child.pid, core::sync::atomic::Ordering::Relaxed);
        #[cfg(target_os = "macos")]
        program_signals::observe(child.pid);

        let (run, sender) = (self.run, self.sender.clone());
        spawn_thread(move || {
            dependencies::read_reports(&reports, |report| {
                let _ = sender.send(match report {
                    Report::File(path, stamp) => Event::Reported {
                        run,
                        path: path.into(),
                        stamp,
                    },
                    Report::Notice(notice) => Event::Noticed { run, notice },
                });
            });
        });
        report_exit(&child, self.sender.clone());
        self.child = Some(child);
    }

    #[optimize(size)]
    fn next_event(&self, deadline: Option<Instant>) -> Option<Event> {
        match deadline {
            None => self.events.recv().ok(),
            Some(deadline) => (self.events)
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .ok(),
        }
    }

    #[optimize(size)]
    fn wait_for_change(&mut self) -> Box<[u8]> {
        let mut pending: Option<(Box<[u8]>, Instant)> = None;
        let mut first_change = None;
        let mut last_report = Instant::now();
        let (mut unsettled_threads, mut max_wait) = (1, THREAD_START_TIMEOUT);
        loop {
            let deadline = pending.as_ref().zip(first_change);
            let deadline = deadline.map(|(&(_, settled), first_change)| {
                let time = match (&self.child, unsettled_threads) {
                    (None, _) => return settled,
                    (_, ..=0) => FINISH_TIMEOUT,
                    _ => max_wait,
                };
                settled.max((last_report + time).min(first_change + max_wait))
            });
            let Some(event) = self.next_event(deadline) else {
                break;
            };
            let changed = match event {
                Event::Touched { path, is_unwatched } => {
                    self.on_touched(&path, is_unwatched, pending.is_some())
                }
                Event::Reported { run, path, stamp } if run == self.run => {
                    last_report = Instant::now();
                    self.on_reported(path, stamp)
                }
                Event::Noticed { run, notice } if run == self.run => {
                    last_report = Instant::now();
                    match notice {
                        Notice::KeepScreen => self.keeps_screen = true,
                        Notice::Starting => unsettled_threads += 1,
                        Notice::Ending => {
                            unsettled_threads += 1;
                            max_wait = THREAD_EXIT_TIMEOUT;
                        }
                        Notice::Settled => unsettled_threads -= 1,
                    }
                    None
                }
                Event::Reported { .. } | Event::Noticed { .. } => None,
                Event::Exited => {
                    self.exit_code = self.child.take().as_ref().and_then(reap);
                    let (color, verb) = match self.exit_code {
                        Some(0) => (BLUE, "Completed"),
                        _ => (RED, "Failed"),
                    };
                    let command = BStr::new(&self.display_command);
                    print_status(
                        color,
                        format_args!(
                            "{verb} running {command}. Waiting for file changes before restarting..."
                        ),
                    );
                    None
                }
                Event::Signal(signal, signaled_pid) => self.exit_on_signal(signal, signaled_pid),
            };
            if let Some((path, stamp)) = changed {
                let wait = if stamp.is_empty() {
                    EMPTY_FILE_DEBOUNCE
                } else {
                    DEBOUNCE
                };
                first_change.get_or_insert_with(Instant::now);
                pending = Some((path, Instant::now() + wait));
            }
        }
        pending
            .expect("this holds a sender, so only a deadline ends the loop")
            .0
    }

    #[optimize(size)]
    fn on_reported(&mut self, path: Box<[u8]>, mut stamp: Stamp) -> Option<(Box<[u8]>, Stamp)> {
        if !self.watched_paths.is_empty() || self.stamps.contains(&path) {
            return None;
        }
        self.watch_file(&path);
        let differs = stamp.update(&path, true);
        self.stamps.put(&path, stamp);
        differs.then_some((path, stamp))
    }

    /// One change can come as several events, also after the restart. Only a new stamp counts.
    #[optimize(size)]
    fn on_touched(
        &mut self,
        touched: &[u8],
        is_unwatched: bool,
        will_restart: bool,
    ) -> Option<(Box<[u8]>, Stamp)> {
        let mut changed = None;
        for index in 0..self.stamps.count() {
            let path = &self.stamps.keys()[index];
            if !contains_path(touched, path) {
                continue;
            }
            let mut now = self.stamps.values()[index];
            let differs = now.update(path, !will_restart);
            if is_unwatched || differs || now == Stamp::default() {
                self.watch_file(path);
            }
            if differs {
                changed = Some((path.clone(), now));
            }
            self.stamps.values_mut()[index] = now;
        }
        if self
            .watched_paths
            .iter()
            .any(|it| contains_path(it, touched))
        {
            self.watch_tree(touched);
            if !self.stamps.contains(touched) {
                let mut now = Stamp::default();
                now.update(touched, false);
                self.stamps.put(touched, now);
                // A directory that only has to be watched anew has named what changed in it.
                if !is_unwatched || !EVENTS_INCLUDE_FILE_NAME {
                    changed = changed.or_else(|| Some((touched.into(), now)));
                }
            }
        }
        changed
    }

    /// A file that is replaced or yet to be made shows in its directory, or in what there is of the path to it.
    #[optimize(size)]
    fn watch_file(&self, path: &[u8]) {
        for directory in bun_paths::ancestors(path).skip(1) {
            if self.watch_directory(directory).is_ok() {
                break;
            }
        }
        let watchers = self.watchers.borrow();
        if bun_watcher::REQUIRES_FILE_DESCRIPTORS {
            watchers[0].add_file_by_path_slow(path);
        } else if bun_watcher::WATCHES_BY_PATH
            && self.watched_paths.is_empty()
            && let Some(watcher) =
                (watchers.iter()).find(|it| contains_path(it.top_level_dir(), path))
        {
            // The event of a directory does not name the file, so BUN_WATCHER_TRACE could not either.
            watcher.add_file_by_path_slow(path);
        }
    }

    #[optimize(size)]
    fn watch_directory(&self, directory: &[u8]) -> Result<(), bun_watcher::Error> {
        let mut directory = Path::from(directory);
        directory.push_trailing_sep();
        let mut watchers = self.watchers.borrow_mut();
        let watcher_index = (watchers.iter()).position(|it| {
            !bun_watcher::WATCHES_BY_PATH || contains_path(it.top_level_dir(), &directory)
        });
        if watcher_index.is_none() {
            let is_volume = bun_paths::ancestors(&directory).nth(1).is_none();
            if is_volume || !bun_sys::exists(&directory) {
                return Err(SystemErrno::ENOENT.into());
            }
            let root = Box::leak(directory.as_bytes().into());
            watchers.push(start_watcher(&self.sender, root)?);
        }
        watchers[watcher_index.unwrap_or(watchers.len() - 1)]
            .add_directory(&directory, Watcher::get_hash(&directory))
            .map_err(|error| error.to_zig_err())?;
        Ok(())
    }

    #[optimize(size)]
    fn record_unwatched(&mut self, directory: &[u8], error: bun_watcher::Error) {
        use SystemErrno::{ENOENT, ENOTDIR};
        if !matches!(error, bun_watcher::Error::Sys(ENOENT | ENOTDIR)) {
            self.unwatched_directories
                .push((Path::from(directory), error));
        }
    }

    /// False if the system has no watches left, which is reported.
    #[optimize(size)]
    fn watch_tree(&mut self, root: &[u8]) -> bool {
        self.unwatched_directories
            .retain(|(it, _)| !contains_path(root, it));
        let mut directories = vec![Path::from(root)];
        while let Some(directory) = directories.pop() {
            let entries = match bun_sys::Dir::open(&directory) {
                Ok(entries) => entries,
                Err(error) => {
                    // Only `root` can be something else than a directory.
                    if directory.as_bytes() != root
                        || bun_sys::stat(&directory)
                            .is_ok_and(|it| bun_sys::S::ISDIR(it.st_mode as _))
                    {
                        self.record_unwatched(&directory, error.into());
                    }
                    if (self.watched_paths.iter()).any(|it| it.as_bytes() == directory.as_bytes()) {
                        self.watch_file(&directory);
                        let stamp = Stamp::of(&directory);
                        self.stamps.get_or_put_value(&directory, stamp);
                    }
                    continue;
                }
            };
            match self.watch_directory(&directory) {
                Ok(()) => {}
                Err(bun_watcher::Error::Sys(SystemErrno::ENOSPC)) => {
                    Output::err_generic(
                        "ENOSPC: System limit for number of file watchers reached, watch '{}'",
                        (BStr::new(directory.as_bytes()),),
                    );
                    Output::flush();
                    return false;
                }
                Err(error) => self.record_unwatched(&directory, error),
            }
            let mut entries = bun_sys::dir_iterator::iterate_owned(entries);
            loop {
                let entry = match entries.next() {
                    Ok(Some(entry)) => entry,
                    Ok(None) => break,
                    Err(error) => {
                        self.record_unwatched(&directory, error.into());
                        break;
                    }
                };
                let name = entry.name.slice_u8();
                let path = Path::from_parts(&[&directory, name]);
                let kind = match entry.kind() {
                    // Some file systems (FUSE, NFS) list no kinds.
                    unknown @ bun_sys::EntryKind::Unknown => bun_sys::lstat(&path)
                        .map_or(unknown, |it| {
                            bun_sys::kind_from_mode(it.st_mode as bun_sys::Mode)
                        }),
                    kind => kind,
                };
                if kind != bun_sys::EntryKind::Directory {
                    if !EVENTS_INCLUDE_FILE_NAME {
                        self.watch_file(&path);
                        let stamp = Stamp::of(&path);
                        self.stamps.get_or_put_value(&path, stamp);
                    }
                } else if EVENTS_INCLUDE_FILE_NAME || name != b"node_modules" {
                    directories.push(path);
                }
            }
        }
        true
    }

    #[optimize(size)]
    fn stop(&mut self) {
        let Some(child) = &self.child else {
            return;
        };
        kill(child, self.kill_signal);
        let started = Instant::now();
        if self.wait_for_exit(Some(started + TERMINATION_NOTICE_DELAY)) {
            return;
        }
        print_status(BLUE, format_args!("Waiting for graceful termination..."));
        // `node` waits for ever for a program whose listener of the kill signal does not exit.
        if !self.wait_for_exit((!node_options::is_node()).then_some(started + KILL_TIMEOUT)) {
            if let Some(child) = &self.child {
                kill(child, SignalCode::SIGKILL);
            }
            self.wait_for_exit(None);
        }
        self.clear_screen();
        let command = BStr::new(&self.display_command);
        print_status(GREEN, format_args!("Gracefully restarted {command}"));
    }

    #[optimize(size)]
    fn wait_for_exit(&mut self, deadline: Option<Instant>) -> bool {
        while let Some(event) = self.next_event(deadline) {
            match event {
                Event::Exited => {
                    self.exit_code = self.child.take().as_ref().and_then(reap);
                    return true;
                }
                Event::Signal(signal, signaled_pid) => self.exit_on_signal(signal, signaled_pid),
                Event::Touched { path, is_unwatched } => {
                    self.on_touched(&path, is_unwatched, true);
                }
                Event::Reported { .. } | Event::Noticed { .. } => {}
            }
        }
        false
    }

    #[optimize(size)]
    fn exit_on_signal(&mut self, signal: SignalCode, signaled_pid: i32) -> ! {
        if let Some(child) = &self.child {
            // The console sends Ctrl+C to each of its processes. kill() would end the program without running its listeners.
            #[cfg(windows)]
            let already_signaled = child.pid == signaled_pid;
            // SAFETY: these only ask the kernel. The terminal signals a process group, which the program can have left.
            #[cfg(unix)]
            let already_signaled =
                child.pid == signaled_pid && unsafe { libc::getpgid(child.pid) == libc::getpgrp() };
            #[cfg(target_os = "macos")]
            let already_signaled = already_signaled && program_signals::received_ctrl_c();
            if !already_signaled {
                kill(child, signal);
            }
            self.wait_for_exit(None);
        }
        Global::exit(self.exit_code.unwrap_or(0))
    }
}

/// Elsewhere an event names the watched directory only.
const EVENTS_INCLUDE_FILE_NAME: bool = cfg!(any(target_os = "linux", target_os = "android"));
