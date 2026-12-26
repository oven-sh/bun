//! `parse()` runs `clap::parse()` against the per-tag table, handles
//! `--help`/`-v`/`--revision`, and populates the full `api::TransformOptions`
//! / `Context` from every recognised flag. All param tables — leaf and
//! concatenated — are const `&'static [ParamType]` via the
//! `bun_clap::parse_param!` proc-macro (compile-time spec parsing) plus a
//! const-fn slice concat (`bun_clap::concat_params!`).

use bun_options_types::LoaderExt as _;
use bun_options_types::output_options;

use bstr::BStr;
use bun_bundler::options;
use bun_clap as clap;
use bun_clap::parse_param;
use bun_core::env::OperatingSystem;
use bun_core::strings;
use bun_core::{self, FeatureFlags, Global, Output, env_var};
use bun_jsc::RegularExpression;
use bun_jsc::regular_expression::Flags as RegexFlags;
use bun_options_types::code_coverage_options::Reporters as CoverageReporters;
use bun_options_types::context::{
    Debugger, DebuggerEnable, HotReload, MacroOptions, Shard, TestEnvironment, TestGlobals,
};
use bun_options_types::schema::api;
use bun_paths::portable::from_portable_rooted;
use bun_removable_features::{Feature, RuntimeRequirement, is_removed};

use super::startup_options::{RequirementRow, RowName};
use crate::cli;
use crate::cli::colon_list_type::ColonListType;
use crate::cli::command::{self, Context, Tag as CommandTag};
use crate::cli::compile_options;
use crate::cli::concat_params;
use crate::cli::node_options;
use crate::cli::startup_options;
use crate::cli::{DefineColonList, LoaderColonList};

/// Clone borrowed argv slices into the owning `Vec<Box<[u8]>>` shape used by
/// `api::TransformOptions` / `Context` fields.
#[inline]
fn slice_to_owned(input: &[&[u8]]) -> Vec<Box<[u8]>> {
    input.iter().map(|s| Box::<[u8]>::from(*s)).collect()
}

#[cold]
fn require_absolute_path(flag: &[u8], path: Option<&[u8]>, is_needed: bool) {
    if path.map_or(is_needed, |path| !bun_paths::is_absolute(path)) {
        Output::err_generic(
            "the path of {} must be absolute under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set",
            (BStr::new(flag),),
        );
        Global::exit(1);
    }
}

#[cold]
fn reject_untrusted_flag(flag: &[u8]) -> ! {
    Output::err_generic(
        "{} can't be used under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set",
        (BStr::new(flag),),
    );
    Global::exit(1);
}

/// `reject_untrusted_paths` for what is read from the table of Node's options.
#[cold]
#[inline(never)]
#[optimize(size)]
fn reject_untrusted_node_paths() {
    let options = node_options::process();
    for flag in [
        "--allow-fs-read",
        "--allow-fs-write",
        "--env-file-if-exists",
        "--experimental-loader",
        "--localstorage-file",
    ] {
        for path in options.list(flag) {
            let is_special_value = match flag {
                "--allow-fs-read" | "--allow-fs-write" => path == b"*",
                "--localstorage-file" => path == b":memory:",
                // As in pre_execution.ts, `.ext:loader` is no module.
                "--experimental-loader" => {
                    path.starts_with(b"file:///")
                        || path.starts_with(b"data:")
                        || (strings::contains_char(path, b':')
                            && !strings::contains_char(path, b'/')
                            && !strings::contains_char(path, b'\\'))
                }
                _ => false,
            };
            if !is_special_value {
                require_absolute_path(flag.as_bytes(), Some(path), false);
            }
        }
    }
    let require = |flag: &'static str, is_needed| {
        require_absolute_path(flag.as_bytes(), options.text(flag), is_needed)
    };
    require(
        "--diagnostic-dir",
        options.has("--heapsnapshot-signal") || options.has("--heapsnapshot-near-heap-limit"),
    );
    let writes_report = [
        "--report-on-fatalerror",
        "--report-on-process-timeout",
        "--report-on-signal",
        "--report-uncaught-exception",
    ]
    .into_iter()
    .any(|flag| options.flag(flag));
    require(
        "--report-dir",
        match options.text("--report-filename") {
            Some(b"stdout" | b"stderr") => false,
            Some(name) => !bun_paths::is_absolute(name),
            None => writes_report,
        },
    );
    // They run the files that they find in the working directory.
    for flag in ["--bench", "--test"] {
        if options.flag(flag) {
            reject_untrusted_flag(flag.as_bytes());
        }
    }
}

/// A relative path, and the default name of a profile or a trace, leads into the folder of the caller, who can put a
/// symlink there.
#[cold]
fn reject_untrusted_paths(args: &clap::Args<clap::Help>, built_in: &[u8]) {
    let require = require_absolute_path;
    let require_option =
        |flag: &'static [u8], is_needed| require(flag, args.option(flag), is_needed);
    let is_absolute = |flag: &'static [u8]| args.option(flag).is_some_and(bun_paths::is_absolute);
    for list in args.options(b"--env-file") {
        for path in strings::tokenize_any(strings::trim(list, b" "), b",") {
            require(b"--env-file", Some(path), false);
        }
    }
    require_option(b"--tsconfig-override", false);
    require_option(b"--redirect-warnings", false);
    require_option(b"--experimental-package-map", false);
    require_option(b"--diagnostic-dir", false);
    let has_diagnostic_dir = is_absolute(b"--diagnostic-dir");
    let writes_cpu_profile = args.flag(b"--cpu-prof") || args.flag(b"--cpu-prof-md");
    require_option(
        b"--cpu-prof-dir",
        writes_cpu_profile && !has_diagnostic_dir && !is_absolute(b"--cpu-prof-name"),
    );
    let writes_heap_profile = args.flag(b"--heap-prof") || args.flag(b"--heap-prof-md");
    require_option(
        b"--heap-prof-dir",
        writes_heap_profile && !has_diagnostic_dir && !is_absolute(b"--heap-prof-name"),
    );
    bun_removable_features::call_removable!(
        NodeOptions,
        ReturnDefault,
        reject_untrusted_node_paths
    );

    // JavaScript reads the rest from all of `process.execArgv`, with `-` for `_` in a name. `args` ends at the first arg
    // that is not a flag.
    let mut exec_argv = startup_options::standalone_exec_argv(built_in);
    for arg in exec_argv.iter_mut().filter(|arg| arg.starts_with(b"--")) {
        let name = node_options::normalize(node_options::without_value(arg));
        arg[..name.len()].copy_from_slice(&name);
    }
    let (mut writes_trace, mut trace) = (false, None);
    let mut rest = exec_argv.iter().map(Vec::as_slice);
    while let Some(arg) = rest.next() {
        writes_trace |=
            arg == b"--trace-events-enabled" || arg.starts_with(b"--trace-event-categories");
        // As in pre_execution.ts, the arg after one of these is its value, also if it looks like a flag.
        match arg {
            b"--trace-event-file-pattern" => trace = rest.next().or(trace),
            b"--trace-event-categories" | b"--stack-trace-limit" => _ = rest.next(),
            _ => trace = arg.strip_prefix(b"--trace-event-file-pattern=").or(trace),
        }
    }
    require(b"--trace-event-file-pattern", trace, writes_trace);
    // net.ts skips no arg.
    let key_log = (0..exec_argv.len()).rev().find_map(|at| {
        match exec_argv[at].strip_prefix(b"--tls-keylog")? {
            [] => exec_argv.get(at + 1).map(Vec::as_slice),
            rest => rest.strip_prefix(b"="),
        }
    });
    require(b"--tls-keylog", key_log, false);
    // `fork()` hands these flags to any `execPath`, and the caller can reach its inspector.
    for arg in &exec_argv {
        if let name
        @ (b"--inspect" | b"--inspect-wait" | b"--inspect-brk" | b"--inspect-brk-node") =
            node_options::without_value(arg)
        {
            reject_untrusted_flag(name);
        }
    }
}

/// Whether `bun test` takes the argument for a path. One such argument makes paths of all.
pub(crate) fn reads_as_path_of_tests(argument: &[u8]) -> bool {
    !bun_paths::is_package_path(argument) && !matches!(argument, b"." | b"..")
}

/// `bun test --files-from <list>`. Every line is a path, never a filter. A list
/// with no paths is an error: with no positionals `bun test` runs everything.
fn append_test_files_from(list: &[u8], positionals: &mut Vec<Box<[u8]>>) {
    let contents = match bun_sys::File::read_from(bun_sys::Fd::cwd(), list) {
        Ok(contents) => contents,
        Err(err) => {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: failed to read --files-from file <b>{}<r>: {}",
                BStr::new(list),
                err
            );
            Global::exit(1);
        }
    };
    let before = positionals.len();
    for line in strings::split(&contents, b"\n") {
        let path = strings::trim(line, b" \t\r");
        if path.is_empty() {
            continue;
        }
        positionals.push(if reads_as_path_of_tests(path) {
            path.into()
        } else {
            [b"./".as_slice(), path].concat().into()
        });
    }
    if positionals.len() == before {
        bun_core::pretty_errorln!(
            "<r><red>error<r>: --files-from file <b>{}<r> lists no test files",
            BStr::new(list)
        );
        Global::exit(1);
    }
}

pub(crate) fn loader_resolver(input: &[u8]) -> crate::Result<api::Loader> {
    let option_loader = bun_ast::Loader::from_option(input).ok_or(crate::Error::InvalidLoader)?;
    Ok(option_loader.to_api())
}

