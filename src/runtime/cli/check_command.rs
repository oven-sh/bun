//! `bun check` type-checks a TypeScript project. `bun run --check` and `bun test --check` call
//! [`check_before`]. `bun build --check` and `Bun.build({ check: true })` run the check during
//! bundling, after the bundler has read every file ([`check_for_build_command`],
//! [`check_for_bun_build`]).
//!
//! A project's content mappers are programs from its `node_modules`. A check only runs them if the person who ran the
//! command typed `--runExternalCode` ([`is_allowed_to_run_code`]), or if the caller of `Bun.build` passed
//! `check: { runExternalCode: true }`.

use super::short_run;
use bstr::BStr;

use super::content_mapper_process::{KillSwitch, Programs};
use bun_bundler::options::{TypeChecked, loaders_from_transform_options};
use bun_clap as clap;
use bun_core::{Global, Output, ZStr, env_var};
use bun_options_types::context::{CheckOptions, ContextData};
use bun_options_types::schema::api::TransformOptions;
use bun_paths::Path;
use bun_sema::resolve::CaseSensitivity;
use bun_sema_driver::format::{self, Layout, Style};
use bun_sema_driver::host::{AlreadyRead, BeforeRead, Provided, Transport, check_entry_point_dirs};
use bun_sema_driver::{
    Category, CommandLine, CompilerOption, Diagnostic, FlagError, PlanOptions, Progress,
    RejectedFlag, Report, Request, ScriptKind,
};
use bun_threading::ResetEvent;
use core::sync::atomic::{AtomicBool, Ordering};
use core::time::Duration;

#[path = "check_command/compile_check.rs"]
mod compile_check;
#[path = "check_command/declarations.rs"]
mod declarations;
#[path = "check_command/typed_files.rs"]
mod typed_files;

pub(crate) use declarations::{
    DeclarationFile, Origin, check_and_emit_declarations,
    check_and_emit_declarations_for_build_command, check_and_emit_declarations_with_external_code,
    declaration_file_beside, take_declaration_files, take_module_types,
};
pub(crate) use typed_files::{
    CompilerOptions, TypedFilesRequest, WrittenJavaScript, typed_files_for_build,
    warn_about_skipped_typed_files, warn_unless_package_states,
};

pub(crate) struct CheckCommand;

#[derive(Default)]
struct Options {
    /// The paths, `--project`, `--build`, `--strict`, `--target es2022` and so on.
    command_line: CommandLine,
    threads: usize,
    /// `--pretty`, `--no-pretty`. If neither is given, it depends on the output destination.
    pretty: Option<bool>,
    /// `--all`: never group identical errors.
    all: bool,
    timing: bool,
    force: bool,
    /// `--runExternalCode`. See `is_allowed_to_run_code`.
    runs_external_code: bool,
    /// `--no-follow-imports`
    only_named_files: bool,
    aot: bool,
    explain: Vec<&'static [u8]>,
    code_generation_flag: Option<&'static [u8]>,
    defines: Vec<&'static [u8]>,
    trim: bool,
    mode: Mode,
}

#[derive(Default, PartialEq)]
enum Mode {
    #[default]
    Production,
    Development,
}

pub(crate) fn usage_error(args: core::fmt::Arguments<'_>) -> ! {
    Output::err_generic("{}", (args,));
    bun_core::note!("run 'bun check --help' for more information");
    Global::exit(1);
}

const PROJECT: &[clap::Param<clap::Help>] = &[clap::param!(
    "-p, --project/--tsconfig-override <path>  Path to a tsconfig.json or its directory"
)];
/// Only listed for `--help`. They're parsed as compiler options.
const LIKE_TSC: &[clap::Param<clap::Help>] = &[
    clap::param!(
        "--pretty <bool>?   Show source code around each error <d>(default in a terminal)<r>"
    ),
    clap::param!(
        "-i, --incremental  Save the results, and next time check only what a change affects"
    ),
    clap::param!(
        "--runExternalCode  Run the programs from <b>node_modules<r> that <b>contentMappers<r> in tsconfig.json lists"
    ),
];
/// Standalone check parses `--pretty` as a compiler option; runtime check parses it with clap.
pub(crate) const PRETTY: &[clap::Param<clap::Help>] = &[clap::param!(
    "--pretty <bool>?   Show source code around each error <d>(default in a terminal)<r>"
)];
pub(crate) const THREAD_PARAMS: &[clap::Param<clap::Help>] = &[clap::param!(
    "--threads <n>      Number of threads <d>(default: one per CPU core)<r>"
)];
pub(crate) const OUTPUT_PARAMS: &[clap::Param<clap::Help>] = &[
    clap::param!(
        "--no-pretty        One line per error, like <b>tsc --pretty false<r> <d>(default when piped)<r>"
    ),
    clap::param!(
        "--all              Show every error <d>(above 50, identical errors are grouped)<r>"
    ),
];
pub(crate) const RUNTIME_TIMING: &[clap::Param<clap::Help>] = &[clap::param!(
    "--timing           Print load and check times"
)];
const OTHERS: &[clap::Param<clap::Help>] = clap::concat_params!(
    THREAD_PARAMS,
    OUTPUT_PARAMS,
    &[
        clap::param!(
            "-f, --force        Check every file, whatever an incremental check has saved"
        ),
        clap::param!(
            "--development      With --aot: check a development build, like <b>bun compile --development<r>"
        ),
        clap::param!("--timing           Print load and check times, and the slowest files"),
        clap::param!(
            "-b, --build        Check the projects in <b>references<r> too, like <b>tsc -b<r>"
        ),
        clap::param!(
            "--no-follow-imports  Report only the errors of the files you name, not of the files they import"
        ),
        clap::param!(
            "--aot              (EXPERIMENTAL) Also report the errors <b>bun compile<r> would report for these entry points"
        ),
        clap::param!(
            "--explain <report>?...  With --aot: list the code that would compile to a slow path and how to fix it, worst first. Other reports: <b>guards<r>, <b>json<r>, <b>trim<r>"
        ),
        clap::param!(
            "--define <k=v>...  With --aot: substitute k with v while parsing, like <b>bun compile --define<r>"
        ),
        clap::param!("--disallow-code-generation-from-strings <level>?"),
        clap::param!("--trim"),
        clap::param!("--cwd <path>       Set the working directory"),
        // Handled by `script_or_command`.
        clap::param!(
            "--no-script        Run the type checker even if the project has a <b>check<r> script"
        ),
        clap::param!("-h, --help         Print this help menu"),
        // Accepted and ignored, since nothing is ever emitted. `--noEmit` is an ordinary compiler
        // option that the driver sets last.
        clap::param!("--no-emit"),
        clap::param!("<POS>..."),
    ]
);
pub(crate) const PARAMS: &[clap::Param<clap::Help>] =
    clap::concat_params!(PROJECT, LIKE_TSC, OTHERS);
