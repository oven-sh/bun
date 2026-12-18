use core::ptr::NonNull;

use super::entry_points::{
    EntryPointError, NamedEntryPoint, find_default_entry_point, find_named_entry_point,
    find_package_name, is_script_without_extension,
};
use super::{BundlerInputs, CompileProduct, CompileRequest, ExecutableSettings, RequestOrigin};
use crate::cli::build_command::build_preserves_symlinks;
pub(super) use crate::cli::build_command::compile_outfile;
use crate::cli::build_command::{name_of_program_file, refuse_fast_refresh_in_production};
use crate::cli::command::Context;
use crate::cli::run_compiled;
use bun_aot::report::build_rows::write_note_row;
use bun_bundler::aot::expand_entry_points;
use bun_bundler::options;
use bun_bundler::transpiler::Transpiler;
use bun_core::strings;
use bun_core::{Global, Output, fmt as bun_fmt};
use bun_event_loop::AnyEventLoop;
use bun_js_parser::parser::Runtime;
use bun_options_types::aot_options::CompiledOutput;
use bun_options_types::context::{ContextData, MacroOptions};
use bun_options_types::schema::api;
use bun_resolver::fs::FileSystem;
use bun_standalone_graph::StandaloneModuleGraph::{Flags, RuntimeOptions, target_base_public_path};
use bun_sys::Fd;

pub(crate) const DEFAULT_LIBRARY_OUTDIR: &[u8] = b"dist";

pub(super) struct Configuration<'a> {
    pub(super) transpiler: &'a mut Transpiler<'a>,
    pub(super) arena: &'static bun_alloc::Arena,
    pub(super) outfile: Box<[u8]>,
    pub(super) was_renamed_from_index: bool,
}

pub(super) struct OutputLocation {
    pub(super) root_dir: bun_sys::Dir,
    pub(super) outfile: Vec<u8>,
}

struct ExecutableName {
    outfile: Box<[u8]>,
    was_renamed_from_index: bool,
}

/// Who chooses the name of the output file.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum NamedBy {
    User,
    Build,
}

impl NamedBy {
    /// `outfile`: `--outfile` as it was written.
    pub(super) fn of(outfile: &[u8]) -> NamedBy {
        match compile_outfile(outfile) == outfile {
            true => NamedBy::User,
            false => NamedBy::Build,
        }
    }
}

pub(super) fn use_default_entry_point(ctx: &mut ContextData) {
    if !ctx.args.entry_points.is_empty() {
        return;
    }
    let working_directory = ctx
        .args
        .absolute_working_dir
        .as_deref()
        .expect("Arguments::parse sets the working directory");
    match find_default_entry_point(working_directory) {
        Ok(found) => {
            ctx.args.entry_points = vec![found.path];
            if ctx.bundler_options.outfile.is_empty() {
                ctx.bundler_options.outfile = found.executable_name;
            }
        }
        Err(error) => exit_with_error(&error),
    }
}

/// `bun compile rollup` compiles the file that `bun run rollup` runs.
pub(super) fn use_installed_executable(ctx: &mut ContextData) {
    let Some(written) = ctx.args.entry_points.first_mut() else {
        return;
    };
    let working_directory = ctx
        .args
        .absolute_working_dir
        .as_deref()
        .expect("Arguments::parse sets the working directory");
    match find_named_entry_point(working_directory, written) {
        Ok(NamedEntryPoint::AsWritten) => {}
        Ok(NamedEntryPoint::Library { executable_names }) => {
            note_library_entry_point(written, &executable_names);
        }
        Ok(NamedEntryPoint::SourceFile(path)) => *written = path,
        Ok(NamedEntryPoint::Executable(found)) => {
            note_installed_executable(working_directory, written, &found.path);
            *written = found.path;
            if ctx.bundler_options.outfile.is_empty() {
                ctx.bundler_options.outfile = found.executable_name;
            }
        }
        Err(error) => exit_with_error(&error),
    }
}

