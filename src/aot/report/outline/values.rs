use core::ops::Range;

use bun_sema::atom::Atom;
use bun_sema::bind::{
    BindingKind, Decl, FnOwner, Parent, PatParent, StoreKind, SymbolId, SymbolStore,
};
use bun_sema::hir::{
    BinOp, CallId, ExprId, ExprKind, Flags, FnId, ParamId, PatId, PatPropId, PropId, PropKey,
    PropKind, StmtId, StmtKind, VarDeclId,
};
use bun_sema::util::SharedSort;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

use super::tree::{Node, Tree, Way};
use super::{Outline, RegionKind, Scope, last_token};
use crate::report::blocks::sort_by_offset;

const MAX_DEPTH: u32 = 24;
const MAX_STEPS_FOR_EXPRESSION: usize = 64;
pub(super) const MAX_DEFINITIONS: usize = 16;
const MAX_USES_LOOKED_AT: usize = 256;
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
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum EntryKind {
    ObjectLiteral,
    /// The result of `new` or of a conversion.
    Copy,
    Other,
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
    Argument(FnId),
}

#[derive(Copy, Clone, Default, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Depth {
    Outermost,
    #[default]
    Inside,
    /// In a field of the source or of its elements.
    InField,
}

#[derive(Clone, Default)]
pub(super) struct Value {
    pub source: Source,
    pub path: u64,
    pub depth_in_source: Depth,
    /// Each of their iterations gets another value. For a function, each call.
    pub loops: SmallVec<[u32; 2]>,
    /// They may change what the value holds.
    loops_that_touch: SmallVec<[u32; 2]>,
    pub fields: SmallVec<[Atom; 2]>,
    pub changes_out_of_sight: bool,
    is_touched_out_of_sight: bool,
    pub may_come_back: bool,
    pub depends_on_this: bool,
    pub callback: Option<Callback>,
    pub new_list: Option<NewList>,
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
}

impl Value {
    fn from(source: Source, path: u64) -> Value {
        Value {
            source,
            path,
            depth_in_source: Depth::Outermost,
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
        add_all(&mut self.loops, &other.loops);
        add_all(&mut self.fields, &other.fields);
        self.changes_out_of_sight |= other.changes_out_of_sight;
        self.may_come_back |= other.may_come_back;
        self.depends_on_this |= other.depends_on_this;
    }

    pub(super) fn step(mut self, step: u64) -> Value {
        self.path = (self.path.rotate_left(26) ^ step).wrapping_mul(0x9E37_79B9_7F4A_7C15);
        self.depth_in_source = self.depth_in_source.max(Depth::Inside);
        add_all(&mut self.loops, &self.loops_that_touch);
        self.changes_out_of_sight |= self.is_touched_out_of_sight;
        self
    }

    fn field(mut self, name: Atom) -> Value {
        self.fields.push(name);
        self.depth_in_source = Depth::InField;
        self.step(name.0.into())
    }

    fn element_in(mut self, scope: Option<Scope>) -> Value {
        self.loops.extend(scope.map(|it| it.0));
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
            ..self
        }
    }
}

fn add_all<T: Copy + PartialEq>(to: &mut SmallVec<[T; 2]>, items: &[T]) {
    for &item in items {
        if !to.contains(&item) {
            to.push(item);
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Hash)]
enum Definition {
    Declaration(PatId),
    Assignment(ExprId),
    LoopHead(StmtId),
}

pub(super) struct Tracer<'t, 'a, 's> {
    pub tree: &'t Tree<'a, 's>,
    pub outline: &'t Outline,
    variables: FxHashMap<(SymbolId, Definition, u32), Value>,
    /// For each symbol that gets one value, its index in `only_values`.
    only_value_of_symbol: Vec<u32>,
    only_values: Vec<Value>,
    in_progress: Vec<SymbolId>,
    values_of_properties: FxHashMap<ExprId, Value>,
    steps_left: usize,
    pub entries: Vec<Entry>,
    names_of_holders: FxHashSet<(ExprId, Option<SymbolId>)>,
}

