pub mod plugins;

mod assets;
mod components;
mod css_modules;
mod data_loaders;
pub(crate) mod data_values;
mod database_log;
mod defines;
mod metafile;
mod native_plugins;
mod options;
mod output;
mod page_bundles;
mod paths;
mod services;
#[cfg(feature = "test_support")]
pub mod testing;

use crate::bundle_v2::{BundleV2, FileMap, JSBundlerPlugin, dispatch};
use crate::{OutputFile, Transpiler};
use bun_aot::BuildFailed;
use bun_aot::engine::{EngineResult, ExecutableIdentity, TargetImageForm};
use bun_aot::module_list::ModuleList;
use bun_aot::report::SourceTexts;
use bun_aot::statistics::{Stage, Statistics};
use bun_ast::Log;
use bun_options_types::aot_options::AotOptions;
use bun_resolver::package_names::{
    BuildPaths, FurtherPackageName, PackageName, PathAlias, add_hidden_names, add_written_names,
};
use bun_sema_driver::Libs;
use bun_sort::SharedSort;
use core::ptr::NonNull;

pub use database_log::read_database_with_log;
pub use metafile::{MetafileFiles, MetafileOutput, write_metafile, write_metafile_files};
pub use options::expand_entry_points;
use options::{OptionsInput, options_from_bundler, real_file_path};
pub use paths::FileIdentity;
pub use services::FileFinder;
pub use services::FilesForFileSystem;
use services::{BundlerServices, NamesWanted, is_at_or_below};

pub struct PluginSetup<'a> {
    pub plugins: NonNull<JSBundlerPlugin>,
    pub context: bun_event_loop::ContextId,
    pub completion: dispatch::CompletionHandle<'a>,
}

pub struct AotBuildRequest<'r, 'a> {
    pub transpiler: &'a mut Transpiler<'a>,
    pub entry_points: &'r [&'r [u8]],
    pub assets: &'r [Box<[u8]>],
    pub options: &'r AotOptions,
    pub executable_identity: ExecutableIdentity,
    pub image_form: Option<TargetImageForm>,
    pub module_prefix: &'r [u8],
    /// The absolute path of the executable that the build writes.
    pub outfile: Option<&'r [u8]>,
    /// The real path of the file that the executable replaces, if any.
    pub replaced_file: Option<&'r [u8]>,
    pub arena: &'a bun_alloc::Arena,
    pub event_loop: &'a bun_event_loop::AnyEventLoop,
    pub worker_pool: Option<&'a bun_threading::ThreadPool>,
    pub plugins: Option<PluginSetup<'a>>,
    pub file_map: Option<&'a FileMap>,
    pub typescript_libs: Libs<'r>,
}

pub struct AotEntryPoint {
    pub source_path: Vec<u8>,
    pub module_path: Vec<u8>,
}

pub struct AotBuild {
    /// `Compilation::root_folders_spelled`
    pub root_folders_spelled: Vec<u8>,
    /// `Compilation::levels_above_root`
    pub levels_above_root: usize,
    /// `Compilation::holds_source_paths`
    pub holds_source_paths: bool,
    pub names_plugin: bool,
    /// `Compilation::names_added_to_builtins`
    pub names_added_to_builtins: Vec<(u32, Vec<u8>)>,
    /// `Compilation::importers`
    pub importers: Vec<(Vec<u8>, Vec<u8>)>,
    /// `Resolver::find_further_package_names`
    pub further_package_names: Vec<FurtherPackageName>,
    /// `CompiledProgram::refused_data`
    pub refused_data: Vec<u8>,
    pub files_for_file_system: FilesForFileSystem,
    /// Whether `AotBuildRequest::replaced_file` is a source of the program or an embedded file.
    pub is_source_replaced: bool,
    /// `CompiledProgram::loaders_given_to_build`
    pub loaders_given_to_build: Vec<u8>,
    pub output_files: Vec<OutputFile>,
    pub engine: EngineResult,
    /// `Compilation::starts_workers_from_unseen_code`
    pub starts_workers_from_unseen_code: bool,
    pub entry_points: Vec<AotEntryPoint>,
    pub root_directory: Vec<u8>,
    /// The paths of `modules` start here.
    pub working_directory: Vec<u8>,
    /// A file is named in `modules` by the path that led to it, not by its real one.
    pub preserves_symlinks: bool,
    /// The names of packages that lead to entry points. The positions are those in `entry_points`.
    pub package_names: Vec<PackageName>,
    /// "paths" and "baseUrl" of the tsconfig.json files of the program.
    pub path_aliases: Vec<PathAlias>,
    pub texts: SourceTexts,
    pub statistics: Statistics,
    /// For a build that writes a metafile.
    pub modules: Option<ModuleList>,
}

pub struct AotBuildFailure {
    pub stage: Option<Stage>,
    pub is_internal_error: bool,
    pub statistics: Statistics,
}

