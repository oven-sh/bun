//! Process information and control APIs (`globalThis.process` / `node:process`)

use bun_core::EncodedSlice;
use bun_core::env_var;
use bun_core::{self, Environment, Global};
use bun_jsc::{EncodedSliceJsc as _, JSGlobalObject, JSValue, JsResult};

// Both materialize the array on first access through `Bun__Process__createArgv`
// / `createExecArgv` below, which return zero with the exception pending.
unsafe extern "C" {
    safe fn Bun__Process__getArgv(global: &JSGlobalObject) -> JSValue;
    safe fn Bun__Process__getExecArgv(global: &JSGlobalObject) -> JSValue;
}

// ───────────────────────────── argv0 / execPath ─────────────────────────────

// `&JSGlobalObject` is ABI-identical to `*const JSGlobalObject` (non-null) in
// `extern "C"`; the C++ caller guarantees a live pointer, so the reference
// param discharges the non-null obligation at the type level.
#[unsafe(export_name = "Bun__Process__createArgv0")]
extern "C" fn create_argv0(global_object: &JSGlobalObject) -> JSValue {
    let argv0 = bun_core::argv()
        .get(0)
        .map(|z| z.as_bytes())
        .unwrap_or(b"bun");
    EncodedSlice::from_bytes(argv0).to_js(global_object)
}

#[unsafe(export_name = "Bun__Process__getExecPath")]
extern "C" fn get_exec_path(global_object: &JSGlobalObject) -> JSValue {
    use bun_resolver::compiled_program::{FILE_IN_PLACE_OF_EXECUTABLE, ProgramFileStart};
    if let Some(file) = FILE_IN_PLACE_OF_EXECUTABLE.get()
        && file.start == ProgramFileStart::ByLauncher
    {
        return EncodedSlice::from_bytes(file.path.as_bytes()).to_js(global_object);
    }
    let Ok(out) = bun_core::self_exe_path() else {
        // if for any reason we are unable to get the executable path, we just return argv[0]
        return create_argv0(global_object);
    };
    EncodedSlice::from_bytes(out.as_bytes()).to_js(global_object)
}

/// A copy of an entry of a worker's `argv` or `execArgv`, which can become an atom.
pub(crate) fn worker_option_string(imp: &bun_core::SharedString) -> bun_core::String {
    if imp.length() == 0 {
        bun_core::String::EMPTY
    } else if imp.is_8bit() {
        bun_core::String::clone_latin1(imp.latin1_slice())
    } else {
        bun_core::String::clone_utf16(imp.utf16_slice())
    }
}

// ───────────────────────────── argv (C++ accessor wrappers) ─────────────────

/// `process.stdout._handle.setBlocking(blocking)`. Like libuv's `uv_stream_set_blocking`, returns 0 or a negative errno.
pub(crate) fn set_stdio_blocking(fd: i32, blocking: bool) -> i32 {
    match bun_sys::update_nonblocking(bun_sys::Fd::from_crt(fd), !blocking) {
        Ok(()) => 0,
        Err(err) => -i32::from(err.errno),
    }
}

#[cfg(unix)]
fn write_to_pipe_without_waiting(fd: bun_sys::Fd, bytes: &[u8]) -> bun_sys::Result<usize> {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    if let Some(written) = bun_sys::write_nowait(fd, bytes)? {
        return Ok(written);
    }
    match bun_core::is_writable(fd) {
        // A pipe that is writable has room for this much.
        bun_core::Pollable::Ready | bun_core::Pollable::Hup => {
            bun_sys::write(fd, &bytes[..bytes.len().min(libc::PIPE_BUF)])
        }
        bun_core::Pollable::NotReady => Ok(0),
    }
}

