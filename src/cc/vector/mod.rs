//! `__attribute__((vector_size))` and the like.
mod arm64;
mod ext;
mod lanes;
mod shuffle;
mod x64;

pub(crate) use arm64::lanes;
pub(crate) use lanes::letter_for;

use crate::expr::*;
use crate::features::*;
use crate::ir::*;
use crate::lex::{self, *};
use crate::sequence::Argument;
use crate::target::{Arch, System};
use crate::types::*;
use crate::*;

const MOST_BYTES: i64 = 1 << 15;

#[derive(Default)]
pub(crate) struct State {
    types: Vec<Ty>,
    pub(crate) may_be_operands_of_tests: bool,
    /// The value, the vector and the lanes that have last been named ahead of a parenthesis.
    pub(crate) ahead_of_parenthesis: Option<(u32, Ex, Vec<i64>)>,
}

/// What a vector consists of.
#[derive(Copy, Clone, PartialEq)]
pub(crate) struct Element {
    pub(crate) mt: u8,
    pub(crate) size: u32,
    pub(crate) is_unsigned: bool,
}

impl Element {
    pub(crate) fn is_float(self) -> bool {
        self.mt > I64
    }
    pub(crate) fn sign(self) -> char {
        if self.is_unsigned { 'u' } else { 's' }
    }

    fn signed(self) -> Element {
        Element {
            mt: UNSIGNED[self.size.ilog2() as usize] - (self.size < 4) as u8,
            size: self.size,
            is_unsigned: false,
        }
    }
}

/// By the logarithm of the size.
const UNSIGNED: [u8; 4] = [U8, U16, I32, I64];
const IN_REGISTER: [u8; 7] = [F32, F32, F32, F64, V128, V256, V512];

/// The type of a vector register with so many bytes.
fn in_register(size: u32) -> u8 {
    IN_REGISTER[size.ilog2() as usize]
}

pub(crate) fn size_of(mt: u8) -> u32 {
    MT_SIZE[mt as usize] as u32
}

/// A vector that may be read any number of times.
#[derive(Copy, Clone)]
struct Kept {
    n: u32,
    is_address: bool,
    ty: Ty,
}

/// What makes values that lie in vector registers, and has a number for each.
pub(crate) trait Registers {
    fn arch(&self) -> Arch;
    fn features_with(&self, ty: u8) -> Features;
    fn type_of(&self, n: u32) -> u8;
    /// One that is not volatile.
    fn is_load(&self, n: u32) -> bool;
    fn number_in(&self, n: u32) -> Option<i64>;
    /// Of 32 bits.
    fn number(&mut self, number: i64) -> u32;
    fn scalar(&mut self, op: u8, a: u32, b: u32) -> u32;
    fn ext(&mut self, mt: u8, n: u32) -> u32;
    fn insn(&mut self, ty: u8, description: &str, operands: &[u32]) -> u32;
    fn same_bits(&mut self, n: u32, to: u8) -> u32;
    fn value_of_bytes(&mut self, mt: u8, bytes: &[u8]) -> u32;
    fn bytes_of_constant(&mut self, n: u32) -> Option<[u8; 64]>;
    fn rereadable(&mut self, n: u32) -> u32;
}

impl Registers for Tu {
    fn arch(&self) -> Arch {
        self.g.options.target.arch
    }
    fn features_with(&self, ty: u8) -> Features {
        Tu::features_with(self, ty)
    }
    fn type_of(&self, n: u32) -> u8 {
        self.nd(n).ty
    }
    fn is_load(&self, n: u32) -> bool {
        self.nd(n).op == LOAD && self.nd(n).fl & F_VOL == 0
    }
    fn number_in(&self, n: u32) -> Option<i64> {
        self.is_const(n).then(|| self.nd(n).imm())
    }
    fn number(&mut self, number: i64) -> u32 {
        self.iconst(I32, number)
    }
    fn scalar(&mut self, op: u8, a: u32, b: u32) -> u32 {
        self.bin(op, I32, a, b)
    }
    fn ext(&mut self, mt: u8, n: u32) -> u32 {
        Tu::ext(self, mt, n)
    }
    fn insn(&mut self, ty: u8, description: &str, operands: &[u32]) -> u32 {
        Tu::insn(self, ty, description, operands)
    }
    fn same_bits(&mut self, n: u32, to: u8) -> u32 {
        Tu::same_bits(self, n, to)
    }
    fn value_of_bytes(&mut self, mt: u8, bytes: &[u8]) -> u32 {
        Tu::value_of_bytes(self, mt, bytes)
    }
    fn bytes_of_constant(&mut self, n: u32) -> Option<[u8; 64]> {
        Tu::bytes_of_constant(self, n)
    }
    fn rereadable(&mut self, n: u32) -> u32 {
        Tu::rereadable(self, n)
    }
}

