use std::collections::{BTreeMap, BTreeSet};

use bstr::BStr;
use bun_bundler::options::{
    DeclaredBy, DeclaredDefault, DeclaredExports, Format, ImportedType, TypeChecked,
    path_in_node_modules,
};
use bun_paths::Path;
use bun_sema::check::aot::DiagnosticClass;
use bun_sema::check::{Checker, ModuleExports, ValueOrigin};
use bun_sema::hir::ResolutionMode;
use bun_sema::program::{
    AssigningEntryPoint, BuildFiles, BundledExports, CommonJsImport, FileId, OwnExport, OwnPackage,
};
use bun_sema::resolve::{
    get_declaration_file_extension, is_javascript, output_declaration_file_name, split_package_name,
};
use bun_sema_driver::declaration_imports::{
    Build, GeneratedFile, Global, Node, Package, Publication, Published, Target, declared_path,
    forwarding_to, native, publish, stays_an_import, with_node,
};
use bun_sema_driver::host::{
    Provided, check_entry_point_dirs, from_native, package_around, to_native,
};
use bun_sema_driver::typed_files::{ModuleTypes, tsconfig_of_package};
use bun_sema_driver::{Category, Diagnostic, PlanOptions, Report, Request, ScriptKind, format};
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

/// TypeScript also says so for `a.#b` in unchecked JavaScript if JSDoc gives `a` another type. The bundler checks it.
const PRIVATE_FIELD_IS_NOT_DECLARED: u32 = 1111;

#[derive(Default)]
pub(crate) struct Declarations {
    pub(crate) files: Vec<DeclarationFile>,
    pub(crate) generated: Vec<GeneratedFile>,
    pub(crate) globals: Vec<Global>,
    pub(crate) is_bundled: bool,
}

pub(crate) struct DeclarationFile {
    pub(crate) source: Vec<u8>,
    pub(crate) published: Published,
    /// The one that it has the types of.
    pub(crate) entry_point: Option<Vec<u8>>,
    pub(crate) is_script: bool,
    pub(crate) is_in_bundle: bool,
    pub(crate) origin: Origin,
    pub(crate) names: ExportedNames,
}

/// With the path of the file that declares what each one means. `None`: it can have any, or `outdir` is empty.
pub(crate) type ExportedNames = Option<Vec<(Vec<u8>, Vec<u8>)>>;

#[derive(PartialEq, Eq)]
pub(crate) enum Origin {
    /// Emitted for a source that the entry points import.
    Imported,
    /// Emitted for a source that only the types lead to.
    NamedByTypes,
    /// `source` is a declaration file of the project.
    HandWritten,
    /// `source` is a declaration file at `path` in `outdir`: an earlier build wrote it, or the sources are there.
    InOutdir { path: Vec<u8>, text: Vec<u8> },
}

// `BundleOptions::type_check` only answers whether the build goes on, so what it emits waits here.
static EMITTED: Guarded<Option<Declarations>> = Guarded::new(None);

static MODULE_TYPES: Guarded<Vec<ModuleTypes>> = Guarded::new(Vec::new());

pub(crate) fn take_declarations() -> Declarations {
    EMITTED.lock().take().unwrap_or_default()
}

pub(crate) fn take_module_types() -> Vec<ModuleTypes> {
    std::mem::take(&mut *MODULE_TYPES.lock())
}

pub(crate) fn check_and_emit_declarations(checked: TypeChecked, log: &mut bun_ast::Log) -> bool {
    with_node(checked.cwd, |node| check_and_emit(checked, node, log))
}

