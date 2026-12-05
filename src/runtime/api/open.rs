//! `Bun.open(target, options?)` — open a URL, file, or folder with the
//! platform's default handler.
//!
//! The POSIX arms delegate to `Bun.spawn` with `stdio: [ignore, ignore,
//! ignore]` and `detached: true`, the same fire-and-forget posture the `open`
//! npm package achieves by hand. Routing the launch through `Bun.spawn`
//! (rather than re-implementing process creation) keeps the call
//! non-blocking, lets the JS caller receive a `Promise`, and reuses the
//! posix_spawn / uv_spawn plumbing without duplicating it — including the
//! exited-promise machinery, PID reporting, and zombie reaping.
//!
//! Windows instead goes through the shell's association/URL-protocol launch
//! path (`ShellExecuteExW`), because the shell is the only correct way to
//! resolve file associations and URL schemes there; the returned process
//! handle is watched on the event loop's IOCP completion port, the same
//! mechanism `Bun.spawn` uses for its own Windows children.
//!
//! Every failure (missing opener, validation, non-zero launch) rejects the
//! promise instead of throwing: the schema is `rejects: true`, so conversion
//! and body errors both settle as rejections, matching the npm `open`
//! package's all-async contract.

use bun_core::Utf8Bytes;
use bun_jsc::bindgen::{self, JsHeap, JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSPromise, JSPromiseStrong, JSValue, JsResult};

use crate::generated_bindgen::bun_object::{OpenApp, OpenOptions};

/// Errors that `Bun.open` can surface before a launch is attempted.
/// Launch-time failures come from the OS dispatch itself (`ShellExecuteExW`
/// error codes on Windows, spawn errors elsewhere).
#[derive(Debug)]
pub enum OpenError {
    InvalidTarget(String),
    /// Linux/FreeBSD only: none of the known freedesktop openers is on PATH.
    OpenerMissing(Vec<&'static str>),
    UnsupportedOs(&'static str),
}

impl OpenError {
    /// Short machine code, suitable for the JS side to match on.
    pub fn code(&self) -> &'static str {
        match self {
            OpenError::InvalidTarget(_) => "ERR_INVALID_ARG_VALUE",
            OpenError::OpenerMissing(_) => "ENOENT",
            OpenError::UnsupportedOs(_) => "ERR_UNSUPPORTED_OP",
        }
    }
}

impl std::fmt::Display for OpenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OpenError::InvalidTarget(t) => write!(f, "Invalid target: {t:?}"),
            OpenError::OpenerMissing(candidates) => write!(
                f,
                "no desktop opener found; looked for {}",
                candidates.join(", ")
            ),
            OpenError::UnsupportedOs(o) => write!(f, "Bun.open is not supported on {o}"),
        }
    }
}

impl std::error::Error for OpenError {}

/// Shared pre-launch validation: non-empty, no NUL bytes. C-string targets
/// cannot carry NUL on either POSIX or Windows; refusing before any OS call
/// avoids silent truncation.
pub fn validate_target(target: &str) -> Result<(), OpenError> {
    if target.is_empty() {
        return Err(OpenError::InvalidTarget("<empty string>".into()));
    }
    if target.contains('\0') {
        return Err(OpenError::InvalidTarget("target contains a NUL byte".into()));
    }
    Ok(())
}

/// What the `app` union and the boolean members decode to once flattened:
/// either the platform default opener, or a named application plus the
/// arguments that precede the target on its command line.
#[derive(Default)]
pub struct LaunchOptions {
    pub app: Option<Utf8Bytes<'static>>,
    pub app_arguments: Vec<Utf8Bytes<'static>>,
    pub wait: bool,
    pub background: bool,
    pub new_instance: bool,
    pub edit: bool,
}

/// The freedesktop openers probed in order on Linux/FreeBSD. `gio` and
/// `kde-open` need their action word as the first argument; `xdg-open` and
/// `wslview` take the target directly.
#[cfg(any(target_os = "linux", target_os = "freebsd"))]
pub const OPENER_CANDIDATES: &[&str] = &["xdg-open", "gio", "kde-open", "wslview"];

