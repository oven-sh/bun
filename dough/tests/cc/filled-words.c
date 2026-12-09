// Numbers of different sizes that fill a word between them are stored at once.
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned u32;
typedef unsigned long u64;
#define APART __attribute__((noinline)) static
struct A { u32 id; u16 flags, born; void* to; u32 length, room, more; u16 pause; u8 x, y; };
APART void all(struct A* a, void* to) { a->id = 0x4032, a->to = to, a->y = 0xfe, a->pause = 0x8002, a->length = 3, a->room = 4, a->more = -1, a->x = 1, a->flags = 0x81, a->born = 0xffff; }
APART u32 seen(struct A* a, u16* at) { a->id = 7, a->flags = 9; u32 v = *at; a->born = 11; return v; }
APART void changed(struct A* a, u16* at) { a->id = 7, a->flags = 9; *at = 5; a->born = 11; }
APART void twice(struct A* a) { a->id = 1, a->flags = 2, a->flags = 3; }
APART void across(u8* p) { __builtin_memcpy(p + 6, &(u32){ 0x04030201 }, 4), __builtin_memcpy(p, &(u32){ 0x08070605 }, 4), p[4] = 9, p[5] = 10; }
int main(void) {
    struct A a = { 0 };
    all(&a, &a);
    if (a.id != 0x4032 || a.flags != 0x81 || a.born != 0xffff || a.to != &a || a.length != 3 || a.room != 4 || a.more != -1u || a.pause != 0x8002 || a.x != 1 || a.y != 0xfe) return 1;
    if (seen(&a, &a.flags) != 9 || a.id != 7 || a.born != 11) return 2;
    changed(&a, &a.flags);
    if (a.flags != 5 || a.born != 11) return 3;
    twice(&a);
    if (a.id != 1 || a.flags != 3 || a.born != 11) return 4;
    u8 bytes[13] = { 0 };
    across(bytes + 1);
    static const u8 wanted[13] = { 0, 5, 6, 7, 8, 9, 10, 1, 2, 3, 4 };
    return __builtin_memcmp(bytes, wanted, 13) != 0;
}
