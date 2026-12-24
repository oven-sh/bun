use super::code_barrels::summarize_requests;
use super::code_imports::resolve_code_imports;
use super::code_load::{Analyzed, CodeTarget, LoadKey, LoadedCode, ParsedCodeFile};
use super::*;
use crate::bind::{BindOptions, RuntimeBindOptions};
use crate::file_analysis::{
    AnalyzedAgain, AnalyzedAgainFrom, FileAnalysis, FileInputs, TreeChanges, analyze_file,
    analyze_file_again, analyze_file_with_changes,
};
use crate::fold::{Constant, Decisions, FoldInputs, StoredByMocks};
use crate::hir_from_data::HostValue;
use crate::import_sites::{AutomaticJsx, JsxMode, find_exported_requires};
use crate::module_format::{DeclaredModuleType, ModuleFormat, find_format_by_syntax};
use crate::resolve::{
    CodeImportForm, CodeImportKind, CodeParseRequest, CodeRequest, CodeResolution,
    EarlyTransformRequest, HostPayload, HostResolution, JsDocComments, JsxRuntime, JsxSettings,
    MacroRequest, ParsedCode, TransformRequest, TranspileSettings, TreeChange, basename,
};
use std::cmp::Ordering;

struct AcceptedTree<'s, 'r> {
    hir: hir::File<'s>,
    text: Cow<'static, [u8]>,
    host_values: &'s [(ExprId, HostValue<'s>)],
    payload: Option<HostPayload>,
    request: CodeParseRequest<'r>,
}

impl<'s> AcceptedTree<'s, '_> {
    fn replace_after_stack_overflow(
        &mut self,
        context: &CodeLoadContext<'_, 's, '_>,
        arena: &'s Arena,
    ) {
        let &CodeLoadContext {
            host, ref atoms, ..
        } = context;
        self.hir = hir::File {
            text: std::mem::take(&mut self.hir.text),
            source_len: self.hir.source_len,
            has_module_syntax: self.hir.has_module_syntax,
            has_errors: true,
            has_parse_diagnostics: true,
            ran_out_of_stack: true,
            ..host.parse_code(arena, &self.request, b"", atoms).hir
        };
    }
}

#[derive(Copy, Clone, Default)]
pub(super) struct LoadInputs<'a, 's> {
    pub(super) stored_by_mocks: StoredByMocks<'s>,
    pub(super) is_only_imported: bool,
    pub(super) imported_requires: &'a [ImportedRequire],
    pub(super) imported_constants: &'a [ImportedConstant],
    pub(super) texts_of_data_files: &'a [TextOfDataFile],
    pub(super) imported_file_changers: &'a [ImportedFileChanger],
    pub(super) texts_of_other_files: &'a [TextOfOtherFile],
    pub(super) exports_that_others_touch: &'a [Atom],
}

