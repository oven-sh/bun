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
    halves: u128, // a register brings four bytes from here on
    bad: bool,
    copied: bool,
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
        cut.edges |= 1 << off | 1 << (off + size);
        if mt != AGG {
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
        self.cuts[c].halves |= ((mt == F32) as u128) << off;
    }
    fn survey_cuts(&mut self, n: u32) {
        let d = *self.nd(n);
        let mut skip = [0; 2];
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
                    skip[0] = d.a;
                }
            }
            COPY | ZERO => {
                let (to, from) = (
                    self.cut_of(d.a),
                    if d.op == COPY { self.cut_of(d.b) } else { None },
                );
                if let Some((c, off)) = to {
                    self.touch(c, off, d.c, AGG);
                    skip[0] = d.a;
                }
                if let Some((c, off)) = from {
                    self.touch(c, off, d.c, AGG);
                    self.cuts[c].copied = true;
                    self.cuts[c].bad |= to.is_some_and(|t| t.0 == c);
                    skip[1] = d.b;
                }
            }
            CALL if d.x & CALL_MULTI != 0 => {
                let (c, abi) = (
                    self.ir.vars[self.ir.extra[d.b + 2]].addrs,
                    self.ir.extra[d.b + 3] as u8,
                );
                if c != 0 {
                    self.cuts[c - 1].bad |= abi == ABI_X87 || parts(abi).count() > 2;
                    parts(abi).for_each(|(off, mt)| self.touch_by_register(c - 1, off, mt));
                }
            }
            _ => {}
        }
        each_child!(d, self.ir.extra, |c| if c != skip[0] && c != skip[1] {
            self.survey_cuts(c)
        });
    }
    fn plan(&mut self, c: u32) {
        let cut = self.cuts[c];
        let v = self.ir.vars[cut.var];
        self.cuts[c].first = self.pieces.n();
        if v.mt != AGG {
            self.cuts[c].bad |= cut.edges & bits(1, v.size) != 0;
            self.pieces.push(Piece {
                of: cut.var,
                off: 0,
                var: cut.var,
            });
        }
        let mut at = if v.mt == AGG { 0 } else { v.size };
        while at < v.size {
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
    fn from_bits(&mut self, n: u32, mt: u8) -> u32 {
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
            let n = self.var_node(p.var);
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
            let s = self.iconst(I32, off.abs_diff(p.off) as i64 * 8);
            let n = self.bin(if p.off < off { ir::SHR } else { ir::SHL }, I64, n, s);
            sum = if sum == 0 {
                n
            } else {
                self.bin(OR, I64, sum, n)
            };
        }
        if sum == 0 {
            sum = self.iconst(I64, 0);
        }
        self.from_bits(sum, mt)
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
        self.comma(n, back)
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
                let n = 1 << (end - at).ilog2();
                let s = f(
                    self,
                    at,
                    if n == v.size {
                        v.mt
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
    fn reusable(&mut self, n: u32) -> (u32, u32) {
        if self.is_simple(n) {
            return (0, n);
        }
        let t = self.new_var(I64, 8, 8);
        (self.set_var(t, n), self.var_node(t))
    }
    fn rewrite(&mut self, n: u32) {
        let d = *self.nd(n);
        each_child!(d, self.ir.extra, |c| self.rewrite(c));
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
                        let v = self.bin(d.c as u8, d.ty, old, d.b);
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
                            let v = s.iconst(I64, (d.b as u64 * 0x0101_0101_0101_0101) as i64);
                            let v = s.from_bits(v, mt);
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
                        let (first, a) = self.reusable(d.b);
                        new = self.parts(c, off, d.c, |s, at, mt| {
                            let a = s.add_off(a, (at - off) as i64);
                            let v = s.load(mt, a, false);
                            s.write(c, at, mt, v)
                        });
                        new = self.comma(first, new);
                    }
                    (None, Some((c, off))) => {
                        let (first, a) = self.reusable(d.a);
                        new = self.parts(c, off, d.c, |s, at, mt| {
                            let (a, v) = (s.add_off(a, (at - off) as i64), s.read(c, at, mt));
                            s.store(mt, a, v, false)
                        });
                        new = self.comma(first, new);
                    }
                    _ => {}
                }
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
            let (mut most, mut twice) = (0, false);
            each_child!(d, self.ir.extra, |c| {
                let k = self.nd(c).fl >> 4;
                twice = k == most || (twice && k < most);
                most = most.max(k);
            });
            if d.op != CALL {
                self.ir.nodes[n].fl =
                    d.fl & 15 | (d.fl >> 4).max((most + twice as u8).min(15)) << 4;
            }
        }
    }
    fn piece_at(&mut self, c: u32, off: u32) -> u32 {
        let cut = self.cuts[c];
        let v = self
            .pieces
            .slice(cut.first, cut.first + cut.count)
            .iter()
            .find(|p| p.off == off)
            .map_or(0, |p| p.var);
        self.ir.vars[v].weight += self.f.weight;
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
                && (1..=120).contains(&d.size)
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
                    bad: false,
                    copied: false,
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
        for i in 0..f.stmt1 {
            let s = self.ir.stmts[i];
            match s.op {
                S_NOP | S_LABEL | S_JMP | S_SCOPE => {}
                S_RET2 => [s.a, s.b].into_iter().for_each(|n| self.survey_cuts(n)),
                _ => self.survey_cuts(s.a),
            }
        }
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
            if d.mt == AGG && d.same != 0 && self.ir.vars[d.same].addrs != 0 {
                self.ir.vars[v].same = 0;
            }
        }
        (f.var1, f.node1) = (self.ir.vars.n(), self.ir.nodes.n());
    }
}
