use bstr::BString;
use bun_core::strings;

use super::*;
use crate::builtins::BuiltinId;
use crate::engine::testing::ResultRecords;
use crate::engine::{AccessCountRecord, SourceLocation, TextRange};
use crate::ir::generated::{KnowledgeLevel, LimitId, TypeSiteKind, UserDiagnosticKind};
use crate::ir::ids::ABSENT_WORD;
use crate::report::testing::{
    BODY_OF_PROGRAM, DEPENDENCY, LINE_1_COLUMN_5, LINE_2_COLUMN_14, PROGRAM, RUNTIME,
    ReportFixture, text_and_places, unlinked_outlines_of,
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

fn checked(module: u32, offset: u32) -> AccessRecord {
    let (tested, cause) = (KnowledgeLevel::Expected, UnprovenCause::UnknownObject);
    access(module, offset, tested, cause)
}

const ORIGIN_OF_WARNINGS: [TypeOriginRecord; 1] =
    [origin_at(TypeOriginReason::ChangedShape, NO_LOCATION)];

fn warned_of(module: u32, offset: u32) -> AccessRecord {
    let record = AccessRecord {
        kind: AccessKind::Arithmetic,
        ..unknown_object(module, offset)
    };
    in_loop(with_origin(record, 0))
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

fn ranked_causes(
    records: &[AccessRecord],
    origins: &[TypeOriginRecord],
    names: Names<'_>,
) -> Vec<Cause> {
    let causes = collect_causes(records, origins, &[], names, &run_serially);
    let ranked = rank(causes.iter().flatten(), names);
    ranked.into_iter().cloned().collect()
}

fn collect_with(records: &[AccessRecord], origins: &[TypeOriginRecord]) -> Vec<Cause> {
    ReportFixture::new(ResultRecords::default())
        .with_input(|input| ranked_causes(records, origins, Names::new(input)))
}

/// The one layout of the program has the fields `price` and `size`.
struct Marked {
    texts: SourceTexts,
    places: Vec<u32>,
}

impl Marked {
    fn new(marked: &str) -> Marked {
        let (text, places) = text_and_places(marked);
        let source = ModuleSource::new(b"a.ts", text.as_bytes());
        let mut texts = SourceTexts::new(vec![Some(source)]);
        texts.set_outlines(unlinked_outlines_of(&[text.as_bytes()], &[]), &run_serially);
        let fields: [&[u8]; 2] = [b"price", b"size"];
        let module = Some(ModuleId::from_word(PROGRAM));
        texts.add_layout(b"Item", module, fields.into_iter());
        Marked { texts, places }
    }

    /// `text` is what the names of the origins lie in.
    fn with_names<T>(&self, text: &[u8], then: impl FnOnce(Names<'_>) -> T) -> T {
        let fixture = ReportFixture::new(ResultRecords {
            text,
            ..ResultRecords::default()
        });
        fixture.with_input(|input| {
            let texts = &self.texts;
            then(Names::new(&ReportInput { texts, ..*input }))
        })
    }

    fn causes(
        &self,
        names: &[u8],
        records: &[AccessRecord],
        origins: &[TypeOriginRecord],
    ) -> Vec<Cause> {
        self.with_names(names, |names| ranked_causes(records, origins, names))
    }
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
            accesses_that_add_up: OriginCounts::default(),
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
        exposure: Exposure::Unknown,
        similar_places: Vec::new(),
        uses: Vec::new(),
        affected: Vec::new(),
        accesses_that_add_up: OriginCounts::default(),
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
        type_origins: &ORIGIN_OF_WARNINGS,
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

fn speed_line(percentage: &str, counts: &str) -> String {
    format!(
        "{percentage} of property accesses in your code run at full speed ({counts}), not counting those that need no fix."
    )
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

const fn array_argument(location: SourceLocation, entry: SourceLocation) -> TypeOriginRecord {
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

const fn origin_at(reason: TypeOriginReason, location: SourceLocation) -> TypeOriginRecord {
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

fn named(origin: TypeOriginRecord, name: &[u8]) -> TypeOriginRecord {
    let length = name.len() as u32;
    TypeOriginRecord {
        name: TextRange { offset: 0, length },
        ..origin
    }
}

fn with_origin(record: AccessRecord, origin: u32) -> AccessRecord {
    AccessRecord { origin, ..record }
}

fn of_kind(kind: AccessKind, offset: u32) -> AccessRecord {
    AccessRecord {
        kind,
        ..unknown_object(PROGRAM, offset)
    }
}

/// A check whose failing side is a lookup.
fn falls_back(offset: u32) -> AccessRecord {
    AccessRecord {
        level: KnowledgeLevel::Unknown,
        ..checked(PROGRAM, offset)
    }
}

type Operation = fn(u32) -> AccessRecord;

const LOOKUP: Operation = |offset| unknown_object(PROGRAM, offset);
const CHECK: Operation = |offset| checked(PROGRAM, offset);
const CALL: Operation = |offset| of_kind(AccessKind::Call, offset);
const OPERATOR: Operation = |offset| AccessRecord {
    cause: UnprovenCause::Untracked,
    ..of_kind(AccessKind::Arithmetic, offset)
};
const STORE: Operation = |offset| of_kind(AccessKind::Store, offset);
const CHECK_FOR_ITEM: Operation = |offset| AccessRecord {
    layout: ITEM,
    ..checked(PROGRAM, offset)
};

/// The origin is at the first place of `text`, and the operations, which run in a loop, are at the others.
fn judged(
    text: &str,
    origin: impl Fn(SourceLocation) -> TypeOriginRecord,
    name: &[u8],
    operations: &[Operation],
) -> (Topic, Advice) {
    let program = Marked::new(text);
    let (&place, others) = program.places.split_first().expect("an origin");
    assert_eq!(others.len(), operations.len(), "{text}");
    let records = others.iter().zip(operations);
    let records = records.map(|(&at, operation)| in_loop(with_origin(operation(at), 0)));
    let origins = [named(origin(location(PROGRAM, place)), name)];
    let causes = program.causes(name, &records.collect::<Vec<_>>(), &origins);
    (causes[0].topic, causes[0].advice)
}

fn because(reason: TypeOriginReason) -> impl Fn(SourceLocation) -> TypeOriginRecord {
    move |location| origin_at(reason, location)
}

fn made_by(builtin: BuiltinId) -> impl Fn(SourceLocation) -> TypeOriginRecord {
    move |location| result_of(builtin, location)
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
        TypeOriginReason::CaughtException,
    ]
    .map(|reason| origin_at(reason, NO_LOCATION));
    let advice = |record| collect_with(&[record], &origins)[0].advice;
    let read = |module, origin| with_origin(unknown_object(module, 0), origin);
    let expected = [
        (
            read(PROGRAM, 0),
            [RunsOnce, FixIfCalledOften, FixIfCalledOften],
        ),
        (read(PROGRAM, 1), [RunsOnce, CostsLittle, Optional]),
        (read(PROGRAM, 2), [RunsOnce, FixIfReadAgain, FixIfReadAgain]),
        (
            with_origin(checked(PROGRAM, 0), 2),
            [RunsOnce, FixIfReadAgain, FixIfReadAgain],
        ),
        (read(PROGRAM, 3), [RunsOnce, CostsLittle, CostsLittle]),
        (
            with_origin(checked(PROGRAM, 0), 3),
            [RunsOnce, CostsLittle, CostsLittle],
        ),
        (
            with_origin(falls_back(0), 3),
            [RunsOnce, FixIfCalledOften, Fix],
        ),
        (
            checked(PROGRAM, 0),
            [RunsOnce, FixIfReadAgain, FixIfCalledOften],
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

fn expect_advice_on_parsed_value(advice: Advice, cases: &[(&str, &[Operation])]) {
    for (text, operations) in cases {
        let found = judged(text, made_by(BuiltinId::JSONParse), b"", operations).1;
        assert_eq!(found, advice, "{text}");
    }
}

#[test]
fn value_from_outside_that_is_read_once_needs_no_copy() {
    let cases: [(&str, &[Operation]); 8] = [
        ("for (const b of ^a()) ^b.c", &[LOOKUP]),
        ("for (const b of ^a()) ^b.c", &[CHECK]),
        ("const a = ^f(); for (const ^b of a) ^b.c", &[LOOKUP, CHECK]),
        ("for (const b of ^a()) { ^b.c; ^b.d }", &[LOOKUP, LOOKUP]),
        ("for (const b of ^a()) ^t + ^b.c", &[OPERATOR, LOOKUP]),
        ("for (;;) { const b = ^a(); ^b.c }", &[CHECK]),
        ("^a(); for (const b of this.c) f({ d: ^b.e })", &[CHECK]),
        (
            "^a(); for (const b of this.c) new F(Number(^b.d))",
            &[CHECK],
        ),
    ];
    expect_advice_on_parsed_value(Advice::ReadsOnce, &cases);
}

#[test]
fn value_from_outside_that_is_read_again_needs_a_copy() {
    let cases: [(&str, &[Operation]); 4] = [
        (
            "const a = this.b.^filter(f); for (;;) for (const c of a) ^c.d",
            &[CHECK],
        ),
        (
            "const b = ^a(); for (;;) for (const c of b) ^c.d",
            &[LOOKUP],
        ),
        ("const b = [{}, ^a()]; for (const c of b) ^c.d", &[LOOKUP]),
        (
            "const b = ^a().map(c => ({})); for (const c of b) ^c.d",
            &[LOOKUP],
        ),
    ];
    expect_advice_on_parsed_value(Advice::Fix, &cases);
}

#[test]
fn what_tends_to_be_fast_already_is_no_warning() {
    let cases: [(&str, &[Operation]); 7] = [
        ("const b = ^a(); for (;;) ^b.c", &[LOOKUP]),
        ("const b = ^a(); for (;;) ^b.c", &[CHECK]),
        ("const b = JSON.^parse(a); for (;;) f(^b.c)", &[LOOKUP]),
        ("const b = ^a(); for (;;) for (const ^c of b);", &[LOOKUP]),
        (
            "const b = ^a(); for (;;) for (let c = 0; ; c++) ^b[c]",
            &[LOOKUP],
        ),
        (
            "const b = ^a(); for (;;) for (const c of b) ^c.length",
            &[LOOKUP],
        ),
        ("for (;;) { const b = ^a(); f({ c: ^b + 1 }) }", &[OPERATOR]),
    ];
    expect_advice_on_parsed_value(Advice::FixIfStillSlow, &cases);
}

#[test]
fn bind_is_replaced_by_an_arrow_function() {
    let program = Marked::new("const b = a.^bind(c); for (;;) ^b()");
    let place = location(PROGRAM, program.places[0]);
    let origins = [origin_at(TypeOriginReason::BuiltinResult, place)];
    let records = [in_loop(with_origin(OPERATOR(program.places[1]), 0))];
    program.with_names(b"", |names| {
        let cause = ranked_causes(&records, &origins, names).remove(0);
        let expected = (Topic::BoundFunction, Advice::FixIfCalledOften);
        assert_eq!((cause.topic, cause.advice), expected);
    });
}

#[test]
fn copy_is_up_to_the_reader_where_the_text_does_not_tell() {
    let cases: [(&str, &[Operation]); 8] = [
        ("^a(); for (const b of this.c) d += Number(^b.e)", &[CHECK]),
        ("Array.from(^this.a.values()).some(b => ^b.c)", &[CHECK]),
        (
            "const a = this.b.^filter(f); for (const c of a) ^c.d",
            &[CHECK],
        ),
        (
            "function f(a) { for (const b of a.^slice(1)) ^b.c } f(1); f(2)",
            &[CHECK],
        ),
        ("^a(); for (const b of this.c) ^b.d", &[LOOKUP]),
        ("^a(); for (const ^b of this.c) ^b.d", &[LOOKUP, CHECK]),
        ("for (const b of ^a()) { ^b.c; ^b.c }", &[LOOKUP, LOOKUP]),
        ("const b = [{}, ...^a()]; for (const c of b) ^c.d", &[CHECK]),
    ];
    expect_advice_on_parsed_value(Advice::FixIfReadAgain, &cases);
    let among_calls: [(&str, &[Operation]); 2] = [
        ("const b = ^a(); for (;;) f(^b.c)", &[LOOKUP]),
        (
            "const b = ^a(); for (;;) { ^b.c; ^b.send() }",
            &[LOOKUP, LOOKUP],
        ),
    ];
    expect_advice_on_parsed_value(Advice::FixIfUnchanged, &among_calls);
}

#[test]
fn map_of_an_unknown_list_is_the_place_of_the_fix() {
    let program = Marked::new("const b = ^a().^map(c => ({})); for (const c of b) ^c.d");
    let [parse, map, read] = program.places[..] else {
        panic!("three places");
    };
    let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, parse))];
    let records = [in_loop(with_origin(LOOKUP(read), 0))];
    program.with_names(b"", |names| {
        let cause = ranked_causes(&records, &origins, names).remove(0);
        assert_eq!(map_of_unknown_list(&cause), at(PROGRAM, map));
        assert_eq!(
            fix_of(&cause, names),
            FIX_FOR_MAP_OF_UNKNOWN_LIST.as_bytes()
        );
    });
}

#[test]
fn text_tells_how_often_code_outside_loops_runs() {
    use Frequency::{BesideWait, EachCall, EachIteration, Once};
    let frequency = |text, others: &[Operation]| {
        let program = Marked::new(text);
        let (&place, places) = program.places.split_first().expect("a place");
        let others = places.iter().zip(others).map(|(&at, it)| AccessRecord {
            cost: AccessCost::Free,
            ..it(at)
        });
        let records: Vec<_> = others.chain([OPERATOR(place)]).collect();
        program.causes(b"", &records, &[])[0].worst().frequency
    };
    let looped: Operation = |offset| in_loop(LOOKUP(offset));
    let cases: [(&str, &[Operation], _); 7] = [
        ("function f() { ^a } f()", &[], Once),
        ("function f() { ^a } f(); f()", &[], EachCall),
        ("async function f() { ^a; await b }", &[], BesideWait),
        ("b.forEach(() => ^a)", &[], EachIteration),
        ("b.forEach(() => { ^a; ^c.d })", &[looped], Once),
        ("function f() { ^a } for (;;) f()", &[], Once),
        ("function f() { ^a } for (;;) ^f()", &[CALL], EachCall),
    ];
    for (text, others, expected) in cases {
        assert_eq!(frequency(text, others), expected, "{text}");
    }
}

#[test]
fn unknown_callee_is_shown_if_it_may_be_an_own_function() {
    let cases = [
        ("function f(b = ^a()) { for (;;) ^b() }", Advice::Optional),
        ("function step() {} ^a().^step()", Advice::Optional),
        ("f((b = ^a()) => { for (;;) ^b() })", Advice::LeaveToRuntime),
        ("function step() {} ^a().^send()", Advice::LeaveToRuntime),
    ];
    for (text, advice) in cases {
        let found = judged(text, because(TypeOriginReason::CallResult), b"", &[CALL]);
        let topic = Topic::Cause(UnprovenCause::UnknownCallee);
        assert_eq!(found, (topic, advice), "{text}");
    }
}

#[test]
fn what_a_load_returns_is_followed_through_variables() {
    let program = Marked::new("const a = ^require(b); for (;;) a.^step()");
    let causes = program.causes(b"", &[in_loop(CALL(program.places[1]))], &[]);
    assert_eq!(
        (causes[0].topic, causes[0].position),
        (Topic::DynamicImport, at(PROGRAM, program.places[0]))
    );
}

#[test]
fn method_of_a_global_is_no_choice_among_own_functions() {
    let many = because(TypeOriginReason::ManyFunctions);
    let topic = |text| judged(text, &many, b"", &[CALL]).0;
    assert_eq!(
        topic("process.^^nextTick(a)"),
        Topic::Cause(UnprovenCause::UnknownCallee)
    );
    assert_eq!(
        topic("const a = f(); a.^^b(c)"),
        Topic::Origin(TypeOriginReason::ManyFunctions)
    );
}

/// The engine blames the first place for the read of an `A` at the second. `others` are at the next places.
fn blamed_on(text: &str, reason: TypeOriginReason, others: &[Operation]) -> (Marked, Vec<Cause>) {
    let program = Marked::new(text);
    let origin = origin_at(reason, location(PROGRAM, program.places[0]));
    let read = in_loop(with_origin(CHECK(program.places[1]), 0));
    let others = (program.places[2..].iter().zip(others)).map(|(&at, it)| it(at));
    let records: Vec<_> = others.chain([read]).collect();
    let causes = program.causes(b"A", &records, &[named(origin, b"A")]);
    (program, causes)
}

#[test]
fn exposed_object_is_reported_where_it_leaves() {
    use Exposure::{Decorated, PassedOn, SeenByEval, TypeIsShared};
    let cases: [(&str, &[Operation], _); 10] = [
        (
            "class ^A {} for (;;) ^b.c; class D { e: A } interface F { e: A } throw ^g.e",
            &[],
            PassedOn,
        ),
        (
            "class A { d(e) {} } const a = new A(); a.^d(1); for (;;) ^b.c; throw ^a",
            &[],
            PassedOn,
        ),
        (
            "class ^A {} for (;;) ^b.c; const a = new A(), f = g(); ^f(^a)",
            &[CALL],
            PassedOn,
        ),
        (
            "class ^A {} for (;;) ^b.c; const a = new A(); ^d.e = ^a",
            &[STORE],
            PassedOn,
        ),
        (
            "class ^A {} for (;;) ^b.c; console.log(^new A())",
            &[],
            PassedOn,
        ),
        (
            "class ^A {} for (;;) ^b.c; console.log(new A()); throw ^new A()",
            &[],
            PassedOn,
        ),
        (
            "class ^A {} for (;;) ^b.c; console.log(new A()); d.json() as ^A",
            &[],
            TypeIsShared,
        ),
        (
            "^a; for (;;) ^b.c; @^d class A {} console.log(new A())",
            &[],
            Decorated,
        ),
        (
            "class A {} ^f(new A()); for (;;) ^b.c; console.log(new A())",
            &[],
            PassedOn,
        ),
        (
            "const ^a = new A(); for (;;) ^b.c; eval(d); console.log(a)",
            &[],
            SeenByEval,
        ),
    ];
    for (text, others, exposure) in cases {
        let (program, causes) = blamed_on(text, TypeOriginReason::ExposedObject, others);
        let place = program.places.get(2 + others.len());
        let place = at(PROGRAM, *place.unwrap_or(&program.places[0]));
        let found = (causes[0].advice, causes[0].position, causes[0].exposure);
        assert_eq!(found, (Advice::Fix, place, exposure), "{text}");
    }
}

#[test]
fn exposed_object_is_no_warning_if_nothing_shows_where_it_leaves() {
    let cases: [(&str, &[Operation]); 5] = [
        (
            "class ^A {} for (;;) ^b.c; class D { e: A } class F { e: number } throw g.e",
            &[],
        ),
        ("class ^A {} ^b.c", &[]),
        ("class ^A {} for (;;) ^b.c; const f = g(); f(new A())", &[]),
        ("const d = []; d.^push(new A()); ^b.c", &[]),
        (
            "class ^A {} for (;;) ^b.c; const d = {}; ^d.e = new A()",
            &[STORE],
        ),
    ];
    for (text, others) in cases {
        let (program, causes) = blamed_on(text, TypeOriginReason::ExposedObject, others);
        let place = at(PROGRAM, program.places[0]);
        let cause = causes.iter().find(|it| it.position == place);
        assert_eq!(
            cause.map(|it| it.advice),
            Some(Advice::FixIfCalledOften),
            "{text}"
        );
    }
}

#[test]
fn own_method_of_an_exposed_object_is_not_to_blame_for_its_arguments() {
    let advice = |method: &str| {
        let text = format!(
            "class ^A {{ d(e) {{}} }} class ^B {{}} const a = new A(); ^a.^{method}(new B()); for (;;) ^b.c"
        );
        let program = Marked::new(&text);
        let [holder, class, lookup, call, read] = program.places[..] else {
            panic!("five places");
        };
        let exposed = |at, offset| TypeOriginRecord {
            name: TextRange { offset, length: 1 },
            ..origin_at(TypeOriginReason::ExposedObject, location(PROGRAM, at))
        };
        let records = [
            with_origin(LOOKUP(lookup), 0),
            CALL(call),
            in_loop(with_origin(CHECK(read), 1)),
        ];
        program.causes(b"AB", &records, &[exposed(holder, 0), exposed(class, 1)])[0].advice
    };
    assert_eq!(advice("d"), Advice::FixIfCalledOften);
    assert_eq!(advice("f"), Advice::Fix);
}

#[test]
fn object_that_is_stored_by_key_shares_the_entry_of_the_store() {
    use TypeOriginReason::{ComputedName, ExposedObject};
    let program = Marked::new("class ^A {} for (;;) ^b.c; const d = {}; ^d[e] = new A()");
    let [class, read, store] = program.places[..] else {
        panic!("three places");
    };
    let origins = [
        named(origin_at(ExposedObject, location(PROGRAM, class)), b"A"),
        origin_at(ComputedName, NO_LOCATION),
    ];
    let records = [with_origin(CHECK(read), 0), with_origin(STORE(store), 1)].map(in_loop);
    let causes = program.causes(b"A", &records, &origins);
    let found: Vec<_> = causes.iter().map(|it| (it.topic, it.position)).collect();
    assert_eq!(found, [(Topic::Origin(ComputedName), at(PROGRAM, store))]);
}

#[test]
fn check_without_origin_is_due_to_a_cast() {
    let program = Marked::new("^b.c; d.json() as ^Item");
    let read = AccessRecord {
        level: KnowledgeLevel::Proven,
        ..in_loop(CHECK_FOR_ITEM(program.places[0]))
    };
    let cause = program.causes(b"", &[read], &[]).remove(0);
    assert_eq!(
        (cause.position, cause.exposure),
        (at(PROGRAM, program.places[1]), Exposure::TypeIsShared)
    );
}

#[test]
fn name_of_a_class_can_have_any_letter() {
    let name = "Größe".as_bytes();
    let program = Marked::new("class ^A {} for (;;) ^b.c; d.json() as ^Größe");
    let exposed = origin_at(
        TypeOriginReason::ExposedObject,
        location(PROGRAM, program.places[0]),
    );
    let read = in_loop(with_origin(CHECK(program.places[1]), 0));
    let causes = program.causes(name, &[read], &[named(exposed, name)]);
    assert_eq!(causes[0].position, at(PROGRAM, program.places[2]));
}

#[test]
fn what_decorators_return_shares_their_entry() {
    let program = Marked::new("^@^d class A { ^b() { ^this.c; ^e.f } } ^g.h");
    let [class, decorator, method, this, argument, read] = program.places[..] else {
        panic!("six places");
    };
    let helper = BuiltinId::CompilerHelpersApplyClassDecorators;
    let origins = [
        result_of(helper, location(PROGRAM, class)),
        origin_at(TypeOriginReason::OutsideCaller, location(PROGRAM, method)),
    ];
    let records = [(read, 0), (this, 1), (argument, 1)];
    let records = records.map(|(offset, origin)| in_loop(with_origin(CHECK(offset), origin)));
    let causes = program.causes(b"", &records, &origins);
    let found = causes
        .iter()
        .map(|it| (it.topic, it.position, it.uses.len()));
    let outside = Topic::Origin(TypeOriginReason::OutsideCaller);
    assert_eq!(
        found.collect::<Vec<_>>(),
        [
            (Topic::Decorator, at(PROGRAM, decorator), 2),
            (outside, at(PROGRAM, method), 1),
        ]
    );
}

#[test]
fn places_with_the_same_effect_are_named() {
    use TypeOriginReason::{ChangedShape, ExposedObject};
    const DELETE: Operation = |offset| of_kind(AccessKind::Delete, offset);
    let cases: [(&str, _, &[Operation], &[usize]); 6] = [
        (
            "class ^A {} for (;;) ^b.c; function f(d: A) { console.log(d) } f(new A()); f(new A())",
            ExposedObject,
            &[],
            &[],
        ),
        (
            "class ^A {} for (;;) ^b.c; function f(d) { console.log(d) } f(new A()); f(^new A())",
            ExposedObject,
            &[],
            &[2],
        ),
        (
            "class ^A {} for (;;) ^b.c; throw new A(); console.log(^new A())",
            ExposedObject,
            &[],
            &[2],
        ),
        (
            "class ^A {} for (;;) ^b.c; d.json() as A; console.log(new A())",
            ExposedObject,
            &[],
            &[],
        ),
        (
            "Object.^assign(new A(), d); for (;;) ^b.c; const a = new A(); Reflect.^set(a); Reflect.set(e)",
            ChangedShape,
            &[],
            &[2],
        ),
        (
            "delete ^^^a.b; delete ^c.d; ^e[f] = 1; ^g.h = 1; Object.^assign(i, j)",
            ChangedShape,
            &[DELETE, DELETE, STORE, STORE],
            &[3, 4, 6],
        ),
    ];
    for (text, reason, others, similar) in cases {
        let (program, causes) = blamed_on(text, reason, others);
        let found = causes[0].similar_places.iter().map(|it| it.offset);
        let expected = similar.iter().map(|&it| program.places[it]);
        assert_eq!(
            found.collect::<Vec<_>>(),
            expected.collect::<Vec<_>>(),
            "{text}"
        );
    }
}

#[test]
fn what_an_exposed_object_holds_shares_its_entry() {
    use TypeOriginReason::{ExposedObject, PropertyRead};
    let text = "const l = [new A()]; for (const ^a of l) t += ^a.b; console.log(^l)";
    let program = Marked::new(text);
    let [step, read, argument] = program.places[..] else {
        panic!("three places");
    };
    let origins = [
        named(origin_at(ExposedObject, NO_LOCATION), b"A"),
        origin_at(PropertyRead, location(PROGRAM, read)),
        result_of(BuiltinId::ArrayPrototypeValues, location(PROGRAM, step)),
    ];
    let records = [
        with_origin(LOOKUP(step), 2),
        with_origin(OPERATOR(read), 1),
        with_origin(CHECK(read), 0),
    ];
    let causes = program.causes(b"A", &records.map(in_loop), &origins);
    assert_eq!(causes.len(), 1);
    assert_eq!(causes[0].position, at(PROGRAM, argument));
    assert_eq!(causes[0].worst().record.cost, AccessCost::TestsReceiver);
}

#[test]
fn accessor_of_a_literal_has_its_own_fix() {
    let text = "({ get ^a() {} }); ^b.c";
    let (program, causes) = blamed_on(text, TypeOriginReason::ChangedShape, &[]);
    let fix = program.with_names(b"A", |names| fix_of(&causes[0], names));
    assert_eq!(fix, WORDING_OF_ACCESSOR_IN_LITERAL.fix.as_bytes());
}

#[test]
fn records_of_many_tasks_are_grouped_like_those_of_one() {
    let origins = [10, 20].map(|at| array_argument(location(PROGRAM, at), NO_LOCATION));
    let count = 3 * RECORDS_IN_TASK as u32;
    let records = (0..count).map(|index| match index % 3 {
        2 => unknown_object(PROGRAM, 100 + index / 6),
        origin => with_origin(unknown_object(PROGRAM, 100 + index), origin),
    });
    let causes = collect_with(&records.collect::<Vec<_>>(), &origins);
    let mut sizes: Vec<u64> = causes.iter().map(|it| it.accesses.program).collect();
    sizes.sort_unstable();
    let (small, large) = sizes.split_at(RECORDS_IN_TASK / 2);
    assert!(small.iter().all(|&it| it == 2));
    assert_eq!(large, [RECORDS_IN_TASK as u64; 2]);
}

#[test]
fn percentage_leaves_out_what_needs_no_fix() {
    let records = [
        in_loop(unknown_object(PROGRAM, LINE_1_COLUMN_5)),
        at_top_level(unknown_object(PROGRAM, LINE_2_COLUMN_14)),
        warned_of(PROGRAM, LINE_3_COLUMN_1),
    ];
    let access_counts = [module_counts(PROGRAM, [2, 0, 0, 3])];
    let entries = text_entries(ResultRecords {
        access_counts: &access_counts,
        ..accesses(&records)
    });
    assert_eq!(
        strings::split(&closing_of(&entries), b"\n").next(),
        Some(speed_line("75%", "3 of 4").as_bytes())
    );
}

#[test]
fn lookup_counts_for_its_own_function_and_frequency() {
    let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, 0))];
    let lookup = in_loop(with_origin(unknown_object(PROGRAM, 20), 0));
    let operator = in_loop(with_origin(OPERATOR(30), 0));
    let in_other_function = AccessRecord {
        function: DOUBLE,
        ..operator
    };
    let outside_loop = AccessRecord {
        loop_depth: 0,
        ..lookup
    };
    let advice = |records: [AccessRecord; 2]| collect_with(&records, &origins)[0].advice;
    assert_eq!(advice([lookup, operator]), Advice::FixIfReadAgain);
    assert_eq!(advice([lookup, in_other_function]), Advice::Fix);
    assert_eq!(advice([outside_loop, operator]), Advice::Fix);
}

#[test]
fn methods_that_only_the_value_itself_has_are_left_alone() {
    use TypeOriginReason::{BuiltinProperty, CallResult, ExposedObject};
    let unknown_callee = Topic::Cause(UnprovenCause::UnknownCallee);
    let topic = |text, operations| judged(text, because(CallResult), b"", operations).0;
    let only_methods: [(&str, &[Operation]); 5] = [
        ("$a(); $b()", &[CALL]),
        ("$a(); $b.send()", &[LOOKUP]),
        ("$a(); $b.$send()", &[LOOKUP, CALL]),
        ("$a(); $b.toString()", &[LOOKUP]),
        ("$a(); for await ($b of c);", &[LOOKUP]),
    ];
    for (text, operations) in only_methods {
        assert_eq!(topic(text, operations), unknown_callee, "{text}");
    }
    let data: [(&str, &[Operation]); 7] = [
        ("$a(); f($b.c); $d()", &[LOOKUP, CALL]),
        ("$a(); $b.$c.d()", &[LOOKUP, LOOKUP]),
        ("$a(); $b.includes()", &[LOOKUP]),
        ("$a(); $b.trim()", &[LOOKUP]),
        ("$a(); $b.send()", &[CHECK]),
        ("$a(); $b + $c()", &[OPERATOR, CALL]),
        ("$a(); for ($b of c);", &[LOOKUP]),
    ];
    for (text, operations) in data {
        assert_eq!(topic(text, operations), Topic::Origin(CallResult), "{text}");
    }

    let nowhere = |reason| move |_| origin_at(reason, NO_LOCATION);
    for text in ["$a; $b.includes()", "$a; for ($b of c);"] {
        let found = judged(text, nowhere(BuiltinProperty), b"", &[LOOKUP]);
        assert_eq!(found.0, unknown_callee, "{text}");
    }
    let found = judged("$a; $b()", nowhere(ExposedObject), b"", &[CALL]);
    assert_eq!(found.0, unknown_callee);
    let found = judged("$a; $b()", because(ExposedObject), b"", &[CALL]);
    assert_eq!(found.0, Topic::Origin(ExposedObject));
}

#[test]
fn use_of_a_value_can_change_the_topic() {
    use TypeOriginReason::{BuiltinResult, CheckedResult, ExposedObject, PropertyRead};
    let unknown_object = Topic::Cause(UnprovenCause::UnknownObject);
    let untracked = Topic::Cause(UnprovenCause::Untracked);
    let cases: [(_, &[u8], Operation, _); 10] = [
        (PropertyRead, b"", CHECK, unknown_object),
        (PropertyRead, b"", OPERATOR, Topic::Origin(PropertyRead)),
        (PropertyRead, b"find", CHECK, Topic::Origin(PropertyRead)),
        (BuiltinResult, b"find", CHECK, Topic::Origin(CheckedResult)),
        (BuiltinResult, b"", CHECK, Topic::Origin(BuiltinResult)),
        (BuiltinResult, b"find", LOOKUP, Topic::Origin(BuiltinResult)),
        (ExposedObject, b"", LOOKUP, unknown_object),
        (ExposedObject, b"", OPERATOR, untracked),
        (ExposedObject, b"", CHECK, Topic::Origin(ExposedObject)),
        (ExposedObject, b"A", OPERATOR, Topic::Origin(ExposedObject)),
    ];
    for (reason, name, operation, topic) in cases {
        let found = judged("$a; $b.c", because(reason), name, &[operation]);
        assert_eq!(found.0, topic, "{reason:?}");
    }
}

#[test]
fn place_of_an_origin_can_change_the_topic() {
    use TypeOriginReason::{
        BuiltinProperty, CallResult, ChangedShape, ComputedName, ExposedObject, OtherValue,
        PropertyRead,
    };
    let unknown_object = Topic::Cause(UnprovenCause::UnknownObject);
    let unknown_callee = Topic::Cause(UnprovenCause::UnknownCallee);
    let cases: [(_, _, &[u8], _); 16] = [
        (
            "class A extends B { constructor() { ^super(); ^this.c } }",
            CallResult,
            b"",
            Topic::Inheritance,
        ),
        (
            "const { $a } = require('./b.json'); $c.d",
            PropertyRead,
            b"a",
            Topic::DataFile,
        ),
        (
            "$a[b] = c; $c.d",
            ExposedObject,
            b"C",
            Topic::Origin(ComputedName),
        ),
        (
            "$a.__proto__; $b.c",
            PropertyRead,
            b"__proto__",
            Topic::Origin(PropertyRead),
        ),
        (
            "const { $a } = require(b); $c.d()",
            PropertyRead,
            b"a",
            Topic::DynamicImport,
        ),
        (
            "const { $a } = await import('./b'); $c.d()",
            PropertyRead,
            b"a",
            Topic::DynamicImport,
        ),
        (
            "const { $a } = await import('./b'); $c.d",
            ExposedObject,
            b"",
            Topic::DynamicImport,
        ),
        (
            "const { $a } = require('path'); $c.join()",
            PropertyRead,
            b"",
            unknown_callee,
        ),
        (
            "const { $a } = require('path'); $c.d",
            PropertyRead,
            b"",
            Topic::Origin(BuiltinProperty),
        ),
        (
            "const { $a } = await import('bun'); $c.d",
            OtherValue,
            b"",
            Topic::Origin(BuiltinProperty),
        ),
        (
            "$a.value; $b.c",
            PropertyRead,
            b"value",
            Topic::Origin(PropertyRead),
        ),
        ("for ($a of b) $a.c", PropertyRead, b"value", unknown_object),
        (
            "a[$b](c); $c.d",
            ExposedObject,
            b"A",
            Topic::Origin(ExposedObject),
        ),
        (
            "a.$b(); $c.d",
            ExposedObject,
            b"A",
            Topic::Origin(ExposedObject),
        ),
        (
            "delete a[$b]; $c.d",
            ChangedShape,
            b"A",
            Topic::Origin(ComputedName),
        ),
        (
            "delete a.$b; $c.d",
            ChangedShape,
            b"A",
            Topic::Origin(ChangedShape),
        ),
    ];
    for (text, reason, name, topic) in cases {
        let found = judged(text, because(reason), name, &[LOOKUP]);
        assert_eq!(found.0, topic, "{text}");
    }
}

#[test]
fn instance_of_a_built_in_class_is_only_in_the_way_of_members_that_it_lacks() {
    use TypeOriginReason::{BuiltinProperty, OtherBuiltin};
    let property = (Topic::Origin(BuiltinProperty), Advice::Optional);
    let mixed = (Topic::Origin(OtherBuiltin), Advice::Fix);
    let method = (
        Topic::Cause(UnprovenCause::UnknownCallee),
        Advice::LeaveToRuntime,
    );
    let operand = Topic::Cause(UnprovenCause::Untracked);
    let cases: [(_, &[Operation], _); 12] = [
        ("new $A; $b.size", &[LOOKUP], property),
        ("new $A().b[$c].price", &[LOOKUP], property),
        ("new $A; $b.size", &[CHECK], property),
        ("new $A; $b[c]", &[LOOKUP], property),
        ("new $A; for ($b of c);", &[LOOKUP], method),
        ("new $A; $b.keys()", &[LOOKUP], method),
        ("new $A; $b.ownProperty", &[LOOKUP], property),
        ("new $A; $b.price", &[LOOKUP], mixed),
        ("new $A; $b.size", &[CHECK_FOR_ITEM], mixed),
        ("new $A; $b.added = 1; $c.added", &[STORE, LOOKUP], mixed),
        ("new $A; $b.size; $c.price", &[LOOKUP, CHECK], mixed),
        (
            "new $A; $b < c",
            &[OPERATOR],
            (operand, Advice::FixIfStillSlow),
        ),
    ];
    for (text, operations, expected) in cases {
        let found = judged(text, made_by(BuiltinId::Map), b"", operations);
        assert_eq!(found, expected, "{text}");
    }
    let proxy = made_by(BuiltinId::Proxy);
    let found = judged("new $A; $b.price", proxy, b"", &[CHECK_FOR_ITEM]);
    assert_eq!(found, property);
}

#[test]
fn each_operator_that_needs_a_conversion_has_an_entry() {
    let origins = [result_of(BuiltinId::Date, location(DEPENDENCY, 0))];
    let records = [OPERATOR(10), OPERATOR(20), LOOKUP(30)];
    let records = records.map(|record| in_loop(with_origin(record, 0)));
    let causes = collect_with(&records, &origins);
    let found: Vec<_> = (causes.iter())
        .map(|it| (it.advice, it.position, it.uses.len()))
        .collect();
    assert_eq!(
        found,
        [
            (Advice::FixIfStillSlow, at(PROGRAM, 10), 0),
            (Advice::FixIfStillSlow, at(PROGRAM, 20), 0),
            (Advice::LeaveToPackage, at(DEPENDENCY, 0), 1),
        ]
    );
}

#[test]
fn caught_error_only_matters_outside_its_handler() {
    use Advice::{CostsLittle, Fix, FixIfCalledOften};
    let cases: [(_, Operation, _); 7] = [
        ("try {} catch ($a) { $a.b }", falls_back, CostsLittle),
        (
            "try {} catch ($a) {} try {} catch { $b.c }",
            falls_back,
            Fix,
        ),
        ("try {} catch ($a) { $a.price }", LOOKUP, CostsLittle),
        ("try {} catch ($a) {} $b.code", LOOKUP, CostsLittle),
        ("try {} catch ($a) {} $b.price", OPERATOR, CostsLittle),
        ("try {} catch ($a) {} $b.price", LOOKUP, FixIfCalledOften),
        ("try {} catch ($a) {} $b.c", falls_back, Fix),
    ];
    for (text, operation, advice) in cases {
        let origin = because(TypeOriginReason::CaughtException);
        assert_eq!(judged(text, origin, b"", &[operation]).1, advice, "{text}");
    }
}

#[test]
fn class_with_an_unseen_parent_explains_what_happens_to_itself() {
    use TypeOriginReason::{CallResult, OtherFunction, OtherValue, PropertyRead};
    let text = "class A { $a() { $b; this.c; $d } } class B { e() { this.f } } $g.h";
    let program = Marked::new(text);
    let [method, parent, other, read] = program.places[..] else {
        panic!("{:?}", program.places);
    };
    let place_of = |part: &str| strings::index_of(text.as_bytes(), part.as_bytes());
    let [this, method_outside, this_outside] =
        ["this.c", "() { this", "this.f"].map(|it| place_of(it).expect("a place") as u32);
    let topic = |reason, place| {
        let parent = origin_at(PropertyRead, location(PROGRAM, parent));
        let origins = [
            origin_at(reason, location(PROGRAM, place)),
            named(parent, b"__proto__"),
        ];
        let records = [0, 1].map(|origin| with_origin(CHECK(read), origin));
        let causes = program.causes(b"__proto__", &records, &origins);
        let found = causes.iter().find(|it| it.origin == Some(origins[0]));
        found.expect("a cause").topic
    };
    for (reason, place) in [
        (OtherFunction, method + 2),
        (OtherFunction, parent),
        (OtherValue, this),
        (CallResult, parent),
    ] {
        assert_eq!(topic(reason, place), Topic::Inheritance, "{reason:?}");
    }
    for (reason, place) in [
        (OtherFunction, other),
        (OtherFunction, method_outside),
        (OtherValue, other),
        (OtherValue, this_outside),
        (CallResult, other),
    ] {
        assert_eq!(topic(reason, place), Topic::Origin(reason), "{reason:?}");
    }
}

#[test]
fn instance_of_a_class_with_an_unseen_parent_comes_from_outside() {
    use TypeOriginReason::{ExposedObject, OutsideCaller, PropertyRead};
    let text = "class $A { $b(c) { this.d; thisToo.e } } f.$g(h)";
    let program = Marked::new(text);
    let [class, method, call] = program.places[..] else {
        panic!("{:?}", program.places);
    };
    let place_of = |part: &str| strings::index_of(text.as_bytes(), part.as_bytes());
    let [this, other] = ["this.d", "thisToo"].map(|it| place_of(it).expect("a place") as u32);
    let (offset, length) = (9, 6);
    let topic = |reason, place, name, read| {
        let parent = origin_at(PropertyRead, location(PROGRAM, class));
        let origin = TypeOriginRecord {
            name,
            ..origin_at(reason, location(PROGRAM, place))
        };
        let call_of_parent = AccessRecord {
            function: DOUBLE,
            ..with_origin(CALL(class), 1)
        };
        let records = [in_loop(with_origin(CHECK(read), 0)), call_of_parent];
        let origins = [origin, named(parent, b"__proto__")];
        let causes = program.causes(b"__proto__double", &records, &origins);
        let found = causes.iter().find(|it| it.origin == Some(origin));
        found.expect("a cause").topic
    };
    let of_heir = TextRange { offset, length };
    let of_other = TextRange { offset, length: 3 };
    assert_eq!(
        [
            topic(OutsideCaller, method, of_other, this),
            topic(OutsideCaller, method, of_other, other),
            topic(ExposedObject, call, of_heir, other),
            topic(ExposedObject, call, of_other, other),
        ],
        [
            Topic::Inheritance,
            Topic::Origin(OutsideCaller),
            Topic::Inheritance,
            Topic::Origin(ExposedObject),
        ]
    );
}

#[test]
fn exposure_is_a_warning_at_the_line_that_passes_the_object() {
    let advice = |text| {
        let origin = because(TypeOriginReason::ExposedObject);
        judged(text, origin, b"A", &[CHECK]).1
    };
    assert_eq!(advice("$a(b); $b.c"), Advice::Fix);
    assert_eq!(advice("b.$a(); $b.c"), Advice::FixIfCalledOften);
    assert_eq!(advice("class $A {} $b.c"), Advice::FixIfCalledOften);
}

#[test]
fn computed_name_only_explains_a_call_on_an_object_that_is_known() {
    use TypeOriginReason::{CallResult, ComputedName, ExposedObject};
    let program = Marked::new("$a[$b](c); $c.d");
    let [object, key, read] = program.places[..] else {
        panic!("{:?}", program.places);
    };
    let topic = |of_object| {
        let argument = named(origin_at(ExposedObject, location(PROGRAM, key)), b"C");
        let origins = [argument, origin_at(of_object, location(PROGRAM, key))];
        let records = [
            in_loop(with_origin(CHECK(read), 0)),
            with_origin(LOOKUP(object), 1),
        ];
        program.causes(b"C", &records, &origins)[0].topic
    };
    assert_eq!(topic(ExposedObject), Topic::Origin(ComputedName));
    assert_eq!(topic(CallResult), Topic::Origin(ExposedObject));
}

#[test]
fn value_that_a_pattern_names_is_a_property_like_any_other() {
    let topic = |text: &str| {
        let program = Marked::new(text);
        let place = strings::index_of(text.as_bytes(), b"value").expect("a place") as u32;
        let read = origin_at(TypeOriginReason::PropertyRead, location(PROGRAM, place));
        let records = [in_loop(with_origin(OPERATOR(program.places[0]), 0))];
        program.causes(b"value", &records, &[named(read, b"value")])[0].topic
    };
    assert_eq!(
        topic("const { value } = a; $b + 1"),
        Topic::Origin(TypeOriginReason::PropertyRead)
    );
    assert_eq!(
        topic("for (const value of a) $b + 1"),
        Topic::Cause(UnprovenCause::UnknownObject)
    );
}

#[test]
fn second_pass_over_a_built_in_value_can_use_a_copy() {
    let advice = |text| {
        let nowhere = |_| origin_at(TypeOriginReason::BuiltinProperty, NO_LOCATION);
        judged(text, nowhere, b"", &[LOOKUP]).1
    };
    assert_eq!(
        advice("$a; for (;;) for ($b of c);"),
        Advice::FixIfReadAgain
    );
    assert_eq!(
        advice("$a; for (;;) for ($b of c());"),
        Advice::LeaveToRuntime
    );
}

#[test]
fn variable_of_a_data_file_is_data_from_outside() {
    let mut program = Marked::new("");
    (program.texts).set_outlines(vec![Some(Outline::of_data())], &run_serially);
    let variable = origin_at(TypeOriginReason::ExposedVariable, location(PROGRAM, 0));
    let found = |operation: Operation| {
        let records = [in_loop(with_origin(operation(9), 0))];
        let cause = program.causes(b"", &records, &[variable]).remove(0);
        (cause.topic, cause.advice)
    };
    assert_eq!(found(LOOKUP), (Topic::DataFile, Advice::FixIfReadAgain));
    assert_eq!(found(CHECK), (Topic::DataFile, Advice::FixIfReadAgain));
}

#[test]
fn exports_of_a_commonjs_file_are_no_variable_of_the_program() {
    use TypeOriginReason::ExposedVariable;
    let topic = |text, name| judged(text, because(ExposedVariable), name, &[LOOKUP]).0;
    assert_eq!(topic("$a; $b.c", b"exports"), Topic::CommonJsExports);
    assert_eq!(topic("$a; $b.c", b"a"), Topic::Origin(ExposedVariable));
    assert_eq!(
        topic("let $a; $b.c", b"exports"),
        Topic::Origin(ExposedVariable)
    );
}

#[test]
fn package_that_changes_an_object_of_the_program_gets_a_copy() {
    let found = |name: &[u8], module| {
        let change = origin_at(TypeOriginReason::ChangedShape, location(DEPENDENCY, 0));
        let records = [in_loop(with_origin(checked(module, 9), 0))];
        let fixture = ReportFixture::new(ResultRecords {
            text: name,
            ..ResultRecords::default()
        });
        fixture.with_input(|input| {
            let names = Names::new(input);
            let cause = ranked_causes(&records, &[named(change, name)], names).remove(0);
            (cause.advice, BString::from(fix_of(&cause, names)))
        })
    };
    let fix = "Pass 'b' only the values that it needs, like { id: user.id }, not the object";
    assert_eq!(found(b"Item", PROGRAM), (Advice::Fix, fix.into()));
    assert_eq!(found(b"Item", DEPENDENCY).0, Advice::LeaveToPackage);
    assert_eq!(found(b"Order", PROGRAM).0, Advice::LeaveToPackage);
}

#[test]
fn method_of_a_built_in_value_is_no_choice_among_functions_of_the_program() {
    use TypeOriginReason::{BuiltinProperty, ManyFunctions};
    let program = Marked::new("$a.$b(); $c()");
    let [object, method, function] = program.places[..] else {
        panic!("{:?}", program.places);
    };
    let origins = [
        origin_at(BuiltinProperty, NO_LOCATION),
        origin_at(ManyFunctions, location(PROGRAM, method)),
        origin_at(ManyFunctions, location(PROGRAM, function)),
    ];
    let records = [LOOKUP(object), CALL(method), CALL(function)];
    let records = (0..).zip(records);
    let records = records.map(|(origin, record)| in_loop(with_origin(record, origin)));
    let causes = program.causes(b"", &records.collect::<Vec<_>>(), &origins);
    let found: Vec<_> = causes.iter().map(|it| (it.position, it.advice)).collect();
    assert_eq!(
        found,
        [
            (at(PROGRAM, function), Advice::Optional),
            (at(PROGRAM, object), Advice::LeaveToRuntime),
            (at(PROGRAM, method), Advice::LeaveToRuntime),
        ]
    );
}

#[test]
fn function_called_where_it_is_written_runs_once() {
    let program = Marked::new("(() => $a.b)(); run(() => $c.d)");
    let records: Vec<_> = program.places.iter().map(|&at| LOOKUP(at)).collect();
    let causes = program.causes(b"", &records, &[]);
    let found: Vec<_> = causes.iter().map(|it| it.advice).collect();
    assert_eq!(found, [Advice::FixIfReadAgain, Advice::RunsOnce]);
}

#[test]
fn data_that_a_function_reads_outranks_methods_that_a_loop_calls() {
    let program = Marked::new("$a(); for (;;) $b.c(); function d() { $e.f; $g.h() }");
    let [place, in_the_loop, data, method] = program.places[..] else {
        panic!("{:?}", program.places);
    };
    let origins = [origin_at(
        TypeOriginReason::CallResult,
        location(PROGRAM, place),
    )];
    let lookup = |offset| with_origin(LOOKUP(offset), 0);
    let found = |others: &[AccessRecord]| {
        let records = [&[in_loop(lookup(in_the_loop))], others].concat();
        let cause = program.causes(b"", &records, &origins).remove(0);
        (cause.advice, cause.worst().frequency)
    };
    assert_eq!(
        found(&[lookup(data)]),
        (Advice::FixIfReadAgain, Frequency::EachCall)
    );
    let left_alone = (Advice::LeaveToRuntime, Frequency::EachIteration);
    assert_eq!(found(&[]), left_alone);
    assert_eq!(found(&[lookup(method)]), left_alone);
}

#[test]
fn operand_is_converted_and_not_copied() {
    let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, 0))];
    let records = [in_loop(with_origin(OPERATOR(LINE_2_COLUMN_14), 0))];
    let entries = text_entries(with_origins(&records, &origins));
    let fix = fix_for_operand(Topic::Origin(TypeOriginReason::BuiltinResult));
    assert!(note_with(NoteLabel::Fix, &entries[1]).is_some_and(|it| it.ends_with(fix.unwrap())));
}