/// Compiler options aren't in the table. See `unknown_long_flags_are_positional`.
static TABLE: &clap::ConvertedTable =
    clap::comptime_table!(clap::concat_params!(PROJECT, OTHERS), cold);

/// True if `args` has `--build` in any form `clap` accepts: `--build`, `-b`, or a `b` in a group of
/// short flags before `p`, which takes a value.
fn has_build_flag(args: &[&ZStr]) -> bool {
    (args.iter().map(|arg| arg.as_bytes()))
        .take_while(|arg| *arg != b"--")
        .any(|arg| match arg {
            b"--build" => true,
            [b'-', shorts @ ..] if !shorts.starts_with(b"-") => (shorts.iter())
                .take_while(|short| **short != b'p')
                .any(|short| *short == b'b'),
            _ => false,
        })
}

/// `args` is everything after `check`.
fn parse(args: &[&ZStr]) -> Options {
    let mut diagnostic = clap::Diagnostic::default();
    let parsed = clap::parse_with_table::<clap::Help>(
        TABLE,
        clap::ParseOptions {
            diagnostic: Some(&mut diagnostic),
            short_aliases: bun_sema_driver::SHORT_OPTION_NAMES,
            unknown_long_flags_are_positional: true,
            ..Default::default()
        },
    );
    let parsed = match parsed {
        Ok(parsed) => parsed,
        Err(err) => {
            diagnostic.report(Output::error_writer(), err);
            bun_core::note!("run 'bun check --help' for more information");
            Global::exit(1);
        }
    };
    if parsed.flag(b"--help") {
        crate::cli::command::tag_print_help(crate::cli::command::Tag::CheckCommand, true);
        Global::exit(0);
    }
    if let Some(cwd) = parsed.option(b"--cwd") {
        // The path is a temporary so that it's freed before `exit`, which never returns.
        let changed = bun_sys::chdir(&super::script_or_command::directory_of_cwd(cwd));
        if let bun_sys::Result::Err(err) = changed {
            Output::err(
                err,
                "Could not change directory to \"{}\"",
                (BStr::new(cwd),),
            );
            Global::exit(1);
        }
    }
    let mut options = Options {
        all: parsed.flag(b"--all"),
        timing: parsed.flag(b"--timing"),
        force: parsed.flag(b"--force"),
        only_named_files: parsed.flag(b"--no-follow-imports"),
        aot: parsed.flag(b"--aot"),
        explain: parsed.options(b"--explain").to_vec(),
        code_generation_flag: parsed.option(b"--disallow-code-generation-from-strings"),
        defines: parsed.options(b"--define").to_vec(),
        trim: parsed.flag(b"--trim"),
        mode: match parsed.flag(b"--development") {
            true => Mode::Development,
            false => Mode::Production,
        },
        ..Default::default()
    };
    if !options.aot {
        compile_check::reject_flags_requiring_aot(&options);
    }
    options.threads = thread_count(&parsed);
    // Arguments before `check` belong to `bun`, like those from `BUN_OPTIONS`. Unknown flags there
    // are skipped, as in every other command.
    let positionals = parsed.positionals();
    let check = positionals.iter().position(|it| *it == b"check");
    let positionals = &positionals[check.map_or(0, |at| at + 1)..];
    let option_values = clap::option_values(
        TABLE.params(),
        clap::ParseOptions {
            short_aliases: bun_sema_driver::SHORT_OPTION_NAMES,
            unknown_long_flags_are_positional: true,
            suppress_warnings: true,
            ..Default::default()
        },
    )
    .unwrap_or_default();
    // Everything after `--` is a path, even if it looks like a flag.
    let after_dashes = (args.iter().position(|arg| {
        arg.as_bytes() == b"--"
            && !option_values
                .iter()
                .any(|value| core::ptr::eq(arg.as_bytes(), *value))
    }))
    .map_or(0, |at| args.len() - at - 1);
    let (flags, paths) = positionals.split_at(positionals.len().saturating_sub(after_dashes));
    let mut command_line = bun_sema_driver::parse_command_line(flags, &working_directory());
    if let Some(rejected) = command_line.rejected.first() {
        reject(rejected);
    }
    command_line
        .paths
        .extend(paths.iter().map(|path| path.to_vec()));
    if let Some(project) = parsed.option(b"--project") {
        command_line.project = Some(project.to_vec());
    }
    // Before `check`, `-b` is `--bun`.
    command_line.build |= parsed.flag(b"--build") && has_build_flag(args);
    let projects = usize::from(command_line.project.is_some()) + command_line.paths.len();
    if command_line.build && projects > 1 {
        usage_error(format_args!("--build takes one project"));
    }
    if options.only_named_files {
        for (is_given, flag) in [(command_line.build, "--build"), (options.aot, "--aot")] {
            if is_given {
                usage_error(format_args!(
                    "--no-follow-imports does not work with {flag}"
                ));
            }
        }
        // No path means the whole project. An `@file` without a line gives none.
        if command_line.paths.is_empty() && command_line.errors.is_empty() {
            usage_error(format_args!("--no-follow-imports needs the files to check"));
        }
    }
    options.pretty = match parsed.flag(b"--no-pretty") {
        true => Some(false),
        false => bun_sema_driver::tristate(&command_line.compiler_options, b"pretty"),
    };
    options.runs_external_code = command_line.runs_external_code
        && is_allowed_to_run_code_with_values(args, 0, &option_values);
    if options.aot {
        compile_check::check_arguments(&command_line);
    }
    options.command_line = command_line;
    options
}

