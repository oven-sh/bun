use std::io::Write as _;

use crate::cli::command::{Context, HotReload};
use bun_bundler::bundle_v2::{self, BundleV2};
use bun_bundler::linker_context::metafile_builder as MetafileBuilder;
use bun_bundler::options;
use bun_bundler::transpiler;
use bun_core::env::OperatingSystem;
use bun_core::strings;
use bun_core::{Global, Output, fmt as bun_fmt};
use bun_js_parser::parser::Runtime;
use bun_options_types::context::MacroOptions;
use bun_options_types::schema::api;
use bun_resolver::package_json::Package;
use bun_sys::{self, Fd};

extern crate bun_standalone_graph as bun_standalone_module_graph;

/// `start_time` accessor — the
/// single backing `OnceLock` lives in `bun_core` (written once in `Cli::start`).
#[inline]
fn cli_start_time() -> i128 {
    crate::cli::start_time()
}

pub(crate) fn has_only_html_entry_points(entry_points: &[Box<[u8]>]) -> bool {
    !entry_points.is_empty() && entry_points.iter().all(|path| path.ends_with(b".html"))
}

pub(crate) struct BuildCommand;

impl BuildCommand {
    /// `bun build` subcommand entry point.
    ///
    /// Marked `#[cold]` + `#[inline(never)]` so the linker keeps this large
    /// body out of the hot run of `.text` that the cold-start arg-parse /
    /// dispatch working set lives in. `bun .` (the default `run` command)
    /// never reaches here, so paging this in on startup is pure waste; this
    /// finishes what `perf(clap): mark cold-command param tables cold` started
    /// (those moved the tables, not the bodies).
    #[cold]
    #[inline(never)]
    pub(crate) fn exec(
        ctx: Context,
        fetcher: Option<&mut bundle_v2::DependenciesScanner<'_>>,
    ) -> Result<(), crate::Error> {
        Global::configure_allocator(Global::AllocatorConfiguration {
            long_running: true,
            ..Default::default()
        });
        let log = ctx.log;
        // SAFETY: `ctx.log` is a long-lived `*mut Log` set up during CLI init
        // and never freed for the duration of the command body.
        let log_ref: &mut bun_ast::Log = unsafe { &mut *log };
        let user_requested_browser_target =
            ctx.args.target.is_some() && ctx.args.target.unwrap() == api::Target::Browser;
        if ctx.bundler_options.compile || ctx.bundler_options.bytecode {
            // set this early so that externals are set up correctly and define is right
            ctx.args.target = Some(api::Target::Bun);
        }

        if ctx.bundler_options.bake {
            return crate::bake::production::build_command(ctx);
        }

        if fetcher.is_some() {
            ctx.args.packages = Some(api::PackagesMode::External);
            ctx.bundler_options.compile = false;
        }

        if ctx.bundler_options.library {
            super::compile_command::configure_library(ctx);
        }

        if ctx.bundler_options.compile && ctx.bundler_options.aot.is_some() {
            if !(user_requested_browser_target
                && has_only_html_entry_points(&ctx.args.entry_points))
            {
                return super::compile_command::CompileCommand::exec(ctx);
            }
            ctx.bundler_options.aot = None;
        }

        let compile_target = &ctx.bundler_options.compile_target;

        if ctx.bundler_options.compile {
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

        // Note: `Transpiler::init` now takes an arena. Process-lifetime —
        // `exec` never returns until process exit (`exit_or_watch` diverges),
        // so use the shared CLI arena instead of allocating a fresh one.
        let arena: &'static bun_alloc::Arena = crate::cli::cli_arena();
        // In the arena: `exec` diverges, so it is never dropped.
        let this_transpiler: &mut transpiler::Transpiler<'static> = arena.alloc(
            transpiler::Transpiler::init(arena, log, ctx.args.clone(), None)?,
        );
        bun_core::asan::register_root_region(
            std::ptr::from_ref::<transpiler::Transpiler>(this_transpiler).cast(),
            core::mem::size_of::<transpiler::Transpiler>(),
        );
        if let Some(fetch) = &fetcher {
            this_transpiler
                .options
                .entry_points
                .clone_from(&fetch.entry_points);
            // resolver.opts is a distinct subset type; entry_points / IMRE live
            // only on the bundler-side options struct (resolver never reads them).
            this_transpiler.options.ignore_module_resolution_errors = true;
        }

        if ctx.bundler_options.dts
            && (ctx.bundler_options.outdir.is_empty() || ctx.bundler_options.compile)
        {
            Output::err_generic(
                "--dts requires --outdir, and cannot be used with --compile",
                (),
            );
            Global::exit(1);
        }

        if ctx.bundler_options.library {
            if ctx.bundler_options.transform_only {
                // What has no file of its own must not run once for each file that imports it.
                ctx.bundler_options.code_splitting =
                    ctx.bundler_options.output_format == options::Format::Esm;
            }
            let options = &ctx.bundler_options;
            let namings = [
                ("--entry-naming", &options.entry_naming),
                ("--chunk-naming", &options.chunk_naming),
            ];
            for (flag, naming) in &namings[..1 + usize::from(options.code_splitting)] {
                if let Some(format) = options.output_format.required_instead_by(naming) {
                    Output::err_generic(
                        "Node.js only loads the files that {}={} names as {}. Use --format={}, or another extension",
                        (flag, bstr::BStr::new(naming), format, format),
                    );
                    Global::exit(1);
                }
                let extension = bun_paths::extension(naming);
                if !matches!(extension, b"" | b".[ext]" | b".js" | b".mjs" | b".cjs") {
                    Output::err_generic(
                        "Node.js can't import the files that {}={} names. Use .js, .mjs, .cjs or .[ext]",
                        (flag, bstr::BStr::new(naming)),
                    );
                    Global::exit(1);
                }
            }
        }

        // Note: clone the first entry point so `outfile` can borrow owned
        // storage instead of `this_transpiler.options.entry_points[0]`, which
        // would otherwise hold an immutable borrow of `this_transpiler` across
        // later `&mut self` calls (`configure_defines`, `generate_from_cli`).
        let first_entry_point: Box<[u8]> = this_transpiler
            .options
            .entry_points
            .first()
            .cloned()
            .unwrap_or_default();
        // The .aot.ts file is the bundle with the types of its sources put back, by way of its source map.
        let has_typescript_entry_point =
            (this_transpiler.options.entry_points.iter()).any(|path| {
                !matches!(
                    bun_paths::extension(path),
                    b".js" | b".mjs" | b".cjs" | b".jsx"
                )
            });
        let skips_typed_files_for = {
            let options = &ctx.bundler_options;
            let unsupported = [
                (options.minify_identifiers, "--minify-identifiers"),
                (
                    options.output_format != options::Format::Esm,
                    "--format other than esm",
                ),
                (options.transform_only, "--no-bundle"),
                (
                    ctx.args.source_map == Some(api::SourceMapMode::Inline),
                    "--sourcemap=inline",
                ),
            ];
            let is_asked_for = options.dts && has_typescript_entry_point;
            let mut unsupported = unsupported.iter().filter(|it| it.0 && is_asked_for);
            unsupported.next().map(|it| it.1)
        };
        let writes_typed_files = ctx.bundler_options.dts
            && has_typescript_entry_point
            && skips_typed_files_for.is_none();
        let type_check: Option<options::TypeCheck> = if ctx.bundler_options.dts {
            Some(crate::cli::check_command::check_and_emit_declarations)
        } else if ctx.bundler_options.check {
            Some(crate::cli::check_command::check_for_build_command)
        } else {
            None
        };

        // A package has all the modules that it imports, in the format that its `package.json` names.
        let skips_bundler = ctx.bundler_options.transform_only && !ctx.bundler_options.library;
        if let Some(type_check) = type_check
            && skips_bundler
        {
            // Nothing is bundled, so nothing has been resolved or read.
            let entry_points = this_transpiler.options.entry_points.iter();
            let external = &this_transpiler.resolver.opts.external;
            let are_packages_external = ctx.args.packages == Some(api::PackagesMode::External);
            let checked = options::TypeChecked {
                cwd: bun_resolver::fs::FileSystem::get().top_level_dir(),
                tsconfig: ctx.args.tsconfig_override.as_deref(),
                conditions: &ctx.args.conditions,
                loaders: &this_transpiler.options.loaders,
                entry_points: &mut entry_points.map(|path| &**path),
                data_entry_points: &[],
                only_imported: &[],
                assigning: &[],
                sources: &mut core::iter::empty(),
                outdir: &ctx.bundler_options.outdir,
                format: None,
                matched_conditions: &[],
                bundled_packages: &[],
                writes_package: false,
                own_package: &Default::default(),
                bundled_exports: &[],
                commonjs_imports: &[],
                imports_of_default_member: &mut Vec::new(),
                is_external: &|it| {
                    // `@/a` can only be one of the `paths`.
                    let is_package = Package::parse_name(it).is_some_and(|it| {
                        strings::is_npm_package_name(it) && !it.starts_with(b"@/")
                    });
                    (are_packages_external && is_package
                        || options::is_marked_external(external, it))
                    .then_some(true)
                },
                declared_exports: &mut Vec::new(),
                imported_types: &mut Vec::new(),
            };
            if !type_check(checked, log_ref) {
                log_ref.print(Output::error_writer())?;
                Output::flush();
                exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
            }
        } else {
            this_transpiler.options.type_check = type_check;
        }

        this_transpiler.options.source_map =
            options::SourceMapOption::from_api(ctx.args.source_map);
        let drops_source_maps = writes_typed_files
            && this_transpiler.options.source_map == options::SourceMapOption::None;
        if drops_source_maps {
            this_transpiler.options.source_map = options::SourceMapOption::External;
        }

        this_transpiler.options.compile_mode = if ctx.bundler_options.compile {
            options::CompileMode::Executable
        } else {
            options::CompileMode::None
        };

        if this_transpiler.options.source_map == options::SourceMapOption::External
            && ctx.bundler_options.outdir.is_empty()
            && !ctx.bundler_options.compile
        {
            bun_core::pretty_errorln!(
                "<r><red>error<r><d>:<r> cannot use an external source map without --outdir"
            );
            Global::exit(1);
        }

        let mut outfile: &[u8] = &ctx.bundler_options.outfile;
        let output_to_stdout = !ctx.bundler_options.compile
            && outfile.is_empty()
            && ctx.bundler_options.outdir.is_empty();

        this_transpiler.options.supports_multiple_outputs =
            !(output_to_stdout || !outfile.is_empty());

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
        this_transpiler.options.inline_entrypoint_import_meta_main =
            ctx.bundler_options.inline_entrypoint_import_meta_main;
        this_transpiler.options.code_splitting = ctx.bundler_options.code_splitting;
        this_transpiler.options.split_require = ctx.bundler_options.split_require;
        this_transpiler.options.minify_syntax = ctx.bundler_options.minify_syntax;
        this_transpiler.options.is_library = ctx.bundler_options.dts;
        if ctx.bundler_options.library {
            this_transpiler.options.before_writing =
                Some(super::compile_command::make_room_for_bundles);
            this_transpiler.options.writes_package = true;
            // Both have to know what each chunk imports.
            this_transpiler.options.fold_chunks = !ctx.bundler_options.transform_only;
            this_transpiler.options.split_require &= !ctx.bundler_options.transform_only;
            if ctx.args.extension_order.is_empty() {
                (this_transpiler.options.extension_order).try_those_of_typescript_first();
            }
        }
        this_transpiler.options.minify_whitespace = ctx.bundler_options.minify_whitespace;
        this_transpiler.options.minify_identifiers = ctx.bundler_options.minify_identifiers;
        this_transpiler.options.keep_names = ctx.bundler_options.keep_names;
        this_transpiler.options.emit_dce_annotations = ctx.bundler_options.emit_dce_annotations;
        this_transpiler.options.deprecated_namespace_object_setters =
            ctx.bundler_options.deprecated_namespace_object_setters;
        this_transpiler.options.ignore_dce_annotations = ctx.bundler_options.ignore_dce_annotations;

        this_transpiler.options.banner =
            std::borrow::Cow::Owned(ctx.bundler_options.banner.clone().into_vec());
        this_transpiler.options.footer =
            std::borrow::Cow::Owned(ctx.bundler_options.footer.clone().into_vec());
        this_transpiler.options.drop = ctx.args.drop.clone().into();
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

        this_transpiler.options.bytecode = ctx.bundler_options.bytecode;
        this_transpiler.options.bytecode_depth = ctx.bundler_options.bytecode_depth;
        this_transpiler.options.optimize_bytecode = ctx.bundler_options.optimize_bytecode;
        this_transpiler
            .options
            .bytecode_order
            .clone_from(&ctx.bundler_options.bytecode_order);
        let mut was_renamed_from_index = false;

        if ctx.bundler_options.compile {
            if ctx.bundler_options.transform_only {
                bun_core::pretty_errorln!(
                    "<r><red>error<r><d>:<r> --compile does not support --no-bundle"
                );
                Global::exit(1);
            }

            // Check if all entrypoints are HTML files for standalone HTML mode
            let has_all_html_entrypoints = 'brk: {
                if this_transpiler.options.entry_points.is_empty() {
                    break 'brk false;
                }
                for entry_point in this_transpiler.options.entry_points.iter() {
                    if !strings::has_suffix_comptime(entry_point, b".html") {
                        break 'brk false;
                    }
                }
                true
            };

            if user_requested_browser_target && has_all_html_entrypoints {
                // --compile --target=browser with all HTML entrypoints: produce self-contained HTML
                ctx.args.target = Some(api::Target::Browser);
                if ctx.bundler_options.code_splitting {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r><d>:<r> cannot use --compile --target browser with --splitting"
                    );
                    Global::exit(1);
                }
                if !ctx.bundler_options.compile_assets.is_empty() {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r><d>:<r> cannot use --compile --target browser with --asset"
                    );
                    Global::exit(1);
                }

