//! All functions together.
use super::cfg::Cfg;
use super::func::*;
use super::inline::*;
use super::traits::*;
use super::{
    Answers, AtWork, Input, Library, Name, Output, Tools, Wish, World, finish, improve, prepare,
};
use crate::features::OPAQUE;
use crate::ir::*;
use crate::link::{G_DEFINED, G_FUNC, G_LOCAL, G_POINTED_TO, Link};
use bun_sort::SortByNumber;
use bun_threading::Guarded;
use core::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::OnceLock;

pub(crate) enum Outcome {
    Code(Box<Output>),
    /// It is left to the baseline.
    Refused,
    Unused,
}

/// What is kept from one time to the next.
#[derive(Default)]
pub(crate) struct Kept {
    pub(crate) traits: Table,
    /// By symbol, from 1 on.
    number_of: Vec<u32>,
    callees: Vec<Option<Callee>>,
    /// Those of which that has turned out late.
    left_to_baseline: Vec<u32>,
}

impl Kept {
    /// What makes do while this is being worked with.
    pub(crate) fn stand_in(&self) -> Kept {
        Kept {
            traits: self.traits.only_wrappers(),
            ..Kept::default()
        }
    }
    /// The code of these has been made knowing no more than the stand-in.
    pub(crate) fn take_over_from(&mut self, stand_in: &Kept, optimized: &[u32]) {
        self.traits.take_over_from(&stand_in.traits, optimized);
    }
    pub(crate) fn has(&self, symbol: u32) -> bool {
        self.number_of
            .get(symbol as usize)
            .is_some_and(|&it| it != 0)
    }
    fn callee(&self, symbol: u32) -> Option<&Callee> {
        let number = *self.number_of.get(symbol as usize)? as usize;
        self.callees.get(number.wrapping_sub(1))?.as_ref()
    }
    pub(crate) fn note_refusal(&mut self, symbol: u32) {
        self.note(symbol, None);
    }
    fn note(&mut self, symbol: u32, callee: Option<Callee>) {
        self.number_of
            .resize(self.number_of.len().max(symbol as usize + 1), 0);
        self.callees.push(callee);
        self.number_of[symbol as usize] = self.callees.len() as u32;
    }
}

/// The work is begun in this order. The results are in that of the numbers.
fn in_parallel<T: Send>(
    inputs: &[&Input],
    order: &[usize],
    link: &Link,
    work: &(dyn Fn(usize, &mut Tools) -> T + Sync),
) -> Vec<T> {
    const BYTES_OF_STACK: usize = 64 << 20;
    let next = AtomicUsize::new(0);
    let take_part = || {
        let (mut tools, mut done) = (Tools::default(), Vec::new());
        while let Some(&i) = order.get(next.fetch_add(1, Relaxed)) {
            let _at_work = AtWork::on(inputs[i].name);
            done.push((i, work(i, &mut tools)));
        }
        done
    };
    let cores = match link.runs_here() {
        true => 1,
        false => std::thread::available_parallelism().map_or(1, usize::from),
    };
    let mut all = std::thread::scope(|scope| {
        let start = |_| {
            let thread = std::thread::Builder::new().name("C compiler".into());
            // Those that do start do it all.
            thread
                .stack_size(BYTES_OF_STACK)
                .spawn_scoped(scope, take_part)
                .ok()
        };
        let threads: Vec<_> = (1..cores.min(order.len() / 4)).filter_map(start).collect();
        let mut all = take_part();
        for it in threads {
            all.extend(it.join().unwrap_or_else(|it| std::panic::resume_unwind(it)));
        }
        all
    });
    all.sort_by_number(|it| it.0);
    all.into_iter().map(|it| it.1).collect()
}

struct Prepared {
    callee: Callee,
    can_be_inlined: bool,
    summary: Summary,
}

