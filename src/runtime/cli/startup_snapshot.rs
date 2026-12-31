//! `--build-snapshot`, `--build-snapshot-config` and `--snapshot-blob`: the file around the heap.
//! The heap is written and read by `src/jsc/bindings/StartupSnapshot*.cpp`.
//! <https://github.com/nodejs/node/blob/v26.12.1/src/node_snapshotable.cc>

use core::sync::atomic::{AtomicBool, Ordering};

use bstr::BStr;
use bun_ast::E::JsonValue;
use bun_core::ffi::FfiSlice;
use bun_core::{Global, Output, env_var, strings};
use bun_jsc::JSGlobalObject;
use bun_jsc::virtual_machine::{NodeMain, VirtualMachine};
use bun_options_types::context::ContextData;
use bun_removable_features::removable_definition;
use bun_sys::{Fd, File};

use super::node_options;
use crate::jsc_hooks::timer_all;
use crate::timer;

const MAGIC: [u8; 8] = *b"\x19\xda\x43\x01bun\x01";
const HAS_MAIN_FUNCTION: u8 = 1;
/// `ExitCode::kStartupSnapshotFailure`
const SNAPSHOT_FAILURE_EXIT_CODE: u32 = 14;

static WITHOUT_CODE_CACHE: AtomicBool = AtomicBool::new(false);

