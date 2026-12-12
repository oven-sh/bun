use crate::abi::{ABI_X87, parts};
use crate::inline::each_child;
use crate::ir::*;
use crate::*;

/// What is known of a variable whose address is taken.
#[derive(Copy, Clone)]
pub(crate) struct Cut {
    var: u32,
    edges: u128,  // an access starts or ends ahead of this byte
    inner: u128,  // an access goes on with this byte
    floats: u128, // by the first byte
    ints: u128,
    signed: u128,
    halves: u128,       // a register brings four bytes from here on
    vectors: [u128; 3], // by the type and the first byte
    brought: u8,        // the least type that a register brings
    shift: u32,         // what counts as a byte has so many, by the logarithm
    is_askew: bool,     // an access starts at no multiple of its size
    bad: bool,
    copied: bool,
    is_moved: bool, // as bytes, to here or from here
    first: u32,
    count: u32,
}
#[derive(Copy, Clone)]
pub(crate) struct Piece {
    pub(crate) of: u32,
    pub(crate) off: u32,
    pub(crate) var: u32,
}
fn bits(a: u32, b: u32) -> u128 {
    if a >= b {
        0
    } else {
        (u128::MAX >> (128 - (b - a))) << a
    }
}
const UNSIGNED: [u8; 9] = [0, U8, U16, 0, I32, 0, 0, 0, I64];

