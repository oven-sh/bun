// clang-format off
#include "_libusockets.h"
#include "libusockets.h"
#include <bun-uws/src/App.h>
#include <bun-uws/src/AsyncSocket.h>
#include <bun-usockets/src/internal/internal.h>
#include <string_view>
#include <type_traits>

#define uws_res_r uws_res_t* nonnull_arg

/* Layout-compatible with Http1Response in Response.rs. */
struct uws_http1_res_t {
  bool ssl;
  us_socket_t *socket;
};
#define uws_http1_res_r const uws_http1_res_t* nonnull_arg

static inline std::string_view stringViewFromC(const us_iovec_t *bytes) {
  if(bytes->iov_len) {
    return std::string_view((const char *)bytes->iov_base, bytes->iov_len);
  }

  return std::string_view();

}
/* For what is the same with and without TLS. */
static inline uWS::AsyncSocket<false> *asyncSocket(us_socket_t *s) {
  return (uWS::AsyncSocket<false> *)s;
}

/* Calls fn with std::true_type or std::false_type, for code that needs SSL as a template argument */
template <typename F>
__attribute__((always_inline)) static inline auto withSSL(int ssl, F &&fn)
{
  if (ssl)
  {
    return fn(std::true_type{});
  }
  return fn(std::false_type{});
}

template <typename F>
__attribute__((always_inline)) static inline auto withApp(const uws_any_app_t *app, F &&fn)
{
  return withSSL(app->ssl, [&](auto isSSL) { return fn((uWS::TemplatedApp<isSSL> *)app->app); });
}

template <typename F>
__attribute__((always_inline)) static inline auto withRes(uws_http1_res_r res, F &&fn)
{
  return res->ssl ? fn((uWS::HttpResponse<true> *)res->socket) : fn((uWS::HttpResponse<false> *)res->socket);
}

