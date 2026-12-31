mod imported_constants;
mod only_imported;

use self::imported_constants::{NamesLookedUp, fold_files_that_import_constants_again};
use self::only_imported::{
    LoadedBy, add_both_module_forms, find_file_of_kind_that_loader_decides, find_files_of_program,
    forget_files_that_another_loader_reads, leave_out_guesses_that_decide_formats,
    let_all_guesses_go, program_rules_out_guesses,
};
use super::code_barrels::{
    BarrelRequests, NOT_LOADED, erase_imports_not_followed, erase_waiting_sites,
};
use super::code_file::{
    LoadInputs, analyze_code_file_again, finish_code_file, import_meta_main, is_finished_later,
    load_code_file,
};
use super::code_finish::find_answers_so_far;
use super::code_imports::files_of;
use super::code_load::{CodeEntry, CodeTarget, LoadKey, ParsedCodeFile, SharedTypeSite};
use super::code_types::predicted_type_files;
use super::*;
use crate::file_analysis::{AnalyzedAgainFrom, FileAnalysis, FileInputs};
use crate::fold::StoredByMocks;
use crate::hir_from_data::{DataValue, HostValue};
use crate::import_sites::{
    ImportSiteKind, ImportSpecifier, TextsOfFile, find_texts_of_exports,
    is_module_that_reaches_modules, reaches_modules_unnamed, touches_export,
    write_from_other_folder, write_question_where_file_lies, write_start_from_other_folder,
};
use crate::module_format::ModuleFormat;
use crate::resolve::{
    CaseSensitivity, CodeHost, CodeRead, DeclaredSideEffects, EnclosingPackage, FinishedFile,
    HostPayload, ParsedFile, TranspileSettings, basename, is_declaration_file_name,
};
use bun_threading::guarded::GuardedLock;
use bun_threading::{Condvar, Mutex};
use std::collections::VecDeque;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const READ_BATCH_SIZE: usize = 16;
const MAX_READY_TEXTS: usize = 256;
const MAX_PLUGIN_READERS: usize = 64;

type ParsedSlot<'s, 'r> = Guarded<Option<Box<ParsedCodeFile<'s, 'r>>>>;

struct EntryUpdate<'s, 'r> {
    key: LoadKey<'r>,
    role: FileRole,
    predicted_type_files: Vec<(&'r [u8], bool)>,
    payload: Option<HostPayload>,
    settings: Option<&'s TranspileSettings>,
    package: Option<EnclosingPackage<'s>>,
    side_effects: DeclaredSideEffects<'s>,
}

type LockedState<'w, 's, 'r> = GuardedLock<'w, WalkState<'s, 'r>, Mutex>;

struct WalkedFile<'s, 'r> {
    target: CodeTarget<'r>,
    parsed: Option<Box<ParsedCodeFile<'s, 'r>>>,
    targets: Vec<u32>,
    stored_by_mocks: StoredByMocks<'s>,
    loaded_by: LoadedBy,
    imported_requires: Vec<ImportedRequire>,
    imported_constants: Vec<ImportedConstant>,
    texts_of_data_files: Vec<TextOfDataFile>,
    imported_file_changers: Vec<ImportedFileChanger>,
    texts_of_other_files: Vec<TextOfOtherFile>,
    exports_that_others_touch: Vec<Atom>,
    reaches_modules_unnamed: Option<bool>,
    foldings_with_constants: u32,
    version: u32,
    depth: u32,
}

struct FileToRevisit<'s, 'r> {
    index: u32,
    loaded: Box<ParsedCodeFile<'s, 'r>>,
    analyzed_again_from: Option<AnalyzedAgainFrom>,
}

struct CopiedLoadInputs<'s> {
    stored_by_mocks: StoredByMocks<'s>,
    is_only_imported: bool,
    imported_requires: Vec<ImportedRequire>,
    imported_constants: Vec<ImportedConstant>,
    texts_of_data_files: Vec<TextOfDataFile>,
    imported_file_changers: Vec<ImportedFileChanger>,
    texts_of_other_files: Vec<TextOfOtherFile>,
    exports_that_others_touch: Vec<Atom>,
}

impl<'s> CopiedLoadInputs<'s> {
    fn as_load_inputs(&self) -> LoadInputs<'_, 's> {
        LoadInputs {
            stored_by_mocks: self.stored_by_mocks,
            is_only_imported: self.is_only_imported,
            imported_requires: &self.imported_requires,
            imported_constants: &self.imported_constants,
            texts_of_data_files: &self.texts_of_data_files,
            imported_file_changers: &self.imported_file_changers,
            texts_of_other_files: &self.texts_of_other_files,
            exports_that_others_touch: &self.exports_that_others_touch,
        }
    }
}

impl<'s, 'r> WalkedFile<'s, 'r> {
    fn code_targets(&self) -> &[CodeTarget<'r>] {
        match &self.parsed {
            Some(parsed) => &parsed.code.targets,
            None => &[],
        }
    }

    fn copy_load_inputs(&self) -> CopiedLoadInputs<'s> {
        CopiedLoadInputs {
            stored_by_mocks: self.stored_by_mocks,
            is_only_imported: self.loaded_by.is_import_alone(),
            imported_requires: self.imported_requires.clone(),
            imported_constants: self.imported_constants.clone(),
            texts_of_data_files: self.texts_of_data_files.clone(),
            imported_file_changers: self.imported_file_changers.clone(),
            texts_of_other_files: self.texts_of_other_files.clone(),
            exports_that_others_touch: self.exports_that_others_touch.clone(),
        }
    }
}

#[derive(Default)]
struct PluginReadTimes {
    queued: Option<(Duration, Duration)>,
    underway: usize,
    last_answer: Duration,
    without_files: Duration,
    waited: Duration,
}

impl PluginReadTimes {
    fn note_queued(&mut self, now: Duration) {
        if self.underway == 0 && self.queued.is_some() {
            self.without_files += now.saturating_sub(self.last_answer);
        }
        self.underway += 1;
        let first = self.queued.map_or(now, |(first, _)| first);
        self.queued = Some((first, now));
    }

    fn note_answered(&mut self, asked: Duration, now: Duration) {
        self.underway -= 1;
        self.last_answer = now;
        self.waited += now.saturating_sub(asked);
    }
}

/// What has happened to a file that is added.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Revision {
    Analyzed,
    /// Only `finish_code_file` has run.
    Finished,
}

#[derive(Default)]
struct ImportersOfRequires {
    scanned_again: Option<Vec<u32>>,
    by_exporter: Option<FxHashMap<u32, Vec<u32>>>,
}

#[derive(Copy, Clone, PartialEq, Eq, Default)]
enum Progress {
    #[default]
    Running,
    /// Nothing is left to do in this round.
    Drained,
    /// No round follows.
    Finished,
}

#[derive(Default)]
struct WalkState<'s, 'r> {
    files: Vec<WalkedFile<'s, 'r>>,
    index_of: FxHashMap<LoadKey<'r>, u32>,
    found: Vec<u32>,
    own_to_read: VecDeque<u32>,
    to_read: VecDeque<u32>,
    to_read_by_plugin: VecDeque<u32>,
    plugin_readers: usize,
    idle_plugin_readers: usize,
    pending_assets: Vec<u32>,
    background_reads_disabled: bool,
    early_loaders: usize,
    asleep: usize,
    has_plugin_reader: bool,
    progress: Progress,
    ready: VecDeque<(u32, Cow<'static, [u8]>)>,
    deferred: Vec<u32>,
    in_progress: usize,
    to_revisit: Vec<FileToRevisit<'s, 'r>>,
    barrels: BarrelRequests,
    has_exported_requires: bool,
    importers_of_requires: ImportersOfRequires,
    has_exported_file_changers: bool,
    names_looked_up: NamesLookedUp<'r>,
    unfinished: Vec<u32>,
    askers_of_data_files: Vec<u32>,
    askers_of_other_files: Vec<u32>,
    askers_of_own_exports: Vec<u32>,
    askers_for_main_module: Vec<u32>,
    files_read_by_plugins: usize,
    time_loading: Duration,
    longest_load: (Duration, Duration, usize),
    time_asleep: Duration,
    last_read: Duration,
    plugin_reads: PluginReadTimes,
    found_by_time: Vec<u32>,
    deepest: u32,
    depths_read_by_plugins: Option<(u32, u32)>,
    /// Files with what they loaded before they were analyzed again, if the host `notes_unreached_files()`.
    targets_before: Option<Vec<(u32, u32)>>,
    /// As `CodeHost::note_value_source()` gets them.
    value_sources: Option<Vec<(u32, u32)>>,
}

impl WalkState<'_, '_> {
    fn has_idle_threads(&self) -> bool {
        let waiting = self.own_to_read.len() + self.to_read.len() + self.ready.len();
        waiting <= self.asleep && self.in_progress > 0
    }

    fn has_files_to_read(&self) -> bool {
        !self.own_to_read.is_empty() || !self.to_read.is_empty()
    }

    fn take_files_to_read(&mut self) -> Vec<u32> {
        let queue = match self.own_to_read.is_empty() {
            true => &mut self.to_read,
            false => &mut self.own_to_read,
        };
        let count = queue.len().min(READ_BATCH_SIZE);
        queue.drain(..count).collect()
    }
}

struct CodeWalk<'c, 'a, 's: 'r, 'r> {
    context: &'c CodeLoadContext<'a, 's, 'r>,
    spawn_background_readers: SpawnBackgroundReaders<'c>,
    early_prefetch: &'c OnceLock<Prefetch<'s, 'r>>,
    state: Guarded<WalkState<'s, 'r>>,
    paths_without_loader: ShardedMap<&'r [u8], ()>,
    has_changed: Condvar,
    has_to_read: Condvar,
    has_to_read_by_plugin: Condvar,
    may_load_early: Condvar,
    began: Instant,
    logs_rounds: bool,
}

type StartPluginReader<'w> = &'w (dyn Fn() -> bool + Sync);
type StartEarlyLoader<'w> = &'w (dyn Fn() + Sync);

#[derive(Copy, Clone)]
struct ThreadStarters<'w> {
    plugin_reader: StartPluginReader<'w>,
    early_loader: StartEarlyLoader<'w>,
}

pub(super) type SpawnBackgroundReaders<'w> = &'w (dyn Fn(Vec<Vec<u8>>) + Sync);

pub(super) const MAX_BACKGROUND_READERS: usize = MAX_PLUGIN_READERS;

