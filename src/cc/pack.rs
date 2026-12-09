//! `__builtin_va_arg_pack`: there is a copy of the function for each list of types that `...` stands for.
use crate::expr::*;
use crate::inline::B_INLINE;
use crate::ir::*;
use crate::lex::{self, *};
use crate::stmt::Body;
use crate::types::*;
use crate::*;

#[derive(Copy, Clone, PartialEq)]
pub(crate) enum Pack {
    Unknown,
    NotUsed,
    Used,
    /// So many arguments, which are the last parameters.
    Holds {
        count: u16,
        copy_of: u32,
    },
}

const MOST_ARGUMENTS: usize = 1 << 10;
const MOST_COPIES: usize = 1 << 14;

impl Tu {
    pub(crate) fn body_with_pack(&mut self, callee: Ex) -> Res<Option<u32>> {
        let d = self.nd(callee.n);
        let body = if d.op == GADDR {
            self.g.link.syms[d.a].body
        } else {
            0
        };
        let b = self.g.bodies[body];
        if body == 0
            || b.tu != self.index
            || (self.syms[b.sym].fl & SF_ALWAYS_INLINE == 0 && b.state & B_INLINE == 0)
        {
            return Ok(None);
        }
        if b.pack_of_arguments == Pack::Unknown {
            self.g.bodies[body].pack_of_arguments = self.look_for_pack(&b)?;
        }
        Ok((self.g.bodies[body].pack_of_arguments == Pack::Used).then_some(body))
    }

    #[cold]
    fn look_for_pack(&mut self, b: &Body) -> Res<Pack> {
        let (outer, mut depth, mut found) = (self.begin_late(b)?, 1, Pack::NotUsed);
        while depth != 0 {
            self.next()?;
            depth += (self.tok.k() == LC) as i32 - (self.tok.k() == RC) as i32;
            if self.tok.k() == IDENT
                && self
                    .name(self.tok.v())
                    .starts_with(b"__builtin_va_arg_pack")
            {
                found = Pack::Used;
            }
        }
        self.end_late(outer);
        Ok(found)
    }

    fn name_of_argument(&mut self, kind: &str, number: usize) -> u32 {
        self.intern_str(format!("{kind} {number}").as_bytes())
    }

    /// They come ahead of the current token, with commas in between.
    fn read_names(&mut self, kind: &str, count: usize) {
        let (at, last) = (self.toks.n(), self.tok.plus(DONE));
        for i in 0..count {
            let name = self.name_of_argument(kind, i);
            self.toks.push(last.with_k(IDENT).with_v(name));
            if i + 1 != count {
                self.toks.push(last.with_k(lex::COMMA));
            }
        }
        self.toks.push(last);
        if self.ctxs.is_empty() {
            self.macro_at = self.place_of(last);
        }
        self.read_top(at, at, 0);
    }

    /// At the beginning of an argument.
    pub(crate) fn unpack_arguments(&mut self) -> Res<bool> {
        let Pack::Holds { count, .. } = self.g.bodies[self.f.body].pack_of_arguments else {
            return Ok(false);
        };
        if self.tok.k() != IDENT || self.name(self.tok.v()) != b"__builtin_va_arg_pack" {
            return Ok(false);
        }
        self.next()?;
        self.expect(LP)?;
        self.expect(RP)?;
        self.read_names("packed", count as usize);
        self.next()?;
        Ok(true)
    }

    fn copy_for_pack(&mut self, body: u32, types: Vec<Ty>) -> (u32, Ty) {
        let key = (body, types);
        if let Some(&known) = self.copies_for_packs.get(&key) {
            return known;
        }
        let b = self.g.bodies[body];
        let (t, first) = (*self.t(b.ty), self.params.n());
        for i in t.first..t.first + t.n {
            self.params.push(self.params[i]);
        }
        for (i, &ty) in key.1.iter().enumerate() {
            let name = self.name_of_argument("packed", i);
            self.params.push(Param { ty, name, var: 0 });
        }
        let (ty, n) = (
            self.new_type(KFUNC, AGG, 1, 1, t.base),
            self.params.n() - first,
        );
        let it = self.tm(ty);
        (it.first, it.n, it.nall, it.fl) = (first, n, n, t.fl & !TF_VARIADIC);
        let copy = self.g.bodies.add(Body {
            ty,
            pack_of_arguments: Pack::Holds {
                count: key.1.len() as u16,
                copy_of: body,
            },
            ..b.unread()
        });
        let name = self.idents[self.syms[b.sym].ident].name(&self.long_names);
        let g = self.g.link.local(name, true);
        self.g.link.set_body(g, copy, false);
        self.copies_for_packs.insert(key, (g, ty));
        (g, ty)
    }

    /// At the parenthesis.
    #[cold]
    pub(crate) fn call_with_pack(&mut self, callee: Ex, body: u32) -> Res<Ex> {
        let named = self.t(self.g.bodies[body].ty).n as usize;
        let (mut values, mut types) = (Vec::new(), Vec::new());
        self.next()?;
        while self.tok.k() != RP {
            if self.unpack_arguments()? {
                continue;
            }
            let e = self.assignment()?;
            let mut e = self.rv(e)?;
            if values.len() >= named {
                e = self.promote(e)?;
                let ty = self.type_without_prototype(e) & !3;
                types.push(if self.kind(ty) == KPTR {
                    self.t_voidp
                } else {
                    ty
                });
            }
            values.push(self.kept_value(e)?);
            self.end_of_arg()?;
        }
        if types.len() > MOST_ARGUMENTS || self.copies_for_packs.len() > MOST_COPIES {
            return self.err("too many arguments are passed on");
        }
        let (g, ty) = self.copy_for_pack(body, types);
        let syms = self.syms.n();
        for (i, &e) in values.iter().enumerate() {
            let name = self.name_of_argument("argument", i);
            self.declare_value(name, e);
        }
        self.read_names("argument", values.len());
        self.tok = self.tok.with_k(LP);
        let address = self.gaddr(g, 0);
        let e = self.call(Ex {
            n: address,
            ty,
            k: E_MEM,
            ..callee
        });
        self.pop_syms(syms);
        e
    }
}
