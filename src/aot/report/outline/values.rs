use core::mem::{replace, take};
use core::ops::Range;

use bun_core::identifier::is_identifier_part;
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    BindingKind, Decl, FnOwner, Parent, PatParent, StoreKind, SymbolId, SymbolStore,
};
use bun_sema::hir::{
    BinOp, CallId, ExprId, ExprKind, Flags, FnId, Keyword, ParamId, PatId, PatPropId, PropId,
    PropKey, PropKind, StmtId, StmtKind, TypeNodeId, TypeNodeKind, UnOp, VarDeclId,
};
use bun_sema::program::Sym;
use bun_sema::util::SharedSort;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

use super::handovers::names_in_type;
use super::inputs::{Inputs, Slot};
use super::readings::Paces;
use super::touches::{Runners, Touches};
use super::tree::{Node, Tree, Way};
use super::{Links, Outline, RegionKind, Scope, last_token};
use crate::report::blocks::sort_by_offset;

const MAX_DEPTH: u32 = 24;
const MAX_STEPS_FOR_EXPRESSION: usize = 64;
pub(super) const MAX_DEFINITIONS: usize = 16;
pub(super) const MAX_USES_LOOKED_AT: usize = 256;
const MAX_PROPERTIES_SEARCHED: usize = 16;
pub(super) const ELEMENT: u64 = u64::MAX;
pub(super) const METHODS_THAT_ADD: [&[u8]; 4] = [b"add", b"push", b"set", b"unshift"];
pub(super) const METHODS_THAT_REARRANGE: [&[u8]; 8] = [
    b"clear", b"delete", b"fill", b"pop", b"reverse", b"shift", b"sort", b"splice",
];
pub(super) const METHODS_THAT_KEEP_ELEMENTS: [&[u8]; 6] = [
    b"entries",
    b"filter",
    b"slice",
    b"toReversed",
    b"toSorted",
    b"values",
];
pub(super) const METHODS_THAT_ONLY_READ: [&[u8]; 10] = [
    b"at",
    b"concat",
    b"get",
    b"has",
    b"hasOwnProperty",
    b"includes",
    b"indexOf",
    b"join",
    b"keys",
    b"lastIndexOf",
];

/// A value that is put into a list, a map or an object.
pub(super) struct Entry {
    /// Its start and its end.
    pub holder: (u32, u32),
    pub value: Range<u32>,
    pub kind: EntryKind,
    pub is_repeated: bool,
    /// If the same value may be put in again.
    pub again: Option<Paces>,
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum EntryKind {
    ObjectLiteral,
    /// The result of `new` or of a conversion.
    Copy,
    Other,
    /// An entry that goes back in.
    Again,
    /// The `node.children` of a walk through a tree.
    PartOfEntry,
    /// It goes into a list or a map that the holder holds.
    InElement,
    /// Not an entry, but the list whose `map()` has made the holder.
    MappedList {
        call_at: u32,
        copies: bool,
    },
}

pub(super) fn sort_entries(entries: &mut [Entry]) {
    sort_by_offset(entries, |it| it.holder.0);
    for with_one_start in entries.chunk_by_mut(|a, b| a.holder.0 == b.holder.0) {
        if !with_one_start.is_sorted_by_key(|it| it.holder.1) {
            with_one_start.shared_sort_by_key(|it| it.holder.1);
        }
    }
}

pub(super) fn entries_of(entries: &[Entry], holder: Range<u32>) -> &[Entry] {
    let holder = (holder.start, holder.end);
    let first = entries.partition_point(|it| it.holder < holder);
    let len = entries[first..].partition_point(|it| it.holder == holder);
    &entries[first..first + len]
}

#[derive(Copy, Clone, Default, PartialEq, Eq)]
pub(super) enum Source {
    /// A counter, a key or a constant.
    #[default]
    None,
    Unknown,
    Made(ExprId),
    Global(ExprId),
    Import,
    ImportOfRuntime,
    Argument(FnId),
    SeenByEval(PatId),
}

#[derive(Clone, Default)]
pub(super) struct Value {
    pub source: Source,
    pub path: u64,
    pub is_outermost: bool,
    /// It's in a field of the source or of its elements.
    pub is_in_field: bool,
    /// Each of their iterations gets another value. For a function, each call.
    pub loops: SmallVec<[u32; 2]>,
    /// Those of `loops` that do no more than touch what holds the value.
    pub loops_that_may_keep_it: SmallVec<[u32; 2]>,
    /// Those of `loops` that do no more than evaluate the source.
    loops_that_only_make_it: SmallVec<[u32; 2]>,
    /// The value is a slice, and this one of `loops_that_may_keep_it` only changes its start or its end.
    loop_that_moves_bound: Option<u32>,
    /// They may change what the value holds.
    loops_that_touch: SmallVec<[u32; 2]>,
    pub fields: SmallVec<[Atom; 2]>,
    /// Those on the way that may hold something else later.
    pub variables: SmallVec<[Sym; 2]>,
    /// On the way to the value, which the fields of a key aren't.
    pub last_field: Option<Atom>,
    /// The one that `Source::Argument` stands for.
    pub parameter: Option<ParamId>,
    pub changes_out_of_sight: bool,
    is_touched_out_of_sight: bool,
    pub may_come_back: bool,
    /// Also on that of a caller.
    pub depends_on_this: bool,
    /// Of the functions around the expression.
    pub inputs: Inputs,
    pub callback: Option<Callback>,
    pub new_list: Option<NewList>,
    /// The call of `filter()` or `map()` that returns it.
    list_maker: Option<ExprId>,
    pub is_number: bool,
    /// The list is a `number[]`.
    pub is_item_of_numbers: bool,
    /// It has a fraction or needs more than 32 bits.
    pub is_float: bool,
    /// From one iteration to the next.
    steps_by_one: bool,
    /// The `size` of `i * size` or `i += size`.
    stride: Option<ExprId>,
    /// The `size` of `i < size`.
    limit: Option<ExprId>,
    pub is_text: bool,
    /// Or a list of them.
    pub is_bigint: bool,
    pub last_read: Option<Read>,
    lookup: Option<Lookup>,
    /// The last step is to an element.
    pub is_item: bool,
    pub is_in_inner_list: bool,
}

/// An `object[key]` on the way to the value, where the key changes and may not be an index.
#[derive(Copy, Clone)]
struct Lookup {
    at: u32,
    key: Key,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum Key {
    /// From `for...in` or `Object.keys()` of the same object.
    OwnName,
    Name,
    Unknown,
}

/// What has taken the value from the list or the object that holds it.
#[derive(Copy, Clone)]
pub(super) enum Read {
    HeadOfLoop { region: u32 },
    Index { at: u32 },
    Field { at: u32 },
}

/// The function that `forEach()` or the like has called with the value.
#[derive(Copy, Clone)]
pub(super) struct Callback {
    pub function: FnId,
    pub call_at: u32,
    /// In the same call.
    pub may_come_back: bool,
}

/// The call of `filter()` or the like that has put the elements of the source into another list.
#[derive(Copy, Clone)]
pub(super) struct NewList {
    pub call: ExprId,
    /// In the same list.
    may_come_back: bool,
    path: u64,
}

impl Value {
    fn from(source: Source, path: u64) -> Value {
        Value {
            source,
            path,
            is_outermost: true,
            ..Value::default()
        }
    }

    fn unknown() -> Value {
        Value {
            changes_out_of_sight: true,
            may_come_back: true,
            ..Value::from(Source::Unknown, 0)
        }
    }

    fn number() -> Value {
        Value {
            is_number: true,
            ..Value::default()
        }
    }

    pub(super) fn is_unknown(&self) -> bool {
        self.source == Source::Unknown && self.changes_out_of_sight
    }

    pub(super) fn is_element(&self) -> bool {
        matches!(
            self.last_read,
            Some(Read::HeadOfLoop { .. } | Read::Index { .. })
        )
    }

    pub(super) fn is_new_list(&self) -> bool {
        self.new_list.is_some_and(|it| it.path == self.path)
    }

    pub(super) fn scopes_that_may_renew_it(&self) -> impl Iterator<Item = u32> {
        let scopes = self.loops_that_touch.iter().copied();
        scopes.filter(|it| self.loops_that_may_keep_it.contains(it))
    }

    pub(super) fn scopes_that_take_it_apart(&self) -> impl Iterator<Item = u32> {
        let scopes = self.loops.iter().copied();
        scopes.filter(|it| !self.loops_that_only_make_it.contains(it))
    }

    pub(super) fn slots_on_way(&self) -> impl Iterator<Item = Slot> {
        let fields = self.fields.iter().copied().map(Slot::Field);
        fields.chain(self.variables.iter().copied().map(Slot::Variable))
    }

    fn get_touched_by(&mut self, runners: &Runners) {
        add_all(&mut self.loops_that_touch, &runners.scopes);
        self.is_touched_out_of_sight |= runners.are_incomplete;
    }

    pub(super) fn as_argument_of(&self, callback: Callback) -> Value {
        Value {
            source: Source::Argument(callback.function),
            may_come_back: callback.may_come_back,
            depends_on_this: false,
            ..self.clone()
        }
    }

    pub(super) fn as_part_of(&self, list: NewList) -> Value {
        Value {
            source: Source::Made(list.call),
            may_come_back: list.may_come_back,
            depends_on_this: false,
            ..self.clone()
        }
    }

