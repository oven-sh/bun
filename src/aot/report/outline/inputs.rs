use core::cmp::max_by_key;
use core::iter::{once, successors};
use core::mem::take;

use bun_sema::atom::{Atom, known};
use bun_sema::bind::{BindingKind, Decl, FnOwner, MemberOwner};
use bun_sema::hir::{
    BinOp, CallId, ClassId, ExprId, ExprKind, FnId, MemberKind, PatKind, PropKey, PropKind,
};
use bun_sema::program::{FileId, Sym};
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

use super::readings::{MAX_CALLERS_FOLLOWED, Reading};
use super::tree::{Node, Tree};
use super::values::{Source, Tracer, Value, is_arithmetic};
use super::{Links, Outline, RegionKind, Scope, last_token};
use crate::report::blocks::sort_by_offset;

const MAX_OPERANDS_LOOKED_AT: usize = 16;
const MAX_RESULTS_FOLLOWED: usize = 16;
const MAX_SLOTS_BEHIND_RESULT: usize = 8;
const METHODS_THAT_TAKE: [&[u8]; 6] = [b"delete", b"next", b"pop", b"read", b"shift", b"splice"];

/// The last bit stands for all further ones too.
const PARAMETERS: u16 = 0xff;
const THIS: u16 = 1 << 8;
/// Another value each time.
const STATE: u16 = 1 << 9;
const RESULT: u16 = 1 << 10;
const OPERANDS: u16 = PARAMETERS | THIS | RESULT;
const READ: u16 = 1 << 11;

fn bit_of_parameter(index: usize) -> u16 {
    1 << index.min(PARAMETERS.count_ones() as usize - 1)
}

/// What a value depends on, of all that may differ from one call to the next.
#[derive(Copy, Clone, Default, PartialEq, Eq, Hash, Debug)]
pub(super) struct Inputs {
    bits: u16,
    /// The innermost one with such parameters.
    function: Option<Scope>,
    /// Each of its calls gets to another value.
    maker: Option<Scope>,
}

impl Inputs {
    pub(super) const THIS: Inputs = Inputs::of(THIS);
    pub(super) const STATE: Inputs = Inputs::of(STATE);

    const fn of(bits: u16) -> Inputs {
        Inputs {
            bits,
            function: None,
            maker: None,
        }
    }

    pub(super) fn made_in(maker: Option<Scope>) -> Inputs {
        Inputs {
            maker,
            ..Inputs::default()
        }
    }

    /// All of them if there's no index.
    pub(super) fn parameter(function: Option<Scope>, index: Option<usize>) -> Inputs {
        Inputs {
            function,
            ..Inputs::of(index.map_or(PARAMETERS, bit_of_parameter))
        }
    }

    fn around(mut self, at: u32, outline: &Outline) -> Inputs {
        let is_around = |&it: &Scope| outline.is_in_scope(at, it);
        self.maker = self.maker.filter(is_around);
        self.function = self.function.filter(is_around);
        if self.function.is_none() {
            self.bits &= !PARAMETERS;
        }
        self
    }

