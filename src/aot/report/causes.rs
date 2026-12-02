use core::cell::OnceCell;
use core::cmp::Reverse;
use core::iter::once;
use core::ops::Range;
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use bun_options_types::aot_options::ExplainSet;
use bun_sema::util::{SharedSort, fx_hash};
use bun_sema_driver::{ThreadCaches, for_each_parallel_in_runs};
use rustc_hash::{FxHashMap, FxHashSet};

use super::blocks::sort_by_id;
use super::entry::EntryLevel;
use super::format::{write_count, write_counted, write_parts, write_printable};
use super::json::JsonWriter;
use super::levels::{ProgramTotals, compute_totals};
use super::message::NoteLabel;
use super::model::OriginCounts;
use super::names::{Names, Start};
use super::outline::{
    Addition, Bind, BoundCall, ComputedUse, HandoverKind, Holder, Items, Key, Load, LoopHead,
    Member, Operand, Outline, Pace, Part, Reading, Role, Runner, Scope, Share, Slot, SourceKind,
    Subject, Work, WorkOnBigInts, is_method_of_collection,
};
use super::positions::{
    PathStyle, Positions, text_of_position, write_position_members, write_shown_position,
};
use super::source_texts::ModuleOrigin;
use super::summary::{write_access_counts, write_level_counts, write_speed_lines};
use super::wording::{
    DOCUMENTATION_URL, DOUBT_ABOUT_BIGINTS, DOUBT_ABOUT_BOUND_FUNCTION, DOUBT_ABOUT_COPIES,
    DOUBT_ABOUT_FUNCTION, DOUBT_ABOUT_INNER_LOOP, DOUBT_ABOUT_INTEGERS, DOUBT_ABOUT_NUMBERS,
    DOUBT_ABOUT_SAME_OBJECT, DOUBT_ABOUT_YIELD, FIX_FOR_ACCESS_BY_KEY, FIX_FOR_BIGINT,
    FIX_FOR_CALL_BY_KEY, FIX_FOR_ELEMENTS, FIX_FOR_ENTRIES, FIX_FOR_EQUALITY, FIX_FOR_FIELD,
    FIX_FOR_FLAT_MAP, FIX_FOR_INNER_LISTS, FIX_FOR_KEY_IN_LITERAL, FIX_FOR_MAP_OF_UNKNOWN_LIST,
    FIX_FOR_NAME, FIX_FOR_PAIR, FIX_FOR_REPLACED_METHOD, FIX_FOR_RESULT_OF_LIST_METHOD,
    FIX_FOR_UNKNOWN_KEY, FIX_WHERE_FUNCTION_GETS_THIS, FIX_WHERE_OBJECTS_ARE_PASSED_ON,
    HINT_FOR_BIGINT, HINT_FOR_INTEGERS, HINT_FOR_KEY, HINT_FOR_LIST, HINT_FOR_NAME_OF_FIELD, Topic,
    WORDING_OF_ACCESSOR_IN_LITERAL, WORDING_OF_DIRECT_EVAL, WORDING_OF_ITEMS_IN_CALLBACK,
    WORDING_OF_SHARED_TYPE, WORDING_OF_SORTED_ITEMS, WORK_OF_LIST_METHOD, Wording, cause_code,
    comes_from_outside, entry_point_sentence, extra_work, fix_for_operand, is_fixed_by_copy,
    is_optional, operation_subject, origin_code, says_more_than_cause, topic_code, topic_wording,
};
use super::{ReportEntry, ReportInput};
use crate::builtins::table::{self, BuiltinId, BuiltinKind, MemberLookup};
use crate::engine::{
    AccessRecord, Position, SourceLocation, TextRange, TypeOriginRecord, TypeTestRecord,
    builtin_of, position_of,
};
use crate::ir::generated::{
    AccessCost, AccessKind, KnowledgeLevel, TypeOriginReason, UnprovenCause,
};
use crate::ir::ids::{ABSENT_WORD, FunctionId, LayoutId, ModuleId};
use crate::ir::parallel::{InParallel, drop_each, for_each_mut, map_each, run_serially};
use crate::options::thread_count_of;

const MAX_SHOWN_CAUSES: usize = 20;
const MAX_SHOWN_IN_PACKAGES: usize = 5;
const MAX_NAMED_LINES: usize = 3;
const MAX_NAMED_PACKAGES: usize = 3;
const MAX_LISTED_USES: usize = 100;
const MAX_CALLERS_FOLLOWED: usize = 8;
const RECORDS_IN_TASK: usize = 1024;

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub(super) enum Frequency {
    Once,
    /// No more often than an `await` or I/O, which takes much longer.
    BesideWait,
    EachCall,
    EachIteration,
}

/// What the reader should do about an entry. The entries come in this order.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(super) enum Advice {
    Fix,
    FixUnlessFast,
    FixIfReadAgain,
    FixIfUnchanged,
    FixIfCalledOften,
    Optional,
    LeaveToPackage,
    ReportBug,
    LeaveToRuntime,
    ReadsOnce,
    CostsLittle,
    RunsOnce,
}

impl Advice {
    fn is_to_leave_it(self) -> bool {
        self >= Advice::LeaveToRuntime
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) struct SlowOperation {
    pub record: AccessRecord,
    pub frequency: Frequency,
    pub is_in_loop: bool,
    pub is_in_program: bool,
    pub scope: Option<(ModuleId, Scope)>,
    /// It uses what another operation of the cause has read.
    pub is_consequence: bool,
    pub gets_date: bool,
    /// It's in a function whose callers `bind()` hides, or computes with its result.
    pub is_behind_bind: bool,
    /// It finds a function to call, which no copy or conversion of the value has.
    pub finds_method: bool,
    /// The fix has to do it too, or has no effect on it.
    pub may_remain: bool,
    pub relief: Relief,
    pub visits: Visits,
    pub share: Share,
}

/// Why an operation in a loop matters less than its record says. What comes first says most about a value.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(super) enum Relief {
    None,
    /// A copy has to look up a name too.
    DependsOnKey,
    LooksUpName,
    /// What the loop does with the elements says more.
    OnlySteps,
    /// The method spends more time on each element.
    GetsElementFromMethod,
    MovesOutOfLoop,
    RunsBesideInnerLoop,
    /// The function may take longer than the slow call.
    CallsLongFunction,
    /// The engine has put the code of a bound function in the place of the call.
    IsCalledDirectly,
    /// The place where the fix makes a copy may run as often.
    NeedsAsManyCopies,
    RunsBesideYield,
    FeedsArithmeticOnBigInts,
    /// The record may be that of the general version, and another one may run.
    HasVersionForNumbers,
    /// That takes less time than a conversion.
    TriesIntegersFirst,
    OnlyGetsList,
}

/// How often an operation gets to see a value from outside.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Visits {
    Unknown,
    /// A copy would have to do the same.
    One,
    Many,
    /// A copy may get out of date.
    ManyUnlessChanged,
}

impl SlowOperation {
    fn position(&self) -> Option<Position> {
        position_of(self.record.location)
    }

    fn adds_up(&self) -> bool {
        self.frequency > Frequency::BesideWait
    }

    fn is_access_that_adds_up(&self) -> bool {
        self.adds_up() && self.is(OperationClass::PropertyAccess)
    }

    fn reading<'a>(&self, names: Names<'a>) -> Option<&'a Reading> {
        let takes_value_apart = !self.is(OperationClass::Operator)
            || matches!(self.record.kind, AccessKind::Iteration | AccessKind::Spread);
        reading_at(self.position().filter(|_| takes_value_apart), names)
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

    fn member<'a>(&self, names: Names<'a>) -> Option<&'a Member> {
        let position = self.position()?;
        names.outline(position.module)?.member_at(position.offset)
    }

    /// Where the `a` of `a.b[c].d` is.
    fn start_of_chain(&self, names: Names<'_>) -> Option<Position> {
        let offset = self.member(names)?.object.start;
        Some(Position {
            offset,
            ..self.position()?
        })
    }

    fn is_conversion(&self, names: Names<'_>) -> bool {
        matches!(
            self.record.kind,
            AccessKind::Arithmetic | AccessKind::Conversion
        ) && names.outline_says(Outline::is_conversion, self.position())
    }

    fn expects_own_object(&self, names: Names<'_>) -> bool {
        let expected = (self.record.layout_id()).and_then(|it| names.layout_origin(it));
        expected.is_some_and(|origin| origin != ModuleOrigin::Runtime)
    }
}

#[derive(PartialEq, Eq, Debug)]
#[cfg_attr(test, derive(Clone))]
pub(super) struct Cause {
    pub cause: UnprovenCause,
    pub topic: Topic,
    pub advice: Advice,
    /// The place to change: where the type became too wide, or else the operation itself.
    pub position: Option<Position>,
    pub is_in_package: bool,
    pub origin: Option<TypeOriginRecord>,
    pub exposure: Exposure,
    /// They do what the place does, so the fix has to cover them too.
    pub similar_places: SimilarPlaces,
    /// Where the operations are, if that is another place.
    pub uses: Vec<Position>,
    /// The operations that the advice is about, the one to show first. Never empty.
    pub affected: Vec<SlowOperation>,
    /// They say less about the fix, but they are slow too.
    pub passed_over: Vec<SlowOperation>,
    /// One of those that take the value apart may see each part only once.
    pub may_hand_out_new_parts: bool,
    /// With those in packages that `affected` leaves out, because the fix can't speed them up.
    pub accesses_that_add_up: OriginCounts,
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

#[derive(Default, PartialEq, Eq, Debug)]
#[cfg_attr(test, derive(Clone))]
pub(super) struct SimilarPlaces {
    own: Vec<Position>,
    /// Sorted lists that many causes point to. The place itself is in them.
    shared: [Option<Arc<[Position]>>; 2],
}

impl FromIterator<Position> for SimilarPlaces {
    fn from_iter<I: IntoIterator<Item = Position>>(places: I) -> SimilarPlaces {
        SimilarPlaces {
            own: places.into_iter().collect(),
            ..SimilarPlaces::default()
        }
    }
}

/// What happens to the program's objects at the place.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Exposure {
    Unknown,
    PassedOn,
    /// To the function in one of their fields.
    PassedAsThis,
    PassedToBind,
    TypeIsShared,
    SeenByEval,
    Decorated,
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

    fn affected_and_passed_over(&self) -> impl Iterator<Item = &SlowOperation> {
        self.affected.iter().chain(&self.passed_over)
    }

    fn pass_over(&mut self, says_less: impl Fn(&SlowOperation) -> bool) {
        let operations = self.affected.extract_if(.., |it| says_less(it));
        self.passed_over.extend(operations);
    }

    fn first_similar_places(&self, limit: usize) -> Vec<Position> {
        let SimilarPlaces { own, shared } = &self.similar_places;
        let mut places = Vec::new();
        for list in shared.iter().flatten() {
            let others = list.iter().filter(|&&it| Some(it) != self.position);
            places.extend(others.take(limit));
        }
        places.shared_sort_unstable();
        places.dedup();
        own.iter().copied().chain(places).take(limit).collect()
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

#[derive(PartialEq, Eq, Hash)]
enum CauseKey<'a> {
    Origin(Position, TypeOriginReason, &'a [u8]),
    Operation(UnprovenCause, Option<TypeOriginReason>, Option<Position>),
}

fn place_of(origin: &TypeOriginRecord, names: Names<'_>) -> Option<Position> {
    position_of(origin.location)
        .filter(|position| names.module_origin(position.module) != ModuleOrigin::Runtime)
}

fn reading_at<'a>(place: Option<Position>, names: Names<'a>) -> Option<&'a Reading> {
    let place = place?;
    names.outline(place.module)?.reading_at(place.offset)
}

fn load_at(place: Option<Position>, names: Names<'_>) -> Option<Load> {
    let place = place?;
    Some(names.outline(place.module)?.load_at(place.offset)?.0)
}

fn loop_head_at(place: Option<Position>, names: Names<'_>) -> Option<LoopHead> {
    let place = place?;
    names.outline(place.module)?.loop_head_at(place.offset)
}

fn computed_use_at(place: Option<Position>, names: Names<'_>) -> Option<ComputedUse> {
    let place = place?;
    names.outline(place.module)?.computed_use_at(place.offset)
}

fn bind_at<'a>(place: Option<Position>, names: Names<'a>) -> Option<&'a Bind> {
    let place = place?;
    names.outline(place.module)?.bind_at(place.offset)
}

fn bind_around<'a>(place: Position, names: Names<'a>) -> Option<(Position, &'a Bind)> {
    let bind = names.outline(place.module)?.bind_around(place.offset)?;
    let offset = bind.at;
    Some((Position { offset, ..place }, bind))
}

/// The origin is the call, or the read of what it binds.
fn bind_at_origin(origin: &TypeOriginRecord, names: Names<'_>) -> Option<Position> {
    let place = place_of(origin, names)?;
    let (at, bind) = bind_around(place, names)?;
    let is_read = origin.reason == TypeOriginReason::PropertyRead
        && (place.offset == bind.read_at || Some(place.offset) == bind.method_read_at);
    (is_read || place == at).then_some(at)
}

fn result_of_bind(at: Position) -> TypeOriginRecord {
    TypeOriginRecord {
        builtin: BuiltinId::FunctionPrototypeBind.to_wire(),
        ..origin_at(at, TypeOriginReason::BuiltinResult)
    }
}

fn is_result_of_bind(origin: &TypeOriginRecord, names: Names<'_>) -> bool {
    builtin_of(origin.builtin) == Some(BuiltinId::FunctionPrototypeBind)
        && bind_at(place_of(origin, names), names).is_some()
}

/// The call that the record is about, or whose function it reads from an object.
fn call_behind(record: &AccessRecord, names: Names<'_>) -> Option<Position> {
    let place = position_of(record.location)?;
    match record.kind {
        AccessKind::Call => Some(place),
        AccessKind::Read => {
            let member = names.outline(place.module)?.member_at(place.offset)?;
            let offset = member.name.start;
            (member.is_called && !member.name.is_empty()).then_some(Position { offset, ..place })
        }
        _ => None,
    }
}

fn own_layout_of(record: &AccessRecord, names: Names<'_>) -> Option<LayoutId> {
    let is_own = |&it: &LayoutId| names.layout_origin(it) == Some(ModuleOrigin::Program);
    record.layout_id().filter(is_own)
}

fn constructor_of(origin: Option<TypeOriginRecord>) -> Option<BuiltinId> {
    let origin = origin.filter(|origin| origin.reason == TypeOriginReason::BuiltinResult)?;
    builtin_of(origin.builtin).filter(|&id| table::entry(id).kind == BuiltinKind::Constructor)
}

/// A built-in that is written in JavaScript, like `filter`, only comes with its name.
fn is_result_of_method(origin: &TypeOriginRecord) -> bool {
    builtin_of(origin.builtin).is_none_or(|builtin| {
        let holder = table::entry(builtin).holder;
        holder.is_some_and(|it| table::entry(it).kind == BuiltinKind::Prototype)
    })
}

fn is_copy_of_array(origin: &TypeOriginRecord) -> bool {
    use BuiltinId::{
        ArrayPrototypeConcat, ArrayPrototypeFlat, ArrayPrototypeJoin, ArrayPrototypeSlice,
        ArrayPrototypeSplice, ArrayPrototypeToReversed, ArrayPrototypeToSpliced,
        ArrayPrototypeWith,
    };
    matches!(
        builtin_of(origin.builtin),
        Some(
            ArrayPrototypeConcat
                | ArrayPrototypeFlat
                | ArrayPrototypeJoin
                | ArrayPrototypeSlice
                | ArrayPrototypeSplice
                | ArrayPrototypeToReversed
                | ArrayPrototypeToSpliced
                | ArrayPrototypeWith
        )
    )
}

fn can_be_written_out(origin: &TypeOriginRecord) -> bool {
    use BuiltinId::{
        ArrayPrototypeAt, ArrayPrototypePop, ArrayPrototypeShift, ObjectAssign, ObjectCreate,
    };
    builtin_of(origin.builtin).is_none_or(|it| {
        matches!(
            it,
            ArrayPrototypeAt
                | ArrayPrototypePop
                | ArrayPrototypeShift
                | ObjectAssign
                | ObjectCreate
        )
    })
}

/// The engine has compiled the function that it expects, and a call for the case that it's another one.
fn is_result_of_other_function(origin: &TypeOriginRecord, names: Names<'_>) -> bool {
    let name = names.text(origin.name);
    origin.reason == TypeOriginReason::CheckedResult
        && builtin_of(origin.builtin).is_none()
        && (name.is_empty()
            || place_of(origin, names).is_some_and(|it| names.is_written_at(name, it)))
}

fn is_result_of_decorators(origin: &TypeOriginRecord) -> bool {
    matches!(
        builtin_of(origin.builtin),
        Some(
            BuiltinId::CompilerHelpersApplyAccessorDecorators
                | BuiltinId::CompilerHelpersApplyClassDecorators
                | BuiltinId::CompilerHelpersApplyFieldDecorators
                | BuiltinId::CompilerHelpersApplyMethodDecorators
                | BuiltinId::CompilerHelpersApplyPrivateAccessorDecorators
                | BuiltinId::CompilerHelpersApplyPrivateFieldDecorators
                | BuiltinId::CompilerHelpersApplyPrivateMethodDecorators
                | BuiltinId::CompilerHelpersDecorateClass
                | BuiltinId::CompilerHelpersKeepInitializerLists
                | BuiltinId::CompilerHelpersRunValueInitializers
        )
    )
}

fn lacks_member(constructor: BuiltinId, name: &[u8]) -> bool {
    table::find_name(b"prototype").is_some_and(|prototype| {
        // No prototype has a `prototype`, so it stands in for a name that the table doesn't know.
        let name = table::find_name(name).unwrap_or(prototype);
        let holder = table::own_member(constructor, prototype);
        holder.is_some_and(|holder| table::member(holder, name) == MemberLookup::Absent)
    })
}

/// `String(value)` and `[...list]` have it, and not every object does.
fn is_method_of_data(name: &[u8]) -> bool {
    table::find_name(name).is_some_and(|name| {
        let has_it = |prototype| table::own_member(prototype, name).is_some();
        (has_it(BuiltinId::ArrayPrototype) || has_it(BuiltinId::StringPrototype))
            && !has_it(BuiltinId::ObjectPrototype)
    })
}

fn class_of(place: Position, names: Names<'_>) -> Option<(ModuleId, Scope)> {
    let class = names.outline(place.module)?.class_of(place.offset)?;
    Some((place.module, class))
}

fn name_of_class_at<'a>(place: Position, names: Names<'a>) -> Option<&'a [u8]> {
    let offset = (names.outline(place.module)?).name_of_class_at(place.offset)?;
    Some(names.word_at(Position { offset, ..place }))
}

fn variable_of_class_at<'a>(place: Position, names: Names<'a>) -> Option<&'a [u8]> {
    let outline = names.outline(place.module)?;
    let offset = outline.name_of_class_at(place.offset)?;
    let is_outside = offset < outline.range_of_class_at(place.offset)?.start;
    is_outside.then(|| names.word_at(Position { offset, ..place }))
}

#[derive(Copy, Clone)]
struct SlowRecord<'r> {
    record: &'r AccessRecord,
    class: OperationClass,
    module_origin: ModuleOrigin,
    origin: Option<TypeOriginRecord>,
    handovers: &'r [Departure],
    is_consequence: bool,
    gets_date: bool,
    is_behind_bind: bool,
    is_passed_as_this: bool,
    frequency_without_waits: Frequency,
    highest_frequency: Frequency,
    scope: Option<(ModuleId, Scope)>,
    hash_of_key: u32,
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Departure {
    kind: HandoverKind,
    value: Position,
    operation: Position,
    is_behind_relay: bool,
}

impl Departure {
    fn exposure(&self) -> Exposure {
        match self.kind {
            HandoverKind::Decorator => Exposure::Decorated,
            HandoverKind::Cast => Exposure::TypeIsShared,
            HandoverKind::Bind => Exposure::PassedToBind,
            HandoverKind::Receiver => Exposure::PassedAsThis,
            HandoverKind::StoreByKey => Exposure::Unknown,
            _ => Exposure::PassedOn,
        }
    }
}

fn scope_of(record: &AccessRecord, names: Names<'_>) -> Option<(ModuleId, Scope)> {
    let position = position_of(record.location)?;
    let scope = names.outline(position.module)?.scope_of(position.offset)?;
    Some((position.module, scope))
}

fn module_origin_of(record: &AccessRecord, names: Names<'_>) -> ModuleOrigin {
    let position = position_of(record.location);
    position.map_or(ModuleOrigin::Program, |it| names.module_origin(it.module))
}

fn highest_frequency_at(place: Option<Position>, names: Names<'_>) -> Frequency {
    if names.outline_says(Outline::is_beside_wait, place) {
        Frequency::BesideWait
    } else if names.outline_says(Outline::follows_failed_call, place) {
        Frequency::EachCall
    } else {
        Frequency::EachIteration
    }
}

/// The engine loses track of what `require()` returns once it's in a variable.
fn load_behind(
    record: &AccessRecord,
    origin: Option<&TypeOriginRecord>,
    names: Names<'_>,
) -> Option<TypeOriginRecord> {
    let subject = match origin {
        None => position_of(record.location)?,
        Some(origin) if origin.reason == TypeOriginReason::PropertyRead => place_of(origin, names)?,
        Some(_) => return None,
    };
    let reading = reading_at(Some(subject), names)?;
    let load = Position {
        offset: reading.source.start,
        ..subject
    };
    let is_load = reading.source_kind == SourceKind::Expression
        && !reading.source.contains(&subject.offset)
        && load_at(Some(load), names).is_some();
    is_load.then(|| origin_at(load, TypeOriginReason::PropertyRead))
}

/// The engine names the variable or the function that has the result.
fn load_into(origin: &TypeOriginRecord, names: Names<'_>) -> Option<TypeOriginRecord> {
    use TypeOriginReason::{ExposedVariable, OtherValue, PropertyRead};
    let place = place_of(origin, names);
    let place = place.filter(|_| matches!(origin.reason, ExposedVariable | OtherValue))?;
    let (_, offset) = names.outline(place.module)?.load_at(place.offset)?;
    Some(origin_at(Position { offset, ..place }, PropertyRead))
}

