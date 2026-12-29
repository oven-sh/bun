#include "root.h"

#include <limits>

#include "JavaScriptCore/IteratorOperations.h"
#include "JavaScriptCore/JSArrayBufferView.h"
#include "JavaScriptCore/JSMap.h"
#include "JavaScriptCore/JSMapIterator.h"
#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/ObjectConstructor.h"
#include "JavaScriptCore/ArrayConstructor.h"
#include "libusockets.h"
#include "bun-usockets/src/crypto/sni_tree.h"

#include "ZigGlobalObject.h"
#include "ErrorCode.h"
#include "node/crypto/CryptoUtil.h"
#include "ncrypto.h"
#include "openssl/base.h"
#include "openssl/bio.h"
#include "openssl/err.h"
#include "openssl/pem.h"
#include "openssl/pool.h"
#include "openssl/x509.h"
#include "../../packages/bun-usockets/src/crypto/root_certs_header.h"
#include "wtf/SIMDUTF.h"

namespace Bun {

using namespace JSC;

// tls.rootCertificates has always been 72-column base64 with no trailing newline; everything that went through
// PEM_write_bio_X509 (getCACertificates('system' | 'extra')) is 64-column with one.
enum class PEMStyle { RootCertificates,
    OpenSSL };
static WTF::String pemFromDER(std::span<const uint8_t> der, PEMStyle style)
{
    static constexpr auto header = "-----BEGIN CERTIFICATE-----\n"_s;
    static constexpr auto footer = "-----END CERTIFICATE-----\n"_s;
    size_t lineLength = style == PEMStyle::RootCertificates ? 72 : 64;
    size_t footerLength = style == PEMStyle::RootCertificates ? footer.length() - 1 : footer.length();
    size_t bodyLength = simdutf::base64_length_from_binary_with_lines(der.size(), simdutf::base64_default, lineLength);
    std::span<Latin1Character> buffer;
    auto result = WTF::String::createUninitialized(header.length() + bodyLength + 1 + footerLength, buffer);
    memcpySpan(buffer, header.span8());
    size_t offset = header.length();
    offset += simdutf::binary_to_base64_with_lines(reinterpret_cast<const char*>(der.data()), der.size(), reinterpret_cast<char*>(buffer.data() + offset), lineLength, simdutf::base64_default);
    buffer[offset++] = '\n';
    memcpySpan(buffer.subspan(offset), footer.span8().first(footerLength));
    ASSERT(offset + footerLength == buffer.size());
    return result;
}

JSC_DEFINE_HOST_FUNCTION(getBundledRootCertificates, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    const uint8_t* const* certs;
    const size_t* lens;
    size_t size = us_bundled_root_certs_der(&certs, &lens);
    auto rootCertificates = JSC::JSArray::create(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(JSC::ArrayWithContiguous), size);
    for (size_t i = 0; i < size; i++) {
        rootCertificates->putDirectIndex(globalObject, i, JSC::jsString(vm, pemFromDER({ certs[i], lens[i] }, PEMStyle::RootCertificates).releaseImpl()));
        RETURN_IF_EXCEPTION(scope, {});
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::objectConstructorFreeze(globalObject, rootCertificates)));
}

extern "C" void __attribute__((__noreturn__)) Bun__outOfMemory();

extern "C" void Bun__forEachDefaultCA(bool useSystemCA, void* list, void (*add)(void*, const Latin1Character*, size_t))
{
    auto addCertificate = [&](std::span<const uint8_t> der, PEMStyle style) {
        auto pem = pemFromDER(der, style);
        add(list, pem.span8().data(), pem.length());
    };
    const uint8_t* const* certs;
    const size_t* lens;
    size_t size = us_bundled_root_certs_der(&certs, &lens);
    for (size_t i = 0; i < size; i++)
        addCertificate({ certs[i], lens[i] }, PEMStyle::RootCertificates);

    Vector<X509*> parsed;
    if (useSystemCA) {
        const us_system_certs_t& system = us_get_root_system_certs();
        for (size_t i = 0, n = system.lazy ? X509_LAZY_CERT_SET_num(system.lazy) : 0; i < n; i++) {
            if (X509* certificate = X509_LAZY_CERT_SET_get0(system.lazy, i))
                parsed.append(certificate);
        }
        ERR_clear_error();
        for (size_t i = 0; i < sk_X509_num(system.parsed); i++)
            parsed.append(sk_X509_value(system.parsed, i));
    }
    STACK_OF(X509)* extra = us_get_root_extra_cert_instances();
    for (size_t i = 0; i < sk_X509_num(extra); i++)
        parsed.append(sk_X509_value(extra, i));
    if (useSystemCA) {
        for (X509* certificate : us_get_openssl_default_certs()) {
            if (!parsed.containsIf([&](X509* other) { return !X509_cmp(certificate, other); }))
                parsed.append(certificate);
        }
    }
    for (X509* certificate : parsed) {
        uint8_t* der = nullptr;
        int length = i2d_X509(certificate, &der);
        if (length < 0)
            Bun__outOfMemory();
        addCertificate({ der, static_cast<size_t>(length) }, PEMStyle::OpenSSL);
        OPENSSL_free(der);
    }
}

