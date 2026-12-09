// Memory. Every object is in the low 4 GB, so a stored reference takes 32 bits.

#define IMAGE 0x10000000ul
#define STACK_BOTTOM 0x1c000000ul
#define HEAP 0x20000000ul
#define HEAP_END 0xffff0000ul
#define PAGE_SHIFT 15
#define PAGE (1ul << PAGE_SHIFT)
#define FIRST_PAGE (HEAP >> PAGE_SHIFT)
#define PAGE_LIMIT (HEAP_END >> PAGE_SHIFT)
#define MAX_SMALL 8192
#define BINS 48

// A header is [immortal:1][count][mark:1][tag]. A count that overflows makes the object immortal.
typedef struct Header { i32 bits; } Header;
#define HEADER(p) (((Header*)(p))->bits)
#define MARK (1 << TAG_BITS)
#define ONE (MARK << 1)
#define IMMORTAL INT32_MIN
#define TAG(p) (HEADER(p) & (MARK - 1))

static void free_any(P, int depth);
static void clear_any(P);
INLINE void visit_children(P, void visit(P));

INLINE void check_alive(V v) {
  if (CHECKING && V_is_ref(v) && !HEADER(v)) die("use after free");
}
INLINE void retain(P p) {
  check_alive(P_V(p));
  if (HEADER(p) >= 0) HEADER(p) += ONE;
}
// Returns whether that was the last reference.
INLINE B unref(P p) {
  check_alive(P_V(p));
  i32 header = HEADER(p);
  if (header < 2 * ONE) return header >= 0;
  HEADER(p) = header - ONE;
  return false;
}
INLINE B has_one_owner(P p) { return HEADER(p) > 0 && HEADER(p) < 2 * ONE; }
INLINE void V_release(V v, int depth) {
  if (V_is_ref(v) && unref(V_P(v))) free_any(V_P(v), depth);
}

// For the short lengths that most strings and arrays have, these beat a call into libc.
INLINE void copy_bytes(char* to, const char* from, u64 n) {
  if (n > 32) memcpy(to, from, n);
  else if (n >= 16) memcpy(to, from, 16), memcpy(to + n - 16, from + n - 16, 16);
  else if (n >= 8) memcpy(to, from, 8), memcpy(to + n - 8, from + n - 8, 8);
  else if (n >= 4) memcpy(to, from, 4), memcpy(to + n - 4, from + n - 4, 4);
  else if (n) to[0] = from[0], to[n / 2] = from[n / 2], to[n - 1] = from[n - 1];
}
INLINE B same_bytes(const char* a, const char* b, u64 n) {
  if (n > 32) return !memcmp(a, b, n);
  if (n >= 16) return !memcmp(a, b, 16) && !memcmp(a + n - 16, b + n - 16, 16);
  if (n >= 8) return !memcmp(a, b, 8) && !memcmp(a + n - 8, b + n - 8, 8);
  if (n >= 4) return !memcmp(a, b, 4) && !memcmp(a + n - 4, b + n - 4, 4);
  return !n || (a[0] == b[0] && a[n / 2] == b[n / 2] && a[n - 1] == b[n - 1]);
}

typedef struct Vector { u32* items; u64 length, capacity; } Vector;
COLD void vector_grow(Vector* v) {
  v->items = realloc(v->items, (v->capacity = v->capacity * 2 + 256) * 4);
  if (!v->items) die("out of memory");
}
INLINE void vector_push(Vector* v, u32 item) {
  if (UNLIKELY(v->length == v->capacity)) vector_grow(v);
  v->items[v->length++] = item;
}

// Pages

enum { CLEAN, DIRTY, USED };
#define FULL INT32_MIN
typedef struct Page {
  R free;
  // Live cells, plus FULL while the page is on no list.
  i32 used;
  // Of a cell. 0 in a large allocation, which has `head` and `count` instead.
  u32 size;
  u32 carved, bin;
  union { u32 previous, head; };
  union { u32 next, count; };
  u32 cyclic;
} Page;
static Page pages[PAGE_LIMIT], no_page;
static u8 page_state[PAGE_LIMIT + 1];
static Page* current[2 * BINS] = { [0 ... 2 * BINS - 1] = &no_page };
static u32 partial[2 * BINS];
static u64 first_free = FIRST_PAGE, page_top = FIRST_PAGE, used_pages, dirty_pages;
#define PAGE_OF(p) (&pages[(u64)(p) >> PAGE_SHIFT])
#define PAGE_START(n) ((P)((u64)(n) << PAGE_SHIFT))

