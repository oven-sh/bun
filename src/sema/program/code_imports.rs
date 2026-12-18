use super::code_barrels::ImportRequests;
use super::code_load::{Analyzed, CodeTarget, LoadKey, LoadedCode, SharedTypeSite};
use super::*;
use crate::file_analysis::FileAnalysis;
use crate::fold::Decisions;
use crate::import_sites::{
    ImportSite, ImportSiteKind, ImportSpecifier, RequireCallForm, ResolvedFrom,
    find_names_folded_by_transpiler, find_require_call, find_written_arms, is_linked_by_bundler,
    is_name_read_by_transpiler, is_name_written_out, is_site_of_handed_url,
};
use crate::resolve::{
    CodeFailure, CodeFile, CodeImportForm, CodeImportKind, CodeRequest, CodeResolution,
    ComputedCandidate, ComputedCodeRequest, ComputedResolution, ComputedUnknown, ExternalKind,
    FinishedFile, HostPayload, HostResolution, LoaderRequest, PhaseRequest, SiteOfComputedLoad,
    SiteResolution, join, may_load_computed,
};

/// Who asks for the names of one site, and from where.
#[derive(Copy, Clone)]
struct SiteKey<'r> {
    path: &'r [u8],
    /// Takes the place of the folder of `path`.
    resolve_dir: Option<&'r [u8]>,
}

/// Only a name that a bundler links. The rest is looked up at run time, from the module's own folder.
fn starts_at_resolve_dir(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    analysis: &FileAnalysis<'_>,
    site: &ImportSite,
) -> bool {
    let is_folded = || {
        let node = site.specifier_node;
        if node.is_none() || !site.kind.loads_module() || analysis.is_path_from_own_directory(node)
        {
            return false;
        }
        let folded = find_names_folded_by_transpiler(hir, &analysis.decisions, node);
        let mut names = analysis.alternatives_of(&site.specifier).iter();
        names.all(|it| matches!(it, ImportSpecifier::Constant(name) if folded.contains(name)))
    };
    matches!(
        site.kind,
        ImportSiteKind::JsxRuntime | ImportSiteKind::JsxPackage
    ) || is_linked_by_bundler(hir, bound, site.kind)
        && (is_path_written_in_load(hir, site, NamesKnown::ToTranspiler) || is_folded())
}