fn check_and_emit(checked: TypeChecked, node: &dyn Node, log: &mut bun_ast::Log) -> bool {
    let TypeChecked {
        cwd,
        tsconfig,
        conditions,
        loaders,
        entry_points,
        data_entry_points,
        only_imported,
        assigning,
        sources,
        outdir,
        format,
        matched_conditions,
        bundled_packages,
        writes_package,
        own_package,
        is_external,
        bundled_exports,
        commonjs_imports,
        declared_exports,
        imported_types,
        imports_of_default_member,
    } = checked;
    let by_extension = script_kinds_by_extension(loaders);
    let mut script_kinds: Vec<(Vec<u8>, ScriptKind)> = Vec::new();
    let sources = sources.map(|(path, text, loader)| {
        let script_kind = script_kind_of(loader).filter(|it| it.differs_from_name(path));
        if path_in_node_modules(path).is_none() {
            script_kinds.extend(script_kind.map(|it| (path.to_vec(), it)));
        }
        (path, text)
    });
    let mut sources: Vec<(&[u8], &[u8])> = sources.collect();
    let is_source = |path: &&[u8]| {
        has_types_with(&by_extension, path) || script_kinds.iter().any(|it| it.0 == **path)
    };
    let paths: Vec<Vec<u8>> = (entry_points.filter(is_source))
        .map(<[u8]>::to_vec)
        .collect();
    if paths.is_empty() && data_entry_points.is_empty() {
        return true;
    }
    if !check_entry_point_dirs(cwd, &paths, log) {
        return false;
    }
    let mut entry_points: Vec<EntryPoint> = (paths.into_iter())
        .map(|as_written| EntryPoint {
            source: Path::resolve(&[cwd, &as_written]).to_vec(),
            as_written,
            hand_written: None,
        })
        .collect();
    let of_code = entry_points.len();
    entry_points.extend(data_entry_points.iter().map(|it| {
        let source = Path::resolve(&[cwd, it.0]).to_vec();
        EntryPoint {
            as_written: it.0.to_vec(),
            hand_written: Some(declaration_file_of_data(&source)),
            source,
        }
    }));
    let package = Package::read(cwd, &mut entry_points.iter().map(|it| &it.source[..]));
    let has_configuration = tsconfig.is_some()
        || (entry_points.iter()).any(|it| tsconfig_of_package(&from_native(&it.source)).is_some());
    let flags = [&b"--declaration"[..], b"--declarationMap", b"false"];
    let libs = if has_configuration {
        &[][..]
    } else {
        &LIBS_WITHOUT_CONFIGURATION
    };
    let command_line = bun_sema_driver::parse_command_line(&[&flags, libs].concat(), cwd);

    let mut build_files = build_files(
        cwd,
        outdir,
        &mut entry_points.iter().map(|it| &it.source[..]),
        &mut sources.iter().map(|it| it.0),
    );
    let outdir = Outdir::open(cwd, outdir);
    for it in (entry_points.iter_mut()).filter(|it| is_javascript(&it.source)) {
        let named = package.types_of(&it.source).map(<[u8]>::to_vec);
        it.hand_written = (declaration_file_beside(&it.source).into_iter().chain(named))
            .find(|path| bun_sys::exists(path) && outdir.path_of(path).is_none());
    }
    let forwarding = forward_to_shared_types(&mut entry_points);
    (build_files.matched_conditions).extend(matched_conditions.iter().map(|it| it.to_vec()));
    let bundled_packages = bundled_packages.iter().map(|it| split_package_name(it).0);
    (build_files.bundled_packages).extend(bundled_packages.map(<[u8]>::to_vec));
    build_files.scripts_become_modules = writes_package;
    let only_imported: BTreeSet<&[u8]> = only_imported.iter().copied().collect();
    let named = (entry_points.iter()).filter(|it| !only_imported.contains(&it.as_written[..]));
    (build_files.entry_points).extend(named.map(|it| from_native(&it.source)));
    let assigning = assigning.iter().map(|it| AssigningEntryPoint {
        path: from_native(&Path::resolve(&[cwd, it.0])),
        is_commonjs: it.1,
    });
    build_files.assigning_entry_points.extend(assigning);
    (build_files.bundled_exports).extend(bundled_exports.iter().map(|it| BundledExports {
        importer: from_native(it.importer),
        specifier: it.specifier.to_vec(),
        names: it.names.iter().map(|it| it.to_vec()).collect(),
    }));
    (build_files.commonjs_imports).extend(commonjs_imports.iter().map(|it| CommonJsImport {
        importer: from_native(it.importer),
        specifier: it.specifier.to_vec(),
        is_dynamic: it.is_dynamic,
        is_in_es_module: it.is_in_es_module,
    }));
    (build_files.hand_written_types).extend(entry_points.iter().filter_map(|it| {
        Some((
            from_native(it.hand_written.as_ref()?),
            from_native(&it.source),
        ))
    }));
    let own_exports = own_package.exports.iter().filter_map(|export| {
        let entry_point = (entry_points.iter()).find(|it| *it.source == *export.entry_point)?;
        Some(OwnExport {
            specifier: export.specifier.to_vec(),
            types: from_native(
                entry_point
                    .hand_written
                    .as_ref()
                    .unwrap_or(&entry_point.source),
            ),
            has_conditions: export.has_conditions,
        })
    });
    build_files.own_package = OwnPackage {
        name: own_package.name.to_vec(),
        directory: own_package.directory.as_deref().map(from_native),
        exports: own_exports.collect(),
        flexible_peers: (own_package.flexible_peers.iter().map(|it| it.to_vec())).collect(),
    };
    let bundled: BTreeSet<&[u8]> = sources.iter().map(|it| it.0).collect();
    let types_of_data = (entry_points[of_code..].iter().zip(data_entry_points)).filter_map(
        |(entry_point, data)| Some((entry_point.hand_written.as_deref()?, &data.1[..])),
    );
    sources.extend(types_of_data.filter(|it| !bun_sys::exists(it.0)));
    sources.extend(forwarding.iter().map(|it| (&it.0[..], &it.1[..])));
    let claimed: Guarded<BTreeMap<Vec<u8>, Vec<u8>>> = Guarded::new(BTreeMap::new());
    let build = Build {
        format: match format {
            Some(Format::Cjs) => ResolutionMode::Require,
            Some(_) => ResolutionMode::Import,
            None => ResolutionMode::None,
        },
        is_external,
        finds_other_version: &|importer, specifier| {
            own_package.finds_other_version(&native(importer), specifier)
        },
        is_in_outdir: &|path| outdir.path_of(&native(path)).is_some(),
        claim: &|id, file| {
            let mut claimed = claimed.lock();
            claimed.entry(id.to_vec()).or_insert_with(|| file.to_vec()) == file
        },
        node,
        package: &package,
    };

    let mut commonjs_imports: BTreeMap<&[u8], Vec<(usize, &CommonJsImport)>> = BTreeMap::new();
    for it in build_files.commonjs_imports.iter().enumerate() {
        (commonjs_imports.entry(&it.1.importer).or_default()).push(it);
    }

    // A task of the checker can run again: the last time counts.
    let emitted: Guarded<BTreeMap<Vec<u8>, Emitted>> = Guarded::new(BTreeMap::new());
    let hidden: Guarded<BTreeSet<Vec<u8>>> = Guarded::new(BTreeSet::new());
    let of_default_member: Guarded<BTreeSet<(usize, bool)>> = Guarded::new(BTreeSet::new());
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
            if checker.is_behind_hand_written_types(file) {
                hidden.lock().insert(source.to_vec());
            }
            let imports = commonjs_imports.get(source).into_iter().flatten();
            let of_member: Vec<(usize, bool)> = imports
                .filter_map(|it| Some((it.0, checker.imports_default_member(file, it.1)?)))
                .collect();
            of_default_member.lock().extend(of_member);
            let found = emit_file(checker, file, &entry_points, &outdir, &build);
            let mut emitted = emitted.lock();
            let earlier = emitted.remove(source);
            if let Some(mut found) = found {
                if let Some(earlier) = earlier {
                    found.publication.keep_claims_of(earlier.publication);
                }
                emitted.insert(source.to_vec(), found);
            }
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
        // A script declares the globals of the declaration file that has its types.
        let has_types_in = |code: &[u8], types: &[u8]| {
            declaration_file_beside(code).as_deref() == Some(types)
                || (build_files.hand_written_types.iter()).any(|it| it.0 == types && it.1 == code)
        };
        report.diagnostics.retain(|it| {
            let others = (it.related.iter()).filter(|it| ALSO_DECLARED.contains(&it.code));
            let (twins, rest): (Vec<_>, Vec<_>) = others.partition(|other| {
                has_types_in(&it.path, &other.path) || has_types_in(&other.path, &it.path)
            });
            !finished.contains(&it.path)
                && (twins.is_empty() || !rest.is_empty())
                && it.code != PRIVATE_FIELD_IS_NOT_DECLARED
        });
        let (emitted, hidden) = (emitted.lock(), hidden.lock());
        report.diagnostics.retain(|it| {
            let beside = declaration_file_beside(&it.path).and_then(|it| emitted.get(&it));
            it.class != DiagnosticClass::DeclarationFile
                || !beside.is_some_and(|it| it.origin == Origin::HandWritten && !it.is_script)
                    && !(build_files.hand_written_types.iter()).any(|types| types.1 == it.path)
                    && !hidden.contains(&it.path)
        });
        report.incomplete.retain(|it| !finished.contains(&it.path));
        report
    };

    let hand_written = entry_points.iter().filter_map(|it| it.hand_written.clone());
    let roots: Vec<Vec<u8>> = (entry_points[..of_code].iter())
        .map(|it| it.as_written.clone())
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
        let mut report = check(project.as_deref(), &roots, None);
        let emitted = emitted.lock();
        let installed: BTreeSet<Vec<u8>> = (emitted.values())
            .flat_map(|it| &it.publication.installed_sources)
            .map(|it| from_native(it))
            .collect();
        // Bundles that other builds wrote can have the globals of a script too.
        let may_conflict = |it: &Diagnostic| {
            it.class == DiagnosticClass::Semantic
                && emitted.get(&it.path).is_some_and(|it| it.is_script)
        };
        report.diagnostics.retain(|it| {
            !installed.contains(&it.path)
                && !may_conflict(it)
                && outdir.path_of(&native(&it.path)).is_none()
        });
        if !report.is_ok() {
            add_to_log(&report, log);
            return false;
        }
    }

    imports_of_default_member.extend(of_default_member.lock().iter());
    let emitted = std::mem::take(&mut *emitted.lock());
    let mut module_types = module_types.take();
    for module in &mut module_types {
        let file = emitted.get(&module.path[..]);
        if let Some(file) = file.filter(|it| it.origin == Origin::Imported) {
            module.emitted_declarations = file.text[..].into();
        }
    }
    *MODULE_TYPES.lock() = module_types;
    let mut declarations = Declarations {
        is_bundled: format.is_some(),
        ..Default::default()
    };
    for (path, mut emitted) in emitted {
        let is_hidden = hidden.lock().contains(&path);
        if emitted.origin == Origin::Imported && (is_hidden || !imported.contains(&path)) {
            emitted.origin = Origin::NamedByTypes;
        }
        let entry_point = emitted.exports.as_ref().map(|it| &it.entry_point);
        let entry_point = entry_point.filter(|_| !is_hidden);
        declarations.files.push(DeclarationFile {
            is_in_bundle: bundled.contains(&emitted.source[..]),
            source: emitted.source,
            published: emitted.publication.file,
            entry_point: entry_point.map(|it| Path::resolve(&[cwd, it]).to_vec()),
            is_script: emitted.is_script,
            origin: emitted.origin,
            names: emitted.names,
        });
        declared_exports.extend(emitted.exports);
        imported_types.extend(emitted.imported_types);
        declarations.generated.extend(emitted.publication.generated);
        declarations.globals.extend(emitted.publication.globals);
    }
    *EMITTED.lock() = Some(declarations);
    true
}

