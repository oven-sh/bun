use core::mem::take;

use bun_sema::atom::Atom;
use bun_sema::bind::{ClassOwner, Decl, FnOwner, FunctionFlags, Parent, PatParent, SymbolId};
use bun_sema::hir::{
    CallId, ClassId, ExprId, ExprKind, Flags, FnBody, FnId, MemberId, MemberKind, PatKind, PropKey,
    StmtKind,
};
use bun_sema::program::Sym;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

use super::tree::{Node, Tree, Way};
use super::{Outline, RegionKind, last_token};
use crate::builtins::table;
use crate::report::blocks::sort_by_offset;

const MAX_EXCLUSIVE_CALLS: usize = 4;
const METHODS_THAT_LOOP: [&[u8]; 14] = [
    b"every",
    b"filter",
    b"find",
    b"findIndex",
    b"findLast",
    b"findLastIndex",
    b"flatMap",
    b"forEach",
    b"map",
    b"reduce",
    b"reduceRight",
    b"some",
    b"sort",
    b"toSorted",
];

/// Of these, only one is reached.
pub(super) type Calls = SmallVec<[ExprId; 1]>;

pub(super) enum Run {
    InPlace,
    PerElement {
        callee: ExprId,
    },
    From {
        calls: Calls,
        export: Option<SymbolId>,
    },
    Unknown,
}

/// A function that runs once if the places that call it do.
pub(super) struct Callee {
    pub start: u32,
    pub callers: SmallVec<[u32; 1]>,
    pub export: Option<Sym>,
}

/// No callers if the export gets into other hands.
pub(super) struct UseOfExport {
    pub export: Sym,
    pub callers: Option<SmallVec<[u32; 1]>>,
}

impl Tree<'_, '_> {
    fn calls_argument_once(&self, call: ExprId, site: CallId, index: usize) -> bool {
        let callee = self.callee(site);
        let Some((object, method)) = self.named_member(callee) else {
            return match self.global(callee) {
                b"define" => true,
                b"Promise" | b"queueMicrotask" | b"setImmediate" => index == 0,
                b"setTimeout" => index == 0 && (self.is_dropped(call) || !self.refreshes_timers),
                _ => false,
            };
        };
        let is_result = matches!(self.kind(object), ExprKind::Call(_) | ExprKind::New(_));
        match method {
            b"catch" => index == 0 && is_result,
            b"finally" | b"nextTick" => index == 0,
            b"once" => index == 1,
            b"then" => index <= 1,
            _ => false,
        }
    }

    /// The list that the call loops over, and the name of the method.
    pub(super) fn list_looped_over(
        &self,
        site: CallId,
        callback: usize,
    ) -> Option<(ExprId, &[u8])> {
        let (object, name) = self.named_member(self.callee(site))?;
        let is_array_from = name == b"from" && self.global(object) == b"Array";
        match callback {
            0 if METHODS_THAT_LOOP.contains(&name) => Some((object, name)),
            1 if is_array_from || METHODS_THAT_LOOP.contains(&name) => {
                let list = self.argument(site, 0)?;
                let is_seed = name.starts_with(b"reduce") && self.hir[site].args.len() == 2;
                (!is_seed && self.function_at(list).is_none()).then_some((list, name))
            }
            _ => None,
        }
    }

    fn is_call(&self, function: ExprId) -> bool {
        let is_callee = |it| self.call_of(it).is_some();
        let calls_object = |member| {
            matches!(self.named_member(member), Some((_, b"call" | b"apply"))) && is_callee(member)
        };
        is_callee(function)
            || self.member_of(function).is_some_and(calls_object)
            || (self.call_with(function))
                .is_some_and(|(call, site, index)| self.calls_argument_once(call, site, index))
    }

    fn exclude_each_other(&self, a: ExprId, b: ExprId) -> bool {
        let way_from_common_node = |to, other: ExprId| {
            let mut ways = self.ways_above(Node::Expr(to));
            ways.find(|it| self.range_of_node(it.0).contains(&self.hir[other].pos))
        };
        matches!(
            (way_from_common_node(a, b), way_from_common_node(b, a)),
            (Some((node, Way::Branch(a))), Some((other, Way::Branch(b)))) if node == other && a != b
        )
    }

