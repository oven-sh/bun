//! Where each `bool` of the workspace gets its value from, and what it decides.

mod arms;
pub mod names;
mod results;
mod scan;

use crate::ir::*;
use crate::{FastMap, FastSet, FieldId, Patterns, World};

pub use arms::Atom;

/// A declaration that holds a `bool`, alone or inside an `Option`, a `Result` or a cell.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Slot {
    Field(FieldId),
    /// Of the trait's method, for a method that implements one.
    Param(Def, Local),
    /// What a `&mut bool` parameter is set to.
    Out(Def, Local),
    Return(Def),
    /// An item of the tuple that the function returns.
    ReturnItem(Def, u32),
    Capture(Def, u32),
    Variable(Def, Local),
}

/// A test of which variant an enum has. A side is named if it stands for one variant.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Test {
    pub adt: Def,
    pub yes: Option<u32>,
    pub no: Option<u32>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Source {
    Literal(bool),
    Default,
    Test(Test, Span),
    Slot {
        slot: Slot,
        negated: bool,
    },
    /// `&&`, `||` and what amounts to them.
    Logic,
    /// A const parameter, which cannot be an enum.
    Generic,
    Computed,
}

#[derive(Clone, Debug)]
pub enum Use {
    /// The two arms do the same, but for what these name when it is true and when it is false.
    Picks(Vec<[Atom; 2]>),
    /// Each arm has work of its own.
    Forks,
    /// One arm does nothing, or never ends.
    Skips,
    /// Part of a larger condition.
    Logic,
    /// Compared with another `bool`.
    Compared,
    Number,
    /// Handed to code that is not followed.
    Escapes,
    /// An `Option<bool>` is tested for one of its three values.
    Is(Option<bool>),
    /// A caller reads the rest of the tuple only after a branch on this item.
    Governs,
    /// A caller reads the rest of the tuple whatever this item is.
    Accompanies,
    /// A caller returns the tuple as it is.
    Returned,
    /// The caller lends a variable that it declared for this call.
    Fresh,
}

/// Code that knows the value.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Known {
    /// An arm of a branch on it.
    Arm,
    /// The function, or the case of a test, that gives a literal to a call or a constructor.
    Writer,
}

pub struct Named {
    pub value: bool,
    pub by: Known,
    pub atoms: Vec<Atom>,
    pub at: Span,
}

#[derive(Default)]
pub struct Facts {
    /// For an item of a tuple, what the first caller calls it.
    pub name: Sym,
    pub span: Span,
    pub ty: Ty,
    pub sources: Vec<(Source, Span)>,
    pub uses: Vec<(Use, Span)>,
    pub named: Vec<Named>,
    /// The slots that get their value from this one, and whether they negate it.
    pub copies: Vec<(Slot, bool)>,
    /// It is assigned to after it has its first value.
    pub changes: bool,
    /// Code that the workspace does not write decides the type.
    pub is_dictated: bool,
}

/// What all the ways to or from a slot end in.
#[derive(Clone, Copy, PartialEq, Default)]
pub struct Ends {
    pub literals: [bool; 2],
    pub test: Option<(Test, Span)>,
    pub other: bool,
}

pub struct Bools {
    pub slots: FastMap<Slot, Facts>,
    /// The enums of two variants without fields that the code of each file has values of.
    pub enums_in: FastMap<Sym, FastSet<Def>>,
    /// A crate, and a crate of which it names an item.
    refers: FastSet<(Sym, Sym)>,
}

impl Test {
    fn negated(self, by: bool) -> Test {
        let (yes, no) = if by {
            (self.no, self.yes)
        } else {
            (self.yes, self.no)
        };
        Test { yes, no, ..self }
    }
}

impl Source {
    fn negated(self, by: bool) -> Source {
        match self {
            Source::Literal(value) => Source::Literal(value != by),
            Source::Test(test, at) => Source::Test(test.negated(by), at),
            Source::Slot { slot, negated } => Source::Slot {
                slot,
                negated: negated != by,
            },
            Source::Default if by => Source::Literal(true),
            other => other,
        }
    }

    pub fn slot(self) -> Option<Slot> {
        match self {
            Source::Slot { slot, .. } => Some(slot),
            _ => None,
        }
    }
}