struct EntryPoint {
    as_written: Vec<u8>,
    source: Vec<u8>,
    /// The declaration file of the project that has the types of the JavaScript.
    hand_written: Option<Vec<u8>>,
}

/// Each entry point needs a declaration file of its own. Returns the paths and the texts of those that aren't on disk.
fn forward_to_shared_types(entry_points: &mut [EntryPoint]) -> Vec<(Vec<u8>, Vec<u8>)> {
    let mut counts: BTreeMap<Vec<u8>, usize> = BTreeMap::new();
    for path in entry_points.iter().filter_map(|it| it.hand_written.clone()) {
        *counts.entry(path).or_default() += 1;
    }
    let shared = (entry_points
        .iter_mut()
        .filter_map(|it| it.hand_written.as_mut()))
    .filter(|it| counts[&**it] > 1);
    let forwarding = shared.enumerate().filter_map(|(index, path)| {
        let text = bun_sys::File::read_from(bun_core::Fd::cwd(), path).ok()?;
        let text = forwarding_to(&declared_path(bun_paths::basename(path).to_vec()), &text)?;
        let stem = path.len() - get_declaration_file_extension(path).len();
        path.splice(stem..stem, format!(".entry-point-{index}").into_bytes());
        Some((path.clone(), text))
    });
    forwarding.collect()
}

