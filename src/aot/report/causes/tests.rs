use std::sync::LazyLock;

use bstr::BString;
use bun_core::strings;

use super::*;
use crate::builtins::BuiltinId;
use crate::engine::testing::ResultRecords;
use crate::engine::{AccessCountRecord, SourceLocation, TextRange};
use crate::ir::generated::{KnowledgeLevel, TypeTestFailure};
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

/// It gets the `DATE`.
fn warned_of(module: u32, offset: u32) -> AccessRecord {
    in_loop(AccessRecord {
        kind: AccessKind::Arithmetic,
        origin: 0,
        ..by_name(module, offset, UnprovenCause::Untracked)
    })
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
    guarded_causes(records, origins, &[], names)
}

fn guarded_causes(
    records: &[AccessRecord],
    origins: &[TypeOriginRecord],
    guards: &[TypeTestRecord],
    names: Names<'_>,
) -> Vec<Cause> {
    let causes = collect_causes(records, origins, guards, names, &run_serially);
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
            passed_over: Vec::new(),
            may_hand_out_new_parts: false,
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
        may_hand_out_new_parts: false,
        similar_places: SimilarPlaces::default(),
        uses: Vec::new(),
        affected: Vec::new(),
        passed_over: Vec::new(),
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

static DATE: LazyLock<[TypeOriginRecord; 1]> =
    LazyLock::new(|| [result_of(BuiltinId::Date, NO_LOCATION)]);

fn accesses(records: &[AccessRecord]) -> ResultRecords<'_> {
    ResultRecords {
        accesses: records,
        type_origins: &*DATE,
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

fn fix_for_unknown_result() -> String {
    let copy = fix_for(Topic::Origin(TypeOriginReason::BuiltinResult));
    [copy, HINT_FOR_LIST].concat()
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
const FAST_READ: Operation = |offset| {
    let (level, cause) = (KnowledgeLevel::Proven, UnprovenCause::Unknown);
    access(PROGRAM, offset, level, cause)
};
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
fn operations_that_need_no_fix_do_not_raise_the_rank() {
    let program = Marked::new(
        "const a = ^f(), b = ^f(); for (;;) console.log(^a.c, ^a.d, ^a.e); for (;;) ^a.g + ^b.h + ^b.i",
    );
    let (places, reads) = program.places.split_at(2);
    let origins = places.iter();
    let origins = origins.map(|&at| result_of(BuiltinId::JSONParse, location(PROGRAM, at)));
    let records = reads.iter().zip([0, 0, 0, 0, 1, 1]);
    let records = records.map(|(&at, origin)| in_loop(with_origin(LOOKUP(at), origin)));
    let (records, origins) = (records.collect::<Vec<_>>(), origins.collect::<Vec<_>>());
    let causes = program.causes(b"", &records, &origins);
    let found: Vec<_> = causes.iter().map(|it| it.position).collect();
    assert_eq!(found, [at(PROGRAM, places[1]), at(PROGRAM, places[0])]);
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
        TypeOriginReason::MissingField,
        TypeOriginReason::CheckedElement,
        TypeOriginReason::BuiltinResult,
        TypeOriginReason::CaughtException,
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
            [RunsOnce, FixIfReadAgain, Fix],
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
    let cases: [(&str, &[Operation]); 9] = [
        (
            "const a = ^f(); for (let i = 0; ; i++) g(^t + a[^i].c)",
            &[OPERATOR, CHECK],
        ),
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
    let cases: [(&str, &[Operation]); 9] = [
        (
            "const a = this.b.^filter(f); for (;;) for (const c of a) ^c.d",
            &[CHECK],
        ),
        ("const b = ^a(); for (;;) ^b.c", &[LOOKUP]),
        ("const b = ^a(); for (;;) ^b.c", &[CHECK]),
        (
            "const b = ^a(); for (;;) for (const c of b) ^c.d",
            &[LOOKUP],
        ),
        ("const b = JSON.^parse(a); for (;;) f(^b.c)", &[LOOKUP]),
        ("const b = [{}, ^a()]; for (const c of b) ^c.d", &[LOOKUP]),
        (
            "const b = ^a().map(c => ({})); for (const c of b) ^c.d",
            &[LOOKUP],
        ),
        ("^a(); for (const b of this.c) d += Number(^b.e)", &[CHECK]),
        (
            "for (;;) { const b = ^a(); f({ c: ^b + 0.5 }) }",
            &[OPERATOR],
        ),
    ];
    expect_advice_on_parsed_value(Advice::Fix, &cases);
}

#[test]
fn copy_is_up_to_the_reader_where_the_text_does_not_tell() {
    let cases: [(&str, &[Operation]); 9] = [
        ("const b = ^a(); for (const c of d) b[^c].e", &[CHECK]),
        (
            "const b = ^a(); for (const c of d) f(^t + b[^c].e)",
            &[OPERATOR, CHECK],
        ),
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
fn value_that_gets_to_the_read_out_of_sight_may_be_new_each_time() {
    let parses = "export function f() { g(JSON.^parse(h)) }";
    let made_as_often = [
        "for (;;) { f(); for (const b of a) ^b.c }",
        "for (;;) { i.f(); for (const b of a) ^b.c }",
        "for (;;) { i.forEach(f); for (const b of a) ^b.c }",
        "export function i() { f() } for (;;) { i(); for (const b of a) ^b.c }",
        "export class I { constructor() { f() } } for (;;) { new I(); for (const b of a) ^b.c }",
        "setInterval(() => { f(); for (const b of a) ^b.c })",
        "export function i() { for (const b of a) ^b.c } for (;;) f(), i()",
        "export function i(a) { for (const b of a) ^b.c } for (;;) i(f())",
        "for (;;) f(); for (const b of a) ^b.c",
        "export function i() { for (const b of a) ^b.c } for (;;) f.call(0), i()",
        "export function i() { for (const b of a) ^b.c } for (;;) f`j`, i()",
        "export function i() { for (const b of a) ^b.c } export const j = { k: f }; for (;;) j.k(), i()",
        "export function i() { for (const b of a) ^b.c } j.on('k', f); for (;;) j.emit('k'), i()",
        "export function i() { for (const b of a) ^b.c } function j(k) { for (;;) k(), i() } j(f); j(f)",
        "export function i() { for (const b of a) ^b.c } export class I { constructor() { f() } } class J extends I {} for (;;) new J(), i()",
        "export function i() { for (const b of a) ^b.c } export class I { constructor() { f() } } export class J extends I { constructor() { super() } } for (;;) new J(), i()",
        "export function i() { for (const b of a) ^b.c } export const I = class { constructor() { f() } }; for (;;) new I(), i()",
        "export function i() { for (const b of a) ^b.c } export class I { set j(k) { f() } } for (;;) l.j = 1, i()",
        "export function i() { for (const b of a) ^b.c } function j() { f(); setTimeout(() => j()) } j(); for (;;) await k, i()",
    ];
    let made_before = [
        "f(); for (;;) for (const b of a) ^b.c",
        "for (;;) f(); for (;;) for (const b of a) ^b.c",
        "for (;;) { f(); for (;;) for (const b of a) ^b.c }",
        "export function i() { for (const b of a) ^b.c } for (;;) { f(); for (;;) i() }",
        "export function i(a) { for (const b of a) ^b.c } for (;;) f(); for (let j = 0; ; j++) i(a, j)",
        "for (;;) f(); for (;;) for (const b of i()) ^b.c",
        "f(); for (const b of a) ^b.c",
        "export function i() { for (const b of a) ^b.c } j.on('k', f); for (;;) i()",
    ];
    let groups: [(Advice, &[&str]); 2] = [
        (Advice::FixIfReadAgain, &made_as_often),
        (Advice::Fix, &made_before),
    ];
    for (advice, texts) in groups {
        for text in texts {
            let text = format!("const a = []; {parses} {text}");
            expect_advice_on_parsed_value(advice, &[(&text, &[CHECK])]);
        }
    }
    let kept = "let a; export function f() { return a ??= JSON.^parse(g) } for (;;) f(^).b";
    expect_advice_on_parsed_value(Advice::Fix, &[(kept, &[CHECK])]);
}

#[test]
fn parts_of_a_list_that_get_to_the_read_out_of_sight_may_be_all_it_sees() {
    let parses = "const a = [], f = JSON.^parse(h);";
    let once: [(&str, &[Operation]); 5] = [
        (
            "for (const ^g of f) i(g); for (const b of a) ^b.c",
            &[LOOKUP, CHECK],
        ),
        (
            "for (let g = 0; ; g++) i(^f[g]); for (const b of a) ^b.c",
            &[LOOKUP, CHECK],
        ),
        ("f.^forEach(i); for (const b of a) ^b.c", &[CALL, CHECK]),
        (
            "export function i(a) { for (const b of a) g(^b.c) } for (const ^j of f) i(j)",
            &[CHECK, LOOKUP],
        ),
        (
            "for (const ^g of f) for (const b of i(g)) ^b.c",
            &[LOOKUP, CHECK],
        ),
    ];
    for (text, operations) in once {
        let text = format!("{parses} {text}");
        expect_advice_on_parsed_value(Advice::FixIfReadAgain, &[(&text, operations)]);
    }
    let again = format!("{parses} for (const ^g of f) i(g); for (;;) for (const b of a) ^b.c");
    expect_advice_on_parsed_value(Advice::Fix, &[(&again, &[LOOKUP, CHECK])]);
}

fn expect_advice_on_hidden_list(once: &[&str], again: &[&str]) {
    let parses = "const a = [], k = []; export function f() { g(JSON.^parse(h)) } for (;;) f();";
    for (advice, texts) in [(Advice::FixIfReadAgain, once), (Advice::Fix, again)] {
        for text in texts {
            let text = format!("{parses} {text}");
            expect_advice_on_parsed_value(advice, &[(&text, &[CHECK]), (&text, &[LOOKUP])]);
        }
    }
}

#[test]
fn loop_comes_back_to_a_value_unless_it_passes_another_one() {
    let once = [
        "export class I { i() { for (const b of this.a) ^b.c } } for (const j of k) j.i()",
        "export class I { i() { return this.^a.c } } for (const j of k) j.i()",
        "export class I { get i() { return this.^a.c } } for (const j of k) j.i",
        "export class I { i() { this.l() } l() { for (const b of this.a) ^b.c } } for (const j of k) j.i()",
        "export class I extends J { i() { super.l() } l() { return this.^a.c } } for (const j of k) j.i()",
        "class I { i(j) { return this.a[^j].c } } const l = new I(); for (let j = 0; ; j++) l.i(j)",
        "export function i(j) { for (const b of a[j | 0]) ^b.c } for (let j = 0; ; j++) i(j)",
        "export function i(j) { for (const b of a.slice(j, j + 9)) ^b.c } for (let j = 0; ; j += 9) i(j)",
        "export function i(j, a) { for (const b of a) ^b.c } for (const l of k) i(1, l)",
        "export function i(j, a) { for (const b of a) ^b.c } for (const l of k) i(...l)",
        "export function i(a) { for (const b of a.l) ^b.c } for (const l of k) i({ l })",
        "export function i(a) { for (const b of a) ^b.c } export function l(m) { i(m) } for (const j of k) l(j)",
        "export function i(b) { ^b.c } for (const j of k) j.forEach(i)",
        "export function l(a) { return { i() { for (const b of a) ^b.c } } } for (const j of k) j.i()",
        "for (const j of k) i(j, b => ^b.c)",
        "for (let j = 0; ; j++) for (const b of i(j)) ^b.c",
        "for (let j = 0; ; j++) { const b = i()[j]; ^b.c }",
        "for (const j of k) for (const b of j ?? a) ^b.c",
        "export function l(a) { return { i() { for (const b of a) ^b.c } } } for (const j of k) { const { i } = l(j); i() }",
        "export function i(a) { for (const b of a) ^b.c } for (const { j, ...l } of k) i(l.m)",
        "export class I { get i() { return this.^a.c } } for (const { [l]: j } of k) j.i",
    ];
    let again = [
        "export class I { i() { for (const b of this.a) ^b.c } } for (;;) for (const j of k) j.i()",
        "export class I { i(l) { for (const b of this.a) ^b.c } } for (const j of k) a.i(j)",
        "export class I { get i() { return this.^a.c } } for (;;) for (const j of k) j.i",
        "class I { i() { for (const b of this.a) ^b.c } } const l = new I(); for (;;) l.i()",
        "export function i(j) { for (const b of a[j | 0]) ^b.c } for (;;) for (let j = 0; ; j++) i(j)",
        "export function i(j, a) { for (const b of a) ^b.c } for (const l of k) i(l, a)",
        "export function i(a) { for (const b of a.l) ^b.c } for (;;) i({ l: k })",
        "export function i(a) { for (const b of a) ^b.c } for (;;) i(l())",
        "export function l(a) { function i() { for (const b of a) ^b.c } i(); for (;;) i() }",
        "for (;;) i(k, b => ^b.c)",
        "export function i(a) { for (const b of a) ^b.c } for (const j of k) i(j), i(a)",
        "export function l(j) { return i(m(j)) } function i(a) { for (const b of a) ^b.c } for (;;) l('j')",
        "let m = 0; export function i(a) { for (const b of a.slice(m)) ^b.c } export function l(j) { m = j } l(1); for (;;) i(a)",
        "for (;;) for (let j = 0; ; j++) { const b = i(j); ^b.c }",
        "for (;;) for (const b of i('j')) ^b.c",
        "for (;;) for (const b of j ? a : k) ^b.c",
        "for (;;) for (const l of [a, k]) for (const b of l) ^b.c",
        "for (;;) for (let l = i(); l; l = l.m) { const b = l.j; ^b.c }",
    ];
    expect_advice_on_hidden_list(&once, &again);
}

#[test]
fn loop_does_not_come_back_to_what_it_takes_out_or_moves_past() {
    let once = [
        "export function i() { return a.pop() } for (;;) { const b = i(); ^b.c }",
        "export function i() { return a.splice(-9) } for (;;) for (const b of i()) ^b.c",
        "export function i() { return l() } export function l() { return a.shift() } for (;;) for (const b of i()) ^b.c",
        "export function i() { return a.pop() } export function l(a) { for (const b of a) ^b.c } for (;;) l(i())",
        "let j = 0; export function i() { return a[j++] } for (;;) { const b = i(); ^b.c }",
        "export class I { i() { return this.a[this.j++] } } for (;;) { const b = k.i(); ^b.c }",
        "export class I { i() { const b = this.a[this.j]; this.j += 1; return ^b.c } } for (;;) k.i()",
        "export class I { i() { this.a = this.a.l; return this.^a.c } } for (;;) k.i()",
        "export function i() { for (const b of a.l) ^b.c } for (const j of k) a.l = j, i()",
        "let l; export function m(j) { l = j } export function i() { for (const b of l) ^b.c } for (const j of k) m(j), i()",
        "export function m() { a.push(k.pop()) } export function i() { for (const b of a) ^b.c } for (;;) m(), i()",
        "export function m(j) { j.push(k.pop()) } export function i(a) { for (const b of a) ^b.c } for (;;) m(a), i(a)",
        "export function m(j) { j.push(k.pop()) } export function l(j) { m(j) } export function i(a) { for (const b of a) ^b.c } for (;;) l(a), i(a)",
        "for (;;) { const b = k.next().value; ^b.c }",
        "export class I { i() { const b = this.a[0]; return ^b.c } l() { this.a.shift() } } for (;;) k.i(), k.l()",
        "export class I { i() { const b = this.a.at(-1); return ^b.c } l() { this.a.length-- } } for (;;) k.i(), k.l()",
        "export class I { i() { for (const b of this.a) ^b.c } l(j) { ({ a: this.a } = j) } } for (const j of a) k.l(j), k.i()",
        "export class I { i() { for (const b of this.a) ^b.c } l(j) { Object.assign(this.a, j) } } for (const j of a) k.l(j), k.i()",
        "const i = l(a); for (;;) { const b = i(); ^b.c }",
        "export function i(j = a.pop()) { for (const b of j) ^b.c } for (;;) i()",
        "export class I { l(j) { ^this.a = j } } for (const j of a) k.l(j)",
        "export class I { set l(j) { this.a = j } i() { for (const b of this.a) ^b.c } } for (const j of a) k.l = j, k.i()",
        "export class I { get i() { return this.a.pop() } } for (;;) { const b = k.i; ^b.c }",
        "let j = 0; export function i() { const b = a[j | 0]; j = Math.min(j + 1, 9); return ^b.c } for (;;) i()",
        "export class I { i() { const b = this.a[this.j | 0]; this.l(this.j + 1); return ^b.c } l(m) { this.j = m } } for (;;) k.i()",
        "export class I { i() { for (const b of this.l) ^b.c } } const l = new I(a); for (const j of k) a.push(j), l.i()",
        "export function m(a, j) { a.push(j) } export function i(a) { for (const b of a) ^b.c } export function n() { const l = []; for (const j of k) k.m(l, j), i(l) }",
    ];
    let again = [
        "export function i() { return a.pop() } for (;;) { const l = i(); for (;;) for (const b of l) ^b.c }",
        "export function i() { return a.pop() } export function l(a) { for (const b of a) ^b.c } for (;;) { const j = i(); for (;;) l(j) }",
        "let m = 0; export function i(j) { m++; return a[j] } for (;;) for (let j = 0; ; j++) { const b = i(j); ^b.c }",
        "export function i() { const j = []; j.pop(); return a } for (;;) for (const b of i()) ^b.c",
        "export function i() { for (const b of a.l) ^b.c } for (;;) for (const j of k) a.l = j, i()",
        "export function m(j) { j.push(k.pop()) } export function i(a) { for (const b of a) ^b.c } for (;;) m(a); for (;;) i(a)",
        "export function m(j) { return j.length } export function i(a) { for (const b of a) ^b.c } for (;;) m(a), i(a)",
        "export function i(a) { for (const b of a) ^b.c } export function l() { i(k.pop()), i(a) } for (;;) l()",
        "export class I { i() { for (const b of this.a) ^b.c } l() { const j = this.a.slice(); j.pop() } } for (;;) k.i(), k.l()",
        "export class I { get i() { for (const b of this.a) ^b.c } } for (;;) { const { i } = k }",
        "let l = 0; export function m(j) { l = j } export function i() { for (const b of a[l | 0]) ^b.c } m(1); for (;;) i()",
    ];
    expect_advice_on_hidden_list(&once, &again);
}

#[test]
fn callers_tell_how_often_a_function_reads_a_parsed_list() {
    let reads = "const a = JSON.^parse(h); export function i() { for (const b of a) ^b.c }";
    let once = format!("{reads} i()");
    expect_advice_on_parsed_value(Advice::FixIfReadAgain, &[(&once, &[LOOKUP])]);
    let again = format!("{reads} i(); for (;;) i()");
    expect_advice_on_parsed_value(Advice::Fix, &[(&again, &[LOOKUP])]);
}

#[test]
fn reads_in_one_scope_have_ways_of_their_own() {
    let declarations = "let a = [], d = []; export function f() { g(JSON.^parse(h)) } for (;;) f();
        export function l(j) { a = j } export function m(j) { d = j }";
    for reads in ["^b.c + ^e.c", "^e.c + ^b.c"] {
        let text = format!(
            "{declarations} export function i() {{ const b = a[0], e = d[0]; return {reads} }}
            m(k); for (const j of k) l(j), i()"
        );
        expect_advice_on_parsed_value(Advice::Fix, &[(&text, &[CHECK, CHECK])]);
    }
}

#[test]
fn list_that_is_filled_in_the_background_may_be_new_after_a_wait() {
    let fills = "a.length = 0; for (const j of JSON.^parse(h)) a.push(j);";
    let tasks = [
        format!("function f() {{ {fills} setTimeout(() => f()) }} f();"),
        format!("async function f() {{ {fills} await k; f() }} f();"),
        format!("for (;;) setTimeout(() => {{ {fills} }});"),
        format!("(async () => {{ for (;;) {{ {fills} await k }} }})();"),
        format!("async function f() {{ for await (const h of k) {{ {fills} }} }} f();"),
    ];
    for task in tasks {
        let text = format!("const a = []; {task} for (;;) {{ g(); for (const b of a) ^b.c }}");
        let found = judged(&text, made_by(BuiltinId::JSONParse), b"", &[LOOKUP]).1;
        assert_ne!(found, Advice::Fix, "{text}");
    }
    let text =
        format!("const a = []; k.then(() => {{ {fills} for (;;) for (const b of a) ^b.c }})");
    expect_advice_on_parsed_value(Advice::Fix, &[(&text, &[LOOKUP])]);
}

#[test]
fn value_that_is_spread_again_needs_a_copy() {
    let again: [(&str, &[Operation]); 3] = [
        (
            "const a = JSON.^parse(b); for (;;) { const c = { ...a, d }; ^c.e }",
            &[LOOKUP],
        ),
        (
            "const a = JSON.^parse(b); for (;;) for (const c of [...a]) ^c.e",
            &[LOOKUP],
        ),
        (
            "const a = JSON.^parse(b); function g() { const c = { ...a }; ^c.e } for (;;) g(), g()",
            &[LOOKUP],
        ),
    ];
    expect_advice_on_parsed_value(Advice::Fix, &again);
    let on_each_call: [(&str, &[Operation]); 2] = [
        (
            "const a = JSON.^parse(b); function g() { for (const c of [...a]) ^c.e } g(), g()",
            &[LOOKUP],
        ),
        (
            "const a = JSON.^parse(b); function g() { [...a].forEach(c => ^c.e) } g(), g()",
            &[LOOKUP],
        ),
    ];
    expect_advice_on_parsed_value(Advice::FixIfReadAgain, &on_each_call);
    let once: [(&str, &[Operation]); 1] = [(
        "const a = JSON.^parse(b); for (const c of a) { const d = { ...c }; ^d.e }",
        &[LOOKUP],
    )];
    expect_advice_on_parsed_value(Advice::ReadsOnce, &once);
}

/// It stands for a guard, and has no origin.
const GUARD: Operation = |offset| of_kind(AccessKind::Unknown, offset);
/// The same for a call that has nothing to do with the value.
const OTHER_CALL: Operation = |offset| of_kind(AccessKind::Construct, offset);

/// The advice, what is slow and the fix.
fn entry_about_parsed_value(text: &str, operations: &[Operation]) -> (Advice, String, String) {
    let program = Marked::new(text);
    let (&place, others) = program.places.split_first().expect("an origin");
    assert_eq!(others.len(), operations.len(), "{text}");
    let records = operations
        .iter()
        .zip(others)
        .map(|(it, &at)| in_loop(it(at)));
    let (guards, records): (Vec<_>, Vec<_>) =
        records.partition(|it| it.kind == AccessKind::Unknown);
    let guard = |it: AccessRecord| TypeTestRecord {
        location: it.location,
        function: it.function,
        failure: TypeTestFailure::TakesGenericPath,
        copies: 1,
        layout: ABSENT_WORD,
    };
    let guards: Vec<_> = guards.into_iter().map(guard).collect();
    let traced = |it: AccessRecord| match it.kind {
        AccessKind::Construct => it,
        _ => with_origin(it, 0),
    };
    let records: Vec<_> = records.into_iter().map(traced).collect();
    let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, place))];
    program.with_names(b"", |names| {
        let cause = guarded_causes(&records, &origins, &guards, names).remove(0);
        let slowdown = BString::from(slowdown_of(&cause, names));
        let fix = BString::from(fix_of(&cause, names));
        (cause.advice, slowdown.to_string(), fix.to_string())
    })
}

#[test]
fn field_that_stays_is_converted_before_the_loop() {
    let fix = |text| entry_about_parsed_value(text, &[OPERATOR]).2;
    assert_eq!(
        fix("const a = ^f(); for (const b of c) ^b - a.d"),
        FIX_FOR_FIELD
    );
    assert_eq!(
        fix("const { a } = ^f(); for (const b of c) ^b - a"),
        FIX_FOR_FIELD
    );
    let for_value = fix_for_operand(Topic::DataFile);
    let found = fix("const a = ^f(); for (const b of c) ^b - a");
    assert_eq!(Some(&found[..]), for_value);
}

#[test]
fn bigint_is_no_number() {
    use Advice::{Fix, FixUnlessFast};
    const COMPARISON: Operation = |offset| AccessRecord {
        kind: AccessKind::Comparison,
        ..OPERATOR(offset)
    };
    let copy = [fix_for_unknown_result().as_str(), HINT_FOR_BIGINT].concat();
    let cases: [(&str, Operation, Advice, [&str; 2]); 4] = [
        (
            "const a = ^f(); for (const b of c) ^a < 9n",
            COMPARISON,
            Fix,
            ["", FIX_FOR_BIGINT],
        ),
        (
            "const a = ^f(); for (const b of c) ^a * 9n",
            OPERATOR,
            FixUnlessFast,
            [DOUBT_ABOUT_BIGINTS, FIX_FOR_BIGINT],
        ),
        (
            "const a = ^f(); for (;;) for (const b of a) ^b.c < 9n",
            LOOKUP,
            Fix,
            ["", &copy],
        ),
        (
            "const a = ^f(); for (;;) for (const b of a) ^b.c * 9n",
            LOOKUP,
            FixUnlessFast,
            [DOUBT_ABOUT_BIGINTS, &copy],
        ),
    ];
    for (text, operation, advice, fix) in cases {
        let found = entry_about_parsed_value(text, &[operation]);
        assert_eq!((found.0, found.2), (advice, fix.concat()), "{text}");
    }
}

#[test]
fn read_costs_little_beside_a_yield_that_pauses() {
    const START_OF_GENERATOR: Operation = |offset| AccessRecord {
        kind: AccessKind::Call,
        ..FAST_READ(offset)
    };
    let text =
        "const a = JSON.^parse(b); ^function* g() { for (;;) for (const c of a) yield ^c.d }";
    let found = entry_about_parsed_value(text, &[START_OF_GENERATOR, LOOKUP]);
    assert_eq!(found.0, Advice::FixUnlessFast);
    assert!(found.2.starts_with(DOUBT_ABOUT_YIELD), "{}", found.2);
    let found = entry_about_parsed_value(text, &[FAST_READ, LOOKUP]);
    assert_eq!(found.0, Advice::Fix);
}

#[test]
fn loop_over_numbers_may_be_fast_already() {
    let cases: [(&str, &[Operation]); 11] = [
        (
            "const a = [...^f()]; for (;;) for (let i = 0; ; i++) { ^a[i]; ^a[i] + 1 }",
            &[GUARD, OPERATOR],
        ),
        ("const a = ^f(); for (;;) for (const ^b of a);", &[LOOKUP]),
        (
            "const a = [...^f()]; let t = 0; for (;;) for (const b of a) t += ^b",
            &[OPERATOR],
        ),
        (
            "const a = ^f(); for (;;) for (let i = 0; i < ^a.length; i++) ^^^a[i] + 1",
            &[LOOKUP, LOOKUP, OPERATOR, GUARD],
        ),
        (
            "const a = ^f(); for (;;) for (let i = 0; i < ^a.length; i++) c.push(a[i])",
            &[LOOKUP],
        ),
        ("const a = ^f(); for (;;) ^^a[0]", &[LOOKUP, GUARD]),
        ("const a = ^f(); for (;;) for (const b of ^a.c);", &[LOOKUP]),
        (
            "const a = ^f(), c = g(); for (;;) for (const b of a) ^b + c",
            &[OPERATOR],
        ),
        (
            "^f(); for (const b of this.c) ^b + this.d.length",
            &[OPERATOR],
        ),
        (
            "const a = [...^f()]; for (;;) for (const b of a) { c.d += ^b; ^b + 1 }",
            &[OPERATOR, OPERATOR],
        ),
        (
            "const a = [...^f()]; for (;;) for (const b of a) Math.^max(b, 1)",
            &[OPERATOR],
        ),
    ];
    for (text, operations) in cases {
        let (advice, slowdown, fix) = entry_about_parsed_value(text, operations);
        assert_eq!(advice, Advice::FixUnlessFast, "{text}");
        assert!(
            slowdown.ends_with(" may take a slow path on every iteration of a loop"),
            "{text}"
        );
        assert_eq!(fix, [DOUBT_ABOUT_NUMBERS, FIX_FOR_ELEMENTS].concat());
    }
}

#[test]
fn loop_without_a_fast_version_needs_a_copy() {
    let cases: [(&str, &[Operation]); 14] = [
        (
            "const a = ^f(); for (;;) for (const ^^b of a) ^b + 1",
            &[LOOKUP, CALL, OPERATOR],
        ),
        (
            "const a = ^f(); for (;;) for (let i = 0; i < ^a.length; i++) ^^a[i] + 1",
            &[LOOKUP, LOOKUP, OPERATOR],
        ),
        (
            "const a = ^f(); for (;;) for (let i = 0; ; i++) c.d += ^^^a[i]",
            &[LOOKUP, OPERATOR, GUARD],
        ),
        (
            "const a = [...^f()]; for (;;) for (let i = 0; ; i++) ^a[i] + 1",
            &[OPERATOR],
        ),
        (
            "const a = [...^f()]; for (;;) for (const b of a) { ^b + 1; new ^C(d) }",
            &[OPERATOR, OTHER_CALL],
        ),
        (
            "const a = [...^f()]; for (;;) for (const b of a) for (;;) ^b + 1",
            &[OPERATOR],
        ),
        (
            "const a = [...^f()]; try { for (;;) for (const b of a) ^b + 1 } catch {}",
            &[OPERATOR],
        ),
        (
            "const a = ^f(); for (;;) for (const ^b of a) ^b.c",
            &[LOOKUP, CHECK],
        ),
        (
            "const a = ^f(), c = []; for (const b of c) ^a + b",
            &[OPERATOR],
        ),
        (
            "const a = ^f(); for (;;) for (const b of a.c) ^b + a.d",
            &[OPERATOR],
        ),
        (
            "const a = ^f(); for (;;) for (const b of a) c.d += ^b",
            &[OPERATOR],
        ),
        (
            "const a = ^f(); for (;;) for (let i = 0; ; i++) ^^a[i] *= 2",
            &[LOOKUP, STORE],
        ),
        ("const a = ^f(); for (;;) for (const [^b] of a);", &[LOOKUP]),
        (
            "const a = [...^f()]; for (;;) a.forEach(b => ^b + 1)",
            &[OPERATOR],
        ),
    ];
    for (text, operations) in cases {
        let advice = entry_about_parsed_value(text, operations).0;
        assert_eq!(advice, Advice::Fix, "{text}");
    }
}

#[test]
fn steps_alone_do_not_say_that_a_copy_pays_off() {
    let condition = "Only worth it if this code runs a lot. ";
    let plain = "const a = ^f(); for (;;) for (const ^^b of a) c.push(b)";
    assert_eq!(
        entry_about_parsed_value(plain, &[LOOKUP, CALL]),
        (
            Advice::FixIfCalledOften,
            "This read does a slow lookup on every iteration of a loop".to_owned(),
            [condition, FIX_FOR_ELEMENTS].concat()
        )
    );
    for text in [
        "const a = ^f(); for (;;) for (const ^b of a) b.c",
        "const a = ^f(); for (;;) for (let i = 0; i < ^a.length; i++) a[i].c",
    ] {
        let (advice, _, fix) = entry_about_parsed_value(text, &[LOOKUP]);
        assert_eq!(advice, Advice::FixIfCalledOften, "{text}");
        assert_eq!(fix, [condition, &fix_for_unknown_result()].concat());
    }
    let text = "const a = ^f(); for (;;) for (const ^^b of a) ^'c' + b";
    let advice = entry_about_parsed_value(text, &[LOOKUP, CALL, OPERATOR]).0;
    assert_eq!(advice, Advice::FixIfReadAgain);
    let field = "const a = ^f(); for (;;) for (const ^^b of a) ^^b.c + 1";
    let (advice, slowdown, _) = entry_about_parsed_value(field, &[LOOKUP, CALL, CHECK, OPERATOR]);
    assert_eq!(advice, Advice::Fix);
    assert!(slowdown.starts_with("This read needs an extra check"));
    let (advice, _, fix) = entry_about_parsed_value("^f(); for (const ^b of a.c);", &[CALL]);
    let about_callee = fix_for(Topic::Cause(UnprovenCause::UnknownCallee));
    assert_eq!(advice, Advice::LeaveToRuntime);
    assert!(fix.ends_with(about_callee), "{fix}");
    let once = "const a = ^f(); for (const ^^b of a) ^b + 1";
    let advice = entry_about_parsed_value(once, &[LOOKUP, CALL, OPERATOR]).0;
    assert_eq!(advice, Advice::ReadsOnce);
}

#[test]
fn read_beside_an_inner_loop_may_cost_little() {
    let cases: [(&str, &[Operation]); 4] = [
        ("const a = ^f(); for (;;) for (;;) ^a.b", &[LOOKUP]),
        ("^f(); export function g(a) { for (;;) ^a.b }", &[LOOKUP]),
        (
            "const a = ^f(); for (;;) for (;;) ^c + ^a.b",
            &[OPERATOR, LOOKUP],
        ),
        (
            "const a = ^f(); for (;;) for (;;) { const b = ^a.b; ^b + 1 }",
            &[LOOKUP, OPERATOR],
        ),
    ];
    for (text, operations) in cases {
        assert_eq!(
            entry_about_parsed_value(text, operations),
            (
                Advice::FixUnlessFast,
                "This read may take a slow path on every iteration of a loop".to_owned(),
                [DOUBT_ABOUT_SAME_OBJECT, &fix_for_unknown_result()].concat()
            ),
            "{text}"
        );
    }
    let list = "const a = ^f(); for (;;) for (const b of a) for (const ^c of ^b.d);";
    assert_eq!(
        entry_about_parsed_value(list, &[LOOKUP, LOOKUP]),
        (
            Advice::FixUnlessFast,
            "This read does a slow lookup on every iteration of the outer loop".to_owned(),
            [DOUBT_ABOUT_INNER_LOOP, &fix_for_unknown_result()].concat()
        )
    );
    let store = "const a = ^f(); for (;;) for (;;) ^a.b = 1";
    let advice = entry_about_parsed_value(store, &[STORE]).0;
    assert_eq!(advice, Advice::FixUnlessFast);
    let of_runtime = |text| {
        judged(
            text,
            because(TypeOriginReason::PropertyRead),
            b"b",
            &[OPERATOR],
        )
    };
    assert_eq!(
        of_runtime("const a = f(); for (;;) for (;;) ^^a.b + 1").1,
        Advice::FixUnlessFast
    );
    assert_eq!(
        of_runtime("const a = f(); for (;;) ^^a.b + 1").1,
        Advice::Fix
    );
    let beside_method =
        "const a = JSON.^parse(b); function c() { ^a.d() } c(); for (;;) for (;;) { c(); ^a.b }";
    let advice = entry_about_parsed_value(beside_method, &[LOOKUP, LOOKUP]).0;
    assert_ne!(advice, Advice::LeaveToRuntime);
    let result = "^f(); function g() { for (;;); } let t = 0; for (;;) t += ^g()";
    let advice = entry_about_parsed_value(result, &[OPERATOR]).0;
    assert_eq!(advice, Advice::FixUnlessFast);

    let stays: [(&str, &[Operation]); 6] = [
        ("const a = ^f(); for (;;) for (;;) ^a.b += 1", &[LOOKUP]),
        (
            "const a = ^f(); for (;;) for (let i = 0; ; i++) if (i % 3) ^a.b",
            &[LOOKUP],
        ),
        (
            "const a = JSON.^parse(b); function c() { new ^C(d) } for (;;) for (;;) { c(); ^a.b }",
            &[OTHER_CALL, LOOKUP],
        ),
        ("const a = ^f(); for (;;) ^a.b", &[LOOKUP]),
        (
            "const a = JSON.^parse(b); for (;;) for (;;) { ^a.b; new ^C(d) }",
            &[LOOKUP, OTHER_CALL],
        ),
        (
            "const a = ^f(), b = a.b; for (;;) for (;;) ^b + 1",
            &[OPERATOR],
        ),
    ];
    for (text, operations) in stays {
        let advice = entry_about_parsed_value(text, operations).0;
        assert_eq!(advice, Advice::Fix, "{text}");
    }
}

#[test]
fn check_of_an_object_that_stays_may_cost_little() {
    let advice = |text, operations: &[Operation]| {
        let origin = because(TypeOriginReason::ChangedShape);
        judged(text, origin, b"A", operations).1
    };
    let moved: [(&str, &[Operation]); 5] = [
        (
            "const a = new A(); ^f(a); for (;;) for (let i = 0; ; i++) ^c[i] * ^a.b",
            &[OPERATOR, CHECK],
        ),
        ("const a = new A(); ^f(a); for (;;) for (;;) ^a.b", &[CHECK]),
        (
            "const a = new A(); ^f(a); for (;;) for (;;) ^a.b++",
            &[CHECK],
        ),
        (
            "const a = new A(); ^f(a); for (;;) for (;;) if (g()) ^^a.b + 1",
            &[CHECK, OPERATOR],
        ),
        (
            "const a = { b: 1 }; ^f(a); for (;;) for (;;) ^^a.b + 1",
            &[CHECK, OPERATOR],
        ),
    ];
    for (text, operations) in moved {
        assert_eq!(advice(text, operations), Advice::FixUnlessFast, "{text}");
    }
    let left: [(&str, &[Operation]); 5] = [
        ("const a = new A(); ^f(a); for (;;) ^a.b", &[CHECK]),
        (
            "const a = new A(); ^f(a); for (;;) for (;;) ^a.b",
            &[LOOKUP],
        ),
        (
            "const a = new A(); ^f(a); for (;;) for (;;) ^a.b + 1",
            &[OPERATOR],
        ),
        ("^f(); for (;;) for (const a of c) ^a.b", &[CHECK]),
        ("const a = { ...^c }; for (;;) for (;;) ^a.b", &[CHECK]),
    ];
    for (text, operations) in left {
        assert_eq!(advice(text, operations), Advice::Fix, "{text}");
    }
}

#[test]
fn operator_that_gets_each_element_once_is_like_a_conversion() {
    let advice = |text| {
        let program = Marked::new(text);
        let records = [FAST_READ(program.places[0]), OPERATOR(program.places[1])];
        program.causes(b"", &records.map(in_loop), &[])[0].advice
    };
    let once = "for (const ^a of b.map(c)) ^a + 1";
    assert_eq!(advice(once), Advice::FixIfReadAgain);
    let again = "const b = []; for (;;) for (const ^a of b) t += ^a";
    assert_eq!(advice(again), Advice::Fix);
}

#[test]
fn operation_in_an_outer_loop_may_cost_little() {
    let parsed = |body: &str, operations: &[Operation]| {
        let text = format!("const a = JSON.^parse(e); for (const c of d) {{ {body} }}");
        entry_about_parsed_value(&text, operations)
    };
    let (advice, slowdown, fix) = parsed("const b = ^a.b; for (;;) b + 1", &[LOOKUP]);
    assert_eq!(advice, Advice::FixUnlessFast);
    assert!(slowdown.ends_with("of the outer loop"), "{slowdown}");
    assert!(fix.starts_with(DOUBT_ABOUT_INNER_LOOP), "{fix}");
    let (advice, slowdown, _) = parsed("for (;;); ^c * ^a.b", &[OPERATOR, LOOKUP]);
    assert_eq!(advice, Advice::FixUnlessFast);
    assert!(slowdown.ends_with("of the outer loop"), "{slowdown}");
    let inside = parsed("const b = ^a.b; for (;;) ^b + 1", &[LOOKUP, OPERATOR]);
    assert_eq!(inside.0, Advice::Fix);
    let in_third = "for (;;) { const b = ^a.b; for (;;) ^b + 1 }";
    assert_eq!(parsed(in_third, &[LOOKUP, OPERATOR]).0, Advice::Fix);

    let shapes = |text, operations: &[Operation]| {
        let origin = because(TypeOriginReason::ManyShapes);
        judged(text, origin, b"a", operations).1
    };
    let outside = "^a; for (;;) { ^b.c; for (;;); }";
    assert_eq!(shapes(outside, &[LOOKUP]), Advice::FixUnlessFast);
    let both = "^a; for (;;) { ^b.c; for (;;) ^b.d }";
    assert_eq!(shapes(both, &[LOOKUP, CHECK]), Advice::Fix);
    let call = "^a; for (;;) { ^b(); for (;;); }";
    assert_eq!(shapes(call, &[CALL]), Advice::Fix);
}

#[test]
fn read_behind_a_condition_costs_little_in_a_loop_that_is_compiled_twice() {
    const FAST_READ: Operation = |offset| AccessRecord {
        level: KnowledgeLevel::Proven,
        cost: AccessCost::Free,
        ..LOOKUP(offset)
    };
    const HAS: Operation = |offset| of_kind(AccessKind::Has, offset);
    let advice = |body: &str, operations: &[Operation]| {
        let text = format!("const a = JSON.^parse(e), c = []; let t = 0; for (;;) {body}");
        entry_about_parsed_value(&text, operations).0
    };
    let twice: [(&str, &[Operation]); 5] = [
        (
            "for (;;) { ^a.b; if (t++) ^^a.c + 1 }",
            &[LOOKUP, LOOKUP, OPERATOR],
        ),
        ("for (;;) if (t++) ^a.b; else ^a.c", &[LOOKUP, LOOKUP]),
        ("for (const ^d of c) if (d) ^a.b", &[FAST_READ, LOOKUP]),
        ("for (const ^d of c) if (d) ^a.b = d", &[FAST_READ, STORE]),
        ("for (;; t++) if (^c[t * 2]) ^a.b", &[FAST_READ, LOOKUP]),
    ];
    for (body, operations) in twice {
        assert_eq!(advice(body, operations), Advice::FixUnlessFast, "{body}");
    }
    let once: [(&str, &[Operation]); 6] = [
        ("for (const d of c) if (d) ^a.b", &[LOOKUP]),
        ("for (;;) { ^c.d; if (t++) ^a.b }", &[FAST_READ, LOOKUP]),
        (
            "{ for (;;) ^a.b; for (;;) if (t++) ^a.b }",
            &[LOOKUP, LOOKUP],
        ),
        (
            "for (;;) if (t++) { ^a.b; ^a.c; for (;;); }",
            &[LOOKUP, LOOKUP],
        ),
        (
            "for (;;) if (t++) ^'b' in a && ^a.b, ^a.c",
            &[HAS, LOOKUP, LOOKUP],
        ),
        (
            "for (const ^d of c) if (d) new ^C(d), ^a.b",
            &[FAST_READ, OTHER_CALL, LOOKUP],
        ),
    ];
    for (body, operations) in once {
        assert_eq!(advice(body, operations), Advice::Fix, "{body}");
    }
}

#[test]
fn list_of_lists_is_converted_row_by_row() {
    let cases: [(&str, &[Operation]); 3] = [
        (
            "const a = ^f(); for (;;) for (const ^^b of a) for (const ^c of b);",
            &[LOOKUP, CALL, LOOKUP],
        ),
        (
            "const a = ^f(); for (;;) for (const b of a) for (let i = 0; ; i++) ^^b[i]",
            &[LOOKUP, GUARD],
        ),
        (
            "const a = ^f(); let t = 0; for (;;) for (let i = 0; ; i++) t += ^a[i][i]",
            &[OPERATOR],
        ),
    ];
    for (text, operations) in cases {
        let fix = entry_about_parsed_value(text, operations).2;
        assert!(fix.ends_with(FIX_FOR_INNER_LISTS), "{text}");
    }
    let pairs = "const a = ^f(); for (;;) for (const ^^b of a) b[0] * b[1]";
    let fix = entry_about_parsed_value(pairs, &[LOOKUP, CALL]).2;
    assert!(fix.ends_with(&fix_for_unknown_result()));
}

#[test]
fn copy_of_a_table_has_to_look_up_names_too() {
    use Advice::{Fix, FixIfCalledOften, FixIfReadAgain, Optional};
    let cases: [(&str, &[Operation], _, _); 7] = [
        (
            "for (;;) for (const b of c) ^a[b]",
            &[LOOKUP],
            FixIfCalledOften,
            FIX_FOR_UNKNOWN_KEY,
        ),
        (
            "for (;;) for (const b of c) t += ^^a[^b].d",
            &[LOOKUP, OPERATOR, LOOKUP],
            FixIfCalledOften,
            FIX_FOR_UNKNOWN_KEY,
        ),
        (
            "for (;;) c.forEach(b => t += ^a[b])",
            &[OPERATOR],
            FixIfCalledOften,
            FIX_FOR_UNKNOWN_KEY,
        ),
        (
            "for (;;) for (let i = 0; ; i++) t += ^a['b' + i]",
            &[OPERATOR],
            Optional,
            FIX_FOR_NAME,
        ),
        (
            "for (;;) for (const b in a) ^a[b]",
            &[LOOKUP],
            Fix,
            FIX_FOR_ENTRIES,
        ),
        (
            "for (const b of c) ^a[b] + ^a.d",
            &[LOOKUP, LOOKUP],
            Fix,
            HINT_FOR_LIST,
        ),
        (
            "for (const b of c) { const d = ^a[b]; for (;;) if (t++) ^d.f }",
            &[LOOKUP, CHECK],
            FixIfReadAgain,
            HINT_FOR_LIST,
        ),
    ];
    for (text, operations, expected, ending) in cases {
        let text = format!("const a = JSON.^parse(e), c = []; let t = 0; {text}");
        let (advice, _, fix) = entry_about_parsed_value(&text, operations);
        assert_eq!(advice, expected, "{text}");
        assert!(fix.ends_with(ending), "{text}: {fix}");
    }
}

#[test]
fn call_behind_a_key_is_not_passed_over() {
    let program = Marked::new("const a = JSON.^parse(b); ^a.c; for (const d of []) a[^d].e()");
    let [parse, once, method] = program.places[..] else {
        panic!("three places");
    };
    let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, parse))];
    let records = [at_top_level(LOOKUP(once)), in_loop(LOOKUP(method))];
    let records = records.map(|it| with_origin(it, 0));
    let advice = program.causes(b"", &records, &origins)[0].advice;
    assert_eq!(advice, Advice::LeaveToRuntime);
}

