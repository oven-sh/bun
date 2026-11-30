use bstr::BString;

use super::*;
use crate::builtins::BuiltinId;
use crate::engine::testing::ResultRecords;
use crate::engine::{AccessCountRecord, SourceLocation, TextRange};
use crate::ir::generated::KnowledgeLevel;
use crate::ir::ids::ABSENT_WORD;
use crate::report::testing::{
    BODY_OF_PROGRAM, DEPENDENCY, LINE_1_COLUMN_5, LINE_2_COLUMN_14, PROGRAM, RUNTIME, ReportFixture,
};
use crate::report::{ModuleSource, SourceTexts};

const NO_LOCATION: SourceLocation = SourceLocation {
    module: ABSENT_WORD,
    position: 0,
};
const COST_BY_NAME: u64 = 28;
const COST_TESTED: u64 = 2;
const DOUBLE: u32 = 0;
const ITEM: u32 = 0;
const ORDER: u32 = 1;
const UNNAMED_LAYOUT: u32 = 9;
const LINE_2_COLUMN_1: u32 = 15;
const LINE_3_COLUMN_1: u32 = 40;
const HEADING: &str =
    "These lines make your compiled program slower, worst first. It works the same either way.";
const ONE_WARNING: &str = "1 warning: it slows down a loop. Fix it, then run this again.";
const NO_WARNING: &str = "No warnings. Each note says when a fix is worth it.";
const ONLY_IF_HOT: &str = "Only worth it if this code runs a lot. ";

type Collector = fn(&ReportInput<'_>, &mut Vec<ReportEntry>);

fn location(module: u32, position: u32) -> SourceLocation {
    SourceLocation { module, position }
}

fn at(module: u32, offset: u32) -> Option<Position> {
    Some(Position {
        module: ModuleId::from_word(module),
        offset,
    })
}

fn access(module: u32, offset: u32, level: KnowledgeLevel, cause: UnprovenCause) -> AccessRecord {
    AccessRecord {
        location: location(module, offset),
        kind: AccessKind::Read,
        level,
        cause,
        layout: ABSENT_WORD,
        copies: 1,
        function: ABSENT_WORD,
        cost: match level {
            KnowledgeLevel::Unknown => AccessCost::ByName,
            KnowledgeLevel::Expected => AccessCost::TestsReceiver,
            KnowledgeLevel::Proven => AccessCost::Free,
        },
        loop_depth: 0,
        origin: ABSENT_WORD,
        has_other_origins: 0,
    }
}

fn by_name(module: u32, offset: u32, cause: UnprovenCause) -> AccessRecord {
    access(module, offset, KnowledgeLevel::Unknown, cause)
}

fn unknown_object(module: u32, offset: u32) -> AccessRecord {
    by_name(module, offset, UnprovenCause::UnknownObject)
}

/// A read that a check and not a lookup stands in front of, which a copy of the object frees.
fn checked(module: u32, offset: u32) -> AccessRecord {
    let (tested, cause) = (KnowledgeLevel::Expected, UnprovenCause::UnknownObject);
    access(module, offset, tested, cause)
}

fn unknown_objects(module: u32, count: usize, offset: u32) -> Vec<AccessRecord> {
    vec![unknown_object(module, offset); count]
}

fn in_loop(record: AccessRecord) -> AccessRecord {
    AccessRecord {
        loop_depth: 1,
        ..record
    }
}

fn at_top_level(record: AccessRecord) -> AccessRecord {
    AccessRecord {
        function: BODY_OF_PROGRAM,
        ..record
    }
}

fn module_counts(module: u32, access_costs: [u32; 4]) -> AccessCountRecord {
    let [looked_up, tests_receiver, tests_slot, free] = access_costs;
    AccessCountRecord {
        module,
        accesses: [looked_up, tests_receiver + tests_slot, free],
        calls: [0; 3],
        type_tests: 0,
        access_costs,
    }
}

fn collect_with(records: &[AccessRecord], origins: &[TypeOriginRecord]) -> Vec<Cause> {
    ReportFixture::new(ResultRecords::default())
        .with_input(|input| collect_causes(records, origins, Names::new(input)))
}

fn collect(records: &[AccessRecord]) -> Vec<Cause> {
    collect_with(records, &[])
}

/// What `expected_cause` describes.
fn counted(records: &[AccessRecord]) -> Vec<Cause> {
    let causes = collect(records).into_iter();
    causes
        .map(|cause| Cause {
            advice: Advice::Fix,
            affected: Vec::new(),
            ..cause
        })
        .collect()
}

fn ranked(records: &[AccessRecord]) -> Vec<(Option<Position>, OriginCounts)> {
    let causes = collect(records);
    let ranked = causes.iter();
    ranked
        .map(|cause| (cause.position, cause.accesses))
        .collect()
}

fn counts(program: u64, dependencies: u64) -> OriginCounts {
    OriginCounts {
        program,
        dependencies,
    }
}

fn expected_cause(position: Option<Position>, accesses: OriginCounts) -> Cause {
    Cause {
        cause: UnprovenCause::UnknownObject,
        topic: Topic::Cause(UnprovenCause::UnknownObject),
        advice: Advice::Fix,
        position,
        is_in_package: accesses.dependencies > 0,
        origin: None,
        uses: Vec::new(),
        affected: Vec::new(),
        shared: 0,
        freed: accesses,
        freed_in_loops: OriginCounts::default(),
        function: None,
        layouts: Vec::new(),
        accesses,
        calls: OriginCounts::default(),
        operators: OriginCounts::default(),
        in_loops: OriginCounts::default(),
        cost: counts(
            accesses.program * COST_BY_NAME,
            accesses.dependencies * COST_BY_NAME,
        ),
        cost_in_loops: OriginCounts::default(),
    }
}

struct FullCause {
    accesses: [AccessRecord; 4],
    access_counts: [AccessCountRecord; 3],
}

impl FullCause {
    fn new() -> FullCause {
        let operation = |kind, layout| AccessRecord {
            kind,
            layout,
            function: DOUBLE,
            ..by_name(PROGRAM, LINE_2_COLUMN_14, UnprovenCause::UnknownCallee)
        };
        FullCause {
            accesses: [
                in_loop(operation(AccessKind::Read, ORDER)),
                operation(AccessKind::Store, ITEM),
                in_loop(operation(AccessKind::Call, ABSENT_WORD)),
                operation(AccessKind::Arithmetic, UNNAMED_LAYOUT),
            ],
            access_counts: [
                AccessCountRecord {
                    calls: [1, 0, 2],
                    ..module_counts(PROGRAM, [10, 0, 1, 5])
                },
                module_counts(DEPENDENCY, [4, 0, 0, 0]),
                module_counts(RUNTIME, [50; 4]),
            ],
        }
    }

    fn records(&self) -> ResultRecords<'_> {
        ResultRecords {
            accesses: &self.accesses,
            access_counts: &self.access_counts,
            ..ResultRecords::default()
        }
    }
}

