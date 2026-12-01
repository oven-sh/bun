use core::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};

use bun_core::strings;
use bun_options_types::aot_options::ExplainSet;
use bun_sema::util::SharedSort;

use super::entry::EntryLevel;
use super::format::{write_count, write_counted, write_parts};
use super::json::JsonWriter;
use super::levels::{ProgramTotals, compute_totals};
use super::message::NoteLabel;
use super::model::OriginCounts;
use super::names::Names;
use super::outline::{ComputedUse, Load, LoopHead, Member, Outline, Scope};
use super::positions::{PathStyle, Positions, write_position_members, write_shown_position};
use super::source_texts::ModuleOrigin;
use super::summary::{write_access_counts, write_level_counts, write_speed_lines};
use super::wording::{
    DOCUMENTATION_URL, Topic, cause_code, comes_from_outside, entry_point_sentence, extra_work,
    fix_for_operand, is_optional, operation_subject, origin_code, says_more_than_cause, topic_code,
    topic_wording,
};
use super::{ReportEntry, ReportInput};
use crate::builtins::table::{self, BuiltinId, BuiltinKind, MemberLookup};
use crate::diagnostics::package_name_in;
use crate::engine::{AccessRecord, Position, TypeOriginRecord, builtin_of, position_of};
use crate::ir::generated::{
    AccessCost, AccessKind, KnowledgeLevel, TypeOriginReason, UnprovenCause,
};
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
    /// It finds a function to call, which no copy or conversion of the value has.
    pub finds_method: bool,
    /// The fix has to do it too, or has no effect on it.
    pub may_remain: bool,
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

    fn scope(&self, names: Names<'_>) -> Option<(ModuleId, Scope)> {
        let position = self.position()?;
        let scope = names.outline(position.module)?.scope_of(position.offset)?;
        Some((position.module, scope))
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
    } else if function.is_some_and(|function| names.is_module_body(function))
        || names.outline_says(Outline::runs_with_top_level, position_of(record.location))
    {
        Frequency::Once
    } else {
        Frequency::EachCall
    }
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
    origin: Option<&'r TypeOriginRecord>,
}

impl<'r> SlowRecord<'r> {
    fn new(
        record: &'r AccessRecord,
        origins: &'r [TypeOriginRecord],
        names: Names<'_>,
    ) -> Option<Self> {
        let module_origin = match position_of(record.location) {
            Some(position) => names.module_origin(position.module),
            None => ModuleOrigin::Program,
        };
        let origin = origins.get(record.origin as usize);
        let is_slow = instructions_saved_by_types(record) > 0;
        (is_slow && module_origin != ModuleOrigin::Runtime).then_some(SlowRecord {
            record,
            class: operation_class(record.kind)?,
            module_origin,
            origin: origin.filter(|origin| says_more_than_cause(origin.reason)),
        })
    }

    fn position(&self) -> Option<Position> {
        position_of(self.record.location)
    }

    fn place(&self, names: Names<'_>) -> Option<Position> {
        let place = self.origin.and_then(|origin| place_of(origin, names));
        place.or_else(|| self.position())
    }

    fn key<'a>(&self, names: Names<'a>) -> CauseKey<'a> {
        let placed = (self.origin).and_then(|origin| Some((origin, place_of(origin, names)?)));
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
}

