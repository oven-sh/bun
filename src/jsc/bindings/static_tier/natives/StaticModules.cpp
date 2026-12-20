// What tells whether the engine would find a module, and what is in a ".env" file.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "isBuiltinModule.h"
#include <sys/stat.h>

namespace Bun::StaticTier::Natives::Modules {

// In src/runtime/cli/static_tier_modules.rs.
extern "C" bool Bun__StaticTier__isHardcodedModule(const char*, size_t);
extern "C" void Bun__StaticTier__parseEnv(const char*, size_t, List*, void (*)(List*, const char*, size_t));

static bool moduleIsBuiltin(StringView name) { return isBuiltinModule(name.toString()); }
// That is also true of the packages that Bun has its own versions of.
static bool moduleIsHardcoded(std::string name) { return Bun__StaticTier__isHardcodedModule(name.data(), name.size()); }
static bool moduleIsMissing(std::string path)
{
    struct stat facts;
    return lstat(path.c_str(), &facts) && (errno == ENOENT || errno == ENOTDIR || errno == EACCES);
}
// Each name, followed by its value.
static Value variablesIn(std::string text)
{
    List found;
    Bun__StaticTier__parseEnv(text.data(), text.size(), &found, [](List* to, const char* part, size_t length) { to->push_back(decode({ part, length })); });
    return found;
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(moduleIsBuiltin), STATIC_NATIVE(moduleIsHardcoded), STATIC_NATIVE(moduleIsMissing), STATIC_NATIVE(variablesIn) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Modules

#endif