fn accesses(records: &[AccessRecord]) -> ResultRecords<'_> {
    ResultRecords {
        accesses: records,
        ..ResultRecords::default()
    }
}

fn entries_of(collect: Collector, records: ResultRecords<'_>) -> Vec<ReportEntry> {
    let mut entries = Vec::new();
    ReportFixture::new(records).with_input(|input| collect(input, &mut entries));
    entries
}

fn text_entries(records: ResultRecords<'_>) -> Vec<ReportEntry> {
    let entries = entries_of(collect_text, records);
    assert!(entries.iter().all(|entry| entry.kind == ExplainSet::TEXT));
    entries
}

fn json_lines(records: ResultRecords<'_>) -> Vec<String> {
    let entries = entries_of(collect_json, records);
    assert!(entries.iter().all(|entry| entry.kind == ExplainSet::JSON));
    let lines = entries.iter();
    lines.map(|entry| text_of(entry).to_string()).collect()
}

fn text_of(entry: &ReportEntry) -> BString {
    BString::from(&entry.text[..])
}

fn notes_of(entry: &ReportEntry) -> Vec<(NoteLabel, String, Option<Position>)> {
    let notes = entry.notes.iter();
    notes
        .map(|it| {
            (
                it.label,
                BString::from(&it.text[..]).to_string(),
                it.position,
            )
        })
        .collect()
}

fn note_with(label: NoteLabel, entry: &ReportEntry) -> Option<String> {
    let mut notes = notes_of(entry).into_iter();
    notes.find(|note| note.0 == label).map(|note| note.1)
}

fn closing_of(entries: &[ReportEntry]) -> BString {
    let closing = entries.last().expect("a report has a last line");
    assert_eq!(closing.level, EntryLevel::Plain);
    text_of(closing)
}

fn fix_for(topic: Topic) -> &'static str {
    topic_wording(topic).fix
}

fn with_origins<'a>(
    records: &'a [AccessRecord],
    origins: &'a [TypeOriginRecord],
) -> ResultRecords<'a> {
    ResultRecords {
        type_origins: origins,
        ..accesses(records)
    }
}

#[test]
fn accesses_at_one_place_share_cause() {
    let read = unknown_object(PROGRAM, 100);
    let store = AccessRecord {
        kind: AccessKind::Store,
        ..read
    };
    let records = [read, store, unknown_object(DEPENDENCY, 100)];
    assert_eq!(
        counted(&records),
        [
            expected_cause(at(PROGRAM, 100), counts(2, 0)),
            expected_cause(at(DEPENDENCY, 100), counts(0, 1)),
        ]
    );
}

#[test]
fn only_slow_operations_have_a_cause() {
    for cost in AccessCost::ALL {
        let count_causes = |kind| {
            let record = AccessRecord {
                kind,
                cost,
                ..unknown_object(PROGRAM, 100)
            };
            collect(&[record]).len()
        };
        let found = [AccessKind::Read, AccessKind::Call].map(count_causes);
        let expected = [cost != AccessCost::Free, cost == AccessCost::ByName].map(usize::from);
        assert_eq!(found, expected, "{cost:?}");
    }
}

#[test]
fn every_kind_of_operation_counts_in_one_column() {
    for kind in AccessKind::ALL {
        let record = AccessRecord {
            kind,
            ..unknown_object(PROGRAM, 100)
        };
        let causes = collect(&[record]);
        let Some(class) = operation_class(kind) else {
            assert!(causes.is_empty(), "{kind:?}");
            continue;
        };
        let columns = [causes[0].accesses, causes[0].calls, causes[0].operators];
        let expected = match class {
            OperationClass::PropertyAccess => [1, 0, 0],
            OperationClass::Call => [0, 1, 0],
            OperationClass::Operator => [0, 0, 1],
        };
        assert_eq!(columns.map(OriginCounts::total), expected, "{kind:?}");
    }
}

#[test]
fn copies_count_once_and_an_access_without_location_counts_as_program() {
    let record = unknown_object(PROGRAM, 100);
    let copied = AccessRecord {
        copies: 5,
        ..record
    };
    let unlocated = AccessRecord {
        location: NO_LOCATION,
        ..record
    };
    for (record, position) in [(copied, at(PROGRAM, 100)), (unlocated, None)] {
        let expected = expected_cause(position, counts(1, 0));
        assert_eq!(counted(&[record]), [expected]);
    }
}