pub(super) fn load_code_file<'s, 'r>(
    context: &CodeLoadContext<'_, 's, 'r>,
    arena: &'s Arena,
    target: CodeTarget<'r>,
    text: Cow<'static, [u8]>,
    inputs: &LoadInputs<'_, 's>,
) -> ParsedCodeFile<'s, 'r> {
    let &CodeLoadContext {
        resolver,
        options,
        ref atoms,
        ..
    } = context;
    let &LoadInputs {
        stored_by_mocks,
        is_only_imported,
        ..
    } = inputs;
    let key = target.key;
    let path = key.path;
    let _step = file_steps::count(FileStep::LoadCode);
    let specifies_esm = Files::specifies_esm(resolver, options, path, false);
    let is_javascript = is_javascript_file(context.host, path);
    let settings = resolver.transpile_settings_as(path, || is_javascript);
    let mut tree = accept_tree(
        context,
        arena,
        key,
        settings,
        is_javascript,
        is_only_imported,
        text,
    );
    debug_assert!(tree.hir.kind != FileKind::Declaration);
    write_what_other_files_say(&mut tree.hir, inputs, arena);
    tree.hir.runs_beside_loader = context.host.has_loader_at_run_time();
    let is_script_for_project = match tree.request.options.written_module_detection {
        ModuleDetection::Force => false,
        ModuleDetection::Legacy => true,
        ModuleDetection::Auto => {
            !specifies_esm && format_by_extension(path) == ResolutionMode::None
        }
    };
    if !(is_script_for_project && tree.hir.only_declares()) {
        let options = &tree.request.options;
        let imports_jsx_factory = options.written_module_detection == ModuleDetection::Auto
            && options.jsx_imports_its_factory
            && (tree.hir.exprs.iter()).any(|e| matches!(e.kind, ExprKind::Jsx(_)));
        let was_script =
            is_script_for_project && !tree.hir.has_module_syntax && !imports_jsx_factory;
        mark_as_module(&mut tree.hir);
        tree.hir.script_for_project =
            (was_script && tree.hir.is_forced_module).then(|| tree.hir.script_content());
    }
    if tree.hir.text.is_empty() && tree.hir.source_len as usize == tree.text.len() {
        tree.hir.text = std::mem::take(&mut tree.text);
    }
    let (bound, analyzed) = analyze(context, arena, key, settings, stored_by_mocks, &mut tree);
    if !tree.request.options.keeps_comments {
        let words = crate::import_sites::MockWordsInText::of(&tree.hir.text);
        let is_read_later = |comment: &[u8]| words.may_be_spelled_in(comment);
        crate::erasure::keep_only_comments_beside_types_and(&mut tree.hir, arena, is_read_later);
    }
    rename_private_names_with(&mut tree.hir, &bound, atoms, path, |reference, _| {
        bound.runtime.private_class(reference)
    });
    let parse = Parse {
        hir: tree.hir,
        bound,
        is_shared: false,
    };
    resolve_analyzed_file(context, key, parse, analyzed, specifies_esm, tree.payload)
}

fn write_what_other_files_say<'s>(
    hir: &mut hir::File<'s>,
    inputs: &LoadInputs<'_, 's>,
    arena: &'s Arena,
) {
    hir.imported_requires = ArenaFew::from_iter_in(inputs.imported_requires.iter().copied(), arena);
    let places = match inputs.imported_requires.is_empty() {
        true => Vec::new(),
        false => ImportedRequire::hash_by_names(inputs.imported_requires),
    };
    hir.places_of_imported_requires = ArenaFew::from_iter_in(places.into_iter(), arena);
    hir.imported_constants =
        ArenaFew::from_iter_in(inputs.imported_constants.iter().copied(), arena);
    hir.texts_of_data_files =
        ArenaFew::from_iter_in(inputs.texts_of_data_files.iter().copied(), arena);
    hir.imported_file_changers =
        ArenaFew::from_iter_in(inputs.imported_file_changers.iter().copied(), arena);
    hir.texts_of_other_files =
        ArenaFew::from_iter_in(inputs.texts_of_other_files.iter().copied(), arena);
    hir.exports_that_others_touch =
        ArenaFew::from_iter_in(inputs.exports_that_others_touch.iter().copied(), arena);
}

fn learns_unknown_import_of_texts(hir: &hir::File<'_>, constants: &[ImportedConstant]) -> bool {
    let lacking = &hir.unknown_imports_of_texts;
    let mut known = (constants.iter()).filter(|it| !matches!(it.value, Constant::BigInt(_)));
    known.any(|it| lacking.contains(&it.name))
}

fn fold_inputs_of<'c, 's: 'c>(
    context: &'c CodeLoadContext<'_, 's, '_>,
    arena: &'s Arena,
    stored_by_mocks: StoredByMocks<'s>,
) -> &'c FoldInputs<'s> {
    if stored_by_mocks == StoredByMocks::Nothing {
        return context.inputs.fold;
    }
    arena.alloc(
        context
            .inputs
            .fold
            .for_file_stored_by_mocks(stored_by_mocks),
    )
}

fn resolve_analyzed_file<'s, 'r>(
    context: &CodeLoadContext<'_, 's, 'r>,
    key: LoadKey<'r>,
    parse: Parse<'s>,
    analyzed: Analyzed<'s, 'r>,
    specifies_esm: bool,
    payload: Option<HostPayload>,
) -> ParsedCodeFile<'s, 'r> {
    let step = file_steps::count(FileStep::ResolveImports);
    let code = resolve_code_imports(context, key, &parse.hir, &parse.bound, analyzed);
    let code = Box::new(code);
    drop(step);
    summarize_resolved_file(context, key, parse, code, specifies_esm, payload)
}