    pub(super) fn vary_with(&mut self, other: &Value) {
        if let Some(list) = &mut self.new_list {
            list.may_come_back |= other.may_come_back;
        }
        let may_come_back = (other.callback).map_or(other.may_come_back, |it| it.may_come_back);
        match &mut self.callback {
            Some(callback) => callback.may_come_back |= may_come_back,
            None => self.callback = other.callback,
        }
        self.add_loops_of(other);
        add_all(&mut self.fields, &other.fields);
        self.changes_out_of_sight |= other.changes_out_of_sight;
        self.may_come_back |= other.may_come_back;
        self.depends_on_this |= other.depends_on_this;
    }

    fn depend_on_state_of(&mut self, key: &Value) {
        if key.changes_out_of_sight && key.variables.is_empty() {
            self.inputs.add(Inputs::STATE);
        }
    }

    pub(super) fn step(mut self, step: u64) -> Value {
        self.path = path_behind(self.path, step);
        (self.is_outermost, self.is_item) = (false, step == ELEMENT);
        (self.is_number, self.is_float) = (false, false);
        (self.is_text, self.last_read) = (false, None);
        self.is_item_of_numbers = false;
        (self.list_maker, self.steps_by_one) = (None, false);
        (self.stride, self.limit, self.loop_that_moves_bound) = (None, None, None);
        self.is_bigint &= step == ELEMENT;
        self.may_renew_in(&self.loops_that_touch.clone());
        self.changes_out_of_sight |= self.is_touched_out_of_sight;
        self
    }

    pub(super) fn renew_in(&mut self, loops: &[u32]) {
        add_all(&mut self.loops, loops);
        (self.loops_that_may_keep_it).retain(|it| !loops.contains(it));
        (self.loops_that_only_make_it).retain(|it| !loops.contains(it));
    }

    fn may_renew_in(&mut self, loops: &[u32]) {
        (self.loops_that_only_make_it).retain(|it| !loops.contains(it));
        for &it in loops {
            if !self.loops.contains(&it) {
                self.loops.push(it);
                self.loops_that_may_keep_it.push(it);
            }
        }
    }

    fn stay_in(&mut self, loops: &[u32]) {
        self.loops.retain(|it| !loops.contains(it));
        (self.loops_that_may_keep_it).retain(|it| !loops.contains(it));
        self.callback = None;
    }

    fn may_stay_in(&mut self, loops: &[u32]) {
        add_all(&mut self.loops_that_may_keep_it, loops);
        if let Some(callback) = &mut self.callback {
            callback.may_come_back = true;
        }
    }

    /// For code that goes through all the elements, and so gets to those at the bound that stays.
    pub(super) fn take_as_whole(&mut self) {
        let moving = self.loop_that_moves_bound.take();
        if let Some(it) = moving.filter(|it| self.loops_that_may_keep_it.contains(it)) {
            self.loops.retain(|other| *other != it);
            self.loops_that_may_keep_it.retain(|other| *other != it);
        }
    }

    fn add_loops_of(&mut self, other: &Value) {
        self.inputs.add(other.inputs);
        add_all(&mut self.variables, &other.variables);
        for it in &other.loops {
            match other.loops_that_may_keep_it.contains(it) {
                true => self.may_renew_in(&[*it]),
                false => self.renew_in(&[*it]),
            }
        }
    }

    fn field(mut self, name: Atom) -> Value {
        self.fields.push(name);
        (self.last_field, self.is_in_field) = (Some(name), true);
        self.step(name.0.into())
    }

    fn element_in(mut self, scope: Option<Scope>) -> Value {
        self.renew_in(scope.map(|it| it.0).as_slice());
        self.is_in_inner_list |= self.is_item;
        self.step(ELEMENT)
    }

    pub(super) fn into_key(self) -> Value {
        let is_data = self.source != Source::None;
        Value {
            may_come_back: self.may_come_back || is_data,
            callback: self.callback.map(|it| Callback {
                may_come_back: it.may_come_back || is_data,
                ..it
            }),
            source: Source::None,
            new_list: None,
            last_read: None,
            ..self
        }
    }
}

#[derive(Copy, Clone)]
enum Root {
    Expression(ExprId),
    Global(Atom),
    Pattern(PatId),
    This(Option<Scope>),
    Variable(SymbolId),
}

impl Root {
    fn path(self) -> u64 {
        let (kind, number) = match self {
            Root::Expression(it) => (1, it.0),
            Root::Global(it) => (2, it.0),
            Root::Pattern(it) => (3, it.0),
            Root::This(it) => (4, it.map_or(u32::MAX, |it| it.0)),
            Root::Variable(it) => (5, it.0),
        };
        kind << 32 | u64::from(number)
    }
}

fn path_behind(path: u64, step: u64) -> u64 {
    (path.rotate_left(26) ^ step).wrapping_mul(0x9E37_79B9_7F4A_7C15)
}

pub(super) fn is_arithmetic(op: BinOp) -> bool {
    use BinOp::{Add, BitAnd, BitOr, BitXor, Div, Mul, Pow, Rem, Shl, Shr, Sub, UShr};
    matches!(
        op,
        Add | Sub | Mul | Div | Rem | Pow | Shl | Shr | UShr | BitAnd | BitOr | BitXor
    )
}

/// For a method that loops over a list.
pub(super) fn may_stop_early(method: &[u8]) -> bool {
    matches!(method, b"every" | b"some") || method.starts_with(b"find")
}

fn add_all<T: Copy + PartialEq>(to: &mut SmallVec<[T; 2]>, items: &[T]) {
    for &item in items {
        if !to.contains(&item) {
            to.push(item);
        }
    }
}

impl Tree<'_, '_> {
    /// The `holder` of `Object.keys(holder)` or `holder.keys()`, and whether the keys are names.
    fn holder_of_keys(&self, list: ExprId) -> Option<(ExprId, bool)> {
        let ExprKind::Call(site) = self.kind(self.hir.skip_type_assertions(list)) else {
            return None;
        };
        let (object, _) = (self.named_member(self.callee(site))).filter(|it| it.1 == b"keys")?;
        Some((self.argument(site, 0)).map_or((object, false), |it| (it, true)))
    }

    fn declared_type(&self, variable: ExprId) -> Option<TypeNodeId> {
        let symbol = self.symbol_of(self.hir.skip_type_assertions(variable))?;
        let &[Decl::Var(name) | Decl::Param(name)] = self.bound.symbol(symbol).decls else {
            return None;
        };
        let written = match self.bound.pat_parent[name.idx()] {
            PatParent::Var(it) => self.hir[it].ty,
            PatParent::Param(it) => self.hir[it].ty,
            _ => return None,
        };
        written.some()
    }

    pub(super) fn is_declared_as_number(&self, variable: ExprId) -> bool {
        let written = self.declared_type(variable).map(|it| self.hir[it].kind);
        matches!(written, Some(TypeNodeKind::Keyword(Keyword::Number)))
    }

    fn is_declared_as_array(&self, variable: ExprId) -> bool {
        let written = self.declared_type(variable).map(|it| self.hir[it].kind);
        matches!(written, Some(TypeNodeKind::Array(_)))
    }

    fn is_declared_as_numbers(&self, variable: ExprId) -> bool {
        match self.declared_type(variable).map(|it| self.hir[it].kind) {
            Some(TypeNodeKind::Array(it)) => {
                matches!(self.hir[it].kind, TypeNodeKind::Keyword(Keyword::Number))
            }
            _ => false,
        }
    }

    fn has_date_among(&self, names_in_type: &[u32]) -> bool {
        names_in_type.iter().any(|&at| {
            let behind = self.text(at..at + 5).strip_prefix(b"Date");
            behind.is_some_and(|it| !is_identifier_part(it[0].into()))
        })
    }

    pub(super) fn is_for_bigints(&self, written: TypeNodeId) -> bool {
        let mut pending: SmallVec<[TypeNodeId; 4]> = written.some().into_iter().collect();
        while let Some(next) = pending.pop() {
            match self.hir[next].kind {
                TypeNodeKind::Keyword(Keyword::BigInt) => return true,
                TypeNodeKind::Union(parts) => pending.extend(self.hir.ids(parts)),
                TypeNodeKind::Array(it) | TypeNodeKind::Readonly(it) => pending.push(it),
                _ => {}
            }
        }
        false
    }

    fn makes_bigints(&self, site: CallId) -> bool {
        let callee = self.callee(site);
        match self.named_member(callee) {
            Some((object, name)) => {
                self.global(object) == b"BigInt"
                    || name == b"bigint"
                    || name.starts_with(b"getBig")
                    || name.starts_with(b"readBig")
            }
            None => matches!(
                self.global(callee),
                b"BigInt" | b"BigInt64Array" | b"BigUint64Array"
            ),
        }
    }

    fn are_written_alike(&self, a: ExprId, b: ExprId) -> bool {
        self.text(self.range(a)) == self.text(self.range(b))
    }

    /// `i * stride + j` with `j < limit` gets to no number twice.
    fn fits_into(&self, limit: ExprId, stride: ExprId) -> bool {
        match (self.kind(limit), self.kind(stride)) {
            (ExprKind::Number(limit), ExprKind::Number(stride)) => {
                self.hir.numbers[limit as usize] <= self.hir.numbers[stride as usize]
            }
            _ => self.are_written_alike(limit, stride),
        }
    }