#[test]
fn operations_in_runtime_modules_are_not_counted() {
    let records = [
        unknown_object(RUNTIME, 0),
        unknown_object(RUNTIME, 4),
        unknown_object(PROGRAM, LINE_1_COLUMN_5),
    ];
    let expected = expected_cause(at(PROGRAM, LINE_1_COLUMN_5), counts(1, 0));
    assert_eq!(counted(&records), [expected]);
    assert!(collect(&records[..2]).is_empty());
}

#[test]
fn cost_sums_every_operation_and_separately_those_in_loops() {
    let (tested, cause) = (KnowledgeLevel::Expected, UnprovenCause::UnknownObject);
    let deep_in_loops = AccessRecord {
        loop_depth: 9,
        ..unknown_object(PROGRAM, 100)
    };
    let records = [
        unknown_object(PROGRAM, 100),
        deep_in_loops,
        in_loop(access(PROGRAM, 100, tested, cause)),
    ];
    let expected = Cause {
        in_loops: counts(2, 0),
        freed_in_loops: counts(2, 0),
        cost: counts(2 * COST_BY_NAME + COST_TESTED, 0),
        cost_in_loops: counts(COST_BY_NAME + COST_TESTED, 0),
        ..expected_cause(at(PROGRAM, 100), counts(3, 0))
    };
    assert_eq!(counted(&records), [expected]);
}

#[test]
fn cause_in_a_loop_outranks_a_larger_one_outside_loops() {
    let mut records = unknown_objects(PROGRAM, 1200, 100);
    records.extend(unknown_objects(PROGRAM, 5, 200).into_iter().map(in_loop));
    assert_eq!(
        ranked(&records),
        [
            (at(PROGRAM, 200), counts(5, 0)),
            (at(PROGRAM, 100), counts(1200, 0)),
        ]
    );
}

#[test]
fn rank_prefers_the_program() {
    let records = [
        unknown_objects(PROGRAM, 1, 300),
        unknown_objects(DEPENDENCY, 5, 100),
        unknown_objects(PROGRAM, 2, 400),
        unknown_objects(DEPENDENCY, 6, 200),
        vec![in_loop(unknown_object(DEPENDENCY, 500))],
    ]
    .concat();
    assert_eq!(
        ranked(&records),
        [
            (at(PROGRAM, 400), counts(2, 0)),
            (at(PROGRAM, 300), counts(1, 0)),
            (at(DEPENDENCY, 500), counts(0, 1)),
            (at(DEPENDENCY, 200), counts(0, 6)),
            (at(DEPENDENCY, 100), counts(0, 5)),
        ]
    );
}

#[test]
fn ties_are_broken_by_position_then_cause() {
    type Rank = (Option<Position>, UnprovenCause);
    let other_cause = AccessRecord {
        cause: UnprovenCause::Untracked,
        ..checked(PROGRAM, 10)
    };
    let mut records = [other_cause, checked(PROGRAM, 10), checked(PROGRAM, 5)];
    let rank = |records: &[AccessRecord]| -> Vec<Rank> {
        let causes = collect(records);
        let ranks = causes.iter();
        ranks.map(|it| (it.position, it.cause)).collect()
    };
    let ranked = rank(&records);
    let mut ascending = ranked.clone();
    ascending.sort_unstable();
    assert_eq!(ranked.len(), records.len());
    assert_eq!(ranked, ascending);
    records.reverse();
    assert_eq!(rank(&records), ranked);
}

#[test]
fn what_the_program_cannot_fix_ranks_last() {
    let records = [
        in_loop(by_name(PROGRAM, 100, UnprovenCause::Unknown)),
        unknown_object(PROGRAM, 200),
    ];
    let found: Vec<(UnprovenCause, Option<Position>)> = collect(&records)
        .iter()
        .map(|it| (it.cause, it.position))
        .collect();
    assert_eq!(
        found,
        [
            (UnprovenCause::UnknownObject, at(PROGRAM, 200)),
            (UnprovenCause::Unknown, at(PROGRAM, 100)),
        ]
    );
}

fn array_argument(location: SourceLocation, entry: SourceLocation) -> TypeOriginRecord {
    TypeOriginRecord {
        reason: TypeOriginReason::ArrayArgument,
        location,
        entry,
        name: TextRange {
            offset: 0,
            length: 0,
        },
        builtin: ABSENT_WORD,
    }
}

fn origin_at(reason: TypeOriginReason, location: SourceLocation) -> TypeOriginRecord {
    TypeOriginRecord {
        reason,
        ..array_argument(location, NO_LOCATION)
    }
}

fn result_of(builtin: BuiltinId, location: SourceLocation) -> TypeOriginRecord {
    TypeOriginRecord {
        builtin: builtin.to_wire(),
        ..origin_at(TypeOriginReason::BuiltinResult, location)
    }
}

fn with_origin(record: AccessRecord, origin: u32) -> AccessRecord {
    AccessRecord { origin, ..record }
}

#[test]
fn operations_with_one_origin_share_its_cause() {
    let origins = [array_argument(
        location(PROGRAM, LINE_1_COLUMN_5),
        location(PROGRAM, LINE_2_COLUMN_14),
    )];
    let read = in_loop(with_origin(unknown_object(PROGRAM, 100), 0));
    let operator = AccessRecord {
        kind: AccessKind::Arithmetic,
        ..with_origin(by_name(PROGRAM, 100, UnprovenCause::Untracked), 0)
    };
    let shared = AccessRecord {
        has_other_origins: 1,
        ..with_origin(unknown_object(PROGRAM, 200), 0)
    };
    let causes = collect_with(&[operator, read, shared], &origins);
    assert_eq!(causes.len(), 1);
    let cause = &causes[0];
    assert_eq!(cause.cause, UnprovenCause::UnknownObject);
    assert_eq!(cause.position, at(PROGRAM, LINE_1_COLUMN_5));
    assert_eq!(
        cause.uses,
        [at(PROGRAM, 100), at(PROGRAM, 200)].map(Option::unwrap)
    );
    assert_eq!((cause.accesses.program, cause.operators.program), (2, 1));
    assert_eq!((cause.in_loops.program, cause.shared), (1, 1));
    assert_eq!((cause.freed.program, cause.freed_in_loops.program), (2, 1));
}