#[test]
fn handler_costs_little_unless_a_throw_is_a_jump() {
    use Advice::{CostsLittle, Fix, FixIfCalledOften};
    let cases = [
        ("JSON.parse(b)", CostsLittle),
        ("await c()", CostsLittle),
        ("c(); await b", FixIfCalledOften),
        ("throw b", Fix),
    ];
    for (block, expected) in cases {
        let text = format!(
            "const a = JSON.^parse(b), c = f(); for (;;) try {{ {block} }} catch {{ ^a.d }}"
        );
        let advice = entry_about_parsed_value(&text, &[LOOKUP]).0;
        assert_eq!(advice, expected, "{text}");
        let text = format!(
            "const a = JSON.^parse(b), c = f(); \
            for (;;) try {{ {block} }} catch {{ (() => Number(^a.d))() }}"
        );
        let advice = entry_about_parsed_value(&text, &[LOOKUP]).0;
        assert_eq!(advice == CostsLittle, expected == CostsLittle, "{text}");
    }
}

#[test]
fn operator_that_converts_or_follows_a_loop_needs_no_conversion() {
    let cases: [(&str, &[Operation]); 4] = [
        ("[...^f()].map(b => ^b | 0)", &[OPERATOR]),
        ("const a = ^f(); for (;;) g(^a >>> 0)", &[OPERATOR]),
        ("for (;;) t += ^a.^reduce(b)", &[OPERATOR]),
        ("function f() { for (;;); } for (;;) ^^f() + 1", &[OPERATOR]),
    ];
    for (text, operations) in cases {
        let program = Marked::new(text);
        let is_call = |&it: &u32| {
            let outline = program.texts.outline(ModuleId::from_word(PROGRAM));
            outline.is_some_and(|outline| outline.is_call_that_loops(it))
        };
        let [first, second] = program.places[..] else {
            panic!("{text}");
        };
        let (place, operator) = match is_call(&second) {
            true => (second, first),
            false => (first, second),
        };
        let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, place))];
        let records = [in_loop(with_origin(operations[0](operator), 0))];
        let advice = program.causes(b"", &records, &origins)[0].advice;
        assert_eq!(advice, Advice::ReadsOnce, "{text}");
    }
    let behind: [(&str, &[Operation]); 1] = [(
        "for (;;) { const c = a.^reduce(b); for (;;) ^c + 1 }",
        &[OPERATOR],
    )];
    expect_advice_on_parsed_value(Advice::Fix, &behind);
    let concat = made_by(BuiltinId::ArrayPrototypeConcat);
    let copied = |text| judged(text, &concat, b"", &[OPERATOR]).1;
    let anew = "for (;;) { const c = a.^concat(b); ^c.length + 1 }";
    assert_eq!(copied(anew), Advice::ReadsOnce);
    let kept = "const c = a.^concat(b).length; for (;;) f(^c + 1)";
    assert_eq!(copied(kept), Advice::Fix);
    let parsed_anew: [(&str, &[Operation]); 2] = [
        ("for (;;) { const b = JSON.^parse(a); ^b + 1 }", &[OPERATOR]),
        (
            "const b = () => JSON.^parse(a); for (;;) ^b() + 1",
            &[OPERATOR],
        ),
    ];
    expect_advice_on_parsed_value(Advice::ReadsOnce, &parsed_anew);
    let parsed_at_times: [(&str, &[Operation]); 3] = [
        (
            "let b; for (;;) { b ??= JSON.^parse(a); t += ^b }",
            &[OPERATOR],
        ),
        (
            "let b; for (;;) { if (!b) b = JSON.^parse(a); t += ^b }",
            &[OPERATOR],
        ),
        (
            "let b; const c = () => JSON.^parse(a); for (;;) { if (!b) b = c(); t += ^b }",
            &[OPERATOR],
        ),
    ];
    expect_advice_on_parsed_value(Advice::Fix, &parsed_at_times);
    let not_kept: [(&str, &[Operation]); 3] = [
        (
            "let b; for (;;) if (c()) { b = JSON.^parse(a); ^b + 1 }",
            &[OPERATOR],
        ),
        (
            "for (;;) { let b = 0; if (c()) b = JSON.^parse(a); ^b + 1 }",
            &[OPERATOR],
        ),
        (
            "function f(b) { if (c()) b = JSON.^parse(a); return ^b + 1 } for (;;) f(0)",
            &[OPERATOR],
        ),
    ];
    expect_advice_on_parsed_value(Advice::ReadsOnce, &not_kept);

    let untracked = |text, kind| {
        let program = Marked::new(text);
        let operator = in_loop(OPERATOR(program.places[0]));
        program.causes(b"", &[AccessRecord { kind, ..operator }], &[])[0].advice
    };
    assert_eq!(
        untracked("f(^a | 0)", AccessKind::Arithmetic),
        Advice::CostsLittle
    );
    assert_eq!(
        untracked("f(^a | 1)", AccessKind::Arithmetic),
        Advice::FixUnlessFast
    );
    assert_eq!(
        untracked("f(^+a)", AccessKind::Conversion),
        Advice::FixIfCalledOften
    );
}