impl dyn Registers + '_ {
    /// `k` is the token of the operator. None if there are no instructions for it.
    pub(crate) fn compute(&mut self, k: u8, e: Element, a: u32, b: u32) -> Option<u32> {
        match self.arch() {
            Arch::X64 => self.compute_on_x64(k, e, a, b),
            Arch::Arm64 => self.compute_on_arm64(k, e, a, b),
        }
    }

    pub(crate) fn shift_all(&mut self, k: u8, e: Element, a: u32, count: u32) -> Option<u32> {
        match self.arch() {
            Arch::X64 => self.shift_on_x64(k, e, a, count),
            Arch::Arm64 => Some(self.shift_on_arm64(k, e, a, count)),
        }
    }

    /// The first lanes, as many as a register of this type holds.
    pub(crate) fn convert(&mut self, from: Element, to: Element, ty: u8, n: u32) -> Option<u32> {
        match self.arch() {
            Arch::X64 => self.convert_on_x64(from, to, ty, n),
            Arch::Arm64 => self.convert_on_arm64(from, to, ty, n),
        }
    }

    /// The bits of `yes` where the lanes of the mask are set.
    pub(crate) fn blend(&mut self, mask: u32, yes: u32, no: u32) -> u32 {
        let ty = self.type_of(mask);
        match self.arch() {
            Arch::Arm64 => self.insn(ty, "=tRR bsl %0.16b,%2.16b,%3.16b", &[mask, yes, no]),
            _ if self.features_with(ty) & AVX == 0 => {
                self.insn(ty, "=toz ~pblendvb %3,%2,[%1,]%0", &[no, yes, mask])
            }
            _ => self.insn(ty, "=ror vpblendvb %3,%2,%1,%0", &[no, yes, mask]),
        }
    }

    /// Without the bits that are set in the mask.
    pub(crate) fn cleared(&mut self, a: u32, mask: u32) -> u32 {
        match self.arch() {
            Arch::X64 => self.sse("pandn", false, mask, a),
            Arch::Arm64 => self.neon("bic", 1, a, mask),
        }
    }

    /// Of floating point numbers.
    pub(crate) fn negative_of(&mut self, e: Element, a: u32) -> u32 {
        match self.arch() {
            Arch::X64 => self.negative_on_x64(e, a),
            Arch::Arm64 => self.neon1("fneg", e.size, a),
        }
    }
}

impl Tu {
    pub(crate) fn registers(&mut self) -> &mut dyn Registers {
        self
    }

    pub(crate) fn features_asked_for(&self) -> Features {
        match self.f.is_in_body {
            true => self.f.features,
            false => self.features.now,
        }
    }

    /// Where a value of this type is at hand.
    pub(crate) fn features_with(&self, ty: u8) -> Features {
        self.features_asked_for()
            | self.g.features_of_machine
            | match ty {
                V256 => AVX,
                V512 => AVX | AVX2 | AVX512F,
                _ => 0,
            }
    }

    /// Wherever this function runs.
    pub(crate) fn has_registers_for(&self, ty: u8) -> bool {
        let known = self.f.features | self.g.features_of_machine;
        match ty {
            V256 => known & AVX != 0,
            V512 => known & AVX512F != 0,
            _ => true,
        }
    }

    /// The processor may lack registers this wide.
    #[cold]
    pub(crate) extern "C" fn assign_without_register(&mut self, l: Ex, value: u32) -> Option<Ex> {
        let d = *self.nd(value);
        let needs = if d.ty == V256 { AVX } else { AVX512F };
        let is_zero = (d.op, d.b) == (FCONST, 0);
        if self.features_with(VOID) & needs != 0
            || l.ty & Q_VOL != 0
            || !(is_zero || (d.op == LOAD && d.fl & F_VOL == 0))
        {
            return None;
        }
        self.ir.nodes[value].ty = VOID;
        let ((first, again), size) = (self.twice(l.n), size_of(d.ty) as i64);
        let n = match is_zero {
            true => self.zero(first, size),
            false => self.copy(first, d.a, size),
        };
        Some(Ex {
            fl: X_NO_LVALUE,
            ..memx(self.comma(n, again), l.ty & !3)
        })
    }

    fn widest_register(&self) -> u32 {
        let asked_for = self.features_asked_for();
        if self.arch() == Arch::Arm64 {
            16
        } else if asked_for & AVX512F != 0 {
            64
        } else if asked_for & AVX != 0 || self.g.features_of_machine & AVX2 != 0 {
            32
        } else {
            16
        }
    }

    pub(crate) fn vector_of(&mut self, base: Ty, len: i64, needs_avx: bool) -> Res<Ty> {
        let b = *self.t(base);
        if !matches!(b.kind, KCHAR..=KLDOUBLE | KSOFT) || b.size < 0 {
            return self.err("bad type of vector elements");
        } else if len < 1 || len * b.size > MOST_BYTES {
            return self.err("bad size of a vector");
        }
        let size = (len as u64).next_power_of_two() as u32 * b.size as u32;
        let (target, asked_for) = (self.g.options.target, self.features_asked_for());
        let is_sole_float = len == 1 && !self.is_int(base);
        let mt = match size {
            _ if is_sole_float && target.arch == Arch::X64 && target.is_linux() => AGG,
            ..=4 => UNSIGNED[size.ilog2() as usize],
            _ if b.mt >= F80 => AGG,
            _ if size <= self.widest_register() || (needs_avx && size <= 64) => in_register(size),
            _ => AGG,
        };
        let may_be_in_register = matches!(size, 32 | 64) && b.mt < F80 && !needs_avx;
        let fl = (may_be_in_register && target.arch == Arch::X64) as u8 * TF_AS_FEATURES_ALLOW;
        let is_predefined = self.p < self.g.files[0].start as usize;
        self.g.may_need_constants |= !is_predefined;
        let is_same = |it: &&Ty| {
            let t = self.t(**it);
            t.base == base && t.len == len && t.mt == mt && t.fl == fl
        };
        if let Some(&known) = self.vectors.types.iter().find(is_same) {
            return Ok(known);
        }
        let most = match (target.arch, target.system) {
            (Arch::Arm64, _) => 16,
            (_, System::MacOs) => {
                16 << ((asked_for & AVX != 0) as u32 + (asked_for & AVX512F != 0) as u32)
            }
            _ => u32::MAX,
        };
        let ty = self.new_type(KVECTOR, mt, size as i64, size.min(most), base);
        (self.tm(ty).len, self.tm(ty).fl) = (len, fl);
        self.g.has_wide_vectors |= size > 16 && target.arch == Arch::X64;
        self.vectors.types.push(ty);
        Ok(ty)
    }

