//! What a caller needs to know about a function.
use super::alias::Objects;
use super::cfg::Cfg;
use super::func::*;
use super::library::has_shape;
use super::{Input, World};
use crate::ir::*;
use crate::tail_calls::Callee;
use crate::target::{Convention, Target};

/// Beside the bits for the arguments in general registers: all that can be reached without them.
pub(super) const ELSEWHERE: u8 = 128;
pub(super) fn bit_of_argument(place: u32) -> u8 {
    if place < 7 { 1 << place } else { ELSEWHERE }
}

// In `fl`.
pub(super) const NEVER_RETURNS: u16 = 1;
/// To nothing else that exists points what it returns.
pub(super) const ALLOCATES: u16 = 2;
/// A pointer into the object to which the first argument points, or null.
pub(super) const RETURNS_FIRST: u16 = 4;
pub(super) const SETS_ERRNO: u16 = 8;
pub(super) const IS_COLD: u16 = 16;
/// It does something that has to happen, apart from writing to the memory of the program.
pub(super) const ACTS: u16 = 32;
/// It can be called at any time.
pub(super) const IS_HARMLESS: u16 = 64;
pub(super) const LOOKS_AT_FLOATING_POINT_STATE: u16 = 128;
/// Of a variable: it is only ever accessed by its name.
pub(super) const IS_PRIVATE: u16 = 256;
/// Of a variable that is private.
pub(super) const IS_NEVER_WRITTEN: u16 = 512;
const HAS_BEEN_LOOKED_UP: u16 = 1024;
/// It belongs to the C library.
pub(super) const IS_DESCRIBED: u16 = 2048;
/// Or call what does, so that it may never come to an end.
pub(super) const MAY_CALL_ITSELF: u16 = 4096;
/// Of a thread-local variable, which is harmless unless it is that of a library.
pub(super) const FINDS_COPY: u16 = 8192;

/// It may call all whose address has got around.
const AS_STRANGERS: u64 = 1 << 63;

pub(super) fn bit_of_register(place: u32) -> u32 {
    1 << (place % A_FPR + (place >= A_FPR) as u32 * 16)
}

#[derive(Copy, Clone, PartialEq)]
pub(crate) struct Traits {
    pub(super) reads: u8,
    pub(super) writes: u8,
    /// The arguments that others may get hold of.
    pub(super) keeps: u8,
    /// One of `library`.
    pub(super) is: u8,
    pub(super) fl: u16,
    /// The general registers, and from 16 on the others, whose arguments do not matter.
    pub(super) ignores: u32,
    /// Of a function of the C library, unless it does not matter.
    pub(super) shape: u32,
    /// A bit stands for several variables.
    pub(super) reads_private: u64,
    pub(super) writes_private: u64,
    /// With its type.
    pub(super) result: Option<(Known, u8)>,
}

impl Traits {
    pub(super) const UNKNOWN: Traits = Traits {
        reads: !0,
        writes: !0,
        keeps: !0,
        is: 0,
        fl: ACTS,
        ignores: 0,
        shape: 0,
        reads_private: AS_STRANGERS,
        writes_private: AS_STRANGERS,
        result: None,
    };
    const NOTHING: Traits = Traits {
        reads: 0,
        writes: 0,
        keeps: 0,
        fl: 0,
        reads_private: 0,
        writes_private: 0,
        ..Traits::UNKNOWN
    };
    pub(super) fn is_pure(&self) -> bool {
        self.writes == 0
            && self.writes_private == 0
            && self.fl & (ACTS | SETS_ERRNO | NEVER_RETURNS) == 0
    }
    pub(super) fn reads_nothing(&self) -> bool {
        self.reads == 0 && self.reads_private == 0
    }
}

/// By symbol.
#[derive(Default, Clone)]
pub(crate) struct Table {
    all: Vec<Traits>,
    /// What code that is not known may read and write of what is private.
    by_strangers: Option<[u64; 2]>,
    /// See `find_wrappers`.
    wrappers: Vec<u32>,
}

