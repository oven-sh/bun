use super::imports::has_source;
use super::mention_use::MentionUse;
use super::mentions::mentioned_id;
use super::module_cache::is_function_that_loader_calls;
use super::resolver::{AliasSource, ExprState, HolderKind, ResolvedValue, Resolver};
use super::unnamed_uses::MOST_VARIABLES_FOLLOWED;
use super::{SourceDialect, SpyCall, passes_every_assertion};
use crate::builtins::table::{
    self, BuiltinFlags, BuiltinId, BuiltinKind, BuiltinName, MemberLookup, Mutability, Platforms,
    RuntimeModule, Scope,
};
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    AssignmentTarget, Binding, BindingInitializer, BindingStability, Decl, Parent, PatParent,
    StoreKind, SymbolId,
};
use bun_sema::fold::{Constant, Decision, FoldedValue};
use bun_sema::hir::{
    BinOp, CallId, ClassId, ExprId, ExprKind, Flags, FnBody, FnId, MemberKey, MemberKind, NodeData,
    PatId, PatKind, PropKey, PropKind, StmtKind, UnOp,
};
use bun_sema::import_sites::{ImportSiteKind, find_values_passed_for};
use bun_sema::util::{FxHashMap, FxHashSet, SharedSort};
use smallvec::{SmallVec, smallvec};
use std::sync::OnceLock;

#[derive(Copy, Clone, PartialEq, Eq)]
enum Writer {
    Spy,
    MemberOfOperand,
    MemberOfReceiverOperand,
    MemberOfReceiver,
    KeysOfOperands,
    Global,
    Matchers,
    Timers,
    SystemTime,
    LoadedModules,
    MockedModules,
    TestRunner,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum WriteRuns {
    Always,
    WhereNothingIsThere,
}

#[derive(Copy, Clone)]
enum WrittenKey {
    Text(Atom),
    Symbol(BuiltinName),
}

type WrittenKeys = SmallVec<[WrittenKey; 2]>;

#[derive(Copy, Clone)]
enum PlaceOfKeys {
    Key(ExprId),
    /// An object that is written out, whose own keys are asked for.
    Object(ExprId),
}

#[derive(Copy, Clone)]
enum FunctionOrClass {
    Function(FnId),
    Class(ClassId),
}

#[derive(Default)]
struct WalkOverKeys {
    pending: SmallVec<[PlaceOfKeys; 4]>,
    asked: FxHashSet<ExprId>,
    objects_seen: FxHashSet<ExprId>,
    keys: WrittenKeys,
}

struct NamesOfWriters {
    spy_on: BuiltinName,
    extend: Option<BuiltinName>,
    set_system_time: Option<BuiltinName>,
    isolate_modules: [Option<BuiltinName>; 2],
    mock_module: [Option<BuiltinName>; 3],
    /// Nobody gets what the functions that these are given return.
    hooks: [Option<BuiltinName>; 7],
}

fn names_of_writers() -> &'static NamesOfWriters {
    static NAMES: OnceLock<NamesOfWriters> = OnceLock::new();
    NAMES.get_or_init(|| NamesOfWriters {
        spy_on: table::entry(BuiltinId::BunTestSpyOn).name,
        extend: table::find_name(b"extend"),
        set_system_time: table::find_name(b"setSystemTime"),
        isolate_modules: [
            table::find_name(b"isolateModules"),
            table::find_name(b"isolateModulesAsync"),
        ],
        mock_module: [
            table::find_name(b"module"),
            table::find_name(b"mock"),
            table::find_name(b"doMock"),
        ],
        hooks: [
            table::find_name(b"beforeAll"),
            table::find_name(b"beforeEach"),
            table::find_name(b"afterAll"),
            table::find_name(b"afterEach"),
            table::find_name(b"onTestFinished"),
            table::find_name(b"test"),
            table::find_name(b"it"),
        ],
    })
}

pub(super) fn holder_of(id: BuiltinId) -> BuiltinId {
    match table::has_flag(id, BuiltinFlags::IS_GLOBAL_OBJECT) {
        true => BuiltinId::GlobalThis,
        false => table::canonical_id(id),
    }
}

fn is_of_test_runner(id: BuiltinId) -> bool {
    matches!(
        table::entry(table::root_of(id)).module,
        Some(RuntimeModule::BunTest | RuntimeModule::BunTestVitest)
    )
}

fn is_test_hook(id: BuiltinId) -> bool {
    is_of_test_runner(id)
        && names_of_writers()
            .hooks
            .contains(&Some(table::entry(id).name))
}

fn mocks_modules(object: BuiltinId) -> bool {
    let mut members = table::members(object).iter();
    object == table::canonical_id(BuiltinId::BunTestMock)
        || members.any(|&member| table::resets_modules(member))
}

pub(super) fn writes_on_first_operand(function: BuiltinId) -> bool {
    matches!(
        find_writer(function),
        Some(
            Writer::Spy
                | Writer::MemberOfOperand
                | Writer::MemberOfReceiverOperand
                | Writer::KeysOfOperands
        )
    )
}

fn find_writer(function: BuiltinId) -> Option<Writer> {
    let writer = match function {
        BuiltinId::BunTestSpyOn
        | BuiltinId::BunTestJestSpyOn
        | BuiltinId::BunTestViSpyOn
        | BuiltinId::BunTestVitestSpyOn
        | BuiltinId::BunTestVitestViSpyOn => Writer::Spy,
        BuiltinId::AtomicsCompareExchange
        | BuiltinId::AtomicsExchange
        | BuiltinId::AtomicsStore
        | BuiltinId::ObjectDefineProperty
        | BuiltinId::ReflectDefineProperty
        | BuiltinId::ReflectDeleteProperty
        | BuiltinId::ObjectGetOwnPropertyDescriptor
        | BuiltinId::ReflectGetOwnPropertyDescriptor => Writer::MemberOfOperand,
        BuiltinId::ReflectSet => Writer::MemberOfReceiverOperand,
        BuiltinId::ObjectPrototype__defineGetter__
        | BuiltinId::ObjectPrototype__defineSetter__
        | BuiltinId::ObjectPrototype__lookupSetter__ => Writer::MemberOfReceiver,
        BuiltinId::ObjectAssign | BuiltinId::ObjectDefineProperties => Writer::KeysOfOperands,
        BuiltinId::BunJest => Writer::TestRunner,
        _ if table::fakes_timers(function) => Writer::Timers,
        _ if table::stubs_global(function) => Writer::Global,
        _ if table::resets_modules(function) => Writer::LoadedModules,
        _ => {
            let (entry, names) = (table::entry(function), names_of_writers());
            let name = Some(entry.name);
            let holder = entry.holder.map(table::canonical_id);
            if holder == Some(BuiltinId::Expect) && name == names.extend {
                Writer::Matchers
            } else if !is_of_test_runner(function) {
                return None;
            } else if entry.name == names.spy_on {
                Writer::Spy
            } else if name == names.set_system_time {
                Writer::SystemTime
            } else if names.isolate_modules.contains(&name) {
                Writer::LoadedModules
            } else if names.mock_module.contains(&name) && holder.is_some_and(mocks_modules) {
                Writer::MockedModules
            } else {
                return None;
            }
        }
    };
    Some(writer)
}

fn leaves_operands_as_they_are(function: BuiltinId) -> bool {
    matches!(
        function,
        BuiltinId::ObjectCreate
            | BuiltinId::ObjectSetPrototypeOf
            | BuiltinId::ReflectSetPrototypeOf
            | BuiltinId::ObjectGetPrototypeOf
            | BuiltinId::ReflectGetPrototypeOf
    )
}

fn answers_first_operand(function: BuiltinId) -> bool {
    matches!(
        function,
        BuiltinId::ObjectDefineProperty
            | BuiltinId::ObjectDefineProperties
            | BuiltinId::ObjectAssign
            | BuiltinId::ObjectSetPrototypeOf
    )
}

fn hands_first_operand_on(function: BuiltinId) -> bool {
    matches!(
        function,
        BuiltinId::ObjectFreeze | BuiltinId::ObjectSeal | BuiltinId::ObjectPreventExtensions
    )
}

fn may_be_replaced(member: BuiltinId) -> bool {
    let entry = table::entry(member);
    entry.mutability != Mutability::ChangesOnItsOwn && entry.scope == Scope::Realm
}

fn comes_with_holder(holder: BuiltinId, member: BuiltinId) -> bool {
    let is_cheap = table::entry(member).mutability == Mutability::ConstantUnlessWritten;
    may_be_replaced(member) && (is_cheap || holder != BuiltinId::GlobalThis)
}

fn opens_where_handed_on(object: BuiltinId) -> bool {
    let is_function = matches!(
        table::entry(object).kind,
        BuiltinKind::Function | BuiltinKind::Method
    );
    table::members(object).iter().any(|&member| {
        let is_plain_data = table::entry(member).kind == BuiltinKind::DataProperty
            && table::members(member).is_empty();
        comes_with_holder(object, member) && !(is_function && is_plain_data)
    })
}

fn leads_to_function_that_loader_calls(object: BuiltinId) -> bool {
    static LEADING: OnceLock<Vec<bool>> = OnceLock::new();
    let leading = LEADING.get_or_init(|| {
        let places = || (0..BuiltinId::COUNT).filter_map(BuiltinId::from_wire);
        let mut leading = vec![false; BuiltinId::COUNT as usize];
        let mut pending: Vec<BuiltinId> = places()
            .filter(|&place| is_function_that_loader_calls(place))
            .map(table::canonical_id)
            .collect();
        while let Some(reached) = pending.pop() {
            if std::mem::replace(&mut leading[reached.to_wire() as usize], true) {
                continue;
            }
            let held_at = places().filter(|&place| table::canonical_id(place) == reached);
            let holders = held_at.filter_map(|place| table::entry(place).holder);
            pending.extend(holders.map(table::canonical_id));
        }
        leading
    });
    leading[table::canonical_id(object).to_wire() as usize]
}

fn takes_no_names(holder: BuiltinId) -> bool {
    table::has_flag(holder, BuiltinFlags::IS_LOCKED_OBJECT)
        || table::has_flag(holder, BuiltinFlags::IS_CLOSED_TO_OTHER_NAMES)
}

