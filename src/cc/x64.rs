use crate::abi::{ABI_X87, BYTES_OF_HOME_ON_WINDOWS, parts};
use crate::asm::{Bound, HAS_TO_BE_CONSTANT, Manner};
use crate::frame::{Registers, Side, Variables};
use crate::ir::*;
use crate::link::*;
use crate::program::Tuning;
use crate::target::{Arch, Convention};
use crate::tier::{Frame, Save};
use crate::util::*;
use core::mem::take;
use core::ops::Range;

const RAX: u8 = 0;
const RCX: u8 = 1;
const RDX: u8 = 2;
const RSP: u8 = 4;
const RBP: u8 = 5;
const RSI: u8 = 6;
const RDI: u8 = 7;
const R11: u8 = 11;
const XMM0: u8 = 16;
const RIP: u8 = 37;
const ST0: u8 = 40;
const MOST_KEPT_ON_X87: u8 = 4;
const NONE: u8 = 48;
const W: u8 = 8;
/// What the calling convention makes of the registers and the stack.
struct Rules {
    arguments: &'static [u8],
    temps: u64,
    /// From one instruction to the next.
    scratch: u8,
    variables: Registers,
    bytes_below_stack_pointer: i32,
    /// What a call takes on the stack at the least.
    bytes_of_home: u32,
    /// The stack only grows by a page at a time, frames are described, and 16 bytes come back in a vector.
    follows_microsoft: bool,
}
static SYSTEM_V: Rules = Rules {
    arguments: &[RDI, RSI, RDX, RCX, 8, 9],
    temps: 0x7fff_07c7,
    scratch: XMM0 + 15,
    variables: Registers {
        temps: [0x07c7, 0x7fff_0000],
        between_calls: [0x07c0, 0x7f00_0000],
        of_no_argument: [0x0400, 0x7f00_0000],
        saved: [0xf008, 0],
        widest_saved: I64,
        weight_worth_saving: [40; 2],
        of_argument: |place| SYSTEM_V.register_of(place),
    },
    bytes_below_stack_pointer: 128,
    bytes_of_home: 0,
    follows_microsoft: false,
};
static WITHOUT_RED_ZONE: Rules = Rules {
    bytes_below_stack_pointer: 0,
    ..SYSTEM_V
};
static WINDOWS: Rules = Rules {
    arguments: &[RCX, RDX, 8, 9],
    temps: 0x001f_0707,
    scratch: XMM0 + 5,
    variables: Registers {
        temps: [0x0707, 0x001f_0000],
        between_calls: [0x0700, 0x0010_0000],
        of_no_argument: [0x0400, 0x0010_0000],
        saved: [0xf0c8, 0xffc0_0000],
        widest_saved: V128,
        weight_worth_saving: [40; 2],
        of_argument: |place| WINDOWS.register_of(place),
    },
    bytes_below_stack_pointer: 0,
    bytes_of_home: BYTES_OF_HOME_ON_WINDOWS,
    follows_microsoft: true,
};
impl Rules {
    #[inline(always)]
    fn register_of(&self, place: u32) -> u8 {
        if place < A_FPR {
            self.arguments[place as usize]
        } else {
            XMM0 + place as u8
        }
    }
}
/// Writes an `UNWIND_INFO`. The prologue begins with `push rbp; mov rbp, rsp`.
pub(crate) fn describe_frame(link: &mut Link, frame: &Frame<'_>) {
    let Range { start, end } = frame.prologue;
    let [first, end] = [start, end].map(|at| (at - frame.code.start) as u8);
    let saved = frame.bytes_saved();
    let mut info = vec![1, end, 0, RBP | saved as u8];
    for it in frame.saves {
        let (r, at) = (it.register as u8, saved + it.offset_from_frame_pointer);
        let (step, unit) = match r {
            XMM0.. => (SAVE_XMM128, 16),
            _ => (SAVE_NONVOL, 8),
        };
        info.extend([end, step | r << 4, (at / unit) as u8, 0]);
    }
    info.extend([first + 4, SET_FPREG]);
    if saved != 0 {
        info.extend([first + 4, ALLOC_LARGE, saved as u8 / 8, 0]);
    }
    info.extend([first + 1, PUSH_NONVOL | RBP << 4]);
    write_unwind_info(link, frame.code.clone(), info, &frame.handler);
}
// The steps of a prologue.
pub(crate) const PUSH_NONVOL: u8 = 0;
pub(crate) const ALLOC_LARGE: u8 = 1;
pub(crate) const ALLOC_SMALL: u8 = 2;
pub(crate) const SET_FPREG: u8 = 3;
const SAVE_NONVOL: u8 = 4;
pub(crate) const SAVE_XMM128: u8 = 8;
pub(crate) const SAVE_XMM128_FAR: u8 = 9;
/// Counts the steps.
pub(crate) fn write_unwind_info(
    link: &mut Link,
    code: Range<u32>,
    mut info: Vec<u8>,
    handler: &[u8],
) {
    const HAS_HANDLER: u8 = 3 << 3;
    info[0] |= !handler.is_empty() as u8 * HAS_HANDLER;
    info[2] = (info.len() / 2 - 2) as u8;
    info.resize(info.len().next_multiple_of(4), 0);
    let size = info.len() as u32;
    info.extend(handler);
    let info = link.string(&info, 4);
    link.note_handler(info + size, handler);
    link.functions.extend([code.start, code.end, info]);
}
const PAGE: i32 = 4096;
const PLACED: u32 = 1 << 31;
static CC: [u8; 10] = [4, 5, 12, 13, 14, 15, 2, 3, 6, 7];

const K_REG: u8 = 0;
const K_MEM: u8 = 1;
const K_IMM: u8 = 2;
#[repr(C)]
struct Ops(Op, Op);
/// An address and a value.
#[repr(C)]
struct Access {
    m: Op,
    v: Op,
}
#[derive(Copy, Clone)]
#[repr(C, align(8))]
struct Op {
    k: u8,
    base: u8,
    index: u8,
    scale: u8,
    disp: i32,
}
#[inline(always)]
fn reg(r: u8) -> Op {
    Op {
        k: K_REG,
        base: r,
        index: RSP,
        scale: 0,
        disp: 0,
    }
}
#[inline(always)]
fn mem(base: u8, disp: i32) -> Op {
    Op {
        k: K_MEM,
        base,
        index: RSP,
        scale: 0,
        disp,
    }
}
#[inline(always)]
fn imm(v: i32) -> Op {
    Op {
        k: K_IMM,
        base: RSP,
        index: RSP,
        scale: 0,
        disp: v,
    }
}
impl Op {
    #[inline(always)]
    fn uses(self, r: u8) -> bool {
        self.base == r || self.index == r
    }
    fn plus(self, d: i32) -> Op {
        Op {
            disp: self.disp + d,
            ..self
        }
    }
}
fn bound(o: Op, ty: u8) -> Bound {
    Bound {
        kind: match o.k {
            K_REG => B_REGISTER,
            K_IMM => B_NUMBER,
            _ if o.base == RIP => B_NEAR,
            _ => B_MEMORY,
        },
        ty,
        register: o.base,
        index: o.index,
        scale: if o.index == RSP { 0 } else { o.scale + 1 },
        value: if o.base == RIP { 0 } else { o.disp as i64 },
    }
}
#[inline(always)]
fn wide(ty: u8) -> u8 {
    if ty == I64 { W } else { 0 }
}
#[inline(always)]
fn fits32(v: i64) -> bool {
    v as i32 as i64 == v
}
// Opcode, escape << 8, prefix << 16, then: byte register in reg, byte register in r/m, bytes of immediate.
const E0F: u32 = 0x0f << 8;
const P66: u32 = 0x66 << 16;
const PF2: u32 = 0xf2 << 16;
const PF3: u32 = 0xf3 << 16;
const BYTE_REG: u32 = 1 << 24;
const BYTE_RM: u32 = 2 << 24;
const BITS_256: u32 = 4 << 24;
const IMM8: u32 = 1 << 28;
const IMM16: u32 = 2 << 28;
const IMM32: u32 = 4 << 28;
static LOADS: [u32; 11] = [
    E0F | 0xbe | BYTE_RM,
    E0F | 0xb6 | BYTE_RM,
    E0F | 0xbf,
    E0F | 0xb7,
    0x8b,
    0x8b,
    PF3 | E0F | 0x10,
    PF2 | E0F | 0x10,
    0,
    E0F | 0x10,
    BITS_256 | E0F | 0x10,
];
static STORES: [u32; 11] = [
    0x88 | BYTE_REG,
    0x88 | BYTE_REG,
    P66 | 0x89,
    P66 | 0x89,
    0x89,
    0x89,
    PF3 | E0F | 0x11,
    PF2 | E0F | 0x11,
    0,
    E0F | 0x11,
    BITS_256 | E0F | 0x11,
];
#[inline(always)]
fn alu_code(op: u8) -> u8 {
    match op {
        ADD => 0,
        OR => 1,
        AND => 4,
        SUB => 5,
        XOR => 6,
        _ => 7,
    }
}
#[inline(always)]
fn sse(ty: u8) -> u32 {
    E0F | if ty == F32 { PF3 } else { PF2 }
}

/// For an instruction of SSE.
#[cold]
fn prefix_of_vex(opc: u32, rex: u8, r: u8) -> [u8; 3] {
    let reads_destination = matches!(opc as u8, 0x2a | 0x51..=0x5f | 0x76);
    let source = if reads_destination { r & 15 } else { 0 };
    let prefix = match (opc >> 16) as u8 {
        0 => 0,
        0x66 => 1,
        0xf3 => 2,
        _ => 3,
    };
    let length = (opc & BITS_256 != 0) as u8;
    [
        0xc4,
        (!rex & 7) << 5 | 1,
        (rex & W) << 4 | (source ^ 15) << 3 | length << 2 | prefix,
    ]
}

/// What stays from one function to the next.
#[derive(Default)]
pub(crate) struct Generator {
    labels: UVec<u32>,
    order: UVec<u64>,
    tables: UVec<[u32; 5]>,
    addresses: UVec<[u32; 2]>,
    cold: UVec<[u32; 2]>,
    exit: u32,
    masks: u32,
}

struct Gen<'a> {
    pc: usize,
    code: Vec<u8>,
    /// Where `code` lies.
    origin: u32,
    nodes: &'a [Node],
    vars: &'a mut UVec<Var>,
    scopes: &'a mut UVec<Scope>,
    extra: &'a UVec<u32>,
    alias: &'a UVec<u32>,
    link: &'a mut Link,
    tuning: &'a Tuning,
    rules: &'static Rules,
    free: u64,
    pool: u64,
    fp: u8,
    live: bool,
    failed: bool,
    is_naked: bool,
    has_vex: bool,
    /// The type of the widest vectors if they have upper halves, which instructions without VEX have to wait for, or else zero.
    widest: u8,
    /// Not zero if all instructions of SSE are to have VEX.
    avoids_sse: u32,
    flags_pc: usize,
    flags_reg: u8,
    /// While another operand is evaluated.
    kept_on_x87: u8,
    spill: i32,
    spill_max: i32,
    out: i32,
    saved: u32,
    pushed: [u8; 7],
    saved_fprs: u64,
    has_handler: bool,
    /// The compiler would destroy them, so only a call gets there.
    hides_values: bool,
    exit: u32,
    counter: u32,
    func: u32,
    labels: UVec<u32>,
    order: UVec<u64>,
    tables: UVec<[u32; 5]>,
    addresses: UVec<[u32; 2]>,
    cold: UVec<[u32; 2]>,
    /// The displacements, and to where they lead.
    distances: Vec<[u32; 2]>,
    tries: Vec<[u32; 4]>,
    masks: u32,
}

/// In a word of a program that is interrupted at a computed `goto`: its target.
pub(crate) const REGISTER_OF_TARGET: u8 = RAX;
pub(crate) const FIRST_FPR: u8 = XMM0;
/// From the first of these words: vectors of more than 128 bits, 64 bytes apart.
pub(crate) const OFFSET_OF_WIDE_VECTORS: i64 = 19 * 8;

/// `jmp [slot]`, and what the slot leads to at first: `push g; jmp first_call`.
pub(crate) fn write_stub(l: &mut Link, slot: u32, g: u32) -> u32 {
    let at = l.bump(STUBS, 16, l.syms[g].align.max(16) as u64);
    let mut code = [0xff, 0x25, 0, 0, 0, 0, 0x68, 0, 0, 0, 0, 0xe9, 0, 0, 0, 0];
    code[2..6].copy_from_slice(&slot.wrapping_sub(at + 6).to_le_bytes());
    code[7..11].copy_from_slice(&g.to_le_bytes());
    code[12..].copy_from_slice(&l.first_call.wrapping_sub(at + 16).to_le_bytes());
    l.write(at, &code);
    l.write(slot, &(l.base + at as u64 + 6).to_le_bytes());
    at
}
/// In place of an instruction of five bytes or more. There is no way back.
pub(crate) fn divert_to_compiler(l: &mut Link, from: u32, number: u32) -> bool {
    let at = l.bump(CODE, 15, 1);
    // and rsp, -16; push rax; push number; jmp
    let mut code = [
        0x48, 0x83, 0xe4, 0xf0, 0x50, 0x68, 0, 0, 0, 0, 0xe9, 0, 0, 0, 0,
    ];
    code[6..10].copy_from_slice(&number.to_le_bytes());
    code[11..].copy_from_slice(&l.first_call.wrapping_sub(at + 15).to_le_bytes());
    l.write(at, &code);
    let jump = 0xe9 | (at.wrapping_sub(from + 5) as u64) << 8;
    l.write(from, &jump.to_le_bytes()[..5]);
    true
}
/// `jmp [slot]`
pub(crate) fn write_jump_through(l: &mut Link, area: usize, slot: u32) -> u32 {
    let at = l.bump(area, 8, 8);
    let jump = 0x25ff | (slot.wrapping_sub(at + 6) as u64) << 16;
    l.write(at, &jump.to_le_bytes());
    l.note_distance(at + 2, Depends::Distance32, slot);
    at
}
/// By which it moves the arguments on the stack away from the function that it calls.
pub(crate) const BYTES_OF_BRIDGE_FROM_WINDOWS: u32 = 192;
/// Keeps the registers that System V leaves to the callee, and puts those for arguments ahead of the ones on the stack.
pub(crate) fn write_bridge_from_windows(l: &mut Link, slot: u32, align: u32) -> u32 {
    let move_vectors = |opcode: u8| {
        (0..10).flat_map(move |i: u8| {
            let (register, place) = (i + 6, i * 16);
            [
                0x40 | register >> 3 << 2,
                0x0f,
                opcode,
                0x84 | (register & 7) << 3,
                0x24,
                place,
                0,
                0,
                0,
            ]
        })
    };
    let mut code =
        b"\x48\x89\x4c\x24\x08\x48\x89\x54\x24\x10\x4c\x89\x44\x24\x18\x4c\x89\x4c\x24\x20"
            .to_vec();
    code.extend(b"\x55\x48\x89\xe5\x56\x57\x48\x81\xec\xa0\0\0\0");
    code.extend(move_vectors(0x29));
    code.extend(b"\xff\x15\0\0\0\0");
    let behind_call = code.len() as u32;
    code.extend(move_vectors(0x28));
    code.extend(b"\x48\x81\xc4\xa0\0\0\0\x5f\x5e\x5d\xc3");
    let at = l.bump(CODE, code.len() as u64, align.max(16) as u64);
    l.write(at, &code);
    let distance = slot.wrapping_sub(at + behind_call);
    l.write(at + behind_call - 4, &distance.to_le_bytes());
    l.note_distance(at + behind_call - 4, Depends::Distance32, slot);
    at
}
/// `lea rdi, argument; mov rax, slot; test rax, rax; jz end; jmp rax; end: ret`
pub(crate) fn write_jump_with_argument(l: &mut Link, argument: u32, slot: u32) -> u32 {
    let at = l.bump(CODE, 22, 8);
    for (at, start, to) in [
        (at, [0x48, 0x8d, 0x3d], argument),
        (at + 7, [0x48, 0x8b, 5], slot),
    ] {
        l.write(at, &start);
        l.write(at + 3, &to.wrapping_sub(at + 7).to_le_bytes());
        l.note_distance(at + 3, Depends::Distance32, to);
    }
    l.write(at + 14, &[0x48, 0x85, 0xc0, 0x74, 2, 0xff, 0xe0, 0xc3]);
    at
}
/// `mov rax, slot; mov rcx, value; mov [rax], rcx; ret`
pub(crate) fn write_copy_through(l: &mut Link, slot: u32, value: u32, bytes: u32) -> u32 {
    let (at, wide) = (l.bump(CODE, 18, 8), 0x40 | bytes as u8 & 8);
    for (at, start, to) in [
        (at, [0x48, 0x8b, 5], slot),
        (at + 7, [wide, 0x8b, 0x0d], value),
    ] {
        l.write(at, &start);
        l.write(at + 3, &to.wrapping_sub(at + 7).to_le_bytes());
        l.note_distance(at + 3, Depends::Distance32, to);
    }
    l.write(at + 14, &[wide, 0x89, 8, 0xc3]);
    at
}
/// `test [rsp - bytes], al`
#[cold]
fn touch_below_stack_pointer(bytes: u32) -> u64 {
    0x24_8484 | (bytes.wrapping_neg() as u64) << 24
}
/// `movabs r11, context; jmp [rip]`
pub(crate) fn write_way_into_compiler(
    l: &mut Link,
    context: u64,
    to: u64,
    is_first_call: bool,
) -> u32 {
    let mut code = Vec::new();
    if is_first_call && !l.places_to_touch().is_empty() {
        // With the return address on top: pop rax; ...; push rax
        code.push(0x58);
        for &it in l.places_to_touch() {
            code.extend(&touch_below_stack_pointer(it).to_le_bytes()[..7]);
        }
        code.push(0x50);
    }
    code.extend([0x49, 0xbb]);
    code.extend(context.to_le_bytes());
    code.extend([0xff, 0x25, 0, 0, 0, 0]);
    code.extend(to.to_le_bytes());
    let at = l.bump(STUBS, code.len() as u64, 16);
    l.write(at, &code);
    at
}
/// Fills in a chain of displacements, each of which holds the place of the next.
pub(crate) fn patch(l: &mut Link, mut at: u32, target: u32) {
    while at > 1 {
        let next = u32::from_le_bytes(l.read_array(at));
        l.write(at, &target.wrapping_sub(at + 4).to_le_bytes());
        l.note_distance(at, Depends::Distance32, target);
        at = next;
    }
}

