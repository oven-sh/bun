use std::collections::{BTreeMap, BTreeSet};

use bstr::BStr;
use bun_bundler::options::{DeclaredExports, TypeChecked};
use bun_paths::Path;
use bun_sema::check::Checker;
use bun_sema::check::aot::DiagnosticClass;
use bun_sema::program::{BuildFiles, FileId, Sym};
use bun_sema::resolve::{is_javascript, output_declaration_file_name};
use bun_sema_driver::declaration_imports::{
    Build, Import, Target, describe_module, resolve_imports,
};
use bun_sema_driver::host::{
    Provided, check_entry_point_dirs, from_native, package_around, to_native,
};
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

/// "'{0}' was also declared here.", "and here."
const ALSO_DECLARED: [u32; 2] = [6203, 6204];

pub(crate) struct DeclarationFile {
    pub(crate) source: Vec<u8>,
    pub(crate) text: Vec<u8>,
    /// Where each module specifier of `text` leads. The build spells them for the place it writes the file.
    pub(crate) imports: Vec<Import>,
    pub(crate) has_export_assignment: bool,
    pub(crate) is_module: bool,
    pub(crate) declares_globals: bool,
    pub(crate) is_in_bundle: bool,
    pub(crate) origin: Origin,
}

#[derive(PartialEq, Eq)]
pub(crate) enum Origin {
    /// Emitted for a source that the entry points import.
    Imported,
    /// Emitted for a source that only a global declaration of the project imports.
    NamedByGlobal,
    /// `source` is a declaration file of the project.
    HandWritten,
    /// `source` is a declaration file at this path in `outdir`: an earlier build wrote it, or the sources are there.
    InOutdir(Vec<u8>),
    /// Written for a JSON file.
    Json,
    /// Written for `declare module "*.txt"`.
    Pattern,
}

// `BundleOptions::type_check` only answers whether the build goes on, so what it emits waits here.
static EMITTED_FILES: Guarded<Vec<DeclarationFile>> = Guarded::new(Vec::new());

static MODULE_TYPES: Guarded<Vec<ModuleTypes>> = Guarded::new(Vec::new());