impl Ends {
    const OTHER: Ends = Ends {
        literals: [false; 2],
        test: None,
        other: true,
    };

    fn test(test: Test, at: Span) -> Ends {
        Ends {
            test: Some((test, at)),
            ..Ends::default()
        }
    }

    fn join(self, with: Ends, negated: bool) -> Ends {
        let [no, yes] = with.literals;
        let [no, yes] = if negated { [yes, no] } else { [no, yes] };
        let test = with.test.map(|(test, at)| (test.negated(negated), at));
        Ends {
            literals: [self.literals[0] || no, self.literals[1] || yes],
            other: self.other || with.other || self.test.zip(test).is_some_and(|(a, b)| a.0 != b.0),
            test: self.test.or(test),
        }
    }

    /// The one test that they end in, besides literals.
    pub fn only_test(self) -> Option<(Test, Span)> {
        self.test.filter(|_| !self.other)
    }

    pub fn are_both_literals(self) -> bool {
        self.literals == [true; 2] && self.test.is_none() && !self.other
    }
}

impl World {
    /// `include!` brought it in from outside the source tree.
    pub(crate) fn is_generated(&self, def: Def) -> bool {
        let info = self.def(def);
        info.flags.has(DefFlags::INCLUDED)
            && std::path::Path::new(self.str(info.span.file)).is_absolute()
    }

    /// The variants of an enum of the workspace that is as big as a `bool`.
    pub(crate) fn two_variants(&self, def: Def) -> Option<[&Variant; 2]> {
        match &*self.adt(def).filter(|_| self.is_member(def))?.variants {
            [a, b] if a.fields.is_empty() && b.fields.is_empty() => Some([a, b]),
            _ => None,
        }
    }
}

impl Slot {
    pub fn owner(self) -> Def {
        match self {
            Slot::Field(id) => id.adt,
            Slot::Param(def, _)
            | Slot::Out(def, _)
            | Slot::Return(def)
            | Slot::ReturnItem(def, _)
            | Slot::Capture(def, _)
            | Slot::Variable(def, _) => def,
        }
    }

    /// Whether it only takes a value from one line of a function to another.
    pub fn is_local(self) -> bool {
        matches!(self, Slot::Variable(..) | Slot::Capture(..))
    }
}

impl Bools {
    /// Whether the code around `from` can name `item`.
    pub fn knows(&self, world: &World, from: Def, item: Def) -> bool {
        let crates = (world.def(from).krate, world.def(item).krate);
        crates.0 == crates.1 || self.refers.contains(&crates)
    }

    pub fn new(world: &World, cells: &Patterns) -> Bools {
        let cells = cells.find(world);
        let mut all = Bools {
            slots: FastMap::default(),
            enums_in: FastMap::default(),
            refers: FastSet::default(),
        };
        let mut values = FastSet::default();
        for found in world.each_body(|func, body| scan::scan(world, &cells, func, body)) {
            values.extend(found.values.iter().copied());
            all.add(found);
        }
        for adt in world.adts().filter(|it| world.is_member(it.def)) {
            let mut named = vec![adt.def];
            for field in adt.variants.iter().flat_map(|it| &it.fields) {
                scan::types_in(world, field.ty, &mut named);
            }
            let info = world.def(adt.def);
            let crates = named.iter().map(|&it| (info.krate, world.def(it).krate));
            all.refers.extend(crates);
            named.retain(|&it| world.two_variants(it).is_some());
            all.enums_in
                .entry(info.span.file)
                .or_default()
                .extend(named);
        }
        for (&slot, facts) in &mut all.slots {
            declare(world, slot, facts, &values);
        }
        let is_item = |it| matches!(it, Slot::ReturnItem(..));
        let items = all.slots.keys().copied().filter(|&it| is_item(it));
        let name = |item| {
            let takers = all.downstream(item, is_item).into_iter();
            Some((
                item,
                takers
                    .filter(|it| it.0.is_local())
                    .min_by_key(|it| it.0)?
                    .1
                    .name,
            ))
        };
        for (item, name) in Vec::from_iter(items.filter_map(name)) {
            all.slots.entry(item).or_default().name = name;
        }
        all
    }