#[test]
fn values_that_are_compared_for_equality_may_be_objects() {
    let equality: Operation = |offset| AccessRecord {
        kind: AccessKind::Equality,
        ..OPERATOR(offset)
    };
    let cases: [(&str, &[Operation]); 1] = [("const a = ^f(); for (;;) ^a === b", &[equality])];
    expect_advice_on_parsed_value(Advice::FixIfCalledOften, &cases);
    let fix = entry_about_parsed_value(cases[0].0, cases[0].1).2;
    assert!(fix.ends_with(FIX_FOR_EQUALITY));
    let untracked = Marked::new("a == b").causes(b"", &[in_loop(equality(0))], &[]);
    assert_eq!(untracked[0].advice, Advice::FixIfCalledOften);
}

#[test]
fn map_is_no_promise_for_a_plain_access_by_key() {
    use TypeOriginReason::ComputedName;
    let found = |text, operation: Operation| {
        let program = Marked::new(text);
        let records = [in_loop(with_origin(operation(program.places[0]), 0))];
        program.with_names(b"", |names| {
            let origins = [origin_at(ComputedName, NO_LOCATION)];
            let cause = ranked_causes(&records, &origins, names).remove(0);
            (cause.advice, change_for(&cause, names).concat())
        })
    };
    let has: Operation = |offset| of_kind(AccessKind::Has, offset);
    let delete: Operation = |offset| of_kind(AccessKind::Delete, offset);
    for (text, operation) in [("^a[b]", LOOKUP), ("^a[b] = c", STORE), ("b in ^a", has)] {
        let optional = (Advice::Optional, FIX_FOR_ACCESS_BY_KEY.to_owned());
        assert_eq!(found(text, operation), optional, "{text}");
    }
    assert_eq!(
        found("f({ ^[a]: b })", STORE),
        (Advice::Optional, FIX_FOR_KEY_IN_LITERAL.to_owned())
    );
    assert_eq!(
        found("^a[b]()", LOOKUP),
        (Advice::Fix, FIX_FOR_CALL_BY_KEY.to_owned())
    );
    assert_eq!(
        found("delete a[^b]", delete),
        (Advice::Fix, fix_for(Topic::Origin(ComputedName)).to_owned())
    );
}

