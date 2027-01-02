// The system's ICU4C derives its default locale lazily (on POSIX from LC_ALL /
// LC_MESSAGES / LANG). When that value does not parse, for example
// LANG=abcdefghijkl or a modifier too long to become a variant, the derivation
// leaves the default unset and icu::Locale::getDefault() returns a null
// reference, so the first ucal_open / ucol_open (Date#toString, localeCompare,
// any Intl constructor) crashes inside ICU.
//
// Set the default to en_US, the locale Bun reports anyway, then let ICU derive
// it from the environment as it would have done lazily. A failed derivation
// keeps the previous default, so the environment is only ever parsed by ICU's
// own code and a value it accepts behaves exactly as before.
//
// src/icu does the same when the default locale is first asked for.

#include "root.h"

#if OS(DARWIN) || defined(BUN_SYSTEM_ICU)

#include <unicode/utypes.h>

// Apple's SDK has no <unicode/uloc.h>; utypes.h supplies U_CAPI + renaming.
U_CAPI void U_EXPORT2 uloc_setDefault(const char* localeID, UErrorCode* status);

extern "C" void Bun__ensureICUDefaultLocale()
{
    UErrorCode status = U_ZERO_ERROR;
    uloc_setDefault("en_US", &status);
    uloc_setDefault(nullptr, &status);
}

#endif

#if !OS(WINDOWS)

#include <wtf/Language.h>
#include <wtf/text/StringBuilder.h>

// The language, script and region of `language[_script][_territory][.codeset][@modifier]`. Empty for C, POSIX and what is no locale.
static String languageTagOfPOSIXLocale(StringView locale)
{
    locale = locale.left(std::min<size_t>({ locale.find('.'), locale.find('@'), locale.length() }));
    StringBuilder tag;
    auto takeSubtag = [&](unsigned length, bool (*isAllowed)(char16_t)) {
        if (locale.length() < length || (locale.length() > length && locale[length] != '_' && locale[length] != '-'))
            return false;
        for (unsigned i = 0; i < length; i++) {
            if (!isAllowed(locale[i]))
                return false;
        }
        tag.append(tag.isEmpty() ? ""_s : "-"_s, locale.left(length));
        locale = locale.substring(length + 1);
        return true;
    };
    if (!takeSubtag(2, isASCIILower) && !takeSubtag(3, isASCIILower))
        return {};
    takeSubtag(4, isASCIIAlpha);
    if (!takeSubtag(2, isASCIIAlpha))
        takeSubtag(3, isASCIIDigit);
    return tag.toString();
}

// Node's default locale is ICU's. Asking ICU for it here would page ICU in at every start.
extern "C" void Bun__useLocaleOfEnvironment()
{
    for (const char* name : { "LC_ALL", "LC_MESSAGES", "LANG" }) {
        const char* value = getenv(name);
        if (!value || !*value)
            continue;
        String tag = languageTagOfPOSIXLocale(StringView::fromLatin1(value));
        // In these JSC makes a dotless i of "I".toLocaleLowerCase(). V8 gives "i", so code that calls it on identifiers works in Node.
        bool hasDotlessI = tag == "tr"_s || tag == "az"_s || tag.startsWith("tr-"_s) || tag.startsWith("az-"_s);
        if (!tag.isEmpty() && !hasDotlessI)
            WTF::overrideUserPreferredLanguages({ tag.releaseImpl() });
        return;
    }
}

#endif
