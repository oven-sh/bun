//! Listening, routes and stopping.

use core::cell::{Cell, RefCell};
use core::ffi::c_void;
use std::rc::Rc;

use bun_core::{Utf8Bytes, ZBox, ip_address};
use bun_http::{Headers, Method};
use bun_ptr::RefPtr;
use bun_uws::{AnyResponse, WebSocketBehavior};
use bun_uws_sys::app::{Address, App, AppBuilder};
use bun_uws_sys::router::{Routes, clear_routes, with_router};
use bun_uws_sys::web_socket::{WebSocketUpgradeContext, WebSockets};
use bun_uws_sys::{ListenSocket, OwnedListenSocket, Request, SslCtx};

use super::calls::{Call, Lent, fields_in};
use super::exchange::Exchange;
use super::peer::PeerHandler;
use super::{DONE, Event, Id, Outcome, STATE, emit, exchange, file};
use crate::server::{DirectoryRoute, FileRoute, StaticRoute};
use crate::webcore::blob::store::{Store, StoreExt as _};
use crate::webcore::node_types::{PathLike, PathOrFileDescriptor};
use crate::webcore::{AnyBlob, Blob};

unsafe extern "C" {
    fn Bun__StaticTier__tlsContext(id: u64) -> *const SslCtx;
    safe fn Bun__StaticTier__noteMove(listener: &ListenSocket) -> FormerListener;
}

/// A listening socket that a server of the engine has taken over.
#[derive(Clone, Copy)]
#[repr(C)]
struct FormerListener {
    /// Of the connections that it has accepted here.
    group: *const c_void,
    inode: u64,
}

enum AnyApp {
    Plain(App<false>),
    Secure(App<true>),
}

macro_rules! with_app {
    ($server:expr, |$app:ident| $body:expr) => {
        match &$server.app {
            AnyApp::Plain($app) => $body,
            AnyApp::Secure($app) => $body,
        }
    };
}

pub(super) struct Server {
    pub(super) id: Id,
    listener: RefCell<Option<OwnedListenSocket>>,
    former_listener: Cell<Option<FormerListener>>,
    app: AnyApp,
    /// The app points to these.
    routes: RefCell<Vec<Route>>,
    /// They replace the others all at once.
    next_routes: RefCell<Vec<Route>>,
    /// Those of earlier routes that were still being sent.
    retired: RefCell<Vec<RefPtr<StaticRoute>>>,
    behavior: Cell<WebSocketBehavior>,
    pub(super) warns_of_timeout: bool,
    /// Those of HTTP and those of WebSockets.
    pub(super) connections: Cell<usize>,
    pub(super) exchanges: Cell<usize>,
    /// The latest Host header that was valid and canonical.
    pub(super) usual_host: RefCell<Vec<u8>>,
}

struct Route {
    server: Id,
    method: Option<Method>,
    path: Vec<u8>,
    target: Target,
}

#[derive(Clone, Copy)]
pub(super) struct Handler {
    /// Which one it is to JavaScript.
    pub(super) key: f64,
    pub(super) parameters: u16,
}

enum Target {
    Requests(Option<Handler>),
    Upgrades(Option<Handler>),
    /// With whether it also answers HEAD.
    Content(Content, bool),
    /// "/bun:info", with whether every client is on this machine.
    Info(bool),
}

#[derive(Clone)]
enum Content {
    Bytes(RefPtr<StaticRoute>),
    File(Rc<FileRoute>),
    Directory(RefPtr<DirectoryRoute>),
}

/// A response has a reference to one of these for as long as it is being sent.
fn bytes_of(routes: &[Route]) -> impl Iterator<Item = &RefPtr<StaticRoute>> {
    routes.iter().filter_map(|route| match &route.target {
        Target::Content(Content::Bytes(bytes), _) => Some(bytes),
        _ => None,
    })
}

impl Server {
    pub(super) fn web_sockets(&self) -> &WebSockets {
        with_app!(self, |app| app.web_sockets())
    }