pub(crate) fn take_declaration_files() -> Vec<DeclarationFile> {
    std::mem::take(&mut *EMITTED_FILES.lock())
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
        outdir,
        is_external,
        declared_exports,
    } = checked;
    let by_extension = script_kinds_by_extension(loaders);
    let mut script_kinds: Vec<(Vec<u8>, ScriptKind)> = Vec::new();
    let sources = sources.map(|(path, text, loader)| {
        let script_kind = script_kind_of(loader).filter(|it| it.differs_from_name(path));
        if !bun_core::strings::contains(path, bun_paths::NODE_MODULES_NEEDLE) {
            script_kinds.extend(script_kind.map(|it| (path.to_vec(), it)));
        }
        (path, text)
    });
    let sources: Vec<(&[u8], &[u8])> = sources.collect();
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
    let entry_points: Vec<EntryPoint> = (paths.into_iter())
        .map(|as_written| EntryPoint {
            source: Path::resolve(&[cwd, &as_written]).to_vec(),
            as_written,
        })
        .collect();
    let has_configuration = tsconfig.is_some()
        || (entry_points.iter()).any(|it| tsconfig_of_package(&from_native(&it.source)).is_some());
    let flags = [&b"--declaration"[..], b"--declarationMap", b"false"];
    let libs = if has_configuration {
        &[][..]
    } else {
        &LIBS_WITHOUT_CONFIGURATION
    };
    let command_line = bun_sema_driver::parse_command_line(&[&flags, libs].concat(), cwd);

    let paths = entry_points.iter().map(|it| &it.source[..]);
    let build_files = build_files(cwd, outdir, paths, sources.iter().map(|it| it.0));
    let outdir = Outdir::open(cwd, outdir);
    let build = Build {
        is_external,
        is_in_outdir: &|path| outdir.path_of(&bundler_path(path)).is_some(),
    };

    // A task of the checker can run again: the last time counts.
    let emitted: Guarded<BTreeMap<Vec<u8>, Emitted>> = Guarded::new(BTreeMap::new());
    let check = |project: Option<&[u8]>, roots: &[Vec<u8>], types: Option<&NotedModuleTypes>| {
        // Their project can be another one, with other options.
        let finished: BTreeSet<Vec<u8>> = emitted.lock().keys().cloned().collect();
        let emit = |checker: &mut Checker<'_, '_>, file: FileId| {
            let source = checker.file_path(file);
            if finished.contains(source) {
                return;
            }
            if let Some(module_types) = types {
                module_types.note(checker, file);
            }
            let found = emit_file(checker, file, &entry_points, &outdir, build);
            let mut emitted = emitted.lock();
            match found {
                Some(found) => emitted.insert(source.to_vec(), found),
                None => emitted.remove(source),
            };
        };
        let paths = Paths::EntryPoints(Entries {
            paths: roots,
            script_kinds: &script_kinds,
            script_kinds_by_extension: &by_extension,
            conditions,
        });
        let request = Request {
            plan_options: PlanOptions {
                after_file_only_for_checked_files: true,
                stays_inside_package: true,
                ..Default::default()
            },
            after_file: Some(&emit),
            ..request(
                cwd,
                project,
                &paths,
                &command_line.compiler_options,
                0,
                None,
            )
        };
        let provided = Provided {
            already_read: already_read(cwd, &mut sources.iter().copied()),
            build_files: build_files.clone(),
            ..Default::default()
        };
        let provided = with_pages(cwd, provided);
        let mut report = bun_sema_driver::check_provided_then(&request, provided, |report| report);
        // A script declares the globals of the `.d.ts` beside it.
        let are_beside = |a: &[u8], b: &[u8]| declaration_file_beside(a).as_deref() == Some(b);
        report.diagnostics.retain(|it| {
            let others = (it.related.iter()).filter(|it| ALSO_DECLARED.contains(&it.code));
            let (twins, rest): (Vec<_>, Vec<_>) = others.partition(|other| {
                are_beside(&it.path, &other.path) || are_beside(&other.path, &it.path)
            });
            !finished.contains(&it.path) && (twins.is_empty() || !rest.is_empty())
        });
        let emitted = emitted.lock();
        report.diagnostics.retain(|it| {
            let beside = declaration_file_beside(&it.path).and_then(|it| emitted.get(&it));
            it.class != DiagnosticClass::DeclarationFile
                || !beside
                    .is_some_and(|it| it.file.origin == Origin::HandWritten && it.file.is_module)
        });
        report.incomplete.retain(|it| !finished.contains(&it.path));
        report
    };

    let hand_written = (entry_points.iter())
        .filter_map(|it| declaration_file_beside(&it.source))
        .filter(|path| bun_sys::exists(path) && outdir.path_of(path).is_none());
    let roots: Vec<Vec<u8>> = (entry_points.iter().map(|it| it.as_written.clone()))
        .chain(hand_written)
        .collect();
    let module_types = NotedModuleTypes::default();
    let report = check(tsconfig, &roots, Some(&module_types));
    add_to_log(&report, log);
    if !report.is_ok() {
        return false;
    }
    // The check follows imports, and the type of a global can be declared in a file that no import leads to.
    let imported: BTreeSet<Vec<u8>> = emitted.lock().keys().cloned().collect();
    let mut tried: BTreeSet<Vec<u8>> = BTreeSet::new();
    loop {
        let unchecked = next_project_to_check(&emitted.lock(), &mut tried);
        let Some((project, roots)) = unchecked else {
            break;
        };
        let report = check(Some(&project), &roots, None);
        if !report.is_ok() {
            add_to_log(&report, log);
            return false;
        }
    }

    let emitted = std::mem::take(&mut *emitted.lock());
    let mut module_types = module_types.take();
    for module in &mut module_types {
        let file = emitted.get(&module.path[..]).map(|it| &it.file);
        if let Some(file) = file.filter(|it| it.origin == Origin::Imported) {
            module.emitted_declarations = file.text[..].into();
        }
    }
    *MODULE_TYPES.lock() = module_types;
    let mut files: Vec<DeclarationFile> = Vec::with_capacity(emitted.len());
    let mut described: BTreeMap<Vec<u8>, DeclarationFile> = BTreeMap::new();
    let bundled: BTreeSet<&[u8]> = sources.iter().map(|it| it.0).collect();
    for (path, mut emitted) in emitted {
        emitted.file.is_in_bundle = bundled.contains(&emitted.file.source[..]);
        if emitted.file.origin == Origin::Imported && !imported.contains(&path) {
            emitted.file.origin = Origin::NamedByGlobal;
        }
        files.push(emitted.file);
        declared_exports.extend(emitted.exports);
        for file in emitted.described {
            described.entry(file.source.clone()).or_insert(file);
        }
    }
    files.extend(described.into_values());
    *EMITTED_FILES.lock() = files;
    true
}

