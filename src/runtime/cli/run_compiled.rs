use bun_sort::{SharedSort, SortByNumber};
use core::sync::atomic::{AtomicBool, Ordering};
use std::collections::BTreeSet;
use std::sync::{Arc, OnceLock};

use bstr::{BStr, BString};
use bun_bundler::bundle_v2::FileMap;
use bun_core::{Global, Output, ZBox, env_var};
use bun_crash_handler::build_id::write_hexadecimal;
use bun_exe_format::identity::find_process_identity;
use bun_jsc::compiled_program::identity_error_sentence;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_options_types::aot_options::ReadListener;
use bun_options_types::context::{HotReload, TestGlobals};
use bun_options_types::schema::api::DotEnvBehavior;
use bun_resolver::compiled_program::{
    FILE_IN_PLACE_OF_EXECUTABLE, FileInPlaceOfExecutable, ProgramFileStart,
};
use bun_standalone_graph::program_file::{NAME_OF_THIS_BUN, Trailer, offset_of_graph};
use bun_standalone_graph::{Error as GraphError, Graph};
use bun_sys::{Fd, File, Maybe, O};
use bun_threading::Guarded;
use bun_watcher::{Evictions, OwnedWatcher, WatchEvent, WatchList, Watcher, WatcherContext};

use super::compile_command::{
    CompileFailure, CompileProduct, RequestOrigin, compile_from_context, exit_with_failure,
    print_failure, print_log,
};
use crate::cli::command::{Context, ContextData};
use crate::cli::test::parallel::frame::{Frame, Reader};

static IS_FROM_DESCRIPTOR: AtomicBool = AtomicBool::new(false);
static GRAPH_DESCRIPTOR: OnceLock<Fd> = OnceLock::new();
static IS_CHECKED: AtomicBool = AtomicBool::new(false);
static FILES_OF_CHECK: OnceLock<Vec<Box<[u8]>>> = OnceLock::new();
static TEST_FILES_FOUND_BEFORE_BUILD: OnceLock<FoundTestFiles> = OnceLock::new();
/// `Compilation::importers`
static IMPORTERS: OnceLock<Vec<(Vec<u8>, Vec<u8>)>> = OnceLock::new();
static CLEARS_TERMINAL: AtomicBool = AtomicBool::new(false);
static RUNNING_TEST_FILE: Guarded<Vec<u8>> = Guarded::new(Vec::new());
static REFUSED_CHANGES: Guarded<Vec<RefusedChange>> = Guarded::new(Vec::new());
static FILES_RUN_FROM_SOURCE: Guarded<BTreeSet<Vec<u8>>> = Guarded::new(BTreeSet::new());
static FILES_THAT_KEPT_THEIR_RUN: Guarded<BTreeSet<Vec<u8>>> = Guarded::new(BTreeSet::new());
/// It is kept also where `REFUSED_CHANGES` is full or has it.
static NEWEST_REFUSAL_OF_RUNNING_TEST_FILE: Guarded<Option<Refusal>> = Guarded::new(None);
const MAX_LISTED_REFUSED_CHANGES: usize = 100;
static CRASH_REPORT: OnceLock<&'static [u8]> = OnceLock::new();
/// The entry points that stand in for what the runner does and no file of the run spells.
static STAND_IN: Guarded<Option<&'static FileMap>> = Guarded::new(None);

pub(crate) enum NonFileTarget<'a> {
    PackageScript(&'a [u8]),
    SeveralProcesses,
    Executable(&'a [u8]),
    ShellScript(&'a [u8]),
}

#[inline]
pub(crate) fn is_requested(ctx: &ContextData) -> bool {
    !runs_compiled_code()
        && !ctx.bundler_options.compile
        && ctx
            .bundler_options
            .aot
            .as_ref()
            .is_some_and(|aot| aot.runs_in_place)
}

#[inline]
pub(crate) fn reject(ctx: &ContextData, target: NonFileTarget<'_>) {
    if is_requested(ctx) {
        exit_non_file_target(target);
    }
}

#[cold]
#[inline(never)]
#[allow(clippy::needless_pass_by_value)] // the last thing the process does
fn exit_non_file_target(target: NonFileTarget<'_>) -> ! {
    match target {
        NonFileTarget::PackageScript(name) => Output::err_generic(
            "--aot does not apply to a package.json script ({}). It compiles a file: put --aot on the bun command inside the script",
            (BStr::new(name),),
        ),
        NonFileTarget::SeveralProcesses => Output::err_generic(
            "--aot does not apply to the processes that --filter, --workspaces, --parallel and --sequential start. Put --aot on the bun command inside the scripts",
            (),
        ),
        NonFileTarget::Executable(path) => Output::err_generic(
            "--aot does not apply to an executable ({}). It compiles a JavaScript or TypeScript file",
            (BStr::new(path),),
        ),
        NonFileTarget::ShellScript(path) => Output::err_generic(
            "--aot does not apply to a shell script ({}). It compiles a JavaScript or TypeScript file",
            (BStr::new(path),),
        ),
    }
    Global::exit(1)
}

/// The build reads the entry point at `path` from memory. A file on disk would be shared by every run in the folder.
pub(crate) fn set_stand_in(path: &[u8], text: &[u8]) {
    // The word `TestRunShowsStandIn:1`, for tests that read it.
    if number_behind_word(b"TestRunShowsStandIn:") == Some(1) {
        bun_core::print_errorln!(
            "AOT stand-in | {}\n{}AOT stand-in ends",
            BStr::new(path),
            BStr::new(text)
        );
    }
    let key = key_of_stand_in(path);
    let mut files = FileMap::default();
    if let Some(earlier) = *STAND_IN.lock() {
        for (key, text) in earlier.map.iter() {
            files.map.put(key, text.clone());
        }
    }
    files.map.put(&key, Box::from(text));
    // It lives as long as the build, which is the last thing the process does.
    *STAND_IN.lock() = Some(Box::leak(Box::new(files)));
}

fn key_of_stand_in(path: &[u8]) -> Vec<u8> {
    FileMap::key(path).into_owned()
}

// No file of the run spells what the runner does for `--globals=vitest`: `Jest::define_vitest_globals()` stores the names on `globalThis` before any file runs. This file
// stands in for that, so that a name which nothing else stores isn't taken for absent.
fn make_stand_in_for_globals_of_vitest() -> Box<[u8]> {
    use bun_js_parser::Jest;
    let mut text = b"const value = process.argv.at(-1)!;\nif (value === \"\\0never\") {\n".to_vec();
    for name in (Jest::GLOBALS.iter()).filter(|name| !Jest::is_of_bun_only(name)) {
        text.extend_from_slice(b"  (globalThis as any).");
        text.extend_from_slice(name.as_bytes());
        text.extend_from_slice(b" = JSON.parse(value);\n");
    }
    text.extend_from_slice(b"}\n");
    // The name of the module. No file is there.
    let mut path = bun_paths::Path::from_top_level_dir();
    path.push(b"node_modules/.cache/bun-test-globals-of-vitest.ts");
    set_stand_in(&path, &text);
    path.as_bytes().into()
}

pub(crate) fn files_in_memory() -> Option<&'static FileMap> {
    *STAND_IN.lock()
}

/// What `bun test` found, before `--changed` and `--shard` choose from it.
#[derive(Default)]
pub(crate) struct FoundTestFiles {
    pub(crate) paths: Vec<Box<[u8]>>,
    pub(crate) search_count: usize,
}

pub(crate) fn test_files_found_before_build() -> Option<&'static FoundTestFiles> {
    TEST_FILES_FOUND_BEFORE_BUILD.get()
}

#[cold]
#[inline(never)]
pub(crate) fn start(
    ctx: Context<'_>,
    entry_points: Vec<Box<[u8]>>,
    test_file_count: usize,
    found_test_files: &FoundTestFiles,
) -> ! {
    let typed: Vec<&'static [u8]> = bun_core::argv()
        .into_iter()
        .skip(1 + bun_core::bun_options_argc())
        .collect();
    let own_count = typed.len().saturating_sub(ctx.passthrough.len());
    let has_globals_of_vitest = ctx.test_options.globals == Some(TestGlobals::Vitest);
    let shares_process = ctx.test_options.isolate_modules;
    if let Some(aot) = ctx.bundler_options.aot.as_mut() {
        aot.has_globals_of_vitest = has_globals_of_vitest;
        if shares_process {
            let replaced = &mut aot.replaced_by_tests.builtins;
            replaced.extend(bun_aot::builtins::lists_laid_anew_between_test_files());
            replaced.sort_numbers();
            replaced.dedup();
        }
    }
    let checks_only = ctx
        .bundler_options
        .aot
        .as_ref()
        .is_some_and(|aot| aot.checks_only);

    let watched =
        (ctx.debug.hot_reload == HotReload::Watch).then(|| WatchedFiles::start(&entry_points));
    if let (Some(watched), Some(aot)) = (watched, ctx.bundler_options.aot.as_mut()) {
        aot.before_read = Some(ReadListener(Arc::new(move |path: &[u8]| {
            watched.add_read_file(path)
        })));
    }

    let said_before_the_build = bun_ast::Log::init();
    ctx.log.append_to(&said_before_the_build);

    let mut entry_points = entry_points;
    if has_globals_of_vitest {
        entry_points.push(make_stand_in_for_globals_of_vitest());
    }
    ctx.args.entry_points = entry_points;
    ctx.bundler_options.compile = true;
    ctx.bundler_options.inline_entrypoint_import_meta_main = true;
    ctx.bundler_options.outfile = Box::from(&b"program"[..]);
    // `bun run` and `bun test` put no value in place of `process.env.NODE_ENV`: the program may store another.
    ctx.bundler_options.env_behavior = DotEnvBehavior::LoadAllWithoutInlining;

    let product = match checks_only {
        true => CompileProduct::ReportsOnly,
        #[cfg(unix)]
        false => CompileProduct::UnnamedFile,
        #[cfg(not(unix))]
        false => CompileProduct::GraphBytes,
    };
    let outcome = match compile_from_context(&mut *ctx, product) {
        Err(error) => {
            print_log(&said_before_the_build);
            print_log(ctx.log);
            Output::err_generic("{}", (BStr::new(error.name()),));
            exit_or_wait_for_change(watched)
        }
        Ok(Err(failure)) => {
            if !ctx.log.has_errors() {
                ctx.log
                    .add_error_fmt(None, bun_ast::Loc::EMPTY, format_args!("the build failed"));
            }
            let target = &ctx.bundler_options.compile_target;
            print_log(&said_before_the_build);
            print_failure(ctx.log, RequestOrigin::BuildFlag, target, &failure);
            exit_or_wait_for_change(watched)
        }
        Ok(Ok(outcome)) => outcome,
    };
    // A program forked this process, and what goes to its stderr is the program's to read. One that reads nothing would leave it waiting in write().
    if env_var::NODE_CHANNEL_FD.get().is_some() {
        (ctx.log.msgs).with_taken(|msgs| msgs.retain(|message| message.kind == bun_ast::Kind::Err));
    }
    print_log(ctx.log);
    // A run from the sources has no image to say which names the files add to built-in objects.
    #[cfg(unix)]
    let program = outcome.unnamed_file.map(Program::Written);
    #[cfg(not(unix))]
    let program = outcome.graph_bytes.as_deref().map(Program::Bytes);
    let names_added: &[(u32, Vec<u8>)] = match program {
        Some(_) => &[],
        None => &outcome.names_added_to_builtins,
    };
    let importers = &outcome.importers[..];
    let has_result = watched.is_some()
        || !names_added.is_empty()
        || !importers.is_empty()
        || !found_test_files.paths.is_empty();
    let check_result =
        has_result.then(|| write_check_result(watched, importers, found_test_files, names_added));
    let handover = match program {
        Some(_) => Handover {
            flag: HandoverFlag::Graph,
            program,
            bytes_after: check_result.as_deref().unwrap_or_default(),
        },
        None => Handover {
            flag: HandoverFlag::Checked,
            program: check_result.as_deref().map(Program::Bytes),
            bytes_after: &[],
        },
    };
    log_what_is_handed_over(ctx, test_file_count, handover);
    hand_over(&typed, own_count, handover, ctx.original_cwd.as_deref())
}