                // This is not a bun executable compile - clear compile flags
                this_transpiler.options.compile_mode = options::CompileMode::StandaloneHtml;
                ctx.bundler_options.compile = false;

                if ctx.bundler_options.outdir.is_empty() && outfile.is_empty() {
                    outfile = bun_paths::basename(&first_entry_point);
                }

                this_transpiler.options.supports_multiple_outputs =
                    !ctx.bundler_options.outdir.is_empty();
            } else {
                // Standard --compile: produce standalone bun executable
                if !ctx.bundler_options.outdir.is_empty() {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r><d>:<r> cannot use --compile with --outdir"
                    );
                    Global::exit(1);
                }

                // When compiling to an executable, only `external` sourcemaps
                // work, as the runtime does not look at the source map
                // comment. After validating the user's choice, secretly
                // override it. (Standalone HTML builds keep the user's choice
                // because browsers do read the comment.)
                if this_transpiler.options.source_map != options::SourceMapOption::None {
                    this_transpiler.options.source_map = options::SourceMapOption::External;
                }

                let base_public_path =
                    bun_standalone_module_graph::StandaloneModuleGraph::target_base_public_path(
                        compile_target.os,
                        b"root/",
                    );

                this_transpiler.options.public_path = base_public_path.into();

                if outfile.is_empty() {
                    outfile = bun_paths::basename(&first_entry_point);
                    let ext = bun_paths::extension(outfile);
                    if !ext.is_empty() {
                        outfile = &outfile[0..outfile.len() - ext.len()];
                    }

                    if outfile == b"index" {
                        outfile = bun_paths::basename(
                            bun_paths::dirname(&first_entry_point).unwrap_or(b"index"),
                        );
                        was_renamed_from_index = outfile != b"index";
                    }

                    if outfile == b"bun" {
                        outfile = bun_paths::basename(
                            bun_paths::dirname(&first_entry_point).unwrap_or(b"bun"),
                        );
                    }
                }

                // If argv[0] is "bun" or "bunx", we don't check if the binary is standalone
                if outfile == b"bun" || outfile == b"bunx" {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r><d>:<r> cannot use --compile with an output file named 'bun' because bun won't realize it's a standalone executable. Please choose a different name for --outfile"
                    );
                    Global::exit(1);
                }

                this_transpiler.options.compile_entry_point_name =
                    bun_paths::basename(compile_outfile(outfile)).into();
            }
        }

        if ctx.bundler_options.transform_only {
            // Check if any entry point is an HTML file
            for entry_point in this_transpiler.options.entry_points.iter() {
                if strings::has_suffix_comptime(entry_point, b".html") {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r><d>:<r> HTML imports are only supported when bundling"
                    );
                    Global::exit(1);
                }
            }
        }

        if ctx.bundler_options.outdir.is_empty()
            && !ctx.bundler_options.compile
            && fetcher.is_none()
        {
            if this_transpiler.options.entry_points.len() > 1 {
                bun_core::pretty_errorln!(
                    "<r><red>error<r><d>:<r> Must use <b>--outdir<r> when specifying more than one entry point."
                );
                Global::exit(1);
            }
            if this_transpiler.options.code_splitting {
                bun_core::pretty_errorln!(
                    "<r><red>error<r><d>:<r> Must use <b>--outdir<r> when code splitting is enabled"
                );
                Global::exit(1);
            }
        }

        let mut src_root_dir_buf = bun_paths::path_buffer_pool::get();
        let src_root_dir: &[u8] = 'brk1: {
            let path: &[u8] = 'brk2: {
                if !ctx.bundler_options.root_dir.is_empty() {
                    break 'brk2 &ctx.bundler_options.root_dir;
                }

                options::default_root_dir(&this_transpiler.options.entry_points)
            };

            // `bun_sys::Dir` is the owning RAII
            // handle; its Drop closes the fd when this block ends.
            let dir = match bun_sys::open_dir_at(Fd::cwd(), path) {
                Ok(d) => bun_sys::Dir { fd: d },
                Err(err) => {
                    bun_core::pretty_errorln!(
                        "<r><red>{}<r> opening root directory {}",
                        bstr::BStr::new(err.name()),
                        bun_fmt::quote(path),
                    );
                    Global::exit(1);
                }
            };

            let result = match bun_sys::get_fd_path(dir.fd, &mut src_root_dir_buf) {
                Ok(p) => p,
                Err(err) => {
                    bun_core::pretty_errorln!(
                        "<r><red>{}<r> resolving root directory {}",
                        bstr::BStr::new(err.name()),
                        bun_fmt::quote(path),
                    );
                    Global::exit(1);
                }
            };
            break 'brk1 &*result;
        };

        this_transpiler.options.root_dir = src_root_dir.into();
        if ctx.bundler_options.library {
            this_transpiler.options.own_package =
                super::compile_command::own_package(ctx, src_root_dir);
        }
        this_transpiler.options.code_splitting = ctx.bundler_options.code_splitting;
        this_transpiler.options.transform_only = ctx.bundler_options.transform_only;

        this_transpiler.options.env.behavior = ctx.bundler_options.env_behavior;
        this_transpiler
            .options
            .env
            .prefix
            .clone_from(&ctx.bundler_options.env_prefix);

        if ctx.bundler_options.production {
            // SAFETY: `env` is a process-lifetime singleton set in `Transpiler::init`.
            unsafe { (*this_transpiler.env).map.put(b"NODE_ENV", b"production")? };
        }

        this_transpiler.configure_defines()?;
        this_transpiler.configure_linker();

        // After configure_defines(): downloading the target reads proxy/TLS settings from the loaded env.
        this_transpiler.options.compile_target_builtins = if ctx.bundler_options.compile
            && ctx.bundler_options.bytecode
            && (!ctx.bundler_options.compile_target.is_default()
                || ctx.bundler_options.compile_executable_path.is_some())
        {
            match bun_standalone_module_graph::StandaloneModuleGraph::target_builtins(
                &ctx.bundler_options.compile_target,
                // SAFETY: `env` is a process-lifetime singleton.
                unsafe { &mut *this_transpiler.env },
                ctx.bundler_options.compile_executable_path.as_deref(),
            ) {
                Ok(Some(section)) => options::CompileTargetBuiltins::Target(section),
                Ok(None) => options::CompileTargetBuiltins::None,
                Err(err) => {
                    Output::print_errorln(format_args!("{}", bstr::BStr::new(err.slice())));
                    Global::exit(1);
                }
            }
        } else {
            options::CompileTargetBuiltins::Host
        };

        if !this_transpiler.options.production && !ctx.bundler_options.library {
            this_transpiler
                .options
                .conditions
                .append_slice(&[b"development" as &[u8]])?;
        }

        // Note: `resolver.opts` is the canonical
        // `bun_resolver::options::BundleOptions` subset, distinct from the
        // bundler-side `BundleOptions<'a>`; re-project the mutated options.
        this_transpiler.sync_resolver_opts();
        this_transpiler.resolver.env_loader = core::ptr::NonNull::new(this_transpiler.env);

        // Allow tsconfig.json overriding, but always set it to false if --production is passed.
        if ctx.bundler_options.production || ctx.bundler_options.library {
            this_transpiler.options.jsx.development = false;
            this_transpiler.resolver.opts.jsx.development = false;
        }

        match &ctx.debug.macros {
            MacroOptions::Disable => {
                this_transpiler.options.no_macros = true;
            }
            MacroOptions::Map(macros) => {
                // Note: `MacroOptions::Map` carries the
                // `bun_options_types::context::MacroMap` redeclaration; the
                // bundler-side `options.macro_remap` is the resolver crate's
                // `StringArrayHashMap` shape. Re-key into that shape here.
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

        let mut reachable_file_count: usize = 0;
        let mut minify_duration: u64 = 0;
        let mut input_code_length: u64 = 0;

        // Note: `BundleV2::generate_from_cli` takes `&'a mut Transpiler<'a>`,
        // which (with `'a = 'static` from the leaked arena) borrows
        // `this_transpiler` for the rest of its life. Snapshot every options
        // field read after that point so the borrow checker is satisfied.
        let opt_output_dir: Box<[u8]> = this_transpiler.options.output_dir.clone();
        let opt_loaders =
            bun_core::UnwrapOrOom::unwrap_or_oom(this_transpiler.options.loaders.clone());
        let opt_minify_identifiers = this_transpiler.options.minify_identifiers;
        let opt_minify_whitespace = this_transpiler.options.minify_whitespace;
        let opt_minify_syntax = this_transpiler.options.minify_syntax;
        let opt_public_path: Box<[u8]> = this_transpiler.options.public_path.clone();
        let opt_output_format = this_transpiler.options.output_format;
        let opt_source_map = this_transpiler.options.source_map;
        let env_ptr = this_transpiler.env;

        let _watcher;
        let mut output_files: Vec<options::OutputFile> = 'brk: {
            if skips_bundler {
                this_transpiler.options.import_path_format = options::ImportPathFormat::Relative;
                this_transpiler.options.allow_runtime = false;
                this_transpiler.resolver.opts.allow_runtime = false;

                // TODO: refactor this .transform function
                let result = this_transpiler.transform(ctx.log, ctx.args.clone())?;

                if log_ref.has_errors() {
                    log_ref.print(Output::error_writer())?;

                    if !result.errors.is_empty() || result.output_files.is_empty() {
                        Output::flush();
                        exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
                    }
                }

                break 'brk result.output_files.into_vec();
            }

            if ctx.bundler_options.outdir.is_empty()
                && !outfile.is_empty()
                && !ctx.bundler_options.compile
            {
                this_transpiler.options.entry_naming =
                    strings::concat(&[b"./", bun_paths::basename(outfile)]);
                if let Some(dir) = bun_paths::dirname(outfile) {
                    ctx.bundler_options.outdir = dir.into();
                }
                // resolver.opts.entry_naming — field does not exist on the
                // resolver subset; bundler-side `entry_naming` is sufficient.
            }

            // Stack-owned Mini event loop so its tasks/concurrent_tasks queues
            // drop at scope exit; the arena bulk-free skips Drop. Outlives the
            // BACKREF passed to `generate_from_cli`.
            let event_loop = bun_event_loop::AnyEventLoop::init();

            if ctx.debug.hot_reload == HotReload::Watch {
                _watcher =
                    bun_jsc::hot_reloader::enable_hot_module_reloading_for_bundler(this_transpiler);
            }

            let build_result = match BundleV2::generate_from_cli(
                this_transpiler,
                arena,
                Some(core::ptr::NonNull::from(&event_loop)),
                &mut reachable_file_count,
                &mut minify_duration,
                &mut input_code_length,
                fetcher,
            ) {
                Ok(r) => r,
                Err(err) => {
                    if !log_ref.msgs.is_empty() {
                        log_ref.print(Output::error_writer())?;
                    } else {
                        write!(Output::error_writer(), "error: {}", err.name())?;
                    }

                    Output::flush();
                    exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
                }
            };

            // Write metafile if requested
            if let Some(metafile_json) = build_result.metafile.as_deref() {
                if !ctx.bundler_options.metafile.is_empty() {
                    // Use makeOpen which auto-creates parent directories on failure
                    let file = match bun_sys::File::make_open(
                        &ctx.bundler_options.metafile,
                        bun_sys::O::WRONLY | bun_sys::O::CREAT | bun_sys::O::TRUNC,
                        0o664,
                    ) {
                        Ok(f) => f,
                        Err(err) => {
                            Output::err(
                                err,
                                "could not open metafile {}",
                                (bun_fmt::quote(&ctx.bundler_options.metafile),),
                            );
                            exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
                        }
                    };

                    match file.write_all(metafile_json) {
                        Ok(()) => {}
                        Err(err) => {
                            Output::err(
                                err,
                                "could not write metafile {}",
                                (bun_fmt::quote(&ctx.bundler_options.metafile),),
                            );
                            exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
                        }
                    }
                    drop(file);
                }

                // Write markdown metafile if requested
                if !ctx.bundler_options.metafile_md.is_empty() {
                    let metafile_md = match MetafileBuilder::generate_markdown(metafile_json) {
                        Ok(md) => Some(md),
                        Err(err) => {
                            bun_core::warn!("Failed to generate markdown metafile: {}", err.name(),);
                            None
                        }
                    };
                    if let Some(md_content) = metafile_md {
                        let file = match bun_sys::File::make_open(
                            &ctx.bundler_options.metafile_md,
                            bun_sys::O::WRONLY | bun_sys::O::CREAT | bun_sys::O::TRUNC,
                            0o664,
                        ) {
                            Ok(f) => f,
                            Err(err) => {
                                Output::err(
                                    err,
                                    "could not open metafile-md {}",
                                    (bun_fmt::quote(&ctx.bundler_options.metafile_md),),
                                );
                                exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
                            }
                        };

                        match file.write_all(&md_content) {
                            Ok(()) => {}
                            Err(err) => {
                                Output::err(
                                    err,
                                    "could not write metafile-md {}",
                                    (bun_fmt::quote(&ctx.bundler_options.metafile_md),),
                                );
                                exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
                            }
                        }
                        drop(file);
                        // md_content dropped at scope exit
                    }
                }
            }

            break 'brk build_result.output_files;
        };

        if ctx.bundler_options.compile && !ctx.bundler_options.compile_assets.is_empty() {
            if let Err(msg) = collect_compile_assets(
                &ctx.bundler_options.compile_assets,
                compile_outfile(outfile),
                &mut output_files,
            ) {
                Output::err_generic("{}", (msg.as_str(),));
                exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
            }
        }

        let mut already_in_outdir = Vec::new();
        let declarations = crate::cli::check_command::take_declarations();
        let declared: Vec<Vec<u8>> = (declarations.files.iter())
            .map(|it| it.source.clone())
            .collect();
        if ctx.bundler_options.dts {
            let Some(kept) = super::compile_command::add_declaration_files(
                declarations,
                src_root_dir,
                Some(&ctx.bundler_options.outdir),
                ctx.bundler_options.library,
                log_ref,
                &mut output_files,
            ) else {
                log_ref.print(Output::error_writer())?;
                Output::flush();
                exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
            };
            already_in_outdir = kept;
            if let Some(option) = skips_typed_files_for {
                crate::cli::check_command::warn_about_skipped_typed_files(option, log_ref);
            }
        }

        let mut compiler_options = Vec::new();
        if writes_typed_files {
            let request = super::compile_command::TypedOutputs {
                working_directory: bun_resolver::fs::FileSystem::get().top_level_dir(),
                outdir: &ctx.bundler_options.outdir,
                writes_to_outdir: true,
                tsconfig: ctx.args.tsconfig_override.as_deref(),
                conditions: &ctx.args.conditions,
                loaders: &opt_loaders,
                drops_source_maps,
                writes_package_json: ctx.bundler_options.library,
            };
            compiler_options =
                super::compile_command::add_typed_files(&request, log_ref, &mut output_files);
        }

        if ctx.bundler_options.library {
            super::compile_command::add_package_files(
                ctx,
                src_root_dir,
                &compiler_options,
                &already_in_outdir,
                log_ref,
                &mut output_files,
            );
            if !super::compile_command::make_room_for_package(
                ctx,
                &declared,
                &output_files,
                log_ref,
            ) {
                log_ref.print(Output::error_writer())?;
                Output::flush();
                exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
            }
        }

        let output_files: &mut [options::OutputFile] = &mut output_files;
        let bundled_end = bun_core::time::nano_timestamp();

        let mut had_err = false;
        'dump: {
            // Output::flush() runs at end of this block; see explicit calls below
            let mut writer = Output::writer_buffered();
            let mut output_dir: &[u8] = &opt_output_dir;

            let will_be_one_file =
                // --outdir is not supported with --compile
                // but you can still use --outfile
                // in which case, we should set the output dir to the dirname of the outfile
                // https://github.com/oven-sh/bun/issues/8697
                ctx.bundler_options.compile
                    || (output_files.len() == 1
                        && matches!(output_files[0].value, options::OutputFileValue::Buffer { .. }));

            if output_dir.is_empty() && !outfile.is_empty() && will_be_one_file {
                output_dir = bun_paths::dirname(outfile).unwrap_or(b".");
                // With --compile, the bundler already named the entry point's chunk after the outfile.
                if !ctx.bundler_options.compile {
                    output_files[0].dest_path = bun_paths::basename(outfile).into();
                }
            }

            if !ctx.bundler_options.compile {
                if outfile.is_empty()
                    && output_files.len() == 1
                    && ctx.bundler_options.outdir.is_empty()
                {
                    // if --no-bundle is passed, it won't have an output dir
                    if let options::OutputFileValue::Buffer { bytes } = &output_files[0].value {
                        writer.write_all(bytes)?;
                    }
                    Output::flush();
                    break 'dump;
                }
            }

            let mut root_path: &[u8] = output_dir;
            if root_path.is_empty() && ctx.args.entry_points.len() == 1 {
                root_path = bun_paths::dirname(&ctx.args.entry_points[0]).unwrap_or(b".");
            }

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
                        exit_or_watch(1, ctx.debug.hot_reload == HotReload::Watch);
                    }
                }
            };

            let mut max_path_len: usize = 0;
            let mut size_padding: usize = 0;

            let is_narrow = summary_ignores_dot_slash(output_files);

            for f in output_files.iter() {
                let padding = 2 + usize::from(f.dest_path.starts_with(b"./") && !is_narrow);
                max_path_len =
                    max_path_len.max(strings::trim_prefix(&f.dest_path, b"./").len() + padding);
                size_padding = size_padding.max(bun_fmt::count(format_args!(
                    "{}",
                    bun_fmt::size(f.size, Default::default())
                )));
            }

            if ctx.bundler_options.compile {
                print_summary(
                    bundled_end,
                    minify_duration,
                    opt_minify_identifiers || opt_minify_whitespace || opt_minify_syntax,
                    input_code_length as usize,
                    reachable_file_count,
                    output_files,
                );

                Output::flush();

                let is_cross_compile = !compile_target.is_default();

                outfile = compile_outfile(outfile);

                let mut outfile_owned: Vec<u8>;
                if compile_target.os == OperatingSystem::Windows
                    && !strings::has_suffix_comptime(outfile, b".exe")
                {
                    outfile_owned = Vec::new();
                    write!(&mut outfile_owned, "{}.exe", bstr::BStr::new(outfile))
                        .expect("unreachable");
                    outfile = &outfile_owned;
                } else if was_renamed_from_index && outfile != b"index" {
                    // If we're going to fail due to EISDIR, we should instead pick a different name.
                    let path = bun_paths::Path::from(outfile);
                    if bun_sys::directory_exists_at(root_dir.fd, &path).unwrap_or(false) {
                        outfile = b"index";
                    }
                }

                if ctx.bundler_options.keeps_entry_points {
                    let is_entry_point = |file: &&options::OutputFile| {
                        file.output_kind == options::OutputKind::EntryPoint
                    };
                    let entry_points = output_files.iter().filter(is_entry_point);
                    let sources = entry_points.map(|file| &*file.src_path);
                    let written = ctx.args.entry_points.iter().map(|path| &path[..]);
                    let checked = super::compile_command::check_entry_points_are_kept(
                        outfile, written, sources,
                    );
                    if let Err(failure) = checked {
                        super::compile_command::exit_with_failure(
                            log_ref,
                            super::compile_command::RequestOrigin::CompileCommand,
                            compile_target,
                            &failure,
                        );
                    }
                }
                let flags = {
                    use bun_standalone_module_graph::StandaloneModuleGraph::Flags;
                    let mut flags = Flags::default();
                    if !ctx.bundler_options.compile_autoload_dotenv {
                        flags |= Flags::DISABLE_DEFAULT_ENV_FILES;
                    }
                    if !ctx.bundler_options.compile_autoload_bunfig {
                        flags |= Flags::DISABLE_AUTOLOAD_BUNFIG;
                    }
                    if !ctx.bundler_options.compile_autoload_tsconfig {
                        flags |= Flags::DISABLE_AUTOLOAD_TSCONFIG;
                    }
                    if !ctx.bundler_options.compile_autoload_package_json {
                        flags |= Flags::DISABLE_AUTOLOAD_PACKAGE_JSON;
                    }
                    flags
                };
                let trim_plan = match plan_bundle_trimming(
                    compile_target,
                    output_files,
                    // SAFETY: `env` is a process-lifetime singleton.
                    unsafe { &mut *env_ptr },
                    ctx.bundler_options.compile_executable_path.as_deref(),
                    ctx.bundler_options
                        .compile_exec_argv
                        .as_deref()
                        .unwrap_or(b""),
                    flags,
                    &ctx.bundler_options.trim,
                ) {
                    Ok(plan) => plan,
                    Err(failure) => super::compile_command::exit_with_failure(
                        log_ref,
                        super::compile_command::RequestOrigin::BuildFlag,
                        compile_target,
                        &failure,
                    ),
                };
                let mut additions =
                    bun_standalone_module_graph::executable_request::ExecutableAdditions {
                        trim: trim_plan.as_ref(),
                        ..Default::default()
                    };

                let result = match bun_standalone_module_graph::StandaloneModuleGraph::to_executable(
                    compile_target,
                    output_files,
                    root_dir.fd,
                    &opt_public_path,
                    outfile,
                    // SAFETY: `env` is a process-lifetime singleton.
                    unsafe { &mut *env_ptr },
                    opt_output_format,
                    &ctx.bundler_options.windows,
                    ctx.bundler_options
                        .compile_exec_argv
                        .as_deref()
                        .unwrap_or(b""),
                    ctx.bundler_options.compile_executable_path.as_deref(),
                    flags,
                    bun_standalone_module_graph::StandaloneModuleGraph::RuntimeOptions {
                        jit_policy: ctx.bundler_options.compile_jit_policy,
                    },
                    &mut additions,
                ) {
                    Ok(r) => r,
                    Err(err) => {
                        Output::print_errorln(format_args!(
                            "failed to create executable: {}",
                            err.name()
                        ));
                        Global::exit(1);
                    }
                };

                if let bun_standalone_module_graph::StandaloneModuleGraph::CompileResult::Err(err) =
                    &result
                {
                    Output::print_errorln(format_args!("{}", bstr::BStr::new(err.slice())));
                    Global::exit(1);
                }

                // Write external sourcemap files next to the compiled executable.
                // With --splitting, there can be multiple .map files (one per chunk).
                if opt_source_map == options::SourceMapOption::External {
                    for f in output_files.iter() {
                        if f.output_kind == options::OutputKind::Sourcemap
                            && matches!(f.value, options::OutputFileValue::Buffer { .. })
                        {
                            let options::OutputFileValue::Buffer { bytes } = &f.value else {
                                continue;
                            };
                            let sourcemap_bytes: &[u8] = bytes;
                            if sourcemap_bytes.is_empty() {
                                continue;
                            }

                            // Use the sourcemap's own dest_path basename if available,
                            // otherwise fall back to {outfile}.map
                            let mut map_basename_owned: Vec<u8>;
                            let map_basename: &[u8] = if !f.dest_path.is_empty() {
                                bun_paths::basename(&f.dest_path)
                            } else {
                                let exe_base = bun_paths::basename(outfile);
                                map_basename_owned = Vec::new();
                                if compile_target.os == OperatingSystem::Windows
                                    && !strings::has_suffix_comptime(exe_base, b".exe")
                                {
                                    write!(
                                        &mut map_basename_owned,
                                        "{}.exe.map",
                                        bstr::BStr::new(exe_base)
                                    )
                                    .expect("unreachable");
                                } else {
                                    write!(
                                        &mut map_basename_owned,
                                        "{}.map",
                                        bstr::BStr::new(exe_base)
                                    )
                                    .expect("unreachable");
                                }
                                &map_basename_owned
                            };

                            // root_dir already points to the outfile's parent directory,
                            // so use map_basename (not a path with directory components)
                            // to avoid writing to a doubled directory path.
                            match bun_sys::write_file(&bun_sys::WriteFileArgs {
                                data: bun_sys::WriteFileData::Buffer {
                                    buffer: sourcemap_bytes,
                                },
                                encoding: bun_sys::WriteFileEncoding::Buffer,
                                dirfd: root_dir.fd,
                                file: bun_sys::PathOrFileDescriptor::Path(map_basename),
                                ..Default::default()
                            }) {
                                Err(err) => {
                                    Output::err(
                                        err,
                                        "failed to write sourcemap file '{}'",
                                        (bstr::BStr::new(map_basename),),
                                    );
                                    had_err = true;
                                }
                                Ok(_) => {}
                            }
                        }
                    }
                }

                let compiled_elapsed = ((bun_core::time::nano_timestamp() - bundled_end) as i64)
                    / (bun_core::time::NS_PER_MS as i64);
                let compiled_elapsed_digit_count =
                    4usize.saturating_sub(bun_fmt::digit_count(compiled_elapsed.max(0)));
                let padding_buf = [b' '; 16];
                let padding_ = &padding_buf[0..compiled_elapsed_digit_count];
                bun_core::pretty!("{}", bstr::BStr::new(padding_));

                Output::print_elapsed_stdout_trim(compiled_elapsed as f64);

                let mut trimmed_size = Vec::new();
                super::compile_command::write_trimmed_size(&additions.details, &mut trimmed_size);
                bun_core::pretty!(
                    " <green>compile<r>  <b><blue>{}{}<r>{}",
                    bstr::BStr::new(outfile),
                    if compile_target.os == OperatingSystem::Windows
                        && !strings::has_suffix_comptime(outfile, b".exe")
                    {
                        ".exe"
                    } else {
                        ""
                    },
                    bstr::BStr::new(&trimmed_size),
                );

                if is_cross_compile {
                    bun_core::pretty!(" <r><d>{}<r>\n", compile_target);
                } else {
                    bun_core::pretty!("\n");
                }

                Output::flush();
                for line in collect_trim_log_lines(&additions.details, &ctx.bundler_options.trim) {
                    Output::print_errorln(format_args!("{}", bstr::BStr::new(&line)));
                }
                Output::flush();
                break 'dump;
            }

            if log_ref.errors == 0 {
                if skips_bundler {
                    bun_core::prettyln!(
                        "<green>Transpiled file in {}ms<r>",
                        (bun_core::time::nano_timestamp() - cli_start_time())
                            / (bun_core::time::NS_PER_MS as i128)
                    );
                } else {
                    bun_core::prettyln!(
                        "<green>Bundled {} module{} in {}ms<r>",
                        reachable_file_count,
                        if reachable_file_count == 1 { "" } else { "s" },
                        (bun_core::time::nano_timestamp() - cli_start_time())
                            / (bun_core::time::NS_PER_MS as i128)
                    );
                }
                bun_core::prettyln!("\n");
                Output::flush();
            }

            for f in output_files.iter() {
                size_padding = size_padding.max(bun_fmt::count(format_args!(
                    "{}",
                    bun_fmt::size(f.size, Default::default())
                )));
            }

            for f in output_files.iter() {
                use bun_io::Write as _;

                if let Err(err) = f.write_to_disk(root_dir.fd) {
                    Output::err(
                        err,
                        "failed to write file '{}'",
                        (bun_fmt::quote(&f.dest_path),),
                    );
                    had_err = true;
                    continue;
                }

                debug_assert!(!bun_paths::is_absolute(&f.dest_path));

                let rel_path = strings::trim_prefix(&f.dest_path, b"./");

                // Print summary
                let padding_count = 2usize.max(rel_path.len().max(max_path_len) - rel_path.len());
                writer.splat_byte_all(b' ', 2)?;

                if Output::enable_ansi_colors_stdout() {
                    writer.write_all(&Output::pretty_fmt::<true>(match f.output_kind {
                        options::OutputKind::EntryPoint => "<blue>",
                        options::OutputKind::Chunk => "<cyan>",
                        options::OutputKind::Asset
                            if super::compile_command::is_declaration_file(f) =>
                        {
                            "<d>"
                        }
                        options::OutputKind::Asset if super::compile_command::is_typed_file(f) => {
                            "<d>"
                        }
                        options::OutputKind::Asset => "<magenta>",
                        options::OutputKind::Sourcemap => "<d>",
                        options::OutputKind::Bytecode => "<d>",
                        options::OutputKind::ModuleInfo
                        | options::OutputKind::BuiltinBytecode
                        | options::OutputKind::BytecodeStringTable
                        | options::OutputKind::BytecodePayload
                        | options::OutputKind::ModuleInfoStringTable
                        | options::OutputKind::PrelinkedModuleGraph => "<d>",
                        options::OutputKind::MetafileJson
                        | options::OutputKind::MetafileMarkdown => "<green>",
                    }))?;
                }

                writer.write_all(rel_path)?;
                if Output::enable_ansi_colors_stdout() {
                    // highlight big files
                    let warn_threshold: usize = match f.output_kind {
                        options::OutputKind::EntryPoint | options::OutputKind::Chunk => 128 * 1024,
                        options::OutputKind::Asset => 16 * 1024 * 1024,
                        _ => usize::MAX,
                    };
                    if f.size > warn_threshold {
                        writer.write_all(&Output::pretty_fmt::<true>("<yellow>"))?;
                    } else {
                        writer.write_all(b"\x1b[0m")?;
                    }
                }

                writer.splat_byte_all(b' ', padding_count)?;
                write!(writer, "{}  ", bun_fmt::size(f.size, Default::default()))?;
                writer.splat_byte_all(
                    b' ',
                    size_padding
                        - bun_fmt::count(format_args!(
                            "{}",
                            bun_fmt::size(f.size, Default::default())
                        )),
                )?;

                if Output::enable_ansi_colors_stdout() {
                    writer.write_all(b"\x1b[2m")?;
                }
                write!(
                    writer,
                    "({})",
                    match f.output_kind {
                        options::OutputKind::EntryPoint => "entry point",
                        options::OutputKind::Chunk => "chunk",
                        options::OutputKind::Asset
                            if super::compile_command::is_declaration_file(f) =>
                        {
                            "declaration"
                        }
                        options::OutputKind::Asset if super::compile_command::is_typed_file(f) => {
                            "aot source"
                        }
                        options::OutputKind::Asset => "asset",
                        options::OutputKind::Sourcemap => "source map",
                        options::OutputKind::Bytecode => "bytecode",
                        options::OutputKind::ModuleInfo => "module info",
                        options::OutputKind::BuiltinBytecode => "builtin bytecode",
                        options::OutputKind::BytecodeStringTable => "bytecode strings",
                        options::OutputKind::BytecodePayload => "bytecode payload",
                        options::OutputKind::ModuleInfoStringTable => "module info strings",
                        options::OutputKind::PrelinkedModuleGraph => "module graph",
                        options::OutputKind::MetafileJson => "metafile json",
                        options::OutputKind::MetafileMarkdown => "metafile markdown",
                    }
                )?;
                if Output::enable_ansi_colors_stdout() {
                    writer.write_all(b"\x1b[0m")?;
                }
                writer.write_all(b"\n")?;
            }

            bun_core::prettyln!("\n");
            Output::flush();
        }

        log_ref.print(Output::error_writer())?;
        exit_or_watch(
            if had_err { 1 } else { 0 },
            ctx.debug.hot_reload == HotReload::Watch,
        );
    }
}