impl Tu {
    #[inline(always)]
    fn cut_of(&self, n: u32) -> Option<(u32, u32)> {
        let d = self.nd(n);
        (d.op == LADDR && self.ir.vars[d.a].addrs != 0).then(|| (self.ir.vars[d.a].addrs - 1, d.b))
    }
    fn touch(&mut self, c: u32, off: u32, size: u32, mt: u8) {
        let whole = self.ir.vars[self.cuts[c].var].size;
        let cut = &mut self.cuts[c];
        if off > whole || size > whole - off {
            cut.bad = true;
            return;
        }
        cut.is_askew |= mt != AGG && !off.is_multiple_of(size);
        cut.is_moved |= mt == AGG;
        if (off | size).trailing_zeros() < cut.shift {
            cut.bad = true;
            return;
        }
        let (off, size) = (off >> cut.shift, size >> cut.shift);
        cut.edges |= 1 << off | 1 << (off + size);
        if (V128..AGG).contains(&mt) {
            cut.vectors[(mt - V128) as usize] |= 1 << off;
        } else if mt != AGG {
            cut.inner |= bits(off + 1, off + size);
            *(if mt >= F32 {
                &mut cut.floats
            } else {
                &mut cut.ints
            }) |= 1 << off;
            cut.signed |= ((mt == I8 || mt == I16) as u128) << off;
            cut.bad |= mt == F80;
        }
    }
    fn touch_by_register(&mut self, c: u32, off: u32, mt: u8) {
        self.touch(c, off, MT_SIZE[mt as usize] as u32, mt);
        self.cuts[c].brought = self.cuts[c].brought.min(mt);
        self.cuts[c].halves |= ((mt == F32) as u128) << (off & 127);
    }
    fn survey_cuts(&mut self, n: u32) {
        let d = *self.nd(n);
        let mut skips = [false; 2];
        match d.op {
            LADDR => {
                if let Some((c, _)) = self.cut_of(n) {
                    self.cuts[c].bad = true;
                }
                return;
            }
            LOAD | STORE | RMW => {
                if let Some((c, off)) = self.cut_of(d.a) {
                    self.touch(c, off, MT_SIZE[d.x as usize] as u32, d.x);
                    self.cuts[c].bad |= d.op != RMW && d.fl & F_VOL != 0;
                    skips[0] = true;
                }
            }
            COPY | ZERO => {
                let (to, from) = (
                    self.cut_of(d.a),
                    if d.op == COPY { self.cut_of(d.b) } else { None },
                );
                if let Some((c, off)) = to {
                    self.touch(c, off, d.c, AGG);
                    skips[0] = true;
                }
                if let Some((c, off)) = from {
                    self.touch(c, off, d.c, AGG);
                    self.cuts[c].copied = true;
                    self.cuts[c].bad |= to.is_some_and(|t| t.0 == c);
                    skips[1] = true;
                    if let Some((other, at)) = to {
                        let both = [[c, off, other, at, d.c], [other, at, c, off, d.c]];
                        self.copies_between_cuts.extend(both);
                    }
                }
            }
            CALL if d.x & CALL_MULTI != 0 => {
                let (c, abi) = (
                    self.ir.vars[self.ir.extra[d.b + 2]].addrs,
                    self.ir.extra[d.b + 3] as u8,
                );
                if c != 0 {
                    self.cuts[c - 1].bad |= abi >= ABI_X87 || parts(abi).count() > 2;
                    parts(abi).for_each(|(off, mt)| self.touch_by_register(c - 1, off, mt));
                }
            }
            _ => {}
        }
        let mut skips = skips.into_iter();
        each_child!(d, self.ir.extra, |c| if skips.next() != Some(true)
            && matches!(self.nd(c).op, LADDR | LOAD..)
        {
            self.survey_cuts(c)
        });
    }
    /// What is only passed on is cut like where it comes from or goes to.
    fn spread_vectors(&mut self) {
        let copies = core::mem::take(&mut self.copies_between_cuts);
        for &[from, off, to, at, size] in copies.iter().chain(copies.iter().rev()) {
            let (known, other) = (self.cuts[from], self.cuts[to]);
            if known.vectors == [0; 3] || known.bad || other.bad || (off | at) % 16 != 0 {
                continue;
            }
            for i in (0..size).step_by(16) {
                let starts = |it: &u128| it >> ((off + i) >> known.shift) & 1 != 0;
                let Some(widest) = known.vectors.iter().rposition(starts) else {
                    continue;
                };
                let (mt, bytes) = (V128 + widest as u8, 16 << widest);
                let range = bits((at + i) >> other.shift, (at + i + bytes) >> other.shift);
                if i + bytes <= size
                    && (at + i) % bytes == 0
                    && other.brought >= mt
                    && !other.is_askew
                    && (other.floats | other.ints) & range == 0
                {
                    self.touch(to, at + i, bytes, mt);
                }
            }
        }
    }
    fn plan(&mut self, c: u32) {
        let cut = self.cuts[c];
        let v = self.ir.vars[cut.var];
        self.cuts[c].first = self.pieces.n();
        if v.mt != AGG {
            self.cuts[c].bad |= match v.mt {
                V128.. => cut.is_askew || (cut.is_moved && !self.has_registers_for(v.mt)),
                _ => cut.edges & bits(1, v.size) != 0,
            };
            self.pieces.push(Piece {
                of: cut.var,
                off: 0,
                var: cut.var,
            });
        }
        let mut at = if v.mt == AGG { 0 } else { v.size };
        let widest = cut.vectors.iter().rposition(|&it| it != 0);
        let is_unfit = |mt: u8| {
            cut.is_askew || cut.brought < mt || (cut.is_moved && !self.has_registers_for(mt))
        };
        if widest.is_some_and(|it| is_unfit(V128 + it as u8)) {
            (self.cuts[c].bad, at) = (true, v.size);
        }
        while at < v.size {
            let starts = |it: &u128| it >> (at >> cut.shift) & 1 != 0;
            let widest = cut.vectors.iter().rposition(starts);
            if widest.is_some() || cut.shift != 0 {
                let mt = V128 + widest.unwrap_or(0) as u8;
                let size = MT_SIZE[mt as usize] as u32;
                if widest.is_some() || cut.copied {
                    let var = self.new_var(mt, size, 16);
                    self.ir.vars[var].scope = v.scope;
                    let (of, off) = (cut.var, at);
                    self.pieces.push(Piece { of, off, var });
                }
                at += size;
                continue;
            }
            let cell_end = ((at | 7) + 1).min(v.size);
            let mixed = cut.edges & cut.inner & bits(at & !7, cell_end) != 0;
            let mut end = if mixed {
                cell_end
            } else {
                ((cut.edges & bits(at + 1, cell_end)) | 1 << cell_end).trailing_zeros()
            };
            let accessed = mixed || (cut.floats | cut.ints) >> at & 1 != 0;
            if !accessed {
                end = at + (1 << (end - at).ilog2().min((at | 8).trailing_zeros()));
            }
            let size = end - at;
            if cut.inner >> cell_end & 1 != 0
                || !size.is_power_of_two()
                || (mixed && cut.halves & bits(at & !7, cell_end) != 0)
            {
                self.cuts[c].bad = true;
                break;
            }
            if accessed || cut.copied {
                let mt = if !mixed && cut.floats >> at & 1 != 0 && cut.ints >> at & 1 == 0 {
                    if size == 4 { F32 } else { F64 }
                } else {
                    UNSIGNED[size as usize] - (size <= 2 && cut.signed >> at & 1 != 0) as u8
                };
                let var = self.new_var(mt, size, size);
                self.ir.vars[var].scope = v.scope;
                self.pieces.push(Piece {
                    of: cut.var,
                    off: at,
                    var,
                });
            }
            at = end;
        }
        if self.cuts[c].bad {
            self.pieces.truncate(self.cuts[c].first);
            self.ir.vars[cut.var].addrs = 0;
            return;
        }
        self.cuts[c].count = self.pieces.n() - self.cuts[c].first;
        self.ir.vars[cut.var].fl &= !V_ADDR;
    }
    /// The bits of a value, in an integer of 32 or 64 bits.
    pub(crate) fn raw_bits(&mut self, n: u32) -> u32 {
        let ty = self.nd(n).ty;
        if ty <= I64 {
            return n;
        }
        if self.nd(n).op == FCONST {
            let v = self.fval(n);
            return if ty == F32 {
                self.iconst(I32, (v as f32).to_bits() as i64)
            } else {
                self.iconst(I64, v.to_bits() as i64)
            };
        }
        self.un(BITCAST, ty - 2, 0, n)
    }
    /// The lower bits of an integer as a value of a type.
    pub(crate) fn from_bits(&mut self, n: u32, mt: u8) -> u32 {
        let want = if MT_SIZE[mt as usize] == 8 { I64 } else { I32 };
        let n = if self.nd(n).ty == want {
            n
        } else {
            self.trunc(n)
        };
        if mt < I32 {
            self.ext(mt, n)
        } else if mt <= I64 {
            n
        } else if self.is_const(n) {
            let v = self.nd(n).imm();
            if mt == F32 && f32::from_bits(v as u32).is_nan() {
                self.un(BITCAST, mt, 0, n)
            } else {
                self.fconst(
                    mt,
                    if mt == F32 {
                        f32::from_bits(v as u32) as f64
                    } else {
                        f64::from_bits(v as u64)
                    },
                )
            }
        } else {
            self.un(BITCAST, mt, 0, n)
        }
    }
    fn wide_bits(&mut self, n: u32, size: u32) -> u32 {
        let n = self.raw_bits(n);
        if size == 8 {
            return n;
        }
        let n = if size < 4 {
            self.ext(UNSIGNED[size as usize], n)
        } else {
            n
        };
        self.widen(n, true)
    }
    fn read(&mut self, c: u32, off: u32, mt: u8) -> u32 {
        let (cut, size) = (self.cuts[c], MT_SIZE[mt as usize] as u32);
        let mut sum = 0;
        for i in cut.first..cut.first + cut.count {
            let p = self.pieces[i];
            let v = self.ir.vars[p.var];
            if p.off >= off + size || p.off + v.size <= off {
                continue;
            }
            if mt >= V128 && (p.off > off || v.size < size || !(off - p.off).is_multiple_of(size)) {
                break;
            }
            let n = self.var_node(p.var);
            if v.mt >= V128 && v.mt != mt && p.off <= off && (off - p.off).is_multiple_of(size) {
                return self.lane(n, mt, (off - p.off) / size);
            } else if v.mt >= V128 && v.mt != mt {
                let (first, end) = (off.max(p.off), (off + size).min(p.off + v.size));
                for cell in (first - p.off) / 8..(end - p.off).div_ceil(8) {
                    let n = self.lane(n, I64, cell);
                    sum = self.add_bits(sum, n, p.off + cell * 8, off);
                }
                continue;
            }
            if p.off == off && v.size == size {
                if v.mt == mt {
                    return n;
                }
                let n = self.raw_bits(n);
                return self.from_bits(n, mt);
            }
            let mut n = self.wide_bits(n, v.size);
            if v.size < 8 && p.off + v.size < off + size {
                // The register of a piece that has never been set holds anything.
                let mask = self.iconst(I64, (1 << (v.size * 8)) - 1);
                n = self.bin(AND, I64, n, mask);
            }
            sum = self.add_bits(sum, n, p.off, off);
        }
        if mt >= V128 {
            let half = if mt == V128 { I64 } else { mt - 1 };
            let (low, high) = (self.read(c, off, half), self.read(c, off + size / 2, half));
            return self.registers().join(low, high, size / 2);
        }
        if sum == 0 {
            sum = self.iconst(I64, 0);
        }
        self.from_bits(sum, mt)
    }
    /// `n` has the bytes from `at` on, and `sum` those from `off` on.
    fn add_bits(&mut self, sum: u32, n: u32, at: u32, off: u32) -> u32 {
        let s = self.iconst(I32, off.abs_diff(at) as i64 * 8);
        let n = self.bin(if at < off { ir::SHR } else { ir::SHL }, I64, n, s);
        if sum == 0 {
            n
        } else {
            self.bin(OR, I64, sum, n)
        }
    }
    /// The bytes lie within one piece.
    fn write(&mut self, c: u32, off: u32, mt: u8, val: u32) -> u32 {
        let (cut, size) = (self.cuts[c], MT_SIZE[mt as usize] as u32);
        let Some(&p) = self
            .pieces
            .slice(cut.first, cut.first + cut.count)
            .iter()
            .find(|p| p.off <= off && off < p.off + self.ir.vars[p.var].size)
        else {
            return val;
        };
        let v = self.ir.vars[p.var];
        if v.size == size {
            if v.mt == mt {
                let val = if mt < I32 { self.ext(mt, val) } else { val };
                return self.set_var(p.var, val);
            }
            let n = self.raw_bits(val);
            let n = self.from_bits(n, v.mt);
            let n = self.set_var(p.var, n);
            let n = self.raw_bits(n);
            return self.from_bits(n, mt);
        }
        let (mut first, mut val) = (0, val);
        if self.nd(val).fl & F_SIDE != 0 {
            let ty = self.nd(val).ty;
            let t = self.new_var(ty, size.max(8), 8);
            (first, val) = (self.set_var(t, val), self.var_node(t));
        }
        if v.mt >= V128 {
            let old = self.var_node(p.var);
            let n = (self.registers()).with_lane(old, mt, (off - p.off) / size, val);
            let (n, back) = (self.set_var(p.var, n), self.read(c, off, mt));
            let n = self.comma(n, back);
            return self.comma(first, n);
        }
        let shift = (off - p.off) * 8;
        let (new, old) = (self.wide_bits(val, size), self.var_node(p.var));
        let old = self.wide_bits(old, v.size);
        let (s, keep) = (
            self.iconst(I32, shift as i64),
            self.iconst(I64, !(((1u64 << (size * 8)) - 1) << shift) as i64),
        );
        let (new, old) = (
            self.bin(ir::SHL, I64, new, s),
            self.bin(AND, I64, old, keep),
        );
        let n = self.bin(OR, I64, old, new);
        let n = self.from_bits(n, v.mt);
        let n = self.set_var(p.var, n);
        let back = self.read(c, off, mt);
        let n = self.comma(n, back);
        self.comma(first, n)
    }
    /// Calls `f` with the place and the type of each part of a range of bytes.
    fn parts(
        &mut self,
        c: u32,
        off: u32,
        size: u32,
        mut f: impl FnMut(&mut Self, u32, u8) -> u32,
    ) -> u32 {
        let cut = self.cuts[c];
        let mut all = 0;
        for i in cut.first..cut.first + cut.count {
            let p = self.pieces[i];
            let v = self.ir.vars[p.var];
            let (mut at, end) = (p.off.max(off), (p.off + v.size).min(off + size));
            while at < end {
                let mut n = 1 << (end - at).ilog2();
                if v.mt >= V128 {
                    n = n.min(1 << ((at - p.off) | v.size).trailing_zeros());
                }
                let s = f(
                    self,
                    at,
                    if n == v.size {
                        v.mt
                    } else if n > 8 {
                        V128 + (n / 32) as u8
                    } else {
                        UNSIGNED[n as usize]
                    },
                );
                all = self.comma(all, s);
                at += n;
            }
        }
        all
    }
    /// While the pieces of a variable are written, or read.
    fn reusable(&mut self, n: u32, c: u32) -> (u32, u32) {
        let (d, cut) = (self.nd(n), self.cuts[c]);
        let base = self.nd(if d.op == ADD { d.a } else { n });
        let mut pieces = self.pieces.slice(cut.first, cut.first + cut.count).iter();
        if self.is_simple(n) && !(base.op == VAR && pieces.any(|it| it.var == base.a)) {
            return (0, n);
        }
        let t = self.new_var(I64, 8, 8);
        (self.set_var(t, n), self.var_node(t))
    }
    fn rewrite(&mut self, n: u32) {
        let d = *self.nd(n);
        each_child!(d, self.ir.extra, |c| if self.nd(c).op >= LOAD {
            self.rewrite(c)
        });
        let mut new = u32::MAX;
        match d.op {
            LOAD | STORE | RMW => {
                if let Some((c, off)) = self.cut_of(d.a) {
                    new = if d.op == LOAD {
                        self.read(c, off, d.x)
                    } else if d.op == STORE {
                        self.write(c, off, d.x, d.b)
                    } else {
                        let mut old = self.read(c, off, d.x);
                        let (mut first, post) = (0, d.fl & F_POST != 0);
                        if post {
                            let t = self.new_var(d.ty, 8, 8);
                            (first, old) = (self.set_var(t, old), self.var_node(t));
                        }
                        let v = self.bin_with(d.c as u8, d.ty, (d.c >> 8) as u8, old, d.b);
                        let w = self.write(c, off, d.x, v);
                        let w = if post { self.comma(w, old) } else { w };
                        self.comma(first, w)
                    };
                }
            }
            COPY | ZERO => {
                let (to, from) = (
                    self.cut_of(d.a),
                    if d.op == COPY { self.cut_of(d.b) } else { None },
                );
                match (to, from) {
                    (Some((c, off)), _) if d.op == ZERO => {
                        new = self.parts(c, off, d.c, |s, at, mt| {
                            let v = s.value_of_bytes(mt, &[d.b as u8; 64]);
                            s.write(c, at, mt, v)
                        })
                    }
                    (Some((c, off)), Some((c2, off2))) => {
                        new = self.parts(c, off, d.c, |s, at, mt| {
                            let v = s.read(c2, off2 + at - off, mt);
                            s.write(c, at, mt, v)
                        })
                    }
                    (Some((c, off)), None) => {
                        let (first, a) = self.reusable(d.b, c);
                        new = self.parts(c, off, d.c, |s, at, mt| {
                            let a = s.add_off(a, (at - off) as i64);
                            let v = s.load(mt, a, false);
                            s.write(c, at, mt, v)
                        });
                        new = self.comma(first, new);
                    }
                    (None, Some((c, off))) => {
                        let (first, a) = self.reusable(d.a, c);
                        new = self.parts(c, off, d.c, |s, at, mt| {
                            let (a, v) = (s.add_off(a, (at - off) as i64), s.read(c, at, mt));
                            s.store(mt, a, v, false)
                        });
                        new = self.comma(first, new);
                    }
                    _ => {}
                }
            }
            ZEXT if self.nd(d.a).op == VAR => {
                let v = self.nd(d.a).a;
                self.ir.vars[v].fl |= V_ZEXT;
            }
            CALL if d.x & (CALL_MULTI | CALL_PAIR) == CALL_MULTI => {
                let c = self.ir.vars[self.ir.extra[d.b + 2]].addrs;
                if c != 0 {
                    let second = parts(self.ir.extra[d.b + 3] as u8).nth(1);
                    let lo = self.piece_at(c - 1, 0);
                    let hi = self.piece_at(c - 1, second.map_or(8, |part| part.0));
                    self.ir.extra[d.b + 2] = lo;
                    self.ir.extra[d.b + 3] |= hi << 8;
                    self.ir.nodes[n].x |= CALL_PAIR;
                }
            }
            _ => {}
        }
        if new != u32::MAX {
            self.ir.nodes[n] = self.ir.nodes[new];
        } else {
            self.count_registers_again(n);
        }
    }
    #[inline(always)]
    fn count_registers_again(&mut self, n: u32) {
        let (d, mut most, mut twice, mut fl) = (*self.nd(n), 0, false, 0);
        each_child!(d, self.ir.extra, |c| {
            let k = self.nd(c).fl >> 4;
            twice = k == most || (twice && k < most);
            most = most.max(k);
            fl |= self.nd(c).fl & F_TRAP;
        });
        if d.op != CALL {
            self.ir.nodes[n].fl =
                d.fl & 15 | fl | (d.fl >> 4).max((most + twice as u8).min(15)) << 4;
        }
    }
    fn aligned_address(&mut self, v: u32, off: i64) -> u32 {
        let align = self.ir.vars[v].align;
        let end = self.mk(LADDR, I64, 0, 1, v, align - 1, 0);
        let mask = self.iconst(I64, -(align as i64));
        let start = self.mk2(AND, I64, 0, 0, end, mask, 0);
        self.ir.nodes[start].fl = 0x10;
        self.add_off(start, off)
    }
    fn realign_in(&mut self, n: u32) {
        let d = *self.nd(n);
        each_child!(d, self.ir.extra, |c| self.realign_in(c));
        if !matches!(d.op, VAR | SETVAR | POSTSET | LADDR) {
            return self.count_registers_again(n);
        } else if self.ir.vars[d.a].addrs == 0 || (d.op == LADDR && d.x != 0) {
            return;
        }
        let off = if d.op == LADDR { d.b as i32 as i64 } else { 0 };
        let address = self.aligned_address(d.a, off);
        let is_volatile = self.ir.vars[d.a].fl & V_VOLATILE != 0;
        let new = match d.op {
            LADDR => address,
            VAR => self.load(d.x, address, is_volatile),
            SETVAR => self.store(d.x, address, d.b, is_volatile),
            _ => {
                let t = self.new_var(d.ty, 16, 16);
                let old = self.load(d.x, address, is_volatile);
                let (old, new) = (
                    self.set_var(t, old),
                    self.store(d.x, address, d.b, is_volatile),
                );
                let (both, again) = (self.comma(old, new), self.var_node(t));
                self.comma(both, again)
            }
        };
        self.ir.nodes[n] = self.ir.nodes[new];
    }
    /// The frame is aligned to 16 bytes. What wants more gets room to move in.
    pub(crate) fn realign(&mut self, f: &mut FnIr) {
        self.realigned.clear();
        let wants_more = |d: &Var| d.align > 16 && d.fl & V_ADDR != 0;
        if !self.ir.vars.all().iter().any(wants_more) {
            return;
        }
        let (old, mut on_stack) = (self.ir.stmts.n(), Vec::new());
        (self.f.scope, self.f.weight) = (f.scope0, 16);
        for at in (f.params..).step_by(4).take(f.nparams as usize) {
            let [v, place, off, mt] = [0, 1, 2, 3].map(|k| self.ir.extra[at + k]);
            if place >= A_STACK {
                on_stack.push(v);
            } else if wants_more(&self.ir.vars[v]) {
                let t = self.new_var(mt as u8, MT_SIZE[mt as usize].max(8) as u32, 16);
                (self.ir.extra[at], self.ir.extra[at + 2]) = (t, 0);
                let (to, value) = (self.aligned_address(v, off as i64), self.var_node(t));
                let s = self.store(mt as u8, to, value, false);
                self.stmt(S_EVAL, 0, s, 0);
            }
        }
        for v in 1..self.ir.vars.n() {
            let d = self.ir.vars[v];
            if d.mt == AGG && (wants_more(&d) || wants_more(&self.ir.vars[d.same])) {
                self.ir.vars[v].same = 0;
            }
            let moves = wants_more(&d) && !on_stack.contains(&v);
            self.ir.vars[v].addrs = moves as u32;
            if moves {
                self.realigned.push(v);
            }
        }
        for i in 0..f.stmt1 {
            let s = self.ir.stmts[i];
            self.f.weight = s.pad as u32;
            match s.op {
                S_NOP | S_LABEL | S_JMP => {}
                S_SCOPE => self.f.scope = s.a,
                S_RET2 => [s.a, s.b].into_iter().for_each(|n| self.realign_in(n)),
                _ => self.realign_in(s.a),
            }
        }
        for &v in &self.realigned {
            let d = &mut self.ir.vars[v];
            (d.mt, d.size, d.align) = (AGG, d.size + d.align, 16);
        }
        let n = self.ir.stmts.n();
        self.ir.stmts.slice_mut(0, n).rotate_left(old as usize);
        (f.stmt1, f.var1, f.node1) = (n, self.ir.vars.n(), self.ir.nodes.n());
    }
    fn piece_at(&mut self, c: u32, off: u32) -> u32 {
        let cut = self.cuts[c];
        let v = self
            .pieces
            .slice(cut.first, cut.first + cut.count)
            .iter()
            .find(|p| p.off == off)
            .map_or(0, |p| p.var);
        self.ir.vars[v].weight = self.ir.vars[v].weight.saturating_add(self.f.weight);
        v
    }
    /// A variable in memory that is only accessed directly becomes a number of scalars.
    pub(crate) fn split(&mut self, f: &mut FnIr, all: bool) {
        self.cuts.clear();
        self.pieces.clear();
        for v in 1..f.var1 {
            let d = &mut self.ir.vars[v];
            d.addrs = 0;
            if d.fl & (V_ADDR | V_VOLATILE) == V_ADDR
                && ((1..=120).contains(&d.size)
                    || (d.align >= 16
                        && d.size <= 120 * 16
                        && d.size.is_multiple_of(16)
                        && d.size != 0))
                && d.mt != F80
                && (all || d.fl & V_ESCAPES == 0)
                && v != f.save_area
            {
                d.addrs = self.cuts.add(Cut {
                    var: v,
                    edges: 0,
                    inner: 0,
                    floats: 0,
                    ints: 0,
                    signed: 0,
                    halves: 0,
                    vectors: [0; 3],
                    brought: AGG,
                    shift: if d.size > 120 { 4 } else { 0 },
                    is_askew: false,
                    bad: false,
                    copied: false,
                    is_moved: false,
                    first: 0,
                    count: 0,
                }) + 1;
            }
        }
        if self.cuts.is_empty() || f.flags & FN_TWICE != 0 {
            return;
        }
        for i in 0..f.nparams {
            let p = [0, 1, 2, 3].map(|k| self.ir.extra[f.params + i * 4 + k]);
            let c = self.ir.vars[p[0]].addrs;
            if c != 0 && self.ir.vars[p[0]].mt == AGG {
                if p[1] >= A_STACK {
                    self.cuts[c - 1].bad = true
                } else {
                    self.touch_by_register(c - 1, p[2], p[3] as u8)
                }
            }
        }
        let mut first_good = 0;
        for i in 0..f.stmt1 {
            let s = self.ir.stmts[i];
            match s.op {
                S_NOP | S_LABEL | S_JMP | S_SCOPE => continue,
                S_RET2 => [s.a, s.b].into_iter().for_each(|n| self.survey_cuts(n)),
                _ => self.survey_cuts(s.a),
            }
            while first_good < self.cuts.n() && self.cuts[first_good].bad {
                first_good += 1;
            }
            if first_good == self.cuts.n() {
                break;
            }
        }
        self.spread_vectors();
        for c in 0..self.cuts.n() {
            if self.cuts[c].bad {
                self.ir.vars[self.cuts[c].var].addrs = 0
            } else {
                self.plan(c)
            }
        }
        if self.cuts.all().iter().all(|c| c.bad) {
            return;
        }
        self.f.weight = 16;
        for i in 0..f.nparams {
            let at = f.params + i * 4;
            let d = self.ir.vars[self.ir.extra[at]];
            if d.addrs != 0 && d.mt == AGG {
                self.ir.extra[at] = self.piece_at(d.addrs - 1, self.ir.extra[at + 2]);
                self.ir.extra[at + 2] = 0;
            }
        }
        self.f.scope = f.scope0;
        for i in 0..f.stmt1 {
            let s = self.ir.stmts[i];
            self.f.weight = s.pad as u32;
            match s.op {
                S_NOP | S_LABEL | S_JMP => {}
                S_SCOPE => self.f.scope = s.a,
                S_RET2 => [s.a, s.b].into_iter().for_each(|n| self.rewrite(n)),
                _ => self.rewrite(s.a),
            }
        }
        // A copy of a variable is that variable if they have been cut in the same way.
        for c in self.cuts.all() {
            let d = self.ir.vars[c.var];
            if d.mt == AGG && d.same != 0 && (!c.bad || self.ir.vars[d.same].addrs != 0) {
                self.ir.vars[c.var].same = 0;
            }
        }
        for v in 1..f.var1 {
            let d = self.ir.vars[v];
            if d.same != 0 && self.ir.vars[d.same].addrs != 0 {
                self.ir.vars[v].same = 0;
            }
        }
        (f.var1, f.node1) = (self.ir.vars.n(), self.ir.nodes.n());
    }
}