#[test]
fn value_among_own_objects_is_copied_and_not_converted() {
    let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, 0))];
    let records = [OPERATOR(LINE_2_COLUMN_14), CHECK_FOR_ITEM(LINE_2_COLUMN_14)];
    let records = records.map(|record| in_loop(with_origin(record, 0)));
    let entries = text_entries(with_origins(&records, &origins));
    let fix = fix_for(Topic::Origin(TypeOriginReason::BuiltinResult));
    assert!(note_with(NoteLabel::Fix, &entries[1]).is_some_and(|it| it.ends_with(fix)));
}

#[test]
fn read_with_a_key_may_need_a_map() {
    let names_a_map = |text| {
        let program = Marked::new(text);
        let place = location(PROGRAM, program.places[0]);
        let origins = [origin_at(TypeOriginReason::PropertyRead, place)];
        let records = [in_loop(with_origin(OPERATOR(program.places[1]), 0))];
        program.with_names(b"", |names| {
            let cause = ranked_causes(&records, &origins, names).remove(0);
            fix_of(&cause, names).ends_with(b"a Map can be faster")
        })
    };
    assert!(names_a_map("$a[b]; $c + 1"));
    assert!(!names_a_map("$a.b; $c + 1"));
}

#[test]
fn helper_of_the_compiler_is_not_named() {
    let message = |name: &[u8]| {
        let here = location(PROGRAM, LINE_1_COLUMN_5);
        let origins = [named(
            origin_at(TypeOriginReason::BuiltinResult, here),
            name,
        )];
        let records = [in_loop(with_origin(OPERATOR(LINE_2_COLUMN_14), 0))];
        let entries = text_entries(ResultRecords {
            text: name,
            ..with_origins(&records, &origins)
        });
        text_of(&entries[1])
    };
    assert_eq!(
        message(b"first"),
        "The compiler can't tell what 'first' returns"
    );
    assert_eq!(
        message(b"stepIterator"),
        "The compiler can't tell what kind of value this is"
    );
}