    fn retire(&self, routes: Vec<Route>) {
        let mut retired = self.retired.borrow_mut();
        retired.extend(bytes_of(&routes).cloned());
        drop(routes);
        retired.retain(|it| it.extra_refs() > 0);
    }

    fn count_connection(&self, _: *mut bun_uws_sys::us_socket_t, change: i32) {
        match change {
            2 => self.connections.update(|count| count + 1),
            -2 => {
                self.connections.update(|count| count.saturating_sub(1));
                self.retire(Vec::new());
            }
            _ => {}
        }
    }
}

fn with_context<R>(id: u64, f: impl FnOnce(&SslCtx) -> R) -> Option<R> {
    // SAFETY: only JavaScript frees a context, and none runs meanwhile.
    unsafe { Bun__StaticTier__tlsContext(id).as_ref() }.map(f)
}

pub(super) fn create(call: &mut Call<'_>) -> Outcome {
    let app = match call.count() {
        0 => AnyApp::Plain(AppBuilder::new(None).build()),
        id => AnyApp::Secure(with_context(id, |context| {
            AppBuilder::new(Some(context)).build()
        })?),
    };
    let (idle_timeout, max_body_size) = (call.number() as u8, call.count());
    let server = Rc::new(Server {
        id: Id::next(),
        listener: RefCell::default(),
        former_listener: Cell::new(None),
        app,
        routes: RefCell::default(),
        next_routes: RefCell::default(),
        behavior: Cell::default(),
        warns_of_timeout: call.flag(),
        connections: Cell::new(0),
        exchanges: Cell::new(0),
        retired: RefCell::default(),
        usual_host: RefCell::default(),
    });
    with_app!(server, |app| {
        // SAFETY: the server does not move, and "free" closes every connection before it drops.
        unsafe { app.filter(&*server, Server::count_connection) };
        app.set_idle_timeout(idle_timeout);
        app.set_max_request_body_size(max_body_size);
    });
    STATE.servers.add(server.id, &server);
    Some(server.id.0 as f64)
}

pub(super) fn add_name(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    let AnyApp::Secure(app) = &server.app else {
        return None;
    };
    let name = std::ffi::CString::new(call.utf8()).ok()?;
    with_context(call.count(), |context| {
        app.add_server_name(
            &name,
            &bun_boringssl_sys::OwnedSslCtx::retain(context),
            call.flag(),
        )
    })?;
    DONE
}

/// Returns nothing if the host name is no good, and otherwise the descriptor or a negative errno.
pub(super) fn listen(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    let (path, host, port) = (call.utf8(), call.utf8(), call.number() as u16);
    let bare = ZBox::from_bytes(ip_address::strip_ipv6_brackets(&host));
    if !host.is_empty() && !bun_dns::is_valid_hostname(bare.as_bytes()) {
        return None;
    }
    let address = match path.is_empty() {
        true => Address::Tcp {
            port,
            host: (!host.is_empty()).then(|| bare.as_zstr().into()),
        },
        false => Address::Unix(&path),
    };
    let sharing = match call.flag() {
        true => bun_uws_sys::LIBUS_LISTEN_REUSE_PORT | bun_uws_sys::LIBUS_LISTEN_REUSE_ADDR,
        false => bun_uws_sys::LIBUS_LISTEN_EXCLUSIVE_PORT,
    };
    let options = sharing
        | if call.flag() {
            bun_uws_sys::LIBUS_SOCKET_IPV6_ONLY
        } else {
            0
        };
    // SAFETY: "stop" and "free" drop the listener before they close the app.
    match with_app!(server, |app| unsafe { app.listen(address, options) }) {
        Ok(listener) => {
            let fd = listener.fd().native();
            server.listener.replace(Some(listener));
            Some(fd.into())
        }
        Err(failure) if failure.dns_error == 0 && failure.error > 0 => {
            Some((-failure.error).into())
        }
        Err(_) => None,
    }
}

