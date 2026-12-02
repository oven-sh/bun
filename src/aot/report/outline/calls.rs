use core::iter::once;
use core::mem::{replace, take};

use bun_core::strings;
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    ClassOwner, Decl, FnOwner, FunctionFlags, MemberOwner, Parent, PatParent, SymbolId,
};
use bun_sema::hir::{
    BinOp, CallId, ClassId, ExprId, ExprKind, Flags, FnBody, FnId, FnKind, MemberId, MemberKind,
    PatKind, PropKey, StmtKind,
};
use bun_sema::program::Sym;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::{SmallVec, smallvec};

use super::inputs::Site;
use super::readings::MAX_CALLERS_FOLLOWED;
use super::tree::{Node, Tree, Way, gives_function};
use super::{Outline, RegionKind, Scope, last_token};
use crate::builtins::table;
use crate::lower::class_position;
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
    /// As often as that.
    Later,
    PerElement {
        callee: ExprId,
    },
    From {
        calls: Calls,
        export: Option<SymbolId>,
    },
    Unknown,
}

pub(in crate::report) enum CalledFrom {
    /// It all starts once, or out of sight.
    Nowhere,
    Place(Scope, Site),
    PlacesThatName(Scope, Atom),
}

/// A loop, or a function that may be called more than once.
pub(in crate::report) struct Repeater {
    pub scope: Scope,
    pub is_loop: bool,
    /// For a timer or a promise.
    pub waits: bool,
    /// Nothing shows who calls it.
    pub is_out_of_sight: bool,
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

/// A `new` of a class or a function of the program or of a package.
pub(super) struct Construction {
    places_of_callee: [u32; 2],
    is_object_passed_on: bool,
}

/// What any of the files does.
#[derive(Copy, Clone)]
pub(super) struct Elsewhere {
    pub refreshes_timer: bool,
    pub program_finds_constructors: bool,
    pub finds_constructors: bool,
}

impl Tree<'_, '_> {
    fn may_use_this(&self, function: ExprId) -> bool {
        let Some(function) = self.function_at(function) else {
            return true;
        };
        let written = match self.bound.fns[function.idx()].owner {
            FnOwner::Expr(it) => Node::Expr(it),
            FnOwner::Stmt(it) => Node::Stmt(it),
            _ => return true,
        };
        self.hir[function].kind != FnKind::Arrow
            && strings::contains(self.text(self.range_of_node(written)), b"this")
    }

    /// The function gets the timer as its `this`.
    fn may_refresh_timer(&self, call: ExprId, site: CallId) -> bool {
        self.refreshes_timers
            && (!self.is_dropped(call)
                || (self.argument(site, 0)).is_none_or(|it| self.may_use_this(it)))
    }

    fn calls_argument_once(&self, call: ExprId, site: CallId, index: usize) -> bool {
        let callee = self.callee(site);
        let Some((object, method)) = self.named_member(callee) else {
            return match self.global(callee) {
                b"define" => true,
                b"Promise" | b"queueMicrotask" | b"setImmediate" => index == 0,
                b"setTimeout" => index == 0 && !self.may_refresh_timer(call, site),
                _ => false,
            };
        };
        let is_result = matches!(self.kind(object), ExprKind::Call(_) | ExprKind::New(_));
        match method {
            b"catch" => index == 0 && is_result,
            b"finally" => index == 0,
            b"nextTick" => index == 0 && self.identifier(object) == b"process",
            b"once" => index == 1,
            b"then" => index <= 1,
            _ => false,
        }
    }

    fn is_deferred(&self, function: ExprId) -> bool {
        self.call_with(function).is_some_and(|(_, site, _)| {
            !matches!(self.global(self.callee(site)), b"define" | b"Promise")
        })
    }

