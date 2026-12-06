#pragma once

#ifndef LIBUWS_CAPI_HEADER
#define LIBUWS_CAPI_HEADER

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifndef STRING_POINTER
#define STRING_POINTER
typedef struct StringPointer {
    uint32_t off;
    uint32_t len;
} StringPointer;
#endif

#ifdef __cplusplus
extern "C" {
#endif

struct uws_app_s;
struct uws_req_s;
struct uws_res_s;
typedef struct uws_app_s uws_app_t;
typedef struct uws_req_s uws_req_t;
typedef struct uws_res_s uws_res_t;

/* Layout-compatible with AnyApp in App.rs. */
typedef struct {
    bool ssl;
    uws_app_t* app;
} uws_any_app_t;

typedef void (*uws_websocket_upgrade_handler)(void*, uws_res_t* response,
    uws_req_t* request,
    const void* context);

typedef void (*uws_method_handler)(uws_res_t* response, uws_req_t* request,
    void* user_data);
typedef void (*uws_filter_handler)(uws_res_t* response, int, void* user_data);

struct us_loop_t* uws_get_loop();

#ifdef __cplusplus
}

#include <string_view>
#include <utility>

/* Mirrors RouteKind in Router.rs. */
enum class uws_route_kind_t : uint8_t {
    Get,
    Post,
    Put,
    Delete,
    Patch,
    Head,
    Options,
    Connect,
    Trace,
    Any,
};

template<typename App, typename Handler>
static inline void uws_add_route(App* app, uws_route_kind_t kind, std::string_view pattern, Handler&& handler)
{
    switch (kind) {
    case uws_route_kind_t::Get:
        return (void)app->get(pattern, std::move(handler));
    case uws_route_kind_t::Post:
        return (void)app->post(pattern, std::move(handler));
    case uws_route_kind_t::Put:
        return (void)app->put(pattern, std::move(handler));
    case uws_route_kind_t::Delete:
        return (void)app->del(pattern, std::move(handler));
    case uws_route_kind_t::Patch:
        return (void)app->patch(pattern, std::move(handler));
    case uws_route_kind_t::Head:
        return (void)app->head(pattern, std::move(handler));
    case uws_route_kind_t::Options:
        return (void)app->options(pattern, std::move(handler));
    case uws_route_kind_t::Connect:
        return (void)app->connect(pattern, std::move(handler));
    case uws_route_kind_t::Trace:
        return (void)app->trace(pattern, std::move(handler));
    case uws_route_kind_t::Any:
        return (void)app->any(pattern, std::move(handler));
    }
}
#endif

#endif
