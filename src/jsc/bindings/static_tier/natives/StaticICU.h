// For the natives that call ICU.
#pragma once

#include "Natives.h"
#include <numeric>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/unicode/icu/ICUHelpers.h>

extern "C" void Bun__ensureICUDefaultLocale();

namespace Bun::StaticTier::Natives {

inline UErrorCode startICU()
{
#ifdef BUN_SYSTEM_ICU
    [[maybe_unused]] static bool isDone = (Bun__ensureICUDefaultLocale(), true);
#endif
    return U_ZERO_ERROR;
}
// Keeps the latest objects of one kind, so that none needs a finalizer. Null on a failure.
template<auto close> auto* cached(const String& key, auto open)
{
    UErrorCode error = startICU();
    using Kept = std::unique_ptr<std::remove_pointer_t<decltype(open(&error))>, ICUDeleter<close>>;
    static NeverDestroyed<HashMap<String, Kept>> all;
    // It grows when it is asked for one that it has dropped, since the program then has more in use.
    static NeverDestroyed<HashSet<unsigned>> dropped;
    constexpr unsigned least = 32, most = 1024;
    if (auto found = all->find(key); found != all->end())
        return found->value.get();
    if (all->size() >= (dropped->remove(key.hash()) ? most : least)) {
        auto victim = all->random();
        if (dropped->size() >= most)
            dropped->clear();
        dropped->add(victim->key.hash());
        all->remove(victim);
    }
    auto make = [&] {
        Kept made(open(&error));
        return U_SUCCESS(error) ? std::move(made) : nullptr;
    };
    return all->ensure(key, make).iterator->value.get();
}
// The same for a key in parts. A program mostly asks for the one that it has just had.
template<auto close> auto* cached(std::initializer_list<StringView> parts, auto open)
{
    static NeverDestroyed<String> key;
    static decltype(cached<close>(String(), open)) latest;
    auto rest = key->is8Bit() ? key->span8() : std::span<const Latin1Character>();
    auto comesNext = [&](StringView part) {
        size_t length = part.length();
        if (!part.is8Bit() || rest.size() <= length || rest[length] != '\n' || !WTF::equal(rest.data(), part.span8()))
            return false;
        return rest = rest.subspan(length + 1), true;
    };
    if (std::ranges::all_of(parts, comesNext) && rest.empty())
        return latest;
    StringBuilder joined;
    joined.reserveCapacity(std::accumulate(parts.begin(), parts.end(), 0u, [](unsigned sum, StringView part) { return sum + part.length() + 1; }));
    for (StringView part : parts)
        joined.append(part, '\n');
    return latest = cached<close>(key.get() = joined.toString(), open);
}
Value produced(auto f, auto... arguments)
{
    Vector<char16_t, 64> out;
    return U_SUCCESS(callBufferProducingFunction(f, arguments..., out)) ? Value(String(StringImpl::create8BitIfPossible(out.span()))) : Value();
}

} // namespace Bun::StaticTier::Natives