impl Generator {
    pub(crate) fn place_constants(&mut self, l: &mut Link) {
        let mut masks = [0u8; 80];
        masks[..4].copy_from_slice(&0x8000_0000u32.to_le_bytes());
        masks[16..24].copy_from_slice(&(1u64 << 63).to_le_bytes());
        masks[32..36].copy_from_slice(&0x7fff_ffffu32.to_le_bytes());
        masks[48..56].copy_from_slice(&(u64::MAX >> 1).to_le_bytes());
        masks[64..68].copy_from_slice(&9223372036854775808f32.to_le_bytes());
        masks[68..72].copy_from_slice(&18446744073709551616f32.to_le_bytes());
        masks[72..80].copy_from_slice(&9223372036854775808f64.to_le_bytes());
        self.masks = l.literal(&masks, 16);
    }
    pub(crate) fn generate(&mut self, ir: &mut Ir, f: &FnIr, link: &mut Link, tuning: &Tuning) {
        self.exit = ir.alias.add(0);
        ir.back.push(0);
        let rules = match link.target.convention() {
            Convention::WindowsX64 => &WINDOWS,
            _ if link.spares_red_zone => &WITHOUT_RED_ZONE,
            _ => &SYSTEM_V,
        };
        let mut g = Gen {
            pc: 0,
            code: take(&mut link.pieces[CODE].bytes),
            origin: link.pieces[CODE].at,
            nodes: ir.nodes.all(),
            vars: &mut ir.vars,
            scopes: &mut ir.scopes,
            extra: &ir.extra,
            alias: &ir.alias,
            link,
            tuning,
            rules,
            free: 0,
            pool: 0,
            distances: Vec::new(),
            tries: Vec::new(),
            fp: 0,
            live: false,
            failed: false,
            kept_on_x87: 0,
            is_naked: false,
            has_vex: f.flags & FN_VEX != 0,
            avoids_sse: (f.flags & FN_VEX != 0) as u32 * (f.flags & (FN_256 | FN_512)),
            widest: match f.flags & (FN_256 | FN_512) {
                0 => 0,
                FN_512.. if f.has_512_bits => V512,
                _ => V256,
            },
            flags_pc: usize::MAX,
            flags_reg: 0,
            spill: 0,
            spill_max: 0,
            out: (f.out.max(rules.bytes_of_home) as i32 + 15) & !15,
            saved: 0,
            pushed: [0; 7],
            saved_fprs: 0,
            has_handler: false,
            hides_values: f.flags & FN_HIDES_VALUES != 0,
            exit: self.exit,
            counter: 0,
            func: f.func,
            labels: take(&mut self.labels),
            order: take(&mut self.order),
            tables: take(&mut self.tables),
            addresses: take(&mut self.addresses),
            cold: take(&mut self.cold),
            masks: self.masks,
        };
        g.function(ir.stmts.slice(0, f.stmt1), &ir.back, f);
        g.link.pieces[CODE].bytes = g.code;
        (self.labels, self.order, self.tables) = (g.labels, g.order, g.tables);
        (self.addresses, self.cold) = (g.addresses, g.cold);
    }
    pub(crate) fn place_of(&self, ir: &Ir, l: u32) -> u32 {
        self.labels[resolve(&ir.alias, if l == 0 { self.exit } else { l })] & !PLACED
    }
}

impl<'a> Gen<'a> {
    fn target(&self, l: u32) -> u32 {
        self.labels[self.resolve(l)] & !PLACED
    }
    // ---- encoding
    #[cold]
    #[inline(never)]
    fn grow(&mut self) {
        self.code.resize(self.pc + (1 << 14), 0);
    }
    #[inline(always)]
    fn room<const N: usize>(&mut self) -> &mut [u8; N] {
        if self.pc + N > self.code.len() {
            self.grow();
        }
        chunk_mut(&mut self.code, self.pc)
    }
    #[inline(always)]
    fn b(&mut self, v: u8) {
        *self.room() = [v];
        self.pc += 1;
    }
    #[inline(always)]
    fn bytes(&mut self, v: u64, n: usize) {
        *self.room() = v.to_le_bytes();
        self.pc += n;
    }
    #[inline(always)]
    fn here(&self) -> u32 {
        self.origin.wrapping_add(self.pc as u32)
    }
    fn set_word(&mut self, at: u32, v: u32) {
        *chunk_mut(&mut self.code, (at - self.origin) as usize) = v.to_le_bytes();
    }
    #[inline(always)]
    fn patch(&mut self, mut at: u32, target: u32) {
        while at > 1 {
            let word = chunk_mut(&mut self.code, (at - self.origin) as usize);
            let next = u32::from_le_bytes(*word);
            *word = target.wrapping_sub(at + 4).to_le_bytes();
            at = next;
        }
    }
    #[inline(always)]
    fn rr(&mut self, opc: u8, w: u8, r: u8, rm: u8) {
        let rex = w | (r >> 1 & 4) | (rm >> 3 & 1);
        let v =
            (0x40 | rex) as u64 | (opc as u64) << 8 | ((0xc0 | (r & 7) << 3 | rm & 7) as u64) << 16;
        if rex != 0 {
            self.bytes(v, 3)
        } else {
            self.bytes(v >> 8, 2)
        }
    }
    #[inline(always)]
    fn note_distance(&mut self, at: u32, to: Op) {
        if !self.link.runs_here() && to.disp != 0 {
            self.distances.push([at, to.disp as u32]);
        }
    }
    #[inline(never)]
    fn rm(&mut self, opc: u32, w: u8, r: u8, o: Op) {
        let (here, takes_vex) = (self.here(), self.avoids_sse | opc & BITS_256);
        let code = self.room::<16>();
        let prefix = (opc >> 16) as u8;
        code[0] = prefix;
        let mut p = (prefix != 0) as usize;
        let rex = w | (r >> 1 & 4) | (o.index >> 2 & 2) | (o.base >> 3 & 1);
        let force =
            (opc & BYTE_REG != 0 && r >= 4) || (opc & BYTE_RM != 0 && o.k == K_REG && o.base >= 4);
        code[p] = 0x40 | rex;
        p += (rex != 0 || force) as usize;
        code[p] = 0x0f;
        p += (opc & 0xff00 != 0) as usize;
        if takes_vex != 0
            && opc & 0xff00 != 0
            && matches!(opc as u8, 0x10 | 0x11 | 0x28..=0x2f | 0x50..=0x7f)
        {
            *chunk_mut(code, 0) = prefix_of_vex(opc, rex, r);
            p = 3;
        }
        code[p] = opc as u8;
        p += 1;
        let r = (r & 7) << 3;
        if o.k == K_REG {
            code[p] = 0xc0 | r | o.base & 7;
            self.pc += p + 1;
            return;
        }
        if o.base == RIP {
            code[p] = 5 | r;
            let end = here.wrapping_add(p as u32 + 5 + (opc >> 28));
            *chunk_mut(code, p + 1) = (o.disp as u32).wrapping_sub(end).to_le_bytes();
            self.pc += p + 5;
            return self.note_distance(here + p as u32 + 1, o);
        }
        let n = if o.disp == 0 && o.base & 7 != 5 {
            0
        } else if o.disp as i8 as i32 == o.disp {
            1
        } else {
            4
        };
        let mode = [0, 0x40, 0, 0, 0x80][n];
        if o.index == RSP && o.base & 7 != 4 {
            code[p] = mode | r | o.base & 7;
            p += 1;
        } else {
            code[p] = mode | r | 4;
            code[p + 1] = o.scale << 6 | (o.index & 7) << 3 | o.base & 7;
            p += 2;
        }
        *chunk_mut(code, p) = o.disp.to_le_bytes();
        self.pc += p + n;
    }
    #[inline(always)]
    fn mov(&mut self, ty: u8, d: u8, s: u8) {
        if ty <= I64 {
            self.rr(0x8b, wide(ty), d, s)
        } else if ty <= V128 {
            self.rm(E0F | 0x28, 0, d, reg(s))
        } else {
            self.load(ty, d, reg(s))
        }
    }
    #[cold]
    fn move_512_bits(&mut self, description: &[u8], r: u8, o: Op) {
        let pattern = self.link.patterns.described_by(description, Arch::X64);
        let bound = [reg(r), o].map(|it| bound(it, V512));
        self.put_together(pattern.expect("makes sense"), &bound, o);
    }
    fn mov_imm(&mut self, d: u8, v: i64, ty: u8, keep_flags: bool) {
        if v == 0 && !keep_flags {
            self.rr(0x31, 0, d, d);
        } else if ty == I32 || v as u32 as i64 == v {
            if d >= 8 {
                self.b(0x41);
            }
            self.bytes((0xb8 | d & 7) as u64 | (v as u32 as u64) << 8, 5);
        } else if fits32(v) {
            self.rr(0xc7, W, 0, d);
            self.bytes(v as u64, 4);
        } else {
            self.bytes((0x48 | d >> 3) as u64 | ((0xb8 | d & 7) as u64) << 8, 2);
            self.bytes(v as u64, 8);
        }
    }
    #[inline(always)]
    fn load(&mut self, mt: u8, d: u8, m: Op) {
        if mt == V512 {
            return self.move_512_bits(b"=o vmovups %1,%0", d, m);
        }
        self.rm(LOADS[mt as usize], wide(mt), d, m);
    }
    fn store(&mut self, mt: u8, m: Op, v: Op) {
        if mt == V512 {
            return self.move_512_bits(b"_rM vmovups %1,%2", v.base, m);
        }
        if v.k != K_IMM {
            return self.rm(STORES[mt as usize], wide(mt), v.base, m);
        }
        let n = MT_SIZE[mt as usize].min(4);
        self.rm(
            [0xc6 | IMM8, P66 | 0xc7 | IMM16, 0, 0xc7 | IMM32][n as usize - 1],
            if MT_SIZE[mt as usize] == 8 { W } else { 0 },
            0,
            m,
        );
        self.bytes(v.disp as u32 as u64, n as usize);
    }
    fn load_op(&mut self, ty: u8, d: u8, o: Op) {
        match o.k {
            K_REG => {
                if o.base != d {
                    self.mov(ty, d, o.base)
                }
            }
            K_MEM => self.load(ty, d, o),
            _ => self.mov_imm(d, o.disp as i64, ty, true),
        }
    }
    /// `d op= s`, where at most one of them is in memory.
    fn alu(&mut self, code: u8, mt: u8, d: Op, s: Op) {
        let w = wide(mt);
        if s.k == K_IMM {
            let small = s.disp as i8 as i32 == s.disp;
            if mt <= U8 {
                self.rm(0x80 | BYTE_RM | IMM8, 0, code, d);
                self.b(s.disp as u8);
            } else if small {
                self.rm(0x83 | IMM8 | if mt < I32 { P66 } else { 0 }, w, code, d);
                self.b(s.disp as u8);
            } else if mt < I32 {
                self.rm(0x81 | P66 | IMM16, 0, code, d);
                self.bytes(s.disp as u64, 2);
            } else {
                self.rm(0x81 | IMM32, w, code, d);
                self.bytes(s.disp as u32 as u64, 4);
            }
        } else if d.k == K_REG {
            if s.k == K_REG {
                self.rr(code << 3 | 1, w, s.base, d.base)
            } else {
                self.rm((code << 3 | 3) as u32, w, d.base, s)
            }
        } else {
            self.rm(
                (code << 3) as u32
                    | if mt <= U8 {
                        BYTE_REG
                    } else if mt < I32 {
                        P66 | 1
                    } else {
                        1
                    },
                w,
                s.base,
                d,
            );
        }
    }
    fn lea(&mut self, w: u8, d: u8, m: Op) {
        self.rm(0x8d, w, d, m);
    }
    fn shift_imm(&mut self, code: u8, ty: u8, d: u8, n: u8) {
        self.rr(0xc1, wide(ty), code, d);
        self.b(n);
    }
    #[inline(always)]
    fn resolve(&self, l: u32) -> u32 {
        resolve(self.alias, l)
    }
    /// 16: always.
    fn jump(&mut self, cc: u8, l: u32) {
        let l = self.resolve(l);
        let state = self.labels[l];
        if state & PLACED != 0 {
            let d = (state & !PLACED).wrapping_sub(self.here()) as i32;
            if d >= -126 {
                return self.bytes(
                    if cc == 16 { 0xeb } else { 0x70 | cc as u64 } | ((d - 2) as u8 as u64) << 8,
                    2,
                );
            }
            return if cc == 16 {
                self.bytes(0xe9 | ((d - 5) as u32 as u64) << 8, 5)
            } else {
                self.bytes(0x800f | (cc as u64) << 8 | ((d - 6) as u32 as u64) << 16, 6)
            };
        }
        if cc == 16 {
            self.bytes(0xe9 | (state as u64) << 8, 5)
        } else {
            self.bytes(0x800f | (cc as u64) << 8 | (state as u64) << 16, 6)
        }
        self.labels[l] = self.here() - 4;
    }
    fn place(&mut self, l: u32) {
        let here = self.here();
        self.patch(self.labels[l], here);
        self.labels[l] = here | PLACED;
        self.flags_pc = usize::MAX;
    }
    fn short(&mut self, cc: u8) -> usize {
        self.bytes(if cc == 16 { 0xeb } else { 0x70 | cc as u64 }, 2);
        self.pc
    }
    fn land(&mut self, from: usize) {
        self.code[from - 1] = (self.pc - from) as u8;
        self.flags_pc = usize::MAX;
    }
    /// The code of a tree may have any length.
    fn jump_over(&mut self, cc: u8, n: u32) -> usize {
        if Self::is_leaf(self.n(n)) {
            return self.short(cc);
        }
        if cc == 16 {
            self.bytes(0xe9, 5)
        } else {
            self.bytes(0x800f | (cc as u64) << 8, 6)
        }
        self.pc
    }
    fn land_behind(&mut self, n: u32, from: usize) {
        if Self::is_leaf(self.n(n)) {
            return self.land(from);
        }
        self.patch(self.origin + from as u32 - 4, self.here());
        self.flags_pc = usize::MAX;
    }

