use core::cell::{OnceCell, RefCell};
use core::mem::take;

use bun_sema::atom::Atom;
use bun_sema::bind::{Decl, FnOwner, FunctionFlags};
use bun_sema::hir::{
    CallId, ExprId, ExprKind, Flags, FnId, FnKind, MemberKind, ParamId, PatKind, PropKey, PropKind,
    UnOp,
};
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::{SmallVec, smallvec};

use super::readings::MAX_CALLERS_FOLLOWED;
use super::tree::{Node, Tree};
use super::values::{
    MAX_USES_LOOKED_AT, METHODS_THAT_ADD, METHODS_THAT_KEEP_ELEMENTS, METHODS_THAT_ONLY_READ,
    METHODS_THAT_REARRANGE, Source, Tracer, Value, is_arithmetic,
};
use super::{Outline, RegionKind, Scope};
use crate::report::blocks::sort_by_offset;

const MAX_WAYS_FOLLOWED: usize = 16;
const MAX_RUNNERS: usize = 32;

/// Code that puts something into a list, a map or an object, or takes something out.
#[derive(Copy, Clone)]
struct Touch {
    /// The call, or the target of the store.
    by: ExprId,
    /// The same, or a call that passes the holder on.
    at: u32,
    is_in_element: bool,
}

/// The loops and the functions that run some code.
#[derive(Default)]
pub(super) struct Runners {
    pub scopes: SmallVec<[u32; 2]>,
    /// It may run at any time.
    pub are_incomplete: bool,
}

impl Runners {
    fn add(&mut self, scope: u32) -> bool {
        let is_new = !self.scopes.contains(&scope);
        if is_new && self.scopes.len() == MAX_RUNNERS {
            self.are_incomplete = true;
        } else if is_new {
            self.scopes.push(scope);
        }
        is_new
    }
}

#[derive(Default)]
struct Functions {
    by_scope: FxHashMap<u32, FnId>,
    methods_by_only_call: FxHashMap<ExprId, FnId>,
}

/// By the names of the fields that get another value while the program runs.
#[derive(Default)]
pub(super) struct TouchesOfFields {
    /// With the places, in their order.
    stored: FxHashMap<Atom, (Runners, SmallVec<[u32; 2]>)>,
    getters: FxHashSet<Atom>,
}

#[derive(Default)]
pub(super) struct Touches {
    pub of_holders: FxHashMap<ExprId, Runners>,
    pub of_fields: TouchesOfFields,
    functions: OnceCell<Functions>,
    runners_of_functions: RefCell<FxHashMap<u32, Runners>>,
    parameters_left_alone: FxHashMap<ParamId, bool>,
}

impl Tree<'_, '_> {
    /// `target = value`
    pub(super) fn assignment_to(&self, target: ExprId) -> Option<(ExprId, ExprId)> {
        let (outer, user) = self.user_of(target);
        match self.kind(user?) {
            ExprKind::Assign { target, value, .. } if target == outer => Some((user?, value)),
            _ => None,
        }
    }

    pub(super) fn list_changed_by(&self, site: CallId) -> Option<ExprId> {
        self.object_reshaped_by(site).or_else(|| {
            let (list, name) = self.named_member(self.callee(site))?;
            (METHODS_THAT_ADD.contains(&name) || METHODS_THAT_REARRANGE.contains(&name))
                .then_some(list)
        })
    }

    pub(super) fn holder_touched_by(&self, expression: ExprId) -> Option<ExprId> {
        match self.kind(expression) {
            ExprKind::Index { obj, .. } => self.assignment_to(expression).map(|_| obj),
            ExprKind::Call(site) => self.list_changed_by(site),
            _ => None,
        }
    }

    /// Nothing if it does something else.
    pub(super) fn values_added_by(&self, expression: ExprId) -> Option<SmallVec<[ExprId; 1]>> {
        let ExprKind::Call(site) = self.kind(expression) else {
            return Some(smallvec![self.assignment_to(expression)?.1]);
        };
        let name = self.named_member(self.callee(site))?.1;
        let values = (self.hir.ids(self.hir[site].args)).skip(usize::from(name == b"set"));
        (METHODS_THAT_ADD.contains(&name) && self.object_reshaped_by(site).is_none())
            .then(|| values.collect())
    }