pub(super) fn resolve_code_imports<'s, 'r>(
    context: &CodeLoadContext<'_, 's, 'r>,
    key: LoadKey<'r>,
    hir: &hir::File<'s>,
    bound: &Bound<'s>,
    analyzed: Analyzed<'s, 'r>,
) -> LoadedCode<'s, 'r> {
    let atoms = &context.atoms;
    let sites = analyzed.analysis.import_sites;
    let mut resolutions = Vec::with_capacity(sites.len());
    let mut targets = Vec::new();
    let folder_of_text = context.host.directory_of(key.path);
    let resolve_dir = (context.host.resolve_dir_of(key.path)).map(|it| context.resolver.keep(&it));
    let sites_outside_resolve_dir: Vec<usize> = (0..sites.len())
        .filter(|&index| {
            resolve_dir.is_some()
                && !starts_at_resolve_dir(hir, bound, &analyzed.analysis, &sites[index])
        })
        .collect();
    let required = context.files_required_by_unknown_names_in(key.path);
    let mut names = sites.iter().enumerate().filter_map(|(index, site)| {
        let ImportSpecifier::Constant(name) = site.specifier else {
            return None;
        };
        let name = atoms.bytes(name);
        let is_resolved_from_file = !site.is_host_value
            && !matches!(site.kind, ImportSiteKind::ImportEquals(_))
            && !is_macro_import(hir, site)
            && !context.host.is_name_for_transpiler_alone(name)
            && sites_outside_resolve_dir.binary_search(&index).is_err()
            && analyzed.analysis.path_to_resolve_from(index).is_none();
        let kind = CodeImportKind::from_site(site.kind);
        // `resolve_site()` asks with the attributes, which is another question.
        (is_resolved_from_file && site.attributes.is_none())
            .then(|| (name, kind, CodeImportForm::from_site(site.kind)))
    });
    context.host.prepare_to_resolve(key.path, &mut names);
    for (index, site) in sites.iter().enumerate() {
        let key = match analyzed.analysis.path_to_resolve_from(index) {
            Some(ResolvedFrom::File(path)) => SiteKey {
                path: context.resolver.keep(atoms.bytes(path)),
                resolve_dir: None,
            },
            Some(ResolvedFrom::PathFromOwnFolder(path)) => {
                let path = atoms.bytes(path);
                let mut whole = join(&context.host.directory_of(key.path), path);
                if path.ends_with(b"/") {
                    whole.extend_from_slice(b"/noop.js");
                }
                SiteKey {
                    path: context.resolver.keep(&whole),
                    resolve_dir: None,
                }
            }
            None => SiteKey {
                path: key.path,
                resolve_dir: resolve_dir
                    .filter(|_| sites_outside_resolve_dir.binary_search(&index).is_err()),
            },
        };
        let alternatives = analyzed.analysis.alternatives_of(&site.specifier);
        let decisions = &analyzed.analysis.decisions;
        // The front end works out more names than the transpiler reads: `let name = "bun:os"; require(name)`.
        let is_folded = match site.specifier {
            ImportSpecifier::Constant(name)
                if !site.specifier_node.is_none()
                    && context.host.is_name_for_transpiler_alone(atoms.bytes(name)) =>
            {
                find_names_folded_by_transpiler(hir, decisions, site.specifier_node).contains(&name)
            }
            _ => true,
        };
        let is_read = is_folded && is_name_read_by_transpiler(hir, bound, decisions, site.kind);
        let names = match is_read {
            true => NamesKnown::ToTranspiler,
            false => NamesKnown::ToLoader,
        };
        let written = SiteOfComputedLoad {
            folder: &folder_of_text,
            opens_database: loader_attribute(hir, site)
                .is_some_and(|it| atoms.bytes(it) == b"sqlite")
                && !embed_attribute(hir, site).is_some_and(|it| atoms.bytes(it) == b"true")
                && !analyzed
                    .analysis
                    .is_path_from_own_directory(site.specifier_node)
                && analyzed
                    .analysis
                    .find_resolved_form(site.specifier_node)
                    .is_none(),
            starts_at_own_folder: analyzed
                .analysis
                .is_path_from_own_directory(site.specifier_node),
            type_attribute: loader_attribute(hir, site).map(|value| atoms.bytes(value)),
            is_written_in_load: !may_have_unread_type(hir, site)
                && is_path_written_in_load(hir, site, names),
        };
        let resolution = resolve_site(context, key, hir, site, alternatives, names, written);
        let is_json = |path: &[u8]| path.ends_with(b".json");
        let resolution = match site.kind {
            ImportSiteKind::Require(call)
                if alternatives.iter().all(|it| {
                    matches!(*it, ImportSpecifier::Constant(name) if is_json(atoms.bytes(name)))
                }) && !files_of(resolution).all(|file| is_json(file.path))
                    && is_site_of_handed_url(hir, bound, decisions, call) =>
            {
                let not_found = CodeResolution::NotFound(CodeFailure::ModuleNotFound);
                match resolution {
                    SiteResolution::Constant(_) => SiteResolution::Constant(not_found),
                    SiteResolution::Computed(_) => {
                        SiteResolution::Computed(ComputedResolution::Candidates {
                            candidates: &[],
                            spellings: &[],
                        })
                    }
                }
            }
            _ => resolution,
        };
        let arms = match site.specifier {
            ImportSpecifier::Unknown => find_written_arms(hir, bound, decisions, site),
            _ => SmallVec::new(),
        };
        let resolution = add_written_arms(context, key, site, &arms, resolution);
        let written_count = files_of(resolution).count();
        let followed = analyzed.analysis.known_load_names_at(site.specifier_node);
        let followed: SmallVec<[Atom; 2]> = followed.collect();
        let resolution = add_followed_names(context, key, site, &followed, resolution);
        let resolution = match may_require_files_noted(site.kind) {
            true => {
                let attributes = LoaderAttributes::of_site(hir, site);
                let is_code = |file: &CodeFile<'r>| attributes.require_code(context, file.path);
                add_files_to_unknown(context, resolution, || {
                    required.iter().copied().filter(is_code)
                })
            }
            false => resolution,
        };
        let of_phase = resolve_phase(context, key, hir, site, resolution);
        let resolution = of_phase.unwrap_or(resolution);
        resolutions.push(resolution);
        let origin = TargetOrigin {
            kind: loader_kind(site),
            is_linked_by_bundler: matches!(site.specifier, ImportSpecifier::Constant(_))
                && is_linked_by_bundler(hir, bound, site.kind),
            type_attribute: loader_attribute(hir, site)
                .map(|value| atoms.bytes(value))
                .filter(|value| {
                    !(site.specifier_of_re_export()).is_some_and(|it| {
                        context.host.is_ignored_by_re_export(value, atoms.bytes(it))
                    })
                }),
            may_have_unread_type: may_have_unread_type(hir, site),
            embed_attribute: embed_attribute(hir, site).map(|value| atoms.bytes(value)),
            statement: match site.kind {
                ImportSiteKind::Import(_) => Some(ModuleStatement::Import),
                ImportSiteKind::ExportFrom(_) | ImportSiteKind::ExportStar(_) => {
                    Some(ModuleStatement::Export)
                }
                _ => None,
            },
            increases_depth: (alternatives.iter())
                .any(|&specifier| !is_relative(constant_prefix(atoms, specifier))),
            is_name_followed: false,
            may_import_module_form: may_import_module_form(hir, site.kind),
        };
        let origin = match of_phase {
            Some(_) => TargetOrigin {
                statement: origin.statement,
                ..IMPLIED_IMPORT
            },
            None => origin,
        };
        for (place, file) in files_of(resolution).enumerate() {
            let increases_depth = origin.increases_depth
                && (file.host_module.is_some()
                    || !context.resolver.is_same_package(key.path, file.path));
            let origin = TargetOrigin {
                increases_depth,
                is_name_followed: place >= written_count,
                ..origin
            };
            let target = add_target(context, &mut targets, origin, file);
            targets[target as usize].is_module_of_phase = of_phase.is_some();
        }
    }
    let mut code = LoadedCode {
        analyzed,
        resolutions,
        implied: Vec::new(),
        targets,
        targets_by_specifier: FxHashMap::default(),
        sites_outside_resolve_dir,
        types_answers: Vec::new(),
        is_in_types_program: false,
        requests: ImportRequests::default(),
        exported_requires: Vec::new(),
    };
    code.index_targets_by_specifier();
    code
}

impl<'s, 'r> LoadedCode<'s, 'r> {
    pub(super) fn forget_implied(&mut self) {
        let of_sites = self.resolutions.iter().map(|&it| files_of(it).count());
        self.targets.truncate(of_sites.sum());
        self.implied.clear();
    }

