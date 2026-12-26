#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <unistd.h>
static _Atomic long *mapped, *allocated;
static void* count(void* _) { for (long i = 0;; i++) *mapped = i, *allocated = i; }
int main(void)
{
    pthread_t thread; int torn = 0, status;
    mapped = mmap((void*)(3l << 40), 1 << 30, 3, MAP_ANON | MAP_PRIVATE, -1, 0);
    allocated = calloc(3000, 8);
    pthread_create(&thread, 0, count, 0);
    for (int i = 0; i < 500; i++) {
        if (!fork()) _exit((unsigned long)(*mapped - *allocated) > 1);
        wait(&status); torn += status != 0;
    }
    printf("without bun_malloc: %d of 500 forks saw two mappings at different times\n", torn);
}
