//! What the functions of the C library do.
use super::World;
use super::func::*;
use super::traits::{Traits, described_by};
use crate::ir::*;
use crate::target::{Convention, Target};

macro_rules! known { ($($name:ident $text:literal $(+ $next:literal)*),* $(,)?) => {
    const NAMES: &[&str] = &[$($text, $($next,)*)*];
    known!(1; $($name (1 $(+ ($next.len() != 0) as u8)*))*);
};
    ($number:expr; $name:ident ($count:expr) $($more:tt)*) => { pub(super) const $name: u8 = $number; known!($name + $count; $($more)*); };
    ($number:expr;) => {};
}
// What follows a plus has the next number.
known! {
    MEMCPY "memcpy", MEMSET "memset", IF_AVX2 "__bun_cc_if_avx2", MEMMOVE "memmove", PUTS "puts", PUTCHAR "putchar", FPUTS "fputs", FPUTC "fputc", FWRITE "fwrite",
    ADD_QUADS "__addtf3" + "__subtf3" + "__multf3" + "__divtf3",
    QUAD_FROM_I32 "__floatsitf" + "__floatditf", QUAD_FROM_U64 "__floatunditf",
    I32_FROM_QUAD "__fixtfsi" + "__fixtfdi", U64_FROM_QUAD "__fixunstfdi",
    QUAD_FROM_F32 "__extendsftf2" + "__extenddftf2", F32_FROM_QUAD "__trunctfsf2" + "__trunctfdf2",
    QUADS_EQ "__eqtf2" + "__netf2" + "__lttf2" + "__getf2" + "__letf2" + "__gttf2", QUADS_UNORDERED "__unordtf2",
    MEMCMP "memcmp", BCMP "bcmp", STRLEN "strlen", STRCMP "strcmp", STRNCMP "strncmp", STRCPY "strcpy", STPCPY "stpcpy",
    STRCHR "strchr", MEMCHR "memchr", ISDIGIT "isdigit", PRINTF "printf", FPRINTF "fprintf", FREE "free", CALLOC "calloc",
    SQUARE_ROOT "sqrt", POWER "pow", MAXIMUM "fmax", MINIMUM "fmin",
}

/// Nothing but its address is of interest.
pub(crate) const IS_THERE_WITH_AVX2: &[u8] = NAMES[IF_AVX2 as usize - 1].as_bytes();

/// The symbols of those that may be called though the program does not do so. Zero if there is none.
pub(crate) type Library = [u32; QUADS_UNORDERED as usize + 1];

/// `symbol` is told whether there is no way to do without.
pub(crate) fn library(target: Target, mut symbol: impl FnMut(&[u8], bool) -> u32) -> Library {
    core::array::from_fn(|i| match i as u8 {
        0 => 0,
        ADD_QUADS.. if target.convention() != Convention::Aapcs => 0,
        it => symbol(NAMES[i - 1].as_bytes(), !(MEMMOVE..ADD_QUADS).contains(&it)),
    })
}