    pub(super) fn index_targets_by_specifier(&mut self) {
        self.targets_by_specifier.clear();
        let mut target = 0;
        let analysis = &self.analyzed.analysis;
        let sites = analysis.import_sites.iter().enumerate();
        for ((index, site), &resolution) in sites.zip(&self.resolutions) {
            if let SiteResolution::Constant(CodeResolution::File(_)) = resolution
                && let ImportSpecifier::Constant(specifier) = site.specifier
                && analysis.path_to_resolve_from(index).is_none()
                && self
                    .sites_outside_resolve_dir
                    .binary_search(&index)
                    .is_err()
                && !self.targets[target as usize].is_module_of_phase
            {
                let kind = CodeImportKind::from_site(site.kind);
                self.targets_by_specifier
                    .entry((specifier, kind))
                    .or_insert(target);
            }
            target += files_of(resolution).count() as u32;
        }
    }

    pub(super) fn add_implied(
        &mut self,
        context: &CodeLoadContext<'_, 's, 'r>,
        key: LoadKey<'r>,
        hir: &hir::File<'s>,
        bound: &Bound<'s>,
        payload: &mut Option<HostPayload>,
    ) {
        debug_assert!(self.implied.is_empty());
        let &CodeLoadContext { host, resolver, .. } = context;
        let request = FinishedFile {
            path: key.path,
            loader: key.loader,
            hir,
            bound,
            analysis: &self.analyzed.analysis,
            atoms: &context.atoms,
            resolutions: &self.resolutions,
        };
        let answers = host.finish_file(&request, payload);
        for answer in answers {
            let resolution = match answer {
                HostResolution::Path(path) => CodeResolution::File(CodeFile {
                    path: resolver.keep(&path),
                    host_module: None,
                    required: None,
                }),
                HostResolution::ModuleSource { module, path } => CodeResolution::File(CodeFile {
                    path: resolver.keep(&path),
                    host_module: Some(module),
                    required: None,
                }),
                HostResolution::Module(module) => CodeResolution::HostModule(module),
                _ => continue,
            };
            self.implied.push(resolution);
            if let Some(file) = file_of(resolution) {
                add_target(context, &mut self.targets, IMPLIED_IMPORT, file);
            }
        }
        let sites = self.analyzed.analysis.import_sites.iter();
        let decisions = &self.analyzed.analysis.decisions;
        let asked_under_unread_types: Vec<CodeFile<'r>> = sites
            .zip(&self.resolutions)
            .filter_map(|(site, &resolution)| {
                let is_import = is_import_of_unread_type(hir, site);
                let is_require = || asks_for_type_at_run_time(hir, bound, decisions, site);
                let is_constant = matches!(site.specifier, ImportSpecifier::Constant(_));
                let is_asked = !matches!(site.specifier, ImportSpecifier::Pattern { .. })
                    && (is_import || is_require());
                // A require() of a constant name runs a file of code, whatever the type.
                is_asked.then_some((resolution, is_constant && !is_import))
            })
            .flat_map(|(resolution, is_only_data)| {
                files_of(resolution)
                    .filter(move |file| !is_only_data || !host.is_code_by_extension(file.path))
            })
            .collect();
        for file in asked_under_unread_types {
            for &type_attribute in host.types_asked_where_options_are_unread(file.path) {
                let origin = TargetOrigin {
                    is_linked_by_bundler: false,
                    type_attribute: Some(type_attribute),
                    statement: None,
                    ..IMPLIED_IMPORT
                };
                self.implied.push(CodeResolution::File(file));
                add_target(context, &mut self.targets, origin, file);
            }
        }
    }
}

fn resolve_phase<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    key: SiteKey<'r>,
    hir: &hir::File<'_>,
    site: &ImportSite,
    resolution: SiteResolution<'r>,
) -> Option<SiteResolution<'r>> {
    let phase = site.kind.phase_of_written_module(hir)?;
    let atoms = &context.atoms;
    let create_module = |specifier: &[u8], target: CodeResolution<'r>| {
        let path = context.host.create_module_of_phase(&PhaseRequest {
            phase,
            importer: key.path,
            specifier,
            target,
            type_attribute: loader_attribute(hir, site).map(|value| atoms.bytes(value)),
            embed_attribute: embed_attribute(hir, site).map(|value| atoms.bytes(value)),
        })?;
        Some(CodeFile {
            path: context.resolver.keep(&path),
            host_module: None,
            required: None,
        })
    };
    match resolution {
        SiteResolution::Constant(target) => {
            let module = create_module(constant_prefix(atoms, site.specifier), target)?;
            Some(SiteResolution::Constant(CodeResolution::File(module)))
        }
        SiteResolution::Computed(ComputedResolution::Candidates {
            candidates,
            spellings,
        }) => {
            let mut modules = candidates.to_vec();
            for spelling in spellings {
                let index = spelling.candidate as usize;
                let target = match candidates[index] {
                    ComputedCandidate::File(file) => CodeResolution::File(file),
                    ComputedCandidate::HostModule(module) => CodeResolution::HostModule(module),
                };
                modules[index] = ComputedCandidate::File(create_module(spelling.text, target)?);
            }
            Some(SiteResolution::Computed(ComputedResolution::Candidates {
                candidates: context.session.arena().alloc_slice_copy(&modules),
                spellings,
            }))
        }
        SiteResolution::Computed(ComputedResolution::All { .. }) => None,
    }
}

fn add_written_arms<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    key: SiteKey<'r>,
    site: &ImportSite,
    arms: &[Atom],
    resolution: SiteResolution<'r>,
) -> SiteResolution<'r> {
    let kind = (
        CodeImportKind::from_site(site.kind),
        CodeImportForm::from_site(site.kind),
    );
    add_files_to_unknown(context, resolution, || {
        arms.iter().filter_map(move |&arm| {
            match resolve_specifier(context, key, context.atoms.bytes(arm), kind) {
                CodeResolution::File(file) => Some(file),
                _ => None,
            }
        })
    })
}

