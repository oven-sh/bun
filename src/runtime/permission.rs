//! Node's permission model as scripts see it. The grants are in [`bun_sys::permission`].

use core::cell::Cell;
use std::sync::OnceLock;

use bun_core::String as BunString;
use bun_jsc::bindgen::JsScope;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{ErrorCode, JSGlobalObject, JSValue, JsResult, StringJsc as _, bun_string_jsc};
use bun_sys::permission as grants;
pub(crate) use bun_sys::permission::{Scope, is_audit, is_enabled, is_granted, refuses, resolve};

struct ScopeNames {
    scope: Scope,
    /// As `process.permission.has()` takes it.
    label: &'static str,
    /// `error.permission`
    name: &'static str,
    flag: &'static str,
    channel: &'static str,
}

const fn names(
    scope: Scope,
    label: &'static str,
    name: &'static str,
    flag: &'static str,
    channel: &'static str,
) -> ScopeNames {
    ScopeNames {
        scope,
        label,
        name,
        flag,
        channel,
    }
}

/// In the order of [`Scope`].
#[rustfmt::skip]
static SCOPES: [ScopeNames; 11] = [
    names(Scope::FileSystem, "fs", "FileSystem", "", "fs"),
    names(Scope::FileSystemRead, "fs.read", "FileSystemRead", "--allow-fs-read", "fs"),
    names(Scope::FileSystemWrite, "fs.write", "FileSystemWrite", "--allow-fs-write", "fs"),
    names(Scope::ChildProcess, "child", "ChildProcess", "--allow-child-process", "child"),
    names(Scope::Wasi, "wasi", "WASI", "--allow-wasi", "wasi"),
    names(Scope::WorkerThreads, "worker", "WorkerThreads", "--allow-worker", "worker"),
    names(Scope::Inspector, "inspector", "Inspector", "--allow-inspector", "inspector"),
    names(Scope::Net, "net", "Net", "--allow-net", "net"),
    names(Scope::Addon, "addon", "Addon", "--allow-addons", "addon"),
    names(Scope::Ffi, "ffi", "FFI", "--allow-ffi", "ffi"),
    names(Scope::OpenSslStore, "openssl.store", "OpenSSLStore", "--allow-openssl-store", "openssl-store"),
];

fn scope_of(label: &[u8]) -> Option<Scope> {
    (SCOPES.iter())
        .find(|names| names.label.as_bytes() == label)
        .map(|names| names.scope)
}

/// The part of `Environment::Environment` in `src/env.cc` that applies the flags.
#[inline(never)]
#[optimize(size)]
pub(crate) fn enable(args: &bun_clap::Args<bun_clap::Help>) {
    bun_removable_features::removable_definition!(Tools, enable);
    let options = crate::cli::node_options::process();
    let is_on = |flag: &'static str| {
        args.flag(flag.as_bytes()) && (options.flag(flag) || !options.has(flag))
    };
    let is_audit = is_on("--permission-audit") && !is_on("--permission");
    let mut for_children = match is_audit {
        true => b"--permission-audit".to_vec(),
        false => b"--permission".to_vec(),
    };
    for names in &SCOPES[1..] {
        let flag = names.flag.as_bytes();
        match names.scope {
            Scope::FileSystemRead | Scope::FileSystemWrite => {
                for &path in args.options(flag) {
                    grants::grant_path(names.scope, path);
                    // A child can have another working directory.
                    let path = match path {
                        b"*" | b"" => path.to_vec(),
                        _ => grants::resolve(path),
                    };
                    for_children.extend([b" ", flag, b"=\""].concat());
                    for byte in path {
                        if matches!(byte, b'"' | b'\\') {
                            for_children.push(b'\\');
                        }
                        for_children.push(byte);
                    }
                    for_children.push(b'"');
                }
            }
            scope if is_on(names.flag) => {
                grants::grant(scope);
                for_children.extend([b" ", flag].concat());
            }
            _ => {}
        }
    }
    if args.flag(b"--allow-fs-vfs") {
        for_children.extend(b" --allow-fs-vfs");
    }
    grants::set_flags_for_children(for_children);
    let preloads = [&b"--preload"[..], b"--require", b"--import"];
    let _ = PRELOADS_OF_COMMAND_LINE.set(
        (preloads.into_iter())
            .flat_map(|flag| args.options(flag).iter().copied())
            .collect(),
    );
    grants::enable(is_audit);
}

