use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use bstr::BStr;
use bun_bundler::options::{DeclaredExports, TypeChecked};
use bun_core::fmt::format_json_string_utf8;
use bun_paths::Path;
use bun_sema::check::aot::DiagnosticClass;
use bun_sema::check::{Checker, ExportKind};
use bun_sema::program::{BuildFiles, BuildOutput, FileId, change_to_declaration_extension};
use bun_sema::resolve::{is_javascript, output_declaration_file_name};
use bun_sema::util::SharedSort;
use bun_sema_driver::declaration_imports::{
    Declarations, Described, Import, LinkageOf, Target, describe, resolve_imports,
};
use bun_sema_driver::host::{
    Provided, check_entry_point_dirs, from_native, package_around, subpath_named_after, to_native,
    types_named_for,
};
use bun_sema_driver::typed_files::{ModuleTypes, tsconfig_of_package};
use bun_sema_driver::{Category, PlanOptions, Report, Request, ScriptKind, format};
use bun_threading::Guarded;

use super::typed_files::NotedModuleTypes;
use super::{
    Entries, KillSwitch, Paths, already_read, command_runs_external_code, has_types_with,
    log_data_of, provided_content_mappers, request, script_kind_of, script_kinds_by_extension,
    with_pages,
};
use crate::cli::compile_command::{declaration_path, declaration_path_beside};

/// A package without a configuration file is written for every runtime: it gets the globals that all of them have.
pub(super) const LIBS_WITHOUT_CONFIGURATION: [&[u8]; 2] =
    [b"--lib", b"esnext,dom,dom.iterable,dom.asynciterable"];

/// "'{0}' was also declared here.", "and here."
const ALSO_DECLARED: [u32; 2] = [6203, 6204];

/// TypeScript also says so for `a.#b` in unchecked JavaScript if JSDoc gives `a` another type. The bundler checks it.
const PRIVATE_FIELD_IS_NOT_DECLARED: u32 = 1111;

pub(crate) struct DeclarationFile {
    pub(crate) source: Vec<u8>,
    /// `source` with the extension of its declaration file (`ChangeToDeclarationExtension`). Empty unless the checker
    /// emitted the file, or inferred it from data.
    pub(crate) beside_source: Vec<u8>,
    /// The build spells its module specifiers for the place where it writes the file.
    pub(crate) declarations: Declarations,
    pub(crate) is_in_bundle: bool,
    pub(crate) origin: Origin,
    /// Those that it has the types of.
    pub(crate) entry_points: Vec<Vec<u8>>,
    /// If it has `entry_points`.
    pub(crate) exports: Vec<(Vec<u8>, ExportKind)>,
    /// The properties of their `module.exports`, if it has an `export default` and they're known.
    pub(crate) assigned: Option<Vec<Vec<u8>>>,
}

impl DeclarationFile {
    pub(crate) fn new(
        source: Vec<u8>,
        mut declarations: Declarations,
        origin: Origin,
    ) -> DeclarationFile {
        for import in &mut declarations.imports {
            if let Target::Source(source) | Target::Described(source, _) = &mut import.target {
                *source = bundler_path(source);
            }
        }
        DeclarationFile {
            source,
            beside_source: Vec::new(),
            declarations,
            is_in_bundle: false,
            origin,
            entry_points: Vec::new(),
            exports: Vec::new(),
            assigned: None,
        }
    }

    pub(crate) fn has_default_export(&self) -> bool {
        !self.declarations.has_export_assignment && self.exports.iter().any(|it| it.0 == b"default")
    }

    /// `export default a` for `module.exports = a`
    pub(crate) fn has_default_for_module(&self) -> bool {
        (self.assigned.as_ref()).is_some_and(|it| !it.iter().any(|it| it == b"default"))
            && (self.exports).contains(&(b"default".to_vec(), ExportKind::OwnValue))
    }