/// Otherwise the column of names is one wider.
fn summary_ignores_dot_slash(outputs: &[options::OutputFile]) -> bool {
    let paths = || outputs.iter().map(|f| &f.dest_path[..]);
    if outputs.len() <= 8 {
        return paths().all(|path| path.starts_with(b"./"));
    }
    let (first, mut index) = (&outputs[0].dest_path, 0);
    let shortest = paths().map(<[u8]>::len).min().unwrap_or(0);
    paths().skip(1).any(|other| {
        while index + 1 < shortest && first[index] == other[index] {
            index += 1;
        }
        index > 0 && bun_paths::is_sep(first[index])
    })
}

pub(crate) fn compile_outfile(outfile: &[u8]) -> &[u8] {
    if outfile.is_empty() || outfile == b"." || outfile == b".." || outfile == b"../" {
        b"index"
    } else {
        outfile
    }
}

fn exit_or_watch(code: u8, watch: bool) -> ! {
    if watch {
        // the watcher thread will exit the process. `std::thread::sleep`
        // accepts arbitrarily large Durations on every supported platform
        // (the stdlib loops internally where the OS primitive is narrower),
        // so this parks the thread for ~584 years — effectively forever.
        std::thread::sleep(std::time::Duration::from_secs(u64::MAX / 1_000_000_000));
    }
    Global::exit(u32::from(code));
}

