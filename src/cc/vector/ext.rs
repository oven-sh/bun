//! What only vectors with the attribute `ext_vector_type` can do.
use super::*;
use crate::util::lossy;

/// The lanes for which a name like `xy`, `s01` or `hi` stands. What lies behind three lanes is -1.
fn lanes_named(name: &[u8], len: i64) -> Option<Vec<i64>> {
    let half = (len + 1) / 2;
    let every = |first: i64, step: i64| {
        let lanes = (0..half).map(|i| first + i * step);
        Some(lanes.map(|it| if it < len { it } else { -1 }).collect())
    };
    let (letters, name): (&[u8], _) = match name {
        b"lo" => return every(0, 1),
        b"hi" => return every(half, 1),
        b"even" => return every(0, 2),
        b"odd" => return every(1, 2),
        [b's' | b'S', digits @ ..] => (b"0123456789abcdef", digits.to_ascii_lowercase()),
        [b'r' | b'g' | b'b' | b'a', ..] => (b"rgba", name.to_vec()),
        _ => (b"xyzw", name.to_vec()),
    };
    let lane = |&c: &u8| bun_highway::narrow::index_of_char(letters, c).map(|it| it as i64);
    let lanes: Vec<i64> = name.iter().map(lane).collect::<Option<_>>()?;
    (!lanes.is_empty() && lanes.iter().all(|&it| it < len)).then_some(lanes)
}

impl Tu {
    pub(crate) fn vector_that_spreads(&mut self, plain: Ty) -> Ty {
        self.vectors.may_be_operands_of_tests = true;
        let of = |it: &Type| (it.base, it.len, it.mt, it.align, it.fl);
        let wanted = of(&Type {
            fl: self.t(plain).fl | TF_SPREADS,
            ..*self.t(plain)
        });
        let mut known = self.vectors.types.iter();
        if let Some(&it) = known.find(|it| of(self.t(**it)) == wanted) {
            return it;
        }
        let ty = self.clone_type(plain);
        self.tm(ty).fl |= TF_SPREADS;
        self.vectors.types.push(ty);
        ty
    }

    /// All bits are set in the lanes of which it holds.
    #[cold]
    pub(crate) extern "C" fn compared_with_zero(&mut self, k: u8, e: Ex) -> Res<Ex> {
        let e = self.rv(e)?;
        if self.is_vector(e.ty) && self.t(e.ty).fl & TF_SPREADS == 0 {
            return self.err_about("scalar required, not", e.ty);
        }
        let zero = rvx(self.iconst(I32, 0), T_INT);
        self.binop(k, e, zero)
    }

    extern "C" fn holds_in_lanes(&mut self, e: Ex) -> Res<Ex> {
        let e = self.rv(e)?;
        if self.is_vector(e.ty) {
            return self.compared_with_zero(NE, e);
        }
        let holds = rvx(self.truth(e)?, T_LLONG);
        let holds = rvx(self.conv(holds, T_BOOL)?, T_BOOL);
        self.unop(MINUS, holds)
    }

    /// Behind `&&` or `||`.
    #[cold]
    pub(crate) extern "C" fn logical_of_vectors(&mut self, l: Ex, is_or: bool, p: u8) -> Res<Ex> {
        let l = self.holds_in_lanes(l)?;
        let l = self.kept_value(l)?;
        let r = self.operand_above(p)?;
        let r = self.holds_in_lanes(r)?;
        self.binop(if is_or { BAR } else { AMP }, l, r)
    }

    /// The scalar is kept in place of skipping the vector.
    #[cold]
    pub(crate) extern "C" fn logical_with_vector(
        &mut self,
        mut l: Ex,
        skip: u32,
        is_or: bool,
        r: Ex,
    ) -> Res<Ex> {
        if l.k == E_COND {
            return self.err_about("scalar required, not", r.ty);
        } else if !self.is_const(l.n) {
            self.ir.stmts[skip].op = S_NOP;
            l.n = self.evaluate_at(skip, l.n);
        }
        let (l, r) = (self.holds_in_lanes(l)?, self.holds_in_lanes(r)?);
        self.binop(if is_or { BAR } else { AMP }, l, r)
    }

