#define FIVE 5
#ifdef __ASSEMBLER__
#define PASTE(a, b) a##b
#define EXPAND_AND_PASTE(a, b) PASTE(a, b)
#define NAME(n) EXPAND_AND_PASTE(__USER_LABEL_PREFIX__, n)
#define FUNCTION(n) .globl NAME(n) NEXT NAME(n):
#if defined __APPLE__ && defined __aarch64__
#define NEXT %%
#else
#define NEXT ;
#endif
#else
int add_fifteen(int), by_macro(void), calls_c(int), counts_to_ten(void), included(void), chooses(int);
extern const char message[];
extern long long table[];
#endif