fn print_summary(
    bundled_end: i128,
    minify_duration: u64,
    minified: bool,
    input_code_length: usize,
    reachable_file_count: usize,
    output_files: &[options::OutputFile],
) {
    let padding_buf = [b' '; 16];

    let bundle_until_now =
        ((bundled_end - cli_start_time()) as i64) / (bun_core::time::NS_PER_MS as i64);

    let bundle_elapsed = if minified {
        bundle_until_now - i64::try_from((minify_duration as u64) & ((1u64 << 63) - 1)).unwrap()
    } else {
        bundle_until_now
    };

    let minified_digit_count: usize = 4usize.saturating_sub(bun_fmt::digit_count(minify_duration));
    if minified {
        bun_core::pretty!("{}", bstr::BStr::new(&padding_buf[0..minified_digit_count]));
        Output::print_elapsed_stdout_trim(minify_duration as f64);
        let output_size = {
            let mut total_size: u64 = 0;
            for f in output_files.iter() {
                if f.loader == bun_ast::Loader::Js {
                    total_size += f.size_without_sourcemap as u64;
                }
            }
            total_size
        };
        // this isn't an exact size
        // we may inject sourcemaps or comments or import paths
        let delta: i64 = ((input_code_length as i128) - (output_size as i128)) as i64;
        if delta > 1024 {
            bun_core::prettyln!(
                "  <green>minify<r>  -{} <d>(estimate)<r>",
                bun_fmt::size(
                    usize::try_from(delta).expect("int cast"),
                    Default::default()
                )
            );
        } else if -delta > 1024 {
            bun_core::prettyln!(
                "  <b>minify<r>   +{} <d>(estimate)<r>",
                bun_fmt::size(
                    usize::try_from(-delta).expect("int cast"),
                    Default::default()
                )
            );
        } else {
            bun_core::prettyln!("  <b>minify<r>");
        }
    }

    let bundle_elapsed_digit_count: usize =
        4usize.saturating_sub(bun_fmt::digit_count(bundle_elapsed.max(0)));

    bun_core::pretty!(
        "{}",
        bstr::BStr::new(&padding_buf[0..bundle_elapsed_digit_count])
    );
    Output::print_elapsed_stdout_trim(bundle_elapsed as f64);
    bun_core::prettyln!("  <green>bundle<r>  {} modules", reachable_file_count);
}