    /// Nothing if one of them isn't a call, or if two of them can be reached.
    pub(super) fn as_calls(&self, uses: impl Iterator<Item = ExprId>) -> Option<Calls> {
        let mut calls = Calls::new();
        for it in uses {
            let is_alone = calls.len() < MAX_EXCLUSIVE_CALLS
                && self.is_call(it)
                && calls
                    .iter()
                    .all(|&other| self.exclude_each_other(it, other));
            is_alone.then(|| calls.push(it))?;
        }
        Some(calls)
    }

    fn calls_parameter_once(&self, function: FnId, index: usize) -> bool {
        let Some(parameter) = self.hir[function].params.iter().nth(index) else {
            return false;
        };
        let name = self.hir[parameter].pat;
        let symbol = self.bound.declared_symbol(Decl::Param(name));
        let is_in_body = |&call: &ExprId| {
            self.function_around(call) == Some(function)
                && (self.ways_above(Node::Expr(call))).all(|(_, way)| way != Way::Repeatedly)
        };
        matches!(self.hir[name].kind, PatKind::Ident(_))
            && symbol.is_some()
            && self.is_constant(symbol)
            && !(self.bound.function_flags(function)).contains(FunctionFlags::USES_ARGUMENTS)
            && (self.as_calls(self.references_to(symbol)))
                .is_some_and(|calls| calls.iter().all(is_in_body))
    }

    fn run_through(&self, symbol: SymbolId) -> Run {
        let calls = (symbol.is_some() && self.is_constant(symbol))
            .then(|| self.as_calls(self.references_to(symbol)));
        match calls.flatten() {
            Some(calls) => Run::From {
                calls,
                export: self.is_exported(symbol).then_some(symbol),
            },
            None => Run::Unknown,
        }
    }

    fn may_use_arguments_callee(&self, function: FnId) -> bool {
        self.mentions_callee
            && (self.bound.function_flags(function)).contains(FunctionFlags::USES_ARGUMENTS)
    }

    pub(super) fn run_of_declaration(&self, function: FnId) -> Run {
        match self.may_use_arguments_callee(function) {
            true => Run::Unknown,
            false => self.run_through(self.bound.declared_symbol(Decl::Fn(function))),
        }
    }

    pub(super) fn run_of_expression(&self, expression: ExprId, function: FnId) -> Run {
        if (self.bound.function_flags(function)).contains(FunctionFlags::MENTIONS_OWN_NAME)
            || self.may_use_arguments_callee(function)
        {
            return Run::Unknown;
        }
        if self.is_call(expression) {
            return Run::InPlace;
        }
        if let Some((_, site, index)) = self.call_with(expression) {
            let callee = self.function_at(self.callee(site));
            return if self.list_looped_over(site, index).is_some() {
                Run::PerElement {
                    callee: self.callee(site),
                }
            } else if callee.is_some_and(|it| self.calls_parameter_once(it, index))
                && self.argument(site, index).is_some()
            {
                Run::InPlace
            } else {
                Run::Unknown
            };
        }
        self.variable_set_to(expression)
            .map_or(Run::Unknown, |variable| self.run_through(variable))
    }

    fn function_with_parameter(&self, name: ExprId) -> Option<FnId> {
        let &Decl::Param(name) = self.bound.symbol(self.symbol_of(name)?).decls.first()? else {
            return None;
        };
        match self.root_of_pattern(name) {
            PatParent::Param(it) => Some(self.bound.param_fn[it.idx()]),
            _ => None,
        }
    }

    fn name_of_method(&self, callee: ExprId) -> &[u8] {
        self.named_member(callee).map_or(b"", |it| it.1)
    }

    fn variable_set_to(&self, value: ExprId) -> Option<SymbolId> {
        let Parent::VarInit(declaration) = self.bound.parent_of_expr(self.user_of(value).0) else {
            return None;
        };
        let name = self.hir[declaration].pat;
        matches!(self.hir[name].kind, PatKind::Ident(_))
            .then(|| self.bound.declared_symbol(Decl::Var(name)))
            .and_then(SymbolId::some)
    }

    fn constant_that_holds(&self, function: FnId) -> Option<SymbolId> {
        let symbol = match self.bound.fns[function.idx()].owner {
            FnOwner::Stmt(_) => self.bound.declared_symbol(Decl::Fn(function)).some(),
            FnOwner::Expr(written) => self.variable_set_to(written),
            _ => None,
        };
        symbol.filter(|&it| self.is_constant(it))
    }

