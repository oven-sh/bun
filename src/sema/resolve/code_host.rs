use super::{
    CodeFailure, CodeImportForm, CodeImportKind, CodeRequest, CodeResolution, ComputedCodeRequest,
    ExternalKind, Host, ParseOptions, SiteResolution, TranspileSettings, find_file_plainly,
};
use crate::atom::Interner;
use crate::bind::Bound;
use crate::file_analysis::FileAnalysis;
use crate::fold::Decisions;
use crate::hir::{CallId, ExprId, File, ImportPhase};
use crate::hir_from_data::HostValue;
use crate::json::Json;
use crate::module_format::{DeclaredModuleType, ModuleFormat};
use crate::program::{HostLoader, HostModuleId};
use crate::resolve::{JsDocComments, join_unrooted, normalize_slashes, parent_directory};
use crate::session::Arena;
use std::any::Any;
use std::borrow::Cow;

pub type HostPayload = Box<dyn Any + Send + Sync>;

pub trait CodeHost: Host {
    fn parse_runtime_package_json(&self, arena: &Arena, text: &[u8]) -> Option<Json> {
        self.parse_package_json(arena, text)
    }

    fn parse_runtime_tsconfig(&self, _arena: &Arena, _text: &[u8]) -> Option<Json> {
        None
    }

    fn resolve_code(&self, _request: &CodeRequest<'_>) -> HostResolution {
        HostResolution::Unclaimed
    }

    /// An import that has attributes led to `path`.
    fn note_import_attributes(&self, _path: &[u8], _attributes: Vec<(Vec<u8>, Vec<u8>)>) {}

    /// `resolve_code()` is about to be asked each of `imports`, which the file `importer` has.
    fn prepare_to_resolve<'n>(
        &self,
        _importer: &'n [u8],
        _imports: &mut dyn Iterator<Item = (&'n [u8], CodeImportKind, CodeImportForm)>,
    ) {
    }

    fn find_code_file(&self, search: &FileSearch<'_>) -> FoundCode {
        find_file_plainly(self, search)
    }

    fn resolve_runtime_module(&self, _specifier: &[u8]) -> HostResolution {
        HostResolution::Unclaimed
    }

    fn is_name_for_transpiler_alone(&self, _specifier: &[u8]) -> bool {
        false
    }

    fn leaves_to_run_time(&self, _path: &[u8]) -> bool {
        false
    }

    /// As `leaves_to_run_time()`, for a file that an `import()` names with this `type`.
    fn leaves_type_to_run_time(&self, _type_attribute: &[u8]) -> bool {
        false
    }

    /// True if `entry`, from the "sideEffects" list of the manifest in `directory`, names `path`.
    fn names_file_with_side_effects(&self, directory: &[u8], entry: &[u8], path: &[u8]) -> bool {
        join_unrooted(directory, &normalize_slashes(entry)) == path
    }

    fn leaves_packages_outside(&self) -> bool {
        false
    }

    fn note_guesses_left_out(&self, _file_whose_loader_decides_its_kind: Option<&[u8]>) {}

    /// Whether `note_unreached_file()` does anything.
    fn notes_unreached_files(&self) -> bool {
        false
    }

    /// The load has read the file, but nothing in the program loads it in the end: a constant of another file rules its import out.
    /// `asked_for_by` are the files that had the import.
    fn note_unreached_file(
        &self,
        _path: &[u8],
        _payload: Option<&HostPayload>,
        _loads: &mut dyn Iterator<Item = &[u8]>,
        _asked_for_by: &mut dyn Iterator<Item = &[u8]>,
    ) {
    }

    /// If it `notes_unreached_files()`: `user` was analyzed with a value that `source` exports, or exports again.
    fn note_value_source(&self, _user: &[u8], _source: &[u8]) {}

    /// True if the file, which has no known extension, parses as code.
    fn is_code(&self, _path: &[u8]) -> bool {
        true
    }

    fn is_data_file(
        &self,
        _path: &[u8],
        _kind: CodeImportKind,
        _type_attribute: Option<&[u8]>,
    ) -> bool {
        false
    }

    fn note_file_left_out(
        &self,
        _request: &ComputedCodeRequest<'_>,
        _path: &[u8],
        _needs_extension: bool,
    ) {
    }

