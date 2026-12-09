// With DOUGH_AUDIT set, the compiler has programs call these wherever they take something for granted. Not part of a normal build.
FN void unsafe(const char* what, int where);
FN void audit_element(char* data, i64 i, u64 elem, u64 length, i32 kind, int where);
FN void audit_class(ptr p, u32 lo, u32 hi, int where);
FN void audit_size(ptr p, u64 size, int where), audit_put(ptr p, int where);
FN void audit_vec(Vec* v, u64 elem, u32 kind, int where);
FN void audit_kept(ptr at, u64 word, int where);
#define NOT_ON_STACK(e) audit_kept(at, (u64)(e), where)
FN void audit_whose(ptr p, bool isApart, int where);
static bool audit_blank(const void* p, u64 size) { return !*(const char*)p && !memcmp(p, (const char*)p + 1, size - 1); }
// An object on the stack is spoilt when its call ends, and when the next is made in its place.
struct Rooms { char* at; u64 size, turn; };
static void audit_gone(struct Rooms* r) { memset(r->at, 0xdd, 2 * r->size); __asm__ volatile("" : : "r"(r->at) : "memory"); }
static char* audit_again(char* at, struct Rooms* r, u64 size) { audit_gone(r); return at + (r->turn ^= 1) * size; }
#define ROOMS(n, size) char n[2 * size] __attribute__((aligned(16))); struct Rooms t##n __attribute__((cleanup(audit_gone))) = { n, size, 0 };
#undef LOAD
#undef STORE
#define LOAD(T, s, i) ({ T v_; audit_element(s.p, i, 1, s.len, -1, 0); audit_element(s.p, (i) + sizeof(T) - 1, 1, s.len, -1, 0); memcpy(&v_, (char*)s.p + (i), sizeof(T)); v_; })
#define STORE(T, s, i, v) ({ T v_ = (v); audit_element(s.p, i, 1, s.len, -1, 0); audit_element(s.p, (i) + sizeof(T) - 1, 1, s.len, -1, 0); memcpy((char*)s.p + (i), &v_, sizeof(T)); (void)0; })
#undef SPAN
#define SPAN(s, i, n, size) ({ if (n) audit_element(s.p, i, size, s.len, -1, 0), audit_element(s.p, (i) + (n) - 1, size, s.len, -1, 0); (char*)s.p + (i) * (size); })
// The collector is not let in where compiler/barriers.ts takes it to be out.
#define OPEN(f, ...) ((void)sizeof(char[calm || sealed ? -1 : 1]), f(__VA_ARGS__))
#define new_cell(...) OPEN(new_cell, __VA_ARGS__)
#define any_cell(...) OPEN(any_cell, __VA_ARGS__)
#define new_sized(...) OPEN(new_sized, __VA_ARGS__)
#define new_tail(...) OPEN(new_tail, __VA_ARGS__)
#define new_buffer(...) OPEN(new_buffer, __VA_ARGS__)
#define any_buffer(...) OPEN(any_buffer, __VA_ARGS__)
#define vec_grown(...) OPEN(vec_grown, __VA_ARGS__)
#define wider(...) OPEN(wider, __VA_ARGS__)
FN bool audit_calm(void);
#undef IS_MARKING
#define IS_MARKING (calm ? audit_calm() : cx->isMarking)
#undef IS_CALM
#define IS_CALM (calm ? !audit_calm() : !(cx->isMarking | cx->isCopy))
#undef BEFORE_IN
#define BEFORE_IN(key, p, n) ((void)(calm ? CARD(key) = !audit_calm() : CARD(key) != 1 && (CARD(key) = dirty(key, p, n))))
//@definitions
FN void unsafe(const char* what, int where) {
    fprintf(stderr, "UNSAFE %s: " TRAP_FORM "\n", what, TRAP_PARTS(where));
    abort();
}
FN bool audit_calm(void) { return g_self->isMarking && (unsafe("it is not calm", 0), 1); }
static bool in_heap(ptr p) { return (u64)p - (u64)HEAP < HEAP_SIZE; }
static struct Meta* cell_of(char* p, char** start) {
    struct Meta* m = META_OF(p);
    if (!m->units) (void)*(volatile char*)p; // it faults if it has been forsaken
    while (!m->units && m > META) m--;
    char* span = HEAP + START_OF((u64)(m - m->back - META));
    *start = m->units ? span + (p - span) / (m->units * 16ull) * (m->units * 16ull) : 0;
    return m;
}
FN void audit_element(char* data, i64 i, u64 elem, u64 length, i32 kind, int where) {
    char *start, *at = data + i * elem;
    if (i < 0) unsafe("negative index", where);
    if ((u64)data < LOW) {
        if ((u64)at >= LOW) unsafe("far from null", where);
    } else if (!in_heap(data)) {
        if ((u64)i >= length) unsafe("outside of static data", where);
    } else {
        struct Meta* m = cell_of(data, &start);
        if (at + elem > start + m->units * 16ull) unsafe("outside of the cell", where);
        if (kind >= 0 && (m->dir / CLASSES != kind || (data - start) % elem)) unsafe("buffer of another kind", where);
        audit_whose(data, false, where);
    }
}
FN void audit_class(ptr p, u32 lo, u32 hi, int where) {
    char* start;
    if ((u64)p < LOW) return;
    if ((u64)p >> 47 || (u64)p & 3) unsafe("not an address", where);
    if (in_heap(p) && (kinds[cell_of(p, &start)->dir / CLASSES].cid != AT_MOST(CID(p), 32768) || start != p)) unsafe("not a cell of its class", where);
    if (CID(p) < lo || CID(p) > hi) unsafe("another class", where);
    audit_whose(p, false, where);
}
FN __attribute__((noinline)) void audit_kept(ptr at, u64 word, int where) {
    u64 low = (u64)__builtin_frame_address(0), used = (u64)g_self->stackHigh - low;
    if (word - low < used && (u64)at - low >= used) unsafe("an address on the stack is kept", where);
}
FN void audit_whose(ptr p, bool isApart, int where) {
    if (!THREADS || !in_heap(p)) return;
    char* start;
    struct Meta* m = cell_of(p, &start);
    if (!g_racing || !g_self->isTogether) isApart = false;
    if (!IS_PRIVATE(m->dir)) { if (isApart) unsafe("taken for private, and of a kind that is shared", where); }
    else if (STAMPS[START_OF((u64)(m - m->back - META)) / 1024] != g_self->stamp && (isApart || !visited[m->dir / CLASSES])) unsafe("it is for another thread", where);
}
FN void audit_size(ptr p, u64 size, int where) {
    char* start;
    if ((u64)p >= LOW && (!in_heap(p) || cell_of(p, &start)->units * 16ull < size || start != p)) unsafe("no room for the field", where);
}
static bool in_tables(Cx* cx, char* p) { return cx && p > (char*)cx->held && p < cx->tables; }
FN __attribute__((noinline)) void audit_put(ptr p, int where) {
    bool isOnStack = (char*)p > (char*)__builtin_frame_address(0) && (char*)p < g_self->stackHigh;
    if ((u64)p >= LOW && !in_heap(p) && !isOnStack && !in_tables(g_self, p) && !in_tables(g_self->home, p) && !in_tables(g_crew.parent, p)) unsafe("it does not last", where);
}
FN void audit_vec(Vec* v, u64 elem, u32 kind, int where) {
    char* start;
    if ((u64)v < LOW) return;
    Two once;
    if (!((u64)v % 16)) once = __take16(v), v = (ptr)&once;
    if (v->len > v->cap || (!v->p && v->cap)) unsafe("length beyond capacity", where);
    if (!v->p) return;
    if ((char*)v->p > (char*)__builtin_frame_address(0) && (char*)v->p < g_self->stackHigh) return; // A literal
    if (!in_heap(v->p)) unsafe("buffer outside of the heap", where);
    struct Meta* m = cell_of(v->p, &start);
    if (IS_LODGED(v->p)) return (char*)v->p != start + kinds[m->dir / CLASSES].lodge || (char*)v->p + v->cap * elem != start + m->units * 16ull ? unsafe("lodged elsewhere", where) : (void)0;
    if (m->dir / CLASSES != kind || start != v->p || v->cap * elem > m->units * 16ull) unsafe("capacity beyond the cell", where);
    // If the collector is wrong, another array may have the buffer too, and what it has put there is valid. So may another thread.
    static int isWrong = -1;
    if (isWrong < 0) isWrong = getenv("DOUGH_GC_SABOTAGE") || getenv("DOUGH_GC_SABOTAGE_COPIES");
    for (u64 i = v->len * elem; !HAS_TASKS && !isWrong && refers(kind) && !kinds[kind].hasTurns && (kinds[kind].isPrivate || !FOUND(g_parted) && !g_hasStarted) && i < m->units * 16ull && i < (v->len + 8) * elem; i++) if (((char*)v->p)[i]) unsafe("something past the end", where);
}