/// The engine compiles some modules of the runtime with the program, and tells what it doesn't know about them.
fn runtime_behind(
    record: &AccessRecord,
    origin: Option<&TypeOriginRecord>,
    names: Names<'_>,
) -> Option<TypeOriginRecord> {
    use TypeOriginReason::{
        BuiltinProperty, ChangedShape, ExposedObject, ExposedVariable, ManyShapes, MissingField,
        OtherBuiltin, OtherFunction, OtherValue,
    };
    if !origin.is_none_or(|it| {
        matches!(
            it.reason,
            ChangedShape
                | ExposedObject
                | ExposedVariable
                | ManyShapes
                | MissingField
                | OtherBuiltin
                | OtherFunction
                | OtherValue
        )
    }) {
        return None;
    }
    let access = position_of(record.location)?;
    let reading = reading_at(Some(access), names)?;
    let source = Position {
        offset: reading.source.start,
        ..access
    };
    let is_of_runtime = match reading.source_kind {
        SourceKind::ImportOfRuntime => true,
        SourceKind::Expression => load_at(Some(source), names) == Some(Load::BuiltinModule),
        _ => false,
    };
    is_of_runtime.then(|| origin_at(access, BuiltinProperty))
}

/// The engine knows the object, and tells where the key comes from, if anything.
fn key_behind(
    record: &AccessRecord,
    origin: Option<&TypeOriginRecord>,
    names: Names<'_>,
) -> Option<TypeOriginRecord> {
    use TypeOriginReason::{BuiltinResult, CallResult, ComputedName, OutsideCaller, PropertyRead};
    let home = names.layout_origin(record.layout_id()?);
    home.filter(|&it| it != ModuleOrigin::Runtime)?;
    let access = position_of(record.location)?;
    let reading = reading_at(Some(access), names);
    let has_key = match record.kind {
        AccessKind::Has => computed_use_at(Some(access), names) == Some(ComputedUse::Test),
        AccessKind::Read | AccessKind::Store => {
            names.member_at(access) == Some((b"", false))
                && !reading.is_some_and(|it| it.part == Part::ElementAtIndex)
        }
        _ => false,
    };
    let is_of_object = |place: Position| {
        place.module == access.module && reading.is_some_and(|it| it.source.contains(&place.offset))
    };
    let may_be_of_key = |it: &TypeOriginRecord| {
        matches!(
            it.reason,
            BuiltinResult | CallResult | OutsideCaller | PropertyRead
        ) && !place_of(it, names).is_some_and(is_of_object)
    };
    (has_key && origin.is_none_or(may_be_of_key)).then(|| origin_at(access, ComputedName))
}

/// The engine doesn't always say which variable leads `eval` to an object.
fn eval_behind(access: Position, names: Names<'_>) -> Option<TypeOriginRecord> {
    let reading = reading_at(Some(access), names);
    let reading = reading.filter(|it| it.source_kind == SourceKind::SeenByEval)?;
    let offset = reading.source.start;
    eval_that_sees(Position { offset, ..access }, names)
}

fn eval_that_sees(variable: Position, names: Names<'_>) -> Option<TypeOriginRecord> {
    let offset = (names.outline(variable.module)?).eval_that_sees(variable.offset)?;
    let eval = Position { offset, ..variable };
    Some(origin_at(eval, TypeOriginReason::ExposedObject))
}

fn eval_that_assigns(usage: Position, names: Names<'_>) -> Option<TypeOriginRecord> {
    let offset = (names.outline(usage.module)?).eval_that_assigns(usage.offset)?;
    let eval = Position { offset, ..usage };
    Some(origin_at(eval, TypeOriginReason::ExposedObject))
}

fn origin_at(place: Position, reason: TypeOriginReason) -> TypeOriginRecord {
    TypeOriginRecord {
        reason,
        location: SourceLocation {
            module: place.module.to_word(),
            position: place.offset,
        },
        entry: SourceLocation {
            module: ABSENT_WORD,
            position: 0,
        },
        name: TextRange {
            offset: 0,
            length: 0,
        },
        builtin: ABSENT_WORD,
    }
}

impl<'r> SlowRecord<'r> {
    fn new(
        record: &'r AccessRecord,
        origins: &[TypeOriginRecord],
        names: Names<'_>,
    ) -> Option<Self> {
        let module_origin = module_origin_of(record, names);
        if instructions_saved_by_types(record) == 0 || module_origin == ModuleOrigin::Runtime {
            return None;
        }
        let class = operation_class(record.kind)?;
        let origin = origins.get(record.origin as usize);
        let origin = origin.filter(|origin| says_more_than_cause(origin.reason));
        let better = (class != OperationClass::Operator).then(|| {
            (load_behind(record, origin, names))
                .or_else(|| runtime_behind(record, origin, names))
                .or_else(|| key_behind(record, origin, names))
        });
        let with_place = |&origin: &TypeOriginRecord| match origin.reason {
            TypeOriginReason::ComputedName if place_of(&origin, names).is_none() => {
                TypeOriginRecord {
                    location: record.location,
                    ..origin
                }
            }
            _ => origin,
        };
        Some(SlowRecord {
            record,
            class,
            module_origin,
            origin: better.flatten().or_else(|| origin.map(with_place)),
            handovers: &[],
            is_consequence: false,
            gets_date: constructor_of(origin.copied()) == Some(BuiltinId::Date),
            is_behind_bind: false,
            is_passed_as_this: false,
            frequency_without_waits: Frequency::Once,
            highest_frequency: highest_frequency_at(position_of(record.location), names),
            scope: scope_of(record, names),
            hash_of_key: 0,
        })
    }

    /// The map that groups the records of a shard goes by the other bits.
    fn hash_key(&mut self, names: Names<'_>) {
        self.hash_of_key = (fx_hash(&self.key(names)) >> 32) as u32 & 0xFF_FFFF;
    }

    fn position(&self) -> Option<Position> {
        position_of(self.record.location)
    }

    fn place(&self, names: Names<'_>) -> Option<Position> {
        let place = self.origin.and_then(|origin| place_of(&origin, names));
        place.or_else(|| self.position())
    }

    fn exposure(&self, known: &KnownPlaces<'_>, names: Names<'_>) -> Exposure {
        match self.handovers.first() {
            None if self.is_passed_as_this => Exposure::PassedAsThis,
            None => exposure_at(
                self.origin.and_then(|it| place_of(&it, names)),
                known,
                names,
            ),
            Some(first) => first.exposure(),
        }
    }

    /// What the compiler adds to a class has no `this` in the text.
    fn is_on_exposed_this(&self, names: Names<'_>) -> bool {
        let is_on_this = |access| {
            names.is_written_at(b"this", access)
                || names.member_at(access).is_none() && reading_at(Some(access), names).is_none()
        };
        (self.origin).is_some_and(|it| it.reason == TypeOriginReason::OutsideCaller)
            && self.class == OperationClass::PropertyAccess
            && self.position().is_some_and(is_on_this)
    }

    fn key<'a>(&self, names: Names<'a>) -> CauseKey<'a> {
        let placed = (self.origin).and_then(|origin| Some((origin, place_of(&origin, names)?)));
        match placed {
            Some((origin, place)) => {
                CauseKey::Origin(place, origin.reason, names.text(origin.name))
            }
            None => {
                let reason = self.origin.map(|origin| origin.reason);
                CauseKey::Operation(self.record.cause, reason, self.position())
            }
        }
    }
}

/// What one record says about the places of others.
#[derive(Default)]
struct KnownPlaces<'a> {
    calls_of_unseen_parents: BTreeSet<Position>,
    classes_with_unseen_parent: BTreeSet<(ModuleId, Scope)>,
    homes: Homes<'a>,
    /// With the file of each.
    heirs: FxHashMap<&'a [u8], Vec<ModuleId>>,
    calls_of_builtin_methods: BTreeSet<Position>,
    computed_calls_on_known_objects: BTreeSet<Position>,
    loops: KnownLoops,
    calls_of_unseen_code: FxHashSet<Position>,
    /// The method is unknown for no other reason.
    calls_on_exposed_objects: FxHashSet<Position>,
    stores_by_name: FxHashMap<Position, Option<TypeOriginReason>>,
    places_of_exposures: FxHashSet<Position>,
    exposures_by_class: FxHashMap<TypeName<'a>, TypeOriginRecord>,
    /// Those that take a record to find.
    departures: Vec<(TypeName<'a>, Departure)>,
    binds_of_unseen_functions: FxHashSet<Position>,
    /// And the `new` that has made the object.
    binds_of_methods_of_new_objects: Vec<(Position, Position)>,
    /// With the place of the `bind()`.
    calls_of_bound_functions: FxHashMap<Position, (Position, BoundCall)>,
    /// With the class of the object, if it's known.
    changes_of_shapes: BTreeMap<Position, Option<TypeName<'a>>>,
}

/// With the file that declares it, if several types have that name and it's known which one is meant.
type TypeName<'a> = (&'a [u8], Option<ModuleId>);

#[derive(Default)]
struct Homes<'a> {
    /// From a name in a file of the program to its declaration.
    by_use: FxHashMap<(&'a [u8], ModuleId), (&'a [u8], ModuleId)>,
    shared_names: FxHashSet<&'a [u8]>,
}

impl<'a> Homes<'a> {
    fn new(names: Names<'a>) -> Homes<'a> {
        let (mut homes, mut declared) = (Homes::default(), FxHashSet::default());
        let (mut modules, mut by_symbol) = (FxHashMap::default(), FxHashMap::default());
        for (module, outline) in names.outlines_of_program() {
            modules.extend(outline.file().map(|it| (it, module)));
            for (symbol, offset) in outline.names_of_types() {
                let name = names.word_at(Position { module, offset });
                by_symbol.insert((module, symbol), name);
                let is_new = (homes.by_use.insert((name, module), (name, module))).is_none();
                if is_new && !declared.insert(name) || names.has_foreign_class_named(name) {
                    homes.shared_names.insert(name);
                }
            }
        }
        for (module, outline) in names.outlines_of_program() {
            for &(offset, target) in outline.imported_names() {
                let name = names.word_at(Position { module, offset });
                let Some(&home) = modules.get(&target.file) else {
                    homes.shared_names.extend(declared.get(name));
                    continue;
                };
                let declared_name = by_symbol.get(&(home, target.id)).unwrap_or(&name);
                let entry = homes.by_use.entry((name, module));
                entry.or_insert((declared_name, home));
            }
        }
        homes
    }

    fn type_named<'n>(
        &self,
        name: &'n [u8],
        home: impl FnOnce() -> Option<ModuleId>,
    ) -> TypeName<'n> {
        match self.shared_names.contains(name) {
            true => (name, home()),
            false => (name, None),
        }
    }

    fn seen_from(&self, name: &'a [u8], module: ModuleId) -> TypeName<'a> {
        match self.by_use.get(&(name, module)) {
            Some(&(declared_name, home)) => self.type_named(declared_name, || Some(home)),
            None => (name, None),
        }
    }

    fn of_class(&self, name: &[u8], access: &AccessRecord, names: Names<'_>) -> Option<ModuleId> {
        let layout = (access.layout_id()).filter(|&it| names.layout_name(it) == name);
        let in_file = || {
            let found = (self.by_use).get(&(name, position_of(access.location)?.module));
            Some(found.filter(|it| it.0 == name)?.1)
        };
        (layout.and_then(|it| names.layout_module(it))).or_else(in_file)
    }

    fn class_of<'n>(
        &self,
        name: &'n [u8],
        access: &AccessRecord,
        names: Names<'_>,
    ) -> TypeName<'n> {
        self.type_named(name, || self.of_class(name, access, names))
    }
}

/// The places of the `bind()` calls, by the name of the field that gets the result.
struct BoundFields<'a>(FxHashMap<&'a [u8], Vec<(Position, Holder)>>);

fn name_of_field_at<'a>(place: Position, names: Names<'a>) -> &'a [u8] {
    match names.word_at(place) {
        b"" => names.word_at(Position {
            offset: place.offset + 1,
            ..place
        }),
        name => name,
    }
}

impl<'a> BoundFields<'a> {
    fn new(names: Names<'a>) -> BoundFields<'a> {
        let mut by_name: FxHashMap<_, Vec<_>> = FxHashMap::default();
        for (module, outline) in names.outlines_of_program() {
            let at = |offset| Position { module, offset };
            for bind in outline.binds() {
                if let Some((name, holder)) = bind.field {
                    let binds = by_name.entry(name_of_field_at(at(name), names));
                    binds.or_default().push((at(bind.at), holder));
                }
            }
        }
        BoundFields(by_name)
    }

    /// The call of the function that the record reads, and the `bind()` that has made it.
    fn behind(&self, read: &AccessRecord, names: Names<'a>) -> Option<(Position, Position)> {
        if self.0.is_empty() || read.kind != AccessKind::Read {
            return None;
        }
        let (layout, call) = (own_layout_of(read, names)?, call_behind(read, names)?);
        let class = names.layout_name(layout);
        let has_layout = |&&(bind, holder): &&(Position, Holder)| match holder {
            Holder::ClassNamedAt(offset) => names.word_at(Position { offset, ..bind }) == class,
            Holder::ObjectLiteral => {
                class.is_empty() && names.layout_module(layout) == Some(bind.module)
            }
            Holder::Unknown => true,
        };
        let binds = self.0.get(name_of_field_at(call, names))?.iter();
        Some((call, binds.take(MAX_LISTED_USES).find(has_layout)?.0))
    }
}

type ElementsInLoop = (ModuleId, Scope, u64);

fn elements_read_at(place: Position, names: Names<'_>) -> Option<ElementsInLoop> {
    let outline = names.outline(place.module)?;
    let reading = outline.reading_at(place.offset);
    let path = reading.filter(|it| it.part == Part::ElementAtIndex)?.path;
    Some((place.module, outline.scope_of(place.offset)?, path))
}

/// The engine may only keep the first one.
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
enum SameReads {
    At(Position),
    Along(ModuleId, u64),
}

impl SameReads {
    fn at(place: Position, names: Names<'_>) -> SameReads {
        let along = |it: &Reading| SameReads::Along(place.module, it.path);
        reading_at(Some(place), names).map_or(SameReads::At(place), along)
    }
}

fn stays(reading: &Reading, record: &AccessRecord) -> bool {
    let pace = reading.paces.at_depth(record.loop_depth);
    matches!(pace, Pace::EachPass | Pace::EachPassAmongCalls)
}

#[derive(Default)]
struct KnownLoops {
    /// The function has no other call, and the engine hasn't put its code in the place of this one.
    only_calls_left: FxHashSet<Position>,
    callbacks_in_loops: FxHashSet<(ModuleId, Scope)>,
    with_slow_call: FxHashSet<(ModuleId, Scope)>,
    /// A `for...of` that has a version for arrays only calls `next()` off its usual path.
    without_version_for_arrays: FxHashSet<(ModuleId, Scope)>,
    /// The read of an element has a guard if there's a version of the loop for arrays.
    guarded_elements: FxHashSet<ElementsInLoop>,
    compiled_twice: FxHashSet<(ModuleId, Scope)>,
    /// The number of reads by name, if nothing else in the loop is as slow but operators.
    lookups: FxHashMap<(ModuleId, Scope), Option<u32>>,
    slow_reads_of_same_objects: FxHashSet<Position>,
    /// Those of the program, and whether they all run at full speed.
    reads: FxHashMap<SameReads, bool>,
    /// The engine has found a way for the object that it expects.
    fast_stores_into_unknown_objects: FxHashSet<Position>,
    /// The engine hasn't put their code in the place of each loop that runs them.
    generators_left: FxHashSet<Position>,
}

impl KnownLoops {
    fn add_lookups(&mut self, scope: (ModuleId, Scope), count: Option<u32>) {
        let sum = self.lookups.entry(scope).or_insert(Some(0));
        *sum = sum.zip(count).map(|(a, b)| a + b);
    }

    fn add_reads(&mut self, reads: SameReads, are_fast: bool) {
        *self.reads.entry(reads).or_insert(true) &= are_fast;
    }

    fn add_signs_of_second_loop(&mut self, record: &AccessRecord, at: Position, outline: &Outline) {
        use AccessKind::{Iteration, Read, Store};
        let is_by_name = record.cost == AccessCost::ByName;
        let is_sign = match record.kind {
            Iteration | Read if outline.loop_head_at(at.offset).is_some() => true,
            Read | Store => (outline.reading_at(at.offset)).is_some_and(|it| {
                let is_slow = record.cost != AccessCost::Free;
                if is_slow && it.part.is_of_same_object() && stays(it, record) {
                    self.slow_reads_of_same_objects.insert(at);
                    return !is_by_name || it.part == Part::SameInLoop;
                }
                record.kind == Read && !is_by_name && it.is_at_changing_index()
            }),
            _ => false,
        };
        let counts = is_by_name && operation_class(record.kind) != Some(OperationClass::Operator);
        if (is_sign || counts)
            && outline.is_directly_in_loop(at.offset)
            && let Some(scope) = outline.scope_of(at.offset)
        {
            if is_sign {
                self.compiled_twice.insert((at.module, scope));
            }
            if counts {
                let is_lookup = record.kind == Read
                    && !outline.has_loop(scope)
                    && (outline.member_at(at.offset)).is_some_and(|it| !it.name.is_empty());
                self.add_lookups((at.module, scope), is_lookup.then_some(1));
            }
        }
    }

    /// `user` is the read, or an operator in the same loop that gets the value.
    fn moves_out(&self, reading: &Reading, user: &SlowOperation) -> bool {
        let is_compiled_twice = |it| {
            self.compiled_twice.contains(&it) || matches!(self.lookups.get(&it), Some(Some(2..)))
        };
        stays(reading, &user.record)
            && !user
                .scope
                .is_some_and(|it| self.with_slow_call.contains(&it))
            && match reading.part {
                Part::SameInLoop => true,
                Part::SameBehindCondition => user.scope.is_some_and(is_compiled_twice),
                Part::ChangingField => user.record.cost != AccessCost::ByName,
                _ => false,
            }
    }

    fn add(&mut self, record: &AccessRecord, names: Names<'_>) -> Option<()> {
        let position = position_of(record.location)?;
        let outline = names.outline(position.module)?;
        if operation_class(record.kind) == Some(OperationClass::Call)
            && let Some(offset) = outline.only_call_at(position.offset)
        {
            self.only_calls_left.insert(Position { offset, ..position });
        }
        if (record.kind, record.cost) == (AccessKind::Call, AccessCost::Free)
            && outline.is_generator(position.offset)
        {
            self.generators_left.insert(position);
        }
        if record.loop_depth > 0
            && let Runner::Callback { scope, .. } = outline.runner_of(position.offset)
            && !outline.is_directly_in_loop(position.offset)
        {
            self.callbacks_in_loops.insert((position.module, scope));
        }
        if record.loop_depth > 0
            && operation_class(record.kind) == Some(OperationClass::Call)
            && record.cost == AccessCost::ByName
        {
            let loops = outline.loops_that_run(position.offset).into_iter();
            let loops = loops.map(|it| (position.module, it));
            if outline.loop_head_at(position.offset).is_some() {
                (self.without_version_for_arrays).extend(loops.clone().next());
            }
            self.with_slow_call.extend(loops);
        }
        if record.loop_depth > 0 {
            self.add_signs_of_second_loop(record, position, outline);
        }
        if names.module_origin(position.module) != ModuleOrigin::Program {
            return None;
        }
        if record.kind == AccessKind::Read {
            let is_fast = record.cost == AccessCost::Free;
            self.add_reads(SameReads::at(position, names), is_fast);
        }
        if (record.kind, record.cost) == (AccessKind::Store, AccessCost::Free)
            && record.level == KnowledgeLevel::Unknown
            && record.layout_id().is_none()
        {
            self.fast_stores_into_unknown_objects.insert(position);
        }
        Some(())
    }

    fn has_guard_for(&self, element: Position, names: Names<'_>) -> bool {
        elements_read_at(element, names).is_some_and(|it| self.guarded_elements.contains(&it))
    }

    fn extend(&mut self, other: KnownLoops) {
        self.only_calls_left.extend(other.only_calls_left);
        self.callbacks_in_loops.extend(other.callbacks_in_loops);
        self.with_slow_call.extend(other.with_slow_call);
        (self.without_version_for_arrays).extend(other.without_version_for_arrays);
        self.compiled_twice.extend(other.compiled_twice);
        self.generators_left.extend(other.generators_left);
        (self.slow_reads_of_same_objects).extend(other.slow_reads_of_same_objects);
        (self.fast_stores_into_unknown_objects).extend(other.fast_stores_into_unknown_objects);
        for (scope, count) in other.lookups {
            self.add_lookups(scope, count);
        }
        for (reads, are_fast) in other.reads {
            self.add_reads(reads, are_fast);
        }
    }

    /// The engine sees the loops around code that it has put in the place of a call, but not those around other calls.
    fn frequency_without_waits(&self, record: &AccessRecord, names: Names<'_>) -> Frequency {
        if record.loop_depth > 0 {
            return Frequency::EachIteration;
        }
        if (record.function_id()).is_some_and(|it| names.is_module_body(it)) {
            return Frequency::Once;
        }
        let place = position_of(record.location);
        let Some((mut place, outline)) = place.and_then(|it| Some((it, names.outline(it.module)?)))
        else {
            return Frequency::EachCall;
        };
        let mut sees_loops = true;
        for callers in 0..MAX_CALLERS_FOLLOWED {
            sees_loops &= !outline.is_in_function_run_in_place(place.offset);
            place.offset = match outline.runner_of(place.offset) {
                // The compiler has written the function.
                Runner::TopLevel if callers == 0 => break,
                Runner::TopLevel | Runner::RunsOnce => return Frequency::Once,
                Runner::Callback { .. } if !sees_loops => break,
                Runner::Callback { scope, call_at } => {
                    if !self.callbacks_in_loops.contains(&(place.module, scope)) {
                        return Frequency::EachIteration;
                    }
                    call_at
                }
                Runner::OnlyCall { at: offset }
                    if !self.only_calls_left.contains(&Position { offset, ..place }) =>
                {
                    offset
                }
                Runner::OnlyUse { at } => {
                    sees_loops = false;
                    at
                }
                Runner::OnlyCall { .. } | Runner::Unknown => break,
            };
            if !sees_loops && outline.is_directly_in_loop(place.offset) {
                break;
            }
        }
        Frequency::EachCall
    }
}

impl<'a> KnownPlaces<'a> {
    fn add_read_of_function(&mut self, read: &SlowRecord<'_>, names: Names<'a>) -> Option<()> {
        use TypeOriginReason::{
            BuiltinResult, CallResult, CaughtException, ExposedObject, ExposedVariable,
            OutsideCaller, PropertyRead,
        };
        let origin = read.origin?;
        let made_by = bind_at_origin(&origin, names);
        let is_from_outside = matches!(
            origin.reason,
            BuiltinResult | CallResult | CaughtException | ExposedVariable | PropertyRead
        );
        if let Some((at, bind)) = bind_around(read.position()?, names)
            && (is_from_outside && made_by != Some(at)
                || origin.reason == OutsideCaller && !bind.is_method_of_this)
        {
            let place = place_of(&origin, names).filter(|&it| names.is_written_at(b"new", it));
            match place.filter(|_| origin.reason == CallResult) {
                Some(new) => self.binds_of_methods_of_new_objects.push((at, new)),
                None => _ = self.binds_of_unseen_functions.insert(at),
            }
        }
        let call = call_behind(read.record, names)?;
        if let Some(bind) = made_by.filter(|&it| it != call && origin.reason != ExposedObject) {
            (self.calls_of_bound_functions).insert(call, (bind, BoundCall::OfField));
        } else if is_from_outside
            && names.outline_says(Outline::is_call_of_foreign_method, Some(call))
        {
            let class = names.layout_name(own_layout_of(read.record, names)?);
            self.add_departure(HandoverKind::Receiver, call, class, read.record, names);
        }
        Some(())
    }