#[inline(never)]
fn summarize_resolved_file<'s, 'r>(
    context: &CodeLoadContext<'_, 's, 'r>,
    key: LoadKey<'r>,
    parse: Parse<'s>,
    mut code: Box<LoadedCode<'s, 'r>>,
    specifies_esm: bool,
    mut payload: Option<HostPayload>,
) -> ParsedCodeFile<'s, 'r> {
    let (hir, bound) = (&parse.hir, &parse.bound);
    if !is_finished_later(&code.analyzed.analysis) {
        let _step = file_steps::count(FileStep::FindBuiltins);
        code.add_implied(context, key, hir, bound, &mut payload);
    }
    code.requests = summarize_requests(context, key, hir, bound, &code);
    let decisions = &code.analyzed.analysis.decisions;
    code.exported_requires = find_exported_requires(hir, bound, decisions);
    ParsedCodeFile {
        parse,
        specifies_esm,
        code,
        payload,
    }
}

pub(super) fn is_finished_later(analysis: &FileAnalysis<'_>) -> bool {
    analysis.module_format == ModuleFormat::Esm && !analysis.imported_names.is_empty()
}

pub(super) fn finish_code_file<'s, 'r>(
    context: &CodeLoadContext<'_, 's, 'r>,
    target: CodeTarget<'r>,
    loaded: &mut ParsedCodeFile<'s, 'r>,
) -> bool {
    let key = target.key;
    let (hir, bound) = (&loaded.parse.hir, &loaded.parse.bound);
    let code = &mut loaded.code;
    let target_count = code.targets.len();
    let step = file_steps::count(FileStep::FindBuiltins);
    code.add_implied(context, key, hir, bound, &mut loaded.payload);
    drop(step);
    if code.targets.len() == target_count {
        return false;
    }
    code.requests = summarize_requests(context, key, hir, bound, code);
    true
}

pub(super) fn analyze_code_file_again<'s, 'r>(
    context: &CodeLoadContext<'_, 's, 'r>,
    arena: &'s Arena,
    target: CodeTarget<'r>,
    loaded: ParsedCodeFile<'s, 'r>,
    inputs: &LoadInputs<'_, 's>,
    from: AnalyzedAgainFrom,
) -> Option<ParsedCodeFile<'s, 'r>> {
    let _step = file_steps::count(FileStep::LoadCode);
    let key = target.key;
    let ParsedCodeFile {
        mut parse,
        specifies_esm,
        mut code,
        payload,
    } = loaded;
    if learns_unknown_import_of_texts(&parse.hir, inputs.imported_constants) {
        return None;
    }
    write_what_other_files_say(&mut parse.hir, inputs, arena);
    parse.hir.runs_beside_loader = context.host.has_loader_at_run_time();
    let previous = &code.analyzed;
    let file = FileInputs {
        declared_module_type: previous.declared_module_type,
        import_meta_main: previous.import_meta_main,
        is_library: context.host.is_library_file(key.path),
        host_values: previous.host_values,
        jsx: previous.jsx_mode,
        own_name: arena.alloc_slice_copy(basename(key.path)),
    };
    let AnalyzedAgain {
        analysis,
        has_same_import_sites,
    } = analyze_file_again(
        &parse.hir,
        &parse.bound,
        fold_inputs_of(context, arena, inputs.stored_by_mocks),
        file,
        &previous.analysis,
        from,
        &context.atoms,
        arena,
    )?;
    code.analyzed.analysis = analysis;
    match has_same_import_sites {
        true => code.forget_implied(),
        false => {
            let _step = file_steps::count(FileStep::ResolveImports);
            *code = resolve_code_imports(context, key, &parse.hir, &parse.bound, code.analyzed)
        }
    }
    Some(summarize_resolved_file(
        context,
        key,
        parse,
        code,
        specifies_esm,
        payload,
    ))
}

fn parse_options_of(
    context: &CodeLoadContext<'_, '_, '_>,
    path: &[u8],
    settings: &TranspileSettings,
    is_javascript: bool,
) -> ParseOptions {
    let project = context.projects.governing_code(context, path);
    let options = project.unwrap_or(context.options).for_parsing();
    ParseOptions {
        experimental_decorators: !is_javascript
            && (settings.experimental_decorators || settings.emits_decorator_metadata),
        module_detection: ModuleDetection::Force,
        bind: BindOptions {
            before_es2020: false,
            before_es2017: false,
            ..options.bind
        },
        ..options
    }
}

