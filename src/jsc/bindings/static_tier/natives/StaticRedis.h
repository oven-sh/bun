// The part of StaticNetwork.cpp for Redis, over valkey_jsc/static_tier.rs. That says what each function does.
#pragma once

extern "C" void* Bun__StaticRedis__open(Slice user, Slice password, uint32_t database, uint32_t maxRetries, bool reconnects, bool queuesOffline, bool pipelines);
extern "C" void Bun__StaticRedis__free(void*);
using RedisSession = RustSession<Bun__StaticRedis__free>;

static uint64_t redisOpen(std::string user, std::string password, uint32_t database, uint32_t maxRetries, bool reconnects, bool queuesOffline, bool pipelines)
{
    return RedisSession::add(Bun__StaticRedis__open(RedisSession::sliceOf(user), RedisSession::sliceOf(password), database, maxRetries, reconnects, queuesOffline, pipelines));
}
static void redisFree(uint64_t id) { RedisSession::remove(id); }

#define STATIC_REDIS_NATIVES(X)                              \
    X(redisState)                                            \
    X(redisRejection)                                        \
    X(redisBuffered)                                         \
    X(redisConnect)                                          \
    X(redisDial, bool)                                       \
    X(redisStart)                                            \
    X(redisClose)                                            \
    X(redisFail)                                             \
    X(redisBreak)                                            \
    X(redisGiveUpDial)                                       \
    X(redisAbandon)                                          \
    X(redisLose)                                             \
    X(redisAdvance)                                          \
    X(redisBatch)                                            \
    X(redisOutput, int32_t)                                  \
    X(redisArgument, uint32_t, Slice)                        \
    X(redisSend, Slice, uint32_t, uint32_t, uint32_t, Slice) \
    X(redisForget, Slice, Slice)                             \
    X(redisForgetAll)                                        \
    X(redisRead, Slice, bool)

#define X(name, ...)                                                                            \
    extern "C" int32_t Bun__StaticRedis__##name(void*, RustResults __VA_OPT__(, ) __VA_ARGS__); \
    static constexpr auto name = OfSession<RedisSession, Bun__StaticRedis__##name>::native;
STATIC_REDIS_NATIVES(X)
#undef X
