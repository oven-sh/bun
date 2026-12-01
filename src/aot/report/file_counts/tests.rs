use bun_sema_driver::{Demotion, DemotionCause};

use super::*;
use crate::compile::testing::{default_settings, with_loaded_build, with_project_view};
use crate::load::ProjectId;

const MAIN: &str = "import \"./b.js\";\nexport const a = 1;\n";
const IMPORTED: &str = "export {};";
const FILES: [(&str, &str); 2] = [("a.ts", MAIN), ("b.js", IMPORTED)];
const COMPILED_ROLES: [FileRole; 2] = [FileRole::Checked, FileRole::Inferred];

fn origins_outside_runtime() -> impl Iterator<Item = FileOrigin> {
    let origins = FileOrigin::ALL.into_iter();
    origins.filter(|&origin| origin != FileOrigin::Runtime)
}

fn role_decision(view: ProgramView<'_, '_>, demoted: &[FileId]) -> RoleDecision {
    let files = view.files();
    let file_ids = (0..files.modules.len()).map(|index| FileId(index as u32));
    let cause = DemotionCause::UnverifiedTypes;
    RoleDecision {
        roles: file_ids.map(|file| files.role(file)).collect(),
        demoted: demoted
            .iter()
            .map(|&file| Demotion { file, cause })
            .collect(),
        checked: Vec::new(),
        diagnostics: Vec::new(),
        incomplete: Vec::new(),
    }
}

fn count(view: ProgramView<'_, '_>, roles: &RoleDecision) -> Statistics {
    count_with_checked_beside_code(view, roles, &[])
}

fn count_with_checked_beside_code(
    view: ProgramView<'_, '_>,
    roles: &RoleDecision,
    checked_beside_code: &[FileId],
) -> Statistics {
    let mut statistics = Statistics::default();
    count_files(
        &mut statistics,
        view,
        roles,
        checked_beside_code,
        &crate::ir::parallel::run_serially,
    );
    statistics
}

fn file_at(view: ProgramView<'_, '_>, suffix: &str) -> FileId {
    let files = view.files();
    let mut compiled_files = files.compiled_files().iter().copied();
    compiled_files
        .find(|&file| files.module(file).file_name().ends_with(suffix.as_bytes()))
        .unwrap_or_else(|| panic!("{suffix} is not compiled"))
}

#[test]
fn types_only_role_decides_before_origin() {
    for origin in FileOrigin::ALL {
        for is_data in [false, true] {
            assert_eq!(
                statistic_of(origin, FileRole::TypesOnly, is_data),
                StatisticId::SourceFilesTypesOnly,
                "{origin:?}"
            );
        }
    }
}

#[test]
fn runtime_origin_decides_before_data() {
    for role in COMPILED_ROLES {
        for is_data in [false, true] {
            assert_eq!(
                statistic_of(FileOrigin::Runtime, role, is_data),
                StatisticId::SourceFilesRuntime,
                "{role:?}"
            );
        }
    }
}

#[test]
fn data_files_count_apart_from_roles() {
    for origin in origins_outside_runtime() {
        for role in COMPILED_ROLES {
            assert_eq!(
                statistic_of(origin, role, true),
                StatisticId::SourceFilesData,
                "{origin:?} {role:?}"
            );
        }
    }
}

#[test]
fn source_files_count_by_role() {
    for origin in origins_outside_runtime() {
        assert_eq!(
            statistic_of(origin, FileRole::Checked, false),
            StatisticId::SourceFilesChecked,
            "{origin:?}"
        );
        assert_eq!(
            statistic_of(origin, FileRole::Inferred, false),
            StatisticId::SourceFilesInferred,
            "{origin:?}"
        );
    }
}

#[test]
fn last_line_needs_no_line_break() {
    assert_eq!(count_lines(b""), 0);
    assert_eq!(count_lines(b"a"), 1);
    assert_eq!(count_lines(b"a\n"), 1);
    assert_eq!(count_lines(b"a\nb"), 2);
    assert_eq!(count_lines(b"\n"), 1);
    assert_eq!(count_lines(b"a\n\n"), 2);
    assert_eq!(count_lines(b"a\r\nb\r\n"), 2);
}

#[test]
fn text_of_compiled_sources_is_counted() {
    with_project_view(&FILES, |view| {
        let statistics = count(view, &role_decision(view, &[]));
        assert_eq!(statistics.get(StatisticId::SourceFilesChecked), 1);
        assert_eq!(statistics.get(StatisticId::SourceFilesInferred), 1);
        assert_eq!(
            statistics.get(StatisticId::SourceBytes),
            (MAIN.len() + IMPORTED.len()) as u64
        );
        assert_eq!(statistics.get(StatisticId::SourceLines), 3);
        assert_eq!(statistics.get(StatisticId::SourceFilesDemoted), 0);
    });
}

#[test]
fn text_counts_once_by_its_kind_and_that_of_packages_in_the_program_too() {
    let sizes = |statistic, origin| {
        sizes_of(statistic, origin)
            .iter()
            .map(|&(_, lines)| lines)
            .collect::<Vec<_>>()
    };
    for origin in FileOrigin::ALL {
        assert_eq!(
            sizes(StatisticId::SourceFilesTypesOnly, origin),
            [StatisticId::SourceLinesOfDeclarations],
            "{origin:?}"
        );
        assert_eq!(
            sizes(StatisticId::SourceFilesRuntime, origin),
            [StatisticId::SourceLinesOfBun],
            "{origin:?}"
        );
        let is_of_package = matches!(
            origin,
            FileOrigin::DependencySource | FileOrigin::DependencyJavaScript
        );
        for statistic in [
            StatisticId::SourceFilesChecked,
            StatisticId::SourceFilesInferred,
            StatisticId::SourceFilesData,
        ] {
            let counted = sizes(statistic, origin);
            assert_eq!(counted[0], StatisticId::SourceLines, "{origin:?}");
            assert_eq!(
                counted[1..],
                [StatisticId::SourceLinesOfPackages][..usize::from(is_of_package)],
                "{origin:?}"
            );
        }
    }
}

