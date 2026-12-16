use core::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};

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
use super::names::Names;
use super::outline::{
    ComputedUse, HandoverKind, Load, LoopHead, Member, Outline, Pace, Reading, Runner, Scope,
    Share, SourceKind, Subject,
};
use super::positions::{
    PathStyle, Positions, text_of_position, write_position_members, write_shown_position,
};
use super::source_texts::ModuleOrigin;
use super::summary::{write_access_counts, write_level_counts, write_speed_lines};
use super::wording::{
    DOCUMENTATION_URL, FIX_FOR_CODE_FROM_STRINGS_IN_PACKAGE, FIX_FOR_MAP_OF_UNKNOWN_LIST,
    FIX_WHERE_EVAL_SEES_OBJECTS, FIX_WHERE_OBJECTS_ARE_PASSED_ON, SLOWDOWN_OF_CODE_FROM_STRINGS,
    Topic, WORDING_OF_ACCESSOR_IN_LITERAL, WORDING_OF_SHARED_TYPE, Wording, cause_code,
    comes_from_outside, entry_point_sentence, extra_work, fix_for_operand, is_optional,
    operation_subject, origin_code, says_more_than_cause, topic_code, topic_wording,
};
use super::{ReportEntry, ReportInput};
use crate::builtins::table::{self, BuiltinId, BuiltinKind, MemberLookup};
use crate::diagnostics::{SlowCode, slow_code_of};
use crate::engine::{
    AccessRecord, Position, SourceLocation, TextRange, TypeOriginRecord, UserDiagnosticRecord,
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
    FixIfReadAgain,
    FixIfUnchanged,
    FixIfStillSlow,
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
    pub module_origin: ModuleOrigin,
    pub scope: Option<(ModuleId, Scope)>,
    /// It uses what another operation of the cause has read.
    pub is_consequence: bool,
    /// It finds a function to call, which no copy or conversion of the value has.
    pub finds_method: bool,
    /// The fix has to do it too, or has no effect on it.
    pub may_remain: bool,
    pub visits: Visits,
    pub share: Share,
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
    fn is_in_program(&self) -> bool {
        self.module_origin == ModuleOrigin::Program
    }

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
    pub similar_places: Vec<Position>,
    /// Where the operations are, if that is another place.
    pub uses: Vec<Position>,
    /// The operations that the advice is about, the one to show first. Never empty.
    pub affected: Vec<SlowOperation>,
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

/// What happens to the program's objects at the place.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Exposure {
    Unknown,
    PassedOn,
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
    names.outline(place.module)?.load_at(place.offset)
}

fn loop_head_at(place: Option<Position>, names: Names<'_>) -> Option<LoopHead> {
    let place = place?;
    names.outline(place.module)?.loop_head_at(place.offset)
}

fn computed_use_at(place: Option<Position>, names: Names<'_>) -> Option<ComputedUse> {
    let place = place?;
    names.outline(place.module)?.computed_use_at(place.offset)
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

#[derive(Copy, Clone)]
struct SlowRecord<'r> {
    record: &'r AccessRecord,
    class: OperationClass,
    module_origin: ModuleOrigin,
    origin: Option<TypeOriginRecord>,
    handovers: &'r [Departure],
    is_consequence: bool,
    frequency_without_waits: Frequency,
    is_beside_wait: bool,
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
        calls_of_code_from_strings: &BTreeSet<Position>,
        names: Names<'_>,
    ) -> Option<Self> {
        let module_origin = module_origin_of(record, names);
        if instructions_saved_by_types(record) == 0 || module_origin == ModuleOrigin::Runtime {
            return None;
        }
        let class = operation_class(record.kind)?;
        // The entry is about the call, wherever its operands come from.
        let runs_code_from_string = class == OperationClass::Call
            && position_of(record.location)
                .is_some_and(|it| calls_of_code_from_strings.contains(&it));
        let origin = origins.get(record.origin as usize);
        let origin = origin.filter(|_| !runs_code_from_string);
        let origin = origin.filter(|origin| says_more_than_cause(origin.reason));
        let load = (class != OperationClass::Operator).then(|| load_behind(record, origin, names));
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
            origin: load.flatten().or_else(|| origin.map(with_place)),
            handovers: &[],
            is_consequence: false,
            frequency_without_waits: Frequency::Once,
            is_beside_wait: names
                .outline_says(Outline::is_beside_wait, position_of(record.location)),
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
    names_of_heirs: BTreeSet<&'a [u8]>,
    calls_of_builtin_methods: BTreeSet<Position>,
    computed_calls_on_known_objects: BTreeSet<Position>,
    /// The engine says that these evaluate a string that only the run knows.
    calls_of_code_from_strings: BTreeSet<Position>,
    loops: KnownLoops,
    calls_of_unseen_code: FxHashSet<Position>,
    /// The method is unknown for no other reason.
    calls_on_exposed_objects: FxHashSet<Position>,
    stores_by_name: FxHashMap<Position, Option<TypeOriginReason>>,
    /// With the class of the object, if it's known.
    changes_of_shapes: BTreeMap<Position, Option<&'a [u8]>>,
}

#[derive(Default)]
struct KnownLoops {
    /// The function has no other call, and the engine hasn't put its code in the place of this one.
    only_calls_left: FxHashSet<Position>,
    callbacks_in_loops: FxHashSet<(ModuleId, Scope)>,
}

