// UTS #46 of the ICU that JavaScriptCore uses, for Rust.

#include "root.h"
#include <unicode/uchar.h>
#include <unicode/uidna.h>

#if __has_include(<unicode/unorm2.h>)
#include <unicode/unorm2.h>
#else
// macOS: libicucore exports these functions under these names, but the SDK has no header for them.
extern "C" {
typedef struct UNormalizer2 UNormalizer2;
typedef enum { UNORM2_COMPOSE } UNormalization2Mode;
const UNormalizer2* unorm2_getInstance(const char* packageName, const char* name, UNormalization2Mode, UErrorCode*);
UBool unorm2_isNormalized(const UNormalizer2*, const UChar*, int32_t length, UErrorCode*);
}
#endif

extern "C" const UIDNA* Bun__UIDNA__open(uint32_t options)
{
    UErrorCode status = U_ZERO_ERROR;
    UIDNA* idna = uidna_openUTS46(options, &status);
    return U_SUCCESS(status) ? idna : nullptr;
}

/// Returns the length of the result, which is written to `out` if it fits in `capacity`.
extern "C" int32_t Bun__UIDNA__convert(const UIDNA* idna, bool toASCII, const UChar* name, int32_t length, UChar* out, int32_t capacity, uint32_t* errors, UErrorCode* status)
{
    UIDNAInfo info = UIDNA_INFO_INITIALIZER;
    int32_t written = (toASCII ? uidna_nameToASCII : uidna_nameToUnicode)(idna, name, length, out, capacity, &info, status);
    *errors = info.errors;
    return written;
}

extern "C" const UNormalizer2* Bun__UNormalizer2__uts46()
{
    UErrorCode status = U_ZERO_ERROR;
    const UNormalizer2* normalizer = unorm2_getInstance(nullptr, "uts46", UNORM2_COMPOSE, &status);
    return U_SUCCESS(status) ? normalizer : nullptr;
}

/// Negative on failure.
extern "C" int8_t Bun__UNormalizer2__isNormalized(const UNormalizer2* normalizer, const UChar* text, int32_t length)
{
    UErrorCode status = U_ZERO_ERROR;
    bool isNormalized = unorm2_isNormalized(normalizer, text, length, &status);
    return U_SUCCESS(status) ? isNormalized : -1;
}