#[test]
fn declaration_files_are_counted_beside_the_program() {
    with_project_view(&FILES, |view| {
        let statistics = count(view, &role_decision(view, &[]));
        let files = view.files();
        let declarations = (0..files.modules.len())
            .map(|index| FileId(index as u32))
            .filter(|&file| !files.is_compiled(file));
        let bytes: u64 = declarations
            .map(|file| files.hir(file).text.len() as u64)
            .sum();
        assert!(bytes > 0);
        assert_eq!(
            statistics.get(StatisticId::SourceBytesOfDeclarations),
            bytes
        );
        assert!(statistics.get(StatisticId::SourceLinesOfDeclarations) > 0);
        assert_eq!(statistics.get(StatisticId::SourceLines), 3);
        assert_eq!(statistics.get(StatisticId::SourceLinesOfPackages), 0);
        assert_eq!(statistics.get(StatisticId::SourceLinesOfBun), 0);
    });
}

#[test]
fn file_that_is_not_compiled_counts_as_types_only() {
    with_project_view(&FILES, |view| {
        let mut roles = role_decision(view, &[]);
        roles.roles.fill(FileRole::Checked);
        let statistics = count(view, &roles);
        let file_count = view.files().modules.len() as u64;
        assert!(file_count > 2);
        assert_eq!(statistics.get(StatisticId::SourceFilesChecked), 2);
        assert_eq!(
            statistics.get(StatisticId::SourceFilesTypesOnly),
            file_count - 2
        );
    });
}

#[test]
fn file_checked_beside_code_counts_under_its_role() {
    let main = "import type { Size } from \"./sizes.ts\";\nexport const a: Size = 1;\n";
    let sizes = "export type Size = number;\nexport const b = 2;\nexport const c = 3;\n";
    with_project_view(&[("a.ts", main), ("sizes.ts", sizes)], |view| {
        let files = view.files();
        let mut file_ids = (0..files.modules.len()).map(|index| FileId(index as u32));
        let named_sizes = |file: &FileId| files.module(*file).file_name().ends_with(b"/sizes.ts");
        let sizes_file = file_ids.find(named_sizes).expect("sizes.ts is read");
        assert!(!files.is_compiled(sizes_file));
        let roles = role_decision(view, &[]);
        let alone = count(view, &roles);
        let beside = count_with_checked_beside_code(view, &roles, &[sizes_file]);
        let difference = |id: StatisticId| {
            (
                alone.get(id) as i64,
                beside.get(id) as i64 - alone.get(id) as i64,
            )
        };
        assert_eq!(difference(StatisticId::SourceFilesChecked), (1, 1));
        assert_eq!(difference(StatisticId::SourceLines), (2, 3));
        assert_eq!(difference(StatisticId::SourceBytes).1, sizes.len() as i64);
        let types_only = alone.get(StatisticId::SourceFilesTypesOnly) as i64;
        assert_eq!(
            difference(StatisticId::SourceFilesTypesOnly),
            (types_only, -1)
        );
        assert_eq!(difference(StatisticId::SourceLinesOfDeclarations).1, -3);
        assert_eq!(difference(StatisticId::SourceFilesDemoted), (0, 0));
    });
}

#[test]
fn demoted_files_are_counted() {
    with_project_view(&FILES, |view| {
        let demoted = [file_at(view, "a.ts"), file_at(view, "b.js")];
        let count_demoted = |demoted: &[FileId]| {
            let statistics = count(view, &role_decision(view, demoted));
            statistics.get(StatisticId::SourceFilesDemoted)
        };
        assert_eq!(count_demoted(&demoted[..1]), 1);
        assert_eq!(count_demoted(&demoted), 2);
    });
}

#[test]
fn runtime_project_adds_neither_text_nor_demotions() {
    let sorts = [("a.ts", "console.log([2, 1].sort());\n")];
    with_loaded_build(&sorts, &default_settings(), |_, loaded| {
        let view = loaded.project(ProjectId::Runtime).view();
        let compiled_files = view.files().compiled_files();
        assert!(!compiled_files.is_empty());
        let statistics = count(view, &role_decision(view, compiled_files));
        assert_eq!(
            statistics.get(StatisticId::SourceFilesRuntime),
            compiled_files.len() as u64
        );
        assert!(statistics.get(StatisticId::SourceLinesOfBun) > 0);
        assert!(statistics.get(StatisticId::SourceBytesOfBun) > 0);
        for absent in [
            StatisticId::SourceLinesOfPackages,
            StatisticId::SourceFilesChecked,
            StatisticId::SourceFilesInferred,
            StatisticId::SourceFilesData,
            StatisticId::SourceBytes,
            StatisticId::SourceLines,
            StatisticId::SourceFilesDemoted,
        ] {
            assert_eq!(statistics.get(absent), 0, "{absent:?}");
        }
    });
}