/// Gives the text of an IP address.
pub(super) fn give_address(call: &Call<'_>, bytes: &[u8]) -> Outcome {
    let ip = match bytes.as_array::<4>() {
        Some(&v4) => core::net::IpAddr::from(v4),
        None => (*bytes.as_array::<16>()?).into(),
    };
    let mut room = [0; 512];
    call.give(Lent::latin1(
        bun_core::fmt::format_ip(&core::net::SocketAddr::new(ip, 0), &mut room).ok()?,
    ));
    DONE
}

/// Gives the address and the port.
pub(super) fn address(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    let listener = server.listener.borrow();
    let listener = listener.as_ref()?;
    let port = listener.get_local_port()?;
    give_address(call, listener.get_local_address(&mut [0; 64]).ok()?)?;
    call.give(Lent::number(port));
    DONE
}

/// Offers the listening socket to a server that the engine is about to start, or ends the offer.
pub(super) fn lend(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    let listener = server.listener.borrow();
    let listener = listener.as_ref().filter(|_| call.flag());
    let socket = listener.map(|it| (it.fd(), it.get_local_port()));
    STATE.lent_socket.set(socket);
    DONE
}

/// The socket that is offered for this address, if any. To bind it again would lose the clients that wait.
pub(in crate::server) fn lent_socket(address: Address<'_>) -> Option<Address<'_>> {
    let (fd, lent_port) = STATE.lent_socket.get()?;
    let port = match address {
        Address::Tcp { port, .. } => Some(port),
        Address::Unix(_) => None,
        Address::Fd(_) => return None,
    };
    if port != lent_port {
        return None;
    }
    Some(Address::Fd(bun_sys::dup_at_least(fd, 3).ok()?.native()))
}

pub(super) fn stop(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    let (closes_all, has_successor, path) = (call.flag(), call.flag(), call.utf8());
    let listener = server.listener.take();
    let was_listening = listener.is_some();
    let moved = listener.filter(|_| has_successor);
    let former = moved.map(|it| Bun__StaticTier__noteMove(&it));
    server.former_listener.set(former);
    if was_listening {
        STATE.stopping.borrow_mut().push(Rc::clone(&server));
        if path.first().is_some_and(|&first| first != 0) {
            // As in the engine, the server stops even if its socket file cannot be removed.
            #[cfg_attr(mordant, allow(result_let_go))]
            let _ = bun_sys::unlink(ZBox::from_bytes(&*path).as_zstr());
        }
    }
    if closes_all {
        with_app!(server, |app| app.close());
    } else if !has_successor {
        with_app!(server, |app| app.close_idle_connections(true));
    }
    DONE
}

/// Only those count that still have connections.
pub(super) fn has_any_moved() -> bool {
    let stopping = STATE.stopping.borrow();
    stopping.iter().any(|it| it.former_listener.get().is_some())
}

/// Returns its inode, or 0 if the connections of this group stay here.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__formerListener(group: *const c_void) -> u64 {
    let stopping = STATE.stopping.borrow();
    let mut all = stopping.iter().filter_map(|it| it.former_listener.get());
    all.find(|it| it.group == group).map_or(0, |it| it.inode)
}

pub(super) fn announce_drained() {
    let next = || {
        let mut stopping = STATE.stopping.borrow_mut();
        let is_drained = |it: &Rc<Server>| it.connections.get() == 0 && it.exchanges.get() == 0;
        stopping
            .iter()
            .position(is_drained)
            .map(|index| stopping.remove(index))
    };
    while let Some(server) = next() {
        emit(Event::Drained, server.id, &[]);
    }
}

pub(super) fn close_idle(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    Some(with_app!(server, |app| app.close_idle_connections(false)) as f64)
}

pub(super) fn pending_requests(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    let (routes, retired) = (server.routes.borrow(), server.retired.borrow());
    let of_routes: usize = bytes_of(&routes)
        .chain(retired.iter())
        .map(|it| it.extra_refs())
        .sum();
    Some((server.exchanges.get() + of_routes) as f64)
}

pub(super) fn free(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.remove(Id(call.count()))?;
    drop(server.listener.take());
    // The socket of a closed WebSocket may still wait for the other side.
    with_app!(server, |app| app.close());
    DONE
}