pub(super) fn build_files(
    cwd: &[u8],
    outdir: &[u8],
    entry_points: &mut dyn Iterator<Item = &[u8]>,
    sources: &mut dyn Iterator<Item = &[u8]>,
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
        inputs: (entry_points.iter().map(|it| from_native(it)))
            .chain(sources)
            .collect(),
        packages,
        ..Default::default()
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
    source: Vec<u8>,
    /// As `tsc` writes it.
    text: Vec<u8>,
    publication: Publication,
    is_script: bool,
    origin: Origin,
    /// The configuration file that it was checked with. Empty if there is none.
    project: Vec<u8>,
    /// If it has the types of an entry point.
    exports: Option<DeclaredExports>,
    imported_types: Vec<ImportedType>,
    names: ExportedNames,
}

fn emit_file(
    checker: &mut Checker<'_, '_>,
    file: FileId,
    entry_points: &[EntryPoint],
    outdir: &Outdir,
    build: &Build<'_>,
) -> Option<Emitted> {
    let source = native(checker.file_path(file));
    let (text, origin) = match checker.emit_declaration_file(file) {
        Some(text) => (text, Origin::Imported),
        None => {
            let text = checker.file_text(file)?.to_vec();
            let origin = match outdir.path_of(&source) {
                Some(path) => Origin::InOutdir {
                    path,
                    text: text.clone(),
                },
                None => Origin::HandWritten,
            };
            (text, origin)
        }
    };
    let is_script = checker.module_of_file(file).is_none();
    let entry_point = (entry_points.iter()).find(|it| has_types_of(checker, file, &source, it));
    let imported_types = match origin {
        Origin::Imported => checker.types_imported_like_values(file),
        _ => Vec::new(),
    };
    let imported_types = imported_types.into_iter().map(|it| ImportedType {
        importer: source[..].into(),
        specifier: it.0.into(),
        name: it.1.into(),
    });
    let module = checker.module_of_file(file).filter(|_| outdir.0.is_some());
    let names = module
        .and_then(|it| checker.origins_of_exports(it))
        .map(|names| {
            (names.into_iter())
                .map(|(name, origin)| (name.to_vec(), native(checker.source_path(origin))))
                .collect()
        });
    Some(Emitted {
        names,
        imported_types: imported_types.collect(),
        publication: publish(checker, file, text.clone(), entry_point.is_some(), build),
        exports: entry_point.map(|it| declared_exports_of(checker, file, it, build)),
        source,
        text,
        is_script,
        origin,
        project: native(checker.config_path()),
    })
}

