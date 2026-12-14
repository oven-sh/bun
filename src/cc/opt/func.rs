//! A function in SSA form. What has an effect or may trap stands in a block. All else floats, exists once, and gets its place when code is selected.
use super::Answers;
use super::proofs::needed_for_type;
use crate::features::Features;
use crate::ir::*;
use crate::target::{Arch, Target};
use crate::util::UVec;

/// A value, or the instruction that computes it. Zero stands for none.
pub(super) type V = u32;
/// A block.
pub(super) type B = u32;
pub(super) const NONE: u32 = u32::MAX;

// `SLOT`: the address of `a`. `OUT`: of the arguments on the stack. `TABLE`: of that of the switch `a`. `PARAM`: what has come at the place `a` in the type `x`. `PART`: the result `b` of `a`.
// `LANE`: the part of 16 bytes that has the number `b`, which is not zero, among those of the type `x`, which has no sign.
// `GET`, `SET`: of the variable `a`. `ORDER`: what the function `x` of the library makes of two numbers. `PHI`: operands at `a`, room for `b`.
// `PROOF`: here the processor has the features in `b` and `c`, unless `x` says that what needs them may yet turn out to be idle.
// `BR`: to the first successor unless `a` is zero. `SWITCH`: `c` ranges at `b`, or else to the first successor. `RET`: `c` values at `b`.
numbered! { NAMES_OF_MORE_OPS from OPAQUE + 1; pub(super)
    SLOT, OUT, TABLE, HIGHEST_BIT, LANE, ROUND, FMIN, FMAX, ORDER, VCONST, PHI, PARAM, PART, GET, SET, PROOF, ASSUME,
    JMP, BR, SWITCH, RET, IJMP, STOP,
}

// In `fl`, beside `EXACT` and `POINTS`.
/// Of what would float, were it not for a trap or the state of the processor.
pub(super) const STAYS: u8 = 4;
pub(super) const VOLATILE: u8 = 8;
pub(super) const IN_ORDER: u8 = 16;
pub(super) const IS_ALIGNED: u8 = 32;
/// Of a load: nothing writes there.
pub(super) const UNCHANGING: u8 = 64;
/// Not to be taken apart again.
pub(super) const FINAL: u8 = 128;
// Of an access, in the end: it is not to be joined to that of a neighbour.
pub(super) const NOT_WITH_LOWER: u8 = 1;
pub(super) const NOT_WITH_HIGHER: u8 = 2;
// Of `INSN`.
pub(super) const TAKES_AVX2: u8 = 1;
// In `x` of `ROUND`, and in the bits `ROUNDING` of that of `F2I`, where zero stands for `TO_ZERO`.
// From 1 on: down, up, to zero, as set, the same without an exception, to even, away from zero.
pub(super) const DOWN: u8 = 1;
pub(super) const UP: u8 = 2;
pub(super) const TO_ZERO: u8 = 3;
pub(super) const AS_SET: u8 = 4;
pub(super) const AS_SET_QUIETLY: u8 = 5;
pub(super) const ROUNDING: u8 = 7;
pub(super) const ROUNDING_ON_X64: [u8; 7] = [0, 9, 10, 11, 4, 12, 8];
// Of a call.
pub(super) const TAIL: u8 = 1;
/// It is not worth inlining.
pub(super) const KEPT: u8 = 2;
/// It goes with `PURE`.
pub(super) const IS_SURE_TO_RETURN: u8 = 4;
pub(super) const PURE: u8 = 8;
/// To nothing else that exists points what it returns.
pub(super) const FRESH: u8 = 16;
/// The easy cases do not get there any more.
pub(super) const HAS_BEEN_SHORTENED: u8 = 32;
/// Than the function of the C library that has this name.
pub(super) const HAS_OTHER_TYPES: u8 = 64;
/// Of a branch.
pub(super) const GUARDS_LOOP: u8 = 1;

// In `done` of a block.
pub(super) const ROTATED: u8 = 1;
/// The loop takes the turns that are left by another, which takes several at once.
pub(super) const HAS_BEEN_WIDENED: u8 = 2;
/// It reads again what the turn before has read, which suits vectors better.
pub(super) const READS_AGAIN: u8 = 4;
/// The loop takes those turns of the one around it that skip most of that.
pub(super) const TAKES_SHORT_TURNS: u8 = 8;
pub(super) const HAS_NAME: u8 = 16;
/// `for`, `while` or `do`.
pub(super) const IS_STATEMENT: u8 = 32;
/// It is there for the loop to be entered at other places.
pub(super) const CHOOSES_ENTRY: u8 = 64;