#[test]
fn import_that_could_be_static_is_worth_a_warning() {
    let advice = |text| judged(text, because(TypeOriginReason::PropertyRead), b"", &[CALL]);
    assert_eq!(
        advice("const { ^a } = await import('./b'); for (;;) ^a()"),
        (Topic::DynamicImport, Advice::Fix)
    );
    for text in [
        "const { ^a } = await import(b); for (;;) ^a()",
        "c(); const { ^a } = await import('./b'); for (;;) ^a()",
    ] {
        assert_eq!(advice(text), (Topic::DynamicImport, Advice::Optional));
    }
}

#[test]
fn eval_is_the_place_to_change() {
    use TypeOriginReason::{ExposedObject, ExposedVariable};
    let program =
        Marked::new("let ^a = []; ^eval(b); a.^push(c); for (const ^d of a) ^d.e;\n^eval(f)");
    let [variable, eval, push, head, read, other] = program.places[..] else {
        panic!("six places");
    };
    let cases = [
        (
            origin_at(ExposedVariable, location(PROGRAM, variable)),
            head,
        ),
        (origin_at(ExposedObject, location(PROGRAM, variable)), read),
        (origin_at(ExposedObject, location(PROGRAM, push)), read),
        (origin_at(ExposedObject, NO_LOCATION), read),
        (
            result_of(BuiltinId::ArrayPrototypeValues, location(PROGRAM, head)),
            head,
        ),
    ];
    let origins = cases.map(|it| it.0);
    let records = (0..).zip(cases);
    let records = records.map(|(origin, it)| in_loop(with_origin(LOOKUP(it.1), origin)));
    let records: Vec<_> = records.collect();
    program.with_names(b"", |names| {
        let [cause] = &ranked_causes(&records, &origins, names)[..] else {
            panic!("one cause");
        };
        assert_eq!(
            (cause.position, cause.advice),
            (at(PROGRAM, eval), Advice::Fix)
        );
        let found = cause.first_similar_places(usize::MAX);
        assert_eq!(found, at(PROGRAM, other).as_slice());
        assert_eq!(
            BString::from(fix_of(cause, names)),
            WORDING_OF_DIRECT_EVAL.fix
        );
    });
}