static PRELOADS_OF_COMMAND_LINE: OnceLock<Vec<&'static [u8]>> = OnceLock::new();

/// Not one of `bunfig.toml`: a script that may write it would choose what the next run may read.
#[optimize(size)]
pub(crate) fn grant_preload(specifier: &[u8], path: &[u8]) {
    if (PRELOADS_OF_COMMAND_LINE.get()).is_some_and(|preloads| preloads.contains(&specifier)) {
        grant_entry_point(path);
    }
}

/// Whether one of the `--allow-*` flags was given.
#[optimize(size)]
pub(crate) fn has_grant_flag(args: &bun_clap::Args<bun_clap::Help>) -> bool {
    args.flag(b"--allow-fs-vfs")
        || SCOPES[1..].iter().any(|names| match names.scope {
            Scope::FileSystemRead | Scope::FileSystemWrite => {
                !args.options(names.flag.as_bytes()).is_empty()
            }
            _ => args.flag(names.flag.as_bytes()),
        })
}

/// For a word of `BUN_OPTIONS` or `--compile-exec-argv`, without its leading dashes.
pub(crate) fn is_flag_among_quotes(word: &[u8]) -> bool {
    let mut names = word
        .split(|byte| byte.is_ascii_whitespace() || matches!(byte, b'"' | b'\''))
        .filter(|name| !name.is_empty());
    match (names.next(), names.next()) {
        (Some(first), Some(second)) => {
            first == b"permission"
                || (second == b"--permission" && !bun_core::strings::contains_char(first, b'='))
        }
        _ => false,
    }
}

#[optimize(size)]
pub(crate) fn refuse_flag_among_quotes<'a>(mut words: impl Iterator<Item = &'a [u8]>) {
    if words.any(is_flag_among_quotes) {
        bun_core::Output::err_generic("--permission can't be quoted or precede a quoted word", ());
        bun_core::Global::exit(1);
    }
}

/// It is readable without a flag.
#[optimize(size)]
pub(crate) fn grant_entry_point(path: &[u8]) {
    grants::grant_path(Scope::FileSystemRead, path);
}

unsafe extern "C" {
    safe fn Bun__Permission__publish(
        global: &JSGlobalObject,
        channel: JSValue,
        permission: JSValue,
        resource: JSValue,
        is_drop: bool,
    );
}

fn publish(global: &JSGlobalObject, scope: Scope, resource: &[u8], is_drop: bool) -> JsResult<()> {
    thread_local! {
        static IS_PUBLISHING: Cell<bool> = const { Cell::new(false) };
    }
    if IS_PUBLISHING.replace(true) {
        return Ok(());
    }
    scopeguard::defer! { IS_PUBLISHING.set(false); }
    let names = &SCOPES[scope as usize];
    let channel = BunString::static_(names.channel).into_js(global)?;
    let permission = BunString::static_(names.name).into_js(global)?;
    let resource = bun_string_jsc::create_utf8_for_js(global, resource)?;
    bun_jsc::from_js_host_call_generic(global, || {
        Bun__Permission__publish(global, channel, permission, resource, is_drop)
    })
}

#[optimize(size)]
fn error_with(
    global: &JSGlobalObject,
    message: core::fmt::Arguments<'_>,
    permission: &'static str,
    resource: &[u8],
) -> JsResult<JSValue> {
    let error = ErrorCode::ERR_ACCESS_DENIED.fmt(global, message);
    let permission = BunString::static_(permission).into_js(global)?;
    error.put(global, b"permission", permission);
    let resource = bun_string_jsc::create_utf8_for_js(global, resource)?;
    error.put(global, b"resource", resource);
    Ok(error)
}

/// An access that is not granted. It owns the name of the resource: reporting it runs JavaScript.
pub(crate) struct Denial {
    scope: Scope,
    resource: Vec<u8>,
    wording: Wording,
}

