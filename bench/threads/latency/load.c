// An open loop with Poisson arrivals: latency counts from when a request was due, not from when it was sent.
// Runs one spinning thread on each CPU that it is allowed.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <err.h>
#include <errno.h>
#include <math.h>
#include <netinet/tcp.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <time.h>
#include <unistd.h>

#define CHECK(ok) ((ok) ? (void)0 : err(1, "%s", #ok))

enum { CONNECTIONS = 128, EVENTS = 8 };

typedef struct {
    int fd, received;
    long number;
    double due;
    char buffer[1 << 17];
} Connection;

typedef struct {
    pthread_t thread;
    int index, cpu;
    unsigned sum;
    float* latencies;
    Connection connections[CONNECTIONS];
} Client;

// For each client.
static double rate, start;
static long skipped, measured;

static double now(void)
{
    struct timespec time;
    clock_gettime(CLOCK_MONOTONIC, &time);
    return time.tv_sec + time.tv_nsec * 1e-9;
}

// Returns the body once all of it has arrived.
static const char* receive(Connection* c)
{
    static const char ok[] = "HTTP/1.1 200", header[] = "content-length:", blank[] = "\r\n\r\n";
    size_t room = sizeof c->buffer - 1 - c->received;
    if (!room)
        errx(1, "a response is larger than %zu bytes", sizeof c->buffer);
    ssize_t count;
    CHECK((count = read(c->fd, c->buffer + c->received, room)) >= 0);
    if (!count)
        errx(1, "the server closed a connection");
    c->received += count;
    c->buffer[c->received] = 0;

    const char* body = strstr(c->buffer, blank);
    if (!body)
        return NULL;
    body += strlen(blank);
    const char* length = strcasestr(c->buffer, header);
    if (!length || strncmp(c->buffer, ok, strlen(ok)))
        errx(1, "unexpected response: %.200s", c->buffer);
    return c->buffer + c->received - body < atoi(length + strlen(header)) ? NULL : body;
}

static void* work(void* argument)
{
    Client* client = argument;
    cpu_set_t cpus;
    CPU_ZERO(&cpus);
    CPU_SET(client->cpu, &cpus);
    CHECK(!sched_setaffinity(0, sizeof cpus, &cpus));

    int epoll;
    CHECK((epoll = epoll_create1(0)) >= 0);
    Connection* idle[CONNECTIONS];
    for (int i = 0; i < CONNECTIONS; i++) {
        idle[i] = &client->connections[i];
        struct epoll_event event = { EPOLLIN, { .ptr = idle[i] } };
        CHECK(!epoll_ctl(epoll, EPOLL_CTL_ADD, idle[i]->fd, &event));
    }

    unsigned short seed[] = { 1, 2, client->index + 3 };
    double due = start;
    for (long sent = 0, done = 0, total = skipped + measured; done < total;) {
        if (sent < total && sent - done < CONNECTIONS && due <= now()) {
            Connection* c = idle[sent % CONNECTIONS];
            char request[80];
            int length = sprintf(request, "GET /%ld HTTP/1.1\r\nHost: a\r\n\r\n", nrand48(seed) % 2147483646 + 1);
            c->due = due;
            c->number = sent++;
            c->received = 0;
            due -= log(1 - erand48(seed)) / rate;
            CHECK(send(c->fd, request, length, MSG_NOSIGNAL) == length);
        }
        struct epoll_event events[EVENTS];
        int ready;
        CHECK((ready = epoll_wait(epoll, events, EVENTS, 0)) >= 0 || errno == EINTR);
        for (int i = 0; i < ready; i++) {
            Connection* c = events[i].data.ptr;
            const char* body = receive(c);
            if (!body)
                continue;
            if (c->number >= skipped)
                client->latencies[c->number - skipped] = (now() - c->due) * 1e3;
            unsigned hash = c->number;
            while (*body)
                hash = hash * 31 + *body++;
            client->sum += hash ^ hash >> 15;
            idle[done++ % CONNECTIONS] = c;
        }
    }
    return NULL;
}

static int compare(const void* a, const void* b)
{
    return (*(const float*)a > *(const float*)b) - (*(const float*)a < *(const float*)b);
}

int main(int argc, char** argv)
{
    if (argc != 5)
        errx(1, "usage: load PORT RATE WARM SECONDS");
    cpu_set_t cpus;
    CHECK(!sched_getaffinity(0, sizeof cpus, &cpus));
    int threads = CPU_COUNT(&cpus);
    rate = atof(argv[2]) / threads;
    skipped = rate * atof(argv[3]);
    measured = rate * atof(argv[4]);
    if (measured < 1)
        errx(1, "too few requests to measure");
    // Otherwise the threads race to initialize the generator's multiplier.
    srand48(0);

    long count = measured * threads;
    float* latencies = malloc(count * sizeof *latencies);
    Client* clients = calloc(threads, sizeof *clients);
    CHECK(latencies && clients);
    // Takes the page faults before the clock starts.
    memset(latencies, 1, count * sizeof *latencies);

    struct sockaddr_in address = { .sin_family = AF_INET, .sin_port = htons(atoi(argv[1])), .sin_addr = { htonl(INADDR_LOOPBACK) } };
    for (int t = 0, cpu = 0; t < threads; t++, cpu++) {
        while (!CPU_ISSET(cpu, &cpus))
            cpu++;
        clients[t].index = t;
        clients[t].cpu = cpu;
        clients[t].latencies = latencies + t * measured;
        for (int i = 0; i < CONNECTIONS; i++) {
            int fd, on = 1;
            CHECK((fd = socket(AF_INET, SOCK_STREAM, 0)) >= 0);
            CHECK(!setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on));
            CHECK(!connect(fd, (struct sockaddr*)&address, sizeof address));
            clients[t].connections[i].fd = fd;
            usleep(100);
        }
    }

    start = now() + 0.1;
    for (int t = 0; t < threads; t++)
        CHECK(!(errno = pthread_create(&clients[t].thread, NULL, work, &clients[t])));
    unsigned sum = 0;
    for (int t = 0; t < threads; t++) {
        CHECK(!(errno = pthread_join(clients[t].thread, NULL)));
        sum += clients[t].sum;
    }
    double took = now() - start;

    qsort(latencies, count, sizeof *latencies, compare);
    printf("{\"p50\":%.3f,\"p90\":%.3f,\"p99\":%.3f,\"p999\":%.3f,\"max\":%.3f,\"rps\":%.0f,\"took\":%.3f,\"sum\":%u}\n",
        latencies[count / 2], latencies[count * 9 / 10], latencies[count * 99 / 100], latencies[count * 999 / 1000],
        latencies[count - 1], (skipped + measured) * threads / took, took, sum);
}
