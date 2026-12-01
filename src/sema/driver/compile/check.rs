use super::effects::{can_lose_trust, requested_diagnostics};
use super::queue::{LOWERING_ROUNDS, ROLE_ROUNDS, run_queue};
use super::{CheckedProgram, CompileRequest, FileWork, LoadedProgram, PartsOfVisit, RoleDecision};
use crate::{Diagnostic, MIN_TASKS, cost_of_file, equal_diagnostics};
use bun_sema::check::aot::{FileOrigin, LeftOutBodies};
use bun_sema::check::commit::CyclesEntered;
use bun_sema::check::{Checker, Requested};
use bun_sema::hir::FileKind;
use bun_sema::program::{FileId, FileRole, Files};
use bun_sema::resolve::Host;
use bun_sema::util::SharedSort;
use bun_threading::Guarded;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

pub fn check_and_lower<'s, T: Send>(
    loaded: &LoadedProgram<'s>,
    host: &dyn Host,
    request: &CompileRequest<'_, 's>,
    roles: &RoleDecision,
    files_to_lower: &[FileId],
    lower: &(dyn Fn(&mut Checker<'_, 's>, FileId) -> Option<T> + Sync),
) -> CheckedProgram<T> {
    let lower = &|checker: &mut Checker<'_, 's>, file: FileId, _: &PartsOfVisit<'_, 's>| {
        lower(checker, file)
    };
    let note_commit = &|_: FileId, _: &T| {};
    check_and_lower_noting_commits(
        loaded,
        host,
        request,
        roles,
        files_to_lower,
        lower,
        note_commit,
        &Passes {
            count: PassCount::Exactly(1),
            before_next: &|| {},
        },
    )
}

pub fn check_whole_files<'s>(
    loaded: &LoadedProgram<'s>,
    host: &dyn Host,
    request: &CompileRequest<'_, 's>,
    files_to_check: &[FileId],
) -> crate::Report {
    let files = loaded.files();
    let mut to_check = files_to_check.to_vec();
    to_check.shared_sort_by_key(|&file| files.rank_of_file(file));
    run_queue(
        loaded,
        host,
        request,
        to_check,
        &FileWork {
            requested: &|_| Requested::All,
            after_file: None,
            after_commit: &|_| {},
            frees_tree: &|_| false,
            is_last_pass: &|| false,
            note_cycles_entered: None,
            cycles_entered_before: &Default::default,
            first_round: ROLE_ROUNDS,
            left_out_bodies: request.left_out_bodies,
        },
    )
}

type LowerFile<'a, 's, T> =
    dyn Fn(&mut Checker<'_, 's>, FileId, &PartsOfVisit<'_, 's>) -> Option<T> + Sync + 'a;

pub struct Passes<'a> {
    pub count: PassCount,
    pub before_next: &'a (dyn Fn() + Sync),
}

#[derive(Copy, Clone)]
pub enum PassCount {
    Exactly(usize),
    TwoAboveBytesOfText(u64),
}