fn accept_tree<'s, 'r>(
    context: &CodeLoadContext<'_, 's, 'r>,
    arena: &'s Arena,
    key: LoadKey<'r>,
    settings: &'r TranspileSettings,
    is_javascript: bool,
    is_only_imported: bool,
    text: Cow<'static, [u8]>,
) -> AcceptedTree<'s, 'r> {
    let &CodeLoadContext {
        host, ref atoms, ..
    } = context;
    let path = key.path;
    let request = CodeParseRequest {
        path,
        loader: key.loader,
        options: parse_options_of(context, path, settings, is_javascript),
        jsdoc: match is_javascript {
            true => JsDocComments::Read,
            false => JsDocComments::Ignored,
        },
        settings,
        declared_module_type: declared_module_type_of(context, path, is_only_imported),
    };
    let ParsedCode {
        hir,
        host_values,
        payload,
    } = {
        let _step = file_steps::count(FileStep::ParseCode);
        host.parse_code(arena, &request, &text, atoms)
    };
    AcceptedTree {
        hir,
        text,
        host_values,
        payload,
        request,
    }
}

fn declared_module_type_of(
    context: &CodeLoadContext<'_, '_, '_>,
    path: &[u8],
    is_only_imported: bool,
) -> DeclaredModuleType {
    if context.host.is_plugin_source(path) {
        return DeclaredModuleType::Unknown;
    }
    match is_only_imported {
        true => context.resolver.module_type_where_imported(path),
        false => context.resolver.declared_module_type(path),
    }
}

fn mark_as_module(hir: &mut hir::File<'_>) {
    if !hir.has_module_syntax && hir.kind != FileKind::Declaration {
        let has_import_meta = hir.rare_syntax & rare::IMPORT_META != 0
            && (hir.exprs.iter()).any(|e| matches!(e.kind, ExprKind::ImportMeta));
        hir.has_module_syntax = true;
        hir.is_forced_module = !has_import_meta;
    }
}

pub fn byte_range_of_node(hir: &hir::File<'_>, node: NodeData) -> (u32, u32) {
    let handle = match node {
        NodeData::None | NodeData::File => return (0, 0),
        NodeData::Expr(id) => return (hir::start_inside_parentheses(hir, id), hir[id].end),
        NodeData::Stmt(id) => return (hir[id].start, hir[id].loc.end),
        NodeData::Paren(id) => {
            let (_, start, end) = hir.parens[id.idx()];
            return (start, end);
        }
        NodeData::Part(part, owner) => owner.with(part),
        NodeData::Type(id) => hir.node(id),
        NodeData::Pat(id) => hir.node(id),
        NodeData::PatProp(id) => hir.node(id),
        NodeData::PatElem(id) => hir.node(id),
        NodeData::Param(id) => hir.node(id),
        NodeData::TypeParam(id) => hir.node(id),
        NodeData::Member(id) => hir.node(id),
        NodeData::Prop(id) => hir.node(id),
        NodeData::VarDecl(id) => hir.node(id),
        NodeData::Case(id) => hir.node(id),
        NodeData::EnumMember(id) => hir.node(id),
        NodeData::ImportSpec(id) => hir.node(id),
        NodeData::ExportSpec(id) => hir.node(id),
        NodeData::TupleElem(id) => hir.node(id),
        NodeData::Modifier(id) => hir.node(id),
        NodeData::Name(id) => hir.node(id),
    };
    let start = hir.start(handle);
    (start, start)
}

