mod dead_zone;
mod heritage;
#[cfg(test)]
mod tests;
mod unused;

use core::cell::{Cell, RefCell};
use std::sync::OnceLock;

use bun_js_parser::defines_table::{
    GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING,
    GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES, is_pure_global_identifier,
};
use bun_sema::atom::{Atom, Interner, known};
use bun_sema::bind::{Binding, BindingStability, Bound, CodeUnit, CommonJsVariable, Decl, Parent};
use bun_sema::file_analysis::FileAnalysis;
use bun_sema::fold::{Constant, Decision, FoldedValue, TreeNode, push_children};
use bun_sema::hir::{
    self, BinOp, Chain, ClassId, EnumId, EnumMemberId, ExprId, ExprKind, Flags, FnBody,
    ImportEqualsId, ImportEqualsTarget, ImportPhase, JsxId, MemberId, MemberKey, MemberKind,
    ModifierId, ModifierKind, NameKind, NodeData, PatId, PatKind, PropId, PropKey, PropKind, Span,
    StmtId, StmtKind, UnOp, VarDeclId, VarKind,
};
use bun_sema::module_format::ModuleFormat;
use bun_sema::program::{FileId, Files, Sym};
use bun_sema::util::SharedSort;
use rustc_hash::FxHashMap;
use smallvec::SmallVec;

use crate::builtins::table::{self, BuiltinFlags};
use crate::builtins::{BuiltinId, BuiltinKind, Mutability, Resolved, ResolvedBuiltins};
use crate::load::sources::parsed_source;
use crate::lower::SourceKind;
use crate::modules::{ImportBinding, Member, ModuleGraph, ModuleRef};
use crate::options::RemovableOptions;

#[derive(Copy, Clone, PartialEq, Eq)]
enum Primitive {
    Unknown,
    Mixed,
    Null,
    Undefined,
    Boolean,
    Number,
    String,
    BigInt,
}

impl Primitive {
    fn of_constant(constant: Constant) -> Primitive {
        match constant {
            Constant::Undefined => Primitive::Undefined,
            Constant::Null => Primitive::Null,
            Constant::Boolean(_) => Primitive::Boolean,
            Constant::Number(_) => Primitive::Number,
            Constant::String(_) => Primitive::String,
            Constant::BigInt(_) => Primitive::BigInt,
        }
    }

    fn merge(self, other: Primitive) -> Primitive {
        if self == Primitive::Unknown || other == Primitive::Unknown {
            Primitive::Unknown
        } else if self == other {
            self
        } else {
            Primitive::Mixed
        }
    }

    fn is_one_kind(self) -> bool {
        !matches!(self, Primitive::Unknown | Primitive::Mixed)
    }
}

/// `&&`, `||`, `??` or `+`, where both operands can run.
fn primitive_of_operator(op: BinOp, left: Primitive, right: Primitive) -> Primitive {
    match (op, left, right) {
        (BinOp::And | BinOp::Or, left, right) => left.merge(right),
        (BinOp::Nullish, Primitive::Null | Primitive::Undefined, right) => right,
        (BinOp::Nullish, Primitive::Unknown, _)
        | (BinOp::Nullish, Primitive::Mixed, Primitive::Unknown) => Primitive::Unknown,
        (BinOp::Nullish, left, _) => left,
        (_, Primitive::String, _) | (_, _, Primitive::String) => Primitive::String,
        (_, Primitive::BigInt, _) | (_, _, Primitive::BigInt) => Primitive::BigInt,
        (_, left, right) if left.is_one_kind() && right.is_one_kind() => Primitive::Number,
        _ => Primitive::Mixed,
    }
}

/// The place of a builtin in the path that names it.
#[derive(Clone, Copy, PartialEq, Eq)]
enum PlaceInPath {
    Member,
    Global,
}

fn is_read_without_code(builtin: BuiltinId, place: PlaceInPath) -> bool {
    let entry = table::entry(builtin);
    match entry.kind {
        BuiltinKind::DataProperty => {
            place == PlaceInPath::Global && entry.flags.contains(BuiltinFlags::IS_LAZILY_CREATED)
        }
        BuiltinKind::Accessor | BuiltinKind::NativeBinding => false,
        _ => place == PlaceInPath::Global || !entry.flags.contains(BuiltinFlags::IS_LAZILY_CREATED),
    }
}

fn find_path(names: &[&[u8]]) -> Option<BuiltinId> {
    let (first, members) = names.split_first()?;
    let global = table::global(table::find_name(first)?)?;
    members.iter().try_fold(global, |holder, name| {
        table::own_member(table::canonical_id(holder), table::find_name(name)?)
    })
}

pub(crate) fn is_read_left_out_by_bun_run(member: BuiltinId) -> bool {
    static READS: OnceLock<Vec<BuiltinId>> = OnceLock::new();
    let reads = READS.get_or_init(|| {
        let paths = GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES
            .iter()
            .chain(GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING);
        let mut reads: Vec<BuiltinId> = paths.filter_map(|names| find_path(names)).collect();
        reads.shared_sort_unstable();
        reads
    });
    reads.binary_search(&member).is_ok()
}

pub(crate) fn is_name_left_out_by_bun_run(name: &[u8]) -> bool {
    is_pure_global_identifier(name)
}

fn is_arithmetic(op: BinOp) -> bool {
    matches!(
        op,
        BinOp::Add
            | BinOp::Sub
            | BinOp::Mul
            | BinOp::Div
            | BinOp::Rem
            | BinOp::Pow
            | BinOp::Shl
            | BinOp::Shr
            | BinOp::UShr
            | BinOp::BitAnd
            | BinOp::BitOr
            | BinOp::BitXor
    )
}

