//! The bundler plugins of `bun build` and `bun compile`. They run on a thread of their own, in a VM of their own.

use core::ptr::NonNull;
use core::sync::atomic::AtomicBool;
use std::sync::mpsc::{SyncSender, sync_channel};

use bun_ast::{Log, Target};
use bun_bundler::aot::PluginSetup;
use bun_bundler::bundle_v2::dispatch;
use bun_bundler::transpiler::Transpiler;
use bun_core::{Global, Output, StringView};
use bun_dotenv::Loader as DotEnvLoader;
use bun_js_parser_jsc::Macro::options_of_build_vm;
use bun_jsc::js_promise::Status;
use bun_jsc::virtual_machine::{ResolveMode, VirtualMachine, VmThread};
use bun_jsc::{
    ContextId, InitializeOptions, JSValue, JsPtr, JsResult, StringJsc as _,
    VirtualMachineInitOptions, VmHandle, bun_string_jsc,
};
use bun_options_types::schema::api::TransformOptions;
use bun_resolver::fs::FileSystem;

use crate::api::bun_object::do_resolve_with_args;
use crate::api::bundler_plugin::next_build_id;
use crate::api::js_bundler::{BunPluginTarget, OwnedPlugin, Plugin, PluginJscExt as _};
use crate::cli::command::ContextData;

/// The plugins that bunfig.toml and `--plugin` name, loaded. The bundle asks them from its own threads.
pub(crate) struct BuildPlugins {
    plugin: JsPtr<Plugin>,
    context: ContextId,
    vm: VmHandle,
    /// Never set: the VM of the plugins lasts until the program exits.
    cancelled: AtomicBool,
    build_id: u32,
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
    bunfig_path: Box<[u8]>,
    /// `[serve.static] plugins` of bunfig.toml. `Bun.serve` loads the same list.
    from_bunfig: Box<[Box<[u8]>]>,
    /// `--plugin`, resolved from the working directory.
    from_flag: Box<[Box<[u8]>]>,
}

/// The answer of the thread of the plugins to `start`.
struct Started {
    plugin: JsPtr<Plugin>,
    context: ContextId,
    vm: VmHandle,
}

impl BuildPlugins {
    /// `None`: neither bunfig.toml nor `--plugin` names a plugin, and nothing was started.
    #[cold]
    pub(crate) fn start(
        ctx: &ContextData,
        transpiler: &Transpiler<'_>,
        jsc: InitializeOptions,
    ) -> Option<BuildPlugins> {
        let from_bunfig = ctx.args.serve_plugins.as_deref().unwrap_or_default();
        let from_flag = ctx.bundler_options.plugins.as_slice();
        if from_bunfig.is_empty() && from_flag.is_empty() {
            return None;
        }

        let inputs = Inputs {
            target: match transpiler.options.target {
                Target::Bun | Target::BunMacro => BunPluginTarget::Bun,
                Target::Node => BunPluginTarget::Node,
                _ => BunPluginTarget::Browser,
            },
            bunfig_path: ctx.args.bunfig_path.clone(),
            from_bunfig: from_bunfig.into(),
            from_flag: from_flag.into(),
        };
        let transform_options = options_of_build_vm(ctx.args.clone());
        let mut env = transpiler.env().clone_loaded();
        let (started, has_started) = sync_channel(1);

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
                        Ok(vm) => vm.run_with_api_lock(|| serve(vm, &inputs, &started)),
                        Err(name) => {
                            let _ = log.print(Output::error_writer());
                            Output::err_generic(
                                "Could not start JavaScript for the bundler plugins: {}",
                                (name,),
                            );
                            Output::flush();
                            let _ = started.send(None);
                            // A VM that failed to configure still points to `log` and `env`.
                            sleep_forever()
                        }
                    }
                })
            });
        if thread.is_err() {
            Output::err_generic("Could not start a thread for the bundler plugins", ());
            Global::exit(1);
        }

        let Ok(Some(started)) = has_started.recv() else {
            // The thread of the plugins has printed why.
            Global::exit(1);
        };
        Some(BuildPlugins {
            plugin: started.plugin,
            context: started.context,
            vm: started.vm,
            cancelled: AtomicBool::new(false),
            build_id: next_build_id(),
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
        }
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
) -> ! {
    let plugin = OwnedPlugin::new(vm.global(), inputs.target);
    if let Err(error) = load(vm, &plugin, inputs) {
        print_which_list(inputs);
        vm.run_error_handler(error, None);
        Output::flush();
        let _ = started.send(None);
        sleep_forever()
    }
    plugin.freeze_filters();
    Output::flush();
    let _ = started.send(Some(Started {
        // SAFETY: this thread keeps `plugin` and never frees the VM.
        plugin: unsafe { JsPtr::new(plugin.as_non_null()) },
        context: vm.root_context().id(),
        vm: vm.handle(),
    }));
    // The bundle posts its requests to this VM.
    loop {
        vm.tick();
        vm.event_loop().auto_tick_asleep();
    }
}

