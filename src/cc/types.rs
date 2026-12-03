use crate::ir::*;
use crate::{Res, Tu};

/// Index << 2 | qualifiers.
pub(crate) type Ty = u32;
pub(crate) const Q_CONST: u32 = 1;
pub(crate) const Q_VOL: u32 = 2;
macro_rules! tys { ($($k:ident $($t:ident)? $i:literal),*) => { $(pub(crate) const $k: u8 = $i; $(pub(crate) const $t: Ty = $i << 2;)?)* } }
tys! { KVOID T_VOID 0, KBOOL T_BOOL 1, KCHAR T_CHAR 2, KSCHAR T_SCHAR 3, KUCHAR T_UCHAR 4, KSHORT T_SHORT 5, KUSHORT T_USHORT 6, KINT T_INT 7, KUINT T_UINT 8,
KLONG T_LONG 9, KULONG T_ULONG 10, KLLONG T_LLONG 11, KULLONG 12, KI128 T_I128 13, KU128 T_U128 14, KFLOAT T_FLOAT 15, KDOUBLE T_DOUBLE 16, KLDOUBLE T_LDOUBLE 17 }
pub(crate) const KPTR: u8 = 18;
pub(crate) const KARRAY: u8 = 19;
pub(crate) const KVLA: u8 = 20;
pub(crate) const KSTRUCT: u8 = 21;
pub(crate) const KUNION: u8 = 22;
pub(crate) const KFUNC: u8 = 23;

pub(crate) const TF_UNSIGNED: u8 = 1;
pub(crate) const TF_VARIADIC: u8 = 2;
pub(crate) const TF_OLD: u8 = 4;
pub(crate) const TF_ATOMIC: u8 = 8;
pub(crate) const TF_ENUM: u8 = 16;
pub(crate) const TF_TRANSPARENT: u8 = 64;

#[derive(Copy, Clone)]
pub(crate) struct Type {
    pub(crate) kind: u8,
    pub(crate) fl: u8,
    pub(crate) mt: u8,
    pub(crate) abi: u8,
    pub(crate) align: u32,
    pub(crate) size: i64, // below zero: incomplete
    pub(crate) base: Ty,
    pub(crate) first: u32, // first member or parameter; the variable with the size of a VLA
    pub(crate) n: u32,     // members or parameters
    pub(crate) nall: u32,  // with the members of anonymous members
    pub(crate) origin: u32,
    pub(crate) len: i64,
    pub(crate) ptr: [u32; 4],
}
#[derive(Copy, Clone)]
pub(crate) struct Member {
    pub(crate) name: u32,
    pub(crate) ty: Ty,
    pub(crate) off: u32,
    pub(crate) bfo: u8,
    pub(crate) bfw: u8,
    pub(crate) is_bf: bool,
    pub(crate) unit: u8, // in which a bit-field is read
}
// Classes of the ABI, two bits for each eightbyte.
pub(crate) const CL_NONE: u8 = 0;
pub(crate) const CL_INT: u8 = 1;
pub(crate) const CL_SSE: u8 = 2;
pub(crate) const ABI_MEM: u8 = 0x40;
pub(crate) const ABI_X87: u8 = 0x41;
const ABI_KNOWN: u8 = 0x80;

/// A few lines of `typedef` make a type of any depth, or one with more parts than can be visited.
struct Steps(u32);
impl Steps {
    fn new() -> Steps {
        Steps(20_000)
    }
    fn take(&mut self) -> bool {
        self.0 = self.0.saturating_sub(1);
        self.0 != 0
    }
}

