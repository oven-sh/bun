typedef unsigned long long word;
/* What builds the program does not know these. */
__attribute__((weak)) word __bun_cc_call_slowly(void* realm, word* frame);
__attribute__((weak)) word __bun_cc_value_of_result(void* realm, word* frame, word result);
__attribute__((weak)) _Bool __bun_cc_copy_short_text(word cell, char* into, word room);

#define TAG_OF_NUMBER 0xfffe000000000000ull
#define NULL_VALUE 2ull
#define FALSE_VALUE 6ull
#define UNDEFINED_VALUE 10ull
#define MOST_EXACT 9007199254740991ull
#define RARELY(it) __builtin_expect(!!(it), 0)
#define INLINE static inline __attribute__((always_inline))

union bits {
    word whole;
    double real;
};
INLINE double unbox(word value) { return (union bits) { value + TAG_OF_NUMBER }.real; }
INLINE word box(double real) { return (union bits) { .real = real }.whole - TAG_OF_NUMBER; }

#define BEGIN(entry, count)              \
    word entry(void* realm, word* frame) \
    {                                    \
        if (RARELY(count && (unsigned)frame[SLOT_OF_COUNT] <= count)) goto slowly;
#define END                                    \
    slowly:                                    \
    return __bun_cc_call_slowly(realm, frame); \
    }
#define TARGET (*(void**)(frame[SLOT_OF_CALLEE] + OFFSET_OF_TARGET))
#define TAKE(type, i)                         \
    word v##i = frame[SLOT_OF_ARGUMENTS + i]; \
    type a##i;

/* What does not fit becomes the least or the greatest value. */
#define INTEGER(i)                                                \
    TAKE(long long, i)                                            \
    if (RARELY(v##i < TAG_OF_NUMBER)) {                           \
        if (!(v##i & TAG_OF_NUMBER)) goto slowly;                 \
        a##i = unbox(v##i);                                       \
        if ((word)a##i - 0x7fffffffffffffffull <= 1) goto slowly; \
    } else                                                        \
        a##i = (int)v##i;
#define TRUTH(i)                       \
    TAKE(_Bool, i)                     \
    if ((v##i & ~1ull) == FALSE_VALUE) \
        a##i = v##i & 1;               \
    else if (v##i >= TAG_OF_NUMBER)    \
        a##i = (int)v##i;              \
    else                               \
        goto slowly;
#define REAL(i)                               \
    TAKE(double, i)                           \
    if (v##i >= TAG_OF_NUMBER)                \
        a##i = (int)v##i;                     \
    else if (RARELY(!(v##i & TAG_OF_NUMBER))) \
        goto slowly;                          \
    else                                      \
        a##i = unbox(v##i);
#define ADDRESS(i) ADDRESS_OR(i, goto slowly)
#define TEXT(i)        \
    char text##i[128]; \
    ADDRESS_OR(i, if (__bun_cc_copy_short_text(v##i, text##i, sizeof text##i)) a##i = (word)text##i; else goto slowly)
#define ADDRESS_OR(i, otherwise)                                                                   \
    TAKE(long long, i)                                                                             \
    if (!(v##i & (TAG_OF_NUMBER | NULL_VALUE))) {                                                  \
        if ((unsigned char)(((char*)v##i)[OFFSET_OF_TYPE] - FIRST_VIEW) <= LAST_VIEW - FIRST_VIEW) \
            a##i = *(long long*)(v##i + OFFSET_OF_VECTOR);                                         \
        else                                                                                       \
            otherwise;                                                                             \
    } else if (v##i >= TAG_OF_NUMBER)                                                              \
        a##i = (int)v##i;                                                                          \
    else if (v##i & TAG_OF_NUMBER)                                                                 \
        a##i = unbox(v##i);                                                                        \
    else if (v##i == NULL_VALUE || v##i == UNDEFINED_VALUE)                                        \
        a##i = 0;                                                                                  \
    else                                                                                           \
        goto slowly;

#define NOTHING(call) \
    call;             \
    return UNDEFINED_VALUE;
#define BOOLEAN(call) return FALSE_VALUE | (call != 0);
#define SMALL(call) return TAG_OF_NUMBER | (unsigned)(int)call;
#define NUMBER(call)      \
    double result = call; \
    return RARELY(result != result) ? 0x7ff8000000000000ull - TAG_OF_NUMBER : box(result);
#define SIGNED(call)                                                                                                 \
    long long result = call;                                                                                         \
    if (RARELY(result != (int)result))                                                                               \
        return result + MOST_EXACT <= 2 * MOST_EXACT ? box(result) : __bun_cc_value_of_result(realm, frame, result); \
    return TAG_OF_NUMBER | (unsigned)result;
#define UNSIGNED(call)                                                                                        \
    word result = call;                                                                                       \
    if (RARELY(result > 0x7fffffff))                                                                          \
        return result < MOST_EXACT ? box((long long)result) : __bun_cc_value_of_result(realm, frame, result); \
    return TAG_OF_NUMBER | result;
#define POINTER(call)                                                                \
    word result = (word)call;                                                        \
    if (RARELY(result - 1 >= MOST_EXACT))                                            \
        return result ? __bun_cc_value_of_result(realm, frame, result) : NULL_VALUE; \
    return box((long long)result);
#define STRING(call) return __bun_cc_value_of_result(realm, frame, (word)call);

/* The engine calls as System V does. */
#define FROM_SYSTEM_V(entry, inner)                                                                                                        \
    __asm__(".text; .p2align 4; .globl " #entry "; .seh_proc " #entry "; " #entry ": sub $40, %rsp; .seh_stackalloc 40; .seh_endprologue;" \
            "mov %rdi, %rcx; mov %rsi, %rdx; call " #inner "; add $40, %rsp; ret; .seh_endproc");