fn has_types_of(
    checker: &Checker<'_, '_>,
    file: FileId,
    path: &[u8],
    entry_point: &EntryPoint,
) -> bool {
    let is_module = |path: &[u8]| {
        let file = checker.file_at(&from_native(path));
        file.is_some_and(|it| checker.module_of_file(it).is_some())
    };
    // `index.d.ts` can be where the project has its globals.
    let hand_written = (entry_point.hand_written.as_deref())
        .filter(|it| is_module(it) || !is_module(&entry_point.source));
    match hand_written {
        Some(hand_written) => hand_written == path && checker.file_text(file).is_some(),
        None => entry_point.source == path,
    }
}

fn declared_exports_of(
    checker: &mut Checker<'_, '_>,
    file: FileId,
    entry_point: &EntryPoint,
    build: &Build<'_>,
) -> DeclaredExports {
    let code = checker.file_at(&from_native(&entry_point.source));
    let mut declared = DeclaredExports {
        entry_point: entry_point.as_written[..].into(),
        names: Vec::new(),
        default: DeclaredDefault::None,
        types: Vec::new(),
        maybe_inherited: Vec::new(),
        assigns_shared_value: code.is_some_and(|it| checker.assigns_a_shared_value(it)),
    };
    let is_commonjs = build.format == ResolutionMode::Require;
    let add_properties = |declared: &mut DeclaredExports, properties: Vec<(Vec<u8>, bool)>| {
        for (name, can_be_inherited) in properties.into_iter().filter(|it| it.0 != b"default") {
            (declared.maybe_inherited).extend(can_be_inherited.then(|| name[..].into()));
            declared.names.push((name.into(), DeclaredBy::Bundle));
        }
    };
    let Some(module) = checker.module_of_file(file) else {
        if let Some(properties) = checker.properties_assigned_in(file) {
            declared.default = DeclaredDefault::WholeModule;
            add_properties(&mut declared, if is_commonjs { properties } else { vec![] });
        }
        return declared;
    };
    let values = checker.declared_value_exports(module, build.format, &|checker, file, name| {
        stays_an_import(checker, file, name, build)
    });
    for (name, origin) in values {
        if matches!(origin, ValueOrigin::Declared | ValueOrigin::None) {
            declared.types.push(name[..].into());
        }
        let by = match origin {
            ValueOrigin::Project => DeclaredBy::Bundle,
            ValueOrigin::Package => DeclaredBy::Import,
            ValueOrigin::Declared => DeclaredBy::TypesOnly,
            ValueOrigin::None => continue,
        };
        if name != b"default" {
            declared.names.push((name.into(), by));
        } else if checker.is_default_member_assigned(module) {
            declared.default = DeclaredDefault::Member;
        } else {
            declared.default = DeclaredDefault::MemberOrWholeModule;
        }
    }
    match checker.module_exports_of(module) {
        _ if checker.assigns_a_default_export(module)
            || checker.describes_a_compiled_default_export(module) =>
        {
            declared.default = DeclaredDefault::Member;
        }
        ModuleExports::Namespace => {}
        ModuleExports::NamespaceWithDefaultProperty if !is_commonjs => {}
        _ if is_commonjs && checker.has_es_module_marker(module) => {}
        _ => declared.default = DeclaredDefault::WholeModule,
    }
    if !is_commonjs {
        return declared;
    }
    if checker.has_to_declare_es_module_marker(module) {
        (declared.names).push((b"__esModule"[..].into(), DeclaredBy::TypesOnly));
    }
    add_properties(&mut declared, checker.properties_of_module_exports(module));
    declared
}

