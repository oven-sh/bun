#pragma once

#include "root.h"

// bun_telemetry::ENABLED, an AtomicU32 with a bit for each bun_telemetry::Instrument.
extern "C" uint32_t Bun__Telemetry__enabled;
extern "C" const uint32_t Bun__Telemetry__sqliteBit;

namespace Bun::Telemetry {

ALWAYS_INLINE bool isEnabled(uint32_t instrumentBit) { return __atomic_load_n(&Bun__Telemetry__enabled, __ATOMIC_ACQUIRE) & instrumentBit; }

void addValuesOfOtel(JSC::VM&, JSC::JSGlobalObject*, JSC::JSObject* otel);

}