/// `bunfig_files`, and the `.env` files that the value of a variable which the build replaces is made of. By
/// their paths from the working directory, with their sizes.
fn list_settings_files(
    transpiler: &Transpiler<'_>,
    bunfig_files: &[Box<[u8]>],
) -> Vec<(Vec<u8>, u64)> {
    let (env, options) = (transpiler.env(), &transpiler.options);
    let files = options.define.inlined_variables.iter();
    let files = files.flat_map(|name| env.files_of_variable(name));
    let mut files: Vec<&[u8]> = files.map(|file| &**file).collect();
    files.shared_sort();
    files.dedup();
    files.extend(bunfig_files.iter().map(|file| &**file));
    let working_directory = crate::bun_fs::FileSystem::get().top_level_dir();
    let working_directory = bun_paths::without_trailing_sep(working_directory);
    let files = files.iter().filter_map(|file| {
        let path = bun_paths::Path::resolve(&[working_directory, file]).to_vec();
        let real_path = (!options.preserve_symlinks).then(|| real_file_path(&path));
        let path = real_path.flatten().unwrap_or(path);
        describe_file(working_directory, &path)
    });
    files.collect()
}

/// Its path from the working directory, and its size.
fn describe_file(working_directory: &[u8], path: &[u8]) -> Option<(Vec<u8>, u64)> {
    let stat = bun_sys::stat(&bun_core::ZBox::from_bytes(path)).ok()?;
    let name = bun_paths::Path::relative(working_directory, path).into_portable();
    Some((name.to_vec(), stat.st_size as u64))
}