/// Code of an installed package gets no file of another package by a path that it makes.
fn add_followed_names<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    key: SiteKey<'r>,
    site: &ImportSite,
    names: &[Atom],
    resolution: SiteResolution<'r>,
) -> SiteResolution<'r> {
    let kind = (
        CodeImportKind::from_site(site.kind),
        CodeImportForm::from_site(site.kind),
    );
    add_files_to_unknown(context, resolution, || {
        names.iter().filter_map(move |&name| {
            let name = context.atoms.bytes(name);
            let CodeResolution::File(file) = resolve_specifier(context, key, name, kind) else {
                return None;
            };
            may_load_computed(key.path, name, file.path).then_some(file)
        })
    })
}

fn add_files_to_unknown<'r, F: Iterator<Item = CodeFile<'r>>>(
    context: &CodeLoadContext<'_, '_, 'r>,
    resolution: SiteResolution<'r>,
    files: impl FnOnce() -> F,
) -> SiteResolution<'r> {
    let SiteResolution::Computed(ComputedResolution::All {
        cause,
        host_modules,
    }) = resolution
    else {
        return resolution;
    };
    let mut candidates = host_modules.to_vec();
    for file in files() {
        if !candidates.contains(&ComputedCandidate::File(file)) {
            candidates.push(ComputedCandidate::File(file));
        }
    }
    if candidates.len() == host_modules.len() {
        return resolution;
    }
    SiteResolution::Computed(ComputedResolution::All {
        cause,
        host_modules: context.session.arena().alloc_slice_copy(&candidates),
    })
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum NamesKnown {
    ToTranspiler,
    ToLoader,
}

fn resolve_site<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    key: SiteKey<'r>,
    hir: &hir::File<'_>,
    site: &ImportSite,
    alternatives: &[ImportSpecifier],
    names: NamesKnown,
    written: SiteOfComputedLoad<'_>,
) -> SiteResolution<'r> {
    let is_unknown = |name: &[u8]| {
        names == NamesKnown::ToLoader && context.host.is_name_for_transpiler_alone(name)
    };
    let is_constant = matches!(site.specifier, ImportSpecifier::Constant(_));
    debug_assert!(is_constant || !site.is_host_value && !is_get_builtin_module(site.kind));
    let (atoms, resolver) = (&context.atoms, context.resolver);
    let form = match site.kind {
        ImportSiteKind::ImportEquals(it) if hir[hir[it].stmt].loc == hir::TextRange::default() => {
            CodeImportForm::WrittenByHost
        }
        kind => CodeImportForm::from_site(kind),
    };
    let kind = (CodeImportKind::from_site(site.kind), form);
    let specifier = match site.specifier {
        ImportSpecifier::Constant(specifier) => atoms.bytes(specifier),
        ImportSpecifier::Pattern { prefix, suffix } => {
            let (prefix, suffix) = (atoms.bytes(prefix), atoms.bytes(suffix));
            let resolution = resolve_pattern(context, key, prefix, suffix, kind, written);
            return SiteResolution::Computed(resolution);
        }
        ImportSpecifier::OneOf(_) => {
            let texts = alternatives.iter().map(|&it| match it {
                ImportSpecifier::Constant(text) => (atoms.bytes(text), None),
                ImportSpecifier::Pattern { prefix, suffix } => {
                    (atoms.bytes(prefix), Some(atoms.bytes(suffix)))
                }
                ImportSpecifier::OneOf(_) | ImportSpecifier::Unknown => (&b""[..], Some(&b""[..])),
            });
            let texts = texts.filter(|&(text, end)| end.is_some() || !is_unknown(text));
            let texts: Vec<(&[u8], Option<&[u8]>)> = texts.collect();
            let request = ComputedCodeRequest {
                prefix: b"",
                suffix: b"",
                importer: key.path,
                directory: &directory_of_request(context, key, kind.1),
                kind: kind.0,
                form: kind.1,
                site: written,
            };
            return SiteResolution::Computed(resolver.resolve_alternative_code(&request, &texts));
        }
        ImportSpecifier::Unknown => {
            let resolution = resolve_pattern(context, key, b"", b"", kind, written);
            return SiteResolution::Computed(ComputedResolution::All {
                cause: ComputedUnknown::NoPattern,
                host_modules: candidates_of(resolution),
            });
        }
    };
    if site.is_host_value {
        return SiteResolution::Constant(CodeResolution::External {
            specifier: resolver.keep(specifier),
            kind: ExternalKind::HostValue,
        });
    }
    if is_macro_import(hir, site) {
        return SiteResolution::Constant(CodeResolution::Erased);
    }
    let attributes =
        written_attributes(hir, site, |atom| atoms.bytes(atom).to_vec()).unwrap_or_default();
    let resolution = match is_unknown(specifier) {
        true => CodeResolution::NotFound(CodeFailure::ModuleNotFound),
        false => resolver.resolve_code(&CodeRequest {
            specifier,
            importer: key.path,
            directory: &directory_of_request(context, key, form),
            kind: kind.0,
            form,
            attributes: &attributes,
        }),
    };
    if let CodeResolution::File(file) = resolution
        && !attributes.is_empty()
    {
        context.host.note_import_attributes(file.path, attributes);
    }
    let resolution = leave_outside_with_package(context, key, hir, site, names, resolution)
        .unwrap_or(resolution);
    let resolution =
        resolve_file_loaded_another_way(context, key, hir, site, specifier, resolution);
    let resolution = resolve_data_url(context, hir, site, names, resolution).unwrap_or(resolution);
    let resolution =
        resolve_database(context, hir, site, written, specifier, resolution).unwrap_or(resolution);
    let resolution =
        resolve_at_run_time(context, site, specifier, resolution).unwrap_or(resolution);
    SiteResolution::Constant(match is_get_builtin_module(site.kind) {
        true => builtin_module_or_erased(resolution),
        false => resolution,
    })
}