impl<'t, 'a, 's> Tracer<'t, 'a, 's> {
    pub(super) fn new(tree: &'t Tree<'a, 's>, outline: &'t Outline) -> Self {
        Tracer {
            tree,
            outline,
            variables: FxHashMap::default(),
            only_value_of_symbol: vec![u32::MAX; tree.bound.symbols.len()],
            only_values: Vec::new(),
            in_progress: Vec::new(),
            values_of_properties: FxHashMap::default(),
            steps_left: tree.hir.exprs.len() * MAX_STEPS_FOR_EXPRESSION,
            entries: Vec::new(),
            names_of_holders: FxHashSet::default(),
        }
    }

    /// The loops around `offset` that `other` isn't in, and whether there is a function in between.
    fn loops_between(&self, offset: u32, other: Option<u32>) -> (SmallVec<[u32; 2]>, bool) {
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

    fn made_by(&self, expression: ExprId) -> Value {
        let at = self.tree.hir[expression].pos;
        let mut value = Value::from(Source::Made(expression), at.into());
        value.loops = self.loops_between(at, None).0;
        (value.loops).extend(self.outline.function_of(at).map(|it| it.0));
        value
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
        use BinOp::{Add, And, Comma, Mul, Nullish, Or, Sub};
        let tree = self.tree;
        if depth > MAX_DEPTH || self.steps_left == 0 {
            return Value::unknown();
        }
        self.steps_left -= 1;
        let (expression, depth) = (tree.hir.skip_type_assertions(expression), depth + 1);
        match tree.kind(expression) {
            ExprKind::Ident(name) => match tree.symbol_of(expression) {
                Some(symbol) => self.variable(symbol, expression, depth),
                None => Value::from(Source::Global(expression), name.0.into()),
            },
            ExprKind::This => Value {
                depends_on_this: true,
                ..Value::from(Source::Unknown, ELEMENT)
            },
            ExprKind::Null | ExprKind::True | ExprKind::False => Value::default(),
            ExprKind::Number(_) | ExprKind::String(_) | ExprKind::BigInt(_) => Value::default(),
            ExprKind::Array(_) | ExprKind::Object(_) => {
                self.add_written_entries(expression, depth);
                self.made_by(expression)
            }
            ExprKind::Await(operand) => self.trace(operand, depth),
            ExprKind::Assign {
                op: None, value, ..
            } => self.trace(value, depth),
            ExprKind::Dot { .. } | ExprKind::Index { .. } => self.member(expression, depth),
            ExprKind::Call(site) => self.result(expression, site, depth),
            ExprKind::Unary { operand, .. } => self.trace(operand, depth).into_key(),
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
                let mut value = self.trace(left, depth).into_key();
                value.vary_with(&self.trace(right, depth).into_key());
                value.may_come_back |= !matches!(op, Add | Mul | Sub);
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
                _ => return self.element(obj, index, depth),
            },
            _ => return Value::unknown(),
        };
        let chain = Source::Global(tree.hir.skip_type_assertions(object));
        let object = self.trace(object, depth);
        if let Some(written) = self.value_of_property(&object, name) {
            let mut value = self.trace_property(written, depth);
            value.fields.push(name);
            add_all(&mut value.loops, &object.loops_that_touch);
            return value;
        }
        let mut value = object.field(name);
        if value.source == chain {
            value.source = Source::Global(member);
        }
        value
    }

    fn trace_property(&mut self, written: ExprId, depth: u32) -> Value {
        if let Some(known) = self.values_of_properties.get(&written) {
            return known.clone();
        }
        let value = self.trace(written, depth);
        self.values_of_properties.insert(written, value.clone());
        value
    }

    fn value_of_property(&self, object: &Value, name: Atom) -> Option<ExprId> {
        let hir = self.tree.hir;
        let (Source::Made(literal), Depth::Outermost) = (object.source, object.depth_in_source)
        else {
            return None;
        };
        let ExprKind::Object(properties) = hir[literal].kind else {
            return None;
        };
        let may_set_it =
            |&it: &PropId| hir[it].key == PropKey::Name(name) || hir[it].kind == PropKind::Spread;
        let last = hir[properties.iter().rev().find(may_set_it)?];
        matches!(last.kind, PropKind::Init | PropKind::Shorthand).then_some(last.value)
    }

    fn element(&mut self, list: ExprId, key: ExprId, depth: u32) -> Value {
        let mut value = self.trace(list, depth).step(ELEMENT);
        value.vary_with(&self.trace(key, depth).into_key());
        value
    }