impl Func {
    fn can_return(&self, traits: &Table) -> bool {
        let (mut is_seen, mut work) = (vec![false; self.blocks.len()], vec![0]);
        while let Some(b) = work.pop() {
            let is_last = |&v: &V| {
                let d = self.at(v);
                d.op == CALL && traits.flags(d.callee()) & NEVER_RETURNS != 0
            };
            if core::mem::replace(&mut is_seen[b as usize], true)
                || self.block(b).insts.iter().any(is_last)
            {
                continue;
            } else if self.end(b).op == RET {
                return true;
            }
            work.extend(&self.block(b).succs);
        }
        false
    }
    fn symbols_named(&self) -> impl Iterator<Item = u32> {
        let values = (1..self.insts.n()).filter(|&v| self.uses[v] != 0 && self.at(v).op == GADDR);
        let calls = self.blocks.iter().flat_map(|it| &it.insts).copied();
        let calls = calls.filter(|&v| self.at(v).op == CALL && self.at(v).x & CALL_DIRECT != 0);
        values.chain(calls).map(|v| self.at(v).a)
    }
}

/// Callees that may be inlined come ahead of their callers, and what leads to much work ahead of the rest.
fn order_of(edges: &[Vec<u32>], weights: &[u32]) -> Vec<usize> {
    let (mut state, mut finished) = (vec![0u8; edges.len()], Vec::new());
    let mut roots: Vec<usize> = (0..edges.len()).collect();
    roots.sort_by_number(|&i| core::cmp::Reverse(weights[i]));
    for root in roots {
        let mut stack = vec![(root, 0)];
        while let Some((i, next)) = stack.last_mut() {
            if *next == 0 && core::mem::replace(&mut state[*i], 1) != 0 {
                stack.pop();
            } else if let Some(&to) = edges[*i].get(*next) {
                *next += 1;
                stack.extend((state[to as usize] == 0).then_some((to as usize, 0)));
            } else {
                finished.push(*i);
                stack.pop();
            }
        }
    }
    let mut place = vec![0; edges.len()];
    finished
        .iter()
        .enumerate()
        .for_each(|(at, &i)| place[i] = at);
    let mut urgency: Vec<u64> = weights.iter().map(|&it| it as u64 + 1).collect();
    for &i in finished.iter().rev() {
        for &to in edges[i].iter().filter(|&&to| place[to as usize] < place[i]) {
            urgency[to as usize] =
                urgency[to as usize].max(urgency[i] + weights[to as usize] as u64 + 1);
        }
    }
    finished.sort_by_number(|&i| core::cmp::Reverse(urgency[i]));
    finished
}

