//! `JSBundleCompletionTask` — owns one in-flight `Bun.build()`.

use bun_options_types::TargetExt as _;
use core::cell::Cell;
use core::ptr::NonNull;
use std::sync::Arc;

use bun_alloc::Arena;
use bun_bundler::aot::PluginSetup;
use bun_bundler::bundle_v2::{BuildResult, BundleV2, dispatch};
use bun_bundler::options::{self, OutputFile, OutputKind, Side};
use bun_bundler::output_file::Value as OutputFileValue;
use bun_bundler::transpiler::Transpiler;
use bun_event_loop::BoxedTask;
use bun_io::JsKeepAlive;
use bun_jsc::ConcurrentTask::ConcurrentTask;
use bun_jsc::WorkPool;
use bun_jsc::bun_string_jsc;
use bun_jsc::{self as jsc, JSGlobalObject, JSPromise, JSValue, JsPtr, LogJsc as _};
use bun_options_types::WindowsOptions;
use bun_options_types::schema::api;
use bun_paths::{self as paths};
use bun_ptr::BackRef;
use bun_resolver::resolve_keeping_sep;
use bun_standalone_graph::StandaloneModuleGraph::{
    CompileErrorReason, CompileResult, Flags as StandaloneFlags, RuntimeOptions,
    target_base_public_path, to_executable,
};
use bun_standalone_graph::executable_request::ExecutableAdditions;
use bun_sys::Dir;
#[cfg(not(windows))]
use bun_sys::OpenDirOptions;

use crate::api::js_bundler::js_bundler::{
    CompileOptions, Config as JSBundlerConfig, OwnedPlugin, Plugin, PluginJscExt,
};
use crate::api::output_file_jsc::OutputFileJsc as _;
use crate::cli::compile_command::BundlerInputs;
use crate::cli::content_mapper_process::KillSwitch;
use crate::node::fs::{self as node_fs, NodeFS, args as fs_args};
use crate::node::types::{FileSystemFlags, PathLike, PathOrFileDescriptor, StringOrBuffer};
use crate::server::html_bundle;

#[path = "bundle_thread.rs"]
mod bundle_thread;
pub(crate) use bundle_thread::{StuckBuildsProbe, park, unpark};
#[path = "compile_ahead_of_time.rs"]
mod compile_ahead_of_time;

/// Goes to the bundle thread and comes back with the result.
pub(crate) struct JSBundleCompletionTask {
    config: JSBundlerConfig,
    build_id: u32,
    /// The context whose script called `Bun.build`. The build cannot be cancelled in a live VM
    /// (see `arm_owner` below), so one for a `Bun.ModuleGraph` that stopped meanwhile runs to
    /// its end and its result is dropped.
    context: jsc::ContextId,
    /// This build's copy of the VM's env.
    env: bun_dotenv::Loader,
    cli_args: Arc<api::TransformOptions>,
    log: bun_ast::Log,
    result: bun_bundler::Result<BuildResult>,
    plugins: Option<JsPtr<Plugin>>,
    declarations: Option<DeclarationOutputs>,
    /// Owned. Not a `Box`: the JS thread uses it while this task is on the bundle thread.
    js: JsPtr<BundleJs>,
}

/// What stays on the JS thread.
struct BundleJs {
    global_this: BackRef<JSGlobalObject>,
    owner: BuildOwner,
    _keep_alive: JsKeepAlive,
    /// Set when the realm stops: `finish` does not deliver.
    cancelled: Cell<bool>,
    /// Armed from `schedule` until `finish`: the realm gives up on the result when it stops.
    abort_handle: jsc::AbortHandleOf<Self>,
    caller: CallerOfTheBuild,
}