    fn add_departure(
        &mut self,
        kind: HandoverKind,
        place: Position,
        class: &'a [u8],
        access: &AccessRecord,
        names: Names<'a>,
    ) {
        let departure = Departure {
            kind,
            value: place,
            operation: place,
            is_behind_relay: false,
        };
        let class = self.homes.class_of(class, access, names);
        (self.departures).extend((!class.0.is_empty()).then_some((class, departure)));
    }

    fn add_binds_of_methods_of_unseen_classes(&mut self) {
        let binds = self.binds_of_methods_of_new_objects.iter();
        let binds = binds.filter(|it| self.calls_of_unseen_code.contains(&it.1));
        self.binds_of_unseen_functions.extend(binds.map(|it| it.0));
    }

    fn sees_function_bound_at(&self, place: Position, names: Names<'_>) -> bool {
        bind_at(Some(place), names).is_some() && !self.binds_of_unseen_functions.contains(&place)
    }

    /// An arrow function in its place would keep the arguments of the call in sight.
    fn bind_that_gets_arguments_of(&self, call: Position, names: Names<'_>) -> Option<Position> {
        let bind = (self.calls_of_bound_functions.get(&call)).map_or(call, |it| it.0);
        self.sees_function_bound_at(bind, names).then_some(bind)
    }

    /// An arrow function in its place would speed up the call.
    fn bind_that_slows_down(&self, call: Position, names: Names<'_>) -> Option<Position> {
        let (bind, kind) = match self.calls_of_bound_functions.get(&call) {
            Some(&(bind, kind)) => (bind, Some(kind)),
            None => (call, None),
        };
        let is_seen = self.sees_function_bound_at(bind, names);
        let gains = match kind {
            None | Some(BoundCall::OfField) => {
                is_seen || bind_at(Some(bind), names)?.looks_like_function
            }
            Some(BoundCall::OfVariable) => is_seen,
            Some(BoundCall::PerElement) => is_seen && self.calls_of_builtin_methods.contains(&call),
        };
        gains.then_some(bind)
    }

    /// The slow call runs as often as the operation that gets its result.
    fn bind_that_hides_result(&self, slow: &SlowRecord<'_>, names: Names<'_>) -> Option<Position> {
        use TypeOriginReason::{CallResult, CheckedResult};
        let origin = (slow.origin).filter(|it| matches!(it.reason, CallResult | CheckedResult))?;
        let call = place_of(&origin, names).filter(|it| self.calls_of_unseen_code.contains(it))?;
        let &(bind, kind) = self.calls_of_bound_functions.get(&call)?;
        let scope = names.outline(call.module)?.scope_of(call.offset);
        (kind != BoundCall::PerElement
            && slow.scope == scope.map(|it| (call.module, it))
            && bind_at(Some(bind), names)?.work != Work::Unknown
            && self.sees_function_bound_at(bind, names))
        .then_some(bind)
    }

    fn blame_bind(&self, slow: &mut SlowRecord<'_>, names: Names<'_>) -> Option<()> {
        use TypeOriginReason::{ExposedObject, OutsideCaller};
        let call = call_behind(slow.record, names);
        let bind = match call.and_then(|it| self.bind_that_slows_down(it, names)) {
            Some(bind) => bind,
            None if let Some(bind) = self.bind_that_hides_result(slow, names) => {
                slow.is_consequence = true;
                bind
            }
            None => {
                let origin = slow.origin.filter(|it| it.reason != ExposedObject)?;
                let bind = bind_at_origin(&origin, names);
                let bind = bind.filter(|&it| self.sees_function_bound_at(it, names))?;
                slow.is_behind_bind =
                    origin.reason == OutsideCaller || slow.class == OperationClass::Operator;
                bind
            }
        };
        slow.origin = Some(result_of_bind(bind));
        Some(())
    }

    fn add(&mut self, slow: &SlowRecord<'_>, names: Names<'a>) -> Option<()> {
        if slow.module_origin == ModuleOrigin::Program {
            if slow.record.kind == AccessKind::Read {
                self.add_read_of_function(slow, names);
            }
            let reason = slow.origin.map(|it| it.reason);
            match (slow.record.kind, slow.record.cost) {
                (AccessKind::Call | AccessKind::Construct, _)
                    if reason != Some(TypeOriginReason::ManyFunctions) =>
                {
                    self.calls_of_unseen_code.extend(slow.position());
                }
                (AccessKind::Store, AccessCost::ByName) => {
                    (self.stores_by_name).extend(slow.position().map(|it| (it, reason)));
                }
                _ => {}
            }
            let changes_shape = match slow.record.kind {
                AccessKind::Delete => true,
                AccessKind::Store => {
                    computed_use_at(slow.position(), names) == Some(ComputedUse::Store)
                }
                _ => false,
            };
            if changes_shape && slow.record.cost == AccessCost::ByName {
                let class = slow.record.layout_id().map(|it| names.layout_name(it));
                let class = class.map(|it| self.homes.class_of(it, slow.record, names));
                (self.changes_of_shapes).extend(slow.position().map(|it| (it, class)));
            }
        }
        let (origin, place) = (slow.origin?, slow.place(names)?);
        let name = names.text(origin.name);
        let is_written = || names.member_at(place).map(|it| it.0) == Some(name);
        match origin.reason {
            TypeOriginReason::PropertyRead if name == b"__proto__" && !is_written() => {
                self.calls_of_unseen_parents.insert(place);
                (self.classes_with_unseen_parent).insert(class_of(place, names)?);
                if slow.class == OperationClass::Call {
                    let constructor = slow.record.function_id()?;
                    let files = self.heirs.entry(names.function_name(constructor));
                    files.or_default().push(place.module);
                }
            }
            TypeOriginReason::BuiltinProperty => {
                let member = names.outline(place.module)?.member_at(place.offset)?;
                let offset = member.name.start;
                (self.calls_of_builtin_methods).insert(Position { offset, ..place });
            }
            TypeOriginReason::ExposedObject => {
                self.places_of_exposures.insert(place);
                let class = self.homes.class_of(name, slow.record, names);
                let first = self.exposures_by_class.entry(class).or_insert(origin);
                if position_of(origin.location) < position_of(first.location) {
                    *first = origin;
                }
                let access = slow.position()?;
                if (slow.record.kind, slow.module_origin)
                    == (AccessKind::Store, ModuleOrigin::Program)
                    && computed_use_at(Some(access), names) == Some(ComputedUse::Store)
                {
                    self.add_departure(HandoverKind::StoreByKey, access, name, slow.record, names);
                }
                let outline = names.outline(access.module)?;
                let is_own_method =
                    |it: &&Member| it.is_called && !outline.is_foreign_call(it.name.start);
                if let Some(method) = outline.member_at(access.offset).filter(is_own_method) {
                    let offset = method.name.start;
                    (self.calls_on_exposed_objects).insert(Position { offset, ..access });
                }
                if let ComputedUse::Call { object_at: offset } =
                    computed_use_at(Some(place), names)?
                    && slow.position() == Some(Position { offset, ..place })
                {
                    self.computed_calls_on_known_objects.insert(place);
                }
            }
            _ => {}
        }
        Some(())
    }

    fn is_heir(&self, class: &[u8], access: &AccessRecord, names: Names<'_>) -> bool {
        self.heirs.get(class).is_some_and(|files| {
            let home = self.homes.of_class(class, access, names);
            home.is_none_or(|it| files.contains(&it))
        })
    }

    fn is_in_heir(&self, place: Option<Position>, names: Names<'_>) -> bool {
        let class = place.and_then(|it| class_of(it, names));
        class.is_some_and(|it| self.classes_with_unseen_parent.contains(&it))
    }
}

/// What the engine's place of an exposed object says. It isn't always the line that is to blame.
fn exposure_at(place: Option<Position>, known: &KnownPlaces<'_>, names: Names<'_>) -> Exposure {
    let keeps_it = |place: Position| {
        is_method_of_data(names.word_at(place)) && !known.calls_of_unseen_code.contains(&place)
    };
    if names.outline_says(Outline::is_direct_eval, place) {
        Exposure::SeenByEval
    } else if names.outline_says(Outline::is_foreign_call, place) && !place.is_some_and(keeps_it) {
        Exposure::PassedOn
    } else {
        Exposure::Unknown
    }
}

/// Where the program gives its objects away.
#[derive(Default)]
struct Handovers<'a> {
    by_type: FxHashMap<TypeName<'a>, Vec<Departure>>,
    /// The engine knows the method, which may be one of Node.js.
    to_known_methods_by_type: FxHashMap<TypeName<'a>, Vec<Departure>>,
    /// From an operation to the arguments of the calls that lead there.
    values_behind_relays: FxHashMap<Position, Vec<Position>>,
    types_by_field: FxHashMap<&'a [u8], Vec<TypeName<'a>>>,
    of_literals_by_field: FxHashMap<&'a [u8], Vec<Departure>>,
    of_arrays: FxHashMap<Position, Vec<Departure>>,
    calls_that_change_shapes: BTreeSet<Position>,
    evals_by_class: FxHashMap<TypeName<'a>, Position>,
    changes_of_any_object: Arc<[Position]>,
    changes_by_class: FxHashMap<TypeName<'a>, Arc<[Position]>>,
}

impl<'a> Handovers<'a> {
    fn new(known: &KnownPlaces<'a>, names: Names<'a>) -> Handovers<'a> {
        // The name of a field only tells its type if the declarations agree.
        let mut types_of_fields = FxHashMap::default();
        for (module, outline) in names.outlines_of_program() {
            let word_at = |&offset: &u32| names.word_at(Position { module, offset });
            let type_at = |offset| known.homes.seen_from(word_at(offset), module);
            for (field, written) in outline.types_of_fields() {
                let types = || written.iter().map(type_at);
                let known = types_of_fields.entry(*field);
                let known: &mut Vec<_> = known.or_insert_with(|| types().collect());
                if !known.iter().copied().eq(types()) {
                    known.clear();
                }
            }
        }
        let may_be_of_runtime = |call| {
            let method = names.word_at(call);
            names.outline_says(Outline::is_call_of_foreign_method, Some(call))
                && !is_method_of_collection(method)
                && !is_method_of_data(method)
        };
        let is_blamed = |store| {
            known.places_of_exposures.contains(&store)
                && (known.loops.fast_stores_into_unknown_objects).contains(&store)
        };
        let mut handovers = Handovers::default();
        for &(class, departure) in &known.departures {
            let is_unseen = known.calls_of_unseen_code.contains(&departure.operation);
            if departure.kind != HandoverKind::Receiver {
                handovers.by_type.entry(class).or_default().push(departure);
            } else if let Some(bind) = known.bind_that_slows_down(departure.operation, names) {
                handovers.by_type.entry(class).or_default().push(Departure {
                    kind: HandoverKind::Bind,
                    value: bind,
                    operation: bind,
                    ..departure
                });
            } else if is_unseen {
                handovers.by_type.entry(class).or_default().push(departure);
            }
        }
        let mut of_literals: FxHashMap<_, Vec<_>> = FxHashMap::default();
        for (module, outline) in names.outlines_of_program() {
            let at = |offset| Position { module, offset };
            let word_at = |offset| names.word_at(at(offset));
            let type_at = |offset| known.homes.seen_from(word_at(offset), module);
            let is_into_literal = |store| {
                let reading = reading_at(Some(store), names);
                reading.is_some_and(|it| it.source_kind == SourceKind::ObjectLiteral)
            };
            let calls = outline.calls_that_change_shapes().iter();
            (handovers.calls_that_change_shapes).extend(calls.map(|&it| at(it)));
            let seen = outline.classes_seen_by_eval();
            (handovers.evals_by_class).extend(seen.map(|(name, eval)| (type_at(name), at(eval))));
            for handover in outline.handovers() {
                let operation = Position {
                    module: handover.to.module_of_operation.unwrap_or(module),
                    offset: handover.to.operation_at,
                };
                let bind = known.bind_that_gets_arguments_of(operation, names);
                let (mut by_type, mut is_last_resort) = (&mut handovers.by_type, false);
                let kind = match handover.to.kind {
                    _ if bind.is_some() => HandoverKind::Bind,
                    _ if known.calls_on_exposed_objects.contains(&operation) => continue,
                    _ if known.calls_of_unseen_code.contains(&operation) => HandoverKind::Call,
                    HandoverKind::Call if may_be_of_runtime(operation) => {
                        (by_type, is_last_resort) = (&mut handovers.to_known_methods_by_type, true);
                        HandoverKind::Call
                    }
                    HandoverKind::Call => continue,
                    HandoverKind::Store => match known.stores_by_name.get(&operation) {
                        Some(Some(TypeOriginReason::ComputedName)) => HandoverKind::StoreByKey,
                        Some(_) if !is_into_literal(operation) => HandoverKind::Store,
                        None if is_blamed(operation) => HandoverKind::Store,
                        _ => continue,
                    },
                    kind => kind,
                };
                let departure = Departure {
                    kind,
                    value: at(handover.at),
                    operation: bind.unwrap_or(operation),
                    is_behind_relay: handover.to.is_behind_relay,
                };
                match handover.subject {
                    Subject::TypeNamedAt(name) => {
                        by_type.entry(type_at(name)).or_default().push(departure);
                    }
                    Subject::Field(name) => {
                        for &name in types_of_fields.get(&name).into_iter().flatten() {
                            by_type.entry(name).or_default().push(departure);
                        }
                    }
                    _ if is_last_resort => {}
                    Subject::ObjectLiteralAt(start) => {
                        of_literals.entry(start).or_default().push(departure);
                    }
                    Subject::ArrayLiteralAt(start) => {
                        let departures = handovers.of_arrays.entry(at(start)).or_default();
                        departures.push(departure);
                    }
                }
            }
            for (start, mut departures) in of_literals.drain() {
                departures.shared_sort_unstable();
                departures.truncate(MAX_LISTED_USES);
                for name in outline.fields_of_literal(start) {
                    let with_field = handovers.of_literals_by_field.entry(word_at(name));
                    with_field.or_default().extend(&departures);
                }
            }
        }
        for (module, outline) in names.outlines_of_program() {
            let word_at = |offset| names.word_at(Position { module, offset });
            for &(holder, field) in outline.fields_of_types() {
                let holder = known.homes.seen_from(word_at(holder), module);
                if handovers.by_type.contains_key(&holder) {
                    let types = handovers.types_by_field.entry(word_at(field)).or_default();
                    if types.first() != Some(&holder) {
                        types.push(holder);
                    }
                }
            }
        }
        let by_field = handovers.of_literals_by_field.values_mut();
        let to_known_methods = handovers.to_known_methods_by_type.values_mut();
        for departures in (handovers.by_type.values_mut().chain(by_field)).chain(to_known_methods) {
            let direct = departures.iter().filter(|it| !it.is_behind_relay);
            let direct: FxHashSet<_> = direct.map(|it| it.operation).collect();
            let is_implied =
                |it: &mut Departure| it.is_behind_relay && direct.contains(&it.operation);
            for it in departures.extract_if(.., is_implied) {
                let values = handovers.values_behind_relays.entry(it.operation);
                values.or_default().push(it.value);
            }
            departures.shared_sort_unstable();
            departures.dedup();
        }
        for values in handovers.values_behind_relays.values_mut() {
            values.shared_sort_unstable();
            values.dedup();
        }
        handovers.group_changes_of_shapes(known);
        handovers
    }

    fn group_changes_of_shapes(&mut self, known: &KnownPlaces<'a>) {
        let calls = &self.calls_that_change_shapes;
        let (mut of_any, mut by_class) = (calls.clone(), FxHashMap::<_, BTreeSet<_>>::default());
        for (&place, &class) in &known.changes_of_shapes {
            match class {
                Some(class) => by_class.entry(class).or_default().insert(place),
                None => of_any.insert(place),
            };
        }
        for (&class, departures) in &self.by_type {
            let operations = departures.iter().map(|it| it.operation);
            for call in operations.filter(|it| calls.contains(it)) {
                by_class.entry(class).or_default().insert(call);
            }
        }
        self.changes_of_any_object = of_any.into_iter().collect();
        let by_class = by_class.into_iter();
        self.changes_by_class = (by_class.map(|it| (it.0, it.1.into_iter().collect()))).collect();
    }

    fn of_objects<'s>(
        &'s self,
        class: TypeName<'s>,
        access: Position,
        names: Names<'_>,
    ) -> Option<&'s [Departure]> {
        if !class.0.is_empty() {
            return Some(self.by_type.get(&class)?);
        }
        let field = names.member_at(access)?.0;
        match self.types_by_field.get(field).map(|it| &it[..]) {
            Some([only]) => Some(self.by_type.get(only)?),
            Some(_) => None,
            None => Some(self.of_literals_by_field.get(field)?),
        }
    }

    /// It's the object in front of the method that gets away, and no argument.
    fn is_passed_as_this(
        &self,
        call: Position,
        class: TypeName<'_>,
        access: &AccessRecord,
        names: Names<'_>,
    ) -> bool {
        let is_argument = |it: &Departure| it.operation == call && it.value != call;
        let departures = || self.of_objects(class, position_of(access.location)?, names);
        names.outline_says(Outline::is_call_of_foreign_method, Some(call))
            && names.has_field(class.0, access.layout_id(), names.word_at(call))
            && !departures().unwrap_or_default().iter().any(is_argument)
    }

    /// Nothing if neither is to blame.
    fn blame_bind_or_field<'r>(
        &'r self,
        slow: &mut SlowRecord<'r>,
        known: &KnownPlaces<'r>,
        names: Names<'r>,
    ) -> Option<()> {
        let origin = slow.origin?;
        let (name, place) = (names.text(origin.name), place_of(&origin, names)?);
        let class = known.homes.class_of(name, slow.record, names);
        if known.is_heir(name, slow.record, names) {
            return None;
        }
        let Some(bind) = known.bind_that_gets_arguments_of(place, names) else {
            (self.is_passed_as_this(place, class, slow.record, names)).then_some(())?;
            match known.bind_that_slows_down(place, names) {
                Some(bind) => slow.origin = Some(result_of_bind(bind)),
                None => slow.is_passed_as_this = true,
            }
            return Some(());
        };
        let departures = self.of_objects(class, slow.position()?, names);
        slow.handovers = of_kind(departures.unwrap_or_default(), HandoverKind::Bind);
        let first = slow.handovers.first();
        slow.origin = Some(result_of_bind(first.map_or(bind, |it| it.operation)));
        Some(())
    }

    fn place_like_exposure_of<'r>(
        &'r self,
        class: TypeName<'r>,
        slow: &mut SlowRecord<'r>,
        known: &KnownPlaces<'r>,
        names: Names<'r>,
    ) -> Option<()> {
        let exposure = known.exposures_by_class.get(&class);
        slow.origin = Some(*exposure.filter(|_| !class.0.is_empty())?);
        slow.is_consequence = true;
        self.place(slow, known, names)
    }

    fn place<'r>(
        &'r self,
        slow: &mut SlowRecord<'r>,
        known: &KnownPlaces<'r>,
        names: Names<'r>,
    ) -> Option<()> {
        use TypeOriginReason::{ExposedObject, ExposedVariable, OtherValue, PropertyRead};
        let access = slow.position()?;
        let eval = slow.origin.and_then(|origin| {
            let place = place_of(&origin, names).unwrap_or(access);
            match origin.reason {
                ExposedObject | ExposedVariable => {
                    eval_that_sees(place, names).or_else(|| eval_that_assigns(place, names))
                }
                PropertyRead => eval_that_assigns(place, names),
                _ => None,
            }
        });
        if eval.is_some() {
            slow.origin = eval;
            return Some(());
        }
        if let Some(load) = slow.origin.and_then(|it| load_into(&it, names)) {
            slow.origin = Some(load);
            return Some(());
        }
        if known.blame_bind(slow, names).is_some() {
            return Some(());
        }
        let (name, handovers) = match slow.origin {
            Some(origin) if origin.reason == ExposedObject => {
                if self.blame_bind_or_field(slow, known, names).is_some() {
                    return Some(());
                }
                let (name, place) = (names.text(origin.name), place_of(&origin, names));
                let is_to_move = exposure_at(place, known, names) == Exposure::Unknown
                    && computed_use_at(place.or(Some(access)), names).is_none()
                    && load_at(place, names).is_none()
                    && !known.is_heir(name, slow.record, names);
                is_to_move.then_some(())?;
                let is_class = names.outline_says(Outline::is_method, place)
                    || place.is_some_and(|it| names.is_written_at(b"class", it));
                let variable = place.filter(|_| name.is_empty() && is_class);
                let variable = variable.and_then(|it| variable_of_class_at(it, names));
                let class = (known.homes).class_of(variable.unwrap_or(name), slow.record, names);
                if let Some(&eval) = self.evals_by_class.get(&class) {
                    slow.origin = Some(origin_at(eval, ExposedObject));
                    return Some(());
                }
                let handovers = self.of_objects(class, access, names).or_else(|| {
                    let last_resort = self.to_known_methods_by_type.get(&class)?;
                    place.is_none().then_some(&last_resort[..])
                });
                let Some(handovers) = handovers else {
                    slow.origin = Some(eval_behind(access, names)?);
                    return Some(());
                };
                (origin.name, handovers)
            }
            Some(origin) if builtin_of(origin.builtin) == Some(BuiltinId::ArrayPrototypeValues) => {
                slow.origin = Some(eval_behind(place_of(&origin, names)?, names)?);
                return Some(());
            }
            Some(origin) if is_result_of_decorators(&origin) || slow.is_on_exposed_this(names) => {
                let place = place_of(&origin, names)?;
                let name = (known.homes).seen_from(name_of_class_at(place, names)?, place.module);
                let handovers = self.by_type.get(&name).map_or(&[][..], |it| it);
                let class = (names.outline(place.module)?).range_of_class_at(place.offset)?;
                let before = |offset| {
                    let place = (HandoverKind::Decorator, Position { offset, ..place });
                    handovers.partition_point(|it| (it.kind, it.value) < place)
                };
                let decorators = &handovers[before(class.start)..before(class.end)];
                let binds_method = |it: &&Departure| {
                    bind_at(Some(it.operation), names).is_some_and(|bind| {
                        let (module, offset) = (it.operation.module, bind.read_at);
                        names.is_written_at(names.text(origin.name), Position { module, offset })
                    })
                };
                let binds = of_kind(handovers, HandoverKind::Bind).iter();
                if !decorators.is_empty() || known.is_in_heir(Some(place), names) {
                    (origin.name, decorators)
                } else if let Some(bind) = binds.take(MAX_LISTED_USES).find(binds_method) {
                    slow.origin = Some(result_of_bind(bind.operation));
                    slow.is_behind_bind = true;
                    return Some(());
                } else {
                    return self.place_like_exposure_of(name, slow, known, names);
                }
            }
            // What the program stores is one value among those that the other code may store.
            Some(origin) if origin.reason == OtherValue && slow.record.has_other_origins != 0 => {
                let class = names.layout_name(own_layout_of(slow.record, names)?);
                let class = known.homes.class_of(class, slow.record, names);
                return self.place_like_exposure_of(class, slow, known, names);
            }
            None if slow.record.level == KnowledgeLevel::Proven => {
                let name = names.range_of_layout_name(slow.record.layout_id()?)?;
                let class = known.homes.class_of(names.text(name), slow.record, names);
                let handovers = self.of_objects(class, access, names)?;
                let casts = handovers.partition_point(|it| it.kind <= HandoverKind::Cast);
                (name, &handovers[..casts])
            }
            _ => return None,
        };
        let first = handovers.first()?;
        slow.origin = Some(match first.kind {
            HandoverKind::Decorator => origin_at(first.value, ExposedObject),
            HandoverKind::Bind => result_of_bind(first.operation),
            HandoverKind::StoreByKey => origin_at(first.operation, TypeOriginReason::ComputedName),
            _ => TypeOriginRecord {
                name,
                ..origin_at(first.value, ExposedObject)
            },
        });
        slow.handovers = handovers;
        Some(())
    }

    /// Apart from the calls of built-in functions, which have less to do with a smaller copy.
    fn places_that_need_copies(
        &self,
        slow: &SlowRecord<'_>,
        cause: &Cause,
        known: &KnownPlaces<'_>,
        names: Names<'_>,
    ) -> Vec<Position> {
        use HandoverKind::{Call, Import, Receiver, Store};
        let of_class = || {
            let class = names.text(slow.origin?.name);
            let class = known.homes.class_of(class, slow.record, names);
            self.of_objects(class, slow.position()?, names)
        };
        let (place, departures) = match slow.handovers {
            [] => (cause.position, of_class().unwrap_or_default()),
            handovers => (None, handovers),
        };
        let place = place.filter(|_| !cause.is_in_package);
        let departures = departures.iter().filter(|it| {
            matches!(it.kind, Call | Import | Receiver | Store)
                && (it.kind == Receiver) == (cause.exposure == Exposure::PassedAsThis)
        });
        let direct = departures.map(|it| (it.value, it.operation));
        let direct = (place.map(|it| (it, it)).into_iter()).chain(direct);
        let direct =
            direct.filter(|it| !names.outline_says(Outline::is_call_of_builtin, Some(it.1)));
        let is_usual = |outline: &Outline, offset| outline.reach_of(offset).is_some();
        let places = direct.flat_map(|(value, operation)| {
            let relayed = self.values_behind_relays.get(&operation);
            let relayed = relayed.filter(|_| names.outline_says(is_usual, Some(value)));
            once(value).chain(relayed.into_iter().flatten().copied())
        });
        places.take(MAX_LISTED_USES).collect()
    }

    /// The engine names one of the places that have the same effect.
    fn places_like(
        &self,
        slow: &SlowRecord<'_>,
        known: &KnownPlaces<'_>,
        names: Names<'_>,
    ) -> Option<SimilarPlaces> {
        if let [first, others @ ..] = slow.handovers {
            let others = others
                .iter()
                .filter(|it| it.kind != HandoverKind::Decorator);
            let others = others.filter(|it| it.exposure() == first.exposure());
            let mut seen = FxHashSet::from_iter([first.value]);
            let places = others.map(|it| it.value);
            return Some(places.filter(|&it| seen.insert(it)).collect());
        }
        let origin = slow.origin?;
        let (class, place) = (names.text(origin.name), place_of(&origin, names)?);
        if origin.reason == TypeOriginReason::ExposedObject
            && slow.exposure(known, names) == Exposure::SeenByEval
        {
            let evals = names.outline(place.module)?.direct_evals().iter();
            let evals = evals.map(|&offset| Position { offset, ..place });
            return Some(evals.filter(|&it| it != place).collect());
        }
        let class = known.homes.class_of(class, slow.record, names);
        let departures = self.of_objects(class, slow.position()?, names);
        let departures = departures.unwrap_or_default().iter();
        let departures = departures.filter(|it| it.operation != place);
        let mut places: Vec<Position> = match origin.reason {
            TypeOriginReason::ExposedObject => {
                let exposure = slow.exposure(known, names);
                let departures = departures.filter(|it| it.exposure() == exposure);
                departures.map(|it| it.value).collect()
            }
            TypeOriginReason::ChangedShape => {
                let may_be_any_object = match known.changes_of_shapes.get(&place) {
                    Some(class) => class.is_none(),
                    None => class.0.is_empty(),
                };
                if may_be_any_object || !class.0.is_empty() {
                    let of_class = self.changes_by_class.get(&class);
                    let shared = [
                        may_be_any_object.then_some(&self.changes_of_any_object),
                        of_class.filter(|_| !class.0.is_empty()),
                    ];
                    let shared = shared.map(|it| it.cloned());
                    let own = Vec::new();
                    return Some(SimilarPlaces { own, shared });
                }
                let operations = departures.map(|it| it.operation);
                (operations.filter(|it| self.calls_that_change_shapes.contains(it))).collect()
            }
            _ => return None,
        };
        places.shared_sort_unstable();
        places.dedup();
        Some(places.into_iter().collect())
    }
}