    fn vector_like(&mut self, base: Ty, len: i64, other: Ty) -> Res<Ty> {
        let is_wide = matches!(self.t(other).mt, V256 | V512);
        let fits = self.t(base).size.saturating_mul(len) <= self.t(other).size;
        self.vector_of(base, len, is_wide && fits)
    }

    /// None if no lane of a register holds it.
    fn element_of(&self, vector: Ty) -> Option<Element> {
        let t = self.t(self.t(vector).base);
        (t.mt <= F64).then_some(Element {
            mt: t.mt,
            size: t.size as u32,
            is_unsigned: t.fl & TF_UNSIGNED != 0,
        })
    }

    fn element_to_compute(&self, vector: Ty) -> Option<Element> {
        (self.element_of(vector)).filter(|_| !self.is_half(self.t(vector).base))
    }

    pub(crate) fn integer_of_size(&self, size: i64) -> Ty {
        match size {
            1 => T_SCHAR,
            2 => T_SHORT,
            4 => T_INT,
            8 if self.t(T_LONG).size == 8 => T_LONG,
            8 => T_LLONG,
            _ => T_I128,
        }
    }

    pub(crate) fn note_wide_vectors(&mut self, f: &FnIr) {
        let of_parameters = (0..f.nparams).map(|i| self.ir.extra[f.params + i * 4 + 3] as u8);
        let types = of_parameters.chain(self.ir.nodes.all().iter().map(|it| it.ty));
        let types = types.chain(self.ir.vars.all().iter().map(|it| it.mt));
        let calls = self.ir.nodes.all().iter().filter(|it| it.op == CALL);
        let results = calls.flat_map(|it| crate::abi::parts(self.ir.extra[it.b + 3] as u8));
        let types = types.chain(results.map(|it| it.1));
        let all = types.fold(0u32, |all, ty| all | 1 << ty);
        self.f.flags |= ((all >> V256 & 1) * FN_256) | ((all >> V512 & 1) * FN_512);
    }

    extern "C" fn keep_vector(&mut self, e: Ex) -> Kept {
        let is_address = e.k == E_MEM;
        Kept {
            n: self.rereadable(e.n),
            is_address,
            ty: e.ty,
        }
    }

    /// The part with this number, of those that have this type.
    fn part_of(&mut self, v: Kept, mt: u8, i: u32) -> u32 {
        if !v.is_address {
            return self.lane(v.n, mt, i);
        }
        let address = self.add_off(v.n, (i * size_of(mt)) as i64);
        let n = self.load(mt, address, v.ty & Q_VOL != 0);
        if mt <= F64
            && let Some(bytes) = self.bytes_of_constant(n)
        {
            return self.value_of_bytes(mt, &bytes);
        }
        let t = self.t(v.ty);
        if mt >= V128 && t.align >= size_of(mt) && !self.g.misplaces_vectors {
            self.ir.nodes[n].c = ALIGNED;
        }
        n
    }

    /// In a vector register, whatever the size.
    fn bytes_of(&mut self, v: Kept, size: u32, i: u32) -> u32 {
        if size >= 4 {
            return self.part_of(v, in_register(size), i);
        }
        let n = self.part_of(v, UNSIGNED[size.ilog2() as usize], i);
        self.same_bits(n, F32)
    }

    extern "C" fn element_at(&mut self, v: Kept, i: u32) -> Res<Ex> {
        let base = self.t(v.ty).base;
        if let Some(e) = self.element_of(v.ty) {
            return Ok(rvx(self.part_of(v, e.mt, i), base));
        }
        let address = self.address_of_vector(v);
        let address = self.add_off(address, i as i64 * self.t(base).size);
        self.rv(memx(address, base))
    }

    fn address_of_vector(&mut self, v: Kept) -> u32 {
        if v.is_address {
            return v.n;
        }
        let d = *self.nd(v.n);
        if d.op == LOAD && self.bytes_of_constant(v.n).is_some() {
            return d.a;
        }
        let room = self.address_of_temp(v.ty);
        let s = self.store(self.t(v.ty).mt, room, v.n, false);
        self.eval(s);
        room
    }