/// With a word of `BUN_DEBUG_TEST_AOT_WORDS` that begins with `TestRun`, or with `BUN_JSC_logAOTPhaseTimes`: what the build of a test
/// run hands over, in one line. The hash tells two programs apart.
fn log_what_is_handed_over(ctx: &ContextData, test_file_count: usize, handover: Handover<'_>) {
    let words = env_var::BUN_DEBUG_TEST_AOT_WORDS.get_not_empty();
    let is_asked = words.is_some_and(|words| {
        bun_core::strings::split(words, b",").any(|word| word.starts_with(b"TestRun"))
    });
    let aot = ctx.bundler_options.aot.as_ref();
    if !(is_asked || env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true))
        || !aot.is_some_and(|aot| aot.runs_tests)
    {
        return;
    }
    match handover.flag {
        HandoverFlag::Graph => {
            bun_core::print_errorln!(
                "AOT test run | one program | test files {}",
                test_file_count
            );
            let (length, hash) = handover.program.map_or((0, 0), Program::length_and_hash);
            bun_core::print_errorln!(
                "AOT test run | the program | test files compiled {} | {} bytes | hash {:016x}",
                test_file_count,
                length,
                hash,
            )
        }
        HandoverFlag::Checked => bun_core::print_errorln!("AOT test run | no program"),
    }
}

/// With `BUN_JSC_logAOTPhaseTimes`: how long after the process began it has come this far. The stages of the compiler time
/// themselves. This is for what lies in front of the build, and behind it up to the first result.
pub(crate) fn log_step_of_test_run(step: core::fmt::Arguments<'_>) {
    if env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true) {
        let elapsed = bun_core::time::nano_timestamp() - bun_core::start_time();
        bun_core::print_errorln!(
            "AOT test run step | {} | at {} ms",
            step,
            elapsed / i128::from(bun_core::time::NS_PER_MS),
        );
    }
}

/// The same, the first time that the run reaches the step.
pub(crate) fn log_first_time_in_test_run(step: &'static str) {
    static REACHED: Guarded<Vec<&'static str>> = Guarded::new(Vec::new());
    if env_var::BUN_JSC_logAOTPhaseTimes.get() != Some(true) {
        return;
    }
    let mut reached = REACHED.lock();
    if reached.contains(&step) {
        return;
    }
    reached.push(step);
    drop(reached);
    log_step_of_test_run(format_args!("{step}"));
}

/// Resetting the kernel's peak RSS loses it, so record it here first. Returns the peak so far.
#[cfg(unix)]
pub(crate) fn record_peak_rss_kb(kilobytes: u64) -> u64 {
    use core::sync::atomic::AtomicU64;
    static PEAK_BEFORE_RESETS: AtomicU64 = AtomicU64::new(0);
    PEAK_BEFORE_RESETS
        .fetch_max(kilobytes, Ordering::Relaxed)
        .max(kilobytes)
}

/// `exited_mb` is what the kernel reports of exited workers. It folds in the processes that a worker waited for, and a spawned
/// process starts from the peak of its parent, so it says something about a worker only above the peak of this process.
pub(crate) fn peak_of_this_process_mb() -> u32 {
    #[cfg(unix)]
    let before_resets = record_peak_rss_kb(0) / 1024;
    #[cfg(not(unix))]
    let before_resets = 0;
    let peak = (Bun__AOT__peakResidentMegabytesOfProcess() as u64).max(before_resets);
    u32::try_from(peak).unwrap_or(u32::MAX)
}

pub(crate) fn logs_accounts() -> bool {
    env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true)
}

pub(crate) fn log_largest_worker(reported_mb: u32, exited_mb: u32) {
    if env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true) {
        let is_inherited = exited_mb as usize <= Bun__AOT__peakResidentMegabytesOfProcess();
        let peak_mb = reported_mb.max(if is_inherited { 0 } else { exited_mb });
        if peak_mb > 0 {
            bun_core::print_errorln!(
                "AOT test run | largest worker or child of a worker | peak {} MB",
                peak_mb
            );
        }
    }
}

/// With `BUN_JSC_logAOTPhaseTimes`: what a process of a test run has taken by its end, in one line, so that the lines of a run add
/// up to all of its processor time. Called on the main thread: what the process took less what that thread took is the other
/// threads'. "Waited for" is what its children took, and theirs, as far as each was waited for: for the coordinator that is every
/// worker.
pub(crate) fn log_account_of_process(who: core::fmt::Arguments<'_>) {
    #[cfg(unix)]
    if env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true) {
        let usage_of = |who: libc::c_int| {
            let mut usage: libc::rusage = bun_core::ffi::zeroed();
            bun_sys::c::getrusage(who, &mut usage);
            usage
        };
        let (own, children) = (usage_of(libc::RUSAGE_SELF), usage_of(libc::RUSAGE_CHILDREN));
        let mut main_thread = libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        bun_core::ffi::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut main_thread);
        let ms = |time: libc::timeval| time.tv_sec as i64 * 1000 + time.tv_usec as i64 / 1000;
        bun_core::print_errorln!(
            "AOT account | {} | wall {} ms | user {} ms | system {} ms | main thread {} ms | waited for: user {} ms | system {} ms | minor faults {} | major faults {} | switches of its own will {} | against it {} | peak {} MB",
            who,
            (bun_core::time::nano_timestamp() - bun_core::start_time()) / 1_000_000,
            ms(own.ru_utime),
            ms(own.ru_stime),
            main_thread.tv_sec as i64 * 1000 + main_thread.tv_nsec as i64 / 1_000_000,
            ms(children.ru_utime),
            ms(children.ru_stime),
            own.ru_minflt,
            own.ru_majflt,
            own.ru_nvcsw,
            own.ru_nivcsw,
            peak_of_this_process_mb(),
        );
        Output::flush();
    }
    #[cfg(not(unix))]
    let _ = who;
}

fn number_behind_word(prefix: &[u8]) -> Option<u32> {
    let words = env_var::BUN_DEBUG_TEST_AOT_WORDS.get_not_empty()?;
    let mut words = bun_core::strings::split(words, b",");
    let digits = words.find_map(|word| word.strip_prefix(prefix))?;
    bun_core::fmt::parse_int::<u32>(digits, 10).ok()
}

