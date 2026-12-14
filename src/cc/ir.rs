use crate::util::*;

macro_rules! consts { ($e:ident: $($n:ident),* $(,)?) => {
    #[allow(non_camel_case_types, clippy::upper_case_acronyms)] #[repr(u8)] enum $e { $($n),* }
    $(pub(crate) const $n: u8 = $e::$n as u8;)*
} }
/// They go on from a number.
macro_rules! numbered { ($names:ident from $first:expr; $v:vis $n:ident $(, $more:ident)* $(,)?) => {
    #[allow(non_camel_case_types, clippy::upper_case_acronyms)] #[repr(u8)] enum Numbered { $n = $first, $($more),* }
    $v const $n: u8 = Numbered::$n as u8;
    $($v const $more: u8 = Numbered::$more as u8;)*
    #[cfg(debug_assertions)]
    pub(crate) const $names: &[&str] = &[stringify!($n), $(stringify!($more)),*];
} }
pub(crate) use numbered;
// How a value lies in memory. From I32 on these are also the types of values. F80 is `long double`, which has 128 bits on ARM64.
consts! { Mt: I8, U8, I16, U16, I32, I64, F32, F64, F80, V128, V256, V512, AGG, VOID }
pub(crate) static MT_SIZE: [u8; 14] = [1, 1, 2, 2, 4, 8, 4, 8, 16, 16, 32, 64, 0, 0];
#[inline(always)]
pub(crate) fn vt_of(mt: u8) -> u8 {
    mt.max(I32)
}
numbered! { NAMES_OF_OPS from 0; pub(crate)
    NOP, CONST, FCONST, VAR, LADDR, GADDR, LABELADDR, LOAD, STORE, SETVAR, POSTSET, RMW,
    ADD, SUB, MUL, DIV, UDIV, MOD, UMOD, AND, OR, XOR, SHL, SHR, SAR, ROL, ROR, MULHI, UMULHI,
    NEG, NOT, FABS, SQRT, CLZ, CTZ, POPCNT, BSWAP, IS_KNOWN, CMP, EXT, SEXT, ZEXT, TRUNC, I2F, U2F, F2I, F2U, F2F, BITCAST,
    SELECT, COMMA, CALL, COPY, ZERO, ALLOCA, SPSAVE, SPRESTORE, FRAMEADDR, ATOMIC, CMPXCHG, FENCE, TRAP, PREFETCH, ASM, INSN, OPAQUE,
}
// `IS_KNOWN`: whether the operand has come to a constant. Only those see it who inline or optimize.
consts! { Cc: C_EQ, C_NE, C_LT, C_GE, C_LE, C_GT, C_B, C_AE, C_BE, C_A, C_UNORD, C_ORD }
/// On a comparison of floating point numbers: the opposite, which holds for NaN.
pub(crate) const C_NEG: u8 = 16;
consts! { St: S_NOP, S_EVAL, S_LABEL, S_JMP, S_BRT, S_BRF, S_RET, S_RET2, S_SWITCH, S_IJMP, S_SCOPE }

pub(crate) const F_CALL: u8 = 1;
pub(crate) const F_SIDE: u8 = 2;
pub(crate) const F_TRAP: u8 = 4;
pub(crate) const F_VOL: u8 = 8;
pub(crate) const F_POST: u8 = 8;
/// In `c` of a volatile load or store: it acquires or releases.
pub(crate) const ORDERED: u32 = 1;
/// In `c` of the load of a vector: the address is a multiple of its size.
pub(crate) const ALIGNED: u32 = 2;
/// In `c` of `EXT`: it extends what a function returns, which is called like the one that is being read.
pub(crate) const OF_RESULT: u32 = 1;
pub(crate) const OF_RESULT_THAT_IS_BOOL: u32 = 2;
/// In `c` of a comparison of floating point numbers: NaN raises an exception.
pub(crate) const SIGNALS: u32 = 1;
/// In `x` of `ASM`. `a` is the statement. In `extra` at `b`: the number of labels, `c` operands and the labels.
pub(crate) const HAS_CODE: u8 = 1;
pub(crate) const INHERITED: u8 = 7;
/// In `x` of `F2I` with a result of 64 bits: C wants it to fit into 32 without a sign.
pub(crate) const FOR_32_BITS: u8 = 8;
// In `x` of arithmetic, and in the second byte of `c` of `RMW`.
/// The result, taken for signed, is exact.
pub(crate) const EXACT: u8 = 1;
/// `a` is a pointer, whose object the result does not leave.
pub(crate) const POINTS: u8 = 2;

