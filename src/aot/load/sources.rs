mod freeze;
#[cfg(test)]
mod tests;

use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use bun_ast::{Loader, Location};
use bun_builtin_sources::{Manifest, VIRTUAL_ROOT};
use bun_core::strings;
use bun_paths::is_absolute;
use bun_sema::atom::{Atom, known};
use bun_sema::fold::{Constant, Decision};
use bun_sema::hir::{CallId, ExprId, ExprKind, File, PropKey, UnOp};
use bun_sema::program::{CodeAnswer, CodeView, ComputedTargets, FileId, Files};
use bun_sema::resolve::HostPayload;
use rustc_hash::FxHashSet;

pub(crate) use self::freeze::{
    FreezeInput, FrozenSources, check_unique_paths_across_projects, count_levels_above_root,
    freeze_sources,
};
use crate::builtins::id::BuiltinId;
use crate::builtins::{Resolved, ResolvedBuiltins, RuntimeFunction, RuntimeModule, table};
use crate::diagnostics::{FileDiagnostic, LoadMessages};
use crate::load::contents::FileContents;
use crate::load::contents::load_names::NamedModule;
use crate::load::module_paths::compute_display_path;
#[cfg(test)]
use crate::load::project::ProjectId;
use crate::lower;
use crate::module_keys::{is_code, is_name_of_text, loader_by_name};
use crate::test_runs::FileOfRun;

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum SourceKind {
    Program,
    Data,
    RuntimeModule(RuntimeModule),
    RuntimeFunctions,
    TypesOnly,
}