/// Names are stored as valid UTF-8, so two names that differ only in invalid bytes collide.
pub(crate) fn to_embedded_name(name: &[u8]) -> Vec<u8> {
    bstr::BStr::new(name).to_string().into_bytes()
}

pub(crate) fn collect_compile_assets(
    assets: &[Box<[u8]>],
    outfile: &[u8],
    out: &mut Vec<options::OutputFile>,
) -> Result<(), String> {
    use bun_ast::Loader;
    use bun_collections::StringArrayHashMap;
    use bun_sys::EntryKind;

    let fail = |err: bun_sys::Error| -> Result<(), String> {
        Err(format!(
            "failed to read asset {}: {}",
            bun_fmt::quote(&err.path),
            err,
        ))
    };
    let entry_name = bun_paths::basename(outfile);

    let mut seen: StringArrayHashMap<()> = StringArrayHashMap::new();
    for f in out.iter() {
        if !f.output_kind.is_file_in_standalone_mode() {
            continue;
        }
        let _ = seen.put(bun_paths::without_leading_dot_slash(&f.dest_path), ());
    }
    let mut push =
        |out: &mut Vec<options::OutputFile>, asset: &[u8], dest: Vec<u8>, bytes: Vec<u8>| {
            let dest = to_embedded_name(&dest);
            if seen.contains_key(&dest) {
                return Err(format!(
                    "asset {} collides with another embedded file at {}",
                    bun_fmt::quote(asset),
                    bun_fmt::quote(&dest),
                ));
            }
            let _ = seen.put(&dest, ());
            out.push(options::OutputFile {
                loader: Loader::File,
                input_loader: Loader::File,
                output_kind: options::OutputKind::Asset,
                dest_path: dest.into_boxed_slice(),
                size: bytes.len(),
                size_without_sourcemap: bytes.len(),
                value: options::OutputFileValue::Buffer {
                    bytes: bytes.into_boxed_slice(),
                },
                side: Some(options::Side::Client),
                ..options::OutputFile::zero_value()
            });
            Ok(())
        };

    let cwd = Fd::cwd();
    for asset in assets {
        let asset_trimmed = bun_paths::without_trailing_sep(asset);
        let base = bun_paths::basename(asset_trimmed);
        if base.is_empty() || base == b"." || base == b".." {
            return fail(
                bun_sys::Error::from_code(bun_sys::E::EINVAL, bun_sys::Tag::open).with_path(asset),
            );
        }
        if base == entry_name {
            return Err(format!(
                "asset {} would embed at the same path as the entry point; use a different outfile",
                bun_fmt::quote(asset),
            ));
        }

        if strings::contains_char(asset_trimmed, 0) {
            return fail(
                bun_sys::Error::from_code(bun_sys::E::ENAMETOOLONG, bun_sys::Tag::open)
                    .with_path(asset),
            );
        }

        let st = match bun_sys::stat(&bun_paths::Path::from(asset_trimmed)) {
            Ok(st) => st,
            Err(e) => return fail(e.with_path(asset)),
        };
        if bun_core::S::ISDIR(st.st_mode as _) {
            let dir = match bun_sys::open_dir_for_iteration(cwd, asset_trimmed) {
                Ok(d) => bun_sys::File::from_fd(d),
                Err(e) => return fail(e.with_path(asset)),
            };
            let mut walker = match bun_sys::walker_skippable::walk(dir.fd(), &[], &[]) {
                Ok(w) => w,
                Err(_) => bun_core::out_of_memory(),
            };
            walker.resolve_unknown_entry_types = true;
            loop {
                let entry = match walker.next() {
                    Ok(Some(e)) => e,
                    Ok(None) => break,
                    Err(e) => return fail(e.with_path(asset)),
                };
                if entry.kind != EntryKind::File {
                    continue;
                }
                #[cfg(windows)]
                let (rel, bytes) = {
                    let rel = bun_paths::Path::from(entry.path.as_slice()).into_portable();
                    let rel = rel.to_vec();
                    let base_z = bun_paths::Path::from(entry.basename.as_slice());
                    let bytes = match bun_sys::File::read_from(entry.dir, base_z.as_bytes()) {
                        Ok(b) => b,
                        Err(e) => return fail(e.with_path(&rel)),
                    };
                    (rel, bytes)
                };
                #[cfg(not(windows))]
                let (rel, bytes) = {
                    let rel = entry.path.as_bytes().to_vec();
                    let bytes = match bun_sys::File::read_from(entry.dir, entry.basename.as_bytes())
                    {
                        Ok(b) => b,
                        Err(e) => return fail(e.with_path(entry.path.as_bytes())),
                    };
                    (rel, bytes)
                };
                let mut dest = Vec::with_capacity(base.len() + 1 + rel.len());
                dest.extend_from_slice(base);
                dest.push(b'/');
                dest.extend_from_slice(&rel);
                push(out, asset, dest, bytes)?;
            }
        } else if bun_core::S::ISREG(st.st_mode as _) {
            let bytes = match bun_sys::File::read_from(cwd, asset_trimmed) {
                Ok(b) => b,
                Err(e) => return fail(e.with_path(asset)),
            };
            push(out, asset, base.to_vec(), bytes)?;
        } else {
            return Err(format!(
                "asset {} is not a regular file or directory",
                bun_fmt::quote(asset),
            ));
        }
    }
    Ok(())
}