extern "C"
{

// Every function in this block is a thin C-ABI wrapper around a uWS template
// method, called from Rust. Force ThinLTO to import + inline the wrapper into
// every caller so the FFI boundary never costs an extra call frame; the
// underlying uWS method call is then visible to the caller's optimizer. The
// out-of-line definitions are still emitted for non-LTO builds.
#pragma clang attribute push(__attribute__((always_inline)), apply_to = function)

  void uws_loop_expire_date_header(us_loop_t *loop) {
    uWS::Loop::data(loop)->dateExpired = true;
  }

  us_loop_t *uws_exchange_loop(us_loop_t *loop) {
    return (us_loop_t *) uWS::Loop::exchange((uWS::Loop *) loop);
  }

  bool uws_loop_has_corked_socket(us_loop_t *loop) {
    bool ssl;
    return uWS::Loop::data(loop)->getAnyCorkedSocket(&ssl);
  }

  void uws_loop_flush_pending_writes(us_loop_t *loop) {
    ((uWS::Loop *) loop)->flushPendingWrites();
  }

  void uws_loop_add_tick_handler(const void *key, void (*handler)(const void *key)) {
    uWS::Loop::get()->addTickHandler(key, handler);
  }

  void uws_loop_remove_tick_handler(const void *key) {
    uWS::Loop::get()->removeTickHandler(key);
  }

  const void *uws_loop_shared_deflate() {
    auto &shared = uWS::Loop::data((us_loop_t *)uWS::Loop::get())->sharedDeflate;
    if (!shared) shared.reset(Bun__SharedDeflate__create());
    return shared.get();
  }

  uws_app_t *uws_create_app(struct ssl_ctx_st *ssl_ctx, const void *web_sockets)
  {
    return withSSL(ssl_ctx != nullptr, [&](auto isSSL) {
      auto *app = uWS::TemplatedApp<isSSL>::create(ssl_ctx);
      app->webSockets = web_sockets;
      return (uws_app_t *)app;
    });
  }

  void uws_app_clear_routes(const uws_any_app_t *app)
  {
    withApp(app, [](auto *uwsApp) { uwsApp->clearRoutes(); });
  }

  void uws_app_route(const uws_any_app_t *app, uws_route_kind_t kind, const us_iovec_t *pattern, uws_method_handler handler, void *user_data)
  {
    withSSL(app->ssl, [&](auto isSSL) {
      uWS::MoveOnlyFunction<void(uWS::HttpResponse<isSSL> *, uWS::HttpRequest *)> route = [handler, user_data](auto *res, auto *req)
                  { handler((uws_res_t *)res, (uws_req_t *)req, user_data); };
      uws_add_route((uWS::TemplatedApp<isSSL> *)app->app, kind, {(const char *)pattern->iov_base, pattern->iov_len}, std::move(route));
    });
  }

  size_t uws_res_get_buffered_amount(uws_http1_res_r res) nonnull_fn_decl;

  size_t uws_res_get_buffered_amount(uws_http1_res_r res)
  {
    return withRes(res, [](auto *uwsRes) { return uwsRes->getBufferedAmount(); });
  }

  bool uws_res_has_fully_drained(uws_http1_res_r res)
  {
    return withRes(res, [](auto *uwsRes) { return uwsRes->hasFullyDrained(); });
  }

  void uws_app_close(const uws_any_app_t *app, int thread_ends)
  {
    withApp(app, [&](auto *uwsApp) { uwsApp->close(thread_ends); });
  }

  size_t uws_app_close_idle(const uws_any_app_t *app, int close_when_idle)
  {
    return withApp(app, [&](auto *uwsApp) { return uwsApp->closeIdle(close_when_idle != 0); });
  }

  void uws_app_close_after_pipelines(const uws_any_app_t *app)
  {
    withApp(app, [](auto *uwsApp) { uwsApp->closeIdle(true, true); });
  }

  void uws_app_set_on_clienterror(const uws_any_app_t *app, void (*handler)(void *user_data, struct us_socket_t *rawSocket, uint8_t errorCode, const us_iovec_t *rawPacket), void *user_data)
  {
    withApp(app, [&](auto *uwsApp) {
      uwsApp->setOnClientError([handler, user_data](int, struct us_socket_t *rawSocket, uint8_t errorCode, char *rawPacket, int rawPacketLength) {
        us_iovec_t packet = rawPacketLength > 0 ? us_iovec_t {rawPacket, (size_t)rawPacketLength} : us_iovec_t {(void *)"", 0};
        handler(user_data, rawSocket, errorCode, &packet);
      });
    });
  }

  struct us_listen_socket_t *uws_app_listen_with_config(const uws_any_app_t *app, const char *host,
                                                        uint16_t port, int32_t options,
                                                        int *error, int *dns_error)
  {
    return withApp(app, [&](auto *uwsApp) { return uwsApp->listen(host && host[0] ? host : nullptr, port, options, error, dns_error); });
  }

  struct us_listen_socket_t *uws_app_listen_domain_with_options(const uws_any_app_t *app, const us_iovec_t *domain, int options, int *error)
  {
    return withApp(app, [&](auto *uwsApp) { return uwsApp->listen_unix({(const char *)domain->iov_base, domain->iov_len}, options, error); });
  }

  struct us_listen_socket_t *uws_app_listen_fd(const uws_any_app_t *app, LIBUS_SOCKET_DESCRIPTOR fd, int options, int *error)
  {
    return withApp(app, [&](auto *uwsApp) { return uwsApp->listen_fd(fd, options, error); });
  }

  void uws_app_set_idle_timeout(const uws_any_app_t *app, uint8_t seconds) {
    withApp(app, [&](auto *uwsApp) { uwsApp->setIdleTimeout(seconds); });
  }
  void uws_app_set_max_http_header_size(const uws_any_app_t *app, uint64_t max_header_size) {
    withApp(app, [&](auto *uwsApp) { uwsApp->setMaxHTTPHeaderSize(max_header_size); });
  }
  void uws_app_set_max_request_body_size(const uws_any_app_t *app, uint64_t max_request_body_size) {
    withApp(app, [&](auto *uwsApp) { uwsApp->setMaxRequestBodySize(max_request_body_size); });
  }
  void uws_app_set_max_headers_count(const uws_any_app_t *app, uint32_t max_headers_count) {
    withApp(app, [&](auto *uwsApp) { uwsApp->setMaxHeadersCount(max_headers_count); });
  }
  void uws_app_set_flags(const uws_any_app_t *app, uint8_t lenient_http_flags, bool http_allow_half_open) {
    withApp(app, [&](auto *uwsApp) { uwsApp->setFlags(lenient_http_flags, http_allow_half_open); });
  }

  void uws_app_destroy(int ssl, uws_app_t *app)
  {
    if (ssl)
    {
      uWS::SSLApp *uwsApp = (uWS::SSLApp *)app;
      delete uwsApp;
    }
    else
    {

      uWS::App *uwsApp = (uWS::App *)app;
      delete uwsApp;
    }
  }

  void uws_add_server_name(const uws_any_app_t *app, const char *hostname_pattern, struct ssl_ctx_st *ssl_ctx, bool own_client_auth)
  {
    if (app->ssl) ((uWS::SSLApp *)app->app)->addServerName(hostname_pattern, ssl_ctx, own_client_auth);
  }

  void uws_filter(const uws_any_app_t *app, uws_filter_handler handler,
                  void *user_data)
  {
    withApp(app, [&](auto *uwsApp) {
      uwsApp->filter([handler, user_data](auto res, auto i)
                     { handler((uws_res_t *)res, i, user_data); });
    });
  }

  void uws_app_ws(const uws_any_app_t *app, const us_iovec_t *pattern,
                  uws_websocket_upgrade_handler handler, void *user_data, const void *context)
  {
    withApp(app, [&](auto *uwsApp) {
      uwsApp->ws(stringViewFromC(pattern), [=](auto *res, auto *req)
                 { handler(user_data, (uws_res_t *)res, (uws_req_t *)req, context); });
    });
  }

  void uws_socket_on_upgraded_close(us_socket_r s)
  {
    asyncSocket(s)->uncorkWithoutSending();
    auto *data = (uWS::UpgradedSocketData *)us_socket_ext(s);
    if (data->onSocketClosed)
      data->onSocketClosed(data->socketData, s);
  }

  us_socket_t *uws_socket_next(us_socket_r s) { return s->next; }
  bool uws_socket_is_paused(us_socket_r s) { return s->flags.is_paused; }
  void uws_socket_cork(us_socket_r s) { asyncSocket(s)->cork(); }
  bool uws_socket_uncork(us_socket_r s) { return asyncSocket(s)->uncork().second; }
  void uws_socket_uncork_without_sending(us_socket_r s) { asyncSocket(s)->uncorkWithoutSending(); }
  bool uws_socket_is_corked(us_socket_r s) { return asyncSocket(s)->isCorked(); }

  bool uws_socket_has_corked_bytes(us_socket_r s)
  {
    uWS::LoopData *loopData = asyncSocket(s)->getLoopData();
    int slot = loopData->findCorkSlot(s);
    return slot != uWS::LoopData::INVALID_CORK_SLOT && loopData->getCorkSlot(slot)->offset;
  }

  char *uws_socket_send_buffer(us_socket_r s, size_t length, uWS::SendBufferAttribute *attribute)
  {
    auto [buffer, needs] = asyncSocket(s)->getSendBuffer(length);
    *attribute = needs;
    return buffer;
  }

  bool uws_socket_write(us_socket_r s, const us_iovec_t *bytes)
  {
    return asyncSocket(s)->write((const char *)bytes->iov_base, bytes->iov_len).second;
  }

  void uws_socket_buffer(us_socket_r s, const us_iovec_t *bytes)
  {
    asyncSocket(s)->getAsyncSocketData()->buffer.append((const char *)bytes->iov_base, bytes->iov_len);
  }

  size_t uws_socket_buffered_amount(us_socket_r s) { return asyncSocket(s)->getBufferedAmount(); }
  size_t uws_socket_buffer_capacity(us_socket_r s) { return asyncSocket(s)->getAsyncSocketData()->buffer.totalLength(); }
  void uws_socket_clear_buffer(us_socket_r s) { asyncSocket(s)->getAsyncSocketData()->buffer.clear(); }

  void uws_res_end(uws_http1_res_r res, const us_iovec_t *data, bool close_connection)
  {
    withRes(res, [&](auto *uwsRes) {
      uwsRes->clearOnWritableAndAborted();
      uwsRes->end(stringViewFromC(data), close_connection);
    });
  }

  void uws_res_end_stream(uws_http1_res_r res, bool close_connection)
  {
    withRes(res, [&](auto *uwsRes) {
      uwsRes->clearOnWritableAndAborted();
      uwsRes->sendTerminatingChunk(close_connection);
    });
  }

  void uws_res_pause(uws_http1_res_r res)
  {
    /* No-op on a closed socket; see uws_res_on_aborted. */
    if (us_socket_is_closed(res->socket))
    {
      return;
    }
    withRes(res, []<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) { uwsRes->pauseReads(uWS::HttpResponseData<SSL>::READ_PAUSE_BODY); });
  }

  bool uws_res_is_paused(uws_http1_res_r res)
  {
    if (us_socket_is_closed(res->socket))
    {
      return false;
    }
    return withRes(res, []<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) {
      return (uwsRes->getHttpResponseData()->readPauseReasons & (uWS::HttpResponseData<SSL>::READ_PAUSE_BODY | uWS::HttpResponseData<SSL>::READ_PAUSE_SOCKET)) != 0;
    });
  }

  void uws_res_resume(uws_http1_res_r res)
  {
    /* No-op on a closed socket; see uws_res_on_aborted. */
    if (us_socket_is_closed(res->socket))
    {
      return;
    }
    withRes(res, []<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) { uwsRes->resumeReads(uWS::HttpResponseData<SSL>::READ_PAUSE_BODY); });
  }

  void uws_res_write_informational(uws_http1_res_r res, const us_iovec_t *data)
  {
    withRes(res, [&](auto *uwsRes) { uwsRes->writeRawInformational(stringViewFromC(data)); });
  }

  void uws_res_write_status(uws_http1_res_r res, const us_iovec_t *status)
  {
    withRes(res, [&](auto *uwsRes) { uwsRes->writeStatus(stringViewFromC(status)); });
  }

  void uws_res_mark_fixed_length_file_body(uws_http1_res_r res) {
    withRes(res, []<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) { uwsRes->getHttpResponseData()->state |= uWS::HttpResponseData<SSL>::HTTP_FIXED_LENGTH_FILE_BODY; });
  }

  void uws_res_write_header(uws_http1_res_r res, const us_iovec_t *key, const us_iovec_t *value)
  {
    withRes(res, [&](auto *uwsRes) { uwsRes->writeHeader(stringViewFromC(key), stringViewFromC(value)); });
  }
  void uws_res_write_header_int(uws_http1_res_r res, const us_iovec_t *key, uint64_t value)
  {
    withRes(res, [&](auto *uwsRes) { uwsRes->writeHeader(stringViewFromC(key), value); });
  }
  void uws_res_end_sendfile(uws_http1_res_r res, uint64_t offset, bool close_connection)
  {
    withRes(res, [&]<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) {
      auto *data = uwsRes->getHttpResponseData();
      data->offset = offset;
      if (close_connection)
      {
        data->state |= uWS::HttpResponseData<SSL>::HTTP_CONNECTION_CLOSE;
      }
      data->state |= uWS::HttpResponseData<SSL>::HTTP_END_CALLED;
      data->markDone(uwsRes);
      uwsRes->resetTimeout();
    });
  }
  /* Completion gate for response-end paths that bypass internalEnd (the
   * sendfile path): closes the socket when the connection is marked to close
   * (Connection: close, peer FIN, close-when-idle), the response is complete,
   * and every outgoing byte has been flushed. Corked responses are left to the
   * cork() wrapper's own post-uncork gate. */
  void uws_res_close_if_done_and_marked(uws_http1_res_r res)
  {
    /* A callback upstream of this gate may already have closed the socket. */
    if (us_socket_is_closed(res->socket))
    {
      return;
    }
    withRes(res, []<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) {
      if (!uwsRes->uWS::template AsyncSocket<SSL>::isCorked())
      {
        uwsRes->closeIfDoneAndMarked(uwsRes->getHttpResponseData());
      }
    });
  }
  void uws_res_reset_timeout(uws_http1_res_r res) {
    withRes(res, [](auto *uwsRes) { uwsRes->resetTimeout(); });
  }
  void uws_res_timeout(uws_http1_res_r res, uint8_t seconds) {
    withRes(res, [&](auto *uwsRes) { uwsRes->setTimeout(seconds); });
  }

  /* No close gate: callers keep using the response, so a corked one relies on cork()'s gate and the others call uws_res_close_if_done_and_marked. */
  void uws_res_end_without_body(uws_http1_res_r res, bool close_connection)
  {
    withRes(res, [&]<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) { uwsRes->endWithoutBody(uWS::HttpResponse<SSL>::NO_BODY, close_connection); });
  }

  bool uws_res_accept_request_body(uws_http1_res_r res)
  {
    return withRes(res, [](auto *uwsRes) { return uwsRes->acceptRequestBody(); });
  }

  /* The response to a HEAD whose GET would stream its body. */
  void uws_res_end_head_of_stream(uws_http1_res_r res, bool close_connection)
  {
    withRes(res, [&]<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) { uwsRes->endWithoutBody(uWS::HttpResponse<SSL>::UNKNOWN_LENGTH, close_connection); });
  }

  /* uws_res_end_without_body(res, true) without its writes, which would complete a head that node:http's destroy() gave up on. */
  void uws_res_abandon(uws_http1_res_r res)
  {
    withRes(res, []<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) {
      auto *data = uwsRes->getHttpResponseData();
      data->state |= uWS::HttpResponseData<SSL>::HTTP_CONNECTION_CLOSE | uWS::HttpResponseData<SSL>::HTTP_END_CALLED;
      data->markDone(uwsRes);
      uwsRes->resetTimeout();
    });
  }

  bool uws_res_write(uws_http1_res_r res, const us_iovec_t *data, size_t *written) nonnull_fn_decl;

  bool uws_res_write(uws_http1_res_r res, const us_iovec_t *data, size_t *written)
  {
    return withRes(res, [&]<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) {
      if (data->iov_len < 16 * 1024 && data->iov_len > 0) {
        if (!uwsRes->uWS::template AsyncSocket<SSL>::isCorked() && !us_socket_is_closed(res->socket)) {
          uwsRes->uWS::template AsyncSocket<SSL>::cork();
        }
      }
      return uwsRes->write(stringViewFromC(data), written);
    });
  }
  size_t uws_res_try_write_body(uws_http1_res_r res, const us_iovec_t *data, bool is_first) nonnull_fn_decl;

  size_t uws_res_try_write_body(uws_http1_res_r res, const us_iovec_t *data, bool is_first)
  {
    return withRes(res, [&](auto *uwsRes) { return uwsRes->tryWriteBody(stringViewFromC(data), is_first); });
  }

  void uws_res_spill_body(uws_http1_res_r res, const us_iovec_t *data) nonnull_fn_decl;

  void uws_res_spill_body(uws_http1_res_r res, const us_iovec_t *data)
  {
    withRes(res, [&](auto *uwsRes) { uwsRes->spillBodyTail(stringViewFromC(data)); });
  }

  bool uws_res_has_responded(uws_http1_res_r res) nonnull_fn_decl;
  bool uws_res_has_responded(uws_http1_res_r res)
  {
    return withRes(res, [](auto *uwsRes) { return uwsRes->hasResponded(); });
  }

  void uws_res_on_writable(uws_http1_res_r res,
                           uWS::HttpResponseData<true>::OnWritableCallback tls,
                           uWS::HttpResponseData<false>::OnWritableCallback tcp,
                           void *optional_data)
  {
    withRes(res, [&]<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) {
      auto onWritable = [&] { if constexpr (SSL) return tls; else return tcp; }();
      uwsRes->onWritable(optional_data, onWritable);
    });
  }

  void uws_res_clear_on_writable(uws_http1_res_r res) {
    withRes(res, [](auto *uwsRes) { uwsRes->clearOnWritable(); });
  }

  void uws_res_on_aborted(uws_http1_res_r res,
                          uWS::HttpResponseData<true>::OnAbortedCallback tls,
                          uWS::HttpResponseData<false>::OnAbortedCallback tcp,
                          void *optional_data)
  {
    /* No-op on a closed socket: HttpContext::onClose calls the handlers that were set at the time of the close. */
    if (us_socket_is_closed(res->socket))
    {
      return;
    }
    withRes(res, [&]<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) {
      auto onAborted = [&] { if constexpr (SSL) return tls; else return tcp; }();
      if (onAborted)
      {
        uwsRes->onAborted(optional_data, onAborted);
      }
      else
      {
        uwsRes->clearOnAborted();
      }
    });
  }

  void uws_res_on_timeout(uws_http1_res_r res,
                          uWS::HttpResponseData<true>::OnTimeoutCallback tls,
                          uWS::HttpResponseData<false>::OnTimeoutCallback tcp,
                          void *optional_data)
  {
    /* No-op on a closed socket; see uws_res_on_aborted. */
    if (us_socket_is_closed(res->socket))
    {
      return;
    }
    withRes(res, [&]<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) {
      auto onTimeout = [&] { if constexpr (SSL) return tls; else return tcp; }();
      if (onTimeout)
      {
        uwsRes->onTimeout(optional_data, onTimeout);
      }
      else
      {
        uwsRes->clearOnTimeout();
      }
    });
  }

  void uws_res_on_data(uws_http1_res_r res,
                       uWS::HttpResponseData<true>::OnDataCallback tls,
                       uWS::HttpResponseData<false>::OnDataCallback tcp,
                       void *optional_data)
  {
    /* No-op on a closed socket; see uws_res_on_aborted. */
    if (us_socket_is_closed(res->socket))
    {
      return;
    }
    withRes(res, [&]<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) {
      auto onData = [&] { if constexpr (SSL) return tls; else return tcp; }();
      if (onData) {
        uwsRes->onData(optional_data, onData);
      } else {
        uwsRes->onData(optional_data, nullptr);
      }
    });
  }

  void uws_req_set_yield(uws_req_t *res, bool yield)
  {
    uWS::HttpRequest *uwsReq = (uWS::HttpRequest *)res;
    return uwsReq->setYield(yield);
  }

  const void *uws_req_get_parsed(uws_req_t *res)
  {
    return ((uWS::HttpRequest *)res)->parsed;
  }

  void uws_req_get_parameter(uws_req_t *res, unsigned short index, us_iovec_t *dest)
  {
    uWS::HttpRequest *uwsReq = (uWS::HttpRequest *)res;
    std::string_view value = uwsReq->getParameter(index);
    /* The pointer of a Rust slice is never null, and that of an empty string_view can be. */
    if (!value.empty()) *dest = {(void *)value.data(), value.length()};
  }

  void *uws_res_get_parser(uws_http1_res_r res)
  {
    return withRes(res, []<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) -> uWS::HttpParser * {
      if (uWS::HttpContext<SSL>::isClosedOrUpgraded((us_socket_t *)uwsRes))
        return nullptr;
      return uwsRes->getHttpResponseData();
    });
  }

  void uws_res_destroy_for_upgrade(int ssl, uws_res_r res)
  {
    withSSL(ssl, [&](auto isSSL) { ((uWS::HttpResponse<isSSL> *)res)->destroyForUpgrade(); });
  }

  void uws_res_end_upgrade_headers(uws_http1_res_r res)
  {
    withRes(res, []<bool SSL>(uWS::HttpResponse<SSL> *uwsRes) { uwsRes->terminateHeaders(uWS::HttpResponse<SSL>::NO_BODY); });
  }

  const char *uws_res_parked_bytes(uws_http1_res_r res, size_t *length)
  {
    return withRes(res, [&](auto *uwsRes) {
      auto *data = uwsRes->getHttpResponseData();
      auto parked = data->parkedRequestBytes.span().subspan(data->parkedRequestBytesStart);
      *length = parked.size();
      return parked.data();
    });
  }

  struct us_loop_t *uws_get_loop()
  {
    return (struct us_loop_t *)uWS::Loop::get();
  }
