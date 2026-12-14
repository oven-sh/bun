use crate::ir::*;
use crate::target::Arch;
use crate::{Res, Tu};
use std::collections::{BTreeMap, BTreeSet};

/// Index << 2 | qualifiers.
pub(crate) type Ty = u32;
pub(crate) const Q_CONST: u32 = 1;
pub(crate) const Q_VOL: u32 = 2;
macro_rules! tys { ($($k:ident $($t:ident)? $i:literal),*) => { $(pub(crate) const $k: u8 = $i; $(pub(crate) const $t: Ty = $i << 2;)?)* } }
tys! { KVOID T_VOID 0, KBOOL T_BOOL 1, KCHAR T_CHAR 2, KSCHAR T_SCHAR 3, KUCHAR T_UCHAR 4, KSHORT T_SHORT 5, KUSHORT T_USHORT 6, KINT T_INT 7, KUINT T_UINT 8,
KLONG T_LONG 9, KULONG T_ULONG 10, KLLONG T_LLONG 11, KULLONG T_ULLONG 12, KI128 T_I128 13, KU128 T_U128 14, KFLOAT T_FLOAT 15, KDOUBLE T_DOUBLE 16, KLDOUBLE T_LDOUBLE 17 }
pub(crate) const KPTR: u8 = 18;
pub(crate) const KARRAY: u8 = 19;
pub(crate) const KVLA: u8 = 20;
pub(crate) const KSTRUCT: u8 = 21;
pub(crate) const KUNION: u8 = 22;
pub(crate) const KFUNC: u8 = 23;
pub(crate) const KVECTOR: u8 = 24;
/// A floating point number with which the processor may not be able to compute.
pub(crate) const KSOFT: u8 = 25;
pub(crate) const KCOMPLEX: u8 = 26;
// Each of these two is followed by the type of what is yet to be rounded to it.
pub(crate) const T_HALF: Ty = 18 << 2;
pub(crate) const T_BRAIN: Ty = 20 << 2;
pub(crate) const T_FP16: Ty = 22 << 2;
// These have themselves for a `base`, which tells them from the types of the same format.
pub(crate) const T_FLOAT32: Ty = 23 << 2;
pub(crate) const T_FLOAT64: Ty = 24 << 2;
pub(crate) const T_FLOAT32X: Ty = 25 << 2;
pub(crate) const T_FLOAT64X: Ty = 26 << 2;
pub(crate) const T_FLOAT128: Ty = 27 << 2;
pub(crate) const BASIC_TYPES: usize = 28;

/// The `len` of `[*]`.
pub(crate) const LEFT_OPEN: i64 = -2;

/// The `n` of an array whose elements vary in size. Otherwise it tells whether the length is known.
const LENGTH_IS_CONSTANT: u32 = 2;

pub(crate) const TF_UNSIGNED: u8 = 1;
pub(crate) const TF_VARIADIC: u8 = 2;
pub(crate) const TF_OLD: u8 = 4;
pub(crate) const TF_ATOMIC: u8 = 8;
/// `n` tells whether its constants have been listed. `nall` is zero until it is complete.
pub(crate) const TF_ENUM: u8 = 16;
/// Of a pointer.
pub(crate) const TF_NULLPTR: u8 = 2;
/// Of a structure or a union.
pub(crate) const TF_FLEXIBLE: u8 = 1;
pub(crate) const TF_HAS_VOLATILE: u8 = 2;
pub(crate) const TF_PACKED: u8 = 4;
pub(crate) const TF_HAS_CONST: u8 = 32;
pub(crate) const TF_HAS_POINTERS: u8 = 128;
/// Of a pointer.
pub(crate) const TF_BLOCK: u8 = 32;
pub(crate) const TF_TRANSPARENT: u8 = 64;
/// Of a function, on another system.
pub(crate) const TF_AS_ON_WINDOWS: u8 = 64;
/// Of a vector: the machine has a register for it, of which the program has not been told.
pub(crate) const TF_AS_FEATURES_ALLOW: u8 = 64;
/// Of a vector: a scalar that is converted to it goes to every element.
pub(crate) const TF_SPREADS: u8 = 128;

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
    pub(crate) n: u32,     // members or parameters; whether the length of a VLA is known
    pub(crate) nall: u32,  // with the members of anonymous members
    pub(crate) origin: u32,
    /// Whatever the type itself asks for. No more than 16.
    pub(crate) align_of_members: u8,
    /// The logarithm of the alignment that an attribute asks for, which Microsoft's packing does not take away.
    pub(crate) insists_on: u8,
    pub(crate) len: i64, // of an array; the tag of a structure or an enumeration; the arguments that a call drops
    pub(crate) ptr: [u32; 4],
}
#[derive(Copy, Clone)]
pub(crate) struct Member {
    pub(crate) name: u32,
    pub(crate) ty: Ty,
    pub(crate) off: u32,
    pub(crate) bfo: u8, // of what is no bit-field: one more than the logarithm of the alignment
    pub(crate) bfw: u8,
    pub(crate) is_bf: bool,
    pub(crate) unit: u8, // in which a bit-field is read
}