#[test]
fn class_of_bun_is_left_to_bun() {
    let fix_of = |name: &[u8], layout| {
        let origins = [TypeOriginRecord {
            name: TextRange {
                offset: 0,
                length: name.len() as u32,
            },
            ..origin_at(TypeOriginReason::ExposedObject, location(PROGRAM, 0))
        }];
        let records = [AccessRecord {
            layout,
            ..in_loop(with_origin(checked(PROGRAM, LINE_2_COLUMN_14), 0))
        }];
        let fixture = ReportFixture::new(ResultRecords {
            text: name,
            ..ResultRecords::default()
        });
        fixture.with_input(|input| {
            let names = Names::new(input);
            BString::from(fix_of(&ranked_causes(&records, &origins, names)[0], names))
        })
    };
    let of_bun = "Nothing to fix. The class belongs to Bun";
    assert_eq!(fix_of(b"Response", ABSENT_WORD), of_bun);
    assert_eq!(fix_of(b"Order", ORDER), of_bun);
    let others: [(&[u8], u32); 5] = [
        (b"Item", ITEM),
        (b"Item", ORDER),
        (b"Order", ABSENT_WORD),
        (b"Window", ABSENT_WORD),
        (b"", ABSENT_WORD),
    ];
    for (name, layout) in others {
        let fix = fix_for(Topic::Origin(TypeOriginReason::ExposedObject));
        let fix = format!("Only worth it if this code runs a lot. {fix}");
        assert_eq!(fix_of(name, layout), fix);
    }
}

