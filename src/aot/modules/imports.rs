#[cfg(test)]
mod tests;

use super::bindings::{
    AccessedModule, AnswerMember, AskingExport, ExportStatement, Holder, ImportBinding,
    RequiredName,
};
use super::commonjs_exports::collect_seen_namespaces;
use super::deferred_exports::mirrors_an_object;
use super::evicted::EvictedModules;
use super::exports::{ExportTables, Requirement, Resolution, ResolvedName};
use super::failures::{ModuleFailureKind, PendingFailure, SitePart, WrittenPart};
use super::interop::{ImportPhase, ModuleKind, SyntheticExportRule};
use super::module_set::ModuleSet;
use super::names_of_mocks::{MockReader, NamesOfMocks};
use super::namespace_members::StandsFor;
use super::order::{EvaluationOrder, PlannedSites};
use super::plan::{KnownMarker, Member};
use super::requests::{FileScan, ScannedSite, Scans, import_call_type_kind, import_phase};
use super::synthetic_exports::{KnownMembers, SyntheticExports};
use super::test_replacements::SpiesOnUnknownObjects;
use super::unloadable::find_files_that_sites_name;
use super::{BindInput, DeferredExports, ModuleRef};
use crate::builtins::id::BuiltinId;
use crate::builtins::{
    BuiltinNames, ModuleExport, Mutability, Platforms, RuntimeModule, find_module_export, table,
};
use crate::ir::for_each_mut;
use crate::known_helpers::KnownHelpers;
use crate::load::runtime_modules::find_module_named;
use crate::load::sources::parsed_source;
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    Binding, BindingKind, Bound, CommonJsVariable, Decl, FunctionFlags, SymFlags, SymbolId,
};
use bun_sema::file_analysis::FileAnalysis;
use bun_sema::hir::{self, ExprId, ExprKind, FnId, FnKind, ImportId, MemberKey, PatId};
use bun_sema::import_sites::{ImportSiteKind, ImportSpecifier, JsxImport};
use bun_sema::module_format::ThisPositions;
use bun_sema::program::{FileId, FileRole, Files, Sym};
use bun_sema::util::{FxHashMap, FxHashSet, SharedSort};
use core::ops::Range;
use std::sync::OnceLock;

#[derive(Copy, Clone, Debug)]
pub(super) enum PendingBinding {
    Bound(ImportBinding),
    Synthetic {
        module: ModuleRef,
        name: Atom,
    },
    CapturedBuiltin {
        module: ModuleRef,
        name: Atom,
        member: BuiltinId,
    },
}

#[derive(Copy, Clone, Debug)]
pub(super) enum NamedMember<B = PendingBinding> {
    Binding(B),
    Fixed(Member),
}

pub(super) struct PendingJsxImport {
    pub import: JsxImport,
    pub binding: PendingBinding,
    pub exporter: Option<ModuleRef>,
}

#[derive(Default)]
pub(super) struct FileImports {
    pub bindings: Vec<(SymbolId, PendingBinding)>,
    pub members: Vec<(ExprId, PendingBinding)>,
    pub accessed: Vec<(ExprId, AccessedModule)>,
    pub fixed_members: Vec<(ExprId, (ModuleRef, Member))>,
    pub named_members: Vec<((ModuleRef, Atom), NamedMember)>,
    pub called_members: Vec<(ModuleRef, ModuleRef, Atom)>,
    pub called_namespace_members: Vec<(ModuleRef, Atom)>,
    pub jsx: Vec<PendingJsxImport>,
    pub namespace_values: Vec<ModuleRef>,
    pub imported_namespaces: Vec<ModuleRef>,
    pub exports_values: Vec<ModuleRef>,
    pub holders: Vec<Holder>,
    pub answer_members: Vec<(ExprId, AnswerMember)>,
    pub names_read_on_answers: Vec<(SymbolId, Atom)>,
    pub copies_called_through: Vec<SymbolId>,
    pub unread_sites: Vec<(ExprId, bool)>,
    pub libraries_relied_on: Vec<ModuleRef>,
    pub destructured_holders: Vec<(ExprId, (SymbolId, ModuleRef))>,
    pub patterns_of_import_calls: Vec<(PatId, ModuleRef)>,
    pub members_of_import_calls: Vec<ExprId>,
    pub owners_behind_import_calls: Vec<(FileId, FileId)>,
    pub required_names: Vec<RequiredName>,
    pub names_searched_behind_stars: Vec<(FileId, Atom)>,
    pub replaced_variables: Vec<Sym>,
    pub replaced_names: Vec<(ModuleRef, Atom)>,
    pub namespaces_handed_out: Vec<ModuleRef>,
    pub namespaces_spied_on_whole: Vec<ModuleRef>,
    pub spies_on_unknown_objects: SpiesOnUnknownObjects,
    pub mocked_modules: Vec<ModuleRef>,
    pub mocks_any_module: bool,
    pub library_modules_answered_for: Vec<RuntimeModule>,
    pub failures: Vec<PendingFailure>,
    pub fails_where_it_is_linked: bool,
}

pub(super) type FindMarker<'a> = &'a (dyn Fn(ModuleRef) -> Option<KnownMarker> + Sync);
pub(super) type IsRequiredByStar<'a> = &'a (dyn Fn(FileId, ExprId) -> bool + Sync);
pub(super) type IsHolderInErasedGetter<'a> = &'a (dyn Fn(FileId, ExprId) -> bool + Sync);
pub(super) type FindFunctionExported<'a> =
    &'a (dyn Fn(ModuleRef, Atom) -> Option<(FileId, FnId)> + Sync);

pub(super) fn bind_imports(
    input: &BindInput<'_, '_>,
    scans: &Scans,
    modules: &ModuleSet,
    tables: &ExportTables,
    order: &EvaluationOrder,
    sites: &PlannedSites,
    marker: FindMarker<'_>,
    is_required_by_star: IsRequiredByStar<'_>,
    is_holder_in_erased_getter: IsHolderInErasedGetter<'_>,
    find_function_exported: FindFunctionExported<'_>,
    evicted: &EvictedModules,
    libraries_used_whole: &FxHashSet<ModuleRef>,
) -> Vec<FileImports> {
    let context = BindContext {
        files: input.files,
        builtin_names: input.builtin_names,
        known_helpers: input.known_helpers,
        deferred_exports: input.deferred_exports,
        known_members: KnownMembers::new(input),
        platform: input.platform,
        unlocked: input.replaced_builtins,
        scans,
        modules,
        tables,
        order,
        sites,
        marker,
        is_required_by_star,
        is_holder_in_erased_getter,
        find_function_exported,
        purpose: match input.runs_tests {
            true => Purpose::TestRun,
            false => Purpose::Program {
                files_that_sites_name: OnceLock::new(),
                names_stored_on_objects: OnceLock::new(),
            },
        },
        typescript_drops_absent_exports: input.typescript_drops_absent_exports,
        evicted,
        libraries_used_whole,
        mocked: find_mocked_modules(input, scans, modules),
        input,
        exported_by_mocked_modules: OnceLock::new(),
        mocked_file_names: OnceLock::new(),
        defaults_spied_on: OnceLock::new(),
        names_spied_on: OnceLock::new(),
    };
    let compiled_files = modules.compiled_files.iter();
    let mut slots: Vec<(FileId, Option<FileImports>)> =
        compiled_files.map(|&file| (file, None)).collect();
    for_each_mut(&mut slots, input.in_parallel, &|(file, imports)| {
        *imports = Some(FileBinder::new(&context, *file).bind_file());
    });
    slots
        .into_iter()
        .map(|(_, imports)| imports.expect("a compiled file was not bound"))
        .collect()
}

