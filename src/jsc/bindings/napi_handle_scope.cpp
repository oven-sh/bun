#include "napi_handle_scope.h"
#include "napi.h"

#include "ZigGlobalObject.h"
#include "v8/shim/HandleScopeBuffer.h"

namespace Bun {

// for CREATE_METHOD_TABLE
namespace JSCastingHelpers = JSC::JSCastingHelpers;

const JSC::ClassInfo HandleScopeImpl::s_info = {
    "HandleScopeImpl"_s,
    nullptr,
    nullptr,
    nullptr,
    CREATE_METHOD_TABLE(HandleScopeImpl)
};

HandleScopeImpl::HandleScopeImpl(JSC::VM& vm, JSC::Structure* structure, HandleScopeImpl* parent)
    : Base(vm, structure)
    , m_parent(parent)
    , m_depth(parent ? parent->m_depth + 1 : 0)
{
}

HandleScopeImpl::~HandleScopeImpl() = default;

HandleScopeImpl* HandleScopeImpl::create(JSC::VM& vm,
    JSC::Structure* structure,
    HandleScopeImpl* parent)
{
    HandleScopeImpl* buffer = new (NotNull, JSC::allocateCell<HandleScopeImpl>(vm))
        HandleScopeImpl(vm, structure, parent);
    buffer->finishCreation(vm);
    return buffer;
}

template<typename Visitor>
void HandleScopeImpl::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    HandleScopeImpl* thisObject = uncheckedDowncast<HandleScopeImpl>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);

    WTF::Locker locker { thisObject->cellLock() };

    for (auto& handle : thisObject->m_storage) {
        visitor.append(handle);
    }

    if (auto* v8Handles = thisObject->m_v8Handles.get()) {
        v8Handles->visitHandles(visitor);
    }

    if (thisObject->m_parent) {
        visitor.appendUnbarriered(thisObject->m_parent);
    }
    visitor.append(thisObject->m_child);
}

DEFINE_VISIT_CHILDREN(HandleScopeImpl);

void HandleScopeImpl::append(JSC::JSValue val)
{
    auto locker = lockDuringMarking();
    m_storage.append(Slot(vm(), this, val));
}

bool HandleScopeImpl::escape(JSC::JSValue val)
{
    if (!m_escapeSlot) {
        return false;
    }

    m_escapeSlot->set(vm(), m_parent, val);
    m_escapeSlot = nullptr;
    return true;
}

HandleScopeImpl::Slot* HandleScopeImpl::reserveSlot()
{
    auto locker = lockDuringMarking();
    m_storage.append(Slot());
    return &m_storage.last();
}

v8::shim::HandleScopeBuffer& HandleScopeImpl::attachV8Handles(v8::Isolate* isolate)
{
    if (!m_spareV8Handles) [[unlikely]] {
        m_spareV8Handles = makeUnique<v8::shim::HandleScopeBuffer>(this, isolate);
    }
    m_spareV8Handles->open();
    auto locker = lockDuringMarking();
    m_v8Handles.swap(m_spareV8Handles);
    return *m_v8Handles;
}

void HandleScopeImpl::releaseHandles()
{
    if (m_v8Handles) {
        m_v8Handles->close(m_parent);
        auto locker = lockDuringMarking();
        m_v8Handles.swap(m_spareV8Handles);
    }
    if (!m_storage.isEmpty()) {
        auto locker = lockDuringMarking();
        m_storage.clear();
    }
    m_escapeSlot = nullptr;
}

NEVER_INLINE HandleScopeImpl* HandleScopeImpl::createNested(Zig::GlobalObject* globalObject, HandleScopeImpl* parent)
{
    auto& vm = JSC::getVM(globalObject);
    auto* impl = create(vm, globalObject->HandleScopeImplStructure(), parent);
    if (!parent) {
        globalObject->m_outermostHandleScopeImpl.set(vm, globalObject, impl);
    } else if (impl->m_depth < reusedDepth) {
        parent->m_child.set(vm, parent, impl);
    }
    return impl;
}

HandleScopeImpl* HandleScopeImpl::open(Zig::GlobalObject* globalObject, bool escapable)
{
    auto& vm = JSC::getVM(globalObject);
    // Do not create a new handle scope while a finalizer is in progress
    // This state is possible because we call napi finalizers immediately
    // so a finalizer can be called while an allocation is in progress.
    // An example where this happens:
    // 1. Use the `sqlite3` package
    // 2. Do an allocation in a hot code path
    // 3. the napi_ref finalizer is called while the constructor is running
    // 4. The finalizer creates a new handle scope (yes, it should not do that. No, we can't change that.)
    if (vm.heap.mutatorState() == JSC::MutatorState::Sweeping) {
        return nullptr;
    }

    auto* parent = globalObject->m_currentHandleScopeImpl.get();
    auto* impl = parent ? parent->m_child.get() : globalObject->m_outermostHandleScopeImpl.get();
    if (!impl) [[unlikely]] {
        impl = createNested(globalObject, parent);
    }
    if (escapable) {
        impl->m_escapeSlot = parent->reserveSlot();
    }
    globalObject->m_currentHandleScopeImpl.set(vm, globalObject, impl);
    return impl;
}

void HandleScopeImpl::close(Zig::GlobalObject* globalObject, HandleScopeImpl* current)
{
    NAPI_LOG_CURRENT_FUNCTION;
    // napi handle scopes may be null pointers if created inside a finalizer
    if (!current) {
        return;
    }
    RELEASE_ASSERT_WITH_MESSAGE(current == globalObject->m_currentHandleScopeImpl.get(),
        "Unbalanced handle scope opens and closes");
    if (auto* parent = current->parent()) {
        globalObject->m_currentHandleScopeImpl.set(globalObject->vm(), globalObject, parent);
    } else {
        globalObject->m_currentHandleScopeImpl.clear();
    }
    current->releaseHandles();
}

NapiHandleScope::NapiHandleScope(Zig::GlobalObject* globalObject)
    : m_impl(HandleScopeImpl::open(globalObject, false))
    , m_globalObject(globalObject)
{
}

NapiHandleScope::~NapiHandleScope()
{
    HandleScopeImpl::close(m_globalObject, m_impl);
}

extern "C" HandleScopeImpl* NapiHandleScope__open(napi_env env, bool escapable)
{
    return HandleScopeImpl::open(env->globalObject(), escapable);
}

extern "C" void NapiHandleScope__close(napi_env env, HandleScopeImpl* current)
{
    return HandleScopeImpl::close(env->globalObject(), current);
}

extern "C" HandleScopeImpl* HandleScopeImpl__open(Zig::GlobalObject* globalObject)
{
    return HandleScopeImpl::open(globalObject, false);
}

extern "C" void HandleScopeImpl__close(Zig::GlobalObject* globalObject, HandleScopeImpl* current)
{
    return HandleScopeImpl::close(globalObject, current);
}

extern "C" void NapiHandleScope__append(napi_env env, JSC::EncodedJSValue value)
{
    // Match toNapi() in napi.h: non-cell values need no rooting, and the
    // current handle scope is null when a finalizer runs immediately during
    // sweep (HandleScopeImpl::open returns nullptr while the mutator is
    // sweeping).
    JSC::JSValue v = JSC::JSValue::decode(value);
    if (!v.isCell())
        return;
    if (auto* scope = env->globalObject()->m_currentHandleScopeImpl.get())
        scope->append(v);
}

extern "C" bool NapiHandleScope__escape(HandleScopeImpl* handleScope, JSC::EncodedJSValue value)
{
    return handleScope->escape(JSC::JSValue::decode(value));
}

} // namespace Bun