/// The values of `--define`. `None`: there are none.
pub(crate) fn resolve_defines(values: &[&'static [u8]]) -> crate::Result<Option<api::StringMap>> {
    let defines = DefineColonList::resolve(values)?;
    if defines.keys.is_empty() {
        return Ok(None);
    }
    Ok(Some(api::StringMap {
        keys: slice_to_owned(&defines.keys),
        values: slice_to_owned(&defines.values),
    }))
}

fn resolve_jsx_runtime(s: &[u8]) -> api::JsxRuntime {
    if s == b"automatic" {
        api::JsxRuntime::Automatic
    } else if s == b"fallback" || s == b"classic" {
        api::JsxRuntime::Classic
    } else {
        bun_core::pretty_errorln!(
            "<r><red>error<r>: Invalid --jsx-runtime: \"{}\", expected \"automatic\" or \"classic\"",
            BStr::new(s)
        );
        Global::exit(1);
    }
}

pub(crate) type ParamType = clap::Param<clap::Help>;

// ─── param tables ────────────────────────────────────────────────────────────
// `bun_clap::parse_param!` expands to a const
// `Param<Help>` literal, and `concat_params!` is a const-fn slice concat, so
// every table — leaf and combined — lands in rodata with zero runtime init.
//
// All tables are `const` (const-eval cannot read `static`s) so they can feed
// both `concat_params!` and `comptime_table!`. The single rodata copy of each
// is the `static __CONV` / `static __TABLE` inside `comptime_table!` below.

// `SHOW_CRASH_TRACE` is a `const bool`, so the dead branch is eliminated.
macro_rules! maybe_debug_params {
    () => {
        if bun_core::env::SHOW_CRASH_TRACE {
            DEBUG_PARAMS
        } else {
            &[] as &[ParamType]
        }
    };
}

pub(crate) const BASE_PARAMS_: &[ParamType] = concat_params!(
    maybe_debug_params!(),
    &[
        parse_param!(
            "--env-file <STR>...               Load environment variables from the specified file(s)"
        ),
        parse_param!("--no-env-file                     Disable automatic loading of .env files"),
        parse_param!(
            "--cwd <STR>                       Absolute path to resolve files & entry points from. This just changes the process' cwd."
        ),
        parse_param!(
            "-c, --config <PATH>?              Specify path to Bun config file. Default <d>$cwd<r>/bunfig.toml"
        ),
        parse_param!(
            "--use-system-ca                   Use the system's trusted certificate authorities"
        ),
        parse_param!(
            "--use-openssl-ca                  Use OpenSSL's default CA store instead of the bundled one"
        ),
        parse_param!("--use-bundled-ca                  Use bundled CA store"),
        parse_param!("--no-use-system-ca <STR>?"),
        parse_param!("-h, --help                        Display this menu and exit"),
    ],
    &[parse_param!("<POS>...")],
);

const DEBUG_PARAMS: &[ParamType] = &[parse_param!(
    "--breakpoint-resolve <STR>...     DEBUG MODE: breakpoint when resolving something that includes this string"
)];

const TRANSPILER_PARAMS_: &[ParamType] = &[
    parse_param!(
        "--main-fields <STR>...             Main fields to lookup in package.json. Defaults to --target dependent"
    ),
    parse_param!("--preserve-symlinks               Preserve symlinks when resolving files"),
    parse_param!(
        "--preserve-symlinks-main          Preserve symlinks when resolving the main entry point"
    ),
    parse_param!("--extension-order <STR>...        Defaults to: .tsx,.ts,.jsx,.js,.json "),
    parse_param!(
        "--tsconfig-override <STR>          Specify custom tsconfig.json. Default <d>$cwd<r>/tsconfig.json"
    ),
    parse_param!(
        "-d, --define <STR>...              Substitute K:V while parsing, e.g. --define process.env.NODE_ENV:\"development\". Values are parsed as JSON."
    ),
    parse_param!(
        "--drop <STR>...                   Remove function calls, e.g. --drop=console removes all console.* calls."
    ),
    parse_param!(
        "--feature <STR>...               Enable a feature flag for dead-code elimination, e.g. --feature=SUPER_SECRET"
    ),
    parse_param!(
        "-l, --loader <STR>...             Parse files with .ext:loader, e.g. --loader .js:jsx. Valid loaders: js, jsx, ts, tsx, json, toml, text, file, wasm, napi"
    ),
    parse_param!(
        "--no-macros                       Disable macros from being executed in the bundler, transpiler and runtime"
    ),
    parse_param!(
        "--jsx-factory <STR>               Changes the function called when compiling JSX elements using the classic JSX runtime"
    ),
    parse_param!(
        "--jsx-fragment <STR>              Changes the function called when compiling JSX fragments"
    ),
    parse_param!(
        "--jsx-import-source <STR>         Declares the module specifier to be used for importing the jsx and jsxs factory functions. Default: \"react\""
    ),
    parse_param!(
        "--jsx-runtime <STR>               \"automatic\" (default), \"classic\", or \"preserve\" (bun build only)"
    ),
    parse_param!(
        "--jsx-side-effects                Treat JSX elements as having side effects (disable pure annotations)"
    ),
    parse_param!(
        "--ignore-dce-annotations          Ignore tree-shaking annotations such as @__PURE__"
    ),
];

const RUNTIME_PARAMS_: &[ParamType] = &[
    parse_param!(
        "--watch                           Automatically restart the process on file change"
    ),
    parse_param!(
        "--watch-kill-signal <STR>         Signal whose handlers run when --watch restarts the process (default: \"SIGTERM\")"
    ),
    parse_param!(
        "--hot                             Enable auto reload in the Bun runtime, test runner, or bundler"
    ),
    parse_param!(
        "--no-clear-screen                 Disable clearing the terminal screen on reload when --hot or --watch is enabled"
    ),
    parse_param!(
        "--check                           Type check before running. Nothing runs if there are type errors. Alone: <b>bun check<r>"
    ),
    parse_param!(
        "--runExternalCode                 With --check: run the programs from <b>node_modules<r> that <b>contentMappers<r> in tsconfig.json lists"
    ),
    parse_param!(
        "--aot                             (EXPERIMENTAL) Check the program like bun compile does, then run it with built-in objects read-only. <b>bun test<r> compiles it and runs the compiled code"
    ),
    parse_param!(
        "--aot-allow-code-from-disk        With --aot: let import() and require() load code from disk that wasn't compiled. The build takes longer"
    ),
    parse_param!(
        "--smol                            Use less memory, but run garbage collection more often"
    ),
    parse_param!(
        "--interactive                     Start a Node.js-compatible REPL, like node --interactive"
    ),
    parse_param!(
        "-r, --preload <STR>...            Import a module before other modules are loaded"
    ),
    parse_param!("--require <STR>...                Alias of --preload, for Node.js compatibility"),
    parse_param!("--import <STR>...                 Alias of --preload, for Node.js compatibility"),
    parse_param!("--experimental-loader <STR>..."),
    parse_param!("--disable-proto <STR>"),
    parse_param!("--entry-url"),
    parse_param!("--experimental-shadow-realm"),
    parse_param!("--frozen-intrinsics"),
    parse_param!("--experimental-package-map <STR>"),
    parse_param!("--experimental-print-required-tla"),
    parse_param!("--experimental-require-module"),
    parse_param!("--input-type <STR>"),
    parse_param!("--no-experimental-require-module"),
    parse_param!("--no-require-module"),
    parse_param!("--require-module"),
    parse_param!("--trace-require-module <STR>"),
    parse_param!("--inspect <STR>?                  Activate Bun's debugger"),
    parse_param!(
        "--inspect-wait <STR>?             Activate Bun's debugger, wait for a connection before executing"
    ),
    parse_param!(
        "--inspect-brk <STR>?              Activate Bun's debugger, set breakpoint on first line of code and wait"
    ),
    parse_param!(
        "--inspect-port <STR>              Set the [host:]port used by the debugger and reported by process.debugPort"
    ),
    parse_param!(
        "--cpu-prof                        Start CPU profiler and write profile to disk on exit"
    ),
    parse_param!("--cpu-prof-name <STR>             Specify the name of the CPU profile file"),
    parse_param!(
        "--cpu-prof-dir <STR>              Specify the directory where the CPU profile will be saved"
    ),
    parse_param!(
        "--cpu-prof-md                     Output CPU profile in markdown format (grep-friendly, designed for LLM analysis)"
    ),
    parse_param!(
        "--cpu-prof-interval <STR>         Specify the sampling interval in microseconds for CPU profiling (default: 1000)"
    ),
    parse_param!(
        "--heap-prof                       Write a heap profile to disk on exit (.heapprofile)"
    ),
    parse_param!("--heap-prof-name <STR>            Specify the name of the heap profile file"),
    parse_param!(
        "--heap-prof-dir <STR>             Specify the directory where the heap profile will be saved"
    ),
    parse_param!(
        "--heap-prof-md                    Generate markdown heap profile on exit (for CLI analysis)"
    ),
    parse_param!(
        "--heap-prof-interval <STR>        Specify the average sampling interval in bytes for heap profiling (default: 524288)"
    ),
    parse_param!(
        "--if-present                      Exit without an error if the entrypoint does not exist"
    ),
    parse_param!("--no-install                      Disable auto install in the Bun runtime"),
    parse_param!(
        "--install <STR>                   Configure auto-install behavior. One of \"auto\" (default, auto-installs when no node_modules), \"fallback\" (missing packages only), \"force\" (always)."
    ),
    parse_param!(
        "-i                                Auto-install dependencies during execution. Equivalent to --install=fallback."
    ),
    parse_param!("-e, --eval <STR>                  Evaluate argument as a script"),
    parse_param!(
        "-p, --print <STR>                 Evaluate argument as a script and print the result"
    ),
    parse_param!(
        "--prefer-offline                  Skip staleness checks for packages in the Bun runtime and resolve from disk"
    ),
    parse_param!(
        "--prefer-latest                   Use the latest matching versions of packages in the Bun runtime, always checking npm"
    ),
    parse_param!("--port <STR>                      Set the default port for Bun.serve"),
    parse_param!("-u, --origin <STR>"),
    parse_param!("-C, --conditions <STR>...         Pass custom conditions to resolve"),
    parse_param!("--fetch-preconnect <STR>...       Preconnect to a URL while code is loading"),
    parse_param!(
        "--experimental-http2-fetch        Offer h2 in fetch() TLS ALPN. Same as BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT=1"
    ),
    parse_param!(
        "--experimental-http3-fetch        Honor Alt-Svc: h3 in fetch() and upgrade to HTTP/3. Same as BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT=1"
    ),
    parse_param!(
        "--max-http-header-size <INT>      Set the maximum size of HTTP headers in bytes. Default is 16KiB"
    ),
    parse_param!(
        "--insecure-http-parser            Use an insecure HTTP parser that accepts invalid HTTP headers"
    ),
    parse_param!(
        "--dns-result-order <STR>          Set the default order of DNS lookup results. Valid orders: verbatim (default), ipv4first, ipv6first"
    ),
    parse_param!("--experimental-dtls               Enable the experimental node:dtls module."),
    parse_param!(
        "--experimental-stream-iter        Enable the experimental stream/iter API (node:stream/iter, node:zlib/iter)."
    ),
    parse_param!("--experimental-vfs                Enable the experimental node:vfs module."),
    parse_param!(
        "--expose-gc                       Expose gc() on the global object. Has no effect on Bun.gc()."
    ),
    parse_param!(
        "--enable-source-maps              Apply the source maps of loaded files to error stack traces"
    ),
    parse_param!(
        "--no-deprecation                  Suppress all reporting of the custom deprecation."
    ),
    parse_param!(
        "--throw-deprecation               Determine whether or not deprecation warnings result in errors."
    ),
    parse_param!(
        "--abort-on-uncaught-exception     Abort instead of exiting when an uncaught exception is not handled."
    ),
    parse_param!("--abort_on_uncaught_exception"),
    parse_param!(
        "--permission                      Restrict access to files, the network, child processes, workers and native code"
    ),
    parse_param!(
        "--permission-audit                Report what --permission would refuse, and allow it"
    ),
    parse_param!("--allow-fs-read <STR>...          With --permission, allow reading a path"),
    parse_param!("--allow-fs-write <STR>...         With --permission, allow writing a path"),
    parse_param!("--jitless"),
    parse_param!("--allow-fs-vfs"),
    parse_param!("--allow-addons                    With --permission, allow native addons"),
    parse_param!("--allow-child-process             With --permission, allow child processes"),
    parse_param!("--allow-ffi                       With --permission, allow bun:ffi and node:ffi"),
    parse_param!("--allow-inspector                 With --permission, allow the inspector"),
    parse_param!("--allow-net                       With --permission, allow network access"),
    parse_param!("--allow-openssl-store"),
    parse_param!("--allow-wasi                      With --permission, allow WASI"),
    parse_param!("--allow-worker                    With --permission, allow worker threads"),
    parse_param!("--no-warnings                     Silence all process warnings"),
    parse_param!("--trace-warnings                  Show stack traces on process warnings"),
    parse_param!("--trace-deprecation               Show stack traces on deprecations"),
    parse_param!("--pending-deprecation             Emit pending deprecation warnings"),
    parse_param!(
        "--redirect-warnings <STR>         Write process warnings to the given file instead of printing to stderr"
    ),
    parse_param!(
        "--disable-warning <STR>...        Silence specific process warnings by code or type"
    ),
    parse_param!("--title <STR>                     Set the process title"),
    parse_param!(
        "--zero-fill-buffers                Boolean to force Buffer.allocUnsafe(size) to be zero-filled."
    ),
    parse_param!("--tls-min-v1.0                    Set the default TLS minimum to TLSv1.0"),
    parse_param!("--tls-min-v1.1                    Set the default TLS minimum to TLSv1.1"),
    parse_param!("--tls-min-v1.2                    Set the default TLS minimum to TLSv1.2"),
    parse_param!("--tls-min-v1.3                    Set the default TLS minimum to TLSv1.3"),
    parse_param!("--tls-max-v1.2                    Set the default TLS maximum to TLSv1.2"),
    parse_param!("--tls-max-v1.3                    Set the default TLS maximum to TLSv1.3"),
    parse_param!(
        "--tls-cipher-list <STR>           Set the default list of TLS 1.2 ciphers (tls.DEFAULT_CIPHERS)"
    ),
    parse_param!("--redis-preconnect                Preconnect to $REDIS_URL at startup"),
    parse_param!("--sql-preconnect                  Preconnect to PostgreSQL at startup"),
    parse_param!(
        "--no-addons                       Throw an error if process.dlopen or bun:ffi cc() is called, and disable export condition \"node-addons\""
    ),
    parse_param!(
        "--no-ffi-cc                       Throw an error if bun:ffi cc() is called (disables the C compiler)"
    ),
    // No help text, which hides it: the name is wider than the column `bun --help` prints names in.
    parse_param!("--disallow-code-generation-from-strings <STR>?"),
    parse_param!(
        "--unhandled-rejections <STR>      One of \"strict\", \"throw\", \"warn\", \"none\", or \"warn-with-error-code\""
    ),
    parse_param!(
        "--console-depth <NUMBER>          Set the default depth for console.log object inspection (default: 2)"
    ),
    parse_param!(
        "--user-agent <STR>               Set the default User-Agent header for HTTP requests"
    ),
    parse_param!("--cron-title <STR>               Title for cron execution mode"),
    parse_param!("--cron-period <STR>              Cron period for cron execution mode"),
    // Node.js trace/diagnostics flags. Intentionally no help text: params with
    // an empty description are hidden from `--help` (see `simple_help`).
    // Declaring them (vs. relying on unknown-flag skipping) matters for the
    // value-taking ones — otherwise the value argument is parsed as the
    // entrypoint — and for `process.execArgv`'s re-parser, which derives its
    // value-consuming set from `AUTO_PARAMS`.
    parse_param!("--trace-events-enabled"),
    parse_param!("--trace-event-categories <STR>"),
    parse_param!("--trace-event-file-pattern <STR>"),
    parse_param!("--trace-env"),
    parse_param!("--trace-env-js-stack"),
    parse_param!("--trace-env-native-stack"),
    parse_param!("--trace-exit"),
    parse_param!("--trace-sigint"),
    parse_param!("--trace-sync-io"),
    parse_param!("--report-compact"),
    parse_param!("--report-dir <STR>"),
    parse_param!("--report-directory <STR>"),
    parse_param!("--report-exclude-env"),
    parse_param!("--report-exclude-network"),
    parse_param!("--report-filename <STR>"),
    parse_param!("--report-on-fatalerror"),
    parse_param!("--report-on-signal"),
    parse_param!("--report-signal <STR>"),
    parse_param!("--report-uncaught-exception"),
    parse_param!("--diagnostic-dir <STR>"),
    parse_param!("--heapsnapshot-signal <STR>"),
    parse_param!("--use-largepages <STR>"),
    parse_param!("--expose-internals"),
    parse_param!("--stack-trace-limit <STR>"),
    parse_param!("--debug-port <STR>"),
    parse_param!("--debug <STR>?"),
    parse_param!("--debug-brk <STR>?"),
    // node:net reads these two from `process.execArgv`.
    parse_param!("--network-family-autoselection-attempt-timeout <STR>"),
    parse_param!("--tls-keylog <STR>"),
    // For bun's own use and tests: no help text.
    parse_param!("--debug-aot"),
    parse_param!("--aot-huge-heap"),
    parse_param!("--aot-graph-fd <STR>"),
    parse_param!("--aot-checked <STR>"),
    parse_param!("--aot-decode-crash-report <STR>"),
    parse_param!("--aot-build-id"),
];

const AUTO_OR_RUN_PARAMS: &[ParamType] = &[
    parse_param!(
        "-F, --filter <STR>...             Run a script in all workspace packages matching the pattern"
    ),
    parse_param!(
        "-b, --bun                         Force a script or package to use Bun's runtime instead of Node.js (via symlinking node)"
    ),
    parse_param!(
        "--no-orphans                      Exit when the parent process dies, and on exit kill every descendant."
    ),
    parse_param!(
        "--shell <STR>                     Control the shell used for package.json scripts. Supports either 'bun' or 'system'"
    ),
    parse_param!(
        "--workspaces                      Run a script in all workspace packages (from the \"workspaces\" field in package.json)"
    ),
    parse_param!(
        "--parallel                        Run multiple scripts concurrently with Foreman-style output"
    ),
    parse_param!(
        "--sequential                      Run multiple scripts sequentially with Foreman-style output"
    ),
    parse_param!(
        "--no-exit-on-error                Continue running other scripts when one fails (with --parallel/--sequential)"
    ),
];

const AUTO_ONLY_PARAMS: &[ParamType] = concat_params!(
    &[
        // parse_param!("--all"),
        parse_param!("--silent                          Don't print the script command"),
        parse_param!(
            "--elide-lines <NUMBER>            Number of lines of script output shown when using --filter (default: 0, show all lines)"
        ),
        parse_param!("-v, --version                     Print version and exit"),
        parse_param!("--revision                        Print version with revision and exit"),
        parse_param!(
            "--aot-program-file <STR>          (EXPERIMENTAL) Run a file that <b>bun compile --no-compile-runtime<r> wrote. Has to be the first argument"
        ),
    ],
    AUTO_OR_RUN_PARAMS,
);
pub(crate) const AUTO_PARAMS: &[ParamType] = concat_params!(
    AUTO_ONLY_PARAMS,
    RUNTIME_PARAMS_,
    TRANSPILER_PARAMS_,
    BASE_PARAMS_
);

pub(crate) const AUTO_REQUIREMENTS: [RuntimeRequirement; AUTO_PARAMS.len()] =
    startup_options::requirements_of(AUTO_PARAMS, AUTO_REQUIREMENT_ROWS);
pub(crate) const UNHANDLED_REJECTIONS_PARAM: usize =
    startup_options::index_of_long(AUTO_PARAMS, b"unhandled-rejections");
pub(crate) const CODE_GENERATION_PARAM: usize =
    startup_options::index_of_long(AUTO_PARAMS, b"disallow-code-generation-from-strings");
pub(crate) const BUNDLED_CA_PARAM: usize =
    startup_options::index_of_long(AUTO_PARAMS, b"use-bundled-ca");
pub(crate) const INSTALL_PARAM: usize = startup_options::index_of_long(AUTO_PARAMS, b"install");
pub(crate) const LOADER_PARAM: usize = startup_options::index_of_long(AUTO_PARAMS, b"loader");
/// These need `Feature::HotReload` besides what their rows say.
pub(crate) const HOT_RELOAD_PARAMS: [usize; 2] = [
    startup_options::index_of_long(AUTO_PARAMS, b"watch"),
    startup_options::index_of_long(AUTO_PARAMS, b"hot"),
];
/// What each parameter of `AUTO_PARAMS` needs, in the same order. A parameter without a row fails the build.
pub(crate) const AUTO_REQUIREMENT_ROWS: &[RequirementRow] = {
    use RowName::{Long, Positional, Short};
    use RuntimeRequirement::{Nothing, RuntimeCode, WholeRuntime};
    &[
        (Long(b"silent"), Nothing),
        (Long(b"elide-lines"), Nothing),
        (Long(b"version"), Nothing),
        (Long(b"revision"), Nothing),
        (Long(b"aot-program-file"), Nothing),
        (Long(b"filter"), Nothing),
        (Long(b"bun"), Nothing),
        (Long(b"no-orphans"), Nothing),
        (Long(b"shell"), Nothing),
        (Long(b"workspaces"), Nothing),
        (Long(b"parallel"), Nothing),
        (Long(b"sequential"), Nothing),
        (Long(b"no-exit-on-error"), Nothing),
        (Long(b"watch"), RuntimeCode),
        (Long(b"watch-kill-signal"), Nothing),
        (Long(b"hot"), RuntimeCode),
        (Long(b"no-clear-screen"), Nothing),
        (Long(b"check"), Nothing),
        (Long(b"runExternalCode"), Nothing),
        (Long(b"aot"), Nothing),
        (
            Long(b"aot-allow-code-from-disk"),
            RuntimeRequirement::Feature(Feature::AotCompiler),
        ),
        (Long(b"smol"), Nothing),
        (Long(b"interactive"), Nothing),
        (Long(b"preload"), RuntimeCode),
        (Long(b"require"), RuntimeCode),
        (Long(b"import"), RuntimeCode),
        (Long(b"experimental-loader"), RuntimeCode),
        (Long(b"disable-proto"), RuntimeCode),
        (Long(b"entry-url"), RuntimeCode),
        (Long(b"experimental-shadow-realm"), RuntimeCode),
        (Long(b"frozen-intrinsics"), RuntimeCode),
        (Long(b"experimental-package-map"), RuntimeCode),
        (Long(b"experimental-print-required-tla"), RuntimeCode),
        (Long(b"experimental-require-module"), RuntimeCode),
        (Long(b"input-type"), RuntimeCode),
        (Long(b"no-experimental-require-module"), RuntimeCode),
        (Long(b"no-require-module"), RuntimeCode),
        (Long(b"require-module"), RuntimeCode),
        (Long(b"trace-require-module"), RuntimeCode),
        (
            Long(b"inspect"),
            RuntimeRequirement::Feature(Feature::Inspector),
        ),
        (
            Long(b"inspect-wait"),
            RuntimeRequirement::Feature(Feature::Inspector),
        ),
        (
            Long(b"inspect-brk"),
            RuntimeRequirement::Feature(Feature::Inspector),
        ),
        (Long(b"inspect-port"), Nothing),
        (
            Long(b"cpu-prof"),
            RuntimeRequirement::Feature(Feature::Profilers),
        ),
        (
            Long(b"prof"),
            RuntimeRequirement::Feature(Feature::Profilers),
        ),
        (Long(b"cpu-prof-name"), Nothing),
        (Long(b"cpu-prof-dir"), Nothing),
        (
            Long(b"cpu-prof-md"),
            RuntimeRequirement::Feature(Feature::Profilers),
        ),
        (Long(b"cpu-prof-interval"), Nothing),
        (
            Long(b"heap-prof"),
            RuntimeRequirement::Feature(Feature::Profilers),
        ),
        (Long(b"heap-prof-name"), Nothing),
        (Long(b"heap-prof-dir"), Nothing),
        (
            Long(b"heap-prof-md"),
            RuntimeRequirement::Feature(Feature::Profilers),
        ),
        (Long(b"heap-prof-interval"), Nothing),
        (Long(b"if-present"), Nothing),
        (Long(b"no-install"), Nothing),
        (
            Long(b"install"),
            RuntimeRequirement::Feature(Feature::Install),
        ),
        (Short(b'i'), RuntimeRequirement::Feature(Feature::Install)),
        (Long(b"eval"), RuntimeCode),
        (Long(b"print"), RuntimeCode),
        (Long(b"prefer-offline"), Nothing),
        (Long(b"prefer-latest"), Nothing),
        (Long(b"port"), Nothing),
        (Long(b"origin"), Nothing),
        (Long(b"conditions"), Nothing),
        (
            Long(b"fetch-preconnect"),
            RuntimeRequirement::Feature(Feature::Fetch),
        ),
        (Long(b"experimental-http2-fetch"), Nothing),
        (Long(b"experimental-http3-fetch"), Nothing),
        (Long(b"max-http-header-size"), Nothing),
        (Long(b"insecure-http-parser"), Nothing),
        (Long(b"dns-result-order"), Nothing),
        (Long(b"experimental-dtls"), Nothing),
        (Long(b"experimental-stream-iter"), Nothing),
        (Long(b"experimental-vfs"), WholeRuntime),
        (Long(b"expose-gc"), Nothing),
        (Long(b"enable-source-maps"), Nothing),
        (Long(b"no-deprecation"), Nothing),
        (Long(b"throw-deprecation"), Nothing),
        (Long(b"abort-on-uncaught-exception"), Nothing),
        (Long(b"abort_on_uncaught_exception"), Nothing),
        (Long(b"permission"), WholeRuntime),
        (Long(b"permission-audit"), WholeRuntime),
        (Long(b"allow-fs-read"), Nothing),
        (Long(b"allow-fs-write"), Nothing),
        (Long(b"jitless"), RuntimeCode),
        (Long(b"allow-fs-vfs"), Nothing),
        (Long(b"allow-addons"), Nothing),
        (Long(b"allow-child-process"), Nothing),
        (Long(b"allow-ffi"), Nothing),
        (Long(b"allow-inspector"), Nothing),
        (Long(b"allow-net"), Nothing),
        (Long(b"allow-openssl-store"), Nothing),
        (Long(b"allow-wasi"), Nothing),
        (Long(b"allow-worker"), Nothing),
        (Long(b"no-warnings"), Nothing),
        (Long(b"trace-warnings"), Nothing),
        (Long(b"trace-deprecation"), Nothing),
        (Long(b"pending-deprecation"), Nothing),
        (Long(b"redirect-warnings"), Nothing),
        (Long(b"disable-warning"), Nothing),
        (Long(b"title"), Nothing),
        (Long(b"zero-fill-buffers"), Nothing),
        (Long(b"use-system-ca"), Nothing),
        (Long(b"use-openssl-ca"), Nothing),
        (Long(b"use-bundled-ca"), Nothing),
        (Long(b"no-use-system-ca"), Nothing),
        (Long(b"tls-min-v1.0"), Nothing),
        (Long(b"tls-min-v1.1"), Nothing),
        (Long(b"tls-min-v1.2"), Nothing),
        (Long(b"tls-min-v1.3"), Nothing),
        (Long(b"tls-max-v1.2"), Nothing),
        (Long(b"tls-max-v1.3"), Nothing),
        (
            Long(b"network-family-autoselection-attempt-timeout"),
            Nothing,
        ),
        (Long(b"tls-keylog"), Nothing),
        (Long(b"tls-cipher-list"), Nothing),
        (
            Long(b"redis-preconnect"),
            RuntimeRequirement::Feature(Feature::Valkey),
        ),
        (
            Long(b"sql-preconnect"),
            RuntimeRequirement::Feature(Feature::Sql),
        ),
        (Long(b"no-addons"), Nothing),
        (Long(b"no-ffi-cc"), Nothing),
        (Long(b"disallow-code-generation-from-strings"), Nothing),
        (Long(b"unhandled-rejections"), Nothing),
        (Long(b"console-depth"), Nothing),
        (Long(b"user-agent"), Nothing),
        (Long(b"cron-title"), Nothing),
        (Long(b"cron-period"), Nothing),
        (Long(b"trace-events-enabled"), WholeRuntime),
        (Long(b"trace-event-categories"), WholeRuntime),
        (Long(b"trace-event-file-pattern"), WholeRuntime),
        (Long(b"trace-env"), WholeRuntime),
        (Long(b"trace-env-js-stack"), WholeRuntime),
        (Long(b"trace-env-native-stack"), Nothing),
        (Long(b"trace-exit"), WholeRuntime),
        (Long(b"trace-sigint"), WholeRuntime),
        (Long(b"trace-sync-io"), WholeRuntime),
        (Long(b"use-largepages"), Nothing),
        (Long(b"diagnostic-dir"), Nothing),
        (Long(b"heapsnapshot-signal"), WholeRuntime),
        (Long(b"report-compact"), WholeRuntime),
        (Long(b"report-dir"), WholeRuntime),
        (Long(b"report-directory"), WholeRuntime),
        (Long(b"report-exclude-env"), WholeRuntime),
        (Long(b"report-exclude-network"), WholeRuntime),
        (Long(b"report-filename"), WholeRuntime),
        (Long(b"report-on-fatalerror"), WholeRuntime),
        (Long(b"report-on-signal"), WholeRuntime),
        (Long(b"report-signal"), WholeRuntime),
        (Long(b"report-uncaught-exception"), WholeRuntime),
        (
            Long(b"expose-internals"),
            RuntimeRequirement::Feature(Feature::InternalForTesting),
        ),
        (Long(b"stack-trace-limit"), Nothing),
        (Long(b"debug-port"), Nothing),
        (Long(b"debug"), Nothing),
        (Long(b"debug-brk"), Nothing),
        (
            Long(b"debug-aot"),
            RuntimeRequirement::Feature(Feature::AotCompiler),
        ),
        (Long(b"aot-huge-heap"), Nothing),
        (Long(b"aot-graph-fd"), Nothing),
        (Long(b"aot-checked"), Nothing),
        (Long(b"aot-decode-crash-report"), Nothing),
        (Long(b"aot-build-id"), Nothing),
        (Long(b"main-fields"), Nothing),
        (Long(b"preserve-symlinks"), Nothing),
        (Long(b"preserve-symlinks-main"), Nothing),
        (Long(b"extension-order"), Nothing),
        (Long(b"tsconfig-override"), Nothing),
        (Long(b"define"), Nothing),
        (Long(b"drop"), Nothing),
        (Long(b"feature"), Nothing),
        (Long(b"loader"), Nothing),
        (Long(b"no-macros"), Nothing),
        (Long(b"jsx-factory"), Nothing),
        (Long(b"jsx-fragment"), Nothing),
        (Long(b"jsx-import-source"), Nothing),
        (Long(b"jsx-runtime"), Nothing),
        (Long(b"jsx-side-effects"), Nothing),
        (Long(b"ignore-dce-annotations"), Nothing),
        (Long(b"breakpoint-resolve"), Nothing),
        (Long(b"env-file"), Nothing),
        (Long(b"no-env-file"), Nothing),
        (Long(b"cwd"), Nothing),
        (
            Long(b"config"),
            RuntimeRequirement::Feature(Feature::Bunfig),
        ),
        (Long(b"help"), RuntimeRequirement::Feature(Feature::Tools)),
        (Positional, Nothing),
    ]
};

const RUN_ONLY_PARAMS: &[ParamType] = concat_params!(
    &[
        parse_param!("--silent                          Don't print the script command"),
        parse_param!(
            "--elide-lines <NUMBER>            Number of lines of script output shown when using --filter (default: 0, show all lines)"
        ),
    ],
    AUTO_OR_RUN_PARAMS,
);
pub(crate) const RUN_PARAMS: &[ParamType] = concat_params!(
    RUN_ONLY_PARAMS,
    RUNTIME_PARAMS_,
    TRANSPILER_PARAMS_,
    BASE_PARAMS_
);

const BAKE_DEBUG_PARAMS: &[ParamType] = &[
    parse_param!(
        "--debug-dump-server-files        When --app is set, dump all server files to disk even when building statically"
    ),
    parse_param!("--debug-no-minify                When --app is set, do not minify anything"),
];
macro_rules! maybe_bake_debug_params {
    () => {
        if FeatureFlags::BAKE_DEBUGGING_FEATURES {
            BAKE_DEBUG_PARAMS
        } else {
            &[] as &[ParamType]
        }
    };
}

pub(crate) const BUILD_ONLY_PARAMS: &[ParamType] = concat_params!(
    &[
        parse_param!(
            "--production                     Set NODE_ENV=production and enable minification"
        ),
        parse_param!(
            "--development                    Set NODE_ENV=development. The default is production"
        ),
        parse_param!(
            "--compile                        Generate a standalone Bun executable containing your bundled code"
        ),
        parse_param!(
            "--compile-exec-argv <STR>       Prepend arguments to the standalone executable's execArgv"
        ),
        parse_param!(
            "--bytecode-order <STR>...        With --compile --bytecode: lay the bytecode out by order file(s) a run of the executable wrote (BUN_BYTECODE_ORDER_OUT); comma-separated or repeated, most important first"
        ),
        parse_param!(
            "--compile-jit-policy <NUMBER>    JIT tier-up threshold scale the executable starts with (default 1 = normal; see Bun.unsafe.setJITPolicy)"
        ),
        parse_param!(
            "--compile-autoload-dotenv        Enable autoloading of .env files in standalone executable (default: true, or false with --aot)"
        ),
        parse_param!(
            "--no-compile-autoload-dotenv     Disable autoloading of .env files in standalone executable"
        ),
        parse_param!(
            "--compile-autoload-bunfig        Enable autoloading of bunfig.toml in standalone executable (default: true, or false with --aot or --trim)"
        ),
        parse_param!(
            "--no-compile-autoload-bunfig     Disable autoloading of bunfig.toml in standalone executable"
        ),
        parse_param!(
            "--compile-autoload-tsconfig      Enable autoloading of tsconfig.json at runtime in standalone executable (default: false)"
        ),
        parse_param!(
            "--no-compile-autoload-tsconfig   Disable autoloading of tsconfig.json at runtime in standalone executable"
        ),
        parse_param!(
            "--compile-autoload-package-json  Enable autoloading of package.json at runtime in standalone executable (default: false)"
        ),
        parse_param!(
            "--no-compile-autoload-package-json Disable autoloading of package.json at runtime in standalone executable"
        ),
        parse_param!(
            "--compile-executable-path <STR>  Path to a Bun executable to use for cross-compilation instead of downloading"
        ),
        parse_param!(
            "--asset <STR>...                 Embed a file or directory into the compiled executable, preserving its relative path (requires --compile)"
        ),
        parse_param!(
            "--aot                            (EXPERIMENTAL) Compile JavaScript and TypeScript to machine code at build time. Requires --compile"
        ),
        parse_param!(
            "--explain <STR>?...              With --aot: list the code that compiled to a slow path and how to fix it, worst first. Other reports: json, guards, guards-json, trim, allocations"
        ),
        parse_param!(
            "--aot-huge-heap                  With --aot: remove the 32 GB heap limit per thread. Uses more memory and runs slower"
        ),
        parse_param!(
            "--no-compile-function-source     With --aot: don't embed function source code. fn.toString() returns [native code]"
        ),
        parse_param!(
            "--no-compile-runtime             With --aot: write the compiled program without the Bun runtime. The same bun runs it with --aot-program-file"
        ),
        parse_param!(
            "--compile-in-place               With --aot: keep modules at their paths on disk and load anything that wasn't compiled from there. The executable only runs on the machine that built it"
        ),
        parse_param!(
            "--trim                           (EXPERIMENTAL) Remove the Bun and Node.js APIs your code never calls from the executable. Requires --compile"
        ),
        parse_param!(
            "--trim-locales <STR>...          Keep only these locales, such as en,de-AT. Implies --trim"
        ),
        parse_param!(
            "--obfuscate                      With --aot: strip function names and source locations from the executable and write them to \\<outfile\\>.map. The name of every function and class is empty"
        ),
        parse_param!(
            "--compile-inspector              With --aot: let a debugger attach to the executable (BUN_INSPECT, --inspect). Makes it larger and slower"
        ),
        parse_param!(
            "--aot-allow-code-from-disk       With --aot: let import(), require() and new Worker() load code that isn't in the executable from disk at run time. Makes it larger and slower"
        ),
        parse_param!(
            "--aot-harden <STR>...            With --aot: make a bug in the compiler harder to turn into a memory bug. Takes proof-checks, bounds-checks. Runs slower"
        ),
        parse_param!(
            "--disallow-code-generation-from-strings <STR>?  In the executable, eval() and new Function() throw an EvalError. \"strict\" also blocks every other way to run code from a string. Requires --compile"
        ),
        parse_param!("--aot-check <STR>..."),
        parse_param!("--aot-testing <STR>..."),
        parse_param!("--aot-references <STR>"),
        parse_param!("--aot-cpu <STR>"),
        parse_param!("--aot-threads <STR>"),
        parse_param!("--aot-erase-types"),
        parse_param!("--aot-refuse-code-from-disk"),
        parse_param!("--aot-out <STR>"),
        parse_param!(
            "--aot-order <STR>...             With --aot: lay code and data out by order file(s) that runs of an executable built by --aot-record-order wrote; comma-separated or repeated, most important first"
        ),
        parse_param!(
            "--aot-record-order               With --aot: build an executable that writes an order file when it runs (BUN_AOT_ORDER_OUT)"
        ),
        parse_param!("--aot-stored-strings <STR>"),
        parse_param!("--aot-stored-strings-json <STR>"),
        parse_param!("--aot-symbols"),
        parse_param!("--no-builtin-modules"),
        parse_param!("--trim-without <STR>..."),
        parse_param!("--trim-template"),
        parse_param!("--bytecode                       Use a bytecode cache"),
        parse_param!(
            "--bytecode-depth <NUMBER>        How many levels of nested functions to compile to bytecode ahead of time. Defaults to all"
        ),
        parse_param!(
            "--no-optimize-bytecode           With --bytecode: skip the build-time bytecode optimization passes"
        ),
        parse_param!(
            "--watch                          Automatically restart the process on file change"
        ),
        parse_param!(
            "--no-clear-screen                Disable clearing the terminal screen on reload when --watch is enabled"
        ),
        parse_param!(
            "--target <STR>                   The intended execution environment for the bundle. \"browser\", \"bun\" or \"node\""
        ),
        parse_param!("--outdir <STR>                   Default to \"dist\" if multiple files"),
        parse_param!("--outfile <STR>                  Write to a file"),
        parse_param!(
            "--metafile <STR>?                Write a JSON file with metadata about the build"
        ),
        parse_param!(
            "--metafile-md <STR>?             Write a markdown file with a visualization of the module graph (LLM-friendly)"
        ),
        parse_param!(
            "--sourcemap <STR>?               Build with sourcemaps - 'linked', 'inline', 'external', or 'none'"
        ),
        parse_param!(
            "--input-sourcemaps               Follow the sourcemaps of input files back to their original sources"
        ),
        parse_param!(
            "--tsconfig-raw <STR>             Use this JSON in place of every tsconfig.json"
        ),
        parse_param!(
            "--banner <STR>                   Add a banner to the bundled output such as \"use client\"; for a bundle being used with RSCs"
        ),
        parse_param!(
            "--footer <STR>                   Add a footer to the bundled output such as // built with bun!"
        ),
        parse_param!(
            "--abs-paths <STR>                Use absolute paths in 'code', 'log' or 'metafile' (comma-separated)"
        ),
        parse_param!(
            "--line-limit <INT>               Break lines soon after they reach this many bytes"
        ),
        parse_param!(
            "--legal-comments <STR>           Where to put license comments: 'none', 'inline', 'eof', 'linked', or 'external'"
        ),
        parse_param!(
            "--allow-overwrite                Allow output files to overwrite input files"
        ),
        parse_param!(
            "--format <STR>                   Specifies the module format to build to. \"esm\", \"cjs\" and \"iife\" are supported. Defaults to \"esm\", or \"cjs\" with --bytecode."
        ),
        parse_param!(
            "--root <STR>                     Root directory used for multiple entry points"
        ),
        parse_param!("--splitting                      Enable code splitting"),
        parse_param!(
            "--no-split-require               With --splitting and --target bun: keep a require()'d ESM file in the calling chunk instead of emitting a chunk loaded at the call"
        ),
        parse_param!(
            "--no-module-preload              With --splitting and --target browser: don't emit \\<link rel=modulepreload\\> for the chunks an entry or import() loads"
        ),
        parse_param!(
            "--min-chunk-size <INT>           With --splitting, also fold side-effect-free chunks smaller than this many source bytes into a chunk more entry points load. Default: 0 (off); 16384 is a good value for browser builds"
        ),
        parse_param!(
            "--public-path <STR>              A prefix to be appended to any import paths in bundled code"
        ),
        parse_param!(
            "-e, --external <STR>...          Exclude module from transpilation (can use * wildcards). ex: -e react"
        ),
        parse_param!(
            "--allow-unresolved <STR>...      Allow unresolved dynamic import()/require() specifiers matching these glob patterns. Use '\\<empty\\>' for opaque specifiers. Default is '*' (allow all)."
        ),
        parse_param!(
            "--reject-unresolved              Fail the build on any dynamic import()/require() specifier that cannot be resolved at build time."
        ),
        parse_param!(
            "--packages <STR>                 Add dependencies to bundle or keep them external. \"external\", \"bundle\" is supported. Defaults to \"bundle\"."
        ),
        parse_param!(
            "--entry-naming <STR>             Customize entry point filenames. Defaults to \"[dir]/[name].[ext]\""
        ),
        parse_param!(
            "--chunk-naming <STR>             Customize chunk filenames. Defaults to \"[name]-[hash].[ext]\""
        ),
        parse_param!(
            "--asset-naming <STR>             Customize asset filenames. Defaults to \"[name]-[hash].[ext]\""
        ),
        parse_param!(
            "--react-fast-refresh             Enable React Fast Refresh transform (does not emit hot-module code, requires --development)"
        ),
        parse_param!(
            "--react-compiler                 Enable the React Compiler optimizing transform"
        ),
        parse_param!("--no-bundle                      Transpile file only, do not bundle"),
        parse_param!(
            "--check                          Type check the entry points and what they import. Nothing is bundled if there are type errors"
        ),
        parse_param!(
            "--runExternalCode                With --check: run the programs from <b>node_modules<r> that <b>contentMappers<r> in tsconfig.json lists"
        ),
        parse_param!(
            "--dts                            Write declaration files (.d.ts), and each output file with its types kept (.aot.ts), to --outdir. Implies --check"
        ),
        parse_param!(
            "--library                        Build a package to publish: JavaScript, .d.ts files and a package.json, in --outdir (default: \"dist\")"
        ),
        parse_param!(
            "--tree-shaking <STR>?            Remove unused top-level code: \"true\" or \"false\". Defaults to \"true\" unless --no-bundle is passed"
        ),
        parse_param!(
            "--drop-labels <STR>...           Remove statements with these labels, e.g. --drop-labels=DEV,TEST"
        ),
        parse_param!(
            "--emit-dce-annotations           Re-emit DCE annotations in bundles. Enabled by default unless --minify-whitespace is passed."
        ),
        parse_param!(
            "--deprecated-namespace-object-setters  Give bundled module namespace objects a setter per export, so assigning to them does not throw. Deprecated"
        ),
        parse_param!("--no-deprecated-namespace-object-setters"),
        parse_param!("--minify                         Minify syntax, whitespace and identifiers"),
        parse_param!("--minify-syntax                  Minify syntax and inline data"),
        parse_param!("--minify-whitespace              Minify whitespace"),
        parse_param!("--minify-identifiers             Minify identifiers"),
        parse_param!(
            "--minify-restructure             Also rewrite branches, loops and calls. Changes what fn.toString() returns. Not part of --minify"
        ),
        parse_param!(
            "--keep-names                     Preserve original function and class names when minifying"
        ),
        parse_param!(
            "--css-chunking                   Chunk CSS files together to reduce duplicated CSS loaded in a browser. Only has an effect when multiple entrypoints import CSS"
        ),
        parse_param!(
            "--css-target <STR>...            The oldest browsers to compile CSS for, like \"chrome120,safari17\". \"esnext\" compiles nothing away"
        ),
        parse_param!("--conditions <STR>...            Pass custom conditions to resolve"),
        parse_param!(
            "--app                            (EXPERIMENTAL) Build a web app for production using Bun Bake."
        ),
        parse_param!(
            "--env <inline|prefix*|disable>   Inline environment variables into the bundle as process.env.${name}. Defaults to 'disable'. To inline environment variables matching a prefix, use my prefix like 'FOO_PUBLIC_*'."
        ),
        parse_param!(
            "--windows-hide-console           When using --compile targeting Windows, prevent a Command prompt from opening alongside the executable"
        ),
        parse_param!(
            "--windows-icon <STR>             When using --compile targeting Windows, assign an executable icon"
        ),
        parse_param!(
            "--windows-title <STR>            When using --compile targeting Windows, set the executable product name"
        ),
        parse_param!(
            "--windows-publisher <STR>        When using --compile targeting Windows, set the executable company name"
        ),
        parse_param!(
            "--windows-version <STR>          When using --compile targeting Windows, set the executable version (e.g. 1.2.3.4)"
        ),
        parse_param!(
            "--windows-description <STR>      When using --compile targeting Windows, set the executable description"
        ),
        parse_param!(
            "--windows-copyright <STR>        When using --compile targeting Windows, set the executable copyright"
        ),
    ],
    maybe_bake_debug_params!(),
);
const BUILD_PARAMS: &[ParamType] =
    concat_params!(BUILD_ONLY_PARAMS, TRANSPILER_PARAMS_, BASE_PARAMS_);

pub(crate) const COMPILE_ONLY_PARAMS: &[ParamType] = &[
    parse_param!(
        "--no-aot                         Bundle the JavaScript into the executable instead of compiling it to machine code, like bun build --compile"
    ),
    parse_param!(
        "--no-script                      Run this command even if package.json has a \"compile\" script"
    ),
];
pub(crate) fn compile_help_params() -> impl Iterator<Item = &'static ParamType> {
    COMPILE_ONLY_PARAMS
        .iter()
        .chain(BUILD_ONLY_PARAMS)
        .chain(TRANSPILER_PARAMS_)
}
const COMPILE_PARAMS: &[ParamType] = concat_params!(COMPILE_ONLY_PARAMS, BUILD_PARAMS);

