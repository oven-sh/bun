//! Several turns of a loop at once. What is left of them is done by the loop as it is.
mod bundles;
mod flat;
mod groups;
mod idioms;
mod later;
mod maker;
mod masks;
mod memory;
mod neon;
mod picks;
mod rows;
mod stage;
mod steps;
mod totals;
mod values;
mod widths;

use super::World;
use super::alias::Objects;
use super::cfg::{Cfg, Lists};
use super::fold::{EQUAL, GREATER, LESS, is_unsigned, orders_of};
use super::func::*;
use super::known::*;
use super::library::IF_AVX2;
use super::repair::Copier;
use super::unroll::MOST_TO_UNROLL;
use crate::asm::{MEANS_FUNCTION, OF_OPTIMIZER, Patterns, SHIFT_OF_SIZE};
use crate::features::{AVX, AVX2, Features};
use crate::ir::*;
use crate::lex::{self, AMP, BAR, CARET, EQ, GE, GT, LE, LT, MINUS, NE, PLUS, SLASH, STAR};
use crate::target::Arch;
use crate::vector::{Element, Registers, lanes, letter_for, size_of};
pub(super) use later::add_lanes_later;
use maker::Maker;
pub(super) use masks::{choose_by_masks, take_out_lanes};
pub(super) use neon::join_instructions;
pub(super) use rows::join_operations;
use stage::{Built, Progress, Stage};
use steps::Faith;
use widths::{real, whole};

const MOST_LANES: u32 = 128;

#[track_caller]
fn no<T>() -> Option<T> {
    #[cfg(debug_assertions)]
    super::debug::tell(
        "why",
        format_args!("no vectors: {}", core::panic::Location::caller()),
    );
    None
}

/// Sums and small multiples of such numbers do not overflow.
fn is_moderate(number: i64) -> bool {
    number.unsigned_abs() >> 40 == 0
}

/// What it takes to check, to set up and to choose among the new loops.
const STEPS_TO_GET_GOING: u32 = 32;

/// The registers over which the lanes are spread.
type Parts = Vec<V>;

#[derive(Copy, Clone, Default)]
struct Shape {
    number: u32,
    head: B,
    ahead: B,
    back: B,
    /// Among the predecessors of the head.
    index_of_back: u32,
    /// The block that decides whether there is another turn.
    test: B,
    exit: B,
}

/// `start` in the first turn.
#[derive(Copy, Clone, PartialEq)]
struct Affine {
    start: V,
    step: i64,
}

#[derive(Copy, Clone)]
struct Access {
    v: V,
    at: Affine,
    size: i64,
    /// Of a store: the value, and the condition, if there is one.
    value: V,
    holds: V,
    /// It takes place in every turn.
    is_certain: bool,
    /// It might as well.
    is_harmless: bool,
    /// In the old loop and in the new one.
    number: u32,
    place: u32,
    manner: Manner,
}

#[derive(Copy, Clone, PartialEq)]
enum Manner {
    InARow,
    /// At the same address in all turns.
    Stays,
    /// With the number of the group.
    InGroup(u32),
    OneByOne,
    /// At an address that does not change by steps, somewhere in what `at` and `size` tell.
    LookedUp,
    /// A later store does it as well.
    Merged,
    /// Only in the lanes in which the condition holds.
    Masked,
}

/// Accesses to the pieces of what lies in a row.
struct Group {
    /// The lowest address.
    at: Affine,
    /// Its distance from what the addresses of the members have in common.
    offset: i64,
    /// In each turn. What lies between them and those of the next turn is left alone.
    bytes: u32,
    /// By their numbers, in the order of the addresses.
    members: Vec<u32>,
}

/// What lies at an address that does not change, and is written in the loop.
struct Kept {
    address: V,
    /// One of the stores.
    store: V,
    /// What it has at the beginning of a turn, or zero if that does not matter, and ahead of the loop.
    phi: V,
    first: V,
    now: V,
    is_read: bool,
    is_written_for_sure: bool,
}