/// With `is_whole` nothing else refers to what is local, but for what the linker has marked.
pub(crate) fn compile_all(
    inputs: &[&Input],
    link: &Link,
    kept: &mut Kept,
    library: &Library,
    is_whole: bool,
) -> Vec<Outcome> {
    let (count, _at_work) = (inputs.len(), AtWork::on(Name::of(b"")));
    kept.traits.find_wrappers(inputs);
    let known_so_far = (!link.runs_here()).then(|| kept.traits.clone());
    let mut largest_first: Vec<usize> = (0..count).collect();
    largest_first.sort_by_number(|&i| core::cmp::Reverse(inputs[i].header.node1));
    let world = World {
        link,
        traits: &kept.traits,
        library,
        own_patterns: &link.patterns,
        trusts_callees: false,
        learns_nothing: false,
    };
    let mut prepared = in_parallel(inputs, &largest_first, link, &|i, _| {
        if kept.left_to_baseline.contains(&inputs[i].header.func) {
            return None;
        }
        let (f, c, written) = prepare(inputs[i], &world)?;
        Some(Prepared {
            can_be_inlined: inputs[i].wish != Wish::Never && f.can_be_inlined(&c),
            summary: Summary::of(&f, &c, written, &world),
            callee: Callee {
                cost: f.cost(&c),
                f,
                wish: inputs[i].wish,
                is_called_once: false,
            },
        })
    });

    let symbols = link.syms.len();
    let (mut number_of, mut calls, mut gets_around) = (
        vec![NONE; symbols],
        vec![0u8; symbols],
        vec![false; symbols],
    );
    for (i, (input, it)) in inputs.iter().zip(&prepared).enumerate() {
        if input.place == 0 {
            number_of[input.header.func as usize] = i as u32;
            gets_around[input.header.func as usize] |=
                input.is_root || input.features & OPAQUE != 0;
        }
        let Some(Prepared { summary, .. }) = it else {
            input
                .ir
                .symbols_named()
                .for_each(|g| gets_around[g as usize] = true);
            continue;
        };
        summary
            .callees()
            .for_each(|g| calls[g as usize] = calls[g as usize].saturating_add(1));
        summary
            .escaped
            .iter()
            .for_each(|&g| gets_around[g as usize] = true);
        for &g in &summary.named {
            gets_around[g as usize] |= link.syms[g].fl & G_FUNC != 0;
        }
    }
    library.iter().for_each(|&g| gets_around[g as usize] = true);
    let gets_around =
        |g: u32| !is_whole || gets_around[g as usize] || link.syms[g].fl & G_POINTED_TO != 0;
    let is_as_it_runs =
        |it: &Input| !link.runs_here() || it.header.flags & FN_ASKS_WHAT_IS_KNOWN == 0;
    let summaries =
        (inputs.iter().zip(&prepared)).filter(|it| it.0.place == 0 && is_as_it_runs(it.0));
    let summaries: Vec<_> = summaries
        .filter_map(|it| Some((it.0.header.func, &it.1.as_ref()?.summary)))
        .collect();
    for &g in summaries.iter().flat_map(|it| &it.1.named) {
        if link.syms[g].fl & (G_LOCAL | G_FUNC) == G_LOCAL && g != 0 && !gets_around(g) {
            kept.traits.at_mut(g).fl |= IS_PRIVATE | IS_NEVER_WRITTEN;
        }
    }
    for input in inputs.iter().filter(|it| it.is_cold && it.place == 0) {
        kept.traits.at_mut(input.header.func).fl |= IS_COLD;
    }
    kept.traits
        .infer(&summaries, is_whole.then_some(&gets_around));
    let mut has_changed = true;
    while core::mem::take(&mut has_changed) {
        for it in (inputs.iter().zip(&prepared))
            .filter(|it| it.0.place == 0 && is_as_it_runs(it.0))
            .filter_map(|it| it.1.as_ref())
        {
            let never_returns = |g: u32| kept.traits.flags(g) & NEVER_RETURNS != 0;
            if !never_returns(it.callee.f.symbol)
                && !it.summary.is_as_written
                && it.summary.callees().any(never_returns)
                && !it.callee.f.can_return(&kept.traits)
            {
                kept.traits.at_mut(it.callee.f.symbol).fl |= NEVER_RETURNS;
                has_changed = true;
            }
        }
    }
    let mut passed: Vec<Vec<(u32, Known)>> = vec![Vec::new(); count];
    for f in prepared.iter().flatten().map(|it| &it.callee.f) {
        for &v in f.blocks.iter().flat_map(|it| &it.insts) {
            let d = f.at(v);
            if d.op != CALL || d.x & CALL_DIRECT == 0 || gets_around(d.a) {
                continue;
            }
            let Some(known) = passed.get_mut(number_of[d.a as usize] as usize) else {
                continue;
            };
            for &[value, place, _] in f.arguments(v) {
                let place = place ^ (f.ty(value) as u32) << 8;
                match known.iter_mut().find(|it| it.0 == place) {
                    Some(it) => it.1 = it.1.or(f.known[value]),
                    None => known.push((place, f.known[value])),
                }
            }
        }
    }
    for (it, passed) in prepared.iter_mut().zip(passed) {
        let Some(Prepared {
            callee,
            can_be_inlined,
            ..
        }) = it
        else {
            continue;
        };
        let f = &mut callee.f;
        for i in 0..f.block(0).insts.len() {
            let v = f.block(0).insts[i];
            let d = *f.at(v);
            let mut those = passed.iter().filter(|it| (it.0 ^ d.a) & !0xf00 == 0);
            if let (PARAM, ..=I64, Some(it), None) = (d.op, d.ty, those.next(), those.next())
                && d.a < A_FPR
                && it.0 == d.a ^ (d.ty as u32) << 8
            {
                f.narrow(v, it.1);
            }
        }
        callee.is_called_once =
            f.symbol != NONE && !gets_around(f.symbol) && calls[f.symbol as usize] == 1;
        let most = if callee.is_called_once {
            MOST_FOR_ONLY_CALL
        } else {
            MOST_FOR_SEVERAL_CALLS
        };
        *can_be_inlined &= callee.cost <= most;
    }

    let may_be_inlined = |g: u32| {
        let number = number_of[g as usize];
        prepared
            .get(number as usize)?
            .as_ref()?
            .can_be_inlined
            .then_some(number)
    };
    let edges: Vec<Vec<u32>> = (prepared.iter())
        .map(|it| {
            let named = it
                .iter()
                .flat_map(|it| it.summary.callees().chain(it.summary.named.iter().copied()));
            named.filter_map(may_be_inlined).collect()
        })
        .collect();
    let order = order_of(
        &edges,
        &inputs.iter().map(|it| it.header.node1).collect::<Vec<_>>(),
    );
    let mut place = vec![0; count];
    order.iter().enumerate().for_each(|(at, &i)| place[i] = at);
    let improved: Vec<OnceLock<Option<Callee>>> = (0..count).map(|_| OnceLock::new()).collect();
    let world = World {
        link,
        traits: &kept.traits,
        library,
        own_patterns: &link.patterns,
        trusts_callees: false,
        learns_nothing: false,
    };
    in_parallel(inputs, &order, link, &|i, _| {
        let result = prepared[i].as_ref().map(|it| {
            let callee_named = |g: u32| match may_be_inlined(g) {
                None => kept.callee(g),
                Some(number) if place[number as usize] < place[i] => {
                    improved[number as usize].wait().as_ref()
                }
                Some(number) => prepared[number as usize]
                    .as_ref()
                    .map(|it| &it.callee)
                    .filter(|it| !it.is_called_once),
            };
            let (f, cost) = improve(it.callee.f.clone(), &world, &callee_named);
            Callee {
                f,
                cost: cost.unwrap_or(0),
                wish: cost.map_or(Wish::Never, |_| it.callee.wish),
                ..it.callee
            }
        });
        drop(improved[i].set(result));
    });
    let improved: Vec<Option<Callee>> = improved
        .into_iter()
        .map(|it| it.into_inner().flatten())
        .collect();

    let mut is_used: Vec<bool> = inputs.iter().map(|it| it.is_root).collect();
    let mut work: Vec<usize> = (0..count).filter(|&i| is_used[i]).collect();
    while let Some(i) = work.pop() {
        let named: Vec<u32> = match &improved[i] {
            Some(it) => it.f.symbols_named().collect(),
            None => inputs[i].ir.symbols_named().collect(),
        };
        for g in named {
            if let Some(it) = is_used.get_mut(number_of[g as usize] as usize)
                && !link.runs_here()
                && !core::mem::replace(it, true)
            {
                work.push(number_of[g as usize] as usize);
            }
        }
    }
    let mut to_finish = Vec::new();
    let mut to_keep = Vec::new();
    for (i, it) in improved.into_iter().enumerate() {
        let is_small = |it: &Callee| {
            it.cost <= MOST_FOR_SEVERAL_CALLS && may_be_inlined(it.f.symbol).is_some()
        };
        if !is_whole && inputs[i].place == 0 {
            let has_code = |g: u32| {
                link.runs_here() || is_used.get(number_of[g as usize] as usize) != Some(&false)
            };
            let copy =
                (it.as_ref()).filter(|it| is_small(it) && it.f.symbols_named().all(has_code));
            to_keep.push(
                copy.map(|it| Callee {
                    f: it.f.clone(),
                    ..*it
                })
                .ok_or(inputs[i].header.func),
            );
        }
        to_finish.push(Guarded::init(it.filter(|_| is_used[i])));
    }
    let outcomes = in_parallel(inputs, &largest_first, link, &|i, tools| {
        let it = to_finish[i].lock().take();
        match it.and_then(|it| finish(it.f, &world, tools)) {
            Some(code) => Outcome::Code(Box::new(code)),
            None if is_used[i] => Outcome::Refused,
            None => Outcome::Unused,
        }
    });
    let is_late = |&i: &usize| matches!(outcomes[i], Outcome::Refused) && prepared[i].is_some();
    // The others have counted on what is left of them after optimization.
    if let Some(traits) = known_so_far {
        if (0..count).any(|i| is_late(&i)) {
            kept.traits = traits;
            let late = (0..count).filter(is_late);
            (kept.left_to_baseline).extend(late.map(|i| inputs[i].header.func));
            drop((prepared, outcomes));
            return compile_all(inputs, link, kept, library, is_whole);
        }
        for g in (0..count)
            .filter(|&i| !is_used[i])
            .map(|i| inputs[i].header.func)
        {
            *kept.traits.at_mut(g) = traits.at(g);
        }
    }
    for it in to_keep {
        kept.note(it.as_ref().map_or_else(|&g| g, |it| it.f.symbol), it.ok());
    }
    outcomes
}

