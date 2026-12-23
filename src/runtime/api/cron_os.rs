//! `Bun.cron(path, schedule, title)` and `Bun.cron.remove(title)`: one or two runs of crontab, launchctl or schtasks.

use core::cell::Cell;
use core::mem::ManuallyDrop;

use bstr::BStr;
use bun_core::{CStringList, EncodedSlice, ZBox, strings};
use bun_cron::{Registration, Title};
use bun_io::{BufferedReader, IoEvent, JsKeepAlive, Owner, PollTag, ReadResult, ReaderFlags};
use bun_jsc::bindgen::{JsHeap, JsScope};
use bun_jsc::call_frame::ArgumentsSlice;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::webcore::DOMURL;
use bun_jsc::{
    EncodedSliceJsc as _, EventLoopHandle, GlobalRef, JSGlobalObject, JSPromiseStrong, JSValue,
    JsCell, JsResult,
};
use bun_paths::Path;
use bun_ptr::RefPtr;
use bun_removable_features::removable_body_behind_value;
use bun_resolver::fs::FileSystem;
use bun_sys::{self as sys, Fd};

use crate::api::bun::process::SpawnResultExt as _;
use crate::api::bun::process::{self as spawn, ProcessHandle, SpawnOptions, Status, Stdio};
use crate::generated_bindgen::cron::CronPath;
use crate::jsc_hooks::runtime_state;
use crate::node::PathLike;
use crate::node::types::PathLikeExt as _;
use backend::Step;

pub(crate) fn register(
    cx: &mut JsScope<'_>,
    path: CronPath<'_>,
    schedule: &[u8],
    title: &[u8],
) -> JsResult<JSValue> {
    let global = cx.global();
    let invalid = |message: &str| global.throw_invalid_arguments(format_args!("{message}"));
    let title = parse_title(global, title)?;
    let schedule = super::cron::parse_expression(global, schedule)?;
    // The job runs `self_exe_path()`, and an executable starts its own program, whatever its arguments are.
    if super::bun_object::is_standalone_executable(global) {
        return Err(global.throw(format_args!(
            "Bun.cron(path, schedule, title) can't run a script from a standalone executable: use Bun.cron(schedule, handler) in this process, or register the script with `bun`"
        )));
    }
    let script = match path {
        CronPath::Text(text) if text.starts_with(b"file://") => {
            let href = bun_core::String::clone_utf8(text);
            let url = DOMURL::create(JsHeap::from_global(global), href)
                .map_err(|error| error.into_js_error(global))?;
            resolve_script(global, path_of_url(global, url.to_js())?.slice())
        }
        CronPath::Text(text) => resolve_script(global, text),
        CronPath::Url(url) => resolve_script(global, path_of_url(global, url.to_js())?.slice()),
    };
    let script = script.ok_or_else(|| invalid("Failed to resolve path"))?;

    // The path goes into a crontab line, in single quotes.
    if let Some(byte) = strings::index_of_any(&script, b"'%\n\r").and_then(|i| script.get(i)) {
        return Err(invalid(match byte {
            b'\'' => "Path must not contain single quotes",
            b'%' => "Path must not contain percent signs (cron interprets % as newline)",
            _ => "Path must not contain line breaks",
        }));
    }
    // Debian's cron reads `\\` as `\`, and fish reads `\'` as `'`.
    if cfg!(not(windows)) && (strings::contains(&script, b"\\\\") || script.ends_with(b"\\")) {
        return Err(invalid(
            "Path must not end with a backslash or contain two in a row",
        ));
    }
    let Ok(exe) = bun_core::self_exe_path() else {
        return Err(global.throw(format_args!("Failed to get bun executable path")));
    };
    let exe = exe.as_bytes();
    if strings::contains_any(exe, b"'%\n\r") {
        return Err(global.throw_invalid_arguments(format_args!(
            "Bun executable path '{}' contains characters (', % or a line break) that cannot be safely embedded in a crontab entry",
            BStr::new(exe)
        )));
    }

    let first = backend::register(&Registration {
        title,
        schedule,
        exe,
        script: &script,
    });
    Ok(OsJob::start(global, first))
}

pub(crate) fn remove(cx: &mut JsScope<'_>, title: &[u8]) -> JsResult<JSValue> {
    let global = cx.global();
    let title = parse_title(global, title)?;
    Ok(OsJob::start(global, backend::remove(&title)))
}

