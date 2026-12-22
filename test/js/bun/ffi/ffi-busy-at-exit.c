// A library with a call that never returns, and an exit handler that needs that call to be over.
// A real one waits for the call there and never returns, or frees what the call uses. This one
// ends the process with 86, so that a test fails at once.
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <unistd.h>

static pthread_mutex_t in_call = PTHREAD_MUTEX_INITIALIZER;

static void exit_handler(void)
{
    if (pthread_mutex_trylock(&in_call) == 0)
        return;
    static const char message[] = "the library's exit handler ran while a thread was in the library\n";
    ssize_t written = write(2, message, sizeof(message) - 1);
    (void)written;
    _exit(86);
}

__attribute__((constructor)) static void register_exit_handler(void)
{
    atexit(exit_handler);
}

void block_forever(int32_t* entered)
{
    pthread_mutex_lock(&in_call);
    __atomic_store_n(entered, 1, __ATOMIC_SEQ_CST);
    for (;;)
        pause();
}