fn thread_count(parsed: &clap::Args<clap::Help>) -> usize {
    match parsed.option(b"--threads") {
        None => 0,
        Some(threads) => match bun_core::fmt::parse_decimal::<usize>(threads) {
            Some(n) if n > 0 => n,
            _ => usage_error(format_args!(
                "--threads takes a number above zero, not \"{}\"",
                BStr::new(threads)
            )),
        },
    }
}

pub(crate) fn runtime_options(parsed: &clap::Args<clap::Help>, for_build: bool) -> CheckOptions {
    let mut options = CheckOptions {
        threads: thread_count(parsed),
        ..Default::default()
    };
    if !for_build {
        options.pretty = parsed.option(b"--pretty").map(|value| match value {
            b"" | b"true" => true,
            b"false" => false,
            _ => usage_error(format_args!(
                "--pretty does not take \"{}\"",
                BStr::new(value)
            )),
        });
        if parsed.flag(b"--no-pretty") {
            options.pretty = Some(false);
        }
        options.all = parsed.flag(b"--all");
        options.timing = parsed.flag(b"--timing");
    }
    options
}

/// True if the person who ran the command typed `--runExternalCode` among the command's own flags. `args` is the end of
/// the command line: what follows `check`, or for another command what follows the name of the program. The last
/// `passed_on` arguments belong to the script that the command runs.
/// The parsers of the command line also count what `BUN_OPTIONS` has, for `bun check` after a word that reads like the
/// command, as in `--env-file check --runExternalCode`.
pub(crate) fn is_allowed_to_run_code(args: &[&ZStr], passed_on: usize) -> bool {
    is_allowed_to_run_code_with_values(args, passed_on, &[])
}

pub(crate) fn is_allowed_to_run_code_with_values(
    args: &[&ZStr],
    passed_on: usize,
    values: &[&[u8]],
) -> bool {
    // The arguments from `BUN_OPTIONS` follow the name of the program.
    let typed = (bun_core::argv().len()).saturating_sub(1 + bun_core::bun_options_argc());
    let typed = &args[args.len().saturating_sub(typed)..];
    let own = &typed[..typed.len().saturating_sub(passed_on)];
    (own.iter().map(|arg| arg.as_bytes()))
        .filter(|arg| !values.iter().any(|value| core::ptr::eq(*arg, *value)))
        .take_while(|arg| *arg != b"--")
        .any(bun_sema_driver::is_run_external_code_flag)
}

/// `ContextData::runs_external_code` of the command that started the process, for where there is no `ContextData`:
/// the check of `bun build` runs on the bundler's thread, and any VM reads `process.execArgv`.
static COMMAND_RUNS_EXTERNAL_CODE: AtomicBool = AtomicBool::new(false);

/// Called where `ContextData::runs_external_code` is set. Nothing but the command line sets it.
pub(crate) fn set_command_runs_external_code(runs_external_code: bool) {
    COMMAND_RUNS_EXTERNAL_CODE.store(runs_external_code, Ordering::Relaxed);
}

/// `is_allowed_to_run_code`, for a command that takes `--check`.
pub(crate) fn command_runs_external_code() -> bool {
    COMMAND_RUNS_EXTERNAL_CODE.load(Ordering::Relaxed)
}

/// `Provided::content_mapper_transport`. A check starts the programs it needs, and all of them have exited when it ends.
/// `None`: it isn't allowed to run them.
fn content_mapper_transport(stopped_by: Option<KillSwitch>) -> Option<Box<dyn Transport>> {
    stopped_by.map(|switch| Box::new(Programs::stopped_by(switch)) as Box<dyn Transport>)
}

/// `content_mapper_transport` for a command, which nothing stops but the end of the process.
fn content_mapper_transport_of_command(runs_external_code: bool) -> Option<Box<dyn Transport>> {
    content_mapper_transport(runs_external_code.then(KillSwitch::default))
}

fn reject(rejected: &RejectedFlag) -> ! {
    let flag = BStr::new(&rejected.flag);
    match &rejected.error {
        FlagError::Unknown => usage_error(format_args!("Unknown flag \"{flag}\"")),
        FlagError::NeedsValue => usage_error(format_args!("{flag} needs a value")),
        FlagError::BadValue(allowed) if allowed.is_empty() => usage_error(format_args!(
            "{flag} does not take \"{}\"",
            BStr::new(rejected.value.as_deref().unwrap_or_default())
        )),
        FlagError::BadValue(allowed) => usage_error(format_args!(
            "{flag} must be one of: {}",
            BStr::new(&allowed.join(&b", "[..]))
        )),
    }
}

pub(crate) fn working_directory() -> Vec<u8> {
    let mut buf = bun_paths::path_buffer_pool::get();
    match bun_core::getcwd(&mut buf) {
        Ok(cwd) => cwd.as_bytes().to_vec(),
        Err(err) => {
            Output::err(err, "Could not read the working directory", ());
            Global::exit(1);
        }
    }
}