fn find_written_name(key: PropKey, name_kind: NameKind) -> Option<Atom> {
    let is_written_name = matches!(name_kind, NameKind::Identifier | NameKind::StringLiteral);
    match key {
        PropKey::Name(name) if is_written_name => Some(name),
        PropKey::Name(_) | PropKey::None | PropKey::Private(_) | PropKey::Computed(_) => None,
    }
}

#[derive(Default)]
pub(crate) struct ClassChecks {
    pub heritage: bool,
    pub keys: SmallVec<[MemberId; 2]>,
}

impl ClassChecks {
    pub(crate) fn is_empty(&self) -> bool {
        !self.heritage && self.keys.is_empty()
    }
}

pub(crate) struct Removable<'a, 's> {
    files: &'a Files<'s>,
    pub hir: &'a hir::File<'s>,
    pub bound: &'a Bound<'s>,
    pub analysis: &'a FileAnalysis<'s>,
    pub builtins: &'a ResolvedBuiltins,
    pub atoms: &'a Interner<'s>,
    pub options: RemovableOptions,
    hoists_classes: bool,
    modules: Option<(&'a ModuleGraph, FileId)>,
    member_constants: RefCell<FxHashMap<EnumMemberId, Option<Primitive>>>,
    /// Every member with a lower number has an entry in `member_constants`.
    settled_members: Cell<u32>,
    parents_above_long_chains: RefCell<FxHashMap<ExprId, Parent>>,
    is_value_taken: Cell<bool>,
    is_below_void: Cell<bool>,
    has_class_that_may_throw: Cell<bool>,
}

impl<'a, 's> Removable<'a, 's> {
    pub(crate) fn new(
        files: &'a Files<'s>,
        file: FileId,
        options: RemovableOptions,
    ) -> Option<Removable<'a, 's>> {
        let (builtins, analysis) = (&parsed_source(files, file)?.builtins, files.analysis(file));
        Some(Removable::of_file(files, file, analysis, builtins, options))
    }

    pub(crate) fn of_file(
        files: &'a Files<'s>,
        file: FileId,
        analysis: &'a FileAnalysis<'s>,
        builtins: &'a ResolvedBuiltins,
        options: RemovableOptions,
    ) -> Removable<'a, 's> {
        let kind = parsed_source(files, file).and_then(|source| source.kind.lowering_kind());
        Removable {
            files,
            hir: files.hir(file),
            bound: files.bound(file),
            analysis,
            builtins,
            atoms: &files.atoms,
            options,
            hoists_classes: kind == Some(SourceKind::Program),
            modules: None,
            member_constants: RefCell::default(),
            settled_members: Cell::new(0),
            parents_above_long_chains: RefCell::default(),
            is_value_taken: Cell::new(false),
            is_below_void: Cell::new(false),
            has_class_that_may_throw: Cell::new(false),
        }
    }

    pub(crate) fn with_modules(self, modules: &'a ModuleGraph, file: FileId) -> Removable<'a, 's> {
        Removable {
            modules: Some((modules, file)),
            ..self
        }
    }

    fn with_value_taken<T>(&self, is_taken: bool, ask: impl FnOnce() -> T) -> T {
        let before = self.is_value_taken.replace(is_taken);
        let answer = ask();
        self.is_value_taken.set(before);
        answer
    }

    /// `void` leaves out a read of a name that has no value yet. It leaves out nothing if a class
    /// below it extends a value or converts a key: see `can_skip_evaluating` in the parser.
    fn below_void(&self, ask: impl Fn() -> bool) -> bool {
        if self.is_below_void.get() {
            return ask();
        }
        self.has_class_that_may_throw.set(false);
        self.is_below_void.set(true);
        let answer = ask();
        self.is_below_void.set(false);
        answer && (!self.has_class_that_may_throw.get() || ask())
    }

    fn may_run_before(&self, modules: &ModuleGraph, file: FileId, exporter: FileId) -> bool {
        let (importer, exporter) = (ModuleRef::File(file), ModuleRef::File(exporter));
        if self.is_below_void.get() {
            modules.may_run_before_on_one_ring(importer, exporter)
        } else {
            modules.may_run_before(importer, exporter)
        }
    }

    pub(crate) fn stored_value(&self, value: ExprId) -> bool {
        self.with_value_taken(true, || self.expression(value))
    }

    pub(crate) fn statement(&self, statement: StmtId) -> bool {
        let hir = self.hir;
        if self.never_runs(statement) || hir.is_erased_statement(statement) {
            return true;
        }
        match hir[statement].kind {
            StmtKind::Empty
            | StmtKind::Directive { .. }
            | StmtKind::Fn(_)
            | StmtKind::Interface(_)
            | StmtKind::TypeAlias(_)
            | StmtKind::ExportAsNamespace(_)
            | StmtKind::Import(_)
            | StmtKind::ExportNamed(_) => true,
            StmtKind::Expr(expression) => {
                self.with_value_taken(false, || self.expression(expression))
            }
            StmtKind::ExportDefault(expression) => self.stored_value(expression),
            StmtKind::Var(declarations) => declarations.iter().all(|it| self.declaration(it)),
            StmtKind::Class(class) => self.class(class),
            StmtKind::Enum(declaration) => self.enumeration(declaration),
            StmtKind::Module(namespace) => !self.bound.makes_namespace_object(hir, namespace),
            StmtKind::ImportEquals(alias) => self.import_equals(alias),
            StmtKind::If { test, yes, no } => {
                self.stored_value(test) && self.never_runs(yes) && self.never_runs(no)
            }
            StmtKind::Try {
                block, finalizer, ..
            } => self.enclosed_block(block) && self.enclosed_block(finalizer),
            StmtKind::ExportStar { type_only, .. } => type_only,
            _ => false,
        }
    }