/// Beside the unit, which covers other memory locations then.
pub(crate) const HAS_NEIGHBOURS: u8 = 64;
/// Beside the unit: if it is volatile, a whole object of its type is read and written.
pub(crate) const FITS_ITS_TYPE: u8 = 128;
/// It is a type, or else 16 more than the number of bytes.
pub(crate) fn bytes_of_unit(unit: u8) -> usize {
    match unit & !(HAS_NEIGHBOURS | FITS_ITS_TYPE) {
        mt @ ..16 => MT_SIZE[mt as usize] as usize,
        other => other as usize - 16,
    }
}
pub(crate) fn unit_of(bytes: u64) -> u8 {
    match bytes {
        1 => U8,
        2 => U16,
        4 => I32,
        8 => I64,
        _ => 16 + bytes as u8,
    }
}

/// A few lines of `typedef` make a type of any depth, or one with more parts than can be visited.
pub(crate) struct Steps {
    left: u32,
    /// Structures, which count as alike meanwhile, and functions that are.
    compared: BTreeSet<[u32; 2]>,
    second_type_is_news: bool,
    tags_count: bool,
}
impl Steps {
    const ALL: u32 = 20_000;
    pub(crate) fn new() -> Steps {
        Steps {
            left: Steps::ALL,
            compared: BTreeSet::new(),
            second_type_is_news: false,
            tags_count: true,
        }
    }
    pub(crate) fn take(&mut self) -> bool {
        self.left = self.left.saturating_sub(1);
        self.left != 0
    }
}

