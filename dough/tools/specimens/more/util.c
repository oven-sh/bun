/*
 * util.c - a ring buffer, a tiny tokenizer and a checksum.
 * Public domain.
 */
#include <ctype.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef RING_SIZE
# define RING_SIZE 8u
#endif
#if RING_SIZE & (RING_SIZE - 1)
#  error "RING_SIZE must be a power of two"
#elif defined(__GNUC__) && !defined(NO_ATTRS)
#  define PRINTF(a, b) __attribute__((format(printf, a, b)))
#else
#  define PRINTF(a, b)
#endif

#define COUNT(a)    (sizeof(a) / sizeof((a)[0]))
#define STR_(x)     #x
#define STR(x)      STR_(x)
#define JOIN(a, b)  a##b
#define LOG(...)    say(__FILE__, __LINE__, __VA_ARGS__)
#define SWAP(T, a, b) do { \
	T tmp_ = (a);          \
	(a) = (b), (b) = tmp_; \
} while (0)
#define KIND(x) _Generic((x), int: "int", double: "double", default: "other")
#define TOKENS(X) X(END) X(NUM) X(WORD) X(MARK)

enum token_type {
#define X(name) JOIN(T_, name),
	TOKENS(X)
#undef X
	T_COUNT
};

static const char *const names[T_COUNT] = { [T_END] = "end", [T_NUM] = "num", "word", "mark" };

typedef struct token {
	enum token_type type;
	union { long num; struct { const char *at; size_t len; } text; char mark; } u;
	unsigned spaced : 1, : 3, line : 12;
} token_t;

typedef int (*cmp_fn)(const void *, const void *);

struct ring {
	volatile unsigned head, tail;
	int data[RING_SIZE];
};

struct packet { uint16_t len; unsigned char bytes[]; };

_Static_assert(offsetof(struct packet, bytes) == 2, "no padding");
extern int verbose;
int verbose = 1;

static void say(const char *file, int line, const char *fmt, ...) PRINTF(3, 4);

static void
say(const char *file, int line, const char *fmt, ...)
{
	va_list ap;

	if (!verbose)
		return;
	(void)file;
	va_start(ap, fmt);
	printf("%3d: ", line);
	vprintf(fmt, ap);
	va_end(ap);
	putchar('\n');
}

static inline bool ring_put(struct ring *r, int value)
{
	if (r->head - r->tail == RING_SIZE) return false;
	r->data[r->head++ & (RING_SIZE - 1)] = value;
	return true;
}

static token_t next(const char **cursor)
{
	const char *p = *cursor;
	token_t t = { .spaced = isspace((unsigned char)*p) != 0 };

	while (*p == ' ' || *p == '\t') p++;
	switch (*p) {
	case '\0':
		t.type = T_END;
		break;
	case '0': case '1': case '2': case '3': case '4':
	case '5': case '6': case '7': case '8': case '9': {
		char *end;
		t.type = T_NUM, t.u.num = strtol(p, &end, 0);
		p = end;
		break;
	}
	default:
		if (!isalpha((unsigned char)*p)) {
			t.type = T_MARK;
			t.u.mark = *p++;
			break;
		}
		/* FALLTHROUGH */
	case '_':
		for (t.u.text.at = p; isalnum((unsigned char)*p) || *p == '_'; ++p)
			;
		t.type = T_WORD;
		t.u.text.len = (size_t)(p - t.u.text.at);
	}
	*cursor = p;
	return t;
}

uint32_t checksum(size_t n, const unsigned char data[static restrict n])
{
	register uint32_t a = 1, b = 0;
	while (n--) { a = (a + *data++) % 65521U; b = (b + a) % 65521U; }
	return b << 16 | a;
}

static int descending(const void *a, const void *b)
{
	return *(const int *)b - *(const int *)a;
}

typedef struct node node;
struct node { node *next; signed char key; long long weight; };

/**
 * @brief Unlinks the first node with that key.
 * @param[in,out] link  head of the list
 * @return the node, or NULL
 */
node *unlink_key(node **link, int key)
{
	node *hit;

	do {
		if ((hit = *link) != NULL && hit->key == key)
			return *link = hit->next, hit;
	} while (hit && (link = &hit->next));
	return NULL;
}

static const struct { const char name[4]; cmp_fn fn; } orders[] = {
	{ "dsc", descending },
	{ "",    NULL },
};

int (*pick(unsigned short i))(const void *, const void *)
{
	return i < COUNT(orders) ? orders[i].fn : i > 9 ? NULL : &descending;
}

#if 0
void old_style(a, b) int a; char *b; { /* never compiled */ }
#endif
#pragma GCC diagnostic ignored "-Wunused-macros"

int main(int argc, char *argv[])
{
	static struct ring ring;
	const char *src = argc > 1 ? argv[1] : "deck_2 = 0x1F + 017;";
	int grid[2][3] = { {1, 2}, [1][2] = 9 }, (*row)[3] = grid, x = 3, y = -4;
	double nums[] = { 1e3, .5f, 0x1.8p1, 10UL, 1ULL << 40, 'a', L'é', 1.0L };
	cmp_fn order = pick(0);
	struct packet *pk = malloc(sizeof *pk + 4);

	if (pk == NULL)
		goto fail;
	memcpy(pk->bytes, "\x41\102\?\\", pk->len = 4);
	for (token_t t; (t = next(&src)).type != T_END; )
		LOG("%-4s %ld", names[t.type], t.type == T_NUM ? t.u.num : -1L);
	for (int i = 0; ring_put(&ring, i * i % 7); i++) continue;
	qsort(ring.data, COUNT(ring.data), sizeof(int), order);
	SWAP(int, x, y);
	x ^= ~y, y >>= 1; // C99 comment
	LOG("%d %d %d %g %s " STR(RING_SIZE), ring.data[0], row[1][2], x | y, nums[2], KIND(1.0));
	LOG("%08lx %d", (unsigned long)checksum(pk->len, pk->bytes), ((struct { int v; }){ 7 }).v);
	free(pk);
	return EXIT_SUCCESS;
fail:
	fputs("out of "
	      "memory\n", stderr);
	return EXIT_FAILURE;
}