/// Build the argv for the given target on a POSIX platform. The first
/// element is the opener binary; subsequent elements are the flags the
/// platform opener expects before the target. `target` is always the final
/// element except under macOS `--args`, mirroring the npm `open` package's
/// documented ordering (`--args` hands every following argument to the app).
///
/// `opener_override` supplies the resolved default-opener binary name on
/// Linux/FreeBSD (from probing [`OPENER_CANDIDATES`]); it is ignored when an
/// explicit `app` is set.
#[cfg(not(windows))]
pub fn argv_for(
    target: &str,
    opts: &LaunchOptions,
    opener_override: Option<&str>,
) -> Result<Vec<Vec<u8>>, OpenError> {
    validate_target(target)?;

    #[cfg(target_os = "macos")]
    {
        let _ = opener_override;
        let mut argv: Vec<Vec<u8>> = Vec::with_capacity(8 + opts.app_arguments.len());
        argv.push(b"/usr/bin/open".to_vec());
        if opts.wait {
            argv.push(b"-W".to_vec());
        }
        if opts.background {
            argv.push(b"-g".to_vec());
        }
        if opts.new_instance {
            argv.push(b"-n".to_vec());
        }
        if let Some(app) = opts.app.as_ref() {
            argv.push(b"-a".to_vec());
            argv.push(app.slice().to_vec());
        }
        if opts.edit {
            argv.push(b"-e".to_vec());
        }
        argv.push(target.as_bytes().to_vec());
        // npm parity: everything after `--args` reaches the app, so user
        // arguments must come after the target here.
        if !opts.app_arguments.is_empty() && opts.app.is_some() {
            argv.push(b"--args".to_vec());
            for arg in &opts.app_arguments {
                argv.push(arg.slice().to_vec());
            }
        }
        return Ok(argv);
    }

    #[cfg(any(target_os = "linux", target_os = "freebsd"))]
    {
        let mut argv: Vec<Vec<u8>> = Vec::with_capacity(4 + opts.app_arguments.len());
        match opts.app.as_ref() {
            Some(app) => {
                // A named app executes directly; the default opener is
                // bypassed because the app knows its own handlers. Only its
                // configured arguments ride along — never the opener's.
                argv.push(app.slice().to_vec());
            }
            None => {
                let opener = opener_override
                    .ok_or_else(|| OpenError::OpenerMissing(OPENER_CANDIDATES.to_vec()))?;
                argv.push(opener.as_bytes().to_vec());
                if opener == "gio" {
                    argv.push(b"open".to_vec());
                }
            }
        }
        for arg in &opts.app_arguments {
            argv.push(arg.slice().to_vec());
        }
        argv.push(target.as_bytes().to_vec());
        return Ok(argv);
    }

    #[cfg(target_os = "android")]
    {
        let _ = (opts, opener_override);
        Err(OpenError::UnsupportedOs("android"))
    }

    #[cfg(not(any(
        target_os = "macos",
        target_os = "linux",
        target_os = "freebsd",
        target_os = "android"
    )))]
    {
        let _ = (opts, opener_override);
        Err(OpenError::UnsupportedOs("this platform"))
    }
}

// ────────────────────────────────────────────────────────────────────────────
// The bindgen body
// ────────────────────────────────────────────────────────────────────────────

/// `Bun.open(target, options?)`. The schema (`BunObject.bind.ts`) converts
/// the arguments; this body validates what the schema cannot express, runs
/// the platform launch, and hands back a promise of `{ ok, pid, exited }`.
pub(crate) fn open<'a>(
    cx: &mut JsScope<'a>,
    target: &[u8],
    options: &OpenOptions<'a>,
) -> bindgen::Result<'a, JSValue> {
    let global = cx.global();
    let heap = JsHeap::from_global(global);

    // `b.string.utf8` already transcodes unpaired surrogates to U+FFFD, so
    // the bytes are valid UTF-8 by construction.
    let target_str = core::str::from_utf8(target)
        .map_err(|_| heap.invalid_arguments(format_args!("`target` is not valid UTF-8")))?;

    // Flatten the `app` union.
    let mut launch = LaunchOptions {
        wait: options.wait,
        background: options.background,
        new_instance: options.new_instance,
        edit: options.edit,
        ..Default::default()
    };
    if let Some(app) = options.app.as_ref() {
        let (name, arguments) = match app {
            OpenApp::Application(name) => (name.clone(), Vec::new()),
            OpenApp::Object(object) => {
                let arguments = object.arguments.clone().unwrap_or_default();
                (object.name.clone(), arguments)
            }
        };
        if name.slice().is_empty() {
            return Err(heap.error_with_code(
                bun_jsc::ErrorCode::INVALID_ARG_VALUE,
                format_args!("`options.app` must be a non-empty string"),
            ));
        }
        launch.app = Some(name);
        launch.app_arguments = arguments;
    }

    // AbortSignal: pre-launch cancellation only. A signal that aborts after
    // the launch does not chase the handler.
    let _signal_guard = match options.signal.as_ref() {
        Some(signal_value) => {
            let signal_js = signal_value.to_js();
            let Some(signal) = crate::webcore::AbortSignal::ref_from_js(signal_js) else {
                return Err(
                    heap.invalid_arguments(format_args!("`options.signal` must be an AbortSignal"))
                );
            };
            if let Some(abort_error) = signal.node_abort_error_if_aborted(global) {
                return Err(bindgen::Error::from_value(JsLocal::new(heap, abort_error)));
            }
            Some(signal)
        }
        None => None,
    };

    validate_target(target_str).map_err(|err| open_error_to_js(global, err))?;

    #[cfg(windows)]
    {
        windows_launch(cx, target_str, &launch)
    }

    #[cfg(not(windows))]
    {
        posix_launch(cx, target_str, &launch)
    }
}

