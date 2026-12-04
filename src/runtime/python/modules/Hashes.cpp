#include "config.h"
#include "Py.h"

#include "AllowingThreads.h"
#include <openssl/digest.h>
#include <openssl/evp.h>

namespace JSC::Py {

struct Keccak {
    void permute()
    {
        for (unsigned round = 0, lfsr = 1; round < 24; ++round) {
            uint64_t c[5], carried;
            for (int x = 0; x < 5; ++x)
                c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20];
            for (int i = 0; i < 25; ++i)
                a[i] ^= c[(i + 4) % 5] ^ std::rotl(c[(i + 1) % 5], 1);
            carried = a[1];
            for (int t = 0, x = 1, y = 0; t < 24; ++t)
                x = std::exchange(y, (2 * x + 3 * y) % 5), carried = std::exchange(a[x + 5 * y], std::rotl(carried, (t + 1) * (t + 2) / 2));
            for (int i = 0; i < 25; a[i] ^= ~c[(i + 1) % 5] & c[(i + 2) % 5], ++i)
                i % 5 ? nullptr : memcpy(c, a + i, sizeof(c));
            for (int j = 0; j < 7; ++j, lfsr = (lfsr << 1 ^ (lfsr >> 7) * 0x71) & 0xff)
                a[0] ^= static_cast<uint64_t>(lfsr & 1) << ((1 << j) - 1);
        }
        position = 0;
    }
    uint8_t& next() { return position == rate ? permute() : void(), reinterpret_cast<uint8_t*>(a)[position++]; }
    void update(Bytes data) { std::ranges::for_each(data, [&](uint8_t byte) { next() ^= byte; }); }
    void finish(std::span<uint8_t> out) { next() ^= 0x1f, position = rate - 1, next() ^= 0x80, std::ranges::generate(out, [&] { return next(); }); }
    unsigned rate;
    unsigned position { 0 };
    uint64_t a[25] { };
};

template<typename Word> struct Blake2 {
    static Word iv(int i) { return std::array { 0x6a09e667f3bcc908ULL, 0xbb67ae8584caa73bULL, 0x3c6ef372fe94f82bULL, 0xa54ff53a5f1d36f1ULL, 0x510e527fade682d1ULL, 0x9b05688c2b3e6c1fULL, 0x1f83d9abfb41bd6bULL, 0x5be0cd19137e2179ULL }[i] >> (64 - bits); }
    Blake2(const uint8_t* parameters, bool isLastNode = false) : isLastNode(isLastNode)
    {
        memcpy(h, parameters, sizeof(h));
        for (int i = 0; i < 8; ++i)
            h[i] ^= iv(i);
    }
    void compress(bool isLast)
    {
        static constexpr uint64_t sigma[] = { 0xfedcba9876543210, 0x357b20c16df984ae, 0x491763eadf250c8b, 0x8f04a562ebcd1397, 0xd386cb1efa427509, 0x91ef57d438b0a6c2, 0xb8293670a4def15c, 0xa2684f05931ce7bd, 0x5a417d2c803b9ef6, 0x0dc3e9bf5167482a };
        Word v[16];
        for (int i = 0; i < 8; ++i)
            v[i] = h[i], v[i + 8] = iv(i);
        total += std::exchange(used, 0), v[12] ^= total, v[13] ^= total >> bits, v[14] ^= -Word(isLast), v[15] ^= -Word(isLast && isLastNode);
#pragma unroll
        for (int step = 0; step < (bits == 64 ? 96 : 80); ++step) {
            int i = step % 4, shift = step / 4 % 2, order = sigma[step / 8 % 10] >> step % 8 * 8;
            Word &a = v[i], &b = v[4 + (i + shift) % 4], &c = v[8 + (i + 2 * shift) % 4], &d = v[12 + (i + 3 * shift) % 4];
            a += b + block[order & 15], d = std::rotr(d ^ a, bits / 2), c += d, b = std::rotr(b ^ c, bits * 3 / 8);
            a += b + block[order >> 4 & 15], d = std::rotr(d ^ a, bits / 4), c += d, b = std::rotr(b ^ c, bits == 64 ? 63 : 7);
        }
        for (int i = 0; i < 8; ++i)
            h[i] ^= v[i] ^ v[i + 8];
        zeroBytes(block);
    }
    void update(Bytes data)
    {
        for (size_t count; !data.empty(); used += count, data = data.subspan(count)) {
            if (used == sizeof(block))
                compress(false);
            memcpy(reinterpret_cast<uint8_t*>(block) + used, data.data(), count = std::min(data.size(), sizeof(block) - used));
        }
    }
    void finish(std::span<uint8_t> out) { compress(true), memcpy(out.data(), h, out.size()); }
    static constexpr int bits = 8 * sizeof(Word);
    Word h[8], block[16] { };
    UInt128 total { 0 };
    size_t used { 0 };
    bool isLastNode;
};

