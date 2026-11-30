use core::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};

use bun_options_types::aot_options::ExplainSet;
use bun_sema::util::SharedSort;

use super::entry::EntryLevel;
use super::format::{write_count, write_counted, write_parts};
use super::json::JsonWriter;
use super::levels::{ProgramTotals, compute_totals};
use super::message::NoteLabel;
use super::model::OriginCounts;
use super::names::Names;
use super::positions::{PathStyle, Positions, write_position_members, write_shown_position};
use super::source_texts::ModuleOrigin;
use super::summary::{write_access_counts, write_level_counts, write_speed_lines};
use super::wording::{
    DOCUMENTATION_URL, Topic, cause_code, comes_from_outside, entry_point_sentence, extra_work,
    is_optional, operation_subject, origin_code, says_more_than_cause, topic_code, topic_wording,
};
use super::{ReportEntry, ReportInput};
use crate::builtins::table::{self, BuiltinKind};
use crate::diagnostics::package_name_in;
use crate::engine::{AccessRecord, Position, TypeOriginRecord, builtin_of, position_of};
use crate::ir::generated::{AccessCost, AccessKind, TypeOriginReason, UnprovenCause};
use crate::ir::ids::{FunctionId, LayoutId, ModuleId};

const MAX_SHOWN_CAUSES: usize = 20;
const MAX_SHOWN_IN_PACKAGES: usize = 5;
const MAX_NAMED_LINES: usize = 3;
const MAX_NAMED_PACKAGES: usize = 3;
const MAX_LISTED_USES: usize = 100;

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(super) enum Frequency {
    Once,
    EachCall,
    EachIteration,
}

/// What the reader should do about an entry. The entries come in this order.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(super) enum Advice {
    Fix,
    FixIfReadAgain,
    FixIfCalledOften,
    Optional,
    LeaveToPackage,
    ReportBug,
    LeaveToRuntime,
    CostsLittle,
    RunsOnce,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) struct SlowOperation {
    pub record: AccessRecord,
    pub frequency: Frequency,
    pub is_in_program: bool,
}

impl SlowOperation {
    fn position(&self) -> Option<Position> {
        position_of(self.record.location)
    }

    fn has_other_causes(&self) -> bool {
        self.record.has_other_origins != 0
    }

    fn is(&self, class: OperationClass) -> bool {
        operation_class(self.record.kind) == Some(class)
    }

    fn is_lookup(&self) -> bool {
        self.is(OperationClass::PropertyAccess) && self.record.cost == AccessCost::ByName
    }
}

#[derive(PartialEq, Eq, Debug)]
pub(super) struct Cause {
    pub cause: UnprovenCause,
    pub topic: Topic,
    pub advice: Advice,
    /// The place to change: where the type became too wide, or else the operation itself.
    pub position: Option<Position>,
    pub is_in_package: bool,
    pub origin: Option<TypeOriginRecord>,
    /// Where the operations are, if that is another place.
    pub uses: Vec<Position>,
    /// The operations that the advice is about, the one to show first. Never empty.
    pub affected: Vec<SlowOperation>,
    /// Operations whose type is too wide for other reasons too.
    pub shared: u64,
    /// The other operations, which a change at the place speeds up.
    pub freed: OriginCounts,
    pub freed_in_loops: OriginCounts,
    pub function: Option<FunctionId>,
    pub layouts: Vec<LayoutId>,
    pub accesses: OriginCounts,
    pub calls: OriginCounts,
    pub operators: OriginCounts,
    pub in_loops: OriginCounts,
    pub cost: OriginCounts,
    pub cost_in_loops: OriginCounts,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum OperationClass {
    PropertyAccess,
    Call,
    Operator,
}

impl Cause {
    fn operations(&self) -> OriginCounts {
        OriginCounts {
            program: self.accesses.program + self.calls.program + self.operators.program,
            dependencies: self.accesses.dependencies
                + self.calls.dependencies
                + self.operators.dependencies,
        }
    }