#[test]
fn bug_is_shown_beside_a_warning() {
    let bug = |offset| by_name(PROGRAM, offset, UnprovenCause::Unknown);
    let records = [warned_of(PROGRAM, 0), bug(0), bug(1)];
    let entries = text_entries(accesses(&records));
    let links = entries
        .iter()
        .filter_map(|it| note_with(NoteLabel::Docs, it));
    assert_eq!(
        links.collect::<Vec<_>>(),
        ["changed-shape", "unknown"]
            .map(|it| format!("https://bun.com/docs/compiler/explain#{it}"))
    );
}

#[test]
fn value_that_crosses_into_or_out_of_a_package_is_fixed_in_the_program() {
    let origins = [DEPENDENCY, PROGRAM].map(|module| location(module, 0));
    let [in_package, in_program] = origins.map(made_by(BuiltinId::JSONParse));
    let changed_in_package = origin_at(TypeOriginReason::ChangedShape, origins[0]);
    let origins = [in_package, in_program, changed_in_package];
    let read = |module, origin| with_origin(checked(module, LINE_2_COLUMN_14), origin);
    let shared_in_package = AccessRecord {
        has_other_origins: 1,
        ..in_loop(read(DEPENDENCY, 1))
    };
    let fix = fix_for(Topic::Origin(TypeOriginReason::BuiltinResult));
    let fix_of_shape = fix_for(Topic::Origin(TypeOriginReason::ChangedShape));
    let at_boundary =
        ". This line is in the package 'b', so do that where your code gets the value";
    let cases = [
        (
            vec![in_loop(read(PROGRAM, 0))],
            EntryLevel::Note,
            format!("Only worth it if you read each value more than once. {fix}{at_boundary}"),
        ),
        (
            vec![read(PROGRAM, 0), in_loop(read(DEPENDENCY, 0))],
            EntryLevel::Note,
            format!("Only worth it if you read each value more than once. {fix}{at_boundary}"),
        ),
        (
            vec![in_loop(read(DEPENDENCY, 0))],
            EntryLevel::Note,
            format!("Only the author of 'b' can change this. {fix}"),
        ),
        (
            vec![at_top_level(read(PROGRAM, 0)), in_loop(read(DEPENDENCY, 0))],
            EntryLevel::Note,
            format!("Only the author of 'b' can change this. {fix}"),
        ),
        (
            vec![in_loop(read(DEPENDENCY, 1))],
            EntryLevel::Note,
            format!("Only worth it if you read each value more than once. {fix}"),
        ),
        (
            vec![shared_in_package],
            EntryLevel::Note,
            format!("Only worth it if this code runs a lot. {fix}"),
        ),
        (
            vec![read(PROGRAM, 1), shared_in_package],
            EntryLevel::Note,
            format!("Only worth it if you read each value more than once. {fix}"),
        ),
        (
            vec![in_loop(read(PROGRAM, 2))],
            EntryLevel::Note,
            format!("Only the author of 'b' can change this. {fix_of_shape}"),
        ),
    ];
    for (records, level, fix) in cases {
        let entries = text_entries(with_origins(&records, &origins));
        let found = (entries[1].level, note_with(NoteLabel::Fix, &entries[1]));
        assert_eq!(found, (level, Some(fix)));
    }
}