fn hand_over(
    typed: &[&'static [u8]],
    own_count: usize,
    handover: Handover<'_>,
    original_cwd: Option<&[u8]>,
) -> ! {
    // `bun run`: the one loader of the process has read the files, for the run command where it looked for a script, else for the build.
    if let Some(loader) =
        bun_dotenv::instance().filter(|_| !HAS_HANDED_ON_ENVIRONMENT.load(Ordering::Relaxed))
    {
        // SAFETY: this is the main thread, the only one that has the loader.
        hand_on_environment(unsafe { &(*loader).map });
    }
    start_second_process(typed, own_count, handover, original_cwd)
}

struct WatchedFiles {
    watcher: OwnedWatcher,
    working_directory: Vec<u8>,
    paths: Guarded<Vec<Vec<u8>>>,
}

struct RestartOnChange;

impl WatcherContext for RestartOnChange {
    fn on_file_update(
        &mut self,
        events: &[WatchEvent],
        _: &[&[u8]],
        _: &WatchList,
        _: &mut Evictions,
    ) {
        if events.is_empty() {
            return;
        }
        Output::flush();
        bun_removable_features::removable_body!(HotReload, Abort, {
            bun_core::reload_process(
                CLEARS_TERMINAL.load(Ordering::Relaxed),
                bun_core::OnReloadFailure::Exit,
            );
        });
    }

    fn on_error(&mut self, error: bun_sys::Error) {
        Output::err_generic("--watch could not watch the program's files: {}", (&error,));
        Global::exit(1)
    }
}

impl WatchedFiles {
    #[cold]
    #[inline(never)]
    fn start(entry_points: &[Box<[u8]>]) -> &'static WatchedFiles {
        decide_whether_to_clear_terminal();
        let working_directory = super::check_command::working_directory();
        let directory: &'static [u8] = Box::leak(working_directory.clone().into_boxed_slice());
        let started = Watcher::init(Box::new(RestartOnChange), directory).and_then(|watcher| {
            watcher.start()?;
            Ok(watcher)
        });
        let watcher = match started {
            Ok(watcher) => watcher,
            Err(error) => {
                Output::err_generic("--watch could not start: {}", (error.name(),));
                Global::exit(1)
            }
        };
        let watched: &'static WatchedFiles = Box::leak(Box::new(WatchedFiles {
            watcher,
            working_directory,
            paths: Guarded::new(Vec::new()),
        }));
        // They are not read if the options are wrong.
        let in_memory = files_in_memory();
        for entry_point in entry_points {
            if !in_memory.is_some_and(|files| files.contains(entry_point)) {
                watched.add(entry_point);
            }
        }
        watched
    }

    fn add_read_file(&self, path: &[u8]) {
        if !bun_core::strings::contains(path, b"/node_modules/") {
            self.add(bun_sema_driver::host::to_native(path));
        }
    }

    fn add(&self, path: &[u8]) {
        let path = bun_paths::Path::resolve(&[&self.working_directory, path]);
        let _ = self.watcher.add_file_by_path_slow(&path);
        self.paths.lock().push(path.to_vec());
    }
}

fn decide_whether_to_clear_terminal() {
    let keeps_by_default = !Output::enable_ansi_colors_stdout();
    let keeps = match bun_dotenv::instance() {
        // SAFETY: this is the main thread, the only one that has the loader.
        Some(loader) => unsafe { (*loader).has_set_no_clear_terminal_on_reload(keeps_by_default) },
        None => {
            (bun_dotenv::HAS_NO_CLEAR_SCREEN_CLI_FLAG.get().copied()).unwrap_or(keeps_by_default)
        }
    };
    CLEARS_TERMINAL.store(!keeps, Ordering::Relaxed);
}

fn exit_or_wait_for_change(watched: Option<&'static WatchedFiles>) -> ! {
    if watched.is_none() {
        Global::exit(1)
    }
    decide_whether_to_clear_terminal();
    Output::flush();
    loop {
        std::thread::park();
    }
}

/// The files that the build has read, each with a zero byte behind it, and one more zero byte. Then the names: the holder and the
/// length of the name, four bytes each, and the name, which may hold any byte.
fn write_check_result(
    watched: Option<&WatchedFiles>,
    importers: &[(Vec<u8>, Vec<u8>)],
    found_test_files: &FoundTestFiles,
    names_added: &[(u32, Vec<u8>)],
) -> Vec<u8> {
    let mut paths = watched.map_or_else(Vec::new, |watched| {
        core::mem::take(&mut *watched.paths.lock())
    });
    paths.shared_sort();
    paths.dedup();
    let mut result = Vec::new();
    for path in paths {
        result.extend_from_slice(&path);
        result.push(0);
    }
    result.push(0);
    for path in importers
        .iter()
        .flat_map(|(file, importer)| [file, importer])
    {
        result.extend_from_slice(path);
        result.push(0);
    }
    result.push(0);
    result.extend_from_slice(&(found_test_files.search_count as u32).to_ne_bytes());
    for path in &found_test_files.paths {
        result.extend_from_slice(path);
        result.push(0);
    }
    result.push(0);
    for (holder, name) in names_added {
        result.extend_from_slice(&holder.to_ne_bytes());
        result.extend_from_slice(&(name.len() as u32).to_ne_bytes());
        result.extend_from_slice(name);
    }
    result
}

/// `CompileProduct::UnnamedFile`
#[cfg(unix)]
#[derive(Copy, Clone)]
pub(crate) struct WrittenProgram {
    descriptor: Fd,
    pub(crate) length: usize,
}

#[derive(Copy, Clone)]
enum Program<'a> {
    Bytes(&'a [u8]),
    #[cfg(unix)]
    Written(WrittenProgram),
}

impl Program<'_> {
    fn length_and_hash(self) -> (usize, u64) {
        match self {
            Program::Bytes(bytes) => (bytes.len(), bun_wyhash::hash(bytes)),
            #[cfg(unix)]
            Program::Written(WrittenProgram { descriptor, length }) => {
                let (access, flags) = (libc::PROT_READ, libc::MAP_SHARED);
                let mapped = bun_sys::Mmap::new(length, access, flags, descriptor, 0);
                let hash = mapped.map_or(0, |mapped| {
                    // SAFETY: nothing writes to the file until it is unmapped.
                    bun_wyhash::hash(unsafe { mapped.as_slice() })
                });
                (length, hash)
            }
        }
    }
}

#[derive(Copy, Clone)]
struct Handover<'a> {
    flag: HandoverFlag,
    program: Option<Program<'a>>,
    /// The check result after a graph.
    bytes_after: &'a [u8],
}

/// The flag that tells the second process what its descriptor holds.
#[derive(Copy, Clone)]
enum HandoverFlag {
    Graph,
    Checked,
}

impl HandoverFlag {
    fn prefix(self) -> &'static [u8] {
        match self {
            HandoverFlag::Graph => b"--aot-graph-fd=",
            HandoverFlag::Checked => b"--aot-checked=",
        }
    }
}

const NO_DESCRIPTOR: &[u8] = b"-";

#[cold]
#[inline(never)]
pub(crate) fn print_failure_and_exit(ctx: &ContextData, failure: &CompileFailure) -> ! {
    exit_with_failure(
        ctx.log,
        RequestOrigin::BuildFlag,
        &ctx.bundler_options.compile_target,
        failure,
    )
}

pub(crate) fn temporary_path(directory: &[u8]) -> ZBox {
    let mut name_buffer = [0u8; 64];
    let name = bun_paths::fs::FileSystem::tmpname(
        b"bun-program",
        &mut name_buffer,
        bun_core::fast_random(),
    )
    .expect("64 bytes hold a temporary name");
    bun_paths::Path::from_parts(&[directory, name]).to_zbox()
}

#[cfg(unix)]
fn create_deleted_file(directory: &[u8]) -> Maybe<File> {
    let path = temporary_path(directory);
    let file = File::from_fd(bun_sys::openat(
        Fd::cwd(),
        &path,
        O::RDWR | O::CREAT | O::EXCL | O::CLOEXEC,
        0o700,
    )?);
    bun_sys::unlinkat(Fd::cwd(), &path)?;
    Ok(file)
}

/// Where the compiled program waits for the process that runs it, best first.
#[cfg(unix)]
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum ProgramFile {
    Memfd,
    /// Not on macOS, which maps shared memory neither executable nor private.
    SharedMemory,
    Deleted,
}

/// `/dev/shm` is mounted `noexec` in most containers, and the engine maps the code from the file.
#[cfg(target_os = "linux")]
fn can_map_code(descriptor: Fd) -> bool {
    let size = bun_sys::page_size();
    let (access, flags) = (libc::PROT_READ | libc::PROT_EXEC, libc::MAP_PRIVATE);
    bun_sys::Mmap::new(size, access, flags, descriptor, 0).is_ok()
}

#[cfg(target_os = "linux")]
fn create_shared_memory() -> Option<File> {
    // What `shm_open` and `shm_unlink` do. Before glibc 2.34 they are in librt, which Bun does not link.
    let file = create_deleted_file(b"/dev/shm").ok()?;
    can_map_code(file.handle()).then_some(file)
}

#[cfg(target_os = "freebsd")]
fn create_shared_memory() -> Option<File> {
    bun_sys::freebsd::create_shared_memory().map(File::from_fd)
}

#[cfg(unix)]
fn create_unnamed_file(first: ProgramFile) -> Maybe<(File, ProgramFile)> {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    if first == ProgramFile::Memfd && bun_sys::can_use_memfd() {
        if let Ok(descriptor) = bun_sys::memfd_create(
            c"bun-compiled-program".into(),
            bun_sys::MemfdFlags::Executable,
        ) {
            return Ok((File::from_fd(descriptor), ProgramFile::Memfd));
        }
    }
    #[cfg(any(target_os = "linux", target_os = "freebsd"))]
    if first <= ProgramFile::SharedMemory {
        if let Some(file) = create_shared_memory() {
            return Ok((file, ProgramFile::SharedMemory));
        }
    }
    let _ = first;
    let file = create_deleted_file(bun_resolver::fs::RealFS::tmpdir_path())?;
    Ok((file, ProgramFile::Deleted))
}

#[cfg(unix)]
fn write_to_unnamed_file(parts: &[&[u8]], first: ProgramFile) -> Maybe<Fd> {
    let mut first = match env_var::BUN_DEBUG_TEST_AOT_PROGRAM_FILE.get() {
        Some(b"shared-memory") => ProgramFile::SharedMemory,
        Some(b"deleted") => ProgramFile::Deleted,
        _ => first,
    };
    let mut is_last_try = false;
    loop {
        let (error, kind) = match create_unnamed_file(first) {
            Ok((file, kind)) => match write_to_empty_file(file.fd(), kind, parts) {
                Ok(()) => return Ok(file.into_raw()),
                Err(error) => (error, kind),
            },
            // The kinds before it are passed over where they cannot be made.
            Err(error) => (error, ProgramFile::Deleted),
        };
        if is_last_try {
            return Err(error);
        }
        is_last_try = true;
        // Memory can be full where the disk is not, and the disk where memory is not.
        first = match kind {
            ProgramFile::Deleted => ProgramFile::Memfd,
            ProgramFile::Memfd | ProgramFile::SharedMemory => ProgramFile::Deleted,
        };
    }
}