    fn worst(&self) -> &SlowOperation {
        &self.affected[0]
    }
}

pub(super) fn operation_class(kind: AccessKind) -> Option<OperationClass> {
    match kind {
        AccessKind::Unknown => None,
        AccessKind::Read
        | AccessKind::Store
        | AccessKind::Define
        | AccessKind::Has
        | AccessKind::Delete => Some(OperationClass::PropertyAccess),
        AccessKind::Call | AccessKind::Construct => Some(OperationClass::Call),
        AccessKind::Truthiness
        | AccessKind::Equality
        | AccessKind::Arithmetic
        | AccessKind::Comparison
        | AccessKind::Conversion
        | AccessKind::TypeOf
        | AccessKind::InstanceOf
        | AccessKind::Iteration
        | AccessKind::Spread => Some(OperationClass::Operator),
    }
}

fn instructions_saved_by_types(record: &AccessRecord) -> u32 {
    match (record.kind, record.cost) {
        (_, AccessCost::Free) | (AccessKind::Unknown, _) => 0,
        (AccessKind::Call | AccessKind::Construct, AccessCost::ByName) => 13,
        (AccessKind::Call | AccessKind::Construct, _) => 0,
        (_, AccessCost::TestsSlot) => 1,
        (_, AccessCost::TestsReceiver) => 2,
        (AccessKind::Truthiness, _) => 8,
        (AccessKind::TypeOf, _) => 6,
        (AccessKind::Equality, _) => 10,
        (AccessKind::Arithmetic | AccessKind::Comparison | AccessKind::Conversion, _) => 12,
        (AccessKind::InstanceOf, _) => 20,
        (AccessKind::Iteration, _) => 40,
        (AccessKind::Spread, _) => 60,
        (
            AccessKind::Read
            | AccessKind::Store
            | AccessKind::Define
            | AccessKind::Has
            | AccessKind::Delete,
            AccessCost::ByName,
        ) => 28,
    }
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum CauseKey<'a> {
    Origin(Position, TypeOriginReason, &'a [u8]),
    Operation(UnprovenCause, Option<TypeOriginReason>, Option<Position>),
}

fn place_of(origin: &TypeOriginRecord, names: Names<'_>) -> Option<Position> {
    position_of(origin.location)
        .filter(|position| names.module_origin(position.module) != ModuleOrigin::Runtime)
}

fn frequency_of(record: &AccessRecord, names: Names<'_>) -> Frequency {
    let function = record.function_id();
    if record.loop_depth > 0 {
        Frequency::EachIteration
    } else if function.is_some_and(|function| names.is_module_body(function)) {
        Frequency::Once
    } else {
        Frequency::EachCall
    }
}

fn topic_of(cause: UnprovenCause, origin: Option<TypeOriginRecord>, names: Names<'_>) -> Topic {
    use TypeOriginReason::{BuiltinResult, CallResult, OtherBuiltin, OtherValue, PropertyRead};
    let Some(origin) = origin else {
        return Topic::Cause(cause);
    };
    let is_constructor = |id| table::entry(id).kind == BuiltinKind::Constructor;
    match origin.reason {
        PropertyRead if names.text(origin.name) == b"__proto__" => Topic::Inheritance,
        // A loop reads the `value` of what its iterator returns.
        PropertyRead if names.text(origin.name) == b"value" => {
            Topic::Cause(UnprovenCause::UnknownObject)
        }
        OtherValue if place_of(&origin, names).is_none() => Topic::Cause(cause),
        // Only a value that isn't an object has an entry point.
        BuiltinResult | CallResult | PropertyRead if position_of(origin.entry).is_some() => {
            Topic::Origin(OtherValue)
        }
        BuiltinResult if builtin_of(origin.builtin).is_some_and(is_constructor) => {
            Topic::Origin(OtherBuiltin)
        }
        reason => Topic::Origin(reason),
    }
}

fn rank_affected(cause: &mut Cause) {
    let operations = &mut cause.affected;
    // A change where the program gets a value from a package does nothing for the code of the package.
    if cause.is_in_package && operations.iter().any(|it| it.is_in_program) {
        operations.retain(|it| it.is_in_program);
    }
    // A copy frees an operation that a check costs, and takes the place of one that looks a name up.
    let is_freed_by_copy = comes_from_outside(cause.topic);
    // The head of a for...of comes before its body, and a read in the body says more.
    operations.shared_sort_unstable_by_key(|it| {
        (
            Reverse((it.frequency, it.is_in_program)),
            it.is(OperationClass::Call),
            (is_freed_by_copy && it.is_lookup(), it.has_other_causes()),
            Reverse((instructions_saved_by_types(&it.record), it.position())),
        )
    });
}

fn advice_for(cause: &Cause, names: Names<'_>) -> Advice {
    let (topic, worst) = (cause.topic, cause.worst());
    let is_about_runtime_class = topic == Topic::Origin(TypeOriginReason::ExposedObject)
        && (cause.origin).is_some_and(|origin| names.is_runtime_class(names.text(origin.name)));
    match worst.frequency {
        // A cause that the compiler didn't record is a bug of its own, wherever the operation is.
        _ if topic == Topic::Cause(UnprovenCause::Unknown) => Advice::ReportBug,
        Frequency::Once => Advice::RunsOnce,
        _ if topic == Topic::Cause(UnprovenCause::UnknownCallee) => Advice::LeaveToRuntime,
        _ if is_about_runtime_class => Advice::LeaveToRuntime,
        Frequency::EachCall if is_optional(topic) => Advice::CostsLittle,
        _ if cause.is_in_package && !worst.is_in_program => Advice::LeaveToPackage,
        _ if is_optional(topic) => Advice::Optional,
        // A copy would do the one lookup that this operation does now.
        _ if comes_from_outside(topic) && worst.is_lookup() => Advice::FixIfReadAgain,
        Frequency::EachCall => Advice::FixIfCalledOften,
        Frequency::EachIteration => Advice::Fix,
    }
}

pub(super) fn collect_causes(
    records: &[AccessRecord],
    origins: &[TypeOriginRecord],
    names: Names<'_>,
) -> Vec<Cause> {
    let mut groups = BTreeMap::new();
    for record in records {
        let saved = instructions_saved_by_types(record);
        let Some(class) = operation_class(record.kind) else {
            continue;
        };
        if saved == 0 {
            continue;
        }
        let position = position_of(record.location);
        let module_origin = match position {
            Some(position) => names.module_origin(position.module),
            None => ModuleOrigin::Program,
        };
        if module_origin == ModuleOrigin::Runtime {
            continue;
        }
        let origin = origins.get(record.origin as usize).copied();
        let origin = origin.filter(|origin| says_more_than_cause(origin.reason));
        let placed = origin.and_then(|origin| Some((origin, place_of(&origin, names)?)));
        let (key, place) = match placed {
            Some((origin, place)) => {
                let name = names.text(origin.name);
                (CauseKey::Origin(place, origin.reason, name), Some(place))
            }
            None => {
                let reason = origin.map(|origin| origin.reason);
                let key = CauseKey::Operation(record.cause, reason, position);
                (key, position)
            }
        };
        let (group, layouts, uses) = groups.entry(key).or_insert_with(|| {
            let is_package = |module| names.module_origin(module) == ModuleOrigin::Dependency;
            let cause = Cause {
                cause: record.cause,
                topic: Topic::Cause(record.cause),
                advice: Advice::RunsOnce,
                position: place,
                is_in_package: place.is_some_and(|place| is_package(place.module)),
                origin,
                uses: Vec::new(),
                affected: Vec::new(),
                shared: 0,
                freed: OriginCounts::default(),
                freed_in_loops: OriginCounts::default(),
                function: record.function_id(),
                layouts: Vec::new(),
                accesses: OriginCounts::default(),
                calls: OriginCounts::default(),
                operators: OriginCounts::default(),
                in_loops: OriginCounts::default(),
                cost: OriginCounts::default(),
                cost_in_loops: OriginCounts::default(),
            };
            (cause, BTreeSet::new(), BTreeSet::new())
        });
        group.cause = group.cause.min(record.cause);
        let counts = match class {
            OperationClass::PropertyAccess => &mut group.accesses,
            OperationClass::Call => &mut group.calls,
            OperationClass::Operator => &mut group.operators,
        };
        counts.add_for_origin(module_origin, 1);
        let saved = u64::from(saved);
        group.cost.add_for_origin(module_origin, saved);
        if record.loop_depth > 0 {
            group.in_loops.add_for_origin(module_origin, 1);
            group.cost_in_loops.add_for_origin(module_origin, saved);
        }
        if origin.is_some() && record.has_other_origins != 0 {
            group.shared += 1;
        } else {
            group.freed.add_for_origin(module_origin, 1);
            if record.loop_depth > 0 {
                group.freed_in_loops.add_for_origin(module_origin, 1);
            }
        }
        layouts.extend(record.layout_id());
        uses.extend(position.filter(|_| position != place));
        group.affected.push(SlowOperation {
            record: *record,
            frequency: frequency_of(record, names),
            is_in_program: module_origin == ModuleOrigin::Program,
        });
    }

    let mut causes: Vec<Cause> = groups
        .into_values()
        .map(|(mut cause, layouts, uses)| {
            cause.topic = topic_of(cause.cause, cause.origin, names);
            rank_affected(&mut cause);
            // Calls rank last, so a call is the worst operation only where every other one is a call too.
            if comes_from_outside(cause.topic) && cause.worst().is(OperationClass::Call) {
                cause.topic = Topic::Cause(UnprovenCause::UnknownCallee);
            }
            Cause {
                advice: advice_for(&cause, names),
                layouts: layouts.into_iter().collect(),
                uses: uses.into_iter().collect(),
                ..cause
            }
        })
        .collect();
    causes.shared_sort_unstable_by_key(|cause| {
        let operations = cause.operations();
        (
            cause.advice,
            Reverse((cause.freed_in_loops.program, cause.freed.program)),
            Reverse(cause.in_loops.program),
            Reverse(operations.program),
            Reverse(cause.cost_in_loops.program),
            Reverse(cause.cost.program),
            Reverse((cause.freed_in_loops.dependencies, cause.freed.dependencies)),
            Reverse(operations.dependencies),
            Reverse(cause.cost.dependencies),
            (cause.position.is_none(), cause.position, cause.cause),
        )
    });
    causes
}

#[optimize(size)]
fn causes_of(input: &ReportInput<'_>) -> Vec<Cause> {
    let engine = input.engine;
    collect_causes(engine.accesses(), engine.type_origins(), Names::new(input))
}

fn function_name<'a>(cause: &Cause, names: Names<'a>) -> &'a [u8] {
    let function = cause.function.filter(|_| cause.uses.is_empty());
    function.map_or(&[][..], |function| names.function_name(function))
}