unsafe extern "C" {
    safe fn Bun__StartupSnapshot__willBuild();
    /// False if one threw, and the rest are still to run.
    safe fn Bun__StartupSnapshot__runSerializeCallbacks(global: &JSGlobalObject) -> bool;
    fn Bun__StartupSnapshot__setHeap(bytes: *const u8, length: usize, logs_code_cache: bool);
    #[expect(improper_ctypes, reason = "C++ only passes `out` back to `append`")]
    safe fn Bun__StartupSnapshot__write(
        global: &JSGlobalObject,
        with_code_cache: bool,
        has_main_function: &mut bool,
        out: &mut Vec<u8>,
        append: extern "C" fn(&mut Vec<u8>, FfiSlice<'_>),
    ) -> bool;
    safe fn Bun__StartupSnapshot__builtinsStamp() -> u32;
}

fn fail(code: u32, message: core::fmt::Arguments<'_>) -> ! {
    Output::print_errorln(message);
    Output::flush();
    Global::exit(code)
}

fn error_code_and_reason(error: &bun_sys::Error) -> (&'static str, &'static str) {
    error
        .uv_code_label()
        .unwrap_or(("UNKNOWN", "unknown error"))
}

/// What a blob has to have been built with, and how a difference is called.
fn build_identity() -> [(&'static str, Vec<u8>); 5] {
    let to_bytes = |it: &str| it.as_bytes().to_vec();
    let stamp = Bun__StartupSnapshot__builtinsStamp();
    let version = format!(
        "{} ({stamp:08x})",
        Global::package_json_version_with_revision
    );
    let mode = if node_options::is_node() {
        "node"
    } else {
        "bun"
    };
    [
        (
            "Node.js version",
            to_bytes(bun_core::Environment::REPORTED_NODEJS_VERSION),
        ),
        ("Bun version", version.into_bytes()),
        ("architecture", to_bytes(Global::arch_name)),
        ("platform", to_bytes(Global::os_name)),
        ("command", to_bytes(mode)),
    ]
}

struct Cursor(&'static [u8]);

impl Cursor {
    fn take(&mut self, count: usize) -> &'static [u8] {
        let Some((taken, rest)) = self.0.split_at_checked(count) else {
            fail(
                SNAPSHOT_FAILURE_EXIT_CODE,
                format_args!("The startup snapshot is truncated."),
            );
        };
        self.0 = rest;
        taken
    }

    fn u64(&mut self) -> u64 {
        let mut bytes = [0; 8];
        bytes.copy_from_slice(self.take(8));
        u64::from_le_bytes(bytes)
    }
}

/// The flags and the heap.
fn read_blob(path: &[u8]) -> (u8, &'static [u8]) {
    let Ok(contents) = File::read_from(Fd::cwd(), path) else {
        fail(
            SNAPSHOT_FAILURE_EXIT_CODE,
            format_args!("Cannot open {}", BStr::new(path)),
        );
    };
    let contents: &'static [u8] = contents.leak();
    let Some(rest) = contents.strip_prefix(&MAGIC) else {
        fail(
            SNAPSHOT_FAILURE_EXIT_CODE,
            format_args!("The startup snapshot is not a Node.js snapshot blob."),
        );
    };
    let mut cursor = Cursor(rest);
    for (name, current) in build_identity() {
        let length = usize::from(cursor.take(1)[0]);
        let built_with = cursor.take(length);
        if built_with != current {
            fail(
                SNAPSHOT_FAILURE_EXIT_CODE,
                format_args!(
                    "Failed to load the startup snapshot because it was built with {name} {} and the current {name} is {}.",
                    BStr::new(built_with),
                    BStr::new(&current),
                ),
            );
        }
    }
    let length = cursor.u64();
    let checksum = cursor.u64();
    let body = cursor.take(usize::try_from(length).unwrap_or(usize::MAX));
    if !cursor.0.is_empty() || bun_highway::xxhash3_64(0, body) != checksum {
        fail(
            SNAPSHOT_FAILURE_EXIT_CODE,
            format_args!("The startup snapshot is corrupted."),
        );
    }
    let mut cursor = Cursor(body);
    let flags = cursor.take(1)[0];
    let first_timer_id = cursor.u64();
    if !(1..1 << 53).contains(&first_timer_id) {
        fail(
            SNAPSHOT_FAILURE_EXIT_CODE,
            format_args!("The startup snapshot is corrupted."),
        );
    }
    timer::FIRST_ID.set(first_timer_id);
    (flags, cursor.0)
}

/// The builder script and `withoutCodeCache`.
fn read_configuration(path: &[u8]) -> (Box<[u8]>, bool) {
    let display_path = BStr::new(path);
    let contents = match File::read_from(Fd::cwd(), path) {
        Ok(contents) => contents,
        Err(error) => fail(
            1,
            format_args!(
                "Cannot read snapshot configuration from {display_path}: {}",
                error_code_and_reason(&error).1
            ),
        ),
    };
    bun_ast::initialize_store();
    let source = bun_ast::Source::init_path_string(path, &contents[..]);
    let log = bun_ast::Log::init();
    let parsed = bun_parsers::json::ParsedJson::parse_npm_manifest(&source, &log);
    let root = parsed
        .as_ref()
        .ok()
        .and_then(|parsed| match &parsed.root.data {
            bun_ast::ExprData::EObjectJSON(root) => Some(root),
            _ => None,
        });
    let Some(root) = root else {
        fail(1, format_args!("Cannot parse JSON from {display_path}"));
    };
    let without_code_cache = match root.get().get(b"withoutCodeCache") {
        None => false,
        Some(JsonValue::Boolean(value)) => *value,
        Some(_) => fail(
            1,
            format_args!("\"withoutCodeCache\" field of {display_path} is not a boolean"),
        ),
    };
    match root.get().get(b"builder").and_then(JsonValue::as_str) {
        Some(builder) if !builder.is_empty() => (builder.into(), without_code_cache),
        _ => fail(
            1,
            format_args!("\"builder\" field of {display_path} is not a non-empty string"),
        ),
    }
}

/// What to run in place of what the command line names. The first `subcommand_arg_count` positionals are the `run` of `bun run`.
#[cold]
pub(crate) fn prepare(ctx: &mut ContextData, subcommand_arg_count: usize) -> Option<NodeMain> {
    removable_definition!(Tools, prepare);
    let options = node_options::process();
    if !options.flag("--build-snapshot") {
        let (flags, heap) = read_blob(options.text("--snapshot-blob")?);
        let logs_code_cache = env_var::NODE_DEBUG_NATIVE::get().is_some_and(|categories| {
            strings::split(categories, b",")
                .any(|it| it.trim_ascii().eq_ignore_ascii_case(b"CODE_CACHE"))
        });
        // SAFETY: the bytes are never freed.
        unsafe { Bun__StartupSnapshot__setHeap(heap.as_ptr(), heap.len(), logs_code_cache) };
        return (flags & HAS_MAIN_FUNCTION != 0).then_some(NodeMain::Snapshot);
    }

    let mut without_code_cache = false;
    if let Some(path) = options.text("--build-snapshot-config") {
        let builder;
        (builder, without_code_cache) = read_configuration(path);
        ctx.positionals.insert(subcommand_arg_count, builder);
    }
    let Some(builder) = ctx.positionals.get(subcommand_arg_count) else {
        fail(
            9,
            format_args!(
                "--build-snapshot must be used with an entry point script.\nUsage: node --build-snapshot /path/to/entry.js"
            ),
        );
    };
    ctx.runtime_options.eval.script = match &**builder {
        b"node:embedded_snapshot_main" => fail(
            9,
            format_args!(
                "node:embedded_snapshot_main was specified as snapshot entry point but Node.js was built without embedded snapshot."
            ),
        ),
        b"node:generate_default_snapshot" => b"",
        path => match File::read_from(Fd::cwd(), path) {
            Ok(source) => source.leak(),
            Err(error) => {
                let (code, reason) = error_code_and_reason(&error);
                fail(
                    1,
                    format_args!(
                        "Cannot read builder script {} for building snapshot. {code}: {reason}",
                        BStr::new(path)
                    ),
                )
            }
        },
    };
    WITHOUT_CODE_CACHE.store(without_code_cache, Ordering::Relaxed);
    Bun__StartupSnapshot__willBuild();
    Some(NodeMain::BuildSnapshot)
}

/// After 'beforeExit', until nothing keeps the loop alive.
#[cold]
pub(crate) fn run_serialize_callbacks(vm: &VirtualMachine) {
    removable_definition!(Tools, run_serialize_callbacks);
    while vm.unhandled_error_counter.get() == 0 {
        if !Bun__StartupSnapshot__runSerializeCallbacks(vm.global()) {
            continue;
        }
        vm.drain_microtasks();
        if !vm.is_event_loop_alive() {
            break;
        }
        while vm.is_event_loop_alive() {
            vm.tick();
            vm.auto_tick_active();
        }
        vm.on_before_exit();
    }
}

/// After 'exit'.
#[cold]
pub(crate) fn write(vm: &VirtualMachine) {
    removable_definition!(Tools, write);
    if vm.exit_handler.exit_code.get() != 0 {
        return;
    }
    extern "C" fn append(out: &mut Vec<u8>, bytes: FfiSlice<'_>) {
        out.extend_from_slice(bytes.as_slice());
    }
    let mut body = vec![0u8; 9];
    let mut has_main_function = false;
    let is_written = Bun__StartupSnapshot__write(
        vm.global(),
        !WITHOUT_CODE_CACHE.load(Ordering::Relaxed),
        &mut has_main_function,
        &mut body,
        append,
    );
    if !is_written {
        vm.exit_handler
            .exit_code
            .set(SNAPSHOT_FAILURE_EXIT_CODE as u8);
        return;
    }
    body[0] = if has_main_function {
        HAS_MAIN_FUNCTION
    } else {
        0
    };
    // Only now: writing runs code of the builder, which can start a timer.
    body[1..9].copy_from_slice(&timer_all().last_id.get().to_le_bytes());

    let mut blob = MAGIC.to_vec();
    for (_, value) in build_identity() {
        blob.push(value.len() as u8);
        blob.extend_from_slice(&value);
    }
    blob.extend_from_slice(&(body.len() as u64).to_le_bytes());
    blob.extend_from_slice(&bun_highway::xxhash3_64(0, &body).to_le_bytes());
    blob.extend_from_slice(&body);

    let path = node_options::process()
        .text("--snapshot-blob")
        .filter(|_| node_options::snapshot_blob_flag_applies())
        .unwrap_or(b"snapshot.blob");
    if File::write_file(Fd::cwd(), &bun_core::ZBox::from_bytes(path), &blob).is_err() {
        Output::print_errorln(format_args!(
            "Cannot open {} for writing a snapshot.",
            BStr::new(path)
        ));
        vm.exit_handler
            .exit_code
            .set(SNAPSHOT_FAILURE_EXIT_CODE as u8);
    }
}