    /// `i + size` or `Math.min(i + size, end)`, where `i` moves on by less than `size`.
    fn reaches_into_next_part(&self, end: ExprId, stride: ExprId) -> bool {
        let is_too_far = |it| match self.kind(self.hir.skip_type_assertions(it)) {
            ExprKind::Binary {
                op: BinOp::Add,
                left,
                right,
            } => !self.fits_into(left, stride) && !self.fits_into(right, stride),
            _ => false,
        };
        match self.kind(self.hir.skip_type_assertions(end)) {
            ExprKind::Call(site) if self.is_call_of_math(site) => {
                self.hir.ids(self.hir[site].args).any(is_too_far)
            }
            _ => is_too_far(end),
        }
    }

    fn makes_date(&self, expression: ExprId) -> bool {
        matches!(self.kind(expression), ExprKind::New(site) if self.global(self.callee(site)) == b"Date")
    }
}

/// The stores that take a variable from one element to another.
type Moves = SmallVec<[SymbolStore; 2]>;

struct Step {
    is_back: bool,
    is_one: bool,
    size: Option<ExprId>,
    /// The `next` of `a = a.next`.
    field: Option<Atom>,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash)]
enum Definition {
    Declaration(PatId),
    Assignment(ExprId),
    LoopHead(StmtId),
}

type Variable = (SymbolId, Definition, u32);

/// The index of the first variable in progress for which a guess had to do.
type FirstGuess = usize;

const NO_GUESS: FirstGuess = usize::MAX;

#[derive(Copy, Clone)]
enum Subject {
    OnlyValue(SymbolId),
    Variable(Variable),
    Property(ExprId),
}

#[derive(Copy, Clone)]
enum Filling {
    Entry { value: ExprId, is_repeated: bool },
    InElement { value: ExprId, is_repeated: bool },
    Results { site: CallId, list: ExprId },
}

pub(super) struct Tracer<'t, 'a, 's> {
    pub tree: &'t Tree<'a, 's>,
    pub outline: &'t Outline,
    pub links: &'t Links<'t>,
    variables: FxHashMap<Variable, (Value, FirstGuess)>,
    /// For each symbol that gets one value, its index in `only_values`.
    only_value_of_symbol: Vec<u32>,
    only_values: Vec<(Value, FirstGuess)>,
    in_progress: Vec<SymbolId>,
    first_guess: FirstGuess,
    /// They're only good until the variable is done.
    guessed: Vec<(Subject, FirstGuess)>,
    values_of_properties: FxHashMap<ExprId, (Value, FirstGuess)>,
    properties_of_long_literals: FxHashMap<ExprId, FxHashMap<Atom, PropId>>,
    steps_left: usize,
    pub entries: Vec<Entry>,
    /// With the holder. These wait until no variable is in progress.
    fillings: Vec<(ExprId, Filling)>,
    is_filling: bool,
    written_holders: FxHashSet<ExprId>,
    parameters_put_in: FxHashSet<(ExprId, ParamId)>,
    pub touches: Touches,
    /// Nothing else about the values is of use.
    pub looks_for_sources: bool,
    holders_of_dates: FxHashSet<ExprId>,
    fields_for_dates: FxHashSet<Atom>,
    fields_for_bigints: FxHashSet<Atom>,
}

impl<'t, 'a, 's> Tracer<'t, 'a, 's> {
    pub(super) fn new(tree: &'t Tree<'a, 's>, outline: &'t Outline, links: &'t Links<'t>) -> Self {
        let fields = outline.types_of_fields.iter();
        let fields_for_dates = fields.filter(|it| tree.has_date_among(&it.1));
        let fields_for_bigints = tree
            .declared_fields()
            .filter(|it| tree.is_for_bigints(it.1));
        Tracer {
            tree,
            outline,
            links,
            variables: FxHashMap::default(),
            only_value_of_symbol: vec![u32::MAX; tree.bound.symbols.len()],
            only_values: Vec::new(),
            in_progress: Vec::new(),
            first_guess: NO_GUESS,
            guessed: Vec::new(),
            values_of_properties: FxHashMap::default(),
            properties_of_long_literals: FxHashMap::default(),
            steps_left: tree.hir.exprs.len() * MAX_STEPS_FOR_EXPRESSION,
            entries: Vec::new(),
            fillings: Vec::new(),
            is_filling: false,
            written_holders: FxHashSet::default(),
            parameters_put_in: FxHashSet::default(),
            touches: Touches::default(),
            looks_for_sources: false,
            holders_of_dates: FxHashSet::default(),
            fields_for_dates: fields_for_dates.map(|it| it.0).collect(),
            fields_for_bigints: fields_for_bigints.map(|it| it.0).collect(),
        }
    }

    pub(super) fn forget_values(&mut self) {
        self.variables.clear();
        self.only_value_of_symbol.fill(u32::MAX);
        self.only_values.clear();
        self.values_of_properties.clear();
        self.guessed.clear();
        self.steps_left = self.tree.hir.exprs.len() * MAX_STEPS_FOR_EXPRESSION;
        (self.first_guess, self.looks_for_sources) = (NO_GUESS, false);
    }

    /// The loops around `offset` that `other` isn't in, and whether there is a function in between.
    pub(super) fn loops_between(
        &self,
        offset: u32,
        other: Option<u32>,
    ) -> (SmallVec<[u32; 2]>, bool) {
        let mut loops = SmallVec::new();
        for (index, kind) in self.outline.scopes_around(offset) {
            if other.is_some_and(|it| self.outline.is_in_scope(it, Scope(index))) {
                break;
            }
            match kind {
                RegionKind::Function => return (loops, true),
                RegionKind::FunctionRunInPlace => {}
                _ => loops.push(index),
            }
        }
        (loops, false)
    }

    /// Nothing if a loop comes back to what the lookup has found.
    pub(super) fn key_that_leads_to(&self, value: &Value, at: u32) -> Option<Key> {
        let lookup = value.lookup?;
        let (loops, _) = self.loops_between(at, Some(lookup.at));
        (loops.iter().all(|it| value.loops.contains(it))).then_some(lookup.key)
    }

    fn made_by(&self, expression: ExprId) -> Value {
        let at = self.tree.hir[expression].pos;
        let path = Root::Expression(expression).path();
        let mut value = Value::from(Source::Made(expression), path);
        value.loops = self.loops_between(at, None).0;
        (value.loops).extend(self.outline.function_of(at).map(|it| it.0));
        value.loops_that_only_make_it.clone_from(&value.loops);
        if let Some(runners) = self.touches.of_holders.get(&expression) {
            value.get_touched_by(runners);
        }
        value.list_maker = match self.tree.kind(expression) {
            ExprKind::Cond { branches, .. } => {
                let branches = self.tree.hir.branches(branches);
                ([branches.yes, branches.no].into_iter()).find(|&it| self.makes_list(it))
            }
            _ => self.makes_list(expression).then_some(expression),
        };
        value.is_bigint = matches!(
            self.tree.kind(expression),
            ExprKind::Call(site) | ExprKind::New(site) if self.tree.makes_bigints(site)
        );
        value
    }

    /// `value` is that of `written`.
    pub(super) fn is_date(&self, mut written: ExprId, value: &Value) -> bool {
        let tree = self.tree;
        while let ExprKind::Index { obj, .. } = tree.kind(written) {
            written = tree.hir.skip_type_assertions(obj);
        }
        let is_declared = match tree.kind(written) {
            ExprKind::Dot { name, .. } => self.fields_for_dates.contains(&name),
            _ => (tree.declared_type(written))
                .is_some_and(|it| tree.has_date_among(&names_in_type(tree.hir, it))),
        };
        !value.is_number
            && (is_declared
                || matches!(
                    value.source,
                    Source::Made(it) if value.is_outermost && tree.makes_date(it)
                        || value.is_item && self.holders_of_dates.contains(&it)
                ))
    }

    fn makes_list(&self, expression: ExprId) -> bool {
        let tree = self.tree;
        let ExprKind::Call(site) = tree.kind(expression) else {
            return false;
        };
        matches!(
            tree.named_member(tree.callee(site)),
            Some((_, b"filter" | b"map"))
        )
    }

    /// The engine still knows that it's an array.
    pub(super) fn is_fresh_list(&self, value: &Value, at: u32) -> bool {
        value.list_maker.is_some_and(|it| {
            let (loops, is_in_other_function) = self.loops_between(at, Some(self.tree.hir[it].pos));
            loops.is_empty() && !is_in_other_function
        })
    }

    fn is_empty_or_constant(&self, expression: ExprId) -> bool {
        match self
            .tree
            .kind(self.tree.hir.skip_type_assertions(expression))
        {
            ExprKind::Array(elements) => elements.len() == 0,
            ExprKind::Object(properties) => properties.len() == 0,
            ExprKind::Null | ExprKind::Number(_) | ExprKind::String(_) => true,
            ExprKind::True | ExprKind::False => true,
            _ => self.tree.global(expression) == b"undefined",
        }
    }

    pub(super) fn trace(&mut self, expression: ExprId, depth: u32) -> Value {
        let mut value = self.follow(expression, depth);
        if value.path == 0 {
            value.path = Root::Expression(expression).path();
        }
        value
    }

