//! Which files can be copied, and what their imports and exports are bound to.

use bun_ast::Loader;
use bun_core::strings;
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{Binding, BindingKind, Bound, Decl, FnOwner, Parent, SymbolId};
use bun_sema::components::strongly_connected_components;
use bun_sema::hir::{ExprId, ExprKind, File, Flags, ImportId, ImportPhase};
use bun_sema::import_sites::{ImportSite, ImportSiteKind};
use bun_sema::json::Json;
use bun_sema::module_format::ModuleFormat;
use bun_sema::program::{CodeAnswer, ComputedTargets, FileId, Files, Sym};
use bun_sema::resolve::{CodeHost, parent_directory};
use bun_sema::session::Session;
use rustc_hash::FxHashMap;

use super::Plan;
use super::registry::Writer;
use crate::builtins::BuiltinId;
use crate::load::sources::parsed_source;
use crate::load::{EntryPointKind, SourceKind, Sources, is_host_path};
use crate::modules::{ModuleGraph, ModuleRef, may_name_value};

pub(crate) struct PlanInput<'i, 's> {
    pub files: &'i Files<'s>,
    pub sources: &'i Sources,
    pub graph: &'i ModuleGraph,
    pub host: &'i dyn CodeHost,
    pub is_left_out: &'i dyn Fn(FileId, ExprId) -> bool,
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Form {
    Module,
    CommonJs,
    Json,
}

/// `name` is `None` for the namespace.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) struct Imported {
    pub site: usize,
    pub name: Option<Atom>,
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Entry {
    Local(SymbolId),
    Imported(Imported),
}

/// The numbers are indexes of `Planner::copies`.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Value {
    /// A variable of that copy, or what it imports from a shared module.
    Own(usize, Entry),
    Namespace(usize),
    OfCommonJs(usize, Atom),
    /// If there is one, it comes from an `export *` whose names only the running program knows.
    OfNamespace(usize, Atom),
    Ambiguous,
    Missing,
}

pub(super) struct Copy {
    pub file: FileId,
    pub form: Form,
    pub exports: FxHashMap<Atom, Entry>,
    pub stars: Vec<usize>,
    /// The same number for the files of a cycle of import statements.
    pub import_cycle: Option<u32>,
    /// This one counts `require()` too.
    pub cycle: Option<u32>,
}

pub(super) struct Planner<'i, 's> {
    pub input: &'i PlanInput<'i, 's>,
    pub copies: Vec<Copy>,
    numbers: FxHashMap<FileId, usize>,
    is_application: Vec<bool>,
    stays_shared: Vec<bool>,
    has_copied_everything: bool,
}

#[optimize(size)]
pub(crate) fn plan_copies(input: &PlanInput<'_, '_>) -> Option<Plan> {
    let files = input.files;
    let mut planner = Planner {
        input,
        copies: Vec::new(),
        numbers: FxHashMap::default(),
        is_application: find_files_of_application(input),
        stays_shared: vec![false; files.modules.len()],
        has_copied_everything: false,
    };
    planner.keep_imports_of_entry_points_shared();
    let mut asking: Vec<(FileId, usize)> = Vec::new();
    for &file in files.compiled_files() {
        if !planner.is_application[file.idx()] || input.graph.is_left_out(ModuleRef::File(file)) {
            continue;
        }
        let (hir, bound) = (files.hir(file), files.bound(file));
        for (index, site) in planner.sites(file).iter().enumerate() {
            if let Some(call) = find_written_call(hir, site)
                && find_enclosing_code(bound, call) != Parent::File
                && !(input.is_left_out)(file, call)
                && planner.copy_targets(file, index)
            {
                asking.push((file, index));
            }
        }
    }
    if asking.is_empty() {
        return None;
    }
    let mut next = 0;
    while let Some(copy) = planner.copies.get(next) {
        let file = copy.file;
        for site in 0..planner.sites(file).len() {
            planner.copy_targets(file, site);
        }
        next += 1;
    }
    planner.find_cycles();
    Some(Writer::new(&planner).write(&asking))
}

pub(super) fn is_import_statement(kind: ImportSiteKind) -> bool {
    matches!(
        kind,
        ImportSiteKind::Import(_)
            | ImportSiteKind::ExportFrom(_)
            | ImportSiteKind::ExportStar(_)
            | ImportSiteKind::JsxRuntime
            | ImportSiteKind::JsxPackage
    )
}