/// Displays `progress` on stderr until `is_done`, starting after `initial_delay`. Sets
/// `first_frame` once the line is on the screen.
fn show_progress(
    progress: &Progress,
    is_done: &AtomicBool,
    style: &Style,
    initial_delay: Duration,
    first_frame: &ResetEvent,
) {
    const BETWEEN: Duration = Duration::from_millis(80);
    // `Output`'s writers are per-thread state, and this thread isn't from Bun's pool.
    Output::Source::configure_thread_no_js();
    let began = std::time::Instant::now();
    let mut tick = 0;
    loop {
        let done = is_done.load(Ordering::Acquire);
        // Without a delay the line is drawn once even if the check ended before this thread ran.
        let draws = !done || (tick == 0 && initial_delay.is_zero());
        if draws && began.elapsed() >= initial_delay {
            let mut line = Vec::new();
            format::write_progress(&mut line, progress, style, tick);
            Output::error_writer().write_all(&line);
            Output::flush();
            first_frame.set();
            tick += 1;
        }
        if done {
            break;
        }
        std::thread::park_timeout(BETWEEN);
    }
    if tick > 0 {
        Output::error_writer().write_all(format::ERASE_LINE);
        Output::flush();
    }
}

/// The paths to check.
#[derive(Clone, Copy)]
enum Paths<'a> {
    /// `bun check`'s arguments.
    Arguments(&'a Options),
    /// See `Request::are_entry_points`.
    EntryPoints(Entries<'a>),
}

/// See the `Request` fields with the same names.
#[derive(Clone, Copy, Default)]
struct Entries<'a> {
    paths: &'a [Vec<u8>],
    script_kinds: &'a [(Vec<u8>, ScriptKind)],
    script_kinds_by_extension: &'a [(Vec<u8>, ScriptKind)],
    conditions: &'a [Box<[u8]>],
}

fn run<R>(
    cwd: &[u8],
    project: Option<&[u8]>,
    paths: &Paths,
    compiler_options: &[CompilerOption],
    threads: usize,
    provided: Provided,
    then: impl FnOnce(Report) -> R,
) -> R {
    // Progress is only shown to an interactive user.
    if !Output::is_stderr_tty() || Output::is_ai_agent() {
        return run_quietly(
            cwd,
            project,
            paths,
            compiler_options,
            threads,
            None,
            provided,
            then,
        );
    }
    let (progress, is_done) = (Progress::default(), AtomicBool::new(false));
    let style = style_for(cwd, Some(true), Destination::stderr(), false);
    // Long enough for a user to notice.
    let initial_delay = Duration::from_millis(
        env_var::BUN_DEBUG_TEST_CHECK_PROGRESS_DELAY_MS
            .get()
            .unwrap_or(300),
    );
    let first_frame = ResetEvent::default();
    std::thread::scope(|scope| {
        let progress_thread = std::thread::Builder::new().spawn_scoped(scope, || {
            show_progress(&progress, &is_done, &style, initial_delay, &first_frame);
        });
        // Without a delay, the check starts once the line is drawn, however late its thread runs.
        if initial_delay.is_zero() && progress_thread.is_ok() {
            first_frame.wait();
        }
        let progress = Some(&progress);
        run_quietly(
            cwd,
            project,
            paths,
            compiler_options,
            threads,
            progress,
            provided,
            |report| {
                is_done.store(true, Ordering::Release);
                if let Ok(progress_thread) = progress_thread {
                    progress_thread.thread().unpark();
                    // Wait until the progress line is erased before printing anything else.
                    let _ = progress_thread.join();
                }
                then(report)
            },
        )
    })
}

fn run_quietly<R>(
    cwd: &[u8],
    project: Option<&[u8]>,
    paths: &Paths,
    compiler_options: &[CompilerOption],
    threads: usize,
    progress: Option<&Progress>,
    provided: Provided,
    then: impl FnOnce(Report) -> R,
) -> R {
    let request = request(cwd, project, paths, compiler_options, threads, progress);
    bun_sema_driver::check_provided_then(&request, with_pages(cwd, provided), then)
}

/// Returns `provided` with `Provided::scripts_of_page` set.
fn with_pages(cwd: &[u8], provided: Provided) -> Provided {
    use bun_sema_driver::host::{from_native, to_native};
    // One thread at a time, because the first call initializes the `FileSystem` that the scanner
    // reads.
    let (cwd, turn) = (cwd.to_vec(), bun_threading::Guarded::new(()));
    Provided {
        scripts_of_page: Some(Box::new(move |page| {
            let _turn = turn.lock();
            let scripts = imports_of_page(&cwd, to_native(page)).into_iter();
            let scripts = scripts.filter(|path| has_types(path));
            scripts.map(|path| from_native(&path)).collect()
        })),
        ..provided
    }
}

fn request<'a>(
    cwd: &'a [u8],
    project: Option<&'a [u8]>,
    paths: &Paths<'a>,
    compiler_options: &'a [CompilerOption],
    threads: usize,
    progress: Option<&'a Progress>,
) -> Request<'a> {
    let (entries, command_line, plan_options) = match *paths {
        Paths::Arguments(options) => {
            let command_line = &options.command_line;
            let paths = Entries {
                paths: &command_line.paths,
                ..Default::default()
            };
            let plan_options = PlanOptions {
                reports_only_requested_paths: options.only_named_files,
                times_files: options.timing,
                incremental: match options.force {
                    true => bun_sema_driver::Incremental::Afresh,
                    false => bun_sema_driver::Incremental::AsConfigured,
                },
                ..Default::default()
            };
            (paths, Some(command_line), plan_options)
        }
        Paths::EntryPoints(entries) => (entries, None, PlanOptions::default()),
    };
    Request {
        cwd,
        project,
        listed_projects: None,
        build: command_line.is_some_and(|it| it.build),
        errors: command_line.map_or(&[][..], |it| &it.errors[..]),
        paths: entries.paths,
        are_entry_points: command_line.is_none(),
        script_kinds: entries.script_kinds,
        script_kinds_by_extension: entries.script_kinds_by_extension,
        conditions: entries.conditions,
        compiler_options,
        threads,
        libs: bun_sema_driver::Libs::Bundled(super::typescript_libs::BUNDLED),
        progress,
        order: 1,
        plan_options,
        stops_like_tsc: true,
        uses_typescript_wording: false,
        after_file: None,
    }
}