/// How many bytes the pipe or the socket took, whatever its `O_NONBLOCK`, or a negative errno.
///
/// SAFETY: `bytes` is valid for reads of `len` bytes and is not mutated during the call.
#[cfg(unix)]
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Process__writeToStdioWithoutWaiting(
    fd: i32,
    is_socket: bool,
    bytes: *const u8,
    len: usize,
) -> isize {
    // SAFETY: fn contract.
    let bytes = unsafe { bun_core::ffi::slice(bytes, len) };
    let fd = bun_sys::Fd::from_crt(fd);
    let result = match is_socket {
        true => bun_sys::send_non_block(fd, bytes),
        false => write_to_pipe_without_waiting(fd, bytes),
    };
    match result {
        Ok(written) => written.cast_signed(),
        // What XNU's send() says where write() says EPIPE.
        Err(err) if err.get_errno() == bun_sys::E::ENOTCONN => -(bun_sys::E::EPIPE as isize),
        Err(err) => -(err.errno as isize),
    }
}

pub(crate) fn get_argv(global: &JSGlobalObject) -> JsResult<JSValue> {
    bun_jsc::call_zero_is_throw(global, || Bun__Process__getArgv(global))
}

pub(crate) fn get_exec_argv(global: &JSGlobalObject) -> JsResult<JSValue> {
    bun_jsc::call_zero_is_throw(global, || Bun__Process__getExecArgv(global))
}

// ───────────────────────────── exit ─────────────────────────────

// @190n: this may need to be noreturn
#[unsafe(export_name = "Bun__Process__exit")]
pub(crate) extern "C" fn exit(global_object: &JSGlobalObject, code: u8) {
    let vm = global_object.bun_vm();
    vm.set_exit_code_unless_another_thread_exits(code);
    if vm.is_js_thread() {
        vm.exit_from_js_thread();
    } else if let Some(worker) = vm.worker_ref() {
        vm.kill_children_whose_abort_is_due();
        // @190n: we may need to use requestTerminate or throwTerminationException
        // instead to terminate the worker sooner
        worker.exit();
    } else {
        // A watch-reload kill-signal handler may call process.exit; node restarts the child
        // regardless. `process.exit()` must never return control to JS, so replace the process
        // here instead of unwinding — the 'exit' event has already been dispatched by the caller.
        if bun_jsc::posix_signal_handle::is_emitting_watch_kill_signal() {
            bun_removable_features::removable_body!(HotReload, Abort, {
                let should_clear_terminal = !vm.env_loader().has_set_no_clear_terminal_on_reload(
                    !bun_core::Output::enable_ansi_colors_stdout(),
                );
                bun_jsc::node_compile_cache::persist_now();
                bun_core::Output::flush();
                bun_core::reload_process(should_clear_terminal, bun_core::OnReloadFailure::Exit);
            });
        }
        vm.exit_handler.requested.set(true);
        vm.on_exit();
        vm.global_exit();
    }
}

// ───────────────────────────── misc exports ─────────────────────────────

#[unsafe(no_mangle)]
extern "C" fn Bun__NODE_NO_WARNINGS() -> bool {
    env_var::NODE_NO_WARNINGS.get() == Some(b"1")
}

#[cfg(windows)]
#[unsafe(no_mangle)]
extern "C" fn Bun__getUmask() -> u32 {
    bun_sys::windows::current_umask()
}

#[cfg(windows)]
#[unsafe(no_mangle)]
extern "C" fn Bun__setUmask(mask: u32) -> u32 {
    bun_sys::umask(mask)
}

#[cfg(windows)]
#[unsafe(no_mangle)]
extern "C" fn Bun__isatty(fd: i32) -> bool {
    bun_sys::isatty(bun_sys::Fd::from_crt(fd))
}

/// `--redirect-warnings=<path>` value; `Dead` when unset.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__Node__getRedirectWarnings() -> bun_core::String {
    match crate::cli::Bun__Node__RedirectWarnings.get() {
        Some(path) => bun_core::String::clone_utf8(path),
        None => bun_core::String::DEAD,
    }
}