/// `parts`, one behind the other.
#[cfg(unix)]
fn write_to_empty_file(descriptor: Fd, kind: ProgramFile, parts: &[&[u8]]) -> Maybe<()> {
    #[cfg(target_os = "linux")]
    if copy_into_mapping_of_empty_file(descriptor, kind, parts) {
        return Ok(());
    }
    let _ = kind;
    write_from_position(descriptor, 0, parts)
}

#[cfg(unix)]
fn write_from_position(descriptor: Fd, mut position: i64, parts: &[&[u8]]) -> Maybe<()> {
    for mut bytes in parts.iter().copied() {
        while !bytes.is_empty() {
            let count = bun_sys::pwrite(descriptor, bytes, position)?;
            bytes = &bytes[count..];
            position += count as i64;
        }
    }
    Ok(())
}

#[cfg(unix)]
pub(crate) fn write_program_or_exit(parts: &[&[u8]]) -> WrittenProgram {
    match write_to_unnamed_file(parts, ProgramFile::Memfd) {
        Ok(descriptor) => WrittenProgram {
            descriptor,
            length: parts.iter().map(|part| part.len()).sum(),
        },
        Err(error) => exit_write_failed(&error),
    }
}

/// The run waits while a program of hundreds of megabytes is written. Threads that write to one file wait for each other. Threads
/// that copy into a mapping of it do not.
///
/// `false`: the file holds nothing that counts, and the caller writes it.
#[cfg(target_os = "linux")]
fn copy_into_mapping_of_empty_file(descriptor: Fd, kind: ProgramFile, parts: &[&[u8]]) -> bool {
    const MIN_BYTES: usize = 16 << 20;
    const MIN_BYTES_OF_THREAD: usize = 4 << 20;
    let length: usize = parts.iter().map(|part| part.len()).sum();
    if length < MIN_BYTES {
        return false;
    }
    // A store to a page that there is no room for ends the process. With the room taken first, it is an error of this call.
    let has_room = match kind == ProgramFile::Memfd && !may_refuse_memory() {
        true => bun_sys::ftruncate(descriptor, length as i64).is_ok(),
        false => bun_sys::linux::fallocate(descriptor.native(), 0, length as i64),
    };
    if !has_room {
        return false;
    }
    let (access, flags) = (libc::PROT_READ | libc::PROT_WRITE, libc::MAP_SHARED);
    let Ok(mut mapped) = bun_sys::Mmap::new(length, access, flags, descriptor, 0) else {
        return false;
    };
    let share = length
        .div_ceil(usize::from(bun_core::get_thread_count()))
        .max(MIN_BYTES_OF_THREAD);
    // SAFETY: the mapping may be written, and nothing else has the file.
    let mut room = unsafe { mapped.as_mut_slice() };
    let mut shares = Vec::new();
    for part in parts {
        let (target, behind) = room.split_at_mut(part.len());
        shares.extend(target.chunks_mut(share).zip(part.chunks(share)));
        room = behind;
    }
    let pool = bun_threading::work_pool::WorkPool::get();
    if pool.has_workers() {
        let copy = |(): &(), share: &mut (&mut [u8], &[u8]), _| share.0.copy_from_slice(share.1);
        pool.each_ptr((), copy, &mut shares);
    } else {
        for_each_on_threads(shares, |(target, source)| target.copy_from_slice(source));
    }
    true
}

#[cfg(target_os = "linux")]
fn may_refuse_memory() -> bool {
    let setting = File::read_from(Fd::cwd(), b"/proc/sys/vm/overcommit_memory");
    !setting.is_ok_and(|text| matches!(text.first(), Some(b'0' | b'1')))
}

/// `run` for each of `tasks`, on this thread and on as many others as there are further tasks. Where the system has reached a limit
/// of threads it gives fewer, or none: those that run take what is left.
pub(crate) fn for_each_on_threads<Task: Send>(tasks: Vec<Task>, run: impl Fn(Task) + Sync) {
    let others = tasks.len().saturating_sub(1);
    let tasks = Guarded::new(tasks);
    let run_what_is_left = || {
        loop {
            let Some(task) = tasks.lock().pop() else {
                return;
            };
            run(task);
        }
    };
    std::thread::scope(|scope| {
        for _ in 0..others {
            // SAFETY: no state of a VM goes along. `Task` is `Send` and `run` is `Sync`, which a VM, its event loop and its global object are not.
            let thread = std::thread::Builder::new();
            if thread.spawn_scoped(scope, run_what_is_left).is_err() {
                break;
            }
        }
        run_what_is_left();
    });
}

#[cold]
fn exit_write_failed(error: &bun_sys::Error) -> ! {
    Output::err_generic(
        "--aot could not write the compiled program to a temporary file: {}",
        (error,),
    );
    Global::exit(1)
}

