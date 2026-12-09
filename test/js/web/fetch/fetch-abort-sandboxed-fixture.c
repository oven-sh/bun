struct sock_filter {
    unsigned short code;
    unsigned char jt, jf;
    unsigned int k;
};
struct sock_fprog {
    unsigned short len;
    struct sock_filter* filter;
};
int prctl(int option, ...);

#if defined(__x86_64__)
#define NR_IOCTL 16
#define NR_SETSOCKOPT 54
#else
#define NR_IOCTL 29
#define NR_SETSOCKOPT 208
#endif
#define LOAD_NR { 0x20, 0, 0, 0 }
#define LOAD_ARG(n) { 0x20, 0, 0, 16 + 8 * (n) }
#define IF_EQUAL(k, then_skip, else_skip) { 0x15, then_skip, else_skip, k }
#define RETURN(k) { 0x06, 0, 0, k }

/* ioctl(SIOCOUTQNSD) and setsockopt(TCP_LINGER2) fail with EPERM on this thread and the threads it starts. */
int enter_sandbox(void)
{
    struct sock_filter filter[] = {
        LOAD_NR,
        IF_EQUAL(NR_IOCTL, 0, 2),
        LOAD_ARG(1),
        IF_EQUAL(0x894B /* SIOCOUTQNSD */, 5, 6),
        IF_EQUAL(NR_SETSOCKOPT, 0, 5),
        LOAD_ARG(1),
        IF_EQUAL(6 /* IPPROTO_TCP */, 0, 3),
        LOAD_ARG(2),
        IF_EQUAL(8 /* TCP_LINGER2 */, 0, 1),
        RETURN(0x00050001 /* SECCOMP_RET_ERRNO | EPERM */),
        RETURN(0x7fff0000 /* SECCOMP_RET_ALLOW */),
    };
    struct sock_fprog program = { sizeof(filter) / sizeof(filter[0]), filter };
    if (prctl(38 /* PR_SET_NO_NEW_PRIVS */, 1L, 0L, 0L, 0L) != 0) return -1;
    return prctl(22 /* PR_SET_SECCOMP */, 2L /* SECCOMP_MODE_FILTER */, &program);
}
