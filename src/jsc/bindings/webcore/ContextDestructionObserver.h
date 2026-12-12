

#pragma once

#include "root.h"
#include "GeneratedDomContext.h"
#include <wtf/AbstractRefCountedAndCanMakeWeakPtr.h>

namespace WebCore {

class ContextDestructionObserver : public AbstractRefCountedAndCanMakeWeakPtr<ContextDestructionObserver> {

public:
    // Null once it is destroyed.
    ScriptExecutionContext* scriptExecutionContext() const { return m_context.get(); }

protected:
    explicit ContextDestructionObserver(ScriptExecutionContext* context)
        : m_context(*context)
    {
    }

private:
    ScriptExecutionContext::Weak m_context;
};

}