/// TypeScript takes `a.d.ts` for the types of `a.js`.
pub(crate) fn declaration_file_beside(path: &[u8]) -> Option<Vec<u8>> {
    output_declaration_file_name(path, None).filter(|_| is_javascript(path))
}

/// `a.d.toml.ts` or `a.toml.d.ts` for `a.toml`, or else a path that no import leads to.
fn declaration_file_of_data(path: &[u8]) -> Vec<u8> {
    let extension = bun_paths::extension(path);
    let stem = &path[..path.len() - extension.len()];
    let known = [
        [stem, b".d", extension, b".ts"].concat(),
        [path, b".d.ts"].concat(),
    ];
    (known.into_iter().find(|it| bun_sys::exists(it)))
        .unwrap_or_else(|| [path, b".entry-point.d.ts"].concat())
}

/// A project whose declaration files import sources that have none yet, and what to check in it: those, and what was
/// checked, which the configuration file need not include.
fn next_project_to_check(
    emitted: &BTreeMap<Vec<u8>, Emitted>,
    tried: &mut BTreeSet<Vec<u8>>,
) -> Option<(Option<Vec<u8>>, Vec<Vec<u8>>)> {
    let known: BTreeSet<&[u8]> = emitted.values().map(|it| &it.source[..]).collect();
    let unchecked_by = |importer: &'_ Emitted| -> Vec<Vec<u8>> {
        (importer.publication.targets().filter_map(Target::source))
            .filter(|source| !known.contains(source) && !tried.contains(*source))
            .map(<[u8]>::to_vec)
            .collect()
    };
    let project = &(emitted.values().find(|it| !unchecked_by(it).is_empty()))?.project;
    let of_project = || emitted.values().filter(|it| it.project == *project);
    let unchecked: BTreeSet<Vec<u8>> = of_project().flat_map(unchecked_by).collect();
    let checked = of_project().map(|it| it.source.clone());
    let roots = checked.chain(unchecked.iter().cloned()).collect();
    tried.extend(unchecked);
    Some((Some(project.clone()).filter(|it| !it.is_empty()), roots))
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