    fn is_timer_passed_on(&self, timer: ExprId) -> bool {
        let stays = |it| {
            let site = self.call_with(it).map(|it| it.1);
            let function = site.map(|it| self.global(self.callee(it)));
            self.member_of(it).is_some()
                || matches!(function, Some(b"clearInterval" | b"clearTimeout"))
        };
        let is_private = |&it: &SymbolId| self.is_constant(it) && !self.is_exported(it);
        let variable = self.variable_set_to(timer).filter(is_private);
        !self.is_dropped(timer)
            && !stays(timer)
            && !variable.is_some_and(|it| self.references_to(it).all(stays))
    }

    pub(super) fn find_names_of_repeaters(&self) -> Vec<Atom> {
        let repeated_by = |site: CallId| {
            let callee = self.callee(site);
            match self.name_of_method(callee) {
                b"addEventListener" | b"addListener" | b"on" if self.hir[site].args.len() == 2 => {
                    self.argument(site, 1)
                }
                b"" if self.global(callee) == b"setInterval" => self.argument(site, 0),
                _ => None,
            }
        };
        let sites = self.expressions().filter_map(|it| match self.kind(it) {
            ExprKind::Call(site) => Some(site),
            _ => None,
        });
        let functions = (sites.filter_map(repeated_by))
            .filter_map(|it| self.function_with_parameter(self.hir.skip_type_assertions(it)));
        functions
            .filter_map(|it| self.name_of_function(it))
            .collect()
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

    pub(super) fn has_list_method(&self, site: CallId) -> bool {
        self.list_looped_over(site, 0).is_some()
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
            (Some((node, Way::Branch(a))), Some((other, Way::Branch(b))))
                if node == other && a != b && !self.falls_through(node, a, b)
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

    /// In the function that gets `argument`, if it calls that once.
    fn calls_as_parameter(&self, argument: ExprId) -> Option<Calls> {
        let (_, site, index) = self.call_with(argument)?;
        let function = self.function_at(self.callee(site))?;
        let name = self.hir[self.hir[function].params.iter().nth(index)?].pat;
        let symbol = self.bound.declared_symbol(Decl::Param(name)).some()?;
        let is_in_body = |&call: &ExprId| {
            self.function_around(Node::Expr(call)) == Some(function)
                && (self.ways_above(Node::Expr(call))).all(|(_, way)| way != Way::Repeatedly)
        };
        let is_followed = matches!(self.hir[name].kind, PatKind::Ident(_))
            && self.argument(site, index).is_some()
            && self.is_constant(symbol)
            && !(self.bound.function_flags(function)).contains(FunctionFlags::USES_ARGUMENTS);
        let calls = is_followed.then(|| self.as_calls(self.references_to(symbol)))??;
        calls.iter().all(is_in_body).then_some(calls)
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
        let run = self.run_where_it_stands(expression, function);
        let Some((call, evaluation)) = self.evaluation_of(expression) else {
            return run;
        };
        // The text isn't in the scopes around the call.
        let from = |callee| Run::From {
            calls: smallvec![callee],
            export: None,
        };
        match run {
            _ if !gives_function(evaluation) => from(self.callee(evaluation.call)),
            Run::InPlace | Run::Later => from(call),
            Run::PerElement { .. } => Run::Unknown,
            run => run,
        }
    }

    fn run_where_it_stands(&self, expression: ExprId, function: FnId) -> Run {
        if (self.bound.function_flags(function)).contains(FunctionFlags::MENTIONS_OWN_NAME)
            || self.may_use_arguments_callee(function)
        {
            return Run::Unknown;
        }
        let once = |calls: &[ExprId]| match calls.iter().any(|&it| self.is_deferred(it)) {
            true => Run::Later,
            false => Run::InPlace,
        };
        if self.is_call(expression) {
            return once(&[expression]);
        }
        if let Some((_, site, index)) = self.call_with(expression) {
            if self.list_looped_over(site, index).is_some() {
                let callee = self.callee(site);
                return Run::PerElement { callee };
            }
            let calls = self.calls_as_parameter(expression);
            return calls.map_or(Run::Unknown, |it| once(&it));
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

    pub(super) fn name_of_method(&self, callee: ExprId) -> &[u8] {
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

    pub(super) fn name_of_class_expression(&self, expression: ExprId, class: ClassId) -> u32 {
        let variable = self.variable_set_to(expression);
        let declaration = variable.and_then(|it| self.bound.symbol(it).decls.first());
        match declaration {
            Some(&Decl::Var(name)) if self.hir[class].name.is_none() => self.hir[name].pos,
            _ => class_position(&self.hir[class]),
        }
    }

    pub(super) fn variable_for(&self, function: FnId) -> Option<SymbolId> {
        match self.bound.fns[function.idx()].owner {
            FnOwner::Stmt(_) => self.bound.declared_symbol(Decl::Fn(function)).some(),
            FnOwner::Expr(written) => self.variable_set_to(written),
            _ => None,
        }
    }

    fn constant_for(&self, function: FnId) -> Option<SymbolId> {
        (self.variable_for(function)).filter(|&it| self.is_constant(it))
    }

    /// Those that name a variable of the file.
    pub(super) fn calls_of_function(&self, function: FnId) -> impl Iterator<Item = CallId> {
        let symbol = self.constant_for(function);
        let references = symbol.into_iter().flat_map(|it| self.references_to(it));
        references.filter_map(|it| self.call_of(it))
    }

    /// The callees, if nothing else gets hold of the function.
    pub(super) fn all_calls_of(
        &self,
        function: FnId,
        limit: usize,
    ) -> Option<SmallVec<[ExprId; 2]>> {
        let flags = self.bound.function_flags(function);
        let symbol = (self.constant_for(function)).filter(|&it| !self.is_exported(it))?;
        let uses = self.references_to(symbol);
        let is_expression = matches!(self.bound.fns[function.idx()].owner, FnOwner::Expr(_));
        if uses.len() > limit
            || self.may_use_arguments_callee(function)
            || is_expression && flags.contains(FunctionFlags::MENTIONS_OWN_NAME)
        {
            return None;
        }
        uses.map(|it| self.call_of(it).map(|_| it)).collect()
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

    /// As the file that declares it calls it.
    pub(super) fn declared_name_of(&self, value: ExprId) -> Option<Atom> {
        let value = self.hir.skip_type_assertions(value);
        let declarations = self.symbol_of(value).map(|it| self.bound.symbol(it).decls);
        match (self.kind(value), declarations) {
            (_, Some(&[Decl::ImportSpec(it), ..])) => Some(self.hir[it].imported),
            (ExprKind::Ident(name) | ExprKind::Dot { name, .. }, _) => Some(name),
            _ => None,
        }
    }

    pub(super) fn name_of_function_or_class(&self, function: FnId) -> Option<Atom> {
        if let FnOwner::Member(member) = self.bound.fns[function.idx()].owner
            && let MemberOwner::Class(class) = self.bound.member_owner[member.idx()]
            && self.hir[function].kind == FnKind::Constructor
        {
            return self.name_of_class_or_variable(class);
        }
        let is_declared = matches!(self.bound.fns[function.idx()].owner, FnOwner::Stmt(_));
        (self.name_of_function(function)).or_else(|| is_declared.then_some(known::default))
    }

    pub(super) fn name_of_class_or_variable(&self, class: ClassId) -> Option<Atom> {
        let variable = match self.bound.class_owner[class.idx()] {
            ClassOwner::Expr(it) => self.variable_set_to(it),
            ClassOwner::Stmt(_) => None,
        };
        match variable.and_then(|it| self.bound.symbol(it).decls.first()) {
            Some(&Decl::Var(name)) => match self.hir[name].kind {
                PatKind::Ident(name) => Some(name),
                _ => None,
            },
            _ => Some(self.hir[class].name).filter(|it| it.is_some()),
        }
    }

    /// Unless a built-in method has it too.
    pub(super) fn own_name_of(&self, callee: ExprId) -> Option<Atom> {
        match self.kind(callee) {
            ExprKind::Ident(name) | ExprKind::Dot { name, .. } => {
                (table::find_name(self.name_of_method(callee)).is_none()).then_some(name)
            }
            _ => None,
        }
    }

    pub(super) fn is_dropped(&self, value: ExprId) -> bool {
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

    /// For more than a test or a look at a member.
    pub(super) fn is_kept(&self, mut value: ExprId) -> bool {
        use BinOp::{And, Comma, Nullish, Or};
        loop {
            let (outer, user) = self.user_of(value);
            let Some(user) = user else {
                return match self.bound.parent_of_expr(outer) {
                    Parent::Stmt(it) => matches!(self.hir[it].kind, StmtKind::Return(_)),
                    parent => !matches!(parent, Parent::Case(_)),
                };
            };
            value = match self.kind(user) {
                ExprKind::Dot { .. } | ExprKind::Index { .. } => {
                    return matches!(self.name_of_method(user), b"apply" | b"bind" | b"call");
                }
                ExprKind::Binary {
                    op: Nullish | Or, ..
                } => user,
                ExprKind::Binary {
                    op: And | Comma,
                    right,
                    ..
                } if right == outer => user,
                ExprKind::Cond { test, .. } if test != outer => user,
                ExprKind::Assign { target, .. } => return target != outer,
                ExprKind::Binary { .. } | ExprKind::Cond { .. } => return false,
                ExprKind::Template { .. } | ExprKind::Unary { .. } => return false,
                _ => return true,
            };
        }
    }

    /// To a function that is no global.
    pub(super) fn is_handed_over(&self, argument: ExprId) -> bool {
        self.call_with(argument).is_some_and(|(_, site, _)| {
            let callee = self.callee(site);
            let object = self.named_member(callee).map_or(callee, |it| it.0);
            self.global(object).is_empty()
        })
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
            match tree.function_with_parameter(callee) {
                Some(function) if tree.is_handed_on(function) => {}
                Some(_) => self.own_calls.push(hir[callee].pos),
                None => (self.calls_by_name).extend(
                    tree.own_name_of(callee)
                        .map(|it| (last_token(hir, callee), it)),
                ),
            }
        }
    }

    pub(super) fn scopes_of_functions(
        &self,
        tree: &Tree<'_, '_>,
    ) -> impl Iterator<Item = (u32, FnId)> {
        let hir = tree.hir;
        (0..hir.fns.len() as u32).map(FnId).filter_map(|function| {
            let end = match tree.bound.fns[function.idx()].owner {
                FnOwner::Expr(it) => hir[it].end,
                FnOwner::Stmt(it) => hir[it].loc.end,
                FnOwner::Member(it) => hir[it].loc.end,
                FnOwner::None | FnOwner::Type(_) => return None,
            };
            let scope = self.scope_of(hir[function].anchor)?.0;
            let has_body = !matches!(hir[function].body, FnBody::None);
            (has_body && self.regions[scope as usize].range.end == end).then_some((scope, function))
        })
    }

    pub(in crate::report) fn names_called(&self) -> &[(Site, Atom)] {
        &self.names_called
    }

    /// Nor does it run any other code.
    pub(super) fn calls_none_of(&self, names: &FxHashSet<Atom>, scope: Scope) -> bool {
        let region = &self.regions[scope.0 as usize];
        let first = (self.names_called).partition_point(|it| it.0.at < region.range.start);
        let inside = self.names_called[first..].iter();
        let mut inside = inside.take_while(|it| it.0.at < region.range.end);
        !region.may_run_other_code && !inside.any(|it| names.contains(&it.1))
    }

    /// Up to the function that is called from somewhere else.
    pub(in crate::report) fn add_scopes_that_repeat(
        &self,
        offset: u32,
        mut add: impl FnMut(Repeater) -> bool,
    ) -> CalledFrom {
        let mut runs_later = false;
        for (index, kind) in self.scopes_around(offset) {
            let (scope, region) = (Scope(index), &self.regions[index as usize]);
            let is_loop = kind != RegionKind::Function;
            let name = (!is_loop).then(|| self.name_of_scope(scope)).flatten();
            runs_later |= region.runs_later;
            let repeater = Repeater {
                scope,
                is_loop,
                waits: runs_later || region.awaits,
                is_out_of_sight: !is_loop && name.is_none(),
            };
            match (kind, region.only_call) {
                (RegionKind::FunctionRunInPlace, _) => {}
                _ if region.runs_once => break,
                (RegionKind::Function, Some(call)) => return CalledFrom::Place(scope, call.site),
                _ if !add(repeater) => break,
                (RegionKind::Function, None) => {
                    if let Some(name) = name {
                        return CalledFrom::PlacesThatName(scope, name);
                    }
                    if let Some(site) = self.site_of_callback(scope) {
                        return CalledFrom::Place(scope, site);
                    }
                }
                _ => {}
            }
        }
        CalledFrom::Nowhere
    }

    pub(super) fn add_arguments_called_once(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        let mut add = |(call, site, index): (ExprId, CallId, usize), function: ExprId| {
            if !tree.calls_argument_once(call, site, index) {
                return;
            }
            let (callee, places) = (
                tree.callee(site),
                [hir[function].pos, last_token(hir, function)],
            );
            match tree.kind(callee) {
                ExprKind::Dot { obj, name, .. } if tree.global(obj).is_empty() => {
                    (self.arguments_called_once).extend(places.map(|it| (name, it)));
                }
                _ if tree.global(callee) == b"setTimeout" && tree.is_timer_passed_on(call) => {
                    self.functions_of_timers_passed_on.extend(places);
                }
                _ => {}
            }
        };
        for expression in tree.expressions() {
            let (ExprKind::Call(site) | ExprKind::New(site)) = tree.kind(expression) else {
                continue;
            };
            for (index, argument) in hir.ids(hir[site].args).enumerate() {
                let argument = hir.skip_type_assertions(argument);
                if index < 2 {
                    add((expression, site, index), argument);
                }
                if matches!(tree.kind(argument), ExprKind::Fn(_)) {
                    let calls = tree.calls_as_parameter(argument).unwrap_or_default();
                    let calls = calls.iter().filter_map(|&it| tree.call_with(it));
                    calls.for_each(|it| add(it, argument));
                }
            }
        }
    }

    /// A class and its heirs have the `this.constructor` in sight.
    fn reads_constructor(&self, tree: &Tree<'_, '_>, expression: ExprId) -> bool {
        let object = match tree.kind(expression) {
            ExprKind::NewTarget(_) => return true,
            ExprKind::Dot {
                obj,
                name: known::constructor,
                ..
            } => obj,
            ExprKind::Index { obj, index, .. }
                if matches!(tree.kind(index), ExprKind::String(known::constructor)) =>
            {
                obj
            }
            _ => return false,
        };
        let object = tree.hir.skip_type_assertions(object);
        match tree.kind(object) {
            ExprKind::This => self.class_of(tree.hir[object].pos).is_none(),
            _ => tree.name_of_method(object) != b"prototype",
        }
    }

    pub(super) fn add_constructions(&mut self, tree: &Tree<'_, '_>) {
        let (hir, bound) = (tree.hir, tree.bound);
        let mut passing_on_this = FxHashSet::default();
        for it in tree.expressions() {
            if matches!(tree.kind(it), ExprKind::This) && tree.is_handed_over(it) {
                passing_on_this.extend(self.name_of_class_at(hir[it].pos));
            }
            self.finds_constructors |= self.reads_constructor(tree, it) && tree.is_kept(it);
        }
        let key = PropKey::Name(known::constructor);
        let owners = (hir.props.iter().zip(&bound.prop_owner[..])).filter(|it| it.0.key == key);
        self.finds_constructors |= hir.pat_props.iter().any(|it| it.key == key)
            || (owners.filter_map(|it| it.1.some())).any(|it| bound.is_stored_to(hir, it));
        for object in tree.expressions() {
            if let ExprKind::New(site) = tree.kind(object)
                && let callee = tree.callee(site)
                && tree.global(callee).is_empty()
            {
                let declarations = tree.symbol_of(callee).map(|it| bound.symbol(it).decls);
                let passes_itself_on = matches!(
                    declarations,
                    Some(&[Decl::Class(it), ..]) if passing_on_this.contains(&class_position(&hir[it]))
                );
                let variable = tree.variable_set_to(object).into_iter();
                let mut holders =
                    once(object).chain(variable.flat_map(|it| tree.references_to(it)));
                self.constructions.push(Construction {
                    places_of_callee: [hir[callee].pos, last_token(hir, callee)],
                    is_object_passed_on: passes_itself_on
                        || holders.any(|it| tree.is_handed_over(it)),
                });
            }
        }
    }

    /// A method of the program can do anything with a function, whatever its name.
    pub(super) fn distrust_callers(
        &mut self,
        own_names: &FxHashSet<Atom>,
        repeaters: &FxHashSet<Atom>,
        elsewhere: Elsewhere,
    ) {
        let methods = take(&mut self.arguments_called_once).into_iter();
        let methods = methods.filter(|it| {
            repeaters.contains(&it.0) || self.is_in_program && own_names.contains(&it.0)
        });
        let of_timers = take(&mut self.functions_of_timers_passed_on).into_iter();
        let of_timers = of_timers.filter(|_| elsewhere.refreshes_timer);
        let constructors = take(&mut self.constructions).into_iter().filter(|it| {
            self.finds_constructors
                || elsewhere.program_finds_constructors
                || elsewhere.finds_constructors && it.is_object_passed_on
        });
        let arguments: FxHashSet<u32> = (methods.map(|it| it.1).chain(of_timers))
            .chain(constructors.flat_map(|it| it.places_of_callee))
            .collect();
        if arguments.is_empty() {
            return;
        }
        let has_one = |callers: &[u32]| callers.iter().any(|it| arguments.contains(it));
        self.callees.retain(|it| !has_one(&it.callers));
        for it in &mut self.uses_of_exports {
            it.callers.take_if(|it| has_one(it));
        }
        let mut distrusted = FxHashSet::default();
        for index in 0..self.regions.len() {
            let region = &mut self.regions[index];
            let written_at = match (region.kind, region.only_call) {
                (RegionKind::FunctionRunInPlace, _) => region.range.start,
                (RegionKind::Function, Some(call)) => call.at,
                _ => continue,
            };
            if arguments.contains(&written_at) {
                (region.kind, region.only_call) = (RegionKind::Function, None);
                distrusted.insert(index as u32);
            }
        }
        for _ in 0..MAX_CALLERS_FOLLOWED {
            if distrusted.is_empty() {
                break;
            }
            let is_distrusted = |at| (self.scopes_around(at)).any(|it| distrusted.contains(&it.0));
            let functions = (0..).zip(&self.regions);
            let called = functions.filter(|it| {
                it.1.kind == RegionKind::Function
                    && (it.1.only_call).is_some_and(|call| is_distrusted(call.at))
            });
            let called = called.map(|it| it.0).collect();
            for index in replace(&mut distrusted, called) {
                self.forget_paces_in(self.regions[index as usize].range.clone());
            }
        }
    }

    pub(super) fn find_own_calls(&mut self, own_names: &FxHashSet<Atom>) {
        let calls = take(&mut self.calls_by_name).into_iter();
        let with_own_name = calls.filter(|it| own_names.contains(&it.1));
        self.own_calls.extend(with_own_name.map(|it| it.0));
        sort_by_offset(&mut self.own_calls, |&it| it);
    }

    /// At the call of a parameter that the program passes, or of a name that it gives to a function and no built-in has.
    pub(in crate::report) fn may_call_own_function(&self, offset: u32) -> bool {
        self.own_calls.binary_search(&offset).is_ok()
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