    /// The parts are alike, have `size` bytes each and lie in vector registers.
    extern "C" fn vector_of_parts(&mut self, ty: Ty, mut parts: Vec<u32>, mut size: u32) -> Ex {
        let t = *self.t(ty);
        let widest = match t.mt {
            AGG => self.widest_register().max(size),
            _ => t.size as u32,
        };
        while size < widest && parts.len() > 1 {
            parts = (parts.as_chunks().0.iter())
                .map(|&[low, high]| self.registers().join(low, high, size))
                .collect();
            size *= 2;
        }
        if t.mt != AGG {
            let n = self.same_bits(parts[0], vt_of(t.mt));
            return rvx(if t.mt < I32 { self.ext(t.mt, n) } else { n }, ty);
        }
        let known = parts.iter().map(|&it| self.bytes_of_constant(it));
        if let Some(known) = known.collect::<Option<Vec<_>>>() {
            let bytes = known.iter().flat_map(|it| &it[..size as usize]).copied();
            let at = (self.g.link).string(&bytes.collect::<Vec<_>>(), t.align.min(64) as u64);
            return temporary(self.gaddr(0, at as i64), ty);
        }
        let room = self.address_of_temp(ty);
        for (i, part) in parts.into_iter().enumerate() {
            let to = self.add_off(room, i as i64 * size as i64);
            let s = self.store(in_register(size), to, part, false);
            self.eval(s);
        }
        temporary(room, ty)
    }

    /// What is missing is zero.
    pub(crate) fn vector_from(&mut self, ty: Ty, elements: &[Ex]) -> Res<Ex> {
        let t = *self.t(ty);
        let Some(e) = self.element_of(ty) else {
            let (room, size) = (self.address_of_temp(ty), self.t(t.base).size);
            let zero = rvx(self.iconst(I32, 0), T_INT);
            for i in 0..t.size / size {
                let to = memx(self.add_off(room, i * size), t.base);
                let s = self.assign(to, *elements.get(i as usize).unwrap_or(&zero))?;
                self.discard(s)?;
            }
            return self.rv(temporary(room, ty));
        };
        let mut values = Vec::with_capacity(t.size as usize / e.size as usize);
        for &it in elements {
            values.push(self.conv(it, t.base)?);
        }
        let zero = self.value_of_bytes(e.mt, &[0; 8]);
        values.resize(t.size as usize / e.size as usize, zero);
        let size = (t.size as u32).min(16);
        let parts = (values.chunks((size / e.size) as usize))
            .map(|it| self.register_from(size, e.mt, it))
            .collect();
        Ok(self.vector_of_parts(ty, parts, size))
    }

    extern "C" fn vector_full_of(&mut self, ty: Ty, scalar: Ex) -> Res<Ex> {
        let t = *self.t(ty);
        if self.kind(scalar.ty) > KLDOUBLE && self.kind(scalar.ty) != KSOFT {
            return self.err("invalid operands");
        }
        let mut scalar = self.cast(scalar, t.base)?;
        let Some(e) = self.element_of(ty) else {
            scalar.n = self.rereadable(scalar.n);
            return self.vector_from(ty, &vec![scalar; t.len as usize]);
        };
        let size = self.size_of_parts(ty);
        let mut part = (self.registers()).splat(in_register(size), e.mt, scalar.n);
        if (size as i64) < t.size {
            part = self.rereadable(part);
        }
        Ok(self.vector_of_parts(ty, vec![part; t.size as usize / size as usize], size))
    }

    fn size_of_parts(&self, ty: Ty) -> u32 {
        let t = self.t(ty);
        match t.mt {
            AGG => self.widest_register().min(t.size as u32),
            _ => t.size as u32,
        }
    }

    /// Excess elements are dropped.
    pub(crate) fn list_of_elements(&mut self, end: u8, mut lanes_left: i64) -> Res<Vec<Ex>> {
        let (mut elements, base, turns) = (Vec::new(), self.args.n(), self.turns.n());
        while self.tok.k() != end {
            let (mark, has_braces) = (self.mark(), self.eat(LC)?);
            let e = self.assignment()?;
            let e = self.rv(e)?;
            if has_braces {
                self.eat(lex::COMMA)?;
                self.expect(RC)?;
            }
            if lanes_left <= 0 {
                self.rewind(mark);
            } else {
                self.args.push(e.n);
                self.turns
                    .push(self.turn_since(self.now(), Argument::InTurn));
                elements.push(e);
                lanes_left -= if self.is_vector(e.ty) {
                    self.t(e.ty).len
                } else {
                    1
                };
            }
            if !self.eat(lex::COMMA)? {
                break;
            }
        }
        self.expect(end)?;
        self.order_values(base, turns);
        for (e, &n) in elements
            .iter_mut()
            .zip(self.args.slice(base, self.args.n()))
        {
            e.n = n;
        }
        self.args.truncate(base);
        Ok(elements)
    }

    /// The opening brace has been read.
    #[cold]
    pub(crate) extern "C" fn vector_in_braces(&mut self, ty: Ty) -> Res<Ex> {
        if self.eat(DOT)? {
            let base = self.type_in_name_of_member()?;
            let other = self.vector_like(base, self.t(ty).size / self.t(base).size, ty)?;
            self.expect(ASSIGN)?;
            self.expect(LC)?;
            let e = self.vector_in_braces(other)?;
            self.eat(lex::COMMA)?;
            self.expect(RC)?;
            return self.cast_vector(e, ty);
        }
        let t = *self.t(ty);
        // The first member of `__m128i` is an array of them.
        let may_list_bytes = self.g.options.target.follows_microsoft()
            && self.arch() == Arch::X64
            && t.base == T_LLONG;
        let lanes = if may_list_bytes { t.size + 1 } else { t.len };
        let elements = self.list_of_elements(RC, lanes)?;
        if let [e] = elements[..]
            && self.is_vector(e.ty)
        {
            return self.cast_vector(e, ty);
        }
        let mut flat = Vec::with_capacity(elements.len());
        for e in elements {
            if !self.is_vector(e.ty) {
                flat.push(e);
                continue;
            }
            let v = self.keep_vector(e);
            for i in 0..self.t(e.ty).len as u32 {
                flat.push(self.element_at(v, i)?);
            }
        }
        let count = flat.len() as i64;
        if count <= t.len || count > t.size || !may_list_bytes {
            flat.truncate(t.len as usize);
            return self.vector_from(ty & !3, &flat);
        }
        let bytes = self.vector_like(T_SCHAR, t.size, ty)?;
        let e = self.vector_from(bytes, &flat)?;
        self.cast_vector(e, ty)
    }

