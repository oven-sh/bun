use bun_core::strings::count_char;
use bun_sema::check::aot::FileOrigin;
use bun_sema::program::{FileId, FileRole};
use bun_sema_driver::{LoadedProgram, RoleDecision, keep_verified_roles};

use crate::diagnostics::ProgramView;
use crate::ir::parallel::{InParallel, for_each_mut};
use crate::statistics::{MODULE_STATISTICS, StatisticId, Statistics};

fn statistic_of(origin: FileOrigin, role: FileRole, is_data: bool) -> StatisticId {
    match (origin, role, is_data) {
        (_, FileRole::TypesOnly, _) => StatisticId::SourceFilesTypesOnly,
        (FileOrigin::Runtime, FileRole::Checked | FileRole::Inferred, _) => {
            StatisticId::SourceFilesRuntime
        }
        (_, FileRole::Checked | FileRole::Inferred, true) => StatisticId::SourceFilesData,
        (_, FileRole::Checked, false) => StatisticId::SourceFilesChecked,
        (_, FileRole::Inferred, false) => StatisticId::SourceFilesInferred,
    }
}

fn statistic_of_file(view: ProgramView<'_, '_>, roles: &RoleDecision, file: FileId) -> StatisticId {
    let role = if view.files().is_compiled(file) {
        roles.role(file)
    } else {
        FileRole::TypesOnly
    };
    statistic_of(view.origin(file), role, view.sources.is_data(file))
}

pub(crate) fn counts_as_module(
    view: ProgramView<'_, '_>,
    roles: &RoleDecision,
    file: FileId,
) -> bool {
    MODULE_STATISTICS.contains(&statistic_of_file(view, roles, file))
}

/// A file of a package with options under which this program can't check it. `DependencyFilesNotVerified` counts it.
pub(crate) fn is_unverified_dependency(
    loaded: &LoadedProgram<'_>,
    roles: &RoleDecision,
    file: FileId,
) -> bool {
    loaded.origin(file) == FileOrigin::DependencySource
        && roles.role(file) == FileRole::Checked
        && !loaded.files().matches_own_project_checks(file)
}

/// The files that `count_files` counts as modules, for a build that stops before the roles are decided.
pub(crate) fn count_module_files(
    loaded: &LoadedProgram<'_>,
    leaves_out_unverified_dependencies: bool,
) -> u32 {
    let files = loaded.files();
    let roles = keep_verified_roles(loaded, &[]);
    let compiled = files.compiled_files().iter();
    let modules = compiled.filter(|&&file| {
        MODULE_STATISTICS.contains(&statistic_of(loaded.origin(file), roles.role(file), false))
            && !(leaves_out_unverified_dependencies
                && is_unverified_dependency(loaded, &roles, file))
    });
    u32::try_from(modules.count()).unwrap_or(u32::MAX)
}

fn count_lines(text: &[u8]) -> u64 {
    let line_breaks = count_char(text, b'\n') as u64;
    match text.last() {
        None | Some(b'\n') => line_breaks,
        Some(_) => line_breaks + 1,
    }
}

fn sizes_of(statistic: StatisticId, origin: FileOrigin) -> &'static [(StatisticId, StatisticId)] {
    const PROGRAM: (StatisticId, StatisticId) =
        (StatisticId::SourceBytes, StatisticId::SourceLines);
    const PACKAGES: (StatisticId, StatisticId) = (
        StatisticId::SourceBytesOfPackages,
        StatisticId::SourceLinesOfPackages,
    );
    match (statistic, origin) {
        (StatisticId::SourceFilesTypesOnly, _) => &[(
            StatisticId::SourceBytesOfDeclarations,
            StatisticId::SourceLinesOfDeclarations,
        )],
        (StatisticId::SourceFilesRuntime, _) => {
            &[(StatisticId::SourceBytesOfBun, StatisticId::SourceLinesOfBun)]
        }
        (_, FileOrigin::DependencySource | FileOrigin::DependencyJavaScript) => {
            &[PROGRAM, PACKAGES]
        }
        _ => &[PROGRAM],
    }
}

pub(crate) fn count_files(
    statistics: &mut Statistics,
    view: ProgramView<'_, '_>,
    roles: &RoleDecision,
    in_parallel: InParallel<'_>,
) {
    let files = view.files();
    let mut counted_texts: Vec<(&[u8], u64, &[(StatisticId, StatisticId)])> = Vec::new();
    for index in 0..roles.roles.len() {
        let file = FileId(index as u32);
        let origin = view.origin(file);
        let statistic = statistic_of_file(view, roles, file);
        statistics.count(statistic, 1);
        let hir = files.hir(file);
        let text: &[u8] = &hir.text[..hir.written_text_end() as usize];
        counted_texts.push((text, 0, sizes_of(statistic, origin)));
    }
    for_each_mut(&mut counted_texts, in_parallel, &|(text, lines, _)| {
        *lines = count_lines(text)
    });
    for &(text, lines, sizes) in &counted_texts {
        for &(bytes_of_kind, lines_of_kind) in sizes {
            statistics.count(bytes_of_kind, text.len() as u64);
            statistics.count(lines_of_kind, lines);
        }
    }

    let demoted_files = roles.demoted.iter().map(|demotion| demotion.file);
    let demoted_count = demoted_files
        .filter(|&file| {
            !matches!(
                view.origin(file),
                FileOrigin::Runtime | FileOrigin::EvaluatedText
            )
        })
        .count();
    statistics.count(StatisticId::SourceFilesDemoted, demoted_count as u64);
}

#[cfg(test)]
mod tests;