#[cold]
pub(super) fn load_script_as_code(ctx: &mut ContextData) {
    let working_directory = ctx
        .args
        .absolute_working_dir
        .as_deref()
        .expect("Arguments::parse sets the working directory");
    let is_script = (ctx.args.entry_points.first())
        .is_some_and(|written| is_script_without_extension(working_directory, written));
    if !is_script {
        return;
    }
    // What `--loader=:tsx` does. `bun run` and `--aot` read such an entry point as TSX too.
    let loaders = ctx.args.loaders.get_or_insert_default();
    if !loaders.extensions.iter().any(|it| it.is_empty()) {
        loaders.extensions.push(Box::default());
        loaders.loaders.push(api::Loader::tsx);
    }
}

#[cold]
fn note_library_entry_point(package_name: &[u8], executable_names: &[Vec<u8>]) {
    let package_name = bstr::BStr::new(package_name);
    if executable_names.is_empty() {
        bun_core::note!(
            "{} has no \"bin\" in its package.json, so this compiles the library that import \"{}\" loads",
            package_name,
            package_name
        );
        return;
    }
    bun_core::note!(
        "{} has no \"bin\" of that name in its package.json, so this compiles the library that import \"{}\" loads. Its \"bin\" has: {}",
        package_name,
        package_name,
        bstr::BStr::new(&executable_names.join(&b", "[..]))
    );
}

#[cold]
fn note_installed_executable(working_directory: &[u8], name: &[u8], path: &[u8]) {
    let shown_path = bun_paths::Path::relative(working_directory, path);
    let mut line = [name, b" is ", &shown_path].concat();
    if let Some(package_name) = find_package_name(path) {
        line.extend_from_slice(b", from the package ");
        line.extend_from_slice(&package_name);
    }
    let mut row = Vec::new();
    let has_colors = Output::enable_ansi_colors_stderr();
    write_note_row("note", &[line], has_colors, &mut row);
    Output::error_writer().write_all(&row);
    Output::flush();
}

#[cold]
fn exit_with_error(error: &EntryPointError) -> ! {
    let mut message = Vec::new();
    error.write_message(&mut message);
    exit_without_entry_point("bun compile", "", &message)
}

#[cold]
pub(super) fn exit_without_entry_point(command: &str, flags: &str, message: &[u8]) -> ! {
    Output::err_generic("{}", (bstr::BStr::new(message),));
    bun_core::pretty_error!(
        "\nUsage:\n  <d>$<r> <b><green>{}<r>{} \\<entrypoint\\> <cyan>[...flags]<r>\n\nTo see full documentation:\n  <d>$<r> <b><green>{}<r> --help\n",
        command,
        flags,
        command
    );
    Output::flush();
    Global::exit(1);
}

fn add_target_defines(ctx: &mut ContextData) {
    let compile_target = &ctx.bundler_options.compile_target;
    let compile_define_keys = compile_target.define_keys();
    let compile_define_values = compile_target.define_values();

    if let Some(define) = ctx.args.define.as_mut() {
        let mut keys: Vec<Box<[u8]>> =
            Vec::with_capacity(compile_define_keys.len() + define.keys.len());
        keys.extend(compile_define_keys.iter().map(|s| Box::<[u8]>::from(*s)));
        keys.append(&mut define.keys);
        let mut values: Vec<Box<[u8]>> =
            Vec::with_capacity(compile_define_values.len() + define.values.len());
        values.extend(compile_define_values.iter().map(|s| Box::<[u8]>::from(*s)));
        values.append(&mut define.values);

        define.keys = keys;
        define.values = values;
    } else {
        ctx.args.define = Some(api::StringMap {
            keys: compile_define_keys
                .iter()
                .map(|s| Box::<[u8]>::from(*s))
                .collect(),
            values: compile_define_values
                .iter()
                .map(|s| Box::<[u8]>::from(*s))
                .collect(),
        });
    }
}