impl<'a, 's: 'r, 'r> CodeLoadContext<'a, 's, 'r> {
    pub(super) fn load_code_files(
        &self,
        spawn_background_readers: SpawnBackgroundReaders<'_>,
        early_prefetch: &OnceLock<Prefetch<'s, 'r>>,
        meanwhile: &mut dyn FnMut(),
    ) -> CodeFiles<'s, 'r> {
        let mut walk = CodeWalk {
            context: self,
            spawn_background_readers,
            early_prefetch,
            state: Guarded::new(WalkState {
                targets_before: (self.host.notes_unreached_files()).then(Vec::new),
                value_sources: (self.host.notes_unreached_files()).then(Vec::new),
                ..WalkState::default()
            }),
            paths_without_loader: ShardedMap::default(),
            has_changed: Condvar::new(),
            has_to_read: Condvar::new(),
            has_to_read_by_plugin: Condvar::new(),
            may_load_early: Condvar::new(),
            began: Instant::now(),
            logs_rounds: bun_core::env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true),
        };
        let mut state = walk.state.lock();
        for entry_point in self.entry_points() {
            walk.enqueue(&mut state, entry_point, 0);
        }
        drop(state);
        let mut logged = LoggedSteps::begin(self.host);
        walk.run(meanwhile);
        logged.end("files of code: the walk");

        let mut state = std::mem::take(walk.state.get_mut());
        let mut ordered = None;
        let mut put_in_order = || {
            erase_sites_nothing_asked_for(&mut state);
            if self.host.follows_imports_on_request() {
                for file in &mut state.files {
                    if let Some(parsed) = &mut file.parsed {
                        erase_imports_not_followed(&mut parsed.code, &mut file.targets);
                    }
                }
            }
            import_what_is_required(self, &mut state);
            share_commonjs_modules(self, &mut state);
            ordered = Some(order_files(self, &mut state));
        };
        match early_prefetch.get() {
            Some(prefetch) => prefetch.find_stale_files_while(self.host, &mut put_in_order),
            None => put_in_order(),
        }
        let OrderedFiles {
            mut entries,
            entry_points,
            parsed,
            steps,
        } = ordered.expect("the files were put in order");
        if let Some(targets_before) = state.targets_before.take() {
            note_unreached_files(self.host, &state.files, targets_before);
        }
        let mut value_sources = state.value_sources.take().unwrap_or_default();
        value_sources.shared_sort_unstable();
        value_sources.dedup();
        let path_of = |file: u32| state.files[file as usize].target.key.path;
        for (user, source) in value_sources {
            self.host.note_value_source(path_of(user), path_of(source));
        }
        logged.end("files of code: their order, beside the look for stale files");

        let updates = entries.iter().map(|entry| {
            Guarded::new(EntryUpdate {
                key: entry.key,
                role: entry.role,
                predicted_type_files: Vec::new(),
                payload: None,
                settings: None,
                package: None,
                side_effects: DeclaredSideEffects::Unspecified,
            })
        });
        let updates: Vec<Guarded<EntryUpdate<'s, 'r>>> = updates.collect();
        let copies = CopiesInSession::default();
        let names_to_resolve = |parsed: &ParsedSlot<'s, 'r>| {
            let parsed = parsed.lock();
            parsed
                .as_ref()
                .map_or(0, |it| it.parse.bound.specifiers.len())
        };
        let sizes: Vec<usize> = parsed.iter().map(names_to_resolve).collect();
        let leftovers = Guarded::new(Some((state, steps)));
        let package_depths = Guarded::new(Vec::new());
        let compute_depths_and_free_leftovers = |_: usize| {
            let leftovers = leftovers.lock().take();
            if let Some((_, steps)) = &leftovers {
                *package_depths.lock() =
                    compute_package_depths(self.host, &entries, &entry_points, steps);
            }
        };
        let answer_questions = &mut || {
            parallel_largest_first(self.host, &sizes, &|index| {
                let entry = &entries[index];
                let mut update = updates[index].lock();
                update.key = self.key_of_read_code(entry.key);
                let Some(parsed) = parsed[index].lock().take() else {
                    return;
                };
                update.role = FileRole::of_tree(&parsed.parse.hir);
                copies.copy_to_session(self, entry.key.path, &parsed, &mut update);
                let arena = self.session.arena();
                let (loaded, code, payload) =
                    self.answer_types_question(arena, update.key, *parsed);
                update.payload = payload;
                update.predicted_type_files = predicted_type_files(self.host, &loaded);
                *entry.loaded.lock() = Some(loaded);
                *entry.code.lock() = Some(code);
            });
        };
        self.host
            .parallel_while(1, &compute_depths_and_free_leftovers, answer_questions);
        logged.end("files of code: questions of types");
        let package_depths = std::mem::take(&mut *package_depths.lock());
        for ((entry, mut update), depth) in entries.iter_mut().zip(updates).zip(package_depths) {
            let update = update.get_mut();
            entry.key = update.key;
            entry.role = update.role;
            entry.package_depth = depth;
            entry.predicted_type_files = std::mem::take(&mut update.predicted_type_files);
            entry.payload = update.payload.take();
            entry.settings = update.settings;
            entry.package = update.package;
            entry.side_effects = update.side_effects;
        }

        let keys = entries.iter().map(|entry| entry.key);
        let typed_files_with_other_code = keys
            .filter(|&key| self.is_in_place_of_typed_file(key))
            .map(|key| to_path(key.path, self.case_sensitivity).into_owned())
            .collect();
        CodeFiles {
            session: self.session,
            atoms: self.atoms,
            case_sensitivity: self.case_sensitivity,
            entries,
            entry_points,
            entry_of_file: Vec::new(),
            is_in_types_program: Vec::new(),
            typed_files_with_other_code,
            reads_code_on_request: self.host.follows_imports_on_request(),
        }
    }

    fn canonical_key(&self, key: LoadKey<'r>) -> LoadKey<'r> {
        if self.case_sensitivity == CaseSensitivity::Sensitive {
            return key;
        }
        let path = to_path(key.path, CaseSensitivity::Insensitive);
        match *path == *key.path {
            true => key,
            false => LoadKey {
                path: self.resolver.keep(&path),
                loader: key.loader,
            },
        }
    }

    fn key_of_read_code<'k>(&self, key: LoadKey<'k>) -> LoadKey<'k> {
        if key.loader != HostLoader::default() {
            return key;
        }
        match self.host.loader_of_code_in_place_of_typed_file(key.path) {
            Some(loader) => LoadKey { loader, ..key },
            None => key,
        }
    }

    fn is_types_only_target(&self, key: LoadKey<'_>) -> bool {
        key.loader == HostLoader::default()
            && is_declaration_file_name(key.path)
            && self.host.script_kind(key.path).is_none()
    }
}