// TODO: update test completions
pub(crate) const TEST_ONLY_PARAMS: &[ParamType] = &[
    parse_param!(
        "--no-orphans                     Exit when the parent process dies, and on exit kill every descendant."
    ),
    parse_param!(
        "--timeout <NUMBER>               Set the per-test timeout in milliseconds, default is 5000."
    ),
    parse_param!("-u, --update-snapshots           Update snapshot files"),
    parse_param!(
        "--rerun-each <NUMBER>            Re-run each test file \\<NUMBER\\> times, helps catch certain bugs"
    ),
    parse_param!(
        "--retry <NUMBER>                 Default retry count for all tests, overridden by per-test { retry: N }"
    ),
    parse_param!(
        "--todo                           Include tests that are marked with \"test.todo()\""
    ),
    parse_param!(
        "--only                           Run only tests that are marked with \"test.only()\" or \"describe.only()\""
    ),
    parse_param!("--pass-with-no-tests             Exit with code 0 when no tests are found"),
    parse_param!("--concurrent                     Treat all tests as `test.concurrent()` tests"),
    parse_param!("--randomize                      Run tests in random order"),
    parse_param!("--seed <INT>                     Set the random seed for test randomization"),
    parse_param!("--coverage                       Generate a coverage profile"),
    parse_param!(
        "--coverage-reporter <STR>...     Report coverage in 'text' and/or 'lcov'. Defaults to 'text'. Implies --coverage."
    ),
    parse_param!(
        "--coverage-dir <STR>             Directory for coverage files. Defaults to 'coverage'."
    ),
    parse_param!(
        "--bail <NUMBER>?                 Exit the test suite after \\<NUMBER\\> failures. If you do not specify a number, it defaults to 1."
    ),
    parse_param!(
        "-t, --test-name-pattern/--grep <STR>    Run only tests with a name that matches the given regex."
    ),
    parse_param!(
        "--reporter <STR>                 Test output reporter format. Available: 'junit' (requires --reporter-outfile), 'dots'. Default: console output."
    ),
    parse_param!(
        "--reporter-outfile <STR>         Output file path for the reporter format (required with --reporter)."
    ),
    parse_param!(
        "--reporter-junit-suites <STR>    How --reporter=junit writes describe blocks: 'nested' (default) gives each block its own \\<testsuite\\>, 'flat' prefixes test names with the block names."
    ),
    parse_param!(
        "--dots                           Enable dots reporter. Shorthand for --reporter=dots."
    ),
    parse_param!(
        "--only-failures                  Only display test failures, hiding passing tests."
    ),
    parse_param!(
        "--max-concurrency <NUMBER>        Maximum number of concurrent tests to execute at once. Default is 20."
    ),
    parse_param!("--path-ignore-patterns <STR>...   Glob patterns for test file paths to ignore."),
    parse_param!(
        "--changed <STR>?                 Only run test files affected by changed files according to git. Optionally pass a commit or branch to compare against."
    ),
    parse_param!(
        "--isolate <STR>?                 Run each test file in a fresh global object. Leaked handles from one file cannot affect another. \"modules\": keep the global object and load each file's modules afresh (faster; files can see each other's changes to globals)."
    ),
    parse_param!(
        "--no-isolate                     With --parallel: let each worker keep one global and module registry across the files it runs (faster; files can see each other's leftovers)."
    ),
    parse_param!(
        "--parallel <NUMBER>?             Run test files in parallel using N worker processes. Implies --isolate. Defaults to CPU core count."
    ),
    parse_param!(
        "--parallel-delay <NUMBER>        Milliseconds the first --parallel worker must be busy before spawning the rest. 0 spawns all immediately. Default 5."
    ),
    parse_param!(
        "--test-worker                    (internal) Run as a --parallel worker, receiving files over IPC."
    ),
    parse_param!(
        "--files-from <STR>...            Read test file paths from a file, one per line, besides those on the command line. For lists longer than a command line may be."
    ),
    parse_param!(
        "--shard <STR>                    Run a subset of test files, e.g. '--shard=1/3' runs the first of three shards. Useful for splitting tests across multiple CI jobs."
    ),
    parse_param!(
        "--timings <STR>...               JSON file(s) of per-file durations (ms); several are merged, e.g. one per CI shard. Balances --shard by total time and makes --parallel start the slowest files first."
    ),
    parse_param!(
        "--update-timings                 After the run, write measured per-file durations to the first --timings file (only this shard's files under --shard; merged with what was read otherwise)."
    ),
    parse_param!(
        "--environment <STR>              DOM for test files: 'node' (default, no DOM), 'jsdom' or 'happy-dom'. A '@vitest-environment' or '@jest-environment' comment in a file overrides it."
    ),
    parse_param!(
        "--globals <STR>?                 Module that 'test', 'expect' and the other globals come from: 'bun' (default) uses \"vitest\" in files that import from it and \"bun:test\" elsewhere, 'vitest' uses it everywhere."
    ),
    parse_param!(
        "--react-compiler                 Compile components and hooks with the React Compiler. Test files, preloads and node_modules are left alone"
    ),
    parse_param!(
        "--no-compile-function-source     With --aot: don't embed function source code. fn.toString() returns [native code]"
    ),
];
const TEST_PARAMS: &[ParamType] = concat_params!(
    TEST_ONLY_PARAMS,
    RUNTIME_PARAMS_,
    TRANSPILER_PARAMS_,
    BASE_PARAMS_
);

/// Fallback table for `Command::tag_params`.
const BASE_RUNTIME_TRANSPILER_PARAMS: &[ParamType] =
    concat_params!(BASE_PARAMS_, RUNTIME_PARAMS_, TRANSPILER_PARAMS_);

// ─── pre-converted tables (rodata) ───────────────────────────────────────────
// `comptime_table!` converts `*_PARAMS` → `[Param<usize>; N]` + category counts
// + short-index entirely at const-eval, so `parse_with_table` does zero runtime
// conversion / allocation / sorting / locking. perf: `ConvertedTable::build` +
// quicksort + RawVec::grow was 8.7 % of `bun --version` userland samples.
//
// `.rodata.startup`: `comptime_table!` clusters the default-command table's
// nested `__CONV` / `__LONG` / `__TABLE` payloads there (see `src/clap/lib.rs`),
// otherwise each gets its own `.rodata.<sym>` input section that fat-LTO
// scatters across distinct pages in crate order. Pinning AUTO next to its
// `__TABLE` payload packs the trivial-script / `bun --version` arg-parse
// working set onto a couple of shared fault-around pages. Non-PIE `bun` has
// zero runtime relocations, so a `&'static` pointer literal stays in plain
// rodata even in `.rodata.startup`. Linux-only: ELF section syntax.
//
// Only `AUTO_TABLE` lives in `.rodata.startup`. `.rodata.startup` is
// deliberately one contiguous block faulted in with a single read-around on
// every cold start (including `bun --version` / `bun .` / `bun <file>`) —
// padding it with tables those paths never touch just grows that run. So
// `RUN_TABLE` (`bun run` / `bun x`), the subcommand tables (`build` / `test`)
// and the `BASE_RUNTIME_TRANSPILER` catch-all (`install` / `pm` / …) are all
// built with `comptime_table!(.., cold)` and stay in plain `.rodata`, where
// `src/startup.order` can still cluster the ones a sampled cold path actually
// hits without weighing down the `.rodata.startup` fault-around window.
#[cfg_attr(
    all(any(target_os = "linux", target_os = "android"), not(bun_hardened)),
    unsafe(link_section = ".rodata.startup")
)]
#[cfg_attr(bun_hardened, unsafe(link_section = ".data.rel.ro.startup"))]
pub(crate) static AUTO_TABLE: &clap::ConvertedTable = clap::comptime_table!(AUTO_PARAMS);
pub(crate) static RUN_TABLE: &clap::ConvertedTable = clap::comptime_table!(RUN_PARAMS, cold);
pub(crate) static BUILD_TABLE: &clap::ConvertedTable = clap::comptime_table!(BUILD_PARAMS, cold);
pub(crate) static COMPILE_TABLE: &clap::ConvertedTable =
    clap::comptime_table!(COMPILE_PARAMS, cold);
pub(crate) static TEST_TABLE: &clap::ConvertedTable = clap::comptime_table!(TEST_PARAMS, cold);
static BASE_RUNTIME_TRANSPILER_TABLE: &clap::ConvertedTable =
    clap::comptime_table!(BASE_RUNTIME_TRANSPILER_PARAMS, cold);

/// Per-tag pre-converted clap table (rodata, built at compile time via
/// `comptime_table!`). This is what `parse` consumes so the startup path never
/// hits `ConvertedTable::build`'s alloc/sort/lock.
#[inline]
fn tag_table(cmd: CommandTag) -> &'static clap::ConvertedTable {
    match cmd {
        CommandTag::AutoCommand => AUTO_TABLE,
        _ => named_command_table(cmd),
    }
}

