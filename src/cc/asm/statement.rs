//! `asm` in a function.
//!
//! The registers are chosen here. Variables that are tied to them live in a scope around the code, which keeps all else out.
//! What no variable can hold passes through memory, by instructions that are added to the text.
use super::constraint::*;
use super::macros::with_replacement;
use super::pattern::name_of_number;
use super::text::{Text, is_in_name};
use super::unit::Context;
use super::{GIVEN, HOLE, without_marks};
use crate::expr::*;
use crate::ir::*;
use crate::lex::{self, *};
use crate::object::Assembled;
use crate::stmt::Body;
use crate::target::Arch;
use crate::types::*;
use crate::util::lossy;
use crate::*;
use bun_sort::SortByNumber;

/// In the `hint` of a variable: it has been declared with the name of a register.
const PINNED: u8 = 128;
const MOST_OPERANDS: usize = 100;
/// `%=` counts from here, which tells these labels from others.
const FIRST_UNIQUE_NUMBER: u32 = 70_000_000;

pub(crate) struct Statement {
    pub(crate) origin: u32,
    /// An error counts if the statement can be reached.
    pub(crate) code: Result<Assembled, String>,
    /// With the number for `%=`, if it may have to be assembled again.
    text: Option<(Vec<u8>, Option<u32>)>,
    /// For holes to be filled, or for its place.
    waits: bool,
}

#[derive(Clone, Default)]
pub(super) enum Form {
    #[default]
    Undecided,
    Constant(u8),
    Label(usize),
    /// What is added, and to what.
    Memory(i64, String),
    Register(u8),
    Pair(u8, u8),
    SameAs(usize),
    /// The number in the pattern, and of a register whether it is a general one.
    Late(u8, Option<bool>),
}

pub(super) struct Operand {
    name: u32,
    pub(super) constraint: Vec<u8>,
    pub(super) e: Ex,
    pub(super) is_output: bool,
    /// What an output holds at first.
    pub(super) first: Option<Ex>,
}

const MAY_BE_LEFT_OPEN: [&[u8]; 8] = [
    b"section", b".text", b".data", b".bss", b".macro", b".rep", b".irp", b".if",
];

/// Parts of the names of what gets at it.
const STATE_OF_FLOATING_POINT_UNIT: [&[u8]; 12] = [
    b"mxcsr", b"fldcw", b"fldenv", b"stsw", b"stenv", b"clex", b"rstor", b"save", b"ninit",
    b"finit", b"fpcr", b"fpsr",
];

#[derive(Default)]
pub(super) struct Parsed {
    pub(super) text: Vec<u8>,
    pub(super) is_basic: bool,
    pub(super) is_volatile: bool,
    pub(super) operands: Vec<Operand>,
    pub(super) clobbered: Set,
    pub(super) clobbers_memory: bool,
    pub(super) labels: Vec<u32>,
}

#[derive(Copy, Clone, PartialEq)]
pub(super) enum Use {
    Read,
    Written,
    Both,
}

pub(super) struct Lowering {
    pub(super) registers: &'static Registers,
    pub(super) arch: Arch,
    /// By what is read, and by what is written.
    taken: [Set; 2],
    changes_frame_pointer: bool,
    /// The operands of the node.
    nodes: Vec<u32>,
    labels: Vec<u32>,
    /// A register and its value.
    inputs: Vec<(u8, u32)>,
    /// A register and the variable that takes its value.
    outputs: Vec<(u8, u32)>,
    /// Where it goes from there.
    results: Vec<(Ex, Ex)>,
    /// The variable through which the rest is passed, and its address.
    stage: Option<(u32, String)>,
    ahead: String,
    behind: String,
}

impl Lowering {
    pub(super) fn take(&mut self, among: Set, how: Use, is_pair: bool) -> Option<u8> {
        let with_neighbor = |free: Set| {
            if is_pair {
                free & free >> 1 & 0x5555_5555
            } else {
                free
            }
        };
        let [read, written] = self.taken;
        let in_the_way = match how {
            Use::Read => read,
            Use::Written => written,
            Use::Both => read | written,
        };
        let apart = among & with_neighbor(!(read | written)) & (one(X87_0) - 1);
        let first = |set| self.registers.first_among(set);
        let it = first(apart).or_else(|| first(among & with_neighbor(!in_the_way)))?;
        self.note(one(it) * (1 + 2 * is_pair as Set), how);
        Some(it)
    }

    pub(super) fn note(&mut self, set: Set, how: Use) {
        self.taken[0] |= if how == Use::Written { 0 } else { set };
        self.taken[1] |= if how == Use::Read { 0 } else { set };
    }

    fn node(&mut self, n: u32) -> u8 {
        self.nodes.push(n);
        self.nodes.len() as u8 - 1
    }

    fn label(&mut self, l: u32) -> usize {
        self.labels.push(l);
        self.labels.len() - 1
    }

    /// The instructions that load and store a register. None if it does not hold that.
    fn moves(&self, register: u8, mt: u8, size: u32, at: &str) -> Option<[String; 2]> {
        let name = |size, modifier| name_of_register(register, size, modifier, self.arch);
        if self.arch == Arch::Arm64 {
            let name = match (register, size) {
                (..VECTOR0, ..=4) => name(0, b'w')?,
                (..VECTOR0, 8) => name(0, b'x')?,
                (VECTOR0.., ..=16) => name(0, b'q')?,
                _ => return None,
            };
            return Some(["ldr", "str"].map(|it| format!("{it} {name}, {at}\n")));
        }
        let (instruction, size) = match (register, size) {
            (..VECTOR0, ..=8) => ("mov", size.max(4)),
            (..48, ..=16) => ("movups", size),
            (..MMX0, ..=16 | 32 | 64) => ("vmovups", size),
            (MMX0..MASK0, ..=8) => ("movq", size),
            (MASK0..X87_0, ..=2) => ("kmovw", size),
            (MASK0..X87_0, 4) => ("kmovd", size),
            (MASK0..X87_0, 8) => ("kmovq", size),
            (X87_0.., _) if (F32..=F80).contains(&mt) => {
                let suffix = b"slt"[(mt - F32) as usize] as char;
                return Some(["fld", "fstp"].map(|it| format!("{it}{suffix} {at}\n")));
            }
            _ => return None,
        };
        let name = name(size, 0)?;
        Some([
            format!("{instruction} {at}, {name}\n"),
            format!("{instruction} {name}, {at}\n"),
        ])
    }
}

fn name_of_memory(offset: i64, base: &str, arch: Arch) -> String {
    match arch {
        Arch::X64 => format!("{offset:+}{base}"),
        Arch::Arm64 if offset == 0 => format!("[{base}]"),
        Arch::Arm64 => format!("[{base}, #{offset}]"),
    }
}

/// In either case.
pub(super) fn has_any(text: &[u8], words: &[&[u8]]) -> bool {
    let text = text.to_ascii_lowercase();
    words
        .iter()
        .any(|it| bun_highway::narrow::memmem(&text, it).is_some())
}

fn from_asm_on(text: &[u8]) -> &[u8] {
    let mut end = 0;
    while let Some(distance) = bun_highway::narrow::memmem(&text[end..], b"asm") {
        let before = &text[..end + distance];
        end = before.len() + 3;
        if !before.last().is_some_and(u8::is_ascii_alphanumeric) {
            return &text[end..];
        }
    }
    &[]
}

fn has_alloca(mut text: &[u8]) -> bool {
    while let Some(at) = bun_highway::narrow::memmem(text, b"alloca") {
        text = &text[at + 6..];
        if !text.first().is_some_and(u8::is_ascii_alphabetic) {
            return true;
        }
    }
    false
}

/// For `extend_with_given`, since a string cannot hold `GIVEN`.
fn given(kind: char, number: usize) -> String {
    format!("\u{1}{kind}{number}")
}

fn extend_with_given(text: &mut Vec<u8>, more: &str) {
    text.extend(more.bytes().map(|c| if c == 1 { GIVEN } else { c }));
}

