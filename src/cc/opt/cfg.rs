//! Order, dominators, loops and frequencies of the blocks.
use super::func::*;
use crate::ir::*;

#[derive(Clone)]
pub(super) struct Loop {
    pub(super) header: B,
    pub(super) parent: u32,
    /// From 1 on.
    pub(super) depth: u32,
    /// With those of the loops in it. The header comes first.
    pub(super) blocks: Vec<B>,
}

/// Where a block stands among the dominators.
#[derive(Copy, Clone)]
struct InTree {
    idom: B,
    height: u32,
    /// In `walk`: its own place, and the first behind all that it dominates.
    entered: u32,
    left: u32,
}

pub(super) struct Reached {
    /// Reverse postorder.
    pub(super) order: Vec<B>,
    index: Vec<u32>,
}

#[derive(Default)]
pub(super) struct Cfg {
    /// Reverse postorder.
    pub(super) order: Vec<B>,
    pub(super) index: Vec<u32>,
    /// The tree of dominators in preorder, where those come first that do so in `order`.
    pub(super) walk: Vec<B>,
    tree: Vec<InTree>,
    /// The innermost.
    pub(super) loop_of: Vec<u32>,
    /// Inner ones come first.
    pub(super) loops: Vec<Loop>,
    pub(super) is_irreducible: bool,
    /// The successors of all blocks, each list behind its length.
    edges: Vec<u32>,
}

/// Works on any graph whose first node is the entry.
pub(super) trait Graph {
    fn count(&self) -> usize;
    fn succs(&self, b: B) -> &[B];
    fn preds(&self, b: B) -> &[B];
}

impl Graph for Func {
    fn count(&self) -> usize {
        self.blocks.len()
    }
    fn succs(&self, b: B) -> &[B] {
        &self.block(b).succs
    }
    fn preds(&self, b: B) -> &[B] {
        &self.block(b).preds
    }
}

fn reverse_postorder(g: &impl Graph) -> Reached {
    let mut index = vec![NONE; g.count()];
    let (mut order, mut stack) = (Vec::with_capacity(g.count()), vec![(0, 0)]);
    index[0] = 0;
    while let Some((b, seen)) = stack.last_mut() {
        let succs = g.succs(*b);
        if *seen == succs.len() {
            order.push(*b);
            stack.pop();
            continue;
        }
        *seen += 1;
        let to = succs[succs.len() - *seen];
        if index[to as usize] == NONE {
            index[to as usize] = 0;
            stack.push((to, 0));
        }
    }
    Reached { order, index }.reversed()
}

impl Reached {
    fn reversed(mut self) -> Reached {
        self.order.reverse();
        for (i, &b) in self.order.iter().enumerate() {
            self.index[b as usize] = i as u32;
        }
        self
    }
}

impl Func {
    /// Does away with the rest.
    pub(super) fn what_is_reached(&mut self) -> Reached {
        let it = reverse_postorder(self);
        if it.order.len() != self.blocks.len() {
            for b in 0..self.blocks.len() as B {
                if it.index[b as usize] == NONE && !self.block(b).insts.is_empty() {
                    self.detach(b);
                }
            }
        }
        it
    }
}

