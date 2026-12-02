use core::mem::{replace, take};
use core::ops::Range;

use bun_sema::bind::{Decl, Parent, PatParent};
use bun_sema::hir::{CallId, ExprId, ExprKind, FnId, PatId, PatKind, StmtKind};

use super::inputs::{Supplies, Trail};
use super::steps::{Change, Lists, Part, SimpleLoops};
use super::tree::{Node, Tree, Way};
use super::values::{
    ELEMENT, EntryKind, Key, METHODS_THAT_ADD, METHODS_THAT_KEEP_ELEMENTS, METHODS_THAT_ONLY_READ,
    Source, Tracer, Value, entries_of, may_stop_early, sort_entries,
};
use super::{Links, Outline, Region, RegionKind, Scope, last_token};
use crate::report::blocks::sort_by_offset;

pub(super) const MAX_CALLERS_FOLLOWED: usize = 8;
const MAX_LEVELS_LOOKED_AT: usize = 16;
const FUNCTIONS_THAT_RETURN_DATA: [&[u8]; 13] = [
    b"all",
    b"deserialize",
    b"entries",
    b"exec",
    b"fromEntries",
    b"json",
    b"keys",
    b"match",
    b"matchAll",
    b"parse",
    b"split",
    b"structuredClone",
    b"values",
];

/// How often an access gets to see the same value.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum Pace {
    Unknown,
    /// Each time the source is evaluated.
    Once,
    EachCall,
    /// A loop comes back to it.
    EachPass,
    /// The same, but what the loop calls or waits for may have changed it.
    EachPassAmongCalls,
}

/// The engine can move an access out of the loops that don't change the value, and only says if it's still in one.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) struct Paces {
    in_loop: Pace,
    out_of_loops: Pace,
}

impl Paces {
    const UNKNOWN: Paces = Paces {
        in_loop: Pace::Unknown,
        out_of_loops: Pace::Unknown,
    };

    pub(in crate::report) fn at_depth(self, loop_depth: u32) -> Pace {
        match loop_depth {
            0 => self.out_of_loops,
            _ => self.in_loop,
        }
    }

    fn take_value_for_unchanged(self) -> bool {
        [self.in_loop, self.out_of_loops]
            .iter()
            .any(|it| !matches!(it, Pace::Once | Pace::Unknown))
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum SourceKind {
    Unknown,
    Expression,
    Global,
    ObjectLiteral,
    /// Only the code that gets it can change it.
    Data,
    Import,
    ImportOfRuntime,
    /// The source is the function.
    Argument,
    /// The function is written where it's handed to other code.
    ArgumentOfCallback,
    /// The source is the name of the variable.
    SeenByEval,
}

pub(in crate::report) struct Reading {
    pub(super) reported_at: u32,
    /// Where the outermost value of `a.b[c].d` comes from.
    pub source: Range<u32>,
    pub source_kind: SourceKind,
    pub paces: Paces,
    /// The innermost loop that comes back to the value.
    pub pass: Option<Scope>,
    pub trail: Trail,
    /// The source may be evaluated again and lead to the same values.
    pub is_asked_for: bool,
    /// The trail has all that the value depends on.
    pub is_followed: bool,
    /// The call of `forEach()` or the like that passes the value on, and the paces since then.
    pub in_callback: Option<(u32, Paces)>,
    /// The call of `filter()` or the like that the value has gone through, and the paces since then.
    pub in_new_list: Option<(Range<u32>, Paces)>,
    /// The same for two accesses that take the same way from the same source.
    pub path: u64,
    pub part: Part,
    pub items: Items,
    pub key: Option<Key>,
    pub(super) change: Change,
}

/// What the code takes the elements of the list for.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum Items {
    Plain,
    Objects,
    /// Or the list is in such a list.
    Lists,
}

impl Reading {
    pub(in crate::report) fn is_at_changing_index(&self) -> bool {
        self.part == Part::ElementAtIndex && self.change == Change::InOwnLoop
    }

    fn forget_paces(&mut self) {
        (self.paces.in_loop, self.pass) = (Pace::Unknown, None);
        self.forget_paces_out_of_pass();
    }