#[inline(never)]
fn named_command_table(cmd: CommandTag) -> &'static clap::ConvertedTable {
    bun_removable_features::removable_definition!(Tools, named_command_table);
    match cmd {
        CommandTag::RunCommand | CommandTag::RunAsNodeCommand => RUN_TABLE,
        CommandTag::BuildCommand => BUILD_TABLE,
        CommandTag::CompileCommand => COMPILE_TABLE,
        CommandTag::TestCommand => TEST_TABLE,
        CommandTag::BunxCommand => RUN_TABLE,
        _ => BASE_RUNTIME_TRANSPILER_TABLE,
    }
}

// ─── exported FFI globals (written by parse(), read from C++) ────────────────
// `AtomicBool` has the same size/alignment/bit-validity as `bool`, so the
// `#[no_mangle]` symbol layout is unchanged for the C++ side that reads these
// as plain `bool`. Rust writes go through `.store(.., Relaxed)`.
#[unsafe(no_mangle)]
static Bun__Node__ZeroFillBuffers: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);
#[unsafe(no_mangle)]
static Bun__Node__ProcessNoDeprecation: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);
#[unsafe(no_mangle)]
static Bun__Node__ProcessThrowDeprecation: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);
#[unsafe(no_mangle)]
pub(crate) static Bun__Node__AbortOnUncaughtException: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);
#[unsafe(no_mangle)]
pub(crate) static Bun__Node__ProcessNoWarnings: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);
#[unsafe(no_mangle)]
pub(crate) static Bun__Node__ProcessTraceWarnings: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);
#[unsafe(no_mangle)]
pub(crate) static Bun__Node__ProcessTraceDeprecation: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);
#[unsafe(no_mangle)]
pub(crate) static Bun__Node__ProcessPendingDeprecation: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