pub fn build(request: AotBuildRequest<'_, '_>) -> Result<AotBuild, AotBuildFailure> {
    let AotBuildRequest {
        transpiler,
        entry_points,
        assets,
        options: aot,
        executable_identity,
        image_form,
        module_prefix,
        outfile,
        replaced_file,
        arena,
        event_loop,
        worker_pool,
        plugins,
        file_map,
        typescript_libs,
    } = request;
    let log = transpiler.log();
    let settings_files = match transpiler.options.metafile {
        true => list_settings_files(transpiler, &aot.bunfig_files),
        false => Vec::new(),
    };

    if let Some(outfile) = outfile {
        transpiler.resolver.pass_over_outfile(outfile);
    }
    let is_root_written = !transpiler.options.root_dir.is_empty();
    let input = OptionsInput {
        bundle_options: &transpiler.options,
        entry_points,
        assets,
        aot,
        executable_identity,
        image_form,
        module_prefix,
        typescript_libs,
        file_map,
        working_directory: crate::bun_fs::FileSystem::get().top_level_dir(),
        node_path: transpiler.env().get(b"NODE_PATH"),
    };
    let Some(mut options) = options_from_bundler(&input, log) else {
        return Err(AotBuildFailure {
            stage: None,
            is_internal_error: false,
            statistics: Statistics::default(),
        });
    };
    // In place, a package that is left on disk imports the compiled files of the others.
    if aot.runs_in_place && !aot.runs_tests && !transpiler.options.external.node_modules.is_empty()
    {
        let names = transpiler.resolver.find_dependencies_of_external_packages();
        options.code.packages_shared_with_disk = names;
    }
    transpiler.options.root_dir = Box::from(&options.paths.root_directory[..]);
    transpiler
        .resolver
        .opts
        .root_dir
        .clone_from(&transpiler.options.root_dir);

    let mut bundle = BundleV2::init_without_starting_threads(
        transpiler,
        None,
        arena,
        event_loop,
        worker_pool,
        arena,
    );
    bundle.file_map = file_map;
    if let Some(setup) = plugins {
        bundle.plugins = Some(setup.plugins);
        bundle.plugin_context = setup.context;
        bundle.completion = Some(setup.completion);
    }

    let working_directory = crate::bun_fs::FileSystem::get().top_level_dir();
    let working_directory = bun_paths::without_trailing_sep(working_directory);
    let assets_by_absolute_paths = assets
        .iter()
        .map(|asset| {
            let path = paths::absolute_path(working_directory, asset);
            bun_paths::without_trailing_sep(&path).to_vec()
        })
        .collect();
    // `options::root_directory` widens a root that nobody wrote to the assets below the working directory.
    let root_directory = &options.paths.root_directory[..];
    let is_root_widened = !is_root_written && is_at_or_below(root_directory, working_directory);
    let assets_root = match is_root_widened {
        true => working_directory.to_vec(),
        false => root_directory.to_vec(),
    };
    let services = BundlerServices::new(
        NonNull::from(&mut *bundle).cast(),
        module_prefix,
        &aot.user_defined_names,
        NamesWanted {
            runs_in_place: aot.runs_in_place,
            loads_code_from_disk: aot.loads_code_from_disk,
            root_directory: Box::from(&options.paths.root_directory[..]),
        },
    )
    .with_assets(assets_by_absolute_paths, assets_root);
    let mut said_by_compiler = Log::init();
    let result = bun_aot::compile(&options, &services, &mut said_by_compiler);
    said_by_compiler.append_to(log);

    let levels_above_root = match &result {
        Ok(compilation) => compilation.levels_above_root,
        Err(_) => 0,
    };
    let refused_names = services.take_refused_names();
    let refused_data = services.take_refused_data();
    let files_for_file_system = services.take_files_for_file_system();
    let found_beside_engine = services.take_names_of_packages();
    let inputs_of_pages = services.take_inputs_of_pages();
    let embedded = services.shut_down();
    let (package_names, path_aliases) = match &result {
        // A program that runs in place asks the disk, and one entry point is loaded by nobody.
        Ok(compilation) if !aot.runs_in_place && compilation.summary.entry_points.len() > 1 => {
            let summary = &compilation.summary;
            let paths = |source_path, public_path| BuildPaths {
                source_path,
                public_path,
            };
            let entry_points = summary.entry_points.iter();
            let entry_points: Vec<BuildPaths<'_>> = entry_points
                .map(|it| paths(&it.source_path, &it.public_path))
                .collect();
            let written = compilation.names_of_worker_files.iter();
            let written: Vec<BuildPaths<'_>> = written
                .map(|it| paths(&it.source_path, &it.public_path))
                .collect();
            let names = found_beside_engine.of_entry_points_and_folders;
            let names = add_written_names(names, &written, &entry_points);
            (names, found_beside_engine.path_aliases)
        }
        Ok(_) | Err(_) => (Vec::new(), Vec::new()),
    };
    let package_names = match &result {
        Ok(_) if !aot.runs_in_place => {
            let names = add_hidden_names(package_names, found_beside_engine.nearer);
            add_hidden_names(names, found_beside_engine.that_lead_outside)
        }
        Ok(_) | Err(_) => package_names,
    };
    // A program that runs in place reads the package.json files itself.
    let package_names = match result.is_ok() && !aot.runs_in_place && !refused_names.is_empty() {
        true => {
            let root = BuildPaths {
                source_path: &options.paths.root_directory,
                public_path: module_prefix,
            };
            let resolver = &mut bundle.transpiler.resolver;
            add_hidden_names(
                package_names,
                resolver.find_hidden_names(&refused_names, root, levels_above_root),
            )
        }
        false => package_names,
    };
    let further_package_names = match &result {
        Ok(_) => found_beside_engine.further,
        Err(_) => Vec::new(),
    };
    let mut further_package_names = further_package_names;
    if let Ok(compilation) = &result {
        let followed = compilation.names_followed.iter();
        further_package_names.extend(followed.map(|name| FurtherPackageName {
            path: name.folder_and_name_as_written.clone(),
            required: name.public_path_for_require.clone(),
            imported: name.public_path_for_import.clone(),
            hides_other_paths: false,
        }));
        further_package_names.shared_sort_by(|a, b| a.path.cmp(&b.path));
    }
    drop(bundle);
    bun_sema_driver::wake_idle_region_threads();

    match result {
        Ok(mut compilation) => {
            let names = output::EntryPointNames {
                module_prefix,
                levels_above_root,
                shown: &options.paths.entry_point_names,
                embedded: &options.paths.entry_point_file_names,
            };
            let is_source_replaced = replaced_file.is_some_and(|replaced| {
                let mut sources = compilation.program_files.iter();
                sources.any(|source| source.source_path == replaced)
                    || embedded.iter().any(|file| &*file.src_path == replaced)
            });
            let prefixed_forms = core::mem::take(&mut compilation.prefixed_forms);
            let mut build = output::finish_build(compilation, &names, embedded);
            if let Some(modules) = &mut build.modules {
                metafile::add_inputs_of_pages(modules, inputs_of_pages);
                modules.add_files(settings_files);
                let embedded = files_for_file_system.implicitly_embedded.iter();
                let embedded = embedded.filter_map(|it| describe_file(working_directory, it));
                modules.add_files(embedded.collect());
            }
            build.is_source_replaced = is_source_replaced;
            build.package_names = package_names;
            build.further_package_names = further_package_names;
            build.refused_data = refused_data;
            build.files_for_file_system = files_for_file_system;
            build.loaders_given_to_build =
                bun_aot::module_keys::encode_loaders_given_to_build(&options.load.loaders);
            build.loaders_given_to_build.extend(prefixed_forms);
            build.path_aliases = path_aliases;
            build.root_directory = options.paths.root_directory;
            build.working_directory = options.load.project_root;
            build.preserves_symlinks = options.code.preserves_symlinks;
            Ok(build)
        }
        Err(BuildFailed {
            stage,
            is_internal_error,
            statistics,
        }) => Err(AotBuildFailure {
            stage: Some(stage),
            is_internal_error,
            statistics,
        }),
    }
}