pub(super) fn find_written_call(hir: &File<'_>, site: &ImportSite) -> Option<ExprId> {
    let (ImportSiteKind::ImportCall(call)
    | ImportSiteKind::Require(call)
    | ImportSiteKind::ImportMetaRequire(call)) = site.kind
    else {
        return None;
    };
    let pos = hir[call].pos;
    let is_plain = match hir[call].kind {
        ExprKind::ImportCall { phase, .. } => {
            let rest = hir.text[pos as usize..].strip_prefix(b"import");
            phase == ImportPhase::Evaluation && rest.is_some_and(|it| !it.starts_with(b"."))
        }
        _ => true,
    };
    (is_plain && !hir.is_in_known_evaluation(pos) && !hir.replaces_evaluation(pos)).then_some(call)
}

/// `Parent::File` only for code that is in no function.
pub(super) fn find_enclosing_code(bound: &Bound<'_>, expression: ExprId) -> Parent {
    let mut node = Parent::Expr(expression);
    loop {
        node = match node {
            Parent::Expr(expression) => bound.parent_of_expr(expression),
            Parent::Stmt(statement) => bound.parent_of_stmt(statement),
            Parent::VarInit(declarator) => Parent::Stmt(bound.var_stmt[declarator.idx()]),
            Parent::Case(case) => Parent::Stmt(bound.case_stmt[case.idx()]),
            Parent::Prop(property) => Parent::Expr(bound.prop_owner[property.idx()]),
            Parent::ClassExtends(class) => bound.class_owner[class.idx()].to_parent(),
            _ => return node,
        };
    }
}

/// The last `node_modules/name` of the path.
fn find_installed_package(path: &[u8]) -> Option<&[u8]> {
    const FOLDER: &[u8] = b"/node_modules/";
    let start = strings::last_index_of(path, FOLDER)? + FOLDER.len();
    let segments = if path[start..].starts_with(b"@") {
        2
    } else {
        1
    };
    let names = strings::split(&path[start..], b"/").take(segments);
    Some(&path[..start + names.map(|it| it.len() + 1).sum::<usize>() - 1])
}

/// Those that lie in the package of an entry point.
#[optimize(size)]
fn find_files_of_application(input: &PlanInput<'_, '_>) -> Vec<bool> {
    let (files, host) = (input.files, input.host);
    let session = Session::new();
    let has_name = |folder: &[u8]| {
        let text = host.read(&[folder, b"/package.json"].concat());
        let json = text.and_then(|it| host.parse_runtime_package_json(session.arena(), &it));
        json.is_some_and(|it| {
            it.get(b"name")
                .and_then(Json::as_str)
                .is_some_and(|it| !it.is_empty())
        })
    };
    let mut named: FxHashMap<Vec<u8>, bool> = FxHashMap::default();
    let mut package_of = |file: FileId| -> Vec<u8> {
        let path = files.module(file).file_name();
        if let Some(package) = find_installed_package(path) {
            return package.to_vec();
        }
        let directory = host.directory_of(path);
        let mut folder = &directory[..];
        while folder.len() > 1 {
            if *named
                .entry(folder.to_vec())
                .or_insert_with(|| has_name(folder))
            {
                return folder.to_vec();
            }
            folder = parent_directory(folder);
        }
        Vec::new()
    };
    let entry_points = input.sources.entry_points().iter();
    let runs_tests = input.graph.runs_tests();
    let entry_points = entry_points.filter(|it| match it.kind {
        EntryPointKind::Additional => runs_tests,
        kind => kind == EntryPointKind::Main,
    });
    let packages: Vec<Vec<u8>> = entry_points.map(|it| package_of(it.file)).collect();
    let mut is_application = vec![false; files.modules.len()];
    for &file in files.compiled_files() {
        is_application[file.idx()] = packages.contains(&package_of(file));
    }
    is_application
}

