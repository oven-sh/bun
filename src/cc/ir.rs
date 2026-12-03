use crate::abi::{ABI_FLOATS, ABI_X87};
use crate::util::*;

macro_rules! consts { ($e:ident: $($n:ident),* $(,)?) => {
    #[allow(non_camel_case_types, clippy::upper_case_acronyms)] #[repr(u8)] enum $e { $($n),* }
    $(pub(crate) const $n: u8 = $e::$n as u8;)*
    impl $e { const NAMES: &str = concat!($(stringify!($n), ","),*); }
} }
// How a value lies in memory. From I32 on these are also the types of values. F80 is `long double`, which has 128 bits on ARM64.
consts! { Mt: I8, U8, I16, U16, I32, I64, F32, F64, F80, AGG, VOID }
pub(crate) static MT_SIZE: [u8; 11] = [1, 1, 2, 2, 4, 8, 4, 8, 16, 0, 0];
#[inline(always)]
pub(crate) fn vt_of(mt: u8) -> u8 {
    mt.max(I32)
}
consts! { Op:
    NOP, CONST, FCONST, VAR, LADDR, GADDR, LABELADDR, LOAD, STORE, SETVAR, POSTSET, RMW,
    ADD, SUB, MUL, DIV, UDIV, MOD, UMOD, AND, OR, XOR, SHL, SHR, SAR, ROL, ROR, MULHI, UMULHI,
    NEG, NOT, FABS, SQRT, CLZ, CTZ, POPCNT, BSWAP, CMP, EXT, SEXT, ZEXT, TRUNC, I2F, U2F, F2I, F2U, F2F, BITCAST,
    SELECT, COMMA, CALL, COPY, ZERO, ALLOCA, SPSAVE, SPRESTORE, FRAMEADDR, ATOMIC, CMPXCHG, FENCE, TRAP, PREFETCH, ASM, OPAQUE,
}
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
/// In `x` of `ASM`. `a` is the statement. In `extra` at `b`: the number of labels, `c` operands and the labels.
pub(crate) const HAS_CODE: u8 = 1;
pub(crate) const INHERITED: u8 = 7;

#[derive(Copy, Clone)]
#[repr(C)]
pub struct Node {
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
pub struct Stmt {
    pub(crate) op: u8,
    pub(crate) x: u8, // branch: 1 likely taken, 2 unlikely; label: 1 heads a loop, 2 stays, or as below
    pub(crate) pad: u16,
    pub(crate) a: u32,
    pub(crate) b: u32,
    pub(crate) c: u32,
}
/// Of a label. What follows is called like a function, and uses the frame of the one in which it lies. In `extra` at `c`: a `Handler`.
pub(crate) const BEGINS_HANDLER: u8 = 3;
/// Of a label. No call returns to it.
pub(crate) const BOUNDS_TRY: u8 = 4;
/// Of `FRAMEADDR`: what identifies the frame to Windows.
pub(crate) const ESTABLISHER_FRAME: u8 = 1;
/// Of `FRAMEADDR`: what Windows tells a handler.
pub(crate) const FRAME_FOR_HANDLER: u8 = 2;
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
pub struct Var {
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
#[derive(Copy, Clone)]
#[repr(C)]
pub struct Scope {
    pub(crate) parent: u32,
    pub(crate) calls: u32,
    pub(crate) own: u64,
    pub(crate) down: u64,
    pub(crate) bytes: [u32; 2],
}
impl Scope {
    pub(crate) fn new(parent: u32, calls: bool) -> Scope {
        Scope {
            parent,
            calls: calls as u32,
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
// Of a call, in `x`.
pub(crate) const CALL_VARARG: u8 = 1;
pub(crate) const CALL_TWICE: u8 = 2;
pub(crate) const CALL_NORETURN: u8 = 4;
pub(crate) const CALL_MULTI: u8 = 8;
pub(crate) const CALL_DIRECT: u8 = 16;
pub(crate) const CALL_PAIR: u8 = 32; // the halves of the result go to variables of their own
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
pub(crate) const FN_VLA: u32 = 512;
pub(crate) const FN_TOO_DEEP: u32 = 1024; // for the stack of what walks its trees
pub(crate) const FN_TRY: u32 = 2048; // a handler may run in the middle of any statement
pub(crate) const FN_ENTRY_POINT: u32 = 4096;
pub(crate) const FN_ASM: u32 = 1 << 13; // scopes and variables may come with registers
pub(crate) const FN_NAKED: u32 = 1 << 14;
pub(crate) const FN_NEEDS_CONSTANTS: u32 = 1 << 15; // for arguments

#[derive(Copy, Clone, Default)]
#[repr(C)]
pub struct FnIr {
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
    pub(crate) func: u32,
}

/// As `JSC::AOT::C::hashOfDeclarations()` computes it.
pub fn hash_of_declarations(size_of_input: usize) -> u32 {
    let lists = [
        (Mt::NAMES, 0),
        (Op::NAMES, 0),
        (Cc::NAMES, "C_".len()),
        (St::NAMES, "S_".len()),
    ];
    let names = lists.into_iter().flat_map(|(list, prefix)| {
        list.as_bytes()
            .split_inclusive(|c| !c.is_ascii_alphanumeric() && *c != b'_')
            .flat_map(move |name| &name[prefix..])
    });
    let sizes = [
        size_of::<Node>(),
        size_of::<Stmt>(),
        size_of::<Var>(),
        size_of::<Scope>(),
        size_of::<FnIr>(),
        size_of_input,
    ];
    let bits = [
        F_VOL,
        F_POST,
        C_NEG,
        CALL_VARARG,
        CALL_TWICE,
        CALL_NORETURN,
        CALL_MULTI,
        CALL_DIRECT,
        CALL_PAIR,
        V_ADDR,
        V_VOLATILE,
        V_SAME,
    ];
    let words = [
        ORDERED,
        ABI_FLOATS as u32,
        ABI_X87 as u32,
        A_FPR,
        A_STACK,
        A_COPY,
        A_BYTE,
        FN_VARARG,
        FN_ALLOCA,
        FN_FRAME,
    ];
    names
        .map(|&c| (c | 0x20) as u32)
        .chain(sizes.map(|size| size as u32))
        .chain(bits.map(u32::from))
        .chain(words)
        .fold(2166136261, |hash, value| {
            (hash ^ value).wrapping_mul(16777619)
        })
}

#[inline(always)]
pub(crate) fn resolve(alias: &UVec<u32>, mut l: u32) -> u32 {
    while alias[l] != 0 {
        l = alias[l];
    }
    l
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
pub(crate) fn labels_of_asm<'a>(extra: &'a UVec<u32>, d: &Node) -> &'a [u32] {
    let first = d.b + 1 + d.c;
    extra.slice(first, first + extra[d.b])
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
    /// Each `&&` of a chain adds a link.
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