impl Access {
    fn is_store(&self) -> bool {
        self.value != 0
    }
    /// Within a turn of the old loop.
    fn order(&self) -> (u32, bool) {
        (self.number, self.is_store())
    }
}

#[derive(Copy, Clone, PartialEq)]
enum Combine {
    By(u8),
    /// As `as_extreme` tells.
    Extreme(u8),
}

/// The order in which its parts come together does not matter.
#[derive(Copy, Clone, PartialEq)]
struct Total {
    how: Combine,
    /// In each turn.
    more: V,
    /// What cuts off the upper bits, or zero.
    wrapper: V,
    element: Element,
    /// How it is extended in the end.
    is_unsigned: bool,
    /// A lane may, though the sum of all does not.
    may_wrap: bool,
}

impl Default for Total {
    fn default() -> Total {
        Total {
            how: Combine::By(ADD),
            more: 0,
            wrapper: 0,
            element: whole(1, false),
            is_unsigned: false,
            may_wrap: false,
        }
    }
}

#[derive(Copy, Clone, PartialEq)]
enum Kind {
    Counter(i64),
    Total(Total),
    /// A value of the turn before.
    Former,
    /// It goes through the lanes one after the other.
    InOrder,
}

/// From one turn to the next.
#[derive(Copy, Clone)]
struct Carried {
    phi: V,
    first: V,
    next: V,
    /// The same, in the loop that has branches.
    as_written: V,
    kind: Kind,
    /// The loop has no such phi.
    is_in_memory: bool,
}

struct MadeOf {
    v: V,
    phis: u64,
    level: u32,
}

#[derive(Copy, Clone)]
struct Size {
    /// Of a register.
    bytes: u32,
    lanes: u32,
    /// Fewer than twice as many turns are left.
    runs_once: bool,
}

impl Size {
    const ANY: Size = Size {
        bytes: 16,
        lanes: 16,
        runs_once: false,
    };
}

/// What the new loops leave for a value of the old one.
struct Outcome {
    of: V,
    value: V,
}

struct Plan<'a> {
    c: &'a Cfg,
    world: &'a World<'a>,
    objects: &'a Objects<'a>,
    shape: Shape,
    /// Of what changes in the loop.
    rank: u16,
    patience: u32,
    /// By the number among the blocks: a bit for each through which all ways from it lead.
    on_all_ways: Vec<u32>,
    /// To the loop without branches.
    flat: Copier,
    /// Loads that go ahead of the loop, and those among them that have had a store ahead of them.
    hoisted: Vec<V>,
    late: Vec<V>,
    /// A load has been taken to find what it only finds if the checks are passed.
    relies_on_checks: bool,
    /// What does not change after all, and its value.
    same: Vec<(V, V)>,
    kept: Vec<Kept>,
    /// They float, though they may trap.
    divisions: Vec<V>,
    accesses: Vec<Access>,
    /// Stores of which the second is taken to leave alone what the first has written in the same turn.
    apart: Vec<[V; 2]>,
    groups: Vec<Group>,
    /// Loads and their addresses.
    looked_up: Vec<(V, V)>,
    /// More is read than a turn reads, up to what the next one does.
    reads_ahead: bool,
    /// The last turn need not be left to the old loop.
    may_finish: bool,
    /// The slot that takes what is not to be written.
    dump: u32,
    carried: Vec<Carried>,
    made_of: Vec<MadeOf>,
    /// By access, as `phis_in` tells.
    in_addresses: Vec<(V, u64)>,
    affine: Vec<(V, Affine)>,
    /// With `SEXT` or `ZEXT`, for what `stays_in_range` asks.
    in_range: Vec<(V, u8)>,
    to_check: Vec<(u8, Affine)>,
    /// All have to hold.
    conditions: Vec<V>,
    goes_on: V,
    tested: (u8, [Affine; 2]),
    /// There are at least so many.
    turns: V,
    cost_of_turn: u32,
    /// The last turn has the first lane.
    goes_down: bool,
    /// The same is done to all members of groups, so that it does not matter which lanes they get.
    has_members_alike: bool,
    /// In place of a loop.
    bundles: Vec<bundles::Bundle>,
}