pub(super) fn find_libraries_used_whole(
    files: &Files<'_>,
    modules: &ModuleSet,
    tables: &ExportTables,
    find_function_exported: FindFunctionExported<'_>,
    imports: &[FileImports],
) -> Vec<ModuleRef> {
    let relied_on = imports.iter().flat_map(|it| &it.libraries_relied_on);
    let relied_on: FxHashSet<ModuleRef> = relied_on.copied().collect();
    if relied_on.is_empty() {
        return Vec::new();
    }
    let may_read_this = |owner: ModuleRef, name: Atom| {
        let Some((file, function)) = find_function_exported(owner, name) else {
            return true;
        };
        let (hir, bound) = (files.hir(file), files.bound(file));
        match hir[function].kind {
            FnKind::Arrow => false,
            FnKind::Decl | FnKind::Expr => {
                let jsx_takes_this = files.analysis(file).jsx_takes_this();
                let flags = bound.function_flags(function);
                flags.contains(FunctionFlags::HAS_DIRECT_EVAL)
                    || ThisPositions::of(hir, jsx_takes_this).evaluates_own_this(hir, function)
            }
            _ => true,
        }
    };
    let mut used: FxHashSet<ModuleRef> = FxHashSet::default();
    for file_imports in imports {
        used.extend(file_imports.exports_values.iter().copied());
        let bindings = file_imports.bindings.iter().map(|it| it.1);
        let members = file_imports.members.iter().map(|it| it.1);
        let jsx = file_imports.jsx.iter().map(|it| it.binding);
        for binding in bindings.chain(members).chain(jsx) {
            if let PendingBinding::Synthetic { module, name } = binding
                && name == known::default
            {
                used.insert(module);
            }
        }
        let calls = file_imports.called_members.iter();
        let calls = calls.filter(|it| relied_on.contains(&it.0) && may_read_this(it.1, it.2));
        used.extend(calls.map(|it| it.0));
    }
    for &file in &modules.record_files {
        for &(_, resolved) in tables.names(file) {
            if let Resolution::Synthetic { module, name } = resolved.resolution
                && name == known::default
            {
                used.insert(module);
            }
        }
    }
    let seen = collect_seen_namespaces(modules, tables, imports);
    used.extend(seen.into_iter().map(ModuleRef::File));
    used.retain(|module| relied_on.contains(module));
    used.into_iter().collect()
}

pub(super) fn may_name_value(files: &Files<'_>, alias: Sym) -> bool {
    files.symbol_flags(alias).intersects(SymFlags::VALUE) || files.has_symbol_to_combine(alias)
}

pub(super) fn find_imported_value_site(
    files: &Files<'_>,
    file: FileId,
    scan: &FileScan,
    import: ImportId,
    symbol: SymbolId,
) -> Option<usize> {
    let analysis = files.analysis(file);
    let site = analysis.import_site_index(ImportSiteKind::Import(import))?;
    let is_read = || (analysis.imports_used_without_a_read.binary_search(&symbol)).is_err();
    let has_value_meaning = || is_read() || may_name_value(files, Sym { file, id: symbol });
    let unused = analysis.unused_import_symbols;
    let is_elided = unused.binary_search(&symbol).is_ok()
        || !files.bound(file).has_runtime_value(symbol)
        || scan.sites[site] == ScannedSite::Erased
        || (files.role(file) == FileRole::Checked && !has_value_meaning());
    (!is_elided).then_some(site)
}

pub(super) fn finish_named_members(
    members: Vec<((ModuleRef, Atom), NamedMember)>,
    synthetic: &SyntheticExports,
) -> Vec<((ModuleRef, Atom), NamedMember<ImportBinding>)> {
    let finish = |member| match member {
        NamedMember::Binding(binding) => NamedMember::Binding(finish_binding(binding, synthetic)),
        NamedMember::Fixed(member) => NamedMember::Fixed(member),
    };
    let members = members.into_iter();
    members.map(|(key, member)| (key, finish(member))).collect()
}

fn finish_binding(binding: PendingBinding, synthetic: &SyntheticExports) -> ImportBinding {
    match binding {
        PendingBinding::Bound(binding) => binding,
        PendingBinding::Synthetic { module, name } => {
            ImportBinding::Synthetic(synthetic.id_of(module, name))
        }
        PendingBinding::CapturedBuiltin {
            module,
            name,
            member,
        } => {
            let export = synthetic.id_of(module, name);
            ImportBinding::CapturedBuiltin { member, export }
        }
    }
}

pub(super) fn finish_bindings<K>(
    bindings: Vec<(K, PendingBinding)>,
    synthetic: &SyntheticExports,
) -> Vec<(K, ImportBinding)> {
    let bindings = bindings.into_iter();
    bindings
        .map(|(key, binding)| (key, finish_binding(binding, synthetic)))
        .collect()
}

const UNUSED: PendingBinding = PendingBinding::Bound(ImportBinding::Unused);
const UNBOUND: PendingBinding = PendingBinding::Bound(ImportBinding::Unbound);

pub(super) struct BindContext<'a, 's> {
    pub(super) files: &'a Files<'s>,
    pub(super) builtin_names: &'a BuiltinNames,
    pub(super) known_helpers: &'a KnownHelpers,
    deferred_exports: &'a DeferredExports,
    known_members: KnownMembers<'a>,
    platform: Platforms,
    unlocked: &'a [u32],
    pub(super) scans: &'a Scans,
    pub(super) modules: &'a ModuleSet,
    pub(super) tables: &'a ExportTables,
    pub(super) order: &'a EvaluationOrder,
    pub(super) sites: &'a PlannedSites,
    pub(super) marker: FindMarker<'a>,
    pub(super) is_required_by_star: IsRequiredByStar<'a>,
    pub(super) is_holder_in_erased_getter: IsHolderInErasedGetter<'a>,
    pub(super) find_function_exported: FindFunctionExported<'a>,
    purpose: Purpose,
    typescript_drops_absent_exports: bool,
    pub(super) evicted: &'a EvictedModules,
    pub(super) libraries_used_whole: &'a FxHashSet<ModuleRef>,
    pub(super) mocked: MockedModules,
    pub(super) input: &'a BindInput<'a, 's>,
    exported_by_mocked_modules: OnceLock<ExportedByMockedModules>,
    mocked_file_names: OnceLock<FxHashSet<Atom>>,
    defaults_spied_on: OnceLock<FxHashSet<ModuleRef>>,
    pub(super) names_spied_on: OnceLock<SpiedNames>,
}

enum Purpose {
    TestRun,
    Program {
        files_that_sites_name: OnceLock<Vec<bool>>,
        names_stored_on_objects: OnceLock<FxHashSet<Atom>>,
    },
}

impl BindContext<'_, '_> {
    pub(super) fn runs_tests(&self) -> bool {
        matches!(self.purpose, Purpose::TestRun)
    }
}

enum NamespacesInSight {
    Every,
    Of(FxHashSet<ModuleRef>),
}

impl NamespacesInSight {
    fn contains(&self, module: ModuleRef) -> bool {
        match self {
            NamespacesInSight::Every => true,
            NamespacesInSight::Of(modules) => modules.contains(&module),
        }
    }
}

fn find_namespaces_in_sight(context: &BindContext<'_, '_>) -> NamespacesInSight {
    let (files, modules) = (context.files, context.modules);
    if context.input.hands_on_any_module {
        return NamespacesInSight::Every;
    }
    let mut found = FxHashSet::default();
    for &file in &modules.compiled_files {
        let (hir, analysis, scan) = (
            files.hir(file),
            files.analysis(file),
            context.scans.of(file),
        );
        for (site, answer) in analysis.import_sites.iter().zip(&scan.sites) {
            let answers_with_exports = match site.kind {
                ImportSiteKind::Import(import) if hir[import].namespace.is_some() => false,
                ImportSiteKind::ImportCall(_) | ImportSiteKind::ImportByTestRunner(_) => false,
                ImportSiteKind::ImportEquals(_)
                | ImportSiteKind::Require(_)
                | ImportSiteKind::ImportMetaRequire(_)
                | ImportSiteKind::RequireByTestRunner(_) => true,
                ImportSiteKind::JsxRuntime
                | ImportSiteKind::JsxPackage
                | ImportSiteKind::Import(_)
                | ImportSiteKind::ExportFrom(_)
                | ImportSiteKind::ExportStar(_)
                | ImportSiteKind::RequireResolve(_)
                | ImportSiteKind::ImportMetaResolve(_)
                | ImportSiteKind::GetBuiltinModule(_)
                | ImportSiteKind::MockModule(_) => continue,
            };
            let mut add = |module: ModuleRef| {
                let module = modules.module_behind(module);
                if !answers_with_exports || modules.interop(module).kind != ModuleKind::CommonJs {
                    found.insert(module);
                }
            };
            match answer {
                &ScannedSite::Module(module) => add(module),
                ScannedSite::Candidates(spelled) => {
                    match find_modules_of_alternatives(analysis, scan, &site.specifier, spelled) {
                        Some(named) => named.into_iter().for_each(add),
                        None => return NamespacesInSight::Every,
                    }
                }
                ScannedSite::AllModules => return NamespacesInSight::Every,
                ScannedSite::Unresolved | ScannedSite::Erased => {}
            }
        }
        for &(_, resolved) in context.tables.names(file) {
            if let Resolution::Namespace { module, .. } = resolved.resolution {
                found.insert(modules.module_behind(module));
            }
        }
    }
    NamespacesInSight::Of(found)
}

