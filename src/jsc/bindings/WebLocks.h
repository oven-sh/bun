#pragma once

#include "root.h"

namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsFunctionWebLocksEnqueue);
JSC_DECLARE_HOST_FUNCTION(jsFunctionWebLocksTakeDecision);
JSC_DECLARE_HOST_FUNCTION(jsFunctionWebLocksRelease);
JSC_DECLARE_HOST_FUNCTION(jsFunctionWebLocksQuery);
JSC_DECLARE_HOST_FUNCTION(jsFunctionWebLocksThreadId);

} // namespace Bun
