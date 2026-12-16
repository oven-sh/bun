#pragma once

// A snapshot says how the heap of the builder differs from the heap of a process that has just started.
//
// - What the runtime made by itself is not in it. Such a cell has a name: a path from a root (the global object, the
//   exports of a built-in module) that leads to the same cell in any process of the same executable.
// - Every other cell is in it. A function is a place in a source text and a scope: the engine compiles the text, and
//   no code runs.
// - Operations fill the new cells, and change the named ones that the builder changed.
//
// The body is a sequence of `Record`s. One that makes a cell takes the next index, and refers to lower ones only. Those
// come first, then the ones that fill scopes, then the rest: no function of the snapshot can run before its scopes are checked.

#include "root.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/FunctionExecutable.h>
#include <JavaScriptCore/UnlinkedFunctionExecutable.h>

namespace Bun::StartupSnapshot {
using namespace JSC;

enum class Record : uint8_t {
    End,
    String,
    WellKnownSymbol,
    PrivateName,
    RegisteredSymbol,
    LoadModule,
    ModuleBytecode,
    Name,
    Symbol,
    BigInt,
    ProgramCode,
    EvalCode,
    FunctionConstructorCode,
    BuiltinCode,
    InnerCode,
    Executable,
    SymbolTable,
    Scope,
    WithScope,
    StrictEvalScope,
    Function,
    BoundFunction,
    PromiseFunction,
    ProxyRevoke,
    Object,
    Array,
    Arguments,
    ScopedArguments,
    Map,
    Set,
    WeakMap,
    WeakSet,
    WeakRef,
    FinalizationRegistry,
    Date,
    RegExp,
    Error,
    Wrapper,
    ArrayBuffer,
    View,
    Proxy,
    Promise,
    CompletedGenerator,
    CompletedAsyncGenerator,
    ArrayIterator,
    MapIterator,
    SetIterator,
    StringIterator,
    AsyncContextFrame,
    Tuple,
    Native,
    Variables,
    Operations,
};

enum class Edge : uint8_t {
    Intrinsic,
    LinkTimeConstant,
    Module,
    Binding,
    Prototype,
    Property,
    Getter,
    Setter,
    CustomGetter,
    CustomSetter,
    SymbolKey,
    Index,
    Variable,
    FunctionScope,
    NextScope,
    WeakMapValue,
    // A position among innerValues().
    Inner,
};

enum class Operation : uint8_t {
    End,
    SetPrototype,
    DefineValue,
    DefineAccessor,
    Put,
    Delete,
    DefineIndexValue,
    DefineIndexAccessor,
    AppendElements,
    DeleteIndexes,
    SetLength,
    FreezeLength,
    AddBrand,
    PreventExtensions,
    SetSlots,
    SetVariable,
    AddVariable,
    Clear,
    AddEntry,
    RemoveEntry,
    SetLastIndex,
    SetTime,
    SetBytes,
    Settle,
    SetPromiseFlags,
    AddReaction,
    SetOtherResolvingFunction,
    SetField,
    Register,
    AddListener,
    SetMaxListeners,
    ReifiedNames,
    TemplateObject,
    SetHandler,
    Advance,
    Finish,
    Call,
};

enum class ValueTag : uint8_t { Special,
    Int32,
    Double,
    Cell };
enum class SpecialValue : uint8_t { Undefined,
    Null,
    True,
    False,
    Empty };
enum class PromiseFunctionKind : uint8_t { FirstResolve,
    FirstReject,
    Resolve,
    Reject };

static constexpr unsigned publicAttributes = PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum | PropertyAttribute::DontDelete;

// SymbolTable flags
static constexpr uint8_t usesSloppyEvalFlag = 1;
static constexpr uint8_t nestedLexicalScopeFlag = 2;
// ArrayBuffer flags
static constexpr uint8_t sharedFlag = 1;
static constexpr uint8_t resizableFlag = 2;
static constexpr uint8_t detachedFlag = 4;
// View flags
static constexpr uint8_t ownsBytesFlag = 1;
static constexpr uint8_t tracksLengthFlag = 2;
static constexpr uint8_t isBufferFlag = 4;
// Listener flags: `Flags` of EventTarget.rs, and one more
static constexpr uint8_t onceFlag = 4;
static constexpr uint8_t weakFlag = 32;
static constexpr uint8_t prependFlag = 128;
// ReifiedNames flags
static constexpr uint8_t reifiedLengthFlag = 1;
static constexpr uint8_t reifiedNameFlag = 2;
static constexpr uint8_t modifiedLengthFlag = 4;
static constexpr uint8_t modifiedNameFlag = 8;

unsigned numberOfIntrinsics();
JSValue intrinsic(Zig::GlobalObject*, unsigned index);
// Empty for one that this build does not make.
inline JSValue linkTimeConstant(Zig::GlobalObject* globalObject, unsigned index) { return globalObject->m_linkTimeConstants[index].getInitializedOnMainThread(globalObject); }

// What a cell holds outside of its properties, in an order that is the same in every process.
void innerValues(Zig::GlobalObject*, JSCell*, Vector<JSValue>&);

// The type, the listener, its flags and its signal.
static constexpr unsigned valuesPerListener = 4;
bool hasListeners(JSCell*);

// Of an array that native code has just made.
Vector<JSValue> elementsOf(JSValue);

// A native function that keeps what it is given outside of the heap. The calls are made again.
bool isNativeSetter(JSCell*);

// Whether the path leaves what a program can reach. Native functions there trust their callers, so they cannot be moved.
bool isHiddenEdge(Edge, UniquedStringImpl* key, unsigned number);
bool trustsItsCallers(Edge, JSCell*);
// Built-in modules count on what some of their variables hold.
bool canReplaceInBuiltinModule(JSValue old, JSValue);
// Then all of its variables are left alone.
bool readsInternalFieldsOfVariables(JSCell* function);
// The one exception: node:async_hooks keeps `$asyncContext` in this variable. A snapshot can neither set nor shadow it.
static constexpr auto asyncContextVariableName = "asyncContext"_s;
bool isInAsyncHooksModule(FunctionExecutable*);
// Null unless that name resolves to `$asyncContext`.
JSLexicalEnvironment* findAsyncContextScope(Zig::GlobalObject*, JSScope*);

// Of src/js/internal/v8/snapshot_natives.ts
JSValue nativesExport(Zig::GlobalObject*, ASCIILiteral name);

inline bool isPrivateSymbol(JSValue value) { return value && value.isSymbol() && asSymbol(value)->uid().isPrivate(); }

// A program, or a function in the text of one. `executable` and `codeBlock` are the owner's to keep alive.
struct Code {
    ScriptExecutable* executable { nullptr };
    UnlinkedCodeBlock* codeBlock { nullptr };
    // The variables that the arrow functions here read from the function around them, as bits.
    uint8_t arrowVariables { 0 };
    bool isFunction() const { return executable->type() == FunctionExecutableType; }
    FunctionExecutable* function() const { return uncheckedDowncast<FunctionExecutable>(executable); }
};

// The default constructor of a class does not say so itself.
inline bool isInBuiltinCode(FunctionExecutable* executable)
{
    auto* top = dynamicDowncast<FunctionExecutable>(executable->topLevelExecutable());
    return top && top->isBuiltinFunction();
}

// False if the text does not compile.
bool generateCode(Zig::GlobalObject*, Code&);
unsigned numberOfInnerFunctions(const Code&);
UnlinkedFunctionExecutable* innerFunction(const Code&, unsigned index);
Code linkInnerFunction(VM&, const Code& outer, UnlinkedFunctionExecutable*);

Ref<SourceProvider> createSourceProvider(const String& text, const String& url, const String& origin, const TextPosition&, bool isOfCompiledFunction);

// The decoder trusts its input. This ties it to the text that it was made from.
uint64_t checksumOfBytecode(std::span<const uint8_t>, StringView text);
void setBytecodeOfModule(unsigned id, uint64_t checksum, std::span<const uint8_t>);

// The compiler leaves out checks where it knows what the scopes around a function hold. Null if `scope` holds that.
ASCIILiteral findBrokenAssumption(VM&, FunctionExecutable*, uint8_t arrowVariables, JSScope*);
// One that only the compiler reads and writes.
bool isHiddenVariable(VM&, UniquedStringImpl*);

void startRecording(Zig::GlobalObject*);
bool write(Zig::GlobalObject*, bool withCodeCache, Vector<uint8_t>&);
// Null on success.
String read(Zig::GlobalObject*, std::span<const uint8_t>, unsigned& numberOfCodeCaches);

} // namespace Bun::StartupSnapshot