impl Tu {
    fn read_asm(&mut self) -> Res<Parsed> {
        self.next()?;
        let mut is_volatile = false;
        while matches!(self.tok.k(), K_VOLATILE | K_INLINE | K_GOTO | K_CONST) {
            is_volatile |= self.tok.k() == K_VOLATILE;
            self.next()?;
        }
        self.expect(LP)?;
        let mut it = Parsed {
            text: self.text_of_asm()?,
            is_basic: self.tok.k() != COLON,
            is_volatile,
            ..Parsed::default()
        };
        for part in 0..4 {
            if !self.eat(COLON)? {
                break;
            }
            while !matches!(self.tok.k(), COLON | RP) {
                if part < 2 {
                    let operand = self.operand_of_asm(part == 0)?;
                    it.operands.push(operand);
                } else if part == 2 {
                    let name = self.text_of_asm()?;
                    it.clobbers_memory |= name == b"memory";
                    match register_named(&name, self.g.options.target.arch) {
                        Some(register) => it.clobbered |= one(register),
                        None if matches!(
                            &*name,
                            b"memory"
                                | b"cc"
                                | b"flags"
                                | b"dirflag"
                                | b"fpsr"
                                | b"fpcr"
                                | b"redzone"
                                | b"unwind"
                                | b"ffr"
                                | [b'p' | b't', ..]
                        ) => {}
                        None => {
                            return self.err(&format!("there is no register \"{}\"", lossy(&name)));
                        }
                    }
                } else {
                    it.labels.push(self.identifier()?);
                    self.next()?;
                }
                if !self.eat(lex::COMMA)? {
                    break;
                }
            }
        }
        if it.operands.len() > MOST_OPERANDS {
            return self.err("too many operands");
        }
        let base = self.args.n();
        for operand in &it.operands {
            self.args.push(operand.name);
        }
        self.require_different_names(base, "operands")?;
        self.expect(RP)?;
        Ok(it)
    }

    pub(super) fn text_of_asm(&mut self) -> Res<Vec<u8>> {
        let mut text = Vec::new();
        if self.tok.k() != STR || self.string_bytes(&mut text)? != T_CHAR {
            return self.err("string required");
        }
        text.pop();
        Ok(without_marks(text))
    }

    /// A cast that does not change the size is ignored.
    extern "C" fn output_of_asm(&mut self) -> Res<Ex> {
        let (mut size, mut literal) = (None, None);
        if self.tok.k() == LP && self.peek().map(|it| self.starts_type(it))? {
            self.next()?;
            let s = self.type_name_with_storage()?;
            self.expect(RP)?;
            if self.tok.k() == LC {
                let e = self.compound_literal(&s)?;
                literal = Some(self.postfix(e)?);
            } else {
                size = Some(self.t(s.ty).size);
            }
        }
        let mut e = literal.map_or_else(|| self.expr(), Ok)?;
        if e.k == E_RV && e.fl & X_TEMP != 0 {
            e = self.object_for_literal(e);
        }
        if !matches!(e.k, E_VAR | E_MEM | E_REG) || size.is_some_and(|it| it != self.t(e.ty).size) {
            return self.err("lvalue required");
        }
        if self.kind(e.ty) != KARRAY {
            self.require_modifiable(e)?;
        }
        Ok(e)
    }

    fn operand_of_asm(&mut self, is_output: bool) -> Res<Operand> {
        let mut name = 0;
        if self.eat(LB)? {
            name = self.identifier_or_keyword()?;
            self.next()?;
            self.expect(RB)?;
        }
        let constraint = self.text_of_asm()?;
        let sign =
            bun_highway::narrow::index_of_any_char(&constraint, b"=+").map(|it| constraint[it]);
        if is_output != sign.is_some() {
            return self.err("the constraints of outputs have = or +, and only they do");
        }
        self.expect(LP)?;
        let mut e = if is_output {
            self.output_of_asm()?
        } else {
            self.expr()?
        };
        if e.k == E_COND {
            e = self.rv(e)?;
        }
        if e.k == E_RV && self.kind(e.ty) == KVOID {
            return self.err("an operand needs a value");
        }
        e = self.rounded(e)?;
        if e.k == E_MEM && (self.is_record(e.ty) || (is_output && self.kind(e.ty) == KARRAY)) {
            e.ty = match self.t(e.ty).size {
                1 => T_UCHAR,
                2 => T_USHORT,
                4 => T_UINT,
                8 => T_ULLONG,
                16 => T_U128,
                _ => e.ty,
            } | e.ty & 3;
        }
        if matches!(e.k, E_RV | E_MEM) && self.nd(e.n).fl & F_SIDE != 0 {
            e.n = self.stash(e.n);
        }
        self.expect(RP)?;
        let first = (sign == Some(b'+')).then_some(e);
        Ok(Operand {
            name,
            constraint,
            e,
            is_output,
            first,
        })
    }

    /// Those that follow one another may share labels.
    #[cold]
    pub(crate) fn asm_statements(&mut self, most: usize) -> Res {
        let (mut origin, mut plain) = (0, Vec::new());
        for _ in 0..most {
            if self.tok.k() != K_ASM {
                break;
            }
            let (own_origin, slot) = (self.place_in_text(), self.stmt(S_NOP, 0, 0, 0));
            self.expr_scope();
            let it = self.read_asm()?;
            self.f.has_asm = true;
            self.f.flags |= has_any(&it.text, &STATE_OF_FLOATING_POINT_UNIT) as u32 * FN_STRICT;
            self.f.flags |= self.flags_for_registers(&it);
            if it.operands.is_empty()
                && it.labels.is_empty()
                && it.clobbered == 0
                && !(plain.is_empty() && self.needs_no_code(&it))
            {
                origin = if plain.is_empty() { own_origin } else { origin };
                match it.is_basic {
                    _ if self.needs_no_code(&it) && !has_any(&plain, &MAY_BE_LEFT_OPEN) => {}
                    true => plain.extend(&it.text),
                    false => plain.extend(self.text_with_operands(&it, &[], &[])?),
                }
                plain.push(b'\n');
            } else {
                if !plain.is_empty() {
                    let n = self.node_for_text(&core::mem::take(&mut plain), origin, &[], &[]);
                    (self.ir.stmts[slot].op, self.ir.stmts[slot].a) = (S_EVAL, n);
                }
                if !self.replace_asm(&it)? {
                    self.lower_asm(it, own_origin)?;
                }
            }
            self.end_expr();
            self.expect(SEMI)?;
        }
        if !plain.is_empty() {
            let n = self.node_for_text(&plain, origin, &[], &[]);
            self.eval(n);
        }
        Ok(())
    }

    pub(super) fn pinned(&self, e: Ex) -> Option<u8> {
        let v = match e.k {
            E_REG => return Some(e.n as u8),
            E_VAR => e.n,
            E_MEM if self.nd(e.n).op == LADDR && self.nd(e.n).b == 0 => self.nd(e.n).a,
            _ => return None,
        };
        Some(self.ir.vars[v].hint)
            .filter(|&it| it != NOREG)?
            .checked_sub(PINNED)
    }

    fn needs_no_code(&self, it: &Parsed) -> bool {
        let text = it.text.trim_ascii();
        let is_one = |start: &[u8]| {
            text.starts_with(start)
                && b";\n"
                    .iter()
                    .all(|&c| bun_highway::narrow::index_of_char(text, c).is_none())
        };
        let is_free = |operand: &Operand| {
            let is_free = |c: &u8| c.is_ascii_digit() || b"=+&,rmgXxwi".contains(c);
            operand.constraint.iter().all(is_free) && self.pinned(operand.e).is_none()
        };
        let is_integer =
            |e: Ex| self.is_int(e.ty) || matches!(self.kind(e.ty), KPTR | KARRAY | KVLA | KFUNC);
        // An assignment would convert.
        let keeps_bits = |input: &Operand| {
            let output = self.index_of_operand(Text(&input.constraint).item(), &it.operands);
            output.and_then(|at| it.operands.get(at)).is_none_or(|to| {
                (is_integer(to.e) && is_integer(input.e)) || self.hold_the_same(to.e.ty, input.e.ty)
            })
        };
        (text.is_empty() || is_one(b"#") || is_one(b".p2align"))
            && self.f.flags & FN_NAKED == 0
            && it.labels.is_empty()
            && it.clobbered & Registers::of(self.g.options.target).saved == 0
            && it.operands.iter().all(|it| is_free(it) && keeps_bits(it))
    }