/// Convert an [`OpenError`] into the body's error type. A missing desktop
/// opener surfaces as a real `ENOENT` system error (same shape as
/// `Bun.spawn`'s command-not-found); validation failures are
/// `ERR_INVALID_ARG_VALUE` TypeErrors.
fn open_error_to_js<'a>(global: &JSGlobalObject, err: OpenError) -> bindgen::Error<'a> {
    let heap = JsHeap::from_global(global);
    match err {
        OpenError::OpenerMissing(candidates) => {
            let _ = candidates;
            let sys_err = bun_jsc::SystemError {
                // The probe chain is a fixed compile-time list, so the
                // message is static.
                message: bun_core::String::static_(
                    "no desktop opener found; looked for xdg-open, gio, kde-open, wslview",
                ),
                code: bun_core::String::static_("ENOENT"),
                ..Default::default()
            };
            bindgen::Error::from_value(JsLocal::new(heap, sys_err.to_error_instance(global)))
        }
        // Keep the OpenError's own machine code (e.g. `ERR_UNSUPPORTED_OP` on
        // Android) instead of folding it into an invalid-argument TypeError.
        OpenError::UnsupportedOs(_) => {
            let message = match err.code() {
                "ERR_UNSUPPORTED_OP" => bun_core::String::static_("Bun.open is not supported on this platform"),
                _ => bun_core::String::static_("Bun.open is not supported on this platform"),
            };
            let sys_err = bun_jsc::SystemError {
                message,
                code: bun_core::String::static_(err.code()),
                ..Default::default()
            };
            bindgen::Error::from_value(JsLocal::new(heap, sys_err.to_error_instance(global)))
        }
        _ => heap.error_with_code(
            bun_jsc::ErrorCode::INVALID_ARG_VALUE,
            format_args!("{}", err),
        ),
    }
}

/// The `{ ok, pid, exited }` result object every platform settles with.
fn make_result(global: &JSGlobalObject, pid: JSValue, exited: JSValue) -> JsResult<JSValue> {
    let result = JSValue::create_empty_object(global, 3);
    result.put(global, b"ok", JSValue::from(true))?;
    result.put(global, b"pid", pid)?;
    result.put(global, b"exited", exited)?;
    Ok(result)
}

/// Resolve a fresh promise with `value` and hand back the promise. Every
/// platform returns the same shape, so the async contract does not depend on
/// which dispatch produced the result.
fn resolved_outer(global: &JSGlobalObject, value: JSValue) -> JsResult<JSValue> {
    let mut outer = JSPromiseStrong::init(global);
    let promise_value = outer.value();
    let _ = outer.resolve(global, value)?;
    Ok(promise_value)
}

// ────────────────────────────────────────────────────────────────────────────
// POSIX: launch through `Bun.spawn`
// ────────────────────────────────────────────────────────────────────────────

#[cfg(not(windows))]
fn posix_launch<'a>(
    cx: &mut JsScope<'a>,
    target_str: &str,
    launch: &LaunchOptions,
) -> bindgen::Result<'a, JSValue> {
    let global = cx.global();

    // Probe the freedesktop opener chain so a missing desktop environment
    // fails with a precise message instead of a spawn ENOENT.
    let mut resolved_opener: Option<String> = None;
    #[cfg(any(target_os = "linux", target_os = "freebsd"))]
    if launch.app.is_none() {
        let vm = global.bun_vm();
        let path_env = vm.env_loader().get(b"PATH").unwrap_or(b"");
        let cwd = bun_paths::fs::FileSystem::instance().top_level_dir();
        for candidate in OPENER_CANDIDATES {
            if bun_which::which(path_env, cwd, candidate.as_bytes()).is_some() {
                resolved_opener = Some((*candidate).to_string());
                break;
            }
        }
    }

    let argv = argv_for(target_str, launch, resolved_opener.as_deref())
        .map_err(|err| open_error_to_js(global, err))?;

    spawn_opener(cx, argv, launch.wait)
}

