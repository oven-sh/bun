use super::{EntryPointPaths, FolderPaths, FollowedName, LoadedProject};
use crate::diagnostics::ProgramView;
use crate::ir::generated::ModuleRequestKind;
use crate::ir::{InParallel, collect_from_each, for_each_mut};
use crate::link::ProgramModule;
use crate::load::contents::entry_points::NameOfLoad;
use crate::load::contents::worker_entries::{source_path_of, without_separators_of_run};
use crate::load::installed_packages::{InstalledPackages, is_loose_in_node_modules};
use crate::load::loaders::{HostLoaderKind, host_loader_kind, loader_by_path, to_host_loader};
use crate::load::module_paths::PathStyle;
use crate::load::sources::{SourceKind, parsed_source};
use crate::load::{
    EntryPointKind, PerProject, ProgramFile, ProjectId, Sources, file_size, is_host_path,
    read_file_bytes,
};
use crate::module_keys::{encode_code_form, encode_prefixed_form, is_code, path_without_form};
use crate::modules::{ModuleGraph, ModuleRef, SiteAnswer, find_type_attribute};
use crate::report::{ModuleOrigin, ModuleSource, SourceTexts};
use crate::statistics::{Stage, StepClock};
use bun_ast::Loader;
use bun_sema::check::aot::FileOrigin;
use bun_sema::erasure::PackedTypeRanges;
use bun_sema::hir::ExprKind;
use bun_sema::import_sites::{ImportSiteKind, ImportSpecifier, ResolvedFrom, is_load_found_late};
use bun_sema::program::{CodeAnswer, FileId, Files};
use bun_sema::resolve::CodeImportKind;
use bun_sema::util::SharedSort;
use bun_sema_driver::host::to_native;
use rustc_hash::{FxHashMap, FxHashSet};
use std::cell::OnceCell;
use std::ops::Range;

pub(super) fn collect_entry_point_paths(
    project: &LoadedProject<'_, '_>,
    left_out: &[FileId],
) -> Vec<EntryPointPaths> {
    let (files, sources) = (project.loaded.files(), &project.sources);
    let entry_points = sources.entry_points().iter();
    entry_points
        .filter(|it| {
            matches!(
                it.kind,
                EntryPointKind::Main
                    | EntryPointKind::Additional
                    | EntryPointKind::LoadedByTestRunner
            ) && left_out.binary_search(&it.file).is_err()
        })
        .map(|it| {
            let public_path = sources.public_path(it.file).to_vec();
            let file_name = files.module(it.file).file_name();
            EntryPointPaths {
                source_path: match is_host_path(file_name) {
                    true => public_path.clone(),
                    false => source_path_of(file_name),
                },
                public_path,
            }
        })
        .collect()
}

fn folder_of(path: &[u8], style: PathStyle) -> &[u8] {
    let separators: &[u8] = if cfg!(windows) || style == PathStyle::Windows {
        b"/\\"
    } else {
        b"/"
    };
    let end = bun_core::strings::last_index_of_any(path, separators);
    &path[..end.unwrap_or(0)]
}

pub(super) fn collect_program_file_paths(
    files: &Files<'_>,
    sources: &Sources,
) -> Vec<(FileId, EntryPointPaths)> {
    let compiled = files.compiled_files().iter();
    compiled
        .filter(|&&file| matches!(sources.kind(file), SourceKind::Program | SourceKind::Data))
        .filter(|&&file| !is_host_path(files.module(file).file_name()))
        .map(|&file| {
            let paths = EntryPointPaths {
                public_path: sources.public_path(file).to_vec(),
                source_path: source_path_of(files.module(file).file_name()),
            };
            (file, paths)
        })
        .collect()
}

fn collect_files_imported_with_types(files: &Files<'_>) -> FxHashSet<FileId> {
    let mut found = FxHashSet::default();
    for &importer in files.compiled_files() {
        let answers = files
            .compiled(importer)
            .map_or(&[][..], |it| it.code_answers);
        let sites = files.analysis(importer).import_sites.iter();
        for (site, answer) in sites.zip(answers) {
            if let CodeAnswer::File(file) = *answer
                && find_type_attribute(files, files.hir(importer), site).is_some()
            {
                found.insert(file);
            }
        }
    }
    found
}