    pub(crate) fn declaration(&self, declaration: VarDeclId) -> bool {
        let node = &self.hir[declaration];
        if node.flags.contains(Flags::AMBIENT) {
            return true;
        }
        let disposes_nothing = match node.kind {
            VarKind::Var | VarKind::Let | VarKind::Const => true,
            VarKind::Using => {
                let value = node.init.some().and_then(|value| self.literal(value));
                node.init.is_none() || matches!(value, Some(Primitive::Null | Primitive::Undefined))
            }
            VarKind::AwaitUsing => false,
        };
        disposes_nothing
            && self.with_value_taken(true, || {
                self.pattern(node.pat, node.init) && self.expression(node.init)
            })
    }

    pub(crate) fn pattern(&self, pattern: PatId, value: ExprId) -> bool {
        let hir = self.hir;
        let literal = value
            .some()
            .map(|value| hir[hir.skip_type_assertions(value)].kind);
        match hir[pattern].kind {
            PatKind::Missing => true,
            PatKind::Ident(_) => self
                .bound
                .dynamic_lookup_scope(NodeData::Pat(pattern))
                .is_none(),
            PatKind::Array(elements) => {
                matches!(literal, Some(ExprKind::Array(_)))
                    && elements.iter().all(|element| {
                        let element = &hir[element];
                        let binds_a_name = match hir[element.pat].kind {
                            PatKind::Missing | PatKind::Ident(_) => true,
                            PatKind::Object(_) | PatKind::Array(_) => false,
                        };
                        binds_a_name && self.expression(element.default)
                    })
            }
            PatKind::Object(properties) => {
                let Some(ExprKind::Object(written)) = literal else {
                    return false;
                };
                if !written.iter().all(|property| self.has_plain_key(property)) {
                    return false;
                }
                let mut last_written_under = FxHashMap::<Atom, PropId>::default();
                for property in written.iter() {
                    let node = &hir[property];
                    if let Some(name) = find_written_name(node.key, node.name_kind) {
                        last_written_under.insert(name, property);
                    }
                }
                properties.iter().all(|property| {
                    let property = &hir[property];
                    let name = find_written_name(property.key, property.name_kind);
                    let written = name.and_then(|name| last_written_under.get(&name).copied());
                    let read = written.and_then(|written| self.find_data_of_property(written));
                    !property.is_rest
                        && self.expression(property.default)
                        && read.is_some_and(|read| self.pattern(property.value, read))
                })
            }
        }
    }

    pub(crate) fn class(&self, class: ClassId) -> bool {
        self.find_class_checks(class)
            .is_some_and(|checks| checks.is_empty())
    }

    pub(crate) fn find_class_of_declaration(&self, declaration: VarDeclId) -> Option<ClassId> {
        let node = &self.hir[declaration];
        let is_plain = matches!(node.kind, VarKind::Var | VarKind::Let | VarKind::Const);
        match self.hir[node.init.some()?].kind {
            ExprKind::Class(class) if is_plain && self.pattern(node.pat, node.init) => Some(class),
            _ => None,
        }
    }

    pub(crate) fn find_class_checks(&self, class: ClassId) -> Option<ClassChecks> {
        let node = &self.hir[class];
        let mut checks = ClassChecks::default();
        if node.flags.contains(Flags::AMBIENT) {
            return Some(checks);
        }
        if node.extends.is_some() {
            self.has_class_that_may_throw.set(true);
        }
        if self.has_decorator(node.modifiers)
            || !node.other_extends.is_empty()
            || !self.with_value_taken(self.has_valid_heritage(class), || {
                self.expression(node.extends)
            })
        {
            return None;
        }
        checks.heritage = !self.has_valid_heritage(class);
        for member in node.members.iter() {
            if self.member(member)? {
                checks.keys.push(member);
            }
        }
        Some(checks)
    }

    pub(crate) fn expression(&self, expression: ExprId) -> bool {
        self.decided_expression(expression)
            .unwrap_or_else(|| self.undecided_expression(expression))
    }

    fn decided_expression(&self, expression: ExprId) -> Option<bool> {
        let decisions = &self.analysis.decisions;
        if expression.is_none() || decisions.is_dead_expr(expression) {
            return Some(true);
        }
        match decisions.decision(expression) {
            Decision::Constant(_) | Decision::Data(_) => return Some(true),
            Decision::GlobalPath(_) | Decision::DeferredData => return Some(false),
            Decision::Unknown => {}
        }
        let is_constant =
            !decisions.reads_member(expression) && self.find_constant(expression).is_some();
        is_constant.then_some(true)
    }