fn of_kind(sorted: &[Departure], kind: HandoverKind) -> &[Departure] {
    &sorted
        [sorted.partition_point(|it| it.kind < kind)..sorted.partition_point(|it| it.kind <= kind)]
}

/// What an exposed object or array holds is unknown for the same reason, which the engine doesn't say.
#[derive(Default)]
struct ReadsOfExposedObjects<'r> {
    by_read: FxHashMap<Position, SlowRecord<'r>>,
    by_place: FxHashMap<Position, SlowRecord<'r>>,
}

impl<'r> ReadsOfExposedObjects<'r> {
    fn add(
        &mut self,
        slow: &SlowRecord<'r>,
        known: &KnownPlaces<'_>,
        names: Names<'_>,
    ) -> Option<()> {
        use TypeOriginReason::{ChangedShape, ExposedObject};
        let origin = slow.origin?;
        let place = place_of(&origin, names)?;
        if slow.record.kind == AccessKind::Read
            && names.module_origin(place.module) == ModuleOrigin::Program
            && match origin.reason {
                ChangedShape => true,
                ExposedObject => slow.exposure(known, names) != Exposure::Unknown,
                _ => is_result_of_bind(&origin, names),
            }
        {
            self.by_read.insert(slow.position()?, *slow);
            self.by_place.entry(place).or_insert(*slow);
        }
        Some(())
    }

    fn adopt(
        &self,
        slow: &mut SlowRecord<'r>,
        handovers: &Handovers<'_>,
        names: Names<'_>,
    ) -> Option<()> {
        let origin = slow.origin?;
        let place = place_of(&origin, names)?;
        let read = match (origin.reason, builtin_of(origin.builtin)) {
            (TypeOriginReason::PropertyRead, _) => self.by_read.get(&place)?,
            (TypeOriginReason::BuiltinResult, Some(BuiltinId::ArrayPrototypeValues)) => {
                let offset = reading_at(Some(place), names)?.source.start;
                let departures = handovers.of_arrays.get(&Position { offset, ..place })?;
                let mut places = departures.iter().flat_map(|it| [it.value, it.operation]);
                places.find_map(|it| self.by_place.get(&it))?
            }
            _ => return None,
        };
        (slow.origin, slow.handovers) = (read.origin, read.handovers);
        slow.is_behind_bind = read.is_behind_bind;
        slow.is_passed_as_this = read.is_passed_as_this;
        slow.is_consequence = true;
        Some(())
    }
}

fn sorts(call: Option<Position>, names: Names<'_>) -> bool {
    call.is_some_and(|it| matches!(names.word_at(it), b"sort" | b"toSorted"))
}

/// To sort takes longer if the array is known.
fn is_call_of_list_method(cause: &Cause, names: Names<'_>) -> bool {
    let is_call =
        |it: &SlowOperation| it.is(OperationClass::Call) && it.position() == cause.position;
    names.outline_says(Outline::loops_over_older_list, cause.position)
        && !sorts(cause.position, names)
        && cause.affected.iter().any(is_call)
}

/// What counts is the call for each element, and what the function does.
fn look_into_callback(cause: &mut Cause, names: Names<'_>) {
    let place = cause.position;
    cause.pass_over(|it| !it.is(OperationClass::Call) || it.position() != place);
    let end = place.and_then(|call| {
        let offset = names.outline(call.module)?.end_of_callback(call.offset)?;
        Some(Position { offset, ..call })
    });
    for call in &mut cause.affected {
        call.frequency = (call.frequency).min(highest_frequency_at(end, names));
        if names.outline_says(Outline::is_beside_loop, end)
            || !names.outline_says(Outline::has_short_callback, place)
        {
            call.relief = Relief::CallsLongFunction;
        }
    }
}

fn is_part_of_bind(operation: &SlowOperation, cause: &Cause, names: Names<'_>) -> bool {
    let bind = bind_at(cause.position, names).filter(|_| cause.topic == Topic::BoundFunction);
    (bind.zip(operation.position())).is_some_and(|(bind, it)| {
        cause.position.map(|it| it.module) == Some(it.module)
            && (bind.callee.contains(&it.offset) || bind.read_at == it.offset)
    })
}

/// What counts is how the function gets called, and what it does.
fn look_behind_bind(cause: &mut Cause, known: &KnownPlaces<'_>, names: Names<'_>) {
    let work = bind_at(cause.position, names).map_or(Work::Unknown, |it| it.work);
    let is_part = |it: &SlowOperation| is_part_of_bind(it, cause, names);
    let calls = (cause.affected.iter()).filter(|it| it.is(OperationClass::Call) && !is_part(it));
    let with_call: FxHashSet<_> = calls.map(|it| it.scope).collect();
    let way_of = |it: &SlowOperation| {
        let call = call_behind(&it.record, names)?;
        Some(known.calls_of_bound_functions.get(&call)?.1)
    };
    let relief_of = |it: &SlowOperation| match work {
        _ if !it.is_in_loop => it.relief,
        _ if it.is_behind_bind => Relief::IsCalledDirectly,
        Work::Loop if with_call.contains(&it.scope) => Relief::CallsLongFunction,
        Work::Unknown
            if it.finds_method && way_of(it) != Some(BoundCall::OfField) && !is_part(it) =>
        {
            Relief::CallsLongFunction
        }
        _ if it.finds_method
            && way_of(it) != Some(BoundCall::PerElement)
            && names.outline_says(Outline::is_beside_loop, it.position()) =>
        {
            Relief::RunsBesideInnerLoop
        }
        _ => it.relief,
    };
    let reliefs: Vec<_> = cause.affected.iter().map(relief_of).collect();
    let operations = (0..).zip(most_frequent(&cause.affected)).zip(&reliefs);
    let first = operations.min_by_key(|&((_, it), &relief)| {
        let is_call = it.is(OperationClass::Call);
        (relief != Relief::None, is_part(it), !is_call)
    });
    let first = first.map_or(0, |it| it.0.0);
    for (operation, relief) in cause.affected.iter_mut().zip(reliefs) {
        operation.relief = relief;
    }
    cause.affected[..=first].rotate_right(1);
}

fn topic_of(cause: &Cause, known: &KnownPlaces<'_>, names: Names<'_>) -> Topic {
    use SourceKind::{Global, ImportOfRuntime};
    use TypeOriginReason::{
        BuiltinProperty, BuiltinResult, CallResult, ChangedShape, ComputedName, ExposedObject,
        ExposedVariable, ManyFunctions, OtherBuiltin, OtherFunction, OtherValue, PropertyRead,
    };
    let Some(origin) = cause.origin else {
        return Topic::Cause(cause.cause);
    };
    let (name, place) = (names.text(origin.name), place_of(&origin, names));
    let is_among = |places: &BTreeSet<Position>| place.is_some_and(|it| places.contains(&it));
    let is_in_heir = || known.is_in_heir(place, names);
    let is_on_global = || {
        reading_at(place, names)
            .is_some_and(|it| matches!(it.source_kind, Global | ImportOfRuntime))
    };
    let stands_there = |text| place.is_some_and(|it| names.is_written_at(text, it));
    let is_written = || {
        place.and_then(|it| names.member_at(it)).map(|it| it.0) == Some(name)
            || stands_there(name) && loop_head_at(place, names).is_none()
    };
    match origin.reason {
        _ if names.outline_says(|outline, _| outline.is_data(), place) => Topic::DataFile,
        _ if cause.exposure == Exposure::Decorated => Topic::Decorator,
        _ if is_result_of_bind(&origin, names) => Topic::BoundFunction,
        ExposedObject if cause.exposure == Exposure::SeenByEval => Topic::Origin(ExposedObject),
        ExposedVariable if name == b"exports" && place.is_some_and(|it| it.offset == 0) => {
            Topic::CommonJsExports
        }
        // The parent gets the class and its instances, and can hand anything back.
        CallResult | OtherFunction | PropertyRead if is_among(&known.calls_of_unseen_parents) => {
            Topic::Inheritance
        }
        OtherFunction if names.outline_says(Outline::is_method, place) && is_in_heir() => {
            Topic::Inheritance
        }
        OtherValue if stands_there(b"this") && is_in_heir() => Topic::Inheritance,
        CallResult if stands_there(b"super") => Topic::Inheritance,
        ExposedObject if !name.is_empty() && known.is_heir(name, &cause.worst().record, names) => {
            Topic::Inheritance
        }
        ManyFunctions if is_among(&known.calls_of_builtin_methods) || is_on_global() => {
            match is_call_of_list_method(cause, names) {
                true => Topic::ListMethod,
                false => Topic::Cause(UnprovenCause::UnknownCallee),
            }
        }
        ExposedObject | PropertyRead if let Some(load) = load_at(place, names) => match load {
            Load::BuiltinModule => Topic::Origin(BuiltinProperty),
            Load::DataFile => Topic::DataFile,
            Load::LikeStaticImport | Load::OtherModule => Topic::DynamicImport,
        },
        // A loop reads the `value` of what its iterator returns.
        PropertyRead if name == b"value" && !is_written() => {
            Topic::Cause(UnprovenCause::UnknownObject)
        }
        // A copy in an array is faster from the second pass on.
        BuiltinProperty
            if loop_head_at(cause.position, names) == Some(LoopHead::OverVariableAgain) =>
        {
            Topic::Cause(UnprovenCause::UnknownObject)
        }
        OtherValue if place.is_none() => Topic::Cause(cause.cause),
        // The list may be a string.
        OtherValue if loop_head_at(place, names).is_some() => {
            Topic::Cause(UnprovenCause::UnknownObject)
        }
        ChangedShape | ExposedObject
            if computed_use_at(cause.position, names) == Some(ComputedUse::Delete)
                || is_among(&known.computed_calls_on_known_objects) =>
        {
            Topic::Origin(ComputedName)
        }
        ExposedObject if computed_use_at(cause.position, names) == Some(ComputedUse::Store) => {
            Topic::Origin(ComputedName)
        }
        // Only a value that isn't an object has an entry point.
        BuiltinResult | CallResult | PropertyRead if position_of(origin.entry).is_some() => {
            Topic::Origin(OtherValue)
        }
        BuiltinResult if constructor_of(cause.origin).is_some() => Topic::Origin(OtherBuiltin),
        _ if is_result_of_other_function(&origin, names) => Topic::Origin(CallResult),
        reason => Topic::Origin(reason),
    }
}

fn finds_method(operation: &SlowOperation, topic: Topic, names: Names<'_>) -> bool {
    use TypeOriginReason::{BuiltinProperty, OtherBuiltin};
    let position = operation.position();
    let is_on_this = || position.is_some_and(|it| names.is_written_at(b"this", it));
    let is_called = |(name, is_called): (&[u8], bool)| {
        is_called && (!comes_from_outside(topic) || !is_method_of_data(name) || is_on_this())
    };
    let steps_iterator = |head| {
        head == LoopHead::Awaits || matches!(topic, Topic::Origin(BuiltinProperty | OtherBuiltin))
    };
    let is_in_own_field = || {
        let call = call_behind(&operation.record, names);
        operation.expects_own_object(names)
            && names.outline_says(Outline::is_call_of_foreign_method, call)
    };
    let is_on_builtin =
        topic == Topic::Origin(BuiltinProperty) && operation.is(OperationClass::PropertyAccess);
    operation.is(OperationClass::Call)
        || is_in_own_field()
        || (operation.is_lookup() || is_on_builtin)
            && (loop_head_at(position, names).is_some_and(steps_iterator)
                || (position.and_then(|it| names.member_at(it))).is_some_and(is_called))
}

/// The place of the origin, if it's in the file of the operation.
fn origin_near(operation: &SlowOperation, cause: &Cause, names: Names<'_>) -> Option<u32> {
    let place = place_of(&cause.origin?, names)?;
    (place.module == operation.position()?.module).then_some(place.offset)
}

fn pace_and_share(
    operation: &SlowOperation,
    cause: &Cause,
    names: Names<'_>,
) -> Option<(Pace, Share)> {
    let has_unseen_caller = cause.topic == Topic::Origin(TypeOriginReason::OutsideCaller);
    // It's the list that needs the copy.
    if gets_arguments_of_callback(operation, cause, names)
        && member_name(operation, names) != Some(b"length")
        && let Some(list) = reading_at(cause.position, names)
    {
        let share = match list.source_kind {
            SourceKind::Data | SourceKind::Expression => Share::All,
            _ => Share::Unknown,
        };
        let since = (list.in_new_list.as_ref()).filter(|_| list.source_kind != SourceKind::Data);
        let since = since.map(|it| it.1);
        return Some((since.unwrap_or(list.paces).at_depth(1), share));
    }
    let reading = operation.reading(names)?;
    let nearby = origin_near(operation, cause, names);
    let depth = operation.record.loop_depth;
    if let Some((call_at, paces)) = reading.in_callback
        && has_unseen_caller
        && nearby == Some(call_at)
    {
        return Some((paces.at_depth(depth), Share::All));
    }
    // A copy that is made there has to be made as often as the list.
    if let (Some((call, paces)), Some(offset)) = (&reading.in_new_list, nearby)
        && call.contains(&offset)
        && (reading.source_kind == SourceKind::Argument || !reading.source.contains(&offset))
    {
        return Some((paces.at_depth(depth), Share::ManyAmongOthers));
    }
    let source = (&reading.source, reading.source_kind);
    let share = share_of(source, operation, cause, names)?;
    let pace = reading.paces.at_depth(depth);
    if matches!(pace, Pace::Once | Pace::Unknown)
        && matches!(share, Share::All | Share::ManyAmongOthers)
        && let Some(place) = operation.position()
        && let Some(outline) = names.outline(place.module)
        && let Some(paces) = nearby.and_then(|it| outline.paces_of_entry(it, &reading.source))
    {
        let has_loop = || !outline.loops_that_run(place.offset).is_empty();
        let pace = match paces.at_depth(depth) {
            // The loop is around one of the calls.
            Pace::EachCall if depth > 0 && !has_loop() => Pace::EachPassAmongCalls,
            pace => pace,
        };
        return Some((pace, Share::All));
    }
    Some((pace, share))
}

fn share_of(
    (source, source_kind): (&Range<u32>, SourceKind),
    operation: &SlowOperation,
    cause: &Cause,
    names: Names<'_>,
) -> Option<Share> {
    use SourceKind::{Argument, ArgumentOfCallback, Import, ImportOfRuntime, SeenByEval, Unknown};
    let nearby = origin_near(operation, cause, names);
    let is_placed = || (cause.origin).is_some_and(|origin| place_of(&origin, names).is_some());
    let has_unseen_caller = cause.topic == Topic::Origin(TypeOriginReason::OutsideCaller);
    let is_in_exposed_function = || {
        let function = operation.record.function_id();
        let name = function.map_or(&[][..], |it| names.function_name(it));
        nearby.is_some_and(|it| source.contains(&it))
            || !name.is_empty() && cause.origin.map(|it| names.text(it.name)) == Some(name)
    };
    let outline = names.outline(operation.position()?.module)?;
    Some(match (source_kind, nearby) {
        (Import, _) if cause.topic == Topic::DataFile => Share::All,
        (ArgumentOfCallback, _) if has_unseen_caller || !is_placed() => Share::All,
        (Argument, _) if has_unseen_caller && is_in_exposed_function() => Share::All,
        (Argument | Import | ImportOfRuntime | SeenByEval | Unknown, _) | (_, None) => {
            Share::Unknown
        }
        // The step of a loop makes the value.
        (_, Some(offset)) if outline.loop_head_at(offset).is_some() => {
            let is_from_step = (outline.reading_at(offset)).is_some_and(|it| it.source == *source);
            match is_from_step && !outline.fills(source) {
                true => Share::All,
                false => Share::Unknown,
            }
        }
        (_, Some(offset)) => outline.share_of(offset, source),
    })
}

