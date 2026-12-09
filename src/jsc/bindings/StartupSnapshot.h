#pragma once

#include "root.h"

// `--build-snapshot` and `--snapshot-blob`. See StartupSnapshotFormat.h.
namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsFunctionCreateUnbufferedMeasure);
JSC_DECLARE_HOST_FUNCTION(jsFunctionIsBuildingSnapshot);
JSC_DECLARE_HOST_FUNCTION(jsFunctionLoadSnapshotBuilder);

namespace StartupSnapshot {

extern bool g_isBuilding;
inline bool isBuilding() { return g_isBuilding; }
bool willRead();
JSC::UnlinkedFunctionExecutable* decodeModule(JSC::VM&, uint32_t id, const JSC::SourceCode&);
extern bool g_isReading;
inline bool isReading() { return g_isReading; }

void willLoadModule(JSC::JSGlobalObject*);
void didLoadModule(JSC::JSGlobalObject*, uint32_t id);
void didCreateBinding(JSC::JSGlobalObject*, uint32_t id, JSC::JSValue);

class ModuleLoadScope {
public:
    ModuleLoadScope(JSC::JSGlobalObject* globalObject, uint32_t id)
    {
        if (isBuilding()) [[unlikely]] {
            m_globalObject = globalObject;
            m_id = id;
            willLoadModule(globalObject);
        }
    }

    ~ModuleLoadScope()
    {
        if (m_globalObject) [[unlikely]]
            didLoadModule(m_globalObject, m_id);
    }

private:
    JSC::JSGlobalObject* m_globalObject { nullptr };
    uint32_t m_id { 0 };
};

} // namespace StartupSnapshot
} // namespace Bun