struct EntryPoint {
    as_written: Vec<u8>,
    source: Vec<u8>,
}

pub(super) fn build_files<'a>(
    cwd: &[u8],
    outdir: &[u8],
    entry_points: impl Iterator<Item = &'a [u8]>,
    sources: impl Iterator<Item = &'a [u8]>,
) -> BuildFiles {
    if outdir.is_empty() {
        return BuildFiles::default();
    }
    let entry_points: Vec<Path> = entry_points.map(|it| Path::resolve(&[cwd, it])).collect();
    let may_only_have_outputs = |directory: &&[u8]| {
        let is_outside = |path: &[u8]| bun_paths::strip_prefix(path, directory).is_none();
        is_outside(cwd) && entry_points.iter().all(|it| is_outside(it))
    };
    let written = Path::resolve(&[cwd, outdir]);
    // `dist` for `dist/esm` and `dist/cjs`
    let above = bun_paths::ancestors::<u8>(&written).skip(1);
    let outermost = above.take_while(may_only_have_outputs).last();
    let real = real_directory(&written);
    let mut packages: Vec<Vec<u8>> = (entry_points.iter())
        .map(|it| package_around(it).unwrap_or_default().1)
        .collect();
    packages.dedup();
    let sources = sources.map(|it| from_native(&Path::resolve(&[cwd, it])));
    BuildFiles {
        output_directories: (real.iter().map(|it| from_native(it)))
            .chain([from_native(outermost.unwrap_or(&written))])
            .collect(),
        are_outputs_apart: (real.iter().chain([&written]))
            .all(|it| may_only_have_outputs(&it.as_bytes())),
        inputs: (entry_points.iter().map(|it| from_native(it)))
            .chain(sources)
            .collect(),
        packages,
    }
}

/// By its real path. `None`: nothing is in it.
struct Outdir(Option<Path>);

impl Outdir {
    fn open(cwd: &[u8], outdir: &[u8]) -> Outdir {
        let outdir = Some(outdir).filter(|it| !it.is_empty());
        Outdir(outdir.and_then(|it| real_directory(&Path::resolve(&[cwd, it]))))
    }

    fn path_of(&self, file: &[u8]) -> Option<Vec<u8>> {
        let outdir = self.0.as_ref()?;
        let mut real = real_directory(bun_paths::dirname(file)?)?;
        real.push(bun_paths::basename(file));
        let inside = bun_paths::strip_prefix(&real, outdir)?;
        Some(bun_paths::to_portable(inside).to_vec())
    }
}

fn real_directory(path: &[u8]) -> Option<Path> {
    let directory = bun_sys::Dir::open(path).ok()?;
    bun_sys::get_fd_path_owned(directory.fd()).ok()
}

struct Emitted {
    file: DeclarationFile,
    /// The configuration file that it was checked with. Empty if there is none.
    project: Vec<u8>,
    /// For the modules that `file` imports and that have no declaration file.
    described: Vec<DeclarationFile>,
    /// If `file` has the types of an entry point.
    exports: Option<DeclaredExports>,
}