fn type_names<'a>(cause: &Cause, names: Names<'a>) -> Vec<&'a [u8]> {
    let mut seen = BTreeSet::new();
    cause
        .layouts
        .iter()
        .map(|&layout| names.layout_name(layout))
        .filter(|&name| !name.is_empty() && seen.insert(name))
        .collect()
}

/// A built-in that the program doesn't call by its name has no name here.
fn origin_name(origin: &TypeOriginRecord, names: Names<'_>) -> Vec<u8> {
    let Some(builtin) = builtin_of(origin.builtin) else {
        return match names.text(origin.name) {
            b"" => Vec::new(),
            name => [b"'", name, b"'"].concat(),
        };
    };
    let text = table::text_of(builtin);
    match text.starts_with('%') || table::is_symbol_name(table::entry(builtin).name) {
        true => Vec::new(),
        false => [text.as_bytes(), b"()"].concat(),
    }
}

fn message_of(cause: &Cause, names: Names<'_>) -> Vec<u8> {
    let named = (cause.origin).filter(|origin| cause.topic == Topic::Origin(origin.reason));
    let name = named.map(|origin| origin_name(&origin, names));
    topic_wording(cause.topic).message(&name.unwrap_or_default())
}

fn package_of<'a>(cause: &Cause, names: Names<'a>) -> &'a [u8] {
    let path = (cause.position).map_or(&[][..], |position| names.module_path(position.module));
    package_name_in(path).unwrap_or(path)
}