    fn names_array_in_vector(&self) -> bool {
        matches!(self.spell(self.tok), [b'm' | b'n', ..])
    }

    /// Microsoft's vectors are unions of arrays like `m128i_u8`.
    fn type_in_name_of_member(&mut self) -> Res<Ty> {
        let name = self.identifier()?;
        let ty = match self.name(name) {
            _ if !self.g.options.target.follows_microsoft() => 0,
            [.., b'_', b'f', b'3', b'2'] => T_FLOAT,
            [.., b'_', b'f', b'6', b'4'] => T_DOUBLE,
            [.., b'_', b'i', b'8'] => T_CHAR,
            [.., b'_', b'u', b'8'] => T_UCHAR,
            [.., b'_', b'i', b'1', b'6'] => T_SHORT,
            [.., b'_', b'u', b'1', b'6'] => T_USHORT,
            [.., b'_', b'i', b'3', b'2'] => T_INT,
            [.., b'_', b'u', b'3', b'2'] => T_UINT,
            [.., b'_', b'i', b'6', b'4'] => T_LLONG,
            [.., b'_', b'u', b'6', b'4'] => T_ULLONG,
            _ => 0,
        };
        if ty == 0 {
            return self.err("struct or union required");
        }
        self.next()?;
        Ok(ty)
    }

    #[cold]
    pub(crate) extern "C" fn member_of_vector(&mut self, e: Ex) -> Res<Ex> {
        if self.t(e.ty).fl & TF_SPREADS != 0 && !self.names_array_in_vector() {
            return self.lanes_by_name(e);
        }
        let base = self.type_in_name_of_member()? | e.ty & 3;
        let (t, size) = (*self.t(e.ty), self.t(base).size);
        let address = match e.k {
            E_VAR => self.laddr(e.n, 0),
            E_MEM => e.n,
            _ => self.object_for_literal(e).n,
        };
        Ok(memx(
            address,
            match t.size / size {
                0 => return self.err("no such member"),
                1 if self.arch() == Arch::X64 => base,
                len => self.array_of(base, len)?,
            },
        ))
    }

    #[cold]
    pub(crate) extern "C" fn object_for_literal(&mut self, e: Ex) -> Ex {
        let t = *self.t(e.ty);
        let v = self.block_var(AGG, t.size as u32, t.align);
        let address = self.laddr(v, 0);
        let s = self.store(t.mt, address, e.n, false);
        self.eval(s);
        memx(address, e.ty)
    }

    /// The bits stay what they are.
    #[cold]
    pub(crate) extern "C" fn cast_vector(&mut self, e: Ex, to: Ty) -> Res<Ex> {
        let (e, to) = (self.rv(e)?, to & !3);
        let e = self.rounded(e)?;
        let (from, t) = (*self.t(e.ty), *self.t(to));
        if (from.kind <= KLDOUBLE || from.kind == KSOFT)
            && from.kind != KVOID
            && t.fl & TF_SPREADS != 0
        {
            return self.vector_full_of(to, e);
        }
        let is_bits = |it: &Type| matches!(it.kind, KBOOL..=KLDOUBLE | KPTR | KVECTOR | KSOFT);
        if from.size != t.size || !is_bits(&from) || !is_bits(&t) {
            return self.err("bad conversion from or to a vector");
        }
        if e.k == E_PAIR {
            let n = self.registers().join(e.n, e.aux, 8);
            if t.mt != AGG {
                return Ok(rvx(n, to));
            }
            let room = self.address_of_temp(to);
            let s = self.store(V128, room, n, false);
            return Ok(temporary(self.comma(s, room), to));
        } else if self.is_wide(to) {
            let v = self.keep_vector(e);
            let (low, high) = (self.part_of(v, I64, 0), self.part_of(v, I64, 1));
            let (n, aux) = (self.rereadable(low), self.rereadable(high));
            let k = E_PAIR;
            return Ok(Ex {
                k,
                aux,
                ..rvx(n, to)
            });
        }
        Ok(match (from.mt, t.mt) {
            (AGG, AGG) => Ex { ty: to, ..e },
            (AGG, _) => self.rv(memx(e.n, to | e.ty & Q_VOL))?,
            (_, AGG) => {
                let v = self.keep_vector(e);
                temporary(self.address_of_vector(v), to)
            }
            (F80, _) | (_, F80) => return self.err("bad conversion from or to a vector"),
            (_, ..I32) => rvx(self.ext(t.mt, e.n), to),
            _ => rvx(self.same_bits(e.n, t.mt), to),
        })
    }