fn relief_of_read(read: &SlowOperation, loops: &KnownLoops, names: Names<'_>) -> Option<Relief> {
    let (place, reading) = (read.position()?, read.reading(names)?);
    let is_among = |loops: &FxHashSet<_>| read.scope.is_some_and(|it| loops.contains(&it));
    let has_version = match reading.part {
        _ if read.is(OperationClass::Call) && loop_head_at(Some(place), names).is_none() => {
            return None;
        }
        Part::SameInLoop | Part::SameBehindCondition | Part::ChangingField => {
            let is_moved_out = read.visits != Visits::One && loops.moves_out(reading, read);
            return is_moved_out.then_some(Relief::MovesOutOfLoop);
        }
        _ if read.record.kind == AccessKind::Store => return None,
        Part::Other => return None,
        Part::List => return Some(Relief::OnlyGetsList),
        Part::ListOfInnerLoop => return Some(Relief::RunsBesideInnerLoop),
        Part::ElementAtIndex if !loops.has_guard_for(place, names) => return None,
        Part::ElementAtIndex => true,
        Part::NextElement => !is_among(&loops.without_version_for_arrays),
    };
    Some(match has_version && reading.items != Items::Objects {
        true => Relief::HasVersionForNumbers,
        false => Relief::OnlySteps,
    })
}

fn relief_of_key(key: Option<Key>) -> Relief {
    match key {
        None | Some(Key::OwnName) => Relief::None,
        Some(Key::Name) => Relief::LooksUpName,
        Some(Key::Unknown) => Relief::DependsOnKey,
    }
}

fn operands_of<'a>(operation: &SlowOperation, names: Names<'a>) -> &'a [Operand] {
    let place = (operation.position()).filter(|_| operation.is(OperationClass::Operator));
    let operands = place.and_then(|it| Some(names.outline(it.module)?.operands_at(it.offset)));
    operands.unwrap_or_default()
}

fn has_operand(operator: &SlowOperation, role: Role, names: Names<'_>) -> bool {
    (operands_of(operator, names).iter()).any(|it| it.role == role)
}

fn is_result_of_loop(operand: &Operand, place: Position, names: Names<'_>) -> bool {
    let loops = |offset| {
        let call = Position { offset, ..place };
        names.outline_says(Outline::is_call_that_loops, Some(call))
    };
    matches!(operand.role, Role::ResultOfCallAt(offset) if loops(offset))
}

fn is_made_by_loop_on_each_call(cause: &Cause, names: Names<'_>) -> bool {
    let question = |outline: &Outline, offset| {
        outline.is_call_that_loops(offset) && outline.runner_of(offset) == Runner::Unknown
    };
    names.outline_says(question, cause.position)
}

fn relief_of_operator(
    operator: &SlowOperation,
    cause: &Cause,
    reads: &FxHashMap<Position, Relief>,
    loops: &KnownLoops,
    names: Names<'_>,
) -> Option<Relief> {
    let place = operator.position()?;
    let operands = operands_of(operator, names).iter();
    let values = operands.filter(|it| !matches!(it.role, Role::Target | Role::Text));
    let is_read_slowly =
        |offset| (loops.slow_reads_of_same_objects).contains(&Position { offset, ..place });
    let is_read_for_same_reason = |offset| {
        is_read_slowly(offset)
            && (cause.origin.is_none() || reads.contains_key(&Position { offset, ..place }))
    };
    let values = values.map(|it| {
        let share = share_of((&it.source, it.source_kind), operator, cause, names);
        let is_from_origin = share.is_some_and(|it| it != Share::Unknown)
            || matches!(it.role, Role::FieldAt(offset) if is_read_for_same_reason(offset));
        (it, is_from_origin)
    });
    let is_traced = values.clone().any(|(_, is_from_origin)| is_from_origin);
    let suspects = values.filter(|&(it, is_from_origin)| match is_traced {
        true => is_from_origin,
        false => !it.is_number,
    });
    let has_slow_call = || (operator.scope).is_some_and(|it| loops.with_slow_call.contains(&it));
    // The read itself has another cause.
    let is_moved_out = |offset| {
        let reading = reading_at(Some(Position { offset, ..place }), names);
        (is_read_slowly(offset)
            || cause.topic == Topic::Origin(TypeOriginReason::PropertyRead)
                && origin_near(operator, cause, names) == Some(offset))
            && reading.is_some_and(|it| loops.moves_out(it, operator))
    };
    let relief_of = |it: &Operand| match it.role {
        Role::Element { is_in_simple_loop } if is_in_simple_loop && !has_slow_call() => {
            Relief::HasVersionForNumbers
        }
        Role::ElementAt(offset) if loops.has_guard_for(Position { offset, ..place }, names) => {
            Relief::HasVersionForNumbers
        }
        Role::FieldAt(offset) => match reads.get(&Position { offset, ..place }) {
            Some(&relief) => relief,
            None if is_moved_out(offset) => Relief::MovesOutOfLoop,
            None => Relief::None,
        },
        _ if is_result_of_loop(it, place, names) => Relief::RunsBesideInnerLoop,
        Role::ResultOfCallAt(_) if is_made_by_loop_on_each_call(cause, names) => {
            Relief::RunsBesideInnerLoop
        }
        _ => Relief::None,
    };
    let reliefs = suspects.map(|(it, _)| match relief_of(it) {
        Relief::None => relief_of_key(it.key),
        relief => relief,
    });
    reliefs.min()
}

fn find_reliefs(cause: &mut Cause, loops: &KnownLoops, names: Names<'_>) {
    let mut reads = FxHashMap::default();
    for operation in &mut cause.affected {
        let reading = operation.reading(names).filter(|_| !operation.finds_method);
        operation.relief = relief_of_key(reading.and_then(|it| it.key));
        if matches!(
            operation.record.kind,
            AccessKind::Read | AccessKind::Store | AccessKind::Iteration | AccessKind::Call
        ) && names.outline_says(Outline::is_directly_in_loop, operation.position())
            && let Some(relief) = relief_of_read(operation, loops, names)
        {
            operation.relief = relief;
            reads.extend(operation.position().map(|it| (it, relief)));
        }
    }
    let mut with_plain_use = FxHashSet::default();
    let mut adding_to_fields = Vec::new();
    for index in 0..cause.affected.len() {
        let operation = &cause.affected[index];
        if operation.is(OperationClass::Operator)
            && let Some(relief) = relief_of_operator(operation, cause, &reads, loops, names)
        {
            if relief == Relief::HasVersionForNumbers {
                match has_operand(operation, Role::Target, names) {
                    true => adding_to_fields.push(index),
                    false => _ = with_plain_use.insert(operation.scope),
                }
            }
            cause.affected[index].relief = relief;
        }
    }
    // A sum that may be anything makes the field slow, unless something else in the loop asks for a number.
    for index in adding_to_fields {
        let operation = &mut cause.affected[index];
        if !with_plain_use.contains(&operation.scope) {
            operation.relief = Relief::None;
        }
    }
}

/// An unknown callee can slow down all that the call runs.
fn mark_operations_beside_loops(cause: &mut Cause, names: Names<'_>) {
    for operation in &mut cause.affected {
        let place = operation.position();
        if operation.is_in_loop
            && matches!(operation.relief, Relief::None | Relief::OnlySteps)
            && !operation.finds_method
            && (!operation.is(OperationClass::Call) || loop_head_at(place, names).is_some())
            && names.outline_says(Outline::is_beside_loop, place)
        {
            operation.relief = Relief::RunsBesideInnerLoop;
        }
    }
}

fn work_on_bigints(operation: &SlowOperation, names: Names<'_>) -> Option<WorkOnBigInts> {
    let place = operation.position()?;
    names
        .outline(place.module)?
        .work_on_bigints_at(place.offset)
}

/// To pause a generator or to make a BigInt takes longer.
fn mark_operations_beside_slower_ones(cause: &mut Cause, loops: &KnownLoops, names: Names<'_>) {
    use Relief::{FeedsArithmeticOnBigInts, MovesOutOfLoop, OnlySteps, RunsBesideYield};
    let pauses = |operation: &SlowOperation| {
        let place = operation.position()?;
        let offset = (names.outline(place.module)?).generator_that_yields_beside(place.offset)?;
        loops.generators_left.get(&Position { offset, ..place })
    };
    let mut yields = false;
    for operation in cause.affected.iter_mut().filter(|it| it.is_in_loop) {
        let relief = operation.relief;
        if matches!(relief, Relief::None | MovesOutOfLoop | OnlySteps)
            && pauses(operation).is_some()
        {
            (operation.relief, yields) = (RunsBesideYield, true);
        } else if relief == Relief::None
            && work_on_bigints(operation, names) == Some(WorkOnBigInts::Arithmetic)
        {
            operation.relief = FeedsArithmeticOnBigInts;
        }
    }
    for operation in cause
        .affected
        .iter_mut()
        .filter(|it| yields && it.is_in_loop)
    {
        if operation.is(OperationClass::Operator) && operation.relief == Relief::None {
            operation.relief = RunsBesideYield;
        }
    }
}

/// `places` hand the objects over.
fn mark_operations_beside(places: &[Position], cause: &mut Cause, names: Names<'_>) {
    let reach_of = |it: Position| {
        let reach = names.outline(it.module)?.reach_of(it.offset)?;
        Some((reach.function.map(|scope| (it.module, scope)), reach.loops))
    };
    let mut most_loops = FxHashMap::default();
    for (start, loops) in places.iter().filter_map(|&it| reach_of(it)) {
        let most: &mut u32 = most_loops.entry(start).or_default();
        *most = loops.max(*most);
    }
    let relief = match cause.exposure {
        Exposure::PassedAsThis => Relief::CallsLongFunction,
        _ => Relief::NeedsAsManyCopies,
    };
    for operation in &mut cause.affected {
        if operation.is_in_loop
            && operation.relief == Relief::None
            && let Some((start, loops)) = operation.position().and_then(reach_of)
            && most_loops.get(&start).is_some_and(|&it| it >= loops)
        {
            operation.relief = relief;
        }
    }
}

/// The check for the shape of `{ ...a }` tends to fail.
fn is_about_spread(cause: &Cause, reading: &Reading) -> bool {
    cause.topic == Topic::Origin(TypeOriginReason::ChangedShape)
        && reading.source_kind == SourceKind::ObjectLiteral
        && (cause.position).is_some_and(|it| reading.source.contains(&it.offset))
}

fn gets_each_element_once(operator: &SlowOperation, names: Names<'_>) -> bool {
    let head = (operator.scope).and_then(|it| names.outline(it.0)?.reading_at_head_of(it.1));
    head.is_some_and(|it| it.paces.at_depth(operator.record.loop_depth) == Pace::Once)
}

/// Where the fix isn't a copy.
fn find_reliefs_by_place(cause: &mut Cause, loops: &KnownLoops, names: Names<'_>) {
    use TypeOriginReason::{OtherBuiltin, OtherValue};
    let is_check_that_moves_out = |operation: &&SlowOperation| {
        operation.is(OperationClass::PropertyAccess)
            && operation.record.cost != AccessCost::ByName
            && (operation.reading(names))
                .is_some_and(|it| loops.moves_out(it, operation) && !is_about_spread(cause, it))
    };
    let checks = cause.affected.iter().filter(is_check_that_moves_out);
    let reads: FxHashMap<_, _> =
        (checks.filter_map(|it| Some((it.position()?, Relief::MovesOutOfLoop)))).collect();
    for index in 0..cause.affected.len() {
        let operation = &cause.affected[index];
        let relief = match operation.is(OperationClass::Operator) {
            true => relief_of_operator(operation, cause, &reads, loops, names),
            false => (operation.position().and_then(|it| reads.get(&it).copied()))
                .filter(|_| operation.is(OperationClass::PropertyAccess)),
        };
        let is_like_conversion = relief == Some(Relief::HasVersionForNumbers)
            && cause.origin.is_none()
            && gets_each_element_once(operation, names);
        let gets_element = matches!(cause.topic, Topic::Origin(OtherBuiltin | OtherValue))
            && (operation.reading(names)).is_some_and(|it| it.in_callback.is_some())
            && is_in_callback(operation, None, names);
        let is_at_index = |it: &Operand| matches!(it.role, Role::ElementAt(_));
        let has_guard =
            cause.origin.is_none() && operands_of(operation, names).iter().any(is_at_index);
        let operation = &mut cause.affected[index];
        operation.may_remain |= is_like_conversion;
        operation.relief = match relief {
            Some(it @ (Relief::MovesOutOfLoop | Relief::RunsBesideInnerLoop)) => it,
            Some(it @ Relief::HasVersionForNumbers) if has_guard => it,
            _ if gets_element => Relief::GetsElementFromMethod,
            _ => Relief::None,
        };
    }
    mark_operations_beside_loops(cause, names);
    mark_operations_beside_slower_ones(cause, loops, names);
}

/// It runs less often than the operator, or the operator doesn't get integers.
fn conversion_pays_off(
    operator: &SlowOperation,
    cause: &Cause,
    loops: &KnownLoops,
    names: Names<'_>,
) -> bool {
    let Some(place) = operator.position() else {
        return false;
    };
    let addition = (names.outline(place.module)).and_then(|it| it.addition_at(place.offset));
    let nearby = origin_near(operator, cause, names);
    let is_from_origin = |it: &&Operand| {
        // To get a variable of another function can be such a read.
        nearby.is_some_and(|at| it.read_at == Some(at) || it.written_at == at)
            || share_of((&it.source, it.source_kind), operator, cause, names)
                .is_some_and(|it| it != Share::Unknown)
    };
    let operands = operands_of(operator, names).iter();
    let values = operands.filter(|it| !matches!(it.role, Role::Target | Role::Text));
    let is_traced = values.clone().any(|it| is_from_origin(&it));
    let gets_date = operator.gets_date || values.clone().any(|it| it.is_date);
    let are_numbers = values.clone().all(|it| it.is_number);
    let adds_to_field = has_operand(operator, Role::Target, names);
    let mut suspects = values.filter(|it| match is_traced {
        true => is_from_origin(it),
        false => (are_numbers || !it.is_number) && !(adds_to_field && it.is_overwritten),
    });
    let is_made_before = !is_made_beside(operator, cause.position, names);
    let steps_slowly =
        (operator.scope).is_some_and(|it| loops.without_version_for_arrays.contains(&it));
    let read_of = |it: &Operand| it.read_at.map(|offset| Position { offset, ..place });
    let is_read_fast = |it: &Operand| {
        let reads = SameReads::at(read_of(it)?, names);
        loops.reads.get(&reads).copied()
    };
    let has_version = |it: &Operand| match it.role {
        Role::Element { is_in_simple_loop } => is_in_simple_loop && cause.origin.is_some(),
        Role::ElementAt(offset) => loops.has_guard_for(Position { offset, ..place }, names),
        _ => false,
    };
    // The engine takes what a lookup finds for a number.
    let is_looked_up = |it: &Operand| is_read_fast(it) == Some(false) && !it.is_number;
    let is_put_in_before = |it: &Operand| {
        use SourceKind::{Argument, Import, ImportOfRuntime, Unknown};
        let reading = reading_at(read_of(it), names);
        let depth = operator.record.loop_depth;
        is_read_fast(it) == Some(true)
            && (adds_to_field || !it.is_overwritten)
            && !has_version(it)
            && (cause.origin.is_some() || addition == Some(Addition::ToSum))
            && match reading.map_or(Pace::Unknown, |it| it.paces.at_depth(depth)) {
                Pace::EachCall | Pace::EachPass | Pace::EachPassAmongCalls => true,
                Pace::Once | Pace::Unknown => {
                    matches!(
                        it.source_kind,
                        Argument | Import | ImportOfRuntime | Unknown
                    ) && (is_made_before || cause.origin.is_none())
                }
            }
    };
    let is_kept =
        |outline: &Outline, at| nearby.is_some_and(|it| outline.is_result_kept_for(it, at));
    let is_got_once = fix_for_operand(cause.topic).is_some()
        && !cause.may_hand_out_new_parts
        && names.outline_says(Outline::is_evaluated_once, cause.position)
        && !(suspects.clone()).any(|it| has_version(it) || it.is_fetched);
    let is_element = |it: &Operand| matches!(it.role, Role::Element { .. });
    gets_date
        || steps_slowly && is_made_before && suspects.clone().any(is_element)
        || goes_through_list_of(operator, cause, names)
        || names.outline_says(is_kept, Some(place))
            && !suspects.clone().any(|it| it.read_at.is_some())
        || match addition {
            Some(Addition::OfTexts) => false,
            Some(Addition::OfFloat) if !suspects.clone().any(is_looked_up) => true,
            Some(Addition::ToSum) if is_got_once => true,
            Some(_) if is_traced && is_made_before && !suspects.clone().any(|it| it.is_fetched) => {
                true
            }
            _ => {
                suspects.clone().next().is_some()
                    && suspects.all(|it| it.stays && !it.is_for_bits || is_put_in_before(it))
            }
        }
}

/// In a function that a method of the list calls.
fn goes_through_list_of(operation: &SlowOperation, cause: &Cause, names: Names<'_>) -> bool {
    let is_from_origin = |outline: &Outline, offset| {
        let Runner::Callback { call_at, .. } = outline.runner_of(offset) else {
            return false;
        };
        origin_near(operation, cause, names) == Some(call_at)
            || outline.reading_at(call_at).is_some_and(|list| {
                share_of((&list.source, list.source_kind), operation, cause, names)
                    .is_some_and(|it| it != Share::Unknown)
            })
    };
    is_in_callback(operation, None, names)
        && names.outline_says(is_from_origin, operation.position())
}

fn mark_operators_on_new_values(cause: &mut Cause, loops: &KnownLoops, names: Names<'_>) {
    let is_about_value =
        comes_from_outside(cause.topic) || cause.topic == Topic::Cause(UnprovenCause::Untracked);
    let operations = most_frequent(&cause.affected);
    let says_more = |it: &SlowOperation| !it.is(OperationClass::Operator) && !it.may_remain;
    if !is_about_value || operations.iter().any(says_more) {
        return;
    }
    for index in 0..operations.len() {
        let operator = &cause.affected[index];
        if matches!(
            operator.record.kind,
            AccessKind::Arithmetic | AccessKind::Comparison | AccessKind::Conversion
        ) && operator.relief == Relief::None
            && operator.is_in_program
            && !conversion_pays_off(operator, cause, loops, names)
        {
            cause.affected[index].relief = Relief::TriesIntegersFirst;
        }
    }
    put_most_telling_first(cause);
    let takes_longer = |it: &SlowOperation| {
        it.is_lookup() && it.is_in_program && !it.finds_method && it.relief == Relief::None
    };
    if cause.worst().relief == Relief::TriesIntegersFirst
        && let Some(first) = most_frequent(&cause.affected).iter().position(takes_longer)
    {
        cause.affected[..=first].rotate_right(1);
    }
}

fn put_most_telling_first(cause: &mut Cause) {
    let is_in_program = cause.worst().is_in_program;
    let tells = |it: &SlowOperation| {
        it.relief == Relief::None && !it.may_remain && it.is_in_program == is_in_program
    };
    if cause.worst().relief != Relief::None
        && let Some(first) = most_frequent(&cause.affected).iter().position(tells)
    {
        cause.affected[..=first].rotate_right(1);
    }
}

/// What else a loop does with the value says whether a copy pays off.
fn pass_over_relieved(cause: &mut Cause, loops: &KnownLoops, names: Names<'_>) {
    find_reliefs(cause, loops, names);
    mark_operations_beside_loops(cause, names);
    mark_operations_beside_slower_ones(cause, loops, names);
    let context = |it: &SlowOperation| (it.record.function_id(), it.scope);
    let accesses = (cause.affected.iter()).filter(|it| it.is(OperationClass::PropertyAccess));
    let telling = accesses.filter(|it| it.relief == Relief::None || it.visits != Visits::Many);
    let with_telling_access: FxHashSet<_> = telling.map(context).collect();
    for operation in &mut cause.affected {
        let steps_slowly =
            || (operation.scope).is_some_and(|it| loops.without_version_for_arrays.contains(&it));
        if operation.may_remain
            && operation.is(OperationClass::Operator)
            && (operation.relief, operation.visits) == (Relief::None, Visits::Unknown)
            && !with_telling_access.contains(&context(operation))
            && (steps_slowly() || has_operand(operation, Role::Target, names))
            && !has_operand(operation, Role::Text, names)
        {
            operation.may_remain = false;
        }
    }
    let with_data = (cause.affected.iter()).filter(|it| !it.finds_method);
    let most = with_data.map(|it| (it.frequency, Reverse(it.relief)));
    if let Some((_, Reverse(least))) = most.max() {
        cause.pass_over(|it| it.relief > least);
    }
}

fn is_about_plain_elements(operation: &SlowOperation, names: Names<'_>) -> bool {
    use Relief::{HasVersionForNumbers, OnlyGetsList, OnlySteps};
    matches!(
        operation.relief,
        HasVersionForNumbers | OnlyGetsList | OnlySteps
    ) && !(operation.reading(names)).is_some_and(|it| it.items == Items::Objects)
}

fn is_about_inner_lists(operation: &SlowOperation, names: Names<'_>) -> bool {
    (operation.reading(names)).is_some_and(|it| it.items == Items::Lists)
        || (operands_of(operation, names).iter()).any(|it| it.is_item_of_inner_list)
}

fn goes_through_entries(operation: &SlowOperation, names: Names<'_>) -> bool {
    let of_read = operation.reading(names).and_then(|it| it.key);
    let mut of_operands = operands_of(operation, names).iter().map(|it| it.key);
    of_read == Some(Key::OwnName) || of_operands.any(|it| it == Some(Key::OwnName))
}