pub(crate) enum BuildOwner {
    Promise {
        promise: jsc::JSPromiseStrong,
        plugins: Option<OwnedPlugin>,
    },
    Route {
        route: html_bundle::PendingBuild,
        /// Owned by the route's server.
        plugins: Option<NonNull<Plugin>>,
        started_at_ns: u64,
    },
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Delivery {
    Deliver,
    Abandon,
}

struct DeclarationOutputs {
    loaders: bun_ast::LoaderHashTable,
    conditions: Vec<Box<[u8]>>,
    typed_files: TypedFiles,
}

#[derive(Clone, Copy)]
enum TypedFiles {
    NoTypeScriptEntryPoint,
    SkippedFor(&'static str),
    Written { drops_source_maps: bool },
}

/// The build's tie to the script that called `Bun.build`. When that script's context stops (its
/// `Bun.ModuleGraph` is disposed) the build itself goes on — a live VM cannot cancel one — but
/// what its plugins were asked and have not answered is answered now, as cancelled: their
/// callbacks ran in that context, so whatever they were waiting for went with it.
struct CallerOfTheBuild {
    /// Armed in the context that called `Bun.build`, when that is a `Bun.ModuleGraph`'s.
    handle: jsc::AbortHandleOf<Self>,
    plugins: Option<NonNull<Plugin>>,
}

impl CallerOfTheBuild {
    fn tombstone_plugins(&self) {
        if let Some(plugins) = self.plugins {
            // SAFETY: `BundleJs.owner` keeps them, or its route keeps its server, whose plugins both callers of `Route::on_plugins_resolved` pass.
            unsafe { plugins.as_ref() }.tombstone();
        }
    }
}

jsc::impl_abort_handle_owner!(CallerOfTheBuild, handle, |this, _cause| {
    // SAFETY: trait contract — `this` is live (armed ⇒ its completion has not run).
    unsafe { &*this }.tombstone_plugins()
});

jsc::impl_abort_handle_owner!(BundleJs, abort_handle, |this, _cause| {
    // The VM does not wait behind other VMs' builds.
    if let Some(queued) = bundle_thread::take_unstarted(this) {
        return queued.task.release_unrun();
    }
    // SAFETY: trait contract — `this` is live (armed ⇒ its completion has not run).
    unsafe { &*this }.cancel_started()
});

impl BundleJs {
    /// The bundle thread consumes the plugins' answers, fails the build and posts the completion.
    fn cancel_started(&self) {
        self.caller.tombstone_plugins();
        self.cancelled.set(true);
        bundle_thread::cancel_if_started(self);
    }
}

impl JSBundleCompletionTask {
    /// Takes a process-keepalive ref and hands the build to the bundle thread. `call` is what `park` returned.
    pub(crate) fn schedule(
        config: JSBundlerConfig,
        log: bun_ast::Log,
        global_this: &JSGlobalObject,
        context: jsc::ContextId,
        owner: BuildOwner,
        call: Option<u64>,
    ) {
        let vm = global_this.bun_vm();
        let plugins = match &owner {
            BuildOwner::Promise { plugins, .. } => plugins.as_ref().map(OwnedPlugin::as_non_null),
            BuildOwner::Route { plugins, .. } => *plugins,
        };
        let js = bun_core::heap::alloc_nn(BundleJs {
            global_this: BackRef::new(global_this),
            owner,
            _keep_alive: JsKeepAlive::active(),
            cancelled: Cell::new(false),
            abort_handle: jsc::AbortHandle::for_owner::<BundleJs>(),
            caller: CallerOfTheBuild {
                handle: jsc::AbortHandle::for_owner::<CallerOfTheBuild>(),
                plugins,
            },
        });

        // Cancelled when the realm's context stops. Teardown also waits for the ticket.
        // SAFETY: `js` stays where it is until `finish` takes the task and frees it. Until then it
        // keeps the plugins, or the route in it keeps the server that does.
        let (js, plugins) = unsafe {
            js.as_ref().abort_handle.set_only_waits_to_be_closed();
            js.as_ref().caller.handle.set_only_waits_to_be_closed();
            jsc::AbortHandle::arm_owner(js.as_ptr(), vm.root_context());
            if let Some(caller) = vm.as_graph_context(vm.context_of(context)) {
                jsc::AbortHandle::arm_owner(&raw mut (*js.as_ptr()).caller, caller);
            }
            if let Some(plugins) = plugins {
                plugins.as_ref().freeze_filters();
            }
            (JsPtr::new(js), plugins.map(|plugins| JsPtr::new(plugins)))
        };

        let task = Box::new(JSBundleCompletionTask {
            config,
            build_id: super::bundler_plugin::next_build_id(),
            context,
            // Copy on the JS thread because only the JS thread writes to the VM's loader.
            env: vm.env_loader().clone_loaded(),
            cli_args: Arc::clone(vm.transpiler.get().options.cli_args()),
            log,
            result: Err(bun_bundler::Error::BuildFailed),
            plugins,
            declarations: None,
            js,
        });
        bundle_thread::enqueue(task, vm, call);
    }

    fn fail_to_start(self: Box<Self>, err: &dyn core::fmt::Display, ticket: &jsc::Ticket) {
        self.log.add_error_fmt(
            None,
            bun_ast::Loc::EMPTY,
            format_args!("Failed to start the bundler thread: {err}"),
        );
        ticket.post(ConcurrentTask::create_boxed(self));
    }
}

/// `if (s.slice().len > 0) s.slice() else null` for the windows-options block.
#[inline]
fn opt_box(s: &[u8]) -> Option<Box<[u8]>> {
    if s.is_empty() {
        None
    } else {
        Some(Box::from(s))
    }
}

/// Absolute, because the PE metadata operations need an absolute path.
fn executable_path(config: &JSBundlerConfig, compile: &CompileOptions) -> Box<[u8]> {
    let top_level_dir = bun_resolver::fs::FileSystem::get().top_level_dir();
    let outdir_slice = &config.outdir.list;
    let outfile_slice = &compile.outfile.list;
    let mut joined = match outdir_slice.is_empty() && paths::is_absolute(outfile_slice) {
        true => paths::Path::from(outfile_slice),
        false => resolve_keeping_sep(&[top_level_dir, outdir_slice, outfile_slice]),
    };
    let extension = (compile.output()).required_extension(compile.compile_target.os);
    if !joined.ends_with(extension) {
        joined.extend_from_slice(extension);
    }
    joined.as_bytes().into()
}

/// Without `.exe`, as in the CLI.
fn executable_entry_point_name(executable_path: &[u8]) -> &[u8] {
    let basename = paths::basename(executable_path);
    basename.strip_suffix(b".exe").unwrap_or(basename)
}

/// `BundleOptions::type_check`. `Config::from_js` has thrown where the type checker is removed.
pub(crate) fn check_types(checked: options::TypeChecked<'_, '_>, log: &bun_ast::Log) -> bool {
    bun_removable_features::removable_body!(Check, Abort, {
        crate::cli::check_command::check_for_bun_build(checked, log)
    })
}

/// `check_types` for `check: { runExternalCode: true }`.
pub(crate) fn check_types_with_external_code(
    checked: options::TypeChecked<'_, '_>,
    log: &bun_ast::Log,
) -> bool {
    bun_removable_features::removable_body!(Check, Abort, {
        crate::cli::check_command::check_for_bun_build_with_external_code(checked, log)
    })
}

fn check_types_and_emit_declarations(
    checked: options::TypeChecked<'_, '_>,
    log: &bun_ast::Log,
) -> bool {
    bun_removable_features::removable_body!(Check, Abort, {
        crate::cli::check_command::check_and_emit_declarations(checked, log, false)
    })
}

/// `check_types_and_emit_declarations` for `check: { runExternalCode: true }`.
fn check_types_and_emit_declarations_with_external_code(
    checked: options::TypeChecked<'_, '_>,
    log: &bun_ast::Log,
) -> bool {
    bun_removable_features::removable_body!(Check, Abort, {
        crate::cli::check_command::check_and_emit_declarations_with_external_code(
            checked, log, false,
        )
    })
}

fn write_declarations(outdir: &[u8], output_files: &mut [OutputFile]) -> bun_bundler::Result<()> {
    let directory = Dir::cwd().make_open_path(outdir, bun_sys::OpenDirOptions::default())?;
    for file in output_files.iter_mut() {
        if matches!(file.value, OutputFileValue::Buffer { .. }) {
            file.write_to_disk(directory.fd)?;
            file.value = OutputFileValue::Saved(bun_bundler::output_file::SavedFile {});
        }
    }
    Ok(())
}

impl JSBundleCompletionTask {
    fn add_declarations(&mut self, declarations: &DeclarationOutputs) {
        bun_removable_features::removable_body!(Check, Abort, {
            use crate::cli::{check_command, compile_command};
            let emitted = check_command::take_declaration_files();
            let Ok(build) = &mut self.result else {
                drop(check_command::take_module_types());
                return;
            };
            let output_files = &mut build.output_files;
            let config = &self.config;
            let working_directory = bun_resolver::fs::FileSystem::get().top_level_dir();
            let outdir =
                paths::Path::resolve(&[working_directory, &config.dir.list, &config.outdir.list]);
            compile_command::add_declaration_files(
                emitted,
                &config.rootdir.list,
                (!config.outdir.list.is_empty()).then_some(&outdir),
                Some(config.format),
                false,
                &self.log,
                output_files,
            );
            if let TypedFiles::SkippedFor(option) = declarations.typed_files {
                check_command::warn_about_skipped_typed_files(option, &self.log);
            }
            if let TypedFiles::Written { drops_source_maps } = declarations.typed_files {
                let tsconfig = &config.tsconfig_override.list;
                let request = compile_command::TypedOutputs {
                    working_directory,
                    outdir: &outdir,
                    writes_to_outdir: !config.outdir.list.is_empty(),
                    tsconfig: (!tsconfig.is_empty()).then_some(&tsconfig[..]),
                    conditions: &declarations.conditions,
                    loaders: &declarations.loaders,
                    drops_source_maps,
                    writes_package_json: false,
                };
                compile_command::add_typed_files(&request, &self.log, output_files);
            } else {
                drop(check_command::take_module_types());
            }
            if config.outdir.is_empty() {
                return;
            }
            if let Err(error) = write_declarations(&outdir, output_files) {
                self.log.add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "could not write declaration files to {1}: {0}",
                        bstr::BStr::new(error.name()),
                        bstr::BStr::new(outdir.as_bytes())
                    ),
                );
                self.result = Err(bun_bundler::Error::BuildFailed);
            }
        })
    }