pub fn check_and_lower_noting_commits<'s, T: Send>(
    loaded: &LoadedProgram<'s>,
    host: &dyn Host,
    request: &CompileRequest<'_, 's>,
    roles: &RoleDecision,
    files_to_lower: &[FileId],
    lower: &LowerFile<'_, 's, T>,
    note_commit: &(dyn Fn(FileId, &T) + Sync),
    passes: &Passes<'_>,
) -> CheckedProgram<T> {
    let files = loaded.files();
    let is_left_out = |file: FileId| is_left_out(request, file);
    let is_checker_renewed = AtomicBool::new(false);
    let checks_dependency_sources = request.code.checks_dependency_sources;
    let requested = |file: FileId| requested_of(loaded, request, file);
    let slots = slots_by_file(files, roles, files_to_lower);
    let products: Vec<Guarded<Option<T>>> =
        files_to_lower.iter().map(|_| Guarded::new(None)).collect();
    let (to_check, checked_beside_code) =
        files_to_check(loaded, request, roles, &slots, &requested);
    let read_by_every_task: Vec<FileId> = to_check
        .iter()
        .copied()
        .filter(|&file| files.module(file).is_read_by_every_task)
        .collect();
    let passes_left = AtomicUsize::new(usize::MAX);
    let work = FileWork {
        requested: &requested,
        after_file: Some(&|checker, file, parts| {
            if let Some(slot) = slots[file.idx()]
                && let Some(product) = lower(checker, file, parts)
            {
                *products[slot as usize].lock() = Some(product);
            }
        }),
        after_commit: &|file| {
            if let Some(slot) = slots[file.idx()]
                && let Some(product) = &*products[slot as usize].lock()
            {
                note_commit(file, product);
            }
        },
        frees_tree: &|_| true,
        is_last_pass: &|| passes_left.load(Ordering::Relaxed) == 0,
        note_cycles_entered: Some(&|file, cycles| {
            loaded.note_cycles_entered(LOWERING_ROUNDS, file, cycles);
        }),
        cycles_entered_before: &|| match is_checker_renewed.load(Ordering::Relaxed) {
            true => loaded.cycles_entered(),
            false => CyclesEntered::default(),
        },
        first_round: LOWERING_ROUNDS,
        left_out_bodies: bodies_left_out_of_check(request),
    };
    let pass_count = match passes.count {
        PassCount::Exactly(count) => count,
        PassCount::TwoAboveBytesOfText(fits) => {
            let text = |&file: &FileId| files.hir(file).text.len() as u64;
            match to_check.iter().map(text).sum::<u64>() > fits {
                true => passes_that_wait_for_no_file(files, &to_check, 2),
                false => 1,
            }
        }
    };
    let parts = cut_into_passes(files, to_check, pass_count);
    let logs = parts.len() > 1 && bun_core::env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true);
    let mut report: Option<crate::Report> = None;
    passes_left.store(parts.len(), Ordering::Relaxed);
    for part in parts {
        let began = std::time::Instant::now();
        if passes_left.fetch_sub(1, Ordering::Relaxed) == 1 {
            // Before that, a new checker asks every file again.
            files.let_trees_go_behind(&part);
        }
        if report.is_some() {
            // SAFETY: the tasks of the pass before have ended, and what they lowered holds nothing of the checker's.
            unsafe { loaded.renew_checker(&|count, each| host.parallel(count, each)) };
            is_checker_renewed.store(true, Ordering::Relaxed);
            (passes.before_next)();
        }
        let renewed = began.elapsed();
        let file_count = part.len();
        let next = run_queue(loaded, host, request, part, &work);
        if logs {
            bun_core::print_errorln!(
                "AOT pass of the checker | {} files | a new checker {} ms | the pass {} ms",
                file_count,
                renewed.as_millis(),
                (began.elapsed() - renewed).as_millis(),
            );
        }
        report = Some(match report {
            None => next,
            Some(mut report) => {
                for diagnostic in next.diagnostics {
                    let is_known = diagnostic.file.is_none()
                        && (report.diagnostics.iter()).any(|it| equal_diagnostics(it, &diagnostic));
                    if !is_known {
                        report.diagnostics.push(diagnostic);
                    }
                }
                report.incomplete.extend(next.incomplete);
                #[cfg(test)]
                report.rounds.extend(next.rounds);
                report
            }
        });
    }
    let report = report.expect("there is a first pass");
    files.watch_no_more();
    for &file in &read_by_every_task {
        // SAFETY: every task has ended, and nothing reads a tree after them.
        unsafe { files.free_tree(file) };
    }
    let mut lowered: Vec<(FileId, T)> = files_to_lower
        .iter()
        .zip(products)
        .map(|(&file, mut product)| {
            let product = product.get_mut().take();
            (file, product.expect("a lowered file is checked for good"))
        })
        .collect();
    lowered.shared_sort_by_key(|entry| entry.0);
    let (mut diagnostics, mut incomplete) = (report.diagnostics, report.incomplete);
    diagnostics.retain(|diagnostic| !is_reported_with_roles(roles, diagnostic));
    diagnostics.retain(|diagnostic| !diagnostic.file.is_some_and(is_left_out));
    incomplete.retain(|file| !roles.incomplete.contains(file));
    CheckedProgram {
        lowered,
        diagnostics: loaded
            .program_origins()
            .apply_effects_to_check(diagnostics, checks_dependency_sources),
        incomplete,
        checked_beside_code,
        #[cfg(test)]
        rounds: report.rounds,
    }
}

const THREADS_OF_A_PASS: usize = 16;