pub(super) fn configure<'a>(
    ctx: Context<'_>,
    named_by: NamedBy,
) -> Result<Configuration<'a>, crate::Error> {
    if let Some(aot) = ctx.bundler_options.aot.as_mut() {
        let user_defines = ctx.args.define.as_ref();
        aot.user_defined_names = user_defines.map_or(Vec::new(), |define| define.keys.clone());
        let bunfig_files = [&ctx.file_with_defines, &ctx.file_with_loaders];
        aot.bunfig_files = bunfig_files.into_iter().flatten().cloned().collect();
    }
    // A test may redefine `process.platform` to take the path of another platform.
    let aot = ctx.bundler_options.aot.as_ref();
    if !aot.is_some_and(|aot| aot.runs_tests) {
        add_target_defines(ctx);
    }

    if let Some(aot) = ctx.bundler_options.aot.as_mut()
        && aot.runs_in_place
        && ctx
            .args
            .tsconfig_override
            .as_deref()
            .is_some_and(|path| !bun_sys::exists(path))
    {
        aot.missing_tsconfig_override = ctx.args.tsconfig_override.take();
    }
    let reads_no_configuration = (ctx.bundler_options.aot.as_ref())
        .is_some_and(|aot| aot.missing_tsconfig_override.is_some());

    let arena: &'static bun_alloc::Arena = crate::cli::cli_arena();
    let this_transpiler = arena.alloc(Transpiler::init(arena, ctx.log, ctx.args.clone(), None)?);
    if reads_no_configuration {
        this_transpiler.options.load_tsconfig_json = false;
        this_transpiler.resolver.opts.load_tsconfig_json = false;
    }
    bun_core::asan::register_root_region(
        std::ptr::from_ref::<Transpiler>(this_transpiler).cast(),
        core::mem::size_of::<Transpiler>(),
    );

    find_preloads_with_backslash(ctx, this_transpiler);
    expand_entry_patterns(this_transpiler);
    add_addons_among_assets(ctx, this_transpiler);
    let first_entry_point: Box<[u8]> = this_transpiler
        .options
        .entry_points
        .first()
        .cloned()
        .unwrap_or_default();

    apply_bundler_options(ctx, this_transpiler);
    let name = name_executable(ctx, this_transpiler, &first_entry_point, named_by);
    resolve_root_directory(ctx, this_transpiler);
    finish(ctx, this_transpiler)?;

    Ok(Configuration {
        transpiler: this_transpiler,
        arena,
        outfile: name.outfile,
        was_renamed_from_index: name.was_renamed_from_index,
    })
}

/// A preload is named like an import, where `\` is `/`. In an entry point it is not.
fn find_preloads_with_backslash(ctx: &ContextData, this_transpiler: &mut Transpiler<'_>) {
    for entry in this_transpiler.options.entry_points.iter_mut() {
        if cfg!(windows) || !strings::contains_char(entry, b'\\') || !ctx.preloads.contains(entry) {
            continue;
        }
        let directory = FileSystem::get().top_level_dir();
        let resolver = &mut this_transpiler.resolver;
        if let Ok(found) = resolver.resolve(directory, entry, bun_ast::ImportKind::Stmt)
            && bun_paths::is_absolute(found.path_pair.primary.text())
        {
            *entry = found.path_pair.primary.text().into();
        }
    }
}

fn expand_entry_patterns(this_transpiler: &mut Transpiler<'_>) {
    // After a failure the patterns stay as written: the build expands them again and reports it.
    let unreported = bun_ast::Log::init();
    let expanded = expand_entry_points(
        &this_transpiler.options.entry_points,
        FileSystem::get().top_level_dir(),
        run_compiled::files_in_memory(),
        &unreported,
    );
    if let Some(expanded) = expanded {
        this_transpiler.options.entry_points =
            expanded.into_iter().map(Vec::into_boxed_slice).collect();
    }
}

/// A native addon among the assets is a further entry point.
fn add_addons_among_assets(ctx: &ContextData, this_transpiler: &mut Transpiler<'_>) {
    let working_directory = FileSystem::get().top_level_dir();
    let unreported = bun_ast::Log::init();
    let mut addons: Vec<Vec<u8>> = Vec::new();
    for asset in &ctx.bundler_options.compile_assets {
        let asset = bun_paths::without_trailing_sep(asset);
        if asset.ends_with(b".node") {
            addons.push(asset.to_vec());
            continue;
        }
        let in_folder = [[asset, b"/**/*.node"].concat()];
        let found = expand_entry_points(&in_folder, working_directory, None, &unreported);
        addons.extend(found.unwrap_or_default());
    }
    if addons.is_empty() {
        return;
    }
    let written = this_transpiler
        .options
        .entry_points
        .iter()
        .map(|path| path.to_vec());
    let all: Vec<Vec<u8>> = written.chain(addons).collect();
    let in_memory = run_compiled::files_in_memory();
    if let Some(distinct) = expand_entry_points(&all, working_directory, in_memory, &unreported) {
        this_transpiler.options.entry_points =
            distinct.into_iter().map(Vec::into_boxed_slice).collect();
    }
}

