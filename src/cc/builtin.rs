use crate::expr::*;
use crate::ir::{self, *};
use crate::lex::{self, *};
use crate::types::*;
use crate::util::*;
use crate::*;

macro_rules! builtins { ($($($n:ident)? $s:literal),* $(,)?) => {
    $($(const $n: u32 = index_of(BUILTINS, $s) as u32;)?)*
    pub(crate) const BUILTINS: &[&str] = &[$($s),*];
} }
builtins! {
    EXPECT "__builtin_expect", CONSTANT_P "__builtin_constant_p", OFFSETOF "__builtin_offsetof", VA_START "__builtin_va_start", VA_ARG "__builtin_va_arg", VA_END "__builtin_va_end", VA_COPY "__builtin_va_copy",
    COMPATIBLE "__builtin_types_compatible_p", CHOOSE "__builtin_choose_expr", UNREACHABLE "__builtin_unreachable", TRAP_ "__builtin_trap", ALLOCA_ "__builtin_alloca",
    FRAME "__builtin_frame_address", RETURN "__builtin_return_address", PREFETCH_ "__builtin_prefetch", ASSUME_ALIGNED "__builtin_assume_aligned", OBJECT_SIZE "__builtin_object_size",
    CLZ_ "__builtin_clz", "__builtin_clzl", "__builtin_clzll", "__builtin_ctz", "__builtin_ctzl", "__builtin_ctzll",
    "__builtin_popcount", "__builtin_popcountl", "__builtin_popcountll", "__builtin_parity", "__builtin_parityl", "__builtin_parityll",
    "__builtin_ffs", "__builtin_ffsl", "__builtin_ffsll", "__builtin_clrsb", "__builtin_clrsbl", CLRSBLL "__builtin_clrsbll",
    BSWAP16 "__builtin_bswap16", "__builtin_bswap32", BSWAP64 "__builtin_bswap64",
    ADD_O "__builtin_add_overflow", "__builtin_sub_overflow", MUL_O "__builtin_mul_overflow", "__builtin_add_overflow_p", "__builtin_sub_overflow_p", MUL_OP "__builtin_mul_overflow_p",
    INF "__builtin_inf", "__builtin_inff", "__builtin_infl", "__builtin_huge_val", "__builtin_huge_valf", "__builtin_huge_vall", NAN "__builtin_nan", "__builtin_nanf", NANL "__builtin_nanl",
    ISNAN "__builtin_isnan", ISINF "__builtin_isinf", ISFINITE "__builtin_isfinite", ISNORMAL "__builtin_isnormal", ISINF_SIGN "__builtin_isinf_sign", SIGNBIT "__builtin_signbit", "__builtin_signbitf", SIGNBITL "__builtin_signbitl",
    ISGREATER "__builtin_isgreater", "__builtin_isgreaterequal", "__builtin_isless", "__builtin_islessequal", ISLESSGREATER "__builtin_islessgreater", ISUNORDERED "__builtin_isunordered",
    SETJMP "__builtin_setjmp", LONGJMP "__builtin_longjmp", CLASSIFY "__builtin_classify_type", CLEAR_CACHE "__builtin___clear_cache", EXTRACT_RETURN "__builtin_extract_return_addr",
    A_LOAD_N "__atomic_load_n", A_STORE_N "__atomic_store_n", A_XCHG_N "__atomic_exchange_n", A_CAS_N "__atomic_compare_exchange_n", A_LOAD "__atomic_load", A_STORE "__atomic_store", A_XCHG "__atomic_exchange", A_CAS "__atomic_compare_exchange",
    A_FETCH_ADD "__atomic_fetch_add", "__atomic_fetch_sub", "__atomic_fetch_and", "__atomic_fetch_or", "__atomic_fetch_xor",
    "__atomic_add_fetch", "__atomic_sub_fetch", "__atomic_and_fetch", "__atomic_or_fetch", "__atomic_xor_fetch",
    "__sync_fetch_and_add", "__sync_fetch_and_sub", "__sync_fetch_and_and", "__sync_fetch_and_or", "__sync_fetch_and_xor",
    "__sync_add_and_fetch", "__sync_sub_and_fetch", "__sync_and_and_fetch", "__sync_or_and_fetch", S_XOR_FETCH "__sync_xor_and_fetch",
    A_THREAD_FENCE "__atomic_thread_fence", A_SIGNAL_FENCE "__atomic_signal_fence", S_SYNC "__sync_synchronize", S_BOOL_CAS "__sync_bool_compare_and_swap", S_VAL_CAS "__sync_val_compare_and_swap",
    S_TAS "__sync_lock_test_and_set", S_RELEASE "__sync_lock_release", A_TAS "__atomic_test_and_set", A_CLEAR "__atomic_clear", "__atomic_always_lock_free", "__atomic_is_lock_free",
}
pub(crate) const LIBC0: u8 = 100;
const L_MEMCPY: u8 = 100;
const L_MEMMOVE: u8 = 101;
const L_MEMSET: u8 = 102;
const L_STRLEN: u8 = 103;
const L_ABS: u8 = 104;
const L_FABS: u8 = 105;
const L_SQRT: u8 = 106;
const L_ALLOCA: u8 = 107;
pub(crate) const L_SETJMP: u8 = 108;
pub(crate) static LIBC: &[(&str, u8)] = &[
    ("memcpy", L_MEMCPY),
    ("memmove", L_MEMMOVE),
    ("memset", L_MEMSET),
    ("strlen", L_STRLEN),
    ("abs", L_ABS),
    ("labs", L_ABS),
    ("llabs", L_ABS),
    ("fabs", L_FABS),
    ("fabsf", L_FABS),
    ("fabsl", L_FABS),
    ("sqrt", L_SQRT),
    ("sqrtf", L_SQRT),
    ("alloca", L_ALLOCA),
    ("setjmp", L_SETJMP),
    ("_setjmp", L_SETJMP),
    ("sigsetjmp", L_SETJMP),
    ("__sigsetjmp", L_SETJMP),
    ("vfork", L_SETJMP),
    ("getcontext", L_SETJMP),
];
/// What is known of functions that have not been declared: the result, then the parameters.
static SIGNATURES: &str = " abort:v exit:vi _exit:vi _Exit:vi malloc:pz calloc:pzz realloc:ppz free:vp alloca:pz memcpy:pppz mempcpy:pppz memmove:pppz memset:ppiz memcmp:ippz memchr:ppiz bcmp:ippz bcopy:vppz bzero:vpz \
    strlen:zc strnlen:zcz strcpy:ccc stpcpy:ccc strncpy:cccz stpncpy:cccz strcat:ccc strncat:cccz strcmp:icc strncmp:iccz strcasecmp:icc strncasecmp:iccz strchr:cci strrchr:cci index:cci rindex:cci strstr:ccc strpbrk:ccc strspn:zcc strcspn:zcc strdup:cc strndup:ccz \
    printf:ic. sprintf:icc. snprintf:iczc. fprintf:ipc. vprintf:icp vsprintf:iccp vsnprintf:iczcp vfprintf:ipcp sscanf:icc. puts:ic putchar:ii fputs:icp fputc:iip fwrite:zpzzp \
    abs:ii labs:ll llabs:ll imaxabs:ll ffs:ii isdigit:ii isprint:ii isalpha:ii isspace:ii toupper:ii tolower:ii setjmp:ip longjmp:vpi \
    fabs:dd fabsf:ff fabsl:DD sqrt:dd sqrtf:ff sqrtl:DD floor:dd floorf:ff floorl:DD ceil:dd ceilf:ff ceill:DD trunc:dd truncf:ff truncl:DD round:dd roundf:ff rint:dd rintf:ff nearbyint:dd \
    sin:dd sinf:ff cos:dd cosf:ff tan:dd exp:dd expf:ff log:dd logf:ff log2:dd log10:dd pow:ddd powf:fff atan:dd atan2:ddd fmod:ddd fmodf:fff copysign:ddd copysignf:fff copysignl:DDD fmax:ddd fmin:ddd fmaxf:fff fminf:fff \
    fma:dddd fmaf:ffff ldexp:ddi frexp:ddp modf:ddp lrint:ld lround:ld scalbn:ddi finite:id finitef:if finitel:iD isnanf:if isnanl:iD isinff:if isinfl:iD ";