pub(super) enum SpiedNames {
    Any,
    Listed(FxHashSet<Atom>),
}

impl SpiedNames {
    fn contains(&self, name: Atom) -> bool {
        match self {
            SpiedNames::Any => true,
            SpiedNames::Listed(names) => names.contains(&name),
        }
    }
}

fn find_names_of_spies(context: &BindContext<'_, '_>) -> SpiedNames {
    let run = &context.input.run;
    let mut names: FxHashSet<Atom> = run.names_spied.iter().copied().collect();
    let mut is_any_name = run.spies_under_any_name;
    for &file in &context.modules.compiled_files {
        let Some(source) = parsed_source(context.files, file) else {
            is_any_name = true;
            continue;
        };
        is_any_name |= source.builtins.hands_spy_on();
        for spy in source.builtins.spy_calls() {
            is_any_name |= spy.name.is_none() && !source.of_run.spies_read.contains(&spy.call);
            names.extend(spy.name);
        }
    }
    match is_any_name {
        true => SpiedNames::Any,
        false => SpiedNames::Listed(names),
    }
}

pub(super) fn find_names_spied_on(context: &BindContext<'_, '_>) -> SpiedNames {
    if !context.runs_tests() {
        return SpiedNames::Listed(FxHashSet::default());
    }
    let mut spied = find_names_of_spies(context);
    if let SpiedNames::Listed(names) = &mut spied {
        let in_texts = context.input.run.exports_spied_in_text.iter();
        names.extend(in_texts.map(|it| it.1));
    }
    spied
}

/// Whether `object.name = value` or `define(object, "name", value)` stands anywhere, but for the stores of a file
/// into its own exports. A test run may store any name.
pub(super) fn may_be_stored_on_object(context: &BindContext<'_, '_>, name: Atom) -> bool {
    let Purpose::Program {
        names_stored_on_objects,
        ..
    } = &context.purpose
    else {
        return true;
    };
    let files = context.files;
    let find_names = || {
        let mut names = FxHashSet::default();
        for &file in &context.modules.compiled_files {
            let (hir, bound) = (files.hir(file), files.bound(file));
            let mut add_stored = |target: ExprId| {
                let target = hir.skip_type_assertions(target);
                let Some((object, MemberKey::Name(name))) = hir.member_key(target) else {
                    return;
                };
                let is_of_exports = matches!(hir[object].kind, ExprKind::Ident(_))
                    && bound.binding(object) == Binding::CommonJs(CommonJsVariable::Exports);
                if !is_of_exports {
                    names.insert(name);
                }
            };
            for expression in hir.exprs.iter() {
                if let ExprKind::Assign { target, .. } = expression.kind {
                    add_stored(target);
                }
            }
            for expression in hir.exprs.iter() {
                if let ExprKind::Call(call) = expression.kind
                    && let Some(key) = hir.ids(hir[call].args).nth(1)
                    && let ExprKind::String(text) = hir[hir.skip_type_assertions(key)].kind
                {
                    names.insert(text);
                }
            }
        }
        names
    };
    let names = names_stored_on_objects.get_or_init(find_names);
    names.contains(&name)
}

fn find_defaults_spied_on(context: &BindContext<'_, '_>) -> FxHashSet<ModuleRef> {
    let mut found = FxHashSet::default();
    if !context.runs_tests() {
        return found;
    }
    let (files, modules, tables) = (context.files, context.modules, context.tables);
    let run = &context.input.run;
    let spied = find_names_of_spies(context);
    let mut add = |resolution: Resolution| {
        if let Resolution::Synthetic { module, name } = resolution
            && name == known::default
        {
            found.insert(module);
        }
    };
    if !run.exports_spied_in_text.is_empty() {
        for &file in &modules.compiled_files {
            let path = files.module(file).file_name();
            for name in run.names_spied_in_text_on(&files.atoms, path) {
                add(tables
                    .resolve_in(modules, ModuleRef::File(file), name)
                    .resolution);
            }
        }
    }
    if matches!(&spied, SpiedNames::Listed(names) if names.is_empty()) {
        return found;
    }
    let in_sight = find_namespaces_in_sight(context);
    for &file in &modules.compiled_files {
        let module = ModuleRef::File(file);
        if !in_sight.contains(module) {
            continue;
        }
        if spied.contains(known::default) {
            add(tables
                .resolve_in(modules, module, known::default)
                .resolution);
        }
        for &(name, resolved) in tables.names(file) {
            if spied.contains(name) {
                add(resolved.resolution);
            }
        }
    }
    found
}

#[derive(Default)]
pub(super) struct MockedModules {
    modules: FxHashSet<ModuleRef>,
    pub(super) names_without_code: Vec<Atom>,
    pub(super) out_of_sight: Vec<ModuleRef>,
    /// If any module may be mocked, the files that have no code.
    every_module_except: Option<FxHashSet<FileId>>,
    names: FxHashMap<FileId, Vec<Atom>>,
    spied_names: FxHashSet<Atom>,
}

impl MockedModules {
    pub(super) fn contains(&self, module: ModuleRef) -> bool {
        let has_code = |without_code: &FxHashSet<FileId>| match module {
            ModuleRef::File(file) => !without_code.contains(&file),
            _ => true,
        };
        self.every_module_except.as_ref().is_some_and(has_code) || self.modules.contains(&module)
    }

    pub(super) fn is_empty(&self) -> bool {
        !self.is_every_module() && self.modules.is_empty()
    }

    pub(super) fn is_every_module(&self) -> bool {
        self.every_module_except.is_some()
    }

    /// The files whose mocks all have known names, with the names.
    pub(super) fn names(&self) -> &FxHashMap<FileId, Vec<Atom>> {
        &self.names
    }

    /// The names that a spy may add to any mock.
    pub(super) fn spied_names(&self) -> &FxHashSet<Atom> {
        &self.spied_names
    }

    pub(super) fn iter(&self) -> impl Iterator<Item = &ModuleRef> + '_ {
        self.modules.iter()
    }

    fn insert_with_forms(&mut self, modules: &ModuleSet, module: ModuleRef) {
        self.modules.insert(module);
        self.modules.extend(modules.forms_of(module));
    }
}

pub(super) fn find_modules_that_program_may_answer_for(
    files: &Files<'_>,
    scans: &Scans,
    modules: &ModuleSet,
    file: FileId,
) -> Vec<ModuleRef> {
    let (analysis, scan) = (files.analysis(file), scans.of(file));
    let is_commonjs = modules.interop(ModuleRef::File(file)).kind == ModuleKind::CommonJs;
    let mut found: Vec<ModuleRef> = Vec::new();
    for (site, answer) in analysis.import_sites.iter().zip(&scan.sites) {
        let asks = match site.kind {
            ImportSiteKind::Require(_)
            | ImportSiteKind::RequireByTestRunner(_)
            | ImportSiteKind::ImportMetaRequire(_)
            | ImportSiteKind::ImportEquals(_) => true,
            ImportSiteKind::JsxRuntime | ImportSiteKind::JsxPackage => is_commonjs,
            _ => false,
        };
        match answer {
            _ if !asks => {}
            &ScannedSite::Module(module) => found.push(module),
            ScannedSite::Candidates(spelled) => found.extend(scan.modules_spelled_in(spelled)),
            ScannedSite::AllModules | ScannedSite::Unresolved | ScannedSite::Erased => {}
        }
    }
    found.retain(|&module| match module {
        ModuleRef::File(_) | ModuleRef::Facade(_) => true,
        ModuleRef::Runtime(module) => {
            !matches!(module, RuntimeModule::Bun | RuntimeModule::BunTest)
        }
        _ => false,
    });
    found
}