#ifndef _WIN32
  struct us_loop_t *uws_try_get_loop()
  {
    return (struct us_loop_t *)uWS::Loop::tryGet();
  }
#endif

  void uws_res_uncork(uws_http1_res_r res)
  {
    withRes(res, [](auto *uwsRes) { uwsRes->uncork(); });
  }

  void uws_res_send_corked(uws_http1_res_r res)
  {
    withRes(res, [](auto *uwsRes) { uwsRes->sendCorked(); });
  }

  void uws_res_send_when_complete(uws_http1_res_r res)
  {
    withRes(res, [](auto *uwsRes) { uwsRes->sendWhenComplete(); });
  }

  void uws_res_clear_handlers_of(uws_http1_res_r res, void *user_data)
  {
    /* No-op on a closed socket; see uws_res_on_aborted. */
    if (us_socket_is_closed(res->socket))
    {
      return;
    }
    withRes(res, [&](auto *uwsRes) { uwsRes->clearHandlersOf(user_data); });
  }

  bool uws_res_close_after_message_if_parsing(uws_http1_res_r res, bool drop_corked)
  {
    return withRes(res, [&](auto *uwsRes) { return uwsRes->closeAfterMessageIfParsing(drop_corked); });
  }

__attribute__((callback (corker, ctx)))
  void uws_res_cork(uws_http1_res_r res, void *ctx,
                    void (*corker)(void *ctx)) nonnull_fn_decl;

  void uws_res_cork(uws_http1_res_r res, void *ctx,
                    void (*corker)(void *ctx))
  {
    withRes(res, [&](auto *uwsRes) {
      uwsRes->cork([ctx, corker]()
                   { corker(ctx); });
    });
  }

  void uws_res_request_writable(uws_res_r res)
  {
    ((uWS::HttpResponse<false> *)res)->requestWritable();
  }

  void uws_res_prepare_for_sendfile(uws_http1_res_r res)
  {
    withRes(res, [](auto *uwsRes) {
      /* The caller declared the file's length. If sendfile(2) is refused, the rest of the body goes through write(). */
      uwsRes->startBody();
      uwsRes->uncork();
    });
  }

  bool uws_res_try_end(uws_http1_res_r res, const us_iovec_t *bytes, size_t total_len, bool close)
  {
    return withRes(res, [&](auto *uwsRes) {
      auto pair = uwsRes->tryEnd(stringViewFromC(bytes), total_len, close);
      if (pair.first) {
        uwsRes->clearOnWritableAndAborted();
      }

      return pair.first;
    });
  }

  /* Returns the whole flags word: it no longer fits in a byte (HttpResponseData
   * carries the framing and node:http bits above bit 7), and Rust's State
   * mirrors it as a u32. */
  uint32_t uws_res_state(uws_http1_res_r res)
  {
    return withRes(res, [](auto *uwsRes) { return uwsRes->getHttpResponseData()->state; });
  }

  void uws_res_flush_headers(uws_http1_res_r res, bool flushImmediately) {
    withRes(res, [&](auto *uwsRes) { uwsRes->flushHeaders(flushImmediately); });
  }

  bool uws_res_is_connect_request(uws_http1_res_r res)
  {
    return withRes(res, [](auto *uwsRes) { return uwsRes->isConnectRequest(); });
  }

  bool uws_res_is_corked(uws_http1_res_r res) {
    return withRes(res, [](auto *uwsRes) { return uwsRes->isCorked(); });
  }

  void *uws_res_get_native_handle(uws_http1_res_r res)
  {
    return withRes(res, [](auto *uwsRes) { return uwsRes->getNativeHandle(); });
  }

  LIBUS_SOCKET_DESCRIPTOR us_socket_get_fd(us_socket_r s) {
    return us_poll_fd(&s->p);
  }

  // A thread that ran a uws loop (a Worker) is exiting; free its loop.
  extern "C" void bun_free_loop_at_thread_exit() {
      uWS::Loop::freeLoopAtThreadExit();
  }