struct Digest {
    Digest(const EVP_MD* md) { EVP_DigestInit_ex(context.get(), md, nullptr); }
    Digest(const Digest& other) { EVP_MD_CTX_copy_ex(context.get(), other.context.get()); }
    void update(Bytes data) { EVP_DigestUpdate(context.get(), data.data(), data.size()); }
    void finish(std::span<uint8_t> out) { EVP_DigestFinal_ex(context.get(), out.data(), nullptr); }
    bssl::ScopedEVP_MD_CTX context;
};

static constexpr struct Algorithm { const char* name; const char* alias; int digestSize, blockSize; const EVP_MD* (*md)(); } algorithms[] = {
    { "md5", "md5", 16, 64, EVP_md5 }, { "sha1", "sha-1", 20, 64, EVP_sha1 }, { "sha224", "sha-224", 28, 64, EVP_sha224 }, { "sha256", "sha-256", 32, 64, EVP_sha256 }, { "sha384", "sha-384", 48, 128, EVP_sha384 },
    { "sha512", "sha-512", 64, 128, EVP_sha512 }, { "sha3_224", "sha3-224", 28, 144, EVP_sha3_224 }, { "sha3_256", "sha3-256", 32, 136, EVP_sha3_256 }, { "sha3_384", "sha3-384", 48, 104, EVP_sha3_384 },
    { "sha3_512", "sha3-512", 64, 72, EVP_sha3_512 }, { "shake_128", "shake128", 0, 168 }, { "shake_256", "shake256", 0, 136 }, { "blake2s", "blake2s256", 32, 64 }, { "blake2b", "blake2b512", 64, 128, EVP_blake2b512 },
    { "sha512_224", "sha512-224", 28, 128, EVP_sha512_224 }, { "sha512_256", "sha512-256", 32, 128, EVP_sha512_256 }, { "ripemd160", "rmd160", 20, 64, EVP_ripemd160 }, { "md5-sha1", "md5-sha1", 36, 64, EVP_md5_sha1 },
};
struct Hasher : std::variant<Digest, Keccak, Blake2<uint32_t>, Blake2<uint64_t>> {
    using variant::variant;
    static Hasher of(const Algorithm& a) { return a.md ? Hasher(Digest(a.md())) : a.digestSize ? Hasher(Blake2<uint32_t>(std::array<uint8_t, 32> { 32, 0, 1, 1 }.data())) : Hasher(Keccak { static_cast<unsigned>(a.blockSize) }); }
    void update(Bytes data) { std::visit([&](auto& state) { state.update(data); }, *this); }
    void digest(std::span<uint8_t> out) const { std::visit([&](auto copy) { copy.finish(out); }, *this); }
};

static bool acquire(Buffer& buffer, JSValue data) { return isStr(data) || !hasBuffer(data) ? typeError(isStr(data) ? "Strings must be encoded before hashing" : "object supporting the buffer API required") : buffer.acquire(data); }