    fn result(&mut self, call: ExprId, site: CallId, depth: u32) -> Value {
        let tree = self.tree;
        let Some((object, name)) = tree.named_member(tree.callee(site)) else {
            return self.made_by(call);
        };
        match (tree.global(object), name, tree.argument(site, 0)) {
            (b"Object", b"entries" | b"values", Some(holder))
            | (b"Array", b"from", Some(holder))
                if tree.hir[site].args.len() == 1 =>
            {
                let value = self.trace(holder, depth);
                self.put_in_new_list(value, call)
            }
            (b"", b"at", Some(index)) => self.element(object, index, depth),
            (b"", b"get", Some(key)) if self.is_map(object, depth) => {
                self.element(object, key, depth)
            }
            (b"", b"pop" | b"shift", None) => {
                let mut value = self.trace(object, depth).step(ELEMENT);
                value.vary_with(&self.made_by(call));
                value
            }
            (b"", b"map", Some(callback)) => {
                if self.names_of_holders.insert((call, None)) {
                    self.add_mapped_entries(call, site, object, callback, depth);
                }
                self.made_by(call)
            }
            (b"", name, _) if METHODS_THAT_KEEP_ELEMENTS.contains(&name) => {
                let mut value = self.trace(object, depth);
                for argument in tree.hir.ids(tree.hir[site].args) {
                    if !matches!(tree.kind(argument), ExprKind::Fn(_)) {
                        add_all(&mut value.loops, &self.trace(argument, depth).loops);
                    }
                }
                self.put_in_new_list(value, call)
            }
            _ => self.made_by(call),
        }
    }

    fn put_in_new_list(&self, mut value: Value, call: ExprId) -> Value {
        let is_part_of_call =
            |it: NewList| self.tree.range(call).contains(&self.tree.hir[it.call].pos);
        if value.new_list.is_none_or(is_part_of_call) {
            value.new_list = Some(NewList {
                call,
                may_come_back: false,
            });
        }
        value
    }

