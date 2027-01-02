#include <node_api.h>

static const napi_type_tag TAG = { 1, 2 };
static napi_ref references[1024];
static int referenceCount, finalizedCount;

static void finalize(napi_env env, void* data, void* hint) { finalizedCount++; }

static napi_value number(napi_env env, int n)
{
    napi_value result;
    napi_create_int32(env, n, &result);
    return result;
}

static napi_value wrap(napi_env env, napi_value o) { return number(env, !napi_wrap(env, o, references, finalize, 0, 0)); }
static napi_value watch(napi_env env, napi_value o) { return number(env, !napi_add_finalizer(env, o, 0, finalize, 0, 0)); }
static napi_value tag(napi_env env, napi_value o) { return number(env, !napi_type_tag_object(env, o, &TAG)); }
static napi_value finalized(napi_env env, napi_value o) { return number(env, finalizedCount); }

static napi_value isWrapped(napi_env env, napi_value o)
{
    void* data;
    return number(env, !napi_unwrap(env, o, &data));
}

static napi_value isTagged(napi_env env, napi_value o)
{
    bool result = false;
    napi_check_object_type_tag(env, o, &TAG, &result);
    return number(env, result);
}

static napi_value refer(napi_env env, napi_value o)
{
    napi_create_reference(env, o, 0, &references[referenceCount]);
    return number(env, referenceCount++);
}

static napi_value referAndRelease(napi_env env, napi_value o)
{
    napi_create_reference(env, o, 1, &references[referenceCount]);
    napi_reference_unref(env, references[referenceCount], 0);
    return number(env, referenceCount++);
}

static napi_value targetAt(napi_env env, napi_value index)
{
    int n;
    napi_value result;
    napi_get_value_int32(env, index, &n);
    napi_get_reference_value(env, references[n], &result);
    return result;
}

static napi_value prototypeOf(napi_env env, napi_value o)
{
    napi_value result = 0;
    napi_get_prototype(env, o, &result);
    return result;
}

static napi_value label(napi_env env, napi_value o) { return number(env, !napi_set_named_property(env, o, "label", number(env, 1))); }
static napi_value labelAt(napi_env env, napi_value index) { return label(env, targetAt(env, index)); }

static napi_value rearrange(napi_env env, napi_value o)
{
    napi_value old, added;
    napi_property_descriptor fixed = { "fixed", 0, 0, 0, 0, number(env, 3), napi_enumerable, 0 };
    napi_create_string_utf8(env, "old", NAPI_AUTO_LENGTH, &old);
    napi_create_string_utf8(env, "added", NAPI_AUTO_LENGTH, &added);
    return number(env, !napi_delete_property(env, o, old, 0) && !napi_set_property(env, o, added, old) && !napi_define_properties(env, o, 1, &fixed));
}

static napi_value readByName(napi_env env, napi_value index)
{
    napi_value result = 0;
    napi_get_named_property(env, targetAt(env, index), "label", &result);
    return result;
}

static napi_value freezeAt(napi_env env, napi_value index) { return number(env, !napi_object_freeze(env, targetAt(env, index))); }
static napi_value sealAt(napi_env env, napi_value index) { return number(env, !napi_object_seal(env, targetAt(env, index))); }

static napi_value call(napi_env env, napi_callback_info info)
{
    size_t count = 1;
    napi_value argument;
    void* f;
    napi_get_cb_info(env, info, &count, &argument, 0, &f);
    return ((napi_value (*)(napi_env, napi_value))f)(env, argument);
}

NAPI_MODULE_INIT()
{
#define METHOD(name) { #name, 0, call, 0, 0, 0, napi_enumerable, (void*)name }
    napi_property_descriptor methods[] = {
        METHOD(wrap),
        METHOD(watch),
        METHOD(tag),
        METHOD(finalized),
        METHOD(isWrapped),
        METHOD(isTagged),
        METHOD(refer),
        METHOD(referAndRelease),
        METHOD(targetAt),
        METHOD(label),
        METHOD(labelAt),
        METHOD(rearrange),
        METHOD(prototypeOf),
        METHOD(readByName),
        METHOD(freezeAt),
        METHOD(sealAt),
    };
    napi_define_properties(env, exports, sizeof methods / sizeof *methods, methods);
    return exports;
}
