// The braces in the text of a function pair up only when its macros are expanded.
#define DROP(it)
#define STRING(it) #it
#define TWICE(it) it it
static inline int drops(int x) { DROP({) x = 7; return x; }
static inline int quotes(int x) { x += sizeof STRING({) + 1; return x; }
static inline int doubles(int x) { TWICE({) x = 7; } } return x; }
static inline int ends(int x) { if (x) {
#define END return 7; } return 8; } static int other(int x) {
END return x; }
int main(void) { return drops(4) + quotes(4) + doubles(4) + ends(4) + other(0) != 28; }