// `INSN` has its pattern in `a`. In `extra` at `b`: `c` operands, and the variables for all results but the first.
/// Where the text starts and ends, the effects, the number of results (and in the upper half that of operands) the registers that are lost and the features that it takes with narrow vectors and with wide ones. What follows says how each result and each operand is passed.
pub(crate) const WORDS_OF_PATTERN: u32 = 10;
pub(crate) const P_READS: u32 = 1;
pub(crate) const P_WRITES: u32 = 2;
pub(crate) const P_STAYS: u32 = 4;
pub(crate) const P_COMMUTES: u32 = 8;
/// The program has written it.
pub(crate) const P_IS_STATEMENT: u32 = 16;
/// There is no code.
pub(crate) const P_KEEPS_BITS: u32 = 32;
/// It needs a general register of its own.
pub(crate) const P_TAKES_INTEGER: u32 = 64;
/// If the second operand is zero, the result is the first.
pub(crate) const P_IGNORES_ZERO: u32 = 128;
/// In place of the number of a register.
pub(crate) const H_ANY: u32 = 255;
pub(crate) const H_NUMBER: u32 = 1 << 8;
pub(crate) const H_OR_REGISTER: u32 = 1 << 9;
pub(crate) const H_MEMORY: u32 = 1 << 10;
pub(crate) const H_OR_MEMORY: u32 = 1 << 11;
/// A result from all operands, an operand from all results.
pub(crate) const H_APART: u32 = 1 << 12;
/// In the register of the result that has the same number.
pub(crate) const H_CONTINUES: u32 = 1 << 13;
pub(crate) const H_UNLESS_VEX: u32 = 1 << 14;
consts! { Bk: B_REGISTER, B_NUMBER, B_MEMORY, B_NEAR }
/// Of what the baseline takes.
pub(crate) const MOST_OPERANDS_OF_INSN: usize = 7;