#[test]
fn origin_without_position_keeps_cause_at_operation() {
    let nowhere = array_argument(NO_LOCATION, NO_LOCATION);
    let in_runtime = array_argument(location(RUNTIME, 0), NO_LOCATION);
    let untracked = TypeOriginRecord {
        reason: TypeOriginReason::Untracked,
        ..array_argument(location(PROGRAM, 0), NO_LOCATION)
    };
    for origin in [nowhere, in_runtime, untracked] {
        let records = [with_origin(unknown_object(PROGRAM, 100), 0)];
        let causes = collect_with(&records, &[origin]);
        let found: Vec<_> = causes
            .iter()
            .map(|it| (it.position, &it.uses[..]))
            .collect();
        assert_eq!(found, [(at(PROGRAM, 100), &[][..])], "{:?}", origin.reason);
    }
}

#[test]
fn origin_with_most_operations_comes_first() {
    let origins = [
        array_argument(location(PROGRAM, 10), NO_LOCATION),
        array_argument(location(PROGRAM, 20), NO_LOCATION),
    ];
    let tested = |offset| {
        in_loop(access(
            PROGRAM,
            offset,
            KnowledgeLevel::Expected,
            UnprovenCause::UnknownObject,
        ))
    };
    let mut records = vec![in_loop(with_origin(unknown_object(PROGRAM, 100), 0))];
    records.extend((200..203).map(|offset| with_origin(tested(offset), 1)));
    let causes = collect_with(&records, &origins);
    let found: Vec<_> = causes
        .iter()
        .map(|it| (it.position, it.in_loops.program))
        .collect();
    assert_eq!(found, [(at(PROGRAM, 20), 3), (at(PROGRAM, 10), 1)]);
}

#[test]
fn operations_with_other_causes_rank_below_others_in_loops_and_above_the_rest() {
    let origins = [10, 20, 30].map(|at| array_argument(location(PROGRAM, at), NO_LOCATION));
    let shared = |offset| AccessRecord {
        has_other_origins: 1,
        ..in_loop(with_origin(unknown_object(PROGRAM, offset), 0))
    };
    let mut records: Vec<AccessRecord> = (100..110).map(shared).collect();
    records.push(with_origin(unknown_object(PROGRAM, 200), 1));
    records.push(in_loop(with_origin(unknown_object(PROGRAM, 300), 2)));
    let causes = collect_with(&records, &origins);
    let found: Vec<_> = causes.iter().map(|it| it.position).collect();
    assert_eq!(found, [at(PROGRAM, 30), at(PROGRAM, 10), at(PROGRAM, 20)]);
}

#[test]
fn entries_without_fix_come_last() {
    let element = TypeOriginRecord {
        reason: TypeOriginReason::CheckedElement,
        ..array_argument(NO_LOCATION, NO_LOCATION)
    };
    let origins = [array_argument(location(PROGRAM, 10), NO_LOCATION), element];
    let records = [
        in_loop(with_origin(unknown_object(PROGRAM, 100), 1)),
        with_origin(unknown_object(PROGRAM, 200), 0),
    ];
    let causes = collect_with(&records, &origins);
    let found: Vec<_> = causes.iter().map(|it| it.position).collect();
    assert_eq!(found, [at(PROGRAM, 10), at(PROGRAM, 100)]);
}

#[test]
fn advice_follows_from_how_often_it_runs_and_who_can_change_it() {
    use Advice::{
        CostsLittle, Fix, FixIfCalledOften, FixIfReadAgain, LeaveToPackage, LeaveToRuntime,
        Optional, ReportBug, RunsOnce,
    };
    let origins = [
        TypeOriginReason::ComputedName,
        TypeOriginReason::CheckedElement,
        TypeOriginReason::BuiltinResult,
    ]
    .map(|reason| origin_at(reason, NO_LOCATION));
    let advice = |record| collect_with(&[record], &origins)[0].advice;
    let read = |module, origin| with_origin(unknown_object(module, 0), origin);
    let expected = [
        (read(PROGRAM, 0), [RunsOnce, FixIfCalledOften, Fix]),
        (read(PROGRAM, 1), [RunsOnce, CostsLittle, Optional]),
        (read(PROGRAM, 2), [RunsOnce, FixIfReadAgain, FixIfReadAgain]),
        (
            with_origin(checked(PROGRAM, 0), 2),
            [RunsOnce, FixIfCalledOften, Fix],
        ),
        (
            read(DEPENDENCY, 0),
            [RunsOnce, LeaveToPackage, LeaveToPackage],
        ),
        (read(DEPENDENCY, 1), [RunsOnce, CostsLittle, LeaveToPackage]),
        (
            by_name(PROGRAM, 0, UnprovenCause::Unknown),
            [ReportBug, ReportBug, ReportBug],
        ),
        (
            by_name(PROGRAM, 0, UnprovenCause::UnknownCallee),
            [RunsOnce, LeaveToRuntime, LeaveToRuntime],
        ),
    ];
    for (record, advices) in expected {
        let records = [at_top_level(record), record, in_loop(at_top_level(record))];
        assert_eq!(records.map(advice), advices, "{record:?}");
    }
}