/// Appends the bytes to the file at `path`, which it creates where there is none, as `fs.appendFileSync` does.
/// False where a step fails.
// HOST_EXPORT(Bun__Node__appendToFile, c)
pub(crate) fn append_to_file(path: &[u8], bytes: &[u8]) -> bool {
    use bun_sys::{File, O};
    match File::openat(
        bun_sys::Fd::cwd(),
        path,
        O::APPEND | O::WRONLY | O::CREAT,
        0o666,
    ) {
        Ok(file) => file.write_all(bytes).is_ok(),
        Err(_) => false,
    }
}

// HOST_EXPORT(Bun__Node__getDisabledWarnings, c)
pub(crate) fn disabled_warnings(global: &JSGlobalObject) -> JsResult<JSValue> {
    let Some(disabled) = crate::cli::Bun__Node__DisabledWarnings.get() else {
        return Ok(JSValue::UNDEFINED);
    };
    JSValue::create_array_from_iter(global, disabled.iter(), |entry| {
        bun_jsc::bun_string_jsc::create_utf8_for_js(global, entry)
    })
}

const VERSION_Z: &str = const_format::concatcp!("v", Global::package_json_version, "\0");
const VERSION_WITH_SHA_Z: &str =
    const_format::concatcp!("v", Global::package_json_version_with_sha, "\0");
const VERSION_SHA_Z: &str = const_format::concatcp!(Environment::GIT_SHA, "\0");

// Each is a `const char*` to C++: a reference to an array is one pointer wide.
#[unsafe(no_mangle)]
static Bun__version: &[u8; VERSION_Z.len()] = VERSION_Z.as_bytes().as_array().unwrap();
#[unsafe(no_mangle)]
static Bun__version_with_sha: &[u8; VERSION_WITH_SHA_Z.len()] =
    VERSION_WITH_SHA_Z.as_bytes().as_array().unwrap();
#[unsafe(no_mangle)]
static Bun__version_sha: &[u8; VERSION_SHA_Z.len()] = VERSION_SHA_Z.as_bytes().as_array().unwrap();

mod _impl {
    use bun_core::env_var;
    use bun_core::{EncodedSlice, String as BunString, strings};
    use bun_jsc::bun_string_jsc;
    use bun_jsc::{
        EncodedSliceJsc as _, JSGlobalObject, JSValue, JsResult, StringJsc, SysErrorJsc, WebWorker,
    };
    use bun_ptr::OptionCellExt as _;

    // ───────────────────────────── title ─────────────────────────────

    #[cfg(not(windows))]
    #[unsafe(export_name = "Bun__Process__getTitle")]
    extern "C" fn get_title(_global: *const JSGlobalObject) -> BunString {
        let guard = crate::cli::Bun__Node__ProcessTitle.lock();
        // Node's default process.title is argv[0] as invoked
        // (uv_setup_args/uv_get_process_title semantics), not a fixed name.
        let argv = bun_core::argv();
        BunString::clone_utf8(
            guard
                .as_deref()
                .or_else(|| argv.get(0).map(|z| z.as_bytes()))
                .unwrap_or(b"bun"),
        )
    }

    /// Without `--title` or an assignment, the first read caches the console title.
    #[cfg(windows)]
    #[unsafe(export_name = "Bun__Process__getTitle")]
    extern "C" fn get_title(_global: *const JSGlobalObject) -> BunString {
        const DEFAULT_TITLE: &[u8] = b"bun";
        let mut title = crate::cli::Bun__Node__ProcessTitle.lock();
        if title.is_none()
            && let Ok(console_title) = bun_sys::windows::console_title::get()
        {
            let console_title = console_title.filter(|bytes| !bytes.is_empty());
            *title = Some(console_title.as_deref().unwrap_or(DEFAULT_TITLE).into());
        }
        BunString::clone_utf8(title.as_deref().unwrap_or(DEFAULT_TITLE))
    }