fn emit_file(
    checker: &mut Checker<'_, '_>,
    file: FileId,
    entry_points: &[EntryPoint],
    outdir: &Outdir,
    build: Build<'_>,
) -> Option<Emitted> {
    let source = bundler_path(checker.file_path(file));
    let (text, origin) = match checker.emit_declaration_file(file) {
        Some(text) => (text, Origin::Imported),
        None => {
            let text = checker.file_text(file)?.to_vec();
            let path = outdir.path_of(&source);
            (text, path.map_or(Origin::HandWritten, Origin::InOutdir))
        }
    };
    let imports = resolve_imports(checker, file, &text, build);
    let described = describe_modules(checker, &imports.list, build);
    let is_declared_here = |it: &&EntryPoint| match origin {
        Origin::HandWritten => declaration_file_beside(&it.source).as_ref() == Some(&source),
        _ => it.source == source,
    };
    let exports = entry_points
        .iter()
        .find(is_declared_here)
        .map(|entry_point| {
            let names = checker.declared_value_exports(file);
            DeclaredExports {
                entry_point: entry_point.as_written[..].into(),
                names: names.into_iter().map(Vec::into_boxed_slice).collect(),
            }
        });
    Some(Emitted {
        file: DeclarationFile {
            source,
            text,
            imports: with_bundler_paths(imports.list),
            has_export_assignment: imports.has_export_assignment,
            is_module: imports.is_module,
            declares_globals: imports.declares_globals,
            is_in_bundle: false,
            origin,
        },
        project: bundler_path(checker.config_path()),
        described,
        exports,
    })
}

/// TypeScript takes `a.d.ts` for the types of `a.js`.
pub(crate) fn declaration_file_beside(path: &[u8]) -> Option<Vec<u8>> {
    output_declaration_file_name(path, None).filter(|_| is_javascript(path))
}

fn with_bundler_paths(mut imports: Vec<Import>) -> Vec<Import> {
    for import in &mut imports {
        if let Target::Source(source) | Target::Described { source, .. } = &mut import.target {
            *source = bundler_path(source);
        }
    }
    imports
}

fn describe_modules(
    checker: &mut Checker<'_, '_>,
    imports: &[Import],
    build: Build<'_>,
) -> Vec<DeclarationFile> {
    let undescribed = |imports: &[Import]| -> Vec<(Vec<u8>, Sym, Origin)> {
        let targets = imports.iter().filter_map(|import| match &import.target {
            Target::Described {
                source,
                module,
                is_pattern,
            } => {
                let origin = match is_pattern {
                    true => Origin::Pattern,
                    false => Origin::Json,
                };
                Some((bundler_path(source), *module, origin))
            }
            _ => None,
        });
        targets.collect()
    };
    let mut described: Vec<DeclarationFile> = Vec::new();
    let mut pending = undescribed(imports);
    while let Some((source, module, origin)) = pending.pop() {
        if described.iter().any(|known| known.source == source) {
            continue;
        }
        // The specifier stays as it is.
        let Some((text, imports)) = describe_module(checker, &source, module, build) else {
            continue;
        };
        pending.extend(undescribed(&imports));
        described.push(DeclarationFile {
            source,
            text,
            imports: with_bundler_paths(imports),
            has_export_assignment: false,
            is_module: true,
            declares_globals: false,
            is_in_bundle: false,
            origin,
        });
    }
    described
}

/// A project whose declaration files import sources that have none yet, and what to check in it: those, and what was
/// checked, which the configuration file need not include. Without one, the imports lead to every file.
fn next_project_to_check(
    emitted: &BTreeMap<Vec<u8>, Emitted>,
    tried: &mut BTreeSet<Vec<u8>>,
) -> Option<(Vec<u8>, Vec<Vec<u8>>)> {
    let known: BTreeSet<&[u8]> = emitted.values().map(|it| &it.file.source[..]).collect();
    let unchecked_by = |importer: &'_ Emitted| -> Vec<Vec<u8>> {
        let files = std::iter::once(&importer.file).chain(&importer.described);
        (files.flat_map(|file| &file.imports))
            .filter_map(|import| match &import.target {
                Target::Source(source) => Some(source),
                _ => None,
            })
            .filter(|source| !known.contains(&source[..]) && !tried.contains(*source))
            .cloned()
            .collect()
    };
    let has_unchecked = |it: &&Emitted| !it.project.is_empty() && !unchecked_by(it).is_empty();
    let project = &emitted.values().find(has_unchecked)?.project;
    let of_project = || emitted.values().filter(|it| it.project == *project);
    let unchecked: BTreeSet<Vec<u8>> = of_project().flat_map(unchecked_by).collect();
    let checked = of_project().map(|it| it.file.source.clone());
    let roots = checked.chain(unchecked.iter().cloned()).collect();
    tried.extend(unchecked);
    Some((project.clone(), roots))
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