#[test]
fn text_has_the_parts_of_the_example_in_the_documentation() {
    let place = location(PROGRAM, LINE_1_COLUMN_5);
    let origins = [origin_at(TypeOriginReason::ChangedShape, place)];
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
        topic_wording(Topic::Origin(TypeOriginReason::ChangedShape)).unnamed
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
                fix_for(Topic::Origin(TypeOriginReason::ChangedShape)).to_owned(),
                None,
            ),
            (
                NoteLabel::Docs,
                "https://bun.com/docs/compiler/explain#changed-shape".to_owned(),
                None,
            ),
        ]
    );
    assert_eq!(
        closing_of(&entries),
        format!("{}\n{ONE_WARNING}", speed_line("50%", "1 of 2"))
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
    let on_line_of_entry = read(PROGRAM, LINE_1_COLUMN_5);
    let once = at_top_level(read(PROGRAM, LINE_3_COLUMN_1));
    assert_eq!(also(&[worst, on_its_line, on_line_of_entry, once]), None);
    let others = [
        worst,
        read(PROGRAM, LINE_3_COLUMN_1),
        read(PROGRAM, LINE_3_COLUMN_1 + 1),
        in_loop(read(DEPENDENCY, 0)),
    ];
    assert_eq!(
        also(&others).as_deref(),
        Some("Slows down node_modules/b/b.js:1:1, src/a.ts:3:1")
    );
}