    // ---- registers
    #[inline(always)]
    fn n(&self, n: u32) -> &'a Node {
        &self.nodes[n as usize]
    }
    #[inline(always)]
    fn var(&self, v: u32) -> &Var {
        &self.vars[v]
    }
    #[inline(always)]
    fn x(&self, i: u32) -> u32 {
        self.extra[i]
    }
    #[inline(always)]
    fn is_temp(&self, r: u8) -> bool {
        self.pool >> r & 1 != 0
    }
    #[inline(always)]
    fn is_free(&self, r: u8) -> bool {
        self.free >> r & 1 != 0
    }
    #[inline(always)]
    fn take(&mut self, r: u8) {
        self.free &= !(1 << r);
    }
    #[inline(always)]
    fn release(&mut self, o: Op) {
        self.free |= (1 << o.base | 1 << o.index) & self.pool;
    }
    #[inline(always)]
    fn spare(&self, ty: u8) -> u32 {
        (self.free & if ty <= I64 { 0xffff } else { 0xffff_0000 }).count_ones()
    }
    #[cold]
    fn out_of_registers(&mut self) -> u8 {
        let name = lossy(self.link.name(self.func));
        self.link
            .fail(format!("internal error: out of registers in \"{name}\""));
        RAX
    }
    #[inline(always)]
    fn alloc(&mut self, ty: u8) -> u8 {
        let m = self.free & if ty <= I64 { 0xffff } else { 0xffff_0000 };
        if m == 0 {
            return self.out_of_registers();
        }
        // The count of a shift and the halves of a division want particular registers, which are handed out last.
        let rest = m & !6;
        let r = if rest != 0 {
            rest
        } else {
            m & m.wrapping_sub(1) | ((m == 2) as u64 * 2) | (m & 4)
        }
        .trailing_zeros() as u8;
        self.take(r);
        r
    }
    /// The register for a result: the one asked for if that can be had.
    #[inline(always)]
    fn dst(&mut self, ty: u8, hint: u8) -> u8 {
        if self.is_free(hint) {
            self.take(hint);
            hint
        } else if hint != NONE && !self.is_temp(hint) {
            hint
        } else {
            self.alloc(ty)
        }
    }
    fn slot(&mut self, size: i32) -> Op {
        self.spill += size;
        self.spill_max = self.spill_max.max(self.spill);
        if self.fp == RSP && self.spill > self.rules.bytes_below_stack_pointer {
            self.failed = true;
        }
        mem(self.fp, -self.spill)
    }
    #[cold]
    fn spill_reg(&mut self, ty: u8, r: u8) -> Op {
        if ty == F80 {
            let s = self.slot(16);
            self.rm(0xdb, 0, 7, s);
            return s;
        }
        let s = self.slot(MT_SIZE[ty as usize].max(8) as i32);
        self.store(ty, s, reg(r));
        self.release(reg(r));
        s
    }
    /// Whether nothing may be kept in a register while `d` is evaluated.
    #[inline(always)]
    fn crowds(&self, d: &Node) -> bool {
        d.fl & F_CALL != 0
            || (d.fl >= 0x10
                && ((self.free & 0xffff).count_ones() < (d.need() as u32 + 1).min(3)
                    || (self.free >> 16).count_ones() < 3))
    }
    #[inline(always)]
    fn is_leaf(d: &Node) -> bool {
        d.op <= VAR
    }
    #[inline(always)]
    fn own(&mut self, n: u32, hint: u8) -> u8 {
        let r = self.val(n, hint);
        if self.is_temp(r) || r == hint {
            return r;
        }
        let ty = self.n(n).ty;
        let d = self.dst(ty, hint);
        self.mov(ty, d, r);
        d
    }
    #[inline(always)]
    fn into(&mut self, n: u32, r: u8) {
        let v = self.val(n, r);
        if v != r {
            self.mov(self.n(n).ty, r, v);
            self.release(reg(v));
            self.take(r);
        }
    }
    /// What only looks at the lower half needs no truncation.
    #[inline(always)]
    fn low(&self, n: u32) -> u32 {
        let d = self.n(n);
        if d.op == TRUNC { d.a } else { n }
    }
    /// What is stored in `mt` needs no extension.
    #[inline(always)]
    fn narrow(&self, mt: u8, n: u32) -> u32 {
        let d = self.n(n);
        if d.op == EXT && MT_SIZE[d.x as usize] >= MT_SIZE[mt as usize] {
            self.low(d.a)
        } else if d.op == TRUNC {
            d.a
        } else {
            n
        }
    }
    fn constant(&mut self, d: &Node) -> Op {
        let v = f64::from_bits(d.imm() as u64);
        let l = &mut *self.link;
        mem(
            RIP,
            if d.ty == F32 {
                l.literal(&(v as f32).to_le_bytes(), 4)
            } else {
                l.literal(&v.to_le_bytes(), 8)
            } as i32,
        )
    }
    /// A register, a place in memory of the width of the value, or an immediate.
    fn operand(&mut self, n: u32, hint: u8) -> Op {
        let d = self.n(n);
        match d.op {
            CONST if fits32(d.imm()) => imm(d.b as i32),
            VAR => {
                let v = self.var(d.a);
                if v.reg != NOREG {
                    reg(v.reg)
                } else if d.x >= I32 && d.x != F80 {
                    mem(self.fp, v.off)
                } else {
                    reg(self.val(n, hint))
                }
            }
            LOAD if d.x >= I32 && d.x != F80 && d.fl & F_VOL == 0 => self.addr(d.a),
            FCONST if d.ty <= F64 => self.constant(d),
            _ => reg(self.val(n, hint)),
        }
    }
    fn reg_or_imm(&mut self, n: u32, hint: u8) -> Op {
        let d = self.n(n);
        if d.op == CONST && fits32(d.imm()) {
            imm(d.b as i32)
        } else {
            reg(self.val(n, hint))
        }
    }
    /// The first in a register, the second anywhere unless `in_reg`.
    #[inline(always)]
    fn two(&mut self, a: u32, b: u32, hint: u8, bhint: u8, in_reg: bool) -> (u8, Op) {
        let p = self.two_packed(a, b, hint, bhint, in_reg);
        (p.0.base, p.1)
    }
    extern "C" fn two_packed(&mut self, a: u32, b: u32, hint: u8, bhint: u8, in_reg: bool) -> Ops {
        let (l, r) = self.two_inline(a, b, hint, bhint, in_reg);
        Ops(reg(l), r)
    }
    #[inline(always)]
    fn two_inline(&mut self, a: u32, b: u32, hint: u8, bhint: u8, in_reg: bool) -> (u8, Op) {
        let (x, y) = (self.n(a), self.n(b));
        let to_var = hint != NONE && !self.is_temp(hint);
        if Self::is_leaf(y) {
            let clash = to_var && y.op == VAR && self.var(y.a).reg == hint;
            let l = self.val(a, if clash { NONE } else { hint });
            return (
                l,
                if in_reg {
                    reg(self.val(b, bhint))
                } else {
                    self.operand(b, bhint)
                },
            );
        }
        if !Self::is_leaf(x)
            && (x.fl & F_CALL != 0 || (y.fl & F_CALL == 0 && !to_var && x.need() >= y.need()))
        {
            let l = self.val(a, if to_var { NONE } else { hint });
            if !self.crowds(y) || !self.is_temp(l) {
                return (
                    l,
                    if in_reg || self.spare(I64) < 2 {
                        reg(self.val(b, bhint))
                    } else {
                        self.operand(b, bhint)
                    },
                );
            }
            let s = self.spill_reg(x.ty, l);
            let r = reg(self.val(b, bhint));
            let l = self.dst(x.ty, if r.uses(hint) { NONE } else { hint });
            self.load(x.ty, l, s);
            return (l, r);
        }
        let mut r = if in_reg || self.spare(I64) < 3 {
            reg(self.val(b, bhint))
        } else {
            self.operand(b, bhint)
        };
        if self.crowds(x) && (self.is_temp(r.base) || self.is_temp(r.index)) {
            if r.k == K_MEM {
                self.release(r);
                let t = self.alloc(y.ty);
                self.load(y.ty, t, r);
                r = reg(t);
            }
            r = self.spill_reg(y.ty, r.base);
            let l = self.val(a, hint);
            if in_reg {
                let t = self.dst(y.ty, bhint);
                self.load(y.ty, t, r);
                r = reg(t);
            }
            return (l, r);
        }
        (self.val(a, if r.uses(hint) { NONE } else { hint }), r)
    }
    fn global(&mut self, d: &Node, hint: u8) -> Op {
        let (s, off, base) = (self.link.syms[d.a], d.imm(), self.link.base);
        let inside = s.addr != 0 && s.fl & G_IMPORT == 0;
        if s.fl & G_FUNC == 0
            && inside
            && let Some(place) = self.link.place_beside(d.a, off)
        {
            if s.may_lack {
                self.link.uses_of_doubted.push([d.a, self.here()]);
                // nop
                self.bytes(0x00_0044_1f0f, 5);
            }
            return mem(RIP, place as i32);
        }
        let t = self.dst(I64, hint);
        let (here, l) = (self.here(), &mut *self.link);
        if l.runs_here() && l.has_address_to_come(d.a) {
            let slot = l.word_for_address_to_come(d.a, here);
            self.load(I64, t, mem(RIP, slot as i32));
        } else if l.runs_here() {
            let a = l.final_address(d.a);
            if a.wrapping_sub(base) < 1 << 31 {
                self.lea(W, t, mem(RIP, (a - base) as i32))
            } else {
                self.mov_imm(t, a as i64, I64, true)
            }
        } else if inside && l.place_aside_of(d.a).is_none() {
            self.lea(W, t, mem(RIP, (s.addr - base) as i32));
        } else if s.fl & (G_FUNC | G_LOCAL) == G_FUNC | G_LOCAL {
            self.lea(W, t, mem(RIP, 0));
            self.await_symbol(d.a);
        } else {
            let slot = l.slot(d.a);
            self.load(I64, t, mem(RIP, slot as i32));
        }
        if off.unsigned_abs() >> 29 != 0 {
            self.mov_imm(R11, off, I64, true);
            self.lea(
                W,
                t,
                Op {
                    k: K_MEM,
                    base: t,
                    index: R11,
                    scale: 0,
                    disp: 0,
                },
            );
            return mem(t, 0);
        }
        mem(t, off as i32)
    }
    fn await_symbol(&mut self, g: u32) {
        // An attempt that may be dropped is not to leave a link in the chain.
        if self.fp == RSP && !self.is_naked {
            self.failed = true;
            return;
        }
        let at = self.here() - 4;
        let next = core::mem::replace(&mut self.link.syms[g].fix, at);
        self.set_word(at, next);
        self.link.want(g);
    }
    fn addr(&mut self, n: u32) -> Op {
        let d = self.n(n);
        match d.op {
            VAR if self.var(d.a).reg != NOREG => mem(self.var(d.a).reg, 0),
            LADDR => mem(self.fp, self.var(d.a).off.wrapping_add(d.b as i32)),
            GADDR => self.global(d, NONE),
            ADD => {
                let y = self.n(d.b);
                if y.op == CONST {
                    let c = y.imm();
                    if (-(1 << 29)..1 << 29).contains(&c) {
                        let x = self.n(d.a);
                        if x.op == VAR {
                            let r = self.var(x.a).reg;
                            return mem(if r != NOREG { r } else { self.val(d.a, NONE) }, c as i32);
                        }
                        return self.addr(d.a).plus(c as i32);
                    }
                }
                if self.spare(I64) < 2 {
                    mem(self.val(n, NONE), 0)
                } else {
                    self.indexed(d)
                }
            }
            POSTSET => {
                let (r, y) = (self.var(d.a).reg, self.n(d.b));
                if r != NOREG
                    && y.op == ADD
                    && self.n(y.a).op == VAR
                    && self.n(y.b).op == CONST
                    && self.n(y.b).imm().unsigned_abs() >> 29 == 0
                {
                    let c = self.n(y.b).b as i32;
                    self.alu(0, I64, reg(r), imm(c));
                    return mem(r, -c);
                }
                mem(self.val(n, NONE), 0)
            }
            _ => mem(self.val(n, NONE), 0),
        }
    }
    fn indexed(&mut self, d: &Node) -> Op {
        let (mut a, mut b) = (d.a, d.b);
        let scaled = |s: &Self, n: u32| {
            let x = s.n(n);
            x.op == SHL && s.n(x.b).op == CONST && s.n(x.b).b <= 3
        };
        if scaled(self, a) && !scaled(self, b) {
            std::mem::swap(&mut a, &mut b);
        }
        let (mut scale, mut disp) = (0, 0);
        if scaled(self, b) {
            scale = self.n(self.n(b).b).b as u8;
            b = self.n(b).a;
        }
        let x = self.n(a);
        if x.op == LADDR {
            let index = self.val(b, NONE);
            return Op {
                k: K_MEM,
                base: self.fp,
                index,
                scale,
                disp: self.var(x.a).off.wrapping_add(x.b as i32),
            };
        }
        if x.op == ADD
            && self.n(x.b).op == CONST
            && (-(1 << 29)..1 << 29).contains(&self.n(x.b).imm())
        {
            disp = self.n(x.b).b as i32;
            a = x.a;
        }
        let (base, index) = self.two(a, b, NONE, NONE, true);
        Op {
            k: K_MEM,
            base,
            index: index.base,
            scale,
            disp,
        }
    }
    extern "C" fn addr_val(&mut self, a: u32, b: u32, hint: u8) -> Access {
        let (x, y) = (self.n(a), self.n(b));
        if Self::is_leaf(y) && y.ty <= F64 {
            let m = self.addr(a);
            let m = if self.spare(I64) == 0 {
                self.collapse(m)
            } else {
                m
            };
            let v = self.reg_or_imm(b, hint);
            return Access { m, v };
        }
        if x.fl & F_CALL != 0 {
            let p = self.val(a, NONE);
            let s = self.spill_reg(I64, p);
            let v = self.val(b, hint);
            let p = self.alloc(I64);
            self.load(I64, p, s);
            let (m, v) = (mem(p, 0), reg(v));
            return Access { m, v };
        }
        let v = self.val(b, hint);
        let is_on_x87 = (v == ST0) as u8;
        if (self.crowds(x) && (self.is_temp(v) || (v == ST0 && x.fl >= 0x20)))
            || self.kept_on_x87 + is_on_x87 > MOST_KEPT_ON_X87
        {
            let s = self.spill_reg(y.ty, v);
            let p = self.val(a, NONE);
            let (m, v) = (mem(p, 0), reg(self.load_any(y.ty, hint, s)));
            return Access { m, v };
        }
        self.kept_on_x87 += is_on_x87;
        let (m, v) = (self.addr(a), reg(v));
        self.kept_on_x87 -= is_on_x87;
        Access { m, v }
    }
    #[cold]
    fn collapse(&mut self, m: Op) -> Op {
        if m.index == RSP || !self.is_temp(m.index) || !self.is_temp(m.base) {
            return m;
        }
        self.lea(W, m.base, m);
        self.release(reg(m.index));
        mem(m.base, 0)
    }
    fn load_any(&mut self, mt: u8, hint: u8, m: Op) -> u8 {
        if mt == F80 {
            self.rm(0xdb, 0, 5, m);
            return ST0;
        }
        let d = self.dst(mt, hint);
        self.load(mt, d, m);
        d
    }
    fn store_any(&mut self, mt: u8, m: Op, v: Op, keep: bool) {
        if mt != F80 {
            return self.store(mt, m, v);
        }
        if keep {
            self.bytes(0xc0d9, 2);
        }
        self.rm(0xdb, 0, 7, m);
    }
    fn to_reg(&mut self, ty: u8, o: Op, hint: u8) -> u8 {
        if o.k == K_REG {
            return o.base;
        }
        self.release(o);
        let d = self.dst(ty, hint);
        self.load_op(ty, d, o);
        d
    }

    // ---- values
    #[inline(always)]
    fn val(&mut self, n: u32, hint: u8) -> u8 {
        let d = self.n(n);
        if d.op == VAR && self.var(d.a).reg != NOREG {
            return self.var(d.a).reg;
        }
        self.compute(n, hint)
    }
    fn compute(&mut self, n: u32, hint: u8) -> u8 {
        let d = self.n(n);
        match d.op {
            VAR => {
                let v = self.var(d.a);
                let m = mem(self.fp, v.off);
                self.load_any(d.x, hint, m)
            }
            LOAD => {
                let m = self.addr(d.a);
                self.release(m);
                self.load_any(d.x, hint, m)
            }
            CONST => {
                let r = self.dst(d.ty, hint);
                self.mov_imm(r, d.imm(), d.ty, false);
                r
            }
            LADDR | GADDR => {
                let m = if d.op == GADDR {
                    self.global(d, hint)
                } else {
                    self.addr(n)
                };
                if d.op == GADDR && m.base != RIP {
                    if m.disp != 0 {
                        self.lea(W, m.base, m);
                    }
                    return m.base;
                }
                let r = self.dst(I64, hint);
                self.lea(W, r, m);
                r
            }
            ADD | SUB | MUL | AND | OR | XOR if d.ty <= I64 => self.arithmetic(d, hint),
            SHL..=ROR => self.shift(d, hint),
            CALL => self.call(d),
            SETVAR => self.set_var(d, true, hint),
            CMP => {
                let cc = self.compare(d);
                let r = self.dst(I32, hint);
                self.rm(E0F | 0x90 | (cc & 15) as u32 | BYTE_RM, 0, 0, reg(r));
                if cc >= 16 {
                    // Equality of floating point numbers also depends on the parity flag.
                    self.rm(
                        E0F | if cc == 20 { 0x9b } else { 0x9a } | BYTE_RM,
                        0,
                        0,
                        reg(R11),
                    );
                    self.rm(
                        if cc == 20 { 0x20 } else { 0x08 } | BYTE_RM | BYTE_REG,
                        0,
                        R11,
                        reg(r),
                    );
                }
                self.load(U8, r, reg(r));
                r
            }
            EXT | SEXT => {
                let a = if d.op == EXT {
                    self.narrow(d.x, d.a)
                } else {
                    self.low(d.a)
                };
                let x = self.n(a);
                let (mut opc, w) = if d.op == EXT {
                    (LOADS[d.x as usize], 0)
                } else {
                    (0x63, W)
                };
                let o = if x.op == LOAD && x.x < I32 && d.op == SEXT {
                    opc = LOADS[x.x as usize];
                    self.addr(x.a)
                } else if x.op == LOAD
                    && x.fl & F_VOL == 0
                    && d.op == EXT
                    && MT_SIZE[x.x as usize] >= MT_SIZE[d.x as usize]
                {
                    self.addr(x.a)
                } else if x.op == CONST {
                    reg(self.val(a, NONE))
                } else {
                    self.operand(a, if self.is_temp(hint) { hint } else { NONE })
                };
                self.release(o);
                let r = self.dst(d.ty, hint);
                self.rm(opc, w, r, o);
                r
            }
            ZEXT if matches!(
                self.n(d.a).op,
                VAR | LOAD | ADD..=ROR | NEG | NOT | CMP | EXT | TRUNC | SELECT | BSWAP
            ) =>
            {
                self.val(d.a, hint)
            }
            ZEXT | TRUNC => {
                let o = match self.n(d.a).op {
                    CONST => reg(self.val(d.a, NONE)),
                    _ => self.operand(d.a, hint),
                };
                self.release(o);
                let r = self.dst(d.ty, hint);
                self.rm(0x8b, 0, r, o);
                r
            }
            STORE => {
                let Access { m, v } = self.addr_val(d.a, d.b, NONE);
                self.store_any(d.x, m, v, true);
                self.release(m);
                self.to_reg(d.ty, v, hint)
            }
            COMMA => {
                self.effect(d.a);
                self.val(d.b, hint)
            }
            _ => self.val_rare(n, d, hint),
        }
    }
    fn arithmetic(&mut self, d: &Node, hint: u8) -> u8 {
        let (mut a, mut b) = if d.ty == I32 {
            (self.low(d.a), self.low(d.b))
        } else {
            (d.a, d.b)
        };
        let w = wide(d.ty);
        let (x, y) = (self.n(a), self.n(b));
        if y.op == CONST && fits32(y.imm()) {
            let c = y.b as i32;
            if d.op == MUL {
                let o = if matches!(c, 3 | 5 | 9) || x.op == CONST {
                    reg(self.val(a, hint))
                } else {
                    self.operand(a, hint)
                };
                self.release(o);
                let r = if o.k == K_REG && o.base == hint && !self.is_temp(hint) {
                    hint
                } else {
                    self.dst(d.ty, hint)
                };
                if matches!(c, 3 | 5 | 9) {
                    self.lea(
                        w,
                        r,
                        Op {
                            k: K_MEM,
                            base: o.base,
                            index: o.base,
                            scale: (c - 1).trailing_zeros() as u8,
                            disp: 0,
                        },
                    );
                } else {
                    self.rm(0x69 | IMM32, w, r, o);
                    self.bytes(c as u32 as u64, 4);
                }
                return r;
            }
            if d.op == AND && (c == 255 || c == 65535) {
                let o = if x.op == CONST {
                    reg(self.val(a, NONE))
                } else {
                    self.operand(a, if self.is_temp(hint) { hint } else { NONE })
                };
                self.release(o);
                let r = self.dst(d.ty, hint);
                self.load(if c == 255 { U8 } else { U16 }, r, o);
                return r;
            }
            if d.op == ADD
                && d.ty == I64
                && x.op == ADD
                && c.unsigned_abs() < 1 << 29
                && self.spare(I64) >= 2
            {
                let m = self.indexed(x).plus(c);
                self.release(m);
                let r = self.dst(I64, hint);
                self.lea(W, r, m);
                return r;
            }
            let l = self.val(a, hint);
            if !self.is_temp(l) && l != hint {
                let r = self.dst(d.ty, hint);
                if d.op == ADD {
                    self.lea(w, r, mem(l, c));
                    return r;
                }
                self.mov(d.ty, r, l);
                return self.apply(d, r, imm(c));
            }
            return self.apply(d, l, imm(c));
        }
        if d.op == ADD
            && d.ty == I64
            && (y.op == SHL || x.op == SHL || x.op == LADDR)
            && self.spare(I64) >= 2
        {
            let m = self.indexed(d);
            self.release(m);
            if m.scale == 0
                && m.disp == 0
                && self.is_temp(m.index)
                && !self.is_free(hint)
                && (hint == NONE || self.is_temp(hint))
            {
                self.take(m.index);
                return self.apply(d, m.index, reg(m.base));
            }
            let r = self.dst(I64, hint);
            self.lea(W, r, m);
            return r;
        }
        if d.op != SUB {
            let is_hint = |s: &Self, n: &Node| n.op == VAR && s.var(n.a).reg == hint;
            if is_hint(self, y)
                || (Self::is_leaf(x)
                    && !Self::is_leaf(y)
                    && !is_hint(self, x)
                    && (y.op != LOAD || self.var(x.a).reg == NOREG || true))
            {
                std::mem::swap(&mut a, &mut b);
            }
        }
        let (l, r) = self.two(a, b, hint, NONE, false);
        if self.is_temp(l) || l == hint {
            self.release(r);
            return self.apply(d, l, r);
        }
        if d.op != SUB
            && r.k == K_REG
            && self.is_temp(r.base)
            && !self.is_free(hint)
            && (hint == NONE || self.is_temp(hint))
        {
            return self.apply(d, r.base, reg(l));
        }
        if d.op == ADD && r.k == K_REG {
            self.release(r);
            let t = self.dst(d.ty, hint);
            self.lea(
                w,
                t,
                Op {
                    k: K_MEM,
                    base: l,
                    index: r.base,
                    scale: 0,
                    disp: 0,
                },
            );
            return t;
        }
        let t = self.dst(d.ty, if r.uses(hint) { NONE } else { hint });
        self.mov(d.ty, t, l);
        self.release(r);
        self.apply(d, t, r)
    }
    #[inline(always)]
    fn apply(&mut self, d: &Node, l: u8, r: Op) -> u8 {
        if d.op == MUL {
            self.rm(E0F | 0xaf, wide(d.ty), l, r);
        } else {
            self.alu(alu_code(d.op), d.ty, reg(l), r);
            self.flags_pc = self.pc;
            self.flags_reg = l | wide(d.ty) << 4;
        }
        l
    }
    fn shift(&mut self, d: &Node, hint: u8) -> u8 {
        let code = [4, 5, 7, 0, 1][(d.op - SHL) as usize];
        let a = if d.ty == I32 { self.low(d.a) } else { d.a };
        let y = self.n(d.b);
        if y.op == CONST {
            let c = y.b as u8 & if d.ty == I64 { 63 } else { 31 };
            let l = self.val(a, hint);
            if self.is_temp(l) || l == hint {
                self.shift_imm(code, d.ty, l, c);
                return l;
            }
            let r = self.dst(d.ty, hint);
            if d.op == SHL && c == 1 {
                self.lea(
                    wide(d.ty),
                    r,
                    Op {
                        k: K_MEM,
                        base: l,
                        index: l,
                        scale: 0,
                        disp: 0,
                    },
                );
                return r;
            }
            self.mov(d.ty, r, l);
            self.shift_imm(code, d.ty, r, c);
            return r;
        }
        let (mut l, r) = self.two(
            a,
            self.low(d.b),
            if hint == RCX { NONE } else { hint },
            RCX,
            true,
        );
        let mut borrowed = false;
        if r.base != RCX {
            if l == RCX && self.is_temp(r.base) {
                self.rr(0x87, W, RCX, r.base);
                l = r.base;
            } else {
                if l == RCX {
                    l = self.alloc(I64);
                    self.mov(I64, l, RCX);
                } else if self.is_free(RCX) {
                    self.take(RCX);
                } else {
                    borrowed = true;
                    self.mov(I64, R11, RCX);
                }
                self.mov(I32, RCX, r.base);
                self.release(r);
            }
        }
        if !self.is_temp(l) && l != hint {
            let t = self.dst(d.ty, hint);
            self.mov(d.ty, t, l);
            l = t;
        }
        self.rr(0xd3, wide(d.ty), code, l);
        if borrowed {
            self.mov(I64, RCX, R11)
        } else {
            self.release(reg(RCX))
        }
        l
    }
    /// What works on rdx:rax.
    fn divide(&mut self, d: &Node, hint: u8) -> u8 {
        let w = wide(d.ty);
        let y = self.n(d.b);
        if d.op == DIV
            && y.op == CONST
            && y.imm() > 1
            && fits32(y.imm())
            && (y.imm() as u64).is_power_of_two()
        {
            let l = self.val(d.a, NONE);
            let r = self.dst(d.ty, hint);
            self.lea(w, R11, mem(l, y.b as i32 - 1));
            self.rr(0x85, w, l, l);
            self.rm(E0F | 0x49, w, R11, reg(l));
            self.shift_imm(7, d.ty, R11, y.b.trailing_zeros() as u8);
            self.mov(d.ty, r, R11);
            self.release(reg(l));
            return r;
        }
        let (l, mut r) = self.two(d.a, d.b, RAX, RCX, false);
        if r.k == K_IMM || r.uses(RAX) || r.uses(RDX) {
            self.load_op(d.ty, R11, r);
            self.release(r);
            r = reg(R11);
        }
        self.release(reg(l));
        let mut kept = [None, None];
        for (i, f) in [RAX, RDX].into_iter().enumerate() {
            if !self.is_free(f) {
                let s = self.slot(8);
                self.store(I64, s, reg(f));
                kept[i] = Some(s);
            }
        }
        if l != RAX {
            self.mov(d.ty, RAX, l);
        }
        let code = match d.op {
            DIV | MOD => {
                if w != 0 {
                    self.bytes(0x9948, 2)
                } else {
                    self.b(0x99)
                }
                7
            }
            UDIV | UMOD => {
                self.rr(0x31, 0, RDX, RDX);
                6
            }
            MULHI => 5,
            _ => 4,
        };
        self.rm(0xf7, w, code, r);
        self.release(r);
        let got = if d.op == DIV || d.op == UDIV {
            RAX
        } else {
            RDX
        };
        let res = if self.is_free(got) {
            self.dst(d.ty, got)
        } else {
            self.dst(d.ty, hint)
        };
        if res != got {
            self.mov(d.ty, res, got);
        }
        for (i, f) in [RAX, RDX].into_iter().enumerate() {
            if let Some(s) = kept[i] {
                self.load(I64, f, s);
            }
        }
        res
    }
    fn set_var(&mut self, d: &Node, value: bool, hint: u8) -> u8 {
        let v = *self.var(d.a);
        if v.reg != NOREG {
            let r = self.val(d.b, v.reg);
            if r != v.reg {
                self.mov(d.ty, v.reg, r);
                self.release(reg(r));
            } else if d.ty == I32
                && v.fl & V_ZEXT != 0
                && matches!(self.n(d.b).op, COMMA | ASM | STORE | SETVAR)
            {
                self.mov(I32, r, r);
            }
            return v.reg;
        }
        if v.fl & V_SAME != 0 {
            return NONE;
        }
        let m = mem(self.fp, v.off);
        if value {
            let r = self.val(d.b, if self.is_temp(hint) { hint } else { NONE });
            self.store_any(d.x, m, reg(r), true);
            return r;
        }
        let b = self.narrow(d.x, d.b);
        let y = self.n(b);
        if y.ty <= I64
            && matches!(y.op, ADD | SUB | AND | OR | XOR)
            && self.n(y.a).op == VAR
            && self.n(y.a).a == d.a
        {
            let o = self.reg_or_imm(self.low_if(y.ty, y.b), NONE);
            self.alu(alu_code(y.op), d.x, m, o);
            self.release(o);
            return NONE;
        }
        let o = self.reg_or_imm(b, NONE);
        self.store_any(d.x, m, o, false);
        self.release(o);
        NONE
    }
    #[inline(always)]
    fn low_if(&self, ty: u8, n: u32) -> u32 {
        if ty == I32 { self.low(n) } else { n }
    }
    fn effect(&mut self, n: u32) {
        let d = self.n(n);
        match d.op {
            SETVAR | POSTSET => {
                self.set_var(d, false, NONE);
            }
            STORE => {
                let b = self.narrow(d.x, d.b);
                let y = self.n(b);
                if y.op == FCONST && y.imm() == 0 && d.x <= F64 {
                    let m = self.addr(d.a);
                    self.store(d.x, m, imm(0));
                    return self.release(m);
                }
                let Access { m, v } = self.addr_val(d.a, b, NONE);
                self.store_any(d.x, m, v, false);
                self.release(m);
                self.release(v);
            }
            CALL => {
                let r = self.call(d);
                self.drop_value(r);
            }
            RMW => {
                let Access { m, v } = self.addr_val(d.a, self.narrow(d.x, d.b), NONE);
                self.alu(alu_code(d.c as u8), d.x, m, v);
                self.release(m);
                self.release(v);
            }
            COPY => self.copy(d),
            ZERO => self.zero(d),
            _ if d.fl & F_SIDE == 0 => {}
            ADD..=BITCAST if d.fl & F_VOL != 0 => {
                let r = self.val(n, NONE);
                self.drop_value(r);
            }
            COMMA | ADD..=UMULHI | CMP => {
                self.effect(d.a);
                self.effect(d.b);
            }
            NEG..=BSWAP | EXT..=BITCAST => self.effect(d.a),
            LOAD if d.fl & F_VOL == 0 => self.effect(d.a),
            SELECT => self.effect(d.a),
            FENCE => {
                if d.x != 0 {
                    self.bytes(0xf0ae0f, 3)
                }
            }
            TRAP => {
                if d.x == 0 {
                    self.bytes(0x0b0f, 2);
                }
                self.live = false;
            }
            PREFETCH => {
                let m = self.addr(d.a);
                self.rm(E0F | 0x18, 0, 1, m);
                self.release(m);
            }
            SPRESTORE => {
                self.into(d.a, RSP);
                if d.x == ABOVE_ARGUMENTS {
                    self.lea(W, RSP, mem(RSP, -self.out));
                }
            }
            ASM if d.x == HAS_CODE => self.assembly(n),
            _ => {
                let r = self.val(n, NONE);
                self.drop_value(r);
            }
        }
    }
    #[cold]
    fn assembly(&mut self, n: u32) {
        let d = self.n(n);
        let (here, align) = (self.here(), self.link.code_of_statement(d.a).1);
        let at = self.link.align_code(here, align);
        let bytes = self.link.code_of_statement(d.a).0;
        let start = (at - self.origin) as usize;
        let end = start + bytes.len();
        self.code.resize(self.code.len().max(end), 0);
        self.code[self.pc..start].fill(0x90);
        self.code[start..end].copy_from_slice(bytes);
        self.pc = end;
        self.link.statements_placed.push([n, at]);
        for &l in labels_of_asm(self.extra, d) {
            let l = self.resolve(l);
            self.labels[l] = self.labels[l].max(1);
        }
    }
    fn drop_value(&mut self, r: u8) {
        if r == ST0 {
            self.bytes(0xd8dd, 2)
        } else {
            self.release(reg(r))
        }
    }
    fn test(&mut self, n: u32) {
        let d = self.n(n);
        if d.op == AND {
            let (a, b) = (self.low_if(d.ty, d.a), self.low_if(d.ty, d.b));
            let (x, y) = (self.n(a), self.n(b));
            if y.op == CONST && fits32(y.imm()) {
                let c = y.b;
                let in_memory = x.op == VAR && self.var(x.a).reg == NOREG;
                if (x.op == LOAD && x.fl & F_VOL == 0) || in_memory {
                    let mask = if d.ty == I32 {
                        c as u64
                    } else {
                        y.imm() as u64
                    };
                    let at = (c.trailing_zeros() / 8).min(3);
                    if mask >> (at * 8) <= 255 && at < MT_SIZE[x.x as usize] as u32 {
                        let m = if in_memory {
                            mem(self.fp, self.var(x.a).off)
                        } else {
                            self.addr(x.a)
                        };
                        self.rm(0xf6 | IMM8, 0, 0, m.plus(at as i32));
                        self.b((c >> (at * 8)) as u8);
                        return self.release(m);
                    }
                }
                let o = self.operand(a, NONE);
                if c <= 127 && o.k == K_REG {
                    self.rm(0xf6 | BYTE_RM, 0, 0, o);
                    self.b(c as u8);
                } else {
                    self.rm(
                        0xf7 | IMM32,
                        if (c as i32) < 0 { wide(d.ty) } else { 0 },
                        0,
                        o,
                    );
                    self.bytes(c as u64, 4);
                }
                return self.release(o);
            }
            let (l, r) = self.two(a, b, NONE, NONE, false);
            self.rm(0x85, wide(d.ty), l, r);
            self.release(r);
            return self.release(reg(l));
        }
        if d.op == LOAD || (d.op == VAR && self.var(d.a).reg == NOREG) {
            let m = if d.op == LOAD {
                self.addr(d.a)
            } else {
                mem(self.fp, self.var(d.a).off)
            };
            self.alu(7, d.x, m, imm(0));
            return self.release(m);
        }
        let r = self.val(self.low(n), NONE);
        if self.flags_pc != self.pc || self.flags_reg != r | wide(d.ty) << 4 {
            self.rr(0x85, wide(d.ty), r, r);
        }
        self.release(reg(r));
    }
    /// Sets the flags and returns the condition. 20 and 21: equal and not equal, with regard to parity.
    fn compare(&mut self, d: &Node) -> u8 {
        let (x, y) = (self.n(d.a), self.n(d.b));
        if x.ty > I64 {
            return self.compare_float(d);
        }
        let cc = CC[d.x as usize];
        if y.op == CONST && fits32(y.imm()) {
            let c = y.b as i32;
            if c == 0 && d.x <= C_GE && (d.x <= C_NE || !matches!(x.op, AND | LOAD | VAR)) {
                self.test(d.a);
                return [4, 5, 8, 9][d.x as usize];
            }
            let in_memory = x.op == VAR && self.var(x.a).reg == NOREG;
            if x.op == LOAD || in_memory {
                let unsigned = x.x == U8 || x.x == U16;
                let ok = match x.x {
                    I8 => c as i8 as i32 == c && d.x < C_B,
                    U8 => c as u8 as i32 == c,
                    I16 => c as i8 as i32 == c && d.x < C_B,
                    U16 => (0..128).contains(&c),
                    _ => true,
                };
                if ok {
                    let m = if in_memory {
                        mem(self.fp, self.var(x.a).off)
                    } else {
                        self.addr(x.a)
                    };
                    self.alu(7, x.x, m, imm(c));
                    self.release(m);
                    return if unsigned && (C_LT..=C_GT).contains(&d.x) {
                        CC[d.x as usize + 4]
                    } else {
                        cc
                    };
                }
            }
            let l = self.val(self.low(d.a), NONE);
            if c == 0 {
                self.rr(0x85, wide(x.ty), l, l)
            } else {
                self.alu(7, x.ty, reg(l), imm(c))
            }
            self.release(reg(l));
            return cc;
        }
        let (a, b) = (self.low(d.a), self.low(d.b));
        if y.op == VAR && self.var(y.a).reg != NOREG {
            let o = self.operand(a, NONE);
            let o = if o.k == K_IMM {
                reg(self.to_reg(x.ty, o, NONE))
            } else {
                o
            };
            self.alu(7, x.ty, o, reg(self.var(y.a).reg));
            self.release(o);
            return cc;
        }
        let (l, r) = self.two(a, b, NONE, NONE, false);
        self.alu(7, x.ty, reg(l), r);
        self.release(r);
        self.release(reg(l));
        cc
    }
    #[inline(never)]
    fn compare_float(&mut self, d: &Node) -> u8 {
        let cc = d.x & 15;
        let (a, b) = if cc == C_LT || cc == C_LE {
            (d.b, d.a)
        } else {
            (d.a, d.b)
        };
        let ty = self.n(a).ty;
        if ty == F80 {
            self.two_x87(b, a);
            self.bytes(0xd8dd_e9df + ((d.c as u64) << 11), 4);
        } else {
            let (l, r) = self.two(a, b, NONE, NONE, false);
            self.rm(E0F | 0x2e | d.c | if ty == F64 { P66 } else { 0 }, 0, l, r);
            self.release(r);
            self.release(reg(l));
        }
        match cc {
            C_EQ => 20,
            C_NE => 21,
            C_UNORD => 10,
            C_ORD => 11,
            _ => (if cc == C_LT || cc == C_GT { 7 } else { 3 }) ^ (d.x >> 4),
        }
    }
    /// The first below the second on the stack of the x87.
    fn two_x87(&mut self, a: u32, b: u32) {
        self.val(a, NONE);
        let y = self.n(b);
        if y.fl & F_CALL == 0 && y.need() < 2 && self.kept_on_x87 < MOST_KEPT_ON_X87 {
            self.kept_on_x87 += 1;
            self.val(b, NONE);
            self.kept_on_x87 -= 1;
            return;
        }
        let s = self.spill_reg(F80, ST0);
        self.val(b, NONE);
        self.rm(0xdb, 0, 5, s);
        self.bytes(0xc9d9, 2);
    }
    fn branch(&mut self, n: u32, want: bool, l: u32) {
        let d = self.n(n);
        if d.op == CMP {
            let cc = self.compare(d) ^ !want as u8;
            if cc == 20 {
                let s = self.short(10);
                self.jump(4, l);
                self.land(s);
            } else if cc == 21 {
                self.jump(10, l);
                self.jump(5, l);
            } else {
                self.jump(cc, l);
            }
        } else if d.op == COMMA {
            self.effect(d.a);
            self.branch(d.b, want, l);
        } else if d.op == ZEXT || d.op == SEXT {
            self.branch(d.a, want, l);
        } else {
            self.test(n);
            self.jump(4 | want as u8, l);
        }
    }
    fn select(&mut self, d: &Node, hint: u8) -> u8 {
        let c = self.n(d.a);
        let early = c.fl & (F_SIDE | F_CALL) != 0
            || c.need() > 1
            || self.spare(I64) < 4
            || (c.op == CMP && self.n(c.a).ty > I64 && c.x <= C_NE)
            || self.link.may_end_in_arm(d, self.nodes, self.extra);
        let y = self.n(d.c);
        let in_place = y.op == VAR && self.var(y.a).reg == hint;
        if early {
            // Short of registers, a branch does.
            let is_false = if c.op == CMP && !(self.n(c.a).ty > I64 && c.x <= C_NE) {
                self.compare(c) ^ 1
            } else {
                self.test(d.a);
                4
            };
            let other = self.jump_over(is_false, d.b);
            let r = self.dst(d.ty, hint);
            self.release(reg(r));
            self.into(d.b, r);
            if in_place {
                self.land_behind(d.b, other);
                return r;
            }
            self.release(reg(r));
            let done = self.jump_over(16, d.c);
            self.land_behind(d.b, other);
            self.into(d.c, r);
            self.land_behind(d.c, done);
            return r;
        }
        let r = if in_place {
            hint
        } else {
            self.own(d.c, if self.is_temp(hint) { hint } else { NONE })
        };
        let o = self.val(d.b, NONE);
        let cc = if c.op == CMP {
            self.compare(c)
        } else {
            self.test(d.a);
            5
        };
        self.rm(E0F | 0x40 | cc as u32, wide(d.ty), r, reg(o));
        self.release(reg(o));
        r
    }
    #[inline(never)]
    fn val_rare(&mut self, n: u32, d: &Node, hint: u8) -> u8 {
        if d.ty == F80 || (matches!(d.op, F2I | F2U | F2F) && self.n(d.a).ty == F80) {
            return self.x87(d, hint);
        }
        let temp = if self.is_temp(hint) { hint } else { NONE };
        match d.op {
            DIV..=UMOD | MULHI | UMULHI if d.ty <= I64 => self.divide(d, hint),
            ADD | SUB | MUL | DIV => {
                let (mut a, mut b) = (d.a, d.b);
                let (x, y) = (self.n(a), self.n(b));
                if (d.op == ADD || d.op == MUL)
                    && ((y.op == VAR && self.var(y.a).reg == hint)
                        || (Self::is_leaf(x)
                            && !Self::is_leaf(y)
                            && !(x.op == VAR && self.var(x.a).reg == hint)))
                {
                    std::mem::swap(&mut a, &mut b);
                }
                let (mut l, r) = self.two(a, b, hint, NONE, false);
                if !self.is_temp(l) && l != hint {
                    let t = self.dst(d.ty, if r.uses(hint) { NONE } else { hint });
                    self.mov(d.ty, t, l);
                    l = t;
                }
                self.rm(
                    sse(d.ty)
                        | match d.op {
                            ADD => 0x58,
                            SUB => 0x5c,
                            MUL => 0x59,
                            _ => 0x5e,
                        },
                    0,
                    l,
                    r,
                );
                self.release(r);
                l
            }
            FCONST => {
                let r = self.dst(d.ty, hint);
                if d.imm() == 0 {
                    let bits = if d.ty > V128 { BITS_256 } else { 0 };
                    self.rm(bits | E0F | 0x57, 0, r, reg(r));
                } else if d.ty == V512 {
                    self.move_512_bits(b"=r vpternlogd $255,%0,%0,%0", r, reg(r));
                } else if d.ty == V256 {
                    // vcmptrueps, since AVX has no integers of this width
                    self.rm(BITS_256 | E0F | 0x57, 0, r, reg(r));
                    let [a, b, c] = prefix_of_vex(BITS_256 | 0x57, r >> 3 & 1 | r >> 1 & 4, r);
                    self.bytes(
                        u64::from_le_bytes([a, b, c, 0xc2, 0xc0 | ((r & 7) * 9), 15, 0, 0]),
                        6,
                    );
                } else if d.ty == V128 {
                    self.rm(P66 | E0F | 0x76, 0, r, reg(r));
                } else {
                    let m = self.constant(d);
                    self.load(d.ty, r, m);
                }
                r
            }
            POSTSET => {
                let v = *self.var(d.a);
                let r = if v.reg != NOREG {
                    let r = self.dst(d.ty, if hint == v.reg { NONE } else { hint });
                    self.mov(d.ty, r, v.reg);
                    r
                } else {
                    self.load_any(d.x, hint, mem(self.fp, v.off))
                };
                self.set_var(d, false, NONE);
                r
            }
            RMW => {
                let Access { m, v } = self.addr_val(d.a, d.b, NONE);
                let post = d.fl & F_POST != 0;
                let code = alu_code(d.c as u8);
                if self.spare(I64) == 0 || m.uses(hint) || v.uses(hint) || !post {
                    // Through the scratch register, to be safe from all that is still to be read.
                    if !post {
                        self.alu(code, d.x, m, v);
                        self.release(m);
                        self.release(v);
                        return self.load_any(d.x, hint, m);
                    }
                    self.load(d.x, R11, m);
                    self.alu(code, d.x, m, v);
                    self.release(m);
                    self.release(v);
                    let r = self.dst(d.ty, hint);
                    self.mov(d.ty, r, R11);
                    return r;
                }
                let r = self.load_any(d.x, hint, m);
                self.alu(code, d.x, m, v);
                self.release(m);
                self.release(v);
                r
            }
            SELECT => self.select(d, hint),
            NEG | NOT if d.ty <= I64 => {
                let r = self.own(d.a, hint);
                self.rr(0xf7, wide(d.ty), if d.op == NEG { 3 } else { 2 }, r);
                r
            }
            NEG | FABS => {
                let r = self.own(d.a, hint);
                let m = self.masks
                    + if d.op == NEG { 0 } else { 32 }
                    + if d.ty == F32 { 0 } else { 16 };
                self.rm(
                    E0F | if d.op == NEG { 0x57 } else { 0x54 },
                    0,
                    r,
                    mem(RIP, m as i32),
                );
                r
            }
            SQRT | F2F | I2F | F2I | CLZ | CTZ | POPCNT | BITCAST => {
                let from = self.n(d.a).ty;
                let o = if d.op == BITCAST || self.n(d.a).op == CONST {
                    reg(self.val(d.a, NONE))
                } else {
                    self.operand(d.a, NONE)
                };
                self.release(o);
                let r = self.dst(d.ty, hint);
                match d.op {
                    SQRT => self.rm(sse(d.ty) | 0x51, 0, r, o),
                    F2F => self.rm(sse(from) | 0x5a, 0, r, o),
                    I2F => {
                        self.rm(E0F | 0x57, 0, r, reg(r));
                        self.rm(sse(d.ty) | 0x2a, wide(from), r, o);
                    }
                    F2I => self.rm(sse(from) | 0x2c, wide(d.ty), r, o),
                    CLZ => {
                        self.rm(E0F | 0xbd, wide(from), r, o);
                        self.alu(6, I32, reg(r), imm(if from == I64 { 63 } else { 31 }));
                    }
                    CTZ => self.rm(PF3 | E0F | 0xbc, wide(from), r, o),
                    POPCNT => self.rm(PF3 | E0F | 0xb8, wide(from), r, o),
                    _ if d.ty <= I64 => self.rm(P66 | E0F | 0x7e, wide(d.ty), o.base, reg(r)),
                    _ => self.rm(P66 | E0F | 0x6e, wide(from), r, o),
                }
                r
            }
            BSWAP => {
                let r = self.own(d.a, hint);
                if d.x == U16 {
                    self.rm(P66 | 0xc1, 0, 0, reg(r));
                    self.b(8);
                } else {
                    let rex = wide(d.ty) | r >> 3;
                    if rex != 0 {
                        self.b(0x40 | rex);
                    }
                    self.bytes(0xc80f | ((r & 7) as u64) << 8, 2);
                }
                r
            }
            U2F => {
                let s = self.own(d.a, NONE);
                let r = self.dst(d.ty, hint);
                self.rm(E0F | 0x57, 0, r, reg(r));
                self.rr(0x85, W, s, s);
                let big = self.short(8);
                self.rm(sse(d.ty) | 0x2a, W, r, reg(s));
                let done = self.short(16);
                self.land(big);
                self.mov(I64, R11, s);
                self.shift_imm(5, I64, R11, 1);
                self.alu(4, I32, reg(s), imm(1));
                self.alu(1, I64, reg(R11), reg(s));
                self.rm(sse(d.ty) | 0x2a, W, r, reg(R11));
                self.rm(sse(d.ty) | 0x58, 0, r, reg(r));
                self.land(done);
                self.release(reg(s));
                r
            }
            F2U => {
                let from = self.n(d.a).ty;
                let s = self.val(d.a, NONE);
                let r = self.dst(I64, hint);
                let limit = mem(RIP, (self.masks + if from == F32 { 64 } else { 72 }) as i32);
                self.rm(E0F | 0x2e | if from == F64 { P66 } else { 0 }, 0, s, limit);
                let large = self.short(3);
                self.rm(sse(from) | 0x2c, W, r, reg(s));
                let done = self.short(16);
                self.land(large);
                self.mov(from, self.rules.scratch, s);
                self.rm(sse(from) | 0x5c, 0, self.rules.scratch, limit);
                self.rm(sse(from) | 0x2c, W, r, reg(self.rules.scratch));
                self.rm(E0F | 0xba, W, 7, reg(r));
                self.b(63);
                self.land(done);
                self.release(reg(s));
                r
            }
            LABELADDR => {
                let r = self.dst(I64, hint);
                self.lea(W, r, mem(RIP, 0));
                self.addresses.push([self.here() - 4, d.a]);
                r
            }
            ALLOCA => {
                let r = self.own(d.a, NONE);
                self.alu(0, I64, reg(r), imm(15));
                self.alu(4, I64, reg(r), imm(-16));
                if self.rules.follows_microsoft {
                    self.mov(I64, R11, RSP);
                    self.alu(5, I64, reg(R11), reg(r));
                    self.lower_stack_pointer_to_r11();
                } else {
                    self.alu(5, I64, reg(RSP), reg(r));
                }
                self.lea(W, r, mem(RSP, self.out));
                r
            }
            FRAMEADDR if matches!(d.x, ESTABLISHER_FRAME | FRAME_FOR_HANDLER) => {
                let r = self.dst(I64, hint);
                self.lea(W, r, mem(RBP, -self.bytes_saved()));
                r
            }
            SPSAVE if d.x == ABOVE_ARGUMENTS => {
                let r = self.dst(I64, hint);
                self.lea(W, r, mem(RSP, self.out));
                r
            }
            SPSAVE | FRAMEADDR => {
                let r = self.dst(I64, hint);
                self.mov(I64, r, if d.op == SPSAVE { RSP } else { RBP });
                r
            }
            ASM => self.val(d.a, hint),
            INSN => self.instruction(d, hint),
            ATOMIC | CMPXCHG => self.atomic(d, temp),
            NOP => NONE,
            _ => {
                self.effect(n);
                NONE
            }
        }
    }
    /// `near` is the operand that may lie near the code.
    fn put_together(&mut self, pattern: u32, bound: &[Bound], near: Op) {
        let manner = Manner {
            has_vex: self.has_vex,
            scratch_vector: self.rules.scratch,
            scratch_integer: R11,
        };
        match self.link.encode(pattern, bound, manner) {
            Ok((bytes, distances)) => {
                let distance_at = distances.first().copied();
                let (start, end) = (self.pc, self.pc + bytes.len());
                if end > self.code.len() {
                    self.code.resize(end + (1 << 14), 0);
                }
                self.code[start..end].copy_from_slice(bytes);
                self.pc = end;
                if let Some(distance_at) = distance_at {
                    let distance = (near.disp as u32).wrapping_sub(self.here());
                    let place = chunk_mut(&mut self.code, start + distance_at as usize);
                    *place = (distance.wrapping_add(u32::from_le_bytes(*place))).to_le_bytes();
                    self.note_distance(self.origin + start as u32 + distance_at as u32, near);
                }
            }
            Err(error) => self.link.fail(error.message),
        }
    }
    /// Where an instruction can read the value without a register.
    fn place_to_read(&mut self, x: &Node) -> Option<Op> {
        match x.op {
            LOAD if x.fl & F_VOL == 0 && (x.c == ALIGNED || self.has_vex || x.x != V128) => {
                (x.x >= I32).then(|| self.addr(x.a))
            }
            VAR if self.var(x.a).reg == NOREG && x.x >= I32 => {
                let v = self.var(x.a);
                (self.has_vex || x.x != V128 || (self.fp == RBP && v.off % 16 == 0))
                    .then(|| mem(self.fp, v.off))
            }
            _ => None,
        }
    }
    #[inline(never)]
    fn instruction(&mut self, d: &Node, hint: u8) -> u8 {
        let (p, count) = (self.link.patterns.at(d.a), d.c as usize);
        if p.effects & P_KEEPS_BITS != 0 {
            return self.val(self.x(d.b), hint);
        }
        let mut at = [imm(0); MOST_OPERANDS_OF_INSN];
        let (mut types, mut hows) = ([0; MOST_OPERANDS_OF_INSN], [0; MOST_OPERANDS_OF_INSN]);
        let mut kept = [None; MOST_OPERANDS_OF_INSN];
        let (mut is_tied, mut is_apart) = (false, false);
        for i in operands_in_order(self.nodes, self.extra, d) {
            let n = self.x(d.b + i as u32);
            let (x, how) = (self.n(n), self.link.patterns.how(p, p.results + i as u32));
            let continues = how & H_CONTINUES != 0 && !(how & H_UNLESS_VEX != 0 && self.has_vex);
            is_tied |= continues;
            is_apart |= how & H_APART != 0;
            (types[i], hows[i]) = (x.ty, how);
            if how & H_NUMBER != 0 && x.op == CONST {
                at[i] = imm(x.b as i32);
                continue;
            } else if how & (H_NUMBER | H_OR_REGISTER) == H_NUMBER {
                self.link.fail(HAS_TO_BE_CONSTANT.into());
                return NONE;
            }
            for j in 0..count {
                let o = at[j];
                if !(self.is_temp(o.base) || self.is_temp(o.index)) || kept[j].is_some() {
                    continue;
                }
                if !self.crowds(x) {
                    at[j] = if self.spare(I64) == 0 {
                        self.collapse(o)
                    } else {
                        o
                    };
                } else if o.k == K_REG {
                    kept[j] = Some(self.spill_reg(types[j], o.base));
                } else if hows[j] & H_MEMORY != 0 {
                    self.lea(W, R11, o);
                    self.release(o);
                    kept[j] = Some(self.spill_reg(I64, R11));
                } else {
                    self.release(o);
                    let r = self.load_any(types[j], NONE, o);
                    kept[j] = Some(self.spill_reg(types[j], r));
                }
            }
            at[i] = if how & H_MEMORY != 0 {
                let m = self.addr(n);
                if m.base == RIP {
                    let r = self.alloc(I64);
                    self.lea(W, r, m);
                    mem(r, 0)
                } else {
                    m
                }
            } else if how & H_OR_MEMORY != 0
                && let Some(m) = self.place_to_read(x)
            {
                m
            } else {
                let is_wanted = continues && self.is_temp(hint);
                reg(self.val(n, if is_wanted { hint } else { NONE }))
            };
        }
        for (i, s) in kept.into_iter().enumerate() {
            if let Some(s) = s {
                let r = self.load_any(types[i], NONE, s);
                at[i] = if hows[i] & H_MEMORY != 0 {
                    mem(r, 0)
                } else {
                    reg(r)
                };
            }
        }
        let may_be_lost = |o: Op| o.k == K_REG && (self.is_temp(o.base) || o.base == hint);
        if is_tied && p.effects & P_COMMUTES != 0 && !may_be_lost(at[0]) && may_be_lost(at[1]) {
            at.swap(0, 1);
        }
        let others = is_tied as usize..count;
        let is_read = at[others.clone()].iter().any(|it| it.uses(hint));
        let (mut r, if_unused) = (NONE, if is_read { NONE } else { hint });
        if is_tied {
            r = at[0].base;
            if !self.is_temp(r) && r != if is_apart { if_unused } else { hint } {
                r = self.dst(d.ty, if_unused);
                self.mov(types[0], r, at[0].base);
                at[0] = reg(r);
            }
        } else if p.results != 0 && (is_apart || self.link.patterns.how(p, 0) & H_APART != 0) {
            r = self.dst(d.ty, if_unused);
        }
        at[others].iter().for_each(|&it| self.release(it));
        if p.results != 0 && r == NONE {
            r = self.dst(d.ty, hint);
        }
        let mut all = [bound(reg(r), d.ty); 1 + MOST_OPERANDS_OF_INSN];
        for i in 0..count {
            all[1 + i] = bound(at[i], types[i]);
        }
        let near = at.into_iter().find(|it| it.base == RIP);
        let all = &all[1 - p.results as usize..1 + count];
        self.put_together(d.a, all, near.unwrap_or(at[0]));
        r
    }
    /// What may have been compiled without VEX is about to run.
    #[inline(always)]
    fn clear_upper_halves(&mut self) {
        if self.avoids_sse != 0 {
            self.bytes(0x77f8c5, 3);
        }
    }
    #[cold]
    fn atomic(&mut self, d: &Node, hint: u8) -> u8 {
        let size = |opc: u32| {
            if d.x <= U8 {
                (opc - 1) | BYTE_REG
            } else if d.x < I32 {
                opc | P66
            } else {
                opc
            }
        };
        let w = wide(d.ty);
        let op = d.c as u8;
        let Access { m, v } = self.addr_val(d.a, d.b, NONE);
        let m = self.collapse(m);
        if d.op == ATOMIC && matches!(op, NOP | ADD | SUB) {
            self.load_op(d.ty, R11, v);
            if op == SUB {
                self.rr(0xf7, w, 3, R11);
            }
            if op != NOP {
                self.b(0xf0);
            }
            self.rm(size(if op == NOP { 0x87 } else { E0F | 0xc1 }), w, R11, m);
            self.release(m);
            self.release(v);
            let r = self.dst(d.ty, hint);
            self.load(d.x, r, reg(R11));
            return r;
        }
        // The address and the operand go to memory, so that three registers do.
        self.lea(W, R11, m);
        let (p, q, a, c) = (self.slot(8), self.slot(8), self.slot(8), self.slot(8));
        self.store(I64, p, reg(R11));
        self.store(I64, q, v);
        self.release(m);
        self.release(v);
        let new = if d.op == CMPXCHG {
            self.val(d.c, NONE)
        } else {
            RAX
        };
        self.store(I64, a, reg(RAX));
        self.store(I64, c, reg(RCX));
        self.mov(I64, R11, new);
        if d.op == CMPXCHG {
            self.release(reg(new));
        }
        self.load(I64, RCX, p);
        if d.op == CMPXCHG {
            self.load(I64, RAX, q);
            self.b(0xf0);
            self.rm(size(E0F | 0xb1), w, R11, mem(RCX, 0));
        } else {
            self.load(d.x, RAX, mem(RCX, 0));
            let top = self.pc;
            self.mov(I64, R11, RAX);
            self.alu(alu_code(op), d.ty, reg(R11), q);
            self.b(0xf0);
            self.rm(size(E0F | 0xb1), w, R11, mem(RCX, 0));
            let back = top.wrapping_sub(self.pc + 2);
            self.bytes(0x75 | (back as u8 as u64) << 8, 2);
        }
        self.load(d.x, R11, reg(RAX));
        self.load(I64, RAX, a);
        self.load(I64, RCX, c);
        let r = self.dst(d.ty, hint);
        self.mov(I64, r, R11);
        r
    }
    #[inline(never)]
    #[cold]
    fn x87(&mut self, d: &Node, hint: u8) -> u8 {
        match d.op {
            FCONST => {
                let at = self.link.literal(&d.imm().to_le_bytes(), 8);
                self.rm(0xdd, 0, 0, mem(RIP, at as i32));
            }
            ADD | SUB | MUL | DIV => {
                self.two_x87(d.a, d.b);
                self.bytes(
                    0xde | match d.op {
                        ADD => 0xc1,
                        SUB => 0xe9,
                        MUL => 0xc9,
                        _ => 0xf9,
                    } << 8,
                    2,
                );
            }
            NEG | FABS | SQRT => {
                self.val(d.a, NONE);
                self.bytes(
                    0xd9 | match d.op {
                        NEG => 0xe0,
                        FABS => 0xe1,
                        _ => 0xfa,
                    } << 8,
                    2,
                );
            }
            F2F if d.ty == F80 => {
                let from = self.n(d.a).ty;
                let r = self.val(d.a, NONE);
                let s = self.spill_reg(from, r);
                self.rm(if from == F32 { 0xd9 } else { 0xdd }, 0, 0, s);
            }
            I2F | U2F => {
                let from = self.n(d.a).ty;
                let r = self.val(d.a, NONE);
                let s = self.spill_reg(from, r);
                if from == I32 {
                    self.rm(0xdb, 0, 0, s)
                } else {
                    self.rm(0xdf, 0, 5, s)
                }
                if d.op == U2F {
                    self.alu(7, I64, s, imm(0));
                    let done = self.short(9);
                    self.rm(0xd8, 0, 0, mem(RIP, self.masks as i32 + 68));
                    self.land(done);
                }
            }
            F2F | F2I | F2U => {
                self.val(d.a, NONE);
                let s = self.slot(8);
                if d.op == F2U {
                    self.rm(0xd9, 0, 0, mem(RIP, self.masks as i32 + 64));
                    self.rr(0x31, 0, R11, R11);
                    self.bytes(0xe9db, 2);
                    let small = self.short(7);
                    self.bytes(0xe9dc, 2);
                    self.mov_imm(R11, i64::MIN, I64, true);
                    self.land(small);
                    self.bytes(0xd8dd, 2);
                }
                let (opc, code) = match d.ty {
                    F32 => (0xd9, 3),
                    F64 => (0xdd, 3),
                    I32 => (0xdb, 1),
                    _ => (0xdd, 1),
                };
                self.rm(opc, 0, code, s);
                let r = self.load_any(d.ty, hint, s);
                if d.op == F2U {
                    self.alu(6, I64, reg(r), reg(R11));
                }
                return r;
            }
            POSTSET => {
                self.rm(0xdb, 0, 5, mem(self.fp, self.var(d.a).off));
                self.set_var(d, false, NONE);
            }
            _ => {
                self.val(d.a, NONE);
            }
        }
        ST0
    }
    fn call_symbol(&mut self, g: u32) {
        self.go_to_symbol(g, false);
    }
    fn go_to_symbol(&mut self, g: u32, leaves: bool) {
        let (l, opcode) = (&mut *self.link, 0xe8 | leaves as u64);
        if l.runs_here() {
            let slot = l.call_slot(g);
            return self.rm(0xff, 0, 2 << leaves as u8, mem(RIP, slot as i32));
        }
        let s = &l.syms[g];
        if s.fl & G_DEFINED != 0 && s.addr != 0 {
            let to = (s.addr - l.base) as u32;
            self.bytes(opcode | (to.wrapping_sub(self.here() + 5) as u64) << 8, 5);
            self.note_distance(self.here() - 4, mem(RIP, to as i32));
        } else {
            self.bytes(opcode, 5);
            self.await_symbol(g);
        }
    }
    /// Two addresses, in the registers of the first two arguments.
    fn pass_pair(&mut self, a: u32, b: u32) {
        let (first, second) = (self.rules.arguments[0], self.rules.arguments[1]);
        let (l, r) = self.two(a, b, first, second, true);
        self.mov(I64, R11, r.base);
        if l != first {
            self.mov(I64, first, l);
        }
        self.mov(I64, second, R11);
        self.release(r);
        self.release(reg(l));
    }
    fn move_bytes(&mut self, to: Op, from: Option<Op>, size: i32, fill: u8) {
        let (mut at, pattern) = (0, fill as u64 * 0x0101_0101_0101_0101);
        let step = if size >= 16
            && fill == 0
            && !(size <= 32 && from.is_some_and(|f| f.base == self.fp))
        {
            16
        } else if size >= 8 {
            8
        } else if size >= 4 {
            4
        } else if size >= 2 {
            2
        } else {
            1
        };
        if let (Some(f), 16, 8) = (from, size, step) {
            // This may be a `memmove`.
            self.load(I64, R11, f);
            self.load(F64, self.rules.scratch, f.plus(8));
            self.store(I64, to, reg(R11));
            return self.store(F64, to.plus(8), reg(self.rules.scratch));
        }
        if from.is_none() {
            if step == 16 {
                self.rm(E0F | 0x57, 0, self.rules.scratch, reg(self.rules.scratch))
            } else if fill != 0 {
                self.mov_imm(R11, pattern as i64, I64, false)
            }
        }
        while at < size {
            // The tail takes a narrower move if one fits exactly, or else overlaps what has been moved.
            let left = size - at;
            let n = if left >= step {
                step
            } else if left.count_ones() == 1 {
                left
            } else {
                left.max(1).ilog2().min(3) as i32 + 1
            };
            let n = if left >= step || left.count_ones() == 1 {
                n
            } else {
                (1 << n).min(step)
            };
            let o = at.min(size - n);
            if n == 16 {
                if let Some(f) = from {
                    self.rm(E0F | 0x10, 0, self.rules.scratch, f.plus(o));
                }
                self.rm(E0F | 0x11, 0, self.rules.scratch, to.plus(o));
            } else {
                let mt = [U8, U16, 0, I32, 0, 0, 0, I64][n as usize - 1];
                if let Some(f) = from {
                    self.load(mt, R11, f.plus(o));
                }
                self.store(
                    mt,
                    to.plus(o),
                    if from.is_none() && fill == 0 {
                        imm(0)
                    } else {
                        reg(R11)
                    },
                );
            }
            at = o + n;
        }
    }
    fn copy(&mut self, d: &Node) {
        if self.n(d.a).op == LADDR && self.var(self.n(d.a).a).fl & V_SAME != 0 {
            return;
        }
        if d.c > MOST_COPIED_IN_PLACE {
            self.pass_pair(d.a, d.b);
            self.mov_imm(self.rules.arguments[2], d.c as i64, I32, false);
            let g = self.link.global(b"memcpy", true);
            self.clear_upper_halves();
            return self.call_symbol(g);
        }
        let (x, y) = (self.n(d.a), self.n(d.b));
        let (to, from);
        if x.op == LADDR || (y.fl & F_CALL != 0 && Self::is_leaf(x)) {
            from = self.addr(d.b);
            to = self.addr(d.a);
        } else if (x.fl | y.fl) & F_CALL == 0
            && self.spare(I64) >= 4 + x.need().max(y.need()) as u32
            || y.op == LADDR
        {
            to = self.addr(d.a);
            from = self.addr(d.b);
        } else {
            let (l, r) = self.two(d.a, d.b, NONE, NONE, true);
            (to, from) = (mem(l, 0), mem(r.base, 0));
        }
        self.move_bytes(to, Some(from), d.c as i32, 0);
        self.release(to);
        self.release(from);
    }
    fn zero(&mut self, d: &Node) {
        if d.c > MOST_FILLED_IN_PLACE {
            let arguments = self.rules.arguments;
            self.into(d.a, arguments[0]);
            self.release(reg(arguments[0]));
            self.mov_imm(arguments[1], 0, I32, false);
            self.mov_imm(arguments[2], d.c as i64, I32, false);
            let g = self.link.global(b"memset", true);
            self.clear_upper_halves();
            return self.call_symbol(g);
        }
        let m = self.addr(d.a);
        self.move_bytes(m, None, d.c as i32, d.b as u8);
        self.release(m);
    }
    #[inline(never)]
    fn pass_on_stack(&mut self, n: u32, place: u32, kept: i32) {
        let to = mem(RSP, (place & A_OFFSET) as i32);
        let d = self.n(n);
        if place >= A_COPY {
            let size = self.n(d.b).b as i32;
            let from = if kept != 0 {
                mem(self.load_any(I64, NONE, mem(self.fp, kept)), 0)
            } else {
                self.addr(d.a)
            };
            if size <= 64 {
                self.move_bytes(to, Some(from), size, 0);
            } else {
                self.lea(W, RSI, from);
                self.lea(W, RDI, to);
                self.mov_imm(RCX, size as i64, I32, false);
                self.bytes(0xa4f3, 2);
            }
            return self.release(from);
        }
        let v = if kept != 0 {
            reg(self.load_any(d.ty, NONE, mem(self.fp, kept)))
        } else {
            self.reg_or_imm(n, NONE)
        };
        self.store_any(d.ty, to, v, false);
        self.release(v);
    }
    /// Whether less than two registers of a kind are left once the arguments are in theirs.
    fn is_tight_with_arguments(&self, first: u32, count: u32) -> bool {
        let places = (0..count).map(|i| self.x(first + i * 2 + 1));
        let taken = (places.filter(|&it| it < A_STACK))
            .fold(0, |all: u64, it| all | 1 << self.rules.register_of(it));
        let left = self.free & !taken;
        (left & 0xffff).count_ones() < 2 || (left >> 16).count_ones() < 2
    }
    fn call(&mut self, d: &Node) -> u8 {
        let (first, count) = (d.b + 4, d.c);
        let (mut calls, mut heavy) = (0, false);
        for i in 0..count {
            let fl = self.n(self.x(first + i * 2)).fl;
            calls += (fl & F_CALL) as u32;
            heavy |= fl >= 0x20;
        }
        let direct = d.x & CALL_DIRECT != 0;
        let on_stack = self.x(d.b) > self.rules.bytes_of_home;
        let is_tight = count >= 4 && self.is_tight_with_arguments(first, count);
        let mut target = None;
        let most = if is_tight { 0x10 } else { 0x20 };
        if !direct && (self.n(d.a).fl & F_CALL != 0 || self.n(d.a).fl >= most) {
            let r = self.val(d.a, NONE);
            target = Some(self.spill_reg(I64, r));
        }
        if calls == 0 && !heavy && !on_stack && !is_tight {
            for i in 0..count {
                let n = self.low(self.x(first + i * 2));
                self.into(n, self.rules.register_of(self.x(first + i * 2 + 1)));
            }
        } else {
            let base = self.order.n();
            for i in 0..count {
                let (n, place) = (self.x(first + i * 2), self.x(first + i * 2 + 1));
                let x = self.n(n);
                let mut kept = 0;
                if x.fl & F_CALL != 0 {
                    calls -= 1;
                    if calls == 0 && !on_stack {
                        self.into(n, self.rules.register_of(place));
                        kept = 1;
                    } else {
                        let r = self.val(if x.op == OPAQUE { x.a } else { n }, NONE);
                        kept = self.spill_reg(x.ty, r).disp;
                    }
                } else if is_tight && place < A_STACK && x.fl >= 0x10 {
                    let r = self.val(n, NONE);
                    kept = self.spill_reg(x.ty, r).disp;
                }
                self.order.push(kept as u32 as u64);
            }
            for pass in 0..3 {
                for i in 0..count {
                    let (n, place, kept) = (
                        self.x(first + i * 2),
                        self.x(first + i * 2 + 1),
                        self.order[base + i] as i32,
                    );
                    let x = self.n(n);
                    if place >= A_STACK {
                        if pass == 0 {
                            self.pass_on_stack(n, place, kept);
                        }
                    } else if kept == 0 && pass == 2 - (x.fl >= 0x20) as u32 {
                        self.into(self.low(n), self.rules.register_of(place));
                    } else if kept < 0 && pass == 2 {
                        self.load_any(x.ty, self.rules.register_of(place), mem(self.fp, kept));
                    }
                }
            }
            self.order.truncate(base);
        }
        if !direct && target.is_none() {
            if d.x & CALL_VARARG != 0 {
                let r = self.val(d.a, NONE);
                self.mov(I64, R11, r);
                target = Some(reg(R11));
            } else {
                target = Some(self.operand(d.a, NONE));
            }
        }
        if d.x & CALL_VARARG != 0 {
            self.mov_imm(RAX, self.x(d.b + 1) as i64, I32, false);
        }
        let is_wide =
            |i| self.x(first + i * 2 + 1) < A_STACK && self.n(self.x(first + i * 2)).ty > V128;
        if self.widest != 0 && !(0..count).any(is_wide) {
            self.clear_upper_halves();
        }
        if d.x & CALL_TAIL != 0 {
            return self.leave_by_call(d, target);
        }
        match target {
            Some(o) if o.k == K_IMM => {
                self.load_op(I64, R11, o);
                self.rm(0xff, 0, 2, reg(R11));
            }
            Some(o) => self.rm(0xff, 0, 2, o),
            None => self.call_symbol(d.a),
        }
        self.free = self.pool;
        if d.x & CALL_NORETURN != 0 {
            self.live = false;
        }
        if self.rules.follows_microsoft && d.x & CALL_MULTI != 0 && self.x(d.b + 3) & 15 == 5 {
            // movq rax, xmm0; pextrq rdx, xmm0, 1
            self.bytes(0xc0_7e0f_4866, 5);
            self.bytes(0x01_c216_3a0f_4866, 7);
        }
        if d.x & CALL_PAIR != 0 {
            let (abi, mut gpr, mut fpr) = (self.x(d.b + 3), RAX, XMM0);
            for (off, mt) in parts(abi as u8) {
                let from = if mt == I64 {
                    std::mem::replace(&mut gpr, RDX)
                } else {
                    std::mem::replace(&mut fpr, XMM0 + 1)
                };
                let v = if off == 0 { self.x(d.b + 2) } else { abi >> 8 };
                self.put(*self.var(v), from);
            }
            return NONE;
        }
        if d.x & CALL_MULTI != 0 {
            let (m, abi) = (
                mem(self.fp, self.var(self.x(d.b + 2)).off),
                self.x(d.b + 3) as u8,
            );
            if abi >= ABI_X87 {
                for i in 0..=abi - ABI_X87 {
                    self.rm(0xdb, 0, 7, m.plus(i as i32 * 16));
                }
                return NONE;
            }
            let (mut gpr, mut fpr) = (RAX, XMM0);
            for (off, mt) in parts(abi) {
                let from = if mt == I64 {
                    std::mem::replace(&mut gpr, RDX)
                } else {
                    std::mem::replace(&mut fpr, XMM0 + 1)
                };
                self.store(mt, m.plus(off as i32), reg(from));
            }
            return NONE;
        }
        self.result_of_call(d.ty)
    }
    fn result_of_call(&mut self, ty: u8) -> u8 {
        let r = match ty {
            I32 | I64 => RAX,
            F80 => return ST0,
            VOID => return NONE,
            _ => XMM0,
        };
        self.take(r);
        r
    }
    /// The arguments are where they are for a call.
    fn leave_by_call(&mut self, d: &Node, target: Option<Op>) -> u8 {
        if let Some(o) = target {
            self.load_op(I64, R11, o);
        }
        for at in (self.rules.bytes_of_home as i32..self.x(d.b) as i32).step_by(8) {
            self.load(F64, self.rules.scratch, mem(RSP, at));
            self.store(F64, mem(RBP, 16 + at), reg(self.rules.scratch));
        }
        self.take_down_frame();
        match target {
            // The unwinder of Windows takes REX.W for the mark of a jump that leaves the function.
            Some(_) => self.rm(0xff, W, 4, reg(R11)),
            None => self.go_to_symbol(d.a, true),
        }
        (self.free, self.live) = (self.pool, false);
        self.result_of_call(d.ty)
    }

    // ---- statements
    /// Eight bytes from a register of either kind, or a vector.
    fn put(&mut self, v: Var, from: u8) {
        if v.reg == NOREG {
            self.store(
                if from < XMM0 { I64 } else { v.mt.max(F64) },
                mem(self.fp, v.off),
                reg(from),
            );
        } else if (v.reg < XMM0) == (from < XMM0) {
            self.mov(v.mt, v.reg, from);
        } else {
            self.rm(P66 | E0F | 0x7e, W, from, reg(v.reg));
        }
    }
    fn case(&self, at: u32, i: u32) -> (i64, i64, u32) {
        case(self.extra, at, i)
    }
    fn compare_with(&mut self, ty: u8, r: u8, v: i64) {
        if ty == I32 || fits32(v) {
            self.alu(7, ty, reg(r), imm(v as i32));
        } else {
            self.mov_imm(R11, v, I64, false);
            self.alu(7, ty, reg(r), reg(R11));
        }
    }
    fn cases(&mut self, s: &Stmt, ty: u8, r: u8, a: u32, b: u32) {
        let at = s.b + 1;
        let n = b - a;
        let (below, above) = if s.x != 0 { (2, 7) } else { (12, 15) };
        if n >= 4 {
            let (lo, hi) = (self.case(at, a).0, self.case(at, b - 1).1);
            let range = hi.wrapping_sub(lo) as u64;
            if range < n as u64 * 4 + 8 && (ty == I32 || fits32(lo.wrapping_neg())) {
                let t = self.alloc(I64);
                if lo == 0 {
                    self.mov(ty, t, r)
                } else {
                    self.lea(wide(ty), t, mem(r, (lo as i32).wrapping_neg()))
                }
                self.alu(7, ty, reg(t), imm(range as i32));
                self.jump(7, s.c);
                self.lea(W, R11, mem(RIP, 0));
                self.tables.push([self.here() - 4, at, a, b, s.c]);
                self.rm(
                    0x63,
                    W,
                    t,
                    Op {
                        k: K_MEM,
                        base: R11,
                        index: t,
                        scale: 2,
                        disp: 0,
                    },
                );
                self.alu(0, I64, reg(t), reg(R11));
                self.rm(0xff, 0, 4, reg(t));
                self.release(reg(t));
                for i in a..b {
                    let l = self.resolve(self.case(at, i).2);
                    self.labels[l] = self.labels[l].max(1);
                }
                return;
            }
            let mid = a + n / 2;
            self.compare_with(ty, r, self.case(at, mid).0);
            self.bytes(0x800f | ((below ^ 1) as u64) << 8, 6);
            let upper = self.here() - 4;
            self.cases(s, ty, r, a, mid);
            self.patch(upper, self.here());
            return self.cases(s, ty, r, mid, b);
        }
        for i in a..b {
            let (lo, hi, l) = self.case(at, i);
            self.compare_with(ty, r, lo);
            if lo == hi {
                self.jump(4, l);
            } else {
                self.jump(below, s.c);
                self.compare_with(ty, r, hi);
                self.jump(above ^ 1, l);
            }
        }
        self.jump(16, s.c);
    }
    /// `test [rsp], eax; sub rsp, 4096; cmp rsp, r11; ja` to the test, then `mov rsp, r11; test [rsp], eax`
    #[cold]
    fn lower_stack_pointer_to_r11(&mut self) {
        self.bytes(0x1000_ec81_4824_0485, 8);
        self.bytes(0xf1_77dc_394c_0000, 7);
        self.bytes(0x2404_85dc_894c, 6);
    }
    fn bytes_saved(&self) -> i32 {
        (self.saved.div_ceil(2) + self.saved_fprs.count_ones()) as i32 * 16
    }
    /// They lie below those that are pushed.
    fn move_saved_fprs(&mut self, opcode: u32) {
        let (mut left, mut at) = (self.saved_fprs, -self.bytes_saved());
        while left != 0 {
            self.rm(E0F | opcode, 0, left.trailing_zeros() as u8, mem(RBP, at));
            left &= left - 1;
            at += 16;
        }
    }
    fn describe_frame(&mut self, f: &FnIr, code: Range<u32>, prologue: Range<u32>) {
        let (labels, alias) = (&self.labels, self.alias);
        let handler = (self.link).handler_for(&self.tries, f.flags & FN_ENTRY_POINT != 0, &|l| {
            labels[resolve(alias, l)] & !PLACED
        });
        let gprs = self.pushed[..self.saved as usize].iter().copied();
        let fprs = (XMM0..XMM0 + 16).filter(|&r| self.saved_fprs >> r & 1 != 0);
        let saves: Vec<Save> = (gprs.zip((1..).map(|i| -8 * i)))
            .chain(fprs.zip((-self.bytes_saved()..).step_by(16)))
            .map(|(r, offset_from_frame_pointer)| Save {
                register: r as u32,
                offset_from_frame_pointer,
            })
            .collect();
        let frame = Frame {
            code,
            prologue,
            saves: &saves,
            handler,
        };
        describe_frame(self.link, &frame);
    }
    fn epilogue(&mut self) {
        self.take_down_frame();
        self.b(0xc3);
    }
    fn take_down_frame(&mut self) {
        if self.has_handler {
            // Handlers do not count once the epilogue has begun.
            self.b(0x90);
        }
        if self.fp == RBP {
            self.move_saved_fprs(0x10);
            if self.saved == 0 {
                return self.b(0xc9);
            }
            self.lea(W, RSP, mem(RBP, -8 * self.saved as i32));
        }
        for i in (0..self.saved).rev() {
            let r = self.pushed[i as usize];
            if r >= 8 {
                self.bytes(0x5841 | ((r & 7) as u64) << 8, 2)
            } else {
                self.b(0x58 | r)
            }
        }
        if self.fp == RBP {
            self.b(0x5d);
        }
    }
    fn receive(&mut self, f: &FnIr, incoming: i32) {
        let (mut waiting, mut parameter_in) = (0u32, [0; 32]);
        for i in 0..f.nparams {
            let p = f.params + i * 4;
            let (d, place, mt) = (
                self.vars[self.extra[p]],
                self.extra[p + 1],
                self.extra[p + 3] as u8,
            );
            if place >= A_STACK || (d.weight == 0 && d.fl & V_ADDR == 0) {
                continue;
            }
            let from = self.rules.register_of(place);
            if d.reg == NOREG {
                self.store(
                    mt,
                    mem(self.fp, d.off + self.extra[p + 2] as i32),
                    reg(from),
                );
            } else {
                waiting |= 1 << from;
                parameter_in[from as usize] = p;
            }
        }
        let mut sources = waiting;
        // A register is written when its argument has been moved away.
        let mut moved = NONE;
        while waiting != 0 {
            let mut progress = false;
            let mut left = waiting;
            while left != 0 {
                let from = left.trailing_zeros() as u8;
                left &= left - 1;
                let d = self.vars[self.extra[parameter_in[from as usize]]];
                if d.reg != from && sources >> d.reg & 1 != 0 {
                    continue;
                }
                let at = if from == moved { R11 } else { from };
                if d.mt < I32 {
                    self.load(d.mt, d.reg, reg(at));
                } else if d.reg < XMM0 && at >= XMM0 {
                    self.put(d, at);
                } else if d.reg != at || (d.mt == I32 && d.fl & V_ZEXT != 0) {
                    self.mov(d.mt, d.reg, at);
                }
                sources &= !(1 << from);
                waiting &= !(1 << from);
                progress = true;
            }
            if !progress {
                moved = waiting.trailing_zeros() as u8;
                self.mov(I64, R11, moved);
                sources &= !(1 << moved);
            }
        }
        for i in 0..f.nparams {
            let p = f.params + i * 4;
            let (d, place) = (self.vars[self.extra[p]], self.extra[p + 1]);
            if place >= A_STACK && d.reg != NOREG {
                self.load(
                    d.mt,
                    d.reg,
                    mem(self.fp, incoming + (place & A_OFFSET) as i32),
                );
            }
        }
    }
    fn count(&mut self, amount: i32, id: u32) {
        self.alu(5, I32, mem(RIP, self.counter as i32), imm(amount));
        if id != 0 && self.hides_values {
            return;
        }
        self.bytes(0x880f, 6);
        self.cold.push([self.here() - 4, id]);
    }
    /// The way into the compiler only sees to 128 bits.
    fn keep_wide_vectors(&mut self, is_ahead: bool) {
        if self.avoids_sse == 0 {
            return;
        }
        if is_ahead {
            self.lea(W, RSP, mem(RSP, -16 * 64));
        }
        for i in 0..16 {
            match is_ahead {
                true => self.store(self.widest, mem(RSP, i * 64), reg(XMM0 + i as u8)),
                false => self.load(self.widest, XMM0 + i as u8, mem(RSP, i * 64)),
            }
        }
        match is_ahead {
            true => self.clear_upper_halves(),
            false => self.lea(W, RSP, mem(RSP, 16 * 64)),
        }
    }
    fn variables<'b>(&'b mut self, f: &'b FnIr) -> Variables<'b> {
        Variables {
            f,
            vars: self.vars,
            scopes: self.scopes,
            extra: self.extra,
        }
    }
    fn function(&mut self, stmts: &[Stmt], back: &UVec<u8>, f: &FnIr) {
        let mut order = take(&mut self.order);
        let registers = &self.rules.variables;
        let mut used = self.variables(f).allocate(registers, &mut order);
        self.order = order;
        if f.flags & FN_SAVE_ALL != 0 {
            used |= (registers.saved[0] | registers.saved[1]) & !self.scopes[f.scope0].own;
        } else if f.flags & FN_NAKED != 0 {
            used = 0;
        }
        self.saved_fprs = used & registers.saved[1];
        used &= registers.saved[0];
        while used != 0 {
            self.pushed[self.saved as usize] = used.trailing_zeros() as u8;
            self.saved += 1;
            used &= used - 1;
        }
        if self.tuning.counts && f.flags & (FN_TRY | FN_NO_TIER) == 0 {
            self.counter = self.link.call_slot(f.func) + 8;
            self.link
                .store(self.counter, self.tuning.start_of_counter(f));
        }
        let mut framed = self.scopes[f.scope0].calls != 0
            || (self.rules.follows_microsoft && (self.saved != 0 || f.flags & FN_ENTRY_POINT != 0))
            || self.saved_fprs != 0
            || f.flags & (FN_VARARG | FN_ALLOCA | FN_FRAME | FN_ASM) != 0
            || (self.counter != 0 && f.flags & (FN_LOOPS | FN_LABELADDR) != 0);
        if f.flags & FN_NAKED != 0 {
            self.variables(f).lay_out(Side::BelowFramePointer, 0, 8);
            (self.fp, self.is_naked) = (RSP, true);
            let bare = FnIr {
                nparams: 0,
                save_area: 0,
                flags: FN_NAKED,
                ..*f
            };
            self.emit(stmts, back, &bare, 0, 8);
            if self.failed {
                let name = lossy(self.link.name(f.func));
                self.link
                    .fail(format!("\"{name}\" is naked, but needs a frame"));
            }
            return;
        }
        loop {
            let incoming = if framed {
                16
            } else {
                8 + 8 * self.saved as i32
            };
            let start = match self.saved_fprs {
                0 => framed as u32 * self.saved * 8,
                _ => self.bytes_saved() as u32,
            };
            let (bytes, aligned) =
                self.variables(f)
                    .lay_out(Side::BelowFramePointer, start, incoming);
            let room = self.rules.bytes_below_stack_pointer * 3 / 4;
            if framed || (bytes as i32 <= room && !aligned) {
                self.fp = if framed { RBP } else { RSP };
                self.failed = false;
                self.emit(stmts, back, f, bytes as i32, incoming);
                if !self.failed {
                    return;
                }
            }
            framed = true;
        }
    }
    /// The frame pointer has been set, if there is one.
    fn save_registers(&mut self) -> i32 {
        for i in 0..self.saved {
            let r = self.pushed[i as usize];
            if r >= 8 {
                self.bytes(0x5041 | ((r & 7) as u64) << 8, 2)
            } else {
                self.b(0x50 | r)
            }
        }
        if self.saved_fprs == 0 {
            return self.saved as i32 * 8;
        }
        self.lea(W, RSP, mem(RBP, -self.bytes_saved()));
        self.move_saved_fprs(0x11);
        self.bytes_saved()
    }
    fn begin_handler(&mut self, s: &Stmt) {
        let handler = Handler::at(self.extra, s.c);
        let [begin, end, target] = handler.labels;
        if begin != 0 {
            self.tries.push([begin, end, s.a, target]);
        }
        self.bytes(0xe589_4855, 4);
        self.save_registers();
        self.lea(W, RSP, mem(RBP, -self.bytes_saved()));
        self.lea(W, RBP, mem(RDX, self.bytes_saved()));
        for (v, from) in [(handler.argument, RCX), (handler.stack_pointer, RSP)] {
            let v = self.vars[v];
            self.store(v.mt, mem(RBP, v.off), reg(from));
        }
        let room = mem(RSP, -((self.out + 15) & !15));
        if self.out < PAGE {
            return self.lea(W, RSP, room);
        }
        self.lea(W, R11, room);
        self.lower_stack_pointer_to_r11();
    }
    fn emit(&mut self, stmts: &[Stmt], back: &UVec<u8>, f: &FnIr, mut bytes: i32, incoming: i32) {
        let l = &mut *self.link;
        let start = l.bump(CODE, 0, l.syms[f.func].align.max(16) as u64);
        if l.error.is_some() {
            return;
        }
        self.pc = (start - self.origin) as usize;
        l.syms[f.func].addr = l.base + start as u64;
        self.labels.fill(self.alias.len(), 0);
        self.tables.clear();
        self.addresses.clear();
        self.cold.clear();
        self.distances.clear();
        self.tries.clear();
        if self.counter != 0 {
            self.count(Tuning::COST_OF_CALL, 0);
        }
        self.has_handler = self.rules.follows_microsoft && f.flags & (FN_ENTRY_POINT | FN_TRY) != 0;
        let begin_of_prologue = self.here();
        if self.fp == RBP {
            self.bytes(0xe589_4855, 4);
        }
        let taken = self.save_registers();
        let prologue = begin_of_prologue..self.here();
        let mut frame = 0;
        if self.fp == RBP {
            self.bytes(0xec8148, 7);
            frame = self.here() - 4;
        }
        if f.flags & FN_VARARG != 0 && (f.save_area != 0 || self.rules.follows_microsoft) {
            let area = match f.save_area {
                0 => mem(RBP, incoming),
                v => mem(RBP, self.vars[v].off),
            };
            for (i, &r) in self
                .rules
                .arguments
                .iter()
                .enumerate()
                .skip(f.gprs as usize)
            {
                self.store(I64, area.plus(i as i32 * 8), reg(r));
            }
        }
        if f.save_area != 0 {
            let area = mem(RBP, self.vars[f.save_area].off);
            self.bytes(0xc084, 2);
            let none = self.short(4);
            for i in 0..8 {
                self.rm(E0F | 0x29, 0, XMM0 + i, area.plus(48 + i as i32 * 16));
            }
            self.land(none);
        }
        self.receive(f, incoming);
        self.pool = self.rules.temps & !self.scopes[f.scope0].down;
        self.free = self.pool;
        self.spill_max = bytes;
        self.live = true;
        let (mut i, mut behind_needless_jump, mut last_address) = (0, 0, 0);
        while i < stmts.len() {
            let s = stmts[i];
            i += 1;
            if s.op == S_LABEL {
                self.live = self.live
                    || self.labels[s.a] != 0
                    || back[s.a] != 0
                    || (s.b != 0 && self.labels[self.resolve(s.b)] != 0);
                if self.live {
                    let is_taken = has_address_of_its_own(back[s.a]) && last_address == self.here();
                    if s.x == BOUNDS_TRY || is_taken {
                        self.b(0x90);
                    }
                    if back[s.a] & HAS_ADDRESS != 0 {
                        last_address = self.here();
                    }
                    self.place(s.a);
                    if s.x == BEGINS_HANDLER {
                        bytes = self.spill_max;
                        self.begin_handler(&s);
                    }
                    if s.x == 1 && self.counter != 0 {
                        self.count(
                            Tuning::COST_OF_TURN,
                            if s.c != 0 { s.c } else { crate::tier::NOWHERE },
                        );
                    }
                }
                continue;
            }
            if s.op == S_SCOPE {
                self.pool = self.rules.temps & !self.scopes[s.a].down;
                self.free = self.pool;
                continue;
            }
            if !self.live {
                continue;
            }
            self.spill = bytes;
            match s.op {
                S_EVAL => self.effect(s.a),
                S_BRT | S_BRF => {
                    // A branch around a jump is a branch to its target.
                    let mut j = i;
                    while stmts[j].op == S_SCOPE || stmts[j].op == S_NOP {
                        j += 1;
                    }
                    if stmts[j].op == S_JMP && falls_into(stmts, j + 1, self.resolve(s.b)) {
                        self.branch(s.a, s.op != S_BRT, stmts[j].b);
                        behind_needless_jump = j + 1;
                    } else {
                        self.branch(s.a, s.op == S_BRT, s.b);
                    }
                }
                S_JMP => {
                    if i != behind_needless_jump && !falls_into(stmts, i, self.resolve(s.b)) {
                        self.jump(16, s.b);
                        self.live = false;
                    }
                }
                S_RET if f.flags & FN_NAKED != 0 => {
                    self.bytes(0x0b0f, 2);
                    self.live = false;
                }
                S_RET | S_RET2 => {
                    if s.op == S_RET2 && self.n(s.b).ty == F80 {
                        self.val(s.b, NONE);
                    } else if s.op == S_RET2 {
                        let (x, y) = (self.n(s.a).ty <= I64, self.n(s.b).ty <= I64);
                        self.into(
                            s.b,
                            if y {
                                if x { RDX } else { RAX }
                            } else if x {
                                XMM0
                            } else {
                                XMM0 + 1
                            },
                        );
                    }
                    if s.a != 0 {
                        match self.n(s.a).ty {
                            F80 => {
                                self.val(s.a, NONE);
                            }
                            ty => self.into(self.low(s.a), if ty <= I64 { RAX } else { XMM0 }),
                        }
                    }
                    if s.op == S_RET2 && self.rules.follows_microsoft {
                        // movq xmm0, rax; pinsrq xmm0, rdx, 1
                        self.bytes(0xc0_6e0f_4866, 5);
                        self.bytes(0x01_c222_3a0f_4866, 7);
                    }
                    self.free = self.pool;
                    if self.live {
                        if self.n(s.a).ty <= V128 || s.a == 0 {
                            self.clear_upper_halves();
                        }
                        if s.x == ENDS_HANDLER {
                            self.load(I64, RBP, mem(RBP, self.vars[s.b].off));
                            self.lea(W, RBP, mem(RBP, self.bytes_saved()));
                            self.epilogue();
                        } else if self.saved == 0 && self.saved_fprs == 0 {
                            self.epilogue();
                        } else if stmts[i..]
                            .iter()
                            .take(6)
                            .any(|s| !matches!(s.op, S_SCOPE | S_NOP | S_RET))
                            || stmts.len() - i > 6
                        {
                            self.jump(16, self.exit);
                        } else {
                            break;
                        }
                    }
                    self.live = false;
                }
                S_SWITCH => {
                    let r = self.val(s.a, NONE);
                    self.cases(&s, self.n(s.a).ty, r, 0, self.x(s.b));
                    self.release(reg(r));
                    self.live = false;
                }
                S_IJMP if self.counter != 0 => {
                    self.into(s.a, RAX);
                    self.count(Tuning::COST_OF_TURN, s.c);
                    self.rm(0xff, 0, 4, reg(RAX));
                    self.free = self.pool;
                    self.live = false;
                }
                S_IJMP => {
                    let o = self.operand(s.a, NONE);
                    let o = if o.k == K_IMM {
                        reg(self.to_reg(I64, o, NONE))
                    } else {
                        o
                    };
                    self.rm(0xff, 0, 4, o);
                    self.release(o);
                    self.live = false;
                }
                _ => {}
            }
            debug_assert!(
                self.free == self.pool || self.link.error.is_some(),
                "register leak {:x} {:x} in {}",
                self.free,
                self.pool,
                lossy(self.link.name(self.func))
            );
        }
        if self.live || self.labels[self.exit] != 0 || self.counter != 0 {
            self.place(self.exit);
            self.epilogue();
        }
        let is_described = self.rules.follows_microsoft && self.fp == RBP;
        if is_described {
            // Where a call that does not return would return to.
            self.b(0xcc);
        }
        if frame != 0 {
            let size = ((self.spill_max + self.out + 15) & !15) - taken;
            self.set_word(frame, size as u32);
            if self.rules.follows_microsoft && size >= PAGE {
                // `nop; nop; jmp` takes the place of the subtraction.
                self.set_word(frame - 3, 0xe9_9090);
                self.set_word(frame, self.here() - (frame + 4));
                self.lea(W, R11, mem(RSP, -size));
                self.lower_stack_pointer_to_r11();
                let back = (frame + 4).wrapping_sub(self.here() + 5);
                self.bytes(0xe9 | (back as u64) << 8, 5);
            }
        }
        let counter_ran_out = self.link.counter_ran_out;
        let mut end_of_frame = self.here();
        for i in (0..self.cold.n()).rev() {
            let [at, id] = self.cold[i];
            // Pushes what has become hot and where to go on.
            self.patch(at, self.here());
            debug_assert!(self.fp == RBP || id == 0);
            // The last counts calls, ahead of the prologue.
            end_of_frame = self.here();
            for &it in self.link.places_to_touch() {
                self.bytes(touch_below_stack_pointer(it), 7);
            }
            self.keep_wide_vectors(true);
            self.bytes(0x68 | (id as u64) << 8, 5);
            self.bytes(0x68 | (f.func as u64) << 8, 5);
            self.bytes(
                0xe8 | (counter_ran_out.wrapping_sub(self.here() + 5) as u64) << 8,
                5,
            );
            self.keep_wide_vectors(false);
            self.bytes(
                0xe9 | ((at + 4).wrapping_sub(self.here() + 5) as u64) << 8,
                5,
            );
        }
        for i in 0..self.tables.n() {
            let [at, cases, a, b, default] = self.tables[i];
            self.pc += self.here().wrapping_neg() as usize & 3;
            let table = self.here();
            self.set_word(at, table - (at + 4));
            let mut next = self.case(cases, a).0;
            let other = self.target(default).wrapping_sub(table);
            for i in a..b {
                let (lo, hi, to) = self.case(cases, i);
                while next != lo {
                    self.bytes(other as u64, 4);
                    next = next.wrapping_add(1);
                }
                let to = self.target(to).wrapping_sub(table);
                for _ in 0..=hi.wrapping_sub(lo) {
                    self.bytes(to as u64, 4);
                }
                next = hi.wrapping_add(1);
            }
        }
        for i in 0..self.addresses.n() {
            let [at, label] = self.addresses[i];
            self.set_word(at, self.target(label).wrapping_sub(at + 4));
        }
        *self.room() = [0; 16];
        self.link.end_function(self.origin as usize + self.pc);
        if self.failed {
            return;
        }
        for &[at, to] in &self.distances {
            self.link.note_distance(at, Depends::Distance32, to);
        }
        let (labels, alias) = (&self.labels, self.alias);
        self.link
            .write_addresses_of_labels(|l| labels[resolve(alias, l)] & !PLACED);
        if is_described {
            self.describe_frame(f, start..end_of_frame, prologue);
        }
        let size = self.here() - start;
        self.link.syms[f.func].size = size;
    }
}