struct PyHash : PyObject {
    PY_CELL(PyHash, PyObject)
    static PyHash* create(PyType* type, const Algorithm& algorithm, const Hasher& hasher)
    {
        auto* self = make<PyHash>(type);
        self->algorithm = &algorithm, self->digestSize = algorithm.digestSize, self->hasher = std::make_unique<Hasher>(hasher);
        return self;
    }
    bool update(JSValue data)
    {
        Buffer buffer;
        TRY(acquire(buffer, data));
        Locker locker(mutex);
        return buffer.length < 2048 ? hasher->update(buffer.span()) : allowingThreads([&] { hasher->update(buffer.span()); }), true;
    }
    static Maybe choose(JSValue data, JSValue string)
    {
        if (data && string)
            return typeError("'data' and 'string' are mutually exclusive and support for 'string' keyword parameter is slated for removal in a future version.");
        TRY(!string || deprecationWarning("the 'string' keyword parameter is deprecated since Python 3.15 and slated for removal in Python 3.19; use the 'data' keyword parameter or pass the data to hash as a positional argument instead"));
        return data ?: string;
    }
    JSValue start(JSValue data, JSValue string) { return TRY(!(data = TRY(choose(data, string))) || update(data)), this; }
    PyBytes* digest(ssize size)
    {
        PyBytes* result = TRY(newBytes(size));
        Locker locker(mutex);
        hasher->digest(std::span(result->data(), size));
        if (auto copy = outer ? std::optional(*outer) : std::nullopt)
            copy->update(result->span()), copy->digest(std::span(result->data(), size));
        return result;
    }
    const Algorithm* algorithm { nullptr };
    std::unique_ptr<Hasher> hasher, outer;
    Mutex mutex;
    int digestSize { 0 };
};
static JSValue newHash(PyType* type, const Algorithm& algorithm, JSValue data, JSValue string) { return PyHash::create(type, algorithm, Hasher::of(algorithm))->start(data, string); }

PY_TYPE(hash, "_hashlib.HASH", PyHash, object)
SLOT(hash, tp_repr)(PyHash* self) { return format("<%s %T object @ %p>", self->algorithm->name, self, self); }
DEF(hash, copy)(PyHash* self)
{
    Locker locker(self->mutex);
    auto* copy = PyHash::create(typeOf(self), *self->algorithm, *self->hasher);
    copy->digestSize = self->digestSize, copy->outer = self->outer ? std::make_unique<Hasher>(*self->outer) : nullptr;
    return copy;
}
DEF(hash, digest)(PyHash* self) { return self->digest(self->digestSize); }
DEF(hash, hexdigest)(PyHash* self) { return hexOf(self->digest(self->digestSize)->span()); }
DEF(hash, update)(PyHash* self, JSValue data) { return TRY(self->update(data)), None; }
GETTER(hash, digest_size)(PyHash* self) { return pyInt(self->digestSize); }
GETTER(hash, block_size)(PyHash* self) { return pyInt(self->algorithm->blockSize); }
GETTER(hash, name)(PyHash* self) { return format(self->outer ? "hmac-%s" : "%s", self->algorithm->name); }
PY_TYPE(xof, "_hashlib.HASHXOF", PyHash, hash)
SHARE(xof, hash, digest_size)
DEF(xof, digest)(PyHash* self, NonNegative length) { return length >= 1 << 29 && typeOf(self) != TYPE(xof) ? overflowError("digest length is too large") : self->digest(length); }
DEF(xof, hexdigest)(PyHash* self, NonNegative length) { return hexOf(as<PyBytes>(TRY(xof_digest(self, length)))->span()); }
PY_TYPE(hmac, "_hashlib.HMAC", PyHash, object)
SHARE(hmac, hash, update, digest, hexdigest, copy, digest_size, block_size, name)
SLOT(hmac, tp_repr)(PyHash* self) { return format("<%s HMAC object @ %p>", self->algorithm->name, self); }