fn leave_outside_with_package<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    key: SiteKey<'r>,
    hir: &hir::File<'_>,
    site: &ImportSite,
    names: NamesKnown,
    resolution: CodeResolution<'r>,
) -> Option<CodeResolution<'r>> {
    let (CodeResolution::File(file), ImportSpecifier::Constant(specifier)) =
        (resolution, site.specifier)
    else {
        return None;
    };
    let loads = matches!(
        site.kind,
        ImportSiteKind::ImportCall(_)
            | ImportSiteKind::Require(_)
            | ImportSiteKind::ImportMetaRequire(_)
    );
    if !loads || !context.host.leaves_packages_outside() {
        return None;
    }
    let form = CodeImportForm::from_site(site.kind);
    let request = CodeRequest {
        specifier: context.atoms.bytes(specifier),
        importer: key.path,
        directory: &directory_of_request(context, key, form),
        kind: CodeImportKind::from_site(site.kind),
        form,
        attributes: &[],
    };
    let resolver = context.resolver;
    if !resolver.leads_into_package_left_outside(&request, file.path) {
        return None;
    }
    let is_read_by_bundler =
        names == NamesKnown::ToTranspiler && is_name_written_out(hir, site.specifier_node);
    (!is_read_by_bundler).then(|| CodeResolution::External {
        specifier: resolver.keep(request.specifier),
        kind: ExternalKind::UncompiledCode,
    })
}

fn resolve_file_loaded_another_way<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    key: SiteKey<'r>,
    hir: &hir::File<'_>,
    site: &ImportSite,
    specifier: &[u8],
    resolution: CodeResolution<'r>,
) -> CodeResolution<'r> {
    let Some(type_attribute) = loader_attribute(hir, site) else {
        return resolution;
    };
    let is_import_call = matches!(site.kind, ImportSiteKind::ImportCall(_));
    if is_import_call && (context.host).leaves_type_to_run_time(context.atoms.bytes(type_attribute))
    {
        return match resolution {
            CodeResolution::File(file) => CodeResolution::External {
                specifier: file.path,
                kind: ExternalKind::HostValue,
            },
            other => other,
        };
    }
    if !matches!(resolution, CodeResolution::External { .. }) {
        return resolution;
    }
    let kind = (CodeImportKind::from_site(site.kind), CodeImportForm::Macro);
    let path = match resolve_specifier(context, key, specifier, kind) {
        CodeResolution::External {
            specifier: path,
            kind: ExternalKind::HostValue,
        } if context.host.leaves_to_run_time(path) => path,
        _ => return resolution,
    };
    let loader_with = |type_attribute| {
        let kind = loader_kind(site);
        let request = (context.resolver).loader_request(path, kind, type_attribute, None);
        context.host.loader_of(&request)
    };
    match loader_with(Some(context.atoms.bytes(type_attribute))) == loader_with(None) {
        true => resolution,
        false => CodeResolution::File(CodeFile {
            path,
            host_module: None,
            required: None,
        }),
    }
}

fn resolve_data_url<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    hir: &hir::File<'_>,
    site: &ImportSite,
    names: NamesKnown,
    resolution: CodeResolution<'r>,
) -> Option<CodeResolution<'r>> {
    let CodeResolution::External {
        specifier,
        kind: ExternalKind::UncompiledCode,
    } = resolution
    else {
        return None;
    };
    let has_type = loader_attribute(hir, site).is_some() || may_have_unread_type(hir, site);
    if has_type || !is_path_written_in_load(hir, site, names) {
        return None;
    }
    let kind = CodeImportKind::from_site(site.kind);
    let path = context.host.create_module_from_data_url(specifier, kind)?;
    Some(CodeResolution::File(CodeFile {
        path: context.resolver.keep(&path),
        host_module: None,
        required: None,
    }))
}

/// Whether a bundler reads the path, which is written out where it is loaded.
fn is_path_written_in_load(hir: &hir::File<'_>, site: &ImportSite, names: NamesKnown) -> bool {
    match site.kind {
        ImportSiteKind::Import(_)
        | ImportSiteKind::ExportFrom(_)
        | ImportSiteKind::ExportStar(_)
        | ImportSiteKind::ImportEquals(_) => true,
        ImportSiteKind::ImportCall(_) | ImportSiteKind::Require(_) => {
            names == NamesKnown::ToTranspiler && is_name_written_out(hir, site.specifier_node)
        }
        _ => false,
    }
}

fn resolve_database<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    hir: &hir::File<'_>,
    site: &ImportSite,
    written: SiteOfComputedLoad<'_>,
    specifier: &[u8],
    resolution: CodeResolution<'r>,
) -> Option<CodeResolution<'r>> {
    let has_text = |value: Option<Atom>, text: &[u8]| {
        value.is_some_and(|value| context.atoms.bytes(value) == text)
    };
    let is_path = specifier.starts_with(b"./") || specifier.starts_with(b"../");
    let is_opened_at_run = match resolution {
        CodeResolution::File(file) => file.host_module.is_none() && written.opens_database,
        CodeResolution::NotFound(CodeFailure::ModuleNotFound) => {
            has_text(loader_attribute(hir, site), b"sqlite")
                && !has_text(embed_attribute(hir, site), b"true")
        }
        _ => false,
    };
    if !is_path || !is_opened_at_run {
        return None;
    }
    let path = match written.starts_at_own_folder {
        true => (context.host).create_file_of_database(&join(written.folder, specifier))?,
        false => context.host.create_file_of_database(specifier)?,
    };
    Some(CodeResolution::File(CodeFile {
        path: context.resolver.keep(&path),
        host_module: None,
        required: None,
    }))
}