    fn follow(&mut self, expression: ExprId, depth: u32) -> Value {
        use BinOp::{Add, And, Comma, Mul, Nullish, Or, Sub};
        use UnOp::{Delete, Minus, Not, Typeof, Void};
        let tree = self.tree;
        if depth > MAX_DEPTH || self.steps_left == 0 {
            self.first_guess = 0;
            return Value::unknown();
        }
        self.steps_left -= 1;
        let (expression, depth) = (tree.hir.skip_type_assertions(expression), depth + 1);
        match tree.kind(expression) {
            ExprKind::Ident(name) => match tree.symbol_of(expression) {
                Some(symbol) => {
                    let mut value = self.variable(symbol, expression, depth);
                    if value.path == 0 {
                        value.path = Root::Variable(symbol).path();
                    }
                    value
                }
                None => Value::from(Source::Global(expression), Root::Global(name).path()),
            },
            ExprKind::This => {
                let at = tree.hir[expression].pos;
                let owner = (self.outline.class_of(at)).or_else(|| self.outline.function_of(at));
                Value {
                    depends_on_this: true,
                    inputs: Inputs::THIS,
                    ..Value::from(Source::Unknown, Root::This(owner).path())
                }
            }
            ExprKind::Null | ExprKind::True | ExprKind::False => Value::default(),
            ExprKind::BigInt(_) => Value {
                is_bigint: true,
                ..Value::default()
            },
            ExprKind::String(_) => Value {
                is_text: true,
                ..Value::default()
            },
            ExprKind::Template { .. } => Value {
                is_text: true,
                ..self.made_by(expression)
            },
            ExprKind::Number(it) => {
                let number = tree.hir.numbers[it as usize];
                Value {
                    is_float: f64::from(number as i32) != number,
                    ..Value::number()
                }
            }
            ExprKind::Array(_) | ExprKind::Object(_) => {
                self.add_written_entries(expression);
                self.made_by(expression)
            }
            ExprKind::Await(operand) => self.trace(operand, depth),
            ExprKind::Assign {
                op: None, value, ..
            } => self.trace(value, depth),
            ExprKind::Dot { .. } | ExprKind::Index { .. } => self.member(expression, depth),
            ExprKind::Call(site) => self.result(expression, site, depth),
            ExprKind::Unary { op, operand } => {
                let value = self.trace(operand, depth).into_key();
                Value {
                    is_number: !matches!(op, Delete | Not | Typeof | Void),
                    is_float: value.is_float && op == Minus,
                    steps_by_one: false,
                    is_text: op == Typeof,
                    is_bigint: value.is_bigint && !matches!(op, Delete | Not | Typeof | Void),
                    ..value
                }
            }
            ExprKind::Binary {
                op: Nullish | Or,
                left,
                right,
            } if self.is_empty_or_constant(right) => self.trace(left, depth),
            ExprKind::Binary {
                op: And | Comma | Nullish | Or,
                ..
            } => self.made_by(expression),
            ExprKind::Binary { op, left, right } => {
                let written = (left, right);
                let mut value = self.trace(left, depth).into_key();
                let right = self.trace(right, depth).into_key();
                let is_sum = matches!(op, Add | Sub);
                let is_too_long = |inner: &Value, outer: &Value| {
                    let sizes = inner.limit.zip(outer.stride);
                    sizes.is_some_and(|(limit, stride)| !tree.fits_into(limit, stride))
                };
                // A window that slides over a list.
                let overlaps = is_sum
                    && value.loops != right.loops
                    && (value.steps_by_one && right.steps_by_one
                        || is_too_long(&value, &right)
                        || is_too_long(&right, &value));
                let stays = (value.loops.is_empty(), right.loops.is_empty());
                value.steps_by_one =
                    is_sum && (value.steps_by_one && stays.1 || right.steps_by_one && stays.0);
                (value.stride, value.limit) = match (op, stays) {
                    (Mul, (false, true)) => (Some(written.1), None),
                    (Mul, (true, false)) => (Some(written.0), None),
                    (Add | Sub, (false, true)) => (value.stride, value.limit),
                    (Add | Sub, (true, false)) => (right.stride, right.limit),
                    (Add | Sub, _) => (value.stride.and(right.stride), None),
                    _ => (None, None),
                };
                let repeats = op == Mul && stays == (false, false) && value.loops != right.loops;
                value.vary_with(&right);
                value.may_come_back |= overlaps || repeats || !matches!(op, Add | Mul | Sub);
                value.is_number = match op {
                    Add => value.is_number && right.is_number,
                    _ => is_arithmetic(op),
                };
                value.is_float = is_sum && (value.is_float || right.is_float);
                value.is_text = op == Add && (value.is_text || right.is_text);
                value.is_bigint =
                    (value.is_bigint || right.is_bigint) && is_arithmetic(op) && !value.is_text;
                (value.is_item, value.path) = (false, 0);
                value
            }
            _ => self.made_by(expression),
        }
    }

    fn member(&mut self, member: ExprId, depth: u32) -> Value {
        let tree = self.tree;
        let (object, name) = match tree.kind(member) {
            ExprKind::Dot { obj, name, .. } => (obj, name),
            ExprKind::Index { obj, index, .. } => match tree.kind(index) {
                ExprKind::String(name) => (obj, name),
                _ => {
                    let (object, key) = self.object_and_key(obj, index, depth);
                    let at = last_token(tree.hir, obj);
                    return Value {
                        last_read: key.is_number.then_some(Read::Index { at }),
                        is_item_of_numbers: tree.is_declared_as_numbers(obj),
                        ..object.step(ELEMENT)
                    };
                }
            },
            _ => return Value::unknown(),
        };
        let chain = Source::Global(tree.hir.skip_type_assertions(object));
        let at = last_token(tree.hir, object);
        let object = self.trace(object, depth);
        if let Some(value) = self.written_field(&object, (name, at), depth) {
            return value;
        }
        let export = (object.source == Source::Import && object.is_outermost)
            .then(|| (self.links.export_behind_member)(member));
        let mut value = object.field(name);
        value.variables.extend(export.flatten());
        value.is_number = name == known::length;
        value.is_bigint = self.fields_for_bigints.contains(&name);
        value.last_read = Some(Read::Field { at });
        if value.source == chain {
            value.source = Source::Global(member);
        }
        value
    }

    fn written_field(
        &mut self,
        object: &Value,
        (name, at): (Atom, u32),
        depth: u32,
    ) -> Option<Value> {
        let written = self.value_of_property(object, name)?;
        let mut value = self.trace_property(written, depth);
        value.fields.push(name);
        value.last_field = Some(name);
        value.may_renew_in(&object.loops_that_touch);
        value.last_read.get_or_insert(Read::Field { at });
        Some(value)
    }

    fn trace_property(&mut self, written: ExprId, depth: u32) -> Value {
        if let Some((known, guess)) = self.values_of_properties.get(&written) {
            self.first_guess = self.first_guess.min(*guess);
            return known.clone();
        }
        let before = replace(&mut self.first_guess, NO_GUESS);
        let value = self.trace(written, depth);
        if self.first_guess == NO_GUESS || !self.in_progress.is_empty() {
            self.remember(Subject::Property(written), &value);
        }
        self.first_guess = self.first_guess.min(before);
        value
    }

    fn remember(&mut self, subject: Subject, value: &Value) {
        let known = (value.clone(), self.first_guess);
        match subject {
            Subject::OnlyValue(symbol) => {
                self.only_value_of_symbol[symbol.idx()] = self.only_values.len() as u32;
                self.only_values.push(known);
            }
            Subject::Variable(it) => _ = self.variables.insert(it, known),
            Subject::Property(it) => _ = self.values_of_properties.insert(it, known),
        }
        if self.first_guess != NO_GUESS {
            self.guessed.push((subject, self.first_guess));
        }
    }

    /// Those from `first` on that wait for a variable that is done.
    fn forget_guesses(&mut self, first: usize) {
        let in_progress = self.in_progress.len();
        for (subject, _) in self.guessed.extract_if(first.., |it| it.1 >= in_progress) {
            match subject {
                Subject::OnlyValue(it) => self.only_value_of_symbol[it.idx()] = u32::MAX,
                Subject::Variable(it) => _ = self.variables.remove(&it),
                Subject::Property(it) => _ = self.values_of_properties.remove(&it),
            }
        }
        if self.first_guess >= in_progress {
            self.first_guess = NO_GUESS;
        }
    }

    fn value_of_property(&mut self, object: &Value, name: Atom) -> Option<ExprId> {
        let hir = self.tree.hir;
        let (Source::Made(literal), true) = (object.source, object.is_outermost) else {
            return None;
        };
        let ExprKind::Object(properties) = hir[literal].kind else {
            return None;
        };
        let mut behind_spreads =
            (properties.iter().rev()).take_while(|&it| hir[it].kind != PropKind::Spread);
        let last = match properties.len() > MAX_PROPERTIES_SEARCHED {
            false => behind_spreads.find(|&it| hir[it].key == PropKey::Name(name))?,
            true => {
                let by_name = self.properties_of_long_literals.entry(literal);
                let by_name = by_name.or_insert_with(|| {
                    let mut by_name = FxHashMap::default();
                    for it in behind_spreads {
                        if let PropKey::Name(name) = hir[it].key {
                            by_name.entry(name).or_insert(it);
                        }
                    }
                    by_name
                });
                *by_name.get(&name)?
            }
        };
        let last = hir[last];
        matches!(last.kind, PropKind::Init | PropKind::Shorthand).then_some(last.value)
    }