impl Table {
    pub(super) fn at(&self, symbol: u32) -> Traits {
        let mut it = *self.all.get(symbol as usize).unwrap_or(&Traits::UNKNOWN);
        if it.reads_private & AS_STRANGERS != 0 {
            let [reads, writes] = self.by_strangers.unwrap_or([!0; 2]);
            it.reads_private |= reads;
            it.writes_private |= writes;
        }
        it
    }
    pub(super) fn flags(&self, symbol: u32) -> u16 {
        self.all.get(symbol as usize).map_or(0, |it| it.fl)
    }
    pub(super) fn at_mut(&mut self, symbol: u32) -> &mut Traits {
        if self.all.len() <= symbol as usize {
            self.all.resize(symbol as usize * 2 + 64, Traits::UNKNOWN);
        }
        &mut self.all[symbol as usize]
    }
    /// For a function that the program does not define.
    pub(crate) fn look_up(&mut self, symbol: u32, name: &[u8], target: Target, is_trusted: bool) {
        let it = self.at_mut(symbol);
        if it.fl & HAS_BEEN_LOOKED_UP == 0 {
            let known = super::library::traits_of(name, target);
            let counts = |it: &Traits| is_trusted || it.fl & LOOKS_AT_FLOATING_POINT_STATE != 0;
            *it = known.filter(counts).unwrap_or(Traits::UNKNOWN);
            it.fl |= HAS_BEEN_LOOKED_UP;
        }
    }
    pub(crate) fn makes_strict(&self, symbol: u32) -> bool {
        self.flags(symbol) & LOOKS_AT_FLOATING_POINT_STATE != 0
    }
    /// Those that look at that state and compute nothing do it for their callers.
    pub(super) fn find_wrappers(&mut self, inputs: &[&Input]) {
        const MOST_NODES: u32 = 64;
        let computes = |it: &Input| {
            let mut nodes = it.ir.nodes.all().iter();
            nodes.any(|d| (ADD..=BITCAST).contains(&d.op) && d.ty > I64)
        };
        let has_assembly =
            |it: &Input| (it.ir.nodes.all().iter()).any(|d| matches!(d.op, INSN | ASM));
        let is_candidate =
            |it: &&&Input| it.place == 0 && it.header.node1 <= MOST_NODES && !computes(it);
        let candidates: Vec<_> = inputs.iter().filter(is_candidate).collect();
        let mut has_more = true;
        while core::mem::take(&mut has_more) {
            for it in &candidates {
                if !self.makes_strict(it.header.func)
                    && ((it.header.flags & FN_STRICT != 0 && has_assembly(it))
                        || it.ir.symbols_named().any(|g| self.makes_strict(g)))
                {
                    self.note_wrapper(it.header.func);
                    has_more = true;
                }
            }
        }
    }
    fn note_wrapper(&mut self, symbol: u32) {
        self.at_mut(symbol).fl |= LOOKS_AT_FLOATING_POINT_STATE;
        self.wrappers.push(symbol);
    }
    pub(super) fn only_wrappers(&self) -> Table {
        let mut few = Table::default();
        self.wrappers.iter().for_each(|&it| few.note_wrapper(it));
        few
    }
    pub(super) fn take_over_from(&mut self, other: &Table, optimized: &[u32]) {
        for &it in &other.wrappers {
            if !self.makes_strict(it) {
                self.note_wrapper(it);
            }
        }
        for &g in optimized {
            let (it, known) = (self.at_mut(g), other.at(g));
            (it.ignores, it.result) = (known.ignores, known.result);
        }
    }
    pub(crate) fn foreign_callee(&self, ir: &Ir, call: &Node) -> Callee {
        let arguments = ir.extra.slice(call.b + 4, call.b + 4 + call.c * 2);
        let mut arguments =
            (arguments.as_chunks().0.iter()).map(|&[it, place]| (ir.nodes[it].ty, place));
        match self.at(call.a) {
            it if it.fl & IS_DESCRIBED == 0
                || it.keeps != ELSEWHERE
                || !has_shape(it.shape, [call.ty, call.x], &mut arguments) =>
            {
                Callee::MayKeepArguments
            }
            it if it.fl & RETURNS_FIRST != 0 => Callee::ReturnsFirstArgument,
            _ => Callee::ForgetsArguments,
        }
    }
}