/// The line above the error of a plugin that did not load. The build imports no plugin, so the error alone does not say who named it.
fn print_which_list(inputs: &Inputs) {
    let bunfig = bstr::BStr::new(&inputs.bunfig_path);
    match (inputs.from_bunfig.is_empty(), inputs.from_flag.is_empty()) {
        (false, true) => Output::err_generic(
            "Failed to load the bundler plugins of [serve.static] in {}:",
            (bunfig,),
        ),
        (false, false) => Output::err_generic(
            "Failed to load the bundler plugins of [serve.static] in {} and of --plugin:",
            (bunfig,),
        ),
        (true, _) => Output::err_generic("Failed to load the bundler plugins of --plugin:", ()),
    }
}

/// Loads the plugin modules and waits for every `setup()` and `onStart`. `Err` is the error to print.
fn load(vm: &VirtualMachine, plugin: &Plugin, inputs: &Inputs) -> Result<(), JSValue> {
    let global = vm.global();
    let returned = call_loader(vm, plugin, inputs).map_err(|error| global.take_exception(error))?;
    let Some(promise) = returned.as_promise() else {
        return Ok(());
    };
    let is_settled = || promise.status() != Status::Pending;
    match vm.event_loop().wait_at_top_level(is_settled) {
        Ok(()) if promise.status() == Status::Rejected => Err(promise.result(global.vm())),
        Ok(()) => Ok(()),
        Err(error) => Err(global.create_error_instance(format_args!(
            "The setup of a bundler plugin never finished\nnote: {error}"
        ))),
    }
}

/// Calls the function that `Bun.serve` loads its plugins with. It returns a promise.
fn call_loader(vm: &VirtualMachine, plugin: &Plugin, inputs: &Inputs) -> JsResult<JSValue> {
    let global = vm.global();
    let bunfig_folder = if inputs.bunfig_path.is_empty() {
        FileSystem::get().top_level_dir()
    } else {
        bun_paths::dirname_or_root(&inputs.bunfig_path)
    };
    // That function resolves each name from the folder of bunfig.toml, as `Bun.resolve` does. A name of `--plugin`
    // is resolved here, the same way. What it resolves to is an absolute path, which resolves to itself.
    let names = JSValue::create_empty_array(global, 0)?;
    for name in &inputs.from_bunfig {
        names.push(global, bun_string_jsc::create_utf8_for_js(global, name)?)?;
    }
    let cwd = StringView::from_bytes(FileSystem::get().top_level_dir());
    for name in &inputs.from_flag {
        let name = StringView::from_bytes(name);
        let path = do_resolve_with_args::<false>(global, &name, &cwd, ResolveMode::EsmResolve)?;
        names.push(global, path.into_js(global)?)?;
    }
    let folder = bun_string_jsc::create_utf8_for_js(global, bunfig_folder)?;
    let target = match inputs.target {
        BunPluginTarget::Bun => "bun",
        BunPluginTarget::Node => "node",
        BunPluginTarget::Browser => "browser",
    };
    let initial_config = JSValue::create_empty_object(global, 1);
    initial_config.put(
        global,
        "target",
        bun_string_jsc::create_utf8_for_js(global, target.as_bytes())?,
    );

    let _entered = vm.enter_event_loop_scope();
    let returned = bun_jsc::host_fn::from_js_host_call(global, || {
        plugin.load_and_resolve_plugins_for_serve(names, folder, initial_config)
    })?;
    // Before the microtasks run: `serve` prints what it is rejected with, so it is not an unhandled rejection.
    if let Some(promise) = returned.as_promise() {
        promise.set_handled();
    }
    Ok(returned)
}