pub(super) fn follows_unlisted_names_of(object: BuiltinId) -> bool {
    is_of_test_runner(object)
        || table::HOLDERS_OF_MATCHERS.contains(&object)
        || takes_no_names(object)
}

fn takes_names_that_a_file_spells(holder: BuiltinId) -> bool {
    holder != BuiltinId::ObjectPrototype && takes_no_names(holder)
}

fn is_there_and_not_falsy(member: BuiltinId) -> bool {
    let entry = table::entry(member);
    let is_object = match entry.kind {
        BuiltinKind::Namespace
        | BuiltinKind::Constructor
        | BuiltinKind::Function
        | BuiltinKind::Prototype
        | BuiltinKind::Method => true,
        BuiltinKind::Accessor
        | BuiltinKind::DataProperty
        | BuiltinKind::Constant
        | BuiltinKind::NativeBinding => table::well_known_symbol(member).is_some(),
    };
    is_object && entry.mutability == Mutability::AlwaysLocked && entry.platforms == Platforms::all()
}

#[derive(Default)]
struct WritesFound {
    members: Vec<BuiltinId>,
    opened: Vec<BuiltinId>,
    names: Vec<(BuiltinId, Atom)>,
    spy_calls: Vec<SpyCall>,
    hands_spy_on: bool,
    hands_mock_on: bool,
    resets_modules: bool,
    stores_loader_functions: bool,
    replaces_promise: bool,
    followed: Vec<ExprId>,
    runner_objects_out_of_sight: Vec<BuiltinId>,
}

impl WritesFound {
    fn replace(&mut self, member: BuiltinId) {
        self.members.push(member);
        let object = table::canonical_id(member);
        if object != member {
            self.members.push(object);
        }
    }

    fn open(&mut self, holder: BuiltinId) {
        self.stores_loader_functions |= table::members(holder)
            .iter()
            .any(|&member| is_function_that_loader_calls(member));
        let mut members = table::members(holder).iter();
        if members.any(|&member| comes_with_holder(holder, member)) {
            self.opened.push(holder);
        }
    }

    fn replace_timers(&mut self) {
        const TIMERS: [&[u8]; 8] = [
            b"setTimeout",
            b"clearTimeout",
            b"setInterval",
            b"clearInterval",
            b"setImmediate",
            b"clearImmediate",
            b"queueMicrotask",
            b"performance",
        ];
        let member_of = |holder: BuiltinId, name: &[u8]| {
            let member = table::own_member(holder, table::find_name(name)?);
            member.filter(|&member| may_be_replaced(member))
        };
        let timers = TIMERS.into_iter();
        let timers = timers.filter_map(|name| member_of(BuiltinId::GlobalThis, name));
        for member in timers.chain(member_of(BuiltinId::Process, b"nextTick")) {
            self.replace(member);
        }
    }

    fn note_writer_out_of_sight(&mut self, writer: Writer) {
        match writer {
            Writer::Spy => self.hands_spy_on = true,
            Writer::LoadedModules => self.resets_modules = true,
            Writer::MockedModules => self.hands_mock_on = true,
            Writer::Timers => self.replace_timers(),
            Writer::SystemTime => {
                self.replace(BuiltinId::Date);
                self.replace(BuiltinId::DateNow);
            }
            Writer::Global => self.open(BuiltinId::GlobalThis),
            Writer::Matchers => {
                for holder in table::HOLDERS_OF_MATCHERS {
                    self.open(holder);
                }
            }
            Writer::TestRunner => {
                self.note_runner_out_of_sight(table::namespace_of(RuntimeModule::BunTest));
            }
            Writer::MemberOfOperand
            | Writer::MemberOfReceiverOperand
            | Writer::MemberOfReceiver
            | Writer::KeysOfOperands => {}
        }
    }

    fn note_runner_out_of_sight(&mut self, object: BuiltinId) {
        let mut pending: SmallVec<[BuiltinId; 16]> = smallvec![object];
        while let Some(reached) = pending.pop() {
            let reached = table::canonical_id(reached);
            let holds_matchers = table::HOLDERS_OF_MATCHERS.contains(&reached);
            if !(holds_matchers || is_of_test_runner(reached))
                || self.runner_objects_out_of_sight.contains(&reached)
            {
                continue;
            }
            self.runner_objects_out_of_sight.push(reached);
            self.hands_mock_on |= mocks_modules(reached);
            if holds_matchers {
                self.note_writer_out_of_sight(Writer::Matchers);
                continue;
            }
            if let Some(writer) = find_writer(reached) {
                self.note_writer_out_of_sight(writer);
            }
            pending.extend_from_slice(table::members(reached));
        }
    }

    fn note_object_out_of_sight(&mut self, object: BuiltinId) {
        if is_of_test_runner(object) || table::HOLDERS_OF_MATCHERS.contains(&object) {
            self.note_runner_out_of_sight(object);
        } else if let Some(writer) = find_writer(object) {
            self.note_writer_out_of_sight(writer);
        }
        self.stores_loader_functions |= leads_to_function_that_loader_calls(object);
        if opens_where_handed_on(object) {
            self.opened.push(object);
        }
    }
}

pub(super) fn find_what_opens_where_handed_on(
    objects: &[BuiltinId],
) -> (Vec<BuiltinId>, Vec<BuiltinId>, bool) {
    let mut found = WritesFound::default();
    for &object in objects {
        found.note_object_out_of_sight(holder_of(object));
    }
    (found.members, found.opened, found.stores_loader_functions)
}

impl Resolver<'_, '_> {
    /// Whether code of the program gets the object as `this` when it calls the member that the call replaces.
    pub(super) fn exposes_first_operand(
        &self,
        call: CallId,
        operand: ExprId,
        function: BuiltinId,
    ) -> bool {
        let hir = self.input.hir;
        let mut operands = hir.ids(hir[call].args).skip(1);
        match find_writer(function) {
            Some(Writer::Spy) => {
                let operand = self.outermost_assertion_of(operand);
                let stays = match self.input.bound.parent_of_expr(operand) {
                    Parent::Expr(spy) => self.spy_stays_in_sight(spy, &mut SmallVec::new()),
                    _ => false,
                };
                !stays
                    || *(self.exposes_spy_receivers).get_or_init(|| self.spies_expose_receivers())
            }
            Some(Writer::MemberOfOperand) => operands.nth(1).is_some_and(|descriptor| {
                self.describes_function_reading_this(descriptor) || self.has_spread(descriptor)
            }),
            Some(Writer::MemberOfReceiverOperand) => operands
                .nth(1)
                .is_some_and(|value| self.is_function_reading_this(value)),
            Some(Writer::KeysOfOperands) => operands.any(|operand| {
                self.has_spread(operand)
                    || self.any_written_property(operand, |_, value| match function {
                        BuiltinId::ObjectDefineProperties => {
                            self.describes_function_reading_this(value) || self.has_spread(value)
                        }
                        _ => self.is_function_reading_this(value),
                    })
            }),
            _ => false,
        }
    }

    pub(super) fn note_imported_replacements(&mut self, object: ExprId, id: BuiltinId) {
        if !self.input.runs_tests {
            return;
        }
        let hir = self.input.hir;
        let operand = self.outermost_assertion_of(object);
        let Parent::Expr(user) = self.input.bound.parent_of_expr(operand) else {
            return;
        };
        let ExprKind::Call(call) = hir[user].kind else {
            return;
        };
        let mut operands = hir.ids(hir[call].args);
        if operands.next() != Some(operand) {
            return;
        }
        let callee = hir.skip_type_assertions(hir[call].callee);
        let Some(function) = mentioned_id(self.state(callee)).map(table::canonical_id) else {
            return;
        };
        let mut found: Vec<ExprId> = Vec::new();
        match find_writer(function) {
            Some(Writer::Spy) => found.extend_from_slice(
                self.imported_spy_implementations
                    .get_or_init(|| self.find_imported_spy_implementations()),
            ),
            Some(Writer::MemberOfOperand) => {
                if let Some(descriptor) = operands.nth(1) {
                    self.collect_imported_from_descriptor(descriptor, &mut found);
                }
            }
            Some(Writer::MemberOfReceiverOperand) => {
                if let Some(value) = operands.nth(1) {
                    self.collect_imported_functions(value, &mut found);
                }
            }
            Some(Writer::KeysOfOperands) => {
                for operand in operands {
                    for (_, value) in self.written_properties(operand) {
                        match function {
                            BuiltinId::ObjectDefineProperties => {
                                self.collect_imported_from_descriptor(value, &mut found);
                            }
                            _ => self.collect_imported_functions(value, &mut found),
                        }
                    }
                }
            }
            _ => return,
        }
        let found = found.into_iter().map(|value| (id, value));
        self.output.imported_replacements.extend(found);
    }

    fn written_properties(&self, object: ExprId) -> Vec<(PropKey, ExprId)> {
        let hir = self.input.hir;
        match hir[hir.skip_type_assertions(object)].kind {
            ExprKind::Object(properties) => properties
                .iter()
                .map(|property| &hir[property])
                .filter(|property| property.kind != PropKind::Spread)
                .map(|property| (property.key, property.value))
                .collect(),
            _ => Vec::new(),
        }
    }

    fn collect_imported_from_descriptor(&self, descriptor: ExprId, found: &mut Vec<ExprId>) {
        for (key, value) in self.written_properties(descriptor) {
            if matches!(key, PropKey::Name(known::value | known::get | known::set)) {
                self.collect_imported_functions(value, found);
            }
        }
    }

    fn find_imported_spy_implementations(&self) -> Vec<ExprId> {
        let hir = self.input.hir;
        let mut found = Vec::new();
        for member in self.evaluated_exprs() {
            let Some((
                object,
                MemberKey::Name(
                    known::mockImplementation
                    | known::mockImplementationOnce
                    | known::withImplementation,
                ),
            )) = hir.member_key(member)
            else {
                continue;
            };
            let callee = self.outermost_assertion_of(member);
            let Parent::Expr(user) = self.input.bound.parent_of_expr(callee) else {
                continue;
            };
            let ExprKind::Call(call) = hir[user].kind else {
                continue;
            };
            if hir[call].callee == callee
                && let Some(first) = hir.ids(hir[call].args).next()
                && !self.is_mock_of_another_object(object)
            {
                self.collect_imported_functions(first, &mut found);
            }
        }
        found
    }

