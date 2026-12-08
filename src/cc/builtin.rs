use crate::expr::*;
use crate::features::{FMA, SSE4_1};
use crate::float::LongDouble;
use crate::ir::{self, *};
use crate::lex::{self, *};
use crate::target::{Arch, Convention, System};
use crate::types::*;
use crate::util::*;
use crate::*;

macro_rules! builtins { ($($($n:ident)? $s:literal),* $(,)?) => {
    $($(const $n: u32 = index_of(BUILTINS, $s) as u32;)?)*
    pub(crate) const BUILTINS: &[&str] = &[$($s),*];
} }
builtins! {
    EXPECT "__builtin_expect", EXPECT_WITH "__builtin_expect_with_probability", ADDRESS_OF "__builtin_addressof", BIT_CAST "__builtin_bit_cast", COMPLEX "__builtin_complex", UNWIND_INIT "__builtin_unwind_init",
    CONSTANT_P "__builtin_constant_p", OFFSETOF "__builtin_offsetof", VA_START "__builtin_va_start", C23_VA_START "__builtin_c23_va_start", VA_ARG "__builtin_va_arg", VA_END "__builtin_va_end", VA_COPY "__builtin_va_copy",
    COMPATIBLE "__builtin_types_compatible_p", CHOOSE "__builtin_choose_expr", UNREACHABLE "__builtin_unreachable", TRAP_ "__builtin_trap", ALLOCA_ "__builtin_alloca", ALLOCA_UNINITIALIZED "__builtin_alloca_uninitialized",
    FRAME "__builtin_frame_address", RETURN "__builtin_return_address", PREFETCH_ "__builtin_prefetch", ASSUME_ALIGNED "__builtin_assume_aligned", OBJECT_SIZE "__builtin_object_size", DYNAMIC_OBJECT_SIZE "__builtin_dynamic_object_size",
    CLZ_ "__builtin_clz", "__builtin_clzl", "__builtin_clzll", "__builtin_ctz", "__builtin_ctzl", "__builtin_ctzll",
    "__builtin_popcount", "__builtin_popcountl", "__builtin_popcountll", "__builtin_parity", "__builtin_parityl", "__builtin_parityll",
    "__builtin_ffs", "__builtin_ffsl", "__builtin_ffsll", "__builtin_clrsb", "__builtin_clrsbl", CLRSBLL "__builtin_clrsbll",
    BSWAP16 "__builtin_bswap16", "__builtin_bswap32", BSWAP64 "__builtin_bswap64",
    ADD_O "__builtin_add_overflow", "__builtin_sub_overflow", MUL_O "__builtin_mul_overflow", "__builtin_add_overflow_p", "__builtin_sub_overflow_p", MUL_OP "__builtin_mul_overflow_p",
    INF "__builtin_inf", "__builtin_inff", "__builtin_infl", "__builtin_huge_val", "__builtin_huge_valf", "__builtin_huge_vall", NAN "__builtin_nan", "__builtin_nanf", "__builtin_nanl",
    NANS "__builtin_nans", "__builtin_nansf", NANSL "__builtin_nansl",
    ISNAN "__builtin_isnan", ISINF "__builtin_isinf", ISFINITE "__builtin_isfinite", ISNORMAL "__builtin_isnormal", ISINF_SIGN "__builtin_isinf_sign", SIGNBIT "__builtin_signbit", "__builtin_signbitf", SIGNBITL "__builtin_signbitl",
    ISGREATER "__builtin_isgreater", "__builtin_isgreaterequal", "__builtin_isless", "__builtin_islessequal", ISLESSGREATER "__builtin_islessgreater", ISUNORDERED "__builtin_isunordered",
    SETJMP "__builtin_setjmp", LONGJMP "__builtin_longjmp", CLASSIFY "__builtin_classify_type", CLEAR_CACHE "__builtin___clear_cache", EXTRACT_RETURN "__builtin_extract_return_addr", FROB_RETURN "__builtin_frob_return_addr", CF_STRING "__builtin___CFStringMakeConstantString",
    CPU_INIT "__builtin_cpu_init", CPU_SUPPORTS "__builtin_cpu_supports", NONTEMPORAL_LOAD "__builtin_nontemporal_load", NONTEMPORAL_STORE "__builtin_nontemporal_store",
    SHUFFLEVECTOR "__builtin_shufflevector", SHUFFLE "__builtin_shuffle", CONVERTVECTOR "__builtin_convertvector",
    A_LOAD_N "__atomic_load_n", A_STORE_N "__atomic_store_n", A_XCHG_N "__atomic_exchange_n", A_CAS_N "__atomic_compare_exchange_n",
    A_FETCH_ADD "__atomic_fetch_add", "__atomic_fetch_sub", "__atomic_fetch_and", "__atomic_fetch_or", "__atomic_fetch_xor",
    "__atomic_add_fetch", "__atomic_sub_fetch", "__atomic_and_fetch", "__atomic_or_fetch", "__atomic_xor_fetch",
    "__sync_fetch_and_add", "__sync_fetch_and_sub", "__sync_fetch_and_and", "__sync_fetch_and_or", "__sync_fetch_and_xor",
    "__sync_add_and_fetch", "__sync_sub_and_fetch", "__sync_and_and_fetch", "__sync_or_and_fetch", "__sync_xor_and_fetch",
    S_BOOL_CAS "__sync_bool_compare_and_swap", S_VAL_CAS "__sync_val_compare_and_swap", S_TAS "__sync_lock_test_and_set", S_RELEASE "__sync_lock_release",
    A_THREAD_FENCE "__atomic_thread_fence", A_SIGNAL_FENCE "__atomic_signal_fence", S_SYNC "__sync_synchronize", A_TAS "__atomic_test_and_set", A_CLEAR "__atomic_clear", "__atomic_always_lock_free",
}
const RELAXED: i64 = 0;
const RELEASE: i64 = 3;
const SEQUENTIALLY_CONSISTENT: i64 = 5;
pub(crate) const LIBC0: u8 = 110;
const L_MEMCPY: u8 = 110;
const L_MEMMOVE: u8 = 111;
const L_MEMSET: u8 = 112;
const L_STRLEN: u8 = 113;
const L_ABS: u8 = 114;
const L_FABS: u8 = 115;
const L_SQRT: u8 = 116;
const L_ALLOCA: u8 = 117;
pub(crate) const L_SETJMP: u8 = 118;
const L_FLOOR: u8 = 119;
const L_CEIL: u8 = 120;
const L_TRUNC: u8 = 121;
const L_RINT: u8 = 122;
const L_NEARBYINT: u8 = 123;
const L_ROUNDEVEN: u8 = 124;
const L_ROUND: u8 = 125;
const L_FMAX: u8 = 126;
const L_FMIN: u8 = 127;
const L_FMA: u8 = 128;
const L_COPYSIGN: u8 = 129;
const L_CREAL: u8 = 130;
const L_CIMAG: u8 = 131;
const L_CONJ: u8 = 132;
const L_MEMPCPY: u8 = 133;
const L_LRINT: u8 = 134;
const L_LROUND: u8 = 135;
// Microsoft's, which no library has.
const L_RETURN_ADDRESS: u8 = 136;
const L_PLACE_OF_RETURN_ADDRESS: u8 = 137;
const L_ALLOCA_OF_MICROSOFT: u8 = 138;
const L_EXCEPTION_INFO: u8 = 139;
const L_EXCEPTION_CODE: u8 = 140;
const L_ABNORMAL_TERMINATION: u8 = 141;
pub(crate) static LIBC: &[(&str, u8)] = &[
    ("memcpy", L_MEMCPY),
    ("mempcpy", L_MEMPCPY),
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
    ("floor", L_FLOOR),
    ("floorf", L_FLOOR),
    ("ceil", L_CEIL),
    ("ceilf", L_CEIL),
    ("trunc", L_TRUNC),
    ("truncf", L_TRUNC),
    ("rint", L_RINT),
    ("rintf", L_RINT),
    ("nearbyint", L_NEARBYINT),
    ("nearbyintf", L_NEARBYINT),
    ("roundeven", L_ROUNDEVEN),
    ("roundevenf", L_ROUNDEVEN),
    ("round", L_ROUND),
    ("roundf", L_ROUND),
    ("lrint", L_LRINT),
    ("lrintf", L_LRINT),
    ("llrint", L_LRINT),
    ("llrintf", L_LRINT),
    ("lround", L_LROUND),
    ("lroundf", L_LROUND),
    ("llround", L_LROUND),
    ("llroundf", L_LROUND),
    ("fmax", L_FMAX),
    ("fmaxf", L_FMAX),
    ("fmin", L_FMIN),
    ("fminf", L_FMIN),
    ("fma", L_FMA),
    ("fmaf", L_FMA),
    ("copysign", L_COPYSIGN),
    ("copysignf", L_COPYSIGN),
    ("creal", L_CREAL),
    ("crealf", L_CREAL),
    ("creall", L_CREAL),
    ("cimag", L_CIMAG),
    ("cimagf", L_CIMAG),
    ("cimagl", L_CIMAG),
    ("conj", L_CONJ),
    ("conjf", L_CONJ),
    ("conjl", L_CONJ),
    ("alloca", L_ALLOCA),
    ("_alloca", L_ALLOCA_OF_MICROSOFT),
    ("_ReturnAddress", L_RETURN_ADDRESS),
    ("_AddressOfReturnAddress", L_PLACE_OF_RETURN_ADDRESS),
    ("_exception_info", L_EXCEPTION_INFO),
    ("_exception_code", L_EXCEPTION_CODE),
    ("_abnormal_termination", L_ABNORMAL_TERMINATION),
    ("setjmp", L_SETJMP),
    ("_setjmp", L_SETJMP),
    ("_setjmpex", L_SETJMP),
    ("sigsetjmp", L_SETJMP),
    ("__sigsetjmp", L_SETJMP),
    ("vfork", L_SETJMP),
    ("getcontext", L_SETJMP),
];
/// What is known of functions that have not been declared: the result, then the parameters.
static SIGNATURES: &str = " abort:v exit:vi _exit:vi _Exit:vi malloc:pz calloc:pzz realloc:ppz free:vp alloca:pz memcpy:pppz memccpy:pppiz mempcpy:pppz memmove:pppz memset:ppiz memcmp:ippz memchr:ppiz bcmp:ippz bcopy:vppz bzero:vpz \
    strlen:zc strnlen:zcz strcpy:ccc stpcpy:ccc strncpy:cccz stpncpy:cccz strlcpy:zccz strlcat:zccz strcat:ccc strncat:cccz strcmp:icc strncmp:iccz strcasecmp:icc strncasecmp:iccz strchr:cci strrchr:cci index:cci rindex:cci strstr:ccc strpbrk:ccc strspn:zcc strcspn:zcc strdup:cc strndup:ccz \
    printf:ic. sprintf:icc. snprintf:iczc. fprintf:ipc. vprintf:icV vsprintf:iccV vsnprintf:iczcV vfprintf:ipcV sscanf:icc. puts:ic putchar:ii fputs:icp fputc:iip fwrite:zpzzp \
    scanf:ic. fscanf:ipc. vscanf:icV vsscanf:iccV vfscanf:ipcV putc:iip putc_unlocked:iip putchar_unlocked:ii fputc_unlocked:iip fputs_unlocked:icp fwrite_unlocked:zpzzp strftime:zczcp \
    aligned_alloc:pzz posix_memalign:ipzz wcslen:zp wcscmp:ipp wcsncmp:ippz wcschr:wpi wmemchr:wpiz wmemcmp:ippz wmemcpy:wppz wmemmove:wppz fork:i execv:icp execvp:icp execve:icpp execl:icc. execlp:icc. execle:icc. \
    abs:ii labs:ll llabs:LL imaxabs:LL ffs:ii isalnum:ii isalpha:ii isascii:ii isblank:ii iscntrl:ii isdigit:ii isgraph:ii islower:ii isprint:ii ispunct:ii isspace:ii isupper:ii isxdigit:ii \
    toascii:ii toupper:ii tolower:ii setjmp:ip longjmp:vpi fegetround:i fesetround:ii feclearexcept:ii feraiseexcept:ii fetestexcept:ii __bun_cc_lock:vp __bun_cc_unlock:vp ";