    /// Those that name a variable of the file.
    pub(super) fn calls_of_function(&self, function: FnId) -> impl Iterator<Item = CallId> {
        let symbol = self.constant_that_holds(function);
        let references = symbol.into_iter().flat_map(|it| self.references_to(it));
        references.filter_map(|it| self.call_of(it))
    }

    /// The file names the function where it doesn't call it, so code out of sight may call it.
    fn is_given_away_by_name(&self, function: FnId) -> bool {
        let symbol = self.constant_that_holds(function);
        let mut references = symbol.into_iter().flat_map(|it| self.references_to(it));
        references.any(|it| self.call_of(it).is_none())
    }

    /// The name that it's called by.
    pub(super) fn name_of_function(&self, function: FnId) -> Option<Atom> {
        let hir = self.hir;
        let own_name = Some(hir[function].name).filter(|it| it.is_some());
        let key = match self.bound.fns[function.idx()].owner {
            FnOwner::Member(member) => hir[member].key,
            FnOwner::Expr(written) => match self.bound.parent_of_expr(self.user_of(written).0) {
                Parent::MemberInit(member) => hir[member].key,
                Parent::Prop(property) => hir[property].key,
                Parent::VarInit(declaration) => match hir[hir[declaration].pat].kind {
                    PatKind::Ident(name) => return Some(name),
                    _ => return own_name,
                },
                Parent::Expr(user) => match self.kind(user.some()?) {
                    ExprKind::Assign { target, .. } => match self.kind(target) {
                        ExprKind::Ident(name) | ExprKind::Dot { name, .. } => return Some(name),
                        _ => return own_name,
                    },
                    _ => return own_name,
                },
                _ => return own_name,
            },
            _ => return own_name,
        };
        match key {
            PropKey::Name(name) | PropKey::Private(name) => Some(name),
            _ => None,
        }
    }

    fn is_dropped(&self, value: ExprId) -> bool {
        match self.bound.parent_of_expr(value) {
            Parent::Stmt(statement) => matches!(self.hir[statement].kind, StmtKind::Expr(_)),
            _ => false,
        }
    }

    /// The `new` of a class, if nothing else gets hold of the class, and the accesses to its members, if that goes for the
    /// instance too.
    fn uses_of_class(&self, class: ClassId, thises: &[ExprId]) -> Option<(Calls, Vec<ExprId>)> {
        let ClassOwner::Stmt(_) = self.bound.class_owner[class.idx()] else {
            return None;
        };
        let symbol = self.bound.declared_symbol(Decl::Class(class)).some()?;
        let is_private = |it| self.is_constant(it) && !self.is_exported(it);
        if self.hir[class].extends.is_some() || !is_private(symbol) {
            return None;
        }
        let inner = self.bound.inner_class_symbol(class).some();
        let inner = inner.filter(|&it| it != symbol);
        let names = (self.references_to(symbol))
            .chain(inner.into_iter().flat_map(|it| self.references_to(it)));
        let with_name = |it: &ExprId| matches!(self.kind(*it), ExprKind::Dot { .. });
        let access_to = |holder| self.member_of(holder).filter(with_name);
        let members = &self.hir.members[self.hir[class].members.range()];
        let is_class = |this: ExprId| {
            let before = members.partition_point(|it| it.start <= self.hir[this].pos);
            members[..before].last().is_some_and(|it| {
                it.kind == MemberKind::StaticBlock || it.flags.contains(Flags::STATIC)
            })
        };
        for &this in thises.iter().filter(|&&it| is_class(it)) {
            access_to(this)?;
        }
        let (mut constructions, mut holders) = (Calls::new(), thises.to_vec());
        for name in names {
            let construction = self.user_of(name).1.filter(|&it| {
                matches!(self.kind(it), ExprKind::New(_)) && self.call_of(name).is_some()
            });
            let Some(instance) = construction else {
                access_to(name)?;
                holders.push(name);
                continue;
            };
            constructions.push(name);
            match self.variable_set_to(instance) {
                Some(variable) if is_private(variable) => {
                    holders.extend(self.references_to(variable));
                }
                _ if self.is_dropped(instance) => {}
                _ => holders.push(instance),
            }
        }
        let leads_to_class = |&holder: &ExprId| {
            let member = access_to(holder).and_then(|it| self.named_member(it));
            matches!(
                member,
                Some((_, b"__proto__" | b"constructor" | b"prototype"))
            )
        };
        if holders.iter().any(leads_to_class) {
            return None;
        }
        let accesses: Option<_> = holders.into_iter().map(access_to).collect();
        let constructions = self.as_calls(constructions.into_iter())?;
        Some((constructions, accesses.unwrap_or_default()))
    }