fn second_process_arguments(
    typed: &[&'static [u8]],
    own_count: usize,
    handover_flag: &[u8],
) -> Vec<Vec<u8>> {
    let mode_flag = typed[..own_count]
        .iter()
        .position(|token| matches!(*token, b"--aot" | b"--debug-aot"));
    let mut arguments: Vec<Vec<u8>> = Vec::with_capacity(typed.len() + 1);
    if mode_flag.is_none() {
        arguments.push(handover_flag.to_vec());
    }
    for (index, token) in typed.iter().enumerate() {
        if mode_flag == Some(index) {
            arguments.push(handover_flag.to_vec());
        } else {
            arguments.push(token.to_vec());
        }
    }
    arguments
}

#[cfg(unix)]
fn start_second_process(
    typed: &[&'static [u8]],
    own_count: usize,
    handover: Handover<'_>,
    original_cwd: Option<&[u8]>,
) -> ! {
    let after = handover.bytes_after;
    let written = handover.program.map(|program| match program {
        Program::Bytes(bytes) => write_to_unnamed_file(&[bytes, after], ProgramFile::Memfd),
        Program::Written(WrittenProgram { descriptor, length }) => {
            write_from_position(descriptor, length as i64, &[after]).map(|()| descriptor)
        }
    });
    let descriptor = match written {
        None => None,
        Some(Ok(descriptor)) => Some(descriptor),
        Some(Err(error)) => exit_write_failed(&error),
    };
    let descriptor_text = descriptor.map(|descriptor| descriptor.native().to_string());
    let descriptor_text = descriptor_text
        .as_ref()
        .map_or(NO_DESCRIPTOR, String::as_bytes);
    let arguments = second_process_arguments(
        typed,
        own_count,
        &[handover.flag.prefix(), descriptor_text].concat(),
    );
    let arguments: Vec<&[u8]> = arguments.iter().map(Vec::as_slice).collect();
    if let Some(Err(error)) =
        original_cwd.map(|directory| bun_sys::chdir(&ZBox::from_bytes(directory)))
    {
        Output::err_generic("--aot could not start bun again: {}", (&error,));
        Global::exit(1)
    }
    Output::flush();
    let errno = bun_core::exec_self(&arguments, descriptor);
    Output::err_generic("--aot could not start bun again: errno {}", (errno,));
    Global::exit(1)
}

/// Whether each inherited descriptor is open, starting at descriptor 3.
#[cfg(windows)]
fn list_inherited_extra_descriptors() -> Box<[bool]> {
    use bun_sys::windows_format::crt_descriptors::{MAX_COUNT, open_states};
    let initial_states = open_states(bun_sys::windows::inherited_descriptors()).take(MAX_COUNT);
    (0..)
        .zip(initial_states)
        .skip(3)
        .map(|(fd, was_open)| was_open && Fd::from_crt(fd).native() as isize > 0)
        .collect()
}

#[cfg(windows)]
fn write_to_named_file(bytes: &[u8], bytes_after: &[u8]) -> Maybe<bun_sys::Tmpfile<ZBox>> {
    let program = bun_sys::Tmpfile::open(
        Fd::cwd(),
        temporary_path(bun_resolver::fs::RealFS::tmpdir_path()),
        O::RDWR | O::CREAT | O::EXCL,
        0o700,
    )?;
    program.file.write_all(bytes)?;
    program.file.write_all(bytes_after)?;
    Ok(program)
}

#[cfg(windows)]
fn run_second_process(arguments: Vec<Vec<u8>>, original_cwd: Option<&[u8]>) -> u32 {
    use crate::api::bun_process::{Status, sync};

    let executable = match bun_core::self_exe_path() {
        Ok(executable) => executable,
        Err(error) => {
            Output::err_generic(
                "--aot could not start bun again: {}",
                (BStr::new(error.name()),),
            );
            return 1;
        }
    };
    let own_name = bun_core::argv().get(0).unwrap_or(executable);
    let mut argv: Vec<Box<[u8]>> = Vec::with_capacity(arguments.len() + 1);
    argv.push(Box::from(own_name.as_bytes()));
    argv.extend(arguments.into_iter().map(Vec::into_boxed_slice));

    bun_spawn::ctrl_c::install();
    let spawned = sync::spawn(&sync::Options {
        argv,
        argv0: Some(executable.into()),
        cwd: original_cwd.map(Box::<[u8]>::from).unwrap_or_default(),
        envp: None,
        stderr: sync::SyncStdio::Inherit,
        stdout: sync::SyncStdio::Inherit,
        stdin: sync::SyncStdio::Inherit,
        inherited_extra_fds: list_inherited_extra_descriptors(),
        ..Default::default()
    });
    match spawned {
        Err(error) => {
            Output::err_generic(
                "--aot could not start bun again: {}",
                (BStr::new(error.name()),),
            );
            1
        }
        Ok(Err(error)) => {
            Output::err_generic("--aot could not start bun again: {}", (&error,));
            1
        }
        Ok(Ok(result)) => match result.status {
            Status::Exited(exited) => exited.raw,
            Status::Err(error) => {
                Output::err_generic("--aot could not start bun again: {}", (&error,));
                1
            }
            Status::Signaled(_) | Status::Running => 1,
        },
    }
}

#[cfg(windows)]
fn start_second_process(
    typed: &[&'static [u8]],
    own_count: usize,
    handover: Handover<'_>,
    original_cwd: Option<&[u8]>,
) -> ! {
    let Some(Program::Bytes(bytes)) = handover.program else {
        let arguments = second_process_arguments(
            typed,
            own_count,
            &[handover.flag.prefix(), NO_DESCRIPTOR].concat(),
        );
        Output::flush();
        Global::exit(run_second_process(arguments, original_cwd))
    };
    let program = write_to_named_file(bytes, handover.bytes_after)
        .unwrap_or_else(|error| exit_write_failed(&error));
    let handle = program.file.fd().native();
    let _ = bun_sys::windows::make_inheritable(handle);
    let descriptor_text = (handle as usize).to_string();
    let arguments = second_process_arguments(
        typed,
        own_count,
        &[handover.flag.prefix(), descriptor_text.as_bytes()].concat(),
    );
    Output::flush();
    let exit_code = run_second_process(arguments, original_cwd);
    drop(program);
    Global::exit(exit_code)
}

fn parse_descriptor(text: &[u8]) -> Option<Fd> {
    if text.is_empty() || !text.iter().all(u8::is_ascii_digit) {
        return None;
    }
    let text = core::str::from_utf8(text).ok()?;
    #[cfg(unix)]
    {
        text.parse::<i32>().ok().map(Fd::from_native)
    }
    #[cfg(windows)]
    {
        let handle = text.parse::<isize>().ok()?;
        Some(Fd::from_system(handle as *mut core::ffi::c_void))
    }
}

#[cold]
#[inline(never)]
pub(crate) fn use_graph_descriptor(text: &[u8]) {
    if Graph::get_ref().is_some() {
        return;
    }
    let Some(descriptor) = parse_descriptor(text) else {
        Output::err_generic(
            "--aot-graph-fd: \"{}\" is not a file descriptor",
            (BStr::new(text),),
        );
        Global::exit(1)
    };
    let failure = match Graph::from_descriptor(descriptor) {
        Ok(Some(_)) => {
            IS_FROM_DESCRIPTOR.store(true, Ordering::Relaxed);
            let _ = GRAPH_DESCRIPTOR.set(descriptor);
            remember_check_result(&Graph::read_after_graph(descriptor).unwrap_or_default());
            return;
        }
        Ok(None) => "empty",
        Err(error) => error.name(),
    };
    Output::err_generic(
        "--aot-graph-fd: the compiled program could not be read ({})",
        (failure,),
    );
    Global::exit(1)
}

#[cfg(all(unix, not(bun_locked_environment)))]
pub(crate) fn writes_program_alone() -> bool {
    bun_core::getenv_z(bun_core::zstr!("BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING")).is_some()
        && env_var::BUN_AOT_WRITES_PROGRAM_ALONE.get() == Some(true)
}

#[cfg(not(all(unix, not(bun_locked_environment))))]
pub(crate) fn writes_program_alone() -> bool {
    false
}

/// The file can be started as the executable could: a shell script at its head starts this Bun with the file.
pub(crate) fn launcher_of_program_file() -> Vec<u8> {
    let bun = bun_core::self_exe_path().unwrap_or(bun_core::zstr!("bun"));
    [
        &b"#!/bin/sh\ncase \"$0\" in /*) file=\"$0\";; *) file=\"$PWD/$0\";; esac\n"[..],
        b"export BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING=\"${BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING-launcher}\"\n",
        b"exec ",
        &to_shell_word(bun.as_bytes()),
        b" --aot-program-file=\"$file\" --aot-program-argv0=\"$0\" \"$@\"\n",
    ]
    .concat()
}

fn to_shell_word(text: &[u8]) -> Vec<u8> {
    let is_plain = |byte: &u8| match byte {
        b'-' | b'.' | b'/' | b':' | b'_' => true,
        b'\\' => cfg!(windows),
        byte => byte.is_ascii_alphanumeric(),
    };
    if text.iter().all(is_plain) {
        return text.to_vec();
    }
    if cfg!(windows) {
        return [b"\"", text, b"\""].concat();
    }
    let parts: Vec<&[u8]> = bun_core::strings::split(text, b"'").collect();
    [b"'", &parts.join(&b"'\\''"[..])[..], b"'"].concat()
}

/// With this Bun: no other build runs the file. With the whole path: `--cwd` and scripts leave the shell in another folder.
pub(crate) fn command_that_runs_program_file(outfile: &[u8]) -> Vec<u8> {
    let this_bun = bun_core::self_exe_path().map_or(&b"bun"[..], |path| path.as_bytes());
    let on_path = bun_which::which(env_var::PATH::get().unwrap_or_default(), b"", b"bun");
    let mut buffer = bun_paths::path_buffer_pool::get();
    let on_path = on_path.and_then(|found| bun_sys::realpath(&found, &mut buffer).ok());
    let bun = match on_path == Some(this_bun) {
        true => b"bun",
        false => this_bun,
    };
    let outfile = ZBox::from_bytes(bun_paths::without_trailing_sep(outfile));
    let path = bun_sys::realpath(&outfile, &mut buffer).unwrap_or(outfile.as_bytes());
    let command = [bun, PROGRAM_FILE_FLAG, path]
        .map(to_shell_word)
        .join(&b' ');
    match cfg!(unix) && env_var::feature_flag::BUN_BE_BUN::get().unwrap_or(false) {
        true => [b"BUN_BE_BUN=1 ", &command[..]].concat(),
        false => command,
    }
}

/// The first word of the command line. Every word behind the path belongs to the program, but for `--aot-program-argv0=`, with which a launcher says what was typed to start the file.
pub(crate) const PROGRAM_FILE_FLAG: &[u8] = b"--aot-program-file";

#[inline]
pub(crate) fn has_program_file_flag() -> bool {
    let first = bun_core::argv().get(1 + bun_core::bun_options_argc());
    let rest = first.and_then(|first| first.as_bytes().strip_prefix(PROGRAM_FILE_FLAG));
    matches!(rest, Some([] | [b'=', ..]))
}

/// The size of the file behind `PROGRAM_FILE_FLAG`, else 0.
/// Allocates nothing: it is asked before the allocator has started, and before `BUN_OPTIONS` is among the arguments.
///
/// # Safety
/// The arguments are those of `main`.
#[cfg(any(target_os = "linux", target_os = "android"))]
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__sizeOfProgramFile(
    argc: core::ffi::c_int,
    argv: *const bun_core::CStrRef<'static>,
) -> usize {
    // SAFETY: the C runtime passes `argc` strings.
    let argv = unsafe { core::slice::from_raw_parts(argv, argc as usize) };
    let first = (argv.get(1)).map(|first| first.to_cstr().to_bytes_with_nul());
    let rest = first.and_then(|first| first.strip_prefix(PROGRAM_FILE_FLAG));
    let path = match (rest, argv.get(2)) {
        (Some([b'=', path @ ..]), _) => path.as_ptr().cast(),
        (Some([0]), Some(path)) => path.as_ptr(),
        _ => return 0,
    };
    let mut status: libc::stat = bun_core::ffi::zeroed();
    // SAFETY: `path` ends with a NUL, and `status` is writable.
    match unsafe { libc::fstatat(libc::AT_FDCWD, path, &raw mut status, 0) } {
        0 => status.st_size as usize,
        _ => 0,
    }
}

fn exit_for_unreadable_program_file(path: &[u8], error: impl bun_core::output::ErrName) -> ! {
    let path = bun_core::fmt::quote(path);
    Output::err(error, "could not read the program file {}", (path,));
    Global::exit(1)
}

fn exit_for_damaged_program_file(path: &[u8]) -> ! {
    bun_core::err_generic!(
        "{} is not a program file, or a part of it is missing",
        bun_core::fmt::quote(path)
    );
    bun_core::note!("bun compile --no-compile-runtime writes program files");
    Global::exit(1)
}

/// Exits unless the file is one that this Bun has written.
fn open_program_file(path: &[u8]) -> (File, Trailer) {
    // Without `O_NONBLOCK`, opening a named pipe waits for a writer.
    let opened = File::openat(Fd::cwd(), path, O::RDONLY | O::CLOEXEC | O::NONBLOCK, 0)
        .and_then(|file| Ok((Trailer::read(&file)?, file)));
    let (trailer, file) = match opened {
        Ok((Some(trailer), file)) => (trailer, file),
        Ok((None, _)) => exit_for_damaged_program_file(path),
        Err(error) => exit_for_unreadable_program_file(path, error),
    };
    let identity = find_process_identity().unwrap_or_else(|error| {
        bun_core::err_generic!("--aot-program-file: {}", identity_error_sentence(error));
        Global::exit(1)
    });
    if identity != trailer.identity_of_bun {
        // One version can have several builds.
        let [of_file, of_this] =
            [trailer.identity_of_bun, identity].map(|it| write_hexadecimal(&it));
        bun_core::err_generic!(
            "{} was compiled by another build of Bun\n  compiled by  {} [{}]\n  started by   {} [{}]",
            bun_core::fmt::quote(path),
            BStr::new(trailer.name_of_bun()),
            BStr::new(&of_file[..8]),
            NAME_OF_THIS_BUN,
            BStr::new(&of_this[..8])
        );
        bun_core::note!("run it with the bun that compiled it, or compile it again");
        Global::exit(1)
    }
    (file, trailer)
}

/// The caller has seen `PROGRAM_FILE_FLAG`. `None`: a launcher was started with `BUN_BE_BUN=1`.
#[cold]
#[inline(never)]
pub(crate) fn load_program_file() -> Option<&'static Graph> {
    if cfg!(bun_hardened) {
        bun_core::err_generic!(
            "--aot-program-file is not available in this build of Bun. It only runs compiled code that is part of an executable"
        );
        Global::exit(1);
    }
    if bun_removable_features::is_trimmed() {
        bun_core::err_generic!(
            "--aot-program-file needs the whole runtime, and --trim removed parts of this executable. Run bun instead"
        );
        Global::exit(1);
    }

    let mut argv = bun_core::argv().to_vec();
    let place = 1 + bun_core::bun_options_argc();
    let path = match &argv.remove(place).as_bytes()[PROGRAM_FILE_FLAG.len()..] {
        [b'=', path @ ..] => path,
        _ if place < argv.len() => argv.remove(place).as_bytes(),
        _ => b"",
    };
    if path.is_empty() {
        bun_core::err_generic!("--aot-program-file requires a path");
        Global::exit(1);
    }
    let (file, trailer) = open_program_file(path);
    let Some(start) = trailer.start() else {
        exit_for_damaged_program_file(path)
    };
    // Without links, like the path of an executable.
    let real_path = bun_sys::get_fd_path_owned(file.fd()).unwrap_or_else(|_| {
        let folder = bun_sys::getcwd_alloc().ok();
        bun_paths::Path::resolve(&[folder.as_ref().map_or(b"", |it| it.as_bytes()), path])
    });
    let real_path = real_path.to_zbox();
    let is_bun = env_var::feature_flag::BUN_BE_BUN::get().unwrap_or(false);
    #[cfg(unix)]
    bun_crash_handler::watch_program_file(file.fd(), path);
    let graph = match start {
        // As an executable is Bun there.
        ProgramFileStart::ByLauncher if is_bun => None,
        _ => match Graph::from_descriptor_at(file.into_raw(), offset_of_graph(start)) {
            Ok(Some(graph)) if graph.compiled_program.is_some() => Some(graph),
            Err(error @ (GraphError::Sys(_) | GraphError::Alloc(_))) => {
                exit_for_unreadable_program_file(path, error)
            }
            _ => exit_for_damaged_program_file(path),
        },
    };
    if graph.is_some() {
        bun_crash_handler::build_id::set_name_of_program_file(&trailer.build_id);
    }

    let has_launcher = start == ProgramFileStart::ByLauncher;
    if has_launcher {
        let typed = (argv.get(place))
            .and_then(|next| next.as_bytes().strip_prefix(b"--aot-program-argv0="));
        if typed.is_some() {
            argv.remove(place);
        }
        let typed = ZBox::from_bytes(typed.unwrap_or(real_path.as_bytes()));
        argv[0] = Box::leak(Box::new(typed)).as_zstr();
    }
    static ARGV: bun_core::Once<&[&bun_core::ZStr]> = bun_core::Once::new();
    bun_core::set_argv(ARGV.get_or_init(|| argv.leak()));
    // The program finds the environment that the launcher found.
    #[cfg(all(unix, not(bun_locked_environment)))]
    if has_launcher {
        let is_of_launcher =
            |variable: &[u8]| variable == b"BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING=launcher";
        let mut from = bun_core::c_environ().cast_mut();
        let mut to = from;
        // SAFETY: the block ends with a null pointer, its texts end with NUL, and no other thread has started.
        unsafe {
            while !(*from).is_null() {
                if !is_of_launcher(bun_core::ffi::cstr(*from).to_bytes()) {
                    *to = *from;
                    to = to.add(1);
                }
                from = from.add(1);
            }
            *to = core::ptr::null();
        }
    }
    let _ = FILE_IN_PLACE_OF_EXECUTABLE.set(FileInPlaceOfExecutable {
        path: real_path,
        start,
    });
    graph
}

pub(crate) fn graph() -> Option<&'static Graph> {
    if !runs_compiled_code() {
        return None;
    }
    Graph::get_ref()
}

/// The compiled program, to pass on to the workers of `bun test --parallel`.
pub(crate) fn graph_descriptor() -> Option<Fd> {
    GRAPH_DESCRIPTOR.get().copied()
}

/// Tells a worker of `bun test --parallel` where the compiled program is.
pub(crate) fn graph_flag_of_test_worker() -> Option<Vec<u8>> {
    let descriptor = graph_descriptor()?;
    let number = match cfg!(windows) {
        // A worker inherits the handle, as this process did.
        true => descriptor.native() as usize,
        // After stdio and the channel to the coordinator.
        false => 4,
    };
    Some([HandoverFlag::Graph.prefix(), number.to_string().as_bytes()].concat())
}

#[inline]
pub(crate) fn runs_compiled_code() -> bool {
    IS_FROM_DESCRIPTOR.load(Ordering::Relaxed)
}

/// `--isolate=modules`: a module graph for each test file in one global object, whose properties are put back between files. What puts them back is a
/// module of Bun's own code that the runner loads for itself. A compiled program holds what its files name and refuses the text of the rest: there
/// each file gets a global object of its own, as under `--isolate`.
pub(crate) fn test_files_share_global(ctx: &ContextData) -> bool {
    ctx.test_options.isolate_modules && !runs_compiled_code()
}

#[cold]
#[inline(never)]
pub(crate) fn use_check_result(text: &[u8]) {
    IS_CHECKED.store(true, Ordering::Relaxed);
    bun_core::replace_restart_arguments(|argument| {
        argument
            .starts_with(HandoverFlag::Checked.prefix())
            .then_some(&b"--aot"[..])
    });
    if text == NO_DESCRIPTOR {
        return;
    }
    let Some(list) = parse_descriptor(text).and_then(|descriptor| read_whole_file(descriptor).ok())
    else {
        Output::err_generic(
            "--aot-checked: \"{}\" is not a file descriptor",
            (BStr::new(text),),
        );
        Global::exit(1)
    };
    remember_check_result(&list);
}

fn take_number(bytes: &mut &[u8]) -> Option<u32> {
    let (number, rest) = bytes.split_first_chunk::<4>()?;
    *bytes = rest;
    Some(u32::from_ne_bytes(*number))
}

fn take_paths<'a>(bytes: &mut &'a [u8]) -> Vec<&'a [u8]> {
    let mut paths = Vec::new();
    while let Some(end) = bun_core::strings::index_of_char_usize(bytes, 0) {
        let all: &'a [u8] = *bytes;
        let path = &all[..end];
        *bytes = &all[end + 1..];
        if path.is_empty() {
            break;
        }
        paths.push(path);
    }
    paths
}