impl<'a> KnownPlaces<'a> {
    fn add(&mut self, slow: &SlowRecord<'_>, names: Names<'a>) -> Option<()> {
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

fn topic_of(cause: &Cause, known: &KnownPlaces<'_>, names: Names<'_>) -> Topic {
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
    let stands_there = |text| place.is_some_and(|it| names.is_written_at(text, it));
    let is_written = || {
        place.and_then(|it| names.member_at(it)).map(|it| it.0) == Some(name)
            || stands_there(name) && loop_head_at(place, names).is_none()
    };
    match origin.reason {
        _ if names.outline_says(|outline, _| outline.is_data(), place) => Topic::DataFile,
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
        ExposedObject if !name.is_empty() && known.names_of_heirs.contains(name) => {
            Topic::Inheritance
        }
        ManyFunctions if is_among(&known.calls_of_builtin_methods) => {
            Topic::Cause(UnprovenCause::UnknownCallee)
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
    let is_called = |(name, is_called): (&[u8], bool)| {
        is_called && !(comes_from_outside(topic) && is_method_of_data(name))
    };
    let steps_iterator = |head| {
        head == LoopHead::Awaits || matches!(topic, Topic::Origin(BuiltinProperty | OtherBuiltin))
    };
    operation.is(OperationClass::Call)
        || operation.is_lookup()
            && (loop_head_at(position, names).is_some_and(steps_iterator)
                || (position.and_then(|it| names.member_at(it))).is_some_and(is_called))
}

/// A copy has to read a value from outside once, and a value that's new on each iteration is read once anyway.
fn mark_first_reads(cause: &mut Cause, names: Names<'_>) {
    let context = |it: &SlowOperation| (it.frequency, it.record.function_id(), it.scope(names));
    let lookups = || cause.affected.iter().filter(|it| it.is_lookup());
    let with_lookup: BTreeSet<_> = lookups().map(context).collect();
    let steps = lookups().filter(|it| loop_head_at(it.position(), names).is_some());
    let with_step: BTreeSet<_> = steps.map(context).collect();
    let chains = lookups().filter_map(|it| it.start_of_chain(names));
    let chains_with_lookup: BTreeSet<_> = chains.collect();
    let place = cause.position;
    for operation in &mut cause.affected {
        let is_made_there = operation.scope(names).is_some_and(|(module, scope)| {
            let place = place.filter(|place| place.module == module);
            names.outline_says(|outline, offset| outline.is_in_scope(offset, scope), place)
        });
        let chain = operation.start_of_chain(names);
        operation.may_remain = match operation.is(OperationClass::PropertyAccess) {
            true => {
                operation.is_lookup()
                    || is_made_there
                    || names.outline_says(Outline::is_copied, operation.position())
                    || with_step.contains(&context(operation))
                    || chain.is_some_and(|it| chains_with_lookup.contains(&it))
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
    stored: &BTreeSet<&[u8]>,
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
        |it: &SlowOperation| it.is_in_program || !is_in_package && !it.has_other_causes();
    let is_repeated = |it: &SlowOperation| it.frequency != Frequency::Once;
    if (cause.affected.iter()).any(|it| is_in_reach(it) && is_repeated(it)) {
        cause.affected.retain(is_in_reach);
    }
    let stores = (cause.affected.iter()).filter(|it| it.record.kind == AccessKind::Store);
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
    }
    // Among the program's own objects, a value needs a copy, whatever an operator does with it.
    let topic = cause.topic;
    let needs_copy = |it: &SlowOperation| {
        comes_from_outside(topic) && !it.may_remain && it.expects_own_object(names)
    };
    // The head of a for...of comes before its body, and a read in the body says more.
    cause.affected.shared_sort_unstable_by_key(|it| {
        (
            Reverse((it.frequency, it.is_in_program)),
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
    let is_repeated = (reads.first()).is_some_and(|it| it.frequency != Frequency::Once);
    if is_repeated && only_call_methods(calls) && !only_call_methods(reads) {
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
    let reason = cause.origin.map(|origin| origin.reason);
    cause.is_in_package
        && cause.worst().is_in_program
        && matches!(reason, Some(ChangedShape | ExposedObject))
        && class_origin(cause, names) == Some(ModuleOrigin::Program)
}

/// A warning promises that its fix leads somewhere.
fn fix_is_a_guess(cause: &Cause, names: Names<'_>) -> bool {
    use TypeOriginReason::{
        CallResult, CaughtException, ExposedObject, ManyShapes, OutsideCaller, PropertyRead,
    };
    let worst = cause.worst();
    let place = cause.origin.and_then(|it| place_of(&it, names));
    match cause.topic {
        Topic::Cause(UnprovenCause::UnknownObject) => true,
        Topic::Origin(ManyShapes) => place.is_none(),
        // The line that gives the objects away isn't known.
        Topic::Origin(ExposedObject)
            if place.is_none() || names.outline_says(Outline::passes_nothing, place) =>
        {
            true
        }
        // An error can have a field of that name too.
        Topic::Origin(CaughtException) if worst.is_lookup() => true,
        // These can be consequences of the other causes.
        Topic::Origin(CallResult | OutsideCaller | PropertyRead) => worst.has_other_causes(),
        _ => !worst.is_in_program && worst.has_other_causes(),
    }
}

fn advice_for(cause: &Cause, names: Names<'_>) -> Advice {
    let (topic, worst) = (cause.topic, cause.worst());
    let is_about_error = topic == Topic::Origin(TypeOriginReason::CaughtException);
    let reads_from_outside = comes_from_outside(topic) && worst.is(OperationClass::PropertyAccess);
    let is_about_runtime_class = topic == Topic::Origin(TypeOriginReason::ExposedObject)
        && class_origin(cause, names) == Some(ModuleOrigin::Runtime);
    let can_be_copied =
        worst.is_in_program && comes_from_outside(topic) || is_passed_to_package(cause, names);
    match worst.frequency {
        // A cause that the compiler didn't record is a bug of its own, wherever the operation is.
        _ if topic == Topic::Cause(UnprovenCause::Unknown) => Advice::ReportBug,
        Frequency::Once => Advice::RunsOnce,
        _ if topic == Topic::Cause(UnprovenCause::UnknownCallee) => Advice::LeaveToRuntime,
        _ if is_about_runtime_class => Advice::LeaveToRuntime,
        _ if is_about_error && worst.may_remain => Advice::CostsLittle,
        Frequency::EachCall if is_optional(topic) => Advice::CostsLittle,
        _ if cause.is_in_package && !can_be_copied => Advice::LeaveToPackage,
        _ if is_optional(topic) => Advice::Optional,
        _ if worst.may_remain => Advice::FixIfReadAgain,
        Frequency::EachCall if reads_from_outside => Advice::FixIfReadAgain,
        Frequency::EachCall => Advice::FixIfCalledOften,
        _ if fix_is_a_guess(cause, names) => Advice::FixIfCalledOften,
        Frequency::EachIteration => Advice::Fix,
    }
}

/// `group` isn't empty.
fn cause_of(group: &[SlowRecord<'_>], known: &KnownPlaces<'_>, names: Names<'_>) -> Cause {
    let first = group[0];
    let place = first.place(names);
    let is_package = |module| names.module_origin(module) == ModuleOrigin::Dependency;
    let mut cause = Cause {
        cause: first.record.cause,
        topic: Topic::Cause(first.record.cause),
        advice: Advice::RunsOnce,
        position: place,
        is_in_package: place.is_some_and(|place| is_package(place.module)),
        origin: first.origin.copied(),
        uses: Vec::new(),
        affected: Vec::with_capacity(group.len()),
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
        if record.loop_depth > 0 {
            cause.in_loops.add_for_origin(module_origin, 1);
            cause.cost_in_loops.add_for_origin(module_origin, saved);
        }
        if slow.origin.is_some() && record.has_other_origins != 0 {
            cause.shared += 1;
        } else {
            cause.freed.add_for_origin(module_origin, 1);
            if record.loop_depth > 0 {
                cause.freed_in_loops.add_for_origin(module_origin, 1);
            }
        }
        cause.layouts.extend(record.layout_id());
        (cause.uses).extend(slow.position().filter(|&position| Some(position) != place));
        cause.affected.push(SlowOperation {
            record: *record,
            frequency: frequency_of(record, names),
            is_in_program: module_origin == ModuleOrigin::Program,
            finds_method: false,
            may_remain: false,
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
    cause
}

pub(super) fn collect_causes(
    records: &[AccessRecord],
    origins: &[TypeOriginRecord],
    names: Names<'_>,
) -> Vec<Cause> {
    let mut known = KnownPlaces::default();
    let mut groups: BTreeMap<_, Vec<_>> = BTreeMap::new();
    for record in records {
        if let Some(slow) = SlowRecord::new(record, origins, names) {
            known.add(&slow, names);
            groups.entry(slow.key(names)).or_default().push(slow);
        }
    }

    // A conversion only helps its own operator. The groups with a place come first.
    let mut causes = Vec::with_capacity(groups.len());
    while let Some((_, mut group)) = groups.pop_first() {
        let cause = cause_of(&group, &known, names);
        if cause.origin.is_none() || cause.topic != Topic::Cause(UnprovenCause::Untracked) {
            causes.push(cause);
            continue;
        }
        for operator in group.extract_if(.., |it| it.class == OperationClass::Operator) {
            let alone = SlowRecord {
                origin: None,
                ..operator
            };
            groups.entry(alone.key(names)).or_default().push(alone);
        }
        if !group.is_empty() {
            causes.push(cause_of(&group, &known, names));
        }
    }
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
    topic_wording(cause.topic).message(&name.unwrap_or_default())
}

fn package_of<'a>(cause: &Cause, names: Names<'a>) -> &'a [u8] {
    let path = (cause.position).map_or(&[][..], |position| names.module_path(position.module));
    let in_cache = || strings::split(path, b"/").find(|part| strings::contains(part, b"@@@"));
    let name = package_name_in(path).or_else(in_cache);
    name.unwrap_or_else(|| bun_paths::basename(path))
}

fn is_read_by_key(cause: &Cause, names: Names<'_>) -> bool {
    let member = cause.position.and_then(|it| names.member_at(it));
    (cause.origin).is_some_and(|origin| origin.reason == TypeOriginReason::PropertyRead)
        && comes_from_outside(cause.topic)
        && member.is_some_and(|(name, _)| name.is_empty())
}

fn fix_of(cause: &Cause, names: Names<'_>) -> Vec<u8> {
    let fix = match fix_for_operand(cause.topic) {
        Some(fix) if cause.worst().is(OperationClass::Operator) => fix.as_bytes(),
        _ => topic_wording(cause.topic).fix.as_bytes(),
    };
    let package = package_of(cause, names);
    let condition: &[u8] = match cause.advice {
        Advice::RunsOnce => return b"Nothing to fix. This runs once".to_vec(),
        Advice::CostsLittle => return b"Nothing to fix. It costs little here".to_vec(),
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
    if is_passed_to_package(cause, names) {
        let values: &[u8] =
            b"' only the values that it needs, like { id: user.id }, not the object";
        return [condition, b"Pass '", package, values].concat();
    }
    let mut text = [condition, fix].concat();
    if is_read_by_key(cause, names) {
        text.extend_from_slice(b". If the key is a name and not an index, use a Map");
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
    hidden_warnings: u64,
    hidden_notes: u64,
    hidden_by_package: BTreeMap<&'a [u8], u64>,
    without_fix: u64,
}

/// One change to a line tends to fix everything on it. Only a bug, or a warning about something else, adds to its entry.
fn list_causes<'c, 'a>(
    causes: &'c [Cause],
    names: Names<'a>,
    positions: &mut Positions<'_>,
) -> Listing<'c, 'a> {
    let mut listing = Listing::default();
    let (mut lines, mut topics, mut places) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
    let mut shown_in_packages = 0;
    for cause in causes {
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
            Advice::LeaveToRuntime | Advice::CostsLittle | Advice::RunsOnce => {
                listing.without_fix += 1;
            }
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
