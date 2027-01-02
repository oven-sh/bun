//! The bundler plugins of `bun build` and `bun compile`. They run on a thread of their own, in a VM of their own.

use core::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};

use bun_ast::Target;
use bun_bundler::aot::PluginSetup;
use bun_bundler::bundle_v2::dispatch;
use bun_bundler::transpiler::Transpiler;
use bun_core::{Output, StringView};
use bun_js_parser_jsc::Macro::spawn_build_vm;
use bun_jsc::js_promise::Status;
use bun_jsc::virtual_machine::{ResolveMode, VirtualMachine};
use bun_jsc::{
    ContextId, InitializeOptions, JSValue, JsPtr, JsResult, StringJsc as _, VmHandle,
    bun_string_jsc,
};
use bun_options_types::compile_target::CompileTarget;
use bun_options_types::schema::api::TransformOptions;
use bun_resolver::fs::FileSystem;
use bun_watcher::OwnedWatcher;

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
    asks: SyncSender<()>,
    answers: Receiver<bool>,
}

/// The plugins did not load. Their thread has printed why.
pub(crate) struct NotLoaded {
    /// A module of a plugin is in the watcher of `bun build --watch`, so a change to it can start the next build.
    pub(crate) is_watched: bool,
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
    /// `None`: no plugin is named, and nothing was started. `--plugin` names plugins for every build. The
    /// `[serve.static] plugins` of bunfig.toml are those of pages, and count if `builds_pages`.
    /// The VM of the plugins takes `watcher`, and adds the modules that it loads to it.
    #[cold]
    pub(crate) fn start(
        ctx: &ContextData,
        transpiler: &Transpiler<'_>,
        jsc: InitializeOptions,
        builds_pages: bool,
        watcher: &mut Option<OwnedWatcher>,
    ) -> Result<Option<BuildPlugins>, NotLoaded> {
        let from_bunfig = match builds_pages {
            true => ctx.args.serve_plugins.as_deref().unwrap_or_default(),
            false => &[],
        };
        let from_flag = ctx.bundler_options.plugins.as_slice();
        if from_bunfig.is_empty() && from_flag.is_empty() {
            return Ok(None);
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
        let mut cli_args = ctx.args.clone();
        remove_target_defines(&mut cli_args, &ctx.bundler_options.compile_target);
        let env = transpiler.env().clone_loaded();
        let (started, has_started) = sync_channel(1);
        let (asks, has_ask) = sync_channel(1);
        let (answers, has_answer) = sync_channel(1);

        Output::flush();
        let name = bun_core::zstr!("Bun Plugins");
        let watcher = watcher.take();
        let thread = spawn_build_vm(
            name,
            env,
            cli_args,
            jsc,
            |_| {},
            move |vm| match vm {
                Ok(vm) => vm.run_with_api_lock(|| {
                    if let Some(watcher) = watcher {
                        vm.transpiler
                            .with_mut(|t| t.resolver.watcher = Some(Arc::clone(&watcher)));
                        vm.bun_watcher.set(Some(watcher));
                    }
                    serve(vm, &inputs, &started, &has_ask, &answers)
                }),
                Err(error) => {
                    Output::err_generic(
                        "Could not start JavaScript for the bundler plugins: {}",
                        (error,),
                    );
                    Output::flush();
                    let _ = started.send(Err(NotLoaded { is_watched: false }));
                }
            },
        );
        if thread.is_err() {
            Output::err_generic("Could not start a thread for the bundler plugins", ());
            return Err(NotLoaded { is_watched: false });
        }

        let started = has_started
            .recv()
            .unwrap_or(Err(NotLoaded { is_watched: false }))?;
        Ok(Some(BuildPlugins {
            plugin: started.plugin,
            context: started.context,
            vm: started.vm,
            cancelled: AtomicBool::new(false),
            build_id: next_build_id(),
            asks,
            answers: has_answer,
        }))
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

    /// Whether a plugin threw an error that nothing caught, or left a rejection unhandled. Its VM has printed each.
    pub(crate) fn has_uncaught_error(&self) -> bool {
        let _ = self.asks.send(());
        self.vm.wake();
        self.answers.recv().unwrap_or(true)
    }
}

/// `--compile` puts the platform of its target first in the defines. The plugins run on this machine.
fn remove_target_defines(cli_args: &mut TransformOptions, target: &CompileTarget) {
    let Some(define) = &mut cli_args.define else {
        return;
    };
    let (keys, values) = (target.define_keys(), target.define_values());
    let count = keys.len();
    let starts_with = |list: &[Box<[u8]>], of_target: &[&[u8]]| {
        list.len() >= count && list.iter().zip(of_target).all(|(a, b)| **a == **b)
    };
    if starts_with(&define.keys, &keys) && starts_with(&define.values, &values) {
        define.keys.drain(..count);
        define.values.drain(..count);
    }
}

fn sleep_forever() -> ! {
    loop {
        std::thread::park();
    }
}

/// The thread of the plugins, from the VM to the end of the program. It holds the lock of the VM.
fn serve(
    vm: &'static VirtualMachine,
    inputs: &Inputs,
    started: &SyncSender<Result<Started, NotLoaded>>,
    asks: &Receiver<()>,
    answers: &SyncSender<bool>,
) -> ! {
    let plugin = OwnedPlugin::new(vm.global(), inputs.target);
    if let Err(error) = load(vm, &plugin, inputs) {
        print_which_list(inputs);
        vm.run_error_handler(error, None);
        Output::flush();
        let watcher = vm.bun_watcher.get().as_ref();
        let is_watched = watcher.is_some_and(|watcher| watcher.watches_files());
        let _ = started.send(Err(NotLoaded { is_watched }));
        sleep_forever()
    }
    plugin.freeze_filters();
    Output::flush();
    let _ = started.send(Ok(Started {
        // SAFETY: this thread keeps `plugin` and never frees the VM.
        plugin: unsafe { JsPtr::new(plugin.as_non_null()) },
        context: vm.root_context().id(),
        vm: vm.handle(),
    }));
    // The bundle posts its requests to this VM. `has_uncaught_error` asks on the channel and wakes the loop.
    loop {
        vm.tick();
        if asks.try_recv().is_ok() {
            let _ = answers.send(vm.unhandled_error_counter.get() > 0);
        }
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