/// What `--trim` removes from an executable whose program is bundled and not compiled.
pub(crate) fn plan_bundle_trimming(
    target: &bun_options_types::compile_target::CompileTarget,
    output_files: &[options::OutputFile],
    env: &mut bun_dotenv::Loader,
    executable_path: Option<&[u8]>,
    exec_argv: &[u8],
    flags: bun_standalone_module_graph::StandaloneModuleGraph::Flags,
    trim: &bun_options_types::trim::TrimRequest,
) -> Result<Option<bun_trim::TrimPlan>, super::compile_command::CompileFailure> {
    use super::compile_command::{CompileFailure, plan_trimming, trim_settings_of};
    use bun_standalone_module_graph::StandaloneModuleGraph::target_executable;

    if !trim.is_enabled() {
        return Ok(None);
    }
    let embeds_source_maps = output_files
        .iter()
        .any(|file| file.output_kind == options::OutputKind::Sourcemap);
    let settings = trim_settings_of(flags, exec_argv, embeds_source_maps);
    let used = bun_trim::UsedFeatures::with_cause(bun_trim::UnseenCodeCause::ProgramNotCompiled);
    let template =
        target_executable(target, env, executable_path).map_err(CompileFailure::Executable)?;
    plan_trimming(&used, &settings, trim, &template)
}

pub(crate) fn collect_trim_log_lines(
    executable: &bun_standalone_module_graph::StandaloneModuleGraph::ExecutableDetails,
    trim: &bun_options_types::trim::TrimRequest,
) -> Vec<Vec<u8>> {
    let mut lines = Vec::new();
    if let Some(summary) = &executable.trim_summary {
        let write_lines = match trim.logs {
            true => bun_trim::write_log_lines,
            false => bun_trim::write_warning_lines,
        };
        write_lines(summary, &mut lines);
    }
    lines
}