/// It takes effect with the next routes.
pub(super) fn web_sockets(call: &mut Call<'_>) -> Outcome {
    STATE
        .servers
        .named_by(call)?
        .behavior
        .set(WebSocketBehavior {
            compression: call.number() as i32,
            max_payload_length: call.number() as u32,
            idle_timeout: call.number() as u16,
            max_backpressure: call.number() as u32,
            close_on_backpressure_limit: call.flag(),
            send_pings_automatically: call.flag(),
            ..Default::default()
        });
    DONE
}

// Routes. Each function takes the server, the method or "" for any, and the path.

fn add_route<'a>(
    call: &mut Call<'a>,
    target: impl FnOnce(&mut Call<'a>) -> Option<Target>,
) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    server.next_routes.borrow_mut().push(Route {
        server: server.id,
        method: Method::which(&call.latin1()),
        path: call.utf8().into_owned(),
        target: target(call)?,
    });
    DONE
}

/// The key 0 refuses the request.
pub(super) fn handler_route(call: &mut Call<'_>) -> Outcome {
    add_route(call, |call| {
        let (key, parameters) = (call.number(), call.number() as u16);
        let handler = (key != 0.0).then_some(Handler { key, parameters });
        Some(if call.flag() {
            Target::Upgrades(handler)
        } else {
            Target::Requests(handler)
        })
    })
}

pub(super) fn info_route(call: &mut Call<'_>) -> Outcome {
    add_route(call, |call| Some(Target::Info(call.flag())))
}

fn send_info(request: &Request, response: AnyResponse, is_local: bool) {
    use crate::server::server_body::BunInfo;
    use bun_removable_features::{Feature, is_removed};
    let is_from_loopback = || {
        crate::bake::is_allowed_host_header(
            request,
            None,
            &crate::server::server_config::AllowedHosts::BuiltIn,
        ) && response
            .get_remote_socket_info()
            .is_some_and(|address| address.is_loopback())
    };
    if is_removed(Feature::BunInfo) || !(is_local || is_from_loopback()) {
        return request.set_yield(true);
    }
    let platform = bun_analytics::generate_header::generate_platform::for_os();
    let [os, arch, version] = [
        BunInfo::os_tag_name(platform.os),
        BunInfo::arch_tag_name(bun_core::Environment::ARCH),
        platform.version,
    ]
    .map(bstr::BStr::new);
    // Bun's printer of JSON does not run on the tier's stack.
    let json = format!(
        "{{\n  \"bun_version\": {:?},\n  \"platform\": {{\n    \"os\": {os:?},\n    \"arch\": {arch:?},\n    \"version\": {version:?}\n  }}\n}}",
        bun_core::Global::package_json_version
    );
    response.write_status(b"200 OK");
    response.write_header(b"Content-Type", b"application/json;charset=utf-8");
    response.write_header(b"Cache-Control", b"public, max-age=3600");
    response.write_header_int(b"Age", 0);
    response.end(json.as_bytes(), false);
}

fn headers_of(lines: &[u8]) -> Headers {
    let mut headers = Headers::default();
    fields_in(lines).for_each(|(name, value)| headers.append(name, value));
    headers
}

pub(super) fn bytes_route(call: &mut Call<'_>) -> Outcome {
    add_route(call, |call| {
        let (answers_head, status) = (call.flag(), call.number() as u16);
        let (mut headers, bytes) = (headers_of(&call.latin1()), call.utf8().into_owned());
        if headers.get(b"etag").is_none() && !bytes.is_empty() {
            bun_http_types::ETag::append_to_headers(&bytes, &mut headers);
        }
        let route = StaticRoute::new(AnyBlob::InternalBlob(bytes.into()), headers, None, status);
        Some(Target::Content(
            Content::Bytes(RefPtr::new(route)),
            answers_head,
        ))
    })
}