fn apply_bundler_options(ctx: &ContextData, this_transpiler: &mut Transpiler<'_>) {
    this_transpiler.options.source_map = options::SourceMapOption::from_api(ctx.args.source_map);

    this_transpiler.options.compile_mode = options::CompileMode::Executable;

    let outfile: &[u8] = &ctx.bundler_options.outfile;

    this_transpiler.options.supports_multiple_outputs = outfile.is_empty();

    this_transpiler
        .options
        .public_path
        .clone_from(&ctx.bundler_options.public_path);
    this_transpiler
        .options
        .entry_naming
        .clone_from(&ctx.bundler_options.entry_naming);
    this_transpiler
        .options
        .chunk_naming
        .clone_from(&ctx.bundler_options.chunk_naming);
    this_transpiler
        .options
        .asset_naming
        .clone_from(&ctx.bundler_options.asset_naming);
    this_transpiler.options.react_fast_refresh = ctx.bundler_options.react_fast_refresh;
    this_transpiler.options.react_compiler = if ctx.bundler_options.react_compiler {
        if this_transpiler.options.target.is_server_side() {
            bun_ast::runtime::ReactCompilerMode::Ssr
        } else {
            bun_ast::runtime::ReactCompilerMode::Client
        }
    } else {
        bun_ast::runtime::ReactCompilerMode::Disabled
    };
    // `bun test --aot` compiles the components that `bun test` compiles, the same way.
    let runs_tests = (ctx.bundler_options.aot.as_ref()).is_some_and(|aot| aot.runs_tests);
    if let Some(scope) = (ctx.test_options.react_compiler.as_ref()).filter(|_| runs_tests) {
        this_transpiler.options.react_compiler = bun_ast::runtime::ReactCompilerMode::Client;
        this_transpiler.options.react_compiler_filter =
            Some(crate::cli::test_command::react_compiler_filter(
                scope,
                FileSystem::get().top_level_dir(),
            ));
    }
    this_transpiler.options.inline_entrypoint_import_meta_main =
        ctx.bundler_options.inline_entrypoint_import_meta_main;
    this_transpiler.options.code_splitting = ctx.bundler_options.code_splitting;
    this_transpiler.options.split_require = ctx.bundler_options.split_require;
    this_transpiler.options.minify_syntax = ctx.bundler_options.minify_syntax;
    this_transpiler.options.minify_restructure = ctx.bundler_options.minify_restructure;
    this_transpiler.options.minify_whitespace = ctx.bundler_options.minify_whitespace;
    this_transpiler.options.minify_identifiers = ctx.bundler_options.minify_identifiers;
    this_transpiler.options.keep_names = ctx.bundler_options.keep_names;
    this_transpiler.options.tree_shaking_override = ctx.bundler_options.tree_shaking;
    this_transpiler.options.emit_dce_annotations = ctx.bundler_options.emit_dce_annotations;
    this_transpiler.options.deprecated_namespace_object_setters =
        ctx.bundler_options.deprecated_namespace_object_setters;
    this_transpiler.options.ignore_dce_annotations = ctx.bundler_options.ignore_dce_annotations;

    this_transpiler.options.banner =
        std::borrow::Cow::Owned(ctx.bundler_options.banner.clone().into_vec());
    this_transpiler.options.footer =
        std::borrow::Cow::Owned(ctx.bundler_options.footer.clone().into_vec());
    this_transpiler.options.output = ctx.bundler_options.output;
    this_transpiler.options.drop = ctx.args.drop.clone().into();
    this_transpiler
        .options
        .drop_labels
        .clone_from(&ctx.bundler_options.drop_labels);
    {
        let flags: Vec<&[u8]> = ctx.args.feature_flags.iter().map(|s| &**s).collect();
        this_transpiler.options.bundler_feature_flags =
            Runtime::Features::init_bundler_feature_flags(&flags);
    }

    this_transpiler.options.allow_unresolved =
        if let Some(a) = ctx.bundler_options.allow_unresolved.as_ref() {
            options::AllowUnresolved::from_strings(a.clone().into_boxed_slice(), |p, s| {
                bun_glob::r#match(p, s).matches()
            })
        } else {
            options::AllowUnresolved::All
        };
    this_transpiler.options.css_chunking = ctx.bundler_options.css_chunking;
    this_transpiler.options.css_target =
        crate::cli::arguments::css_target(&ctx.bundler_options.css_target);
    this_transpiler.options.min_chunk_size = ctx.bundler_options.min_chunk_size;
    this_transpiler.options.module_preload = ctx.bundler_options.module_preload;
    this_transpiler.options.metafile =
        !ctx.bundler_options.metafile.is_empty() || !ctx.bundler_options.metafile_md.is_empty();

    this_transpiler
        .options
        .output_dir
        .clone_from(&ctx.bundler_options.outdir);
    this_transpiler.options.output_format = ctx.bundler_options.output_format;

    if ctx.bundler_options.output_format == options::OutputFormat::InternalBakeDev {
        this_transpiler.options.tree_shaking = false;
    }

    this_transpiler.options.bytecode = false;
}

