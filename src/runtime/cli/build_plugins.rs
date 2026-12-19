//! The bundler plugins of `bun build` and `bun compile`. They run on a thread of their own, in a VM of their own.

use core::ptr::NonNull;
use core::sync::atomic::AtomicBool;
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};

use bun_ast::{Log, Target};
use bun_bundler::aot::PluginSetup;
use bun_bundler::bundle_v2::dispatch;
use bun_bundler::options::{Format, OutputFile, OutputKind, Side, SourceMapOption};
use bun_bundler::output_file::Value as OutputFileValue;
use bun_bundler::transpiler::Transpiler;
use bun_core::{Global, Output, StringView};
use bun_dotenv::Loader as DotEnvLoader;
use bun_jsc::js_promise::Status;
use bun_jsc::virtual_machine::{ResolveMode, VirtualMachine, VmThread};
use bun_jsc::{
    ContextId, InitializeOptions, JSGlobalObject, JSPromise, JSValue, JsPtr, JsResult, Strong,
    VirtualMachineInitOptions, VmHandle, bun_string_jsc,
};
use bun_options_types::schema::api::{StringMap, TransformOptions};
use bun_paths::Path;
use bun_resolver::fs::FileSystem;

use crate::api::bundler_plugin::next_build_id;
use crate::api::js_bundle_completion_task::build_output_for_cli;
use crate::api::js_bundler::{BunPluginTarget, OwnedPlugin, Plugin, PluginJscExt as _};
use crate::cli::command::ContextData;

/// The plugins that bunfig.toml and `--plugin` name, loaded. The bundle asks them from its own thread.
pub(crate) struct BuildPlugins {
    plugin: JsPtr<Plugin>,
    context: ContextId,
    vm: VmHandle,
    /// Never set: the command waits for the bundle before it stops the VM of the plugins.
    cancelled: AtomicBool,
    build_id: u32,
    modules: Box<[Box<[u8]>]>,
    requests: SyncSender<Finish>,
    answers: Receiver<u8>,
}

/// What the command wrote, for `result.outputs` of `onEnd`. Paths are resolved against the working directory.
#[derive(Clone, Copy)]
pub(crate) enum Written<'a> {
    /// To stdout: `path` is the `dest_path` of the file.
    Nowhere,
    /// Each file at its `dest_path` in this folder.
    Folder(&'a [u8]),
    /// The entry point stands for the executable at `path`. `maps`: the external source maps are next to it.
    Executable { path: &'a [u8], maps: bool },
}

pub(crate) enum BuildOutcome<'a> {
    Failed,
    Built {
        files: &'a mut [OutputFile],
        written: Written<'a>,
    },
}

/// The command line runs one build, so it has no turn to give up while it waits.
struct NoTurn;

impl dispatch::Turn for NoTurn {
    fn wait_begins(&self) {}
    fn wait_ends(&self) {}
    fn answer_sent(&self) {}
    fn answer_taken(&self) {}
}

/// What `start` copies for the thread of the plugins.
struct Inputs {
    target: BunPluginTarget,
    bunfig_folder: Box<[u8]>,
    /// `[serve.static].plugins` of bunfig.toml, resolved from `bunfig_folder`.
    from_bunfig: Box<[Box<[u8]>]>,
    /// `--plugin`, resolved from the working directory.
    from_flag: Box<[Box<[u8]>]>,
    config: Config,
}

/// `build.config` of `setup()`, with the names that `Bun.build` has for the options.
struct Config {
    entrypoints: Box<[Box<[u8]>]>,
    outdir: Box<[u8]>,
    outfile: Box<[u8]>,
    format: Format,
    minify_whitespace: bool,
    minify_identifiers: bool,
    minify_syntax: bool,
    sourcemap: SourceMapOption,
    splitting: bool,
    define: Option<StringMap>,
    external: Vec<Box<[u8]>>,
    entry_naming: Box<[u8]>,
    chunk_naming: Box<[u8]>,
    asset_naming: Box<[u8]>,
    public_path: Box<[u8]>,
    root: Box<[u8]>,
}