impl<'s: 'r, 'r> CodeWalk<'_, '_, 's, 'r> {
    fn enqueue(&self, state: &mut WalkState<'s, 'r>, target: CodeTarget<'r>, depth: u32) -> u32 {
        let context = self.context;
        let path = to_path(target.key.path, context.case_sensitivity);
        let lookup_key = LoadKey {
            path: &path,
            loader: target.key.loader,
        };
        if let Some(&index) = state.index_of.get(&lookup_key) {
            let known = &mut state.files[index as usize].target;
            known.host_module = known.host_module.or(target.host_module);
            known.has_loader_attribute |= target.has_loader_attribute;
            return index;
        }
        let index = state.files.len() as u32;
        let mocks_any_file =
            context.inputs.code.mocks_any_file || state.names_looked_up.mocks_any_file();
        state.files.push(WalkedFile {
            target,
            parsed: None,
            targets: Vec::new(),
            stored_by_mocks: match mocks_any_file {
                true => StoredByMocks::EveryExport,
                false => StoredByMocks::Nothing,
            },
            loaded_by: LoadedBy::Require,
            imported_requires: Vec::new(),
            imported_constants: Vec::new(),
            texts_of_data_files: Vec::new(),
            imported_file_changers: Vec::new(),
            texts_of_other_files: Vec::new(),
            exports_that_others_touch: Vec::new(),
            reaches_modules_unnamed: None,
            foldings_with_constants: 0,
            version: 0,
            depth,
        });
        if let Some(now) = self.now_if_logged() {
            let tenth = (now.as_millis() / 100) as usize;
            if state.found_by_time.len() <= tenth {
                state.found_by_time.resize(tenth + 1, 0);
            }
            state.found_by_time[tenth] += 1;
            state.deepest = state.deepest.max(depth);
        }
        let key = context.canonical_key(target.key);
        state.index_of.insert(key, index);
        if key.loader == HostLoader::default() {
            self.paths_without_loader.insert_ref(key.path, ());
        }
        if !context.is_types_only_target(target.key) {
            state.found.push(index);
        }
        index
    }

    fn add_parsed_file(
        &self,
        state: &mut WalkState<'s, 'r>,
        index: u32,
        mut parsed: Box<ParsedCodeFile<'s, 'r>>,
        revision: Revision,
    ) {
        let requests = std::mem::take(&mut parsed.code.requests);
        state.has_exported_requires |= !parsed.code.exported_requires.is_empty();
        let analysis = &parsed.code.analyzed.analysis;
        state.has_exported_file_changers |= !analysis.exported_file_changers.is_empty();
        if !analysis.data_file_queries.is_empty() {
            state.askers_of_data_files.push(index);
        }
        if !analysis.other_file_queries.is_empty() || !analysis.own_path_queries.is_empty() {
            state.askers_of_other_files.push(index);
        }
        if !analysis.own_export_queries.is_empty() {
            state.askers_of_own_exports.push(index);
        }
        if analysis.asks_for_main_module {
            state.askers_for_main_module.push(index);
        }
        if revision == Revision::Analyzed {
            state.names_looked_up.note_parsed_file(index, &parsed);
            if is_finished_later(&parsed.code.analyzed.analysis) {
                state.unfinished.push(index);
            }
        }
        let file = &mut state.files[index as usize];
        file.targets = vec![NOT_LOADED; parsed.code.targets.len()];
        file.parsed = Some(parsed);
        file.version += 1;
        if self.context.host.follows_imports_on_request() {
            return self.follow_declaration_files(state, index);
        }
        let mut barrels = std::mem::take(&mut state.barrels);
        barrels.add_parsed_file(index, requests, &mut |file, target| {
            let (file, target) = (file as usize, target as usize);
            let code_target = state.files[file].code_targets()[target];
            let depth = state.files[file].depth + 1;
            let loaded = self.enqueue(state, code_target, depth);
            state.files[file].targets[target] = loaded;
            loaded
        });
        state.barrels = barrels;
    }

    fn follow(&self, state: &mut WalkState<'s, 'r>, file: u32, target: usize) {
        if state.files[file as usize].targets[target] == NOT_LOADED {
            let code_target = state.files[file as usize].code_targets()[target];
            let depth = state.files[file as usize].depth + 1;
            state.files[file as usize].targets[target] = self.enqueue(state, code_target, depth);
        }
    }

    fn follow_declaration_files(&self, state: &mut WalkState<'s, 'r>, file: u32) {
        for target in 0..state.files[file as usize].targets.len() {
            let key = state.files[file as usize].code_targets()[target].key;
            if self.context.is_types_only_target(key) {
                self.follow(state, file, target);
            }
        }
    }

    fn follow_chosen_imports(&self, state: &mut WalkState<'s, 'r>) -> bool {
        let context = self.context;
        if !context.host.follows_imports_on_request() {
            return false;
        }
        let parsed_files = (0u32..).zip(&state.files);
        let parsed_files =
            parsed_files.filter_map(|(index, file)| Some((index, file, file.parsed.as_ref()?)));
        let (indexes, files): (Vec<u32>, Vec<ParsedFile<'_, 's>>) = parsed_files
            .map(|(index, file, parsed)| {
                let file = ParsedFile {
                    file: FinishedFile {
                        path: file.target.key.path,
                        loader: file.target.key.loader,
                        hir: &parsed.parse.hir,
                        bound: &parsed.parse.bound,
                        analysis: &parsed.code.analyzed.analysis,
                        atoms: &context.atoms,
                        resolutions: &parsed.code.resolutions,
                    },
                    payload: parsed.payload.as_ref(),
                    version: file.version,
                };
                (index, file)
            })
            .unzip();
        let chosen = context.host.choose_imports_to_follow(&files);
        drop(files);
        for (position, path) in chosen {
            let file = indexes[position as usize];
            for target in 0..state.files[file as usize].targets.len() {
                let key = state.files[file as usize].code_targets()[target].key;
                if is_same_path(key.path, &path, context.case_sensitivity) {
                    self.follow(state, file, target);
                }
            }
        }
        !state.found.is_empty()
    }

    fn begin_at_found_entry_points(&self, state: &mut WalkState<'s, 'r>) -> bool {
        let context = self.context;
        let Some(find) = context.inputs.finds_entry_points else {
            return false;
        };
        let found = find(&WalkedCode::new(context, state, false));
        let dropped = found.dropped.iter();
        let dropped = dropped.filter_map(|path| context.drop_found_entry_point(path));
        let dropped: Vec<CodeTarget<'r>> = dropped.collect();
        for entry_point in &dropped {
            let index = state.index_of[&context.canonical_key(entry_point.key)];
            drop_parsed_file(state, index);
        }
        let sure = found.named_by.iter();
        let sure = sure.filter(|(_, load)| !load.is_some_and(|load| load.may_be_left_out()));
        let sure: FxHashSet<&[u8]> = sure.map(|(path, _)| &path[..]).collect();
        let named: FxHashSet<&[u8]> = found.named_by.iter().map(|it| &it.0[..]).collect();
        let is_guess = |path: &[u8]| named.contains(path) && !sure.contains(path);
        let mut added: Vec<CodeTarget<'r>> = Vec::new();
        for path in &found.paths {
            match is_guess(path) {
                true => context.hold_back_guess(path),
                false => added.extend(context.add_entry_point(path)),
            }
        }
        let named_for_sure = found.named_by.iter().map(|it| &it.0[..]);
        let named_for_sure = named_for_sure.filter(|path| sure.contains(path));
        added.extend(named_for_sure.filter_map(|path| context.bring_back_entry_point(path)));
        let mut has_learned = false;
        for (path, load) in &found.named_by {
            has_learned |= context.note_load_that_names(path, *load);
        }
        self.begin_at(state, added) || has_learned || !dropped.is_empty()
    }

    fn let_guesses_in(&self, state: &mut WalkState<'s, 'r>) -> bool {
        let context = self.context;
        if !context.holds_back_guesses() {
            return false;
        }
        if let Some(file) = find_file_of_kind_that_loader_decides(context, state) {
            context.let_no_guess_in(Some(&file));
            return false;
        }
        if program_rules_out_guesses(context, state) {
            context.let_no_guess_in(None);
            return false;
        }
        let held_back = context.take_guesses_held_back();
        let added = held_back.iter();
        let added = added.filter_map(|path| context.add_entry_point(path));
        self.begin_at(state, added.collect())
    }

    fn let_guesses_go_that_come_in_part(&self, state: &mut WalkState<'s, 'r>) -> bool {
        let context = self.context;
        let Some(find) = context.inputs.finds_entry_points else {
            return false;
        };
        let entry_points = context.entry_points();
        entry_points.iter().any(|it| context.is_mere_guess(it.key))
            && (program_rules_out_guesses(context, state)
                || find(&WalkedCode::new(context, state, true)).is_more_named)
            && let_all_guesses_go(context, state, None)
    }

    fn begin_at(&self, state: &mut WalkState<'s, 'r>, added: Vec<CodeTarget<'r>>) -> bool {
        let context = self.context;
        for &entry_point in &added {
            self.enqueue(state, entry_point, 0);
        }
        if added.is_empty() {
            return false;
        }
        let was_alone = context.entry_point_count() - added.len() <= 1;
        let may_answer_otherwise = match was_alone {
            true => context.entry_points(),
            false => added,
        };
        for entry_point in may_answer_otherwise {
            let index = state.index_of[&context.canonical_key(entry_point.key)];
            let parsed = state.files[index as usize].parsed.as_ref();
            let folded_with = parsed.map(|it| it.code.analyzed.import_meta_main);
            let is_main = import_meta_main(context, entry_point.key);
            if folded_with.is_some_and(|known| known != is_main) {
                set_import_meta_main(state, index, is_main);
            }
        }
        true
    }

    fn queue_found_files<'w>(
        &'w self,
        mut state: LockedState<'w, 's, 'r>,
        start_plugin_reader: StartPluginReader<'_>,
    ) -> (LockedState<'w, 's, 'r>, usize) {
        if state.found.is_empty() {
            return (state, 0);
        }
        let mut queued = 0;
        let found = std::mem::take(&mut state.found);
        let path_of = |&index: &u32| state.files[index as usize].target.key.path;
        let paths: Vec<&'r [u8]> = found.iter().map(path_of).collect();
        drop(state);
        let host = self.context.host;
        let by_plugin: Vec<bool> = paths
            .iter()
            .map(|path| host.is_read_by_plugin(path))
            .collect();
        let mut state = self.state.lock();
        for ((index, path), is_read_by_plugin) in found.into_iter().zip(paths).zip(by_plugin) {
            if !is_read_by_plugin {
                match strings::contains(path, b"/node_modules/") {
                    true => state.to_read.push_back(index),
                    false => state.own_to_read.push_back(index),
                }
                queued += 1;
                continue;
            }
            state.files_read_by_plugins += 1;
            let loader = state.files[index as usize].target.key.loader;
            if !state.background_reads_disabled && host.can_read_in_background(path, loader) {
                state.pending_assets.push(index);
                continue;
            }
            state.to_read_by_plugin.push_back(index);
            if let Some(now) = self.now_if_logged() {
                state.plugin_reads.note_queued(now);
                let depth = state.files[index as usize].depth;
                let (first, deepest) = state.depths_read_by_plugins.unwrap_or((depth, depth));
                state.depths_read_by_plugins = Some((first, deepest.max(depth)));
            }
            let needs_reader = state.to_read_by_plugin.len() > state.idle_plugin_readers
                && state.plugin_readers < MAX_PLUGIN_READERS;
            if needs_reader && start_plugin_reader() {
                state.plugin_readers += 1;
            } else if state.plugin_readers == 0 {
                self.has_to_read.notify_one();
            } else {
                self.has_to_read_by_plugin.notify_one();
            }
        }
        (state, queued)
    }

    fn run(&self, meanwhile: &mut dyn FnMut()) {
        if self.state.lock().found.is_empty() {
            return;
        }
        let host = self.context.host;
        let threads = host.threads();
        let walk = self;
        std::thread::scope(|scope| {
            let start_plugin_reader = || {
                let thread = std::thread::Builder::new()
                    .stack_size(bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize);
                let started = thread.spawn_scoped(scope, move || {
                    bun_core::Output::Source::configure_named_thread(bun_core::zstr!("Plugin"));
                    walk.read_by_plugin();
                });
                started.is_ok()
            };
            fn start_early_loader<'scope>(
                scope: &'scope std::thread::Scope<'scope, '_>,
                walk: &'scope CodeWalk<'_, '_, '_, '_>,
            ) {
                let thread = std::thread::Builder::new()
                    .stack_size(bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize);
                let _ = thread.spawn_scoped(scope, move || {
                    bun_core::Output::Source::configure_named_thread(bun_core::zstr!("Early Load"));
                    bun_threading::lower_current_thread_priority();
                    walk.load_early(&|| start_early_loader(scope, walk));
                });
            }
            let start_early_loader = || start_early_loader(scope, walk);
            let start = ThreadStarters {
                plugin_reader: &start_plugin_reader,
                early_loader: &start_early_loader,
            };
            drop(self.queue_found_files(self.state.lock(), start.plugin_reader));
            let mut meanwhile = || {
                meanwhile();
                self.allow_early_load(&mut self.state.lock(), start.early_loader);
            };
            let mut process = |steps: LoadSteps| {
                let work = |_| self.work(steps, start);
                host.parallel_while(threads, &work, &mut meanwhile);
                while self.starts_next_round(start.plugin_reader) {
                    host.parallel(threads, &work);
                }
            };
            match host.io_pool() {
                Some(io) => {
                    let _alone = WAITS_ACROSS_POOLS.lock();
                    io.each_while(
                        (),
                        |(), (), _| self.work(LoadSteps::Read, start),
                        &vec![(); io.max_threads()],
                        || process(LoadSteps::Process),
                    );
                }
                None => process(LoadSteps::ReadAndProcess),
            }
        });
    }

    fn starts_next_round(&self, start_plugin_reader: StartPluginReader<'_>) -> bool {
        let context = self.context;
        let mut state = self.state.lock();
        debug_assert!(state.progress == Progress::Drained && state.in_progress == 0);
        state.importers_of_requires = ImportersOfRequires::default();
        loop {
            let has_folded = fold_files_that_import_constants_again(context, &mut state);
            let has_learned = !has_folded && scan_importers_of_requires_again(context, &mut state);
            let goes_on = has_folded
                || has_learned
                || scan_askers_of_data_files_again(&context.atoms, &mut state)
                || scan_importers_of_file_changers_again(context, &mut state)
                || scan_askers_of_other_files_again(context, &mut state)
                || scan_files_whose_exports_others_touch_again(&context.atoms, &mut state)
                || leave_out_guesses_that_decide_formats(context, &mut state)
                || forget_files_that_another_loader_reads(context, &mut state)
                || finish_files(&mut state)
                || add_both_module_forms(context, &mut state)
                || self.follow_chosen_imports(&mut state)
                || self.begin_at_found_entry_points(&mut state)
                || forget_files_folded_with_main_module(context, &mut state)
                || self.let_guesses_in(&mut state)
                || self.let_guesses_go_that_come_in_part(&mut state);
            if goes_on && !has_learned {
                state.importers_of_requires = ImportersOfRequires::default();
            }
            self.log_round(&state);
            if !goes_on {
                state.progress = Progress::Finished;
                self.has_to_read.notify_all();
                self.has_to_read_by_plugin.notify_all();
                self.may_load_early.notify_all();
                if let Some(prefetch) = self.early_prefetch.get() {
                    prefetch.pause();
                }
                return false;
            }
            self.revisit_files(&mut state);
            if state.found.is_empty() {
                continue;
            }
            state.in_progress += 1;
            (state, _) = self.queue_found_files(state, start_plugin_reader);
            state.in_progress -= 1;
            state.progress = Progress::Running;
            self.has_to_read.notify_all();
            return true;
        }
    }

    fn now_if_logged(&self) -> Option<Duration> {
        self.logs_rounds.then(|| self.began.elapsed())
    }

    fn note_plugin_answer(&self, state: &mut WalkState<'s, 'r>, asked: Option<Duration>) {
        if let Some(asked) = asked {
            let now = self.began.elapsed();
            state.plugin_reads.note_answered(asked, now);
        }
    }

    fn log_round(&self, state: &WalkState<'s, 'r>) {
        if !self.logs_rounds {
            return;
        }
        let count_revisited = |from: Option<AnalyzedAgainFrom>| {
            let files = state.to_revisit.iter();
            files.filter(|it| it.analyzed_again_from == from).count()
        };
        let was_parsed = |file: &&u32| state.files[**file as usize].version > 0;
        let loaded_again = state.found.iter().filter(was_parsed).count();
        let (took, began, bytes) = state.longest_load;
        let plugin_reads = &state.plugin_reads;
        let (first_queued, last_queued) = plugin_reads.queued.unwrap_or_default();
        let (first_by_plugin, deepest_by_plugin) = state.depths_read_by_plugins.unwrap_or_default();
        let found_by_time: Vec<String> = state.found_by_time.iter().map(u32::to_string).collect();
        bun_core::print_errorln!(
            "AOT round of Load | at {} ms | {} files, {} of them read by plugins | {} folded again | {} scanned again | {} looked at by the host | {} loaded again | {} new | threads spent {} ms loading files | the longest load {} ms, begun at {} ms with a file of {} KB | threads slept {} ms for want of a file | the last file they read came at {} ms, the last from a plugin at {} ms | plugins were given their first file at {} ms, their last at {} ms, and had none for {} ms in between | threads waited {} ms for plugins | the deepest file was found behind {} others, the first that a plugin reads behind {}, the deepest of those behind {} | files found in each tenth of a second: {}",
            self.began.elapsed().as_millis(),
            state.files.len(),
            state.files_read_by_plugins,
            count_revisited(Some(AnalyzedAgainFrom::Folding)),
            count_revisited(Some(AnalyzedAgainFrom::ImportScan)),
            count_revisited(None),
            loaded_again,
            state.found.len() - loaded_again,
            state.time_loading.as_millis(),
            took.as_millis(),
            began.as_millis(),
            bytes / 1024,
            state.time_asleep.as_millis(),
            state.last_read.as_millis(),
            plugin_reads.last_answer.as_millis(),
            first_queued.as_millis(),
            last_queued.as_millis(),
            plugin_reads.without_files.as_millis(),
            plugin_reads.waited.as_millis(),
            state.deepest,
            first_by_plugin,
            deepest_by_plugin,
            found_by_time.join(" "),
        );
    }

    fn revisit_files(&self, state: &mut WalkState<'s, 'r>) {
        struct Task<'s, 'r> {
            file: FileToRevisit<'s, 'r>,
            target: CodeTarget<'r>,
            inputs: Option<CopiedLoadInputs<'s>>,
        }
        enum Outcome<'s, 'r> {
            Unchanged(Box<ParsedCodeFile<'s, 'r>>),
            Changed(Revision, Box<ParsedCodeFile<'s, 'r>>),
            MustBeLoadedAgain,
        }
        if state.to_revisit.is_empty() {
            return;
        }
        let context = self.context;
        let mut files = std::mem::take(&mut state.to_revisit);
        files.shared_sort_unstable_by_key(|file| file.index);
        let sizes: Vec<usize> = (files.iter())
            .map(|file| file.loaded.parse.hir.exprs.len())
            .collect();
        let tasks = files.into_iter().map(|file| {
            let walked = &state.files[file.index as usize];
            Guarded::new(Some(Task {
                target: walked.target,
                inputs: (file.analyzed_again_from).map(|_| walked.copy_load_inputs()),
                file,
            }))
        });
        let tasks: Vec<Guarded<Option<Task<'s, 'r>>>> = tasks.collect();
        let outcomes: Vec<Guarded<Option<(u32, Outcome<'s, 'r>)>>> =
            tasks.iter().map(|_| Guarded::new(None)).collect();
        parallel_largest_first(context.host, &sizes, &|at| {
            let task = tasks[at].lock().take().expect("a task is taken once");
            let FileToRevisit {
                index,
                mut loaded,
                analyzed_again_from,
            } = task.file;
            let outcome = match analyzed_again_from.zip(task.inputs) {
                None => match finish_code_file(context, task.target, &mut loaded) {
                    true => Outcome::Changed(Revision::Finished, loaded),
                    false => Outcome::Unchanged(loaded),
                },
                Some((from, inputs)) => {
                    let analyzed = analyze_code_file_again(
                        context,
                        context.session.arena(),
                        task.target,
                        *loaded,
                        &inputs.as_load_inputs(),
                        from,
                    );
                    match analyzed {
                        Some(analyzed) => Outcome::Changed(Revision::Analyzed, Box::new(analyzed)),
                        None => Outcome::MustBeLoadedAgain,
                    }
                }
            };
            *outcomes[at].lock() = Some((index, outcome));
        });
        let outcomes = outcomes.into_iter().map(|mut it| it.get_mut().take());
        let mut changed = Vec::new();
        for outcome in outcomes {
            let (index, outcome) = outcome.expect("every task was taken");
            match outcome {
                Outcome::Unchanged(parsed) => state.files[index as usize].parsed = Some(parsed),
                Outcome::Changed(revision, parsed) => {
                    if revision == Revision::Finished {
                        forget_targets(state, index);
                    }
                    changed.push((index, revision, parsed));
                }
                Outcome::MustBeLoadedAgain => state.found.push(index),
            }
        }
        for (index, revision, parsed) in changed {
            self.add_parsed_file(state, index, parsed, revision);
        }
    }

    fn allow_early_load(&self, state: &mut WalkState<'s, 'r>, start: StartEarlyLoader<'_>) {
        const FEWEST_RUNS_OF_FILES: usize = 64;
        let Some(prefetch) = self.early_prefetch.get() else {
            return;
        };
        if !state.has_idle_threads() {
            return;
        }
        match state.early_loaders {
            0 if !prefetch.has_work_for_more_than(FEWEST_RUNS_OF_FILES) => {}
            0 => {
                state.early_loaders = 1;
                start();
            }
            _ => self.may_load_early.notify_one(),
        }
    }

    fn load_early(&self, start_another: StartEarlyLoader<'_>) {
        let Some(prefetch) = self.early_prefetch.get() else {
            return;
        };
        let context = self.context;
        let loader = FileLoader {
            session: context.session,
            run: None,
            host: context.host,
            resolver: context.resolver,
            options: context.options,
            atoms: &context.atoms,
            mapping: None,
            build: Some(context),
            prefetch,
            is_code_file: Some(&|path| self.is_code_file(path)),
        };
        let mut state = self.state.lock();
        while state.progress != Progress::Finished {
            if !state.has_idle_threads() {
                self.may_load_early.wait_guarded(&mut state);
                if state.has_idle_threads() {
                    self.may_load_early.notify_one();
                }
                continue;
            }
            let needs_another = state.early_loaders < context.host.threads()
                && prefetch.has_work_for_more_than(state.early_loaders);
            if needs_another {
                state.early_loaders += 1;
            }
            drop(state);
            if needs_another {
                start_another();
            }
            if !loader.load(LoadSteps::ReadAndProcess, true) {
                return;
            }
            state = self.state.lock();
        }
    }

    fn read_by_plugin(&self) {
        let mut state = self.state.lock();
        loop {
            if let Some(index) = state.to_read_by_plugin.pop_front() {
                state.in_progress += 1;
                drop(state);
                let asked = self.now_if_logged();
                self.read(vec![index]);
                state = self.state.lock();
                self.note_plugin_answer(&mut state, asked);
                if state.in_progress == 0 {
                    self.has_changed.notify_all();
                    self.has_to_read.notify_all();
                }
            } else if state.progress == Progress::Finished {
                return;
            } else {
                state.idle_plugin_readers += 1;
                self.has_to_read_by_plugin.wait_guarded(&mut state);
                state.idle_plugin_readers -= 1;
            }
        }
    }

    fn work(&self, steps: LoadSteps, start: ThreadStarters<'_>) {
        let (reads, processes) = (steps.reads(), steps.processes());
        let context = self.context;
        let mut arena = None;
        let mut state = self.state.lock();
        loop {
            let can_read_by_plugin = reads && state.plugin_readers == 0 && !state.has_plugin_reader;
            if can_read_by_plugin && let Some(index) = state.to_read_by_plugin.pop_front() {
                state.has_plugin_reader = true;
                state.in_progress += 1;
                if state.has_files_to_read() {
                    self.has_changed.notify_one();
                }
                drop(state);
                let asked = self.now_if_logged();
                self.read(vec![index]);
                state = self.state.lock();
                self.note_plugin_answer(&mut state, asked);
                state.has_plugin_reader = false;
                self.has_to_read.notify_one();
            } else if reads && state.has_files_to_read() && state.ready.len() <= MAX_READY_TEXTS {
                let batch = state.take_files_to_read();
                state.in_progress += batch.len();
                drop(state);
                self.read(batch);
                state = self.state.lock();
                if let Some(now) = self.now_if_logged() {
                    state.last_read = now;
                }
            } else if processes && let Some((index, text)) = state.ready.pop_front() {
                if state.ready.len() == MAX_READY_TEXTS {
                    self.has_to_read.notify_all();
                }
                let file = &state.files[index as usize];
                let (target, inputs) = (file.target, file.copy_load_inputs());
                drop(state);
                let arena = *arena.get_or_insert_with(|| context.session.arena());
                let inputs = inputs.as_load_inputs();
                let (began, bytes) = (self.began.elapsed(), text.len());
                let parsed = Box::new(load_code_file(context, arena, target, text, &inputs));
                let took = self.began.elapsed() - began;
                state = self.state.lock();
                state.time_loading += took;
                if took > state.longest_load.0 {
                    state.longest_load = (took, began, bytes);
                }
                self.add_parsed_file(&mut state, index, parsed, Revision::Analyzed);
                let queued;
                (state, queued) = self.queue_found_files(state, start.plugin_reader);
                state.in_progress -= 1;
                if state.has_files_to_read() || state.in_progress == 0 {
                    self.has_to_read.notify_all();
                }
                if state.in_progress == 0 {
                    self.has_changed.notify_all();
                } else if reads {
                    let for_others = queued.div_ceil(READ_BATCH_SIZE).saturating_sub(1);
                    notify_for_work(&self.has_changed, for_others, context.host.threads());
                }
            } else if state.in_progress == 0
                && !state.has_files_to_read()
                && state.to_read_by_plugin.is_empty()
            {
                if !state.pending_assets.is_empty() {
                    let pending_assets = std::mem::take(&mut state.pending_assets);
                    let has_deferred_reads = !state.deferred.is_empty();
                    state.in_progress += pending_assets.len();
                    drop(state);
                    self.finish_without_assets(
                        pending_assets,
                        has_deferred_reads,
                        start.plugin_reader,
                    );
                    state = self.state.lock();
                    continue;
                }
                if !state.deferred.is_empty() {
                    let deferred = std::mem::take(&mut state.deferred);
                    state.in_progress += deferred.len();
                    drop(state);
                    self.read_deferred(deferred);
                    state = self.state.lock();
                    continue;
                }
                if state.progress == Progress::Running {
                    state.progress = Progress::Drained;
                    self.has_changed.notify_all();
                }
                if processes || state.progress == Progress::Finished {
                    return;
                }
                self.has_to_read.wait_guarded(&mut state);
            } else {
                state.asleep += 1;
                self.allow_early_load(&mut state, start.early_loader);
                let since = self.now_if_logged();
                match processes {
                    true => self.has_changed.wait_guarded(&mut state),
                    false => self.has_to_read.wait_guarded(&mut state),
                }
                if let Some(since) = since {
                    state.time_asleep += self.began.elapsed() - since;
                }
                state.asleep -= 1;
            }
        }
    }

    fn finish_without_assets(
        &self,
        pending_assets: Vec<u32>,
        has_deferred_reads: bool,
        start_plugin_reader: StartPluginReader<'_>,
    ) {
        let paths = self.paths_of(&pending_assets);
        let reads_in_background =
            !has_deferred_reads && self.context.host.start_background_reads(&paths);
        if reads_in_background && !self.context.host.reads_in_background_after_load() {
            (self.spawn_background_readers)(paths.iter().map(|path| path.to_vec()).collect());
        }
        let mut state = self.state.lock();
        if reads_in_background {
            let empty = Cow::Borrowed(&b""[..]);
            state.ready.extend(
                pending_assets
                    .into_iter()
                    .map(|index| (index, empty.clone())),
            );
        } else {
            state.background_reads_disabled = true;
            let count = pending_assets.len();
            state.found.extend(pending_assets);
            (state, _) = self.queue_found_files(state, start_plugin_reader);
            state.in_progress -= count;
            self.has_to_read.notify_all();
        }
        self.has_changed.notify_all();
    }

    fn is_code_file(&self, path: &[u8]) -> bool {
        let path = to_path(path, self.context.case_sensitivity);
        self.paths_without_loader.get_ref(&*path).is_some()
    }

    fn read(&self, batch: Vec<u32>) {
        let keys = self.keys_of(&batch);
        for (index, key) in batch.into_iter().zip(keys) {
            self.read_one(index, key);
        }
    }

    fn read_one(&self, index: u32, key: LoadKey<'_>) {
        let host = self.context.host;
        match host.read_code(key.path) {
            CodeRead::Text(text) => {
                let text = host.run_before_parse(key.path, key.loader, text);
                self.state.lock().ready.push_back((index, text));
                self.has_changed.notify_one();
            }
            CodeRead::Deferred => {
                let mut state = self.state.lock();
                state.deferred.push(index);
                state.in_progress -= 1;
            }
        }
    }

    fn read_deferred(&self, files: Vec<u32>) {
        let host = self.context.host;
        let texts: FxHashMap<Vec<u8>, Cow<'static, [u8]>> =
            (host.finish_deferred_reads().into_iter()).collect();
        let keys = self.keys_of(&files);
        let ready: Vec<(u32, Cow<'static, [u8]>)> = (files.into_iter().zip(keys))
            .map(|(index, key)| {
                let file = host.file_of_module(key.path);
                let text = texts.get(file).cloned().unwrap_or_default();
                (index, host.run_before_parse(key.path, key.loader, text))
            })
            .collect();
        self.state.lock().ready.extend(ready);
        self.has_changed.notify_all();
    }

    fn keys_of(&self, files: &[u32]) -> Vec<LoadKey<'r>> {
        let state = self.state.lock();
        let key_of = |&index: &u32| state.files[index as usize].target.key;
        files.iter().map(key_of).collect()
    }

    fn paths_of(&self, files: &[u32]) -> Vec<&'r [u8]> {
        let state = self.state.lock();
        let path_of = |&index: &u32| state.files[index as usize].target.key.path;
        files.iter().map(path_of).collect()
    }
}