fn fix_of(cause: &Cause, names: Names<'_>) -> Vec<u8> {
    let fix = topic_wording(cause.topic).fix.as_bytes();
    let package = package_of(cause, names);
    let condition: &[u8] = match cause.advice {
        Advice::RunsOnce => return b"Nothing to fix. This runs once".to_vec(),
        Advice::CostsLittle => return b"Nothing to fix. It costs little outside a loop".to_vec(),
        Advice::LeaveToRuntime if cause.topic != Topic::Cause(UnprovenCause::UnknownCallee) => {
            return b"Nothing to fix. The class belongs to Bun".to_vec();
        }
        Advice::LeaveToRuntime | Advice::ReportBug => return fix.to_vec(),
        Advice::LeaveToPackage => {
            let author: &[u8] = b"Only the author of '";
            return [author, package, b"' can change this. ", fix].concat();
        }
        Advice::Fix => b"",
        Advice::FixIfReadAgain => b"Only worth it if you read each value more than once. ",
        Advice::FixIfCalledOften => b"Only worth it if this code runs a lot. ",
        Advice::Optional => b"Optional, and only worth it if this loop runs a lot. ",
    };
    let mut text = [condition, fix].concat();
    if cause.is_in_package {
        write_parts(&mut text, &[b". This line is in the package '", package]);
        text.extend_from_slice(b"', so do that where your code gets the value");
    }
    text
}

