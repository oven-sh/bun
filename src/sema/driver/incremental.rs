//! `incremental`, `composite` and `--build`: a check reuses what the last one found in the files that no change can have affected.
//!
//! - If nothing has changed, no file is parsed.
//! - If files were edited but name the same modules, only what the affected files can look into is loaded (`check_edits`).
//! - Otherwise the whole program is loaded, and the affected files are checked (`check_program`).

mod affected;
mod ahead;
mod inputs;
mod moved;
mod state;

use crate::{Diagnostic, Report, Request, global, host, sort_and_deduplicate_with};
use affected::{Need, affected_files, needs};
use ahead::declarations_to_infer;
use bun_core::strings::contains_char;
use bun_paths::Path;
use bun_sema::check::Encounter;
use bun_sema::config::Project;
use bun_sema::json::Json;
use bun_sema::program::surface::{Surface, hash_of, hash_of_bytes};
use bun_sema::program::{FileId, Files, Sym};
use bun_sema::resolve::{
    CaseSensitivity, Host, basename, displayed_path, get_relative_path_from_directory,
    is_script_to_host_alone, join, parent_directory, typescript_path,
};
use bun_sema::util::{FxHashMap, FxHashSet, SharedSort};
use bun_sys::{E, Fd, O, Tag};
pub(crate) use inputs::Stamps;
use inputs::{IncrementalHost, NO_STAMP, Queries, QueryKind, View};
use moved::moved_files;
use state::{
    Edge, File, HAS_INCLUDE_PROBLEMS, IS_CHECKED, IS_PENDING, IS_UNPARSED, NO_FILE,
    SEARCHES_PROGRAM, SHARES_ERRORS, SPECIFIES_ESM, State,
};
use std::borrow::Cow;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

/// `tsc` would discard a file in this format and check everything again, so the two don't share one.
const EXTENSION: &[u8] = b".bun-check.tsbuildinfo";
/// Comparing the text of fewer files on every run costs less than saving their new stamps.
const MIN_STAMPS_TO_SAVE: usize = 32;
/// These print something about every file of the program.
const LISTING_OPTIONS: [&[u8]; 3] = [b"listFiles", b"explainFiles", b"traceResolution"];

#[derive(Copy, Clone, Default, PartialEq, Eq)]
pub enum Incremental {
    /// Nothing is read or written, whatever the options say.
    #[default]
    Never,
    AsConfigured,
    /// `--force`: the last run's results aren't read.
    Afresh,
}

/// `declarations_to_infer`, for the files that `Pass::select` has chosen.
pub(crate) type ToInfer<'p> =
    &'p (dyn Fn(&Files<'_>, &dyn Fn() -> bool) -> Option<Vec<Sym>> + Sync);

/// One load of the program, and the check of some of its files.
pub(crate) struct Pass<'p> {
    /// Takes the files that a full check would check. Returns which files to look at, by `FileId`, or `None` to check nothing.
    pub(crate) select: &'p mut dyn FnMut(&Files<'_>, &[FileId]) -> Option<Vec<bool>>,
    pub(crate) to_infer: ToInfer<'p>,
    /// Stays `None` if the check stops before the types. Otherwise the `Report` lacks what is here.
    pub(crate) found: &'p mut Option<Found>,
}

pub(crate) struct Found {
    /// Each list is about one file, and isn't empty.
    pub(crate) semantic: Vec<Vec<Diagnostic>>,
    pub(crate) declaration: Vec<Vec<Diagnostic>>,
    /// The checked files for which `Program::has_searched_program`.
    pub(crate) searching: Vec<FileId>,
    /// `Program::take_variances_of_cycles`
    pub(crate) variances: Vec<(FileId, [u64; 2])>,
    /// `Program::take_files_that_share_errors`
    pub(crate) sharing: Vec<FileId>,
    /// `Program::take_files_reporting_once`
    pub(crate) reporting_once: Vec<FileId>,
    /// `Program::take_encounters`
    pub(crate) encounters: Vec<Encounter>,
}

/// Hashes of a project's configuration.
#[derive(Copy, Clone, Hash)]
pub(crate) struct Fingerprint {
    /// The same in a checkout at another path.
    options: u64,
    roots: u64,
}