#[test]
fn named_lines_are_capped() {
    let lines = [at(PROGRAM, 0).expect("a position"); 5];
    let list = |count: usize| {
        ReportFixture::new(ResultRecords::default()).with_input(|input| {
            let mut positions = Positions::new(input, PathStyle::Posix);
            BString::from(list_lines(b"Slows down ", &lines[..count], &mut positions))
        })
    };
    let three = "Slows down src/a.ts:1:1, src/a.ts:1:1, src/a.ts:1:1";
    assert_eq!(list(3), three);
    assert_eq!(list(4), format!("{three} and 1 more line"));
    assert_eq!(list(5), format!("{three} and 2 more lines"));
}

#[test]
fn fix_that_may_lead_nowhere_is_no_warning() {
    use TypeOriginReason::{BuiltinResult, CallResult, ManyShapes, OutsideCaller, PropertyRead};
    let advice = |reason, place, has_other_origins| {
        let record = AccessRecord {
            has_other_origins,
            ..in_loop(with_origin(OPERATOR(LINE_2_COLUMN_14), 0))
        };
        collect_with(&[record], &[origin_at(reason, place)])[0].advice
    };
    let here = location(PROGRAM, LINE_1_COLUMN_5);
    for reason in [BuiltinResult, CallResult, OutsideCaller, PropertyRead] {
        assert_eq!(
            [advice(reason, here, 0), advice(reason, here, 1)],
            [Advice::FixIfStillSlow, Advice::FixIfCalledOften],
            "{reason:?}"
        );
    }
    let shared = AccessRecord {
        has_other_origins: 1,
        ..in_loop(with_origin(OPERATOR(LINE_2_COLUMN_14), 0))
    };
    let after = |builtin| collect_with(&[shared], &[result_of(builtin, here)])[0].advice;
    assert_eq!(after(BuiltinId::JSONParse), Advice::FixIfStillSlow);
    assert_eq!(
        after(BuiltinId::ArrayPrototypeSlice),
        Advice::FixIfCalledOften
    );
    assert_eq!(advice(ManyShapes, here, 1), Advice::Fix);
    assert_eq!(advice(ManyShapes, NO_LOCATION, 1), Advice::FixIfCalledOften);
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
            result_of(BuiltinId::Date, here),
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
        warned_of(PROGRAM, LINE_2_COLUMN_1),
        warned_of(PROGRAM, LINE_2_COLUMN_14),
        in_loop(unknown_object(PROGRAM, LINE_2_COLUMN_14 + 1)),
        at_top_level(unknown_object(PROGRAM, LINE_2_COLUMN_14 + 2)),
    ];
    let entries = text_entries(accesses(&records));
    assert_eq!(entries.len(), 3);
    assert_eq!(entries[1].position, at(PROGRAM, LINE_2_COLUMN_1));
    assert_eq!(
        closing_of(&entries),
        concat!(
            "Not shown: 1 more warning, 1 more note, 1 place that needs no fix. ",
            "--explain=json lists everything.\n",
            "2 warnings: they slow down loops. Start with src/a.ts:2:1, then run this again.",
        )
    );
    assert_eq!(json_lines(accesses(&records)).len(), 1 + records.len());
}