JSC_DEFINE_HOST_FUNCTION(loadExtraCACertificates, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    us_get_root_extra_cert_instances();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(getExtraCACertificates, __attribute__((minsize)), (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    VM& vm = globalObject->vm();

    STACK_OF(X509)* root_extra_cert_instances = us_get_root_extra_cert_instances();

    auto size = sk_X509_num(root_extra_cert_instances);
    if (size < 0) size = 0; // root_extra_cert_instances is nullptr

    JSC::MarkedArgumentBuffer args;
    for (auto i = 0; i < size; i++) {
        auto bio = ncrypto::BIOPointer::NewMem();
        if (!bio) {
            args.overflowCheckNotNeeded();
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }

        if (PEM_write_bio_X509(bio.get(), sk_X509_value(root_extra_cert_instances, i)) != 1) {
            args.overflowCheckNotNeeded();
            return throwError(globalObject, scope, ErrorCode::ERR_CRYPTO_OPERATION_FAILED, "X509 to PEM conversion"_str);
        }

        char* bioData = nullptr;
        long bioLen = BIO_get_mem_data(bio.get(), &bioData);
        if (bioLen <= 0 || !bioData) {
            args.overflowCheckNotNeeded();
            return throwError(globalObject, scope, ErrorCode::ERR_CRYPTO_OPERATION_FAILED, "Reading PEM data"_str);
        }

        auto str = WTF::String::fromUTF8(std::span { bioData, static_cast<size_t>(bioLen) });
        args.append(JSC::jsString(vm, str.impl()));
    }

    if (args.hasOverflowed()) {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }

    auto rootCertificates = JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), args);
    RETURN_IF_EXCEPTION(scope, {});

    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::objectConstructorFreeze(globalObject, rootCertificates)));
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(getSystemCACertificates, __attribute__((minsize)), (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    VM& vm = globalObject->vm();

    const us_system_certs_t& system = us_get_root_system_certs();

    JSC::MarkedArgumentBuffer args;
    for (size_t i = 0, n = system.lazy ? X509_LAZY_CERT_SET_num(system.lazy) : 0; i < n; i++) {
        const CRYPTO_BUFFER* der = X509_LAZY_CERT_SET_get0_der(system.lazy, i);
        args.append(JSC::jsString(vm, pemFromDER({ CRYPTO_BUFFER_data(der), CRYPTO_BUFFER_len(der) }, PEMStyle::OpenSSL).releaseImpl()));
    }
    STACK_OF(X509)* root_system_cert_instances = system.parsed;
    auto size = sk_X509_num(root_system_cert_instances);
    if (size < 0) size = 0; // no parsed certificates on this platform

    for (auto i = 0; i < size; i++) {
        auto bio = ncrypto::BIOPointer::NewMem();
        if (!bio) {
            args.overflowCheckNotNeeded();
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        X509* cert = sk_X509_value(root_system_cert_instances, i);
        if (!cert) {
            continue;
        }
        if (!PEM_write_bio_X509(bio.get(), cert)) {
            continue;
        }

        char* bioData;
        long bioLen = BIO_get_mem_data(bio.get(), &bioData);
        if (bioLen <= 0) {
            continue;
        }

        auto str = WTF::String::fromUTF8(std::span { bioData, static_cast<size_t>(bioLen) });
        args.append(JSC::jsString(vm, str.impl()));
    }

    if (args.hasOverflowed()) {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }

    auto rootCertificates = JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), args);
    RETURN_IF_EXCEPTION(scope, {});

    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::objectConstructorFreeze(globalObject, rootCertificates)));
}

JSC_DEFINE_HOST_FUNCTION(getOpenSSLDefaultCertificates, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSC::MarkedArgumentBuffer args;
    for (X509* cert : us_get_openssl_default_certs()) {
        uint8_t* der = nullptr;
        int length = i2d_X509(cert, &der);
        if (length < 0) {
            args.overflowCheckNotNeeded();
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        auto pem = pemFromDER({ der, static_cast<size_t>(length) }, PEMStyle::OpenSSL);
        OPENSSL_free(der);
        args.append(JSC::jsString(vm, pem.releaseImpl()));
    }

    if (args.hasOverflowed()) {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }

    auto certificates = JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), args);
    RETURN_IF_EXCEPTION(scope, {});

    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::objectConstructorFreeze(globalObject, certificates)));
}