/// Nothing lies below.
pub(super) const LOWEST_ADDRESS: i64 = 1 << 16;

/// In `x` of `STOP`, which traps otherwise.
pub(super) const NEVER_RUNS: u8 = 1;
/// In `x` of a switch: it goes to `a`, and the ranges describe the table from which that has been taken.
pub(super) const IS_TABLE: u8 = 1;
/// In `x` of a phi.
pub(super) const HEADS_LOOP: u8 = 1;
// In `x` of `GADDR`.
pub(super) const MAY_BE_NULL: u8 = 1;
pub(super) const IS_CONSTANT: u8 = 2;

// In `x` of a branch.
pub(super) const LIKELY: u8 = 1;
pub(super) const UNLIKELY: u8 = 2;

/// Of a call, at `b`: bytes on the stack, vector registers, scope, parts of the result. Then the value, the place and the size of each of `c` arguments.
/// With `TAIL`, the bytes that take the place of those of the function end at the first and start at the third.
pub(super) const WORDS_OF_CALL: u32 = 4;
/// Of a range of a switch: the first value, the last one and the number of the successor.
pub(super) const WORDS_OF_RANGE: u32 = 5;

#[derive(Copy, Clone, PartialEq, Eq, Default, Debug)]
pub(super) struct Inst {
    pub(super) op: u8,
    pub(super) ty: u8,
    pub(super) fl: u8,
    pub(super) x: u8,
    pub(super) a: u32,
    pub(super) b: u32,
    pub(super) c: u32,
}

impl Inst {
    #[inline(always)]
    pub(super) fn new(op: u8, ty: u8, x: u8, a: u32, b: u32, c: u32) -> Inst {
        let fl = 0;
        Inst {
            op,
            ty,
            fl,
            x,
            a,
            b,
            c,
        }
    }
    #[inline(always)]
    pub(super) fn with(self, fl: u8) -> Inst {
        Inst { fl, ..self }
    }
    #[inline(always)]
    pub(super) fn imm(&self) -> i64 {
        (self.b as u64 | (self.c as u64) << 32) as i64
    }
    #[inline(always)]
    pub(super) fn floats(&self) -> bool {
        FLOATS[self.op as usize] && self.fl & STAYS == 0
    }
    /// How many of `a`, `b` and `c` are values.
    #[inline(always)]
    pub(super) fn arity(&self) -> u8 {
        ARITY[self.op as usize]
    }
    /// Of a call: the symbol whose traits count, or zero.
    pub(super) fn callee(&self) -> u32 {
        let is_known = self.x & CALL_DIRECT != 0 && self.fl & HAS_OTHER_TYPES == 0;
        if is_known { self.a } else { 0 }
    }
    pub(super) fn ends_block(&self) -> bool {
        self.op >= JMP
    }
}

static FLOATS: [bool; 256] = {
    let mut t = [false; 256];
    let mut op = ADD;
    while op <= SELECT {
        t[op as usize] = true;
        op += 1;
    }
    let more = [
        CONST,
        FCONST,
        GADDR,
        LABELADDR,
        FRAMEADDR,
        LOAD,
        INSN,
        SLOT,
        OUT,
        TABLE,
        HIGHEST_BIT,
        LANE,
        ROUND,
        FMIN,
        FMAX,
        ORDER,
        VCONST,
    ];
    let mut i = 0;
    while i < more.len() {
        t[more[i] as usize] = true;
        i += 1;
    }
    t
};
static ARITY: [u8; 256] = {
    let mut t = [0; 256];
    let mut op = ADD;
    while op <= BITCAST {
        t[op as usize] = if op <= UMULHI || op == CMP { 2 } else { 1 };
        op += 1;
    }
    let one = [
        LOAD,
        HIGHEST_BIT,
        LANE,
        ROUND,
        ZERO,
        ALLOCA,
        SPRESTORE,
        PREFETCH,
        ASM,
        PART,
        ASSUME,
        BR,
        SWITCH,
        IJMP,
    ];
    let mut i = 0;
    while i < one.len() {
        t[one[i] as usize] = 1;
        i += 1;
    }
    let two = [STORE, COPY, ATOMIC, FMIN, FMAX, ORDER];
    i = 0;
    while i < two.len() {
        t[two[i] as usize] = 2;
        i += 1;
    }
    t[SELECT as usize] = 3;
    t[CMPXCHG as usize] = 3;
    t
};

/// What holds for a value wherever it is computed.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) struct Known {
    pub(super) zeros: u64,
    /// Taken for signed.
    pub(super) lo: i64,
    pub(super) hi: i64,
}

