use crate::expr::*;
use crate::features::{FMA, SSE4_1};
use crate::float::{Format, LongDouble};
use crate::inline::each_child;
use crate::ir::{self, *};
use crate::lex::{self, *};
use crate::pack::Pack;
use crate::target::{Arch, Convention, System};
use crate::types::*;
use crate::util::*;
use crate::*;
use core::cmp::Ordering;

macro_rules! builtins { ($($($n:ident)? $s:literal),* $(,)?) => {
    $($(const $n: u32 = index_of(BUILTINS, $s) as u32;)?)*
    pub(crate) const BUILTINS: &[&str] = &[$($s),*];
} }
builtins! {
    EXPECT "__builtin_expect", EXPECT_WITH "__builtin_expect_with_probability", ADDRESS_OF "__builtin_addressof", BIT_CAST "__builtin_bit_cast", COMPLEX "__builtin_complex", TGMATH "__builtin_tgmath", CLEAR_PADDING "__builtin_clear_padding", UNWIND_INIT "__builtin_unwind_init",
    CONSTANT_P "__builtin_constant_p", OFFSETOF "__builtin_offsetof", VA_START "__builtin_va_start", C23_VA_START "__builtin_c23_va_start", VA_ARG "__builtin_va_arg", VA_END "__builtin_va_end", VA_COPY "__builtin_va_copy", VA_ARG_PACK "__builtin_va_arg_pack", VA_ARG_PACK_LEN "__builtin_va_arg_pack_len",
    COMPATIBLE "__builtin_types_compatible_p", LANES "__builtin_vectorelements", CHOOSE "__builtin_choose_expr", UNREACHABLE "__builtin_unreachable", TRAP_ "__builtin_trap", ALLOCA_ "__builtin_alloca", ALLOCA_UNINITIALIZED "__builtin_alloca_uninitialized",
    STACK_SAVE "__builtin_stack_save", STACK_RESTORE "__builtin_stack_restore",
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
    A_THREAD_FENCE "__atomic_thread_fence", A_SIGNAL_FENCE "__atomic_signal_fence", S_SYNC "__sync_synchronize", A_TAS "__atomic_test_and_set", A_CLEAR "__atomic_clear", A_ALWAYS_LOCK_FREE "__atomic_always_lock_free",
}
const RELAXED: i64 = 0;
const RELEASE: i64 = 3;
const SEQUENTIALLY_CONSISTENT: i64 = 5;
pub(crate) const LIBC0: u8 = 130;
const L_MEMCPY: u8 = 130;
const L_MEMMOVE: u8 = 131;
const L_MEMSET: u8 = 132;
const L_STRLEN: u8 = 133;
const L_ABS: u8 = 134;
const L_FABS: u8 = 135;
const L_SQRT: u8 = 136;
const L_ALLOCA: u8 = 137;
const L_LOOKS_AT_EXCEPTIONS: u8 = 138;
const L_FLOOR: u8 = 139;
const L_CEIL: u8 = 140;
const L_TRUNC: u8 = 141;
const L_RINT: u8 = 142;
const L_NEARBYINT: u8 = 143;
const L_ROUNDEVEN: u8 = 144;
const L_ROUND: u8 = 145;
const L_FMAX: u8 = 146;
const L_FMIN: u8 = 147;
const L_FMA: u8 = 148;
const L_COPYSIGN: u8 = 149;
const L_CREAL: u8 = 150;
const L_CIMAG: u8 = 151;
const L_CONJ: u8 = 152;
const L_MEMPCPY: u8 = 153;
const L_LRINT: u8 = 154;
const L_LROUND: u8 = 155;
// Microsoft's, which no library has.
const L_RETURN_ADDRESS: u8 = 156;
const L_PLACE_OF_RETURN_ADDRESS: u8 = 157;
const L_ALLOCA_OF_MICROSOFT: u8 = 158;
const L_EXCEPTION_INFO: u8 = 159;
const L_EXCEPTION_CODE: u8 = 160;
const L_ABNORMAL_TERMINATION: u8 = 161;
// Whoever defines them.
const L_ENABLES_TRAPS: u8 = 162;
const L_SETS_ENVIRONMENT: u8 = 163;
const L_SETS_CONTROL_WORD: u8 = 164;
pub(crate) static LIBC: &[(&str, u8)] = &[
    ("memcpy", L_MEMCPY),
    ("mempcpy", L_MEMPCPY),
    ("memmove", L_MEMMOVE),
    ("memset", L_MEMSET),
    ("strlen", L_STRLEN),
    ("abs", L_ABS),
    ("labs", L_ABS),
    ("llabs", L_ABS),
    ("imaxabs", L_ABS),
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
    ("feclearexcept", L_LOOKS_AT_EXCEPTIONS),
    ("feenableexcept", L_ENABLES_TRAPS),
    ("fesetenv", L_SETS_ENVIRONMENT),
    ("feupdateenv", L_SETS_ENVIRONMENT),
    ("fesetmode", L_SETS_ENVIRONMENT),
    ("_controlfp", L_SETS_CONTROL_WORD),
    ("_controlfp_s", L_SETS_CONTROL_WORD),
    ("_control87", L_SETS_CONTROL_WORD),
    ("__control87_2", L_SETS_CONTROL_WORD),
    ("_set_controlfp", L_SETS_CONTROL_WORD),
    ("feholdexcept", L_LOOKS_AT_EXCEPTIONS),
    ("_clearfp", L_LOOKS_AT_EXCEPTIONS),
];
fn exponent_of(x: f64) -> Option<f64> {
    match x.abs().to_bits() {
        bits if x.is_subnormal() => Some(bits.ilog2() as f64 - 1074.0),
        bits => x.is_normal().then_some((bits >> 52) as f64 - 1023.0),
    }
}
pub(crate) fn returns_twice(name: &[u8]) -> bool {
    let bare = name.strip_prefix(b"_").unwrap_or(name);
    matches!(
        bare.strip_prefix(b"_").unwrap_or(bare),
        b"setjmp" | b"setjmpex" | b"sigsetjmp" | b"savectx" | b"vfork" | b"getcontext"
    )
}
/// What is known of functions that have not been declared: the result, then the parameters.
static SIGNATURES: &str = " abort:v exit:vi _exit:vi _Exit:vi malloc:pz calloc:pzz realloc:ppz free:vp alloca:pz memcpy:pppz memccpy:pppiz mempcpy:pppz memmove:pppz memset:ppiz memcmp:ippz memchr:ppiz bcmp:ippz bcopy:vppz bzero:vpz \
    strlen:zc strnlen:zcz strcpy:ccc stpcpy:ccc strncpy:cccz stpncpy:cccz strlcpy:zccz strlcat:zccz strcat:ccc strncat:cccz strcmp:icc strncmp:iccz strcasecmp:icc strncasecmp:iccz strchr:cci strrchr:cci index:cci rindex:cci strstr:ccc strpbrk:ccc strspn:zcc strcspn:zcc strdup:cc strndup:ccz \
    printf:ic. sprintf:icc. snprintf:iczc. fprintf:ipc. vprintf:icV vsprintf:iccV vsnprintf:iczcV vfprintf:ipcV sscanf:icc. puts:ic putchar:ii fputs:icp fputc:iip fwrite:zpzzp \
    scanf:ic. fscanf:ipc. vscanf:icV vsscanf:iccV vfscanf:ipcV putc:iip putc_unlocked:iip putchar_unlocked:ii fputc_unlocked:iip fputs_unlocked:icp fwrite_unlocked:zpzzp strftime:zczcp \
    aligned_alloc:pzz posix_memalign:ipzz wcslen:zp wcscmp:ipp wcsncmp:ippz wcschr:wpi wmemchr:wpiz wmemcmp:ippz wmemcpy:wppz wmemmove:wppz fork:i execv:icp execvp:icp execve:icpp execl:icc. execlp:icc. execle:icc. \
    abs:ii labs:ll llabs:LL imaxabs:jj ffs:ii isalnum:ii isalpha:ii isascii:ii isblank:ii iscntrl:ii isdigit:ii isgraph:ii islower:ii isprint:ii ispunct:ii isspace:ii isupper:ii isxdigit:ii \
    toascii:ii toupper:ii tolower:ii setjmp:ip longjmp:vpi fegetround:i fesetround:ii feclearexcept:ii feraiseexcept:ii fetestexcept:ii fegetenv:ip fesetenv:ip feholdexcept:ip feupdateenv:ip fegetexceptflag:ipi fesetexceptflag:ipi \
    iswalnum:iu iswalpha:iu iswblank:iu iswcntrl:iu iswdigit:iu iswgraph:iu iswlower:iu iswprint:iu iswpunct:iu iswspace:iu iswupper:iu iswxdigit:iu towlower:WW towupper:WW \
    gettext:cc dgettext:ccc dcgettext:ccci strfmon:lczc. lgamma_r:ddp lgammaf_r:ffp lgammal_r:DDp \
    __bun_cc_load:vzppi __bun_cc_store:vzppi __bun_cc_exchange:vzpppi __bun_cc_compare_exchange:bzpppii ";
