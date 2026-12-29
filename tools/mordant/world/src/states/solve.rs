//! Applies the records until no group shows a new state.

use crate::FastMap;
use crate::ir::{Def, Span};
use crate::states::domain::{Node, Set, Shapes, Slot, classes};
use crate::states::record::{Base, Effect, Expr, Found, Map, Record, Source};
use crate::states::run::Outcome;

/// The classes that the slots of one group have been seen in, alone and in pairs.
pub struct Table {
    pub slots: Box<[Slot]>,
    pub seen: Vec<Set>,
    first_row: Vec<usize>,
    pairs: Vec<Set>,
    /// At `slot * len + flag`, the classes of the flag where the slot is read.
    reads: Vec<Set>,
    /// At the same index, whether a test of the flag comes before a read of the slot.
    tested_reads: Vec<bool>,
    /// At `a * len + b`, whether some code decides the two slots together.
    linked: Vec<bool>,
    /// For each class of each slot, code that can put the slot in it, and how vague that is.
    set_at: Vec<Option<(u32, Span)>>,
    pub read_at: Vec<Option<(u32, Span)>>,
    /// For each slot, whether code sets it to a constant in an object that already exists.
    pub switched: Vec<bool>,
    changed_at: u64,
}

impl Table {
    fn new(slots: &[Slot]) -> Table {
        let mut rows = 0;
        let next = |it: &Slot| {
            rows += it.domain.len() as usize;
            rows - it.domain.len() as usize
        };
        Table {
            first_row: slots.iter().map(next).collect(),
            slots: slots.into(),
            seen: vec![0; slots.len()],
            pairs: vec![0; rows * slots.len()],
            reads: vec![0; slots.len() * slots.len()],
            tested_reads: vec![false; slots.len() * slots.len()],
            linked: vec![false; slots.len() * slots.len()],
            set_at: vec![None; rows],
            read_at: vec![None; slots.len()],
            switched: vec![false; slots.len()],
            changed_at: 0,
        }
    }

    fn at(&self, a: u32, class: u32, b: u32) -> usize {
        (self.first_row[a as usize] + class as usize) * self.slots.len() + b as usize
    }

    /// The classes of slot `b` while slot `a` is in `class`.
    pub fn beside(&self, a: u32, class: u32, b: u32) -> Set {
        match self.is_paired(a, b) {
            true => self.pairs[self.at(a, class, b)],
            false => self.seen[b as usize],
        }
    }

    /// The classes of `flag` where `slot` is read.
    pub fn where_read(&self, slot: u32, flag: u32) -> Set {
        self.reads[slot as usize * self.slots.len() + flag as usize]
    }

    pub fn is_read_after_test(&self, slot: u32, flag: u32) -> bool {
        self.tested_reads[slot as usize * self.slots.len() + flag as usize]
    }

    pub fn are_linked(&self, a: u32, b: u32) -> bool {
        let len = self.slots.len();
        self.linked[a as usize * len + b as usize] || self.linked[b as usize * len + a as usize]
    }

    /// `records` are those of one place in the code.
    fn link(&mut self, records: &[&Record]) {
        let len = self.slots.len();
        let constant = |record: &Record, slot| match record.exprs.iter().find(|it| it.0 == slot) {
            Some(&(_, Expr::Set(set))) => Some(set & self.slots[slot as usize].domain.all()),
            _ => None,
        };
        let mut links = Vec::new();
        for record in records {
            let is_change = record.base == Base::Changed;
            let tested = record
                .found
                .iter()
                .take(is_change.into())
                .flat_map(|it| &it.guards);
            for &(a, of_a) in &record.exprs {
                links.extend(tested.clone().map(|it| (a, it.0)));
                for &(b, of_b) in record.exprs.iter().filter(|it| it.0 > a) {
                    let is_linked = match (of_a, of_b) {
                        (
                            Expr::Of { found, slot, .. },
                            Expr::Of {
                                found: f, slot: s, ..
                            },
                        ) => (found, slot) == (f, s),
                        // On another path to this place, both are something else.
                        _ => records.iter().any(|other| {
                            let differs = |slot| {
                                let sets = constant(record, slot).zip(constant(other, slot));
                                sets.is_some_and(|(x, y)| x & y == 0)
                            };
                            let (x, y) = (differs(a), differs(b));
                            x && (y || constant(record, b) != constant(other, b))
                                || y && constant(record, a) != constant(other, a)
                        }),
                    };
                    links.extend(is_linked.then_some((a, b)));
                }
            }
        }
        for (a, b) in links {
            self.linked[a as usize * len + b as usize] = true;
        }
    }

    pub fn set_at(&self, slot: u32, class: u32) -> Option<Span> {
        Some(self.set_at[self.first_row[slot as usize] + class as usize]?.1)
    }

    fn is_paired(&self, a: u32, b: u32) -> bool {
        self.slots[a as usize].domain.is_flag() || self.slots[b as usize].domain.is_flag()
    }
}

enum Entry {
    Anything,
    /// For each flag, its classes at the calls.
    Within(Vec<Set>, u64),
}