    /// The `object.name` that it stores to, or whose list it changes.
    fn field_changed_by(&self, expression: ExprId) -> Option<ExprId> {
        let hir = self.hir;
        let mut target = hir.skip_type_assertions(match self.kind(expression) {
            ExprKind::Dot { .. } | ExprKind::Index { .. }
                if self.bound.is_stored_to(hir, expression) =>
            {
                expression
            }
            ExprKind::Unary {
                op: UnOp::Delete,
                operand,
            } => operand,
            ExprKind::Call(site) => self.list_changed_by(site)?,
            _ => return None,
        });
        while let ExprKind::Index { obj, .. } = self.kind(target) {
            target = hir.skip_type_assertions(obj);
        }
        matches!(self.kind(target), ExprKind::Dot { .. }).then_some(target)
    }

    pub(super) fn names_of_accessors(&self) -> impl Iterator<Item = Atom> {
        let setters = (self.hir.fns.iter()).filter(|it| it.kind == FnKind::Setter);
        (self.names_of_getters()).chain(setters.map(|it| it.name).filter(|it| it.is_some()))
    }

    fn names_of_getters(&self) -> impl Iterator<Item = Atom> {
        let members = (self.hir.members.iter()).filter(|it| it.kind == MemberKind::Getter);
        let properties = (self.hir.props.iter()).filter(|it| it.kind == PropKind::Getter);
        let keys = members.map(|it| it.key).chain(properties.map(|it| it.key));
        keys.filter_map(|key| match key {
            PropKey::Name(name) | PropKey::Private(name) => Some(name),
            _ => None,
        })
    }

    /// With the place of each call.
    pub(super) fn arguments_passed_for(
        &self,
        parameter: ParamId,
    ) -> impl Iterator<Item = (u32, ExprId)> {
        let function = self.bound.param_fn[parameter.idx()];
        let index = self.hir[function].params.position_of(parameter.idx());
        let sites = self.calls_of_function(function).take(MAX_CALLERS_FOLLOWED);
        sites
            .filter_map(move |it| Some((self.hir[self.callee(it)].pos, self.argument(it, index?)?)))
    }

    fn is_spread(&self, list: ExprId) -> bool {
        (self.user_of(list).1).is_some_and(|it| matches!(self.kind(it), ExprKind::Spread(_)))
    }

    fn is_awaited(&self, callee: ExprId) -> bool {
        let user = self.user_of(callee).1.and_then(|call| self.user_of(call).1);
        user.is_some_and(|it| matches!(self.kind(it), ExprKind::Await(_)))
    }
}