    /// The scopes of both are around one place.
    pub(super) fn add(&mut self, other: Inputs) {
        let start = |scope: Option<Scope>| scope.map(|it| it.0);
        let (inner, outer) = match start(self.function) < start(other.function) {
            true => (other, *self),
            false => (*self, other),
        };
        let (mut bits, mut maker) = (outer.bits, outer.maker);
        if inner.function != outer.function {
            bits &= !PARAMETERS;
            maker = max_by_key(maker, outer.function, |&it| start(it));
        }
        *self = Inputs {
            bits: bits | inner.bits,
            function: inner.function,
            maker: max_by_key(maker, inner.maker, |&it| start(it)),
        };
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum Usage {
    Function,
    Method,
    Argument,
    Accessor,
}

/// A call or a read, and what a function is to it.
#[derive(Copy, Clone, Debug)]
pub(in crate::report) struct Site {
    /// The last character of a call, which no other call ends with.
    pub at: u32,
    usage: Usage,
}

impl Site {
    pub(in crate::report) fn runs_accessor(self) -> bool {
        self.usage == Usage::Accessor
    }

    pub(in crate::report) fn hands_function_over(self) -> bool {
        self.usage == Usage::Argument
    }

    pub(super) fn of_function(at: u32) -> Site {
        let usage = Usage::Function;
        Site { at, usage }
    }
}

/// What holds a value on its way to a read.
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
pub(in crate::report) enum Slot {
    Field(Atom),
    Variable(Sym),
    /// Of the function with that name.
    Argument(Atom),
}

/// Code that puts another value into a slot.
#[derive(Copy, Clone)]
pub(in crate::report) struct Change {
    /// Its last character.
    pub at: u32,
    pub is_assignment: bool,
}

/// A call that may put something into its argument.
#[derive(Copy, Clone)]
pub(super) struct Loan {
    slot: Slot,
    to: Atom,
    at: u32,
}

#[derive(Copy, Clone)]
pub(super) enum Supplier {
    Loop(Scope),
    Caller(Inputs),
    Result {
        at: u32,
    },
    /// Until it's known what is behind the name.
    Function(Atom),
    /// The same, but it's the name of a variable.
    Closure(Atom),
    Slot(Slot),
    State,
}

/// What an operand of a call, a choice or an assignment varies with.
#[derive(Copy, Clone)]
pub(super) struct Supply {
    at: u32,
    to: u16,
    from: Supplier,
}

#[derive(Default)]
pub(super) struct Supplies {
    found: Vec<Supply>,
    loans: Vec<Loan>,
    pending: Vec<ExprId>,
    seen: FxHashSet<ExprId>,
}

impl Supplies {
    fn add(&mut self, at: u32, to: u16, from: Supplier) {
        self.found.push(Supply { at, to, from });
    }

    fn wait_for(&mut self, source: ExprId) {
        if self.seen.insert(source) {
            self.pending.push(source);
        }
    }
}

/// The loops that may come back to a value, apart from those that supply another one.
#[derive(Copy, Clone, Default, PartialEq, Eq, Hash)]
enum Passes {
    /// `Reading::pass` tells about the nearer ones.
    #[default]
    BehindName,
    BehindFunction,
    All,
    None,
}

/// What is known about a value on the way from a read to the code that runs it.
#[derive(Copy, Clone, Default, PartialEq, Eq, Hash)]
pub(in crate::report) struct Trail {
    inputs: Inputs,
    passes: Passes,
}

impl Trail {
    pub(in crate::report) fn depends_on_this(self) -> bool {
        self.inputs.bits & THIS != 0 && self.passes != Passes::None
    }

    pub(in crate::report) fn without_passes(self) -> Trail {
        let passes = Passes::None;
        Trail { passes, ..self }
    }

    pub(in crate::report) fn counts_loops(self) -> bool {
        self.passes == Passes::All
    }
}

/// The function that a call leads out of.
#[derive(Copy, Clone)]
pub(in crate::report) struct Exited {
    pub function: Scope,
    pub is_in_file: bool,
    pub is_found_by_name: bool,
}

/// What a value varies with, apart from the inputs.
#[derive(Default)]
pub(in crate::report) struct Variations {
    pub loops: Vec<Scope>,
    pub slots: SmallVec<[Slot; 4]>,
}

/// What it takes all files to know.
#[derive(Default)]
pub(super) struct Meanings {
    accessors: FxHashSet<Atom>,
    changed: FxHashSet<Slot>,
    functions: FxHashSet<Atom>,
    functions_that_take: FxHashSet<Atom>,
    functions_of_packages_that_take: FxHashSet<Atom>,
    functions_of_packages_that_fill: FxHashSet<Atom>,
    slots_behind_results: FxHashMap<Atom, SmallVec<[Slot; 2]>>,
}

impl Meanings {
    pub(super) fn collect(outlines: &mut [Option<Outline>], own_names: &FxHashSet<Atom>) -> Self {
        let (mut meanings, mut behind_results) = (Meanings::default(), Vec::new());
        let mut calls_in_packages = Vec::new();
        for outline in outlines.iter_mut().flatten() {
            (meanings.functions_of_packages_that_take)
                .extend(take(&mut outline.names_of_functions_that_store));
            (meanings.functions_of_packages_that_fill)
                .extend(take(&mut outline.names_of_functions_that_fill));
            (meanings.accessors).extend(take(&mut outline.names_of_accessors));
            (meanings.functions).extend(outline.names_of_scopes.iter().map(|it| it.1));
            (meanings.changed).extend(outline.changes.iter().map(|it| it.0));
            match outline.is_in_program {
                true => behind_results.extend(take(&mut outline.suppliers_of_results)),
                false => calls_in_packages.extend(take(&mut outline.suppliers_of_results)),
            }
        }
        let foreign = &mut meanings.functions_of_packages_that_take;
        for _ in 0..MAX_CALLERS_FOLLOWED {
            let len = foreign.len();
            for &(function, supplier) in &calls_in_packages {
                if matches!(supplier, Supplier::Function(it) if foreign.contains(&it)) {
                    foreign.insert(function);
                }
            }
            if foreign.len() == len {
                break;
            }
        }
        (meanings.functions_that_take).extend(foreign.difference(own_names));
        let fillers = &mut meanings.functions_of_packages_that_fill;
        fillers.retain(|it| !own_names.contains(it));
        (meanings.changed).extend(fillers.iter().copied().map(Slot::Argument));
        for _ in 0..MAX_CALLERS_FOLLOWED {
            let (loans, len) = (outlines.iter().flatten(), meanings.changed.len());
            for loan in loans.flat_map(|it| &it.loans) {
                if meanings.changed.contains(&Slot::Argument(loan.to)) {
                    meanings.changed.insert(loan.slot);
                }
            }
            if meanings.changed.len() == len {
                break;
            }
        }
        for _ in 0..MAX_CALLERS_FOLLOWED {
            let mut is_done = true;
            for &(function, supplier) in &behind_results {
                is_done &= !meanings.add_behind(function, supplier);
            }
            if is_done {
                break;
            }
        }
        meanings
    }

    /// The slots that lead to what it supplies. Nothing if that's another value each time.
    fn slots_behind(&self, supplier: Supplier) -> Option<SmallVec<[Slot; 2]>> {
        let (slot, function) = match supplier {
            Supplier::Closure(it) if !self.functions.contains(&it) => return None,
            Supplier::Function(it) | Supplier::Closure(it) => (None, Some(it)),
            Supplier::Slot(slot @ Slot::Field(it)) if self.accessors.contains(&it) => {
                (Some(slot), Some(it))
            }
            Supplier::Slot(slot) => (Some(slot), None),
            _ => return None,
        };
        if function.is_some_and(|it| self.functions_that_take.contains(&it)) {
            return None;
        }
        let behind = function.and_then(|it| self.slots_behind_results.get(&it));
        let slot = slot.filter(|it| self.changed.contains(it));
        Some(
            slot.iter()
                .chain(behind.into_iter().flatten())
                .copied()
                .collect(),
        )
    }

    /// Whether that's news.
    fn add_behind(&mut self, function: Atom, supplier: Supplier) -> bool {
        if self.functions_that_take.contains(&function) {
            return false;
        }
        let wraps_namesake = matches!(supplier, Supplier::Function(it) if it == function)
            && self.functions_of_packages_that_take.contains(&function);
        let Some(slots) = self.slots_behind(supplier).filter(|_| !wraps_namesake) else {
            return self.functions_that_take.insert(function);
        };
        let mut is_news = false;
        for slot in slots {
            let known = self.slots_behind_results.entry(function).or_default();
            if known.len() == MAX_SLOTS_BEHIND_RESULT {
                return self.functions_that_take.insert(function);
            }
            if !known.contains(&slot) {
                known.push(slot);
                is_news = true;
            }
        }
        is_news
    }
}

impl Tree<'_, '_> {
    fn last_character(&self, expression: ExprId) -> u32 {
        let range = self.range(expression);
        range.end.saturating_sub(1).max(range.start)
    }

    /// Of the call that calls or gets `function`.
    pub(super) fn site_of(&self, function: ExprId) -> Option<Site> {
        let (call, usage) = match (self.call_of(function), self.kind(function)) {
            (Some(_), ExprKind::Dot { .. }) => (self.user_of(function).1?, Usage::Method),
            (Some(_), _) => (self.user_of(function).1?, Usage::Function),
            _ => match self.member_of(function) {
                Some(member) => (self.user_of(member).1?, Usage::Argument),
                None => (self.call_with(function)?.0, Usage::Argument),
            },
        };
        let at = self.last_character(call);
        Some(Site { at, usage })
    }

    fn takes_something_out(&self, site: CallId) -> bool {
        METHODS_THAT_TAKE.contains(&self.name_of_method(self.callee(site)))
    }

    /// It may hold any function.
    fn is_variable(&self, callee: ExprId) -> bool {
        let declarations = self.symbol_of(callee).map(|it| self.bound.symbol(it).decls);
        matches!(declarations, Some([Decl::Var(_) | Decl::Param(_), ..]))
            && self.function_at(callee).is_none()
    }

    fn supplier_of_result(&self, call: ExprId) -> Option<Supplier> {
        let ExprKind::Call(site) = self.kind(call) else {
            return None;
        };
        let name = self.declared_name_of(self.callee(site))?;
        Some(match self.is_variable(self.callee(site)) {
            _ if self.takes_something_out(site) => Supplier::State,
            true => Supplier::Closure(name),
            false => Supplier::Function(name),
        })
    }

    /// Of the function that the call runs, and where that stands.
    fn name_called_by(&self, call: ExprId, site: CallId) -> Option<(ExprId, Atom)> {
        let callee = self.callee(site);
        let named = match (self.kind(callee), self.named_member(callee)) {
            (ExprKind::Super, _) => self.base_around(call)?,
            (_, Some((function, b"apply" | b"call"))) => {
                let function = self.hir.skip_type_assertions(function);
                return Some((function, self.declared_name_of(function)?));
            }
            _ => callee,
        };
        Some((callee, self.declared_name_of(named)?))
    }

    fn base_around(&self, call: ExprId) -> Option<ExprId> {
        let constructor = self.function_around(Node::Expr(call))?;
        let FnOwner::Member(member) = self.bound.fns[constructor.idx()].owner else {
            return None;
        };
        match self.bound.member_owner[member.idx()] {
            MemberOwner::Class(class) => self.hir[class].extends.some(),
            _ => None,
        }
    }

    fn is_data(&self, operand: ExprId) -> bool {
        operand.is_some() && self.function_at(operand).is_none()
    }

    /// The same operands lead to the same values.
    fn operands_that_decide(&self, expression: ExprId) -> Option<SmallVec<[(u16, ExprId); 4]>> {
        let hir = self.hir;
        let parts = |parts: &mut dyn Iterator<Item = ExprId>| {
            let parts = parts.take(MAX_OPERANDS_LOOKED_AT).map(|it| (RESULT, it));
            Some(parts.collect::<SmallVec<_>>()).filter(|it| !it.is_empty())
        };
        match self.kind(expression) {
            ExprKind::New(site) if hir[site].args.len() == 0 => None,
            ExprKind::Call(site) | ExprKind::New(site) => {
                let callee = self.callee(site);
                let object = (self.member(callee).map(|it| it.0))
                    .or_else(|| self.is_variable(callee).then_some(callee))
                    .map(|it| (THIS, it));
                let arguments = hir.ids(hir[site].args).take(MAX_OPERANDS_LOOKED_AT);
                let mut follows_spread = false;
                let arguments = arguments.enumerate().map(|(index, it)| {
                    follows_spread |= matches!(self.kind(it), ExprKind::Spread(_));
                    match follows_spread {
                        true => (PARAMETERS, it),
                        false => (bit_of_parameter(index), it),
                    }
                });
                Some(object.into_iter().chain(arguments).collect())
            }
            ExprKind::Assign { value, .. } => parts(&mut once(value)),
            ExprKind::Array(elements) => parts(&mut hir.ids(elements)),
            ExprKind::Object(properties) => {
                let properties = properties.iter().map(|it| hir[it]);
                let values = properties.filter(|it| {
                    matches!(
                        it.kind,
                        PropKind::Init | PropKind::Shorthand | PropKind::Spread
                    )
                });
                parts(&mut values.map(|it| it.value))
            }
            ExprKind::Binary {
                op: BinOp::And | BinOp::Nullish | BinOp::Or,
                left,
                right,
            } => parts(&mut [left, right].into_iter()),
            ExprKind::Cond { branches, .. } => {
                let branches = hir.branches(branches);
                parts(&mut [branches.yes, branches.no].into_iter())
            }
            _ => None,
        }
    }
}

impl Tracer<'_, '_, '_> {
    fn source_with_operands(&self, value: &Value) -> Option<ExprId> {
        match value.source {
            Source::Made(it) => self.tree.operands_that_decide(it).map(|_| it),
            _ => None,
        }
    }

    /// The source, if it may be evaluated again and lead to the same values.
    fn source_asked_for(&self, value: &Value) -> Option<ExprId> {
        (self.source_with_operands(value))
            .filter(|&it| self.outline.scope_of(self.tree.hir[it].pos).is_some())
    }

    /// For the code at `at`, which may be in a function that has captured the value.
    fn inputs_of(&self, value: &Value, at: u32) -> Inputs {
        let (outline, mut inputs) = (self.outline, value.inputs.around(at, self.outline));
        let is_around = |&it: &Scope| outline.is_in_scope(at, it);
        let function = outline.function_of(at);
        if let Source::Made(source) = value.source {
            let maker = outline.function_of(self.tree.hir[source].pos);
            if maker != function || self.source_asked_for(value).is_none() {
                inputs.add(Inputs::made_in(maker.filter(is_around)));
            }
        }
        if inputs.bits & STATE != 0 {
            inputs.add(Inputs::made_in(function));
        }
        inputs
    }

    pub(super) fn trail_of(&self, value: &Value, at: u32) -> (Trail, bool) {
        let passes = match value.depends_on_this {
            true => Passes::BehindFunction,
            false => Passes::BehindName,
        };
        let inputs = self.inputs_of(value, at);
        let is_asked_for = self.links.is_in_program && self.source_asked_for(value).is_some();
        (Trail { inputs, passes }, is_asked_for)
    }

    fn is_made_beside(&mut self, holder: ExprId) -> bool {
        let (hir, outline) = (self.tree.hir, self.outline);
        let value = self.trace(holder, 0);
        value.is_new_list()
            || value.is_outermost
                && matches!(
                    value.source,
                    Source::Made(it) if !matches!(hir[it].kind, ExprKind::Call(_))
                        && outline.function_of(hir[it].pos) == outline.function_of(hir[holder].pos)
                )
    }

    fn outlasts_call(&mut self, target: ExprId, function: Scope) -> bool {
        let tree = self.tree;
        let declarations = (tree.symbol_of(target)).map(|it| tree.bound.symbol(it).decls);
        match declarations {
            Some(&[Decl::Var(name) | Decl::Param(name), ..]) => {
                !self.outline.is_in_scope(tree.hir[name].pos, function)
            }
            _ => (tree.member(target)).is_none_or(|it| !self.is_made_beside(it.0)),
        }
    }

    pub(super) fn find_names_of_functions_that_store(&mut self) -> Vec<Atom> {
        let (tree, mut seen) = (self.tree, FxHashSet::default());
        let mut names = Vec::new();
        for expression in tree.expressions() {
            let target = match tree.kind(expression) {
                ExprKind::Call(site) if tree.takes_something_out(site) => tree.callee(site),
                ExprKind::Dot { .. } | ExprKind::Ident(_)
                    if tree.bound.is_stored_to(tree.hir, expression) =>
                {
                    expression
                }
                _ => continue,
            };
            if let Some(function) = self.outline.function_of(tree.hir[target].pos)
                && !seen.contains(&function)
                && self.outlasts_call(target, function)
            {
                seen.insert(function);
                names.extend(self.outline.name_of_scope(function));
            }
        }
        names
    }

    /// With the name of the function.
    pub(super) fn find_suppliers_of_results(&mut self) -> Vec<(Atom, Supplier)> {
        let (tree, mut suppliers) = (self.tree, Vec::new());
        for (scope, function) in self.outline.scopes_of_functions(tree) {
            let Some(name) = self.outline.name_of_scope(Scope(scope)) else {
                continue;
            };
            let mut pending: SmallVec<[_; 4]> =
                (tree.results_of(function).take(MAX_CALLERS_FOLLOWED)).collect();
            for next in 0..MAX_RESULTS_FOLLOWED {
                let Some(&result) = pending.get(next) else {
                    break;
                };
                let value = self.trace(result, 0);
                if !self.links.is_in_program {
                    let source = self.source_asked_for(&value);
                    let supplier = source.and_then(|it| tree.supplier_of_result(it));
                    suppliers.extend(supplier.map(|it| (name, it)));
                    continue;
                }
                suppliers.extend(value.slots_on_way().map(|it| (name, Supplier::Slot(it))));
                if value.inputs.maker.is_some() || value.inputs.bits & STATE != 0 {
                    suppliers.push((name, Supplier::State));
                }
                if let Some(source) = self.source_asked_for(&value) {
                    suppliers.extend(tree.supplier_of_result(source).map(|it| (name, it)));
                    let operands = tree.operands_that_decide(source).into_iter().flatten();
                    pending.extend(operands.map(|it| it.1).filter(|&it| tree.is_data(it)));
                }
            }
        }
        suppliers
    }

    fn is_made_just_before(&mut self, holder: ExprId) -> bool {
        let (hir, value) = (self.tree.hir, self.trace(holder, 0));
        let scope_of = |it: ExprId| self.outline.scope_of(hir[it].pos);
        value.is_outermost
            && matches!(value.source, Source::Made(it) if scope_of(it) == scope_of(holder))
    }

    fn slot_of(&self, holder: &Value) -> Option<Slot> {
        let argument = || match holder.source {
            Source::Argument(it) => self.tree.name_of_function(it).map(Slot::Argument),
            _ => None,
        };
        let variable = || holder.variables.first().copied().map(Slot::Variable);
        (holder.last_field.map(Slot::Field))
            .or_else(variable)
            .or_else(argument)
    }

    /// What gets another value, the code that does it, and whether the value depends on the last one.
    fn change_by(&mut self, expression: ExprId) -> Option<(Slot, ExprId, bool)> {
        let (tree, hir) = (self.tree, self.tree.hir);
        let (mut holder, change) = match tree.kind(expression) {
            ExprKind::Call(site) => {
                let holder = tree.list_changed_by(site)?;
                let keeps_values = tree.values_added_by(expression).is_none()
                    && tree.object_reshaped_by(site).is_none()
                    && !tree.takes_something_out(site);
                ((!keeps_values).then_some(holder)?, expression)
            }
            ExprKind::Dot { .. } | ExprKind::Ident(_) | ExprKind::Index { .. }
                if tree.bound.is_stored_to(hir, expression) =>
            {
                (expression, tree.user_of(expression).1.unwrap_or(expression))
            }
            _ => return None,
        };
        self.outline.scope_of(hir[expression].pos)?;
        while let ExprKind::Index { obj, .. } = tree.kind(holder) {
            holder = hir.skip_type_assertions(obj);
        }
        let slot = match tree.kind(holder) {
            ExprKind::Dot { obj, .. } if self.sets_up_instance(holder, obj) => return None,
            ExprKind::Dot { obj, name, .. } if holder == expression && name == known::length => {
                let length = tree.assignment_to(holder).map(|it| tree.kind(it.1));
                let empties_it = matches!(tree.kind(change), ExprKind::Assign { op: None, .. })
                    && matches!(length, Some(ExprKind::Number(_)));
                let list = (!empties_it).then(|| self.trace(obj, 0))?;
                return Some((self.slot_of(&list)?, change, true));
            }
            ExprKind::Dot { obj, name, .. } if holder == expression => {
                (!self.is_made_just_before(obj)).then_some(Slot::Field(name))?
            }
            ExprKind::Ident(_) if holder == expression => {
                let (file, id) = (self.links.file, tree.symbol_of(holder)?);
                let variables = self.trace(holder, 0).variables;
                Slot::Variable(variables.into_iter().find(|&it| it == Sym { file, id })?)
            }
            _ => {
                let value = self.trace(holder, 0);
                self.slot_of(&value).filter(|_| !value.is_new_list())?
            }
        };
        let moves_on = match tree.kind(change) {
            ExprKind::Assign {
                op: None, value, ..
            } => holder == expression && self.trace(value, 0).slots_on_way().any(|it| it == slot),
            ExprKind::Assign { op: Some(op), .. } => is_arithmetic(op),
            ExprKind::Call(site) => tree.takes_something_out(site),
            _ => true,
        };
        Some((slot, change, moves_on))
    }

    pub(super) fn find_changes(&mut self, supplies: &mut Supplies) -> Vec<(Slot, Change)> {
        let (tree, hir, mut changes) = (self.tree, self.tree.hir, Vec::new());
        for expression in tree.expressions() {
            if let Some((slot, change, moves_on)) = self.change_by(expression) {
                let at = tree.last_character(change);
                let is_assignment = matches!(tree.kind(change), ExprKind::Assign { .. });
                changes.push((slot, Change { at, is_assignment }));
                match moves_on {
                    true => supplies.add(at, RESULT, Supplier::State),
                    false => supplies.wait_for(change),
                }
            }
        }
        // Another file only has the name of the export.
        for declaration in hir.var_decls.iter() {
            if let Some(value) = declaration.init.some().filter(|&it| tree.is_data(it))
                && let Some(id) = (tree.bound.declared_symbol(Decl::Var(declaration.pat))).some()
                && tree.is_exported(id)
            {
                let (file, at) = (self.links.file, tree.last_character(value));
                let is_assignment = false;
                changes.push((
                    Slot::Variable(Sym { file, id }),
                    Change { at, is_assignment },
                ));
                self.add_suppliers_of((at, RESULT), value, supplies);
            }
        }
        changes
    }

    /// Of those that put something into an argument.
    pub(super) fn find_names_of_functions_that_fill(&mut self) -> Vec<Atom> {
        let (tree, mut names) = (self.tree, Vec::new());
        for expression in tree.expressions() {
            if let Some(holder) = tree.holder_touched_by(expression)
                && matches!(tree.kind(holder), ExprKind::Ident(_))
                && let Source::Argument(function) = self.trace(holder, 0).source
            {
                names.extend(tree.name_of_function(function));
            }
        }
        names
    }

    /// It's the value of the field that comes from outside, not the object.
    pub(super) fn add_field_of_own_object(
        &self,
        (object, member, at): (&Value, ExprId, u32),
        supplies: &mut Supplies,
    ) {
        let is_own = match object.source {
            Source::Made(it) => {
                matches!(self.tree.kind(it), ExprKind::New(_) | ExprKind::Object(_))
            }
            source => source == Source::Import || object.depends_on_this,
        };
        if let ExprKind::Dot { name, .. } = self.tree.kind(member)
            && is_own
            && object.is_outermost
        {
            supplies.add(at, READ, Supplier::Slot(Slot::Field(name)));
        }
    }

    pub(super) fn add_way_to(&self, (value, read_at): (&Value, u32), supplies: &mut Supplies) {
        for slot in value.slots_on_way() {
            supplies.add(read_at, READ, Supplier::Slot(slot));
        }
        let Some(source) = self.source_with_operands(value) else {
            return;
        };
        let (start, at) = (self.tree.hir[source].pos, self.tree.last_character(source));
        if self.outline.scope_of(start).is_none() {
            supplies.add(read_at, READ, Supplier::Result { at });
        }
        for it in value.scopes_that_take_it_apart().map(Scope) {
            if self.outline.is_in_scope(start, it) && self.outline.function_of(start) != Some(it) {
                supplies.add(at, RESULT, Supplier::Loop(it));
            }
        }
        supplies.wait_for(source);
    }

    fn add_suppliers_of(&mut self, (at, to): (u32, u16), operand: ExprId, supplies: &mut Supplies) {
        let (tree, outline) = (self.tree, self.outline);
        let value = self.trace(operand, 0);
        let inputs = match tree.kind(operand) {
            ExprKind::Super => Inputs::THIS,
            _ => self.inputs_of(&value, at),
        };
        if inputs != Inputs::default() {
            supplies.add(at, to, Supplier::Caller(inputs));
        }
        if inputs.bits & STATE != 0 || value.is_unknown() && value.variables.is_empty() {
            supplies.add(at, to, Supplier::State);
        }
        if let Some((call, site, _)) = tree.call_with(operand)
            && matches!(tree.kind(call), ExprKind::Call(_))
            && !(value.is_number || value.is_text || value.source == Source::None)
            && let Some(to) = tree.declared_name_of(tree.callee(site))
            && let Some(slot) = self.slot_of(&value)
        {
            supplies.loans.push(Loan { slot, to, at });
        }
        let mut loops = value.loops.clone();
        if let Some(source) = self.source_with_operands(&value) {
            let maker = outline.function_of(tree.hir[source].pos);
            let is_beside = maker == outline.function_of(at);
            if is_beside || outline.scope_of(tree.hir[source].pos).is_none() {
                let end = tree.last_character(source);
                supplies.add(at, to, Supplier::Result { at: end });
                supplies.wait_for(source);
            }
            if is_beside || maker.is_none_or(|it| !outline.is_in_scope(at, it)) {
                loops = value.scopes_that_take_it_apart().collect();
            }
        }
        loops.retain(|it| outline.regions[*it as usize].kind != RegionKind::Function);
        for slot in value.slots_on_way() {
            supplies.add(at, to, Supplier::Slot(slot));
        }
        for it in loops {
            supplies.add(at, to, Supplier::Loop(Scope(it)));
        }
    }

    fn add_supplies_to(&mut self, expression: ExprId, supplies: &mut Supplies) {
        let (tree, at) = (self.tree, self.tree.last_character(expression));
        if let Some(supplier) = tree.supplier_of_result(expression)
            && !tree.is_dropped(expression)
        {
            supplies.add(at, RESULT, supplier);
        }
        for (to, operand) in tree.operands_that_decide(expression).unwrap_or_default() {
            let operand = match tree.kind(operand) {
                ExprKind::Spread(it) => it,
                _ => operand,
            };
            if tree.is_data(operand) {
                self.add_suppliers_of((at, to), operand, supplies);
            }
        }
    }

    pub(super) fn find_supplies(&mut self, mut supplies: Supplies) -> (Vec<Supply>, Vec<Loan>) {
        let tree = self.tree;
        for call in tree.expressions() {
            if matches!(tree.kind(call), ExprKind::Call(_) | ExprKind::New(_))
                && self.outline.scope_of(tree.hir[call].pos).is_some()
            {
                supplies.wait_for(call);
            }
        }
        while let Some(source) = supplies.pending.pop() {
            self.add_supplies_to(source, &mut supplies);
        }
        sort_by_offset(&mut supplies.found, |it| it.at);
        (supplies.found, supplies.loans)
    }
}

impl Outline {
    pub(super) fn add_names_called(&mut self, tree: &Tree<'_, '_>, links: &Links<'_>) {
        let (hir, mut imports) = (tree.hir, FxHashSet::default());
        let functions = self.scopes_of_functions(tree);
        let named = functions.filter_map(|it| Some((it.0, tree.name_of_function_or_class(it.1)?)));
        let mut names_of_scopes: Vec<_> = named.collect();
        sort_by_offset(&mut names_of_scopes, |it| it.0);
        self.names_of_scopes = names_of_scopes;
        for expression in tree.expressions() {
            match tree.kind(expression) {
                ExprKind::Call(site) | ExprKind::New(site) => {
                    let is_in_scope = self.scope_of(hir[expression].pos).is_some();
                    let called = tree.name_called_by(expression, site);
                    let arguments = hir.ids(hir[site].args).filter_map(|it| {
                        Some((hir.skip_type_assertions(it), tree.declared_name_of(it)?))
                    });
                    let named = (called.filter(|_| is_in_scope).into_iter()).chain(arguments);
                    (self.names_called)
                        .extend(named.filter_map(|it| Some((tree.site_of(it.0)?, it.1))));
                    if is_in_scope && self.is_in_program && tree.may_run_other_code(expression) {
                        let name = called.filter(|it| !tree.is_variable(it.0)).map(|it| it.1);
                        self.calls_of_other_code.push((hir[expression].pos, name));
                    }
                }
                ExprKind::Dot { obj, name, .. }
                    if self.is_in_program && self.scope_of(hir[expression].pos).is_some() =>
                {
                    let at = last_token(hir, obj);
                    let usage = match tree.kind(obj) {
                        ExprKind::This => Usage::Function,
                        _ => Usage::Accessor,
                    };
                    self.names_read.push((Site { at, usage }, name));
                }
                ExprKind::TaggedTemplate(site) => {
                    let (at, usage) = (tree.last_character(expression), Usage::Argument);
                    let name = tree.declared_name_of(tree.callee(site));
                    (self.names_called).extend(name.map(|it| (Site { at, usage }, it)));
                }
                ExprKind::Ident(_) if self.is_in_program => {
                    let is_import = |&it: &_| tree.bound.binding_kind(it) == BindingKind::Import;
                    let import = tree.symbol_of(expression).filter(is_import);
                    if let Some(import) = import.filter(|&it| imports.insert(it)) {
                        let export = (links.export_behind_import)(import);
                        (self.names_of_imports)
                            .extend(tree.declared_name_of(expression).zip(export));
                    }
                }
                ExprKind::Fn(function) if self.is_in_program => {
                    let scope = self.scope_of(hir[function].anchor);
                    let site = (tree.call_with(expression)).and_then(|_| tree.site_of(expression));
                    (self.sites_of_callbacks).extend(scope.map(|it| it.0).zip(site));
                }
                _ => {}
            }
        }
        if self.is_in_program {
            self.names_of_accessors = tree.names_of_accessors().collect();
            self.add_names_of_exports(tree, links.file);
            self.add_other_names(tree);
        }
        sort_by_offset(&mut self.names_called, |it| it.0.at);
        sort_by_offset(&mut self.sites_of_callbacks, |it| it.0);
    }