fn documentation_url(cause: &Cause) -> Vec<u8> {
    [DOCUMENTATION_URL, topic_code(cause.topic).as_bytes()].concat()
}

fn level_of(cause: &Cause) -> EntryLevel {
    match cause.advice {
        Advice::Fix => EntryLevel::Warning,
        _ => EntryLevel::Note,
    }
}

fn slowdown_of(operation: &SlowOperation, names: Names<'_>) -> Vec<u8> {
    let record = &operation.record;
    let subject = operation_subject(record.kind).as_bytes();
    let work = extra_work(record.kind, record.cost).as_bytes();
    let mut text = [subject, b" ", work].concat();
    match operation.frequency {
        Frequency::Once => text.extend_from_slice(b" once"),
        Frequency::EachCall => {
            let function = record.function_id();
            match function.map_or(&[][..], |function| names.function_name(function)) {
                b"" => text.extend_from_slice(b" every time this code runs"),
                name => write_parts(&mut text, &[b" on every call of ", name, b"()"]),
            }
        }
        Frequency::EachIteration => text.extend_from_slice(b" on every iteration of a loop"),
    }
    text
}

/// In a file whose text is gone, each place counts as a line.
fn line_of(position: Position, positions: &mut Positions<'_>) -> (ModuleId, u32) {
    let line = positions.locator.line(position);
    (position.module, line.unwrap_or(position.offset))
}

/// One place on each line that the entry doesn't show, those in loops first.
fn other_slow_lines(cause: &Cause, positions: &mut Positions<'_>) -> Vec<Position> {
    let repeated = (cause.affected.iter()).filter(|it| it.frequency != Frequency::Once);
    let mut places: Vec<(Reverse<Frequency>, Position)> = repeated
        .filter_map(|it| Some((Reverse(it.frequency), it.position()?)))
        .collect();
    places.shared_sort_unstable();
    let shown = [cause.position, cause.worst().position()].into_iter();
    let mut seen: BTreeSet<_> = (shown.flatten())
        .map(|position| line_of(position, positions))
        .collect();
    let mut named = Vec::new();
    for (_, position) in places {
        let is_new = seen.insert(line_of(position, positions));
        if is_new && positions.resolve(position).is_some() {
            named.push(position);
        }
    }
    named
}