/// Another answer to `__builtin_constant_p` than the baseline has had may lead to what is missing.
pub(crate) fn provide_for_refusal(
    inputs: &[&Input],
    link: &Link,
    kept: &Kept,
    library: &Library,
    outcomes: &mut [Outcome],
    spares_what_is_unused: bool,
) {
    let world = World {
        link,
        traits: &kept.traits,
        library,
        own_patterns: &link.patterns,
        trusts_callees: false,
        learns_nothing: true,
    };
    let lacks_code = |g: u32| link.syms[g].body != 0 && link.syms[g].fl & G_DEFINED == 0;
    let leads_on = |it: &&Callee| it.f.has_learned && it.f.symbols_named().any(lacks_code);
    let callee_named = |g: u32| kept.callee(g).filter(|it| !leads_on(it));
    let mut tools = Tools::default();
    for (input, outcome) in inputs.iter().zip(outcomes) {
        if let Outcome::Code(code) = outcome
            && let Answers::Better(otherwise) = &mut code.answers
            && (spares_what_is_unused
                || (code.references.iter()).any(|it| it.target == T_WORD_WITH_ADDRESS))
            && let _at_work = AtWork::on(input.name)
            && let Some((f, ..)) = prepare(input, &world)
        {
            let (f, _) = improve(f, &world, &callee_named);
            *otherwise = finish(f, &world, &mut tools).map(Box::new);
        }
    }
}

