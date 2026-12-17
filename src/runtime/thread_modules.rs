//! What ThreadModules.cpp asks the resolver and the parser.

use bun_alloc::Arena;
use bun_ast::{
    ASTMemoryAllocator, Expr, ExprData, ImportKind, ImportRecordFlags, Loader, Source, StmtData,
};
use bun_bundler::transpiler::{ParseOptions, Transpiler};
use bun_core::strings;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_paths::fs::Path;
use bun_sys::{Fd, File};

// HOST_EXPORT(Bun__VM__isFolderOfNamedPackage, c)
pub(crate) fn is_folder_of_named_package(this: &VirtualMachine, folder: &bun_core::String) -> bool {
    let folder = folder.to_utf8();
    this.transpiler.with_mut(|transpiler| {
        let folder = transpiler.resolver.read_dir_info_ignore_error(&folder);
        folder.is_some_and(|it| it.package_json.is_some_and(|it| !it.name.is_empty()))
    })
}

/// The paths of what a file loads with statements and with `require("name")` outside its functions, each followed by a NUL.
/// Runs no plugin or macro and installs nothing.
// HOST_EXPORT(Bun__VM__findTopLevelLoads, c)
pub(crate) fn find_top_level_loads(
    this: &VirtualMachine,
    file: &bun_core::String,
    are_imports_known: bool,
) -> bun_core::String {
    let file = file.to_utf8();
    let evaluated = this.module_loader.eval_source.get();
    let text = match evaluated.filter(|it| it.path.text == &*file) {
        Some(source) => source.contents.to_vec(),
        None => File::read_from(Fd::cwd(), &file).unwrap_or_default(),
    };
    let mut paths = Vec::new();
    if !are_imports_known || strings::contains(&text, b"require") {
        let path = Path::init(&file);
        this.transpiler.with_mut(|transpiler| {
            for (specifier, kind) in scan(transpiler, &path, &text).unwrap_or_default() {
                let config = bun_jsc::module_loader::alias_cfg();
                if !bun_resolve_builtins::Alias::has(&specifier, bun_ast::Target::Bun, config)
                    && let Ok(found) = (transpiler.resolver).resolve(path.name().dir, &specifier, kind)
                    && let Some(found) = found.path_const()
                {
                    paths.extend_from_slice(found.text);
                    paths.push(0);
                }
            }
        });
    }
    bun_core::String::clone_utf8(&paths)
}

fn scan(
    transpiler: &mut Transpiler<'_>,
    path: &Path<'_>,
    text: &[u8],
) -> Option<Vec<(Vec<u8>, ImportKind)>> {
    let loader = crate::jsc_hooks::loader_for_path(path, &transpiler.options.loaders);
    let loader = Some(loader.unwrap_or(Loader::Tsx)).filter(|it| it.is_java_script_like())?;
    let arena = Arena::new();
    let log = bun_ast::Log::init();
    let mut ast_memory = ASTMemoryAllocator::borrowing(&arena);
    let _ast_scope = ast_memory.enter();
    let source = Source::init_path_string(path.text, text);
    let options = ParseOptions {
        arena: &arena,
        log: &log,
        path: *path,
        loader,
        dirname_fd: Fd::INVALID,
        file_descriptor: None,
        opened_file: None,
        macro_remappings: Default::default(),
        macro_last_argument: None,
        jsx: transpiler.options.jsx.clone(),
        ts_config: transpiler.options.ts_config,
        virtual_source: Some(&source),
        data_url_body: None,
        replace_exports: None,
        dont_bundle_twice: false,
        allow_commonjs: true,
        test_role: bun_ast::runtime::TestRunRole::None,
        set_breakpoint_on_first_line: false,
        runtime_transpiler_cache: None,
        remove_cjs_module_wrapper: false,
        module_type: crate::jsc_hooks::module_type_of(path, None),
        keep_json_and_toml_as_one_statement: true,
        allow_bytecode_cache: false,
    };
    let had_no_macros = core::mem::replace(&mut transpiler.options.no_macros, true);
    let parsed = transpiler.parse(options, None);
    transpiler.options.no_macros = had_no_macros;
    let ast = &parsed.as_ref()?.ast;

    let mut loads = Vec::new();
    for record in ast.import_records.as_slice() {
        let counts = match record.kind {
            ImportKind::Stmt => record.loader.is_none_or(|it| it == Loader::Json),
            _ => record.flags.contains(ImportRecordFlags::IS_TOP_LEVEL_REQUIRE),
        };
        if counts && !record.flags.contains(ImportRecordFlags::IS_UNUSED) {
            loads.push((record.path.text.to_vec(), record.kind));
        }
    }

    // `import.meta.require()` has no record, nor has a `require` that is made with `createRequire()`.
    let is_require = |callee: &Expr| match &callee.data {
        ExprData::EIdentifier(it) => (ast.symbols.as_slice().get(it.ref_.inner_index() as usize))
            .is_some_and(|it| it.original_name == b"require"),
        ExprData::EDot(it) => {
            matches!(it.target.data, ExprData::EImportMeta(_)) && it.name.slice() == b"require"
        }
        _ => false,
    };
    let mut values: Vec<Expr> = Vec::new();
    for statement in ast.parts.as_slice().iter().flat_map(|it| it.stmts.slice()) {
        match &statement.data {
            StmtData::SLocal(it) => values.extend(it.decls.iter().filter_map(|it| it.value)),
            StmtData::SExpr(it) => values.push(it.value),
            _ => {}
        }
    }
    while let Some(value) = values.pop() {
        match &value.data {
            ExprData::EDot(it) => values.push(it.target),
            ExprData::EBinary(it) => values.extend([it.left, it.right]),
            ExprData::ECall(call) => match call.args.first().map(|it| it.data) {
                Some(ExprData::EString(mut name)) if is_require(&call.target) => {
                    name.resolve_rope_if_needed(&arena);
                    loads.push((name.string(&arena).to_vec(), ImportKind::Require));
                }
                _ => values.extend(call.args.iter().copied().chain([call.target])),
            },
            _ => {}
        }
    }
    Some(loads)
}