    pub(super) fn name_of_scope(&self, function: Scope) -> Option<Atom> {
        let names = &self.names_of_scopes;
        let found = names.binary_search_by_key(&function.0, |it| it.0);
        Some(names[found.ok()?].1)
    }

    pub(super) fn site_of_callback(&self, function: Scope) -> Option<Site> {
        let sites = &self.sites_of_callbacks;
        let found = sites.binary_search_by_key(&function.0, |it| it.0);
        Some(sites[found.ok()?].1)
    }

    fn add_names_of_exports(&mut self, tree: &Tree<'_, '_>, file: FileId) {
        let hir = tree.hir;
        let functions = (0..hir.fns.len() as u32)
            .map(FnId)
            .filter_map(|it| Some((tree.variable_for(it)?, tree.name_of_function_or_class(it)?)));
        let classes = (0..hir.classes.len() as u32).map(ClassId);
        let classes = classes.filter_map(|it| Some((it, tree.name_of_class_or_variable(it)?)));
        let declared = classes.clone().filter_map(|(class, name)| {
            Some((tree.bound.declared_symbol(Decl::Class(class)).some()?, name))
        });
        let exports = functions
            .chain(declared)
            .filter(|it| tree.is_exported(it.0));
        self.names_of_exports = exports.map(|(id, name)| (Sym { file, id }, name)).collect();
        for (class, name) in classes {
            let mut members = hir[class].members.iter();
            if !members.any(|it| hir[it].kind == MemberKind::Constructor)
                && let Some(base) = hir[class].extends.some()
            {
                (self.other_names).extend(tree.declared_name_of(base).map(|it| (name, it)));
            }
        }
    }