    // TODO: https://github.com/nodejs/node/blob/master/deps/uv/src/unix/darwin-proctitle.c
    #[unsafe(export_name = "Bun__Process__setTitle")]
    extern "C" fn set_title(_global_object: *const JSGlobalObject, newvalue: &BunString) {
        // `to_owned_slice` is infallible (Vec<u8>).
        let new_title: Box<[u8]> = newvalue.to_owned_slice().into_boxed_slice();

        let mut title = crate::cli::Bun__Node__ProcessTitle.lock();

        // Fails if the process has no console.
        #[cfg(windows)]
        let _ = bun_sys::windows::console_title::set(&new_title);

        // Assigning into the `Option<Box<[u8]>>` static drops the previous box.
        *title = Some(new_title);
    }

    // ───────────────────────────── execArgv ─────────────────────────────

    // The C++ caller
    // (headers.h) declares `EncodedJSValue Bun__Process__createExecArgv(JSGlobalObject*)`,
    // not a `JSHostFunctionType`.
    #[unsafe(no_mangle)]
    extern "C" fn Bun__Process__createExecArgv(global_object: &JSGlobalObject) -> JSValue {
        bun_jsc::to_js_host_fn_result(global_object, create_exec_argv(global_object))
    }

    fn create_exec_argv(global_object: &JSGlobalObject) -> JsResult<JSValue> {
        // SAFETY: `bun_vm()` returns the live per-thread VM for this global.
        let vm = global_object.bun_vm();

        if let Some(worker) = vm.worker_ref() {
            // was explicitly overridden for the worker?
            if let Some(exec_argv) = worker.exec_argv() {
                let array =
                    JSValue::create_array_from_iter(global_object, exec_argv.iter(), |wtf| {
                        super::worker_option_string(wtf).into_js(global_object)
                    })?;
                // `=strict` is the process's and no Worker runs without it, so a Worker reads it
                // here whatever `execArgv` it was given (which cannot contain it: the Worker
                // constructor throws). Node.js's flag is not added: in Node.js a Worker's
                // `process.execArgv` is what it was given. Nor is it added in a build that has
                // the level as a constant: there nobody gave the flag, and a list that names it
                // cannot be handed on to another Worker.
                if !bun_core::CODE_GENERATION_FROM_STRINGS_DISALLOWED_BY_BUILD
                    && bun_core::code_generation_from_strings_by_flags()
                        == bun_core::CodeGenerationFromStrings::Strict
                {
                    array.push(
                        global_object,
                        BunString::static_("--disallow-code-generation-from-strings=strict")
                            .into_js(global_object)?,
                    )?;
                }
                return Ok(array);
            }
        }

        // For compiled/standalone executables, execArgv should contain compile_exec_argv and BUN_OPTIONS.
        // Use append_options_env for BUN_OPTIONS to correctly handle quoted values.
        if let Some(graph) = vm
            .standalone_module_graph
            .filter(|_| !crate::cli::run_compiled::runs_compiled_code())
        {
            let compile_exec_argv = graph.compile_exec_argv;
            let bun_options_argc = bun_core::bun_options_argc();
            if !compile_exec_argv.is_empty() || bun_options_argc > 0 {
                let mut args = Vec::<BunString>::new();

                // Process BUN_OPTIONS first using append_options_env for proper quote handling.
                // append_options_env inserts starting at index 1, so we need a placeholder.
                if bun_options_argc > 0 {
                    if let Some(opts) = env_var::BUN_OPTIONS.get() {
                        args.push(BunString::EMPTY); // placeholder for insert-at-1
                        bun_core::append_options_env::<BunString>(opts, &mut args);
                        let _ = args.remove(0); // remove placeholder
                    }
                }

                if !compile_exec_argv.is_empty() {
                    for token in strings::tokenize_any(compile_exec_argv, b" \t\n\r") {
                        args.push(BunString::clone_utf8(token));
                    }
                }

                return bun_string_jsc::to_js_array(global_object, &args);
            }
            return JSValue::create_empty_array(global_object, 0);
        }

        let argv = bun_core::argv();
        let mut args = Vec::<BunString>::with_capacity(argv.len().saturating_sub(1));

        let mut seen_run = false;
        let mut prev: Option<&[u8]> = None;

        // we re-parse the process argv to extract execArgv, since this is a very uncommon operation
        // it isn't worth doing this as a part of the CLI
        let mut iter = argv.iter();
        let _ = iter.next(); // skip argv[0]
        while let Some(arg) = iter.next() {
            // emulate `defer prev = arg` by setting at end of each iteration body
            let arg: &[u8] = arg;

            // These describe this process's entry point. `fork()` would run its child as a cron job.
            let flag = strings::split(arg, b"=").next().unwrap_or(arg);
            if matches!(flag, b"--cron-title" | b"--cron-period")
                && !prev.is_some_and(|it| MAP.contains(it))
            {
                if flag.len() == arg.len() {
                    let _ = iter.next();
                }
                prev = None;
                continue;
            }

            if arg.first() == Some(&b'-') {
                // `child_process.fork` passes these on as arguments. There this flag counts, so it has to have counted here.
                if arg != b"--runExternalCode"
                    || crate::cli::check_command::command_runs_external_code()
                {
                    args.push(if arg.starts_with(b"--aot-graph-fd=") {
                        BunString::static_("--debug-aot")
                    } else if arg.starts_with(b"--aot-checked=") {
                        BunString::static_("--aot")
                    } else {
                        BunString::clone_utf8(arg)
                    });
                }
                let is_value = prev.is_some_and(|flag| MAP.contains(flag));
                prev = (!is_value).then_some(arg);
                continue;
            }

            // A set of execArgv args consume an extra argument, so we do not want to
            // confuse these with script names.
            // Build the set lazily at runtime from the `AUTO_PARAMS` table:
            // `--long` / `-s` for every param with a value.
            static MAP: std::sync::LazyLock<bun_collections::StringSet> =
                std::sync::LazyLock::new(|| {
                    let mut set = bun_collections::StringSet::new();
                    for param in crate::cli::arguments::AUTO_PARAMS.iter() {
                        // An optional value is only ever written `--name=value`.
                        if param.takes_value != bun_clap::Values::None
                            && param.takes_value != bun_clap::Values::OneOptional
                            && param.takes_value != bun_clap::Values::ManyOptional
                        {
                            if let Some(name) = param.names.long {
                                let mut k = Vec::with_capacity(2 + name.len());
                                k.extend_from_slice(b"--");
                                k.extend_from_slice(name);
                                set.insert(&k);
                            }
                            if let Some(name) = param.names.short {
                                set.insert(&[b'-', name]);
                            }
                        }
                    }
                    // Node's whole-token aliases are not params, so they never
                    // land above; an alias takes a value iff its target does.
                    for (from, to) in crate::cli::arguments::NODE_SHORT_ALIASES {
                        if set.contains(to) {
                            set.insert(from);
                        }
                    }
                    set
                });

            if let Some(p) = prev {
                if MAP.contains(p) {
                    args.push(BunString::clone_utf8(arg));
                    prev = Some(arg);
                    continue;
                }
            }

            if !seen_run && arg == b"run" {
                seen_run = true;
                prev = Some(arg);
                continue;
            }

            // we hit the script name
            break;
        }

        bun_string_jsc::to_js_array(global_object, &args)
    }