impl Cfg {
    /// Does away with what cannot be reached.
    pub(super) fn of(f: &mut Func) -> Cfg {
        let reached = f.what_is_reached();
        let mut c = Cfg::with_order(f, reached);
        c.edges.reserve(f.blocks.len() * 5 / 2);
        for it in &f.blocks {
            c.edges.push(it.succs.len() as u32);
            c.edges.extend(&it.succs);
        }
        c
    }
    /// The blocks have not changed.
    pub(super) fn fits(&self, f: &Func) -> bool {
        let mut rest = &self.edges[..];
        let are_same = f.blocks.iter().all(|it| match rest {
            [count, more @ ..]
                if *count as usize == it.succs.len() && more.starts_with(&it.succs) =>
            {
                rest = &more[it.succs.len()..];
                true
            }
            _ => false,
        });
        are_same && rest.is_empty()
    }
    pub(super) fn renewed(self, f: &mut Func) -> Cfg {
        if self.fits(f) { self } else { Cfg::of(f) }
    }
    /// All that has edges can be reached.
    pub(super) fn of_graph(g: &impl Graph) -> Cfg {
        Cfg::with_order(g, reverse_postorder(g))
    }
    fn with_order(g: &impl Graph, Reached { order, index }: Reached) -> Cfg {
        let mut c = Cfg {
            order,
            index,
            ..Cfg::default()
        };
        let up = c.find_dominators(g);
        c.build_tree(&up);
        c.find_loops(g);
        c.fill_loops();
        c
    }
    // Cooper, Harvey and Kennedy, "A Simple, Fast Dominance Algorithm", on the numbers in `order`.
    fn find_dominators(&self, g: &impl Graph) -> Vec<u32> {
        let n = self.order.len();
        let mut up = vec![NONE; n];
        up[0] = 0;
        let (mut has_changed, mut goes_back) = (true, false);
        while has_changed {
            has_changed = false;
            for i in 1..n {
                let mut found = NONE;
                for &p in g.preds(self.order[i]) {
                    let mut p = self.index[p as usize];
                    goes_back |= p as usize >= i;
                    if up[p as usize] == NONE {
                        continue;
                    }
                    while found != NONE && found != p {
                        while p > found {
                            p = up[p as usize];
                        }
                        while found > p {
                            found = up[found as usize];
                        }
                    }
                    found = p;
                }
                has_changed |= up[i] != found;
                up[i] = found;
            }
            has_changed &= goes_back;
        }
        up
    }
    fn build_tree(&mut self, up: &[u32]) {
        let n = up.len();
        let mut size = vec![1u32; n];
        for i in (1..n).rev() {
            size[up[i] as usize] += size[i];
        }
        let nowhere = InTree {
            idom: NONE,
            height: 0,
            entered: NONE,
            left: 0,
        };
        self.tree = vec![nowhere; self.index.len()];
        let (mut walk, mut next) = (vec![0; n], vec![0u32; n]);
        for i in 0..n {
            let (b, above) = (self.order[i], up[i] as usize);
            let (idom, at) = (self.order[above], if i == 0 { 0 } else { next[above] });
            next[above] += size[i];
            next[i] = at + 1;
            self.tree[b as usize] = InTree {
                idom,
                height: self.height(idom) + (i != 0) as u32,
                entered: at,
                left: at + size[i],
            };
            walk[at as usize] = b;
        }
        self.walk = walk;
    }
    fn find_loops(&mut self, g: &impl Graph) {
        self.loop_of = vec![NONE; g.count()];
        let mut work = Vec::new();
        for i in (0..self.order.len()).rev() {
            let header = self.order[i];
            for &p in g.preds(header) {
                if self.dominates(header, p) {
                    work.push(p);
                } else if self.index[p as usize] as usize >= i {
                    self.is_irreducible = true;
                }
            }
            if work.is_empty() {
                continue;
            }
            let number = self.loops.len() as u32;
            self.loop_of[header as usize] = number;
            while let Some(b) = work.pop() {
                let mut inner = self.loop_of[b as usize];
                if inner == NONE {
                    self.loop_of[b as usize] = number;
                    work.extend(g.preds(b));
                    continue;
                }
                while inner != number && self.loops[inner as usize].parent != NONE {
                    inner = self.loops[inner as usize].parent;
                }
                if inner != number {
                    self.loops[inner as usize].parent = number;
                    let head = self.loops[inner as usize].header;
                    work.extend(g.preds(head).iter().filter(|&&p| !self.dominates(head, p)));
                }
            }
            self.loops.push(Loop {
                header,
                parent: NONE,
                depth: 0,
                blocks: Vec::new(),
            });
        }
    }
    fn fill_loops(&mut self) {
        for l in (0..self.loops.len()).rev() {
            let parent = self.loops[l].parent;
            self.loops[l].depth = 1 + self.loops.get(parent as usize).map_or(0, |it| it.depth);
        }
        for &b in &self.order {
            let mut l = self.loop_of[b as usize];
            while let Some(it) = self.loops.get_mut(l as usize) {
                it.blocks.push(b);
                l = it.parent;
            }
        }
    }
    #[inline(always)]
    pub(super) fn dominates(&self, a: B, b: B) -> bool {
        let (above, at) = (&self.tree[a as usize], self.entered(b));
        above.entered <= at && at < above.left
    }
    #[inline(always)]
    pub(super) fn idom(&self, b: B) -> B {
        self.tree[b as usize].idom
    }
    #[inline(always)]
    pub(super) fn height(&self, b: B) -> u32 {
        self.tree[b as usize].height
    }
    #[inline(always)]
    pub(super) fn entered(&self, b: B) -> u32 {
        self.tree[b as usize].entered
    }
    pub(super) fn common_dominator(&self, mut a: B, b: B) -> B {
        while !self.dominates(a, b) {
            a = self.idom(a);
        }
        a
    }
    /// The outermost of the loops that an edge leaves.
    fn last_left(&self, from: B, to: B) -> u32 {
        let mut l = self.loop_of[from as usize];
        while let outer = self.loops[l as usize].parent
            && outer != NONE
            && !self.is_in(to, outer)
        {
            l = outer;
        }
        l
    }
    pub(super) fn depth(&self, b: B) -> u32 {
        let l = self.loop_of[b as usize];
        self.loops.get(l as usize).map_or(0, |it| it.depth)
    }
    /// Loops that begin later have a higher one.
    pub(super) fn rank(&self, b: B) -> u16 {
        let count = self.loops.len() as u32;
        count.saturating_sub(self.loop_of[b as usize]).min(0xffff) as u16
    }
    pub(super) fn is_in(&self, b: B, l: u32) -> bool {
        let mut at = self.loop_of[b as usize];
        while at < l {
            at = self.loops[at as usize].parent;
        }
        at == l
    }
    pub(super) fn heads_loop(&self, b: B) -> bool {
        let l = self.loop_of.get(b as usize).map_or(NONE, |&it| it);
        (self.loops.get(l as usize)).is_some_and(|it| it.header == b)
    }
    /// Where what a block dominates ends, as lists that begin at `starts`.
    pub(super) fn frontiers(&self, g: &Func) -> Lists {
        let mut pairs = Vec::new();
        let mut last = vec![NONE; g.count()];
        for &to in self.order.iter().filter(|&&b| g.preds(b).len() > 1) {
            for &from in g.preds(to) {
                let mut runner = from;
                while runner != self.idom(to) && last[runner as usize] != to {
                    last[runner as usize] = to;
                    pairs.push([runner, to]);
                    runner = self.idom(runner);
                }
            }
        }
        Lists::of(g.count(), &pairs)
    }