pub(super) fn find_mocked_modules(
    input: &BindInput<'_, '_>,
    scans: &Scans,
    modules: &ModuleSet,
) -> MockedModules {
    let library_modules = input.mocked_library_modules.iter();
    let out_of_sight: Vec<ModuleRef> = library_modules
        .map(|&module| ModuleRef::Runtime(module))
        .collect();
    let mut mocked = MockedModules {
        modules: out_of_sight.iter().copied().collect(),
        out_of_sight,
        names_without_code: Vec::new(),
        every_module_except: None,
        names: FxHashMap::default(),
        spied_names: FxHashSet::default(),
    };
    let mut is_every_module = input.mocks_any_module;
    let mut names = NamesOfMocks::default();
    for &file in &modules.reloadable_commonjs_files {
        mocked.insert_with_forms(modules, ModuleRef::File(file));
        names.add(input.files, modules, ModuleRef::File(file), None);
    }
    for &file in &modules.compiled_files {
        let (analysis, scan) = (input.files.analysis(file), scans.of(file));
        let reader = MockReader {
            hir: input.files.hir(file),
            bound: input.files.bound(file),
            analysis,
            scan,
        };
        let sites = analysis.import_sites.iter();
        for (site, answer) in sites.zip(&scan.sites) {
            let ImportSiteKind::MockModule(call) = site.kind else {
                continue;
            };
            if analysis.decisions.is_dead_expr(call) {
                continue;
            }
            let has_no_code = matches!(
                answer,
                ScannedSite::Unresolved
                    | ScannedSite::Erased
                    | ScannedSite::Module(ModuleRef::External { .. })
            );
            if let (true, ImportSpecifier::Constant(name)) = (has_no_code, site.specifier)
                && !matches!(input.files.atoms.bytes(name), [b'.' | b'/', ..])
            {
                mocked.names_without_code.push(name);
            }
            match answer {
                &ScannedSite::Module(module) => {
                    mocked.insert_with_forms(modules, module);
                    let in_mock = reader.find_names(call, Some(module));
                    names.add(input.files, modules, module, in_mock.as_ref());
                }
                ScannedSite::Candidates(spelled) => {
                    match find_modules_of_alternatives(analysis, scan, &site.specifier, spelled) {
                        Some(named) => {
                            let in_mock = reader.find_names(call, None);
                            for module in named {
                                mocked.insert_with_forms(modules, module);
                                names.add(input.files, modules, module, in_mock.as_ref());
                            }
                        }
                        None => is_every_module = true,
                    }
                }
                ScannedSite::AllModules => is_every_module = true,
                ScannedSite::Unresolved | ScannedSite::Erased => {}
            }
        }
    }
    if input.run.loader_functions_answer_requires {
        for &file in &modules.compiled_files {
            let named = find_modules_that_program_may_answer_for(input.files, scans, modules, file);
            for module in named {
                mocked.insert_with_forms(modules, module);
                names.add(input.files, modules, module, None);
            }
        }
    }
    if !input.run.modules_replaced_in_text.is_empty() {
        for &file in &modules.compiled_files {
            let path = input.files.module(file).file_name();
            if input.run.is_replaced_in_text(&input.files.atoms, path) {
                mocked.insert_with_forms(modules, ModuleRef::File(file));
                names.add(input.files, modules, ModuleRef::File(file), None);
            }
        }
    }
    if is_every_module {
        let files = modules.record_files.iter().copied();
        let without_code = files.filter(|&file| input.files.role(file) == FileRole::TypesOnly);
        mocked.every_module_except = Some(without_code.collect());
    } else if let Some(of_spies) = find_spied_names(input, modules) {
        mocked.names = names.finish();
        mocked.spied_names = of_spies;
    }
    mocked
}

/// `None` if a spy may have any name.
fn find_spied_names(input: &BindInput<'_, '_>, modules: &ModuleSet) -> Option<FxHashSet<Atom>> {
    let run = &input.run;
    if run.spies_under_any_name {
        return None;
    }
    let mut names: FxHashSet<Atom> = run.names_spied.iter().copied().collect();
    names.extend(run.exports_spied_in_text.iter().map(|it| it.1));
    for &file in &modules.compiled_files {
        let Some(source) = parsed_source(input.files, file) else {
            continue;
        };
        if source.builtins.hands_spy_on() {
            return None;
        }
        for spy in source.builtins.spy_calls() {
            match spy.name {
                Some(name) => _ = names.insert(name),
                None if source.of_run.spies_read.contains(&spy.call) => {}
                None => return None,
            }
        }
    }
    Some(names)
}

pub(super) fn find_modules_of_alternatives(
    analysis: &FileAnalysis<'_>,
    scan: &FileScan,
    specifier: &ImportSpecifier,
    spelled: &Range<u32>,
) -> Option<Vec<ModuleRef>> {
    let ImportSpecifier::OneOf(_) = specifier else {
        return None;
    };
    let spelled = &scan.spellings[spelled.start as usize..spelled.end as usize];
    let alternatives = analysis.alternatives_of(specifier).iter();
    let modules = alternatives.map(|alternative| match *alternative {
        ImportSpecifier::Constant(text) => {
            let found = spelled.iter().find(|it| it.spelling == text);
            found.map(|it| it.module)
        }
        ImportSpecifier::Pattern { .. } | ImportSpecifier::OneOf(_) | ImportSpecifier::Unknown => {
            None
        }
    });
    modules.collect()
}

pub(super) enum ImportedItem {
    Namespace(ImportPhase),
    Name {
        name: Atom,
        part: SitePart,
        range: Range<u32>,
    },
}

pub(super) fn imported_items(
    files: &Files<'_>,
    hir: &hir::File<'_>,
    id: ImportId,
) -> impl Iterator<Item = (Decl, ImportedItem)> {
    let import = hir[id];
    let default = import.default.is_some().then(|| {
        let start = import.default_pos;
        let item = ImportedItem::Name {
            name: known::default,
            part: SitePart::Name(0),
            range: start..start + files.atoms.bytes(import.default).len() as u32,
        };
        (Decl::ImportDefault(id), item)
    });
    let namespace = import.namespace.is_some().then(|| {
        let item = ImportedItem::Namespace(import_phase(hir, id));
        (Decl::ImportNamespace(id), item)
    });
    let named = (1..).zip(import.named.iter());
    let named = named.map(move |(position, specifier_id)| {
        let specifier = hir[specifier_id];
        let item = ImportedItem::Name {
            name: specifier.imported,
            part: SitePart::Name(position),
            range: specifier.start..specifier.end,
        };
        (Decl::ImportSpec(specifier_id), item)
    });
    default.into_iter().chain(namespace).chain(named)
}

pub(super) struct FileBinder<'a, 's> {
    pub(super) context: &'a BindContext<'a, 's>,
    pub(super) file: FileId,
    pub(super) hir: &'a hir::File<'s>,
    pub(super) bound: &'a Bound<'s>,
    pub(super) analysis: &'a FileAnalysis<'s>,
    pub(super) scan: &'a FileScan,
    pub(super) imports: FileImports,
    pub(super) required_name_set: FxHashSet<(ModuleRef, Atom)>,
    statements_listed: FxHashSet<(ModuleRef, Atom, Atom)>,
    pub(super) namespace_value_set: FxHashSet<ModuleRef>,
    pub(super) exports_value_set: FxHashSet<ModuleRef>,
}

impl<'a, 's> FileBinder<'a, 's> {
    fn new(context: &'a BindContext<'a, 's>, file: FileId) -> FileBinder<'a, 's> {
        let hir = context.files.hir(file);
        FileBinder {
            context,
            file,
            hir,
            bound: context.files.bound(file),
            analysis: context.files.analysis(file),
            scan: context.scans.of(file),
            imports: FileImports {
                bindings: Vec::with_capacity(hir.imports.len() + hir.import_specs.len()),
                ..FileImports::default()
            },
            required_name_set: FxHashSet::default(),
            statements_listed: FxHashSet::default(),
            namespace_value_set: FxHashSet::default(),
            exports_value_set: FxHashSet::default(),
        }
    }

