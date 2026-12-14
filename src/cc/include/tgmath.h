#include <complex.h>
#include <math.h>
#if __GLIBC__ == 2 && __GLIBC_MINOR__ >= 28
/* For older ones its macros repeat their arguments many times. */
#pragma push_macro("__GNUC__")
#undef __GNUC__
#define __GNUC__ 13
#include_next <tgmath.h>
#pragma pop_macro("__GNUC__")
#elif !defined _TGMATH_H
#define _TGMATH_H

/* An integer counts as a double. */
#define __bun_cc_both(suffix, like) __typeof__(0.##suffix) : 0.##like, __typeof__(0.##suffix##i) : 0.##like##i,
#ifdef __linux__
#define __bun_cc_wider __bun_cc_both(f64x, L) __bun_cc_both(f128, L)
#elif __LDBL_MANT_DIG__ > 53
#define __bun_cc_wider __bun_cc_both(f64x, L)
#else
#define __bun_cc_wider
#endif
#define __bun_cc_like(x) _Generic((x), __bun_cc_both(f, f) __bun_cc_both(, ) __bun_cc_both(L, L) __bun_cc_both(f32, f) __bun_cc_both(f64, ) __bun_cc_both(f32x, ) __bun_cc_wider default: 0.)
#define __bun_cc_real(x, F) _Generic(x, float: F##f, long double: F##l, double: F)
#define __bun_cc_complex(x, C) _Generic(x + 0.fi, _Complex float: C##f, _Complex long double: C##l, _Complex double: C)
#ifdef _WIN32
#define __bun_cc_either(x, F, C) __bun_cc_real(x, F)
#else
#define __bun_cc_either(x, F, C) _Generic(x, float: F##f, long double: F##l, double: F, _Complex float: C##f, _Complex long double: C##l, _Complex double: C)
#endif