impl Tu {
    #[inline(always)]
    pub(crate) fn t(&self, ty: Ty) -> &Type {
        &self.types[ty >> 2]
    }
    #[inline(always)]
    pub(crate) fn tm(&mut self, ty: Ty) -> &mut Type {
        &mut self.types[ty >> 2]
    }
    #[inline(always)]
    pub(crate) fn kind(&self, ty: Ty) -> u8 {
        self.types[ty >> 2].kind
    }
    pub(crate) fn new_type(&mut self, kind: u8, mt: u8, size: i64, align: u32, base: Ty) -> Ty {
        let origin = self.types.n();
        self.types.add(Type {
            kind,
            fl: 0,
            mt,
            abi: 0,
            align,
            size,
            base,
            first: 0,
            n: 0,
            nall: 0,
            origin,
            len: 0,
            ptr: [0; 4],
        }) << 2
    }
    pub(crate) fn init_types(&mut self) {
        for (k, mt, size, u) in [
            (KVOID, VOID, 1, 0),
            (KBOOL, U8, 1, 1),
            (KCHAR, I8, 1, 0),
            (KSCHAR, I8, 1, 0),
            (KUCHAR, U8, 1, 1),
            (KSHORT, I16, 2, 0),
            (KUSHORT, U16, 2, 1),
            (KINT, I32, 4, 0),
            (KUINT, I32, 4, 1),
            (KLONG, I64, 8, 0),
            (KULONG, I64, 8, 1),
            (KLLONG, I64, 8, 0),
            (KULLONG, I64, 8, 1),
            (KI128, AGG, 16, 0),
            (KU128, AGG, 16, 1),
            (KFLOAT, F32, 4, 0),
            (KDOUBLE, F64, 8, 0),
            (KLDOUBLE, F80, 16, 0),
        ] {
            let t = self.new_type(k, mt, size, size as u32, 0);
            self.tm(t).fl = u;
        }
        self.t_voidp = self.ptr_to(T_VOID);
        let tag = self.new_type(KSTRUCT, AGG, 24, 8, 0);
        self.t_valist = self.new_type(KARRAY, AGG, 24, 8, tag);
        self.tm(self.t_valist).len = 1;
    }
    #[inline(always)]
    pub(crate) fn ptr_to(&mut self, ty: Ty) -> Ty {
        let p = self.t(ty).ptr[(ty & 3) as usize];
        if p != 0 {
            return p;
        }
        let p = self.new_type(KPTR, I64, 8, 8, ty);
        self.tm(p).fl = TF_UNSIGNED;
        self.tm(ty).ptr[(ty & 3) as usize] = p;
        p
    }
    pub(crate) fn array_of(&mut self, base: Ty, len: i64) -> Res<Ty> {
        let b = *self.t(base);
        if b.kind == KVOID || b.kind == KFUNC {
            return self.err("bad type of array elements");
        }
        if b.kind == KVLA {
            let size = self.size_node(base);
            let n = self.iconst(I64, len);
            let n = self.bin(MUL, I64, size, n);
            return Ok(self.vla_of(base, n));
        }
        let Some(size) = b.size.checked_mul(len) else {
            return self.err("type is too large");
        };
        let t = self.new_type(
            KARRAY,
            AGG,
            if len < 0 || b.size < 0 { -1 } else { size },
            b.align,
            base,
        );
        self.tm(t).len = len;
        Ok(t)
    }
    pub(crate) fn require_object_type(&mut self, ty: Ty) -> Res {
        let t = self.t(ty);
        if t.size < 0 || t.kind == KVOID || t.kind == KFUNC {
            return self.err("incomplete type");
        }
        Ok(())
    }
    /// An array of unknown size is completed by its initializer.
    pub(crate) fn require_initializable_type(&mut self, ty: Ty) -> Res {
        let t = self.t(ty);
        self.require_object_type(if t.kind == KARRAY && t.len < 0 {
            t.base
        } else {
            ty
        })
    }
    pub(crate) fn vla_of(&mut self, base: Ty, bytes: u32) -> Ty {
        let align = self.t(base).align;
        let t = self.new_type(KVLA, AGG, 0, align, base);
        let v = self.block_var(I64, 8, 8);
        let n = self.set_var(v, bytes);
        self.eval(n);
        self.tm(t).first = v;
        t
    }
    pub(crate) fn size_node(&mut self, ty: Ty) -> u32 {
        let t = *self.t(ty);
        if t.kind == KVLA {
            self.var_node(t.first)
        } else {
            self.iconst(I64, t.size)
        }
    }
    pub(crate) fn clone_type(&mut self, ty: Ty) -> Ty {
        let mut t = *self.t(ty);
        t.ptr = [0; 4];
        if t.size < 0 && (t.kind == KSTRUCT || t.kind == KUNION) {
            return ty;
        }
        self.types.add(t) << 2 | ty & 3
    }
    #[inline(always)]
    pub(crate) fn is_int(&self, ty: Ty) -> bool {
        (KBOOL..=KU128).contains(&self.kind(ty))
    }
    #[inline(always)]
    pub(crate) fn is_float(&self, ty: Ty) -> bool {
        (KFLOAT..=KLDOUBLE).contains(&self.kind(ty))
    }
    #[inline(always)]
    pub(crate) fn is_wide(&self, ty: Ty) -> bool {
        matches!(self.kind(ty), KI128 | KU128)
    }
    #[inline(always)]
    pub(crate) fn is_unsigned(&self, ty: Ty) -> bool {
        self.t(ty).fl & TF_UNSIGNED != 0
    }
    #[inline(always)]
    pub(crate) fn is_record(&self, ty: Ty) -> bool {
        matches!(self.kind(ty), KSTRUCT | KUNION)
    }
    #[inline(always)]
    pub(crate) fn find_member(&mut self, ty: Ty, name: u32) -> Res<Member> {
        let t = self.t(ty);
        let (first, n) = (t.first, t.nall);
        let names = &self.member_names.all()[first as usize..][..n as usize];
        if let Some(at) = names.iter().position(|&it| it == name) {
            return Ok(self.members[first + at as u32]);
        }
        self.err(&format!(
            "no member named {}",
            crate::util::lossy(self.name(name))
        ))
    }
    #[inline]
    pub(crate) fn compatible(&self, a: Ty, b: Ty) -> bool {
        a == b || self.alike(a, b, &mut Steps::new())
    }
    fn alike(&self, a: Ty, b: Ty, steps: &mut Steps) -> bool {
        if a == b {
            return true;
        }
        let (x, y) = (self.t(a), self.t(b));
        if a & 3 != b & 3 || x.kind != y.kind || !steps.take() {
            return false;
        }
        match x.kind {
            KPTR | KVLA => self.alike(x.base, y.base, steps),
            KARRAY => {
                (x.len < 0 || y.len < 0 || x.len == y.len) && self.alike(x.base, y.base, steps)
            }
            KSTRUCT | KUNION => x.origin == y.origin,
            KFUNC => {
                self.alike(x.base & !3, y.base & !3, steps)
                    && ((x.fl | y.fl) & TF_OLD != 0
                        || (x.n == y.n
                            && x.fl == y.fl
                            && (0..x.n).all(|i| {
                                let (p, q) = (self.params[x.first + i], self.params[y.first + i]);
                                self.alike(p.ty & !3, q.ty & !3, steps)
                            })))
            }
            _ => x.fl & y.fl & TF_ENUM == 0 || x.origin == y.origin,
        }
    }
    fn classify_into(&self, ty: Ty, off: u32, cl: &mut [u8; 2], steps: &mut Steps) -> bool {
        let t = self.t(ty);
        if !steps.take() {
            return false;
        }
        match t.kind {
            KARRAY if t.size <= 0 => true,
            KSTRUCT | KUNION => (0..t.n).all(|i| {
                let m = self.members[t.first + i];
                if m.is_bf {
                    if m.name != 0 && m.bfw != 0 {
                        let bit = (off + m.off) * 8 + m.bfo as u32;
                        cl[(bit / 64) as usize] = CL_INT;
                        cl[((bit + m.bfw as u32 - 1) / 64) as usize] = CL_INT;
                    }
                    return true;
                }
                self.classify_into(m.ty, off + m.off, cl, steps)
            }),
            KARRAY => (0..t.len as u32).all(|i| {
                self.classify_into(t.base, off + i * self.t(t.base).size as u32, cl, steps)
            }),
            KLDOUBLE => false,
            KI128 | KU128 => {
                *cl = [CL_INT; 2];
                true
            }
            k => {
                if !off.is_multiple_of(t.size as u32) {
                    return false;
                }
                let c = &mut cl[(off / 8) as usize];
                *c = if (k == KFLOAT || k == KDOUBLE) && *c != CL_INT {
                    CL_SSE
                } else {
                    CL_INT
                };
                true
            }
        }
    }
    fn is_lone_ldouble(&self, ty: Ty, steps: &mut Steps) -> bool {
        let t = self.t(ty);
        match t.kind {
            _ if !steps.take() => false,
            KLDOUBLE => true,
            KSTRUCT | KUNION => {
                t.n > 0
                    && t.size == 16
                    && (0..t.n).all(|i| self.is_lone_ldouble(self.members[t.first + i].ty, steps))
            }
            KARRAY => t.len == 1 && self.is_lone_ldouble(t.base, steps),
            _ => false,
        }
    }
    /// How a struct, a union or an __int128 is passed.
    pub(crate) fn classify(&mut self, ty: Ty) -> u8 {
        let t = self.t(ty);
        if t.abi != 0 {
            return t.abi & !ABI_KNOWN;
        }
        let mut cl = [CL_NONE; 2];
        let abi = if t.size > 16 {
            ABI_MEM
        } else if self.classify_into(ty, 0, &mut cl, &mut Steps::new()) {
            if t.size > 8 && cl[0] == CL_NONE {
                cl[0] = CL_SSE;
            }
            cl[0] | cl[1] << 2
        } else if self.is_lone_ldouble(ty, &mut Steps::new()) {
            ABI_X87
        } else {
            ABI_MEM
        };
        self.tm(ty).abi = abi | ABI_KNOWN;
        abi
    }
}