/// Where a report is printed.
#[derive(Copy, Clone)]
struct Destination {
    fd: bun_core::Fd,
    is_tty: bool,
    colors: bool,
}

impl Destination {
    fn stdout() -> Destination {
        Destination {
            fd: bun_core::Fd::stdout(),
            is_tty: Output::is_stdout_tty(),
            colors: Output::enable_ansi_colors_stdout(),
        }
    }

    fn stderr() -> Destination {
        Destination {
            fd: bun_core::Fd::stderr(),
            is_tty: Output::is_stderr_tty(),
            colors: Output::enable_ansi_colors_stderr(),
        }
    }
}

/// A terminal user gets a source excerpt around each error, and so does an agent, in tags and
/// without colors, which saves it from opening the files. A pipe or continuous integration gets one
/// line per error.
fn style_for(cwd: &[u8], pretty: Option<bool>, to: Destination, show_all: bool) -> Style<'_> {
    let layout = match pretty {
        Some(true) => Layout::Pretty,
        Some(false) => Layout::Plain,
        None if Output::is_ai_agent() => Layout::Agent,
        None if to.is_tty => Layout::Pretty,
        None => Layout::Plain,
    };
    Style {
        layout,
        color: layout == Layout::Pretty && to.colors,
        cwd,
        // Callers that print a report override this with `Report::case_sensitivity`.
        case_sensitivity: CaseSensitivity::Sensitive,
        github_annotations: Output::is_github_action(),
        width: if to.is_tty {
            bun_core::output::File::from(to.fd)
                .winsize()
                .map_or(0, |size| usize::from(size.col))
        } else {
            0
        },
        show_all,
    }
}

/// True if `bun check --run-typescript-tests` exists. `test/cli/check/typescript-go/conformance.ts`
/// uses it. Release builds don't include it.
const HAS_TYPESCRIPT_TEST_RUNNER: bool =
    bun_core::Environment::IS_CANARY || bun_core::Environment::IS_DEBUG;

impl CheckCommand {
    pub(crate) fn exec(ctx: &mut ContextData, args: &[&ZStr]) -> ! {
        if HAS_TYPESCRIPT_TEST_RUNNER
            && let [first, rest @ ..] = args
            && first.as_bytes() == b"--run-typescript-tests"
        {
            let rest: Vec<&[u8]> = rest.iter().map(|arg| arg.as_bytes()).collect();
            let passed = bun_sema_baselines::run_from_command_line(&rest);
            Global::exit(u32::from(!passed));
        }
        Self::exec_with(ctx, &parse(args))
    }

    /// `bun --check` without an entry point behaves like `bun check` without arguments. `bun` has
    /// already parsed its own arguments.
    pub(crate) fn exec_without_arguments(ctx: &mut ContextData) -> ! {
        let check = ctx.runtime_options.check_options;
        let options = Options {
            command_line: CommandLine {
                project: ctx.args.tsconfig_override.as_deref().map(<[u8]>::to_vec),
                ..Default::default()
            },
            threads: check.threads,
            pretty: check.pretty,
            all: check.all,
            timing: check.timing,
            runs_external_code: ctx.runs_external_code,
            ..Default::default()
        };
        Self::exec_with(ctx, &options)
    }

    fn exec_with(ctx: &mut ContextData, options: &Options) -> ! {
        if options.aot {
            // Nothing else that checks types needs the compiler. With `Throw` the trim table doesn't keep it for `Bun.build({ check: true })`.
            bun_removable_features::call_removable_or!(
                AotCompiler,
                Throw,
                {
                    usage_error(format_args!(
                        "--aot needs the ahead-of-time compiler, which this executable doesn't include"
                    ))
                },
                compile_check::exec,
                ctx,
                options
            )
        }
        bun_threading::thread_pool::exit_without_any_thread();
        short_run::expect_many_threads();
        let (cwd, command_line) = (working_directory(), &options.command_line);
        // The closure returns the report so that it's never dropped. The process exits instead.
        let (exit_code, _report) = run(
            &cwd,
            command_line.project.as_deref(),
            &Paths::Arguments(options),
            &command_line.compiler_options,
            options.threads,
            Provided {
                // Only set here, because this function never returns.
                ends_the_process: true,
                content_mapper_transport: content_mapper_transport_of_command(
                    options.runs_external_code,
                ),
                ..Default::default()
            },
            |report| (print_report(&report, options, &cwd), report),
        );
        Global::exit(u32::from(exit_code));
    }
}

/// Prints the report. Returns the exit code.
fn print_report(report: &Report, options: &Options, cwd: &[u8]) -> u8 {
    let display_cwd = bun_sema_driver::host::from_native(cwd);
    let summary_style = Style {
        color: Output::enable_ansi_colors_stderr(),
        case_sensitivity: report.case_sensitivity,
        ..style_for(
            &display_cwd,
            options.pretty,
            Destination::stderr(),
            options.all,
        )
    };
    // Errors go to stdout, like `tsc`'s. The summary goes to stderr.
    let mut out = Vec::new();
    format::write_diagnostics(
        &mut out,
        report,
        &Style {
            case_sensitivity: report.case_sensitivity,
            ..style_for(
                &display_cwd,
                options.pretty,
                Destination::stdout(),
                options.all,
            )
        },
    );
    let mut summary = Vec::new();
    format::write_summary(&mut summary, report, &summary_style);
    if options.timing {
        write_timing(&mut summary, report);
        format::write_slowest_files(&mut summary, report, &summary_style);
    }
    super::lint_command::print(&out, &summary, u8::from(!report.is_ok()))
}