    /// Of `object[key]`. The object has what the access adds to the way.
    pub(super) fn object_and_key(
        &mut self,
        object: ExprId,
        written_key: ExprId,
        depth: u32,
    ) -> (Value, Value) {
        let mut object = self.trace(object, depth);
        let key = self.trace(written_key, depth).into_key();
        if key.limit.is_some() {
            object.take_as_whole();
        }
        object.vary_with(&key);
        object.depend_on_state_of(&key);
        let changes = !key.loops.is_empty() || key.changes_out_of_sight;
        object.is_in_inner_list |= object.is_item && key.is_number && changes;
        if changes && !key.is_number && !self.tree.is_declared_as_number(written_key) {
            let is_own = key.is_item && key.path == path_behind(object.path, ELEMENT);
            let key = match key.is_text {
                true if is_own => Key::OwnName,
                true => Key::Name,
                false => Key::Unknown,
            };
            let at = self.tree.hir[written_key].pos;
            object.lookup = Some(Lookup { at, key });
        }
        (object, key)
    }

    fn element(&mut self, list: ExprId, key: ExprId, depth: u32) -> Value {
        let mut list = self.trace(list, depth);
        let key = self.trace(key, depth).into_key();
        list.vary_with(&key);
        list.depend_on_state_of(&key);
        list.step(ELEMENT)
    }

    fn result(&mut self, call: ExprId, site: CallId, depth: u32) -> Value {
        let tree = self.tree;
        let Some((object, name)) = tree.named_member(tree.callee(site)) else {
            let function = tree.global(tree.callee(site));
            return Value {
                is_number: matches!(function, b"Number" | b"parseFloat" | b"parseInt"),
                is_text: function == b"String",
                ..self.made_by(call)
            };
        };
        match (tree.global(object), name, tree.argument(site, 0)) {
            (b"Math", ..) => Value {
                is_number: true,
                ..self.made_by(call)
            },
            (b"Object", b"entries" | b"values", Some(holder))
            | (b"Array", b"from", Some(holder))
                if tree.hir[site].args.len() == 1 =>
            {
                let mut value = self.trace(holder, depth);
                value.list_maker = None;
                self.put_in_new_list(value, call)
            }
            (b"", b"at", Some(index)) => self.element(object, index, depth),
            (b"", b"get", Some(key)) if self.is_map(object, depth) => {
                self.element(object, key, depth)
            }
            (b"", b"charCodeAt" | b"codePointAt" | b"findIndex" | b"indexOf", _) => Value {
                is_number: true,
                ..self.made_by(call)
            },
            (b"", b"pop" | b"shift", None) => {
                let mut list = self.trace(object, depth);
                list.vary_with(&self.made_by(call));
                let function = self.outline.function_of(tree.hir[call].pos);
                list.inputs.add(Inputs::made_in(function));
                list.step(ELEMENT)
            }
            (b"", b"map", Some(_)) => {
                if !self.looks_for_sources && self.written_holders.insert(call) {
                    let results = Filling::Results { site, list: object };
                    self.fillings.push((call, results));
                    self.fill_holders();
                }
                self.made_by(call)
            }
            (b"", b"slice", Some(start)) => {
                let slice = self.slice(object, start, tree.argument(site, 1), depth);
                self.put_in_new_list(slice, call)
            }
            (b"", name, _) if METHODS_THAT_KEEP_ELEMENTS.contains(&name) => {
                let mut value = self.trace(object, depth);
                for argument in tree.hir.ids(tree.hir[site].args) {
                    if !matches!(tree.kind(argument), ExprKind::Fn(_)) {
                        value.add_loops_of(&self.trace(argument, depth));
                    }
                }
                if self.makes_list(call) {
                    value.list_maker = Some(call);
                }
                self.put_in_new_list(value, call)
            }
            _ => self.made_by(call),
        }
    }

    fn slice(&mut self, list: ExprId, start: ExprId, end: Option<ExprId>, depth: u32) -> Value {
        let (mut slice, first) = (self.trace(list, depth), self.trace(start, depth));
        let last = end.map_or_else(Value::default, |it| self.trace(it, depth));
        let overlaps = first.steps_by_one
            || (end.zip(first.stride))
                .is_some_and(|(end, stride)| self.tree.reaches_into_next_part(end, stride));
        slice.loop_that_moves_bound = None;
        for bound in [&first, &last] {
            slice.inputs.add(bound.inputs);
            add_all(&mut slice.variables, &bound.variables);
            add_all(&mut slice.fields, &bound.fields);
            slice.depend_on_state_of(bound);
        }
        slice.changes_out_of_sight |= first.changes_out_of_sight && last.changes_out_of_sight;
        for &it in first.loops.iter().chain(&last.loops) {
            let moves = |bound: &Value| bound.loops.contains(&it);
            let is_sure = |bound: &Value| !bound.loops_that_may_keep_it.contains(&it);
            if !moves(&first) || !moves(&last) {
                let is_loop = self.outline.regions[it as usize].kind != RegionKind::Function;
                if is_loop && !moves(&slice) {
                    slice.loop_that_moves_bound = Some(it);
                }
                slice.may_renew_in(&[it]);
            } else if !overlaps && is_sure(&first) && is_sure(&last) {
                slice.renew_in(&[it]);
            } else {
                slice.may_renew_in(&[it]);
            }
        }
        slice
    }

    fn put_in_new_list(&self, mut value: Value, call: ExprId) -> Value {
        let is_part_of_call =
            |it: NewList| self.tree.range(call).contains(&self.tree.hir[it.call].pos);
        if value.new_list.is_none_or(is_part_of_call) {
            value.new_list = Some(NewList {
                call,
                may_come_back: false,
                path: value.path,
            });
        }
        value
    }

    fn is_map(&mut self, object: ExprId, depth: u32) -> bool {
        let (tree, value) = (self.tree, self.trace(object, depth));
        let (Source::Made(made), true) = (value.source, value.is_outermost) else {
            return false;
        };
        matches!(
            tree.kind(made),
            ExprKind::New(site) if matches!(tree.global(tree.callee(site)), b"Map" | b"WeakMap")
        )
    }

    fn target_of(&self, definition: Definition) -> Option<Node> {
        let bound = self.tree.bound;
        match definition {
            Definition::Assignment(assignment) => Some(Node::Expr(assignment)),
            Definition::LoopHead(statement) => Some(Node::Stmt(statement)),
            Definition::Declaration(name) => match self.tree.root_of_pattern(name) {
                PatParent::Var(it) => bound.var_stmt[it.idx()].some().map(Node::Stmt),
                _ => None,
            },
        }
    }

    /// The code from the definition to the end of the first node that holds both, if there's no way around the definition.
    fn reach_of(&self, definition: Definition, at: u32) -> Option<Range<u32>> {
        let tree = self.tree;
        let Some(mut node) = self.target_of(definition) else {
            return Some(0..u32::MAX);
        };
        let start = tree.range_of_node(node).start;
        loop {
            let range = tree.range_of_node(node);
            if range.contains(&at) {
                return Some(start..range.end);
            }
            let is_head = |it| match (it, node) {
                (Node::Stmt(it), Node::Expr(below)) => matches!(
                    tree.hir[it].kind,
                    StmtKind::While { test, .. } | StmtKind::For { test, .. } if test == below
                ),
                (_, Node::Stmt(below)) => tree.bound.is_head_of_for(tree.hir, below),
                _ => false,
            };
            match tree.above(node) {
                Some((above, Way::Always)) => node = above,
                Some((above, Way::Repeatedly)) if is_head(above) => {
                    let range = tree.range_of_node(above);
                    return range.contains(&at).then_some(start..range.end);
                }
                Some((above, _)) => {
                    let branch = tree.range_of_branch(above, node);
                    return branch.contains(&at).then_some(start..branch.end);
                }
                None if !tree.is_at_top(node) => return None,
                None => {
                    let function = self.outline.function_of(start);
                    let is_inside = |it| self.outline.is_in_scope(at, it);
                    return function.is_none_or(is_inside).then_some(start..u32::MAX);
                }
            }
        }
    }

    fn starts_with(&self, mut expression: ExprId, symbol: SymbolId) -> bool {
        let tree = self.tree;
        loop {
            expression = tree.hir.skip_type_assertions(expression);
            expression = match tree.kind(expression) {
                ExprKind::Dot { obj, .. } => obj,
                ExprKind::Binary {
                    op: BinOp::Add | BinOp::Sub,
                    left,
                    ..
                } => left,
                _ => return tree.symbol_of(expression) == Some(symbol),
            };
        }
    }

    fn loop_that_stores_to(&self, target: ExprId) -> Option<StmtId> {
        let bound = self.tree.bound;
        let Parent::Stmt(head) = bound.parent_of_expr(target) else {
            return None;
        };
        match bound.parent_of_stmt(head) {
            Parent::Stmt(statement) => Some(statement),
            _ => None,
        }
    }

