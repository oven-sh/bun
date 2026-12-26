use bun_core::String as BunString;
use bun_jsc::bindgen::{self, JsHeap, JsLocal, JsScope};
use bun_jsc::virtual_machine::{VirtualMachine, WorkerLimits};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, bun_string_jsc};
use bun_resolve_builtins::Gate;

use crate::cli::node_options::{self, Kind, Options, Source};
use crate::generated_bindgen::node_options_binding::{BuiltinPolicy, OptionAlias, OptionInfo};

fn slices(args: &[Vec<u8>]) -> Vec<&[u8]> {
    args.iter().map(Vec::as_slice).collect()
}

#[optimize(size)]
fn parse_worker_environment(text: &[u8]) -> node_options::Parsed {
    match node_options::split_environment_variable(text) {
        Ok(args) => node_options::parse(&slices(&args), Source::WorkerEnvironment),
        Err(error) => node_options::Parsed {
            error: Some(error.into()),
            ..Default::default()
        },
    }
}

/// `Worker::New` in `src/node_worker.cc`
#[inline(never)]
#[optimize(size)]
pub(crate) fn check_worker_options(
    environment: Option<&[u8]>,
    exec_argv: &[bun_core::SharedString],
) -> Option<Vec<u8>> {
    bun_removable_features::removable_definition!(NodeWorker, check_worker_options);
    let refuse_permission = |parsed: node_options::Parsed| {
        let is_enforced = crate::permission::is_enabled() && !crate::permission::is_audit();
        if parsed.error.is_none() && !is_enforced && Options(&parsed.settings).flag("--permission")
        {
            return node_options::Parsed {
                error: Some(b"--permission has to be given to the process".into()),
                ..parsed
            };
        }
        parsed
    };
    if let Some(error) =
        environment.and_then(|text| refuse_permission(parse_worker_environment(text)).error)
    {
        let prefix = b"Initiated Worker with invalid NODE_OPTIONS env variable: ";
        return Some([&prefix[..], &error].concat());
    }
    let args = super::process::worker_option_args(exec_argv);
    let parsed = refuse_permission(node_options::parse(&slices(&args), Source::WorkerExecArgv));
    let invalid = match parsed.error {
        Some(error) => error,
        None if parsed.unhandled.is_empty() => return None,
        None => parsed.unhandled.join(&b", "[..]),
    };
    Some(
        [
            b"Initiated Worker with invalid execArgv flags: ",
            &invalid[..],
        ]
        .concat(),
    )
}

/// Calls `read` with the options of the thread: a Worker can have its own.
pub(crate) fn with_thread_options<T>(
    vm: &VirtualMachine,
    read: impl FnOnce(Options<'_>) -> T,
) -> T {
    let worker = vm.worker_ref();
    let environment = worker.and_then(|worker| worker.node_options());
    let exec_argv = worker.and_then(|worker| worker.exec_argv());
    with_options_of_worker(environment, exec_argv, read)
}

fn with_options_of_worker<T>(
    environment: Option<&[u8]>,
    exec_argv: Option<&[bun_core::SharedString]>,
    read: impl FnOnce(Options<'_>) -> T,
) -> T {
    if environment.is_none() && exec_argv.is_none() {
        return read(node_options::process());
    }
    let own_environment = environment.map(|text| parse_worker_environment(text).settings);
    let own_exec_argv = exec_argv.map(|exec_argv| {
        let args = super::process::worker_option_args(exec_argv);
        node_options::parse(&slices(&args), Source::WorkerExecArgv).settings
    });
    read(Options(&node_options::worker_settings(
        own_environment,
        own_exec_argv,
    )))
}

#[inline(never)]
#[optimize(size)]
pub(crate) fn apply_worker_builtin_gates(vm: &VirtualMachine) {
    bun_removable_features::removable_definition!(Tools, apply_worker_builtin_gates);
    with_thread_options(vm, |options| {
        Gate::set_for_worker(|gate| match gate {
            Gate::Quic if !node_options::is_node() => true,
            _ => options.flag(gate.option()),
        });
    });
}

#[inline(never)]
#[optimize(size)]
pub(crate) fn worker_limits(
    environment: Option<&[u8]>,
    exec_argv: Option<&[bun_core::SharedString]>,
) -> WorkerLimits {
    bun_removable_features::removable_definition!(Worker, worker_limits);
    with_options_of_worker(environment, exec_argv, |options| WorkerLimits {
        uses_system_ca: (options.has("--use-system-ca")).then(|| options.flag("--use-system-ca")),
        disallows_addons: !options.flag("--addons"),
        freezes_intrinsics: options.flag("--frozen-intrinsics"),
        tls_versions: Some(node_options::tls_versions(
            &|flag| options.flag(flag),
            &|flag| with_options_of_worker(Some(b""), exec_argv, |options| options.flag(flag)),
        )),
    })
}

/// Not from `process.execArgv`: programs change it before they start a child process.
fn thread_tls_versions(heap: &JsHeap<'_>) -> [u16; 2] {
    use bun_core::Global::{Bun__Node__TLSMaxVersion, Bun__Node__TLSMinVersion};
    // SAFETY: only the VM is taken from it.
    let vm = unsafe { heap.global() }.bun_vm();
    vm.worker_tls_versions().unwrap_or_else(|| {
        [&Bun__Node__TLSMinVersion, &Bun__Node__TLSMaxVersion]
            .map(|version| version.load(core::sync::atomic::Ordering::Relaxed))
    })
}

pub(crate) fn default_tls_min_version<'a>(heap: &JsHeap<'a>) -> &'a [u8] {
    match thread_tls_versions(heap)[0] {
        bun_boringssl_sys::TLS1_VERSION => b"TLSv1",
        bun_boringssl_sys::TLS1_1_VERSION => b"TLSv1.1",
        bun_boringssl_sys::TLS1_3_VERSION => b"TLSv1.3",
        _ => b"TLSv1.2",
    }
}