/// Node parity: `--cpu-prof-name` supports a `${pid}` placeholder.
fn replace_pid_placeholder(name: &'static [u8]) -> &'static [u8] {
    if !bun_core::strings::contains(name, b"${pid}") {
        return name;
    }
    let pid = std::process::id().to_string();
    let mut out = Vec::with_capacity(name.len() + pid.len());
    let mut i = 0;
    while i < name.len() {
        if name[i..].starts_with(b"${pid}") {
            out.extend_from_slice(pid.as_bytes());
            i += 6;
        } else {
            out.push(name[i]);
            i += 1;
        }
    }
    out.leak()
}

/// Restrictions of Node.js that Bun does not have. To skip one like other unknown flags is to run without it.
/// `env_args` is the start of `unknown` that may be meant for Node.js alone.
#[cold]
#[optimize(size)]
fn reject_unsupported_restrictions(unknown: &[clap::UnknownLongFlag<'static>], env_args: &[&[u8]]) {
    const NAMES: [&[u8]; 3] = [b"enable-fips", b"force-fips", b"secure-heap"];
    for name in NAMES.into_iter().chain(node_options::REMOVED_RESTRICTIONS) {
        let parse_setting = |written: &[u8]| {
            let written = node_options::normalize(node_options::without_value(written));
            let positive = written.strip_prefix(b"no-");
            (positive.unwrap_or(&written) == name).then_some(positive.is_none())
        };
        let skipped = (env_args.iter()).filter_map(|arg| parse_setting(arg.get(2..)?));
        let settings = unknown.iter().filter_map(|flag| parse_setting(flag.name));
        if settings.skip(skipped.count()).last() != Some(true) {
            continue;
        }
        // It makes an attack harder, and grants or refuses nothing.
        if name == b"secure-heap" {
            // `--test` and `--bench` pass the default on to their children.
            let is_off = bun_removable_features::removable_body!(NodeOptions, ReturnDefault, {
                matches!(node_options::process().text("--secure-heap"), Some(b"0"))
            });
            if !is_off {
                bun_core::warn!("--secure-heap has no effect in Bun");
            }
            continue;
        }
        Output::err_generic("Bun does not support --{}", (BStr::new(name),));
        bun_core::note!("the program would run without this restriction");
        Global::exit(1);
    }
}

/// Every default context is built from the list, and some of them have no way to fail.
#[cold]
#[inline(never)]
#[optimize(size)]
fn set_tls_cipher_list(written: &[u8], is_from_environment: bool) {
    use bun_boringssl_sys::{SSL_CTX_new, SSL_CTX_set_cipher_list, TLS_method};
    // BoringSSL configures no suites of TLS 1.3, and has no security level for 0 and 1 to lower.
    let names: Vec<&[u8]> = strings::split(written, b":")
        .filter(|name| !name.starts_with(b"TLS_"))
        .map(|name| {
            (name.strip_suffix(b"@SECLEVEL=0"))
                .or_else(|| name.strip_suffix(b"@SECLEVEL=1"))
                .unwrap_or(name)
        })
        .collect();
    let list = names.join(&b':');
    let c_list = bun_core::SensitiveCString::new(&list);
    bun_boringssl::load();
    // A context of uSockets would load the CA store, which is read only once.
    // SAFETY: nothing else has the new context.
    let matches_any_cipher = unsafe {
        SSL_CTX_new(TLS_method())
            .is_some_and(|ctx| SSL_CTX_set_cipher_list(&ctx, c_list.as_cstr().into()) == 1)
    };
    bun_boringssl_sys::ERR_clear_error();
    if matches_any_cipher || names.is_empty() {
        Global::TLS_CIPHER_LIST.get_or_init(|| list.into());
    } else if is_from_environment {
        bun_core::warn!("the --tls-cipher-list of NODE_OPTIONS has no effect in Bun");
    } else {
        Output::err_generic(
            "Invalid value for --tls-cipher-list: \"{}\". It must select a cipher that Bun supports, without a @SECLEVEL above 1",
            (BStr::new(written),),
        );
        Global::exit(1);
    }
}

// ─── bunfig loading ──────────────────────────────────────────────────────────
// their private helpers moved to `bun_bunfig::arguments` so `bun_install` can
// call them without a tier-6 dependency. Re-export here so existing
// `crate::cli::arguments::load_config*` callers are unaffected.
pub(crate) use bun_bunfig::arguments::{load_config_path, load_config_with_cmd_args};

/// node aliases `-pe` to `--print --eval` as a whole token (node_options.cc):
/// it can't be a short in either runtime, being ambiguous with `-p` carrying
/// the attached value `e`. Bun's `-p` takes the code, so `-pe X` and `-p -e X` are `-p X`.
pub(crate) const NODE_SHORT_ALIASES: &[(&[u8], &[u8])] = &[
    (b"-pe", b"-p"),
    (b"-p=-e", b"-p"),
    (b"-p=--eval", b"-p"),
    (b"--print=-e", b"-p"),
    (b"--print=--eval", b"-p"),
    (b"-C", b"--conditions"),
];

/// Whether a value of `--loader` is Bun's `.ext:loader` and not a module of hooks.
pub(crate) fn is_extension_loader_mapping(value: &[u8]) -> bool {
    strings::contains_char(value, b':') && strings::index_of_any(value, b"/\\").is_none()
}

/// `--disallow-code-generation-from-strings[=<value>]`. Raises the process's level; never lowers it.
fn disallow_code_generation_from_strings(value: &[u8]) {
    match bun_core::CodeGenerationFromStrings::from_flag_value(value) {
        Some(level) => bun_core::disallow_code_generation_from_strings(level),
        None => {
            Output::err_generic(
                "Invalid value for --disallow-code-generation-from-strings: \"{}\". Must be \"strict\", or no value\n",
                format_args!("{}", BStr::new(value)),
            );
            Global::exit(1);
        }
    }
}

/// The level a compiled executable was built with (`--compile-exec-argv`) is a floor. The parser
/// keeps an option's last value and reads `BUN_OPTIONS` after the embedded flags, so on its own it
/// would let the environment lower it. `embedded` is the embedded flags as the parser is given them.
pub(crate) fn disallow_code_generation_from_strings_as_compiled(embedded: &[&bun_core::ZStr]) {
    for token in embedded {
        match node_options::normalize(token.as_bytes())
            .strip_prefix(b"--disallow-code-generation-from-strings".as_slice())
        {
            Some(b"") => disallow_code_generation_from_strings(b""),
            Some([b'=', value @ ..]) => disallow_code_generation_from_strings(value),
            _ => {}
        }
    }
}

/// Whether this command line starts other processes, or works for a command that runs no program.
#[cold]
#[inline(never)]
fn is_launcher_only(cmd: CommandTag) -> bool {
    bun_removable_features::removable_definition!(Tools, is_launcher_only);
    use cli::script_or_command::{directory_of_cwd, is_script_or_executable};
    let is_run_command = cmd == CommandTag::RunCommand;
    if !is_run_command && cmd != CommandTag::AutoCommand {
        return false;
    }
    let options = clap::ParseOptions {
        stop_after_positional_at: if is_run_command { 2 } else { 1 },
        short_aliases: if is_run_command {
            &[]
        } else {
            NODE_SHORT_ALIASES
        },
        node_flags: Some(node_options::FLAGS),
        ..Default::default()
    };
    let Ok(args) = clap::parse_with_table::<clap::Help>(tag_table(cmd), options) else {
        return false;
    };
    let flags: [&[u8]; 4] = [b"--help", b"--workspaces", b"--parallel", b"--sequential"];
    if flags.into_iter().any(|flag| args.flag(flag)) || !args.options(b"--filter").is_empty() {
        return true;
    }
    if !is_run_command {
        if args.flag(b"--version") || args.flag(b"--revision") {
            return true;
        }
        if let Some(script) = args.option(b"--eval").or_else(|| args.option(b"--print")) {
            return script == cli::lint_command::PROGRAM_IS_ON_STDIN
                || bun_install::package_manager::security_scanner::is_entry(script);
        }
    }
    let target = match args.positionals() {
        [b"run", target, ..] => target,
        [b"run"] | [] => return is_run_command && !args.flag(b"--interactive"),
        [target, ..] => target,
    };
    let mut buffer = bun_paths::path_buffer_pool::get();
    match args.option(b"--cwd") {
        Some(given) => is_script_or_executable(target, &directory_of_cwd(given), is_run_command),
        None => bun_core::getcwd(&mut buffer)
            .is_ok_and(|cwd| is_script_or_executable(target, cwd.as_bytes(), is_run_command)),
    }
}

/// Parse `argv` into `api::TransformOptions` for the given subcommand.
///
/// `command::tag_params(cmd)` does a runtime lookup of the per-subcommand
/// param table, and the per-`cmd` blocks below are guarded by
/// `if matches!(cmd, …)`.
pub(crate) fn parse(cmd: CommandTag, ctx: Context<'_>) -> crate::Result<api::TransformOptions> {
    let mut diag = clap::Diagnostic::default();
    let table = tag_table(cmd);
    let is_build = matches!(cmd, CommandTag::BuildCommand | CommandTag::CompileCommand);
    let may_refuse_options =
        cmd == CommandTag::AutoCommand && startup_options::may_refuse_options();
    let mut unknown_long_flags: Vec<clap::UnknownLongFlag<'static>> = Vec::new();
    let takes_node_options = matches!(
        cmd,
        CommandTag::AutoCommand
            | CommandTag::RunCommand
            | CommandTag::RunAsNodeCommand
            | CommandTag::TestCommand
    );
    let as_node = (cmd == CommandTag::RunAsNodeCommand).then(node_options::load_as_node);
    let preset_args = match (&as_node, takes_node_options) {
        (Some(command_line), _) => command_line.flags,
        (None, true) => node_options::load(|| is_launcher_only(cmd)),
        (None, false) => &[],
    };

    let mut args = match clap::parse_with_table::<clap::Help>(
        table,
        clap::ParseOptions {
            diagnostic: Some(&mut diag),
            stop_after_positional_at: match cmd {
                CommandTag::RunCommand => 2,
                CommandTag::AutoCommand | CommandTag::RunAsNodeCommand => 1,
                _ => 0,
            },
            // Only the paths standing in for `node` get node's aliases.
            short_aliases: match cmd {
                CommandTag::AutoCommand | CommandTag::RunAsNodeCommand => NODE_SHORT_ALIASES,
                _ => &[],
            },
            unknown_long_flags: Some(&mut unknown_long_flags),
            preset_args,
            reads_only_preset_args: as_node.is_some(),
            node_flags: Some(match takes_node_options && cmd != CommandTag::TestCommand {
                true => node_options::FLAGS,
                // These ignore such a flag, and the next argument is theirs.
                false => clap::NodeFlags {
                    takes_value: match cmd {
                        CommandTag::TestCommand => |name| name == b"env-file-if-exists",
                        _ => |_| false,
                    },
                    accepts_underscores: takes_node_options,
                    ..node_options::FLAGS
                },
            }),
            ..Default::default()
        },
    ) {
        Ok(a) => a,
        Err(err) => {
            if takes_node_options && bun_standalone_graph::Graph::get_ref().is_none() {
                node_options::check_command_line();
            }
            // Report useful error and exit
            diag.report(Output::error_writer(), err);
            if !is_removed(Feature::Tools) {
                command::tag_print_help(cmd, false);
            }
            Global::exit(1);
        }
    };

    if may_refuse_options {
        startup_options::reject_unusable_arguments();
    }

    if args.flag(b"--help") {
        command::tag_print_help(cmd, true);
        Output::flush();
        Global::exit(0);
    }

    if !unknown_long_flags.is_empty() {
        for flag in unknown_long_flags.iter().filter(|_| takes_node_options) {
            if let Some(opposite) = node_options::overridden_flag(flag.name) {
                args.clear_flag(&opposite);
            }
        }
        let env_args = if as_node.is_some() { &[] } else { preset_args };
        reject_unsupported_restrictions(&unknown_long_flags, env_args);
        compile_options::reject_unknown_flags(cmd, &unknown_long_flags);
    }
    let has_node_flags = !(unknown_long_flags.is_empty() && preset_args.is_empty());
    if takes_node_options && as_node.is_none() && has_node_flags {
        node_options::check_command_line();
    }

    if cmd == CommandTag::AutoCommand {
        if args.flag(b"--version") {
            cli::print_version_and_exit();
        }
        if args.flag(b"--revision") {
            cli::print_revision_and_exit();
        }
    }

    // ── --cwd ────────────────────────────────────────────────────────────────
    // `api::TransformOptions.absolute_working_dir` is `Option<Box<[u8]>>`,
    // so we dupe into a plain `Box<[u8]>`.
    let cwd: Box<[u8]> = if let Some(cwd_arg) = args.option(b"--cwd") {
        let mut outbuf = bun_paths::path_buffer_pool::get();
        // An absolute --cwd needs no base; a relative one still requires a
        // live cwd (an exe-dir base would silently chdir somewhere else).
        let base: &[u8] = if bun_paths::is_absolute(cwd_arg) {
            b"/"
        } else {
            let original_cwd = bun_core::getcwd(&mut outbuf)?.as_bytes();
            ctx.original_cwd = Some(Box::from(original_cwd));
            original_cwd
        };
        let out_z = bun_paths::Path::resolve(&[
            base,
            &bun_sys::typed_spelling(base, cwd_arg, from_portable_rooted),
        ]);
        if let bun_sys::Result::Err(err) = bun_sys::chdir(&out_z) {
            Output::err(
                err,
                "Could not change directory to \"{}\"\n",
                format_args!("{}", BStr::new(cwd_arg)),
            );
            Global::exit(1);
        }
        #[cfg(windows)]
        bun_sys::save_drive_working_directory();
        // Store the post-chdir physical path (mirrors process.chdir) so
        // process.cwd(), path.resolve, and the resolver agree on one form.
        let mut phys = bun_paths::path_buffer_pool::get();
        match bun_core::getcwd(&mut phys) {
            Ok(p) => Box::<[u8]>::from(p.as_bytes()),
            Err(_) => Box::<[u8]>::from(out_z.as_bytes()),
        }
    } else if matches!(
        cmd,
        CommandTag::AutoCommand | CommandTag::RunCommand | CommandTag::RunAsNodeCommand
    ) {
        // A deleted cwd must not abort the runtime (Node boots and lets
        // `process.cwd()` throw later); fall back to the executable's dir.
        let mut temp = bun_paths::path_buffer_pool::get();
        Box::<[u8]>::from(crate::cli::getcwd_or_exe_dir(&mut temp))
    } else {
        // Everything else (install/test/build/...) must not silently act on
        // whatever project happens to live above the executable.
        let mut temp = bun_paths::path_buffer_pool::get();
        Box::<[u8]>::from(bun_core::getcwd(&mut temp)?.as_bytes())
    };

    // Not gated on .BunxCommand: bunx skips Arguments.parse entirely
    // (uses_global_options=false). bunx picks up no-orphans via the
    // BUN_FEATURE_FLAG_NO_ORPHANS env var in main()→install() instead.
    if matches!(
        cmd,
        CommandTag::RunCommand | CommandTag::AutoCommand | CommandTag::TestCommand
    ) {
        if args.flag(b"--no-orphans") {
            bun_io::parent_death_watchdog::enable();
        }
    }

    if matches!(cmd, CommandTag::RunCommand | CommandTag::AutoCommand) {
        ctx.filters = slice_to_owned(args.options(b"--filter"));
        ctx.workspaces = args.flag(b"--workspaces");
        ctx.if_present = args.flag(b"--if-present");
        ctx.parallel = args.flag(b"--parallel");
        ctx.sequential = args.flag(b"--sequential");
        ctx.no_exit_on_error = args.flag(b"--no-exit-on-error");
        // Set before bunfig.toml is loaded so that `--silent` hides the warning about an unreadable
        // bunfig.toml. It is set again below so that the flag overrides `run.silent`.
        ctx.args.silent = args.flag(b"--silent");

        if let Some(elide_lines) = args.option(b"--elide-lines") {
            if !elide_lines.is_empty() {
                ctx.bundler_options.elide_lines = match strings::parse_int::<usize>(elide_lines, 10)
                {
                    Ok(v) => Some(v),
                    Err(_) => {
                        bun_core::pretty_errorln!(
                            "<r><red>error<r>: Invalid --elide-lines: \"{}\". Must be a non-negative integer",
                            BStr::new(elide_lines)
                        );
                        Global::exit(1);
                    }
                };
            }
        }
    }

    if cmd == CommandTag::TestCommand {
        parse_test_command_options(&args, ctx);
    }

    ctx.args.absolute_working_dir = Some(cwd);
    ctx.positionals = slice_to_owned(args.positionals());
    if cmd == CommandTag::TestCommand {
        let before = cli::script_or_command::count_before_command(args.positionals());
        ctx.positionals.drain(..before);
        // `bun --cwd test --files-from list.txt`: the first file isn't the name of the command.
        if ctx.positionals.is_empty() {
            ctx.positionals.push(Box::from(&b"test"[..]));
        }
        let typed = ctx.positionals.len();
        for list in args.options(b"--files-from") {
            append_test_files_from(list, &mut ctx.positionals);
        }
        // Beside a path every argument is a path, and one that leads nowhere is passed over: the listed files would run as if the filter were not there.
        let (typed, listed) = ctx.positionals.split_at(typed);
        if !listed.is_empty()
            && let Some(filter) = typed.iter().skip(1).find(|it| !reads_as_path_of_tests(it))
        {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: <b>{}<r> is a filter, and --files-from can't be combined with filters. To pass the file or folder of that name, write <b>./{}<r>",
                BStr::new(filter),
                BStr::new(filter)
            );
            Global::exit(1);
        }
    }

    if command::LOADS_CONFIG[cmd] {
        load_config_with_cmd_args(cmd, &args, ctx);
        if may_refuse_options {
            let named_file = args.option(b"--config").filter(|file| !file.is_empty());
            startup_options::reject_unusable_bunfig_settings(ctx, named_file);
        }
    }

    // So far these are `[bundle] entryPoints`. An AOT build expands patterns, in which `\` escapes.
    for name in &mut ctx.args.entry_points {
        let path: Box<[u8]> = match from_portable_rooted(name) {
            rooted if name.starts_with(b"\\") && bun_sys::exists(&rooted) => rooted.into(),
            _ => bun_paths::from_portable(name).into(),
        };
        let is_pattern = compile_options::is_aot_requested(cmd, &args)
            && bun_glob::detect_glob_syntax(name)
            && !bun_sys::exists_z(&bun_paths::Path::join(&[&path]));
        if !is_pattern && !name.starts_with(b"data:") {
            *name = path;
        }
    }

    let mut opts: api::TransformOptions = ctx.args.clone();

    if let Some(define) = resolve_defines(args.options(b"--define"))? {
        opts.define = Some(define);
        ctx.file_with_defines = None;
    }

    opts.drop = slice_to_owned(args.options(b"--drop"));
    opts.feature_flags = slice_to_owned(args.options(b"--feature"));

    // Node added a `--loader` flag (that's kinda like `--register`). It's
    // completely different from ours.
    let loader_tuple = if matches!(cmd, CommandTag::AutoCommand | CommandTag::RunCommand) {
        // What is not `.ext:loader` is Node's, for `internal/process/pre_execution`.
        let ours: Vec<&[u8]> = (args.options(b"--loader").iter().copied())
            .filter(|it| is_extension_loader_mapping(it))
            .collect();
        ctx.runtime_options.has_node_loader = ours.len() < args.options(b"--loader").len()
            || !args.options(b"--experimental-loader").is_empty();
        LoaderColonList::resolve(&ours)?
    } else if cmd != CommandTag::RunAsNodeCommand {
        LoaderColonList::resolve(args.options(b"--loader"))?
    } else {
        ColonListType {
            keys: Vec::new(),
            values: Vec::new(),
        }
    };

    if !loader_tuple.keys.is_empty() {
        opts.loaders = Some(api::LoaderMap {
            extensions: loader_tuple
                .keys
                .iter()
                .map(|s| Box::<[u8]>::from(*s))
                .collect(),
            loaders: loader_tuple.values,
        });
    }

    opts.tsconfig_override = args.option(b"--tsconfig-override").map(|ts| {
        let cwd = ctx.args.absolute_working_dir.as_deref().unwrap();
        let spelling = bun_sys::typed_spelling(cwd, ts, bun_paths::from_portable);
        let mut path = bun_paths::Path::resolve(&[cwd, &spelling]);
        path.copy_trailing_sep_from(ts);
        path.as_bytes().into()
    });

    opts.main_fields = slice_to_owned(args.options(b"--main-fields"));
    opts.env_files = slice_to_owned(args.options(b"--env-file"));
    if cmd != CommandTag::RunAsNodeCommand
        && takes_node_options
        && !args.flag(b"--no-env-file")
        && (unknown_long_flags.iter()).any(|it| it.name == b"env-file-if-exists")
    {
        opts.env_files_extend_defaults = opts.env_files.is_empty();
        node_options::add_optional_env_files(&mut opts.env_files);
    }
    opts.extension_order = slice_to_owned(args.options(b"--extension-order"));

    if args.flag(b"--no-env-file") {
        opts.disable_default_env_files = true;
    }

    if args.flag(b"--preserve-symlinks") {
        opts.preserve_symlinks = Some(true);
    }
    if args.flag(b"--preserve-symlinks-main") {
        ctx.runtime_options.preserve_symlinks_main = true;
    }

    ctx.passthrough = slice_to_owned(args.remaining());
    if let Some(command_line) = as_node {
        let mut rest = command_line.rest.into_iter();
        ctx.positionals = rest.next().into_iter().collect();
        ctx.passthrough = rest.collect();
    }
    ctx.runs_external_code = args.flag(b"--runExternalCode")
        && super::check_command::is_allowed_to_run_code(
            bun_core::argv().as_slice().get(1..).unwrap_or_default(),
            ctx.passthrough.len(),
        );
    super::check_command::set_command_runs_external_code(ctx.runs_external_code);

    if matches!(
        cmd,
        CommandTag::AutoCommand
            | CommandTag::RunCommand
            | CommandTag::BuildCommand
            | CommandTag::CompileCommand
            | CommandTag::TestCommand
            | CommandTag::RunAsNodeCommand
    ) {
        if !args.options(b"--conditions").is_empty() {
            opts.conditions = slice_to_owned(args.options(b"--conditions"));
        }
        // `bun run --aot` runs the files that `bun build --compile --aot` compiles.
        let runs_program = !matches!(cmd, CommandTag::BuildCommand | CommandTag::CompileCommand);
        if runs_program && compile_options::checks_before_each_run(cmd, &args) {
            opts.conditions.push(Box::from(&b"aot"[..]));
        }
    }

    let is_system_ca_disabled = args.option(b"--no-use-system-ca").is_some()
        && !(takes_node_options
            && args.flag(b"--use-system-ca")
            && node_options::process_flag("--use-system-ca") == node_options::Flag::On);
    let has_flag = |flag| args.flag(flag) && !(is_system_ca_disabled && flag == b"--use-system-ca");
    if takes_node_options {
        node_options::set_ca_store_from_flags(has_flag);
    } else {
        Global::set_ca_store_from_flags(has_flag);
    }
    if is_system_ca_disabled {
        Global::disable_system_ca();
    }

    // runtime commands
    if matches!(
        cmd,
        CommandTag::AutoCommand
            | CommandTag::RunCommand
            | CommandTag::TestCommand
            | CommandTag::RunAsNodeCommand
    ) {
        let has_node_flag = |name: &'static str| {
            has_node_flags && node_options::process_flag(name) == node_options::Flag::On
        };
        // `--watch-path` implies it.
        let is_watched = env_var::BUN_INTERNAL_WATCHER_PID
            .get()
            .is_some_and(is_parent);
        let watches = args.flag(b"--watch")
            || (cmd != CommandTag::TestCommand
                && !is_watched
                && (has_node_flag("--watch") || node_options::preset_enables_watch()));
        let may_be_node = matches!(cmd, CommandTag::AutoCommand | CommandTag::RunAsNodeCommand);
        let runs_tests = may_be_node && (has_node_flag("--test") || has_node_flag("--bench"));
        let uses_node_watch_mode = may_be_node
            && watches
            && !runs_tests
            && (cmd == CommandTag::RunAsNodeCommand
                || (ctx.positionals.is_empty() && node_options::has_node_only_watch_flag()));
        ctx.runtime_options.uses_node_watch_mode = uses_node_watch_mode;
        let uses_node_runner = runs_tests || uses_node_watch_mode;
        ctx.runtime_options.uses_node_runner = uses_node_runner;
        if has_node_flag("--process-timeout") {
            ctx.runtime_options.process_timeout =
                node_options::process_flag_value("--process-timeout");
            bun_core::node_module_flags::Bun__Node__ProcessTimeout
                .store(true, core::sync::atomic::Ordering::Relaxed);
        }
        if is_watched {
            report_to_watcher();
        }
        if has_node_flag("--experimental-bench") {
            bun_resolve_builtins::Gate::Bench.open();
        }
        if node_options::is_node() {
            bun_resolve_builtins::resolve_bare_ffi_as_package();
            bun_resolve_builtins::set_resolves_internal_as_package(
                !bun_jsc::module_loader::is_allowed_to_use_internal_testing_apis(),
            );
        }
        if node_options::is_node() && !has_node_flag("--experimental-quic") {
            bun_resolve_builtins::Gate::Quic.close();
        }
        if has_node_flags {
            use bun_resolve_builtins::Gate;
            for gate in [Gate::Ffi, Gate::Sqlite] {
                if node_options::process_flag(gate.option()) == node_options::Flag::Off {
                    gate.close();
                }
            }
        }
        {
            use bun_core::node_module_flags::{HAS_LOCAL_STORAGE_FILE, WEB_STORAGE};
            use core::sync::atomic::Ordering::Relaxed;
            let has_file =
                has_node_flags && node_options::process_flag_value("--localstorage-file").is_some();
            // On by default in Node.js. Libraries take them for the signs of a browser, so `bun` has to be asked.
            let is_requested = has_file
                || cmd == CommandTag::RunAsNodeCommand
                || (has_node_flags
                    && bun_removable_features::removable_body!(NodeOptions, ReturnDefault, {
                        let options = node_options::process();
                        options.has("--experimental-webstorage")
                            || options.has("--experimental-storage-inspection")
                    }));
            let is_enabled = !has_node_flags
                || node_options::process_flag("--experimental-webstorage")
                    != node_options::Flag::Off;
            WEB_STORAGE.store(is_requested && is_enabled, Relaxed);
            HAS_LOCAL_STORAGE_FILE.store(has_file, Relaxed);
        }
        {
            // The runner loads them itself, once its root test exists.
            let preloads_for_flag = |name: &'static [u8]| -> &[&'static [u8]] {
                if uses_node_runner {
                    &[]
                } else {
                    args.options(name)
                }
            };
            let preloads = preloads_for_flag(b"--preload");
            let preloads2 = preloads_for_flag(b"--require");
            let preloads3 = preloads_for_flag(b"--import");
            let preload4 = env_var::BUN_INSPECT_PRELOAD.get();
            if may_refuse_options && preload4.is_some() {
                startup_options::reject_unusable_inspect_preload();
            }

            let total_preloads = ctx.preloads.len()
                + preloads.len()
                + preloads2.len()
                + preloads3.len()
                + (if preload4.is_some() { 1usize } else { 0usize });
            if total_preloads > 0 {
                let mut all: Vec<Box<[u8]>> = Vec::with_capacity(total_preloads);
                if !ctx.preloads.is_empty() {
                    all.append(&mut ctx.preloads);
                }
                for p in preloads {
                    all.push(Box::<[u8]>::from(*p));
                }
                for p in preloads2 {
                    all.push(Box::<[u8]>::from(*p));
                }
                for p in preloads3 {
                    all.push(Box::<[u8]>::from(*p));
                }
                if let Some(p) = preload4 {
                    all.push(Box::<[u8]>::from(p));
                }
                ctx.preloads = all;
            }
        }

        if args.flag(b"--hot") {
            ctx.debug.hot_reload = HotReload::Hot;
        } else if watches && !uses_node_runner {
            ctx.debug.hot_reload = HotReload::Watch;

            // Windows applies this to the watcher child process.
            // The parent process is unable to re-launch itself
            #[cfg(not(windows))]
            {
                bun_core::set_auto_reload_on_crash(true);
            }
        }
        ctx.debug.no_clear_screen =
            args.flag(b"--no-clear-screen") || has_node_flag("--watch-preserve-output");
        ctx.debug.watch_flag = watches && !uses_node_runner;
        ctx.debug.watch_kill_signal_arg = args.option(b"--watch-kill-signal").map(Into::into);

        if let Some(origin) = args.option(b"--origin") {
            opts.origin = Some(origin.into());
        }

        if args.flag(b"--redis-preconnect") {
            ctx.runtime_options.redis_preconnect = true;
        }

        if args.flag(b"--sql-preconnect") {
            ctx.runtime_options.sql_preconnect = true;
        }

        if args.flag(b"--no-addons") {
            // used for disabling process.dlopen and bun:ffi cc(), and
            // for disabling export condition "node-addons"
            opts.allow_addons = Some(false);
        }

        if args.flag(b"--permission") || args.flag(b"--permission-audit") {
            // The compiler leaves out what the library does for it.
            if startup_options::may_refuse_options() {
                Output::err_generic("--permission can't be used with this executable", ());
                Global::exit(1);
            }
            crate::permission::enable(&args);
            if crate::permission::refuses(crate::permission::Scope::Addon, b"") {
                opts.allow_addons = Some(false);
            }
            opts.disable_default_env_files = true;
            bun_jsc::runtime_transpiler_cache::IS_DISABLED
                .store(true, core::sync::atomic::Ordering::Relaxed);
        } else if crate::permission::has_grant_flag(&args) {
            bun_core::pretty_errorln!("TypeError [ERR_MISSING_OPTION]: --permission is required");
            Global::exit(1);
        }

        if args.flag(b"--no-ffi-cc") {
            opts.allow_ffi_cc = Some(false);
        }

        if let Some(value) = args.option(b"--disallow-code-generation-from-strings") {
            disallow_code_generation_from_strings(value);
        }

        if let Some(unhandled_rejections) = args.option(b"--unhandled-rejections") {
            opts.unhandled_rejections = match api::UnhandledRejections::MAP
                .get(unhandled_rejections)
            {
                Some(v) => Some(*v),
                None => {
                    Output::err_generic(
                        "invalid value for --unhandled-rejections: \"{}\". Must be one of \"strict\", \"throw\", \"warn\", \"none\", \"warn-with-error-code\"\n",
                        format_args!("{}", BStr::new(unhandled_rejections)),
                    );
                    Global::exit(1);
                }
            };
        } else if cmd == CommandTag::RunAsNodeCommand {
            opts.unhandled_rejections = Some(api::UnhandledRejections::Throw);
        }

        if let Some(port_str) = args.option(b"--port") {
            opts.port = match strings::parse_int::<u16>(port_str, 10) {
                Ok(v) => Some(v),
                Err(_) => {
                    Output::err_fmt(bun_core::fmt::out_of_range(
                        port_str,
                        bun_core::fmt::OutOfRangeOptions {
                            field_name: b"--port",
                            min: 0,
                            max: u16::MAX as i64,
                            msg: b"",
                        },
                    ));
                    bun_core::note!("To evaluate TypeScript here, use 'bun --print'");
                    Global::exit(1);
                }
            };
        }

        if let Some(size_str) = args.option(b"--max-http-header-size") {
            let size = match strings::parse_int::<usize>(size_str, 10) {
                Ok(v) => v,
                Err(_) => {
                    Output::err_generic(
                        "Invalid value for --max-http-header-size: \"{}\". Must be a positive integer\n",
                        format_args!("{}", BStr::new(size_str)),
                    );
                    Global::exit(1);
                }
            };
            bun_http::set_max_http_header_size(if size == 0 { 1024 * 1024 * 1024 } else { size });
        }

        if args.flag(b"--insecure-http-parser") {
            bun_http::set_insecure_http_parser(true);
        }

        if let Some(user_agent) = args.option(b"--user-agent") {
            if bun_http::async_http::breaks_header_line(user_agent) {
                Output::err_generic(
                    "Invalid value for --user-agent: must not contain a newline or NUL byte",
                    (),
                );
                Global::exit(1);
            }
            // argv slices returned by `clap::Args::option` borrow
            // process-lifetime `argv` storage.
            let _ = bun_http::OVERRIDDEN_DEFAULT_USER_AGENT.set(user_agent);
        }

        // Without a flag, `install.prefer` from bunfig.toml is kept.
        if args.flag(b"--prefer-offline") {
            ctx.debug.offline_mode_setting =
                Some(bun_options_types::offline_mode::OfflineMode::Offline);
        } else if args.flag(b"--prefer-latest") {
            ctx.debug.offline_mode_setting =
                Some(bun_options_types::offline_mode::OfflineMode::Latest);
        }

        if args.flag(b"--no-install") || crate::permission::is_enabled() {
            ctx.debug.global_cache = options::GlobalCache::disable;
        } else if args.flag(b"-i") {
            ctx.debug.global_cache = options::GlobalCache::fallback;
        } else if let Some(enum_value) = args.option(b"--install") {
            // -i=auto --install=force, --install=disable
            if let Some(result) = options::GlobalCache::MAP.get(enum_value) {
                ctx.debug.global_cache = *result;
            // -i, --install
            } else if enum_value.is_empty() {
                ctx.debug.global_cache = options::GlobalCache::force;
            } else {
                Output::err_generic(
                    "Invalid value for --install: \"{}\". Must be either \"auto\", \"fallback\", \"force\", or \"disable\"\n",
                    format_args!("{}", BStr::new(enum_value)),
                );
                Global::exit(1);
            }
        }

        if let Some(script) = args.option(b"--print") {
            ctx.runtime_options.eval.script = script.strip_prefix(b"--eval=").unwrap_or(script);
            ctx.runtime_options.eval.eval_and_print = true;
        } else if let Some(script) = args.option(b"--eval") {
            ctx.runtime_options.eval.script = script;
        }
        ctx.runtime_options.if_present = args.flag(b"--if-present");
        ctx.runtime_options.smol = args.flag(b"--smol");
        ctx.runtime_options.check = args.flag(b"--check");
        // Decided here: on Windows the process that starts it again is set up right after this.
        if ctx.runtime_options.check || compile_options::checks_before_each_run(cmd, &args) {
            super::watch_instead_of_hot_for_check(ctx);
        }
        let restarts = ctx.debug.hot_reload == HotReload::Watch;
        super::apply_watch_mode_flags(ctx, restarts);
        // `-i` is --install=fallback, which means nothing without code to run.
        ctx.runtime_options.interactive = args.flag(b"--interactive")
            || (args.flag(b"-i")
                && cmd == CommandTag::AutoCommand
                && ctx.positionals.is_empty()
                && ctx.runtime_options.eval.script.is_empty());
        ctx.runtime_options.preconnect = args.options(b"--fetch-preconnect").to_vec();
        ctx.runtime_options.experimental_http2_fetch = args.flag(b"--experimental-http2-fetch");
        ctx.runtime_options.experimental_http3_fetch = args.flag(b"--experimental-http3-fetch");
        ctx.runtime_options.expose_gc = args.flag(b"--expose-gc");
        if args.flag(b"--enable-source-maps") {
            opts.enable_source_maps = true;
        }
        if args.flag(b"--expose-internals") {
            // Same gate the env var `BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING`
            // sets (VirtualMachine::configure_from_env): allows resolving
            // `bun:internal-for-testing` / `internal/test/binding` in release
            // builds. Debug builds always allow them.
            bun_jsc::module_loader::set_is_allowed_to_use_internal_testing_apis(true);
            bun_resolve_builtins::set_expose_internals_enabled(true);
        }

        if let Some(depth_str) = args.option(b"--console-depth") {
            let depth = match strings::parse_int::<u16>(depth_str, 10) {
                Ok(v) => v,
                Err(_) => {
                    Output::err_generic(
                        "Invalid value for --console-depth: \"{}\". Must be a positive integer\n",
                        format_args!("{}", BStr::new(depth_str)),
                    );
                    Global::exit(1);
                }
            };
            // Treat depth=0 as maxInt(u16) for infinite depth
            opts.console_depth = Some(if depth == 0 { u16::MAX } else { depth });
        }

        if let Some(order) = args.option(b"--dns-result-order") {
            ctx.runtime_options.dns_result_order = order.into();
            // `run_command` rejects an invalid value.
            if let Some(order) = bun_dns::Order::from_string(order) {
                bun_dns::Order::set_for_connect(order);
            }
        }

        let has_cron_title = args.option(b"--cron-title");
        let has_cron_period = args.option(b"--cron-period");
        if let Some(t) = has_cron_title {
            ctx.runtime_options.cron_title = t.into();
        }
        if let Some(p) = has_cron_period {
            ctx.runtime_options.cron_period = p.into();
        }
        if has_cron_title.is_some() != has_cron_period.is_some() {
            Output::err_generic(
                "--cron-title and --cron-period must be provided together",
                (),
            );
            Global::exit(1);
        }
        if has_cron_title.is_some()
            && (ctx.runtime_options.cron_title.is_empty()
                || ctx.runtime_options.cron_period.is_empty())
        {
            Output::err_generic("--cron-title and --cron-period must not be empty", ());
            Global::exit(1);
        }

        if matches!(cmd, CommandTag::AutoCommand | CommandTag::RunAsNodeCommand)
            && (args.option(b"--debug").is_some() || args.option(b"--debug-brk").is_some())
        {
            Output::err_generic(
                "[DEP0062]: `node --debug` and `node --debug-brk` are invalid. Please use `node --inspect` and `node --inspect-brk` instead.",
                (),
            );
            Global::exit(9);
        }

        if let Some(inspect_flag) = args.option(b"--inspect") {
            ctx.runtime_options.debugger = if inspect_flag.is_empty() {
                Debugger::Enable(Default::default())
            } else {
                Debugger::Enable(DebuggerEnable {
                    path_or_port: Box::<[u8]>::from(inspect_flag),
                    ..Default::default()
                })
            };
        } else if let Some(inspect_flag) = args.option(b"--inspect-wait") {
            ctx.runtime_options.debugger = if inspect_flag.is_empty() {
                Debugger::Enable(DebuggerEnable {
                    wait_for_connection: true,
                    ..Default::default()
                })
            } else {
                Debugger::Enable(DebuggerEnable {
                    path_or_port: Box::<[u8]>::from(inspect_flag),
                    wait_for_connection: true,
                    ..Default::default()
                })
            };
        } else if let Some(inspect_flag) = args.option(b"--inspect-brk") {
            ctx.runtime_options.debugger = if inspect_flag.is_empty() {
                Debugger::Enable(DebuggerEnable {
                    wait_for_connection: true,
                    set_breakpoint_on_first_line: true,
                    ..Default::default()
                })
            } else {
                Debugger::Enable(DebuggerEnable {
                    path_or_port: Box::<[u8]>::from(inspect_flag),
                    wait_for_connection: true,
                    set_breakpoint_on_first_line: true,
                    ..Default::default()
                })
            };
        }

        if !env_var::is_trusted()
            && let Some(graph) = bun_standalone_graph::Graph::get_ref()
        {
            reject_untrusted_paths(&args, graph.compile_exec_argv);
        }

        if (unknown_long_flags.iter())
            .any(|flag| node_options::overridden_flag(flag.name).is_some_and(|it| it == b"inspect"))
        {
            ctx.runtime_options.debugger = Debugger::Unspecified;
        }
        if let Debugger::Enable(enable) = &mut ctx.runtime_options.debugger {
            enable.set_breakpoint_on_first_line |= args.option(b"--inspect-brk").is_some();
            enable.wait_for_connection |=
                enable.set_breakpoint_on_first_line || args.option(b"--inspect-wait").is_some();
        }

        // The processes that run the files are the ones to inspect.
        let isolates = |runner, isolation| {
            node_options::process_flag(runner) == node_options::Flag::On
                && node_options::process_flag_value(isolation) != Some(b"none")
        };
        let child_inspect_port = (isolates("--test", "--test-isolation")
            || isolates("--bench", "--bench-isolation"))
        .then(
            || match core::mem::take(&mut ctx.runtime_options.debugger) {
                Debugger::Enable(enable) => enable.path_or_port,
                Debugger::Unspecified => Box::default(),
            },
        );

        let inspect_port =
            (args.option(b"--inspect-port")).or_else(|| args.option(b"--debug-port"));
        ctx.runtime_options.is_sigusr1_disabled = has_node_flag("--disable-sigusr1");
        ctx.runtime_options.starts_inspector_on_signal = (inspect_port.is_some()
            || cmd == CommandTag::RunAsNodeCommand)
            && child_inspect_port.is_none();
        if let Some(host_port) = inspect_port.or(child_inspect_port.as_deref()) {
            unsafe extern "C" {
                safe fn Bun__setProcessDebugPort(port: u16);
            }
            let port = match strings::last_index_of_char(host_port, b':') {
                Some(at) => &host_port[at + 1..],
                None => host_port,
            };
            if let Ok(port) = strings::parse_int::<u16>(port, 10) {
                Bun__setProcessDebugPort(port);
                if let Debugger::Enable(enable) = &mut ctx.runtime_options.debugger
                    && enable.path_or_port.is_empty()
                {
                    enable.path_or_port = Box::<[u8]>::from(host_port);
                }
            }
        }

        let diagnostic_dir = args.option(b"--diagnostic-dir");
        let cpu_prof_flag = args.flag(b"--cpu-prof");
        let cpu_prof_md_flag = args.flag(b"--cpu-prof-md");

        // --cpu-prof-md alone enables profiling with markdown format
        // --cpu-prof alone enables profiling with JSON format
        // Both flags together enable profiling with both formats
        if cpu_prof_flag || cpu_prof_md_flag {
            ctx.runtime_options.cpu_prof.enabled = true;
            if let Some(name) = args.option(b"--cpu-prof-name") {
                ctx.runtime_options.cpu_prof.name = replace_pid_placeholder(name);
            }
            if let Some(dir) = args.option(b"--cpu-prof-dir").or(diagnostic_dir) {
                ctx.runtime_options.cpu_prof.dir = dir;
            }
            // md_format is true if --cpu-prof-md is passed (regardless of --cpu-prof)
            ctx.runtime_options.cpu_prof.md_format = cpu_prof_md_flag;
            // json_format is true if --cpu-prof is passed (regardless of --cpu-prof-md)
            ctx.runtime_options.cpu_prof.json_format = cpu_prof_flag;
            if let Some(interval_str) = args.option(b"--cpu-prof-interval") {
                ctx.runtime_options.cpu_prof.interval =
                    strings::parse_int::<u32>(interval_str, 10).unwrap_or(1000);
            }
        } else {
            // Node parity: profiler-scoped options without a profiler flag are a
            // usage error printed as "<argv0>: <flag> must be used with --cpu-prof"
            // and exit code 9. The default interval value is a noop, like node.
            let mut bad_flags: [Option<&str>; 3] = [None, None, None];
            if args.option(b"--cpu-prof-name").is_some() {
                bad_flags[0] = Some("--cpu-prof-name");
            }
            if args.option(b"--cpu-prof-dir").is_some() {
                bad_flags[1] = Some("--cpu-prof-dir");
            }
            if let Some(interval_str) = args.option(b"--cpu-prof-interval") {
                if strings::parse_int::<u32>(interval_str, 10).unwrap_or(0) != 1000 {
                    bad_flags[2] = Some("--cpu-prof-interval");
                }
            }
            if bad_flags.iter().any(Option::is_some) {
                let argv0 = bun_core::argv().get(0).unwrap_or(bun_core::zstr!("bun"));
                for flag in bad_flags.into_iter().flatten() {
                    bun_core::pretty_errorln!(
                        "{}: {} must be used with --cpu-prof",
                        BStr::new(argv0.as_bytes()),
                        flag
                    );
                }
                Output::flush();
                Global::exit(9);
            }
        }

        let heap_prof_v8 = args.flag(b"--heap-prof");
        let heap_prof_md = args.flag(b"--heap-prof-md");

        if heap_prof_v8 && heap_prof_md {
            // Both flags specified - warn and use markdown format
            bun_core::warn!(
                "Both --heap-prof and --heap-prof-md specified; using --heap-prof-md (markdown format)",
            );
            ctx.runtime_options.heap_prof.enabled = true;
            ctx.runtime_options.heap_prof.text_format = true;
            if let Some(name) = args.option(b"--heap-prof-name") {
                ctx.runtime_options.heap_prof.name = name;
            }
            if let Some(dir) = args.option(b"--heap-prof-dir").or(diagnostic_dir) {
                ctx.runtime_options.heap_prof.dir = dir;
            }
        } else if heap_prof_v8 || heap_prof_md {
            ctx.runtime_options.heap_prof.enabled = true;
            if heap_prof_v8 {
                ctx.runtime_options.heap_prof.sampling_interval = args
                    .option(b"--heap-prof-interval")
                    .and_then(|interval| strings::parse_int::<usize>(interval, 10).ok())
                    .or_else(|| (cmd == CommandTag::RunAsNodeCommand).then_some(512 * 1024));
            }
            ctx.runtime_options.heap_prof.text_format = heap_prof_md;
            if let Some(name) = args.option(b"--heap-prof-name") {
                ctx.runtime_options.heap_prof.name = name;
            }
            if let Some(dir) = args.option(b"--heap-prof-dir").or(diagnostic_dir) {
                ctx.runtime_options.heap_prof.dir = dir;
            }
        } else {
            // Node parity: heap-profiler-scoped options without a profiler flag
            // exit 9, like the --cpu-prof block above. The default interval
            // value (512 KiB) is a noop, like node.
            let mut bad_flags: [Option<&str>; 3] = [None, None, None];
            if args.option(b"--heap-prof-name").is_some() {
                bad_flags[0] = Some("--heap-prof-name");
            }
            if args.option(b"--heap-prof-dir").is_some() {
                bad_flags[1] = Some("--heap-prof-dir");
            }
            if let Some(interval_str) = args.option(b"--heap-prof-interval") {
                if strings::parse_int::<u32>(interval_str, 10).unwrap_or(0) != 512 * 1024 {
                    bad_flags[2] = Some("--heap-prof-interval");
                }
            }
            if bad_flags.iter().any(Option::is_some) {
                let argv0 = bun_core::argv().get(0).unwrap_or(bun_core::zstr!("bun"));
                for flag in bad_flags.into_iter().flatten() {
                    bun_core::pretty_errorln!(
                        "{}: {} must be used with --heap-prof",
                        BStr::new(argv0.as_bytes()),
                        flag
                    );
                }
                Output::flush();
                Global::exit(9);
            }
        }

        match args.option(b"--use-largepages") {
            None | Some(b"off" | b"silent") => {}
            Some(b"on") => {
                bun_core::pretty_errorln!("--use-largepages is no longer supported.");
            }
            Some(_) => exit_with_invalid_value("invalid value for --use-largepages"),
        }

        if args.flag(b"--experimental-dtls")
            && node_options::process_flag("--experimental-dtls") != node_options::Flag::Off
        {
            bun_resolve_builtins::Gate::Dtls.open();
        }
        if args.flag(b"--experimental-stream-iter")
            && node_options::process_flag("--experimental-stream-iter") != node_options::Flag::Off
        {
            bun_resolve_builtins::Gate::StreamIter.open();
        }
        if args.flag(b"--experimental-vfs")
            && node_options::process_flag("--experimental-vfs") == node_options::Flag::On
        {
            bun_resolve_builtins::Gate::Vfs.open();
            if matches!(cmd, CommandTag::AutoCommand | CommandTag::RunAsNodeCommand)
                && node_options::process_flag("[has_eval_string]") == node_options::Flag::Off
            {
                ctx.runtime_options.vfs_load = node_options::process_flag_value("--vfs-load");
            }
        }
        if args.flag(b"--no-deprecation")
            && node_options::process_flag("--deprecation") != node_options::Flag::On
        {
            Bun__Node__ProcessNoDeprecation.store(true, core::sync::atomic::Ordering::Relaxed);
        }
        if args.flag(b"--throw-deprecation") {
            Bun__Node__ProcessThrowDeprecation.store(true, core::sync::atomic::Ordering::Relaxed);
        }
        if args.flag(b"--abort-on-uncaught-exception") {
            Bun__Node__AbortOnUncaughtException.store(true, core::sync::atomic::Ordering::Relaxed);
        }
        if args.flag(b"--no-warnings")
            && node_options::process_flag("--warnings") != node_options::Flag::On
        {
            Bun__Node__ProcessNoWarnings.store(true, core::sync::atomic::Ordering::Relaxed);
        }
        if args.flag(b"--trace-warnings") {
            Bun__Node__ProcessTraceWarnings.store(true, core::sync::atomic::Ordering::Relaxed);
        }
        if args.flag(b"--trace-deprecation") {
            Bun__Node__ProcessTraceDeprecation.store(true, core::sync::atomic::Ordering::Relaxed);
        }
        if args.flag(b"--pending-deprecation")
            || env_var::NODE_PENDING_DEPRECATION.get() == Some(b"1" as &[u8])
        {
            Bun__Node__ProcessPendingDeprecation.store(true, core::sync::atomic::Ordering::Relaxed);
        }
        parse_node_module_flags(&args, ctx.args.absolute_working_dir.as_deref().unwrap());
        opts.no_module_sync = bun_core::node_module_flags::RequireModule::Disabled.is_set();
        if let Some(path) = args.option(b"--redirect-warnings") {
            let _ = cli::Bun__Node__RedirectWarnings.set(path.into());
        }
        {
            let disabled = args.options(b"--disable-warning");
            if !disabled.is_empty() {
                let _ = cli::Bun__Node__DisabledWarnings
                    .set(disabled.iter().map(|e| Box::from(*e)).collect());
            }
        }
        if let Some(title) = args.option(b"--title") {
            // Static is `Mutex<Option<Box<[u8]>>>` so `process.title = "..."`
            // can drop the previous value; box the argv-borrowed slice up
            // front.
            *cli::Bun__Node__ProcessTitle.lock() = Some(title.into());
            #[cfg(not(windows))]
            bun_core::set_process_title(title);
        }
        if args.flag(b"--zero-fill-buffers") {
            Bun__Node__ZeroFillBuffers.store(true, core::sync::atomic::Ordering::Relaxed);
        }

        if args.flag(b"--tls-min-v1.3") && args.flag(b"--tls-max-v1.2") {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: --tls-min-v1.3 sets default TLS minimum to TLSv1.3 and is not compatible with --tls-max-v1.2, which sets default TLS maximum to TLSv1.2; use one or the other, not both"
            );
            Global::exit(1);
        }
        let [min, max] = node_options::tls_versions(
            &|flag| args.flag(flag.as_bytes()),
            &node_options::is_on_command_line,
        );
        Global::Bun__Node__TLSMinVersion.store(min, core::sync::atomic::Ordering::Relaxed);
        Global::Bun__Node__TLSMaxVersion.store(max, core::sync::atomic::Ordering::Relaxed);
        if let Some(list) = args.option(b"--tls-cipher-list") {
            let is_from_environment = cmd != CommandTag::RunAsNodeCommand
                && !preset_args.is_empty()
                && !node_options::is_on_command_line("--tls-cipher-list");
            // Either feature keeps BoringSSL in a trimmed executable.
            bun_removable_features::call_removable_or!(
                Tls,
                ReturnDefault,
                {
                    bun_removable_features::call_removable!(
                        HttpClient,
                        ReturnDefault,
                        set_tls_cipher_list,
                        list,
                        is_from_environment
                    )
                },
                set_tls_cipher_list,
                list,
                is_from_environment
            );
        }

        compile_options::parse_runtime_flags(cmd, &args, ctx);
        if cmd == CommandTag::TestCommand {
            flags_for_test_workers(&args, &mut ctx.test_options.flags_for_workers);
        }
    }

    if let (Some(port), true) = (opts.port, opts.origin.is_none()) {
        let mut v: Vec<u8> = Vec::new();
        use std::io::Write;
        write!(&mut v, "http://localhost:{}/", port).expect("write to Vec");
        opts.origin = Some(v.into_boxed_slice());
    }

    let output_dir: Option<&[u8]> = None;

    ctx.bundler_options.ignore_dce_annotations = args.flag(b"--ignore-dce-annotations");

    if is_build {
        parse_build_command_options(cmd, &args, &unknown_long_flags, &mut opts, ctx, &mut diag);
    }

    if opts.entry_points.is_empty() {
        let mut entry_points: &[Box<[u8]>] = &ctx.positionals;

        match cmd {
            CommandTag::BuildCommand | CommandTag::CompileCommand => {
                if !entry_points.is_empty()
                    && (&*entry_points[0] == b"build"
                        || &*entry_points[0] == b"bun"
                        || &*entry_points[0] == b"compile")
                {
                    let mut out_entry = &entry_points[1..];
                    for (i, entry) in entry_points.iter().enumerate() {
                        if !entry.is_empty() {
                            out_entry = &out_entry[i..];
                            break;
                        }
                    }
                    entry_points = out_entry;
                }
            }
            CommandTag::RunCommand => {
                if !entry_points.is_empty()
                    && (&*entry_points[0] == b"run" || &*entry_points[0] == b"r")
                {
                    entry_points = &entry_points[1..];
                }
            }
            _ => {}
        }

        opts.entry_points = entry_points.to_vec();
    }

    let jsx_factory = args.option(b"--jsx-factory");
    let jsx_fragment = args.option(b"--jsx-fragment");
    let jsx_import_source = args.option(b"--jsx-import-source");
    let jsx_runtime = args
        .option(b"--jsx-runtime")
        .filter(|_| !ctx.bundler_options.jsx_preserve);
    opts.jsx_side_effects = args.flag(b"--jsx-side-effects");

    if matches!(cmd, CommandTag::AutoCommand | CommandTag::RunCommand) {
        // "run.silent" in bunfig.toml
        if args.flag(b"--silent") {
            opts.silent = true;
        }

        if let Some(elide_lines) = args.option(b"--elide-lines") {
            if !elide_lines.is_empty() {
                ctx.bundler_options.elide_lines = match strings::parse_int::<usize>(elide_lines, 10)
                {
                    Ok(v) => Some(v),
                    Err(_) => {
                        bun_core::pretty_errorln!(
                            "<r><red>error<r>: Invalid --elide-lines: \"{}\". Must be a non-negative integer",
                            BStr::new(elide_lines)
                        );
                        Global::exit(1);
                    }
                };
            }
        }
    }

    if matches!(
        cmd,
        CommandTag::RunCommand | CommandTag::AutoCommand | CommandTag::BunxCommand
    ) {
        // "run.bun" in bunfig.toml
        if args.flag(b"--bun") {
            ctx.debug.run_in_bun = true;
        }
    }

    if jsx_factory.is_some()
        || jsx_fragment.is_some()
        || jsx_import_source.is_some()
        || jsx_runtime.is_some()
    {
        let prev = opts.jsx.take().unwrap_or_default();
        opts.jsx = Some(api::Jsx {
            factory: jsx_factory.map_or(prev.factory, Box::from),
            fragment: jsx_fragment.map_or(prev.fragment, Box::from),
            import_source: jsx_import_source.map_or(prev.import_source, Box::from),
            runtime: jsx_runtime.map_or(prev.runtime, resolve_jsx_runtime),
            development: prev.development && prev.development_origin == api::JsxOrigin::Stated,
            development_origin: prev.development_origin,
            side_effects: opts.jsx_side_effects,
        });
    }

    if is_build {
        if cmd == CommandTag::BuildCommand
            && opts.entry_points.is_empty()
            && !ctx.bundler_options.bake
            && !ctx.bundler_options.library
        {
            bun_core::prettyln!(
                "<r><b>bun build <r><d>v{}<r>",
                bun_core::Global::package_json_version_with_sha
            );
            bun_core::pretty!(
                "<r><red>error: Missing entrypoints. What would you like to bundle?<r>\n\n"
            );
            Output::flush();
            bun_core::pretty!(
                "Usage:\n  <d>$<r> <b><green>bun build<r> \\<entrypoint\\> [...\\<entrypoints\\>] <cyan>[...flags]<r>  \n"
            );
            bun_core::pretty!(
                "\nTo see full documentation:\n  <d>$<r> <b><green>bun build<r> --help\n"
            );
            Output::flush();
            Global::exit(1);
        }

        if args.flag(b"--production") {
            let any_html = opts
                .entry_points
                .iter()
                .any(|entry_point| strings::has_suffix_comptime(entry_point, b".html"));
            if any_html {
                ctx.bundler_options.css_chunking = true;
            }
        }
    }

    if let Some(log_level) = opts.log_level {
        bun_ast::DEFAULT_LOG_LEVEL.store(match log_level {
            api::MessageLevel::Debug => bun_ast::Level::Debug,
            api::MessageLevel::Err => bun_ast::Level::Err,
            api::MessageLevel::Warn => bun_ast::Level::Warn,
            _ => bun_ast::Level::Err,
        });
        ctx.log.level.set(bun_ast::DEFAULT_LOG_LEVEL.load());
    }

    if args.flag(b"--no-macros") {
        ctx.debug.macros = MacroOptions::Disable;
    }

    opts.output_dir = output_dir.map(Box::<[u8]>::from);

    if matches!(cmd, CommandTag::RunCommand | CommandTag::AutoCommand) {
        if let Some(shell) = args.option(b"--shell") {
            if shell == b"bun" {
                ctx.debug.use_system_shell = false;
            } else if shell == b"system" {
                ctx.debug.use_system_shell = true;
            } else {
                Output::err_generic(
                    "Expected --shell to be one of 'bun' or 'system'. Received: \"{}\"",
                    format_args!("{}", BStr::new(shell)),
                );
                Global::exit(1);
            }
        }
    }

    if bun_core::env::SHOW_CRASH_TRACE {
        // argv slices are process-lifetime.
        bun_core::debug_flags::set_resolve_breakpoints(
            args.options(b"--breakpoint-resolve").to_vec(),
        );
    }

    Ok(opts)
}

