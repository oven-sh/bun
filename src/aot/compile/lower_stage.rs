use super::guessed_workers::refuse_guessed_file;
use super::runtime_reach::{
    Application, KeptCodeInput, LoadedLibrary, ReachInput, ReachedRuntimeCode, UsesReached,
    find_reached_runtime_code, find_uses_of_kept_code,
};
use super::summary::find_origin_and_package;
use super::{BoundBuild, Build, CodeLoadedAtRunTime, LoadedBuild, LoadedProject};
use crate::builtins::id::BuiltinId;
use crate::diagnostic_codes::Code;
use crate::diagnostics::{
    DiagnosticBuffer, Diagnostics, InternalError, describe_first_fold_error, syntax_errors_of,
};
use crate::ir::generated::FunctionRole;
use crate::ir::{InParallel, extend_from_boxes, run_serially};
use crate::link::{KeyContext, LinkUnit};
use crate::load::data_modules::parse_json;
use crate::load::installed_packages::InstalledPackages;
use crate::load::runtime_roots::{StartOfRun, builtins_used_at_start};
use crate::load::runtime_types;
use crate::load::sources::{may_replace_evaluators, parsed_source};
use crate::load::{PerProject, ProgramFile, ProjectId, Sources};
use crate::lower::{
    FileInputs, KnownHelpersLowered, LibraryFunctions, LoweredFile, LoweringInputs,
    LoweringOptions, NamesCreatedOnExports, SaidTypes, lower_file, lower_file_that_throws,
};
use crate::modules::{
    ClassesPassedToMixins, ExportBinding, ImportBinding, Library, LinkedProject, ModuleGraph,
    ModuleKind, ModuleRef,
};
use crate::report::{self, Links, ModuleOrigin, Outline};
use crate::statistics::{Stage, StatisticId, instructions_of_all_threads, logs_stages};
use bun_ast::runtime::ReactCompilerMode;
use bun_core::current_work;
use bun_options_types::aot_options::DependencyTypeErrors;
use bun_sema::atom::known;
use bun_sema::bind::{Binding, CommonJsVariable};
use bun_sema::check::Checker;
use bun_sema::check::aot::{
    AliasMentions, DiagnosticClass, Effect, FileOrigin, FunctionRef, LeftOutBodies, QueryStatistics,
};
use bun_sema::hir_from_data::DataValue;
use bun_sema::import_sites::ImportSiteKind;
use bun_sema::messages;
use bun_sema::program::{FileId, FileRole, Files, THREAD_DECLARATIONS_PATH};
use bun_sema::util::SharedSort;
use bun_sema_driver::{
    self as driver, BuildDiagnostic, CheckedProgram, CompileRequest, Incomplete, IncompleteBecause,
    PartsOfVisit, RoleDecision, TextLocator, decide_roles, keep_verified_roles,
    run_on_one_thread_while, run_on_threads_while,
};
use bun_sort::SortByNumber;
use bun_threading::Guarded;
use rustc_hash::{FxHashMap, FxHashSet};
use std::borrow::Cow;
use std::cell::OnceCell;
use std::cmp::Reverse;
use std::num::NonZeroUsize;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

/// Above this, the checker's types are freed once, halfway through the files. Nine in ten of them are read by no later file.
const TEXT_BYTES_OF_ONE_PASS: u64 = 256 << 20;

/// The errors that a name repeats another. TypeScript's types keep the halves of a surrogate pair apart where constants
/// join them, so `bun check` may see two names.
const REPEATED_NAME_CODES: [u32; 4] = [1117, 1118, 2300, 2717];

pub(crate) struct LoweredUnit {
    pub unit: Box<LinkUnit>,
    pub diagnostics: DiagnosticBuffer,
    pub queries: QueryStatistics,
    pub functions_lowered: u64,
    pub values_lowered: u64,
    pub known_helpers: KnownHelpersLowered,
    pub function_sources_reparsed: u64,
    pub written_function_names: Vec<u8>,
    pub thrown_at_load: Option<Vec<u8>>,
}

/// How the build and the project itself see the files of a program.
struct ViewsOfProject<'a> {
    read_texts_of_build: &'a dyn Fn() -> driver::host::AlreadyRead,
    /// A file of the program itself that both take for a module, in a project for which the build brings Bun's declarations.
    /// An error of the build's view in such a file can hide a mistake that `bun check` reports, there or in another of them.
    is_own_module: &'a dyn Fn(FileId) -> bool,
    list_own_modules: &'a dyn Fn() -> FxHashMap<Vec<u8>, FileId>,
    /// The position is not in code that the executable leaves out: a function that nothing calls, a branch that never runs.
    is_checked_by_build: &'a dyn Fn(FileId, u32) -> bool,
    has_thread_declarations: bool,
}

struct DecidedProject {
    roles: RoleDecision,
    files_to_lower: Vec<FileId>,
    left_out_bodies: LeftOutBodies,
    /// `Checker::never_checked_ranges` of the program's own files, where the build brings Bun's declarations.
    unchecked_ranges: Option<Guarded<Vec<(FileId, u32, u32)>>>,
    first_reported_early_errors: Vec<(FileId, u32)>,
    files_nested_too_deeply: Vec<FileId>,
    /// The files that failed to load and that only a Worker may start, with what failed.
    refused_files: Vec<(FileId, Vec<u8>)>,
}

impl DecidedProject {
    fn first_reported_early_error(&self, file: FileId) -> Option<&driver::Diagnostic> {
        let first = &self.first_reported_early_errors;
        let at = first.binary_search_by_key(&file, |entry| entry.0).ok()?;
        Some(&self.roles.diagnostics[first[at].1 as usize].diagnostic)
    }

    fn refusal_of(&self, file: FileId) -> Option<&[u8]> {
        let refused = &self.refused_files;
        let at = refused.binary_search_by_key(&file, |entry| entry.0).ok()?;
        Some(&refused[at].1)
    }
}

struct LoweredApplication {
    decided: PerProject<DecidedProject>,
    checked: PerProject<CheckedProgram<Option<LoweredUnit>>>,
}

struct ProjectToLower<'a, 'b, 's> {
    loaded: &'a LoadedProject<'b, 's>,
    decided: &'a DecidedProject,
    keys: KeyContext<'a>,
    inputs: &'a LoweringInputs<'a>,
    threads: NonZeroUsize,
    counts_instructions: bool,
    instructions_of_lowering: AtomicU64,
    outlines: Option<&'a OutlinesOfFiles<'a>>,
}

struct OutlinesOfFiles<'a> {
    packages: InstalledPackages<'a>,
    by_file: FxHashMap<FileId, OnceLock<Option<Outline>>>,
}