#[test]
fn eval_is_behind_the_classes_and_the_variables_that_it_sees() {
    use TypeOriginReason::{ExposedObject, ExposedVariable, PropertyRead};
    let program = Marked::new(
        "class ^A {} const B = ^class {}; let c = 1; function d() {} ^eval(e); ^c + 1; ^d(); ^f.g",
    );
    let [named, unnamed, eval, variable, function, read] = program.places[..] else {
        panic!("six places");
    };
    let name = TextRange {
        offset: 0,
        length: 1,
    };
    let at_class = origin_at(ExposedObject, location(PROGRAM, named));
    let elsewhere = origin_at(ExposedObject, location(PROGRAM, read));
    let cases = [
        (TypeOriginRecord { name, ..at_class }, CHECK(read)),
        (TypeOriginRecord { name, ..elsewhere }, CHECK(read)),
        (
            origin_at(ExposedObject, location(PROGRAM, unnamed)),
            CHECK(read),
        ),
        (
            origin_at(PropertyRead, location(PROGRAM, variable)),
            OPERATOR(variable),
        ),
        (origin_at(ExposedVariable, NO_LOCATION), CALL(function)),
    ];
    let origins = cases.map(|it| it.0);
    let records = (0..).zip(cases);
    let records = records.map(|(origin, it)| in_loop(with_origin(it.1, origin)));
    let causes = program.causes(b"A", &records.collect::<Vec<_>>(), &origins);
    let places: Vec<_> = causes.iter().map(|it| it.position).collect();
    assert_eq!(places, [at(PROGRAM, eval)]);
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
    let cases: [(&str, &[Operation], _); 15] = [
        ("function f() { ^a } for (;;) setTimeout(f)", &[], EachCall),
        ("function f() { ^a } for (;;) f.call(b)", &[], EachCall),
        (
            "function f() { ^a } function g() { setTimeout(f) } for (;;) g()",
            &[],
            EachCall,
        ),
        (
            "function f() { setTimeout(() => ^a) } for (;;) f()",
            &[],
            EachCall,
        ),
        (
            "b.forEach(() => { setTimeout(() => ^a); ^c.d })",
            &[looped],
            EachCall,
        ),
        ("class A { b = ^a } for (;;) new A()", &[], Once),
        ("class A { b = ^a } for (;;) ^new A()", &[CALL], EachCall),
        ("await b; class ^A extends B {}", &[], EachCall),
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
    use TypeOriginReason::{ExposedVariable, OtherValue};
    let program = Marked::new("const a = ^require(b); for (;;) a.^step()");
    let causes = program.causes(b"", &[in_loop(CALL(program.places[1]))], &[]);
    assert_eq!(
        (causes[0].topic, causes[0].position),
        (Topic::DynamicImport, at(PROGRAM, program.places[0]))
    );
    let cases = [
        "const ^f = ^require(b); for (const c of f.d()) ^c.e",
        "const ^f = ^import.meta.require(b); for (const c of f.d()) ^c.e",
        "^let f; try { f = ^require(b) } catch {} for (const c of f.d()) ^c.e",
        "^function f() { return ^require(b) } for (const c of g.d()) ^c.e",
    ];
    for (text, reason) in cases
        .iter()
        .flat_map(|it| [(it, ExposedVariable), (it, OtherValue)])
    {
        let read: Operations<'_> = &[(LOOPED_LOOKUP, 2, Some(0))];
        let found = first_entry(text, &[(reason, "", Some(0))], read);
        let expected = (Topic::DynamicImport, Advice::Optional, 1);
        assert_eq!((found.0, found.1, found.2), expected, "{text}");
    }
}

#[test]
fn module_of_the_runtime_is_a_built_in_value() {
    use TypeOriginReason::{BuiltinProperty, ExposedObject, ExposedVariable, MissingField};
    let unknown_callee = Topic::Cause(UnprovenCause::UnknownCallee);
    let cases = [
        ("import a from 'node:a'; $b; ^a.c()", unknown_callee),
        ("const a = require('node:fs'); $b; ^a.c()", unknown_callee),
        (
            "import a from 'node:a'; $b; ^a.c",
            Topic::Origin(BuiltinProperty),
        ),
    ];
    for (text, topic) in cases {
        for reason in [ExposedObject, ExposedVariable, MissingField] {
            let found = [LOOKUP, CHECK].map(|it| judged(text, because(reason), b"", &[it]).0);
            assert_eq!(found, [topic; 2], "{text} {reason:?}");
        }
    }
    let found = judged(
        "import a from 'a'; $b; ^a.c",
        because(MissingField),
        b"",
        &[LOOKUP],
    );
    assert_eq!(found, (Topic::Origin(MissingField), Advice::Fix));
}

#[test]
fn class_is_up_to_its_author() {
    use TypeOriginReason::{ChangedShape, ManyShapes, MissingField};
    const ORDER_OF_PACKAGE: u32 = 2;
    let found = |reason, place, layout| {
        let read = in_loop(with_origin(checked(PROGRAM, 9), 0));
        let origins = [origin_at(reason, location(PROGRAM, place))];
        ReportFixture::new(ResultRecords::default()).with_input(|input| {
            let (names, records) = (Names::new(input), [AccessRecord { layout, ..read }]);
            let cause = ranked_causes(&records, &origins, names).remove(0);
            (cause.advice, BString::from(fix_of(&cause, names)))
        })
    };
    for reason in [ChangedShape, ManyShapes, MissingField] {
        assert_eq!(found(reason, 9, ITEM).0, Advice::Fix);
        let fix = "Nothing to fix. The class belongs to Bun";
        assert_eq!(
            found(reason, 9, ORDER),
            (Advice::LeaveToRuntime, fix.into())
        );
        let (advice, fix) = found(reason, 9, ORDER_OF_PACKAGE);
        assert_eq!(advice, Advice::LeaveToPackage);
        assert!(fix.starts_with(b"Only the author of 'b' can"), "{fix}");
    }
    assert_eq!(found(ChangedShape, 0, ORDER_OF_PACKAGE).0, Advice::Fix);
}

#[test]
fn call_in_a_package_is_not_for_the_reader_to_change() {
    let call = AccessRecord {
        kind: AccessKind::Call,
        ..by_name(DEPENDENCY, 0, UnprovenCause::UnknownCallee)
    };
    let fix = ReportFixture::new(ResultRecords::default()).with_input(|input| {
        let names = Names::new(input);
        BString::from(fix_of(&ranked_causes(&[call], &[], names)[0], names))
    });
    let expected = "Nothing to fix in your code. This call is in the package 'b'";
    assert_eq!(fix, expected);
}

#[test]
fn variable_that_unseen_code_fills_is_no_warning() {
    let reason = TypeOriginReason::ExposedVariable;
    let found = judged("let $a; for (;;) $a.b", because(reason), b"a", &[LOOKUP]);
    assert_eq!(found, (Topic::Origin(reason), Advice::FixIfCalledOften));
}

#[test]
fn list_of_a_loop_may_be_a_string() {
    let reason = TypeOriginReason::OtherValue;
    let found = judged("for (^const a of b) ^a.c", because(reason), b"", &[LOOKUP]);
    assert_eq!(found.0, Topic::Cause(UnprovenCause::UnknownObject));
}

#[test]
fn only_some_calls_can_be_written_out() {
    use BuiltinId::{ArrayPrototypeJoin, ArrayPrototypePop};
    use TypeOriginReason::{CallResult, CheckedResult};
    let of_builtin = |builtin| {
        let origin = |location| TypeOriginRecord {
            reason: CheckedResult,
            ..result_of(builtin, location)
        };
        judged("$a; $b.c", origin, b"", &[CHECK])
    };
    let topic = Topic::Origin(CheckedResult);
    assert_eq!(of_builtin(ArrayPrototypePop), (topic, Advice::Optional));
    assert_eq!(of_builtin(ArrayPrototypeJoin), (topic, Advice::CostsLittle));
    let topic_of = |name| judged("^a(); $b.c", because(CheckedResult), name, &[CHECK]).0;
    assert_eq!(topic_of(b""), Topic::Origin(CallResult));
    assert_eq!(topic_of(b"a"), Topic::Origin(CallResult));
    assert_eq!(topic_of(b"helper"), topic);
    let text = "const b = ^a(); for (;;) ^b.c";
    let advice = |reason| judged(text, because(reason), b"", &[LOOKUP]).1;
    assert_eq!(advice(CallResult), Advice::Fix);
    assert_eq!(advice(CheckedResult), Advice::FixIfCalledOften);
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
            "const ^a = new A(); for (;;) ^b.c; ^eval(d); console.log(a)",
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
fn field_tells_the_type_that_declares_it_twice() {
    let text = "interface A { f: 1 } interface A { f: 1 } ^0; let g: A; for (;;) ^a.f; throw ^g";
    let origins: Origins<'_> = &[(TypeOriginReason::ExposedObject, "", Some(0))];
    let found = first_entry(text, origins, &[(LOOPED_CHECK, 1, Some(0))]);
    assert_eq!((found.1, found.2), (Advice::Fix, 2));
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

type Origins<'a> = &'a [(TypeOriginReason, &'a str, Option<usize>)];
type Operations<'a> = &'a [(Operation, usize, Option<u32>)];

const ONCE: fn(AccessRecord) -> AccessRecord = at_top_level;
const LOOKUP_ONCE: Operation = |offset| ONCE(LOOKUP(offset));
const CALL_ONCE: Operation = |offset| ONCE(CALL(offset));
const LOOPED_CALL: Operation = |offset| in_loop(CALL(offset));
const LOOPED_CHECK: Operation = |offset| in_loop(CHECK(offset));
const LOOPED_LOOKUP: Operation = |offset| in_loop(LOOKUP(offset));
const LOOPED_LOOKUP_IN_ITEM: Operation = |offset| AccessRecord {
    layout: ITEM,
    ..LOOPED_LOOKUP(offset)
};
const FAST_READ_OF_ITEM: Operation = |offset| AccessRecord {
    layout: ITEM,
    ..FAST_READ(offset)
};

/// An origin has a name that `Item` starts with. An operation has the index of its origin, and both that of their place.
/// The names from `a` to `e` aren't global.
fn first_entry(
    text: &str,
    origins: Origins<'_>,
    operations: Operations<'_>,
) -> (Topic, Advice, usize, String) {
    let program = Marked::new(&format!("{{ let a, b, c, d, e; {{ {text} }} }}"));
    let origins = origins.iter().map(|&(reason, name, place)| {
        let place = place.map_or(NO_LOCATION, |it| location(PROGRAM, program.places[it]));
        named(origin_at(reason, place), name.as_bytes())
    });
    let records = operations.iter().map(|&(operation, place, origin)| {
        with_origin(
            operation(program.places[place]),
            origin.unwrap_or(ABSENT_WORD),
        )
    });
    let (origins, records): (Vec<_>, Vec<_>) = (origins.collect(), records.collect());
    program.with_names(b"Item", |names| {
        let cause = ranked_causes(&records, &origins, names).remove(0);
        let place = (program.places.iter()).position(|&it| at(PROGRAM, it) == cause.position);
        let fix = BString::from(fix_of(&cause, names)).to_string();
        (cause.topic, cause.advice, place.expect("a place"), fix)
    })
}

#[test]
fn slow_call_of_a_bound_function_is_due_to_bind() {
    use Advice::{CostsLittle, Fix, FixIfCalledOften, FixUnlessFast};
    use TypeOriginReason::{BuiltinProperty, CallResult, PropertyRead};
    let method: Origins<'_> = &[(PropertyRead, "", Some(1))];
    let unseen: Origins<'_> = &[(CallResult, "", Some(1))];
    let list: Origins<'_> = &[(BuiltinProperty, "", None), (PropertyRead, "", Some(1))];
    let call: Operations<'_> = &[(LOOPED_CALL, 1, None)];
    let cases: [(&str, Origins<'_>, Operations<'_>, Advice); 16] = [
        ("const a = b.has.^bind(b); for (;;) ^a(1)", &[], call, Fix),
        (
            "const a = { c: function () { for (;;); }.^bind(b) }; for (;;) a.^c()",
            &[],
            call,
            FixUnlessFast,
        ),
        (
            "const a = { c: Math.abs.^bind(Math) }; for (;;) a.^c(1)",
            &[],
            call,
            Fix,
        ),
        (
            "function g() {} const a = g.^bind(b); for (;;) ^a(1)",
            &[],
            call,
            Fix,
        ),
        (
            "const a = A.prototype.has.^bind(b); for (;;) ^a(1)",
            &[],
            call,
            Fix,
        ),
        (
            "const a = { c: Date.now.^bind(Date) }; for (;;) a.^c()",
            &[],
            call,
            Fix,
        ),
        (
            "const a = Date.now.^bind(Date); for (;;) ^a()",
            &[],
            call,
            FixUnlessFast,
        ),
        (
            "function g() { for (;;); } const a = { c: g.^bind(b) }; for (;;) a.^c()",
            &[],
            call,
            FixUnlessFast,
        ),
        (
            "const a = b.has.^bind(b); for (;;) { ^a(1); for (;;); }",
            &[],
            call,
            FixUnlessFast,
        ),
        (
            "const a = b.has.^bind(b); h = () => ^a(1)",
            &[],
            &[(CALL, 1, None)],
            FixIfCalledOften,
        ),
        (
            "a.push(b.c.^bind(^b), b.has.bind(b)); for (const d of a) ^d()",
            &[(CallResult, "", Some(0))],
            &[(LOOPED_CALL, 2, Some(0))],
            FixUnlessFast,
        ),
        (
            "class Item { size = Math.abs.^bind(Math) } for (;;) ^a.^size(1)",
            &[],
            &[(FAST_READ_OF_ITEM, 1, None), (LOOPED_CALL, 2, None)],
            Fix,
        ),
        (
            "const a = b.has.^bind(b); for (;;) ^c.^filter(a)",
            list,
            &[(LOOPED_LOOKUP, 1, Some(0)), (LOOPED_CALL, 2, Some(1))],
            Fix,
        ),
        (
            "const a = { c: b?.().d.^bind(this) }, e = ^f(); for (;;) a.^c(); g = ^h.i.bind(h)",
            unseen,
            &[(LOOKUP_ONCE, 3, Some(0)), (LOOPED_CALL, 2, None)],
            Fix,
        ),
        (
            "for (;;) a.push(b.c.^bind(b), ^f())",
            unseen,
            &[(LOOPED_CALL, 0, Some(0))],
            Fix,
        ),
        (
            "h = () => b.c.^bind(b); ^f()",
            unseen,
            &[(CALL, 0, Some(0))],
            CostsLittle,
        ),
    ];
    for (text, origins, operations, advice) in cases {
        let (topic, found, place, _) = first_entry(text, origins, operations);
        let expected = (Topic::BoundFunction, advice, 0);
        assert_eq!((topic, found, place), expected, "{text}");
    }
    let text = "^0; a.push(^b.has.^bind(b)); for (const c of a) ^c(1)";
    let found = first_entry(text, method, &[(LOOPED_CALL, 3, Some(0))]);
    assert_eq!((found.0, found.1, found.2), (Topic::BoundFunction, Fix, 2));

    let others: [(&str, Operations<'_>); 6] = [
        (
            "const a = ^b.has.bind(b), c = ^f(); for (;;) ^a(1)",
            &[(LOOKUP_ONCE, 0, Some(0)), (LOOPED_CALL, 2, Some(0))],
        ),
        (
            "const a = b.has.bind(b); for (;;) ^c.d(^f()).^filter(a)",
            &[(LOOPED_CALL, 2, Some(0))],
        ),
        (
            "for (;;) a = ^b.c(^f()), ^d.^bind(1)",
            &[(LOOPED_LOOKUP, 2, Some(0)), (LOOPED_CALL, 3, Some(0))],
        ),
        (
            "^0, ^f(); for (;;) a = ^b.^bind(1)",
            &[(LOOPED_LOOKUP, 2, Some(0)), (LOOPED_CALL, 3, Some(0))],
        ),
        (
            "^0, ^f(); for (;;) a.^bind(null).run()",
            &[(LOOPED_CALL, 2, Some(0))],
        ),
        (
            "class A { size = ^Math.abs.bind(Math) } ^f(); for (;;) ^a.^size(1)",
            &[(FAST_READ_OF_ITEM, 2, None), (LOOPED_CALL, 3, None)],
        ),
    ];
    for (text, operations) in others {
        let topic = first_entry(text, unseen, operations).0;
        assert_ne!(topic, Topic::BoundFunction, "{text}");
    }
}

#[test]
fn result_of_a_bound_function_is_unknown_due_to_bind() {
    let cases = [
        ("g", "for (;;) ^d += a.^c()", 1),
        ("b.has", "for (;;) ^d += a.^c()", 1),
        ("b.h", "for (;;) ^d += a.^c()", 2),
        ("g", "for (;;) { for (;;) ^d += e; e = a.^c() }", 2),
    ];
    for (function, code, entries) in cases {
        let program = Marked::new(&format!(
            "{{ let b, d, e; function g() {{}} const a = {{ c: {function}.bind(b) }}; {code} }}"
        ));
        let call = location(PROGRAM, program.places[1]);
        let origins = [origin_at(TypeOriginReason::CallResult, call)];
        let sum = with_origin(in_loop(OPERATOR(program.places[0])), 0);
        let records = [sum, LOOPED_CALL(program.places[1])];
        let found = program.with_names(b"", |names| ranked_causes(&records, &origins, names).len());
        assert_eq!(found, entries, "{function} {code}");
    }
}

#[test]
fn operator_gains_little_where_the_engine_sees_through_bind() {
    const LOOPED_OPERATOR: Operation = |offset| in_loop(OPERATOR(offset));
    let text = "function g() {} const a = ^g.^bind(b); for (;;) c += ^a(1)";
    let origins: Origins<'_> = &[(TypeOriginReason::CallResult, "", Some(1))];
    let found = first_entry(text, origins, &[(LOOPED_OPERATOR, 2, Some(0))]);
    let expected = (Topic::BoundFunction, Advice::FixUnlessFast, 1);
    assert_eq!((found.0, found.1, found.2), expected);
}

#[test]
fn method_of_a_new_object_is_seen_with_its_class() {
    let text = "const f = ^new A(); let g = ^f.has.^bind(f); for (;;) ^g(1)";
    let origins: Origins<'_> = &[(TypeOriginReason::CallResult, "", Some(0))];
    let (read, call) = ((LOOKUP_ONCE, 1, Some(0)), (LOOPED_CALL, 3, Some(0)));
    let found = first_entry(text, origins, &[read, call]);
    let expected = (Topic::BoundFunction, Advice::Fix, 2);
    assert_eq!((found.0, found.1, found.2), expected);
    let found = first_entry(text, origins, &[read, call, (CALL_ONCE, 0, None)]);
    assert_ne!(found.0, Topic::BoundFunction);
}

#[test]
fn object_that_bind_gets_is_reported_there() {
    use TypeOriginReason::{CallResult, ExposedObject, OutsideCaller};
    let read: Operations<'_> = &[(LOOPED_CHECK, 2, Some(0))];
    let at_class: Origins<'_> = &[(ExposedObject, "Item", Some(1))];
    let general = fix_for(Topic::BoundFunction);
    let text = "f(a.d.^bind(a)); class ^Item { d() {} } const a = new Item(); for (;;) ^b.c";
    for place in [0, 1] {
        let found = first_entry(text, &[(ExposedObject, "Item", Some(place))], read);
        assert_eq!(
            found,
            (Topic::BoundFunction, Advice::Fix, 0, general.into())
        );
    }
    let text =
        "class Item { constructor() { this.d = this.d.^bind(this) } d() {} } a.^d(); for (;;) ^b.c";
    let found = first_entry(text, at_class, read);
    let fix = FIX_FOR_REPLACED_METHOD.into();
    assert_eq!(found, (Topic::BoundFunction, Advice::Fix, 0, fix));
    let text = "function d() {} const a = d.^bind(e); ^a(new Item()); for (;;) ^b.c";
    assert_eq!(first_entry(text, at_class, read).2, 0);
    let text = "const a = { size: e.d.^bind(e) }; a.^size(1); for (;;) ^b.c; ^e.f";
    assert_eq!(first_entry(text, at_class, read).2, 0);

    let unseen = [(ExposedObject, "Item", Some(1)), (CallResult, "", Some(3))];
    let text = "f(^d.^bind(this, new Item())); for (;;) ^b.c; ^g()";
    let found = first_entry(text, &unseen, &[read[0], (LOOKUP_ONCE, 0, Some(1))]);
    assert_eq!(found.3, FIX_WHERE_OBJECTS_ARE_PASSED_ON);

    let text = "class ^Item { d() { f(function () { ^this.c }.^bind(this)) } } for (;;) ^b.c";
    let origins = [
        (ExposedObject, "Item", Some(0)),
        (OutsideCaller, "", Some(2)),
    ];
    let found = first_entry(
        text,
        &origins,
        &[(CHECK, 1, Some(1)), (LOOPED_CHECK, 3, Some(0))],
    );
    assert_eq!(
        found,
        (Topic::BoundFunction, Advice::Fix, 2, general.into())
    );

    let called: Origins<'_> = &[(OutsideCaller, "I", Some(1))];
    let text = "f(a.I.^bind(a)); class A { ^I() { ^this.c } } const a = new A()";
    let found = first_entry(text, called, read);
    let fix = [DOUBT_ABOUT_BOUND_FUNCTION, general].concat();
    assert_eq!(found, (Topic::BoundFunction, Advice::FixUnlessFast, 0, fix));
    let other_method = "f(a.d.^bind(a)); class A { d() {} ^I() { ^this.c } } const a = new A()";
    let found = first_entry(other_method, called, read);
    assert_eq!(found.0, Topic::Origin(OutsideCaller));
}

#[test]
fn methods_and_fields_of_an_exposed_object_share_its_entry() {
    use TypeOriginReason::{ExposedObject, OtherValue, OutsideCaller};
    let text = "class Item { ^I() { ^this.c += ^1 } } ^f(new Item()); ^x.c";
    let mixed: Operation = |offset| AccessRecord {
        has_other_origins: 1,
        ..in_loop(CHECK_FOR_ITEM(offset))
    };
    let place = |origin, operation, class| {
        let origins = [origin, (ExposedObject, class, Some(3))];
        first_entry(
            text,
            &origins,
            &[(operation, 1, Some(0)), (CHECK, 4, Some(1))],
        )
        .2
    };
    let (caller, value) = ((OutsideCaller, "I", Some(0)), (OtherValue, "", Some(2)));
    assert_eq!(place(caller, LOOPED_CHECK, "Item"), 3);
    assert_eq!(place(value, mixed, "Item"), 3);
    assert_eq!(place(value, mixed, "It"), 2);
    assert_eq!(place(value, LOOPED_CHECK, "Item"), 2);
}

#[test]
fn function_in_a_field_gets_the_object_as_this() {
    use TypeOriginReason::{CallResult, ExposedObject};
    let at_call: Origins<'_> = &[(ExposedObject, "Item", Some(0))];
    let read: Operations<'_> = &[(LOOPED_CHECK, 1, Some(0))];
    for text in ["a.^size(1); for (;;) ^b.c", "a.^size(); for (;;) ^b.c"] {
        let found = first_entry(text, at_call, read);
        let expected = (Advice::Fix, 0, FIX_WHERE_FUNCTION_GETS_THIS);
        assert_eq!((found.1, found.2, &found.3[..]), expected, "{text}");
    }
    let beside = first_entry("for (;;) a.^size(1), ^b.c", at_call, read);
    let fix = [DOUBT_ABOUT_FUNCTION, FIX_WHERE_FUNCTION_GETS_THIS].concat();
    assert_eq!((beside.1, beside.3), (Advice::FixUnlessFast, fix));
    for text in [
        "a.^other(d); for (;;) ^b.c",
        "Bun.^size(d); for (;;) ^b.c",
        "a.^size(new Item()); for (;;) ^b.c",
    ] {
        let operations = [read[0], (CALL_ONCE, 0, None)];
        let fix = first_entry(text, at_call, &operations).3;
        assert_eq!(fix, FIX_WHERE_OBJECTS_ARE_PASSED_ON, "{text}");
    }
    let text = "class ^Item { d() { ^this.^#e() } } for (;;) ^b.c; ^f()";
    let origins = [(ExposedObject, "Item", Some(0)), (CallResult, "", Some(4))];
    let finds: Operation = |offset| AccessRecord {
        layout: ITEM,
        ..LOOKUP(offset)
    };
    let operations = [
        (finds, 1, Some(1)),
        (CALL, 2, None),
        (LOOPED_CHECK, 3, Some(0)),
    ];
    let found = first_entry(text, &origins, &operations);
    let expected = (Advice::Fix, 2, FIX_WHERE_FUNCTION_GETS_THIS);
    assert_eq!((found.1, found.2, &found.3[..]), expected);
    let checks: Operation = |offset| in_loop(CHECK_FOR_ITEM(offset));
    let text = "^f(); for (;;) ^a.g()";
    let found = first_entry(text, &[(CallResult, "", Some(0))], &[(checks, 1, Some(0))]);
    assert_eq!(found.1, Advice::LeaveToRuntime);
}

#[test]
fn copy_does_not_pay_off_if_it_is_made_as_often_as_the_object_is_read() {
    let advice = |text: &str| {
        let last = strings::count_char(text.as_bytes(), b'^') - 1;
        let origins = [(TypeOriginReason::ExposedObject, "Item", Some(0))];
        let text = format!("const f = g(), a = new Item(); {text}");
        let calls = (0..last).map(|place| (LOOPED_CALL, place, None));
        let operations: Vec<_> = calls.chain([(LOOPED_CHECK, last, Some(0))]).collect();
        first_entry(&text, &origins, &operations).1
    };
    let as_often = [
        "for (;;) ^f(a), ^x.c",
        "for (;;) { if (t === 1) ^f(a); ^x.c }",
        "for (;;) { switch (t) { case 1: if (t) { ^f(a); break } } ^x.c }",
        "for (;;) { for (;;) ^f(a); for (;;) ^x.c }",
        "for (;;) { for (;;) if (t > 1) { ^f(a); break } ^x.c }",
        "for (;;) { if (t > 1) throw ^f(a); ^f(a); ^x.c }",
        "d.forEach(() => { ^f(a); ^x.c })",
        "function h() { ^f(a); ^x.c } h(); for (;;) h()",
        "function h() { if (t) return ^f(a); ^x.c } h(); for (;;) h()",
        "function h(d: Item) { ^f(d) } h(a); for (;;) h(a), ^x.c",
        "function h(d) { ^f(d) } h(a); for (;;) h(a), ^x.c",
    ];
    for text in as_often {
        assert_eq!(advice(text), Advice::FixUnlessFast, "{text}");
    }
    let less_often = [
        "^f(a); for (;;) ^x.c",
        "for (;;) { ^f(a); for (;;) ^x.c }",
        "for (;;) ^f(a); for (;;) for (;;) ^x.c",
        "for (;;) { if (t > 1) { ^f(a); break } ^x.c }",
        "function h() { for (;;) { if (t > 1) return ^f(a); ^x.c } } h(h)",
        "for (;;) { if (t > 1) { ^f(a); throw 1 } ^x.c }",
        "for (;;) { try { t++ } catch { for (;;) ^f(a) } ^x.c }",
        "function h() { for (;;) ^f(a) } function i() { for (;;) ^x.c } h(h); i(i)",
        "function h(d: Item) { throw ^f(d) } h(a); for (;;) h(a), ^x.c",
        "for (;;) Bun.^inspect(a), ^x.c",
    ];
    for text in less_often {
        assert_eq!(advice(text), Advice::Fix, "{text}");
    }
}

#[test]
fn what_the_engine_compiles_for_the_expected_object_still_hands_over() {
    use TypeOriginReason::ExposedObject;
    let read: Operations<'_> = &[(LOOPED_CHECK, 1, Some(0))];
    let place = |text, origin| {
        let found = first_entry(text, &[(ExposedObject, "Item", origin)], read);
        (found.1, found.2)
    };
    let emits = "a.emit(^new Item()); for (;;) ^b.c";
    assert_eq!(place(emits, None), (Advice::Fix, 0));
    let keeps = "a.set(1, ^new Item()); for (;;) ^b.c";
    assert_eq!(place(keeps, None), (Advice::FixIfCalledOften, 1));
    let elsewhere = "class ^Item {} a.emit(new Item()); for (;;) ^b.c";
    assert_eq!(place(elsewhere, Some(0)), (Advice::FixIfCalledOften, 0));

    let fast_store: Operation = |offset| AccessRecord {
        cost: AccessCost::Free,
        ..STORE(offset)
    };
    let text = "^a.d = ^new Item(); for (;;) ^b.c";
    let operations = [(fast_store, 0, None), (LOOPED_CHECK, 2, Some(0))];
    let found = first_entry(text, &[(ExposedObject, "Item", Some(0))], &operations);
    assert_eq!((found.1, found.2), (Advice::Fix, 1));
}

#[test]
fn origin_of_a_key_is_not_that_of_the_object() {
    use TypeOriginReason::{CallResult, ComputedName, ExposedObject};
    let has: Operation = |offset| AccessRecord {
        kind: AccessKind::Has,
        ..LOOPED_LOOKUP_IN_ITEM(offset)
    };
    let topic = |text, operation, origin| {
        let found = first_entry(
            text,
            &[(CallResult, "", Some(0))],
            &[(operation, 1, origin)],
        );
        (found.0, found.2)
    };
    let by_key = (Topic::Origin(ComputedName), 1);
    let text = "const a = ^f(); for (const b of c) ^b[a]";
    assert_eq!(topic(text, LOOPED_LOOKUP_IN_ITEM, Some(0)), by_key);
    assert_eq!(topic(text, LOOPED_LOOKUP_IN_ITEM, None), by_key);
    assert_ne!(topic(text, LOOPED_LOOKUP, Some(0)), by_key);
    let text = "const a = ^f(); for (const b of c) a in ^b";
    assert_eq!(topic(text, has, Some(0)), by_key);
    let text = "const a = ^f(); for (const b of c) 'a' in ^b";
    assert_ne!(topic(text, has, Some(0)), by_key);
    let text = "const a = ^f(); for (const b of c) ^a[b]";
    assert_ne!(topic(text, LOOPED_LOOKUP_IN_ITEM, Some(0)), by_key);

    let text = "class ^Item {} ^a[d] = 1; for (;;) ^b.c";
    let operations = [(STORE, 1, Some(0)), (LOOPED_CHECK, 2, Some(0))];
    let found = first_entry(text, &[(ExposedObject, "Item", Some(0))], &operations);
    let fix = [fix_for(by_key.0), HINT_FOR_NAME_OF_FIELD].concat();
    assert_eq!(found, (by_key.0, Advice::Fix, 1, fix));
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
    let without_cast = Marked::new("^b.c").causes(b"", &[read], &[]).remove(0);
    assert_eq!(without_cast.advice, Advice::CostsLittle);
}

#[test]
fn class_without_a_name_goes_by_that_of_its_variable() {
    let program = Marked::new("const A = class { constructor^() { ^f(^this) } }; for (;;) ^b.c");
    let [constructor, call, this, read] = program.places[..] else {
        panic!("four places");
    };
    let exposed = origin_at(
        TypeOriginReason::ExposedObject,
        location(PROGRAM, constructor),
    );
    let records = [CALL(call), in_loop(with_origin(CHECK(read), 0))];
    let cause = program.causes(b"", &records, &[exposed]).remove(0);
    assert_eq!(
        (cause.position, cause.advice),
        (at(PROGRAM, this), Advice::Fix)
    );
}

#[test]
fn decorator_is_one_of_the_class_itself() {
    let program = Marked::new("f(@a class {}, ^@^b class {}, @c class {}); { @d class A {} } ^e.g");
    let [class, decorator, read] = program.places[..] else {
        panic!("three places");
    };
    let helper = BuiltinId::CompilerHelpersApplyClassDecorators;
    let origins = [result_of(helper, location(PROGRAM, class))];
    let records = [in_loop(with_origin(CHECK(read), 0))];
    let cause = program.causes(b"", &records, &origins).remove(0);
    assert_eq!(
        (cause.topic, cause.position),
        (Topic::Decorator, at(PROGRAM, decorator))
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
        let found = causes[0].first_similar_places(usize::MAX);
        let found = found.iter().map(|it| it.offset);
        let expected = similar.iter().map(|&it| program.places[it]);
        assert_eq!(
            found.collect::<Vec<_>>(),
            expected.collect::<Vec<_>>(),
            "{text}"
        );
    }
}

#[test]
fn places_that_change_any_object_share_one_list() {
    let program = Marked::new(&"Object.^assign(a, b); for (;;) ^c.d;".repeat(3));
    let pairs = (0..).zip(program.places.chunks(2));
    let (origins, records): (Vec<_>, Vec<_>) = pairs
        .map(|(index, places)| {
            let place = location(PROGRAM, places[0]);
            let origin = origin_at(TypeOriginReason::ChangedShape, place);
            (origin, in_loop(with_origin(LOOKUP(places[1]), index)))
        })
        .unzip();
    let causes = program.causes(b"", &records, &origins);
    let list_of = |cause: &Cause| cause.similar_places.shared[0].clone().expect("a list");
    assert!(Arc::ptr_eq(&list_of(&causes[0]), &list_of(&causes[2])));
    let offsets = |cause: &Cause, limit| {
        let places = cause.first_similar_places(limit).into_iter();
        places.map(|it| it.offset).collect::<Vec<_>>()
    };
    let [first, _, second, _, third, _] = program.places[..] else {
        panic!("{:?}", program.places);
    };
    assert_eq!(offsets(&causes[1], 9), [first, third]);
    assert_eq!(offsets(&causes[0], 1), [second]);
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
    let program = Marked::new("^a; for (;;) { ^b; t += ^c }");
    let [origin, lookup, operator] = program.places[..] else {
        panic!("{:?}", program.places);
    };
    let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, origin))];
    let lookup = in_loop(with_origin(LOOKUP(lookup), 0));
    let operator = in_loop(with_origin(OPERATOR(operator), 0));
    let in_other_function = AccessRecord {
        function: DOUBLE,
        ..operator
    };
    let outside_loop = AccessRecord {
        loop_depth: 0,
        ..lookup
    };
    let advice = |records: [AccessRecord; 2]| program.causes(b"", &records, &origins)[0].advice;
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
            (operand, Advice::FixUnlessFast),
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
            (Advice::Fix, at(PROGRAM, 10), 0),
            (Advice::Fix, at(PROGRAM, 20), 0),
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
            "try {} catch ($a) {} try { throw d } catch { $b.c }",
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
    assert_eq!(found(CHECK), (Topic::DataFile, Advice::Fix));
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

/// The list is at the first place and its method at the second.
fn entry_about_method(text: &str, depth: fn(AccessRecord) -> AccessRecord) -> (Topic, Advice) {
    use TypeOriginReason::{BuiltinProperty, ManyFunctions};
    let program = Marked::new(text);
    let [list, method] = program.places[..] else {
        panic!("{text}");
    };
    let origins = [
        origin_at(BuiltinProperty, NO_LOCATION),
        origin_at(ManyFunctions, location(PROGRAM, method)),
    ];
    let records = [with_origin(LOOKUP(list), 0), with_origin(CALL(method), 1)];
    let causes = program.causes(b"", &records.map(depth), &origins);
    let found = (causes.iter()).find(|it| it.position == at(PROGRAM, method));
    found.map(|it| (it.topic, it.advice)).expect("a cause")
}

#[test]
fn method_of_an_unknown_list_makes_a_slow_call_for_each_element() {
    let looped = |body: &str| {
        let text = format!("function f(a) {{ {body} }} f(1); for (;;) f(2)");
        entry_about_method(&text, in_loop)
    };
    let expected = [
        ("^a.^forEach(b => b.c)", Advice::Fix),
        ("^a.^filter(b)", Advice::FixUnlessFast),
        ("^a.^forEach(b => b.c())", Advice::FixUnlessFast),
        ("^a.^forEach(b => { for (;;); })", Advice::FixUnlessFast),
        ("^a.^forEach(b => console.log(b))", Advice::CostsLittle),
    ];
    for (body, advice) in expected {
        assert_eq!(looped(body), (Topic::ListMethod, advice), "{body}");
    }
    let left = (
        Topic::Cause(UnprovenCause::UnknownCallee),
        Advice::LeaveToRuntime,
    );
    for body in [
        "^a.^sort(b)",
        "^a.^includes(b)",
        "const b = a.filter(c); ^b.^map(d)",
    ] {
        assert_eq!(looped(body), left, "{body}");
    }
    let per_call = entry_about_method("function f(a) { ^a.^map(b) } f(1); f(2)", |it| it);
    assert_eq!(per_call, (Topic::ListMethod, Advice::FixIfCalledOften));
    let once = entry_about_method("(() => ^a.^map(b))()", |it| it);
    assert_eq!(once, (Topic::ListMethod, Advice::RunsOnce));
    let many = because(TypeOriginReason::ManyFunctions);
    let own = judged("function f(a) { a.^^forEach(b) }", many, b"", &[CALL]);
    assert_eq!(own.0, Topic::Origin(TypeOriginReason::ManyFunctions));
}

#[test]
fn method_of_a_list_in_a_package_is_left_to_the_package() {
    let (program, read) = text_and_places("for (;;) ^a.b");
    let (package, method) = text_and_places("export function f(a, b) { return a.^reduce(b) }");
    let in_package = ModuleSource::new(b"b.js", package.as_bytes());
    let mut texts = SourceTexts::new(vec![
        Some(ModuleSource::new(b"a.ts", program.as_bytes())),
        Some(in_package.with_origin(ModuleOrigin::Dependency)),
    ]);
    let outlines = unlinked_outlines_of(&[program.as_bytes(), package.as_bytes()], &[]);
    texts.set_outlines(outlines, &run_serially);
    let call = location(DEPENDENCY, method[0]);
    let origins = [
        origin_at(TypeOriginReason::ManyFunctions, call),
        origin_at(TypeOriginReason::BuiltinProperty, NO_LOCATION),
    ];
    let list = method[0] - b"a.".len() as u32;
    let records = [
        with_origin(in_loop(LOOKUP(read[0])), 0),
        AccessRecord {
            location: call,
            ..with_origin(CALL(0), 0)
        },
        with_origin(unknown_object(DEPENDENCY, list), 1),
    ];
    let places = Vec::new();
    let causes = Marked { texts, places }.causes(b"", &records, &origins);
    let cause = &causes[0];
    assert_eq!(
        (cause.topic, cause.advice, cause.accesses_that_add_up),
        (Topic::ListMethod, Advice::LeaveToPackage, counts(1, 0))
    );
}

#[test]
fn access_that_says_less_about_the_fix_still_counts() {
    let text = "const a = JSON.^parse(b);
        for (;;) for (const c of a) { ^c.d; for (;;); }
        for (;;) for (const c of a) ^c.e";
    let program = Marked::new(text);
    let [place, beside_loop, plain] = program.places[..] else {
        panic!("{text}");
    };
    let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, place))];
    let records = [beside_loop, plain].map(|it| in_loop(with_origin(LOOKUP(it), 0)));
    let cause = program.causes(b"", &records, &origins).remove(0);
    let places = |all: &[SlowOperation]| all.iter().map(|it| it.position()).collect::<Vec<_>>();
    assert_eq!(places(&cause.affected), [at(PROGRAM, plain)]);
    assert_eq!(places(&cause.passed_over), [at(PROGRAM, beside_loop)]);
    assert_eq!(cause.accesses_that_add_up, counts(2, 0));
}

#[test]
fn method_that_is_passed_over_counts_if_it_may_be_an_own_function() {
    for (method, count) in [("own", 2), ("send", 1)] {
        let text = format!(
            "function own() {{}} const a = ^f(); export function g() {{ ^a.b; for (;;) ^a.^{method}() }}"
        );
        let program = Marked::new(&text);
        let [place, field, object, call] = program.places[..] else {
            panic!("{text}");
        };
        let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, place))];
        let records = [LOOKUP(field), in_loop(LOOKUP(object)), in_loop(CALL(call))];
        let causes = program.causes(b"", &records.map(|it| with_origin(it, 0)), &origins);
        assert_eq!(causes[0].accesses_that_add_up, counts(count, 0), "{text}");
    }
}