    /// How often each block runs in a call. `chance` tells how probable the edge to a successor is.
    fn frequencies(&self, g: &impl Graph, chance: &dyn Fn(B, usize) -> f32) -> Vec<f32> {
        const MOST_TURNS: f32 = 64.0;
        let mut turns = vec![1.0f32; self.loops.len()];
        let mut freq = vec![0.0f32; g.count()];
        for l in 0..=self.loops.len() {
            let blocks = self.loops.get(l).map_or(&self.order, |it| &it.blocks);
            blocks.iter().for_each(|&b| freq[b as usize] = 0.0);
            freq[blocks[0] as usize] = 1.0;
            let mut back = 0.0;
            for &b in blocks {
                let inner = self.loop_of[b as usize] as usize;
                if inner != l && self.heads_loop(b) {
                    freq[b as usize] *= turns[inner];
                }
                for (i, &to) in g.succs(b).iter().enumerate() {
                    let share = freq[b as usize] * chance(b, i);
                    if self.index[to as usize] > self.index[b as usize] {
                        freq[to as usize] += share;
                    } else if to == blocks[0] {
                        back += share;
                    }
                }
            }
            if l < turns.len() {
                turns[l] = 1.0 / (1.0 - back).max(1.0 / MOST_TURNS);
            }
        }
        freq.iter_mut().for_each(|it| *it = it.clamp(1e-9, 1e9));
        freq
    }
}