    #[cold]
    pub(crate) extern "C" fn subscript_of_vector(&mut self, mut e: Ex) -> Res<Ex> {
        let end = self.now();
        self.next()?;
        let i = self.expr()?;
        let mut i = self.rv(i)?;
        if e.k == E_MEM && !e.is_only_value() {
            let mut address = rvx(e.n, self.t_voidp);
            self.order_operands(LB, address, [&mut address, &mut i], end);
            e.n = address.n;
        } else if e.k != E_VAR {
            self.order_operands(LB, e, [&mut e, &mut i], end);
        }
        self.expect(RB)?;
        if !self.is_int(i.ty) {
            return self.err("the index is no integer");
        }
        let t = *self.t(e.ty);
        let address = match e.k {
            E_VAR => self.laddr(e.n, 0),
            E_MEM => e.n,
            _ if e.fl & X_TEMP != 0 => self.object_for_literal(e).n,
            _ => {
                let v = Kept {
                    n: e.n,
                    is_address: false,
                    ty: e.ty,
                };
                let index = self.nd(i.n).imm();
                if self.is_const(i.n) && (0..t.len).contains(&index) {
                    return self.element_at(v, index as u32);
                }
                self.address_of_vector(v)
            }
        };
        let is_only_value = match e.k {
            E_VAR => false,
            E_MEM => e.is_only_value(),
            _ => e.fl & X_TEMP == 0,
        };
        let base = t.base | e.ty & 3;
        let first = rvx(address, self.ptr_to(base));
        Ok(Ex {
            fl: is_only_value as u8 * X_NO_LVALUE,
            ..memx(self.ptr_add(first, i, ADD)?.n, base)
        })
    }

    #[cold]
    pub(crate) extern "C" fn update_vector(&mut self, l: Ex, k: u8, r: Ex, post: bool) -> Res<Ex> {
        let n = if l.k == E_MEM { self.stash(l.n) } else { l.n };
        let l = Ex { n, ..l };
        let mut old = self.rv(l)?;
        if post && old.k == E_MEM {
            let room = temporary(self.address_of_temp(l.ty), l.ty & !3);
            let s = self.assign(room, old)?;
            self.discard(s)?;
            old = room;
        } else if post {
            old.n = self.stash(old.n);
        }
        let new = self.binop(k, old, r)?;
        let new = self.assign(l, new)?;
        if !post {
            return Ok(new);
        }
        self.discard(new)?;
        Ok(old)
    }

    #[cold]
    pub(crate) extern "C" fn unop_of_vector(&mut self, k: u8, e: Ex) -> Res<Ex> {
        let ty = e.ty & !3;
        if k == TILDE {
            let all = rvx(self.iconst(I32, -1), T_INT);
            return self.binop_of_vectors(CARET, e, all);
        } else if k == PLUS {
            return Ok(e);
        } else if self.is_half(self.t(ty).base) {
            let bits = self.vector_like(T_USHORT, self.t(ty).len, ty)?;
            let (e, sign) = (self.cast_vector(e, bits)?, self.iconst(I32, 0x8000));
            let e = self.binop_of_vectors(CARET, e, rvx(sign, T_INT))?;
            return self.cast_vector(e, ty);
        }
        if self.is_int(self.t(ty).base) {
            let zero = rvx(self.iconst(I32, 0), T_INT);
            return self.binop_of_vectors(MINUS, zero, e);
        }
        let Some(element) = self.element_of(ty) else {
            let (v, mut elements) = (self.keep_vector(e), Vec::new());
            for i in 0..self.t(ty).len as u32 {
                let it = self.element_at(v, i)?;
                elements.push(self.unop(k, it)?);
            }
            return self.vector_from(ty, &elements);
        };
        let (v, size) = (self.keep_if_in_parts(e), self.size_of_parts(ty));
        let mut parts = Vec::new();
        for i in 0..self.t(ty).size as u32 / size {
            let part = self.bytes_of(v, size, i);
            parts.push(
                match self.nd(part).ty == element.mt && self.arch() == Arch::Arm64 {
                    true => self.un(NEG, element.mt, 0, part),
                    false => self.registers().negative_of(element, part),
                },
            );
        }
        Ok(self.vector_of_parts(ty, parts, size))
    }

    extern "C" fn keep_if_in_parts(&mut self, e: Ex) -> Kept {
        if e.k == E_MEM {
            return self.keep_vector(e);
        }
        Kept {
            n: e.n,
            is_address: false,
            ty: e.ty,
        }
    }

