//! What other translation units cannot see, and nothing uses, is free to name symbols that are missing.
use crate::link::{G_DEFINED, G_FUNC, G_LOCAL, G_OF_OBJECT, G_WEAK, Link};
use std::collections::{BTreeMap, BTreeSet};

const NAMED: u8 = 1;
const NEEDED: u8 = 2;
const MISSING: u8 = 4;

#[derive(Default)]
pub(crate) struct Reach {
    /// The variable whose initializer is being read.
    holder: u32,
    /// Who names what. 0 stands for all that is there to stay.
    news: Vec<[u32; 2]>,
    pub(crate) missing: Vec<u32>,
    /// From when it is settled what names stand for.
    is_followed: bool,
    /// By those that are not needed so far.
    named_by: BTreeMap<u32, Vec<u32>>,
    states: Vec<u8>,
    /// By body: the sooner, the shorter the way to what is missing.
    turns: BTreeMap<u32, u32>,
    /// Those that have a turn and are needed, behind it.
    functions: BTreeSet<[u32; 2]>,
}

impl Link {
    #[inline]
    pub(crate) fn note_use(&mut self, by: u32, of: u32) {
        if let Some(it) = &mut self.reach {
            it.news.push([by, of]);
        }
    }
    #[inline]
    pub(crate) fn note_use_in_initializer(&mut self, of: u32) {
        if let Some(it) = &mut self.reach {
            it.news.push([it.holder, of]);
        }
    }
    /// Returns the one to go back to.
    #[inline]
    pub(crate) fn turn_to_initializer_of(&mut self, g: u32) -> u32 {
        (self.reach.as_mut()).map_or(0, |it| core::mem::replace(&mut it.holder, g))
    }
    pub(crate) fn named_by_variables(&self) -> Vec<[u32; 2]> {
        let all = self.reach.iter().flat_map(|it| &it.news).copied();
        all.filter(|&[by, _]| by != 0 && self.syms[by].fl & G_FUNC == 0)
            .collect()
    }
    pub(crate) fn follow_uses_from(&mut self, roots: &[u32]) {
        if let Some(it) = &mut self.reach {
            let is_for_others =
                |&g: &u32| self.syms[g].alias != 0 && self.syms[g].fl & G_LOCAL == 0;
            let aliases = (1..self.syms.n()).filter(is_for_others);
            (it.news).extend(aliases.chain(roots.iter().copied()).map(|g| [0, g]));
            it.is_followed = true;
        }
    }
    pub(crate) fn give_turn(&mut self, body: u32, turn: u32) {
        if let Some(it) = &mut self.reach {
            it.turns.insert(body, turn);
        }
    }
    pub(crate) fn next_on_way_to_what_is_missing(&mut self) -> Option<u32> {
        Some(self.reach.as_mut()?.functions.pop_first()?[1])
    }
    fn may_go(&self, g: u32) -> bool {
        let s = &self.syms[g];
        s.fl & (G_LOCAL | G_OF_OBJECT) == G_LOCAL
            && (s.fl & G_FUNC == 0 || s.body != 0 || s.alias != 0)
    }
    pub(crate) fn require_what_is_needed(&mut self) {
        let Some(mut it) = self.reach.take_if(|it| it.is_followed) else {
            return;
        };
        it.states.resize(self.syms.n() as usize, 0);
        let mut left = Vec::new();
        for [by, of] in core::mem::take(&mut it.news) {
            it.states[self.aliased(of) as usize] |= NAMED;
            if by != 0 && it.states[by as usize] & NEEDED == 0 && self.may_go(by) {
                it.named_by.entry(by).or_default().push(of);
            } else {
                left.push(of);
            }
        }
        while let Some(g) = left.pop() {
            let (state, s) = (&mut it.states[g as usize], self.syms[g]);
            if *state & (NEEDED | MISSING) == MISSING {
                self.fail_for_want_of(g);
            }
            if *state & NEEDED == 0 {
                *state |= NEEDED;
                left.extend(it.named_by.remove(&g).into_iter().flatten());
                left.extend((s.alias != 0).then_some(s.alias));
                (it.functions).extend(it.turns.get(&s.body).map(|&turn| [turn, g]));
            }
        }
        for g in core::mem::take(&mut it.missing) {
            // What nothing names is called by the compiler's own code.
            if it.states[g as usize] & (NAMED | NEEDED) != NAMED {
                self.fail_for_want_of(g);
            }
            it.states[g as usize] |= MISSING;
        }
        self.reach = Some(it);
    }
    pub(crate) fn is_spared(&self, g: u32) -> bool {
        self.reach.as_ref().is_some_and(|it| {
            it.states
                .get(g as usize)
                .is_some_and(|it| it & MISSING != 0)
                || it.missing.contains(&g)
        })
    }
    /// By way of what has not been needed so far.
    pub(crate) fn may_lead_to_what_is_missing(&self, from: impl Iterator<Item = u32>) -> bool {
        let Some(it) = &self.reach else {
            return false;
        };
        let (mut left, mut seen) = (Vec::from_iter(from), BTreeSet::new());
        while let Some(g) = left.pop().map(|g| self.aliased(g)) {
            let state = it.states.get(g as usize).map_or(0, |&it| it);
            let s = &self.syms[g];
            if state & MISSING != 0 || (s.body != 0 && s.fl & G_DEFINED == 0) {
                return true;
            } else if state & NEEDED == 0 && seen.insert(g) {
                left.extend(it.named_by.get(&g).into_iter().flatten());
            }
        }
        false
    }
    /// For where it shows later what is missing.
    pub(crate) fn make_unused_imports_optional(&mut self) {
        if let Some(it) = &self.reach
            && !self.runs_here()
        {
            for &[_, g] in self.imports.all() {
                let is_unused = it.states[g as usize] & (NAMED | NEEDED) == NAMED;
                self.syms[g].fl |= is_unused as u16 * G_WEAK;
            }
        }
    }
}