    fn add_other_names(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        for property in hir.props.iter().filter(|it| it.kind == PropKind::Init) {
            if let PropKey::Name(key) = property.key
                && let ExprKind::Ident(name) = tree.kind(property.value)
                && key != name
                && tree.function_at(property.value).is_some()
            {
                self.other_names.push((key, name));
            }
        }
        for pattern in hir.pats.iter() {
            let PatKind::Object(properties) = pattern.kind else {
                continue;
            };
            for property in properties.iter().map(|it| &hir[it]) {
                if let PropKey::Name(name) = property.key {
                    let (at, usage) = (property.pos, Usage::Accessor);
                    self.names_read.push((Site { at, usage }, name));
                }
            }
        }
    }

    /// As the files that declare the functions call them.
    pub(super) fn use_declared_names(
        outlines: &mut [Option<Outline>],
        names_of_scopes: &FxHashSet<Atom>,
    ) {
        let exports = (outlines.iter_mut().flatten()).map(|it| take(&mut it.names_of_exports));
        let exports: FxHashMap<_, _> = exports.flatten().collect();
        let (mut imports, mut other_names) = (Vec::new(), FxHashMap::default());
        for outline in outlines.iter_mut().flatten() {
            let names = take(&mut outline.names_of_imports).into_iter();
            let names = names.filter_map(|(name, it)| Some((name, *exports.get(&it)?)));
            let renamed: FxHashMap<_, _> = names.filter(|it| it.0 != it.1).collect();
            for (name, other) in take(&mut outline.other_names) {
                if !names_of_scopes.contains(&name) {
                    let other = renamed.get(&other).copied().unwrap_or(other);
                    other_names.entry(name).or_insert(other);
                }
            }
            imports.push(renamed);
        }
        for (outline, renamed) in outlines.iter_mut().flatten().zip(imports) {
            if renamed.is_empty() && other_names.is_empty() {
                continue;
            }
            let rename = |name: &mut Atom| {
                let declared = renamed.get(name).copied().unwrap_or(*name);
                let others = successors(Some(declared), |it| other_names.get(it).copied());
                *name = (others.take(MAX_CALLERS_FOLLOWED).last()).unwrap_or(declared);
            };
            let suppliers = (outline.supplies.iter_mut().map(|it| &mut it.from))
                .chain(outline.suppliers_of_results.iter_mut().map(|it| &mut it.1));
            let suppliers = suppliers.filter_map(|it| match it {
                Supplier::Function(name) | Supplier::Closure(name) => Some(name),
                _ => None,
            });
            suppliers
                .chain(outline.names_called.iter_mut().map(|it| &mut it.1))
                .chain(outline.loans.iter_mut().map(|it| &mut it.to))
                .chain(
                    outline
                        .calls_of_other_code
                        .iter_mut()
                        .flat_map(|it| &mut it.1),
                )
                .for_each(rename);
        }
    }