    #[cold]
    pub(crate) extern "C" fn binop_of_vectors(&mut self, k: u8, mut l: Ex, mut r: Ex) -> Res<Ex> {
        // GCC compares without a sign if one has none.
        let goes_by_right = !self.is_vector(l.ty)
            || (matches!(k, LT..=NE)
                && self.is_vector(r.ty)
                && self.t(self.t(r.ty).base).fl & TF_UNSIGNED != 0
                && self.t(l.ty).mt == self.t(r.ty).mt
                && self.g.options.target.is_linux());
        let ty = if goes_by_right { r.ty } else { l.ty } & !3;
        let (t, element) = (*self.t(ty), self.element_to_compute(ty));
        let is_shift = matches!(k, lex::SHL | lex::SHR);
        if !self.is_int(t.base) && (is_shift || matches!(k, PERCENT | AMP | CARET | BAR)) {
            return self.err("invalid operands");
        }
        let mut count = None;
        if !self.is_vector(l.ty) {
            l = self.vector_full_of(ty, l)?;
        } else if is_shift && element.is_some() && self.is_int(r.ty) {
            count = Some(self.conv(r, T_INT)?);
        } else if !self.is_vector(r.ty) {
            r = self.vector_full_of(ty, r)?;
        } else if self.t(r.ty).size != self.t(l.ty).size || self.t(r.ty).len != self.t(l.ty).len {
            return self.err("the vectors differ in size");
        } else if self.t(r.ty).mt != t.mt {
            r = self.cast_vector(r, ty)?;
        }
        let mut result = ty;
        if matches!(k, LT..=NE) {
            result = self.vector_like(self.integer_of_size(self.t(t.base).size), t.len, ty)?;
            if t.fl & TF_SPREADS != 0 {
                result = self.vector_that_spreads(result);
            }
        }
        let Some(element) = element else {
            let (a, b) = (self.keep_vector(l), self.keep_vector(r));
            let mut elements = Vec::new();
            for i in 0..t.len as u32 {
                let (x, y) = (self.element_at(a, i)?, self.element_at(b, i)?);
                let e = self.binop(k, x, y)?;
                elements.push(self.as_lane(k, e));
            }
            return self.vector_from(result, &elements);
        };
        let (a, size) = (self.keep_if_in_parts(l), self.size_of_parts(ty));
        let mut parts = Vec::new();
        if let Some(count) = count {
            let count = self.rereadable(count);
            for i in 0..t.size as u32 / size {
                let x = self.bytes_of(a, size, i);
                parts.push(self.shift_all(k, element, size, x, count)?);
            }
        } else {
            let b = self.keep_if_in_parts(r);
            let most = size / element.size;
            for i in 0..t.size as u32 / size {
                let (x, y) = (self.bytes_of(a, size, i), self.bytes_of(b, size, i));
                let lanes = (t.len as u32).saturating_sub(i * most).min(most);
                parts.push(self.compute(k, element, lanes, x, y)?);
            }
        }
        Ok(self.vector_of_parts(result, parts, size))
    }

    /// What is true has all bits set.
    extern "C" fn as_lane(&mut self, k: u8, e: Ex) -> Ex {
        if k < LT {
            return e;
        }
        let zero = self.iconst(I32, 0);
        rvx(self.bin(SUB, I32, zero, e.n), T_INT)
    }

    fn scalar_type(e: Element) -> Ty {
        match e.mt {
            F32 => T_FLOAT,
            F64 => T_DOUBLE,
            _ => {
                [T_SCHAR, T_SHORT, T_INT, T_LLONG][e.size.ilog2() as usize]
                    + e.is_unsigned as u32 * 4
            }
        }
    }

    /// With so many lanes of two registers.
    fn compute(&mut self, k: u8, e: Element, lanes: u32, a: u32, b: u32) -> Res<u32> {
        if lanes == 0 {
            return Ok(a);
        }
        let (ty, known) = (self.nd(a).ty, self.bytes_of_constant(b));
        let size = (lanes * e.size).next_power_of_two();
        let are_known = known.is_some() && self.bytes_of_constant(a).is_some();
        if matches!(k, lex::SHL | lex::SHR)
            && let Some(count) = self.what_is_in_all_lanes(b, e, size)
        {
            let count = self.conv(rvx(count, Self::scalar_type(e)), T_INT)?;
            let count = self.rereadable(count);
            return self.shift_all(k, e, size, a, count);
        }
        if !are_known && lanes > 1 && !(e.is_float() && self.minds_spare_lanes(lanes, e)) {
            if let Some(n) = self.registers().compute(k, e, a, b) {
                return Ok(n);
            }
        }
        let (a, b) = (self.rereadable(a), self.rereadable(b));
        if ty > V128 {
            let half = lanes.min(size_of(ty - 1) / e.size);
            let (x, y) = (self.lane(a, ty - 1, 0), self.lane(b, ty - 1, 0));
            let low = self.compute(k, e, half, x, y)?;
            let (x, y) = (self.lane(a, ty - 1, 1), self.lane(b, ty - 1, 1));
            let high = self.compute(k, e, lanes - half, x, y)?;
            return Ok(self.registers().join(low, high, size_of(ty - 1)));
        }
        let (scalar, mut values) = (Self::scalar_type(e), Vec::new());
        let to = if k < LT { e } else { e.signed() };
        for i in 0..lanes {
            let (x, y) = (self.lane(a, e.mt, i), self.lane(b, e.mt, i));
            let value = self.binop(k, rvx(x, scalar), rvx(y, scalar))?;
            let value = self.as_lane(k, value);
            values.push(self.conv(value, Self::scalar_type(to))?);
        }
        let n = self.register_from(size, to.mt, &values);
        Ok(self.same_bits(n, ty))
    }

    /// What lies in them may raise exceptions.
    fn minds_spare_lanes(&self, lanes: u32, e: Element) -> bool {
        let least = if self.arch() == Arch::X64 { 16 } else { 8 };
        self.is_strict() && (lanes.count_ones() != 1 || lanes * e.size < least)
    }

    /// `count` may be read any number of times.
    fn shift_all(&mut self, k: u8, e: Element, size: u32, a: u32, count: u32) -> Res<u32> {
        let ty = self.nd(a).ty;
        if !self.is_const(count) || self.bytes_of_constant(a).is_none() {
            if let Some(n) = self.registers().shift_all(k, e, a, count) {
                return Ok(n);
            }
        }
        let a = self.rereadable(a);
        if ty > V128 {
            let (low, high) = (self.lane(a, ty - 1, 0), self.lane(a, ty - 1, 1));
            let half = size_of(ty - 1);
            let low = self.shift_all(k, e, half, low, count)?;
            let high = self.shift_all(k, e, half, high, count)?;
            return Ok(self.registers().join(low, high, half));
        }
        let (scalar, mut values) = (Self::scalar_type(e), Vec::new());
        for i in 0..size / e.size {
            let x = self.lane(a, e.mt, i);
            let value = self.binop(k, rvx(x, scalar), rvx(count, T_INT))?;
            values.push(self.conv(value, scalar)?);
        }
        let n = self.register_from(size, e.mt, &values);
        Ok(self.same_bits(n, ty))
    }