/// An absolute path is hashed as the way to it from the project's directory.
fn hash_in_project(project: &Project, text: &[u8]) -> u64 {
    let directory = parent_directory(&project.config_path);
    let path: Cow<'_, [u8]> = match text {
        _ if directory.is_empty() => return hash_of(&(false, text)),
        [b'/', ..] => text.into(),
        // `paths` has displayed paths.
        [b'a'..=b'z' | b'A'..=b'Z', b':', b'/' | b'\\', ..] => join(directory, text).into(),
        _ => return hash_of(&(false, text)),
    };
    hash_of(&(
        true,
        get_relative_path_from_directory(directory, &path, CaseSensitivity::Sensitive),
    ))
}

impl Fingerprint {
    pub(crate) fn of(project: &Project) -> Fingerprint {
        let mut options = hash_of_bytes(basename(&project.config_path));
        for (name, value) in &project.raw_compiler_options {
            if matches!(&name[..], b"pretty" | b"quiet" | b"tsBuildInfoFile")
                || LISTING_OPTIONS.contains(&&name[..])
            {
                continue;
            }
            options = hash_of(&(options, name, value.as_array().map(<[Json]>::len)));
            for item in value
                .as_array()
                .unwrap_or_else(|| std::slice::from_ref(value))
            {
                let item = match item {
                    Json::String(it) => hash_in_project(project, it),
                    _ => {
                        let mut text = Vec::new();
                        item.stringify(&mut text);
                        hash_of_bytes(&text)
                    }
                };
                options = hash_of(&(options, item));
            }
        }
        // `raw_compiler_options` lacks `paths`.
        for (pattern, substitutions) in project.options.paths.iter() {
            options = hash_of(&(options, pattern, substitutions.len()));
            for it in substitutions {
                options = hash_of(&(options, hash_in_project(project, it)));
            }
        }
        Fingerprint {
            options: hash_of(&(
                options,
                hash_in_project(project, &project.options.paths_base_dir),
            )),
            roots: hash_of(&(
                &project.config_path,
                &project.files,
                &project.options.include_specs,
                &project.options.file_specs,
            )),
        }
    }
}

pub(crate) struct Context<'a> {
    pub(crate) host: &'a dyn Host,
    pub(crate) request: &'a Request<'a>,
    pub(crate) stamps: &'a Stamps,
    /// Of the projects that it references, directly or not.
    pub(crate) references: &'a [Fingerprint],
    /// True if `host` has given wrong answers, and the caller will start over.
    pub(crate) is_outdated: &'a dyn Fn() -> bool,
    pub(crate) started: Instant,
    /// The request reports the project, so it may save the state of its check.
    pub(crate) is_reported: bool,
    /// `check_named_files`
    pub(crate) check: &'a dyn Fn(&dyn Host, Project, Option<Pass<'_>>) -> Report,
}

fn is_set_to(project: &Project, option: &[u8], value: bool) -> bool {
    let mut options = project.raw_compiler_options.iter();
    options.any(|it| it.0 == option && it.1.as_bool() == Some(value))
}

fn is_on(project: &Project, option: &[u8]) -> bool {
    is_set_to(project, option, true)
}

/// `GetBuildInfoFileName`, with `EXTENSION`. `None`: the check isn't incremental.
fn path_of_state(project: &Project, context: &Context<'_>) -> Option<Vec<u8>> {
    let (options, request) = (&project.options, context.request);
    let is_incremental = request.plan_options.incremental != Incremental::Never
        && context.is_reported
        && (options.is_incremental || request.build && !is_set_to(project, b"incremental", false))
        && request.paths.is_empty()
        && project.errors.is_empty()
        && !(options.no_check || is_on(project, b"listFilesOnly"));
    let name = is_incremental.then(|| project.get_build_info_file_name())?;
    let stem = name.strip_suffix(b".tsbuildinfo").unwrap_or(&name);
    (!project.config_path.is_empty()).then(|| [stem, EXTENSION].concat())
}