/// With `f` or `l` behind the name, `d` stands for `float` or `long double`. `x` has two of them.
static FAMILIES: &str = " acos:dd acosh:dd asin:dd asinh:dd atan:dd atanh:dd cbrt:dd ceil:dd cos:dd cosh:dd erf:dd erfc:dd exp:dd exp10:dd exp2:dd expm1:dd fabs:dd floor:dd gamma:dd j0:dd j1:dd lgamma:dd \
    log:dd log10:dd log1p:dd log2:dd logb:dd nearbyint:dd pow10:dd rint:dd round:dd roundeven:dd significand:dd sin:dd sinh:dd sqrt:dd tan:dd tanh:dd tgamma:dd trunc:dd y0:dd y1:dd \
    atan2:ddd copysign:ddd drem:ddd fdim:ddd fmax:ddd fmaximum:ddd fmaximum_num:ddd fmin:ddd fminimum:ddd fminimum_num:ddd fmod:ddd hypot:ddd nextafter:ddd pow:ddd remainder:ddd scalb:ddd \
    fma:dddd frexp:ddp modf:ddp remquo:dddp ldexp:ddi scalbn:ddi scalbln:ddl nexttoward:ddD jn:did yn:did sincos:vdpp ilogb:id finite:id isinf:id isnan:id lrint:ld lround:ld llrint:Ld llround:Ld \
    cabs:dx carg:dx cimag:dx creal:dx cacos:xx cacosh:xx casin:xx casinh:xx catan:xx catanh:xx ccos:xx ccosh:xx cexp:xx clog:xx clog10:xx conj:xx cproj:xx csin:xx csinh:xx csqrt:xx ctan:xx ctanh:xx cpow:xxx ";