    fn forget_paces_out_of_pass(&mut self) {
        self.paces.out_of_loops = Pace::Unknown;
        self.in_callback = self.in_callback.map(|it| (it.0, Paces::UNKNOWN));
        if let Some((_, paces)) = &mut self.in_new_list {
            *paces = Paces::UNKNOWN;
        }
    }
}

/// How much of what an access sees is made at a place.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum Share {
    All,
    OneAmongOthers,
    ManyAmongOthers,
    /// The access sees copies, but the `map()` that makes them is that of a list from the place.
    OnlyTheList {
        call_at: u32,
    },
    Unknown,
}

impl Tree<'_, '_> {
    pub(super) fn returns_data(&self, site: CallId) -> bool {
        let callee = self.callee(site);
        let name = (self.named_member(callee)).map_or_else(|| self.identifier(callee), |it| it.1);
        FUNCTIONS_THAT_RETURN_DATA.contains(&name) && self.function_at(callee).is_none()
            || self.is_blocking_function(callee)
    }

    /// `process.env.A` and the like.
    fn is_setting_of_process(&self, mut member: ExprId) -> bool {
        while let Some((object, name)) = self.named_member(member) {
            if matches!(self.global(object), b"Bun" | b"process") {
                return matches!(name, b"argv" | b"env");
            }
            member = object;
        }
        false
    }

    fn call_at(&self, value: ExprId) -> Option<CallId> {
        let mut value = self.hir.skip_type_assertions(value);
        if let ExprKind::Await(operand) = self.kind(value) {
            value = self.hir.skip_type_assertions(operand);
        }
        match self.kind(value) {
            ExprKind::Call(site) => Some(site),
            _ => None,
        }
    }

    /// The innermost one in the same loop or function.
    fn branch_around(&self, mut below: Node) -> Option<Range<u32>> {
        for (above, way) in self.ways_above(below).take(MAX_LEVELS_LOOKED_AT) {
            match way {
                Way::Always => below = above,
                Way::Repeatedly => return None,
                Way::Branch(_) | Way::Sometimes => return Some(self.range_of_branch(above, below)),
            }
        }
        None
    }

    /// As long as a call of an unknown function, or longer.
    fn may_take_long(&self, expression: ExprId) -> bool {
        match self.kind(expression) {
            ExprKind::Call(site) => {
                let callee = self.callee(site);
                !self.is_call_of_math(site)
                    && self.function_at(callee).is_none()
                    && self.global(callee) != b"Number"
                    && !matches!(self.named_member(callee), Some((_, b"push")))
            }
            ExprKind::New(site) => !self.global(self.callee(site)).is_empty(),
            _ => false,
        }
    }

    pub(super) fn may_run_other_code(&self, expression: ExprId) -> bool {
        let callee = match self.kind(expression) {
            ExprKind::Call(site) => self.callee(site),
            ExprKind::Await(_) | ExprKind::Yield { .. } => return true,
            ExprKind::New(_) | ExprKind::TaggedTemplate(_) => return true,
            _ => return false,
        };
        let only_computes = |(object, name): (ExprId, &[u8])| {
            self.global(object) == b"Math"
                || METHODS_THAT_ADD.contains(&name)
                || METHODS_THAT_KEEP_ELEMENTS.contains(&name)
                || METHODS_THAT_ONLY_READ.contains(&name)
        };
        !self.is_conversion(callee) && !self.named_member(callee).is_some_and(only_computes)
    }
}