/// The flags that `parse` acts on at once, so `build_worker_argv` in `test/parallel/runner.rs` finds them in no option.
#[cold]
#[inline(never)]
fn flags_for_test_workers(args: &clap::Args<clap::Help>, flags: &mut Vec<Box<[u8]>>) {
    bun_removable_features::removable_definition!(TestCommand, flags_for_test_workers);
    macro_rules! forward {
        ($($method:ident: $($name:literal)*;)*) => {$($(
            forward!(@ $method $name);
        )*)*};
        (@ flag $name:literal) => {
            if args.flag($name) {
                flags.push(Box::from(&$name[..]));
            }
        };
        (@ option $name:literal) => {
            if let Some(value) = args.option($name) {
                flags.push([&$name[..], b"=", value].concat().into());
            }
        };
        (@ options $name:literal) => {
            for value in args.options($name) {
                flags.push([&$name[..], b"=", value].concat().into());
            }
        };
    }
    forward! {
        flag: b"--insecure-http-parser" b"--experimental-stream-iter" b"--expose-internals"
            b"--no-deprecation" b"--throw-deprecation" b"--trace-deprecation" b"--pending-deprecation"
            b"--no-warnings" b"--trace-warnings" b"--zero-fill-buffers";
        option: b"--console-depth" b"--max-http-header-size" b"--redirect-warnings" b"--title"
            b"--unhandled-rejections" b"--user-agent" b"--tls-cipher-list";
        options: b"--disable-warning";
    }
}