    fn bind_file(mut self) -> FileImports {
        self.add_required_export_names();
        for id in (0..self.hir.imports.len() as u32).map(ImportId) {
            for (declaration, item) in imported_items(self.context.files, self.hir, id) {
                self.bind_symbol(declaration, id, item);
            }
        }
        self.bind_jsx_imports();
        self.bind_namespace_members();
        self.look_at_sibling_forms_of_import_calls();
        self.note_what_a_spy_may_reach();
        if self.context.runs_tests() {
            self.note_loads_handed_out();
        }
        self.collect_mocked_modules();
        self.add_names_that_stars_bring_from_mocked_modules();
        let bindings = &mut self.imports.bindings;
        bindings.shared_sort_by_key(|&(symbol, _)| symbol);
        bindings.dedup_by_key(|&mut (symbol, _)| symbol);
        let members = &mut self.imports.members;
        members.shared_sort_unstable_by_key(|&(member, _)| member);
        let imports = self.imports;
        let members = imports.members.iter().map(|&(member, _)| member);
        debug_assert!(members.eq(imports.accessed.iter().map(|&(member, _)| member)));
        debug_assert!(imports.holders.is_sorted_by_key(|holder| holder.symbol));
        imports
    }

    fn look_at_sibling_forms_of_import_calls(&mut self) {
        let (context, hir, analysis, scan) = (self.context, self.hir, self.analysis, self.scan);
        if !context.modules.has_sibling_forms() {
            return;
        }
        for (site, answer) in analysis.import_sites.iter().zip(&scan.sites) {
            let ImportSiteKind::ImportCall(call) = site.kind else {
                continue;
            };
            let targets: Vec<ModuleRef> = match answer {
                &ScannedSite::Module(module) => vec![module],
                ScannedSite::Candidates(range) => scan.modules_spelled_in(range).collect(),
                ScannedSite::AllModules | ScannedSite::Unresolved | ScannedSite::Erased => continue,
            };
            let kind = import_call_type_kind(context.files, hir, site, call);
            for target in targets {
                for sibling in context.modules.sibling_forms_of_kind(target, kind) {
                    self.look_at(StandsFor::ImportedNamespace(sibling));
                }
            }
        }
    }

    fn bind_symbol(&mut self, declaration: Decl, import: ImportId, item: ImportedItem) {
        let symbol = self.bound.declared_symbol(declaration);
        if symbol.is_none() {
            return;
        }
        if self.bound.binding_kind(symbol) > BindingKind::Import {
            return;
        }
        let (files, file, scan) = (self.context.files, self.file, self.scan);
        let binding = match find_imported_value_site(files, file, scan, import, symbol) {
            Some(site) => self.bind_item(site, item, symbol),
            None => UNUSED,
        };
        self.imports.bindings.push((symbol, binding));
    }

    fn bind_item(&mut self, site: usize, item: ImportedItem, symbol: SymbolId) -> PendingBinding {
        let scan = self.scan;
        if let (&ScannedSite::Module(exporter), &ImportedItem::Name { name, .. }) =
            (&scan.sites[site], &item)
            && let Some(binding) = self.bind_copied_member(exporter, name, symbol)
        {
            return PendingBinding::Bound(binding);
        }
        match (&scan.sites[site], item) {
            (&ScannedSite::Module(module), ImportedItem::Namespace(phase)) => {
                match phase {
                    ImportPhase::Evaluation => self.imports.imported_namespaces.push(module),
                    ImportPhase::Defer => {
                        if self.context.modules.interop(module).kind == ModuleKind::CommonJs {
                            self.look_at(StandsFor::ImportedNamespace(module));
                        }
                    }
                }
                PendingBinding::Bound(imported_namespace_binding(module, phase))
            }
            (&ScannedSite::Module(exporter), ImportedItem::Name { name, .. })
                if name == known::default && self.is_default_whole_exports(exporter) =>
            {
                PendingBinding::Bound(ImportBinding::Exports { module: exporter })
            }
            (&ScannedSite::Module(exporter), ImportedItem::Name { name, part, range }) => {
                let kind = self.analysis.import_sites[site].kind;
                let written = WrittenPart::new(site, part, kind, range);
                self.bind_name(exporter, name, written)
            }
            (ScannedSite::Unresolved, _) => UNBOUND,
            (ScannedSite::AllModules | ScannedSite::Candidates(_) | ScannedSite::Erased, _) => {
                debug_assert!(false, "an imported value has a module or a load failure");
                UNUSED
            }
        }
    }

    fn bind_copied_member(
        &self,
        exporter: ModuleRef,
        name: Atom,
        symbol: SymbolId,
    ) -> Option<ImportBinding> {
        let ModuleRef::Runtime(module) = exporter else {
            return None;
        };
        let holder = table::canonical_id(table::object_replacing_namespace(module)?);
        let (names, platform) = (self.context.builtin_names, self.context.platform);
        match find_module_export(names, module, name, platform) {
            ModuleExport::Found(member) => {
                let is_copied = name != known::default
                    && (is_property_that_a_store_replaces(member, self.context.unlocked)
                        || self.is_exported(symbol));
                Some(match is_copied {
                    true => ImportBinding::BuiltinMember { holder, name },
                    false => ImportBinding::Builtin(member),
                })
            }
            ModuleExport::PropertyOfNamespace(_) => {
                Some(ImportBinding::BuiltinMember { holder, name })
            }
            ModuleExport::Absent | ModuleExport::Unknown | ModuleExport::HeldByNamespace => None,
        }
    }

    fn is_default_whole_exports(&self, exporter: ModuleRef) -> bool {
        let context = self.context;
        let interop = context.modules.interop(exporter);
        let names = &context.tables.commonjs;
        let is_half_at_link = names.is_half(exporter) && context.order.half_at_link(exporter);
        let spied_on = (context.defaults_spied_on).get_or_init(|| find_defaults_spied_on(context));
        interop.kind == ModuleKind::CommonJs
            && !context.mocked.contains(exporter)
            && !context.evicted.contains(exporter)
            && !spied_on.contains(&exporter)
            && context.order.is_code_of_program(exporter)
            && match (context.marker)(exporter) {
                Some(KnownMarker::Absent) => true,
                Some(KnownMarker::Present) | None => {
                    interop.export_rule == SyntheticExportRule::CommonJsIgnoringAnnotation
                        && !is_half_at_link
                        && !names.is_replaced_late(exporter)
                }
            }
    }

    pub(super) fn is_exported(&self, symbol: SymbolId) -> bool {
        let (file, id) = (self.file, symbol);
        let variable = Resolution::Variable(Sym { file, id });
        let mut names = self.context.tables.names(self.file).iter();
        names.any(|(_, resolved)| resolved.resolution == variable)
    }

    pub(super) fn resolve_name(
        &self,
        exporter: ModuleRef,
        name: Atom,
    ) -> Result<(PendingBinding, Option<RequiredName>), ModuleFailureKind> {
        let context = self.context;
        let resolved = context.tables.resolve_in(context.modules, exporter, name);
        self.bind_resolved_name(exporter, name, resolved)
    }

    /// Whether the name is required only because mocks may bring it, and none of them has it.
    pub(super) fn is_absent_from_mocks(&self, module: ModuleRef, name: Atom) -> bool {
        let context = self.context;
        let find = || find_mocked_file_names(context);
        let resolved = context.tables.resolve_in(context.modules, module, name);
        matches!(resolved.requirement, Requirement::NameOfMocks(_))
            && !context.mocked.spied_names().contains(&name)
            && !(context.mocked_file_names.get_or_init(find)).contains(&name)
    }

    pub(super) fn is_hidden_from_namespace(&self, module: ModuleRef, name: Atom) -> bool {
        let context = self.context;
        (context.tables).is_hidden_from_namespace(context.modules, module, name)
    }

    pub(super) fn has_name_once_run(&self, exporter: ModuleRef, name: Atom) -> bool {
        let names = &self.context.tables.commonjs;
        names.has_name_once_run(exporter, name)
    }

    pub(super) fn exports_ordinary_object(&self, exporter: ModuleRef) -> bool {
        let names = &self.context.tables.commonjs;
        names.exports_ordinary_object(exporter)
    }

    pub(super) fn is_member_of_runtime_module(&self, module: RuntimeModule, name: Atom) -> bool {
        let context = self.context;
        let Some(name) = context.builtin_names.get(name) else {
            return false;
        };
        let object = table::canonical_id(table::namespace_of(module));
        match table::find_export(object, name) {
            table::ExportLookup::Found(member) => {
                member != object
                    && !table::entry(member).is_added_at_first_read
                    && table::exists_on(member, context.platform)
            }
            table::ExportLookup::Unlisted | table::ExportLookup::HeldByNamespace => false,
        }
    }