impl Tracer<'_, '_, '_> {
    fn functions(&self) -> &Functions {
        self.touches.functions.get_or_init(|| {
            let (tree, mut functions) = (self.tree, Functions::default());
            for (scope, function) in self.outline.scopes_of_functions(tree) {
                functions.by_scope.insert(scope, function);
                if tree.hir[function].kind == FnKind::Method
                    && let Some(call) = self.outline.regions[scope as usize].only_call
                {
                    functions.methods_by_only_call.insert(call.callee, function);
                }
            }
            functions
        })
    }

    /// If there are no others.
    fn callees_that_name(&self, scope: u32, function: FnId) -> Option<SmallVec<[ExprId; 2]>> {
        match self.outline.regions[scope as usize].only_call {
            Some(call) => (call.is_direct && call.start == call.at).then(|| smallvec![call.callee]),
            None => self.tree.all_calls_of(function, MAX_CALLERS_FOLLOWED),
        }
    }

    fn is_awaited_in_place(&self, scope: u32) -> bool {
        let function = self.functions().by_scope.get(&scope);
        match function.map(|it| self.tree.bound.fns[it.idx()].owner) {
            Some(FnOwner::Expr(it)) => self.tree.is_awaited(it),
            _ => true,
        }
    }

    /// Those that don't run `other` too.
    pub(super) fn add_runners_of(&self, code: u32, other: Option<u32>, runners: &mut Runners) {
        let (tree, regions) = (self.tree, &self.outline.regions);
        let mut pending: SmallVec<[_; 2]> = smallvec![(code, false)];
        let (mut entered, mut waits) = (SmallVec::<[_; 4]>::new(), false);
        for _ in 0..MAX_WAYS_FOLLOWED {
            let Some((at, mut waits_in_loop)) = pending.pop() else {
                return;
            };
            for (index, kind) in self.outline.scopes_around(at) {
                if other.is_some_and(|it| self.outline.is_in_scope(it, Scope(index))) {
                    break;
                }
                let region = &regions[index as usize];
                match kind {
                    RegionKind::FunctionRunInPlace => {
                        waits |= region.runs_later;
                        runners.are_incomplete |= waits_in_loop && !self.is_awaited_in_place(index);
                        continue;
                    }
                    RegionKind::Function => {}
                    _ => {
                        runners.add(index);
                        runners.are_incomplete |= waits;
                        waits_in_loop |= region.awaits;
                        continue;
                    }
                }
                if entered.contains(&index) {
                    runners.are_incomplete |= waits || region.awaits;
                    break;
                }
                entered.push(index);
                if !(runners.add(index) || waits_in_loop) {
                    break;
                }
                let function = self.functions().by_scope.get(&index).copied();
                let is_generator = |it: FnId| tree.hir[it].flags.contains(Flags::GENERATOR);
                let callees = (function.filter(|&it| !is_generator(it)))
                    .and_then(|it| self.callees_that_name(index, it));
                let is_done_on_return = |&it: &ExprId| !waits_in_loop || tree.is_awaited(it);
                let callees = callees.filter(|it| it.iter().all(is_done_on_return));
                runners.are_incomplete |= callees.is_none();
                let callees = callees.unwrap_or_else(|| {
                    let sites = function
                        .into_iter()
                        .flat_map(|it| tree.calls_of_function(it));
                    (sites.take(MAX_CALLERS_FOLLOWED).map(|it| tree.callee(it))).collect()
                });
                pending.extend(
                    callees
                        .into_iter()
                        .map(|it| (tree.hir[it].pos, waits_in_loop)),
                );
                break;
            }
        }
        runners.are_incomplete |= !pending.is_empty();
    }

    pub(super) fn may_change_between_calls(&self, value: &Value, function: u32) -> bool {
        let regions = &self.outline.regions;
        value.scopes_that_may_renew_it().any(|scope| {
            let mut known = self.touches.runners_of_functions.borrow_mut();
            let callers = known.entry(function).or_insert_with(|| {
                let mut runners = Runners::default();
                self.add_runners_of(regions[function as usize].range.start, None, &mut runners);
                runners
            });
            let region = &regions[scope as usize];
            callers.scopes.contains(&scope)
                || callers.are_incomplete && (region.awaits || region.kind == RegionKind::Function)
        })
    }

    fn only_adds_primitives(&mut self, touch: Touch) -> bool {
        let tree = self.tree;
        let assignment = tree.assignment_to(touch.by).map(|it| tree.kind(it.0));
        matches!(assignment, Some(ExprKind::Assign { op: Some(op), .. }) if is_arithmetic(op))
            || tree.values_added_by(touch.by).is_some_and(|values| {
                values.into_iter().all(|it| {
                    let value = self.trace(it, 0);
                    value.is_number || value.is_text || value.source == Source::None
                })
            })
    }

    fn follow_touch(
        &mut self,
        (holder, by): (ExprId, ExprId),
        holders: &mut Vec<(ExprId, Touch)>,
        fields: &mut Vec<(Atom, u32)>,
    ) {
        let tree = self.tree;
        let touch = Touch {
            by,
            at: tree.hir[by].pos,
            is_in_element: false,
        };
        let mut pending: SmallVec<[_; 2]> = smallvec![(holder, touch)];
        for way in 0..MAX_WAYS_FOLLOWED {
            let Some((written, mut touch)) = pending.pop() else {
                break;
            };
            let value = self.trace(written, 0);
            touch.is_in_element |= value.is_item;
            if value.is_new_list() || touch.is_in_element && self.only_adds_primitives(touch) {
                continue;
            }
            if way > 0 || tree.field_changed_by(by).is_none() {
                fields.extend(value.last_field.map(|it| (it, touch.at)));
            }
            match (value.source, value.parameter) {
                _ if value.is_in_field => {}
                (Source::Made(holder), _) => {
                    touch.is_in_element |= !value.is_outermost;
                    holders.push((holder, touch));
                    let results = match tree.kind(holder) {
                        ExprKind::Call(site) => tree.function_at(tree.callee(site)),
                        _ => None,
                    };
                    let results = results.into_iter().flat_map(|it| tree.results_of(it));
                    let choices = tree.addends_or_choices(holder).into_iter().flatten();
                    let others = results.chain(choices).take(MAX_CALLERS_FOLLOWED);
                    pending.extend(others.map(|it| (it, touch)));
                }
                (Source::Argument(_), Some(parameter)) => {
                    touch.is_in_element |= !value.is_outermost;
                    let arguments = tree.arguments_passed_for(parameter);
                    pending.extend(arguments.map(|(at, it)| (it, Touch { at, ..touch })));
                }
                _ => {}
            }
        }
    }

    pub(super) fn sets_up_instance(&self, field: ExprId, object: ExprId) -> bool {
        let tree = self.tree;
        matches!(tree.kind(object), ExprKind::This)
            && !self.outline.is_directly_in_loop(tree.hir[field].pos)
            && (tree.function_around(Node::Expr(field)))
                .is_some_and(|it| tree.hir[it].kind == FnKind::Constructor)
    }

    /// Where a value comes from doesn't depend on these, and everything else does.
    pub(super) fn find_touches(&mut self) {
        let tree = self.tree;
        let (mut holders, mut fields) = (Vec::new(), Vec::new());
        self.looks_for_sources = true;
        for by in tree.expressions() {
            if let Some(holder) = tree.holder_touched_by(by) {
                self.follow_touch((holder, by), &mut holders, &mut fields);
            }
            if let Some(field) = tree.field_changed_by(by)
                && let ExprKind::Dot { obj, name, .. } = tree.kind(field)
                && !self.sets_up_instance(field, obj)
            {
                fields.push((name, tree.hir[field].pos));
            }
        }
        self.forget_values();

        let mut of_holders: FxHashMap<_, Runners> = FxHashMap::default();
        for &(holder, touch) in &holders {
            let runners = of_holders.entry(holder).or_default();
            self.add_runners_of(touch.at, Some(tree.hir[holder].pos), runners);
        }
        let mut of_fields = TouchesOfFields {
            stored: FxHashMap::default(),
            getters: tree.names_of_getters().collect(),
        };
        sort_by_offset(&mut fields, |it| it.1);
        for (name, at) in fields {
            if (self.outline.scopes_around(at)).any(|it| it.1 != RegionKind::FunctionRunInPlace) {
                let (runners, places) = of_fields.stored.entry(name).or_default();
                places.push(at);
                if !runners.are_incomplete {
                    self.add_runners_of(at, None, runners);
                }
            }
        }
        (self.touches.of_holders, self.touches.of_fields) = (of_holders, of_fields);

        let mut seen = FxHashSet::default();
        for (holder, touch) in holders {
            if seen.insert((holder, touch.by)) {
                for value in tree.values_added_by(touch.by).into_iter().flatten() {
                    self.put_into(holder, value, touch.is_in_element);
                }
            }
        }
    }

    /// What the code does with a list or an object is more than to read from it.
    pub(super) fn is_touched_at(&mut self, usage: ExprId, is_result: bool, depth: usize) -> bool {
        let tree = self.tree;
        let member = tree.member_of(usage);
        let call = member.and_then(|it| Some((tree.call_of(it)?, tree.named_member(it)?.1)));
        if let Some((site, name)) = call {
            return METHODS_THAT_REARRANGE.contains(&name)
                || !METHODS_THAT_KEEP_ELEMENTS.contains(&name)
                    && !METHODS_THAT_ONLY_READ.contains(&name)
                    && tree.list_looped_over(site, 0).is_none();
        }
        member.is_some_and(|it| tree.holder_touched_by(it).is_some())
            || tree.call_with(usage).is_some_and(|(_, site, index)| {
                index == 0 && tree.object_reshaped_by(site).is_some()
                    || !is_result
                        && tree.is_handed_over(usage)
                        && !self.leaves_alone(site, index, depth)
            })
    }

    /// The function only reads from its argument.
    fn leaves_alone(&mut self, site: CallId, index: usize, depth: usize) -> bool {
        let (tree, callee) = (self.tree, self.tree.callee(site));
        let function = (tree.function_at(callee))
            .or_else(|| self.functions().methods_by_only_call.get(&callee).copied());
        let Some(function) = function.filter(|_| tree.argument(site, index).is_some()) else {
            return false;
        };
        let Some(parameter) = tree.hir[function].params.iter().nth(index) else {
            return false;
        };
        if let Some(&known) = self.touches.parameters_left_alone.get(&parameter) {
            return known;
        }
        self.touches.parameters_left_alone.insert(parameter, false);
        let name = tree.hir[parameter].pat;
        let symbol = tree.bound.declared_symbol(Decl::Param(name)).some();
        let is_left_alone = depth < MAX_CALLERS_FOLLOWED
            && matches!(tree.hir[name].kind, PatKind::Ident(_))
            && !tree.hir[parameter].flags.contains(Flags::REST)
            && !(tree.bound.function_flags(function)).contains(FunctionFlags::USES_ARGUMENTS)
            && symbol.is_some_and(|symbol| {
                let mut uses = tree.references_to(symbol);
                uses.len() <= MAX_USES_LOOKED_AT
                    && !tree.bound.is_visible_to_eval(symbol)
                    && uses.all(|it| {
                        (tree.call_with(it).is_some() || tree.is_spread(it) || !tree.is_kept(it))
                            && !self.is_touched_at(it, false, depth + 1)
                    })
            });
        (self.touches.parameters_left_alone).insert(parameter, is_left_alone);
        is_left_alone
    }
}