/// A list of numbers for each number.
#[derive(Default)]
pub(super) struct Lists {
    starts: Vec<u32>,
    items: Vec<u32>,
}

impl Lists {
    /// Keeps the order of the pairs, in which the number of the list comes first.
    pub(super) fn of(count: usize, pairs: &[[u32; 2]]) -> Lists {
        let mut starts = vec![0; count + 2];
        pairs.iter().for_each(|it| starts[it[0] as usize + 2] += 1);
        for i in 2..starts.len() {
            starts[i] += starts[i - 1];
        }
        let mut items = vec![0; pairs.len()];
        for &[list, item] in pairs {
            items[starts[list as usize + 1] as usize] = item;
            starts[list as usize + 1] += 1;
        }
        Lists { starts, items }
    }
    #[inline(always)]
    pub(super) fn at(&self, list: u32) -> &[u32] {
        &self.items[self.starts[list as usize] as usize..self.starts[list as usize + 1] as usize]
    }
}

impl Func {
    fn tells_that_there_is(&self, symbol: u32, condition: V, holds: bool, depth: u32) -> bool {
        let d = self.at(condition);
        match (d.op, holds) {
            (CMP, _) => {
                (self.at(d.a).op, self.at(d.a).a) == (GADDR, symbol)
                    && d.x == if holds { C_NE } else { C_EQ }
                    && self.constant(d.b) == Some(0)
            }
            (AND, true) | (OR, false) if depth != 0 => [d.a, d.b]
                .iter()
                .any(|&it| self.tells_that_there_is(symbol, it, holds, depth - 1)),
            _ => false,
        }
    }
    /// From those of which it is known, and the tests for the symbol that comes with it.
    pub(super) fn find_blocks_with_avx2(&mut self, c: &Cfg, symbol: u32) {
        for &b in &c.order[1..] {
            if let [p] = self.block(b).preds[..]
                && self.end(p).op == BR
                && self.tells_that_there_is(symbol, self.end(p).a, self.block(p).succs[0] == b, 3)
            {
                self.block_mut(b).has_avx2 = true;
            }
        }
        let mut has_changed = c.order.iter().any(|&b| self.block(b).has_avx2);
        while core::mem::take(&mut has_changed) {
            for &b in &c.order[1..] {
                let it = self.block(b);
                let has_it = |&other: &B| self.block(other).has_avx2;
                let follows = has_it(&c.idom(b))
                    || it.preds.iter().all(|p| has_it(p) || c.dominates(b, *p))
                    || (matches!(&it.succs[..], [only] if has_it(only))
                        && (!self.has_proofs || it.insts.iter().all(|&v| self.is_passed(v))));
                has_changed |=
                    follows && !core::mem::replace(&mut self.block_mut(b).has_avx2, true);
            }
        }
    }
}

/// The blocks from which all ways lead to something that hardly ever happens.
pub(super) fn find_cold_blocks(f: &mut Func, c: &Cfg) {
    for &b in c.order.iter().rev() {
        let it = f.block(b);
        let is_cold = f.end(b).op == STOP
            || (!it.succs.is_empty() && it.succs.iter().all(|&to| f.block(to).is_cold));
        f.block_mut(b).is_cold |= is_cold;
    }
}

fn returns_soon(f: &Func, mut b: B) -> Option<V> {
    let mut from = NONE;
    for _ in 0..3 {
        let end = f.end(b);
        if f.block(b).insts.iter().any(|&v| f.at(v).op == CALL) {
            return None;
        } else if end.op == RET {
            let v = if end.c == 1 { f.extra[end.b] } else { 0 };
            let is_chosen = f.at(v).op == PHI && f.block_of[v] == b && from != NONE;
            return Some(if is_chosen {
                f.incoming(v, f.index_of_pred(b, from))
            } else {
                v
            });
        } else if end.op != JMP {
            return None;
        }
        (from, b) = (b, f.block(b).succs[0]);
    }
    None
}

const LEAST_CASES_OF_INTERPRETER: usize = 16;

/// Beside the number of ways out of a loop: it is no more than a jump back after something has been put right.
const TRIES_AGAIN: u32 = 1 << 31;