    /// Adds the imported names that the value is, or that a call which makes the value is given.
    fn collect_imported_functions(&self, value: ExprId, found: &mut Vec<ExprId>) {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let is_imported = |name: ExprId| {
            let Binding::Symbol(name) = bound.binding(name) else {
                return false;
            };
            matches!(
                *bound.symbol(name).decls,
                [Decl::ImportSpec(_) | Decl::ImportDefault(_) | Decl::ImportNamespace(_)]
            )
        };
        let mut value = hir.skip_type_assertions(value);
        for _ in 0..=MOST_VARIABLES_FOLLOWED {
            if let Some((object, MemberKey::Name(_))) = hir.member_key(value) {
                let object = hir.skip_type_assertions(object);
                if matches!(hir[object].kind, ExprKind::Ident(_)) && is_imported(object) {
                    found.push(value);
                }
                return;
            }
            match hir[value].kind {
                ExprKind::Ident(_) if is_imported(value) => return found.push(value),
                ExprKind::Ident(_) => {}
                ExprKind::Call(call) => {
                    for operand in hir.ids(hir[call].args) {
                        let operand = hir.skip_type_assertions(operand);
                        if matches!(hir[operand].kind, ExprKind::Ident(_)) && is_imported(operand) {
                            found.push(operand);
                        }
                    }
                    return;
                }
                _ => return,
            }
            let Binding::Symbol(name) = bound.binding(value) else {
                return;
            };
            let [Decl::Var(pattern)] = *bound.symbol(name).decls else {
                return;
            };
            match bound.pat_parent[pattern.idx()] {
                PatParent::Var(declaration) if hir[declaration].init.is_some() => {
                    value = hir.skip_type_assertions(hir[declaration].init);
                }
                _ => return,
            }
        }
    }

    fn any_written_property(
        &self,
        object: ExprId,
        is_found: impl Fn(PropKey, ExprId) -> bool,
    ) -> bool {
        let hir = self.input.hir;
        let ExprKind::Object(properties) = hir[hir.skip_type_assertions(object)].kind else {
            return false;
        };
        properties.iter().any(|property| {
            let property = &hir[property];
            property.kind != PropKind::Spread && is_found(property.key, property.value)
        })
    }

    fn has_spread(&self, object: ExprId) -> bool {
        let hir = self.input.hir;
        match hir[hir.skip_type_assertions(object)].kind {
            ExprKind::Object(properties) => {
                let mut kinds = properties.iter().map(|property| hir[property].kind);
                kinds.any(|kind| kind == PropKind::Spread)
            }
            _ => false,
        }
    }

    fn describes_function_reading_this(&self, descriptor: ExprId) -> bool {
        self.any_written_property(descriptor, |key, value| {
            matches!(key, PropKey::Name(known::value | known::get | known::set))
                && self.is_function_reading_this(value)
        })
    }

    /// Whether every use of the spy that `spy` gives is one that hands nobody the receivers of its calls.
    fn spy_stays_in_sight(&self, spy: ExprId, followed: &mut SmallVec<[SymbolId; 4]>) -> bool {
        let hir = self.input.hir;
        let value = self.outermost_assertion_of(spy);
        match self.input.bound.parent_of_expr(value) {
            Parent::Stmt(statement) => matches!(
                hir[statement].kind,
                StmtKind::Expr(_)
                    | StmtKind::If { .. }
                    | StmtKind::While { .. }
                    | StmtKind::DoWhile { .. }
                    | StmtKind::For { .. }
            ),
            Parent::VarInit(declaration) => self.pattern_keeps_spy(hir[declaration].pat, followed),
            Parent::FnBody(function) => self.is_handed_to_hook(function),
            Parent::Expr(user) => match hir[user].kind {
                ExprKind::Unary { .. } => true,
                ExprKind::Binary { op, .. } => !matches!(
                    op,
                    BinOp::And
                        | BinOp::Or
                        | BinOp::Nullish
                        | BinOp::Comma
                        | BinOp::In
                        | BinOp::Instanceof
                ),
                ExprKind::Await(_) => self.spy_stays_in_sight(user, followed),
                ExprKind::Assign { target, .. } if target == value => true,
                ExprKind::Assign {
                    op: None, target, ..
                } => {
                    let statement = self
                        .input
                        .bound
                        .parent_of_expr(self.outermost_assertion_of(user));
                    matches!(statement, Parent::Stmt(it) if matches!(hir[it].kind, StmtKind::Expr(_)))
                        && self.target_keeps_spy(target, followed)
                }
                ExprKind::Call(call) if hir[call].callee == value => true,
                ExprKind::Call(call) => {
                    let callee = hir.skip_type_assertions(hir[call].callee);
                    match mentioned_id(self.state(callee)).map(table::canonical_id) {
                        Some(BuiltinId::Expect) => true,
                        Some(function) if is_of_test_runner(function) => {
                            self.spy_stays_in_sight(user, followed)
                        }
                        _ => false,
                    }
                }
                _ => match hir.member_key(user) {
                    Some((object, MemberKey::Name(name)))
                        if hir.skip_type_assertions(object) == hir.skip_type_assertions(value) =>
                    {
                        self.member_keeps_spy(user, name, followed)
                    }
                    _ => false,
                },
            },
            _ => false,
        }
    }

    fn member_keeps_spy(
        &self,
        member: ExprId,
        name: Atom,
        followed: &mut SmallVec<[SymbolId; 4]>,
    ) -> bool {
        let hir = self.input.hir;
        let whole = self.outermost_assertion_of(member);
        let call = match self.input.bound.parent_of_expr(whole) {
            Parent::Expr(user) => match hir[user].kind {
                ExprKind::Call(call) if hir[call].callee == whole => Some((user, call)),
                _ => None,
            },
            _ => None,
        };
        match name {
            known::mock => {
                let read = match self.input.bound.parent_of_expr(whole) {
                    Parent::Expr(user) => hir.member_key(user).map(|(_, key)| key),
                    _ => None,
                };
                !self.is_handed_on_whole(member)
                    && !matches!(
                        read,
                        Some(MemberKey::Name(known::contexts | known::instances))
                    )
            }
            known::mockReturnThis => false,
            known::mockImplementation
            | known::mockImplementationOnce
            | known::withImplementation => call.is_some_and(|(made, call)| {
                let implementation = hir.ids(hir[call].args).next();
                implementation.is_none_or(|it| self.is_function_in_sight(it))
                    && self.spy_stays_in_sight(made, followed)
            }),
            _ => call.is_none_or(|(made, _)| self.spy_stays_in_sight(made, followed)),
        }
    }

    fn pattern_keeps_spy(&self, pattern: PatId, followed: &mut SmallVec<[SymbolId; 4]>) -> bool {
        let hir = self.input.hir;
        match hir[pattern].kind {
            PatKind::Ident(_) => {
                let variable = self.input.bound.declared_symbol(Decl::Var(pattern));
                !variable.is_none() && self.variable_keeps_spy(variable, followed)
            }
            PatKind::Object(properties) => properties.iter().all(|property| {
                let property = &hir[property];
                match property.key {
                    _ if property.is_rest => false,
                    PropKey::Name(known::mock) => match hir[property.value].kind {
                        PatKind::Object(state) => state.iter().all(|read| {
                            let read = &hir[read];
                            !read.is_rest
                                && matches!(read.key, PropKey::Name(name) if !matches!(name, known::contexts | known::instances))
                        }),
                        _ => false,
                    },
                    PropKey::Name(name) => !matches!(
                        name,
                        known::mockImplementation
                            | known::mockImplementationOnce
                            | known::withImplementation
                            | known::mockReturnThis
                    ),
                    _ => false,
                }
            }),
            PatKind::Array(_) | PatKind::Missing => false,
        }
    }