pub(crate) fn default_tls_max_version<'a>(heap: &JsHeap<'a>) -> &'a [u8] {
    match thread_tls_versions(heap)[1] {
        bun_boringssl_sys::TLS1_2_VERSION => b"TLSv1.2",
        _ => b"TLSv1.3",
    }
}

#[optimize(size)]
pub(crate) fn builtin_ids() -> Vec<BunString> {
    (bun_resolve_builtins::node_builtin_ids().map(BunString::from_static_bytes)).collect()
}

#[optimize(size)]
pub(crate) fn builtin_policies() -> impl Iterator<Item = BuiltinPolicy> {
    (bun_resolve_builtins::POLICIES.iter()).map(|&(id, needs_prefix, gate)| BuiltinPolicy {
        id: BunString::static_(id),
        needs_prefix,
        option: BunString::static_(gate.map_or("", Gate::option)),
    })
}

#[unsafe(no_mangle)]
#[inline(never)]
extern "C" fn Bun__Node__hasExperimentalVMModules(global: &JSGlobalObject) -> bool {
    bun_removable_features::removable_definition!(Tools, Bun__Node__hasExperimentalVMModules);
    with_thread_options(global.bun_vm(), |options| {
        options.flag("--experimental-vm-modules")
    })
}

#[unsafe(no_mangle)]
#[inline(never)]
extern "C" fn Bun__Node__hasExperimentalWebWorker(global: &JSGlobalObject) -> bool {
    bun_removable_features::removable_definition!(Tools, Bun__Node__hasExperimentalWebWorker);
    with_thread_options(global.bun_vm(), |options| {
        options.flag("--experimental-web-worker")
    })
}

/// For a Worker that has options of its own: the bits of `WarningOptions` in BunProcess.cpp.
/// Otherwise -1.
#[unsafe(no_mangle)]
extern "C" fn Bun__Node__workerWarningOptions(global: &JSGlobalObject) -> i32 {
    let vm = global.bun_vm();
    let has_own_options = vm
        .worker_ref()
        .is_some_and(|worker| worker.node_options().is_some() || worker.exec_argv().is_some());
    if !has_own_options {
        return -1;
    }
    warning_options_of_worker(vm)
}

#[inline(never)]
#[optimize(size)]
fn warning_options_of_worker(vm: &VirtualMachine) -> i32 {
    bun_removable_features::removable_definition!(Worker, warning_options_of_worker);
    with_thread_options(vm, |options| {
        i32::from(options.flag("--trace-warnings"))
            | i32::from(options.flag("--trace-deprecation")) << 1
            | i32::from(options.flag("--throw-deprecation")) << 2
            | i32::from(!options.flag("--deprecation")) << 3
            | i32::from(options.flag("--pending-deprecation")) << 4
            | i32::from(!options.flag("--warnings")) << 5
    })
}

fn option_value(global: &JSGlobalObject, options: Options<'_>, name: &[u8]) -> JsResult<JSValue> {
    let Some(option) = node_options::find(name) else {
        let positive = name
            .strip_prefix(b"--no-")
            .and_then(|positive| node_options::find(&[b"--", positive].concat()))
            .filter(|option| option.kind == Kind::Boolean);
        return Ok(positive.map_or(JSValue::UNDEFINED, |option| {
            JSValue::js_boolean(!options.flag(option.name))
        }));
    };
    Ok(match option.kind {
        Kind::V8Option if option.name == "--abort-on-uncaught-exception" => {
            JSValue::js_boolean(options.flag(option.name))
        }
        Kind::NoOp | Kind::V8Option => JSValue::UNDEFINED,
        Kind::Boolean => JSValue::js_boolean(options.flag(option.name)),
        Kind::Integer | Kind::UInteger => JSValue::js_number(options.number(option)),
        Kind::String => {
            bun_string_jsc::create_utf8_for_js(global, options.text_or_default(option))?
        }
        Kind::StringList => {
            let list: Vec<BunString> = (options.list(option.name))
                .map(BunString::clone_utf8)
                .collect();
            bun_string_jsc::to_js_array(global, &list)?
        }
        Kind::HostPort => {
            let (host, port) = options.inspect_host_and_port();
            let object = JSValue::create_empty_object_with_null_prototype(global);
            let host = bun_string_jsc::create_utf8_for_js(global, host)?;
            object.put(global, b"host", host);
            object.put(global, b"port", JSValue::js_number(port.into()));
            object
        }
    })
}