/// From letters, each followed by the numbers of arguments: those through which it **r**eads and **w**rites, and those that it **k**eeps.
pub(super) fn described_by(text: &[u8]) -> Traits {
    let (mut it, mut letter) = (Traits::NOTHING, 0);
    for &c in text {
        match (c, letter) {
            (b'0'..=b'6', b'r') => it.reads |= 1 << (c - b'0'),
            (b'0'..=b'6', b'w') => it.writes |= 1 << (c - b'0'),
            (b'0'..=b'6', _) => it.keeps |= 1 << (c - b'0'),
            (b'*', _) => {
                it = Traits {
                    keeps: it.keeps,
                    fl: it.fl | ACTS,
                    ..Traits::UNKNOWN
                }
            }
            (b'g', _) => it.reads |= ELSEWHERE,
            (b'x', _) => it.fl |= NEVER_RETURNS,
            (b'm', _) => it.fl |= ALLOCATES,
            (b'f', _) => it.fl |= RETURNS_FIRST,
            (b'e', _) => it.fl |= SETS_ERRNO,
            (b'a', _) => it.fl |= ACTS,
            (b'h', _) => it.fl |= IS_HARMLESS,
            (b't', _) => it.fl |= FINDS_COPY,
            (b's', _) => {
                it = Traits {
                    fl: ACTS | LOOKS_AT_FLOATING_POINT_STATE,
                    ..Traits::UNKNOWN
                }
            }
            _ => letter = c,
        }
    }
    it.keeps |= ELSEWHERE;
    it.fl |= IS_DESCRIBED;
    it
}

/// From where an argument comes: the bit of a parameter, `ELSEWHERE`, or nothing for what is local.
struct Site {
    callee: u32,
    sources: [u8; 7],
}

/// What a function does by itself, and whom it calls.
pub(super) struct Summary {
    own: Traits,
    sites: Vec<Site>,
    /// The symbols that it names other than to call them. Those whose address gets around.
    pub(super) named: Vec<u32>,
    pub(super) escaped: Vec<u32>,
    read: Vec<u32>,
    written: Vec<u32>,
    /// It returns what these return, or null, and nothing else gets to see that.
    hands_on: Option<Vec<u32>>,
    /// The function may do what has been left out.
    pub(super) is_as_written: bool,
}

/// What the baseline does, which computes in vain as well.
#[derive(Default)]
pub(super) struct AsWritten {
    reads: u8,
    /// Of what does not belong to the C library.
    calls: Option<usize>,
    /// If it may find other values than the optimizer has made up.
    pub(super) in_full: Option<Summary>,
}

impl AsWritten {
    /// Variables have been turned into values, and nothing has been left out yet.
    pub(super) fn of(f: &Func, c: &Cfg, world: &World<'_>) -> AsWritten {
        let source = |mut v: V| loop {
            let d = f.at(f.find(v));
            match (d.op, f.pointer_and_distance(d)) {
                (SLOT | ALLOCA, _) => return 0,
                (GADDR, _) => return ELSEWHERE,
                (PARAM, _) => return bit_of_argument(d.a),
                (_, Some((pointer, distance))) if f.at(f.find(distance)).op != SUB => v = pointer,
                _ => return !0,
            }
        };
        let (mut reads, mut calls) = (0, 0);
        for &v in c.order.iter().flat_map(|&b| &f.block(b).insts) {
            let d = f.at(v);
            match d.op {
                LOAD => reads |= source(d.a),
                COPY => reads |= source(d.b),
                INSN if d.x as u32 & P_READS != 0 => reads = !0,
                CALL => {
                    let callee = world.traits_of(d);
                    let is_described = callee.fl & IS_DESCRIBED != 0;
                    calls += !is_described as usize;
                    if is_described && callee.reads & ELSEWHERE != 0 {
                        reads = !0;
                    }
                    for &[value, place, _] in f.arguments(v) {
                        let is_read = is_described && callee.reads & bit_of_argument(place) != 0;
                        if place >= A_COPY || is_read {
                            reads |= source(value);
                        }
                    }
                }
                _ => {}
            }
        }
        let calls = Some(calls);
        let in_full = None;
        AsWritten {
            reads,
            calls,
            in_full,
        }
    }
}

