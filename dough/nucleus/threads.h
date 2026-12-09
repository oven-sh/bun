// For code that runs while several threads share the heap: compiler/at-once.ts.
typedef UNALIGNED(u8) Loose1;
typedef UNALIGNED(u16) Loose2;
typedef UNALIGNED(u32) Loose4;
typedef UNALIGNED(u64) Loose8;
INLINE Sl take_Sl16(Sl16* p) { Two v = __take16(p); return (Sl){ (ptr)v[0], v[1] }; }
INLINE Vec take_Vec16(Vec16* p) { Two v = __take16(p); return (Vec){ (ptr)v[0], v[1], v[1] >> 32 }; }
INLINE void give_Sl16(Sl16* p, Sl v) { __give16(p, (Two){ (u64)v.p, v.len }); }
INLINE void give_Vec16(Vec16* p, Vec v) { __give16(p, (Two){ (u64)v.p, v.len | (u64)v.cap << 32 }); }

// The last word of a large union: the tag, whether somebody writes, and how often somebody has.
enum { TAGS = 0xFFFFF, IN_WORK = 0x100000 };
#define BETWEEN_TURNS(word, ...) { u64 turn_; do { turn_ = __take8(&word); FENCE(__ATOMIC_ACQUIRE); __VA_ARGS__ FENCE(__ATOMIC_ACQUIRE); } \
    while (UNLIKELY(turn_ & IN_WORK | turn_ ^ __take8(&word))); }
#define IN_TURN(word, tag, ...) { u64 turn_ = COUNT_OF(g_racing) ? next_turn(&word) : 0; __VA_ARGS__ __give8(&word, turn_ | tag & TAGS); }
INLINE u64 next_turn(u64* word) {
    u64 was;
    do was = __atomic_load_n(word, __ATOMIC_RELAXED) & ~(u64)IN_WORK;
    while (UNLIKELY(!__atomic_compare_exchange_n(word, &was, was | IN_WORK, 0, __ATOMIC_ACQUIRE, __ATOMIC_RELAXED)));
    BY_MACHINE(, FENCE(__ATOMIC_RELEASE));
    return was + 2 * IN_WORK & ~(u64)TAGS;
}

#define IN_PIECES(T) static void move_##T(T* to, T* from, u64 n) { if (COUNT_OF(g_racing)) move_in_pieces((char*)to, (char*)from, n * sizeof(T), _Alignof(T)); else memmove(to, from, n * sizeof(T)); } \
    static void clear_##T(T* p, u64 n) { if (_Alignof(T) < 16) zero((char*)p, n * sizeof(T)); else for (u64 i = 0; i < n * sizeof(T); i += 16) __give16((char*)p + i, (Two){ 0 }); }
#define ONE_BY_ONE(T, ...) static void move_##T(T* to, T* from, u64 n) { if (!COUNT_OF(g_racing)) memmove(to, from, n * sizeof(T)); \
        else EITHER_WAY(to, from, n * sizeof(T), sizeof(T), give_##T((T*)((char*)to + i), take_##T((T*)((char*)from + i)));) } \
    static void clear_##T(T* p, u64 n) { for (u64 k = 0; k < n; k++) { __VA_ARGS__ } }

#define R_BOX_NEW(T, kind, Z, ...) ({ T in = __VA_ARGS__, *box = any_buffer(cx, kind, class_of(sizeof(T)), Z, Z && sizeof(T) <= 8 ? sizeof(T) : ~0ull); give_##T(box, in); (ptr)box; })
#define R_PIN_NEW(T, make, kind, size, ...) ({ T in = __VA_ARGS__, *cell = make(cx, kind, size, 0, false); give_##T(cell, in); (ptr)cell; })
// The array whose header is at `a` is looked at, or changed, in the variable `h`.
#define HEADER(h, a, ...) ({ Vec h = take_Vec16(a); __VA_ARGS__; })
#define NEW_HEADER(h, a, ...) ({ Vec h = take_Vec16(a); ptr p##h = h.p; __VA_ARGS__; if (h.p != p##h) NEWS((ptr*)(a), h.p); give_Vec16(a, h); })
#define NEW_HEADER_AND(h, a, ...) ({ Vec h = take_Vec16(a); __auto_type r##h = __VA_ARGS__; give_Vec16(a, h); r##h; })

// The primitives for elements of which not all bits will do. The header of an array is in a variable.
INLINE void before_by(char* p, char* from, u64 n) { COUNT_OF(g_racing) ? much_news(p, from, n) : before(p, n); }
#define R_MOVE(T, Z, to, from, n) ({ T* to_ = (to); if (Z) before_by((ptr)to_, (ptr)(from), (n) * sizeof(T)); move_##T(to_, from, n); })
#define R_CLEAR(T, Z, e, n) if (Z) before_by((ptr)(e), NO_NEWS, (n) * sizeof(T)), clear_##T(e, n)
#define R_GROW(T, K, Z, a, need, fills) ({ if (!touchy_##T) GROW(T, K, Z, a, need, fills); \
    else { Sl g_ = vec_grown(cx, V(a)->p, V(a)->len, V(a)->cap, need, K | Z << 16 | fills << 17 | sizeof(T) << 32); *V(a) = (Vec){ g_.p, V(a)->len, g_.len }; } })