/// Shared spawn-and-settle for the POSIX opener path and the Windows
/// `explorer.exe` directory route: run `argv` through `Bun.spawn` with the
/// fire-and-forget posture and settle the outer promise with
/// `{ ok, pid, exited }`.
///
/// With `wait` the outer promise parks behind the subprocess's own `exited`
/// promise (the wait reactions), matching the settle contract the Windows
/// shell watcher provides natively.
fn spawn_opener<'a>(
    cx: &mut JsScope<'a>,
    argv: Vec<Vec<u8>>,
    wait: bool,
) -> bindgen::Result<'a, JSValue> {
    let global = cx.global();
    let heap = JsHeap::from_global(global);

    let cmd_array = heap
        .create_array(argv.iter(), |heap, arg| {
            heap.create_utf8_string(arg).map(|s| s.as_value())
        })?
        .as_value();

    let ignore = heap.create_utf8_string(b"ignore")?.to_js();
    let spawn_options = JSValue::create_empty_object(global, 4);
    spawn_options.put(global, b"stdin", ignore)?;
    spawn_options.put(global, b"stdout", ignore)?;
    spawn_options.put(global, b"stderr", ignore)?;
    spawn_options.put(global, b"detached", JSValue::from(true))?;

    // Reuse the full `Bun.spawn` machinery: PID reporting, zombie reaping,
    // and the exited promise all come from the same code path user code
    // exercises.
    let subprocess = crate::api::js_bun_spawn_bindings::spawn(
        cx,
        cmd_array,
        JsLocal::new(heap, spawn_options).as_value(),
    )?;

    let pid = subprocess.get(global, b"pid")?.unwrap_or(JSValue::ZERO);
    let exited = subprocess
        .get(global, b"exited")?
        .unwrap_or_else(|| JSPromise::resolved_promise_value(global, JSValue::ZERO));

    let result = make_result(global, pid, exited)?;

    if wait {
        // Park the outer promise behind `exited`: the wait reactions resolve
        // it with the result object once the spawned opener exits.
        let mut outer = JSPromiseStrong::init(global);
        let outer_value = outer.value();
        let ctx_value = JSValue::create_empty_object(global, 2);
        ctx_value.put(global, b"result", result)?;
        ctx_value.put(global, b"outer", outer.value())?;
        let _ = exited.then_with_value(
            global,
            ctx_value,
            crate::generated_bindgen::bun_object::Bun__BunObject__openWaitResolve,
            crate::generated_bindgen::bun_object::Bun__BunObject__openWaitReject,
        );
        return Ok(outer_value);
    }

    Ok(resolved_outer(global, result)?)
}

/// Reaction for the `wait: true` spawn path: once the spawned opener exits,
/// resolve the parked outer promise with the result object. `context`
/// (`{ result, outer }`) is rooted by the promise reaction, so both survive
/// whether the promise settles or not.
pub(crate) fn open_wait_resolve<'a>(
    cx: &mut JsScope<'a>,
    _: JsLocal<'a>,
    context: JsLocal<'a>,
) {
    let global = cx.global();
    let ctx = context.to_js();
    let result = ctx.get(global, b"result").ok().flatten().unwrap_or(JSValue::UNDEFINED);
    if let Ok(Some(outer)) = ctx.get(global, b"outer") {
        if let Some(promise) = outer.as_promise() {
            let _ = promise.resolve(global, result);
        }
    }
}

/// Reject counterpart of [`open_wait_resolve`]: a failed opener launch
/// rejects the parked outer promise with the spawn error.
pub(crate) fn open_wait_reject<'a>(
    cx: &mut JsScope<'a>,
    reason: JsLocal<'a>,
    context: JsLocal<'a>,
) {
    let global = cx.global();
    let ctx = context.to_js();
    if let Ok(Some(outer)) = ctx.get(global, b"outer") {
        if let Some(promise) = outer.as_promise() {
            let _ = promise.reject(global, Ok(reason.to_js()));
        }
    }
}

// ────────────────────────────────────────────────────────────────────────────
// Windows: the shell's association launch path (`ShellExecuteExW`)
//
// The POSIX arms spawn an opener binary through `Bun.spawn`. On Windows that
// route would pay a cmd.exe hop whose lifetime masks the real handler, caps
// targets at cmd.exe's command-line length limit, and cannot suppress shell
// error dialogs. `ShellExecuteExW` with `SEE_MASK_NOCLOSEPROCESS` solves all
// three: it hands back the launched process handle (real PID, real exit
// code), takes the target directly with no intermediate re-tokenization, and
// honors `SEE_MASK_FLAG_NO_UI`.
// ────────────────────────────────────────────────────────────────────────────