struct WalkedCode<'w, 's, 'r> {
    session: &'s Session,
    atoms: Interner<'s>,
    files: &'w [WalkedFile<'s, 'r>],
    answers: Vec<OnceLock<(Vec<CodeAnswer<'s>>, Vec<CodeAnswer<'s>>)>>,
    entry_points: Vec<FileId>,
    compiled_files: Vec<FileId>,
    sure_file_count: usize,
    holds_guesses: bool,
}

impl<'w, 's, 'r> WalkedCode<'w, 's, 'r> {
    fn new(
        context: &CodeLoadContext<'_, 's, 'r>,
        state: &'w WalkState<'s, 'r>,
        holds_guesses: bool,
    ) -> WalkedCode<'w, 's, 'r> {
        let files = &state.files[..];
        let index_of = |it: &CodeTarget<'r>| state.index_of[&context.canonical_key(it.key)];
        let (guessed, sure): (Vec<_>, Vec<_>) =
            (context.entry_points().into_iter()).partition(|it| context.is_mere_guess(it.key));
        let sure_count = sure.len();
        let guessed = guessed.iter().filter(|_| holds_guesses);
        let entry_points: Vec<u32> = sure.iter().chain(guessed).map(index_of).collect();
        let mut sure_file_count = None;
        let mut compiled_files = Vec::with_capacity(files.len());
        let mut seen = vec![false; files.len()];
        let mut stack: Vec<(u32, usize)> = Vec::new();
        for (place, &root) in entry_points.iter().enumerate() {
            if place == sure_count {
                sure_file_count = Some(compiled_files.len());
            }
            if !std::mem::replace(&mut seen[root as usize], true) {
                stack.push((root, 0));
            }
            while let Some(top) = stack.last_mut() {
                let (index, next) = *top;
                match files[index as usize].targets.get(next) {
                    Some(&reached) => {
                        top.1 += 1;
                        if reached != NOT_LOADED
                            && !std::mem::replace(&mut seen[reached as usize], true)
                        {
                            stack.push((reached, 0));
                        }
                    }
                    None => {
                        if files[index as usize].parsed.is_some() {
                            compiled_files.push(FileId(index));
                        }
                        stack.pop();
                    }
                }
            }
        }
        WalkedCode {
            session: context.session,
            atoms: context.atoms,
            files,
            answers: files.iter().map(|_| OnceLock::new()).collect(),
            entry_points: entry_points.into_iter().map(FileId).collect(),
            sure_file_count: sure_file_count.unwrap_or(compiled_files.len()),
            compiled_files,
            holds_guesses,
        }
    }

    fn parsed(&self, file: FileId) -> &'w ParsedCodeFile<'s, 'r> {
        let parsed = self.files[file.idx()].parsed.as_deref();
        parsed.expect("a file without a tree")
    }
}

