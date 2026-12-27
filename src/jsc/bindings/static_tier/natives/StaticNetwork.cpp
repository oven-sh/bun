// For runtime/system/sockets.js and its users. The contexts and the verification of TLS are those of uSockets.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "libusockets.h"
#include "bun-usockets/src/crypto/root_certs_header.h"
#include "BunString.h"
#include "bun-usockets/src/crypto/sni_tree.h"
#include "bun-usockets/src/internal/internal.h"
#include "bun-usockets/src/internal/networking/bsd.h"
#include "ncrypto.h"
#include "SQLRows.h"
#include <arpa/inet.h>
#include <fcntl.h>
#include <linux/errqueue.h>
#include <map>
#include <net/if.h>
#include <netdb.h>
#include <netinet/tcp.h>
#include <openssl/pool.h>
#include <openssl/rand.h>
#include <poll.h>
#include <sys/ioctl.h>
#include <sys/resource.h>
#include <sys/sendfile.h>
#include <wtf/CryptographicallyRandomNumber.h>
#include <wtf/Deque.h>
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>
#include <wtf/UnalignedAccess.h>
#include <wtf/SIMDUTF.h>

extern "C" bool Bun__X509__checkServerIdentity(const X509*, const char*, size_t);
extern "C" const char* us_get_default_ciphers();
extern "C" void Bun__StaticTLS__digest(const us_bun_socket_context_options_t*, uint8_t digest[32]);
extern "C" void Bun__StaticTLS__addToDigest(uint8_t digest[32], const uint8_t*, size_t);
extern "C" void Bun__StaticTLS__sessionIdContext(const SSL_CTX*, const uint8_t digest[32], const uint8_t name[32], uint8_t out[32]);