/// A read that takes the value of a field for unchanged.
pub(super) struct Reliance {
    at: u32,
    field: Atom,
    /// Only code that may run at any time can change it.
    is_out_of_reach: bool,
    /// The same goes for this loop, which comes back to the value.
    pass: Option<Scope>,
}

/// When a field gets another value.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Time {
    Known,
    Any,
    EachRead,
}

impl TouchesOfFields {
    pub(super) fn names(&self) -> impl Iterator<Item = Atom> {
        self.stored.keys().chain(&self.getters).copied()
    }

    pub(super) fn into_times(self) -> Vec<(Atom, Time)> {
        let stored = (self.stored.into_iter()).map(|(name, it)| match it.0.are_incomplete {
            true => (name, Time::Any),
            false => (name, Time::Known),
        });
        let computed = self.getters.into_iter().map(|it| (it, Time::EachRead));
        stored.chain(computed).collect()
    }

    pub(super) fn reliance(
        &self,
        (at, field, pass): (u32, Atom, Option<Scope>),
        outline: &Outline,
    ) -> Reliance {
        let stored = self.stored.get(&field);
        let leaves_it = |pass: &Scope| {
            stored.is_none_or(|(runners, places)| {
                let range = &outline.regions[pass.0 as usize].range;
                let first = places.partition_point(|&it| it < range.start);
                !(places.get(first)).is_some_and(|it| range.contains(it))
                    && !runners.scopes.contains(&pass.0)
            })
        };
        Reliance {
            at,
            field,
            is_out_of_reach: outline.is_out_of_reach_of(stored.map(|it| &it.0), at),
            pass: pass.filter(leaves_it),
        }
    }
}