impl<'s> CodeView<'s> for WalkedCode<'_, 's, '_> {
    fn atoms(&self) -> &Interner<'s> {
        &self.atoms
    }

    fn hir(&self, file: FileId) -> &hir::File<'s> {
        &self.parsed(file).parse.hir
    }

    fn bound(&self, file: FileId) -> &Bound<'s> {
        &self.parsed(file).parse.bound
    }

    fn analysis(&self, file: FileId) -> &FileAnalysis<'s> {
        &self.parsed(file).code.analyzed.analysis
    }

    fn answers(&self, file: FileId) -> Option<(&[CodeAnswer<'s>], &[CodeAnswer<'s>])> {
        let walked = &self.files[file.idx()];
        let code = &walked.parsed.as_ref()?.code;
        let (written, implied) = self.answers[file.idx()].get_or_init(|| {
            let target_files: Vec<Option<FileId>> = (walked.targets.iter())
                .map(|&target| (target != NOT_LOADED).then_some(FileId(target)))
                .collect();
            find_answers_so_far(&self.atoms, self.session.arena(), code, &target_files)
        });
        Some((written, implied))
    }

    fn file_name(&self, file: FileId) -> &[u8] {
        self.files[file.idx()].target.key.path
    }

    fn entry_points(&self) -> &[FileId] {
        &self.entry_points
    }

    fn compiled_files(&self) -> &[FileId] {
        &self.compiled_files
    }

    fn is_only_asked_whether_more_is_named(&self) -> bool {
        self.holds_guesses
    }

    fn files_that_guesses_alone_bring(&self) -> &[FileId] {
        &self.compiled_files[self.sure_file_count..]
    }

    fn host_payload(&self, file: FileId) -> Option<&(dyn std::any::Any + Send + Sync)> {
        self.files[file.idx()].parsed.as_ref()?.payload.as_deref()
    }
}

const FILES_OF_ONE_SHARE: usize = 1024;

fn work_off_shares(host: &dyn Host, count: usize, work: &(dyn Fn(usize) + Sync)) {
    match count {
        1 => work(0),
        _ => host.parallel(count, work),
    }
}

fn find_in_every_file<'s, 'r, T: Send>(
    host: &dyn Host,
    files: &[WalkedFile<'s, 'r>],
    find: &(dyn Fn(&WalkedFile<'s, 'r>) -> Option<T> + Sync),
) -> Vec<(u32, T)> {
    let shares: Vec<&[WalkedFile<'s, 'r>]> = files.chunks(FILES_OF_ONE_SHARE).collect();
    let found: Vec<Guarded<Vec<(u32, T)>>> =
        shares.iter().map(|_| Guarded::new(Vec::new())).collect();
    work_off_shares(host, shares.len(), &|share| {
        let first = (share * FILES_OF_ONE_SHARE) as u32;
        let files = (first..).zip(shares[share]);
        *found[share].lock() = files
            .filter_map(|(index, file)| Some((index, find(file)?)))
            .collect();
    });
    let found = found.into_iter();
    found
        .flat_map(|mut of_share| std::mem::take(of_share.get_mut()))
        .collect()
}

fn take_noted_files<'s, 'r>(
    noted: &mut Vec<u32>,
    files: &[WalkedFile<'s, 'r>],
    holds: impl Fn(&WalkedFile<'s, 'r>) -> bool,
) -> Vec<u32> {
    let mut noted = std::mem::take(noted);
    noted.shared_sort_unstable();
    noted.dedup();
    noted.retain(|&file| holds(&files[file as usize]));
    debug_assert!(
        (0..files.len() as u32)
            .filter(|&file| holds(&files[file as usize]))
            .eq(noted.iter().copied()),
        "a file has got its analysis past `add_parsed_file`, or is out to be revisited"
    );
    noted
}

fn drop_parsed_file(state: &mut WalkState<'_, '_>, index: u32) {
    state.files[index as usize].parsed = None;
    clear_targets(state, index);
    state.barrels.forget_parsed_file(index);
}

fn forget_parsed_file(state: &mut WalkState<'_, '_>, index: u32) {
    drop_parsed_file(state, index);
    state.found.push(index);
}

fn forget_files_folded_with_main_module(
    context: &CodeLoadContext<'_, '_, '_>,
    state: &mut WalkState<'_, '_>,
) -> bool {
    if !context.host.may_any_file_become_main_module() && !context.host.may_start_workers() {
        return false;
    }
    let is_decided = |file: &WalkedFile<'_, '_>| {
        file.parsed.as_ref().is_some_and(|parsed| {
            let analyzed = &parsed.code.analyzed;
            analyzed.import_meta_main.is_some()
                && analyzed.analysis.asks_for_main_module
                && import_meta_main(context, file.target.key).is_none()
        })
    };
    let mut askers = state.askers_for_main_module.clone();
    let decided = take_noted_files(&mut askers, &state.files, is_decided);
    for &index in &decided {
        set_import_meta_main(state, index, None);
    }
    !decided.is_empty()
}

fn set_import_meta_main(state: &mut WalkState<'_, '_>, index: u32, is_main: Option<bool>) {
    let Some(parsed) = &mut state.files[index as usize].parsed else {
        return;
    };
    let analyzed = &mut parsed.code.analyzed;
    let is_known_outside_main = |answer| answer == Some(false);
    if is_known_outside_main(analyzed.import_meta_main) != is_known_outside_main(is_main) {
        // The tree may depend on it.
        forget_parsed_file(state, index);
        return;
    }
    analyzed.import_meta_main = is_main;
    if analyzed.analysis.asks_for_main_module {
        fold_parsed_file_again(state, index);
    }
}

fn clear_targets(state: &mut WalkState<'_, '_>, index: u32) {
    let targets = &mut state.files[index as usize].targets;
    if let Some(targets_before) = &mut state.targets_before {
        let loaded = targets.iter().filter(|&&target| target != NOT_LOADED);
        targets_before.extend(loaded.map(|&target| (index, target)));
    }
    targets.clear();
}

/// `order_files()` has taken the files that the program has.
fn note_unreached_files(
    host: &dyn CodeHost,
    files: &[WalkedFile<'_, '_>],
    targets_before: Vec<(u32, u32)>,
) {
    let mut askers: FxHashMap<u32, Vec<u32>> = FxHashMap::default();
    for (asker, target) in targets_before {
        askers.entry(target).or_default().push(asker);
    }
    let path_of = |file: u32| files[file as usize].target.key.path;
    for (index, file) in (0..).zip(files) {
        if let Some(parsed) = &file.parsed {
            let mut loads = parsed.code.targets.iter().map(|target| target.key.path);
            let askers = askers.get(&index).map_or(&[][..], |askers| &askers[..]);
            let mut askers = askers.iter().map(|&asker| path_of(asker));
            let payload = parsed.payload.as_ref();
            host.note_unreached_file(path_of(index), payload, &mut loads, &mut askers);
        }
    }
}

/// `user` is about to be scanned again with values from the files that it loads by `specifiers`.
fn note_value_sources(
    state: &mut WalkState<'_, '_>,
    user: u32,
    specifiers: impl Iterator<Item = Atom>,
) {
    let Some(value_sources) = &mut state.value_sources else {
        return;
    };
    let file = &state.files[user as usize];
    let Some(parsed) = &file.parsed else {
        return;
    };
    let specifiers: FxHashSet<Atom> = specifiers.collect();
    let mut next_target = 0;
    let sites = parsed.code.analyzed.analysis.import_sites;
    for (site, &resolution) in sites.iter().zip(&parsed.code.resolutions) {
        let target = next_target;
        next_target += files_of(resolution).count();
        let asks_for_path = matches!(
            site.kind,
            ImportSiteKind::RequireResolve(_) | ImportSiteKind::ImportMetaResolve(_)
        );
        if !asks_for_path
            && let ImportSpecifier::Constant(specifier) = site.specifier
            && specifiers.contains(&specifier)
        {
            let sources = file.targets[target..next_target].iter();
            let sources = sources.filter(|&&source| source != NOT_LOADED);
            value_sources.extend(sources.map(|&source| (user, source)));
        }
    }
}

fn forget_targets(state: &mut WalkState<'_, '_>, index: u32) {
    clear_targets(state, index);
    state.barrels.forget_folded_file(index);
}

fn revisit_file(
    state: &mut WalkState<'_, '_>,
    index: u32,
    analyzed_again_from: Option<AnalyzedAgainFrom>,
) {
    let loaded = state.files[index as usize].parsed.take();
    state.to_revisit.push(FileToRevisit {
        index,
        loaded: loaded.expect("the file is parsed"),
        analyzed_again_from,
    });
}

fn fold_parsed_file_again(state: &mut WalkState<'_, '_>, index: u32) {
    forget_targets(state, index);
    revisit_file(state, index, Some(AnalyzedAgainFrom::Folding));
}

fn scan_parsed_file_again(state: &mut WalkState<'_, '_>, index: u32) {
    forget_targets(state, index);
    revisit_file(state, index, Some(AnalyzedAgainFrom::ImportScan));
}

fn finish_files(state: &mut WalkState<'_, '_>) -> bool {
    let mut unfinished = std::mem::take(&mut state.unfinished);
    unfinished.shared_sort_unstable();
    unfinished.dedup();
    for &index in &unfinished {
        revisit_file(state, index, None);
    }
    !unfinished.is_empty()
}

fn find_names_written_in(hir: &hir::File<'_>, site: ImportSiteKind) -> FxHashSet<Atom> {
    match site {
        ImportSiteKind::Import(import) => {
            let named = hir[import].named.iter();
            named.map(|it| hir[it].imported).collect()
        }
        ImportSiteKind::ExportFrom(statement) => {
            let items = hir[statement].items.iter();
            items.map(|it| hir[it].local).collect()
        }
        _ => FxHashSet::default(),
    }
}