impl SourceKind {
    pub fn lowering_kind(self) -> Option<lower::SourceKind> {
        match self {
            SourceKind::Program | SourceKind::Data => Some(lower::SourceKind::Program),
            SourceKind::RuntimeModule(module) => Some(lower::SourceKind::RuntimeModule(module)),
            SourceKind::RuntimeFunctions => Some(lower::SourceKind::RuntimeFunctions),
            SourceKind::TypesOnly => None,
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum EntryPointKind {
    Main,
    Additional,
    LoadedByTestRunner,
    HostLoadedModule,
    ImportedModule,
    Library,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct EntryPoint {
    pub file: FileId,
    pub kind: EntryPointKind,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct ModulePaths<'a> {
    pub public_path: &'a [u8],
    pub display_path: &'a [u8],
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) struct PluginModuleName {
    pub namespace: Box<[u8]>,
    pub path: Box<[u8]>,
}

pub(crate) struct FileWithQuery {
    pub file: Box<[u8]>,
    pub query: Box<[u8]>,
}

pub(crate) const JSON_PARSE_ERROR_FOR_BLANK_TEXT: &[u8] = b"JSON Parse error: Unexpected EOF";

pub(crate) struct ParsedSource {
    pub kind: SourceKind,
    pub loader: Loader,
    pub plugin_module: Option<PluginModuleName>,
    pub file_with_query: Option<FileWithQuery>,
    pub web_assembly: Option<Vec<u8>>,
    pub has_compiled_components: bool,
    pub depends_on_more_than_source: bool,
    pub parse_failure: Option<Vec<u8>>,
    pub refused_at: Option<(Loader, Location)>,
    pub said_where_type_is_written: Option<LoadMessages>,
    pub is_language_assumed: bool,
    pub builtins: ResolvedBuiltins,
    pub library_modules_named_in_text_left_to_run_time: Vec<RuntimeModule>,
    pub manual_mocks: Vec<Vec<u8>>,
    pub contents: FileContents,
    pub of_run: FileOfRun,
    pub byte_count: usize,
    pub diagnostics: Vec<FileDiagnostic>,
}

impl ParsedSource {
    pub(crate) fn new(kind: SourceKind, loader: Loader) -> ParsedSource {
        ParsedSource {
            kind,
            loader,
            plugin_module: None,
            file_with_query: None,
            web_assembly: None,
            has_compiled_components: false,
            depends_on_more_than_source: false,
            parse_failure: None,
            refused_at: None,
            said_where_type_is_written: None,
            is_language_assumed: false,
            builtins: ResolvedBuiltins::default(),
            library_modules_named_in_text_left_to_run_time: Vec::new(),
            manual_mocks: Vec::new(),
            contents: FileContents::default(),
            of_run: FileOfRun::default(),
            byte_count: 0,
            diagnostics: Vec::new(),
        }
    }

    pub(crate) fn named_modules(&self) -> &[NamedModule] {
        self.contents.names.all_modules()
    }
}

pub(crate) fn parsed_source<'s>(files: &Files<'s>, file: FileId) -> Option<&'s ParsedSource> {
    files.host_payload(file)?.downcast_ref::<ParsedSource>()
}

/// `f.constructor(text)` evaluates too, where a file names an evaluator only to test it.
pub(crate) fn may_evaluate_text(files: &Files<'_>) -> bool {
    let sources = || {
        let compiled = files.compiled_files().iter();
        compiled.filter_map(|&file| Some((file, parsed_source(files, file)?)))
    };
    sources().any(|(_, source)| source.builtins.evaluator_comes_out())
        || (sources().any(|(_, source)| source.builtins.mentions_evaluator())
            && sources()
                .any(|(file, source)| source.builtins.may_call_unnamed_evaluator(files.hir(file))))
}

/// Evaluated text comes by the object of a module as `process.mainModule` or `createRequire(path).main`.
pub(crate) fn evaluated_text_may_reach_main_module(files: &Files<'_>) -> bool {
    let names_it = |text: Atom| {
        let text = files.atoms.bytes(text);
        strings::contains(text, b"mainModule") || strings::contains(text, b"createRequire")
    };
    may_evaluate_text(files)
        && files.compiled_files().iter().any(|&file| {
            let hir = files.hir(file);
            let is_written = hir.exprs.iter().any(|expression| match expression.kind {
                ExprKind::Dot { name: text, .. }
                | ExprKind::String(text)
                | ExprKind::JsxText(text) => names_it(text),
                _ => false,
            });
            let parts = || hir.template_parts.iter();
            let is_key = |key: PropKey| matches!(key, PropKey::Name(name) if names_it(name));
            is_written
                || hir.props.iter().any(|property| is_key(property.key))
                || hir.pat_props.iter().any(|property| is_key(property.key))
                || parts().any(|part| part.cooked.is_some_and(names_it))
                || files.compiled(file).is_some_and(|compiled| {
                    let decisions = &compiled.analysis.decisions;
                    let decided = decisions.decided().iter();
                    decided
                        .filter_map(|decided| match decided.1 {
                            Decision::Constant(Constant::String(text)) => Some(text),
                            _ => None,
                        })
                        .chain(decisions.folded_texts())
                        .any(names_it)
                })
        })
}

fn is_name_of_evaluator(name: Atom) -> bool {
    matches!(name, known::eval | known::Function)
}

fn writes_evaluator(hir: &File<'_>, source: &ParsedSource) -> bool {
    let is_global_object = |expression: ExprId| {
        let found = source
            .builtins
            .of_expr(hir.skip_type_assertions(expression));
        matches!(found, Some(Resolved::Builtin(path)) if table::has_flag(path.id, table::BuiltinFlags::IS_GLOBAL_OBJECT))
    };
    let is_key_of_evaluator = |key: ExprId| {
        let key = hir.skip_type_assertions(key);
        matches!(hir[key].kind, ExprKind::String(name) if is_name_of_evaluator(name))
    };
    let has_key_of_evaluator = |object: ExprId| {
        let ExprKind::Object(properties) = hir[hir.skip_type_assertions(object)].kind else {
            return false;
        };
        properties.iter().any(|property| {
            matches!(hir[property].key, PropKey::Name(name) if is_name_of_evaluator(name))
        })
    };
    let is_write = |call: CallId| {
        let mut operands = hir.ids(hir[call].args);
        let callee = hir.skip_type_assertions(hir[call].callee);
        operands.next().is_some_and(is_global_object)
            && match source.builtins.builtin_of_expression(callee) {
                Some(BuiltinId::ReflectSet) => operands.next().is_some_and(is_key_of_evaluator),
                Some(BuiltinId::ObjectAssign) => operands.any(has_key_of_evaluator),
                _ => false,
            }
    };
    hir.exprs.iter().any(|expression| {
        let target = match expression.kind {
            ExprKind::Assign { target, .. } => target,
            ExprKind::Unary {
                op: UnOp::Delete,
                operand,
            } => operand,
            ExprKind::Call(call) => return is_write(call),
            _ => return false,
        };
        match hir[hir.skip_type_assertions(target)].kind {
            ExprKind::Ident(name) => is_name_of_evaluator(name),
            ExprKind::Dot { obj, name, .. } => is_name_of_evaluator(name) && is_global_object(obj),
            ExprKind::Index { obj, index, .. } => {
                is_key_of_evaluator(index) && is_global_object(obj)
            }
            _ => false,
        }
    })
}

pub(crate) fn may_replace_evaluators(files: &Files<'_>, can_load_code_at_run_time: bool) -> bool {
    let compiled = || files.compiled_files().iter().copied();
    compiled().any(|file| !files.hir(file).replaced_evaluations.is_empty())
        && (can_load_code_at_run_time
            || may_evaluate_text(files)
            || compiled().any(|file| {
                parsed_source(files, file)
                    .is_some_and(|source| writes_evaluator(files.hir(file), source))
            }))
}

pub(crate) fn parsed_source_in<'f>(
    files: &'f dyn CodeView<'_>,
    file: FileId,
) -> Option<&'f ParsedSource> {
    files.host_payload(file)?.downcast_ref::<ParsedSource>()
}