impl Known {
    pub(super) fn nothing(ty: u8) -> Known {
        match ty {
            I32 => Known::between(i32::MIN as i64, i32::MAX as i64),
            _ => Known::between(i64::MIN, i64::MAX),
        }
    }
    pub(super) fn between(lo: i64, hi: i64) -> Known {
        let zeros = if lo >= 0 { zeros_up_to(hi) } else { 0 };
        Known { zeros, lo, hi }
    }
    pub(super) fn exactly(v: i64) -> Known {
        Known {
            zeros: !v as u64,
            lo: v,
            hi: v,
        }
    }
    pub(super) fn or(self, other: Known) -> Known {
        Known {
            zeros: self.zeros & other.zeros,
            lo: self.lo.min(other.lo),
            hi: self.hi.max(other.hi),
        }
    }
    pub(super) fn and(self, other: Known) -> Known {
        Known {
            zeros: self.zeros | other.zeros,
            lo: self.lo.max(other.lo),
            hi: self.hi.min(other.hi),
        }
    }
}

/// The bits that are zero in all numbers from zero to `hi`.
pub(super) fn zeros_up_to(hi: i64) -> u64 {
    match hi {
        0 => !0,
        _ => !(u64::MAX >> hi.leading_zeros()),
    }
}

#[derive(Default, Clone)]
pub(super) struct Block {
    pub(super) phis: Vec<V>,
    /// The last one ends it.
    pub(super) insts: Vec<V>,
    /// If there are several, each has no other successor.
    pub(super) preds: Vec<B>,
    pub(super) succs: Vec<B>,
    /// Where it is likely to be among those of its successor.
    pub(super) place_among_preds: u32,
    /// Its number among the labels whose address is taken, from 1 on.
    pub(super) label: u32,
    pub(super) is_cold: bool,
    /// It only runs on processors that do, which may not hold for the rest.
    pub(super) has_avx2: bool,
    pub(super) proven: u64,
    /// What has been done to the loop that it heads.
    pub(super) done: u8,
    /// In which it begins, if that is known.
    pub(super) scope: Option<u32>,
    /// As of the last sweep: a hash of the conditions that hold, and the number of predecessors.
    pub(super) context: u32,
    pub(super) preds_seen: u32,
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Home {
    Frame,
    /// Among the arguments on the stack.
    Incoming(u32),
}

#[derive(Copy, Clone)]
pub(super) struct Slot {
    pub(super) size: u32,
    pub(super) align: u32,
    pub(super) scope: u32,
    pub(super) home: Home,
    pub(super) is_volatile: bool,
}

#[derive(Default, Clone)]
pub(super) struct Func {
    pub(super) insts: UVec<Inst>,
    /// It holds for what is computed in vain, too. A phi that lacks an operand gets zero if it has to.
    pub(super) known: UVec<Known>,
    /// Of what does not float.
    pub(super) block_of: UVec<B>,
    /// What has taken the place of a value.
    pub(super) repl: UVec<V>,
    /// How often a value was used when that was last counted.
    pub(super) uses: UVec<u8>,
    pub(super) first_uncounted: V,
    /// The number of the last loop in which a value changes. Inner loops come behind outer ones.
    pub(super) rank: UVec<u16>,
    /// When a value has last been made as simple as possible.
    epoch_of: UVec<u16>,
    epoch: u16,
    /// When there has last been news about a value. Between two epochs the next one counts.
    news_in: UVec<u16>,
    now: u16,
    /// The first value that the last sweep has not seen.
    pub(super) first_unseen: V,
    pub(super) extra: UVec<u32>,
    pub(super) blocks: Vec<Block>,
    pub(super) slots: Vec<Slot>,
    /// The parent of each, and what begins there.
    pub(super) scopes: Vec<(u32, Begins)>,
    /// The type of each variable that has yet to be turned into values.
    pub(super) vars: Vec<u8>,
    /// In their order.
    pub(super) known_of_vars: Vec<(u32, Known)>,
    /// For what is read without having been set.
    pub(super) has_made_up_values: bool,
    pub(super) has_proofs: bool,
    /// That something is constant, which the baseline cannot tell.
    pub(super) has_learned: bool,
    pub(super) learns_nothing: bool,
    pub(super) proven_on_entry: u64,
    /// Since the last epoch.
    pub(super) has_had_news: bool,
    /// Phis have all their operands and know whether they head loops.
    pub(super) is_being_swept: bool,
    /// For shortcuts.
    pub(super) has_been_searched: bool,
    /// No more operations are going to be joined.
    pub(super) has_had_vectors: bool,
    pub(super) folds_under_way: u32,
    pub(super) steps_to_keep_apart: u32,
    table: Vec<V>,
    interned: u32,
    pub(super) flags: u32,
    pub(super) features: Features,
    pub(super) symbol: u32,
    /// The bytes of arguments on the stack that others may replace.
    pub(super) incoming: u32,
    /// From the end of a loop past its head, which does nothing but branch, to the block behind the empty one to which that leads.
    pub(super) ways_past_heads: Vec<[B; 3]>,
    /// By access: another one that may follow at once.
    pub(super) partners: Vec<V>,
    /// Of those whose address is taken. The same for neighbours.
    pub(super) places_of_labels: Vec<u32>,
    pub(super) target: Target,
    /// The flags are looked at, and some of the code has no reason to raise them.
    pub(super) keeps_off_floats: bool,
    /// The slot by way of which values get to the x87 and back.
    pub(super) go_between: u32,
}

/// For every value that the instruction uses, as a place. Not for `PHI`.
macro_rules! each_operand {
    ($f:expr, $v:expr, |$it:ident| $body:expr) => {{
        let d = $f.insts[$v];
        match d.op {
            CALL => {
                if d.x & CALL_DIRECT == 0 {
                    let $it = d.a;
                    $f.insts[$v].a = $body;
                }
                for at in (d.b + WORDS_OF_CALL..).step_by(3).take(d.c as usize) {
                    let $it = $f.extra[at];
                    $f.extra[at] = $body;
                }
            }
            INSN | RET => {
                for at in d.b..d.b + d.c {
                    let $it = $f.extra[at];
                    $f.extra[at] = $body;
                }
            }
            SET => {
                let $it = d.b;
                $f.insts[$v].b = $body;
            }
            _ => {
                let n = d.arity();
                if n >= 1 {
                    let $it = d.a;
                    $f.insts[$v].a = $body;
                }
                if n >= 2 {
                    let $it = d.b;
                    $f.insts[$v].b = $body;
                }
                if n >= 3 {
                    let $it = d.c;
                    $f.insts[$v].c = $body;
                }
            }
        }
    }};
}
pub(super) use each_operand;

pub(super) enum Operands<'a> {
    Few(core::iter::Take<core::array::IntoIter<V, 3>>),
    Many(Option<V>, core::iter::StepBy<core::slice::Iter<'a, V>>),
}

impl Iterator for Operands<'_> {
    type Item = V;
    #[inline(always)]
    fn next(&mut self) -> Option<V> {
        match self {
            Operands::Few(it) => it.next(),
            Operands::Many(first, rest) => first.take().or_else(|| rest.next().copied()),
        }
    }
}

