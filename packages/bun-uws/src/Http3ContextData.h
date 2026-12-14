#ifndef UWS_H3CONTEXTDATA_H
#define UWS_H3CONTEXTDATA_H

#include "HttpRouter.h"

namespace uWS {

struct Http3Response;
struct Http3Request;

struct Http3ContextData {
    struct RouterData {
        Http3Response *httpResponse;
        Http3Request *httpRequest;
    };
    HttpRouter<RouterData> router;
    uint64_t maxRequestBodySize = UINT64_MAX;
    struct us_loop_t *loop = nullptr;
    /* Seconds a request may go without progress, 0 for no limit. Http3Response::setTimeout() overrides it for one request. */
    uint8_t idleTimeout = 0;
    /* The streams with Http3ResponseData::inTimeoutList. Http3Context's on_sweep walks them after each timeout sweep of the loop. */
    Http3Response *timeoutHead = nullptr;
    /* Where that walk continues, so that a stream can leave the list under it. */
    Http3Response *timeoutIterator = nullptr;
    /* H3App::onReleased */
    void (*onReleased)(void *user) = nullptr;
    void *onReleasedUser = nullptr;
};

}

#endif
