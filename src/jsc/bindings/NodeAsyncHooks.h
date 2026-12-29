#pragma once

#include "config.h"
#include "ZigGlobalObject.h"
#include <wtf/PlatformCallingConventions.h>

namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsSetAsyncHooksEnabled);
void beginTrackingAsyncContexts(JSC::JSGlobalObject*);

class JSModuleGraph;

// Around the text of a file that the module loader runs. `graph`: the Bun.ModuleGraph whose file it is, if any.
class FileOfLoaderScope {
    WTF_MAKE_NONCOPYABLE(FileOfLoaderScope);

public:
    FileOfLoaderScope(Zig::GlobalObject*, JSModuleGraph* graph);
    ~FileOfLoaderScope();

private:
    bool m_wasInFileOfLoader;
};

void forgetAsyncContextOfLoadedFile();

}