impl Func {
    pub(super) fn new(room: usize) -> Func {
        let mut f = Func {
            insts: UVec::new(room),
            known: UVec::new(room),
            block_of: UVec::new(room),
            repl: UVec::new(room),
            uses: UVec::new(room),
            rank: UVec::new(room),
            epoch_of: UVec::new(room),
            news_in: UVec::new(room),
            table: vec![0; (room * 2).next_power_of_two().max(64)],
            go_between: NONE,
            ..Func::default()
        };
        f.push(Inst::new(NOP, VOID, 0, 0, 0, 0), NONE);
        f.extra.push(0);
        f
    }
    #[inline(always)]
    pub(super) fn at(&self, v: V) -> &Inst {
        &self.insts[v]
    }
    /// How many are read or written.
    pub(super) fn bytes_of(&self, mt: u8) -> u32 {
        if mt == F80 && !self.is_arm64() {
            10
        } else {
            MT_SIZE[mt as usize] as u32
        }
    }
    #[inline(always)]
    pub(super) fn ty(&self, v: V) -> u8 {
        self.insts[v].ty
    }
    #[inline(always)]
    pub(super) fn block(&self, b: B) -> &Block {
        &self.blocks[b as usize]
    }
    #[inline(always)]
    pub(super) fn block_mut(&mut self, b: B) -> &mut Block {
        &mut self.blocks[b as usize]
    }
    #[inline(always)]
    pub(super) fn constant(&self, v: V) -> Option<i64> {
        let d = self.at(v);
        (d.op == CONST).then(|| d.imm())
    }
    pub(super) fn last(&self, b: B) -> V {
        *self.block(b).insts.last().expect("has an end")
    }
    pub(super) fn end(&self, b: B) -> &Inst {
        self.at(self.last(b))
    }
    #[inline(always)]
    pub(super) fn operands(&self, v: V) -> Operands<'_> {
        let d = self.at(v);
        let many = |first, words, step| Operands::Many(first, <[V]>::iter(words).step_by(step));
        match d.op {
            CALL => {
                let first = d.b + WORDS_OF_CALL;
                let callee = (d.x & CALL_DIRECT == 0).then_some(d.a);
                many(callee, self.extra.slice(first, first + d.c * 3), 3)
            }
            INSN | RET => many(None, self.extra.slice(d.b, d.b + d.c), 1),
            PHI => many(None, self.operands_of_phi(v), 1),
            SET => Operands::Few([d.b, 0, 0].into_iter().take(1)),
            _ => Operands::Few([d.a, d.b, d.c].into_iter().take(d.arity() as usize)),
        }
    }
    pub(super) fn operands_of_phi(&self, v: V) -> &[V] {
        let (d, count) = (self.at(v), self.block(self.block_of[v]).preds.len());
        self.extra.slice(d.a, d.a + count as u32)
    }
    /// The value, the place and the size.
    pub(super) fn arguments(&self, call: V) -> &[[u32; 3]] {
        let d = self.at(call);
        let first = d.b + WORDS_OF_CALL;
        self.extra.slice(first, first + d.c * 3).as_chunks().0
    }
    pub(super) fn range(&self, switch: &Inst, i: u32) -> (i64, i64, u32) {
        case(&self.extra, switch.b, i)
    }
    #[inline(always)]
    pub(super) fn find(&self, mut v: V) -> V {
        while self.repl[v] != 0 {
            v = self.repl[v];
        }
        v
    }
    pub(super) fn replace(&mut self, v: V, by: V) {
        debug_assert!(self.find(by) != v && self.ty(v) == self.ty(by));
        self.repl[v] = by;
        self.uses[by] = self.uses[by].saturating_add(self.uses[v]);
    }
    pub(super) fn begin_epoch(&mut self) {
        self.epoch += 1;
        self.now = self.epoch;
    }
    pub(super) fn end_epoch(&mut self) {
        self.now = self.epoch + 1;
        self.first_unseen = self.insts.n();
        self.has_had_news = false;
    }
    pub(super) fn note_news(&mut self, v: V) {
        self.news_in[v] = self.now;
        self.has_had_news = true;
    }
    /// Since the beginning of the epoch that lies `back` behind this one.
    pub(super) fn has_news(&self, v: V, back: u16) -> bool {
        self.news_in[v] + back >= self.epoch
    }
    /// One of its operands has changed since it has been made as simple as possible.
    pub(super) fn is_outdated(&self, v: V) -> bool {
        self.operands(v)
            .any(|it| self.repl[it] != 0 || self.news_in[it] > self.epoch_of[v])
    }
    /// In place of an operand that it lacks. The value is not computed for the purpose.
    pub(super) fn will_do_for(&self, phi: V, v: V) -> bool {
        let is_at_hand = !self.at(v).floats() || self.operands(v).next().is_none();
        is_at_hand && (self.ty(v) > I64 || self.known[phi].or(self.known[v]) == self.known[phi])
    }
    pub(super) fn narrow(&mut self, v: V, known: Known) {
        let both = self.known[v].and(known);
        if both != self.known[v] {
            self.known[v] = both;
            self.note_news(v);
        }
    }
    #[inline(always)]
    pub(super) fn is_current(&self, v: V) -> bool {
        self.epoch_of[v] == self.epoch || !self.at(v).floats() || self.at(v).op <= LABELADDR
    }
    /// By the sweep, of what is pinned.
    pub(super) fn has_been_passed(&self, v: V) -> bool {
        self.epoch_of[v] == self.epoch
    }
    pub(super) fn mark_current(&mut self, v: V) {
        self.epoch_of[v] = self.epoch;
    }
    pub(super) fn with_words(&mut self, mut d: Inst, operands: &[V]) -> Inst {
        if operands != self.extra.slice(d.b, d.b + d.c) {
            d.b = self.extra.n();
            self.extra.extend(operands);
            self.extra.push(d.ty as u32);
        }
        d
    }
    /// Of what floats.
    pub(super) fn with_operands(&mut self, v: V, mut map: impl FnMut(&mut Func, V) -> V) -> Inst {
        let mut d = *self.at(v);
        if d.op == INSN {
            let new: Vec<V> = (d.b..d.b + d.c).map(|i| map(self, self.extra[i])).collect();
            return self.with_words(d, &new);
        }
        let n = d.arity();
        if n >= 1 {
            d.a = map(self, d.a);
        }
        if n >= 2 {
            d.b = map(self, d.b);
        }
        if n >= 3 {
            d.c = map(self, d.c);
        }
        d
    }
    /// Behind those that begin at `first_range`.
    pub(super) fn add_range(&mut self, first_range: u32, first: i64, last: i64, to: u32) {
        let end = self.extra.n();
        if end != first_range {
            let (_, before, same) = case(&self.extra, end - WORDS_OF_RANGE, 0);
            if same == to && before + 1 == first {
                (self.extra[end - 3], self.extra[end - 2]) = (last as u32, (last >> 32) as u32);
                return;
            }
        }
        let halves = |v: i64| [v as u32, (v >> 32) as u32];
        self.extra.extend(&[halves(first), halves(last)].concat());
        self.extra.push(to);
    }
    pub(super) fn split_critical_edges(&mut self) {
        for b in 0..self.blocks.len() as B {
            for i in 0..self.block(b).succs.len() {
                let to = self.block(b).succs[i];
                if self.block(b).succs.len() > 1 && self.block(to).preds.len() > 1 {
                    self.split_edge(b, to);
                }
            }
        }
    }

    #[inline(always)]
    pub(super) fn push(&mut self, d: Inst, block: B) -> V {
        self.known.push(Known::nothing(d.ty));
        self.block_of.push(block);
        self.repl.push(0);
        self.uses.push(2);
        self.rank.push(0);
        self.epoch_of.push(self.epoch);
        self.news_in.push(self.now);
        self.insts.add(d)
    }
    /// At the end of the block.
    pub(super) fn append(&mut self, block: B, d: Inst) -> V {
        let v = self.push(d, block);
        self.known[v] = self.known_of(&d);
        self.block_mut(block).insts.push(v);
        v
    }
    pub(super) fn insert(&mut self, block: B, at: usize, d: Inst) -> V {
        let v = self.push(d, block);
        self.known[v] = self.known_of(&d);
        self.block_mut(block).insts.insert(at, v);
        v
    }
    /// Ahead of what ends the block.
    pub(super) fn insert_at_end(&mut self, block: B, d: Inst) -> V {
        self.insert(block, self.block(block).insts.len() - 1, d)
    }

    #[inline(always)]
    fn hash(&self, d: &Inst) -> u32 {
        const K: u64 = 0x9e37_79b9_7f4a_7c15;
        let head = u32::from_le_bytes([d.op, d.ty, d.fl, d.x]) as u64;
        let mut h = (head | (d.a as u64) << 32).wrapping_mul(K);
        if matches!(d.op, INSN | VCONST) {
            for &it in self.extra.slice(d.b, d.b + d.c) {
                h = (h.rotate_left(29) ^ it as u64).wrapping_mul(K);
            }
        } else {
            h = (h.rotate_left(29) ^ d.imm() as u64).wrapping_mul(K);
        }
        (h >> 32) as u32
    }
    #[inline(always)]
    fn is_same(&self, d: &Inst, e: &Inst) -> bool {
        d == e
            || (matches!(d.op, INSN | VCONST)
                && *d == Inst { b: d.b, ..*e }
                && self.extra.slice(d.b, d.b + d.c) == self.extra.slice(e.b, e.b + e.c))
    }
    #[cold]
    fn grow_table(&mut self) {
        let size = self.table.len() * 2;
        let old = core::mem::replace(&mut self.table, vec![0; size]);
        let mask = self.table.len() - 1;
        for v in old.into_iter().filter(|&v| v != 0) {
            let mut i = self.hash(self.at(v)) as usize & mask;
            while self.table[i] != 0 {
                i = (i + 1) & mask;
            }
            self.table[i] = v;
        }
    }
    pub(super) fn interned(&self, d: &Inst) -> Option<V> {
        let mask = self.table.len() - 1;
        let mut i = self.hash(d) as usize & mask;
        while self.table[i] != 0 {
            if self.is_same(d, self.at(self.table[i])) {
                return Some(self.table[i]).filter(|&it| self.repl[it] == 0);
            }
            i = (i + 1) & mask;
        }
        None
    }
    /// The one value that is computed in this way.
    pub(super) fn intern(&mut self, d: Inst) -> V {
        debug_assert!(d.floats());
        let mask = self.table.len() - 1;
        let mut i = self.hash(&d) as usize & mask;
        loop {
            let v = self.table[i];
            if v == 0 {
                break;
            } else if self.is_same(&d, self.at(v)) {
                if self.epoch_of[v] != self.epoch && self.repl[v] == 0 {
                    self.epoch_of[v] = self.epoch;
                    self.narrow(v, self.known_of(&d));
                    self.rank[v] = self.rank_of(v);
                }
                let found = self.find(v);
                if self.is_current(found) {
                    return found;
                }
                self.interned -= 1;
                break;
            }
            i = (i + 1) & mask;
        }
        let v = self.push(d, NONE);
        self.known[v] = self.known_of(&d);
        self.rank[v] = self.rank_of(v);
        self.table[i] = v;
        self.interned += 1;
        if self.interned as usize * 2 > mask {
            self.grow_table();
        }
        v
    }

    pub(super) fn rank_of(&self, v: V) -> u16 {
        self.operands(v).fold(0, |all, it| all.max(self.rank[it]))
    }

    #[inline(always)]
    pub(super) fn is_arm64(&self) -> bool {
        self.target.arch == Arch::Arm64
    }
    pub(super) fn answers(&self) -> Answers {
        match self.has_learned {
            true => Answers::Better(None),
            false => Answers::OfBaseline,
        }
    }
    pub(super) fn new_block(&mut self) -> B {
        self.blocks.push(Block::default());
        self.blocks.len() as B - 1
    }
    pub(super) fn new_var(&mut self, ty: u8) -> u32 {
        self.vars.push(ty);
        self.vars.len() as u32 - 1
    }
    pub(super) fn new_slot(&mut self, size: u32, align: u32, scope: u32) -> u32 {
        self.slots.push(Slot {
            size,
            align,
            scope,
            home: Home::Frame,
            is_volatile: false,
        });
        self.slots.len() as u32 - 1
    }
    /// Its operands are zero.
    pub(super) fn new_phi(&mut self, block: B, ty: u8) -> V {
        let (at, room) = (self.extra.n(), self.block(block).preds.len() as u32);
        self.extra.resize(at + room, 0);
        let v = self.push(Inst::new(PHI, ty, 0, at, room, 0), block);
        self.block_mut(block).phis.push(v);
        v
    }
    pub(super) fn phi_of(&mut self, block: B, ty: u8, operands: &[V]) -> V {
        let v = self.new_phi(block, ty);
        let at = self.at(v).a;
        (self.extra.slice_mut(at, at + operands.len() as u32)).copy_from_slice(operands);
        v
    }
    pub(super) fn phi_among(&mut self, block: B, operands: &[V]) -> V {
        let v = self.phi_of(block, self.ty(operands[0]), operands);
        let known = operands.iter().map(|&it| self.known[it]);
        self.known[v] = known.reduce(Known::or).expect("has some");
        v
    }
    pub(super) fn index_of_pred(&self, block: B, pred: B) -> u32 {
        let (preds, likely) = (&self.block(block).preds, self.block(pred).place_among_preds);
        if preds.get(likely as usize) == Some(&pred) {
            return likely;
        }
        let at = preds.iter().position(|&it| it == pred);
        at.expect("leads there") as u32
    }
    fn push_pred(&mut self, block: B, pred: B) {
        self.block_mut(pred).place_among_preds = self.block(block).preds.len() as u32;
        self.block_mut(block).preds.push(pred);
    }
    #[inline(always)]
    pub(super) fn incoming(&self, phi: V, index: u32) -> V {
        self.extra[self.at(phi).a + index]
    }
    pub(super) fn set_incoming(&mut self, phi: V, index: u32, v: V) {
        let at = self.at(phi).a + index;
        self.extra[at] = v;
    }
    /// The block has no phis.
    pub(super) fn link(&mut self, from: B, to: B) {
        self.block_mut(from).succs.push(to);
        self.push_pred(to, from);
    }
    pub(super) fn jump(&mut self, from: B, to: B) {
        self.append(from, Inst::new(JMP, VOID, 0, 0, 0, 0));
        self.link(from, to);
    }
    pub(super) fn branch(&mut self, from: B, condition: V, hint: u8, to: [B; 2]) {
        self.append(from, Inst::new(BR, VOID, hint, condition, 0, 0));
        to.into_iter().for_each(|it| self.link(from, it));
    }
    /// The phis get from it what they get from the predecessor with the number `like`. Leaves its successors alone.
    pub(super) fn add_pred(&mut self, block: B, pred: B, like: u32) {
        let count = self.block(block).preds.len() as u32;
        for i in 0..self.block(block).phis.len() {
            let phi = self.block(block).phis[i];
            let d = *self.at(phi);
            let value = self.extra[d.a + like];
            if d.b == count {
                let at = self.extra.n();
                self.extra.extend_from_within(d.a, d.a + count);
                self.extra.resize(at + count * 2 + 1, 0);
                (self.insts[phi].a, self.insts[phi].b) = (at, count * 2 + 1);
            }
            self.set_incoming(phi, count, value);
        }
        self.push_pred(block, pred);
    }
    /// Leaves the successors of the predecessor alone.
    pub(super) fn remove_pred(&mut self, of: B, pred: B) {
        let index = self.index_of_pred(of, pred);
        let last = self.block(of).preds.len() as u32 - 1;
        for i in 0..self.block(of).phis.len() {
            let at = self.at(self.block(of).phis[i]).a;
            self.extra[at + index] = self.extra[at + last];
        }
        let moved = self.block(of).preds[last as usize];
        self.block_mut(moved).place_among_preds = index;
        self.block_mut(of).preds.swap_remove(index as usize);
    }
    pub(super) fn replace_pred(&mut self, of: B, old: B, new: B) {
        let index = self.index_of_pred(of, old);
        self.block_mut(of).preds[index as usize] = new;
        self.block_mut(new).place_among_preds = index;
    }
    pub(super) fn replace_succ(&mut self, block: B, old: B, new: B) {
        let mut all = self.block_mut(block).succs.iter_mut();
        *all.find(|it| **it == old).expect("leads there") = new;
    }
    /// An empty block on the edge.
    pub(super) fn split_edge(&mut self, from: B, to: B) -> B {
        let between = self.new_block();
        self.append(between, Inst::new(JMP, VOID, 0, 0, 0, 0));
        self.replace_succ(from, to, between);
        self.replace_pred(to, from, between);
        let is_cold = self.block(from).is_cold || self.block(to).is_cold;
        let (has_avx2, scope) = (self.block(from).has_avx2, self.block(to).scope);
        let it = self.block_mut(between);
        (it.preds, it.succs, it.scope) = (vec![from], vec![to], scope);
        (it.is_cold, it.has_avx2) = (is_cold, has_avx2);
        between
    }
    /// The instructions from `at` on go to a new block, to which nothing leads yet.
    pub(super) fn split_block(&mut self, block: B, at: usize) -> B {
        let rest = self.new_block();
        let it = self.block_mut(block);
        let (insts, succs) = (it.insts.split_off(at), core::mem::take(&mut it.succs));
        it.insts.shrink_to(at + 16);
        let (is_cold, has_avx2, context) = (it.is_cold, it.has_avx2, it.context);
        insts.iter().for_each(|&v| self.block_of[v] = rest);
        (succs.iter()).for_each(|&to| self.replace_pred(to, block, rest));
        let it = self.block_mut(rest);
        (it.insts, it.succs, it.context) = (insts, succs, context);
        (it.is_cold, it.has_avx2) = (is_cold, has_avx2);
        rest
    }
    /// All other edges go away.
    pub(super) fn only_go_to(&mut self, block: B, index: usize) {
        let succs = core::mem::take(&mut self.block_mut(block).succs);
        for (i, &to) in succs.iter().enumerate() {
            if i != index {
                self.remove_pred(to, block);
            }
        }
        self.block_mut(block).succs.push(succs[index]);
        let last = self.last(block);
        self.insts[last] = Inst::new(JMP, VOID, 0, 0, 0, 0);
    }
    /// From the instruction at `at` on nothing runs.
    pub(super) fn stop_at(&mut self, block: B, at: usize) {
        for to in core::mem::take(&mut self.block_mut(block).succs) {
            self.remove_pred(to, block);
        }
        self.block_mut(block).insts.truncate(at);
        self.append(block, Inst::new(STOP, VOID, NEVER_RUNS, 0, 0, 0));
    }
    pub(super) fn detach(&mut self, block: B) {
        for to in core::mem::take(&mut self.block_mut(block).succs) {
            self.remove_pred(to, block);
        }
        let it = self.block_mut(block);
        it.insts.clear();
        it.phis.clear();
    }
    /// The processor has the registers for it wherever the block runs.
    pub(super) fn fits_in(&self, ty: u8, block: B) -> bool {
        needed_for_type(ty) & !self.features_in(block) == 0
    }
    /// It takes nothing from vectors that only the processor of the first block can make.
    pub(super) fn can_be_computed_in(&self, v: V, [from, to]: [B; 2]) -> bool {
        if !self.has_proofs && (!self.block(from).has_avx2 || self.block(to).has_avx2) {
            return true;
        }
        let (mut work, mut steps) = (vec![v], 32);
        while let Some(v) = work.pop() {
            if steps == 0 || self.ty(v) >= V128 || (self.at(v).op == INSN && self.at(v).floats()) {
                return false;
            } else if self.at(v).floats() {
                work.extend(self.operands(v).map(|it| self.find(it)));
                steps -= 1;
            }
        }
        true
    }
    /// Does nothing but jump.
    pub(super) fn is_empty(&self, block: B) -> bool {
        let it = self.block(block);
        it.insts.len() == 1 && it.phis.is_empty() && self.at(it.insts[0]).op == JMP
    }
}