impl Summary {
    pub(super) fn of(f: &Func, c: &Cfg, written: AsWritten, world: &World<'_>) -> Summary {
        let trusting = world.trusting();
        let objects = Objects::of(f, c, &trusting);
        let mut it = Summary {
            own: Traits::NOTHING,
            sites: Vec::new(),
            named: Vec::new(),
            escaped: Vec::new(),
            read: Vec::new(),
            written: Vec::new(),
            hands_on: Some(Vec::new()),
            is_as_written: false,
        };
        let source = |v: V| {
            let root = objects.root(f, v);
            match *f.at(root) {
                _ if root == 0 || f.is_local(root) => 0,
                d if d.op == PARAM => bit_of_argument(d.a),
                _ => ELSEWHERE,
            }
        };
        let (mut result, mut returns, mut returns_first) = (None, false, true);
        it.own.ignores = !0;
        for &v in c.order.iter().flat_map(|&b| &f.block(b).insts) {
            let d = f.at(v);
            let access = |it: &mut Summary, address: V, reads: bool, writes: bool| {
                let root = f.at(objects.root(f, address));
                if root.op == GADDR && (root.a == 0 || root.x & IS_CONSTANT != 0) {
                } else if root.op == GADDR {
                    it.read.extend(reads.then_some(root.a));
                    it.written.extend(writes.then_some(root.a));
                } else {
                    it.own.reads |= reads as u8 * source(address);
                    it.own.writes |= writes as u8 * source(address);
                }
            };
            match d.op {
                LOAD | STORE if d.fl & (VOLATILE | IN_ORDER) == 0 => {
                    access(&mut it, d.a, d.op == LOAD, d.op == STORE);
                }
                ZERO => access(&mut it, d.a, false, true),
                COPY => {
                    access(&mut it, d.a, false, true);
                    access(&mut it, d.b, true, false);
                }
                LOAD | STORE if d.fl & IN_ORDER == 0 => {
                    access(&mut it, d.a, d.op == LOAD, d.op == STORE);
                    it.own.fl |= ACTS;
                }
                INSN if d.x as u32 & (P_READS | P_WRITES | P_STAYS) == 0 => {}
                LOAD | STORE | ATOMIC | CMPXCHG | FENCE | INSN => {
                    let addresses = f.operands(v).filter(|&it| f.ty(it) == I64);
                    addresses.for_each(|address| access(&mut it, address, true, true));
                    it.own = Traits {
                        ignores: it.own.ignores,
                        keeps: it.own.keeps,
                        ..Traits::UNKNOWN
                    };
                }
                CALL => {
                    let (mut sources, callee) = ([0; 7], world.traits_of(d));
                    for &[value, place, _] in f.arguments(v) {
                        let (root, bit) = (f.at(objects.root(f, value)), bit_of_argument(place));
                        if place >= A_COPY {
                            access(&mut it, value, true, false);
                        } else if root.op == GADDR
                            && callee.fl & IS_DESCRIBED != 0
                            && callee.keeps & bit == 0
                        {
                            access(
                                &mut it,
                                value,
                                callee.reads & bit != 0,
                                callee.writes & bit != 0,
                            );
                        } else if let Some(source_of) = sources.get_mut(place as usize) {
                            *source_of = source(value);
                            it.escaped.extend((root.op == GADDR).then_some(root.a));
                        }
                    }
                    let callee = d.callee();
                    it.sites.push(Site { callee, sources });
                }
                PARAM if d.a < A_STACK => {
                    it.own.ignores &= !bit_of_register(d.a);
                    it.own.keeps |=
                        (d.a < A_FPR && objects.escapes(v)) as u8 * bit_of_argument(d.a);
                }
                RET => {
                    returns = true;
                    let value = if d.c == 1 { f.extra[d.b] } else { 0 };
                    let (known, ty) = (f.known[value], f.ty(value));
                    result = Some(match result {
                        Some((other, same)) if same == ty => (known.or(other), ty),
                        Some(_) => (known, VOID),
                        None => (known, ty),
                    });
                    let number = objects.root(f, value);
                    let root = f.at(number);
                    returns_first &= (root.op, root.a) == (PARAM, A_GPR);
                    if root.op == CALL && objects.is_only_returned(number) {
                        it.hands_on
                            .iter_mut()
                            .for_each(|all| all.push(root.callee()));
                    } else if number != 0 || ty != I64 {
                        it.hands_on = None;
                    }
                }
                STOP if d.x != NEVER_RUNS => it.own.fl |= ACTS,
                _ => {}
            }
        }
        for v in (1..f.insts.n()).filter(|&v| f.uses[v] != 0 && f.at(v).op == GADDR) {
            it.named.push(f.at(v).a);
            it.escaped.extend(objects.escapes(v).then_some(f.at(v).a));
        }
        let has_exit = |l: u32| {
            let mut blocks = c.loops[l as usize].blocks.iter();
            let leaves = |b: B| f.block(b).succs.iter().any(|&to| !c.is_in(to, l));
            blocks.any(|&b| leaves(b) && !f.is_invariant(f.end(b).a, c, l, 6))
        };
        let may_not_end = f.flags & (FN_MAY_NOT_END | FN_LABELADDR) != 0 && !c.loops.is_empty();
        if c.is_irreducible || may_not_end || !(0..c.loops.len() as u32).all(has_exit) {
            it.own.fl |= ACTS;
        }
        let is_of_library = |it: &&Site| world.traits.flags(it.callee) & IS_DESCRIBED != 0;
        let calls = it.sites.len() - it.sites.iter().filter(is_of_library).count();
        it.own.reads |= match written.calls {
            Some(all) if all != calls => !0,
            _ => written.reads,
        };
        // What it finds out may depend on the place of the call.
        it.own.fl |= (f.flags & (FN_FRAME | FN_STRICT) != 0) as u16 * ACTS;
        it.own.keeps |= ELSEWHERE;
        // It finds all its arguments on the stack.
        if f.flags & FN_VARARG != 0 && f.target.convention() == Convention::WindowsArm64 {
            it.own.keeps = !0;
        }
        it.own.fl |=
            (!returns as u16 * NEVER_RETURNS) | ((returns && returns_first) as u16 * RETURNS_FIRST);
        it.own.result = result.filter(|it| it.1 <= I64);
        it.own.ignores *= (f.flags & (FN_VARARG | FN_FRAME | FN_ASM) == 0) as u32;
        if f.features & crate::features::OPAQUE != 0 {
            (it.own, it.hands_on) = (Traits::UNKNOWN, None);
        }
        let Some(mut whole) = written.in_full else {
            return it;
        };
        (whole.own.ignores, whole.own.result) = (it.own.ignores, it.own.result);
        whole.own.reads |= it.own.reads;
        whole.sites.extend(it.sites);
        whole.named.extend(it.named);
        whole.escaped.extend(it.escaped);
        whole.is_as_written = true;
        whole
    }
    pub(super) fn callees(&self) -> impl Iterator<Item = u32> {
        self.sites.iter().map(|it| it.callee)
    }
}