    fn is_map(&mut self, object: ExprId, depth: u32) -> bool {
        let (tree, value) = (self.tree, self.trace(object, depth));
        let (Source::Made(made), Depth::Outermost) = (value.source, value.depth_in_source) else {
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

    /// `target = value`
    fn assignment_to(&self, target: ExprId) -> Option<(ExprId, ExprId)> {
        let (outer, user) = self.tree.user_of(target);
        match self.tree.kind(user?) {
            ExprKind::Assign { target, value, .. } if target == outer => Some((user?, value)),
            _ => None,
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
                    let (assignment, value) = self.assignment_to(store.target)?;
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
        if let Some(known) = self.only_values.get(only_value as usize) {
            return known.clone();
        }
        match tree.bound.binding_kind(symbol) {
            BindingKind::Import => return Value::from(Source::Import, symbol.0.into()),
            BindingKind::Const | BindingKind::Let | BindingKind::Var | BindingKind::Parameter => {}
            _ => return Value::unknown(),
        }
        if self.in_progress.last() == Some(&symbol) {
            return Value::default();
        }
        if self.in_progress.contains(&symbol) || tree.bound.is_visible_to_eval(symbol) {
            return Value::unknown();
        }
        let (stores, at) = (tree.bound.stores_to(symbol), tree.hir[reference].pos);
        let Some((definition, reach)) = self.definition_at(symbol, stores, at) else {
            return Value::unknown();
        };
        let key = (symbol, definition, reach.end);
        if let Some(known) = self.variables.get(&key) {
            return known.clone();
        }
        self.in_progress.push(symbol);
        let (mut value, defined_at) = match definition {
            Definition::Declaration(name) => (self.bound_to(name, depth), tree.hir[name].pos),
            Definition::Assignment(it) => (self.trace(it, depth), tree.hir[it].pos),
            Definition::LoopHead(it) => (self.next_in(it, depth), tree.hir[it].start),
        };
        self.add_stores(&mut value, symbol, stores, defined_at, reach, depth);
        self.add_uses(&mut value, symbol, defined_at, depth);
        self.in_progress.pop();
        if stores.is_empty() && tree.bound.symbol(symbol).decls.len() == 1 {
            self.only_value_of_symbol[symbol.idx()] = self.only_values.len() as u32;
            self.only_values.push(value.clone());
        } else {
            self.variables.insert(key, value.clone());
        }
        value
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
        for store in stores {
            let at = tree.hir[store.target].pos;
            let is_definition = at == defined_at
                || (self.loop_that_stores_to(store.target))
                    .is_some_and(|it| tree.hir[it].start == defined_at);
            if is_definition || !reach.contains(&at) && self.outline.function_of(at) == function {
                continue;
            }
            let (loops, is_in_other_function) = self.loops_between(at, Some(defined_at));
            add_all(&mut value.loops, &loops);
            value.changes_out_of_sight |= is_in_other_function;
            let stored = self.assignment_to(store.target).map(|it| it.1);
            let moves_on = match store.kind {
                StoreKind::Update(_) | StoreKind::CompoundAssign(BinOp::Add | BinOp::Sub) => true,
                StoreKind::Assign => stored.is_some_and(|it| self.starts_with(it, symbol)),
                _ => false,
            };
            if !moves_on {
                value.may_come_back = true;
                value.new_list = None;
                if value.source != Source::None || stored.is_none() {
                    value.source = Source::Unknown;
                }
            }
            if let Some(stored) = stored {
                add_all(&mut value.loops, &self.trace(stored, depth).loops);
            }
        }
    }

    /// What the code does with a list or an object, other than to read from it.
    fn add_uses(&mut self, value: &mut Value, symbol: SymbolId, defined_at: u32, depth: u32) {
        let tree = self.tree;
        let holder = match value.source {
            Source::None => return,
            Source::Made(it) if value.depth_in_source == Depth::Outermost => Some(it),
            _ => None,
        };
        let is_result =
            matches!(value.source, Source::Made(it) if matches!(tree.kind(it), ExprKind::Call(_)));
        let holder = holder.filter(|&it| self.names_of_holders.insert((it, Some(symbol))));
        let uses = tree.references_to(symbol);
        value.is_touched_out_of_sight |= uses.len() > MAX_USES_LOOKED_AT;
        for usage in uses.take(MAX_USES_LOOKED_AT) {
            let member = tree.member_of(usage);
            let call = member.and_then(|it| Some((tree.call_of(it)?, tree.named_member(it)?.1)));
            let stored = member.filter(|&it| matches!(tree.kind(it), ExprKind::Index { .. }));
            let stored = stored.and_then(|it| self.assignment_to(it)).map(|it| it.1);
            let added = call.filter(|it| METHODS_THAT_ADD.contains(&it.1));
            let touches = match call {
                Some((site, name)) => {
                    METHODS_THAT_REARRANGE.contains(&name)
                        || !METHODS_THAT_KEEP_ELEMENTS.contains(&name)
                            && !METHODS_THAT_ONLY_READ.contains(&name)
                            && tree.list_looped_over(site, 0).is_none()
                }
                None => stored.is_some() || !is_result && self.is_handed_over(usage),
            };
            if !touches {
                continue;
            }
            let at = tree.hir[usage].pos;
            let (loops, is_in_function) = self.loops_between(at, Some(defined_at));
            add_all(&mut value.loops_that_touch, &loops);
            value.is_touched_out_of_sight |= is_in_function;
            let Some(holder) = holder else {
                continue;
            };
            let (loops, is_in_function) = self.loops_between(at, Some(tree.hir[holder].pos));
            let added = added.map(|(site, name)| {
                (tree.hir.ids(tree.hir[site].args)).skip(usize::from(name == b"set"))
            });
            for entry in added.into_iter().flatten().chain(stored) {
                self.add_entry(holder, entry, is_in_function || !loops.is_empty(), depth);
            }
        }
    }

    /// To a function that isn't followed.
    fn is_handed_over(&self, argument: ExprId) -> bool {
        let tree = self.tree;
        tree.call_with(argument).is_some_and(|(_, site, _)| {
            let callee = tree.callee(site);
            let object = tree.named_member(callee).map_or(callee, |it| it.0);
            tree.global(object).is_empty()
        })
    }

    fn add_written_entries(&mut self, holder: ExprId, depth: u32) {
        let hir = self.tree.hir;
        if !self.names_of_holders.insert((holder, None)) {
            return;
        }
        match hir[holder].kind {
            ExprKind::Array(elements) => {
                for element in hir.ids(elements).take(MAX_USES_LOOKED_AT) {
                    self.add_entry(holder, element, false, depth);
                }
            }
            ExprKind::Object(properties) => {
                for property in properties.iter().take(MAX_USES_LOOKED_AT) {
                    let is_spread = hir[property].kind == PropKind::Spread;
                    self.add_entry(holder, hir[property].value, is_spread, depth);
                }
            }
            _ => {}
        }
    }

    fn add_entry(
        &mut self,
        holder: ExprId,
        entry: ExprId,
        is_repeated: bool,
        depth: u32,
    ) -> EntryKind {
        let tree = self.tree;
        let (entry, is_repeated) = match entry.some().map(|it| tree.kind(it)) {
            None | Some(ExprKind::Missing) => return EntryKind::Other,
            Some(ExprKind::Spread(list)) => (list, true),
            Some(_) => (entry, is_repeated),
        };
        let value = self.trace(entry, depth);
        let written = match value.source {
            Source::Made(it) | Source::Global(it) => it,
            _ => entry,
        };
        let kind = match tree.kind(written) {
            _ if value.depth_in_source != Depth::Outermost => EntryKind::Other,
            ExprKind::Object(_) => EntryKind::ObjectLiteral,
            ExprKind::New(_) => EntryKind::Copy,
            ExprKind::Call(site) if tree.is_conversion(tree.callee(site)) => EntryKind::Copy,
            _ => EntryKind::Other,
        };
        self.entries.push(Entry {
            holder: (tree.hir[holder].pos, tree.hir[holder].end),
            value: tree.range(written),
            kind,
            is_repeated,
        });
        kind
    }

    fn add_mapped_entries(
        &mut self,
        call: ExprId,
        site: CallId,
        list: ExprId,
        callback: ExprId,
        depth: u32,
    ) {
        let tree = self.tree;
        let function = tree.function_at(callback);
        let results = function.into_iter().flat_map(|it| tree.results_of(it));
        let mut copies = function.is_some() || tree.is_conversion(callback);
        for result in results.take(MAX_DEFINITIONS) {
            copies &= self.add_entry(call, result, true, depth) != EntryKind::Other;
        }
        let list = self.trace(list, depth).source;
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
            });
        }
    }