fn write_other_slow_lines(out: &mut Vec<u8>, lines: &[Position], positions: &mut Positions<'_>) {
    let shown = &lines[..lines.len().min(MAX_NAMED_LINES)];
    let mut separator: &[u8] = b"Slows down ";
    for &position in shown {
        out.extend_from_slice(separator);
        write_shown_position(out, positions.resolve(position).as_ref());
        separator = b", ";
    }
    if lines.len() > shown.len() {
        out.extend_from_slice(b" and ");
        let hidden = (lines.len() - shown.len()) as u64;
        write_counted(out, hidden, "more line", "more lines");
    }
}

fn text_entry(cause: &Cause, names: Names<'_>, positions: &mut Positions<'_>) -> ReportEntry {
    let mut entry = ReportEntry {
        level: level_of(cause),
        ..ReportEntry::at(ExplainSet::TEXT, message_of(cause, names), cause.position)
    };
    if let Some(origin) = cause.origin
        && let Some(entry_point) = position_of(origin.entry)
        && names.module_origin(entry_point.module) != ModuleOrigin::Runtime
        && Some(entry_point) != cause.position
    {
        let sentence = entry_point_sentence(origin.reason).as_bytes();
        entry.add_note(NoteLabel::Note, sentence.to_vec(), Some(entry_point));
    }

    let worst = cause.worst();
    let elsewhere = worst.position().filter(|&it| Some(it) != cause.position);
    entry.add_note(NoteLabel::Slow, slowdown_of(worst, names), elsewhere);
    let other_lines = other_slow_lines(cause, positions);
    if !other_lines.is_empty() {
        let mut text = Vec::new();
        write_other_slow_lines(&mut text, &other_lines, positions);
        entry.add_note(NoteLabel::Also, text, None);
    }

    entry.add_note(NoteLabel::Fix, fix_of(cause, names), None);
    // Many shapes come from many places, and the fix is about all of them.
    if worst.has_other_causes() && cause.topic != Topic::Origin(TypeOriginReason::ManyShapes) {
        let text = b"Other values of unknown type get there too, so it may take more than this fix";
        entry.add_note(NoteLabel::Note, text.to_vec(), None);
    }
    entry.add_note(NoteLabel::Docs, documentation_url(cause), None);
    entry
}

fn numbers_entry(totals: &ProgramTotals, cause_count: usize) -> ReportEntry {
    let mut json = JsonWriter::object();
    write_access_counts(&mut json, "accesses", &totals.program);
    write_access_counts(&mut json, "dependencyAccesses", &totals.dependencies);
    write_level_counts(&mut json, "calls", &totals.program.calls);
    json.number("causes", cause_count as u64);
    ReportEntry::line(ExplainSet::JSON, json.finish())
}

fn json_entry(
    cause: &Cause,
    rank: usize,
    names: Names<'_>,
    positions: &mut Positions<'_>,
) -> ReportEntry {
    let position = cause.position;
    let shown = position.and_then(|position| positions.resolve(position));
    let source = match position {
        Some(position) => positions.locator.source_line(position),
        None => Vec::new(),
    };

    let mut json = JsonWriter::object();
    json.number("rank", rank as u64);
    let level: &[u8] = match level_of(cause) {
        EntryLevel::Warning => b"warn",
        EntryLevel::Note | EntryLevel::Plain => b"note",
    };
    json.string("level", level);
    let runs: &[u8] = match cause.worst().frequency {
        Frequency::Once => b"once",
        Frequency::EachCall => b"per-call",
        Frequency::EachIteration => b"in-loop",
    };
    json.string("runs", runs);
    json.string("reason", cause_code(cause.cause).as_bytes());
    write_position_members(&mut json, shown.as_ref(), "column");
    json.boolean("inDependency", cause.operations().program == 0);
    json.string("source", &source);
    json.string("message", &message_of(cause, names));
    json.string("fix", &fix_of(cause, names));
    json.string("url", &documentation_url(cause));
    let why = cause.origin.map_or("", |origin| origin_code(origin.reason));
    json.string("why", why.as_bytes());
    let uses: Vec<Vec<u8>> = cause
        .uses
        .iter()
        .take(MAX_LISTED_USES)
        .map(|&position| {
            let mut shown = Vec::new();
            write_shown_position(&mut shown, positions.resolve(position).as_ref());
            shown
        })
        .collect();
    json.strings("uses", uses.iter().map(|shown| &shown[..]));
    json.number("accesses", cause.accesses.program);
    json.number("dependencyAccesses", cause.accesses.dependencies);
    json.number("calls", cause.calls.total());
    json.number("operators", cause.operators.total());
    json.number("inLoops", cause.in_loops.total());
    json.number("withOtherCauses", cause.shared);
    json.string("function", function_name(cause, names));
    json.strings("types", type_names(cause, names).into_iter());
    ReportEntry::at(ExplainSet::JSON, json.finish(), cause.position)
}