impl<'i, 's> Planner<'i, 's> {
    pub(super) fn sites(&self, file: FileId) -> &'s [ImportSite] {
        self.input.files.analysis(file).import_sites
    }

    pub(super) fn answer(&self, file: FileId, site: usize) -> CodeAnswer<'s> {
        let compiled = self.input.files.compiled(file);
        compiled.map_or(CodeAnswer::Erased, |it| it.code_answers[site])
    }

    #[optimize(size)]
    fn keep_imports_of_entry_points_shared(&mut self) {
        let (files, sources) = (self.input.files, self.input.sources);
        for entry_point in sources.entry_points() {
            if entry_point.kind == EntryPointKind::LoadedByTestRunner
                || sources.is_entry_point_found_by_computed_name(entry_point.file)
            {
                continue;
            }
            let mut is_reached = vec![false; files.modules.len()];
            let mut reached = vec![entry_point.file];
            let mut next = 0;
            while let Some(&file) = reached.get(next) {
                next += 1;
                for (index, site) in self.sites(file).iter().enumerate() {
                    if let CodeAnswer::File(target) = self.answer(file, index)
                        && is_import_statement(site.kind)
                        && self.is_application[target.idx()]
                        && files.compiled(target).is_some()
                        && !std::mem::replace(&mut is_reached[target.idx()], true)
                    {
                        reached.push(target);
                    }
                }
            }
            // Another entry point is that of a Worker, or is only listed so that a computed name finds it.
            let starts_threads = |&file: &FileId| {
                parsed_source(files, file)
                    .is_some_and(|it| it.builtins.thread_globals().need_threads())
            };
            if entry_point.kind == EntryPointKind::Main
                || self.input.graph.runs_tests()
                || reached.iter().any(starts_threads)
            {
                for file in reached {
                    self.stays_shared[file.idx()] = true;
                }
            }
        }
    }

    fn find_form(&self, file: FileId) -> Option<Form> {
        let PlanInput { files, graph, .. } = *self.input;
        let source = parsed_source(files, file)?;
        let path = files.module(file).file_name();
        if self.stays_shared[file.idx()]
            || files.compiled(file).is_none()
            || is_host_path(path)
            || source.is_text_of_build
            || source.parse_failure.is_some()
            || files.hir(file).has_errors
            || graph.load_failure(file).is_some()
            || graph.is_named_by_mock(ModuleRef::File(file))
        {
            return None;
        }
        match (source.kind, files.analysis(file).module_format) {
            (SourceKind::Program, ModuleFormat::Esm) => Some(Form::Module),
            (SourceKind::Program, ModuleFormat::CommonJs) => Some(Form::CommonJs),
            (SourceKind::Data, _) => {
                let is_json = matches!(source.loader, Loader::Json | Loader::Jsonc);
                (is_json && path.ends_with(b".json")).then_some(Form::Json)
            }
            _ => None,
        }
    }

    fn copy(&mut self, file: FileId) -> bool {
        let Some(form) = self.find_form(file) else {
            return false;
        };
        if !self.numbers.contains_key(&file) {
            self.numbers.insert(file, self.copies.len());
            let mut copy = Copy {
                file,
                form,
                exports: FxHashMap::default(),
                stars: Vec::new(),
                import_cycle: None,
                cycle: None,
            };
            if form == Form::Module {
                self.collect_exports(&mut copy);
            }
            self.copies.push(copy);
        }
        true
    }

    fn loads_copies(&self, file: FileId, site: usize) -> bool {
        let (hir, site) = (self.input.files.hir(file), &self.sites(file)[site]);
        match site.kind {
            ImportSiteKind::Import(import) => hir[import].phase == ImportPhase::Evaluation,
            ImportSiteKind::ImportEquals(_) => true,
            kind => is_import_statement(kind) || find_written_call(hir, site).is_some(),
        }
    }

    /// Whether the site can lead to a copy.
    fn copy_targets(&mut self, file: FileId, site: usize) -> bool {
        if !self.loads_copies(file, site) {
            return false;
        }
        match self.answer(file, site) {
            CodeAnswer::File(target) => self.copy(target),
            CodeAnswer::Computed(ComputedTargets::Modules { files, .. }) => {
                files.iter().fold(false, |any, &it| self.copy(it) | any)
            }
            CodeAnswer::Computed(ComputedTargets::All { .. }) => {
                if !std::mem::replace(&mut self.has_copied_everything, true) {
                    for &target in self.input.files.compiled_files() {
                        if self.is_found_by_unknown_name(target) {
                            self.copy(target);
                        }
                    }
                }
                !self.copies.is_empty()
            }
            _ => false,
        }
    }

    pub(super) fn is_found_by_unknown_name(&self, file: FileId) -> bool {
        let (graph, module) = (self.input.graph, ModuleRef::File(file));
        graph.has_record(file) && !graph.is_left_out(module) && graph.is_found_by_name(module)
    }

    pub(super) fn number_of(&self, file: FileId) -> Option<usize> {
        self.numbers.get(&file).copied()
    }

    /// The copy that a site with a constant name loads.
    pub(super) fn target(&self, file: FileId, site: usize) -> Option<usize> {
        match self.answer(file, site) {
            CodeAnswer::File(target) if self.loads_copies(file, site) => self.number_of(target),
            _ => None,
        }
    }

    /// `new Thread(() => require("x"))`, whose shared module need not be compiled.
    pub(super) fn runs_on_threads_alone(&self, file: FileId, call: ExprId) -> bool {
        let files = self.input.files;
        let (hir, bound) = (files.hir(file), files.bound(file));
        if let Parent::FnBody(function) = find_enclosing_code(bound, call)
            && hir[function].kind == bun_sema::hir::FnKind::Arrow
            && !hir[function].flags.contains(Flags::GENERATOR)
            && let FnOwner::Expr(closure) = bound.fns[function.idx()].owner
            && let Parent::Expr(creation) = bound.parent_of_expr(closure)
            && let ExprKind::New(creation) = hir[creation].kind
            && hir.ids(hir[creation].args).next() == Some(closure)
            && let Some(source) = parsed_source(files, file)
        {
            let class = source.builtins.builtin_of_expression(hir[creation].callee);
            return class == Some(BuiltinId::Thread);
        }
        false
    }

    #[optimize(size)]
    fn find_cycles(&mut self) {
        let find = |counts: fn(ImportSiteKind) -> bool| -> Vec<Option<u32>> {
            let targets_of = |copy: &Copy| {
                let sites = self.sites(copy.file).iter().enumerate();
                let sites = sites.filter(|(_, site)| counts(site.kind));
                let targets = sites.filter_map(|(index, _)| self.target(copy.file, index));
                targets.map(|it| it as u32).collect()
            };
            let edges: Vec<Vec<u32>> = self.copies.iter().map(targets_of).collect();
            let (component_of, _) = strongly_connected_components(&edges);
            let cycle_of = |(targets, &own): (&Vec<u32>, &u32)| {
                let mut reached = targets.iter().map(|&it| component_of[it as usize]);
                reached.find(|&it| it == own)
            };
            edges.iter().zip(&component_of).map(cycle_of).collect()
        };
        let import_cycles = find(is_import_statement);
        let cycles = find(|kind| !matches!(kind, ImportSiteKind::ImportCall(_)));
        for (index, copy) in self.copies.iter_mut().enumerate() {
            (copy.import_cycle, copy.cycle) = (import_cycles[index], cycles[index]);
        }
    }

    pub(super) fn find_import(
        &self,
        file: FileId,
        local: SymbolId,
    ) -> Option<(ImportId, Option<Atom>)> {
        let (hir, bound) = (self.input.files.hir(file), self.input.files.bound(file));
        if bound.binding_kind(local) != BindingKind::Import {
            return None;
        }
        let mut declarations = bound.symbol(local).decls.iter();
        declarations.find_map(|&declaration| match declaration {
            Decl::ImportDefault(import) => Some((import, Some(known::default))),
            Decl::ImportNamespace(import) => Some((import, None)),
            Decl::ImportSpec(it) if !hir[it].type_only => {
                Some((hir[it].import, Some(hir[it].imported)))
            }
            _ => None,
        })
    }

    pub(super) fn find_loaded_site(&self, file: FileId, kind: ImportSiteKind) -> Option<usize> {
        let site = self.input.files.analysis(file).import_site_index(kind)?;
        (!matches!(self.answer(file, site), CodeAnswer::Erased)).then_some(site)
    }

    #[optimize(size)]
    fn collect_exports(&self, copy: &mut Copy) {
        let (files, file) = (self.input.files, copy.file);
        let (hir, bound) = (files.hir(file), files.bound(file));
        let imported = |kind: ImportSiteKind, name: Option<Atom>, id: SymbolId| {
            let site = self.find_loaded_site(file, kind)?;
            let is_value = hir.is_js() || may_name_value(files, Sym { file, id });
            is_value.then_some(Entry::Imported(Imported { site, name }))
        };
        let entry_of = |symbol: SymbolId, declaration: Decl| match declaration {
            Decl::ExportSpec(it) if hir[it].type_only || hir[hir[it].export].type_only => None,
            Decl::ExportSpec(it) if hir[hir[it].export].has_module_specifier => {
                let kind = ImportSiteKind::ExportFrom(hir[it].export);
                imported(kind, Some(hir[it].local), symbol)
            }
            Decl::ExportSpec(it) => {
                let Binding::Symbol(local) = bound.exported_binding(it) else {
                    return None;
                };
                match self.find_import(file, local) {
                    Some((import, name)) => imported(ImportSiteKind::Import(import), name, local),
                    None => bound
                        .has_runtime_value(local)
                        .then_some(Entry::Local(local)),
                }
            }
            Decl::ExportStarAs(it) => imported(ImportSiteKind::ExportStar(it), None, symbol),
            Decl::Var(_)
            | Decl::Fn(_)
            | Decl::Class(_)
            | Decl::Enum(_)
            | Decl::Module(_)
            | Decl::ImportEquals(_)
            | Decl::ExportExpr(_) => bound.exported_variable(declaration).map(Entry::Local),
            _ => None,
        };
        for &(name, symbol) in bound.table(bound.symbol(bound.file_symbol).exports) {
            // A type that conflicts with a value of the same name may hold the place in the table.
            let rejected = bound.redeclarations.iter().filter(|it| it.symbol == symbol);
            let declared = bound.symbol(symbol).decls.iter().copied();
            let mut declarations = declared.chain(rejected.map(|it| it.decl));
            if let Some(entry) = declarations.find_map(|it| entry_of(symbol, it)) {
                copy.exports.insert(name, entry);
            }
        }
        for &(container, statement) in bound.export_stars.iter() {
            let site = self.find_loaded_site(file, ImportSiteKind::ExportStar(statement));
            copy.stars
                .extend(site.filter(|_| container == bound.file_symbol));
        }
    }

    pub(super) fn resolve_import(&self, number: usize, imported: Imported) -> Value {
        self.resolve_entry(number, Entry::Imported(imported), &mut Vec::new())
    }

    fn resolve_entry(&self, number: usize, entry: Entry, asked: &mut Vec<(usize, Atom)>) -> Value {
        let Entry::Imported(Imported { site, name }) = entry else {
            return Value::Own(number, entry);
        };
        match (self.target(self.copies[number].file, site), name) {
            (None, _) => Value::Own(number, entry),
            (Some(target), None) => Value::Namespace(target),
            (Some(target), Some(name)) => self.resolve_export(target, name, asked),
        }
    }

    /// ResolveExport of the language.
    pub(super) fn resolve_export(
        &self,
        number: usize,
        name: Atom,
        asked: &mut Vec<(usize, Atom)>,
    ) -> Value {
        let copy = &self.copies[number];
        if copy.form != Form::Module {
            return Value::OfCommonJs(number, name);
        }
        let entry = copy.exports.get(&name);
        if (entry.is_none() && copy.stars.is_empty()) || asked.contains(&(number, name)) {
            return Value::Missing;
        }
        asked.push((number, name));
        if let Some(&entry) = entry {
            return self.resolve_entry(number, entry, asked);
        }
        let (mut found, mut otherwise) = (None, Value::Missing);
        for &site in copy.stars.iter().filter(|_| name != known::default) {
            let target = self.find_module_behind_star(number, site);
            match target.map(|target| self.resolve_export(target, name, asked)) {
                None | Some(Value::OfNamespace(..)) => otherwise = Value::OfNamespace(number, name),
                Some(Value::Missing) => {}
                Some(value) if found.is_none_or(|it| it == value) => found = Some(value),
                Some(_) => return Value::Ambiguous,
            }
        }
        found.unwrap_or(otherwise)
    }

    /// `None`: only the running program knows its names.
    pub(super) fn find_module_behind_star(&self, number: usize, site: usize) -> Option<usize> {
        let target = self.target(self.copies[number].file, site)?;
        (self.copies[target].form == Form::Module).then_some(target)
    }

    /// Whether it stays as it is once its module has been evaluated.
    pub(super) fn is_settled(&self, value: Value) -> bool {
        match value {
            Value::Own(number, Entry::Local(symbol)) => {
                let bound = self.input.files.bound(self.copies[number].file);
                let mut stores = bound.stores_to(symbol).iter();
                !bound.is_visible_to_eval(symbol)
                    && stores.all(|it| find_enclosing_code(bound, it.target) == Parent::File)
            }
            Value::Own(_, Entry::Imported(_)) | Value::OfNamespace(..) => false,
            Value::Namespace(_) | Value::OfCommonJs(..) | Value::Ambiguous | Value::Missing => true,
        }
    }
}
