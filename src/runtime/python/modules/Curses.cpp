#include "config.h"
#include "PyCAPI.h"

#if !OS(WINDOWS)
#include "SystemLibrary.h"
#include <langinfo.h>

namespace JSC::Py {

#define NC(name, ...) CALL_IN(curses, int, name, __VA_ARGS__)
#define NC_BOOL(name, ...) pyBool(CALL_IN(curses, bool, name, __VA_ARGS__))
#define NC_TEXT(name, ...) CALL_IN(curses, const char*, name, __VA_ARGS__)
#define GLOBAL(Type, name) (ADDRESS_IN(curses, _nc_##name) ? CALL_IN(curses, Type, _nc_##name) : VARIABLE_IN(curses, Type, name))
#define CHECKED(caller, name, ...) check(NC(name, __VA_ARGS__), #name, caller)
constexpr int failed = -1;
constexpr bool hasOldABI = isDarwin();
using MouseMask = std::conditional_t<hasOldABI, unsigned long, uint32_t>;
using ScreenCell = std::array<uint32_t, 8>;

struct Long : Masked<int64_t> { using Masked::Masked; };
static bool convert(JSValue value, Long& result, Parameter parameter) { return convert(value, result.value, parameter, "long"); }

static bool hasTerminal, hasScreen, hasColors;
PY_STATIC(encodingOfScreen)
PY_STATIC(loadedCurses, &thisFile)
static JSValue cursesError() { return STATE(newExceptionType("_curses.error", { }, "Exception raised when a curses library function returns an error.")); }
static Failure complain(const char* result, const char* function, const char* caller, JSValue type = cursesError())
{
    return caller ? raise(type, "%s() (called by %s()) returned %s", function, caller, result) : raise(type, "%s() returned %s", function, result);
}
static JSValue check(int code, const char* function, const char* caller) { return code == failed ? complain("ERR", function, caller) : None; }
static JSValue checkedNumber(int code, const char* function) { return check(code, function, nullptr) ? pyInt(code) : JSValue(); }
static JSValue checkedText(const char* text, const char* function) { return text ? newBytes(text) : complain("NULL", function, nullptr); }
static bool terminal() { return hasTerminal || raise(cursesError(), "must call setupterm() first"); }
static bool screen() { return hasScreen || raise(cursesError(), "must call initscr() first"); }
static bool colors() { return screen() && (hasColors || raise(cursesError(), "must call start_color() first")); }
static int pairOf(uint32_t attributes) { return attributes >> 8 & 255; }

static std::optional<uint32_t> toCharacter(JSValue value, JSString* encoding, const char* ifTooLarge = "byte doesn't fit in chtype")
{
    int overflow = 0;
    if (ssize size = isStr(value) ? Str(value).size() : isBytes(value) ? asBytesObject(value)->size() : 1; size != 1)
        return typeError("expect int or bytes or str of length 1, got a %s of length %zd", isStr(value) ? "str" : "bytes", size);
    if (isStr(value) && Str(value)[0] > 128)
        overflow = asBytesObject(value = TRY(encode(value, TRY(utf8(encoding)), nullptr)))->size() != 1;
    int64_t number = isStr(value) ? Str(value)[0] : isBytes(value) ? *asBytesObject(value)->data() : TRY(isExactInt(value) ? toInt64(value, overflow) : typeError("expect int or bytes or str of length 1, got %s", value));
    return overflow ? overflowError("%s", ifTooLarge) : std::in_range<uint32_t>(number) ? std::optional<uint32_t>(number) : overflowError("byte doesn't fit in chtype");
}

// Windows

struct Window {
    ~Window() { handle == GLOBAL(void*, stdscr) || NC(delwin, handle); }
    void* handle;
    std::shared_ptr<Window> parent;
};
struct PyWindow : PyObject {
    PY_CELL(PyWindow, PyObject)
    void* handle; // Where py_curses.h says.
    PY_FIELDS(JSString*, encoding, PyWindow*, parent)
    static PyType* pythonType();
    void willDie() { owner = nullptr; }
    bool needsFinalizing() const { return !!owner; }
    bool isPad() { return ADDRESS_IN(curses, is_pad) ? CALL_IN(curses, bool, is_pad, handle) : static_cast<short*>(handle)[6] & 16; }
    std::shared_ptr<Window> owner;
};
PY_TYPE(window, "_curses.window", PyWindow, object)
PyType* PyWindow::pythonType() { return TYPE(window); }
static PyWindow* newWindow(void* handle, const char* function, const char* caller = nullptr, PyWindow* parent = nullptr, JSString* encoding = nullptr)
{
    auto* self = TRY(handle ? make<PyWindow>(TYPE(window)) : complain("NULL", function, caller));
    self->owner.reset(new Window { self->handle = handle, parent ? parent->owner : nullptr });
    self->parent = parent, self->encoding = encoding ?: newStr(*nl_langinfo(CODESET) ? nl_langinfo(CODESET) : "utf-8");
    return watch(self), self;
}
#define NEW_WINDOW(name, ...) CALL_IN(curses, void*, name, __VA_ARGS__), #name

// The arguments of a method that may start with a pair of numbers.
struct Call {
    bool parse(const char* method, Values args, size_t required, auto&... rest)
    {
        hasPair = args.size() > sizeof...(rest), hasAll = args.size() - 2 * hasPair == sizeof...(rest), name = method;
        return !hasAll && args.size() - 2 * hasPair != required ? typeError("_curses.window.%s requires %zu to %zu arguments", name, required, sizeof...(rest) + 2) : hasPair ? parseTuple(name, args, 0, y, x, rest...) : parseTuple(name, args, 0, rest...);
    }
    bool move() { return !hasPair || NC(wmove, self->handle, y, x) != failed; }
    JSValue check(int code, const char* ifMoving) { return Py::check(code, ifMoving + 2 * !hasPair, name); }
    Failure noInput(const char* ifMoving) { return checkSignals() ? raise(cursesError(), "%s() (called by %s()): no input", ifMoving + 2 * !hasPair, name) : Failure(); }
    PyWindow* self;
    const char* name;
    int y { 0 }, x { 0 };
    bool hasPair, hasAll;
};
#define THERE(function, ...) (call.move() ? NC(function, self->handle __VA_OPT__(,) __VA_ARGS__) : failed)
#define CHECKED_THERE(function, ...) call.check(THERE(function, __VA_ARGS__), "mv" #function)
#define ON(caller, function, ...) CHECKED(caller, function, self->handle __VA_OPT__(,) __VA_ARGS__)
static bool parseGroup(const char* owner, const char* name, Values args, size_t required, auto&... all)
{
    return args.size() == required || args.size() == sizeof...(all) ? parseTuple(name, args, 0, all...) : typeError("%s.%s requires %zu to %zu arguments", owner, name, required, sizeof...(all));
}
static JSValue withNumbers(PyWindow* self, Values args, const char* names, const char* function, bool mayFail = true)
{
    int first, second = 0;
    TRY(args.size() == 1U + !!strchr(names, ',') ? parseTuple(nullptr, args, 0, first, second) : typeError("%s", names));
    return check(callAddress<int>(curses.find(function), self->handle, first, second) * mayFail, function, nullptr);
}
static JSValue withFlag(PyWindow* self, Values args, const char* function, bool mayFail = true)
{
    int flag;
    TRY(args.size() == 1 ? parseTuple(nullptr, args, 0, flag) : typeError("True(1) or False(0)"));
    return check(callAddress<int>(curses.find(function), self->handle, !!flag) * mayFail, function, nullptr);
}
static bool fill(ScreenCell& cell, wchar_t character, uint32_t attributes, const char* caller) { return !!CHECKED(caller, setcchar, &cell, std::array { character, L'\0' }.data(), attributes, pairOf(attributes), nullptr); }
static JSValue putText(PyWindow* self, Values args, const char* name, const char* forBytes, const char* forStr)
{
    Call call { self };
    JSValue text;
    int count = 0;
    Long attributes;
    TRY(name[3] == 'n' ? call.parse(name, args, 2, text, count, attributes) : call.parse(name, args, 1, text, attributes));
    PyBytes* bytes = isBytes(text) ? asBytesObject(text) : TRY(isStr(text) ? encodeUTF32(TRY(concat(asStr(text), characterStr(0))), "surrogatepass", -1) : typeError("expect bytes or str, got %s", text));
    TRY(isStr(text) ? Str(text).find(0) < 0 || valueError("embedded null character") : !textOf(bytes->span()).contains('\0') || valueError("embedded null byte"));
    int former = NC(getattrs, self->handle);
    TRY(!call.hasAll || ON(name, wattrset, static_cast<int>(attributes)));
    const char* function = isStr(text) ? forStr : forBytes;
    int code = call.move() ? callAddress<int>(curses.find(function + 2), self->handle, bytes->data(), count) : failed, restored = call.hasAll ? NC(wattrset, self->handle, former) : 0;
    return call.check(code, function) ? check(restored, "wattrset", name) : JSValue();
}
static JSValue drawLine(PyWindow* self, Values args, const char* function)
{
    Call call { self };
    JSValue character;
    int count;
    Long attributes = 0;
    attributes.value |= TRY(call.parse(function + 1, args, 2, character, count, attributes) ? toCharacter(character, self->encoding) : std::nullopt);
    return call.move() ? check(callAddress<int>(curses.find(function), self->handle, static_cast<uint32_t>(attributes), count), function, call.name) : complain("ERR", "wmove", call.name);
}
static JSValue readText(PyWindow* self, Values args, bool waits)
{
    Call call { self };
    char buffer[2048];
    unsigned count = UINT_MAX;
    TRY(call.parse("instr", args, 0, count));
    count = std::min<unsigned>(count, sizeof(buffer) - 1);
    int code = waits ? allowingThreads([&] { return THERE(wgetnstr, buffer, count); }) : THERE(winnstr, buffer, count);
    return newBytes(std::string_view(buffer, code == failed ? 0 : waits ? strlen(buffer) : code));
}
static JSValue refresh(PyWindow* self, Values args, const char* name)
{
    int at[6] { };
    TRY(parseGroup("_curses.window", name, args, 0, at[0], at[1], at[2], at[3], at[4], at[5]));
    TRY(self->isPad() != args.empty() || typeError(args.size() ? "%s() takes no arguments (6 given)" : *name == 'n' ? "%s() called for a pad requires 6 arguments" : "%s() for a pad requires 6 arguments", name));
    std::string function = "pw"[args.empty()] + std::string(name);
    return check(allowingThreads([&] { return callAddress<int>(curses.find(function.c_str()), self->handle, at[0], at[1], at[2], at[3], at[4], at[5]); }), function.c_str(), name);
}
static JSValue copyWindow(PyWindow* self, Values args, const char* name)
{
    PyWindow* target;
    int at[6];
    TRY(parseGroup("_curses.window", name, args, 1, target, at[0], at[1], at[2], at[3], at[4], at[5]));
    return args.size() > 1 ? ON(name, copywin, target->handle, at[0], at[1], at[2], at[3], at[4], at[5], +(name[4] == 'l')) : check(callAddress<int>(curses.find(name), self->handle, target->handle), name, nullptr);
}
using TemporaryFile = std::unique_ptr<FILE, decltype([](FILE* file) { fclose(file); })>;
static bool isUsable(const TemporaryFile& file) { return file ? setInheritable(fileno(file.get()), false) : osError(); }

DEF(window, addch)(PyWindow* self, Values args)
{
    Call call { self };
    JSValue character;
    Long attributes = 0;
    TRY(call.parse("addch", args, 1, character, attributes));
    if (ScreenCell cell; isStr(character) && Str(character).size() == 1)
        return fill(cell, Str(character)[0], attributes, "addch") ? CHECKED_THERE(wadd_wch, &cell) : JSValue();
    attributes.value |= TRY(toCharacter(character, nullptr, "int doesn't fit in long"));
    return CHECKED_THERE(waddch, static_cast<uint32_t>(attributes));
}
DEF(window, insch)(PyWindow* self, Values args)
{
    Call call { self };
    JSValue character;
    Long attributes = 0;
    uint32_t code = TRY(call.parse("insch", args, 1, character, attributes) ? toCharacter(character, self->encoding) : std::nullopt);
    if (ScreenCell cell; (code & 128) && btowc(code & 255) != WEOF)
        return fill(cell, btowc(code & 255), (code | attributes) & ~255, "insch") ? CHECKED_THERE(wins_wch, &cell) : JSValue();
    return check(THERE(winsch, static_cast<uint32_t>(code | attributes)), call.hasPair ? "mvwwinsch" : "winsch", "insch");
}
DEF(window, addstr)(PyWindow* self, Values args) { return putText(self, args, "addstr", "mvwaddstr", "mvwaddwstr"); }
DEF(window, addnstr)(PyWindow* self, Values args) { return putText(self, args, "addnstr", "mvwaddnstr", "mvwaddnwstr"); }
DEF(window, insstr)(PyWindow* self, Values args) { return putText(self, args, "insstr", "mvwinsstr", "mvwins_wstr"); }
DEF(window, insnstr)(PyWindow* self, Values args) { return putText(self, args, "insnstr", "mvwinsnstr", "mvwins_nwstr"); }
DEF(window, attroff)(PyWindow* self, long attributes) { return ON("attroff", wattroff, static_cast<int>(attributes)); }
DEF(window, attron)(PyWindow* self, long attributes) { return ON("attron", wattron, static_cast<int>(attributes)); }
DEF(window, attrset)(PyWindow* self, long attributes) { return ON("attrset", wattrset, static_cast<int>(attributes)); }
DEF(window, bkgd)(PyWindow* self, JSValue character, long attributes /* = 0 */) { return ON("bkgd", wbkgd, static_cast<uint32_t>(TRY(toCharacter(character, self->encoding)) | attributes)); }
DEF(window, bkgdset)(PyWindow* self, JSValue character, long attributes /* = 0 */) { return NC(wbkgdset, self->handle, static_cast<uint32_t>(TRY(toCharacter(character, self->encoding)) | attributes)), None; }
DEF(window, border)(PyWindow* self, Values args)
{
    uint32_t parts[8] { };
    TRY(args.size() <= 8 || typeError("border expected at most 8 arguments, got %zu", args.size()));
    for (size_t i = 0; i < args.size(); ++i)
        parts[i] = TRY(toCharacter(args[i], self->encoding));
    return ON("border", wborder, parts[0], parts[1], parts[2], parts[3], parts[4], parts[5], parts[6], parts[7]);
}
DEF(window, box)(PyWindow* self, Values args)
{
    JSValue vertical = pyInt(0), horizontal = vertical;
    uint32_t first = TRY(parseGroup("_curses.window", "box", args, 0, vertical, horizontal) ? toCharacter(vertical, self->encoding) : std::nullopt);
    return ON(nullptr, box, first, TRY(toCharacter(horizontal, self->encoding)));
}
DEF(window, chgat)(PyWindow* self, Values args)
{
    Call call { self };
    int count = -1;
    Long attributes;
    TRY(args.size() == 1 || args.size() == 3 ? call.parse("chgat", args, 1, attributes) : call.parse("chgat", args, 1, count, attributes));
    return CHECKED_THERE(wchgat, count, static_cast<uint32_t>(attributes & ~255), pairOf(attributes), nullptr) ? ON("chgat", touchline, NC(getcury, self->handle), 1) : JSValue();
}
DEF(window, delch)(PyWindow* self, Values args)
{
    Call call { self };
    return call.parse("delch", args, 0) ? CHECKED_THERE(wdelch) : JSValue();
}
DEF(window, derwin)(PyWindow* self, Values args)
{
    Call size { self };
    int y, x;
    return size.parse("derwin", args, 2, y, x) ? newWindow(NEW_WINDOW(derwin, self->handle, size.y, size.x, y, x), nullptr, self) : nullptr;
}
DEF(window, subwin)(PyWindow* self, Values args)
{
    Call size { self };
    int y, x;
    const char* function = self->isPad() ? "subpad" : "subwin";
    return size.parse("subwin", args, 2, y, x) ? newWindow(callAddress<void*>(curses.find(function), self->handle, size.y, size.x, y, x), function, "subwin", self, self->encoding) : nullptr;
}
ALIAS(window, subpad, window, subwin)
DEF(window, echochar)(PyWindow* self, JSValue character, long attributes /* = 0 */)
{
    uint32_t code = TRY(toCharacter(character, self->encoding)) | attributes;
    return self->isPad() ? ON("echochar", pechochar, code) : ON("echochar", wechochar, code);
}
DEF(window, enclose)(PyWindow* self, int y, int x) { return NC_BOOL(wenclose, self->handle, y, x); }
DEF(window, getbkgd)(PyWindow* self) { return ON(nullptr, getbkgd) ? pyInt(CALL_IN(curses, uint32_t, getbkgd, self->handle)) : JSValue(); }
DEF(window, getch)(PyWindow* self, Values args)
{
    Call call { self };
    int key = (TRY(call.parse("getch", args, 0)), allowingThreads([&] { return THERE(wgetch); }));
    return key != failed || checkSignals() ? pyInt(key) : JSValue();
}
DEF(window, getkey)(PyWindow* self, Values args)
{
    Call call { self };
    int key = (TRY(call.parse("getkey", args, 0)), allowingThreads([&] { return THERE(wgetch); }));
    return key == failed ? call.noInput("mvwgetch") : key <= 255 ? characterStr(key & 255) : newStr(NC_TEXT(keyname, key) ?: "");
}
DEF(window, get_wch)(PyWindow* self, Values args)
{
    Call call { self };
    int key, kind = (TRY(call.parse("get_wch", args, 0)), allowingThreads([&] { return THERE(wget_wch, &key); }));
    return kind == failed ? call.noInput("mvwget_wch") : kind ? pyInt(key) : isValidIndex(key, maxCodePoint + 1) ? characterStr(key) : valueError("chr() arg not in range(0x110000)");
}
DEF(window, getstr)(PyWindow* self, Values args) { return readText(self, args, true); }
DEF(window, instr)(PyWindow* self, Values args) { return readText(self, args, false); }
DEF(window, hline)(PyWindow* self, Values args) { return drawLine(self, args, "whline"); }
DEF(window, vline)(PyWindow* self, Values args) { return drawLine(self, args, "wvline"); }
DEF(window, inch)(PyWindow* self, Values args)
{
    Call call { self };
    ScreenCell cell { };
    wchar_t text[8] { };
    uint32_t attributes;
    short pair;
    TRY(call.parse("inch", args, 0) && CHECKED_THERE(win_wch, &cell) && CHECKED("inch", getcchar, &cell, text, &attributes, &pair, nullptr));
    return pyInt((text[1] || wctob(*text) == EOF ? 0 : wctob(*text)) | (attributes & ~0xff00) | (pair & 255) << 8);
}
DEF(window, is_linetouched)(PyWindow* self, int line) { return isValidIndex(line, NC(getmaxy, self->handle) + 1) ? NC_BOOL(is_linetouched, self->handle, line) : complain("ERR", "is_linetouched", nullptr); }
DEF(window, noutrefresh)(PyWindow* self, Values args) { return refresh(self, args, "noutrefresh"); }
DEF(window, refresh)(PyWindow* self, Values args) { return refresh(self, args, "refresh"); }
DEF(window, overlay)(PyWindow* self, Values args) { return copyWindow(self, args, "overlay"); }
DEF(window, overwrite)(PyWindow* self, Values args) { return copyWindow(self, args, "overwrite"); }
DEF(window, putwin)(PyWindow* self, JSValue file)
{
    TemporaryFile copy(tmpfile());
    JSValue result = TRY(isUsable(copy) ? ON(nullptr, putwin, copy.get()) : JSValue());
    rewind(copy.get());
    PoolMark mark;
    for (uint8_t buffer[BUFSIZ]; size_t size = fread(buffer, 1, sizeof(buffer), copy.get());)
        mark.finish(), result = TRY(callAttr(file, ID(write), newBytes(Bytes(buffer, size))));
    return result;
}
DEF(window, redrawln)(PyWindow* self, int first, int count) { return ON("redrawln", wredrawln, first, count); }
DEF(window, setscrreg)(PyWindow* self, int top, int bottom) { return ON("setscrreg", wsetscrreg, top, bottom); }
DEF(window, scroll)(PyWindow* self, Values args)
{
    int count;
    return !parseGroup("_curses.window", "scroll", args, 0, count) ? JSValue() : args.size() ? ON("scroll", wscrl, count) : ON("scroll", scroll);
}
DEF(window, touchline)(PyWindow* self, Values args)
{
    int first, count;
    bool isChanged;
    return !parseGroup("_curses.window", "touchline", args, 2, first, count, isChanged) ? JSValue() : args.size() > 2 ? ON("touchline", wtouchln, first, count, +isChanged) : ON("touchline", touchline, first, count);
}
DEF(window, untouchwin)(PyWindow* self) { return ON(nullptr, untouchwin); }
DEF(window, touchwin)(PyWindow* self) { return ON(nullptr, touchwin); }
DEF(window, redrawwin)(PyWindow* self) { return ON(nullptr, redrawwin); }
DEF(window, insertln)(PyWindow* self) { return ON(nullptr, winsertln); }
DEF(window, erase)(PyWindow* self) { return ON(nullptr, werase); }
DEF(window, deleteln)(PyWindow* self) { return ON(nullptr, wdeleteln); }
DEF(window, is_wintouched)(PyWindow* self) { return NC_BOOL(is_wintouched, self->handle); }
DEF(window, syncup)(PyWindow* self) { return NC(wsyncup, self->handle), None; }
DEF(window, syncdown)(PyWindow* self) { return NC(wsyncdown, self->handle), None; }
DEF(window, standend)(PyWindow* self) { return NC(wstandend, self->handle), None; }
DEF(window, standout)(PyWindow* self) { return NC(wstandout, self->handle), None; }
DEF(window, cursyncup)(PyWindow* self) { return NC(wcursyncup, self->handle), None; }
DEF(window, clrtoeol)(PyWindow* self) { return NC(wclrtoeol, self->handle), None; }
DEF(window, clrtobot)(PyWindow* self) { return NC(wclrtobot, self->handle), None; }
DEF(window, clear)(PyWindow* self) { return NC(wclear, self->handle), None; }
DEF(window, getyx)(PyWindow* self) { return tupleOf(pyInt(NC(getcury, self->handle)), pyInt(NC(getcurx, self->handle))); }
DEF(window, getbegyx)(PyWindow* self) { return tupleOf(pyInt(NC(getbegy, self->handle)), pyInt(NC(getbegx, self->handle))); }
DEF(window, getmaxyx)(PyWindow* self) { return tupleOf(pyInt(NC(getmaxy, self->handle)), pyInt(NC(getmaxx, self->handle))); }
DEF(window, getparyx)(PyWindow* self) { return tupleOf(pyInt(NC(getpary, self->handle)), pyInt(NC(getparx, self->handle))); }
DEF(window, idcok)(PyWindow* self, Values args) { return withFlag(self, args, "idcok", false); }
DEF(window, immedok)(PyWindow* self, Values args) { return withFlag(self, args, "immedok", false); }
DEF(window, clearok)(PyWindow* self, Values args) { return withFlag(self, args, "clearok"); }
DEF(window, idlok)(PyWindow* self, Values args) { return withFlag(self, args, "idlok"); }
DEF(window, keypad)(PyWindow* self, Values args) { return withFlag(self, args, "keypad"); }
DEF(window, leaveok)(PyWindow* self, Values args) { return withFlag(self, args, "leaveok"); }
DEF(window, nodelay)(PyWindow* self, Values args) { return withFlag(self, args, "nodelay"); }
DEF(window, notimeout)(PyWindow* self, Values args) { return withFlag(self, args, "notimeout"); }
DEF(window, scrollok)(PyWindow* self, Values args) { return withFlag(self, args, "scrollok"); }
DEF(window, syncok)(PyWindow* self, Values args) { return withFlag(self, args, "syncok"); }
DEF(window, timeout)(PyWindow* self, Values args) { return withNumbers(self, args, "delay", "wtimeout", false); }
DEF(window, insdelln)(PyWindow* self, Values args) { return withNumbers(self, args, "nlines", "winsdelln"); }
DEF(window, mvwin)(PyWindow* self, Values args) { return withNumbers(self, args, "y,x", "mvwin"); }
DEF(window, mvderwin)(PyWindow* self, Values args) { return withNumbers(self, args, "y,x", "mvderwin"); }
DEF(window, move)(PyWindow* self, Values args) { return withNumbers(self, args, "y,x", "wmove"); }
DEF(window, resize)(PyWindow* self, Values args) { return withNumbers(self, args, "lines,columns", "wresize"); }
GETTER(window, encoding)(PyWindow* self) { return self->encoding; }
SETTER(window, encoding)(PyWindow* self, JSValue value)
{
    return self->encoding = newStr(TRY(!value ? typeError("encoding may not be deleted") : isStr(value) ? encodeASCII(value) : typeError("setting encoding to a non-string"))->chars()), true;
}

// The terminal

enum class Range { ColorOrDefault, Color, Pair, Component };
template<Range> struct Number {
    int value;
};
static bool hasExtendedColors() { return !hasOldABI && ADDRESS_IN(curses, init_extended_pair); }
static Failure noSuchPair() { return valueError("Color pair is greater than COLOR_PAIRS-1 (%d).", GLOBAL(int, COLOR_PAIRS) - 1); }
template<Range range> static bool convert(JSValue value, Number<range>& result, Parameter)
{
    using enum Range;
    int overflow, limit = range == Component ? 1000 : range != Pair ? GLOBAL(int, COLORS) - 1 : hasExtendedColors() ? INT_MAX : GLOBAL(int, COLOR_PAIRS) - 1;
    int64_t number = TRY(toInt64(value, overflow));
    if (overflow > 0 || number > limit)
        return range == Pair && limit < INT_MAX ? noSuchPair() : valueError(range == Component ? "Color component is greater than %d" : range == Pair ? "Color pair is greater than maximum (%d)." : "Color number is greater than COLORS-1 (%d).", limit);
    return (result.value = std::max<int64_t>(number, -1)) >= 0 || range == ColorOrDefault || valueError(range == Component ? "Color component is less than 0" : range == Pair ? "Color pair is less than 0." : "Color number is less than 0.");
}
static JSValue contentOf(int number, const char* extended, size_t count)
{
    int parts[3] { };
    const char* function = extended + 9 * !hasExtendedColors();
    if (TRY(colors()) && callAddress<int>(curses.find(function), number, parts, parts + 1, parts + 2) == failed)
        return count == 2 && number >= GLOBAL(int, COLOR_PAIRS) ? noSuchPair() : complain("ERR", function, extended + 9);
    return newTuple(WTF::map(std::span(parts, count), [](int part) { return pyInt(hasExtendedColors() ? part : static_cast<short>(part)); }).span());
}
struct Capability : ReadOnlyText { };
static bool convert(JSValue value, Capability& result, Parameter parameter)
{
    return (isStr(value) ? result.acquire(value) : convert(value, static_cast<ReadOnlyText&>(result), parameter)) && (!textOf(result.span()).contains('\0') || valueError("embedded null byte"));
}
static JSValue updateSize(PyModule* module)
{
    JSValue exposed = TRY(importModule(ID(curses)));
    for (PyModule* target : { TRY(isModule(exposed) ? as<PyModule>(exposed) : badInternalCall()), module })
        target->add("LINES", GLOBAL(int, LINES)), target->add("COLS", GLOBAL(int, COLS));
    return None;
}
struct MouseEvent {
    short id;
    int x, y, z;
    MouseMask state;
};
#define PLAIN(function, ...) (screen() ? CHECKED(nullptr, function, __VA_ARGS__) : JSValue())
#define SWITCH(function) (!screen() ? JSValue() : flag ? CHECKED(#function, function) : CHECKED(#function, no##function))
#define ASK(function, ...) (screen() ? NC_BOOL(function, __VA_ARGS__) : JSValue())

PY_STRUCT(ncurses_version, "curses.ncurses_version", major, minor, patch)
PY_MODULE(nc, "_curses")(PyModule* module)
{
    TRY(!loadedCurses() || !weakRefTarget(loadedCurses()) || raise(ty().ImportError, "module 'curses' can only be loaded once per process"));
    loadedCurses() = newWeakRef(module);
    static uintptr_t api[] = { 0, std::bit_cast<uintptr_t>(+[] -> int { return terminal(); }), std::bit_cast<uintptr_t>(+[] -> int { return screen(); }), std::bit_cast<uintptr_t>(+[] -> int { return colors(); }) };
    api[0] = lastingAddressOf(TYPE(window));
    int version[3] { };
    sscanf(NC_TEXT(curses_version), "%*[^0-9]%d.%d.%d", version, version + 1, version + 2);
    module->add(TYPE(window)), module->add("_C_API", newCapsule(api, "_curses._C_API")), module->add("error", cursesError()), module->add("version", newBytes("2.2")), module->add("__version__", module->dict->get(ID(version)));
    module->add("ncurses_version", newStructSequence(TYPE(ncurses_version), { pyInt(version[0]), pyInt(version[1]), pyInt(version[2]) }));
    addConstants(module, "ERR, OK, A_ATTRIBUTES, A_NORMAL, A_STANDOUT, A_UNDERLINE, A_REVERSE, A_BLINK, A_DIM, A_BOLD, A_ALTCHARSET, A_INVIS, A_PROTECT, A_CHARTEXT, A_COLOR, A_HORIZONTAL, A_LEFT, A_LOW, A_RIGHT, A_TOP, A_VERTICAL",
        { failed, 0, ~255U, 0, 1 << 16, 1 << 17, 1 << 18, 1 << 19, 1 << 20, 1 << 21, 1 << 22, 1 << 23, 1 << 24, 255, 255 << 8, 1 << 25, 1 << 26, 1 << 27, 1 << 28, 1 << 29, 1 << 30 });
    version[0] > 5 && module->add("A_ITALIC", 1LL << 31);
    addConstants(module, "COLOR_BLACK, COLOR_RED, COLOR_GREEN, COLOR_YELLOW, COLOR_BLUE, COLOR_MAGENTA, COLOR_CYAN, COLOR_WHITE", { 0, 1, 2, 3, 4, 5, 6, 7 });
    for (int button = 0; button < 5 - hasOldABI; ++button) {
        for (auto [name, bit] : { std::pair { "PRESSED", 2 }, { "RELEASED", 1 }, { "CLICKED", 4 }, { "DOUBLE_CLICKED", 8 }, { "TRIPLE_CLICKED", 16 } })
            module->dict->set(intern(format("BUTTON%d_%s", button + 1, name)), pyInt(bit << button * (5 + hasOldABI)));
    }
    constexpr int control = 1 << (25 - hasOldABI), firstKey = 0401, lastKey = 0777;
    addConstants(module, "BUTTON_SHIFT, BUTTON_CTRL, BUTTON_ALT, ALL_MOUSE_EVENTS, REPORT_MOUSE_POSITION", { control * 2, control, control * 4, control * 8 - 1, control * 8 });
    for (int key = firstKey; key < lastKey; ++key) {
        std::string name = TRY_OR(continue, NC_TEXT(keyname, key));
        std::erase_if(name, [](char c) { return c == '(' || c == ')'; }), module->add(name.c_str(), key);
    }
    return addConstants(module, "KEY_MIN, KEY_MAX", { firstKey, lastKey });
}
DEF(nc, filter)() { return NC(filter), None; }
DEF(nc, baudrate)() { return screen() ? checkedNumber(NC(baudrate), "baudrate") : JSValue(); }
DEF(nc, termattrs)() { return screen() ? checkedNumber(NC(termattrs), "termattrs") : JSValue(); }
DEF(nc, curs_set)(int visibility) { return screen() ? checkedNumber(NC(curs_set, visibility), "curs_set") : JSValue(); }
DEF(nc, mouseinterval)(int interval) { return screen() ? checkedNumber(NC(mouseinterval, interval), "mouseinterval") : JSValue(); }
DEF(nc, longname)() { return screen() ? checkedText(NC_TEXT(longname), "longname") : JSValue(); }
DEF(nc, termname)() { return screen() ? checkedText(NC_TEXT(termname), "termname") : JSValue(); }
DEF(nc, beep)() { return PLAIN(beep); }
DEF(nc, def_prog_mode)() { return PLAIN(def_prog_mode); }
DEF(nc, def_shell_mode)() { return PLAIN(def_shell_mode); }
DEF(nc, delay_output)(int milliseconds) { return PLAIN(delay_output, milliseconds); }
DEF(nc, doupdate)() { return PLAIN(doupdate); }
DEF(nc, endwin)() { return PLAIN(endwin); }
DEF(nc, flash)() { return PLAIN(flash); }
DEF(nc, halfdelay)(uint8_t tenths) { return PLAIN(halfdelay, +tenths); }
DEF(nc, intrflush)(bool flag) { return PLAIN(intrflush, nullptr, flag); }
DEF(nc, meta)(bool flag) { return PLAIN(meta, GLOBAL(void*, stdscr), flag); }
DEF(nc, nocbreak)() { return PLAIN(nocbreak); }
DEF(nc, noecho)() { return PLAIN(noecho); }
DEF(nc, nonl)() { return PLAIN(nonl); }
DEF(nc, noraw)() { return PLAIN(noraw); }
DEF(nc, reset_prog_mode)() { return PLAIN(reset_prog_mode); }
DEF(nc, reset_shell_mode)() { return PLAIN(reset_shell_mode); }
DEF(nc, resetty)() { return PLAIN(resetty); }
DEF(nc, savetty)() { return PLAIN(savetty); }
DEF(nc, typeahead)(int file) { return PLAIN(typeahead, file); }
DEF(nc, ungetch)(JSValue character) { return PLAIN(ungetch, TRY(toCharacter(character, asStr(encodingOfScreen())))); }
DEF(nc, ungetmouse)(short id, int x, int y, int z, Masked<unsigned long> state) { return PLAIN(ungetmouse, std::array { MouseEvent { id, x, y, z, static_cast<MouseMask>(state) } }.data()); }
DEF(nc, cbreak)(bool flag) { return SWITCH(cbreak); }
DEF(nc, echo)(bool flag) { return SWITCH(echo); }
DEF(nc, nl)(bool flag) { return SWITCH(nl); }
DEF(nc, raw)(bool flag) { return SWITCH(raw); }
DEF(nc, can_change_color)() { return ASK(can_change_color); }
DEF(nc, has_colors)() { return ASK(has_colors); }
DEF(nc, has_ic)() { return ASK(has_ic); }
DEF(nc, has_il)() { return ASK(has_il); }
DEF(nc, has_key)(int key) { return ASK(has_key, key); }
DEF(nc, isendwin)() { return ASK(isendwin); }
DEF(nc, is_term_resized)(int lines, int columns) { return ASK(is_term_resized, lines, columns); }
DEF(nc, flushinp)() { return screen() ? NC(flushinp), None : JSValue(); }
DEF(nc, noqiflush)() { return screen() ? NC(noqiflush), None : JSValue(); }
DEF(nc, qiflush)(bool flag) { return screen() ? flag ? NC(qiflush) : NC(noqiflush), None : JSValue(); }
DEF(nc, use_env)(bool flag) { return NC(use_env, flag), None; }
DEF(nc, erasechar)() { return screen() ? newBytes(std::array { CALL_IN(curses, uint8_t, erasechar) }) : nullptr; }
DEF(nc, killchar)() { return newBytes(std::array { CALL_IN(curses, uint8_t, killchar) }); }
DEF(nc, napms)(int milliseconds) { return screen() ? pyInt(NC(napms, milliseconds)) : JSValue(); }
DEF(nc, keyname)(int key) { return !screen() ? nullptr : key < 0 ? valueError("invalid key number") : newBytes(NC_TEXT(keyname, key) ?: ""); }
DEF(nc, unctrl)(JSValue character) { return screen() ? checkedText(NC_TEXT(unctrl, TRY(toCharacter(character, asStr(encodingOfScreen())))), "unctrl") : JSValue(); }
DEF(nc, unget_wch)(JSValue character)
{
    int overflow = 0;
    if (TRY(screen()) && isStr(character) && Str(character).size() != 1)
        return typeError("expect int or str of length 1, got a str of length %zi", Str(character).size());
    int64_t code = isStr(character) ? Str(character)[0] : TRY(isExactInt(character) ? toInt64(character, overflow) : typeError("expect int or str of length 1, got %s", character));
    return overflow ? overflowError("int doesn't fit in long") : static_cast<wchar_t>(code) != code ? overflowError("character doesn't fit in wchar_t") : CHECKED(nullptr, unget_wch, static_cast<wchar_t>(code));
}
DEF(nc, getsyx)()
{
    void* window = (TRY(screen()), GLOBAL(void*, newscr));
    return CALL_IN(curses, bool, is_leaveok, window) ? tupleOf(pyInt(-1), pyInt(-1)) : tupleOf(pyInt(NC(getcury, window)), pyInt(NC(getcurx, window)));
}
DEF(nc, setsyx)(int y, int x) { return screen() ? NC(leaveok, GLOBAL(void*, newscr), y == -1 && x == -1), NC(wmove, GLOBAL(void*, newscr), y, x), None : JSValue(); }
DEF(nc, getmouse)()
{
    MouseEvent event;
    return PLAIN(getmouse, &event) ? tupleOf(pyInt(event.id), pyInt(event.x), pyInt(event.y), pyInt(event.z), pyInt(event.state)) : nullptr;
}
DEF(nc, mousemask)(Masked<unsigned long> mask)
{
    MouseMask former, available = (TRY(screen()), CALL_IN(curses, MouseMask, mousemask, static_cast<MouseMask>(mask), &former));
    return tupleOf(pyInt(available), pyInt(former));
}
DEF(nc, getwin)(JSValue file)
{
    TemporaryFile copy(TRY(screen()) ? tmpfile() : nullptr);
    JSValue data = TRY(isUsable(copy) ? callAttr(file, ID(read)) : JSValue());
    Bytes bytes = TRY(isBytes(data) ? asBytesObject(data) : typeError("f.read() returned %.100s instead of bytes", data))->span();
    return fwrite(bytes.data(), 1, bytes.size(), copy.get()) == bytes.size() ? rewind(copy.get()), newWindow(NEW_WINDOW(getwin, copy.get())) : osError();
}
DEF(nc, newpad)(int lines, int columns) { return screen() ? newWindow(NEW_WINDOW(newpad, lines, columns)) : nullptr; }
DEF(nc, newwin)(Values args)
{
    int lines, columns, y = 0, x = 0;
    return parseGroup("_curses", "newwin", args, 2, lines, columns, y, x) && screen() ? newWindow(NEW_WINDOW(newwin, lines, columns, y, x)) : nullptr;
}
DEF(nc, initscr)(PyModule* module)
{
    TRY(hasScreen ? NC(wrefresh, GLOBAL(void*, stdscr)) != failed || complain("NULL", "wrefresh", "initscr") : CALL_IN(curses, void*, initscr) || complain("NULL", "initscr", nullptr));
    if (!std::exchange(hasScreen, hasTerminal = true)) {
        auto* map = CALL_IN(curses, uint32_t*, _nc_acs_map) ?: &VARIABLE_IN(curses, uint32_t, acs_map);
        for (auto name : std::string_view("lULCORNER mLLCORNER kURCORNER jLRCORNER tLTEE uRTEE vBTEE wTTEE qHLINE xVLINE nPLUS oS1 sS9 `DIAMOND aCKBOARD fDEGREE gPLMINUS ~BULLET ,LARROW +RARROW .DARROW -UARROW hBOARD iLANTERN 0BLOCK "
            "lBSSB mSSBB kBBSS jSBBS uSBSS tSSSB vSSBS wBSSS qBSBS xSBSB nSSSS pS3 rS7 yLEQUAL zGEQUAL {PI |NEQUAL }STERLING") | std::views::split(' '))
            module->dict->set(intern(format("ACS_%s", std::string_view(name).substr(1))), pyInt(map[+name[0]]));
        addConstants(module, "LINES, COLS", { GLOBAL(int, LINES), GLOBAL(int, COLS) });
    }
    PyWindow* result = newWindow(GLOBAL(void*, stdscr), "initscr");
    return encodingOfScreen() = result->encoding.get(), result;
}
DEF(nc, setupterm)(CString& name, int file)
{
    if (file == -1)
        file = TRY(toFileDescriptor(TRY(unlessNone(rt().sys->get(ID(stdout))) ?: raise(cursesError(), "lost sys.stdout"))));
    if (int error; !hasTerminal && NC(setupterm, name.data(), file, &error) == failed)
        return raise(cursesError(), "setupterm: %s", !error ? "could not find terminal" : error == -1 ? "could not find terminfo database" : "unknown error");
    return hasTerminal = true, None;
}
DEF(nc, get_escdelay)() { return pyInt(GLOBAL(int, ESCDELAY)); }
DEF(nc, set_escdelay)(int milliseconds) { return milliseconds > 0 ? CHECKED(nullptr, set_escdelay, milliseconds) : valueError("ms must be > 0"); }
DEF(nc, get_tabsize)() { return pyInt(GLOBAL(int, TABSIZE)); }
DEF(nc, set_tabsize)(int size) { return size > 0 ? CHECKED(nullptr, set_tabsize, size) : valueError("size must be > 0"); }
DEF(nc, update_lines_cols)(PyModule* module) { return updateSize(module); }
DEF(nc, resizeterm)(PyModule* module, short lines, short columns) { return PLAIN(resizeterm, +lines, +columns) ? updateSize(module) : JSValue(); }
DEF(nc, resize_term)(PyModule* module, short lines, short columns) { return PLAIN(resize_term, +lines, +columns) ? updateSize(module) : JSValue(); }
DEF(nc, start_color)(PyModule* module) { return noneIf(PLAIN(start_color) && (hasColors = addConstants(module, "COLORS, COLOR_PAIRS", { GLOBAL(int, COLORS), GLOBAL(int, COLOR_PAIRS) }))); }
DEF(nc, has_extended_color_support)() { return pyBool(hasExtendedColors()); }
DEF(nc, use_default_colors)() { return colors() ? CHECKED(nullptr, use_default_colors) : JSValue(); }
DEF(nc, assume_default_colors)(int foreground, int background) { return colors() ? CHECKED(nullptr, assume_default_colors, foreground, background) : JSValue(); }
DEF(nc, color_pair)(int pair) { return colors() ? pyInt((pair & 255) << 8) : JSValue(); }
DEF(nc, pair_number)(int attributes) { return colors() ? pyInt(pairOf(attributes)) : JSValue(); }
DEF(nc, color_content)(Number<Range::Color> color) { return contentOf(color.value, "extended_color_content", 3); }
DEF(nc, pair_content)(Number<Range::Pair> pair) { return contentOf(pair.value, "extended_pair_content", 2); }
DEF(nc, init_color)(Number<Range::Color> color, Number<Range::Component> red, Number<Range::Component> green, Number<Range::Component> blue)
{
    return !colors() ? JSValue() : hasExtendedColors() ? CHECKED(nullptr, init_extended_color, color, red, green, blue) : CHECKED(nullptr, init_color, color, red, green, blue);
}
DEF(nc, init_pair)(Number<Range::Pair> pair, Number<Range::ColorOrDefault> foreground, Number<Range::ColorOrDefault> background)
{
    const char* function = hasExtendedColors() ? "init_extended_pair" : "init_pair";
    return TRY(colors()) && callAddress<int>(curses.find(function), pair, foreground, background) != failed ? None : pair.value >= GLOBAL(int, COLOR_PAIRS) ? noSuchPair() : complain("ERR", function, "init_pair");
}
DEF(nc, putp)(Capability& text) { return CHECKED(nullptr, putp, text.data); }
DEF(nc, tigetflag)(CString& name) { return terminal() ? pyInt(NC(tigetflag, name.data())) : JSValue(); }
DEF(nc, tigetnum)(CString& name) { return terminal() ? pyInt(NC(tigetnum, name.data())) : JSValue(); }
DEF(nc, tigetstr)(CString& name)
{
    const char* text = (TRY(terminal()), NC_TEXT(tigetstr, name.data()));
    return std::bit_cast<uintptr_t>(text) + 1 > 1 ? newBytes(text) : None;
}
DEF(nc, tparm, "ParseTuple:(str, i1=0, i2=0, i3=0, i4=0, i5=0, i6=0, i7=0, i8=0, i9=0, /)")(Capability& text, int a, int b, int c, int d, int e, int f, int g, int h, int i)
{
    return terminal() ? checkedText(reinterpret_cast<char* (*)(void*, ...)>(ADDRESS_IN(curses, tparm))(text.data, a + 0L, b + 0L, c + 0L, d + 0L, e + 0L, f + 0L, g + 0L, h + 0L, i + 0L), "tparm") : JSValue();
}

// Panels

static JSValue panelError() { return STATE(newExceptionType("_curses_panel.error", { }, "Exception raised when a curses panel library function returns an error.")); }
struct PyPanel : PyObject {
    PY_CELL(PyPanel, PyObject)
    PY_FIELDS(JSValue, data, PyWindow*, window)
    void willDie() { CALL_IN(panel, int, del_panel, std::exchange(handle, nullptr)), shown = nullptr; }
    bool needsFinalizing() const { return handle; }
    JSValue show(PyWindow* other) { return window = other, shown = other->owner, None; }
    void* handle;
    std::shared_ptr<Window> shown;
};
#define PANEL(caller, ...) (CALL_IN(panel, int, caller##_panel, self->handle __VA_OPT__(,) __VA_ARGS__) == failed ? complain("ERR", #caller "_panel", #caller, panelError()) : None)
static JSValue neighborOf(void* handle, const char* function) { return noted(CALL_IN(panel, PyPanel*, panel_userptr, TRY_OR(return None, callAddress<void*>(panel.find(function), handle)))); }
PY_TYPE(pan, "_curses_panel.panel", PyPanel, object)
DEF(pan, above)(PyPanel* self) { return neighborOf(self->handle, "panel_above"); }
DEF(pan, below)(PyPanel* self) { return neighborOf(self->handle, "panel_below"); }
DEF(pan, bottom)(PyPanel* self) { return PANEL(bottom); }
DEF(pan, hide)(PyPanel* self) { return PANEL(hide); }
DEF(pan, show)(PyPanel* self) { return PANEL(show); }
DEF(pan, top)(PyPanel* self) { return PANEL(top); }
DEF(pan, move)(PyPanel* self, int y, int x) { return PANEL(move, y, x); }
DEF(pan, replace)(PyPanel* self, PyWindow* window) { return PANEL(replace, window->handle) ? self->show(window) : JSValue(); }
DEF(pan, hidden)(PyPanel* self) { return pyBool(CALL_IN(panel, int, panel_hidden, self->handle)); }
DEF(pan, window)(PyPanel* self) { return self->window; }
DEF(pan, set_userptr)(PyPanel* self, JSValue data) { return screen() ? self->data = data, None : JSValue(); }
DEF(pan, userptr)(PyPanel* self) { return screen() ? self->data.get() ?: complain("NULL", "panel_userptr", "userptr", panelError()) : JSValue(); }
PY_MODULE(panels, "_curses_panel")(PyModule* module)
{
    return importModule(ID(_curses)) && module->add(TYPE(pan)) && module->add("error", panelError()) && module->add("version", STR("2.1")) && module->add("__version__", STR("2.1"));
}
DEF(panels, bottom_panel)() { return screen() ? neighborOf(nullptr, "panel_above") : JSValue(); }
DEF(panels, top_panel)() { return screen() ? neighborOf(nullptr, "panel_below") : JSValue(); }
DEF(panels, update_panels)() { return screen() ? CALL_IN(panel, void, update_panels), None : JSValue(); }
DEF(panels, new_panel)(PyWindow* window)
{
    auto* self = make<PyPanel>(TYPE(pan));
    self->handle = TRY(CALL_IN(panel, void*, new_panel, window->handle) ?: complain("NULL", "new_panel", nullptr, panelError()));
    return CALL_IN(panel, int, set_panel_userptr, self->handle, self), self->show(window), watch(self), self;
}

#include "Curses.inc"

} // namespace JSC::Py
#endif