fn parse_title(global: &JSGlobalObject, title: &[u8]) -> JsResult<Title> {
    Title::new(title).ok_or_else(|| {
        global.throw_invalid_arguments(format_args!(
            "Cron title must contain only alphanumeric characters, hyphens, and underscores"
        ))
    })
}

/// With the checks and the errors of `node:fs`.
fn path_of_url(global: &JSGlobalObject, url: JSValue) -> JsResult<PathLike<'static>> {
    let mut arguments = ArgumentsSlice::init(global.bun_vm(), core::slice::from_ref(&url));
    PathLike::from_js_required(global, &mut arguments, "path")
}

/// Relative to the file that called.
fn resolve_script(global: &JSGlobalObject, path: &[u8]) -> Option<Vec<u8>> {
    let caller = global.get_caller_src_loc();
    let caller = caller.str.to_utf8();
    let dir = bun_paths::dirname_or_root(caller.slice());
    let dir: &[u8] = if dir.is_empty() { b"." } else { dir };
    let mut resolved = (global.bun_vm().transpiler)
        .with_mut(|t| (t.resolver).resolve(dir, path, bun_ast::ImportKind::EntryPointRun))
        .ok()?;
    Some(resolved.path()?.text.to_vec())
}

struct Command {
    argv: CStringList,
    step: Step,
}

impl Command {
    fn new(argv: &[&[u8]], step: Step) -> Command {
        let argv = CStringList::from_parts(argv.iter().map(|&arg| [arg]));
        Command { argv, step }
    }
}

