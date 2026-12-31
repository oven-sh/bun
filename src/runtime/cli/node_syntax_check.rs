//! `node --check`: the main module is parsed and not run.

use bun_ast::Loader;
use bun_bundler::options::ModuleType;
use bun_jsc::virtual_machine::{MAIN_FILE_NAME, ResolveMode, VirtualMachine, process_fetch_log};
use bun_jsc::{CrateError, JSGlobalObject, JSInternalPromise, JSValue, JsResult};
use bun_resolver::fs as Fs;
use bun_sys_jsc::ErrorJsc as _;

/// Mirrors `Bun::CheckedModuleKind` in `NodeSyntaxCheck.cpp`.
#[repr(u8)]
#[derive(Clone, Copy)]
enum ModuleKind {
    CommonJs = 0,
    Module = 1,
    /// What neither the name nor a package.json decides: it is the kind that parses.
    Either = 2,
}

/// What the VM loads as `MainEntryPoint::NodeSyntaxCheck`, after the preloads. The promise rejects
/// with the syntax error. Nothing of the main module is linked or evaluated, and what it imports is
/// not resolved.
#[cold]
#[inline(never)]
pub(crate) fn check_main(vm: &VirtualMachine) -> bun_jsc::CrateResult<&JSInternalPromise> {
    let global = vm.global();
    let checked = match syntax_error_of_main(vm) {
        Ok(None) => {
            return Ok(JSInternalPromise::resolved_promise(
                global,
                JSValue::UNDEFINED,
            ));
        }
        Ok(Some(error)) => JSInternalPromise::rejected_promise(global, error),
        Err(thrown) => JSInternalPromise::rejected_promise_with_caught_exception(global, thrown)
            .map_err(|_| CrateError::JSError)?,
    };
    // Who loads the entry point reports it, so it is not for the rejection tracker as well.
    checked.set_handled();
    Ok(checked)
}

fn syntax_error_of_main(vm: &VirtualMachine) -> JsResult<Option<JSValue>> {
    let global = vm.global();
    if let Some(stdin) = vm.module_loader.eval_source.get() {
        return syntax_error_of_javascript(vm, &stdin.contents, b"[stdin]", ModuleKind::Either);
    }
    let main = vm.main().expect("node --check has a main module");
    let main = bun_core::StringView::from_bytes(main);
    // The file that `node <main>` runs, resolved as its `bun:main` resolves it: `build` can be `build.js`.
    let resolved = VirtualMachine::resolve_maybe_needs_trailing_slash::<true>(
        global,
        &main,
        &bun_core::StringView::static_(MAIN_FILE_NAME),
        None,
        ResolveMode::EsmResolve,
    )?;
    let path = match resolved {
        Ok(path) => path,
        Err(not_found) => return Ok(Some(not_found)),
    };
    let path = path.to_utf8();
    let mut text = match bun_sys::File::read_from(bun_sys::Fd::cwd(), path.slice()) {
        Ok(text) => text,
        Err(err) => return Ok(Some(err.to_js(global)?)),
    };
    // The text that a run of the file parses: a run reads a byte order mark away, UTF-16 too.
    if let Some(bom) = bun_core::strings::BOM::detect(&text) {
        text = bom.remove_and_convert_to_utf8_and_free(text);
    }
    let fs_path = Fs::Path::init(path.slice());
    let module_type = crate::jsc_hooks::module_type_at(vm, &fs_path);
    let loader = (vm.transpiler.get().options).loader(fs_path.name().ext);
    // A `.js` file has the JSX loader too, and is JavaScript to `node`.
    if loader.is_typescript() || fs_path.name().ext == b".jsx" {
        // Node.js rejects these files, and Bun runs them as `node`. So Bun's parser decides.
        return Ok(error_of_parser(
            vm,
            &text,
            path.slice(),
            loader,
            module_type,
        ));
    }
    let kind = match module_type {
        ModuleType::Cjs => ModuleKind::CommonJs,
        ModuleType::Esm => ModuleKind::Module,
        ModuleType::Unknown => ModuleKind::Either,
    };
    syntax_error_of_javascript(vm, &text, path.slice(), kind)
}

/// The verdict of the engine: it rejects text that the parser of the transpiler accepts, such as
/// `var r = /(/;`.
fn syntax_error_of_javascript(
    vm: &VirtualMachine,
    text: &[u8],
    name: &[u8],
    kind: ModuleKind,
) -> JsResult<Option<JSValue>> {
    if text.is_empty() {
        return Ok(None);
    }
    let global = vm.global();
    let source = bun_ast::Source::init_path_string(name, text);
    let mut log = bun_ast::Log::init();
    if source.check_parseable_len(&log, "File").is_err() {
        return Ok(Some(error_of_log(global, name, &mut log)));
    }
    let engine_error = {
        let text = bun_core::String::clone_utf8(text);
        let name = bun_core::String::clone_utf8(name);
        bun_jsc::cpp::Bun__syntaxErrorOfMainModule(global, &text, &name, kind as u8)?
    };
    if engine_error.is_undefined() {
        return Ok(None);
    }
    // Where Bun's parser rejects the text too, its error is the one of a run: it has the column, and
    // the line of a brace that is not closed.
    let parser_error = error_of_parser(vm, text, name, Loader::Js, ModuleType::Unknown);
    Ok(Some(parser_error.unwrap_or(engine_error)))
}

/// The error of Bun's parser for the text, with the options it has when the file runs. A macro is
/// not run: its call stays a call.
fn error_of_parser(
    vm: &VirtualMachine,
    text: &[u8],
    path: &[u8],
    loader: Loader,
    module_type: ModuleType,
) -> Option<JSValue> {
    let arena = bun_alloc::Arena::new();
    let mut ast_memory_allocator = bun_ast::ASTMemoryAllocator::borrowing(&arena);
    let _ast_scope = ast_memory_allocator.enter();
    let source = bun_ast::Source::init_path_string(path, text);
    let transpiler = &vm.transpiler.get().options;
    let mut options = bun_js_parser::ParserOptions::init(transpiler.jsx.clone(), loader);
    options.apply_ts_config(transpiler.ts_config);
    options.module_type = module_type;
    options.features.commonjs_at_runtime = true;
    options.features.top_level_await = true;
    options.features.is_macro_runtime = true;
    let define = bun_js_parser::Define::default();
    let mut log = bun_ast::Log::init();
    let parsed = bun_js_parser::Parser::init(options, &log, &source, &define, &arena)
        .and_then(|parser| parser.parse());
    if parsed.is_ok() && log.errors.get() == 0 {
        return None;
    }
    Some(error_of_log(vm.global(), path, &mut log))
}

fn error_of_log(global: &JSGlobalObject, path: &[u8], log: &mut bun_ast::Log) -> JSValue {
    let name = bun_core::StringView::from_bytes(path);
    process_fetch_log(global, &name, &name, log, CrateError::ParseError)
}