/// The origin is at the first place and the operation at the second. The value gets in at the third, if there is one.
fn wording_for(
    text: &str,
    origin: TypeOriginRecord,
    name: &[u8],
    operation: Operation,
) -> (Advice, String, String, Option<u32>) {
    let program = Marked::new(text);
    let (place, slow) = (program.places[0], program.places[1]);
    let origins = [TypeOriginRecord {
        location: location(PROGRAM, place),
        entry: (program.places.get(2)).map_or(NO_LOCATION, |&it| location(PROGRAM, it)),
        ..named(origin, name)
    }];
    let records = [in_loop(with_origin(operation(slow), 0))];
    program.with_names(name, |names| {
        let cause = ranked_causes(&records, &origins, names).remove(0);
        let message = BString::from(message_of(&cause, names)).to_string();
        let fix = BString::from(fix_of(&cause, names)).to_string();
        let call = flat_map_behind(&cause, names).map(|it| it.offset);
        (cause.advice, message, fix, call)
    })
}

#[test]
fn arguments_of_a_callback_are_fixed_where_the_list_is() {
    let outside = origin_at(TypeOriginReason::OutsideCaller, NO_LOCATION);
    let parsed = |rest: &str, operation| {
        let text = format!("const a = JSON.parse(e); {rest}");
        wording_for(&text, outside, b"", operation)
    };
    let (message, fix) = (
        WORDING_OF_ITEMS_IN_CALLBACK.unnamed,
        WORDING_OF_ITEMS_IN_CALLBACK.fix,
    );
    let warning = (Advice::Fix, message.to_owned(), fix.to_owned(), None);
    assert_eq!(
        parsed("for (;;) a.^forEach(b => ^b + 1)", OPERATOR),
        warning
    );
    assert_eq!(parsed("for (;;) a.^forEach(b => ^b.c)", LOOKUP), warning);
    let slice = parsed("for (;;) a.slice().^forEach(b => ^b.c)", LOOKUP);
    assert_eq!(slice, warning);
    for (text, operation) in [
        ("a.^forEach(b => ^b + 1)", OPERATOR),
        ("a.^forEach(b => ^b.c)", LOOKUP),
        (
            "const c = f(); for (;;) c.slice().^forEach(b => ^b.c)",
            LOOKUP,
        ),
        ("for (;;) f().^forEach(b => ^b.c)", LOOKUP),
        ("for (;;) a.^forEach(b => ^b.length)", LOOKUP),
    ] {
        assert_eq!(parsed(text, operation).0, Advice::ReadsOnce, "{text}");
    }
    let changing = parsed("const b = f(); for (;;) b.^forEach(c => ^c.d)", LOOKUP);
    assert_eq!(changing.0, Advice::FixIfUnchanged);
    let passed = parsed("function f(b) { b.^some(c => ^c.d) } f(a); f(a)", LOOKUP);
    assert_eq!(passed.0, Advice::FixIfReadAgain);
    let inner = parsed("a.^forEach(b => { for (;;) f(^b + 1) })", OPERATOR);
    assert_eq!(
        inner.1,
        topic_wording(Topic::Origin(outside.reason)).unnamed
    );

    let result = origin_at(TypeOriginReason::BuiltinResult, NO_LOCATION);
    for (around, advice) in [("", Advice::ReadsOnce), ("for (;;)", Advice::Fix)] {
        let text = format!("const a = JSON.parse(e); {around} a.^reduce((b, c) => ^b + c.d & 1)");
        assert_eq!(wording_for(&text, result, b"reduce", OPERATOR).0, advice);
    }

    let sort = result_of(BuiltinId::ArrayPrototypeSort, NO_LOCATION);
    let text = "for (;;) [...a].^sort((b, c) => ^b - c)";
    let sorted = wording_for(text, sort, b"sort", OPERATOR);
    assert_eq!((&*sorted.1, &*sorted.2), (message, FIX_FOR_ELEMENTS));
}