    /// For the members that only the code in sight runs.
    pub(super) fn calls_of_members(&self) -> FxHashMap<MemberId, Calls> {
        let hir = self.hir;
        let mut runs = FxHashMap::default();
        if hir.classes.is_empty() || !hir.decorators.is_empty() {
            return runs;
        }
        let is_this = |it: &ExprId| matches!(self.kind(*it), ExprKind::This);
        let mut thises: Vec<ExprId> = self.expressions().filter(is_this).collect();
        sort_by_offset(&mut thises, |&it| hir[it].pos);
        for class in (0..hir.classes.len() as u32).map(ClassId) {
            let members = hir[class].members;
            let end = members.iter().next_back().map_or(0, |it| hir[it].loc.end);
            let first = thises.partition_point(|&it| hir[it].pos < hir[class].start);
            let len = thises[first..].partition_point(|&it| hir[it].pos < end);
            let Some((constructions, accesses)) =
                self.uses_of_class(class, &thises[first..first + len])
            else {
                continue;
            };
            let mut by_name: FxHashMap<_, SmallVec<[ExprId; 1]>> = FxHashMap::default();
            for access in accesses {
                if let ExprKind::Dot { name, .. } = self.kind(access) {
                    by_name.entry(name).or_default().push(access);
                }
            }
            for member in members.iter() {
                let calls = match (hir[member].kind, hir[member].key) {
                    (MemberKind::Constructor, _) => Some(constructions.clone()),
                    (MemberKind::Property, _) if !hir[member].flags.contains(Flags::STATIC) => {
                        Some(constructions.clone())
                    }
                    (MemberKind::Method, PropKey::Name(name) | PropKey::Private(name)) => {
                        (by_name.get(&name)).and_then(|uses| self.as_calls(uses.iter().copied()))
                    }
                    _ => None,
                };
                runs.extend(calls.map(|calls| (member, calls)));
            }
        }
        runs
    }
}

impl Outline {
    pub(super) fn add_names_of_calls(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        let functions = (0..hir.fns.len() as u32).map(FnId);
        let with_body = functions.filter(|&it| !matches!(hir[it].body, FnBody::None));
        self.names_of_functions = with_body
            .filter_map(|it| tree.name_of_function(it))
            .collect();
        for expression in tree.expressions() {
            let ExprKind::Call(site) = tree.kind(expression) else {
                continue;
            };
            let callee = tree.callee(site);
            let (ExprKind::Ident(name) | ExprKind::Dot { name, .. }) = tree.kind(callee) else {
                continue;
            };
            match tree.function_with_parameter(callee) {
                Some(function) if tree.is_handed_on(function) => {}
                Some(function) => {
                    let call = hir[callee].pos;
                    self.own_calls.push(call);
                    self.calls_of_parameters_and_of_this.push(call);
                    if tree.is_given_away_by_name(function) {
                        (self.calls_of_parameters_of_functions_given_away).push(call);
                    }
                }
                None => {
                    let is_name_of_builtin =
                        table::find_name(tree.name_of_method(callee)).is_some();
                    let call = (last_token(hir, callee), name, is_name_of_builtin);
                    self.calls_by_name.push(call);
                    let object = tree.named_member(callee).map(|it| tree.kind(it.0));
                    if matches!(object, Some(ExprKind::This)) {
                        self.calls_of_parameters_and_of_this.push(call.0);
                    }
                }
            }
        }
        sort_by_offset(&mut self.calls_of_parameters_and_of_this, |&it| it);
        sort_by_offset(
            &mut self.calls_of_parameters_of_functions_given_away,
            |&it| it,
        );
    }