    fn undecided_expression(&self, expression: ExprId) -> bool {
        let hir = self.hir;
        match hir[expression].kind {
            ExprKind::Ident(_) => self.identifier(expression),
            ExprKind::Template { exprs } => hir.ids(exprs).all(|substitution| {
                self.expression(substitution) && self.primitive(substitution) != Primitive::Unknown
            }),
            ExprKind::Array(items) => hir
                .ids(items)
                .all(|item| self.expression(item) || self.is_spread_of_removable_literal(item)),
            ExprKind::Object(properties) => {
                properties.iter().all(|property| self.property(property))
            }
            ExprKind::Class(class) => self.class(class),
            ExprKind::Dot { .. } | ExprKind::Index { .. } => self.member_read(expression),
            ExprKind::Call(call) | ExprKind::New(call) => {
                let is_construction = matches!(hir[expression].kind, ExprKind::New(_));
                let call = &hir[call];
                let is_marked = call.is_pure && !self.options.ignores_pure_annotations;
                (is_marked || (is_construction && self.constructs_without_effects(call)))
                    && self.analysis.import_site_of_call(expression).is_none()
                    && self.reads_only_initialized_names(call.callee)
                    && hir.ids(call.args).all(|argument| self.expression(argument))
            }
            ExprKind::Unary { op, operand } => self.unary(op, operand),
            ExprKind::Binary { op, left, right } => self.binary(op, left, right),
            ExprKind::Cond { test, branches } => {
                let branches = hir.branches(branches);
                let is_removable = |branch: ExprId, is_yes_branch: bool| {
                    self.is_guarded_free_name(branch, test, is_yes_branch)
                        || self.expression(branch)
                };
                self.expression(test)
                    && !self.is_decided_by_member_read(test, &[branches.yes, branches.no])
                    && is_removable(branches.yes, true)
                    && is_removable(branches.no, false)
            }
            ExprKind::As { expr, .. }
            | ExprKind::Satisfies { expr, .. }
            | ExprKind::AsConst(expr)
            | ExprKind::NonNull(expr)
            | ExprKind::Instantiation { expr, .. } => self.expression(expr),
            ExprKind::Jsx(element) => self.jsx(element),
            ExprKind::PrivateIdentifier(_)
            | ExprKind::Super
            | ExprKind::TaggedTemplate(_)
            | ExprKind::Assign { .. }
            | ExprKind::Spread(_)
            | ExprKind::Await(_)
            | ExprKind::Yield { .. }
            | ExprKind::ImportCall { .. }
            | ExprKind::NewTarget(_) => false,
            _ => true,
        }
    }

    fn is_spread_of_removable_literal(&self, item: ExprId) -> bool {
        let ExprKind::Spread(spread) = self.hir[item].kind else {
            return false;
        };
        let spread = self.hir.skip_type_assertions(spread);
        matches!(self.hir[spread].kind, ExprKind::Array(_)) && self.expression(spread)
    }

    fn constructs_without_effects(&self, call: &hir::Call) -> bool {
        let hir = self.hir;
        let callee = hir.skip_type_assertions(call.callee);
        if self.find_static_binding(callee) != Some(Binding::Free) {
            return false;
        }
        let Some(constructor) = self.builtins.builtin_of_expression(callee) else {
            return false;
        };
        let is_left_out = self.options.minifies_syntax()
            && (!self.is_value_taken.get() || !self.options.has_no_bundle);
        let may_be_replaced = matches!(
            self.builtins.of_expr(callee),
            Some(Resolved::Builtin(path)) if path.mutability != Mutability::AlwaysLocked
        );
        if may_be_replaced && !is_left_out {
            return false;
        }
        let mut arguments = hir.ids(call.args);
        let (Some(argument), None) = (arguments.next(), arguments.next()) else {
            return call.args.is_empty()
                && matches!(
                    constructor,
                    BuiltinId::Map
                        | BuiltinId::Set
                        | BuiltinId::WeakMap
                        | BuiltinId::WeakSet
                        | BuiltinId::Date
                );
        };
        let argument = hir.skip_type_assertions(argument);
        let is_nullish = matches!(
            self.literal(argument),
            Some(Primitive::Null | Primitive::Undefined)
        ) || matches!(hir[argument].kind, ExprKind::Null);
        let elements = match hir[argument].kind {
            ExprKind::Array(elements) => Some(elements),
            _ => None,
        };
        match constructor {
            BuiltinId::Set => is_nullish || elements.is_some(),
            BuiltinId::Map => {
                is_nullish
                    || elements.is_some_and(|elements| {
                        hir.ids(elements).all(|element| {
                            let element = hir.skip_type_assertions(element);
                            matches!(hir[element].kind, ExprKind::Array(_))
                        })
                    })
            }
            BuiltinId::WeakMap | BuiltinId::WeakSet => {
                is_nullish || elements.is_some_and(|elements| elements.is_empty())
            }
            BuiltinId::Date => matches!(
                self.primitive(argument),
                Primitive::Null
                    | Primitive::Undefined
                    | Primitive::Boolean
                    | Primitive::Number
                    | Primitive::String
            ),
            _ => false,
        }
    }

    fn never_runs(&self, statement: StmtId) -> bool {
        statement.is_none() || self.analysis.decisions.is_dead_stmt(statement)
    }

    fn enclosed_block(&self, block: StmtId) -> bool {
        let hir = self.hir;
        if self.never_runs(block) {
            return true;
        }
        let StmtKind::Block(statements) = hir[block].kind else {
            return false;
        };
        hir.ids(statements).all(|statement| {
            let kind = hir[statement].kind;
            let stays_inside = if let StmtKind::Var(declarations) = kind {
                declarations
                    .iter()
                    .all(|declaration| hir[declaration].kind != VarKind::Var)
            } else {
                matches!(
                    kind,
                    StmtKind::Empty | StmtKind::Expr(_) | StmtKind::Class(_) | StmtKind::Try { .. }
                )
            };
            stays_inside && self.statement(statement)
        })
    }

    fn enumeration(&self, declaration: EnumId) -> bool {
        let hir = self.hir;
        hir[declaration].members.iter().all(|member| {
            let node = &hir[member];
            let is_known = self.member_constant(member).is_some()
                && !self.analysis.decisions.reads_member(node.init);
            node.computed_name.is_none() && (is_known || self.stored_value(node.init))
        })
    }

    fn import_equals(&self, alias: ImportEqualsId) -> bool {
        let node = &self.hir[alias];
        if node.flags.intersects(Flags::TYPE_ONLY | Flags::AMBIENT) {
            return true;
        }
        match node.target {
            ImportEqualsTarget::Require(_) => false,
            ImportEqualsTarget::Entity(names) => {
                let is_name_of_file = match self.bound.entity_root_binding(alias) {
                    Binding::Symbol(symbol) => {
                        self.bound.binding_stability(symbol) != BindingStability::ContainerMember
                    }
                    Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => false,
                };
                !node.flags.contains(Flags::EXPORT) || (names.len() == 1 && is_name_of_file)
            }
        }
    }