static JSValue unsupported() { return STATE(newExceptionType("_hashlib.UnsupportedDigestmodError", ty().ValueError)); }
static PyDict* constructors() { return as<PyDict>(STATE(newDict())); }
static const Algorithm* algorithmNamed(const char* name)
{
    auto* found = std::ranges::find_if(algorithms, [&](auto& algorithm) { return !strcasecmp(name, algorithm.name) || !strcasecmp(name, algorithm.alias); });
    return found != std::end(algorithms) ? found : raise(unsupported(), "unsupported hash algorithm %s", name);
}
static PyHash* newHMAC(PyType* type, Bytes key, const Algorithm& algorithm)
{
    auto* self = PyHash::create(type, algorithm, Hasher::of(algorithm));
    self->outer = std::make_unique<Hasher>(*self->hasher);
    Vector<uint8_t> pad(FillWith { }, algorithm.blockSize, 0);
    if (Hasher hasher = *self->outer; key.size() > pad.size())
        hasher.update(key), hasher.digest(pad.mutableSpan().first(algorithm.digestSize));
    else
        std::ranges::copy(key, pad.begin());
    self->hasher->update(pad.map([](uint8_t byte) -> uint8_t { return byte ^ 0x36; }).span()), self->outer->update(pad.map([](uint8_t byte) -> uint8_t { return byte ^ 0x5c; }).span());
    return self;
}
static PyHash* newHMAC(Bytes key, JSValue digest)
{
    JSValue name = TRY_OR(return raise(unsupported(), "unsupported hash algorithm %S", digest), isStr(digest) ? digest : TRY(getOptionalItem(constructors(), digest)));
    auto& algorithm = *TRY(algorithmNamed(TRY(utf8(name)).data()));
    return algorithm.digestSize ? newHMAC(TYPE(hmac), key, algorithm) : raise(unsupported(), "unsupported hash algorithm %S", digest);
}
DEF(hashlib, new)(CString& name, JSValue data /* = { } */, bool, JSValue string /* = { } */)
{
    if (auto* algorithm = algorithmNamed(name.data()))
        return newHash(algorithm->digestSize ? TYPE(hash) : TYPE(xof), *algorithm, data, string);
    PyException* error = takeError();
    return newHash(TYPE(hash), *algorithmNamed("md5"), data, string) ? restoreError(error) : JSValue();
}
DEF(hashlib, get_fips_mode)() { return pyInt(0); }
DEF(hashlib, compare_digest)(JSValue a, JSValue b) { return compareDigests(a, b); }
DEF(hashlib, hmac_digest)(Buffer& key, Buffer& message, JSValue digest) { return hash_digest(as<PyHash>(TRY(TRY(newHMAC(key.span(), digest))->start(message.object, { })))); }
DEF(hashlib, hmac_new)(Buffer& key, JSValue message /* = None */, JSValue digest /* = { } */)
{
    return !digest ? typeError("Missing required parameter 'digestmod'.") : TRY(newHMAC(key.span(), digest))->start(isNone(message) ? JSValue() : message, { });
}
DEF(hashlib, pbkdf2_hmac)(CString& name, Buffer& password, Buffer& salt, long iterations, std::optional<long> length)
{
    auto* algorithm = TRY(algorithmNamed(name.data()));
    long size = length.value_or(algorithm->digestSize);
    if (iterations < 1 || iterations > INT_MAX)
        return iterations < 1 ? valueError("iteration value must be greater than 0.") : overflowError("iteration value is too great.");
    if (size < 1 || size > INT_MAX || !algorithm->md)
        return size < 1 ? valueError("key length must be greater than 0.") : algorithm->md ? overflowError("key length is too great.") : raise(unsupported(), "unsupported hash algorithm %s", name.data());
    PyBytes* result = TRY(newBytes(size));
    return allowingThreads([&] { return PKCS5_PBKDF2_HMAC(password.chars(), password.length, salt.data, salt.length, iterations, algorithm->md(), size, result->data()); }), result;
}
DEF(hashlib, scrypt)(Buffer& password, Buffer& salt, unsigned long n, unsigned long r, unsigned long p, long memory, long size)
{
    if (n < 2 || n & (n - 1))
        return valueError("n must be a power of 2");
    if (memory < 0 || memory > INT_MAX || size < 1 || size > INT_MAX)
        return valueError(memory < 0 || memory > INT_MAX ? "maxmem must be positive and at most %d" : "dklen must be at least 1 and at most %d", INT_MAX);
    PyBytes* result = TRY(newBytes(size));
    return allowingThreads([&] { return EVP_PBE_scrypt(password.chars(), password.length, salt.data, salt.length, n, r, p, memory, result->data(), size); }) ? result : valueError("invalid parameter combination for n, r, p, and maxmem");
}
DEF(hashlib, openssl_md5)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[0], data, string); }
PY_TYPE(md5, "_md5.md5", PyHash, object)
SHARE(md5, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
DEF(md5s, md5)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(md5), algorithms[0], data, string); }
DEF(hashlib, openssl_sha1)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[1], data, string); }
PY_TYPE(sha1, "_sha1.sha1", PyHash, object)
SHARE(sha1, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
DEF(sha1s, sha1)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(sha1), algorithms[1], data, string); }
DEF(hashlib, openssl_sha224)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[2], data, string); }
PY_TYPE(sha224, "_sha2.SHA224Type", PyHash, object)
SHARE(sha224, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
DEF(sha2s, sha224)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(sha224), algorithms[2], data, string); }
DEF(hashlib, openssl_sha256)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[3], data, string); }
PY_TYPE(sha256, "_sha2.SHA256Type", PyHash, object)
SHARE(sha256, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
DEF(sha2s, sha256)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(sha256), algorithms[3], data, string); }
DEF(hashlib, openssl_sha384)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[4], data, string); }
PY_TYPE(sha384, "_sha2.SHA384Type", PyHash, object)
SHARE(sha384, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
DEF(sha2s, sha384)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(sha384), algorithms[4], data, string); }
DEF(hashlib, openssl_sha512)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[5], data, string); }
PY_TYPE(sha512, "_sha2.SHA512Type", PyHash, object)
SHARE(sha512, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
DEF(sha2s, sha512)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(sha512), algorithms[5], data, string); }
DEF(hashlib, openssl_sha3_224)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[6], data, string); }
PY_TYPE(sha3_224, "_sha3.sha3_224", PyHash, object)
SHARE(sha3_224, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
NEW(sha3_224, "(data=b'', *, usedforsecurity=True, string=None)")(PyType* type, JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(type, algorithms[6], data, string); }
GETTER(sha3_224, _capacity_bits)(PyHash* self) { return pyInt(1600 - 8 * self->algorithm->blockSize); }
GETTER(sha3_224, _rate_bits)(PyHash* self) { return pyInt(8 * self->algorithm->blockSize); }
GETTER(sha3_224, _suffix)(PyHash* self) { return newBytes(self->digestSize ? "\x06" : "\x1f"); }
DEF(hashlib, openssl_sha3_256)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[7], data, string); }
PY_TYPE(sha3_256, "_sha3.sha3_256", PyHash, object)
SHARE(sha3_256, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
NEW(sha3_256, "(data=b'', *, usedforsecurity=True, string=None)")(PyType* type, JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(type, algorithms[7], data, string); }
SHARE(sha3_256, sha3_224, _capacity_bits, _rate_bits, _suffix)
DEF(hashlib, openssl_sha3_384)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[8], data, string); }
PY_TYPE(sha3_384, "_sha3.sha3_384", PyHash, object)
SHARE(sha3_384, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
NEW(sha3_384, "(data=b'', *, usedforsecurity=True, string=None)")(PyType* type, JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(type, algorithms[8], data, string); }
SHARE(sha3_384, sha3_224, _capacity_bits, _rate_bits, _suffix)
DEF(hashlib, openssl_sha3_512)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(hash), algorithms[9], data, string); }
PY_TYPE(sha3_512, "_sha3.sha3_512", PyHash, object)
SHARE(sha3_512, hash, copy, update, block_size, name, digest_size, digest, hexdigest)
NEW(sha3_512, "(data=b'', *, usedforsecurity=True, string=None)")(PyType* type, JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(type, algorithms[9], data, string); }
SHARE(sha3_512, sha3_224, _capacity_bits, _rate_bits, _suffix)
DEF(hashlib, openssl_shake_128)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(xof), algorithms[10], data, string); }
PY_TYPE(shake_128, "_sha3.shake_128", PyHash, object)
SHARE(shake_128, hash, copy, update, block_size, name, digest_size)
SHARE(shake_128, xof, digest, hexdigest)
NEW(shake_128, "(data=b'', *, usedforsecurity=True, string=None)")(PyType* type, JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(type, algorithms[10], data, string); }
SHARE(shake_128, sha3_224, _capacity_bits, _rate_bits, _suffix)
DEF(hashlib, openssl_shake_256)(JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(TYPE(xof), algorithms[11], data, string); }
PY_TYPE(shake_256, "_sha3.shake_256", PyHash, object)
SHARE(shake_256, hash, copy, update, block_size, name, digest_size)
SHARE(shake_256, xof, digest, hexdigest)
NEW(shake_256, "(data=b'', *, usedforsecurity=True, string=None)")(PyType* type, JSValue data /* = { } */, bool, JSValue string /* = { } */) { return newHash(type, algorithms[11], data, string); }
SHARE(shake_256, sha3_224, _capacity_bits, _rate_bits, _suffix)
static bool addCommon(PyModule* module, std::initializer_list<PyType*> types) { return std::ranges::all_of(types, [&](PyType* type) { return module->add(type); }) && module->add("_GIL_MINSIZE", pyInt(2048)); }
PY_MODULE(hashlib, "_hashlib")(PyModule* module)
{
    PyList* names = newList();
    for (auto& algorithm : algorithms) {
        names->append(intern(algorithm.name));
        if (JSValue function = module->dict->get(format("openssl_%s", algorithm.name)))
            setItem(constructors(), function, intern(algorithm.name));
    }
    return addCommon(module, { TYPE(hash), TYPE(xof), TYPE(hmac) }) && module->add("openssl_md_meth_names", newFrozenSet(names)) && module->add("_constructors", newMappingProxy(constructors())) && module->add("UnsupportedDigestmodError", unsupported());
}
PY_MODULE(md5s, "_md5")(PyModule* module) { return addCommon(module, { }) && module->add("MD5Type", TYPE(md5)); }
PY_MODULE(sha1s, "_sha1")(PyModule* module) { return addCommon(module, { }) && module->add("SHA1Type", TYPE(sha1)); }
PY_MODULE(sha2s, "_sha2")(PyModule* module) { return addCommon(module, { TYPE(sha224), TYPE(sha256), TYPE(sha384), TYPE(sha512) }); }
PY_MODULE(sha3s, "_sha3")(PyModule* module) { return addCommon(module, { TYPE(sha3_224), TYPE(sha3_256), TYPE(sha3_384), TYPE(sha3_512), TYPE(shake_128), TYPE(shake_256) }) && module->add("implementation", STR("BoringSSL")); }