/// The answer of the thread of the plugins to `start`.
struct Started {
    plugin: JsPtr<Plugin>,
    context: ContextId,
    vm: VmHandle,
    modules: Box<[Box<[u8]>]>,
}

/// What the thread of the plugins keeps until `finish`.
struct Loaded {
    plugin: OwnedPlugin,
    /// A promise that is fulfilled one timer after the last `onDispose` callback, or `undefined`.
    disposed: Strong,
    /// The absolute paths of the plugin modules: those of bunfig.toml, then those of `--plugin`.
    modules: Box<[Box<[u8]>]>,
}

/// The request of `finish` to the thread of the plugins.
struct Finish {
    log: &'static Log,
    outcome: BuildOutcome<'static>,
}

// SAFETY: it holds no state of a VM. `BuildPlugins::finish` lends the log and the files to the thread of the
// plugins and sleeps until that thread has answered, so only one thread reads them at a time.
unsafe impl Send for Finish {}

impl BuildPlugins {
    /// `None`: neither bunfig.toml nor `--plugin` names a plugin, and nothing was started.
    #[cold]
    pub(crate) fn start(
        ctx: &ContextData,
        transpiler: &Transpiler<'_>,
        outfile: &[u8],
        jsc: InitializeOptions,
    ) -> Option<BuildPlugins> {
        let from_bunfig = ctx.args.serve_plugins.as_deref().unwrap_or_default();
        let from_flag = ctx.bundler_options.plugins.as_slice();
        if from_bunfig.is_empty() && from_flag.is_empty() {
            return None;
        }

        // With no bunfig.toml there is only `--plugin`, and the folder is not used to resolve those.
        let bunfig_folder = if ctx.args.bunfig_path.is_empty() {
            FileSystem::get().top_level_dir()
        } else {
            bun_paths::dirname_or_root(&ctx.args.bunfig_path)
        };
        // These describe the bundle. A plugin module is not part of it: its imports must still resolve, and its code
        // is not rewritten.
        let mut transform_options = ctx.args.clone();
        let external = core::mem::take(&mut transform_options.external);
        let define = transform_options.define.take();
        transform_options.packages = None;
        transform_options.drop.clear();
        transform_options.loaders = None;
        let options = &transpiler.options;
        let bundler = &ctx.bundler_options;
        let inputs = Inputs {
            target: match options.target {
                Target::Bun | Target::BunMacro => BunPluginTarget::Bun,
                Target::Node => BunPluginTarget::Node,
                _ => BunPluginTarget::Browser,
            },
            bunfig_folder: bunfig_folder.into(),
            from_bunfig: from_bunfig.into(),
            from_flag: from_flag.into(),
            config: Config {
                entrypoints: options.entry_points.clone(),
                outdir: bundler.outdir.clone(),
                outfile: outfile.into(),
                format: options.output_format,
                minify_whitespace: options.minify_whitespace,
                minify_identifiers: options.minify_identifiers,
                minify_syntax: options.minify_syntax,
                sourcemap: options.source_map,
                splitting: options.code_splitting,
                define,
                external,
                entry_naming: bundler.entry_naming.clone(),
                chunk_naming: bundler.chunk_naming.clone(),
                asset_naming: bundler.asset_naming.clone(),
                public_path: bundler.public_path.clone(),
                root: bundler.root_dir.clone(),
            },
        };
        let mut env = transpiler.env().clone_loaded();
        let build_id = next_build_id();
        let (started, has_started) = sync_channel(1);
        let (requests, has_request) = sync_channel(1);
        let (answers, has_answer) = sync_channel(1);

        Output::flush();
        let thread = std::thread::Builder::new()
            .stack_size(bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize)
            .spawn(move || {
                // LSan does not scan the JS heap, and this VM is alive when the program exits.
                bun_core::asan::disable_leak_checks_on_current_thread();
                Output::Source::configure_named_thread(bun_core::zstr!("Bun Plugins"));
                Log::init().with_static(|log| {
                    bun_jsc::initialize(jsc);
                    match init_vm(log, &mut env, transform_options) {
                        Ok(vm) => vm.run_with_api_lock(|| {
                            serve(vm, &inputs, &started, &has_request, &answers)
                        }),
                        Err(name) => {
                            let _ = log.print(Output::error_writer());
                            Output::err_generic(
                                "Could not start JavaScript for the bundler plugins: {}",
                                (name,),
                            );
                            Output::flush();
                            let _ = started.send(None);
                            sleep_forever()
                        }
                    }
                })
            });
        if thread.is_err() {
            Output::err_generic("Could not start a thread for the bundler plugins", ());
            Global::exit(1);
        }

        // A closed channel: a plugin has called `process.exit()`.
        let Some(started) = has_started.recv().unwrap_or_else(|_| sleep_forever()) else {
            // The thread of the plugins has printed why.
            Global::exit(1);
        };
        Some(BuildPlugins {
            plugin: started.plugin,
            context: started.context,
            vm: started.vm,
            cancelled: AtomicBool::new(false),
            build_id,
            modules: started.modules,
            requests,
            answers: has_answer,
        })
    }