fn write_timing(out: &mut Vec<u8>, report: &Report) {
    use std::io::Write;
    let _ = writeln!(
        out,
        "  {} files loaded in {:.1}ms, {} checked in {:.1}ms, {} queries, {} KB of stack at the most",
        report.files_loaded,
        report.load_time.as_secs_f64() * 1000.0,
        report.files_checked - report.files_reused,
        report.check_time.as_secs_f64() * 1000.0,
        report.queries,
        report.deepest_stack / 1024,
    );
    if report.files_reused > 0 {
        let _ = writeln!(
            out,
            "  {} up to date since the last check",
            report.files_reused
        );
    }
    if report.shared_parses > 0 {
        let _ = writeln!(
            out,
            "  {} files parsed for all projects",
            report.shared_parses,
        );
    }
}

/// A file or snippet that's about to run.
#[derive(Clone, Copy)]
pub(crate) struct EntryPoint<'a> {
    pub(crate) path: &'a [u8],
    /// The loader to use. `None` picks one from the file extension.
    pub(crate) loader: Option<bun_ast::Loader>,
    /// The source text if it isn't in a file (`-e` or stdin).
    pub(crate) text: Option<&'a [u8]>,
}

impl<'a> EntryPoint<'a> {
    pub(crate) fn file(path: &'a [u8]) -> EntryPoint<'a> {
        EntryPoint {
            path,
            loader: None,
            text: None,
        }
    }
}

/// Type-checks `entry_points` and everything they import before they run. Returns true if there are
/// no errors. Errors go to stderr, so stdout stays the program's.
pub(crate) fn check_before(
    args: &TransformOptions,
    options: CheckOptions,
    entry_points: &[EntryPoint],
    before_read: Option<BeforeRead>,
) -> bool {
    let cwd = working_directory();
    // `--loader`, `--conditions`
    let loaders = loaders_from_transform_options(args.loaders.as_ref(), bun_ast::Target::Bun);
    let by_extension = script_kinds_by_extension(&loaders);
    let Some((paths, script_kinds)) = paths_to_check(&cwd, entry_points, &by_extension) else {
        return true;
    };
    let mut in_memory = (entry_points.iter()).filter_map(|it| Some((it.path, it.text?)));
    let mut on_disk = paths.clone();
    on_disk.retain(|path| !in_memory.clone().any(|it| it.0 == &path[..]));
    if !on_disk.is_empty() && !can_check(&cwd, &on_disk) {
        return false;
    }
    let provided = Provided {
        already_read: already_read(&cwd, &mut in_memory),
        before_read,
        content_mapper_transport: content_mapper_transport_of_command(command_runs_external_code()),
        ..Default::default()
    };
    let entries = Entries {
        paths: &paths,
        script_kinds: &script_kinds,
        script_kinds_by_extension: &by_extension,
        conditions: &args.conditions,
    };
    check_and_report(args, options, &Paths::EntryPoints(entries), provided)
}

fn can_check(cwd: &[u8], entry_points: &[Vec<u8>]) -> bool {
    let log = bun_ast::Log::init();
    let can_check = check_entry_point_dirs(cwd, entry_points, &log);
    let _ = log.print(Output::error_writer());
    Output::flush();
    can_check
}

fn script_kind_of(loader: bun_ast::Loader) -> Option<ScriptKind> {
    use bun_ast::Loader;
    Some(match loader {
        Loader::Js => ScriptKind::Js,
        Loader::Jsx => ScriptKind::Jsx,
        Loader::Ts => ScriptKind::Ts,
        Loader::Tsx => ScriptKind::Tsx,
        _ => return None,
    })
}

/// Builds `Request::script_kinds_by_extension`: the extensions in `loaders` (which includes Bun's
/// defaults) whose loader differs from the language TypeScript infers from the extension.
fn script_kinds_by_extension(loaders: &bun_ast::LoaderHashTable) -> Vec<(Vec<u8>, ScriptKind)> {
    (loaders.iter())
        .filter_map(|(extension, &loader)| Some((extension, script_kind_of(loader)?)))
        .filter(|(extension, script_kind)| script_kind.differs_from_name(extension))
        .map(|(extension, script_kind)| (extension.to_vec(), script_kind))
        .collect()
}

/// True if `has_types`, or if `by_extension` lists the path's extension.
fn has_types_with(by_extension: &[(Vec<u8>, ScriptKind)], path: &[u8]) -> bool {
    let extension = bun_paths::extension(path);
    has_types(path) || by_extension.iter().any(|it| it.0 == extension)
}

/// `check_before`'s `before_read` under `--watch`. Registers each file with `vm`'s file watcher
/// before the check reads it, so a change during the check restarts the process just like a later
/// change. This covers every file outside `node_modules`, including type-only files and
/// configuration files. Returns `None` if there's no file watcher.
pub(crate) fn watching(vm: &bun_jsc::virtual_machine::VirtualMachine) -> Option<BeforeRead> {
    use bun_sema_driver::host::to_native;
    let watcher = std::sync::Arc::clone(vm.bun_watcher.get().as_deref()?);
    let cwd = working_directory();
    Some(Box::new(move |path| {
        if !bun_core::strings::contains(path, b"/node_modules/") {
            // The watcher keys files by their native path.
            let _ = watcher.add_file_by_path_slow(&Path::resolve(&[&cwd, to_native(path)]));
        }
    }))
}

/// Converts `TypeChecked::sources`. A key in `Bun.build`'s `files` may be relative, and its value
/// may start with a byte order mark.
fn already_read(cwd: &[u8], sources: &mut dyn Iterator<Item = (&[u8], &[u8])>) -> AlreadyRead {
    use bun_core::strings::without_utf8_bom;
    use bun_sema_driver::host::{from_native, is_below_backslash};
    sources
        .map(|(path, text)| (Path::resolve(&[cwd, path]), text))
        // The checker would take `a\b/c.ts` for `a/b/c.ts`.
        .filter(|(path, _)| !is_below_backslash(path) || !bun_sys::exists_z(path))
        .map(|(path, text)| (from_native(&path), without_utf8_bom(text).to_vec()))
        .collect()
}

/// `BundleOptions::type_check` for `bun build --check`.
pub(crate) fn check_for_build_command(checked: TypeChecked, log: &bun_ast::Log) -> bool {
    let build = Build {
        shows_progress: true,
        threads: checked.threads,
        content_mappers: command_runs_external_code().then(KillSwitch::default),
    };
    check_for_build(checked, log, build)
}

/// `BundleOptions::type_check` for `Bun.build({ check: true })`. Prints nothing.
pub(crate) fn check_for_bun_build(checked: TypeChecked, log: &bun_ast::Log) -> bool {
    let build = Build {
        shows_progress: false,
        threads: 0,
        content_mappers: None,
    };
    check_for_build(checked, log, build)
}

/// `check_for_bun_build` for `check: { runExternalCode: true }`. The command line of the process has no say in it.
pub(crate) fn check_for_bun_build_with_external_code(
    checked: TypeChecked,
    log: &bun_ast::Log,
) -> bool {
    use crate::api::js_bundle_completion_task::kill_switch_of;
    let build = Build {
        shows_progress: false,
        threads: 0,
        content_mappers: Some(checked.completion.map(kill_switch_of).unwrap_or_default()),
    };
    check_for_build(checked, log, build)
}

struct Build {
    threads: usize,
    shows_progress: bool,
    /// See `content_mapper_transport`.
    content_mappers: Option<KillSwitch>,
}

/// Doesn't reread the bundle's files (`sources`). Adds the errors to `log`, which the build reports
/// like its own. Runs on the bundler's thread.
fn check_for_build(checked: TypeChecked, log: &bun_ast::Log, build: Build) -> bool {
    let TypeChecked {
        cwd,
        tsconfig,
        conditions,
        loaders,
        entry_points,
        sources,
        completion: _,
        outdir,
        ..
    } = checked;
    let by_extension = script_kinds_by_extension(loaders);
    // The bundler knows each file's loader. Files in `node_modules` always go by their extension.
    let mut script_kinds: Vec<(Vec<u8>, ScriptKind)> = Vec::new();
    let sources = sources.map(|(path, text, loader)| {
        let script_kind = script_kind_of(loader).filter(|it| it.differs_from_name(path));
        if !bun_core::strings::contains(path, bun_paths::NODE_MODULES_NEEDLE) {
            script_kinds.extend(script_kind.map(|it| (path.to_vec(), it)));
        }
        (path, text)
    });
    let sources: Vec<(&[u8], &[u8])> = sources.collect();
    // Excludes files like `App.svelte`, which a plugin turns into TypeScript.
    let is_source = |path: &&[u8]| {
        has_types_with(&by_extension, path) || script_kinds.iter().any(|it| it.0 == **path)
    };
    let paths: Vec<Vec<u8>> = (entry_points.filter(is_source))
        .map(<[u8]>::to_vec)
        .collect();
    // Only stylesheets and the like.
    if paths.is_empty() {
        return true;
    }
    if !check_entry_point_dirs(cwd, &paths, log) {
        return false;
    }
    let build_files = declarations::build_files(
        cwd,
        outdir,
        &mut paths.iter().map(Vec::as_slice),
        &mut sources.iter().map(|it| it.0),
    );
    let provided = Provided {
        already_read: already_read(cwd, &mut sources.iter().copied()),
        build_files,
        content_mapper_transport: content_mapper_transport(build.content_mappers),
        ..Default::default()
    };
    let paths = Paths::EntryPoints(Entries {
        paths: &paths,
        script_kinds: &script_kinds,
        script_kinds_by_extension: &by_extension,
        conditions,
    });
    let then = |report| report;
    let report = match build.shows_progress {
        true => run(cwd, tsconfig, &paths, &[], build.threads, provided, then),
        false => run_quietly(cwd, tsconfig, &paths, &[], 0, None, provided, then),
    };
    for reported in &report.diagnostics {
        let kind = match reported.category {
            Category::Error => bun_ast::Kind::Err,
            Category::Warning => bun_ast::Kind::Warn,
            Category::Suggestion | Category::Message => continue,
        };
        match kind {
            bun_ast::Kind::Err => log.errors.update(|n| n + 1),
            _ => log.warnings.update(|n| n + 1),
        }
        log.add_msg(bun_ast::Msg {
            kind,
            data: log_data_of(reported),
            metadata: format::metadata_of(reported),
            notes: reported.related.iter().map(log_data_of).collect(),
            ..Default::default()
        });
    }
    for file in &report.incomplete {
        let path = bun_sema_driver::host::to_native(&file.path);
        log.add_error_fmt(
            None,
            bun_ast::Loc::EMPTY,
            format_args!("{}", BStr::new(&file.message(path))),
        );
    }
    report.is_ok()
}

/// The message, like `TS2322: Type 'string' is not assignable to type 'number'.`, with its
/// location.
fn log_data_of(reported: &Diagnostic) -> bun_ast::Data {
    use std::borrow::Cow;
    let mut text = reported.code_label().unwrap_or_default();
    if !text.is_empty() {
        text.extend_from_slice(b": ");
    }
    text.extend_from_slice(&reported.text);
    let line_text = || {
        let index = reported.line.checked_sub(reported.source_line)?;
        let line = reported.source.get(index as usize)?;
        // A longer line is truncated, so the column may be past its end.
        (line.len() <= bun_sema_driver::MAX_SHOWN_LINE).then(|| Box::from(&line[..]))
    };
    bun_ast::Data {
        text: Cow::Owned(text),
        location: (!reported.path.is_empty()).then(|| bun_ast::Location {
            file: Box::from(bun_sema_driver::host::to_native(&reported.path)),
            line_text: line_text(),
            length: reported.end.saturating_sub(reported.start) as usize,
            offset: reported.start as usize,
            line: reported.line as i32,
            column: reported.column as i32,
            ..Default::default()
        }),
    }
}

/// Decides by the extension. Files that are neither TypeScript nor JavaScript, like stylesheets and
/// HTML pages, have no types to check.
pub(crate) fn has_types(path: &[u8]) -> bool {
    use bun_ast::Loader;
    Loader::from_string(bun_paths::extension(path)).is_some_and(Loader::is_javascript_like)
}

/// Returns the paths to check for `entry_points` (relative to `cwd`) and `Request::script_kinds`,
/// or `None` if no entry point has types to check.
fn paths_to_check(
    cwd: &[u8],
    entry_points: &[EntryPoint],
    by_extension: &[(Vec<u8>, ScriptKind)],
) -> Option<(Vec<Vec<u8>>, Vec<(Vec<u8>, ScriptKind)>)> {
    let has_types = |path: &[u8]| has_types_with(by_extension, path);
    let (mut paths, mut script_kinds) = (Vec::new(), Vec::new());
    for entry_point in entry_points {
        let path = entry_point.path;
        if path.ends_with(b".html") {
            for page in pages_of(cwd, path) {
                let scripts = imports_of_page(cwd, &page);
                paths.extend(scripts.into_iter().filter(|path| has_types(path)));
            }
        } else if let Some(loader) = entry_point.loader {
            // An explicit loader overrides the extension.
            let Some(script_kind) = script_kind_of(loader) else {
                continue;
            };
            paths.push(path.to_vec());
            if script_kind.differs_from_name(path) {
                script_kinds.push((path.to_vec(), script_kind));
            }
        } else if has_types(path) {
            paths.push(path.to_vec());
        }
    }
    (!paths.is_empty()).then_some((paths, script_kinds))
}

/// The pages `bun` serves for the argument `page`. If `page` may be a glob, src/js/internal/html.ts
/// expands it with `new Bun.Glob(page).scanSync(cwd)`. Pages in `node_modules` are excluded.
fn pages_of(cwd: &[u8], page: &[u8]) -> Vec<Vec<u8>> {
    use bun_glob::{BunGlobWalker, walk};
    let mut pages = Vec::new();
    if !bun_core::strings::contains_any(page, b"*{") {
        pages.push(page.to_vec());
    } else {
        // `scanSync`'s defaults: files only.
        let mut walker = BunGlobWalker::init_with_cwd(
            page,
            cwd,
            walk::Options {
                only_files: true,
                ..Default::default()
            },
            None,
        );
        let mut matches = walk::Iterator::new(&mut walker);
        if matches!(matches.init(), Ok(Ok(()))) {
            while let Ok(Ok(Some(path))) = matches.next() {
                pages.push(path.into_vec());
            }
        }
    }
    pages.retain(|page| {
        let page = Path::resolve(&[cwd, page]);
        !bun_core::strings::contains(&page, bun_paths::NODE_MODULES_NEEDLE)
    });
    pages
}

/// Absolute paths of the local files that the HTML entry point `page` imports, found with the
/// bundler's HTML scanner. Empty if the page can't be read or parsed. The bundler reports that.
fn imports_of_page(cwd: &[u8], page: &[u8]) -> Vec<Vec<u8>> {
    let page = Path::resolve(&[cwd, page]);
    let Ok(contents) = bun_sys::File::read_from(bun_core::Fd::cwd(), &page) else {
        return Vec::new();
    };
    let source = bun_ast::Source::init_path_string(&page[..], &contents[..]);
    let log = bun_ast::Log::init();
    // The scanner resolves `/src/main.tsx` against `FileSystem`'s top-level directory, which
    // `bun ./index.html` hasn't initialized yet.
    if bun_resolver::fs::FileSystem::init(None).is_err() {
        return Vec::new();
    }
    let records = bun_bundler::html_scanner::scan_import_records(&log, &source);
    let directory = bun_paths::dirname_or_root(&page);
    let is_url = |path: &[u8]| path.starts_with(b"//") || bun_core::strings::contains(path, b"://");
    (records.unwrap_or_default().iter())
        .map(|record| record.path.text())
        .filter(|path| !is_url(path))
        .map(|path| Path::resolve(&[directory, path]).to_vec())
        .collect()
}

/// Type-checks the project containing the working directory, like `bun check`, before running one
/// of its scripts or `bun bake`'s app. For `before_read`, see `watching`.
#[inline(never)]
pub(crate) fn check_project_before(
    args: &TransformOptions,
    options: CheckOptions,
    before_read: Option<BeforeRead>,
) -> bool {
    bun_removable_features::removable_definition!(Check, check_project_before);
    let provided = Provided {
        before_read,
        content_mapper_transport: content_mapper_transport_of_command(command_runs_external_code()),
        ..Default::default()
    };
    can_check(&working_directory(), &[])
        && check_and_report(
            args,
            options,
            &Paths::EntryPoints(Entries::default()),
            provided,
        )
}

/// Returns true if there are no errors.
#[inline(never)]
fn check_and_report(
    args: &TransformOptions,
    options: CheckOptions,
    paths: &Paths,
    provided: Provided,
) -> bool {
    bun_removable_features::removable_definition!(Check, check_and_report);
    let cwd = working_directory();
    let then = |report| report;
    let report = run(
        &cwd,
        args.tsconfig_override.as_deref(),
        paths,
        &[],
        options.threads,
        provided,
        then,
    );
    if report.diagnostics.is_empty() && report.incomplete.is_empty() && !options.timing {
        return report.is_ok();
    }
    let display_cwd = bun_sema_driver::host::from_native(&cwd);
    let style = Style {
        case_sensitivity: report.case_sensitivity,
        ..style_for(
            &display_cwd,
            options.pretty,
            Destination::stderr(),
            options.all,
        )
    };
    let mut out = Vec::new();
    format::write_diagnostics(&mut out, &report, &style);
    if !report.is_ok() {
        format::write_summary(&mut out, &report, &style);
    }
    if options.timing {
        write_timing(&mut out, &report);
    }
    let _ = Output::error_writer().write_all(&out);
    Output::flush();
    report.is_ok()
}