static int noPasswordCallback(char*, int, int, void*)
{
    return 0;
}

// One input slot for the PEM parse pass. String inputs hold their UTF-8 bytes
// in a CString (the WTF string's backing is not guaranteed UTF-8).
// ArrayBufferView inputs hold the view pointer so pass 2 can read
// vector()/byteLength() without copying; the MarkedArgumentBuffer below roots
// the view against GC, and pass 2 re-checks isDetached() before reading
// because forEachInIterable drives the iterator protocol and a tampered
// %ArrayIteratorPrototype%.next can detach an earlier element between pass-1
// callbacks.
using CACertInput = std::variant<WTF::UTF8CString, JSC::JSArrayBufferView*>;

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(parseCACertificates, __attribute__((minsize)), (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;

    JSValue certs = callFrame->argument(0);
    if (!certs.isObject()) {
        return throwVMTypeError(globalObject, scope, "expected an array of certificates"_s);
    }

    // Pass 1: collect inputs. All JS type checks / coercions happen here with
    // no BoringSSL resources live, so RETURN_IF_EXCEPTION cannot leak.
    JSC::MarkedArgumentBuffer keepAlive;
    WTF::Vector<CACertInput, 8> inputs;

    forEachInIterable(globalObject, certs, [&](VM&, JSGlobalObject* g, JSValue element) {
        auto innerScope = DECLARE_THROW_SCOPE(vm);
        keepAlive.append(element);
        if (keepAlive.hasOverflowed()) {
            throwOutOfMemoryError(g, innerScope);
            return;
        }
        if (element.isString()) {
            auto string = element.toWTFString(g);
            RETURN_IF_EXCEPTION(innerScope, );
            inputs.append(makeUTF8CString(string));
            return;
        }
        if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(element)) {
            if (view->isDetached()) {
                throwVMTypeError(g, innerScope, "certificate buffer is detached"_s);
                return;
            }
            inputs.append(view);
            return;
        }
        throwVMTypeError(g, innerScope, "expected a string or ArrayBufferView"_s);
    });
    RETURN_IF_EXCEPTION(scope, {});

    // Pass 2: PEM_read_bio_X509 over each span. ncrypto's RAII pointers own
    // the BIO/X509 so no manual cleanup is interleaved with error checks; any
    // BoringSSL error is recorded and thrown below, after all RAII scopes exit.
    // No user JS runs in this pass (nothing here dispatches to JS), so a view's
    // backing store cannot be detached out from under the span read below.
    WTF::Vector<WTF::String, 16> pems;
    WTF::HashSet<WTF::String> seen;
    unsigned long parseError = 0;
    bool oom = false;

    for (auto& in : inputs) {
        std::span<const uint8_t> bytes;
        if (auto* utf8 = std::get_if<WTF::UTF8CString>(&in)) {
            bytes = { reinterpret_cast<const uint8_t*>(utf8->data()), utf8->length() };
        } else {
            auto* view = std::get<JSC::JSArrayBufferView*>(in);
            if (view->isDetached()) {
                return throwVMTypeError(globalObject, scope, "certificate buffer is detached"_s);
            }
            bytes = { reinterpret_cast<const uint8_t*>(view->vector()), view->byteLength() };
        }
        if (bytes.size() > static_cast<size_t>(std::numeric_limits<int>::max())) {
            return throwVMTypeError(globalObject, scope, "certificate is too large"_s);
        }
        ERR_clear_error();
        auto bio = ncrypto::BIOPointer::New(bytes.data(), bytes.size());
        if (!bio) {
            oom = true;
            break;
        }
        while (auto x509 = ncrypto::X509Pointer(PEM_read_bio_X509(bio.get(), nullptr, noPasswordCallback, nullptr))) {
            auto out = ncrypto::BIOPointer::NewMem();
            if (!out || PEM_write_bio_X509(out.get(), x509.get()) != 1) {
                oom = !out;
                parseError = out ? ERR_peek_last_error() : 0;
                break;
            }
            BUF_MEM* mem = out;
            auto pem = WTF::String::fromUTF8(std::span { mem->data, mem->length });
            if (seen.add(pem).isNewEntry)
                pems.append(WTF::move(pem));
        }
        if (oom || parseError) break;
        // PEM_R_NO_START_LINE is the normal end-of-stream marker.
        unsigned long err = ERR_peek_last_error();
        if (err != 0 && !(ERR_GET_LIB(err) == ERR_LIB_PEM && ERR_GET_REASON(err) == PEM_R_NO_START_LINE)) {
            parseError = err;
            break;
        }
        ERR_clear_error();
    }

    if (oom) {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    if (parseError) {
        // Reuse the shared ERR_OSSL_<LIB>_<REASON> decoration path
        // (library/function/reason/code), same as node:crypto. Node's
        // LoadCertsFromBIO pops its errors, so there is no opensslErrorStack.
        ERR_clear_error();
        throwCryptoError(globalObject, scope, parseError);
        return {};
    }

    JSC::MarkedArgumentBuffer results;
    for (auto& pem : pems) {
        results.append(JSC::jsString(vm, pem.impl()));
        if (results.hasOverflowed()) {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
    }
    auto* array = JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), results);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(array));
}