    // ───────────────────────────── argv ─────────────────────────────

    #[unsafe(export_name = "Bun__Process__createArgv")]
    extern "C" fn create_argv(global_object: &JSGlobalObject) -> JSValue {
        // SAFETY: `bun_vm()` returns the live per-thread VM for this global.
        let vm = global_object.bun_vm();

        let worker: Option<&WebWorker> = vm.worker_ref();

        let args_count: usize = match worker {
            Some(w) => w.argv().len(),
            None => vm.argv.len(),
        };

        // argv omits "bun" because it could be "bun run" or "bun" and it's kind of ambiguous
        // argv also omits the script name
        let mut args_list: Vec<BunString> = Vec::with_capacity(args_count + 2);

        if vm.standalone_module_graph.is_some() && !bun_jsc::compiled_program::runs_in_place() {
            // Don't break user's code because they did process.argv.slice(2)
            // Even if they didn't type "bun", we still want to add it as argv[0]
            args_list.push(BunString::static_("bun"));
        } else {
            let exe_path = bun_core::self_exe_path().ok();
            args_list.push(match exe_path {
                Some(str_) => BunString::clone_utf8(str_.as_bytes()),
                None => BunString::static_("bun"),
            });
        }

        const EVAL_SUFFIX: &[u8] = bun_paths::path_literal!("/[eval]").as_bytes();
        const STDIN_SUFFIX: &[u8] = bun_paths::path_literal!("/[stdin]").as_bytes();
        if let Some(main) = vm.main()
            && !strings::ends_with(main, EVAL_SUFFIX)
            && !strings::ends_with(main, STDIN_SUFFIX)
        {
            if worker.is_some_and(|w| w.eval_mode()) {
                args_list.push(BunString::static_("[worker eval]"));
            } else {
                args_list.push(BunString::clone_utf8(main));
            }
        }

        if let Some(worker) = worker {
            args_list.extend(worker.argv().iter().map(super::worker_option_string));
        } else {
            for arg in vm.argv {
                // https://github.com/yargs/yargs/blob/adb0d11e02c613af3d9427b3028cc192703a3869/lib/utils/process-argv.ts#L1
                args_list.push(BunString::clone_utf8(arg));
            }
        }

        let array = bun_string_jsc::to_js_array(global_object, &args_list);
        bun_jsc::HostReturn::or_pending_exception(array)
    }