    /// False if it takes the assembler.
    fn replace_asm(&mut self, it: &Parsed) -> Res<bool> {
        if !self.needs_no_code(it) {
            return Ok(false);
        }
        let mut results = Vec::new();
        for (i, operand) in it.operands.iter().enumerate() {
            if matches!(*operand.constraint, [b'm'] | [b'=' | b'+', b'm'])
                && matches!(operand.e.k, E_VAR | E_MEM)
            {
                let address = self.address_of(operand.e)?.n;
                let address = self.stash(address);
                let n = self.mk(ASM, I64, F_SIDE | 0x10, 0, address, 0, 0);
                self.eval(n);
                continue;
            }
            let tied = it
                .operands
                .iter()
                .find(|other| Text(&other.constraint).item() == i.to_string().as_bytes());
            let value = match operand.is_output {
                true => tied.map(|it| it.e).or(operand.first),
                false => (!matches!(*operand.constraint, [b'0'..=b'9', ..])).then_some(operand.e),
            };
            let Some(value) = value else {
                continue;
            };
            let mut value = self.rv(value)?;
            if value.k == E_RV {
                let d = *self.nd(value.n);
                value.n = self.mk(ASM, d.ty, d.fl & !F_VOL | F_SIDE | 0x10, 0, value.n, 0, 0);
            }
            if !operand.is_output {
                self.discard(value)?;
                continue;
            }
            if value.k == E_RV && it.operands.get(1).is_some_and(|it| it.is_output) {
                value.n = self.stash(value.n);
            }
            results.push((operand.e, value));
        }
        for (to, value) in results {
            let n = self.assign(to, value)?;
            self.discard(n)?;
        }
        let n = self.mk(FENCE, VOID, F_SIDE, 0, 0, 0, 0);
        self.eval(n);
        Ok(true)
    }

    extern "C" fn size_of_operand(&self, e: Ex) -> u32 {
        match self.kind(e.ty) {
            KARRAY | KVLA | KFUNC => 8,
            _ => self.t(e.ty).size.max(0) as u32,
        }
    }

    pub(super) fn index_of_operand(&self, name: &[u8], operands: &[Operand]) -> Option<usize> {
        let named = || {
            operands
                .iter()
                .position(|it| it.name != 0 && self.name(it.name) == name)
        };
        lossy(name).parse().ok().or_else(named)
    }

    pub(super) extern "C" fn value_or_initializer(&mut self, e: Ex) -> Res<Ex> {
        if e.k == E_VAR && e.ty & 3 == Q_CONST {
            let set = self
                .ir
                .stmts
                .all()
                .iter()
                .rev()
                .filter(|it| it.op == S_EVAL)
                .map(|it| self.nd(it.a));
            if let Some(it) = set.clone().find(|it| it.op == SETVAR && it.a == e.n) {
                return Ok(rvx(it.b, e.ty & !3));
            }
        }
        self.rv(e)
    }

    /// The value, if it is one that the text can have.
    pub(super) fn constant_for(&mut self, it: &Operand, allowed: &Allowed<'_>) -> Res<Option<u32>> {
        let is_address = matches!(self.kind(it.e.ty), KARRAY | KFUNC);
        if it.is_output
            || !(it.e.k == E_RV
                || is_address
                || allowed.takes_nothing_but_constants()
                || it.e.ty & Q_CONST != 0)
        {
            return Ok(None);
        }
        let value = self.value_or_initializer(it.e)?;
        let arch = self.g.options.target.arch;
        Ok(match self.nd(value.n).op {
            _ if value.k != E_RV => None,
            CONST => ([self.with_sign(value), value.n].into_iter())
                .find(|&it| allowed.takes_number(self.nd(it).imm(), arch)),
            GADDR | LABELADDR => (allowed.takes_symbol()
                && (allowed.registers == 0 || it.constraint == b"X"))
                .then_some(value.n),
            _ => None,
        })
    }

    /// The text has the highest bit of a narrow number as its sign.
    extern "C" fn with_sign(&mut self, value: Ex) -> u32 {
        match self.t(value.ty).mt {
            mt @ (U8 | U16) if value.k == E_RV && self.kind(value.ty) != KBOOL => {
                self.ext(mt - 1, value.n)
            }
            _ => value.n,
        }
    }

    /// It may become one where the function is inlined.
    pub(super) extern "C" fn constant_to_be(&mut self, e: Ex, allowed: &Allowed<'_>) -> Res<u32> {
        let value = self.value_or_initializer(e)?;
        Ok(match allowed.takes_negative_numbers() {
            true => self.with_sign(value),
            false => value.n,
        })
    }