pub(crate) fn get_option_value<'a>(
    heap: &JsHeap<'a>,
    name: &[u8],
) -> bindgen::Result<'a, JsLocal<'a>> {
    // SAFETY: only new strings, arrays and plain objects are made, whose properties are defined.
    let global = unsafe { heap.global() };
    let value = with_thread_options(global.bun_vm(), |options| {
        option_value(global, options, name)
    })?;
    Ok(JsLocal::new(heap, value))
}

pub(crate) fn started_as_node() -> bool {
    node_options::is_node()
}

#[optimize(size)]
pub(crate) fn preset_args() -> Vec<BunString> {
    let worker = VirtualMachine::get().worker_ref();
    if let Some(text) = worker.and_then(|worker| worker.node_options()) {
        return node_options::to_args(&parse_worker_environment(text).settings)
            .iter()
            .map(|arg| BunString::clone_utf8(arg))
            .collect();
    }
    (node_options::preset_args().iter())
        .map(|arg| BunString::clone_utf8(arg))
        .collect()
}

pub(crate) fn split_node_options_for_testing(
    cx: &mut JsScope<'_>,
    text: &[u8],
) -> JsResult<Vec<BunString>> {
    let args = node_options::split_environment_variable(text)
        .map_err(|message| cx.global().throw(format_args!("{message}")))?;
    Ok(args.iter().map(|arg| BunString::clone_utf8(arg)).collect())
}

pub(crate) fn is_configured_by_environment() -> bool {
    VirtualMachine::get().standalone_module_graph.is_none()
        && bun_core::env_var::node_trusts_environment()
}

pub(crate) fn trusts_working_directory() -> bool {
    bun_core::env_var::is_trusted()
}

pub(crate) fn can_store_code_on_disk() -> bool {
    bun_core::env_var::can_store_code_on_disk()
}

pub(crate) fn private_temp_folder() -> BunString {
    #[cfg(windows)]
    if bun_resolver::fs::RealFS::is_tmpdir_closed() {
        return BunString::clone_utf8(bun_resolver::fs::RealFS::tmpdir_path());
    }
    BunString::EMPTY
}

pub(crate) fn allows_addons() -> bool {
    VirtualMachine::allow_addons(VirtualMachine::get())
}

pub(crate) fn audits_permissions() -> bool {
    crate::permission::is_audit()
}

#[optimize(size)]
pub(crate) fn option_table() -> impl Iterator<Item = OptionInfo> {
    node_options::all().iter().map(|option| OptionInfo {
        name: BunString::static_(option.name),
        kind: option.kind as i32,
        is_allowed_in_environment: option.is_allowed_in_environment(),
        default_is_true: option.default_is_true(),
    })
}

#[optimize(size)]
pub(crate) fn alias_table() -> impl Iterator<Item = OptionAlias> {
    node_options::aliases()
        .iter()
        .map(|(from, to)| OptionAlias {
            from: BunString::static_(*from),
            to: BunString::clone_utf8(to.join("\n").as_bytes()),
        })
}

/// `buildAllowedFlags` in `lib/internal/process/per_thread.js`
#[optimize(size)]
pub(crate) fn allowed_environment_flags() -> Vec<BunString> {
    #[optimize(size)]
    fn is_accepted(arg: &str) -> bool {
        if !arg.starts_with('-') || arg == "--" {
            return true;
        }
        match node_options::aliases()
            .iter()
            .find(|(from, _)| *from == arg)
        {
            Some((_, to)) => to.iter().filter(|to| **to != arg).all(|to| is_accepted(to)),
            None => (node_options::find(arg.as_bytes()))
                .is_some_and(|option| option.is_allowed_in_environment()),
        }
    }

    let mut flags = Vec::new();
    for option in node_options::all() {
        if let Some(name) = option.name.strip_prefix("--")
            && option.is_allowed_in_environment()
            && (bun_core::Environment::ENABLE_FFI || !name.ends_with("-ffi"))
            // As in a Node built with BoringSSL.
            && !matches!(name, "openssl-legacy-provider" | "openssl-shared-config")
        {
            flags.push(BunString::static_(option.name));
            if option.kind == Kind::Boolean {
                flags.push(BunString::create_format(format_args!("--no-{name}")));
            }
        }
    }
    for (from, to) in node_options::aliases() {
        // `--name=` and `--name <arg>` spell an option that is listed already.
        if !from.ends_with(['=', '>']) && to.iter().all(|to| is_accepted(to)) {
            flags.push(BunString::static_(*from));
        }
    }
    flags
}