    fn definition_at(
        &self,
        symbol: SymbolId,
        stores: &[SymbolStore],
        at: u32,
    ) -> Option<(Definition, Range<u32>)> {
        let (tree, hir) = (self.tree, self.tree.hir);
        let declarations = tree.bound.symbol(symbol).decls;
        if declarations.len() + stores.len() > MAX_DEFINITIONS {
            return None;
        }
        let declared = declarations.iter().filter_map(|it| match *it {
            Decl::Var(name) | Decl::Param(name) | Decl::Require(name) => {
                Some((hir[name].pos, Definition::Declaration(name)))
            }
            _ => None,
        });
        let first = declared.clone().next()?.1;
        let assigned = stores.iter().filter_map(|store| {
            let definition = match store.kind {
                StoreKind::Assign => {
                    let (assignment, value) = self.tree.assignment_to(store.target)?;
                    let ends_before = hir[assignment].end <= at;
                    (ends_before && !self.starts_with(value, symbol))
                        .then_some(Definition::Assignment(assignment))?
                }
                StoreKind::ForIn | StoreKind::ForOf => {
                    Definition::LoopHead(self.loop_that_stores_to(store.target)?)
                }
                _ => return None,
            };
            Some((hir[store.target].pos, definition))
        });
        let before = declared.chain(assigned).filter(|it| it.0 <= at);
        let reaching = before.filter_map(|it| Some((it.0, it.1, self.reach_of(it.1, at)?)));
        match reaching.max_by_key(|it| it.0) {
            Some((_, definition, reach)) => Some((definition, reach)),
            None => (declarations.len() == 1).then_some((first, 0..u32::MAX)),
        }
    }

    fn variable(&mut self, symbol: SymbolId, reference: ExprId, depth: u32) -> Value {
        let tree = self.tree;
        let only_value = self.only_value_of_symbol[symbol.idx()];
        if let Some((known, guess)) = self.only_values.get(only_value as usize) {
            self.first_guess = self.first_guess.min(*guess);
            return known.clone();
        }
        match tree.bound.binding_kind(symbol) {
            BindingKind::Import if (self.links.is_import_of_runtime)(symbol) => {
                return Value::from(Source::ImportOfRuntime, 0);
            }
            BindingKind::Import => {
                let mut value = Value::from(Source::Import, 0);
                value
                    .variables
                    .extend((self.links.export_behind_import)(symbol));
                self.add_uses(&mut value, symbol, u32::MAX);
                let index = self.only_values.len() as u32;
                self.only_value_of_symbol[symbol.idx()] = index;
                self.only_values.push((value.clone(), NO_GUESS));
                return value;
            }
            BindingKind::Class if tree.is_constant(symbol) => {
                return Value::from(Source::Unknown, 0);
            }
            BindingKind::Const | BindingKind::Let | BindingKind::Var | BindingKind::Parameter => {}
            _ => return Value::unknown(),
        }
        if let Some(index) = self.in_progress.iter().position(|&it| it == symbol) {
            self.first_guess = self.first_guess.min(index);
            return match index + 1 == self.in_progress.len() {
                true => Value::number(),
                false => Value::unknown(),
            };
        }
        if tree.bound.is_visible_to_eval(symbol) {
            let source = match tree.bound.symbol(symbol).decls {
                [Decl::Var(name) | Decl::Param(name), ..] => Source::SeenByEval(*name),
                _ => Source::Unknown,
            };
            return Value {
                source,
                ..Value::unknown()
            };
        }
        let (stores, at) = (tree.bound.stores_to(symbol), tree.hir[reference].pos);
        let Some((definition, reach)) = self.definition_at(symbol, stores, at) else {
            return Value::unknown();
        };
        let key = (symbol, definition, reach.end);
        if let Some((known, guess)) = self.variables.get(&key) {
            self.first_guess = self.first_guess.min(*guess);
            return known.clone();
        }
        let before = (replace(&mut self.first_guess, NO_GUESS), self.guessed.len());
        let depth = depth * u32::from(!self.in_progress.is_empty());
        self.in_progress.push(symbol);
        let (mut value, defined_at) = match definition {
            Definition::Declaration(name) => (self.bound_to(name, depth), tree.hir[name].pos),
            Definition::Assignment(it) => (self.trace(it, depth), tree.hir[it].pos),
            Definition::LoopHead(it) => (self.next_in(it, depth), tree.hir[it].start),
        };
        self.add_stores(&mut value, symbol, stores, defined_at, reach, depth);
        self.add_uses(&mut value, symbol, defined_at);
        if self.is_shared(&value, symbol, defined_at) {
            let (file, id) = (self.links.file, symbol);
            add_all(&mut value.variables, &[Sym { file, id }]);
        }
        value.is_bigint |=
            (tree.declared_type(reference)).is_some_and(|it| tree.is_for_bigints(it));
        self.in_progress.pop();
        self.forget_guesses(before.1);
        match stores.is_empty() && tree.bound.symbol(symbol).decls.len() == 1 {
            true => self.remember(Subject::OnlyValue(symbol), &value),
            false => self.remember(Subject::Variable(key), &value),
        }
        self.first_guess = self.first_guess.min(before.0);
        self.fill_holders();
        value
    }

    /// It may hold something else by the time that another function looks at it.
    fn is_shared(&self, value: &Value, symbol: SymbolId, defined_at: u32) -> bool {
        let (tree, function) = (self.tree, self.outline.function_of(defined_at));
        let is_holder = |it| {
            self.outline.scope_of(defined_at).is_none()
                || !value.loops_that_touch.is_empty()
                || self.touches.of_holders.contains_key(&it)
        };
        let is_captured = || {
            let mut uses = tree.references_to(symbol).take(MAX_USES_LOOKED_AT);
            tree.is_exported(symbol)
                || uses.any(|it| self.outline.function_of(tree.hir[it].pos) != function)
        };
        self.links.is_in_program
            && value.variables.len() < MAX_DEFINITIONS
            && (value.is_outermost && matches!(value.source, Source::Made(it) if is_holder(it))
                || !tree.bound.stores_to(symbol).is_empty() && is_captured())
    }

    fn add_stores(
        &mut self,
        value: &mut Value,
        symbol: SymbolId,
        stores: &[SymbolStore],
        defined_at: u32,
        reach: Range<u32>,
        depth: u32,
    ) {
        let (tree, function) = (self.tree, self.outline.function_of(defined_at));
        let (mut gets_other_values, mut moves) = (false, Moves::new());
        let start = (!stores.is_empty()).then(|| value.clone());
        for store in stores {
            let at = tree.hir[store.target].pos;
            let is_definition = at == defined_at
                || (self.loop_that_stores_to(store.target))
                    .is_some_and(|it| tree.hir[it].start == defined_at);
            if is_definition || !reach.contains(&at) && self.outline.function_of(at) == function {
                continue;
            }
            let (loops, is_in_other_function) = self.loops_between(at, Some(defined_at));
            value.renew_in(&loops);
            value.changes_out_of_sight |= is_in_other_function;
            let stored = self.tree.assignment_to(store.target).map(|it| it.1);
            let moves_on = match store.kind {
                StoreKind::Update(_) | StoreKind::CompoundAssign(BinOp::Add | BinOp::Sub) => true,
                StoreKind::Assign => stored.is_some_and(|it| self.starts_with(it, symbol)),
                _ => false,
            };
            if moves_on {
                moves.push(*store);
            } else {
                value.may_come_back = true;
                (value.new_list, value.last_read, value.path) = (None, None, 0);
                if value.source != Source::None || stored.is_none() {
                    value.source = Source::Unknown;
                }
            }
            let stored = stored.map(|it| self.trace(it, depth));
            if let Some(stored) = &stored {
                let inputs = value.inputs;
                value.add_loops_of(stored);
                if is_in_other_function {
                    value.inputs = inputs;
                }
                value.list_maker = stored.list_maker.or(value.list_maker);
                value.is_bigint |= stored.is_bigint;
            }
            value.is_float &= moves_on || stored.as_ref().is_some_and(|it| it.is_float);
            let gets_text = stored.as_ref().is_some_and(|it| it.is_text);
            let gets_number = match store.kind {
                StoreKind::Update(_) => true,
                StoreKind::CompoundAssign(op) if op != BinOp::Add && is_arithmetic(op) => true,
                _ => stored.is_some_and(|it| it.is_number),
            };
            value.is_number |= gets_number && moves_on && !value.is_text;
            value.is_text = (value.is_text || gets_text) && moves_on;
            gets_other_values |= !gets_number;
        }
        value.is_number &= !gets_other_values;
        if let (Some(start), [first, ..]) = (start, &moves[..]) {
            let steps: SmallVec<[_; 2]> = moves.iter().map(|it| self.step_of(it)).collect();
            value.steps_by_one = steps.iter().all(|it| it.is_one);
            value.may_come_back |= steps.iter().any(|it| it.is_back != steps[0].is_back)
                || !(moves.iter()).any(|it| self.keeps_up_with_uses(it, &moves));
            value.stride = steps[0].size.filter(|_| !value.steps_by_one);
            value.limit = None;
            let at = tree.hir[first.target].pos;
            if let Some(&region) = self.loops_between(at, Some(defined_at)).0.first() {
                self.add_way_from(&start, value, (first, &steps[0], region), depth);
            }
        }
    }