/// The description, which `described_by` reads, and the names, each behind its type. With `~` it also goes for the twins for `float` and `long double`.
///
/// The types of the parameters stand in parentheses: **p**ointer, **s**ize, **i**nt, **l**ong, 64 bits (`q`), **d**ouble or that of the twin, **f**loat and **v**oid.
const ALL: &[&str] = &[
    "r1w0f (pps)p memcpy memmove strncpy stpncpy mempcpy wmemcpy wmemmove (pp)p strcpy stpcpy",
    "r01w0f (pp)p strcat (pps)p strncat",
    "w0f (pis)p memset wmemset",
    "w0 (ps)v bzero",
    "r01 (pps)i memcmp bcmp strncmp wmemcmp (pp)i strcmp wcscmp (pp)s strspn strcspn",
    "r01g (pp)i strcasecmp strcoll _stricmp (pps)i strncasecmp _strnicmp",
    "r0 (p)s strlen wcslen (ps)s strnlen",
    "r0f (pi)p strchr strrchr rawmemchr strchrnul wcschr (pis)p memchr memrchr",
    "r01f (pp)p strstr strpbrk",
    "r0ge (p)i atoi (p)l atol (p)q atoll (p)d atof",
    "r0w1k0ge (ppi)l strtol strtoul (ppi)q strtoll strtoull (pp)d strtod (pp)f strtof",
    "me (s)p malloc valloc (ss)p calloc aligned_alloc memalign",
    "r0me (p)p strdup (ps)p strndup",
    "r0w0k0me (ps)p realloc",
    "w0a (p)v free",
    "h ()p __errno_location __error _errno __ctype_b_loc __ctype_tolower_loc __ctype_toupper_loc pthread_self",
    "h (i)i abs ffs isascii toascii htonl htons ntohl ntohs (l)l labs (q)q llabs (l)i ffsl (q)i ffsll",
    "t (.)p __bun_cc_thread_local",
    "g (i)i isalnum isalpha isblank iscntrl isdigit isgraph islower isprint ispunct isspace isupper isxdigit tolower toupper ()p __pctype_func",
    "h~ (d)d fabs floor ceil trunc round cbrt (dd)d copysign fmin fmax",
    "g~ (d)d rint nearbyint",
    "eg~ (d)d sqrt sin cos tan asin acos atan sinh cosh tanh exp exp2 expm1 log log2 log10 log1p erf",
    "eg~ (dd)d atan2 pow fmod hypot remainder (di)d ldexp scalbn (d)l lrint lround (d)q llrint llround",
    "w01~ (dp)d frexp modf",
    "* (p.)i printf (pp.)i fprintf sprintf (psp.)i snprintf (p)i puts fflush getc fgetc fclose (i)i putchar",
    "* (ip)i putc fputc (pp)i fputs (pssp)s fwrite fread (pp)p fopen (p)p getenv (p)q time ()l clock",
    "*f (pip)p fgets",
    "*x ()v abort __stack_chk_fail (i)v exit _exit _Exit quick_exit (ppip)v __assert_fail __assert_rtn",
    "*x (pi)v longjmp _longjmp siglongjmp __longjmp_chk",
    "*k0x (p)v pthread_exit",
    "s feclearexcept fegetenv fegetexceptflag fegetround feholdexcept feraiseexcept fesetenv fesetexceptflag fesetround",
    "s fetestexcept feupdateenv feenableexcept fedisableexcept _controlfp _controlfp_s _control87 _statusfp _clearfp",
    "s fegetmode fesetmode fesetexcept fetestexceptflag fegetexcept _fpreset fpsetround fpgetround _set_controlfp __control87_2",
];

/// In a shape, which has four bits for the type of the result and for that of each argument.
const AND_SO_ON: u32 = 15;

pub(super) fn traits_of(name: &[u8], target: Target) -> Option<Traits> {
    let described = |name: &[u8]| {
        ALL.iter().find_map(|line| {
            let mut words = line.as_bytes().split(u8::is_ascii_whitespace);
            let (description, mut types) = (words.next()?, &b""[..]);
            words.find(|&it| {
                types = if it[0] == b'(' { it } else { types };
                it == name
            })?;
            Some((description, types))
        })
    };
    let (name, (description, types), real) = match (described(name), name) {
        (Some(it), _) => (name, it, F64),
        (None, [twin @ .., suffix @ (b'f' | b'l')]) => (
            twin,
            described(twin).filter(|it| it.0.ends_with(b"~"))?,
            match (suffix, target.long_double()) {
                (b'f', _) => F32,
                (_, Some(_)) => F80,
                _ => F64,
            },
        ),
        _ => return None,
    };
    let mut it = described_by(description);
    it.is = NAMES
        .iter()
        .position(|it| it.as_bytes() == name)
        .map_or(0, |it| it as u8 + 1);
    if let [_, parameters @ .., _, result] = types {
        for (letter, i) in [result].into_iter().chain(parameters).zip(0..) {
            let ty = match letter {
                b'i' => I32,
                b'l' if target.follows_microsoft() => I32,
                b'd' => real,
                b'f' => F32,
                b'v' => VOID,
                b'.' => AND_SO_ON as u8,
                _ => I64,
            };
            it.shape |= (ty as u32) << (i * 4);
            // An address may come as a number, and go on as text.
            it.keeps |= match letter {
                b'.' => !0 << (i - 1),
                b'l' | b'q' if i != 0 => 1 << (i - 1),
                _ => 0,
            };
        }
    }
    Some(it)
}

/// Another library may have a function of the same name. The arguments come with their places.
pub(super) fn has_shape(
    shape: u32,
    [result, manner]: [u8; 2],
    arguments: &mut dyn Iterator<Item = (u8, u32)>,
) -> bool {
    let mut rest = shape >> 4;
    let mut fits = shape & 15 == result as u32 && manner & CALL_MULTI == 0;
    for (ty, place) in arguments {
        if rest != AND_SO_ON {
            fits &= rest & 15 == ty as u32 && place < A_COPY;
            rest >>= 4;
        }
    }
    shape == 0 || (fits && matches!(rest, 0 | AND_SO_ON))
}

impl Func {
    pub(super) fn check_types_of_call(&mut self, call: V, world: &World<'_>) {
        let d = self.at(call);
        let mut arguments = (self.arguments(call).iter()).map(|it| (self.ty(it[0]), it[1]));
        if !has_shape(world.traits_of(d).shape, [d.ty, d.x], &mut arguments) {
            self.insts[call].fl |= HAS_OTHER_TYPES;
        }
    }
}
