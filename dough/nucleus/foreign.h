// For lib/dough-foreign.ts, which only engine/host/ffi.ts and engine/host/napi/ may import. Nothing holds once a script has used it: README.md, "Foreign code".
//@types
FN u64 call_foreign(Cx* cx, u64 at, const u64* w, u32 how), foreign_place(Cx* cx, u32 which);
#define P_mayBeForeign() ((void)cx, !g_isConfined && !g_image)
#define FOREIGN() ({ NOTE(); g_hasActed = true; INSIST(P_mayBeForeign() && !cx->task); })
#define STILL_FOREIGN() INSIST(cx->isOpen) // by `foreign_place`
#define P_foreignPlace(which) ({ FOREIGN(); foreign_place(cx, which); })
#define P_callForeign(at, words, how) ({ FOREIGN(); REQUIRE(words.len >= 46); call_foreign(cx, at, words.p, how); })
#define P_callQuickly(at, a, b, c, d) ({ STILL_FOREIGN(); u64 r_; AT_ONCE(r_ = ((u64 (*)(u64, u64, u64, u64))(at))(a, b, c, d)); r_; })
// What is called leaves `holds` as it is.
#define BRIEFLY(e) ({ u32 holds_ = cx->holds; cx->holds = holds_ + 1; __asm__ volatile("" ::: "memory"); e; __asm__ volatile("" ::: "memory"); cx->holds = holds_; \
    if (UNLIKELY(FOUND(cx->mustEnd)) && !holds_) siglongjmp(cx->leave, 1); })
#define P_callWords(at, a, b, c, d) ({ STILL_FOREIGN(); u64 r_; BRIEFLY(r_ = ((u64 (*)(u64, u64, u64, u64))(at))(a, b, c, d)); r_; })
#define P_callReals(at, a, b) ({ STILL_FOREIGN(); f64 r_; BRIEFLY(r_ = ((f64 (*)(f64, f64))(at))(f64_of(a), f64_of(b))); bits_of(r_); })
#define P_linger(bell) ({ FOREIGN(); HOLD(cx); cx->lingers = (bell) + 1; (void)0; })
#define P_foreignView(at, n) ({ STILL_FOREIGN(); (Sl){ (ptr)(at), n }; })
#define P_foreignBytes(at, n) P_foreignView(at, n)
#define P_forgetForeign(a) ((void)cx, (void)a)
//@program
// 6 words for integer registers, 8 for those of floats and 32 for the stack, of which arm64 takes two into registers. A function does not mind arguments that it has not asked for.
#define AS_FLOATS(w) f64_of(w[0]), f64_of(w[1]), f64_of(w[2]), f64_of(w[3]), f64_of(w[4]), f64_of(w[5]), f64_of(w[6]), f64_of(w[7])
#define EIGHT(w) (w)[0], (w)[1], (w)[2], (w)[3], (w)[4], (w)[5], (w)[6], (w)[7]
#define CALL_AS(T, ...) (how & 2 ? ((T (*)(u64, ...))at)(__VA_ARGS__, EIGHT(w + 14), EIGHT(w + 22), EIGHT(w + 30), EIGHT(w + 38)) : ((T (*)(u64, ...))at)(__VA_ARGS__))
FN u64 call_foreign(Cx* cx, u64 at, const u64* w, u32 how) {
    u64 result;
    AT_ONCE(result = how & 1 ? bits_of(CALL_AS(f64, w[0], w[1], w[2], w[3], w[4], w[5], AS_FLOATS((w + 6)))) : CALL_AS(u64, w[0], w[1], w[2], w[3], w[4], w[5], AS_FLOATS((w + 6))));
    return result;
}
// Where the code of a callback leads. `who` has its number and, from bit 32 on, how many words it finds on the stack.
static u64 called_back(u64 who, u64* registers, u64* stack, Cx* cx) {
    INSIST(cx == g_self);
    u32 holds = cx->holds;
    cx->holds = !!cx->lingers;
    u64 result = foreign_answer(cx, who, (u64)registers, (u64)stack);
    cx->holds = holds;
    INSIST(!cx->exc);
    return result;
}
// On any thread. The box has the latest call, which begins with the one before, and the number of a descriptor.
static u64 called_for_later(u64 who, u64* registers, u64* stack, u64* box) {
    u64 *call = malloc(48 * 8), one = 1;
    INSIST(call && who >> 32 <= 32);
    call[1] = who;
    memcpy(call + 2, registers, 14 * 8);
    memcpy(call + 16, stack, (who >> 32) * 8);
    call[0] = __atomic_load_n(box, __ATOMIC_RELAXED);
    while (!__atomic_compare_exchange_n(box, call, (u64)call, 0, __ATOMIC_RELEASE, __ATOMIC_RELAXED)) {}
    SYS(1 /* write */, box[1], &one, 8);
    return 0;
}
// Where the names lead that addons call. Those below 512, and all that do not come from the stack of an isolate, are for code that says "use no context".
static _Alignas(64) u64 g_nobody[__builtin_offsetof(Cx, slots) / 8];
#define IS_AT_HOME(cx, at) (cx && (u64)cx->stackHigh - (u64)(at) < cx->stackSize)
static u64 called_by_name(u64 who, u64 registers, u64 common) {
    Cx* cx = g_self;
    return who >= 512 && IS_AT_HOME(cx, registers) ? foreign_named(cx, who, registers) : foreign_anywhere((Cx*)g_nobody, who, registers, common);
}
// The registers are as the addon has left them. `rest` has the pointer to the stack and, from bit 48 on, the number.
static u64 called_directly(u64 a, u64 b, u64 c, u64 d, u64 e, u64 f, f64 x, f64 rest) {
    Cx* cx = g_self;
    return IS_AT_HOME(cx, bits_of(rest) << 16 >> 16) ? foreign_direct(cx, a, b, c, d, e, f, x, rest) : foreign_anywhere((Cx*)g_nobody, bits_of(rest) >> 48, (u64)(u64[]){ a, b, c }, 0);
}
FN u64 foreign_place(Cx* cx, u32 which) {
    cx->isOpen = ((Cx*)g_nobody)->isOpen = 1, ((Cx*)g_nobody)->unmarked = (Cx*)g_nobody;
    return ((u64[]){ (u64)dlsym, (u64)called_back, (u64)called_for_later, (u64)cx, (u64)called_by_name, (u64)called_directly })[which];
}