/// What the promise rejects with.
#[derive(thiserror::Error, Debug)]
enum Failure {
    #[cfg(not(any(target_os = "macos", windows)))]
    #[error("crontab not found in PATH")]
    NoCrontab,
    #[cfg(windows)]
    #[error("Could not find 'schtasks' in PATH")]
    NoSchtasks,
    #[cfg(target_os = "macos")]
    #[error("HOME environment variable not set")]
    NoHomeToWritePlist,
    #[cfg(target_os = "macos")]
    #[error("HOME not set")]
    NoHomeToDeletePlist,
    #[cfg(target_os = "macos")]
    #[error("Failed to create ~/Library/LaunchAgents directory")]
    CreateLaunchAgents,
    #[cfg(target_os = "macos")]
    #[error("Failed to find a private temporary directory for the logs")]
    NoLogDirectory,
    #[cfg(not(target_os = "macos"))]
    #[error("Out of memory")]
    NameTempFile,
    #[cfg_attr(
        not(any(target_os = "macos", windows)),
        error("Failed to create temp file")
    )]
    #[cfg_attr(target_os = "macos", error("Failed to create plist file"))]
    #[cfg_attr(windows, error("Failed to create temp XML file"))]
    CreateFile,
    #[cfg_attr(
        not(any(target_os = "macos", windows)),
        error("Failed to write temp file")
    )]
    #[cfg_attr(target_os = "macos", error("Failed to write plist"))]
    #[cfg_attr(windows, error("Failed to write temp XML file"))]
    WriteFile,
    #[error("Failed to spawn process: {}", .0.name())]
    PrepareSpawn(bun_spawn::Error),
    #[error("Failed to spawn process: {}", BStr::new(.0.name()))]
    Spawn(sys::Error),
    #[error("Failed to start reading the output")]
    StartReading,
    #[error("Failed to read process output: {}", BStr::new(.0.name()))]
    Read(sys::Error),
    #[error("Process exited with code {0}")]
    Exited(u8),
    #[error("Process killed by signal {0}")]
    Signaled(u8),
    #[error("Failed to wait for the process: {}", BStr::new(.0.name()))]
    Wait(sys::Error),
    #[cfg(windows)]
    #[error(transparent)]
    Schtasks(#[from] bun_cron::schtasks::CreateError),
    #[cfg(windows)]
    #[error(transparent)]
    TooManyTriggers(#[from] bun_cron::schtasks::TooManyTriggers),
}

/// The command to run, or `None` to resolve the promise.
type Next = Result<Option<Command>, Failure>;

/// A step is over when its child has exited and the child's output has ended, in either order.
enum Child {
    Running,
    Exited(Result<(), Failure>),
    OutputEnded(sys::Result<Vec<u8>>),
}

/// The calls in flight, in the order they were made. Not dropped with the runtime state: their polls are slots of `RareData`, which is freed first.
#[derive(Default)]
pub(crate) struct OsJobs(ManuallyDrop<JsCell<Vec<RefPtr<OsJob>>>>);

impl OsJobs {
    pub(crate) fn release_for_vm_teardown(&self) {
        if self.0.get().capacity() != 0 {
            removable_body_behind_value!(Cron, {
                for job in self.0.take() {
                    // The child outlives the VM, and the file is its input or the installed plist.
                    if let Some(file) = job.step.take().and_then(|(step, _)| step.into_file()) {
                        file.keep();
                    }
                }
            });
        }
    }
}

/// `OsJobs` holds it until `finish`.
#[derive(bun_ptr::CellRefCounted)]
pub(crate) struct OsJob {
    ref_count: Cell<u32>,
    promise: Cell<JSPromiseStrong>,
    global: GlobalRef,
    _keep_alive: JsKeepAlive,
    /// Taken once the job has its turn.
    first: Cell<Option<Result<Command, Failure>>>,
    /// `None` between two steps.
    step: Cell<Option<(Step, Child)>>,
    process: Cell<Option<ProcessHandle>>,
    /// Of the child's stdout, or on Windows its stderr.
    output: BufferedReader,
}

bun_spawn::link_impl_ProcessExit! {
    Cron for OsJob => |this| {
        // SAFETY: a live job installed the handler, and its handle detaches it.
        on_process_exit(status, _rusage) => removable_body_behind_value!(Cron, {
            RefPtr::init_ref(this).on_process_exit(status)
        }),
    }
}

impl OsJob {
    fn start(global: &JSGlobalObject, first: Result<Command, Failure>) -> JSValue {
        let promise = JSPromiseStrong::init(global);
        let promise_value = promise.value();
        let job = RefPtr::new(OsJob {
            ref_count: Cell::new(1),
            promise: Cell::new(promise),
            global: GlobalRef::from(global),
            _keep_alive: JsKeepAlive::active(),
            first: Cell::new(Some(first)),
            step: Cell::new(None),
            process: Cell::new(None),
            output: BufferedReader::init(),
        });
        let owner = Owner::new(PollTag::Cron, job.as_ptr().cast());
        // SAFETY: `owner` points to the heap allocation that holds this reader.
        unsafe { job.output.set_owner(owner) };
        let has_turn = (runtime_state().cron_os_jobs.0).with_mut(|jobs| {
            jobs.push(job.clone());
            jobs.len() == 1 || !backend::EDITS_ONE_TABLE
        });
        if has_turn {
            job.run_first();
        }
        promise_value
    }

    fn run_first(self: &RefPtr<Self>) {
        if let Some(first) = self.first.take() {
            self.run(first.map(Some));
        }
    }

    fn run(self: &RefPtr<Self>, next: Next) {
        let process = match next.and_then(|next| next.map(|c| self.spawn(c)).transpose()) {
            Ok(Some(process)) => process,
            Ok(None) => return self.finish(Ok(())),
            Err(failure) => return self.finish(Err(failure)),
        };
        process.set_exit_owner(self);
        let mut rusage = bun_core::ffi::zeroed();
        match process.watch_or_exit(&mut rusage) {
            Some(exit) => exit.dispatch(&rusage),
            None => self.process.set(Some(process)),
        }
    }

    fn spawn(&self, Command { argv, step }: Command) -> Result<ProcessHandle, Failure> {
        let vm = VirtualMachine::get();
        let event_loop = EventLoopHandle::init(vm.event_loop_ptr());
        #[cfg(windows)]
        let (schtasks, envp) = {
            let path = vm.env_loader().map.get(b"PATH").unwrap_or(b"");
            let found = bun_which::which(path, b"", b"schtasks");
            (
                found.ok_or(Failure::NoSchtasks)?,
                vm.env_loader().map.to_envp(),
            )
        };
        let options = SpawnOptions {
            stdin: Stdio::Ignore,
            stdout: step.stdout(),
            cwd: FileSystem::get().top_level_dir().into(),
            #[cfg(unix)]
            stderr: Stdio::Ignore,
            #[cfg(windows)]
            stderr: Stdio::Buffer,
            #[cfg(windows)]
            argv0: Some((&*schtasks).into()),
            ..SpawnOptions::default()
        };
        #[cfg(unix)]
        let env = None;
        #[cfg(windows)]
        let env = Some(envp.as_list());

        let mut spawned = spawn::spawn_process(&options, argv.as_list(), env)
            .map_err(Failure::PrepareSpawn)?
            .map_err(Failure::Spawn)?;

        let mut child = Child::OutputEnded(Ok(Vec::new()));
        if let Some(pipe) = spawned.stdout.take().or_else(|| spawned.stderr.take()) {
            self.output
                .update_flags(|f| f.insert(ReaderFlags::NONBLOCKING | ReaderFlags::SOCKET));
            let read = self
                .output
                .start_exclusive_pipe(bun_io::js_vm_ctx(), pipe)
                .map_err(|_| Failure::StartReading)?;
            child = (self.take_output(read)).map_or(Child::Running, Child::OutputEnded);
        }
        self.step.set(Some((step, child)));
        Ok(spawned.to_process_handle(event_loop))
    }

    /// `None` until the output has ended.
    fn take_output(&self, read: ReadResult) -> Option<sys::Result<Vec<u8>>> {
        match read {
            ReadResult::Pending => None,
            ReadResult::Done => Some(Ok(self.output.take_buffer())),
            ReadResult::Err(err) => {
                // As EOF does, so that a child that is still writing gets EPIPE and exits.
                self.output.deinit();
                Some(Err(err))
            }
        }
    }

    pub(crate) fn on_io(self: &RefPtr<Self>, event: IoEvent) {
        let read = self.output.read(bun_io::js_vm_ctx(), Some(event));
        let Some(output) = self.take_output(read) else {
            return;
        };
        match self.step.take() {
            Some((step, Child::Running)) => self.step.set(Some((step, Child::OutputEnded(output)))),
            Some((step, Child::Exited(exit))) => self.end_step(step, exit, output),
            other @ (Some((_, Child::OutputEnded(_))) | None) => {
                debug_assert!(false, "the output ended twice");
                self.step.set(other);
            }
        }
    }

    fn on_process_exit(self: &RefPtr<Self>, status: Status) {
        let exit = match status {
            Status::Running => return,
            Status::Exited(exited) if exited.code == 0 => Ok(()),
            Status::Exited(exited) => Err(Failure::Exited(exited.code)),
            Status::Signaled(signal) => Err(Failure::Signaled(signal)),
            Status::Err(err) => Err(Failure::Wait(err)),
        };
        match self.step.take() {
            Some((step, Child::Running)) => self.step.set(Some((step, Child::Exited(exit)))),
            Some((step, Child::OutputEnded(output))) => self.end_step(step, exit, output),
            other @ (Some((_, Child::Exited(_))) | None) => {
                debug_assert!(false, "the child exited twice");
                self.step.set(other);
            }
        }
    }

    fn end_step(
        self: &RefPtr<Self>,
        step: Step,
        exit: Result<(), Failure>,
        output: sys::Result<Vec<u8>>,
    ) {
        self.process.set(None);
        self.run(after(step, exit, output));
    }

    fn finish(self: &RefPtr<Self>, result: Result<(), Failure>) {
        let _entered = VirtualMachine::get().enter_event_loop_scope();
        let Some(job) = runtime_state().cron_os_jobs.0.with_mut(|jobs| {
            let i = jobs.iter().position(|job| job.as_ptr() == self.as_ptr())?;
            Some(jobs.remove(i))
        }) else {
            return;
        };
        let global = job.global;
        let mut promise = job.promise.take();
        let _ = match result {
            Ok(()) => promise.resolve(&global, JSValue::UNDEFINED),
            Err(failure) => {
                let message = failure.to_string();
                let error = EncodedSlice::utf8(message.as_bytes()).to_error_instance(&global);
                promise.reject_with_async_stack(&global, Ok(error))
            }
        };
        if backend::EDITS_ONE_TABLE
            && let Some(next) = (runtime_state().cron_os_jobs.0.get().first()).cloned()
        {
            next.run_first();
        }
    }
}

/// Takes `step`, so that its file is gone before the promise settles.
fn after(step: Step, exit: Result<(), Failure>, output: sys::Result<Vec<u8>>) -> Next {
    let output = output.map_err(Failure::Read)?;
    let failure = match exit {
        Err(failure) if !step.tolerates(&failure) => failure,
        _ => return step.next(&output),
    };
    #[cfg(windows)]
    if let Failure::Exited(_) = failure
        && let Some(explained) = bun_cron::schtasks::explain_failure(&output)
    {
        return Err(explained.into());
    }
    Err(failure)
}

type OwnedFile = sys::UnlinkOnDrop<ZBox>;

fn write_file(
    path: &[u8],
    (flag, mode): (i32, sys::Mode),
    contents: &[u8],
) -> Result<OwnedFile, Failure> {
    let flags = sys::O::WRONLY | sys::O::CREAT | flag;
    let tmp = sys::Tmpfile::open(Fd::cwd(), ZBox::from_bytes(path), flags, mode)
        .map_err(|_| Failure::CreateFile)?;
    tmp.file
        .write_all(contents)
        .map_err(|_| Failure::WriteFile)?;
    Ok(tmp.close())
}

/// Under a name that cannot be guessed.
#[cfg(not(target_os = "macos"))]
fn write_temp_file(suffix: &str, contents: &[u8]) -> Result<OwnedFile, Failure> {
    let mut buf = bun_paths::path_buffer_pool::get();
    let name = FileSystem::tmpname(suffix.as_bytes(), &mut buf.0, bun_core::fast_random())
        .map_err(|_| Failure::NameTempFile)?;
    let dir = bun_resolver::fs::RealFS::platform_temp_dir();
    let path = Path::resolve(&[bun_core::top_level_dir(), dir, name.as_bytes()]);
    write_file(&path, (sys::O::EXCL, 0o600), contents)
}

#[cfg(not(any(target_os = "macos", windows)))]
mod backend {
    use super::*;
    use bun_cron::crontab;

    /// Two calls at once would each install the table without the other's change.
    pub(super) const EDITS_ONE_TABLE: bool = true;

    pub(super) enum Step {
        /// `crontab -l`, to install what it prints with `entry` in place of the entry of `title`.
        List { title: Title, entry: Option<String> },
        /// `crontab <file>`
        Install(OwnedFile),
    }

    pub(super) fn register(job: &Registration<'_>) -> Result<Command, Failure> {
        list(&job.title, Some(crontab::entry(job)))
    }

    pub(super) fn remove(title: &Title) -> Result<Command, Failure> {
        list(title, None)
    }

    fn list(title: &Title, entry: Option<String>) -> Result<Command, Failure> {
        let title = title.clone();
        let step = Step::List { title, entry };
        Ok(Command::new(&[&find()?, b"-l"], step))
    }

    fn find() -> Result<Vec<u8>, Failure> {
        let path = bun_core::env_var::PATH.get().unwrap_or(b"/usr/bin:/bin");
        let found = bun_which::which(path, b"", b"crontab");
        Ok(found.ok_or(Failure::NoCrontab)?.to_vec())
    }

    impl Step {
        pub(super) fn stdout(&self) -> Stdio {
            match self {
                Step::List { .. } => Stdio::Buffer,
                Step::Install(_) => Stdio::Ignore,
            }
        }

        pub(super) fn tolerates(&self, failure: &Failure) -> bool {
            // How `crontab -l` says that there is no table.
            matches!((self, failure), (Step::List { .. }, Failure::Exited(1)))
        }

        pub(super) fn next(self, output: &[u8]) -> Next {
            let Step::List { title, entry } = self else {
                return Ok(None);
            };
            let mut table = crontab::without_entry(output, &title);
            let suffix = match entry {
                Some(entry) => {
                    table.extend_from_slice(entry.as_bytes());
                    "bun-cron-tmp"
                }
                None => "bun-cron-rm-tmp",
            };
            let file = write_temp_file(suffix, &table)?;
            let path = file.to_vec();
            let step = Step::Install(file);
            Ok(Some(Command::new(&[&find()?, &path], step)))
        }

        pub(super) fn into_file(self) -> Option<OwnedFile> {
            match self {
                Step::List { .. } => None,
                Step::Install(file) => Some(file),
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod backend {
    use super::*;
    use bun_core::env_var::HOME;
    use bun_sys::FdDirExt as _;

    pub(super) const EDITS_ONE_TABLE: bool = false;

    pub(super) enum Step {
        /// `launchctl bootout` of what the title named before, to load the new plist.
        BootoutOld(OwnedFile),
        /// `launchctl bootstrap`
        Bootstrap,
        /// `launchctl bootout`, to delete the plist.
        Bootout(Title),
    }

    pub(super) fn register(job: &Registration<'_>) -> Result<Command, Failure> {
        let home = HOME.get().ok_or(Failure::NoHomeToWritePlist)?;
        (Fd::cwd().make_path(&[home, b"/Library/LaunchAgents"].concat()))
            .map_err(|_| Failure::CreateLaunchAgents)?;
        let mut logs = bun_paths::path_buffer_pool::get();
        let logs = sys::darwin_user_temp_dir(&mut logs).ok_or(Failure::NoLogDirectory)?;
        let plist = write_file(
            &plist_path(home, &job.title),
            (sys::O::TRUNC, 0o644),
            bun_cron::launchd::plist(job, logs).as_bytes(),
        )?;
        Ok(bootout(&job.title, Step::BootoutOld(plist)))
    }

    pub(super) fn remove(title: &Title) -> Result<Command, Failure> {
        Ok(bootout(title, Step::Bootout(title.clone())))
    }

    fn plist_path(home: &[u8], title: &Title) -> Path {
        let mut path = Path::from(home);
        write!(path, "/Library/LaunchAgents/bun.cron.{title}.plist");
        path
    }

    fn bootout(title: &Title, step: Step) -> Command {
        let service = format!("gui/{}/bun.cron.{title}", sys::c::getuid());
        let argv = [b"/bin/launchctl", &b"bootout"[..], service.as_bytes()];
        Command::new(&argv, step)
    }

    impl Step {
        pub(super) fn stdout(&self) -> Stdio {
            Stdio::Ignore
        }

        pub(super) fn tolerates(&self, failure: &Failure) -> bool {
            // There may be nothing to boot out.
            !matches!(self, Step::Bootstrap)
                && matches!(failure, Failure::Exited(_) | Failure::Signaled(_))
        }

        pub(super) fn next(self, _: &[u8]) -> Next {
            match self {
                Step::BootoutOld(plist) => {
                    let plist = plist.keep();
                    let domain = format!("gui/{}", sys::c::getuid());
                    let argv = [
                        b"/bin/launchctl",
                        &b"bootstrap"[..],
                        domain.as_bytes(),
                        &plist,
                    ];
                    Ok(Some(Command::new(&argv, Step::Bootstrap)))
                }
                Step::Bootstrap => Ok(None),
                Step::Bootout(title) => {
                    let home = HOME.get().ok_or(Failure::NoHomeToDeletePlist)?;
                    let _ = sys::unlink(&plist_path(home, &title));
                    Ok(None)
                }
            }
        }

        pub(super) fn into_file(self) -> Option<OwnedFile> {
            match self {
                Step::BootoutOld(plist) => Some(plist),
                Step::Bootstrap | Step::Bootout(_) => None,
            }
        }
    }
}

#[cfg(windows)]
mod backend {
    use super::*;

    pub(super) const EDITS_ONE_TABLE: bool = false;

    pub(super) enum Step {
        /// `schtasks /create`
        Create(OwnedFile),
        /// `schtasks /delete`
        Delete,
    }

    pub(super) fn register(job: &Registration<'_>) -> Result<Command, Failure> {
        let xml = bun_cron::schtasks::task_xml(job)?;
        let file = write_temp_file("bun-cron-xml-tmp", xml.as_bytes())?;
        let (path, name) = (file.to_vec(), format!("bun-cron-{}", job.title));
        let argv = [
            &b"schtasks"[..],
            b"/create",
            b"/xml",
            &path,
            b"/tn",
            name.as_bytes(),
            b"/np",
            b"/f",
        ];
        Ok(Command::new(&argv, Step::Create(file)))
    }

    pub(super) fn remove(title: &Title) -> Result<Command, Failure> {
        let name = format!("bun-cron-{title}");
        let argv = [&b"schtasks"[..], b"/delete", b"/tn", name.as_bytes(), b"/f"];
        Ok(Command::new(&argv, Step::Delete))
    }

    impl Step {
        pub(super) fn stdout(&self) -> Stdio {
            Stdio::Ignore
        }

        pub(super) fn tolerates(&self, failure: &Failure) -> bool {
            // There may be no such task.
            matches!((self, failure), (Step::Delete, Failure::Exited(_)))
        }

        pub(super) fn next(self, _: &[u8]) -> Next {
            Ok(None)
        }

        pub(super) fn into_file(self) -> Option<OwnedFile> {
            match self {
                Step::Create(file) => Some(file),
                Step::Delete => None,
            }
        }
    }
}