impl Tracer<'_, '_, '_> {
    fn range_of_function(&self, function: FnId) -> Range<u32> {
        let scope = self.outline.scope_of(self.tree.hir[function].anchor);
        scope.map_or(0..0, |it| self.outline.regions[it.0 as usize].range.clone())
    }

    fn paces_of(&self, value: &Value, at: u32) -> Paces {
        self.paces_and_pass(value, at).0
    }

    fn paces_and_pass(&self, value: &Value, mut at: u32) -> (Paces, Option<Scope>) {
        let (hir, outline) = (self.tree.hir, self.outline);
        let made_at = match value.source {
            Source::Made(it) => Some(hir[it].pos),
            Source::Argument(it) => Some(hir[it].anchor),
            _ => None,
        };
        let once = match value.may_come_back || value.source == Source::Unknown {
            true => Pace::Unknown,
            false => Pace::Once,
        };
        let mut without_loops = Pace::Unknown;
        let (mut first_pass, mut pass_over_parts, mut repeats_around_function) =
            (None, None, false);
        let (mut is_among_calls, mut is_renewed, mut has_left_function) = (false, false, false);
        let (mut may_be_kept, mut may_be_kept_around_function) = (false, false);
        'callers: for _ in 0..MAX_CALLERS_FOLLOWED {
            without_loops = once;
            for (index, kind) in outline.scopes_around(at) {
                let region = &outline.regions[index as usize];
                if made_at.is_some_and(|it| outline.is_in_scope(it, Scope(index))) {
                    is_renewed |= region.may_be_in_loop;
                    break;
                }
                let renews = value.loops.contains(&index);
                if value.loops_that_may_keep_it.contains(&index) {
                    may_be_kept = true;
                    may_be_kept_around_function |= has_left_function;
                }
                has_left_function |= kind != RegionKind::Loop;
                match (kind, region.only_call) {
                    (RegionKind::FunctionRunInPlace, _) => {}
                    (RegionKind::Function, _) if renews || value.depends_on_this => {
                        without_loops = Pace::Unknown;
                        break;
                    }
                    (RegionKind::Function, Some(call)) => {
                        (at, without_loops) = (call.at, Pace::Unknown);
                        continue 'callers;
                    }
                    (RegionKind::Function, None) => {
                        without_loops = match self.may_change_between_calls(value, index) {
                            true => Pace::Unknown,
                            false => Pace::EachCall,
                        };
                        break;
                    }
                    _ if renews => is_renewed = true,
                    _ => {
                        first_pass.get_or_insert(Scope(index));
                        if is_renewed {
                            pass_over_parts.get_or_insert(Scope(index));
                        }
                        repeats_around_function |= has_left_function;
                        is_among_calls |= region.may_run_other_code;
                    }
                }
            }
            break;
        }
        let each_pass = match is_among_calls {
            true => Pace::EachPassAmongCalls,
            false => Pace::EachPass,
        };
        let unless_changed = |pace| match value.changes_out_of_sight && pace != Pace::Once {
            true => Pace::Unknown,
            false => pace,
        };
        let repeats_for_sure = pass_over_parts.is_some() || !is_renewed;
        let paces = Paces {
            in_loop: unless_changed(match (first_pass.is_some(), repeats_for_sure) {
                (false, _) if may_be_kept => Pace::Unknown,
                (false, _) => without_loops,
                (true, true) => each_pass,
                (true, false) => Pace::Unknown,
            }),
            out_of_loops: unless_changed(match repeats_around_function {
                true => each_pass,
                false if may_be_kept_around_function => Pace::Unknown,
                false => without_loops,
            }),
        };
        let pass = pass_over_parts.or(first_pass);
        (paces, pass.filter(|_| paces.take_value_for_unchanged()))
    }

    /// Nothing unless the code at `at` gets to see the same ones again.
    pub(super) fn paces_of_contents(&self, value: Value, at: u32) -> Option<Paces> {
        let contents = value.step(ELEMENT);
        let paces = self.paces_of(&contents, at);
        (paces.take_value_for_unchanged()).then(|| match contents.fields.is_empty() {
            true => paces,
            false => Paces::UNKNOWN,
        })
    }

    pub(super) fn source_of(&self, object: &Value) -> (Range<u32>, SourceKind) {
        let tree = self.tree;
        let kind_of = |source: ExprId| match tree.kind(source) {
            ExprKind::Object(_) => SourceKind::ObjectLiteral,
            ExprKind::Call(site) if tree.returns_data(site) => SourceKind::Data,
            ExprKind::Dot { .. } if tree.is_setting_of_process(source) => SourceKind::Data,
            _ if object.source == Source::Global(source) => SourceKind::Global,
            _ => SourceKind::Expression,
        };
        match object.source {
            Source::None | Source::Unknown => (0..0, SourceKind::Unknown),
            Source::SeenByEval(it) => (tree.hir[it].pos..tree.hir[it].end, SourceKind::SeenByEval),
            Source::Import => (0..0, SourceKind::Import),
            Source::ImportOfRuntime => (0..0, SourceKind::ImportOfRuntime),
            Source::Made(it) | Source::Global(it) => (tree.range(it), kind_of(it)),
            Source::Argument(it) if tree.is_handed_on(it) => {
                (self.range_of_function(it), SourceKind::ArgumentOfCallback)
            }
            Source::Argument(it) => (self.range_of_function(it), SourceKind::Argument),
        }
    }

    /// `object` has the keys of the access, but not its name.
    fn reading(&self, reported_at: u32, object: &Value, path: u64) -> Reading {
        let tree = self.tree;
        let (source, source_kind) = self.source_of(object);
        let in_callback = object.callback.map(|callback| {
            let argument = object.as_argument_of(callback);
            (callback.call_at, self.paces_of(&argument, reported_at))
        });
        let in_new_list = object.new_list.map(|list| {
            let part = object.as_part_of(list);
            (tree.range(list.call), self.paces_of(&part, reported_at))
        });
        let (paces, pass) = self.paces_and_pass(object, reported_at);
        let (trail, is_asked_for) = self.trail_of(object, reported_at);
        Reading {
            reported_at,
            source,
            source_kind,
            paces,
            pass,
            trail,
            is_asked_for,
            is_followed: match object.source {
                Source::Made(_) | Source::Import | Source::Argument(_) => self.links.is_in_program,
                Source::Unknown => object.depends_on_this && !object.may_come_back,
                _ => false,
            },
            in_callback,
            in_new_list,
            path,
            part: Part::Other,
            items: match object.is_in_inner_list {
                true => Items::Lists,
                false => Items::Plain,
            },
            key: self.key_that_leads_to(object, reported_at),
            change: Change::None,
        }
    }
}