impl<'a, 'b, 's> ProjectToLower<'a, 'b, 's> {
    fn new(
        loaded: &'a LoadedBuild<'b, 's>,
        bound: &'a BoundBuild,
        decided: &'a PerProject<DecidedProject>,
        project: ProjectId,
        inputs: &'a LoweringInputs<'a>,
        threads: NonZeroUsize,
        counts_instructions: bool,
    ) -> ProjectToLower<'a, 'b, 's> {
        ProjectToLower {
            loaded: loaded.project(project),
            decided: decided.get(project),
            keys: KeyContext {
                project,
                graph: &bound.projects.get(project).graph,
                runtime_sources: &loaded.project(ProjectId::Runtime).sources,
            },
            inputs,
            threads,
            counts_instructions,
            instructions_of_lowering: AtomicU64::new(0),
            outlines: None,
        }
    }

    fn instructions_of_lowering(&self) -> u64 {
        self.instructions_of_lowering.load(Ordering::Relaxed)
    }

    fn count_instructions<R>(&self, lower: impl FnOnce() -> R) -> R {
        if !self.counts_instructions {
            return lower();
        }
        let before = instructions_of_all_threads();
        let lowered = lower();
        if let (Some(before), Some(after)) = (before, instructions_of_all_threads()) {
            let total = &self.instructions_of_lowering;
            total.fetch_add(after.saturating_sub(before), Ordering::Relaxed);
        }
        lowered
    }

    fn lower(&self) -> CheckedProgram<Option<LoweredUnit>> {
        let request = &CompileRequest {
            threads: self.threads,
            left_out_bodies: Some(&self.decided.left_out_bodies),
            ..*self.loaded.request
        };
        driver::check_and_lower_noting_commits(
            self.loaded.loaded,
            self.loaded.host,
            request,
            &self.decided.roles,
            &self.decided.files_to_lower,
            &|checker, file, parts| self.lower_checked_file(checker, file, parts),
            &|_, lowered: &Option<LoweredUnit>| {
                if let Some(lowered) = lowered {
                    lowered.unit.note_commit(self.inputs.said_types);
                }
            },
            &driver::Passes {
                count: driver::PassCount::TwoAboveBytesOfText(TEXT_BYTES_OF_ONE_PASS),
                before_next: &|| self.inputs.said_types.forget(),
            },
        )
    }

    fn lower_checked_file(
        &self,
        checker: &mut Checker<'_, 's>,
        file: FileId,
        parts: &PartsOfVisit<'_, 's>,
    ) -> Option<Option<LoweredUnit>> {
        if let Some(ranges) = &self.decided.unchecked_ranges
            && self.loaded.loaded.origin(file) == FileOrigin::ProgramSource
        {
            let unchecked = checker.never_checked_ranges().iter();
            let unchecked = unchecked.map(|&(start, end)| (file, start, end));
            ranges.lock().extend(unchecked);
        }
        let path = self.loaded.loaded.files().module(file).file_name();
        let lowered = current_work::working_on(current_work::Step::Lower, path, || {
            self.lower_or_refuse(checker, file, parts)
        });
        self.make_outline_unless_made(file);
        lowered
    }

    /// The trees of a file can go once its visit has ended, so the visit waits for the thread that is making the outline.
    fn make_outline_unless_made(&self, file: FileId) {
        let Some(OutlinesOfFiles { packages, by_file }) = self.outlines else {
            return;
        };
        by_file[&file].get_or_init(|| {
            let files = self.loaded.loaded.files();
            let path = files.module(file).file_name();
            current_work::working_on(current_work::Step::Lower, path, || {
                (self.loaded.sources.is_data(file) || is_well_formed(files, file))
                    .then(|| self.outline_of(file, packages))
            })
        });
    }

    /// Such a file keeps one thread busy while the others have nothing to do.
    fn large_files_to_outline(&self) -> Vec<FileId> {
        const BYTES_OF_LARGE_FILE: usize = 256 << 10;
        let files = self.loaded.loaded.files();
        let to_outline = self.outlines.map(|_| &self.decided.files_to_lower);
        let mut large: Vec<FileId> = (to_outline.into_iter().flatten().copied())
            .filter(|&file| files.hir(file).text.len() >= BYTES_OF_LARGE_FILE)
            .collect();
        large.shared_sort_unstable_by_key(|&file| Reverse(files.hir(file).text.len()));
        large
    }

    fn outline_of(&self, file: FileId, packages: &InstalledPackages<'_>) -> Outline {
        if self.loaded.sources.is_data(file) {
            return Outline::of_data();
        }
        let project = self.keys.project;
        let program_file = ProgramFile { project, file };
        let (origin, _) = find_origin_and_package(self.loaded.view(), packages, program_file);
        let (files, graph) = (self.loaded.loaded.files(), self.keys.graph);
        let variable = |binding| match binding {
            ImportBinding::Variable(variable) => Some(variable),
            _ => None,
        };
        let is_every_export_read = graph.is_every_export_asked_for(ModuleRef::File(file));
        let exports = graph.exports(file).iter();
        let read_from_object = exports.filter_map(|export| match export.binding {
            ExportBinding::Variable(variable) => {
                (is_every_export_read || export.is_read_from_object).then_some(variable)
            }
            _ => None,
        });
        let links = Links {
            file,
            is_in_program: origin == ModuleOrigin::Program,
            inner_modules: graph.inner_modules(file),
            export_behind_import: &|symbol| variable(graph.import_binding(file, symbol)),
            export_behind_member: &|member| variable(graph.member_binding(file, member)?),
            exports_read_from_object: &read_from_object.collect::<Vec<_>>(),
        };
        Outline::of(files.hir(file), files.bound(file), &links)
    }

    fn lower_or_refuse(
        &self,
        checker: &mut Checker<'_, 's>,
        file: FileId,
        parts: &PartsOfVisit<'_, 's>,
    ) -> Option<Option<LoweredUnit>> {
        let may_fail_where_loaded = self.may_fail_where_loaded(file);
        if let Some(sentence) = self.decided.refusal_of(file) {
            let lower = || self.lower_module_that_throws(checker, file, sentence);
            return self.count_instructions(lower);
        }
        let is_refused = self.cannot_be_lowered(checker, file)
            || may_fail_where_loaded
                && (self.is_nested_too_deeply_to_check(checker, file)
                    || self.is_commonjs_file_that_folding_refuses(file));
        if is_refused {
            let sentence = match may_fail_where_loaded {
                true => self.describe_first_error(checker, file),
                false => None,
            };
            let Some(sentence) = sentence else {
                return Some(None);
            };
            let lower = || self.lower_module_that_throws(checker, file, &sentence);
            return self.count_instructions(lower);
        }
        self.count_instructions(|| {
            let mut lowered = lower_file(self.inputs, checker, file, Some(parts))?;
            let view = self.loaded.view();
            if may_fail_where_loaded
                && let Some(sentence) = lowered.diagnostics.take_errors_found_at_load(view)
            {
                drop(lowered);
                return self.lower_module_that_throws(checker, file, &sentence);
            }
            let in_parallel = parts.in_parallel();
            Some(Some(finish_lowered_file(&self.keys, lowered, in_parallel)))
        })
    }

    fn lower_module_that_throws(
        &self,
        checker: &mut Checker<'_, 's>,
        file: FileId,
        sentence: &[u8],
    ) -> Option<Option<LoweredUnit>> {
        let lowered = lower_file_that_throws(self.inputs, checker, file, sentence)?;
        Some(Some(LoweredUnit {
            diagnostics: DiagnosticBuffer::default(),
            thrown_at_load: Some(sentence.to_vec()),
            ..finish_lowered_file(&self.keys, lowered, &run_serially)
        }))
    }

    fn may_fail_where_loaded(&self, file: FileId) -> bool {
        let runs_tests = self.inputs.options.runs_tests;
        may_fail_where_loaded(self.keys.project, runs_tests, self.keys.graph, file)
            || self.loaded.view().origin(file) == FileOrigin::EvaluatedText
    }

    fn cannot_be_lowered(&self, checker: &Checker<'_, '_>, file: FileId) -> bool {
        !is_well_formed(self.loaded.loaded.files(), file)
            || checker.found_early_error(file)
            || self.decided.first_reported_early_error(file).is_some()
            || self.decided.roles.has_early_error(file)
    }

    fn is_nested_too_deeply_to_check(&self, checker: &Checker<'_, '_>, file: FileId) -> bool {
        let files = self.loaded.loaded.files();
        let nested_too_deeply = &self.decided.files_nested_too_deeply;
        nested_too_deeply.binary_search(&file).is_ok()
            || checker.ran_out_of_stack()
                && !is_fault_of_compiler(&incomplete_record_of(files, file))
    }

    fn is_commonjs_file_that_folding_refuses(&self, file: FileId) -> bool {
        self.keys.graph.kind(file) == ModuleKind::CommonJs
            && !self.loaded.loaded.files().analysis(file).errors.is_empty()
    }

    fn describe_first_error(&self, checker: &Checker<'_, '_>, file: FileId) -> Option<Vec<u8>> {
        let files = self.loaded.loaded.files();
        let hir = files.hir(file);
        if hir.ran_out_of_stack || self.is_nested_too_deeply_to_check(checker, file) {
            let path = self.loaded.sources.public_path(file);
            return Some(Code::FileNestedTooDeeply.message(&[path]));
        }
        let at_offset = |sentence: Vec<u8>, offset: u32| {
            let locator = TextLocator::new(files.module(file).file_name(), &hir.text[..]);
            with_position(sentence, locator.line_and_column(offset))
        };
        let is_no_javascript =
            |it: &&bun_sema::hir::Diagnostic| it.kind == bun_sema::hir::DiagnosticKind::Js;
        let of_parser = syntax_errors_of(hir).next();
        if let Some(first) = of_parser.or_else(|| hir.diagnostics.iter().find(is_no_javascript)) {
            let (_, template) = messages::message(first.code)?;
            let mut sentence = Vec::new();
            messages::format(&mut sentence, template, &first.args);
            return Some(at_offset(sentence, first.start));
        }
        if let Some((sentence, start)) = checker.first_early_error(file) {
            return Some(at_offset(sentence.to_vec(), start));
        }
        if let Some(first) = self.decided.first_reported_early_error(file) {
            let sentence = bun_core::strings::split(&first.text, b"\n").next()?;
            return Some(with_position(sentence.to_vec(), (first.line, first.column)));
        }
        describe_first_fold_error(self.loaded.view(), file)
    }
}

