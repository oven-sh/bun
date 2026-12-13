//! Several operations at once that the program writes out one by one.
use super::bundles::{Bundle, Graph, Made, STANDS_IN, Source, Survey};
use super::idioms::Term;
use super::*;
use crate::opt::neighbours::Neighbour;
use bun_sort::SortByNumber;

const MOST_STEPS: u32 = 1200;
/// The weight of a step in the innermost loop.
const HEAVIEST: u32 = 64;
const MARGIN: [u32; 2] = [10, 9];
const STEPS_PER_CYCLE: u32 = 3;
/// A load has to wait if it takes what several stores have written.
const STEPS_LOST_BY_WAITING: u32 = 16;

/// What makes it worth looking for values that are computed alike.
#[derive(Clone)]
enum Seed {
    /// In a row.
    Stores(Vec<V>),
    Total {
        root: V,
        op: u8,
        terms: Vec<Term>,
    },
    Phis(Vec<V>),
}

/// A seed with a certain number of lanes.
enum Root {
    Stores {
        stores: Vec<V>,
        last: V,
        of: u32,
        are_read_at_once: bool,
    },
    /// The bundles, and whether they are subtracted.
    Total {
        root: V,
        op: u8,
        of: Vec<(u32, bool)>,
        rest: Vec<Term>,
    },
    Phis(u32),
}

struct Joined {
    old: Vec<V>,
    new: Inst,
    /// One of the old ones, or what comes later.
    behind: V,
}

#[derive(Default)]
struct Change {
    gain: u32,
    /// Ahead of the first goes the second.
    loads: Vec<[V; 2]>,
    phis: Vec<V>,
    stores: Vec<Joined>,
    replaced: Vec<Outcome>,
    uses: Vec<(V, i16)>,
    /// The scalars that go into lanes, and what these are made of, in order.
    ingredients: Vec<V>,
}

/// What is left of the scalars.
#[derive(Default)]
struct Ledger {
    /// By value: how the number of uses changes.
    balance: Vec<i16>,
    log: Vec<(V, i16)>,
    /// They go, whatever uses are left.
    expelled: Vec<V>,
    saved: u32,
    /// The depth of the loop in which a step weighs most.
    deepest: u8,
}

struct Finder<'a> {
    survey: Survey<'a>,
    users: Lists,
    ledger: Ledger,
    /// By value: it has users of which `users` does not know.
    has_new_users: Vec<bool>,
    patience: u32,
}

impl Func {
    fn delay_of_scalar(&self, v: V) -> u32 {
        let d = self.at(v);
        match d.op {
            ZEXT | TRUNC => 0,
            BITCAST if (d.ty > I64) == (self.ty(d.a) > I64) => 0,
            BITCAST | LANE if self.is_arm64() && (d.ty <= I64 || d.op == BITCAST) => 5,
            DIV..=UMOD | SQRT => 14,
            ADD..=MUL | INSN | FMIN | FMAX if d.ty > I64 => 4,
            MUL | BITCAST => 3,
            I2F..=F2F => 4,
            _ => 1,
        }
    }
    fn cost_of_scalar(&self, v: V) -> u32 {
        let d = self.at(v);
        match d.op {
            ADD if d.ty == I64 && (self.at(d.b).op == CONST || d.fl & POINTS != 0) => 0,
            EXT | SEXT if self.at(d.a).op == LOAD => 0,
            ZEXT | TRUNC => 0,
            DIV..=UMOD | SQRT => 5,
            SELECT if d.ty > I64 => 2,
            BITCAST if d.ty > I64 && self.ty(d.a) > I64 => 0,
            LANE => 1 + (d.ty <= I64) as u32,
            I2F | U2F | F2I | F2U | F2F => 2,
            LOAD | STORE | ADD..=SELECT | ROUND | FMIN | FMAX | INSN => 1,
            _ => 0,
        }
    }
}

/// The longest that it takes from one of the phis at the heads of loops until one of them has its next value.
fn delay_of_turn(f: &Func, c: &Cfg, phis: &[V], delay_of: &dyn Fn(V) -> u32) -> u32 {
    let heads = phis.iter().filter(|&&it| c.heads_loop(f.block_of[it]));
    let (mut work, mut all): (Vec<V>, Vec<V>) = (
        heads.clone().flat_map(|&it| f.operands(it)).collect(),
        Vec::new(),
    );
    while let Some(v) = work.pop() {
        if let (true, Err(at)) = (f.at(v).floats(), all.binary_search(&v)) {
            all.insert(at, v);
            work.extend(f.operands(v));
        }
    }
    let mut times = vec![None; all.len()];
    for (i, &v) in all.iter().enumerate() {
        let time = |it: V| {
            all.binary_search(&it).map_or_else(
                |_| heads.clone().any(|&phi| phi == it).then_some(0),
                |at| times[at],
            )
        };
        times[i] = f
            .operands(v)
            .filter_map(time)
            .max()
            .map(|it| it + delay_of(v));
    }
    times.into_iter().flatten().fold(0, u32::max)
}