    /// Behind the question mark. The highest bit of each lane decides.
    #[cold]
    pub(crate) extern "C" fn choice_by_lanes(&mut self, c: Ex) -> Res<Ex> {
        let whole = self.kept_value(c)?;
        let (c, t) = (whole, *self.t(whole.ty));
        if !self.is_int(t.base) || t.fl & TF_SPREADS == 0 {
            return self.err_about("scalar required, not", c.ty);
        }
        let signed = self.vector_like(self.integer_of_size(self.t(t.base).size), t.len, c.ty)?;
        let signed = self.vector_that_spreads(signed);
        let c = self.cast_vector(c, signed)?;
        let mask = self.compared_with_zero(LT, c)?;
        let mask = self.kept_value(mask)?;
        let a = match self.tok.k() {
            COLON => whole,
            _ => self.expr()?,
        };
        let a = self.kept_value(a)?;
        self.expect(COLON)?;
        let b = self.conditional()?;
        let b = self.rv(b)?;
        let ty = match [a.ty, b.ty].into_iter().find(|&it| self.is_vector(it)) {
            Some(ty) => ty & !3,
            None => {
                let element = match (a.ty ^ b.ty) & !3 {
                    0 => a.ty & !3,
                    _ => self.common_type(a.ty, b.ty)?,
                };
                let plain = self.vector_like(element, t.len, c.ty)?;
                self.vector_that_spreads(plain)
            }
        };
        let (a, b) = (self.cast(a, ty)?, self.cast(b, ty)?);
        let (a, b) = (self.cast_vector(a, mask.ty)?, self.cast_vector(b, mask.ty)?);
        let b = self.kept_value(b)?;
        let differ = self.binop(CARET, a, b)?;
        let differ = self.binop(AMP, differ, mask)?;
        let chosen = self.binop(CARET, differ, b)?;
        self.cast_vector(chosen, ty)
    }

    /// Behind the dot.
    pub(super) extern "C" fn lanes_by_name(&mut self, e: Ex) -> Res<Ex> {
        let all: Vec<i64> = (0..self.t(e.ty).len).collect();
        let lanes = self.named_among(&all)?;
        self.lanes_of(e, lanes)
    }

    fn named_among(&mut self, lanes: &[i64]) -> Res<Vec<i64>> {
        let name = self.identifier()?;
        let Some(among) = lanes_named(self.name(name), lanes.len() as i64) else {
            return self.err(&format!("{} names no lanes", lossy(self.name(name))));
        };
        self.next()?;
        let lane = |&it: &i64| lanes.get(it as usize).copied().unwrap_or(-1);
        Ok(among.iter().map(lane).collect())
    }

    /// They are as much of a place as without the parentheses.
    #[cold]
    pub(crate) extern "C" fn lanes_in_parentheses(&mut self, e: Ex) -> Res<Ex> {
        match self.vectors.ahead_of_parenthesis.take() {
            Some((value, whole, lanes)) if value == e.n && self.is_vector(e.ty) => {
                self.lanes_of(whole, lanes)
            }
            _ => Ok(e),
        }
    }