fn collect_ranked_entries(
    causes: &[Cause],
    out: &mut Vec<ReportEntry>,
    mut entry_of: impl FnMut(&Cause, usize) -> ReportEntry,
) {
    let mut by_position: Vec<usize> = (0..causes.len()).collect();
    by_position.shared_sort_unstable_by_key(|&index| causes[index].position);
    let mut entries: Vec<Option<ReportEntry>> = vec![None; causes.len()];
    for index in by_position {
        entries[index] = Some(entry_of(&causes[index], index + 1));
    }
    out.extend(entries.into_iter().flatten());
}

#[derive(Default)]
struct Listing<'c, 'a> {
    shown: Vec<&'c Cause>,
    warnings: u64,
    hidden_in_program: u64,
    hidden_by_package: BTreeMap<&'a [u8], u64>,
    without_fix: u64,
}

/// One change to a line tends to fix everything on it. Only a warning with another fix and another place adds to the first entry.
fn list_causes<'c, 'a>(
    causes: &'c [Cause],
    names: Names<'a>,
    positions: &mut Positions<'_>,
) -> Listing<'c, 'a> {
    let mut listing = Listing::default();
    let (mut lines, mut topics, mut places) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
    let mut shown_in_packages = 0;
    for cause in causes {
        // A cause that the text leaves out beside the one on its line is no line of its own.
        if let Some(position) = cause.position {
            let line = line_of(position, positions);
            let topic = (line, topic_code(cause.topic));
            let says_more = cause.advice == Advice::Fix
                && !topics.contains(&topic)
                && !places.contains(&position);
            if !lines.insert(line) && !says_more {
                continue;
            }
            topics.insert(topic);
            places.insert(position);
        }
        let has_room = listing.shown.len() < MAX_SHOWN_CAUSES;
        let show = |listing: &mut Listing<'c, 'a>| {
            listing.warnings += u64::from(cause.advice == Advice::Fix);
            listing.shown.push(cause);
        };
        match cause.advice {
            Advice::LeaveToRuntime | Advice::CostsLittle | Advice::RunsOnce => {
                listing.without_fix += 1;
            }
            Advice::LeaveToPackage if has_room && shown_in_packages < MAX_SHOWN_IN_PACKAGES => {
                shown_in_packages += 1;
                show(&mut listing);
            }
            Advice::LeaveToPackage => {
                let package = package_of(cause, names);
                *listing.hidden_by_package.entry(package).or_default() += 1;
            }
            _ if has_room => show(&mut listing),
            _ => listing.hidden_in_program += 1,
        }
    }
    listing
}

fn write_packages(out: &mut Vec<u8>, counts: &BTreeMap<&[u8], u64>) {
    let mut packages: Vec<(&[u8], u64)> = counts.iter().map(|(&it, &count)| (it, count)).collect();
    packages.shared_sort_by_key(|&(_, count)| Reverse(count));
    let mut separator: &[u8] = b" (";
    for &(package, count) in packages.iter().take(MAX_NAMED_PACKAGES) {
        write_parts(out, &[separator, package, b" "]);
        write_count(out, count);
        separator = b", ";
    }
    if packages.len() > MAX_NAMED_PACKAGES {
        out.extend_from_slice(b" and ");
        write_count(out, (packages.len() - MAX_NAMED_PACKAGES) as u64);
        out.extend_from_slice(b" more");
    }
    out.push(b')');
}

