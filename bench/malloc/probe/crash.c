// Suspends the other threads for the length of a fork, wherever they are outside of the C library's locks.
#include <dlfcn.h>
#include <mach-o/dyld.h>
#include <mach-o/getsect.h>
#include <crt_externs.h>
#include <mach/mach.h>
#include <pthread.h>
static thread_t stopped[4096];
static int count;
static uintptr_t waits[3], text; static unsigned long size;
static int stop(thread_t thread)
{
    if (thread_suspend(thread)) return 0;
#ifdef __arm64__
    arm_thread_state64_t s = { 0 }; mach_msg_type_number_t n = ARM_THREAD_STATE64_COUNT;
    thread_get_state(thread, ARM_THREAD_STATE64, (thread_state_t)&s, &n); uintptr_t pc = s.__pc;
#else
    x86_thread_state64_t s = { 0 }; mach_msg_type_number_t n = x86_THREAD_STATE64_COUNT;
    thread_get_state(thread, x86_THREAD_STATE64, (thread_state_t)&s, &n); uintptr_t pc = s.__rip;
#endif
    if (pc - text < size || pc - waits[0] < 16 || pc - waits[1] < 12 || pc - waits[2] < 12) return 1;
    thread_resume(thread);
    return 0;
}
static void prepare(void)
{
    for (int again = 1; again;) {
        thread_t* all; mach_msg_type_number_t n;
        again = 0;
        task_threads(mach_task_self(), &all, &n);
        for (int i = 0; i < n; i++) {
            int known = all[i] == pthread_mach_thread_np(pthread_self());
            for (int j = 0; j < count; j++) known |= all[i] == stopped[j];
            if (!known && (again = 1) && stop(all[i])) stopped[count++] = all[i];
        }
        vm_deallocate(mach_task_self(), (vm_address_t)all, n * 4);
    }
}
static void parent(void) { while (count) thread_resume(stopped[--count]); }
__attribute__((constructor)) static void install(void)
{
    const char* names[] = { "__ulock_wait", "semaphore_wait_trap", "semaphore_timedwait_trap" };
    for (int i = 0; i < 3; i++) waits[i] = (uintptr_t)dlsym(RTLD_DEFAULT, names[i]);
    text = (uintptr_t)getsegmentdata(_NSGetMachExecuteHeader(), "__TEXT", &size);
    pthread_atfork(prepare, parent, 0);
}
