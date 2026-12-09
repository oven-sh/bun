// What differs in the host for Bun: runtime/bun. The addresses come from bridge.ts, which is trusted like this file.
#define BUN
#define HEAP_END (1ull << 32) // as long as a buffer of JavaScript can be
// Bun's collector takes the buffer by which bridge.ts sees the heap for memory in use. So that begins at SMALL, and is made longer when it has to be.
#define DENSE (SMALL + (6ull << 20))
#define UNUSED SMALL
#define GRANTED(end) if (UNLIKELY((end) > bun_end)) see_up_to(end)
//@types
#include <node_api.h>
_Static_assert(UNUSED == 768 << 20, "as in asks.ts");
static u64 bun_end = DENSE + (6ull << 20);
static void see_up_to(u64 end);
static i32 ask_bun(i32 what);
static i32 admit(const struct Guest* g);
#define P_askBun(what) ((void)cx, ask_bun(what))
#define P_bytesAt(at, n) ((void)cx, (Sl){ (ptr)(u64)(at), n })
#define P_admitAt(at) ((void)cx, admit((ptr)(u64)(at)))
//@program
static napi_env bun_env;
static napi_value bun_asked;
static Cx* bun_cx;
static u8 freed[1 << 22];
static napi_value functions[1 << 20];
ptr bun_stack(Cx* cx) { return *(ptr*)&cx->g; } // it comes first
void bun_note(u32 number, napi_value f) { if (number < 1 << 20) functions[number] = IS_CELL((u64)f) ? f : 0; }
// Both sides have the same words for what is no address. So 0 calls a function with such arguments without bridge.ts, which only hears of a result that is one (1), or thrown (2).
static i32 ask_bun(i32 what) {
    napi_value given[] = { (napi_value)BOX_I32(what), (napi_value)10 }, result;
    if (!(what & 255)) {
        u64 *at = (u64*)FIXED_DATA(bun_stack(bun_cx)) + (what >> 8 & 0x3FFFF), count = (what >> 26) - 1;
        INSIST((what >> 8 & 0x3FFFF) < 0x3FFF0 && count < 5 && (u32)*at < 1 << 20 && functions[(u32)*at]);
        for (u64 i = 1; i <= count; i++) INSIST(!IS_CELL(at[i]));
        bool returns = napi_call_function(bun_env, (napi_value)10, functions[(u32)*at], count, (napi_value*)at + 1, &given[1]) == napi_ok;
        if (returns && !IS_CELL((u64)given[1])) return *at = IS_I32((u64)given[1]) ? BOX_I32((u64)given[1]) : !IS_NUM((u64)given[1]) ? (u64)given[1] : box_f64(unbox_f64((u64)given[1])), 0;
        if (!returns) napi_get_and_clear_last_exception(bun_env, &given[1]);
        given[0] = (napi_value)BOX_I32(what + 2 - returns);
    }
    if (napi_call_function(bun_env, (napi_value)10, bun_asked, 2, given, &result) == napi_ok) return (i32)(u64)result;
    napi_get_and_clear_last_exception(bun_env, &result);
    return -1;
}
// JavaScript takes up to 5 MB of the stack. What native code asks of it has to fit in there.
ptr bun_start(napi_env env, napi_value asked) {
    pthread_attr_t about;
    ptr low;
    size_t size;
    INSIST(!bun_cx && !pthread_getattr_np(pthread_self(), &about) && !pthread_attr_getstack(&about, &low, &size) && size >= 2 << 20);
    g_argv = (char*[]){ 0 };
    INSIST(prepare(false));
    Cx* cx = g_self = bun_cx = new_context(0);
    cx->stackHigh = (char*)low + (cx->stackSize = size);
    cx->stackAsked = cx->stackLow = cx->stackHigh - (size < 5 << 20 ? size : 5 << 20) + (1 << 19);
    bun_env = env, bun_asked = asked;
    dough_main(cx);
    return cx;
}
f64 bun_seen(void) { return bun_end - SMALL; }
static void see_up_to(u64 end) {
    while (bun_end < end) bun_end = bun_end < HEAP_END / 2 ? bun_end * 2 - SMALL : HEAP_END;
    INSIST(!ask_bun(255));
}
bool bun_is_low(void) { return (char*)__builtin_frame_address(0) < bun_cx->stackLow; }
// To pass an object takes long. So bridge.ts puts it in the first property of another, which follows two words. An object begins with the number of its structure.
static const u64* held;
bool bun_hold(napi_value holder) { return *(held = (u64*)holder + 2) == BOX_I32(1234567); }
u32 bun_structure(void) { return IS_CELL(*held) ? *(u32*)*held : 0; }
u8 bun_freed(u32 number, u8 then) { u8 *at = freed + (number & (sizeof freed - 1)), was = *at; return *at = then, was; }
static void when_freed(ptr bytes, ptr number) { freed[(u64)number & (sizeof freed - 1)] = 1; }
ptr bun_when_freed(void) { return when_freed; }