impl Ledger {
    fn note(&mut self, v: V, by: i16) {
        if let Some(it) = self.balance.get_mut(v as usize) {
            *it += by;
            self.log.push((v, by));
        }
    }
    fn is_left(&self, f: &Func, v: V) -> bool {
        f.uses[v] == u8::MAX
            || self
                .balance
                .get(v as usize)
                .is_none_or(|&it| f.uses[v] as i16 + it > 0)
    }
    fn is_just_gone(&self, f: &Func, v: V) -> bool {
        f.uses[v] != u8::MAX
            && self
                .balance
                .get(v as usize)
                .is_some_and(|&it| f.uses[v] as i16 + it == 0)
    }
    fn weight_at(&self, depth: u8) -> u32 {
        HEAVIEST
            .checked_shr(self.deepest.saturating_sub(depth) as u32 * 3)
            .unwrap_or(0)
    }
    fn remove(&mut self, f: &Func, survey: &Survey<'_>, v: V) {
        let mut work = vec![v];
        while let Some(v) = work.pop() {
            self.saved += f.cost_of_scalar(v) * self.weight_at(survey.depth_of(v));
            for it in f.operands(v) {
                self.note(it, -1);
                let can_go = f.at(it).floats() || f.at(it).op == PHI || f.is_removable(it);
                if can_go && self.is_just_gone(f, it) && !self.expelled.contains(&it) {
                    work.push(it);
                }
            }
        }
    }
    fn expel(&mut self, f: &Func, survey: &Survey<'_>, all: &[V]) {
        self.expelled.extend(all);
        all.iter().for_each(|&it| self.remove(f, survey, it));
    }
    fn undo(&mut self, entries: usize) {
        (self.log.drain(entries..)).for_each(|(v, by)| self.balance[v as usize] -= by);
    }
}

fn find_totals(f: &Func, seeds: &mut Vec<Seed>) {
    let mut is_inside = vec![false; f.first_uncounted as usize];
    for root in (1..f.first_uncounted).rev() {
        let d = f.at(root);
        let op = if d.op == SUB { ADD } else { d.op };
        if f.uses[root] == 0
            || is_inside[root as usize]
            || d.ty > I64
            || !matches!(op, ADD | AND | OR | XOR)
        {
            continue;
        }
        let terms = f.terms_of(root, op, &mut |it| is_inside[it as usize] = true);
        if terms.len() >= 4 {
            seeds.push(Seed::Total { root, op, terms });
        }
    }
}

/// Those for which this is the same stand together.
fn kin<T: Copy>(mut all: Vec<T>, kind: impl Fn(T) -> u32) -> Vec<Vec<T>> {
    all.sort_by_number(|&it| kind(it));
    (all.chunk_by(|&a, &b| kind(a) == kind(b)))
        .map(<[T]>::to_vec)
        .collect()
}

fn find_seeds(f: &Func, c: &Cfg, patterns: &Patterns) -> Vec<Seed> {
    let mut seeds = Vec::new();
    for &b in c.order.iter().filter(|&&b| !f.block(b).is_cold) {
        let kind = |v: V| (f.bytes_of(f.at(v).x), f.ty(f.at(v).b));
        for row in f.rows_in(b, STORE) {
            let may_fit = |a: V, b: V| {
                f.likeness(a, b, 0) > (f.at(a).op == LOAD) as u32
                    && !(f.is_number(a) && f.is_number(b))
            };
            let has_pair = |it: &&[Neighbour]| {
                it.array_windows()
                    .any(|[a, b]| may_fit(f.at(a.v).b, f.at(b.v).b))
            };
            let rows = row.chunk_by(|x, y| kind(x.v) == kind(y.v)).filter(has_pair);
            seeds.extend(rows.map(|it| Seed::Stores(it.iter().map(|it| it.v).collect())));
        }
        if let (true, &[_, back]) = (c.heads_loop(b), &f.block(b).preds[..]) {
            let next = |phi: V| f.incoming(phi, c.dominates(b, back) as u32);
            let is_computed = |&phi: &V| {
                let d = f.at(next(phi));
                let steps =
                    f.base_and_offset(next(phi)).0 == phi || (d.ty == I64 && d.fl & POINTS != 0);
                d.ty <= F64 && d.floats() && d.arity() != 0 && !steps
            };
            let phis = f
                .block(b)
                .phis
                .iter()
                .copied()
                .filter(is_computed)
                .collect();
            let all = kin(phis, |it| f.shape_with(ADD, next(it), 0)).into_iter();
            seeds.extend(all.filter(|it| it.len() > 1).map(Seed::Phis));
        }
    }
    find_totals(f, &mut seeds);
    let has_kin = |terms: &[Term]| {
        kin(terms.into(), |it| f.shape_with(ADD, it.v, 2))
            .iter()
            .any(|it| it.len() >= 4)
    };
    let has_lanes = |terms: &[Term]| terms.iter().any(|it| f.is_sum_of_lanes(it.v, patterns));
    seeds.retain(|it| {
        if let Seed::Total { terms, .. } = it {
            has_kin(terms) && !has_lanes(terms)
        } else {
            true
        }
    });
    seeds
}