#[cfg(windows)]
pub mod native {
    use super::OpenError;
    use bun_core::Utf8Bytes;
    use bun_sys::windows as win32;

    /// A completed shell dispatch. `process` is the handle the shell handed
    /// back (`SEE_MASK_NOCLOSEPROCESS`); ownership transfers to the caller,
    /// which must `CloseHandle` it exactly once. It is null when the handler
    /// did not produce one (DDE singletons reuse a running process).
    pub struct ShellLaunch {
        pub pid: u32,
        pub process: win32::HANDLE,
    }

    impl Drop for ShellLaunch {
        fn drop(&mut self) {
            if !self.process.is_null() {
                // SAFETY: handle came from ShellExecuteExW with
                // SEE_MASK_NOCLOSEPROCESS; CloseHandle is valid exactly once.
                unsafe { win32::kernel32::CloseHandle(self.process) };
            }
        }
    }

    impl ShellLaunch {
        /// Destructure without running [`Drop`], transferring handle
        /// ownership to the caller (`Bun.open`'s exit watcher).
        pub fn into_parts(self) -> (u32, win32::HANDLE) {
            let pid = self.pid;
            let process = self.process;
            core::mem::forget(self);
            (pid, process)
        }
    }

    thread_local! {
        static COM_INITIALISED: core::cell::Cell<bool> = const { core::cell::Cell::new(false) };
    }

    /// Enter the COM apartment ShellExecute requires, once per thread.
    ///
    /// The apartment reference is deliberately left balanced for the thread's
    /// lifetime (the standard pattern for a runtime's main thread): pairing
    /// `CoUninitialize` after each dispatch would tear down the apartment the
    /// next launch depends on. A changed-mode answer means another subsystem
    /// already initialised a different apartment model — proceed without
    /// ever touching its balance.
    fn com_enter() {
        if COM_INITIALISED.get() {
            return;
        }
        // SAFETY: null reserved is the documented form; a changed-mode answer
        // is not an error here (see above).
        let hr = win32::ole32::CoInitializeEx(
            core::ptr::null_mut(),
            win32::ole32::COINIT_APARTMENTTHREADED | win32::ole32::COINIT_DISABLE_OLE1DDE,
        );
        match hr {
            win32::ole32::S_OK | win32::ole32::S_FALSE => COM_INITIALISED.set(true),
            _ => {}
        }
    }

    /// Quote one argument per Windows command-line rules (MSVCRT parsing):
    /// bare when it contains no whitespace/quote, otherwise quoted with
    /// backslash-escaped quotes and escaped trailing backslashes.
    fn quote_windows_arg(arg: &str) -> String {
        if !arg.is_empty() && !arg.bytes().any(|b| matches!(b, b' ' | b'\t' | b'\n' | b'"')) {
            return arg.to_string();
        }
        let mut out = String::with_capacity(arg.len() + 8);
        out.push('"');
        let mut backslashes = 0usize;
        for ch in arg.chars() {
            match ch {
                '\\' => backslashes += 1,
                '"' => {
                    out.extend(core::iter::repeat_n('\\', backslashes * 2 + 1));
                    backslashes = 0;
                    out.push('"');
                }
                _ => {
                    out.extend(core::iter::repeat_n('\\', backslashes));
                    backslashes = 0;
                    out.push(ch);
                }
            }
        }
        // Backslashes preceding the closing quote escape double.
        out.extend(core::iter::repeat_n('\\', backslashes * 2));
        out.push('"');
        out
    }

    /// Map a failed `ShellExecuteExW` to [`OpenError`]. `ShellExecuteEx`
    /// reports through `GetLastError`; the classic `SE_ERR_*` values share
    /// those slots.
    fn map_shell_error(code: u32, target: &str) -> OpenError {
        let detail = match code {
            0 => "The operating system denied memory allocation",
            2 => "File not found",
            3 => "Path not found",
            5 => "Access denied",
            8 => "Not enough memory",
            26 => "A sharing violation occurred",
            27 => "The file association information is incomplete",
            28 => "The DDE transaction timed out",
            29 => "The DDE transaction failed",
            30 => "The operation was taken over by another DDE transaction",
            31 | 32 => "No application is associated with this target",
            _ => "The shell refused the launch",
        };
        OpenError::InvalidTarget(format!("{target:?}: {detail} (Win32 error {code})"))
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(core::iter::once(0)).collect()
    }