impl Build<'_> {
    pub(crate) fn check_and_lower(
        &mut self,
        loaded: &LoadedBuild<'_, '_>,
        bound: &BoundBuild,
    ) -> Vec<LinkUnit> {
        self.clock.start(Stage::Check);
        let reached = self.find_reached_library_code(loaded, bound);
        let lowered = self.lower_application(loaded, bound, &reached);
        let in_parallel = self.parallel_runner();
        for project in [ProjectId::Application, ProjectId::Runtime] {
            // SAFETY: both projects are lowered, and what follows reads names and text alone.
            unsafe { loaded.project(project).loaded.free_trees(&in_parallel) };
            // SAFETY: as above, and what is lowered owns its data.
            unsafe { loaded.project(project).loaded.free_checker(&in_parallel) };
        }
        let LoweredApplication {
            mut decided,
            mut checked,
        } = lowered;
        let files = loaded.project(ProjectId::Application).loaded.files();
        drop_reports_on_unloadable_modules(
            files,
            &bound.projects.application.graph,
            &mut checked.application,
        );
        drop_errors_of_modules_that_throw(
            files,
            &mut decided.application.roles,
            &mut checked.application,
        );
        let view = loaded.project(ProjectId::Application).view();
        for (file, unit) in &checked.application.lowered {
            if let Some(sentence) = thrown_at_load(unit)
                && self.files_of_guesses.binary_search(file).is_ok()
            {
                let project_root = &self.options.load.project_root;
                let warning = refuse_guessed_file(view, project_root, *file, sentence);
                self.diagnostics.add(Some(view), warning);
            }
        }
        let unit_count = checked.application.lowered.len() + checked.runtime.lowered.len();
        let mut units = Vec::with_capacity(unit_count);
        checked.map(|project, checked| {
            self.report_project(loaded, bound, project, &decided, checked, &mut units);
        });
        units
    }

    fn lower_application(
        &mut self,
        loaded: &LoadedBuild<'_, '_>,
        bound: &BoundBuild,
        reached: &ReachedRuntimeCode,
    ) -> LoweredApplication {
        self.clock.start(Stage::Check);
        let runs_tests = self.options.load.runs_tests();
        let mut decided = loaded.projects.as_ref().map(|id, project| {
            let all_compiled_files = project.loaded.files().compiled_files();
            let left_out = &bound.projects.get(id).left_out;
            let left_out_bodies = LeftOutBodies::new(left_out.functions.iter().copied())
                .with_files(left_out.files.iter().copied());
            let roles = match id {
                ProjectId::Application => {
                    let graph = &bound.projects.get(id).graph;
                    let files = all_compiled_files.iter().copied();
                    let of_loader = files.filter(|&it| graph.is_found_by_computed_names_alone(it));
                    project.loaded.leave_files_to_loader(of_loader.collect());
                    let request = &CompileRequest {
                        left_out_bodies: Some(&left_out_bodies),
                        ..*project.request
                    };
                    decide_roles(project.loaded, project.host, request, all_compiled_files)
                }
                ProjectId::Runtime => keep_verified_roles(project.loaded, all_compiled_files),
            };
            let graph = &bound.projects.get(id).graph;
            let mut files_to_lower = find_files_to_lower(all_compiled_files, &roles, |file| {
                may_fail_where_loaded(id, runs_tests, graph, file)
                    || project.loaded.origin(file) == FileOrigin::EvaluatedText
            });
            files_to_lower.retain(|&file| {
                left_out.files.binary_search(&file).is_err() || graph.is_placeholder(file)
            });
            let keeps_unchecked_ranges = id == ProjectId::Application;
            DecidedProject {
                unchecked_ranges: keeps_unchecked_ranges.then(|| Guarded::new(Vec::new())),
                first_reported_early_errors: find_first_reported_early_errors(&roles),
                files_nested_too_deeply: find_files_nested_too_deeply(
                    project.loaded.files(),
                    &roles,
                ),
                roles,
                files_to_lower,
                left_out_bodies,
                refused_files: match id {
                    ProjectId::Application => self.refused_guessed_files.clone(),
                    ProjectId::Runtime => Vec::new(),
                },
            }
        });
        let files_to_lower = &mut decided.runtime.files_to_lower;
        let unreached = files_to_lower
            .iter()
            .copied()
            .filter(|&file| !reached.is_file_reached(file));
        self.unreached_runtime_files = unreached.collect();
        self.unreached_runtime_files.sort_numbers();
        files_to_lower.retain(|&file| reached.is_file_reached(file));

        self.clock.start(Stage::Lower);
        let left_out = PerProject {
            application: bound.projects.application.left_out.functions.clone(),
            runtime: reached.left_out_functions.clone(),
        };
        let outlines = self.explains_causes().then(|| {
            let host = loaded.project(ProjectId::Application).host;
            let files = decided.application.files_to_lower.iter();
            OutlinesOfFiles {
                packages: InstalledPackages::new(host, &self.options.load.project_root),
                by_file: files.map(|&file| (file, OnceLock::new())).collect(),
            }
        });
        let checked = self.lower_projects(loaded, bound, &decided, left_out, outlines.as_ref());
        for (file, outline) in outlines.into_iter().flat_map(|it| it.by_file) {
            let project = ProjectId::Application;
            let outline = outline.into_inner().flatten();
            (self.outlines).extend(outline.map(|it| (ProgramFile { project, file }, it)));
        }
        LoweredApplication { decided, checked }
    }

    fn find_reached_library_code(
        &self,
        loaded: &LoadedBuild<'_, '_>,
        bound: &BoundBuild,
    ) -> ReachedRuntimeCode {
        let library = LoadedLibrary {
            files: loaded.project(ProjectId::Runtime).loaded.files(),
            sources: &loaded.project(ProjectId::Runtime).sources,
            graph: &bound.projects.runtime.graph,
        };
        let start = StartOfRun {
            keeps_code_without_names: loaded.keeps_library_code_without_names,
            stays_in_compiled_files: self.stays_in_compiled_files,
            may_ask_module_loader: false,
        };
        let used_at_start = builtins_used_at_start(self.options.aot, start);
        let rewrites_no_text = self.options.load.react_compiler == ReactCompilerMode::Disabled;
        let uses_of_kept_code = match loaded.holds_it_for_uses_of_files_alone && rewrites_no_text {
            true => find_uses_of_kept_code(&KeptCodeInput {
                application: loaded.project(ProjectId::Application).loaded.files(),
                graph: &bound.projects.application.graph,
                left_out_functions: &bound.projects.application.left_out.functions,
                left_out_declarations: &bound.projects.application.left_out.declarations,
                names: loaded.builtin_names,
                platform: self.platform,
                replaced: &loaded.contents.replaced_builtins,
                runs_tests: self.options.load.runs_tests(),
                may_let_in_nothing: loaded.is_held_only_for_loads_by_unknown_names,
            }),
            false => None,
        };
        let reach_input = ReachInput {
            application: Application::Bound {
                files: loaded.project(ProjectId::Application).loaded.files(),
                graph: &bound.projects.application.graph,
            },
            library: &library,
            names: loaded.builtin_names,
            platform: self.platform,
            used_at_start: &used_at_start,
            uses: match (&uses_of_kept_code, loaded.holds_what_unseen_code_finds) {
                (Some(uses), _) => UsesReached::OfKeptCode(uses),
                (None, true) => UsesReached::OfFilesAndUnseenCode,
                (None, false) => UsesReached::OfFiles,
            },
            can_load_code_at_run_time: match loaded.code_loaded_at_run_time {
                CodeLoadedAtRunTime::None => false,
                CodeLoadedAtRunTime::Announced => true,
                CodeLoadedAtRunTime::ByUnknownNamesAlone => {
                    !(bound.projects.application.left_out).holds_every_load_by_unknown_name
                }
            },
            rereads_files_with_threads: self.uses_js_threads()
                && loaded.contents.run.loads.reads_files_from_disk(),
        };
        let known = (loaded.known_library_regions)();
        find_reached_runtime_code(&reach_input, known, &self.parallel_runner())
    }

    fn lower_projects(
        &self,
        loaded: &LoadedBuild<'_, '_>,
        bound: &BoundBuild,
        decided: &PerProject<DecidedProject>,
        left_out: PerProject<FxHashSet<FunctionRef>>,
        outlines: Option<&OutlinesOfFiles<'_>>,
    ) -> PerProject<CheckedProgram<Option<LoweredUnit>>> {
        let library = loaded.project(ProjectId::Runtime).loaded.files();
        library.let_no_more_trees_go();
        let (application, runtime) = (ProjectId::Application, ProjectId::Runtime);
        let threads_of = |project: ProjectId| {
            let files = loaded.project(project).loaded.files();
            self.threads_to_lower(files, &decided.get(project).files_to_lower)
        };
        let (threads, runtime_threads) = (threads_of(application), threads_of(runtime));
        let has_one_thread = self.threads == NonZeroUsize::MIN;
        let counts_instructions = has_one_thread && logs_stages();
        self.with_inputs_for_reached_code(
            loaded,
            bound,
            application,
            &decided.application.roles,
            left_out.application,
            |inputs| {
                let of_application = ProjectToLower {
                    outlines,
                    ..ProjectToLower::new(
                        loaded,
                        bound,
                        decided,
                        application,
                        inputs,
                        threads,
                        counts_instructions,
                    )
                };
                self.with_inputs_for_reached_code(
                    loaded,
                    bound,
                    runtime,
                    &decided.runtime.roles,
                    left_out.runtime,
                    |inputs| {
                        let of_runtime = ProjectToLower::new(
                            loaded,
                            bound,
                            decided,
                            runtime,
                            inputs,
                            runtime_threads,
                            counts_instructions,
                        );
                        let (runtime, application) = match has_one_thread {
                            true => {
                                let application = of_application.lower();
                                (of_runtime.lower(), application)
                            }
                            false => {
                                let large_files = of_application.large_files_to_outline();
                                run_on_threads_while(
                                    self.caches,
                                    self.threads.get().div_ceil(4),
                                    large_files.len(),
                                    &|it| of_application.make_outline_unless_made(large_files[it]),
                                    || {
                                        run_on_one_thread_while(
                                            self.caches,
                                            || of_runtime.lower(),
                                            || of_application.lower(),
                                        )
                                    },
                                )
                            }
                        };
                        if counts_instructions && instructions_of_all_threads().is_some() {
                            bun_core::print_errorln!(
                                "AOT instructions: lowering | {}",
                                of_application.instructions_of_lowering()
                                    + of_runtime.instructions_of_lowering(),
                            );
                        }
                        PerProject {
                            application,
                            runtime,
                        }
                    },
                )
            },
        )
    }

    fn report_project(
        &mut self,
        loaded: &LoadedBuild<'_, '_>,
        bound: &BoundBuild,
        project: ProjectId,
        decided: &PerProject<DecidedProject>,
        checked: CheckedProgram<Option<LoweredUnit>>,
        units: &mut Vec<LinkUnit>,
    ) {
        let roles = &decided.get(project).roles;
        let view = loaded.project(project).view();
        let host = loaded.project(project).host;
        let packages = InstalledPackages::new(host, &self.options.load.project_root);
        self.report_check_diagnostics(roles.diagnostics.clone(), &roles.incomplete, &packages);
        let in_parallel = self.parallel_runner();
        report::count_files(&mut self.statistics, view, roles, &in_parallel);
        if self.options.aot.dependency_type_errors != DependencyTypeErrors::NotChecked {
            let program = loaded.project(project).loaded;
            let compiled_files = program.files().compiled_files().iter();
            let unchecked = compiled_files.filter(|&&file| {
                program.origin(file) == FileOrigin::DependencySource
                    && roles.role(file) == FileRole::Checked
                    && !program.files().matches_own_project_checks(file)
            });
            let id = StatisticId::DependencyFilesNotVerified;
            self.statistics.count(id, unchecked.count() as u64);
        }
        let mut found = checked.diagnostics;
        // A project that has Bun's declarations installed is held to them, as by tsc. What differs there too: a file that is a
        // script for the project is a module for the build, and a package is read by its source for a build. A warning is as
        // the build sees it: in a run of tests each would ask anew.
        let files = loaded.project(project).loaded.files();
        let brings_declarations = files.brings_declarations();
        let type_errors_warn = self.options.aot.type_errors_warn;
        let held_in_memory = &self.options.load.in_memory_files;
        let read_texts_of_build = || {
            let held = held_in_memory.iter();
            let held = held.map(|(path, text)| (driver::host::from_native(path), text.clone()));
            let given = files.compiled_files().iter().filter_map(|&file| {
                let path = files.module(file).file_name();
                let is_file_on_disk =
                    parsed_source(files, file).is_some_and(|it| it.plugin_module.is_none());
                (is_file_on_disk && host.is_plugin_source(path))
                    .then(|| (path.to_vec(), host.read_source(path).into_owned()))
            });
            held.chain(given).collect()
        };
        let DecidedProject {
            left_out_bodies,
            unchecked_ranges,
            ..
        } = decided.get(project);
        let unchecked_ranges = match unchecked_ranges {
            Some(ranges) => std::mem::take(&mut *ranges.lock()),
            None => Vec::new(),
        };
        let program = loaded.project(project).loaded;
        let is_own_module = |file: FileId| {
            program.origin(file) == FileOrigin::ProgramSource
                && roles.role(file) == FileRole::Checked
                && files.hir(file).script_for_project.is_none()
                && !left_out_bodies.contains_file(file)
                && parsed_source(files, file).is_some_and(|it| it.plugin_module.is_none())
        };
        let list_own_modules = || {
            let own = files.compiled_files().iter();
            let own = own.filter(|&&file| is_own_module(file));
            own.map(|&file| (files.module(file).file_name().to_vec(), file))
                .collect()
        };
        let is_checked_by_build = |file: FileId, position: u32| {
            let mut ranges = unchecked_ranges.iter();
            !ranges.any(|&(of, start, end)| of == file && (start..end).contains(&position))
        };
        let views = ViewsOfProject {
            read_texts_of_build: &read_texts_of_build,
            is_own_module: &is_own_module,
            list_own_modules: &list_own_modules,
            is_checked_by_build: &is_checked_by_build,
            has_thread_declarations: files.has_thread_declarations(),
        };
        self.keep_what_project_itself_reports(&mut found, &views, |it| {
            let file = it.diagnostic.file;
            brings_declarations
                || it.effect == Effect::StopsBuild && !type_errors_warn
                || REPEATED_NAME_CODES.contains(&it.diagnostic.code)
                || file.is_some_and(|file| files.hir(file).script_for_project.is_some())
        });
        let graph = &bound.projects.get(project).graph;
        let is_named = |file| !graph.is_found_by_computed_names_alone(file);
        let checked_by_project = OnceCell::new();
        warn_of_type_errors_where(&mut found, |file| {
            let find = || program.find_files_checked_by_project(host, is_named);
            !is_named(file) && !checked_by_project.get_or_init(find)[file.idx()]
        });
        self.report_check_diagnostics(found, &checked.incomplete, &packages);
        self.diagnostics.add_load_messages(loaded.messages);

        let mut lowered_units = Vec::with_capacity(checked.lowered.len());
        for (file, lowered) in checked.lowered {
            let Some(lowered) = lowered else {
                if !self.diagnostics.has_errors() {
                    self.diagnostics.add_internal_error(InternalError {
                        stage: Stage::Lower,
                        message: b"a file was not lowered and has no error".to_vec(),
                    });
                }
                continue;
            };
            self.diagnostics.add_buffer(view, lowered.diagnostics);
            if project == ProjectId::Runtime && lowered.queries.closed_cycles != 0 {
                self.circular_runtime_files
                    .push((file, lowered.queries.closed_cycles));
            }
            let statistics = &mut self.statistics;
            statistics.count(StatisticId::FunctionsLowered, lowered.functions_lowered);
            statistics.count(StatisticId::ValuesLowered, lowered.values_lowered);
            let known_helpers = lowered.known_helpers;
            statistics.count(StatisticId::KnownHelperFunctions, known_helpers.functions);
            statistics.count(StatisticId::KnownHelperCalls, known_helpers.calls);
            statistics.count(
                StatisticId::FunctionSourcesReparsed,
                lowered.function_sources_reparsed,
            );
            self.written_function_names
                .extend_from_slice(&lowered.written_function_names);
            lowered_units.push(lowered.unit);
        }
        extend_from_boxes(units, lowered_units, &in_parallel);
    }

    fn threads_to_lower(&self, files: &Files<'_>, files_to_lower: &[FileId]) -> NonZeroUsize {
        const SOURCE_BYTES_PER_THREAD: usize = 256 << 10;
        let texts = files_to_lower.iter();
        let source_bytes: usize = texts.map(|&file| files.hir(file).text.len()).sum();
        let useful = source_bytes.div_ceil(SOURCE_BYTES_PER_THREAD);
        let useful = NonZeroUsize::new(useful).unwrap_or(NonZeroUsize::MIN);
        match self.options.aot.thread_count {
            Some(_) => self.threads,
            None => self.threads.min(useful),
        }
    }

    /// A build checks under a view of its own: with Bun's declarations where the project names none, with options that it
    /// forces, with every file a module. What it finds there is the program's mistake only if `bun check` finds it too,
    /// under the project's own configuration and the types that it has installed: an error at the same place.
    /// Nothing is asked where the build has found nothing, so a build without an error loads and parses nothing twice.
    ///
    /// An error that only the build's view has can hide a mistake: of two wrong arguments only the first is reported, and a
    /// member that isn't found has a type that fits everywhere, in the files that import it too. So where such an error is
    /// dropped, what `bun check` reports in the program's own modules is reported in its place. Without Bun's declarations
    /// `bun check` also reports what only comes of their absence, so only an error that it still reports once it is given
    /// them counts.
    fn keep_what_project_itself_reports(
        &self,
        diagnostics: &mut Vec<BuildDiagnostic>,
        views: &ViewsOfProject<'_>,
        is_seen_otherwise_by_project: impl Fn(&BuildDiagnostic) -> bool,
    ) {
        let read_texts_of_build = views.read_texts_of_build;
        let is_asked = |it: &BuildDiagnostic| {
            let is_about_types = match it.diagnostic.class {
                DiagnosticClass::Semantic
                | DiagnosticClass::MissingDeclaration
                | DiagnosticClass::Style => true,
                DiagnosticClass::TypeScriptGrammar => {
                    REPEATED_NAME_CODES.contains(&it.diagnostic.code)
                }
                _ => false,
            };
            is_about_types
                && matches!(it.effect, Effect::StopsBuild | Effect::Warns)
                && !it.diagnostic.path.is_empty()
                && is_seen_otherwise_by_project(it)
        };
        let asked = diagnostics.iter().filter(|it| is_asked(it));
        let mut paths: Vec<Vec<u8>> = asked.map(|it| it.diagnostic.path.clone()).collect();
        if paths.is_empty() {
            return;
        }
        paths.shared_sort();
        paths.dedup();
        let has_no_extension = |path: &&Vec<u8>| bun_paths::extension(path).is_empty();
        let script_kinds: Vec<(Vec<u8>, driver::ScriptKind)> = (paths.iter())
            .filter(has_no_extension)
            .map(|path| (path.clone(), driver::ScriptKind::Ts))
            .collect();
        // tsc knows no condition "aot": of a package that offers its source to a build it reads the declarations. A package that
        // has none is `any` to tsc, so nothing could be asked about a use of it: its source is read there too.
        let conditions = self.options.code.custom_conditions.iter();
        let conditions: Vec<Box<[u8]>> = conditions.map(|it| it[..].into()).collect();
        let promised_types = || {
            let path = runtime_types::PROMISED_TYPES_PATH.to_vec();
            (path, runtime_types::PROMISED_TYPES.to_vec())
        };
        let read_texts_of_build = || {
            let mut texts = read_texts_of_build();
            texts.extend([promised_types()]);
            texts.extend(views.has_thread_declarations.then(|| {
                let path = THREAD_DECLARATIONS_PATH.to_vec();
                (path, runtime_types::thread_declarations().to_vec())
            }));
            texts
        };
        let request = driver::Request {
            cwd: &self.options.code.working_directory,
            project: self.options.code.tsconfig_override.as_deref(),
            listed_projects: None,
            build: false,
            errors: &[],
            paths: &paths,
            are_entry_points: false,
            script_kinds: &script_kinds,
            script_kinds_by_extension: &[],
            conditions: &conditions,
            compiler_options: &[],
            threads: self.threads.get(),
            libs: self.options.typescript_libs,
            progress: None,
            order: 1,
            plan_options: driver::PlanOptions {
                checks_only_requested_paths: true,
                takes_defaults_of_tsc: true,
                takes_aot_sources_last: true,
                shares_every_file: true,
                declarations_of_last_resort: Some(runtime_types::PROMISED_TYPES_PATH),
                has_thread_declarations: views.has_thread_declarations,
                ..Default::default()
            },
            stops_like_tsc: false,
            uses_typescript_wording: false,
            after_file: None,
        };
        // Which error a mistake gets depends on the types in sight (a suggestion, the number of overloads), and the two views
        // differ in those. That a name is not found says nothing of another error at its place.
        let place_of = |it: &driver::Diagnostic| {
            let is_about_name = driver::says_that_name_is_not_found(it.code);
            let is_style = it.class == DiagnosticClass::Style;
            (it.path.clone(), it.start, is_about_name, is_style)
        };
        // Nothing can be asked about a file that `bun check` does not find (a plugin may have made it), nor about one where an
        // import of the program's own file fails for want of its extension, under `node16`: what that brings is `any` there,
        // and tsc refuses such a program.
        let needs_extension = |it: &&driver::Diagnostic| matches!(it.code, 2834 | 2835);
        // What a dropped error can hide is a mistake in the types. What `bun check` says of the project's files and of tsc's output is none.
        let can_be_mistake = |it: &&driver::Diagnostic| {
            it.class == DiagnosticClass::Semantic && matches!(place_of(it), (.., false, false))
        };
        type Places = FxHashSet<(Vec<u8>, u32, bool, bool)>;
        // By file: where an error about something other than a name starts, and the furthest end of those up to it.
        let mut spans: FxHashMap<Vec<u8>, Vec<(u32, u32)>> = FxHashMap::default();
        let mut reported_by_project: Vec<driver::Diagnostic> = Vec::new();
        let provided = driver::host::Provided {
            already_read: read_texts_of_build(),
            ..Default::default()
        };
        let (reported, unasked): (Places, FxHashSet<Vec<u8>>) =
            driver::check_provided_then(&request, provided, |report| {
                let reported = report.diagnostics.iter();
                let errors = reported.filter(|it| it.category == driver::Category::Error);
                for it in errors.clone() {
                    if let (path, _, false, false) = place_of(it) {
                        spans.entry(path).or_default().push((it.start, it.end));
                    }
                }
                reported_by_project.extend(errors.clone().filter(can_be_mistake).cloned());
                let unasked = errors.clone().filter(needs_extension).map(|it| &it.path);
                let not_found = (report.files_checked < paths.len()).then_some(&paths);
                let unasked = unasked
                    .chain(not_found.into_iter().flatten())
                    .cloned()
                    .collect();
                (errors.map(place_of).collect(), unasked)
            });
        for spans in spans.values_mut() {
            spans.sort_numbers();
            let mut furthest = 0;
            for (_, end) in spans {
                furthest = furthest.max(*end);
                *end = furthest;
            }
        }
        // In a build every file is a module, so it does not find a name that scripts of the project share. `bun check` finds it
        // and says what is wrong with its use: an error that holds the name.
        let is_held = |found: &driver::Diagnostic| {
            let Some(spans) = spans.get(&found.path) else {
                return false;
            };
            let until = spans.partition_point(|&(start, _)| start <= found.start);
            until > 0 && found.end <= spans[until - 1].1
        };
        let mut has_dropped_error = false;
        diagnostics.retain(|it| {
            let found = &it.diagnostic;
            let is_kept = !is_asked(it)
                || unasked.contains(&found.path)
                || reported.contains(&place_of(found))
                || place_of(found).2 && is_held(found);
            // A name that the build doesn't find and the project does is one that only the DOM declares. The build knows nothing
            // of its type, so it misses a wrong use of one.
            has_dropped_error |= !is_kept
                && it.effect == Effect::StopsBuild
                && !place_of(found).2
                && found.file.is_some_and(views.is_own_module);
            is_kept
        });
        if !has_dropped_error {
            return;
        }
        let own_modules = (views.list_own_modules)();
        let mut others: Vec<Vec<u8>> = own_modules.keys().cloned().collect();
        others.retain(|path| paths.binary_search(path).is_err());
        others.shared_sort();
        if !others.is_empty() {
            let provided = driver::host::Provided {
                already_read: read_texts_of_build(),
                ..Default::default()
            };
            let request = driver::Request {
                paths: &others,
                ..request
            };
            driver::check_provided_then(&request, provided, |report| {
                let reported = report.diagnostics.iter();
                let errors = reported.filter(|it| it.category == driver::Category::Error);
                reported_by_project.extend(errors.filter(can_be_mistake).cloned());
            });
        }
        let lacks_extension: FxHashSet<Vec<u8>> = (reported_by_project.iter())
            .filter(needs_extension)
            .map(|it| it.path.clone())
            .collect();
        let kept: Places = (diagnostics.iter().map(|it| place_of(&it.diagnostic))).collect();
        reported_by_project.retain(|it| {
            !kept.contains(&place_of(it))
                && !unasked.contains(&it.path)
                && !lacks_extension.contains(&it.path)
                && (own_modules.get(&it.path))
                    .is_some_and(|&file| (views.is_checked_by_build)(file, it.start))
        });
        if reported_by_project.is_empty() {
            return;
        }
        let candidates = reported_by_project.iter().map(|it| it.path.clone());
        let mut candidates: Vec<Vec<u8>> = candidates.collect();
        candidates.shared_sort();
        candidates.dedup();
        let mut already_read = read_texts_of_build();
        already_read.extend(runtime_types::read_all());
        let provided = driver::host::Provided {
            already_read,
            ..Default::default()
        };
        let request = driver::Request {
            paths: &candidates,
            // The libraries are the build's: without a configuration file they don't have the DOM.
            plan_options: driver::PlanOptions {
                type_root_of_last_resort: Some(runtime_types::TYPE_ROOT),
                takes_defaults_of_tsc: false,
                ..request.plan_options
            },
            ..request
        };
        let reported_with_bun_types: Places =
            driver::check_provided_then(&request, provided, |report| {
                let reported = report.diagnostics.iter();
                let errors = reported.filter(|it| it.category == driver::Category::Error);
                errors.map(place_of).collect()
            });
        for found in reported_by_project {
            if reported_with_bun_types.contains(&place_of(&found)) {
                let file = own_modules.get(&found.path).copied();
                diagnostics.push(BuildDiagnostic {
                    diagnostic: driver::Diagnostic { file, ..found },
                    effect: Effect::StopsBuild,
                });
            }
        }
    }

    fn report_check_diagnostics(
        &mut self,
        mut diagnostics: Vec<BuildDiagnostic>,
        incomplete: &[Incomplete],
        packages: &InstalledPackages<'_>,
    ) {
        if self.options.aot.type_errors_warn {
            for reported in &mut diagnostics {
                if reported.effect == Effect::StopsBuild
                    && reported.diagnostic.class != DiagnosticClass::EarlyError
                {
                    reported.effect = Effect::Warns;
                }
            }
        }
        let is_of_dependency =
            |reported: &BuildDiagnostic| reported.effect == Effect::WithdrawsTrust;
        match self.options.aot.dependency_type_errors {
            DependencyTypeErrors::NotChecked => {}
            DependencyTypeErrors::Listed => {
                for reported in diagnostics.iter_mut().filter(|it| is_of_dependency(it)) {
                    reported.effect = Effect::StopsBuild;
                }
            }
            DependencyTypeErrors::Counted => {
                let (of_dependencies, own): (Vec<_>, Vec<_>) =
                    diagnostics.into_iter().partition(is_of_dependency);
                diagnostics = own;
                let file_count = self
                    .diagnostics
                    .add_dependency_type_errors(&of_dependencies, packages);
                let id = StatisticId::DependencyFilesNotVerified;
                self.statistics.count(id, file_count as u64);
            }
        }
        self.diagnostics
            .add_build_diagnostics(Stage::Check, diagnostics);
        self.diagnostics.add_incomplete_files(incomplete);
    }

    pub(crate) fn lowering_options(&self) -> LoweringOptions {
        LoweringOptions {
            platform: self.platform,
            embeds_function_source: self.options.aot.embeds_function_source,
            reparses_function_sources: self.options.reads_back_what_it_writes(),
            removable: self.options.removable,
            minifies_identifiers: self.options.minifies_identifiers,
            minifies_whitespace: self.options.minifies_whitespace,
            obfuscates: self.options.aot.hides_names(),
            lists_names_in_map: self.options.aot.obfuscates,
            counts_executions: self.options.aot.counts_executions,
            runs_tests: self.options.load.runs_tests(),
            divides_small_files: self.options.aot.lowers_small_files_in_parts,
            uses_threads: self.uses_js_threads(),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_lowering_inputs<R>(
        &self,
        loaded: &LoadedBuild<'_, '_>,
        bound: &BoundBuild,
        project: ProjectId,
        roles: &RoleDecision,
        then: impl FnOnce(&LoweringInputs<'_>) -> R,
    ) -> R {
        let left_out = FxHashSet::default();
        self.with_inputs_for_reached_code(loaded, bound, project, roles, left_out, then)
    }

    fn with_inputs_for_reached_code<R>(
        &self,
        loaded: &LoadedBuild<'_, '_>,
        bound: &BoundBuild,
        project: ProjectId,
        roles: &RoleDecision,
        left_out_functions: FxHashSet<FunctionRef>,
        then: impl FnOnce(&LoweringInputs<'_>) -> R,
    ) -> R {
        let (mut then, mut result) = (Some(then), None);
        let left_out = left_out_functions;
        self.create_inputs_for_reached_code(
            loaded,
            bound,
            project,
            roles,
            left_out,
            &mut |inputs| {
                let then = then.take().expect("the inputs are created once");
                result = Some(then(inputs));
            },
        );
        result.expect("the inputs are created once")
    }

    fn create_inputs_for_reached_code(
        &self,
        loaded: &LoadedBuild<'_, '_>,
        bound: &BoundBuild,
        project: ProjectId,
        roles: &RoleDecision,
        left_out_functions: FxHashSet<FunctionRef>,
        then: &mut dyn FnMut(&LoweringInputs<'_>),
    ) {
        let loaded_project = loaded.project(project);
        let bound_project = bound.projects.get(project);
        let (files, sources) = (loaded_project.loaded.files(), &loaded_project.sources);
        let mut file_inputs = collect_file_inputs(files, sources);
        let runs_tests = self.options.load.runs_tests();
        for demotion in &roles.demoted {
            let file = demotion.file;
            if roles.has_early_error(file)
                && !may_fail_where_loaded(project, runs_tests, &bound_project.graph, file)
                && loaded_project.loaded.origin(file) != FileOrigin::EvaluatedText
            {
                file_inputs[file.idx()] = None;
            }
        }
        let names_created_on_exports = NamesCreatedOnExports::collect(
            files,
            &bound_project.graph,
            &file_inputs,
            &self.parallel_runner(),
        );
        let mut library_functions = LibraryFunctions::compute(files, &file_inputs, sources);
        library_functions.leave_out(left_out_functions);
        library_functions.leave_out_declarations(bound_project.left_out.declarations.clone());
        let erases_types = self.options.aot.erases_types && project == ProjectId::Application;
        let lowering_roles = roles_for_lowering(&roles.roles, files, erases_types);
        let may_replace_evaluators = project == ProjectId::Application
            && may_replace_evaluators(files, loaded.can_load_code_at_run_time());
        let library = Library {
            project: LinkedProject {
                files: loaded.project(ProjectId::Runtime).loaded.files(),
                graph: &bound.projects.runtime.graph,
                builtin_names: loaded.builtin_names,
                platform: self.platform,
                library: None,
                known_helpers: None,
                may_replace_evaluators: false,
                classes_passed_to_mixins: None,
            },
            sources: &loaded.project(ProjectId::Runtime).sources,
        };
        let linked_project = LinkedProject {
            files,
            graph: &bound_project.graph,
            builtin_names: loaded.builtin_names,
            platform: self.platform,
            library: match project {
                ProjectId::Application => Some(&library),
                ProjectId::Runtime => None,
            },
            known_helpers: Some(&bound_project.known_helpers),
            may_replace_evaluators,
            classes_passed_to_mixins: None,
        };
        let mut classes_passed_to_mixins =
            ClassesPassedToMixins::find(&linked_project, &self.parallel_runner());
        files.refer_to_files_beside_imports(classes_passed_to_mixins.take_files_referred_to());
        let linked_project = LinkedProject {
            classes_passed_to_mixins: Some(&classes_passed_to_mixins),
            ..linked_project
        };
        let unreached_files: &[FileId] = match project {
            ProjectId::Application => &[],
            ProjectId::Runtime => &self.unreached_runtime_files,
        };
        let is_in_dependency = |file: &FileId| {
            matches!(
                loaded_project.loaded.origin(*file),
                FileOrigin::DependencySource | FileOrigin::DependencyJavaScript
            )
        };
        let compiled = files.compiled_files().iter().copied();
        let mut files_of_dependencies: Vec<FileId> = compiled.filter(is_in_dependency).collect();
        files_of_dependencies.sort_numbers();
        let mut lowered_files = file_inputs.iter().flatten();
        let makes_registries = project == ProjectId::Application
            && (loaded.can_load_code_at_run_time()
                || lowered_files.any(|file| {
                    file.makes_registries()
                        || file.builtins.mentions_evaluator()
                        || file.builtins.loads_unknown_modules()
                }));
        let in_parallel = self.parallel_runner();
        let reads_source_paths =
            project == ProjectId::Application && reads_source_paths(files, sources, &in_parallel);
        let may_have_plugins = project == ProjectId::Application
            && !self.options.load.runs_tests()
            && crate::load::contents::load_names::names_plugin(files);
        if reads_source_paths {
            sources.note_source_paths_at_run_time();
        }
        let arena = files.atoms.session().arena();
        let page_manifests: Vec<(FileId, &DataValue<'_>)> = (bound_project.page_manifests.iter())
            .map(|(page, manifest)| {
                let manifest = parse_json(manifest, arena, &files.atoms);
                (*page, manifest.expect("the manifest of a page is JSON"))
            })
            .collect();
        then(&LoweringInputs {
            roles: &lowering_roles,
            builtin_types: &bound_project.builtin_types,
            named_values: &linked_project,
            builtin_names: loaded.builtin_names,
            sources,
            modules: &bound_project.graph,
            unreached_files,
            files_of_dependencies: &files_of_dependencies,
            library_functions: &library_functions,
            known_helpers: &bound_project.known_helpers,
            commonjs_exports: bound_project.graph.commonjs(),
            names_created_on_exports: &names_created_on_exports,
            files: &file_inputs,
            makes_registries,
            page_manifests: &page_manifests,
            reads_source_paths,
            may_have_plugins,
            may_replace_evaluators,
            replaced_builtins: &loaded.contents.replaced_builtins,
            fixed_builtins: &loaded.contents.fixed_builtins,
            names_added_to_builtins: &loaded.contents.names_added_to_builtins,
            limits: &self.limits,
            options: self.lowering_options(),
            said_types: &SaidTypes::default(),
            alias_mentions: &AliasMentions::new(files.modules.len()),
        });
    }
}

fn reads_source_paths(files: &Files<'_>, sources: &Sources, in_parallel: InParallel<'_>) -> bool {
    let reads_source_path = |file: FileId| {
        if !sources.has_source_path(file) {
            return false;
        }
        let decisions = &files.analysis(file).decisions;
        let asks_for_file_names = parsed_source(files, file).is_some_and(|it| {
            (it.builtins.mentioned()).contains(&BuiltinId::NodeModule_resolveFilename)
        });
        let mut names = files.bound(file).ident_bindings().iter();
        let mut sites = files.analysis(file).import_sites.iter();
        asks_for_file_names || names.any(|&(name, binding)| {
            matches!(
                binding,
                Binding::CommonJs(CommonJsVariable::Filename | CommonJsVariable::Dirname)
            ) && !decisions.is_dead_expr(name)
        }) || sites.any(|site| {
            matches!(site.kind, ImportSiteKind::RequireResolve(call) if !decisions.is_dead_expr(call))
        })
    };
    let is_found = AtomicBool::new(false);
    let chunks: Vec<&[FileId]> = files.compiled_files().chunks(256).collect();
    in_parallel(chunks.len(), &|chunk| {
        let mut files = chunks[chunk].iter();
        if !is_found.load(Ordering::Relaxed) && files.any(|&file| reads_source_path(file)) {
            is_found.store(true, Ordering::Relaxed);
        }
    });
    is_found.into_inner()
}

pub(super) fn may_fail_where_loaded(
    project: ProjectId,
    runs_tests: bool,
    graph: &ModuleGraph,
    file: FileId,
) -> bool {
    project == ProjectId::Application
        && (runs_tests
            || graph.is_found_by_computed_names_alone(file)
            || graph.is_module_form(file))
}

pub(crate) fn find_files_to_lower(
    compiled_files: &[FileId],
    roles: &RoleDecision,
    may_fail_where_loaded: impl Fn(FileId) -> bool,
) -> Vec<FileId> {
    let files = compiled_files.iter().copied();
    files
        .filter(|&file| !roles.has_early_error(file) || may_fail_where_loaded(file))
        .collect()
}

fn find_first_reported_early_errors(roles: &RoleDecision) -> Vec<(FileId, u32)> {
    let reported = (0u32..).zip(&roles.diagnostics);
    let early = reported.filter(|(_, it)| it.diagnostic.class == DiagnosticClass::EarlyError);
    let mut first: Vec<(FileId, u32)> = early
        .filter_map(|(at, it)| Some((it.diagnostic.file?, at)))
        .collect();
    first.sort_numbers();
    first.dedup_by_key(|entry| entry.0);
    first
}

fn find_files_nested_too_deeply(files: &Files<'_>, roles: &RoleDecision) -> Vec<FileId> {
    let nested_too_deeply = (roles.incomplete.iter()).filter(|it| !is_fault_of_compiler(it));
    let paths: FxHashSet<&[u8]> = nested_too_deeply.map(|it| &it.path[..]).collect();
    if paths.is_empty() {
        return Vec::new();
    }
    let compiled = files.compiled_files().iter().copied();
    let mut found: Vec<FileId> = compiled
        .filter(|&file| paths.contains(files.module(file).file_name()))
        .collect();
    found.sort_numbers();
    found
}

pub(crate) fn collect_file_inputs<'s>(
    files: &Files<'s>,
    sources: &Sources,
) -> Vec<Option<FileInputs<'s>>> {
    let mut inputs = vec![None; files.modules.len()];
    for &file in files.compiled_files() {
        let source = sources.kind(file).lowering_kind();
        let parsed = parsed_source(files, file);
        inputs[file.idx()] = Some(FileInputs {
            source: source.expect("a compiled file is lowered"),
            builtins: &parsed.expect("freeze checked every payload").builtins,
        });
    }
    inputs
}

fn roles_for_lowering<'r>(
    roles: &'r [FileRole],
    files: &Files<'_>,
    erases_types: bool,
) -> Cow<'r, [FileRole]> {
    let mut erased_roles = Cow::Borrowed(roles);
    if !erases_types {
        return erased_roles;
    }
    for &file in files.compiled_files() {
        if roles[file.idx()] == FileRole::Checked {
            erased_roles.to_mut()[file.idx()] = FileRole::Inferred;
        }
    }
    erased_roles
}

fn drop_reports_on_unloadable_modules(
    files: &Files<'_>,
    graph: &ModuleGraph,
    checked: &mut CheckedProgram<Option<LoweredUnit>>,
) {
    let is_lowered = |file: &FileId| {
        let found = checked.lowered.binary_search_by_key(file, |entry| entry.0);
        found.is_ok_and(|at| checked.lowered[at].1.is_some())
    };
    let lowered: FxHashSet<FileId> = graph.unloadable_files().filter(is_lowered).collect();
    let paths = lowered.iter().map(|&file| files.module(file).file_name());
    let paths: FxHashSet<&[u8]> = paths.collect();
    if !paths.is_empty() {
        checked
            .diagnostics
            .retain(|reported| match reported.diagnostic.file {
                Some(file) => !lowered.contains(&file),
                None => !paths.contains(&reported.diagnostic.path[..]),
            });
    }
}

fn warn_of_type_errors_where(
    diagnostics: &mut [BuildDiagnostic],
    is_found: impl Fn(FileId) -> bool,
) {
    for reported in diagnostics {
        if reported.effect == Effect::StopsBuild
            && reported.diagnostic.class != DiagnosticClass::EarlyError
            && reported.diagnostic.file.is_some_and(&is_found)
        {
            reported.effect = Effect::Warns;
        }
    }
}

fn thrown_at_load(unit: &Option<LoweredUnit>) -> Option<&[u8]> {
    unit.as_ref()?.thrown_at_load.as_deref()
}

fn drop_errors_of_modules_that_throw(
    files: &Files<'_>,
    roles: &mut RoleDecision,
    checked: &mut CheckedProgram<Option<LoweredUnit>>,
) {
    let lowered = checked.lowered.iter();
    let throwing = lowered.filter(|(_, unit)| thrown_at_load(unit).is_some());
    let throwing: Vec<FileId> = throwing.map(|entry| entry.0).collect();
    if throwing.is_empty() {
        return;
    }
    let throws = |file: FileId| throwing.binary_search(&file).is_ok();
    let is_kept = |reported: &BuildDiagnostic| {
        reported.effect != Effect::StopsBuild || !reported.diagnostic.file.is_some_and(throws)
    };
    roles.diagnostics.retain(is_kept);
    checked.diagnostics.retain(is_kept);
    let paths = throwing.iter().map(|&file| files.module(file).file_name());
    let paths: FxHashSet<&[u8]> = paths.collect();
    let is_kept = |file: &Incomplete| !paths.contains(&file.path[..]) || is_fault_of_compiler(file);
    roles.incomplete.retain(is_kept);
    checked.incomplete.retain(is_kept);
}

fn is_fault_of_compiler(file: &Incomplete) -> bool {
    let mut reported = Diagnostics::new();
    reported.add_incomplete_files(core::slice::from_ref(file));
    reported.has_internal_errors()
}

fn incomplete_record_of(files: &Files<'_>, file: FileId) -> Incomplete {
    let hir = files.hir(file);
    Incomplete {
        path: files.module(file).file_name().to_vec(),
        because: match hir.ran_out_of_stack {
            true => IncompleteBecause::NestedTooDeeply { at: None },
            false => IncompleteBecause::OutOfStack {
                deepest_nesting: hir.deepest_nesting(),
            },
        },
    }
}

fn is_well_formed(files: &Files<'_>, file: FileId) -> bool {
    let (hir, bound) = (files.hir(file), files.bound(file));
    let mut classes = bound.class_symbol.iter();
    syntax_errors_of(hir).next().is_none()
        && !hir.ran_out_of_stack
        && !classes.any(|&it| it.is_some() && bound.symbol(it).name == known::missing)
}

fn with_position(mut sentence: Vec<u8>, (line, column): (u32, u32)) -> Vec<u8> {
    sentence.extend_from_slice(format!(" ({line}:{column})").as_bytes());
    sentence
}

fn finish_lowered_file(
    keys: &KeyContext<'_>,
    lowered: LoweredFile,
    in_parallel: InParallel<'_>,
) -> LoweredUnit {
    let LoweredFile {
        fragment,
        diagnostics,
        queries,
        known_helpers,
        function_sources_reparsed,
        written_function_names,
    } = lowered;
    let functions = fragment.functions.iter().map(|(_, function)| function);
    let (mut functions_lowered, mut values_lowered) = (0, 0);
    for function in functions.filter(|it| it.role != FunctionRole::Signature) {
        functions_lowered += 1;
        values_lowered += u64::from(function.body.value_count);
    }
    LoweredUnit {
        unit: Box::new(LinkUnit::new(keys, fragment, in_parallel)),
        diagnostics,
        queries,
        functions_lowered,
        values_lowered,
        known_helpers,
        function_sources_reparsed,
        written_function_names,
        thrown_at_load: None,
    }
}