    // ───────────────────────────── eval ─────────────────────────────

    #[unsafe(export_name = "Bun__Process__getEval")]
    extern "C" fn get_eval(global_object: &JSGlobalObject) -> JSValue {
        // SAFETY: `bun_vm()` returns the live per-thread VM for this global.
        let vm = global_object.bun_vm();
        // `--interactive` boots the bootstrap through `eval_source`, so read
        // the user's real `-e` bytes from `interactive_eval_script` instead
        // (`undefined` when empty, matching `node -i` without `-e`).
        if let Some(script) = vm.module_loader.interactive_eval_script.get() {
            if script.is_empty() {
                return JSValue::UNDEFINED;
            }
            return EncodedSlice::from_bytes(script).to_js(global_object);
        }
        if let Some(source) = vm.module_loader.eval_source.get() {
            return EncodedSlice::from_bytes(source.contents()).to_js(global_object);
        }
        JSValue::UNDEFINED
    }

    // ───────────────────────────── cwd ─────────────────────────────

    // C++ (headers.h) declares
    // `EncodedJSValue Bun__Process__getCwd(JSGlobalObject*)`, not a `JSHostFunctionType`.
    #[unsafe(no_mangle)]
    extern "C" fn Bun__Process__getCwd(global_object: &JSGlobalObject) -> JSValue {
        bun_jsc::to_js_host_fn_result(global_object, get_cwd(global_object))
    }

    /// The executable spells its folders with `/`. A program gets them as it gets `__dirname`.
    fn directory_in_executable_to_js(
        global_object: &JSGlobalObject,
        directory: &[u8],
    ) -> JsResult<JSValue> {
        bun_string_jsc::create_utf8_for_js(global_object, &bun_paths::to_native(directory))
    }

