#pragma once

namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsFunctionNodeEventsGetEventListeners);
JSC_DECLARE_HOST_FUNCTION(jsFunctionEventTargetGetMaxListeners);
JSC_DECLARE_HOST_FUNCTION(jsFunctionEventTargetSetMaxListeners);
JSC_DECLARE_HOST_FUNCTION(jsFunctionCallAbortListener);
JSC::JSValue createNodeEventTargetBinding(Zig::GlobalObject*);

}