COLD void purge(void) {
  for (u64 n = FIRST_PAGE; n < page_top; n++) {
    u64 start = n;
    while (page_state[n] == DIRTY) page_state[n++] = CLEAN;
    if (n > start) madvise(PAGE_START(start), (n - start) * PAGE, MADV_DONTNEED);
  }
  dirty_pages = 0;
}
static void claim_pages(u64 head, u64 from, u64 to, B zeroed) {
  if (to > PAGE_LIMIT) die("out of memory");
  for (u64 n = from; n < to; n++) {
    if (page_state[n] == DIRTY) {
      dirty_pages--;
      if (zeroed) memset(PAGE_START(n), 0, PAGE);
    }
    page_state[n] = USED;
    pages[n] = (Page) { .head = head };
  }
  pages[head].count = to - head;
  used_pages += to - from;
  if (to <= page_top) return;
  page_top = to;
  if (dirty_pages > 32 + used_pages / 8) purge();
}
OUTLINE P alloc_pages(u64 bytes, B zeroed) {
  u64 count = (bytes + PAGE - 1) >> PAGE_SHIFT;
  while (page_state[first_free] == USED) first_free++;
  u64 start = first_free;
  for (u64 n = start; n < start + count && n < page_top; n++)
    if (page_state[n] == USED) start = n + 1;
  claim_pages(start, start, start + count, zeroed);
  return PAGE_START(start);
}
OUTLINE void free_pages(u64 start, u64 count) {
  used_pages -= count;
  pages[start].cyclic = false;
  if (CHECKING) return (void)madvise(PAGE_START(start), count * PAGE, MADV_DONTNEED);
  memset(page_state + start, DIRTY, count);
  if (start < first_free) first_free = start;
  if ((dirty_pages += count) > 2048 + used_pages) purge();
}

// Cells. Sizes go in steps of 4 up to 64, then in four steps per doubling.

typedef struct __attribute__((may_alias)) FreeCell { u32 header; R next; } FreeCell;

INLINE u32 bin_of(u64 size) {
  if (size <= 64) return size <= 8 ? 2 : (size + 3) >> 2;
  u32 shift = 61 - __builtin_clzl(size - 1);
  return 17 + (shift - 4) * 4 + (((size - 1) >> shift) & 3);
}
INLINE u32 bin_size(u32 bin) { return bin <= 16 ? bin * 4 : (5 + (bin - 17) % 4) << (4 + (bin - 17) / 4); }
INLINE u64 usable_size(u64 size) { return size <= MAX_SMALL ? bin_size(bin_of(size)) : (size + PAGE - 1) & -PAGE; }

static void unlink_page(Page* page) {
  *(page->previous ? &pages[page->previous].next : &partial[page->bin]) = page->next;
  pages[page->next].previous = page->previous;
}

#define MIN_COLLECTION_PAGES (CHECKING ? 1 : 64)
static u64 next_collection = MIN_COLLECTION_PAGES, collections;
OUTLINE void collect_cycles(void);