/// `result`: `write_check_result`, or nothing.
fn remember_check_result(result: &[u8]) {
    let mut rest = result;
    let files = take_paths(&mut rest).into_iter().map(Box::from).collect();
    let _ = FILES_OF_CHECK.set(files);
    let importers = take_paths(&mut rest);
    let (pairs, _) = importers.as_chunks::<2>();
    let pairs = (pairs.iter()).map(|[file, importer]| (file.to_vec(), importer.to_vec()));
    let _ = IMPORTERS.set(pairs.collect());
    if let Some(search_count) = take_number(&mut rest) {
        let paths: Vec<Box<[u8]>> = take_paths(&mut rest).into_iter().map(Box::from).collect();
        if !paths.is_empty() {
            let _ = TEST_FILES_FOUND_BEFORE_BUILD.set(FoundTestFiles {
                paths,
                search_count: search_count as usize,
            });
        }
    }
    while let (Some(holder), Some(length)) = (take_number(&mut rest), take_number(&mut rest)) {
        let Some((name, behind)) = rest.split_at_checked(length as usize) else {
            break;
        };
        rest = behind;
        // SAFETY: the bytes are copied before the call returns.
        unsafe { Bun__AOT__openNameWithoutImage(holder, name.as_ptr(), name.len()) };
    }
}

pub(crate) fn watch_files_of_check(vm: &VirtualMachine) {
    for path in FILES_OF_CHECK.get().into_iter().flatten() {
        vm.add_to_watcher_if_needed(path);
    }
}

fn read_whole_file(descriptor: Fd) -> Maybe<Vec<u8>> {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        match bun_sys::pread(descriptor, &mut chunk, bytes.len() as i64)? {
            0 => break,
            count => bytes.extend_from_slice(&chunk[..count]),
        }
    }
    bun_sys::close(descriptor)?;
    Ok(bytes)
}

#[inline]
pub(crate) fn is_checked() -> bool {
    IS_CHECKED.load(Ordering::Relaxed)
}

unsafe extern "C" {
    safe fn Bun__AOT__listRefusedChanges();
    fn Bun__AOT__openNameWithoutImage(holder: u32, name: *const u8, length: usize);
    safe fn Bun__AOT__peakResidentMegabytesOfProcess() -> usize;
}

pub(crate) fn list_refused_changes() {
    if runs_compiled_code() {
        Bun__AOT__listRefusedChanges();
    }
}

pub(crate) fn will_run_test_file(title: &[u8]) {
    if runs_compiled_code() {
        *RUNNING_TEST_FILE.lock() = title.to_vec();
        *NEWEST_REFUSAL_OF_RUNNING_TEST_FILE.lock() = None;
    }
}

pub(crate) fn refused_changes() -> Vec<RefusedChange> {
    let mut refused = REFUSED_CHANGES.lock();
    FILES_RUN_FROM_SOURCE.lock().clear();
    FILES_THAT_KEPT_THEIR_RUN.lock().clear();
    core::mem::take(&mut *refused)
}

/// `bun test --aot --rerun-each`: the runner loads each test file several times in one realm.
pub(crate) static TEST_FILES_RUN_AGAIN: AtomicBool = AtomicBool::new(false);

/// BunCompiledModules.cpp.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__runsTestFilesAgain() -> bool {
    TEST_FILES_RUN_AGAIN.load(Ordering::Relaxed)
}

/// BunCompiledModules.cpp. The runner has a test file whose load has settled and whose `describe` callbacks it has yet to call. It turns the
/// event loop once in between.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__isBetweenLoadOfTestFileAndItsCallbacks(
    global: &bun_jsc::JSGlobalObject,
) -> bool {
    if crate::test_runner::jest::Jest::runner().is_none() {
        return false;
    }
    bun_removable_features::removable_body_behind_value!(Test, {
        let Some(file) = crate::test_runner::bun_test::clone_active_strong() else {
            return false;
        };
        file.is_loading.get()
            && global
                .bun_vm()
                .pending_internal_promise()
                .is_some_and(|load| load.status() != bun_jsc::js_promise::Status::Pending)
    })
}