fn calls_in_each_turn(f: &Func, g: &impl Graph, c: &Cfg, l: u32) -> bool {
    let head = c.loops[l as usize].header;
    let (mut work, mut seen) = (vec![head], Vec::new());
    while let Some(b) = work.pop() {
        if seen.len() > 64 {
            return false;
        } else if seen.contains(&b) || f.block(b).insts.iter().any(|&v| f.at(v).op == CALL) {
            continue;
        } else if g.succs(b).contains(&head) {
            return false;
        }
        seen.push(b);
        work.extend(g.succs(b).iter().filter(|&&to| c.is_in(to, l)));
    }
    true
}

/// That a branch goes to its first successor. After Ball and Larus, "Branch Prediction for Free".
fn chance_of_branch(f: &Func, c: &Cfg, b: B, ways_out: &[u32]) -> f32 {
    const SURE: f32 = 0.9995;
    const CHANCE_OF_LONG_TURN: f32 = 0.125;
    let (end, succs) = (f.end(b), &f.block(b).succs);
    let [yes, no] = [succs[0], succs[1]];
    match (f.block(yes).is_cold, f.block(no).is_cold, end.x) {
        (true, false, _) | (false, false, UNLIKELY) => return 1.0 - SURE,
        (false, true, _) | (false, false, LIKELY) => return SURE,
        _ => {}
    }
    let l = c.loop_of[b as usize];
    if l != NONE {
        let header = c.loops[l as usize].header;
        let goes_back = |to: B| f.block(to).succs[..] == [header] && f.block(to).insts.len() == 1;
        let chance_to_leave_for = |to: B| {
            let left = c.last_left(b, to);
            let all = core::iter::successors(Some(l), |&it| {
                (it != left).then(|| c.loops[it as usize].parent)
            });
            let counts =
                |&it: &u32| f.block(c.loops[it as usize].header).done & TAKES_SHORT_TURNS == 0;
            let ways = ways_out[left as usize] & !TRIES_AGAIN;
            match all.filter(counts).count() {
                1 if ways != ways_out[left as usize] => 0.65,
                0 => CHANCE_OF_LONG_TURN / ways.max(1) as f32,
                levels => (0.03125f32.powi(levels as i32) * 2.0 / ways.max(2) as f32).max(1e-6),
            }
        };
        match [yes, no].map(|to| (c.is_in(to, l), goes_back(to))) {
            [(true, _), (false, _)] => return 1.0 - chance_to_leave_for(no),
            [(false, _), (true, _)] => return chance_to_leave_for(yes),
            [(_, true), (_, false)] => return 0.8,
            [(_, false), (_, true)] => return 0.2,
            _ => {}
        }
    }
    let is_failure = |to: B| {
        let v = returns_soon(f, to)?;
        f.constant(v)
            .map(|it| it < 0 || (it == 0 && f.ty(v) == I64))
    };
    match [yes, no].map(is_failure) {
        [Some(true), None | Some(false)] => return 0.1,
        [None | Some(false), Some(true)] => return 0.9,
        _ => {}
    }
    let enters_loop = |to: B| matches!(f.block(to).succs[..], [next] if c.heads_loop(next) && c.dominates(to, next));
    match [yes, no].map(enters_loop) {
        [true, false] => return 0.8,
        [false, true] => return 0.2,
        _ => {}
    }
    let d = f.at(end.a);
    if d.op != CMP {
        return 0.625;
    }
    match (d.x, f.constant(d.b)) {
        (C_UNORD, _) => 0.001,
        (C_ORD, _) => 0.999,
        (C_EQ, Some(0)) if f.at(d.a).op == AND => 0.5,
        (C_NE, Some(0)) if f.at(d.a).op == AND => 0.5,
        (C_EQ, _) | (C_LT, Some(0)) | (C_LE, Some(0 | -1)) => 0.375,
        (C_NE, _) | (C_GE, Some(0)) | (C_GT, Some(0 | -1)) => 0.625,
        _ => 0.5,
    }
}