    pub(crate) fn setup(&self) -> PluginSetup<'_> {
        PluginSetup {
            plugins: self.plugin.as_non_null(),
            context: self.context,
            completion: dispatch::CompletionHandle {
                cancelled: &self.cancelled,
                poster: &self.vm,
                turn: &NoTurn,
                build_id: self.build_id,
            },
            modules: &self.modules,
        }
    }

    /// Runs onEnd, onDispose and the exit handlers of the plugins. Returns the exit code they ask for.
    pub(crate) fn finish(&self, log: &Log, outcome: BuildOutcome<'_>) -> u8 {
        Output::flush();
        // SAFETY: the thread of the plugins reads them only before it answers, and this thread sleeps until then.
        let request = unsafe {
            Finish {
                log: bun_ptr::detach_lifetime_ref(log),
                outcome: core::mem::transmute::<BuildOutcome<'_>, BuildOutcome<'static>>(outcome),
            }
        };
        let _ = self.requests.send(request);
        self.vm.wake();
        // A closed channel: a plugin has called `process.exit()`.
        self.answers.recv().unwrap_or_else(|_| sleep_forever())
    }
}

fn sleep_forever() -> ! {
    loop {
        std::thread::park();
    }
}

fn init_vm(
    log: &'static Log,
    env: &mut DotEnvLoader,
    transform_options: TransformOptions,
) -> Result<&'static VirtualMachine, &'static str> {
    let options = VirtualMachineInitOptions {
        transform_options,
        env_loader: Some(NonNull::from(env)),
        thread: VmThread::Auxiliary,
        ..Default::default()
    };
    let vm = VirtualMachine::init(log, options).map_err(|error| error.name())?;
    vm.transpiler
        .with_mut(|transpiler| transpiler.configure_defines())
        .map_err(|error| error.name())?;
    vm.load_extra_env();
    Ok(vm)
}

/// The thread of the plugins, from the VM to the end of the program. It holds the lock of the VM.
fn serve(
    vm: &'static VirtualMachine,
    inputs: &Inputs,
    started: &SyncSender<Option<Started>>,
    requests: &Receiver<Finish>,
    answers: &SyncSender<u8>,
) -> ! {
    let loaded = match load(vm, inputs) {
        Ok(loaded) => loaded,
        Err(error) => {
            vm.run_error_handler(error, None);
            Output::flush();
            let _ = started.send(None);
            sleep_forever()
        }
    };
    loaded.plugin.freeze_filters();
    Output::flush();
    let _ = started.send(Some(Started {
        // SAFETY: this thread keeps `loaded.plugin` and never frees the VM.
        plugin: unsafe { JsPtr::new(loaded.plugin.as_non_null()) },
        context: vm.root_context().id(),
        vm: vm.handle(),
        modules: loaded.modules,
    }));

    // The bundle posts its requests to this VM. `finish` sends one on the channel and wakes the loop.
    let request = loop {
        vm.tick();
        if let Ok(request) = requests.try_recv() {
            break request;
        }
        vm.event_loop().auto_tick_asleep();
    };
    let exit_code = end(vm, &loaded.plugin, &loaded.disposed, request);
    Output::flush();
    let _ = answers.send(exit_code);
    sleep_forever()
}

