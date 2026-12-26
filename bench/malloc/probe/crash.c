#include <execinfo.h>
#include <signal.h>
#include <stdio.h>
#include <unistd.h>
static void handle(int number, siginfo_t* info, void* context)
{
    void* frames[30];
    dprintf(2, "CRASH signal %d at %p\n", number, info->si_addr);
    backtrace_symbols_fd(frames, backtrace(frames, 30), 2);
    _exit(100 + number);
}
__attribute__((constructor)) static void install(void)
{
    struct sigaction action = { .sa_sigaction = handle, .sa_flags = SA_SIGINFO };
    for (int number = SIGILL; number <= SIGSYS; number++) sigaction(number, &action, 0);
}