#[derive(Default)]
pub(super) struct ChangedFields(FxHashMap<Atom, Time>);

impl ChangedFields {
    pub(super) fn add(&mut self, fields: &[(Atom, Time)]) {
        for &(name, time) in fields {
            let latest = self.0.entry(name).or_insert(time);
            *latest = time.max(*latest);
        }
    }

    pub(super) fn contains(&self, name: Atom) -> bool {
        self.0.contains_key(&name)
    }
}

impl Outline {
    /// All that runs the code at `at` is known, and none of the loops is among `runners`.
    fn is_out_of_reach_of(&self, runners: Option<&Runners>, mut at: u32) -> bool {
        'callers: for _ in 0..MAX_CALLERS_FOLLOWED {
            for (index, kind) in self.scopes_around(at) {
                match (kind, self.regions[index as usize].only_call) {
                    (RegionKind::Function, Some(call)) => {
                        at = call.at;
                        continue 'callers;
                    }
                    (RegionKind::Function, None) => return false,
                    _ if runners.is_some_and(|it| it.scopes.contains(&index)) => return false,
                    _ => {}
                }
            }
            return true;
        }
        false
    }

    pub(super) fn distrust_fields(&mut self, changed: &ChangedFields, own_names: &FxHashSet<Atom>) {
        for it in take(&mut self.fields_relied_on) {
            let keeps_pass = match changed.0.get(&it.field) {
                None => continue,
                Some(Time::Known) if it.is_out_of_reach => continue,
                Some(Time::Known) => it.pass.is_some(),
                Some(Time::Any) => (it.pass).is_some_and(|it| self.calls_none_of(own_names, it)),
                Some(Time::EachRead) => false,
            };
            self.forget_paces_at(it.at, keeps_pass);
        }
        (self.operands.iter_mut()).for_each(|it| it.distrust_fields(changed));
    }
}