    /// The first alternative that suits all operands, or else the last one.
    pub(super) fn choose_alternative<'a>(
        &mut self,
        constraints: &'a [Vec<u8>],
        operands: &[Operand],
    ) -> Res<Vec<Allowed<'a>>> {
        let mut rests: Vec<Text<'a>> = constraints.iter().map(|it| Text(it)).collect();
        loop {
            let (mut all, mut suits) = (Vec::with_capacity(operands.len()), true);
            for (rest, operand) in rests.iter_mut().zip(operands) {
                let Some(allowed) = Allowed::by(rest.item(), self.g.options.target.arch) else {
                    return self.err(&format!(
                        "unsupported: the constraint \"{}\"",
                        lossy(&operand.constraint)
                    ));
                };
                suits &= !allowed.takes_nothing_but_constants()
                    || self.constant_for(operand, &allowed)?.is_some();
                all.push(allowed);
            }
            if suits || rests.iter().any(|it| it.0.is_empty()) {
                return Ok(all);
            }
        }
    }

    fn leaf(&mut self, n: u32) -> u32 {
        let d = *self.nd(n);
        if matches!(d.op, VAR | LADDR) && self.ir.vars[d.a].align > 16 {
            let t = self.temp(d.ty);
            let s = self.set_var(t, n);
            self.eval(s);
            self.var_node(t)
        } else if d.op == VAR && d.fl == 0 {
            n
        } else {
            self.stash(n)
        }
    }

    fn register_with_address(&mut self, l: &mut Lowering, address: u32, how: Use) -> Res<String> {
        let address = self.leaf(address);
        let is_same =
            |a: &Node, b: &Node| (a.op, a.ty, a.a, a.b, a.c) == (b.op, b.ty, b.a, b.b, b.c);
        let known = l
            .inputs
            .iter()
            .find(|it| how == Use::Read && is_same(self.nd(it.1), self.nd(address)));
        let register = match known {
            Some(it) => it.0,
            None => {
                let Some(register) =
                    l.take(l.registers.of_variables & (one(VECTOR0) - 1), how, false)
                else {
                    return self.err("there are not enough registers for the operands");
                };
                l.inputs.push((register, address));
                register
            }
        };
        let name = name_of_register(register, 8, 0, l.arch).unwrap_or_default();
        Ok(if l.arch == Arch::X64 {
            format!("({name})")
        } else {
            name
        })
    }

    /// No node tells of it where the statement is inlined.
    fn symbol_in_text(&mut self, g: u32) -> String {
        let meant = self.g.link.aliased(g);
        self.g.link.syms[meant].fl |= crate::link::G_POINTED_TO;
        self.g.link.note_use(0, g);
        given('g', g as usize)
    }

    fn form_of_address(&mut self, l: &mut Lowering, address: u32, how: Use) -> Res<(i64, String)> {
        let d = *self.nd(address);
        if l.arch == Arch::Arm64 {
            return Ok((0, self.register_with_address(l, address, how)?));
        }
        let link = &self.g.link;
        Ok(match d.op {
            LADDR if !l.changes_frame_pointer && self.ir.vars[d.a].align <= 16 => (
                0,
                format!("+{}(%rbp)", given('v', l.node(address) as usize)),
            ),
            GADDR if link.defines(d.a) && !link.may_be_null(d.a) => {
                (d.imm(), format!("+{}(%rip)", self.symbol_in_text(d.a)))
            }
            ADD if self.is_const(d.b) && self.nd(d.b).imm().unsigned_abs() < 1 << 30 => {
                (self.nd(d.b).imm(), self.register_with_address(l, d.a, how)?)
            }
            _ => (0, self.register_with_address(l, address, how)?),
        })
    }

    /// Returns the place as an object of this type, and for the text.
    fn room_on_stage(&mut self, l: &mut Lowering, ty: Ty) -> Res<(Ex, i64, String)> {
        let (v, base) = match l.stage.clone() {
            Some(known) => known,
            None => {
                let v = self.new_var(AGG, 0, 16);
                let address = self.laddr(v, 0);
                let (_, base) = self.form_of_address(l, address, Use::Both)?;
                l.stage.insert((v, base)).clone()
            }
        };
        let at = self.ir.vars[v].size;
        self.take_from_frame(self.t(ty).size)?;
        self.ir.vars[v].size += (self.t(ty).size.max(1) as u32).next_multiple_of(16);
        Ok((memx(self.laddr(v, at as i32), ty & !3), at as i64, base))
    }

    fn put_on_stage(&mut self, l: &mut Lowering, value: Ex) -> Res<(i64, String)> {
        let value = self.rv(value)?;
        let (room, at, base) = self.room_on_stage(l, value.ty)?;
        let n = self.assign(room, value)?;
        self.discard(n)?;
        Ok((at, base))
    }

    fn moves_for(
        &mut self,
        l: &Lowering,
        register: u8,
        ty: Ty,
        at: i64,
        base: &str,
    ) -> Res<[String; 2]> {
        match l.moves(
            register,
            self.t(ty).mt,
            self.t(ty).size as u32,
            &name_of_memory(at, base, l.arch),
        ) {
            Some(it) => Ok(it),
            None => self.err("an operand does not fit in its register"),
        }
    }

    extern "C" fn pass_in(&mut self, l: &mut Lowering, register: u8, value: Ex) -> Res {
        if (value.k, value.n) == (E_REG, register as u32) {
            return Ok(());
        }
        let value = self.rv(value)?;
        if register == l.registers.stack_pointer {
            return Ok(());
        }
        let ty = self.nd(value.n).ty;
        if l.registers.of_variables & one(register) != 0
            && value.k == E_RV
            && (ty <= F64 || (register >= VECTOR0 && ty != F80))
        {
            let n = match register < VECTOR0 {
                true => self.raw_bits(value.n),
                false => self.bits_as(if ty < F32 { ty + 2 } else { ty }, value.n),
            };
            let n = self.leaf(n);
            l.inputs.push((register, n));
            return Ok(());
        }
        let is_narrow = value.k == E_RV && self.t(value.ty).mt < I32;
        let value = if is_narrow {
            Ex { ty: T_INT, ..value }
        } else {
            value
        };
        let (at, base) = self.put_on_stage(l, value)?;
        let [load, _] = self.moves_for(l, register, value.ty, at, &base)?;
        l.ahead += &load;
        Ok(())
    }

    extern "C" fn pass_out(&mut self, l: &mut Lowering, register: u8, to: Ex) -> Res {
        let mt = self.t(to.ty).mt;
        if (to.k, to.n) == (E_REG, register as u32) {
        } else if register == l.registers.stack_pointer {
            let n = self.mk(SPSAVE, I64, F_SIDE | 0x10, 0, 0, 0, 0);
            l.results.push((to, rvx(n, to.ty & !3)));
        } else if l.registers.of_variables & one(register) != 0
            && (mt <= F64 || (register >= VECTOR0 && (V128..AGG).contains(&mt)))
        {
            let vt = vt_of(mt);
            let held = match (register < VECTOR0, vt < F32) {
                (true, false) => vt - 2,
                (false, true) => vt + 2,
                _ => vt,
            };
            if to.k == E_VAR && held == mt && self.ir.vars[to.n].align <= 16 {
                l.outputs.push((register, to.n));
                return Ok(());
            }
            let v = self.temp(held);
            l.outputs.push((register, v));
            let n = self.var_node(v);
            let n = self.bits_as(vt, n);
            let n = if mt < I32 { self.ext(mt, n) } else { n };
            l.results.push((to, rvx(n, to.ty & !3)));
        } else {
            let (room, at, base) = self.room_on_stage(l, to.ty)?;
            let [_, store] = self.moves_for(l, register, to.ty, at, &base)?;
            l.behind += &store;
            l.results.push((to, room));
        }
        Ok(())
    }

    fn halves(&mut self, e: Ex) -> [Ex; 2] {
        let upper = self.add_off(e.n, 8);
        [memx(e.n, T_ULLONG), memx(upper, T_ULLONG)]
    }

    fn variable_in(&mut self, registers: &Registers, register: u8, mt: u8) -> u32 {
        let v = self.new_var(mt, 8, 8);
        self.ir.vars[v].reg = registers.for_optimizer(one(register)).trailing_zeros() as u8;
        v
    }

    fn open_scope_within(&mut self, outer: u32, registers: u64) -> u32 {
        self.f.scope = outer;
        self.open_scope(false);
        self.ir.scopes[self.f.scope].own = registers;
        self.f.scope
    }

    fn take_results(&mut self, l: &Lowering) -> Res {
        for &(register, to) in &l.outputs {
            let from = self.variable_in(l.registers, register, self.ir.vars[to].mt);
            let n = self.var_node(from);
            let n = self.set_var(to, n);
            self.eval(n);
        }
        self.close_scope();
        for &(to, from) in &l.results {
            let from = self.rv(from)?;
            let n = self.assign(to, from)?;
            self.discard(n)?;
        }
        Ok(())
    }

    fn decide_on_forms(
        &mut self,
        l: &mut Lowering,
        operands: &mut [Operand],
        allowed: &mut [Allowed<'_>],
    ) -> Res<Vec<Form>> {
        let mut forms = vec![Form::Undecided; operands.len()];
        for i in 0..operands.len() {
            if let Some(n) = self.constant_for(&operands[i], &allowed[i])? {
                forms[i] = match self.nd(n).op {
                    LABELADDR => Form::Label(l.label(self.nd(n).a)),
                    _ => Form::Constant(l.node(n)),
                };
            } else if let Some(name) = allowed[i].same_as {
                let output = self
                    .index_of_operand(name, operands)
                    .filter(|&it| operands.get(it).is_some_and(|it| it.is_output));
                let Some(output) = output else {
                    return self.err(&format!("there is no output {}", lossy(name)));
                };
                operands[output].first = Some(operands[i].e);
                allowed[output].memory &= allowed[output].registers == 0;
                forms[i] = Form::SameAs(output);
            } else if allowed[i].takes_nothing_but_constants() {
                let n = self.constant_to_be(operands[i].e, &allowed[i])?;
                forms[i] = Form::Constant(l.node(n));
            } else if allowed[i].memory
                && !matches!(self.size_of_operand(operands[i].e), 1 | 2 | 4 | 8)
            {
                allowed[i].registers &= !(one(VECTOR0) - 1);
            }
        }
        let uses: Vec<Use> = (operands.iter().zip(&*allowed))
            .map(|(it, allowed)| match it.is_output {
                false => Use::Read,
                true if it.first.is_some() => Use::Both,
                // On the stack of the x87 there is no place for it until it is pushed.
                true if allowed.is_written_early && allowed.registers >> X87_0 == 0 => Use::Both,
                true => Use::Written,
            })
            .collect();
        let mut order: Vec<usize> = (0..operands.len())
            .filter(|&i| matches!(forms[i], Form::Undecided))
            .collect();
        for &i in &order {
            let it = &operands[i];
            let pinned = self.pinned(it.e).or_else(|| self.pinned(it.first?));
            if let Some(register) = pinned.filter(|&it| {
                allowed[i].registers & one(it) != 0 || it == l.registers.stack_pointer
            }) {
                let (is_pair, next) = (
                    self.is_wide(it.e.ty) && register < VECTOR0,
                    next_register(register, l.arch),
                );
                l.note(one(register) | (one(next) * is_pair as Set), uses[i]);
                forms[i] = if is_pair {
                    Form::Pair(register, next)
                } else {
                    Form::Register(register)
                };
            } else if allowed[i].registers == one(l.registers.stack_pointer) {
                forms[i] = Form::Register(l.registers.stack_pointer);
            }
        }
        order.retain(|&i| matches!(forms[i], Form::Undecided));
        order.sort_by_number(|&i| {
            let (it, choices) = (&allowed[i], allowed[i].registers.count_ones());
            let stage = it.memory as u8 * (1 + (choices != 0) as u8);
            (stage, choices as u8, uses[i] == Use::Written)
        });
        for i in order {
            let (e, among, how) = (operands[i].e, allowed[i].registers, uses[i]);
            let is_pair = self.is_wide(e.ty) && among as u32 != 0;
            let register = l.take(among, how, is_pair && l.arch == Arch::Arm64);
            forms[i] = match register {
                Some(low) if is_pair && l.arch == Arch::Arm64 => Form::Pair(low, low + 1),
                Some(low) if is_pair => l.take(among, how, false).map_or(Form::Undecided, |high| {
                    match among.count_ones() {
                        2 => Form::Pair(low.min(high), low.max(high)),
                        _ => Form::Pair(low, high),
                    }
                }),
                Some(register) => Form::Register(register),
                None if !allowed[i].memory => Form::Undecided,
                None if among == 0 && matches!(e.k, E_VAR | E_MEM) && e.fl & X_BITFIELD == 0 => {
                    let address = self.address_of(e)?.n;
                    let (offset, base) = self.form_of_address(l, address, Use::Read)?;
                    Form::Memory(offset, base)
                }
                None => {
                    let ty = if operands[i].is_output {
                        e.ty
                    } else {
                        self.rv(e)?.ty
                    };
                    let (room, _, _) = self.room_on_stage(l, ty)?;
                    if let Some(first) = operands[i]
                        .first
                        .or_else(|| (!operands[i].is_output).then_some(e))
                    {
                        let first = self.rv(first)?;
                        let n = self.assign(room, first)?;
                        self.discard(n)?;
                    }
                    if operands[i].is_output {
                        operands[i].e.n = if e.k == E_MEM { self.stash(e.n) } else { e.n };
                        l.results.push((operands[i].e, room));
                    }
                    let (offset, base) = self.form_of_address(l, room.n, Use::Read)?;
                    Form::Memory(offset, base)
                }
            };
            if matches!(forms[i], Form::Undecided) {
                return self.err("there are not enough registers for the operands");
            }
        }
        Ok(forms)
    }

    fn pass_operands(
        &mut self,
        l: &mut Lowering,
        it: &mut Parsed,
        forms: &[Form],
        allowed: &[Allowed<'_>],
    ) -> Res {
        // The top of the stack of the x87 is loaded last and stored first.
        let mut order: Vec<usize> = (0..forms.len()).collect();
        order.sort_by_number(|&i| match forms[i] {
            Form::Register(register) => register,
            _ => 0,
        });
        let mut left_on_stack = 0;
        for &i in order.iter().rev() {
            let operand = &mut it.operands[i];
            if operand.is_output
                && operand.e.k == E_MEM
                && matches!(forms[i], Form::Register(_) | Form::Pair(..))
            {
                let address = self.stash(operand.e.n);
                if let Some(first) = operand
                    .first
                    .as_mut()
                    .filter(|it| it.k == E_MEM && it.n == operand.e.n)
                {
                    first.n = address;
                }
                operand.e.n = address;
            }
            let value = if operand.is_output {
                operand.first
            } else {
                Some(operand.e)
            };
            match (&forms[i], value) {
                (&Form::Register(register), Some(value)) => {
                    self.pass_in(l, register, value)?;
                    left_on_stack += (register >= X87_0
                        && !operand.is_output
                        && it.clobbered & one(register) == 0)
                        as usize;
                }
                (&Form::Pair(low, high), Some(value)) => {
                    let value = self.to_wide(value, T_U128)?;
                    self.pass_in(l, low, rvx(value.n, T_ULLONG))?;
                    self.pass_in(l, high, rvx(value.aux, T_ULLONG))?;
                }
                _ => {}
            }
        }
        for i in order.into_iter().filter(|&i| it.operands[i].is_output) {
            let to = it.operands[i].e;
            match forms[i] {
                Form::Register(register) => {
                    if let Some(condition) = allowed[i].condition.map(lossy) {
                        let name = |modifier| {
                            name_of_register(register, 0, modifier, l.arch).unwrap_or_default()
                        };
                        l.behind += &match l.arch {
                            Arch::X64 => format!(
                                "set{condition} {0}\nmovzbl {0}, {1}\n",
                                name(b'b'),
                                name(b'k')
                            ),
                            Arch::Arm64 => format!("cset {}, {condition}\n", name(b'w')),
                        };
                    }
                    self.pass_out(l, register, to)?;
                }
                Form::Pair(low, high) => {
                    for (register, half) in [low, high].into_iter().zip(self.halves(to)) {
                        self.pass_out(l, register, half)?;
                    }
                }
                _ => {}
            }
        }
        l.behind += &"fstp %st(0)\n".repeat(left_on_stack);
        Ok(())
    }

    fn lower_asm(&mut self, mut it: Parsed, origin: u32) -> Res {
        let target = self.g.options.target;
        let registers = Registers::of(target);
        let frame_pointer = registers.frame_pointer;
        let kept = (it.clobbered & (one(X87_0) - 1)) | self.asm.reserved | one(frame_pointer);
        let mut l = Lowering {
            registers,
            arch: target.arch,
            taken: [kept; 2],
            changes_frame_pointer: it.clobbered & one(frame_pointer) != 0
                || (it.operands.iter()).any(|it| self.pinned(it.e) == Some(frame_pointer)),
            nodes: Vec::new(),
            labels: Vec::new(),
            inputs: Vec::new(),
            outputs: Vec::new(),
            results: Vec::new(),
            stage: None,
            ahead: String::new(),
            behind: String::new(),
        };
        if self.g.tier.is_optimizing {
            if !self.lower_asm_late(it, l)? {
                self.f.flags |= FN_NO_TIER;
            }
            return Ok(());
        }
        let constraints: Vec<Vec<u8>> =
            it.operands.iter().map(|it| it.constraint.clone()).collect();
        let mut allowed = self.choose_alternative(&constraints, &it.operands)?;
        let forms = self.decide_on_forms(&mut l, &mut it.operands, &mut allowed)?;
        self.pass_operands(&mut l, &mut it, &forms, &allowed)?;
        if l.changes_frame_pointer && self.f.flags & FN_NAKED == 0 {
            let [push, pop] = match l.arch {
                Arch::X64 => ["push %rbp\npush %rbp\n", "pop %rbp\npop %rbp\n"],
                Arch::Arm64 => ["str x29, [sp, #-16]!\n", "ldr x29, [sp], #16\n"],
            };
            l.ahead.insert_str(0, push);
            l.behind += pop;
        }

        let ways_out: Vec<u32> = it.labels.iter().map(|_| self.label()).collect();
        let kind = if l.behind.is_empty() { 'l' } else { 'x' };
        let numbers: Vec<usize> = ways_out.iter().map(|&way| l.label(way)).collect();
        let names: Vec<String> = numbers.iter().map(|&it| given(kind, it)).collect();
        let mut text = Vec::new();
        extend_with_given(&mut text, &l.ahead);
        text.extend(self.text_with_operands(&it, &forms, &names)?);
        let jump = if l.arch == Arch::X64 { "jmp" } else { "b" };
        let mut behind = format!("\n{}", l.behind);
        if !l.behind.is_empty()
            && l.arch == Arch::X64
            && bun_highway::narrow::memmem(&text, b".intel_syntax").is_some()
        {
            behind.insert_str(0, "\n.att_syntax");
        }
        if kind == 'x' && !numbers.is_empty() {
            let end = given('x', l.labels.len());
            behind += &format!("{jump} {end}\n");
            for number in numbers {
                behind += &format!(
                    "{}:\n{}{jump} {}\n",
                    given('x', number),
                    l.behind,
                    given('l', number)
                );
            }
            behind += &format!("{end}:\n");
        }
        extend_with_given(&mut text, &behind);

        let outer = self.f.scope;
        let in_use = |all: &[(u8, u32)]| all.iter().fold(0, |set, it| set | one(it.0));
        self.open_scope_within(outer, registers.for_generator(in_use(&l.inputs)));
        for &(register, value) in &l.inputs {
            let v = self.variable_in(registers, register, self.nd(value).ty);
            let n = self.set_var(v, value);
            self.eval(n);
        }
        self.open_scope_within(outer, registers.for_generator(l.taken[0] | l.taken[1]));
        let n = self.node_for_text(&text, origin, &l.nodes, &l.labels);
        self.eval(n);
        let scope = self.open_scope_within(outer, registers.for_generator(in_use(&l.outputs)));
        self.take_results(&l)?;
        if !ways_out.is_empty() {
            let done = self.label();
            self.jmp(done);
            for (way, &name) in ways_out.into_iter().zip(&it.labels) {
                self.place(way);
                self.f.scope = scope;
                self.stmt(S_SCOPE, 0, scope, 0);
                self.take_results(&l)?;
                self.go_to(name)?;
            }
            self.place(done);
        }
        Ok(())
    }

    fn has_avx(&self) -> bool {
        self.f.features & features::AVX != 0
    }

    fn name_of_operand(
        &self,
        it: &Parsed,
        forms: &[Form],
        index: usize,
        modifier: u8,
    ) -> Option<Vec<u8>> {
        let (arch, e) = (self.g.options.target.arch, it.operands[index].e);
        let size = self.size_of_operand(e);
        let form = match &forms[index] {
            &Form::SameAs(output) => &forms[output],
            form => form,
        };
        let name = match (form, modifier) {
            (_, b'P') if arch == Arch::X64 && it.operands[index].constraint == b"p" => {
                return self.name_of_operand(it, forms, index, b'a');
            }
            (_, b'z' | b'Z') if arch == Arch::X64 => {
                let of_float =
                    matches!(form, Form::Memory(..) | Form::Late(_, None)) && self.is_float(e.ty);
                let suffixes = if of_float { b"--slt" } else { b"bwlq-" };
                (*suffixes.get(size.trailing_zeros() as usize)? as char).into()
            }
            (_, b'B' | b'W' | b'L' | b'Q' | b'S' | b'T') if arch == Arch::X64 => {
                let of_long = if modifier == b'Q' { b'L' } else { modifier };
                (of_long.to_ascii_lowercase() as char).into()
            }
            (_, b'd') if arch == Arch::X64 => {
                let once = self.name_of_operand(it, forms, index, 0)?;
                return Some(match self.has_avx() {
                    true => [&once[..], b", ", &once].concat(),
                    false => once,
                });
            }
            (&Form::Constant(node), 0)
                if arch == Arch::Arm64 && it.operands[index].constraint.ends_with(b"z") =>
            {
                return Some(vec![HOLE, node, if size == 8 { b'x' } else { b'w' }]);
            }
            (&Form::Constant(node), _) => return Some(vec![HOLE, node, modifier]),
            (&Form::Late(number, Some(is_general)), 0) if arch == Arch::X64 => {
                let by_size = if is_general { b"bwkq---" } else { b"xxxxxtg" };
                return Some(vec![
                    HOLE,
                    number,
                    *by_size.get(size.trailing_zeros() as usize)?,
                ]);
            }
            (&Form::Late(number, _), _) => return Some(vec![HOLE, number, modifier]),
            (&Form::Label(number), 0) if arch == Arch::X64 => format!("${}", given('l', number)),
            (&Form::Label(number), _) => given('l', number),
            (Form::Memory(offset, base), b'H') => name_of_memory(offset + 8, base, arch),
            (Form::Memory(offset, base), b'A') => {
                format!("*{}", name_of_memory(*offset, base, arch))
            }
            (Form::Memory(offset, base), _) => name_of_memory(*offset, base, arch),
            (&Form::Pair(_, high), b'H') => name_of_register(high, 8, 0, arch)?,
            (&Form::Pair(low, _), _) => name_of_register(low, 8, modifier, arch)?,
            (&Form::Register(register), _) => name_of_register(register, size, modifier, arch)?,
            (Form::Undecided | Form::SameAs(_), _) => return None,
        };
        let mut text = Vec::new();
        extend_with_given(&mut text, &name);
        Some(text)
    }

    pub(super) fn text_with_operands(
        &mut self,
        it: &Parsed,
        forms: &[Form],
        labels: &[String],
    ) -> Res<Vec<u8>> {
        let has_dialects = self.g.options.target.arch == Arch::X64;
        let is_read_too = |it: &&Operand| it.constraint.trim_ascii_start().starts_with(b"+");
        let first_label = forms.len() + it.operands.iter().filter(is_read_too).count();
        let (mut text, mut rest, mut is_in_braces) =
            (Vec::with_capacity(it.text.len() * 2), Text(&it.text), false);
        self.g.statements_read += 1;
        while let [c] = *rest.take(1) {
            match c {
                b'{' if has_dialects => is_in_braces = true,
                b'|' if is_in_braces => {
                    while !matches!(rest.at(0), b'}' | 0) {
                        rest.take(1 + (rest.at(0) == b'%') as usize);
                    }
                }
                b'}' if is_in_braces => is_in_braces = false,
                b'%' if matches!(rest.at(0), b'%' | b'{' | b'|' | b'}') => {
                    text.extend(rest.take(1))
                }
                b'%' if has_dialects && rest.at(0) == b'*' => text.extend(rest.take(1)),
                b'%' if has_dialects && matches!(rest.at(0), b';' | b'+' | b'^' | b'!') => {
                    rest.take(1);
                }
                b'%' if has_dialects && rest.at(0) == b'v' => {
                    text.extend(&rest.take(1)[..self.has_avx() as usize]);
                }
                b'%' if rest.at(0) == b'=' => {
                    rest.take(1);
                    let number = FIRST_UNIQUE_NUMBER + self.g.statements_read;
                    if !text.last().is_some_and(|&it| is_in_name(it) && it != b'$')
                        && !matches!(rest.at(0), b':' | b'b' | b'f')
                    {
                        self.asm.number_in_use = Some(number);
                    }
                    text.extend(number.to_string().bytes());
                }
                b'%' => {
                    let modifier = rest
                        .take(rest.at(0).is_ascii_alphabetic() as usize)
                        .first()
                        .map_or(0, |&it| it);
                    let is_named = rest.at(0) == b'[';
                    rest.take(is_named as usize);
                    let name = rest.take_while(|c| {
                        if is_named {
                            c != b']'
                        } else {
                            c.is_ascii_digit()
                        }
                    });
                    rest.take(is_named as usize);
                    let index = self.index_of_operand(name, &it.operands);
                    let label = match index {
                        Some(index) => index.checked_sub(first_label),
                        None => it.labels.iter().position(|&it| self.name(it) == name),
                    };
                    if let Some(label) = label.and_then(|it| labels.get(it)) {
                        extend_with_given(&mut text, label);
                        continue;
                    }
                    // What is both read and written has a second number.
                    let index = index.and_then(|index| match index.checked_sub(forms.len()) {
                        Some(n) => (0..forms.len())
                            .filter(|&i| is_read_too(&&it.operands[i]))
                            .nth(n),
                        None => Some(index),
                    });
                    match index.map(|index| self.name_of_operand(it, forms, index, modifier)) {
                        Some(Some(name)) => text.extend(name),
                        Some(None) => {
                            return self.err(&format!(
                                "%{} does not go with operand {}",
                                modifier as char,
                                lossy(name)
                            ));
                        }
                        None => {
                            return self.err(&format!("there is no operand \"{}\"", lossy(name)));
                        }
                    }
                }
                _ => text.push(c),
            }
        }
        Ok(text)
    }

    /// None if something is not constant.
    fn fill_holes(&mut self, text: &[u8], nodes: &[u32]) -> Option<Vec<u8>> {
        let (mut filled, mut rest) = (Vec::with_capacity(text.len()), text);
        let is_x64 = self.g.options.target.arch == Arch::X64;
        while let Some(at) = bun_highway::narrow::index_of_char(rest, HOLE)
            && let Some(&[_, node, modifier]) = rest[at..].first_chunk()
        {
            let d = *self.nd(*nodes.get(node as usize)?);
            let value = match (d.op, modifier) {
                (CONST, _) if !is_x64 => name_of_number(d.imm(), modifier, Arch::Arm64),
                (CONST, b'n') => d.imm().wrapping_neg().to_string(),
                (CONST, _) => d.imm().to_string(),
                (FCONST, _) if !is_x64 => format!("{:?}", f64::from_bits(d.imm() as u64)),
                (FCONST, _) if d.ty == F32 => (f64::from_bits(d.imm() as u64) as f32)
                    .to_bits()
                    .to_string(),
                (FCONST, _) => d.imm().to_string(),
                (GADDR, _) if d.a == 0 => given('g', self.g.link.symbol_at(d.b) as usize),
                (GADDR, _) => format!("{}{:+}", self.symbol_in_text(d.a), d.imm()),
                _ => return None,
            };
            filled.extend(&rest[..at]);
            filled.extend(
                (is_x64 && !matches!(modifier, b'a' | b'c' | b'n' | b'p' | b'P')).then_some(b'$'),
            );
            extend_with_given(&mut filled, &value);
            if is_x64 && modifier == b'a' && d.op == GADDR {
                filled.extend(b"(%rip)");
            }
            rest = &rest[at + 3..];
        }
        filled.extend(rest);
        Some(filled)
    }

    /// In place of what starts with `GIVEN`, which is no character.
    fn with_names(&self, message: &str) -> String {
        const MARK: &[u8] = "\u{fffd}".as_bytes();
        let (mut all, mut t) = (Vec::new(), Text(message.as_bytes()));
        while let Some(at) = bun_highway::narrow::memmem(t.0, MARK) {
            all.extend(t.take(at));
            let (mark, kind) = (t.take(MARK.len()), t.take(1));
            let digits = t.take_while(|c| c.is_ascii_digit());
            match (kind, lossy(digits).parse::<u32>()) {
                (b"g", Ok(g)) if g < self.g.link.syms.n() => match self.g.link.name(g) {
                    b"" => all.extend(b"literal"),
                    name => all.extend(name),
                },
                (b"l" | b"x", Ok(_)) => all.extend(b"label"),
                (b"v", Ok(_)) => all.extend(b"variable"),
                _ => all.extend([mark, kind, digits].concat()),
            }
        }
        all.extend(t.0);
        lossy(&all)
    }

    fn add_statement(&mut self, text: &[u8], origin: u32, nodes: &[u32]) -> u32 {
        let (number, filled) = (self.asm.number_in_use.take(), self.fill_holes(text, nodes));
        let (code, mut context) = match &filled {
            Some(text) => self.assemble_statement(text),
            None => (
                Err("an operand has to be constant".into()),
                Context::default(),
            ),
        };
        let code = code.map_err(|it| self.with_names(&it));
        context.matters |= number.is_some();
        let names_code = code.as_ref().is_ok_and(Assembled::names_code);
        context.is_touched |= context.matters || self.f.flags & FN_NEEDS_CONSTANTS != 0;
        let is_for_each_copy = self.f.template
            && self.f.is_always_inlined
            && (code.is_err() || (context.is_touched && (context.defines_once || !names_code)));
        let waits = filled.is_none() || is_for_each_copy;
        if waits {
            self.f.flags |= FN_NEEDS_CONSTANTS;
        } else if context.defines_once || names_code || (context.is_touched && self.f.template) {
            // There can only be one of what has a name.
            self.f.flags |= FN_FRAME | FN_NO_TIER;
        } else if context.matters {
            self.f.flags |= FN_NO_TIER;
        }
        let text = (waits || self.asm.changes() != 0).then(|| (text.to_vec(), number));
        if (code.as_ref()).is_ok_and(|it| self.g.link.would_add_to_set(it)) {
            self.f.flags |= FN_ADDS_TO_SET | FN_NO_TIER;
        }
        let all = &mut self.g.link.statements;
        all.push(Statement {
            origin,
            code,
            text,
            waits,
        });
        all.len() as u32 - 1
    }

    fn node_for_statement(&mut self, statement: u32, nodes: &[u32], labels: &[u32]) -> u32 {
        self.f.flags |= FN_ASM | if labels.is_empty() { 0 } else { FN_NO_TIER };
        let at = self.ir.extra.add(labels.len() as u32);
        self.ir.extra.extend(nodes);
        self.ir.extra.extend(labels);
        self.mk(
            ASM,
            VOID,
            F_SIDE,
            HAS_CODE,
            statement,
            at,
            nodes.len() as u32,
        )
    }

    fn node_for_text(&mut self, text: &[u8], origin: u32, nodes: &[u32], labels: &[u32]) -> u32 {
        if self.g.tier.is_optimizing {
            return self.plain_text_late(text);
        }
        let statement = self.add_statement(text, origin, nodes);
        self.node_for_statement(statement, nodes, labels)
    }

    /// For a function that is being inlined.
    #[cold]
    pub(crate) fn copy_of_asm(&mut self, statement: u32, nodes: &[u32], labels: &[u32]) -> u32 {
        let statement = self.assemble_what_waits(statement, nodes);
        self.node_for_statement(statement, nodes, labels)
    }

    pub(crate) fn assemble_what_waits(&mut self, statement: u32, nodes: &[u32]) -> u32 {
        let known = &self.g.link.statements[statement as usize];
        let text = known.text.as_ref().filter(|_| known.waits).cloned();
        let (Some((mut text, number)), origin) = (text, known.origin) else {
            return statement;
        };
        if let Some(number) = number {
            self.g.statements_read += 1;
            let new = FIRST_UNIQUE_NUMBER + self.g.statements_read;
            let [from, to] = [number, new].map(|it| it.to_string());
            text = with_replacement(&text, from.as_bytes(), to.as_bytes());
            self.asm.number_in_use = Some(new);
        }
        self.add_statement(&text, origin, nodes)
    }

    pub(crate) fn has_holes(&self, statement: u32) -> bool {
        self.g.link.statements[statement as usize].waits
    }

    /// What is not emitted means nothing to what follows.
    #[cold]
    pub(crate) fn forget_unreachable_asm(&mut self, changes: u32) {
        let all = self.ir.assembly_in_order();
        if all.iter().all(|it| it.1) {
            return;
        }
        self.asm.take_back(changes);
        for (n, _) in all.into_iter().filter(|it| it.1) {
            let d = *self.nd(n);
            let known = &self.g.link.statements[d.a as usize];
            if let (Some((text, number)), origin) = (known.text.clone(), known.origin) {
                let nodes = self.ir.extra.slice(d.b + 1, d.b + 1 + d.c).to_vec();
                self.asm.number_in_use = number;
                self.ir.nodes[n].a = self.add_statement(&text, origin, &nodes);
            }
        }
    }

    fn register_for_variable(&mut self, name: u32) -> Res<u8> {
        match register_named(self.name(name), self.g.options.target.arch) {
            Some(register) => Ok(register),
            None => self.err(&format!(
                "there is no register \"{}\"",
                lossy(self.name(name))
            )),
        }
    }

    /// Gives the variable what the register holds.
    fn read_register(&mut self, register: u8, v: u32) {
        let (registers, mt) = (Registers::of(self.g.options.target), self.ir.vars[v].mt);
        let n = if register == registers.stack_pointer {
            self.mk(SPSAVE, I64, F_SIDE | 0x10, ABOVE_ARGUMENTS, 0, 0, 0)
        } else if register == registers.frame_pointer {
            self.f.flags |= FN_FRAME;
            self.mk(FRAMEADDR, I64, 0x10, 0, 0, 0, 0)
        } else if (self.g.options.target.arch, register) == (Arch::Arm64, 30) {
            self.f.flags |= FN_FRAME;
            let frame = self.mk(FRAMEADDR, I64, 0x10, 0, 0, 0, 0);
            let place = self.add_off(frame, 8);
            self.load(I64, place, false)
        } else if register < VECTOR0
            && (registers.of_variables | registers.of_globals) & one(register) != 0
        {
            self.open_scope(false);
            self.ir.scopes[self.f.scope].own = registers.for_generator(one(register));
            let from = self.variable_in(registers, register, mt);
            let n = self.var_node(from);
            let n = self.set_var(v, n);
            self.eval(n);
            self.close_scope();
            return self.mark_variable(DECLARES_IN_REGISTER, v);
        } else {
            return;
        };
        let n = if mt == I64 { n } else { self.trunc(n) };
        let n = self.set_var(v, n);
        self.eval(n);
    }

    /// `register long x asm("rax")` in a function
    #[cold]
    pub(crate) extern "C" fn pin_variable(&mut self, variable: Ex, name: u32) -> Res {
        let register = self.register_for_variable(name)?;
        let v = if variable.k == E_VAR {
            variable.n
        } else {
            self.nd(variable.n).a
        };
        self.ir.vars[v].hint = PINNED + register;
        if self.tok.k() != ASSIGN && matches!(self.ir.vars[v].mt, I32 | I64) {
            self.read_register(register, v);
        }
        Ok(())
    }

    /// The same outside of functions.
    #[cold]
    pub(crate) fn declare_global_register(
        &mut self,
        name: u32,
        ty: Ty,
        name_of_register: u32,
    ) -> Res {
        let register = self.register_for_variable(name_of_register)?;
        let registers = Registers::of(self.g.options.target);
        let is_of_stack =
            register == registers.stack_pointer || register == registers.frame_pointer;
        let is_of_kind = match self.t(ty).mt {
            _ if self.kind(ty) > KPTR => false,
            I8..=I64 => register < VECTOR0,
            mt => register >= VECTOR0 && matches!(mt, F32 | F64),
        };
        if !is_of_kind || !(is_of_stack || registers.of_globals & one(register) != 0) {
            return self.err("unsupported: a variable in this register");
        }
        self.asm.reserved |= one(register) & registers.of_variables;
        self.declare(name, SY_REGISTER, ty, register as u32);
        Ok(())
    }

    /// What others have left beyond the bits of its type is anybody's guess.
    #[cold]
    pub(crate) extern "C" fn read_global_register(&mut self, e: Ex) -> Ex {
        let (registers, mt) = (Registers::of(self.g.options.target), self.t(e.ty).mt);
        let (register, held) = (e.n as u8, mt.max(I64));
        let v = if registers.of_globals & one(register) != 0 {
            self.f.flags |= FN_ASM | FN_NO_TIER;
            self.variable_in(registers, register, held)
        } else {
            let v = self.temp(held);
            self.read_register(register, v);
            v
        };
        let mut n = self.var_node(v);
        if mt < I64 {
            n = self.trunc(n);
        }
        rvx(if mt < I32 { self.ext(mt, n) } else { n }, e.ty & !3)
    }

    #[cold]
    pub(crate) extern "C" fn write_global_register(&mut self, l: Ex, r: Ex) -> Res<Ex> {
        let (registers, register) = (Registers::of(self.g.options.target), l.n as u8);
        if l.k != E_REG {
            return self.err("lvalue required");
        } else if register == registers.frame_pointer {
            return self.err("unsupported: an assignment to the frame pointer");
        }
        let (value, ty) = (self.conv(r, l.ty)?, l.ty & !3);
        if register == registers.stack_pointer {
            self.f.flags |= FN_ALLOCA | FN_VLA | FN_KEEPS_FRAME;
            let (first, again) = self.twice(value);
            let address = self.resize(first, I64);
            let fl = F_SIDE | 0x10;
            let n = self.mk(SPRESTORE, VOID, fl, ABOVE_ARGUMENTS, address, 0, 0);
            return Ok(rvx(self.comma(n, again), ty));
        }
        self.f.flags |= FN_ASM | FN_NO_TIER;
        let v = self.variable_in(registers, register, self.nd(value).ty);
        Ok(rvx(self.set_var(v, value), ty))
    }

    #[cold]
    pub(crate) extern "C" fn update_global_register(
        &mut self,
        l: Ex,
        k: u8,
        mut r: Ex,
        post: bool,
    ) -> Res<Ex> {
        if l.k != E_REG {
            return self.err("lvalue required");
        } else if r.k == E_RV && self.nd(r.n).fl & F_SIDE != 0 {
            r.n = self.stash(r.n);
        }
        let mut old = self.read_global_register(l);
        if post {
            old.n = self.stash(old.n);
        }
        let new = self.binop(k, old, r)?;
        let new = self.write_global_register(l, new)?;
        if !post {
            return Ok(new);
        }
        self.eval(new.n);
        Ok(old)
    }

    /// The program has not asked for this call.
    #[cold]
    pub(crate) fn call_keeping_global_registers(
        &mut self,
        name: &str,
        ty: u8,
        args: &[u32],
    ) -> u32 {
        let registers = Registers::of(self.g.options.target);
        let (mut ahead, mut behind, mut values) = (Vec::new(), Vec::new(), Vec::new());
        for &it in args {
            let (first, again) = self.twice(it);
            ahead.push(first);
            values.push(again);
        }
        let at_risk = self.asm.reserved & !registers.saved;
        for register in (0..Set::BITS as u8).filter(|&it| at_risk & one(it) != 0) {
            let mt = if register < VECTOR0 { I64 } else { F64 };
            let (global, copy) = (self.variable_in(registers, register, mt), self.temp(mt));
            let [held, kept] = [global, copy].map(|it| self.var_node(it));
            ahead.push(self.set_var(copy, held));
            behind.push(self.set_var(global, kept));
        }
        let call = self.call_by_name(name, ty, &values);
        if behind.is_empty() || ty == VOID {
            ahead.push(call);
        } else {
            let (first, again) = self.twice(call);
            ahead.push(first);
            behind.push(again);
        }
        let all = ahead.into_iter().chain(behind);
        all.reduce(|a, b| self.comma(a, b)).unwrap_or(call)
    }

    #[cold]
    pub(crate) fn keep_global_registers(&mut self) {
        self.f.flags |= FN_ASM | FN_NO_TIER;
        self.ir.scopes[self.f.scope].own =
            Registers::of(self.g.options.target).for_generator(self.asm.reserved);
    }

    /// Of a function that has been skipped.
    fn text_from_asm_on(&self, b: &Body) -> &[u8] {
        let file = &self.g.files[b.file as usize];
        let is_in_file = b.p.wrapping_sub(file.start as usize) < file.len as usize;
        if is_in_file && !self.g.text.may_have(Word::Asm, b.p, b.bytes) {
            return &[];
        }
        from_asm_on((self.g.text.get(b.p..b.p + b.bytes as usize)).unwrap_or_default())
    }

    /// Notes whether the function that has just been skipped has to be inlined, or may define labels, as far as its text tells.
    pub(crate) fn look_for_asm(&mut self, body: u32, is_inline: bool) {
        let b = self.g.bodies[body];
        let tokens = self.captured.slice(b.toks, self.captured.n());
        let mut text = if b.ntoks == 0 {
            self.text_from_asm_on(&b)
        } else {
            &[]
        };
        if !is_inline {
            if !text.is_empty() || tokens.iter().any(|it| it.k() == K_ASM) {
                let g = self.gsym_of(b.sym);
                self.g.may_define_labels.push(g);
            }
            return;
        }
        let is_constraint = |it: &[u8]| {
            let letter = |it| matches!(it, b'e' | b'i' | b'n' | b's' | b'I'..=b'O' | b'Z');
            matches!(*it, [b'"', it, b'"', ..] if letter(it))
        };
        // A call may destroy what it leaves there for the next statement.
        let names_vector_register = |it: &[u8]| match self.g.options.target.arch {
            Arch::X64 => (it.array_windows())
                .any(|it| matches!(it, [b'%', b'x'..=b'z', b'm', b'm', b'0'..=b'9'])),
            Arch::Arm64 => it.array_windows().any(|it| {
                matches!(
                    it,
                    [b' ' | b'\t' | b',' | b'{', b'v', b'0'..=b'9', b'.', _, _]
                ) || matches!(
                    it,
                    [b' ' | b'\t' | b',' | b'{', b'v', b'1'..=b'3', _, b'.', _]
                )
            }),
        };
        let mut pairs = tokens.array_windows();
        let mut has_any = names_vector_register(text)
            || pairs.any(|&[a, b]| {
                a.k() == STR
                    && ((b.k() == LP && is_constraint(self.spell(a)))
                        || names_vector_register(self.spell(a)))
            });
        while !has_any && let Some(at) = bun_highway::narrow::index_of_char(text, b'"') {
            (has_any, text) = (is_constraint(&text[at..]), &text[at + 1..]);
        }
        if has_any {
            self.syms[b.sym].fl |= SF_ALWAYS_INLINE;
            self.g.has_always_inline = true;
            self.g.may_need_constants = true;
        }
    }

    /// Macros may bring assembly into any function. The headers of the system take no for an answer.
    pub(crate) fn may_need_constants(&mut self) -> bool {
        let g = &mut self.g;
        let unseen = &g.text[core::mem::replace(&mut g.bytes_searched, g.text.end())..];
        g.may_need_constants = g.may_need_constants
            || [b"\"i\"", b"\"n\""]
                .iter()
                .any(|it| bun_highway::narrow::memmem(unseen, *it).is_some());
        let unseen = &g.files[core::mem::replace(&mut g.files_searched, g.files.len())..];
        let mentions_any = |mut text: &[u8]| {
            const START: &[u8] = b"__builtin_";
            let ends: [&[u8]; 7] = [
                b"aarch64_",
                b"arm_",
                b"constant_p",
                b"frame_address",
                b"ia32_",
                b"return_address",
                b"unwind_init",
            ];
            let of_microsoft: [&[u8]; 2] = [b"ReturnAddress", b"StatusReg"];
            let mentions = |it: &&[u8]| bun_highway::narrow::memmem(text, it).is_some();
            if g.options.target.follows_microsoft() && of_microsoft.iter().any(mentions) {
                return true;
            }
            let words: [&[u8]; 3] = [b"section", b"strdupa", b"strndupa"];
            if !from_asm_on(text).is_empty() || words.iter().any(mentions) || has_alloca(text) {
                return true;
            }
            while let Some(at) = bun_highway::narrow::memmem(text, START) {
                text = &text[at + START.len()..];
                if ends.iter().any(|it| text.starts_with(it)) {
                    return true;
                }
            }
            false
        };
        g.may_need_constants = g.may_need_constants
            || (unseen.iter())
                .any(|it| g.is_of_program(&it.path) && mentions_any(it.text(&g.text)));
        g.may_need_constants
    }
}