fn names_export(
    hir: &hir::File<'_>,
    site: ImportSiteKind,
    written: &FxHashSet<Atom>,
    export: Atom,
) -> bool {
    match site {
        ImportSiteKind::Import(import) => {
            let import = &hir[import];
            import.namespace.is_some()
                || export == known::default && import.default.is_some()
                || written.contains(&export)
        }
        ImportSiteKind::ExportFrom(_) => written.contains(&export),
        ImportSiteKind::ExportStar(statement) => {
            let passes_names_on = matches!(hir[statement].kind, StmtKind::ExportStar { alias, .. } if alias.is_none());
            passes_names_on && export != known::default
        }
        _ => false,
    }
}

fn find_imported_requires(
    atoms: &Interner<'_>,
    files: &[WalkedFile<'_, '_>],
    file: &WalkedFile<'_, '_>,
) -> Vec<ImportedRequire> {
    let Some(parsed) = &file.parsed else {
        return Vec::new();
    };
    let mut found = Vec::new();
    let mut next_target = 0;
    let sites = parsed.code.analyzed.analysis.import_sites;
    for (site, &resolution) in sites.iter().zip(&parsed.code.resolutions) {
        let target = next_target;
        next_target += files_of(resolution).count();
        let ImportSpecifier::Constant(specifier) = site.specifier else {
            continue;
        };
        if next_target == target || file.targets[target] == NOT_LOADED {
            continue;
        }
        let exporter = &files[file.targets[target] as usize];
        let Some(exporting) = &exporter.parsed else {
            continue;
        };
        if exporting.code.exported_requires.is_empty() {
            continue;
        }
        let written = find_names_written_in(&parsed.parse.hir, site.kind);
        for require in &exporting.code.exported_requires {
            if names_export(&parsed.parse.hir, site.kind, &written, require.export) {
                found.push(ImportedRequire {
                    specifier,
                    export: require.export,
                    path: (require.path).unwrap_or_else(|| atoms.intern(exporter.target.key.path)),
                    origin: require.origin,
                    other_values: require.other_values,
                });
            }
        }
    }
    found
}

fn scan_importers_of_requires_again(
    context: &CodeLoadContext<'_, '_, '_>,
    state: &mut WalkState<'_, '_>,
) -> bool {
    if !state.has_exported_requires {
        return false;
    }
    let ImportersOfRequires {
        scanned_again,
        mut by_exporter,
    } = std::mem::take(&mut state.importers_of_requires);
    let files = &state.files[..];
    let importers = match scanned_again {
        None => find_in_every_file(context.host, files, &|file| {
            find_requires_not_yet_imported(&context.atoms, files, file)
        }),
        Some(scanned_again) => {
            let importers = match &mut by_exporter {
                Some(importers) => {
                    note_importers(importers, files, scanned_again.iter().copied());
                    importers
                }
                None => {
                    let importers = by_exporter.insert(FxHashMap::default());
                    note_importers(importers, files, 0..files.len() as u32);
                    importers
                }
            };
            let of_scanned = scanned_again
                .iter()
                .filter_map(|index| importers.get(index));
            let mut due: Vec<u32> = of_scanned.flatten().copied().collect();
            due.extend(&scanned_again);
            due.shared_sort_unstable();
            due.dedup();
            let learned = due.into_iter().filter_map(|index| {
                let file = &files[index as usize];
                Some((
                    index,
                    find_requires_not_yet_imported(&context.atoms, files, file)?,
                ))
            });
            learned.collect()
        }
    };
    let scanned_again = importers.iter().map(|importer| importer.0).collect();
    let has_importers = !importers.is_empty();
    for (index, found) in importers {
        note_value_sources(state, index, found.iter().map(|it| it.specifier));
        state.files[index as usize].imported_requires = found;
        scan_parsed_file_again(state, index);
    }
    state.importers_of_requires = ImportersOfRequires {
        scanned_again: Some(scanned_again),
        by_exporter,
    };
    has_importers
}

fn find_requires_not_yet_imported(
    atoms: &Interner<'_>,
    files: &[WalkedFile<'_, '_>],
    file: &WalkedFile<'_, '_>,
) -> Option<Vec<ImportedRequire>> {
    let found = find_imported_requires(atoms, files, file);
    (found != file.imported_requires).then_some(found)
}

fn note_importers(
    importers: &mut FxHashMap<u32, Vec<u32>>,
    files: &[WalkedFile<'_, '_>],
    importing: impl Iterator<Item = u32>,
) {
    for index in importing {
        for &target in &files[index as usize].targets {
            if target != NOT_LOADED {
                importers.entry(target).or_default().push(index);
            }
        }
    }
}

fn read_text_of_data(mut value: &DataValue<'_>, atoms: &Interner<'_>, path: &[u8]) -> Option<Atom> {
    for key in bun_core::strings::split(path, b"\0") {
        value = match *value {
            DataValue::Object(properties) => {
                let name = atoms.intern(key);
                &properties.iter().rfind(|it| it.0 == name)?.1
            }
            DataValue::Array(places) => {
                let index: usize = std::str::from_utf8(key).ok()?.parse().ok()?;
                places.get(index)?
            }
            _ => return None,
        };
    }
    match *value {
        DataValue::String(text) => Some(text),
        _ => None,
    }
}

fn find_texts_of_data_files(
    atoms: &Interner<'_>,
    files: &[WalkedFile<'_, '_>],
    file: &WalkedFile<'_, '_>,
) -> Vec<TextOfDataFile> {
    let Some(parsed) = &file.parsed else {
        return Vec::new();
    };
    let analysis = &parsed.code.analyzed.analysis;
    let asked = analysis.data_file_queries;
    let mut found = Vec::new();
    let mut next_target = 0;
    for (site, &resolution) in (analysis.import_sites.iter()).zip(&parsed.code.resolutions) {
        let target = next_target;
        next_target += files_of(resolution).count();
        let ImportSpecifier::Constant(specifier) = site.specifier else {
            continue;
        };
        if let ImportSiteKind::RequireResolve(call) | ImportSiteKind::ImportMetaResolve(call) =
            site.kind
        {
            let path = atoms.intern(&write_question_where_file_lies(call));
            let own_folder = folder_of(file.target.key.path);
            if asked.contains(&(specifier, path))
                && let Some(answer) = files_of(resolution).next()
                && let Some(text) = write_from_other_folder(answer.path, b"", own_folder)
            {
                let text = atoms.intern(&text);
                found.push(TextOfDataFile {
                    specifier,
                    path,
                    text,
                });
            }
            continue;
        }
        if next_target == target || file.targets[target] == NOT_LOADED {
            continue;
        }
        let Some(holder) = &files[file.targets[target] as usize].parsed else {
            continue;
        };
        let [(_, HostValue::Data(data))] = holder.code.analyzed.host_values else {
            continue;
        };
        for &(_, path) in asked.iter().filter(|it| it.0 == specifier) {
            if let Some(text) = read_text_of_data(data, atoms, atoms.bytes(path)) {
                found.push(TextOfDataFile {
                    specifier,
                    path,
                    text,
                });
            }
        }
    }
    found.shared_sort_unstable_by_key(|it| (it.specifier.0, it.path.0, it.text.0));
    found.dedup();
    found
}

fn scan_askers_of_data_files_again(atoms: &Interner<'_>, state: &mut WalkState<'_, '_>) -> bool {
    let asks = |file: &WalkedFile<'_, '_>| {
        (file.parsed.as_ref())
            .is_some_and(|it| !it.code.analyzed.analysis.data_file_queries.is_empty())
    };
    let asking = take_noted_files(&mut state.askers_of_data_files, &state.files, asks);
    let mut askers: Vec<(u32, Vec<TextOfDataFile>)> = Vec::new();
    for &index in &asking {
        let file = &state.files[index as usize];
        let found = find_texts_of_data_files(atoms, &state.files, file);
        if found != file.texts_of_data_files {
            askers.push((index, found));
        }
    }
    state.askers_of_data_files = asking;
    let has_askers = !askers.is_empty();
    for (index, found) in askers {
        note_value_sources(state, index, found.iter().map(|it| it.specifier));
        state.files[index as usize].texts_of_data_files = found;
        scan_parsed_file_again(state, index);
    }
    has_askers
}

fn find_imported_file_changers(
    atoms: &Interner<'_>,
    files: &[WalkedFile<'_, '_>],
    file: &WalkedFile<'_, '_>,
) -> Vec<ImportedFileChanger> {
    let Some(parsed) = &file.parsed else {
        return Vec::new();
    };
    let mut found = Vec::new();
    let mut next_target = 0;
    let sites = parsed.code.analyzed.analysis.import_sites;
    for (site, &resolution) in sites.iter().zip(&parsed.code.resolutions) {
        let target = next_target;
        next_target += files_of(resolution).count();
        let ImportSpecifier::Constant(specifier) = site.specifier else {
            continue;
        };
        if next_target == target || file.targets[target] == NOT_LOADED {
            continue;
        }
        let exporter = &files[file.targets[target] as usize];
        let Some(exporting) = &exporter.parsed else {
            continue;
        };
        let exported = exporting.code.analyzed.analysis.exported_file_changers;
        found.extend(exported.iter().filter_map(|it| {
            let start = match it.starts_at_own_directory {
                false => it.start,
                true => atoms.intern(&write_start_from_other_folder(
                    atoms.bytes(it.start),
                    folder_of(exporter.target.key.path),
                    folder_of(file.target.key.path),
                )?),
            };
            Some(ImportedFileChanger {
                specifier,
                export: it.export,
                place: it.place,
                reaches_below: it.reaches_below,
                start,
                end: it.end,
                starts_at_own_directory: it.starts_at_own_directory,
            })
        }));
    }
    found.shared_sort_unstable_by_key(|it| {
        (it.specifier.0, it.export.0, it.place, it.reaches_below)
    });
    found.dedup();
    found
}

fn scan_importers_of_file_changers_again(
    context: &CodeLoadContext<'_, '_, '_>,
    state: &mut WalkState<'_, '_>,
) -> bool {
    if !state.has_exported_file_changers
        || !context
            .inputs
            .code
            .follows_paths_to_functions_of_other_files
    {
        return false;
    }
    let files = &state.files[..];
    let importers = find_in_every_file(context.host, files, &|file| {
        let found = find_imported_file_changers(&context.atoms, files, file);
        (found != file.imported_file_changers).then_some(found)
    });
    let has_importers = !importers.is_empty();
    for (index, found) in importers {
        note_value_sources(state, index, found.iter().map(|it| it.specifier));
        state.files[index as usize].imported_file_changers = found;
        scan_parsed_file_again(state, index);
    }
    has_importers
}

fn folder_of(path: &[u8]) -> &[u8] {
    &path[..bun_core::strings::last_index_of_char(path, b'/').unwrap_or(0)]
}