/// Cold path: `bun test` option-group parsing — timeout / coverage / reporter /
/// shard / parallel / seed / etc. Split out of [`parse`] so the `bun run <script>`
/// and bare-`bun <file>` hot path (`USES_GLOBAL_OPTIONS` ⇒ `parse` runs on every
/// invocation) doesn't carry the test-runner flag handling in its instruction pages.
#[cold]
#[inline(never)]
fn parse_test_command_options(args: &clap::Args<clap::Help>, ctx: Context<'_>) {
    bun_removable_features::removable_definition!(TestCommand, parse_test_command_options);
    if let Some(timeout_ms) = args.option(b"--timeout") {
        if !timeout_ms.is_empty() {
            ctx.test_options.default_timeout_ms = match strings::parse_int::<u32>(timeout_ms, 10) {
                Ok(v) => v,
                Err(_) => {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r>: Invalid --timeout: \"{}\". Must be a non-negative integer (milliseconds)",
                        BStr::new(timeout_ms)
                    );
                    Output::flush();
                    Global::exit(1);
                }
            };
        }
    }

    if let Some(max_concurrency) = args.option(b"--max-concurrency") {
        if !max_concurrency.is_empty() {
            ctx.test_options.max_concurrency = match strings::parse_int::<u32>(max_concurrency, 10)
            {
                Ok(v) => v,
                Err(_) => {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r>: Invalid --max-concurrency: \"{}\". Must be a non-negative integer",
                        BStr::new(max_concurrency)
                    );
                    Global::exit(1);
                }
            };
        }
    }

    if !ctx.test_options.coverage.enabled {
        ctx.test_options.coverage.enabled = args.flag(b"--coverage");
    }

    if !args.options(b"--coverage-reporter").is_empty() {
        ctx.test_options.coverage.enabled = true;
        ctx.test_options.coverage.reporters = CoverageReporters {
            text: false,
            lcov: false,
        };
        for reporter in args.options(b"--coverage-reporter") {
            if *reporter == b"text" {
                ctx.test_options.coverage.reporters.text = true;
            } else if *reporter == b"lcov" {
                ctx.test_options.coverage.reporters.lcov = true;
            } else {
                bun_core::pretty_errorln!(
                    "<r><red>error<r>: invalid coverage reporter '{}'. Available options: 'text' (console output), 'lcov' (code coverage file)",
                    BStr::new(reporter)
                );
                Global::exit(1);
            }
        }
    }

    if let Some(reporter_outfile) = args.option(b"--reporter-outfile") {
        ctx.test_options.reporter_outfile = Some(reporter_outfile.into());
    }

    if let Some(name) = args.option(b"--reporter-junit-suites") {
        let Some(suites) = bun_options_types::context::JunitSuites::from_name(name) else {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: --reporter-junit-suites expects 'nested' or 'flat', received \"{}\"",
                BStr::new(name)
            );
            Global::exit(1);
        };
        ctx.test_options.reporters.junit_suites = Some(suites);
    }

    if let Some(reporter) = args.option(b"--reporter") {
        if reporter == b"junit" {
            // A `--parallel` worker only collects for the coordinator's file.
            if ctx.test_options.reporter_outfile.is_none() && !args.flag(b"--test-worker") {
                Output::err_generic(
                    "--reporter=junit requires --reporter-outfile [file] to specify where to save the XML report",
                    (),
                );
                Global::crash();
            }
            ctx.test_options.reporters.junit = true;
        } else if reporter == b"dots" || reporter == b"dot" {
            ctx.test_options.reporters.dots = true;
        } else {
            Output::err_generic(
                "unsupported reporter format '{}'. Available options: 'junit' (for XML test results), 'dots'",
                format_args!("{}", BStr::new(reporter)),
            );
            Global::crash();
        }
    }

    // Handle --dots flag as shorthand for --reporter=dots
    if args.flag(b"--dots") {
        ctx.test_options.reporters.dots = true;
    }

    // Handle --only-failures flag
    if args.flag(b"--only-failures") {
        ctx.test_options.reporters.only_failures = true;
    }

    if let Some(dir) = args.option(b"--coverage-dir") {
        ctx.test_options.coverage.reports_directory =
            bun_sys::converted_spelling(dir, bun_paths::from_portable).into();
    }

    if !args.options(b"--path-ignore-patterns").is_empty() {
        ctx.test_options.path_ignore_patterns =
            slice_to_owned(args.options(b"--path-ignore-patterns"));
        ctx.test_options.path_ignore_patterns_from_cli = true;
    }

    if let Some(bail) = args.option(b"--bail") {
        if !bail.is_empty() {
            ctx.test_options.bail = match strings::parse_int::<u32>(bail, 10) {
                Ok(v) => v,
                Err(e) => {
                    bun_core::pretty_errorln!("<r><red>error<r>: --bail expects a number: {:?}", e);
                    Output::flush();
                    Global::exit(1);
                }
            };

            if ctx.test_options.bail == 0 {
                bun_core::pretty_errorln!(
                    "<r><red>error<r>: --bail expects a number greater than 0"
                );
                Output::flush();
                Global::exit(1);
            }
        } else {
            ctx.test_options.bail = 1;
        }
    }
    if let Some(repeat_count) = args.option(b"--rerun-each") {
        if !repeat_count.is_empty() {
            ctx.test_options.repeat_count = match strings::parse_int::<u32>(repeat_count, 10) {
                Ok(v) => v,
                Err(e) => {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r>: --rerun-each expects a number: {:?}",
                        e
                    );
                    Global::exit(1);
                }
            };
        }
    }
    if let Some(retry_count) = args.option(b"--retry") {
        if !retry_count.is_empty() {
            ctx.test_options.retry = match strings::parse_int::<u32>(retry_count, 10) {
                Ok(v) => v,
                Err(e) => {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r>: --retry expects a number: {:?}",
                        e
                    );
                    Global::exit(1);
                }
            };
        }
    }
    if ctx.test_options.retry != 0 && ctx.test_options.repeat_count != 0 {
        bun_core::pretty_errorln!("<r><red>error<r>: --retry cannot be used with --rerun-each");
        Global::exit(1);
    }
    if let Some(name_pattern) = args.option(b"--test-name-pattern") {
        ctx.test_options.test_filter_pattern = Some(name_pattern.into());
        let Some(regex) = RegularExpression::init(
            &bun_core::StringView::from_bytes(name_pattern),
            RegexFlags::None,
        ) else {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: --test-name-pattern expects a valid regular expression but received {}",
                bun_core::fmt::QuotedFormatter { text: name_pattern },
            );
            Global::exit(1);
        };
        ctx.test_options.test_filter_regex = Some(regex.leak());
    }
    if let Some(since) = args.option(b"--changed") {
        ctx.test_options.changed = Some(since.into());
    }
    if let Some(shard) = args.option(b"--shard") {
        let Some(sep) = strings::index_of_char(shard, b'/') else {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: --shard expects <d>'<r>index/count<d>'<r>, e.g. --shard=1/3"
            );
            Global::exit(1);
        };
        let sep = sep as usize;
        let index_str = &shard[..sep];
        let count_str = &shard[sep + 1..];
        let index = match strings::parse_int::<u32>(index_str, 10) {
            Ok(v) => v,
            Err(_) => {
                bun_core::pretty_errorln!(
                    "<r><red>error<r>: --shard index must be a positive integer, got \"{}\"",
                    BStr::new(index_str)
                );
                Global::exit(1);
            }
        };
        let count = match strings::parse_int::<u32>(count_str, 10) {
            Ok(v) => v,
            Err(_) => {
                bun_core::pretty_errorln!(
                    "<r><red>error<r>: --shard count must be a positive integer, got \"{}\"",
                    BStr::new(count_str)
                );
                Global::exit(1);
            }
        };
        if count == 0 {
            bun_core::pretty_errorln!("<r><red>error<r>: --shard count must be greater than 0");
            Global::exit(1);
        }
        if index == 0 || index > count {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: --shard index must be between 1 and {}, got {}",
                count,
                index
            );
            Global::exit(1);
        }
        ctx.test_options.shard = Some(Shard { index, count });
    }
    for path in args.options(b"--timings") {
        if path.is_empty() {
            bun_core::pretty_errorln!("<r><red>error<r>: --timings expects a file path");
            Global::exit(1);
        }
        if !ctx.test_options.timings_files.iter().any(|p| &**p == *path) {
            ctx.test_options.timings_files.push((*path).into());
        }
    }
    ctx.test_options.update_timings = args.flag(b"--update-timings");
    if ctx.test_options.update_timings && ctx.test_options.timings_files.is_empty() {
        bun_core::pretty_errorln!(
            "<r><red>error<r>: --update-timings requires --timings, e.g. --timings=.bun-test-timings.json --update-timings"
        );
        Global::exit(1);
    }
    if let Some(name) = args.option(b"--environment") {
        let Some(environment) = TestEnvironment::from_name(name) else {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: --environment expects 'node', 'jsdom' or 'happy-dom', received \"{}\"",
                BStr::new(name)
            );
            Global::exit(1);
        };
        ctx.test_options.environment = Some(environment);
    }
    // Vitest's --globals is a boolean, and Bun always defines the globals.
    let globals = args.option(b"--globals");
    if let Some(name) = globals.filter(|name| !matches!(*name, b"" | b"true" | b"false")) {
        let Some(globals) = TestGlobals::from_name(name) else {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: --globals expects 'bun' or 'vitest', received \"{}\"",
                BStr::new(name)
            );
            Global::exit(1);
        };
        ctx.test_options.globals = Some(globals);
    }
    if args.flag(b"--react-compiler") {
        ctx.test_options.react_compiler = Some(Default::default());
    }
    ctx.test_options.update_snapshots = args.flag(b"--update-snapshots");
    ctx.test_options.run_todo = args.flag(b"--todo");
    ctx.test_options.only = args.flag(b"--only");
    ctx.test_options.pass_with_no_tests = args.flag(b"--pass-with-no-tests");
    ctx.test_options.concurrent = args.flag(b"--concurrent");
    ctx.test_options.randomize = args.flag(b"--randomize");
    let no_isolate = args.flag(b"--no-isolate");
    let isolate = args.option(b"--isolate");
    ctx.test_options.isolate = isolate.is_some() && !no_isolate;
    ctx.test_options.isolate_modules = match isolate {
        None | Some(b"" | b"global") => false,
        Some(b"modules") => !no_isolate,
        Some(other) => {
            bun_core::pretty_errorln!(
                "<red>error<r>: --isolate expects \"global\" or \"modules\", received \"{}\"",
                BStr::new(other)
            );
            Global::exit(1);
        }
    };
    ctx.test_options.test_worker = args.flag(b"--test-worker");

    if let Some(parallel_str) = args.option(b"--parallel") {
        let parsed: u32 = if !parallel_str.is_empty() {
            match strings::parse_int::<u32>(parallel_str, 10) {
                Ok(v) => v,
                Err(_) => {
                    bun_core::pretty_errorln!(
                        "<red>error<r>: --parallel expects a positive integer, received \"{}\"",
                        BStr::new(parallel_str)
                    );
                    Global::exit(1);
                }
            }
        } else {
            u32::from(bun_core::get_thread_count().max(1))
        };
        if parsed == 0 {
            bun_core::pretty_errorln!(
                "<red>error<r>: --parallel expects a positive integer, received \"0\""
            );
            Global::exit(1);
        }
        ctx.test_options.parallel = parsed;
        ctx.test_options.isolate = !no_isolate;
    }

    if let Some(delay_str) = args.option(b"--parallel-delay") {
        ctx.test_options.parallel_delay_ms = match strings::parse_int::<u32>(delay_str, 10) {
            Ok(v) => Some(v),
            Err(_) => {
                bun_core::pretty_errorln!(
                    "<red>error<r>: --parallel-delay expects a non-negative integer (milliseconds), received \"{}\"",
                    BStr::new(delay_str)
                );
                Global::exit(1);
            }
        };
    }

    if let Some(seed_str) = args.option(b"--seed") {
        // A --parallel worker always gets --seed, so for a worker it doesn't imply --randomize.
        ctx.test_options.randomize |= !ctx.test_options.test_worker;
        ctx.test_options.seed = match strings::parse_int::<u32>(seed_str, 10) {
            Ok(v) => Some(v),
            Err(_) => {
                bun_core::pretty_errorln!(
                    "<red>error<r>: Invalid --seed: {}. Must be a non-negative integer",
                    BStr::new(seed_str)
                );
                Global::exit(1);
            }
        };
    }
}

/// Exits when a value of `--css-target` is not valid. Those of bunfig.toml are checked when it is read.
pub(crate) fn css_target(values: &[Box<[u8]>]) -> Option<bun_css::Browsers> {
    let mut browsers = None;
    for value in values {
        let browsers: &mut bun_css::Browsers = browsers.get_or_insert_default();
        if let Err(target) = browsers.add_targets(value) {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: Invalid --css-target {}. {}",
                bun_core::fmt::quote(target),
                bun_css::targets::EXPECTED_TARGET
            );
            Global::exit(1);
        }
    }
    browsers
}