impl Func {
    /// Notes what is known about the functions that are called.
    pub(super) fn describe_calls(&mut self, c: &Cfg, world: &World<'_>) -> bool {
        let mut has_changed = false;
        for &b in &c.order {
            for i in 0..self.block(b).insts.len() {
                let v = self.block(b).insts[i];
                let d = *self.at(v);
                if d.op != CALL || d.x & CALL_DIRECT == 0 {
                    continue;
                }
                let it = world.traits_of(&d);
                let is_pure = it.is_pure() && self.flags & FN_STRICT == 0;
                let returns = is_pure && it.fl & MAY_CALL_ITSELF == 0;
                self.insts[v].fl |= (is_pure as u8 * PURE)
                    | (returns as u8 * IS_SURE_TO_RETURN)
                    | ((it.fl & ALLOCATES != 0) as u8 * FRESH);
                has_changed |= self.uses[v] == 0 && self.is_removable(v);
                if let Some(known) = world.result_of(&d) {
                    self.narrow(v, known);
                }
                if it.ignores != 0 && world.is_optimized(d.a) {
                    let matters =
                        |a: &[u32; 3]| a[1] >= A_STACK || it.ignores & bit_of_register(a[1]) == 0;
                    let kept: Vec<[u32; 3]> =
                        self.arguments(v).iter().copied().filter(matters).collect();
                    let first = d.b + WORDS_OF_CALL;
                    has_changed |= kept.len() as u32 != d.c;
                    self.insts[v].c = kept.len() as u32;
                    (self.extra.slice_mut(first, first + kept.len() as u32 * 3))
                        .copy_from_slice(kept.as_flattened());
                }
                self.block_mut(b).is_cold |= it.fl & IS_COLD != 0;
                if it.fl & NEVER_RETURNS != 0 && self.at(self.block(b).insts[i + 1]).op != STOP {
                    self.stop_at(b, i + 1);
                    has_changed = true;
                    break;
                }
            }
        }
        has_changed
    }
}