#pragma clang attribute pop
}

// Whether it is an HTTP/1 connection whose latest response has neither a length nor chunks.
extern "C" bool uws_socket_ends_body_by_closing(us_socket_t *socket)
{
  auto check = []<typename Data>(Data *data) { return (data->state & Data::HTTP_BODY_MASK) == Data::HTTP_BODY_UNTIL_CLOSE; };
  if (us_socket_kind(socket) == US_SOCKET_KIND_UWS_HTTP_TLS)
    return check(((uWS::HttpResponse<true> *)socket)->getHttpResponseData());
  return us_socket_kind(socket) == US_SOCKET_KIND_UWS_HTTP && check(((uWS::HttpResponse<false> *)socket)->getHttpResponseData());
}

// Whether it is of HTTP/1, or not yet of any protocol, and owes its client nothing.
extern "C" bool uws_socket_awaits_request(us_socket_t *socket, bool onlyFirst)
{
  auto check = [&](auto *response) { return response->hasResponded() && response->hasFullyDrained() && !(onlyFirst && response->getHttpResponseData()->isIdle); };
  if (us_socket_kind(socket) == US_SOCKET_KIND_UWS_HTTP_TLS)
    return check((uWS::HttpResponse<true> *)socket);
  return us_socket_kind(socket) == US_SOCKET_KIND_UWS_HTTP && check((uWS::HttpResponse<false> *)socket);
}