    pub(super) fn find_own_calls(&mut self, own_names: &FxHashSet<Atom>) {
        let calls = take(&mut self.calls_by_name).into_iter();
        for (offset, name, is_name_of_builtin) in calls {
            match (own_names.contains(&name), is_name_of_builtin) {
                (true, false) => self.own_calls.push(offset),
                (true, true) => self.own_calls_by_names_of_builtins.push(offset),
                (false, _) => {}
            }
        }
        sort_by_offset(&mut self.own_calls, |&it| it);
        sort_by_offset(&mut self.own_calls_by_names_of_builtins, |&it| it);
    }

    /// At the call of a parameter that the program passes, or of a name that it gives to a function and no built-in has.
    pub(in crate::report) fn may_call_own_function(&self, offset: u32) -> bool {
        self.own_calls.binary_search(&offset).is_ok()
    }

    /// The same, and a built-in may have the name too. For a call that the engine says is no call of a built-in.
    pub(in crate::report) fn may_call_own_function_of_any_name(&self, offset: u32) -> bool {
        let by_shared_names = &self.own_calls_by_names_of_builtins;
        self.may_call_own_function(offset) || by_shared_names.binary_search(&offset).is_ok()
    }

    /// What is called comes from whoever calls the function around, and that may be code out of sight.
    pub(in crate::report) fn calls_parameter_of_function_given_away(&self, offset: u32) -> bool {
        (self.calls_of_parameters_of_functions_given_away)
            .binary_search(&offset)
            .is_ok()
    }

    /// What is called comes from whoever calls the function around, or from the class of `this` or one above it.
    pub(in crate::report) fn calls_parameter_or_member_of_this(&self, offset: u32) -> bool {
        (self.calls_of_parameters_and_of_this)
            .binary_search(&offset)
            .is_ok()
    }
}

enum Obstacle {
    None,
    Loop,
    Function(u32),
}

impl Outline {
    /// What may make the code at `offset` run more than once.
    fn obstacle_at(&self, offset: u32) -> Obstacle {
        let mut scopes = self.scopes_around(offset);
        match scopes.find(|it| it.1 != RegionKind::FunctionRunInPlace) {
            None => Obstacle::None,
            Some((index, RegionKind::Function)) => Obstacle::Function(index),
            Some(_) => Obstacle::Loop,
        }
    }
}

/// Finds the functions that only code that runs once calls.
pub(super) fn settle(outlines: &mut [Option<Outline>]) {
    let listed = || (outlines.iter().enumerate()).filter_map(|it| Some((it.0, it.1.as_ref()?)));
    let mut importers = FxHashMap::default();
    for (module, outline) in listed() {
        for it in &outline.uses_of_exports {
            let callers = it
                .callers
                .as_ref()
                .map(|callers| (module, outline, callers));
            (importers.entry(it.export))
                .and_modify(|it| *it = None)
                .or_insert(callers);
        }
    }

    let mut waiting: FxHashMap<(usize, u32), Vec<usize>> = FxHashMap::default();
    let (mut candidates, mut ready) = (Vec::new(), Vec::new());
    for (module, outline) in listed() {
        for callee in &outline.callees {
            let imported = callee.export.and_then(|it| importers.get(&it));
            let (module_of_callers, outline_of_callers, callers) = match imported {
                None => (module, outline, &callee.callers),
                Some(&Some(importer)) if callee.callers.is_empty() => importer,
                Some(_) => continue,
            };
            let obstacles = || callers.iter().map(|&it| outline_of_callers.obstacle_at(it));
            let Obstacle::Function(region) = outline.obstacle_at(callee.start) else {
                continue;
            };
            if callers.is_empty() || obstacles().any(|it| matches!(it, Obstacle::Loop)) {
                continue;
            }
            let mut missing = 0;
            for obstacle in obstacles() {
                if let Obstacle::Function(caller) = obstacle {
                    missing += 1;
                    let callees = waiting.entry((module_of_callers, caller)).or_default();
                    callees.push(candidates.len());
                }
            }
            if missing == 0 {
                ready.push((module, region));
            }
            candidates.push((missing, (module, region)));
        }
    }

    while let Some((module, region)) = ready.pop() {
        if let Some(outline) = &mut outlines[module] {
            outline.regions[region as usize].runs_once = true;
        }
        for index in waiting.remove(&(module, region)).unwrap_or_default() {
            let (missing, function) = &mut candidates[index];
            *missing -= 1;
            if *missing == 0 {
                ready.push(*function);
            }
        }
    }
}