    fn target_keeps_spy(&self, target: ExprId, followed: &mut SmallVec<[SymbolId; 4]>) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let target = hir.skip_type_assertions(target);
        match hir[target].kind {
            ExprKind::Ident(_) => match bound.binding(target) {
                Binding::Symbol(variable) => self.variable_keeps_spy(variable, followed),
                _ => false,
            },
            _ => false,
        }
    }

    fn variable_keeps_spy(
        &self,
        variable: SymbolId,
        followed: &mut SmallVec<[SymbolId; 4]>,
    ) -> bool {
        if followed.contains(&variable) {
            return true;
        }
        followed.push(variable);
        let bound = self.input.bound;
        if !matches!(*bound.symbol(variable).decls, [Decl::Var(_)])
            || self.is_exported(variable)
            || self.is_named_outside(variable)
            || bound.is_visible_to_eval(variable)
        {
            return false;
        }
        let uses = self.uses_of_variables.get_or_init(|| {
            let mut uses: FxHashMap<SymbolId, Vec<ExprId>> = FxHashMap::default();
            for expr in self.evaluated_exprs() {
                if matches!(self.input.hir[expr].kind, ExprKind::Ident(_))
                    && !matches!(bound.parent_of_expr(expr), Parent::None)
                    && let Binding::Symbol(name) = bound.binding(expr)
                {
                    uses.entry(name).or_default().push(expr);
                }
            }
            uses
        });
        let uses = uses.get(&variable).map_or(&[][..], |uses| &uses[..]);
        uses.iter()
            .all(|&used| self.spy_stays_in_sight(used, followed))
    }

    /// `beforeEach(() => spyOn(process, "exit"))`
    fn is_handed_to_hook(&self, function: FnId) -> bool {
        let hir = self.input.hir;
        let values = self.values_of_functions.get_or_init(|| {
            let written = self
                .evaluated_exprs()
                .filter_map(|expr| match hir[expr].kind {
                    ExprKind::Fn(function) => Some((function, expr)),
                    _ => None,
                });
            written.collect()
        });
        let Some(&value) = values.get(&function) else {
            return false;
        };
        let value = self.outermost_assertion_of(value);
        let Parent::Expr(user) = self.input.bound.parent_of_expr(value) else {
            return false;
        };
        match hir[user].kind {
            ExprKind::Call(call) if hir[call].callee != value => {
                let callee = hir.skip_type_assertions(hir[call].callee);
                mentioned_id(self.state(callee))
                    .map(table::canonical_id)
                    .is_some_and(is_test_hook)
            }
            _ => false,
        }
    }

    /// Whether the value is a function written in this file that doesn't read `this`, or an imported one, which is looked at where it is written.
    fn is_function_in_sight(&self, value: ExprId) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let is_imported = |name: ExprId| match bound.binding(name) {
            Binding::Symbol(name) => matches!(
                *bound.symbol(name).decls,
                [Decl::ImportSpec(_) | Decl::ImportDefault(_) | Decl::ImportNamespace(_)]
            ),
            _ => false,
        };
        if self.is_function_reading_this(value) {
            return false;
        }
        let mut value = hir.skip_type_assertions(value);
        for _ in 0..=MOST_VARIABLES_FOLLOWED {
            match hir[value].kind {
                ExprKind::Fn(_) | ExprKind::Null => return true,
                ExprKind::Ident(_) if is_imported(value) => return true,
                ExprKind::Ident(_) => {}
                ExprKind::Call(call) => {
                    let callee = hir.skip_type_assertions(hir[call].callee);
                    return mentioned_id(self.state(callee)).is_some_and(is_of_test_runner)
                        && hir
                            .ids(hir[call].args)
                            .all(|operand| self.is_function_in_sight(operand));
                }
                _ => {
                    return match hir.member_key(value) {
                        Some((object, MemberKey::Name(_))) => {
                            let object = hir.skip_type_assertions(object);
                            matches!(hir[object].kind, ExprKind::Ident(_)) && is_imported(object)
                        }
                        _ => false,
                    };
                }
            }
            let Binding::Symbol(name) = bound.binding(value) else {
                return self.value_of(value).is_some() || self.is_nullish_constant(value);
            };
            match *bound.symbol(name).decls {
                [Decl::Fn(_)] => return bound.binding_stability(name) == BindingStability::Stable,
                [Decl::Var(pattern)] => match bound.pat_parent[pattern.idx()] {
                    PatParent::Var(declaration)
                        if hir[declaration].init.is_some()
                            && bound.binding_stability(name) == BindingStability::Stable =>
                    {
                        value = hir.skip_type_assertions(hir[declaration].init);
                    }
                    _ => return false,
                },
                _ => return false,
            }
        }
        false
    }

    /// A spy calls its implementation with the receiver, and lists the receivers as mock.contexts and mock.instances.
    fn spies_expose_receivers(&self) -> bool {
        let hir = self.input.hir;
        self.evaluated_exprs().any(|member| {
            let Some((object, MemberKey::Name(name))) = hir.member_key(member) else {
                return false;
            };
            match name {
                known::contexts | known::instances => {
                    let object = hir.skip_type_assertions(object);
                    let read = hir.member_key(object).map(|(_, key)| key);
                    matches!(read, Some(MemberKey::Name(known::mock)))
                }
                known::mock => {
                    self.is_handed_on_whole(member) && !self.is_mock_of_another_object(object)
                }
                known::mockReturnThis => !self.is_mock_of_another_object(object),
                known::mockImplementation
                | known::mockImplementationOnce
                | known::withImplementation => {
                    self.is_given_function_reading_this(member)
                        && !self.is_mock_of_another_object(object)
                }
                _ => false,
            }
        })
    }

    /// Whether more is done with the value of `member` than to call it, to compare it or to read a name off it.
    fn is_handed_on_whole(&self, member: ExprId) -> bool {
        let hir = self.input.hir;
        let value = self.outermost_assertion_of(member);
        match self.input.bound.parent_of_expr(value) {
            Parent::Expr(user) => match hir[user].kind {
                ExprKind::Call(call) | ExprKind::New(call) => hir[call].callee != value,
                ExprKind::Assign { target, .. } => target != value,
                ExprKind::Binary { op, .. } => matches!(
                    op,
                    BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma | BinOp::In
                ),
                ExprKind::Unary { .. } => false,
                _ => !matches!(hir.member_key(user), Some((_, MemberKey::Name(_)))),
            },
            Parent::Stmt(statement) => matches!(
                hir[statement].kind,
                StmtKind::Return(_)
                    | StmtKind::Throw(_)
                    | StmtKind::ExportDefault(_)
                    | StmtKind::ExportAssign(_)
                    | StmtKind::With { .. }
            ),
            _ => true,
        }
    }

    fn is_given_function_reading_this(&self, method: ExprId) -> bool {
        let hir = self.input.hir;
        let callee = self.outermost_assertion_of(method);
        let Parent::Expr(user) = self.input.bound.parent_of_expr(callee) else {
            return false;
        };
        match hir[user].kind {
            ExprKind::Call(call) if hir[call].callee == callee => hir
                .ids(hir[call].args)
                .next()
                .is_some_and(|first| self.is_function_reading_this(first)),
            _ => false,
        }
    }

    /// Whether the chain of calls begins at a mock of no object, or at a spy on an object that is no built-in.
    fn is_mock_of_another_object(&self, mock: ExprId) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let mut mock = hir.skip_type_assertions(mock);
        // Twice as far each time, the variable at which the walk looks whether it came back.
        let (mut marked, mut followed, mut next_mark) = (None, 0, 8);
        loop {
            match hir[mock].kind {
                ExprKind::Call(call) => {
                    let callee = hir.skip_type_assertions(hir[call].callee);
                    if let Some(function) = mentioned_id(self.state(callee)) {
                        let first = hir.ids(hir[call].args).next();
                        let is_spy =
                            find_writer(table::canonical_id(function)) == Some(Writer::Spy);
                        return match first {
                            Some(object) if is_spy => {
                                self.value_of(object).is_none()
                                    && self.held_value_of(object).is_none()
                            }
                            _ => is_of_test_runner(function),
                        };
                    }
                    let Some((object, _)) = hir.member_key(callee) else {
                        return false;
                    };
                    mock = hir.skip_type_assertions(object);
                }
                ExprKind::Ident(_) => {
                    let Binding::Symbol(name) = bound.binding(mock) else {
                        return false;
                    };
                    let [Decl::Var(pattern)] = *bound.symbol(name).decls else {
                        return false;
                    };
                    match bound.pat_parent[pattern.idx()] {
                        PatParent::Var(declaration)
                            if hir[declaration].init.is_some()
                                && bound.binding_stability(name) == BindingStability::Stable =>
                        {
                            let initializer = hir.skip_type_assertions(hir[declaration].init);
                            if marked == Some(name)
                                || matches!(hir[initializer].kind, ExprKind::Ident(_))
                            {
                                return false;
                            }
                            followed += 1;
                            if followed == next_mark {
                                marked = Some(name);
                                next_mark *= 2;
                            }
                            mock = initializer;
                        }
                        _ => return false,
                    }
                }
                _ => return false,
            }
        }
    }

    fn find_holder_behind(&self, object: ExprId) -> Option<BuiltinId> {
        match self.state(self.input.hir.skip_type_assertions(object)) {
            ExprState::DynamicGlobal(path) => Some(holder_of(path.id)),
            state => mentioned_id(state).map(holder_of),
        }
    }

    fn is_module_namespace(&self, object: ExprId) -> bool {
        match self.state(self.input.hir.skip_type_assertions(object)) {
            ExprState::Builtin(value) | ExprState::Held(value) => {
                value.kind == HolderKind::ModuleNamespace
            }
            _ => false,
        }
    }

    fn find_function_run_by(&self, callee: ExprId) -> Option<BuiltinId> {
        let hir = self.input.hir;
        let callee = hir.skip_type_assertions(callee);
        if let Some(function) = mentioned_id(self.state(callee)) {
            return Some(table::canonical_id(function));
        }
        let (object, MemberKey::Name(name)) = hir.member_key(callee)? else {
            return None;
        };
        let (holder, name) = (
            self.find_holder_behind(object)?,
            self.input.names.get(name)?,
        );
        match (
            table::member(holder, name),
            table::member(BuiltinId::ObjectPrototype, name),
        ) {
            (MemberLookup::Unknown, MemberLookup::Found(inherited)) => {
                Some(table::canonical_id(inherited))
            }
            _ => None,
        }
    }

    pub(super) fn is_run_by_plain_call(&self, call: ExprId, function: BuiltinId) -> bool {
        let hir = self.input.hir;
        matches!(hir[call].kind, ExprKind::Call(call)
            if self.find_function_run_by(hir[call].callee) == Some(function))
    }

    pub(super) fn outermost_assertion_of(&self, value: ExprId) -> ExprId {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let mut outermost = value;
        while let Parent::Expr(parent) = bound.parent_of_expr(outermost)
            && hir.type_assertion_operand(parent) == Some(outermost)
        {
            outermost = parent;
        }
        outermost
    }

    fn find_plain_call_of(&self, function: ExprId) -> Option<ExprId> {
        let hir = self.input.hir;
        let callee = self.outermost_assertion_of(function);
        let Parent::Expr(user) = self.input.bound.parent_of_expr(callee) else {
            return None;
        };
        matches!(hir[user].kind, ExprKind::Call(call) if hir[call].callee == callee).then_some(user)
    }

    fn is_callee_of_site_of_runner(&self, callee: ExprId) -> bool {
        self.find_plain_call_of(callee).is_some_and(|call| {
            let sites = [
                ImportSiteKind::MockModule(call),
                ImportSiteKind::ImportByTestRunner(call),
                ImportSiteKind::RequireByTestRunner(call),
            ];
            sites
                .into_iter()
                .any(|site| self.input.targets.has_site(site))
        })
    }

    fn find_object_whose_keys_are_walked(&self, key: ExprId) -> Option<ExprId> {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let (ExprKind::Ident(_), Binding::Symbol(symbol)) = (hir[key].kind, bound.binding(key))
        else {
            return None;
        };
        let Some(Decl::Var(name)) = bound.initializing_declaration(symbol) else {
            return None;
        };
        let (whole, function) = match bound.pat_parent[name.idx()] {
            PatParent::Elem(whole, element) => {
                let PatKind::Array(elements) = hir[whole].kind else {
                    return None;
                };
                let is_first = elements.iter().next() == Some(element)
                    && !hir[element].is_rest
                    && hir[element].default.is_none();
                (whole, is_first.then_some(BuiltinId::ObjectEntries)?)
            }
            _ => (name, BuiltinId::ObjectKeys),
        };
        let PatParent::Var(declaration) = bound.pat_parent[whole.idx()] else {
            return None;
        };
        let statement = bound.var_stmt[declaration.idx()];
        let Parent::Stmt(above) = bound.parent_of_stmt(statement) else {
            return None;
        };
        let StmtKind::ForOf {
            left,
            expr,
            is_await: false,
            ..
        } = hir[above].kind
        else {
            return None;
        };
        let ExprKind::Call(call) = hir[hir.skip_type_assertions(expr)].kind else {
            return None;
        };
        let reads_loop_variable = left == statement
            && expr < key
            && self.is_stable(symbol)
            && bound.dynamic_lookup_scope(NodeData::Expr(key)).is_none();
        let lists_keys = self.find_function_run_by(hir[call].callee) == Some(function);
        (reads_loop_variable && lists_keys)
            .then(|| hir.ids(hir[call].args).next())
            .flatten()
    }

    pub(super) fn is_key_of_what_stands_above(&self, key: ExprId) -> bool {
        self.find_written_keys(key).is_some_and(|keys| {
            let is_that_name = |key: &WrittenKey| matches!(key, WrittenKey::Text(known::__proto__));
            !keys.is_empty() && keys.iter().all(is_that_name)
        })
    }

    pub(super) fn names_no_builtin_member(&self, holder: Option<BuiltinId>, key: ExprId) -> bool {
        let input = self.input;
        let is_cast = input.hir.skip_type_assertions(key) != key;
        if is_cast || input.runs_tests || input.dialect != SourceDialect::Program {
            return false;
        }
        let value = self.find_key_initializer(key);
        let is_global_object =
            holder.is_some_and(|it| table::has_flag(it, BuiltinFlags::IS_GLOBAL_OBJECT));
        if is_global_object && self.find_symbol_function(value).is_some() {
            return true;
        }
        [key, value].into_iter().any(|key| {
            self.find_written_keys(key).is_some_and(|keys| {
                let is_listed = |key: &WrittenKey| match *key {
                    WrittenKey::Text(text) => input.names.get(text).is_some(),
                    WrittenKey::Symbol(_) => true,
                };
                !keys.is_empty() && !keys.iter().any(is_listed)
            })
        })
    }

    fn find_symbol_function(&self, value: ExprId) -> Option<BuiltinId> {
        let hir = self.input.hir;
        let ExprKind::Call(call) = hir[value].kind else {
            return None;
        };
        let function = self.value_of(hir.skip_type_assertions(hir[call].callee))?;
        let function = table::canonical_id(function.path.id);
        matches!(function, BuiltinId::Symbol | BuiltinId::SymbolFor).then_some(function)
    }

    fn find_key_initializer(&self, key: ExprId) -> ExprId {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let (ExprKind::Ident(_), Binding::Symbol(variable)) = (hir[key].kind, bound.binding(key))
        else {
            return key;
        };
        match bound.binding_initializer(hir, variable) {
            BindingInitializer::Expression(initializer)
                if self.is_stable(variable)
                    && bound.dynamic_lookup_scope(NodeData::Expr(key)).is_none() =>
            {
                match hir[initializer].kind {
                    ExprKind::AsConst(value) => value,
                    _ => initializer,
                }
            }
            _ => key,
        }
    }

    fn find_written_keys(&self, key: ExprId) -> Option<WrittenKeys> {
        let mut walk = WalkOverKeys::default();
        walk.pending.push(PlaceOfKeys::Key(key));
        while let Some(place) = walk.pending.pop() {
            if !self.step_to_keys(place, &mut walk) {
                return None;
            }
        }
        Some(walk.keys)
    }

    /// The names that an operand of a call spells, where every value that it may have is written in the program.
    pub(super) fn find_names_written_as_key(&self, key: ExprId) -> SmallVec<[BuiltinName; 2]> {
        let keys = self.find_written_keys(key).unwrap_or_default();
        let names = keys.iter().filter_map(|key| match *key {
            WrittenKey::Text(text) => self.input.names.get(text),
            WrittenKey::Symbol(name) => Some(name),
        });
        names.collect()
    }

    /// Returns whether `place` is known to write no other keys than it adds, with what it leaves to walk over.
    fn step_to_keys(&self, place: PlaceOfKeys, walk: &mut WalkOverKeys) -> bool {
        match place {
            PlaceOfKeys::Key(key) => self.step_to_key(key, walk),
            PlaceOfKeys::Object(object) => self.step_to_keys_of_object(object, walk),
        }
    }

    fn step_to_key(&self, key: ExprId, walk: &mut WalkOverKeys) -> bool {
        let input = self.input;
        if let Some((_, symbol)) = self.symbol_that_key_is(key) {
            walk.keys
                .push(WrittenKey::Symbol(table::name_of_symbol(symbol)));
            return true;
        }
        let written = key;
        let key = input.hir.skip_type_assertions(key);
        let constant;
        let known;
        let values: &[Constant] = match input.decisions.constant(input.hir, key) {
            FoldedValue::Constant(value) | FoldedValue::ConstantOutsideDeadZone(value) => {
                constant = [value];
                &constant
            }
            FoldedValue::Unknown => {
                known = self.known_set(key);
                &known[..]
            }
        };
        let mut passing = values.iter().map(|&value| Some(value));
        if !passes_every_assertion(input.hir, written, None)
            || !passing.all(|value| passes_every_assertion(input.hir, written, value))
        {
            return false;
        }
        if values.is_empty() {
            if !walk.asked.insert(key) {
                return true;
            }
            let passed =
                find_values_passed_for(input.hir, input.bound, input.decisions, key, &|name| {
                    self.places_that_write(name)
                });
            if let Some(passed) = passed {
                let passed = passed.into_iter().map(PlaceOfKeys::Key);
                walk.pending.extend(passed);
                return true;
            }
            return match self.find_object_whose_keys_are_walked(key) {
                Some(object) => {
                    walk.pending.push(PlaceOfKeys::Object(object));
                    true
                }
                None => false,
            };
        }
        for &value in values {
            match value {
                Constant::String(text) => walk.keys.push(WrittenKey::Text(text)),
                Constant::Number(_)
                | Constant::Undefined
                | Constant::Null
                | Constant::Boolean(_)
                | Constant::BigInt(_) => return false,
            }
        }
        true
    }

    fn find_declaration_behind(&self, name: ExprId) -> Option<FunctionOrClass> {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let name = hir.skip_type_assertions(name);
        let (ExprKind::Ident(_), Binding::Symbol(symbol)) = (hir[name].kind, bound.binding(name))
        else {
            return None;
        };
        match *bound.symbol(symbol).decls {
            [Decl::Fn(function)] => return Some(FunctionOrClass::Function(function)),
            [Decl::Class(class)] => return Some(FunctionOrClass::Class(class)),
            _ => {}
        }
        if !self.is_stable(symbol) {
            return None;
        }
        let BindingInitializer::Expression(initializer) = bound.binding_initializer(hir, symbol)
        else {
            return None;
        };
        match hir[hir.skip_type_assertions(initializer)].kind {
            ExprKind::Fn(function) => Some(FunctionOrClass::Function(function)),
            ExprKind::Class(class) => Some(FunctionOrClass::Class(class)),
            _ => None,
        }
    }

    fn push_values_returned_by(&self, function: FnId, values: &mut SmallVec<[PlaceOfKeys; 4]>) {
        let hir = self.input.hir;
        match hir[function].body {
            FnBody::Expr(value) => values.push(PlaceOfKeys::Object(value)),
            FnBody::Block(statements) => {
                for statement in hir.ids(statements) {
                    if let StmtKind::Return(value) = hir[statement].kind
                        && value.is_some()
                    {
                        values.push(PlaceOfKeys::Object(value));
                    }
                }
            }
            FnBody::None => {}
        }
    }

    fn step_to_keys_of_object(&self, object: ExprId, walk: &mut WalkOverKeys) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let object = hir.skip_type_assertions(object);
        if !walk.objects_seen.insert(object) {
            return true;
        }
        match hir[object].kind {
            ExprKind::Object(properties) => {
                for property in properties.iter() {
                    let property = &hir[property];
                    match property.key {
                        PropKey::Name(name) => walk.keys.push(WrittenKey::Text(name)),
                        PropKey::Computed(key) => walk.pending.push(PlaceOfKeys::Key(key)),
                        PropKey::None if property.kind == PropKind::Spread => {
                            walk.pending.push(PlaceOfKeys::Object(property.value));
                        }
                        PropKey::None | PropKey::Private(_) => {}
                    }
                }
                true
            }
            ExprKind::Ident(_) => {
                if let Binding::Symbol(symbol) = bound.binding(object)
                    && self.is_stable(symbol)
                    && let BindingInitializer::Expression(initializer) =
                        bound.binding_initializer(hir, symbol)
                {
                    walk.pending.push(PlaceOfKeys::Object(initializer));
                }
                false
            }
            ExprKind::Call(call) => match self.find_function_run_by(hir[call].callee) {
                Some(function)
                    if function == BuiltinId::ObjectGetOwnPropertyDescriptors
                        || hands_first_operand_on(function) =>
                {
                    let first = hir.ids(hir[call].args).next();
                    walk.pending.extend(first.map(PlaceOfKeys::Object));
                    true
                }
                Some(_) => false,
                None => {
                    if let Some(FunctionOrClass::Function(function)) =
                        self.find_declaration_behind(hir[call].callee)
                    {
                        self.push_values_returned_by(function, &mut walk.pending);
                    }
                    false
                }
            },
            ExprKind::New(call) => {
                if let Some(FunctionOrClass::Class(class)) =
                    self.find_declaration_behind(hir[call].callee)
                {
                    let members = hir[class].members.iter().map(|it| hir[it]);
                    walk.keys.extend(members.filter_map(|it| match it.key {
                        PropKey::Name(name)
                            if it.kind == MemberKind::Property
                                && !it.flags.contains(Flags::STATIC) =>
                        {
                            Some(WrittenKey::Text(name))
                        }
                        _ => None,
                    }));
                }
                false
            }
            _ => false,
        }
    }

    fn note_written_key(
        &self,
        holder: BuiltinId,
        key: WrittenKey,
        runs: WriteRuns,
        found: &mut WritesFound,
    ) {
        let (text, name) = match key {
            WrittenKey::Text(text) => (Some(text), self.input.names.get(text)),
            WrittenKey::Symbol(name) => (None, Some(name)),
        };
        let is_added = match name.map(|name| table::member(holder, name)) {
            Some(MemberLookup::Found(member)) => {
                found.stores_loader_functions |= is_function_that_loader_calls(member);
                // A store that runs where `Promise` is missing needs another one to take it away first.
                found.replaces_promise |=
                    runs == WriteRuns::Always && table::canonical_id(member) == BuiltinId::Promise;
                if runs == WriteRuns::WhereNothingIsThere && is_there_and_not_falsy(member) {
                    return;
                }
                if may_be_replaced(member) {
                    found.replace(member);
                }
                table::entry(member).holder.map(table::canonical_id) != Some(holder)
            }
            Some(MemberLookup::Unknown | MemberLookup::Absent) | None => takes_no_names(holder),
        };
        if is_added {
            found.names.extend(text.map(|text| (holder, text)));
        }
    }

    fn note_write_under(
        &self,
        holder: BuiltinId,
        keys: Option<WrittenKeys>,
        runs: WriteRuns,
        found: &mut WritesFound,
    ) {
        let Some(keys) = keys else {
            return found.open(holder);
        };
        for key in keys {
            self.note_written_key(holder, key, runs, found);
        }
    }

    fn note_keys_of_operand(&self, holders: &[BuiltinId], source: ExprId, found: &mut WritesFound) {
        let mut walk = WalkOverKeys::default();
        walk.pending.push(PlaceOfKeys::Object(source));
        let mut knows_all = true;
        while let Some(place) = walk.pending.pop() {
            knows_all &= self.step_to_keys(place, &mut walk);
        }
        let keys = walk.keys;
        for &holder in holders {
            for &key in &keys {
                self.note_written_key(holder, key, WriteRuns::Always, found);
            }
            if !knows_all {
                found.open(holder);
            }
        }
    }

    fn find_how_member_is_written(&self, member: ExprId) -> Option<WriteRuns> {
        if self.is_deleted(member) {
            return Some(WriteRuns::Always);
        }
        let (hir, bound) = (self.input.hir, self.input.bound);
        match bound.get_assignment_target(hir, self.outermost_assertion_of(member))? {
            AssignmentTarget::Assign(Some(BinOp::Nullish | BinOp::Or)) => {
                Some(WriteRuns::WhereNothingIsThere)
            }
            AssignmentTarget::Assign(_) | AssignmentTarget::Unary | AssignmentTarget::ForInOrOf => {
                Some(WriteRuns::Always)
            }
        }
    }

    fn look_at_call_of_writer(&self, expr: ExprId, found: &mut WritesFound) {
        let hir = self.input.hir;
        let ExprKind::Call(call) = hir[expr].kind else {
            return;
        };
        let Some(function) = self.find_function_run_by(hir[call].callee) else {
            return;
        };
        self.look_at_call_of_function(expr, function, found);
        if is_of_test_runner(function) {
            self.look_at_calls_chained_behind(expr, found);
        }
    }

    fn look_at_calls_chained_behind(&self, first: ExprId, found: &mut WritesFound) {
        let hir = self.input.hir;
        let ExprKind::Call(call) = hir[first].kind else {
            return;
        };
        let Some((receiver, _)) = hir.member_key(hir.skip_type_assertions(hir[call].callee)) else {
            return;
        };
        let runner = self.find_holder_behind(receiver);
        let Some(runner) = runner.filter(|&runner| is_of_test_runner(runner)) else {
            return;
        };
        let mut link = first;
        while let Some(callee) = self.find_member_of(link)
            && mentioned_id(self.state(callee)).is_none()
            && let Some(call) = self.find_plain_call_of(callee)
        {
            if let Some((_, MemberKey::Name(name))) = hir.member_key(callee)
                && let Some(name) = self.input.names.get(name)
                && let MemberLookup::Found(function) = table::member(runner, name)
            {
                self.look_at_call_of_function(call, table::canonical_id(function), found);
            }
            link = call;
        }
    }

    fn look_at_call_of_function(&self, expr: ExprId, function: BuiltinId, found: &mut WritesFound) {
        let hir = self.input.hir;
        let ExprKind::Call(call) = hir[expr].kind else {
            return;
        };
        let writer = find_writer(function);
        if writer.is_none() && !leaves_operands_as_they_are(function) {
            return;
        }
        let operands = hir.ids(hir[call].args);
        let operands: SmallVec<[ExprId; 4]> = operands
            .map(|operand: ExprId| hir.skip_type_assertions(operand))
            .collect();
        if answers_first_operand(function)
            && !matches!(self.classify_use(expr), MentionUse::Inspected)
            && let Some(&first) = operands.first()
            && let Some(holder) = self.find_holder_behind(first)
        {
            found.note_object_out_of_sight(holder);
        }
        let Some(writer) = writer else {
            return found.followed.extend_from_slice(&operands);
        };
        let mut spreads = operands.iter();
        if spreads.any(|&operand| matches!(hir[operand].kind, ExprKind::Spread(_))) {
            if let Some(holder) = operands.first().and_then(|&it| self.find_holder_behind(it)) {
                found.open(holder);
            }
            return found.note_writer_out_of_sight(writer);
        }
        match writer {
            Writer::Spy | Writer::MemberOfOperand | Writer::MemberOfReceiverOperand => {
                let &[first, key, ..] = &operands[..] else {
                    return;
                };
                let object = match (writer, operands.get(3)) {
                    (Writer::MemberOfReceiverOperand, Some(&receiver)) => receiver,
                    _ => first,
                };
                found.followed.extend([first, object]);
                let keys = self.find_written_keys(key);
                match self.find_holder_behind(object) {
                    Some(holder) if writer != Writer::Spy || !self.is_module_namespace(object) => {
                        let runs = self.find_when_write_runs(expr, holder, keys.as_deref());
                        self.note_write_under(holder, keys, runs, found);
                    }
                    _ if writer == Writer::Spy => found.spy_calls.push(SpyCall {
                        call: expr,
                        object,
                        name: match keys.as_deref() {
                            Some(&[WrittenKey::Text(name)]) => Some(name),
                            _ => None,
                        },
                    }),
                    _ => {}
                }
            }
            Writer::MemberOfReceiver => {
                let callee = hir.skip_type_assertions(hir[call].callee);
                let (Some((receiver, _)), Some(&key)) = (hir.member_key(callee), operands.first())
                else {
                    return;
                };
                let Some(holder) = self.find_holder_behind(receiver) else {
                    return;
                };
                found.followed.push(hir.skip_type_assertions(receiver));
                let keys = self.find_written_keys(key);
                self.note_write_under(holder, keys, WriteRuns::Always, found);
            }
            Writer::KeysOfOperands => {
                let Some((&object, sources)) = operands.split_first() else {
                    return;
                };
                let Some(holder) = self.find_holder_behind(object) else {
                    return;
                };
                found.followed.push(object);
                for &source in sources {
                    self.note_keys_of_operand(&[holder], source, found);
                }
            }
            Writer::Global => {
                if let Some(&key) = operands.first() {
                    let keys = self.find_written_keys(key);
                    self.note_write_under(BuiltinId::GlobalThis, keys, WriteRuns::Always, found);
                }
            }
            Writer::Matchers => {
                if let Some(&matchers) = operands.first() {
                    self.note_keys_of_operand(&table::HOLDERS_OF_MATCHERS, matchers, found);
                }
            }
            Writer::MockedModules => {
                let site = ImportSiteKind::MockModule(expr);
                found.hands_mock_on |= !self.input.targets.has_site(site);
            }
            Writer::TestRunner => {}
            Writer::Timers | Writer::SystemTime | Writer::LoadedModules => {
                found.note_writer_out_of_sight(writer);
            }
        }
    }

    fn find_when_write_runs(
        &self,
        write: ExprId,
        holder: BuiltinId,
        keys: Option<&[WrittenKey]>,
    ) -> WriteRuns {
        let Some(&[WrittenKey::Text(text)]) = keys else {
            return WriteRuns::Always;
        };
        let name = self.input.names.get(text);
        let Some(MemberLookup::Found(member)) = name.map(|name| table::member(holder, name)) else {
            return WriteRuns::Always;
        };
        match self.is_behind_test_that_finds_member_missing(write, table::canonical_id(member)) {
            true => WriteRuns::WhereNothingIsThere,
            false => WriteRuns::Always,
        }
    }

    fn look_at_member_written(&self, member: ExprId, found: &mut WritesFound) {
        let Some((object, key)) = self.input.hir.member_key(member) else {
            return;
        };
        let Some(holder) = self.find_holder_behind(object) else {
            return;
        };
        let Some(runs) = self.find_how_member_is_written(member) else {
            return;
        };
        let keys = match key {
            MemberKey::Name(name) => Some(smallvec![WrittenKey::Text(name)]),
            MemberKey::Computed(key) => self.find_written_keys(key),
            MemberKey::PrivateName(_) => Some(WrittenKeys::new()),
        };
        let runs = match runs {
            WriteRuns::Always => self.find_when_write_runs(member, holder, keys.as_deref()),
            WriteRuns::WhereNothingIsThere => runs,
        };
        self.note_write_under(holder, keys, runs, found);
    }

    fn look_at_stores_to_globals(&self, found: &mut WritesFound) {
        let input = self.input;
        for &(target, kind) in input.bound.runtime.unbound_name_stores() {
            let ExprKind::Ident(name) = input.hir[target].kind else {
                continue;
            };
            if matches!(self.state(target), ExprState::NotEvaluated)
                || input.bound.binding(target) != Binding::Free
            {
                continue;
            }
            let runs = match kind {
                StoreKind::CompoundAssign(BinOp::Nullish | BinOp::Or) => {
                    WriteRuns::WhereNothingIsThere
                }
                StoreKind::Assign
                | StoreKind::CompoundAssign(_)
                | StoreKind::Update(_)
                | StoreKind::Destructure
                | StoreKind::ForIn
                | StoreKind::ForOf => WriteRuns::Always,
            };
            self.note_written_key(BuiltinId::GlobalThis, WrittenKey::Text(name), runs, found);
        }
    }

    fn look_at_pattern_over_builtin(
        &self,
        holder: ResolvedValue,
        pattern: PatId,
        found: &mut WritesFound,
    ) {
        let hir = self.input.hir;
        let mut pending: SmallVec<[(ResolvedValue, PatId); 4]> = smallvec![(holder, pattern)];
        while let Some((holder, pattern)) = pending.pop() {
            let PatKind::Object(properties) = hir[pattern].kind else {
                continue;
            };
            for property in properties.iter() {
                let property = &hir[property];
                let name = match property.key {
                    PropKey::Name(name) if !property.is_rest => name,
                    _ => {
                        found.note_runner_out_of_sight(holder_of(holder.path.id));
                        continue;
                    }
                };
                if self.is_inherited_object_prototype_member(Some(holder.path.id), name) {
                    found.note_object_out_of_sight(holder_of(holder.path.id));
                }
                let Some(member) = self.find_named_member(holder, name) else {
                    found.note_runner_out_of_sight(holder_of(holder.path.id));
                    continue;
                };
                match hir[property.value].kind {
                    PatKind::Ident(_) if self.is_local_alias(property.value) => {}
                    PatKind::Ident(_) | PatKind::Array(_) => {
                        found.note_object_out_of_sight(holder_of(member.id));
                    }
                    PatKind::Object(_) => {
                        pending.push((ResolvedValue::object(member), property.value));
                    }
                    PatKind::Missing => {}
                }
            }
        }
    }

    fn is_followed_where_exposed(&self, object: ExprId, found: &WritesFound) -> bool {
        let member = self.find_member_of(object);
        if found.followed.binary_search(&object).is_ok()
            || member.is_some_and(|member| {
                self.is_deleted(member) || self.is_callee_of_site_of_runner(member)
            })
        {
            return true;
        }
        let value = self.outermost_assertion_of(object);
        matches!(
            self.input.bound.parent_of_expr(value),
            Parent::ClassExtends(_)
        )
    }

    fn look_at_mention_of_builtin(&self, expr: ExprId, found: &mut WritesFound) {
        let id = match self.state(expr) {
            ExprState::DynamicGlobal(path) => Some(path.id),
            state => mentioned_id(state),
        };
        let Some(object) = id.map(holder_of) else {
            return;
        };
        let writer = find_writer(object);
        if writer.is_none()
            && !is_of_test_runner(object)
            && !table::HOLDERS_OF_MATCHERS.contains(&object)
            && !opens_where_handed_on(object)
        {
            return;
        }
        match self.classify_use(expr) {
            MentionUse::Inspected | MentionUse::Aliased => {}
            MentionUse::Holder => {
                let member = self.find_member_of(expr);
                if is_of_test_runner(object)
                    && member.is_some_and(|it| !self.is_resolved(it) && !self.is_only_tested(it))
                {
                    found.note_runner_out_of_sight(object);
                }
            }
            MentionUse::Called(call) => {
                if writer.is_some() && !self.is_run_by_plain_call(call, object) {
                    found.note_object_out_of_sight(object);
                }
            }
            MentionUse::ReadByComputedKey => found.note_runner_out_of_sight(object),
            MentionUse::Destructured(pattern) => {
                match self.value_of(expr).or_else(|| self.held_value_of(expr)) {
                    Some(holder) => self.look_at_pattern_over_builtin(holder, pattern, found),
                    None => found.note_object_out_of_sight(object),
                }
            }
            MentionUse::Exposed => {
                if !self.is_followed_where_exposed(expr, found) {
                    found.note_object_out_of_sight(object);
                }
            }
        }
    }

    fn look_at_loads_of_native_modules(&self, found: &mut WritesFound) {
        let input = self.input;
        let is_evaluated = |call: ExprId| !matches!(self.state(call), ExprState::NotEvaluated);
        for (site, module) in input.targets.iter() {
            if has_source(module) {
                continue;
            }
            let namespace = table::canonical_id(table::namespace_of(module));
            match site {
                ImportSiteKind::MockModule(call) => {
                    if is_evaluated(call)
                        && table::object_replacing_namespace(module).is_none()
                        && module != RuntimeModule::BunTest
                    {
                        found.members.push(namespace);
                    }
                }
                ImportSiteKind::ImportCall(call) if self.is_import_awaited_at_once(call) => {}
                ImportSiteKind::ImportCall(call)
                | ImportSiteKind::ImportByTestRunner(call)
                | ImportSiteKind::RequireByTestRunner(call) => {
                    if is_evaluated(call) {
                        found.note_object_out_of_sight(namespace);
                    }
                }
                ImportSiteKind::ExportStar(_) => found.note_object_out_of_sight(namespace),
                ImportSiteKind::ImportEquals(import) => {
                    if input.hir[import].flags.contains(Flags::EXPORT) {
                        found.note_object_out_of_sight(namespace);
                    }
                }
                ImportSiteKind::ExportFrom(export) => {
                    for item in input.hir[export].items.iter() {
                        let item = &input.hir[item];
                        let name = input.names.get(item.local).filter(|_| !item.type_only);
                        if let Some(exported) = name.and_then(|it| self.find_export(namespace, it))
                        {
                            found.note_object_out_of_sight(holder_of(exported.id));
                        }
                    }
                }
                ImportSiteKind::JsxRuntime
                | ImportSiteKind::JsxPackage
                | ImportSiteKind::Import(_)
                | ImportSiteKind::Require(_)
                | ImportSiteKind::RequireResolve(_)
                | ImportSiteKind::ImportMetaRequire(_)
                | ImportSiteKind::ImportMetaResolve(_)
                | ImportSiteKind::GetBuiltinModule(_) => {}
            }
        }
    }

    fn look_at_imported_names_handed_on(&self, found: &mut WritesFound) {
        let bound = self.input.bound;
        for (&symbol, source) in &self.aliases {
            let AliasSource::Known(value) = source else {
                continue;
            };
            if self.is_exported(symbol)
                || bound.is_visible_to_eval(symbol)
                || self.is_named_outside(symbol)
            {
                found.note_object_out_of_sight(holder_of(value.path.id));
            }
        }
    }

    pub(super) fn collect_replaced_members(&mut self) {
        if !self.input.runs_tests {
            return;
        }
        let mut found = WritesFound::default();
        self.look_at_loads_of_native_modules(&mut found);
        self.look_at_imported_names_handed_on(&mut found);
        self.look_at_stores_to_globals(&mut found);
        for &call in self.evaluated_calls() {
            self.look_at_call_of_writer(call, &mut found);
        }
        found.followed.shared_sort_unstable();
        for expr in self.evaluated_exprs() {
            if matches!(self.state(expr), ExprState::NotEvaluated) {
                continue;
            }
            self.look_at_member_written(expr, &mut found);
            self.look_at_mention_of_builtin(expr, &mut found);
        }
        let output = &mut self.output;
        output.replaced_members = found.members;
        output.opened_holders = found.opened;
        output.names_added = found.names;
        output.spy_calls = found.spy_calls;
        output.hands_spy_on = found.hands_spy_on;
        output.hands_mock_on = found.hands_mock_on;
        output.resets_modules = found.resets_modules;
        output.stores_loader_functions = found.stores_loader_functions;
    }

    /// `(root => { root.Promise = other })(globalThis)`
    fn writes_promise_through_variable(&self, member: ExprId) -> bool {
        let Some((object, MemberKey::Name(name))) = self.input.hir.member_key(member) else {
            return false;
        };
        self.find_how_member_is_written(member) == Some(WriteRuns::Always)
            && self.may_be_global_promise(object, name)
            && !self.is_behind_test_that_finds_member_missing(member, BuiltinId::Promise)
    }

    pub(super) fn may_be_global_promise(&self, object: ExprId, name: Atom) -> bool {
        self.input.names.get(name) == Some(table::entry(BuiltinId::Promise).name)
            && self.global_object_flows_to(object)
    }

    /// `Object.defineProperty(globalThis, "name", ..)`, `Object.assign(globalThis, { name })` and their like.
    pub(super) fn is_call_that_may_define_global(&self, expr: ExprId, name: Atom) -> bool {
        let hir = self.input.hir;
        let ExprKind::Call(call) = hir[expr].kind else {
            return false;
        };
        let callee = self.state(hir.skip_type_assertions(hir[call].callee));
        let function = mentioned_id(callee).map(table::canonical_id);
        let Some(function) = function.filter(|&it| find_writer(it).is_some()) else {
            return false;
        };
        let mut operands = hir.ids(hir[call].args);
        let is_stub = table::stubs_global(function);
        if !is_stub && !(operands.next()).is_some_and(|it| self.global_object_flows_to(it)) {
            return false;
        }
        let operands: SmallVec<[ExprId; 4]> = operands
            .map(|operand: ExprId| hir.skip_type_assertions(operand))
            .collect();
        let keys_of = |objects: &[ExprId]| {
            let mut walk = WalkOverKeys::default();
            walk.pending
                .extend(objects.iter().copied().map(PlaceOfKeys::Object));
            let mut knows_all = true;
            while let Some(place) = walk.pending.pop() {
                knows_all &= self.step_to_keys(place, &mut walk);
            }
            (walk, knows_all)
        };
        let may_give_value = |descriptor| {
            let (walk, knows_all) = keys_of(&[descriptor]);
            let gives_value = |key| matches!(key, WrittenKey::Text(known::value | known::get));
            (!knows_all || walk.keys.into_iter().any(gives_value))
                && !self.is_descriptor_of_global(descriptor, name)
        };
        let is_name = |key: &WrittenKey| matches!(*key, WrittenKey::Text(text) if text == name);
        match (function, &operands[..]) {
            (
                BuiltinId::ObjectDefineProperty | BuiltinId::ReflectDefineProperty,
                &[key, descriptor],
            ) => self.may_be_key(key, name) && may_give_value(descriptor),
            (BuiltinId::ReflectSet, &[key, value]) => {
                self.may_be_key(key, name) && !self.is_value_of_global(value, name)
            }
            (_, &[key, value]) if is_stub => {
                !self.is_nullish_constant(value)
                    && self.may_be_key(key, name)
                    && !self.is_value_of_global(value, name)
            }
            (BuiltinId::ObjectAssign | BuiltinId::ObjectDefineProperties, sources) => {
                let (walk, _) = keys_of(sources);
                let count_keeping = |object: &ExprId| {
                    let ExprKind::Object(properties) = hir[*object].kind else {
                        return 0;
                    };
                    let has_descriptors =
                        function == BuiltinId::ObjectDefineProperties && sources.contains(object);
                    let keeping = properties.iter().map(|it| &hir[it]).filter(|it| {
                        it.key == PropKey::Name(name)
                            && matches!(it.kind, PropKind::Init | PropKind::Shorthand)
                            && match has_descriptors {
                                true => self.is_descriptor_of_global(it.value, name),
                                false => self.is_value_of_global(it.value, name),
                            }
                    });
                    keeping.count()
                };
                let keeping: usize = walk.objects_seen.iter().map(count_keeping).sum();
                walk.keys.iter().filter(|it| is_name(it)).count() > keeping
            }
            _ => false,
        }
    }

    fn may_be_key(&self, key: ExprId, name: Atom) -> bool {
        let mut keys = self.find_written_keys(key).into_iter().flatten();
        keys.any(|key| matches!(key, WrittenKey::Text(text) if text == name))
    }

    fn skip_stable_variables(&self, value: ExprId) -> ExprId {
        let hir = self.input.hir;
        (0..MOST_VARIABLES_FOLLOWED).fold(hir.skip_type_assertions(value), |value, _| {
            hir.skip_type_assertions(self.find_key_initializer(value))
        })
    }

    /// The bare name throws unless the global exists. `globalThis.name` does not, so fallbacks and `noConflict()` read that.
    pub(super) fn is_value_of_global(&self, value: ExprId, name: Atom) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let value = self.skip_stable_variables(value);
        matches!(hir[value].kind, ExprKind::Ident(it) if it == name)
            && matches!(bound.binding(value), Binding::Free)
            && matches!(self.input.decisions.decision(value), Decision::Unknown)
            && bound.dynamic_lookup_scope(NodeData::Expr(value)).is_none()
    }

    fn is_descriptor_of_global(&self, descriptor: ExprId, name: Atom) -> bool {
        let hir = self.input.hir;
        let is_asked_for = |value| {
            let ExprKind::Call(call) = hir[self.skip_stable_variables(value)].kind else {
                return false;
            };
            let mut operands = hir.ids(hir[call].args);
            matches!(
                self.find_function_run_by(hir[call].callee),
                Some(
                    BuiltinId::ObjectGetOwnPropertyDescriptor
                        | BuiltinId::ReflectGetOwnPropertyDescriptor
                )
            ) && operands
                .next()
                .is_some_and(|it| self.global_object_flows_to(it))
                && operands.next().is_some_and(|it| self.may_be_key(it, name))
        };
        let literal = self.skip_stable_variables(descriptor);
        let ExprKind::Object(properties) = hir[literal].kind else {
            return is_asked_for(descriptor);
        };
        // One in a variable can be given a value later.
        let mut keeps_value = literal == hir.skip_type_assertions(descriptor);
        for property in properties.iter().map(|it| &hir[it]) {
            keeps_value &= match (property.key, property.kind) {
                (_, PropKind::Spread) => is_asked_for(property.value),
                (PropKey::Name(known::value), PropKind::Init | PropKind::Shorthand)
                    if self.is_value_of_global(property.value, name) =>
                {
                    return true;
                }
                (PropKey::Name(key), _) => {
                    !matches!(key, known::value | known::get | known::__proto__)
                }
                _ => false,
            };
        }
        keeps_value
    }

    /// `typeof self !== "undefined"` and its like are not folded, since a program can change those globals.
    fn answer_test_for_global_object(&self, test: ExprId) -> Option<bool> {
        let hir = self.input.hir;
        let ExprKind::Binary { op, left, right } = hir[test].kind else {
            return None;
        };
        let text_of = |side: ExprId| {
            let text = match hir[side].kind {
                ExprKind::String(text) => text,
                ExprKind::Unary {
                    op: UnOp::Typeof,
                    operand,
                } => match self.find_holder_behind(operand) {
                    Some(BuiltinId::GlobalThis) => known::object,
                    _ if self.is_value_of_global(operand, known::window) => known::undefined,
                    _ => return None,
                },
                _ => return None,
            };
            Some(self.input.atoms.bytes(text))
        };
        let order = text_of(left)?.cmp(text_of(right)?);
        match op {
            BinOp::EqEq | BinOp::EqEqEq => Some(order.is_eq()),
            BinOp::NotEq | BinOp::NotEqEq => Some(order.is_ne()),
            BinOp::Lt => Some(order.is_lt()),
            BinOp::Gt => Some(order.is_gt()),
            _ => None,
        }
    }

    #[optimize(size)]
    pub(super) fn is_always_global_object(&self, value: ExprId, steps: u32) -> bool {
        let (hir, bound, decisions) = (self.input.hir, self.input.bound, self.input.decisions);
        let value = self.skip_stable_variables(value);
        if self.find_holder_behind(value) == Some(BuiltinId::GlobalThis) {
            return true;
        }
        let holds = |it| steps > 0 && self.is_always_global_object(it, steps - 1);
        match hir[value].kind {
            ExprKind::Cond { test, branches } => {
                let branches = hir.branches(branches);
                let holds_if_live = |it| decisions.is_dead_expr(it) || holds(it);
                match self.answer_test_for_global_object(test) {
                    Some(true) => holds(branches.yes),
                    Some(false) => holds(branches.no),
                    None => holds_if_live(branches.yes) && holds_if_live(branches.no),
                }
            }
            ExprKind::Binary {
                op: BinOp::Or | BinOp::Nullish,
                left,
                ..
            } => holds(left),
            ExprKind::Ident(_)
                if let Binding::Symbol(variable) = bound.binding(value)
                    && bound.stores_to(variable).is_empty() =>
            {
                let passed = find_values_passed_for(hir, bound, decisions, value, &|name| {
                    self.places_that_write(name)
                });
                passed.is_some_and(|it| !it.is_empty() && it.into_iter().all(holds))
            }
            _ => false,
        }
    }

    pub(super) fn global_object_flows_to(&self, object: ExprId) -> bool {
        let (hir, bound, decisions) = (self.input.hir, self.input.bound, self.input.decisions);
        let mut followed = FxHashSet::default();
        let mut pending = vec![object];
        while let Some(value) = pending.pop() {
            if self.find_holder_behind(value) == Some(BuiltinId::GlobalThis) {
                return true;
            }
            let value = hir.skip_type_assertions(value);
            match hir[value].kind {
                ExprKind::Cond { branches, .. } => {
                    let branches = hir.branches(branches);
                    pending.extend([branches.yes, branches.no]);
                }
                ExprKind::Binary {
                    op: BinOp::Or | BinOp::Nullish,
                    left,
                    right,
                }
                | ExprKind::Assign {
                    target: left,
                    value: right,
                    ..
                } => pending.extend([left, right]),
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Comma,
                    right,
                    ..
                } => pending.push(right),
                ExprKind::Ident(_)
                    if let Binding::Symbol(variable) = bound.binding(value)
                        && followed.insert(variable) =>
                {
                    let passed = find_values_passed_for(hir, bound, decisions, value, &|name| {
                        self.places_that_write(name)
                    });
                    pending.extend(passed.into_iter().flatten());
                    for declaration in bound.symbol(variable).decls.iter() {
                        if let Decl::Var(pattern) = *declaration {
                            pending.extend(bound.pat_parent[pattern.idx()].initializer(hir).some());
                        }
                    }
                    for store in bound.stores_to(variable) {
                        let target = self.outermost_assertion_of(store.target);
                        if let Parent::Expr(assignment) = bound.parent_of_expr(target) {
                            pending.push(assignment);
                        }
                    }
                }
                _ => {}
            }
        }
        false
    }

    fn collect_writes_in_executable(&mut self) {
        if self.input.dialect != SourceDialect::Program {
            return;
        }
        let mut found = WritesFound::default();
        self.look_at_stores_to_globals(&mut found);
        let mut holders = self.output.mentioned.iter().map(|&id| holder_of(id));
        if holders.any(|it| it == BuiltinId::GlobalThis || takes_names_that_a_file_spells(it)) {
            for &call in self.evaluated_calls() {
                self.look_at_call_of_writer(call, &mut found);
            }
            for expr in self.evaluated_exprs() {
                if matches!(self.state(expr), ExprState::NotEvaluated) {
                    continue;
                }
                self.look_at_member_written(expr, &mut found);
                found.replaces_promise |= self.writes_promise_through_variable(expr);
            }
        }
        self.output.replaces_promise = found.replaces_promise;
        let names = self.input.names;
        found.names.retain(|&(holder, name)| {
            let member = names.get(name).map(|name| table::member(holder, name));
            takes_names_that_a_file_spells(holder)
                && !matches!(member, Some(MemberLookup::Found(_)))
        });
        self.output.names_added = found.names;
    }

    pub(super) fn collect_names_added(&mut self) {
        if !self.input.runs_tests {
            self.collect_writes_in_executable();
        }
        let names = &mut self.output.names_added;
        let mut seen = FxHashSet::default();
        names.retain(|&name| seen.insert(name));
        names.shared_sort_by_key(|name| name.0);
    }
}