extern "C" bool uws_h2_is_used()
{
  return uWS::Http2Context::usedVtable.load(std::memory_order_relaxed);
}

extern "C" bool uws_socket_is_h2(us_socket_t *socket)
{
  return socket->kind == US_SOCKET_KIND_DYNAMIC && socket->group->vtable == uWS::Http2Context::usedVtable.load(std::memory_order_relaxed);
}

extern "C" uint32_t uws_h2_open_streams(us_socket_t *socket)
{
  return (uint32_t) uWS::Http2Context::connection(socket)->streams.size();
}

// Whether it has that much of unfinished bodies, or all of its complete requests wait to send their answers.
extern "C" bool uws_h2_fills_memory(us_socket_t *socket, uint64_t largeInput)
{
  auto *connection = uWS::Http2Context::connection(socket);
  uint64_t received = 0;
  bool isBehind = !connection->writable.empty();
  for (auto &stream : connection->streams) {
    if (!stream->remoteClosed)
      received += stream->receivedBodyBytes;
    else if (!stream->wantsWrite)
      isBehind = false;
  }
  return isBehind || received >= largeInput;
}

extern "C" size_t uws_h2_waiting_bytes(us_socket_t *socket, bool isInput)
{
  auto *connection = uWS::Http2Context::connection(socket);
  // Only the owner of a stream knows how much it has left.
  return !isInput ? connection->writable.size() << 18 : connection->holdsFrames ? connection->in.length() : 0;
}

extern "C" void uws_listen_socket_ask_filter(us_listen_socket_t *listener)
{
  if (listener->accept_kind == US_SOCKET_KIND_UWS_HTTP_TLS)
    uWS::HttpContext<true>::askFilter(&listener->s);
  else
    uWS::HttpContext<false>::askFilter(&listener->s);
}