    fn has_decorator(&self, modifiers: Span<ModifierId>) -> bool {
        modifiers
            .iter()
            .any(|modifier| match self.hir[modifier].kind {
                ModifierKind::Decorator(_) => true,
                ModifierKind::Keyword(_) => false,
            })
    }

    fn member_key(&self, member: MemberId) -> Option<bool> {
        let hir = self.hir;
        let node = &hir[member];
        let is_static = node.flags.contains(Flags::STATIC);
        let key = match node.key {
            PropKey::None | PropKey::Private(_) => return Some(false),
            PropKey::Name(name) => {
                return (!is_static || name != known::prototype).then_some(false);
            }
            PropKey::Computed(key) => hir.skip_type_assertions(key),
        };
        let is_reference = matches!(hir[key].kind, ExprKind::Ident(_) | ExprKind::Dot { .. });
        if let Some(literal) = self.literal(key) {
            if !(self.analysis.decisions).is_constant_under_minify_syntax(hir, key)
                && self.find_enum_member(key).is_none()
            {
                self.has_class_that_may_throw.set(true);
            }
            let may_be_prototype = literal == Primitive::String
                && self
                    .find_string(key)
                    .is_none_or(|text| text == known::prototype);
            return (!is_static || !may_be_prototype).then_some(false);
        }
        if !is_reference || !self.stored_value(key) {
            return None;
        }
        match self.builtins.of_pure_expr(key) {
            Some(Resolved::Builtin(path))
                if path.mutability == Mutability::AlwaysLocked
                    && table::well_known_symbol(path.id).is_some() =>
            {
                Some(false)
            }
            _ => (!is_static).then_some(true),
        }
    }

    fn member(&self, member: MemberId) -> Option<bool> {
        let hir = self.hir;
        if !hir::has_runtime_member(hir, member) {
            return Some(false);
        }
        let node = &hir[member];
        let converts_key = self.member_key(member)?;
        if self.has_decorator(node.modifiers) {
            return None;
        }
        let is_removable = match node.kind {
            MemberKind::Property => {
                !node.flags.contains(Flags::STATIC) || self.stored_value(node.init)
            }
            MemberKind::StaticBlock => match node.func.some().map(|block| hir[block].body) {
                Some(FnBody::Block(statements)) => hir
                    .ids(statements)
                    .all(|statement| self.statement(statement)),
                Some(FnBody::None | FnBody::Expr(_)) | None => false,
            },
            MemberKind::CallSignature
            | MemberKind::ConstructSignature
            | MemberKind::IndexSignature => true,
            _ => {
                let mut parameters = hir[node.func].params.iter();
                parameters.all(|parameter| !self.has_decorator(hir.param_modifiers(parameter)))
            }
        };
        is_removable.then_some(converts_key)
    }

    fn property(&self, property: PropId) -> bool {
        let node = &self.hir[property];
        let has_plain_key = match node.key {
            PropKey::None | PropKey::Name(_) | PropKey::Private(_) => true,
            PropKey::Computed(key) => self.literal(key).is_some(),
        };
        let copies_nothing = !matches!(node.kind, PropKind::Spread);
        has_plain_key && copies_nothing && self.expression(node.value)
    }

    fn has_plain_key(&self, property: PropId) -> bool {
        let node = &self.hir[property];
        let name = find_written_name(node.key, node.name_kind);
        node.kind != PropKind::Spread && name.is_some_and(|name| name != known::__proto__)
    }

    fn find_data_of_property(&self, property: PropId) -> Option<ExprId> {
        let node = &self.hir[property];
        match node.kind {
            PropKind::Init | PropKind::Shorthand | PropKind::Method => Some(node.value),
            PropKind::Getter | PropKind::Setter | PropKind::Spread => None,
        }
    }

    fn jsx(&self, element: JsxId) -> bool {
        let hir = self.hir;
        let node = &hir[element];
        !self.options.ignores_pure_annotations
            && !self.options.jsx_has_side_effects
            && self.expression(node.tag)
            && node.attrs.iter().all(|attribute| self.property(attribute))
            && hir.ids(node.children).all(|child| self.expression(child))
    }

    fn unary(&self, op: UnOp, operand: ExprId) -> bool {
        match op {
            UnOp::Void => {
                self.below_void(|| self.with_value_taken(false, || self.expression(operand)))
            }
            UnOp::Not => self.expression(operand),
            UnOp::Typeof => {
                let name = self.hir.skip_type_assertions(operand);
                match self.find_static_binding(name) {
                    Some(_) => self.is_name_initialized(name),
                    None => self.expression(operand),
                }
            }
            UnOp::Minus if self.hir.is_decimal_literal(operand) => true,
            UnOp::Plus | UnOp::Minus => self.has_folded_sign(operand),
            _ => false,
        }
    }

    fn binary(&self, op: BinOp, left: ExprId, right: ExprId) -> bool {
        self.with_value_taken(self.is_value_taken.get(), || {
            self.binary_chain(op, left, right)
        })
    }

    /// A chain of operators nests on the left, as deep as it is long.
    fn binary_chain(&self, mut op: BinOp, mut left: ExprId, mut right: ExprId) -> bool {
        let mut outer: SmallVec<[(BinOp, ExprId, ExprId, bool); 2]> = SmallVec::new();
        let is_innermost_removable = loop {
            if !self.converts_nothing(op, left, right) {
                return false;
            }
            outer.push((op, left, right, self.is_value_taken.get()));
            if op == BinOp::Comma {
                self.is_value_taken.set(false);
            }
            if let Some(is_removable) = self.decided_expression(left) {
                break is_removable;
            }
            match self.hir[left].kind {
                ExprKind::Binary {
                    op: inner_op,
                    left: inner_left,
                    right: inner_right,
                } => (op, left, right) = (inner_op, inner_left, inner_right),
                _ => break self.undecided_expression(left),
            }
        };
        is_innermost_removable
            && outer.iter().rev().all(|&(op, left, right, is_taken)| {
                self.is_value_taken.set(is_taken);
                let is_guarded = matches!(op, BinOp::Or | BinOp::And)
                    && self.is_guarded_free_name(right, left, op == BinOp::And);
                !self.is_decided_by_member_read(left, &[right])
                    && (is_guarded || self.expression(right))
            })
    }

