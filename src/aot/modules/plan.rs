#[cfg(test)]
mod tests;

use super::bindings::{
    AnswerMember, CopiedExports, Holder, ImportBinding, ModuleExport, ModuleRequest,
    SyntheticExportId, list_in_order_of_stars,
};
use super::commonjs_exports::FixedTarget;
use super::failures::ModuleFailureId;
use super::graph::ModuleGraph;
use super::imports::{MockedModules, NamedMember};
use super::interop::ModuleKind;
use super::order::{OrderParts, SiteKey};
use super::requests::Spelling;
use super::spelled_files::TextThatSpellsFile;
use super::test_run_evictions::{NamedByCopies, is_marked};
use super::wrapped::InnerModuleKind;
use crate::builtins::RuntimeModule;
use crate::ir::generated::ModuleRequestKind;
use crate::ir::parallel::{InParallel, collect_from_each, for_each_mut, map_each};
use crate::load::contents::load_names::{
    PathAlone, find_module_looked_up_in_cache, find_why_resolver_takes_name_for_path,
};
use crate::load::sources::EntryPoint;
use crate::statistics::{Stage, StepClock};
use bun_ast::Loader;
use bun_sema::atom::Atom;
use bun_sema::bind::SymbolId;
use bun_sema::components::strongly_connected_components;
use bun_sema::hir::{ExprId, FnId, ImportEqualsId, PatId, StmtId};
use bun_sema::import_sites::ImportSiteKind;
use bun_sema::program::{FileId, Files, Sym};
use bun_sema::resolve::ExternalKind;
use bun_sema::util::{FxHashMap, FxHashSet, find_by_key};
use bun_sort::SortByNumber;
use core::ops::Range;
use smallvec::SmallVec;
use std::borrow::Cow;

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum ModuleRef {
    File(FileId),
    Inner {
        file: FileId,
        callback: FnId,
    },
    /// The facade of a CommonJS module: the synthetic ES module that wraps it so that `import` can load it.
    Facade(FileId),
    Check(FileId),
    Runtime(RuntimeModule),
    External {
        importer: FileId,
        specifier: Atom,
        type_attribute: Option<Loader>,
    },
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Shape {
    EsModule,
    Names,
    Value,
    AsToday,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Site {
    Evaluate {
        target: ModuleRef,
        is_bare: bool,
        records: bool,
    },
    AsToday,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum View {
    Namespace(ModuleRef),
    Exports(ModuleRef),
}

/// What the build knows of `__esModule`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum KnownMarker {
    Present,
    Absent,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Member {
    Variable(SyntheticExportId),
    Copy(SyntheticExportId),
    Binding(Sym),
    Undefined,
    Marker(KnownMarker),
    OnObject,
}

/// What a getter of a module's exports returns where every variable of `holders` is set. It throws elsewhere.
pub struct MemberBehindGetters {
    pub holders: SmallVec<[Sym; 2]>,
    pub member: Member,
}

#[derive(Copy, Clone, Debug)]
pub(super) struct StoredSite {
    pub referrer: ModuleRef,
    pub target: ModuleRef,
    pub is_bare: bool,
}

struct LinkedFiles {
    by_importer: Vec<Vec<FileId>>,
    es_modules_by_importer: Vec<Vec<FileId>>,
    is_target: Vec<bool>,
    ways: Vec<WayOfFile>,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum TargetsBelow {
    Nothing,
    One(FileId),
    Many,
}

impl TargetsBelow {
    fn and(self, other: TargetsBelow) -> TargetsBelow {
        match (self, other) {
            (TargetsBelow::Nothing, it) | (it, TargetsBelow::Nothing) => it,
            (a, b) if a == b => a,
            _ => TargetsBelow::Many,
        }
    }
}

/// What lies behind a file, so that no root's walk has to pass a chain of files one by one.
#[derive(Copy, Clone)]
struct WayOfFile {
    targets_below: TargetsBelow,
    /// How many files lie on the shortest way to the one target below, if that is known.
    files_to_target: Option<u32>,
    leads_to_ring: bool,
    imports_file_twice: bool,
    is_imported: bool,
    /// By how many imports of files that are imported themselves.
    imports_by_imported: u32,
    /// The one ES module that the file imports, if the file is on no ring. The file leads to the targets that it imports itself and to those
    /// that the ES module leads to, in the order in which that one leads to them.
    next: Option<FileId>,
    /// How many of the file's imports stand before that one.
    imports_before_next: usize,
    /// The first file behind that chain which leads to other targets, or to the same ones in another order.
    first_stop: FileId,
    /// The first file behind it that imports more than one ES module, and how many files lie in front of that.
    branch: (FileId, u32),
    /// The last file behind it that only the file in front of it imports, and how many files lie in front of that.
    end_of_run: (FileId, u32),
}

fn find_ways(
    by_importer: &[Vec<FileId>],
    es_modules_by_importer: &[Vec<FileId>],
    is_target: &[bool],
    ring_of: &[u32],
    rings_in_order_of_imports: &[Vec<usize>],
) -> Vec<WayOfFile> {
    let way_of_unconnected = |file: u32| WayOfFile {
        targets_below: TargetsBelow::Nothing,
        files_to_target: None,
        leads_to_ring: false,
        imports_file_twice: false,
        is_imported: false,
        imports_by_imported: 0,
        next: None,
        imports_before_next: 0,
        first_stop: FileId(file),
        branch: (FileId(file), 0),
        end_of_run: (FileId(file), 0),
    };
    let mut ways: Vec<WayOfFile> = (0..by_importer.len() as u32)
        .map(way_of_unconnected)
        .collect();
    for imported in es_modules_by_importer.iter().flatten() {
        ways[imported.idx()].is_imported = true;
    }
    for (importer, imported) in by_importer.iter().enumerate() {
        if ways[importer].is_imported {
            for &file in imported {
                ways[file.idx()].imports_by_imported += 1;
            }
        }
    }
    let targets_of = move |file: FileId| {
        let imported = by_importer[file.idx()].iter().copied();
        imported.filter(move |it| is_target[it.idx()])
    };
    for ring in rings_in_order_of_imports {
        let is_ring = ring.len() > 1;
        let imported = move || {
            let imported = ring.iter().flat_map(move |&file| &by_importer[file]);
            imported.copied()
        };
        let below = imported().fold(TargetsBelow::Nothing, |below, imported| {
            below.and(match is_target[imported.idx()] {
                true => TargetsBelow::One(imported),
                false => ways[imported.idx()].targets_below,
            })
        });
        let leads_to_ring = is_ring || imported().any(|it| ways[it.idx()].leads_to_ring);
        for &file in ring {
            let mut distinct = by_importer[file].clone();
            distinct.sort_numbers();
            distinct.dedup();
            let way = &mut ways[file];
            way.targets_below = below;
            way.leads_to_ring = leads_to_ring;
            way.imports_file_twice = distinct.len() != by_importer[file].len();
        }
        let file = ring[0];
        let imports_itself = es_modules_by_importer[file].contains(&FileId(file as u32));
        if is_ring || imports_itself || by_importer[file].is_empty() {
            continue;
        }
        if matches!(below, TargetsBelow::One(_)) {
            let files_behind = |imported: FileId| match is_target[imported.idx()] {
                true => Some(0),
                false => ways[imported.idx()].files_to_target,
            };
            let behind: Option<Vec<u32>> = imported().map(files_behind).collect();
            ways[file].files_to_target = behind.and_then(|it| Some(it.into_iter().min()? + 1));
        }
        let &[next] = &es_modules_by_importer[file][..] else {
            continue;
        };
        let way_of_next = ways[next.idx()];
        if by_importer[file].len() == 1 {
            ways[file].branch = (way_of_next.branch.0, way_of_next.branch.1 + 1);
            let is_next_on_ring = rings_in_order_of_imports[ring_of[next.idx()] as usize].len() > 1;
            if way_of_next.imports_by_imported == 1 && !is_next_on_ring {
                let (end, files) = way_of_next.end_of_run;
                ways[file].end_of_run = (end, files + 1);
            }
        }
        if !ways[file].imports_file_twice {
            ways[file].next = Some(next);
            let place_of_next = by_importer[file].iter().position(|&it| it == next);
            let before_next = place_of_next.unwrap_or(0);
            ways[file].imports_before_next = before_next;
            let stop = way_of_next.first_stop;
            let way_of_stop = &ways[stop.idx()];
            let mut own = targets_of(FileId(file as u32)).peekable();
            let leads_to_the_same = own.peek().is_none()
                || (way_of_stop.next.is_some()
                    && way_of_stop.imports_before_next == before_next
                    && own.eq(targets_of(stop)));
            if leads_to_the_same {
                ways[file].first_stop = stop;
            }
        }
    }
    ways
}

struct Prefix {
    root: FileId,
    is_read_by_require: bool,
    chain: Chain,
}

#[derive(Default)]
struct Chain {
    targets: Vec<FileId>,
    /// The file whose walk finds the next targets.
    walked_from: Option<FileId>,
    targets_behind_walk: Vec<FileId>,
}

impl Prefix {
    fn walk(&self) -> Option<(FileId, bool)> {
        Some((self.chain.walked_from?, self.is_read_by_require))
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum LoadState {
    Unrequested,
    Requested,
    Fetched,
    Made,
    Recorded,
    Quiet,
    Settled,
}

#[derive(Copy, Clone)]
enum LoadJob {
    SettleFetch,
    MakeRecord,
    StoreRecord,
    LoadRequests,
    WakeIn(u32),
}

#[derive(Copy, Clone)]
struct StepsOfFile {
    root_of_state: u32,
    state: LoadState,
    last_walk: u32,
    root_that_loads_it_once: u32,
    root_of_runs: u32,
    runs_of_root: u32,
}

#[derive(Default)]
struct LoadSteps {
    root_number: u32,
    walk: u32,
    of_files: Vec<StepsOfFile>,
    jobs: Vec<(LoadJob, FileId)>,
    next_job: usize,
    jobs_awake: usize,
    to_walk: Vec<FileId>,
    walked: Vec<FileId>,
}

impl LoadSteps {
    fn begin(&mut self, file_count: usize) {
        self.root_number += 1;
        let untouched = StepsOfFile {
            root_of_state: 0,
            state: LoadState::Unrequested,
            last_walk: 0,
            root_that_loads_it_once: 0,
            root_of_runs: 0,
            runs_of_root: 0,
        };
        self.of_files.resize(file_count, untouched);
        self.jobs.clear();
        self.next_job = 0;
        self.jobs_awake = 0;
    }

    fn push(&mut self, job: LoadJob, file: FileId) {
        if !matches!(job, LoadJob::WakeIn(_)) {
            self.jobs_awake += 1;
        }
        self.jobs.push((job, file));
    }

    /// The next job, or the next file that wakes.
    fn take_job(&mut self) -> Option<(LoadJob, FileId)> {
        if self.jobs_awake == 0 {
            self.sleep_until_one_wakes();
        }
        loop {
            let &(job, file) = self.jobs.get(self.next_job)?;
            self.next_job += 1;
            match job {
                LoadJob::WakeIn(0) => return Some((job, file)),
                LoadJob::WakeIn(rounds) => self.jobs.push((LoadJob::WakeIn(rounds - 1), file)),
                _ => {
                    self.jobs_awake -= 1;
                    return Some((job, file));
                }
            }
        }
    }

    fn sleep_until_one_wakes(&mut self) {
        let mut rounds = u32::MAX;
        for (job, _) in &self.jobs[self.next_job..] {
            if let LoadJob::WakeIn(left) = job {
                rounds = rounds.min(*left);
            }
        }
        for (job, _) in &mut self.jobs[self.next_job..] {
            if let LoadJob::WakeIn(left) = job {
                *left -= rounds;
            }
        }
    }

    fn loads_once(&self, file: FileId) -> bool {
        self.of_files[file.idx()].root_that_loads_it_once == self.root_number
    }

    fn set_loads_once(&mut self, file: FileId) {
        self.of_files[file.idx()].root_that_loads_it_once = self.root_number;
    }

    fn count_run_of_root(&mut self, end: FileId) {
        let of_file = &mut self.of_files[end.idx()];
        if core::mem::replace(&mut of_file.root_of_runs, self.root_number) != self.root_number {
            of_file.runs_of_root = 0;
        }
        of_file.runs_of_root += 1;
    }

    fn runs_of_root(&self, end: FileId) -> u32 {
        let of_file = &self.of_files[end.idx()];
        match of_file.root_of_runs == self.root_number {
            true => of_file.runs_of_root,
            false => 0,
        }
    }

    fn state(&self, file: FileId) -> LoadState {
        let of_file = &self.of_files[file.idx()];
        if of_file.root_of_state == self.root_number {
            of_file.state
        } else {
            LoadState::Unrequested
        }
    }

    fn set_state(&mut self, file: FileId, state: LoadState) {
        let of_file = &mut self.of_files[file.idx()];
        of_file.root_of_state = self.root_number;
        of_file.state = state;
    }

    fn take_if_unseen(&mut self, file: FileId) -> bool {
        let is_unseen = self.state(file) == LoadState::Unrequested;
        self.set_state(file, LoadState::Requested);
        is_unseen
    }
}

impl LinkedFiles {
    fn follow_chain(&self, root: FileId, is_read_by_require: bool) -> Chain {
        let mut chain = Chain::default();
        let mut file = self.ways[root.idx()].first_stop;
        loop {
            let way = &self.ways[file.idx()];
            match way.targets_below {
                TargetsBelow::Nothing => break,
                TargetsBelow::One(target) => {
                    chain.targets.push(target);
                    break;
                }
                TargetsBelow::Many => {}
            }
            let Some(next) = way.next else {
                chain.walked_from = Some(file);
                break;
            };
            let imported = &self.by_importer[file.idx()];
            // A require() makes what a module imports level by level.
            let (before, behind) = imported.split_at(match is_read_by_require {
                true => imported.len(),
                false => way.imports_before_next,
            });
            let is_target = |it: &FileId| self.is_target[it.idx()];
            chain
                .targets
                .extend(before.iter().copied().filter(is_target));
            let behind = behind.iter().rev().copied();
            chain.targets_behind_walk.extend(behind.filter(is_target));
            file = self.ways[next.idx()].first_stop;
        }
        chain.targets_behind_walk.reverse();
        let mut listed = FxHashSet::default();
        chain.targets.retain(|&target| listed.insert(target));
        chain
    }

    fn list_targets_below(
        &self,
        start: FileId,
        is_read_by_require: bool,
        steps: &mut LoadSteps,
    ) -> Vec<FileId> {
        if !is_read_by_require {
            return self.list_targets_in_order_of_imports(start, steps);
        }
        if self.ways[start.idx()].leads_to_ring {
            return self.list_targets_by_level(start, steps);
        }
        let target_count = self.count_targets_below(start, steps);
        self.list_targets_as_require_makes_them(start, target_count, steps)
    }

    fn count_targets_below(&self, start: FileId, steps: &mut LoadSteps) -> usize {
        steps.begin(self.by_importer.len());
        let mut count = 0;
        let mut importers = vec![start];
        while let Some(importer) = importers.pop() {
            for &imported in &self.by_importer[importer.idx()] {
                let way = &self.ways[imported.idx()];
                if self.is_target[imported.idx()] {
                    count += usize::from(steps.take_if_unseen(imported));
                } else if let TargetsBelow::One(target) = way.targets_below {
                    count += usize::from(steps.take_if_unseen(target));
                } else if steps.take_if_unseen(way.branch.0) {
                    importers.push(way.branch.0);
                }
            }
        }
        count
    }

    fn list_targets_in_order_of_imports(
        &self,
        start: FileId,
        steps: &mut LoadSteps,
    ) -> Vec<FileId> {
        steps.begin(self.by_importer.len());
        let mut found = Vec::new();
        steps.take_if_unseen(start);
        let mut importers = vec![self.by_importer[start.idx()].iter()];
        while let Some(imports) = importers.last_mut() {
            let Some(&file) = imports.next() else {
                importers.pop();
                continue;
            };
            if !steps.take_if_unseen(file) {
                continue;
            }
            if self.is_target[file.idx()] {
                found.push(file);
                continue;
            }
            let way = &self.ways[file.idx()];
            let behind = match way.targets_below {
                TargetsBelow::One(target) => target,
                _ => way.branch.0,
            };
            if behind != file && !steps.take_if_unseen(behind) {
                continue;
            }
            if self.is_target[behind.idx()] {
                found.push(behind);
                continue;
            }
            importers.push(self.by_importer[behind.idx()].iter());
        }
        found
    }

    fn list_targets_by_level(&self, start: FileId, steps: &mut LoadSteps) -> Vec<FileId> {
        steps.begin(self.by_importer.len());
        let mut found = Vec::new();
        steps.take_if_unseen(start);
        steps.push(LoadJob::LoadRequests, start);
        while let Some((job, file)) = steps.take_job() {
            let reached = match job {
                LoadJob::WakeIn(_) => core::slice::from_ref(&file),
                _ => &self.by_importer[file.idx()][..],
            };
            for &file in reached {
                if !steps.take_if_unseen(file) {
                    continue;
                }
                if self.is_target[file.idx()] {
                    found.push(file);
                    continue;
                }
                let way = &self.ways[file.idx()];
                let (behind, files) = match (way.targets_below, way.files_to_target) {
                    (TargetsBelow::One(target), Some(files)) => (target, files),
                    _ => way.branch,
                };
                match files {
                    0 => steps.push(LoadJob::LoadRequests, file),
                    _ => steps.push(LoadJob::WakeIn(files - 1), behind),
                }
            }
        }
        found
    }

    fn list_targets_as_require_makes_them(
        &self,
        root: FileId,
        target_count: usize,
        steps: &mut LoadSteps,
    ) -> Vec<FileId> {
        steps.begin(self.by_importer.len());
        let mut made = Vec::new();
        steps.push(LoadJob::LoadRequests, root);
        steps.set_state(root, LoadState::Recorded);
        if !self.ways[root.idx()].imports_file_twice {
            steps.set_loads_once(root);
        }
        for imported in &self.es_modules_by_importer[root.idx()] {
            steps.count_run_of_root(self.ways[imported.idx()].end_of_run.0);
        }
        while made.len() < target_count
            && let Some((job, file)) = steps.take_job()
        {
            match (job, steps.state(file)) {
                (LoadJob::WakeIn(_), _) => {
                    steps.set_state(file, LoadState::Recorded);
                    self.walk_stored_modules(root, file, steps, &mut made);
                }
                (LoadJob::SettleFetch, LoadState::Requested) => {
                    steps.set_state(file, LoadState::Fetched);
                    steps.push(LoadJob::MakeRecord, file);
                }
                (LoadJob::MakeRecord, LoadState::Fetched) => {
                    steps.set_state(file, LoadState::Made);
                    if self.is_target[file.idx()] {
                        made.push(file);
                    }
                    steps.push(LoadJob::StoreRecord, file);
                }
                (LoadJob::StoreRecord, LoadState::Made) => {
                    steps.set_state(file, LoadState::Recorded);
                    if !self.is_target[file.idx()] {
                        steps.push(LoadJob::LoadRequests, file);
                    }
                }
                (LoadJob::LoadRequests, LoadState::Recorded | LoadState::Quiet) => {
                    self.walk_stored_modules(root, file, steps, &mut made);
                }
                _ => {}
            }
        }
        made
    }

    /// Requests `file`, which `importer` is the first to request.
    fn request(&self, root: FileId, importer: FileId, file: FileId, steps: &mut LoadSteps) {
        const JOBS_OF_LOAD: u32 = 4;
        let way = &self.ways[file.idx()];
        let importer_is_counted = u32::from(self.ways[importer.idx()].is_imported);
        // Nothing but the request of `importer` gets to such a file, so none of the files of its run is hurried on.
        if !self.is_target[file.idx()]
            && steps.loads_once(importer)
            && way.imports_by_imported == importer_is_counted
        {
            let (end, files) = way.end_of_run;
            let is_run_free = steps.runs_of_root(end) <= u32::from(importer == root);
            if files > 0 && is_run_free {
                steps.set_loads_once(end);
                steps.push(LoadJob::WakeIn(JOBS_OF_LOAD * (files + 1) - 1), end);
                return;
            }
            steps.set_loads_once(file);
        }
        steps.set_state(file, LoadState::Requested);
        steps.push(LoadJob::SettleFetch, file);
    }

    fn walk_stored_modules(
        &self,
        root: FileId,
        start: FileId,
        steps: &mut LoadSteps,
        made: &mut Vec<FileId>,
    ) {
        steps.walk += 1;
        let walk = steps.walk;
        let mut is_all_recorded = true;
        steps.to_walk.push(start);
        while let Some(importer) = steps.to_walk.pop() {
            let of_importer = &mut steps.of_files[importer.idx()];
            if core::mem::replace(&mut of_importer.last_walk, walk) == walk {
                continue;
            }
            steps.walked.push(importer);
            if of_importer.state == LoadState::Quiet {
                for &target in &self.es_modules_by_importer[importer.idx()] {
                    let of_target = &steps.of_files[target.idx()];
                    if of_target.last_walk != walk && of_target.state != LoadState::Settled {
                        steps.to_walk.push(target);
                    }
                }
                continue;
            }
            let mut is_quiet = true;
            for &target in &self.by_importer[importer.idx()] {
                let state = steps.state(target);
                match state {
                    LoadState::Unrequested => {
                        self.request(root, importer, target, steps);
                        is_quiet = false;
                    }
                    LoadState::Requested => {
                        steps.set_state(target, LoadState::Fetched);
                        steps.push(LoadJob::MakeRecord, target);
                        is_quiet = false;
                    }
                    LoadState::Fetched | LoadState::Made => {
                        steps.set_state(target, LoadState::Recorded);
                        if !self.is_target[target.idx()] {
                            steps.push(LoadJob::LoadRequests, target);
                            steps.to_walk.push(target);
                        } else if state == LoadState::Fetched {
                            made.push(target);
                        }
                    }
                    LoadState::Recorded | LoadState::Quiet if !self.is_target[target.idx()] => {
                        steps.to_walk.push(target);
                    }
                    LoadState::Recorded | LoadState::Quiet | LoadState::Settled => {}
                }
            }
            if is_quiet {
                steps.set_state(importer, LoadState::Quiet);
            }
            is_all_recorded &= is_quiet;
        }
        for at in 0..steps.walked.len() {
            if is_all_recorded {
                steps.set_state(steps.walked[at], LoadState::Settled);
            }
        }
        steps.walked.clear();
    }
}

fn find_files_that_lead_to(
    targets: Vec<FileId>,
    imports: &[(FileId, FileId)],
    file_count: usize,
) -> Vec<bool> {
    let mut leads_there = vec![false; file_count];
    if targets.is_empty() {
        return leads_there;
    }
    let mut bounds = vec![0u32; file_count + 1];
    for &(imported, _) in imports {
        bounds[imported.idx()] += 1;
    }
    let mut end = 0;
    for bound in &mut bounds {
        end += *bound;
        *bound = end;
    }
    let mut importers = vec![FileId(0); imports.len()];
    for &(imported, importer) in imports {
        bounds[imported.idx()] -= 1;
        importers[bounds[imported.idx()] as usize] = importer;
    }
    let mut pending = targets;
    while let Some(file) = pending.pop() {
        if core::mem::replace(&mut leads_there[file.idx()], true) {
            continue;
        }
        let (first, end) = (bounds[file.idx()], bounds[file.idx() + 1]);
        pending.extend_from_slice(&importers[first as usize..end as usize]);
    }
    leads_there
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum PlanStage {
    Open,
    HoldersSettled,
    Finished,
}

pub(super) struct Plan {
    order: OrderParts,
    inner_callbacks: Vec<FnId>,
    keeps_module_object: Vec<bool>,
    reaches_module_objects: Vec<bool>,
    exposes_global_object: Vec<bool>,
    is_found_by_name: Vec<bool>,
    is_every_require_seen: bool,
    is_namespace_seen: Vec<bool>,
    is_marker_stored: Vec<bool>,
    is_imported_as_namespace: Vec<bool>,
    externals_imported_as_namespace: Vec<ModuleRef>,
    externals_named_by_mocks: Vec<ModuleRef>,
    absent_modules: Vec<ModuleRef>,
    test_files_that_ask_loader: Vec<FileId>,
    may_be_mocked: Vec<bool>,
    is_named_by_mock: Vec<bool>,
    is_any_module_named_by_mock: bool,
    /// The files whose mocks all have known names, with the names.
    names_of_mocks: FxHashMap<FileId, Vec<Atom>>,
    spied_names: FxHashSet<Atom>,
    runtime_modules_named_by_mocks: Vec<RuntimeModule>,
    names_without_code_that_mocks_give: Vec<Atom>,
    files_with_late_stars: Vec<FileId>,
    mocked_runtime_modules: Vec<RuntimeModule>,
    may_mock_every_module: bool,
    /// The files that a mock names and that lie on no cycle of loads, where originals of mocks may run.
    runs_as_original: Option<Vec<bool>>,
    exposed_runtime_modules: Vec<RuntimeModule>,
    exposes_all_runtime_modules: bool,
    runs_tests: bool,
    may_use_threads: bool,
    is_imported_without_extension: Vec<bool>,
    is_imported_with_other_extension: Vec<bool>,
    is_imported_as_directory: Vec<bool>,
    may_evict_every_module: bool,
    pub(super) named_by_copies: NamedByCopies,
    reaches_entries_of_cache: Option<bool>,
    library_modules_stored_in_cache: Vec<RuntimeModule>,
    asks_loader_functions: bool,
    is_closed_world: bool,
    computed_names_ask_loader_functions: bool,
    answers_for_names_itself: bool,
    lists_names_of_statements: bool,
    may_be_reevaluated: Vec<bool>,
    has_es_module_that_runs_again: Vec<bool>,
    replaced_variables: Vec<Sym>,
    functions_given_namespaces: Option<Vec<Sym>>,
    makers_of_imported_requires: Vec<FileId>,
    erased_statements: Vec<(FileId, StmtId)>,
    pub named_members: FxHashMap<(ModuleRef, Atom), NamedMember<ImportBinding>>,
    pub variables: FxHashMap<(ModuleRef, Atom), SyntheticExportId>,
    pub(super) inner_requests: Vec<Vec<ModuleRequest>>,
    final_requests: Vec<ModuleRequest>,
    final_ranges: FxHashMap<ModuleRef, Range<u32>>,
    final_checks: FxHashMap<FileId, Vec<(SyntheticExportId, ModuleFailureId)>>,
    pub(super) stage: PlanStage,
    pub(super) test_run: crate::test_runs::TestRunPlan,
}

impl Plan {
    pub(super) fn new(order: OrderParts, mut erased_statements: Vec<(FileId, StmtId)>) -> Plan {
        erased_statements.sort_numbers();
        let inner_modules = order.numbers.inner_modules().iter();
        Plan {
            inner_callbacks: inner_modules.map(|inner| inner.1).collect(),
            keeps_module_object: vec![false; order.numbers.len()],
            reaches_module_objects: vec![false; order.numbers.len()],
            exposes_global_object: vec![false; order.numbers.len()],
            is_found_by_name: vec![false; order.numbers.len()],
            is_every_require_seen: false,
            is_namespace_seen: vec![false; order.numbers.len()],
            is_marker_stored: vec![false; order.numbers.len()],
            is_imported_as_namespace: vec![false; order.numbers.len()],
            externals_imported_as_namespace: Vec::new(),
            externals_named_by_mocks: Vec::new(),
            absent_modules: Vec::new(),
            test_files_that_ask_loader: Vec::new(),
            may_be_mocked: vec![false; order.numbers.len()],
            is_named_by_mock: vec![false; order.numbers.len()],
            is_any_module_named_by_mock: false,
            names_of_mocks: FxHashMap::default(),
            spied_names: FxHashSet::default(),
            runtime_modules_named_by_mocks: Vec::new(),
            names_without_code_that_mocks_give: Vec::new(),
            files_with_late_stars: Vec::new(),
            mocked_runtime_modules: Vec::new(),
            may_mock_every_module: false,
            runs_as_original: None,
            exposed_runtime_modules: Vec::new(),
            exposes_all_runtime_modules: false,
            runs_tests: false,
            may_use_threads: false,
            is_imported_without_extension: vec![false; order.numbers.len()],
            is_imported_with_other_extension: vec![false; order.numbers.len()],
            is_imported_as_directory: vec![false; order.numbers.len()],
            may_evict_every_module: false,
            named_by_copies: NamedByCopies::Files(Vec::new()),
            reaches_entries_of_cache: None,
            library_modules_stored_in_cache: Vec::new(),
            asks_loader_functions: false,
            is_closed_world: false,
            computed_names_ask_loader_functions: false,
            answers_for_names_itself: false,
            lists_names_of_statements: false,
            may_be_reevaluated: vec![false; order.numbers.len()],
            has_es_module_that_runs_again: vec![false; order.numbers.len()],
            replaced_variables: Vec::new(),
            functions_given_namespaces: None,
            makers_of_imported_requires: Vec::new(),
            order,
            erased_statements,
            named_members: FxHashMap::default(),
            variables: FxHashMap::default(),
            inner_requests: Vec::new(),
            final_requests: Vec::new(),
            final_ranges: FxHashMap::default(),
            final_checks: FxHashMap::default(),
            stage: PlanStage::Open,
            test_run: crate::test_runs::TestRunPlan::default(),
        }
    }

    pub(super) fn reopen(&mut self) {
        self.stage = PlanStage::Open;
    }

    fn has(&self, set: &[bool], module: ModuleRef) -> bool {
        let number = self.order.numbers.number_of(module);
        number.is_some_and(|number| set[number])
    }

    fn add(&mut self, set: fn(&mut Plan) -> &mut Vec<bool>, module: ModuleRef) {
        if let Some(number) = self.order.numbers.number_of(module) {
            set(self)[number] = true;
        }
    }

    pub(super) fn set_marker_is_stored(&mut self, module: ModuleRef) {
        self.add(|plan| &mut plan.is_marker_stored, module);
    }

    pub(super) fn set_is_imported_as_namespace(&mut self, module: ModuleRef) {
        self.add(|plan| &mut plan.is_imported_as_namespace, module);
        if matches!(module, ModuleRef::External { .. }) {
            self.externals_imported_as_namespace.push(module);
        }
    }

    pub(super) fn set_may_be_mocked(&mut self, module: ModuleRef) {
        match module {
            ModuleRef::Runtime(module) => self.mocked_runtime_modules.push(module),
            _ => self.add(|plan| &mut plan.may_be_mocked, module),
        }
    }

    pub(super) fn set_is_named_by_mock(&mut self, module: ModuleRef) {
        self.is_any_module_named_by_mock = true;
        match module {
            ModuleRef::Runtime(module) => {
                if !self.runtime_modules_named_by_mocks.contains(&module) {
                    self.runtime_modules_named_by_mocks.push(module);
                }
            }
            ModuleRef::External { .. } => self.externals_named_by_mocks.push(module),
            _ => self.add(|plan| &mut plan.is_named_by_mock, module),
        }
    }

    pub(super) fn set_absent_modules(&mut self, modules: Vec<ModuleRef>) {
        self.absent_modules = modules;
    }

    pub(super) fn set_test_files_that_ask_loader(&mut self, files: Vec<FileId>) {
        self.test_files_that_ask_loader = files;
    }

    pub(super) fn set_names_of_mocks(&mut self, mocked: &MockedModules) {
        self.names_of_mocks.clone_from(mocked.names());
        (self.spied_names).clone_from(mocked.spied_names());
    }

    pub(super) fn expose_runtime_module(&mut self, module: RuntimeModule) {
        if !self.exposed_runtime_modules.contains(&module) {
            self.exposed_runtime_modules.push(module);
        }
    }

    pub(super) fn expose_all_runtime_modules(&mut self) {
        self.exposes_all_runtime_modules = true;
    }

    pub(super) fn set_may_use_threads(&mut self) {
        self.may_use_threads = true;
    }

    pub(super) fn set_runs_tests(&mut self) {
        self.runs_tests = true;
    }

    pub(super) fn set_is_imported_by_alias(&mut self, module: ModuleRef, spelling: Spelling) {
        match spelling {
            Spelling::WithoutExtension => {
                self.add(|plan| &mut plan.is_imported_without_extension, module);
            }
            Spelling::WithOtherExtension => {
                self.add(|plan| &mut plan.is_imported_with_other_extension, module);
            }
            Spelling::AsDirectory => self.add(|plan| &mut plan.is_imported_as_directory, module),
        }
    }

    pub(super) fn set_may_be_reevaluated(&mut self, module: ModuleRef, is_es_module: bool) {
        self.add(|plan| &mut plan.may_be_reevaluated, module);
        if is_es_module && let Some(number) = self.order.numbers.number_of(module) {
            let component = self.order.component_of[number];
            self.has_es_module_that_runs_again[component as usize] = true;
        }
    }

    pub(super) fn set_every_module_may_be_evicted(&mut self) {
        self.may_evict_every_module = true;
    }

    pub(super) fn set_reaches_entries_of_cache(&mut self, reaches: bool) {
        self.reaches_entries_of_cache = Some(reaches);
    }

    pub(super) fn set_library_modules_stored_in_cache(&mut self, modules: &[RuntimeModule]) {
        self.library_modules_stored_in_cache = modules.to_vec();
    }

    pub(super) fn set_every_module_may_be_mocked(&mut self) {
        self.may_mock_every_module = true;
    }

    pub(super) fn set_originals_beside_mocks_may_run(&mut self, runs_as_original: Vec<bool>) {
        self.runs_as_original = Some(runs_as_original);
    }

    pub(super) fn set_files_with_late_stars(&mut self, files: Vec<FileId>) {
        self.files_with_late_stars = files;
    }

    pub(super) fn set_names_without_code_that_mocks_give(&mut self, names: Vec<Atom>) {
        for name in names {
            if !self.names_without_code_that_mocks_give.contains(&name) {
                self.names_without_code_that_mocks_give.push(name);
            }
        }
    }

    pub(super) fn set_replaced_variables(&mut self, mut variables: Vec<Sym>) {
        variables.sort_numbers();
        variables.dedup();
        self.replaced_variables = variables;
    }

    pub(super) fn set_makers_of_imported_requires(&mut self, mut makers: Vec<FileId>) {
        makers.sort_numbers();
        makers.dedup();
        self.makers_of_imported_requires = makers;
    }

    pub(super) fn inner_modules(&self) -> &[(FileId, FnId)] {
        self.order.numbers.inner_modules()
    }

    fn inner_modules_of(&self, file: FileId) -> Range<usize> {
        let inner_modules = self.order.numbers.inner_modules();
        let start = inner_modules.partition_point(|inner| inner.0 < file);
        let end = inner_modules.partition_point(|inner| inner.0 <= file);
        start..end
    }

    fn inner_callbacks_of(&self, file: FileId) -> &[FnId] {
        &self.inner_callbacks[self.inner_modules_of(file)]
    }
}

impl ModuleGraph {
    pub fn shape(&self, module: ModuleRef) -> Shape {
        match module {
            ModuleRef::File(_) | ModuleRef::Inner { .. } if !self.is_code_of_program(module) => {
                Shape::AsToday
            }
            ModuleRef::File(file) => match self.kind(file) {
                ModuleKind::SourceText => Shape::EsModule,
                ModuleKind::CommonJs => self.commonjs().shape(module),
                _ => Shape::AsToday,
            },
            ModuleRef::Inner { file, callback } => {
                match self
                    .wrapped()
                    .of_callback(file, callback)
                    .map(|inner| inner.kind)
                {
                    Some(InnerModuleKind::Esm) => Shape::EsModule,
                    Some(InnerModuleKind::CommonJs) => self.commonjs().shape(module),
                    None => Shape::AsToday,
                }
            }
            ModuleRef::Facade(_) | ModuleRef::Check(_) => Shape::EsModule,
            ModuleRef::Runtime(_) | ModuleRef::External { .. } => Shape::AsToday,
        }
    }

    pub fn is_code_of_program(&self, module: ModuleRef) -> bool {
        self.plan.has(&self.plan.order.is_code_of_program, module)
    }

    pub fn stored_site(&self, file: FileId, call: ExprId) -> Option<Site> {
        let site = self.find_stored_site(file, SiteKey::Call(call))?;
        Some(self.finish_site(site))
    }

    /// The module that the function evaluates which the call makes.
    pub fn requested_module(&self, file: FileId, call: ExprId) -> Option<Site> {
        let site = self.find_stored_site(file, SiteKey::Request(call))?;
        Some(self.finish_site(site))
    }

    /// The module around a call that evaluates a module, or that makes a function that does.
    pub fn find_referrer(&self, file: FileId, call: ExprId) -> Option<ModuleRef> {
        let keys = [SiteKey::Call(call), SiteKey::Request(call)];
        let site = keys
            .into_iter()
            .find_map(|key| self.find_stored_site(file, key))?;
        Some(site.referrer)
    }

    /// The module around the call that makes such a function.
    pub fn find_requester(&self, file: FileId, call: ExprId) -> Option<ModuleRef> {
        let site = self.find_stored_site(file, SiteKey::Request(call))?;
        Some(site.referrer)
    }

    pub fn site(&self, file: FileId, call: ExprId) -> Option<Site> {
        if let Some(site) = self.stored_site(file, call) {
            return Some(site);
        }
        let row = self.row_by_file.get(file.idx()).copied().flatten()?;
        let sites = &self.rows[row as usize].sites;
        let (first, last) = (sites.first()?.0, sites.last()?.0);
        let kinds = [
            ImportSiteKind::Require(call),
            ImportSiteKind::ImportMetaRequire(call),
        ];
        let is_site = |&kind: &ImportSiteKind| {
            let is_within = first <= kind && kind <= last;
            is_within && sites.binary_search_by_key(&kind, |site| site.0).is_ok()
        };
        kinds.iter().any(is_site).then_some(Site::AsToday)
    }

    pub fn import_equals_site(&self, file: FileId, declaration: ImportEqualsId) -> Option<Site> {
        if let Some(site) = self.find_stored_site(file, SiteKey::ImportEquals(declaration)) {
            return Some(self.finish_site(site));
        }
        let kind = ImportSiteKind::ImportEquals(declaration);
        self.find_site_answer(file, kind).map(|_| Site::AsToday)
    }

    pub fn site_at(&self, file: FileId, site: ImportSiteKind) -> Option<Site> {
        match site {
            ImportSiteKind::Require(call) | ImportSiteKind::ImportMetaRequire(call) => {
                self.site(file, call)
            }
            ImportSiteKind::ImportEquals(declaration) => self.import_equals_site(file, declaration),
            _ => None,
        }
    }

    fn finish_site(&self, site: StoredSite) -> Site {
        let shows_mark = self.shape(site.target) == Shape::EsModule
            && self.plan.has(&self.plan.is_namespace_seen, site.target);
        let is_child_of_referrer = match (site.target, site.referrer) {
            (ModuleRef::Inner { .. }, _) => false,
            (_, ModuleRef::Inner { file, .. }) => self.keeps_module_object(ModuleRef::File(file)),
            (_, referrer) => self.keeps_module_object(referrer),
        };
        Site::Evaluate {
            target: site.target,
            is_bare: site.is_bare,
            records: shows_mark
                || is_child_of_referrer
                || self.keeps_module_object(site.target)
                || (self.plan.is_every_require_seen && matches!(site.target, ModuleRef::File(_)))
                || matches!(site.target, ModuleRef::File(file) if self.tracks_first_load(file)),
        }
    }

    pub fn is_site_read_as_value(&self, file: FileId, call: ExprId) -> bool {
        let Some(is_unread_in_every_shape) = find_by_key(&self.row(file).unread_sites, call) else {
            return true;
        };
        if is_unread_in_every_shape {
            return false;
        }
        let Some(site) = self.find_stored_site(file, SiteKey::Call(call)) else {
            return true;
        };
        !self.stands_without_object(site.target)
            || (self.holders_of_call(file, call)).any(|holder| holder.is_needed_as_value)
    }

    fn holders_of_call(&self, file: FileId, call: ExprId) -> impl Iterator<Item = &Holder> {
        let holders = self.holders(file);
        let by_call = self.row(file).holders_by_call.get_or_init(|| {
            let mut by_call: Vec<u32> = (0..holders.len() as u32).collect();
            by_call.sort_by_u32(|&at| holders[at as usize].call.0);
            by_call
        });
        let first = by_call.partition_point(|&at| holders[at as usize].call.0 < call.0);
        (by_call[first..].iter())
            .map(|&at| &holders[at as usize])
            .take_while(move |holder| holder.call == call)
    }

    fn stands_without_object(&self, module: ModuleRef) -> bool {
        match self.shape(module) {
            Shape::EsModule | Shape::Names => true,
            Shape::Value | Shape::AsToday => false,
        }
    }

    pub fn holder(&self, file: FileId, symbol: SymbolId) -> Option<View> {
        let holders = self.holders(file);
        let at = holders
            .binary_search_by_key(&symbol, |holder| holder.symbol)
            .ok()?;
        (!holders[at].is_needed_as_value).then_some(holders[at].view)
    }

    /// The holder in `const { name } = holder`, where each name is read from the module.
    pub fn module_of_destructured_holder(&self, file: FileId, holder: ExprId) -> Option<ModuleRef> {
        let (symbol, module) = find_by_key(&self.row(file).destructured_holders, holder)?;
        self.holder(file, symbol).is_some().then_some(module)
    }

    /// Sorted. `names.name` with `const names = await import("./module")`, where the name is a variable of the module.
    pub fn members_of_import_calls(&self, file: FileId) -> &[ExprId] {
        &self.row(file).members_of_import_calls
    }

    /// A file that an `import()` of `file` loads, and the file that declares a variable which is read off the result.
    pub fn owners_behind_import_calls(&self, file: FileId) -> &[(FileId, FileId)] {
        (self.find_row(file)).map_or(&[], |row| &row.owners_behind_import_calls)
    }

    /// The module of `const { name } = await import("./module")`, where each name is a variable of the module.
    pub fn module_of_pattern(&self, file: FileId, pattern: PatId) -> Option<ModuleRef> {
        find_by_key(&self.row(file).patterns_of_import_calls, pattern)
    }

    pub fn destructured_holders(
        &self,
        file: FileId,
    ) -> impl Iterator<Item = (ExprId, ModuleRef)> + '_ {
        let holders = self.row(file).destructured_holders.iter();
        holders.filter_map(move |&(holder, (symbol, module))| {
            self.holder(file, symbol)
                .is_some()
                .then_some((holder, module))
        })
    }

    pub fn call_of_holder(&self, file: FileId, symbol: SymbolId) -> Option<ExprId> {
        let holders = self.holders(file);
        let at = holders
            .binary_search_by_key(&symbol, |holder| holder.symbol)
            .ok()?;
        (!holders[at].is_needed_as_value).then_some(holders[at].call)
    }

    fn holder_of_unmarked_copy(
        &self,
        file: FileId,
        symbol: SymbolId,
    ) -> Option<(Holder, CopiedExports)> {
        let holders = self.holders(file);
        let at = holders
            .binary_search_by_key(&symbol, |holder| holder.symbol)
            .ok()?;
        let holder = holders[at];
        let copy = holder.copy?;
        (holder.is_needed_as_value && copy.runs_once && !copy.has_marker).then_some((holder, copy))
    }

    pub fn holder_of_answer(
        &self,
        file: FileId,
        symbol: SymbolId,
    ) -> Option<(ExprId, CopiedExports)> {
        let (holder, copy) = self.holder_of_unmarked_copy(file, symbol)?;
        let holds_answer = copy.may_hold_answer && !copy.is_looked_at && !copy.is_called_through;
        holds_answer.then_some((holder.call, copy))
    }

    pub fn holder_of_copy(
        &self,
        file: FileId,
        symbol: SymbolId,
    ) -> Option<(ExprId, CopiedExports)> {
        let (holder, copy) = self.holder_of_unmarked_copy(file, symbol)?;
        let reads_answer = copy.is_of_ordinary_object
            && self.holder_of_answer(file, symbol).is_none()
            && !self.names_read_on_answer(file, symbol).is_empty();
        reads_answer.then_some((holder.call, copy))
    }

    pub fn names_read_on_answer(&self, file: FileId, holder: SymbolId) -> &[(SymbolId, Atom)] {
        let names = &self.row(file).names_read_on_answers;
        let start = names.partition_point(|name| name.0 < holder);
        let count = names[start..].partition_point(|name| name.0 == holder);
        &names[start..start + count]
    }

    pub fn answer_member(&self, file: FileId, access: ExprId) -> Option<AnswerMember> {
        let member = find_by_key(&self.row(file).answer_members, access)?;
        let is_read_on_answer = self.holder_of_answer(file, member.holder).is_some()
            || (member.name.is_some() && self.holder_of_copy(file, member.holder).is_some());
        is_read_on_answer.then_some(member)
    }

    pub fn member(&self, file: FileId, access: ExprId) -> Option<Member> {
        let row = self.row(file);
        if let Some((module, member)) = find_by_key(&row.fixed_members, access) {
            if matches!(member, Member::Binding(_)) && !self.runs_body_once(module) {
                return None;
            }
            return Some(self.finish_fixed_member(module, member));
        }
        let Some(binding) = find_by_key(&row.members, access) else {
            let member = self.commonjs().own_member(file, access);
            return match self.stores_what_variable_holds(file, access, member) {
                true => Some(Member::Undefined),
                false => member,
            };
        };
        let accessed = find_by_key(&row.accessed, access)?;
        self.finish_member(accessed.module, binding, accessed.request_kind)
    }

    pub fn member_behind_getters(
        &self,
        file: FileId,
        access: ExprId,
    ) -> Option<MemberBehindGetters> {
        let accessed = find_by_key(&self.row(file).accessed, access)?;
        let (mut module, mut name) = (accessed.module, accessed.name);
        if accessed.request_kind == ModuleRequestKind::Import
            || self.shape(module) != Shape::Value
            || !self.runs_body_once(ModuleRef::File(file))
        {
            return None;
        }
        let mut holders = SmallVec::new();
        for _ in 0..=self.commonjs().module_count() {
            let ModuleRef::Inner {
                file: written_in, ..
            } = module
            else {
                return None;
            };
            if written_in != file || !self.runs_body_once(module) {
                return None;
            }
            let getter = self.commonjs().read_getter(module, name)?;
            let (source, name_there, id) = match getter.target {
                FixedTarget::Binding(symbol) => {
                    let member = Member::Binding(symbol);
                    return Some(MemberBehindGetters { holders, member });
                }
                FixedTarget::Member {
                    module,
                    name,
                    holder,
                } => (module, name, holder),
            };
            holders.push(Sym { file, id });
            match self.member(file, getter.returned)? {
                Member::OnObject => (module, name) = (source, name_there),
                Member::Copy(_) => return None,
                member => return Some(MemberBehindGetters { holders, member }),
            }
        }
        None
    }

    /// `limit` of `__export(lib, { limit: () => limit }); lib.limit`: the variables of the file that members name.
    pub fn bindings_read_as_members(&self, file: FileId) -> impl Iterator<Item = SymbolId> + '_ {
        let row = self.row(file);
        let members = row.fixed_members.iter();
        let members = members.filter_map(move |&(_, (_, member))| match member {
            Member::Binding(symbol) if symbol.file == file => Some(symbol.id),
            _ => None,
        });
        let spread = row.namespaces_spread.iter().flat_map(|it| &it.1);
        members.chain(spread.map(|it| it.1))
    }

    /// The `{ ...lib }` of `__export(lib, { limit: () => limit })`: the names and the variables behind their getters.
    pub fn names_of_namespace_spread(
        &self,
        file: FileId,
        spread: ExprId,
    ) -> Option<&[(Atom, SymbolId)]> {
        let spreads = &self.row(file).namespaces_spread;
        let place = spreads.binary_search_by_key(&spread, |it| it.0).ok()?;
        (self.runs_body_once(ModuleRef::File(file))).then_some(&spreads[place].1[..])
    }

    fn stores_what_variable_holds(
        &self,
        file: FileId,
        access: ExprId,
        member: Option<Member>,
    ) -> bool {
        let Some(Member::Variable(export)) = member else {
            return false;
        };
        let module = self.commonjs().module_of_store_of_nothing(file, access);
        module.is_some_and(|module| {
            self.synthetic_export(export).module == module && self.runs_body_once(module)
        })
    }

    pub fn runs_body_once(&self, module: ModuleRef) -> bool {
        let begins_once = match module {
            ModuleRef::File(file) => {
                self.caches_evaluation_error(module) && !self.may_be_reevaluated(file)
            }
            ModuleRef::Inner { .. } => true,
            _ => false,
        };
        begins_once && !self.may_be_evicted(module) && !self.may_be_mocked(module)
    }

    pub fn member_named(&self, module: ModuleRef, name: Atom) -> Option<Member> {
        match self.plan.named_members.get(&(module, name)) {
            Some(&NamedMember::Fixed(member)) => Some(self.finish_fixed_member(module, member)),
            Some(&NamedMember::Binding(binding)) => {
                self.finish_member(module, binding, ModuleRequestKind::Require)
            }
            None => {
                let variable = self.variable_of(module, name)?;
                Some(self.commonjs().required_member(module, variable))
            }
        }
    }

    pub fn binding_of_member_named(&self, module: ModuleRef, name: Atom) -> Option<ImportBinding> {
        match self.plan.named_members.get(&(module, name)) {
            Some(&NamedMember::Binding(binding)) => Some(binding),
            Some(NamedMember::Fixed(_)) | None => None,
        }
    }

    fn is_object_seen(&self, module: ModuleRef) -> bool {
        match self.shape(module) {
            Shape::EsModule => self.plan.has(&self.plan.is_namespace_seen, module),
            Shape::Names => false,
            Shape::Value | Shape::AsToday => true,
        }
    }

    fn finish_fixed_member(&self, module: ModuleRef, member: Member) -> Member {
        match member {
            Member::Marker(_) if self.is_object_seen(module) => Member::OnObject,
            Member::Marker(_) => self.marker(module).map_or(Member::OnObject, Member::Marker),
            _ => member,
        }
    }

    fn finish_member(
        &self,
        accessed: ModuleRef,
        binding: ImportBinding,
        request_kind: ModuleRequestKind,
    ) -> Option<Member> {
        let is_es_module = match self.shape(accessed) {
            Shape::EsModule => true,
            Shape::Names | Shape::Value => false,
            Shape::AsToday => return None,
        };
        match binding {
            ImportBinding::Variable(symbol) => {
                match is_es_module || self.stands_without_object(accessed) {
                    true => Some(Member::Binding(symbol)),
                    false => Some(Member::OnObject),
                }
            }
            ImportBinding::Synthetic(_) if is_es_module => None,
            ImportBinding::Synthetic(variable) => Some(match request_kind {
                ModuleRequestKind::Import => self.commonjs().imported_member(variable),
                ModuleRequestKind::Require => self.commonjs().required_member(accessed, variable),
            }),
            _ => None,
        }
    }

    pub fn variable_of(&self, module: ModuleRef, name: Atom) -> Option<SyntheticExportId> {
        self.plan.variables.get(&(module, name)).copied()
    }

    pub fn erased(&self, file: FileId, statement: StmtId) -> bool {
        let erased_statements = &self.plan.erased_statements;
        erased_statements.binary_search(&(file, statement)).is_ok()
            || self.commonjs().erased(file, statement)
            || self.is_placeholder(file)
    }

    pub fn half(&self, module: ModuleRef) -> bool {
        self.plan.has(&self.plan.order.is_half, module)
    }

    pub fn may_run_before(&self, importer: ModuleRef, exporter: ModuleRef) -> bool {
        self.half(importer) || self.may_run_before_on_one_ring(importer, exporter)
    }

    pub fn may_run_before_on_one_ring(&self, importer: ModuleRef, exporter: ModuleRef) -> bool {
        let order = &self.plan.order;
        let component =
            |module: ModuleRef| Some(order.component_of[order.numbers.number_of(module)?]);
        component(importer) == component(exporter)
            || self.plan.has(&order.is_required_at_any_time, importer)
    }

    pub fn is_loaded_by_loader(&self, module: ModuleRef) -> bool {
        matches!(module, ModuleRef::File(_))
            && self.plan.has(&self.plan.order.is_loaded_by_loader, module)
    }

    pub fn is_required_during_load(&self, module: ModuleRef) -> bool {
        matches!(module, ModuleRef::File(_))
            && self
                .plan
                .has(&self.plan.order.is_required_during_load, module)
    }

    pub fn may_fail_in_require(&self, file: FileId) -> bool {
        self.plan
            .has(&self.plan.order.may_fail_in_require, ModuleRef::File(file))
    }

    pub fn is_importable_during_evaluation(&self, module: ModuleRef) -> bool {
        matches!(module, ModuleRef::File(_))
            && self
                .plan
                .has(&self.plan.order.is_importable_during_evaluation, module)
    }

    pub fn is_imported_as_es_module(&self, module: ModuleRef) -> bool {
        matches!(module, ModuleRef::File(_))
            && self
                .plan
                .has(&self.plan.order.is_imported_as_es_module, module)
    }

    pub fn is_imported_as_namespace(&self, module: ModuleRef) -> bool {
        self.plan.has(&self.plan.is_imported_as_namespace, module)
            || self.plan.externals_imported_as_namespace.contains(&module)
    }

    pub fn runs_tests(&self) -> bool {
        self.plan.runs_tests
    }

    pub fn lists_files_in_cache(&self) -> bool {
        self.plan.runs_tests
    }

    pub fn may_be_evicted(&self, module: ModuleRef) -> bool {
        !matches!(module, ModuleRef::Inner { .. })
            && (self.plan.may_evict_every_module
                || is_marked(&self.plan.test_run.may_be_evicted, module))
    }

    pub fn is_test_file(&self, file: FileId) -> bool {
        is_marked(&self.plan.test_run.is_test_file, ModuleRef::File(file))
    }

    pub fn is_reloadable(&self, file: FileId) -> bool {
        is_marked(&self.plan.test_run.is_reloadable, ModuleRef::File(file))
    }

    pub fn is_named_by_copies(&self, module: ModuleRef) -> bool {
        self.plan.named_by_copies.contains(module)
    }

    pub fn reaches_entries_of_cache(&self) -> bool {
        let plan = &self.plan;
        plan.may_evict_every_module
            || (self.lists_files_in_cache() && plan.reaches_entries_of_cache.unwrap_or(true))
    }

    pub fn may_entry_in_cache_stand_under(&self, name: &[u8]) -> bool {
        let stored = &self.plan.library_modules_stored_in_cache;
        !stored.is_empty()
            && find_module_looked_up_in_cache(name).is_some_and(|module| stored.contains(&module))
    }

    pub fn tracks_first_load(&self, file: FileId) -> bool {
        (!self.plan.library_modules_stored_in_cache.is_empty() || self.plan.asks_loader_functions)
            && self.kind(file) == ModuleKind::CommonJs
            && self.is_code_of_program(ModuleRef::File(file))
    }

    pub fn rejects_require_cache_override(&self, module: RuntimeModule) -> bool {
        let stored = &self.plan.library_modules_stored_in_cache;
        module != RuntimeModule::Bun && !stored.contains(&module)
    }

    pub fn is_imported_by_alias(&self, module: ModuleRef, spelling: Spelling) -> bool {
        let set = match spelling {
            Spelling::WithoutExtension => &self.plan.is_imported_without_extension,
            Spelling::WithOtherExtension => &self.plan.is_imported_with_other_extension,
            Spelling::AsDirectory => &self.plan.is_imported_as_directory,
        };
        self.plan.has(set, module)
    }

    pub fn may_be_reevaluated(&self, file: FileId) -> bool {
        matches!(
            self.kind(file),
            ModuleKind::SourceText | ModuleKind::CommonJs
        ) && self
            .plan
            .has(&self.plan.may_be_reevaluated, ModuleRef::File(file))
    }

    pub fn has_template_objects_of_each_run(&self, file: FileId) -> bool {
        self.kind(file) == ModuleKind::CommonJs && self.may_be_reevaluated(file)
    }

    pub fn is_instantiated_ahead(&self, file: FileId) -> bool {
        self.has_instances(file) || self.is_in_rerun_component(file)
    }

    pub fn is_in_rerun_component(&self, file: FileId) -> bool {
        let order = &self.plan.order;
        let module = ModuleRef::File(file);
        self.kind(file) == ModuleKind::SourceText
            && self.half(module)
            && order.numbers.number_of(module).is_some_and(|number| {
                self.plan.has_es_module_that_runs_again[order.component_of[number] as usize]
            })
    }

    pub fn makes_scope_ahead(&self, file: FileId) -> bool {
        self.is_instantiated_ahead(file) && self.may_be_reevaluated(file)
    }

    pub fn may_be_mocked(&self, module: ModuleRef) -> bool {
        let plan = &self.plan;
        (plan.may_mock_every_module && module != ModuleRef::Runtime(RuntimeModule::BunTest))
            || match module {
                ModuleRef::Runtime(module) => plan.mocked_runtime_modules.contains(&module),
                _ => plan.has(&plan.may_be_mocked, module),
            }
    }

    pub fn is_named_by_mock(&self, module: ModuleRef) -> bool {
        let plan = &self.plan;
        match module {
            ModuleRef::Runtime(module) => plan.runtime_modules_named_by_mocks.contains(&module),
            ModuleRef::External { .. } => {
                plan.may_mock_every_module || plan.externals_named_by_mocks.contains(&module)
            }
            _ => plan.may_mock_every_module || plan.has(&plan.is_named_by_mock, module),
        }
    }

    /// The names that the mocks of the file have, if they are known.
    pub fn names_of_mocks(&self, file: FileId) -> Option<&[Atom]> {
        match self.plan.may_mock_every_module {
            true => None,
            false => self.plan.names_of_mocks.get(&file).map(|names| &names[..]),
        }
    }

    /// Whether a spy may add the name to any mock.
    pub fn is_installed_by_spy(&self, name: Atom) -> bool {
        self.plan.spied_names.contains(&name)
    }

    pub fn is_any_module_named_by_mock(&self) -> bool {
        self.plan.may_mock_every_module || self.plan.is_any_module_named_by_mock
    }

    pub fn is_exposed_by_test_runner(&self, module: RuntimeModule) -> bool {
        let plan = &self.plan;
        plan.exposes_all_runtime_modules || plan.exposed_runtime_modules.contains(&module)
    }

    pub fn is_named_to_test_runner(&self, module: RuntimeModule) -> bool {
        let named = &self.plan.exposed_runtime_modules;
        named.contains(&module)
    }

    pub fn runtime_modules_named_by_mocks(&self) -> &[RuntimeModule] {
        &self.plan.runtime_modules_named_by_mocks
    }

    pub fn is_name_without_code_that_mocks_give(&self, name: Atom) -> bool {
        (self.plan.names_without_code_that_mocks_give).contains(&name)
    }

    /// Whether no file or package provides the requested module, and mocks name it.
    pub fn is_absent_module(&self, module: ModuleRef) -> bool {
        self.plan.absent_modules.contains(&module)
    }

    pub fn is_found_by_loader_for_test_file(&self, module: ModuleRef, importer: FileId) -> bool {
        matches!(module, ModuleRef::External { importer: asks, .. } if asks == importer)
            && (self.plan.test_files_that_ask_loader)
                .binary_search(&importer)
                .is_ok()
            && self.external_kind(module) != Some(ExternalKind::HostValue)
    }

    pub fn is_made_by_mocks_alone(&self, module: ModuleRef) -> bool {
        let names = &self.plan.names_without_code_that_mocks_give;
        matches!(module, ModuleRef::External { specifier, type_attribute: None, .. } if names.contains(&specifier))
    }

    pub fn is_require_made_by_file_imported(&self, file: FileId) -> bool {
        let makers = &self.plan.makers_of_imported_requires;
        makers.binary_search(&file).is_ok()
    }

    pub fn holds_replaceable_variable(&self, file: FileId) -> bool {
        let replaced = &self.plan.replaced_variables;
        let first = replaced.partition_point(|variable| variable.file < file);
        replaced
            .get(first)
            .is_some_and(|variable| variable.file == file)
    }

    #[inline]
    pub fn is_replaceable(&self, variable: Sym) -> bool {
        let replaced = &self.plan.replaced_variables;
        !replaced.is_empty() && replaced.binary_search(&variable).is_ok()
    }

    pub fn caches_evaluation_error(&self, module: ModuleRef) -> bool {
        match module {
            ModuleRef::File(_) => self.is_code_of_program(module),
            ModuleRef::Facade(_) | ModuleRef::Check(_) => true,
            ModuleRef::Inner { file, callback } => {
                let inner = self.wrapped().of_callback(file, callback);
                inner.is_some_and(|inner| {
                    inner.caches_evaluation_error || self.is_never_required_behind_throw(module)
                })
            }
            ModuleRef::Runtime(_) | ModuleRef::External { .. } => false,
        }
    }

    /// Every call that evaluates the wrapped module stands in the top-level code of a body, where nothing catches what the module throws.
    fn is_never_required_behind_throw(&self, module: ModuleRef) -> bool {
        let ModuleRef::Inner { file, .. } = module else {
            return false;
        };
        !self.runs_tests()
            && !self.may_be_reevaluated(file)
            && !self
                .plan
                .has(&self.plan.order.is_required_at_any_time, module)
    }

    pub fn find_commonjs_main(&self, entry_points: &[EntryPoint]) -> Option<FileId> {
        match entry_points {
            [entry_point] if self.kind(entry_point.file) == ModuleKind::CommonJs => {
                Some(entry_point.file)
            }
            _ => None,
        }
    }

    pub fn keeps_module_object(&self, module: ModuleRef) -> bool {
        self.plan.has(&self.plan.keeps_module_object, module)
    }

    pub fn reaches_module_objects(&self, module: ModuleRef) -> bool {
        let plan = &self.plan;
        plan.has(&plan.reaches_module_objects, module)
    }

    pub fn exposes_global_object(&self, module: ModuleRef) -> bool {
        self.plan.has(&self.plan.exposes_global_object, module)
    }

    pub fn originals_beside_mocks_may_run(&self) -> bool {
        self.plan.runs_as_original.is_some()
    }

    /// Whether the compiled code of a CommonJS file may run a second time, as the original of its mock.
    pub fn may_run_as_original(&self, file: FileId) -> bool {
        let Some(runs_as_original) = &self.plan.runs_as_original else {
            return false;
        };
        let module = ModuleRef::File(file);
        self.kind(file) == ModuleKind::CommonJs
            && runs_as_original.get(file.idx()) == Some(&true)
            && matches!(self.shape(module), Shape::Value | Shape::AsToday)
    }

    pub fn is_found_by_name(&self, module: ModuleRef) -> bool {
        self.plan.has(&self.plan.is_found_by_name, module)
    }

    pub fn settled(&self, module: ModuleRef, name: Atom) -> bool {
        self.commonjs().settled(module, name)
    }

    pub fn ignores_this(&self, module: ModuleRef, name: Atom) -> bool {
        self.commonjs().ignores_this(module, name)
    }

    pub(super) fn is_marker_stored(&self, module: ModuleRef) -> bool {
        self.plan.has(&self.plan.is_marker_stored, module)
    }

    pub fn marker(&self, module: ModuleRef) -> Option<KnownMarker> {
        match self.shape(module) {
            Shape::EsModule => (!self.is_marker_stored(module)).then_some(KnownMarker::Present),
            Shape::Names | Shape::Value => self.commonjs().marker(module),
            Shape::AsToday => None,
        }
    }

    pub fn marker_for_imports(&self, module: ModuleRef) -> Option<KnownMarker> {
        match self.shape(module) {
            Shape::Names | Shape::Value => self.commonjs().marker_for_imports(module),
            Shape::EsModule | Shape::AsToday => self.marker(module),
        }
    }

    pub fn facade(&self, module: ModuleRef) -> Option<ModuleRef> {
        self.commonjs().facade(module)
    }

    pub fn exports_of(&self, module: ModuleRef) -> &[ModuleExport] {
        match module {
            ModuleRef::File(file) if self.has_record(file) => self.exports(file),
            ModuleRef::Facade(file) => self.commonjs().facade_exports(file),
            _ => &[],
        }
    }

    #[inline]
    pub fn inner_modules(&self, file: FileId) -> &[FnId] {
        match self.plan.inner_callbacks.is_empty() {
            true => &[],
            false => self.plan.inner_callbacks_of(file),
        }
    }

    pub fn inner_module(&self, file: FileId, callback: FnId) -> Option<ModuleRef> {
        let module = ModuleRef::Inner { file, callback };
        self.plan.order.numbers.number_of(module).map(|_| module)
    }

    pub fn in_order_of_stars<'a>(
        &self,
        module: ModuleRef,
        requests: &'a [ModuleRequest],
    ) -> Cow<'a, [ModuleRequest]> {
        match module {
            ModuleRef::File(file)
                if self.plan.files_with_late_stars.binary_search(&file).is_ok() =>
            {
                Cow::Owned(list_in_order_of_stars(requests))
            }
            _ => Cow::Borrowed(requests),
        }
    }

    pub fn requests_of(&self, module: ModuleRef) -> &[ModuleRequest] {
        if let Some(range) = self.plan.final_ranges.get(&module) {
            return &self.plan.final_requests[range.start as usize..range.end as usize];
        }
        match module {
            ModuleRef::File(file) if self.has_record(file) => self.requests(file),
            ModuleRef::Inner { file, callback } => {
                let inner_modules = self.plan.inner_modules();
                match inner_modules.binary_search(&(file, callback)) {
                    Ok(position) => &self.plan.inner_requests[position],
                    Err(_) => &[],
                }
            }
            _ => &[],
        }
    }

    pub fn look_at(&mut self, module: ModuleRef) {
        self.plan.reopen();
        self.commonjs_exports.look_at(module);
    }

    pub fn name_sources(&self, module: ModuleRef) -> &[ModuleRef] {
        self.commonjs().name_sources(module)
    }

    pub fn object_sources(&self, module: ModuleRef) -> &[ModuleRef] {
        self.commonjs().object_sources(module)
    }

    pub fn set_keeps_module_object(&mut self, module: ModuleRef) {
        self.plan.add(|plan| &mut plan.keeps_module_object, module);
        self.look_at(module);
    }

    pub fn set_reaches_module_objects(&mut self, module: ModuleRef) {
        self.plan
            .add(|plan| &mut plan.reaches_module_objects, module);
    }

    pub fn set_exposes_global_object(&mut self, module: ModuleRef) {
        self.plan
            .add(|plan| &mut plan.exposes_global_object, module);
    }

    pub fn asks_loader_functions(&self) -> bool {
        self.plan.asks_loader_functions
    }

    pub fn lists_names_of_statements(&self) -> bool {
        self.plan.lists_names_of_statements
    }

    pub fn set_lists_names_of_statements(&mut self) {
        self.plan.lists_names_of_statements = true;
    }

    pub fn set_asks_loader_functions(&mut self) {
        self.plan.asks_loader_functions = true;
    }

    /// The program loads only compiled code: at run time the loader refuses every file that is not in the image.
    pub fn is_closed_world(&self) -> bool {
        self.plan.is_closed_world
    }

    pub fn set_closed_world(&mut self) {
        self.plan.is_closed_world = true;
    }

    pub fn computed_names_ask_loader_functions(&self) -> bool {
        self.plan.computed_names_ask_loader_functions
    }

    /// The functions, sorted, that get the object of their module where they are called off it. No others do.
    pub fn set_functions_given_namespaces(&mut self, functions: Vec<Sym>) {
        self.plan.functions_given_namespaces = Some(functions);
    }

    pub fn is_given_namespace(&self, function: Sym) -> bool {
        let given = self.plan.functions_given_namespaces.as_ref();
        given.is_none_or(|given| given.binary_search(&function).is_ok())
    }

    pub fn set_computed_names_ask_loader_functions(&mut self) {
        self.plan.computed_names_ask_loader_functions = true;
    }

    pub fn set_answers_for_names_itself(&mut self) {
        self.plan.answers_for_names_itself = true;
    }

    pub(crate) fn find_why_name_is_path_alone(
        &self,
        files: &Files<'_>,
        file: FileId,
        name: ExprId,
    ) -> Option<PathAlone> {
        if self.plan.answers_for_names_itself {
            return None;
        }
        find_why_resolver_takes_name_for_path(files.analysis(file), &files.atoms, name)
    }

    pub fn knows_texts_that_spell_files(&self) -> bool {
        self.plan.order.texts_that_spell_files.is_some()
    }

    pub fn texts_that_spell_files_in(&self, file: FileId) -> &[TextThatSpellsFile] {
        let texts = self.plan.order.texts_that_spell_files.as_deref();
        let texts = texts.unwrap_or_default();
        let start = texts.partition_point(|text| text.written_in < file);
        let count = texts[start..].partition_point(|text| text.written_in == file);
        &texts[start..start + count]
    }

    pub fn set_is_found_by_name(&mut self, module: ModuleRef) {
        self.plan.add(|plan| &mut plan.is_found_by_name, module);
    }

    pub fn set_namespace_is_seen(&mut self, module: ModuleRef) {
        self.plan.add(|plan| &mut plan.is_namespace_seen, module);
    }

    pub fn forget_threads(&mut self) {
        debug_assert!(self.plan.stage != PlanStage::Finished);
        self.plan.may_use_threads = false;
    }

    pub fn finish_plan(&mut self, in_parallel: InParallel<'_>) {
        if self.plan.stage == PlanStage::Finished {
            return;
        }
        let mut steps = StepClock::new(Stage::BindModules);
        self.settle_holders();
        steps.end("plan: holders");
        let kinds = vec![ModuleKind::CommonJs, ModuleKind::Data];
        let found = map_each(kinds, in_parallel, &|kind| self.find_linked_files(kind));
        let [linked_files, data_files] = <[LinkedFiles; 2]>::try_from(found)
            .unwrap_or_else(|_| unreachable!("as many as kinds"));
        steps.end("plan: linked files");
        let prefixes = self.collect_prefixes(&linked_files, in_parallel);
        steps.end("plan: prefixes");
        self.plan.final_checks = self.settle_checks(&linked_files, &prefixes, in_parallel);
        steps.end("plan: checks");
        (self.plan.final_requests, self.plan.final_ranges) =
            self.settle_requests(prefixes, &data_files, in_parallel);
        steps.end("plan: requests");
        self.plan.is_every_require_seen = self.plan.reaches_module_objects.contains(&true)
            || self.plan.exposes_global_object.contains(&true)
            || self.plan.may_mock_every_module
            || self.plan.may_be_mocked.contains(&true);
        self.plan.stage = PlanStage::Finished;
    }

    pub(super) fn settle_holders(&mut self) {
        let module_of = |view: View| match view {
            View::Namespace(module) | View::Exports(module) => module,
        };
        let holders = self.rows.iter().flat_map(|row| &row.holders);
        let needs_object: Vec<bool> = holders
            .map(|holder| !self.stands_without_object(module_of(holder.view)))
            .collect();
        let holders = self.rows.iter_mut().flat_map(|row| &mut row.holders);
        for (holder, needs_object) in holders.zip(needs_object) {
            holder.is_needed_as_value |= needs_object;
        }
        self.plan.stage = self.plan.stage.max(PlanStage::HoldersSettled);
    }

    fn settle_checks(
        &self,
        linked: &LinkedFiles,
        prefixes: &[(FileId, Vec<ModuleRef>)],
        in_parallel: InParallel<'_>,
    ) -> FxHashMap<FileId, Vec<(SyntheticExportId, ModuleFailureId)>> {
        type Checks = Vec<(SyntheticExportId, ModuleFailureId)>;
        let has_checks = |root: FileId| !self.commonjs().checked_copies(root).is_empty();
        let mut roots: Vec<(FileId, &[ModuleRef], Checks)> = prefixes
            .iter()
            .filter(|(root, _)| has_checks(*root))
            .map(|(root, prefix)| (*root, &prefix[..], Vec::new()))
            .collect();
        for_each_mut(&mut roots, in_parallel, &|(root, prefix, checks)| {
            let root = *root;
            let written = self.commonjs().checked_copies(root);
            let mut is_linked = vec![false; linked.by_importer.len()];
            is_linked[root.idx()] = true;
            let mut importers = vec![root];
            while let Some(file) = importers.pop() {
                for &target in &linked.by_importer[file.idx()] {
                    if !core::mem::replace(&mut is_linked[target.idx()], true) {
                        importers.push(target);
                    }
                }
            }
            let mut left = written.to_vec();
            left.retain(|&(_, failure)| is_linked[self.failure(failure).importer.idx()]);
            if !self.is_loaded_by_loader(ModuleRef::File(root)) {
                let stored = self.find_copies_stored_by(prefix.iter().copied());
                left.retain(|(copy, _)| stored.contains(copy));
            }
            *checks = left;
        });
        let roots = roots.into_iter();
        roots
            .filter(|(_, _, checks)| !checks.is_empty())
            .map(|(root, _, checks)| (root, checks))
            .collect()
    }

    fn find_copies_stored_by(
        &self,
        modules: impl Iterator<Item = ModuleRef>,
    ) -> FxHashSet<SyntheticExportId> {
        let mut stored = FxHashSet::default();
        for module in modules {
            if let ModuleRef::Facade(facade) = module {
                stored.extend(self.commonjs().copies(facade));
            }
        }
        stored
    }

    pub fn checks_of(&self, root: FileId) -> &[(SyntheticExportId, ModuleFailureId)] {
        self.plan.final_checks.get(&root).map_or(&[], |it| &it[..])
    }

    #[cfg(test)]
    pub fn check_every_written_importer(&mut self) {
        for root in self.plan.order.prefix_roots.clone() {
            let written = self.commonjs().checked_copies(root).to_vec();
            if !written.is_empty() {
                self.plan.final_checks.insert(root, written);
            }
        }
    }

    pub fn find_check_of_copy_that_nothing_stores(&self) -> Option<(FileId, ModuleRef)> {
        let mut roots: Vec<FileId> = self.plan.final_checks.keys().copied().collect();
        roots.sort_numbers();
        roots.retain(|&root| !self.is_loaded_by_loader(ModuleRef::File(root)));
        roots.into_iter().find_map(|root| {
            let requests = self.requests_of(ModuleRef::File(root)).iter();
            let in_front = requests.take_while(|it| it.target != ModuleRef::Check(root));
            let stored = self.find_copies_stored_by(in_front.map(|it| it.target));
            let is_read = |&&(export, failure): &&(SyntheticExportId, ModuleFailureId)| {
                let written = self.failure(failure);
                let importer = Some(ModuleRef::File(written.importer));
                let owner = Some(self.synthetic_export(export).module);
                let mut linked = [importer, written.exporter(), owner].into_iter().flatten();
                !linked.any(|module| self.is_left_out(module))
            };
            let mut checks = self.checks_of(root).iter();
            let missing = checks.find(|check| !stored.contains(&check.0) && is_read(check))?;
            Some((root, self.synthetic_export(missing.0).module))
        })
    }

    fn find_linked_file(&self, request: &ModuleRequest) -> Option<FileId> {
        let ModuleRef::File(target) = request.target else {
            return None;
        };
        let is_followed = request.kind() == ModuleRequestKind::Import
            && (self.is_code_of_program(request.target)
                || self.plan.order.makes_values_at_load[target.idx()])
            && (!self.is_left_out(request.target) || self.is_placeholder(target));
        is_followed.then_some(target)
    }

    fn find_linked_files(&self, kind_of_targets: ModuleKind) -> LinkedFiles {
        let mut successors = Vec::new();
        successors.resize_with(self.row_by_file.len(), Vec::new);
        let (mut targets, mut imports) = (Vec::new(), Vec::new());
        for &file in self.record_files() {
            if !self.is_code_of_program(ModuleRef::File(file))
                || self.kind(file) != ModuleKind::SourceText
            {
                continue;
            }
            let requests = self.requests(file).iter();
            let linked = requests.filter_map(|request| self.find_linked_file(request));
            for target in linked {
                match self.kind(target) {
                    ModuleKind::SourceText => {}
                    kind if kind == kind_of_targets => targets.push(target),
                    _ => continue,
                }
                successors[file.idx()].push(target);
                imports.push((target, file));
            }
        }
        let mut is_target = vec![false; successors.len()];
        for &target in &targets {
            is_target[target.idx()] = true;
        }
        let leads_to_target = find_files_that_lead_to(targets, &imports, successors.len());
        for imported in &mut successors {
            imported.retain(|&file| leads_to_target[file.idx()]);
        }
        let only_es_modules = |imported: &Vec<FileId>| {
            let imported = imported.iter().copied();
            imported.filter(|file| !is_target[file.idx()]).collect()
        };
        let es_modules_by_importer: Vec<Vec<FileId>> =
            successors.iter().map(only_es_modules).collect();
        let numbers = |imported: &Vec<FileId>| imported.iter().map(|file| file.0).collect();
        let edges: Vec<Vec<u32>> = es_modules_by_importer.iter().map(numbers).collect();
        let (ring_of, rings) = strongly_connected_components(&edges);
        let ways = find_ways(
            &successors,
            &es_modules_by_importer,
            &is_target,
            &ring_of,
            &rings,
        );
        LinkedFiles {
            es_modules_by_importer,
            by_importer: successors,
            is_target,
            ways,
        }
    }

    fn find_entries_of_cycles(&self, linked: &LinkedFiles) -> Vec<FileId> {
        let component_of = &self.plan.order.component_of;
        let mut sizes = vec![0u32; component_of.len()];
        for &component in component_of {
            sizes[component as usize] += 1;
        }
        let mut is_entered = vec![false; linked.by_importer.len()];
        for &root in &self.plan.order.prefix_roots {
            is_entered[root.idx()] = true;
        }
        for (importer, imported) in linked.by_importer.iter().enumerate() {
            for &target in imported {
                is_entered[target.idx()] |= component_of[importer] != component_of[target.idx()];
            }
        }
        let files = self.record_files().iter().copied();
        files
            .filter(|&file| {
                // A thread's `import()` closes a cycle if one of the file's imports has started the thread.
                let is_open_to_threads = self.plan.may_use_threads && self.is_prefix_root(file);
                is_entered[file.idx()]
                    && (sizes[component_of[file.idx()] as usize] > 1 || is_open_to_threads)
                    && !linked.by_importer[file.idx()].is_empty()
            })
            .collect()
    }

    pub(super) fn list_roots_left_to_loader(&self) -> impl Iterator<Item = FileId> + '_ {
        let roots = self.plan.order.prefix_roots.iter().copied();
        roots.filter(|&root| self.is_loaded_by_loader(ModuleRef::File(root)))
    }

    #[cfg(test)]
    pub fn prefix_roots(&self) -> &[FileId] {
        &self.plan.order.prefix_roots
    }

    pub fn facade_dependencies(&self, file: FileId) -> Vec<FileId> {
        let mut owners = Vec::new();
        for &copy in self.commonjs().copies(file) {
            if let ModuleRef::File(owner) = self.synthetic_export(copy).module
                && owner != file
                && !owners.contains(&owner)
                && self.facade(ModuleRef::File(owner)).is_some()
            {
                owners.push(owner);
            }
        }
        owners
    }

    fn is_es_module_of_program(&self, file: FileId) -> bool {
        self.is_code_of_program(ModuleRef::File(file)) && self.kind(file) == ModuleKind::SourceText
    }

    fn is_prefix_root(&self, file: FileId) -> bool {
        self.plan.order.prefix_roots.binary_search(&file).is_ok()
    }

    fn collect_prefixes(
        &self,
        linked_files: &LinkedFiles,
        in_parallel: InParallel<'_>,
    ) -> Vec<(FileId, Vec<ModuleRef>)> {
        let roots = self.record_files().iter().copied();
        let roots: Vec<FileId> = roots
            .filter(|&file| self.is_es_module_of_program(file) && self.is_prefix_root(file))
            .collect();
        let is_left_to_loader = |root: FileId| self.is_loaded_by_loader(ModuleRef::File(root));
        self.collect_prefixes_of(&roots, linked_files, &is_left_to_loader, in_parallel)
    }

    fn collect_prefixes_of(
        &self,
        roots: &[FileId],
        linked: &LinkedFiles,
        is_without_prefix: &(dyn Fn(FileId) -> bool + Sync),
        in_parallel: InParallel<'_>,
    ) -> Vec<(FileId, Vec<ModuleRef>)> {
        const MOST_PARTS: usize = 64;
        let order = &self.plan.order;
        let follow = |root: FileId, prefixes: &mut Vec<Prefix>| {
            let is_read_by_require = order.required_prefix_roots.binary_search(&root).is_ok();
            let chain = match is_without_prefix(root) {
                true => Chain::default(),
                false => linked.follow_chain(root, is_read_by_require),
            };
            prefixes.push(Prefix {
                root,
                is_read_by_require,
                chain,
            });
        };
        let mut prefixes: Vec<Prefix> = collect_from_each(roots, in_parallel, &follow);
        let mut walks: Vec<(FileId, bool)> = prefixes.iter().filter_map(Prefix::walk).collect();
        walks.sort_numbers();
        walks.dedup();
        let parts: Vec<&[(FileId, bool)]> = walks
            .chunks(walks.len().div_ceil(MOST_PARTS).max(16))
            .collect();
        let found: Vec<Vec<Vec<FileId>>> = map_each(parts, in_parallel, &|part| {
            let mut steps = LoadSteps::default();
            let list = |&(start, is_read_by_require): &(FileId, bool)| {
                linked.list_targets_below(start, is_read_by_require, &mut steps)
            };
            part.iter().map(list).collect()
        });
        let found: Vec<Vec<FileId>> = found.into_iter().flatten().collect();
        for_each_mut(&mut prefixes, in_parallel, &|prefix| {
            let walk = prefix.walk();
            let at = walk.and_then(|walk| walks.binary_search(&walk).ok());
            let chain = &mut prefix.chain;
            let walked = at.map_or(&[][..], |at| &found[at]);
            let behind = core::mem::take(&mut chain.targets_behind_walk);
            if walked.is_empty() && behind.is_empty() {
                return;
            }
            let mut listed: FxHashSet<FileId> = chain.targets.iter().copied().collect();
            let others = walked.iter().copied().chain(behind);
            chain
                .targets
                .extend(others.filter(|&target| listed.insert(target)));
        });
        let to_facades = |prefix: Prefix| {
            let runs_in_its_turn = |file: FileId| {
                !prefix.is_read_by_require && order.is_imported_as_es_module[file.idx()]
            };
            let targets = prefix.chain.targets.into_iter();
            let targets = targets.filter(|&target| !runs_in_its_turn(target));
            let facades = targets.map(ModuleRef::File);
            let facades = facades.map(|file| self.facade(file).unwrap_or(file));
            (prefix.root, facades.collect())
        };
        prefixes.into_iter().map(to_facades).collect()
    }

    fn settle_requests(
        &self,
        prefixes: Vec<(FileId, Vec<ModuleRef>)>,
        data_files: &LinkedFiles,
        in_parallel: InParallel<'_>,
    ) -> (Vec<ModuleRequest>, FxHashMap<ModuleRef, Range<u32>>) {
        let mut requests: Vec<ModuleRequest> = Vec::new();
        let mut ranges = FxHashMap::default();
        let is_es_module = |file: FileId| self.is_es_module_of_program(file);
        let is_prefix_root = |file: FileId| self.is_prefix_root(file);
        let mut prefixes = prefixes.into_iter();
        let entries = self.find_entries_of_cycles(data_files);
        let data_prefixes = self.collect_prefixes_of(&entries, data_files, &|_| false, in_parallel);
        let mut data_prefixes = data_prefixes.into_iter().peekable();
        for &file in self.record_files() {
            let module = ModuleRef::File(file);
            if !is_es_module(file) {
                continue;
            }
            let start = requests.len();
            if is_prefix_root(file) {
                let (root, prefix) = prefixes.next().expect("a prefix for each root");
                debug_assert_eq!(root, file);
                requests.extend(prefix.into_iter().map(ModuleRequest::hoisted_import));
                if !self.checks_of(file).is_empty() {
                    requests.push(ModuleRequest::hoisted_import(ModuleRef::Check(file)));
                }
            }
            if let Some((_, prefix)) = data_prefixes.next_if(|(entry, _)| *entry == file) {
                requests.extend(prefix.into_iter().map(ModuleRequest::hoisted_import));
            }
            let written = self.requests(file);
            let has_facade = |request: &ModuleRequest| {
                request.kind() == ModuleRequestKind::Import && self.facade(request.target).is_some()
            };
            if requests.len() == start && !written.iter().any(has_facade) {
                continue;
            }
            requests.extend(written.iter().map(|&written| match written.kind() {
                ModuleRequestKind::Import => ModuleRequest {
                    target: self.facade(written.target).unwrap_or(written.target),
                    ..written
                },
                ModuleRequestKind::Require => written,
            }));
            ranges.insert(module, start as u32..requests.len() as u32);
        }
        for &facade in self.record_files() {
            let file = ModuleRef::File(facade);
            if self.facade(file).is_none() {
                continue;
            }
            let start = requests.len() as u32;
            let completes_at = |module: ModuleRef| !self.half(module);
            requests.push(ModuleRequest::require(file, completes_at(file)));
            for owner in self.facade_dependencies(facade) {
                let completes = completes_at(ModuleRef::File(owner));
                requests.push(ModuleRequest::require(ModuleRef::Facade(owner), completes));
            }
            ranges.insert(ModuleRef::Facade(facade), start..requests.len() as u32);
        }
        (requests, ranges)
    }
}
