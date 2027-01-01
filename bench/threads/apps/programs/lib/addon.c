// For native-addon.mjs. It aborts if it is called anywhere but on the thread that has loaded it.
#include <assert.h>
#include <node_api.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static pthread_t home;
static void checkThread(void* unused) { assert(pthread_equal(home, pthread_self())); }

#define FUNCTION(name)                                                        \
    static void name##Body(napi_env, napi_value, napi_value*, napi_value*);   \
    static napi_value name##Callback(napi_env env, napi_callback_info info)   \
    {                                                                         \
        checkThread(NULL);                                                    \
        size_t count = 2;                                                     \
        napi_value self, arguments[2], result = NULL;                         \
        napi_get_cb_info(env, info, &count, arguments, &self, NULL);          \
        name##Body(env, self, arguments, &result);                            \
        return result;                                                        \
    }                                                                         \
    static void name##Body(napi_env env, napi_value self, napi_value* arguments, napi_value* result)

static int live;
static void* allocate(size_t size)
{
    live++;
    return memset(malloc(size), 7, size);
}

static void finalize(napi_env env, void* data, void* hint)
{
    checkThread(NULL);
    live--;
    free(data);
}

FUNCTION(countLive) { napi_create_int32(env, live, result); }
FUNCTION(buffer) { napi_create_external_buffer(env, 4096, allocate(4096), finalize, NULL, result); }
FUNCTION(arrayBuffer) { napi_create_external_arraybuffer(env, allocate(4096), 4096, finalize, NULL, result); }
FUNCTION(external) { napi_create_external(env, allocate(8), finalize, NULL, result); }
FUNCTION(wrap) { napi_wrap(env, arguments[0], allocate(8), finalize, NULL, NULL); }
FUNCTION(track) { napi_add_finalizer(env, arguments[0], allocate(8), finalize, NULL, NULL); }
FUNCTION(construct) { napi_wrap(env, *result = self, allocate(8), finalize, NULL, NULL); }
FUNCTION(seven) { napi_create_int32(env, 7, result); }
FUNCTION(call) { napi_call_function(env, self, arguments[0], 0, NULL, result); }

FUNCTION(walk)
{
    napi_value keys, key, value;
    uint32_t length = 0;
    napi_get_property_names(env, arguments[0], &keys);
    napi_get_array_length(env, keys, &length);
    for (uint32_t i = 0; i < length; i++) {
        char text[64];
        napi_get_element(env, keys, i, &key);
        napi_get_property(env, arguments[0], key, &value);
        if (napi_get_value_string_utf8(env, value, text, sizeof text, NULL) == napi_ok)
            assert(text[0] == 'v');
    }
}

static napi_ref* slot(napi_env env, napi_value value)
{
    static napi_ref slots[4096];
    uint32_t index;
    napi_get_value_uint32(env, value, &index);
    assert(index < 4096);
    return &slots[index];
}

FUNCTION(getWeak) { napi_get_reference_value(env, *slot(env, arguments[0]), result); }
FUNCTION(setWeak)
{
    napi_ref* reference = slot(env, arguments[0]);
    if (*reference)
        napi_delete_reference(env, *reference);
    napi_create_reference(env, arguments[1], 0, reference);
}

struct Sum {
    napi_deferred deferred;
    napi_async_work work;
    napi_ref buffer;
    unsigned char* bytes;
    size_t length;
    int total;
};

static void add(napi_env env, void* data)
{
    struct Sum* sum = data;
    usleep(2000);
    for (size_t i = 0; i < sum->length; i++)
        sum->total += sum->bytes[i];
}

static void didAdd(napi_env env, napi_status status, void* data)
{
    checkThread(NULL);
    struct Sum* sum = data;
    napi_value total;
    napi_create_int32(env, sum->total, &total);
    napi_resolve_deferred(env, sum->deferred, total);
    napi_delete_reference(env, sum->buffer);
    napi_delete_async_work(env, sum->work);
    free(sum);
}

FUNCTION(sum)
{
    struct Sum* sum = calloc(1, sizeof *sum);
    napi_value name;
    napi_get_buffer_info(env, arguments[0], (void**)&sum->bytes, &sum->length);
    napi_create_reference(env, arguments[0], 1, &sum->buffer);
    napi_create_promise(env, &sum->deferred, result);
    napi_create_string_utf8(env, "sum", NAPI_AUTO_LENGTH, &name);
    napi_create_async_work(env, NULL, name, add, didAdd, sum, &sum->work);
    napi_queue_async_work(env, sum->work);
}

static void* sendTicks(void* function)
{
    for (int i = 0; i < 50; i++) {
        if (napi_call_threadsafe_function(function, NULL, napi_tsfn_blocking) != napi_ok)
            return NULL;
    }
    napi_release_threadsafe_function(function, napi_tsfn_release);
    return NULL;
}

FUNCTION(ticks)
{
    napi_value name;
    napi_threadsafe_function function;
    pthread_t thread;
    napi_create_string_utf8(env, "ticks", NAPI_AUTO_LENGTH, &name);
    napi_create_threadsafe_function(env, arguments[0], NULL, name, 4, 1, NULL, NULL, NULL, NULL, &function);
    if (pthread_create(&thread, NULL, sendTicks, function))
        abort();
    pthread_detach(thread);
}

#define METHOD(name) { .utf8name = #name, .method = name##Callback }

NAPI_MODULE_INIT()
{
    home = pthread_self();
    napi_value thing;
    napi_property_descriptor members[] = { METHOD(seven), { .utf8name = "size", .getter = sevenCallback } };
    napi_define_class(env, "Thing", NAPI_AUTO_LENGTH, constructCallback, NULL, 2, members, &thing);
    napi_property_descriptor all[] = {
        METHOD(countLive), METHOD(buffer), METHOD(arrayBuffer), METHOD(external), METHOD(wrap), METHOD(track), METHOD(call),
        METHOD(walk), METHOD(setWeak), METHOD(getWeak), METHOD(sum), METHOD(ticks), { .utf8name = "Thing", .value = thing }
    };
    napi_define_properties(env, exports, sizeof all / sizeof *all, all);
    napi_add_env_cleanup_hook(env, checkThread, NULL);
    return exports;
}