    /// Returns true if the promises were handled and resolved from
    /// BundlePlugin.ts; false means the caller should resolve immediately.
    fn run_on_end_callbacks(
        &self,
        global_this: &JSGlobalObject,
        plugin: &Plugin,
        promise: &JSPromise,
        build_result: JSValue,
        rejection: jsc::JsResult<JSValue>,
    ) -> jsc::JsResult<bool> {
        let value = plugin.run_on_end_callbacks(
            global_this,
            promise,
            build_result,
            rejection,
            self.config.throw_on_error,
        )?;
        Ok(value != JSValue::UNDEFINED)
    }

    fn to_js_error(
        &mut self,
        promise: &JSPromise,
        plugins: Option<&Plugin>,
        global_this: &JSGlobalObject,
    ) -> jsc::JsResult<()> {
        let throw_on_error = self.config.throw_on_error;

        let build_result = JSValue::create_empty_object(global_this, 3);
        match JSValue::create_empty_array(global_this, 0) {
            Ok(v) => build_result.put(global_this, b"outputs", v),
            Err(e) => return promise.reject(global_this, Err(e)),
        };
        build_result.put(global_this, b"success", JSValue::FALSE);
        match self.log.to_js_array(global_this) {
            Ok(v) => build_result.put(global_this, b"logs", v),
            Err(e) => return promise.reject(global_this, Err(e)),
        };

        let did_handle_callbacks = if let Some(plugin) = plugins {
            let rejection = if throw_on_error {
                self.log
                    .to_js_aggregate_error(global_this, format_args!("Bundle failed"))
            } else {
                Ok(JSValue::UNDEFINED)
            };
            match self.run_on_end_callbacks(global_this, plugin, promise, build_result, rejection) {
                Ok(b) => b,
                Err(e) => return promise.reject(global_this, Err(e)),
            }
        } else {
            false
        };

        if !did_handle_callbacks {
            if throw_on_error {
                let aggregate_error = self
                    .log
                    .to_js_aggregate_error(global_this, format_args!("Bundle failed"));
                return promise.reject(global_this, aggregate_error);
            } else {
                return promise.resolve(global_this, build_result);
            }
        }
        Ok(())
    }

    /// Port of `JSBundleCompletionTask.doCompilation`.
    fn do_compilation(
        config: &JSBundlerConfig,
        env: &mut bun_dotenv::Loader,
        log: &bun_ast::Log,
        output_files: &mut Vec<OutputFile>,
    ) -> CompileResult {
        let compile_options = config
            .compile
            .as_ref()
            .expect("Unexpected: No compile options provided");

        if compile_options.aot.is_some() {
            // `compile_ahead_of_time` wrote the executable on the bundle thread.
            return CompileResult::Success;
        }

        let entry_point_index: usize = 'brk: {
            for (i, output_file) in output_files.iter().enumerate() {
                if output_file.output_kind == OutputKind::EntryPoint
                    && output_file.side.unwrap_or(Side::Server) == Side::Server
                {
                    break 'brk i;
                }
            }
            return CompileResult::fail(CompileErrorReason::NoEntryPoint);
        };

        let full_outfile_path = executable_path(config, compile_options);

        let dirname: &[u8] = paths::dirname(&full_outfile_path).unwrap_or(b".");
        let basename: &[u8] = paths::basename(&full_outfile_path);
        let entry_key = executable_entry_point_name(&full_outfile_path);

        if !compile_options.assets.is_empty() {
            if let Err(msg) = crate::cli::build_command::collect_compile_assets(
                &compile_options.assets,
                entry_key,
                output_files,
            ) {
                return CompileResult::fail_fmt(format_args!("{}", msg));
            }
        }

        #[cfg(not(windows))]
        let mut root_dir = Dir::cwd();
        #[cfg(windows)]
        let root_dir = Dir::cwd();

        // On Windows, don't change root_dir, just pass the full relative path
        // On POSIX, change root_dir to the target directory and pass basename
        let outfile_for_executable: &[u8] = if cfg!(windows) {
            &full_outfile_path
        } else {
            basename
        };