pub(super) fn bit_of_private(symbol: u32) -> u64 {
    1 << (symbol % 63)
}

impl Table {
    /// `is_called_by_strangers` is there if nothing else belongs to the program, and what is private has been marked.
    pub(super) fn infer(
        &mut self,
        all: &[(u32, &Summary)],
        is_called_by_strangers: Option<&dyn Fn(u32) -> bool>,
    ) {
        for &(g, summary) in all {
            let mut it = summary.own;
            for (symbols, elsewhere, private) in [
                (&summary.read, &mut it.reads, &mut it.reads_private),
                (&summary.written, &mut it.writes, &mut it.writes_private),
            ] {
                for &symbol in symbols {
                    match self.flags(symbol) & IS_PRIVATE {
                        0 => *elsewhere |= ELSEWHERE,
                        _ => *private |= bit_of_private(symbol),
                    }
                }
            }
            (summary.written.iter()).for_each(|&it| self.at_mut(it).fl &= !IS_NEVER_WRITTEN);
            it.fl |= self.flags(g) & (IS_COLD | LOOKS_AT_FLOATING_POINT_STATE);
            *self.at_mut(g) = it;
        }
        self.by_strangers = is_called_by_strangers.map(|_| [0; 2]).or(self.by_strangers);
        let callees_first = self.find_recursion(all);
        let mut has_changed = true;
        while core::mem::take(&mut has_changed) {
            for &(g, summary) in callees_first.iter().map(|&i| &all[i as usize]) {
                let before = self.all[g as usize];
                let mut it = before;
                for site in &summary.sites {
                    let callee = self.at(site.callee);
                    let through = |reach: u8| {
                        let sources = site
                            .sources
                            .iter()
                            .zip(0..)
                            .filter(|it| reach >> it.1 & 1 != 0);
                        sources.fold(reach & ELSEWHERE, |all, it| all | it.0)
                    };
                    it.reads |= through(callee.reads);
                    it.writes |= through(callee.writes);
                    it.keeps |= through(callee.keeps);
                    it.reads_private |= callee.reads_private;
                    it.writes_private |= callee.writes_private;
                    it.fl |= callee.fl & (ACTS | SETS_ERRNO | MAY_CALL_ITSELF);
                    it.fl |= (callee.fl & (NEVER_RETURNS | ALLOCATES) != 0) as u16 * ACTS;
                }
                let allocates = |&callee: &u32| self.flags(callee) & ALLOCATES != 0;
                let are_fresh = |all: &&Vec<u32>| !all.is_empty() && all.iter().all(allocates);
                it.fl |= summary.hands_on.iter().any(|it| are_fresh(&it)) as u16 * ALLOCATES;
                if let (Some(is_meant), Some(known)) =
                    (is_called_by_strangers, &mut self.by_strangers)
                    && is_meant(g)
                {
                    let more = [known[0] | it.reads_private, known[1] | it.writes_private];
                    has_changed |= more != *known;
                    *known = more;
                }
                has_changed |= it != before;
                self.all[g as usize] = it;
            }
        }
    }
    /// Marks one of each circle at least. Returns their numbers, callees ahead of callers as far as that goes.
    fn find_recursion(&mut self, all: &[(u32, &Summary)]) -> Vec<u32> {
        const IS_OPEN: u32 = NONE - 1;
        let mut number_of = vec![NONE; self.all.len()];
        for (&(g, _), i) in all.iter().zip(0..) {
            number_of[g as usize] = i;
        }
        let (mut order, mut open) = (Vec::with_capacity(all.len()), Vec::new());
        for &(first, _) in all {
            let mut next = first;
            loop {
                match number_of.get_mut(next as usize) {
                    Some(&mut IS_OPEN) => self.all[next as usize].fl |= MAY_CALL_ITSELF,
                    Some(&mut NONE) | None => {}
                    Some(number) => {
                        let i = core::mem::replace(number, IS_OPEN);
                        open.push((i, all[i as usize].1.callees()));
                    }
                }
                let Some((i, callees)) = open.last_mut() else {
                    break;
                };
                next = callees.next().unwrap_or(NONE);
                if next == NONE {
                    number_of[all[*i as usize].0 as usize] = NONE;
                    order.push(*i);
                    open.pop();
                }
            }
        }
        order
    }
}