#[test]
fn a_class_of_bun_is_left_to_bun() {
    let origin = |name| TypeOriginRecord {
        name,
        ..origin_at(TypeOriginReason::ExposedObject, location(PROGRAM, 0))
    };
    let fix_of = |offset, length| {
        let origins = [origin(TextRange { offset, length })];
        let records = [in_loop(with_origin(checked(PROGRAM, LINE_2_COLUMN_14), 0))];
        let mut json = json_lines(ResultRecords {
            text: b"ResponseItem",
            ..with_origins(&records, &origins)
        });
        let shown = text_entries(ResultRecords {
            text: b"ResponseItem",
            ..with_origins(&records, &origins)
        });
        (json.remove(1), shown.len())
    };
    let of_bun = r#""fix":"Nothing to fix. The class belongs to Bun""#;
    let (json, shown) = fix_of(0, 8);
    assert!(json.contains(of_bun), "{json}");
    assert_eq!(shown, 1);
    let (json, shown) = fix_of(8, 4);
    let fix = fix_for(Topic::Origin(TypeOriginReason::ExposedObject));
    assert!(json.contains(&format!(r#""fix":"{fix}""#)), "{json}");
    assert_eq!(shown, 3);
}

#[test]
fn value_that_crosses_into_or_out_of_a_package_is_fixed_in_the_program() {
    let origins = [DEPENDENCY, PROGRAM].map(|module| location(module, 0));
    let origins = origins.map(|location| result_of(BuiltinId::JSONParse, location));
    let read = |module, origin| with_origin(checked(module, LINE_2_COLUMN_14), origin);
    let fix = fix_for(Topic::Origin(TypeOriginReason::BuiltinResult));
    let at_boundary =
        ". This line is in the package 'b', so do that where your code gets the value";
    let cases = [
        (
            vec![in_loop(read(PROGRAM, 0))],
            EntryLevel::Warning,
            format!("{fix}{at_boundary}"),
        ),
        (
            vec![read(PROGRAM, 0), in_loop(read(DEPENDENCY, 0))],
            EntryLevel::Note,
            format!("{ONLY_IF_HOT}{fix}{at_boundary}"),
        ),
        (
            vec![in_loop(read(DEPENDENCY, 0))],
            EntryLevel::Note,
            format!("Only the author of 'b' can change this. {fix}"),
        ),
        (
            vec![in_loop(read(DEPENDENCY, 1))],
            EntryLevel::Warning,
            fix.to_owned(),
        ),
    ];
    for (records, level, fix) in cases {
        let entries = text_entries(with_origins(&records, &origins));
        let found = (entries[1].level, note_with(NoteLabel::Fix, &entries[1]));
        assert_eq!(found, (level, Some(fix)));
    }
}

#[test]
fn text_matches_the_example_in_the_documentation() {
    let origins = [result_of(
        BuiltinId::JSONParse,
        location(PROGRAM, LINE_1_COLUMN_5),
    )];
    let (tested, cause) = (KnowledgeLevel::Expected, UnprovenCause::UnknownObject);
    let read = access(PROGRAM, LINE_2_COLUMN_14, tested, cause);
    let records = [in_loop(with_origin(read, 0))];
    let access_counts = [module_counts(PROGRAM, [0, 1, 0, 1])];
    let entries = text_entries(ResultRecords {
        access_counts: &access_counts,
        ..with_origins(&records, &origins)
    });

    let [heading, entry, _] = &entries[..] else {
        panic!("{entries:?}");
    };
    assert_eq!(
        (heading.level, text_of(heading)),
        (EntryLevel::Plain, HEADING.into())
    );
    assert_eq!(entry.level, EntryLevel::Warning);
    assert_eq!(entry.position, at(PROGRAM, LINE_1_COLUMN_5));
    assert_eq!(
        text_of(entry),
        "The compiler can't tell what JSON.parse() returns"
    );
    assert_eq!(
        notes_of(entry),
        [
            (
                NoteLabel::Slow,
                "This read needs an extra check on every iteration of a loop".to_owned(),
                at(PROGRAM, LINE_2_COLUMN_14),
            ),
            (
                NoteLabel::Fix,
                fix_for(Topic::Origin(TypeOriginReason::BuiltinResult)).to_owned(),
                None,
            ),
            (
                NoteLabel::Docs,
                "https://bun.com/docs/compiler/explain#builtin-result".to_owned(),
                None,
            ),
        ]
    );
    assert_eq!(
        closing_of(&entries),
        format!("50% of property accesses in your code run at full speed (1 of 2).\n{ONE_WARNING}")
    );
}

#[test]
fn entry_with_every_note_orders_them() {
    let origins = [array_argument(
        location(PROGRAM, LINE_1_COLUMN_5),
        location(PROGRAM, LINE_2_COLUMN_1),
    )];
    let shared = |offset| AccessRecord {
        has_other_origins: 1,
        ..with_origin(unknown_object(PROGRAM, offset), 0)
    };
    let records = [in_loop(shared(LINE_2_COLUMN_14)), shared(LINE_3_COLUMN_1)];
    let entries = text_entries(with_origins(&records, &origins));
    let note = |label, text: &str, position| (label, text.to_owned(), position);
    assert_eq!(
        notes_of(&entries[1]),
        [
            note(
                NoteLabel::Note,
                "It's passed to new Array() here",
                at(PROGRAM, LINE_2_COLUMN_1),
            ),
            note(
                NoteLabel::Slow,
                "This read does a slow lookup on every iteration of a loop",
                at(PROGRAM, LINE_2_COLUMN_14),
            ),
            note(NoteLabel::Also, "Slows down src/a.ts:3:1", None),
            note(
                NoteLabel::Fix,
                "Convert it, like new Array(Number(length))",
                None,
            ),
            note(
                NoteLabel::Note,
                "Other values of unknown type get there too, so it may take more than this fix",
                None,
            ),
            note(
                NoteLabel::Docs,
                "https://bun.com/docs/compiler/explain#array-argument",
                None,
            ),
        ]
    );
}

#[test]
fn entry_at_the_operation_shows_its_place_once() {
    let record = in_loop(unknown_object(PROGRAM, LINE_2_COLUMN_14));
    let entries = text_entries(accesses(&[record]));
    let entry = &entries[1];
    assert_eq!(entry.position, at(PROGRAM, LINE_2_COLUMN_14));
    assert_eq!(
        text_of(entry),
        "The compiler can't tell what kind of object this is"
    );
    let notes = notes_of(entry);
    let labels: Vec<_> = notes.iter().map(|note| (note.0, note.2)).collect();
    assert_eq!(
        labels,
        [NoteLabel::Slow, NoteLabel::Fix, NoteLabel::Docs].map(|label| (label, None))
    );
}

#[test]
fn operation_outside_loops_names_its_function() {
    let slowdown = |function| {
        let record = AccessRecord {
            function,
            ..unknown_object(PROGRAM, 0)
        };
        let entries = text_entries(accesses(&[record]));
        assert_eq!(entries[1].level, EntryLevel::Note);
        assert_eq!(closing_of(&entries), NO_WARNING);
        note_with(NoteLabel::Slow, &entries[1]).expect("a slow operation")
    };
    let work = "This read does a slow lookup";
    assert_eq!(
        slowdown(DOUBLE),
        format!("{work} on every call of double()")
    );
    assert_eq!(
        slowdown(ABSENT_WORD),
        format!("{work} every time this code runs")
    );
}

#[test]
fn worst_operation_runs_most_often_is_freed_by_the_fix_and_costs_most() {
    let origins = [array_argument(location(PROGRAM, 0), NO_LOCATION)];
    let (tested, cause) = (KnowledgeLevel::Expected, UnprovenCause::UnknownObject);
    let lookup = |module, offset| with_origin(unknown_object(module, offset), 0);
    let shared = AccessRecord {
        has_other_origins: 1,
        ..in_loop(lookup(PROGRAM, 60))
    };
    let worst_first = [
        in_loop(lookup(PROGRAM, 20)),
        in_loop(lookup(PROGRAM, 10)),
        in_loop(with_origin(access(PROGRAM, 50, tested, cause), 0)),
        shared,
        in_loop(lookup(DEPENDENCY, 0)),
        lookup(PROGRAM, 70),
        at_top_level(lookup(PROGRAM, 80)),
    ];
    let mut records = worst_first;
    records.rotate_left(3);
    let causes = collect_with(&records, &origins);
    let found: Vec<AccessRecord> = causes[0].affected.iter().map(|it| it.record).collect();
    assert_eq!(found, worst_first);
}

#[test]
fn other_slow_lines_leave_out_what_is_shown_and_what_runs_once() {
    let origins = [array_argument(location(PROGRAM, 0), NO_LOCATION)];
    let read = |module, offset| with_origin(unknown_object(module, offset), 0);
    let also = |records: &[AccessRecord]| {
        let entries = text_entries(with_origins(records, &origins));
        note_with(NoteLabel::Also, &entries[1])
    };
    let worst = in_loop(read(PROGRAM, LINE_2_COLUMN_14));
    let on_its_line = in_loop(read(PROGRAM, LINE_2_COLUMN_1));
    let once = at_top_level(read(PROGRAM, LINE_3_COLUMN_1));
    assert_eq!(also(&[worst, on_its_line, once]), None);
    let others = [
        worst,
        read(PROGRAM, LINE_1_COLUMN_5),
        read(PROGRAM, LINE_1_COLUMN_5 + 1),
        in_loop(read(DEPENDENCY, 0)),
    ];
    // The entry stands at line 1, so the two reads there are not named again.
    assert_eq!(
        also(&others).as_deref(),
        Some("Slows down node_modules/b/b.js:1:1")
    );
}

#[test]
fn named_lines_are_capped() {
    let lines = [at(PROGRAM, 0).expect("a position"); 5];
    let list = |count: usize| {
        ReportFixture::new(ResultRecords::default()).with_input(|input| {
            let mut out = Vec::new();
            let mut positions = Positions::new(input, PathStyle::Posix);
            write_other_slow_lines(&mut out, &lines[..count], &mut positions);
            BString::from(out)
        })
    };
    let three = "Slows down src/a.ts:1:1, src/a.ts:1:1, src/a.ts:1:1";
    assert_eq!(list(3), three);
    assert_eq!(list(4), format!("{three} and 1 more line"));
    assert_eq!(list(5), format!("{three} and 2 more lines"));
}

#[test]
fn many_shapes_are_one_cause() {
    let origins = [origin_at(TypeOriginReason::ManyShapes, NO_LOCATION)];
    let record = AccessRecord {
        has_other_origins: 1,
        ..in_loop(with_origin(unknown_object(PROGRAM, 0), 0))
    };
    let entries = text_entries(with_origins(&[record], &origins));
    assert_eq!(note_with(NoteLabel::Note, &entries[1]), None);
}

#[test]
fn reasons_that_cover_several_cases_are_told_apart() {
    let here = location(PROGRAM, LINE_1_COLUMN_5);
    let read_of = |offset, length| TypeOriginRecord {
        name: TextRange { offset, length },
        ..origin_at(TypeOriginReason::PropertyRead, here)
    };
    let among_objects = TypeOriginRecord {
        entry: location(PROGRAM, LINE_2_COLUMN_1),
        ..result_of(BuiltinId::JSONParse, here)
    };
    let cases = [
        (
            read_of(0, 9),
            "The compiler can't tell which fields this inherits",
            "inheritance",
        ),
        (
            read_of(9, 3),
            "The compiler can't tell what 'env' holds",
            "property-read",
        ),
        (
            result_of(BuiltinId::Map, here),
            "A built-in value, like an array or a Map, isn't laid out like your own objects",
            "other-builtin",
        ),
        (
            result_of(BuiltinId::StringPrototypeSymbolIterator, here),
            "The compiler can't tell what kind of value this is",
            "builtin-result",
        ),
        (
            among_objects,
            "Objects get mixed with values that aren't objects",
            "other-value",
        ),
    ];
    let records = [in_loop(with_origin(
        unknown_object(PROGRAM, LINE_2_COLUMN_14),
        0,
    ))];
    for (origin, message, section) in cases {
        let entries = text_entries(ResultRecords {
            text: b"__proto__env",
            ..with_origins(&records, &[origin])
        });
        assert_eq!(text_of(&entries[1]), message);
        assert_eq!(
            note_with(NoteLabel::Docs, &entries[1]),
            Some(format!("https://bun.com/docs/compiler/explain#{section}"))
        );
    }
}

#[test]
fn line_has_one_entry_in_the_text_and_all_in_json() {
    let records = [
        in_loop(checked(PROGRAM, LINE_2_COLUMN_1)),
        in_loop(checked(PROGRAM, LINE_2_COLUMN_14)),
        at_top_level(unknown_object(PROGRAM, LINE_1_COLUMN_5)),
    ];
    let entries = text_entries(accesses(&records));
    assert_eq!(entries.len(), 3);
    assert_eq!(entries[1].position, at(PROGRAM, LINE_2_COLUMN_1));
    let hidden = "Not shown: 1 place that needs no fix. --explain=json lists everything.";
    assert_eq!(closing_of(&entries), format!("{hidden}\n{ONE_WARNING}"));
    assert_eq!(json_lines(accesses(&records)).len(), 1 + records.len());
}

/// Where a line loses track of two values, one fix is not enough.
#[test]
fn second_warning_on_a_line_is_shown_where_it_says_more() {
    let origins = [
        origin_at(TypeOriginReason::ComputedName, location(PROGRAM, 0)),
        origin_at(TypeOriginReason::ChangedShape, location(PROGRAM, 1)),
        origin_at(TypeOriginReason::ComputedName, location(PROGRAM, 2)),
    ];
    let read = |origin| in_loop(with_origin(checked(PROGRAM, LINE_2_COLUMN_14), origin));
    let topics = |records: &[AccessRecord]| -> Vec<String> {
        let entries = text_entries(with_origins(records, &origins));
        let shown = entries[1..entries.len() - 1].iter();
        shown.map(|entry| text_of(entry).to_string()).collect()
    };
    let changed_shape = "This can add, delete or redefine properties";
    let computed_name = "The name of this property is only known at run time";
    let both = [computed_name, changed_shape].map(str::to_owned);
    assert_eq!(topics(&[read(0), read(1)]), both);
    assert_eq!(topics(&[read(0), read(2)]), both[..1]);
}

/// Every offset of these modules is on a line of its own.
fn text_over_empty_lines(paths: &[&str], records: &[AccessRecord]) -> Vec<ReportEntry> {
    let source = |path: &&str| {
        let origin = match path.starts_with("node_modules") {
            true => ModuleOrigin::Dependency,
            false => ModuleOrigin::Program,
        };
        Some(ModuleSource::new(path.as_bytes(), &[b'\n'; 64]).with_origin(origin))
    };
    let texts = SourceTexts::new(paths.iter().map(source).collect());
    let mut entries = Vec::new();
    ReportFixture::new(accesses(records)).with_input(|input| {
        let texts = &texts;
        collect_text(&ReportInput { texts, ..*input }, &mut entries);
    });
    entries
}

#[test]
fn twenty_causes_are_shown() {
    let report = |count: u32| {
        let records = (0..count).map(|offset| in_loop(checked(PROGRAM, offset)));
        text_over_empty_lines(&["a.ts"], &records.collect::<Vec<_>>())
    };
    // The closing line counts the warnings that the report shows.
    let next_step =
        "20 warnings: they slow down loops. Start with a.ts:1:1, then run this again.".to_owned();
    let twenty = report(20);
    assert_eq!(twenty.len(), 22);
    assert_eq!(closing_of(&twenty), next_step);
    for (count, hidden) in [(21, "1 more place"), (22, "2 more places")] {
        let more = report(count);
        assert_eq!(more.len(), 22);
        assert_eq!(
            closing_of(&more),
            format!(
                "Not shown: {hidden} like these. --explain=json lists everything.\n{next_step}"
            )
        );
    }
}

#[test]
fn five_causes_in_packages_are_shown_and_the_others_counted() {
    let paths = [
        "a.ts",
        "node_modules/a/index.js",
        "node_modules/@scope/b/index.js",
        "node_modules/c/index.js",
        "node_modules/d/index.js",
        "node_modules/e/index.js",
    ];
    let lines_in = |module, count| (0..count).map(move |offset| unknown_object(module, offset));
    let hidden = |counts: [u32; 5]| {
        let records = (1..).zip(counts);
        let records = records.flat_map(|(module, count)| lines_in(module, count));
        let entries = text_over_empty_lines(&paths, &records.collect::<Vec<_>>());
        assert_eq!(entries.len(), 2 + MAX_SHOWN_IN_PACKAGES);
        closing_of(&entries)
    };
    let closing = |listed: &str| {
        format!("Not shown: {listed}. --explain=json lists everything.\n{NO_WARNING}")
    };
    assert_eq!(hidden([5, 0, 0, 0, 0]), NO_WARNING);
    assert_eq!(
        hidden([5, 1, 0, 0, 0]),
        closing("1 place in a package (@scope/b 1)")
    );
    assert_eq!(
        hidden([5, 1, 3, 2, 1]),
        closing("7 places in packages (c 3, d 2, @scope/b 1 and 1 more)")
    );
}

#[test]
fn what_needs_no_fix_is_only_counted() {
    let once = at_top_level(unknown_object(PROGRAM, LINE_1_COLUMN_5));
    let hidden = "Not shown: 1 place that needs no fix. --explain=json lists everything.";
    let alone = text_entries(accesses(&[once]));
    assert_eq!(alone.len(), 1);
    assert_eq!(
        closing_of(&alone),
        format!(
            "{hidden}\nNothing to fix. The slower code runs once, costs little or belongs to Bun."
        )
    );
    let records = [once, in_loop(checked(PROGRAM, LINE_2_COLUMN_14))];
    let beside_warning = text_entries(accesses(&records));
    assert_eq!(beside_warning.len(), 3);
    assert_eq!(
        closing_of(&beside_warning),
        format!("{hidden}\n{ONE_WARNING}")
    );
}

#[test]
fn json_says_when_there_is_nothing_to_fix() {
    let origins = [origin_at(TypeOriginReason::BuiltinProperty, NO_LOCATION)];
    let read = with_origin(unknown_object(PROGRAM, 0), 0);
    let cases = [
        (
            at_top_level(read),
            r#""level":"note","runs":"once""#,
            "Nothing to fix. This runs once",
        ),
        (
            read,
            r#""level":"note","runs":"per-call""#,
            "Nothing to fix. It costs little outside a loop",
        ),
    ];
    for (record, members, fix) in cases {
        let json = json_lines(with_origins(&[record], &origins));
        assert!(json[1].contains(members), "{}", json[1]);
        assert!(
            json[1].contains(&format!(r#""fix":"{fix}""#)),
            "{}",
            json[1]
        );
    }
}

#[test]
fn no_cause_sentences() {
    let last_line = |costs_in_dependency| {
        let access_counts = [
            module_counts(PROGRAM, [0, 0, 0, 7]),
            module_counts(DEPENDENCY, costs_in_dependency),
        ];
        let records = ResultRecords {
            access_counts: &access_counts,
            ..ResultRecords::default()
        };
        let entries = entries_of(collect_text, records);
        assert_eq!(entries.len(), 1);
        let closing = closing_of(&entries).to_string();
        closing.lines().last().expect("a line").to_owned()
    };
    assert_eq!(
        last_line([0, 0, 0, 2]),
        "Nothing to fix. The compiler found no slow code."
    );
    assert!(last_line([0, 1, 0, 0]).starts_with("The compiler recorded no reason"));
}

#[test]
fn json_has_numbers_then_every_member_of_a_cause() {
    let json = json_lines(FullCause::new().records());
    assert_eq!(json.len(), 2);
    assert_eq!(
        json[0],
        concat!(
            r#"{"accesses":{"byName":10,"tested":1,"free":5,"#,
            r#""testedSlotOnly":1,"provenWithoutAnyTest":5},"#,
            r#""dependencyAccesses":{"byName":4,"tested":0,"free":0,"#,
            r#""testedSlotOnly":0,"provenWithoutAnyTest":0},"#,
            r#""calls":{"unknown":1,"guarded":0,"proven":2},"causes":1}"#,
        )
    );

    let wording = topic_wording(Topic::Cause(UnprovenCause::UnknownCallee));
    let members = [
        r#""rank":1,"level":"note","runs":"in-loop""#,
        r#""reason":"unknown-callee","file":"src/a.ts","line":2,"column":14"#,
        r#""inDependency":false,"source":"let second = first.size;""#,
        &format!(r#""message":"{}","fix":"{}""#, wording.unnamed, wording.fix),
        r#""url":"https://bun.com/docs/compiler/explain#unknown-callee","why":"","uses":[]"#,
        r#""accesses":2,"dependencyAccesses":0,"calls":1,"operators":1,"inLoops":2"#,
        r#""withOtherCauses":0"#,
        r#""function":"double","types":["Item","Order"]"#,
    ]
    .join(",");
    assert_eq!(json[1], format!("{{{members}}}"));
}

#[test]
fn json_lists_causes_by_rank() {
    let records = [
        unknown_object(PROGRAM, LINE_1_COLUMN_5),
        in_loop(checked(PROGRAM, LINE_2_COLUMN_14)),
        unknown_object(DEPENDENCY, 0),
    ];
    let json = json_lines(accesses(&records));
    let expected = [
        (
            r#""level":"warn","runs":"in-loop""#,
            r#""file":"src/a.ts","line":2,"column":14,"inDependency":false,"#,
        ),
        (
            r#""level":"note","runs":"per-call""#,
            r#""file":"src/a.ts","line":1,"column":5,"inDependency":false,"#,
        ),
        (
            r#""level":"note","runs":"per-call""#,
            r#""file":"node_modules/b/b.js","line":1,"column":1,"inDependency":true,"#,
        ),
    ];
    assert_eq!(json.len(), 1 + expected.len());
    assert!(json[0].ends_with(r#","causes":3}"#), "{}", json[0]);
    for (index, (level, place)) in expected.into_iter().enumerate() {
        let rank = index + 1;
        let start = format!(r#"{{"rank":{rank},{level},"reason":"unknown-object",{place}"#);
        assert!(json[rank].starts_with(&start), "{}", json[rank]);
    }
}
