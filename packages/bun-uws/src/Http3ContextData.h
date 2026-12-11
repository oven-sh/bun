#ifndef UWS_H3CONTEXTDATA_H
#define UWS_H3CONTEXTDATA_H

#include "HttpRouter.h"

#include <chrono>
#include <vector>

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
    /* H3App::onReleased */
    void (*onReleased)(void *user) = nullptr;
    void *onReleasedUser = nullptr;

    /* The open streams that acceptTunnel() made tunnels. */
    std::vector<Http3Response *> tunnels;
    /* How many of them have tunnelDeadlineArmed, and when a pass looks at the deadlines next. */
    unsigned tunnelDeadlines = 0;
    std::chrono::steady_clock::time_point nextTunnelTick;
    /* Streams with readRequested. */
    std::vector<Http3Response *> readRequests;
};

}

#endif