#define R_ROOM(T, K, Z, a, n, fills) if (UNLIKELY((u64)V(a)->len + (n) > V(a)->cap)) R_GROW(T, K, Z, a, (u64)V(a)->len + (n), fills)
#define R_vecPush(T, K, D, Z, a, v) ({ u32 n_ = V(a)->len; if (UNLIKELY(n_ == V(a)->cap)) R_GROW(T, K, Z, a, n_ ? n_ + 1ull : 4, 0); T* e_ = (T*)V(a)->p + n_; V(a)->len = n_ + 1; if (Z) NEWS(e_, v); give_##T(e_, v); })
#define R_vecNext(T, K, D, Z, a, v) give_##T((T*)V(a)->p + V(a)->len++, v)
#define R_vecPop(T, K, D, Z, a) ({ REQUIRE(V(a)->len); T* e_ = (T*)V(a)->p + --V(a)->len; T v_ = take_##T(e_); if (Z) ABOUT_OLD(e_), blank_##T(e_); v_; })
#define R_vecReserve(T, K, D, Z, a, n) ({ R_ROOM(T, K, Z, a, (u64)(n), 0); (void)0; })
#define R_vecTruncate(T, K, D, Z, a, n) ({ u32 n_ = V(a)->len; REQUIRE((u64)(n) <= n_); T* e_ = V(a)->p; V(a)->len = (n); \
    for (u32 i_ = (n); i_ < n_ && !COUNT_OF(g_racing); i_++) D(cx, &e_[i_]); R_CLEAR(T, Z && (n) < n_, e_ + (n), n_ - (n)); (void)0; })
#define R_vecSwap(T, K, D, Z, a, i, j) ({ REQUIRE((u64)(i) < V(a)->len && (u64)(j) < V(a)->len); T* e_ = V(a)->p; if (Z) ABOUT_OLD(e_ + (i)), ABOUT_OLD(e_ + (j)); \
    T t_ = take_##T(e_ + (i)); give_##T(e_ + (i), take_##T(e_ + (j))); give_##T(e_ + (j), t_); })
#define R_vecInsert(T, K, D, Z, a, i, v) ({ u32 n_ = V(a)->len; REQUIRE((u64)(i) <= n_); R_ROOM(T, K, Z, a, 1, 1); T* e_ = (T*)V(a)->p + (i); V(a)->len = n_ + 1; \
    R_MOVE(T, Z, e_ + 1, e_, n_ - (i)); if (Z) NEWS(e_, v); give_##T(e_, v); })
#define R_vecRemove(T, K, D, Z, a, i) ({ REQUIRE((u64)(i) < V(a)->len); T* e_ = (T*)V(a)->p + (i); u32 n_ = --V(a)->len - (i); T v_ = take_##T(e_); \
    R_MOVE(T, Z, e_, e_ + 1, n_); R_CLEAR(T, Z, e_ + n_, 1); v_; })
#define R_vecDrain(T, K, D, Z, a, i, n) ({ Vec r_ = { 0 }; if (n) R_GROW(T, K, Z, (u16*)&r_, n, 1); REQUIRE((u64)(i) <= V(a)->len && (u64)(n) <= V(a)->len - (i)); \
    if (n) { T* e_ = (T*)V(a)->p + (i); u32 n_ = (V(a)->len -= (n)) - (i); R_MOVE(T, 0, r_.p, e_, n); r_.len = (n); R_MOVE(T, Z, e_, e_ + (n), n_); R_CLEAR(T, Z, e_ + n_, n); } r_; })
#define R_vecInsertAll(T, K, D, Z, a, i, b) ({ u32 n_ = V(a)->len; REQUIRE((u64)(i) <= n_); if (b.len) { R_ROOM(T, K, Z, a, b.len, 1); T* e_ = (T*)V(a)->p + (i); V(a)->len = n_ + b.len; \
    R_MOVE(T, Z, e_ + b.len, e_, n_ - (i)); R_MOVE(T, Z, e_, b.p, b.len); } BUF_FREE(b.p); (void)0; })
#define R_vecAppendCopies(T, K, D, Z, a, b, i, n) ({ REQUIRE((u64)(i) <= V(b)->len && (u64)(n) <= V(b)->len - (i)); \
    if (n) { R_ROOM(T, K, Z, a, (u64)(n), 1); R_MOVE(T, Z, (T*)V(a)->p + V(a)->len, (T*)V(b)->p + (i), n); V(a)->len += (n); } (void)0; })
#define R_vecMove(T, K, D, Z, a, to, from, n) ({ REQUIRE((u64)(to) <= V(a)->len && (u64)(n) <= V(a)->len - (to) && (u64)(from) <= V(a)->len && (u64)(n) <= V(a)->len - (from)); \
    R_MOVE(T, Z, (T*)V(a)->p + (to), (T*)V(a)->p + (from), n); })