template<typename Word> static PyHash* newBlake2(PyType* type, int size, Buffer& key, Buffer& salt, Buffer& person, int fanout, int depth, uint64_t leafSize, uint64_t offset, int nodeDepth, int innerSize, bool isLast)
{
    constexpr int most = 8 * sizeof(Word);
    if (size <= 0 || size > most)
        return valueError("digest_size for %s must be between 1 and %d bytes, got %d", most == 64 ? "blake2b" : "blake2s", most, size);
    for (auto [name, length, limit] : { std::tuple { "key", key.length, most }, { "salt", salt.length, most / 4 }, { "person", person.length, most / 4 } })
        TRY(length <= limit || valueError("maximum %s length is %d bytes, got %zd", name, limit, length));
    for (auto [name, value, low, high] : { std::tuple { "fanout", fanout, 0, 255 }, { "depth", depth, 1, 255 }, { "node_depth", nodeDepth, 0, 255 }, { "inner_size", innerSize, 0, most } })
        TRY((value >= low && value <= high) || valueError("'%s' must be between %d and %d", name, low, high));
    if (leafSize > UINT_MAX || (most == 32 && offset >> 48))
        return overflowError("'%s' is too large", leafSize > UINT_MAX ? "leaf_size" : "node_offset");
    uint8_t parameters[most] { uint8_t(size), uint8_t(key.length), uint8_t(fanout), uint8_t(depth) }, padded[2 * most] { };
    memcpy(parameters + 4, &leafSize, 4), memcpy(parameters + 8, &offset, 8), parameters[12 + most / 16] = nodeDepth, parameters[13 + most / 16] = innerSize;
    std::ranges::copy(salt.span(), parameters + most / 2), std::ranges::copy(person.span(), parameters + most / 4 * 3), std::ranges::copy(key.span(), padded);
    auto* self = PyHash::create(type, algorithms[11 + most / 32], Blake2<Word>(parameters, isLast));
    self->digestSize = size, self->hasher->update(Bytes(padded, key.length ? 2 * most : 0));
    return self;
}
PY_TYPE(blake2b, "_blake2.blake2b", PyHash, object)
SHARE(blake2b, hash, copy, digest, hexdigest, update, name, block_size, digest_size)
NEW(blake2b)(PyType* type, JSValue data /* = { } */, int size /* = 64 */, Buffer& key, Buffer& salt, Buffer& person, int fanout, int depth, unsigned long leafSize, uint64_t offset, int nodeDepth, int innerSize, bool isLast, bool, JSValue string /* = { } */)
{
    return data = TRY(PyHash::choose(data, string)), TRY(newBlake2<uint64_t>(type, size, key, salt, person, fanout, depth, leafSize, offset, nodeDepth, innerSize, isLast))->start(data, { });
}
CONSTANT(blake2b, SALT_SIZE, pyInt(16))
CONSTANT(blake2b, PERSON_SIZE, pyInt(16))
CONSTANT(blake2b, MAX_KEY_SIZE, pyInt(64))
CONSTANT(blake2b, MAX_DIGEST_SIZE, pyInt(64))
PY_TYPE(blake2s, "_blake2.blake2s", PyHash, object)
SHARE(blake2s, hash, copy, digest, hexdigest, update, name, block_size, digest_size)
NEW(blake2s)(PyType* type, JSValue data /* = { } */, int size /* = 32 */, Buffer& key, Buffer& salt, Buffer& person, int fanout, int depth, unsigned long leafSize, uint64_t offset, int nodeDepth, int innerSize, bool isLast, bool, JSValue string /* = { } */)
{
    return data = TRY(PyHash::choose(data, string)), TRY(newBlake2<uint32_t>(type, size, key, salt, person, fanout, depth, leafSize, offset, nodeDepth, innerSize, isLast))->start(data, { });
}
CONSTANT(blake2s, SALT_SIZE, pyInt(8))
CONSTANT(blake2s, PERSON_SIZE, pyInt(8))
CONSTANT(blake2s, MAX_KEY_SIZE, pyInt(32))
CONSTANT(blake2s, MAX_DIGEST_SIZE, pyInt(32))
PY_MODULE(blake2, "_blake2")(PyModule* module)
{
    return addCommon(module, { TYPE(blake2b), TYPE(blake2s) }) && addConstants(module, "BLAKE2B_SALT_SIZE, BLAKE2B_PERSON_SIZE, BLAKE2B_MAX_KEY_SIZE, BLAKE2B_MAX_DIGEST_SIZE, BLAKE2S_SALT_SIZE, BLAKE2S_PERSON_SIZE, BLAKE2S_MAX_KEY_SIZE, BLAKE2S_MAX_DIGEST_SIZE", { 16, 16, 64, 64, 8, 8, 32, 32 });
}