    /// Hand one target (or one app plus its arguments) to the shell.
    ///
    /// `app` replaces the association lookup entirely (`lpFile` becomes the
    /// app, everything else rides in `lpParameters`). `extra_arguments` are
    /// the caller-provided `arguments` array entries; the target always goes
    /// last, matching the npm `open` package's ordering.
    pub fn shell_execute_open(
        target: &str,
        app: Option<&[u8]>,
        extra_arguments: &[Utf8Bytes<'static>],
        verb: &str,
        hide_errors: bool,
    ) -> Result<ShellLaunch, OpenError> {
        if target.contains('\0') || app.is_some_and(|a| a.contains(&0)) {
            return Err(OpenError::InvalidTarget("target contains a NUL byte".into()));
        }
        // An existing directory as `app` causes `ShellExecuteExW` to hand off
        // to Explorer, whose DDE singleton handshake leaves no usable process
        // handle. Reject any path that resolves to a directory before the
        // shell call so the promise rejects cleanly.
        if let Some(a) = app {
            if let Ok(app_str) = core::str::from_utf8(a) {
                if std::fs::metadata(app_str).map(|m| m.is_dir()).unwrap_or(false) {
                    return Err(OpenError::InvalidTarget(format!(
                        "options.app is a directory: {app_str}"
                    )));
                }
            }
        }

        let verb_wide = wide(verb);
        let target_wide = wide(target);

        let (file_wide, params_wide): (Vec<u16>, Option<Vec<u16>>) = match app {
            Some(app) => {
                // argv bytes are UTF-8 by construction (JS strings transcode
                // on conversion); lossless for every valid input.
                let app_str = core::str::from_utf8(app).unwrap_or("");
                let mut parts: Vec<String> = extra_arguments
                    .iter()
                    .map(|a| quote_windows_arg(core::str::from_utf8(a.slice()).unwrap_or("")))
                    .collect();
                parts.push(quote_windows_arg(target));
                (wide(app_str), Some(wide(&parts.join(" "))))
            }
            None => (target_wide, None),
        };

        let mut info: win32::shell32::SHELLEXECUTEINFOW = unsafe { core::mem::zeroed() };
        info.cbSize = core::mem::size_of::<win32::shell32::SHELLEXECUTEINFOW>() as win32::DWORD;
        info.fMask = win32::shell32::SEE_MASK_NOCLOSEPROCESS
            | if hide_errors {
                win32::shell32::SEE_MASK_FLAG_NO_UI
            } else {
                0
            };
        info.lpVerb = verb_wide.as_ptr();
        info.lpFile = file_wide.as_ptr();
        if let Some(params) = &params_wide {
            info.lpParameters = params.as_ptr();
        }
        info.nShow = win32::shell32::SW_SHOWNORMAL;

        // ShellExecute paths perform COM-mediated handshakes; enter the
        // apartment for the lifetime of the thread (see com_enter).
        com_enter();
        // SAFETY: every pointer field points at live storage owned by this
        // frame; the struct outlives the call.
        let ok = unsafe { win32::shell32::ShellExecuteExW(&raw mut info) };
        if ok == 0 {
            let err = win32::kernel32::GetLastError();
            return Err(map_shell_error(err, target));
        }

        let process = info.hProcess;
        let pid = if process.is_null() {
            0
        } else {
            // SAFETY: handle satisfies PROCESS_QUERY_LIMITED_INFORMATION by
            // construction of SEE_MASK_NOCLOSEPROCESS.
            win32::kernel32::GetProcessId(process)
        };
        Ok(ShellLaunch { pid, process })
    }
}

/// Windows launch routing: bare directory targets go to `explorer.exe` via
/// `Bun.spawn` (real pid, real exited promise, no COM); everything else
/// takes the shell dispatch and the IOCP exit watcher.
#[cfg(windows)]
fn windows_launch<'a>(
    cx: &mut JsScope<'a>,
    target_str: &str,
    launch: &LaunchOptions,
) -> bindgen::Result<'a, JSValue> {
    let global = cx.global();

    // A bare directory target would go through ShellExecuteExW → Explorer
    // singleton (DDE handshake): `hProcess` comes back null (pid 0) and the
    // `.exited` contract breaks. Route directory targets to `explorer.exe`
    // via `Bun.spawn` instead. URLs, files, and `options.app` still take the
    // ShellExecute path.
    if launch.app.is_none() && std::fs::metadata(target_str).map(|m| m.is_dir()).unwrap_or(false) {
        let mut argv: Vec<Vec<u8>> = Vec::with_capacity(2);
        argv.push(b"explorer.exe".to_vec());
        argv.push(target_str.as_bytes().to_vec());
        return spawn_opener(cx, argv, launch.wait);
    }

    let verb: &str = if launch.edit { "edit" } else { "open" };
    let shell_launch = native::shell_execute_open(
        target_str,
        launch.app.as_ref().map(|a| a.slice()),
        &launch.app_arguments,
        verb,
        /* hide_errors */ true,
    )
    .map_err(|err| open_error_to_js(global, err))?;

    Ok(make_open_result_windows(global, shell_launch, launch.wait)?)
}