fn find_loader_of_code_form(
    files: &Files<'_>,
    sources: &Sources,
    loaders: &[(Vec<u8>, Loader)],
    imported_with_types: &OnceCell<FxHashSet<FileId>>,
    file: FileId,
) -> Option<Loader> {
    let asked_for = files.compiled(file)?.loader;
    let HostLoaderKind::Loader(loader) = host_loader_kind(asked_for)? else {
        return None;
    };
    if !is_code(loader) || !matches!(sources.kind(file), SourceKind::Program) {
        return None;
    }
    let source = parsed_source(files, file)?;
    let with_query = source.file_with_query.as_ref();
    let name = with_query.map_or_else(|| files.module(file).file_name(), |it| &*it.file);
    let kinds = [
        CodeImportKind::Import,
        CodeImportKind::Require,
        CodeImportKind::EntryPoint,
    ];
    let has_same_loader_without_attribute = kinds.into_iter().any(|kind| {
        let by_path = loader_by_path(loaders, name, kind);
        to_host_loader(by_path, name) == asked_for
    });
    let is_form = source.plugin_module.is_none()
        && (!has_same_loader_without_attribute
            || imported_with_types
                .get_or_init(|| collect_files_imported_with_types(files))
                .contains(&file));
    is_form.then_some(loader)
}

pub(super) fn encode_forms(
    files: &Files<'_>,
    sources: &Sources,
    loaders: &[(Vec<u8>, Loader)],
) -> Vec<u8> {
    let imported_with_types = OnceCell::new();
    let forms = files.compiled_files().iter().filter_map(|&file| {
        let with_query = parsed_source(files, file).and_then(|it| it.file_with_query.as_ref());
        let query = with_query.map_or(&b""[..], |it| &*it.query);
        let public_path = sources.public_path(file);
        match find_loader_of_code_form(files, sources, loaders, &imported_with_types, file) {
            Some(loader) => {
                let file_name = files.module(file).file_name();
                Some(encode_code_form(public_path, file_name, query, loader))
            }
            None => encode_prefixed_form(public_path, query),
        }
    });
    forms.flatten().collect()
}

fn public_path_to_split(sources: &Sources, file: FileId) -> Vec<u8> {
    let style = PathStyle::of_root_of_executable(sources.root_of_executable().unwrap_or_default());
    without_separators_of_run(sources.public_path(file).to_vec(), style)
}

fn list_folders(path_of_file: &[u8]) -> Vec<&[u8]> {
    let mut folders: Vec<&[u8]> = Vec::new();
    for part in bun_core::strings::split(path_of_file, b"/") {
        match part {
            b"" if folders.is_empty() => folders.push(part),
            b"" | b"." => {}
            b".." if folders.len() > 1 => {
                folders.pop();
            }
            _ => folders.push(part),
        }
    }
    folders.pop();
    folders
}

fn find_public_folder(looked_from: &[u8], found: &[u8], found_public: &[u8]) -> Option<Vec<u8>> {
    let (from, found) = (list_folders(looked_from), list_folders(found));
    let mut public = list_folders(found_public);
    let shared = (from.iter().zip(&found))
        .take_while(|(a, b)| a == b)
        .count();
    for folder in found[shared..].iter().rev() {
        if public.pop() != Some(*folder) {
            return None;
        }
    }
    public.extend_from_slice(&from[shared..]);
    Some(public.join(&b'/'))
}

fn find_folder_looked_from(
    files: &Files<'_>,
    sources: &Sources,
    file: FileId,
    site: ImportSiteKind,
    found: FileId,
) -> Option<Vec<u8>> {
    let analysis = files.analysis(file);
    let index = analysis
        .import_sites
        .iter()
        .position(|it| it.kind == site)?;
    let own_name = files.module(file).file_name();
    let looked_from = match analysis.path_to_resolve_from(index) {
        None => own_name.to_vec(),
        Some(ResolvedFrom::File(path)) => files.atoms.bytes(path).to_vec(),
        Some(ResolvedFrom::PathFromOwnFolder(path)) => {
            let path = files.atoms.bytes(path);
            let end = bun_core::strings::last_index_of_char(own_name, b'/').unwrap_or(0);
            match path {
                b"" => own_name[..end].to_vec(),
                _ if path.ends_with(b"/") => [&own_name[..end], b"/", path, b"noop.js"].concat(),
                _ => [&own_name[..end], b"/", path].concat(),
            }
        }
    };
    let from_file = |known: FileId| {
        let name = files.module(known).file_name();
        find_public_folder(&looked_from, name, &public_path_to_split(sources, known))
    };
    from_file(file).or_else(|| from_file(found))
}