    fn add(&mut self, found: scan::Found) {
        for (slot, name, span, ty) in found.declared {
            let facts = self.slots.entry(slot).or_default();
            if facts.name == Sym::default() {
                (facts.name, facts.span, facts.ty) = (name, span, ty);
            }
        }
        for (to, source, span) in found.writes {
            if let Source::Slot { slot, negated } = source {
                if slot == to {
                    continue;
                }
                let copies = &mut self.slots.entry(slot).or_default().copies;
                copies.push((to, negated));
            }
            let facts = self.slots.entry(to).or_default();
            facts.sources.push((source, span));
            facts.is_dictated |=
                found.is_generated && matches!(to, Slot::Param(..) | Slot::Out(..));
        }
        for slot in found.changed {
            self.slots.entry(slot).or_default().changes = true;
        }
        for (slot, how, span) in found.uses {
            self.slots.entry(slot).or_default().uses.push((how, span));
        }
        for (slot, named) in found.named {
            self.slots.entry(slot).or_default().named.push(named);
        }
        self.enums_in
            .entry(found.file)
            .or_default()
            .extend(found.enums);
        self.refers.extend(found.refers);
    }

    /// What gives each slot its value, through all copies.
    pub fn origins(&self) -> FastMap<Slot, Ends> {
        let own = |slot, facts: &Facts| {
            let is_returned = matches!(slot, Slot::Return(_) | Slot::ReturnItem(..));
            let start = match facts.sources.is_empty() || facts.is_dictated && !is_returned {
                true => Ends::OTHER,
                false => Ends::default(),
            };
            let literal = Ends {
                literals: [true, false],
                ..Ends::default()
            };
            (facts.sources.iter()).fold(start, |all, it| match it.0 {
                Source::Literal(value) => all.join(literal, value),
                Source::Default => all.join(literal, false),
                Source::Test(test, at) => all.join(Ends::test(test, at), false),
                Source::Slot { .. } => all,
                Source::Logic | Source::Generic | Source::Computed => all.join(Ends::OTHER, false),
            })
        };
        self.spread(own, |facts| facts.copies.clone())
    }

    /// The variants that each slot picks between, through all copies.
    pub fn fates(&self) -> FastMap<Slot, Ends> {
        let own = |_, facts: &Facts| {
            let start = if facts.is_dictated {
                Ends::OTHER
            } else {
                Ends::default()
            };
            (facts.uses.iter()).fold(start, |all, (how, at)| match how {
                Use::Picks(picks) => match picks[..] {
                    [[Atom::Variant(adt, yes), Atom::Variant(other, no)]] if adt == other => {
                        let (yes, no) = (Some(yes), Some(no));
                        all.join(Ends::test(Test { adt, yes, no }, *at), false)
                    }
                    _ => all.join(Ends::OTHER, false),
                },
                _ => all.join(Ends::OTHER, false),
            })
        };
        let sources = |facts: &Facts| {
            let slots = facts.sources.iter().filter_map(|it| match it.0 {
                Source::Slot { slot, negated } => Some((slot, negated)),
                _ => None,
            });
            slots.collect()
        };
        self.spread(own, sources)
    }

    fn spread(
        &self,
        own: impl Fn(Slot, &Facts) -> Ends,
        next: impl Fn(&Facts) -> Vec<(Slot, bool)>,
    ) -> FastMap<Slot, Ends> {
        let each = self.slots.iter().map(|(&slot, it)| (slot, own(slot, it)));
        let mut ends: FastMap<Slot, Ends> = each.collect();
        let mut queue: Vec<Slot> = ends.keys().copied().collect();
        while let Some(from) = queue.pop() {
            let (Some(&known), Some(facts)) = (ends.get(&from), self.slots.get(&from)) else {
                continue;
            };
            for (to, negated) in next(facts) {
                let old = ends.entry(to).or_default();
                let new = old.join(known, negated);
                if std::mem::replace(old, new) != new {
                    queue.push(to);
                }
            }
        }
        ends
    }

    /// The slot, and the slots that its value gets to through those that `enters` accepts.
    pub fn downstream(&self, start: Slot, enters: impl Fn(Slot) -> bool) -> Vec<(Slot, &Facts)> {
        self.walk(start, enters, |it| {
            it.copies.iter().map(|it| it.0).collect()
        })
    }