OUTLINE Page* refill(u32 bin) {
  Page* page = current[bin];
  if (page == &no_page || page->carved + page->size > PAGE) {
    if (CHECKING && page != &no_page && !page->used) free_pages(page - pages, 1);
    page->used |= FULL;
    if (partial[bin]) {
      unlink_page(page = &pages[partial[bin]]);
      return current[bin] = page;
    }
    current[bin] = page = PAGE_OF(alloc_pages(PAGE, false));
    *page = (Page) { .size = bin_size(bin % BINS), .bin = bin, .cyclic = bin >= BINS };
  }
  u64 size = page->size, start = (u64)PAGE_START(page - pages), at = start + page->carved;
  u64 last = i64_min(at + 4096, start + PAGE) - size;
  for (page->free = at; at + size <= last; at += size) *(FreeCell*)at = (FreeCell) { 0, at + size };
  *(FreeCell*)at = (FreeCell) { 0, 0 };
  page->carved = at + size - start;
  return page;
}
INLINE P new_cell(u64 size, B cyclic) {
  if (size > MAX_SMALL) die("unsupported: an object of more than 8 KB");
  if (cyclic && UNLIKELY(used_pages >= next_collection)) collect_cycles();
  u32 bin = bin_of(size) + cyclic * BINS;
  Page* page = current[bin];
  if (UNLIKELY(!page->free)) page = refill(bin);
  P cell = R_P(page->free);
  __builtin_assume(P_is_ref(cell));
  page->free = ((FreeCell*)cell)->next;
  page->used++;
  return cell;
}
OUTLINE void page_changed(Page* page) {
  if (page == current[page->bin]) return;
  if (page->used < 0) {
    page->used &= ~FULL;
    page->previous = 0;
    page->next = partial[page->bin];
    partial[page->bin] = pages[page->next].previous = page - pages;
  }
  if (page->used) return;
  unlink_page(page);
  free_pages(page - pages, 1);
}
INLINE void free_cell(P cell) {
  Page* page = PAGE_OF(cell);
  if (CHECKING) {
    memset(cell, 0, page->size);
    if (--page->used == FULL) free_pages(page - pages, 1);
    return;
  }
  *(FreeCell*)cell = (FreeCell) { 0, page->free };
  page->free = P_R(cell);
  if (UNLIKELY(--page->used <= 0)) page_changed(page);
}
INLINE P alloc(u64 size) { return LIKELY(size <= MAX_SMALL) ? new_cell(size, false) : alloc_pages(size, false); }
OUTLINE void dealloc(P p) {
  Page* page = PAGE_OF(p);
  if (LIKELY(page->size)) free_cell(p);
  else free_pages(page->head, pages[page->head].count);
}
static B grow_in_place(P p, u64 bytes) {
  Page* page = PAGE_OF(p);
  if (page->size) return false;
  u64 from = page->head + page->count, to = page->head + (bytes >> PAGE_SHIFT);
  for (u64 n = from; n < to; n++)
    if (n >= PAGE_LIMIT || page_state[n] == USED) return false;
  claim_pages(page->head, from, to, false);
  return true;
}

// Destructors recurse to this depth, so that dropping a long list does not overflow the stack.
#define MAX_DEPTH 256
static Vector deferred;
COLD void defer_free(P p) { vector_push(&deferred, P_R(p)); }
COLD void free_deferred(void) {
  while (deferred.length) free_any(R_P(deferred.items[--deferred.length]), 1);
}

// A class that weak fields point at counts them after its header. Its cell stays, emptied, until the last one is gone.

#define DEAD (IMMORTAL | 9)
typedef struct WeakCount { u32 count; } WeakCount;
#define WEAK(p) (((WeakCount*)((p) + 4))->count)
static const B weakly_held[TAG_COUNT];
COLD _Noreturn void sys_broken(P rule);
INLINE void retire(P p) {
  if (WEAK(p)) HEADER(p) = DEAD;
  else free_cell(p);
}
INLINE void weak_release(R weak) {
  check_alive(weak);
  if (P_is_ref(R_P(weak)) && !--WEAK(R_P(weak)) && HEADER(R_P(weak)) == DEAD) free_cell(R_P(weak));
}
INLINE R weak_replace(R old, P p) {
  if (P_is_ref(p)) WEAK(p)++;
  weak_release(old);
  return P_R(p);
}
INLINE R weak_load(R weak, R rule) {
  if (P_is_ref(R_P(weak)) && UNLIKELY(HEADER(R_P(weak)) == DEAD)) sys_broken(R_P(rule));
  return weak;
}

// Regions

typedef struct Arena { P next, end; u64 chunks, owners; } Arena;
static Arena arena;
// Owners are the objects in a region that hold something outside of it.
static Vector arena_chunks, arena_owners;

OUTLINE P arena_refill(void) {
  P chunk = alloc_pages(PAGE, false);
  vector_push(&arena_chunks, P_R(chunk));
  arena.end = chunk + PAGE;
  return chunk;
}
INLINE P arena_alloc(u64 size, B owner) {
  if (size > MAX_SMALL) die("unsupported: an object of more than 8 KB");
  P p = arena.next;
  if (UNLIKELY((u64)p + size > (u64)arena.end)) p = arena_refill();
  arena.next = p + size;
  if (owner) vector_push(&arena_owners, P_R(p));
  return p;
}
INLINE Arena arena_enter(void) {
  if (UNLIKELY(!arena.next)) arena.next = arena_refill();
  return (Arena) { arena.next, arena.end, arena_chunks.length, arena_owners.length };
}
OUTLINE void arena_leave(Arena outer) {
  while (arena_owners.length > outer.owners) clear_any(R_P(arena_owners.items[--arena_owners.length]));
  while (arena_chunks.length > outer.chunks) free_pages(arena_chunks.items[--arena_chunks.length] >> PAGE_SHIFT, 1);
  if (CHECKING) {
    memset(outer.next, 0, outer.end - outer.next);
    outer.next = outer.end;
  }
  arena = outer;
}

