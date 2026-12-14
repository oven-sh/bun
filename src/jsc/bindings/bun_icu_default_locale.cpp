// ICU derives its default locale lazily (on POSIX from LC_ALL / LC_MESSAGES /
// LANG). When that value does not parse, for example LANG=abcdefghijkl or a
// modifier too long to become a variant, the derivation leaves the default
// unset and icu::Locale::getDefault() returns a null reference, so the first
// ucal_open / ucol_open (Date#toString, localeCompare, any Intl constructor)
// crashes inside ICU.
//
// Set the default to en_US, the locale Bun reports anyway, then let ICU derive
// it from the environment as it would have done lazily. A failed derivation
// keeps the previous default, so the environment is only ever parsed by ICU's
// own code and a value it accepts behaves exactly as before.

#include "root.h"

#include "BunGlobalScope.h"
#include "BunString.h"

#include <JavaScriptCore/IntlObject.h>
#include <atomic>
#include <unicode/utypes.h>
#include <wtf/Language.h>
#include <wtf/TriState.h>

// Apple's SDK has no <unicode/uloc.h>; utypes.h supplies U_CAPI + renaming.
U_CAPI void U_EXPORT2 uloc_setDefault(const char* localeID, UErrorCode* status);

extern "C" void Bun__ensureICUDefaultLocale()
{
    UErrorCode status = U_ZERO_ERROR;
    uloc_setDefault("en_US", &status);
    uloc_setDefault(nullptr, &status);
}

#if !OS(DARWIN) && !defined(BUN_SYSTEM_ICU)

U_CAPI const char* U_EXPORT2 uloc_getDefault(void);
U_CAPI UBool U_EXPORT2 U_ICU_ENTRY_POINT_RENAME(bun_isLanguageRemoved)(const char* localeID, UErrorCode* status);

static TriState isLanguageRemoved(const WTF::String& language)
{
    // What JSC::defaultLocale makes of it: "yi" of "ji", and the default of ICU of what is no language tag.
    auto tag = JSC::canonicalizeUnicodeLocaleID(makeLossyASCIICString(language));
    if (tag.isEmpty())
        tag = JSC::languageTagForLocaleID(uloc_getDefault());
    if (tag.isEmpty())
        return TriState::Indeterminate;
    UErrorCode status = U_ZERO_ERROR;
    bool result = U_ICU_ENTRY_POINT_RENAME(bun_isLanguageRemoved)(makeLossyASCIICString(tag).data(), &status);
    return U_SUCCESS(status) ? triState(result) : TriState::Indeterminate;
}

WTF::String Bun::GlobalScope::defaultLanguage()
{
    // WTF asks the system once.
    static std::atomic<WTF::StringImpl*> known { nullptr };
    if (auto* language = known.load()) [[likely]]
        return language;

    auto language = WTF::defaultLanguage();
    auto state = isLanguageRemoved(language);
    if (state == TriState::Indeterminate)
        return language;
    if (state == TriState::True)
        language = "en-US"_s;
    Ref shared = makeThreadShareable(*language.impl());
    WTF::StringImpl* none = nullptr;
    if (known.compare_exchange_strong(none, shared.ptr()))
        shared->ref(); // `known` keeps it for good.
    return shared;
}

#endif