fn analyze<'s, 'r>(
    context: &CodeLoadContext<'_, 's, 'r>,
    arena: &'s Arena,
    key: LoadKey<'r>,
    settings: &'r TranspileSettings,
    stored_by_mocks: StoredByMocks<'s>,
    tree: &mut AcceptedTree<'s, 'r>,
) -> (Bound<'s>, Analyzed<'s, 'r>) {
    let &CodeLoadContext {
        host,
        resolver,
        ref atoms,
        ..
    } = context;
    let path = key.path;
    let jsx = settings.jsx.with_pragmas(&tree.hir.jsx_pragmas, atoms);
    let file_jsx = jsx.as_ref().unwrap_or(&settings.jsx);
    let root = |names: &[Vec<u8>]| match file_jsx.runtime {
        JsxRuntime::Classic => names.first().map(|name| atoms.intern(name)),
        JsxRuntime::Automatic => None,
    };
    let written = |names: &[Vec<u8>]| match file_jsx.runtime {
        JsxRuntime::Classic => Some(atoms.intern(&names.join(&b'.'))),
        JsxRuntime::Automatic => None,
    };
    let runtime = RuntimeBindOptions {
        jsx_factory_root: root(&file_jsx.factory),
        jsx_fragment_root: root(&file_jsx.fragment),
        jsx_paths: [written(&file_jsx.factory), written(&file_jsx.fragment)],
        emits_decorator_metadata: settings.emits_decorator_metadata,
        preserves_imports_not_used_as_values: settings.preserves_imports_not_used_as_values,
        hoists_top_level_variables: host.hoists_top_level_variables(path),
        object_prototype_takes_names: host.object_prototype_takes_names(),
    };
    let declared_module_type = tree.request.declared_module_type;
    let jsx_mode = jsx_mode_of(file_jsx, atoms);
    let bind = BindOptions {
        runtime: Some(runtime),
        ..tree.request.options.bind
    };
    let import_meta_main = import_meta_main(context, key);
    let file = FileInputs {
        declared_module_type,
        import_meta_main,
        is_library: host.is_library_file(path),
        host_values: tree.host_values,
        jsx: jsx_mode,
        own_name: arena.alloc_slice_copy(basename(path)),
    };
    let fold = fold_inputs_of(context, arena, stored_by_mocks);
    let (bound, analysis, host_values) =
        analyze_with_host(context, arena, path, bind, fold, file, tree);
    let analyzed = Analyzed {
        analysis,
        host_values,
        settings,
        jsx,
        jsx_mode,
        declared_module_type,
        type_where_imported: declared_module_type_of(context, path, true),
        runs_inside_require: false,
        is_package_type_module: resolver.is_package_type_module(path),
        package: resolver.enclosing_package(path),
        side_effects: resolver.declared_side_effects(path),
        is_aot_source: tree.request.jsdoc == JsDocComments::Ignored
            && resolver.is_in_aot_package(path),
        import_meta_main,
    };
    (bound, analyzed)
}

#[derive(Default)]
struct ChangesMade {
    has_settled_evals: bool,
    has_exported_names: bool,
    copies: CopiesMade,
}

/// The constants are declared before the factories are copied.
#[derive(Default, PartialEq, Eq)]
enum CopiesMade {
    #[default]
    None,
    Constants,
    ConstantsAndFactories,
}

/// The changes of a tree for which the host asks nothing of the imports.
struct ChangesOfHost<'c, 'a, 's, 'r> {
    made: &'c mut ChangesMade,
    context: &'c CodeLoadContext<'a, 's, 'r>,
    arena: &'s Arena,
    payload: &'c mut Option<HostPayload>,
}

impl<'s> ChangesOfHost<'_, '_, 's, '_> {
    fn settle_evals(&mut self, hir: &mut hir::File<'s>, bound: &Bound<'s>) -> bool {
        if hir.known_evaluations.is_empty()
            || std::mem::replace(&mut self.made.has_settled_evals, true)
        {
            return false;
        }
        let CodeLoadContext { host, atoms, .. } = self.context;
        let settled = host.find_settled_evals(hir, bound, atoms);
        if settled.is_empty() {
            return false;
        }
        hir.settled_evals = ArenaFew::from_iter_in(settled.into_iter(), self.arena);
        true
    }

    fn export_stored_names(
        &mut self,
        hir: &mut hir::File<'s>,
        bound: &Bound<'s>,
        decisions: &Decisions<'s>,
    ) -> bool {
        if self.made.has_exported_names || find_format_by_syntax(hir) != Some(ModuleFormat::Esm) {
            return false;
        }
        let CodeLoadContext { host, atoms, .. } = self.context;
        let change =
            host.export_stored_names(self.arena, atoms, hir, bound, decisions, self.payload);
        self.made.has_exported_names = change != TreeChange::ChangedAndUnfinished;
        change != TreeChange::Unchanged
    }

    fn declare_constants(&mut self, hir: &mut hir::File<'s>, bound: &Bound<'s>) -> bool {
        if self.made.copies != CopiesMade::None {
            return false;
        }
        self.made.copies = CopiesMade::Constants;
        let host = self.context.host;
        host.declare_constants(hir, bound, self.payload) == TreeChange::Changed
    }

    fn copy_factories(
        &mut self,
        hir: &mut hir::File<'s>,
        bound: &Bound<'s>,
        decisions: &Decisions<'s>,
    ) -> bool {
        if std::mem::replace(&mut self.made.copies, CopiesMade::ConstantsAndFactories)
            == CopiesMade::ConstantsAndFactories
        {
            return false;
        }
        let CodeLoadContext { host, atoms, .. } = self.context;
        host.copy_factories(self.arena, atoms, hir, bound, decisions, self.payload)
            == TreeChange::Changed
    }
}