pub(crate) fn check(context: &Context<'_>, project: Project) -> Report {
    let Context { host, request, .. } = *context;
    // What a content mapper returns can depend on anything. Its `package.json`, which decides what imports resolve to
    // even if it doesn't run, isn't in a `Fingerprint`.
    let has_mappers = host.content_mapper_processes().is_some()
        || (project.options.all_content_mapper_extensions().next()).is_some();
    let path = path_of_state(&project, context).filter(|_| !has_mappers);
    let report = path.and_then(|path| {
        let (own, options) = (Fingerprint::of(&project), &project.options);
        let all = || std::iter::once(&own).chain(context.references);
        // Debug builds of different code have the same revision.
        let executable = bun_core::env::IS_DEBUG.then(bun_core::self_exe_path);
        let built = executable.and_then(|it| Some(bun_sys::stat(it.ok()?).ok()?.st_mtime));
        let key = hash_of(&(
            (bun_core::Global::package_json_version_with_revision, built),
            (
                hash_in_project(&project, &host::from_native(request.cwd)),
                request.threads,
                host.case_sensitivity() == CaseSensitivity::Sensitive,
            ),
            (
                options.is_build,
                options.is_only_checked,
                options.writes_declaration_files,
            ),
            all().map(|it| it.options).collect::<Vec<_>>(),
        ));
        let roots: Vec<u64> = all().map(|it| it.roots).collect();
        let check = Check {
            context,
            project: &project,
            path,
            key,
            roots: hash_of(&(roots, host.read(&project.config_path))),
            parked: Default::default(),
        };
        let report = check.run();
        let parked = std::mem::take(&mut *check.parked.lock());
        parked
            .into_iter()
            .for_each(|it| host.drop_before_the_process_ends(it));
        let mut report = report?;
        report.load_time = context.started.elapsed().saturating_sub(report.check_time);
        Some(report)
    });
    report.unwrap_or_else(|| (context.check)(host, project, None))
}

fn map_in_parallel<T: Send + Sync>(
    host: &dyn Host,
    count: usize,
    make: &(dyn Fn(usize) -> T + Sync),
) -> Vec<T> {
    let all: Vec<OnceLock<T>> = (0..count).map(|_| OnceLock::new()).collect();
    host.parallel(count, &|index| _ = all[index].set(make(index)));
    all.into_iter().filter_map(OnceLock::into_inner).collect()
}

fn index_by_path<'a>(files: &'a [File]) -> FxHashMap<&'a [u8], u32> {
    files.iter().map(|it| &it.path[..]).zip(0..).collect()
}

/// For each of `Results::encounters`, the first file that has it.
fn first_encounters(files: &[File]) -> FxHashMap<u64, usize> {
    let files = files.iter().enumerate().rev();
    (files.flat_map(|(index, file)| file.results.encounters.iter().map(move |&it| (it, index))))
        .collect()
}

struct Check<'a> {
    context: &'a Context<'a>,
    project: &'a Project,
    path: Vec<u8>,
    /// Hash of all that makes a `State` useless if it changes.
    key: u64,
    /// `State::roots`
    roots: u64,
    /// What a pass leaves to be dropped when the process ends. Dropped before the next pass starts.
    parked: bun_threading::Guarded<Vec<bun_sema::session::Session>>,
}