namespace Bun::StaticTier::Natives::Network {

struct CASources {
    bool bundled, system;
};
extern "C" CASources Bun__defaultCASources();

static Buffer copyOf(const void* data, size_t size) { return Buffer(std::span(static_cast<const uint8_t*>(data), size)); }
static Value textOrNothing(const char* text) { return text ? Value(decode(text)) : Value(); }

// Addresses

using Addresses = us_unique_ptr<addrinfo, freeaddrinfo>;
static int resolve(const std::string& host, int family, int flags, Addresses& out)
{
    addrinfo hints {}, *found = nullptr;
    hints.ai_flags = flags, hints.ai_family = family, hints.ai_socktype = SOCK_STREAM;
    int error = host.contains('\0') ? EAI_NONAME : getaddrinfo(host.c_str(), nullptr, &hints, &found);
    out.reset(found);
    return error;
}
static String textOfAddress(const void* address)
{
    char text[INET6_ADDRSTRLEN] = "";
    auto* v4 = static_cast<const sockaddr_in*>(address);
    const void* bytes = v4->sin_family == AF_INET ? static_cast<const void*>(&v4->sin_addr) : &static_cast<const sockaddr_in6*>(address)->sin6_addr;
    inet_ntop(v4->sin_family, bytes, text, sizeof text);
    return decode(text);
}
// For a thread. A list, or an error of getaddrinfo.
static Value lookUpHost(std::string host, int family, int flags)
{
    Addresses found;
    if (int error = resolve(host, family ? (family == 4 ? AF_INET : AF_INET6) : AF_UNSPEC, flags, found))
        return error;
    List out;
    for (auto* each = found.get(); each; each = each->ai_next)
        out.push_back(textOfAddress(each->ai_addr));
    return out;
}
static Value addressBytes(std::string text)
{
    uint8_t bytes[16];
    bool isLong = text.contains(':');
    return !text.contains('\0') && inet_pton(isLong ? AF_INET6 : AF_INET, text.c_str(), bytes) == 1 ? Value(copyOf(bytes, isLong ? 16 : 4)) : Value();
}
static Value addressText(Bytes bytes)
{
    char text[INET6_ADDRSTRLEN];
    return bytes.size() == 4 || bytes.size() == 16 ? textOrNothing(inet_ntop(bytes.size() == 4 ? AF_INET : AF_INET6, bytes.data(), text, sizeof text)) : Value();
}

// Sockets. A negative port means that the address is a path.

static bool parseAddress(const std::string& text, int port, sockaddr_storage& out)
{
    Addresses found;
    if (resolve(text, AF_UNSPEC, AI_NUMERICHOST, found))
        return false;
    memcpy(&out, found->ai_addr, found->ai_addrlen);
    reinterpret_cast<sockaddr_in&>(out).sin_port = htons(port);
    return true;
}
static int socketConnect(std::string address, int port, std::string localAddress, int localPort)
{
    sockaddr_storage remote {}, local {};
    if (port >= 0 && (!parseAddress(address, port, remote) || (!localAddress.empty() && !parseAddress(localAddress, localPort, local))))
        return -EINVAL;
    int isConnected;
    auto fd = port < 0 ? bsd_create_connect_socket_unix(address.c_str(), address.size(), &isConnected) : bsd_create_connect_socket(&remote, local.ss_family ? &local : nullptr);
    if (!fd)
        return -(errno ?: ECONNREFUSED);
    if (port >= 0)
        bsd_socket_nodelay(fd.get(), 1);
    return aboveStdio(fd.release());
}
// An error of getaddrinfo is in a list.
static Value socketListen(std::string address, int port, int options)
{
    int error = 0, nameError = 0;
    auto fd = port < 0 ? bsd_create_listen_socket_unix(address.c_str(), address.size(), &error) : bsd_create_listen_socket(address.c_str(), port, options, &error, &nameError);
    if (fd)
        return aboveStdio(fd.release());
    return nameError ? Value(List { nameError }) : Value(-(error ?: errno ?
                                                                          : EINVAL));
}
static int socketAdopt(int fd, bool listens)
{
    int flags = fcntl(fd, F_GETFL);
    return flags < 0 || (listens && listen(fd, 512)) || fcntl(fd, F_SETFL, flags | O_NONBLOCK) ? -errno : fd;
}
static int socketAccept(int listener)
{
    int fd = checked([&] { return accept4(listener, nullptr, nullptr, SOCK_CLOEXEC | SOCK_NONBLOCK); });
    if (fd < 0)
        return fd;
    fd = aboveStdio(fd);
    bsd_socket_nodelay(fd, 1);
    hasAccepted = true, Loop::noteClient(fd);
    return fd;
}
static bool socketHasInput(int fd)
{
    char byte;
    return fd >= 0 && checked([&] { return recv(fd, &byte, 1, MSG_PEEK | MSG_DONTWAIT); }) != -EAGAIN;
}
// Neither the end nor an error counts.
static bool socketHasData(int fd)
{
    char byte;
    return checked([&] { return recv(fd, &byte, 1, MSG_PEEK | MSG_DONTWAIT); }) > 0;
}
// Those that it has now, without waiting. A failure and a hang-up always count.
static int socketEvents(int fd, int events)
{
    pollfd now { fd, static_cast<short>(events), 0 };
    return poll(&now, 1, 0) > 0 ? now.revents : 0;
}
// Whether the peer has yet to acknowledge something.
static bool socketHasOutput(int fd)
{
    int size;
    return Loop::awaitOutbox(fd), !ioctl(fd, TIOCOUTQ, &size) && size;
}
static void socketUnlink(std::string path) { unlink(path.c_str()); }
static int socketShutDown(int fd) { return Loop::awaitOutbox(fd), shutdown(fd, SHUT_WR) ? -errno : 0; }
static void socketShutDownInput(int fd) { shutdown(fd, SHUT_RD); }
static int socketDuplicate(int fd) { return fcntl(fd, F_DUPFD_CLOEXEC, 3); }
// The highest numbers are the last to be given out.
static bool hasFreeDescriptors(int count)
{
    rlimit limit;
    int fd = getrlimit(RLIMIT_NOFILE, &limit) ? 0 : std::min<rlim_t>(limit.rlim_cur, INT_MAX);
    while (count && fd-- && fcntl(fd, F_GETFD) < 0)
        count--;
    return !count;
}
// Unlike that, it looks past some that are in use.
static int countFreeDescriptors(int most, int mostInUse)
{
    rlimit limit;
    int count = 0, fd = getrlimit(RLIMIT_NOFILE, &limit) ? 0 : std::min<rlim_t>(limit.rlim_cur, INT_MAX);
    while (count < most && mostInUse >= 0 && fd--)
        fcntl(fd, F_GETFD) < 0 ? count++ : mostInUse--;
    return count;
}
// As us_socket_close_would_drop_output.
static bool socketWouldDropOutput(int fd) { return bsd_has_undelivered_output(fd) && bsd_queued_input(fd) == LIBUS_QUEUED_INPUT_DATA; }
// Sets it, unless the value is negative.
static int socketOption(int fd, int level, int name, int value)
{
    socklen_t size = sizeof value;
    return (value < 0 ? getsockopt(fd, level, name, &value, &size) : setsockopt(fd, level, name, &value, size)) ? -errno : value;
}
static bool socketKeepAlive(int fd, bool isOn, unsigned seconds) { return !bsd_socket_keepalive(fd, isOn, seconds); }
static int64_t socketSendFile(int fd, int file, int64_t from, size_t count)
{
    Loop::awaitOutbox(fd);
    off_t at = from;
    return checked([&] { return sendfile(fd, file, &at, count); });
}
static Value socketPair()
{
    int ends[2];
    return socketpair(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0, ends) ? Value() : Value(List { aboveStdio(ends[0]), aboveStdio(ends[1]) });
}
static void socketResetOnClose(int fd)
{
    linger none { 1, 0 };
    setsockopt(fd, SOL_SOCKET, SO_LINGER, &none, sizeof none);
}
// As us_internal_ssl_close. To close over unread input is a reset, which drops what the kernel has not sent yet.
static void socketDeliverOnClose(int fd)
{
    if (!bsd_has_undelivered_output(fd))
        return;
    char discarded[16 * 1024];
    for (ssize_t total = 0, count; total < LIBUS_LINGER_MAX_BYTES && (count = bsd_recv(fd, discarded, sizeof discarded, MSG_DONTWAIT)) > 0;)
        total += count;
}
static Value socketName(int fd, bool ofPeer)
{
    sockaddr_storage name {};
    socklen_t size = sizeof name;
    if ((ofPeer ? getpeername : getsockname)(fd, reinterpret_cast<sockaddr*>(&name), &size) || (name.ss_family != AF_INET && name.ss_family != AF_INET6))
        return {};
    return List { textOfAddress(&name), decode(name.ss_family == AF_INET ? "IPv4" : "IPv6"), ntohs(reinterpret_cast<sockaddr_in&>(name).sin_port) };
}

#include "StaticCertificates.h"

// TLS, which reads from and writes to memory

struct Context {
    us_ssl_ctx_ptr context;
    // As in SecureContext.rs. A server only resumes the sessions of a context that has the same of both.
    uint8_t digest[32] {};
    uint8_t sessionName[32] {};
};
struct Session {
    std::string name;
    // Each is whether it is a session and not a line of the key log, then its bytes.
    List events;
    bool hasEvents;
    // A server only makes it when it is needed, which is usually when the client has sent something.
    bssl::UniquePtr<SSL> ssl {};
    bssl::UniquePtr<SSL_CTX> servedContext {};
    // Until then, the one that the context had when it accepted the client. It decides which sessions can be resumed.
    Buffer sessionIdContext {};
    // The records that wait. Neither keeps any memory when it is empty, since a connection may be idle for long.
    Buffer input {}, output {};
    // How much of the input has been read.
    size_t taken { 0 };
    size_t unread() const { return input.size() - taken; }
    // One that a server has got after its handshake, only to be asked for it.
    bssl::UniquePtr<X509> lateCertificate {};
    // Those that a server takes. Without a list, it refuses every offer.
    std::optional<std::string> protocols {};
    // JavaScript may be asked during a handshake, and may then neither drive nor free the session.
    bool mayAsk { false }, isAsking { false }, isFreed { false };
    bool isRenegotiating { false }, asksProtocol { false };
    // Where its answer about a pre-shared key goes.
    Bytes key {}, identity {};
};
static int sessionIndex()
{
    static int index = SSL_get_ex_new_index(0, nullptr, nullptr, nullptr, nullptr);
    return index;
}
// Null if uSockets drives it.
static Session* sessionOf(const SSL* ssl) { return static_cast<Session*>(SSL_get_ex_data(ssl, sessionIndex())); }
static void beginToServe(Session&);
static SSL* sslOf(uint64_t id)
{
    auto* session = Handles<Session>::get(id);
    if (session && !session->ssl)
        beginToServe(*session);
    if (ERR_peek_error())
        ERR_clear_error();
    return session && !session->isFreed ? session->ssl.get() : nullptr;
}
static SSL* sslToDrive(uint64_t id)
{
    SSL* ssl = sslOf(id);
    return ssl && !sessionOf(ssl)->isAsking ? ssl : nullptr;
}

// Takes what "TEXTS" and "NUMBERS" of contexts.js list. Each item of a list ends in a NUL. Returns 0 on a failure.
static uint64_t tlsContext(Arguments given)
{
    constexpr size_t count = 12;
    int32_t numbers[11];
    if (given.size() != count + 1 || given[count].bytes.size() != sizeof numbers)
        return 0;
    memcpy(numbers, given[count].bytes.data(), sizeof numbers);
    std::string texts[count];
    std::vector<const char*> lists[4];
    auto text = [&](int n) { return given[n].text.isNull() ? nullptr : (texts[n] = given[n].utf8()).c_str(); };
    auto list = [&](int n, size_t& length) -> const char* const* {
        if (!text(n))
            return nullptr;
        for (size_t at = 0; at < texts[n].size(); at += strlen(lists[n].back()) + 1)
            lists[n].push_back(&texts[n][at]);
        length = lists[n].size();
        // An empty list of authorities is not the default one.
        lists[n].push_back(nullptr);
        return lists[n].data();
    };
    us_bun_socket_context_options_t options {};
    options.ca = list(0, options.ca_count), options.key = list(1, options.key_count), options.cert = list(2, options.cert_count), options.crl = list(3, options.crl_count);
    options.passphrase = text(4), options.ssl_ciphers = text(5), options.sigalgs = text(6), options.ecdh_curve = text(7);
    options.key_file_name = text(8), options.cert_file_name = text(9), options.ca_file_name = text(10), options.dh_params_file_name = text(11);
    options.secure_options = numbers[0], options.ssl_min_version = numbers[1], options.ssl_max_version = numbers[2], options.session_timeout = numbers[3];
    options.client_renegotiation_limit = numbers[4], options.client_renegotiation_window = numbers[5];
    options.allow_partial_trust_chain = numbers[6], options.ssl_prefer_low_memory_usage = numbers[7], options.request_cert = numbers[8], options.reject_unauthorized = numbers[9];
    options.ca_is_default = numbers[10];
    create_bun_socket_error_t error {};
    us_ssl_ctx_ptr context { us_ssl_ctx_from_options(options, &error) };
    ERR_clear_error();
    auto cleanses = makeScopeExit([&] {
        for (int secret : { 1, 4 })
            OPENSSL_cleanse(texts[secret].data(), texts[secret].size());
    });
    if (!context)
        return 0;
    SSL_CTX_sess_set_new_cb(context.get(), [](SSL* ssl, SSL_SESSION* session) {
        if (sessionOf(ssl))
            sessionOf(ssl)->events.push_back(List { true, encoded(i2d_SSL_SESSION, session) });
        return 0;
    });
    SSL_CTX_set_keylog_callback(context.get(), [](const SSL* ssl, const char* line) {
        if (sessionOf(ssl) && sessionOf(ssl)->hasEvents)
            sessionOf(ssl)->events.push_back(List { false, decode(line) });
    });
    std::unique_ptr<Context> made(new Context { std::move(context) });
    Bun__StaticTLS__digest(&options, made->digest);
    SSL_CTX_set_session_id_context(made->context.get(), made->digest, sizeof made->digest);
    return Handles<Context>::add(std::move(made));
}
static bool tlsAddAuthority(uint64_t id, std::string pem)
{
    ncrypto::ClearErrorOnReturn clears;
    auto* found = Handles<Context>::get(id);
    if (!found || !us_ssl_ctx_add_ca_cert(found->context.get(), pem.c_str()))
        return false;
    Bun__StaticTLS__addToDigest(found->digest, reinterpret_cast<const uint8_t*>(pem.data()), pem.size());
    return true;
}
static void tlsShareAuthorities(uint64_t from, uint64_t to)
{
    auto *source = Handles<Context>::get(from), *target = Handles<Context>::get(to);
    RELEASE_ASSERT(source && target);
    SSL_CTX_set_cert_store(target->context.get(), bssl::UpRef(SSL_CTX_get_cert_store(source->context.get())).release());
    Bun__StaticTLS__addToDigest(target->digest, source->digest, sizeof source->digest);
}
static void tlsFreeContext(uint64_t id) { Handles<Context>::remove(id); }
static String tlsDefaultCiphers() { return decode(us_get_default_ciphers()); }

static bool hasName(SSL* ssl, const std::string& name)
{
    auto* chain = SSL_get_peer_cert_chain(ssl);
    return sk_X509_num(chain) && Bun__X509__checkServerIdentity(sk_X509_value(chain, 0), name.c_str(), name.size());
}
static int readRecords(BIO* bio, char* to, int room)
{
    auto& session = *static_cast<Session*>(BIO_get_data(bio));
    size_t size = std::min<size_t>(room, session.unread());
    BIO_clear_retry_flags(bio);
    if (!size)
        return BIO_set_retry_read(bio), -1;
    memcpy(to, &session.input[session.taken], size);
    if (session.taken += size; !session.unread())
        session.input.clear(), session.taken = 0;
    return size;
}
static int writeRecords(BIO* bio, const char* from, int size)
{
    static_cast<Session*>(BIO_get_data(bio))->output.append(std::span(reinterpret_cast<const uint8_t*>(from), size));
    return size;
}
static BIO* bioFor(Session& session)
{
    static const BIO_METHOD* method = [] {
        BIO_METHOD* made = BIO_meth_new(BIO_get_new_index() | BIO_TYPE_SOURCE_SINK, "records");
        RELEASE_ASSERT(made);
        BIO_meth_set_read(made, readRecords), BIO_meth_set_write(made, writeRecords);
        BIO_meth_set_ctrl(made, [](BIO*, int command, long, void*) -> long { return command == BIO_CTRL_FLUSH; });
        return made;
    }();
    BIO* bio = BIO_new(method);
    RELEASE_ASSERT(bio);
    return BIO_set_data(bio, &session), BIO_set_init(bio, true), bio;
}
static void setSSL(Session& session, SSL* ssl)
{
    session.ssl.reset(ssl);
    RELEASE_ASSERT(SSL_set_ex_data(ssl, sessionIndex(), &session));
    BIO* bio = bioFor(session);
    SSL_set_bio(ssl, bio, bio);
}
// With "rejects", a bad chain ends the handshake before the client says who it is, and so does a server that is not "name".
static uint64_t tlsOpen(uint64_t context, std::string serverName, std::string protocols, Bytes session, bool rejects, std::string name, bool isForNode)
{
    ncrypto::ClearErrorOnReturn clears;
    auto* found = Handles<Context>::get(context);
    if (!found)
        return 0;
    SSL* ssl = us_ssl_new(found->context.get(), true);
    if (!serverName.empty())
        SSL_set_tlsext_host_name(ssl, serverName.c_str());
    if (!protocols.empty())
        SSL_set_alpn_protos(ssl, reinterpret_cast<const uint8_t*>(protocols.data()), protocols.size());
    if (!isForNode)
        SSL_enable_signed_cert_timestamps(ssl), SSL_enable_ocsp_stapling(ssl);
    if (const uint8_t* at = session.data(); bssl::UniquePtr<SSL_SESSION> parsed { session.empty() ? nullptr : d2i_SSL_SESSION(nullptr, &at, session.size()) })
        SSL_set_session(ssl, parsed.get());
    if (rejects)
        us_ssl_set_inline_reject(ssl);
    if (rejects && !name.empty())
        us_ssl_set_identity_check(ssl, [](void*, SSL* ssl) -> int { return hasName(ssl, sessionOf(ssl)->name); }, nullptr);
    std::unique_ptr<Session> made(new Session { std::move(name), {}, isForNode });
    setSSL(*made, ssl);
    return Handles<Session>::add(std::move(made));
}
static void tlsFree(uint64_t id)
{
    if (auto* session = Handles<Session>::get(id); session && session->isAsking)
        session->isFreed = true;
    else
        Handles<Session>::remove(id);
}
static void tlsFeed(uint64_t id, Bytes bytes)
{
    SSL* ssl = bytes.empty() ? nullptr : sslOf(id);
    if (!ssl)
        return;
    auto& session = *sessionOf(ssl);
    if (session.taken)
        session.input.removeAt(0, std::exchange(session.taken, 0));
    session.input.append(bytes);
}
// Writes it to the descriptor, unless that is negative. Returns the bytes that are left, or else as "write" does.
static Value tlsOutput(uint64_t id, int fd, bool posts)
{
    auto* session = Handles<Session>::get(id);
    if (!session || session->isFreed || session->output.isEmpty())
        return {};
    Buffer output = std::exchange(session->output, {});
    const uint8_t* data = output.span().data();
    size_t size = output.size();
    int64_t sent = fd < 0 ? 0 : size;
    if (fd >= 0 && !(posts && Loop::sendBehind(fd, { data, size })))
        Loop::awaitOutbox(fd), sent = checked([&] { return write(fd, data, size); });
    if (sent == -EAGAIN)
        sent = 0;
    return sent < 0 || static_cast<size_t>(sent) == size ? Value(sent) : Value(copyOf(data + sent, size - sent));
}
static String failureReason()
{
    char reason[256] = "";
    us_ssl_take_error_reason(reason, sizeof reason);
    return decode(reason);
}
static List outcome(bool isComplete, us_bun_verify_error_t error) { return List { isComplete, textOrNothing(error.code), textOrNothing(error.reason) }; }
// Undefined while it goes on. Then whether it was completed, and the code and the reason of what is wrong.
static Value tlsHandshake(uint64_t id, bool mayAsk)
{
    if (auto* session = Handles<Session>::get(id); session && !session->ssl)
        return {};
    SSL* ssl = sslToDrive(id);
    int error = SSL_ERROR_ZERO_RETURN;
    if (ssl) {
        SetForScope asks(sessionOf(ssl)->mayAsk, mayAsk);
        error = SSL_get_error(ssl, SSL_do_handshake(ssl));
    }
    if (ssl && sessionOf(ssl)->isFreed)
        return tlsFree(id), Value();
    // A server that refuses a name sends no alert, and one that has yet to decide takes only so much.
    if (ssl && (us_ssl_sni_refused(ssl) || (us_ssl_sni_waiting(ssl) && sessionOf(ssl)->unread() > us_ssl_sni_held_max())))
        return sessionOf(ssl)->output.clear(), ERR_clear_error(), outcome(false, us_ssl_peer_disconnected_error());
    if (ssl && us_ssl_inline_reject_tripped(ssl))
        return sessionOf(ssl)->output.clear(), ERR_clear_error(), outcome(false, us_ssl_socket_verify_error_from_ssl(ssl));
    if (error == SSL_ERROR_WANT_READ || error == SSL_ERROR_PENDING_CERTIFICATE)
        return {};
    if (error == SSL_ERROR_ZERO_RETURN)
        return outcome(false, us_ssl_peer_disconnected_error());
    return error ? List { false, decode("EPROTO"), failureReason() } : outcome(true, us_ssl_socket_verify_error_from_ssl(ssl));
}
static bool tlsHasName(uint64_t id, std::string name) { return sslOf(id) && hasName(sslOf(id), name); }
// The bytes, then true at their end or the reason of a failure, then the outcome of a renegotiation that has finished.
static Value tlsRead(uint64_t id)
{
    Buffer out;
    Value end, renegotiation;
    SSL* ssl = sslToDrive(id);
    while (ssl) {
        auto* session = sessionOf(ssl);
        auto chunk = roomForInput().first(16384);
        int count = SSL_read(ssl, chunk.data(), chunk.size()), error = SSL_get_error(ssl, count);
        if (session->isRenegotiating && SSL_is_init_finished(ssl))
            session->isRenegotiating = false, renegotiation = outcome(true, us_ssl_socket_verify_error_from_ssl(ssl));
        if (count > 0 && out.isEmpty())
            out.reserveCapacity(count + session->unread());
        if (count > 0) {
            out.append(std::span<const uint8_t>(chunk.first(count)));
            if (!SSL_has_pending(ssl) && !session->unread())
                break;
        } else if (error == SSL_ERROR_WANT_RENEGOTIATE && SSL_get_shutdown(ssl) & SSL_SENT_SHUTDOWN) {
            // There can be no answer, so nothing more will come.
            end = Value(true);
            break;
        } else if (error == SSL_ERROR_WANT_RENEGOTIATE && us_ssl_renegotiate(ssl))
            session->isRenegotiating = true;
        else {
            if (error != SSL_ERROR_WANT_READ)
                end = error == SSL_ERROR_ZERO_RETURN ? Value(true) : Value(failureReason());
            break;
        }
    }
    List result(3);
    result[0] = std::move(out), result[1] = std::move(end), result[2] = std::move(renegotiation);
    return result;
}
static Value tlsEvents(uint64_t id)
{
    auto* session = Handles<Session>::get(id);
    return session && !session->events.empty() ? Value(std::exchange(session->events, {})) : Value();
}
// Takes up to 80 KB. Returns 0 if a handshake has to go on first, or an errno.
static int tlsWrite(uint64_t id, Bytes bytes, size_t from)
{
    SSL* ssl = sslToDrive(id);
    if (!ssl || from >= bytes.size())
        return -EINVAL;
    size_t size = std::min<size_t>(bytes.size() - from, 81920);
    // It would otherwise be copied to a larger block for most records.
    if (auto& output = sessionOf(ssl)->output; output.isEmpty())
        output.reserveCapacity(size + (size / SSL3_RT_MAX_PLAIN_LENGTH + 1) * SSL_max_seal_overhead(ssl));
    int count = SSL_write(ssl, &bytes[from], size);
    if (count > 0)
        return count;
    bool waits = SSL_get_error(ssl, count) == SSL_ERROR_WANT_READ;
    return ERR_clear_error(), waits ? 0 : -(SSL_get_shutdown(ssl) ? EPIPE : EPROTO);
}
static void tlsShutDown(uint64_t id)
{
    ncrypto::ClearErrorOnReturn clears;
    if (SSL* ssl = sslToDrive(id); ssl && !(SSL_get_shutdown(ssl) & SSL_SENT_SHUTDOWN))
        SSL_shutdown(ssl);
}
// The peer's certificate, and with "isWhole" each issuer that it has sent or the store has.
static List tlsChain(uint64_t id, bool isWhole)
{
    ncrypto::ClearErrorOnReturn clears;
    SSL* ssl = sslOf(id);
    bssl::UniquePtr<X509> first(ssl ? SSL_get_peer_certificate(ssl) : nullptr);
    if (!first)
        return {};
    auto* sent = SSL_get_peer_cert_chain(ssl);
    std::vector<X509*> rest;
    for (size_t n = !SSL_is_server(ssl); n < sk_X509_num(sent); n++)
        rest.push_back(sk_X509_value(sent, n));
    X509* last = first.get();
    List out { encoded(i2d_X509, last) };
    if (!isWhole)
        return out;
    for (decltype(rest)::iterator at; (at = std::ranges::find_if(rest, [&](X509* x) { return !X509_check_issued(x, last); })) != rest.end(); rest.erase(at))
        out.push_back(encoded(i2d_X509, last = *at));
    bssl::UniquePtr<X509_STORE_CTX> lookup(X509_STORE_CTX_new());
    bssl::UniquePtr<X509> found;
    if (!lookup || !X509_STORE_CTX_init(lookup.get(), SSL_CTX_get_cert_store(SSL_get_SSL_CTX(ssl)), nullptr, nullptr))
        return out;
    X509* issuer;
    for (int n = 0; n < 16 && X509_check_issued(last, last) && X509_STORE_CTX_get1_issuer(&issuer, lookup.get(), last) > 0; n++)
        found.reset(last = issuer), out.push_back(encoded(i2d_X509, last));
    return out;
}
extern "C" const char* Bun__StaticHTTP__nameOfCertificateError(int error, size_t* length);
static Value tlsAsk(uint64_t id, std::string what, int number, std::string label, Argument extra)
{
    if (auto* session = what == "needs certificate" ? Handles<Session>::get(id) : nullptr)
        return session->servedContext && (SSL_CTX_get_verify_mode(session->servedContext.get()) & SSL_VERIFY_FAIL_IF_NO_PEER_CERT);
    ncrypto::ClearErrorOnReturn clears;
    SSL* ssl = sslOf(id);
    const uint8_t* data;
    if (!ssl)
        return {};
    if (what == "protocol") {
        unsigned size;
        SSL_get0_alpn_selected(ssl, &data, &size);
        return decode({ reinterpret_cast<const char*>(data), size });
    }
    if (what == "version")
        return decode(SSL_get_version(ssl));
    if (size_t size = 0; what == "refusal") {
        const char* name = Bun__StaticHTTP__nameOfCertificateError(us_ssl_socket_verify_error_from_ssl(ssl).error, &size);
        return decode({ name, size });
    }
    if (what == "reused")
        return !!SSL_session_reused(ssl);
    if (what == "group")
        return textOrNothing(SSL_get_group_name(SSL_get_group_id(ssl)));
    if (auto* cipher = SSL_get_current_cipher(ssl); cipher && what == "cipher")
        return List { decode(SSL_CIPHER_get_name(cipher)), decode(SSL_CIPHER_standard_name(cipher)), SSL_CIPHER_get_min_version(cipher) };
    if (auto* session = SSL_get_session(ssl); session && what == "session")
        return encoded(i2d_SSL_SESSION, session);
    if (what == "ticket") {
        size_t size = 0;
        bssl::UniquePtr<SSL_SESSION> session(d2i_SSL_SESSION(nullptr, &(data = extra.bytes.data()), extra.bytes.size()));
        if (session)
            SSL_SESSION_get0_ticket(session.get(), &data, &size);
        return size ? Value(copyOf(data, size)) : Value();
    }
    if (X509* own = what == "certificate" ? sessionOf(ssl)->lateCertificate.get() ?: us_ssl_get_certificate(ssl) : nullptr)
        return encoded(i2d_X509, own);
    if (what == "name")
        return textOrNothing(SSL_get_servername(ssl, TLSEXT_NAMETYPE_host_name));
    if (uint8_t message[EVP_MAX_MD_SIZE]; what == "finished") {
        size_t size = (number ? SSL_get_peer_finished : SSL_get_finished)(ssl, message, sizeof message);
        return size ? Value(copyOf(message, std::min(size, sizeof message))) : Value();
    }
    if (what == "material" && number > 0 && number <= 1 << 24) {
        Buffer out(static_cast<size_t>(number));
        if (SSL_export_keying_material(ssl, out.mutableSpan().data(), out.size(), label.data(), label.size(), extra.bytes.data(), extra.bytes.size(), !!extra.bytes.data()))
            return out;
    }
    if (what == "fragment")
        return !!SSL_set_max_send_fragment(ssl, number);
    if (what == "no renegotiation")
        SSL_set_renegotiate_mode(ssl, ssl_renegotiate_never);
    return {};
}

#include "StaticBacklogs.h"
#include "StaticFrames.h"
#include "StaticResults.h"
#include "StaticHTTP2.h"
#include "StaticResolvers.h"
#include "StaticDatagrams.h"
#include "StaticTLSServers.h"
#include "StaticSessions.h"
#include "StaticSQL.h"
#include "StaticRedis.h"

// The parser of responses in static_http_parser.rs

extern "C" void* Bun__StaticHTTP__new(uint32_t lenientFlags, uint32_t maxHeaderSize, bool isOfServer);
extern "C" void Bun__StaticHTTP__free(void*);
extern "C" void Bun__StaticHTTP__step(void*, uint32_t operation, const uint8_t*, size_t, uint32_t maxFields, Items*, void (*add)(Items*, const Latin1Character*, size_t));
struct Parser {
    us_unique_ptr<void, Bun__StaticHTTP__free> state;
};
static uint64_t responseParser(uint32_t lenientFlags, uint32_t maxHeaderSize, bool isOfServer)
{
    return Handles<Parser>::add(std::unique_ptr<Parser>(new Parser { decltype(Parser::state)(Bun__StaticHTTP__new(lenientFlags, maxHeaderSize, isOfServer)) }));
}
static void responseParserFree(uint64_t id) { Handles<Parser>::remove(id); }
static void addFact(Items* out, const Latin1Character* text, size_t n)
{
    text ? out->add(Items::Latin1, 0, { byteCast<uint8_t>(text), n }) : out->add(Items::Number, n);
}
static Items responseParserStep(uint64_t id, uint32_t operation, Bytes input, uint32_t maxFields)
{
    Items out;
    static constexpr uint8_t nothing = 0;
    if (auto* parser = Handles<Parser>::get(id))
        Bun__StaticHTTP__step(parser->state.get(), operation, input.empty() ? &nothing : input.data(), input.size(), maxFields, &out, addFact);
    return out;
}

extern "C" void* Bun__StaticHTTP__newForServer(uint32_t defaultHeaderSize);
extern "C" void Bun__StaticHTTP__freeForServer(void*);
extern "C" void Bun__StaticHTTP__readForServer(void*, const uint8_t*, size_t, size_t start, uint32_t maxHeaderSize, uint32_t maxFields, uint32_t leniency, Items*, decltype(addFact));
struct RequestParser {
    us_unique_ptr<void, Bun__StaticHTTP__freeForServer> state;
};
static uint64_t requestParser(uint32_t defaultHeaderSize)
{
    return Handles<RequestParser>::add(std::unique_ptr<RequestParser>(new RequestParser { decltype(RequestParser::state)(Bun__StaticHTTP__newForServer(defaultHeaderSize)) }));
}
static void requestParserFree(uint64_t id) { Handles<RequestParser>::remove(id); }
static Value requestParserRead(uint64_t id, Bytes input, uint32_t start, uint32_t maxHeaderSize, uint32_t maxFields, uint32_t leniency)
{
    auto* parser = Handles<RequestParser>::get(id);
    if (!parser || start >= input.size())
        return {};
    Items out;
    Bun__StaticHTTP__readForServer(parser->state.get(), input.data(), input.size(), start, maxHeaderSize, maxFields, leniency, &out, addFact);
    return out;
}

std::span<const Native> all()
{
    static constexpr Native natives[] = {
        STATIC_NATIVE(lookUpHost),
        STATIC_NATIVE(addressBytes),
        STATIC_NATIVE(addressText),
        STATIC_NATIVE(socketConnect),
        STATIC_NATIVE(socketListen),
        STATIC_NATIVE(socketAdopt),
        STATIC_NATIVE(socketAccept),
        STATIC_NATIVE(socketUnlink),
        STATIC_NATIVE(socketShutDown),
        STATIC_NATIVE(socketShutDownInput),
        STATIC_NATIVE(socketDuplicate),
        STATIC_NATIVE(hasFreeDescriptors),
        STATIC_NATIVE(countFreeDescriptors),
        STATIC_NATIVE(socketWouldDropOutput),
        STATIC_NATIVE(socketOption),
        STATIC_NATIVE(socketKeepAlive),
        STATIC_NATIVE(socketSendFile),
        STATIC_NATIVE(socketPair),
        STATIC_NATIVE(socketResetOnClose),
        STATIC_NATIVE(socketDeliverOnClose),
        STATIC_NATIVE(socketName),
        STATIC_NATIVE(socketHasInput),
        STATIC_NATIVE(socketHasData),
        STATIC_NATIVE(socketEvents),
        STATIC_NATIVE(socketHasOutput),
        STATIC_NATIVE(responseParser),
        STATIC_NATIVE(responseParserFree),
        STATIC_NATIVE(responseParserStep),
        STATIC_NATIVE(requestParser),
        STATIC_NATIVE(requestParserFree),
        STATIC_NATIVE(requestParserRead),
        STATIC_NATIVE(tlsContext),
        STATIC_NATIVE(tlsAddAuthority),
        STATIC_NATIVE(tlsFreeContext),
        STATIC_NATIVE(tlsDefaultCiphers),
        STATIC_NATIVE(tlsOpen),
        STATIC_NATIVE(tlsFree),
        STATIC_NATIVE(tlsFeed),
        STATIC_NATIVE(tlsOutput),
        STATIC_NATIVE(tlsHandshake),
        STATIC_NATIVE(tlsHasName),
        STATIC_NATIVE(tlsRead),
        STATIC_NATIVE(tlsEvents),
        STATIC_NATIVE(tlsWrite),
        STATIC_NATIVE(tlsShutDown),
        STATIC_NATIVE(tlsChain),
        STATIC_NATIVE(tlsAsk),
        STATIC_NATIVE(tlsAccept),
        STATIC_NATIVE(tlsSetVerification),
        STATIC_NATIVE(tlsSetProtocols),
        STATIC_NATIVE(tlsResolveName),
        STATIC_NATIVE(tlsSetKeyAndCertificate),
        STATIC_NATIVE(tlsUsePresharedKey),
        STATIC_NATIVE(tlsAnswerPresharedKey),
        STATIC_NATIVE(tlsNameSessions),
        STATIC_NATIVE(tlsTicketKeys),
        STATIC_NATIVE(tlsParsePkcs12),
        STATIC_NATIVE(serverNames),
        STATIC_NATIVE(serverNamesAdd),
        STATIC_NATIVE(serverNamesFind),
        STATIC_NATIVE(serverNamesFree),
        STATIC_NATIVE(backlogOpen),
        STATIC_NATIVE(backlogFree),
        STATIC_NATIVE(backlogAdd),
        STATIC_NATIVE(backlogWrite),
        STATIC_NATIVE(backlogEncrypt),
        STATIC_NATIVE(backlogTake),
        STATIC_NATIVE(postgresOpen),
        STATIC_NATIVE(postgresArrayForm),
        STATIC_NATIVE(mysqlOpen),
        STATIC_NATIVE(mysqlMessage),
        STATIC_NATIVE(sqlFree),
        STATIC_NATIVE(redisOpen),
        STATIC_NATIVE(redisFree),
#define X(name, ...) STATIC_NATIVE(name),
        STATIC_SQL_NATIVES(X)
            STATIC_REDIS_NATIVES(X)
#undef X
                STATIC_NATIVE(framesOpen),
        STATIC_NATIVE(framesFree),
        STATIC_NATIVE(framesRead),
        STATIC_NATIVE(framesWrite),
        STATIC_NATIVE(framesOutput),
        STATIC_NATIVE(framesAcceptValue),
        STATIC_NATIVE(h2Open),
        STATIC_NATIVE(h2Free),
        STATIC_NATIVE(h2Run),
        STATIC_NATIVE(h2Output),
        STATIC_NATIVE(dnsOpen),
        STATIC_NATIVE(dnsFree),
        STATIC_NATIVE(dnsRun),
        STATIC_NATIVE(dnsFamily),
        STATIC_NATIVE(lookUpName),
        STATIC_NATIVE(udpFamily),
        STATIC_NATIVE(udpOpen),
        STATIC_NATIVE(udpClose),
        STATIC_NATIVE(udpConnect),
        STATIC_NATIVE(udpDisconnect),
        STATIC_NATIVE(udpSend),
        STATIC_NATIVE(udpReceive),
        STATIC_NATIVE(udpTakeError),
        STATIC_NATIVE(udpOption),
        STATIC_NATIVE(udpBufferSize),
        STATIC_NATIVE(udpInterface),
        STATIC_NATIVE(udpMembership),
        STATIC_NATIVE(knownAuthorities),
        STATIC_NATIVE(tlsShareAuthorities),
        STATIC_NATIVE(authoritySources),
        STATIC_NATIVE(parseAuthorities),
        STATIC_NATIVE(certificateAsk),
        STATIC_NATIVE(publicKeyParts),
    };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Network

#endif