    /// A file, of data or of code, is brought by the type that the load writes, and its path names no folder.
    fn note_typed_file(&self, _request: &ComputedCodeRequest<'_>, _path: &[u8]) {}

    fn stands_for_text_that_cannot_be_read(&self, _payload: &HostPayload) -> bool {
        false
    }

    fn kind_of_file_missing_at_build(&self) -> Option<ExternalKind> {
        None
    }

    fn create_module_from_data_url(&self, _url: &[u8]) -> Option<Vec<u8>> {
        None
    }

    /// The module that a plain import loads in the place of an import with a phase.
    fn create_module_of_phase(&self, _request: &PhaseRequest<'_>) -> Option<Vec<u8>> {
        None
    }

    fn create_file_of_database(&self, _specifier: &[u8]) -> Option<Vec<u8>> {
        None
    }

    fn holds_modules_with_queries(&self) -> bool {
        false
    }

    fn has_loader_at_run_time(&self) -> bool {
        false
    }

    fn types_asked_where_options_are_unread(&self, _path: &[u8]) -> &'static [&'static [u8]] {
        &[]
    }

    fn add_module_with_query(
        &self,
        _path: &[u8],
        _query: &[u8],
        _kind: CodeImportKind,
    ) -> Option<Vec<u8>> {
        None
    }

    fn file_of_module<'p>(&'p self, path: &'p [u8]) -> &'p [u8] {
        path
    }