    /// The slot, and the slots that its value comes from through those that `enters` accepts.
    pub fn upstream(&self, start: Slot, enters: impl Fn(Slot) -> bool) -> Vec<(Slot, &Facts)> {
        let sources = |it: &Facts| it.sources.iter().filter_map(|it| it.0.slot()).collect();
        self.walk(start, enters, sources)
    }

    fn walk(
        &self,
        start: Slot,
        enters: impl Fn(Slot) -> bool,
        next: impl Fn(&Facts) -> Vec<Slot>,
    ) -> Vec<(Slot, &Facts)> {
        let (mut found, mut queue) = (Vec::new(), vec![start]);
        let mut seen = FastSet::from_iter([start]);
        while let Some(slot) = queue.pop() {
            let Some(facts) = self.slots.get(&slot) else {
                continue;
            };
            found.push((slot, facts));
            if slot == start || enters(slot) {
                queue.extend(next(facts).into_iter().filter(|&it| seen.insert(it)));
            }
        }
        found
    }

    /// The groups of slots that pass one value along under one name.
    pub fn clusters(&self, world: &World) -> Vec<Vec<(Slot, &Facts)>> {
        let mut slots: Vec<(Slot, &Facts)> = self.slots.iter().map(|it| (*it.0, it.1)).collect();
        slots.sort_by_key(|it| it.0);
        let index: FastMap<Slot, usize> = (slots.iter().map(|it| it.0)).zip(0..).collect();
        let terms = crate::parallel(&slots, |it| names::terms(world.str(it.1.name)));
        let mut parent: Vec<usize> = (0..slots.len()).collect();
        let root = |parent: &mut Vec<usize>, mut at: usize| {
            while parent[at] != at {
                parent[at] = parent[parent[at]];
                at = parent[at];
            }
            at
        };
        // What a function computes is another value at each call.
        let is_declared = |it: Slot| matches!(it, Slot::Field(_) | Slot::Param(..));
        let joins = crate::parallel(&slots, |&(slot, facts)| match slot {
            Slot::Return(_) => (self.upstream(slot, |it| !is_declared(it)).iter())
                .any(|it| is_declared(it.0) && !it.1.is_dictated),
            _ => !facts.is_dictated,
        });
        for (from, (_, facts)) in slots.iter().enumerate().filter(|it| joins[it.0]) {
            for (to, _) in facts.copies.iter().filter(|it| !it.1) {
                let Some(&to) = index.get(to) else { continue };
                if joins[to] && terms[from] == terms[to] && !terms[to].is_empty() {
                    let (a, b) = (root(&mut parent, from), root(&mut parent, to));
                    parent[a] = b;
                }
            }
        }
        let mut clusters = vec![Vec::new(); slots.len()];
        for (at, slot) in slots.into_iter().enumerate() {
            clusters[root(&mut parent, at)].push(slot);
        }
        clusters.retain(|it| !it.is_empty());
        clusters
    }
}

fn declare(world: &World, slot: Slot, facts: &mut Facts, values: &FastSet<Def>) {
    let owner = world.def(slot.owner());
    let func = world.func(slot.owner());
    match slot {
        Slot::Field(id) => {
            if let Some(field) = world.field(id) {
                (facts.name, facts.span, facts.ty) = (field.name, field.span, field.ty);
            }
            let has_layout = |it: &Adt| it.repr.has(Repr::C | Repr::PACKED);
            facts.is_dictated |= world.adt(id.adt).is_none_or(has_layout);
        }
        Slot::ReturnItem(..) => facts.span = owner.span,
        Slot::Return(_) => {
            (facts.name, facts.span) = (owner.name, owner.span);
            facts.ty = func.map_or(facts.ty, |it| it.output);
        }
        Slot::Param(..) | Slot::Out(..) if func.is_some_and(|it| it.body.is_none()) => {
            facts.span = owner.span;
        }
        _ => {}
    }
    let outside = DefFlags::FOREIGN | DefFlags::EXTERN_ABI | DefFlags::EXPORTED | DefFlags::DERIVED;
    facts.is_dictated |= !slot.is_local()
        && (!world.is_member(slot.owner())
            || owner.flags.has(outside)
            || values.contains(&slot.owner())
            || world.is_generated(slot.owner())
            || facts.span.expn != Expn::default());
}