impl Seed {
    fn values(&self, f: &Func) -> Vec<V> {
        match self {
            Seed::Stores(all) => {
                let with_operands =
                    |v: V| f.operands(v).filter(move |_| f.at(v).op == PHI).chain([v]);
                all.iter()
                    .flat_map(|&it| with_operands(f.at(it).b))
                    .collect()
            }
            Seed::Total { terms, .. } => terms.iter().map(|it| it.v).collect(),
            Seed::Phis(all) => all
                .iter()
                .flat_map(|&it| f.operands(it).chain([it]))
                .collect(),
        }
    }
    fn fits(&self, f: &Func, count: usize) -> bool {
        match self {
            Seed::Stores(all) => {
                all.len() >= count
                    && (4..=16).contains(&(f.bytes_of(f.at(all[0]).x) as usize * count))
            }
            Seed::Total { terms, .. } => terms.len() >= count && count >= 4,
            Seed::Phis(all) => all.len() >= count && size_of(f.ty(all[0])) as usize * count <= 16,
        }
    }
    fn rank(&self, f: &Func) -> u16 {
        match self {
            Seed::Stores(all) | Seed::Phis(all) => f.rank[all[0]],
            Seed::Total { root, .. } => f.rank[*root],
        }
    }
}

/// Seeds that have values in common, by their numbers.
fn groups_of(f: &Func, seeds: &[Seed]) -> Vec<Vec<usize>> {
    let (mut owner, mut leader) = (
        vec![NONE; f.insts.len()],
        (0..seeds.len()).collect::<Vec<usize>>(),
    );
    let find = |leader: &[usize], mut it: usize| {
        while leader[it] != it {
            it = leader[it];
        }
        it
    };
    for (number, it) in seeds.iter().enumerate() {
        let (mut work, rank) = (it.values(f), it.rank(f));
        while let Some(v) = work.pop() {
            let d = f.at(v);
            if f.rank[v] < rank || matches!(d.op, CONST | FCONST | PARAM | GADDR | SLOT) {
                continue;
            }
            match core::mem::replace(&mut owner[v as usize], number as u32) {
                NONE if d.floats() && d.op != LOAD => work.extend(f.operands(v)),
                NONE => {}
                other => {
                    let (a, b) = (find(&leader, other as usize), find(&leader, number));
                    leader[a.max(b)] = a.min(b);
                }
            }
        }
    }
    kin((0..seeds.len()).collect(), |it| find(&leader, it) as u32)
}

impl Graph<'_, '_> {
    /// As many as possible are alike, as far down as possible.
    fn chunks_of(&self, mut terms: Vec<Term>) -> (Vec<Vec<Term>>, Vec<Term>) {
        let f = &*self.f;
        terms.sort_by_number(|it| self.survey.key(f, it.v));
        let kin_at = |minus: u8, depth: u32| {
            kin(terms.clone(), |it| {
                f.shape_with(minus, it.v, depth) ^ it.is_negative as u32
            })
        };
        let chunks = |all: &[Vec<Term>]| all.iter().map(|it| it.len() / self.count).sum::<usize>();
        let mut best = kin_at(ADD, 2);
        for depth in 2..7 {
            let finer = kin_at(SUB, depth);
            if chunks(&finer) < chunks(&best) {
                break;
            }
            best = finer;
        }
        let (full, rest) = best
            .iter()
            .map(|it| it.split_at(it.len() / self.count * self.count))
            .unzip::<_, _, Vec<_>, Vec<_>>();
        (
            full.concat()
                .chunks(self.count)
                .map(<[Term]>::to_vec)
                .collect(),
            rest.concat(),
        )
    }
    fn is_hopeless(&self, lanes: &[V]) -> bool {
        let f = &*self.f;
        let is_leaf = |&&v: &&V| {
            !matches!(f.at(v).op, LOAD | PHI | CONST | FCONST)
                && (!f.at(v).floats() || f.at(v).arity() == 0)
        };
        lanes.iter().any(|&it| it != lanes[0]) && lanes.iter().filter(is_leaf).count() > 1
    }
    fn plant(&mut self, seed: &Seed, roots: &mut Vec<Root>) {
        match seed {
            Seed::Stores(all) => {
                for stores in all.chunks_exact(self.count) {
                    if self.is_too_large() {
                        break;
                    }
                    let values: Vec<V> = (stores.iter())
                        .map(|&it| self.cut_to(self.f.at(it).b, size_of(self.f.at(it).x)))
                        .collect();
                    let (f, survey) = (&*self.f, &*self.survey);
                    let are_read_at_once = survey.are_read_at_once(f, stores);
                    if stores.iter().all(|&it| f.is_plain_access(it, STORE))
                        && (are_read_at_once || !self.is_hopeless(&values))
                        && let Some(last) = survey.order.last_store(f, survey.objects, stores)
                    {
                        roots.push(Root::Stores {
                            stores: stores.into(),
                            last,
                            of: self.bundle(values),
                            are_read_at_once,
                        });
                    }
                }
            }
            &Seed::Total {
                root,
                op,
                ref terms,
            } => {
                if self.survey.objects.leads_to_object(self.f, root) {
                    return;
                }
                let (chunks, rest) = self.chunks_of(terms.clone());
                let bundle = |it: Vec<Term>| {
                    (
                        self.bundle(it.iter().map(|it| it.v).collect()),
                        it[0].is_negative,
                    )
                };
                let of: Vec<(u32, bool)> = chunks.into_iter().map(bundle).collect();
                if !of.is_empty() && self.f.repl[root] == 0 && self.f.uses[root] != 0 {
                    roots.push(Root::Total { root, op, of, rest });
                }
            }
            Seed::Phis(all) => {
                let (f, mut all) = (&*self.f, all.clone());
                all.retain(|&it| self.survey.member(it).is_none());
                let key = |phi: V| f.operands(phi).map(|it| self.survey.key(f, it)).max();
                all.sort_by_number(|&it| key(it));
                roots.extend(
                    all.chunks_exact(self.count)
                        .map(|it| Root::Phis(self.bundle(it.into()))),
                );
            }
        }
    }
}