    fn directory_of<'p>(&self, path: &'p [u8]) -> Cow<'p, [u8]> {
        Cow::Borrowed(parent_directory(path))
    }

    /// Where the imports of the module resolve from, if a plugin names a directory. `import.meta` stays at `directory_of`.
    fn resolve_dir_of(&self, _path: &[u8]) -> Option<Vec<u8>> {
        None
    }

    fn is_given_in_memory(&self, _path: &[u8]) -> bool {
        false
    }

    fn directory_of_dynamic_imports<'p>(&self, path: &'p [u8]) -> Cow<'p, [u8]> {
        self.directory_of(path)
    }

    fn find_runtime_modules(&self, _prefix: &[u8], _suffix: &[u8]) -> Vec<HostResolution> {
        Vec::new()
    }

    fn compiler_declarations(&self) -> Vec<Vec<u8>> {
        Vec::new()
    }

    fn declarations_beside_bun_types(&self, _are_installed: bool) -> Vec<Vec<u8>> {
        Vec::new()
    }

    fn declarations_in_place_of_bun_types(&self) -> Option<Vec<u8>> {
        None
    }

    fn type_root_in_place_of_bun_types(&self) -> Option<Vec<u8>> {
        None
    }

    fn errors_with_bun_types(&self) -> Option<&[(Vec<u8>, u32)]> {
        None
    }

    fn loader_of(&self, _request: &LoaderRequest<'_>) -> HostLoader {
        HostLoader::default()
    }

    fn loads_as_code(&self, _path: &[u8], _loader: HostLoader) -> bool {
        true
    }

    /// `add_re_export_import_record` of the parser.
    fn is_ignored_by_re_export(&self, _type_attribute: &[u8], _specifier: &[u8]) -> bool {
        false
    }

    fn is_implied_by_extension(&self, _path: &[u8], _loader: HostLoader) -> bool {
        false
    }

    fn read_code(&self, path: &[u8]) -> CodeRead {
        CodeRead::Text(self.read_source(path))
    }

    /// What is parsed for `text`, which was read from `path`, where that is loaded with `loader`.
    fn run_before_parse(
        &self,
        _path: &[u8],
        _loader: HostLoader,
        text: Cow<'static, [u8]>,
    ) -> Cow<'static, [u8]> {
        text
    }

    fn is_read_by_plugin(&self, _path: &[u8]) -> bool {
        false
    }

    fn finish_deferred_reads(&self) -> Vec<(Vec<u8>, Cow<'static, [u8]>)> {
        Vec::new()
    }

    fn can_read_in_background(&self, _path: &[u8], _loader: HostLoader) -> bool {
        false
    }

    fn start_background_reads(&self, _paths: &[&[u8]]) -> bool {
        false
    }

    fn reads_in_background_after_load(&self) -> bool {
        false
    }

    fn read_in_background(&self, _path: &[u8]) {}

    fn is_plugin_source(&self, _path: &[u8]) -> bool {
        false
    }

    /// `is_plugin_source`, or a file whose text a native plugin answered, which stays a file in all else.
    fn has_text_from_plugin(&self, path: &[u8]) -> bool {
        self.is_plugin_source(path)
    }

    fn loader_of_code_in_place_of_typed_file(&self, _path: &[u8]) -> Option<HostLoader> {
        None
    }

    /// A file that has run may be read from disk and run again. The host knows once every file is finished.
    fn may_load_files_again(&self) -> bool {
        false
    }

    /// The loader under which the file is an ES module beside the CommonJS file at its path.
    fn loader_of_module_form(&self, _path: &[u8]) -> Option<HostLoader> {
        None
    }

    fn is_library_file(&self, _path: &[u8]) -> bool {
        false
    }

    fn may_any_file_become_main_module(&self) -> bool {
        false
    }

    fn may_start_workers(&self) -> bool {
        false
    }

    fn is_seen_only_by_name(&self, _path: &[u8]) -> bool {
        false
    }

    fn object_prototype_takes_names(&self) -> bool {
        false
    }

    fn hoists_top_level_variables(&self, _path: &[u8]) -> bool {
        false
    }

    fn is_evaluated_text(&self, _path: &[u8]) -> bool {
        false
    }

    fn parse_code<'s>(
        &self,
        arena: &'s Arena,
        request: &CodeParseRequest<'_>,
        text: &[u8],
        atoms: &Interner<'s>,
    ) -> ParsedCode<'s> {
        let options = ParseOptions {
            keeps_comments: true,
            ..request.options
        };
        ParsedCode {
            hir: self.parse(arena, request.path, text, atoms, options),
            host_values: &[],
            payload: None,
        }
    }

    fn run_macros<'s>(
        &self,
        _arena: &'s Arena,
        _atoms: &Interner<'s>,
        _request: &MacroRequest<'_, 's>,
        _payload: &mut Option<HostPayload>,
    ) -> &'s [(ExprId, HostValue<'s>)] {
        &[]
    }

    fn transform_tree_before_binding<'s>(
        &self,
        _arena: &'s Arena,
        _atoms: &Interner<'s>,
        _request: &mut EarlyTransformRequest<'_, 's>,
        _payload: &mut Option<HostPayload>,
    ) -> bool {
        false
    }

    fn transform_tree<'s>(
        &self,
        _arena: &'s Arena,
        _atoms: &Interner<'s>,
        _request: &mut TransformRequest<'_, 's>,
        _payload: &mut Option<HostPayload>,
    ) -> TreeChange {
        TreeChange::Unchanged
    }

    fn find_settled_evals<'s>(
        &self,
        _hir: &File<'s>,
        _bound: &Bound<'s>,
        _atoms: &Interner<'s>,
    ) -> Vec<CallId> {
        Vec::new()
    }

    /// Writes the values of `--define` that do not start at a global into a tree. Asked until nothing changes.
    fn write_defined_paths<'s>(
        &self,
        _arena: &'s Arena,
        _atoms: &Interner<'s>,
        _request: &mut TransformRequest<'_, 's>,
        _defined_this: &[ExprId],
    ) -> TreeChange {
        TreeChange::Unchanged
    }

    /// Makes constants of the variables of the top of a file that are assigned where they are declared alone.
    fn declare_constants<'s>(
        &self,
        _hir: &mut File<'s>,
        _bound: &Bound<'s>,
        _payload: &mut Option<HostPayload>,
    ) -> TreeChange {
        TreeChange::Unchanged
    }

    /// Makes exports of the names that an ES module stores on `exports`.
    fn export_stored_names<'s>(
        &self,
        _arena: &'s Arena,
        _atoms: &Interner<'s>,
        _hir: &mut File<'s>,
        _bound: &Bound<'s>,
        _decisions: &Decisions<'s>,
        _payload: &mut Option<HostPayload>,
    ) -> TreeChange {
        TreeChange::Unchanged
    }

    /// Writes the copies of factories into a tree. See `hir::CopiedFactory`.
    fn copy_factories<'s>(
        &self,
        _arena: &'s Arena,
        _atoms: &Interner<'s>,
        _hir: &mut File<'s>,
        _bound: &Bound<'s>,
        _decisions: &Decisions<'s>,
        _payload: &mut Option<HostPayload>,
    ) -> TreeChange {
        TreeChange::Unchanged
    }

    fn finish_file(
        &self,
        _request: &FinishedFile<'_, '_>,
        _payload: &mut Option<HostPayload>,
    ) -> Vec<HostResolution> {
        Vec::new()
    }

    fn follows_imports_on_request(&self) -> bool {
        false
    }

    fn choose_imports_to_follow(&self, _files: &[ParsedFile<'_, '_>]) -> Vec<(u32, Vec<u8>)> {
        Vec::new()
    }
}

const _: fn(&dyn CodeHost) -> &dyn Host = |host| host;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct EnclosingPackage<'a> {
    pub directory: &'a [u8],
    pub name: &'a [u8],
    pub version: &'a [u8],
}

impl EnclosingPackage<'_> {
    #[cfg(test)]
    pub fn relative_path<'p>(&self, path: &'p [u8]) -> &'p [u8] {
        let relative = path.strip_prefix(self.directory).unwrap_or(path);
        relative.strip_prefix(b"/").unwrap_or(relative)
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum DeclaredSideEffects<'a> {
    Unspecified,
    None,
    Listed {
        directory: &'a [u8],
        entries: &'a [&'a [u8]],
    },
}