// (names: Map<string, T>, servername: string) => T | undefined, matched by the tree a listener keeps its names in.
JSC_DEFINE_HOST_FUNCTION(selectServerName, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* names = dynamicDowncast<JSC::JSMap>(callFrame->argument(0));
    JSValue servernameValue = callFrame->argument(1);
    if (!names || !servernameValue.isString()) return JSValue::encode(jsUndefined());
    String servernameString = servernameValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    // The SNI bytes reach JS decoded as Latin-1.
    Latin1CString servername;
    if (servernameString.is8Bit())
        servername = makeLatin1CString(servernameString);
    else {
        // A code unit above 0xFF becomes '?'. makeLatin1CString() would keep its low byte, which can spell another name.
        std::span<Latin1Character> buffer;
        servername = Latin1CString::newUninitialized(servernameString.length(), buffer);
        size_t index = 0;
        for (char16_t character : servernameString.span16())
            buffer[index++] = isLatin1(character) ? static_cast<Latin1Character>(character) : Latin1Character { '?' };
    }

    sni_node<size_t> tree;
    JSC::MarkedArgumentBuffer values;
    auto* iterator = JSC::JSMapIterator::create(vm, globalObject->mapIteratorStructure(), names, JSC::IterationKind::Entries);
    JSValue name, value;
    while (iterator->nextKeyValue(globalObject, name, value)) {
        auto* string = name.isString() ? asString(name) : nullptr;
        if (!string) continue;
        auto view = string->view(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        // No ClientHello can carry a NUL.
        if (view->contains('\0')) continue;
        values.append(value);
        if (values.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        tree.add(makeUTF8CString(view.data).legacyCStringPointer(), values.size());
    }
    auto* selected = tree.find(byteCast<char>(servername.spanIncludingNullTerminator()).data());
    return JSValue::encode(selected ? values.at(*selected - 1) : jsUndefined());
}

// (hash: ArrayBufferView, lastNotBefore?: number, lastNotAfter?: number) => void, where hash is the SHA-256 of a DER SubjectPublicKeyInfo.
JSC_DEFINE_HOST_FUNCTION(addBlockedSPKIForTesting, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* hash = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->argument(0));
    if (!hash) return ERR::INVALID_ARG_TYPE(scope, globalObject, "SPKI hash must be a buffer"_s);
    if (hash->byteLength() != SHA256_DIGEST_LENGTH) return ERR::OUT_OF_RANGE(scope, globalObject, "SPKI hash must be 32 bytes"_s);
    JSValue lastNotBefore = callFrame->argument(1);
    if (lastNotBefore.isUndefined()) {
        us_add_blocked_spki_for_testing(static_cast<const uint8_t*>(hash->vector()));
    } else {
        if (!lastNotBefore.isAnyInt()) return ERR::INVALID_ARG_TYPE(scope, globalObject, "lastNotBefore must be an integer"_s);
        JSValue lastNotAfter = callFrame->argument(2);
        if (!lastNotAfter.isAnyInt()) return ERR::INVALID_ARG_TYPE(scope, globalObject, "lastNotAfter must be an integer"_s);
        us_add_distrusted_after_spki_for_testing(static_cast<const uint8_t*>(hash->vector()), lastNotBefore.asAnyInt(), lastNotAfter.asAnyInt());
    }
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(clearBlockedSPKIsForTesting, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    us_clear_blocked_spkis_for_testing();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(putBoringSSLErrorForTesting, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    OPENSSL_PUT_ERROR(BN, BN_R_BITS_TOO_SMALL);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(takeBoringSSLErrorQueueForTesting, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSArray* errors = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    while (uint32_t error = ERR_get_error()) {
        char message[256];
        ERR_error_string_n(error, message, sizeof(message));
        errors->putDirectIndex(globalObject, errors->length(), jsString(vm, String::fromUTF8(message).releaseImpl()));
        RETURN_IF_EXCEPTION(scope, {});
    }
    return JSValue::encode(errors);
}

} // namespace Bun