    fn converts_nothing(&self, op: BinOp, left: ExprId, right: ExprId) -> bool {
        match op {
            BinOp::EqEqEq
            | BinOp::NotEqEq
            | BinOp::Comma
            | BinOp::Nullish
            | BinOp::Or
            | BinOp::And => true,
            BinOp::EqEq | BinOp::NotEq => {
                let kind = self.primitive(left);
                kind.is_one_kind() && kind == self.primitive(right)
            }
            BinOp::Lt | BinOp::Le | BinOp::Gt | BinOp::Ge => {
                let kind = self.primitive(left);
                matches!(
                    kind,
                    Primitive::String | Primitive::Number | Primitive::BigInt
                ) && kind == self.primitive(right)
            }
            _ => false,
        }
    }

    fn is_decided_by_member_read(&self, test: ExprId, arms: &[ExprId]) -> bool {
        let decisions = &self.analysis.decisions;
        decisions.reads_member(test) && arms.iter().any(|&arm| decisions.is_dead_expr(arm))
    }

    fn identifier(&self, identifier: ExprId) -> bool {
        if !self.bound.is_evaluated_ident(identifier) {
            return true;
        }
        match self.find_static_binding(identifier) {
            Some(Binding::Symbol(symbol)) => match self.bound.binding_stability(symbol) {
                BindingStability::ContainerMember => self.inlined_member(identifier).is_some(),
                _ => self.is_initialized_at(identifier, symbol),
            },
            Some(Binding::Arguments(unit)) => match unit {
                CodeUnit::Function(_) => true,
                CodeUnit::File | CodeUnit::FieldInitializer(_) => false,
            },
            Some(Binding::CommonJs(variable)) => match variable {
                CommonJsVariable::Module | CommonJsVariable::Exports => {
                    self.analysis.module_format == ModuleFormat::CommonJs
                }
                _ => false,
            },
            Some(Binding::Free) => self.is_builtin_read(identifier),
            None => false,
        }
    }

    fn find_static_binding(&self, name: ExprId) -> Option<Binding> {
        let is_static = matches!(self.hir[name].kind, ExprKind::Ident(_))
            && self.bound.is_evaluated_ident(name)
            && self
                .bound
                .dynamic_lookup_scope(NodeData::Expr(name))
                .is_none();
        is_static.then(|| self.bound.binding(name))
    }

    fn find_free_name(&self, expression: ExprId) -> Option<Atom> {
        let name = self.hir.skip_type_assertions(expression);
        let ExprKind::Ident(text) = self.hir[name].kind else {
            return None;
        };
        (self.find_static_binding(name) == Some(Binding::Free)).then_some(text)
    }

    fn find_link(&self, expression: ExprId) -> Option<(ExprId, Atom)> {
        let hir = self.hir;
        let (ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. }) = hir[expression].kind
        else {
            return None;
        };
        match hir.member_key(expression)? {
            (object, MemberKey::Name(name)) if chain == Chain::No => {
                Some((hir.skip_type_assertions(object), name))
            }
            (_, MemberKey::Name(_) | MemberKey::PrivateName(_) | MemberKey::Computed(_)) => None,
        }
    }

    fn member_read(&self, expression: ExprId) -> bool {
        let Some((object, _)) = self.find_link(expression) else {
            return false;
        };
        if matches!(self.hir[object].kind, ExprKind::ImportMeta) {
            let property = self.builtins.builtin_of_expression(expression);
            return !matches!(
                property,
                Some(BuiltinId::ImportMetaMain | BuiltinId::ImportMetaHot)
            );
        }
        let is_export_of_namespace = match self.find_static_binding(object) {
            Some(Binding::Symbol(symbol)) => match *self.bound.symbol(symbol).decls {
                [Decl::ImportNamespace(import)] => {
                    let object = self.builtins.of_symbol(symbol);
                    let is_global = object.is_some_and(|object| {
                        table::entry(object.id).holder == Some(BuiltinId::GlobalThis)
                    });
                    self.hir[import].phase == ImportPhase::Evaluation && !is_global
                }
                _ => false,
            },
            Some(Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free) | None => false,
        };
        ((is_export_of_namespace || self.is_bound_to_binding(expression, object))
            && self.is_member_initialized(expression))
            || self.inlined_member(expression).is_some()
            || self.is_builtin_read(expression)
    }

    fn is_bound_to_binding(&self, member: ExprId, object: ExprId) -> bool {
        let Some(Binding::Symbol(symbol)) = self.find_static_binding(object) else {
            return false;
        };
        // `lib.f; var lib = require("./x.mjs");` reads a member of undefined.
        self.has_initializer_run_at(object, symbol)
            && self.modules.is_some_and(|(modules, file)| {
                matches!(modules.member(file, member), Some(Member::Binding(_)))
            })
    }