#[derive(Copy, Clone)]
#[repr(C)]
pub(crate) struct Node {
    pub(crate) op: u8,
    pub(crate) ty: u8,
    pub(crate) fl: u8, // the upper half: how many registers it takes
    pub(crate) x: u8,
    pub(crate) a: u32,
    pub(crate) b: u32,
    pub(crate) c: u32,
}
impl Node {
    #[inline(always)]
    pub(crate) fn imm(&self) -> i64 {
        (self.b as u64 | (self.c as u64) << 32) as i64
    }
    #[inline(always)]
    pub(crate) fn need(&self) -> u8 {
        self.fl >> 4
    }
}
#[derive(Copy, Clone)]
#[repr(C)]
pub(crate) struct Stmt {
    pub(crate) op: u8,
    pub(crate) x: u8, // branch: 1 likely taken, 2 unlikely; label: 1 heads a loop, 2 stays, or as below
    pub(crate) pad: u16,
    pub(crate) a: u32,
    pub(crate) b: u32,
    pub(crate) c: u32,
}
/// Of an `S_NOP`, until the function has been read. The variable `a` has been declared without a value.
pub(crate) const DECLARES: u8 = 250;
/// The statement ahead sets it to zero.
pub(crate) const DECLARES_NARROW: u8 = 251;
/// The last statement of the scope ahead gives it what a register holds.
pub(crate) const DECLARES_IN_REGISTER: u8 = 252;
/// Of a variable that keeps what it holds when its block is left.
pub(crate) const MOST_BYTES_KEPT: u32 = 64;
pub(crate) const MOST_BYTES_KEPT_BY_FUNCTION: u32 = 256;
/// Of an evaluation. It puts an element of an initializer in its place.
pub(crate) const INITIALIZES: u8 = 1;
/// Of a label. What follows is called like a function, and uses the frame of the one in which it lies. In `extra` at `c`: a `Handler`.
pub(crate) const BEGINS_HANDLER: u8 = 3;
/// Of a label. No call returns to it.
pub(crate) const BOUNDS_TRY: u8 = 4;
/// Of `FRAMEADDR`: what identifies the frame to Windows.
pub(crate) const ESTABLISHER_FRAME: u8 = 1;
/// The room for the arguments of calls does not count for the stack pointer.
pub(crate) const ABOVE_ARGUMENTS: u8 = 1;
/// Of `FRAMEADDR`: what Windows tells a handler.
pub(crate) const FRAME_FOR_HANDLER: u8 = 2;
// A return may have in `c` the call of which it hands on the result as it comes.
/// Of a return. In `b`: the variable that has the stack pointer.
pub(crate) const ENDS_HANDLER: u8 = 1;
/// The filter of `__except`, or the block of `__finally`.
pub(crate) struct Handler {
    pub(crate) argument: u32,
    pub(crate) stack_pointer: u32,
    /// The labels around what is guarded, unless nothing is, and that of the block of `__except`.
    pub(crate) labels: [u32; 3],
}
impl Handler {
    pub(crate) fn at(extra: &UVec<u32>, at: u32) -> Handler {
        Handler {
            argument: extra[at],
            stack_pointer: extra[at + 1],
            labels: [extra[at + 2], extra[at + 3], extra[at + 4]],
        }
    }
}
pub(crate) const V_ADDR: u8 = 1;
pub(crate) const V_FIXED: u8 = 2;
pub(crate) const V_VOLATILE: u8 = 4;
pub(crate) const V_PARAM: u8 = 8;
pub(crate) const V_ZEXT: u8 = 16;
pub(crate) const V_ESCAPES: u8 = 32;
pub(crate) const V_SAME: u8 = 64;
pub(crate) const V_SHORT: u8 = 128; // does not live across a call
pub(crate) const NOREG: u8 = 255;
#[derive(Copy, Clone)]
#[repr(C)]
pub(crate) struct Var {
    pub(crate) mt: u8,
    pub(crate) fl: u8,
    pub(crate) reg: u8,
    pub(crate) hint: u8,
    pub(crate) size: u32,
    pub(crate) align: u32,
    pub(crate) scope: u32,
    pub(crate) weight: u32,
    pub(crate) off: i32,
    pub(crate) same: u32,  // the variable of which this one is a copy
    pub(crate) addrs: u32, // how often the address has been taken
}
#[derive(Copy, Clone, PartialEq)]
#[repr(u16)]
pub(crate) enum Begins {
    Block,
    InlinedFunction,
    /// The program demands that it takes the place of its caller.
    Successor,
}
impl Var {
    /// False if it is too large to get a place of its own.
    pub(crate) fn takes_from(&self, room: &mut u32) -> bool {
        let bytes = self.size.max(8);
        let fits = bytes <= MOST_BYTES_KEPT.min(*room) && self.align <= 16;
        *room -= fits as u32 * bytes;
        fits
    }
}
// For how long the variables of a scope keep their places, if not just to its end.
/// A jump within the block may lead ahead of it.
pub(crate) const AS_PARENT: u8 = 1;
/// A jump leads in from outside. Programs count on finding what they have left.
pub(crate) const AS_FUNCTION: u8 = 2;
#[derive(Copy, Clone)]
#[repr(C)]
pub(crate) struct Scope {
    pub(crate) parent: u32,
    pub(crate) calls: u8,
    pub(crate) begins: Begins,
    pub(crate) lasts: u8,
    pub(crate) own: u64,
    pub(crate) down: u64,
    pub(crate) bytes: [u32; 2],
}
impl Scope {
    pub(crate) fn new(parent: u32, calls: bool) -> Scope {
        Scope {
            parent,
            calls: calls as u8,
            begins: Begins::Block,
            lasts: 0,
            own: 0,
            down: 0,
            bytes: [0; 2],
        }
    }
}
// Places of arguments: kind << 28 | number. A copy is followed by a word with its size.
pub(crate) const A_GPR: u32 = 0 << 28;
pub(crate) const A_FPR: u32 = 1 << 28;
pub(crate) const A_STACK: u32 = 2 << 28;
pub(crate) const A_COPY: u32 = 3 << 28;
/// Times the size of what takes one or two bytes on the stack.
pub(crate) const A_BYTE: u32 = 1 << 26;
pub(crate) const A_OFFSET: u32 = A_BYTE - 1;
/// The baseline has the C library deal with more bytes.
pub(crate) const MOST_COPIED_IN_PLACE: u32 = 64;
pub(crate) const MOST_FILLED_IN_PLACE: u32 = 128;
// Of a call, in `x`.
pub(crate) const CALL_VARARG: u8 = 1;
pub(crate) const CALL_TWICE: u8 = 2;
pub(crate) const CALL_NORETURN: u8 = 4;
pub(crate) const CALL_MULTI: u8 = 8;
pub(crate) const CALL_DIRECT: u8 = 16;
/// Also of `GADDR`, for the optimizing code generator: the symbol is out of reach, or its code may change.
pub(crate) const THROUGH_WORD: u8 = 64;
/// Of the address of a function, in whose place a call may take another one.
pub(crate) const HAS_INLINE_DEFINITION: u8 = 1;
pub(crate) const CALL_PAIR: u8 = 32; // the halves of the result go to variables of their own
pub(crate) const CALL_TAIL: u8 = 128; // the callee has to return to the caller of the function
// Of a function.
pub(crate) const FN_VARARG: u32 = 1;
pub(crate) const FN_TWICE: u32 = 2;
pub(crate) const FN_ALLOCA: u32 = 4;
pub(crate) const FN_LABELADDR: u32 = 8;
pub(crate) const FN_FRAME: u32 = 16;
pub(crate) const FN_LOOPS: u32 = 32;
pub(crate) const FN_SAVE_ALL: u32 = 64;
pub(crate) const FN_INLINED: u32 = 128;
pub(crate) const FN_NO_TIER: u32 = 256;
pub(crate) const FN_VLA: u32 = 512; // remembers where the stack has ended
pub(crate) const FN_TOO_DEEP: u32 = 1024; // for the stack of what walks its trees
pub(crate) const FN_TRY: u32 = 2048; // a handler may run in the middle of any statement
pub(crate) const FN_ENTRY_POINT: u32 = 4096;
pub(crate) const FN_ASM: u32 = 1 << 13; // scopes and variables may come with registers
pub(crate) const FN_NAKED: u32 = 1 << 14;
pub(crate) const FN_NEEDS_CONSTANTS: u32 = 1 << 15; // for arguments
pub(crate) const FN_VEX: u32 = 1 << 16; // the processor has AVX
pub(crate) const FN_256: u32 = 1 << 17; // holds vectors of so many bits
pub(crate) const FN_512: u32 = 1 << 18;
pub(crate) const FN_PUTS_OFF: u32 = 1 << 20; // calls what has to be inlined
pub(crate) const FN_MAY_NOT_END: u32 = 1 << 21; // has a loop of which C does not say that it does
pub(crate) const FN_CALLS: u32 = 1 << 22;
pub(crate) const FN_ASKS: u32 = 1 << 23; // calls a function without arguments for a word
pub(crate) const FN_COMPARES_WORDS: u32 = 1 << 24; // for being equal
pub(crate) const FN_ONE_CODE: u32 = 1 << 25; // for the addresses of its labels get around
pub(crate) const FN_ADDS_TO_SET: u32 = 1 << 26; // by its assembly
pub(crate) const FN_FLOATS: u32 = 1 << 27; // may compute with floating point numbers
pub(crate) const FN_MUST_LEAVE: u32 = 1 << 28; // by way of a call, as the program demands
pub(crate) const FN_KEEPS_FRAME: u32 = 1 << 29; // until its callees have returned
pub(crate) const FN_ASKS_WHAT_IS_KNOWN: u32 = 1 << 30;
pub(crate) const FN_HIDES_VALUES: u32 = 1 << 31; // in registers, from one statement of assembly to the next
pub(crate) const FN_STRICT: u32 = 1 << 19; // looks at the state of the unit for floating point numbers