/// With `f` or `l` behind the name, `d` stands for `float` or `long double`. `x` has two of them.
static FAMILIES: &str = " acos:dd acosh:dd asin:dd asinh:dd atan:dd atanh:dd cbrt:dd ceil:dd cos:dd cosh:dd erf:dd erfc:dd exp:dd exp10:dd exp2:dd expm1:dd fabs:dd floor:dd gamma:dd j0:dd j1:dd lgamma:dd \
    log:dd log10:dd log1p:dd log2:dd logb:dd nearbyint:dd pow10:dd rint:dd round:dd roundeven:dd significand:dd sin:dd sinh:dd sqrt:dd tan:dd tanh:dd tgamma:dd trunc:dd y0:dd y1:dd \
    atan2:ddd copysign:ddd drem:ddd fdim:ddd fmax:ddd fmaximum:ddd fmaximum_num:ddd fmin:ddd fminimum:ddd fminimum_num:ddd fmod:ddd hypot:ddd nextafter:ddd pow:ddd remainder:ddd scalb:ddd \
    fma:dddd frexp:ddp modf:ddp remquo:dddp ldexp:ddi scalbn:ddi scalbln:ddl nexttoward:ddD jn:did yn:did sincos:vdpp ilogb:id finite:id isinf:id isnan:id lrint:ld lround:ld llrint:Ld llround:Ld \
    cabs:dx carg:dx cimag:dx creal:dx cacos:xx cacosh:xx casin:xx casinh:xx catan:xx catanh:xx ccos:xx ccosh:xx cexp:xx clog:xx clog10:xx conj:xx cproj:xx csin:xx csinh:xx csqrt:xx ctan:xx ctanh:xx cpow:xxx ";

/// `f32::mul_add` would bring along instructions that not every processor has.
fn product_plus(x: f32, y: f32, z: f32) -> f32 {
    let (x, y) = (x as f64 * y as f64, z as f64);
    let sum = x + y;
    let lost = (x - (sum - (sum - x))) + (y - (sum - x));
    // What is odd can be rounded once more.
    let sum = match sum.to_bits() & 1 {
        0 if lost > 0.0 => sum.next_up(),
        0 if lost < 0.0 => sum.next_down(),
        _ => sum,
    };
    sum as f32
}