#[test]
fn second_warning_on_a_line_has_another_place() {
    use TypeOriginReason::{ChangedShape, OtherValue};
    let shown = |places: &[(TypeOriginReason, u32)]| -> Vec<Option<Position>> {
        let origins: Vec<_> = (places.iter())
            .map(|&(reason, offset)| origin_at(reason, location(PROGRAM, offset)))
            .collect();
        // The more operations an origin has, the higher it ranks.
        let count = origins.len() as u32;
        let records: Vec<_> = (0..count)
            .flat_map(|origin| (origin..count).map(move |_| origin))
            .map(|origin| in_loop(with_origin(checked(PROGRAM, LINE_2_COLUMN_14), origin)))
            .collect();
        let entries = text_entries(with_origins(&records, &origins));
        let entries = entries[1..entries.len() - 1].iter();
        entries.map(|entry| entry.position).collect()
    };
    let (first, second) = (at(PROGRAM, 0), at(PROGRAM, 1));
    assert_eq!(
        shown(&[(OtherValue, 0), (ChangedShape, 1)]),
        [first, second]
    );
    assert_eq!(shown(&[(OtherValue, 0), (OtherValue, 1)]), [first, second]);
    assert_eq!(shown(&[(OtherValue, 0), (ChangedShape, 0)]), [first]);
    assert_eq!(
        shown(&[(OtherValue, 0), (ChangedShape, 0), (ChangedShape, 1)]),
        [first, second]
    );
}