impl Outline {
    pub(super) fn add_effects_of_calls(&mut self, tree: &Tree<'_, '_>) {
        for expression in tree.expressions() {
            if let ExprKind::Call(site) = tree.kind(expression)
                && tree.returns_data(site)
            {
                (self.makers_of_data).push(last_token(tree.hir, tree.callee(site)));
            }
            if let ExprKind::Call(site) = tree.kind(expression)
                && self.runs_loop(tree, site)
            {
                (self.calls_that_loop).push(last_token(tree.hir, tree.callee(site)));
            }
            if let ExprKind::Assign { target, value, .. } = tree.kind(expression)
                && let Some(site) = tree.call_at(value)
                && self.outlasts_scope(tree, target)
                && let Some(branch) = tree.branch_around(Node::Expr(value))
            {
                let at = last_token(tree.hir, tree.callee(site));
                self.occasional_calls.push((at, branch));
            }
            if let ExprKind::Array(elements) = tree.kind(expression)
                && elements.len() == 2
            {
                self.pairs.push(tree.hir[expression].pos);
            }
            if tree.may_take_long(expression) {
                self.mark_around(tree.hir[expression].pos, |it| &mut it.makes_long_call);
            }
            if let ExprKind::Await(_) = tree.kind(expression) {
                self.mark_around(tree.hir[expression].pos, |it| &mut it.awaits);
            }
            if tree.may_run_other_code(expression) {
                self.mark_around(tree.hir[expression].pos, |it| &mut it.may_run_other_code);
            }
        }
        for statement in tree.hir.stmts.iter() {
            if let StmtKind::ForOf {
                body,
                is_await: true,
                ..
            } = statement.kind
            {
                self.mark_around(tree.hir[body].start, |it| &mut it.awaits);
            }
        }
        sort_by_offset(&mut self.makers_of_data, |&it| it);
        sort_by_offset(&mut self.calls_that_loop, |&it| it);
        sort_by_offset(&mut self.occasional_calls, |it| it.0);
        sort_by_offset(&mut self.pairs, |&it| it);
    }

    fn outlasts_scope(&self, tree: &Tree<'_, '_>, target: ExprId) -> bool {
        let declarations = tree.symbol_of(target).map(|it| tree.bound.symbol(it).decls);
        match (declarations, self.scope_of(tree.hir[target].pos)) {
            (Some(&[Decl::Var(name) | Decl::Param(name), ..]), Some(scope)) => {
                !self.is_in_scope(tree.hir[name].pos, scope)
            }
            _ => true,
        }
    }