/// BunCompiledModules.cpp. Immediates that were set have yet to run.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__hasImmediatesYetToRun(global: &bun_jsc::JSGlobalObject) -> bool {
    global.bun_vm().event_loop().immediate_task_count() > 0
}

#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__transpilerJobsScheduled(
    global: &bun_jsc::JSGlobalObject,
) -> u64 {
    global.bun_vm().transpiler_store.jobs_scheduled.get()
}

#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__transpilerJobsCompleted(
    global: &bun_jsc::JSGlobalObject,
) -> u64 {
    global.bun_vm().transpiler_store.jobs_completed.get()
}

#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__recordRefusedChange(
    attempt: Attempt,
    subject: &bun_core::String,
    source_url: &bun_core::String,
    line: u32,
    column: u32,
) {
    // Code from a string bears the URL of the file that evaluated it, and its lines are the string's.
    let place = if source_url.to_owned_slice().starts_with(b"file://") {
        let file = path_below_project(&bun_url::path_from_file_url(source_url));
        Place::InString { file }
    } else {
        let file = path_below_project(source_url);
        Place::InFile { file, line, column }
    };
    let path = BString::from(subject.to_owned_slice());
    add_refusal_of_running_test_file(match attempt {
        Attempt::Load => Refusal::Load { path, place },
        Attempt::Reach => Refusal::UnreachedFile { path, place },
        Attempt::LoadAddon => Refusal::LoadedAddon { path, place },
        Attempt::Write => Refusal::Write {
            text_of_engine: path,
            place,
        },
    });
}

#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__recordFileRunFromSource(
    path: &bun_core::String,
    why: SourceRun,
) {
    let path = path_below_project(path);
    add_refusal_of_running_test_file(Refusal::RanFromSource { path, why });
}

#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__recordRepeatedFileRun(
    path: &bun_core::String,
    why: RepeatedRun,
) {
    let path = path_below_project(path);
    add_refusal_of_running_test_file(Refusal::RanMoreOften { path, why });
}

#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__recordFileThatKeptItsRun(path: &bun_core::String) {
    let path = path_below_project(path);
    add_refusal_of_running_test_file(Refusal::KeptRun { path });
}

fn add_refusal_of_running_test_file(refusal: Refusal) {
    use Refusal::{Load, MissingExport, UnreachedFile, Write};
    if let Load { .. } | UnreachedFile { .. } | MissingExport { .. } | Write { .. } = refusal {
        *NEWEST_REFUSAL_OF_RUNNING_TEST_FILE.lock() = Some(refusal.clone());
    }
    let test_file = RUNNING_TEST_FILE.lock().clone().into();
    add_refused_change(RefusedChange { refusal, test_file });
}

/// Under the line of a test that failed. What was refused may have been caught, and the list at the end of the run stands far from the test.
pub(crate) fn write_note_on_refusal(writer: &mut impl bun_io::Write) {
    if !runs_compiled_code() {
        return;
    }
    let newest = NEWEST_REFUSAL_OF_RUNNING_TEST_FILE.lock();
    let Some(refusal) = &*newest else {
        return;
    };
    let (what, way_out) = match refusal {
        Refusal::Load { .. } => (
            "--aot refused to load code that wasn't compiled",
            ", or add --aot-allow-code-from-disk",
        ),
        Refusal::UnreachedFile { .. } => (
            "--aot refused a computed path that the build didn't see",
            "",
        ),
        Refusal::MissingExport { .. } => {
            ("code from disk imported a name that the build left out", "")
        }
        _ => ("--aot refused a write to a read-only built-in", ""),
    };
    let _ = bun_core::write_pretty!(
        writer,
        Output::enable_ansi_colors_stderr(),
        "  <d>^<r> <yellow>while this file ran, {s}<r><d>: {}. See the end of the run{s}<r>\n",
        what,
        refusal,
        way_out
    );
}

/// Each file that asked for a load, once, with a file that makes it the product's.
pub(crate) fn find_why_askers_are_of_product(
    refusals: &[&RefusedChange],
) -> Vec<(Vec<u8>, Vec<u8>)> {
    let top = bun_resolver::fs::FileSystem::get().top_level_dir();
    let top = bun_paths::without_trailing_sep(top);
    let mut askers: Vec<&[u8]> = (refusals.iter())
        .filter_map(|it| match &it.refusal {
            Refusal::Load {
                place: Place::InFile { file, .. },
                ..
            } => Some(file.as_slice()),
            _ => None,
        })
        .collect();
    askers.shared_sort();
    askers.dedup();
    let importers = IMPORTERS.get().map_or(&[][..], Vec::as_slice);
    (askers.into_iter())
        .filter_map(|asker| {
            let path = bun_paths::Path::from_parts(&[top, asker]);
            let (_, importer) = (importers.iter()).find(|(file, _)| **file == *path.as_bytes())?;
            let importer = bun_paths::to_portable(bun_paths::strip_prefix(importer, top)?);
            Some((asker.to_vec(), importer.into_owned()))
        })
        .collect()
}

fn path_below_project(path: &bun_core::String) -> BString {
    let path = path.to_owned_slice();
    let project = bun_resolver::fs::FileSystem::get().top_level_dir();
    bun_paths::Path::relative(project, &path)
        .into_portable()
        .to_vec()
        .into()
}

#[derive(PartialEq, Debug, thiserror::Error)]
#[error("{refusal}, while {test_file} ran")]
pub(crate) struct RefusedChange {
    refusal: Refusal,
    test_file: BString,
}

#[derive(Clone, PartialEq, Debug, thiserror::Error, strum::EnumDiscriminants)]
#[strum_discriminants(name(RefusalKind), derive(strum::FromRepr))]
pub(crate) enum Refusal {
    #[error("Cannot load '{path}', {place}")]
    Load { path: BString, place: Place },
    #[error("Cannot reach '{path}', {place}")]
    UnreachedFile { path: BString, place: Place },
    #[error("Loaded '{path}', {place}")]
    LoadedAddon { path: BString, place: Place },
    #[error("{text_of_engine}, {place}")]
    Write {
        text_of_engine: BString,
        place: Place,
    },
    #[error("'{name}' in {exporter}, asked for by {importer}")]
    MissingExport {
        name: BString,
        exporter: BString,
        importer: BString,
    },
    #[error("{path}: {why}")]
    RanFromSource { path: BString, why: SourceRun },
    #[error("{path}: {why}")]
    RanMoreOften { path: BString, why: RepeatedRun },
    #[error("{path}")]
    KeptRun { path: BString },
}

#[derive(Clone, PartialEq, Debug, thiserror::Error)]
pub(crate) enum Place {
    #[error("at {file}:{line}:{column}")]
    InFile {
        file: BString,
        line: u32,
        column: u32,
    },
    #[error("in code from a string, in {file}")]
    InString { file: BString },
}

/// Mirrors `Attempt` in BunAOTRuntime.cpp.
#[repr(u8)]
#[expect(dead_code, reason = "C++ makes the values")]
pub(crate) enum Attempt {
    Load,
    Reach,
    LoadAddon,
    Write,
}

/// Mirrors `SourceRun` in BunCompiledModules.h.
#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Debug, thiserror::Error, strum::FromRepr)]
pub(crate) enum SourceRun {
    #[error("a plugin answers for a name that it imports")]
    PluginAnswers,
    #[error("it was imported under a query")]
    UnderQuery,
    #[error("it was loaded a second time, or it changed on disk after the build")]
    LoadedAgain,
    #[error("a Worker started from it, and the build didn't find it")]
    Worker,
}

/// Mirrors `RepeatedRun` in BunCompiledModules.h.
#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Debug, thiserror::Error, strum::FromRepr)]
pub(crate) enum RepeatedRun {
    #[error("its top-level code threw beside its mock")]
    Failed,
    #[error("a mock's factory requested it while it waited for that mock")]
    PrivateCopy,
    #[error("importers that bypass its mock share no instance with the mock's factory")]
    SecondInstance,
    #[error("it was mocked while an import() of it was in flight")]
    MockedDuringImport,
    #[error("its mock adds names, and a file has another `export *` beside the one of it")]
    MockAddsNames,
    #[error("its top-level code loads a file that loads it")]
    LoadsItsImporter,
    #[error("it has an `export *` of a file that imports a mocked file")]
    ExportsNamesOfMocks,
    #[error("another import, mock or factory was under way when its top-level code ran")]
    RunsAmongLoads,
    #[error("a require() of it was rejected")]
    RequireRejected,
    #[error("its top-level code awaits, and it was mocked again")]
    AwaitsMockedAgain,
    #[error("the modules were reset while its top-level code awaited")]
    ResetWhileAwaiting,
    #[error("a mock of a built-in module that it imports was replaced or has ended")]
    BuiltinMockChanged,
    #[error("a later run of its test file may get the same original")]
    TestFilesRunAgain,
    #[error("a file that imports it imports a name that doesn't exist")]
    LoadFailsToLink,
    #[error("the modules were reset while a mock was over it")]
    ResetUnderMock,
    #[error("an earlier mock in this test file has its original")]
    EarlierMockHasOriginal,
    #[error("its body threw behind a top-level await")]
    ThrewBehindAwait,
    #[error(
        "its mock's factory names importOriginal, importActual or requireActual, and didn't request it"
    )]
    OriginalNotRequested,
    #[error("a preload file mocks it too")]
    PreloadMocksIt,
    #[error("the end of a mock undid the mock of a preload under it")]
    MockOfPreloadUndone,
    #[error("the factory of a mock had not settled when it was required")]
    FactoryNotSettled,
    #[error("a file that its original loads imports it")]
    ImportedBelowOriginal,
    #[error("it was mocked while the factory of the mock of a preload ran")]
    MockedDuringFactory,
    #[error("a hook of a preload loaded it")]
    LoadedByHook,
    #[error("an earlier test file mocked it over the mock of a preload's hook")]
    MockedOverMockOfHook,
    #[error("an earlier test file mocked a later run of it")]
    LaterRunMocked,
    #[error("a factory that a require() started failed in a later run of a test file")]
    FactoryFailedInLaterRun,
}