// Cycles, for the classes that the compiler could not prove free of them. Whatever still has a count after the
// references among these objects are subtracted is a root, so there are no barriers and no stack scan.

static Vector gray;
COLD void report_cycle(void);
INLINE B is_candidate(P p) { return PAGE_OF(p)->cyclic && HEADER(p) > 0; }
INLINE void subtract(P p) {
  if (is_candidate(p)) HEADER(p) -= ONE;
}
INLINE void restore(P p) {
  if (is_candidate(p)) HEADER(p) += ONE;
}
INLINE void restore_and_mark(P p) {
  if (!is_candidate(p)) return;
  if (!(HEADER(p) & MARK)) vector_push(&gray, P_R(p));
  HEADER(p) = (HEADER(p) + ONE) | MARK;
}
#define EACH_CANDIDATE(p) \
  for (u64 n = FIRST_PAGE; n < page_top; n++) \
    if (pages[n].cyclic) \
      for (P p = PAGE_START(n), end = p + pages[n].carved; p < end; p += pages[n].size) \
        if (HEADER(p) > 0)

OUTLINE void collect_cycles(void) {
  collections++;
  EACH_CANDIDATE(p) visit_children(p, subtract);
  EACH_CANDIDATE(p) {
    if (HEADER(p) < ONE || HEADER(p) & MARK) continue;
    HEADER(p) |= MARK;
    vector_push(&gray, P_R(p));
    while (gray.length) visit_children(R_P(gray.items[--gray.length]), restore_and_mark);
  }
  EACH_CANDIDATE(p) {
    if (HEADER(p) & MARK) HEADER(p) &= ~MARK;
    else {
      HEADER(p) = IMMORTAL | TAG(p);
      vector_push(&gray, P_R(p));
      visit_children(p, restore);
    }
  }
  if (CLAIMS_ACYCLIC && gray.length) report_cycle();
  for (u64 n = 0; n < gray.length; n++) clear_any(R_P(gray.items[n]));
  while (gray.length) {
    P p = R_P(gray.items[--gray.length]);
    if (weakly_held[TAG(p)]) retire(p);
    else free_cell(p);
  }
  u64 growth = CHECKING ? used_pages / 8 : i64_min(used_pages, (PAGE_LIMIT - FIRST_PAGE - used_pages) / 2);
  next_collection = i64_max(used_pages + growth + 1, MIN_COLLECTION_PAGES);
}

static u64 live_allocations(void) {
  u64 cells = 0, small_pages = 0;
  for (u64 n = FIRST_PAGE; n < page_top; n++) {
    if (!pages[n].size || pages[n].used == FULL) continue;
    cells += pages[n].used & ~FULL;
    small_pages++;
  }
  return cells + used_pages - small_pages - arena_chunks.length;
}

// Arrays. Strings begin the same way.

enum { OWNS_DATA = 1, SHIFTED = 2 };
// `extra` is capacity << 2 with the flags above.
typedef struct Sequence { Header header; u32 length; R data; u32 extra; } Sequence;
#define LEN(p) (((Sequence*)(p))->length)
#define DATA(p) R_P(((Sequence*)(p))->data)
#define EXTRA(p) (((Sequence*)(p))->extra)
#define MAX_LENGTH (1 << 29)