/// Every offset of these modules is on a line of its own.
fn text_over_empty_lines(paths: &[&str], records: &[AccessRecord]) -> Vec<ReportEntry> {
    let source = |path: &&str| {
        let origin = match path.starts_with("node_modules") {
            true => ModuleOrigin::Dependency,
            false => ModuleOrigin::Program,
        };
        let installed = path.strip_prefix("node_modules/");
        let package = installed.and_then(|it| it.strip_suffix("/index.js"));
        let source = ModuleSource::new(path.as_bytes(), &[b'\n'; 64]).with_origin(origin);
        Some(source.with_package_name(package.map(|it| it.as_bytes().into())))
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
fn twenty_causes_are_shown_and_every_warning_is_counted() {
    let closing = |warnings: u32, notes: u32| {
        let notes = (warnings..warnings + notes).map(|offset| unknown_object(PROGRAM, offset));
        let records = (0..warnings).map(|offset| warned_of(PROGRAM, offset));
        let entries = text_over_empty_lines(&["a.ts"], &records.chain(notes).collect::<Vec<_>>());
        assert_eq!(entries.len(), 2 + MAX_SHOWN_CAUSES);
        closing_of(&entries)
    };
    let next_step = |count| {
        format!("{count} warnings: they slow down loops. Start with a.ts:1:1, then run this again.")
    };
    assert_eq!(closing(20, 0), next_step(20));
    let cases = [
        (21, 0, "1 more warning"),
        (19, 2, "1 more note"),
        (22, 2, "2 more warnings, 2 more notes"),
    ];
    for (warnings, notes, hidden) in cases {
        let next_step = next_step(warnings);
        assert_eq!(
            closing(warnings, notes),
            format!("Not shown: {hidden}. --explain=json lists everything.\n{next_step}")
        );
    }
}

#[test]
fn five_causes_in_packages_are_shown_and_the_others_counted() {
    let paths = [
        "a.ts",
        "node_modules/a/index.js",
        "node_modules/@scope/b/index.js",
        "node_modules/c.js",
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
        closing("7 places in packages (c.js 3, d 2, @scope/b 1 and 1 more)")
    );
}

fn code_from_string_at(module: u32, position: u32) -> UserDiagnosticRecord {
    UserDiagnosticRecord {
        kind: UserDiagnosticKind::EvaluatedTextNotConstant,
        function: BODY_OF_PROGRAM,
        block: ABSENT_WORD,
        value: ABSENT_WORD,
        layout: ABSENT_WORD,
        limit: LimitId::None,
        count: 0,
        location: location(module, position),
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

fn code_from_strings_of(
    calls: &[UserDiagnosticRecord],
    records: &[AccessRecord],
    origins: &[TypeOriginRecord],
) -> Vec<Cause> {
    ReportFixture::new(ResultRecords::default()).with_input(|input| {
        let names = Names::new(input);
        let causes = collect_causes(records, origins, calls, names, &run_serially);
        let ranked = rank(causes.iter().flatten(), names);
        ranked.into_iter().cloned().collect()
    })
}

#[test]
fn call_that_runs_code_from_a_string_has_its_own_topic_where_it_stands() {
    let calls = [code_from_string_at(PROGRAM, LINE_2_COLUMN_14)];
    // The engine blames the call on where the string comes from, and that is another place.
    let origins = [origin_at(
        TypeOriginReason::PropertyRead,
        location(PROGRAM, LINE_1_COLUMN_5),
    )];
    let call = with_origin(CALL(LINE_2_COLUMN_14), 0);
    let read = with_origin(LOOKUP(LINE_2_COLUMN_14), 0);
    let causes = code_from_strings_of(&calls, &[at_top_level(call), read], &origins);
    let found: Vec<_> = (causes.iter())
        .map(|it| (it.topic == Topic::CodeFromStrings, it.position, it.origin.is_some()))
        .collect();
    let call = at(PROGRAM, LINE_2_COLUMN_14);
    // The read keeps the place that the engine gives it.
    let read = at(PROGRAM, LINE_1_COLUMN_5);
    assert_eq!(found, [(false, read, true), (true, call, false)]);
    // It runs once, and the code that it creates may run often.
    assert_eq!(causes[1].advice, Advice::FixIfCalledOften);
    assert_eq!(causes[1].worst().frequency, Frequency::Once);

    let without_the_diagnostic = code_from_strings_of(&[], &[at_top_level(call_at(call))], &origins);
    assert_eq!(without_the_diagnostic.len(), 1);
    assert_ne!(without_the_diagnostic[0].topic, Topic::CodeFromStrings);
}

fn call_at(place: Option<Position>) -> AccessRecord {
    let place = place.expect("a place");
    with_origin(CALL(place.offset), 0)
}

#[test]
fn what_code_from_a_string_returns_shares_the_topic() {
    let calls = [code_from_string_at(PROGRAM, LINE_1_COLUMN_5)];
    let made = result_of(BuiltinId::Function, location(PROGRAM, LINE_1_COLUMN_5));
    let uses = [in_loop(with_origin(CALL(LINE_2_COLUMN_14), 0))];
    let causes = code_from_strings_of(&calls, &uses, &[made]);
    // The call itself has no slow operation, and has an entry all the same.
    let found: Vec<_> = (causes.iter())
        .map(|it| (it.topic, it.advice, it.position, it.uses.clone()))
        .collect();
    let (call, used) = (at(PROGRAM, LINE_1_COLUMN_5), at(PROGRAM, LINE_2_COLUMN_14));
    let topic = Topic::CodeFromStrings;
    assert_eq!(
        found,
        [
            (topic, Advice::FixIfCalledOften, call, Vec::from_iter(used)),
            (topic, Advice::FixIfCalledOften, call, Vec::new()),
        ]
    );

    let without_the_diagnostic = code_from_strings_of(&[], &uses, &[made]);
    assert_eq!(without_the_diagnostic.len(), 1);
    assert_eq!(
        (without_the_diagnostic[0].topic, without_the_diagnostic[0].advice),
        (Topic::Cause(UnprovenCause::UnknownCallee), Advice::LeaveToRuntime)
    );
}

#[test]
fn code_from_a_string_in_a_package_is_left_to_its_author() {
    let calls = [code_from_string_at(DEPENDENCY, 0)];
    let records = ResultRecords {
        user_diagnostics: &calls,
        ..ResultRecords::default()
    };
    let json = json_lines(records);
    assert_eq!(json.len(), 2);
    let members = [
        r#""rank":1,"level":"note","runs":"once","reason":"unknown-callee""#.to_string(),
        r#""file":"node_modules/b/b.js","line":1,"column":1,"inDependency":true"#.to_string(),
        format!(
            r#""message":"{}""#,
            topic_wording(Topic::CodeFromStrings).unnamed
        ),
        format!(
            r#""fix":"Only the author of 'b' can change this. {FIX_FOR_CODE_FROM_STRINGS_IN_PACKAGE}""#
        ),
        r#""url":"https://bun.com/docs/compiler/explain#code-from-strings","why":"""#.to_string(),
        r#""accesses":0,"dependencyAccesses":0,"calls":1,"operators":0"#.to_string(),
    ];
    for member in members {
        assert!(json[1].contains(&member), "{member} in {}", json[1]);
    }
}

#[test]
fn code_from_a_string_in_the_program_is_a_note_with_a_fix() {
    let calls = [code_from_string_at(PROGRAM, LINE_2_COLUMN_14)];
    let records = ResultRecords {
        user_diagnostics: &calls,
        ..ResultRecords::default()
    };
    let entries = text_entries(records);
    assert_eq!(entries.len(), 3);
    assert_eq!(text_of(&entries[0]), HEADING);
    let entry = &entries[1];
    assert_eq!(entry.level, EntryLevel::Note);
    assert_eq!(
        text_of(entry),
        topic_wording(Topic::CodeFromStrings).unnamed
    );
    assert_eq!(entry.position, at(PROGRAM, LINE_2_COLUMN_14));
    assert_eq!(
        notes_of(entry),
        [
            (
                NoteLabel::Slow,
                SLOWDOWN_OF_CODE_FROM_STRINGS.to_string(),
                None
            ),
            (
                NoteLabel::Fix,
                format!(
                    "Only worth it if this code runs a lot. {}",
                    fix_for(Topic::CodeFromStrings)
                ),
                None
            ),
            (
                NoteLabel::Docs,
                "https://bun.com/docs/compiler/explain#code-from-strings".to_string(),
                None
            ),
        ]
    );
    assert_eq!(closing_of(&entries), NO_WARNING);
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
            "{hidden}\nNothing to fix. The slower code runs once, reads each value once, costs little or belongs to Bun."
        )
    );
    let records = [once, warned_of(PROGRAM, LINE_2_COLUMN_14)];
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
            "Nothing to fix. It costs little here",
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
            r#""testedSlotOnly":1,"provenWithoutAnyTest":5,"needNoFix":2},"#,
            r#""dependencyAccesses":{"byName":4,"tested":0,"free":0,"#,
            r#""testedSlotOnly":0,"provenWithoutAnyTest":0,"needNoFix":0},"#,
            r#""calls":{"unknown":1,"guarded":0,"proven":2},"causes":1}"#,
        )
    );

    let wording = topic_wording(Topic::Cause(UnprovenCause::UnknownCallee));
    let members = [
        r#""rank":1,"level":"note","runs":"in-loop""#,
        r#""reason":"unknown-callee","file":"src/a.ts","line":2,"column":14"#,
        r#""inDependency":false,"source":"let second = first.size;""#,
        &format!(r#""message":"{}""#, wording.unnamed),
        &format!(
            r#""fix":"Nothing to fix if the function belongs to Bun or Node.js. {}""#,
            wording.fix
        ),
        r#""url":"https://bun.com/docs/compiler/explain#unknown-callee","why":"""#,
        r#""uses":[],"similar":[]"#,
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
        warned_of(PROGRAM, LINE_2_COLUMN_14),
        unknown_object(DEPENDENCY, 0),
    ];
    let json = json_lines(accesses(&records));
    let expected = [
        (
            r#""level":"warn","runs":"in-loop","reason":"unknown-object""#,
            r#""file":"src/a.ts","line":2,"column":14,"inDependency":false,"#,
        ),
        (
            r#""level":"note","runs":"per-call","reason":"unknown-object""#,
            r#""file":"src/a.ts","line":1,"column":5,"inDependency":false,"#,
        ),
        (
            r#""level":"note","runs":"per-call","reason":"unknown-object""#,
            r#""file":"node_modules/b/b.js","line":1,"column":1,"inDependency":true,"#,
        ),
    ];
    assert_eq!(json.len(), 1 + expected.len());
    assert!(json[0].ends_with(r#","causes":3}"#), "{}", json[0]);
    for (index, (level, place)) in expected.into_iter().enumerate() {
        let rank = index + 1;
        let start = format!(r#"{{"rank":{rank},{level},{place}"#);
        assert!(json[rank].starts_with(&start), "{}", json[rank]);
    }
}
