#ifndef UWS_H3CONTEXT_H
#define UWS_H3CONTEXT_H

#include "quic.h"
#include "Loop.h"
#include "Http3ContextData.h"
#include "Http3Request.h"
#include "Http3Response.h"
#include "Http3ResponseData.h"

namespace uWS {

static_assert(US_QUIC_MAX_REQUEST_FIELDS == UWS_HTTP_MAX_HEADERS_COUNT, "HTTP/3 has the field limit of HTTP/1 and HTTP/2");

struct Http3Context {

    struct Deleter {
        void operator()(Http3Context *ctx) const {
            Http3ContextData *cd = ctx->getContextData();
            /* us_quic_socket_context_free() closes the streams that are still open, and their on_stream_close must not find this list. */
            while (cd->timeoutHead) cd->timeoutHead->unlinkTimeout(cd->timeoutHead->getHttpResponseData());
            cd->~Http3ContextData();
            us_quic_socket_context_free((us_quic_socket_context_t *) ctx);
        }
    };
    using Ptr = std::unique_ptr<Http3Context, Deleter>;

    static Ptr create(Loop *loop, us_bun_socket_context_options_t options, unsigned idleTimeoutSecs, uint64_t maxRequestBodySize) {
        us_quic_socket_context_t *ctx = us_create_quic_socket_context(
            (us_loop_t *) loop, options, sizeof(Http3ContextData), idleTimeoutSecs);
        if (!ctx) return nullptr;
        Http3ContextData *contextData = new (us_quic_socket_context_ext(ctx)) Http3ContextData();
        contextData->maxRequestBodySize = maxRequestBodySize;
        contextData->loop = (us_loop_t *) loop;
        contextData->idleTimeout = (uint8_t) std::min(idleTimeoutSecs, 255u);

        us_quic_socket_context_on_stream_open(ctx, [](us_quic_stream_t *s, int) {
            ((Http3Response *) s)->startTimeout(new (us_quic_stream_ext(s)) Http3ResponseData());
        });

        us_quic_socket_context_on_stream_headers(ctx, [](us_quic_stream_t *s) {
            Http3ContextData *cd = (Http3ContextData *) us_quic_socket_context_ext(us_quic_stream_context(s));
            Http3Response *res = (Http3Response *) s;
            Http3ResponseData *rd = res->getHttpResponseData();
            /* lsquic re-fires on_stream_headers for every HEADERS block on
             * the stream; only the first one is the request. Re-running
             * reset()/route() for trailers would wipe the live response's
             * onAborted/userData and dispatch the handler a second time.
             * state is 0 only before the first reset() on this stream. */
            if (rd->state != 0) {
                if (!Http3Request::validTrailers(us_quic_stream_header(s, 0), us_quic_stream_header_count(s))) {
                    rd->inStream = nullptr;
                    res->close(US_QUIC_H3_MESSAGE_ERROR);
                }
                return;
            }
            rd->reset();

            if (us_quic_stream_headers_too_large(s)) {
                res->writeStatus("431 Request Header Fields Too Large")->end();
                return;
            }

            Http3Request req(s);
            if (req.isMalformed()) {
                res->writeStatus("400 Bad Request")->end();
                return;
            }
            if (!isKnownMethod(req.getCaseSensitiveMethod())) {
                /* RFC 9110 §15.6.2. The router would dispatch it to the "any"
                 * handler, which cannot represent the method and would report GET. */
                res->writeStatus("501 Not Implemented")->end();
                return;
            }
            rd->declaredContentLength = req.getContentLength();
            if (declaresBodyOverLimit(req.getContentLength(), cd->maxRequestBodySize)) {
                rd->state |= Http3ResponseData::HTTP_REQUEST_BODY_TOO_LARGE;
            } else if (req.getExpectsContinue()) {
                res->writeContinue();
            }
            cd->router.getUserData() = {res, &req};
            if (!cd->router.route(req.getMethod(), req.getUrl())) {
                res->writeStatus("404 Not Found")->end();
            }
            /* Not answered yet, and nothing took the timeout off: from here on the deadline is exact. */
            if (rd->timeoutTick != LIBUS_NO_TIMEOUT) res->armTimeout(rd);
        });

        us_quic_socket_context_on_stream_data(ctx, [](us_quic_stream_t *s, const char *data, unsigned len, int fin) {
            Http3Response *res = (Http3Response *) s;
            Http3ResponseData *rd = res->getHttpResponseData();
            rd->receivedBodyBytes += len;
            if (!rd->inStream) {
                /* Nothing waits for a body that is declared to be empty, but it can still come. */
                if (len && rd->declaredContentLength == 0) res->close(US_QUIC_H3_MESSAGE_ERROR);
                return;
            }
            /* RFC 9114 §4.1.2. lsquic goes by the last header block with a content-length, trailers included. */
            if (fin && (us_quic_stream_connection_failed(s) ||
                    (rd->declaredContentLength != NO_CONTENT_LENGTH && rd->receivedBodyBytes != rd->declaredContentLength))) {
                rd->inStream = nullptr;
                return res->close(US_QUIC_H3_MESSAGE_ERROR);
            }
            if (len > rd->requestBodyBudget) return res->refuseRequestBody();
            rd->requestBodyBudget -= len;
            /* Each part of the body is progress, as over HTTP/2, and so is its end. */
            res->armTimeout(rd);
            rd->inStream(res, data, len, fin != 0, rd->userData);
        });

        us_quic_socket_context_on_stream_writable(ctx, [](us_quic_stream_t *s) {
            Http3Response *res = (Http3Response *) s;
            if (!res->drain()) us_quic_stream_want_write(s);
        });

        us_quic_socket_context_on_stream_close(ctx, [](us_quic_stream_t *s) {
            Http3Response *res = (Http3Response *) s;
            Http3ResponseData *rd = res->getHttpResponseData();
            res->unlinkTimeout(rd);
            /* Fire onAborted for both real aborts and post-completion stream
             * teardown. The handler distinguishes via hasResponded(); for the
             * completed case it ends the request here, because this is its
             * last notification and its pointer must not outlive this
             * destructor. */
            if (rd->onAborted) {
                rd->onAborted(res, rd->userData);
            }
            rd->~Http3ResponseData();
        });

        /* The idle timeout of a request, see Http3Response::setTimeout(). Where HttpContext::onTimeout closes the
         * connection, this resets the one stream, which lsquic reports as on_stream_close. */
        us_quic_socket_context_on_sweep(ctx, [](us_quic_socket_context_t *ctx) {
            Http3ContextData *cd = (Http3ContextData *) us_quic_socket_context_ext(ctx);
            const uint32_t tick = cd->loop->data.sweep_tick;
            for (Http3Response *res = cd->timeoutHead; res; res = cd->timeoutIterator) {
                Http3ResponseData *rd = res->getHttpResponseData();
                cd->timeoutIterator = rd->timeoutNext;
                if (tick < rd->timeoutTick) continue;
                auto onTimeout = rd->onTimeout;
                void *userData = rd->userData;
                /* With no header block, nothing of the request was processed, and the client may send it again (RFC 9114 §4.1.1). */
                res->close(rd->state ? US_QUIC_H3_INTERNAL_ERROR : US_QUIC_H3_REQUEST_REJECTED);
                /* Last: a handler can let lsquic close the stream. */
                if (onTimeout) onTimeout(res, userData);
            }
        });

        us_quic_socket_context_on_released(ctx, [](us_quic_socket_context_t *ctx) {
            Http3ContextData *cd = (Http3ContextData *) us_quic_socket_context_ext(ctx);
            if (cd->onReleased) cd->onReleased(cd->onReleasedUser);
        });

        return Ptr((Http3Context *) ctx);
    }