impl RefusedChange {
    pub(crate) fn kind(&self) -> RefusalKind {
        RefusalKind::from(&self.refusal)
    }

    pub(crate) fn encode(&self, wf: &mut Frame) {
        wf.str(&self.test_file);
        wf.u32(self.kind() as u32);
        match &self.refusal {
            Refusal::Load { path, place }
            | Refusal::UnreachedFile { path, place }
            | Refusal::LoadedAddon { path, place }
            | Refusal::Write {
                text_of_engine: path,
                place,
            } => {
                wf.str(path);
                place.encode(wf);
            }
            Refusal::MissingExport {
                name,
                exporter,
                importer,
            } => {
                for text in [name, exporter, importer] {
                    wf.str(text);
                }
            }
            Refusal::RanFromSource { path, why } => {
                wf.str(path);
                wf.u32(*why as u32);
            }
            Refusal::RanMoreOften { path, why } => {
                wf.str(path);
                wf.u32(*why as u32);
            }
            Refusal::KeptRun { path } => wf.str(path),
        }
    }

    pub(crate) fn decode(rd: &mut Reader<'_>) -> Option<RefusedChange> {
        let test_file = rd.str().into();
        let kind = RefusalKind::from_repr(rd.u32() as usize)?;
        let path = rd.str().into();
        let refusal = match kind {
            RefusalKind::Load => Refusal::Load {
                path,
                place: Place::decode(rd),
            },
            RefusalKind::UnreachedFile => Refusal::UnreachedFile {
                path,
                place: Place::decode(rd),
            },
            RefusalKind::LoadedAddon => Refusal::LoadedAddon {
                path,
                place: Place::decode(rd),
            },
            RefusalKind::Write => Refusal::Write {
                text_of_engine: path,
                place: Place::decode(rd),
            },
            RefusalKind::MissingExport => Refusal::MissingExport {
                name: path,
                exporter: rd.str().into(),
                importer: rd.str().into(),
            },
            RefusalKind::RanFromSource => Refusal::RanFromSource {
                path,
                why: SourceRun::from_repr(u8::try_from(rd.u32()).ok()?)?,
            },
            RefusalKind::RanMoreOften => Refusal::RanMoreOften {
                path,
                why: RepeatedRun::from_repr(u8::try_from(rd.u32()).ok()?)?,
            },
            RefusalKind::KeptRun => Refusal::KeptRun { path },
        };
        Some(RefusedChange { refusal, test_file })
    }
}

impl Place {
    fn encode(&self, wf: &mut Frame) {
        match self {
            Place::InFile { file, line, column } => {
                wf.str(file);
                wf.u32(1);
                wf.u32(*line);
                wf.u32(*column);
            }
            Place::InString { file } => {
                wf.str(file);
                wf.u32(0);
            }
        }
    }

    fn decode(rd: &mut Reader<'_>) -> Place {
        let file = rd.str().into();
        if rd.u32() == 0 {
            return Place::InString { file };
        }
        let (line, column) = (rd.u32(), rd.u32());
        Place::InFile { file, line, column }
    }
}

#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__AOT__recordMissingExport(
    name: &bun_core::String,
    exporter: &bun_core::String,
    importer: &bun_core::String,
) {
    add_refusal_of_running_test_file(Refusal::MissingExport {
        name: name.to_owned_slice().into(),
        exporter: path_below_project(exporter),
        importer: path_below_project(importer),
    });
}

/// In the process that prints the summary, and in a worker until the file is done.
pub(crate) fn add_refused_change(change: RefusedChange) {
    let mut refused = REFUSED_CHANGES.lock();
    // Each file once, with the test file under which it first ran so.
    if let Refusal::RanFromSource { path, .. } = &change.refusal {
        let query = bun_core::strings::index_of_char_usize(path, b'?');
        let file = &path[..query.unwrap_or(path.len())];
        if FILES_RUN_FROM_SOURCE.lock().insert(file.to_vec()) {
            refused.push(change);
        }
        return;
    }
    // Each file once, with the test file that first asked for it again.
    if let Refusal::KeptRun { path } = &change.refusal {
        if FILES_THAT_KEPT_THEIR_RUN.lock().insert(path.to_vec()) {
            refused.push(change);
        }
        return;
    }
    let listed =
        refused.len() - FILES_RUN_FROM_SOURCE.lock().len() - FILES_THAT_KEPT_THEIR_RUN.lock().len();
    if listed < MAX_LISTED_REFUSED_CHANGES && !refused.contains(&change) {
        refused.push(change);
    }
}

#[inline]
pub(crate) fn is_second_process() -> bool {
    runs_compiled_code() || is_checked()
}

static NAMES_ENVIRONMENT_FILE_THAT_IS_NO_FILE: AtomicBool = AtomicBool::new(false);

/// Asked where the flags are read, so every process of a run has the same answer.
pub(crate) fn note_environment_files(paths: &[&[u8]]) {
    #[cfg(unix)]
    let is_file = |path: &&[u8]| {
        bun_sys::stat(&ZBox::from_bytes(path))
            .is_ok_and(|stat| bun_sys::is_regular_file(stat.st_mode as _))
    };
    #[cfg(unix)]
    NAMES_ENVIRONMENT_FILE_THAT_IS_NO_FILE.store(!paths.iter().all(is_file), Ordering::Relaxed);
    #[cfg(not(unix))]
    let _ = paths;
}

/// `--env-file` may name a pipe, which can be read once, and the first process has read it. Then the process that it starts finds the values in its
/// environment and reads no file, as a worker of `--parallel` does. Files are read by each process: an environment has a limit.
#[inline]
pub(crate) fn has_environment_of_first_process() -> bool {
    is_second_process() && NAMES_ENVIRONMENT_FILE_THAT_IS_NO_FILE.load(Ordering::Relaxed)
}

#[inline]
pub(crate) fn read_no_environment_file_again(ctx: &mut ContextData) {
    if has_environment_of_first_process() {
        ctx.args.env_files.clear();
        ctx.args.disable_default_env_files = true;
    }
}

static HAS_HANDED_ON_ENVIRONMENT: AtomicBool = AtomicBool::new(false);

#[cold]
#[inline(never)]
pub(crate) fn hand_on_environment(map: &bun_dotenv::Map) {
    HAS_HANDED_ON_ENVIRONMENT.store(true, Ordering::Relaxed);
    #[cfg(unix)]
    if NAMES_ENVIRONMENT_FILE_THAT_IS_NO_FILE.load(Ordering::Relaxed) {
        add_to_environment(map);
    }
    #[cfg(not(unix))]
    let _ = map;
}

/// What is set stays. One new block, since `setenv` looks through the whole block for each name.
#[cfg(unix)]
fn add_to_environment(map: &bun_dotenv::Map) {
    use core::ffi::{CStr, c_char};
    unsafe extern "C" {
        safe static environ: core::sync::atomic::AtomicPtr<*const c_char>;
    }
    let mut block: Vec<*const c_char> = Vec::new();
    let mut names: std::collections::BTreeSet<&[u8]> = std::collections::BTreeSet::new();
    let mut entry = environ.load(Ordering::Relaxed);
    // SAFETY: the block ends with a null pointer and each of its entries with a NUL, and nothing frees them.
    while let Some(text) = unsafe { entry.as_ref().filter(|text| !text.is_null()) } {
        // SAFETY: see above.
        let bytes = unsafe { CStr::from_ptr(*text) }.to_bytes();
        let end = bun_core::strings::index_of_char_usize(bytes, b'=').unwrap_or(bytes.len());
        names.insert(&bytes[..end]);
        block.push(*text);
        // SAFETY: the null pointer has not been met.
        entry = unsafe { entry.add(1) };
    }
    for (name, value) in map.map.iter() {
        if names.contains(&**name) {
            continue;
        }
        if let Ok(text) = std::ffi::CString::new([&**name, b"=", &*value.value].concat()) {
            block.push(text.into_raw());
        }
    }
    block.push(core::ptr::null());
    environ.store(
        Box::leak(block.into_boxed_slice()).as_mut_ptr(),
        Ordering::Relaxed,
    );
}

#[cold]
#[inline(never)]
pub(crate) fn print_build_id_and_exit() -> ! {
    let Some(id) = bun_crash_handler::build_id::build_id() else {
        Output::err_generic(
            "--aot-build-id: this executable contains no compiled program",
            (),
        );
        Global::exit(1)
    };
    Output::writer().write_all(&bun_crash_handler::build_id::write_hexadecimal(&id));
    Output::writer().write_all(b"\n");
    Output::flush();
    Global::exit(0)
}

pub(crate) fn set_crash_report(report: &'static [u8]) {
    let _ = CRASH_REPORT.set(report);
}

pub(crate) fn decode_requested_crash_report() {
    if let Some(report) = CRASH_REPORT.get() {
        exit_with_decoded_report(report);
    }
}

#[cold]
#[inline(never)]
fn exit_with_decoded_report(report: &[u8]) -> ! {
    use bun_crash_handler::DecodedReport;
    match bun_crash_handler::report_compiled_frames(report) {
        DecodedReport::Frames(frames) => {
            Output::writer().write_all(&frames);
            Output::flush();
            Global::exit(0)
        }
        DecodedReport::NoCompiledFrames => Output::err_generic(
            "--aot-decode-crash-report: the report has no stack frames from this executable's compiled code",
            (),
        ),
        DecodedReport::OtherBuild {
            of_report: Some(of_report),
            of_executable,
        } => Output::err_generic(
            "--aot-decode-crash-report: the report is from the build whose ID starts with {}, but this executable's build ID starts with {}. Only the build that crashed can decode its report",
            (BStr::new(&of_report), BStr::new(&of_executable)),
        ),
        DecodedReport::OtherBuild {
            of_report: None,
            of_executable,
        } => Output::err_generic(
            "--aot-decode-crash-report: the report has no build ID, so it isn't from this executable, whose build ID starts with {}",
            (BStr::new(&of_executable),),
        ),
    }
    Global::exit(1)
}