#[test]
fn list_that_a_method_makes_has_a_fix_of_its_own() {
    use TypeOriginReason::{OtherBuiltin, OtherValue};
    let because = |reason| origin_at(reason, NO_LOCATION);
    let text = "const a = b.flatMap(c => ^[c]); for (;;) for (const d of a) ^d.price";
    let flat = wording_for(text, because(OtherBuiltin), b"", CHECK_FOR_ITEM);
    let call = strings::index_of(text.as_bytes(), b"flatMap").map(|it| it as u32);
    assert_eq!((&*flat.2, flat.3), (FIX_FOR_FLAT_MAP, call));
    let text = "const a = [^[c]]; for (;;) for (const d of a) ^d.price";
    let mixed = wording_for(text, because(OtherBuiltin), b"", CHECK_FOR_ITEM);
    assert_eq!(mixed.2, fix_for(Topic::Origin(OtherBuiltin)));

    let value = |text: &str| wording_for(text, because(OtherValue), b"", CHECK_FOR_ITEM).2;
    let loop_over = "^1; for (;;) for (const d of a) ^d.price;";
    assert_eq!(value(&format!("{loop_over} ^[b, c]")), FIX_FOR_PAIR);
    let general = fix_for(Topic::Origin(OtherValue));
    assert_eq!(value(&format!("{loop_over} ^[b, c, e]")), general);

    let advice = |text, operations: &[Operation]| {
        let origin = |location| origin_at(OtherValue, location);
        judged(text, origin, b"", operations).1
    };
    let in_callback = "^1; for (;;) a.forEach(b => ^b.price)";
    let found = advice(in_callback, &[CHECK_FOR_ITEM]);
    assert_eq!(found, Advice::FixIfCalledOften);
    let both = "^1; for (;;) { for (const c of a) ^c.size } for (;;) a.forEach(b => ^b.price)";
    assert_eq!(advice(both, &[CHECK_FOR_ITEM; 2]), Advice::Fix);

    let map = result_of(BuiltinId::ArrayPrototypeMap, NO_LOCATION);
    let text = "const a = b.^map(c); for (;;) ^1 + a.slice(1).length";
    let mapped = wording_for(text, map, b"map", OPERATOR).2;
    assert!(mapped.ends_with(FIX_FOR_RESULT_OF_LIST_METHOD), "{mapped}");
}