    fn is_builtin_read(&self, expression: ExprId) -> bool {
        let Some(steps) = self.builtins.global_path(self.hir, self.bound, expression) else {
            return false;
        };
        let Some((global, members)) = steps.split_last() else {
            return false;
        };
        let is_locked = steps
            .iter()
            .all(|step| step.mutability == Mutability::AlwaysLocked);
        let is_unused = !self.is_value_taken.get();
        let mut is_left_out = false;
        let is_name_left_out = || {
            let name = self.find_free_name(expression);
            (is_unused || !self.options.has_no_bundle)
                && name.is_some_and(|name| is_name_left_out_by_bun_run(self.atoms.bytes(name)))
        };
        (is_locked || (members.is_empty() && is_name_left_out()))
            && members.iter().all(|member| {
                is_left_out |= is_unused && is_read_left_out_by_bun_run(member.id);
                is_read_without_code(member.id, PlaceInPath::Member)
                    && (is_left_out || !table::entry(member.id).is_added_at_first_read)
            })
            && is_read_without_code(global.id, PlaceInPath::Global)
    }

    fn is_guarded_free_name(&self, value: ExprId, guard: ExprId, is_yes_branch: bool) -> bool {
        let hir = self.hir;
        let Some(name) = self.find_free_name(value) else {
            return false;
        };
        let ExprKind::Binary { op, left, right } = hir[hir.skip_type_assertions(guard)].kind else {
            return false;
        };
        let (tested, text, is_flipped) = match self.find_string(left) {
            Some(text) => (right, text, true),
            None => match self.find_string(right) {
                Some(text) => (left, text, false),
                None => return false,
            },
        };
        let ExprKind::Unary {
            op: UnOp::Typeof,
            operand,
        } = hir[hir.skip_type_assertions(tested)].kind
        else {
            return false;
        };
        if self.find_free_name(operand) != Some(name) {
            return false;
        }
        let is_undefined = text == known::undefined;
        let is_before_undefined = self.atoms.bytes(text) == b"u";
        match op {
            BinOp::EqEqEq | BinOp::EqEq => is_undefined != is_yes_branch,
            BinOp::NotEqEq | BinOp::NotEq => is_undefined == is_yes_branch,
            BinOp::Lt | BinOp::Le => is_before_undefined && is_yes_branch != is_flipped,
            BinOp::Gt | BinOp::Ge => is_before_undefined && is_yes_branch == is_flipped,
            _ => false,
        }
    }

    fn find_string(&self, expression: ExprId) -> Option<Atom> {
        match self.find_constant(self.hir.skip_type_assertions(expression)) {
            Some(Constant::String(text)) => Some(text),
            Some(
                Constant::Undefined
                | Constant::Null
                | Constant::Boolean(_)
                | Constant::Number(_)
                | Constant::BigInt(_),
            )
            | None => None,
        }
    }

    fn find_constant(&self, expression: ExprId) -> Option<Constant> {
        match self.analysis.decisions.constant(self.hir, expression) {
            FoldedValue::Constant(constant) => Some(constant),
            FoldedValue::ConstantOutsideDeadZone(constant) => self
                .reads_only_initialized_names(expression)
                .then_some(constant),
            FoldedValue::Unknown => None,
        }
    }

    fn literal(&self, expression: ExprId) -> Option<Primitive> {
        let expression = self.hir.skip_type_assertions(expression);
        if let Some(constant) = self.find_constant(expression) {
            return Some(Primitive::of_constant(constant));
        }
        if self.find_static_binding(expression) == Some(Binding::Free) {
            return match self.builtins.builtin_of_expression(expression)? {
                BuiltinId::Undefined => Some(Primitive::Undefined),
                BuiltinId::NaN | BuiltinId::Infinity => Some(Primitive::Number),
                _ => None,
            };
        }
        if let ExprKind::Unary { op, operand } = self.hir[expression].kind
            && matches!(op, UnOp::Plus | UnOp::Minus)
        {
            return self.has_folded_sign(operand).then_some(Primitive::Number);
        }
        self.inlined_member(expression)
    }

    fn has_folded_sign(&self, operand: ExprId) -> bool {
        match self.literal(operand) {
            Some(
                Primitive::Null
                | Primitive::Undefined
                | Primitive::Boolean
                | Primitive::Number
                | Primitive::String,
            ) => true,
            Some(Primitive::BigInt | Primitive::Unknown | Primitive::Mixed) | None => false,
        }
    }

    fn inlined_member(&self, reference: ExprId) -> Option<Primitive> {
        let hir = self.hir;
        let member = self.find_enum_member(reference)?;
        let position = hir[reference].pos;
        let is_visited_before = hir[member].loc.end <= position
            || hir.enums.iter().all(|declaration| {
                let written_at = hir[declaration.stmt].loc;
                !(written_at.pos..written_at.end).contains(&position)
            });
        is_visited_before
            .then(|| self.member_constant(member))
            .flatten()
    }

    fn find_enum_member(&self, reference: ExprId) -> Option<EnumMemberId> {
        let (hir, bound) = (self.hir, self.bound);
        let symbol_of = |name: ExprId| match self.find_static_binding(name) {
            Some(Binding::Symbol(symbol)) => Some(bound.symbol(symbol)),
            Some(Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free) | None => None,
        };
        let Some((object, name)) = self.find_link(reference) else {
            return match *symbol_of(reference)?.decls {
                [Decl::EnumMember(member)] => Some(member),
                _ => None,
            };
        };
        if !hir.is_name_resolved_by_transpiler(reference, self.atoms.bytes(name)) {
            return None;
        }
        let mut found = None;
        for &declaration in symbol_of(object)?.decls {
            let Decl::Enum(declaration) = declaration else {
                return None;
            };
            let mut members = hir[declaration].members.iter();
            found = found.or_else(|| members.find(|&member| hir[member].name == name));
        }
        found
    }