impl Check<'_> {
    /// `None`: it takes a check that isn't incremental.
    fn run(&self) -> Option<Report> {
        let Context { host, stamps, .. } = *self.context;
        let is_read = self.context.request.plan_options.incremental != Incremental::Afresh
            && host::is_regular_file(&self.path);
        let bytes = is_read.then(|| self.read()).flatten().unwrap_or_default();
        let Some(mut old) = State::decode(&bytes, self.key) else {
            return self.check_program(&State::default(), true);
        };
        if old.roots != self.roots {
            return self.check_program(&old, true);
        }
        let has_other_inputs = AtomicBool::new(false);
        let versions = map_in_parallel(host, old.files.len(), &|index| {
            let file = &old.files[index];
            stamps.version(host, &file.path, (file.facts.stamp, file.facts.text))
        });
        host.parallel(old.queries.len(), &|index| {
            if !old.queries[index].holds(host, stamps) {
                has_other_inputs.store(true, Ordering::Relaxed);
            }
        });
        if (self.context.is_outdated)() {
            return Some(Report::default());
        }
        if has_other_inputs.into_inner() || versions.contains(&None) {
            return self.check_program(&old, true);
        }
        if LISTING_OPTIONS.iter().any(|it| is_on(self.project, it)) {
            return self.check_program(&old, false);
        }
        let (mut edited, mut new_stamps) = (Vec::new(), 0);
        for (index, (stamp, text)) in versions.into_iter().flatten().enumerate() {
            let facts = &mut old.files[index].facts;
            new_stamps += usize::from(std::mem::replace(&mut facts.stamp, stamp) != stamp);
            edited.extend((text != facts.text).then_some(index));
        }
        if edited.is_empty() {
            if new_stamps >= MIN_STAMPS_TO_SAVE {
                // The saved state is right without them.
                let _ = self.save(&old);
            }
            return self.complete(Report::default(), &old);
        }
        old.tail.take_if(|_| new_stamps >= MIN_STAMPS_TO_SAVE);
        (self.check_edits(&old, &edited)).or_else(|| self.check_program(&old, false))
    }

    fn pass(
        &self,
        view: View<'_>,
        project: Project,
        select: &mut dyn FnMut(&Files<'_>, &[FileId]) -> Option<Vec<bool>>,
        to_infer: ToInfer<'_>,
    ) -> (Report, Option<Found>) {
        let Context { host, stamps, .. } = *self.context;
        drop(std::mem::take(&mut *self.parked.lock()));
        let parked = &self.parked;
        let host = IncrementalHost {
            host,
            stamps,
            view,
            parked,
        };
        let mut found = None;
        let pass = Pass {
            select,
            to_infer,
            found: &mut found,
        };
        ((self.context.check)(&host, project, Some(pass)), found)
    }

    /// Nothing has changed but the text of the files `edited`. `None`: it takes the whole program.
    fn check_edits(&self, old: &State, edited: &[usize]) -> Option<Report> {
        let (host, options) = (self.context.host, &self.project.options);
        let mut files: Vec<File> = old.files.iter().map(File::borrowed).collect();
        let parsed = map_in_parallel(host, edited.len(), &|at| {
            let file = &old.files[edited[at]];
            let text = host.read(&file.path)?;
            let surface =
                Surface::of_text(host, options, &file.path, file.has(SPECIFIES_ESM), &text);
            Some((hash_of_bytes(&text), surface?))
        });
        for (&index, parsed) in edited.iter().zip(parsed) {
            let ((text, surface), file) = (parsed?, &mut files[index]);
            if surface.specifiers != file.surface().specifiers {
                return None;
            }
            file.facts.text = text;
            file.set_surface(&surface);
        }
        let in_old: Vec<u32> = (0..files.len() as u32).collect();
        let is_affected = affected_files(&old.files, &files, &in_old, false)?;
        let mut affected = files.iter().zip(&is_affected).filter(|it| *it.1);
        if affected.any(|it| it.0.has(SEARCHES_PROGRAM | HAS_INCLUDE_PROBLEMS)) {
            return None;
        }

        let by_path = index_by_path(&old.files);
        let index = |path: &[u8]| by_path.get(path).copied().unwrap_or(NO_FILE);
        let roots: Vec<u32> = self.project.files.iter().map(|it| index(it)).collect();
        let mut is_root = vec![false; files.len()];
        (roots.iter().filter(|&&it| it != NO_FILE)).for_each(|&it| is_root[it as usize] = true);
        let mut needs = needs(&files, &is_affected, &|it| {
            let path = &files[it].path;
            is_root[it]
                && (path.ends_with(b".ts") || path.ends_with(b".tsx"))
                && bun_core::strings::index_of_any(path, b"\"\\\r\n").is_none()
        });
        // `is_checked_first` has to be as in the whole program.
        if let Some(need) = roots.first().and_then(|&it| needs.get_mut(it as usize)) {
            *need = Need::Name.max(*need);
        }
        let need_of = |index: u32| needs.get(index as usize).copied().unwrap_or(Need::All);
        let mut references: FxHashMap<u32, Vec<u8>> = FxHashMap::default();
        for (file, _) in files.iter().zip(&needs).filter(|it| *it.1 >= Need::Place) {
            if need_of(file.facts.first_importer) == Need::Place {
                let line = [
                    b"/// <reference path=\"",
                    typescript_path(&file.path),
                    b"\" />\n",
                ];
                references
                    .entry(file.facts.first_importer)
                    .or_default()
                    .extend(line.concat());
            }
        }
        let mut project = self.project.clone();
        let mut is_loaded = roots.iter().map(|&it| need_of(it) >= Need::Name);
        project.files.retain(|_| is_loaded.next() == Some(true));
        project.options.files.clone_from(&project.files);
        let index_of: OnceLock<Vec<u32>> = OnceLock::new();
        // Whatever the check looks into has to be as it is in the whole program, and in the same order.
        let mut select = |loaded: &Files<'_>, _: &[FileId]| {
            let indices = loaded.modules.iter().map(|it| index(it.file_name()));
            let index_of = index_of.get_or_init(|| indices.collect());
            let is_seen = |&index: &u32| needs.get(index as usize) > Some(&Need::Imports);
            let mut seen = loaded.order.to_vec();
            seen.retain(|it| is_seen(&index_of[it.idx()]));
            let is_same = map_in_parallel(host, seen.len(), &|at| {
                let index = index_of[seen[at].idx()] as usize;
                let (File { facts, edges, .. }, resolution) =
                    (&files[index], loaded.resolution(seen[at]));
                let targets = resolution.imports.iter().map(|it| index_of[it.1.idx()]);
                resolution.format == facts.format
                    && (resolution.links == facts.links || !is_affected[index])
                    && targets.eq(edges.iter().map(|it| it.target))
                    && hash_of_text(loaded, seen[at]).is_none_or(|it| it == facts.text)
            });
            let order = seen.iter().map(|it| index_of[it.idx()]);
            let is_selected = |&index: &u32| is_affected.get(index as usize) == Some(&true);
            let with_problems = loaded.files_with_include_problems();
            let has_problems = (with_problems.iter()).any(|it| is_selected(&index_of[it.idx()]));
            (order.eq(in_old.iter().copied().filter(is_seen))
                && !is_same.contains(&false)
                && !has_problems)
                .then(|| index_of.iter().map(is_selected).collect())
        };
        let stand_in = |path: &[u8]| {
            let index = Some(index(path)).filter(|&it| need_of(it) <= Need::Place)?;
            Some(references.get(&index).cloned().unwrap_or_default())
        };
        let view = View::Without(&stand_in);
        let (report, found) = self.pass(view, project, &mut select, &|loaded, is_too_late| {
            declarations_to_infer(loaded, &files, &is_affected, index_of.get()?, is_too_late)
        });
        let found = found.filter(|it| it.searching.is_empty() && report.diagnostics.is_empty());
        let state = State {
            queries: old.queries.clone(),
            files,
            ..*old
        };
        self.finish(report, state, &is_affected, &found?, index_of.get()?)
    }

    /// `has_other_inputs`: see `affected_files`.
    fn check_program(&self, old: &State, has_other_inputs: bool) -> Option<Report> {
        let Context { host, stamps, .. } = *self.context;
        let config_path = &self.project.config_path[..];
        let moved: OnceLock<Vec<File>> = OnceLock::new();
        let selected = OnceLock::new();
        let mut select = |loaded: &Files<'_>, to_check: &[FileId]| {
            let has_moved = !old.files.is_empty() && old.config_path != config_path;
            let disputed = loaded.hash_of_disputed_synthetic_defaults(&|_| None);
            // `moved_files` compares them by their former paths.
            let has_same_disputes = has_moved || disputed == old.disputed;
            let old: &[File] = match has_moved {
                false => &old.files,
                true => moved.get_or_init(|| {
                    moved_files(host, loaded, old, config_path).unwrap_or_default()
                }),
            };
            let mut order = loaded.order.to_vec();
            let mut index_of = vec![NO_FILE; loaded.modules.len()];
            (order.iter().zip(0..)).for_each(|(id, index)| index_of[id.idx()] = index);
            for (index, id) in index_of.iter_mut().zip(0..).filter(|it| *it.0 == NO_FILE) {
                *index = order.len() as u32;
                order.push(FileId(id));
            }
            let by_path = index_by_path(old);
            let in_old = order
                .iter()
                .map(|&id| by_path.get(loaded.module(id).file_name()));
            let in_old: Vec<u32> = in_old.map(|it| it.copied().unwrap_or(NO_FILE)).collect();
            let importers = loaded.first_importers();
            let mut files = map_in_parallel(host, order.len(), &|index| {
                let (id, before) = (order[index], old.get(in_old[index] as usize));
                let mut file = describe(host, stamps, loaded, id, &index_of, before);
                file.facts.first_importer =
                    importers[id.idx()].map_or(NO_FILE, |it| index_of[it.idx()]);
                file
            });
            let with_problems = loaded.files_with_include_problems();
            for (flag, ids) in [
                (IS_CHECKED, to_check),
                (HAS_INCLUDE_PROBLEMS, &with_problems),
            ] {
                files.iter_mut().for_each(|it| it.set(flag, false));
                (ids.iter()).for_each(|it| files[index_of[it.idx()] as usize].set(flag, true));
            }
            let is_affected = has_same_disputes
                .then(|| affected_files(old, &files, &in_old, has_other_inputs))
                .flatten()
                .unwrap_or_else(|| vec![true; files.len()]);
            let (_, is_affected, index_of, _) =
                selected.get_or_init(|| (files, is_affected, index_of, disputed));
            Some(
                index_of
                    .iter()
                    .map(|&it| is_affected[it as usize])
                    .collect(),
            )
        };
        let queries = Queries::default();
        let (view, project) = (View::Whole(&queries), self.project.clone());
        let (mut report, found) = self.pass(view, project, &mut select, &|loaded, is_too_late| {
            let (files, is_affected, index_of, _) = selected.get()?;
            declarations_to_infer(loaded, files, is_affected, index_of, is_too_late)
        });
        let (files, is_affected, index_of, disputed) = selected.into_inner().unwrap_or_default();
        let Some(found) = found else {
            // No state with such an error is saved, so the other files have none. The old one stays for the run after the fix.
            report.files_not_checked = files.iter().filter(|it| it.has(IS_CHECKED)).count();
            let lacks_output =
                crate::emits_despite_errors(&self.project.options) && is_affected.contains(&false);
            return (!lacks_output).then_some(report);
        };
        let sources: FxHashSet<&[u8]> = files.iter().map(|it| &it.path[..]).collect();
        let queries = queries.into_sorted(|it| match it.kind {
            // A `package.json` can be a source file too.
            QueryKind::Read if it.path.ends_with(b".json") => true,
            QueryKind::Read | QueryKind::IsFile => !sources.contains(&it.path[..]),
            _ => true,
        });
        drop(sources);
        let state = State {
            config_path,
            roots: self.roots,
            disputed,
            has_bun_types_installed: report.has_bun_types_installed,
            queries,
            files,
            tail: None,
        };
        self.finish(report, state, &is_affected, &found, &index_of)
    }

    /// Replaces the results of the affected files, and saves the state. `index_of`: by `FileId`.
    fn finish(
        &self,
        mut report: Report,
        mut state: State,
        is_affected: &[bool],
        found: &Found,
        index_of: &[u32],
    ) -> Option<Report> {
        enum DiagnosticList {
            Semantic,
            Declaration,
        }
        let files = &mut state.files;
        let reported_once: Vec<u64> = files.iter().map(|it| it.facts.reported_once).collect();
        let is_repeated = files.iter().any(|it| it.has(IS_PENDING));
        let is_partial = is_affected.contains(&false);
        // If these change, a file that was skipped may be the first to get to the same types, and in another way.
        let encounters = first_encounters(files);
        for (file, _) in files.iter_mut().zip(is_affected).filter(|it| *it.1) {
            (file.results, file.facts.reported_once) = Default::default();
            file.set(SEARCHES_PROGRAM | SHARES_ERRORS | IS_PENDING, false);
        }
        for (flag, ids) in [
            (SEARCHES_PROGRAM, &found.searching),
            (SHARES_ERRORS, &found.sharing),
        ] {
            for id in ids {
                files.get_mut(index_of[id.idx()] as usize)?.set(flag, true);
            }
        }
        let key = |it: &Encounter| (it.visited, it.file, it.hash);
        let alike = found.encounters.chunk_by(|a, b| key(a) == key(b));
        for (repeat, it) in alike.flat_map(|it| it.iter().enumerate()) {
            let path = &files.get(index_of[it.file.idx()] as usize)?.path;
            let hash = hash_of(&(hash_in_project(self.project, path), it.hash, repeat));
            let results = &mut files.get_mut(index_of[it.visited.idx()] as usize)?.results;
            if !results.encounters.contains(&hash) {
                results.encounters.push(hash);
            }
        }
        for id in &found.reporting_once {
            let facts = &mut files.get_mut(index_of[id.idx()] as usize)?.facts;
            facts.reported_once = hash_of(&(facts.reported_once, REPORTS_ONCE));
        }
        for (lists, kind) in [
            (&found.semantic, DiagnosticList::Semantic),
            (&found.declaration, DiagnosticList::Declaration),
        ] {
            let encode = |at: usize| state::encode_diagnostics(&lists[at]);
            for (list, bytes) in
                lists
                    .iter()
                    .zip(map_in_parallel(self.context.host, lists.len(), &encode))
            {
                let File { results, facts, .. } =
                    files.get_mut(index_of[list[0].file?.idx()] as usize)?;
                for it in list
                    .iter()
                    .filter(|it| bun_sema::check::is_reported_once(it.code))
                {
                    facts.reported_once = hash_of(&(facts.reported_once, &it.text));
                }
                let related = list.iter().flat_map(|it| &it.related);
                results
                    .related
                    .extend(related.map(|it| hash_of_bytes(&it.path)));
                results.related.shared_sort_unstable();
                results.related.dedup();
                match kind {
                    DiagnosticList::Semantic => results.semantic.to_mut().extend(bytes),
                    DiagnosticList::Declaration => results.declaration.to_mut().extend(bytes),
                }
            }
        }
        let mut emitted: FxHashMap<_, _> = report.declaration_files.drain(..).collect();
        for (file, _) in files.iter_mut().zip(is_affected).filter(|it| *it.1) {
            file.results.declaration_file = emitted.remove(&file.path[..]).map(Cow::Owned);
        }
        // They can depend on where the cycle is entered, and the files that were skipped were checked with the saved ones.
        let (mut is_replaced, mut has_other_variances) = (is_affected.to_vec(), false);
        if !is_partial {
            files.iter_mut().for_each(|it| it.variances.clear());
        }
        for (id, measured) in &found.variances {
            let index = index_of[id.idx()] as usize;
            let saved = &mut files.get_mut(index)?.variances;
            if !saved.contains(measured) {
                has_other_variances |= saved.iter().any(|it| it[0] == measured[0]);
                saved.push(*measured);
                is_replaced[index] = true;
            }
        }
        let mut sharing = (0..files.len()).filter(|&it| files[it].has(SHARES_ERRORS));
        let lacks_some = !found.sharing.is_empty()
            && sharing.any(|it| !is_affected[it] && files[it].has(IS_CHECKED));
        let takes_all = lacks_some && is_repeated
            || is_partial && (has_other_variances || first_encounters(files) != encounters)
            || is_partial
                && !files
                    .iter()
                    .map(|it| it.facts.reported_once)
                    .eq(reported_once);
        // An error without a file can't be traced to what caused it.
        let is_reusable = report.diagnostics.is_empty()
            && report.incomplete.is_empty()
            && !(self.context.is_outdated)();
        if lacks_some || takes_all {
            for file in files {
                file.set(
                    IS_PENDING,
                    takes_all || !is_reusable || file.has(SHARES_ERRORS),
                );
            }
            return self.check_program(&state, false);
        }
        let mut report = self.complete(report, &state)?;
        // With `-b` alone nobody asked for the file, so a read-only project can still be checked.
        if is_reusable
            && self.append(&state, &is_replaced).is_none()
            && let Err(error) = self.save(&state)
            && self.project.options.is_incremental
        {
            let args = [&displayed_path(&self.path)[..], error.name()].map(<[u8]>::to_vec);
            report
                .diagnostics
                .insert(0, global(COULD_NOT_WRITE_FILE, &args));
        }
        Some(report)
    }

    /// Adds the results of every file.
    fn complete(&self, mut report: Report, state: &State) -> Option<Report> {
        let decode = |bytes_of: for<'f> fn(&'f File) -> &'f [u8]| {
            let files: Vec<&File> = state
                .files
                .iter()
                .filter(|it| !bytes_of(it).is_empty())
                .collect();
            let decode =
                |at: usize| state::decode_diagnostics(&files[at].path, bytes_of(files[at]));
            let lists = map_in_parallel(self.context.host, files.len(), &decode).into_iter();
            Some(lists.collect::<Option<Vec<_>>>()?.into_iter().flatten())
        };
        let mut lists: Vec<_> = decode(|it| &it.results.semantic)?.collect();
        if crate::reports_declaration_errors(&self.project.options, &report.diagnostics, &lists) {
            lists.extend(decode(|it| &it.results.declaration)?);
        }
        sort_and_deduplicate_with(&mut report.diagnostics, lists);
        let emitted = |it: &File| {
            Some((
                it.path.to_vec(),
                it.results.declaration_file.as_ref()?.to_vec(),
            ))
        };
        report.declaration_files = state.files.iter().filter_map(emitted).collect();
        report.has_bun_types_installed = state.has_bun_types_installed;
        report.scripts_to_host_alone = (state.files.iter().map(|it| &it.path[..]))
            .filter(|it| is_script_to_host_alone(self.context.host, it))
            .map(<[u8]>::to_vec)
            .collect();
        let checked = state.files.iter().filter(|it| it.has(IS_CHECKED)).count();
        report.files_reused = checked.saturating_sub(report.files_checked);
        report.files_checked = checked;
        Some(report)
    }

    /// `path`, for a system call. A file's name ends at a NUL, and on Windows at the `:` that names one of its streams.
    fn native_path(&self) -> bun_sys::Maybe<&[u8]> {
        let path = host::to_native(&self.path);
        if contains_char(path, 0) || cfg!(windows) && contains_char(basename(path), b':') {
            return Err(bun_sys::Error::from_code(E::EINVAL, Tag::open));
        }
        Ok(path)
    }

    /// Most of the time goes into page faults, which threads take in parallel.
    fn read(&self) -> Option<Vec<u8>> {
        const PIECE: usize = 1 << 20;
        let file = bun_sys::File::openat(Fd::cwd(), self.native_path().ok()?, O::RDONLY, 0).ok()?;
        let mut bytes = vec![0; u32::try_from(file.get_end_pos().ok()?).ok()? as usize];
        let pieces: Vec<_> = bytes
            .chunks_mut(PIECE)
            .map(bun_threading::Guarded::new)
            .collect();
        let is_read = map_in_parallel(self.context.host, pieces.len(), &|at| {
            let mut piece = pieces[at].lock();
            file.pread_all(&mut piece, (at * PIECE) as u64)
                .is_ok_and(|it| it == piece.len())
        });
        drop(pieces);
        (!is_read.contains(&false)).then_some(bytes)
    }

    /// `None`: it takes `save`.
    fn append(&self, state: &State, is_replaced: &[bool]) -> Option<()> {
        let (block, path) = (state.encode_update(is_replaced)?, self.native_path().ok()?);
        let file = bun_sys::File::openat(Fd::cwd(), path, O::WRONLY | O::APPEND | O::NOFOLLOW, 0);
        file.ok()?.write_all(&block).ok()
    }

    /// A run that reads it at the same time gets the old file or the new one.
    fn save(&self, state: &State) -> bun_sys::Maybe<()> {
        let path = Path::from(self.native_path()?);
        let mut temporary = Path::from(path.as_bytes());
        write!(temporary, ".{:x}.tmp", bun_core::fast_random());
        let create = || bun_sys::Tmpfile::create(Fd::cwd(), &*temporary);
        let file = create().or_else(|_| {
            bun_sys::mkdir_recursive(host::to_native(parent_directory(&self.path)))?;
            create()
        })?;
        bun_sys::File::borrow(&file.file.fd()).write_all(&state.encode(self.key))?;
        file.close().rename_to(Fd::cwd(), &path)
    }
}