/// The path under which require.resolve() gives a file, whatever form of the file the program has.
fn path_of_file_itself<'a>(files: &Files<'_>, sources: &'a Sources, file: FileId) -> &'a [u8] {
    let path = sources.public_path(file);
    let is_query_its_own = bun_core::strings::contains_char(files.module(file).file_name(), b'?');
    path_without_form(path)
        .filter(|_| !is_query_its_own)
        .unwrap_or(path)
}

pub(super) fn collect_names_followed(
    files: &Files<'_>,
    sources: &Sources,
    graph: &ModuleGraph,
    of_loads: &[NameOfLoad],
    left_out: &[FileId],
    in_parallel: InParallel<'_>,
) -> Vec<FollowedName> {
    let collect = |file: FileId, names: &mut Vec<FollowedName>| {
        let mut write_down = |site: ImportSiteKind, name: &[u8], target: FileId| {
            let is_required = !matches!(
                site,
                ImportSiteKind::ImportCall(_) | ImportSiteKind::ImportMetaResolve(_)
            );
            if left_out.binary_search(&target).is_ok() {
                return;
            }
            let Some(folder) = find_folder_looked_from(files, sources, file, site, target) else {
                return;
            };
            let path = match site {
                ImportSiteKind::RequireResolve(_) => path_of_file_itself(files, sources, target),
                _ => sources.public_path(target),
            };
            let found = || Some(path.to_vec());
            names.push(FollowedName {
                folder_and_name_as_written: [&folder[..], b"//", name].concat(),
                public_path_for_require: is_required.then(found).flatten(),
                public_path_for_import: (!is_required).then(found).flatten(),
            });
        };
        for (spelled, site) in graph.names_left_to_loader(file) {
            if let ModuleRef::File(target) = spelled.module {
                write_down(site, files.atoms.bytes(spelled.spelling), target);
            }
        }
        let hir = files.hir(file);
        let decisions = &files.analysis(file).decisions;
        for site in files.analysis(file).import_sites {
            let names_parent = match site.kind {
                ImportSiteKind::RequireResolve(_) => false,
                ImportSiteKind::Require(call)
                    if is_load_found_late(hir, files.bound(file), decisions, call) =>
                {
                    false
                }
                ImportSiteKind::ImportMetaResolve(call) => {
                    !matches!(hir[call].kind, ExprKind::Call(call) if hir[call].args.len() == 1)
                }
                _ => continue,
            };
            match (site.specifier, graph.find_site_answer(file, site.kind)) {
                (
                    ImportSpecifier::Constant(written),
                    Some(SiteAnswer::Module(ModuleRef::File(target))),
                ) if !names_parent => {
                    write_down(site.kind, files.atoms.bytes(written), target);
                }
                (_, Some(SiteAnswer::Computed(candidates)))
                    if matches!(site.kind, ImportSiteKind::RequireResolve(_)) =>
                {
                    for spelled in candidates.spelled_modules() {
                        if let ModuleRef::File(target) = spelled.module {
                            write_down(site.kind, files.atoms.bytes(spelled.spelling), target);
                        }
                    }
                }
                _ => {}
            }
        }
    };
    let mut names = collect_from_each(files.compiled_files(), in_parallel, &collect);
    for load in of_loads {
        if [load.asked_in, load.leads_to]
            .iter()
            .any(|file| left_out.binary_search(file).is_ok())
        {
            continue;
        }
        let public_path = public_path_to_split(sources, load.asked_in);
        let folder = list_folders(&public_path).join(&b'/');
        let found = || Some(sources.public_path(load.leads_to).to_vec());
        names.push(FollowedName {
            folder_and_name_as_written: [&folder[..], b"//", &load.name[..]].concat(),
            public_path_for_require: (load.kind == ModuleRequestKind::Require)
                .then(found)
                .flatten(),
            public_path_for_import: (load.kind == ModuleRequestKind::Import)
                .then(found)
                .flatten(),
        });
    }
    names.shared_sort_unstable();
    names.dedup_by(|later, earlier| {
        let is_same = later.folder_and_name_as_written == earlier.folder_and_name_as_written;
        if is_same {
            let for_require = earlier.public_path_for_require.take();
            earlier.public_path_for_require =
                for_require.or_else(|| later.public_path_for_require.take());
            let for_import = earlier.public_path_for_import.take();
            earlier.public_path_for_import =
                for_import.or_else(|| later.public_path_for_import.take());
        }
        is_same
    });
    names
}