INLINE i64 length_of(P p) { return LEN(p); }
COLD _Noreturn void out_of_bounds(void) { die("unsupported: an array shrank while a built-in was walking it"); }
INLINE void array_inline(P a, u64 offset, u64 capacity) {
  ((Sequence*)a)->data = P_R(a + offset);
  EXTRA(a) = capacity << 2;
}
INLINE void array_free(P a) {
  if (!(EXTRA(a) & OWNS_DATA)) return;
  P data = DATA(a);
  if (UNLIKELY(EXTRA(a) & SHIFTED)) {
    u32 size = PAGE_OF(--data)->size;
    if (size) data -= ((u64)data & (PAGE - 1)) % size;
  }
  dealloc(data);
}
INLINE void array_advance(P a, u64 size) {
  ((Sequence*)a)->data += size;
  EXTRA(a) = (EXTRA(a) - 4) | SHIFTED;
}
OUTLINE void array_move(P a, u64 count, u32 size) {
  if (count > MAX_LENGTH) die("unsupported: an array index or length outside of 0 to 2^29");
  u64 bytes = usable_size(i64_max(i64_max(count, LEN(a) * (LEN(a) < 16 ? 3ul : 2ul)) * size, 16));
  if (bytes <= MAX_SMALL || (EXTRA(a) & 3) != OWNS_DATA || !grow_in_place(DATA(a), bytes)) {
    P data = alloc(bytes);
    copy_bytes(data, DATA(a), (u64)LEN(a) * size);
    array_free(a);
    ((Sequence*)a)->data = P_R(data);
  }
  EXTRA(a) = i64_min(size & (size - 1) ? (u32)bytes / size : bytes >> __builtin_ctz(size), MAX_LENGTH) << 2 | OWNS_DATA;
}
OUTLINE void array_grow(P a, u64 count, u32 size) {
  if (EXTRA(a) || count > 4 || (size != 4 && size != 8)) return array_move(a, count, size);
  ((Sequence*)a)->data = P_R(new_cell(size == 4 ? 16 : 32, false));
  EXTRA(a) = 4 << 2 | OWNS_DATA;
}
INLINE void array_reserve(P a, u64 count, u32 size) {
  if (UNLIKELY(count > EXTRA(a) >> 2)) array_grow(a, count, size);
}
OUTLINE void array_zeroed(P a, u64 count, u64 size) {
  if (count > MAX_LENGTH) die("unsupported: an array index or length outside of 0 to 2^29");
  u64 bytes = count * size;
  ((Sequence*)a)->data = P_R(bytes > MAX_SMALL ? alloc_pages(bytes, true) : memset(alloc(bytes), 0, bytes));
  LEN(a) = count;
  EXTRA(a) = OWNS_DATA;
}

// Typed arrays

#define ELEMENT(type) \
  typedef struct __attribute__((packed)) Element_##type { type v; } Element_##type; \
  typedef struct __attribute__((packed, may_alias)) { type v; } Aliased_##type;
ELEMENT(i8) ELEMENT(u8) ELEMENT(i16) ELEMENT(u16) ELEMENT(i32) ELEMENT(u32) ELEMENT(f32) ELEMENT(f64)

INLINE u8 clamp_byte(f64 x) { return x > 255 ? 255 : x > 0 ? nearbyint(x) : 0; }
static void bytes_adopt(P bytes, P owner, u64 size) {
  if (LEN(owner) * size > MAX_LENGTH) die("unsupported: a buffer of more than 2^29 bytes");
  array_free(bytes);
  *(Sequence*)bytes = (Sequence) { { HEADER(bytes) }, LEN(owner) * size, P_R(DATA(owner)), EXTRA(owner) };
  EXTRA(owner) = 0;
}
static B bytes_view(P view, P bytes, u64 offset, u64 count, u64 size) {
  if (offset > LEN(bytes) || count > (LEN(bytes) - offset) / size) return false;
  array_free(view);
  *(Sequence*)view = (Sequence) { { HEADER(view) }, count, P_R(DATA(bytes) + offset), 0 };
  return true;
}
INLINE i64 bytes_offset(P view, P bytes) { return DATA(view) - DATA(bytes); }
static void bytes_copy(P to, u64 at, P from, u64 size) { memmove(DATA(to) + at * size, DATA(from), LEN(from) * size); }
INLINE u64 in_order(u64 bits, u64 size, B big) { return big ? __builtin_bswap64(bits) >> (64 - 8 * size) : bits; }
INLINE i64 bytes_get(P view, u64 at, u64 size, B big) {
  u64 bits = 0;
  memcpy(&bits, DATA(view) + at, size);
  return in_order(bits, size, big);
}
INLINE void bytes_set(P view, u64 at, u64 size, B big, u64 bits) { memcpy(DATA(view) + at, &(u64) { in_order(bits, size, big) }, size); }
// A NaN with an arbitrary payload would be a pointer once it is in a V.
INLINE f64 purify(f64 x) { return LIKELY(x == x) ? x : NAN; }
INLINE f64 bytes_get_float(P view, u64 at, u64 size, B big) {
  u64 bits = bytes_get(view, at, size, big);
  return purify(size == 4 ? __builtin_bit_cast(f32, (u32)bits) : from_bits(bits));
}
INLINE void bytes_set_float(P view, u64 at, u64 size, B big, f64 x) {
  bytes_set(view, at, size, big, size == 4 ? __builtin_bit_cast(u32, (f32)x) : __builtin_bit_cast(u64, x));
}