impl<'s> TreeChanges<'s> for ChangesOfHost<'_, '_, 's, '_> {
    fn change_bound_tree(&mut self, hir: &mut hir::File<'s>, bound: &Bound<'s>) -> bool {
        self.settle_evals(hir, bound) || self.declare_constants(hir, bound)
    }

    fn change_folded_tree(
        &mut self,
        hir: &mut hir::File<'s>,
        bound: &Bound<'s>,
        decisions: &Decisions<'s>,
    ) -> bool {
        if self.settle_evals(hir, bound) || self.export_stored_names(hir, bound, decisions) {
            return true;
        }
        let has_declared = self.declare_constants(hir, bound);
        self.copy_factories(hir, bound, decisions) || has_declared
    }
}

fn analyze_with_host<'s>(
    context: &CodeLoadContext<'_, 's, '_>,
    arena: &'s Arena,
    path: &[u8],
    bind: BindOptions,
    fold: &FoldInputs<'s>,
    mut file: FileInputs<'s>,
    tree: &mut AcceptedTree<'s, '_>,
) -> (Bound<'s>, FileAnalysis<'s>, &'s [(ExprId, HostValue<'s>)]) {
    let &CodeLoadContext {
        host, ref atoms, ..
    } = context;
    let settings = tree.request.settings;
    let resolve = |specifier: &[u8]| resolve_macro_import(context, path, specifier);
    let mut is_transformed = false;
    let mut changes_made = ChangesMade::default();
    if let Some(module_format) = find_format_by_syntax(&tree.hir) {
        let mut request = EarlyTransformRequest {
            path,
            hir: &mut tree.hir,
            module_format,
            takes_import_statements: module_format == ModuleFormat::Esm,
            settings,
            import_meta_main: file.import_meta_main,
        };
        let _step = file_steps::count(FileStep::TransformTree);
        is_transformed =
            host.transform_tree_before_binding(arena, atoms, &mut request, &mut tree.payload);
    }
    loop {
        // The host's changes have to see the uses that `write_defined_paths` adds.
        let (bound, analysis) = match is_transformed && !fold.may_write_defined_paths() {
            false => analyze_file(&mut tree.hir, bind, fold, file, atoms, arena),
            true => {
                let mut changes = ChangesOfHost {
                    made: &mut changes_made,
                    context,
                    arena,
                    payload: &mut tree.payload,
                };
                let hir = &mut tree.hir;
                analyze_file_with_changes(hir, bind, fold, file, atoms, arena, &mut changes)
            }
        };
        if bound.ran_out_of_stack {
            drop(bound);
            tree.replace_after_stack_overflow(context, arena);
            file.host_values = &[];
            let (bound, analysis) = analyze_file(&mut tree.hir, bind, fold, file, atoms, arena);
            return (bound, analysis, file.host_values);
        }
        if !analysis.pending_macro_calls.is_empty() {
            let request = MacroRequest {
                importer: path,
                hir: &tree.hir,
                bound: &bound,
                analysis: &analysis,
                resolve: &resolve,
            };
            let new_values = host.run_macros(arena, atoms, &request, &mut tree.payload);
            let merged = merge_host_values(file.host_values, new_values, arena);
            if merged.len() != file.host_values.len() {
                file.host_values = merged;
                continue;
            }
        }
        if !std::mem::replace(&mut is_transformed, true) {
            let mut request = TransformRequest {
                path,
                hir: &mut tree.hir,
                bound: &bound,
                analysis: &analysis,
                settings,
                import_meta_main: file.import_meta_main,
            };
            let step = file_steps::count(FileStep::TransformTree);
            let change = host.transform_tree(arena, atoms, &mut request, &mut tree.payload);
            drop(step);
            match change {
                TreeChange::Changed => continue,
                TreeChange::ChangedAndUnfinished => {
                    is_transformed = false;
                    continue;
                }
                TreeChange::Unchanged => {}
            }
        }
        let defined_this = fold.list_defined_this(&tree.hir, &bound);
        if !fold.names_in_place().is_empty() || !defined_this.is_empty() {
            let mut request = TransformRequest {
                path,
                hir: &mut tree.hir,
                bound: &bound,
                analysis: &analysis,
                settings,
                import_meta_main: file.import_meta_main,
            };
            let change = host.write_defined_paths(arena, atoms, &mut request, &defined_this);
            if change != TreeChange::Unchanged {
                continue;
            }
        }
        let mut changes = ChangesOfHost {
            made: &mut changes_made,
            context,
            arena,
            payload: &mut tree.payload,
        };
        if changes.change_folded_tree(&mut tree.hir, &bound, &analysis.decisions) {
            continue;
        }
        return (bound, analysis, file.host_values);
    }
}