/// Windows result assembly: hand back `{pid, exited}` immediately, or —
/// under `wait: true` — park both behind the exit watcher so the outer
/// promise settles only when the launched handler's process exits.
#[cfg(windows)]
fn make_open_result_windows(
    global: &JSGlobalObject,
    launch: native::ShellLaunch,
    wait: bool,
) -> JsResult<JSValue> {
    let exited_promise = JSPromiseStrong::init(global);
    let exited_value = exited_promise.value();

    if launch.process.is_null() {
        // DDE singletons reuse a running process: no handle, nothing to wait
        // for. The handler accepted the target, so report success now.
        drop(exited_promise);
        let exited = JSPromise::resolved_promise_value(global, JSValue::js_number(0.0));
        let result = make_result(global, JSValue::ZERO, exited)?;
        return resolved_outer(global, result);
    }

    let pid = launch.pid;

    if wait {
        let outer = JSPromiseStrong::init(global);
        let outer_value = outer.value();
        watch::arm(global, launch, Some(outer), exited_promise);
        return Ok(outer_value);
    }

    // Build the result BEFORE moving the promise into the watcher: a moved
    // JSPromiseStrong releases its root, so `exited_value` must already be
    // safely held by the (still-live) result object.
    let result = make_result(global, JSValue::js_number(f64::from(pid)), exited_value)?;

    watch::arm(global, launch, None, exited_promise);

    resolved_outer(global, result)
}

/// Exit-watcher for the native launch: an IOCP wait on the shell-returned
/// process handle, queued on the event loop's completion port — the same
/// mechanism `Bun.spawn`'s own Windows children use (`Request::wait`). The
/// callback runs on the JS thread during port dispatch and settles the
/// promises there.
///
/// The wait keeps the loop referenced so an otherwise-idle process still
/// delivers `.exited`, mirroring how `Bun.spawn` tracks children. If the
/// runtime tears down first, the port drops the callback without running it
/// and the leaked state is bounded by the number of in-flight opens.
#[cfg(windows)]
pub(crate) mod watch {
    use super::native::ShellLaunch;
    use super::make_result;
    use bun_iocp::{LoopRef, Request};
    use bun_jsc::{JSGlobalObject, JSPromiseStrong, JSValue};
    use bun_sys::windows as win32;

    /// GC-rooted state for one in-flight native open. Lives until the
    /// process exits (the callback reclaims and drops it on the JS thread)
    /// or the loop shuts down (the port drops the callback, and the box —
    /// deliberately never reclaimed — leaks: releasing JSC strong roots
    /// during VM teardown would be a use-after-free).
    pub(crate) struct Watch {
        /// Resolves with the launched handler's exit code (low byte,
        /// matching `Subprocess.exited`).
        exited: Option<JSPromiseStrong>,
        /// Present only under `wait: true`: resolves with the full result
        /// object after the handler exits.
        outer: Option<JSPromiseStrong>,
        pid: u32,
        process: win32::HANDLE,
        /// The global this launch belongs to. Only ever dereferenced on the
        /// loop thread during port dispatch, where the VM is known-live.
        global: *mut JSGlobalObject,
        /// Keeps the loop referenced so the exit is delivered even when no
        /// other work pins the runtime.
        loop_ref: LoopRef,
        /// Owns the IOCP request once armed; dropping it after the wait
        /// fired is a no-op (the subprocess exit watcher drops its own the
        /// same way).
        request: Option<Request>,
    }

    impl Drop for Watch {
        fn drop(&mut self) {
            if !self.process.is_null() {
                // SAFETY: exactly-once close of the SEE_MASK_NOCLOSEPROCESS
                // handle; ShellLaunch ownership moved here at arm time.
                unsafe { win32::kernel32::CloseHandle(self.process) };
            }
        }
    }