fn resolve_at_run_time<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    site: &ImportSite,
    specifier: &[u8],
    resolution: CodeResolution<'r>,
) -> Option<CodeResolution<'r>> {
    #[derive(PartialEq, Eq)]
    enum SiteForm {
        Call,
        Declaration,
    }
    let form = match site.kind {
        ImportSiteKind::ImportCall(_)
        | ImportSiteKind::Require(_)
        | ImportSiteKind::RequireResolve(_)
        | ImportSiteKind::ImportMetaRequire(_) => SiteForm::Call,
        ImportSiteKind::Import(_)
        | ImportSiteKind::ExportFrom(_)
        | ImportSiteKind::ExportStar(_)
        | ImportSiteKind::ImportEquals(_) => SiteForm::Declaration,
        ImportSiteKind::JsxRuntime
        | ImportSiteKind::JsxPackage
        | ImportSiteKind::ImportMetaResolve(_)
        | ImportSiteKind::GetBuiltinModule(_)
        | ImportSiteKind::MockModule(_)
        | ImportSiteKind::ImportByTestRunner(_)
        | ImportSiteKind::RequireByTestRunner(_) => return None,
    };
    let kind = context.host.kind_of_file_missing_at_build()?;
    let is_absent = match resolution {
        CodeResolution::NotFound(CodeFailure::ModuleNotFound) => {
            form == SiteForm::Call && bun_paths::is_absolute(specifier)
        }
        CodeResolution::NotFound(CodeFailure::QueryString) => kind == ExternalKind::UncompiledCode,
        _ => false,
    };
    is_absent.then(|| CodeResolution::External {
        specifier: context.resolver.keep(specifier),
        kind,
    })
}

fn is_get_builtin_module(kind: ImportSiteKind) -> bool {
    matches!(kind, ImportSiteKind::GetBuiltinModule(_))
}

fn builtin_module_or_erased(resolution: CodeResolution<'_>) -> CodeResolution<'_> {
    match resolution {
        CodeResolution::HostModule(_)
        | CodeResolution::External {
            kind: ExternalKind::HostValue,
            ..
        } => resolution,
        CodeResolution::File(file) if file.host_module.is_some() => resolution,
        CodeResolution::File(_)
        | CodeResolution::External {
            kind: ExternalKind::UncompiledCode,
            ..
        }
        | CodeResolution::Erased
        | CodeResolution::NotFound(_) => CodeResolution::Erased,
    }
}

fn directory_of_request<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    key: SiteKey<'r>,
    form: CodeImportForm,
) -> Cow<'r, [u8]> {
    if let Some(directory) = key.resolve_dir {
        return Cow::Borrowed(directory);
    }
    match form {
        CodeImportForm::Dynamic => context.host.directory_of_dynamic_imports(key.path),
        CodeImportForm::Static
        | CodeImportForm::ResolveOnly
        | CodeImportForm::Macro
        | CodeImportForm::WrittenByHost
        | CodeImportForm::Guess => context.host.directory_of(key.path),
    }
}

fn resolve_specifier<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    key: SiteKey<'r>,
    specifier: &[u8],
    (kind, form): (CodeImportKind, CodeImportForm),
) -> CodeResolution<'r> {
    context.resolver.resolve_code(&CodeRequest {
        specifier,
        importer: key.path,
        directory: &directory_of_request(context, key, form),
        kind,
        form,
        attributes: &[],
    })
}

fn resolve_pattern<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    key: SiteKey<'r>,
    prefix: &[u8],
    suffix: &[u8],
    (kind, form): (CodeImportKind, CodeImportForm),
    site: SiteOfComputedLoad<'_>,
) -> ComputedResolution<'r> {
    context
        .resolver
        .resolve_computed_code(&ComputedCodeRequest {
            prefix,
            suffix,
            importer: key.path,
            directory: &directory_of_request(context, key, form),
            kind,
            form,
            site,
        })
}

fn constant_prefix<'a>(atoms: &'a Interner<'_>, specifier: ImportSpecifier) -> &'a [u8] {
    match specifier {
        ImportSpecifier::Constant(text) | ImportSpecifier::Pattern { prefix: text, .. } => {
            atoms.bytes(text)
        }
        ImportSpecifier::OneOf(_) | ImportSpecifier::Unknown => b"",
    }
}