pub(crate) const COULD_NOT_WRITE_FILE: u32 = 5033;
/// Also for an error that a directive suppresses.
const REPORTS_ONCE: &str = "reports once";

/// `None` if the program doesn't keep the text.
fn hash_of_text(loaded: &Files<'_>, id: FileId) -> Option<u64> {
    let module = loaded.module(id);
    (!module.is_lib() && !host::is_bundled(module.file_name()))
        .then(|| hash_of_bytes(&loaded.hir(id).text))
}

/// The file `id` as it's loaded, with the results of `before`.
fn describe<'a>(
    host: &dyn Host,
    stamps: &Stamps,
    loaded: &Files<'_>,
    id: FileId,
    index_of: &[u32],
    before: Option<&'a File>,
) -> File<'a> {
    let (module, resolution) = (loaded.module(id), loaded.resolution(id));
    let path = module.file_name();
    let mut file = before.map(File::borrowed).unwrap_or_else(|| File {
        path: path.to_vec().into(),
        ..Default::default()
    });
    let (stamp, text) = match hash_of_text(loaded, id) {
        Some(text) => (stamps.of(host, path), text),
        None => stamps
            .version(host, path, (NO_STAMP, 0))
            .unwrap_or_default(),
    };
    if before.is_none()
        || (file.facts.text, file.facts.format) != (text, resolution.format)
        || file.has(IS_UNPARSED) && !loaded.awaits_parse(id)
    {
        file.set_surface(&loaded.surface(id));
    }
    file.set(SPECIFIES_ESM, module.specifies_esm);
    (file.facts.stamp, file.facts.text) = (stamp, text);
    (file.facts.format, file.facts.links) = (resolution.format, resolution.links);
    let edge = |&(specifier, target, _, mode): &(_, FileId, _, _)| Edge {
        specifier,
        target: index_of[target.idx()],
        mode,
    };
    file.edges = resolution.imports.iter().map(edge).collect();
    let redirected = resolution.imports.iter().filter(|it| it.2);
    file.redirects = redirected.map(|it| edge(it).target).collect();
    file
}
