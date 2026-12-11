//! Calls with which a function ends, for the baseline.
use crate::abi::{ABI_MEM, ABI_X87};
use crate::inline::each_child;
use crate::ir::*;

// What a function returns without further ado from where a statement begins: the value of a variable, or one of these.
const UNKNOWN: u32 = 0;
const NOTHING: u32 = u32::MAX;

/// In bytes of arguments on the stack, unless the program insists.
pub(crate) const MOST_WORTH_MOVING: u32 = 256;

/// The function and those that have been inlined into it, each of which has a bit. Some have to share.
#[derive(Copy, Clone)]
pub(crate) struct Frames {
    /// To which the variables of a scope belong.
    pub(crate) own: u64,
    /// That have not been left while a scope is being run.
    pub(crate) open: u64,
}
/// By scope. Many a program passes on an address behind the end of the block, but not of the function.
pub(crate) fn frames_of(scopes: impl Iterator<Item = (u32, Begins)>) -> Vec<Frames> {
    let (mut all, mut count) = (Vec::<Frames>::new(), 0);
    for (parent, begins) in scopes {
        let outer = all.get(parent as usize).copied();
        let outer = outer.unwrap_or(Frames { own: 1, open: 1 });
        count += (begins != Begins::Block) as u32;
        let own = 2 << (count % 63);
        all.push(match begins {
            Begins::Block => outer,
            Begins::InlinedFunction => Frames {
                own,
                open: outer.open | own,
            },
            Begins::Successor => Frames { own, open: own },
        });
    }
    all
}

#[derive(PartialEq)]
pub(crate) enum Callee {
    Own,
    MayKeepArguments,
    ReturnsFirstArgument,
    ForgetsArguments,
}
type Describe<'a> = &'a mut dyn FnMut(&Ir, &Node) -> Callee;

#[derive(Copy, Clone, Default)]
struct Way {
    /// The variable into which a node points.
    target: u32,
    /// The frames of the variables whose addresses get around when it is evaluated.
    exposes: u64,
}