    /// The `end` of `i < end`, if nothing else ends the loop.
    fn end_of_way(&self, store: &SymbolStore, region: u32) -> Option<ExprId> {
        use BinOp::{Ge, Gt, Le, Lt, NotEq, NotEqEq};
        let tree = self.tree;
        let mut ways = tree.ways_above(Node::Expr(store.target));
        let Node::Stmt(statement) = ways.find(|it| it.1 == Way::Repeatedly)?.0 else {
            return None;
        };
        let (StmtKind::DoWhile { test, .. }
        | StmtKind::For { test, .. }
        | StmtKind::While { test, .. }) = tree.hir[statement].kind
        else {
            return None;
        };
        match tree.kind(test.some()?) {
            _ if self.outline.regions[region as usize].may_end_early => None,
            ExprKind::Binary {
                op: Ge | Gt | Le | Lt | NotEq | NotEqEq,
                left,
                right,
            } => [(left, right), (right, left)]
                .into_iter()
                .find_map(|it| self.starts_with(it.0, store.symbol).then_some(it.1)),
            _ => None,
        }
    }

    /// A loop takes `value` on from `start`, which may be another one on each iteration of an outer loop.
    fn add_way_from(
        &mut self,
        start: &Value,
        value: &mut Value,
        (store, step, region): (&SymbolStore, &Step, u32),
        depth: u32,
    ) {
        let is_loop = |&it: &u32| self.outline.regions[it as usize].kind != RegionKind::Function;
        let outer: SmallVec<[u32; 2]> = start.loops.iter().copied().filter(is_loop).collect();
        let end = self.end_of_way(store, region);
        if outer.is_empty() {
            value.limit = end.filter(|_| value.steps_by_one);
            return;
        }
        if step.field.is_some() {
            if start.is_element() || start.fields.last() == step.field.as_ref() {
                value.may_stay_in(&outer);
            }
            return;
        }
        let overlaps = start.steps_by_one
            || (end.zip(start.stride))
                .is_some_and(|(end, stride)| self.tree.reaches_into_next_part(end, stride));
        let end = end.map(|it| self.trace(it, depth));
        let moves = |end: &Value| {
            let is_sure = |it| !end.loops_that_may_keep_it.contains(it);
            end.changes_out_of_sight
                || (end.loops.iter()).any(|it| outer.contains(it) && is_sure(it))
        };
        let sizes = start.limit.zip(value.stride);
        match end.as_ref().map(moves) {
            Some(false) if value.steps_by_one && !value.may_come_back => value.stay_in(&outer),
            // One part after the other, or one column after the other.
            Some(true) if !overlaps => {}
            _ if sizes.is_some_and(|(limit, stride)| self.tree.fits_into(limit, stride)) => {}
            _ => value.may_stay_in(&outer),
        }
    }

    fn step_of(&self, store: &SymbolStore) -> Step {
        let tree = self.tree;
        let stored = self.tree.assignment_to(store.target).map(|it| it.1);
        let (op, size) = match (store.kind, stored.map(|it| tree.kind(it))) {
            (StoreKind::Update(op), _) => {
                return Step {
                    is_back: matches!(op, UnOp::PostDec | UnOp::PreDec),
                    is_one: true,
                    size: None,
                    field: None,
                };
            }
            (StoreKind::CompoundAssign(op), _) => (op, stored),
            (_, Some(ExprKind::Binary { op, right, .. })) => (op, Some(right)),
            _ => (BinOp::Add, None),
        };
        Step {
            is_back: op == BinOp::Sub,
            is_one: size.is_some_and(|it| tree.text(tree.range(it)) == b"1"),
            size,
            field: stored.and_then(|it| match tree.kind(tree.hir.skip_type_assertions(it)) {
                ExprKind::Dot { name, .. } if store.kind == StoreKind::Assign => Some(name),
                _ => None,
            }),
        }
    }

    /// No iteration uses the variable and leaves it as it is, or the loop ends once it has moved far enough.
    fn keeps_up_with_uses(&self, store: &SymbolStore, moves: &Moves) -> bool {
        let (tree, hir) = (self.tree, self.tree.hir);
        let uses = || tree.references_to(store.symbol).take(MAX_USES_LOOKED_AT);
        let has_move = |it: StmtId| {
            let range = it.some().map(|it| tree.range_of_node(Node::Stmt(it)));
            range.is_some_and(|range| (moves.iter()).any(|it| range.contains(&hir[it.target].pos)))
        };
        let (mut below, mut branch) = (Node::Expr(store.target), None);
        for (above, way) in tree.ways_above(below).take(MAX_DEPTH as usize) {
            let kind = match above {
                Node::Stmt(it) => Some(hir[it].kind),
                Node::Expr(_) => None,
            };
            match (way, kind) {
                (Way::Always, _) => {}
                (Way::Repeatedly, Some(kind)) => {
                    let test = match kind {
                        StmtKind::DoWhile { test, .. }
                        | StmtKind::For { test, .. }
                        | StmtKind::While { test, .. } => test.some().map(|it| tree.range(it)),
                        _ => None,
                    };
                    let whole = tree.range_of_node(above);
                    let mut inside = uses().map(|it| hir[it].pos).filter(|it| whole.contains(it));
                    return branch.is_none_or(|branch: Range<u32>| {
                        test.is_some_and(|test| uses().any(|it| test.contains(&hir[it].pos)))
                            || inside.all(|it| branch.contains(&it))
                    });
                }
                (_, Some(StmtKind::If { yes, no, .. })) if has_move(yes) && has_move(no) => {}
                _ if tree.has_only_exit_beside(above, below, true) => {}
                _ => branch = branch.or_else(|| Some(tree.range_of_branch(above, below))),
            }
            below = above;
        }
        let mut behind_declaration = uses().map(|it| hir[it].pos);
        branch.is_none_or(|branch| behind_declaration.all(|it| branch.contains(&it)))
    }

    fn add_uses(&mut self, value: &mut Value, symbol: SymbolId, defined_at: u32) {
        let tree = self.tree;
        if value.source == Source::None || self.looks_for_sources {
            return;
        }
        let is_result = match value.source {
            Source::Made(it) => matches!(tree.kind(it), ExprKind::Call(_)),
            source => source == Source::Import,
        };
        let (uses, mut runners) = (tree.references_to(symbol), Runners::default());
        runners.are_incomplete = uses.len() > MAX_USES_LOOKED_AT;
        for usage in uses.take(MAX_USES_LOOKED_AT) {
            if self.is_touched_at(usage, is_result, 0) {
                self.add_runners_of(tree.hir[usage].pos, Some(defined_at), &mut runners);
            }
        }
        value.get_touched_by(&runners);
    }

    pub(super) fn put_into(&mut self, holder: ExprId, value: ExprId, is_in_element: bool) {
        let hir = self.tree.hir;
        let (loops, is_in_function) = self.loops_between(hir[value].pos, Some(hir[holder].pos));
        let is_repeated = is_in_function || !loops.is_empty();
        let filling = match is_in_element {
            true => Filling::InElement { value, is_repeated },
            false => Filling::Entry { value, is_repeated },
        };
        self.fillings.push((holder, filling));
        self.fill_holders();
    }

    fn add_written_entries(&mut self, holder: ExprId) {
        let hir = self.tree.hir;
        if self.looks_for_sources || !self.written_holders.insert(holder) {
            return;
        }
        let entry = |value, is_repeated| (holder, Filling::Entry { value, is_repeated });
        match hir[holder].kind {
            ExprKind::Array(elements) => {
                let elements = hir.ids(elements).take(MAX_USES_LOOKED_AT);
                self.fillings.extend(elements.map(|it| entry(it, false)));
            }
            ExprKind::Object(properties) => {
                let properties = properties.iter().take(MAX_USES_LOOKED_AT).map(|it| hir[it]);
                (self.fillings)
                    .extend(properties.map(|it| entry(it.value, it.kind == PropKind::Spread)));
            }
            _ => {}
        }
        self.fill_holders();
    }

    fn fill_holders(&mut self) {
        if self.fillings.is_empty() || !self.in_progress.is_empty() || self.is_filling {
            return;
        }
        let before = self.first_guess;
        self.is_filling = true;
        while !self.fillings.is_empty() {
            for (holder, filling) in take(&mut self.fillings) {
                match filling {
                    Filling::Entry { value, is_repeated } => {
                        self.add_entry(holder, value, is_repeated, false);
                    }
                    Filling::InElement { value, is_repeated } => {
                        self.add_entry(holder, value, is_repeated, true);
                    }
                    Filling::Results { site, list } => self.add_results(holder, site, list),
                }
            }
        }
        (self.is_filling, self.first_guess) = (false, before);
    }

    fn add_entry(
        &mut self,
        holder: ExprId,
        entry: ExprId,
        is_repeated: bool,
        is_in_element: bool,
    ) -> EntryKind {
        let tree = self.tree;
        let (entry, is_repeated) = match entry.some().map(|it| tree.kind(it)) {
            None | Some(ExprKind::Missing) => return EntryKind::Other,
            Some(ExprKind::Spread(list)) => (list, true),
            Some(_) => (entry, is_repeated),
        };
        let value = self.trace(entry, 0);
        if let (Source::Argument(_), Some(parameter)) = (value.source, value.parameter)
            && value.is_outermost
            && self.parameters_put_in.insert((holder, parameter))
        {
            for (_, argument) in tree.arguments_passed_for(parameter) {
                self.put_into(holder, argument, is_in_element);
            }
        }
        let written = match value.source {
            Source::Made(it) | Source::Global(it) => it,
            _ => entry,
        };
        let kind = match tree.kind(written) {
            _ if is_in_element && written != holder => EntryKind::InElement,
            _ if value.is_number => EntryKind::Copy,
            _ if written == holder && value.is_in_field => EntryKind::PartOfEntry,
            _ if written == holder => EntryKind::Again,
            _ if !value.is_outermost => EntryKind::Other,
            ExprKind::Object(_) => EntryKind::ObjectLiteral,
            ExprKind::New(_) => EntryKind::Copy,
            ExprKind::Call(site) if tree.is_conversion(tree.callee(site)) => EntryKind::Copy,
            _ => EntryKind::Other,
        };
        if value.is_outermost && tree.makes_date(written) {
            self.holders_of_dates.insert(holder);
        }
        self.entries.push(Entry {
            holder: (tree.hir[holder].pos, tree.hir[holder].end),
            value: tree.range(if written == holder { entry } else { written }),
            kind,
            is_repeated,
            again: match tree.range(entry).contains(&tree.hir[written].pos) {
                true => None,
                false => self.paces_of_contents(value, tree.hir[entry].pos),
            },
        });
        kind
    }