impl Finder<'_> {
    /// By how much it changes from one turn of the loop to the next.
    fn step_of(&self, f: &Func, v: V, l: u32, depth: u32) -> Option<i64> {
        let (c, d) = (self.survey.c, f.at(v));
        let of = |it: V| self.step_of(f, it, l, depth.checked_sub(1)?);
        match d.op {
            _ if f.rank[v] < c.rank(c.loops[l as usize].header) => Some(0),
            PHI => (f.operands(v).map(|it| f.base_and_offset(it)))
                .find_map(|it| (it.0 == v).then_some(it.1)),
            ADD => of(d.a)?.checked_add(of(d.b)?),
            SUB => of(d.a)?.checked_sub(of(d.b)?),
            SHL => of(d.a)?.checked_mul(1 << f.constant(d.b)?),
            MUL => of(d.a)?.checked_mul(f.constant(d.b)?),
            SEXT | ZEXT => of(d.a),
            _ => None,
        }
    }
    /// A part of what it reads has just been written.
    fn has_to_wait(&self, f: &Func, load: V, ahead_of: V, joined: &[Joined]) -> bool {
        const MOST_TURNS: i64 = 8;
        let (c, it, b) = (self.survey.c, f.as_neighbour(load), f.block_of[load]);
        let (l, own) = (c.loop_of[b as usize], [b]);
        let blocks = c
            .loops
            .get(l as usize)
            .map_or(&own[..], |it| &it.blocks[..]);
        let stores = blocks
            .iter()
            .flat_map(|&b| &f.block(b).insts)
            .filter(|&&v| f.at(v).op == STORE);
        let step = if l == NONE {
            None
        } else {
            self.step_of(f, it.base, l, 4)
        };
        stores.take(200).any(|&v| {
            let mut store = f.as_neighbour(v);
            if let Some(all) = joined.iter().find(|it| it.old.contains(&v)) {
                (store.offset, store.size) = (f.parts_of_address(all.new.a).1, size_of(all.new.x));
            }
            let is_first = self.survey.later(f, v, ahead_of) == Some(ahead_of);
            let turns = !is_first as i64..=step.map_or(0, |_| MOST_TURNS);
            store.base == it.base
                && turns
                    .map(|turn| {
                        it.offset
                            .wrapping_add(turn.wrapping_mul(step.unwrap_or(0)))
                            .wrapping_sub(store.offset)
                    })
                    .any(|at| {
                        let overlaps = at < store.size as i64 && at > -(it.size as i64);
                        overlaps && (at < 0 || at + it.size as i64 > store.size as i64)
                    })
        })
    }
    /// Wherever the value is still used, what is pinned is at hand.
    fn comes_in_time(&self, f: &Func, latest: V, v: V) -> bool {
        let own = self.survey.latest(v);
        if self.has_new_users.get(v as usize) != Some(&false) {
            return false;
        } else if self.survey.later(f, latest, own) == Some(own) {
            return true;
        }
        let (mut work, mut steps) = (vec![v], 0);
        while let Some(v) = work.pop() {
            for &user in self.users.at(v) {
                let (d, is_ahead_of) = (f.at(user), |it: V| {
                    it != latest && self.survey.later(f, latest, it) == Some(it)
                });
                steps += 1;
                let fits = if d.floats() {
                    work.extend(self.ledger.is_left(f, user).then_some(user));
                    steps < 60
                } else if d.op == PHI {
                    let mut pairs = f.operands(user).zip(&f.block(f.block_of[user]).preds);
                    pairs.all(|(it, &p)| it != v || is_ahead_of(f.last(p)))
                } else {
                    is_ahead_of(user)
                };
                if !fits {
                    return false;
                }
            }
        }
        true
    }
    /// All that floats and goes into these, in order. None if that is too much, or has changed.
    fn ingredients(f: &Func, mut work: Vec<V>) -> Option<Vec<V>> {
        let mut all = Vec::new();
        while let Some(v) = work.pop() {
            if let Err(at) = all.binary_search(&v) {
                all.insert(at, v);
                work.extend(f.operands(v).filter(|_| f.at(v).floats()));
            }
            if all.len() > MOST_STEPS as usize || f.repl[v] != 0 {
                return no();
            }
        }
        Some(all)
    }
    /// What a step costs where the value is still used, compared to where it is computed.
    fn is_used_in_its_loop(&self, f: &Func, v: V) -> bool {
        let (c, ledger) = (self.survey.c, &self.ledger);
        let l = c.loops.len() as u32 - f.rank[v] as u32;
        f.rank[v] == 0
            || f.is_used_in(v, &self.users, &|b| c.is_in(b, l), &|it| {
                !ledger.is_left(f, it) || ledger.expelled.contains(&it)
            })
    }
    /// Scalars that are still used come out of the lanes, if that is cheaper or if there is no other way.
    fn take_out(&mut self, s: &mut Stage<'_, '_>, change: &mut Change) -> Option<()> {
        let mut numbers: Vec<u32> = (0..s.plan.bundles.len() as u32).collect();
        numbers.sort_by_number(|&it| core::cmp::Reverse(s.plan.bundles[it as usize].height));
        for number in numbers {
            let (f, it) = (&*s.m.f, &s.plan.bundles[number as usize]);
            let has_to = matches!(it.made, Made::Phis(_));
            if it.v == 0 || !(has_to || matches!(it.made, Made::Alike(..))) {
                continue;
            }
            let is_due = |&(v, lane): &(V, u32)| {
                self.ledger.is_left(f, v)
                    && !it.lanes[..lane as usize].contains(&v)
                    && (has_to
                        || (f.at(v).floats()
                            && f.cost_of_scalar(v) != 0
                            && !self.ledger.expelled.contains(&v)
                            && change.ingredients.binary_search(&v).is_err()
                            && self.comes_in_time(f, it.latest, v)))
            };
            let due: Vec<(V, u32)> = it.lanes.iter().copied().zip(0..).filter(is_due).collect();
            let (entries, expelled, saved, cost) = (
                self.ledger.log.len(),
                self.ledger.expelled.len(),
                self.ledger.saved,
                s.m.cost,
            );
            if !has_to {
                self.ledger.expel(
                    f,
                    &self.survey,
                    &due.iter().map(|it| it.0).collect::<Vec<V>>(),
                );
            }
            let mut outcomes = Vec::new();
            for (of, lane) in due {
                s.m.most_weight = self.ledger.weight_at(self.survey.depth_of(of));
                let (before, value) = (s.m.cost, s.taken_out(number, lane)?);
                if !self.is_used_in_its_loop(s.m.f, of) {
                    s.m.cost = before + (s.m.cost - before) / 8;
                }
                outcomes.push(Outcome { of, value });
            }
            if has_to || self.ledger.saved - saved > s.m.cost - cost {
                change.replaced.extend(outcomes);
            } else {
                self.ledger.undo(entries);
                self.ledger.expelled.truncate(expelled);
                (self.ledger.saved, s.m.cost) = (saved, cost);
            }
        }
        Some(())
    }
    /// Returns the scalars that the lanes are made of.
    fn settle_accounts(&mut self, f: &Func, bundles: &[Bundle], roots: &[Root]) -> Vec<V> {
        let (ledger, survey, mut scalars) = (&mut self.ledger, &self.survey, Vec::new());
        for it in bundles.iter().filter(|it| it.v != 0) {
            match &it.made {
                Made::Same => scalars.push(it.v),
                Made::Row(pieces) => scalars.extend(pieces.iter().map(|it| it.address)),
                Made::Gathered(sources) => {
                    scalars.extend(sources.iter().filter_map(|&it| match it {
                        Source::Scalar(v) => Some(v),
                        Source::Element(it) => Some(it.of),
                        _ => None,
                    }))
                }
                Made::Phis(_) => ledger.expelled.extend(&it.lanes),
                _ => {}
            }
        }
        let phis = ledger.expelled.clone();
        for it in roots {
            match it {
                Root::Stores { stores, .. } => scalars.push(f.at(stores[0]).a),
                Root::Total { rest, root, .. } => {
                    scalars.extend(rest.iter().map(|it| it.v));
                    ledger.expelled.push(*root);
                }
                Root::Phis(_) => {}
            }
        }
        scalars.iter().for_each(|&it| ledger.note(it, 1));
        phis.iter().for_each(|&it| ledger.remove(f, survey, it));
        for it in roots {
            match it {
                Root::Stores {
                    stores,
                    are_read_at_once,
                    ..
                } => {
                    stores.iter().for_each(|&it| ledger.remove(f, survey, it));
                    let weight = ledger.weight_at(survey.depth_of(stores[0]));
                    let go_in_pairs = f.is_arm64() && matches!(f.at(stores[0]).x, I32 | I64);
                    ledger.saved += *are_read_at_once as u32 * STEPS_LOST_BY_WAITING * weight;
                    ledger.saved -= go_in_pairs as u32 * (stores.len() as u32 / 2) * weight;
                }
                Root::Total { root, .. } => ledger.remove(f, survey, *root),
                Root::Phis(_) => {}
            }
        }
        scalars
    }
    fn build(
        &mut self,
        s: &mut Stage<'_, '_>,
        roots: Vec<Root>,
        scalars: Vec<V>,
    ) -> Option<Change> {
        let mut change = Change {
            ingredients: Self::ingredients(s.m.f, scalars)?,
            ..Change::default()
        };
        for it in roots {
            match it {
                Root::Stores {
                    stores, last, of, ..
                } => {
                    let (first, it) = (*s.m.f.at(stores[0]), &s.plan.bundles[of as usize]);
                    s.m.most_weight = self.ledger.weight_at(self.survey.depth_of(last));
                    let behind = self.survey.later(s.m.f, it.latest, last)?;
                    let (part, mt) = (
                        s.lanes_of(it.v, size_of(first.x))?[0],
                        Stage::type_in_memory(size_of(first.x) * s.lanes),
                    );
                    let value = s.m.same_bits(part, mt);
                    s.m.charge(last, 1);
                    change.stores.push(Joined {
                        old: stores,
                        new: Inst::new(STORE, VOID, mt, first.a, value, 0),
                        behind,
                    });
                }
                Root::Total {
                    root,
                    op,
                    mut of,
                    rest,
                } => {
                    let (f, mut latest) = (&mut *s.m.f, 0);
                    for it in &of {
                        latest =
                            self.survey
                                .later(f, latest, s.plan.bundles[it.0 as usize].latest)?;
                    }
                    if !self.comes_in_time(f, latest, root)
                        || change.ingredients.binary_search(&root).is_ok()
                    {
                        return no();
                    }
                    s.m.most_weight = self.ledger.weight_at(self.survey.depth_of(root));
                    of.sort_by_number(|it| it.1);
                    let (ty, is_negative) = (f.ty(root), of[0].1);
                    let mut more = s.plan.bundles[of[0].0 as usize].v;
                    for &(it, is_subtracted) in &of[1..] {
                        let op = if is_subtracted != is_negative {
                            SUB
                        } else {
                            op
                        };
                        more =
                            f.intern(Inst::new(op, ty, 0, more, s.plan.bundles[it as usize].v, 0));
                        f.uses[more] = 1;
                    }
                    let goes_round = rest
                        .iter()
                        .any(|it| f.at(it.v).op == PHI && f.operands(it.v).any(|it| it == root));
                    let total = s.total_at_once(
                        Total {
                            how: Combine::By(op),
                            more,
                            ..Total::default()
                        },
                        goes_round && op == ADD,
                    )?;
                    s.m.charge(root, rest.len() as u32);
                    let (f, total) = (
                        &mut *s.m.f,
                        Term {
                            v: total,
                            is_negative,
                        },
                    );
                    let (first, others) = (
                        f.int(ty, Combine::By(op).neutral(8)),
                        rest.into_iter().chain([total]),
                    );
                    let value = others.fold(first, |all, it| {
                        f.bin(if it.is_negative { SUB } else { op }, ty, all, it.v)
                    });
                    change.replaced.push(Outcome { of: root, value });
                }
                Root::Phis(of) => {
                    let (v, ty) = (
                        s.plan.bundles[of as usize].v,
                        s.m.f.ty(s.plan.bundles[of as usize].v),
                    );
                    s.lanes_of(v, size_of(ty))?;
                }
            }
        }
        s.fill_phis()?;
        self.take_out(s, &mut change)?;
        s.fill_phis()?;
        change.phis = s.new_phis.iter().flat_map(|it| it.1.clone()).collect();
        for [ahead_of, load] in s.inserted.clone() {
            s.m.most_weight = HEAVIEST;
            s.m.charge(
                load,
                self.has_to_wait(s.m.f, load, ahead_of, &change.stores) as u32
                    * STEPS_LOST_BY_WAITING,
            );
        }
        let (cost, saved) = (s.m.cost, self.ledger.saved);
        if !change.phis.is_empty() {
            let (f, c, delays) = (&*s.m.f, self.survey.c, &s.m.delays);
            let delay_of = |v: V| {
                (delays.binary_search_by_key(&v, |it| it.0))
                    .map_or_else(|_| f.delay_of_scalar(v), |at| delays[at].1)
            };
            let [new, old] = [
                delay_of_turn(f, c, &change.phis, &delay_of),
                delay_of_turn(f, c, &self.ledger.expelled, &|it| f.delay_of_scalar(it)),
            ];
            if new > old && new * STEPS_PER_CYCLE * HEAVIEST > saved {
                return no();
            }
        }
        #[cfg(debug_assertions)]
        crate::opt::debug::tell(
            "why",
            format_args!("rows: {} lanes cost {cost} and save {saved}", s.lanes),
        );
        change.gain = (cost * MARGIN[0] <= saved * MARGIN[1]).then(|| saved - cost)?;
        let f = &*s.m.f;
        let made = (change.stores.iter().map(|it| it.new.b))
            .chain(change.replaced.iter().map(|it| it.value));
        change.ingredients = Self::ingredients(
            f,
            made.chain(change.phis.iter().flat_map(|&it| f.operands(it)))
                .chain(change.ingredients)
                .collect(),
        )?;
        let goes_into_itself =
            |it: &Outcome| f.at(it.of).floats() && change.ingredients.binary_search(&it.of).is_ok();
        if change.replaced.iter().any(goes_into_itself) {
            return no();
        }
        change.loads = core::mem::take(&mut s.inserted);
        change.uses.clone_from(&self.ledger.log);
        Some(change)
    }
    /// Changes nothing yet. Tells as well whether it might be done in the other way.
    fn attempt(
        &mut self,
        f: &mut Func,
        patterns: &mut Patterns,
        seeds: &[&Seed],
        count: usize,
        regroups: bool,
    ) -> (Option<Change>, bool) {
        let (mut graph, mut roots) = (Graph::new(f, &mut self.survey, count, regroups), Vec::new());
        let mut is_complete = true;
        for are_phis in [false, true] {
            let those = seeds
                .iter()
                .filter(|it| matches!(it, Seed::Phis(_)) == are_phis);
            for it in those {
                if !graph.is_too_large() {
                    graph.plant(it, &mut roots);
                }
            }
            is_complete = is_complete && graph.complete().is_some();
        }
        let is_mere_scalars = |it: u32| matches!(&graph.bundles[it as usize].made, Made::Gathered(all) if all.iter().filter(|it| matches!(it, Source::Scalar(_))).count() > 1);
        roots.retain(|it| match it {
            Root::Stores {
                of,
                are_read_at_once,
                ..
            } => *are_read_at_once || !is_mere_scalars(*of),
            Root::Total { of, .. } => !of.iter().any(|it| is_mere_scalars(it.0)),
            Root::Phis(of) => matches!(graph.bundles[*of as usize].made, Made::Phis(_)),
        });
        for it in &roots {
            is_complete = is_complete
                && match it {
                    Root::Stores { of, .. } | Root::Phis(of) => graph.visit(*of).is_some(),
                    Root::Total { of, .. } => of.iter().all(|it| graph.visit(it.0).is_some()),
                };
        }
        is_complete = is_complete && !roots.is_empty() && graph.visit_operands_of_phis().is_some();
        let (could_regroup, bundles) = (graph.could_regroup, graph.into_bundles());
        self.patience = self.patience.saturating_sub(bundles.len() as u32);
        if !is_complete {
            return (None, could_regroup);
        }
        #[cfg(debug_assertions)]
        for (it, i) in bundles.iter().zip(0..).filter(|it| it.0.v != 0) {
            crate::opt::debug::tell("bundles", format_args!("{i}: {:?} {:?}", it.lanes, it.made));
        }
        let computed = bundles
            .iter()
            .filter(|it| it.v != 0 && !matches!(it.made, Made::Same | Made::Gathered(_)));
        let stores = roots.iter().filter_map(|it| {
            if let Root::Stores { last, .. } = it {
                Some(last)
            } else {
                None
            }
        });
        let depths =
            (computed.flat_map(|it| &it.lanes).chain(stores)).map(|&it| self.survey.depth_of(it));
        self.ledger.deepest = depths.fold(0, u8::max);
        let scalars = self.settle_accounts(f, &bundles, &roots);
        let &Survey { c, objects, .. } = &self.survey;
        let weights = (0..=c.loops.len() as u16)
            .map(|it| self.ledger.weight_at(self.survey.depth_at(it)))
            .collect();
        let weight = |it: &Bundle| {
            Some((
                it.v,
                self.ledger
                    .weight_at(it.lanes.iter().map(|&it| self.survey.depth_of(it)).max()?),
            ))
        };
        let is_computed = |it: &&Bundle| it.v != 0 && matches!(it.made, Made::Alike(..));
        let mut weights_of_bundles: Vec<(V, u32)> = bundles
            .iter()
            .filter(is_computed)
            .filter_map(weight)
            .collect();
        weights_of_bundles.sort_numbers();
        let mut plan = Plan::new(c, objects.world, objects, Shape::default(), STANDS_IN);
        plan.bundles = bundles;
        let mut s = Stage::new(
            &mut plan,
            f,
            patterns,
            Size {
                bytes: 16,
                lanes: count as u32,
                runs_once: true,
            },
        );
        (s.m.cost, s.m.weights, s.weights_of_bundles) = (0, weights, weights_of_bundles);
        let change = self.build(&mut s, roots, scalars);
        self.ledger.undo(0);
        self.ledger.expelled.clear();
        self.ledger.saved = 0;
        (change, could_regroup)
    }
    fn carry_out(&mut self, f: &mut Func, change: Change) -> bool {
        let Survey { order, objects, .. } = &self.survey;
        for &[ahead_of, load] in &change.loads {
            let at = order.place_of(f, ahead_of);
            f.block_mut(f.block_of[load]).insts.insert(at, load);
        }
        let can_wait = |it: &Joined| {
            f.at(it.behind).op != PHI && order.last_of(f, objects, &it.old, it.behind).is_some()
        };
        if !change.stores.iter().all(can_wait) || !may!(f, "rows") {
            for [_, load] in change.loads {
                f.block_mut(f.block_of[load]).insts.retain(|&it| it != load);
            }
            return false;
        }
        for Joined { old, new, behind } in change.stores {
            if !old.contains(&behind) {
                // The scope may have come to an end by then.
                let first = old.iter().map(|&it| order.place_of(f, it)).min();
                let (b, last) = (f.block_of[behind], order.place_of(f, behind));
                for at in first.unwrap_or(last)..=last {
                    for it in Vec::from_iter(f.operands(f.block(b).insts[at])) {
                        f.keep_apart(it);
                    }
                }
            }
            old.iter()
                .for_each(|&it| f.insts[it] = Inst::new(NOP, VOID, 0, 0, 0, 0));
            let (b, next) = (f.block_of[behind], order.place_of(f, behind) + 1);
            let parts = f.block(b).insts[next..].iter();
            let parts = parts.take_while(|&&it| f.at(it).op == PART).count();
            f.insert(b, next + parts, new);
        }
        for v in change.ingredients {
            if let Some(it) = self.has_new_users.get_mut(v as usize) {
                *it = true;
            }
        }
        for phi in change.phis {
            f.block_mut(f.block_of[phi]).phis.push(phi);
        }
        for (v, by) in change.uses {
            if f.uses[v] != u8::MAX {
                f.uses[v] = f.uses[v].saturating_add_signed(by as i8);
            }
        }
        for Outcome { of, value } in change.replaced {
            if f.at(of).op == PHI {
                f.block_mut(f.block_of[of]).phis.retain(|&it| it != of);
            }
            f.replace(of, value);
        }
        true
    }
    fn try_with(
        &mut self,
        f: &mut Func,
        patterns: &mut Patterns,
        seeds: &[&Seed],
        count: usize,
    ) -> bool {
        if self.patience == 0 {
            return false;
        }
        let (mut best, could_regroup) = self.attempt(f, patterns, seeds, count, false);
        if could_regroup {
            let other = self.attempt(f, patterns, seeds, count, true).0;
            best = best.into_iter().chain(other).max_by_key(|it| it.gain);
        }
        best.is_some_and(|it| self.carry_out(f, it))
    }
}