    pub(super) fn look_up_names(&mut self, meanings: &Meanings, own_names: &FxHashSet<Atom>) {
        for (at, name) in take(&mut self.calls_of_other_code) {
            if !name.is_some_and(|it| own_names.contains(&it)) {
                self.mark_around(at, |it| &mut it.calls_unseen_code);
            }
        }
        (self.names_called).retain(|it| meanings.functions.contains(&it.1));
        let (reads, len) = (take(&mut self.names_read), self.names_called.len());
        let reads = reads.into_iter();
        (self.names_called).extend(reads.filter(|it| meanings.accessors.contains(&it.1)));
        if self.names_called.len() > len {
            sort_by_offset(&mut self.names_called, |it| it.0.at);
        }
        let len = self.supplies.len();
        for Loan { slot, to, at } in take(&mut self.loans) {
            if meanings.changed.contains(&Slot::Argument(to)) {
                let from = match meanings.functions_of_packages_that_fill.contains(&to) {
                    true => Supplier::State,
                    false => Supplier::Slot(Slot::Argument(to)),
                };
                let (to, is_assignment) = (RESULT, false);
                self.supplies.push(Supply { at, to, from });
                self.changes.push((slot, Change { at, is_assignment }));
            }
        }
        if self.supplies.len() > len {
            sort_by_offset(&mut self.supplies, |it| it.at);
        }
        for supply in take(&mut self.supplies) {
            let mut add = |from| self.supplies.push(Supply { from, ..supply });
            match supply.from {
                from @ (Supplier::Function(_) | Supplier::Closure(_) | Supplier::Slot(_)) => {
                    match meanings.slots_behind(from) {
                        Some(slots) => slots.into_iter().map(Supplier::Slot).for_each(add),
                        None => add(Supplier::State),
                    }
                }
                from => add(from),
            }
        }
        self.supplies.shrink_to_fit();
    }

