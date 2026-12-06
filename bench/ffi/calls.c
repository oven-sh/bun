#include <stdint.h>
#include <string.h>

#ifdef _WIN32
#define EXPORT __declspec(dllexport)
#else
#define EXPORT
#endif

EXPORT void noop(void) {}
EXPORT int32_t add_i32(int32_t a, int32_t b) { return a + b; }
EXPORT double add_f64(double a, double b) { return a + b; }
EXPORT int64_t add_i64(int64_t a, int64_t b) { return a + b; }
EXPORT int32_t first_byte(const uint8_t *bytes) { return bytes[0]; }
EXPORT int32_t string_length(const char *string) { return (int32_t)strlen(string); }
EXPORT int32_t call_back(int32_t (*callback)(int32_t), int32_t value) { return callback(value); }