    pub(super) fn mark_around(&mut self, offset: u32, mark_of: fn(&mut Region) -> &mut bool) {
        let mut next = self.innermost_at(offset);
        while let Some(region) = next.map(|it| &mut self.regions[it as usize]) {
            next = region.parent;
            if region.kind == RegionKind::LoopEntry {
                next = next.and_then(|it| self.regions[it as usize].parent);
            } else if replace(mark_of(region), true) {
                break;
            }
        }
    }

    fn runs_loop(&self, tree: &Tree<'_, '_>, site: CallId) -> bool {
        let has_loop = |function: FnId| {
            let scope = self.scope_of(tree.hir[function].anchor);
            scope.is_some_and(|it| self.regions[it.0 as usize].has_loop)
        };
        // Many an object that is no list has a `find(key)`.
        let gets_function = |(_, method): (ExprId, &[u8])| {
            tree.argument(site, 0).is_none_or(|it| match tree.kind(it) {
                _ if tree.function_at(it).is_some() => true,
                ExprKind::Ident(_) | ExprKind::Dot { .. } | ExprKind::Call(_) => method != b"find",
                _ => false,
            })
        };
        tree.list_looped_over(site, 0).is_some_and(gets_function)
            || tree.function_at(tree.callee(site)).is_some_and(has_loop)
    }

    /// At the call of `reduce()` or the like, or of a function with a loop.
    pub(in crate::report) fn is_call_that_loops(&self, offset: u32) -> bool {
        self.calls_that_loop.binary_search(&offset).is_ok()
    }

    /// At the call of `forEach()` or the like, unless `filter()` or `map()` has just returned the list.
    pub(in crate::report) fn loops_over_older_list(&self, offset: u32) -> bool {
        (self
            .calls_on_older_lists
            .binary_search_by_key(&offset, |it| it.0))
        .is_ok()
    }

    /// The function that such a call gets.
    fn callback_at(&self, offset: u32) -> Option<&Region> {
        let calls = &self.calls_on_older_lists;
        let found = calls.binary_search_by_key(&offset, |it| it.0).ok()?;
        Some(&self.regions[calls[found].1?.0 as usize])
    }

    pub(in crate::report) fn end_of_callback(&self, offset: u32) -> Option<u32> {
        Some(self.callback_at(offset)?.range.end - 1)
    }

    pub(in crate::report) fn has_short_callback(&self, offset: u32) -> bool {
        (self.callback_at(offset)).is_some_and(|it| !it.makes_long_call)
    }

    /// At the bracket of `[key, value]`.
    pub(in crate::report) fn is_pair(&self, offset: u32) -> bool {
        self.pairs.binary_search(&offset).is_ok()
    }

    /// The code at `user` may run without the call, and get what an earlier one has returned.
    pub(in crate::report) fn is_result_kept_for(&self, call: u32, user: u32) -> bool {
        self.places_that_run(call).any(|at| {
            let found = self.occasional_calls.binary_search_by_key(&at, |it| it.0);
            found.is_ok_and(|it| {
                let branch = &self.occasional_calls[it].1;
                !(self.places_that_run(user)).any(|it| branch.contains(&it))
            })
        })
    }

    /// At the call of a function whose result only the caller has.
    pub(in crate::report) fn makes_data(&self, offset: u32) -> bool {
        self.makers_of_data.binary_search(&offset).is_ok()
    }