    pub(super) fn resolve_required_name(
        &self,
        exporter: ModuleRef,
        name: Atom,
    ) -> Result<(PendingBinding, Option<RequiredName>), ModuleFailureKind> {
        let context = self.context;
        let resolved = (context.tables).resolve_required(context.modules, exporter, name);
        self.bind_resolved_name(exporter, name, resolved)
    }

    fn is_handed_on_by_mocked_file(&self, handed_on: ModuleRef) -> bool {
        let context = self.context;
        let find = || find_what_mocked_modules_export(context);
        let exported = context.exported_by_mocked_modules.get_or_init(find);
        exported.namespaces.contains(&handed_on)
    }

    fn bind_resolved_name(
        &self,
        exporter: ModuleRef,
        name: Atom,
        resolved: ResolvedName,
    ) -> Result<(PendingBinding, Option<RequiredName>), ModuleFailureKind> {
        let context = self.context;
        let not_found = ModuleFailureKind::ExportNotFound { exporter, name };
        let binding = match resolved.resolution {
            Resolution::Variable(symbol) => {
                PendingBinding::Bound(match self.find_object_imported_as(symbol) {
                    Some(object) => ImportBinding::Builtin(object),
                    None => ImportBinding::Variable(symbol),
                })
            }
            Resolution::Namespace { module, .. }
                if exporter != module
                    && matches!(exporter, ModuleRef::File(_))
                    && self.is_handed_on_by_mocked_file(module) =>
            {
                let module = exporter;
                PendingBinding::Bound(ImportBinding::NamespaceRead { module, name })
            }
            Resolution::Namespace { module, phase } => {
                PendingBinding::Bound(ImportBinding::Namespace { module, phase })
            }
            Resolution::RuntimeMember { module, name } => {
                let (names, platform) = (context.builtin_names, context.platform);
                let import = if context.mocked.contains(ModuleRef::Runtime(module)) {
                    Import::OfMocked
                } else if exporter == ModuleRef::Runtime(module) {
                    Import::Direct
                } else {
                    Import::ThroughAnotherModule
                };
                bind_runtime_member(names, module, name, platform, import, context.unlocked)
                    .map_err(|()| not_found)?
            }
            Resolution::Synthetic { module, name } => PendingBinding::Synthetic { module, name },
            Resolution::LiveName { module, name } => {
                PendingBinding::Bound(ImportBinding::NamespaceRead { module, name })
            }
            Resolution::DynamicStar { module, name } => {
                let module = ModuleRef::File(module);
                PendingBinding::Bound(ImportBinding::NamespaceRead { module, name })
            }
            Resolution::Unloadable { .. } => UNBOUND,
            Resolution::NotFound => return Err(not_found),
            Resolution::Ambiguous => {
                return Err(ModuleFailureKind::ExportAmbiguous { exporter, name });
            }
        };
        let is_own_name = |module| {
            let mut own_names = context.tables.own_names(module).iter();
            own_names.any(|&(own_name, _)| own_name == name)
        };
        let required_name = match self.find_deferred_export(resolved.resolution) {
            Some(deferred) if is_filled_by_loader(binding) => Some(deferred),
            Some(_) | None => resolved
                .required_name()
                .map(|resolved_name| match exporter {
                    ModuleRef::File(file)
                        if !is_own_name(file) || context.mocked.contains(exporter) =>
                    {
                        RequiredName::new(exporter, name)
                    }
                    _ => resolved_name,
                }),
        };
        Ok((binding, required_name))
    }

    fn find_object_imported_as(&self, variable: Sym) -> Option<BuiltinId> {
        let context = self.context;
        let bound = context.files.bound(variable.file);
        if bound.binding_kind(variable.id) != BindingKind::Import {
            return None;
        }
        let hir = context.files.hir(variable.file);
        let mut declarations = bound.symbol(variable.id).decls.iter();
        let import = declarations.find_map(|&declaration| match declaration {
            Decl::ImportDefault(import) | Decl::ImportNamespace(import) => Some(import),
            Decl::ImportSpec(specifier) if hir[specifier].imported == known::default => {
                Some(hir[specifier].import)
            }
            _ => None,
        })?;
        let analysis = context.files.analysis(variable.file);
        let site = analysis.import_site_index(ImportSiteKind::Import(import))?;
        match context.scans.of(variable.file).sites[site] {
            ScannedSite::Module(ModuleRef::Runtime(module)) => {
                table::object_replacing_namespace(module)
            }
            _ => None,
        }
    }

    fn find_deferred_export(&self, resolution: Resolution) -> Option<RequiredName> {
        let Resolution::RuntimeMember { module, name } = resolution else {
            return None;
        };
        let context = self.context;
        let name_bytes = context.files.atoms.bytes(name);
        let is_deferred = context.deferred_exports.contains(module, name_bytes);
        is_deferred.then(|| RequiredName::new(ModuleRef::Runtime(module), name))
    }

    fn find_unlisted_name(&self, module: ModuleRef, name: Atom) -> Option<RequiredName> {
        let context = self.context;
        if context.modules.interop(module).export_rule != SyntheticExportRule::RuntimeModule {
            return None;
        }
        let is_listed = context.known_members.has(context.modules, module, name);
        (!is_listed || context.mocked.contains(module)).then(|| RequiredName {
            is_found_unless_mocked: is_listed,
            ..RequiredName::new(module, name)
        })
    }

    fn find_name_that_a_mock_of_a_file_may_leave_out(
        &self,
        exporter: ModuleRef,
        name: Atom,
        owner: ModuleRef,
    ) -> Option<RequiredName> {
        let context = self.context;
        let is_file = |module| context.modules.interop(module).kind == ModuleKind::CommonJs;
        let is_mocked_file = |module| is_file(module) && context.mocked.contains(module);
        if name == known::default || !(is_mocked_file(owner) || is_mocked_file(exporter)) {
            return None;
        }
        let is_own_name_of = |file| {
            let mut own_names = context.tables.own_names(file).iter();
            own_names.any(|&(own_name, _)| own_name == name)
        };
        match exporter {
            ModuleRef::File(file) if !is_file(exporter) && is_own_name_of(file) => None,
            _ if !is_file(exporter) => Some(RequiredName::new(exporter, name)),
            _ => Some(RequiredName {
                is_found_unless_mocked: true,
                ..RequiredName::new(exporter, name)
            }),
        }
    }

    fn find_name_that_a_mock_of_an_es_module_may_leave_out(
        &mut self,
        exporter: ModuleRef,
        name: Atom,
    ) -> Option<RequiredName> {
        let context = self.context;
        if context.mocked.is_empty() {
            return None;
        }
        let file = context.modules.table_file(exporter)?;
        let searched = context.tables.files_searched_for(file, name);
        let mut files = searched.iter();
        let is_searched_in_mock = files.any(|&file| context.mocked.contains(ModuleRef::File(file)));
        let resolved = context.tables.resolve_in(context.modules, exporter, name);
        let is_compared = resolved.can_be_ambiguous();
        if (is_compared || is_searched_in_mock)
            && !self.required_name_set.contains(&(exporter, name))
        {
            let names = &mut self.imports.names_searched_behind_stars;
            match is_compared {
                true => {
                    let behind = context.tables.names_behind(context.scans, file, name);
                    names.extend_from_slice(&behind[1..]);
                }
                false => names.extend(searched[1..].iter().map(|&file| (file, name))),
            }
        }
        is_searched_in_mock.then(|| RequiredName {
            is_found_unless_mocked: true,
            ..RequiredName::new(exporter, name)
        })
    }

    fn find_name_that_an_export_statement_asks_for(
        &self,
        position: usize,
    ) -> Option<(ModuleRef, Atom)> {
        let (site, name) = (self.context.tables).find_indirect_name(self.file, position)?;
        match self.scan.sites[site as usize] {
            ScannedSite::Module(exporter) => Some((exporter, name)),
            _ => None,
        }
    }

