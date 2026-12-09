// For dough-system.ts. Not part of a native program.
long call(long n, long a, long b, long c, long d, long e, long f) {
    register long r10 __asm__("r10") = d, r8 __asm__("r8") = e, r9 __asm__("r9") = f;
    __asm__ volatile("syscall" : "+a"(n) : "D"(a), "S"(b), "d"(c), "r"(r10), "r"(r8), "r"(r9) : "rcx", "r11", "memory");
    return n;
}
static long become(int* from, int count, char* path, char** args, char** environment, char* directory, int detached, int user, int group) {
    long r = 0, none = 0, usual[4] = { 0 };
    for (int i = 0; i < count; i++) if (from[i] >= 0 && from[i] < count && from[i] != i && (from[i] = call(72, from[i], 0, count, 0, 0, 0)) < 0) return from[i];
    call(436, 3, -1, 4, 0, 0, 0);
    for (int i = 0; i < count && r >= 0; i++) if (from[i] >= 0) r = from[i] == i ? call(72, i, 2, 0, 0, 0, 0) : call(33, from[i], i, 0, 0, 0, 0);
    if (r >= 0 && *directory) r = call(80, (long)directory, 0, 0, 0, 0, 0);
    if (r >= 0 && detached) r = call(112, 0, 0, 0, 0, 0, 0);
    if (r >= 0 && (user >= 0 || group >= 0)) call(116, 0, 0, 0, 0, 0, 0);
    if (r >= 0 && group >= 0) r = call(106, group, 0, 0, 0, 0, 0);
    if (r >= 0 && user >= 0) r = call(105, user, 0, 0, 0, 0, 0);
    for (int i = 1; i < 32; i++) call(13, i, (long)usual, 0, 8, 0, 0);
    call(14, 2, (long)&none, 0, 8, 0, 0);
    return r < 0 ? r : call(59, (long)path, (long)args, (long)environment, 0, 0, 0);
}
int launch(int* from, int count, char* path, char** args, char** environment, char* directory, int detached, int user, int group) {
    int report[2] = { -1, -1 }, failure = call(293, (long)report, 02000000, 0, 0, 0, 0);
    if (failure) return failure;
    int out = call(72, report[1], 1030, count, 0, 0, 0), pid = out < 0 ? out : call(57, 0, 0, 0, 0, 0, 0);
    if (!pid) {
        failure = become(from, count, path, args, environment, directory, detached, user, group);
        call(1, out, (long)&failure, 4, 0, 0, 0);
        call(231, 127, 0, 0, 0, 0, 0);
    }
    call(3, report[1], 0, 0, 0, 0, 0);
    if (out >= 0) call(3, out, 0, 0, 0, 0, 0);
    while (call(0, report[0], (long)&failure, 4, 0, 0, 0) == -4);
    call(3, report[0], 0, 0, 0, 0, 0);
    while (failure && call(61, pid, 0, 0, 0, 0, 0) == -4);
    return failure ? failure : pid;
}