/// Uses have been counted. A sweep has to follow.
pub(in crate::opt) fn join_operations(
    f: &mut Func,
    c: &Cfg,
    world: &World<'_>,
    patterns: &mut Patterns,
) -> bool {
    if c.is_irreducible
        || c.loops.len() >= STANDS_IN as usize
        || f.flags & (FN_STRICT | FN_TWICE) != 0
    {
        return false;
    }
    let seeds = find_seeds(f, c, patterns);
    if seeds.is_empty() {
        return false;
    }
    f.find_ranks(c);
    let objects = Objects::of(f, c, world);
    let ledger = Ledger {
        balance: vec![0; f.insts.len()],
        ..Ledger::default()
    };
    let mut finder = Finder {
        survey: Survey::of(f, c, &objects),
        users: f.users(c),
        ledger,
        has_new_users: vec![false; f.insts.len()],
        patience: 4000,
    };
    let mut has_changed = false;
    for mut left in groups_of(f, &seeds) {
        for count in [16, 8, 4, 2] {
            let (fit, others): (Vec<usize>, Vec<usize>) =
                left.iter().partition(|&&it| seeds[it].fits(f, count));
            let all: Vec<&Seed> = fit.iter().map(|&it| &seeds[it]).collect();
            let before = left.len();
            if !all.is_empty() && finder.try_with(f, patterns, &all, count) {
                left = others;
            } else if all.len() > 1 {
                left.retain(|it| {
                    !fit.contains(it) || !finder.try_with(f, patterns, &[&seeds[*it]], count)
                });
            }
            has_changed |= left.len() != before;
        }
    }
    if !has_changed {
        f.count_uses(&c.order);
    }
    has_changed
}