        if !(dirname.is_empty() || dirname == b".") {
            #[cfg(not(windows))]
            {
                // On POSIX, makeOpenPath and change root_dir
                root_dir = match root_dir.make_open_path(dirname, OpenDirOptions::default()) {
                    Ok(d) => d,
                    Err(err) => {
                        return CompileResult::fail_fmt(format_args!(
                            "Failed to open output directory {}: {}",
                            bstr::BStr::new(dirname),
                            bstr::BStr::new(err.name()),
                        ));
                    }
                };
            }
            #[cfg(windows)]
            {
                // On Windows, ensure directories exist but don't change root_dir
                if let Err(err) = root_dir.make_path(dirname) {
                    return CompileResult::fail_fmt(format_args!(
                        "Failed to create output directory {}: {}",
                        bstr::BStr::new(dirname),
                        bstr::BStr::new(err.name()),
                    ));
                }
            }
        }

        // Use the target-specific base path for compile mode, not the user-configured public_path
        let module_prefix = target_base_public_path(compile_options.compile_target.os);

        let mut flags = StandaloneFlags::default();
        if !compile_options.autoload_dotenv {
            flags |= StandaloneFlags::DISABLE_DEFAULT_ENV_FILES;
        }
        if !compile_options.autoload_bunfig {
            flags |= StandaloneFlags::DISABLE_AUTOLOAD_BUNFIG;
        }
        if !compile_options.autoload_tsconfig {
            flags |= StandaloneFlags::DISABLE_AUTOLOAD_TSCONFIG;
        }
        if !compile_options.autoload_package_json {
            flags |= StandaloneFlags::DISABLE_AUTOLOAD_PACKAGE_JSON;
        }

        let trim_plan = match compile_ahead_of_time::plan_bundle_trimming(
            compile_options,
            output_files,
            env,
            flags,
        ) {
            Ok(plan) => plan,
            Err(message) => {
                return CompileResult::fail_fmt(format_args!("{}", bstr::BStr::new(&message)));
            }
        };
        let mut additions = ExecutableAdditions {
            trim: trim_plan.as_ref(),
            ..Default::default()
        };

        let result = match to_executable(
            &compile_options.compile_target,
            output_files,
            root_dir.fd,
            module_prefix,
            outfile_for_executable,
            env,
            config.format,
            &WindowsOptions {
                hide_console: compile_options.windows_hide_console,
                icon: opt_box(&compile_options.windows_icon_path.list),
                title: opt_box(&compile_options.windows_title.list),
                publisher: opt_box(&compile_options.windows_publisher.list),
                version: opt_box(&compile_options.windows_version.list),
                description: opt_box(&compile_options.windows_description.list),
                copyright: opt_box(&compile_options.windows_copyright.list),
            },
            &compile_options.exec_argv.list,
            if compile_options.executable_path.list.is_empty() {
                None
            } else {
                Some(&compile_options.executable_path.list)
            },
            flags,
            RuntimeOptions {
                jit_policy: compile_options.jit_policy,
            },
            &mut additions,
        ) {
            Ok(r) => r,
            Err(err) => {
                return CompileResult::fail_fmt(format_args!("{}", bstr::BStr::new(err.name())));
            }
        };
        compile_ahead_of_time::add_notes(
            log,
            crate::cli::build_command::collect_trim_log_lines(
                &additions.details,
                &compile_options.trim,
            ),
        );

        if matches!(result, CompileResult::Success) {
            let entry = &mut output_files[entry_point_index];
            entry.dest_path.clone_from(&full_outfile_path);
            entry.is_executable = true;
        }

        // Write external sourcemap files next to the compiled executable and
        // keep them in the output array. Destroy all other non-entry-point files.
        // With --splitting, there can be multiple sourcemap files (one per chunk).
        let mut kept: usize = 0;
        // Swap-compact in place via index iteration so each loop body holds
        // at most one `&mut` into `output_files`.
        for i in 0..output_files.len() {
            let keep_this = if i == entry_point_index {
                true
            } else if matches!(result, CompileResult::Success)
                && output_files[i].output_kind == OutputKind::Sourcemap
                && let OutputFileValue::Buffer { bytes } = &output_files[i].value
            {
                if !bytes.is_empty() {
                    // Derive the .map filename from the sourcemap's own dest_path,
                    // placed in the same directory as the compiled executable.
                    let derived_map_basename: Box<[u8]>;
                    let map_basename: &[u8] = if !output_files[i].dest_path.is_empty() {
                        paths::basename(&output_files[i].dest_path)
                    } else {
                        let mut v = Vec::with_capacity(full_outfile_path.len() + 4);
                        v.extend_from_slice(&full_outfile_path);
                        v.extend_from_slice(b".map");
                        derived_map_basename = v.into_boxed_slice();
                        paths::basename(&derived_map_basename)
                    };

                    let sourcemap_full_path: Box<[u8]> = if dirname.is_empty() || dirname == b"." {
                        Box::from(map_basename)
                    } else {
                        let mut path = paths::Path::from(dirname);
                        path.push(map_basename);
                        path.as_bytes().into()
                    };

                    // Write the sourcemap file to disk next to the executable
                    let write_path: &[u8] = if cfg!(windows) {
                        &sourcemap_full_path
                    } else {
                        map_basename
                    };
                    let write_result = NodeFS::write_file_with_path_buffer(
                        &mut bun_paths::Path::new(),
                        &fs_args::WriteFile {
                            flag: FileSystemFlags::W,
                            mode: node_fs::DEFAULT_PERMISSION,
                            file: PathOrFileDescriptor::Path(PathLike::borrowed(write_path)),
                            flush: false,
                            data: StringOrBuffer::borrowed(bytes),
                            dirfd: root_dir.fd,
                            signal: None,
                        },
                    );
                    match write_result {
                        Err(err) => {
                            bun_core::Output::err(
                                err,
                                "failed to write sourcemap file '{s}'",
                                (bstr::BStr::new(write_path),),
                            );
                            // current.deinit() — `OutputFile` drops below.
                            false
                        }
                        Ok(()) => {
                            output_files[i].dest_path = sourcemap_full_path;
                            true
                        }
                    }
                } else {
                    false
                }
            } else {
                false
            };

            if keep_this {
                output_files.swap(kept, i);
                kept += 1;
            }
            // Trailing (dropped) entries are freed by `truncate` below.
        }
        output_files.truncate(kept);