impl Ir {
    /// By node. Operands lie ahead of what is done with them.
    fn ways_to_variables(&self, frames: &[Frames], callee: Describe<'_>) -> Vec<Way> {
        let mut ways = vec![Way::default(); self.nodes.len()];
        for (n, d) in self.nodes.all().iter().enumerate() {
            let target = |n: u32| ways[n as usize].target;
            let (target, harmless) = match d.op {
                LADDR => (d.a, 0),
                ADD if target(d.a) == 0 => (target(d.b), 2),
                ADD | SUB if target(d.b) == 0 => (target(d.a), 2),
                COMMA => (target(d.b), 2),
                LOAD | ZERO | PREFETCH | COPY | CMP | OPAQUE => (0, 2),
                STORE | RMW => (0, 1),
                CALL if self.extra[d.b + 3] == ABI_MEM as u32 => {
                    (0, 2 - (d.x & CALL_DIRECT != 0) as u32)
                }
                CALL if d.x & CALL_DIRECT != 0 && d.c != 0 => match callee(self, d) {
                    Callee::ReturnsFirstArgument => (target(self.extra[d.b + 4]), !0),
                    Callee::ForgetsArguments => (0, !0),
                    _ => (0, 0),
                },
                _ => (0, 0),
            };
            let (mut exposes, mut number) = (0, 0);
            each_child!(d, self.extra, |c| {
                let it = ways[c as usize];
                number += 1;
                exposes |= it.exposes;
                if it.target != 0 && number > harmless {
                    exposes |= frames[self.vars[it.target].scope as usize].own;
                }
            });
            ways[n] = Way { target, exposes };
        }
        ways
    }
    /// By statement: the frames that may have been exposed when it has been evaluated.
    fn exposed_behind(&self, ways: &[Way], f: &FnIr) -> Vec<u64> {
        const MOST_ROUNDS: u32 = 8;
        let (mut behind, mut at_label) = (vec![0; self.stmts.len()], vec![0; self.alias.len()]);
        let mut at_all_labels = 0;
        for _ in 0..MOST_ROUNDS {
            let (mut now, mut has_changed) = (0, false);
            for (s, behind) in self.stmts.all().iter().zip(&mut behind) {
                match s.op {
                    S_NOP | S_SCOPE => continue,
                    S_LABEL => now |= at_label[s.a as usize] | at_all_labels,
                    S_JMP => {}
                    S_RET2 => now |= ways[s.a as usize].exposes | ways[s.b as usize].exposes,
                    _ => now |= ways[s.a as usize].exposes,
                }
                *behind = now;
                let mut pass_on = |to: &mut u64| {
                    has_changed |= now & !*to != 0;
                    *to |= now;
                };
                if matches!(s.op, S_JMP | S_BRT | S_BRF) {
                    pass_on(&mut at_label[resolve(&self.alias, s.b) as usize]);
                }
                if matches!(s.op, S_SWITCH | S_IJMP) || f.flags & FN_ASM != 0 {
                    pass_on(&mut at_all_labels);
                }
                let ends = |d: Node| d.op == TRAP || (d.op == CALL && d.x & CALL_NORETURN != 0);
                if matches!(s.op, S_JMP | S_RET..=S_IJMP)
                    || (s.op == S_EVAL && ends(self.nodes[self.last_of(s.a, true)]))
                {
                    now = 0;
                }
            }
            if !has_changed {
                return behind;
            }
        }
        vec![u64::MAX; self.stmts.len()]
    }
    /// What is evaluated last.
    pub(crate) fn last_of(&self, mut n: u32, is_dropped: bool) -> u32 {
        loop {
            n = match self.nodes[n] {
                d if d.op == COMMA => d.b,
                d if d.op == EXT && is_dropped => d.a,
                _ => return n,
            };
        }
    }
    fn is_plain(&self, v: u32) -> bool {
        self.vars[v].fl & (V_ADDR | V_VOLATILE) == 0 && self.vars[v].mt >= I32
    }
    /// Pairs of a statement and a call in it, from the end.
    fn last_calls(&self) -> Vec<[u32; 2]> {
        let (mut found, mut at_label) = (Vec::new(), vec![UNKNOWN; self.alias.len()]);
        let mut returned = UNKNOWN;
        for i in (0..self.stmts.n()).rev() {
            let s = self.stmts[i];
            let value = match s.op {
                S_NOP | S_SCOPE => continue,
                S_LABEL => {
                    at_label[s.a as usize] = returned;
                    continue;
                }
                S_JMP => {
                    returned = at_label[resolve(&self.alias, s.b) as usize];
                    continue;
                }
                S_RET | S_RET2 if s.c != 0 => s.c,
                S_RET if s.a == 0 => {
                    returned = NOTHING;
                    continue;
                }
                S_RET => s.a,
                S_EVAL if returned == NOTHING && self.nodes[s.a].ty != F80 => s.a,
                S_EVAL if self.nodes[s.a].op == SETVAR && self.nodes[s.a].a == returned => {
                    self.nodes[s.a].b
                }
                _ => 0,
            };
            let is_dropped = s.op == S_EVAL && returned == NOTHING;
            let (d, last) = (self.nodes[value], self.last_of(value, is_dropped));
            returned = match d.op {
                VAR if !is_dropped && self.is_plain(d.a) => d.a,
                _ => UNKNOWN,
            };
            let d = self.nodes[last];
            let is_left_on_x87 =
                || is_dropped && d.x & CALL_MULTI != 0 && self.extra[d.b + 3] >= ABI_X87 as u32;
            if d.op == CALL && d.x & (CALL_TWICE | CALL_NORETURN) == 0 && !is_left_on_x87() {
                found.push([i, last]);
            }
        }
        found
    }
    /// Not of libraries: after a crash in there, the frame tells who has called what.
    pub(crate) fn find_tail_calls(&mut self, f: &FnIr, callee: Describe<'_>) {
        const OBSTACLES: u32 = FN_VARARG
            | FN_TWICE
            | FN_ALLOCA
            | FN_VLA
            | FN_FRAME
            | FN_TRY
            | FN_ENTRY_POINT
            | FN_NAKED
            | FN_SAVE_ALL
            | FN_KEEPS_FRAME;
        if f.flags & OBSTACLES != 0 || self.scopes[f.scope0].calls == 0 {
            return;
        }
        let (mut found, room) = (self.last_calls(), f.incoming.min(MOST_WORTH_MOVING));
        found.retain(|&[_, call]| {
            let d = &self.nodes[call];
            self.extra[d.b] <= room && (d.x & CALL_DIRECT == 0 || callee(self, d) == Callee::Own)
        });
        if !found.is_empty() && self.vars.all().iter().any(|it| it.fl & V_ADDR != 0) {
            let frames = frames_of(self.scopes.all().iter().map(|it| (it.parent, it.begins)));
            let ways = self.ways_to_variables(&frames, callee);
            let (mut scope, mut next) = (f.scope0, 0);
            let exposed = self.exposed_behind(&ways, f);
            found.reverse();
            found.retain(|&[at, call]| {
                let scopes = self.stmts.slice(next, at).iter();
                scope = (scopes.rev().find(|it| it.op == S_SCOPE)).map_or(scope, |it| it.a);
                next = at;
                let mut is_hidden = exposed[at as usize] & frames[scope as usize].open == 0;
                each_child!(self.nodes[call], self.extra, |c| is_hidden &=
                    ways[c as usize].target == 0);
                is_hidden
            });
        }
        for [at, call] in found {
            self.nodes[call].x |= CALL_TAIL;
            let s = &mut self.stmts[at];
            if s.op == S_EVAL && self.nodes[s.a].op == SETVAR {
                (s.op, s.a) = (S_RET, self.nodes[s.a].b);
            }
        }
    }
}
