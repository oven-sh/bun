use core::ops::Range;

use bun_sema::atom::Atom;
use bun_sema::bind::Parent;
use bun_sema::hir::{
    CallId, ExprId, ExprKind, FnId, FnKind, MemberKind, PatId, PatKind, PropKey, PropKind,
    StmtKind, UnOp,
};
use rustc_hash::FxHashSet;

use super::tree::Tree;
use super::values::{
    ELEMENT, EntryKind, METHODS_THAT_ADD, METHODS_THAT_KEEP_ELEMENTS, METHODS_THAT_ONLY_READ,
    METHODS_THAT_REARRANGE, Source, Tracer, Value, entries_of, sort_entries,
};
use super::{Links, Outline, RegionKind, Scope, last_token};
use crate::report::blocks::sort_by_offset;

const MAX_CALLERS_FOLLOWED: usize = 8;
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
    /// An inner loop steps to another value, and an outer one starts it again.
    pub steps_through_again: bool,
}

impl Paces {
    const UNKNOWN: Paces = Paces {
        in_loop: Pace::Unknown,
        out_of_loops: Pace::Unknown,
        steps_through_again: false,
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
    /// The source is the function.
    Argument,
    /// The function is written where it's handed to other code.
    ArgumentOfCallback,
}

pub(in crate::report) struct Reading {
    reported_at: u32,
    /// Where the outermost value of `a.b[c].d` comes from.
    pub source: Range<u32>,
    pub source_kind: SourceKind,
    pub paces: Paces,
    /// The call of `forEach()` or the like that passes the value on, and the paces since then.
    pub in_callback: Option<(u32, Paces)>,
    /// The call of `filter()` or the like that the value has gone through, and the paces since then.
    pub in_new_list: Option<(Range<u32>, Paces)>,
    /// The same for two accesses that take the same way from the same source.
    pub path: u64,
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
    fn returns_data(&self, site: CallId) -> bool {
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

    fn may_run_other_code(&self, expression: ExprId) -> bool {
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

    fn paces_of(&self, value: &Value, mut at: u32) -> Paces {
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
        let (mut repeats, mut repeats_for_sure, mut repeats_around_function) =
            (false, false, false);
        let (mut is_among_calls, mut is_renewed, mut has_left_function) = (false, false, false);
        'callers: for _ in 0..MAX_CALLERS_FOLLOWED {
            without_loops = once;
            for (index, kind) in outline.scopes_around(at) {
                let region = &outline.regions[index as usize];
                if made_at.is_some_and(|it| outline.is_in_scope(it, Scope(index))) {
                    is_renewed |= region.may_be_in_loop;
                    break;
                }
                let renews = value.loops.contains(&index);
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
                        without_loops = Pace::EachCall;
                        break;
                    }
                    _ if renews => is_renewed = true,
                    _ => {
                        repeats = true;
                        repeats_for_sure |= is_renewed;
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
        Paces {
            in_loop: unless_changed(match (repeats, repeats_for_sure || !is_renewed) {
                (false, _) => without_loops,
                (true, true) => each_pass,
                (true, false) => Pace::Unknown,
            }),
            out_of_loops: unless_changed(match repeats_around_function {
                true => each_pass,
                false => without_loops,
            }),
            steps_through_again: repeats_for_sure,
        }
    }

    /// `object` has the keys of the access, but not its name.
    fn reading(&self, reported_at: u32, object: &Value, path: u64) -> Reading {
        let tree = self.tree;
        let kind_of = |source: ExprId| match tree.kind(source) {
            ExprKind::Object(_) => SourceKind::ObjectLiteral,
            ExprKind::Call(site) if tree.returns_data(site) => SourceKind::Data,
            ExprKind::Dot { .. } if tree.is_setting_of_process(source) => SourceKind::Data,
            _ if object.source == Source::Global(source) => SourceKind::Global,
            _ => SourceKind::Expression,
        };
        let (source, source_kind) = match object.source {
            Source::None | Source::Unknown => (0..0, SourceKind::Unknown),
            Source::Import => (0..0, SourceKind::Import),
            Source::Made(it) | Source::Global(it) => (tree.range(it), kind_of(it)),
            Source::Argument(it) if tree.is_handed_on(it) => {
                (self.range_of_function(it), SourceKind::ArgumentOfCallback)
            }
            Source::Argument(it) => (self.range_of_function(it), SourceKind::Argument),
        };
        let in_callback = object.callback.map(|callback| {
            let argument = object.as_argument_of(callback);
            (callback.call_at, self.paces_of(&argument, reported_at))
        });
        let in_new_list = object.new_list.map(|list| {
            let part = object.as_part_of(list);
            (tree.range(list.call), self.paces_of(&part, reported_at))
        });
        Reading {
            reported_at,
            source,
            source_kind,
            paces: self.paces_of(object, reported_at),
            in_callback,
            in_new_list,
            path,
        }
    }
}

/// The names of fields that get another value while the program runs.
fn find_changed_fields(tree: &Tree<'_, '_>, outline: &Outline) -> Vec<Atom> {
    use UnOp::{Delete, PostDec, PostInc, PreDec, PreInc};
    let hir = tree.hir;
    let mut changed = FxHashSet::default();
    for expression in tree.expressions() {
        let target = match tree.kind(expression) {
            ExprKind::Assign { target, .. } => target,
            ExprKind::Unary {
                op: Delete | PostDec | PostInc | PreDec | PreInc,
                operand,
            } => operand,
            ExprKind::Call(site) => match tree.named_member(tree.callee(site)) {
                Some((list, name))
                    if METHODS_THAT_ADD.contains(&name)
                        || METHODS_THAT_REARRANGE.contains(&name) =>
                {
                    list
                }
                _ => continue,
            },
            _ => continue,
        };
        let mut target = hir.skip_type_assertions(target);
        while let ExprKind::Index { obj, .. } = tree.kind(target) {
            target = hir.skip_type_assertions(obj);
        }
        let ExprKind::Dot { obj, name, .. } = tree.kind(target) else {
            continue;
        };
        let sets_up_instance = || {
            matches!(tree.kind(obj), ExprKind::This)
                && (tree.function_around(target))
                    .is_some_and(|it| hir[it].kind == FnKind::Constructor)
        };
        let mut scopes = outline.scopes_around(hir[target].pos);
        if !changed.contains(&name)
            && scopes.any(|it| it.1 != RegionKind::FunctionRunInPlace)
            && !sets_up_instance()
        {
            changed.insert(name);
        }
    }
    let members = hir
        .members
        .iter()
        .filter(|it| it.kind == MemberKind::Getter);
    let properties = hir.props.iter().filter(|it| it.kind == PropKind::Getter);
    for key in members.map(|it| it.key).chain(properties.map(|it| it.key)) {
        if let PropKey::Name(name) | PropKey::Private(name) = key {
            changed.insert(name);
        }
    }
    changed.into_iter().collect()
}

impl Outline {
    pub(super) fn add_effects_of_calls(&mut self, tree: &Tree<'_, '_>) {
        for expression in tree.expressions() {
            if let ExprKind::Call(site) = tree.kind(expression)
                && tree.returns_data(site)
            {
                (self.makers_of_data).push(last_token(tree.hir, tree.callee(site)));
            }
            if !tree.may_run_other_code(expression) {
                continue;
            }
            let mut next = self.around(tree.hir[expression].pos).next().map(|it| it.0);
            while let Some(region) = next.map(|it| &mut self.regions[it as usize])
                && !region.may_run_other_code
            {
                region.may_run_other_code = true;
                next = region.parent;
            }
        }
        sort_by_offset(&mut self.makers_of_data, |&it| it);
    }

    /// At the call of a function whose result only the caller has.
    pub(in crate::report) fn makes_data(&self, offset: u32) -> bool {
        self.makers_of_data.binary_search(&offset).is_ok()
    }

    pub(super) fn add_readings(&mut self, tree: &Tree<'_, '_>, links: &Links<'_>) {
        let hir = tree.hir;
        let mut tracer = Tracer::new(tree, self);
        let (mut readings, mut relied_on) = (Vec::new(), Vec::new());
        let mut add = |reading: Reading, fields: &[Atom]| {
            let in_callback = reading.in_callback.map(|it| it.1);
            let in_new_list = reading.in_new_list.as_ref().map(|it| it.1);
            if reading.paces.take_value_for_unchanged()
                || in_callback.is_some_and(Paces::take_value_for_unchanged)
                || in_new_list.is_some_and(Paces::take_value_for_unchanged)
            {
                relied_on.extend(fields.iter().map(|&name| (reading.reported_at, name)));
            }
            if reading.paces != Paces::UNKNOWN
                || reading.source_kind != SourceKind::Unknown
                || in_callback.is_some()
                || in_new_list.is_some()
            {
                readings.push(reading);
            }
        };

        for expression in tree.expressions() {
            if tree.bound.parent_of_expr(expression) == Parent::None {
                continue;
            }
            let Some((object, name)) = tree.member(expression) else {
                continue;
            };
            let mut value = tracer.trace(object, 0);
            let at = last_token(hir, object);
            let step = match tree.kind(expression) {
                ExprKind::Dot { name, .. } => name.0.into(),
                ExprKind::Index { index, .. } => match tree.kind(index) {
                    ExprKind::String(name) => name.0.into(),
                    _ => {
                        value.vary_with(&tracer.trace(index, 0).into_key());
                        ELEMENT
                    }
                },
                _ => continue,
            };
            // A loop that steps through a list asks for its length.
            if tree.text(name.clone()) == b"length" {
                value.loops.extend(self.scope_of(at).map(|it| it.0));
            }
            let path = value.clone().step(step).path;
            if tree.call_of(expression).is_some() && !name.is_empty() {
                add(tracer.reading(name.start, &value, path), &value.fields);
            }
            add(tracer.reading(at, &value, path), &value.fields);
        }
        for pattern in (0..hir.pats.len() as u32).map(PatId) {
            let PatKind::Object(properties) = hir[pattern].kind else {
                continue;
            };
            let value = tracer.bound_to(pattern, 0);
            for property in properties.iter() {
                let path = tracer.property_of(pattern, property, 0).path;
                add(
                    tracer.reading(hir[property].pos, &value, path),
                    &value.fields,
                );
            }
        }
        for statement in tree.statements() {
            if let StmtKind::ForOf { .. } = hir[statement].kind {
                let value = tracer.next_in(statement, 0);
                let reading = tracer.reading(hir[statement].start, &value, value.path);
                add(reading, &value.fields);
            }
        }

        let (handovers, relays, fields_of_literals) = match links.is_in_program {
            true => tracer.find_handovers(links),
            false => Default::default(),
        };
        let mut entries = tracer.entries;
        sort_entries(&mut entries);
        entries.shrink_to_fit();
        (self.handovers, self.relays) = (handovers, relays);
        self.fields_of_literals = fields_of_literals;
        readings.shrink_to_fit();
        self.readings_by_offset = sort_by_offset(&mut readings, |it| it.reported_at);
        self.changed_fields = find_changed_fields(tree, self);
        (self.readings, self.entries, self.fields_relied_on) = (readings, entries, relied_on);
    }

    pub(super) fn distrust_fields(&mut self, changed: &FxHashSet<Atom>) {
        for (at, name) in core::mem::take(&mut self.fields_relied_on) {
            if changed.contains(&name) {
                let found = (self.readings_by_offset).at(&self.readings, at, |it| it.reported_at);
                for reading in &mut self.readings[found] {
                    reading.paces = Paces::UNKNOWN;
                    reading.in_callback = reading.in_callback.map(|it| (it.0, Paces::UNKNOWN));
                    if let Some((_, paces)) = &mut reading.in_new_list {
                        *paces = Paces::UNKNOWN;
                    }
                }
            }
        }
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

    pub(in crate::report) fn share_of(&self, place: u32, reading: &Reading) -> Share {
        let entries = entries_of(&self.entries, reading.source.clone());
        let is_value = |kind| !matches!(kind, EntryKind::MappedList { .. });
        let values = entries.iter().filter(|it| is_value(it.kind)).count();
        let Some(entry) = entries.iter().find(|it| it.value.contains(&place)) else {
            return match values == 0 && reading.source.contains(&place) {
                true => Share::All,
                false => Share::Unknown,
            };
        };
        match entry.kind {
            EntryKind::MappedList { call_at, copies } if copies => Share::OnlyTheList { call_at },
            EntryKind::MappedList { .. } => Share::All,
            _ if values == 1 => Share::All,
            _ if entry.is_repeated => Share::ManyAmongOthers,
            _ => Share::OneAmongOthers,
        }
    }

    /// The code puts values into the source.
    pub(in crate::report) fn fills_source_of(&self, reading: &Reading) -> bool {
        let entries = entries_of(&self.entries, reading.source.clone());
        (entries.iter()).any(|it| !matches!(it.kind, EntryKind::MappedList { .. }))
    }

    pub(in crate::report) fn sees_object_literals(&self, reading: &Reading) -> bool {
        let entries = entries_of(&self.entries, reading.source.clone());
        reading.source_kind == SourceKind::ObjectLiteral
            || !entries.is_empty() && (entries.iter()).all(|it| it.kind == EntryKind::ObjectLiteral)
    }
}