        result
    }

    pub(crate) fn on_complete(self: Box<Self>) -> bun_event_loop::JsResult<()> {
        self.finish(Delivery::Deliver)
    }

    #[expect(clippy::boxed_local, reason = "reclaim point for the boxed task")]
    #[optimize(size)]
    fn finish(mut self: Box<Self>, delivery: Delivery) -> bun_event_loop::JsResult<()> {
        // SAFETY: the box that `schedule` leaked for this task. A task gets here from the JS
        // thread's queue or from `abort_handle`, so on that thread.
        let mut js = unsafe { bun_core::heap::take(self.js.as_ptr()) };
        js.abort_handle.leave();
        js.caller.handle.leave();
        let global_this = js.global_this;

        let deliver = delivery == Delivery::Deliver && !js.cancelled.get();
        match &mut js.owner {
            BuildOwner::Route {
                route,
                started_at_ns,
                plugins,
            } => {
                if deliver {
                    if let Some(plugins) = *plugins {
                        super::bundler_plugin::release_plugin_data(plugins, self.build_id);
                    }
                    route.on_complete(self.result, &self.log, *started_at_ns);
                } else {
                    route.on_build_abandoned();
                }
                Ok(())
            }
            BuildOwner::Promise { promise, plugins } if deliver => {
                self.settle(promise.swap(), plugins.as_deref(), &global_this)
            }
            BuildOwner::Promise { .. } => Ok(()),
        }
    }

    fn settle(
        &mut self,
        promise: &JSPromise,
        plugins: Option<&Plugin>,
        global_this: &JSGlobalObject,
    ) -> bun_event_loop::JsResult<()> {
        if let Ok(build) = &mut self.result
            && self.config.compile.is_some()
        {
            let compile_result = Self::do_compilation(
                &self.config,
                &mut self.env,
                &self.log,
                &mut build.output_files,
            );
            // `defer compile_result.deinit()` — `CompileResult` is a Rust enum
            // with owned `Vec<u8>` payloads; drops at end of scope.

            if let CompileResult::Err(err) = &compile_result {
                // `bun.handleOom(log.addError(..., bun.handleOom(dupe(..))))`
                self.log.add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!("{}", bstr::BStr::new(err.slice())),
                );
                // `this.result.value.deinit()` — owned fields drop with the overwrite.
                self.result = Err(bun_bundler::Error::CompilationFailed);
            }
        }

        match &mut self.result {
            Err(_) => return self.to_js_error(promise, plugins, global_this),
            Ok(build) => {
                let output_files = &mut build.output_files;
                let output_files_js =
                    match JSValue::create_empty_array(global_this, output_files.len()) {
                        Ok(v) => v,
                        Err(e) => return promise.reject(global_this, Err(e)),
                    };
                if output_files_js == JSValue::ZERO {
                    panic!(
                        "Unexpected pending JavaScript exception in JSBundleCompletionTask.onComplete. This is a bug in Bun."
                    );
                }

                // `output_file.to_js()` needs `&mut OutputFile` while the path
                // computation reads `self.config`. Snapshot the config slices
                // once outside the loop so the per-file `&mut` doesn't overlap
                // `&self.config`.
                let outdir = self.config.outdir.list.clone();
                let dir = self.config.dir.list.clone();
                let top_level_dir = bun_resolver::fs::FileSystem::get().top_level_dir();

                // For each source map, the index of the file that it belongs to.
                let mut owners: Vec<Option<u32>> = vec![None; output_files.len()];
                for (i, file) in output_files.iter().enumerate() {
                    let source_map_index = match file.source_map_index {
                        u32::MAX => continue,
                        // Only the executable and the maps after it are left.
                        _ if self.config.compile.is_some() => i + 1,
                        index => index as usize,
                    };
                    if let Some(owner) = owners.get_mut(source_map_index) {
                        *owner = Some(i as u32);
                    }
                }

                // Scripts index `outputs`, so the maps of stylesheets go last. No owner moves.
                let (css_maps, others): (Vec<usize>, Vec<usize>) = (0..output_files.len())
                    .partition(|&i| {
                        owners[i].is_some_and(|it| output_files[it as usize].loader.is_css())
                    });

                for (position, i) in (0..).zip(others.into_iter().chain(css_maps)) {
                    let output_file = &mut output_files[i];
                    let path: Box<[u8]> = if !outdir.is_empty() {
                        let parts = [top_level_dir, &dir, &outdir, &output_file.dest_path];
                        paths::Path::resolve(&parts).as_bytes().into()
                    } else {
                        output_file.dest_path.clone()
                    };
                    let result = output_file.to_js(Some(&path), global_this);
                    if let Some(owner) = owners[i].filter(|&owner| owner < i as u32) {
                        let owner = match output_files_js.get_index(global_this, owner) {
                            Ok(owner) => owner,
                            Err(e) => return promise.reject(global_this, Err(e)),
                        };
                        crate::generated_bindgen::js_bundler::js_BuildArtifact::sourcemap_set_cached(owner, global_this, result);
                    }

                    if let Err(e) = output_files_js.put_index(global_this, position, result) {
                        return promise.reject(global_this, Err(e));
                    }
                }

                let build_output = JSValue::create_empty_object(global_this, 4);
                build_output.put(global_this, b"outputs", output_files_js);
                build_output.put(global_this, b"success", JSValue::TRUE);
                match self.log.to_js_array(global_this) {
                    Ok(v) => build_output.put(global_this, b"logs", v),
                    Err(e) => return promise.reject(global_this, Err(e)),
                };

                // metafile: { json: <lazy parsed>, markdown?: string }
                if let Some(metafile) = &build.metafile {
                    let metafile_js_str =
                        match bun_string_jsc::create_utf8_for_js(global_this, metafile) {
                            Ok(v) => v,
                            Err(e) => return promise.reject(global_this, Err(e)),
                        };
                    let metafile_md_str = match &build.metafile_markdown {
                        Some(md) => match bun_string_jsc::create_utf8_for_js(global_this, md) {
                            Ok(v) => v,
                            Err(e) => return promise.reject(global_this, Err(e)),
                        },
                        None => JSValue::UNDEFINED,
                    };
                    Bun__setupLazyMetafile(
                        global_this,
                        build_output,
                        metafile_js_str,
                        metafile_md_str,
                    );
                }

                let did_handle_callbacks = if let Some(plugin) = plugins {
                    match self.run_on_end_callbacks(
                        global_this,
                        plugin,
                        promise,
                        build_output,
                        Ok(JSValue::UNDEFINED),
                    ) {
                        Ok(b) => b,
                        Err(e) => return promise.reject(global_this, Err(e)),
                    }
                } else {
                    false
                };

                if !did_handle_callbacks {
                    return promise.resolve(global_this, build_output);
                }
            }
        }
        Ok(())
    }
}

