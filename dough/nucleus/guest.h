// What differs in a guest. A trap is an exception that nothing in it can catch.
#undef FN
#define FN static
#define TRAPPED(n) ((u64)(n) << 8 | 18)
#define IS_TRAP(x) (((x) & 0xFFFF0000000000FFull) == 18)
#define trap(n) ({ cx->exc = TRAPPED(n); goto thrown; })
#undef REQUIRE
#define REQUIRE(c) if (UNLIKELY(!(c))) trap(OUT_OF_BOUNDS)
#undef FITS
#define FITS(n, size) if (UNLIKELY((u64)(n) > (1ull << 32) / (size))) trap(TOO_LONG)
enum { RAISED, OUT_OF_BOUNDS, TOO_LONG, TOO_DEEP };
#define policy_mark(cx, at) mark_for(cx, at, 0)
#define policy_markInside(cx, at) mark_for(cx, at, 1)
#define any_is_int(x, lo, hi) (IS_I32(x) ? (i32)(x) >= (lo) && (i32)(x) <= (hi) : (x) != 0x8002000000000000ull && any_is_int(x, lo, hi))
#if SEES_FLOATS // JavaScript can put any bits in a Float64Array
#define box_f64(d) box_f64(purified(d))
#define rarely_box_f64(d) rarely_box_f64(purified(d))
#define PURE(d) purified(d)
#else
#define PURE(d) (d)
#endif
#define FINAL(x) (((u16*)(x))[3])
#define NEW_DECLARED(kind, size, header, clears) ({ u64* n_ = new_cell(cx, kind, size, 0, clears); n_[0] = (header), n_[1] = 0; (ptr)n_; })
struct Faced { struct Clo is; u64 face; };
#define P_faceOf(T, at, D, Z, x) ((void)cx, *(u64*)((char*)(x) + at))
#define P_setFace(T, at, D, Z, x, v) ({ u64* at_ = (u64*)((char*)(x) + at); if (IN_HEAP(x)) BEFORE_IN(x, at_, 8); *at_ = (v); (void)cx; })
#define P_given(i) ({ ptr s_ = cx->g.stack; REQUIRE((u64)(i) < FIXED_LEN(s_)); ((u64*)FIXED_DATA(s_))[i]; })
#undef P_typedNew // JavaScript tells empty ones apart
#undef P_typedStale
#define TYPED(T, K, n, zeroFrom) ({ FITS(n, sizeof(T)); (Sl){ new_buffer(cx, K, class_of(((n) ?: 1) * sizeof(T)), 0, zeroFrom), n }; })
#define P_typedNew(T, K, D, Z, n) TYPED(T, K, n, 0)
#define P_typedStale(T, K, D, Z, n) TYPED(T, K, n, ~0ull)
#define P_isAligned(a, size) (!((u64)a.p & ((size) - 1)))
#define P_viewAs(T, K, D, Z, a) ({ REQUIRE(P_isAligned(a, sizeof(T))); (Sl){ a.p, (u64)a.len / sizeof(T) }; })
#define P_bytesIn(T, K, D, Z, a) ((Sl){ a.p, a.len * sizeof(T) })
#define P_ownedAs(T, K, D, Z, a) P_viewAs(T, K, D, Z, a)
#define P_ownedBytes(T, K, D, Z, a) P_bytesIn(T, K, D, Z, a)
#define P_alsoOwned(a) (a)
#define P_raise(e) ({ G.raised = (e); trap(RAISED); })
#define P_fillSites() fill_sites(cx)
#define EXPLAIN(how) COLD void explain(Cx* cx) { u64 n = cx->exc >> 8, e = G.raised; cx->exc = G.raised = 0; \
    if (n != RAISED) e = how(cx, n, (Sl){ (ptr)traps[n], strlen(traps[n]) }); cx->exc = e ?: 10; }
#ifdef IN_BUN
ptr guest_links[IN_BUN];
int cpu_has;
static Cx* guest_cx;
static u8* guest_failed;
#define literals ((const ptr*)guest_links[0])
#define LINKED(name, at) __asm__(".text\n.globl " #name "\n" #name ": jmp *guest_links+" #at "(%rip)");
#define SLOT(i) ((u64*)FIXED_DATA(cx->g.stack))[(i) & 0x3FFFF]
#define IF_LOW_RETURN if (UNLIKELY(P_stackIsLow(0)) && (*guest_failed = 2)) return
#define IF_THROWN_TELL if (UNLIKELY(cx->exc)) SLOT(P_stackUsed(cx->g.stack)) = cx->exc, cx->exc = 0, *guest_failed = 1;
#define END_OF_GUEST ptr guest_link(ptr links, ptr cx, ptr failed) { \
    memcpy(guest_links, links, sizeof guest_links), guest_cx = cx, guest_failed = failed, cpu_has = *(int*)guest_links[1]; return (ptr)dough_guest; }
#else
#define END_OF_GUEST
#endif
//@offers: what some do first
#define IS_USUAL(o, c) (IS_JSArray(o) && Loose_ownShape(o) == Cache_own(c) && !JSArray_sparse(o))
#ifdef HAS_host_dataOf
INLINE u64 quick_dataOf(Cx* cx, ptr o, ptr c) {
    return IS_Loose(o) && Loose_ownShape(o) == Cache_own(c) && Cache_slot(c) < FIXED_LEN(Loose_slots(o)) ? ((u64*)FIXED_DATA(Loose_slots(o)))[Cache_slot(c)] : host_dataOf(cx, o, c); }
#define host_dataOf quick_dataOf
#endif
#ifdef HAS_host_cellOf
INLINE u64 quick_cellOf(Cx* cx, u64 v, bool mayBeUnderWay) { // No value of JavaScript has a class with such a number.
    u64 first = IS_CELL0(v) && IS_Loose(v) && FIXED_LEN(Loose_slots(v)) ? *(u64*)FIXED_DATA(Loose_slots(v)) : 0;
    return IS_CELL0(first) && CID(first) < 16 + 4096 ? first : host_cellOf(cx, v, mayBeUnderWay); }
#define host_cellOf quick_cellOf
#endif
#ifdef HAS_host_lengthIn
INLINE i32 quick_lengthIn(Cx* cx, ptr o, ptr c) { return IS_USUAL(o, c) ? JSArray_elems(o).len & 0x7FFFFFFF : host_lengthIn(cx, o, c); }
#define host_lengthIn quick_lengthIn
#endif
#ifdef HAS_host_isPlainList
INLINE bool quick_isPlainList(Cx* cx, ptr o, ptr c) { return IS_USUAL(o, c) || host_isPlainList(cx, o, c); }
#define host_isPlainList quick_isPlainList
#endif
#ifdef HAS_host_itemAt
INLINE u64 quick_itemAt(Cx* cx, ptr o, i64 i) { return IS_JSArray(o) && (u64)i < JSArray_elems(o).len ? ((u64*)JSArray_elems(o).p)[i] : host_itemAt(cx, o, i); }
#define host_itemAt quick_itemAt
#endif