fn find_texts_of_other_files<'s>(
    context: &CodeLoadContext<'_, 's, '_>,
    files: &[WalkedFile<'s, '_>],
    file: &WalkedFile<'s, '_>,
) -> Vec<TextOfOtherFile> {
    let Some(parsed) = &file.parsed else {
        return Vec::new();
    };
    let atoms = &context.atoms;
    let analysis = &parsed.code.analyzed.analysis;
    let code = context.inputs.code;
    let asked = match code.follows_paths_to_functions_of_other_files {
        true => analysis.other_file_queries,
        false => &[],
    };
    let paths_asked = match code.builds_executable {
        true => analysis.own_path_queries,
        false => &[],
    };
    let is_asked = |of: &[(Atom, Atom)], specifier: Atom| of.iter().any(|it| it.0 == specifier);
    let mut found = Vec::new();
    let mut next_target = 0;
    for (site, &resolution) in (analysis.import_sites.iter()).zip(&parsed.code.resolutions) {
        let target = next_target;
        next_target += files_of(resolution).count();
        let ImportSpecifier::Constant(specifier) = site.specifier else {
            continue;
        };
        if next_target == target
            || file.targets[target] == NOT_LOADED
            || !is_asked(asked, specifier) && !is_asked(paths_asked, specifier)
        {
            continue;
        }
        let holder = &files[file.targets[target] as usize];
        let Some(holding) = &holder.parsed else {
            continue;
        };
        let analyzed = &holding.code.analyzed;
        let inputs = FileInputs {
            declared_module_type: analyzed.declared_module_type,
            import_meta_main: analyzed.import_meta_main,
            is_library: false,
            host_values: analyzed.host_values,
            jsx: analyzed.jsx_mode,
            own_name: (context.session.arena()).alloc_slice_copy(basename(holder.target.key.path)),
        };
        let (hir, bound) = (&holding.parse.hir, &holding.parse.bound);
        let (decisions, fold) = (&analyzed.analysis.decisions, context.inputs.fold);
        let write = |text: Atom| {
            write_from_other_folder(
                atoms.bytes(text),
                folder_of(holder.target.key.path),
                folder_of(file.target.key.path),
            )
            .map(|written| atoms.intern(&written))
        };
        if is_asked(paths_asked, specifier) {
            let texts = TextsOfFile::new(hir, bound, decisions, fold, &inputs, atoms);
            for exported in texts.find_exported_paths() {
                let members = atoms.bytes(exported.members);
                let asked = paths_asked.iter().filter(|it| {
                    it.0 == specifier && is_export_requested(members, atoms.bytes(it.1))
                });
                let written = write(exported.path);
                found.extend(asked.zip(written).map(|(it, text)| TextOfOtherFile {
                    specifier,
                    export: it.1,
                    text,
                    starts_at_own_directory: true,
                }));
            }
        }
        if !is_asked(asked, specifier) {
            continue;
        }
        let texts = find_texts_of_exports(hir, bound, decisions, fold, &inputs, atoms);
        for text in texts {
            if !asked.contains(&(specifier, text.export)) {
                continue;
            }
            let written = match text.starts_at_own_directory {
                false => Some(text.text),
                true => write(text.text),
            };
            found.extend(written.map(|written| TextOfOtherFile {
                specifier,
                export: text.export,
                text: written,
                starts_at_own_directory: text.starts_at_own_directory,
            }));
        }
    }
    found.shared_sort_unstable_by_key(|it| (it.specifier.0, it.export.0, it.text.0));
    found.dedup();
    found
}

/// `import paths from "./paths.mjs"` asks for a member of the default export as `import * as paths` does for one of the file.
fn is_export_requested(members: &[u8], asked: &[u8]) -> bool {
    let of_default = members.strip_prefix(b"default\0");
    members == asked || of_default == Some(asked)
}

fn scan_askers_of_other_files_again<'s>(
    context: &CodeLoadContext<'_, 's, '_>,
    state: &mut WalkState<'s, '_>,
) -> bool {
    let code = context.inputs.code;
    if !code.follows_paths_to_functions_of_other_files && !code.builds_executable {
        return false;
    }
    let asks = |file: &WalkedFile<'_, '_>| {
        file.parsed.as_ref().is_some_and(|it| {
            let analysis = &it.code.analyzed.analysis;
            !analysis.other_file_queries.is_empty() || !analysis.own_path_queries.is_empty()
        })
    };
    let asking = take_noted_files(&mut state.askers_of_other_files, &state.files, asks);
    let mut askers: Vec<(u32, Vec<TextOfOtherFile>)> = Vec::new();
    for &index in &asking {
        let file = &state.files[index as usize];
        let found = find_texts_of_other_files(context, &state.files, file);
        if found != file.texts_of_other_files {
            askers.push((index, found));
        }
    }
    state.askers_of_other_files = asking;
    let has_askers = !askers.is_empty();
    for (index, found) in askers {
        note_value_sources(state, index, found.iter().map(|it| it.specifier));
        state.files[index as usize].texts_of_other_files = found;
        scan_parsed_file_again(state, index);
    }
    has_askers
}

fn find_exports_that_others_touch(
    atoms: &Interner<'_>,
    files: &[WalkedFile<'_, '_>],
    index: u32,
) -> Vec<Atom> {
    let file = &files[index as usize];
    let Some(parsed) = &file.parsed else {
        return Vec::new();
    };
    let asked = parsed.code.analyzed.analysis.own_export_queries;
    if files
        .iter()
        .any(|it| it.reaches_modules_unnamed == Some(true))
    {
        return asked.to_vec();
    }
    let mut touched = file.exports_that_others_touch.clone();
    for importer in files {
        let Some(importing) = &importer.parsed else {
            continue;
        };
        let analysis = &importing.code.analyzed.analysis;
        let mut next_target = 0;
        for (site, &resolution) in (analysis.import_sites.iter()).zip(&importing.code.resolutions) {
            let targets = next_target..next_target + files_of(resolution).count();
            next_target = targets.end;
            let loads_file = site.specifier == ImportSpecifier::Unknown
                || (importer.targets.get(targets)).is_some_and(|it| it.contains(&index));
            if !loads_file {
                continue;
            }
            let (hir, bound) = (&importing.parse.hir, &importing.parse.bound);
            let anew = asked.iter().filter(|&&key| {
                !touched.contains(&key) && touches_export(hir, bound, atoms, site.kind, key)
            });
            let anew: Vec<Atom> = anew.copied().collect();
            touched.extend(anew);
        }
    }
    touched.shared_sort_unstable_by_key(|it| it.0);
    touched.dedup();
    touched
}

fn scan_files_whose_exports_others_touch_again(
    atoms: &Interner<'_>,
    state: &mut WalkState<'_, '_>,
) -> bool {
    let asks = |file: &WalkedFile<'_, '_>| {
        (file.parsed.as_ref())
            .is_some_and(|it| !it.code.analyzed.analysis.own_export_queries.is_empty())
    };
    let asking = take_noted_files(&mut state.askers_of_own_exports, &state.files, asks);
    if !asking.is_empty() {
        for file in &mut state.files {
            if let (None, Some(parsed)) = (file.reaches_modules_unnamed, &file.parsed) {
                let (hir, bound) = (&parsed.parse.hir, &parsed.parse.bound);
                let mut sites = parsed.code.analyzed.analysis.import_sites.iter();
                let loads_one_that_does = sites.any(|site| {
                    matches!(site.specifier, ImportSpecifier::Constant(name)
                        if is_module_that_reaches_modules(atoms.bytes(name)))
                });
                file.reaches_modules_unnamed =
                    Some(loads_one_that_does || reaches_modules_unnamed(hir, bound, atoms));
            }
        }
    }
    let mut touched_anew: Vec<(u32, Vec<Atom>)> = Vec::new();
    for &index in &asking {
        let found = find_exports_that_others_touch(atoms, &state.files, index);
        if found != state.files[index as usize].exports_that_others_touch {
            touched_anew.push((index, found));
        }
    }
    state.askers_of_own_exports = asking;
    let is_any_touched_anew = !touched_anew.is_empty();
    for (index, found) in touched_anew {
        state.files[index as usize].exports_that_others_touch = found;
        scan_parsed_file_again(state, index);
    }
    is_any_touched_anew
}

fn erase_sites_nothing_asked_for(state: &mut WalkState<'_, '_>) {
    for (file, waiting) in std::mem::take(&mut state.barrels).into_waiting() {
        let file = &mut state.files[file as usize];
        let parsed = file.parsed.as_mut().expect("a barrel is parsed");
        erase_waiting_sites(&mut parsed.code, &mut file.targets, &waiting);
    }
}

fn find_files_required_in_place_of_others<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    state: &WalkState<'_, 'r>,
) -> FxHashMap<&'r [u8], u32> {
    let index_of = |path: &[u8]| {
        let path = to_path(path, context.case_sensitivity);
        let key = LoadKey {
            path: &path,
            loader: HostLoader::default(),
        };
        state.index_of.get(&key).copied()
    };
    let mut replacements = FxHashMap::default();
    let is_of_program = find_files_of_program(context, state);
    for required in context.resolver.files_required_in_place_of_others() {
        if let Some(index) = index_of(required).filter(|&it| is_of_program[it as usize]) {
            replacements.insert(required, index);
        }
    }
    replacements
}

fn find_first_loads<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    state: &WalkState<'_, 'r>,
) -> Vec<Option<CodeTarget<'r>>> {
    let mut first_loads: Vec<Option<CodeTarget<'r>>> = vec![None; state.files.len()];
    let mut to_visit = VecDeque::new();
    for entry_point in context.entry_points() {
        let key = context.canonical_key(entry_point.key);
        if let Some(&index) = state.index_of.get(&key)
            && first_loads[index as usize].is_none()
        {
            first_loads[index as usize] = Some(entry_point);
            to_visit.push_back(index);
        }
    }
    while let Some(index) = to_visit.pop_front() {
        let file = &state.files[index as usize];
        for (&loaded, &target) in file.targets.iter().zip(file.code_targets()) {
            if loaded != NOT_LOADED && first_loads[loaded as usize].is_none() {
                first_loads[loaded as usize] = Some(target);
                to_visit.push_back(loaded);
            }
        }
    }
    first_loads
}

fn import_what_is_required<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    state: &mut WalkState<'_, 'r>,
) {
    let replacements = find_files_required_in_place_of_others(context, state);
    if replacements.is_empty() {
        return;
    }
    let first_loads = find_first_loads(context, state);
    let target_of = |file: u32| {
        let found = state.files[file as usize].target;
        CodeTarget {
            key: found.key,
            host_module: found.host_module,
            ..first_loads[file as usize].unwrap_or(found)
        }
    };
    let replacements: FxHashMap<&[u8], (u32, CodeTarget<'r>)> = (replacements.into_iter())
        .map(|(path, required)| (path, (required, target_of(required))))
        .collect();
    let shares = state.files.chunks_mut(FILES_OF_ONE_SHARE);
    let shares: Vec<Guarded<&mut [WalkedFile<'_, 'r>]>> = shares.map(Guarded::new).collect();
    work_off_shares(context.host, shares.len(), &|share| {
        for file in shares[share].lock().iter_mut() {
            let Some(parsed) = &mut file.parsed else {
                continue;
            };
            for (loaded, target) in file.targets.iter_mut().zip(&mut parsed.code.targets) {
                let replacement = (target.required).and_then(|it| replacements.get(it));
                let replacement = replacement.filter(|_| *loaded != NOT_LOADED);
                if let Some(&(required, required_target)) = replacement {
                    *loaded = required;
                    *target = CodeTarget {
                        increases_depth: target.increases_depth,
                        is_loaded_with_importer: target.is_loaded_with_importer,
                        is_name_followed: target.is_name_followed,
                        required: None,
                        ..required_target
                    };
                }
            }
        }
    });
}

struct OrderedFiles<'s, 'r> {
    entries: Vec<CodeEntry<'s, 'r>>,
    entry_points: Vec<u32>,
    parsed: Vec<ParsedSlot<'s, 'r>>,
    steps: Vec<Vec<bool>>,
}

fn share_modules_among_types<'r>(
    host: &dyn CodeHost,
    files: &mut [WalkedFile<'_, 'r>],
    entry_points: VecDeque<u32>,
    builds_executable: bool,
) {
    let is_call_with_written_type = |target: &CodeTarget<'_>| {
        builds_executable
            && target.shared_type == Some(SharedTypeSite::Call)
            && target.has_loader_attribute
            && target.is_linked_by_bundler
    };
    let is_statement_with_type = |target: &CodeTarget<'_>| {
        matches!(
            target.shared_type,
            Some(SharedTypeSite::Statement | SharedTypeSite::CodeExport)
        )
    };
    let is_shared = |target: &CodeTarget<'_>| {
        is_statement_with_type(target) || is_call_with_written_type(target)
    };
    let has_shared_type = |file: &WalkedFile<'_, '_>| file.code_targets().iter().any(is_shared);
    if !files.iter().any(has_shared_type) {
        return;
    }
    let mut seen = vec![false; files.len()];
    // Another entry point of an executable is the file of a Worker, which has modules of its own.
    let graphs: Vec<VecDeque<u32>> = match builds_executable {
        true => entry_points
            .into_iter()
            .map(|it| VecDeque::from([it]))
            .collect(),
        false => vec![entry_points],
    };
    for mut later in graphs {
        let mut first_forms = FirstForms::default();
        // What one load reaches by statements runs before the calls in it do.
        while let Some(root) = later.pop_front() {
            let mut level = VecDeque::from([root]);
            let mut loaded_together = Vec::new();
            while let Some(index) = level.pop_front() {
                if std::mem::replace(&mut seen[index as usize], true) {
                    continue;
                }
                loaded_together.push(index);
                for next in 0..files[index as usize].code_targets().len() {
                    let target = files[index as usize].code_targets()[next];
                    if is_statement_with_type(&target) {
                        share_form(host, files, &mut first_forms, index, next);
                    }
                    let reached = files[index as usize].targets[next];
                    match target.is_loaded_with_importer {
                        true => level.push_back(reached),
                        false => later.push_back(reached),
                    }
                }
            }
            for index in loaded_together {
                for next in 0..files[index as usize].code_targets().len() {
                    if is_call_with_written_type(&files[index as usize].code_targets()[next]) {
                        share_form(host, files, &mut first_forms, index, next);
                    }
                }
            }
        }
    }
}

