#include "config.h"
#include "Py.h"

#include "_ssl/distrusted_spki.h"
#include <arpa/inet.h>
#include <fcntl.h>
#include <openssl/err.h>
#include <openssl/pem.h>
#include <openssl/rand.h>
#include <openssl/ssl.h>
#include <poll.h>
#include <sys/socket.h>

extern "C" X509_STORE* us_get_shared_default_ca_store();

namespace JSC::Py {

template<typename T> using Native = bssl::UniquePtr<T>;
enum { SSL_ERROR_EOF = 8, SSL_ERROR_INVALID_ERROR_CODE = 10, PROTOCOL_TLS = 2, PROTOCOL_TLSv1, PROTOCOL_TLSv1_1, PROTOCOL_TLSv1_2, PROTOCOL_TLS_CLIENT = 16, PROTOCOL_TLS_SERVER };
enum : int64_t { OP_ALL = 0x80000054, OP_NO_SSLv3 = 0x2000000, OP_NO_COMPRESSION = 0x20000, OP_ENABLE_MIDDLEBOX_COMPAT = 0x100000, OP_NO_RENEGOTIATION = 0x40000000, OP_IGNORE_UNEXPECTED_EOF = 0x80, OP_ENABLE_KTLS = 8, HOSTFLAG_MULTI_LABEL_WILDCARDS = 8, HOSTFLAG_SINGLE_LABEL_SUBDOMAINS = 16 };
constexpr const char* defaultCiphers = "ECDHE+AESGCM:ECDHE+CHACHA20:ECDHE+AES:!SHA1:!aPSK";

PY_TYPE(error, "ssl.SSLError", PyOSError, OSError)
SLOT(error, tp_str)(PyOSError* self) { return self->errorString && isStr(self->errorString) ? self->errorString : strObject(self->args); }
static JSValue errorType(int code) // 0: the certificate is to blame.
{
    auto make = [](const char* name, const char* doc) { return newExceptionType(name, TYPE(error), doc); };
    return as<PyTuple>(STATE(tupleOf(newExceptionType("ssl.SSLCertVerificationError", tupleOf(TYPE(error), ty().ValueError), "A certificate could not be verified."), TYPE(error),
        make("ssl.SSLWantReadError", "Non-blocking SSL socket needs to read more data\nbefore the requested operation can be completed."), make("ssl.SSLWantWriteError", "Non-blocking SSL socket needs to write more data\nbefore the requested operation can be completed."),
        TYPE(error), make("ssl.SSLSyscallError", "System error when attempting SSL operation."), make("ssl.SSLZeroReturnError", "SSL/TLS session closed cleanly."), TYPE(error), make("ssl.SSLEOFError", "SSL/TLS connection terminated abruptly."))))->at(code > 8 ? 1 : code);
}
static Failure raiseSSL(int code, const char* text, uint32_t packed, int line, long verifyCode = 0, JSString* verifyMessage = nullptr)
{
    const char *library = packed ? ERR_lib_symbol_name(packed) : nullptr, *reason = packed ? ERR_reason_symbol_name(packed) : nullptr;
    constexpr std::pair<int, const char*> namesInOpenSSL[] = { { SSL_R_APPLICATION_DATA_ON_SHUTDOWN, "APPLICATION_DATA_AFTER_CLOSE_NOTIFY" }, { SSL_R_TLSV1_ALERT_CERTIFICATE_REQUIRED, "TLSV13_ALERT_CERTIFICATE_REQUIRED" },
        { SSL_R_TLSV1_ALERT_UNRECOGNIZED_NAME, "TLSV1_UNRECOGNIZED_NAME" }, { SSL_R_TLSV1_ALERT_UNSUPPORTED_EXTENSION, "TLSV1_UNSUPPORTED_EXTENSION" }, { SSL_R_NO_SUPPORTED_VERSIONS_ENABLED, "NO_PROTOCOLS_AVAILABLE" },
        { SSL_R_TLSV1_ALERT_BAD_CERTIFICATE_STATUS_RESPONSE, "TLSV1_BAD_CERTIFICATE_STATUS_RESPONSE" }, { SSL_R_NO_SHARED_GROUP, "NO_SUITABLE_KEY_SHARE" }, { SSL_R_NO_COMMON_SIGNATURE_ALGORITHMS, "NO_SUITABLE_SIGNATURE_ALGORITHM" },
        { SSL_R_TOO_MANY_WARNING_ALERTS, "TOO_MANY_WARN_ALERTS" }, { SSL_R_TLS13_DOWNGRADE, "INAPPROPRIATE_FALLBACK" } };
    for (auto [number, name] : namesInOpenSSL)
        reason = packed == ERR_PACK(ERR_LIB_SSL, number) ? name : reason;
    std::string words = text ?: reason ?: "unknown error";
    for (char& c : text ? std::span<char>() : words)
        c = c == '_' ? ' ' : toASCIILower(c);
    ERR_clear_error();
    JSValue type = errorType(verifyMessage ? 0 : code ?: 1);
    JSValue error = TRY(call(type, pyInt(code), format("%U%s%s%U (_ssl.c:%d)", reason ? format("[%s: %s] ", library, reason) : STR(""), words.c_str(), verifyMessage ? ": " : "", verifyMessage ?: STR(""), line)));
    TRY(setAttr(error, ID(reason), newStrOrNone(reason)) && setAttr(error, ID(library), newStrOrNone(library)) && (!verifyMessage || (setAttr(error, ID(verify_code), pyInt(verifyCode)) && setAttr(error, ID(verify_message), verifyMessage))));
    return raiseObject(type, error);
}
static Failure sslError(const char* text = nullptr, int line = __builtin_LINE())
{
    uint32_t first = ERR_peek_error();
    if (hasError() || (!text && ERR_GET_LIB(first) == ERR_LIB_SYS))
        return ERR_clear_error(), errno = ERR_GET_REASON(first), hasError() ? Failure() : osError();
    return raiseSSL(text && *text != '[' ? 0 : SSL_ERROR_SSL, text, text ? 0 : first, line);
}
static Failure loadError(int line = __builtin_LINE()) { return sslError(ERR_GET_LIB(ERR_peek_error()) == ERR_LIB_PEM && ERR_GET_REASON(ERR_peek_last_error()) == ERR_R_PEM_LIB ? "[SSL] PEM lib" : nullptr, line); }
static std::optional<int> smallNumber(JSValue value) { return toInt64(value).and_then([&](int64_t) { return toCInt(value); }); }
static bool deprecated(const char* what) { return warn(ty().DeprecationWarning, format("ssl.%s deprecated", what), 2); }
static std::string print(const auto& function)
{
    Native<BIO> bio(BIO_new(BIO_s_mem()));
    char* data;
    size_t size = (function(bio.get()), BIO_get_mem_data(bio.get(), &data));
    return { data, size };
}

// Certificates

static JSValue nameOf(const ASN1_OBJECT* object, bool asNumbers = false)
{
    char buffer[256];
    return OBJ_obj2txt(buffer, sizeof(buffer), object, asNumbers) > 0 ? newStr(buffer) : None;
}
static Bytes bytesIn(const ASN1_STRING* string) { return { ASN1_STRING_get0_data(string), static_cast<size_t>(ASN1_STRING_length(string)) }; }
static JSValue describe(X509_NAME* name)
{
    PyList *result = newList(), *group = newList();
    for (int i = 0, count = X509_NAME_entry_count(name); i < count; ++i) {
        auto* entry = X509_NAME_get_entry(name, i);
        uint8_t* text = nullptr;
        int size = ASN1_STRING_to_UTF8(&text, X509_NAME_ENTRY_get_data(entry));
        Native<uint8_t> owner(text);
        group->append(tupleOf(nameOf(X509_NAME_ENTRY_get_object(entry)), size < 0 ? JSValue(newBytes(bytesIn(X509_NAME_ENTRY_get_data(entry)))) : TRY(decodeUTF8(Bytes(text, size)))));
        if (i + 1 == count || X509_NAME_ENTRY_set(entry) != X509_NAME_ENTRY_set(X509_NAME_get_entry(name, i + 1)))
            result->append(newTuple(std::exchange(group, newList())->span()));
    }
    return newTuple(result->span());
}
static JSValue describe(GENERAL_NAME* name)
{
    if (name->type == GEN_DIRNAME)
        return tupleOf(ID(DirName), TRY(describe(name->d.dirn)));
    if (name->type == GEN_EMAIL || name->type == GEN_DNS || name->type == GEN_URI)
        return tupleOf(name->type == GEN_EMAIL ? ID(email) : name->type == GEN_DNS ? ID(DNS) : ID(URI), TRY(decodeUTF8(bytesIn(name->d.ia5))));
    if (name->type == GEN_RID)
        return tupleOf(STR("Registered ID"), nameOf(name->d.rid));
    return toTuple(split(newStr(trimSpaces(print([&](BIO* bio) { GENERAL_NAME_print(bio, name); }))), STR(":"), 1));
}
template<typename T> static Native<T> extension(X509* certificate, int nid) { return Native<T>(static_cast<T*>(X509_get_ext_d2i(certificate, nid, nullptr, nullptr))); }
static JSValue describe(X509* certificate)
{
    PyDict* result = newDict();
    result->set(ID(subject), TRY(describe(X509_get_subject_name(certificate)))), result->set(ID(issuer), TRY(describe(X509_get_issuer_name(certificate)))), result->set(ID(version), pyInt(X509_get_version(certificate) + 1));
    result->set(ID(serialNumber), newStr(print([&](BIO* bio) { i2a_ASN1_INTEGER(bio, X509_get_serialNumber(certificate)); })));
    result->set(ID(notBefore), newStr(print([&](BIO* bio) { ASN1_TIME_print(bio, X509_get0_notBefore(certificate)); })));
    result->set(ID(notAfter), newStr(print([&](BIO* bio) { ASN1_TIME_print(bio, X509_get0_notAfter(certificate)); })));
    auto append = [&](JSString* key, JSValue item) { return item && (result->set(key, add(result->get(key) ?: emptyTuple(), tupleOf(item))), true); };
    auto appendURI = [&](JSString* key, GENERAL_NAME* name) { return name->type != GEN_URI || append(key, decodeUTF8(bytesIn(name->d.ia5))); };
    for (auto names = extension<GENERAL_NAMES>(certificate, NID_subject_alt_name); auto* name : names.get())
        TRY(append(ID(subjectAltName), describe(name)));
    for (auto [nid, key] : { std::pair { NID_ad_OCSP, ID(OCSP) }, { NID_ad_ca_issuers, ID(caIssuers) } }) {
        for (auto list = extension<AUTHORITY_INFO_ACCESS>(certificate, NID_info_access); auto* access : list.get())
            TRY(OBJ_obj2nid(access->method) != nid || appendURI(key, access->location));
    }
    for (auto points = extension<STACK_OF(DIST_POINT)>(certificate, NID_crl_distribution_points); auto* point : points.get()) {
        for (auto* name : point->distpoint && !point->distpoint->type ? point->distpoint->name.fullname : nullptr)
            TRY(appendURI(ID(crlDistributionPoints), name));
    }
    return ERR_clear_error(), result;
}
static JSValue toDER(X509* certificate) { return newBytes(print([&](BIO* bio) { i2d_X509_bio(bio, certificate); })); }

struct PyCertificate : PyObject {
    PY_CELL(PyCertificate, PyObject)
    Native<X509> certificate;
};
PY_TYPE(cert, "_ssl.Certificate", PyCertificate, object)
DEF(cert, public_bytes)(PyCertificate* self, int encoding /* = 1 */) { return encoding == 2 ? toDER(self->certificate.get()) : (encoding & ~0x100) != 1 ? valueError("Unsupported format") : newStr(print([&](BIO* bio) { PEM_write_bio_X509(bio, self->certificate.get()); })); }
DEF(cert, get_info)(PyCertificate* self) { return describe(self->certificate.get()); }
SLOT(cert, tp_repr)(PyCertificate* self) { return format("<%T '%s'>", self, print([&](BIO* bio) { X509_NAME_print_ex(bio, X509_get_subject_name(self->certificate.get()), 0, XN_FLAG_RFC2253); }).c_str()); }
SLOT(cert, tp_hash)(PyCertificate* self) { return X509_subject_name_hash(self->certificate.get()); }
SLOT(cert, tp_richcompare)(PyCertificate* self, JSValue other, CompareOp op) { return typeOf(other) != TYPE(cert) || (op != EQ && op != NE) ? NotImplemented : pyBool(!X509_cmp(self->certificate.get(), as<PyCertificate>(other)->certificate.get()) == (op == EQ)); }
static JSValue listOf(STACK_OF(X509)* chain)
{
    PyList* result = newList();
    for (X509* certificate : TRY_OR(return None, chain)) {
        auto* item = make<PyCertificate>(TYPE(cert));
        item->certificate = bssl::UpRef(certificate), result->append(item);
    }
    return result;
}

struct PyMemoryBIO : PyObject {
    PY_CELL(PyMemoryBIO, PyObject)
    Native<BIO> bio { BIO_new(BIO_s_mem()) };
    bool isFinished { false };
};
PY_TYPE(bio, "_ssl.MemoryBIO", PyMemoryBIO, object)
NEW(bio, "()")(PyType* type) { return make<PyMemoryBIO>(type); }
GETTER(bio, pending)(PyMemoryBIO* self) { return pyInt(BIO_pending(self->bio.get())); }
GETTER(bio, eof)(PyMemoryBIO* self) { return pyBool(self->isFinished && !BIO_pending(self->bio.get())); }
DEF(bio, read)(PyMemoryBIO* self, int size)
{
    PyBytes* result = TRY(newBytes(std::min<size_t>({ static_cast<size_t>(size), BIO_pending(self->bio.get()), INT_MAX })));
    return BIO_read(self->bio.get(), result->data(), result->size()), result;
}
DEF(bio, write)(PyMemoryBIO* self, Buffer& data) { return data.length > INT_MAX ? overflowError("string longer than %d bytes", INT_MAX) : self->isFinished ? raise(TYPE(error), "cannot write() after write_eof()") : pyInt(BIO_write(self->bio.get(), data.data, data.length)); }
DEF(bio, write_eof)(PyMemoryBIO* self) { return self->isFinished = true, BIO_clear_retry_flags(self->bio.get()), BIO_set_mem_eof_return(self->bio.get(), 0), None; }

struct PySSLContext : PyObject {
    PY_CELL(PySSLContext, PyObject)
    PY_FIELDS(JSValue, messageCallback, JSValue, nameCallback, JSValue, clientCallback, JSValue, serverCallback, JSValue, keyLogName, PyBytes*, protocols)
    bool needsFinalizing() { return keyLog >= 0; }
    void willDie() { close(keyLog); }
    operator SSL_CTX*() { return context.get(); }
    Native<SSL_CTX> context { SSL_CTX_new(TLS_method()) };
    int protocol { 0 }, keyLog { -1 }, securityLevel { 2 }, versions[2] { -2, -1 }, statistics[6] { };
    unsigned hostFlags { 4 };
    Vector<std::pair<int, Native<SSL_CREDENTIAL>>> otherCredentials; // One for each kind of key.
    Vector<uint16_t> suites { 0x1302, 0x1303, 0x1301 };
    bool checksHostname { false }, authenticatesLater { false };
};
struct PySSLSession : PyObject {
    PY_CELL(PySSLSession, PyObject)
    PY_FIELDS(PySSLContext*, context)
    JSValue id(unsigned size = 0) { return newBytes(Bytes { SSL_SESSION_get_id(session.get(), &size), size }); }
    Native<SSL_SESSION> session;
};
PY_TYPE(session, "_ssl.SSLSession", PySSLSession, object)
SLOT(session, tp_richcompare)(PySSLSession* self, JSValue other, CompareOp op) { return typeOf(other) != TYPE(session) || (op != EQ && op != NE) ? NotImplemented : richCompare(self->id(), as<PySSLSession>(other)->id(), op); }
GETTER(session, has_ticket)(PySSLSession* self) { return pyBool(SSL_SESSION_has_ticket(self->session.get())); }
GETTER(session, id)(PySSLSession* self) { return self->id(); }
GETTER(session, ticket_lifetime_hint)(PySSLSession* self) { return pyInt(SSL_SESSION_get_ticket_lifetime_hint(self->session.get())); }
GETTER(session, time)(PySSLSession* self) { return pyInt(SSL_SESSION_get_time(self->session.get())); }
GETTER(session, timeout)(PySSLSession* self) { return pyInt(SSL_SESSION_get_timeout(self->session.get())); }

// The library never blocks, so it always runs under the global lock.
struct PySSLSocket : PyObject {
    PY_CELL(PySSLSocket, PyObject)
    PY_FIELDS(PySSLContext*, context, JSValue, weakSocket, JSValue, weakOwner, JSValue, hostname, JSValue, sharedCiphers, JSValue, finished, JSValue, peerFinished)
    static PySSLSocket* of(const SSL* ssl) { return static_cast<PySSLSocket*>(SSL_get_app_data(ssl)); }
    operator SSL*() { return ssl.get(); }
    JSValue representative() { return weakOwner || weakSocket ? weakRefTarget(weakOwner.get() ?: weakSocket.get()) : this; }
    Failure fail(int code, int line = __builtin_LINE())
    {
        static constexpr const char* messages[] = { "", "A failure in the SSL library occurred", "The operation did not complete (read)", "The operation did not complete (write)", "The operation did not complete (X509 lookup)", "Some I/O error occurred",
            "TLS/SSL connection has been closed (EOF)", "The operation did not complete (connect)", "EOF occurred in violation of protocol", "", "Invalid error code" };
        uint32_t packed = ERR_peek_error();
        if (std::exchange(lostOwner, false))
            return raiseSSL(code, "[SSL: CALLBACK_FAILED] callback failed", 0, line);
        if (code == SSL_ERROR_SYSCALL && (errno = lastErrno))
            return ERR_clear_error(), osError();
        if (long result = SSL_get_verify_result(*this); code == SSL_ERROR_SSL && ERR_GET_REASON(packed) == SSL_R_CERTIFICATE_VERIFY_FAILED) {
            bool isMismatch = result == X509_V_ERR_HOSTNAME_MISMATCH || result == X509_V_ERR_IP_ADDRESS_MISMATCH;
            return raiseSSL(code, nullptr, packed, line, result, isMismatch ? format("%s mismatch, certificate is not valid for '%S'.", result == X509_V_ERR_HOSTNAME_MISMATCH ? "Hostname" : "IP address", hostname.get()) : newStr(X509_verify_cert_error_string(result)));
        }
        code = code == SSL_ERROR_SYSCALL ? SSL_ERROR_EOF : ERR_GET_REASON(packed) == SSL_R_PROTOCOL_IS_SHUTDOWN ? SSL_ERROR_ZERO_RETURN : code > 7 ? SSL_ERROR_INVALID_ERROR_CODE : code;
        return raiseSSL(code, code == SSL_ERROR_SSL && packed ? nullptr : messages[code], code == SSL_ERROR_SSL ? packed : 0, line);
    }
    // The result if it is positive, or a negated SSL_ERROR.
    std::optional<int> run(const char* activity, const auto& operation)
    {
        auto* socket = weakSocket ? asOrNull<PySocket>(weakRefTarget(weakSocket)) : nullptr;
        if (weakSocket && (!socket || socket->fd < 0))
            return raiseSSL(0, "Underlying socket connection gone", 0, __LINE__);
        for (Deadline deadline(socket ? socket->timeout : 0);;) {
            if (socket && (fd = socket->fd) < 0)
                return raise(TYPE(error), "Underlying socket has been closed.");
            if (lastErrno = 0; hasEnded)
                return -SSL_ERROR_SYSCALL;
            int result = operation(), code = result > 0 ? 0 : SSL_get_error(*this, result);
            TRY_OR(return sslError(), !hasError() && checkSignals());
            hasEnded = code == SSL_ERROR_SYSCALL && !lastErrno;
            if (std::exchange(hasEnded, hasEnded && !(SSL_get_options(*this) & OP_IGNORE_UNEXPECTED_EOF)) && (SSL_get_options(*this) & OP_IGNORE_UNEXPECTED_EOF))
                return -SSL_ERROR_ZERO_RETURN;
            if (!socket || !socket->timeout || (code != SSL_ERROR_WANT_READ && code != SSL_ERROR_WANT_WRITE))
                return code ? -code : result;
            if (!TRY(socket->wait(code == SSL_ERROR_WANT_READ ? POLLIN : POLLOUT, deadline)))
                return raise(ty().TimeoutError, "%s operation timed out", activity ?: code == SSL_ERROR_WANT_READ ? "The read" : "The write");
        }
    }
    Native<SSL> ssl;
    Native<STACK_OF(X509)> verifiedChain;
    Native<SSL_SESSION> ticket;
    int lastErrno { 0 }, fd { -1 };
    bool hasEnded { false }, lostOwner { false };
};
template<bool reads, typename Pointer> static int transfer(BIO* bio, Pointer data, int size)
{
    auto* self = static_cast<PySSLSocket*>(BIO_get_data(bio));
    int result = reads ? recv(self->fd, const_cast<char*>(data), size, MSG_DONTWAIT) : send(self->fd, data, size, MSG_DONTWAIT | MSG_NOSIGNAL);
    BIO_clear_retry_flags(bio);
    if (result < 0 && ((self->lastErrno = errno) == EAGAIN || errno == EINTR))
        reads ? BIO_set_retry_read(bio) : BIO_set_retry_write(bio);
    return result;
}
static const char* protocolOf(const SSL_CIPHER* cipher) { return std::array { "SSLv3", "TLSv1.0", "TLSv1.1", "TLSv1.2", "TLSv1.3" }[SSL_CIPHER_get_min_version(cipher) & 7]; }
static JSValue describe(const SSL_CIPHER* cipher) { return cipher ? tupleOf(newStr(SSL_CIPHER_get_name(cipher)), newStr(protocolOf(cipher)), pyInt(SSL_CIPHER_get_bits(cipher, nullptr))) : None; }
static Vector<const SSL_CIPHER*> ciphersOf(PySSLContext* context)
{
    auto result = context->suites.map(SSL_get_cipher_by_value);
    for (auto* cipher : SSL_CTX_get_ciphers(*context))
        result.append(cipher);
    return result;
}

PY_TYPE(context, "_ssl._SSLContext", PySSLContext, object)
PY_TYPE(tls, "_ssl._SSLSocket", PySSLSocket, object)
DEF(tls, do_handshake)(PySSLSocket* self)
{
    int result = TRY(self->run("_ssl.c:1: The handshake", [&] { return SSL_do_handshake(*self); }));
    return result < 0 ? self->fail(-result) : None;
}
DEF(tls, write)(PySSLSocket* self, Buffer& data)
{
    ssize written = 0;
    for (int result; written < data.length; written += result)
        TRY((result = TRY(self->run("The write", [&] { return SSL_write(*self, data.data + written, std::min<ssize>(data.length - written, INT_MAX)); }))) > 0 || self->fail(-result));
    return pyInt(written);
}
DEF(tls, read)(PySSLSocket* self, const Args& args)
{
    ssize size;
    WritableBuffer buffer;
    TRY(isValidIndex(args.size() - 1, 2) ? parseTuple("read", args, 1, size, buffer) : typeError("_ssl._SSLSocket.read requires 1 to 2 arguments"));
    PyBytes* bytes = buffer ? nullptr : TRY(size >= 0 ? newBytes(size) : valueError("size should not be negative"));
    size = buffer && (size <= 0 || size > buffer.length) ? buffer.length : size;
    int result = size ? TRY(self->run("The read", [&] { return SSL_read(*self, bytes ? bytes->data() : buffer.data, std::min<ssize>(size, INT_MAX)); })) : 0;
    if (result == -SSL_ERROR_ZERO_RETURN && !(SSL_get_shutdown(*self) & SSL_SENT_SHUTDOWN))
        result = 0;
    return result < 0 ? self->fail(-result) : bytes ? bytes->shrink(result) : pyInt(result);
}
DEF(tls, shutdown)(PySSLSocket* self)
{
    int result = TRY(self->run(nullptr, [&] { return SSL_in_init(*self) ? OPENSSL_PUT_ERROR(SSL, SSL_R_SHUTDOWN_WHILE_IN_INIT), -1 : SSL_shutdown(*self) ?: SSL_shutdown(*self); }));
    return result < 0 ? self->fail(-result) : self->weakSocket ? orNone(weakRefTarget(self->weakSocket)) : None;
}
DEF(tls, pending)(PySSLSocket* self) { return pyInt(SSL_pending(*self)); }
DEF(tls, uses_ktls_for_send)(PySSLSocket*) { return False; }
DEF(tls, uses_ktls_for_recv)(PySSLSocket*) { return False; }
DEF(tls, getpeercert)(PySSLSocket* self, bool isBinary)
{
    Native<X509> peer(SSL_get_peer_certificate(*self));
    return !SSL_is_init_finished(*self) ? valueError("handshake not done yet") : !peer ? None : isBinary ? toDER(peer.get()) : SSL_CTX_get_verify_mode(*self->context) ? describe(peer.get()) : newDict();
}
DEF(tls, get_channel_binding)(PySSLSocket* self, CString& kind)
{
    JSValue message = SSL_session_reused(*self) == SSL_is_server(*self) ? self->finished.get() : self->peerFinished.get();
    return strcmp(kind.data(), "tls-unique") ? valueError("'%s' channel binding type not implemented", kind.data()) : orNone(message);
}
DEF(tls, cipher)(PySSLSocket* self) { return describe(SSL_get_current_cipher(*self)); }
DEF(tls, group)(PySSLSocket* self) { return newStrOrNone(SSL_get_group_name(SSL_get_group_id(*self))); }
static JSValue signatureAlgorithm(PySSLSocket* self, bool ofServer) { return newStrOrNone(SSL_get_signature_algorithm_name((SSL_is_server(*self) == ofServer ? SSL_get_signature_algorithm_used : SSL_get_peer_signature_algorithm)(*self), true)); }
DEF(tls, client_sigalg)(PySSLSocket* self) { return signatureAlgorithm(self, false); }
DEF(tls, server_sigalg)(PySSLSocket* self) { return signatureAlgorithm(self, true); }
DEF(tls, shared_ciphers)(PySSLSocket* self) { return self->sharedCiphers ? toList(self->sharedCiphers) : None; }
DEF(tls, version)(PySSLSocket* self) { return newStrOrNone(SSL_is_init_finished(*self) ? SSL_get_version(*self) : nullptr); }
DEF(tls, selected_alpn_protocol)(PySSLSocket* self)
{
    const uint8_t* data;
    unsigned size;
    return SSL_get0_alpn_selected(*self, &data, &size), size ? decodeUTF8(Bytes(data, size)) : None;
}
DEF(tls, compression)(PySSLSocket*) { return None; }
DEF(tls, verify_client_post_handshake)(PySSLSocket*) { return notImplementedError("Post-handshake auth is not supported by your OpenSSL version."); }
DEF(tls, get_unverified_chain)(PySSLSocket* self) { return listOf(SSL_get_peer_full_cert_chain(*self)); }
DEF(tls, get_verified_chain)(PySSLSocket* self) { return listOf(self->verifiedChain.get()); }
GETTER(tls, context)(PySSLSocket* self) { return self->context; }
SETTER(tls, context)(PySSLSocket* self, Given value)
{
    TRY(typeOf(value)->isSubtypeOf(TYPE(context)) || typeError("The value must be a SSLContext"));
    return self->context = as<PySSLContext>(value), SSL_set_SSL_CTX(*self, *self->context), true;
}
GETTER(tls, server_side)(PySSLSocket* self) { return pyBool(SSL_is_server(*self)); }
GETTER(tls, server_hostname)(PySSLSocket* self) { return self->hostname; }
GETTER(tls, owner)(PySSLSocket* self) { return self->weakOwner ? orNone(weakRefTarget(self->weakOwner)) : None; }
SETTER(tls, owner)(PySSLSocket* self, Given value) { return !!(self->weakOwner = newWeakRef(value)); }
GETTER(tls, session_reused)(PySSLSocket* self) { return pyBool(SSL_session_reused(*self)); }
GETTER(tls, session)(PySSLSocket* self)
{
    auto* result = make<PySSLSession>(TYPE(session));
    result->context = self->context, result->session = bssl::UpRef(TRY_OR(return None, self->ticket.get() ?: SSL_get_session(*self)));
    return result;
}
SETTER(tls, session)(PySSLSocket* self, Given value)
{
    if (typeOf(value) != TYPE(session))
        return typeError("Value is not a SSLSession.");
    return as<PySSLSession>(value)->context.get() != self->context.get() ? valueError("Session refers to a different SSLContext.") : SSL_is_server(*self) ? valueError("Cannot set session for server-side SSLSocket.")
        : SSL_is_init_finished(*self) || SSL_get_current_cipher(*self) ? valueError("Cannot set session after handshake.") : !!SSL_set_session(*self, as<PySSLSession>(value)->session.get());
}

static int onServerName(SSL* ssl, int* alert, void*)
{
    PoolScope scope;
    auto* self = PySSLSocket::of(ssl);
    JSValue callback = TRY(self->context->nameCallback.get());
    const char* name = SSL_get_servername(ssl, TLSEXT_NAMETYPE_host_name);
    JSValue representative = TRY_OR(return (self->lostOwner = true, *alert = SSL_AD_INTERNAL_ERROR, SSL_TLSEXT_ERR_ALERT_FATAL), self->representative());
    JSValue result = call(noted(callback), representative, newStrOrNone(name), self->context.get());
    TRY(!isNone(result));
    *alert = result ? toInt64(result).value_or(SSL_AD_INTERNAL_ERROR) : SSL_AD_HANDSHAKE_FAILURE;
    if (hasError())
        reportUnraisable(result ? "Exception ignored in ssl servername callback while calling set SNI callback (result=%R)" : "Exception ignored in ssl servername callback while calling set SNI callback %R", result ?: callback);
    return SSL_TLSEXT_ERR_ALERT_FATAL;
}
static void onMessage(int isWrite, int version, int kind, const void* data, size_t size, SSL* ssl, void*)
{
    PoolScope scope;
    auto* self = PySSLSocket::of(ssl);
    auto* bytes = static_cast<const uint8_t*>(data);
    if (kind == SSL3_RT_HANDSHAKE && bytes[0] == SSL3_MT_FINISHED)
        isWrite ? void(self->finished = newBytes(Bytes(bytes + 4, size - 4))) : void(self->peerFinished = newBytes(Bytes(bytes + 4, size - 4)));
    if (self->context->messageCallback && !hasError())
        call(self->context->messageCallback, orNone(self->representative()), isWrite ? ID(write) : ID(read), pyInt(kind == SSL3_RT_HEADER ? bytes[1] << 8 | bytes[2] : version), pyInt(kind), pyInt(kind == SSL3_RT_CHANGE_CIPHER_SPEC ? 0x101 : bytes[kind == SSL3_RT_ALERT]), newBytes(Bytes(bytes, size)));
}
static ssl_select_cert_result_t onHello(const SSL_CLIENT_HELLO* hello)
{
    PoolScope scope;
    PyList* shared = newList();
    for (auto* cipher : ciphersOf(PySSLSocket::of(hello->ssl)->context)) {
        for (size_t i = 0; i < hello->cipher_suites_len; i += 2)
            (hello->cipher_suites[i] << 8 | hello->cipher_suites[i + 1]) == SSL_CIPHER_get_protocol_id(cipher) ? void(shared->append(describe(cipher))) : void();
    }
    return PySSLSocket::of(hello->ssl)->sharedCiphers = shared, ssl_select_cert_success;
}
static int verify(X509_STORE_CTX* store, void*)
{
    int result = X509_verify_cert(store);
    for (X509* certificate : result || X509_STORE_CTX_get_error(store) == X509_V_ERR_CERT_REVOKED ? X509_STORE_CTX_get0_chain(store) : nullptr) {
        uint8_t *key = nullptr, digest[SHA256_DIGEST_LENGTH];
        int size = i2d_X509_PUBKEY(X509_get_X509_PUBKEY(certificate), &key);
        if (Native<uint8_t> owner(key); size <= 0 || (SHA256(key, size, digest), std::ranges::any_of(_distrusted_spki, [&](auto& entry) { return !memcmp(entry, digest, sizeof(digest)); })))
            X509_STORE_CTX_set_error(store, size > 0 ? X509_V_ERR_CERT_REJECTED : X509_V_ERR_UNSPECIFIED), result = 0;
    }
    PySSLSocket::of(static_cast<SSL*>(X509_STORE_CTX_get_ex_data(store, SSL_get_ex_data_X509_STORE_CTX_idx())))->verifiedChain.reset(X509_STORE_CTX_get1_chain(store));
    return result;
}
static void onProgress(const SSL* ssl, int type, int)
{
    int* statistics = PySSLSocket::of(ssl)->context->statistics;
    statistics[2 * SSL_is_server(ssl)] += type == SSL_CB_HANDSHAKE_START, statistics[2 * SSL_is_server(ssl) + 1] += type == SSL_CB_HANDSHAKE_DONE, statistics[4] += type == SSL_CB_HANDSHAKE_DONE && SSL_session_reused(ssl);
}
static unsigned presharedKey(SSL* ssl, const char* hint, char* identity, unsigned identityRoom, uint8_t* key, unsigned keyRoom)
{
    PoolScope scope;
    JSValue callback = noted(identity ? PySSLSocket::of(ssl)->context->clientCallback.get() : PySSLSocket::of(ssl)->context->serverCallback.get());
    JSValue result = call(callback, newStrOrNone(hint && *hint ? hint : nullptr));
    std::optional<CString> name;
    Buffer buffer;
    if (!result || !(!identity ? buffer.acquire(result) : isTuple(result) ? parseTuple(nullptr, Args(as<PyTuple>(result)->span()), 2, name, buffer) : badInternalCall()))
        return reportUnraisable("Exception ignored in ssl PSK %s callback while calling callback %R", identity ? "client" : "server", callback), 0;
    TRY(buffer.length <= keyRoom && (!identity || snprintf(identity, identityRoom, "%s", name ? name->data() : "") < static_cast<int>(identityRoom)));
    return memcpy(key, buffer.data, buffer.length), buffer.length;
}
static bool setVerifyMode(PySSLContext* self, int mode) { return mode < 0 || mode > 2 ? valueError("invalid value for verify_mode") : (SSL_CTX_set_verify(*self, (1 << mode) - 1, nullptr), true); }

NEW(context, "(protocol, /)")(PyType* type, int protocol)
{
    if (protocol < PROTOCOL_TLS || (protocol > PROTOCOL_TLSv1_2 && protocol / 2 != 8))
        return valueError("invalid or unsupported protocol version %i", protocol);
    TRY(protocol / 2 == 8 || deprecated(std::array { "PROTOCOL_TLS is", "PROTOCOL_TLSv1 is", "PROTOCOL_TLSv1_1 is", "PROTOCOL_TLSv1_2 is" }[protocol - 2]));
    auto* self = make<PySSLContext>(type);
    bool isFixed = protocol > PROTOCOL_TLS && protocol <= PROTOCOL_TLSv1_2;
    self->protocol = protocol, self->versions[0] = isFixed ? -2 : TLS1_2_VERSION;
    setVerifyMode(self, (self->checksHostname = protocol == PROTOCOL_TLS_CLIENT) * 2);
    SSL_CTX_clear_options(*self, ~0u), SSL_CTX_set_options(*self, OP_ALL | OP_NO_SSLv3 | OP_NO_COMPRESSION | OP_ENABLE_MIDDLEBOX_COMPAT | SSL_OP_CIPHER_SERVER_PREFERENCE), SSL_CTX_set_cipher_list(*self, defaultCiphers);
    SSL_CTX_set_min_proto_version(*self, isFixed ? protocol + 766 : TLS1_2_VERSION), SSL_CTX_set_max_proto_version(*self, isFixed ? protocol + 766 : 0);
    SSL_CTX_set_mode(*self, SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER), SSL_CTX_clear_mode(*self, SSL_MODE_NO_AUTO_CHAIN), X509_VERIFY_PARAM_set_flags(SSL_CTX_get0_param(*self), 0x8000);
    SSL_CTX_set_session_id_context(*self, bytesOf("Python").data(), 7), SSL_CTX_set_session_cache_mode(*self, SSL_SESS_CACHE_BOTH);
    SSL_CTX_sess_set_new_cb(*self, [](SSL* ssl, SSL_SESSION* session) { return PySSLSocket::of(ssl)->ticket.reset(session), 1; });
    SSL_CTX_set_tlsext_servername_callback(*self, onServerName), SSL_CTX_set_msg_callback(*self, onMessage), SSL_CTX_set_select_certificate_cb(*self, onHello), SSL_CTX_set_cert_verify_callback(*self, verify, nullptr), SSL_CTX_set_info_callback(*self, onProgress);
    SSL_CTX_set_cert_cb(*self, [](SSL* ssl, void*) -> int { return std::ranges::all_of(PySSLSocket::of(ssl)->context->otherCredentials, [&](auto& other) { return SSL_add1_credential(ssl, other.second.get()); }); }, nullptr);
    SSL_CTX_set_keylog_callback(*self, [](const SSL* ssl, const char* line) { dprintf(PySSLSocket::of(ssl)->context->keyLog, "%s\n", line); });
    return self;
}
static JSValue wrap(PySSLContext* context, PySocket* socket, BIO* incoming, BIO* outgoing, bool isServer, JSValue hostname, JSValue owner, JSValue session)
{
    const char* name = isNone(hostname) ? nullptr : TRY(isStr(hostname) ? encodeASCII(hostname) : typeError("argument must be str, not %T", hostname))->chars();
    if (name && strlen(name) != asStr(hostname)->length())
        return typeError("argument must be encoded string without null bytes, not str");
    if (context->protocol == PROTOCOL_TLS_SERVER - isServer)
        return sslError(isServer ? "Cannot create a server socket with a PROTOCOL_TLS_CLIENT context" : "Cannot create a client socket with a PROTOCOL_TLS_SERVER context");
    if (name && (!*name || *name == '.'))
        return valueError("server_hostname cannot be an empty string or start with a leading dot.");
    auto* self = make<PySSLSocket>(TYPE(tls));
    self->context = context, self->hostname = hostname;
    TRY((!socket || (self->weakSocket = newWeakRef(socket))) && (isNone(owner) || tls_set_owner(self, owner)));
    self->ssl.reset(SSL_new(*context)), SSL_set_app_data(*self, self), SSL_set_hostflags(*self, context->hostFlags & (X509_CHECK_FLAG_NO_WILDCARDS | X509_CHECK_FLAG_NEVER_CHECK_SUBJECT));
    if (static BIO_METHOD* method; socket) {
        if (!method)
            BIO_meth_set_read(method = BIO_meth_new(0, nullptr), transfer<true>), BIO_meth_set_write(method, transfer<false>), BIO_meth_set_ctrl(method, [](BIO*, int command, long, void*) -> long { return command == BIO_CTRL_FLUSH; });
        BIO_set_data(incoming = outgoing = BIO_new(method), self), BIO_set_init(incoming, true), BIO_up_ref(incoming);
    } else
        BIO_up_ref(incoming), BIO_up_ref(outgoing);
    SSL_set0_rbio(*self, incoming), SSL_set0_wbio(*self, outgoing), SSL_set_renegotiate_mode(*self, isServer || (SSL_get_options(*self) & OP_NO_RENEGOTIATION) ? ssl_renegotiate_never : ssl_renegotiate_freely);
    if (Native<ASN1_STRING> address(name ? a2i_IPADDRESS(name) : nullptr); name)
        TRY(((address || SSL_set_tlsext_host_name(*self, name)) && (!context->checksHostname || (address ? X509_VERIFY_PARAM_set1_ip_asc(SSL_get0_param(*self), name) : SSL_set1_host(*self, name)))) || sslError());
    ERR_clear_error(), isServer ? SSL_set_accept_state(*self) : SSL_set_connect_state(*self);
    return TRY(isNone(session) || tls_set_session(self, session)), self;
}
DEF(context, _wrap_socket)(PySSLContext* self, PySocket* socket, bool isServer, JSValue hostname, JSValue owner, JSValue session) { return wrap(self, socket, nullptr, nullptr, isServer, hostname, owner, session); }
DEF(context, _wrap_bio)(PySSLContext* self, JSValue incoming, JSValue outgoing, bool isServer, JSValue hostname, JSValue owner, JSValue session)
{
    if (typeOf(incoming) != TYPE(bio) || typeOf(outgoing) != TYPE(bio))
        return typeError("_wrap_bio() argument '%s' must be _ssl.MemoryBIO, not %.50s", typeOf(incoming) != TYPE(bio) ? "incoming" : "outgoing", nameOfTypeOrNone(typeOf(incoming) != TYPE(bio) ? incoming : outgoing));
    return wrap(self, nullptr, as<PyMemoryBIO>(incoming)->bio.get(), as<PyMemoryBIO>(outgoing)->bio.get(), isServer, hostname, owner, session);
}
DEF(context, set_ciphers)(PySSLContext* self, CString& ciphers)
{
    std::string list = ciphers.data();
    if (size_t level = list.find("@SECLEVEL="); level != list.npos)
        self->securityLevel = atoi(&list[level + 10]), list.erase(level, 11).erase(0, list.find_first_not_of(':'));
    for (size_t found; (found = list.find("ECDH+")) != list.npos;)
        list.insert(found + 4, "E");
    return SSL_CTX_set_cipher_list(*self, list.c_str()) ? None : (ERR_clear_error(), raise(TYPE(error), "No cipher can be selected."));
}
DEF(context, set_ciphersuites)(PySSLContext* self, CString& list)
{
    Vector<uint16_t> suites;
    for (auto name : list.view() | std::views::split(':')) {
        for (uint16_t suite : { 0x1301, 0x1302, 0x1303 })
            std::string_view(name) == SSL_CIPHER_get_name(SSL_get_cipher_by_value(suite)) && suites.appendIfNotContains(suite);
    }
    TRY((!suites.isEmpty() && SSL_CTX_set1_tls13_ciphers(*self, suites.begin(), nullptr, suites.size())) || sslError("No cipher suite can be selected."));
    return self->suites = suites, None;
}
static JSValue allNames(auto function)
{
    const char* names[128];
    return newList(WTF::map(std::span(names, std::min(function(names, std::size(names)), std::size(names))), [](const char* name) -> JSValue { return intern(name); }).span());
}
DEF(context, set_groups)(PySSLContext* self, CString& list) { return SSL_CTX_set1_groups_list(*self, list.data()) ? None : sslError("unrecognized group"); }
DEF(context, get_groups)(PySSLContext*, bool) { return allNames(SSL_get_all_group_names); }
DEF(context, set_server_sigalgs)(PySSLContext* self, CString& list) { return SSL_CTX_set1_sigalgs_list(*self, list.data()) ? None : sslError("unrecognized signature algorithm"); }
ALIAS(context, set_client_sigalgs, context, set_server_sigalgs)
DEF(context, _set_alpn_protocols)(PySSLContext* self, Buffer& protocols)
{
    self->protocols = OWN(TRY(newBytes(protocols.span())));
    SSL_CTX_set_alpn_select_cb(*self, [](SSL* ssl, const uint8_t** out, uint8_t* size, const uint8_t* offered, unsigned offeredSize, void*) {
        PyBytes* own = PySSLSocket::of(ssl)->context->protocols;
        return SSL_select_next_proto(const_cast<uint8_t**>(out), size, own->data(), own->size(), offered, offeredSize) == OPENSSL_NPN_NEGOTIATED ? SSL_TLSEXT_ERR_OK : SSL_TLSEXT_ERR_NOACK;
    }, nullptr);
    return SSL_CTX_set_alpn_protos(*self, protocols.data, protocols.length) ? sslError() : None;
}
static std::optional<const char*> pathOf(JSValue value, const char* what, bool isOptional = true)
{
    const char* path = isNone(value) && isOptional ? nullptr : TRY(fsConvert(value) ?: swallow(ty().TypeError) ? typeError("%s should be a valid filesystem path", what) : static_cast<PyBytes*>(nullptr))->chars();
    return TRY(!path || what[2] == 'p' || !access(path, R_OK) || (what[1] == 'a' ? osError() : osError(fsDecode(path)))), path;
}
static PyBytes* passwordFrom(JSValue value, const char* complaint) { return isStr(value) ? encodeUTF8(value) : isBytes(value) || isByteArray(value) ? bytesFromObject(value) : typeError(complaint); }
DEF(context, load_cert_chain)(PySSLContext* self, JSValue certificate, JSValue key, JSValue password)
{
    const char *certificatePath = TRY(pathOf(certificate, "certfile", false)), *keyPath = TRY(pathOf(key, "keyfile")) ?: certificatePath;
    TRY(isNone(password) || isCallable(password) || passwordFrom(password, "password should be a string or callable"));
    SSL_CTX_set_default_passwd_cb_userdata(*self, &password), SSL_CTX_set_default_passwd_cb(*self, [](char* buffer, int size, int, void* data) -> int {
        JSValue given = *static_cast<JSValue*>(data), value = isNone(given) ? callMethod(TRY(importModule(ID(getpass))), ID(getpass), STR("Enter PEM pass phrase:")) : isCallable(given) ? call(given) : given;
        PyBytes* bytes = TRY_OR(return -1, value ? passwordFrom(value, "password callback must return a string") : nullptr);
        return bytes->size() > size ? valueError("password cannot be longer than %d bytes", size), -1 : (memcpy(buffer, bytes->data(), bytes->size()), bytes->size());
    });
    Native<EVP_PKEY> former = bssl::UpRef(SSL_CTX_get0_privatekey(*self));
    Native<SSL_CREDENTIAL> credential(SSL_CREDENTIAL_new_x509());
    Vector<CRYPTO_BUFFER*> chain;
    for (auto* buffer : SSL_CTX_get0_chain(*self))
        chain.append(const_cast<CRYPTO_BUFFER*>(buffer));
    bool hadPair = former && !chain.isEmpty() && chain[0] && SSL_CREDENTIAL_set1_cert_chain(credential.get(), chain.begin(), chain.size()) && SSL_CREDENTIAL_set1_private_key(credential.get(), former.get());
    ERR_clear_error();
    TRY((SSL_CTX_use_certificate_chain_file(*self, certificatePath) && SSL_CTX_use_PrivateKey_file(*self, keyPath, SSL_FILETYPE_PEM) && SSL_CTX_check_private_key(*self)) || loadError());
    self->otherCredentials.removeAllMatching([&](auto& other) { return other.first == EVP_PKEY_id(SSL_CTX_get0_privatekey(*self)); });
    if (hadPair && EVP_PKEY_id(former.get()) != EVP_PKEY_id(SSL_CTX_get0_privatekey(*self)))
        self->otherCredentials.append({ EVP_PKEY_id(former.get()), WTF::move(credential) });
    return None;
}
DEF(context, load_dh_params)(PySSLContext*, JSValue path)
{
    Native<BIO> file(BIO_new_fp(TRY(openStream(path, "rb")), BIO_CLOSE));
    return Native<DH>(PEM_read_bio_DHparams(file.get(), nullptr, nullptr, nullptr)) ? None : sslError();
}
DEF(context, load_verify_locations)(PySSLContext* self, JSValue file, JSValue directory, JSValue data)
{
    if (isNone(file) && isNone(directory) && isNone(data))
        return typeError("cafile, capath and cadata cannot be all omitted");
    const char *filePath = TRY(pathOf(file, "cafile")), *directoryPath = TRY(pathOf(directory, "capath"));
    if (Buffer buffer; !isNone(data)) {
        bool isText = isStr(data), hasAny = false;
        TRY((isText ? isASCII(asStr(data)) : hasBuffer(data)) ? buffer.acquire(isText ? encodeASCII(data) : data) : typeError("cadata should be an ASCII string or a bytes-like object"));
        Native<BIO> bio(BIO_new_mem_buf(buffer.data, TRY_OR(return valueError("Empty certificate data"), buffer.length)));
        for (; BIO_pending(bio.get()); hasAny = true)
            X509_STORE_add_cert(SSL_CTX_get_cert_store(*self), TRY_OR(break, Native<X509>(isText ? PEM_read_bio_X509(bio.get(), nullptr, nullptr, nullptr) : d2i_X509_bio(bio.get(), nullptr))).get());
        if (!hasAny || (ERR_peek_error() && !(isText && ERR_GET_REASON(ERR_peek_error()) == PEM_R_NO_START_LINE)))
            return sslError(hasAny ? nullptr : isText ? "no start line: cadata does not contain a certificate" : "not enough data: cadata does not contain a certificate");
    }
    ERR_clear_error();
    return (!filePath && !directoryPath) || SSL_CTX_load_verify_locations(*self, filePath, directoryPath) ? None : loadError();
}
static auto objectsIn(X509_STORE* store) { return Native<STACK_OF(X509_OBJECT)>(X509_STORE_get1_objects(store)); }
DEF(context, set_default_verify_paths)(PySSLContext* self)
{
    if (Native<X509_STORE> bundled(getenv("SSL_CERT_FILE") || getenv("SSL_CERT_DIR") ? nullptr : us_get_shared_default_ca_store()); bundled) {
        for (auto objects = objectsIn(bundled.get()); auto* object : objects.get())
            X509_STORE_add_cert(SSL_CTX_get_cert_store(*self), X509_OBJECT_get0_X509(object));
    }
    return SSL_CTX_set_default_verify_paths(*self) ? None : sslError();
}
static JSValue dictOf(const char* names, std::initializer_list<JSValue> values) { return call(ty().dict, call(builtin(ID(zip)), split(newStr(names), nullptr), newTuple(values))); }
DEF(context, session_stats)(PySSLContext* self)
{
    auto at = [&](int i) { return pyInt(self->statistics[i]); };
    return dictOf("number connect connect_good connect_renegotiate accept accept_good accept_renegotiate hits misses timeouts cache_full", { pyInt(SSL_CTX_sess_number(*self)), at(0), at(1), at(5), at(2), at(3), at(5), at(4), at(5), at(5), at(5) });
}
DEF(context, set_ecdh_curve)(PySSLContext* self, JSValue name)
{
    int nid = TRY_OR(return valueError("unknown elliptic curve name %R", name), OBJ_sn2nid(TRY(fsConvert(name))->chars()));
    return SSL_CTX_set1_groups(*self, &nid, 1) ? None : sslError();
}
DEF(context, get_ca_certs)(PySSLContext* self, bool isBinary)
{
    PyList* result = newList();
    for (auto objects = objectsIn(SSL_CTX_get_cert_store(*self)); auto* object : objects.get()) {
        if (X509* certificate = X509_OBJECT_get0_X509(object); certificate && X509_check_ca(certificate))
            result->append(TRY(isBinary ? toDER(certificate) : describe(certificate)));
    }
    return result;
}
DEF(context, cert_store_stats)(PySSLContext* self)
{
    int counts[2] { };
    for (auto objects = objectsIn(SSL_CTX_get_cert_store(*self)); auto* object : objects.get())
        ++counts[!X509_OBJECT_get0_X509(object)];
    return dictOf("x509 crl x509_ca", { pyInt(counts[0]), pyInt(counts[1]), pyInt(as<PyList>(TRY(context_get_ca_certs(self, true)))->size()) });
}
DEF(context, get_ciphers)(PySSLContext* self)
{
    PyList* result = newList();
    auto name = [](int nid) { return newStrOrNone(nid ? OBJ_nid2ln(nid) : nullptr); };
    for (char text[128]; auto* cipher : ciphersOf(self)) {
        int bits;
        result->append(dictOf("id name protocol description strength_bits alg_bits aead symmetric digest kea auth", { pyInt(SSL_CIPHER_get_id(cipher)), newStr(SSL_CIPHER_get_name(cipher)), newStr(protocolOf(cipher)), newStr(trimSpaces(SSL_CIPHER_description(cipher, text, 128))),
            pyInt(SSL_CIPHER_get_bits(cipher, &bits)), pyInt(bits), pyBool(SSL_CIPHER_is_aead(cipher)), name(SSL_CIPHER_get_cipher_nid(cipher)), name(SSL_CIPHER_get_digest_nid(cipher)), name(SSL_CIPHER_get_kx_nid(cipher)), name(SSL_CIPHER_get_auth_nid(cipher)) }));
    }
    return result;
}
static bool setCallback(auto& field, JSValue value, const char* complaint = "not a callable object") { return field = isCallable(value) ? value : JSValue(), field || isNone(value) || typeError(complaint); }
DEF(context, set_psk_client_callback)(PySSLContext* self, JSValue callback)
{
    TRY(self->protocol == PROTOCOL_TLS_SERVER ? sslError("Cannot add PSK client callback to a PROTOCOL_TLS_SERVER context") : setCallback(self->clientCallback, callback, "callback must be callable"));
    return SSL_CTX_set_psk_client_callback(*self, isNone(callback) ? nullptr : presharedKey), None;
}
DEF(context, set_psk_server_callback)(PySSLContext* self, JSValue callback, CString& hint)
{
    TRY(self->protocol == PROTOCOL_TLS_CLIENT ? sslError("Cannot add PSK server callback to a PROTOCOL_TLS_CLIENT context") : setCallback(self->serverCallback, callback, "callback must be callable"));
    SSL_CTX_set_psk_server_callback(*self, isNone(callback) ? nullptr : +[](SSL* ssl, const char* identity, uint8_t* key, unsigned room) { return presharedKey(ssl, identity, nullptr, 0, key, room); });
    return SSL_CTX_use_psk_identity_hint(*self, hint.data()) ? None : valueError("failed to set identity hint");
}
GETTER(context, check_hostname)(PySSLContext* self) { return pyBool(self->checksHostname); }
SETTER(context, check_hostname)(PySSLContext* self, Given value) { return !(self->checksHostname = TRY(isTrue(value))) || SSL_CTX_get_verify_mode(*self) || setVerifyMode(self, 2); }
GETTER(context, _host_flags)(PySSLContext* self) { return pyInt(self->hostFlags); }
SETTER(context, _host_flags)(PySSLContext* self, Given value) { return self->hostFlags = TRY(toUInt64Masked(value)), true; }
template<bool isMaximum> static JSValue getVersion(JSValue self) { return pyInt(as<PySSLContext>(self)->versions[isMaximum]); }
template<bool isMaximum> static bool setVersion(JSValue object, JSValue value)
{
    auto* self = as<PySSLContext>(object);
    int version = TRY(smallNumber(value));
    if (self->protocol > PROTOCOL_TLS && self->protocol <= PROTOCOL_TLSv1_2)
        return valueError("The context's protocol doesn't support modification of highest and lowest version.");
    if (version < -2 || (version >= 0 && version < SSL3_VERSION) || version > TLS1_3_VERSION)
        return valueError("Unsupported TLS/SSL version 0x%x", version);
    TRY(version < 0 || version > TLS1_1_VERSION || deprecated(std::array { "TLSVersion.SSLv3 is", "TLSVersion.TLSv1 is", "TLSVersion.TLSv1_1 is" }[version & 3]));
    int actual = version == -1 ? TLS1_3_VERSION : std::max(version, TLS1_VERSION);
    self->versions[isMaximum] = version == -1 - isMaximum ? actual : version;
    return (isMaximum ? SSL_CTX_set_max_proto_version : SSL_CTX_set_min_proto_version)(*self, actual);
}
USE_GETSET(context, minimum_version, getVersion<false>, (unlessDeleted<setVersion<false>, "minimum_version">))
USE_GETSET(context, maximum_version, getVersion<true>, (unlessDeleted<setVersion<true>, "maximum_version">))
GETTER(context, keylog_filename)(PySSLContext* self) { return self->keyLogName ? self->keyLogName : None; }
SETTER(context, keylog_filename)(PySSLContext* self, Given value)
{
    close(std::exchange(self->keyLog, -1)), self->keyLogName = JSValue();
    TRY_OR(return true, !isNone(value));
    if ((self->keyLog = open(TRY(fsConvert(value))->chars(), O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0666)) < 0)
        return osError(value);
    return watch(self), self->keyLogName = value, lseek(self->keyLog, 0, SEEK_END) || dprintf(self->keyLog, "# TLS secrets log file, generated by OpenSSL / Python\n");
}
GETTER(context, _msg_callback)(PySSLContext* self) { return self->messageCallback ? self->messageCallback : None; }
SETTER(context, _msg_callback)(PySSLContext* self, Given value) { return isCallable(value) || isNone(value) ? setCallback(self->messageCallback, value) : typeError("not a callable object"); }
GETTER(context, sni_callback)(PySSLContext* self) { return self->nameCallback ? self->nameCallback : None; }
SETTER(context, sni_callback)(PySSLContext* self, Given value) { return value && self->protocol == PROTOCOL_TLS_CLIENT ? valueError("sni_callback cannot be set on TLS_CLIENT context") : setCallback(self->nameCallback, value); }
GETTER(context, num_tickets)(PySSLContext* self) { return pyInt(SSL_CTX_get_num_tickets(*self)); }
SETTER(context, num_tickets)(PySSLContext* self, Given value)
{
    int64_t count = TRY(toInt64(value));
    return count < 0 ? valueError("value must be non-negative") : self->protocol != PROTOCOL_TLS_SERVER ? valueError("SSLContext is not a server context.") : !!SSL_CTX_set_num_tickets(*self, count);
}
GETTER(context, options)(PySSLContext* self) { return pyInt(SSL_CTX_get_options(*self)); }
SETTER(context, options)(PySSLContext* self, Given value)
{
    uint64_t options = TRY(toUnsignedArgument(value, "unsigned long long"));
    TRY(!(options & ~SSL_CTX_get_options(*self) & 0x3e000000) || deprecated("OP_NO_SSL*/ssl.OP_NO_TLS* options are"));
    return SSL_CTX_clear_options(*self, ~0u), SSL_CTX_set_options(*self, options), true;
}
GETTER(context, post_handshake_auth)(PySSLContext* self) { return pyBool(self->authenticatesLater); }
SETTER(context, post_handshake_auth)(PySSLContext* self, JSValue value) { return self->authenticatesLater = TRY(value ? isTrue(value) : attributeError("cannot delete attribute")), true; }
GETTER(context, protocol)(PySSLContext* self) { return pyInt(self->protocol); }
GETTER(context, security_level)(PySSLContext* self) { return pyInt(self->securityLevel); }
GETTER(context, verify_flags)(PySSLContext* self) { return pyInt(X509_VERIFY_PARAM_get_flags(SSL_CTX_get0_param(*self))); }
SETTER(context, verify_flags)(PySSLContext* self, Given value)
{
    Masked<unsigned long> flags;
    TRY(parseTuple(nullptr, Args(Values(&value, 1)), 1, flags));
    return X509_VERIFY_PARAM_clear_flags(SSL_CTX_get0_param(*self), ~flags) && X509_VERIFY_PARAM_set_flags(SSL_CTX_get0_param(*self), flags);
}
GETTER(context, verify_mode)(PySSLContext* self) { return pyInt((SSL_CTX_get_verify_mode(*self) + 1) / 2); }
SETTER(context, verify_mode)(PySSLContext* self, Given value)
{
    int mode = TRY(smallNumber(value));
    return !mode && self->checksHostname ? valueError("Cannot set verify_mode to CERT_NONE when check_hostname is enabled.") : setVerifyMode(self, mode);
}

DEF(ssl, _test_decode_cert)(EncodedPath path)
{
    Native<BIO> file(TRY_OR(return raise(TYPE(error), "Can't open file"), BIO_new_file(path, "r")));
    return describe(TRY_OR(return raise(TYPE(error), "Error decoding PEM-encoded file"), Native<X509>(PEM_read_bio_X509(file.get(), nullptr, nullptr, nullptr))).get());
}
DEF(ssl, RAND_add)(TextOrBuffer&, double) { return None; }
DEF(ssl, RAND_status)() { return True; }
DEF(ssl, RAND_bytes)(int size)
{
    PyBytes* result = TRY(size >= 0 ? newBytes(size) : valueError("num must be positive"));
    return RAND_bytes(result->data(), size), result;
}
DEF(ssl, get_default_verify_paths)() { return tupleOf(newStr(X509_get_default_cert_file_env()), newStr(X509_get_default_cert_file()), newStr(X509_get_default_cert_dir_env()), newStr(X509_get_default_cert_dir())); }
DEF(ssl, get_sigalgs)() { return allNames(SSL_get_all_signature_algorithm_names); }
DEF(ssl, nid2obj)(int nid)
{
    auto* object = TRY_OR(return (ERR_clear_error(), valueError(nid < 0 ? "NID must be positive." : "unknown NID %i", nid)), OBJ_nid2obj(nid));
    return nid ? tupleOf(pyInt(nid), newStr(OBJ_nid2sn(nid)), newStr(OBJ_nid2ln(nid)), nameOf(object, true)) : valueError("Unknown object");
}
DEF(ssl, txt2obj)(CString& text, bool byName) { return ssl_nid2obj(OBJ_obj2nid(TRY_OR(return (ERR_clear_error(), valueError("unknown object '%.100s'", text.data())), Native<ASN1_OBJECT>(OBJ_txt2obj(text.data(), !byName))).get())); }
PY_MODULE(ssl, "_ssl")(PyModule* module)
{
    for (JSValue type : { errorType(0), errorType(1), errorType(2), errorType(3), errorType(5), errorType(6), errorType(8), { TYPE(context) }, { TYPE(tls) }, { TYPE(bio) }, { TYPE(session) }, { TYPE(cert) } })
        module->add(as<PyType>(type));
    for (int i = 0; const char* feature : { "SNI", "TLS_UNIQUE", "ECDH", "ALPN", "TLSv1", "TLSv1_1", "TLSv1_2", "TLSv1_3", "PSK", "NPN", "SSLv2", "SSLv3", "PSK_TLS13", "PHA" })
        module->dict->set(intern(format("HAS_%s", feature)), pyBool(i++ < 9));
#define ALERT(name) module->add("ALERT_DESCRIPTION_" #name, pyInt(SSL_AD_##name));
    ALERT(CLOSE_NOTIFY) ALERT(UNEXPECTED_MESSAGE) ALERT(BAD_RECORD_MAC) ALERT(RECORD_OVERFLOW) ALERT(DECOMPRESSION_FAILURE) ALERT(HANDSHAKE_FAILURE) ALERT(BAD_CERTIFICATE) ALERT(UNSUPPORTED_CERTIFICATE) ALERT(CERTIFICATE_REVOKED)
    ALERT(CERTIFICATE_EXPIRED) ALERT(CERTIFICATE_UNKNOWN) ALERT(ILLEGAL_PARAMETER) ALERT(UNKNOWN_CA) ALERT(ACCESS_DENIED) ALERT(DECODE_ERROR) ALERT(DECRYPT_ERROR) ALERT(PROTOCOL_VERSION) ALERT(INSUFFICIENT_SECURITY) ALERT(INTERNAL_ERROR)
    ALERT(USER_CANCELLED) ALERT(NO_RENEGOTIATION) ALERT(UNSUPPORTED_EXTENSION) ALERT(CERTIFICATE_UNOBTAINABLE) ALERT(UNRECOGNIZED_NAME) ALERT(BAD_CERTIFICATE_STATUS_RESPONSE) ALERT(BAD_CERTIFICATE_HASH_VALUE) ALERT(UNKNOWN_PSK_IDENTITY)
    JSValue version = tupleOf(pyInt(1), pyInt(1), pyInt(1), pyInt(OPENSSL_VERSION_NUMBER >> 4 & 255), pyInt(15));
    return module->add("_DEFAULT_CIPHERS", newStr(defaultCiphers)) && module->add("OPENSSL_VERSION", STR("OpenSSL 1.1.1g (compatible; BoringSSL)")) && module->add("OPENSSL_VERSION_INFO", version) && module->add("_OPENSSL_API_VERSION", version)
        && ADD_CONSTANTS(module, SSL_ERROR_ZERO_RETURN, SSL_ERROR_WANT_READ, SSL_ERROR_WANT_WRITE, SSL_ERROR_WANT_X509_LOOKUP, SSL_ERROR_SYSCALL, SSL_ERROR_SSL, SSL_ERROR_WANT_CONNECT, SSL_ERROR_EOF, SSL_ERROR_INVALID_ERROR_CODE, OPENSSL_VERSION_NUMBER,
            PROTOCOL_TLS, PROTOCOL_TLS_CLIENT, PROTOCOL_TLS_SERVER, PROTOCOL_TLSv1, PROTOCOL_TLSv1_1, PROTOCOL_TLSv1_2, OP_ALL, OP_NO_SSLv3, OP_NO_COMPRESSION, OP_ENABLE_MIDDLEBOX_COMPAT, OP_NO_RENEGOTIATION, OP_IGNORE_UNEXPECTED_EOF, OP_ENABLE_KTLS,
            HOSTFLAG_MULTI_LABEL_WILDCARDS, HOSTFLAG_SINGLE_LABEL_SUBDOMAINS)
        && addConstants(module, "CERT_NONE, CERT_OPTIONAL, CERT_REQUIRED, VERIFY_DEFAULT, VERIFY_CRL_CHECK_LEAF, VERIFY_CRL_CHECK_CHAIN, VERIFY_X509_STRICT, VERIFY_ALLOW_PROXY_CERTS, VERIFY_X509_TRUSTED_FIRST, VERIFY_X509_PARTIAL_CHAIN, PROTOCOL_SSLv23, "
            "OP_NO_SSLv2, OP_NO_TLSv1, OP_NO_TLSv1_1, OP_NO_TLSv1_2, OP_NO_TLSv1_3, OP_CIPHER_SERVER_PREFERENCE, OP_SINGLE_DH_USE, OP_NO_TICKET, OP_LEGACY_SERVER_CONNECT, OP_SINGLE_ECDH_USE, HOSTFLAG_ALWAYS_CHECK_SUBJECT, HOSTFLAG_NEVER_CHECK_SUBJECT, "
            "HOSTFLAG_NO_WILDCARDS, HOSTFLAG_NO_PARTIAL_WILDCARDS, ENCODING_PEM, ENCODING_DER, PROTO_MINIMUM_SUPPORTED, PROTO_MAXIMUM_SUPPORTED, PROTO_SSLv3, PROTO_TLSv1, PROTO_TLSv1_1, PROTO_TLSv1_2, PROTO_TLSv1_3",
            { 0, 1, 2, 0, 4, 12, 0x20, 0x40, 0x8000, 0x80000, 2, 0, SSL_OP_NO_TLSv1, SSL_OP_NO_TLSv1_1, SSL_OP_NO_TLSv1_2, SSL_OP_NO_TLSv1_3, SSL_OP_CIPHER_SERVER_PREFERENCE, 0, SSL_OP_NO_TICKET, 4, 0, 1, 0x20, 2, 4, 1, 2, -2, -1, 768, 769, 770, 771, 772 });
}

#include "SSL.inc"

} // namespace JSC::Py