pub(super) fn collect_folder_paths(
    project: &LoadedProject<'_, '_>,
    left_out: &[FileId],
) -> Vec<FolderPaths> {
    let (files, sources) = (project.loaded.files(), &project.sources);
    let style = PathStyle::of_root_of_executable(sources.root_of_executable().unwrap_or_default());
    let compiled = files.compiled_files().iter();
    let mut folders: Vec<(&[u8], &[u8])> = compiled
        .filter(|file| left_out.binary_search(file).is_err())
        .map(|&file| {
            (
                folder_of(sources.public_path(file), style),
                folder_of(to_native(files.module(file).file_name()), PathStyle::Posix),
            )
        })
        .collect();
    folders.dedup();
    folders.shared_sort_unstable();
    folders.dedup();
    let folders = folders.into_iter();
    folders
        .map(|(public_path, source_path)| FolderPaths {
            public_path: public_path.to_vec(),
            source_path: source_path.to_vec(),
        })
        .collect()
}

pub(super) fn collect_source_texts(
    projects: &PerProject<ProgramView<'_, '_>>,
    packages: &InstalledPackages<'_>,
    modules: &[ProgramModule],
    erased_ranges_by_file: &FxHashMap<ProgramFile, PackedTypeRanges>,
    runs_tests: bool,
    in_parallel: InParallel<'_>,
) -> SourceTexts {
    let mut steps = StepClock::new(Stage::LinkAndEmit);
    let mut slots: Vec<Slot> = modules
        .iter()
        .map(|&module| Slot {
            module,
            source: None,
            holds_function_source: false,
        })
        .collect();
    let holds_function_sources =
        runs_tests && has_many_function_sources(projects, erased_ranges_by_file);
    for_each_mut(&mut slots, in_parallel, &|slot| {
        slot.source = create_module_source(
            projects,
            packages,
            slot.module,
            erased_ranges_by_file,
            holds_function_sources,
            &mut slot.holds_function_source,
        );
    });
    let function_sources = hold_function_sources(projects, &mut slots, in_parallel);
    let texts = SourceTexts::new(slots.into_iter().map(|slot| slot.source).collect());
    let texts = texts.with_function_sources(function_sources);
    steps.end_with(|| format!("source texts {} MB", texts.size_of_texts() >> 20));
    texts
}

struct Slot {
    module: ProgramModule,
    source: Option<ModuleSource>,
    /// The text is on disk, and the function source is held apart from it.
    holds_function_source: bool,
}

/// A build with fewer keeps them all.
fn has_many_function_sources(
    projects: &PerProject<ProgramView<'_, '_>>,
    erased_ranges_by_file: &FxHashMap<ProgramFile, PackedTypeRanges>,
) -> bool {
    const FEW: usize = 64 << 20;
    let sizes = erased_ranges_by_file.keys();
    let sizes = sizes.map(|&file| text_of(projects, file).len());
    sizes.sum::<usize>() > FEW
}

fn text_of<'p>(projects: &PerProject<ProgramView<'p, '_>>, file: ProgramFile) -> &'p [u8] {
    let files = projects.get(file.project).files();
    &files.hir(file.file).text[..]
}