fn doubt_about(operation: &SlowOperation, names: Names<'_>) -> Option<&'static str> {
    match operation.relief {
        Relief::None | Relief::DependsOnKey | Relief::LooksUpName => None,
        Relief::OnlySteps | Relief::GetsElementFromMethod => None,
        Relief::MovesOutOfLoop => Some(DOUBT_ABOUT_SAME_OBJECT),
        Relief::RunsBesideInnerLoop => Some(DOUBT_ABOUT_INNER_LOOP),
        Relief::CallsLongFunction => Some(DOUBT_ABOUT_FUNCTION),
        Relief::IsCalledDirectly => Some(DOUBT_ABOUT_BOUND_FUNCTION),
        Relief::NeedsAsManyCopies => Some(DOUBT_ABOUT_COPIES),
        Relief::RunsBesideYield => Some(DOUBT_ABOUT_YIELD),
        Relief::FeedsArithmeticOnBigInts => Some(DOUBT_ABOUT_BIGINTS),
        Relief::TriesIntegersFirst => {
            let place = operation.position()?;
            if work_on_bigints(operation, names).is_some() {
                return None;
            }
            let may_join_texts = operation.record.kind == AccessKind::Conversion
                || names.outline(place.module)?.addition_at(place.offset)
                    == Some(Addition::OfTexts);
            (!may_join_texts).then_some(DOUBT_ABOUT_INTEGERS)
        }
        Relief::HasVersionForNumbers | Relief::OnlyGetsList => {
            is_about_plain_elements(operation, names).then_some(DOUBT_ABOUT_NUMBERS)
        }
    }
}

/// Only the code that gets it can change it.
fn is_plain_data(operation: &SlowOperation, cause: &Cause, names: Names<'_>) -> bool {
    let is_data = |it: &Reading| it.source_kind == SourceKind::Data;
    cause.topic == Topic::DataFile
        || names.outline_says(Outline::makes_data, cause.position)
        || (operation.reading(names)).is_some_and(is_data)
        || (cause.topic == Topic::Origin(TypeOriginReason::OutsideCaller)
            || gets_arguments_of_callback(operation, cause, names))
            && reading_at(cause.position, names).is_some_and(is_data)
}

/// In a function that `forEach()` or the like calls, at `call` if that's given.
fn is_in_callback(operation: &SlowOperation, call: Option<Position>, names: Names<'_>) -> bool {
    let is_there = |call_at| {
        let module = operation.position().map(|it| it.module);
        call.is_none_or(|call| (Some(call.module), call.offset) == (module, call_at))
    };
    let question = |outline: &Outline, offset| matches!(outline.runner_of(offset), Runner::Callback { call_at, .. } if is_there(call_at));
    names.outline_says(question, operation.position())
        && (operation.record.loop_depth == 0
            || !names.outline_says(Outline::is_directly_in_loop, operation.position()))
}

/// The engine names `reduce()` for what the last call has returned.
fn gets_arguments_of_callback(operation: &SlowOperation, cause: &Cause, names: Names<'_>) -> bool {
    use TypeOriginReason::{BuiltinResult, OutsideCaller};
    (cause.topic == Topic::Origin(OutsideCaller)
        || cause.topic == Topic::Origin(BuiltinResult) && !sorts(cause.position, names))
        && is_in_callback(operation, cause.position, names)
}

fn is_made_beside(operation: &SlowOperation, place: Option<Position>, names: Names<'_>) -> bool {
    operation.scope.is_some_and(|(module, scope)| {
        let place = place.filter(|place| place.module == module);
        names.outline_says(|outline, offset| outline.is_in_scope(offset, scope), place)
    })
}

/// It steps through a list, or calls a method of a list or of a string.
fn handles_data(operation: &SlowOperation, names: Names<'_>) -> bool {
    !operation.finds_method
        || loop_head_at(operation.position(), names).is_some()
        || operation.is(OperationClass::Call)
            && (operation.position()).is_some_and(|it| is_method_of_data(names.word_at(it)))
}

fn steps_through_list(operation: &SlowOperation, names: Names<'_>) -> bool {
    use AccessKind::{Iteration, Spread};
    matches!(operation.record.kind, Iteration | Spread)
        || loop_head_at(operation.position(), names).is_some()
        || (operation.reading(names)).is_some_and(Reading::is_at_changing_index)
        || operation.finds_method
            && names.outline_says(Outline::is_call_that_loops, operation.position())
}

/// For where the syntax doesn't show the way from the place to the read.
/// Returns the reads that may see each value once.
fn count_visits_out_of_sight(cause: &mut Cause, is_data: bool, names: Names<'_>) -> Vec<Position> {
    use TypeOriginReason::{BuiltinResult, CallResult};
    let is_file = cause.topic == Topic::DataFile;
    let is_result = matches!(cause.topic, Topic::Origin(BuiltinResult | CallResult));
    let Some(place) = cause.position.filter(|_| is_result || is_file) else {
        return Vec::new();
    };
    let is_list = cause.may_hand_out_new_parts
        || (cause.affected.iter()).any(|it| steps_through_list(it, names));
    let is_plain_data =
        is_data && (is_file || names.outline_says(Outline::makes_data, Some(place)));
    let (makers, mut readers) = (OnceCell::new(), FxHashMap::default());
    let (mut renewers, mut in_doubt) = (FxHashMap::default(), Vec::new());
    for read in &mut cause.affected {
        let Some(at) = read.position().filter(|_| {
            read.frequency == Frequency::EachIteration
                && read.is(OperationClass::PropertyAccess)
                && match read.may_remain {
                    true => is_plain_data && read.visits == Visits::Unknown,
                    false => read.share == Share::Unknown,
                }
        }) else {
            continue;
        };
        let (reading, is_near) = (read.reading(names), at.module == place.module);
        let user = if is_near { at.offset } else { u32::MAX };
        let is_settled = match read.may_remain {
            true => !reading.is_some_and(|it| it.is_followed && it.pass.is_none()),
            false => reading.is_some_and(|it| is_near && it.source.contains(&place.offset)),
        };
        if is_settled
            || names.outline_says(|it, call| it.is_result_kept_for(call, user), Some(place))
        {
            continue;
        }
        let makers = makers.get_or_init(|| names.repeaters_of(place, Start::Place));
        let near = reading.map(|it| names.variations_of(it, at.module));
        let near = near.unwrap_or_default();
        let mut comes_back = |pass: &(ModuleId, Scope), slots: &[Slot], is_in_sight: bool| {
            let outline = names.outline(pass.0);
            let is_open = outline.is_some_and(|it| it.lets_other_code_run(pass.1));
            !(makers.scopes.contains(pass) || is_open && makers.may_run_any_time)
                && slots.iter().all(|&slot| {
                    let renewers =
                        (renewers.entry(slot)).or_insert_with(|| names.renewers_of(slot));
                    !(renewers.scopes.contains(pass) || is_open && renewers.may_run_any_time)
                        && (is_in_sight || !renewers.are_incomplete)
                })
        };
        let (has_pass, may_see_each_once) = match reading.and_then(|it| it.pass) {
            Some(pass) => {
                let stays = !near.loops.contains(&pass);
                (
                    stays && comes_back(&(at.module, pass), &near.slots, true),
                    true,
                )
            }
            None => {
                let way = reading.map(|it| (it.trail, it.is_asked_for.then_some(it.source.end)));
                let way = (read.scope, way, near.slots, near.loops);
                let callers = readers.entry(way).or_insert_with(|| {
                    names.repeaters_of(at, reading.map_or(Start::Place, Start::Read))
                });
                let is_beside_maker = !callers.scopes.is_disjoint(&makers.scopes);
                let has_pass = !(is_beside_maker && makers.are_incomplete)
                    && (callers.passes.iter()).any(|it| comes_back(&it.0, &it.1, false));
                let makes_many = is_list || is_beside_maker || makers.have_loop;
                (has_pass, makes_many || !callers.passes.is_empty())
            }
        };
        if has_pass && read.may_remain {
            (read.visits, read.may_remain) = (Visits::Many, false);
        } else if !has_pass && may_see_each_once {
            (read.visits, read.may_remain) = (Visits::Unknown, true);
            in_doubt.push(at);
        }
    }
    in_doubt
}

fn count_visits(cause: &mut Cause, names: Names<'_>) {
    // The fields of an object with methods can change, so a copy would be out of date.
    let is_data = cause.affected.iter().all(|it| handles_data(it, names));
    let is_result = cause.topic != Topic::Origin(TypeOriginReason::PropertyRead);
    let path_of = |it: &SlowOperation| Some((it.position()?.module, it.reading(names)?.path));
    let accesses = (cause.affected.iter())
        .filter(|it| it.is_access_that_adds_up())
        .filter_map(path_of);
    let mut taken = FxHashSet::default();
    let taken_twice: FxHashSet<_> = accesses.filter(|&it| !taken.insert(it)).collect();

    for index in 0..cause.affected.len() {
        let operation = &cause.affected[index];
        let (pace, share) =
            pace_and_share(operation, cause, names).unwrap_or((Pace::Unknown, Share::Unknown));
        let stays = match pace {
            Pace::EachPass => is_data,
            Pace::EachPassAmongCalls => is_data && is_plain_data(operation, cause, names),
            Pace::EachCall => {
                is_data && !operation.is_in_loop && is_plain_data(operation, cause, names)
            }
            Pace::Once | Pace::Unknown => false,
        };
        let is_new = || is_result && is_made_beside(operation, cause.position, names);
        let is_alone = || !path_of(operation).is_some_and(|it| taken_twice.contains(&it));
        let is_copy = || {
            operation.is(OperationClass::PropertyAccess)
                && names.outline_says(Outline::is_copied, operation.position())
        };
        let visits = match (pace, share) {
            _ if !handles_data(operation, names) => Visits::Unknown,
            _ if stays && !is_new() => Visits::Many,
            (_, Share::OneAmongOthers | Share::OnlyTheList { .. })
                if !operation.has_other_causes() =>
            {
                Visits::Many
            }
            (Pace::EachPassAmongCalls, Share::All) if !is_new() => Visits::ManyUnlessChanged,
            (Pace::Once, Share::All) if is_alone() => Visits::One,
            (Pace::Once | Pace::Unknown, _) if is_copy() => Visits::One,
            _ => Visits::Unknown,
        };
        let has_to_be_copied_often = matches!(
            (pace, share),
            (Pace::Once | Pace::Unknown, Share::All) | (_, Share::ManyAmongOthers)
        ) || gets_arguments_of_callback(operation, cause, names);
        let operation = &mut cause.affected[index];
        (operation.visits, operation.share) = (visits, share);
        operation.may_remain = match visits {
            Visits::Many => false,
            Visits::One | Visits::ManyUnlessChanged => true,
            Visits::Unknown => operation.may_remain || has_to_be_copied_often,
        };
    }

    let in_doubt = FxHashSet::from_iter(count_visits_out_of_sight(cause, is_data, names));

    // An operator costs less than the lookup that gets its operand.
    let context = |it: &SlowOperation| (it.record.function_id(), it.scope);
    let lookups = cause.affected.iter().filter(|it| it.is_lookup());
    let repeated = lookups.filter(|it| it.visits != Visits::One);
    let with_repeated_lookup: FxHashSet<_> = repeated.map(context).collect();
    let place = cause.position;
    let takes_long = names.outline_says(Outline::is_call_that_loops, place)
        || names.outline_says(Outline::makes_data, place)
        || cause.origin.iter().any(is_copy_of_array);
    let loop_that_makes_it = place.filter(|_| takes_long).and_then(|it| {
        let loops = names.outline(it.module)?.loops_that_run(it.offset);
        Some((it.module, *loops.first()?))
    });
    let follows_call = |operation: &SlowOperation| {
        let is_kept = |outline: &Outline, call| {
            (operation.position()).is_some_and(|it| outline.is_result_kept_for(call, it.offset))
        };
        (takes_long && is_made_beside(operation, place, names)
            || loop_that_makes_it.is_some_and(|it| operation.scope == Some(it)))
            && !names.outline_says(is_kept, place)
    };
    let accesses = (cause.affected.iter()).filter(|it| it.is_access_that_adds_up());
    let (once, others): (Vec<_>, Vec<_>) =
        (accesses.filter(|it| it.may_remain)).partition(|it| it.visits == Visits::One);
    let [read_once, maybe_read_once] = [once, others].map(|reads| -> FxHashSet<_> {
        (reads.into_iter().filter_map(SlowOperation::position)).collect()
    });
    let gets_result_of = |accesses: &FxHashSet<_>, operation: &SlowOperation| {
        operands_of(operation, names).iter().any(|it| {
            let read = (it.read_at.zip(operation.position()))
                .map(|(offset, place)| Position { offset, ..place });
            read.is_some_and(|read| {
                accesses.contains(&read) && (!it.stays || in_doubt.contains(&read))
            })
        })
    };
    for operation in &mut cause.affected {
        if !operation.is(OperationClass::Operator) {
            continue;
        }
        if operation.may_remain && !with_repeated_lookup.contains(&context(operation))
            || gets_result_of(&read_once, operation)
            || follows_call(operation)
            || operation.is_conversion(names)
        {
            operation.visits = Visits::One;
        } else if !operation.may_remain && gets_result_of(&maybe_read_once, operation) {
            (operation.may_remain, operation.is_consequence) = (true, true);
        }
    }
    cause.may_hand_out_new_parts |= (cause.affected.iter())
        .any(|it| it.adds_up() && !it.is(OperationClass::Operator) && it.visits != Visits::Many);
    if (cause.affected.iter()).any(|it| it.adds_up() && it.visits != Visits::One) {
        cause.affected.retain(|it| it.visits != Visits::One);
    }
}

/// For where the syntax doesn't tell: a copy has to read a value from outside once, and a value that's new on each
/// iteration is read once anyway.
fn mark_first_reads(cause: &mut Cause, names: Names<'_>) {
    let context = |it: &SlowOperation| (it.frequency, it.record.function_id(), it.scope);
    let lookups = || cause.affected.iter().filter(|it| it.is_lookup());
    let with_lookup: FxHashSet<_> = lookups().map(context).collect();
    let steps = lookups().filter(|it| loop_head_at(it.position(), names).is_some());
    let with_step: FxHashSet<_> = steps.map(context).collect();
    let chains = lookups().filter_map(|it| it.start_of_chain(names));
    let chains_with_lookup: FxHashSet<_> = chains.collect();
    let place = cause.position;
    for operation in &mut cause.affected {
        let chain = || operation.start_of_chain(names);
        operation.may_remain = match operation.is(OperationClass::PropertyAccess) {
            true => {
                operation.is_lookup()
                    || is_made_beside(operation, place, names)
                    || with_step.contains(&context(operation))
                    || chain().is_some_and(|it| chains_with_lookup.contains(&it))
            }
            false => with_lookup.contains(&context(operation)),
        };
    }
}

fn member_name<'a>(operation: &SlowOperation, names: Names<'a>) -> Option<&'a [u8]> {
    let (name, _) = names.member_at(operation.position()?)?;
    (!name.is_empty()).then_some(name)
}

/// `stored` has the names that the operations of the cause assign to.
fn may_remain(
    operation: &SlowOperation,
    cause: &Cause,
    stored: &FxHashSet<&[u8]>,
    names: Names<'_>,
) -> bool {
    let is_foreign_to = |class| {
        member_name(operation, names).is_some_and(|name| {
            (names.is_field_name(name) || stored.contains(name)) && lacks_member(class, name)
        })
    };
    let module = operation.position().map(|it| it.module);
    let place = cause.position.filter(|it| Some(it.module) == module);
    if let Some(constructor) = constructor_of(cause.origin) {
        let is_made_in =
            |member: &Member| place.is_some_and(|it| member.object.contains(&it.offset));
        let takes_place_of_other =
            constructor != BuiltinId::Proxy && operation.expects_own_object(names);
        return operation.is(OperationClass::PropertyAccess)
            && (operation.member(names).is_some_and(is_made_in)
                || !takes_place_of_other && !is_foreign_to(constructor));
    }
    if cause.topic != Topic::Origin(TypeOriginReason::CaughtException) {
        return false;
    }
    // Among checks, only one that has to fall back slows down the objects that an error gets mixed with.
    let is_in_handler = |outline: &Outline, offset| {
        place.is_some_and(|place| outline.is_in_handler_of(offset, place.offset))
    };
    names.outline_says(is_in_handler, operation.position())
        || match operation.record.cost {
            AccessCost::ByName => !(operation.is_lookup() && is_foreign_to(BuiltinId::Error)),
            _ => operation.record.level != KnowledgeLevel::Unknown,
        }
}

fn rank_affected(cause: &mut Cause, loops: &KnownLoops, names: Names<'_>) {
    // A change in the program only helps the code of a package that gets its unknown values from there alone.
    let is_in_package = cause.is_in_package;
    let is_in_reach =
        |it: &SlowOperation| it.is_in_program || !is_in_package && !it.has_other_causes();
    if cause.topic != Topic::ListMethod
        && (cause.affected.iter()).any(|it| is_in_reach(it) && it.adds_up())
    {
        for it in cause.affected.extract_if(.., |it| !is_in_reach(it)) {
            cause.accesses_that_add_up.dependencies += u64::from(it.is_access_that_adds_up());
            cause.may_hand_out_new_parts |= it.adds_up() && !it.is(OperationClass::Operator);
        }
    }
    let is_about_builtin_object = constructor_of(cause.origin).is_some()
        || cause.topic == Topic::Origin(TypeOriginReason::CaughtException);
    let stores = (cause.affected.iter())
        .filter(|it| is_about_builtin_object && it.record.kind == AccessKind::Store);
    let stored = stores.filter_map(|it| member_name(it, names)).collect();
    for index in 0..cause.affected.len() {
        let operation = &cause.affected[index];
        let finds_method = finds_method(operation, cause.topic, names);
        let may_remain = may_remain(operation, cause, &stored, names);
        cause.affected[index].finds_method = finds_method;
        cause.affected[index].may_remain = may_remain;
    }
    if comes_from_outside(cause.topic) {
        mark_first_reads(cause, names);
        count_visits(cause, names);
        pass_over_relieved(cause, loops, names);
    }
    // To fill another array takes the same reads.
    if cause.topic == Topic::Origin(TypeOriginReason::CheckedElement) {
        for operation in &mut cause.affected {
            let depth = operation.record.loop_depth;
            if operation.reading(names).is_some_and(|it| {
                it.source_kind == SourceKind::Data && it.paces.at_depth(depth) == Pace::Once
            }) {
                operation.visits = Visits::One;
            }
        }
    }
    // Among the program's own objects, a value needs a copy, whatever an operator does with it.
    let topic = cause.topic;
    let needs_copy = |it: &SlowOperation| {
        comes_from_outside(topic) && !it.may_remain && it.expects_own_object(names)
    };
    // The head of a for...of comes before its body, and a read in the body says more.
    cause.affected.shared_sort_by_cached_key(|it| {
        (
            (Reverse((it.frequency, it.is_in_program)), it.is_consequence),
            (it.is(OperationClass::Call), it.finds_method, it.may_remain),
            it.has_other_causes(),
            Reverse(needs_copy(it)),
            Reverse((instructions_saved_by_types(&it.record), it.position())),
        )
    });
}

fn most_frequent(ranked: &[SlowOperation]) -> &[SlowOperation] {
    let mut by_frequency = ranked.chunk_by(|a, b| a.frequency == b.frequency);
    by_frequency.next().unwrap_or_default()
}

fn only_call_methods(operations: &[SlowOperation]) -> bool {
    operations.iter().all(|it| it.finds_method)
}

/// No copy has the methods that a loop calls, but it does have the data that a function reads.
fn pass_over_method_calls(cause: &mut Cause, names: Names<'_>) {
    let (calls, rest) = (cause.affected).split_at(most_frequent(&cause.affected).len());
    let reads = most_frequent(rest);
    let adds_up = reads.first().is_some_and(SlowOperation::adds_up);
    if adds_up && only_call_methods(calls) && !only_call_methods(reads) {
        let have_fix = may_call_own_function(cause, names);
        let calls = cause.affected.drain(..calls.len());
        cause.passed_over.extend(calls.filter(|_| have_fix));
    }
}

/// What the slow operations do with a value can say more than where it comes from.
fn topic_by_use(cause: &Cause, known: &KnownPlaces<'_>, names: Names<'_>) -> Topic {
    use TypeOriginReason::{
        BuiltinProperty, BuiltinResult, CheckedResult, ExposedObject, OtherBuiltin, OutsideCaller,
        PropertyRead,
    };
    let worst = cause.worst();
    let is_access = worst.is(OperationClass::PropertyAccess);
    let is_operator = worst.is(OperationClass::Operator);
    let is_named = (cause.origin).is_some_and(|origin| !names.text(origin.name).is_empty());
    let is_placed = (cause.origin).is_some_and(|origin| place_of(&origin, names).is_some());
    let is_constructed = constructor_of(cause.origin).is_some();
    let uses_this = (worst.position()).is_some_and(|it| names.is_written_at(b"this", it));
    let may_be_of_runtime = match cause.topic {
        Topic::Origin(BuiltinProperty) => true,
        Topic::Origin(ExposedObject) => !is_placed,
        topic => is_constructed || comes_from_outside(topic),
    };
    match cause.topic {
        _ if may_be_of_runtime && only_call_methods(most_frequent(&cause.affected)) => {
            Topic::Cause(UnprovenCause::UnknownCallee)
        }
        Topic::Origin(OutsideCaller) if uses_this && known.is_in_heir(cause.position, names) => {
            Topic::Inheritance
        }
        Topic::Origin(OtherBuiltin) if is_constructed && is_operator => {
            Topic::Cause(UnprovenCause::Untracked)
        }
        Topic::Origin(ExposedObject)
            if matches!(
                cause.exposure,
                Exposure::PassedAsThis | Exposure::SeenByEval
            ) =>
        {
            cause.topic
        }
        Topic::Origin(ExposedObject) if !is_named && is_operator => {
            Topic::Cause(UnprovenCause::Untracked)
        }
        Topic::Origin(OtherBuiltin) if worst.may_remain => Topic::Origin(BuiltinProperty),
        // An element of an array, which no conversion makes an object of a known kind.
        Topic::Origin(PropertyRead) if !is_named && is_access => {
            Topic::Cause(UnprovenCause::UnknownObject)
        }
        Topic::Origin(ExposedObject) if !is_named && worst.is_lookup() => {
            Topic::Cause(UnprovenCause::UnknownObject)
        }
        // Only a built-in that is written in JavaScript, like `find`, comes with its name.
        Topic::Origin(BuiltinResult) if is_named && is_access && !worst.is_lookup() => {
            Topic::Origin(CheckedResult)
        }
        topic => topic,
    }
}

fn class_origin(cause: &Cause, names: Names<'_>) -> Option<ModuleOrigin> {
    let expected = cause.worst().record.layout_id();
    names.class_origin(names.text(cause.origin?.name), expected)
}

/// If the fix is a change in the class of the object.
fn layout_to_change(cause: &Cause) -> Option<LayoutId> {
    use TypeOriginReason::{ChangedShape, ManyShapes, MissingField};
    let is_about_class = match cause.topic {
        Topic::Origin(MissingField) => true,
        Topic::Origin(ChangedShape | ManyShapes) => cause.position == cause.worst().position(),
        _ => false,
    };
    cause.worst().record.layout_id().filter(|_| is_about_class)
}