    extern "C" fn lanes_of(&mut self, mut e: Ex, mut lanes: Vec<i64>) -> Res<Ex> {
        let t = *self.t(e.ty);
        while lanes.len() != 1 && self.eat(DOT)? {
            lanes = self.named_among(&lanes)?;
        }
        if e.k == E_RV && e.fl & X_TEMP != 0 && matches!(self.tok.k(), ASSIGN..=OREQ | INC | DEC) {
            e = self.object_for_literal(e);
        }
        let (count, size) = (lanes.len() as i64, self.t(t.base).size);
        let mut ty = t.base;
        if count != 1 {
            ty = self.vector_like(t.base, count, e.ty)?;
            ty = self.vector_that_spreads(ty);
        }
        let is_place = e.k == E_VAR || (e.k == E_MEM && !e.is_only_value());
        let is_part = count.count_ones() == 1
            && lanes[0] >= 0
            && lanes[0] % count == 0
            && (lanes.iter().zip(lanes[0]..)).all(|(&it, next)| it == next);
        if is_place && is_part {
            let whole = if e.k == E_VAR {
                self.laddr(e.n, 0)
            } else {
                e.n
            };
            return Ok(memx(self.add_off(whole, lanes[0] * size), ty | e.ty & 3));
        } else if (ASSIGN..=OREQ).contains(&self.tok.k()) {
            return self.assign_to_lanes(e, &lanes, ty);
        } else if is_place && count != 1 && self.tok.k() == LB {
            return self.subscript_of_lanes(e, &lanes);
        }
        let is_open = is_place && count != 1 && self.tok.k() == RP;
        if is_open && e.k == E_MEM {
            e.n = self.stash(e.n);
        }
        let whole = self.rv(e)?;
        let v = self.keep_vector(whole);
        let value = match lanes[..] {
            [only] => self.element_at(v, only.max(0) as u32)?,
            _ => self.shuffle_elements(&[v], &lanes, ty),
        };
        self.vectors.ahead_of_parenthesis = is_open.then_some((value.n, e, lanes));
        Ok(value)
    }

    fn subscript_of_lanes(&mut self, e: Ex, lanes: &[i64]) -> Res<Ex> {
        let t = *self.t(e.ty);
        let whole = match e.k {
            E_VAR => self.laddr(e.n, 0),
            _ => self.stash(e.n),
        };
        self.next()?;
        let i = self.expr()?;
        let i = self.rv(i)?;
        self.expect(RB)?;
        if !self.is_int(i.ty) {
            return self.err("the index is no integer");
        }
        let lane = |&it: &i64| if it < 0 { t.len } else { it } as u16;
        let known = (self.is_const(i.n)).then(|| lanes.get(self.nd(i.n).imm() as usize));
        let lane = match known.flatten() {
            Some(it) => rvx(self.iconst(I32, lane(it) as i64), T_INT),
            None => {
                let table: Vec<u8> = lanes.iter().map(lane).flat_map(u16::to_le_bytes).collect();
                let table = self.literal(&table, 2);
                let table = rvx(self.gaddr(0, table as i64), self.ptr_to(T_USHORT));
                let entry = self.ptr_add(table, i, ADD)?;
                self.rv(memx(entry.n, T_USHORT))?
            }
        };
        let base = t.base | e.ty & 3;
        let first = rvx(whole, self.ptr_to(base));
        Ok(memx(self.ptr_add(first, lane, ADD)?.n, base))
    }

    fn assign_to_lanes(&mut self, mut l: Ex, lanes: &[i64], ty: Ty) -> Res<Ex> {
        self.require_modifiable(l)?;
        let is_repeated = |(i, it): (usize, &i64)| lanes[..i].contains(it);
        if !matches!(l.k, E_VAR | E_MEM) || lanes.iter().enumerate().any(is_repeated) {
            return self.err("lvalue required");
        } else if l.k == E_MEM {
            l.n = self.stash(l.n);
        }
        let k = self.tok.k();
        self.next()?;
        let r = self.assignment()?;
        let mut r = self.kept_value(r)?;
        let whole = self.rv(l)?;
        let (whole, len) = (self.keep_vector(whole), self.t(l.ty).len);
        if k != ASSIGN {
            let old = self.shuffle_elements(&[whole], lanes, ty);
            r = self.binop(k - MULEQ + STAR, old, r)?;
        }
        let r = self.cast(r, ty)?;
        let r = self.kept_value(r)?;
        let source = |i: i64| {
            lanes
                .iter()
                .position(|&it| it == i)
                .map(|it| len + it as i64)
        };
        let order: Vec<i64> = (0..len).map(|i| source(i).unwrap_or(i)).collect();
        let part = self.keep_vector(r);
        let new = self.shuffle_elements(&[whole, part], &order, l.ty & !3);
        let s = self.assign(l, new)?;
        self.discard(s)?;
        Ok(r)
    }
}