    /// What the head of a `for...in` or a `for...of` gets.
    pub(super) fn next_in(&mut self, statement: StmtId, depth: u32) -> Value {
        let tree = self.tree;
        let scope = self.outline.scope_of(tree.hir[statement].start);
        let keys_of = |list| match tree.kind(tree.hir.skip_type_assertions(list)) {
            ExprKind::Call(site) => (tree.named_member(tree.callee(site)))
                .filter(|it| it.1 == b"keys")
                .map(|it| tree.argument(site, 0).unwrap_or(it.0)),
            _ => None,
        };
        let holder = match tree.hir[statement].kind {
            StmtKind::ForIn { expr, .. } => expr,
            StmtKind::ForOf { expr, .. } => match keys_of(expr) {
                Some(holder) => holder,
                None => return self.trace(expr, depth).element_in(scope),
            },
            _ => return Value::unknown(),
        };
        Value {
            source: Source::None,
            new_list: None,
            ..self.trace(holder, depth).element_in(scope)
        }
    }

    pub(super) fn bound_to(&mut self, pattern: PatId, depth: u32) -> Value {
        let tree = self.tree;
        match tree.bound.pat_parent[pattern.idx()] {
            PatParent::Var(declaration) => self.initial_value(declaration, depth),
            PatParent::Param(parameter) => self.argument_for(parameter, depth),
            PatParent::Prop(outer, property) => self.property_of(outer, property, depth),
            PatParent::Elem(outer, element) => {
                (self.bound_to(outer, depth + 1)).step(!u64::from(element.0) << 32)
            }
            PatParent::None => Value::unknown(),
        }
    }

    pub(super) fn property_of(&mut self, pattern: PatId, property: PatPropId, depth: u32) -> Value {
        match self.tree.hir[property].key {
            PropKey::Name(name) if depth <= MAX_DEPTH && !self.tree.hir[property].is_rest => {
                self.bound_to(pattern, depth + 1).field(name)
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
        let mut value = Value::from(Source::Argument(function), hir[parameter].pos.into());
        (value.loops).extend(self.outline.scope_of(hir[function].anchor).map(|it| it.0));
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
                    (_, 0) => self.trace(list, depth).element_in(Some(scope)),
                    (_, 1) => Value::default().element_in(Some(scope)),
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
                Some(self.trace(tree.argument(site, index)?, depth))
            }
        }
    }
}
