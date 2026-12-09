// For -fsanitize=thread -DTSAN='"nucleus/tsan.h"', which wants the heap elsewhere. A collector may find a card or an address while another thread writes it.
#undef HEAP
#undef MAPPED
#undef CARD
#undef BEFORE_IN
#undef PUT
#undef PUT_IN
#undef FOUND
#define HEAP ((char*)(1ull << 40))
#define MAPPED (HEAP_SIZE / 2)
#define CARD(p) (*(u8*)(LOW + (((u64)(p) - (u64)HEAP) >> 9 & (LOW - 1))))
#define BEFORE_IN(key, p, n) ((void)((u64)(key) >> 41 || __atomic_load_n(&CARD(key), __ATOMIC_RELAXED) == 1 || (__atomic_store_n(&CARD(key), dirty(key, p, n), __ATOMIC_RELAXED), 0)))
#define PUT(T, place, ...) { T *at_ = &place, v_ = __VA_ARGS__; ABOUT(at_); if (sizeof v_ == 8) __atomic_store_n((u64*)at_, *(u64*)&v_, __ATOMIC_RELAXED); else *at_ = v_; }
#define PUT_IN(object, ...) PUT(__VA_ARGS__)
#define FOUND(e) __atomic_load_n(&(e), __ATOMIC_RELAXED)