/// The blocks, where what leads into the middle of a cycle leads to its beginning.
struct Straightened {
    succs: Vec<Vec<B>>,
    preds: Vec<Vec<B>>,
}

impl Graph for Straightened {
    fn count(&self) -> usize {
        self.succs.len()
    }
    fn succs(&self, b: B) -> &[B] {
        &self.succs[b as usize]
    }
    fn preds(&self, b: B) -> &[B] {
        &self.preds[b as usize]
    }
}

impl Tangle for Straightened {
    fn join(&mut self, first: B, entries: &[(B, B)]) -> Option<B> {
        for &(from, to) in entries {
            self.succs[from as usize]
                .iter_mut()
                .filter(|it| **it == to)
                .for_each(|it| *it = first);
            self.preds[to as usize].retain(|&p| p != from);
            self.preds[first as usize].push(from);
        }
        Some(first)
    }
}

impl Straightened {
    fn of(f: &Func, c: &Cfg) -> Straightened {
        let (succs, preds) = f
            .blocks
            .iter()
            .map(|it| (it.succs.clone(), it.preds.clone()))
            .unzip();
        let mut it = Straightened { succs, preds };
        (&mut it as &mut dyn Tangle).untangle(&c.order, 16);
        it
    }
}

pub(super) trait Tangle: Graph {
    /// These edges lead into the middle of the cycle that begins at `first`. Returns the only way into it, to which new blocks belong.
    fn join(&mut self, first: B, entries: &[(B, B)]) -> Option<B>;
}

impl dyn Tangle + '_ {
    /// The blocks are those that can be reached. None if cycles are left.
    pub(super) fn untangle(&mut self, blocks: &[B], most_nested: u32) -> Option<()> {
        const MOST_NEW_BLOCKS: usize = 256;
        let (limit, mut is_done) = (self.count() + MOST_NEW_BLOCKS, true);
        let (mut distance, mut cycle_of) = (vec![NONE; self.count()], vec![NONE; self.count()]);
        blocks.iter().for_each(|&b| cycle_of[b as usize] = 0);
        let (mut heads, mut count) = (vec![(0, 0)], 0);
        while let Some((head, depth)) = heads.pop() {
            if depth > most_nested {
                is_done = false;
                continue;
            }
            for cycle in self.cycles_behind(head, &cycle_of, &mut distance) {
                count += 1;
                cycle.iter().for_each(|&b| cycle_of[b as usize] = count);
                let from_outside = |&b: &B| {
                    let preds = self
                        .preds(b)
                        .iter()
                        .filter(|&&p| cycle_of[p as usize] != count);
                    preds.map(move |&p| (p, b))
                };
                let mut entries: Vec<(B, B)> = cycle.iter().flat_map(from_outside).collect();
                // What jumps into the middle tends to do so from afar.
                let first = entries
                    .iter()
                    .max_by_key(|it| distance[it.0 as usize])
                    .expect("can be reached")
                    .1;
                entries.retain(|it| it.1 != first);
                heads.push((self.join(first, &entries)?, depth + 1));
                if self.count() > limit {
                    return None;
                }
                cycle_of.resize(self.count(), count);
                distance.resize(self.count(), NONE);
            }
        }
        is_done.then_some(())
    }
    /// Those that lie in the same cycle as `head` and do not include it. `distance` gets the longest way from `head`.
    // Tarjan, "Depth-First Search and Linear Graph Algorithms"
    fn cycles_behind(&self, head: B, cycle_of: &[u32], distance: &mut [u32]) -> Vec<Vec<B>> {
        let (mut number, mut lowest) = (vec![NONE; distance.len()], vec![NONE; distance.len()]);
        let (mut found, mut open, mut stack) = (Vec::new(), vec![head], vec![(head, 0)]);
        let mut count = 0;
        (number[head as usize], lowest[head as usize]) = (0, 0);
        while let Some(&mut (b, ref mut seen)) = stack.last_mut() {
            if let Some(&to) = self.succs(b).get(*seen) {
                *seen += 1;
                if to == head || cycle_of[to as usize] != cycle_of[head as usize] {
                } else if number[to as usize] == NONE {
                    count += 1;
                    (number[to as usize], lowest[to as usize]) = (count, count);
                    open.push(to);
                    stack.push((to, 0));
                } else {
                    lowest[b as usize] = lowest[b as usize].min(lowest[to as usize]);
                }
                continue;
            }
            stack.pop();
            if lowest[b as usize] == number[b as usize] {
                let all = open.split_off(open.iter().rposition(|&it| it == b).expect("is open"));
                all.iter()
                    .for_each(|&it| (distance[it as usize], lowest[it as usize]) = (0, NONE));
                found.push(all);
            } else if let Some(&(above, _)) = stack.last() {
                lowest[above as usize] = lowest[above as usize].min(lowest[b as usize]);
            }
        }
        for all in found.iter().rev() {
            let longest = all.iter().map(|&b| distance[b as usize]).max().unwrap_or(0);
            all.iter().for_each(|&b| distance[b as usize] = longest);
            for &to in all
                .iter()
                .flat_map(|&b| self.succs(b))
                .filter(|&&to| number[to as usize] != NONE && to != head)
            {
                distance[to as usize] = distance[to as usize].max(longest + 1);
            }
        }
        found.retain(|it| it.len() > 1);
        found
    }
}