/// Loads the plugin modules and waits for every `setup()` and `onStart`. `Err` is the error to print.
fn load(vm: &VirtualMachine, inputs: &Inputs) -> Result<Loaded, JSValue> {
    let global = vm.global();
    let cwd = FileSystem::get().top_level_dir();
    let from_bunfig = (inputs.from_bunfig.iter()).map(|name| (name, &*inputs.bunfig_folder));
    let from_flag = inputs.from_flag.iter().map(|name| (name, cwd));
    let modules = from_bunfig
        .chain(from_flag)
        .map(|(name, folder)| resolve(global, name, folder))
        .collect::<Result<Box<[Box<[u8]>]>, JSValue>>()?;

    let plugin = OwnedPlugin::new(global, inputs.target);
    let returned =
        call_loader(vm, &plugin, &modules, inputs).map_err(|error| global.take_exception(error))?;
    let fulfilled = match returned.as_promise() {
        Some(promise) => wait_for(vm, promise, "The setup of a bundler plugin")?,
        None => returned,
    };
    let disposed = if fulfilled.is_array() {
        (fulfilled.get_index(global, 0)).map_err(|error| global.take_exception(error))?
    } else {
        JSValue::UNDEFINED
    };
    Ok(Loaded {
        plugin,
        disposed: Strong::create(disposed, global),
        modules,
    })
}

/// The absolute path of the module that `Bun.resolve(name, folder)` finds.
fn resolve(global: &JSGlobalObject, name: &[u8], folder: &[u8]) -> Result<Box<[u8]>, JSValue> {
    let name = StringView::from_bytes(name);
    let folder = StringView::from_bytes(folder);
    let mode = ResolveMode::EsmResolve;
    match VirtualMachine::resolve_maybe_needs_trailing_slash::<false>(
        global, &name, &folder, None, mode,
    ) {
        Ok(Ok(path)) => Ok(path.to_owned_slice().into_boxed_slice()),
        Ok(Err(not_found)) => Err(not_found),
        Err(error) => Err(global.take_exception(error)),
    }
}

/// Calls the function that `Bun.serve` loads its plugins with. It returns a promise.
fn call_loader(
    vm: &VirtualMachine,
    plugin: &Plugin,
    modules: &[Box<[u8]>],
    inputs: &Inputs,
) -> JsResult<JSValue> {
    let global = vm.global();
    let names = JSValue::create_array_from_iter(global, modules.iter(), |module| {
        bun_string_jsc::create_utf8_for_js(global, module)
    })?;
    let folder = bun_string_jsc::create_utf8_for_js(global, &inputs.bunfig_folder)?;
    let config = inputs.config.to_js(global, inputs.target)?;
    let _entered = vm.enter_event_loop_scope();
    let returned = bun_jsc::host_fn::from_js_host_call(global, || {
        plugin.load_and_resolve_plugins_for_serve(names, folder, config)
    })?;
    // Before the microtasks run: `load` prints what it is rejected with, so it is not an unhandled rejection.
    if let Some(promise) = returned.as_promise() {
        promise.set_handled();
    }
    Ok(returned)
}

/// Ticks until `promise` has settled. `Err`: what it was rejected with, or an error that says why it cannot settle.
fn wait_for(vm: &VirtualMachine, promise: &JSPromise, what: &str) -> Result<JSValue, JSValue> {
    let global = vm.global();
    let waited = (vm.event_loop()).wait_at_top_level(|| promise.status() != Status::Pending);
    match waited {
        Ok(()) if promise.status() == Status::Rejected => Err(promise.result(global.vm())),
        Ok(()) => Ok(promise.result(global.vm())),
        Err(error) => {
            Err(global.create_error_instance(format_args!("{what} never finished\nnote: {error}")))
        }
    }
}