PY_TYPE(ownHMAC, "_hmac.HMAC", PyHash, object)
SHARE(ownHMAC, hash, update, digest, hexdigest, copy, digest_size, block_size, name)
SHARE(ownHMAC, hmac, tp_repr)
static JSValue unknownHashError() { return STATE(newExceptionType("_hmac.UnknownHashError", ty().ValueError)); }
static const Algorithm* ownAlgorithmNamed(std::string name)
{
    if (name.starts_with("sha2_") && name.size() == 8)
        name.erase(3, 2);
    else if (name.starts_with("blake2") && name.ends_with("_32"))
        name.resize(name.size() - 3);
    auto* found = std::find_if(algorithms, algorithms + 14, [&](auto& algorithm) { return algorithm.digestSize && name == algorithm.name; });
    return found != algorithms + 14 ? found : nullptr;
}
static PyHash* newOwnHMAC(JSValue key, JSValue digest, Buffer&& buffer)
{
    auto* found = isStr(digest) ? ownAlgorithmNamed(TRY(utf8(digest)).data()) : nullptr;
    if (JSValue lower = !found && isStr(digest) ? TRY(callMethod(digest, ID(lower))) : JSValue())
        found = ownAlgorithmNamed(TRY(isStr(lower) ? utf8(lower) : typeError("bad argument type for built-in operation")).data());
    TRY((found || raise(unknownHashError(), "unsupported hash algorithm %S", digest)) && acquire(buffer, key));
    return buffer.length > UINT32_MAX ? overflowError("key length exceeds %u", UINT32_MAX) : newHMAC(TYPE(ownHMAC), buffer.span(), *found);
}
DEF(hmacs, new)(JSValue key, JSValue message, JSValue digest /* = { } */) { return digest ? TRY(newOwnHMAC(key, digest, { }))->start(unlessNone(message), { }) : typeError("new() missing 1 required argument 'digestmod'"); }
DEF(hmacs, compute_digest)(JSValue key, JSValue message, JSValue digest)
{
    Buffer held;
    return hash_digest(as<PyHash>(TRY(TRY(newOwnHMAC(key, digest, WTF::move(held)))->start(message, { }))));
}
DEF(hmacs, compute_md5)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(md5)); }
DEF(hmacs, compute_sha1)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(sha1)); }
DEF(hmacs, compute_sha224)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(sha224)); }
DEF(hmacs, compute_sha256)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(sha256)); }
DEF(hmacs, compute_sha384)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(sha384)); }
DEF(hmacs, compute_sha512)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(sha512)); }
DEF(hmacs, compute_sha3_224)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(sha3_224)); }
DEF(hmacs, compute_sha3_256)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(sha3_256)); }
DEF(hmacs, compute_sha3_384)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(sha3_384)); }
DEF(hmacs, compute_sha3_512)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(sha3_512)); }
DEF(hmacs, compute_blake2s_32)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(blake2s_32)); }
DEF(hmacs, compute_blake2b_32)(JSValue key, JSValue message) { return hmacs_compute_digest(key, message, ID(blake2b_32)); }
PY_MODULE(hmacs, "_hmac")(PyModule* module) { return addCommon(module, { asType(unknownHashError()), TYPE(ownHMAC) }); }

#include "Hashes.inc"

} // namespace JSC::Py