/// The package changes an object of the program, which can pass it a copy.
fn is_passed_to_package(cause: &Cause, names: Names<'_>) -> bool {
    use TypeOriginReason::{ChangedShape, ExposedObject};
    let (reason, worst) = (cause.origin.map(|origin| origin.reason), cause.worst());
    let sees_literals = |outline: &Outline, _| {
        (worst.reading(names)).is_some_and(|it| outline.sees_object_literals(it))
    };
    cause.is_in_package
        && worst.is_in_program
        && matches!(reason, Some(ChangedShape | ExposedObject))
        && (class_origin(cause, names) == Some(ModuleOrigin::Program)
            || names.outline_says(sees_literals, worst.position()))
}

fn is_about_handover(cause: &Cause, names: Names<'_>) -> bool {
    cause.topic == Topic::Origin(TypeOriginReason::ExposedObject)
        && matches!(cause.exposure, Exposure::PassedAsThis | Exposure::PassedOn)
        || is_passed_to_package(cause, names)
}

/// The call takes longer than the operator.
fn is_operator_on_result_of_method(cause: &Cause) -> bool {
    comes_from_outside(cause.topic)
        && cause.worst().is(OperationClass::Operator)
        && (cause.affected.iter()).any(|it| it.is(OperationClass::Call) && it.finds_method)
}

fn tends_to_be_known(cause: &Cause) -> bool {
    (cause.origin).is_some_and(|it| it.reason == TypeOriginReason::CheckedResult)
}

/// A warning promises that its fix leads somewhere.
fn fix_is_a_guess(cause: &Cause, names: Names<'_>) -> bool {
    use TypeOriginReason::{
        BuiltinResult, CallResult, CaughtException, ExposedObject, ExposedVariable, ManyShapes,
        OutsideCaller, PropertyRead,
    };
    let worst = cause.worst();
    let place = cause.origin.and_then(|it| place_of(&it, names));
    match cause.topic {
        Topic::Cause(UnprovenCause::UnknownObject) | Topic::Origin(ExposedVariable) => true,
        _ if tends_to_be_known(cause) => true,
        // The operand tends to be an element, which a conversion has to look at too.
        Topic::Cause(UnprovenCause::Untracked) if is_in_callback(worst, None, names) => true,
        Topic::Origin(PropertyRead)
            if is_in_callback(worst, None, names) && is_made_beside(worst, place, names) =>
        {
            true
        }
        Topic::Cause(UnprovenCause::Untracked) if worst.record.kind == AccessKind::Conversion => {
            true
        }
        // These may be objects, which no conversion leaves the same.
        topic
            if worst.record.kind == AccessKind::Equality
                && (comes_from_outside(topic)
                    || topic == Topic::Cause(UnprovenCause::Untracked)) =>
        {
            true
        }
        _ if is_operator_on_result_of_method(cause) => true,
        Topic::BoundFunction => worst.has_other_causes() && !is_part_of_bind(worst, cause, names),
        Topic::Origin(ManyShapes) => place.is_none(),
        Topic::Origin(ExposedObject) if cause.exposure == Exposure::Unknown => true,
        // An error can have a field of that name too.
        Topic::Origin(CaughtException) if worst.is_lookup() => true,
        // These can be consequences of the other causes.
        Topic::Origin(CallResult | OutsideCaller | PropertyRead) => worst.has_other_causes(),
        Topic::Origin(BuiltinResult) if cause.origin.iter().any(is_result_of_method) => {
            worst.has_other_causes()
        }
        _ => !worst.is_in_program && worst.has_other_causes(),
    }
}

/// The program calls a variable, or a method with the name of one of its own functions.
fn may_call_own_function(cause: &Cause, names: Names<'_>) -> bool {
    let operations = most_frequent(&cause.affected).iter();
    let mut calls = operations.filter(|it| it.is_in_program && it.is(OperationClass::Call));
    calls.any(|it| names.outline_says(Outline::may_call_own_function, it.position()))
}

/// It only slows down what takes a key to get to, and a `Map` has to look that up too.
fn is_plain_access_by_key(cause: &Cause, names: Names<'_>) -> bool {
    use AccessKind::{Define, Has, Read, Store};
    let is_at_place = |it: &SlowOperation| {
        it.position() == cause.position && matches!(it.record.kind, Define | Has | Read | Store)
    };
    let is_behind_key = |it: &SlowOperation| it.reading(names).is_some_and(|it| it.key.is_some());
    cause.topic == Topic::Origin(TypeOriginReason::ComputedName)
        && (cause.origin).is_some_and(|it| it.reason == TypeOriginReason::ComputedName)
        && (cause.affected.iter().all(is_at_place)
            || computed_use_at(cause.position, names) == Some(ComputedUse::Store)
                && (most_frequent(&cause.affected).iter())
                    .all(|it| is_at_place(it) || is_behind_key(it)))
}

fn is_call_by_key(cause: &Cause, names: Names<'_>) -> bool {
    let at_key = computed_use_at(cause.position, names);
    let at_object = cause.position.and_then(|it| names.member_at(it));
    cause.topic == Topic::Origin(TypeOriginReason::ComputedName)
        && (matches!(at_key, Some(ComputedUse::Call { .. })) || at_object == Some((b"", true)))
}

/// The object is known, so the check is about the value, or that is known already.
fn has_little_to_find_out(cause: &Cause, names: Names<'_>) -> bool {
    let worst = cause.worst();
    match cause.topic {
        Topic::Cause(UnprovenCause::UnknownObject) => {
            cause.origin.is_none() && worst.record.level == KnowledgeLevel::Proven
        }
        Topic::Cause(UnprovenCause::Untracked) => {
            worst.record.kind == AccessKind::Arithmetic && worst.is_conversion(names)
        }
        Topic::Origin(TypeOriginReason::CheckedResult) => {
            !cause.origin.iter().all(can_be_written_out)
        }
        _ => false,
    }
}

fn advice_for(cause: &Cause, names: Names<'_>) -> Advice {
    let (topic, worst) = (cause.topic, cause.worst());
    let origin = cause.origin.and_then(|it| place_of(&it, names));
    let is_optional = is_optional(topic) && load_at(origin, names) != Some(Load::LikeStaticImport)
        || is_plain_access_by_key(cause, names) && !is_call_by_key(cause, names)
        || worst.relief == Relief::LooksUpName;
    let is_about_callee = topic == Topic::Cause(UnprovenCause::UnknownCallee);
    let is_about_error = topic == Topic::Origin(TypeOriginReason::CaughtException);
    let reads_from_outside = comes_from_outside(topic) && worst.is(OperationClass::PropertyAccess);
    let author_of_class = match topic {
        Topic::Origin(TypeOriginReason::ExposedObject) => {
            class_origin(cause, names).filter(|&it| it == ModuleOrigin::Runtime)
        }
        _ => layout_to_change(cause).and_then(|it| names.layout_origin(it)),
    };
    let can_be_copied =
        worst.is_in_program && comes_from_outside(topic) || is_passed_to_package(cause, names);
    match worst.frequency {
        // A cause that the compiler didn't record is a bug of its own, wherever the operation is.
        _ if topic == Topic::Cause(UnprovenCause::Unknown) => Advice::ReportBug,
        Frequency::Once => Advice::RunsOnce,
        Frequency::BesideWait => Advice::CostsLittle,
        _ if worst.visits == Visits::One => Advice::ReadsOnce,
        Frequency::EachIteration if is_about_callee && may_call_own_function(cause, names) => {
            Advice::Optional
        }
        _ if is_about_callee => Advice::LeaveToRuntime,
        _ if author_of_class == Some(ModuleOrigin::Runtime) => Advice::LeaveToRuntime,
        _ if is_about_error && worst.may_remain => Advice::CostsLittle,
        _ if has_little_to_find_out(cause, names) => Advice::CostsLittle,
        Frequency::EachCall
            if is_optional || tends_to_be_known(cause) || is_part_of_bind(worst, cause, names) =>
        {
            Advice::CostsLittle
        }
        _ if cause.is_in_package && !can_be_copied => Advice::LeaveToPackage,
        _ if author_of_class == Some(ModuleOrigin::Dependency) => Advice::LeaveToPackage,
        _ if is_optional => Advice::Optional,
        _ if worst.visits == Visits::ManyUnlessChanged => Advice::FixIfUnchanged,
        _ if worst.may_remain => Advice::FixIfReadAgain,
        Frequency::EachCall if reads_from_outside && worst.visits != Visits::Many => {
            Advice::FixIfReadAgain
        }
        Frequency::EachCall => Advice::FixIfCalledOften,
        _ if doubt_about(worst, names).is_some() => Advice::FixUnlessFast,
        _ if fix_is_a_guess(cause, names) => Advice::FixIfCalledOften,
        _ if worst.relief != Relief::None => Advice::FixIfCalledOften,
        Frequency::EachIteration => Advice::Fix,
    }
}

/// `group` isn't empty.
fn cause_of(
    group: &[&SlowRecord<'_>],
    known: &KnownPlaces<'_>,
    handovers: &Handovers<'_>,
    names: Names<'_>,
) -> Cause {
    let says_more = |it: &&&SlowRecord<'_>| it.is_passed_as_this || !it.handovers.is_empty();
    let first = *group.iter().find(says_more).unwrap_or(&group[0]);
    let place = first.place(names);
    let is_package = |module| names.module_origin(module) == ModuleOrigin::Dependency;
    let mut cause = Cause {
        cause: first.record.cause,
        topic: Topic::Cause(first.record.cause),
        advice: Advice::RunsOnce,
        position: place,
        is_in_package: place.is_some_and(|place| is_package(place.module)),
        origin: first.origin,
        exposure: first.exposure(known, names),
        similar_places: (handovers.places_like(first, known, names)).unwrap_or_default(),
        uses: Vec::new(),
        affected: Vec::with_capacity(group.len()),
        passed_over: Vec::new(),
        may_hand_out_new_parts: false,
        accesses_that_add_up: OriginCounts::default(),
        shared: 0,
        freed: OriginCounts::default(),
        freed_in_loops: OriginCounts::default(),
        function: first.record.function_id(),
        layouts: Vec::new(),
        accesses: OriginCounts::default(),
        calls: OriginCounts::default(),
        operators: OriginCounts::default(),
        in_loops: OriginCounts::default(),
        cost: OriginCounts::default(),
        cost_in_loops: OriginCounts::default(),
    };
    for slow in group {
        let (record, module_origin) = (slow.record, slow.module_origin);
        cause.cause = cause.cause.min(record.cause);
        let counts = match slow.class {
            OperationClass::PropertyAccess => &mut cause.accesses,
            OperationClass::Call => &mut cause.calls,
            OperationClass::Operator => &mut cause.operators,
        };
        counts.add_for_origin(module_origin, 1);
        let saved = u64::from(instructions_saved_by_types(record));
        cause.cost.add_for_origin(module_origin, saved);
        let frequency = slow.frequency_without_waits;
        let is_in_loop = frequency == Frequency::EachIteration;
        if is_in_loop {
            cause.in_loops.add_for_origin(module_origin, 1);
            cause.cost_in_loops.add_for_origin(module_origin, saved);
        }
        if slow.origin.is_some() && record.has_other_origins != 0 {
            cause.shared += 1;
        } else {
            cause.freed.add_for_origin(module_origin, 1);
        }
        cause.layouts.extend(record.layout_id());
        (cause.uses).extend(slow.position().filter(|&position| Some(position) != place));
        cause.affected.push(SlowOperation {
            record: *record,
            frequency: frequency.min(slow.highest_frequency),
            is_in_loop,
            is_in_program: module_origin == ModuleOrigin::Program,
            scope: slow.scope,
            is_consequence: slow.is_consequence,
            gets_date: slow.gets_date,
            is_behind_bind: slow.is_behind_bind,
            finds_method: false,
            may_remain: false,
            relief: Relief::None,
            visits: Visits::Unknown,
            share: Share::Unknown,
        });
    }
    cause.layouts.shared_sort_unstable();
    cause.layouts.dedup();
    cause.uses.shared_sort_unstable();
    cause.uses.dedup();

    cause.topic = topic_of(&cause, known, names);
    rank_affected(&mut cause, &known.loops, names);
    if comes_from_outside(cause.topic) {
        pass_over_method_calls(&mut cause, names);
    }
    let has_visits = comes_from_outside(cause.topic);
    cause.topic = topic_by_use(&cause, known, names);
    if comes_from_outside(cause.topic) && !has_visits {
        count_visits(&mut cause, names);
    }
    if cause.topic == Topic::ListMethod {
        look_into_callback(&mut cause, names);
    } else if !comes_from_outside(cause.topic) || !has_visits {
        find_reliefs_by_place(&mut cause, &known.loops, names);
        if cause.topic == Topic::BoundFunction {
            look_behind_bind(&mut cause, known, names);
        } else if cause.worst().is_in_loop && is_about_handover(&cause, names) {
            let places = handovers.places_that_need_copies(first, &cause, known, names);
            mark_operations_beside(&places, &mut cause, names);
        }
        put_most_telling_first(&mut cause);
    }
    mark_operators_on_new_values(&mut cause, &known.loops, names);
    cause.advice = advice_for(&cause, names);
    let is_freed_in_loop = |it: &&SlowOperation| {
        (it.frequency, it.relief) == (Frequency::EachIteration, Relief::None)
            && it.visits != Visits::One
            && !(cause.origin.is_some() && it.has_other_causes())
    };
    for operation in cause.affected.iter().filter(is_freed_in_loop) {
        match operation.is_in_program {
            true => cause.freed_in_loops.program += 1,
            false => cause.freed_in_loops.dependencies += 1,
        }
    }
    let operations = cause.affected.iter().chain(&cause.passed_over);
    for access in operations.filter(|it| it.is_access_that_adds_up()) {
        match access.is_in_program {
            true => cause.accesses_that_add_up.program += 1,
            false => cause.accesses_that_add_up.dependencies += 1,
        }
    }
    cause
}

type Group<'g, 'r> = &'g [&'g SlowRecord<'r>];

/// The large groups come first.
fn group_by_cause<'g, 'r>(
    slow_records: &'g mut [&'g SlowRecord<'r>],
    names: Names<'_>,
    in_parallel: InParallel<'_>,
) -> Vec<Group<'g, 'r>> {
    let count = slow_records.len().div_ceil(RECORDS_IN_TASK) as u32;
    let shards = sort_by_id(slow_records, |it| it.hash_of_key % count).split(slow_records);
    let groups = map_each(shards, in_parallel, &|shard| {
        let mut numbers = FxHashMap::default();
        let groups = sort_by_id(shard, |it| {
            let next = numbers.len() as u32;
            *numbers.entry(it.key(names)).or_insert(next)
        });
        groups.split(shard)
    });
    let groups = groups.into_iter().flatten().map(|it| &*it);
    let (mut large, small): (Vec<_>, Vec<_>) = groups.partition(|it| it.len() >= RECORDS_IN_TASK);
    large.extend(small);
    large
}

fn cut_into_tasks<'a, 'g, 'r>(groups: &'a [Group<'g, 'r>]) -> Vec<&'a [Group<'g, 'r>]> {
    let mut records = 0;
    let tasks = groups.split_inclusive(|group| {
        records += group.len();
        let is_full = records >= RECORDS_IN_TASK;
        records *= usize::from(!is_full);
        is_full
    });
    tasks.collect()
}

fn at_usual_places<'r, T: Copy>(
    records: &'r [T],
    names: Names<'_>,
    moved: impl Fn(T) -> T,
) -> Cow<'r, [T]> {
    match names.have_evaluated_text() {
        true => records.iter().map(|&it| moved(it)).collect(),
        false => Cow::Borrowed(records),
    }
}

/// In no particular order.
fn collect_causes(
    records: &[AccessRecord],
    origins: &[TypeOriginRecord],
    guards: &[TypeTestRecord],
    names: Names<'_>,
    in_parallel: InParallel<'_>,
) -> Vec<Vec<Cause>> {
    let records = &*at_usual_places(records, names, |it| AccessRecord {
        location: names.usual_location(it.location),
        ..it
    });
    let origins = &*at_usual_places(origins, names, |it| TypeOriginRecord {
        location: names.usual_location(it.location),
        entry: names.usual_location(it.entry),
        ..it
    });
    let bound_fields = BoundFields::new(names);
    let look_through = |records| {
        let (mut loops, mut slow_records) = (KnownLoops::default(), Vec::new());
        let mut calls_of_bound_fields = Vec::new();
        for record in records {
            loops.add(record, names);
            calls_of_bound_fields.extend(bound_fields.behind(record, names));
            slow_records.extend(SlowRecord::new(record, origins, names));
        }
        (loops, calls_of_bound_fields, slow_records)
    };
    let tasks = records.chunks(RECORDS_IN_TASK).collect();
    let mut known = KnownPlaces {
        homes: Homes::new(names),
        ..KnownPlaces::default()
    };
    let mut slow_records = Vec::new();
    let find_elements = |guards: &[TypeTestRecord]| -> Vec<_> {
        let places = guards.iter().map(|it| names.usual_location(it.location));
        let places = places.filter_map(position_of);
        (places.filter_map(|it| elements_read_at(it, names))).collect()
    };
    let guards = guards.chunks(RECORDS_IN_TASK).collect();
    let guarded = map_each(guards, in_parallel, &find_elements);
    (known.loops.guarded_elements).extend(guarded.into_iter().flatten());
    for (module, outline) in names.outlines_of_program() {
        let at = |offset| Position { module, offset };
        let calls = outline.calls_of_bound_functions().iter();
        (known.calls_of_bound_functions).extend(calls.map(|it| (at(it.0), (at(it.1), it.2))));
    }
    for (loops, calls, found) in map_each(tasks, in_parallel, &look_through) {
        known.loops.extend(loops);
        for (call, bind) in calls {
            let known = known.calls_of_bound_functions.entry(call);
            known.or_insert((bind, BoundCall::OfField));
        }
        for slow in &found {
            known.add(slow, names);
        }
        slow_records.push(found);
    }
    known.add_binds_of_methods_of_unseen_classes();
    let (known, handovers) = (&known, &Handovers::new(&known, names));
    for_each_mut(&mut slow_records, in_parallel, &|task| {
        for slow in task {
            handovers.place(slow, known, names);
            slow.frequency_without_waits = known.loops.frequency_without_waits(slow.record, names);
        }
    });
    let mut reads = ReadsOfExposedObjects::default();
    for slow in slow_records.iter().flatten() {
        reads.add(slow, known, names);
    }
    for_each_mut(&mut slow_records, in_parallel, &|task| {
        for slow in task {
            reads.adopt(slow, handovers, names);
            slow.hash_key(names);
        }
    });

    let slow_records = slow_records.iter().flatten();
    let (mut with_origin, rest): (Vec<_>, Vec<_>) =
        slow_records.partition(|it| it.origin.is_some());
    let groups = group_by_cause(&mut with_origin, names, in_parallel);
    let found = map_each(cut_into_tasks(&groups), in_parallel, &|groups| {
        let (mut causes, mut regrouped) = (Vec::with_capacity(groups.len()), Vec::new());
        for &group in groups {
            let cause = cause_of(group, known, handovers, names);
            if cause.topic != Topic::Cause(UnprovenCause::Untracked) {
                causes.push(cause);
                continue;
            }
            // A conversion only helps its own operator.
            regrouped.extend(group.iter().map(|&&slow| {
                let origin = slow
                    .origin
                    .filter(|_| slow.class != OperationClass::Operator);
                let mut slow = SlowRecord { origin, ..slow };
                slow.hash_key(names);
                slow
            }));
        }
        (causes, regrouped)
    });
    let (mut causes, regrouped): (Vec<_>, Vec<_>) = found.into_iter().unzip();
    let mut rest: Vec<_> = rest.into_iter().chain(regrouped.iter().flatten()).collect();
    let groups = group_by_cause(&mut rest, names, in_parallel);
    causes.extend(map_each(cut_into_tasks(&groups), in_parallel, &|groups| {
        let groups = groups.iter();
        groups
            .map(|it| cause_of(it, known, handovers, names))
            .collect()
    }));
    causes
}

fn rank<'c>(causes: impl Iterator<Item = &'c Cause>, names: Names<'_>) -> Vec<&'c Cause> {
    let mut causes: Vec<_> = causes.collect();
    causes.shared_sort_by_cached_key(|cause| {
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
            cause.origin.map(|it| (it.reason, names.text(it.name))),
        )
    });
    causes
}