fn hold_function_sources(
    projects: &PerProject<ProgramView<'_, '_>>,
    slots: &mut [Slot],
    in_parallel: InParallel<'_>,
) -> Box<[u8]> {
    let mut parts: Vec<Range<usize>> = Vec::with_capacity(slots.len());
    let mut end = 0;
    for slot in &*slots {
        let source = slot.source.as_ref().filter(|_| slot.holds_function_source);
        let start = end;
        end += source.map_or(0, ModuleSource::function_source_len);
        parts.push(start..end);
    }
    let mut bytes = vec![0; end];
    let mut rest = &mut bytes[..];
    let mut places: Vec<(&mut [u8], &Slot)> = Vec::new();
    for (slot, part) in slots.iter().zip(&parts) {
        let (place, behind) = rest.split_at_mut(part.len());
        places.push((place, slot));
        rest = behind;
    }
    for_each_mut(&mut places, in_parallel, &|(place, slot)| {
        if let (ProgramModule::File(file), Some(source), true) =
            (slot.module, &slot.source, slot.holds_function_source)
        {
            source.remove_types_from(text_of(projects, file), place);
        }
    });
    for (slot, part) in slots.iter_mut().zip(parts) {
        if slot.holds_function_source {
            let source = slot.source.take();
            slot.source = source.map(|source| source.with_function_source_at(part));
        }
    }
    bytes.into_boxed_slice()
}

fn create_module_source(
    projects: &PerProject<ProgramView<'_, '_>>,
    packages: &InstalledPackages<'_>,
    module: ProgramModule,
    erased_ranges_by_file: &FxHashMap<ProgramFile, PackedTypeRanges>,
    holds_function_sources: bool,
    holds_function_source: &mut bool,
) -> Option<ModuleSource> {
    let program_file = match module {
        ProgramModule::File(file) => file,
        _ => return None,
    };
    let ProgramFile { project, file } = program_file;
    let view = *projects.get(project);
    let files = view.files();
    if !files.is_compiled(file) {
        return None;
    }
    let text = &files.hir(file).text[..];
    let types = erased_ranges_by_file.get(&program_file).cloned();
    let path = view.sources.diagnostic_path(file);
    let path_on_disk = files.module(file).file_name();
    let (origin, package_name) = find_origin_and_package(view, packages, program_file);
    // Whoever wants a text that is held apart from its function source compares it with what is on disk then.
    let is_on_disk = project == ProjectId::Application
        && match types {
            None => read_file_bytes(path_on_disk).is_some_and(|on_disk| on_disk == text),
            Some(_) => holds_function_sources && file_size(path_on_disk) == Some(text.len() as u64),
        };
    *holds_function_source = is_on_disk && types.is_some();
    let source = match is_on_disk {
        true => ModuleSource::new_on_disk(path, path_on_disk, text),
        false => ModuleSource::new(path, text),
    };
    let source = source.with_function_source(types).with_origin(origin);
    Some(source.with_package_name(package_name))
}

pub(super) fn find_origin_and_package(
    view: ProgramView<'_, '_>,
    packages: &InstalledPackages<'_>,
    file: ProgramFile,
) -> (ModuleOrigin, Option<Box<[u8]>>) {
    let origin = find_module_origin(view, file);
    if origin == ModuleOrigin::Runtime {
        return (origin, None);
    }
    let path_of = |file| view.files().module(file).file_name();
    let path = path_of(file.file);
    let name = packages.name_of_package_with(path);
    let is_in_package = match origin {
        ModuleOrigin::Dependency => name.is_some() || is_loose_in_node_modules(path),
        // A relative path can lead into `node_modules` too.
        _ => {
            let (all, found) = (
                view.files().entry_points(),
                view.sources.found_entry_point_count(),
            );
            let written = all[..all.len().saturating_sub(found)].iter();
            name.is_some() && packages.is_installed_apart_from(path, written.map(|&it| path_of(it)))
        }
    };
    match is_in_package {
        true => (ModuleOrigin::Dependency, name),
        false => (ModuleOrigin::Program, None),
    }
}

fn find_module_origin(view: ProgramView<'_, '_>, file: ProgramFile) -> ModuleOrigin {
    let file = match file.project {
        ProjectId::Application => file.file,
        ProjectId::Runtime => return ModuleOrigin::Runtime,
    };
    match view.origin(file) {
        FileOrigin::DependencySource | FileOrigin::DependencyJavaScript => ModuleOrigin::Dependency,
        FileOrigin::Declarations => match view.files().module(file).is_from_external_library {
            true => ModuleOrigin::Dependency,
            false => ModuleOrigin::Program,
        },
        FileOrigin::Runtime => ModuleOrigin::Runtime,
        FileOrigin::NoFile
        | FileOrigin::ProgramSource
        | FileOrigin::TestedSource
        | FileOrigin::ProgramJavaScript
        | FileOrigin::EvaluatedText => ModuleOrigin::Program,
    }
}