pub(super) struct Estimate {
    /// By block: where those of its successors begin in `chances`.
    first: Vec<u32>,
    chances: Vec<f32>,
    pub(super) often: Vec<f32>,
}

impl Estimate {
    pub(super) fn of(f: &Func, c: &Cfg) -> Estimate {
        if !c.is_irreducible {
            return Estimate::of_graph(f, f, c);
        }
        let straightened = Straightened::of(f, c);
        Estimate::of_graph(f, &straightened, &Cfg::of_graph(&straightened))
    }
    fn of_graph(f: &Func, g: &impl Graph, c: &Cfg) -> Estimate {
        let mut ways_out = vec![0; c.loops.len()];
        for &b in c.order.iter().filter(|&&b| c.loop_of[b as usize] != NONE) {
            let leaves = |&&to: &&B| !c.is_in(to, c.loop_of[b as usize]) && !f.block(to).is_cold;
            g.succs(b)
                .iter()
                .filter(leaves)
                .for_each(|&to| ways_out[c.last_left(b, to) as usize] += 1);
        }
        for (it, l) in c.loops.iter().zip(0..) {
            if f.block(it.header).done & (HAS_NAME | IS_STATEMENT) == HAS_NAME
                && calls_in_each_turn(f, g, c, l)
            {
                ways_out[l as usize] |= TRIES_AGAIN;
            }
        }
        let mut it = Estimate::of_branches(f, c, &ways_out);
        it.often = c.frequencies(g, &|b, i| it.chances_of_successors(b)[i]);
        it
    }
    fn of_branches(f: &Func, c: &Cfg, ways_out: &[u32]) -> Estimate {
        let (mut first, mut chances) = (vec![0; f.blocks.len()], Vec::new());
        for &b in &c.order {
            first[b as usize] = chances.len() as u32;
            let succs = &f.block(b).succs;
            if f.end(b).op == BR {
                let chance = chance_of_branch(f, c, b, ways_out);
                chances.extend([chance, 1.0 - chance]);
                continue;
            }
            let l = c.loop_of[b as usize];
            let dispatches = succs.len() >= LEAST_CASES_OF_INTERPRETER && l != NONE;
            let weight = |&to: &B| match f.block(to).is_cold {
                true => 1e-4,
                false if dispatches && !c.is_in(to, l) => 1.0 / 64.0,
                false => 1.0f32,
            };
            let sum: f32 = succs.iter().map(weight).sum();
            chances.extend(succs.iter().map(|to| weight(to) / sum));
        }
        Estimate {
            first,
            chances,
            often: Vec::new(),
        }
    }
    /// And those of other blocks behind them.
    pub(super) fn chances_of_successors(&self, b: B) -> &[f32] {
        &self.chances[self.first[b as usize] as usize..]
    }
}

pub(super) fn frequencies(f: &Func, c: &Cfg) -> Vec<f32> {
    Estimate::of(f, c).often
}