    pub(super) fn add_readings(&mut self, tree: &Tree<'_, '_>, links: &Links<'_>) {
        let hir = tree.hir;
        let mut tracer = Tracer::new(tree, self, links);
        tracer.find_touches();
        let (mut readings, mut relied_on) = (Vec::new(), Vec::new());
        let mut supplies = Supplies::default();
        let mut add =
            |reading: Reading, (value, member): (&Value, ExprId), tracer: &Tracer<'_, '_, '_>| {
                let in_callback = reading.in_callback.map(|it| it.1);
                let in_new_list = reading.in_new_list.as_ref().map(|it| it.1);
                if reading.paces.take_value_for_unchanged()
                    || in_callback.is_some_and(Paces::take_value_for_unchanged)
                    || in_new_list.is_some_and(Paces::take_value_for_unchanged)
                {
                    let pass = (reading.pass).filter(|_| self.renews_in_pass(value, &reading));
                    let fields = value.fields.iter();
                    relied_on.extend(fields.map(|&name| (reading.reported_at, name, pass)));
                }
                if links.is_in_program && self.scope_of(reading.reported_at).is_some() {
                    tracer.add_way_to((value, reading.reported_at), &mut supplies);
                    if member.is_some() {
                        let access = (value, member, reading.reported_at);
                        tracer.add_field_of_own_object(access, &mut supplies);
                    }
                }
                if reading.paces != Paces::UNKNOWN
                    || links.is_in_program
                        && (reading.trail != Trail::default() || !value.variables.is_empty())
                    || reading.source_kind != SourceKind::Unknown
                    || in_callback.is_some()
                    || in_new_list.is_some()
                    || reading.part != Part::Other
                    || reading.key.is_some()
                {
                    readings.push(reading);
                }
            };
        let (mut simple_loops, mut lists) = (SimpleLoops::new(&mut tracer), Lists::default());
        let mut calls_on_older_lists = Vec::new();

        for expression in tree.expressions() {
            if tree.bound.parent_of_expr(expression) == Parent::None {
                continue;
            }
            let Some((object, name)) = tree.member(expression) else {
                continue;
            };
            let at = last_token(hir, object);
            let mut part = Part::Other;
            let (mut value, step) = match tree.kind(expression) {
                ExprKind::Dot { name, .. } => (tracer.trace(object, 0), name.0.into()),
                ExprKind::Index { index, .. } => match tree.kind(index) {
                    ExprKind::String(name) => (tracer.trace(object, 0), name.0.into()),
                    _ => {
                        let (value, key) = tracer.object_and_key(object, index, 0);
                        part = self.part_of_element(&key, at);
                        if key.is_number && !key.loops.is_empty() {
                            lists.add(object, at, &mut tracer);
                            lists.add_inner_list(&value);
                            simple_loops.add_element(expression, index, &key, at);
                        } else {
                            lists.add_member(&value, b"");
                        }
                        (value, ELEMENT)
                    }
                },
                _ => continue,
            };
            let (result, is_called) =
                (value.clone().step(step), tree.call_of(expression).is_some());
            if step != ELEMENT {
                lists.add_member(&value, tree.text(name.clone()));
            }
            if tree.may_move_out_of_loop(expression) {
                let read = (at, Node::Expr(expression));
                part = simple_loops.part_of_field(&result, read, &mut tracer);
            }
            // A loop that steps through a list asks for its length.
            if tree.text(name.clone()) == b"length" {
                value.renew_in(self.scope_of(at).map(|it| it.0).as_slice());
            }
            if is_called && !name.is_empty() {
                if self.is_call_that_loops(name.start) && !may_stop_early(tree.text(name.clone())) {
                    value.take_as_whole();
                }
                if self.is_call_that_loops(name.start)
                    && let Some(site) = tree.call_of(expression)
                    && tree.has_list_method(site)
                    && !tracer.is_fresh_list(&value, at)
                {
                    let callback = tree.argument(site, 0).and_then(|it| tree.function_at(it));
                    let scope = callback.and_then(|it| self.scope_of(hir[it].anchor));
                    calls_on_older_lists.push((name.start, scope));
                }
                let reading = tracer.reading(name.start, &value, result.path);
                add(reading, (&value, ExprId::NONE), &tracer);
            }
            let reading = Reading {
                part,
                change: self.change_of(&result, at),
                ..tracer.reading(at, &value, result.path)
            };
            add(reading, (&value, expression), &tracer);
        }
        for pattern in (0..hir.pats.len() as u32).map(PatId) {
            let PatKind::Object(properties) = hir[pattern].kind else {
                continue;
            };
            let value = tracer.bound_to(pattern, 0);
            lists.add_member(&value, b"");
            let declaration = match tree.root_of_pattern(pattern) {
                PatParent::Var(it) => tree.bound.var_stmt[it.idx()].some().map(Node::Stmt),
                _ => None,
            };
            for property in properties.iter() {
                let (result, at) = (tracer.property_of(pattern, property, 0), hir[property].pos);
                let part = declaration
                    .map(|it| simple_loops.part_of_field(&result, (at, it), &mut tracer));
                let reading = Reading {
                    part: part.unwrap_or(Part::Other),
                    change: self.change_of(&result, at),
                    ..tracer.reading(at, &value, result.path)
                };
                add(reading, (&value, ExprId::NONE), &tracer);
            }
        }
        for statement in tree.statements() {
            if let StmtKind::ForOf { left, expr, .. } = hir[statement].kind {
                let (value, at) = (tracer.next_in(statement, 0), hir[statement].start);
                if value.is_element() {
                    lists.add(expr, at, &mut tracer);
                    lists.add_inner_list(&tracer.trace(expr, 0));
                }
                let reading = Reading {
                    part: match value.is_element() && !tree.has_pattern(left) {
                        true => Part::NextElement,
                        false => Part::Other,
                    },
                    change: Change::InOwnLoop,
                    ..tracer.reading(at, &value, value.path)
                };
                add(reading, (&value, ExprId::NONE), &tracer);
            }
        }
        for reading in &mut readings {
            simple_loops.mark(reading);
            lists.mark(reading, self);
        }