    fn what_is_in_all_lanes(&mut self, n: u32, e: Element, size: u32) -> Option<u32> {
        if let Some(bytes) = self.bytes_of_constant(n) {
            let (first, rest) = bytes[..size as usize].split_at(e.size as usize);
            let are_alike = rest.chunks(first.len()).all(|it| it == first);
            return are_alike.then(|| self.value_of_bytes(e.mt, &bytes));
        }
        self.source_of_splat(n, e.mt)
    }

    /// `__builtin_convertvector`
    pub(crate) extern "C" fn convert_vector(&mut self, e: Ex, to: Ty) -> Res<Ex> {
        let to = to & !3;
        if !self.is_vector(e.ty) || !self.is_vector(to) || self.t(e.ty).len != self.t(to).len {
            return self.err("vectors with the same number of elements required");
        }
        let len = self.t(to).len;
        let v = self.keep_vector(e);
        if let (Some(a), Some(b)) = (self.element_to_compute(e.ty), self.element_to_compute(to))
            && len > 1
            && (v.is_address || self.bytes_of_constant(v.n).is_none())
            && !((a.is_float() || b.is_float()) && self.minds_spare_lanes(len as u32, a))
        {
            if !a.is_float() && !b.is_float() && a.size >= b.size {
                let bytes = (0..self.t(to).size as u32).map(|i| i / b.size * a.size + i % b.size);
                return Ok(self.shuffle(&[v], &bytes.map(|it| it as i32).collect::<Vec<_>>(), to));
            } else if a == b {
                return self.cast_vector(e, to);
            }
            let larger = if a.size > b.size { e.ty } else { to };
            // By way of the integers for which there are instructions.
            let (whole, float) = if a.is_float() { (b, a) } else { (a, b) };
            let wanted = match self.arch() {
                Arch::X64 => 4,
                Arch::Arm64 => float.size,
            };
            if float.is_float() && !whole.is_float() && whole.size < wanted {
                let is_unsigned = whole.is_unsigned && self.arch() == Arch::Arm64;
                let base = self.integer_of_size(wanted as i64) + is_unsigned as u32 * 4;
                let between = self.vector_like(base, len, larger)?;
                let e = Ex { n: v.n, ..e };
                let e = self.convert_vector(e, between)?;
                return self.convert_vector(e, to);
            }
            let (all, size) = ((len as u32).next_power_of_two(), a.size.max(b.size));
            let mut lanes = self.size_of_parts(larger) / size;
            while lanes > 1 {
                let mut parts = Vec::new();
                for i in 0..all / lanes {
                    let part = self.bytes_of(v, lanes * a.size, i);
                    let ty = in_register(lanes * b.size);
                    parts.extend(self.registers().convert(a, b, ty, part));
                    if parts.is_empty() {
                        break;
                    }
                }
                if !parts.is_empty() {
                    return Ok(self.vector_of_parts(to, parts, lanes * b.size));
                } else if lanes * size <= 16 {
                    break;
                }
                lanes /= 2;
            }
        }
        let mut elements = Vec::new();
        for i in 0..len as u32 {
            elements.push(self.element_at(v, i)?);
        }
        self.vector_from(to, &elements)
    }

    /// The bytes of a value that is known by now, and zeros.
    pub(crate) fn bytes_of_constant(&mut self, n: u32) -> Option<[u8; 64]> {
        let (d, mut bytes) = (*self.nd(n), [0; 64]);
        let size = MT_SIZE[d.ty as usize] as usize;
        match d.op {
            FCONST if d.ty > F80 => bytes[..size].fill(d.b as u8),
            FCONST if d.ty == F32 => {
                bytes[..4].copy_from_slice(&(self.fval(n) as f32).to_le_bytes())
            }
            CONST => bytes[..size].copy_from_slice(&d.imm().to_le_bytes()[..size]),
            FCONST if d.ty == F64 => bytes[..8].copy_from_slice(&d.imm().to_le_bytes()),
            BITCAST => return self.bytes_of_constant(d.a),
            LOAD if d.fl & F_VOL == 0 && d.x != F80 && !matches!(d.x, I8 | I16) => {
                let (address, l) = (*self.nd(d.a), &mut self.g.link);
                let (size, offset) = (size_of(d.x), u32::try_from(address.imm()).ok()?);
                let at = match address.a {
                    _ if address.op != GADDR => return None,
                    0 => l.holds_literals(offset, size).then_some(offset)?,
                    g if !l.syms[g].is_known(self.in_static != 0) => return None,
                    g if offset.checked_add(size)? > l.syms[g].size => return None,
                    g => (l.syms[g].addr - l.base) as u32 + offset,
                };
                l.read(at, &mut bytes[..size as usize]);
            }
            _ => return None,
        }
        Some(bytes)
    }
}

extern "C" fn temporary(address: u32, ty: Ty) -> Ex {
    Ex {
        fl: X_TEMP,
        ..memx(address, ty)
    }
}
