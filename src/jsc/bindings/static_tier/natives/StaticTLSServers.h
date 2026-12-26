// The part of StaticNetwork.cpp for servers of TLS, and for the questions that uSockets asks during a handshake.
#pragma once

static std::array<uint8_t, 32> sessionIdContext(const Context& context)
{
    std::array<uint8_t, 32> out;
    Bun__StaticTLS__sessionIdContext(context.context.get(), context.digest, context.sessionName, out.data());
    return out;
}
// Most contexts only have clients, which need none of this.
static SSL_CTX* contextToServe(uint64_t id)
{
    auto* found = Handles<Context>::get(id);
    if (!found)
        return nullptr;
    auto name = sessionIdContext(*found);
    RELEASE_ASSERT(SSL_CTX_set_session_id_context(found->context.get(), name.data(), name.size()));
    return found->context.get();
}
extern "C" SSL_CTX* Bun__StaticTier__tlsContext(uint64_t id) { return contextToServe(id); }

// See "answer" in runtime/system/tls.js. NaN refuses whatever was asked.
namespace Question {
constexpr int serverName = 0, protocol = 1, presharedKey = 2;
constexpr double defaultContext = 0, pending = -1;
}
static double ask(SSL* ssl, int question, Value name, Value offer = {})
{
    auto& session = *sessionOf(ssl);
    if (!session.mayAsk || session.isFreed)
        return NAN;
    ncrypto::ClearErrorOnReturn clears;
    SetForScope asking(session.isAsking, true);
    const Value values[] = { question, std::move(name), std::move(offer) };
    double answer = callBack(values);
    return session.isFreed ? NAN : answer;
}
static Value latin1OrNothing(const char* text) { return text ? Value(String::fromLatin1(text)) : Value(); }

// These follow the us_dispatch_* functions of src/runtime/socket.
static SSL_CTX* askServerName(SSL* ssl, const char* name, int* abortHandshake)
{
    double answer = ask(ssl, Question::serverName, latin1OrNothing(name));
    if (SSL_CTX* context = answer > 0 ? contextToServe(answer) : nullptr)
        return bssl::UpRef(context).release();
    if (answer != Question::defaultContext)
        *abortHandshake = answer == Question::pending ? 2 : 1;
    return nullptr;
}
static int askProtocol(SSL* ssl, const uint8_t* offer, unsigned size)
{
    if (ask(ssl, Question::protocol, latin1OrNothing(SSL_get_servername(ssl, TLSEXT_NAMETYPE_host_name)), copyOf(offer, size)) == 1)
        return true;
    sessionOf(ssl)->protocols.reset();
    return false;
}
static int selectProtocol(SSL* ssl, const uint8_t** out, uint8_t* outSize, const uint8_t* offer, unsigned size)
{
    auto& protocols = sessionOf(ssl)->protocols;
    if (protocols && protocols->empty())
        return SSL_TLSEXT_ERR_NOACK;
    bool agrees = protocols && SSL_select_next_proto(const_cast<uint8_t**>(out), outSize, reinterpret_cast<const uint8_t*>(protocols->data()), protocols->size(), offer, size) == OPENSSL_NPN_NEGOTIATED;
    return agrees ? SSL_TLSEXT_ERR_OK : SSL_TLSEXT_ERR_ALERT_FATAL;
}
static unsigned askPresharedKey(SSL* ssl, const char* peerName, char* identity, unsigned identitySize, uint8_t* key, unsigned keySize)
{
    if (!identity && !(peerName && simdutf::validate_utf8(peerName, strlen(peerName))))
        return 0;
    SetForScope keyRoom(sessionOf(ssl)->key, Bytes(key, keySize));
    SetForScope identityRoom(sessionOf(ssl)->identity, Bytes(reinterpret_cast<uint8_t*>(identity), identitySize));
    double size = ask(ssl, Question::presharedKey, textOrNothing(peerName));
    return size > 0 && size <= keySize ? size : 0;
}
static constexpr us_ssl_dispatch_t questions { askServerName, askProtocol, selectProtocol, askPresharedKey };