impl KnownLoops {
    fn add(&mut self, record: &AccessRecord, names: Names<'_>) -> Option<()> {
        let position = position_of(record.location)?;
        let outline = names.outline(position.module)?;
        if operation_class(record.kind) == Some(OperationClass::Call)
            && outline.is_only_call(position.offset)
        {
            self.only_calls_left.insert(position);
        }
        if record.loop_depth > 0
            && let Runner::Callback { scope, .. } = outline.runner_of(position.offset)
            && !outline.is_directly_in_loop(position.offset)
        {
            self.callbacks_in_loops.insert((position.module, scope));
        }
        Some(())
    }

    fn extend(&mut self, other: KnownLoops) {
        self.only_calls_left.extend(other.only_calls_left);
        self.callbacks_in_loops.extend(other.callbacks_in_loops);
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
        for callers in 0..MAX_CALLERS_FOLLOWED {
            place.offset = match outline.runner_of(place.offset) {
                // The compiler has written the function.
                Runner::TopLevel if callers == 0 => break,
                Runner::TopLevel | Runner::RunsOnce => return Frequency::Once,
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
                Runner::OnlyCall { .. } | Runner::Unknown => break,
            };
        }
        Frequency::EachCall
    }
}

impl<'a> KnownPlaces<'a> {
    fn add(&mut self, slow: &SlowRecord<'_>, names: Names<'a>) -> Option<()> {
        if slow.module_origin == ModuleOrigin::Program {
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
                    self.names_of_heirs.insert(names.function_name(constructor));
                }
            }
            TypeOriginReason::BuiltinProperty => {
                let member = names.outline(place.module)?.member_at(place.offset)?;
                let offset = member.name.start;
                (self.calls_of_builtin_methods).insert(Position { offset, ..place });
            }
            TypeOriginReason::ExposedObject => {
                let access = slow.position()?;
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
    if names.outline_says(Outline::is_seen_by_eval, place) {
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
    by_type: FxHashMap<&'a [u8], Vec<Departure>>,
    types_by_field: FxHashMap<&'a [u8], Vec<&'a [u8]>>,
    of_literals_by_field: FxHashMap<&'a [u8], Vec<Departure>>,
    of_arrays: FxHashMap<Position, Vec<Departure>>,
    calls_that_change_shapes: BTreeSet<Position>,
}

impl<'a> Handovers<'a> {
    fn new(known: &KnownPlaces<'_>, names: Names<'a>) -> Handovers<'a> {
        // The name of a field only tells its type if the declarations agree.
        let mut types_of_fields = FxHashMap::default();
        for (module, outline) in names.outlines_of_program() {
            let word_at = |&offset: &u32| names.word_at(Position { module, offset });
            for (field, written) in outline.types_of_fields() {
                let types = || written.iter().map(word_at);
                let known = types_of_fields.entry(*field);
                let known: &mut Vec<_> = known.or_insert_with(|| types().collect());
                if !known.iter().copied().eq(types()) {
                    known.clear();
                }
            }
        }
        let mut handovers = Handovers::default();
        let mut of_literals: FxHashMap<_, Vec<_>> = FxHashMap::default();
        for (module, outline) in names.outlines_of_program() {
            let at = |offset| Position { module, offset };
            let word_at = |offset| names.word_at(at(offset));
            let is_into_literal = |store| {
                let reading = reading_at(Some(store), names);
                reading.is_some_and(|it| it.source_kind == SourceKind::ObjectLiteral)
            };
            let calls = outline.calls_that_change_shapes().iter();
            (handovers.calls_that_change_shapes).extend(calls.map(|&it| at(it)));
            for handover in outline.handovers() {
                let operation = Position {
                    module: handover.to.module_of_operation.unwrap_or(module),
                    offset: handover.to.operation_at,
                };
                let kind = match handover.to.kind {
                    _ if known.calls_on_exposed_objects.contains(&operation) => continue,
                    _ if known.calls_of_unseen_code.contains(&operation) => HandoverKind::Call,
                    HandoverKind::Call => continue,
                    HandoverKind::Store => match known.stores_by_name.get(&operation) {
                        Some(Some(TypeOriginReason::ComputedName)) => HandoverKind::StoreByKey,
                        Some(_) if !is_into_literal(operation) => HandoverKind::Store,
                        _ => continue,
                    },
                    kind => kind,
                };
                let departure = Departure {
                    kind,
                    value: at(handover.at),
                    operation,
                    is_behind_relay: handover.to.is_behind_relay,
                };
                let by_type = &mut handovers.by_type;
                match handover.subject {
                    Subject::TypeNamedAt(name) => {
                        by_type.entry(word_at(name)).or_default().push(departure);
                    }
                    Subject::Field(name) => {
                        for &name in types_of_fields.get(&name).into_iter().flatten() {
                            by_type.entry(name).or_default().push(departure);
                        }
                    }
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
                if handovers.by_type.contains_key(word_at(holder)) {
                    let types = handovers.types_by_field.entry(word_at(field)).or_default();
                    types.push(word_at(holder));
                }
            }
        }
        let by_field = handovers.of_literals_by_field.values_mut();
        for departures in handovers.by_type.values_mut().chain(by_field) {
            let direct = departures.iter().filter(|it| !it.is_behind_relay);
            let direct: FxHashSet<_> = direct.map(|it| it.operation).collect();
            departures.retain(|it| !it.is_behind_relay || !direct.contains(&it.operation));
            departures.shared_sort_unstable();
            departures.dedup();
        }
        handovers
    }

    fn of_objects(&self, class: &[u8], access: Position, names: Names<'_>) -> Option<&[Departure]> {
        if !class.is_empty() {
            return Some(self.by_type.get(class)?);
        }
        let field = names.member_at(access)?.0;
        match self.types_by_field.get(field).map(|it| &it[..]) {
            Some([only]) => Some(self.by_type.get(only)?),
            Some(_) => None,
            None => Some(self.of_literals_by_field.get(field)?),
        }
    }

    fn place<'r>(
        &'r self,
        slow: &mut SlowRecord<'r>,
        known: &KnownPlaces<'_>,
        names: Names<'_>,
    ) -> Option<()> {
        let access = slow.position()?;
        let (name, handovers) = match slow.origin {
            Some(origin) if origin.reason == TypeOriginReason::ExposedObject => {
                let (name, place) = (names.text(origin.name), place_of(&origin, names));
                let is_to_move = exposure_at(place, known, names) == Exposure::Unknown
                    && computed_use_at(place.or(Some(access)), names).is_none()
                    && load_at(place, names).is_none()
                    && !known.names_of_heirs.contains(name);
                is_to_move.then_some(())?;
                (origin.name, self.of_objects(name, access, names)?)
            }
            Some(origin) if is_result_of_decorators(&origin) || slow.is_on_exposed_this(names) => {
                let place = place_of(&origin, names)?;
                let offset = names
                    .outline(place.module)?
                    .name_of_class_at(place.offset)?;
                let handovers = self
                    .by_type
                    .get(names.word_at(Position { offset, ..place }))?;
                let decorators = handovers.partition_point(|it| it.kind == HandoverKind::Decorator);
                (origin.name, &handovers[..decorators])
            }
            None if slow.record.level == KnowledgeLevel::Proven => {
                let name = names.range_of_layout_name(slow.record.layout_id()?)?;
                let handovers = self.of_objects(names.text(name), access, names)?;
                let casts = handovers.partition_point(|it| it.kind <= HandoverKind::Cast);
                (name, &handovers[..casts])
            }
            _ => return None,
        };
        let first = handovers.first()?;
        slow.origin = Some(match first.kind {
            HandoverKind::Decorator => origin_at(first.value, TypeOriginReason::ExposedObject),
            HandoverKind::StoreByKey => origin_at(first.operation, TypeOriginReason::ComputedName),
            _ => TypeOriginRecord {
                name,
                ..origin_at(first.value, TypeOriginReason::ExposedObject)
            },
        });
        slow.handovers = handovers;
        Some(())
    }

    /// The engine names one of the places that have the same effect.
    fn places_like(
        &self,
        slow: &SlowRecord<'_>,
        known: &KnownPlaces<'_>,
        names: Names<'_>,
    ) -> Option<Vec<Position>> {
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
                let calls = &self.calls_that_change_shapes;
                let may_be_any_object = match known.changes_of_shapes.get(&place) {
                    Some(class) => class.is_none(),
                    None => class.is_empty(),
                };
                let is_like = |other: Option<&[u8]>| match other {
                    Some(other) => !class.is_empty() && other == class,
                    None => may_be_any_object,
                };
                let accesses = known.changes_of_shapes.iter().filter(|it| is_like(*it.1));
                let with_class = departures.map(|it| it.operation);
                (accesses.map(|it| *it.0))
                    .chain(calls.iter().copied().filter(|_| may_be_any_object))
                    .chain(with_class.filter(|it| calls.contains(it)))
                    .filter(|&it| it != place)
                    .collect()
            }
            _ => return None,
        };
        places.shared_sort_unstable();
        places.dedup();
        Some(places)
    }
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
        let origin =
            (slow.origin).filter(|it| matches!(it.reason, ChangedShape | ExposedObject))?;
        let place = place_of(&origin, names)?;
        if slow.record.kind == AccessKind::Read
            && names.module_origin(place.module) == ModuleOrigin::Program
            && (origin.reason == ChangedShape || slow.exposure(known, names) != Exposure::Unknown)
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
        slow.is_consequence = true;
        Some(())
    }
}