pub(crate) fn parsed_source_mut(payload: &mut Option<HostPayload>) -> &mut ParsedSource {
    let payload = payload
        .as_mut()
        .expect("parse_code gives every tree a payload");
    let source = payload.downcast_mut::<ParsedSource>();
    source.expect("the payload of a tree is a ParsedSource")
}

pub(crate) fn find_runtime_function(
    manifest: &Manifest,
    path: &[u8],
    export_name: &[u8],
) -> Option<RuntimeFunction> {
    let id = manifest.builtin_function_id(path, export_name);
    id.map(RuntimeFunction)
        .or_else(|| find_compiler_function(path, export_name))
}

fn find_compiler_function(path: &[u8], export_name: &[u8]) -> Option<RuntimeFunction> {
    let archive_name = path.strip_prefix(VIRTUAL_ROOT)?;
    let file = archive_name.strip_suffix(b".ts")?;
    let mut functions = table::runtime_functions().iter();
    let found = functions
        .find(|data| data.file.as_bytes() == file && data.export_name.as_bytes() == export_name)?;
    Some(found.function)
}

#[derive(Clone)]
struct SourceEntry {
    kind: SourceKind,
    loader: Loader,
    byte_count: u64,
    depends_on_more_than_source: bool,
    is_second_form: bool,
    public_path: Box<[u8]>,
    display_path: OnceLock<Box<[u8]>>,
    diagnostic_path: Box<[u8]>,
}

#[derive(Clone)]
pub struct Sources {
    #[cfg(test)]
    project: ProjectId,
    entries: Vec<SourceEntry>,
    project_root: Box<[u8]>,
    root_of_executable: Option<Box<[u8]>>,
    levels_above_root: usize,
    entry_points: Vec<EntryPoint>,
    runtime_module_files: Vec<(RuntimeModule, FileId)>,
    modules_named_at_run_time: Vec<RuntimeModule>,
    web_assembly_files: Vec<FileId>,
    entry_points_found_by_computed_names: Vec<FileId>,
    found_entry_point_count: usize,
    manifest: &'static Manifest,
    /// `--obfuscate`: the program sees the paths that its files have in the executable, and no path of the machine that built it.
    hides_source_paths: bool,
    /// Sorted. With hidden paths: the files outside the root that are neither modules nor embedded.
    files_left_on_disk: Vec<FileId>,
    replaces_promise: OnceLock<bool>,
    holds_source_paths: Arc<AtomicBool>,
}