fn has_same_tag(x: &Type, y: &Type) -> bool {
    x.len != 0 && x.len == y.len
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
            align_of_members: align.min(16) as u8,
            insists_on: 0,
            len: 0,
            ptr: [0; 4],
        }) << 2
    }
    pub(crate) fn init_types(&mut self) {
        let target = self.g.options.target;
        let (character, is_unsigned) = if self.g.options.char_is_unsigned() {
            (U8, 1)
        } else {
            (I8, 0)
        };
        let long_double = target.long_double().map_or(F64, |_| F80);
        let long = if target.follows_microsoft() { I32 } else { I64 };
        for (k, mt, size, u) in [
            (KVOID, VOID, 1, 0),
            (KBOOL, U8, 1, 1),
            (KCHAR, character, 1, is_unsigned),
            (KSCHAR, I8, 1, 0),
            (KUCHAR, U8, 1, 1),
            (KSHORT, I16, 2, 0),
            (KUSHORT, U16, 2, 1),
            (KINT, I32, 4, 0),
            (KUINT, I32, 4, 1),
            (KLONG, long, MT_SIZE[long as usize] as i64, 0),
            (KULONG, long, MT_SIZE[long as usize] as i64, 1),
            (KLLONG, I64, 8, 0),
            (KULLONG, I64, 8, 1),
            (KI128, AGG, 16, 0),
            (KU128, AGG, 16, 1),
            (KFLOAT, F32, 4, 0),
            (KDOUBLE, F64, 8, 0),
            (
                KLDOUBLE,
                long_double,
                MT_SIZE[long_double as usize] as i64,
                0,
            ),
        ] {
            let t = self.new_type(k, mt, size, size as u32, 0);
            self.tm(t).fl = u;
        }
        for (mt, base) in [
            (U16, T_HALF),
            (F32, T_HALF),
            (U16, T_BRAIN),
            (F32, T_BRAIN),
            (U16, T_FP16),
        ] {
            self.new_type(KSOFT, mt, 2, 2, base);
        }
        let (kind, mt) = match target.arch == Arch::X64 && target.is_linux() {
            true => (KSOFT, V128),
            false => (KLDOUBLE, long_double),
        };
        for (kind, mt, base) in [
            (KFLOAT, F32, T_FLOAT32),
            (KDOUBLE, F64, T_FLOAT64),
            (KDOUBLE, F64, T_FLOAT32X),
            (KLDOUBLE, long_double, T_FLOAT64X),
            (kind, mt, T_FLOAT128),
        ] {
            let size = MT_SIZE[mt as usize];
            self.new_type(kind, mt, size as i64, size as u32, base);
        }
        self.t_voidp = self.ptr_to(T_VOID);
        self.t_nullptr = self.new_type(KPTR, I64, 8, 8, T_VOID);
        self.tm(self.t_nullptr).fl = TF_UNSIGNED | TF_NULLPTR;
        self.t_valist = self.type_of_unnamed_arguments();
        self.t_wchar = match target.characters_are_unsigned() {
            true => T_UINT,
            false => T_INT,
        };
        (self.t_ptrdiff, self.as_large_as_next) = (T_LONG, KULONG);
        if target.follows_microsoft() {
            (self.t_wchar, self.t_ptrdiff, self.as_large_as_next) = (T_USHORT, T_LLONG, KUINT);
        }
        if self.g.options.short_wchar {
            self.t_wchar = T_USHORT;
        }
        self.t_size = self.t_ptrdiff + 4;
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
        let is_left_open = b.kind == KARRAY && b.len != -1;
        if b.kind == KVOID || b.kind == KFUNC || (self.is_incomplete(base) && !is_left_open) {
            return self.err_about("an array cannot have elements of type", base);
        }
        if b.kind == KVLA {
            let size = self.size_node(base);
            let n = self.iconst(I64, len);
            let n = self.bin(MUL, I64, size, n);
            let array = self.vla_of(base, n, Some(len));
            self.tm(array).n = LENGTH_IS_CONSTANT;
            return Ok(array);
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
        (self.tm(t).len, self.tm(t).insists_on) = (len, b.insists_on);
        Ok(t)
    }
    #[inline(always)]
    pub(crate) fn is_incomplete(&self, ty: Ty) -> bool {
        let t = self.t(ty);
        t.size < 0 || (t.fl & TF_ENUM != 0 && self.types[t.origin].nall == 0)
    }
    pub(crate) fn require_object_type(&mut self, ty: Ty) -> Res {
        let t = self.t(ty);
        if self.is_incomplete(ty) || t.kind == KVOID || t.kind == KFUNC {
            return self.err_about("incomplete type", ty);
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
    #[cold]
    pub(crate) fn vla_of(&mut self, base: Ty, bytes: u32, known: Option<i64>) -> Ty {
        let align = self.t(base).align;
        let t = self.new_type(KVLA, AGG, 0, align, base);
        let v = self.block_var(I64, 8, 8);
        let n = self.set_var(v, bytes);
        self.eval(n);
        let it = self.tm(t);
        (it.first, it.n, it.len) = (v, known.is_some() as u32, known.unwrap_or(0));
        t
    }
    /// If the lengths are known. Clang allows that where they may not vary.
    #[cold]
    pub(crate) fn with_fixed_length(&mut self, ty: Ty) -> Res<Ty> {
        let (mut fixed, mut lengths) = (ty, Vec::new());
        while self.kind(fixed) == KVLA {
            let t = self.t(fixed);
            if t.n == 0 {
                return Ok(ty);
            }
            lengths.push(t.len);
            fixed = t.base | fixed & 3;
        }
        (lengths.into_iter().rev()).try_fold(fixed, |base, len| self.array_of(base, len))
    }
    pub(crate) fn size_node(&mut self, ty: Ty) -> u32 {
        let t = *self.t(ty);
        if t.kind == KVLA {
            self.var_node(t.first)
        } else {
            self.iconst(I64, t.size)
        }
    }
    #[cold]
    pub(crate) fn clone_type(&mut self, ty: Ty) -> Ty {
        let mut t = *self.t(ty);
        t.ptr = [0; 4];
        if t.size < 0 && (t.kind == KSTRUCT || t.kind == KUNION) {
            return ty;
        }
        self.types.add(t) << 2 | ty & 3
    }
    #[cold]
    pub(crate) fn atomic_type(&mut self, ty: Ty) -> Res<Ty> {
        let t = *self.t(ty);
        if matches!(t.kind, KARRAY | KVLA | KFUNC) {
            return self.err("this type cannot be atomic");
        } else if t.fl & TF_ATOMIC != 0 || t.kind == KVOID {
            return Ok(ty);
        }
        let atomic = self.types.add(Type { ptr: [0; 4], ..t }) << 2 | ty & 3;
        self.make_atomic(atomic);
        if self.is_incomplete(ty) {
            let asked = (ty >> 2 != t.origin) as u32 * t.align;
            let variants = self.variants_of_incomplete.entry(t.origin);
            variants.or_default().push((atomic, asked));
        }
        Ok(atomic)
    }
    fn make_atomic(&mut self, ty: Ty) {
        let follows_gcc = self.g.options.target.is_linux();
        let t = self.tm(ty);
        t.fl |= TF_ATOMIC;
        if !follows_gcc {
            (t.insists_on, t.size) = (0, t.size + (t.size == 0) as i64);
        }
        if let 1..=16 = t.size {
            let size = (t.size as u32).next_power_of_two();
            if size as i64 == t.size || !follows_gcc {
                (t.size, t.align, t.abi) = (size as i64, t.align.max(size), 0);
            }
        }
    }
    #[cold]
    pub(crate) fn complete_variants(&mut self, record: Ty) {
        let variants = self.variants_of_incomplete.remove(&(record >> 2));
        for (variant, align) in variants.unwrap_or_default() {
            let former = *self.t(variant);
            *self.tm(variant) = Type {
                ptr: former.ptr,
                ..*self.t(record)
            };
            if former.fl & TF_ATOMIC != 0 {
                self.make_atomic(variant);
            }
            let follows_gcc = self.g.options.target.is_linux();
            let t = self.tm(variant);
            if align > t.align * follows_gcc as u32 {
                self.g.misplaces_vectors |= align < self.t(variant).align;
                let t = self.tm(variant);
                (t.align, t.insists_on) = (align, align.trailing_zeros() as u8);
            }
        }
    }
    /// For GCC it is without what `aligned` has made of it.
    #[cold]
    pub(crate) fn main_variant(&self, ty: Ty) -> Ty {
        let t = self.t(ty);
        match t.kind <= KPTR && self.g.options.target.is_linux() {
            true => t.origin << 2,
            false => ty,
        }
    }
    /// And without qualifiers.
    pub(crate) fn without_atomic(&self, ty: Ty) -> Ty {
        let t = self.t(ty);
        match t.fl & TF_ATOMIC {
            0 => ty & !3,
            _ => t.origin << 2,
        }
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
    /// A value takes two nodes.
    #[inline(always)]
    pub(crate) fn is_pair(&self, ty: Ty) -> bool {
        matches!(self.kind(ty), KI128 | KU128 | KCOMPLEX)
    }
    #[inline(always)]
    pub(crate) fn is_unsigned(&self, ty: Ty) -> bool {
        self.t(ty).fl & TF_UNSIGNED != 0
    }
    #[inline(always)]
    pub(crate) fn is_vector(&self, ty: Ty) -> bool {
        self.kind(ty) == KVECTOR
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
        self.require_object_type(ty)?;
        let name = crate::util::lossy(self.name(name));
        self.err_about(&format!("no member named {name} in"), ty)
    }
    #[inline]
    pub(crate) fn compatible(&self, a: Ty, b: Ty) -> bool {
        a == b || self.alike(a, b, &mut Steps::new())
    }
    /// Where a program asks. Ahead of C23 a tag in another scope is another type.
    pub(crate) fn compatible_to_the_letter(&self, a: Ty, b: Ty) -> bool {
        let tags_count = self.g.options.is_c23();
        let steps = Steps::new();
        self.alike(
            a,
            b,
            &mut Steps {
                tags_count,
                ..steps
            },
        )
    }
    /// Objects of these types.
    pub(crate) fn hold_the_same(&self, a: Ty, b: Ty) -> bool {
        self.compatible(self.without_atomic(a), self.without_atomic(b))
    }
    /// A program that knows the first cannot tell that there is a second one.
    pub(crate) fn says_all_of(&self, a: Ty, b: Ty) -> bool {
        let mut steps = Steps::new();
        self.alike(a, b, &mut steps) && !steps.second_type_is_news
    }
    /// It has what either says. Where they disagree, the second counts.
    #[cold]
    pub(crate) fn composite(&mut self, a: Ty, b: Ty) -> Ty {
        self.composite_unless_among(&mut BTreeMap::new(), a, b)
    }
    fn composite_unless_among(&mut self, made: &mut BTreeMap<[Ty; 2], Ty>, a: Ty, b: Ty) -> Ty {
        if let Some(&known) = made.get(&[a, b]) {
            return known;
        }
        let new = self.make_composite(made, a, b);
        made.insert([a, b], new);
        new
    }
    fn make_composite(&mut self, made: &mut BTreeMap<[Ty; 2], Ty>, a: Ty, b: Ty) -> Ty {
        let (x, y) = (*self.t(a), *self.t(b));
        if x.kind != y.kind {
            let says_more = matches!((x.kind, y.kind), (KVLA, KARRAY) | (KARRAY, KVLA))
                && (y.size < 0 || (x.kind == KARRAY && x.size >= 0));
            return if says_more { a & !3 | b & 3 } else { b };
        } else if self.says_all_of(b | 3, a | 3) || self.check_depth().is_err() {
            return b;
        } else if self.says_all_of(a | 3, b | 3) {
            return a & !3 | b & 3;
        }
        let new = match x.kind {
            KARRAY => {
                let base = self.composite_unless_among(made, x.base, y.base);
                return self
                    .array_of(base, x.len.max(y.len))
                    .map_or(b, |it| it | b & 3);
            }
            KFUNC if y.fl & !x.fl & TF_OLD != 0 => self.clone_type(a & !3 | b & 3),
            KPTR if y.fl == TF_UNSIGNED => {
                let base = self.composite_unless_among(made, x.base, y.base);
                return self.ptr_to(base) | b & 3;
            }
            KPTR if y.fl & TF_ATOMIC != 0 => {
                let pointer = self.composite_unless_among(made, x.origin << 2, y.origin << 2);
                return self.atomic_type(pointer).map_or(b, |it| it | b & 3);
            }
            KPTR | KFUNC => self.clone_type(b),
            _ => return b,
        };
        self.tm(new).base = self.composite_unless_among(made, x.base, y.base);
        if x.kind == KFUNC && (x.fl | y.fl) & TF_OLD == 0 && x.n == y.n {
            let mut all = self.params.slice(y.first, y.first + y.n).to_vec();
            for (i, it) in (x.first..).zip(&mut all) {
                it.ty = self.composite_unless_among(made, self.params[i].ty, it.ty);
            }
            self.tm(new).first = self.params.n();
            self.params.extend(&all);
        }
        new
    }
    fn alike(&self, a: Ty, b: Ty, steps: &mut Steps) -> bool {
        if a == b {
            return true;
        }
        let (x, y) = (self.t(a), self.t(b));
        steps.second_type_is_news |= match y.kind {
            KARRAY => y.len >= 0 && x.len != y.len,
            KFUNC => x.fl & TF_OLD != 0 || x.len != y.len,
            _ => (x.kind, x.fl, x.align) != (y.kind, y.fl, y.align),
        };
        if !steps.take() || (x.fl ^ y.fl) & TF_ATOMIC != 0 {
            return false;
        } else if let (KARRAY | KVLA, KARRAY | KVLA) = (x.kind, y.kind) {
            let varies = |it: &Type| it.kind == KVLA && it.n != LENGTH_IS_CONSTANT;
            return (varies(x) || varies(y) || x.len < 0 || y.len < 0 || x.len == y.len)
                && self.alike(x.base | a & 3, y.base | b & 3, steps);
        } else if a & 3 != b & 3 && x.kind != KFUNC {
            return false;
        } else if x.kind != y.kind {
            return x.fl & y.fl & TF_ENUM != 0 && x.origin == y.origin;
        }
        match x.kind {
            KPTR => {
                (x.fl ^ y.fl) & (TF_BLOCK | TF_NULLPTR) == 0 && self.alike(x.base, y.base, steps)
            }
            KVECTOR => x.len == y.len && self.alike(x.base, y.base, steps),
            KFLOAT..=KLDOUBLE | KSOFT => x.base == y.base,
            KCOMPLEX => self.alike(x.base, y.base, steps),
            KSTRUCT | KUNION => x.origin == y.origin || self.are_defined_alike(x, y, steps),
            KFUNC if steps.compared.contains(&[a >> 2, b >> 2]) => true,
            KFUNC => {
                let are_alike = (x.fl ^ y.fl) & TF_AS_ON_WINDOWS == 0
                    && self.alike(x.base & !3, y.base & !3, steps)
                    && match (x.fl & TF_OLD, y.fl & TF_OLD) {
                        (0, 0) => x.fl == y.fl && self.take_alike(x, y, steps),
                        (0, _) => self.goes_with_prototype(y, x, steps),
                        (_, 0) => self.goes_with_prototype(x, y, steps),
                        _ => true,
                    };
                // Few declarations go on for so long.
                if are_alike && steps.left < Steps::ALL - 32 {
                    steps.compared.insert([a >> 2, b >> 2]);
                }
                are_alike
            }
            _ if (x.fl ^ y.fl) & TF_ENUM != 0 => {
                // The symbol of the first constant.
                let listed_at = self.types[x.origin].nall | self.types[y.origin].nall;
                listed_at != 0 && !self.is_hidden(listed_at)
            }
            _ => {
                x.fl & TF_ENUM == 0
                    || x.origin == y.origin
                    || (steps.tags_count && has_same_tag(x, y) && x.first == y.first)
            }
        }
    }
    fn take_alike(&self, x: &Type, y: &Type, steps: &mut Steps) -> bool {
        x.nall == y.nall
            && (0..x.nall).all(|i| {
                let [p, q] = [x, y].map(|it| self.without_atomic(self.params[it.first + i].ty));
                self.alike(p, q, steps)
                    || self.stands_for(p, q, steps)
                    || self.stands_for(q, p, steps)
                    || (x.fl & TF_OLD != 0 && self.may_be_passed_for(p, q, steps))
            })
    }
    /// To a parameter of a definition in the old style.
    #[cold]
    fn may_be_passed_for(&self, parameter: Ty, ty: Ty, steps: &mut Steps) -> bool {
        match (self.t(parameter), self.t(ty)) {
            (x, y) if (x.kind, y.kind) == (KPTR, KPTR) => self.alike(x.base | 3, y.base | 3, steps),
            _ => self.alike(self.promoted(parameter), ty, steps),
        }
    }
    /// A transparent union for any of its members.
    #[cold]
    fn stands_for(&self, union: Ty, ty: Ty, steps: &mut Steps) -> bool {
        let t = self.t(union);
        let mut members = (t.first..t.first + t.n).map(|it| self.members[it].ty & !3);
        t.kind == KUNION
            && t.fl & TF_TRANSPARENT != 0
            && members.any(|it| self.alike(it, ty, steps))
    }
    /// As an argument for which there is no parameter.
    fn promoted(&self, ty: Ty) -> Ty {
        match self.kind(ty) {
            KBOOL..KINT => T_INT,
            KFLOAT if self.t(ty).base == 0 => T_DOUBLE,
            _ => ty,
        }
    }
    #[cold]
    fn goes_with_prototype(&self, old: &Type, prototype: &Type, steps: &mut Steps) -> bool {
        if old.nall != 0 {
            return self.take_alike(old, prototype, steps);
        }
        let mut parameters = (0..prototype.n).map(|i| self.params[prototype.first + i].ty);
        prototype.fl & TF_VARIADIC == 0 && parameters.all(|it| self.promoted(it) == it)
    }
    #[cold]
    fn are_defined_alike(&self, x: &Type, y: &Type, steps: &mut Steps) -> bool {
        if !(steps.tags_count && has_same_tag(x, y))
            || x.size < 0
            || (x.size, x.align, x.n) != (y.size, y.align, y.n)
        {
            return false;
        } else if !steps.compared.insert([x.origin, y.origin]) {
            return true;
        }
        let [ours, theirs] = [x, y].map(|it| self.members.slice(it.first, it.first + it.n));
        let place = |m: &Member| (m.name, m.off, m.bfo, m.bfw, m.is_bf);
        (ours.iter().zip(theirs))
            .all(|(p, q)| place(p) == place(q) && self.alike(p.ty, q.ty, steps))
    }
    /// The length of an array that is computed goes into it.
    pub(crate) fn is_variably_modified(&self, mut ty: Ty) -> bool {
        while matches!(self.kind(ty), KPTR | KARRAY | KFUNC) {
            ty = self.t(ty).base;
        }
        self.kind(ty) == KVLA
    }
}
