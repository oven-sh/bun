// For ffi-callbacks.mjs.
#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

double mix(int8_t a, uint16_t b, int32_t c, int64_t d, float e, double f, int g, int h, int i, int j) { return a + b + c + (double)d + e + f + g + h + i + j; }
uint64_t big(uint64_t x) { return x + 1; }
int call(int (*f)(int), int x) { return f(x) + 1; }
void emit(void (*f)(int), int x) { f(x); }

static __thread int local;
void setLocal(int x) { local = x; }
int getLocal(void) { return local; }

const char* name(int i)
{
    static __thread char text[32];
    snprintf(text, sizeof text, "n%d", i);
    return text;
}

void fillSlowly(uint8_t* bytes, int length, int value)
{
    usleep(3000);
    memset(bytes, value, length);
}

static atomic_int freed;
static void release(void* bytes, void* context)
{
    free(bytes);
    freed++;
}
void* allocate(int length, int value) { return memset(malloc(length), value, length); }
void* deallocator(void) { return release; }
int countFreed(void) { return freed; }

int locked(int (*f)(int), int x)
{
    static pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER;
    pthread_mutex_lock(&mutex);
    x = f(x);
    pthread_mutex_unlock(&mutex);
    return x;
}

struct Events {
    void (*f)(int);
    int count, microseconds;
    pthread_t thread;
};

static void* sendEvents(void* argument)
{
    struct Events* events = argument;
    for (int i = 1; i <= events->count; i++) {
        if (events->microseconds)
            usleep(events->microseconds);
        events->f(i);
    }
    return NULL;
}

struct Events* startEvents(void (*f)(int), int count, int microseconds)
{
    struct Events* events = malloc(sizeof *events);
    *events = (struct Events) { f, count, microseconds };
    if (pthread_create(&events->thread, NULL, sendEvents, events))
        abort();
    return events;
}

void joinEvents(struct Events* events)
{
    pthread_join(events->thread, NULL);
    free(events);
}