fn name_executable(
    ctx: &ContextData,
    this_transpiler: &mut Transpiler<'_>,
    first_entry_point: &[u8],
    named_by: NamedBy,
) -> ExecutableName {
    let compile_target = &ctx.bundler_options.compile_target;
    let mut outfile: &[u8] = &ctx.bundler_options.outfile;
    let mut was_renamed_from_index = false;

    if ctx.bundler_options.transform_only {
        bun_core::pretty_errorln!("<r><red>error<r><d>:<r> --compile does not support --no-bundle");
        Global::exit(1);
    }

    if !ctx.bundler_options.outdir.is_empty() {
        bun_core::pretty_errorln!("<r><red>error<r><d>:<r> cannot use --compile with --outdir");
        Global::exit(1);
    }

    // The runtime does not read the source map comment, so every kind of map becomes `external`.
    if this_transpiler.options.source_map != options::SourceMapOption::None {
        this_transpiler.options.source_map = options::SourceMapOption::External;
    }

    let base_public_path = target_base_public_path(compile_target.os);

    this_transpiler.options.public_path = base_public_path.into();

    if outfile.is_empty() {
        outfile = bun_paths::basename(first_entry_point);
        let ext = bun_paths::extension(outfile);
        if !ext.is_empty() {
            outfile = &outfile[0..outfile.len() - ext.len()];
        }

        if outfile == b"index" {
            outfile =
                bun_paths::basename(bun_paths::dirname(first_entry_point).unwrap_or(b"index"));
            was_renamed_from_index = outfile != b"index";
        }

        if outfile == b"bun" {
            outfile = bun_paths::basename(bun_paths::dirname(first_entry_point).unwrap_or(b"bun"));
        }
    }

    let output = (ctx.bundler_options.aot.as_ref()).map_or_default(|aot| aot.output);
    let program_file;
    if (output, named_by) == (CompiledOutput::ProgramFile, NamedBy::Build) {
        program_file = name_of_program_file(outfile);
        outfile = &program_file;
        was_renamed_from_index = false;
    }

    if output == CompiledOutput::WithRuntime && (outfile == b"bun" || outfile == b"bunx") {
        bun_core::pretty_errorln!(
            "<r><red>error<r><d>:<r> cannot use --compile with an output file named 'bun' because bun won't realize it's a standalone executable. Please choose a different name for --outfile"
        );
        Global::exit(1);
    }

    this_transpiler.options.compile_entry_point_name =
        bun_paths::basename(compile_outfile(outfile)).into();

    ExecutableName {
        outfile: outfile.into(),
        was_renamed_from_index,
    }
}