impl Shape {
    fn of(f: &Func, c: &Cfg, number: u32) -> Option<Shape> {
        const MOST_BLOCKS: usize = 24;
        let it = &c.loops[number as usize];
        let (head, ahead) = (it.header, c.idom(it.header));
        let &[x, y] = &f.block(head).preds[..] else {
            return None;
        };
        let back = if x == ahead { y } else { x };
        let &[test] = &f.block(back).preds[..] else {
            return None;
        };
        let &[yes, no] = &f.block(test).succs[..] else {
            return None;
        };
        let exit = yes + no - back;
        let is_plain = |&v: &V| match *f.at(v) {
            d if matches!(d.op, LOAD | STORE) => d.fl & (VOLATILE | IN_ORDER) == 0 && d.x <= F64,
            d => matches!(d.op, DIV..=UMOD | ASSUME | PREFETCH | JMP | BR),
        };
        let fits = |&b: &B| {
            c.loop_of[b as usize] == number
                && f.block(b).has_avx2 == f.block(head).has_avx2
                && f.block(b).insts.iter().all(is_plain)
                && f.block(b).phis.iter().all(|&it| f.ty(it) <= F64)
                && (b == test || f.block(b).succs.iter().all(|&to| c.is_in(to, number)))
        };
        (it.blocks.len() <= MOST_BLOCKS
            && f.block(ahead).succs[..] == [head]
            && f.is_empty(back)
            && f.end(test).op == BR
            && !c.is_in(exit, number)
            && f.block(exit).phis.is_empty()
            && !f.block(head).is_cold
            && f.block(head).done & HAS_BEEN_WIDENED == 0
            && it.blocks.iter().all(fits))
        .then_some(Shape {
            number,
            head,
            ahead,
            back,
            index_of_back: (y == back) as u32,
            test,
            exit,
        })
    }
}

impl Func {
    /// Returns the block in which it holds.
    fn go_on_if(&mut self, from: B, condition: V, hint: u8, otherwise: B) -> B {
        if self.constant(condition) == Some(1) {
            return from;
        }
        let to = [self.new_block(), self.new_block()];
        self.branch(from, condition, hint, to);
        self.jump(to[1], otherwise);
        to[0]
    }
}

/// A loop that may be skipped.
struct Step {
    built: Built,
    conditions: [V; 2],
    skipped: B,
    behind: B,
}