#[derive(Debug)]
pub enum CodeRead {
    Text(Cow<'static, [u8]>),
    Deferred,
}

#[derive(Copy, Clone, Debug)]
pub struct FileSearch<'a> {
    pub directory: &'a [u8],
    pub specifier: &'a [u8],
    pub kind: CodeImportKind,
    pub prefers_module_field: bool,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum FoundCode {
    File {
        path: Vec<u8>,
        required: Option<Vec<u8>>,
        links_followed: bool,
        has_side_effects: bool,
    },
    External(Vec<u8>),
    NotFound(CodeFailure),
}

impl FoundCode {
    pub fn not_found() -> FoundCode {
        FoundCode::NotFound(CodeFailure::ModuleNotFound)
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum HostResolution {
    Unclaimed,
    Path(Vec<u8>),
    ModuleSource {
        module: HostModuleId,
        path: Vec<u8>,
    },
    Module(HostModuleId),
    External {
        specifier: Vec<u8>,
        kind: ExternalKind,
    },
    Erased,
}

#[derive(Copy, Clone)]
pub struct LoaderRequest<'a> {
    pub path: &'a [u8],
    pub kind: CodeImportKind,
    pub is_linked_by_bundler: bool,
    pub type_attribute: Option<&'a [u8]>,
    pub embed_attribute: Option<&'a [u8]>,
    pub settings: &'a TranspileSettings,
    pub declared_module_type: DeclaredModuleType,
}

#[derive(Copy, Clone)]
pub struct CodeParseRequest<'a> {
    pub path: &'a [u8],
    pub loader: HostLoader,
    pub options: ParseOptions,
    pub jsdoc: JsDocComments,
    pub settings: &'a TranspileSettings,
    pub declared_module_type: DeclaredModuleType,
}

pub struct ParsedCode<'s> {
    pub hir: File<'s>,
    pub host_values: &'s [(ExprId, HostValue<'s>)],
    pub payload: Option<HostPayload>,
}

pub struct MacroRequest<'a, 's> {
    pub importer: &'a [u8],
    pub hir: &'a File<'s>,
    pub bound: &'a Bound<'s>,
    pub analysis: &'a FileAnalysis<'s>,
    pub resolve: &'a dyn Fn(&[u8]) -> Option<Vec<u8>>,
}

pub struct EarlyTransformRequest<'a, 's> {
    pub path: &'a [u8],
    pub hir: &'a mut File<'s>,
    pub module_format: ModuleFormat,
    pub takes_import_statements: bool,
    pub settings: &'a TranspileSettings,
    pub import_meta_main: Option<bool>,
}

pub struct TransformRequest<'a, 's> {
    pub path: &'a [u8],
    pub hir: &'a mut File<'s>,
    pub bound: &'a Bound<'s>,
    pub analysis: &'a FileAnalysis<'s>,
    pub settings: &'a TranspileSettings,
    pub import_meta_main: Option<bool>,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum TreeChange {
    Unchanged,
    Changed,
    ChangedAndUnfinished,
}

pub struct FinishedFile<'a, 's> {
    pub path: &'a [u8],
    pub loader: HostLoader,
    pub hir: &'a File<'s>,
    pub bound: &'a Bound<'s>,
    pub analysis: &'a FileAnalysis<'s>,
    pub atoms: &'a Interner<'s>,
    pub resolutions: &'a [SiteResolution<'a>],
}

pub struct PhaseRequest<'a> {
    pub phase: ImportPhase,
    pub importer: &'a [u8],
    pub specifier: &'a [u8],
    pub target: CodeResolution<'a>,
    pub type_attribute: Option<&'a [u8]>,
    pub embed_attribute: Option<&'a [u8]>,
}

pub struct ParsedFile<'a, 's> {
    pub file: FinishedFile<'a, 's>,
    pub payload: Option<&'a HostPayload>,
    pub version: u32,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg_attr(miri, ignore)]
    fn relative_path_starts_below_package_directory() {
        let package = EnclosingPackage {
            directory: b"/app/node_modules/dep",
            name: b"dep",
            version: b"1.0.0",
        };
        let path = b"/app/node_modules/dep/lib/index.js";
        assert_eq!(package.relative_path(path), b"lib/index.js");
    }

    #[test]
    fn relative_path_below_root_directory() {
        let package = EnclosingPackage {
            directory: b"/",
            name: b"root",
            version: b"1.0.0",
        };
        assert_eq!(package.relative_path(b"/index.js"), b"index.js");
    }
}