#[optimize(size)]
fn with_causes(input: &ReportInput<'_>, then: &mut dyn FnMut(&[Vec<Cause>])) {
    let (caches, threads) = (
        ThreadCaches::default(),
        thread_count_of(input.options).get(),
    );
    let in_parallel = |count: usize, work: &(dyn Fn(usize) + Sync)| match count.min(threads) {
        0 | 1 => run_serially(count, work),
        _ => for_each_parallel_in_runs(&caches, threads, count, 1, work),
    };
    let (records, origins) = (input.engine.accesses(), input.engine.type_origins());
    let (guards, names) = (input.engine.type_tests(), Names::new(input));
    let causes = collect_causes(records, origins, guards, names, &in_parallel);
    then(&causes);
    drop_each(causes, &in_parallel);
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
    use TypeOriginReason::{BuiltinResult, CheckedResult};
    let Some(builtin) = builtin_of(origin.builtin) else {
        let name = names.text(origin.name);
        let is_written = |place| names.is_written_at(name, place);
        let is_helper = matches!(origin.reason, BuiltinResult | CheckedResult)
            && !position_of(origin.location).is_some_and(is_written);
        return match name.is_empty() || is_helper {
            true => Vec::new(),
            false => [b"'", name, b"'"].concat(),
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
    wording_of(cause, names).message(&name.unwrap_or_default())
}

fn is_about_arguments_of_callback(cause: &Cause, names: Names<'_>) -> bool {
    use TypeOriginReason::{BuiltinResult, OutsideCaller};
    matches!(cause.topic, Topic::Origin(BuiltinResult | OutsideCaller))
        && is_in_callback(cause.worst(), cause.position, names)
}

fn wording_of(cause: &Cause, names: Names<'_>) -> Wording {
    let general = topic_wording(cause.topic);
    if cause.topic == Topic::Origin(TypeOriginReason::ChangedShape)
        && names.outline_says(Outline::is_accessor_of_literal, cause.position)
    {
        return WORDING_OF_ACCESSOR_IN_LITERAL;
    }
    if is_about_arguments_of_callback(cause, names) {
        return match sorts(cause.position, names) {
            true => WORDING_OF_SORTED_ITEMS,
            false => WORDING_OF_ITEMS_IN_CALLBACK,
        };
    }
    if cause.topic != Topic::Origin(TypeOriginReason::ExposedObject) {
        return general;
    }
    match cause.exposure {
        Exposure::Unknown | Exposure::Decorated | Exposure::PassedToBind => general,
        Exposure::PassedAsThis => Wording {
            fix: FIX_WHERE_FUNCTION_GETS_THIS,
            ..general
        },
        Exposure::PassedOn => Wording {
            fix: FIX_WHERE_OBJECTS_ARE_PASSED_ON,
            ..general
        },
        Exposure::SeenByEval => WORDING_OF_DIRECT_EVAL,
        Exposure::TypeIsShared => WORDING_OF_SHARED_TYPE,
    }
}

/// The `map()` that makes copies, but not an array that the compiler knows.
fn map_of_unknown_list(cause: &Cause) -> Option<Position> {
    let Share::OnlyTheList { call_at: offset } = cause.worst().share else {
        return None;
    };
    let position = cause.worst().position()?;
    Some(Position { offset, ..position })
}

/// The engine takes what the function returns for an element, though it's an array.
fn flat_map_behind(cause: &Cause, names: Names<'_>) -> Option<Position> {
    let (worst, is_array) = (cause.worst(), TypeOriginReason::OtherBuiltin);
    let place = (worst.position()).filter(|_| cause.topic == Topic::Origin(is_array))?;
    let calls = (names.outline(place.module)?).calls_that_loop_in(&worst.reading(names)?.source);
    let mut calls = calls.iter().map(|&offset| Position { offset, ..place });
    calls.rfind(|&it| names.word_at(it) == b"flatMap")
}

fn gets_into_array_literal(cause: &Cause, names: Names<'_>) -> bool {
    let entry_point = cause.origin.and_then(|it| position_of(it.entry));
    cause.topic == Topic::Origin(TypeOriginReason::OtherValue)
        && names.outline_says(Outline::is_pair, entry_point)
}

fn is_result_of_list_method(cause: &Cause, names: Names<'_>) -> bool {
    let name = cause.origin.map(|it| names.text(it.name));
    cause.topic == Topic::Origin(TypeOriginReason::BuiltinResult)
        && matches!(name, Some(b"filter" | b"map" | b"sort" | b"toSorted"))
}

fn package_of<'a>(cause: &Cause, names: Names<'a>) -> &'a [u8] {
    let home_of_class = layout_to_change(cause).and_then(|it| names.layout_module(it));
    let module = home_of_class.filter(|_| !cause.is_in_package);
    (module.or_else(|| Some(cause.position?.module))).map_or(&[][..], |module| {
        let name = names.package_name(module);
        name.unwrap_or_else(|| bun_paths::basename(names.module_path(module)))
    })
}

fn is_read_by_key(cause: &Cause, names: Names<'_>) -> bool {
    let member = cause.position.and_then(|it| names.member_at(it));
    (cause.origin).is_some_and(|origin| origin.reason == TypeOriginReason::PropertyRead)
        && comes_from_outside(cause.topic)
        && member.is_some_and(|(name, _)| name.is_empty())
}

fn gets_same_field_of_value(operator: &SlowOperation, cause: &Cause, names: Names<'_>) -> bool {
    let is_from_origin = |it: &&Operand| {
        share_of((&it.source, it.source_kind), operator, cause, names) == Some(Share::All)
    };
    let mut operands = operands_of(operator, names).iter().filter(is_from_origin);
    is_fixed_by_copy(cause.topic)
        && operator.is_in_loop
        && operands.clone().next().is_some()
        && operands.all(|it| it.is_field && it.stays)
}

fn change_for(cause: &Cause, names: Names<'_>) -> [&'static str; 3] {
    let worst = cause.worst();
    if map_of_unknown_list(cause).is_some() {
        return [FIX_FOR_MAP_OF_UNKNOWN_LIST, "", ""];
    }
    if flat_map_behind(cause, names).is_some() {
        return [FIX_FOR_FLAT_MAP, "", ""];
    }
    if gets_into_array_literal(cause, names) {
        return [FIX_FOR_PAIR, "", ""];
    }
    if is_about_arguments_of_callback(cause, names) {
        return [wording_of(cause, names).fix, "", ""];
    }
    if cause.topic == Topic::BoundFunction
        && bind_at(cause.position, names).is_some_and(|it| it.replaces_method)
    {
        return [FIX_FOR_REPLACED_METHOD, "", ""];
    }
    if is_result_of_list_method(cause, names) {
        return [FIX_FOR_RESULT_OF_LIST_METHOD, "", ""];
    }
    match worst.relief {
        Relief::DependsOnKey => return [FIX_FOR_UNKNOWN_KEY, "", ""],
        Relief::LooksUpName => return [FIX_FOR_NAME, "", ""],
        _ if !comes_from_outside(cause.topic) => {}
        _ if goes_through_entries(worst, names) => return [FIX_FOR_ENTRIES, "", ""],
        _ if is_about_inner_lists(worst, names) => return [FIX_FOR_INNER_LISTS, "", ""],
        _ if is_about_plain_elements(worst, names) => return [FIX_FOR_ELEMENTS, "", ""],
        _ => {}
    }
    let fix = match fix_for_operand(cause.topic) {
        fix if worst.is(OperationClass::Operator)
            && (fix.is_some() || cause.topic == Topic::Cause(UnprovenCause::Untracked))
            && work_on_bigints(worst, names).is_some() =>
        {
            return [FIX_FOR_BIGINT, "", ""];
        }
        Some(_) if worst.record.kind == AccessKind::Equality => return [FIX_FOR_EQUALITY, "", ""],
        Some(fix)
            if worst.is(OperationClass::Operator) && !is_operator_on_result_of_method(cause) =>
        {
            let gets_field = gets_same_field_of_value(worst, cause, names);
            return [if gets_field { FIX_FOR_FIELD } else { fix }, "", ""];
        }
        _ if is_call_by_key(cause, names) => FIX_FOR_CALL_BY_KEY,
        _ if is_plain_access_by_key(cause, names) => {
            match names.outline_says(Outline::is_computed_key_of_literal, cause.position) {
                true => FIX_FOR_KEY_IN_LITERAL,
                false => FIX_FOR_ACCESS_BY_KEY,
            }
        }
        _ if cause.topic == Topic::Origin(TypeOriginReason::ComputedName)
            && computed_use_at(cause.position, names) == Some(ComputedUse::Store) =>
        {
            return [wording_of(cause, names).fix, HINT_FOR_NAME_OF_FIELD, ""];
        }
        _ => wording_of(cause, names).fix,
    };
    let may_be_list = is_fixed_by_copy(cause.topic) && worst.share != Share::OneAmongOthers;
    // What `Number()` returns may have a fraction, which changes how all the objects store the field.
    let joins_own_objects = comes_from_outside(cause.topic) && worst.expects_own_object(names);
    [
        fix,
        if may_be_list { HINT_FOR_LIST } else { "" },
        if joins_own_objects {
            HINT_FOR_INTEGERS
        } else {
            ""
        },
    ]
}

fn fix_of(cause: &Cause, names: Names<'_>) -> Vec<u8> {
    let mut change = change_for(cause, names);
    if comes_from_outside(cause.topic)
        && change[0] != FIX_FOR_BIGINT
        && (cause.affected_and_passed_over()).any(|it| work_on_bigints(it, names).is_some())
    {
        change[2] = HINT_FOR_BIGINT;
    }
    let fix = change.concat();
    let fix = fix.as_bytes();
    let package = package_of(cause, names);
    let condition: &[u8] = match cause.advice {
        Advice::RunsOnce => return b"Nothing to fix. This runs once".to_vec(),
        Advice::CostsLittle if cause.worst().frequency == Frequency::BesideWait => {
            let place = cause.worst().position();
            let cost: &[u8] = match names.outline_says(Outline::runs_in_handler, place) {
                true => b"exception, the await or the I/O there",
                false => b"await or the I/O there",
            };
            return [b"Nothing to fix. It costs little next to the ", cost].concat();
        }
        Advice::CostsLittle => return b"Nothing to fix. It costs little here".to_vec(),
        Advice::ReadsOnce => {
            return b"Nothing to fix. This uses each value once, and so would a copy".to_vec();
        }
        Advice::LeaveToRuntime if cause.topic != Topic::Cause(UnprovenCause::UnknownCallee) => {
            return b"Nothing to fix. The class belongs to Bun".to_vec();
        }
        Advice::LeaveToRuntime if cause.is_in_package => {
            let call: &[u8] = b"Nothing to fix in your code. This call is in the package '";
            return [call, package, b"'"].concat();
        }
        Advice::LeaveToRuntime => b"Nothing to fix if the function belongs to Bun or Node.js. ",
        Advice::ReportBug => return fix.to_vec(),
        Advice::LeaveToPackage => {
            let author: &[u8] = b"Only the author of '";
            return [author, package, b"' can change this. ", fix].concat();
        }
        Advice::Fix => b"",
        Advice::FixUnlessFast => (doubt_about(cause.worst(), names).unwrap_or_default()).as_bytes(),
        Advice::FixIfReadAgain => b"Only worth it if you read each value more than once. ",
        Advice::FixIfUnchanged if cause.topic == Topic::Origin(TypeOriginReason::PropertyRead) => {
            b""
        }
        Advice::FixIfUnchanged => b"Only if it doesn't change while the loop runs. ",
        Advice::FixIfCalledOften => b"Only worth it if this code runs a lot. ",
        Advice::Optional => b"Optional, and only worth it if this loop runs a lot. ",
    };
    if is_passed_to_package(cause, names) {
        let values: &[u8] =
            b"' only the values that it needs, like { id: user.id }, not the object";
        return [condition, b"Pass '", package, values].concat();
    }
    let mut text = [condition, fix].concat();
    let relief = cause.worst().relief;
    if is_read_by_key(cause, names) && matches!(relief, Relief::None | Relief::TriesIntegersFirst) {
        text.extend_from_slice(HINT_FOR_KEY.as_bytes());
    }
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

fn slowdown_of(cause: &Cause, names: Names<'_>) -> Vec<u8> {
    let operation = cause.worst();
    let record = &operation.record;
    let subject = operation_subject(record.kind).as_bytes();
    let gets_result_of_loop = |place| {
        (operands_of(operation, names).iter()).any(|it| is_result_of_loop(it, place, names))
    };
    let is_in_outer_loop = operation.relief == Relief::RunsBesideInnerLoop
        && (!operation.is(OperationClass::Operator)
            || (operation.position()).is_some_and(gets_result_of_loop)
            || names.outline_says(Outline::is_beside_loop, operation.position()));
    let runs_per_element = cause.topic == Topic::ListMethod
        || cause.topic == Topic::BoundFunction
            && operation.is(OperationClass::Call)
            && names.outline_says(Outline::loops_over_older_list, operation.position());
    let is_slow_for_sure = is_in_outer_loop
        || matches!(
            operation.relief,
            Relief::CallsLongFunction
                | Relief::FeedsArithmeticOnBigInts
                | Relief::IsCalledDirectly
                | Relief::NeedsAsManyCopies
                | Relief::RunsBesideYield
        );
    let work = match doubt_about(operation, names) {
        _ if runs_per_element => WORK_OF_LIST_METHOD.as_bytes(),
        Some(_) if !is_slow_for_sure => b"may take a slow path",
        _ => extra_work(record.kind, record.cost).as_bytes(),
    };
    let mut text = [subject, b" ", work].concat();
    match operation.frequency {
        Frequency::Once => text.extend_from_slice(b" once"),
        _ if operation.is_in_loop && is_in_outer_loop => {
            text.extend_from_slice(b" on every iteration of the outer loop");
        }
        _ if operation.is_in_loop => text.extend_from_slice(b" on every iteration of a loop"),
        _ => {
            let function = record.function_id();
            match function.map_or(&[][..], |function| names.function_name(function)) {
                b"" => text.extend_from_slice(b" every time this code runs"),
                name => write_parts(&mut text, &[b" on every call of ", name, b"()"]),
            }
        }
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
    let repeated = cause.affected_and_passed_over().filter(|it| it.adds_up());
    let mut places: Vec<(Reverse<Frequency>, Relief, Position)> = repeated
        .filter_map(|it| Some((Reverse(it.frequency), it.relief, it.position()?)))
        .collect();
    places.shared_sort_unstable();
    let shown = [cause.position, cause.worst().position()].into_iter();
    let mut seen: BTreeSet<_> = (shown.flatten())
        .map(|position| line_of(position, positions))
        .collect();
    let mut named = Vec::new();
    for (.., position) in places {
        let is_new = seen.insert(line_of(position, positions));
        if is_new && positions.resolve(position).is_some() {
            named.push(position);
        }
    }
    named
}

fn similar_lines(cause: &Cause, positions: &mut Positions<'_>) -> Vec<Position> {
    let shown = cause.position.map(|it| line_of(it, positions));
    let mut seen: BTreeSet<_> = shown.into_iter().collect();
    let places = cause.first_similar_places(usize::MAX).into_iter();
    places
        .filter(|&it| seen.insert(line_of(it, positions)) && positions.resolve(it).is_some())
        .collect()
}

fn list_lines(mut separator: &[u8], lines: &[Position], positions: &mut Positions<'_>) -> Vec<u8> {
    let mut text = Vec::new();
    let out = &mut text;
    let shown = &lines[..lines.len().min(MAX_NAMED_LINES)];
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
    text
}

fn text_entry(cause: &Cause, names: Names<'_>, positions: &mut Positions<'_>) -> ReportEntry {
    let mut entry = ReportEntry {
        level: level_of(cause),
        ..ReportEntry::at(ExplainSet::TEXT, message_of(cause, names), cause.position)
    };
    let place = cause.position.map(|it| positions.locator.shown(it));
    if let Some(origin) = cause.origin
        && let Some(entry_point) = position_of(origin.entry)
        && names.module_origin(entry_point.module) != ModuleOrigin::Runtime
        && Some(positions.locator.shown(entry_point)) != place
    {
        let sentence = entry_point_sentence(origin.reason).as_bytes();
        entry.add_note(NoteLabel::Note, sentence.to_vec(), Some(entry_point));
    }

    let worst = cause.worst();
    let elsewhere = (worst.position()).filter(|&it| Some(positions.locator.shown(it)) != place);
    entry.add_note(NoteLabel::Slow, slowdown_of(cause, names), elsewhere);
    let other_lines = other_slow_lines(cause, positions);
    if !other_lines.is_empty() {
        let text = list_lines(b"Slows down ", &other_lines, positions);
        entry.add_note(NoteLabel::Also, text, None);
    }

    let fix = fix_of(cause, names);
    let call = map_of_unknown_list(cause).or_else(|| flat_map_behind(cause, names));
    entry.add_note(NoteLabel::Fix, fix, call);
    let similar_lines = similar_lines(cause, positions);
    if !similar_lines.is_empty() {
        let text = list_lines(b"It may take the same fix at ", &similar_lines, positions);
        entry.add_note(NoteLabel::Note, text, None);
    }
    // Many shapes come from many places, and the fix is about all of them.
    if worst.has_other_causes()
        && cause.topic != Topic::Origin(TypeOriginReason::ManyShapes)
        && !is_part_of_bind(worst, cause, names)
    {
        let text = b"Other values of unknown type get there too, so it may take more than this fix";
        entry.add_note(NoteLabel::Note, text.to_vec(), None);
    }
    entry.add_note(NoteLabel::Docs, documentation_url(cause), None);
    entry
}

fn accesses_without_fix(causes: &[Vec<Cause>]) -> OriginCounts {
    let mut counts = OriginCounts::default();
    for cause in causes.iter().flatten() {
        let to_fix = match cause.advice.is_to_leave_it() {
            true => OriginCounts::default(),
            false => cause.accesses_that_add_up,
        };
        counts.program += cause.accesses.program - to_fix.program;
        counts.dependencies += cause.accesses.dependencies - to_fix.dependencies;
    }
    counts
}

fn numbers_entry(totals: &ProgramTotals, causes: &[Vec<Cause>]) -> ReportEntry {
    let without_fix = accesses_without_fix(causes);
    let mut json = JsonWriter::object();
    write_access_counts(&mut json, "accesses", &totals.program, without_fix.program);
    let (key, in_packages) = ("dependencyAccesses", without_fix.dependencies);
    write_access_counts(&mut json, key, &totals.dependencies, in_packages);
    write_level_counts(&mut json, "calls", &totals.program.calls);
    json.number("causes", causes.iter().flatten().count() as u64);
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
        _ if cause.worst().is_in_loop => b"in-loop",
        _ => b"per-call",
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
    let similar = cause.first_similar_places(MAX_LISTED_USES);
    let place = shown.map(|it| text_of_position(Some(&it)));
    for (key, places) in [("uses", &cause.uses), ("similar", &similar)] {
        let show = |&position| text_of_position(positions.resolve(position).as_ref());
        let mut shown: Vec<Vec<u8>> = places.iter().take(MAX_LISTED_USES).map(show).collect();
        shown.retain(|it| Some(it) != place.as_ref());
        shown.dedup();
        json.strings(key, shown.iter().map(|shown| &shown[..]));
    }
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
    causes: &[&Cause],
    out: &mut Vec<ReportEntry>,
    mut entry_of: impl FnMut(&Cause, usize) -> ReportEntry,
) {
    let mut by_position: Vec<usize> = (0..causes.len()).collect();
    by_position.shared_sort_unstable_by_key(|&index| causes[index].position);
    let mut entries: Vec<Option<ReportEntry>> = vec![None; causes.len()];
    for index in by_position {
        entries[index] = Some(entry_of(causes[index], index + 1));
    }
    out.extend(entries.into_iter().flatten());
}

#[derive(Default)]
struct Listing<'c, 'a> {
    shown: Vec<&'c Cause>,
    warnings: u64,
    hidden_warnings: u64,
    hidden_notes: u64,
    hidden_by_package: BTreeMap<&'a [u8], u64>,
    without_fix: u64,
}

/// One change to a line tends to fix everything on it. Only a bug, or a warning about something else, adds to its entry.
fn list_causes<'c, 'a>(
    causes: &'c [Vec<Cause>],
    names: Names<'a>,
    positions: &mut Positions<'_>,
) -> Listing<'c, 'a> {
    let causes = causes.iter().flatten();
    let with_fix = rank(
        causes.clone().filter(|it| !it.advice.is_to_leave_it()),
        names,
    );
    let mut listing = Listing {
        without_fix: (causes.count() - with_fix.len()) as u64,
        ..Listing::default()
    };
    let (mut lines, mut topics, mut places) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
    let mut shown_in_packages = 0;
    for cause in with_fix {
        listing.warnings += u64::from(cause.advice == Advice::Fix);
        let has_room = listing.shown.len() < MAX_SHOWN_CAUSES;
        let mut says_more = || {
            cause.position.is_none_or(|position| {
                let line = line_of(position, positions);
                let is_new_line = lines.insert(line);
                let is_new_topic = topics.insert((line, topic_code(cause.topic)));
                let is_new_place = places.insert(positions.locator.shown(position));
                match cause.advice {
                    Advice::Fix => is_new_place && (is_new_topic || !cause.uses.is_empty()),
                    Advice::ReportBug => is_new_topic,
                    _ => is_new_line,
                }
            })
        };
        match cause.advice {
            Advice::LeaveToPackage
                if has_room && shown_in_packages < MAX_SHOWN_IN_PACKAGES && says_more() =>
            {
                shown_in_packages += 1;
                listing.shown.push(cause);
            }
            Advice::LeaveToPackage => {
                let package = package_of(cause, names);
                *listing.hidden_by_package.entry(package).or_default() += 1;
            }
            _ if has_room && says_more() => listing.shown.push(cause),
            Advice::Fix => listing.hidden_warnings += 1,
            _ => listing.hidden_notes += 1,
        }
    }
    listing
}

fn write_packages(out: &mut Vec<u8>, counts: &BTreeMap<&[u8], u64>) {
    let mut packages: Vec<(&[u8], u64)> = counts.iter().map(|(&it, &count)| (it, count)).collect();
    packages.shared_sort_by_key(|&(_, count)| Reverse(count));
    let mut separator: &[u8] = b" (";
    for &(package, count) in packages.iter().take(MAX_NAMED_PACKAGES) {
        out.extend_from_slice(separator);
        write_printable(out, package);
        out.push(b' ');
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
    let in_program = listing.hidden_warnings + listing.hidden_notes;
    if in_program + in_packages + listing.without_fix == 0 {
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
    let (one, many) = ("more warning", "more warnings");
    write_part(out, listing.hidden_warnings, one, many);
    write_part(out, listing.hidden_notes, "more note", "more notes");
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
            b"Nothing to fix. The slower code runs once, reads each value once, costs little or belongs to Bun."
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

fn write_text(input: &ReportInput<'_>, causes: &[Vec<Cause>], out: &mut Vec<ReportEntry>) {
    let names = Names::new(input);
    let mut positions = Positions::new(input, PathStyle::Posix);
    let listing = list_causes(causes, names, &mut positions);
    if !listing.shown.is_empty() {
        let heading = b"These lines make your compiled program slower, worst first. It works the same either way.";
        out.push(ReportEntry::line(ExplainSet::TEXT, heading.to_vec()));
    }
    for cause in &listing.shown {
        out.push(text_entry(cause, names, &mut positions));
    }

    let totals = compute_totals(input);
    let mut closing = Vec::new();
    write_speed_lines(&totals, accesses_without_fix(causes), &mut closing);
    write_hidden_counts(&mut closing, &listing);
    write_next_step(&mut closing, &listing, &totals, &mut positions);
    out.push(ReportEntry::line(ExplainSet::TEXT, closing));
}

pub(super) fn collect_text(input: &ReportInput<'_>, out: &mut Vec<ReportEntry>) {
    with_causes(input, &mut |causes| write_text(input, causes, out));
}

pub(super) fn collect_json(input: &ReportInput<'_>, out: &mut Vec<ReportEntry>) {
    let names = Names::new(input);
    let mut positions = Positions::new(input, PathStyle::Posix);
    with_causes(input, &mut |causes| {
        out.push(numbers_entry(&compute_totals(input), causes));
        let causes = rank(causes.iter().flatten(), names);
        collect_ranked_entries(&causes, out, |cause, rank| {
            json_entry(cause, rank, names, &mut positions)
        });
    });
}

#[cfg(test)]
mod tests;