pub struct Solver {
    pub tables: FastMap<Node, Table>,
    entries: FastMap<(Def, u32), Entry>,
    clock: u64,
}

/// The classes that each slot of a source can be in.
struct View<'a> {
    table: Option<&'a Table>,
    guards: Vec<(u32, Set)>,
}

impl View<'_> {
    fn possible(&self, slot: u32) -> Set {
        let Some(table) = self.table else {
            return self.guards[0].1;
        };
        (self.guards.iter()).fold(table.seen[slot as usize], |left, &(guarded, set)| {
            let beside = |class| table.beside(guarded, class, slot);
            left & if guarded == slot {
                set
            } else {
                classes(set).map(beside).fold(0, |a, b| a | b)
            }
        })
    }
}

impl Solver {
    pub fn solve(shapes: &Shapes<'_>, outcomes: &[&Outcome], anything: &[Node]) -> Solver {
        let mut solver = Solver {
            tables: shapes
                .nodes()
                .map(|(node, slots)| (node, Table::new(slots)))
                .collect(),
            entries: FastMap::default(),
            clock: 1,
        };
        for node in anything {
            if let Some(table) = solver.tables.get_mut(node) {
                table.seen = table.slots.iter().map(|it| it.domain.all()).collect();
                table.pairs.fill(Set::MAX);
            }
        }
        let plain = outcomes.iter().flat_map(|it| &it.plain_entries);
        solver
            .entries
            .extend(plain.map(|&it| (it, Entry::Anything)));
        let records = || outcomes.iter().flat_map(|it| &it.records);
        let is_read = |it: &&Record| matches!(it.effect, Effect::Reads(..));
        let mut pending: Vec<(&Record, u64)> = records()
            .filter(|it| !is_read(it))
            .map(|it| (it, 0))
            .collect();
        loop {
            let before = solver.clock;
            for (record, applied_at) in &mut pending {
                if *applied_at == 0
                    || record
                        .found
                        .iter()
                        .any(|it| solver.changed_at(it) >= *applied_at)
                {
                    *applied_at = solver.clock;
                    solver.apply(record);
                }
            }
            if solver.clock == before {
                break;
            }
        }
        records().filter(is_read).for_each(|it| solver.apply(it));
        for &(node, slot) in outcomes.iter().flat_map(|it| &it.plain_reads) {
            if let Some(table) = solver.tables.get_mut(&node) {
                let len = table.slots.len();
                table.reads[slot as usize * len..][..len].copy_from_slice(&table.seen);
            }
        }
        let keep_first = |known: &mut Option<(u32, Span)>, new: (u32, Span)| {
            let rank = |(rank, at): (u32, Span)| (rank, shapes.world.str(at.file), at.lo, at.hi);
            if known.is_none_or(|it| rank(new) < rank(it)) {
                *known = Some(new);
            }
        };
        for (&(node, slot, class), &at) in outcomes.iter().flat_map(|it| &it.set_at) {
            if let Some(table) = solver.tables.get_mut(&node) {
                let row = table.first_row[slot as usize] + class as usize;
                keep_first(&mut table.set_at[row], at);
            }
        }
        for (&(node, slot), &span) in outcomes.iter().flat_map(|it| &it.tested_reads) {
            if let Some(table) = solver.tables.get_mut(&node) {
                keep_first(&mut table.read_at[slot as usize], (0, span));
            }
        }
        let mut places: FastMap<(Node, Span), Vec<&Record>> = FastMap::default();
        for record in records().filter(|it| it.effect == Effect::Shows) {
            places
                .entry((record.node, record.span))
                .or_default()
                .push(record);
        }
        for ((node, _), records) in &places {
            if let Some(table) = solver.tables.get_mut(node) {
                table.link(records);
            }
        }
        solver
    }

    fn changed_at(&self, found: &Found) -> u64 {
        match found.source {
            Source::Free => 0,
            Source::Node(node) => self.tables[&node].changed_at,
            Source::Entry {
                node, func, arg, ..
            } => match self.entries.get(&(func, arg)) {
                Some(Entry::Within(_, at)) => self.tables[&node].changed_at.max(*at),
                _ => self.tables[&node].changed_at,
            },
        }
    }