#[derive(Copy, Clone, Default)]
#[repr(C)]
pub(crate) struct FnIr {
    pub(crate) stmt1: u32,
    pub(crate) var1: u32,
    pub(crate) scope0: u32,
    pub(crate) scope1: u32,
    pub(crate) label1: u32,
    pub(crate) node1: u32,
    pub(crate) params: u32, // in `extra`: variable, place, offset in the variable, type
    pub(crate) nparams: u32,
    pub(crate) flags: u32,
    pub(crate) gprs: u32,
    pub(crate) save_area: u32,
    pub(crate) out: u32, // bytes of arguments on the stack that its calls need
    pub(crate) incoming: u32, // bytes of its own, which others may replace
    pub(crate) func: u32,
    pub(crate) has_512_bits: bool, // the processor has such registers
}

consts! { Rk: R_NEAR32, R_BRANCH26, R_PAGE21, R_OFFSET_IN_PAGE }
consts! { Rt: T_SYMBOL, T_CODE, T_WORD_WITH_ADDRESS, T_WORD_WITH_CODE, T_LITERAL }

#[inline(always)]
pub(crate) fn resolve(alias: &UVec<u32>, mut l: u32) -> u32 {
    while alias[l] != 0 {
        l = alias[l];
    }
    l
}
// In `back`.
pub(crate) const HAS_ADDRESS: u8 = 2;
/// With the one ahead of it, for nothing is written between them.
pub(crate) const SHARES_ADDRESS: u8 = 4;
pub(crate) fn has_address_of_its_own(back: u8) -> bool {
    back & (HAS_ADDRESS | SHARES_ADDRESS) == HAS_ADDRESS
}
/// Whether nothing but labels lies between here and the label.
#[inline(always)]
pub(crate) fn falls_into(stmts: &[Stmt], mut i: usize, l: u32) -> bool {
    loop {
        let s = &stmts[i];
        if s.op == S_LABEL {
            if s.a == l {
                return true;
            }
        } else if s.op != S_SCOPE && s.op != S_NOP {
            return false;
        }
        i += 1;
    }
}
#[cold]
pub(crate) fn labels_of_asm<'a>(extra: &'a UVec<u32>, d: &Node) -> &'a [u32] {
    let first = d.b + 1 + d.c;
    extra.slice(first, first + extra[d.b])
}
/// What takes the most registers comes first.
pub(crate) fn operands_in_order(
    nodes: &[Node],
    extra: &UVec<u32>,
    d: &Node,
) -> impl Iterator<Item = usize> + use<> {
    let mut order = [0; MOST_OPERANDS_OF_INSN];
    for (i, &n) in extra.slice(d.b, d.b + d.c).iter().enumerate() {
        let x = &nodes[n as usize];
        let (key, mut at) = (((x.need() | (x.fl & F_CALL) << 4) as usize) << 8 | i, i);
        while at != 0 && order[at - 1] >> 8 < key >> 8 {
            order[at] = order[at - 1];
            at -= 1;
        }
        order[at] = key;
    }
    order.into_iter().take(d.c as usize).map(|key| key & 255)
}
/// The first value, the last one and the label.
pub(crate) fn case(extra: &UVec<u32>, at: u32, i: u32) -> (i64, i64, u32) {
    let p = at + i * 5;
    let value = |p: u32| (extra[p] as u64 | (extra[p + 1] as u64) << 32) as i64;
    (value(p), value(p + 2), extra[p + 4])
}