    /// Of the function that `map()` gets.
    fn add_results(&mut self, call: ExprId, site: CallId, list: ExprId) {
        let tree = self.tree;
        let callback = tree.argument(site, 0);
        let function = callback.and_then(|it| tree.function_at(it));
        let results = function.into_iter().flat_map(|it| tree.results_of(it));
        let mut copies = function.is_some() || callback.is_some_and(|it| tree.is_conversion(it));
        for result in results.take(MAX_DEFINITIONS) {
            copies &= self.add_entry(call, result, true, false) != EntryKind::Other;
        }
        let list = self.trace(list, 0).source;
        if let Source::Made(written) | Source::Global(written) = list {
            self.entries.push(Entry {
                holder: (tree.hir[call].pos, tree.hir[call].end),
                value: tree.range(written),
                kind: EntryKind::MappedList {
                    call_at: last_token(tree.hir, tree.callee(site)),
                    // The arguments of the process aren't many.
                    copies: copies && list == Source::Made(written),
                },
                is_repeated: true,
                again: None,
            });
        }
    }

    /// What the head of a `for...in` or a `for...of` gets.
    pub(super) fn next_in(&mut self, statement: StmtId, depth: u32) -> Value {
        let tree = self.tree;
        let scope = self.outline.scope_of(tree.hir[statement].start);
        let (holder, is_text) = match tree.hir[statement].kind {
            StmtKind::ForIn { expr, .. } => (expr, true),
            StmtKind::ForOf { expr, is_await, .. } => match tree.holder_of_keys(expr) {
                Some(holder) => holder,
                None => {
                    let mut list = self.trace(expr, depth);
                    let regions = &self.outline.regions;
                    if scope.is_some_and(|it| !regions[it.0 as usize].may_end_early) {
                        list.take_as_whole();
                    }
                    let region = scope.map(|it| it.0).filter(|_| !is_await);
                    return Value {
                        last_read: region.map(|region| Read::HeadOfLoop { region }),
                        is_item_of_numbers: tree.is_declared_as_numbers(expr),
                        ..list.element_in(scope)
                    };
                }
            },
            _ => return Value::unknown(),
        };
        self.key_of((holder, is_text), scope, depth)
    }

    /// The next holder may have the same keys.
    fn key_of(
        &mut self,
        (holder, is_text): (ExprId, bool),
        scope: Option<Scope>,
        depth: u32,
    ) -> Value {
        let mut holder = self.trace(holder, depth);
        holder.loops_that_may_keep_it.clone_from(&holder.loops);
        Value {
            source: Source::None,
            new_list: None,
            is_text,
            ..holder.element_in(scope)
        }
    }

    /// The `forEach()` of a `Map` and the functions of a library pass keys.
    fn passes_index(
        &mut self,
        (list, method): (ExprId, &[u8]),
        callback: usize,
        depth: u32,
    ) -> bool {
        let tree = self.tree;
        if method == b"from" || callback == 0 && method != b"forEach" {
            return true;
        }
        let value = self.trace(list, depth);
        let made = match value.source {
            Source::Made(it) => Some(tree.kind(it)),
            _ => None,
        };
        tree.is_declared_as_array(list)
            || match made {
                Some(ExprKind::Call(site)) if callback == 0 && tree.returns_data(site) => true,
                _ if value.list_maker.is_some() => true,
                Some(ExprKind::Array(_)) => value.is_outermost,
                _ => false,
            }
    }

    pub(super) fn bound_to(&mut self, pattern: PatId, depth: u32) -> Value {
        let tree = self.tree;
        let mut value = match tree.bound.pat_parent[pattern.idx()] {
            PatParent::Var(declaration) => self.initial_value(declaration, depth),
            PatParent::Param(parameter) => self.argument_for(parameter, depth),
            PatParent::Prop(outer, property) => self.property_of(outer, property, depth),
            PatParent::Elem(outer, element) => {
                (self.bound_to(outer, depth + 1)).step(!u64::from(element.0) << 32)
            }
            PatParent::None => Value::unknown(),
        };
        if value.path == 0 {
            value.path = Root::Pattern(pattern).path();
        }
        value
    }

    pub(super) fn property_of(&mut self, pattern: PatId, property: PatPropId, depth: u32) -> Value {
        match self.tree.hir[property].key {
            PropKey::Name(name) if depth <= MAX_DEPTH && !self.tree.hir[property].is_rest => {
                let at = self.tree.hir[property].pos;
                let object = self.bound_to(pattern, depth + 1);
                if self.tree.hir[property].default.is_none()
                    && let Some(value) = self.written_field(&object, (name, at), depth + 1)
                {
                    return value;
                }
                Value {
                    last_read: Some(Read::Field { at }),
                    is_bigint: self.fields_for_bigints.contains(&name),
                    ..object.field(name)
                }
            }
            _ => Value::unknown(),
        }
    }

    fn initial_value(&mut self, declaration: VarDeclId, depth: u32) -> Value {
        let (hir, bound) = (self.tree.hir, self.tree.bound);
        if let Some(value) = hir[declaration].init.some() {
            return self.trace(value, depth);
        }
        let statement = bound.var_stmt[declaration.idx()].some();
        match statement.map(|it| (it, bound.parent_of_stmt(it))) {
            Some((head, Parent::Stmt(it)))
                if matches!(
                    hir[it].kind,
                    StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. } if left == head
                ) =>
            {
                self.next_in(it, depth)
            }
            _ => Value::from(Source::Unknown, 0),
        }
    }

    fn argument_for(&mut self, parameter: ParamId, depth: u32) -> Value {
        let (tree, hir) = (self.tree, self.tree.hir);
        let function = tree.bound.param_fn[parameter.idx()];
        let index = hir[function].params.position_of(parameter.idx());
        let index = index.filter(|_| !hir[parameter].flags.contains(Flags::REST));
        if let Some(value) = index.and_then(|it| self.find_argument(function, it, depth)) {
            return value;
        }
        let mut value = Value::from(Source::Argument(function), 0);
        let scope = self.outline.scope_of(hir[function].anchor);
        value.parameter = index.map(|_| parameter);
        value.inputs = Inputs::parameter(scope, index);
        value.loops.extend(scope.map(|it| it.0));
        if let Some(default) = hir[parameter].default.some() {
            value.add_loops_of(&self.trace(default, depth));
        }
        value
    }

    fn find_argument(&mut self, function: FnId, index: usize, depth: u32) -> Option<Value> {
        let (tree, scope) = (
            self.tree,
            self.outline.scope_of(self.tree.hir[function].anchor)?,
        );
        let written = match tree.bound.fns[function.idx()].owner {
            FnOwner::Expr(it) => Some(it),
            _ => None,
        };
        match self.outline.regions[scope.0 as usize].kind {
            RegionKind::FunctionRunPerElement => {
                let (_, site, callback) = tree.call_with(written?)?;
                let (list, method) = tree.list_looped_over(site, callback)?;
                let first = usize::from(method.starts_with(b"reduce"));
                let value = match (method, index.checked_sub(first)?) {
                    (b"sort" | b"toSorted", _) => self.trace(list, depth).element_in(None),
                    (_, 0) => match tree.holder_of_keys(list) {
                        Some(holder) => self.key_of(holder, Some(scope), depth),
                        None => {
                            let mut list = self.trace(list, depth);
                            if !may_stop_early(method) {
                                list.take_as_whole();
                            }
                            list.element_in(Some(scope))
                        }
                    },
                    (_, 1) if self.passes_index((list, method), callback, depth) => Value {
                        is_number: true,
                        steps_by_one: true,
                        ..Value::default().element_in(Some(scope))
                    },
                    (_, 1) => self.key_of((list, false), Some(scope), depth),
                    _ => return None,
                };
                let callback = Some(Callback {
                    function,
                    call_at: last_token(tree.hir, tree.callee(site)),
                    may_come_back: false,
                });
                Some(Value { callback, ..value })
            }
            RegionKind::FunctionRunInPlace => match tree.call_of(written?) {
                Some(site) => Some(self.trace(tree.argument(site, index)?, depth)),
                None => {
                    let site = tree.call_with(written?)?.1;
                    let (promise, method) = tree.named_member(tree.callee(site))?;
                    (method == b"then").then(|| self.made_by(promise))
                }
            },
            _ => {
                let site =
                    tree.call_of(self.outline.regions[scope.0 as usize].only_call?.callee)?;
                Some(Value {
                    inputs: Inputs::parameter(Some(scope), Some(index)),
                    ..self.trace(tree.argument(site, index)?, depth)
                })
            }
        }
    }
}