    /// None if no state of the source passes the guards.
    fn view(&self, found: &Found) -> Option<View<'_>> {
        let mut guards = found.guards.clone();
        let table = match found.source {
            Source::Free => None,
            Source::Node(node) => Some(&self.tables[&node]),
            Source::Entry {
                node,
                func,
                arg,
                stale,
            } => {
                let table = &self.tables[&node];
                if let Entry::Within(sets, _) = self.entries.get(&(func, arg))? {
                    let is_news = |&(slot, &set): &(u32, &Set)| {
                        !stale.has(slot) && table.seen[slot as usize] & !set != 0
                    };
                    guards.extend((0..).zip(sets).filter(is_news).map(|it| (it.0, *it.1)));
                }
                Some(table)
            }
        };
        let view = View { table, guards };
        let passes = view.possible(0) != 0 && view.guards.iter().all(|it| view.possible(it.0) != 0);
        passes.then_some(view)
    }

    fn apply(&mut self, record: &Record) {
        let views = record.found.iter().map(|it| self.view(it));
        let (Some(views), Some(table)) = (
            views.collect::<Option<Vec<_>>>(),
            self.tables.get(&record.node),
        ) else {
            return;
        };
        let len = table.slots.len() as u32;
        let expr = |slot: u32| match (record.exprs.iter().find(|it| it.0 == slot), record.base) {
            (Some(it), _) => it.1,
            (None, Base::Changed) => Expr::Of {
                found: 0,
                slot,
                map: Map::Same,
            },
            (None, Base::Built) => Expr::Set(table.slots[slot as usize].domain.all()),
        };
        // For each slot, the classes of its source and its own.
        let values: Vec<(Expr, Set, Set)> = (0..len)
            .map(|slot| match expr(slot) {
                it @ Expr::Set(set) => (it, 0, set),
                it @ Expr::Of { found, slot, map } => {
                    let from = views[found as usize].possible(slot);
                    (it, from, map.apply(from))
                }
            })
            .collect();
        let sets = || values.iter().map(|it| it.2);
        match record.effect {
            Effect::Reads(slot, tested) => {
                let mut tests: Vec<(u32, Set)> = Vec::new();
                if record.base == Base::Changed {
                    let (own, of_callers) = views[0].guards.split_at(record.found[0].guards.len());
                    let own = own.iter().filter(|it| tested.has(it.0));
                    tests.extend(own.chain(of_callers));
                }
                let sets: Vec<Set> = sets().collect();
                if let Some(table) = self.tables.get_mut(&record.node) {
                    let row = (slot * len) as usize;
                    let reads = table.reads[row..].iter_mut();
                    reads.zip(sets).for_each(|(a, b)| *a |= b);
                    for (flag, _) in tests {
                        table.tested_reads[row + flag as usize] = true;
                    }
                }
            }
            Effect::Enters(func, arg) => {
                let is_flag = table.slots.iter().map(|it| it.domain.is_flag());
                let sets: Vec<Set> = sets()
                    .zip(is_flag)
                    .map(|(set, is_flag)| if is_flag { set } else { Set::MAX })
                    .collect();
                let entry = (self.entries.entry((func, arg)))
                    .or_insert_with(|| Entry::Within(vec![0; sets.len()], 0));
                if let Entry::Within(known, at) = entry
                    && known.iter().zip(&sets).any(|(a, b)| b & !a != 0)
                {
                    known.iter_mut().zip(sets).for_each(|(a, b)| *a |= b);
                    *at = self.clock;
                    self.clock += 1;
                }
            }
            Effect::Shows | Effect::ShowsPart(_) => {
                let is_shown = |slot: u32| match record.effect {
                    Effect::ShowsPart(part) => part.has(slot),
                    _ => true,
                };
                let mut news = Vec::new();
                let is_changed =
                    |slot| record.base == Base::Built || record.exprs.iter().any(|it| it.0 == slot);
                for a in (0..len).filter(|&it| is_changed(it) && is_shown(it)) {
                    for b in (0..len).filter(|&b| b != a && is_shown(b) && table.is_paired(a, b)) {
                        let mut add = |of_a: Set, of_b: Set| {
                            let is_news = |x, class, y, set: Set| {
                                set & !table.pairs[table.at(x, class, y)] != 0
                            };
                            news.extend(
                                classes(of_a)
                                    .filter(|&it| is_news(a, it, b, of_b))
                                    .map(|it| (table.at(a, it, b), of_b)),
                            );
                            news.extend(
                                classes(of_b)
                                    .filter(|&it| is_news(b, it, a, of_a))
                                    .map(|it| (table.at(b, it, a), of_a)),
                            );
                        };
                        match (values[a as usize], values[b as usize]) {
                            (
                                (
                                    Expr::Of {
                                        found,
                                        slot: x,
                                        map: map_a,
                                    },
                                    from_a,
                                    _,
                                ),
                                (
                                    Expr::Of {
                                        found: other,
                                        slot: y,
                                        map: map_b,
                                    },
                                    from_b,
                                    _,
                                ),
                            ) if found == other => {
                                for class in classes(from_a) {
                                    let beside = match views[found as usize].table {
                                        Some(source) if x != y => {
                                            source.beside(x, class, y) & from_b
                                        }
                                        _ => 1 << class,
                                    };
                                    if beside != 0 {
                                        add(map_a.apply(1 << class), map_b.apply(beside));
                                    }
                                }
                            }
                            ((.., of_a), (.., of_b)) => add(of_a, of_b),
                        }
                    }
                }
                let shown = |(slot, set)| if is_shown(slot) { set } else { 0 };
                let sets: Vec<Set> = (0..).zip(sets()).map(shown).collect();
                if let Some(table) = self.tables.get_mut(&record.node)
                    && (!news.is_empty() || table.seen.iter().zip(&sets).any(|(a, b)| b & !a != 0))
                {
                    news.into_iter()
                        .for_each(|(at, set)| table.pairs[at] |= set);
                    table.seen.iter_mut().zip(sets).for_each(|(a, b)| *a |= b);
                    table.changed_at = self.clock;
                    self.clock += 1;
                }
            }
        }
    }
}