    pub(in crate::report) fn changes(&self) -> &[(Slot, Change)] {
        &self.changes
    }

    /// Code that it doesn't name may run while the loop does.
    pub(in crate::report) fn lets_other_code_run(&self, scope: Scope) -> bool {
        let region = &self.regions[scope.0 as usize];
        region.awaits || region.calls_unseen_code
    }

    fn inputs_supplied(&self, at: u32, wanted: u16, variations: &mut Variations) -> Inputs {
        let (mut inputs, mut pending) = (Inputs::default(), SmallVec::<[_; 4]>::new());
        pending.push((at, wanted));
        for next in 0..MAX_RESULTS_FOLLOWED {
            let Some(&(at, wanted)) = pending.get(next) else {
                break;
            };
            let is_last = next + 1 == MAX_RESULTS_FOLLOWED;
            let first = self.supplies.partition_point(|it| it.at < at);
            let supplies = self.supplies[first..].iter().take_while(|it| it.at == at);
            for supply in supplies.filter(|it| it.to & wanted != 0) {
                match supply.from {
                    Supplier::Loop(it) => variations.loops.push(it),
                    Supplier::Caller(it) => inputs.add(it),
                    Supplier::Slot(it) if variations.slots.contains(&it) => {}
                    Supplier::Slot(it) => variations.slots.push(it),
                    Supplier::Result { at } if pending.contains(&(at, OPERANDS)) => {}
                    Supplier::Result { at } if !is_last => pending.push((at, OPERANDS)),
                    _ => {
                        let scopes = self.scopes_around(at);
                        let scopes = scopes.take_while(|it| it.1 != RegionKind::Function);
                        variations.loops.extend(scopes.map(|it| Scope(it.0)));
                        inputs.add(Inputs::made_in(self.function_of(at)));
                    }
                }
            }
        }
        inputs
    }