    fn member_constant(&self, member: EnumMemberId) -> Option<Primitive> {
        if let Some(&constant) = self.member_constants.borrow().get(&member) {
            return constant;
        }
        // An initializer names members that are written in front of it, which have lower numbers. They are settled from
        // the first on, so a question about one member never stands inside a question about another, however long the chain.
        for earlier in (self.settled_members.get()..=member.0).map(EnumMemberId) {
            if !self.member_constants.borrow().contains_key(&earlier) {
                self.member_constants.borrow_mut().insert(earlier, None);
                let constant = self.compute_member_constant(earlier);
                self.member_constants.borrow_mut().insert(earlier, constant);
            }
            let settled = self.settled_members.get().max(earlier.0 + 1);
            self.settled_members.set(settled);
        }
        self.member_constants.borrow()[&member]
    }

    fn compute_member_constant(&self, member: EnumMemberId) -> Option<Primitive> {
        let hir = self.hir;
        let declaration = self.bound.enum_member_owner[member.idx()].some()?;
        let first = hir[declaration].members.start;
        let mut counted_from = member;
        let constant = loop {
            let node = &hir[counted_from];
            if node.computed_name.is_some() {
                break None;
            }
            if let Some(initializer) = node.init.some() {
                break self.enum_constant(initializer);
            }
            if counted_from.0 == first {
                break Some(Primitive::Number);
            }
            counted_from = EnumMemberId(counted_from.0 - 1);
            if let Some(&before) = self.member_constants.borrow().get(&counted_from) {
                break before;
            }
        };
        if counted_from == member {
            return constant;
        }
        let counted = constant.filter(|&constant| constant == Primitive::Number);
        let passed = (counted_from.0 + 1..member.0).map(EnumMemberId);
        let mut kept = self.member_constants.borrow_mut();
        kept.extend(passed.map(|passed| (passed, counted)));
        counted
    }

    fn enum_constant(&self, initializer: ExprId) -> Option<Primitive> {
        let hir = self.hir;
        let is_number = |operand: ExprId| self.enum_constant(operand) == Some(Primitive::Number);
        let mut operand = hir.skip_type_assertions(initializer);
        loop {
            if let Some(literal) = self.literal(operand) {
                let is_initializer = operand == hir.skip_type_assertions(initializer);
                let is_constant =
                    literal == Primitive::Number || literal == Primitive::String && is_initializer;
                return is_constant.then_some(literal);
            }
            let innermost = match hir[operand].kind {
                ExprKind::Unary {
                    op: UnOp::Plus | UnOp::Minus | UnOp::BitNot,
                    operand,
                } => operand,
                ExprKind::Binary { op, left, right } if is_arithmetic(op) && is_number(right) => {
                    left
                }
                _ => return None,
            };
            operand = hir.skip_type_assertions(innermost);
        }
    }

    fn primitive_of_either(&self, first: ExprId, second: ExprId) -> Primitive {
        let decisions = &self.analysis.decisions;
        match (
            decisions.is_dead_expr(first),
            decisions.is_dead_expr(second),
        ) {
            (true, _) => self.primitive(second),
            (false, true) => self.primitive(first),
            (false, false) => self.primitive(first).merge(self.primitive(second)),
        }
    }

    fn primitive(&self, mut expression: ExprId) -> Primitive {
        let hir = self.hir;
        let decisions = &self.analysis.decisions;
        let mut outer: SmallVec<[(BinOp, ExprId); 2]> = SmallVec::new();
        let innermost = loop {
            expression = hir.skip_type_assertions(expression);
            if let Some(literal) = self.literal(expression) {
                break literal;
            }
            let ExprKind::Binary { op, left, right } = hir[expression].kind else {
                break self.primitive_of_operand(expression);
            };
            expression = match op {
                BinOp::Comma => right,
                BinOp::And | BinOp::Or if decisions.is_dead_expr(left) => right,
                BinOp::And | BinOp::Or | BinOp::Nullish if decisions.is_dead_expr(right) => left,
                BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Add => {
                    outer.push((op, right));
                    left
                }
                BinOp::EqEqEq
                | BinOp::NotEqEq
                | BinOp::EqEq
                | BinOp::NotEq
                | BinOp::Lt
                | BinOp::Le
                | BinOp::Gt
                | BinOp::Ge
                | BinOp::In
                | BinOp::Instanceof => break Primitive::Boolean,
                _ => break Primitive::Mixed,
            };
        };
        outer.iter().rev().fold(innermost, |left, &(op, right)| {
            primitive_of_operator(op, left, self.primitive(right))
        })
    }

    fn primitive_of_operand(&self, expression: ExprId) -> Primitive {
        let hir = self.hir;
        match hir[expression].kind {
            ExprKind::Null => Primitive::Null,
            ExprKind::True | ExprKind::False => Primitive::Boolean,
            ExprKind::Number(_) => Primitive::Number,
            ExprKind::BigInt(_) => Primitive::BigInt,
            ExprKind::String(_) | ExprKind::Template { .. } | ExprKind::JsxText(_) => {
                Primitive::String
            }
            ExprKind::Cond { branches, .. } => {
                let branches = hir.branches(branches);
                self.primitive_of_either(branches.yes, branches.no)
            }
            ExprKind::Unary { op, operand } => match op {
                UnOp::Void => Primitive::Undefined,
                UnOp::Typeof => Primitive::String,
                UnOp::Not | UnOp::Delete => Primitive::Boolean,
                UnOp::Plus => Primitive::Number,
                UnOp::Minus | UnOp::BitNot => match self.primitive(operand) {
                    Primitive::BigInt => Primitive::BigInt,
                    Primitive::Unknown if hir.is_decimal_literal(expression) => Primitive::Unknown,
                    Primitive::Unknown | Primitive::Mixed => Primitive::Mixed,
                    _ => Primitive::Number,
                },
                UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec => Primitive::Mixed,
            },
            _ => Primitive::Unknown,
        }
    }
}
