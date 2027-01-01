// An addon with external strings whose characters its cleanup hook takes away.
#define NAPI_EXPERIMENTAL
#include <node_api.h>
#include <poll.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>

enum { SIZE = 1 << 16 };
static int ends[2];
static char own[] = "finalized";

static void hook(void *characters) {
  mprotect(characters, SIZE, PROT_NONE);
  close(ends[0]);
}

static void finalize(node_api_basic_env env, void *data, void *hint) { own[0] = '?'; }

int is_writing(void) { return poll(&(struct pollfd){ends[0], POLLIN}, 1, 0) > 0; }

NAPI_MODULE_INIT() {
  napi_value value;
  bool copied[3];
  void *characters = mmap(0, SIZE, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
  memset(characters, 'a', SIZE);
  if (pipe(ends))
    return 0;
  napi_add_env_cleanup_hook(env, hook, characters);
  node_api_create_external_string_latin1(env, characters, SIZE, 0, 0, &value, &copied[0]);
  napi_set_named_property(env, exports, "latin1", value);
  node_api_create_external_string_utf16(env, characters, SIZE / 2, 0, 0, &value, &copied[1]);
  napi_set_named_property(env, exports, "utf16", value);
  node_api_create_external_string_latin1(env, own, NAPI_AUTO_LENGTH, finalize, 0, &value, &copied[2]);
  napi_set_named_property(env, exports, "finalized", value);
  napi_get_boolean(env, !copied[0] && !copied[1] && !copied[2] && own[0] == 'f', &value);
  napi_set_named_property(env, exports, "stillOwnsCharacters", value);
  napi_create_int32(env, ends[1], &value);
  napi_set_named_property(env, exports, "fd", value);
  return exports;
}