enum Wording {
    /// `permission::CreateAccessDeniedError`
    Native,
    /// `new ERR_ACCESS_DENIED("Access to this API has been restricted", permission, resource)`
    Library,
    /// `new ERR_ACCESS_DENIED(message)`
    Message(&'static str),
    /// The same, for what no flag allows.
    Disabled(&'static str),
}

impl Denial {
    /// `None` if the access is granted.
    #[inline]
    pub(crate) fn of(scope: Scope, resource: &[u8]) -> Option<Denial> {
        Self::of_named(scope, resource, resource)
    }

    /// `name` is how the error spells the resource.
    pub(crate) fn of_named(scope: Scope, resource: &[u8], name: &[u8]) -> Option<Denial> {
        (!grants::is_granted(scope, resource)).then(|| Denial {
            scope,
            resource: name.to_vec(),
            wording: Wording::Native,
        })
    }

    /// For where Node asks after `ToNamespacedPath`.
    pub(crate) fn of_path(scope: Scope, path: &[u8]) -> Option<Denial> {
        Self::of(scope, path).map(|denial| Denial {
            resource: grants::namespaced(path),
            ..denial
        })
    }

    pub(crate) fn disabled(message: &'static str) -> Denial {
        Denial {
            scope: Scope::FileSystem,
            resource: Vec::new(),
            wording: Wording::Disabled(message),
        }
    }

    pub(crate) fn worded_by_library(self) -> Denial {
        Denial {
            wording: Wording::Library,
            ..self
        }
    }

    pub(crate) fn with_message(self, message: &'static str) -> Denial {
        Denial {
            wording: Wording::Message(message),
            ..self
        }
    }

    pub(crate) fn stops_the_call(&self) -> bool {
        !is_audit() || matches!(self.wording, Wording::Disabled(_))
    }

    /// Tells the diagnostics channel. Returns the error, or `None` where the call goes ahead.
    #[inline(never)]
    pub(crate) fn report(&self, global: &JSGlobalObject) -> JsResult<Option<JSValue>> {
        bun_removable_features::removable_definition!(Tools, Self::report);
        if !matches!(self.wording, Wording::Disabled(_)) {
            publish(global, self.scope, &self.resource, false)?;
        }
        if !self.stops_the_call() {
            return Ok(None);
        }
        let ScopeNames { name, flag, .. } = SCOPES[self.scope as usize];
        let restricted = "Access to this API has been restricted";
        Ok(Some(match self.wording {
            Wording::Native if flag.is_empty() => {
                error_with(global, format_args!("{restricted}. "), name, &self.resource)?
            }
            Wording::Library => {
                error_with(global, format_args!("{restricted}"), name, &self.resource)?
            }
            Wording::Native => error_with(
                global,
                format_args!("{restricted}. Use {flag} to manage permissions."),
                name,
                &self.resource,
            )?,
            Wording::Message(message) | Wording::Disabled(message) => {
                error_with(global, format_args!("{message}"), "", b"")?
            }
        }))
    }

    pub(crate) fn throw(&self, global: &JSGlobalObject) -> JsResult<()> {
        match self.report(global)? {
            Some(error) => Err(global.throw_value(error)),
            None => Ok(()),
        }
    }
}

/// `THROW_IF_INSUFFICIENT_PERMISSIONS`. It can run JavaScript and still return `Ok`.
#[inline]
pub(crate) fn check(global: &JSGlobalObject, scope: Scope, resource: &[u8]) -> JsResult<()> {
    #[cold]
    fn slow(global: &JSGlobalObject, scope: Scope, resource: &[u8]) -> JsResult<()> {
        Denial::of(scope, resource).map_or(Ok(()), |denial| denial.throw(global))
    }
    if is_enabled() {
        return slow(global, scope, resource);
    }
    Ok(())
}

/// For a binding whose JavaScript caller has asked, and `--permission-audit` reported, already.
#[inline]
pub(crate) fn check_again(global: &JSGlobalObject, scope: Scope, resource: &[u8]) -> JsResult<()> {
    if refuses(scope, resource) {
        return check(global, scope, resource);
    }
    Ok(())
}

/// The error of [`check`] as a value.
#[inline]
pub(crate) fn denied_error(
    global: &JSGlobalObject,
    scope: Scope,
    resource: &[u8],
) -> JsResult<Option<JSValue>> {
    if !is_enabled() {
        return Ok(None);
    }
    Denial::of(scope, resource).map_or(Ok(None), |denial| denial.report(global))
}

/// For an API that walks directories or follows paths it finds on its way.
pub(crate) fn check_whole_file_system(global: &JSGlobalObject) -> JsResult<()> {
    check(global, Scope::FileSystemRead, b"")?;
    check(global, Scope::FileSystemWrite, b"")
}

#[inline]
pub(crate) fn check_path(
    global: &JSGlobalObject,
    scope: Scope,
    path: &crate::node::PathLike<'_>,
) -> JsResult<()> {
    if !is_enabled() {
        return Ok(());
    }
    Denial::of_named(scope, path.slice(), path.as_written())
        .map_or(Ok(()), |denial| denial.throw(global))
}

/// For an API that reads what is below `directory` by its descriptor. Returns the path to open.
#[cold]
pub(crate) fn check_tree(global: &JSGlobalObject, directory: &[u8]) -> JsResult<Vec<u8>> {
    let resolved = resolve(directory);
    if !grants::is_tree_readable(&resolved)
        && let Some(denial) = Denial::of_named(Scope::FileSystemRead, b"", directory)
    {
        denial.throw(global)?;
    }
    Ok(resolved)
}

/// `fd` is a socket to adopt. The standard streams and the pipes to a child process are the program's own.
pub(crate) fn check_socket(global: &JSGlobalObject, fd: Option<bun_sys::Fd>) -> JsResult<()> {
    if fd.is_some_and(|fd| fd.stdio_tag().is_some() || is_granted(Scope::ChildProcess, b"")) {
        return Ok(());
    }
    check(global, Scope::Net, b"")
}

/// `--inspect*` without `--allow-inspector`.
#[cold]
#[inline(never)]
pub(crate) fn refuse_debugger(vm: &VirtualMachine) {
    bun_removable_features::removable_definition!(Tools, refuse_debugger);
    if !(vm.debugger.get()).is_some_and(|debugger| debugger.set_breakpoint_on_first_line) {
        return;
    }
    let global = vm.global();
    if let Err(err) = check(global, Scope::Inspector, b"PauseOnNextJavascriptStatement") {
        vm.run_error_handler(global.take_exception(err), None);
        bun_core::Global::exit(1);
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Permission__isEnabled() -> bool {
    is_enabled()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Permission__refusesFileSystem() -> bool {
    refuses(Scope::FileSystem, b"")
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Permission__pin(path: &BunString) -> BunString {
    grants::pin(path.to_utf8().slice()).map_or(BunString::DEAD, |it| BunString::clone_utf8(&it))
}

/// Throws unless the access goes ahead. `scope` is a `Bun::Permission::Scope`.
#[unsafe(no_mangle)]
extern "C" fn Bun__Permission__check(global: &JSGlobalObject, scope: u8, resource: &BunString) {
    let resource = resource.to_utf8();
    let _ = check(global, SCOPES[usize::from(scope)].scope, resource.slice());
}

// ─── internal/process/permission ─────────────────────────────────────────────

#[expect(
    clippy::needless_pass_by_value,
    reason = "the generated binding passes it"
)]
pub(crate) fn has(cx: &mut JsScope<'_>, scope: &[u8], reference: Vec<u8>) -> JsResult<bool> {
    let Some(scope) = scope_of(scope) else {
        return Ok(false);
    };
    let Some(denial) = Denial::of(scope, &reference) else {
        return Ok(true);
    };
    publish(cx.global(), scope, &denial.resource, false)?;
    Ok(false)
}

#[expect(
    clippy::needless_pass_by_value,
    reason = "the generated binding passes it"
)]
pub(crate) fn drop(cx: &mut JsScope<'_>, scope: &[u8], reference: Vec<u8>) -> JsResult<()> {
    let Some(scope) = scope_of(scope) else {
        return Ok(());
    };
    grants::revoke(scope, &reference);
    publish(cx.global(), scope, &reference, true)
}

pub(crate) fn access_error(
    cx: &mut JsScope<'_>,
    scope: &[u8],
    resource: &[u8],
) -> JsResult<JSValue> {
    let scope = scope_of(scope).unwrap_or(Scope::FileSystem);
    Ok(denied_error(cx.global(), scope, resource)?.unwrap_or(JSValue::UNDEFINED))
}