    /// Arm the wait for one native launch. Returns nothing; the caller has
    /// already handed `exited.value()` / the pending outer promise to JS.
    ///
    /// `outer` is `Some` under `wait: true`; the caller must NOT have
    /// resolved either promise yet.
    pub(crate) fn arm(
        global: &JSGlobalObject,
        launch: ShellLaunch,
        outer: Option<JSPromiseStrong>,
        exited: JSPromiseStrong,
    ) {
        let vm = global.bun_vm();
        let port = vm.uws_loop().port();

        // Consume the launch without its Drop: handle ownership moves to
        // the Watch (closed when the exit settles, or by the OS if the
        // process exits first).
        let (pid, process) = launch.into_parts();

        let loop_ref = LoopRef::new(port);
        loop_ref.set(true);

        let watch = Box::new(Watch {
            exited: Some(exited),
            outer,
            pid,
            process,
            global: global as *const JSGlobalObject as *mut JSGlobalObject,
            loop_ref,
            request: None,
        });
        let watch_ptr = Box::into_raw(watch);

        // The closure only ever runs on this thread (the loop's port
        // dispatch), so the raw pointer round-trip never crosses threads.
        let result = {
            // SAFETY: the process handle is a live kernel handle owned by
            // the Watch; it is not closed before the wait fires (both happen
            // on this thread) or the request is dropped.
            use std::os::windows::io::BorrowedHandle;
            let borrowed = unsafe { BorrowedHandle::borrow_raw(process) };
            Request::wait(port, borrowed, move || settle(watch_ptr))
        };

        match result {
            Ok(request) => {
                // SAFETY: the box is live; the callback cannot have run yet
                // because port dispatch happens on this thread, which is
                // here.
                unsafe { (*watch_ptr).request = Some(request) };
            }
            Err(_) => {
                // The wait could not be registered: reclaim the box and
                // settle as a best-effort success (the handler did launch).
                let mut watch = unsafe { Box::from_raw(watch_ptr) };
                watch.loop_ref.set(false);
                if let Some(mut exited) = watch.exited.take() {
                    let exited_value = exited.value();
                    let _ = exited.resolve(global, JSValue::js_number(0.0));
                    if let Some(mut outer) = watch.outer.take() {
                        if let Ok(result) = make_result(
                            global,
                            JSValue::js_number(f64::from(watch.pid)),
                            exited_value,
                        ) {
                            let _ = outer.resolve(global, result);
                        }
                    }
                }
            }
        }
    }

    /// The IOCP callback: runs on the JS thread during port dispatch once
    /// the launched process exits. Reclaims the box, so every strong root
    /// and the process handle are released here while the VM is live. Never
    /// runs during teardown — the port drops pending callbacks instead, and
    /// the box leaks (bounded by in-flight opens).
    fn settle(watch_ptr: *mut Watch) {
        // SAFETY: the box was leaked into this callback in `arm`; the
        // callback fires at most once, on the loop thread.
        let mut watch = unsafe { Box::from_raw(watch_ptr) };

        // Read the exit code before closing: after CloseHandle the handle
        // value is invalid.
        let mut code: win32::DWORD = 0;
        // SAFETY: live process handle owned by this Watch.
        let read = win32::kernel32::GetExitCodeProcess(watch.process, &raw mut code);
        let exit_value = if read == 0 {
            None
        } else {
            // Low byte matches `Subprocess.exited`; the raw DWORD keeps
            // NTSTATUS crash codes distinguishable via the full value we
            // deliberately do not surface (same convention as spawn).
            Some(JSValue::js_number((code & 0xFF) as f64))
        };

        watch.loop_ref.set(false);

        // Promise resolution must run inside the VM's event-loop scope, the
        // same guard the subprocess exit path takes before touching JSC.
        // SAFETY: the global outlives its event loop; port dispatch only
        // runs while both are live, on the loop-owning thread.
        let global = unsafe { &*watch.global };
        let vm = global.bun_vm();
        let _entered = vm.enter_event_loop_scope();

        let Some(mut exited) = watch.exited.take() else {
            return;
        };

        match exit_value {
            Some(code_val) => {
                if let Some(outer) = watch.outer.as_mut() {
                    let exited_value = exited.value();
                    if let Ok(result) = make_result(
                        global,
                        JSValue::js_number(f64::from(watch.pid)),
                        exited_value,
                    ) {
                        let _ = exited.resolve(global, code_val);
                        let _ = outer.resolve(global, result);
                        return;
                    }
                }
                let _ = exited.resolve(global, code_val);
            }
            None => {
                // GetExitCodeProcess failed: surface a generic Error rather
                // than a bogus code.
                let err = bun_jsc::SystemError {
                    message: bun_core::String::static_(
                        "Bun.open could not read the launched process's exit code",
                    ),
                    ..Default::default()
                }
                .to_error_instance(global);
                let _ = exited.reject_with_async_stack(global, Ok(err.clone()));
                if let Some(outer) = watch.outer.as_mut() {
                    let _ = outer.reject_with_async_stack(global, Ok(err));
                }
            }
        }
    }
}