    fn find_exported_name_that_a_mock_of_an_es_module_may_leave_out(
        &mut self,
        position: usize,
    ) -> Option<RequiredName> {
        let (exporter, name) = self.find_name_that_an_export_statement_asks_for(position)?;
        let left_out = self.find_name_that_a_mock_of_an_es_module_may_leave_out(exporter, name);
        let resolved = self.context.tables.own_names(self.file)[position].1;
        left_out.or_else(|| {
            let is_listed = self.context.modules.table_file(exporter).is_some()
                && self.is_exported_by_mocked_module(resolved);
            is_listed.then(|| RequiredName {
                is_found_unless_mocked: true,
                ..RequiredName::new(exporter, name)
            })
        })
    }

    fn is_exported_by_mocked_module(&self, resolved: ResolvedName) -> bool {
        let context = self.context;
        if context.mocked.is_empty() {
            return false;
        }
        let find = || find_what_mocked_modules_export(context);
        let exported = context.exported_by_mocked_modules.get_or_init(find);
        match resolved.resolution {
            Resolution::Variable(variable) => {
                variable.file != self.file && exported.variables.contains(&variable)
            }
            Resolution::Namespace { module, .. } => exported.namespaces.contains(&module),
            Resolution::Synthetic { module, name } | Resolution::LiveName { module, name } => {
                exported.names_found_in_run.contains(&(module, name))
            }
            _ => false,
        }
    }

    fn bind_name(
        &mut self,
        exporter: ModuleRef,
        name: Atom,
        written: WrittenPart,
    ) -> PendingBinding {
        match self.resolve_name(exporter, name) {
            Ok((binding, required_name)) => {
                let unlisted_name = match binding {
                    PendingBinding::Synthetic { module, name } => {
                        self.find_unlisted_name(module, name)
                    }
                    PendingBinding::Bound(_) | PendingBinding::CapturedBuiltin { .. } => None,
                };
                let name_of_file = match binding {
                    PendingBinding::Synthetic { module, .. } => {
                        self.find_name_that_a_mock_of_a_file_may_leave_out(exporter, name, module)
                    }
                    PendingBinding::Bound(_) | PendingBinding::CapturedBuiltin { .. } => None,
                };
                let name_of_es_module =
                    self.find_name_that_a_mock_of_an_es_module_may_leave_out(exporter, name);
                let required_names = [
                    required_name,
                    unlisted_name,
                    name_of_file,
                    name_of_es_module,
                ];
                for required_name in required_names.into_iter().flatten() {
                    self.add_required_name(required_name);
                }
                binding
            }
            Err(ModuleFailureKind::ExportNotFound { .. })
                if self.drops_absent_exports()
                    && name != known::default
                    && (self.context.tables).exports_imported_name(
                        self.file,
                        written.order.site,
                        name,
                    ) =>
            {
                UNBOUND
            }
            Err(
                ModuleFailureKind::ExportNotFound { exporter, name }
                | ModuleFailureKind::ExportAmbiguous { exporter, name },
            ) if self.is_found_by_computed_names_alone()
                && !self.is_listed_by_exporter(exporter, name) =>
            {
                self.add_required_name(RequiredName::new(exporter, name));
                UNBOUND
            }
            Err(
                kind @ (ModuleFailureKind::ExportAmbiguous { exporter, name }
                | ModuleFailureKind::ExportNotFound { exporter, name }),
            ) => {
                let (barrel, listed) = (self.context.tables).find_where_names_lead(exporter, name);
                match self.find_name_that_a_mock_of_an_es_module_may_leave_out(barrel, listed) {
                    Some(_) => {
                        self.add_required_name(RequiredName::new(exporter, name));
                        PendingBinding::Bound(ImportBinding::NamespaceRead {
                            module: exporter,
                            name,
                        })
                    }
                    None => {
                        self.imports.failures.push(written.fail(self.file, kind));
                        UNBOUND
                    }
                }
            }
            Err(kind) => {
                self.imports.failures.push(written.fail(self.file, kind));
                UNBOUND
            }
        }
    }

    fn is_found_by_computed_names_alone(&self) -> bool {
        let context = self.context;
        let Purpose::Program {
            files_that_sites_name,
            ..
        } = &context.purpose
        else {
            return false;
        };
        let find = || find_files_that_sites_name(context.input, context.scans);
        context.files.role(self.file) != FileRole::Checked
            && !files_that_sites_name.get_or_init(find)[self.file.idx()]
    }

    fn is_listed_by_exporter(&self, exporter: ModuleRef, name: Atom) -> bool {
        let context = self.context;
        let resolved = context.tables.resolve_in(context.modules, exporter, name);
        matches!(
            resolved.resolution,
            Resolution::RuntimeMember { module, .. } if exporter != ModuleRef::Runtime(module)
        )
    }

    fn drops_absent_exports(&self) -> bool {
        self.context.typescript_drops_absent_exports && !self.hir.is_js()
    }

    pub(super) fn add_required_name(&mut self, required_name: RequiredName) {
        let is_first = (self.required_name_set).insert((required_name.module, required_name.name));
        let (module, name) = (required_name.module, required_name.name);
        let is_new_statement = (required_name.asked_by).is_some_and(|it| {
            self.statements_listed
                .insert((module, name, it.statement().export_name))
        });
        if is_first || is_new_statement {
            self.imports.required_names.push(required_name);
        }
    }

    fn bind_jsx_imports(&mut self) {
        let (analysis, scan) = (self.analysis, self.scan);
        for import in analysis.jsx_imports.iter() {
            let site_kind = import.site_kind();
            let site = analysis.import_site_index(site_kind);
            let site = site.expect("the loader records the site of every JSX import in use");
            let (exporter, binding) = match &scan.sites[site] {
                &ScannedSite::Module(exporter) => {
                    let name = self.context.files.atoms.intern(import.export_name());
                    let part = SitePart::Name(import as u32);
                    let written = WrittenPart::new(site, part, site_kind, 0..0);
                    (Some(exporter), self.bind_name(exporter, name, written))
                }
                ScannedSite::Unresolved
                | ScannedSite::AllModules
                | ScannedSite::Candidates(_)
                | ScannedSite::Erased => (None, UNBOUND),
            };
            if let Some(exporter) = exporter {
                self.look_at_required_jsx_module(exporter);
            }
            self.imports.jsx.push(PendingJsxImport {
                import,
                binding,
                exporter,
            });
        }
    }

    fn find_export_statement(&self, position: usize, export_name: Atom) -> Option<ExportStatement> {
        let site = self
            .context
            .tables
            .find_indirect_site(self.file, position)? as usize;
        let specifier = find_specifier_of_site(self.context.files, self.file, self.scan, site)?;
        Some(ExportStatement {
            export_name,
            specifier,
        })
    }

    fn find_star_statement(&self, named: FileId, export_name: Atom) -> Option<ExportStatement> {
        let mut sites = self.analysis.import_sites.iter().zip(&self.scan.sites);
        sites.find_map(
            |(site, scanned)| match (site.kind, scanned, site.specifier) {
                (
                    ImportSiteKind::ExportStar(_),
                    &ScannedSite::Module(ModuleRef::File(file)),
                    ImportSpecifier::Constant(specifier),
                ) if file == named => Some(ExportStatement {
                    export_name,
                    specifier,
                }),
                _ => None,
            },
        )
    }

