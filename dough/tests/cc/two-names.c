// A library has two names for one variable.
extern char **environ, **__environ;

__attribute__((noinline)) static int isLast(char** a, char** b) {
    environ = a;
    __environ = b;
    return environ == b;
}

int main(void) {
    char *a[1] = { 0 }, *b[1] = { 0 };
    return !isLast(a, b);
}