// A server has no second handshake, so it then frees its copy of the context's settings, which is a quarter of its size.
static bool hasSettings(const SSL* ssl) { return !SSL_is_server(ssl) || SSL_in_init(ssl); }
static void beginToServe(Session& session)
{
    SSL* ssl = us_ssl_new(session.servedContext.get(), false);
    setSSL(session, ssl);
    Buffer name = std::exchange(session.sessionIdContext, {});
    RELEASE_ASSERT(SSL_set_session_id_context(ssl, name.span().data(), name.size()));
    SSL_set_shed_handshake_config(ssl, true);
    us_ssl_set_dispatch(ssl, &questions);
    us_ssl_on_server_name(ssl);
    if (session.asksProtocol)
        us_ssl_on_alpn_offer(ssl);
}
static uint64_t tlsAccept(uint64_t context, std::string protocols, bool asksProtocol)
{
    ncrypto::ClearErrorOnReturn clears;
    SSL_CTX* found = contextToServe(context);
    if (!found)
        return 0;
    std::unique_ptr<Session> session(new Session { {}, {}, true });
    session->servedContext = bssl::UpRef(found), session->protocols = std::move(protocols), session->asksProtocol = asksProtocol;
    auto name = sessionIdContext(*Handles<Context>::get(context));
    session->sessionIdContext = copyOf(name.data(), name.size());
    return Handles<Session>::add(std::move(session));
}
// As set_verify_mode of tls_socket_functions.rs.
static void tlsSetVerification(uint64_t id, bool requests, bool rejects)
{
    SSL* ssl = sslOf(id);
    if (ssl && !SSL_is_server(ssl) && rejects && !SSL_is_init_finished(ssl))
        us_ssl_set_inline_reject(ssl);
    else if (ssl && hasSettings(ssl))
        us_ssl_set_verify_mode(ssl, SSL_is_server(ssl) && requests, rejects);
}
static void tlsSetProtocols(uint64_t id, std::string protocols)
{
    if (SSL* ssl = sslOf(id))
        sessionOf(ssl)->protocols = std::move(protocols);
}
// Returns whether the handshake was waiting for it.
static bool tlsResolveName(uint64_t id, uint64_t context, bool refuses)
{
    SSL* ssl = sslToDrive(id);
    return ssl && us_ssl_sni_resolve(ssl, bssl::UpRef(contextToServe(context)).release(), refuses);
}
// As set_key_cert of tls_socket_functions.rs.
static bool tlsSetKeyAndCertificate(uint64_t id, uint64_t context)
{
    ncrypto::ClearErrorOnReturn clears;
    SSL* ssl = sslOf(id);
    auto* found = Handles<Context>::get(context);
    if (!ssl || !found || !SSL_is_server(ssl))
        return !ssl;
    auto name = sessionIdContext(*found);
    // It keeps the settings, since only they say which certificate it has.
    if (hasSettings(ssl))
        return SSL_set_shed_handshake_config(ssl, false), us_ssl_set_key_cert(ssl, found->context.get(), name.data(), name.size());
    bssl::UniquePtr<SSL> other(us_ssl_new(SSL_get_SSL_CTX(ssl), false));
    if (!us_ssl_set_key_cert(other.get(), found->context.get(), name.data(), name.size()))
        return false;
    sessionOf(ssl)->lateCertificate = bssl::UpRef(us_ssl_get_certificate(other.get()));
    return true;
}

static bool tlsUsePresharedKey(uint64_t id, std::string hint)
{
    SSL* ssl = sslOf(id);
    if (!ssl || !hasSettings(ssl))
        return true;
    us_ssl_set_dispatch(ssl, &questions);
    return !hint.contains('\0') && us_ssl_on_psk(ssl, hint.c_str());
}
// Returns the size of the key, or 0 if the answer does not fit. Only a client has an identity.
static size_t tlsAnswerPresharedKey(uint64_t id, Bytes key, std::string identity)
{
    auto* session = Handles<Session>::get(id);
    if (!session || key.size() > session->key.size())
        return 0;
    if (!session->identity.empty()) {
        if (identity.size() >= session->identity.size() || identity.contains('\0'))
            return 0;
        memcpy(session->identity.data(), identity.c_str(), identity.size() + 1);
    }
    std::ranges::copy(key, session->key.begin());
    return key.size();
}

// Contexts

static bool tlsNameSessions(uint64_t id, std::string name)
{
    auto* found = Handles<Context>::get(id);
    if (!found || name.size() > sizeof found->sessionName)
        return false;
    name.resize(sizeof found->sessionName);
    std::ranges::copy(name, found->sessionName);
    us_ssl_ctx_set_has_session_name(found->context.get(), name.find_first_not_of('\0') != std::string::npos);
    return true;
}
// Sets them, if there are any. Keys that have been read no longer rotate.
static Value tlsTicketKeys(uint64_t id, Bytes given)
{
    ncrypto::ClearErrorOnReturn clears;
    auto* found = Handles<Context>::get(id);
    Buffer keys = given.empty() ? Buffer(static_cast<size_t>(48)) : copyOf(given.data(), given.size());
    if (!found || (given.empty() && !SSL_CTX_get_tlsext_ticket_keys(found->context.get(), keys.mutableSpan().data(), keys.size())))
        return {};
    return SSL_CTX_set_tlsext_ticket_keys(found->context.get(), keys.span().data(), keys.size()) ? Value(std::move(keys)) : Value();
}
// The key, the certificate and the authorities.
static Value tlsParsePkcs12(Bytes bytes, Argument passphrase)
{
    ncrypto::ClearErrorOnReturn clears;
    char* parts[3] {};
    size_t sizes[3] {};
    const char* reason = nullptr;
    bool isValid = !bytes.empty() && us_ssl_parse_pkcs12(reinterpret_cast<const char*>(bytes.data()), bytes.size(), passphrase.text.isNull() ? nullptr : passphrase.utf8().c_str(), &parts[0], &sizes[0], &parts[1], &sizes[1], &parts[2], &sizes[2], &reason);
    List out;
    for (int n = 0; n < 3; n++) {
        out.push_back(parts[n] ? Value(decode({ parts[n], sizes[n] })) : Value());
        free(parts[n]);
    }
    return isValid ? Value(std::move(out)) : Value();
}

// The patterns of addContext(), each with a number that is not 0

using ServerNames = sni_node<size_t>;
static uint64_t serverNames() { return Handles<ServerNames>::add(std::make_unique<ServerNames>()); }
static void serverNamesAdd(uint64_t id, std::string pattern, size_t number)
{
    if (auto* names = Handles<ServerNames>::get(id); names && !pattern.contains('\0'))
        names->add(pattern, number);
}
static size_t serverNamesFind(uint64_t id, std::string name)
{
    auto* names = Handles<ServerNames>::get(id);
    auto* found = names ? names->find(name.c_str()) : nullptr;
    return found ? *found : 0;
}
static void serverNamesFree(uint64_t id) { Handles<ServerNames>::remove(id); }