pub(super) fn file_route(call: &mut Call<'_>) -> Outcome {
    add_route(call, |call| {
        let (answers_head, status) = (call.flag(), call.number() as u16);
        let headers = headers_of(&call.latin1());
        let path = PathLike::Utf8(Utf8Bytes::Owned(call.utf8().into_owned()));
        let blob =
            Blob::init_with_store(Store::init_file(PathOrFileDescriptor::Path(path), None).ok()?);
        blob.is_file_slice.set(call.flag());
        blob.offset.set(call.count());
        blob.size
            .set(call.count().min(crate::webcore::blob::MAX_SIZE));
        let route = FileRoute::new(blob, headers, None, status);
        Some(Target::Content(Content::File(Rc::new(route)), answers_head))
    })
}

pub(super) fn directory_route(call: &mut Call<'_>) -> Outcome {
    add_route(call, |call| {
        let answers_head = call.flag();
        let route = DirectoryRoute::create(&call.utf8(), &call.utf8(), call.flag()).ok()?;
        Some(Target::Content(Content::Directory(route), answers_head))
    })
}

/// Replaces the routes by those that have been added since, or forgets those.
pub(super) fn use_routes(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    let routes = server.next_routes.take();
    if call.flag() {
        // SAFETY: the server keeps the routes, whose buffer does not move, until the next call has cleared them.
        with_app!(server, |app| unsafe { register(app, &routes) });
        server.retire(server.routes.replace(routes));
    }
    DONE
}

/// # Safety
/// The routes live until the app has others or is gone.
unsafe fn register<const SSL: bool>(app: &App<SSL>, routes: &[Route]) {
    // SAFETY: nothing else has a router of the app, and "on_request" does not use its route once JavaScript has run.
    unsafe {
        clear_routes(app);
        with_router(app, |_, router| {
            for route in routes {
                let data = core::ptr::from_ref(route).cast_mut();
                let add = |method| {
                    router.route_raw(method, &route.path, data, |route, request, response| {
                        on_request(route, request, response.into(), None)
                    })
                };
                match route.target {
                    Target::Upgrades(_) => {
                        let server = STATE
                            .servers
                            .get(route.server)
                            .expect("it has these routes");
                        let router = router.for_web_sockets::<PeerHandler>(
                            server.behavior.get(),
                            server.id.as_pointer(),
                        );
                        router.route_raw(
                            None,
                            &route.path,
                            data,
                            |route, request, (response, context)| {
                                on_request(route, request, response.into(), Some(context))
                            },
                        );
                    }
                    Target::Content(_, true) => {
                        add(Some(Method::HEAD));
                        add(route.method);
                    }
                    Target::Content(_, false) | Target::Requests(_) | Target::Info(_) => {
                        add(route.method)
                    }
                }
            }
        });
    }
}

/// # Safety
/// The route is one that the app has now. A reload frees it.
unsafe fn on_request(
    route: *const Route,
    request: &Request,
    response: AnyResponse,
    upgrade: Option<&WebSocketUpgradeContext>,
) {
    // SAFETY: the contract of the function. It is not used once JavaScript has run.
    let route = unsafe { &*route };
    let Some(server) = STATE.servers.get(route.server) else {
        return response.force_close();
    };
    let method = Method::which(request.method());
    let content = match &route.target {
        &Target::Requests(Some(handler)) | &Target::Upgrades(Some(handler)) => {
            return exchange::dispatch(server, handler, method, request, response, upgrade);
        }
        Target::Requests(None) => {
            response.write_status(b"404 Not Found");
            return response.end(b"", false);
        }
        Target::Upgrades(None) => {
            response.write_status(b"403 Forbidden");
            return response.end_without_body(true);
        }
        &Target::Info(is_local) => return send_info(request, response, is_local),
        Target::Content(content, _) => content.clone(),
    };
    let method = method.unwrap_or(Method::GET);
    let body = match content {
        Content::Bytes(route) => return route.on_request(request.into(), response),
        Content::File(route) => route.write_head(request.into(), response, method),
        Content::Directory(route) => route.write_head(request.into(), response, method),
    };
    if let Some(body) = body {
        let exchange = Exchange::new(server, response);
        let opened = body.fd.into_file().expect("a route opens its file");
        file::start(&exchange, opened, body.offset, body.length, u64::MAX);
    }
}