    pub(crate) fn imported_sources(&self) -> impl Iterator<Item = &[u8]> {
        self.declarations.imports.iter().filter_map(Import::source)
    }
}

#[derive(PartialEq, Eq)]
pub(crate) enum Origin {
    /// Emitted for a source that the entry points import.
    Imported,
    /// Emitted for a source that only types lead to.
    NamedByTypes,
    /// `source` is a declaration file of the project.
    HandWritten,
    /// `source` is a declaration file at this path in `outdir`: an earlier build wrote it, or the sources are there.
    InOutdir(Vec<u8>),
    Described(Described),
}

// `BundleOptions::type_check` only answers whether the build goes on, so what it emits waits here.
static EMITTED_FILES: Guarded<Vec<DeclarationFile>> = Guarded::new(Vec::new());

static MODULE_TYPES: Guarded<(Vec<ModuleTypes>, Option<BuildFiles>)> =
    Guarded::new((Vec::new(), None));

pub(crate) fn take_declaration_files() -> Vec<DeclarationFile> {
    std::mem::take(&mut *EMITTED_FILES.lock())
}

pub(crate) fn take_module_types() -> (Vec<ModuleTypes>, Option<BuildFiles>) {
    std::mem::take(&mut *MODULE_TYPES.lock())
}

/// `BundleOptions::type_check` for `bun build --dts`.
pub(crate) fn check_and_emit_declarations_for_build_command(
    checked: TypeChecked,
    log: &bun_ast::Log,
    writes_package_json: bool,
) -> bool {
    let content_mappers = command_runs_external_code().then(KillSwitch::default);
    emit_declarations(checked, log, writes_package_json, content_mappers.as_ref())
}

/// `BundleOptions::type_check` for `Bun.build({ dts: true })`.
pub(crate) fn check_and_emit_declarations(
    checked: TypeChecked,
    log: &bun_ast::Log,
    writes_package_json: bool,
) -> bool {
    emit_declarations(checked, log, writes_package_json, None)
}

/// `check_and_emit_declarations` with `check: { runExternalCode: true }`. The command line of the process has no say in
/// it.
pub(crate) fn check_and_emit_declarations_with_external_code(
    checked: TypeChecked,
    log: &bun_ast::Log,
    writes_package_json: bool,
) -> bool {
    use crate::api::js_bundle_completion_task::kill_switch_of;
    let content_mappers = checked.completion.map(kill_switch_of).unwrap_or_default();
    emit_declarations(checked, log, writes_package_json, Some(&content_mappers))
}

