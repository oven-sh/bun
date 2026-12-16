use bstr::BString;
use bun_trim::{UnseenCode, UnseenCodeCause, WitnessIndex};

use super::*;
use crate::builtins::BuiltinId;
use crate::engine::testing::ResultRecords;
use crate::engine::{
    AccessCountRecord, SourceLocation, TextRange, UnseenCodeRecord, UserDiagnosticRecord,
};
use crate::ir::generated::{
    LimitId, TypeSiteKind, UnseenCodeCause as EngineCause, UserDiagnosticKind, Witness,
};
use crate::ir::ids::{ABSENT_WORD, Id};
use crate::report::levels::{CostCounts, totals_of};
use crate::report::source_texts::ModuleOrigin;
use crate::report::testing::{self, LINE_2_COLUMN_14, ReportFixture};

type File<'f> = (&'f str, [u32; 3]);

const MAIN: &str = "/p/main.ts";
const DEPENDENCY: &str = "/p/node_modules/x/index.js";
const RUNTIME: &str = "node:fs";
const MODULE_WITHOUT_TEXT: u32 = testing::RUNTIME + 1;
const NO_LOCATION: SourceLocation = SourceLocation {
    module: ABSENT_WORD,
    position: 0,
};

struct Modules {
    records: Vec<AccessCountRecord>,
    origins: Vec<ModuleOrigin>,
}