// ─── C++ FFI ─────────────────────────────────────────────────────────────────
// `jsc.conv` — sysv64 on Windows-x64, C elsewhere. `Bun__setupLazyMetafile` is
// a hand-written C++ symbol from `BundlerMetafile.cpp` (not codegen-emitted),
// so a local extern block is the correct binding.
bun_jsc::jsc_abi_extern! {
    safe fn Bun__setupLazyMetafile(
        global_this: &JSGlobalObject,
        build_output: JSValue,
        metafile_json_string: JSValue,
        metafile_markdown_string: JSValue,
    );
}

// ─── On the bundle thread ────────────────────────────────────────────────────

/// Stops the content mappers of the build of `completion`, which the bundle thread runs.
pub(crate) fn kill_switch_of(completion: dispatch::CompletionHandle<'_>) -> KillSwitch {
    bundle_thread::content_mappers(completion.cancelled)
}

impl JSBundleCompletionTask {
    /// The set-up after `Transpiler::init`. Returns `config`, which `transpiler` borrows from then on.
    fn configure_bundler<'a>(
        config: &'a mut JSBundlerConfig,
        declarations: &mut Option<DeclarationOutputs>,
        transpiler: &mut Transpiler<'a>,
        has_plugins: bool,
    ) -> bun_bundler::Result<&'a JSBundlerConfig> {
        transpiler.options.env.behavior = config.env_behavior;
        transpiler.options.env.prefix = Box::from(config.env_prefix.list.as_slice());
        transpiler.set_node_env(config.node_env);
        // `BundleOptions.bundler_feature_flags: Option<Box<StringSet>>` owns
        // its set, so clone rather than alias `config.features`.
        transpiler.options.bundler_feature_flags = Some(Box::new(config.features.clone()));
        if config.force_node_env != options::ForceNodeEnv::Unspecified {
            transpiler.options.force_node_env = config.force_node_env;
            transpiler.options.env.node_env = config.force_node_env;
            transpiler.options.production =
                config.force_node_env == options::ForceNodeEnv::Production;
            // A page has the `.env` files that its server has loaded, not those of its mode.
            transpiler.options.env.disable_default_env_files = true;
        }

        transpiler.options.entry_points = config.entry_points.keys().to_vec().into_boxed_slice();
        // Convert API JSX config back to options.JSX.Pragma
        transpiler.options.jsx = options::jsx::Pragma::from_api(config.jsx.clone());
        transpiler.options.jsx_preserve = config.jsx_preserve;
        transpiler.options.drop_labels = config.drop_labels.keys().into();
        transpiler.options.no_macros = config.no_macros;
        transpiler.options.loaders =
            options::loaders_from_transform_options(config.loaders.as_ref(), config.target);
        transpiler
            .options
            .entry_naming
            .clone_from(&config.names.entry_point.data);
        transpiler
            .options
            .chunk_naming
            .clone_from(&config.names.chunk.data);
        transpiler
            .options
            .asset_naming
            .clone_from(&config.names.asset.data);

        transpiler.options.output_format = config.format;
        transpiler.options.bytecode = config.bytecode;
        transpiler.options.bytecode_depth = config.bytecode_depth;
        transpiler.options.optimize_bytecode = config.optimize_bytecode;
        if let Some(compile) = &config.compile {
            transpiler
                .options
                .bytecode_order
                .clone_from(&compile.bytecode_order);
        }
        transpiler.options.compile_mode = if config.compile.is_some() {
            options::CompileMode::Executable
        } else {
            options::CompileMode::None
        };
        transpiler.options.inline_entrypoint_import_meta_main = config.compile.is_some();

        // For compile mode, set the public_path to the target-specific base path
        // This ensures embedded resources like yoga.wasm are correctly found
        if let Some(compile_opts) = &config.compile {
            let base_public_path = target_base_public_path(compile_opts.compile_target.os);
            transpiler.options.public_path = Box::from(base_public_path);
        } else {
            transpiler.options.public_path = Box::from(config.public_path.list.as_slice());
        }

        transpiler.options.output_dir = Box::from(config.outdir.list.as_slice());
        transpiler.options.root_dir = Box::from(config.rootdir.list.as_slice());
        transpiler.options.minify_syntax = config.minify.syntax;
        transpiler.options.minify_restructure = config.minify.restructure;
        transpiler.options.is_library = config.dts;
        transpiler.options.minify_whitespace = config.minify.whitespace;
        transpiler.options.minify_identifiers = config.minify.identifiers;
        transpiler.options.keep_names = config.minify.keep_names;
        transpiler.options.inlining = config.minify.syntax;
        transpiler.options.source_map = config.source_map;
        transpiler.options.packages = config.packages;
        transpiler.options.allow_unresolved = match &config.allow_unresolved {
            Some(a) => options::AllowUnresolved::from_strings(
                a.keys().to_vec().into_boxed_slice(),
                |p, s| bun_glob::r#match(p, s).matches(),
            ),
            None => options::AllowUnresolved::All,
        };
        transpiler.options.code_splitting = config.code_splitting;
        transpiler.options.split_require = config.split_require;
        transpiler.options.emit_dce_annotations = config
            .emit_dce_annotations
            .unwrap_or(!config.minify.whitespace);
        transpiler.options.ignore_dce_annotations = config.ignore_dce_annotations;
        transpiler.options.preserve_symlinks = config.preserve_symlinks;
        transpiler.options.deprecated_namespace_object_setters =
            config.deprecated_namespace_object_setters;
        transpiler.options.tree_shaking_override = config.tree_shaking;
        transpiler.options.css_chunking = config.css_chunking;
        transpiler.options.css_target = config.css_target;
        transpiler.options.min_chunk_size = config.min_chunk_size;
        transpiler.options.fold_chunks = config.fold_chunks;
        transpiler.options.module_preload = config.module_preload;
        transpiler.options.type_check = match (config.dts, config.runs_external_code) {
            (true, true) => Some(check_types_and_emit_declarations_with_external_code),
            (true, false) => Some(check_types_and_emit_declarations as options::TypeCheck),
            (false, _) => config.check,
        };
        if config.dts {
            let unsupported = [
                (config.minify.identifiers, "minify.identifiers"),
                (
                    config.format != options::Format::Esm,
                    "a format other than esm",
                ),
                (
                    config.source_map == options::SourceMapOption::Inline,
                    "an inline source map",
                ),
            ];
            let has_typescript_entry_point = (config.entry_points.keys().iter()).any(|path| {
                !matches!(paths::extension(path), b".js" | b".mjs" | b".cjs" | b".jsx")
            });
            let typed_files = if !has_typescript_entry_point {
                TypedFiles::NoTypeScriptEntryPoint
            } else if let Some(&(_, option)) = unsupported.iter().find(|it| it.0) {
                TypedFiles::SkippedFor(option)
            } else {
                let drops_source_maps = config.source_map == options::SourceMapOption::None;
                if drops_source_maps {
                    transpiler.options.source_map = options::SourceMapOption::External;
                }
                TypedFiles::Written { drops_source_maps }
            };
            *declarations = Some(DeclarationOutputs {
                loaders: transpiler.options.loaders.clone(),
                conditions: Vec::new(),
                typed_files,
            });
        }
        if config.take_standalone_html() {
            transpiler.options.compile_mode = options::CompileMode::StandaloneHtml;
        }
        let config: &'a JSBundlerConfig = config;
        if let Some(compile) = &config.compile {
            let executable = executable_path(config, compile);
            transpiler.options.compile_entry_point_name =
                Box::from(executable_entry_point_name(&executable));
        }
        // `BundleOptions.{banner,footer}` are `Cow<'static, [u8]>`; clone into
        // Owned so the static bound holds without tying `&mut self` to `'a`.
        transpiler.options.banner = std::borrow::Cow::Owned(config.banner.list.clone());
        transpiler.options.footer = std::borrow::Cow::Owned(config.footer.list.clone());
        transpiler.options.output = config.output;
        transpiler.options.react_fast_refresh = config.react_fast_refresh;
        transpiler.options.react_compiler = if config.react_compiler.is_enabled() {
            config.react_compiler_output_mode.unwrap_or_else(|| {
                if config.target.is_server_side() {
                    bun_ast::runtime::ReactCompilerMode::Ssr
                } else {
                    bun_ast::runtime::ReactCompilerMode::Client
                }
            })
        } else {
            bun_ast::runtime::ReactCompilerMode::Disabled
        };
        transpiler.options.react_compiler_parse_test_pragmas =
            config.react_compiler_parse_test_pragmas;
        transpiler.options.metafile = config.metafile;
        transpiler.options.metafile_json_path =
            Box::from(config.metafile_json_path.list.as_slice());
        transpiler.options.metafile_markdown_path =
            Box::from(config.metafile_markdown_path.list.as_slice());
        if config.optimize_imports.count() > 0 {
            transpiler.options.optimize_imports = Some(&config.optimize_imports);
        }

        if transpiler.options.compile_mode.is_executable() {
            // Emitting DCE annotations is nonsensical in --compile.
            transpiler.options.emit_dce_annotations = false;
        }

        transpiler.configure_from_tsconfig();
        transpiler.configure_defines()?;
        if !config.jsx.development {
            transpiler.options.force_node_env = options::ForceNodeEnv::Unspecified;
            transpiler.options.jsx.development = false;
        }
        if config.react_fast_refresh && transpiler.options.production {
            let message = &b"reactFastRefresh requires development: true"[..];
            (transpiler.log()).add_error(None, bun_ast::Loc::EMPTY, message);
            return Err(bun_bundler::Error::BuildFailed);
        }

        // After configure_defines(): downloading the target reads proxy/TLS settings from the loaded env.
        transpiler.options.compile_target_builtins = match &config.compile {
            Some(compile)
                if config.bytecode
                    && (!compile.compile_target.is_default()
                        || !compile.executable_path.list.is_empty()) =>
            {
                match bun_standalone_graph::StandaloneModuleGraph::target_builtins(
                    &compile.compile_target,
                    transpiler.env_mut(),
                    Some(&compile.executable_path.list[..]).filter(|p| !p.is_empty()),
                ) {
                    Ok(Some(section)) => options::CompileTargetBuiltins::Target(section),
                    Ok(None) => options::CompileTargetBuiltins::None,
                    Err(err) => {
                        transpiler.log().add_error_fmt(
                            None,
                            bun_ast::Loc::EMPTY,
                            format_args!("{}", bstr::BStr::new(err.slice())),
                        );
                        return Err(bun_bundler::Error::BuildFailed);
                    }
                }
            }
            _ => options::CompileTargetBuiltins::Host,
        };

        // A program that is compiled ahead of time runs the files that `bun run` runs.
        let is_aot = config.compile.as_ref().is_some_and(|it| it.aot.is_some());
        if !transpiler.options.production {
            transpiler
                .options
                .conditions
                .append_slice(&[b"development"]);
        } else if !is_aot && transpiler.implies_production_condition() {
            transpiler.options.conditions.append_slice(&[b"production"]);
            // For the type checker, which resolves imports by itself.
            if transpiler.checks_types_with_production_condition(has_plugins) {
                transpiler
                    .options
                    .custom_conditions
                    .push(Box::from(&b"production"[..]));
            }
        }
        if let Some(declarations) = declarations {
            declarations
                .conditions
                .clone_from(&transpiler.options.custom_conditions);
        }
        // `transpiler.env` is the dotenv loader installed by
        // `Transpiler::init`; non-null and valid for `'a`.
        transpiler.resolver.env_loader = NonNull::new(transpiler.env);
        // `Resolver.opts` is the resolver-crate subset
        // — re-project from the now-mutated `transpiler.options`.
        transpiler.sync_resolver_opts();
        Ok(config)
    }

    fn run(
        mut self: Box<Self>,
        ticket: jsc::Ticket,
        seat: &bundle_thread::Seat,
        generation: bun_core::Generation,
    ) {
        let heap = Arena::new();
        let mut ast_memory_store = bun_ast::ASTMemoryAllocator::default();
        // Declared here so that it drops after `ticket.post`.
        let mut transpiler = None;
        let _ast_scope = ast_memory_store.enter();

        if seat.has_turn() {
            let event_loop = bun_event_loop::AnyEventLoop::default();
            self.result = self.build(
                &mut transpiler,
                &heap,
                &event_loop,
                &ticket,
                seat,
                generation,
            );
        }

        // It knows a source by its address, and the log outlives the sources.
        self.log.line_column_tracker.set(None);
        // Without the turn, what the checker has emitted is another build's.
        if let Some(declarations) = self.declarations.take()
            && seat.has_turn()
        {
            self.add_declarations(&declarations);
        }
        ticket.post(ConcurrentTask::create_boxed(self));
        // Before the locals drop: the VM does not wait for them.
        drop(ticket);
    }

    fn transform_options(config: &JSBundlerConfig) -> api::TransformOptions {
        api::TransformOptions {
            define: if config.define.count() > 0 {
                Some(api::StringMap {
                    keys: config.define.keys().to_vec(),
                    values: config.define.values().to_vec(),
                })
            } else {
                None
            },
            entry_points: config.entry_points.keys().to_vec(),
            target: Some(config.target.to_api()),
            absolute_working_dir: if !config.dir.list.is_empty() {
                Some(Box::from(config.dir.list.as_slice()))
            } else {
                None
            },
            external: config.external.keys().to_vec(),
            loaders: config.loaders.clone(),
            main_fields: Vec::new(),
            extension_order: Vec::new(),
            env_files: Vec::new(),
            conditions: config.conditions.keys().to_vec(),
            // Use the config value, which `configure_bundler` reapplies anyway.
            ignore_dce_annotations: config.ignore_dce_annotations,
            drop: config.drop.keys().to_vec(),
            bunfig_path: Box::default(),
            jsx: Some(config.jsx.clone()),
            tsconfig_raw: config.tsconfig_raw.clone(),
            // Relative to where the entry points are relative to, as for `--tsconfig-override`.
            tsconfig_override: (!config.tsconfig_override.list.is_empty()).then(|| {
                let cwd = match config.dir.list.is_empty() {
                    true => bun_resolver::fs::FileSystem::get().top_level_dir(),
                    false => config.dir.list.as_slice(),
                };
                let path = config.tsconfig_override.list.as_slice();
                resolve_keeping_sep(&[cwd, path]).as_bytes().into()
            }),
            ..Default::default()
        }
    }

    #[optimize(size)]
    fn build<'a>(
        &'a mut self,
        transpiler: &'a mut Option<Transpiler<'a>>,
        heap: &'a Arena,
        event_loop: &'a bun_event_loop::AnyEventLoop,
        ticket: &'a jsc::Ticket,
        seat: &'a bundle_thread::Seat,
        generation: bun_core::Generation,
    ) -> bun_bundler::Result<BuildResult> {
        let log = &self.log;
        if log.has_errors() {
            return Err(bun_bundler::Error::BuildFailed);
        }
        let opts = Self::transform_options(&self.config);
        let env = Some(&raw mut self.env);
        let transpiler = transpiler.insert(Transpiler::init(heap, log, opts, env)?);
        transpiler.options.cli_args = Some(Arc::clone(&self.cli_args));
        let has_plugins = self.plugins.is_some();
        let config = Self::configure_bundler(
            &mut self.config,
            &mut self.declarations,
            transpiler,
            has_plugins,
        )?;
        transpiler.resolver.generation = generation;

        let worker_pool = Some(WorkPool::get());
        let plugins = self.plugins.map(JsPtr::as_non_null);
        let completion = dispatch::CompletionHandle {
            cancelled: &seat.cancelled,
            poster: ticket,
            turn: seat,
            build_id: self.build_id,
        };
        let file_map = (!config.files.map.is_empty()).then_some(&config.files);
        let entry_points: Vec<&[u8]> = config.entry_points.keys().iter().map(|b| &**b).collect();

        if let Some(compile) = &config.compile
            && let Some(aot) = compile.aot.as_deref()
        {
            let bundler = BundlerInputs {
                transpiler,
                arena: heap,
                event_loop,
                worker_pool,
                plugins: plugins.map(|plugins| PluginSetup {
                    plugins,
                    context: self.context,
                    completion,
                }),
                file_map,
            };
            let compiled =
                compile_ahead_of_time::compile(config, compile, aot, &entry_points, bundler);
            return compile_ahead_of_time::finish_compilation(config, compiled, log);
        }

        let mut bv2 = BundleV2::init(transpiler, None, heap, event_loop, worker_pool, heap);
        bv2.plugins = plugins;
        bv2.plugin_context = self.context;
        bv2.completion = Some(completion);
        bv2.file_map = file_map;

        bv2.run_from_js_in_new_thread(&entry_points)
    }
}

impl BoxedTask for JSBundleCompletionTask {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::JSBundleCompletionTask;
    fn release_unrun(self: Box<Self>) {
        let _ = self.finish(Delivery::Abandon);
    }
    /// The context whose script called `Bun.build`.
    fn context(&self) -> bun_event_loop::ContextId {
        self.context
    }
}