fn write_hidden_counts(out: &mut Vec<u8>, listing: &Listing<'_, '_>) {
    let in_packages: u64 = listing.hidden_by_package.values().sum();
    if listing.hidden_in_program + in_packages + listing.without_fix == 0 {
        return;
    }
    let mut separator: &[u8] = b"Not shown: ";
    let mut write_part = |out: &mut Vec<u8>, count: u64, one: &str, many: &str| {
        if count > 0 {
            out.extend_from_slice(separator);
            write_counted(out, count, one, many);
            separator = b", ";
        }
    };
    let (one, many) = ("more place like these", "more places like these");
    write_part(out, listing.hidden_in_program, one, many);
    let (one, many) = ("place in a package", "places in packages");
    write_part(out, in_packages, one, many);
    if in_packages > 0 {
        write_packages(out, &listing.hidden_by_package);
    }
    let (one, many) = ("place that needs no fix", "places that need no fix");
    write_part(out, listing.without_fix, one, many);
    out.extend_from_slice(b". --explain=json lists everything.\n");
}

fn write_next_step(
    out: &mut Vec<u8>,
    listing: &Listing<'_, '_>,
    totals: &ProgramTotals,
    positions: &mut Positions<'_>,
) {
    let Some(first) = listing.shown.first() else {
        let sentence: &[u8] = if listing.without_fix > 0 {
            b"Nothing to fix. The slower code runs once, costs little or belongs to Bun."
        } else if totals.combined().access_costs.not_free() > 0 {
            b"The compiler recorded no reason for the slower accesses. This is a bug in Bun. Report it at https://github.com/oven-sh/bun/issues"
        } else {
            b"Nothing to fix. The compiler found no slow code."
        };
        out.extend_from_slice(sentence);
        return;
    };
    match listing.warnings {
        0 => out.extend_from_slice(b"No warnings. Each note says when a fix is worth it."),
        1 => {
            out.extend_from_slice(b"1 warning: it slows down a loop. Fix it, then run this again.")
        }
        warnings => {
            write_count(out, warnings);
            out.extend_from_slice(b" warnings: they slow down loops. Start with ");
            let shown = first.position.and_then(|it| positions.resolve(it));
            match shown {
                Some(shown) => write_shown_position(out, Some(&shown)),
                None => out.extend_from_slice(b"the first"),
            }
            out.extend_from_slice(b", then run this again.");
        }
    }
}

pub(super) fn collect_text(input: &ReportInput<'_>, out: &mut Vec<ReportEntry>) {
    let causes = causes_of(input);
    let names = Names::new(input);
    let mut positions = Positions::new(input, PathStyle::Posix);
    let listing = list_causes(&causes, names, &mut positions);
    if !listing.shown.is_empty() {
        let heading = b"These lines make your compiled program slower, worst first. It works the same either way.";
        out.push(ReportEntry::line(ExplainSet::TEXT, heading.to_vec()));
    }
    for cause in &listing.shown {
        out.push(text_entry(cause, names, &mut positions));
    }

    let totals = compute_totals(input);
    let mut closing = Vec::new();
    write_speed_lines(&totals, &mut closing);
    write_hidden_counts(&mut closing, &listing);
    write_next_step(&mut closing, &listing, &totals, &mut positions);
    out.push(ReportEntry::line(ExplainSet::TEXT, closing));
}

pub(super) fn collect_json(input: &ReportInput<'_>, out: &mut Vec<ReportEntry>) {
    let causes = causes_of(input);
    let names = Names::new(input);
    let mut positions = Positions::new(input, PathStyle::Posix);
    out.push(numbers_entry(&compute_totals(input), causes.len()));
    collect_ranked_entries(&causes, out, |cause, rank| {
        json_entry(cause, rank, names, &mut positions)
    });
}

#[cfg(test)]
mod tests;