fn passes_that_wait_for_no_file(files: &Files<'_>, to_check: &[FileId], most: usize) -> usize {
    let sizes = || to_check.iter().map(|&file| files.hir(file).text.len());
    let largest = sizes().max().unwrap_or(0).max(1);
    (sizes().sum::<usize>() / (largest * THREADS_OF_A_PASS)).clamp(1, most.max(1))
}

fn cut_into_passes(files: &Files<'_>, mut to_check: Vec<FileId>, count: usize) -> Vec<Vec<FileId>> {
    if count < 2 || to_check.len() < 2 {
        return vec![to_check];
    }
    let cost_of = |file: FileId| cost_of_file(files, file);
    let least_cost = to_check.iter().map(|&file| cost_of(file)).sum::<usize>() / MIN_TASKS;
    // The types of a JavaScript file come out of its code. A check begins with the large ones, so that others find their types.
    let is_large_script =
        |file: &mut FileId| files.hir(*file).is_js && cost_of(*file) >= least_cost;
    let large_scripts: Vec<FileId> = to_check.extract_if(.., is_large_script).collect();
    let text_size = |file: FileId| files.hir(file).text.len();
    let mut position_of = vec![u32::MAX; files.modules.len()];
    for (position, &file) in (0u32..).zip(&to_check) {
        position_of[file.idx()] = position;
    }
    let mut changes = vec![0i64; to_check.len() + 1];
    let mut sizes_so_far = Vec::with_capacity(to_check.len() + 1);
    let mut so_far: usize = large_scripts.iter().map(|&file| text_size(file)).sum();
    for (position, &file) in (0u32..).zip(&to_check) {
        sizes_so_far.push(so_far);
        so_far += text_size(file);
        let module = files.module(file);
        for &other in module.edges.iter().chain(module.code_edges) {
            let other = position_of[other.idx()];
            if other != u32::MAX && other != position {
                changes[position.min(other) as usize + 1] += 1;
                changes[position.max(other) as usize + 1] -= 1;
            }
        }
    }
    sizes_so_far.push(so_far);
    let mut across = changes;
    for at in 1..across.len() {
        across[at] += across[at - 1];
    }
    let share = (so_far / count).max(1);
    let mut cuts: Vec<usize> = Vec::new();
    for cut in 1..count {
        let (least, most) = (share * cut - share / 6, share * cut + share / 10);
        let first = sizes_so_far.partition_point(|&size| size < least);
        let last = sizes_so_far.partition_point(|&size| size <= most);
        let first = first.max(cuts.last().map_or(1, |&before| before + 1));
        let best = (first..last.min(to_check.len())).min_by_key(|&at| across[at]);
        cuts.extend(best);
    }
    if bun_core::env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true) {
        for &cut in &cuts {
            bun_core::print_errorln!(
                "AOT passes of the checker | a cut in front of file {} of {}, behind {} of {} KB | {} references go across it",
                cut,
                to_check.len(),
                sizes_so_far[cut] / 1024,
                so_far / 1024,
                across[cut],
            );
        }
    }
    let mut parts = Vec::with_capacity(cuts.len() + 1);
    let mut rest = to_check;
    for &cut in cuts.iter().rev() {
        parts.push(rest.split_off(cut));
    }
    rest.extend(large_scripts);
    rest.shared_sort_by_key(|&file| files.rank_of_file(file));
    parts.push(rest);
    parts.reverse();
    parts
}

fn is_left_out(request: &CompileRequest<'_, '_>, file: FileId) -> bool {
    let left_out = bodies_left_out_of_check(request);
    left_out.is_some_and(|left_out| left_out.contains_file(file))
}

fn bodies_left_out_of_check<'a>(request: &CompileRequest<'a, '_>) -> Option<&'a LeftOutBodies> {
    match request.code.looks_for_type_errors {
        true => None,
        false => request.left_out_bodies,
    }
}

fn is_reported_with_roles(roles: &RoleDecision, diagnostic: &Diagnostic) -> bool {
    match diagnostic.file {
        Some(file) => roles.is_checked(file),
        None => {
            (roles.diagnostics.iter()).any(|known| equal_diagnostics(&known.diagnostic, diagnostic))
        }
    }
}