    fn add_required_export_names(&mut self) {
        let own_names = self.context.tables.own_names(self.file).iter();
        for (position, &(export_name, resolved)) in own_names.enumerate() {
            let name_of_file = match resolved.resolution {
                Resolution::Synthetic {
                    module: owner,
                    name,
                } => {
                    let asked_for = self.find_name_that_an_export_statement_asks_for(position);
                    let (exporter, name) = asked_for.unwrap_or((owner, name));
                    self.find_name_that_a_mock_of_a_file_may_leave_out(exporter, name, owner)
                }
                _ => None,
            };
            let tables = self.context.tables;
            let is_found_by_mocks_alone = tables
                .find_name_that_mock_may_settle(self.file, export_name)
                .is_some();
            let name_of_es_module = self
                .find_exported_name_that_a_mock_of_an_es_module_may_leave_out(position)
                .map(|required| RequiredName {
                    is_found_unless_mocked: !is_found_by_mocks_alone,
                    ..required
                });
            let name_that_no_link_finds = self.find_name_that_no_link_finds(position, resolved);
            if tables
                .find_statement_ahead_of_stars(self.file, export_name)
                .is_some()
            {
                let searched = tables.files_searched_for(self.file, export_name);
                let behind_stars = searched[1..].iter().map(|&file| (file, export_name));
                self.imports
                    .names_searched_behind_stars
                    .extend(behind_stars);
            }
            let asked_for = match resolved.resolution {
                Resolution::DynamicStar { .. } => self
                    .find_name_that_an_export_statement_asks_for(position)
                    .filter(|&(exporter, _)| tables.is_barrel_where_nothing_is_mocked(exporter)),
                _ => None,
            };
            let required_name = match (resolved.required_name(), asked_for) {
                (Some(required), Some((module, name))) => Some(RequiredName {
                    module,
                    name,
                    ..required
                }),
                (required, _) => required.or(name_of_file),
            };
            let required_names = [required_name, name_of_es_module, name_that_no_link_finds];
            for required_name in required_names.into_iter().flatten() {
                self.add_name_required_by_export(position, export_name, required_name);
            }
        }
        let names = self.context.tables.names(self.file).iter();
        for (position, &(export_name, resolved)) in names.enumerate() {
            let unlisted_name = match resolved.resolution {
                Resolution::RuntimeMember { module, name } => {
                    self.find_unlisted_name(ModuleRef::Runtime(module), name)
                }
                Resolution::Synthetic { module, name } => self.find_unlisted_name(module, name),
                _ => None,
            };
            let deferred = match resolved.resolution {
                Resolution::RuntimeMember { module, .. } if mirrors_an_object(module) => None,
                resolution => self.find_deferred_export(resolution),
            };
            for required_name in [deferred, unlisted_name].into_iter().flatten() {
                self.add_name_required_by_export(position, export_name, required_name);
            }
        }
    }

    fn add_names_that_stars_bring_from_mocked_modules(&mut self) {
        let tables = self.context.tables;
        let own_count = tables.own_names(self.file).len();
        for &(export_name, resolved) in &tables.names(self.file)[own_count..] {
            if !self.is_exported_by_mocked_module(resolved) {
                continue;
            }
            let named = tables.files_that_stars_bring_name_from(self.file, export_name);
            for named in named.collect::<Vec<FileId>>() {
                let Some(asked_by) = self.find_star_statement(named, export_name) else {
                    continue;
                };
                self.add_required_name(RequiredName {
                    asked_by: Some(AskingExport::Star(asked_by)),
                    is_found_unless_mocked: true,
                    ..RequiredName::new(ModuleRef::File(named), export_name)
                });
            }
        }
    }

    fn find_name_that_no_link_finds(
        &mut self,
        position: usize,
        resolved: ResolvedName,
    ) -> Option<RequiredName> {
        if !matches!(
            resolved.resolution,
            Resolution::NotFound | Resolution::Ambiguous
        ) || !self.is_found_by_computed_names_alone()
        {
            return None;
        }
        let (exporter, name) = self.find_name_that_an_export_statement_asks_for(position)?;
        self.imports.fails_where_it_is_linked = true;
        Some(RequiredName::new(exporter, name))
    }

    fn add_name_required_by_export(
        &mut self,
        position: usize,
        export_name: Atom,
        required_name: RequiredName,
    ) {
        let statement = self.find_export_statement(position, export_name);
        self.add_required_name(RequiredName {
            asked_by: statement.map(|statement| AskingExport::Named {
                statement,
                drops_if_absent: required_name.name != known::default
                    && self.drops_absent_exports(),
            }),
            ..required_name
        });
    }
}

#[derive(Default)]
struct ExportedByMockedModules {
    variables: FxHashSet<Sym>,
    namespaces: FxHashSet<ModuleRef>,
    names_found_in_run: FxHashSet<(ModuleRef, Atom)>,
}

fn find_what_mocked_modules_export(context: &BindContext<'_, '_>) -> ExportedByMockedModules {
    let mut exported = ExportedByMockedModules::default();
    for &file in &context.modules.compiled_files {
        if !context.mocked.contains(ModuleRef::File(file)) {
            continue;
        }
        for &(_, resolved) in context.tables.names(file) {
            match resolved.resolution {
                Resolution::Variable(variable) => {
                    exported.variables.insert(variable);
                }
                Resolution::Namespace { module, .. } => {
                    exported.namespaces.insert(module);
                }
                Resolution::Synthetic { module, name } | Resolution::LiveName { module, name } => {
                    exported.names_found_in_run.insert((module, name));
                }
                _ => {}
            }
        }
    }
    exported
}

/// The names that the files with known mocks have, and those that their mocks have.
fn find_mocked_file_names(context: &BindContext<'_, '_>) -> FxHashSet<Atom> {
    let mut found = FxHashSet::default();
    for (&file, names) in context.mocked.names() {
        let symbol = context.files.file_symbol(file);
        let exports = context.files.exports_of_module(symbol).iter();
        found.extend(exports.map(|export| export.0));
        found.extend(names.iter().copied());
    }
    found
}

/// The specifier by which messages name the module of a statement.
pub(super) fn find_specifier_of_site(
    files: &Files<'_>,
    file: FileId,
    scan: &FileScan,
    site: usize,
) -> Option<Atom> {
    let atoms = &files.atoms;
    let module_of_bun = match scan.sites[site] {
        ScannedSite::Module(ModuleRef::Runtime(module)) => Some(module),
        ScannedSite::Module(ModuleRef::External { specifier, .. }) => {
            find_module_named(atoms.bytes(specifier))
        }
        _ => None,
    };
    match (
        module_of_bun,
        files.analysis(file).import_sites[site].specifier,
    ) {
        // The transpiler prints this name as it is, also where it resolves to "bun:test/vitest".
        (_, ImportSpecifier::Constant(known::vitest_with_chai)) => Some(known::vitest_with_chai),
        (Some(module), _) => Some(atoms.intern(table::specifier_of(module))),
        (None, ImportSpecifier::Constant(specifier)) => Some(specifier),
        _ => None,
    }
}

fn is_filled_by_loader(binding: PendingBinding) -> bool {
    match binding {
        PendingBinding::Synthetic { .. } | PendingBinding::CapturedBuiltin { .. } => true,
        PendingBinding::Bound(_) => false,
    }
}

fn imported_namespace_binding(module: ModuleRef, phase: ImportPhase) -> ImportBinding {
    let replacement = match module {
        ModuleRef::Runtime(runtime_module) => table::object_replacing_namespace(runtime_module),
        _ => None,
    };
    match replacement {
        Some(object) => ImportBinding::Builtin(object),
        None => ImportBinding::Namespace { module, phase },
    }
}

fn is_property_that_a_store_replaces(member: BuiltinId, unlocked: &[u32]) -> bool {
    let entry = table::entry(member);
    let is_locked = entry.mutability == Mutability::AlwaysLocked
        && unlocked.binary_search(&(member as u32)).is_err();
    entry.module.is_none() && entry.holder.is_some() && !is_locked
}

#[derive(Copy, Clone, PartialEq)]
enum Import {
    Direct,
    ThroughAnotherModule,
    OfMocked,
}

fn bind_runtime_member(
    names: &BuiltinNames,
    module: RuntimeModule,
    name: Atom,
    platform: Platforms,
    import: Import,
    unlocked: &[u32],
) -> Result<PendingBinding, ()> {
    let binding = match find_module_export(names, module, name, platform) {
        ModuleExport::Absent => return Err(()),
        _ if import == Import::OfMocked => {
            let module = ModuleRef::Runtime(module);
            return Ok(PendingBinding::Synthetic { module, name });
        }
        ModuleExport::Found(member) if is_property_that_a_store_replaces(member, unlocked) => {
            let module = ModuleRef::Runtime(module);
            return Ok(PendingBinding::CapturedBuiltin {
                module,
                name,
                member,
            });
        }
        ModuleExport::Found(member) => ImportBinding::Builtin(member),
        ModuleExport::PropertyOfNamespace(holder) if import == Import::Direct => {
            ImportBinding::BuiltinMember { holder, name }
        }
        ModuleExport::PropertyOfNamespace(_)
        | ModuleExport::Unknown
        | ModuleExport::HeldByNamespace => {
            let module = ModuleRef::Runtime(module);
            return Ok(PendingBinding::Synthetic { module, name });
        }
    };
    Ok(PendingBinding::Bound(binding))
}