impl Tu {
    pub(crate) fn is_builtin(&mut self, id: u32) -> bool {
        if let Some((other, _)) = self.for_other_type(id) {
            return self.is_builtin(other);
        }
        let name = self.name(id).strip_prefix(b"__builtin_");
        self.syms[self.idents[id].sym].kind == SY_BUILTIN
            || name.is_some_and(|it| Self::signature(Self::without_checks(it).0).is_some())
            || (name.is_some() && self.is_defined(id))
            || self.is_generic(id)
            || self.is_intrinsic(id)
    }
    /// What `__builtin_sqrtf32` and `__atomic_load_4` come to, and the type that the name has told.
    fn for_other_type(&mut self, id: u32) -> Option<(u32, Ty)> {
        let name = self.name(id);
        let (stem, suffix, ty): (_, &[u8], _) = if name.starts_with(b"__builtin_") {
            let (stem, suffix) = name.split_at(bun_highway::last_index_of_char(name, b'f')?);
            match suffix {
                b"f16" if matches!(stem, b"__builtin_modf" | b"__builtin_sincos") => return None,
                b"f16" => (stem, b"f", T_HALF),
                b"f32" => (stem, b"f", T_FLOAT),
                b"f64" | b"f32x" => (stem, b"", T_DOUBLE),
                b"f64x" => (stem, b"l", T_LDOUBLE),
                _ => return None,
            }
        } else if name.starts_with(b"__atomic_") || name.starts_with(b"__sync_") {
            let (stem, suffix) = name.split_at(bun_highway::last_index_of_char(name, b'_')?);
            let sizes: [&[u8]; 5] = [b"_1", b"_2", b"_4", b"_8", b"_16"];
            let size = 1 << sizes.iter().position(|it| *it == suffix)?;
            let moves = [&b"_load"[..], b"_store", b"_exchange"];
            let moves = moves.iter().any(|it| stem.ends_with(it));
            let ty = self.integer_of_size(size) + 4;
            (stem, if moves { b"_n" } else { b"" }, ty)
        } else {
            return None;
        };
        let name = [stem, suffix].concat();
        let other = self.intern_str(&name);
        let s = &self.syms[self.idents[other].sym];
        let has_no_size = self.is_int(ty) && s.kind == SY_BUILTIN && s.v > S_RELEASE;
        (!has_no_size).then_some((other, ty))
    }
    /// The name has been read, and the parenthesis comes next.
    #[cold]
    pub(crate) fn rare_builtin(&mut self, id: u32) -> Res<Option<Ex>> {
        if self.is_generic(id) {
            self.next()?;
            let e = self.call_of_generic(id, Vec::new())?;
            self.expect(RP)?;
            return Ok(Some(e));
        }
        let Some((other, ty)) = self.for_other_type(id) else {
            return Ok(None);
        };
        let s = self.syms[self.lookup(other)];
        let e = if !self.is_float(ty) && !self.is_half(ty) {
            self.next()?;
            let p = rvx(self.kept_pointer_arg()?.n, self.ptr_to(ty));
            let e = match s.kind {
                SY_BUILTIN => self.atomic_builtin(other, s.v, p)?,
                _ => self.call_of_generic(other, vec![p])?,
            };
            self.expect(RP)?;
            return Ok(Some(e));
        } else if s.kind == SY_BUILTIN {
            self.builtin(other, s.v)?
        } else if let Some(function) = self.library_function(other) {
            self.call(function)?
        } else {
            return self.rare_builtin(other);
        };
        match e.k == E_RV && e.ty == T_FLOAT {
            true => self.cast(e, ty).map(Some),
            false => Ok(Some(e)),
        }
    }
    /// What `__memcpy_chk` and the like come to, and where the arguments are that it does without. Zero for the last one.
    fn without_checks(name: &[u8]) -> (&[u8], Option<i64>) {
        let checked = name.strip_prefix(b"__");
        let Some(plain) = checked.and_then(|it| it.strip_suffix(b"_chk")) else {
            return (name, None);
        };
        let dropped = match plain.strip_prefix(b"v").unwrap_or(plain) {
            b"printf" => 0b1,
            b"fprintf" => 0b10,
            b"sprintf" => 0b110,
            b"snprintf" => 0b1100,
            _ => 0,
        };
        (plain, Some(dropped))
    }
    /// And what `d` stands for.
    fn signature(name: &[u8]) -> Option<(&'static [u8], Ty)> {
        let find = |table: &'static str, name: &[u8]| {
            let key = [b" ", name, b":"].concat();
            let rest =
                &table.as_bytes()[bun_highway::memmem(table.as_bytes(), &key)? + key.len()..];
            Some(&rest[..bun_highway::index_of_char(rest, b' ').unwrap_or(rest.len())])
        };
        if let Some(it) = find(SIGNATURES, name).or_else(|| find(FAMILIES, name)) {
            return Some((it, T_DOUBLE));
        }
        match name {
            [stem @ .., b'f'] => Some((find(FAMILIES, stem)?, T_FLOAT)),
            [stem @ .., b'l'] => Some((find(FAMILIES, stem)?, T_LDOUBLE)),
            _ => None,
        }
    }
    #[cold]
    pub(crate) fn library_function(&mut self, id: u32) -> Option<Ex> {
        let full = self.name(id).to_vec();
        let name = full.strip_prefix(b"__builtin_").unwrap_or(&full);
        let (mut name, dropped) = Self::without_checks(name);
        let (sig, real) = Self::signature(name)?;
        // Microsoft's headers define these.
        if self.g.options.target.follows_microsoft() {
            if matches!(name, b"frexpf" | b"ldexpf" | b"hypotf") {
                return None;
            }
            name = &name[..name.len() - (real == T_LDOUBLE) as usize];
        }
        let plain = if name.len() == full.len() {
            id
        } else {
            self.intern_str(name)
        };
        let (charp, list) = (self.ptr_to(T_CHAR), self.adjust_parameter(self.t_valist));
        let (wide, complex) = (self.ptr_to(self.t_wchar), self.complex_of(real).ok()?);
        let of = |s: &Self, c: u8| match c {
            b'v' => T_VOID,
            b'i' => T_INT,
            b'l' => T_LONG,
            b'L' => T_LLONG,
            b'z' => s.t_size,
            b'p' => s.t_voidp,
            b'c' => charp,
            b'V' => list,
            b'w' => wide,
            b'd' => real,
            b'x' => complex,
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
        t.len = dropped.map_or(0, |it| if it == 0 { 1 << n } else { it });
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
        let description = self.g.link.description_of_thread_local(g);
        let args = [self.gaddr(g, 0), self.gaddr(0, description as i64)];
        memx(self.call_runtime("__bun_cc_thread_local", I64, &args), ty)
    }
    fn is_like_any_function(&self, id: u32) -> bool {
        self.syms[self.lookup(id)].fl & SF_STATIC != 0
            || match self.idents[id].special {
                ..L_RETURN_ADDRESS => self.g.options.no_builtin,
                _ => !self.g.options.target.follows_microsoft(),
            }
    }
    /// The same for a function whose only parameter is complex.
    #[cold]
    pub(crate) fn libc_call_with_complex(&mut self, id: u32, a: Ex, result: Ty) -> Res<Option<Ex>> {
        let e = match self.idents[id].special {
            _ if self.is_like_any_function(id) => return Ok(None),
            k @ (L_CREAL | L_CIMAG) => self.part_of_number(a, k == L_CIMAG)?,
            L_CONJ => self.unop_of_complex(TILDE, a)?,
            _ => return Ok(None),
        };
        Ok(self.compatible(e.ty, result).then_some(e))
    }
    /// A call that is better done in place.
    #[inline(never)]
    pub(crate) fn libc_call(&mut self, id: u32, base: u32, result: u8) -> Res<Option<Ex>> {
        if self.is_like_any_function(id) {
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
            // Not every system has it.
            (L_MEMPCPY, 3) if (0..3).all(|i| self.nd(arg(self, i)).ty == I64) => {
                let (size, size_again) = self.twice(arg(self, 2));
                let call = self.call_runtime("memcpy", I64, &[arg(self, 0), arg(self, 1), size]);
                let (first, again) = self.twice(call);
                let end = self.bin(ADD, I64, again, size_again);
                Some(rvx(self.comma(first, end), self.t_voidp))
            }
            (L_STRLEN, 1) => {
                let d = *self.nd(arg(self, 0));
                if d.op != GADDR || d.a != 0 {
                    return Ok(None);
                }
                let end = self.g.link.top[crate::link::LITERALS];
                self.literal_at(arg(self, 0), 1)
                    .and_then(|at| (at..end).position(|p| self.g.link.read_array(p) == [0]))
                    .map(|len| rvx(self.iconst(I64, len as i64), self.t_size))
            }
            (L_ABS, 1) if self.nd(arg(self, 0)).ty <= I64 => {
                let vt = self.nd(arg(self, 0)).ty;
                let (first, again) = self.twice(arg(self, 0));
                let z = self.iconst(vt, 0);
                let (c, neg) = (self.cmp(C_LT, again, z), self.bin(SUB, vt, z, again));
                let r = self.select(c, neg, again);
                Some(rvx(
                    self.comma(first, r),
                    if vt == I32 { T_INT } else { self.t_ptrdiff },
                ))
            }
            (k @ (L_FABS | L_SQRT), 1)
                if self.nd(arg(self, 0)).ty >= F32
                    && (k == L_FABS
                        || (self.may_leave_errno()
                            && self.nd(arg(self, 0)).ty != F80
                            && self.nd(arg(self, 0)).op != FCONST)) =>
            {
                let a = arg(self, 0);
                let vt = self.nd(a).ty;
                let r = if k == L_FABS && self.nd(a).op == FCONST {
                    self.fconst(vt, self.fval(a).abs())
                } else if let Some(known) = self.known_long_double(a) {
                    self.long_double(known.abs())
                } else if k == L_FABS {
                    self.un(FABS, vt, 0, a)
                } else {
                    self.convert(SQRT, vt, a)
                };
                Some(rvx(r, T_FLOAT + (vt - F32) as u32 * 4))
            }
            (k @ (L_SQRT | L_FLOOR..=L_COPYSIGN), 1..=3) => {
                let args = [0, 1, 2].map(|i| arg(self, i.min(n - 1)));
                let vt = F64 - self.name(id).ends_with(b"f") as u8;
                (result == vt && args.iter().all(|&it| self.nd(it).ty == vt))
                    .then(|| self.math_in_place(k, vt, &args[..n as usize]))
                    .flatten()
                    .map(|it| rvx(it, T_FLOAT + (vt - F32) as u32 * 4))
            }
            (k @ (L_LRINT | L_LROUND), 1) => {
                let vt = F64 - self.name(id).ends_with(b"f") as u8;
                let how = if k == L_LRINT { L_RINT } else { L_ROUND };
                let ty = if self.name(id).starts_with(b"ll") {
                    T_LLONG
                } else {
                    T_LONG
                };
                (result == self.t(ty).mt
                    && self.nd(arg(self, 0)).ty == vt
                    && self.nd(arg(self, 0)).op != FCONST)
                    .then(|| self.math_in_place(how, vt, &[arg(self, 0)]))
                    .flatten()
                    .map(|it| rvx(self.convert(F2I, result, it), ty))
            }
            (k @ (L_RETURN_ADDRESS | L_PLACE_OF_RETURN_ADDRESS), 0) => {
                self.f.flags |= FN_FRAME;
                let frame = self.mk(FRAMEADDR, I64, 0x10, 0, 0, 0, 0);
                let mut n = self.add_off(frame, 8);
                if k == L_RETURN_ADDRESS {
                    n = self.load(I64, n, false);
                }
                Some(rvx(n, self.t_voidp))
            }
            (k @ L_EXCEPTION_INFO..=L_ABNORMAL_TERMINATION, 0) => {
                let [information, code, is_abnormal] = self.f.of_exception;
                // Not from an array: for ARM64, LLVM 23.1.1 drops the store of its first element.
                let (v, ty) = match k {
                    L_EXCEPTION_INFO => (information, self.t_voidp),
                    L_EXCEPTION_CODE => (code, T_ULONG),
                    _ => (is_abnormal, T_INT),
                };
                if v == 0 {
                    return self.err("there is no exception to ask about here");
                }
                Some(rvx(self.var_node(v), ty))
            }
            (L_ALLOCA | L_ALLOCA_OF_MICROSOFT, 1) => {
                let size = self.conv(
                    rvx(
                        arg(self, 0),
                        if self.nd(arg(self, 0)).ty == I32 {
                            T_INT
                        } else {
                            T_LLONG
                        },
                    ),
                    T_LLONG,
                )?;
                Some(rvx(self.alloca_until_return(size), self.t_voidp))
            }
            _ => None,
        })
    }
    fn math_in_place(&mut self, k: u8, vt: u8, args: &[u32]) -> Option<u32> {
        if let (L_COPYSIGN, &[a, b]) = (k, args) {
            let sign = if vt == F32 { i32::MIN as i64 } else { i64::MIN };
            let (rest, sign) = (self.iconst(vt - 2, !sign), self.iconst(vt - 2, sign));
            let (a, b) = (self.raw_bits(a), self.raw_bits(b));
            let (a, b) = (
                self.bin(AND, vt - 2, a, rest),
                self.bin(AND, vt - 2, b, sign),
            );
            let bits = self.bin(OR, vt - 2, a, b);
            return Some(self.from_bits(bits, vt));
        }
        let is_number = |&n: &u32| self.nd(n).op == FCONST && !self.fval(n).is_nan();
        if args.iter().all(is_number) {
            let (x, last) = (self.fval(args[0]), self.fval(args[args.len() - 1]));
            let v = match (k, args.len()) {
                (L_SQRT, 1) if x >= 0.0 && !self.is_strict() => x.sqrt(),
                (L_FLOOR, 1) => x.floor(),
                (L_CEIL, 1) => x.ceil(),
                (L_TRUNC, 1) => x.trunc(),
                (L_ROUNDEVEN, 1) => x.round_ties_even(),
                (L_ROUND, 1) => x.round(),
                (L_FMAX, 2) if x != last => x.max(last),
                (L_FMIN, 2) if x != last => x.min(last),
                _ => f64::NAN,
            };
            if !v.is_nan() {
                return Some(self.fconst(vt, v));
            }
        }
        let (features, r) = (self.features_with(vt), if vt == F32 { 's' } else { 'd' });
        let u = k.wrapping_sub(L_FLOOR);
        let text = match (self.g.options.target.arch, k, args.len()) {
            (Arch::X64, L_FLOOR..=L_ROUNDEVEN, 1) if features & SSE4_1 != 0 => {
                let how = [9, 10, 11, 4, 12, 8][(k - L_FLOOR) as usize];
                format!("=0u{u} ~rounds{r} ${how},%1,[%1,]%0")
            }
            (Arch::X64, L_FMA, 3) if features & FMA != 0 => {
                format!("=trru{u} vfmadd213s{r} %3,%2,%0")
            }
            (Arch::Arm64, L_FLOOR..=L_ROUND, 1) => {
                let how = b"mpzxina"[(k - L_FLOOR) as usize] as char;
                format!("=ru{u} frint{how} %{r}0,%{r}1")
            }
            (Arch::Arm64, L_FMAX, 2) => format!("=rru{u} fmaxnm %{r}0,%{r}1,%{r}2"),
            (Arch::Arm64, L_FMIN, 2) => format!("=rru{u} fminnm %{r}0,%{r}1,%{r}2"),
            (Arch::Arm64, L_FMA, 3) => format!("=rrru{u} fmadd %{r}0,%{r}1,%{r}2,%{r}3"),
            _ => return None,
        };
        Some(self.insn(vt, &text, args))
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
    pub(crate) extern "C" fn arg(&mut self) -> Res<Ex> {
        let e = self.assignment()?;
        let e = self.rv(e)?;
        self.end_of_arg()?;
        Ok(e)
    }
    pub(crate) fn end_of_arg(&mut self) -> Res {
        if self.tok.k() != RP {
            self.expect(lex::COMMA)?;
            if self.tok.k() == RP {
                return self.err("expression expected");
            }
        }
        Ok(())
    }
    pub(crate) extern "C" fn kept_arg(&mut self) -> Res<Ex> {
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
    fn may_leave_errno(&self) -> bool {
        self.g.options.no_math_errno || self.g.options.target.system == System::MacOs
    }
    /// The address of a `va_list`, and what it follows.
    fn list_arg(&mut self) -> Res<(u32, Convention)> {
        let e = self.assignment()?;
        self.end_of_arg()?;
        if self.kind(self.t_valist) != KARRAY {
            if !self.compatible(e.ty & !3, self.t_valist) {
                return self.err("va_list required");
            }
            return Ok((self.address_of(e)?.n, self.convention));
        } else if self.kind(e.ty) == KPTR && self.kind(self.t(e.ty).base) == KCHAR {
            return Ok((self.address_of(e)?.n, Convention::WindowsX64));
        }
        let e = self.rv(e)?;
        Ok((self.pointer(e)?.n, self.convention))
    }
    /// The strongest if it is not known.
    fn order_arg(&mut self) -> Res<i64> {
        let e = self.arg()?;
        if self.is_const(e.n) {
            return Ok(self.nd(e.n).imm());
        }
        self.discard(e)?;
        Ok(SEQUENTIALLY_CONSISTENT)
    }
    fn drop_args(&mut self) -> Res {
        while self.tok.k() != RP {
            let e = self.arg()?;
            self.discard(e)?;
        }
        Ok(())
    }
    fn long_like(&self, ty: Ty) -> Ty {
        T_LLONG + self.is_unsigned(ty) as u32 * 4
    }
    /// What a bit-field keeps of a value.
    fn lowest_bits(&mut self, e: Ex, width: u8) -> Res<Ex> {
        let unused = rvx(self.iconst(I32, 64 - width as i64), T_INT);
        let e = self.cast(e, self.long_like(e.ty))?;
        let e = self.binop(lex::SHL, e, unused)?;
        self.binop(lex::SHR, e, unused)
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
            self.pointer(r)?;
            self.t(r.ty).base & !3
        } else {
            declared & !3
        };
        if !self.is_int(ty) || !self.is_int(a.ty) || !self.is_int(b.ty) {
            return self.err("integer required");
        } else if self.is_wide(ty) || a.k == E_PAIR || b.k == E_PAIR {
            let to = match store {
                true => self.stash(r.n),
                false => self.address_of_temp(ty),
            };
            let name: &[u8] = match k {
                PLUS => b"__bun_cc_add_overflow",
                MINUS => b"__bun_cc_sub_overflow",
                _ => b"__bun_cc_mul_overflow",
            };
            let args = vec![a, b, rvx(to, self.ptr_to(ty))];
            let mut e = self.apply_generic(name, None, args)?;
            if width != 0 {
                e = self.kept_value(e)?;
                let whole = self.rv(memx(to, ty))?;
                let (whole, long) = (self.kept_value(whole)?, self.long_like(ty));
                let (part, whole) = (self.lowest_bits(whole, width)?, self.cast(whole, long)?);
                let differs = self.binop(NE, part, whole)?;
                e = self.binop(BAR, e, differs)?;
            }
            return self.cast(e, T_BOOL);
        }
        let narrow = |s: &Self, t: Ty| s.t(t).mt <= I32;
        let (val, flag);
        if narrow(self, a.ty)
            && narrow(self, b.ty)
            && narrow(self, ty)
            && width == 0
            && !(k == STAR && self.is_unsigned(a.ty) && self.is_unsigned(b.ty))
        {
            let (x, y) = (self.cast(a, T_LLONG)?, self.cast(b, T_LLONG)?);
            let w = self.binop(k, x, y)?;
            let w = rvx(self.stash(w.n), T_LLONG);
            val = self.cast(w, ty)?;
            let back = self.conv(val, T_LLONG)?;
            flag = self.cmp(C_NE, back, w.n);
        } else {
            let (x, y) = (self.to_wide(a, T_I128)?, self.to_wide(b, T_I128)?);
            let w = self.wide_binop(k, x, y, T_I128)?;
            val = self.cast(w, ty)?;
            let mut kept = val;
            if width != 0 {
                kept = self.lowest_bits(val, width)?;
            }
            let back = self.to_wide(kept, T_I128)?;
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
        let ty = self.without_atomic(self.t(p.ty).base);
        let mt = self.t(ty).mt;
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
    fn bit_cast(&mut self, e: Ex, ty: Ty) -> Res<Ex> {
        let e = self.rounded(e)?;
        let (from, to) = (*self.t(e.ty), *self.t(ty));
        if from.size != to.size || from.kind == KVOID || to.kind == KARRAY {
            return self.err("the types differ in size");
        } else if from.mt.max(to.mt) < AGG && from.mt != F80 && to.mt != F80 {
            let n = self.same_bits(e.n, to.mt);
            return Ok(rvx(if to.mt < I32 { self.ext(to.mt, n) } else { n }, ty));
        }
        let room = self.address_of_temp(ty);
        let s = match from.kind {
            KARRAY => rvx(self.copy(room, e.n, from.size), T_VOID),
            _ => self.assign(memx(room, self.without_atomic(e.ty)), e)?,
        };
        self.discard(s)?;
        self.rv(Ex {
            fl: X_TEMP,
            ..memx(room, ty)
        })
    }
    fn not_a_number(&mut self, ty: Ty, is_quiet: bool) -> Res<Ex> {
        if self.tok.k() != STR {
            let (text, mt) = (self.pointer_arg()?, self.t(ty).mt);
            let name = ["nanf", "nan", "nanl"][(mt - F32) as usize];
            return Ok(rvx(self.call_runtime(name, mt, &[text.n]), ty));
        }
        let mut text = Vec::new();
        self.string_bytes(&mut text)?;
        let (digits, radix) = match &text[..text.len().saturating_sub(1)] {
            [b'0', b'x' | b'X', digits @ ..] => (digits, 16),
            [b'0', digits @ ..] => (digits, 8),
            digits => (digits, 10),
        };
        let payload = u128::from_str_radix(&lossy(digits), radix).unwrap_or(0);
        let mt = self.t(ty).mt;
        let (quiet, infinity): (u128, u128) = match (mt, self.g.options.target.arch) {
            (F32, _) => (1 << 22, 0xff << 23),
            (F64, _) => (1 << 51, 0x7ff << 52),
            (_, Arch::X64) => (1 << 62, 0xffff << 63),
            (_, Arch::Arm64) => (1 << 111, 0x7fff << 112),
        };
        let bits = match payload & (quiet - 1) {
            0 if is_quiet => return Ok(rvx(self.fconst(mt, f64::from_bits(0x7ff8 << 48)), ty)),
            payload if is_quiet => infinity | quiet | payload,
            0 => infinity | quiet >> 1,
            payload => infinity | payload,
        };
        if mt == F80 {
            let at = self.literal(&bits.to_le_bytes(), 16);
            let at = self.gaddr(0, at as i64);
            return Ok(rvx(self.load(F80, at, false), ty));
        }
        let bits = self.iconst(mt - 2, bits as i64);
        Ok(rvx(self.from_bits(bits, mt), ty))
    }
    #[inline(never)]
    pub(crate) extern "C" fn builtin(&mut self, id: u32, b: u32) -> Res<Ex> {
        self.expect(LP)?;
        let e = if (A_LOAD_N..=S_RELEASE).contains(&b) {
            let p = self.kept_pointer_arg()?;
            self.atomic_builtin(id, b, p)?
        } else {
            self.builtin_value(b)?
        };
        self.expect(RP)?;
        Ok(e)
    }
    extern "C" fn builtin_value(&mut self, b: u32) -> Res<Ex> {
        let int = |s: &mut Self, v: i64| rvx(s.iconst(I32, v), T_INT);
        let void = |n| rvx(n, T_VOID);
        match b {
            EXPECT | EXPECT_WITH => {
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
                self.drop_args()?;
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
            ADDRESS_OF => {
                let e = self.assignment()?;
                self.address_of(e)
            }
            BIT_CAST => {
                let ty = self.type_name()?;
                self.expect(lex::COMMA)?;
                let e = match self.assignment()? {
                    e if self.kind(e.ty) == KARRAY && e.k == E_MEM => e,
                    e => self.rv(e)?,
                };
                self.bit_cast(e, ty & !3)
            }
            COMPLEX => {
                let (real, imaginary) = (self.kept_arg()?, self.arg()?);
                let ty = self.complex_of(real.ty)?;
                self.complex_from(real, imaginary, ty)
            }
            UNWIND_INIT => {
                self.f.flags |= FN_SAVE_ALL | FN_NO_TIER;
                Ok(void(0))
            }
            CONSTANT_P => {
                let (mark, folds) = (self.mark(), self.f.folds);
                let mut e = self.assignment()?;
                if e.k != E_MEM || !self.is_record(e.ty) {
                    e = self.rv(e)?;
                }
                let has_to_run = folds != self.f.folds || self.has_effects_since(mark);
                self.rewind(mark);
                let d = *self.nd(e.n);
                let yes = match e.k {
                    _ if has_to_run => false,
                    E_PAIR => self.is_known(e.n) && self.is_known(e.aux),
                    k => k == E_RV && (self.is_known(e.n) || (d.op == GADDR && d.a == 0)),
                };
                Ok(int(self, yes as i64))
            }
            CPU_INIT => Ok(int(self, 0)),
            CPU_SUPPORTS => self.cpu_supports(),
            NONTEMPORAL_LOAD => {
                let p = self.pointer_arg()?;
                let e = self.deref(p)?;
                self.rv(e)
            }
            NONTEMPORAL_STORE => {
                let (value, p) = (self.kept_arg()?, self.pointer_arg()?);
                let to = self.deref(p)?;
                let e = self.assign(to, value)?;
                self.cast(e, T_VOID)
            }
            SHUFFLEVECTOR => self.shufflevector(),
            SHUFFLE => self.shuffle_by_vector(),
            CONVERTVECTOR => {
                let e = self.arg()?;
                let ty = self.type_name()?;
                self.convert_vector(e, ty)
            }
            OFFSETOF => {
                let ty = self.type_name()?;
                let z = self.iconst(I64, 0);
                self.tok = self.tok.with_k(DOT);
                let e = self.postfix(memx(z, ty))?;
                if e.k != E_MEM || e.fl & X_BITFIELD != 0 {
                    return self.err("this has no offset");
                }
                Ok(rvx(e.n, self.t_size))
            }
            VA_START | C23_VA_START => {
                if self.f.flags & FN_VARARG == 0 {
                    return self.err("va_start in a function without variable arguments");
                }
                let (ap, convention) = self.list_arg()?;
                if convention != self.convention_of_function() {
                    return self.err("the list is for another calling convention");
                }
                let ap = self.stash(ap);
                let mark = self.mark();
                self.drop_args()?;
                self.rewind(mark);
                self.following(convention, |it| it.va_start(ap));
                Ok(void(0))
            }
            VA_ARG => {
                let (ap, convention) = self.list_arg()?;
                let ap = if self.is_simple(ap) {
                    ap
                } else {
                    self.stash(ap)
                };
                let ty = self.type_name()?;
                self.following(convention, |it| it.va_arg(ap, ty))
            }
            VA_COPY => {
                let ((d, convention), (s, _)) = (self.list_arg()?, self.list_arg()?);
                let size = match convention {
                    Convention::WindowsX64 => 8,
                    _ => self.t(self.t_valist).size,
                };
                Ok(void(self.copy(d, s, size)))
            }
            CLEAR_CACHE if self.g.options.target.arch == Arch::Arm64 => {
                let range = [self.kept_pointer_arg()?.n, self.kept_pointer_arg()?.n];
                Ok(void(self.call_runtime(
                    "__bun_cc_clear_cache",
                    VOID,
                    &range,
                )))
            }
            VA_END | A_SIGNAL_FENCE | CLEAR_CACHE => {
                self.drop_args()?;
                Ok(void(self.mk(FENCE, VOID, F_SIDE, 0, 0, 0, 0)))
            }
            COMPATIBLE => {
                let a = self.type_name()?;
                self.expect(lex::COMMA)?;
                let c = self.type_name()?;
                let [a, c] = [a, c].map(|it| self.without_atomic(it) | 3);
                let yes = self.compatible(a, c);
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
            ALLOCA_ | ALLOCA_UNINITIALIZED => {
                let e = self.arg()?;
                let n = self.conv(e, T_ULLONG)?;
                Ok(rvx(self.alloca_until_return(n), self.t_voidp))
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
                let p = self.conv(p, T_ULLONG)?;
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
            ASSUME_ALIGNED | EXTRACT_RETURN | FROB_RETURN => {
                let p = self.arg()?;
                let p = self.conv(p, T_ULLONG)?;
                self.drop_args()?;
                Ok(rvx(p, self.t_voidp))
            }
            OBJECT_SIZE | DYNAMIC_OBJECT_SIZE => {
                let mark = self.mark();
                self.arg()?;
                self.rewind(mark);
                let kind = self.const_int()?;
                Ok(rvx(
                    self.iconst(I64, if kind & 2 != 0 { 0 } else { -1 }),
                    self.t_size,
                ))
            }
            CLZ_..=CLRSBLL => {
                let ty = [T_UINT, T_ULONG, T_ULLONG][((b - CLZ_) % 3) as usize];
                let (which, long) = ((b - CLZ_) / 3, self.t(ty).mt == I64);
                let (vt, bits) = if long { (I64, 64) } else { (I32, 32) };
                let e = self.arg()?;
                let mut n = self.conv(e, ty)?;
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
                let long = match self.g.options.target.system {
                    System::MacOs => T_ULLONG,
                    _ => self.t_size,
                };
                let ty = [T_USHORT, T_UINT, long][(b - BSWAP16) as usize];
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
            INF..=NANSL => {
                let ty = [T_DOUBLE, T_FLOAT, T_LDOUBLE][((b - INF) % 3) as usize];
                if b >= NAN {
                    return self.not_a_number(ty, b < NANS);
                }
                Ok(rvx(self.fconst(self.t(ty).mt, f64::INFINITY), ty))
            }
            ISNAN..=ISINF_SIGN => {
                let (mut e, mut smallest) = (self.kept_arg()?, f32::MIN_POSITIVE as f64);
                if self.is_half(e.ty) {
                    if self.t(e.ty).base != T_BRAIN {
                        smallest = 1.0 / 16384.0;
                    }
                    e = self.rounded(e)?;
                    e = self.half_as_float(e);
                    e.n = self.stash(e.n);
                }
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
                        let format = self.g.options.target.long_double();
                        let min = if let (F80, Some(format)) = (vt, format) {
                            self.long_double(LongDouble::smallest_normal(format))
                        } else {
                            self.fconst(
                                vt,
                                if vt == F32 {
                                    smallest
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
                let n = match self.is_float(e.ty) {
                    true => e.n,
                    false => self.conv(e, T_DOUBLE)?,
                };
                let bits = if let Some(known) = self.known_long_double(n) {
                    self.iconst(I64, known.to_f64().to_bits() as i64)
                } else if self.nd(n).ty == F80 {
                    let room = self.address_of_temp(T_LDOUBLE);
                    let (s, top) = (self.store(F80, room, n, false), self.add_off(room, 8));
                    let is_x87 = self.g.options.target.arch == Arch::X64;
                    let top = self.load(if is_x87 { I16 } else { I64 }, top, false);
                    self.comma(s, top)
                } else {
                    self.raw_bits(n)
                };
                let z = self.iconst(self.nd(bits).ty, 0);
                Ok(rvx(self.cmp(C_LT, bits, z), T_INT))
            }
            ISGREATER..=ISUNORDERED => {
                let (x, y) = (self.kept_arg()?, self.kept_arg()?);
                let ty = self.common_type(x.ty, y.ty)?;
                let ty = if self.is_half(ty) { T_FLOAT } else { ty };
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
                let is_type = self.starts_type(self.tok);
                let ty = match is_type {
                    true => self.type_name()?,
                    false => self.arg()?.ty,
                };
                self.rewind(mark);
                let c = match self.kind(ty) {
                    _ if is_type && self.t(ty).fl & TF_ENUM != 0 => 3,
                    KBOOL if is_type => 4,
                    KFUNC => 10,
                    KARRAY | KVLA => 14,
                    KPTR => 5,
                    KFLOAT..=KLDOUBLE | KHALF => 8,
                    KSTRUCT => 12,
                    KUNION => 13,
                    KCOMPLEX => 9,
                    KVECTOR => 19,
                    KVOID => 0,
                    _ => 1,
                };
                Ok(int(self, c))
            }
            CF_STRING => self.string_of_core_foundation(),
            A_THREAD_FENCE | S_SYNC => {
                self.drop_args()?;
                Ok(void(self.mk(FENCE, VOID, F_SIDE, 1, 0, 0, 0)))
            }
            A_CLEAR | A_TAS => {
                let p = rvx(self.pointer_arg()?.n, self.ptr_to(T_UCHAR));
                self.drop_args()?;
                let v = int(self, (b == A_TAS) as i64);
                let old = self.atomic(p, v, NOP)?;
                self.cast(old, if b == A_TAS { T_BOOL } else { T_VOID })
            }
            _ => {
                let size = self.const_int()?;
                self.expect(lex::COMMA)?;
                let mark = self.mark();
                let p = self.arg()?;
                self.rewind(mark);
                let object = self.t(self.t(p.ty).base);
                let is_aligned =
                    self.kind(p.ty) != KPTR || object.kind == KVOID || object.align as i64 >= size;
                let yes = is_aligned && matches!(size, 1 | 2 | 4 | 8 | 16);
                Ok(rvx(self.iconst(I32, yes as i64), T_BOOL))
            }
        }
    }
    /// The first argument has been read.
    extern "C" fn atomic_builtin(&mut self, id: u32, b: u32, p: Ex) -> Res<Ex> {
        let ty = self.without_atomic(self.t(p.ty).base);
        let mt = self.t(ty).mt;
        if mt > I64 || self.kind(ty) > KPTR {
            return self.call_of_generic(id, vec![p]);
        }
        match b {
            A_LOAD_N => {
                let n = if self.order_arg()? == RELAXED {
                    self.load(mt, p.n, true)
                } else {
                    self.load_atomic(mt, p.n)
                };
                Ok(rvx(n, ty))
            }
            A_STORE_N => {
                let (v, order) = (self.arg()?, self.order_arg()?);
                let v = self.conv(v, ty)?;
                let n = if order == RELAXED {
                    self.store(mt, p.n, v, true)
                } else {
                    self.store_atomic(mt, p.n, v, order == RELEASE)
                };
                Ok(rvx(n, T_VOID))
            }
            A_XCHG_N | S_TAS => {
                let v = self.arg()?;
                self.drop_args()?;
                self.atomic(p, v, NOP)
            }
            A_CAS_N => {
                let (e, d) = (self.kept_pointer_arg()?, self.kept_arg()?);
                self.drop_args()?;
                let want = self.rv(memx(e.n, ty))?.n;
                let want = self.stash(want);
                let d = self.conv(d, ty)?;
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
                let (e, d) = (self.kept_arg()?, self.kept_arg()?);
                self.drop_args()?;
                let (e, d) = (self.conv(e, ty)?, self.conv(d, ty)?);
                let (e, d) = (self.stash(e), self.stash(d));
                let old = self.cas(p, e, d);
                Ok(if b == S_VAL_CAS {
                    rvx(old, ty)
                } else {
                    rvx(self.cmp(C_EQ, old, e), T_BOOL)
                })
            }
            S_RELEASE => {
                self.drop_args()?;
                let zero = self.iconst(vt_of(mt), 0);
                Ok(rvx(self.store_atomic(mt, p.n, zero, true), T_VOID))
            }
            _ => {
                let i = b - A_FETCH_ADD;
                let op = [ADD, SUB, AND, OR, XOR][(i % 5) as usize];
                let v = self.kept_arg()?;
                self.drop_args()?;
                let old = self.atomic(p, v, op)?;
                if i / 5 % 2 == 0 {
                    return Ok(old);
                }
                let (v, vt) = (self.conv(v, ty)?, vt_of(mt));
                let n = self.bin(op, vt, old.n, v);
                Ok(rvx(if mt < I32 { self.ext(mt, n) } else { n }, ty))
            }
        }
    }
    #[cold]
    extern "C" fn string_of_core_foundation(&mut self) -> Res<Ex> {
        let mut bytes = Vec::new();
        if self.tok.k() != STR || self.string_bytes(&mut bytes)? != T_CHAR {
            return self.err("string required");
        }
        let mut len = bytes.len() - 1;
        let is_ascii = bytes[..len].iter().all(|it| matches!(it, 1..=127));
        if !is_ascii {
            let text = lossy(&bytes);
            bytes = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
            len = bytes.len() / 2 - 1;
        }
        let l = &mut self.g.link;
        let text = l.string(&bytes, 2 - is_ascii as u64);
        let g = l.global(format!("CFSTR {text} {is_ascii}").as_bytes(), false);
        if !l.defines(g) {
            l.place(g, 32, 8, self.init_depth, crate::link::Holds::Variables);
            let at = (l.address(g) - l.base) as u32;
            let class = l.global(b"__CFConstantStringClassReference", false);
            l.pointer(at, class, 0);
            l.write(at + 8, &[if is_ascii { 0xc8 } else { 0xd0 }, 7]);
            l.pointer(at + 16, 0, text as i64);
            l.write(at + 24, &(len as u64).to_le_bytes());
        }
        let ty = self.ptr_to(T_VOID | Q_CONST);
        Ok(rvx(self.gaddr(g, 0), ty))
    }
}