#undef acos
#define acos(x) __bun_cc_either(__bun_cc_like(x), acos, cacos)(x)
#undef asin
#define asin(x) __bun_cc_either(__bun_cc_like(x), asin, casin)(x)
#undef atan
#define atan(x) __bun_cc_either(__bun_cc_like(x), atan, catan)(x)
#undef acosh
#define acosh(x) __bun_cc_either(__bun_cc_like(x), acosh, cacosh)(x)
#undef asinh
#define asinh(x) __bun_cc_either(__bun_cc_like(x), asinh, casinh)(x)
#undef atanh
#define atanh(x) __bun_cc_either(__bun_cc_like(x), atanh, catanh)(x)
#undef cos
#define cos(x) __bun_cc_either(__bun_cc_like(x), cos, ccos)(x)
#undef sin
#define sin(x) __bun_cc_either(__bun_cc_like(x), sin, csin)(x)
#undef tan
#define tan(x) __bun_cc_either(__bun_cc_like(x), tan, ctan)(x)
#undef cosh
#define cosh(x) __bun_cc_either(__bun_cc_like(x), cosh, ccosh)(x)
#undef sinh
#define sinh(x) __bun_cc_either(__bun_cc_like(x), sinh, csinh)(x)
#undef tanh
#define tanh(x) __bun_cc_either(__bun_cc_like(x), tanh, ctanh)(x)
#undef exp
#define exp(x) __bun_cc_either(__bun_cc_like(x), exp, cexp)(x)
#undef log
#define log(x) __bun_cc_either(__bun_cc_like(x), log, clog)(x)
#undef sqrt
#define sqrt(x) __bun_cc_either(__bun_cc_like(x), sqrt, csqrt)(x)
#undef fabs
#define fabs(x) __bun_cc_either(__bun_cc_like(x), fabs, cabs)(x)
#undef pow
#define pow(x, y) __bun_cc_either(__bun_cc_like(x) + __bun_cc_like(y), pow, cpow)(x, y)
#undef cbrt
#define cbrt(x) __bun_cc_real(__bun_cc_like(x), cbrt)(x)
#undef ceil
#define ceil(x) __bun_cc_real(__bun_cc_like(x), ceil)(x)
#undef erf
#define erf(x) __bun_cc_real(__bun_cc_like(x), erf)(x)
#undef erfc
#define erfc(x) __bun_cc_real(__bun_cc_like(x), erfc)(x)
#undef exp2
#define exp2(x) __bun_cc_real(__bun_cc_like(x), exp2)(x)
#undef expm1
#define expm1(x) __bun_cc_real(__bun_cc_like(x), expm1)(x)
#undef floor
#define floor(x) __bun_cc_real(__bun_cc_like(x), floor)(x)
#undef ilogb
#define ilogb(x) __bun_cc_real(__bun_cc_like(x), ilogb)(x)
#undef lgamma
#define lgamma(x) __bun_cc_real(__bun_cc_like(x), lgamma)(x)
#undef llrint
#define llrint(x) __bun_cc_real(__bun_cc_like(x), llrint)(x)
#undef llround
#define llround(x) __bun_cc_real(__bun_cc_like(x), llround)(x)
#undef log10
#define log10(x) __bun_cc_real(__bun_cc_like(x), log10)(x)
#undef log1p
#define log1p(x) __bun_cc_real(__bun_cc_like(x), log1p)(x)
#undef log2
#define log2(x) __bun_cc_real(__bun_cc_like(x), log2)(x)
#undef logb
#define logb(x) __bun_cc_real(__bun_cc_like(x), logb)(x)
#undef lrint
#define lrint(x) __bun_cc_real(__bun_cc_like(x), lrint)(x)
#undef lround
#define lround(x) __bun_cc_real(__bun_cc_like(x), lround)(x)
#undef nearbyint
#define nearbyint(x) __bun_cc_real(__bun_cc_like(x), nearbyint)(x)
#undef rint
#define rint(x) __bun_cc_real(__bun_cc_like(x), rint)(x)
#undef round
#define round(x) __bun_cc_real(__bun_cc_like(x), round)(x)
#undef tgamma
#define tgamma(x) __bun_cc_real(__bun_cc_like(x), tgamma)(x)
#undef trunc
#define trunc(x) __bun_cc_real(__bun_cc_like(x), trunc)(x)
#undef atan2
#define atan2(x, y) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), atan2)(x, y)
#undef copysign
#define copysign(x, y) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), copysign)(x, y)
#undef fdim
#define fdim(x, y) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), fdim)(x, y)
#undef fmax
#define fmax(x, y) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), fmax)(x, y)
#undef fmin
#define fmin(x, y) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), fmin)(x, y)
#undef fmod
#define fmod(x, y) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), fmod)(x, y)
#undef hypot
#define hypot(x, y) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), hypot)(x, y)
#undef nextafter
#define nextafter(x, y) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), nextafter)(x, y)
#undef remainder
#define remainder(x, y) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), remainder)(x, y)
#undef frexp
#define frexp(x, y) __bun_cc_real(__bun_cc_like(x), frexp)(x, y)
#undef ldexp
#define ldexp(x, y) __bun_cc_real(__bun_cc_like(x), ldexp)(x, y)
#undef nexttoward
#define nexttoward(x, y) __bun_cc_real(__bun_cc_like(x), nexttoward)(x, y)
#undef scalbln
#define scalbln(x, y) __bun_cc_real(__bun_cc_like(x), scalbln)(x, y)
#undef scalbn
#define scalbn(x, y) __bun_cc_real(__bun_cc_like(x), scalbn)(x, y)
#undef fma
#define fma(x, y, z) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y) + __bun_cc_like(z), fma)(x, y, z)
#undef remquo
#define remquo(x, y, z) __bun_cc_real(__bun_cc_like(x) + __bun_cc_like(y), remquo)(x, y, z)
#ifndef _WIN32
#undef carg
#define carg(x) __bun_cc_complex(__bun_cc_like(x), carg)(x)
#undef cimag
#define cimag(x) __bun_cc_complex(__bun_cc_like(x), cimag)(x)
#undef conj
#define conj(x) __bun_cc_complex(__bun_cc_like(x), conj)(x)
#undef cproj
#define cproj(x) __bun_cc_complex(__bun_cc_like(x), cproj)(x)
#undef creal
#define creal(x) __bun_cc_complex(__bun_cc_like(x), creal)(x)
#endif
#endif