    /// From a call, a choice or an assignment that ends at `at`.
    pub(in crate::report) fn trail_from(&self, at: u32, variations: &mut Variations) -> Trail {
        let inputs = self.inputs_supplied(at, OPERANDS, variations);
        let passes = Passes::All;
        Trail { inputs, passes }
    }

    /// With the places where they start.
    pub(in crate::report) fn trails_from_read(
        &self,
        reading: &Reading,
        variations: &mut Variations,
    ) -> impl Iterator<Item = (u32, Trail)> + use<> {
        let mut own = reading.trail;
        (own.inputs).add(self.inputs_supplied(reading.reported_at, READ, variations));
        let source = reading.is_asked_for.then(|| {
            let at = (reading.source.end.saturating_sub(1)).max(reading.source.start);
            let mut trail = self.trail_from(at, variations);
            trail.inputs.add(own.inputs.around(at, self));
            (at, trail)
        });
        let function = self.function_of(reading.reported_at);
        if source.is_some_and(|it| self.function_of(it.0) == function) {
            own = own.without_passes();
        }
        (source.into_iter()).chain(once((reading.reported_at, own)))
    }

    /// `site` is in this file.
    pub(in crate::report) fn trail_behind(
        &self,
        site: Site,
        (trail, exited): (Trail, Exited),
        variations: &mut Variations,
    ) -> Trail {
        let (mut wanted, mut kept) = (trail.inputs.bits & THIS, Inputs::default());
        let (function, maker) = (trail.inputs.function, trail.inputs.maker);
        let is_around = |it| exited.is_in_file && self.is_in_scope(site.at, it);
        // Each closure has its own, like an object.
        match function {
            None => {}
            Some(it) if it == exited.function => wanted |= trail.inputs.bits & PARAMETERS,
            Some(it) if is_around(it) => {
                (kept.function, kept.bits) = (function, trail.inputs.bits & PARAMETERS);
            }
            Some(_) => wanted |= THIS,
        }
        match maker {
            None => {}
            Some(it) if is_around(it) => kept.maker = maker,
            Some(_) => wanted |= THIS,
        }
        let gets_arguments = wanted & PARAMETERS != 0;
        match site.usage {
            Usage::Method => {}
            Usage::Function | Usage::Accessor => kept.add(Inputs::of(wanted & THIS)),
            Usage::Argument => {
                kept.add(Inputs::of(wanted & THIS));
                wanted = if wanted == 0 { 0 } else { PARAMETERS | THIS };
            }
        }
        kept.add(self.inputs_supplied(site.at, wanted, variations));
        let passes = match trail.passes {
            _ if maker == Some(exited.function) => Passes::None,
            _ if gets_arguments && site.usage == Usage::Accessor => Passes::None,
            Passes::BehindName if exited.is_found_by_name => Passes::All,
            Passes::BehindName if gets_arguments && site.usage == Usage::Argument => Passes::All,
            Passes::BehindFunction => Passes::All,
            passes => passes,
        };
        let inputs = kept;
        Trail { inputs, passes }
    }
}