fn type_attribute(hir: &hir::File<'_>, site: &ImportSite) -> Option<Atom> {
    let attributes = site.attributes.some()?;
    hir.import_attribute(attributes, known::r#type)
}

fn written_attributes(
    hir: &hir::File<'_>,
    site: &ImportSite,
    text: impl Fn(Atom) -> Vec<u8>,
) -> Option<Vec<(Vec<u8>, Vec<u8>)>> {
    let is_import = CodeImportKind::from_site(site.kind) == CodeImportKind::Import;
    let ExprKind::Object(props) = hir[site.attributes.some().filter(|_| is_import)?].kind else {
        return None;
    };
    let entries =
        props.iter().filter_map(
            |prop| match (hir[prop].key, hir[hir[prop].value.some()?].kind) {
                (PropKey::Name(key), ExprKind::String(value)) => Some((text(key), text(value))),
                _ => None,
            },
        );
    Some(entries.collect())
}

fn is_macro_import(hir: &hir::File<'_>, site: &ImportSite) -> bool {
    match site.kind {
        ImportSiteKind::Import(_)
        | ImportSiteKind::ExportFrom(_)
        | ImportSiteKind::ExportStar(_) => type_attribute(hir, site) == Some(known::r#macro),
        _ => false,
    }
}

fn loader_attribute(hir: &hir::File<'_>, site: &ImportSite) -> Option<Atom> {
    type_attribute(hir, site).filter(|&value| value != known::r#macro)
}

fn may_have_unread_type(hir: &hir::File<'_>, site: &ImportSite) -> bool {
    let ImportSiteKind::ImportCall(call) = site.kind else {
        return false;
    };
    let has_options = match hir[call].kind {
        ExprKind::ImportCall { args, .. } => args.len() > 1,
        _ => true,
    };
    has_options && type_attribute(hir, site).is_none()
}

/// The types that a file is put into the program under where the build can't read the type that a load asks for.
pub const TYPES_ASKED_AT_RUN_TIME: &[&[u8]] = &[
    b"json", b"jsonc", b"json5", b"toml", b"yaml", b"xml", b"text", b"file",
];

/// Whether a `require()` has options that may name a type that the build doesn't know.
pub fn may_name_type_at_run_time(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
    site: &ImportSite,
) -> bool {
    form_of_require_with_unread_type(hir, bound, decisions, site).is_some()
}

/// Whether such a call can read the type when it runs. `require.call()` and `require.apply()` load a file according to its extension.
pub fn asks_for_type_at_run_time(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
    site: &ImportSite,
) -> bool {
    matches!(
        form_of_require_with_unread_type(hir, bound, decisions, site),
        Some(RequireCallForm::Direct)
    )
}

fn form_of_require_with_unread_type(
    hir: &hir::File<'_>,
    bound: &Bound<'_>,
    decisions: &Decisions<'_>,
    site: &ImportSite,
) -> Option<RequireCallForm> {
    let (ImportSiteKind::Require(call) | ImportSiteKind::ImportMetaRequire(call)) = site.kind
    else {
        return None;
    };
    let ExprKind::Call(call) = hir[call].kind else {
        return None;
    };
    let Call { callee, args, .. } = hir[call];
    let found = find_require_call(hir, bound, Some(decisions), callee, args);
    let arguments = found.map_or(args, |found| found.args);
    let options = hir.ids(arguments).nth(1)?;
    let names_type = !matches!(
        written_member(hir, options, known::r#type),
        WrittenMember::Absent
    );
    (names_type && type_attribute(hir, site).is_none())
        .then(|| found.map_or(RequireCallForm::Direct, |found| found.form))
}

enum WrittenMember {
    Unread,
    Absent,
    Value(ExprId),
}

fn written_member(hir: &hir::File<'_>, object: ExprId, name: Atom) -> WrittenMember {
    let props = match hir[hir.skip_type_assertions(object)].kind {
        ExprKind::Object(props) => props,
        ExprKind::Null
        | ExprKind::True
        | ExprKind::False
        | ExprKind::Number(_)
        | ExprKind::String(_)
        | ExprKind::BigInt(_) => return WrittenMember::Absent,
        _ => return WrittenMember::Unread,
    };
    let mut found = WrittenMember::Absent;
    for prop in props.iter().map(|prop| &hir[prop]) {
        match (prop.kind, prop.key) {
            (PropKind::Spread, _) | (_, PropKey::Computed(_)) => return WrittenMember::Unread,
            (_, PropKey::Name(key)) if key == known::__proto__ => return WrittenMember::Unread,
            (PropKind::Init, PropKey::Name(key)) if key == name => {
                found = WrittenMember::Value(prop.value);
            }
            (_, PropKey::Name(key)) if key == name => return WrittenMember::Unread,
            _ => {}
        }
    }
    found
}

pub fn writes_out_options_without_type(hir: &hir::File<'_>, site: &ImportSite) -> bool {
    let ImportSiteKind::ImportCall(call) = site.kind else {
        return false;
    };
    let ExprKind::ImportCall { args, .. } = hir[call].kind else {
        return false;
    };
    let Some(options) = hir.ids(args).nth(1) else {
        return false;
    };
    match written_member(hir, options, known::with) {
        WrittenMember::Unread => false,
        WrittenMember::Absent => true,
        WrittenMember::Value(with) => {
            matches!(
                written_member(hir, with, known::r#type),
                WrittenMember::Absent
            )
        }
    }
}

pub fn has_unread_options(hir: &hir::File<'_>, site: &ImportSite) -> bool {
    may_have_unread_type(hir, site) && !writes_out_options_without_type(hir, site)
}

/// Whether an `import()` has options that may name a type that the build doesn't know. A load in a phase isn't one.
pub fn is_import_of_unread_type(hir: &hir::File<'_>, site: &ImportSite) -> bool {
    has_unread_options(hir, site) && site.kind.phase_of_written_module(hir).is_none()
}

fn embed_attribute(hir: &hir::File<'_>, site: &ImportSite) -> Option<Atom> {
    let attributes = site.attributes.some()?;
    hir.import_attribute(attributes, known::embed)
}

pub(super) fn may_require_files_noted(site: ImportSiteKind) -> bool {
    matches!(
        site,
        ImportSiteKind::Require(_) | ImportSiteKind::ImportMetaRequire(_)
    )
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) struct LoaderAttributes {
    type_attribute: Option<Atom>,
    embed_attribute: Option<Atom>,
}

impl LoaderAttributes {
    pub(super) fn of_site(hir: &hir::File<'_>, site: &ImportSite) -> LoaderAttributes {
        LoaderAttributes {
            type_attribute: loader_attribute(hir, site),
            embed_attribute: embed_attribute(hir, site),
        }
    }

    pub(super) fn is_empty(self) -> bool {
        self.type_attribute.is_none() && self.embed_attribute.is_none()
    }

    pub(super) fn require_code(self, context: &CodeLoadContext<'_, '_, '_>, path: &[u8]) -> bool {
        if self.is_empty() {
            return true;
        }
        let text = |value: Option<Atom>| value.map(|value| context.atoms.bytes(value));
        let (type_attribute, embed_attribute) =
            (text(self.type_attribute), text(self.embed_attribute));
        let kind = CodeImportKind::Require;
        let request = LoaderRequest {
            is_linked_by_bundler: false,
            ..(context.resolver).loader_request(path, kind, type_attribute, embed_attribute)
        };
        let loader = context.host.loader_of(&request);
        context.host.loads_as_code(path, loader)
    }
}

fn loader_kind(site: &ImportSite) -> CodeImportKind {
    match site.kind {
        ImportSiteKind::ImportEquals(_)
        | ImportSiteKind::Require(_)
        | ImportSiteKind::ImportMetaRequire(_) => CodeImportKind::Require,
        _ => CodeImportKind::Import,
    }
}

/// Whether the site loads a file as an ES module and names none of its exports.
fn may_import_module_form(hir: &hir::File<'_>, site: ImportSiteKind) -> bool {
    match site {
        ImportSiteKind::Import(import) => {
            let mut named = hir[import].named.iter();
            hir[import].default.is_none() && named.all(|it| hir[it].type_only)
        }
        ImportSiteKind::ExportFrom(export) => {
            let mut items = hir[export].items.iter();
            items.all(|it| hir[it].type_only)
        }
        ImportSiteKind::ExportStar(_)
        | ImportSiteKind::ImportCall(_)
        | ImportSiteKind::ImportByTestRunner(_) => true,
        _ => false,
    }
}

#[derive(Copy, Clone)]
enum ModuleStatement {
    Import,
    Export,
}

#[derive(Copy, Clone)]
struct TargetOrigin<'a> {
    kind: CodeImportKind,
    is_linked_by_bundler: bool,
    type_attribute: Option<&'a [u8]>,
    may_have_unread_type: bool,
    embed_attribute: Option<&'a [u8]>,
    statement: Option<ModuleStatement>,
    increases_depth: bool,
    is_name_followed: bool,
    may_import_module_form: bool,
}

const IMPLIED_IMPORT: TargetOrigin<'static> = TargetOrigin {
    kind: CodeImportKind::Import,
    is_linked_by_bundler: true,
    type_attribute: None,
    may_have_unread_type: false,
    embed_attribute: None,
    statement: Some(ModuleStatement::Import),
    increases_depth: false,
    is_name_followed: false,
    may_import_module_form: false,
};

fn add_target<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    targets: &mut Vec<CodeTarget<'r>>,
    origin: TargetOrigin<'_>,
    file: CodeFile<'r>,
) -> u32 {
    let &CodeLoadContext { host, resolver, .. } = context;
    let TargetOrigin {
        kind,
        is_linked_by_bundler,
        type_attribute,
        may_have_unread_type,
        embed_attribute,
        statement,
        increases_depth,
        is_name_followed,
        may_import_module_form,
    } = origin;
    let request = LoaderRequest {
        is_linked_by_bundler,
        ..resolver.loader_request(file.path, kind, type_attribute, embed_attribute)
    };
    let has_no_type = type_attribute.is_none() && embed_attribute.is_none();
    let module_form = match may_import_module_form && has_no_type && file.host_module.is_none() {
        true => context.loader_of_module_form(file.path),
        false => None,
    };
    let loader = module_form.unwrap_or_else(|| host.loader_of(&request));
    let key = LoadKey {
        path: file.path,
        loader,
    };
    let index = targets.len() as u32;
    // `add_re_export_import_record` of the parser drops its type.
    let is_plain_data_export = || {
        matches!(statement, Some(ModuleStatement::Export))
            && host.is_implied_by_extension(file.path, loader)
            && !host.loads_as_code(file.path, loader)
    };
    let has_type_of_shared_kind = may_have_unread_type
        || type_attribute.is_some_and(|it| it != b"json" && !is_plain_data_export());
    let is_code = || {
        host.loads_as_code(file.path, loader) && {
            let untyped = resolver.loader_request(file.path, kind, None, None);
            host.loads_as_code(file.path, host.loader_of(&untyped))
        }
    };
    let shared_type = has_type_of_shared_kind.then(|| match statement {
        None => SharedTypeSite::Call,
        Some(ModuleStatement::Export) if is_code() => SharedTypeSite::CodeExport,
        Some(ModuleStatement::Import | ModuleStatement::Export) => SharedTypeSite::Statement,
    });
    targets.push(CodeTarget {
        key,
        host_module: file.host_module,
        required: file.required.filter(|_| loader == Default::default()),
        increases_depth,
        has_loader_attribute: type_attribute.is_some(),
        is_linked_by_bundler,
        is_loaded_with_importer: statement.is_some(),
        shared_type,
        is_name_followed,
        is_module_of_phase: false,
    });
    index
}

pub(super) fn files_of(resolution: SiteResolution<'_>) -> impl Iterator<Item = CodeFile<'_>> {
    let (file, candidates) = match resolution {
        SiteResolution::Constant(resolution) => (file_of(resolution), &[][..]),
        SiteResolution::Computed(resolution) => (None, candidates_of(resolution)),
    };
    let files = candidates.iter().filter_map(file_of_candidate);
    file.into_iter().chain(files)
}

fn file_of(resolution: CodeResolution<'_>) -> Option<CodeFile<'_>> {
    match resolution {
        CodeResolution::File(file) => Some(file),
        _ => None,
    }
}

fn file_of_candidate<'r>(candidate: &ComputedCandidate<'r>) -> Option<CodeFile<'r>> {
    match *candidate {
        ComputedCandidate::File(file) => Some(file),
        ComputedCandidate::HostModule(_) => None,
    }
}

fn candidates_of<'r>(resolution: ComputedResolution<'r>) -> &'r [ComputedCandidate<'r>] {
    match resolution {
        ComputedResolution::Candidates { candidates, .. } => candidates,
        ComputedResolution::All { host_modules, .. } => host_modules,
    }
}

#[cfg(test)]
mod tests;