impl Tu {
    pub(crate) fn is_builtin(&self, id: u32) -> bool {
        self.syms[self.idents[id].sym].kind == SY_BUILTIN
            || self
                .name(id)
                .strip_prefix(b"__builtin_")
                .is_some_and(|n| Self::signature(n).is_some())
    }
    fn signature(name: &[u8]) -> Option<&'static [u8]> {
        let key = format!(" {}:", lossy(name));
        let rest = &SIGNATURES.as_bytes()
            [bun_highway::memmem(SIGNATURES.as_bytes(), key.as_bytes())? + key.len()..];
        Some(&rest[..bun_highway::index_of_char(rest, b' ').unwrap_or(rest.len())])
    }
    #[cold]
    pub(crate) fn library_function(&mut self, id: u32) -> Option<Ex> {
        let full = self.name(id).to_vec();
        let name = full.strip_prefix(b"__builtin_").unwrap_or(&full);
        let sig = Self::signature(name)?;
        let plain = if name.len() == full.len() {
            id
        } else {
            self.intern_str(name)
        };
        let charp = self.ptr_to(T_CHAR);
        let of = |s: &Self, c: u8| match c {
            b'v' => T_VOID,
            b'i' => T_INT,
            b'l' => T_LONG,
            b'z' => T_ULONG,
            b'p' => s.t_voidp,
            b'c' => charp,
            b'd' => T_DOUBLE,
            b'f' => T_FLOAT,
            _ => T_LDOUBLE,
        };
        let ty = self.new_type(KFUNC, AGG, 1, 1, of(self, sig[0]));
        let first = self.params.n();
        for &c in sig[1..].iter().filter(|&&c| c != b'.') {
            self.params.push(Param {
                ty: of(self, c),
                name: 0,
                var: 0,
            });
        }
        let n = self.params.n() - first;
        let t = self.tm(ty);
        (t.first, t.n, t.nall, t.fl) = (
            first,
            n,
            n,
            if sig.ends_with(b".") { TF_VARIADIC } else { 0 },
        );
        let g = self.g.link.global(name, true);
        let fl = if matches!(name, b"abort" | b"exit" | b"_exit" | b"_Exit" | b"longjmp") {
            X_NORETURN
        } else if name == b"setjmp" {
            X_TWICE
        } else {
            0
        };
        Some(Ex {
            aux: plain,
            fl,
            ..memx(self.gaddr(g, 0), ty)
        })
    }
    pub(crate) extern "C" fn thread_local(&mut self, s: u32) -> Ex {
        let g = self.gsym_of(s);
        let ty = self.syms[s].ty;
        let number = self.g.link.number_of_thread_local(g);
        let args = [
            self.gaddr(g, 0),
            self.gaddr(0, number as i64),
            self.iconst(I64, self.t(ty).size),
        ];
        memx(self.call_runtime("__bun_cc_thread_local", I64, &args), ty)
    }
    /// A call that is better done in place.
    #[inline(never)]
    pub(crate) fn libc_call(&mut self, id: u32, base: u32) -> Res<Option<Ex>> {
        if self.syms[self.lookup(id)].fl & SF_STATIC != 0 || self.g.options.no_builtin {
            return Ok(None);
        }
        let n = (self.args.n() - base) / 2;
        let arg = |s: &Self, i: u32| s.args[base + i * 2];
        Ok(match (self.idents[id].special, n) {
            (k @ (L_MEMCPY | L_MEMMOVE | L_MEMSET), 3) if self.is_const(arg(self, 2)) => {
                let size = self.nd(arg(self, 2)).imm();
                let (d, s) = (arg(self, 0), arg(self, 1));
                if !(0..=64).contains(&size)
                    || (k == L_MEMMOVE && !matches!(size, 1 | 2 | 4 | 8 | 16))
                    || (k == L_MEMSET && !self.is_const(s))
                    || self.nd(d).ty != I64
                    || (k != L_MEMSET && self.nd(s).ty != I64)
                {
                    return Ok(None);
                }
                if k != L_MEMSET && self.tok.k() == SEMI && self.f.at_statement {
                    if let Some(n) = self.move_variable(d, s, size) {
                        return Ok(Some(rvx(n, T_VOID)));
                    }
                }
                let (first, again) = self.twice(d);
                let c = if k == L_MEMSET {
                    let z = self.zero(first, size);
                    self.ir.nodes[z].b = self.nd(s).b & 255;
                    z
                } else if matches!(size, 1 | 2 | 4 | 8) {
                    let mt = [U8, U16, 0, I32, 0, 0, 0, I64][size as usize - 1];
                    let v = self.load(mt, s, false);
                    self.store(mt, first, v, false)
                } else {
                    self.copy(first, s, size)
                };
                Some(rvx(self.comma(c, again), self.t_voidp))
            }
            (L_STRLEN, 1) => {
                let d = *self.nd(arg(self, 0));
                if d.op != GADDR || d.a != 0 {
                    return Ok(None);
                }
                let end = self.g.link.top[crate::link::LITERALS];
                self.literal_at(arg(self, 0), 1)
                    .and_then(|at| (at..end).position(|p| self.g.link.read_array(p) == [0]))
                    .map(|len| rvx(self.iconst(I64, len as i64), T_ULONG))
            }
            (L_ABS, 1) if self.nd(arg(self, 0)).ty <= I64 => {
                let vt = self.nd(arg(self, 0)).ty;
                let (first, again) = self.twice(arg(self, 0));
                let z = self.iconst(vt, 0);
                let (c, neg) = (self.cmp(C_LT, again, z), self.bin(SUB, vt, z, again));
                let r = self.select(c, neg, again);
                Some(rvx(
                    self.comma(first, r),
                    if vt == I32 { T_INT } else { T_LONG },
                ))
            }
            (k @ (L_FABS | L_SQRT), 1)
                if self.nd(arg(self, 0)).ty >= F32
                    && (k == L_FABS || self.g.options.no_math_errno) =>
            {
                let a = arg(self, 0);
                let vt = self.nd(a).ty;
                let r = if k == L_FABS && self.nd(a).op == FCONST {
                    self.fconst(vt, self.fval(a).abs())
                } else {
                    self.un(if k == L_FABS { FABS } else { SQRT }, vt, 0, a)
                };
                Some(rvx(r, T_FLOAT + (vt - F32) as u32 * 4))
            }
            (L_ALLOCA, 1) => {
                let size = self.conv(
                    rvx(
                        arg(self, 0),
                        if self.nd(arg(self, 0)).ty == I32 {
                            T_INT
                        } else {
                            T_LONG
                        },
                    ),
                    T_LONG,
                )?;
                Some(rvx(self.alloca(size), self.t_voidp))
            }
            _ => None,
        })
    }
    /// A variable whose bytes are copied as a whole can stay in a register.
    fn move_variable(&mut self, d: u32, s: u32, size: i64) -> Option<u32> {
        let whole = |me: &Self, n: u32| {
            let x = me.nd(n);
            let v = &me.ir.vars[if x.op == LADDR && x.b == 0 { x.a } else { 0 }];
            (v.mt <= F64 && v.size as i64 == size && v.fl & V_VOLATILE == 0).then_some(x.a)
        };
        let (to, from) = (whole(self, d), whole(self, s));
        let mt = self.ir.vars[to.or(from)?].mt;
        for v in [to, from].into_iter().flatten() {
            self.ir.vars[v].addrs -= 1;
            if self.ir.vars[v].addrs == 0 {
                self.ir.vars[v].fl &= !V_ADDR;
            }
        }
        let value = match from {
            None => self.load(mt, s, false),
            Some(v) => {
                let (n, other) = (self.var_node(v), self.ir.vars[v].mt);
                if other == mt {
                    n
                } else if mt < I32 {
                    self.ext(mt, n)
                } else {
                    self.un(BITCAST, mt, 0, n)
                }
            }
        };
        Some(match to {
            Some(v) => self.set_var(v, value),
            None => self.store(mt, d, value, false),
        })
    }
    pub(crate) fn select(&mut self, c: u32, x: u32, y: u32) -> u32 {
        if self.is_const(c) {
            return if self.nd(c).imm() != 0 { x } else { y };
        }
        let fc = self.nd(c).fl;
        let need = ((fc >> 4).max(1) + 2).min(15);
        self.mk(
            SELECT,
            self.nd(x).ty,
            fc & INHERITED | need << 4,
            0,
            c,
            x,
            y,
        )
    }
    extern "C" fn arg(&mut self) -> Res<Ex> {
        let e = self.assignment()?;
        let e = self.rv(e)?;
        self.eat(lex::COMMA)?;
        Ok(e)
    }
    extern "C" fn kept_arg(&mut self) -> Res<Ex> {
        let mut e = self.arg()?;
        if e.k == E_RV {
            e.n = self.stash(e.n);
        }
        Ok(e)
    }
    fn pointer(&mut self, e: Ex) -> Res<Ex> {
        if self.kind(e.ty) != KPTR {
            return self.err("pointer required");
        }
        Ok(e)
    }
    extern "C" fn pointer_arg(&mut self) -> Res<Ex> {
        let e = self.arg()?;
        self.pointer(e)
    }
    extern "C" fn kept_pointer_arg(&mut self) -> Res<Ex> {
        let e = self.kept_arg()?;
        self.pointer(e)
    }
    /// To what one instruction reads or writes.
    extern "C" fn pointer_to_word(&mut self) -> Res<Ex> {
        let e = self.kept_pointer_arg()?;
        if self.t(self.t(e.ty).base).mt > I64 {
            return self.err("unsupported: atomic of this type");
        }
        Ok(e)
    }
    fn drop_args(&mut self) -> Res {
        while self.tok.k() != RP {
            let e = self.arg()?;
            self.discard(e)?;
        }
        Ok(())
    }
    extern "C" fn va_arg(&mut self, ap: u32, ty: Ty) -> Res<Ex> {
        self.require_object_type(ty)?;
        let t = *self.t(ty);
        let abi = if t.mt == AGG {
            self.classify(ty)
        } else if t.mt <= I64 {
            CL_INT
        } else if t.mt == F80 {
            ABI_MEM
        } else {
            CL_SSE
        };
        let at = self.temp(I64);
        let end = self.label();
        if abi < ABI_MEM && t.size != 0 {
            let other = self.label();
            let classes = [abi & 3, abi >> 2];
            let mut offsets = [0; 3];
            for (c, field, limit, step) in [(CL_INT, 0, 48, 8), (CL_SSE, 4, 176, 16)] {
                let n = classes.iter().filter(|&&x| x == c).count() as i64;
                if n != 0 {
                    let a = self.add_off(ap, field);
                    let v = self.load(I32, a, false);
                    offsets[c as usize] = self.stash(v);
                    let l = self.iconst(I32, limit - n * step);
                    let x = self.cmp(C_A, offsets[c as usize], l);
                    self.stmt(S_BRT, 0, x, other);
                }
            }
            let a = self.add_off(ap, 16);
            let area = self.load(I64, a, false);
            let area = self.stash(area);
            let tmp = if classes[1] != 0 {
                self.temp_agg(T_U128)
            } else {
                0
            };
            for (i, &c) in classes.iter().enumerate().filter(|x| *x.1 != 0) {
                let o = self.widen(offsets[c as usize], true);
                let from = self.bin(ADD, I64, area, o);
                let s = if tmp == 0 {
                    self.set_var(at, from)
                } else {
                    let (v, to) = (self.load(I64, from, false), self.laddr(tmp, i as i32 * 8));
                    self.store(I64, to, v, false)
                };
                self.eval(s);
                offsets[c as usize] =
                    self.add_off(offsets[c as usize], if c == CL_INT { 8 } else { 16 });
            }
            for (c, field) in [(CL_INT, 0), (CL_SSE, 4)] {
                if offsets[c as usize] != 0 {
                    let a = self.add_off(ap, field);
                    let s = self.store(I32, a, offsets[c as usize], false);
                    self.eval(s);
                }
            }
            if tmp != 0 {
                let a = self.laddr(tmp, 0);
                let s = self.set_var(at, a);
                self.eval(s);
            }
            self.jmp(end);
            self.place(other);
        }
        let field = self.add_off(ap, 8);
        let mut p = self.load(I64, field, false);
        if t.align > 8 {
            p = self.add_off(p, 15);
            let m = self.iconst(I64, -16);
            p = self.bin(AND, I64, p, m);
        }
        let s = self.set_var(at, p);
        self.eval(s);
        let p = self.var_node(at);
        let next = self.add_off(p, align_up(t.size as u64, 8) as i64);
        let s = self.store(I64, field, next, false);
        self.eval(s);
        self.place(end);
        Ok(Ex {
            fl: X_TEMP,
            ..memx(p, ty)
        })
    }
    extern "C" fn overflow(&mut self, k: u8, store: bool) -> Res<Ex> {
        let (a, b) = (self.kept_arg()?, self.kept_arg()?);
        let r = self.assignment()?;
        let width = if !store && r.fl & X_BITFIELD != 0 {
            r.bfw
        } else {
            0
        };
        let declared = self.type_of(r);
        let r = self.rv(r)?;
        let ty = if store {
            self.t(r.ty).base & !3
        } else {
            declared & !3
        };
        if self.is_wide(ty) || a.k == E_PAIR || b.k == E_PAIR || width != 0 {
            return self.err("unsupported: overflow check of this width");
        }
        let narrow = |s: &Self, t: Ty| s.t(t).mt <= I32;
        let (val, flag);
        if narrow(self, a.ty)
            && narrow(self, b.ty)
            && narrow(self, ty)
            && !(k == STAR && self.kind(a.ty) == KUINT && self.kind(b.ty) == KUINT)
        {
            let (x, y) = (self.cast(a, T_LONG)?, self.cast(b, T_LONG)?);
            let w = self.binop(k, x, y)?;
            let w = rvx(self.stash(w.n), T_LONG);
            val = self.cast(w, ty)?;
            let back = self.conv(val, T_LONG)?;
            flag = self.cmp(C_NE, back, w.n);
        } else {
            let (x, y) = (self.to_wide(a, T_I128)?, self.to_wide(b, T_I128)?);
            let w = self.wide_binop(k, x, y, T_I128)?;
            val = self.cast(w, ty)?;
            let back = self.to_wide(val, T_I128)?;
            flag = self.wide_binop(NE, back, w, T_I128)?.n;
        }
        if store {
            let s = self.assign(memx(r.n, ty), val)?;
            self.discard(s)?;
        } else {
            self.discard(r)?;
        }
        Ok(rvx(flag, T_BOOL))
    }
    extern "C" fn atomic(&mut self, p: Ex, v: Ex, op: u8) -> Res<Ex> {
        let ty = self.t(p.ty).base & !3;
        let mt = self.t(ty).mt;
        if mt > I64 {
            return self.err("unsupported: atomic of this type");
        }
        let v = self.conv(v, ty)?;
        Ok(rvx(
            self.mk2(
                ATOMIC,
                vt_of(mt),
                F_SIDE | F_TRAP | 0x30,
                mt,
                p.n,
                v,
                op as u32,
            ),
            ty,
        ))
    }
    extern "C" fn cas(&mut self, p: Ex, expected: u32, desired: u32) -> u32 {
        let mt = self.t(self.t(p.ty).base).mt;
        let old = self.mk(
            CMPXCHG,
            vt_of(mt),
            F_SIDE | F_TRAP | 0x30,
            mt,
            p.n,
            expected,
            desired,
        );
        self.stash(old)
    }
    /// An integer type of the same size, for what is moved about atomically.
    extern "C" fn as_bits(&mut self, p: Ex) -> Res<Ex> {
        let ty = match self.t(self.t(p.ty).base).size {
            1 => T_UCHAR,
            2 => T_USHORT,
            4 => T_UINT,
            8 => T_ULONG,
            _ => return self.err("unsupported: atomic of this size"),
        };
        Ok(rvx(p.n, self.ptr_to(ty)))
    }
    #[inline(never)]
    pub(crate) extern "C" fn builtin(&mut self, _id: u32, b: u32) -> Res<Ex> {
        self.expect(LP)?;
        let e = self.builtin_value(b)?;
        self.expect(RP)?;
        Ok(e)
    }
    extern "C" fn builtin_value(&mut self, b: u32) -> Res<Ex> {
        let int = |s: &mut Self, v: i64| rvx(s.iconst(I32, v), T_INT);
        let void = |n| rvx(n, T_VOID);
        match b {
            EXPECT => {
                let e = self.assignment()?;
                self.expect(lex::COMMA)?;
                let c = self.arg()?;
                let hint = if !self.is_const(c.n) {
                    0
                } else if self.nd(c.n).imm() != 0 {
                    X_LIKELY
                } else {
                    X_UNLIKELY
                };
                self.discard(c)?;
                if e.k == E_COND {
                    return Ok(Ex { fl: hint, ..e });
                }
                let e = self.rv(e)?;
                if self.nd(e.n).op == CMP
                    && self.tok.k() == RP
                    && matches!(self.peek()?.k(), RP | QUEST | ANDAND | OROR)
                {
                    return Ok(Ex { fl: hint, ..e });
                }
                Ok(Ex {
                    fl: hint,
                    ..self.cast(e, T_LONG)?
                })
            }
            CONSTANT_P => {
                let (mark, folds) = (self.mark(), self.f.folds);
                let e = self.arg()?;
                let is_folded = folds != self.f.folds;
                self.rewind(mark);
                let d = self.nd(e.n);
                let yes = e.k == E_RV
                    && !is_folded
                    && (d.op == CONST || d.op == FCONST || (d.op == GADDR && d.a == 0));
                Ok(int(self, yes as i64))
            }
            OFFSETOF => {
                let ty = self.type_name()?;
                let z = self.iconst(I64, 0);
                self.tok = self.tok.with_k(DOT);
                let e = self.postfix(memx(z, ty))?;
                Ok(rvx(e.n, T_ULONG))
            }
            VA_START => {
                if self.f.save_area == 0 {
                    return self.err("va_start in a function without variable arguments");
                }
                let ap = self.kept_pointer_arg()?.n;
                let mark = self.mark();
                self.drop_args()?;
                self.rewind(mark);
                let frame = self.mk(FRAMEADDR, I64, 0x10, 0, 0, 0, 0);
                let values = [
                    (I32, 0, self.iconst(I32, self.f.gprs as i64 * 8)),
                    (I32, 4, self.iconst(I32, 48 + self.f.fprs as i64 * 16)),
                    (I64, 8, self.add_off(frame, 16 + self.f.stack as i64)),
                    (I64, 16, self.laddr(self.f.save_area, 0)),
                ];
                for (mt, off, v) in values {
                    let a = self.add_off(ap, off);
                    let s = self.store(mt, a, v, false);
                    self.eval(s);
                }
                Ok(void(0))
            }
            VA_ARG => {
                let ap = self.pointer_arg()?.n;
                let ap = if self.is_simple(ap) {
                    ap
                } else {
                    self.stash(ap)
                };
                let ty = self.type_name()?;
                self.va_arg(ap, ty)
            }
            VA_COPY => {
                let (d, s) = (self.pointer_arg()?, self.pointer_arg()?);
                Ok(void(self.copy(d.n, s.n, 24)))
            }
            VA_END | A_SIGNAL_FENCE | CLEAR_CACHE => {
                self.drop_args()?;
                Ok(void(self.mk(FENCE, VOID, F_SIDE, 0, 0, 0, 0)))
            }
            COMPATIBLE => {
                let a = self.type_name()?;
                self.expect(lex::COMMA)?;
                let c = self.type_name()?;
                let yes = self.compatible(a & !3, c & !3);
                Ok(int(self, yes as i64))
            }
            CHOOSE => {
                let yes = self.const_int()? != 0;
                self.expect(lex::COMMA)?;
                let mark = self.mark();
                let x = self.assignment()?;
                if !yes {
                    self.rewind(mark);
                }
                self.expect(lex::COMMA)?;
                let mark = self.mark();
                let y = self.assignment()?;
                if yes {
                    self.rewind(mark);
                }
                Ok(if yes { x } else { y })
            }
            UNREACHABLE | TRAP_ => Ok(void(self.mk(
                TRAP,
                VOID,
                F_SIDE,
                (b == UNREACHABLE) as u8,
                0,
                0,
                0,
            ))),
            ALLOCA_ => {
                let e = self.arg()?;
                let n = self.conv(e, T_ULONG)?;
                Ok(rvx(self.alloca(n), self.t_voidp))
            }
            FRAME | RETURN => {
                let level = self.const_int()?;
                if !(0..=0xffff).contains(&level) {
                    return self.err("bad number of frames");
                }
                self.f.flags |= FN_FRAME;
                let mut n = self.mk(FRAMEADDR, I64, 0x10, 0, 0, 0, 0);
                for _ in 0..level {
                    n = self.load(I64, n, false);
                }
                if b == RETURN {
                    let a = self.add_off(n, 8);
                    n = self.load(I64, a, false);
                }
                Ok(rvx(n, self.t_voidp))
            }
            PREFETCH_ => {
                let p = self.arg()?;
                let p = self.conv(p, T_ULONG)?;
                self.drop_args()?;
                let fl = self.nd(p).fl;
                Ok(void(self.mk(
                    PREFETCH,
                    VOID,
                    fl & INHERITED | F_SIDE | (fl & 0xf0).max(0x10),
                    0,
                    p,
                    0,
                    0,
                )))
            }
            ASSUME_ALIGNED | EXTRACT_RETURN => {
                let p = self.arg()?;
                let p = self.conv(p, T_ULONG)?;
                self.drop_args()?;
                Ok(rvx(p, self.t_voidp))
            }
            OBJECT_SIZE => {
                let mark = self.mark();
                self.arg()?;
                self.rewind(mark);
                let kind = self.const_int()?;
                Ok(rvx(
                    self.iconst(I64, if kind & 2 != 0 { 0 } else { -1 }),
                    T_ULONG,
                ))
            }
            CLZ_..=CLRSBLL => {
                let (which, long) = ((b - CLZ_) / 3, (b - CLZ_) % 3 != 0);
                let (vt, bits) = if long { (I64, 64) } else { (I32, 32) };
                let e = self.arg()?;
                let mut n = self.conv(e, if long { T_ULONG } else { T_UINT })?;
                if self.is_const(n) {
                    let v = self.nd(n).imm();
                    let u = if long { v as u64 } else { v as u32 as u64 };
                    let r = match which {
                        0 => u.leading_zeros() - (64 - bits),
                        1 => u.trailing_zeros().min(bits),
                        2 => u.count_ones(),
                        3 => u.count_ones() & 1,
                        4 => {
                            if u == 0 {
                                0
                            } else {
                                u.trailing_zeros() + 1
                            }
                        }
                        _ => (v ^ v >> 63).leading_zeros() - (64 - bits) - 1,
                    };
                    return Ok(int(self, r as i64));
                }
                if which >= 4 {
                    n = self.stash(n);
                }
                let r = match which {
                    0..=2 => self.un(CLZ + which as u8, I32, 0, n),
                    3 => {
                        let (c, one) = (self.un(POPCNT, I32, 0, n), self.iconst(I32, 1));
                        self.bin(AND, I32, c, one)
                    }
                    4 => {
                        let (c, z) = (self.un(CTZ, I32, 0, n), self.iconst(I32, 0));
                        let c = self.add_off(c, 1);
                        self.select(n, c, z)
                    }
                    _ => {
                        let (s, one, low) = (
                            self.iconst(I32, bits as i64 - 1),
                            self.iconst(I32, 1),
                            self.iconst(vt, 1),
                        );
                        let sign = self.bin(SAR, vt, n, s);
                        let x = self.bin(XOR, vt, n, sign);
                        let x = self.bin(ir::SHL, vt, x, one);
                        let x = self.bin(OR, vt, x, low);
                        self.un(CLZ, I32, 0, x)
                    }
                };
                Ok(rvx(r, T_INT))
            }
            BSWAP16..=BSWAP64 => {
                let ty = [T_USHORT, T_UINT, T_ULONG][(b - BSWAP16) as usize];
                let e = self.arg()?;
                let n = self.conv(e, ty)?;
                let mt = self.t(ty).mt;
                if self.is_const(n) {
                    let v =
                        (self.nd(n).imm() as u64).swap_bytes() >> (64 - 8 * MT_SIZE[mt as usize]);
                    return Ok(rvx(self.iconst(vt_of(mt), v as i64), ty));
                }
                Ok(rvx(self.un(BSWAP, vt_of(mt), mt, n), ty))
            }
            ADD_O..=MUL_OP => {
                self.overflow([PLUS, MINUS, STAR][((b - ADD_O) % 3) as usize], b <= MUL_O)
            }
            INF..=NANL => {
                self.drop_args()?;
                let ty = [T_DOUBLE, T_FLOAT, T_LDOUBLE][((b - INF) % 3) as usize];
                Ok(rvx(
                    self.fconst(
                        self.t(ty).mt,
                        if b >= NAN {
                            f64::from_bits(0x7ff8 << 48)
                        } else {
                            f64::INFINITY
                        },
                    ),
                    ty,
                ))
            }
            ISNAN..=ISINF_SIGN => {
                let e = self.kept_arg()?;
                if !self.is_float(e.ty) {
                    return self.err("floating point number required");
                }
                let vt = self.nd(e.n).ty;
                let (abs, inf) = (self.un(FABS, vt, 0, e.n), self.fconst(vt, f64::INFINITY));
                let n = match b {
                    ISNAN => self.cmp(C_UNORD, e.n, e.n),
                    ISINF => self.cmp(C_EQ, abs, inf),
                    ISFINITE => self.cmp(C_LT, abs, inf),
                    ISNORMAL => {
                        let min = if vt == F80 {
                            let at = self
                                .literal(&[0, 0, 0, 0, 0, 0, 0, 0x80, 1, 0, 0, 0, 0, 0, 0, 0], 16);
                            let a = self.gaddr(0, at as i64);
                            self.load(F80, a, false)
                        } else {
                            self.fconst(
                                vt,
                                if vt == F32 {
                                    f32::MIN_POSITIVE as f64
                                } else {
                                    f64::MIN_POSITIVE
                                },
                            )
                        };
                        let (x, y) = (self.cmp(C_LT, abs, inf), self.cmp(C_GE, abs, min));
                        self.bin(AND, I32, x, y)
                    }
                    _ => {
                        let minus = self.fconst(vt, f64::NEG_INFINITY);
                        let (x, y) = (self.cmp(C_EQ, e.n, inf), self.cmp(C_EQ, e.n, minus));
                        self.bin(SUB, I32, x, y)
                    }
                };
                Ok(rvx(n, T_INT))
            }
            SIGNBIT..=SIGNBITL => {
                let e = self.arg()?;
                let d = self.conv(e, T_DOUBLE)?;
                let (bits, z) = (self.un(BITCAST, I64, 0, d), self.iconst(I64, 0));
                Ok(rvx(self.cmp(C_LT, bits, z), T_INT))
            }
            ISGREATER..=ISUNORDERED => {
                let (x, y) = (self.kept_arg()?, self.kept_arg()?);
                let ty = self.common_type(x.ty, y.ty)?;
                if !self.is_float(ty) {
                    return self.err("floating point number required");
                }
                let (x, y) = (self.conv(x, ty)?, self.conv(y, ty)?);
                if b == ISLESSGREATER {
                    let (p, q) = (self.cmp(C_LT, x, y), self.cmp(C_GT, x, y));
                    return Ok(rvx(self.bin(OR, I32, p, q), T_INT));
                }
                Ok(rvx(
                    self.cmp(
                        [C_GT, C_GE, C_LT, C_LE, 0, C_UNORD][(b - ISGREATER) as usize],
                        x,
                        y,
                    ),
                    T_INT,
                ))
            }
            SETJMP | LONGJMP => {
                let p = self.pointer_arg()?;
                self.drop_args()?;
                let n = self.call_runtime(
                    if b == SETJMP {
                        "__bun_cc_setjmp"
                    } else {
                        "__bun_cc_longjmp"
                    },
                    I32,
                    &[p.n],
                );
                if b == SETJMP {
                    self.f.flags |= FN_TWICE | FN_SAVE_ALL;
                    self.ir.nodes[n].x |= CALL_TWICE;
                }
                Ok(rvx(n, T_INT))
            }
            CLASSIFY => {
                let mark = self.mark();
                let ty = self.arg()?.ty;
                self.rewind(mark);
                let c = match self.kind(ty) {
                    KPTR => 5,
                    KFLOAT..=KLDOUBLE => 8,
                    KSTRUCT => 12,
                    KUNION => 13,
                    KVOID => 0,
                    _ => 1,
                };
                Ok(int(self, c))
            }
            A_LOAD_N => {
                let p = self.pointer_to_word()?;
                self.drop_args()?;
                let ty = self.t(p.ty).base;
                self.rv(memx(p.n, ty | Q_VOL))
            }
            A_STORE_N | A_XCHG_N | S_TAS => {
                let (p, v) = (self.pointer_to_word()?, self.arg()?);
                let order = if self.tok.k() != RP { self.arg()?.n } else { 0 };
                if b == A_STORE_N && self.is_const(order) && self.nd(order).imm() != 5 {
                    let ty = self.t(p.ty).base;
                    return Ok(void(self.assign(memx(p.n, ty | Q_VOL), v)?.n));
                }
                self.atomic(p, v, NOP)
            }
            A_LOAD | A_STORE | A_XCHG => {
                let (p, q) = (self.kept_pointer_arg()?, self.kept_pointer_arg()?);
                let (p, r) = (
                    self.as_bits(p)?,
                    if b == A_XCHG {
                        self.kept_pointer_arg()?
                    } else {
                        q
                    },
                );
                self.drop_args()?;
                let ty = self.t(p.ty).base;
                let old = if b == A_LOAD {
                    self.rv(memx(p.n, ty | Q_VOL))?
                } else {
                    self.atomic(p, memx(q.n, ty), NOP)?
                };
                Ok(void(if b == A_STORE {
                    old.n
                } else {
                    self.assign(memx(r.n, ty), old)?.n
                }))
            }
            A_CAS_N | A_CAS => {
                let (p, e, d) = if b == A_CAS {
                    (
                        self.kept_pointer_arg()?,
                        self.kept_pointer_arg()?,
                        self.kept_pointer_arg()?,
                    )
                } else {
                    (
                        self.pointer_to_word()?,
                        self.kept_pointer_arg()?,
                        self.kept_arg()?,
                    )
                };
                self.drop_args()?;
                let p = if b == A_CAS { self.as_bits(p)? } else { p };
                let ty = self.t(p.ty).base & !3;
                let want = self.rv(memx(e.n, ty))?.n;
                let want = self.stash(want);
                let d = self.conv(if b == A_CAS { memx(d.n, ty) } else { d }, ty)?;
                let d = self.stash(d);
                let old = self.cas(p, want, d);
                let (ok, done) = (self.cmp(C_EQ, old, want), self.label());
                self.stmt(S_BRT, 0, ok, done);
                let s = self.assign(memx(e.n, ty), rvx(old, ty))?;
                self.discard(s)?;
                self.place(done);
                Ok(rvx(ok, T_BOOL))
            }
            S_BOOL_CAS | S_VAL_CAS => {
                let (p, e, d) = (self.pointer_to_word()?, self.kept_arg()?, self.kept_arg()?);
                let ty = self.t(p.ty).base & !3;
                let (e, d) = (self.conv(e, ty)?, self.conv(d, ty)?);
                let (e, d) = (self.stash(e), self.stash(d));
                let old = self.cas(p, e, d);
                Ok(if b == S_VAL_CAS {
                    rvx(old, ty)
                } else {
                    rvx(self.cmp(C_EQ, old, e), T_BOOL)
                })
            }
            A_FETCH_ADD..=S_XOR_FETCH => {
                let i = b - A_FETCH_ADD;
                let op = [ADD, SUB, AND, OR, XOR][(i % 5) as usize];
                let (p, v) = (self.pointer_to_word()?, self.kept_arg()?);
                self.drop_args()?;
                let old = self.atomic(p, v, op)?;
                if i / 5 % 2 == 0 {
                    return Ok(old);
                }
                let v = self.conv(v, old.ty)?;
                let (vt, mt) = (self.nd(v).ty, self.t(old.ty).mt);
                let n = self.bin(op, vt, old.n, v);
                Ok(rvx(if mt < I32 { self.ext(mt, n) } else { n }, old.ty))
            }
            A_THREAD_FENCE | S_SYNC => {
                self.drop_args()?;
                Ok(void(self.mk(FENCE, VOID, F_SIDE, 1, 0, 0, 0)))
            }
            S_RELEASE | A_CLEAR | A_TAS => {
                let mut p = if b == S_RELEASE {
                    self.pointer_to_word()?
                } else {
                    self.pointer_arg()?
                };
                self.drop_args()?;
                if b != S_RELEASE {
                    p.ty = self.ptr_to(T_UCHAR);
                }
                let v = int(self, (b == A_TAS) as i64);
                let old = self.atomic(p, v, NOP)?;
                if b == A_TAS {
                    self.cast(old, T_BOOL)
                } else {
                    Ok(void(old.n))
                }
            }
            _ => {
                let size = self.const_int()?;
                self.eat(lex::COMMA)?;
                self.drop_args()?;
                Ok(int(self, (size <= 8) as i64))
            }
        }
    }

    /// The prototype has no assembler. It knows the templates that the programs under test use.
    pub(crate) fn asm_statement(&mut self) -> Res {
        self.next()?;
        while self.tok.k() != LP {
            self.next()?;
        }
        self.next()?;
        let mut text = Vec::new();
        self.string_bytes(&mut text)?;
        text.pop();
        let mut operands: [Vec<(Vec<u8>, Ex)>; 2] = [Vec::new(), Vec::new()];
        let mut section = 0;
        while self.eat(COLON)? {
            while self.tok.k() != COLON && self.tok.k() != RP {
                if self.eat(LB)? {
                    self.next()?;
                    self.expect(RB)?;
                }
                if self.tok.k() != STR {
                    return self.err("unsupported: asm goto");
                }
                let mut c = Vec::new();
                self.string_bytes(&mut c)?;
                c.pop();
                if section < 2 {
                    self.expect(LP)?;
                    let mut e = self.expr()?;
                    self.expect(RP)?;
                    if c.iter().all(|&x| b"=+&m".contains(&x)) {
                        let a = self.address_of(e)?;
                        let n = self.stash(a.n);
                        let n = self.mk(ASM, I64, F_SIDE | 0x10, 0, n, 0, 0);
                        self.eval(n);
                        c.clear();
                    } else if section == 1 {
                        e = self.rv(e)?;
                        if e.k == E_RV {
                            e.n = self.stash(e.n);
                        }
                    } else if e.k == E_MEM {
                        e.n = self.stash(e.n);
                    }
                    operands[section].push((c, e));
                }
                self.eat(lex::COMMA)?;
            }
            section += 1;
        }
        self.expect(RP)?;
        self.expect(SEMI)?;
        let text = lossy(&text);
        let text = text.trim();
        let [outs, ins] = operands;
        let opaque = |s: &mut Self, l: Ex, v: Ex| {
            let mut v = s.rv(v)?;
            if v.k == E_RV {
                let d = *s.nd(v.n);
                v.n = s.mk(ASM, d.ty, d.fl & 0xf7 | F_SIDE | 0x10, 0, v.n, 0, 0);
            }
            let a = s.assign(l, v)?;
            s.discard(a)
        };
        if text.is_empty()
            || text.starts_with(".p2align")
            || text.starts_with('#')
            || matches!(text, "nop" | "pause" | "rep; nop")
        {
            for (i, (c, l)) in outs.iter().enumerate() {
                if let Some(t) = ins.iter().find(|x| x.0 == [b'0' + i as u8]) {
                    opaque(self, *l, t.1)?;
                } else if c.starts_with(b"+") {
                    opaque(self, *l, *l)?;
                }
            }
            let n = self.mk(FENCE, VOID, F_SIDE, 0, 0, 0, 0);
            self.eval(n);
        } else if text == "mfence" {
            let n = self.mk(FENCE, VOID, F_SIDE, 1, 0, 0, 0);
            self.eval(n);
        } else if text == "cpuid" {
            let v = self.temp_agg(T_U128);
            let mut args = [self.laddr(v, 0), 0, 0];
            for (i, r) in [b"a", b"c"].into_iter().enumerate() {
                args[i + 1] = match ins.iter().find(|x| x.0 == r) {
                    Some(x) => self.conv(x.1, T_UINT)?,
                    None => self.iconst(I32, 0),
                };
            }
            let c = self.call_runtime("__bun_cc_cpuid", VOID, &args);
            self.eval(c);
            for (c, l) in &outs {
                let a = self.laddr(v, (c[1] - b'a') as i32 * 4);
                let s = self.assign(*l, memx(a, T_UINT))?;
                self.discard(s)?;
            }
        } else if text.starts_with("cmp %1, %2") && text.ends_with("cmova %3, %0") {
            let c = self.cmp(C_A, ins[1].1.n, ins[0].1.n);
            let old = self.rv(outs[0].1)?;
            let v = self.select(c, ins[2].1.n, old.n);
            let s = self.assign(outs[0].1, rvx(v, old.ty))?;
            self.discard(s)?;
        } else {
            return self.err(&format!("unsupported: asm {text}"));
        }
        self.end_expr();
        Ok(())
    }
}
