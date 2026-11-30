use std::collections::BTreeMap;

use bstr::BStr;
use bun_bundler::options::{DeclaredExports, TypeChecked};
use bun_sema::check::Checker;
use bun_sema::program::FileId;
use bun_sema_driver::declaration_imports::{Import, Target, resolve_imports};
use bun_sema_driver::host::{Provided, check_entry_point_dirs, from_native, to_native};
use bun_sema_driver::typed_files::{ModuleTypes, tsconfig_of_package};
use bun_sema_driver::{Category, PlanOptions, Report, Request, ScriptKind, format};
use bun_threading::Guarded;

use super::typed_files::NotedModuleTypes;
use super::{
    Entries, Paths, already_read, has_types_with, log_data_of, request, script_kind_of,
    script_kinds_by_extension, with_pages,
};

/// A package without a configuration file is written for every runtime: it gets the globals that all of them have.
pub(super) const LIBS_WITHOUT_CONFIGURATION: [&[u8]; 2] =
    [b"--lib", b"esnext,dom,dom.iterable,dom.asynciterable"];

pub(crate) struct DeclarationFile {
    pub(crate) source: Vec<u8>,
    pub(crate) text: Vec<u8>,
    /// Where each module specifier of `text` leads. The build spells them for the place it writes the file.
    pub(crate) imports: Vec<Import>,
    /// The file is one of the project's own declaration files, which the build only writes if something imports it.
    pub(crate) is_source: bool,
}

/// The declaration file for a module that has none of its own, such as a JSON file.
pub(crate) struct DescribedModule {
    pub(crate) text: Vec<u8>,
    /// Where each module specifier of `text` leads, as [`DeclarationFile::imports`].
    pub(crate) imports: Vec<Import>,
}

// `BundleOptions::type_check` only answers whether the build goes on, so what it emits waits here.
static EMITTED_FILES: Guarded<Vec<DeclarationFile>> = Guarded::new(Vec::new());

/// What describes each module that has no declaration file of its own, by the module's path.
static DESCRIBED_MODULES: Guarded<BTreeMap<Vec<u8>, DescribedModule>> =
    Guarded::new(BTreeMap::new());

static MODULE_TYPES: Guarded<Vec<ModuleTypes>> = Guarded::new(Vec::new());

pub(crate) fn take_declaration_files() -> Vec<DeclarationFile> {
    std::mem::take(&mut *EMITTED_FILES.lock())
}

pub(crate) fn take_described_modules() -> BTreeMap<Vec<u8>, DescribedModule> {
    std::mem::take(&mut *DESCRIBED_MODULES.lock())
}

pub(crate) fn take_module_types() -> Vec<ModuleTypes> {
    std::mem::take(&mut *MODULE_TYPES.lock())
}

