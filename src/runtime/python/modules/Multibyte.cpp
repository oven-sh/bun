#include "config.h"
#include "Py.h"

namespace CJK {
#include "Python.h"
#include "cjkcodecs/multibytecodec.h"
struct Module {
    int mapCount, codecCount;
    std::array<const char*, 3>* maps;
    MultibyteCodec* codecs;
};
#define FOR_EACH_REGION(macro) macro(cn) macro(hk) macro(iso2022) macro(jp) macro(kr) macro(tw)
#define DECLARE(region) extern "C" Module* PyInit__codecs_##region();
#define FIND(region) !strcmp(name, "_codecs_" #region) ? PyInit__codecs_##region() :
FOR_EACH_REGION(DECLARE)
extern "C" Module* cjkModule(const char* name) { return FOR_EACH_REGION(FIND) nullptr; }
extern "C" void* cjkMap(Module* module, const char* name) { return std::find_if(module->maps, module->maps + module->mapCount, [&](auto& map) { return !strcmp(map[0], name + 6); }); }
}

namespace JSC::Py {

constexpr int MBENC_RESET = 2;
struct PyMultibyte : PyObject {
    PY_CELL(PyMultibyte, PyObject)
    PY_FIELDS(JSString*, errors, JSString*, pendingText, PyBytes*, pendingBytes, JSValue, stream)
    JSValue initialize(const CJK::MultibyteCodec* with, const CString& handler, bool encodes)
    {
        codec = with, errors = handler.isNull() ? ID(strict) : newStr(handler.data()), pendingText = STR(""), pendingBytes = emptyBytes();
        auto* start = encodes ? codec->encinit : codec->decinit;
        return start ? start(&state, codec) : 0, this;
    }
    // Returns the replacement.
    JSValue recover(PyType* type, JSValue input, ssize length, ssize& position, ssize code, JSString* handler, Held<>& error)
    {
        bool encodes = type == ty().UnicodeEncodeError;
        if (code < MBERR_TOOFEW)
            return runtimeError("internal codec error");
        ssize size = code > 0 ? code : encodes ? position : length - position;
        if (equalStrings(handler, "ignore") || equalStrings(handler, "replace"))
            return position += size, equalStrings(handler, "ignore") ? STR("") : characterStr(encodes ? '?' : 0xfffd);
        if (JSString* reason = code > 0 ? STR("illegal multibyte sequence") : STR("incomplete multibyte sequence"); auto* earlier = asOrNull<PyUnicodeError>(error.get()))
            earlier->start = position, earlier->end = position + size, earlier->reason = reason;
        else
            error = TRY(call(type, newStr(codec->encoding), input, pyInt(position), pyInt(position + size), reason));
        if (equalStrings(handler, "strict"))
            return raiseObject(type, error);
        JSValue result = TRY(call(TRY(lookupErrorHandler(TRY(utf8(handler)).data())), error));
        auto pair = isTuple(result) ? as<PyTuple>(result)->span() : Values();
        if (pair.size() != 2 || !(isStr(pair[0]) || (encodes && isBytes(pair[0]))) || !isInt(pair[1]))
            return typeError("%scoding error handler must return (str, int) tuple", encodes ? "en" : "de");
        position = int64IfFits(pair[1]).value_or(-1 - length);
        position += position < 0 ? length : 0;
        return position < 0 || position > length ? indexError("position %zd from error handler out of bounds", position) : pair[0];
    }
    Size encode(BytesBuilder& out, JSValue text, JSString* handler, int flags)
    {
        Str characters(text);
        Vector<char32_t, 64> data(characters.size(), [&](size_t i) { return characters[i]; });
        ssize position = 0;
        auto write = [&](ssize room, const auto& function) {
            uint8_t* destination = TRY_OR(return ssize(MBERR_INTERNAL), out.extend(room));
            ssize result = function(&destination, room);
            return out.shrink(destination - out.data()), result;
        };
        Held error;
        for (PoolMark mark; position < characters.size(); mark.reset()) {
            ssize result = write((data.size() - position) * 2 + 16, [&](uint8_t** destination, ssize room) { return codec->encode(&state, codec, 4, data.begin(), &position, data.size(), destination, room, flags); });
            if (!result || (result == MBERR_TOOFEW && !(flags & MBENC_FLUSH)))
                break;
            if (result == MBERR_TOOSMALL)
                continue;
            if (JSValue replacement = TRY(recover(ty().UnicodeEncodeError, text, data.size(), position, result, handler, error)); isBytes(replacement))
                out.append(as<PyBytes>(replacement)->span());
            else
                TRY(encode(out, replacement, ID(strict), MBENC_FLUSH));
            if (result == MBERR_TOOFEW)
                break;
        }
        if (codec->encreset && (flags & MBENC_RESET))
            write(16, [&](uint8_t** destination, ssize room) { return codec->encreset(&state, codec, destination, room); });
        return position;
    }
    JSValue encodeMore(JSValue input, bool isFinal)
    {
        JSValue text = isStr(input) ? input : TRY(strObject(input));
        JSString* earlier = pendingText;
        if (earlier->length())
            text = TRY(concat(earlier, asStr(text)));
        BytesBuilder out;
        pendingText = STR("");
        ssize position = TRY_OR(return (pendingText = earlier, Failure()), encode(out, text, errors, isFinal ? MBENC_FLUSH | MBENC_RESET : 0));
        pendingText = asStr(sequenceSlice(asStr(text), position, ssizeMax));
        return out.finish();
    }
    bool decodeMore(StrBuilder& out, Bytes data, bool isFinal)
    {
        PyBytes* input = as<PyBytes>(TRY(add(pendingBytes, TRY(newBytes(data)))));
        PyBytes* original = pendingBytes.exchange(emptyBytes());
        Vector<uint32_t, 64> characters(input->size() * 2);
        ssize position = 0;
        Held error;
        for (PoolMark mark; position < input->size(); mark.reset()) {
            CJK::_PyUnicodeWriter writer { characters.begin() };
            const uint8_t* next = input->data() + position;
            ssize result = codec->decode(&state, codec, &next, input->size() - position, &writer);
            position = next - input->data();
            out.append(newStr(std::span(reinterpret_cast<const char32_t*>(writer.data), writer.pos)));
            if (!result || (result == MBERR_TOOFEW && !isFinal))
                break;
            out.append(asStr(TRY_OR(return result == MBERR_TOOFEW && !(pendingBytes = original), recover(ty().UnicodeDecodeError, input, input->size(), position, result, errors, error))));
        }
        return setPending(newBytes(input->span().subspan(position)), STR("pending buffer overflow"));
    }
    bool setPending(PyBytes* bytes, JSString* reason)
    {
        return bytes->size() <= MAXDECPENDING ? pendingBytes = newBytes(bytes->span()), true : raiseObject(ty().UnicodeDecodeError, tupleOf(newStr(codec->encoding), bytes, pyInt(0), pyInt(bytes->size()), reason));
    }
    JSValue decodeMore(Bytes data, bool isFinal)
    {
        StrBuilder out;
        return TRY(decodeMore(out, data, isFinal)), out.finish();
    }
    JSValue read(JSString* method, JSValue limit)
    {
        if (!isNone(limit) && !isInt(limit))
            return typeError("arg 1 must be an integer");
        StrBuilder out;
        for (ssize size = isNone(limit) ? -1 : TRY(intToSize(limit)), mark = pool.size; size; size = 1, drainPool(mark)) {
            JSValue data = TRY(size < 0 ? callAttr(stream, method) : callAttr(stream, method, pyInt(size)));
            if (!isBytes(data))
                return typeError("stream function returned a non-bytes object (%T)", data);
            bool isFinal = size < 0 || !as<PyBytes>(data)->size();
            if (TRY(decodeMore(out, as<PyBytes>(data)->span(), isFinal)); isFinal || !out.isEmpty())
                break;
        }
        return out.finish();
    }
    const CJK::MultibyteCodec* codec { nullptr };
    CJK::MultibyteCodec_State state { };
};

PY_TYPE(codec, "_multibytecodec.MultibyteCodec", PyMultibyte, object)
DEF(codec, encode)(PyMultibyte* self, JSValue input, CString& errors)
{
    JSValue text = isStr(input) ? input : TRY(strObject(input));
    return tupleOf(TRY(as<PyMultibyte>(make<PyMultibyte>(TYPE(codec))->initialize(self->codec, errors, true))->encodeMore(text, true)), pyInt(strLength(asStr(text))));
}
DEF(codec, decode)(PyMultibyte* self, Buffer& input, CString& errors) { return tupleOf(TRY(as<PyMultibyte>(make<PyMultibyte>(TYPE(codec))->initialize(self->codec, errors, false))->decodeMore(input.span(), true)), pyInt(input.length)); }
static JSValue newStateful(PyType* type, const CString& errors, bool encodes, JSValue stream = { })
{
    auto* self = make<PyMultibyte>(type);
    JSValue codec = TRY(getAttr(type, ID(codec)));
    self->stream = stream;
    return typeOf(codec) == TYPE(codec) ? self->initialize(as<PyMultibyte>(codec)->codec, errors, encodes) : typeError("codec is unexpected type");
}
static bool initializeNothing(JSValue, const Args&) { return true; }
PY_TYPE(IncrementalEncoder, "_multibytecodec.MultibyteIncrementalEncoder", PyMultibyte, object)
USE_SLOT(IncrementalEncoder, tp_init, initializeNothing)
NEW(IncrementalEncoder, "ParseKeywords:IncrementalEncoder(errors=<unrepresentable>)")(PyType* type, CString& errors) { return newStateful(type, errors, true); }
PY_TYPE(IncrementalDecoder, "_multibytecodec.MultibyteIncrementalDecoder", PyMultibyte, object)
USE_SLOT(IncrementalDecoder, tp_init, initializeNothing)
NEW(IncrementalDecoder, "ParseKeywords:IncrementalDecoder(errors=<unrepresentable>)")(PyType* type, CString& errors) { return newStateful(type, errors, false); }
PY_TYPE(StreamReader, "_multibytecodec.MultibyteStreamReader", PyMultibyte, object)
USE_SLOT(StreamReader, tp_init, initializeNothing)
NEW(StreamReader, "ParseKeywords:StreamReader(stream, errors=<unrepresentable>)")(PyType* type, JSValue stream, CString& errors) { return newStateful(type, errors, false, stream); }
PY_TYPE(StreamWriter, "_multibytecodec.MultibyteStreamWriter", PyMultibyte, object)
USE_SLOT(StreamWriter, tp_init, initializeNothing)
NEW(StreamWriter, "ParseKeywords:StreamWriter(stream, errors=<unrepresentable>)")(PyType* type, JSValue stream, CString& errors) { return newStateful(type, errors, true, stream); }
GETTER(IncrementalEncoder, errors)(PyMultibyte* self) { return self->errors; }
SETTER(IncrementalEncoder, errors)(PyMultibyte* self, JSValue value) { return !value ? attributeError("cannot delete attribute") : !isStr(value) ? typeError("errors must be a string") : (self->errors = asStr(value), true); }
DEF(IncrementalEncoder, encode)(PyMultibyte* self, JSValue input, bool isFinal) { return self->encodeMore(input, isFinal); }
DEF(IncrementalEncoder, getstate)(PyMultibyte* self)
{
    BytesBuilder out;
    PyBytes* pending = TRY(encodeUTF8(self->pendingText));
    out.append(pending->size()), out.append(pending->span()), out.append(Bytes(self->state.c));
    return intFromByteArray(out.span(), true, false);
}
DEF(IncrementalEncoder, setstate)(PyMultibyte* self, JSValue state)
{
    uint8_t bytes[17];
    TRY(isInt(state) ? intToByteArray(state, bytes, true, false) : typeError("setstate() argument must be int, not %.50s", nameOfTypeOrNone(state)));
    self->pendingText = TRY(bytes[0] <= 8 ? decodeUTF8(Bytes(bytes + 1, bytes[0])) : raise(ty().UnicodeError, "pending buffer too large"));
    return memcpy(self->state.c, bytes + 1 + bytes[0], 8), None;
}
DEF(IncrementalEncoder, reset)(PyMultibyte* self) { return self->pendingText = STR(""), TRY(!!self->encodeMore(STR(""), true)), None; }
SHARE(IncrementalDecoder, IncrementalEncoder, errors)
DEF(IncrementalDecoder, decode)(PyMultibyte* self, Buffer& input, bool isFinal) { return self->decodeMore(input.span(), isFinal); }
DEF(IncrementalDecoder, getstate)(PyMultibyte* self) { return tupleOf(self->pendingBytes, intFromByteArray(self->state.c, true, false)); }
DEF(IncrementalDecoder, setstate)(PyMultibyte* self, PyTuple* state)
{
    CJK::MultibyteCodec_State value;
    if (state->size() != 2 || !isBytes(state->at(0)) || !isInt(state->at(1)))
        return typeError("setstate(): illegal state argument");
    TRY(intToByteArray(state->at(1), value.c, true, false) && self->setPending(as<PyBytes>(state->at(0)), STR("pending buffer too large")));
    return self->state = value, None;
}
DEF(IncrementalDecoder, reset)(PyMultibyte* self) { return self->codec->decreset ? self->codec->decreset(&self->state, self->codec) : 0, self->pendingBytes = emptyBytes(), None; }
SHARE(StreamReader, IncrementalDecoder, errors, reset)
MEMBER(StreamReader, stream, stream)
DEF(StreamReader, read)(PyMultibyte* self, JSValue size) { return self->read(ID(read), size); }
DEF(StreamReader, readline)(PyMultibyte* self, JSValue size) { return self->read(ID(readline), size); }
DEF(StreamReader, readlines)(PyMultibyte* self, JSValue size) { return callMethod(TRY(self->read(ID(read), size)), ID(splitlines), True); }
SHARE(StreamWriter, StreamReader, errors, stream)
DEF(StreamWriter, write)(PyMultibyte* self, JSValue text) { return TRY(!!callMethod(self->stream, ID(write), TRY(self->encodeMore(text, false)))), None; }
DEF(StreamWriter, writelines)(PyMultibyte* self, JSValue lines)
{
    TRY(isSequence(lines) || typeError("arg must be a sequence object"));
    for (ssize i = 0; i < TRY(sequenceLength(lines)); ++i)
        TRY(!!StreamWriter_write(self, TRY(sequenceItem(lines, i))));
    return None;
}
DEF(StreamWriter, reset)(PyMultibyte* self)
{
    JSValue rest = self->pendingText->length() ? self->encodeMore(STR(""), true) : emptyBytes();
    self->pendingText = STR("");
    return TRY(!as<PyBytes>(TRY(rest))->size() || callMethod(self->stream, ID(write), rest)), None;
}
DEF(multibyte, __create_codec)(JSValue) { return valueError("argument type invalid"); }
PY_MODULE(multibyte, "_multibytecodec")(PyModule* module) { return module->add(TYPE(IncrementalEncoder)) && module->add(TYPE(IncrementalDecoder)) && module->add(TYPE(StreamReader)) && module->add(TYPE(StreamWriter)); }

static JSValue getCodec(CJK::Module* module, JSValue name)
{
    if (!isStr(name))
        return typeError("encoding name must be a string.");
    CString text = TRY(utf8(name));
    for (auto& codec : std::span(module->codecs, module->codecCount)) {
        if (!strcmp(text, codec.encoding))
            return codec.codecinit ? codec.codecinit(&codec) : 0, make<PyMultibyte>(TYPE(codec))->initialize(&codec, { }, true);
    }
    return raise(ty().LookupError, "no such codec is supported.");
}
DEF(cn, getcodec, "(name, /)")(JSValue name) { return getCodec(CJK::PyInit__codecs_cn(), name); }
PY_MODULE(cn, "_codecs_cn")(PyModule*) { return true; }
DEF(hk, getcodec, "(name, /)")(JSValue name) { return getCodec(CJK::PyInit__codecs_hk(), name); }
PY_MODULE(hk, "_codecs_hk")(PyModule*) { return true; }
DEF(iso2022, getcodec, "(name, /)")(JSValue name) { return getCodec(CJK::PyInit__codecs_iso2022(), name); }
PY_MODULE(iso2022, "_codecs_iso2022")(PyModule*) { return true; }
DEF(jp, getcodec, "(name, /)")(JSValue name) { return getCodec(CJK::PyInit__codecs_jp(), name); }
PY_MODULE(jp, "_codecs_jp")(PyModule*) { return true; }
DEF(kr, getcodec, "(name, /)")(JSValue name) { return getCodec(CJK::PyInit__codecs_kr(), name); }
PY_MODULE(kr, "_codecs_kr")(PyModule*) { return true; }
DEF(tw, getcodec, "(name, /)")(JSValue name) { return getCodec(CJK::PyInit__codecs_tw(), name); }
PY_MODULE(tw, "_codecs_tw")(PyModule*) { return true; }

#include "Multibyte.inc"

} // namespace JSC::Py