#[derive(Default)]
struct FirstForms<'r> {
    imports: FxHashMap<&'r [u8], u32>,
    code_exports: FxHashMap<&'r [u8], u32>,
}

impl<'r> FirstForms<'r> {
    fn import_form(
        &mut self,
        host: &dyn CodeHost,
        LoadKey { path, loader }: LoadKey<'r>,
        asked_for: u32,
    ) -> u32 {
        let exported = match host.loads_as_code(path, loader) {
            true => self.code_exports.get(path).copied(),
            false => None,
        };
        let first = exported.unwrap_or(asked_for);
        *self.imports.entry(path).or_insert(first)
    }

    fn code_export_form(
        &mut self,
        host: &dyn CodeHost,
        files: &[WalkedFile<'_, 'r>],
        path: &'r [u8],
        asked_for: u32,
    ) -> u32 {
        let imported = self.imports.get(path).copied().filter(|&it| {
            let LoadKey { path, loader } = files[it as usize].target.key;
            host.loads_as_code(path, loader)
        });
        imported.unwrap_or_else(|| *self.code_exports.entry(path).or_insert(asked_for))
    }
}

fn share_form<'r>(
    host: &dyn CodeHost,
    files: &mut [WalkedFile<'_, 'r>],
    first_forms: &mut FirstForms<'r>,
    index: u32,
    next: usize,
) {
    let file = &files[index as usize];
    let path = file.code_targets()[next].key.path;
    let asked_for = file.targets[next];
    let cannot_be_read = || {
        let parsed = files[asked_for as usize].parsed.as_ref();
        let payload = parsed.and_then(|it| it.payload.as_ref());
        payload.is_some_and(|it| host.stands_for_text_that_cannot_be_read(it))
    };
    let CodeTarget {
        key, shared_type, ..
    } = file.code_targets()[next];
    if !first_forms.imports.contains_key(path) && cannot_be_read() {
        return;
    }
    let reached = match shared_type {
        Some(SharedTypeSite::CodeExport) => {
            first_forms.code_export_form(host, files, path, asked_for)
        }
        Some(SharedTypeSite::Call | SharedTypeSite::Statement) | None => {
            first_forms.import_form(host, key, asked_for)
        }
    };
    retarget_load(files, index, next, reached);
}

fn retarget_load(files: &mut [WalkedFile<'_, '_>], importer: u32, next: usize, reached: u32) {
    let key = files[reached as usize].target.key;
    let file = &mut files[importer as usize];
    file.targets[next] = reached;
    if let Some(parsed) = &mut file.parsed {
        parsed.code.targets[next].key = key;
    }
}

fn share_commonjs_modules<'r>(
    context: &CodeLoadContext<'_, '_, 'r>,
    state: &mut WalkState<'_, 'r>,
) {
    let is_commonjs = |file: &WalkedFile<'_, '_>| {
        let LoadKey { path, loader } = file.target.key;
        file.parsed.as_ref().is_some_and(|parsed| {
            let analysis = &parsed.code.analyzed.analysis;
            let where_imported = context.resolver.module_type_where_imported(path);
            analysis.module_format == ModuleFormat::CommonJs
                && analysis.module_formats.get(where_imported) == ModuleFormat::CommonJs
                && context.host.loads_as_code(path, loader)
        })
    };
    let find_form_without_type = |form: &WalkedFile<'_, 'r>| {
        let key = context.canonical_key(LoadKey {
            loader: HostLoader::default(),
            ..form.target.key
        });
        let index = *state.index_of.get(&key)?;
        is_commonjs(&state.files[index as usize]).then_some(index)
    };
    let forms = (state.files.iter().zip(0u32..))
        .filter(|(file, _)| file.target.key.loader != HostLoader::default() && is_commonjs(file));
    let mut replacements: FxHashMap<u32, u32> = forms
        .filter_map(|(file, form)| Some((form, find_form_without_type(file)?)))
        .collect();
    if replacements.is_empty() {
        return;
    }
    let is_of_program = find_files_of_program(context, state);
    replacements.retain(|_, shared| is_of_program[*shared as usize]);
    for importer in 0..state.files.len() as u32 {
        for next in 0..state.files[importer as usize].code_targets().len() {
            let loaded = state.files[importer as usize].targets[next];
            if let Some(&shared) = replacements.get(&loaded) {
                retarget_load(&mut state.files, importer, next, shared);
            }
        }
    }
}

fn order_files<'s, 'r>(
    context: &CodeLoadContext<'_, 's, 'r>,
    state: &mut WalkState<'s, 'r>,
) -> OrderedFiles<'s, 'r> {
    let (files, index_of) = (&mut state.files, &state.index_of);
    let entry_points = context.entry_points();
    let (first, others): (Vec<_>, Vec<_>) =
        (entry_points.iter().copied()).partition(|it| context.runs_first(it.key));
    let indexes = first.into_iter().chain(others);
    let indexes = indexes.map(|it| index_of[&context.canonical_key(it.key)]);
    let builds_executable = context.inputs.code.builds_executable;
    share_modules_among_types(context.host, files, indexes.collect(), builds_executable);
    let mut roots: Vec<u32> = Vec::with_capacity(entry_points.len());
    let mut order: Vec<u32> = Vec::with_capacity(files.len());
    let mut seen = vec![false; files.len()];
    let mut stack: Vec<(u32, usize)> = Vec::new();
    for entry_point in &entry_points {
        let root = index_of[&context.canonical_key(entry_point.key)];
        roots.push(root);
        if !std::mem::replace(&mut seen[root as usize], true) {
            files[root as usize].target.key = entry_point.key;
            stack.push((root, 0));
        }
        while let Some(top) = stack.last_mut() {
            let (index, next) = *top;
            let file = &files[index as usize];
            match file.code_targets().get(next) {
                Some(&target) => {
                    let reached = file.targets[next];
                    top.1 += 1;
                    if !std::mem::replace(&mut seen[reached as usize], true) {
                        files[reached as usize].target.key = target.key;
                        stack.push((reached, 0));
                    }
                }
                None => {
                    order.push(index);
                    stack.pop();
                }
            }
        }
    }
    debug_assert!(order.len() <= files.len());

    let mut entry_of = vec![0u32; files.len()];
    for (entry, &index) in order.iter().enumerate() {
        entry_of[index as usize] = entry as u32;
    }
    let mut ordered = OrderedFiles {
        entries: Vec::with_capacity(order.len()),
        entry_points: (roots.iter().map(|&root| entry_of[root as usize])).collect(),
        parsed: Vec::with_capacity(order.len()),
        steps: Vec::with_capacity(order.len()),
    };
    for &index in &order {
        let file = &mut files[index as usize];
        let steps = file.code_targets().iter();
        let steps = steps.map(|target| target.increases_depth).collect();
        let mut targets = std::mem::take(&mut file.targets);
        for target in &mut targets {
            *target = entry_of[*target as usize];
        }
        ordered.steps.push(steps);
        ordered.entries.push(CodeEntry {
            key: file.target.key,
            host_module: file.target.host_module,
            role: FileRole::TypesOnly,
            package_depth: u32::MAX,
            targets,
            predicted_type_files: Vec::new(),
            jsdoc_imports: Vec::new(),
            loaded: Guarded::new(None),
            code: Guarded::new(None),
            payload: None,
            settings: None,
            package: None,
            side_effects: DeclaredSideEffects::Unspecified,
            file: None,
        });
        ordered.parsed.push(Guarded::new(file.parsed.take()));
    }
    ordered
}

fn compute_package_depths(
    host: &dyn CodeHost,
    entries: &[CodeEntry<'_, '_>],
    entry_points: &[u32],
    steps: &[Vec<bool>],
) -> Vec<u32> {
    let mut depths = vec![u32::MAX; entries.len()];
    let mut queue: VecDeque<(u32, u32)> = VecDeque::new();
    for &entry_point in entry_points {
        let entry = &entries[entry_point as usize];
        // An entry point that is only evaluated text is not part of the program. It begins where a file of a package does,
        // so that what the program also loads has the depth that it has without this entry point.
        let depth = u32::from(host.is_evaluated_text(entry.key.path));
        if depth < depths[entry_point as usize] {
            depths[entry_point as usize] = depth;
            match depth {
                0 => queue.push_front((entry_point, depth)),
                _ => queue.push_back((entry_point, depth)),
            }
        }
    }
    while let Some((index, depth)) = queue.pop_front() {
        let index = index as usize;
        if depths[index] != depth {
            continue;
        }
        for (at, &increases_depth) in steps[index].iter().enumerate() {
            let target = entries[index].targets[at];
            let target_depth = depth + u32::from(increases_depth);
            let lowest_depth = &mut depths[target as usize];
            if target_depth >= *lowest_depth {
                continue;
            }
            *lowest_depth = target_depth;
            match increases_depth {
                true => queue.push_back((target, target_depth)),
                false => queue.push_front((target, target_depth)),
            }
        }
    }
    depths
}

#[derive(Default)]
struct CopiesInSession<'s, 'r> {
    settings: Guarded<FxHashMap<&'r TranspileSettings, &'s TranspileSettings>>,
    packages: Guarded<FxHashMap<&'r [u8], EnclosingPackage<'s>>>,
    listed: Guarded<FxHashMap<&'r [u8], DeclaredSideEffects<'s>>>,
}

impl<'s, 'r> CopiesInSession<'s, 'r> {
    fn copy_to_session(
        &self,
        context: &CodeLoadContext<'_, 's, 'r>,
        path: &[u8],
        parsed: &ParsedCodeFile<'s, 'r>,
        update: &mut EntryUpdate<'s, 'r>,
    ) {
        let session = context.session;
        let arena = session.arena();
        let analyzed = &parsed.code.analyzed;
        let keep_settings = || &*session.keep(analyzed.settings.clone());
        update.settings =
            Some(*(self.settings.lock().entry(analyzed.settings)).or_insert_with(keep_settings));
        update.package = analyzed.package.map(|package| {
            *(self.packages.lock().entry(package.directory)).or_insert_with(|| EnclosingPackage {
                directory: slice_in(package.directory, arena),
                name: slice_in(package.name, arena),
                version: slice_in(package.version, arena),
            })
        });
        update.side_effects = match analyzed.side_effects {
            DeclaredSideEffects::Unspecified => DeclaredSideEffects::Unspecified,
            _ if context.resolver.is_found_with_side_effects(path) => {
                DeclaredSideEffects::Unspecified
            }
            DeclaredSideEffects::None => DeclaredSideEffects::None,
            DeclaredSideEffects::Listed {
                directory,
                entries: patterns,
            } => *(self.listed.lock().entry(directory)).or_insert_with(|| {
                let patterns = patterns.iter().map(|pattern| slice_in(pattern, arena));
                DeclaredSideEffects::Listed {
                    directory: slice_in(directory, arena),
                    entries: arena.alloc_slice_fill_iter(patterns),
                }
            }),
        };
    }
}

#[cfg(test)]
mod tests;