fn resolve_root_directory(ctx: &ContextData, this_transpiler: &mut Transpiler<'_>) {
    let path: &[u8] = &ctx.bundler_options.root_dir;
    if path.is_empty() {
        // The build derives it from the entry points, once their patterns are expanded.
        this_transpiler.options.root_dir = Box::default();
        return;
    }

    let dir = match bun_sys::open_dir_at(Fd::cwd(), path) {
        Ok(d) => bun_sys::Dir { fd: d },
        Err(err) => {
            bun_core::pretty_errorln!(
                "<r><red>error<r><d>:<r> could not open the root directory {}: {}",
                bun_fmt::quote(path),
                bstr::BStr::new(err.name()),
            );
            Global::exit(1);
        }
    };

    let mut src_root_dir_buf = bun_paths::path_buffer_pool::get();
    let src_root_dir: &[u8] = match bun_sys::get_fd_path(dir.fd, &mut src_root_dir_buf) {
        Ok(p) => &*p,
        Err(err) => {
            bun_core::pretty_errorln!(
                "<r><red>error<r><d>:<r> could not resolve the root directory {}: {}",
                bun_fmt::quote(path),
                bstr::BStr::new(err.name()),
            );
            Global::exit(1);
        }
    };

    this_transpiler.options.root_dir = src_root_dir.into();
}

fn finish(ctx: &ContextData, this_transpiler: &mut Transpiler<'_>) -> Result<(), crate::Error> {
    this_transpiler.options.code_splitting = ctx.bundler_options.code_splitting;

    this_transpiler.options.env.behavior = ctx.bundler_options.env_behavior;
    this_transpiler
        .options
        .env
        .prefix
        .clone_from(&ctx.bundler_options.env_prefix);

    this_transpiler.set_node_env_of_process(ctx.bundler_options.node_env);
    this_transpiler.configure_defines()?;
    this_transpiler.configure_from_tsconfig();
    refuse_fast_refresh_in_production(&this_transpiler.options);

    this_transpiler.options.compile_target_builtins = options::CompileTargetBuiltins::Host;

    if !this_transpiler.options.production {
        this_transpiler
            .options
            .conditions
            .append_slice(&[b"development" as &[u8]]);
    }

    let runs_in_place = (ctx.bundler_options.aot.as_ref()).is_some_and(|aot| aot.runs_in_place);
    this_transpiler.options.preserve_symlinks = !runs_in_place && build_preserves_symlinks(ctx);

    this_transpiler.sync_resolver_opts();
    this_transpiler.resolver.env_loader = NonNull::new(this_transpiler.env);

    if runs_in_place {
        let preserves_symlinks = match this_transpiler.env().get(b"NODE_PRESERVE_SYMLINKS") {
            Some(value) => value == b"1",
            None => ctx.args.preserve_symlinks == Some(true),
        };
        this_transpiler.resolver.opts.preserve_symlinks = preserves_symlinks;
    }

    if this_transpiler.builds_for_production() {
        this_transpiler.options.jsx.development = false;
        this_transpiler.resolver.opts.jsx.development = false;
    }

    match &ctx.debug.macros {
        MacroOptions::Disable => {
            this_transpiler.options.no_macros = true;
        }
        MacroOptions::Map(macros) => {
            use bun_resolver::package_json::{
                MacroImportReplacementMap as ResolverInner, MacroMap as ResolverMacroMap,
            };
            let mut remap = ResolverMacroMap::default();
            for (pkg, imports) in macros.iter() {
                let mut inner = ResolverInner::default();
                for (name, path) in imports.iter() {
                    inner.insert(name, Box::<[u8]>::from(path.as_ref()));
                }
                remap.insert(pkg, inner);
            }
            this_transpiler.options.macro_remap = remap;
        }
        MacroOptions::Unspecified => {}
    }

    Ok(())
}