        let (handovers, relays, fields_of_literals) = match links.is_in_program {
            true => tracer.find_handovers(links),
            false => Default::default(),
        };
        let of_fields = take(&mut tracer.touches.of_fields);
        let changed_fields = of_fields.names().collect();
        let mut operands = tracer.find_operands(&simple_loops, &readings, &changed_fields);
        let additions = (links.is_in_program).then(|| tracer.find_additions());
        let (scopes, names_called_by_loops) = tracer.find_scopes_that_run_loops(&changed_fields);
        let calls_of_bound_functions = tracer.find_calls_of_bound_functions();
        let work_on_bigints = tracer.find_work_on_bigints();
        let loops_that_yield = tracer.find_loops_that_yield(&changed_fields);
        let (changes, (supplies, loans)) = match links.is_in_program {
            true => (
                tracer.find_changes(&mut supplies),
                tracer.find_supplies(supplies),
            ),
            false => Default::default(),
        };
        let (functions_that_store, functions_that_fill) = match links.is_in_program {
            true => Default::default(),
            false => (
                tracer.find_names_of_functions_that_store(),
                tracer.find_names_of_functions_that_fill(),
            ),
        };
        let suppliers_of_results = tracer.find_suppliers_of_results();
        let mut entries = tracer.entries;
        self.add_scopes_that_run_loops(tree, &scopes);
        self.names_called_by_loops = names_called_by_loops;
        (self.changes, self.supplies, self.loans) = (changes, supplies, loans);
        self.suppliers_of_results = suppliers_of_results;
        self.names_of_functions_that_store = functions_that_store;
        self.names_of_functions_that_fill = functions_that_fill;
        self.calls_of_bound_functions = calls_of_bound_functions;
        self.generators = loops_that_yield.iter().map(|it| it.1).collect();
        sort_by_offset(&mut self.generators, |&it| it);
        (self.work_on_bigints, self.loops_that_yield) = (work_on_bigints, loops_that_yield);
        sort_by_offset(&mut calls_on_older_lists, |it| it.0);
        self.calls_on_older_lists = calls_on_older_lists;
        sort_entries(&mut entries);
        entries.shrink_to_fit();
        (self.handovers, self.relays) = (handovers, relays);
        self.fields_of_literals = fields_of_literals;
        readings.shrink_to_fit();
        self.readings_by_offset = sort_by_offset(&mut readings, |it| it.reported_at);
        self.operands_by_offset = sort_by_offset(&mut operands, |it| it.reported_at);
        (self.operands, self.additions) = (operands, additions.unwrap_or_default());
        let relied_on = relied_on.into_iter();
        self.fields_relied_on = (relied_on.map(|it| of_fields.reliance(it, self))).collect();
        self.changed_fields = of_fields.into_times();
        (self.readings, self.entries) = (readings, entries);
    }

    /// An inner loop takes the value apart.
    fn renews_in_pass(&self, value: &Value, reading: &Reading) -> bool {
        let scopes = self.scopes_around(reading.reported_at).map(|it| it.0);
        let mut inside = scopes.take_while(|&it| Some(Scope(it)) != reading.pass);
        inside.any(|it| value.loops.contains(&it))
    }

    pub(super) fn forget_paces_at(&mut self, offset: u32, keeps_pass: bool) {
        let found = (self.readings_by_offset).at(&self.readings, offset, |it| it.reported_at);
        (self.readings[found].iter_mut()).for_each(match keeps_pass {
            true => Reading::forget_paces_out_of_pass,
            false => Reading::forget_paces,
        });
    }

    /// Of the values that come from outside the function.
    pub(super) fn forget_paces_in(&mut self, function: Range<u32>) {
        let first = (self.readings).partition_point(|it| it.reported_at < function.start);
        let inside = self.readings[first..].iter_mut();
        let inside = inside.take_while(|it| it.reported_at < function.end);
        (inside.filter(|it| !function.contains(&it.source.start))).for_each(Reading::forget_paces);
    }

    pub(in crate::report) fn reading_at(&self, offset: u32) -> Option<&Reading> {
        let find = |offset| {
            let found = (self.readings_by_offset).at(&self.readings, offset, |it| it.reported_at);
            self.readings[found].first()
        };
        find(offset).or_else(|| match self.around(offset).next()? {
            (index, RegionKind::LoopHead(_)) => find(self.regions[index as usize].range.start),
            _ => None,
        })
    }

    pub(in crate::report) fn reading_at_head_of(&self, scope: Scope) -> Option<&Reading> {
        let reading = self.reading_at(self.regions[scope.0 as usize].range.start);
        reading.filter(|it| it.part == Part::NextElement)
    }

    pub(in crate::report) fn share_of(&self, place: u32, source: &Range<u32>) -> Share {
        use EntryKind::{Again, InElement, MappedList, PartOfEntry};
        let entries = entries_of(&self.entries, source.clone());
        let is_value = |kind| !matches!(kind, InElement | MappedList { .. } | PartOfEntry);
        let values = entries.iter().filter(|it| is_value(it.kind)).count();
        let feeds_itself = || (entries.iter()).any(|it| matches!(it.kind, Again | PartOfEntry));
        let Some(entry) = entries.iter().find(|it| it.value.contains(&place)) else {
            return match values == 0 && source.contains(&place) {
                true => Share::All,
                false => Share::Unknown,
            };
        };
        match entry.kind {
            MappedList { call_at, copies } if copies => Share::OnlyTheList { call_at },
            MappedList { .. } => Share::All,
            InElement if entry.is_repeated => Share::ManyAmongOthers,
            InElement => Share::Unknown,
            _ if values == 1 => Share::All,
            _ if entry.is_repeated || feeds_itself() => Share::ManyAmongOthers,
            _ => Share::OneAmongOthers,
        }
    }

    /// If what is made at the place gets into the source more than once, or into many like it.
    pub(in crate::report) fn paces_of_entry(
        &self,
        place: u32,
        source: &Range<u32>,
    ) -> Option<Paces> {
        let entries = entries_of(&self.entries, source.clone());
        entries.iter().find(|it| it.value.contains(&place))?.again
    }

    /// The code puts values into the source.
    pub(in crate::report) fn fills(&self, source: &Range<u32>) -> bool {
        let entries = entries_of(&self.entries, source.clone());
        (entries.iter()).any(|it| !matches!(it.kind, EntryKind::MappedList { .. }))
    }

    pub(in crate::report) fn sees_object_literals(&self, reading: &Reading) -> bool {
        let entries = entries_of(&self.entries, reading.source.clone()).iter();
        let mut entries = (entries.filter(|it| it.kind != EntryKind::InElement)).peekable();
        reading.source_kind == SourceKind::ObjectLiteral
            || entries.peek().is_some() && entries.all(|it| it.kind == EntryKind::ObjectLiteral)
    }
}
