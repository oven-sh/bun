#include "config.h"
#include "PyCAPI.h"

#if !OS(WINDOWS)
#include "AllowingThreads.h"
#include "SystemLibrary.h"
#include <unistd.h>
#include <wtf/threads/BinarySemaphore.h>

extern "C" int (*PyOS_InputHook)();

namespace JSC::Py {

// Sizes have 32 bits in Tcl 8 and 64 in Tcl 9, where they take the room of padding.
struct TclObject {
    void ref() { ++count; }
    void deref() { count > 1 ? void(--count) : CALL_IN(tcl, void, TclFreeObj, this); }
    std::string_view text()
    {
        ssize size = 0;
        const char* characters = CALL_IN(tcl, const char*, Tcl_GetStringFromObj, this, &size);
        return { characters, static_cast<size_t>(size) };
    }
    int count;
    char* bytes;
    int length;
    const char** type; // The name comes first.
    double number;
};
struct BigNumber {
    int used, allocated, isNegative;
    void* digits;
};
#define TCL(name, ...) CALL_IN(tcl, int, Tcl_##name, __VA_ARGS__)
#define TCL_OBJECT(name, ...) CALL_IN(tcl, TclObject*, Tcl_##name, __VA_ARGS__)
#define TCL_POINTER(name, ...) CALL_IN(tcl, void*, Tcl_##name, __VA_ARGS__)
enum { Failed = 1, GlobalOnly = 1, Readable = 2, DontWait = 2, LeavesMessage = 0x200, NoEvaluation = 0x10000, GlobalAndDirect = 0x60000 };

static int majorVersion, busyWaitInterval = 20;
static bool quitsMainLoop, isThreaded;
PY_STATIC(errorInCommand)
static JSValue tclError() { return LAZY(newExceptionType("_tkinter.TclError")); }
// What Tcl refers to. It outlasts the modules.
static PyDict* kept() { return asDict(asTuple(LAZY(tupleOf(newDict())))->at(0)); }
static JSValue keyOf(const void* address) { return pyInt(std::bit_cast<intptr_t>(address)); }

// Without support for threads, one at a time may be in Tcl.
static Lock tclLock;
static thread_local bool holdsLock;
static bool holdLock(bool holds) WTF_IGNORES_THREAD_SAFETY_ANALYSIS { return isThreaded || holds == holdsLock ? void() : holds ? tclLock.lock() : tclLock.unlock(), std::exchange(holdsLock, holds); }
struct InTcl {
    ~InTcl() { holdLock(false); }
    auto run(const auto& function) { return allowingThreads([&] { return holdLock(true), function(); }); }
};
struct OutsideTcl {
    ~OutsideTcl() { holdLock(held); }
    bool held { holdLock(false) };
};
struct InPython : OutsideTcl, Attached { };
static bool unlessFailed(JSValue result) { return result || (errorInCommand() = takeError(), false); }

static JSString* decodeTcl(std::string_view text)
{
    if (JSString* result = decodeUTF8(bytesOf(text)); result || !swallow(ty().UnicodeDecodeError))
        return result;
    Vector<uint8_t> usual(text.size());
    size_t size = 0;
    for (auto *c = byteCast<uint8_t>(text.data()), *end = c + text.size(); c < end;) {
        if (*c == 0xc0 && c[1] == 0x80)
            usual[size++] = 0, c += 2;
        else if (*c == 0xed && c[1] >> 4 == 10 && c[2] >> 6 == 2 && c[3] == 0xed && c[4] >> 4 == 11 && c[5] >> 6 == 2) {
            U8_APPEND_UNSAFE(usual, size, 0x10000 + ((c[1] & 15) << 16 | (c[2] & 63) << 10 | (c[4] & 15) << 6 | (c[5] & 63)));
            c += 6;
        } else
            usual[size++] = *c++;
    }
    return decodeUTF8(usual.span().first(size), "surrogateescape");
}
static TclObject* newText(std::string_view text) { return TCL_OBJECT(NewStringObj, text.data(), text.size()); }

struct PyTclObject : PyObject {
    PY_CELL(PyTclObject, PyObject)
    PY_FIELDS(JSString*, string)
    void willDie() { value = nullptr; }
    bool needsFinalizing() const { return !!value; }
    RefPtr<TclObject> value;
};
PY_TYPE(tclobj, "_tkinter.Tcl_Obj", PyTclObject, object)
static TclObject* wrappedBy(JSValue value) { return isExactly(value, TYPE(tclobj)) ? as<PyTclObject>(value)->value.get() : nullptr; }
SLOT(tclobj, tp_str)(PyTclObject* self) { return self->string.get() ?: decodeTcl(self->value->text()); }
SLOT(tclobj, tp_repr)(PyTclObject* self) { return format("<%s object: %R>", *self->value->type, TRY(tclobj_tp_str(self))); }
SLOT(tclobj, tp_richcompare)(PyTclObject* self, JSValue other, CompareOp op) { return richCompare(pyInt(self->value->text().compare(TRY_OR(return NotImplemented, wrappedBy(other))->text())), pyInt(0), op); }
GETTER(tclobj, typename)(PyTclObject* self) { return decodeTcl(*self->value->type); }
GETTER(tclobj, string)(PyTclObject* self) { return self->string = asStr(TRY(tclobj_tp_str(self))), self->string; }

using TclObjects = Vector<RefPtr<TclObject>, 16>;
static RefPtr<TclObject> toTcl(JSValue);
static bool toTcl(Values values, TclObjects& result, const char* kind)
{
    TRY(values.size() <= UINT_MAX / sizeof(void*) || overflowError("%s is too long", kind));
    for (JSValue value : values)
        result.append(TRY(toTcl(value)));
    return true;
}
static RefPtr<TclObject> toTcl(JSValue value)
{
    if (isBytes(value))
        return asBytesObject(value)->size() < INT_MAX ? TCL_OBJECT(NewByteArrayObj, asBytesObject(value)->data(), asBytesObject(value)->size()) : overflowError("bytes object is too long");
    if (int overflow; value.isBoolean() || isExactInt(value)) {
        if (int64_t number = *toInt64(value, overflow); !overflow)
            return TCL_OBJECT(NewWideIntObj, number);
        BigNumber big;
        return TCL(GetBignumFromObj, nullptr, RefPtr(newText(TRY(utf8(TRY(intToStr(value, 16)))).view())).get(), &big) ? memoryError() : TCL_OBJECT(NewBignumObj, &big);
    }
    if (isFloat(value))
        return TCL_OBJECT(NewDoubleObj, floatValue(value));
    if (TclObjects items; isTuple(value) || givesList(value))
        return checkStack("") && toTcl((isTuple(value) ? asTuple(value) : TRY(asList(value)->toTuple()))->span(), items, isTuple(value) ? "tuple" : "list") ? TCL_OBJECT(NewListObj, items.size(), items.begin()) : nullptr;
    if (!isStr(value))
        return RefPtr(wrappedBy(value)) ?: toTcl(TRY(str(value)));
    std::string text;
    for (uint8_t byte : TRY(encodeUTF8(value, "surrogateescape"))->span())
        byte ? text += byte : text += "\xc0\x80";
    return text.size() <= INT_MAX ? newText(text) : overflowError("string is too long");
}

struct Text : CString { };
static bool convert(JSValue value, Text& result, Parameter parameter) { return convert(value, static_cast<CString&>(result), parameter) && (result.length() < INT_MAX || overflowError("string is too long")); }
struct VariableName : Text { };
static bool convert(JSValue value, VariableName& result, Parameter parameter)
{
    if (isStr(value))
        return convert(value, static_cast<Text&>(result), parameter);
    TRY(isBytes(value) || wrappedBy(value) || typeError("must be str, bytes or Tcl_Obj, not %.50s", value));
    return !(result = { isBytes(value) ? textOf(asBytesObject(value)->span()) : wrappedBy(value)->text() }).view().contains('\0') || valueError("embedded null byte");
}

static int handleEventsAtPrompt()
{
    static bool hasInput;
    Attached attached;
    errorInCommand() = JSValue(), hasInput = false;
    TCL(CreateFileHandler, fileno(stdin), +Readable, +[](void*, int) { hasInput = true, TCL(DeleteFileHandler, fileno(stdin)); }, nullptr);
    while (!hasInput) {
        InTcl().run([] { return TCL(DoOneEvent, +DontWait) || (holdLock(false), usleep(busyWaitInterval * 1000)); });
        if (errorInCommand())
            restoreError(errorInCommand().take()), printError();
    }
    return 0;
}

struct PyTkApp : PyObject {
    PY_CELL(PyTkApp, PyObject)
    PY_FIELDS(JSValue, tracer)
    void willDie()
    {
        if (isAtHome())
            InTcl().run([&] { return TCL(DeleteInterp, interpreter); });
        else if (!warn(ty().RuntimeWarning, STR("the Tcl interpreter is leaked because it was deallocated in a thread other than the one it was created in (see gh-83274)")))
            reportUnraisable("Exception ignored while finalizing a Tcl interpreter");
        if (interpreter = nullptr; PyOS_InputHook == handleEventsAtPrompt && !CALL_IN(tk, int, Tk_GetNumMainWindows))
            PyOS_InputHook = nullptr;
    }
    bool needsFinalizing() const { return interpreter; }
    bool isAtHome() { return !isThreaded || thread == TCL_POINTER(GetCurrentThread); }
    bool mustBeAtHome() { return isAtHome() || runtimeError("Calling Tcl from different apartment"); }
    bool canBeReached()
    {
        for (int i = 0; i < 10 && !isAtHome() && !isDispatching; ++i)
            allowingThreads([] { return usleep(100000); });
        return isAtHome() || isDispatching || runtimeError("main thread is not in main loop");
    }
    JSValue atHome(const ScopedLambda<JSValue()>&);
    bool trace(auto... words) { PoolScope poolScope; return !tracer || call(tracer, tupleOf(word(words)...)); }
    bool traceAt(int flags, auto... words) { return flags & GlobalOnly ? trace("uplevel", "#0", words...) : trace(words...); }
    static JSValue word(const char* text) { return newStr(text); }
    static JSValue word(JSValue value) { return value; }
    TclObject* result() { return TCL_OBJECT(GetObjResult, interpreter); }
    Failure fail() { return raiseObject(tclError(), TRY(decodeTcl(result()->text()))); }
    JSValue run(const auto& function, const auto& outcome)
    {
        InTcl scope;
        return scope.run(function) == Failed ? fail() : JSValue(outcome());
    }
    JSValue runForText(const auto& function) { return run(function, [&] { return decodeTcl(result()->text()); }); }
    JSValue integer(TclObject* value)
    {
        BigNumber big;
        TRY(!TCL(GetBignumFromObj, interpreter, value, &big) || fail());
        bool isNegative = std::exchange(big.isNegative, 0);
        RefPtr magnitude = TCL_OBJECT(NewBignumObj, &big), digits = TCL_OBJECT(Format, nullptr, "%llx", 1L, &magnitude);
        return isNegative ? negative(intFromString(digits->text(), 16)) : intFromString(digits->text(), 16);
    }
    template<typename T> std::optional<T> get(const char* function, auto* source)
    {
        T value;
        return callAddress<int>(tcl.find(function), interpreter, source, &value) == Failed ? fail() : std::optional(value);
    }
    template<typename T> std::optional<T> evaluate(const char* function, const char* expression)
    {
        T value;
        return mustBeAtHome() && trace("expr", expression) && run([&] { return callAddress<int>(tcl.find(function), interpreter, expression, &value); }, [] { return None; }) ? std::optional(value) : std::nullopt;
    }
    JSValue items(TclObject* list)
    {
        ssize count = 0;
        TclObject** all;
        TRY((!TCL(ListObjGetElements, interpreter, list, &count, &all) || fail()) && checkStack(""));
        PyTuple* tuple = TRY(newTuple(count));
        for (ssize i = 0; i < count; ++i)
            tuple->set(i, TRY(fromTcl(all[i])));
        return tuple;
    }
    JSValue fromTcl(RefPtr<TclObject> value, int objectsFrom = INT_MIN);
    void set(const char* name, const char* value, const char* element = nullptr) { TCL(SetVar2, interpreter, name, element, value, +GlobalOnly); }
    void* interpreter;
    void* thread;
    void* pixelType;
    int wantsObjects;
    std::atomic<bool> isDispatching { false };
};
JSValue PyTkApp::fromTcl(RefPtr<TclObject> value, int objectsFrom)
{
    std::string_view type = value->type && wantsObjects >= objectsFrom && value->type != pixelType ? *value->type : "string";
    if (type == "string" || type == "utf32string")
        return decodeTcl(value->text());
    if (type == "boolean" || type == "booleanString")
        return pyBool(TRY(get<int>("Tcl_GetBooleanFromObj", value.get())));
    if (ssize size = 0; type == "bytearray") {
        auto* data = majorVersion > 8 ? CALL_IN(tcl, uint8_t*, Tcl_GetBytesFromObj, nullptr, value.get(), &size) : CALL_IN(tcl, uint8_t*, Tcl_GetByteArrayFromObj, value.get(), &size);
        return newBytes(Bytes(data, size));
    }
    if (int64_t number; type == "int" || type == "wideInt" || type == "bignum")
        return type == "bignum" || TCL(GetWideIntFromObj, nullptr, value.get(), &number) ? integer(value.get()) : pyInt(number);
    if (type == "double" || type == "list")
        return type == "list" ? items(value.get()) : pyFloat(value->number);
    auto* wrapper = make<PyTclObject>(TYPE(tclobj));
    return wrapper->value = value, watch(wrapper), wrapper;
}
JSValue PyTkApp::atHome(const ScopedLambda<JSValue()>& function)
{
    if (isAtHome())
        return function();
    BinarySemaphore isDone;
    struct Event {
        int (*handle)(Event*, int);
        void* next;
        const ScopedLambda<JSValue()>& function;
        BinarySemaphore& isDone;
    };
    auto* event = new (TRY(TCL_POINTER(AttemptAlloc, sizeof(Event)) ?: memoryError())) Event { [](Event* event, int) {
        InPython scope;
        JSValue result = event->function();
        kept()->set(keyOf(&event->isDone), tupleOf(orNone(result), orNone(takeError())));
        return event->isDone.signal(), 1;
    }, nullptr, function, isDone };
    allowingThreads([&] { TCL(ThreadQueueEvent, thread, event, 0), TCL(ThreadAlert, thread), isDone.wait(); });
    PyTuple* outcome = asTuple(*kept()->pop(keyOf(&isDone)));
    return isNone(outcome->at(1)) ? outcome->at(0) : restoreError(outcome->at(1));
}

PY_TYPE(tkapp, "_tkinter.tkapp", PyTkApp, object)
DEF(tkapp, call)(PyTkApp* self, Values args)
{
    if (args.size() == 1 && isTuple(args[0]))
        args = asTuple(args[0])->span();
    return !self->canBeReached() ? JSValue() : self->atHome([&] -> JSValue {
        TclObjects words;
        TRY((!self->tracer || SUCCEEDS(call(self->tracer, newTuple(args)))) && toTcl(args.first(std::ranges::find(args, None) - args.begin()), words, "tuple"));
        return self->run([&] { return TCL(EvalObjv, self->interpreter, words.size(), words.begin(), +GlobalAndDirect); }, [&] { return self->wantsObjects ? self->fromTcl(self->result()) : decodeTcl(self->result()->text()); });
    });
}
DEF(tkapp, eval)(PyTkApp* self, Text& script) { return self->mustBeAtHome() && self->trace("eval", script) ? self->runForText([&] { return TCL(EvalEx, self->interpreter, script.data(), -1L, 0); }) : JSValue(); }
DEF(tkapp, evalfile)(PyTkApp* self, Text& name) { return self->mustBeAtHome() && self->trace("source", name) ? self->runForText([&] { return TCL(EvalFile, self->interpreter, name.data()); }) : JSValue(); }
DEF(tkapp, record)(PyTkApp* self, Text& script)
{
    return self->mustBeAtHome() && self->trace("history", "add", script, "exec") ? self->runForText([&] { return TCL(RecordAndEval, self->interpreter, script.data(), +NoEvaluation); }) : JSValue();
}
DEF(tkapp, adderrorinfo)(PyTkApp* self, Text& message) { return self->mustBeAtHome() ? InTcl().run([&] { return TCL(AppendObjToErrorInfo, self->interpreter, newText(message.view())); }), None : JSValue(); }

static JSValue shownName(const CString& name, const CString& element) { return element ? format("%s(%s)", name, element) : newStr(name); }
static JSValue setVariable(PyTkApp* self, Values args, int flags)
{
    VariableName name;
    Text element;
    JSValue value;
    TRY(args.size() == 2 ? parseTuple("setvar", args, 2, name, value) : args.size() == 3 ? parseTuple("setvar", args, 3, static_cast<Text&>(name), element, value) : typeError("setvar requires 2 to 3 arguments"));
    RefPtr object = TRY(toTcl(value));
    return self->traceAt(flags, "set", shownName(name, element), value) ? self->run([&] { return !TCL_OBJECT(SetVar2Ex, self->interpreter, name.data(), element.data(), object.get(), flags); }, [] { return None; }) : JSValue();
}
static JSValue getVariable(PyTkApp* self, Values args, int flags)
{
    VariableName name;
    Text element;
    TclObject* value;
    TRY(parseTuple("getvar", args, 1, name, element));
    return self->run([&] { return !(value = TCL_OBJECT(GetVar2Ex, self->interpreter, name.data(), element.data(), flags)); }, [&] { return self->wantsObjects ? self->fromTcl(value) : decodeTcl(value->text()); });
}
static JSValue unsetVariable(PyTkApp* self, Values args, int flags)
{
    Text name, element;
    TRY(parseTuple("unsetvar", args, 1, name, element) && self->traceAt(flags, "unset", shownName(name, element)));
    return self->run([&] { return TCL(UnsetVar2, self->interpreter, name.data(), element.data(), flags); }, [] { return None; });
}
template<auto function> static JSValue access(PyTkApp* self, Values args, int flags) { return self->canBeReached() ? self->atHome([&] { return function(self, args, flags | LeavesMessage); }) : JSValue(); }
DEF(tkapp, setvar)(PyTkApp* self, Values args) { return access<setVariable>(self, args, 0); }
DEF(tkapp, globalsetvar)(PyTkApp* self, Values args) { return access<setVariable>(self, args, GlobalOnly); }
DEF(tkapp, getvar)(PyTkApp* self, Values args) { return access<getVariable>(self, args, 0); }
DEF(tkapp, globalgetvar)(PyTkApp* self, Values args) { return access<getVariable>(self, args, GlobalOnly); }
DEF(tkapp, unsetvar)(PyTkApp* self, Values args) { return access<unsetVariable>(self, args, 0); }
DEF(tkapp, globalunsetvar)(PyTkApp* self, Values args) { return access<unsetVariable>(self, args, GlobalOnly); }

static RefPtr<TclObject> objectOrText(JSValue value, const char* function)
{
    Text text;
    return wrappedBy(value) ?: parseOne(value, text, function) ? newText(text.view()) : nullptr;
}
DEF(tkapp, getint)(PyTkApp* self, JSValue value) { return isInt(value) ? value : self->integer(TRY(objectOrText(value, "getint")).get()); }
DEF(tkapp, getdouble)(PyTkApp* self, JSValue value) { return isFloat(value) ? value : isNumber(value) ? toFloat(value) : pyFloat(TRY(self->get<double>("Tcl_GetDoubleFromObj", TRY(objectOrText(value, "getdouble")).get()))); }
DEF(tkapp, getboolean)(PyTkApp* self, JSValue value)
{
    if (isInt(value))
        return pyBool(*ty().int_->nb_bool(value));
    return pyBool(TRY(wrappedBy(value) ? self->get<int>("Tcl_GetBooleanFromObj", wrappedBy(value)) : self->get<int>("Tcl_GetBoolean", TRY(objectOrText(value, "getboolean"))->bytes)));
}
DEF(tkapp, exprstring)(PyTkApp* self, Text& text) { return self->mustBeAtHome() && self->trace("expr", text) ? self->runForText([&] { return TCL(ExprString, self->interpreter, text.data()); }) : JSValue(); }
DEF(tkapp, exprlong)(PyTkApp* self, Text& text) { return pyInt(TRY(self->evaluate<long>("Tcl_ExprLong", text))); }
DEF(tkapp, exprdouble)(PyTkApp* self, Text& text) { return pyFloat(TRY(self->evaluate<double>("Tcl_ExprDouble", text))); }
DEF(tkapp, exprboolean)(PyTkApp* self, Text& text) { return pyInt(TRY(self->evaluate<int>("Tcl_ExprBoolean", text))); }
DEF(tkapp, splitlist)(PyTkApp* self, JSValue value)
{
    if (wrappedBy(value) || isTuple(value) || givesList(value))
        return wrappedBy(value) ? self->items(wrappedBy(value)) : isTuple(value) ? value : toTuple(value);
    TextOrBuffer data;
    TRY(isStr(value) || isBytes(value) || isByteArray(value) ? parseOne(value, data) : typeError("splitlist() argument must be str, bytes or bytearray, not %.50s", nameOfTypeOrNone(value)));
    std::string list { textOf(data.span()) };
    ssize count = 0;
    char** words;
    TRY(list.contains('\0') ? typeError("splitlist() argument must be encoded string without null bytes, not %.50s", value) : list.size() < INT_MAX || overflowError("string is too long"));
    PyTuple* result = TRY(TCL(SplitList, self->interpreter, list.c_str(), &count, &words) ? self->fail() : newTuple(count));
    for (ssize i = 0; i < count; ++i)
        result->set(i, decodeTcl(words[i]));
    return TCL(Free, words), result;
}

static int runCommand(PyTkApp** command, void* interpreter, int count, TclObject** words)
{
    InPython scope;
    return !unlessFailed([&] -> JSValue {
        PyTuple* args = TRY(newTuple(count - 1));
        for (int i = 1; i < count; ++i)
            args->set(i - 1, TRY((*command)->fromTcl(words[i], 2)));
        return TCL(SetObjResult, interpreter, TRY(toTcl(TRY(Py::apply(noted(*kept()->find(keyOf(command))), args->span())))).get()), None;
    }());
}
static void deleteCommand(PyTkApp** command) { PoolScope poolScope; InPython(), kept()->pop(keyOf(command)), delete command; }
DEF(tkapp, createcommand)(PyTkApp* self, Text& name, JSValue function)
{
    TRY((isCallable(function) || typeError("command not callable")) && self->canBeReached() && self->trace("proc", name, emptyTuple(), function));
    auto* command = new PyTkApp* { self };
    kept()->set(keyOf(command), function);
    return self->atHome([&] { return InTcl().run([&] { return TCL_POINTER(CreateObjCommand, self->interpreter, name.data(), runCommand, command, deleteCommand); }) ? None : (deleteCommand(command), raise(tclError(), "can't create Tcl command")); });
}
DEF(tkapp, deletecommand)(PyTkApp* self, Text& name)
{
    return self->trace("rename", name, "") ? self->atHome([&] { return InTcl().run([&] { return TCL(DeleteCommand, self->interpreter, name.data()); }) == -1 ? raise(tclError(), "can't delete Tcl command") : None; }) : JSValue();
}
DEF(tkapp, createfilehandler)(PyTkApp* self, JSValue file, int mask, JSValue function)
{
    int number = TRY(self->mustBeAtHome() ? toFileDescriptor(file) : std::nullopt);
    TRY((isCallable(function) || typeError("bad argument list")) && self->trace("#", "createfilehandler", pyInt(number), pyInt(mask), function));
    asList(kept()->setDefault(pyInt(~number), newList()))->insert(0, tupleOf(function, file));
    auto handle = +[](int number, int mask) {
        InPython scope;
        PyTuple* handler = asTuple(noted(asList(*kept()->find(pyInt(~number)))->at(0)));
        unlessFailed(call(handler->at(0), handler->at(1), pyInt(mask)));
    };
    return InTcl().run([&] { return TCL(CreateFileHandler, number, mask, handle, number + 0L); }), None;
}
DEF(tkapp, deletefilehandler)(PyTkApp* self, JSValue file)
{
    int number = TRY(self->mustBeAtHome() ? toFileDescriptor(file) : std::nullopt);
    return self->trace("#", "deletefilehandler", pyInt(number)) ? InTcl().run([&] { return TCL(DeleteFileHandler, number); }), kept()->pop(pyInt(~number)), None : JSValue();
}

struct PyTimerToken : PyObject {
    PY_CELL(PyTimerToken, PyObject)
    PY_FIELDS(JSValue, function)
    JSValue end() { return kept()->pop(keyOf(this)), function.take(); }
    void* token;
};
PY_TYPE(tktimer, "_tkinter.tktimertoken", PyTimerToken, object)
SLOT(tktimer, tp_repr)(PyTimerToken* self) { return format("<tktimertoken at %p%s>", self, self->function ? "" : ", handler deleted"); }
DEF(tktimer, deletetimerhandler)(PyTimerToken* self) { return TCL(DeleteTimerHandler, std::exchange(self->token, nullptr)), self->end(), None; }
DEF(tkapp, createtimerhandler)(PyTkApp* self, int milliseconds, JSValue function)
{
    TRY((isCallable(function) || typeError("bad argument list")) && self->mustBeAtHome() && self->trace("after", pyInt(milliseconds), function));
    auto* timer = make<PyTimerToken>(TYPE(tktimer));
    timer->function = function, kept()->set(keyOf(timer), timer);
    return timer->token = TCL_POINTER(CreateTimerHandler, milliseconds, +[](PyTimerToken* timer) { InPython(), unlessFailed(call(timer->end())); }, timer), timer;
}

DEF(tkapp, mainloop)(PyTkApp* self, int threshold)
{
    TRY(self->mustBeAtHome());
    self->isDispatching = true;
    for (quitsMainLoop = false; CALL_IN(tk, int, Tk_GetNumMainWindows) > threshold && !quitsMainLoop && !errorInCommand();) {
        InTcl().run([] { return TCL(DoOneEvent, isThreaded ? 0 : DontWait) || isThreaded || (holdLock(false), usleep(busyWaitInterval * 1000)); });
        TRY(checkSignals() || (self->isDispatching = false));
    }
    self->isDispatching = quitsMainLoop = false;
    return errorInCommand() ? restoreError(errorInCommand().take()) : None;
}
DEF(tkapp, dooneevent)(PyTkApp*, int flags) { return pyInt(InTcl().run([&] { return TCL(DoOneEvent, flags); })); }
DEF(tkapp, quit)(PyTkApp*) { return quitsMainLoop = true, None; }
DEF(tkapp, interpaddr)(PyTkApp* self) { return keyOf(self->interpreter); }
DEF(tkapp, loadtk)(PyTkApp* self)
{
    JSValue isLoaded = TRY(self->mustBeAtHome() ? self->runForText([&] { return TCL(EvalEx, self->interpreter, "info exists     tk_version", -1L, 0); }) : JSValue());
    return noneIf(equalStrings(asStr(isLoaded), "1") || CALL_IN(tk, int, Tk_Init, self->interpreter) != Failed || self->fail());
}
DEF(tkapp, wantobjects, "($self, level=-1, /)")(PyTkApp* self, int level) { return level == -1 ? pyInt(self->wantsObjects) : (self->wantsObjects = level, None); }
DEF(tkapp, settrace)(PyTkApp* self, JSValue function) { return self->tracer = unlessNone(function), None; }
DEF(tkapp, gettrace)(PyTkApp* self) { return orNone(self->tracer); }
DEF(tkapp, willdispatch)(PyTkApp* self) { return self->isDispatching = true, None; }

PY_MODULE(tkinter, "_tkinter")(PyModule* module)
{
    int minorVersion;
    TCL(GetVersion, &majorVersion, &minorVersion, nullptr, nullptr);
    module->add("TclError", tclError());
    addConstants(module, "READABLE, WRITABLE, EXCEPTION, WINDOW_EVENTS, FILE_EVENTS, TIMER_EVENTS, IDLE_EVENTS, ALL_EVENTS, DONT_WAIT", { Readable, 4, 8, 4, 8, 16, 32, ~DontWait, DontWait });
    module->add("TK_VERSION", format("%d.%d", majorVersion, minorVersion)), module->add("TCL_VERSION", module->dict->get(ID(TK_VERSION)));
    if (JSValue executable = rt().sys->get(ID(executable)); isStr(orNone(executable)))
        TCL(FindExecutable, TRY(fsEncode(executable))->chars());
    return module->add("TkappType", TYPE(tkapp)) && module->add("TkttType", TYPE(tktimer)) && module->add("Tcl_Obj", TYPE(tclobj));
}
static bool flatten(PyList* result, JSValue sequence, int depth)
{
    TRY_KEEPING(depth > 1000 ? valueError("nesting too deep in _flatten") : isTuple(sequence) || givesList(sequence) || typeError("argument must be sequence"));
    for (JSValue item : (isTuple(sequence) ? asTuple(sequence) : TRY(asList(sequence)->toTuple()))->span())
        TRY(isTuple(item) || givesList(item) ? flatten(result, item, depth + 1) : isNone(item) || result->append(item));
    return true;
}
DEF(tkinter, _flatten)(JSValue sequence)
{
    PyList* result = newList();
    return !TRY(sequenceLength(sequence)) || flatten(result, sequence, 0) ? result->toTuple() : nullptr;
}
DEF(tkinter, create)(CString& screen, CString&, CString& className, bool isInteractive, int wantsObjects, bool wantsTk, bool isSynchronous, CString& parent)
{
    TRY(majorVersion > 8 || std::ranges::all_of(className.view(), [](uint8_t c) { return c < 0xf0; }) || valueError("className must not contain non-BMP characters with this version of Tcl/Tk"));
    auto* self = make<PyTkApp>(TYPE(tkapp));
    self->interpreter = TCL_POINTER(CreateInterp), self->thread = TCL_POINTER(GetCurrentThread), self->pixelType = TCL_POINTER(GetObjType, "pixel"), self->wantsObjects = wantsObjects;
    watch(self);
    isThreaded = majorVersion > 8 || TCL_OBJECT(GetVar2Ex, self->interpreter, "tcl_platform", "threaded", +GlobalOnly);
    TCL(DeleteCommand, self->interpreter, "exit");
    if (screen)
        self->set("env", screen, "DISPLAY");
    self->set("tcl_interactive", isInteractive ? "1" : "0");
    self->set("argv0", (toASCIILower(className[0]) + std::string(className + !!className[0])).c_str());
    if (!wantsTk)
        self->set("_tkinter_skip_tk_init", "1");
    if (isSynchronous || parent)
        self->set("argv", (!parent ? "-sync" : (isSynchronous ? "-sync -use " : "-use ") + std::string(parent)).c_str());
    TRY((TCL(Init, self->interpreter) != Failed && (!wantsTk || CALL_IN(tk, int, Tk_Init, self->interpreter) != Failed)) || self->fail());
    return PyOS_InputHook = PyOS_InputHook ?: handleEventsAtPrompt, self;
}
DEF(tkinter, setbusywaitinterval)(int interval) { return interval < 0 ? valueError("busywaitinterval must be >= 0") : (busyWaitInterval = interval, None); }
DEF(tkinter, getbusywaitinterval)() { return pyInt(busyWaitInterval); }

#include "Tkinter.inc"

} // namespace JSC::Py
#endif