impl Sources {
    #[cfg(test)]
    pub fn project(&self) -> ProjectId {
        self.project
    }

    /// A file of the program gives the global `Promise` another value.
    pub(crate) fn replaces_promise(&self, files: &Files<'_>) -> bool {
        let is_replaced_by = |&file: &FileId| {
            parsed_source(files, file).is_some_and(|it| it.builtins.replaces_promise())
        };
        let is_replaced = || files.compiled_files().iter().any(is_replaced_by);
        *self.replaces_promise.get_or_init(is_replaced)
    }

    pub fn kind(&self, file: FileId) -> SourceKind {
        self.entries[file.idx()].kind
    }

    pub fn depends_on_more_than_source(&self, file: FileId) -> bool {
        self.entries[file.idx()].depends_on_more_than_source
    }

    pub fn is_second_form(&self, file: FileId) -> bool {
        self.entries[file.idx()].is_second_form
    }

    pub fn is_data(&self, file: FileId) -> bool {
        self.kind(file) == SourceKind::Data
    }

    pub fn loader(&self, file: FileId) -> Loader {
        self.entries[file.idx()].loader
    }

    pub fn byte_count(&self, file: FileId) -> u64 {
        self.entries[file.idx()].byte_count
    }

    pub fn module_paths(&self, file: FileId) -> ModulePaths<'_> {
        let entry = &self.entries[file.idx()];
        let compute = || compute_display_path(&self.project_root, &entry.diagnostic_path);
        ModulePaths {
            public_path: &entry.public_path,
            display_path: entry.display_path.get_or_init(compute),
        }
    }

    pub fn public_path(&self, file: FileId) -> &[u8] {
        &self.entries[file.idx()].public_path
    }

    /// In an executable this is relative to the folder of the build and never an absolute path of the build machine.
    pub fn path_in_stack_traces(&self, file: FileId) -> Cow<'_, [u8]> {
        let ModulePaths {
            public_path,
            display_path,
        } = self.module_paths(file);
        let path_on_disk = self.diagnostic_path(file);
        match self.root_of_executable() {
            None if is_absolute(path_on_disk) => {
                bun_paths::to_native(path_on_disk).into_owned().into()
            }
            // Windows: on another drive.
            Some(_) if is_absolute(display_path) => public_path.into(),
            None | Some(_) => display_path.into(),
        }
    }

    pub fn root_of_executable(&self) -> Option<&[u8]> {
        self.root_of_executable.as_deref()
    }

    pub fn levels_above_root(&self) -> usize {
        self.levels_above_root
    }

    pub fn diagnostic_path(&self, file: FileId) -> &[u8] {
        &self.entries[file.idx()].diagnostic_path
    }

    pub fn is_in_coverage_report(&self, file: FileId) -> bool {
        let path = self.diagnostic_path(file);
        self.kind(file) == SourceKind::Program
            && !bun_core::strings::contains(path, b"/node_modules/")
            && !bun_core::strings::contains(path, b"\\node_modules\\")
    }

    fn find_source_path(&self, file: FileId) -> Option<Vec<u8>> {
        let entry = &self.entries[file.idx()];
        if self.hides_source_paths || is_name_of_text(&entry.diagnostic_path) {
            return None;
        }
        let path = bun_paths::to_native(&entry.diagnostic_path).into_owned();
        (*path != *entry.public_path).then_some(path)
    }

    pub fn has_source_path(&self, file: FileId) -> bool {
        self.find_source_path(file).is_some()
    }

    pub fn source_path(&self, file: FileId) -> Option<Vec<u8>> {
        let path = self.find_source_path(file)?;
        self.holds_source_paths.store(true, Ordering::Relaxed);
        Some(path)
    }

    pub(crate) fn find_files_left_on_disk(
        &mut self,
        files: &Files<'_>,
        may_be_embedded: &dyn Fn(&[u8]) -> bool,
    ) {
        let (true, Some(root)) = (self.hides_source_paths, &self.root_of_executable) else {
            return;
        };
        let path_of = |file: FileId| files.module(file).path.text;
        // Their `__filename` is their path in the executable. Data is loaded by either path, and `fs` reads it by the one on the disk alone.
        let mut loaded_as_code = FxHashSet::default();
        for compiled in (files.compiled_files().iter()).filter_map(|&file| files.compiled(file)) {
            let sites = (compiled.analysis.import_sites.iter()).zip(compiled.code_answers);
            for (_, answer) in sites.filter(|(site, _)| site.kind.loads_module()) {
                let loaded = match answer {
                    CodeAnswer::File(file) => core::slice::from_ref(file),
                    CodeAnswer::Computed(ComputedTargets::Modules { files, .. }) => files,
                    _ => continue,
                };
                let code = (loaded.iter()).filter(|&&file| self.kind(file) == SourceKind::Program);
                loaded_as_code.extend(code.map(|&file| path_of(file)));
            }
        }
        let entries = (0..).map(FileId).zip(self.entries.iter());
        let left = entries.filter(|&(file, entry)| {
            let loader = loader_by_name(&entry.diagnostic_path);
            let has_ending = !bun_paths::extension(&entry.diagnostic_path).is_empty();
            let is_module = has_ending && (is_code(loader) || loader == Loader::Json);
            !is_module
                && !loaded_as_code.contains(path_of(file))
                && !bun_paths::to_portable(&entry.public_path).starts_with(root)
                && !may_be_embedded(&entry.diagnostic_path)
                && !self.entry_points.iter().any(|it| it.file == file)
        });
        self.files_left_on_disk = left.map(|(file, _)| file).collect();
    }

    pub fn is_path_of_file_left_on_disk(&self, name: &[u8], file: FileId) -> bool {
        self.files_left_on_disk.binary_search(&file).is_ok()
            && bun_paths::portable::is_absolute(name)
            && bun_paths::basename(name) == bun_paths::basename(self.diagnostic_path(file))
    }

    pub fn note_source_paths_at_run_time(&self) {
        self.holds_source_paths
            .store(!self.hides_source_paths, Ordering::Relaxed);
    }

    pub fn holds_source_paths(&self) -> bool {
        self.holds_source_paths.load(Ordering::Relaxed)
    }

    pub fn entry_points(&self) -> &[EntryPoint] {
        &self.entry_points
    }

    /// They are the last ones of `Files::entry_points`.
    pub fn found_entry_point_count(&self) -> usize {
        self.found_entry_point_count
    }

    pub fn is_entry_point_found_by_computed_name(&self, file: FileId) -> bool {
        self.entry_points_found_by_computed_names.contains(&file)
    }

    pub fn runtime_module_file(&self, module: RuntimeModule) -> Option<FileId> {
        let files = &self.runtime_module_files;
        let index = files
            .binary_search_by_key(&module.registry_id(), |entry| entry.0.registry_id())
            .ok()?;
        Some(files[index].1)
    }

    pub fn runtime_module_files(&self) -> &[(RuntimeModule, FileId)] {
        &self.runtime_module_files
    }

    pub fn modules_named_at_run_time(&self) -> &[RuntimeModule] {
        &self.modules_named_at_run_time
    }

    pub fn runtime_function(&self, file: FileId, export_name: &[u8]) -> Option<RuntimeFunction> {
        let entry = &self.entries[file.idx()];
        match entry.kind {
            SourceKind::RuntimeFunctions => {
                find_runtime_function(self.manifest, &entry.public_path, export_name)
            }
            _ => None,
        }
    }

    pub fn web_assembly_files(&self) -> &[FileId] {
        &self.web_assembly_files
    }
}
