// Suspends the other threads for the length of a fork. If one has a lock of the C library, the alarm ends the run.
#include <mach/mach.h>
#include <pthread.h>
#include <unistd.h>
static thread_t stopped[4096];
static int count;
static void prepare(void)
{
    alarm(1);
    for (int pass = 0; pass < 3; pass++) {
        thread_t* all; mach_msg_type_number_t n;
        task_threads(mach_task_self(), &all, &n);
        for (int i = 0; i < n; i++)
            if (all[i] != pthread_mach_thread_np(pthread_self()) && !thread_suspend(all[i])) stopped[count++] = all[i];
        vm_deallocate(mach_task_self(), (vm_address_t)all, n * 4);
    }
}
static void parent(void) { alarm(0); while (count) thread_resume(stopped[--count]); }
__attribute__((constructor)) static void install(void) { pthread_atfork(prepare, parent, 0); }