    fn get_cwd(global_object: &JSGlobalObject) -> JsResult<JSValue> {
        if let Some(directory) = bun_core::working_directory_in_executable() {
            return directory_in_executable_to_js(global_object, directory);
        }
        // Real syscall (not the resolver's cached top_level_dir): Node's
        // process.cwd() calls uv_cwd() so a deleted cwd must surface here.
        let mut buf = bun_paths::path_buffer_pool::get();
        match bun_sys::getcwd(&mut buf[..]) {
            bun_sys::Result::Ok(len) => {
                bun_string_jsc::create_utf8_for_js(global_object, &buf[..len])
            }
            bun_sys::Result::Err(e) => {
                // Node's UVException from `Cwd` (node_process_methods.cc):
                // "CODE: process.cwd failed with error <uv_strerror>[, hint], uv_cwd"
                let (code, label) = e.uv_code_label().unwrap_or(("UNKNOWN", "unknown error"));
                let hint = if e.get_errno() == bun_sys::E::ENOENT {
                    ", the current working directory was likely removed \
                     without changing the working directory"
                } else {
                    ""
                };
                let message =
                    format!("{code}: process.cwd failed with error {label}{hint}, uv_cwd");
                let err = bun_jsc::SystemError {
                    errno: core::ffi::c_int::from(e.errno).wrapping_neg(),
                    code: BunString::static_(code),
                    message: BunString::clone_utf8(message.as_bytes()),
                    syscall: BunString::static_("uv_cwd"),
                    ..Default::default()
                };
                Err(global_object.throw_value(err.to_error_instance(global_object)))
            }
        }
    }

    // C++ (headers.h) declares
    // `EncodedJSValue Bun__Process__setCwd(JSGlobalObject*, const EncodedSlice*)`. Hand-roll
    // the shim; the second arg is a `const EncodedSlice*`, not a CallFrame.
    #[unsafe(no_mangle)]
    extern "C" fn Bun__Process__setCwd(
        global_object: &JSGlobalObject,
        to: &EncodedSlice,
    ) -> JSValue {
        bun_jsc::to_js_host_fn_result(global_object, set_cwd(global_object, to))
    }