impl<'a> Plan<'a> {
    fn new(
        c: &'a Cfg,
        world: &'a World<'a>,
        objects: &'a Objects<'a>,
        shape: Shape,
        rank: u16,
    ) -> Plan<'a> {
        let nothing = Affine { start: 0, step: 0 };
        Plan {
            c,
            world,
            objects,
            shape,
            rank,
            patience: 200,
            on_all_ways: Vec::new(),
            flat: Copier::default(),
            hoisted: Vec::new(),
            late: Vec::new(),
            relies_on_checks: false,
            same: Vec::new(),
            kept: Vec::new(),
            divisions: Vec::new(),
            accesses: Vec::new(),
            apart: Vec::new(),
            groups: Vec::new(),
            looked_up: Vec::new(),
            reads_ahead: false,
            may_finish: false,
            dump: NONE,
            carried: Vec::new(),
            made_of: Vec::new(),
            in_addresses: Vec::new(),
            affine: Vec::new(),
            in_range: Vec::new(),
            to_check: Vec::new(),
            conditions: Vec::new(),
            goes_on: 0,
            tested: (0, [nothing; 2]),
            turns: 0,
            cost_of_turn: 0,
            goes_down: false,
            has_members_alike: false,
            bundles: Vec::new(),
        }
    }
    fn blocks(&self) -> &'a [B] {
        &self.c.loops[self.shape.number as usize].blocks
    }
    fn users_outside(&self, f: &Func, users: &Lists) -> Vec<V> {
        let own = self
            .blocks()
            .iter()
            .flat_map(|&b| f.block(b).phis.iter().chain(&f.block(b).insts));
        let (mut work, mut seen, mut all): (Vec<V>, Vec<V>, Vec<V>) =
            (own.copied().collect(), Vec::new(), Vec::new());
        while let Some(v) = work.pop() {
            for &user in users.at(v) {
                if let Err(at) = seen.binary_search(&user) {
                    seen.insert(at, user);
                    if f.at(user).floats() {
                        work.push(user);
                    } else if !self.c.is_in(f.block_of[user], self.shape.number) {
                        all.push(user);
                    }
                }
            }
        }
        all
    }
    /// In the last turn that the new loops take.
    fn is_known_in_the_end(&self, f: &Func, v: V, patience: &mut u32) -> bool {
        let is_kept = |it: &Carried| match it.kind {
            Kind::Counter(_) => [it.phi, it.next, it.as_written].contains(&v),
            _ => [it.next, it.as_written].contains(&v),
        };
        *patience = patience.saturating_sub(1);
        f.rank[v] < self.rank
            || (f.rank[v] > self.rank && !f.at(v).floats())
            || self.carried.iter().any(is_kept)
            || self.same.iter().any(|it| it.0 == v)
            || (*patience != 0
                && f.at(v).floats()
                && !self.divisions.contains(&v)
                && (f.operands(v)).all(|it| self.is_known_in_the_end(f, it, patience)))
    }
    fn outcomes(&self, f: &mut Func, results: &[V]) -> Vec<Outcome> {
        let mut all: Vec<Outcome> = (self.same.iter())
            .map(|&(of, value)| Outcome { of, value })
            .collect();
        for (it, &value) in self.carried.iter().zip(results) {
            let own = [it.next, it.as_written].into_iter();
            all.extend((own.filter(|&of| self.varies(f, of))).map(|of| Outcome { of, value }));
            if let Kind::Counter(step) = it.kind {
                all.push(Outcome {
                    of: it.phi,
                    value: f.plus(value, -step),
                });
            }
        }
        all
    }
    fn try_to_build(
        &mut self,
        f: &mut Func,
        patterns: &mut Patterns,
        size: Size,
        from: &Progress,
    ) -> Option<Built> {
        let (end, count) = (
            f.with_constant(AND, self.turns, -(size.lanes as i64)),
            f.blocks.len(),
        );
        let built = Stage::build(self, f, patterns, size, (from, end));
        let turns = f.constant(self.turns).filter(|&it| it <= 16);
        let is_short = match turns {
            Some(turns) => turns as u32 * self.cost_of_turn <= MOST_TO_UNROLL,
            None => f.known[self.turns].hi <= 8,
        };
        let built = built.filter(|it| {
            it.cost * 5 <= self.cost_of_turn * size.lanes * 4
                && !(it.has_singles && is_short)
                && (it.kept < 8 || it.registers <= if f.is_arm64() { 32 } else { 18 })
        });
        if built.is_none() {
            f.blocks.truncate(count);
        }
        built
    }
    /// Returns how far things have got behind it.
    fn step(
        &self,
        f: &mut Func,
        built: Built,
        conditions: [V; 2],
        from: &Progress,
    ) -> (Step, Progress) {
        let (skipped, behind) = (f.new_block(), f.new_block());
        f.jump(built.exit, behind);
        f.jump(skipped, behind);
        let always_runs = conditions.iter().all(|&it| f.constant(it) == Some(1));
        let mut either = |a: V, b: V| {
            if always_runs || a == 0 {
                return a;
            }
            f.phi_among(behind, &[a, b])
        };
        let progress = Progress {
            turns: either(built.progress.turns, from.turns),
            values: (built.progress.values.iter().zip(&from.values))
                .map(|(&a, &b)| either(a, b))
                .collect(),
        };
        (
            Step {
                built,
                conditions,
                skipped,
                behind,
            },
            progress,
        )
    }
    fn build_steps(
        &mut self,
        f: &mut Func,
        patterns: &mut Patterns,
    ) -> Option<(Vec<Step>, Progress, [u32; 2])> {
        let most = (self.most_turns_at_once(f) as i64).min(f.known[self.turns].hi);
        let most = 1 << most.checked_ilog2().or_else(|| no())?;
        Stage::choose_elements(self, f, patterns);
        let totals = self.carried.iter().filter_map(|it| match it.kind {
            Kind::Total(it) => Some(16 / it.element.size),
            _ => None,
        });
        let (least, start) = (
            totals.fold(2, u32::max),
            Stage::beginning(self, f, patterns),
        );
        let symbol = self.world.library[IF_AVX2 as usize];
        let may_be_wide = !f.is_arm64()
            && (f.features & AVX2 != 0
                || (f.flags & (FN_256 | FN_512) == 0 && !self.world.link.runs_here()));
        let mut probe = |bytes: u32| {
            let count = f.blocks.len();
            let built = Stage::build(
                self,
                f,
                patterns,
                Size {
                    bytes,
                    lanes: bytes,
                    runs_once: false,
                },
                (&start, self.turns),
            );
            f.blocks.truncate(count);
            built.map(|it| it.widest)
        };
        let narrow = probe(16);
        let widest = narrow.or_else(|| may_be_wide.then(|| probe(32))?);
        let widest = widest.filter(|&it| it != 0)?;
        let few = (16 / widest).min(most).max(least);
        let is_short = narrow.is_some()
            && f.features & AVX2 == 0
            && f.known[self.turns].hi <= (64 / widest) as i64;
        let bytes = if may_be_wide && !is_short { 32 } else { 16 };
        let (mut steps, mut progress, mut range) = (Vec::new(), start, [MOST_LANES, 0]);
        let registers = if f.is_arm64() { 24 } else { 12 };
        // A few of them take as long as they take, however fast the rest is.
        let in_order = (self.carried.iter()).filter(|it| it.kind == Kind::InOrder);
        let in_order = in_order.count() as u32;
        for lanes in [4, 2, 1].map(|it| it * bytes / widest) {
            if lanes > most
                || lanes < least
                || (lanes <= few && narrow.is_some())
                || (in_order != 0 && lanes > in_order * (4 << f.is_arm64() as u32))
            {
                continue;
            }
            let count = f.blocks.len();
            let Some(built) = self.try_to_build(
                f,
                patterns,
                Size {
                    bytes,
                    lanes,
                    runs_once: false,
                },
                &progress,
            ) else {
                continue;
            };
            if lanes * widest > bytes && (built.registers > registers || built.cost > 64) {
                f.blocks.truncate(count);
                continue;
            }
            let (bound, zero) = (f.int(I64, lanes as i64), f.int(I64, 0));
            let has_it = match bytes > 16 && f.features & AVX2 == 0 {
                true => {
                    let word = f.intern(Inst::new(
                        GADDR,
                        I64,
                        THROUGH_WORD | MAY_BE_NULL,
                        symbol,
                        0,
                        0,
                    ));
                    f.cmp(C_NE, word, zero)
                }
                false => f.int(I32, 1),
            };
            let conditions = [f.cmp(C_GE, self.turns, bound), has_it];
            let step;
            (step, progress) = self.step(f, built, conditions, &progress);
            steps.push(step);
            range = [lanes; 2];
            break;
        }
        let has_room_between = few == 2 && range[1] > 4;
        let (always, wide, mut lanes) =
            (f.int(I32, 1), steps.len(), few << has_room_between as u32);
        let is_counted = f.constant(self.turns).is_some();
        let pays = |it: &Self, lanes: u32| lanes * it.cost_of_turn >= STEPS_TO_GET_GOING;
        let may_begin_lower = !is_counted
            && !self.has_members_alike
            && few / 2 >= least.max(4)
            && pays(self, few / 2);
        while narrow.is_some()
            && lanes >= least
            && lanes <= most
            && (lanes == few || is_counted || lanes >= 4)
        {
            let end = f.with_constant(AND, self.turns, -(lanes as i64));
            let (has_more, is_first) = (f.cmp(C_NE, progress.turns, end), steps.len() == wide);
            if f.constant(has_more) != Some(0) {
                let size = Size {
                    bytes: 16,
                    lanes,
                    runs_once: !is_first,
                };
                let Some(built) = self.try_to_build(f, patterns, size, &progress) else {
                    if lanes <= few {
                        break;
                    }
                    lanes = few;
                    continue;
                };
                let always_runs = steps.is_empty() && !may_begin_lower;
                let condition = if always_runs { always } else { has_more };
                let step;
                (step, progress) = self.step(f, built, [condition, always], &progress);
                steps.push(step);
                if lanes >= few || (may_begin_lower && pays(self, lanes)) {
                    range = [lanes, range[1].max(lanes)];
                }
            }
            lanes /= 2;
        }
        if let ([only], 1) = (&mut steps[..], wide) {
            // Whoever gets there runs it.
            self.conditions
                .push(core::mem::replace(&mut only.conditions, [always; 2])[1]);
        }
        (!steps.is_empty())
            .then_some((steps, progress, range))
            .or_else(|| no())
    }

    /// Returns what takes the place of values of the loop behind it.
    fn run(
        &mut self,
        f: &mut Func,
        patterns: &mut Patterns,
        users: &Lists,
    ) -> Option<Vec<Outcome>> {
        let Shape {
            head,
            ahead,
            back,
            test,
            exit,
            index_of_back,
            ..
        } = self.shape;
        let first_new = f.insts.n();
        self.flatten(f)?;
        self.goes_on = self.flat.value(f, f.end(test).a);
        if f.block(test).succs[0] != back {
            self.goes_on = f.negated(self.goes_on);
        }
        self.look_at_phis(f)?;
        self.count_turns(f)?;
        self.find_steps_of_accesses(f)?;
        self.choose_manners(f)?;
        self.read_in_time_for_phis(f)?;
        let directions = self.accesses.iter().map(|it| it.at.step.signum());
        self.goes_down = directions.sum::<i64>() < 0;
        self.has_members_alike = self.are_members_alike(f);
        let (outside, mut patience) = (self.users_outside(f, users), 200);
        let stays = |it: &&Access| it.is_store() && it.manner == Manner::Stays;
        let needed = outside.iter().flat_map(|&it| f.operands(it));
        let may_finish = !self.reads_ahead
            && (needed.chain(self.accesses.iter().filter(stays).map(|it| it.value)))
                .all(|it| self.is_known_in_the_end(f, it, &mut patience));
        self.may_finish = may_finish;
        if !may_finish {
            self.turns = f.plus(self.turns, -1);
        }
        let (steps, progress, [least, most]) = self.build_steps(f, patterns)?;
        let results = Stage::results(self, f, patterns, &progress)?;
        self.check_distances(f, most)?;
        self.check_ranges(f)?;
        let paying = match f.constant(self.turns) {
            Some(_) => 0,
            None => (STEPS_TO_GET_GOING + self.conditions.len().saturating_sub(1) as u32 * 4)
                .div_ceil(self.cost_of_turn.max(1)),
        };
        let least = f.int(I64, least.max(paying) as i64);
        let are_enough = f.cmp(C_GE, self.turns, least);
        self.conditions.insert(0, are_enough);
        if self.conditions.iter().any(|&it| f.constant(it) == Some(0)) || !may!(f, "vectors {head}")
        {
            return no();
        }
        // What happens in one scope and in another is no longer in order.
        (self.accesses.iter()).for_each(|it| f.keep_apart(it.at.start));
        #[cfg(debug_assertions)]
        super::debug::tell("why", format_args!("vectors: {most} lanes"));

        let [refused, rest] = [(); 2].map(|()| f.new_block());
        let it = f.block_mut(ahead);
        it.insts.pop();
        it.insts.extend(&self.hoisted);
        it.succs.clear();
        let mut at = ahead;
        for (i, &condition) in self.conditions.iter().enumerate() {
            at = f.go_on_if(at, condition, (i != 0) as u8 * LIKELY, refused);
        }
        for step in steps {
            at = f.go_on_if(at, step.conditions[0], 0, step.skipped);
            at = f.go_on_if(at, step.conditions[1], LIKELY, step.skipped);
            f.jump(at, step.built.entry);
            at = step.behind;
        }
        let (outcomes, mut copier) = (self.outcomes(f, &results), Copier::default());
        copier.begin();
        outcomes.iter().for_each(|it| copier.note(it.of, it.value));
        let is_read_first = |it: &Access| {
            self.kept
                .iter()
                .any(|kept| kept.store == it.v && kept.phi != 0)
        };
        for it in self
            .accesses
            .iter()
            .filter(stays)
            .filter(|it| may_finish || is_read_first(it))
        {
            let (a, b) = (it.at.start, copier.value(f, it.value));
            f.append(
                at,
                Inst {
                    a,
                    b,
                    ..*f.at(it.v)
                },
            );
        }
        let mut behind = Vec::new();
        if may_finish {
            let (last, (cc, [x, y])) = (f.plus(progress.turns, -1), self.tested);
            let (x, y) = (x.at(f, last), y.at(f, last));
            let goes_on = f.cmp(cc, x, y);
            f.split_edge(test, exit);
            let to = [f.new_block(), f.new_block()];
            f.branch(at, goes_on, 0, to);
            f.jump(to[1], exit);
            at = to[0];
            copier.begin();
            let is_in_memory = |v: V| {
                let mut all = self.carried.iter().filter(|_| v >= first_new);
                all.any(|it| it.is_in_memory && [it.phi, it.next].contains(&v))
            };
            for it in outcomes
                .iter()
                .filter(|it| !outside.is_empty() && !is_in_memory(it.of))
            {
                let phi = f.phi_of(exit, f.ty(it.of), &[it.of, it.value]);
                (f.known[phi], f.rank[phi]) = (f.known[it.of], self.c.rank(exit));
                copier.note(it.of, phi);
                behind.push(Outcome {
                    of: it.of,
                    value: phi,
                });
            }
            for v in outside {
                if f.at(v).op != PHI {
                    each_operand!(f, v, |it| copier.value(f, it));
                    continue;
                }
                for i in 0..f.block(f.block_of[v]).preds.len() as u32 {
                    let value = copier.value(f, f.incoming(v, i));
                    f.set_incoming(v, i, value);
                }
            }
        }
        f.block_mut(head).done |= HAS_BEEN_WIDENED;
        f.jump(refused, rest);
        f.jump(at, rest);
        f.append(rest, Inst::new(JMP, VOID, 0, 0, 0, 0));
        f.block_mut(rest).succs.push(head);
        f.replace_pred(head, ahead, rest);
        for (it, result) in self
            .carried
            .iter()
            .zip(results)
            .filter(|it| !it.0.is_in_memory)
        {
            let phi = f.phi_of(rest, f.ty(it.phi), &[it.first, result]);
            f.known[phi] = f.known[it.phi];
            f.set_incoming(it.phi, 1 - index_of_back, phi);
        }
        Some(behind)
    }
}

/// Uses have been counted.
pub(super) fn use_vectors(
    f: &mut Func,
    c: &Cfg,
    world: &World<'_>,
    patterns: &mut Patterns,
) -> bool {
    if c.is_irreducible || c.loops.len() >= 0xffff || f.flags & (FN_STRICT | FN_TWICE) != 0 {
        return false;
    }
    let numbers = (0..c.loops.len() as u32).rev();
    let shapes: Vec<Shape> = numbers.filter_map(|l| Shape::of(f, c, l)).collect();
    if shapes.is_empty() {
        return false;
    }
    f.find_ranks(c);
    let (mut objects, users, mut has_changed) = (Objects::of(f, c, world), f.users(c), false);
    for shape in shapes {
        let mut plan = Plan::new(c, world, &objects, shape, c.rank(shape.head));
        let count = f.blocks.len();
        match plan.run(f, patterns, &users) {
            Some(behind) => {
                (behind.iter()).for_each(|it| objects.note_stand_in(f, it.value, it.of));
                has_changed = true;
            }
            None => f.blocks.truncate(count),
        }
    }
    if !has_changed {
        f.count_uses(&c.order);
    }
    has_changed
}