#[test]
fn operator_costs_little_next_to_the_call_that_gets_its_operand() {
    let text = "const a = JSON.^parse(e); for (const b of c) ^t + a.^get(b)";
    let (advice, _, fix) = entry_about_parsed_value(text, &[OPERATOR, CALL]);
    assert_eq!(advice, Advice::FixIfCalledOften);
    assert!(fix.ends_with(HINT_FOR_LIST), "{fix}");

    let read = |text| {
        let origin = because(TypeOriginReason::PropertyRead);
        judged(text, origin, b"d", &[OPERATOR]).1
    };
    let in_callback = "for (;;) a.reduce((b, c) => ^^c.d + b)";
    assert_eq!(read(in_callback), Advice::FixUnlessFast);
    let of_floats = "for (;;) a.reduce((b, c) => ^^c.d + b, 0.5)";
    assert_eq!(read(of_floats), Advice::FixIfCalledOften);
    let in_front = "const e = ^c.d; for (;;) a.reduce(b => ^b + e)";
    assert_eq!(read(in_front), Advice::Fix);

    let reduce = made_by(BuiltinId::ArrayPrototypeReduce);
    let advice = |text| judged(text, &reduce, b"reduce", &[OPERATOR]).1;
    let each_time = "const f = g(() => a.^reduce(b)); for (;;) ^1 + f()";
    assert_eq!(advice(each_time), Advice::FixUnlessFast);
    let kept = "const c = a.^reduce(b), f = g(() => c); for (;;) ^0.5 + f()";
    assert_eq!(advice(kept), Advice::Fix);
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
    assert_eq!(
        note_with(NoteLabel::Fix, &entries[1]),
        fix.map(|it| format!("{DOUBT_ABOUT_INTEGERS}{it}"))
    );
}

#[test]
fn conversion_has_to_run_less_often_than_an_operator_that_may_get_integers() {
    const CONVERSION: Operation = |offset| AccessRecord {
        kind: AccessKind::Conversion,
        ..OPERATOR(offset)
    };
    let pays_off: [(&str, &[Operation]); 19] = [
        (
            "() => ^f(); function g(a) { ^^a.b + a.b } g(c); g(d)",
            &[FAST_READ, OPERATOR],
        ),
        (
            "() => ^f(); function g(a, b: number) { ^^a.b + b } g(c); g(d)",
            &[FAST_READ, OPERATOR],
        ),
        (
            "() => ^f(); function g(a) { for (const { ^b } of a) ^b & 1 } g(c); g(d)",
            &[FAST_READ, OPERATOR],
        ),
        (
            "() => ^f(); class A { b(c) { for (const d of c) this.e += ^^d.f } }",
            &[FAST_READ, OPERATOR],
        ),
        (
            "() => ^f(); const b = []; for (;;) b.reduce((c, d) => ^c + ^d.e, 0)",
            &[OPERATOR, FAST_READ],
        ),
        ("const a = ^f(); for (const b of c) ^b - a", &[OPERATOR]),
        ("const a = ^f(); for (;;) Math.^max(a, 1)", &[CONVERSION]),
        (
            "const a = ^f(); function g() { ^a - 1 } for (;;) g(), g()",
            &[OPERATOR],
        ),
        ("for (;;) { const a = ^f(); for (;;) ^a - 1 }", &[OPERATOR]),
        ("for (;;) { const a = ^f(); ^a + 0.5 }", &[OPERATOR]),
        (
            "let t = 0.5; for (;;) { const a = ^f(); t += ^a }",
            &[OPERATOR],
        ),
        (
            "() => ^f(); for (const a of b) ^0.5 + a.length",
            &[OPERATOR],
        ),
        (
            "for (;;) { const a = ^f(); ^a & 1; ^a + 0.5 }",
            &[OPERATOR, OPERATOR],
        ),
        ("let a; for (;;) { a ??= ^f(); ^a & 1 }", &[OPERATOR]),
        (
            "() => ^f(); function g(a) { ^^a.b & 1 } g(c); g(d)",
            &[FAST_READ, OPERATOR],
        ),
        (
            "() => ^f(); class A { b() { ^^this.c & 1 } }",
            &[FAST_READ, OPERATOR],
        ),
        (
            "() => ^f(); const b = []; for (;;) for (const a of b) ^^a.c & 1",
            &[FAST_READ, OPERATOR],
        ),
        (
            "const b = []; for (;;) for (let i = 0; ; i++) ^^^b[i] & 1",
            &[FAST_READ, OPERATOR],
        ),
        (
            "const a = [...^f()]; for (;;) a.forEach(b => ^b & 1)",
            &[OPERATOR],
        ),
    ];
    expect_advice_on_parsed_value(Advice::Fix, &pays_off);
    let depends: [(&str, &[Operation]); 14] = [
        ("const a = ^f(); for (const b of c) ^b & a", &[OPERATOR]),
        (
            "let a; function g() { ^a - 1 } for (;;) if (t++) { a = ^f(); g() }",
            &[OPERATOR],
        ),
        ("let a; for (;;) { a ??= ^f(); ^a.b - 1 }", &[OPERATOR]),
        (
            "() => ^f(); function g(a, b) { for (const ^c of a) ^c + b.d() } g(d); g(e)",
            &[FAST_READ, OPERATOR],
        ),
        ("for (;;) { const a = ^f(); ^a & 1 }", &[OPERATOR]),
        ("for (;;) { const a = ^f(); t += ^a }", &[OPERATOR]),
        (
            "const a = new Map(); a.set(1, ^f()); for (const b of c) ^a.get(b) + b",
            &[OPERATOR],
        ),
        (
            "() => ^f(); const b = []; for (const a of b) ^^a.c & 1",
            &[FAST_READ, OPERATOR],
        ),
        (
            "() => ^f(); for (;;) { const a = new A(); ^^a.b & 1 }",
            &[FAST_READ, OPERATOR],
        ),
        (
            "() => ^f(); function g(a) { ^^a.b & 1; a.b = h() } g(c); g(d)",
            &[FAST_READ, OPERATOR],
        ),
        ("for (;;) { const a = ^f(); g(^a + 1) }", &[OPERATOR]),
        (
            "() => ^f(); function g(a) { ^a.b & 1 } g(c); g(d)",
            &[OPERATOR],
        ),
        (
            "() => ^f(); const c = g(); for (const a of b) ^a.d & c",
            &[OPERATOR],
        ),
        ("() => ^f(); for (;;) b.some(a => ^a.c & 1)", &[OPERATOR]),
    ];
    expect_advice_on_parsed_value(Advice::FixUnlessFast, &depends);
    let behind_lookup: [(&str, &[Operation]); 1] = [(
        "const a = ^f(), g = () => ^a.b; for (;;) t += ^g() + g()",
        &[LOOKUP, OPERATOR],
    )];
    expect_advice_on_parsed_value(Advice::FixIfReadAgain, &behind_lookup);
    let got_once: [(&str, &[Operation]); 3] = [
        (
            "const a = [...^f()]; function g(b) { t += ^b; g(b) } for (;;) for (const c of a) g(c)",
            &[OPERATOR],
        ),
        (
            "const a = ^f(); for (const b of c) t += a ?? ^+b",
            &[OPERATOR],
        ),
        (
            "const a = { ...^f() }; for (;;) for (const b of c) ^a.d += ^b.length",
            &[FAST_READ, OPERATOR],
        ),
    ];
    expect_advice_on_parsed_value(Advice::Fix, &got_once);
    let passed_on: [(&str, &[Operation]); 2] = [
        (
            "for (const a of ^f()) g(^a.b); function g(c) { t += ^c; g(c) }",
            &[LOOKUP, OPERATOR],
        ),
        (
            "const a = ^f(); function g(b) { ^b & 1 } for (;;) g(a), g(a)",
            &[OPERATOR],
        ),
    ];
    expect_advice_on_parsed_value(Advice::FixUnlessFast, &passed_on);
    let not_about_integers: [(&str, &[Operation]); 2] = [
        ("const a = ^f(); for (;;) g(^'b' + a)", &[OPERATOR]),
        ("for (;;) { const a = ^f(); b.^slice(a) }", &[CONVERSION]),
    ];
    expect_advice_on_parsed_value(Advice::FixIfCalledOften, &not_about_integers);

    let read = |text| {
        judged(
            text,
            because(TypeOriginReason::PropertyRead),
            b"",
            &[OPERATOR],
        )
        .1
    };
    assert_eq!(read("for (const a of b) ^^a.c & 1"), Advice::FixUnlessFast);
    let in_front = "const a = ^b.c; for (const d of e) ^d.f - a";
    assert_eq!(read(in_front), Advice::Fix);
    let outside = "const a = f(), b = ^0; export const c = () => { for (const d of e) ^d + a }";
    assert_eq!(read(outside), Advice::FixUnlessFast);
    let program =
        Marked::new("const a = f(); export const c = () => { for (const d of e) ^d + ^a }");
    let records = [in_loop(with_origin(OPERATOR(program.places[0]), 0))];
    let variable = location(PROGRAM, program.places[1]);
    let origins = [origin_at(TypeOriginReason::PropertyRead, variable)];
    let advice = program.causes(b"", &records, &origins)[0].advice;
    assert_eq!(advice, Advice::Fix);

    let untracked = |text, read: Operation| {
        let program = Marked::new(text);
        let records = [OPERATOR, read].map(|it| in_loop(it(program.places[0])));
        let causes = program.causes(b"", &records, &[]);
        let topic = Topic::Cause(UnprovenCause::Untracked);
        causes
            .iter()
            .find(|it| it.topic == topic)
            .map(|it| it.advice)
    };
    let pays_off = [
        "for (;;) for (const a of b) t += ^a.c",
        "export function f(b) { let t = 0; for (const a of b) t += ^a.c }",
        "for (const a of b) ^a.c + 0.5",
        "const a = new Date(); for (const b of c) ^b.d < a",
        "export function f(a: number[], b) { for (const c of a) ^c + b }",
        "export function f(a: number[], b) { for (let i = 0; ; i++) { const c = a[i]; ^c + b } }",
    ];
    for text in pays_off {
        assert_eq!(untracked(text, FAST_READ), Some(Advice::Fix), "{text}");
    }
    let depends = [
        ("for (;;) for (const a of b) ^a.c - 1", FAST_READ),
        ("for (;;) for (const a of b) ^a.c + 1", FAST_READ),
        ("for (const a of b) t += ^a.c", FAST_READ),
        ("for (;;) t += ^f()", FAST_READ),
        ("let a = f(); for (;;) ^a++", FAST_READ),
        (
            "export function f(a: any[], b) { for (const c of a) ^c + b }",
            FAST_READ,
        ),
        ("for (;;) for (const a of b) t += ^a.c", LOOKUP),
        ("for (const a of b) ^a.c + 0.5", LOOKUP),
    ];
    for (text, read) in depends {
        let found = untracked(text, read);
        assert_eq!(found, Some(Advice::FixUnlessFast), "{text}");
    }
}

#[test]
fn value_among_own_objects_is_copied_and_not_converted() {
    let origins = [result_of(BuiltinId::JSONParse, location(PROGRAM, 0))];
    let records = [OPERATOR(LINE_2_COLUMN_14), CHECK_FOR_ITEM(LINE_2_COLUMN_14)];
    let records = records.map(|record| in_loop(with_origin(record, 0)));
    let entries = text_entries(with_origins(&records, &origins));
    assert_eq!(
        note_with(NoteLabel::Fix, &entries[1]),
        Some(fix_for_unknown_result() + HINT_FOR_INTEGERS)
    );

    let program = Marked::new("const a = [{}, ^f()]; for (const b of a) ^b.c");
    let origins = [result_of(
        BuiltinId::JSONParse,
        location(PROGRAM, program.places[0]),
    )];
    let records = [in_loop(with_origin(CHECK_FOR_ITEM(program.places[1]), 0))];
    program.with_names(b"", |names| {
        let cause = ranked_causes(&records, &origins, names).remove(0);
        assert_eq!(change_for(&cause, names)[1..], ["", HINT_FOR_INTEGERS]);
    });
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
            fix_of(&cause, names).ends_with(HINT_FOR_KEY.as_bytes())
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
        ["lost-track", "unknown"].map(|it| format!("https://bun.com/docs/compiler/explain#{it}"))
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
    let fix = fix_for_unknown_result();
    let fix_of_shape = fix_for(Topic::Origin(TypeOriginReason::ChangedShape));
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
            EntryLevel::Warning,
            fix.clone(),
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
            (NoteLabel::Fix, fix_for_unknown_result(), None,),
            (
                NoteLabel::Docs,
                "https://bun.com/docs/compiler/explain#builtin-result".to_owned(),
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
    let program = Marked::new("^a; for (;;) t += ^b");
    let operator = in_loop(with_origin(OPERATOR(program.places[1]), 0));
    let advice = |reason, place, has_other_origins| {
        let record = AccessRecord {
            has_other_origins,
            ..operator
        };
        program.causes(b"", &[record], &[origin_at(reason, place)])[0].advice
    };
    let here = location(PROGRAM, program.places[0]);
    for reason in [BuiltinResult, CallResult, OutsideCaller, PropertyRead] {
        assert_eq!(
            [advice(reason, here, 0), advice(reason, here, 1)],
            [Advice::Fix, Advice::FixIfCalledOften],
            "{reason:?}"
        );
    }
    let shared = AccessRecord {
        has_other_origins: 1,
        ..operator
    };
    let after = |builtin| program.causes(b"", &[shared], &[result_of(builtin, here)])[0].advice;
    assert_eq!(after(BuiltinId::JSONParse), Advice::Fix);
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
    use TypeOriginReason::{ChangedShape, ComputedName};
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
        shown(&[(ComputedName, 0), (ChangedShape, 1)]),
        [first, second]
    );
    assert_eq!(
        shown(&[(ComputedName, 0), (ComputedName, 1)]),
        [first, second]
    );
    assert_eq!(shown(&[(ComputedName, 0), (ChangedShape, 0)]), [first]);
    assert_eq!(
        shown(&[(ComputedName, 0), (ChangedShape, 0), (ChangedShape, 1)]),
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
            r#""level":"warn","runs":"in-loop","reason":"lost-track""#,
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
