#include "config.h"
#include "Py.h"

#include "AllowingThreads.h"

namespace JSC::Py {

struct Io {
    Io(Bytes bytes = { }) : input(bytes.data() ?: reinterpret_cast<const uint8_t*>("")), inputSize(bytes.size()) { }
    Bytes rest() const { return { input, inputSize }; }
    JSString* text() const { return newStr(std::string_view(message, messageSize)); }
    const uint8_t* input;
    size_t inputSize;
    uint8_t* output { nullptr };
    size_t outputSize { 0 };
    const char* message { nullptr };
    size_t messageSize { 0 };
};
struct Filter {
    uint64_t id;
    uint32_t options[10];
};
extern "C" {
void* Bun__Python__newDeflater(int level, int windowBits, int memoryLevel, int strategy);
void* Bun__Python__newInflater(int windowBits);
void* Bun__Python__newZstd(bool compresses);
void* Bun__Python__newBzip2(uint8_t level);
int Bun__Python__newLzma(void*&, bool compresses, int format, uint64_t checkOrMemoryLimit, const Filter*, size_t);
uint32_t Bun__Python__lzmaCheck(void*);
bool Bun__Python__applyLzmaPreset(Filter&, uint32_t);
int Bun__Python__encodeFilter(const Filter&, uint8_t*);
int Bun__Python__decodeFilter(Filter&, const Io&);
void* Bun__Python__copyCodec(void*);
void Bun__Python__freeCodec(void*);
int Bun__Python__setDictionary(void*, Io&, bool isPrefix = false);
void* Bun__Python__digestDictionary(const Io&, int level);
void Bun__Python__useDictionary(void*, void* digested);
int Bun__Python__buildDictionary(Io& samples, const size_t*, size_t, const Io* content, int level);
int Bun__Python__setParameter(void*, Io&, unsigned key, int64_t);
int Bun__Python__stepCodec(void*, Io&, int flush);
ssize Bun__Python__zstdFrameSize(const uint8_t*, size_t);
uint32_t Bun__Python__checksum(bool isCRC, uint32_t, const uint8_t*, size_t);
}
enum { Z_OK, Z_STREAM_END, Z_NEED_DICT, Z_STREAM_ERROR = -2, Z_DATA_ERROR = -3, Z_MEM_ERROR = -4, Z_BUF_ERROR = -5 };

struct Format {
    Failure (*raise)(int code, const Io&, const char* activity);
    const char* atEnd;
    bool startsOverAfterError { false };
};

struct PyCodec : PyObject {
    PY_CELL(PyCodec, PyObject)
    PY_FIELDS(JSValue, dictionary, PyBytes*, unusedData, PyBytes*, unconsumedTail)
    ~PyCodec() { end(); }
    bool needsFinalizing() { return true; }
    void willDie() { end(); }
    static PyCodec* create(PyType* type, const Format& format, void* state)
    {
        auto* self = make<PyCodec>(type);
        self->format = &format, self->state = state;
        self->unusedData = emptyBytes(), self->unconsumedTail = emptyBytes();
        Py::vm().heap.reportExtraMemoryAllocated(self, 256 * KB);
        return self;
    }
    void end() { Bun__Python__freeCodec(std::exchange(state, nullptr)); }
    bool loadDictionary()
    {
        Buffer buffer;
        TRY(buffer.acquire(dictionary));
        Io io(buffer.span());
        int result = Bun__Python__setDictionary(state, io);
        return !result || format->raise(result, io, "while setting zdict");
    }
    // Until the input is used up, the stream ends or there are `limit` bytes.
    std::optional<int> run(Io& io, BytesBuilder& out, int flush, ssize limit = -1, ssize room = 16 * KB)
    {
        for (; state; room = std::min<ssize>(std::max<ssize>(out.size(), 16 * KB), 256 * MB)) {
            io.outputSize = limit < 0 ? room : std::min(room, limit - out.size());
            io.output = TRY_OR(return room > ssizeMax - 33 ? overflowError("byte string is too large") : memoryError(), out.extend(io.outputSize));
            memset(io.output, 0, io.outputSize);
            int result = allowingThreads([&] { return Bun__Python__stepCodec(state, io, flush); });
            out.shrink(out.size() - io.outputSize);
            if (result == Z_NEED_DICT && dictionary)
                TRY(loadDictionary());
            else if (result || out.size() == limit || (io.outputSize && !io.inputSize))
                return result;
        }
        return Z_STREAM_ERROR;
    }
    JSValue compress(Bytes data, int flush, const char* activity, ssize room = 16 * KB)
    {
        Io io(data);
        BytesBuilder out;
        int result = TRY(run(io, out, flush, -1, room));
        return result < 0 ? format->raise(result, io, activity) : out.finish();
    }
    void saveUnconsumed(Io& io, int result)
    {
        if (result == Z_STREAM_END && io.inputSize)
            unusedData = as<PyBytes>(add(unusedData, newBytes(io.rest()))), io.inputSize = 0;
        unconsumedTail = newBytes(io.rest());
        eof |= result == Z_STREAM_END;
    }
    const Format* format { nullptr };
    void* state { nullptr };
    Mutex mutex;
    Vector<uint8_t> input;
    size_t consumed { 0 };
    int mode { 0 };
    int level { 3 };
    bool eof { false };
    bool needsInput { true };
    bool hasFailed { false };
};

// zlib

enum { MAX_WBITS = 15, DEFLATED = 8, DEF_MEM_LEVEL = 8, DEF_BUF_SIZE = 16384, Z_NO_COMPRESSION = 0, Z_BEST_SPEED = 1, Z_BEST_COMPRESSION = 9, Z_DEFAULT_COMPRESSION = -1 };
enum { Z_DEFAULT_STRATEGY, Z_FILTERED, Z_HUFFMAN_ONLY, Z_RLE, Z_FIXED };
enum { Z_NO_FLUSH, Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_FINISH, Z_BLOCK, Z_TREES };
static JSValue zlibError() { return STATE(newExceptionType("zlib.error")); }
static Failure raiseZlib(int code, const Io& io, const char* activity)
{
    const char* text = code == Z_BUF_ERROR ? "incomplete or truncated stream" : code == Z_STREAM_ERROR ? "inconsistent stream state" : code == Z_DATA_ERROR ? "invalid input data" : nullptr;
    return io.message || text ? raise(zlibError(), "Error %d %s: %U", code, activity, io.message ? io.text() : newStr(text)) : raise(zlibError(), "Error %d %s", code, activity);
}
static constexpr Format zlibFormat { raiseZlib, "End of stream already reached" };

PY_TYPE(compressor, "zlib.Compress", PyCodec, object)
DEF(compressor, compress)(PyCodec* self, Buffer& data) { return Locker(self->mutex), self->compress(data.span(), Z_NO_FLUSH, "while compressing data"); }
DEF(compressor, flush)(PyCodec* self, int mode /* = Z_FINISH */)
{
    Locker locker(self->mutex);
    JSValue result = mode == Z_NO_FLUSH ? emptyBytes() : TRY(self->compress({ }, mode, "while flushing"));
    if (mode == Z_FINISH)
        self->end();
    return result;
}
DEF(compressor, copy)(PyCodec* self)
{
    Locker locker(self->mutex);
    if (!self->state)
        return valueError(typeOf(self) == TYPE(compressor) ? "Cannot copy flushed objects." : "Inconsistent stream state");
    auto* copy = PyCodec::create(typeOf(self), zlibFormat, TRY_OR(return memoryError(), Bun__Python__copyCodec(self->state)));
    copy->dictionary = self->dictionary, copy->unusedData = self->unusedData, copy->unconsumedTail = self->unconsumedTail, copy->eof = self->eof;
    return copy;
}
DEF(compressor, __copy__)(PyCodec* self) { return compressor_copy(self); }
DEF(compressor, __deepcopy__)(PyCodec* self, JSValue) { return compressor_copy(self); }

PY_TYPE(decompressor, "zlib.Decompress", PyCodec, object)
SHARE(decompressor, compressor, copy, __copy__, __deepcopy__)
MEMBER(decompressor, eof, eof)
GETTER(decompressor, unused_data)(PyCodec* self) { return self->unusedData; }
GETTER(decompressor, unconsumed_tail)(PyCodec* self) { return self->unconsumedTail; }
DEF(decompressor, decompress)(PyCodec* self, Buffer& data, NonNegative limit)
{
    Locker locker(self->mutex);
    Io io(data.span());
    BytesBuilder out;
    int result = TRY(self->run(io, out, Z_SYNC_FLUSH, limit.value ?: -1));
    self->saveUnconsumed(io, result);
    return result != Z_OK && result != Z_STREAM_END ? raiseZlib(result, io, "while decompressing data") : out.finish();
}
DEF(decompressor, flush)(PyCodec* self, ssize length /* = DEF_BUF_SIZE */)
{
    if (length <= 0)
        return valueError("length must be greater than zero");
    Locker locker(self->mutex);
    Io io(self->unconsumedTail->span());
    BytesBuilder out;
    int result = TRY(self->run(io, out, Z_FINISH, -1, length));
    self->saveUnconsumed(io, result);
    if (result == Z_STREAM_END)
        self->end();
    return result < 0 && self->state ? raiseZlib(result, io, "while decompressing data") : out.finish();
}
static JSValue newInflater(PyType* type, int windowBits, JSValue dictionary)
{
    auto* self = PyCodec::create(type, zlibFormat, TRY_OR(return valueError("Invalid initialization option"), Bun__Python__newInflater(windowBits)));
    self->dictionary = dictionary;
    return TRY(!dictionary || windowBits >= 0 || self->loadDictionary()), self;
}

PY_TYPE(buffering, "zlib._ZlibDecompressor", PyCodec, object)
NEW(buffering)(PyType* type, int windowBits, JSValue dictionary /* = { } */) { return newInflater(type, windowBits, dictionary); }
SHARE(buffering, decompressor, eof, unused_data)
MEMBER(buffering, needs_input, needsInput)
DEF(buffering, decompress)(PyCodec* self, Buffer& data, ssize limit)
{
    Locker locker(self->mutex);
    if (self->eof)
        return raise(ty().EOFError, self->format->atEnd);
    bool isBuffered = self->consumed < self->input.size();
    if (isBuffered && data.length)
        self->input.removeAt(0, std::exchange(self->consumed, 0)), self->input.append(data.span());
    Io io(isBuffered ? self->input.subspan(self->consumed) : data.span());
    BytesBuilder out;
    auto result = self->run(io, out, 0, std::max<ssize>(limit, -1));
    if (result != Z_OK && result != Z_STREAM_END) {
        self->input.clear(), self->hasFailed = true, self->needsInput |= self->format->startsOverAfterError;
        return self->format->raise(TRY(result), io, "while decompressing data");
    }
    self->eof = result == Z_STREAM_END;
    self->needsInput = !self->eof && !io.inputSize && (out.size() != limit || self->format == &zlibFormat);
    if (self->eof)
        self->unusedData = newBytes(io.rest());
    else if (isBuffered)
        self->consumed = self->input.size() - io.inputSize;
    else
        self->input = io.rest(), self->consumed = 0;
    return out.finish();
}

DEF(zlib, compress)(Buffer& data, int level, int windowBits)
{
    auto* self = PyCodec::create(TYPE(compressor), zlibFormat, TRY_OR(return raise(zlibError(), "Bad compression level"), Bun__Python__newDeflater(level, windowBits, DEF_MEM_LEVEL, 0)));
    JSValue result = self->compress(data.span(), Z_FINISH, "while compressing data");
    return self->end(), result;
}
DEF(zlib, decompress)(Buffer& data, int windowBits, NonNegative room)
{
    TRY(room < ssizeMax / 2 || newBytes(room));
    Io io(data.span());
    auto* self = PyCodec::create(TYPE(decompressor), zlibFormat, TRY_OR(return raiseZlib(Z_STREAM_ERROR, io, "while preparing to decompress data"), Bun__Python__newInflater(windowBits)));
    BytesBuilder out;
    int result = TRY(self->run(io, out, Z_FINISH, -1, room));
    self->end();
    return result != Z_STREAM_END ? raiseZlib(result ?: Z_BUF_ERROR, io, "while decompressing data") : out.finish();
}
DEF(zlib, compressobj)(int level, int method, int windowBits, int memoryLevel, int strategy, Buffer& dictionary)
{
    void* state = TRY_OR(return valueError("Invalid initialization option"), method == DEFLATED ? Bun__Python__newDeflater(level, windowBits, memoryLevel, strategy) : nullptr);
    auto* self = PyCodec::create(TYPE(compressor), zlibFormat, state);
    Io io(dictionary.span());
    return dictionary && Bun__Python__setDictionary(state, io) ? valueError("Invalid dictionary") : self;
}
DEF(zlib, decompressobj)(int windowBits, JSValue dictionary /* = { } */)
{
    return dictionary && !hasBuffer(dictionary) ? typeError("zdict argument must support the buffer protocol") : newInflater(TYPE(decompressor), windowBits, dictionary);
}
DEF(zlib, adler32)(Buffer& data, Masked<unsigned> value) { return pyInt(Bun__Python__checksum(false, value, Io(data.span()).input, data.length)); }
DEF(zlib, crc32)(Buffer& data, Masked<unsigned> value) { return pyInt(Bun__Python__checksum(true, value, Io(data.span()).input, data.length)); }
static Size secondLength(JSValue value, const char* function)
{
    if (!isInt(value))
        return typeError("%s() argument 3 must be int, not %.50s", function, nameOfTypeOrNone(value));
    ssize length = TRY(intToSize(value));
    return length < 0 ? valueError("len2 must be non-negative") : Size(length);
}
DEF(zlib, adler32_combine)(Masked<unsigned> first, Masked<unsigned> second, JSValue length)
{
    uint64_t base = 65521, rest = TRY(secondLength(length, "adler32_combine")) % base, low = first & 0xffff;
    auto reduced = [&](uint64_t sum, uint64_t amount) { return sum -= (sum >= amount) * amount, sum - (sum >= base) * base; };
    return pyInt(static_cast<uint32_t>(reduced(low + (second & 0xffff) + base - 1, base) | reduced(rest * low % base + (first >> 16) + (second >> 16) + base - rest, base * 2) << 16));
}
static uint32_t multiplyPolynomials(uint32_t a, uint32_t b)
{
    uint32_t product = 0;
    for (; a; a <<= 1, b = b >> 1 ^ (b & 1 ? 0xedb88320 : 0))
        product ^= a >> 31 ? b : 0;
    return product;
}
DEF(zlib, crc32_combine)(Masked<unsigned> first, Masked<unsigned> second, JSValue length)
{
    uint32_t result = first, power = 1 << 23;
    for (ssize count = TRY(secondLength(length, "crc32_combine")); count; count >>= 1, power = multiplyPolynomials(power, power))
        result = count & 1 ? multiplyPolynomials(power, result) : result;
    return pyInt(result ^ second);
}
DEF(zlib, __getattr__, "(name, /)")(JSValue name)
{
    if (!isStr(name) || !equalStrings(asStr(name), "__version__"))
        return attributeError("module 'zlib' has no attribute %R", name);
    return TRY(deprecationWarning("'__version__' is deprecated and slated for removal in Python 3.20")), STR("1.0");
}
PY_MODULE(zlib, "zlib")(PyModule* module)
{
    return module->add("error", zlibError()) && module->add(TYPE(buffering)) && module->add("ZLIB_VERSION", STR("1.3.1.zlib-ng")) && module->add("ZLIB_RUNTIME_VERSION", STR("1.3.1.zlib-ng")) && module->add("ZLIBNG_VERSION", STR("2.3.3"))
        && ADD_CONSTANTS(module, MAX_WBITS, DEFLATED, DEF_MEM_LEVEL, DEF_BUF_SIZE, Z_NO_COMPRESSION, Z_BEST_SPEED, Z_BEST_COMPRESSION, Z_DEFAULT_COMPRESSION, Z_FILTERED, Z_HUFFMAN_ONLY, Z_RLE, Z_FIXED, Z_DEFAULT_STRATEGY,
            Z_NO_FLUSH, Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_FINISH, Z_BLOCK, Z_TREES);
}

// _bz2 and _lzma

static constexpr Format bz2Format { [](int, const Io&, const char*) { return raise(ty().OSError, "Invalid data stream"); }, "End of stream already reached" };
PY_TYPE(bz2c, "_bz2.BZ2Compressor", PyCodec, object)
NEW(bz2c)(PyType* type, int level) { return level < 1 || level > 9 ? valueError("compresslevel must be between 1 and 9") : PyCodec::create(type, bz2Format, Bun__Python__newBzip2(level)); }
DEF(bz2c, compress)(PyCodec* self, Buffer& data) { return Locker(self->mutex), self->eof ? valueError("Compressor has been flushed") : self->compress(data.span(), 0, nullptr); }
DEF(bz2c, flush)(PyCodec* self) { return Locker(self->mutex), std::exchange(self->eof, true) ? valueError("Repeated call to flush()") : self->compress({ }, Z_FINISH, nullptr); }
PY_TYPE(bz2d, "_bz2.BZ2Decompressor", PyCodec, object)
NEW(bz2d)(PyType* type) { return PyCodec::create(type, bz2Format, Bun__Python__newBzip2(0)); }
DEF(bz2d, decompress)(PyCodec* self, Buffer& data, ssize limit)
{
    JSValue result = self->hasFailed ? valueError("Decompressor is unusable after a previous error") : buffering_decompress(self, data, limit);
    self->needsInput = !self->eof && !self->hasFailed && self->consumed >= self->input.size();
    return result;
}
SHARE(bz2d, buffering, eof, needs_input, unused_data)
PY_MODULE(bz2s, "_bz2")(PyModule* module) { return module->add(TYPE(bz2c)) && module->add(TYPE(bz2d)); }

enum { FORMAT_AUTO, FORMAT_XZ, FORMAT_ALONE, FORMAT_RAW, CHECK_NONE = 0, CHECK_CRC32 = 1, CHECK_CRC64 = 4, CHECK_SHA256 = 10, CHECK_ID_MAX = 15, CHECK_UNKNOWN = 16, MF_HC3 = 3, MF_HC4, MF_BT2 = 18, MF_BT3, MF_BT4, MODE_FAST = 1, MODE_NORMAL };
enum : int64_t { FILTER_LZMA1 = 0x4000000000000001, FILTER_LZMA2 = 33, FILTER_DELTA = 3, FILTER_X86, FILTER_POWERPC, FILTER_IA64, FILTER_ARM, FILTER_ARMTHUMB, FILTER_SPARC, PRESET_DEFAULT = 6, PRESET_EXTREME = 1LL << 31 };
static JSValue lzmaError() { return STATE(newExceptionType("_lzma.LZMAError", { }, "Call to liblzma failed.")); }
static Failure raiseLzma(int code, const Io& = { }, const char* = nullptr)
{
    static constexpr const char* messages[] = { "Unsupported integrity check", "", "", "Memory usage limit exceeded", "Input format not supported by decoder", "Invalid or unsupported options", "Corrupt input data", "Insufficient buffer space", "Internal error" };
    return code == -5 ? memoryError() : raise(lzmaError(), messages[-code - 3]);
}
static bool succeeded(int result) { return result >= 0 || raiseLzma(result); }
static constexpr Format lzmaFormat { raiseLzma, "Already at end of stream" };
static std::optional<uint32_t> toUInt32(JSValue value)
{
    uint64_t result = TRY(toUnsignedArgument(value, "uint32_t"));
    return result > UINT_MAX ? overflowError("Python int too large for C uint32_t") : std::optional<uint32_t>(result);
}
static constexpr const char* optionNames[] = { "lc", "lp", "pb", "dict_size", "mode", "nice_len", "mf", "depth", "dist", "start_offset" };
static auto optionsOf(uint64_t id) { return id == FILTER_LZMA1 || id == FILTER_LZMA2 ? std::views::iota(0, 8) : id == FILTER_DELTA ? std::views::iota(8, 9) : std::views::iota(9, 9 + (id >= FILTER_X86 && id <= FILTER_SPARC)); }
static bool applyPreset(Filter& filter, uint32_t preset) { return Bun__Python__applyLzmaPreset(filter, preset) || raise(lzmaError(), "Invalid compression preset: %u", preset); }
struct Filters {
    bool append(JSValue spec)
    {
        if (!isMapping(spec))
            return typeError("Filter specifier must be a dict or dict-like object");
        uint64_t id = TRY(toUnsignedArgument(TRY_OR(return valueError("Filter specifier must have an \"id\" entry"), TRY(getOptionalItem(spec, ID(id)))), "uint64_t"));
        auto known = optionsOf(id);
        if (known.empty())
            return valueError("Invalid filter ID: %llu", id);
        Filter& filter = filters[count++] = { id, { 0, 0, 0, 0, 0, 0, 0, 0, 1 } };
        JSValue preset = known.size() > 1 ? TRY(getOptionalItem(spec, ID(preset))) : JSValue();
        TRY(known.size() == 1 || applyPreset(filter, preset ? TRY(toUInt32(preset)) : PRESET_DEFAULT));
        ssize used = 1 + !!preset;
        for (int i : tidily(known)) {
            if (JSValue value = TRY(getOptionalItem(spec, intern(optionNames[i]))))
                filter.options[i] = TRY_OR(break, toUInt32(value)), ++used;
        }
        clearError();
        return used == TRY(length(spec)) || valueError("Invalid filter specifier for %s filter", known.size() > 1 ? "LZMA" : id == FILTER_DELTA ? "delta" : "BCJ");
    }
    bool parse(JSValue specs)
    {
        ssize size = TRY(sequenceLength(specs));
        if (size > 4)
            return valueError("Too many filters - liblzma supports a maximum of %d", 4);
        while (count < size)
            TRY(append(TRY(sequenceItem(specs, count))));
        return true;
    }
    JSValue codec(PyType* type, bool compresses, int format, uint64_t option)
    {
        auto* self = PyCodec::create(type, lzmaFormat, nullptr);
        return succeeded(Bun__Python__newLzma(self->state, compresses, format, option, filters, count)) ? self : nullptr;
    }
    int count { 0 };
    Filter filters[4] { };
};

PY_TYPE(lzmac, "_lzma.LZMACompressor", PyCodec, object)
SHARE(lzmac, bz2c, compress, flush)
NEW(lzmac, "ParseKeywords:(format=FORMAT_XZ, check=-1, preset=None, filters=None)")(PyType* type, int format, int check, JSValue presetValue, JSValue specs)
{
    if (format != FORMAT_XZ && check != -1 && check != CHECK_NONE)
        return valueError("Integrity checks are only supported by FORMAT_XZ");
    if (!isNone(presetValue) && !isNone(specs))
        return valueError("Cannot specify both preset and filter chain");
    uint32_t preset = isNone(presetValue) ? PRESET_DEFAULT : TRY(toUInt32(presetValue));
    if (format < FORMAT_XZ || format > FORMAT_RAW)
        return valueError("Invalid container format: %d", format);
    Filters chain;
    TRY(!isNone(specs) ? chain.parse(specs) : format == FORMAT_RAW ? valueError("Must specify filters for FORMAT_RAW") : format == FORMAT_ALONE ? applyPreset(chain.filters[chain.count++] = { FILTER_LZMA1 }, preset)
        : Bun__Python__applyLzmaPreset(chain.filters[chain.count++] = { FILTER_LZMA2 }, preset) || raiseLzma(-8));
    if (format == FORMAT_ALONE && (chain.count != 1 || chain.filters[0].id != FILTER_LZMA1))
        return valueError("Invalid filter chain for FORMAT_ALONE - must be a single LZMA1 filter");
    return chain.codec(type, true, format, check == -1 ? CHECK_CRC64 : check);
}
PY_TYPE(lzmad, "_lzma.LZMADecompressor", PyCodec, object)
SHARE(lzmad, buffering, decompress, eof, needs_input, unused_data)
GETTER(lzmad, check)(PyCodec* self) { return pyInt(Bun__Python__lzmaCheck(self->state)); }
NEW(lzmad)(PyType* type, int format, JSValue memoryLimit, JSValue specs)
{
    if (!isNone(memoryLimit) && format == FORMAT_RAW)
        return valueError("Cannot specify memory limit with FORMAT_RAW");
    uint64_t limit = isNone(memoryLimit) ? UINT64_MAX : TRY(toUnsignedArgument(memoryLimit, "uint64_t"));
    if ((format == FORMAT_RAW) == isNone(specs))
        return valueError(isNone(specs) ? "Must specify filters for FORMAT_RAW" : "Cannot specify filters except with FORMAT_RAW");
    if (format < FORMAT_AUTO || format > FORMAT_RAW)
        return valueError("Invalid container format: %d", format);
    Filters chain;
    return isNone(specs) || chain.parse(specs) ? chain.codec(type, false, format, limit) : JSValue();
}
DEF(lzmas, is_check_supported)(int check) { return pyBool(check == CHECK_NONE || check == CHECK_CRC32 || check == CHECK_CRC64 || check == CHECK_SHA256); }
DEF(lzmas, _encode_filter_properties)(JSValue spec)
{
    Filters chain;
    uint8_t encoded[5];
    int size = (TRY(chain.append(spec)), Bun__Python__encodeFilter(chain.filters[0], encoded));
    return succeeded(size) ? newBytes(Bytes(encoded, size)) : nullptr;
}
struct FilterID : Masked<uint64_t> { };
static bool convert(JSValue value, FilterID& result, Parameter) { return result.value = TRY(toUnsignedArgument(value, "lzma_vli")), true; }
DEF(lzmas, _decode_filter_properties)(FilterID id, Buffer& encoded)
{
    Filter filter { id };
    TRY(succeeded(Bun__Python__decodeFilter(filter, encoded.span())));
    PyDict* result = newDict();
    result->set(ID(id), pyInt(id));
    for (int i : optionsOf(id))
        (i < 3 ? id == FILTER_LZMA1 : i == 3 || filter.options[i]) && result->set(intern(optionNames[i]), pyInt(filter.options[i]));
    return optionsOf(id).empty() ? valueError("Invalid filter ID: %llu", id.value) : result;
}
PY_MODULE(lzmas, "_lzma")(PyModule* module)
{
    return ADD_CONSTANTS(module, FORMAT_AUTO, FORMAT_XZ, FORMAT_ALONE, FORMAT_RAW, CHECK_NONE, CHECK_CRC32, CHECK_CRC64, CHECK_SHA256,
        CHECK_ID_MAX, CHECK_UNKNOWN, FILTER_LZMA1, FILTER_LZMA2, FILTER_DELTA, FILTER_X86, FILTER_IA64, FILTER_ARM, FILTER_ARMTHUMB, FILTER_SPARC, FILTER_POWERPC, MF_HC3, MF_HC4, MF_BT2, MF_BT3, MF_BT4, MODE_FAST, MODE_NORMAL, PRESET_DEFAULT, PRESET_EXTREME)
        && module->add("LZMAError", lzmaError()) && module->add(TYPE(lzmac)) && module->add(TYPE(lzmad));
}

// _zstd

static JSValue zstdError() { return STATE(newExceptionType("compression.zstd.ZstdError", { }, "An error occurred in the zstd library.")); }
static Failure raiseZstd(int code, const Io& io, const char* activity) { return code == -64 ? memoryError() : raise(zstdError(), "Unable to %s: %U", *activity == 'w' ? "decompress Zstandard data" : activity, io.text()); }
static constexpr Format zstdFormat { raiseZstd, "Already at the end of a Zstandard frame.", true };
PY_STATIC(parameterTypes, &thisFile)
static constexpr struct ZstdParameter { const char* constant; const char* name; int key, low, high; } zstdParameters[] = {
    { "d_windowLogMax", "window_log_max", 100, 10, 31 }, { "c_compressionLevel", "compression_level", 100, -131072, 22 }, { "c_windowLog", "window_log", 101, 10, 31 }, { "c_hashLog", "hash_log", 102, 6, 30 },
    { "c_chainLog", "chain_log", 103, 6, 30 }, { "c_searchLog", "search_log", 104, 1, 30 }, { "c_minMatch", "min_match", 105, 3, 7 }, { "c_targetLength", "target_length", 106, 0, 131072 }, { "c_strategy", "strategy", 107, 1, 9 },
    { "c_enableLongDistanceMatching", "enable_long_distance_matching", 160, 0, 2 }, { "c_ldmHashLog", "ldm_hash_log", 161, 6, 30 }, { "c_ldmMinMatch", "ldm_min_match", 162, 4, 4096 },
    { "c_ldmBucketSizeLog", "ldm_bucket_size_log", 163, 1, 8 }, { "c_ldmHashRateLog", "ldm_hash_rate_log", 164, 0, 25 }, { "c_contentSizeFlag", "content_size_flag", 200, 0, 1 }, { "c_checksumFlag", "checksum_flag", 201, 0, 1 },
    { "c_dictIDFlag", "dict_id_flag", 202, 0, 1 }, { "c_nbWorkers", "nb_workers", 400, 0, 256 }, { "c_jobSize", "job_size", 401, 0, 1 << 30 }, { "c_overlapLog", "overlap_log", 402, 0, 9 },
};
static const ZstdParameter* findParameter(int key, bool compresses)
{
    auto* found = std::ranges::find_if(zstdParameters, [&](auto& parameter) { return parameter.key == key && (*parameter.constant == 'c') == compresses; });
    return found == std::end(zstdParameters) ? nullptr : found;
}
static uint64_t littleEndian(const uint8_t* bytes, size_t size, uint64_t result = 0) { return memcpy(&result, bytes, size), result; }

struct PyZstdDict : PyObject {
    PY_CELL(PyZstdDict, PyObject)
    PY_FIELDS(PyBytes*, content, PyDict*, digested)
    unsigned id { 0 };
};
PY_TYPE(zdict, "compression.zstd.ZstdDict", PyZstdDict, object)
NEW(zdict)(PyType* type, Buffer& content, bool isRaw)
{
    if (content.length < 8)
        return valueError("Zstandard dictionary content too short (must have at least eight bytes)");
    auto* self = make<PyZstdDict>(type);
    self->content = OWN(TRY(newBytes(content.span()))), self->digested = newDict();
    self->id = littleEndian(content.data, 4) == 0xec30a437 ? littleEndian(content.data + 4, 4) : 0;
    return isRaw || self->id ? self : valueError("invalid Zstandard dictionary");
}
SLOT(zdict, tp_repr)(PyZstdDict* self) { return format("<ZstdDict dict_id=%u dict_size=%zd>", self->id, self->content->size()); }
SLOT(zdict, sq_length)(PyZstdDict* self) { return self->content->size(); }
MEMBER(zdict, dict_id, id)
GETTER(zdict, dict_content)(PyZstdDict* self) { return self->content; }
GETTER(zdict, as_digested_dict)(PyZstdDict* self) { return tupleOf(self, pyInt(0)); }
GETTER(zdict, as_undigested_dict)(PyZstdDict* self) { return tupleOf(self, pyInt(1)); }
GETTER(zdict, as_prefix)(PyZstdDict* self) { return tupleOf(self, pyInt(2)); }

static bool setParameter(PyCodec* self, int key, int value, bool compresses)
{
    Io io;
    auto* known = findParameter(key, compresses);
    if (compresses && key == 100 && (value < known->low || value > known->high))
        return valueError("illegal compression level %d; the valid range is [%d, %d]", value, known->low, known->high);
    self->level = key == 100 ? value ?: 3 : self->level;
    const char* kind = compresses ? "compression" : "decompression";
    return (key && !Bun__Python__setParameter(self->state, io, key, value)) || (known ? valueError("%s parameter '%s' received an illegal value %d; the valid range is [%d, %d]", kind, known->name, value, known->low, known->high)
        : valueError("invalid %s parameter 'unknown parameter (key %d)'", kind, key));
}
static bool setOptions(PyCodec* self, JSValue options, bool compresses)
{
    if (!isAnyDict(options))
        return typeError("Zstd%sompressor() argument 'options' must be dict, not %T", compresses ? "C" : "Dec", options);
    for (JSValue item : TRY(toTuple(TRY(mappingItems(options))))->span()) {
        JSValue key = as<PyTuple>(item)->at(0);
        if (parameterTypes() && JSValue(typeOf(key)) == as<PyTuple>(parameterTypes())->at(compresses))
            return typeError("%scompression options dictionary key must not be a %sompressionParameter attribute", compresses ? "" : "de", compresses ? "Dec" : "C");
        int number = TRY(toCInt(key));
        TRY(setParameter(self, number, TRY(toCInt(as<PyTuple>(item)->at(1))), compresses));
    }
    return true;
}
static bool useDigested(PyCodec* self, PyZstdDict* dictionary)
{
    JSValue digested = *dictionary->digested->find(pyInt(self->level));
    if (!digested)
        dictionary->digested->set(pyInt(self->level), digested = PyCodec::create(TYPE(compressor), zlibFormat, TRY(Bun__Python__digestDictionary(dictionary->content->span(), self->level))));
    return Bun__Python__useDictionary(self->state, as<PyCodec>(digested)->state), true;
}
static bool setDictionary(PyCodec* self, JSValue value, bool compresses)
{
    int kind = compresses;
    if (auto* pair = typeOf(value) == ty().tuple ? as<PyTuple>(value) : nullptr; pair && pair->size() == 2 && typeOf(pair->at(0)) == TYPE(zdict) && isInt(pair->at(1)))
        kind = TRY(toCInt(pair->at(1))), value = pair->at(0);
    if (typeOf(value) != TYPE(zdict) || kind < 0 || kind > 2)
        return typeError("zstd_dict argument should be a ZstdDict object.");
    Io io(as<PyZstdDict>(value)->content->span());
    int result = kind || !compresses ? Bun__Python__setDictionary(self->state, io, kind == 2) : !useDigested(self, as<PyZstdDict>(value));
    return !result || (kind ? raiseZstd(result, io, compresses ? "load Zstandard dictionary or prefix for compression" : "load Zstandard dictionary or prefix for decompression")
        : raise(zstdError(), "Failed to create a ZSTD_%sDict instance from Zstandard dictionary content.", compresses ? "C" : "D"));
}
PY_TYPE(zstdc, "compression.zstd.ZstdCompressor", PyCodec, object)
CONSTANT(zstdc, CONTINUE, pyInt(0))
CONSTANT(zstdc, FLUSH_BLOCK, pyInt(1))
CONSTANT(zstdc, FLUSH_FRAME, pyInt(2))
MEMBER(zstdc, last_mode, mode)
NEW(zstdc)(PyType* type, JSValue level, JSValue options, JSValue dictionary)
{
    auto* self = PyCodec::create(type, zstdFormat, Bun__Python__newZstd(true));
    self->mode = 2;
    if (!isNone(level) && (!isNone(options) || !isInt(level)))
        return typeError(isNone(options) ? "invalid type for level, expected int" : "Only one of level or options should be used.");
    TRY(isNone(level) || setParameter(self, 100, TRY_OR(return (clearError(), valueError("illegal compression level; the valid range is [%d, %d]", -131072, 22)), toCInt(level)), true));
    return TRY((isNone(options) || setOptions(self, options, true)) && (isNone(dictionary) || setDictionary(self, dictionary, true))), self;
}
static JSValue compressInMode(PyCodec* self, Bytes data, int mode)
{
    Locker locker(self->mutex);
    JSValue result = self->compress(data, mode, "compress Zstandard data", data.size() + data.size() / 256 + 64);
    return self->mode = result ? mode : 2, result;
}
DEF(zstdc, compress)(PyCodec* self, Buffer& data, int mode /* = 0 */)
{
    return mode < 0 || mode > 2 ? valueError("mode argument wrong value, it should be one of ZstdCompressor.CONTINUE, ZstdCompressor.FLUSH_BLOCK, ZstdCompressor.FLUSH_FRAME.") : compressInMode(self, data.span(), mode);
}
DEF(zstdc, flush)(PyCodec* self, int mode /* = 2 */) { return mode < 1 || mode > 2 ? valueError("mode argument wrong value, it should be ZstdCompressor.FLUSH_FRAME or ZstdCompressor.FLUSH_BLOCK.") : compressInMode(self, { }, mode); }
DEF(zstdc, set_pledged_input_size)(PyCodec* self, JSValue value)
{
    auto size = isNone(value) ? UINT64_MAX : toUInt64(value);
    if (size ? !isNone(value) && *size >= UINT64_MAX - 1 : TRY(swallow(ty().OverflowError)))
        return valueError("size argument should be a positive int less than %llu", UINT64_MAX - 1);
    if (self->mode != 2)
        return valueError("set_pledged_input_size() method must be called when last_mode == FLUSH_FRAME");
    Io io;
    return Bun__Python__setParameter(self->state, io, 0, *size) ? raiseZstd(0, io, "set pledged uncompressed content size") : None;
}
PY_TYPE(zstdd, "compression.zstd.ZstdDecompressor", PyCodec, object)
SHARE(zstdd, buffering, decompress, eof, needs_input, unused_data)
NEW(zstdd)(PyType* type, JSValue dictionary, JSValue options)
{
    auto* self = PyCodec::create(type, zstdFormat, Bun__Python__newZstd(false));
    return TRY((isNone(dictionary) || setDictionary(self, dictionary, false)) && (isNone(options) || setOptions(self, options, false))), self;
}

static JSValue buildDictionary(PyBytes* custom, PyBytes* samples, PyTuple* sizes, ssize capacity, int level)
{
    if (capacity <= 0)
        return valueError("dict_size argument should be positive number.");
    Vector<size_t, 1> lengths;
    UInt128 total = 0;
    for (JSValue size : sizes->span())
        lengths.append(clampToInt64(TRY(isInt(size) ? size : typeError("an integer is required")))), total += lengths.last();
    if (total != static_cast<size_t>(samples->size()))
        return valueError("The samples size tuple doesn't match the concatenation's size.");
    PyBytes* result = TRY(newBytes(capacity));
    Io io(samples->span()), content(custom ? custom->span() : Bytes());
    io.output = result->data(), io.outputSize = capacity;
    int code = allowingThreads([&] { return Bun__Python__buildDictionary(io, lengths.begin(), lengths.size(), custom ? &content : nullptr, level); });
    return code ? raiseZstd(code, io, custom ? "finalize the Zstandard dictionary" : "train the Zstandard dictionary") : result->shrink(io.outputSize);
}
DEF(zstds, train_dict)(PyBytes* samples, PyTuple* sizes, ssize capacity) { return buildDictionary(nullptr, samples, sizes, capacity, 0); }
DEF(zstds, finalize_dict)(PyBytes* custom, PyBytes* samples, PyTuple* sizes, ssize capacity, int level) { return buildDictionary(custom, samples, sizes, capacity, level); }
DEF(zstds, get_param_bounds)(int key, bool compresses)
{
    auto* known = findParameter(key, compresses);
    return known ? tupleOf(pyInt(known->low), pyInt(known->high)) : raise(zstdError(), "Unable to get zstd %scompression parameter bounds: Unsupported parameter", compresses ? "" : "de");
}
DEF(zstds, get_frame_size)(Buffer& frame)
{
    ssize size = Bun__Python__zstdFrameSize(Io(frame.span()).input, frame.length);
    return size >= 0 ? pyInt(size) : raise(zstdError(), "Error when finding the compressed size of a Zstandard frame. Ensure the frame_buffer argument starts from the beginning of a frame, and its length is not less than this complete frame. Zstd error message: Src size is incorrect.");
}
DEF(zstds, get_frame_info)(Buffer& frame)
{
    uint32_t magic = frame.length < 6 ? 0 : littleEndian(frame.data, 4), flags = magic ? frame.data[4] : 0;
    ssize idStart = 6 - (flags >> 5 & 1), idSize = 1 << (flags & 3) >> 1, sizeSize = flags >> 6 ? 1 << (flags >> 6) : flags >> 5 & 1;
    if (magic >> 4 == 0x184d2a5 && frame.length >= 8)
        return tupleOf(pyInt(0), pyInt(0));
    if (magic != 0xfd2fb528 || (flags & 8) || idStart + idSize + sizeSize > frame.length)
        return raise(zstdError(), "Error when getting information from the header of a Zstandard frame. Ensure the frame_buffer argument starts from the beginning of a frame, and its length is not less than the frame header (6~18 bytes).");
    return tupleOf(sizeSize ? pyInt(littleEndian(frame.data + idStart + idSize, sizeSize) + (sizeSize == 2 ? 256 : 0)) : None, pyInt(littleEndian(frame.data + idStart, idSize)));
}
DEF(zstds, set_parameter_types)(PyType* compression, PyType* decompression) { return parameterTypes() = tupleOf(compression, decompression), None; }
PY_MODULE(zstds, "_zstd")(PyModule* module)
{
    for (auto& parameter : zstdParameters)
        module->dict->set(intern(format("ZSTD_%s", parameter.constant)), pyInt(parameter.key));
    return module->add("ZstdError", zstdError()) && module->add(TYPE(zdict)) && module->add(TYPE(zstdc)) && module->add(TYPE(zstdd)) && module->add("zstd_version", STR("1.5.7")) && addConstants(module,
        "zstd_version_number, ZSTD_CLEVEL_DEFAULT, ZSTD_DStreamOutSize, ZSTD_fast, ZSTD_dfast, ZSTD_greedy, ZSTD_lazy, ZSTD_lazy2, ZSTD_btlazy2, ZSTD_btopt, ZSTD_btultra, ZSTD_btultra2", { 10507, 3, 131072, 1, 2, 3, 4, 5, 6, 7, 8, 9 });
}

#include "Compression.inc"

} // namespace JSC::Py