impl Config {
    fn to_js(&self, global: &JSGlobalObject, target: BunPluginTarget) -> JsResult<JSValue> {
        let string = |bytes: &[u8]| bun_string_jsc::create_utf8_for_js(global, bytes);
        let strings = |list: &[Box<[u8]>]| {
            JSValue::create_array_from_iter(global, list.iter(), |item| string(item))
        };

        let config = JSValue::create_empty_object(global, 13);
        config.put(global, "entrypoints", strings(&self.entrypoints)?);
        if !self.outdir.is_empty() {
            config.put(global, "outdir", string(&self.outdir)?);
        }
        if !self.outfile.is_empty() {
            config.put(global, "outfile", string(&self.outfile)?);
        }
        let target = match target {
            BunPluginTarget::Bun => "bun",
            BunPluginTarget::Node => "node",
            BunPluginTarget::Browser => "browser",
        };
        config.put(global, "target", string(target.as_bytes())?);
        let format = match self.format {
            Format::Esm => "esm",
            Format::Cjs => "cjs",
            Format::Iife => "iife",
            Format::InternalBakeDev => "internal_bake_dev",
        };
        config.put(global, "format", string(format.as_bytes())?);

        let minify = JSValue::create_empty_object(global, 3);
        minify.put(global, "whitespace", JSValue::from(self.minify_whitespace));
        minify.put(
            global,
            "identifiers",
            JSValue::from(self.minify_identifiers),
        );
        minify.put(global, "syntax", JSValue::from(self.minify_syntax));
        config.put(global, "minify", minify);

        let sourcemap = match self.sourcemap {
            SourceMapOption::None => "none",
            SourceMapOption::Inline => "inline",
            SourceMapOption::External => "external",
            SourceMapOption::Linked => "linked",
        };
        config.put(global, "sourcemap", string(sourcemap.as_bytes())?);
        config.put(global, "splitting", JSValue::from(self.splitting));

        let define = JSValue::create_empty_object(global, 0);
        if let Some(map) = &self.define {
            for (key, value) in map.keys.iter().zip(&map.values) {
                // `--define 0=1` is refused only after the plugins are loaded.
                let key = bun_core::String::clone_utf8(key);
                define.put_may_be_index(global, &key, string(value)?)?;
            }
        }
        config.put(global, "define", define);
        config.put(global, "external", strings(&self.external)?);

        let naming = JSValue::create_empty_object(global, 3);
        naming.put(global, "entry", string(&self.entry_naming)?);
        naming.put(global, "chunk", string(&self.chunk_naming)?);
        naming.put(global, "asset", string(&self.asset_naming)?);
        config.put(global, "naming", naming);

        config.put(global, "publicPath", string(&self.public_path)?);
        if !self.root.is_empty() {
            config.put(global, "root", string(&self.root)?);
        }
        Ok(config)
    }
}

/// `finish`, on the thread of the plugins. Returns the exit code.
fn end(vm: &VirtualMachine, plugin: &Plugin, disposed: &Strong, request: Finish) -> u8 {
    let succeeded = match run_on_end(vm, plugin, request) {
        Ok(succeeded) => {
            let disposed = disposed.get();
            // Not until the loop is empty: a handle that a plugin left open does not keep the command alive.
            if let Some(disposed) = disposed.as_promise() {
                let is_disposed = || disposed.status() != Status::Pending;
                let _ = vm.event_loop().wait_at_top_level(is_disposed);
            }
            succeeded
        }
        Err(error) => {
            vm.run_error_handler(vm.global().take_exception(error), None);
            false
        }
    };
    vm.on_exit();
    if !succeeded || vm.unhandled_error_counter.get() > 0 {
        return 1;
    }
    vm.exit_handler.exit_code.get()
}