/// `content_mappers`: see `provided_content_mappers`.
fn emit_declarations(
    checked: TypeChecked,
    log: &bun_ast::Log,
    writes_package_json: bool,
    content_mappers: Option<&KillSwitch>,
) -> bool {
    let TypeChecked {
        cwd,
        tsconfig,
        conditions,
        loaders,
        entry_points,
        sources,
        values,
        completion: _,
        outdir,
        root_dir,
        output_path_of,
        linkage_of,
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
    let values: Vec<_> = values.iter().filter(|it| !is_source(&it.0)).collect();
    if paths.is_empty() && values.is_empty() {
        return true;
    }
    if !paths.is_empty() && !check_entry_point_dirs(cwd, &paths, log) {
        return false;
    }
    let is_only = paths.len() == 1;
    let mut entry_points: Vec<EntryPoint> = (paths.into_iter().map(|it| (it, EntryKind::Source)))
        .chain(values.iter().map(|it| (it.0.to_vec(), EntryKind::Value)))
        .map(|(as_written, kind)| EntryPoint {
            source: Path::resolve(&[cwd, &as_written]).to_vec(),
            as_written,
            kind,
            hand_written: None,
            specifiers: Vec::new(),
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

    let build_files = build_files(
        cwd,
        outdir,
        &mut entry_points.iter().map(|it| &it.source[..]),
        &mut sources.iter().map(|it| it.0),
    );
    let written = (!outdir.is_empty()).then(|| from_native(&Path::resolve(&[cwd, outdir])));
    let types_named_for = |source: &[u8]| {
        let root_dir = root_dir.filter(|_| is_javascript(source))?;
        let in_root = bun_paths::strip_prefix(source, root_dir).map(bun_paths::to_portable);
        // As in `find_exported_files`, but data entry points don't count.
        let published = match is_only {
            true => Some(b".".to_vec()),
            false => in_root.as_deref().map(subpath_named_after),
        };
        let published = published.filter(|_| writes_package_json);
        let built = written.as_deref().zip(in_root.as_deref());
        types_named_for(source, built, published, &build_files.inputs)
    };
    let outdir = Outdir::open(cwd, outdir);
    for it in &mut entry_points {
        let (specifiers, named) = types_named_for(&it.source).unwrap_or_default();
        it.specifiers = specifiers;
        it.hand_written = (it.declaration_files_beside().into_iter().chain(named))
            .map(|it| bundler_path(&from_native(&it)))
            .find(|path| bun_sys::exists(path) && outdir.path_of(path).is_none());
    }
    let bundled: BTreeSet<&[u8]> = sources.iter().map(|it| it.0).collect();
    let outputs_of = |it: &EntryPoint| {
        let output = output_path_of(&it.as_written)?;
        let dirs = [to_native(written.as_ref()?), outdir.0.as_ref()?.as_bytes()];
        // With `--allow-overwrite` the old JavaScript can be in the bundle, and the old types describe it.
        if (dirs.iter()).any(|it| bundled.contains(Path::resolve(&[it, &output]).as_bytes())) {
            return None;
        }
        let path = match root_dir {
            Some(_) => declaration_path_beside(&output),
            None => declaration_path(&output)?,
        };
        let has_hand_written_types = Arc::default();
        let inside = |dir: &[u8]| BuildOutput {
            path: from_native(&Path::resolve(&[dir, &path])),
            source: from_native(&it.source),
            hand_written: it.hand_written.as_deref().map(from_native),
            has_hand_written_types: Arc::clone(&has_hand_written_types),
        };
        Some(dirs.map(inside))
    };
    let typed = (entry_points.iter()).filter(|it| it.kind == EntryKind::Source);
    let hand_written = entry_points
        .iter()
        .filter_map(|it| it.hand_written.as_ref());
    let build_files = BuildFiles {
        publishes_types: true,
        roots: (typed.clone().map(|it| &it.source).chain(hand_written))
            .map(|it| from_native(it))
            .collect(),
        outputs: typed.filter_map(outputs_of).flatten().collect(),
        ..build_files
    };

    // A task of the checker can run again: the last time counts.
    let emitted: Guarded<BTreeMap<Vec<u8>, Emitted>> = Guarded::new(BTreeMap::new());
    let described = DescribedFiles::new(BTreeMap::new());
    let check = |project: Option<&[u8]>, roots: &[Vec<u8>], types: Option<&NotedModuleTypes>| {
        // Their project can be another one, with other options.
        let finished: BTreeSet<Vec<u8>> = emitted.lock().keys().cloned().collect();
        let is_in_project = |it: &&BuildOutput| {
            let emitted = emitted.lock();
            let mut inputs = it.inputs().filter_map(|it| emitted.get(it));
            inputs.all(|it| it.project == project.unwrap_or_default())
        };
        let emit = |checker: &mut Checker<'_, '_>, file: FileId| {
            let source = checker.file_path(file);
            if finished.contains(source) {
                return;
            }
            if let Some(module_types) = types {
                module_types.note(checker, file);
            }
            let context = (&entry_points[..], &outdir, &described);
            let found = emit_file(checker, file, context, linkage_of);
            if let Some(found) = &found {
                describe_imports(checker, file, &found.file, &described, linkage_of);
            }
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
            content_mappers: provided_content_mappers(content_mappers.cloned()),
            build_files: BuildFiles {
                outputs: (build_files.outputs.iter().filter(is_in_project).cloned()).collect(),
                ..build_files.clone()
            },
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
            !finished.contains(&it.path)
                && (twins.is_empty() || !rest.is_empty())
                && it.code != PRIVATE_FIELD_IS_NOT_DECLARED
        });
        // JavaScript can do without a declaration file if no types lead to it.
        let needed = find_needed(&emitted.lock(), &described.lock());
        report
            .diagnostics
            .retain(|it| match (it.class, bundler_path(&it.path)) {
                (DiagnosticClass::DeclarationFile, path) => {
                    !is_javascript(&path) || needed.contains(&path)
                }
                // The options of another package can be others.
                (_, path) => types.is_some() || package_around(&path) == package_around(&roots[0]),
            });
        report.incomplete.retain(|it| !finished.contains(&it.path));
        report
    };

    let hand_written = entry_points.iter().filter_map(|it| it.hand_written.clone());
    let roots: Vec<Vec<u8>> = (entry_points.iter())
        .filter(|it| it.kind == EntryKind::Source)
        .map(|it| it.as_written.clone())
        .chain(hand_written)
        .collect();
    let module_types = NotedModuleTypes::default();
    if !roots.is_empty() {
        let report = check(tsconfig, &roots, Some(&module_types));
        add_to_log(&report, log);
        if !report.is_ok() {
            return false;
        }
    }
    // The check follows imports, and the type of a global can be declared in a file that no import leads to.
    let imported: BTreeSet<Vec<u8>> = emitted.lock().keys().cloned().collect();
    let mut tried: BTreeSet<Vec<u8>> = BTreeSet::new();
    loop {
        let unchecked = next_project_to_check(&emitted.lock(), &described.lock(), &mut tried);
        let Some((project, roots)) = unchecked else {
            break;
        };
        let report = check(project.as_deref(), &roots, None);
        if !report.is_ok() {
            add_to_log(&report, log);
            return false;
        }
    }

    let emitted = std::mem::take(&mut *emitted.lock());
    let mut module_types = module_types.take();
    for module in &mut module_types {
        if let Some(emitted) = emitted.get(&module.path[..]) {
            module.emitted_declarations = emitted.text[..].into();
        }
    }
    *MODULE_TYPES.lock() = (module_types, Some(build_files));
    let mut files: Vec<DeclarationFile> = Vec::with_capacity(emitted.len());
    for (path, Emitted { mut file, .. }) in emitted {
        file.is_in_bundle = bundled.contains(&file.source[..]);
        if file.origin == Origin::Imported && !imported.contains(&path) {
            file.origin = Origin::NamedByTypes;
        }
        files.push(file);
    }
    let first = files.len();
    files.extend(std::mem::take(&mut *described.lock()).into_values());
    // Files with the same name are numbered in this order, and `\` doesn't sort like `/`.
    files[first..].shared_sort_by_cached_key(|it| bun_paths::to_portable(&it.source).into_owned());
    for inferred in describe_values(cwd, &values) {
        let source = &inferred.entry_points[0];
        let imported = [source, &b".ts"[..]].concat();
        let is_imported = |it: &&mut DeclarationFile| {
            it.source == imported && matches!(it.origin, Origin::Described(_))
        };
        if let Some(it) = files.iter_mut().find(|it| it.entry_points.contains(source)) {
            // Hand-written types: their default export is the whole value, even if a key is `default`.
            let names = inferred.exports.into_iter().map(|it| it.0);
            let names = names.filter(|it| it != b"default");
            it.assigned = it.has_default_export().then(|| names.collect());
        } else if let Some(it) = files.iter_mut().find(is_imported) {
            (it.entry_points, it.exports) = (inferred.entry_points, inferred.exports);
        } else {
            files.push(inferred);
        }
    }
    for file in &files {
        let names = |is_meant: fn(ExportKind) -> bool| {
            (file.exports.iter().filter(move |it| is_meant(it.1))).map(|it| &it.0)
        };
        let typed = (entry_points.iter()).filter(|it| file.entry_points.contains(&it.source));
        declared_exports.extend(typed.map(|it| {
            DeclaredExports {
                entry_point: it.as_written[..].into(),
                names: (names(|it| !matches!(it, ExportKind::Type | ExportKind::ValueAsType)))
                    .chain(file.assigned.iter().flatten())
                    .map(|it| it[..].into())
                    .collect(),
                const_enums: (names(|it| it == ExportKind::ConstEnum).map(|it| it[..].into()))
                    .collect(),
                has_default_member: file.has_default_export() && !file.has_default_for_module(),
            }
        }));
    }
    *EMITTED_FILES.lock() = files;
    true
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum EntryKind {
    Source,
    /// One of `TypeChecked::values`.
    Value,
}

struct EntryPoint {
    as_written: Vec<u8>,
    source: Vec<u8>,
    kind: EntryKind,
    /// The declaration file that has its types.
    hand_written: Option<Vec<u8>>,
    /// What can import it from its package. Empty unless it's JavaScript that is bundled.
    specifiers: Vec<Vec<u8>>,
}

impl EntryPoint {
    fn declaration_files_beside(&self) -> Vec<Vec<u8>> {
        if self.kind == EntryKind::Source {
            return Vec::from_iter(declaration_file_beside(&self.source));
        }
        let extension = bun_paths::extension(&self.source);
        let stem = &self.source[..self.source.len() - extension.len()];
        vec![
            [stem, b".d", extension, b".ts"].concat(),
            [stem, extension, b".d.ts"].concat(),
        ]
    }

    fn has_types_in(&self, path: &[u8], checker: &Checker<'_, '_>) -> bool {
        // As in `BuildOutput::types`
        let hand_written = (self.hand_written.as_ref()).filter(|it| {
            checker.is_module_at(&from_native(it))
                || self.kind == EntryKind::Source
                    && !checker.has_exports_at(&from_native(&self.source))
        });
        // A content mapper can turn a data file into TypeScript, but the bundle exports the data.
        let source = (self.kind == EntryKind::Source).then_some(&self.source);
        hand_written.or(source).is_some_and(|it| it == path)
    }
}

/// The checker only reads JSON and only emits for code, so each entry point is a `.json` that a `.d.cts` imports. They're
/// in a project of their own, in memory: `resolveJsonModule` would change the real one.
fn describe_values(cwd: &[u8], values: &[&(&[u8], Vec<u8>)]) -> Vec<DeclarationFile> {
    if values.is_empty() {
        return Vec::new();
    }
    let path = |name: &str| Path::from_parts(&[cwd, b".bun-values", name.as_bytes()]).to_vec();
    let options =
        r#"{"compilerOptions":{"strict":true,"module":"preserve","lib":["es5"],"types":[]}}"#;
    let (project, mut roots) = (path("tsconfig.json"), Vec::new());
    let mut files = vec![(project.clone(), options.as_bytes().to_vec())];
    for (index, (_, json)) in values.iter().enumerate() {
        let text = format!("import value = require(\"./{index}.json\");\nexport = value;\n");
        roots.push(path(&format!("{index}.d.cts")));
        files.push((roots[index].clone(), text.into_bytes()));
        files.push((path(&format!("{index}.json")), json.clone()));
    }
    let found = Guarded::new(BTreeMap::new());
    let describe_value = |checker: &mut Checker<'_, '_>, file: FileId| {
        let index = (roots.iter()).position(|it| from_native(it) == checker.file_path(file))?;
        let imports = resolve_imports(checker, file, checker.file_text(file)?, &|_| None).imports;
        let Target::Described(json, what @ Described::Json(_)) = &imports.first()?.target else {
            return None;
        };
        let declarations = describe(checker, file, (json, *what), &|_| None)?;
        let source = Path::resolve(&[cwd, values[index].0]).to_vec();
        // Files are told apart by `source`, and the project can have a real `a.yaml.ts`.
        let unique = [&source[..], b"*.ts"].concat();
        let mut types = DeclarationFile::new(unique, declarations, Origin::Described(*what));
        types.beside_source = [&source[..], b".d.ts"].concat();
        types.entry_points.push(source);
        types.exports = checker.declared_exports(file, &|_| None);
        found.lock().insert(index, types)
    };
    let paths = Paths::EntryPoints(Entries {
        paths: &roots,
        ..Default::default()
    });
    let request = Request {
        plan_options: PlanOptions {
            skips_file_diagnostics: true,
            ..Default::default()
        },
        after_file: Some(&|checker, file| drop(describe_value(checker, file))),
        ..request(cwd, Some(&project), &paths, &[], 0, None)
    };
    let provided = Provided {
        already_read: already_read(cwd, &mut files.iter().map(|it| (&it.0[..], &it.1[..]))),
        ..Default::default()
    };
    bun_sema_driver::check_provided_then(&request, provided, drop);
    std::mem::take(&mut *found.lock()).into_values().collect()
}

/// The sources that the types of the entry points lead to.
fn find_needed(
    emitted: &BTreeMap<Vec<u8>, Emitted>,
    described: &BTreeMap<Vec<u8>, DeclarationFile>,
) -> BTreeSet<Vec<u8>> {
    let files = emitted
        .values()
        .map(|it| &it.file)
        .chain(described.values());
    let files: BTreeMap<&[u8], &DeclarationFile> = files.map(|it| (&it.source[..], it)).collect();
    let roots = files
        .values()
        .filter(|it| !it.entry_points.is_empty() || !is_javascript(&it.source));
    let mut pending: Vec<&[u8]> = roots.map(|it| &it.source[..]).collect();
    let mut needed = BTreeSet::new();
    while let Some(source) = pending.pop() {
        if needed.insert(source.to_vec()) {
            pending.extend(
                files
                    .get(source)
                    .iter()
                    .flat_map(|it| it.imported_sources()),
            );
        }
    }
    needed
}

pub(super) fn build_files(
    cwd: &[u8],
    outdir: &[u8],
    entry_points: &mut dyn Iterator<Item = &[u8]>,
    sources: &mut dyn Iterator<Item = &[u8]>,
) -> BuildFiles {
    let entry_points: Vec<Path> = entry_points.map(|it| Path::resolve(&[cwd, it])).collect();
    let sources = sources.map(|it| from_native(&Path::resolve(&[cwd, it])));
    let inputs = (entry_points.iter().map(|it| from_native(it)))
        .chain(sources)
        .collect();
    let mut packages: Vec<Vec<u8>> = (entry_points.iter())
        .map(|it| package_around(it).unwrap_or_default().1)
        .collect();
    packages.dedup();
    if outdir.is_empty() {
        return BuildFiles {
            inputs,
            packages,
            ..Default::default()
        };
    }
    let may_only_have_outputs = |directory: &&[u8]| {
        let is_outside = |path: &[u8]| bun_paths::strip_prefix(path, directory).is_none();
        is_outside(cwd) && entry_points.iter().all(|it| is_outside(it))
    };
    let written = Path::resolve(&[cwd, outdir]);
    // `dist` for `dist/esm` and `dist/cjs`
    let above = bun_paths::ancestors::<u8>(&written).skip(1);
    let outermost = above.take_while(may_only_have_outputs).last();
    let real = real_directory(&written);
    BuildFiles {
        output_directories: (real.iter().map(|it| from_native(it)))
            .chain([from_native(outermost.unwrap_or(&written))])
            .collect(),
        inputs,
        packages,
        ..Default::default()
    }
}

/// By its real path.
struct Outdir(Option<Path>);

impl Outdir {
    fn open(cwd: &[u8], outdir: &[u8]) -> Outdir {
        let outdir = (!outdir.is_empty()).then(|| Path::resolve(&[cwd, outdir]));
        // The first build has yet to make it.
        Outdir(outdir.and_then(|path| {
            bun_paths::ancestors::<u8>(&path).find_map(|it| {
                let rest = bun_paths::strip_prefix(&path, it)?;
                Some(Path::resolve(&[&real_directory(it)?, rest]))
            })
        }))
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
    let mut buffer = bun_paths::path_buffer_pool::get();
    let real = bun_sys::realpath(&Path::from(path), &mut buffer);
    real.ok().map(Path::from)
}

/// By source.
type DescribedFiles = Guarded<BTreeMap<Vec<u8>, DeclarationFile>>;

struct Emitted {
    file: DeclarationFile,
    /// As `tsc` writes it. Empty if `file` is a declaration file.
    text: Vec<u8>,
    /// The configuration file that it was checked with. Empty if there is none.
    project: Vec<u8>,
}

fn emit_file(
    checker: &mut Checker<'_, '_>,
    file: FileId,
    (entry_points, outdir, described): (&[EntryPoint], &Outdir, &DescribedFiles),
    linkage_of: LinkageOf<'_>,
) -> Option<Emitted> {
    let source = bundler_path(checker.file_path(file));
    let emitted = checker.emit_declaration_file(file);
    let (text, origin) = match &emitted {
        Some(text) => (&text[..], Origin::Imported),
        None => {
            let text = (checker.file_text(file)).filter(|_| !checker.is_installed(file))?;
            let path = outdir.path_of(&source);
            (text, path.map_or(Origin::HandWritten, Origin::InOutdir))
        }
    };
    let declarations = resolve_imports(checker, file, text, linkage_of);
    let mut found = DeclarationFile::new(source, declarations, origin);
    if emitted.is_some() {
        let files = checker.p.files;
        let (options, case_sensitivity) = (files.options, files.case_sensitivity);
        let source = checker.file_path(file);
        let beside_source = change_to_declaration_extension(options, source, case_sensitivity);
        found.beside_source = bundler_path(&beside_source);
    }
    let is_written_for_it = emitted.is_none() && found.declarations.is_module;
    for it in entry_points {
        if it.has_types_in(&found.source, checker)
            && (is_written_for_it
                || describe_by_name(checker, file, (it, entry_points), described, linkage_of)
                    .is_none())
        {
            found.entry_points.push(it.source.clone());
        }
    }
    if let Some(entry_point) = found.entry_points.first() {
        found.exports = checker.declared_exports(file, linkage_of);
        if found.has_default_export() {
            found.assigned = checker.properties_assigned_at(&from_native(entry_point));
        }
    }
    Some(Emitted {
        file: found,
        text: emitted.unwrap_or_default(),
        project: bundler_path(checker.config_path()),
    })
}

/// `None`: the project has no `declare module` with a name that imports `entry_point`.
fn describe_by_name(
    checker: &mut Checker<'_, '_>,
    file: FileId,
    (entry_point, entry_points): (&EntryPoint, &[EntryPoint]),
    described: &DescribedFiles,
    linkage_of: LinkageOf<'_>,
) -> Option<()> {
    let specifier = (entry_point.specifiers.iter()).find(|it| checker.is_ambient_module(it))?;
    let name = format_json_string_utf8(specifier, Default::default());
    let text = format!("export * from {name};");
    let imports = resolve_imports(checker, file, text.as_bytes(), linkage_of);
    let importer = DeclarationFile::new(Vec::new(), imports, Origin::Imported);
    let Target::Described(source, Described::Ambient(module)) =
        &importer.declarations.imports.first()?.target
    else {
        return None;
    };
    describe_imports(checker, file, &importer, described, linkage_of);
    let exports = checker.exports_and_properties(*module, linkage_of);
    let first = (entry_points.iter()).find(|it| it.specifiers.contains(specifier))?;
    let assigned = checker.properties_assigned_at(&from_native(&first.source));
    let mut described = described.lock();
    let types = described.get_mut(source)?;
    types.exports = exports;
    types.assigned = assigned.filter(|_| types.has_default_export());
    types.entry_points.push(entry_point.source.clone());
    Some(())
}

/// TypeScript takes `a.d.ts` for the types of `a.js`.
pub(crate) fn declaration_file_beside(path: &[u8]) -> Option<Vec<u8>> {
    output_declaration_file_name(path, None).filter(|_| is_javascript(path))
}

fn describe_imports(
    checker: &mut Checker<'_, '_>,
    owner: FileId,
    importer: &DeclarationFile,
    described: &DescribedFiles,
    linkage_of: LinkageOf<'_>,
) {
    let targets = |file: &DeclarationFile| -> Vec<(Vec<u8>, Described)> {
        let targets = (file.declarations.imports.iter()).filter_map(|it| match &it.target {
            Target::Described(source, described) => Some((source.clone(), *described)),
            _ => None,
        });
        targets.collect()
    };
    let (mut pending, mut found) = (targets(importer), BTreeMap::new());
    while let Some((source, what)) = pending.pop() {
        if found.contains_key(&source) || described.lock().contains_key(&source) {
            continue;
        }
        // The specifier stays as it is.
        let Some(it) = describe(checker, owner, (&from_native(&source), what), linkage_of) else {
            continue;
        };
        let file = DeclarationFile::new(source.clone(), it, Origin::Described(what));
        pending.extend(targets(&file));
        found.insert(source, file);
    }
    for (source, file) in found {
        described.lock().entry(source).or_insert(file);
    }
}

/// A project whose declaration files import sources that have none yet, and what to check in it: those, and what was
/// checked, which the configuration file need not include.
fn next_project_to_check(
    emitted: &BTreeMap<Vec<u8>, Emitted>,
    described: &BTreeMap<Vec<u8>, DeclarationFile>,
    tried: &mut BTreeSet<Vec<u8>>,
) -> Option<(Option<Vec<u8>>, Vec<Vec<u8>>)> {
    let known: BTreeSet<&[u8]> = emitted.values().map(|it| &it.file.source[..]).collect();
    let unchecked_by = |importer: &'_ DeclarationFile| -> Vec<Vec<u8>> {
        (importer.declarations.imports.iter())
            .filter_map(|import| match &import.target {
                Target::Source(source) => Some(source),
                _ => None,
            })
            .filter(|source| !known.contains(&source[..]) && !tried.contains(*source))
            .cloned()
            .collect()
    };
    let mut unchecked: BTreeSet<Vec<u8>> = described.values().flat_map(unchecked_by).collect();
    let has_unchecked = |it: &&Emitted| !unchecked.is_empty() || !unchecked_by(&it.file).is_empty();
    let project = &emitted.values().find(has_unchecked)?.project;
    let of_project = || emitted.values().filter(|it| it.project == *project);
    unchecked.extend(of_project().flat_map(|it| unchecked_by(&it.file)));
    let checked = of_project().map(|it| it.file.source.clone());
    let roots = checked.chain(unchecked.iter().cloned()).collect();
    tried.extend(unchecked);
    Some((Some(project.clone()).filter(|it| !it.is_empty()), roots))
}

pub(super) fn bundler_path(path: &[u8]) -> Vec<u8> {
    let mut path = to_native(path).to_vec();
    bun_paths::to_native_in_place::<u8>(&mut path);
    path
}

fn add_to_log(report: &Report, log: &bun_ast::Log) {
    for reported in &report.diagnostics {
        let kind = match reported.category {
            Category::Error => bun_ast::Kind::Err,
            Category::Warning => bun_ast::Kind::Warn,
            Category::Suggestion | Category::Message => continue,
        };
        match kind {
            bun_ast::Kind::Err => log.errors.update(|n| n + 1),
            _ => log.warnings.update(|n| n + 1),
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