#define R_vecPut(T, K, D, Z, a, i, v) ({ REQUIRE((u64)(i) < V(a)->cap); T* e_ = (T*)V(a)->p + (i); if (Z) NEWS(e_, v); give_##T(e_, v); })
#define R_typedCopy(T, K, D, Z, a, at, b) ({ REQUIRE((u64)(at) <= (u64)a.len && (u64)b.len <= (u64)(a.len - (at))); R_MOVE(T, Z, (T*)a.p + (at), b.p, b.len); })
#define R_typedLarger(T, K, D, Z, a, n, v) ({ u64 n_ = (n) > a.len ? (n) : a.len; Sl g_ = vec_grown(cx, 0, 0, 0, n_ + !n_, K | Z << 16 | 1 << 17 | sizeof(T) << 32); \
    move_##T(g_.p, a.p, a.len); for (i64 i_ = a.len; i_ < g_.len; i_++) give_##T((T*)g_.p + i_, v); g_; })
#define R_LARGER_AT(at, T, K, D, Z, a, n, v) ((u64)a.len > (n) ? R_typedLarger(T, K, D, Z, a, n, v) : \
    ({ T *p_ = (ptr)(at), v_ = v; for (i64 i_ = 0; i_ < (n); i_++) p_[i_] = i_ < a.len ? take_##T((T*)a.p + i_) : v_; (Sl){ p_, n }; }))
#define R_typedWider(T, K, D, Z, a, n) ({ u64 n_ = (n) > a.len ? (n) : a.len; FITS(n_, sizeof(T)); Sl g_ = vec_grown(cx, 0, Z || n_ <= 256 ? 0 : a.len /* it is only counted */, 0, n_ + !n_, K | Z << 16 | Z << 17 | sizeof(T) << 32); \
    move_##T(g_.p, a.p, a.len); if (Z) clear_##T((T*)g_.p + a.len, g_.len - a.len); g_; })
#define R_typedMoved(T, K, D, Z, a, n) ({ Sl m_ = R_typedWider(T, K, D, Z, a, n); R_CLEAR(T, Z, (T*)a.p, a.len); m_; })
#define R_fixedCopy(T, K, D, Z, a, at, b, from, n) ({ REQUIRE((u64)(at) <= FIXED_LEN(a) && (u64)(n) <= FIXED_LEN(a) - (at) && (u64)(from) <= FIXED_LEN(b) && (u64)(n) <= FIXED_LEN(b) - (from)); \
    R_MOVE(T, Z, (T*)FIXED_DATA(a) + (at), (T*)FIXED_DATA(b) + (from), n); })
#define R_fixedLoad(T, K, D, Z, a, b, from) ({ u64 n_ = __take4(&FIXED_LEN(a)); REQUIRE((u64)(from) <= V(b)->len && n_ <= V(b)->len - (from)); \
    R_MOVE(T, Z, (T*)FIXED_DATA(a), (T*)V(b)->p + (from), n_); })

// Any element of up to eight bytes is a value of its type, or else these are only for integers.
#define ATOMIC(T, a, i) ({ REQUIRE((u64)(i) < (u64)a.len); (T*)a.p + (i); })
#define P_typedLoadNow(T, K, D, Z, a, i) ((void)cx, __atomic_load_n(ATOMIC(T, a, i), __ATOMIC_SEQ_CST))
#define P_typedPeekNow(T, K, D, Z, a, i) ((void)cx, __atomic_load_n(ATOMIC(T, a, i), __ATOMIC_RELAXED))
#define P_typedStoreNow(T, K, D, Z, a, i, v) ({ T* e_ = ATOMIC(T, a, i); if (Z) NEWS(e_, v); __atomic_store_n(e_, v, __ATOMIC_RELEASE); (void)cx; })
#define P_typedExchangeNow(T, K, D, Z, a, i, v) ({ T* e_ = ATOMIC(T, a, i); if (Z) NEWS(e_, v); (void)cx; __atomic_exchange_n(e_, v, __ATOMIC_SEQ_CST); })
#define P_typedReplaceNow(T, K, D, Z, a, i, old, v) ({ T *e_ = ATOMIC(T, a, i), o_ = old; if (Z) NEWS(e_, v); (void)cx; __atomic_compare_exchange_n(e_, &o_, v, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST); o_; })
#define P_typedAddNow(T, K, D, Z, a, i, v) ((void)cx, __atomic_fetch_add(ATOMIC(T, a, i), v, __ATOMIC_SEQ_CST))
#define P_typedSubNow(T, K, D, Z, a, i, v) ((void)cx, __atomic_fetch_sub(ATOMIC(T, a, i), v, __ATOMIC_SEQ_CST))
#define P_typedAndNow(T, K, D, Z, a, i, v) ((void)cx, __atomic_fetch_and(ATOMIC(T, a, i), v, __ATOMIC_SEQ_CST))
#define P_typedOrNow(T, K, D, Z, a, i, v) ((void)cx, __atomic_fetch_or(ATOMIC(T, a, i), v, __ATOMIC_SEQ_CST))
#define P_typedXorNow(T, K, D, Z, a, i, v) ((void)cx, __atomic_fetch_xor(ATOMIC(T, a, i), v, __ATOMIC_SEQ_CST))