fn slots_by_file(
    files: &Files<'_>,
    roles: &RoleDecision,
    files_to_lower: &[FileId],
) -> Vec<Option<u32>> {
    let mut slots = vec![None; files.modules.len()];
    for (slot, &file) in (0u32..).zip(files_to_lower) {
        debug_assert!(files.is_compiled(file));
        debug_assert!(roles.role(file) != FileRole::TypesOnly);
        let previous = slots[file.idx()].replace(slot);
        debug_assert!(previous.is_none());
    }
    slots
}

fn requested_of(
    loaded: &LoadedProgram<'_>,
    request: &CompileRequest<'_, '_>,
    file: FileId,
) -> Requested {
    if is_left_out(request, file) {
        return Requested::Types;
    }
    let files = loaded.files();
    let is_asked_otherwise = !files.module_options(file).keeps_type_errors_to_itself
        && !loaded.is_excluded_by_project(file)
        && files.hir(file).syntax_errors().next().is_none();
    let origin = loaded.origin(file);
    match request.code.checks_dependency_sources
        && is_asked_otherwise
        && origin == FileOrigin::DependencySource
        && files.matches_own_project_checks(file)
    {
        true => Requested::All,
        false => requested_diagnostics(
            origin,
            is_asked_otherwise && !files.needs_another_program(file),
        ),
    }
}

/// `looks_for_type_errors`: the program's own TypeScript that reports and is not compiled, in the order of the ids.
/// `bun check` reports the errors of a file that the program reads only for its types, and a build compiles none of it.
/// A demoted file is `Inferred` in `roles` and reports nothing, as when it is compiled. A file that only the files of a
/// guess lead to warns, as they do.
pub fn find_files_checked_beside_code(
    loaded: &LoadedProgram<'_>,
    request: &CompileRequest<'_, '_>,
    roles: &RoleDecision,
) -> Vec<FileId> {
    if !request.code.looks_for_type_errors {
        return Vec::new();
    }
    let files = loaded.files();
    let is_reached = files.reached_from(files.entry_points().to_vec());
    reached_files_checked_beside_code(loaded, request, roles, &is_reached)
}

fn reached_files_checked_beside_code(
    loaded: &LoadedProgram<'_>,
    request: &CompileRequest<'_, '_>,
    roles: &RoleDecision,
    is_reached: &[bool],
) -> Vec<FileId> {
    if !request.code.looks_for_type_errors {
        return Vec::new();
    }
    let files = loaded.files();
    let file_ids = (0..files.modules.len()).map(|index| FileId(index as u32));
    file_ids
        .filter(|&file| {
            is_reached[file.idx()]
                && !files.is_compiled(file)
                && roles.role(file) == FileRole::Checked
                && matches!(
                    loaded.origin(file),
                    FileOrigin::ProgramSource | FileOrigin::TestedSource
                )
                && requested_of(loaded, request, file) != Requested::Types
        })
        .collect()
}

/// The files that report, and those of them that are not compiled.
fn files_to_check(
    loaded: &LoadedProgram<'_>,
    request: &CompileRequest<'_, '_>,
    roles: &RoleDecision,
    slots: &[Option<u32>],
    requested: &dyn Fn(FileId) -> Requested,
) -> (Vec<FileId>, Vec<FileId>) {
    let files = loaded.files();
    let is_reached = files.reached_from(files.entry_points().to_vec());
    let reports = |file: FileId| {
        is_reached[file.idx()]
            && !can_lose_trust(loaded.origin(file))
            && requested(file) != Requested::Types
            && is_checked_by_kind(files, file)
            && !is_left_out(request, file)
    };
    let file_ids = (0..files.modules.len()).map(|index| FileId(index as u32));
    let mut to_check: Vec<FileId> = file_ids
        .filter(|&file| slots[file.idx()].is_some() || reports(file))
        .collect();
    let checked_beside_code =
        reached_files_checked_beside_code(loaded, request, roles, &is_reached);
    to_check.extend_from_slice(&checked_beside_code);
    to_check.shared_sort_by_key(|&file| files.rank_of_file(file));
    (to_check, checked_beside_code)
}

fn is_checked_by_kind(files: &Files<'_>, file: FileId) -> bool {
    let (module, options) = (files.module(file), files.options);
    match module.facts.kind {
        FileKind::Json => files.hir(file).has_parse_diagnostics,
        FileKind::Declaration => {
            !options.skip_lib_check && !(options.skip_default_lib_check && module.is_lib)
        }
        FileKind::Ts | FileKind::Tsx => files.is_compiled(file),
    }
}