/// Cold path: `bun build` option-group parsing — bundler flags, `--app` (Bake),
/// `--compile` / `CompileTarget`, sourcemap / format / minify, Windows executable
/// metadata, etc. Split out of [`parse`] for the same reason as
/// [`parse_test_command_options`].
#[cold]
#[inline(never)]
#[optimize(size)]
fn parse_build_command_options(
    cmd: CommandTag,
    args: &clap::Args<clap::Help>,
    unknown_long_flags: &[clap::UnknownLongFlag<'_>],
    opts: &mut api::TransformOptions,
    ctx: Context<'_>,
    diag: &mut clap::Diagnostic,
) {
    bun_removable_features::removable_definition!(BuildCommand, parse_build_command_options);
    let library = args.flag(b"--library");
    let compiles = args.flag(b"--compile") || cmd == CommandTag::CompileCommand;
    let before = cli::script_or_command::count_before_command(args.positionals());
    ctx.positionals.drain(..before);
    ctx.bundler_options.transform_only = args.flag(b"--no-bundle");
    ctx.bundler_options.check = args.flag(b"--check");
    if library {
        if cmd == CommandTag::CompileCommand {
            Output::err_generic(
                "bun compile builds an executable. To build a package, run bun build --library",
                (),
            );
            Global::exit(1);
        }
        let unsupported = [
            ("--compile", args.flag(b"--compile")),
            ("--aot", args.flag(b"--aot")),
            ("--trim", args.flag(b"--trim")),
            ("--bytecode", args.flag(b"--bytecode")),
            ("--app", args.flag(b"--app")),
            ("--no-bundle", args.flag(b"--no-bundle")),
            ("--development", args.flag(b"--development")),
            ("--react-fast-refresh", args.flag(b"--react-fast-refresh")),
            (
                "--env",
                (args.option(b"--env")).is_some_and(|env| !matches!(env, b"disable" | b"0")),
            ),
        ];
        if let Some((flag, _)) = unsupported.iter().find(|(_, is_set)| *is_set) {
            Output::err_generic("--library cannot be used with {}", format_args!("{}", flag));
            Global::exit(1);
        }
        if let Some(flag) = unknown_long_flags.iter().find(|flag| {
            !flag.is_from_bun_options
                && cli::script_or_command::is_long_flag_about_scripts(flag.name)
        }) {
            Output::err_generic(
                "--library builds one package, so it cannot be used with --{}. To run \"build\" scripts, use bun run",
                (BStr::new(flag.name),),
            );
            Global::exit(1);
        }
        if args.option(b"--outfile").is_some() {
            Output::err_generic(
                "--library writes a folder. Use --outdir instead of --outfile",
                (),
            );
            Global::exit(1);
        }
        if args
            .option(b"--format")
            .is_some_and(|format| format != b"esm" && format != b"cjs")
        {
            Output::err_generic("--library only supports --format=esm and --format=cjs", ());
            Global::exit(1);
        }
        if args
            .option(b"--target")
            .is_some_and(|target| !matches!(target, b"bun" | b"node" | b"browser"))
        {
            Output::err_generic(
                "--library only supports --target=bun, --target=node and --target=browser",
                (),
            );
            Global::exit(1);
        }
        ctx.bundler_options.outdir = cli::compile_command::DEFAULT_LIBRARY_OUTDIR.into();
        ctx.bundler_options.env_behavior = options::EnvBehavior::LoadAllWithoutInlining;
        opts.target = Some(api::Target::Node);
    }
    if cmd == CommandTag::CompileCommand || args.flag(b"--aot") {
        compile_options::reject_unknown_compile_flags(cmd, unknown_long_flags);
    }
    ctx.bundler_options.library = library;
    ctx.bundler_options.dts = library || args.flag(b"--dts");
    ctx.bundler_options.bytecode = args.flag(b"--bytecode");
    if let Some(depth) = args.option(b"--bytecode-depth") {
        ctx.bundler_options.bytecode_depth = match strings::parse_int::<u32>(depth, 10) {
            Ok(v) => v,
            Err(_) => {
                Output::err_generic(
                    "Invalid value for --bytecode-depth: \"{}\". Must be a non-negative integer\n",
                    format_args!("{}", BStr::new(depth)),
                );
                Global::exit(1);
            }
        };
    }

    let production = args.flag(b"--production");
    if args.flag(b"--development") && (production || args.flag(b"--app")) {
        let other = if production { "--production" } else { "--app" };
        Output::err_generic("--development cannot be used with {}", (other,));
        Global::exit(1);
    }

    if args.flag(b"--app") {
        if !FeatureFlags::bake() {
            Output::err_generic(
                "To use the experimental \"--app\" option, upgrade to the canary build of bun via \"bun upgrade --canary\"",
                (),
            );
            Global::crash();
        }

        ctx.bundler_options.bake = true;
        ctx.bundler_options.bake_debug_dump_server =
            FeatureFlags::BAKE_DEBUGGING_FEATURES && args.flag(b"--debug-dump-server-files");
        ctx.bundler_options.bake_debug_disable_minify =
            FeatureFlags::BAKE_DEBUGGING_FEATURES && args.flag(b"--debug-no-minify");
    }

    ctx.bundler_options.optimize_bytecode = !args.flag(b"--no-optimize-bytecode");

    if ctx.bundler_options.bytecode {
        ctx.bundler_options.output_format = options::Format::Cjs;
        ctx.args.target = Some(api::Target::Bun);
    }

    if let Some(public_path) = args.option(b"--public-path") {
        ctx.bundler_options.public_path = public_path.into();
    }

    if let Some(raw) = args.option(b"--tsconfig-raw").filter(|raw| !raw.is_empty()) {
        if args.option(b"--tsconfig-override").is_some() {
            Output::err_generic("Cannot use both --tsconfig-raw and --tsconfig-override", ());
            Global::exit(1);
        }
        opts.tsconfig_raw = Some(raw.into());
    }

    if let Some(banner) = args.option(b"--banner") {
        ctx.bundler_options.banner = banner.into();
    }

    if let Some(footer) = args.option(b"--footer") {
        ctx.bundler_options.footer = footer.into();
    }

    ctx.bundler_options.output.input_sourcemaps = args.flag(b"--input-sourcemaps");
    ctx.bundler_options.output.allow_overwrite = args.flag(b"--allow-overwrite");

    if let Some(value) = args.option(b"--legal-comments") {
        let Some(&mode) = output_options::LEGAL_COMMENTS_MAP.get(value) else {
            Output::err_generic(
                "Invalid value for --legal-comments: \"{}\". Must be one of {}",
                (BStr::new(value), output_options::LEGAL_COMMENTS_VALUES),
            );
            Global::exit(1);
        };
        ctx.bundler_options.output.legal_comments = Some(mode);
    }

    if let Some(value) = args.option(b"--line-limit") {
        let Ok(line_limit) = strings::parse_int::<u32>(value, 10) else {
            Output::err_generic(
                "Invalid value for --line-limit: \"{}\". Must be a non-negative integer",
                (BStr::new(value),),
            );
            Global::exit(1);
        };
        ctx.bundler_options.output.line_limit = line_limit;
    }

    if let Some(value) = args.option(b"--abs-paths") {
        use output_options::AbsPaths;
        let Some(abs_paths) =
            strings::tokenize(value, b",").try_fold(AbsPaths::default(), AbsPaths::with)
        else {
            Output::err_generic(
                "Invalid value for --abs-paths: \"{}\". Must be a comma-separated list of {}",
                (BStr::new(value), AbsPaths::VALUES),
            );
            Global::exit(1);
        };
        ctx.bundler_options.output.abs_paths = abs_paths;
    }

    let minify_flag = args.flag(b"--minify") || production;
    let restructure = args.flag(b"--minify-restructure");
    ctx.bundler_options.minify_restructure = restructure;
    ctx.bundler_options.minify_syntax = minify_flag || restructure || args.flag(b"--minify-syntax");
    ctx.bundler_options.minify_whitespace = minify_flag || args.flag(b"--minify-whitespace");
    ctx.bundler_options.minify_identifiers = minify_flag || args.flag(b"--minify-identifiers");
    ctx.bundler_options.keep_names = args.flag(b"--keep-names");

    ctx.bundler_options.css_chunking = args.flag(b"--css-chunking");
    ctx.bundler_options.css_target = slice_to_owned(args.options(b"--css-target"));

    ctx.bundler_options.tree_shaking = match args.option(b"--tree-shaking") {
        None => options::TreeShaking::WhenBundling,
        Some(b"" | b"true") => options::TreeShaking::Always,
        Some(b"false") => options::TreeShaking::Never,
        Some(value) => {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: Invalid --tree-shaking: \"{}\". Must be \"true\" or \"false\"",
                BStr::new(value)
            );
            Global::crash();
        }
    };

    ctx.bundler_options.drop_labels = (args.options(b"--drop-labels").iter())
        .flat_map(|labels| strings::split(labels, b","))
        .map(Box::from)
        .collect();
    ctx.bundler_options.emit_dce_annotations =
        args.flag(b"--emit-dce-annotations") || !ctx.bundler_options.minify_whitespace;
    ctx.bundler_options.deprecated_namespace_object_setters = args
        .flag(b"--deprecated-namespace-object-setters")
        && !args.flag(b"--no-deprecated-namespace-object-setters");

    if !args.options(b"--external").is_empty() {
        opts.external = slice_to_owned(args.options(b"--external"));
    }

    if args.flag(b"--reject-unresolved") && !args.options(b"--allow-unresolved").is_empty() {
        bun_core::pretty_errorln!(
            "<r><red>error<r>: --reject-unresolved and --allow-unresolved cannot be used together"
        );
        Global::crash();
    } else if args.flag(b"--reject-unresolved") {
        ctx.bundler_options.allow_unresolved = Some(Vec::new());
    } else if !args.options(b"--allow-unresolved").is_empty() {
        let raw = args.options(b"--allow-unresolved");
        let mut allow: Vec<Box<[u8]>> = Vec::with_capacity(raw.len());
        for val in raw {
            // "<empty>" sentinel represents the empty-string pattern (for matching opaque specifiers)
            allow.push(Box::<[u8]>::from(if *val == b"<empty>" {
                b"".as_slice()
            } else {
                *val
            }));
        }
        ctx.bundler_options.allow_unresolved = Some(allow);
    }

    if let Some(packages) = args.option(b"--packages") {
        if packages == b"bundle" {
            opts.packages = Some(api::PackagesMode::Bundle);
        } else if packages == b"external" {
            opts.packages = Some(api::PackagesMode::External);
        } else {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: Invalid --packages: \"{}\". Must be \"bundle\" or \"external\"",
                BStr::new(packages)
            );
            Global::crash();
        }
    }

    if let Some(env) = args.option(b"--env") {
        if let Some(asterisk) = strings::index_of_char(env, b'*') {
            if asterisk == 0 {
                ctx.bundler_options.env_behavior = options::EnvBehavior::LoadAll;
            } else {
                ctx.bundler_options.env_behavior = options::EnvBehavior::Prefix;
                ctx.bundler_options.env_prefix = Box::<[u8]>::from(&env[..asterisk as usize]);
            }
        } else if env == b"inline" || env == b"1" {
            ctx.bundler_options.env_behavior = options::EnvBehavior::LoadAll;
        } else if env == b"disable" || env == b"0" {
            ctx.bundler_options.env_behavior = options::EnvBehavior::LoadAllWithoutInlining;
        } else {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: Expected 'env' to be 'inline', 'disable', or a prefix with a '*' character"
            );
            Global::crash();
        }
    }

    if let Some(target) = args.option(b"--target") {
        'brk: {
            if matches!(cmd, CommandTag::BuildCommand | CommandTag::CompileCommand) {
                if compiles {
                    if target.len() > 4 && strings::has_prefix(target, b"bun-") {
                        ctx.bundler_options.compile_target =
                            cli::Cli::CompileTarget::from(&target[3..]);
                        if !ctx.bundler_options.compile_target.is_supported() {
                            Output::err_generic(
                                "Unsupported compile target: {}\n",
                                format_args!("{}", ctx.bundler_options.compile_target),
                            );
                            Global::exit(1);
                        }
                        opts.target = Some(api::Target::Bun);
                        break 'brk;
                    }
                }
            }

            opts.target = Some(
                opts.target
                    .filter(|_| !library)
                    .unwrap_or_else(|| match target {
                        b"browser" => api::Target::Browser,
                        b"node" => api::Target::Node,
                        b"macro" => {
                            if matches!(cmd, CommandTag::BuildCommand | CommandTag::CompileCommand)
                            {
                                api::Target::BunMacro
                            } else {
                                api::Target::Bun
                            }
                        }
                        b"bun" => api::Target::Bun,
                        _ => cli::invalid_target(diag, target),
                    }),
            );

            if opts.target.unwrap() == api::Target::Bun {
                ctx.debug.run_in_bun = opts.target.unwrap() == api::Target::Bun;
            } else {
                if ctx.bundler_options.bytecode {
                    Output::err_generic(
                        "target must be 'bun' when bytecode is true. Received: {}",
                        format_args!(
                            "{:?}",
                            <bun_ast::Target as bun_options_types::TargetExt>::from_api(
                                opts.target
                            )
                        ),
                    );
                    Global::exit(1);
                }

                if ctx.bundler_options.bake {
                    Output::err_generic(
                        "target must be 'bun' when using --app. Received: {}",
                        format_args!(
                            "{:?}",
                            <bun_ast::Target as bun_options_types::TargetExt>::from_api(
                                opts.target
                            )
                        ),
                    );
                }
            }
        }
    }

    if args.flag(b"--watch") {
        ctx.debug.hot_reload = HotReload::Watch;
        bun_core::set_auto_reload_on_crash(true);

        if args.flag(b"--no-clear-screen") {
            let _ = bun_dotenv::HAS_NO_CLEAR_SCREEN_CLI_FLAG.set(true);
        }
    }

    if compiles {
        ctx.bundler_options.compile = true;
        ctx.bundler_options.inline_entrypoint_import_meta_main = true;
    }

    if let Some(compile_exec_argv) = args.option(b"--compile-exec-argv") {
        if !ctx.bundler_options.compile {
            Output::err_generic("--compile-exec-argv requires --compile", ());
            Global::crash();
        }
        ctx.bundler_options.compile_exec_argv = Some(compile_exec_argv.into());
    }

    for order_files in args.options(b"--bytecode-order") {
        if !compile_options::is_aot_requested(cmd, args)
            && (!ctx.bundler_options.compile || !ctx.bundler_options.bytecode)
        {
            Output::err_generic("--bytecode-order requires --compile --bytecode", ());
            Global::crash();
        }
        ctx.bundler_options.bytecode_order.extend(
            strings::split(order_files, b",")
                .filter(|path| !path.is_empty())
                .map(Box::<[u8]>::from),
        );
    }

    if let Some(jit_policy) = args.option(b"--compile-jit-policy") {
        if !ctx.bundler_options.compile {
            Output::err_generic("--compile-jit-policy requires --compile", ());
            Global::crash();
        }
        match strings::str_utf8(jit_policy).and_then(|s| s.parse::<f32>().ok()) {
            Some(scale) if scale.is_finite() && scale >= 1.0 => {
                ctx.bundler_options.compile_jit_policy = scale;
            }
            _ => {
                Output::err_generic(
                    bun_core::pretty_str!(
                        stderr,
                        "Invalid value for --compile-jit-policy: \"{}\". Must be a number \\>= 1"
                    ),
                    format_args!("{}", BStr::new(jit_policy)),
                );
                Global::exit(1);
            }
        }
    }

    {
        let assets = args.options(b"--asset");
        if !assets.is_empty() {
            if !ctx.bundler_options.compile {
                Output::err_generic("--asset requires --compile", ());
                Global::crash();
            }
            ctx.bundler_options.compile_assets = slice_to_owned(assets);
        }
    }

    // Handle --compile-autoload-dotenv flags
    {
        let has_positive = args.flag(b"--compile-autoload-dotenv");
        let has_negative = args.flag(b"--no-compile-autoload-dotenv");

        if has_positive || has_negative {
            if !ctx.bundler_options.compile {
                Output::err_generic("--compile-autoload-dotenv requires --compile", ());
                Global::crash();
            }
            if has_positive && has_negative {
                Output::err_generic(
                    "Cannot use both --compile-autoload-dotenv and --no-compile-autoload-dotenv",
                    (),
                );
                Global::crash();
            }
            ctx.bundler_options.compile_autoload_dotenv = has_positive;
        }
    }

    // Handle --compile-autoload-bunfig flags
    {
        let has_positive = args.flag(b"--compile-autoload-bunfig");
        let has_negative = args.flag(b"--no-compile-autoload-bunfig");

        if has_positive || has_negative {
            if !ctx.bundler_options.compile {
                Output::err_generic("--compile-autoload-bunfig requires --compile", ());
                Global::crash();
            }
            if has_positive && has_negative {
                Output::err_generic(
                    "Cannot use both --compile-autoload-bunfig and --no-compile-autoload-bunfig",
                    (),
                );
                Global::crash();
            }
            ctx.bundler_options.compile_autoload_bunfig = has_positive;
        }
    }

    // Handle --compile-autoload-tsconfig flags (default: false, tsconfig not loaded at runtime)
    {
        let has_positive = args.flag(b"--compile-autoload-tsconfig");
        let has_negative = args.flag(b"--no-compile-autoload-tsconfig");

        if has_positive || has_negative {
            if !ctx.bundler_options.compile {
                Output::err_generic("--compile-autoload-tsconfig requires --compile", ());
                Global::crash();
            }
            if has_positive && has_negative {
                Output::err_generic(
                    "Cannot use both --compile-autoload-tsconfig and --no-compile-autoload-tsconfig",
                    (),
                );
                Global::crash();
            }
            ctx.bundler_options.compile_autoload_tsconfig = has_positive;
        }
    }

    // Handle --compile-autoload-package-json flags (default: false, package.json not loaded at runtime)
    {
        let has_positive = args.flag(b"--compile-autoload-package-json");
        let has_negative = args.flag(b"--no-compile-autoload-package-json");

        if has_positive || has_negative {
            if !ctx.bundler_options.compile {
                Output::err_generic("--compile-autoload-package-json requires --compile", ());
                Global::crash();
            }
            if has_positive && has_negative {
                Output::err_generic(
                    "Cannot use both --compile-autoload-package-json and --no-compile-autoload-package-json",
                    (),
                );
                Global::crash();
            }
            ctx.bundler_options.compile_autoload_package_json = has_positive;
        }
    }

    if let Some(path) = args.option(b"--compile-executable-path") {
        if !ctx.bundler_options.compile {
            Output::err_generic("--compile-executable-path requires --compile", ());
            Global::crash();
        }
        ctx.bundler_options.compile_executable_path = Some(path.into());
    }

    if args.flag(b"--windows-hide-console") {
        if ctx.bundler_options.compile_target.os != OperatingSystem::Windows {
            Output::err_generic(
                "--windows-hide-console requires a Windows compile target",
                (),
            );
            Global::crash();
        }
        if !ctx.bundler_options.compile {
            Output::err_generic("--windows-hide-console requires --compile", ());
            Global::crash();
        }
        ctx.bundler_options.windows.hide_console = true;
    }
    if let Some(path) = args.option(b"--windows-icon") {
        if !cfg!(windows) {
            Output::err_generic(
                "Using --windows-icon is only available when compiling on Windows",
                (),
            );
            Global::crash();
        }
        if ctx.bundler_options.compile_target.os != OperatingSystem::Windows {
            Output::err_generic("--windows-icon requires a Windows compile target", ());
            Global::crash();
        }
        if !ctx.bundler_options.compile {
            Output::err_generic("--windows-icon requires --compile", ());
            Global::crash();
        }
        ctx.bundler_options.windows.icon = Some(path.into());
    }
    if let Some(title) = args.option(b"--windows-title") {
        if !cfg!(windows) {
            Output::err_generic(
                "Using --windows-title is only available when compiling on Windows",
                (),
            );
            Global::crash();
        }
        if ctx.bundler_options.compile_target.os != OperatingSystem::Windows {
            Output::err_generic("--windows-title requires a Windows compile target", ());
            Global::crash();
        }
        if !ctx.bundler_options.compile {
            Output::err_generic("--windows-title requires --compile", ());
            Global::crash();
        }
        ctx.bundler_options.windows.title = Some(title.into());
    }
    if let Some(publisher) = args.option(b"--windows-publisher") {
        if !cfg!(windows) {
            Output::err_generic(
                "Using --windows-publisher is only available when compiling on Windows",
                (),
            );
            Global::crash();
        }
        if ctx.bundler_options.compile_target.os != OperatingSystem::Windows {
            Output::err_generic("--windows-publisher requires a Windows compile target", ());
            Global::crash();
        }
        if !ctx.bundler_options.compile {
            Output::err_generic("--windows-publisher requires --compile", ());
            Global::crash();
        }
        ctx.bundler_options.windows.publisher = Some(publisher.into());
    }
    if let Some(version) = args.option(b"--windows-version") {
        if !cfg!(windows) {
            Output::err_generic(
                "Using --windows-version is only available when compiling on Windows",
                (),
            );
            Global::crash();
        }
        if ctx.bundler_options.compile_target.os != OperatingSystem::Windows {
            Output::err_generic("--windows-version requires a Windows compile target", ());
            Global::crash();
        }
        if !ctx.bundler_options.compile {
            Output::err_generic("--windows-version requires --compile", ());
            Global::crash();
        }
        ctx.bundler_options.windows.version = Some(version.into());
    }
    if let Some(description) = args.option(b"--windows-description") {
        if !cfg!(windows) {
            Output::err_generic(
                "Using --windows-description is only available when compiling on Windows",
                (),
            );
            Global::crash();
        }
        if ctx.bundler_options.compile_target.os != OperatingSystem::Windows {
            Output::err_generic(
                "--windows-description requires a Windows compile target",
                (),
            );
            Global::crash();
        }
        if !ctx.bundler_options.compile {
            Output::err_generic("--windows-description requires --compile", ());
            Global::crash();
        }
        ctx.bundler_options.windows.description = Some(description.into());
    }
    if let Some(copyright) = args.option(b"--windows-copyright") {
        if !cfg!(windows) {
            Output::err_generic(
                "Using --windows-copyright is only available when compiling on Windows",
                (),
            );
            Global::crash();
        }
        if ctx.bundler_options.compile_target.os != OperatingSystem::Windows {
            Output::err_generic("--windows-copyright requires a Windows compile target", ());
            Global::crash();
        }
        if !ctx.bundler_options.compile {
            Output::err_generic("--windows-copyright requires --compile", ());
            Global::crash();
        }
        ctx.bundler_options.windows.copyright = Some(copyright.into());
    }

    if let Some(outdir) = args.option(b"--outdir") {
        if !outdir.is_empty() {
            ctx.bundler_options.outdir = outdir.into();
        }
    } else if let Some(outfile) = args.option(b"--outfile") {
        if !outfile.is_empty() {
            ctx.bundler_options.outfile = outfile.into();
        }
    }

    if let Some(metafile) = args.option(b"--metafile") {
        // If --metafile is passed without a value, default to "meta.json"
        ctx.bundler_options.metafile = if !metafile.is_empty() {
            Box::<[u8]>::from(metafile)
        } else {
            Box::<[u8]>::from(b"meta.json".as_slice())
        };
    }

    if let Some(metafile_md) = args.option(b"--metafile-md") {
        // If --metafile-md is passed without a value, default to "meta.md"
        ctx.bundler_options.metafile_md = if !metafile_md.is_empty() {
            Box::<[u8]>::from(metafile_md)
        } else {
            Box::<[u8]>::from(b"meta.md".as_slice())
        };
    }

    if let Some(root_dir) = args.option(b"--root") {
        if !root_dir.is_empty() {
            ctx.bundler_options.root_dir = root_dir.into();
        }
    }

    if let Some(format_str) = args.option(b"--format") {
        let Some(format) = options::Format::from_string(format_str) else {
            Output::err_generic(
                "Invalid value for --format: {}. Must be 'esm', 'cjs', or 'iife'.",
                (bun_core::fmt::quote(format_str),),
            );
            Global::crash();
        };

        match format {
            options::Format::InternalBakeDev => {
                bun_core::warn!(
                    "--format={} is for debugging only, and may experience breaking changes at any moment",
                    BStr::new(format_str)
                );
                Output::flush();
            }
            options::Format::Cjs => {
                if ctx.args.target.is_none() {
                    ctx.args.target = Some(api::Target::Node);
                }
            }
            _ => {}
        }

        ctx.bundler_options.output_format = format;
        if ctx.bundler_options.bytecode {
            if format != options::Format::Cjs && format != options::Format::Esm {
                Output::err_generic("format must be 'cjs' or 'esm' when bytecode is true.", ());
                Global::exit(1);
            }
            // ESM bytecode requires --compile because module_info (import/export metadata)
            // is only available in compiled binaries. Without it, JSC must parse the file
            // twice (once for module analysis, once for bytecode), which is a deopt.
            if format == options::Format::Esm && !ctx.bundler_options.compile {
                Output::err_generic(
                    "ESM bytecode requires --compile. Use --format=cjs for bytecode without --compile.",
                    (),
                );
                Global::exit(1);
            }
        }
    }

    if args.flag(b"--splitting") {
        ctx.bundler_options.code_splitting = true;
    }
    if args.flag(b"--no-split-require") {
        ctx.bundler_options.split_require = false;
    }
    if args.flag(b"--no-module-preload") {
        ctx.bundler_options.module_preload = false;
    }

    if let Some(size_str) = args.option(b"--min-chunk-size") {
        let min_chunk_size = match strings::parse_int::<u64>(size_str, 10) {
            Ok(v) => v,
            Err(_) => {
                Output::err_generic(
                    "Invalid value for --min-chunk-size: \"{}\". Must be a non-negative integer\n",
                    format_args!("{}", BStr::new(size_str)),
                );
                Global::exit(1);
            }
        };
        if min_chunk_size > 0 && !ctx.bundler_options.code_splitting {
            Output::err_generic("--min-chunk-size requires --splitting", ());
            Global::crash();
        }
        ctx.bundler_options.min_chunk_size = Some(min_chunk_size);
    }

    for (flag, slot) in [
        (
            b"--entry-naming".as_slice(),
            &mut ctx.bundler_options.entry_naming,
        ),
        (
            b"--chunk-naming".as_slice(),
            &mut ctx.bundler_options.chunk_naming,
        ),
        (
            b"--asset-naming".as_slice(),
            &mut ctx.bundler_options.asset_naming,
        ),
    ] {
        if let Some(value) = args.option(flag) {
            if let Some((pos, tail)) = options::find_unterminated_placeholder(value) {
                Output::err_generic(
                    "{}: unterminated \"{}\" placeholder (missing \"]\") at position {}",
                    (BStr::new(flag), BStr::new(tail), pos),
                );
                Global::exit(1);
            }
            *slot = strings::concat(&[b"./", bun_paths::without_leading_dot_slash(value)]);
        }
    }

    if args.flag(b"--react-fast-refresh") {
        ctx.bundler_options.react_fast_refresh = true;
    }

    if args.flag(b"--react-compiler") {
        ctx.bundler_options.react_compiler = true;
    }

    if matches!(args.option(b"--jsx-runtime"), Some(b"preserve")) {
        let options = &mut ctx.bundler_options;
        options.jsx_preserve = true;
        for (is_set, flag) in [
            (options.compile, "--compile"),
            (options.bytecode, "--bytecode"),
            (options.bake, "--app"),
            (options.react_compiler, "--react-compiler"),
        ] {
            if is_set {
                Output::err_generic("--jsx-runtime=preserve cannot be used with {}", (flag,));
                Global::exit(1);
            }
        }
    }

    if let Some(setting) = args.option(b"--sourcemap") {
        if setting.is_empty() {
            // In the future, Bun is going to make this default to .linked
            opts.source_map = Some(api::SourceMapMode::Linked);
        } else if setting == b"inline" {
            opts.source_map = Some(api::SourceMapMode::Inline);
        } else if setting == b"none" {
            opts.source_map = Some(api::SourceMapMode::None);
        } else if setting == b"external" {
            opts.source_map = Some(api::SourceMapMode::External);
        } else if setting == b"linked" {
            opts.source_map = Some(api::SourceMapMode::Linked);
        } else {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: Invalid --sourcemap: \"{}\". Must be \"none\", \"inline\", \"external\" or \"linked\"",
                BStr::new(setting)
            );
            Global::crash();
        }

        // When using --compile, only `external` sourcemaps work, as the
        // runtime does not look at the source map comment. That override
        // happens in build_command.rs once it's known whether --compile
        // produces an executable or a standalone HTML file (browsers do read
        // the comment, so standalone HTML keeps the user's choice).
    }

    compile_options::parse_build_flags(cmd, args, ctx);
}

#[cold]
fn exit_with_invalid_value(message: &str) -> ! {
    let argv0 = bun_core::argv().get(0).unwrap_or(bun_core::zstr!("bun"));
    bun_core::pretty_errorln!("{}: {}", BStr::new(argv0.as_bytes()), message);
    Output::flush();
    Global::exit(9);
}

fn parse_node_module_flags(args: &clap::Args<clap::Help>, cwd: &[u8]) {
    use bun_core::node_module_flags::*;
    use core::sync::atomic::Ordering::Relaxed;
    EXPOSE_INTERNALS.store(args.flag(b"--expose-internals"), Relaxed);
    HAS_PRELOAD.store(
        !args.options(b"--require").is_empty() || !args.options(b"--import").is_empty(),
        Relaxed,
    );
    PRESERVE_SYMLINKS_MAIN.store(
        args.flag(b"--preserve-symlinks-main")
            || env_var::NODE_PRESERVE_SYMLINKS_MAIN.get().unwrap_or(false),
        Relaxed,
    );
    // Behind the guard below, `process_flag` would make --trim keep NodeOptions for RuntimeTranspiler.
    if bun_core::node_module_flags::pretends_to_be_node() {
        use crate::cli::node_options::{Flag, process_flag};
        let is_on = process_flag("--global-search-paths") == Flag::On;
        bun_core::node_module_flags::GLOBAL_SEARCH_PATHS.store(is_on, Relaxed);
        let is_on = process_flag("--experimental-detect-module") == Flag::On;
        bun_core::node_module_flags::DETECT_MODULE.store(is_on, Relaxed);
    }
    let require_module = match (
        args.flag(b"--require-module") || args.flag(b"--experimental-require-module"),
        args.flag(b"--no-require-module") || args.flag(b"--no-experimental-require-module"),
    ) {
        (false, false) => RequireModule::Default,
        (true, false) => RequireModule::LikeNode,
        (true, true)
            if node_options::process_flag("--require-module") == node_options::Flag::On =>
        {
            RequireModule::LikeNode
        }
        (_, true) => RequireModule::Disabled,
    };
    bun_removable_features::call_removable!(
        RuntimeTranspiler,
        ReturnDefault,
        parse_flags_for_uncompiled_code,
        args,
        cwd,
        require_module
    );
}

#[inline(never)]
fn parse_flags_for_uncompiled_code(
    args: &clap::Args<clap::Help>,
    cwd: &[u8],
    require_module: bun_core::node_module_flags::RequireModule,
) {
    use bun_core::node_module_flags::*;
    use core::sync::atomic::Ordering::Relaxed;

    if let Some(path) = args.option(b"--experimental-package-map") {
        let _ = PACKAGE_MAP.set(bun_paths::Path::resolve(&[cwd, path])[..].into());
    }
    let prints_tla = args.flag(b"--experimental-print-required-tla");
    Bun__Node__PrintRequiredTLA.store(prints_tla, Relaxed);
    if require_module == RequireModule::Disabled {
        RequireModule::Disabled.set();
    } else if prints_tla || require_module == RequireModule::LikeNode {
        RequireModule::LikeNode.set();
    }
    match args.option(b"--trace-require-module") {
        None => {}
        Some(b"all") => Bun__Node__TraceRequireModule.store(1, Relaxed),
        Some(b"no-node-modules") => Bun__Node__TraceRequireModule.store(2, Relaxed),
        Some(_) => exit_with_invalid_value("invalid value for --trace-require-module"),
    }
    match args.option(b"--disable-proto") {
        None => {}
        Some(b"delete") => Bun__Node__DisableProto.store(1, Relaxed),
        Some(b"throw") => Bun__Node__DisableProto.store(2, Relaxed),
        Some(_) => {
            bun_core::pretty_errorln!("invalid mode passed to --disable-proto");
            Output::flush();
            Global::exit(12);
        }
    }
    Bun__Node__ExperimentalShadowRealm.store(args.flag(b"--experimental-shadow-realm"), Relaxed);
    Bun__Node__Jitless.store(args.flag(b"--jitless"), Relaxed);
    FROZEN_INTRINSICS.store(args.flag(b"--frozen-intrinsics"), Relaxed);
    ENTRY_URL.store(args.flag(b"--entry-url"), Relaxed);
    if let Some(input_type) = args.option(b"--input-type") {
        use bun_core::node_module_flags::{InputLanguage, InputSystem};
        let (system, language) = match input_type {
            b"commonjs" => (InputSystem::CommonJs, InputLanguage::JavaScript),
            b"module" => (InputSystem::Esm, InputLanguage::JavaScript),
            b"commonjs-typescript" => (InputSystem::CommonJs, InputLanguage::TypeScript),
            b"module-typescript" => (InputSystem::Esm, InputLanguage::TypeScript),
            _ => exit_with_invalid_value(
                "--input-type must be \"module\",\"commonjs\", \"module-typescript\" or \"commonjs-typescript\"",
            ),
        };
        let _ = INPUT_TYPE.set(InputType { system, language });
    }
}

/// A process that the program starts inherits the variables, but not the pipe.
#[cold]
fn is_parent(pid: u64) -> bool {
    #[cfg(unix)]
    let parent = std::os::unix::process::parent_id();
    #[cfg(windows)]
    let parent = bun_sys::windows::parent_process_id().unwrap_or(0);
    u64::from(parent) == pid
}

#[cold]
fn report_to_watcher() {
    #[cfg(any(target_os = "macos", target_os = "freebsd"))]
    bun_io::parent_death_watchdog::exit_with_parent();
    if let Some(fd) = env_var::BUN_INTERNAL_WATCHER_FD.get()
        && let Ok(fd) = i32::try_from(fd)
    {
        bun_watcher::dependencies::start_reporting(bun_sys::Fd::from_crt(fd));
    }
}