pub(super) fn request_from_context<'r, 'a>(
    ctx: &'r mut ContextData,
    configuration: Configuration<'a>,
    event_loop: &'a AnyEventLoop,
    product: CompileProduct<'r>,
    root_dir: Fd,
    origin: RequestOrigin,
) -> CompileRequest<'r, 'a> {
    let Configuration {
        transpiler, arena, ..
    } = configuration;
    let entry_points = transpiler.options.entry_points.iter();
    let entry_points: &'static [&'static [u8]] = arena.alloc_slice_fill_iter(
        entry_points.map(|path| -> &'static [u8] { arena.alloc_slice_copy(&path[..]) }),
    );
    let embeds_source_maps = transpiler.options.source_map != options::SourceMapOption::None;
    let env = transpiler.env;

    CompileRequest {
        origin,
        product,
        options: ctx
            .bundler_options
            .aot
            .as_deref()
            .expect("the caller compiles ahead of time"),
        entry_points,
        bundler: Some(BundlerInputs {
            transpiler,
            arena,
            event_loop,
            worker_pool: None,
            plugins: None,
            file_map: run_compiled::files_in_memory(),
        }),
        executable: ExecutableSettings {
            target: &ctx.bundler_options.compile_target,
            executable_path: ctx.bundler_options.compile_executable_path.as_deref(),
            root_dir,
            env,
            windows: &ctx.bundler_options.windows,
            exec_argv: ctx
                .bundler_options
                .compile_exec_argv
                .as_deref()
                .unwrap_or(b""),
            flags: {
                let mut flags = Flags::default();
                if !ctx.bundler_options.compile_autoload_dotenv {
                    flags |= Flags::DISABLE_DEFAULT_ENV_FILES;
                }
                if !ctx.bundler_options.compile_autoload_bunfig {
                    flags |= Flags::DISABLE_AUTOLOAD_BUNFIG;
                }
                // Code from disk finds what it imports as under `bun run`: by the package.json and tsconfig.json files that lie there.
                let aot = ctx.bundler_options.aot.as_ref();
                let loads_code_from_disk = aot.is_some_and(|aot| aot.loads_code_from_disk);
                let autoloads_tsconfig = ctx.bundler_options.compile_autoload_tsconfig;
                if !autoloads_tsconfig.unwrap_or(loads_code_from_disk) {
                    flags |= Flags::DISABLE_AUTOLOAD_TSCONFIG;
                }
                // An executable compiled in place looks on the disk for a name that is put together at run time, as `bun run` does: by the package.json of the package.
                let runs_in_place = aot.is_some_and(|aot| aot.runs_in_place);
                let autoloads_package_json = ctx.bundler_options.compile_autoload_package_json;
                if !autoloads_package_json.unwrap_or(loads_code_from_disk) && !runs_in_place {
                    flags |= Flags::DISABLE_AUTOLOAD_PACKAGE_JSON;
                }
                flags
            },
            runtime_options: RuntimeOptions {
                jit_policy: ctx.bundler_options.compile_jit_policy,
            },
            assets: &ctx.bundler_options.compile_assets,
            metafiles: [
                &ctx.bundler_options.metafile,
                &ctx.bundler_options.metafile_md,
            ],
            embeds_source_maps,
        },
        log: ctx.log,
    }
}

pub(super) fn output_location(
    outfile: &[u8],
    was_renamed_from_index: bool,
    extension: &[u8],
) -> OutputLocation {
    let mut output_dir: &[u8] = b"";
    if !outfile.is_empty() {
        output_dir = bun_paths::dirname(outfile).unwrap_or(b".");
    }

    let root_path: &[u8] = output_dir;

    let root_dir = if root_path.is_empty() || root_path == b"." {
        bun_sys::Dir::cwd()
    } else {
        match bun_sys::Dir::cwd().make_open_path(root_path, Default::default()) {
            Ok(d) => d,
            Err(err) => {
                Output::err(
                    err,
                    "could not open output directory {}",
                    (bun_fmt::quote(root_path),),
                );
                Global::exit(1);
            }
        }
    };

    let mut outfile = compile_outfile(outfile);

    let outfile_owned: Vec<u8>;
    if !outfile.ends_with(extension) {
        outfile_owned = [outfile, extension].concat();
        outfile = &outfile_owned;
    } else if was_renamed_from_index && outfile != b"index" {
        // A directory of that name would fail the write with EISDIR.
        let path = bun_paths::Path::from(outfile);
        if bun_sys::directory_exists_at(root_dir.fd, &path).unwrap_or(false) {
            outfile = b"index";
        }
    }

    OutputLocation {
        outfile: outfile.to_vec(),
        root_dir,
    }
}
