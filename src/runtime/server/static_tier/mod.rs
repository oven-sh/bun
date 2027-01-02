//! The native half of Bun.serve in a program of packages/bun-static, which needs no VM. The other half is "runtime/system/serve.js" there.
//!
//! The servers run on a loop of their own, which never waits: the event loop of the program finds its events.
//! JavaScript knows a server, an exchange or a peer by a number that is never used again, so a stale one does nothing.
//! Almost any call into uWebSockets can run JavaScript, which can call any of these functions. No borrow may last across one.

mod calls;
mod exchange;
mod file;
mod peer;
mod server;
mod text;
mod upload;

use core::cell::{Cell, RefCell};
use core::ffi::c_void;
use core::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::collections::BTreeMap;
use std::rc::Rc;

use bun_removable_features::{Feature, is_removed, removable_body_behind_value};
use bun_sys::FdExt as _;
use bun_uws_sys::{Loop, SocketKind};

use calls::{Call, Lent};
pub(super) use server::lent_socket;

unsafe extern "C" {
    fn uws_exchange_loop(other: *const Loop) -> *const Loop;
    fn uws_listen_socket_ask_filter(listener: *mut c_void);
    fn uws_loop_has_corked_socket(of: &Loop) -> bool;
    safe fn us_loop_next_tick_ns(of: &Loop) -> i64;
    safe fn Bun__StaticTier__lodge(own: &Loop, fd: i32) -> bool;
    fn Bun__StaticTier__runLodger(own: &Loop, other: *const Loop);
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Id(u64);

impl Id {
    fn next() -> Self {
        STATE.ids.update(|ids| ids + 1);
        Self(STATE.ids.get())
    }

    /// The user data for uWebSockets, which cannot dangle.
    fn as_pointer(self) -> *mut c_void {
        core::ptr::without_provenance_mut(self.0 as usize)
    }

    fn of_pointer<T>(pointer: *mut T) -> Self {
        Self(pointer.addr() as u64)
    }
}

struct Table<T>(RefCell<BTreeMap<Id, Rc<T>>>);

impl<T> Table<T> {
    const fn new() -> Self {
        Self(RefCell::new(BTreeMap::new()))
    }

    fn add(&self, id: Id, value: &Rc<T>) {
        self.0.borrow_mut().insert(id, Rc::clone(value));
    }

    fn get(&self, id: Id) -> Option<Rc<T>> {
        self.0.borrow().get(&id).cloned()
    }

    /// The one that the next argument names.
    fn named_by(&self, call: &mut Call<'_>) -> Option<Rc<T>> {
        self.get(Id(call.count()))
    }

    fn remove(&self, id: Id) -> Option<Rc<T>> {
        self.0.borrow_mut().remove(&id)
    }
}

struct State {
    /// The loop that "Loop::get" does not return now: ours while JavaScript runs, and the engine's or null inside these functions.
    other_loop: Cell<*const Loop>,
    timer: Cell<i32>,
    timer_due: Cell<i64>,
    /// How many of these functions are on the stack.
    depth: Cell<u32>,
    /// Subscribers get their messages with the next tick.
    has_published: Cell<bool>,
    second_of_date: Cell<libc::time_t>,
    ids: Cell<u64>,
    servers: Table<server::Server>,
    /// Those that do not listen any more, until their last connection has closed.
    stopping: RefCell<Vec<Rc<server::Server>>>,
    /// See "lend". It has a port unless it is a Unix socket.
    lent_socket: Cell<Option<(bun_sys::Fd, Option<u16>)>>,
    exchanges: Table<exchange::Exchange>,
    /// None is empty. A complete one outlasts its exchange.
    uploads: Table<upload::Upload>,
    peers: Table<peer::Peer>,
}

/// Only that of the main thread is ever used.
#[thread_local]
static STATE: State = State {
    other_loop: Cell::new(core::ptr::null()),
    timer: Cell::new(-1),
    timer_due: Cell::new(i64::MAX),
    depth: Cell::new(0),
    has_published: Cell::new(false),
    second_of_date: Cell::new(0),
    ids: Cell::new(0),
    servers: Table::new(),
    stopping: RefCell::new(Vec::new()),
    lent_socket: Cell::new(None),
    exchanges: Table::new(),
    uploads: Table::new(),
    peers: Table::new(),
};

fn swap_loops() {
    // SAFETY: both are loops of uWebSockets on this thread, or null. Each call has a second one that undoes it.
    STATE
        .other_loop
        .set(unsafe { uws_exchange_loop(STATE.other_loop.get()) });
}

/// The same as in "serving.js".
#[derive(Clone, Copy)]
enum Event {
    Request,
    Drained,
    Date,
    Data,
    Writable,
    Ended,
    Aborted,
    Timeout,
    Watch,
    Open,
    Message,
    Ping,
    Pong,
    Close,
    Corked,
}

/// Returns whether JavaScript has handled it, which only a full stack prevents.
fn emit(event: Event, target: Id, details: &[Lent<'_>]) -> bool {
    !offer(event, target, details, false).is_nan()
}

/// Returns the same as [`calls::call_back`].
fn offer(event: Event, target: Id, details: &[Lent<'_>], may_refuse: bool) -> f64 {
    let mut values = [Lent::number(event as u8); 10];
    values[1] = Lent::number(target.0 as f64);
    values[2..][..details.len()].copy_from_slice(details);
    swap_loops();
    let result = calls::call_back(&values[..2 + details.len()], may_refuse);
    swap_loops();
    result
}

/// The tier's `Date.parse`, for a conditional request.
pub(crate) fn parse_date(text: &[u8]) -> f64 {
    // Bun's own server refers to this function, also in an executable without the tier.
    removable_body_behind_value!(StaticTier, {
        let event = Lent::number(Event::Date as u8);
        calls::call_back(&[event, Lent::number(0), Lent::utf8(text)], false)
    })
}

static IS_HELD: AtomicBool = AtomicBool::new(true);

pub(super) fn answer_is_held(is_held: bool) {
    IS_HELD.store(is_held, Relaxed);
}

/// Whether a listening socket of the engine keeps its loop alive.
///
/// # Safety
/// The socket is open and belongs to this thread. The kind is that of its clients, and the owner that of their group.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticTier__isHeld(
    listener: *mut c_void,
    kind: SocketKind,
    owner: *const c_void,
) -> bool {
    match kind {
        SocketKind::BunListenerTcp | SocketKind::BunListenerTls => {
            // SAFETY: such a group is a field of its owner.
            let owner = unsafe { &*owner.cast::<crate::socket::Listener>() };
            owner.poll_ref.is_active()
        }
        SocketKind::UwsHttp | SocketKind::UwsHttpTls => {
            // SAFETY: it is one of uWebSockets, and its filter runs no JavaScript for this.
            unsafe { uws_listen_socket_ask_filter(listener) };
            IS_HELD.load(Relaxed)
        }
        _ => true,
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__isOfHttpServer(kind: SocketKind) -> bool {
    matches!(
        kind,
        SocketKind::UwsHttp | SocketKind::UwsHttpTls | SocketKind::UwsWs | SocketKind::UwsWsTls
    )
}

/// None is for a handle that is gone. JavaScript gets NaN.
type Outcome = Option<f64>;
const DONE: Outcome = Some(0.0);

fn on_own_loop(function: fn(&mut Call<'_>) -> Outcome, call: &mut Call<'_>) -> Outcome {
    if STATE.timer.get() < 0 {
        return None;
    }
    swap_loops();
    // All of the time would pass for an address of the static heap, and may get into a frame.
    // SAFETY: it accepts null.
    let second = unsafe { libc::time(core::ptr::null_mut()) } & 0xfff_ffff;
    if STATE.second_of_date.replace(second) != second {
        Loop::get().expire_date_header();
    }
    STATE.depth.update(|depth| depth + 1);
    let outcome = function(call);
    if STATE.depth.get() == 1 {
        server::announce_drained();
        schedule_tick();
    }
    STATE.depth.update(|depth| depth - 1);
    swap_loops();
    outcome
}

fn schedule_tick() {
    let own = Loop::get();
    // SAFETY: it is a loop of uWebSockets.
    let has_output = STATE.has_published.get() || unsafe { uws_loop_has_corked_socket(own) };
    let due = if has_output {
        0
    } else {
        us_loop_next_tick_ns(own)
    };
    if due < 0 || due >= STATE.timer_due.get() {
        return;
    }
    STATE.timer_due.set(due);
    let setting = libc::itimerspec {
        it_interval: libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        },
        // Zero would turn it off.
        it_value: libc::timespec {
            tv_sec: due / 1_000_000_000,
            tv_nsec: (due % 1_000_000_000) | 1,
        },
    };
    // SAFETY: it only reads the setting.
    unsafe {
        libc::timerfd_settime(
            STATE.timer.get(),
            libc::TFD_TIMER_ABSTIME,
            &raw const setting,
            core::ptr::null_mut(),
        )
    };
}

/// A program that has closed one of the three would print to what takes its place.
fn fill_closed_stdio() -> Option<std::os::fd::OwnedFd> {
    // SAFETY: it takes no pointer.
    let fd = unsafe { libc::eventfd(0, libc::EFD_CLOEXEC) };
    // SAFETY: nothing else owns the new descriptor.
    let owned = (fd >= 0).then(|| unsafe { std::os::fd::FromRawFd::from_raw_fd(fd) });
    owned.filter(|_| fd <= libc::STDERR_FILENO)
}

/// Returns the descriptor of a timer, which also gets the events of the sockets. Either asks for a tick.
fn start_loop(_: &mut Call<'_>) -> Outcome {
    if is_removed(Feature::Serve) {
        return None;
    }
    let _placeholders: Vec<_> = core::iter::from_fn(fill_closed_stdio).collect();
    // SAFETY: it takes no pointer.
    let timer = unsafe {
        libc::timerfd_create(
            libc::CLOCK_MONOTONIC,
            libc::TFD_CLOEXEC | libc::TFD_NONBLOCK,
        )
    };
    if timer < 0 {
        return None;
    }
    swap_loops();
    let has_loop = Loop::try_get().is_ok_and(|own| Bun__StaticTier__lodge(own, timer));
    swap_loops();
    if !has_loop {
        bun_sys::Fd::from_native(timer).close();
        return None;
    }
    STATE.timer.set(timer);
    Some(timer.into())
}

fn tick(call: &mut Call<'_>) -> Outcome {
    if call.flag() {
        // This only clears the count of expirations, if there is one.
        #[cfg_attr(mordant, allow(result_let_go))]
        let _ = bun_sys::read(bun_sys::Fd::from_native(STATE.timer.get()), &mut [0; 8]);
        STATE.timer_due.set(i64::MAX);
    }
    // A function that this one is nested in may be using a connection.
    let other = match STATE.depth.get() == 1 && server::has_any_moved() {
        true => STATE.other_loop.get(),
        false => core::ptr::null(),
    };
    // SAFETY: it is the engine's loop or null.
    unsafe { Bun__StaticTier__runLodger(Loop::get(), other) };
    STATE.has_published.set(false);
    DONE
}

fn flush(_: &mut Call<'_>) -> Outcome {
    Loop::get().flush_pending_writes();
    DONE
}

macro_rules! natives {
    (|$function:ident, $call:ident| $body:expr; $($name:literal => $path:path,)*) => {$(
        const _: () = {
            #[unsafe(export_name = concat!("Bun__StaticServer__", $name))]
            unsafe extern "C" fn native(arguments: *const Lent<'_>, count: usize, results: *mut c_void) -> f64 {
                // SAFETY: only "callRust" calls this.
                let ($function, $call) = ($path, &mut unsafe { Call::new(arguments, count, results) });
                $body.unwrap_or(f64::NAN)
            }
        };
    )*};
}

natives! {
    |function, call| function(call);
    "serverLoop" => start_loop,
    "serverVariable" => text::variable,
    "serverField" => text::field,
    "decodeComponent" => text::decode_component,
    "serverSocketURL" => text::socket_url,
    "cookieDate" => text::cookie_date,
}

// These are only called once "serverLoop" has succeeded.
natives! {
    |function, call| on_own_loop(function, call);
    "serverTick" => tick,
    "serverFlush" => flush,
    "serverNew" => server::create,
    "serverAddName" => server::add_name,
    "serverListen" => server::listen,
    "serverAddress" => server::address,
    "serverLend" => server::lend,
    "serverStop" => server::stop,
    "serverCloseIdle" => server::close_idle,
    "serverPendingRequests" => server::pending_requests,
    "serverFree" => server::free,
    "serverWebSockets" => server::web_sockets,
    "serverInfoRoute" => server::info_route,
    "serverHandlerRoute" => server::handler_route,
    "serverBytesRoute" => server::bytes_route,
    "serverFileRoute" => server::file_route,
    "serverDirectoryRoute" => server::directory_route,
    "serverUseRoutes" => server::use_routes,
    "serverRange" => file::range,
    "serverPublish" => peer::publish,
    "serverSubscribers" => peer::subscribers,
    "serverWelcomePage" => text::welcome_page,
    "serverErrorPage" => text::error_page,
    "exchangeAnswer" => exchange::answer,
    "exchangeGoOn" => exchange::go_on,
    "exchangeKeep" => exchange::keep,
    "exchangeWrite" => exchange::write,
    "exchangeFlush" => exchange::flush,
    "exchangeEnd" => exchange::end,
    "exchangeClose" => exchange::close,
    "exchangeDemand" => exchange::demand,
    "exchangeTimeout" => exchange::timeout,
    "exchangeAddress" => exchange::address,
    "exchangeOpen" => file::open,
    "exchangeSendFile" => file::send_more,
    "uploadSize" => upload::size,
    "uploadTake" => upload::take,
    "uploadFree" => upload::free,
    "exchangeCanUpgrade" => peer::can_upgrade,
    "exchangeUpgrade" => peer::upgrade,
    "peerSend" => peer::send,
    "peerEnd" => peer::end,
    "peerClose" => peer::close,
    "peerCork" => peer::cork,
    "peerPause" => peer::pause,
    "peerIsPaused" => peer::is_paused,
    "peerBuffered" => peer::buffered,
    "peerAddress" => peer::address,
    "peerSubscribe" => peer::subscribe,
    "peerUnsubscribe" => peer::unsubscribe,
    "peerIsSubscribed" => peer::is_subscribed,
    "peerSubscriptions" => peer::subscriptions,
}