#[derive(Default, Clone)]
pub(crate) struct Ir {
    pub(crate) nodes: UVec<Node>,
    pub(crate) stmts: UVec<Stmt>,
    pub(crate) vars: UVec<Var>,
    pub(crate) scopes: UVec<Scope>,
    pub(crate) extra: UVec<u32>,
    pub(crate) alias: UVec<u32>, // by label: the label that it stands for
    pub(crate) back: UVec<u8>,   // by label: it may be jumped to from behind
}
impl Ir {
    pub(crate) fn with_room() -> Ir {
        let mut ir = Ir {
            nodes: UVec::new(4096),
            stmts: UVec::new(1024),
            vars: UVec::new(256),
            scopes: UVec::new(256),
            extra: UVec::new(1024),
            alias: UVec::new(1024),
            back: UVec::new(1024),
        };
        ir.reset();
        ir
    }
    pub(crate) fn symbols_named(&self) -> impl Iterator<Item = u32> {
        let nodes = self.nodes.all().iter();
        let named = nodes.filter(|d| d.op == GADDR || (d.op == CALL && d.x & CALL_DIRECT != 0));
        named.map(|d| d.a)
    }
    /// Not by what has been dropped.
    pub(crate) fn symbols_used(&self) -> Vec<u32> {
        let (mut left, mut used) = (Vec::new(), Vec::new());
        let mut is_seen = vec![false; self.nodes.n() as usize];
        for s in self.stmts.all() {
            match s.op {
                S_NOP | S_LABEL | S_JMP | S_SCOPE => {}
                S_RET2 => left.extend([s.a, s.b]),
                _ => left.push(s.a),
            }
        }
        while let Some(n) = left.pop() {
            let d = self.nodes[n];
            if !core::mem::replace(&mut is_seen[n as usize], true) {
                if d.op == GADDR || (d.op == CALL && d.x & CALL_DIRECT != 0) {
                    used.push(d.a);
                }
                crate::inline::each_child!(d, self.extra, |c| left.push(c));
            }
        }
        used
    }
    /// By statement: the bits that may be set when it has been evaluated. None if that takes too long.
    pub(crate) fn set_behind(
        &self,
        at_first: u64,
        jumps_anywhere: bool,
        evaluate: &mut dyn FnMut(&Stmt, u64) -> u64,
    ) -> Option<Vec<u64>> {
        const MOST_ROUNDS: u32 = 8;
        let (mut behind, mut at_label) = (vec![0; self.stmts.len()], vec![0; self.alias.len()]);
        // And at those with an address.
        let (mut at_all_labels, mut is_passed) = ([0; 2], vec![false; self.alias.len()]);
        for _ in 0..MOST_ROUNDS {
            let (mut now, mut has_changed) = (at_first, false);
            for (s, behind) in self.stmts.all().iter().zip(&mut behind) {
                if s.op == S_LABEL {
                    let has_address = self.back[s.a] & HAS_ADDRESS != 0;
                    now |= at_label[s.a as usize] | at_all_labels[0];
                    now |= has_address as u64 * at_all_labels[1];
                    let ignored = !evaluate(s, u64::MAX);
                    (at_label[s.a as usize], is_passed[s.a as usize]) = (now | ignored, true);
                }
                now = evaluate(s, now);
                *behind = now;
                if now == 0 || matches!(s.op, S_NOP | S_SCOPE) {
                    continue;
                }
                let mut pass_on = |to: &mut u64, leads_back: bool| {
                    has_changed |= leads_back && now & !*to != 0;
                    *to |= now;
                };
                let mut jump = |l: u32| {
                    let l = resolve(&self.alias, l) as usize;
                    pass_on(&mut at_label[l], is_passed[l]);
                };
                match s.op {
                    S_JMP | S_BRT | S_BRF => jump(s.b),
                    S_SWITCH => {
                        let cases = (0..self.extra[s.b]).map(|i| self.extra[s.b + 5 + i * 5]);
                        cases.chain([s.c]).for_each(jump);
                    }
                    S_IJMP => pass_on(&mut at_all_labels[1], true),
                    _ => {}
                }
                if jumps_anywhere {
                    pass_on(&mut at_all_labels[0], true);
                }
                let ends = |d: Node| d.op == TRAP || (d.op == CALL && d.x & CALL_NORETURN != 0);
                if matches!(s.op, S_JMP | S_RET..=S_IJMP)
                    || (s.op == S_EVAL && ends(self.nodes[self.last_of(s.a, true)]))
                {
                    now = 0;
                }
            }
            if !has_changed {
                return Some(behind);
            }
            is_passed.fill(false);
        }
        None
    }
    pub(crate) fn assembly_in_order(&self) -> Vec<(u32, bool)> {
        self.nodes_in_order(&|d| (d.op, d.x) == (ASM, HAS_CODE))
    }
    pub(crate) fn addresses_in_baseline(&self) -> impl Iterator<Item = u32> {
        let all = self.nodes_in_order(&|d| d.op == GADDR).into_iter();
        all.filter(|it| it.1).map(|it| self.nodes[it.0].a)
    }
    /// And whether the baseline comes by them.
    fn nodes_in_order(&self, is_wanted: &dyn Fn(&Node) -> bool) -> Vec<(u32, bool)> {
        let (mut all, mut left, mut is_live) = (Vec::new(), Vec::new(), true);
        let mut is_meant = vec![false; self.alias.n() as usize];
        let place = |l: u32| resolve(&self.alias, l) as usize;
        for s in self.stmts.all() {
            let mut goes_on = matches!(s.op, S_EVAL | S_BRT | S_BRF);
            match s.op {
                S_NOP | S_SCOPE => continue,
                S_LABEL => {
                    is_live |= is_meant[s.a as usize]
                        || self.back[s.a] != 0
                        || (s.b != 0 && is_meant[place(s.b)]);
                    continue;
                }
                S_JMP | S_BRT | S_BRF => is_meant[place(s.b)] |= is_live,
                S_SWITCH => {
                    let cases = (0..self.extra[s.b]).map(|i| self.extra[s.b + 5 + i * 5]);
                    cases
                        .chain([s.c])
                        .for_each(|l| is_meant[place(l)] |= is_live);
                }
                S_RET2 => left.push(s.b),
                _ => {}
            }
            left.push(s.a);
            while let Some(n) = left.pop() {
                let (d, first) = (self.nodes[n], left.len());
                goes_on &= d.op != TRAP && (d.op != CALL || d.x & CALL_NORETURN == 0);
                all.extend(is_wanted(&d).then_some((n, is_live)));
                if (d.op, d.x) == (ASM, HAS_CODE) {
                    let labels = labels_of_asm(&self.extra, &d).iter();
                    labels.for_each(|&l| is_meant[place(l)] |= is_live);
                }
                crate::inline::each_child!(d, self.extra, |c| left.push(c));
                left[first..].reverse();
            }
            is_live &= goes_on;
        }
        all
    }
    /// All others have their own, for interpreters tell from an address which label it is.
    #[cold]
    pub(crate) fn find_labels_that_share_addresses(&mut self) {
        let mut follows_one = false;
        for s in self.stmts.all() {
            if s.op == S_LABEL && self.back[s.a] & HAS_ADDRESS != 0 {
                self.back[s.a] |= follows_one as u8 * SHARES_ADDRESS;
                follows_one = true;
            }
            follows_one &= matches!(s.op, S_LABEL | S_NOP | S_SCOPE);
        }
    }
    /// Each `&&` of a chain adds a link.
    #[cold]
    pub(crate) fn shorten_chains_of_labels(&mut self) {
        for first in 1..self.alias.n() {
            let mut last = first;
            while self.alias[last] != 0 {
                last = self.alias[last];
            }
            let mut l = first;
            while l != last {
                l = core::mem::replace(&mut self.alias[l], last);
            }
        }
    }
    #[inline(always)]
    pub(crate) fn last_but_for_scopes(&mut self) -> Option<&mut Stmt> {
        let mut stmts = self.stmts.all_mut().iter_mut();
        stmts.rfind(|it| it.op != S_SCOPE)
    }
    pub(crate) fn reset(&mut self) {
        self.nodes.clear();
        self.nodes.push(Node {
            op: NOP,
            ty: VOID,
            fl: 0,
            x: 0,
            a: 0,
            b: 0,
            c: 0,
        });
        self.stmts.clear();
        self.vars.clear();
        self.vars.push(Var {
            mt: AGG,
            fl: 0,
            reg: NOREG,
            hint: NOREG,
            size: 0,
            align: 1,
            scope: 0,
            weight: 0,
            off: 0,
            same: 0,
            addrs: 0,
        });
        self.scopes.clear();
        self.scopes.push(Scope::new(0, false));
        self.extra.clear();
        self.alias.clear();
        self.alias.push(0);
        self.back.clear();
        self.back.push(0);
    }
}
