// What is aligned to a page is, also if it is all that lies behind the data.
char zeros[8192] __attribute__((aligned(4096)));
int main(void) { char* volatile p = zeros; return ((long)p & 4095) != 0 || p[8191] != 0; }