    enum ChdirTarget<'a> {
        InExecutable(Result<&'static [u8], bun_sys::E>),
        OnDisk(&'a bun_core::ZStr),
    }

    /// Resolves `to` against the working directory when that is a folder of the executable, which the system cannot do.
    fn resolve_chdir_target<'a>(
        to: &'a bun_core::ZStr,
        path: &'a mut bun_paths::Path,
    ) -> ChdirTarget<'a> {
        let Some(graph) = bun_standalone_graph::Graph::get_ref() else {
            return ChdirTarget::OnDisk(to);
        };
        let current = bun_core::working_directory_in_executable();
        if !bun_paths::is_absolute(to.as_bytes()) && current.is_none() {
            return ChdirTarget::OnDisk(to);
        }
        path.resolve_in_place(&[current.unwrap_or(b"/"), to.as_bytes()]);
        path.copy_trailing_sep_from(to);
        if path.len() >= bun_paths::MAX_PATH_BYTES {
            return ChdirTarget::InExecutable(Err(bun_sys::E::ENAMETOOLONG));
        }
        if bun_standalone_graph::is_bun_standalone_file_path(path.as_bytes()) {
            return ChdirTarget::InExecutable(graph.dir_key(path.as_bytes()));
        }
        // `process.chdir(__dirname)` where the folder of the build is not on this machine: the executable holds what lay there.
        if let Ok(directory) = graph.dir_key(path.as_bytes())
            && bun_standalone_graph::is_bun_standalone_file_path(directory)
        {
            return ChdirTarget::InExecutable(Ok(directory));
        }
        ChdirTarget::OnDisk(if current.is_some() { path } else { to })
    }

    fn set_cwd(global_object: &JSGlobalObject, to: &EncodedSlice) -> JsResult<JSValue> {
        if to.is_empty() {
            return Err(global_object
                .throw_invalid_arguments(format_args!("Expected path to be a non-empty string")));
        }
        let vm = global_object.bun_vm();

        let mut buf = bun_paths::path_buffer_pool::get();
        let Ok(slice) = to.slice_z_buf(&mut buf) else {
            return Err(global_object.throw(format_args!("Invalid path")));
        };

        // path=cwd, dest=target so the
        // resulting Node SystemError carries `path: cwd`, `dest: target` and the
        // `chdir '<cwd>' -> '<target>'` message format (test-process-chdir-errormessage).
        let prev_cwd: Box<[u8]> = Box::from(
            bun_core::working_directory_in_executable().unwrap_or_else(|| vm.top_level_dir()),
        );
        let mut resolved = bun_paths::Path::new();
        let on_disk = match resolve_chdir_target(slice, &mut resolved) {
            ChdirTarget::OnDisk(path) => path,
            ChdirTarget::InExecutable(Ok(directory)) => {
                bun_core::set_working_directory_in_executable(Some(directory));
                return directory_in_executable_to_js(global_object, directory);
            }
            ChdirTarget::InExecutable(Err(errno)) => {
                let e = bun_sys::Error::from_code(errno, bun_sys::Tag::chdir)
                    .with_path_dest(&prev_cwd, slice.as_bytes());
                return Err(global_object.throw_value(e.to_js(global_object)));
            }
        };
        match vm.set_process_cwd(on_disk) {
            bun_sys::Result::Ok(()) => {
                bun_core::set_working_directory_in_executable(None);
                let saved_cwd = &vm.test_isolation_state.saved_cwd;
                if vm.test_isolation_enabled.get() && saved_cwd.is_none() {
                    saved_cwd.set(Some(prev_cwd));
                }
                bun_string_jsc::create_utf8_for_js(
                    global_object,
                    bun_paths::without_trailing_sep(vm.top_level_dir()),
                )
            }
            bun_sys::Result::Err(e) => {
                let e = e.with_path_dest(&prev_cwd, slice.as_bytes());
                Err(global_object.throw_value(e.to_js(global_object)))
            }
        }
    }

    // ───────────────────────────── Windows env var ─────────────────────────────

    // TODO: switch this to a WTF::String-backed type when one is added
    #[cfg(windows)]
    #[unsafe(export_name = "Bun__Process__editWindowsEnvVar")]
    extern "C" fn bun_process_edit_windows_env_var(k: &BunString, v: &BunString) {
        use bun_core::WStr;
        const _: () = assert!(cfg!(windows));
        if k.tag() == bun_core::Tag::Empty {
            return;
        }
        // `String::{is_8bit,latin1,utf16,length}` dispatch to the WTF impl when
        // `tag == WTFStringImpl` (guaranteed here: C++ caller passes WTF-backed
        // strings and we've already returned on `Empty`).
        let mut buf1: Vec<u16> = vec![0u16; k.utf16_byte_length() + 1];
        let mut buf2: Vec<u16> = vec![0u16; v.utf16_byte_length() + 1];
        let len1: usize = if k.is_8bit() {
            strings::copy_latin1_into_utf16(&mut buf1, k.latin1()).written
        } else {
            buf1[0..k.length()].copy_from_slice(k.utf16());
            k.length()
        };
        buf1[len1] = 0;

        let str2: Option<&WStr> = if v.tag() != bun_core::Tag::Dead {
            Some('str_: {
                if v.tag() == bun_core::Tag::Empty {
                    break 'str_ WStr::EMPTY;
                }
                let len2: usize = if v.is_8bit() {
                    strings::copy_latin1_into_utf16(&mut buf2, v.latin1()).written
                } else {
                    buf2[0..v.length()].copy_from_slice(v.utf16());
                    v.length()
                };
                buf2[len2] = 0;
                WStr::from_buf(&buf2, len2)
            })
        } else {
            None
        };
        let _ = bun_sys::windows::SetEnvironmentVariableW(WStr::from_buf(&buf1, len1), str2);
    }
} // mod _impl