/// Calls the onEnd callbacks and waits for them. `false`: the build failed, or one of them did.
fn run_on_end(vm: &VirtualMachine, plugin: &Plugin, request: Finish) -> JsResult<bool> {
    let global = vm.global();
    let Finish { log, mut outcome } = request;
    let result = {
        let outputs = outputs_of(&mut outcome);
        build_output_for_cli(global, log, outputs.as_deref())?
    };
    let built = matches!(outcome, BuildOutcome::Built { .. });
    let logs = result.get(global, "logs")?.unwrap_or(JSValue::UNDEFINED);
    let printed = logs.get_length(global)?;

    let promise = JSPromise::create(global);
    promise.set_handled();
    let returned = {
        let _entered = vm.enter_event_loop_scope();
        let no_rejection = Ok(JSValue::UNDEFINED);
        plugin.run_on_end_callbacks(global, promise, result, no_rejection, false)?
    };
    let mut succeeded = true;
    // `undefined`: no callback is pending and none added an error, so nothing settles the promise.
    if !returned.is_undefined()
        && let Err(error) = wait_for(vm, promise, "An onEnd callback of a bundler plugin")
    {
        vm.run_error_handler(error, None);
        succeeded = false;
    }
    // The command has printed its own log. These are the messages that the callbacks returned.
    for index in printed..logs.get_length(global)? {
        vm.run_error_handler(logs.get_index(global, index as u32)?, None);
    }
    if built {
        let success = result.get(global, "success")?;
        succeeded &= success.is_some_and(|success| success.to_boolean());
    }
    Ok(succeeded)
}

/// The files of `result.outputs` of `onEnd`: each has the path that the command wrote it to as its `dest_path`, and
/// `source_map_index` indexes this list. It takes the bytes out of the files that it lists. `None`: the build failed.
fn outputs_of(outcome: &mut BuildOutcome<'_>) -> Option<Vec<OutputFile>> {
    let BuildOutcome::Built { files, written } = outcome else {
        return None;
    };
    let cwd = FileSystem::get().top_level_dir();
    let mut listed: Vec<(usize, Box<[u8]>)> = Vec::new();
    match *written {
        Written::Nowhere => {
            for (index, file) in files.iter().enumerate() {
                listed.push((index, file.dest_path.clone()));
            }
        }
        Written::Folder(folder) => {
            for (index, file) in files.iter().enumerate() {
                let path = Path::resolve(&[cwd, folder, &file.dest_path]);
                listed.push((index, path.as_bytes().into()));
            }
        }
        Written::Executable { path, maps } => {
            let executable = Path::resolve(&[cwd, path]);
            let program = files.iter().position(|file| {
                file.output_kind == OutputKind::EntryPoint
                    && matches!(file.side, None | Some(Side::Server))
            });
            if let Some(program) = program {
                listed.push((program, executable.as_bytes().into()));
            }
            let folder = bun_paths::dirname_or_root(executable.as_bytes());
            for (index, file) in files.iter().enumerate() {
                if !maps || !is_external_map(file) {
                    continue;
                }
                let name = if file.dest_path.is_empty() {
                    [bun_paths::basename(path), b".map"].concat()
                } else {
                    bun_paths::basename(&file.dest_path).to_vec()
                };
                let path = Path::resolve(&[folder, &name]);
                listed.push((index, path.as_bytes().into()));
            }
        }
    }
    listed.retain(|&(index, _)| !matches!(files[index].value, OutputFileValue::Noop));

    let mut positions = vec![u32::MAX; files.len()];
    for (position, &(index, _)) in listed.iter().enumerate() {
        positions[index] = position as u32;
    }
    let outputs = listed.into_iter().map(|(index, path)| {
        let file = &mut files[index];
        let map = positions.get(file.source_map_index as usize);
        let taken = OutputFileValue::Buffer {
            bytes: Box::default(),
        };
        OutputFile {
            loader: file.loader,
            input_loader: file.input_loader,
            value: core::mem::replace(&mut file.value, taken),
            hash: file.hash,
            output_kind: file.output_kind,
            source_map_index: map.copied().unwrap_or(u32::MAX),
            dest_path: path,
            ..OutputFile::zero_value()
        }
    });
    Some(outputs.collect())
}

fn is_external_map(file: &OutputFile) -> bool {
    file.output_kind == OutputKind::Sourcemap
        && matches!(&file.value, OutputFileValue::Buffer { bytes } if !bytes.is_empty())
}