fn jsx_mode_of(jsx: &JsxSettings, atoms: &Interner<'_>) -> JsxMode {
    match jsx.runtime {
        JsxRuntime::Classic => JsxMode::Classic,
        JsxRuntime::Automatic => JsxMode::Automatic(AutomaticJsx {
            runtime_specifier: atoms.intern(&jsx.runtime_specifier()),
            package_specifier: atoms.intern(&jsx.import_source),
            is_development: jsx.is_development,
        }),
    }
}

pub(super) fn import_meta_main(
    context: &CodeLoadContext<'_, '_, '_>,
    key: LoadKey<'_>,
) -> Option<bool> {
    let file = LoadKey {
        path: context.host.file_of_module(key.path),
        ..key
    };
    let (is_entry_point, count) = (context.is_entry_point(file), context.entry_point_count());
    match (is_entry_point, count) {
        _ if context.host.may_any_file_become_main_module() => None,
        (false, _) if context.is_entry_point_by_another_loader(file) => None,
        (false, _) => Some(false),
        (true, 1) if file.path.len() != key.path.len() => None,
        // A worker that runs the entry point is not the main module.
        (true, 1) if context.host.may_start_workers() => None,
        (true, 1) => Some(true),
        (true, _) => None,
    }
}

fn resolve_macro_import(
    context: &CodeLoadContext<'_, '_, '_>,
    importer: &[u8],
    specifier: &[u8],
) -> Option<Vec<u8>> {
    let resolve_dir = context.host.resolve_dir_of(importer);
    let request = CodeRequest {
        specifier,
        importer,
        directory: &resolve_dir.map_or_else(|| context.host.directory_of(importer), Into::into),
        kind: CodeImportKind::Import,
        form: CodeImportForm::Macro,
        attributes: &[],
    };
    match context.host.resolve_code(&request) {
        HostResolution::Unclaimed => {}
        _ => return None,
    }
    match context.resolver.resolve_code(&request) {
        CodeResolution::File(found) if found.host_module.is_some() => None,
        CodeResolution::File(found) => Some(found.path.to_vec()),
        _ => None,
    }
}

fn merge_host_values<'s>(
    old: &'s [(ExprId, HostValue<'s>)],
    new: &'s [(ExprId, HostValue<'s>)],
    arena: &'s Arena,
) -> &'s [(ExprId, HostValue<'s>)] {
    if new.is_empty() {
        return old;
    }
    let mut merged = Vec::with_capacity(old.len() + new.len());
    let (mut old_rest, mut new_rest) = (old, new);
    while let (Some(&older), Some(&newer)) = (old_rest.first(), new_rest.first()) {
        match older.0.cmp(&newer.0) {
            Ordering::Less => {
                merged.push(older);
                old_rest = &old_rest[1..];
            }
            Ordering::Equal => new_rest = &new_rest[1..],
            Ordering::Greater => {
                merged.push(newer);
                new_rest = &new_rest[1..];
            }
        }
    }
    merged.extend_from_slice(old_rest);
    merged.extend_from_slice(new_rest);
    slice_in(&merged, arena)
}

#[cfg(test)]
mod tests;