    Http3ContextData *getContextData() {
        return (Http3ContextData *) us_quic_socket_context_ext((us_quic_socket_context_t *) this);
    }

    void onHttp(std::string_view method, std::string_view pattern,
                MoveOnlyFunction<void(Http3Response *, Http3Request *)> &&handler) {
        Http3ContextData *cd = getContextData();
        std::span<const std::string_view> methods = method == "*" ? std::span<const std::string_view>(cd->router.ANY_METHOD_TREES) : std::span<const std::string_view>(&method, 1);
        cd->router.add(methods, pattern, [handler = std::move(handler)](auto *router) mutable {
            /* Copy out: the handler may reload routes, replacing `router`
             * (and its user data) while we're inside it. */
            Http3Request *req = router->getUserData().httpRequest;
            Http3Response *res = router->getUserData().httpResponse;
            req->setYield(false);
            req->setParameters(router->getParameters());
            handler(res, req);
            return !req->getYield();
        }, method == "*" ? cd->router.LOW_PRIORITY : cd->router.MEDIUM_PRIORITY);
    }

    us_quic_udp_t *listen(const char *host, int port, int flags) {
        return us_quic_socket_context_listen((us_quic_socket_context_t *) this,
            host, port, flags, sizeof(Http3ResponseData));
    }

    void shutdown() { us_quic_socket_context_shutdown((us_quic_socket_context_t *) this); }

    bool addServerName(const char *hostname, us_bun_socket_context_options_t options) {
        return us_quic_socket_context_add_server_name((us_quic_socket_context_t *) this, hostname, options) == 0;
    }
};

}

#endif