fn topic_of(cause: &Cause, known: &KnownPlaces<'_>, names: Names<'_>) -> Topic {
    use TypeOriginReason::{
        BuiltinProperty, BuiltinResult, CallResult, ChangedShape, ComputedName, ExposedObject,
        ExposedVariable, ManyFunctions, OtherBuiltin, OtherFunction, OtherValue, PropertyRead,
    };
    let Some(origin) = cause.origin else {
        let creates_code = |it| known.calls_of_code_from_strings.contains(&it);
        return match cause.calls.total() > 0 && cause.position.is_some_and(creates_code) {
            true => Topic::CodeFromStrings,
            false => Topic::Cause(cause.cause),
        };
    };
    let (name, place) = (names.text(origin.name), place_of(&origin, names));
    let is_among = |places: &BTreeSet<Position>| place.is_some_and(|it| places.contains(&it));
    let is_in_heir = || known.is_in_heir(place, names);
    let is_on_global =
        || reading_at(place, names).is_some_and(|it| it.source_kind == SourceKind::Global);
    let stands_there = |text| place.is_some_and(|it| names.is_written_at(text, it));
    let is_written = || {
        place.and_then(|it| names.member_at(it)).map(|it| it.0) == Some(name)
            || stands_there(name) && loop_head_at(place, names).is_none()
    };
    match origin.reason {
        _ if names.outline_says(|outline, _| outline.is_data(), place) => Topic::DataFile,
        _ if cause.exposure == Exposure::Decorated => Topic::Decorator,
        // What the call returns is the code from the string, or what that code made.
        BuiltinResult if is_among(&known.calls_of_code_from_strings) => Topic::CodeFromStrings,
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
        ExposedObject if !name.is_empty() && known.names_of_heirs.contains(name) => {
            Topic::Inheritance
        }
        ManyFunctions if is_among(&known.calls_of_builtin_methods) || is_on_global() => {
            Topic::Cause(UnprovenCause::UnknownCallee)
        }
        ExposedVariable if load_at(place, names) == Some(Load::BuiltinModule) => {
            Topic::Origin(BuiltinProperty)
        }
        ExposedObject | OtherValue | PropertyRead if let Some(load) = load_at(place, names) => {
            match load {
                Load::BuiltinModule => Topic::Origin(BuiltinProperty),
                Load::DataFile => Topic::DataFile,
                Load::OtherModule => Topic::DynamicImport,
            }
        }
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
    operation.is(OperationClass::Call)
        || operation.is_lookup()
            && (loop_head_at(position, names).is_some_and(steps_iterator)
                || (position.and_then(|it| names.member_at(it))).is_some_and(is_called))
}

fn pace_and_share(
    operation: &SlowOperation,
    cause: &Cause,
    names: Names<'_>,
) -> Option<(Pace, Share)> {
    use SourceKind::{Argument, ArgumentOfCallback, Import, Unknown};
    let (reading, position) = (operation.reading(names)?, operation.position()?);
    let place = cause.origin.and_then(|origin| place_of(&origin, names));
    let nearby = place.filter(|it| it.module == position.module);
    let nearby = nearby.map(|it| it.offset);
    let has_unseen_caller = cause.topic == Topic::Origin(TypeOriginReason::OutsideCaller);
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
        && (reading.source_kind == Argument || !reading.source.contains(&offset))
    {
        return Some((paces.at_depth(depth), Share::ManyAmongOthers));
    }
    let is_in_exposed_function = || {
        let function = operation.record.function_id();
        let name = function.map_or(&[][..], |it| names.function_name(it));
        nearby.is_some_and(|it| reading.source.contains(&it))
            || !name.is_empty() && cause.origin.map(|it| names.text(it.name)) == Some(name)
    };
    let outline = names.outline(position.module)?;
    let share = match (reading.source_kind, nearby) {
        (Import, _) if cause.topic == Topic::DataFile => Share::All,
        (ArgumentOfCallback, _) if has_unseen_caller || place.is_none() => Share::All,
        (Argument, _) if has_unseen_caller && is_in_exposed_function() => Share::All,
        (Argument | Import | Unknown, _) | (_, None) => Share::Unknown,
        // The step of a loop makes the value.
        (_, Some(offset)) if outline.loop_head_at(offset).is_some() => {
            let is_from_step =
                (outline.reading_at(offset)).is_some_and(|it| it.source == reading.source);
            match is_from_step && !outline.fills_source_of(reading) {
                true => Share::All,
                false => Share::Unknown,
            }
        }
        (_, Some(offset)) => outline.share_of(offset, reading),
    };
    Some((reading.paces.at_depth(depth), share))
}

/// Only the code that gets it can change it.
fn is_plain_data(operation: &SlowOperation, cause: &Cause, names: Names<'_>) -> bool {
    cause.topic == Topic::DataFile
        || names.outline_says(Outline::makes_data, cause.position)
        || (operation.reading(names)).is_some_and(|it| it.source_kind == SourceKind::Data)
}

/// In a function that `forEach()` or the like calls, at `call` if that's given.
fn is_in_callback(operation: &SlowOperation, call: Option<Position>, names: Names<'_>) -> bool {
    let is_there = |call_at| {
        let module = operation.position().map(|it| it.module);
        call.is_none_or(|call| (Some(call.module), call.offset) == (module, call_at))
    };
    let question = |outline: &Outline, offset| matches!(outline.runner_of(offset), Runner::Callback { call_at, .. } if is_there(call_at));
    operation.record.loop_depth == 0 && names.outline_says(question, operation.position())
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

fn count_visits(cause: &mut Cause, names: Names<'_>) {
    // The fields of an object with methods can change, so a copy would be out of date.
    let is_data = cause.affected.iter().all(|it| handles_data(it, names));
    let is_result = cause.topic != Topic::Origin(TypeOriginReason::PropertyRead);
    let has_unseen_caller = cause.topic == Topic::Origin(TypeOriginReason::OutsideCaller);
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
            (Pace::Once, Share::All) | (_, Share::ManyAmongOthers)
        ) || has_unseen_caller
            && is_in_callback(operation, cause.position, names);
        let operation = &mut cause.affected[index];
        (operation.visits, operation.share) = (visits, share);
        operation.may_remain = match visits {
            Visits::Many => false,
            Visits::One | Visits::ManyUnlessChanged => true,
            Visits::Unknown => operation.may_remain || has_to_be_copied_often,
        };
    }

    // An operator costs less than the lookup that gets its operand.
    let context = |it: &SlowOperation| (it.record.function_id(), it.scope);
    let lookups = cause.affected.iter().filter(|it| it.is_lookup());
    let repeated = lookups.filter(|it| it.visits != Visits::One);
    let with_repeated_lookup: FxHashSet<_> = repeated.map(context).collect();
    for operation in &mut cause.affected {
        if operation.is(OperationClass::Operator)
            && operation.may_remain
            && !with_repeated_lookup.contains(&context(operation))
        {
            operation.visits = Visits::One;
        }
    }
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

fn rank_affected(cause: &mut Cause, names: Names<'_>) {
    // A change in the program only helps the code of a package that gets its unknown values from there alone.
    let is_in_package = cause.is_in_package;
    let is_in_reach =
        |it: &SlowOperation| it.is_in_program() || !is_in_package && !it.has_other_causes();
    if (cause.affected.iter()).any(|it| is_in_reach(it) && it.adds_up()) {
        let left_out = cause.affected.extract_if(.., |it| !is_in_reach(it));
        let accesses = left_out.filter(SlowOperation::is_access_that_adds_up);
        cause.accesses_that_add_up.dependencies = accesses.count() as u64;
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
            (
                Reverse((it.frequency, it.is_in_program())),
                it.is_consequence,
            ),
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
fn pass_over_method_calls(cause: &mut Cause) {
    let (calls, rest) = (cause.affected).split_at(most_frequent(&cause.affected).len());
    let reads = most_frequent(rest);
    let adds_up = reads.first().is_some_and(SlowOperation::adds_up);
    if adds_up && only_call_methods(calls) && !only_call_methods(reads) {
        cause.affected.drain(..calls.len());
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
    let is_call_of_bind = |it: Position| {
        let offset = it.offset.wrapping_sub(1);
        names.is_written_at(b".bind", Position { offset, ..it })
    };
    match cause.topic {
        Topic::CodeFromStrings => Topic::CodeFromStrings,
        Topic::Cause(UnprovenCause::UnknownCallee)
        | Topic::Origin(BuiltinResult | ExposedObject | OutsideCaller)
            if !cause.is_in_package && cause.position.is_some_and(is_call_of_bind) =>
        {
            Topic::BoundFunction
        }
        _ if may_be_of_runtime && only_call_methods(most_frequent(&cause.affected)) => {
            Topic::Cause(UnprovenCause::UnknownCallee)
        }
        Topic::Origin(OutsideCaller) if uses_this && known.is_in_heir(cause.position, names) => {
            Topic::Inheritance
        }
        Topic::Origin(OtherBuiltin) if is_constructed && is_operator => {
            Topic::Cause(UnprovenCause::Untracked)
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

/// The package changes an object of the program, which can pass it a copy.
fn is_passed_to_package(cause: &Cause, names: Names<'_>) -> bool {
    use TypeOriginReason::{ChangedShape, ExposedObject};
    let (reason, worst) = (cause.origin.map(|origin| origin.reason), cause.worst());
    let sees_literals = |outline: &Outline, _| {
        (worst.reading(names)).is_some_and(|it| outline.sees_object_literals(it))
    };
    cause.is_in_package
        && worst.is_in_program()
        && matches!(reason, Some(ChangedShape | ExposedObject))
        && (class_origin(cause, names) == Some(ModuleOrigin::Program)
            || names.outline_says(sees_literals, worst.position()))
}

/// A warning promises that its fix leads somewhere.
fn fix_is_a_guess(cause: &Cause, names: Names<'_>) -> bool {
    use TypeOriginReason::{
        BuiltinResult, CallResult, CaughtException, ComputedName, ExposedObject, ManyShapes,
        OutsideCaller, PropertyRead,
    };
    let worst = cause.worst();
    let place = cause.origin.and_then(|it| place_of(&it, names));
    let is_access_by_key =
        worst.is(OperationClass::PropertyAccess) && member_name(worst, names).is_none();
    match cause.topic {
        Topic::Cause(UnprovenCause::UnknownObject) => true,
        // A Map has to look up the key too.
        Topic::Origin(ComputedName) if is_access_by_key => true,
        Topic::Origin(ManyShapes) => place.is_none(),
        Topic::Origin(ExposedObject) if cause.exposure == Exposure::Unknown => true,
        // An error can have a field of that name too.
        Topic::Origin(CaughtException) if worst.is_lookup() => true,
        // These can be consequences of the other causes.
        Topic::Origin(CallResult | OutsideCaller | PropertyRead) => worst.has_other_causes(),
        Topic::Origin(BuiltinResult) if cause.origin.iter().any(is_result_of_method) => {
            worst.has_other_causes()
        }
        _ => !worst.is_in_program() && worst.has_other_causes(),
    }
}

/// The program calls a variable, or a method with the name of one of its own functions.
fn may_call_own_function(cause: &Cause, names: Names<'_>) -> bool {
    let operations = most_frequent(&cause.affected).iter();
    let mut calls = operations.filter(|it| it.is_in_program() && it.is(OperationClass::Call));
    calls.any(|it| names.outline_says(Outline::may_call_own_function, it.position()))
}

/// A copy or a conversion takes time too, so it has to save the same work many times over.
fn advice_in_loop(cause: &Cause, names: Names<'_>) -> Advice {
    let worst = cause.worst();
    let is_from_outside = comes_from_outside(cause.topic);
    if cause.topic == Topic::Cause(UnprovenCause::Untracked)
        || is_from_outside && cause.cause == UnprovenCause::Untracked
    {
        return Advice::FixIfStillSlow;
    }
    if !is_from_outside
        || worst.is(OperationClass::Operator)
            && cause.topic != Topic::Origin(TypeOriginReason::OutsideCaller)
        || matches!(
            worst.share,
            Share::OneAmongOthers | Share::OnlyTheList { .. }
        )
    {
        return Advice::Fix;
    }
    let depth = worst.record.loop_depth;
    let pace = worst.reading(names).map(|it| it.paces.at_depth(depth));
    let reads_field_of_item_again = |it: &SlowOperation| {
        it.visits == Visits::Many
            && (it.reading(names)).is_some_and(|it| it.paces.steps_through_again)
            && member_name(it, names).is_some_and(|it| it != b"length")
    };
    let mut operations = most_frequent(&cause.affected).iter();
    match worst.visits {
        Visits::Many if worst.share != Share::All && pace == Some(Pace::EachPassAmongCalls) => {
            Advice::FixIfUnchanged
        }
        Visits::Many if operations.any(reads_field_of_item_again) => Advice::Fix,
        // The property can be a getter of the runtime.
        Visits::Many if cause.topic == Topic::Origin(TypeOriginReason::PropertyRead) => Advice::Fix,
        Visits::Many => Advice::FixIfStillSlow,
        _ => Advice::FixIfReadAgain,
    }
}

fn advice_for(cause: &Cause, names: Names<'_>) -> Advice {
    let (topic, worst) = (cause.topic, cause.worst());
    let is_about_callee = topic == Topic::Cause(UnprovenCause::UnknownCallee);
    let is_about_error = topic == Topic::Origin(TypeOriginReason::CaughtException);
    let reads_from_outside = comes_from_outside(topic) && worst.is(OperationClass::PropertyAccess);
    let is_about_runtime_class = topic == Topic::Origin(TypeOriginReason::ExposedObject)
        && class_origin(cause, names) == Some(ModuleOrigin::Runtime);
    let can_be_copied =
        worst.is_in_program() && comes_from_outside(topic) || is_passed_to_package(cause, names);
    match worst.frequency {
        // A cause that the compiler didn't record is a bug of its own, wherever the operation is.
        _ if topic == Topic::Cause(UnprovenCause::Unknown) => Advice::ReportBug,
        // The call may run once. The code that it creates runs as often as the program calls it.
        _ if topic == Topic::CodeFromStrings && cause.is_in_package => Advice::LeaveToPackage,
        _ if topic == Topic::CodeFromStrings => Advice::FixIfCalledOften,
        Frequency::Once => Advice::RunsOnce,
        Frequency::BesideWait => Advice::CostsLittle,
        _ if topic == Topic::BoundFunction => Advice::FixIfCalledOften,
        _ if worst.visits == Visits::One => Advice::ReadsOnce,
        Frequency::EachIteration if is_about_callee && may_call_own_function(cause, names) => {
            Advice::Optional
        }
        _ if is_about_callee => Advice::LeaveToRuntime,
        _ if is_about_runtime_class => Advice::LeaveToRuntime,
        _ if is_about_error && worst.may_remain => Advice::CostsLittle,
        Frequency::EachCall if is_optional(topic) => Advice::CostsLittle,
        _ if cause.is_in_package && !can_be_copied => Advice::LeaveToPackage,
        _ if is_optional(topic) => Advice::Optional,
        _ if worst.visits == Visits::ManyUnlessChanged => Advice::FixIfUnchanged,
        _ if worst.may_remain => Advice::FixIfReadAgain,
        Frequency::EachCall if reads_from_outside && worst.visits != Visits::Many => {
            Advice::FixIfReadAgain
        }
        Frequency::EachCall => Advice::FixIfCalledOften,
        _ if fix_is_a_guess(cause, names) => Advice::FixIfCalledOften,
        Frequency::EachIteration => advice_in_loop(cause, names),
    }
}

/// `group` isn't empty.
fn cause_of(
    group: &[&SlowRecord<'_>],
    known: &KnownPlaces<'_>,
    handovers: &Handovers<'_>,
    names: Names<'_>,
) -> Cause {
    let first = group[0];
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
            if is_in_loop {
                cause.freed_in_loops.add_for_origin(module_origin, 1);
            }
        }
        cause.layouts.extend(record.layout_id());
        (cause.uses).extend(slow.position().filter(|&position| Some(position) != place));
        cause.affected.push(SlowOperation {
            record: *record,
            frequency: match slow.is_beside_wait && frequency != Frequency::Once {
                true => Frequency::BesideWait,
                false => frequency,
            },
            is_in_loop,
            module_origin,
            scope: slow.scope,
            is_consequence: slow.is_consequence,
            finds_method: false,
            may_remain: false,
            visits: Visits::Unknown,
            share: Share::Unknown,
        });
    }
    cause.layouts.shared_sort_unstable();
    cause.layouts.dedup();
    cause.uses.shared_sort_unstable();
    cause.uses.dedup();

    cause.topic = topic_of(&cause, known, names);
    rank_affected(&mut cause, names);
    if comes_from_outside(cause.topic) {
        pass_over_method_calls(&mut cause);
    }
    cause.topic = topic_by_use(&cause, known, names);
    cause.advice = advice_for(&cause, names);
    for access in (cause.affected.iter()).filter(|it| it.is_access_that_adds_up()) {
        (cause.accesses_that_add_up).add_for_origin(access.module_origin, 1);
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

/// A call that the engine has no slow operation for, like a direct `eval`, still gets an entry.
fn calls_of_code_from_strings_without_record(
    records: &[AccessRecord],
    code_from_strings: &[UserDiagnosticRecord],
) -> Vec<AccessRecord> {
    if code_from_strings.is_empty() {
        return Vec::new();
    }
    let is_slow_call = |it: &&AccessRecord| {
        operation_class(it.kind) == Some(OperationClass::Call)
            && instructions_saved_by_types(it) > 0
    };
    let slow_calls = records.iter().filter(is_slow_call);
    let with_record: FxHashSet<Position> =
        slow_calls.filter_map(|it| position_of(it.location)).collect();
    let is_without = |it: &&UserDiagnosticRecord| {
        position_of(it.location).is_some_and(|place| !with_record.contains(&place))
    };
    let without = code_from_strings.iter().filter(is_without);
    without
        .map(|it| AccessRecord {
            location: it.location,
            kind: AccessKind::Call,
            level: KnowledgeLevel::Unknown,
            cause: UnprovenCause::UnknownCallee,
            layout: ABSENT_WORD,
            copies: 0,
            function: it.function,
            cost: AccessCost::ByName,
            loop_depth: 0,
            origin: ABSENT_WORD,
            has_other_origins: 0,
        })
        .collect()
}

/// In no particular order.
fn collect_causes(
    records: &[AccessRecord],
    origins: &[TypeOriginRecord],
    code_from_strings: &[UserDiagnosticRecord],
    names: Names<'_>,
    in_parallel: InParallel<'_>,
) -> Vec<Vec<Cause>> {
    let calls_without_record = calls_of_code_from_strings_without_record(records, code_from_strings);
    let mut known = KnownPlaces {
        calls_of_code_from_strings: (code_from_strings.iter())
            .filter_map(|it| position_of(it.location))
            .collect(),
        ..KnownPlaces::default()
    };
    let look_through = |records| {
        let (mut loops, mut slow_records) = (KnownLoops::default(), Vec::new());
        let calls = &known.calls_of_code_from_strings;
        for record in records {
            loops.add(record, names);
            slow_records.extend(SlowRecord::new(record, origins, calls, names));
        }
        (loops, slow_records)
    };
    let mut tasks: Vec<_> = records.chunks(RECORDS_IN_TASK).collect();
    tasks.extend(calls_without_record.chunks(RECORDS_IN_TASK));
    let mut slow_records = Vec::new();
    for (loops, found) in map_each(tasks, in_parallel, &look_through) {
        known.loops.extend(loops);
        for slow in &found {
            known.add(slow, names);
        }
        slow_records.push(found);
    }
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
    let is_code_from_string =
        |it: &&UserDiagnosticRecord| slow_code_of(it) == Some(SlowCode::CodeFromStrings);
    let diagnostics = input.engine.user_diagnostics().iter();
    let code_from_strings: Vec<UserDiagnosticRecord> =
        diagnostics.filter(is_code_from_string).copied().collect();
    let names = Names::new(input);
    let causes = collect_causes(records, origins, &code_from_strings, names, &in_parallel);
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

fn wording_of(cause: &Cause, names: Names<'_>) -> Wording {
    let general = topic_wording(cause.topic);
    if cause.topic == Topic::Origin(TypeOriginReason::ChangedShape)
        && names.outline_says(Outline::is_accessor_of_literal, cause.position)
    {
        return WORDING_OF_ACCESSOR_IN_LITERAL;
    }
    if cause.topic != Topic::Origin(TypeOriginReason::ExposedObject) {
        return general;
    }
    match cause.exposure {
        Exposure::Unknown | Exposure::Decorated => general,
        Exposure::PassedOn => Wording {
            fix: FIX_WHERE_OBJECTS_ARE_PASSED_ON,
            ..general
        },
        Exposure::SeenByEval => Wording {
            fix: FIX_WHERE_EVAL_SEES_OBJECTS,
            ..general
        },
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

fn package_of<'a>(cause: &Cause, names: Names<'a>) -> &'a [u8] {
    cause.position.map_or(&[][..], |Position { module, .. }| {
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

fn fix_of(cause: &Cause, names: Names<'_>) -> Vec<u8> {
    let fix = match fix_for_operand(cause.topic) {
        _ if map_of_unknown_list(cause).is_some() => FIX_FOR_MAP_OF_UNKNOWN_LIST.as_bytes(),
        Some(fix) if cause.worst().is(OperationClass::Operator) => fix.as_bytes(),
        _ => wording_of(cause, names).fix.as_bytes(),
    };
    let package = package_of(cause, names);
    let condition: &[u8] = match cause.advice {
        Advice::RunsOnce => return b"Nothing to fix. This runs once".to_vec(),
        Advice::CostsLittle if cause.worst().frequency == Frequency::BesideWait => {
            return b"Nothing to fix. It costs little next to the await or the I/O there".to_vec();
        }
        Advice::CostsLittle => return b"Nothing to fix. It costs little here".to_vec(),
        Advice::ReadsOnce => {
            return b"Nothing to fix. This uses each value once, and so would a copy".to_vec();
        }
        Advice::LeaveToRuntime if cause.topic != Topic::Cause(UnprovenCause::UnknownCallee) => {
            return b"Nothing to fix. The class belongs to Bun".to_vec();
        }
        Advice::LeaveToRuntime => b"Nothing to fix if the function belongs to Bun or Node.js. ",
        Advice::ReportBug => return fix.to_vec(),
        Advice::LeaveToPackage => {
            let author: &[u8] = b"Only the author of '";
            let fix = match cause.topic {
                Topic::CodeFromStrings => FIX_FOR_CODE_FROM_STRINGS_IN_PACKAGE.as_bytes(),
                _ => fix,
            };
            return [author, package, b"' can change this. ", fix].concat();
        }
        Advice::Fix => b"",
        Advice::FixIfReadAgain => b"Only worth it if you read each value more than once. ",
        Advice::FixIfUnchanged if cause.topic == Topic::Origin(TypeOriginReason::PropertyRead) => {
            b""
        }
        Advice::FixIfUnchanged => b"Only if it doesn't change while the loop runs. ",
        Advice::FixIfStillSlow if cause.worst().is(OperationClass::Operator) => {
            b"If these are 32-bit integers, it's fast already. A conversion takes time too, so measure it. "
        }
        Advice::FixIfStillSlow => b"This may be fast already, so measure it. ",
        Advice::FixIfCalledOften => b"Only worth it if this code runs a lot. ",
        Advice::Optional => b"Optional, and only worth it if this loop runs a lot. ",
    };
    if is_passed_to_package(cause, names) {
        let values: &[u8] =
            b"' only the values that it needs, like { id: user.id }, not the object";
        return [condition, b"Pass '", package, values].concat();
    }
    let mut text = [condition, fix].concat();
    if is_read_by_key(cause, names) {
        text.extend_from_slice(b". If the key is a name and not an index, a Map can be faster");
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

fn slowdown_of(operation: &SlowOperation, names: Names<'_>) -> Vec<u8> {
    let record = &operation.record;
    let subject = operation_subject(record.kind).as_bytes();
    let work = extra_work(record.kind, record.cost).as_bytes();
    let mut text = [subject, b" ", work].concat();
    match operation.frequency {
        Frequency::Once => text.extend_from_slice(b" once"),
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
    let repeated = cause.affected.iter().filter(|it| it.adds_up());
    let mut places: Vec<(Reverse<Frequency>, Position)> = repeated
        .filter_map(|it| Some((Reverse(it.frequency), it.position()?)))
        .collect();
    places.shared_sort_unstable();
    let shown = [cause.position, cause.worst().position()].into_iter();
    let mut seen = BTreeSet::new();
    seen.extend((shown.flatten()).map(|position| line_of(position, positions)));
    let mut named = Vec::new();
    for (_, position) in places {
        let is_new = seen.insert(line_of(position, positions));
        if is_new && positions.resolve(position).is_some() {
            named.push(position);
        }
    }
    named
}

fn similar_lines(cause: &Cause, positions: &mut Positions<'_>) -> Vec<Position> {
    let shown = cause.position.map(|it| line_of(it, positions));
    let mut seen = BTreeSet::new();
    seen.extend(shown);
    let places = cause.similar_places.iter().copied();
    places
        .filter(|&it| seen.insert(line_of(it, positions)))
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
    let place = cause.position.map(|it| positions.locator.shown(it));
    let mut entry = ReportEntry {
        level: level_of(cause),
        ..ReportEntry::at(ExplainSet::TEXT, message_of(cause, names), cause.position)
    };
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
    // What is slow is the code that the call creates, wherever the program uses it.
    match cause.topic {
        Topic::CodeFromStrings => {
            let slowdown = SLOWDOWN_OF_CODE_FROM_STRINGS.as_bytes().to_vec();
            entry.add_note(NoteLabel::Slow, slowdown, None);
        }
        _ => entry.add_note(NoteLabel::Slow, slowdown_of(worst, names), elsewhere),
    }
    let other_lines = other_slow_lines(cause, positions);
    if !other_lines.is_empty() {
        let text = list_lines(b"Slows down ", &other_lines, positions);
        entry.add_note(NoteLabel::Also, text, None);
    }

    let fix = fix_of(cause, names);
    let map = map_of_unknown_list(cause).filter(|&it| Some(positions.locator.shown(it)) != place);
    entry.add_note(NoteLabel::Fix, fix, map);
    let similar_lines = similar_lines(cause, positions);
    if !similar_lines.is_empty() {
        let text = list_lines(b"It may take the same fix at ", &similar_lines, positions);
        entry.add_note(NoteLabel::Note, text, None);
    }
    // Many shapes come from many places, and the fix is about all of them.
    if worst.has_other_causes() && cause.topic != Topic::Origin(TypeOriginReason::ManyShapes) {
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
    for (key, places) in [("uses", &cause.uses), ("similar", &cause.similar_places)] {
        let own = position.map(|it| positions.locator.shown(it));
        let mut seen = BTreeSet::new();
        seen.extend(own);
        let places = places.iter().map(|&it| positions.locator.shown(it));
        let places: Vec<_> = places.filter(|&it| seen.insert(it)).collect();
        let show = |&position| text_of_position(positions.resolve(position).as_ref());
        let shown: Vec<Vec<u8>> = places.iter().take(MAX_LISTED_USES).map(show).collect();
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
                let is_new_place = places.insert(position);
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