pub(crate) fn check_and_emit_declarations(checked: TypeChecked, log: &mut bun_ast::Log) -> bool {
    let TypeChecked {
        cwd,
        tsconfig,
        conditions,
        loaders,
        entry_points,
        sources,
        declared_exports,
    } = checked;
    let by_extension = script_kinds_by_extension(loaders);
    let mut script_kinds: Vec<(Vec<u8>, ScriptKind)> = Vec::new();
    let mut sources = sources.map(|(path, text, loader)| {
        let script_kind = script_kind_of(loader).filter(|it| it.differs_from_name(path));
        if !bun_core::strings::contains(path, bun_paths::NODE_MODULES_NEEDLE) {
            script_kinds.extend(script_kind.map(|it| (path.to_vec(), it)));
        }
        (path, text)
    });
    let provided = Provided {
        already_read: already_read(cwd, &mut sources),
        ..Default::default()
    };
    let is_source = |path: &&[u8]| {
        has_types_with(&by_extension, path) || script_kinds.iter().any(|it| it.0 == **path)
    };
    let paths: Vec<Vec<u8>> = (entry_points.filter(is_source))
        .map(<[u8]>::to_vec)
        .collect();
    if paths.is_empty() {
        return true;
    }
    if !check_entry_point_dirs(cwd, &paths, log) {
        return false;
    }
    let entry_paths = paths;
    let paths = Paths::EntryPoints(Entries {
        paths: &entry_paths,
        script_kinds: &script_kinds,
        script_kinds_by_extension: &by_extension,
        conditions,
    });

    let emitted: Guarded<BTreeMap<Vec<u8>, Emitted>> = Guarded::new(BTreeMap::new());
    let described: Guarded<BTreeMap<Vec<u8>, DescribedModule>> = Guarded::new(BTreeMap::new());
    let exports: Guarded<Vec<DeclaredExports>> = Guarded::new(Vec::new());
    // A task of the checker can run again: the last time counts.
    let module_types = NotedModuleTypes::default();
    let emit = |checker: &mut Checker<'_, '_>, file: FileId| {
        module_types.note(checker, file);
        // A declaration file of the project is written as it is, for the files that import it.
        let text = match checker.emit_declaration_file(file) {
            Some(text) => Some((text, false)),
            None => checker.file_text(file).map(|text| (text.to_vec(), true)),
        };
        let text = text.map(|(text, is_source)| Emitted {
            imports: bundler_targets(resolve_imports(checker, file, &text)),
            text,
            is_source,
        });
        if let Some(emitted) = &text {
            describe_modules(checker, &emitted.imports, &described);
        }
        let source = checker.file_path(file);
        let native = bundler_path(source);
        if text.is_some() && entry_paths.contains(&native) {
            let names = checker.declared_value_exports(file);
            let mut exports = exports.lock();
            exports.retain(|known| *known.entry_point != native[..]);
            exports.push(DeclaredExports {
                entry_point: native.into_boxed_slice(),
                names: names.into_iter().map(Vec::into_boxed_slice).collect(),
            });
        }
        let mut emitted = emitted.lock();
        match text {
            Some(text) => emitted.insert(source.to_vec(), text),
            None => emitted.remove(source),
        };
    };
    let has_configuration = tsconfig.is_some()
        || entry_paths.iter().any(|path| {
            let path = bun_paths::Path::resolve(&[cwd, path]);
            tsconfig_of_package(&from_native(&path)).is_some()
        });
    let flags = [&b"--declaration"[..], b"--declarationMap", b"false"];
    let libs = if has_configuration {
        &[][..]
    } else {
        &LIBS_WITHOUT_CONFIGURATION
    };
    let command_line = bun_sema_driver::parse_command_line(&[&flags, libs].concat(), cwd);
    let request = Request {
        plan_options: PlanOptions {
            after_file_only_for_checked_files: true,
            stays_inside_package: true,
            ..Default::default()
        },
        after_file: Some(&emit),
        ..request(
            cwd,
            tsconfig,
            &paths,
            &command_line.compiler_options,
            0,
            None,
        )
    };
    let provided = with_pages(cwd, provided);
    let report = bun_sema_driver::check_provided_then(&request, provided, |report| report);
    add_to_log(&report, log);
    if !report.is_ok() {
        return false;
    }
    let emitted = std::mem::take(&mut *emitted.lock());
    let mut module_types = module_types.take();
    for module in &mut module_types {
        if let Some(emitted) = emitted.get(&module.path[..]).filter(|it| !it.is_source) {
            module.emitted_declarations = emitted.text[..].into();
        }
    }
    *MODULE_TYPES.lock() = module_types;
    *DESCRIBED_MODULES.lock() = std::mem::take(&mut *described.lock());
    *declared_exports = std::mem::take(&mut *exports.lock());
    *EMITTED_FILES.lock() = emitted
        .into_iter()
        .map(|(source, emitted)| DeclarationFile {
            source: bundler_path(&source),
            text: emitted.text,
            imports: emitted.imports,
            is_source: emitted.is_source,
        })
        .collect();
    true
}

struct Emitted {
    text: Vec<u8>,
    imports: Vec<Import>,
    is_source: bool,
}

/// The checker spells a path its own way, and the build knows the file by the path the bundler read it at.
fn bundler_targets(mut imports: Vec<Import>) -> Vec<Import> {
    for import in &mut imports {
        match &mut import.target {
            Target::Source(source) | Target::Ambient(source) => *source = bundler_path(source),
            Target::Described { source, .. } => *source = bundler_path(source),
            Target::Package(_) | Target::Unresolved => {}
        }
    }
    imports
}

/// Writes the declaration file of each imported module that has none of its own, such as a JSON file. Any number
/// of files import the same module, and the text is the same whichever of them describes it.
fn describe_modules(
    checker: &mut Checker<'_, '_>,
    imports: &[Import],
    described: &Guarded<BTreeMap<Vec<u8>, DescribedModule>>,
) {
    for import in imports {
        let Target::Described { source, module } = &import.target else {
            continue;
        };
        if described.lock().contains_key(source) {
            continue;
        }
        let text = checker.describe_module(*module);
        // What the description names, it names from the file that declares the module.
        let imports = bundler_targets(resolve_imports(checker, module.file, &text));
        let module = DescribedModule { text, imports };
        described.lock().insert(source.clone(), module);
    }
}

pub(super) fn bundler_path(path: &[u8]) -> Vec<u8> {
    let mut path = to_native(path).to_vec();
    bun_paths::to_native_in_place::<u8>(&mut path);
    path
}

fn add_to_log(report: &Report, log: &mut bun_ast::Log) {
    for reported in &report.diagnostics {
        let kind = match reported.category {
            Category::Error => bun_ast::Kind::Err,
            Category::Warning => bun_ast::Kind::Warn,
            Category::Suggestion | Category::Message => continue,
        };
        match kind {
            bun_ast::Kind::Err => log.errors += 1,
            _ => log.warnings += 1,
        }
        log.add_msg(bun_ast::Msg {
            kind,
            data: log_data_of(reported),
            metadata: format::metadata_of(reported),
            notes: reported.related.iter().map(log_data_of).collect(),
            ..Default::default()
        });
    }
    for file in &report.incomplete {
        let path = to_native(&file.path);
        log.add_error_fmt(
            None,
            bun_ast::Loc::EMPTY,
            format_args!("{}", BStr::new(&file.message(path))),
        );
    }
}