impl Modules {
    fn new(files: &[File<'_>]) -> Modules {
        let records = files.iter().enumerate();
        let records = records.map(|(module, &(_, accesses))| AccessCountRecord {
            module: module as u32,
            accesses,
            calls: [0; 3],
            type_tests: 0,
            access_costs: costs_of(accesses),
        });
        Modules {
            records: records.collect(),
            origins: files
                .iter()
                .map(|&(path, _)| origin_of_file(path))
                .collect(),
        }
    }

    fn totals(&self) -> ProgramTotals {
        totals_of(&self.records, |module| self.origins[module.index()])
    }

    fn speed_lines(&self) -> BString {
        written(|out| write_speed_lines(&self.totals(), OriginCounts::default(), out))
    }
}

fn costs_of([unknown, guarded, proven]: [u32; 3]) -> [u32; 4] {
    [unknown, guarded, 0, proven]
}

fn origin_of_file(path: &str) -> ModuleOrigin {
    match path {
        DEPENDENCY => ModuleOrigin::Dependency,
        RUNTIME => ModuleOrigin::Runtime,
        _ => ModuleOrigin::Program,
    }
}

fn written(write: impl FnOnce(&mut Vec<u8>)) -> BString {
    let mut out = Vec::new();
    write(&mut out);
    BString::from(out)
}

fn speed_lines(files: &[File<'_>]) -> BString {
    Modules::new(files).speed_lines()
}

fn summary(fixture: &ReportFixture<'_>) -> BString {
    fixture.with_input(|input| written(|out| write_summary(input, false, out)))
}

fn location(module: u32, position: u32) -> SourceLocation {
    SourceLocation { module, position }
}

fn unseen(cause: UnseenCodeCause, witness: Option<u32>) -> UnseenCode {
    UnseenCode {
        cause,
        witness: witness.map(WitnessIndex),
    }
}

fn trim_causes(fixture: &ReportFixture<'_>) -> BString {
    fixture.with_input(|input| written(|out| write_trim_causes(input, false, out)))
}

#[test]
fn untyped_program_gets_one_line() {
    assert_eq!(
        speed_lines(&[(MAIN, [2, 0, 6])]),
        "75% of property accesses in your code run at full speed (6 of 8), not counting those that need no fix.\n"
    );
}

#[test]
fn typed_program_gets_one_line() {
    assert_eq!(
        speed_lines(&[(MAIN, [0, 0, 1])]),
        "100% of property accesses in your code run at full speed (1 of 1), not counting those that need no fix.\n"
    );
}

#[test]
fn program_line_is_last() {
    let files = [(MAIN, [99, 0, 1204]), (DEPENDENCY, [6564, 0, 210])];
    let expected = [
        "3.1% of property accesses in packages run at full speed (210 of 6,774), not counting those that need no fix.\n",
        "92.4% of property accesses in your code run at full speed (1,204 of 1,303), not counting those that need no fix.\n",
    ];
    assert_eq!(speed_lines(&files), expected.concat());
}

#[test]
fn dependencies_alone_get_one_line() {
    let expected = [
        "3.1% of property accesses in packages run at full speed (210 of 6,774), not counting those that need no fix.\n",
    ];
    assert_eq!(
        speed_lines(&[(DEPENDENCY, [6564, 0, 210])]),
        expected.concat()
    );
}

#[test]
fn runtime_modules_are_not_counted() {
    assert_eq!(speed_lines(&[]), "");
    assert_eq!(speed_lines(&[(RUNTIME, [1, 2, 3])]), "");
}

#[test]
fn percentage_has_at_most_one_decimal() {
    assert_eq!(
        speed_lines(&[(MAIN, [1, 0, 19])]),
        "95% of property accesses in your code run at full speed (19 of 20), not counting those that need no fix.\n"
    );
    assert_eq!(
        speed_lines(&[(MAIN, [51, 0, 949])]),
        "94.9% of property accesses in your code run at full speed (949 of 1,000), not counting those that need no fix.\n"
    );
}

#[test]
fn program_without_free_access_gets_one_line() {
    assert_eq!(
        speed_lines(&[(MAIN, [2, 0, 0])]),
        "0% of property accesses in your code run at full speed (0 of 2), not counting those that need no fix.\n"
    );
}

#[test]
fn access_behind_test_of_another_access_is_free() {
    let mut modules = Modules::new(&[(MAIN, [1, 6, 1])]);
    modules.records[0].access_costs = [1, 1, 2, 4];
    assert_eq!(
        modules.speed_lines(),
        "50% of property accesses in your code run at full speed (4 of 8), not counting those that need no fix.\n"
    );
}

#[test]
fn tested_access_is_not_free() {
    assert_eq!(
        speed_lines(&[(MAIN, [0, 1, 1])]),
        "50% of property accesses in your code run at full speed (1 of 2), not counting those that need no fix.\n"
    );
}

#[test]
fn access_that_needs_no_fix_is_not_counted() {
    let totals = Modules::new(&[(MAIN, [3, 0, 1]), (DEPENDENCY, [2, 0, 0])]).totals();
    let without_fix = OriginCounts {
        program: 2,
        dependencies: 2,
    };
    assert_eq!(
        written(|out| write_speed_lines(&totals, without_fix, out)),
        "50% of property accesses in your code run at full speed (1 of 2), not counting those that need no fix.\n"
    );
}

#[test]
fn calls_change_no_percentage() {
    let mut modules = Modules::new(&[(MAIN, [1, 0, 1])]);
    modules.records[0].calls = [7, 9, 0];
    assert_eq!(modules.totals().program.calls.total(), 16);
    assert_eq!(
        modules.speed_lines(),
        "50% of property accesses in your code run at full speed (1 of 2), not counting those that need no fix.\n"
    );
}

#[test]
fn developer_options_are_named() {
    let words = ["check=Validate", "cpu=apple-m1"];
    let mut fixture = ReportFixture::new(ResultRecords::default());
    fixture.options.option_words = words.iter().map(|word| word.as_bytes().into()).collect();
    assert_eq!(
        summary(&fixture),
        "Built with developer options: --aot-check=Validate --aot-cpu=apple-m1\n"
    );
}

fn slow_regexp_in(module: u32) -> UserDiagnosticRecord {
    slow_code_in(UserDiagnosticKind::RegExpPatternNotConstant, module)
}

fn code_from_string_in(module: u32) -> UserDiagnosticRecord {
    slow_code_in(UserDiagnosticKind::EvaluatedTextNotConstant, module)
}

fn slow_code_in(kind: UserDiagnosticKind, module: u32) -> UserDiagnosticRecord {
    UserDiagnosticRecord {
        kind,
        function: ABSENT_WORD,
        block: ABSENT_WORD,
        value: ABSENT_WORD,
        layout: ABSENT_WORD,
        limit: LimitId::None,
        count: 0,
        location: location(module, 0),
        message: TextRange {
            offset: 0,
            length: 0,
        },
        origin: NO_LOCATION,
        site_kind: TypeSiteKind::Unknown,
        minimum: 0.0,
        maximum: 0.0,
    }
}

#[test]
fn slow_regexps_in_packages_are_counted() {
    let records = [testing::DEPENDENCY, testing::PROGRAM, testing::DEPENDENCY].map(slow_regexp_in);
    let mut fixture = ReportFixture::new(ResultRecords {
        user_diagnostics: &records,
        ..ResultRecords::default()
    });
    assert_eq!(
        summary(&fixture),
        "             note  2 regular expressions in b are compiled at run time (--explain lists them)\n"
    );
    fixture.options.explain = ExplainSet::TEXT;
    assert_eq!(summary(&fixture), "");
    let fixture = ReportFixture::new(ResultRecords {
        user_diagnostics: &records[..1],
        ..ResultRecords::default()
    });
    assert_eq!(
        summary(&fixture),
        "             note  1 regular expression in b is compiled at run time (--explain lists them)\n"
    );
}

#[test]
fn calls_in_packages_that_run_code_from_strings_are_counted() {
    let records = [testing::DEPENDENCY, testing::PROGRAM, testing::DEPENDENCY].map(code_from_string_in);
    let mut fixture = ReportFixture::new(ResultRecords {
        user_diagnostics: &records,
        ..ResultRecords::default()
    });
    let two = "             note  2 calls in b run code from strings, which is interpreted (--explain=json lists them)\n";
    assert_eq!(summary(&fixture), two);
    // The text of --explain shows few entries of packages.
    fixture.options.explain = ExplainSet::TEXT;
    assert_eq!(summary(&fixture), two);
    let fixture = ReportFixture::new(ResultRecords {
        user_diagnostics: &records[..1],
        ..ResultRecords::default()
    });
    assert_eq!(
        summary(&fixture),
        "             note  1 call in b runs code from strings, which is interpreted (--explain=json lists them)\n"
    );
    let fixture = ReportFixture::new(ResultRecords {
        user_diagnostics: &records[1..2],
        ..ResultRecords::default()
    });
    assert_eq!(summary(&fixture), "");
}

#[test]
fn each_kind_of_slow_code_in_packages_says_where_it_is_listed() {
    let records = [
        code_from_string_in(testing::DEPENDENCY),
        slow_regexp_in(testing::DEPENDENCY),
    ];
    let mut fixture = ReportFixture::new(ResultRecords {
        user_diagnostics: &records,
        ..ResultRecords::default()
    });
    let calls = "1 call in b runs code from strings, which is interpreted (--explain=json lists them)";
    assert_eq!(
        summary(&fixture),
        format!(
            "             note  1 regular expression in b is compiled at run time (--explain lists them)\n{:19}{calls}\n",
            ""
        )
    );
    fixture.options.explain = ExplainSet::TEXT;
    assert_eq!(summary(&fixture), format!("             note  {calls}\n"));
}

#[test]
fn hardening_is_named_by_its_public_names() {
    let boxed = |words: &[&str]| -> Vec<Box<[u8]>> {
        words.iter().map(|word| word.as_bytes().into()).collect()
    };
    let mut fixture = ReportFixture::new(ResultRecords::default());
    fixture.options.hardening_names = boxed(&["proof-checks", "bounds-checks"]);
    fixture.options.hardening_words = boxed(&["testing=A", "testing=B"]);
    fixture.options.option_words = boxed(&["testing=A", "testing=B"]);
    let row = "           harden  proof-checks, bounds-checks\n";
    assert_eq!(summary(&fixture), row);
    assert_eq!(
        written(|out| write_developer_options(&fixture.options, out)),
        "Hardened with proof-checks, bounds-checks\n"
    );
    fixture.options.option_words = boxed(&["testing=A", "check=Validate", "testing=B"]);
    let developer = "Built with developer options: --aot-check=Validate\n";
    assert_eq!(summary(&fixture), format!("{row}{developer}"));
    assert_eq!(
        written(|out| write_developer_options(&fixture.options, out)),
        format!("Hardened with proof-checks, bounds-checks\n{developer}")
    );
}

#[test]
fn speed_line_matches_documented_form() {
    let accesses = CostCounts::from_words([38, 41, 20, 1204]);
    assert_eq!(
        written(|out| write_speed_line(out, b"your code", &accesses, 0)),
        "92.4% of property accesses in your code run at full speed (1,204 of 1,303), not counting those that need no fix.\n"
    );
}

#[test]
fn level_counts_have_three_members_in_order() {
    let mut json = JsonWriter::object();
    write_level_counts(&mut json, "accesses", &LevelCounts::from_words([1, 2, 3]));
    assert_eq!(
        BString::from(json.finish()),
        r#"{"accesses":{"unknown":1,"guarded":2,"proven":3}}"#
    );
}

#[test]
fn access_counts_have_columns_then_three_counts_of_their_own() {
    let totals = SiteTotals {
        accesses: LevelCounts::from_words([1, 9, 5]),
        access_costs: CostCounts::from_words([1, 2, 4, 8]),
        ..SiteTotals::default()
    };
    let mut json = JsonWriter::object();
    write_access_counts(&mut json, "accesses", &totals, 3);
    assert_eq!(
        BString::from(json.finish()),
        concat!(
            r#"{"accesses":{"byName":1,"tested":6,"free":8,"#,
            r#""testedSlotOnly":4,"provenWithoutAnyTest":5,"needNoFix":3}}"#,
        )
    );
}

fn unseen_code_at(builtin: u32, location: SourceLocation) -> UnseenCodeRecord {
    UnseenCodeRecord {
        cause: EngineCause::EvaluatesText,
        builtin,
        witness: Witness {
            function: ABSENT_WORD,
            value: ABSENT_WORD,
            location,
        },
    }
}

const TRIM_HEADING: &str = "             trim  kept APIs your code doesn't call:\n";

#[test]
fn trim_causes_without_place_follow_from_others() {
    let records = [
        unseen_code_at(ABSENT_WORD, location(testing::PROGRAM, LINE_2_COLUMN_14)),
        unseen_code_at(ABSENT_WORD, location(MODULE_WITHOUT_TEXT, 0)),
        unseen_code_at(ABSENT_WORD, NO_LOCATION),
    ];
    let mut fixture = ReportFixture::new(ResultRecords {
        unseen_code: &records,
        ..ResultRecords::default()
    });
    fixture.options.trim.removes_unused = true;
    fixture.used_features.causes = vec![
        unseen(UnseenCodeCause::EvaluatesText, Some(0)),
        unseen(UnseenCodeCause::RunsUnseenCode, Some(1)),
        unseen(UnseenCodeCause::ImportsUncompiledCode, Some(2)),
        unseen(UnseenCodeCause::LoadsModuleByName, Some(3)),
        unseen(UnseenCodeCause::FlowResultDisabled, None),
    ];
    let lines = [
        TRIM_HEADING,
        "                   the program calls eval() or new Function()\n",
        "                     src/a.ts:2:14\n",
        "                   a developer option turned the analysis off\n",
    ];
    assert_eq!(trim_causes(&fixture), lines.concat());
}

#[test]
fn trim_causes_are_all_listed_if_none_has_a_place() {
    let mut fixture = ReportFixture::new(ResultRecords::default());
    fixture.options.trim.removes_unused = true;
    fixture.used_features.causes = vec![
        unseen(UnseenCodeCause::EvaluatesText, None),
        unseen(UnseenCodeCause::EvaluatesText, None),
        unseen(UnseenCodeCause::RunsMachineCode, None),
    ];
    let lines = [
        TRIM_HEADING,
        "                   the program calls eval() or new Function()\n",
        "                   the program loads a native addon or a shared library\n",
    ];
    assert_eq!(trim_causes(&fixture), lines.concat());
}

#[test]
fn trim_cause_lists_each_place_once() {
    let offsets = [LINE_2_COLUMN_14, 0, 4, 4, 15, 19];
    let records =
        offsets.map(|offset| unseen_code_at(ABSENT_WORD, location(testing::PROGRAM, offset)));
    let mut fixture = ReportFixture::new(ResultRecords {
        unseen_code: &records,
        ..ResultRecords::default()
    });
    fixture.options.trim.removes_unused = true;
    fixture.used_features.causes = (0..offsets.len() as u32)
        .map(|index| match index {
            0 => unseen(UnseenCodeCause::LoadsCodeByName, Some(index)),
            _ => unseen(UnseenCodeCause::LoadsModuleByName, Some(index)),
        })
        .collect();
    let lines = [
        TRIM_HEADING,
        "                   the program calls import() or require() with a dynamic path\n",
        "                     src/a.ts:1:1\n",
        "                     src/a.ts:1:5\n",
        "                     src/a.ts:2:1\n",
        "                     and 2 more\n",
    ];
    assert_eq!(trim_causes(&fixture), lines.concat());
}

#[test]
fn place_is_listed_under_its_first_reason() {
    let offsets = [LINE_2_COLUMN_14, LINE_2_COLUMN_14, 0, LINE_2_COLUMN_14];
    let records =
        offsets.map(|offset| unseen_code_at(ABSENT_WORD, location(testing::PROGRAM, offset)));
    let mut fixture = ReportFixture::new(ResultRecords {
        unseen_code: &records,
        ..ResultRecords::default()
    });
    fixture.options.trim.removes_unused = true;
    fixture.used_features.causes = vec![
        unseen(UnseenCodeCause::EvaluatesText, Some(0)),
        unseen(UnseenCodeCause::LoadsCodeByName, Some(1)),
        unseen(UnseenCodeCause::LoadsCodeByName, Some(2)),
        unseen(UnseenCodeCause::RunsMachineCode, Some(3)),
    ];
    let lines = [
        TRIM_HEADING,
        "                   the program calls eval() or new Function()\n",
        "                     src/a.ts:2:14\n",
        "                   the program calls import() or require() with a dynamic path\n",
        "                     src/a.ts:1:1\n",
    ];
    assert_eq!(trim_causes(&fixture), lines.concat());
}

#[test]
fn internal_builtin_gives_no_place() {
    let is_internal =
        |&word: &u32| builtin_of(word).is_some_and(|id| table::text_of(id).starts_with('%'));
    let internal = (0..BuiltinId::COUNT)
        .find(is_internal)
        .expect("the table has internal built-ins");
    let place = location(testing::PROGRAM, LINE_2_COLUMN_14);
    let records = [
        unseen_code_at(internal, place),
        unseen_code_at(ABSENT_WORD, location(testing::PROGRAM, 0)),
    ];
    let mut fixture = ReportFixture::new(ResultRecords {
        unseen_code: &records,
        ..ResultRecords::default()
    });
    fixture.options.trim.removes_unused = true;
    fixture.used_features.causes = vec![
        unseen(UnseenCodeCause::RunsUnseenCode, Some(0)),
        unseen(UnseenCodeCause::EvaluatesText, Some(1)),
    ];
    let lines = [
        TRIM_HEADING,
        "                   the program calls eval() or new Function()\n",
        "                     src/a.ts:1:1\n",
    ];
    assert_eq!(trim_causes(&fixture), lines.concat());
}

#[test]
fn trim_causes_need_removal_of_unused_features() {
    let mut fixture = ReportFixture::new(ResultRecords::default());
    fixture.used_features.causes = vec![unseen(UnseenCodeCause::EvaluatesText, None)];
    assert_eq!(trim_causes(&fixture), "");
    fixture.options.trim.logs = true;
    assert_eq!(trim_causes(&fixture), "");
    fixture.options.trim.removes_unused = true;
    assert!(!trim_causes(&fixture).is_empty());
}

#[test]
fn program_with_every_api_visible_has_no_trim_cause() {
    let mut fixture = ReportFixture::new(ResultRecords::default());
    fixture.options.trim.removes_unused = true;
    assert_eq!(trim_causes(&fixture), "");
}

#[test]
fn summary_starts_with_trim_causes() {
    let mut fixture = ReportFixture::new(ResultRecords::default());
    fixture.options.trim.removes_unused = true;
    fixture.options.option_words = vec![Box::from(&b"check=Validate"[..])];
    fixture.used_features.causes = vec![unseen(UnseenCodeCause::FlowResultDisabled, None)];
    let lines = [
        TRIM_HEADING,
        "                   a developer option turned the analysis off\n",
        "Built with developer options: --aot-check=Validate\n",
    ];
    assert_eq!(summary(&fixture), lines.concat());
}