impl Tu {
    pub(crate) fn is_builtin(&mut self, id: u32) -> bool {
        if let Some((other, _)) = self.for_other_type(id) {
            return self.is_builtin(other);
        }
        let name = self.name(id).strip_prefix(b"__builtin_");
        let lacks_type = match self.name(id) {
            [.., b'f', b'1', b'2', b'8'] => !self.g.options.target.is_linux(),
            [.., b'f' | b'l' | b's' | b'n', b'q'] => !self.is_quad(T_FLOAT128),
            _ => false,
        };
        self.syms[self.idents[id].sym].kind == SY_BUILTIN
            || (name.and_then(|it| self.signature(Self::without_checks(it).0)))
                .is_some_and(|it| self.library_computes_with(it.1))
            || (name.is_some() && self.is_defined(id))
            || (self.is_generic(id) && !lacks_type)
            || self.is_intrinsic(id)
            || self.asks_for_no_number(id).is_some()
    }
    #[cold]
    pub(crate) fn note_declaration_of_builtin(&mut self, id: u32) {
        const EVERYWHERE: [&str; 4] = ["__builtin_", "__sync_", "__atomic_", "__c11_"];
        // GCC has these in its headers.
        const OF_CLANG: &str = " __rdtsc _m_prefetch _m_prefetchw _mm_clflush _mm_getcsr _mm_lfence _mm_mfence \
            _mm_pause _mm_prefetch _mm_setcsr _mm_sfence __dmb __dsb __isb __sev __sevl __wfe __wfi __yield ";
        const OF_MICROSOFT: [&str; 15] = [
            "__crc32",
            "__rbit",
            "__nop",
            "__yield",
            "__wf",
            "__sev",
            "__clrex",
            "__dmb",
            "__dsb",
            "__isb",
            "__prefetch",
            "__lzcnt",
            "__rdtsc",
            "__read",
            "__write",
        ];
        let (before, name) = (self.idents[id].sym, self.name(id));
        let begins_with = |all: &[&str]| all.iter().any(|it| name.starts_with(it.as_bytes()));
        let needs_no_header = match self.g.options.target.system {
            System::MacOs => {
                let word = [b" ", name, b" "].concat();
                bun_highway::narrow::memmem(OF_CLANG.as_bytes(), &word).is_some()
            }
            System::Windows => begins_with(&OF_MICROSOFT),
            _ => false,
        };
        let is_one = match self.syms[before].kind == SY_BUILTIN || begins_with(&EVERYWHERE) {
            true => self.is_builtin(id),
            false => {
                (needs_no_header || (self.declares_intrinsics && name.starts_with(b"__")))
                    && self.is_intrinsic(id)
            }
        };
        if is_one {
            self.declared_builtins.entry(id).or_insert(before);
        }
    }
    /// If not, it is a function of the program.
    #[cold]
    pub(crate) fn is_declared_like_builtin(&mut self, id: u32, ty: Ty) -> Res<bool> {
        let (declared, name) = (*self.t(ty), self.name(id));
        let of_objects: [&[u8]; 3] = [b"__sync_", b"__atomic_", b"__c11_"];
        let of_no_object: [&[u8]; 3] = [b"_fence", b"_lock_free", b"_synchronize"];
        if name.starts_with(b"__builtin_") {
            Ok(true)
        } else if of_objects.iter().any(|it| name.starts_with(it)) {
            Ok(of_no_object.iter().any(|it| name.ends_with(it))
                || declared.fl & TF_OLD != 0
                || (declared.n != 0 && self.kind(self.params[declared.first].ty) == KPTR))
        } else {
            let own = self.type_of_intrinsic(id)?;
            let kinds = |function| {
                let shape = self.types_in_function(function);
                shape.map(|it| (self.t(it).mt, self.t(it).size, self.kind(it) == KPTR))
            };
            Ok(own.is_none_or(|it| declared.fl & TF_OLD == 0 && kinds(it).eq(kinds(ty))))
        }
    }
    /// And whether it is to be quiet.
    fn asks_for_no_number(&self, id: u32) -> Option<(Ty, bool)> {
        let rest = self.name(id).strip_prefix(b"__builtin_nan")?;
        let suffix = rest.strip_prefix(b"s");
        let ty = match suffix.unwrap_or(rest) {
            b"q" | b"f128" if self.is_quad(T_FLOAT128) => T_FLOAT128,
            b"f16" => T_HALF,
            b"f16b" => T_BRAIN,
            _ => return None,
        };
        Some((ty, suffix.is_none()))
    }
    /// What `__builtin_sqrtf32` and `__atomic_load_4` come to, and the type that the name has told.
    fn for_other_type(&mut self, id: u32) -> Option<(u32, Ty)> {
        const LONGEST_NAME: usize = 64;
        let (name, target) = (self.name(id), self.g.options.target);
        let (stem, suffix, ty): (_, &[u8], _) = if name.len() > LONGEST_NAME {
            return None;
        } else if name.starts_with(b"__builtin_") {
            let (stem, suffix) =
                name.split_at(bun_highway::narrow::last_index_of_char(name, b'f')?);
            match suffix {
                b"f16"
                    if matches!(
                        &stem[b"__builtin_".len() - 1..],
                        b"_modf" | b"_sincos" | b"_nextafter" | b"_nexttoward"
                    ) =>
                {
                    return None;
                }
                b"f16" => (stem, b"f", T_HALF),
                b"f32" => (stem, b"f", T_FLOAT32),
                b"f64" => (stem, b"", T_FLOAT64),
                b"f32x" => (stem, b"", T_FLOAT32X),
                b"f64x" => (stem, b"l", T_FLOAT64X),
                b"f128" if target.arch == Arch::Arm64 && target.is_linux() => {
                    (stem, b"l", T_FLOAT128)
                }
                _ => return None,
            }
        } else if name.starts_with(b"__atomic_") || name.starts_with(b"__sync_") {
            let (stem, suffix) =
                name.split_at(bun_highway::narrow::last_index_of_char(name, b'_')?);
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
        if let Some((ty, is_quiet)) = self.asks_for_no_number(id) {
            self.next()?;
            let e = self.not_a_number(ty, is_quiet)?;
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
        if self.is_complex(e.ty) {
            let ty = self.complex_of(ty)?;
            return self.cast(e, ty).map(Some);
        }
        match e.k == E_RV && self.is_float(e.ty) {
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
    fn signature(&self, name: &[u8]) -> Option<(&'static [u8], Ty)> {
        let find = |table: &'static str, name: &[u8]| {
            let key = [b" ", name, b":"].concat();
            let rest = &table.as_bytes()
                [bun_highway::narrow::memmem(table.as_bytes(), &key)? + key.len()..];
            Some(&rest[..bun_highway::narrow::index_of_char(rest, b' ').unwrap_or(rest.len())])
        };
        if let Some(it) = find(SIGNATURES, name).or_else(|| find(FAMILIES, name)) {
            return Some((it, T_DOUBLE));
        }
        match name {
            [stem @ .., b'f'] => Some((find(FAMILIES, stem)?, T_FLOAT)),
            [stem @ .., b'l'] => Some((find(FAMILIES, stem)?, T_LDOUBLE)),
            [stem @ .., b'f', b'1', b'2', b'8'] if self.is_quad(T_FLOAT128) => match stem {
                b"drem" | b"finite" | b"gamma" | b"isinf" | b"isnan" | b"nexttoward" | b"pow10"
                | b"scalb" | b"significand" => None,
                _ => Some((find(FAMILIES, stem)?, T_FLOAT128)),
            },
            _ => None,
        }
    }
    fn library_computes_with(&self, real: Ty) -> bool {
        real != T_FLOAT128 || self.g.options.target.system == System::LinuxGnu
    }
    #[cold]
    pub(crate) extern "C" fn library_function(&mut self, id: u32) -> Option<Ex> {
        let full = self.name(id).to_vec();
        let name = full.strip_prefix(b"__builtin_").unwrap_or(&full);
        let (mut name, dropped) = Self::without_checks(name);
        let classifies = matches!(name, b"isinff" | b"isinfl" | b"isnanf" | b"isnanl")
            || name.starts_with(b"finite");
        if classifies && name.len() != full.len() {
            return None;
        }
        let Some((sig, real)) = self.signature(name) else {
            let (other, ty) = self.for_other_type(id)?;
            let is_only_named = self.tok.k() != LP && self.is_float(ty);
            return is_only_named.then(|| self.library_function(other))?;
        };
        let is_at_hand = self.library_computes_with(real);
        if match name.len() == full.len() {
            true => !is_at_hand,
            false => {
                self.is_generic(id) && (self.tok.k() == LP || !is_at_hand) && real == T_FLOAT128
            }
        } {
            return None;
        }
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
        // A label has given it another name.
        let declared = self.lookup(plain);
        let labelled = (self.syms[declared].kind == SY_GLOBAL
            && self.syms[declared].val != 0
            && self.kind(self.syms[declared].ty) == KFUNC)
            .then(|| self.gsym_of(declared));
        let (charp, list) = (
            self.ptr_to(T_CHAR),
            self.adjust_parameter(self.t_valist).ok()?,
        );
        let (wide, complex) = (self.ptr_to(self.t_wchar), self.complex_of(real).ok()?);
        let of = |s: &Self, c: u8| match c {
            b'v' => T_VOID,
            b'b' => T_BOOL,
            b'i' => T_INT,
            b'u' => T_UINT,
            b'f' => T_FLOAT,
            b'l' => T_LONG,
            b'L' => T_LLONG,
            b'j' => s.t_ptrdiff,
            b'W' if s.g.options.target.follows_microsoft() => T_USHORT,
            b'W' => T_UINT,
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
        let own = self.syms[declared];
        let g = match own.kind == SY_GLOBAL && own.fl & SF_STATIC != 0 && !is_at_hand {
            true => self.gsym_of(declared),
            false => labelled.unwrap_or_else(|| self.g.link.global(name, true)),
        };
        let fl = if matches!(name, b"abort" | b"exit" | b"_exit" | b"_Exit" | b"longjmp") {
            X_NORETURN
        } else if name == b"setjmp" {
            X_TWICE
        } else {
            0
        };
        Some(Ex {
            aux: plain,
            fl: fl | (full.starts_with(b"__builtin_") as u8 * X_BUILT_IN),
            ..memx(self.gaddr(g, 0), ty)
        })
    }
    #[cold]
    pub(crate) extern "C" fn thread_local(&mut self, s: u32) -> Ex {
        let g = self.gsym_of(s);
        let ty = self.syms[s].ty;
        let description = self.g.link.description_of_thread_local(g);
        let args = [self.gaddr(g, 0), self.gaddr(0, description as i64)];
        memx(self.call_runtime("__bun_cc_thread_local", I64, &args), ty)
    }
    extern "C" fn is_like_any_function(&self, callee: Ex) -> bool {
        let s = &self.syms[self.lookup(callee.aux)];
        callee.fl & X_BUILT_IN == 0
            && (s.fl & SF_STATIC != 0
                || (self.g.bodies[s.body].is_only_for_calls && !self.is_outside_of_code())
                || match self.idents[callee.aux].special {
                    ..L_RETURN_ADDRESS => {
                        !self.g.options.trusts_name(self.name(callee.aux))
                            || !self.has_type_of_library(callee)
                    }
                    _ => !self.g.options.target.follows_microsoft(),
                })
    }
    /// As far as registers can tell.
    extern "C" fn has_type_of_library(&self, callee: Ex) -> bool {
        let Some((signature, real)) = self.signature(self.name(callee.aux)) else {
            return true;
        };
        let fits = |letter: u8, ty: Ty| {
            let wanted = match letter {
                b'p' | b'c' | b'w' => return self.kind(ty) == KPTR,
                b'x' => return self.is_complex(ty) && self.t(ty).size == self.t(real).size * 2,
                b'i' | b'u' => T_INT,
                b'l' => T_LONG,
                b'L' | b'j' | b'z' => T_LLONG,
                b'f' => T_FLOAT,
                b'd' => real,
                b'D' => T_LDOUBLE,
                _ => return true,
            };
            (self.kind(ty) < KPTR || self.is_quad(ty)) && self.t(ty).mt == self.t(wanted).mt
        };
        let (t, letters) = (self.t(callee.ty), &signature[1..]);
        let mut parameters = letters
            .iter()
            .zip(self.params.slice(t.first, t.first + t.nall));
        fits(signature[0], t.base)
            && ((t.fl & TF_OLD != 0 && t.nall == 0)
                || (letters.len() as u32 == t.nall + (t.fl & TF_VARIADIC != 0) as u32
                    && parameters.all(|it| fits(*it.0, it.1.ty))))
    }
    /// To the type of the result, although the declaration has no prototype.
    #[cold]
    pub(crate) extern "C" fn converts_argument(&self, callee: Ex, argument: Ty) -> bool {
        let result = self.t(callee.ty).base;
        (callee.k, self.kind(callee.ty)) == (E_MEM, KFUNC)
            && match self.idents[callee.aux].special {
                L_ABS => self.is_int(argument),
                L_FABS => self.is_float(argument) && self.kind(result) != KFLOAT,
                _ => false,
            }
            && !self.is_like_any_function(callee)
    }
    /// The same for a function whose only parameter is complex.
    #[cold]
    pub(crate) extern "C" fn libc_call_with_complex(
        &mut self,
        f: Ex,
        a: Ex,
        result: Ty,
    ) -> Res<Option<Ex>> {
        let e = match self.idents[f.aux].special {
            _ if self.is_like_any_function(f) => return Ok(None),
            k @ (L_CREAL | L_CIMAG) => self.part_of_number(a, k == L_CIMAG)?,
            L_CONJ => self.unop_of_complex(TILDE, a)?,
            _ if a.k == E_PAIR
                && self.is_outside_of_code()
                && [a.n, a.aux].iter().all(|&it| self.nd(it).op == FCONST) =>
            {
                let (x, y, real) = (self.fval(a.n), self.fval(a.aux), self.real_type(a.ty));
                let value = match self.name(f.aux) {
                    b"cabs" | b"cabsf" => x.hypot(y),
                    b"carg" | b"cargf" => y.atan2(x),
                    _ => return Ok(None),
                };
                rvx(self.fconst(self.t(real).mt, value), real)
            }
            _ => return Ok(None),
        };
        Ok(self.compatible(e.ty, result).then_some(e))
    }
    /// With whatever arguments.
    pub(crate) fn note_if_pointer_may_enable_traps(&mut self, id: u32) {
        self.g.has_traps |= self.idents[id].special == L_SETS_CONTROL_WORD;
    }
    #[cold]
    fn note_whether_traps_are_enabled(&mut self, id: u32, base: u32) {
        const MASKS: i64 = 0x8001f;
        let args = self.args.slice(base, self.args.n()).as_chunks::<2>().0;
        let number = |i: usize| {
            let n = args.get(i)?[0];
            self.is_const(n).then(|| self.nd(n).imm())
        };
        match self.idents[id].special {
            L_ENABLES_TRAPS => (self.g.has_traps, self.f.flags) = (true, self.f.flags | FN_STRICT),
            L_SETS_ENVIRONMENT => self.g.sets_environment |= number(0) != Some(-1),
            _ => {
                let at = (self.name(id) == b"_controlfp_s") as usize;
                let (new, changed) = (number(at).unwrap_or(0), number(at + 1).unwrap_or(-1));
                self.g.has_traps |= changed & !new & MASKS != 0;
            }
        }
    }
    /// A call that is better done in place.
    #[inline(never)]
    pub(crate) extern "C" fn libc_call(
        &mut self,
        callee: Ex,
        base: u32,
        result: u8,
        is_unused: bool,
    ) -> Res<Option<Ex>> {
        let (id, n) = (callee.aux, (self.args.n() - base) / 2);
        let k = self.idents[id].special;
        if (L_ENABLES_TRAPS..=L_SETS_CONTROL_WORD).contains(&k) {
            self.note_whether_traps_are_enabled(callee.aux, base);
            return Ok(None);
        } else if self.is_like_any_function(callee) {
            return Ok(None);
        }
        // Another reading of the function may leave it a call.
        if matches!(
            k,
            L_MEMCPY | L_MEMMOVE | L_MEMSET | L_FLOOR..=L_COPYSIGN | L_LRINT | L_LROUND
        ) {
            self.note_action();
        }
        let arg = |s: &Self, i: u32| s.args[base + i * 2];
        Ok(match (k, n) {
            (L_MEMCPY | L_MEMMOVE | L_MEMSET, 3) if self.is_const(arg(self, 2)) => {
                let size = self.nd(arg(self, 2)).imm();
                let (mut d, s) = (arg(self, 0), arg(self, 1));
                if !(0..=64).contains(&size)
                    || (k == L_MEMMOVE && !matches!(size, 1 | 2 | 4 | 8 | 16))
                    || (k == L_MEMSET && !self.is_const(s))
                    || self.nd(d).ty != I64
                    || (k != L_MEMSET && self.nd(s).ty != I64)
                {
                    return Ok(None);
                }
                if k != L_MEMSET && is_unused {
                    if let Some(n) = self.move_variable(d, s, size) {
                        return Ok(Some(rvx(n, T_VOID)));
                    }
                }
                if self.nd(d).fl & F_SIDE != 0 {
                    d = self.stash(d);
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
            (L_LOOKS_AT_EXCEPTIONS, _) => {
                self.f.flags |= FN_STRICT;
                None
            }
            // Not every system has it.
            (L_MEMPCPY, 3)
                if (0..3).all(|i| self.nd(arg(self, i)).ty == I64)
                    && self.syms[self.lookup(id)].val == 0 =>
            {
                let (size, size_again) = self.twice(arg(self, 2));
                let call = self.call_runtime("memcpy", I64, &[arg(self, 0), arg(self, 1), size]);
                let (first, again) = self.twice(call);
                let end = self.bin(ADD, I64, again, size_again);
                Some(rvx(self.comma(first, end), self.t_voidp))
            }
            (L_STRLEN, 1) => {
                let text = self.known_text(arg(self, 0));
                text.map(|it| rvx(self.iconst(I64, it.len() as i64), self.t_size))
            }
            (L_ABS, 1) if self.nd(arg(self, 0)).ty == result => {
                let vt = self.nd(arg(self, 0)).ty;
                let (mut n, traps) = (arg(self, 0), self.f.features & features::TRAPS != 0);
                if traps {
                    n = self.stash(n);
                }
                let ((first, again), z) = (self.twice(n), self.iconst(vt, 0));
                let neg = match traps {
                    true => self.unless_it_overflows(SUB, vt, z, again),
                    false => self.bin(SUB, vt, z, again),
                };
                let c = self.cmp(C_LT, again, z);
                let r = self.select(c, neg, again);
                Some(rvx(
                    self.comma(first, r),
                    if vt == I32 { T_INT } else { self.t_ptrdiff },
                ))
            }
            (L_FABS | L_SQRT, 1)
                if self.nd(arg(self, 0)).ty == result
                    && (k == L_FABS
                        || (self.may_leave_errno()
                            && self.nd(arg(self, 0)).ty != F80
                            && self.nd(arg(self, 0)).op != FCONST)) =>
            {
                let a = arg(self, 0);
                let vt = self.nd(a).ty;
                let r = if k == L_FABS {
                    self.magnitude(a)
                } else {
                    self.convert(SQRT, vt, a)
                };
                Some(rvx(r, T_FLOAT + (vt - F32) as u32 * 4))
            }
            (L_SQRT | L_FLOOR..=L_COPYSIGN, 1..=3) => {
                let args = [0, 1, 2].map(|i| arg(self, i.min(n - 1)));
                let vt = F64 - self.name(id).ends_with(b"f") as u8;
                (result == vt && args.iter().all(|&it| self.nd(it).ty == vt))
                    .then(|| self.math_in_place(k, vt, &args[..n as usize]))
                    .flatten()
                    .map(|it| rvx(it, T_FLOAT + (vt - F32) as u32 * 4))
            }
            (L_LRINT | L_LROUND, 1) => {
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
            (L_RETURN_ADDRESS | L_PLACE_OF_RETURN_ADDRESS, 0) => {
                self.f.flags |= FN_FRAME;
                let frame = self.mk(FRAMEADDR, I64, 0x10, 0, 0, 0, 0);
                let mut n = self.add_off(frame, 8);
                if k == L_RETURN_ADDRESS {
                    n = self.load(I64, n, false);
                }
                Some(rvx(n, self.t_voidp))
            }
            (L_EXCEPTION_INFO..=L_ABNORMAL_TERMINATION, 0) => {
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
            (L_ALLOCA | L_ALLOCA_OF_MICROSOFT, 1) if self.nd(arg(self, 0)).ty <= I64 => {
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
    /// Where it is, and where what is known ends.
    fn known_text_and_more(&self, address: u32) -> Option<[u32; 2]> {
        let (d, l) = (self.nd(address), &self.g.link);
        let object = &l.syms[if d.op == GADDR { d.a } else { return None }];
        if d.a == 0 {
            let at = self.literal_at(address, 1)?;
            return Some([at, l.end_of_literals_at(at)]);
        }
        let start = (object.addr.wrapping_sub(l.base)) as u32;
        let is_known = object.is_known(self.in_static != 0)
            && (d.imm() as u64) < object.size as u64
            && self.is_outside_of_code();
        is_known.then(|| [start + d.b, start + object.size])
    }
    /// Without the zero at its end.
    fn known_text(&self, address: u32) -> Option<core::ops::Range<u32>> {
        let [at, end] = self.known_text_and_more(address)?;
        Some(at..(at..end).find(|&it| self.g.link.read_array(it) == [0])?)
    }
    #[cold]
    fn value_of_function_of_text(&mut self, name: &[u8], base: u32) -> Option<u32> {
        let args: Vec<u32> = (base..self.args.n())
            .step_by(2)
            .map(|i| self.args[i])
            .collect();
        let bytes = |it: &Self, range: core::ops::Range<u32>| {
            let mut all = vec![0; range.len()];
            it.g.link.read(range.start, &mut all);
            all
        };
        let text = |n: u32| Some(bytes(self, self.known_text(n)?));
        let number = |n: u32| self.is_const(n).then(|| self.nd(n).imm());
        let memory = |n: u32, count: u32| {
            let [at, end] = self.known_text_and_more(n)?;
            let count = u32::try_from(number(count)?)
                .ok()
                .filter(|&it| it <= end - at)?;
            Some(bytes(self, at..at + count))
        };
        let with_end = |n: u32| Some([&text(n)?[..], &[0]].concat());
        let order = match (name, &args[..]) {
            (b"strcmp", &[a, b]) => Some(text(a)?.cmp(&text(b)?)),
            (b"strncmp", &[a, b, count]) => {
                let (a, b, most) = (text(a)?, text(b)?, number(count)? as usize);
                Some(a[..a.len().min(most)].cmp(&b[..b.len().min(most)]))
            }
            (b"memcmp" | b"bcmp", &[a, b, count]) => {
                Some(memory(a, count)?.cmp(&memory(b, count)?))
            }
            _ => None,
        };
        if let Some(order) = order {
            return Some(self.iconst(I32, order as i64));
        }
        let span = |a: u32, b: u32, is_meant: bool| {
            let (a, set) = (text(a)?, text(b)?);
            let is_in_set = |c: u8| bun_highway::narrow::index_of_char(&set, c).is_some();
            Some(a.iter().take_while(|&&c| is_in_set(c) == is_meant).count() as i64)
        };
        let value = match (name, &args[..]) {
            (b"strspn", &[a, b]) => Some((I64, span(a, b, true)?)),
            (b"strcspn", &[a, b]) => Some((I64, span(a, b, false)?)),
            (b"isdigit", &[c]) => Some((I32, (48..58).contains(&number(c)?) as i64)),
            (b"isascii", &[c]) => Some((I32, (0..128).contains(&number(c)?) as i64)),
            (b"toascii", &[c]) => Some((I32, number(c)? & 127)),
            _ => None,
        };
        if let Some((ty, value)) = value {
            return Some(self.iconst(ty, value));
        }
        let found = match (name, &args[..]) {
            (b"strchr" | b"index", &[a, c]) => {
                bun_highway::narrow::index_of_char(&with_end(a)?, number(c)? as u8)
            }
            (b"strrchr" | b"rindex", &[a, c]) => {
                bun_highway::narrow::last_index_of_char(&with_end(a)?, number(c)? as u8)
            }
            (b"memchr", &[a, c, count]) => {
                bun_highway::narrow::index_of_char(&memory(a, count)?, number(c)? as u8)
            }
            (b"strstr", &[a, b]) => bun_highway::narrow::memmem(&text(a)?, &text(b)?),
            _ => return None,
        };
        Some(match found {
            Some(at) => self.add_off(args[0], at as i64),
            None => self.iconst(I64, 0),
        })
    }
    #[cold]
    fn value_of_function_of_long_double(&mut self, name: &[u8], base: u32, mt: u8) -> Option<u32> {
        let suffixes: [&[u8]; 3] = [b"f128", b"f64x", b"l"];
        let name = suffixes.iter().find_map(|it| name.strip_suffix(*it))?;
        let args = self.args.slice(base, self.args.n()).as_chunks().0;
        let (&[first, _], &[last, _]) = (args.first()?, args.last()?);
        let second = args.get(1).map_or(0, |it| it[0]);
        let known = |me: &mut Self, n: u32| me.known_long_double(n).or_else(|| me.known_quad(n));
        let (x, y) = (known(self, first)?, known(self, last));
        let order = y.and_then(|y| x.compare(y));
        let value = match name {
            b"sqrt" => x.square_root()?,
            b"fabs" => x.abs(),
            b"trunc" => x.without_fraction(),
            b"floor" => x.floor(),
            b"ceil" => x.neg().floor().neg(),
            b"round" | b"lround" | b"llround" => x.nearest_integer(false),
            b"rint" | b"nearbyint" | b"roundeven" | b"lrint" | b"llrint" => x.nearest_integer(true),
            b"copysign" => x.with_sign_of(y?),
            b"fma" => x.exact_product(known(self, second)?)?.add(y?),
            b"fmax" if order?.is_ge() => x,
            b"fmin" if order?.is_le() => x,
            b"fmax" | b"fmin" => y?,
            b"fdim" if order?.is_gt() => x.sub(y?),
            b"fdim" => LongDouble::from_integer(x.format(), false, 0),
            b"ldexp" | b"scalbn" | b"scalbln" if self.is_const(last) => {
                x.scaled(self.nd(last).imm().clamp(-100_000, 100_000) as i32)
            }
            _ => return None,
        };
        Some(match mt {
            F80 => self.long_double(value),
            V128 => self.quad(value),
            _ => self.iconst(mt, i64::try_from(value.to_integer(127)).ok()?),
        })
    }
    fn magnitude(&mut self, n: u32) -> u32 {
        let d = *self.nd(n);
        if d.op == FCONST {
            self.fconst(d.ty, self.fval(n).abs())
        } else if let Some(known) = self.known_long_double(n) {
            self.long_double(known.abs())
        } else {
            self.un(FABS, d.ty, 0, n)
        }
    }
    /// One or zero. The operand is not evaluated.
    pub(crate) fn whether_known(&mut self, n: u32) -> u32 {
        let d = *self.nd(n);
        let is_known = self.is_known(n) || (d.op == GADDR && d.a == 0);
        if is_known
            || self.f.wants_constant
            || self.is_outside_of_code()
            || !self.may_become_known(n, 8)
        {
            return self.iconst(I32, is_known as i64);
        } else if !(self.f.template || self.g.tier.is_optimizing) {
            self.f.flags |= FN_ASKS_WHAT_IS_KNOWN;
            return self.iconst(I32, 0);
        }
        let of = self.syms[self.g.bodies[self.f.body].sym];
        let has_to_be_inlined = self.f.template && of.fl & SF_ALWAYS_INLINE != 0;
        self.f.flags |= FN_ASKS_WHAT_IS_KNOWN | (has_to_be_inlined as u32 * FN_NEEDS_CONSTANTS);
        self.mk(IS_KNOWN, I32, 0x10, 0, n, 0, 0)
    }
    fn may_become_known(&self, n: u32, depth: u32) -> bool {
        let d = self.nd(n);
        let mut may = depth != 0
            && d.ty <= F64
            && d.fl & (F_CALL | F_SIDE) == 0
            && (d.fl & F_TRAP == 0 || self.f.template)
            && match d.op {
                GADDR => d.a == 0,
                op => matches!(op, CONST | FCONST | VAR | LOAD | ADD..=SELECT),
            };
        // To compute may raise exceptions.
        each_child!(d, self.ir.extra, |c| may = may
            && (self.f.template
                || d.op == LOAD
                || d.ty.max(self.nd(c).ty) <= I64)
            && self.may_become_known(c, depth - 1));
        may
    }
    /// The library may have no such function.
    pub(crate) fn takes_quad(&self, function: &Type) -> bool {
        function.n != 0 && self.is_quad(self.params[function.first].ty) && !self.is_strict()
    }
    fn whole_number_from_function(&mut self, name: &[u8], base: u32, mt: u8) -> Option<u32> {
        let &[n, _] = self.args.slice(base, self.args.n()) else {
            return None;
        };
        let x = (self.nd(n).op == FCONST && mt <= I64).then(|| self.fval(n))?;
        let suffixes: [&[u8]; 5] = [b"f", b"f32", b"f64", b"f32x", b""];
        let value = match suffixes.iter().find_map(|it| name.strip_suffix(*it))? {
            b"iround" | b"lround" | b"llround" => x.round(),
            b"irint" | b"lrint" | b"llrint" => x.round_ties_even(),
            b"ilogb" => exponent_of(x)?,
            _ => return None,
        };
        let limit = if mt == I64 { 63f64 } else { 31f64 }.exp2();
        (-limit..limit)
            .contains(&value)
            .then(|| self.iconst(mt, value as i64))
    }
    /// For where nothing can be called.
    #[cold]
    pub(crate) fn value_of_function(&mut self, callee: Ex, base: u32, mt: u8) -> Option<u32> {
        if self.is_like_any_function(callee) {
            return None;
        } else if !matches!(mt, F32 | F64) {
            let name = self.name(callee.aux).to_vec();
            return (self.value_of_function_of_long_double(&name, base, mt))
                .or_else(|| self.whole_number_from_function(&name, base, mt))
                .or_else(|| self.value_of_function_of_text(&name, base));
        }
        let number = |&[n, _]: &[u32; 2]| match self.nd(n).op {
            FCONST => Some(self.fval(n)),
            CONST => Some(self.nd(n).imm() as f64),
            _ => None,
        };
        let args = self.args.slice(base, self.args.n()).as_chunks().0.iter();
        let args: Vec<f64> = args.map(number).collect::<Option<_>>()?;
        let name = self.name(callee.aux);
        let suffixes: &[&[u8]] = match mt {
            F32 => &[b"f32", b"f"],
            _ => &[b"f64", b"f32x", b""],
        };
        let name = suffixes.iter().find_map(|it| name.strip_suffix(*it))?;
        let value = match (name, &args[..]) {
            (b"acos", [x]) => x.acos(),
            (b"acosh", [x]) => x.acosh(),
            (b"asin", [x]) => x.asin(),
            (b"asinh", [x]) => x.asinh(),
            (b"atan", [x]) => x.atan(),
            (b"atanh", [x]) => x.atanh(),
            (b"cbrt", [x]) => x.cbrt(),
            (b"ceil", [x]) => x.ceil(),
            (b"copysign", &[x, y]) => x.copysign(y),
            (b"fabs", [x]) => x.abs(),
            (b"floor", [x]) => x.floor(),
            (b"round", [x]) => x.round(),
            (b"roundeven", [x]) => x.round_ties_even(),
            (b"trunc", [x]) => x.trunc(),
            (b"cos", [x]) => x.cos(),
            (b"cosh", [x]) => x.cosh(),
            (b"exp", [x]) => x.exp(),
            (b"exp10" | b"pow10", &[x]) => 10f64.powf(x),
            (b"exp2", [x]) => x.exp2(),
            (b"expm1", [x]) => x.exp_m1(),
            (b"log", [x]) => x.ln(),
            (b"log10", [x]) => x.log10(),
            (b"log1p", [x]) => x.ln_1p(),
            (b"log2", [x]) => x.log2(),
            (b"nearbyint" | b"rint", [x]) => x.round_ties_even(),
            (b"sin", [x]) => x.sin(),
            (b"sinh", [x]) => x.sinh(),
            (b"sqrt", [x]) => x.sqrt(),
            (b"tan", [x]) => x.tan(),
            (b"tanh", [x]) => x.tanh(),
            (b"atan2", &[x, y]) => x.atan2(y),
            (b"fdim", &[x, y]) if x <= y => 0.0,
            (b"fdim", &[x, y]) => x - y,
            (b"fmax", &[x, y]) => x.max(y),
            (b"fmin", &[x, y]) => x.min(y),
            (b"fmod", &[x, y]) => x % y,
            (b"hypot", &[x, y]) => x.hypot(y),
            (b"ldexp" | b"scalbn" | b"scalbln", &[x, y]) => {
                let wide = |it: f64| LongDouble::from_f64(Format::QUADRUPLE, it);
                let scaled = wide(x).scaled(y.clamp(-4000.0, 4000.0) as i32);
                Some(scaled.to_f64()).filter(|&it| wide(it) == scaled)?
            }
            (b"pow", &[x, y]) => x.powf(y),
            (b"fma", &[x, y, z]) if mt == F64 => x.mul_add(y, z),
            (b"fma", &[x, y, z]) => product_plus(x as f32, y as f32, z as f32) as f64,
            (b"logb", &[x]) => exponent_of(x)?,
            (b"nextafter", &[x, y]) => match (mt, x.partial_cmp(&y)?) {
                (_, Ordering::Equal) => y,
                (F64, Ordering::Less) => x.next_up(),
                (F64, _) => x.next_down(),
                (_, Ordering::Less) => (x as f32).next_up() as f64,
                _ => (x as f32).next_down() as f64,
            },
            (b"remainder" | b"drem", &[x, y]) => {
                let (y, rest) = (y.abs(), x.abs() % (2.0 * y.abs()));
                let (is_odd, rest) = (rest >= y, if rest >= y { rest - y } else { rest });
                let is_beyond = rest > y - rest || (rest == y - rest && is_odd);
                x.signum() * if is_beyond { rest - y } else { rest }
            }
            _ => return None,
        };
        let fits = value.is_finite() && (mt == F64 || (value as f32).is_finite());
        fits.then(|| self.fconst(mt, value))
    }
    /// `__builtin_tgmath`: the functions to choose from, and then the arguments.
    #[cold]
    extern "C" fn call_that_suits_types(&mut self) -> Res<Ex> {
        const NAMES_OF_ARGUMENTS: &[u8] = b"b,c,d,e";
        let mut all = Vec::new();
        while self.tok.k() != RP {
            let e = self.assignment()?;
            let mut kept = self.kept_value(e)?;
            if e.k == E_MEM && self.kind(e.ty) == KFUNC {
                kept.aux = e.aux;
            }
            all.push(kept);
            self.end_of_arg()?;
        }
        let function = |s: &Self, e: &Ex| *s.t(s.t(e.ty).base);
        let count = all.first().map_or(0, |it| function(self, it).n as usize);
        let (functions, args) = all.split_at(all.len().saturating_sub(count));
        let fits = |e: &Ex| {
            let t = function(self, e);
            self.kind(e.ty) == KPTR && (t.kind, t.fl, t.n as usize) == (KFUNC, 0, count)
        };
        if functions.len() < 2 || !(1..=4).contains(&count) || !functions.iter().all(fits) {
            return self.err("bad arguments for __builtin_tgmath");
        }
        let parameter = |s: &Self, e: &Ex, i: usize| s.params[function(s, e).first + i as u32].ty;
        let result = function(self, &functions[0]).base;
        let narrows = self.kind(result) >= KFLOAT
            && (functions.iter()).all(|it| self.compatible(function(self, it).base, result));
        let varies = |&i: &usize| {
            let first = parameter(self, &functions[0], i);
            let is_fixed = |it| self.compatible(parameter(self, it, i), first);
            self.kind(first) != KPTR && !functions.iter().all(is_fixed)
        };
        let varying: Vec<usize> = (0..count).filter(varies).collect();
        let is_extended =
            |&i: &usize| matches!(self.real_type(args[i].ty), T_FLOAT32X | T_FLOAT64X);
        let for_integers = match varying.iter().any(is_extended) {
            true => T_FLOAT32X,
            false => T_DOUBLE,
        };
        let mut wanted = None;
        for &i in &varying {
            let (ty, real) = (args[i].ty, self.real_type(args[i].ty));
            let ty = match (self.is_int(real), self.is_complex(ty)) {
                (true, true) => self.complex_of(for_integers)?,
                (true, false) => for_integers,
                _ => ty,
            };
            wanted = Some(self.common_type(wanted.unwrap_or(ty), ty)?);
        }
        let Some(wanted) = wanted else {
            return self.err("bad arguments for __builtin_tgmath");
        };
        let real = self.real_type(wanted);
        let takes = |e: &Ex, is_enough: &dyn Fn(Ty) -> bool| {
            let mut types = varying.iter().map(|&i| parameter(self, e, i) & !3);
            types.clone().all(|it| is_enough(self.real_type(it)))
                && (!self.is_complex(wanted) || types.any(|it| self.is_complex(it)))
        };
        let is_real = |e: &&Ex| !(varying.iter()).any(|&i| self.is_complex(parameter(self, e, i)));
        let mut exact = (functions.iter()).filter(|it| takes(it, &|ty| self.compatible(ty, real)));
        let holds = |ty: Ty| narrows && self.t(ty).mt >= self.t(real).mt;
        let chosen = (exact.clone().find(is_real))
            .or_else(|| exact.next())
            .or_else(|| functions.iter().find(|it| takes(it, &holds)));
        let Some(&chosen) = chosen else {
            return self.err("no function of __builtin_tgmath takes these arguments");
        };
        let by_name = Ex {
            aux: chosen.aux,
            ..memx(chosen.n, self.t(chosen.ty).base)
        };
        let values = core::iter::once(by_name).chain(args.iter().copied());
        let names = &NAMES_OF_ARGUMENTS[..count * 2 - 1];
        self.apply_generic(b"__bun_cc_call", Some(names), values.collect())
    }
    #[cold]
    extern "C" fn clear_padding(&mut self) -> Res<Ex> {
        let p = self.kept_pointer_arg()?;
        let mut ty = self.t(p.ty).base;
        self.require_modifiable(memx(p.n, ty))?;
        while matches!(self.kind(ty), KARRAY | KVLA) {
            ty = self.t(ty).base;
        }
        let size = self.t(ty).size;
        if self.is_incomplete(ty) || matches!(self.kind(ty), KVOID | KFUNC) {
            return self.err_about("incomplete type", ty);
        }
        let mut used = vec![0; size.min(1 << 20) as usize];
        if size > 1 << 20 || !self.mark_bits_in_use(ty, &mut used, &mut Steps::new()) {
            return self.err_about("unsupported: to clear the padding of", ty);
        } else if bun_highway::narrow::index_of_not_char(&used, 255).is_none() {
            return Ok(rvx(p.n, T_VOID));
        }
        let at = self.g.link.string(&used, 1);
        let used = rvx(self.gaddr(0, at as i64), self.ptr_to(T_UCHAR));
        let size = rvx(self.iconst(I64, size), self.t_size);
        self.apply_generic(b"__bun_cc_keep_bits", None, vec![p, used, size])
    }
    fn mark_bits_in_use(&self, ty: Ty, used: &mut [u8], steps: &mut Steps) -> bool {
        let t = self.t(ty);
        match t.kind {
            _ if !steps.take() || t.size < 0 => return false,
            KSTRUCT | KUNION => {
                for m in self.members.slice(t.first, t.first + t.n) {
                    let rest = &mut used[m.off as usize..];
                    if !m.is_bf {
                        let part = &mut rest[..self.t(m.ty).size.max(0) as usize];
                        if !self.mark_bits_in_use(m.ty, part, steps) {
                            return false;
                        }
                    } else if m.name != 0 {
                        let bits = m.bfo as usize..m.bfo as usize + m.bfw as usize;
                        bits.for_each(|bit| rest[bit / 8] |= 1 << (bit % 8));
                    }
                }
            }
            KARRAY | KCOMPLEX | KVECTOR if !used.is_empty() => {
                let mut one = vec![0; self.t(t.base).size as usize];
                if !self.mark_bits_in_use(t.base, &mut one, steps) {
                    return false;
                }
                let pairs = used.iter_mut().zip(one.iter().cycle());
                pairs.for_each(|(to, from)| *to |= from);
            }
            _ if t.mt == F80 && self.g.options.target.arch == Arch::X64 => used[..10].fill(255),
            _ => used.fill(255),
        }
        true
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
    extern "C" fn pointer(&mut self, e: Ex) -> Res<Ex> {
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
        if e.k == E_COND {
            return self.err("va_list required");
        } else if self.kind(self.t_valist) != KARRAY {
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
    pub(crate) fn drop_args(&mut self) -> Res {
        while self.tok.k() != RP {
            let e = self.arg()?;
            self.discard(e)?;
        }
        Ok(())
    }
    /// The order of `__atomic_` functions is evaluated, and the list of variables of `__sync_` functions is not.
    fn drop_last_args(&mut self, id: u32) -> Res {
        let mark = self.mark();
        self.drop_args()?;
        if self.name(id).starts_with(b"__sync_") {
            self.rewind(mark);
        }
        Ok(())
    }
    fn long_like(&self, ty: Ty) -> Ty {
        T_LLONG + self.is_unsigned(ty) as u32 * 4
    }
    /// What a bit-field keeps of a value.
    extern "C" fn lowest_bits(&mut self, e: Ex, width: u8) -> Res<Ex> {
        let unused = rvx(self.iconst(I32, 64 - width as i64), T_INT);
        let e = self.cast(e, self.long_like(e.ty))?;
        let e = self.binop(lex::SHL, e, unused)?;
        self.binop(lex::SHR, e, unused)
    }
    fn known_to_overflow(&self, k: u8, operands: [Ex; 2], ty: Ty, width: u8) -> Option<bool> {
        let [a, b] = operands.map(|it| self.known_sign_and_magnitude(it));
        let ((is_negative, a), (other, b)) = (a?, b?);
        let (is_negative, magnitude) = match (k, is_negative == (other != (k == MINUS))) {
            (STAR, _) => (is_negative != other, a.checked_mul(b)),
            (_, true) => (is_negative, a.checked_add(b)),
            (_, false) => (is_negative != (a < b), Some(a.abs_diff(b))),
        };
        let bits = if width != 0 {
            width as i64
        } else {
            self.t(ty).size * 8
        };
        let all = u128::MAX >> (128 - bits);
        let most = match (self.is_unsigned(ty), is_negative) {
            (true, true) => 0,
            (true, false) => all,
            (false, _) => all / 2 + is_negative as u128,
        };
        Some(magnitude.is_none_or(|it| it > most))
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
            if !store && let Some(overflows) = self.known_to_overflow(k, [a, b], ty, width) {
                self.discard(r)?;
                return Ok(rvx(self.iconst(I32, overflows as i64), T_BOOL));
            }
            let to = match store {
                true => self.stash(r.n),
                false => {
                    self.discard(r)?;
                    self.address_of_temp(ty)
                }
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
                let wide = T_I128 + self.is_unsigned(ty) as u32 * 4;
                let whole = self.to_wide(memx(to, ty), wide)?;
                let part = self.wrap_wide_bits(whole, width);
                let part = self.cast(part, if width > 32 { wide } else { ty })?;
                let differs = self.wide_binop(NE, part, whole, wide)?;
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
    #[cold]
    extern "C" fn atomic(&mut self, p: Ex, v: Ex, op: u8) -> Res<Ex> {
        let ty = self.without_atomic(self.t(p.ty).base);
        let mt = self.t(ty).mt;
        let v = self.conv(v, ty)?;
        self.note_action();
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
        self.note_action();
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
    extern "C" fn bit_cast(&mut self, e: Ex, ty: Ty) -> Res<Ex> {
        let e = self.rounded(e)?;
        let (from, to) = (*self.t(e.ty), *self.t(ty));
        if from.size != to.size || from.kind == KVOID || to.kind == KARRAY {
            return self.err("the types differ in size");
        } else if from.mt.max(to.mt) < AGG && from.mt != F80 && to.mt != F80 {
            let n = self.same_bits(e.n, to.mt);
            return Ok(rvx(if to.mt < I32 { self.ext(to.mt, n) } else { n }, ty));
        }
        if self.is_wide(ty)
            && from.mt == V128
            && let Some(bytes) = self.bytes_of_constant(e.n)
        {
            let [low, high] = [0, 1].map(|i| i64::from_le_bytes(bytes.as_chunks().0[i]));
            let (n, aux) = (self.iconst(I64, low), self.iconst(I64, high));
            let k = E_PAIR;
            return Ok(Ex {
                k,
                aux,
                ..rvx(n, ty)
            });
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
    extern "C" fn not_a_number(&mut self, ty: Ty, is_quiet: bool) -> Res<Ex> {
        if self.tok.k() != STR && !self.is_half(ty) {
            let (text, mt) = (self.pointer_arg()?, self.t(ty).mt);
            let name = ["nanf", "nan", "nanl", "nanf128"][(mt - F32) as usize];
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
            (U16, _) if ty == T_BRAIN => (1 << 6, 0xff << 7),
            (U16, _) => (1 << 9, 0x1f << 10),
            (F32, _) => (1 << 22, 0xff << 23),
            (F64, _) => (1 << 51, 0x7ff << 52),
            (F80, Arch::X64) => (1 << 62, 0xffff << 63),
            _ => (1 << 111, 0x7fff << 112),
        };
        let bits = match payload & (quiet - 1) {
            0 if is_quiet && !matches!(mt, U16 | V128) => {
                return Ok(rvx(self.fconst(mt, f64::from_bits(0x7ff8 << 48)), ty));
            }
            payload if is_quiet => infinity | quiet | payload,
            0 => infinity | quiet >> 1,
            payload => infinity | payload,
        };
        if mt == U16 {
            return Ok(rvx(self.iconst(I32, bits as i64), ty));
        } else if mt == V128 {
            return Ok(rvx(self.value_of_bytes(mt, &bits.to_le_bytes()), ty));
        } else if mt == F80 {
            let at = self.literal(&bits.to_le_bytes(), 16);
            let at = self.gaddr(0, at as i64);
            return Ok(rvx(self.load(F80, at, false), ty));
        }
        let bits = self.iconst(mt - 2, bits as i64);
        Ok(rvx(self.from_bits(bits, mt), ty))
    }
    #[inline(never)]
    #[cold]
    pub(crate) extern "C" fn builtin(&mut self, id: u32, b: u32) -> Res<Ex> {
        if self.tok.k() != LP
            && let Some(function) = self.library_function(id)
        {
            return Ok(function);
        }
        if self.tok.k() == RP {
            return self.call_within_parentheses(|it| it.builtin(id, b));
        }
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
                let mut e = self.assignment()?;
                self.expect(lex::COMMA)?;
                let end = self.now();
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
                if end != self.now() {
                    e = self.value_as_of(end, e)?;
                }
                if e.k == E_COND {
                    let bfw = IS_LONG;
                    return Ok(Ex { fl: hint, bfw, ..e });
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
                    e if e.k == E_MEM && self.kind(e.ty) == KARRAY => e,
                    e => self.rv(e)?,
                };
                self.bit_cast(e, ty & !3)
            }
            COMPLEX => {
                let (real, imaginary) = (self.kept_arg()?, self.arg()?);
                let ty = self.complex_of(real.ty)?;
                self.complex_from(real, imaginary, ty)
            }
            TGMATH => self.call_that_suits_types(),
            CLEAR_PADDING => self.clear_padding(),
            VA_ARG_PACK | VA_ARG_PACK_LEN => match self.g.bodies[self.f.body].pack_of_arguments {
                Pack::Holds { count } if b == VA_ARG_PACK_LEN => Ok(int(self, count as i64)),
                // Nothing defines that: it is an error where code is made of it.
                _ => Ok(rvx(
                    self.call_runtime("__builtin_va_arg_pack", I32, &[]),
                    T_INT,
                )),
            },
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
                let has_to_run =
                    !has_only_read_constants(self.f.folds, folds) || self.has_effects_since(mark);
                self.rewind(mark);
                let n = match e.k {
                    _ if has_to_run => self.iconst(I32, 0),
                    E_RV if self.kind(e.ty) == KPTR => {
                        self.wanting_constant(|it| it.whether_known(e.n))
                    }
                    E_RV => self.whether_known(e.n),
                    E_PAIR => {
                        let [a, b] = [e.n, e.aux].map(|it| self.whether_known(it));
                        self.bin(AND, I32, a, b)
                    }
                    _ => self.iconst(I32, 0),
                };
                // The optimizer may find out more.
                if self.is_const(n) && self.nd(n).imm() == 0 && !self.f.wants_constant {
                    self.f.folds = self.f.folds.wrapping_add(1);
                }
                Ok(rvx(n, T_INT))
            }
            STACK_SAVE => {
                self.f.flags |= FN_ALLOCA;
                Ok(rvx(
                    self.mk(SPSAVE, I64, F_SIDE | 0x10, 0, 0, 0, 0),
                    self.t_voidp,
                ))
            }
            STACK_RESTORE => {
                let p = self.kept_pointer_arg()?;
                self.f.flags |= FN_ALLOCA | FN_VLA;
                Ok(void(self.mk(SPRESTORE, VOID, F_SIDE | 0x10, 0, p.n, 0, 0)))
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
                self.pass_vectors_as_with(self.f.features);
                let begins = self.ir.stmts.n();
                let e = self.following(convention, |it| it.va_arg(ap, ty))?;
                let e = self.rv(e)?;
                self.note_value_of_call(e, begins);
                Ok(e)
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
                let mark = self.mark();
                let a = self.type_name()?;
                self.expect(lex::COMMA)?;
                let c = self.type_name()?;
                self.rewind(mark);
                let [a, c] = [a, c].map(|it| self.without_atomic(it) | 3);
                let yes = self.compatible_to_the_letter(a, c);
                Ok(int(self, yes as i64))
            }
            LANES => {
                let ty = self.type_name()?;
                if !self.is_vector(ty) {
                    return self.err_about("vector required, not", ty);
                }
                Ok(rvx(self.iconst(I64, self.t(ty).len), self.t_size))
            }
            CHOOSE => {
                let yes = self.const_int()? != 0;
                self.expect(lex::COMMA)?;
                let mark = self.mark();
                let x = self.alternative()?;
                if !yes {
                    self.rewind(mark);
                }
                self.expect(lex::COMMA)?;
                let mark = self.mark();
                let y = self.alternative()?;
                if yes {
                    self.rewind(mark);
                }
                self.chosen(if yes { x } else { y }, Tok::END)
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
                let mut n = self.conv(e, ty - (which >= 4) as u32 * 4)?;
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
                } else if self.is_quad(e.ty) {
                    e = self.apply_generic(b"__bun_cc_double_like", None, vec![e])?;
                    e.n = self.stash(e.n);
                }
                if !self.is_float(e.ty) {
                    return self.err("floating point number required");
                }
                let vt = self.nd(e.n).ty;
                let (abs, inf) = (self.magnitude(e.n), self.fconst(vt, f64::INFINITY));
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
                let n = match self.is_float(e.ty) || self.is_quad(e.ty) {
                    true => e.n,
                    false => self.conv(e, T_DOUBLE)?,
                };
                let known = self.known_long_double(n);
                let bits = if let Some(known) = known.or_else(|| self.known_quad(n)) {
                    self.iconst(I64, known.to_f64().to_bits() as i64)
                } else if self.nd(n).ty == F80 {
                    let room = self.address_of_temp(T_LDOUBLE);
                    let (s, top) = (self.store(F80, room, n, false), self.add_off(room, 8));
                    let is_x87 = self.g.options.target.arch == Arch::X64;
                    let top = self.load(if is_x87 { I16 } else { I64 }, top, false);
                    self.comma(s, top)
                } else if self.nd(n).ty == V128 {
                    self.lane(n, I64, 1)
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
                if self.is_quad(ty) {
                    let (x, y) = (self.cast(x, ty)?, self.cast(y, ty)?);
                    return match b {
                        ISUNORDERED => Ok(rvx(self.are_unordered(ty, x.n, y.n), T_INT)),
                        ISLESSGREATER => {
                            let (p, q) = (self.binop(LT, x, y)?, self.binop(GT, x, y)?);
                            self.binop(BAR, p, q)
                        }
                        _ => self.binop([GT, GE, LT, LE][(b - ISGREATER) as usize], x, y),
                    };
                } else if !self.is_float(ty) {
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
                    self.f.nlabels += 1;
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
                    KFLOAT..=KLDOUBLE | KSOFT => 8,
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
                let is_aligned = match self.is_const(p.n) {
                    true => self.nd(p.n).imm() & size.wrapping_sub(1) == 0,
                    false => object.kind == KVOID || object.align as i64 >= size,
                };
                // GCC leaves those to its library.
                let takes_pairs = b != A_ALWAYS_LOCK_FREE || !self.g.options.target.is_linux();
                let yes =
                    is_aligned && (matches!(size, 1 | 2 | 4 | 8) || (size == 16 && takes_pairs));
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
                let v = self.kept_arg()?;
                self.drop_last_args(id)?;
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
                self.drop_last_args(id)?;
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
                self.drop_last_args(id)?;
                let zero = self.iconst(vt_of(mt), 0);
                Ok(rvx(self.store_atomic(mt, p.n, zero, true), T_VOID))
            }
            _ => {
                let i = b - A_FETCH_ADD;
                let op = [ADD, SUB, AND, OR, XOR][(i % 5) as usize];
                let v = self.kept_arg()?;
                self.drop_last_args(id)?;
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
    /// `__builtin_available(macOS 14.2, iOS 17, *)`
    #[cold]
    pub(crate) extern "C" fn whether_system_is_new_enough(&mut self) -> Res<Ex> {
        const OLDEST_SUPPORTED: u32 = 13 << 16;
        let (mut wanted, mut is_meant) = (0, false);
        self.expect(LP)?;
        while !self.eat(RP)? {
            let word = self.spell(self.tok);
            match self.tok.k() {
                EOF => return self.err("')' expected"),
                IDENT => is_meant = matches!(word, b"macOS" | b"macos" | b"macosx" | b"OSX"),
                NUM | SMALL if is_meant => {
                    let number = |it: &[u8]| lossy(it).parse::<u8>().unwrap_or(0) as u32;
                    let parts = word.split(|it| !it.is_ascii_digit()).map(number);
                    wanted = parts.zip([16, 8, 0]).map(|it| it.0 << it.1).sum();
                }
                _ => {}
            }
            self.next()?;
        }
        if wanted <= OLDEST_SUPPORTED {
            return Ok(rvx(self.iconst(I32, 1), T_BOOL));
        }
        let text = format!(
            "({{_Bool _availability_version_check(unsigned,unsigned*);unsigned v[2]={{1,{wanted}}};_availability_version_check(1,v);}});"
        );
        self.evaluate(text.as_bytes(), &[], &[])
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
            l.note_use(g, class);
            l.write(at + 8, &[if is_ascii { 0xc8 } else { 0xd0 }, 7]);
            l.pointer(at + 16, 0, text as i64);
            l.write(at + 24, &(len as u64).to_le_bytes());
        }
        let ty = self.ptr_to(T_VOID | Q_CONST);
        Ok(rvx(self.gaddr(g, 0), ty))
    }
}
