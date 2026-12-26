//! `Bun.RedisClient` for the static tier, which has no VM. What `js_valkey.rs` does around the client is in
//! `packages/bun-static/runtime/system/redis-clients.js`, which gets here through `StaticRedis.h`.
//! Commands are answered in their order, so the promises stay there, and only their number is passed.

use core::cell::RefCell;

use bun_core::ffi::FfiSlice;
use bun_jsc::static_results::List;
use bun_valkey::client::{
    Acked, Attempt, Awaited, Client, Close, Config, Event, Input, Lost, Reason,
};
use bun_valkey::command::{Reply, maps_to_pairs};
use bun_valkey::listeners::{Name, Undo};
use bun_valkey::valkey_protocol::{RESPValue, RedisError};

const NONE: i32 = -1;
const REPLIES: [Reply; 5] = [
    Reply::Value,
    Reply::Bool,
    Reply::Binary,
    Reply::Page,
    Reply::Buffer,
];

struct Session {
    client: Client<()>,
    attempt: Option<Attempt>,
    /// Of the next command.
    arguments: Vec<Name>,
    lent: Lent,
    /// How much of the present read is left, unless the client has taken all of it.
    unread: Option<usize>,
}

/// The long strings of the latest event.
type Lent = RefCell<Vec<Box<[u8]>>>;

/// The list for an event.
struct Out<'a> {
    list: List,
    lent: &'a Lent,
}

impl core::ops::Deref for Out<'_> {
    type Target = List;

    fn deref(&self) -> &List {
        &self.list
    }
}

/// The last item of what a read gives.
#[derive(Clone, Copy)]
enum Happened {
    Ignored,
    Checkpoint,
    Resolved,
    Refused,
    Rejected,
    Connected,
    Message,
    Subscribed,
    Unsubscribed,
    Pushed,
    Unasked,
    Broken,
    Busy,
    NotRestored,
}

/// The last item of a list that stands for a value.
#[derive(Clone, Copy)]
enum Tag {
    List,
    Record,
    ServerError,
    BigInt,
    Error,
    BinaryKey,
}

fn close(out: &List, count: usize, tag: Tag) {
    out.number(tag as u8).group(count + 1);
}

/// As `valkey_error_to_js`.
fn add_error(out: &List, message: &[u8], error: RedisError) {
    let name = <&str>::from(error);
    out.text(name.as_bytes());
    if message.is_empty() {
        out.text(format!("Valkey error: {name}").as_bytes());
    } else if core::str::from_utf8(message).is_ok() {
        out.text(message);
    } else {
        out.text(bstr::BStr::new(message).to_string().as_bytes());
    }
    close(out, 2, Tag::Error);
}

fn add_string(out: &Out<'_>, bytes: Box<[u8]>, as_buffer: bool) {
    if bytes.len() >= 1 << 14 {
        // SAFETY: only a later call frees what is lent, and nothing reads it.
        unsafe { out.lend(out.lent.borrow_mut().push_mut(bytes), !as_buffer) };
    } else if as_buffer {
        out.bytes(&bytes);
    } else {
        out.text(&bytes);
    }
}

/// Gives back the memory of a long list on the way.
fn use_up<T>(items: Vec<T>, mut each: impl FnMut(usize, T)) {
    const STEP: usize = 2 << 20;
    let mut from = items.as_ptr().addr().next_multiple_of(STEP);
    let (mut rest, mut index) = (items.into_iter(), 0);
    while let Some(item) = rest.next() {
        each(index, item);
        index += 1;
        let next = rest.as_mut_slice().as_mut_ptr();
        if next.addr() >= from + STEP {
            // SAFETY: these pages only have items that have been moved out.
            unsafe { libc::madvise(next.with_addr(from).cast(), STEP, libc::MADV_DONTNEED) };
            from += STEP;
        }
    }
}

fn add_list(out: &Out<'_>, items: Vec<RESPValue>, reply_for: impl Fn(usize, &RESPValue) -> Reply) {
    let count = items.len();
    use_up(items, |index, item| {
        let reply = reply_for(index, &item);
        add_value(out, item, reply);
    });
    close(out, count, Tag::List);
}

/// As `reply_to_js`.
fn add_value(out: &Out<'_>, value: RESPValue, reply: Reply) {
    match value {
        RESPValue::SimpleString(it) => add_string(out, it, reply == Reply::Buffer),
        RESPValue::BulkString(Some(it)) | RESPValue::VerbatimString(it) => {
            add_string(out, it, reply.keeps_bytes());
        }
        RESPValue::Error(it) if !it.is_empty() && it.is_ascii() => {
            add_string(out, it, false);
            close(out, 1, Tag::ServerError);
        }
        RESPValue::Error(it) => add_error(out, &it, RedisError::ServerError),
        RESPValue::Integer(it) => _ = out.number(it as f64),
        RESPValue::Double(it) => _ = out.number(it),
        RESPValue::Null | RESPValue::BulkString(None) => _ = out.null(),
        RESPValue::Boolean(it) => _ = out.boolean(it),
        RESPValue::Array(items) if reply == Reply::Page => {
            add_list(out, items, |index, item| match (index, item) {
                (0, RESPValue::BulkString(_)) => Reply::Value,
                _ => Reply::Binary,
            });
        }
        RESPValue::Array(items) | RESPValue::Set(items) => add_list(out, items, |_, _| reply),
        RESPValue::Map(entries) => {
            let count = 2 * entries.len();
            use_up(entries, |_, entry| {
                add_value(out, entry.key, Reply::Value);
                add_value(out, entry.value, reply);
            });
            close(out, count, Tag::Record);
        }
        RESPValue::Push(push) => {
            out.text(b"type").text(&push.kind).text(b"data");
            add_value(out, RESPValue::Set(push.data), reply);
            close(out, 4, Tag::Record);
        }
        RESPValue::BigNumber(it) => {
            let digits = it.strip_prefix(b"-").unwrap_or(&it);
            let is_integer = !digits.is_empty() && digits.iter().all(u8::is_ascii_digit);
            add_string(out, it, reply == Reply::Buffer);
            if reply != Reply::Buffer && is_integer {
                close(out, 1, Tag::BigInt);
            }
        }
    }
}

fn add_result(out: &Out<'_>, mut value: RESPValue, reply: Reply) -> Happened {
    if !reply.refuses(&value) {
        add_value(out, value, reply);
        return Happened::Resolved;
    }
    maps_to_pairs(&mut value);
    add_value(out, value, reply);
    close(out, 1, Tag::BinaryKey);
    Happened::Refused
}

fn add_undo(out: &List, undo: &[Undo]) {
    for Undo { channel, listeners } in undo {
        out.text(channel)
            .number(listeners.start as f64)
            .number(listeners.end as f64);
    }
    out.group(3 * undo.len());
}

fn add_acked(out: &Out<'_>, acked: Acked<()>, for_channel: Happened) -> Happened {
    match acked {
        Acked::Nobody => Happened::Unasked,
        Acked::Channel(()) => for_channel,
        Acked::Raw((), push) => {
            add_value(out, push, Reply::Value);
            Happened::Pushed
        }
    }
}

fn add_event(out: &Out<'_>, event: Event<()>) -> Happened {
    match event {
        Event::Ignored => Happened::Ignored,
        Event::PatternMessage => Happened::Checkpoint,
        Event::Message(data) if data.len() < 2 => Happened::Checkpoint,
        Event::Message(data) => {
            (data.into_iter().take(2)).for_each(|it| add_value(out, it, Reply::Value));
            Happened::Message
        }
        Event::Connected(hello) => {
            add_value(out, hello, Reply::Value);
            Happened::Connected
        }
        Event::Resolved { value, reply, .. } => add_result(out, value, reply),
        Event::Executed { results, .. } => {
            let count = results.len();
            for (value, reply) in results {
                add_result(out, value, reply);
            }
            close(out, count, Tag::List);
            Happened::Resolved
        }
        Event::Rejected { message, undo, .. } => {
            add_error(out, &message, RedisError::ServerError);
            add_undo(out, &undo);
            Happened::Rejected
        }
        Event::Subscribed(acked) => add_acked(out, acked, Happened::Subscribed),
        Event::Unsubscribed(acked) => add_acked(out, acked, Happened::Unsubscribed),
        Event::Broken { message, error } => {
            add_error(out, &message, error);
            Happened::Broken
        }
        Event::Busy(message) => {
            add_error(out, &message, RedisError::ConnectionClosed);
            Happened::Busy
        }
        Event::NotRestored { channel, message } => {
            out.text(super::js_valkey::not_restored(&channel, &message).as_bytes());
            Happened::NotRestored
        }
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__open(
    username: FfiSlice<'_>,
    password: FfiSlice<'_>,
    database: u32,
    max_retries: u32,
    enable_auto_reconnect: bool,
    enable_offline_queue: bool,
    enable_auto_pipelining: bool,
) -> Box<Session> {
    let client = Client::new(Config {
        username: username.as_slice().into(),
        password: password.as_slice().into(),
        database,
        // The timers are in JavaScript, so these only tell which one applies.
        idle_timeout_ms: 0,
        connection_timeout_ms: 1,
        max_retries,
        enable_auto_reconnect,
        enable_offline_queue,
        enable_auto_pipelining,
    });
    Box::new(Session {
        client,
        attempt: None,
        arguments: Vec::new(),
        lent: Lent::default(),
        unread: None,
    })
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__free(_: Box<Session>) {}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisState(Session { client, .. }: &mut Session, _: List) -> i32 {
    let awaited = client.awaited();
    let bits = [
        client.is_connected(),
        client.is_dialing(),
        client.timeout_ms() > 0,
        client.rejection().is_some(),
        client.is_subscriber(),
        client.may_unsubscribe(),
        match awaited {
            Awaited::No => false,
            Awaited::ByWorkOrBytes => client.has_commands() || client.buffered_amount() > 0,
            Awaited::ByWorkOrHandlers => client.has_commands(),
            Awaited::Yes => true,
        },
        awaited != Awaited::No,
        awaited == Awaited::ByWorkOrHandlers,
    ];
    bits.into_iter()
        .rfold(0, |all, bit| all << 1 | i32::from(bit))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisRejection(session: &mut Session, out: List) -> i32 {
    out.text(session.client.rejection().unwrap_or_default().as_bytes());
    0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisBuffered(session: &mut Session, out: List) -> i32 {
    out.number(session.client.buffered_amount() as f64);
    0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisConnect(session: &mut Session, _: List) -> i32 {
    session.client.connect();
    0
}

/// Returns whether the caller has to dial.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisDial(session: &mut Session, _: List, is_retry: bool) -> i32 {
    let client = &mut session.client;
    let attempt = if is_retry {
        client.redial()
    } else {
        client.claim_and_dial()
    };
    attempt
        .map(|it| session.attempt = Some(it))
        .is_some()
        .into()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisStart(session: &mut Session, _: List) -> i32 {
    session.client.start();
    0
}

/// Returns whether that ends an attempt, or the wait for the next.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisClose(session: &mut Session, _: List) -> i32 {
    match session.client.close() {
        Close::Nothing => return 0,
        Close::Socket => {}
        Close::Retry(attempt) => session.attempt = Some(attempt),
    }
    1
}

/// This and the next return how many commands are to be rejected.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisFail(session: &mut Session, _: List) -> i32 {
    session.client.fail().map_or(NONE, |it| it.len() as i32)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisBreak(session: &mut Session, _: List) -> i32 {
    session
        .client
        .session_broke()
        .map_or(NONE, |it| it.len() as i32)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisAbandon(session: &mut Session, _: List) -> i32 {
    session.client.abandon_handshake().into()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisGiveUpDial(session: &mut Session, _: List) -> i32 {
    session.client.dial_failed();
    0
}

/// Gives the listeners to remove, the number of commands to reject, and the delay of a retry or else 0 and why there is none.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisLose(session: &mut Session, out: List) -> i32 {
    session.lent.take();
    let Some(attempt) = session.attempt.take() else {
        return NONE;
    };
    let (undo, rejected, delay, reason) = match session.client.lost(attempt, false) {
        Lost::ForGood {
            reason,
            pending,
            undo,
        } => (undo, pending, 0, reason),
        Lost::Retry {
            delay_ms,
            in_flight,
            undo,
        } => (undo, in_flight, delay_ms, Reason::Requested),
    };
    add_undo(&out, &undo);
    out.number(rejected.len() as f64)
        .number(delay)
        .number(reason as u8);
    0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisAdvance(session: &mut Session, _: List) -> i32 {
    session.client.advance().into()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisBatch(session: &mut Session, _: List) -> i32 {
    session.client.batch().into()
}

/// Sends or gives some of the output. Returns whether there was any.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisOutput(
    Session { client, .. }: &mut Session,
    out: List,
    socket: i32,
) -> i32 {
    if client.output().is_empty() {
        return 0;
    }
    client.wrote(out.output(socket, client.output()));
    1
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisArgument(
    session: &mut Session,
    _: List,
    at: u32,
    bytes: FfiSlice<'_>,
) -> i32 {
    session.arguments.truncate(at as usize);
    session.arguments.push(bytes.as_slice().into());
    0
}

/// The longest argument only comes now, which saves a copy. Without a reply, this is `subscribe()`. Returns a `Sent`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisSend(
    Session {
        client, arguments, ..
    }: &mut Session,
    _: List,
    name: FfiSlice<'_>,
    reply: u32,
    count: u32,
    at: u32,
    longest: FfiSlice<'_>,
) -> i32 {
    let mut others = arguments.iter().map(|it| &**it);
    let all = (0..count).filter_map(|n| {
        if n == at {
            Some(longest.as_slice())
        } else {
            others.next()
        }
    });
    let sent = match REPLIES.get(reply as usize) {
        Some(&reply) => client.send(name.as_slice(), &Vec::from_iter(all), reply, ()),
        None => client.subscribe(&Vec::from_iter(all.map(Name::from)), ()),
    };
    arguments.clear();
    arguments.shrink_to(16);
    sent as i32
}

/// Removes the listeners whose byte is not 0, or all if there are no bytes.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisForget(
    session: &mut Session,
    _: List,
    channel: FfiSlice<'_>,
    marks: FfiSlice<'_>,
) -> i32 {
    let keep = |index| marks.as_slice().get(index) == Some(&0);
    session.client.retain_listeners(channel.as_slice(), keep);
    0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisForgetAll(session: &mut Session, _: List) -> i32 {
    session.client.clear_listeners();
    0
}

/// Gives the next event. It is called with the same bytes until there is none.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticRedis__redisRead(
    session: &mut Session,
    out: List,
    bytes: FfiSlice<'_>,
    is_first: bool,
) -> i32 {
    session.lent.take();
    let bytes = bytes.as_slice();
    let mut input = match session.unread {
        _ if is_first => session.client.feed(bytes),
        Some(count) => Input::Borrowed(&bytes[bytes.len().saturating_sub(count)..]),
        None => Input::Buffered,
    };
    let event = session.client.next_event(&mut input);
    session.unread = match input {
        Input::Borrowed(rest) => Some(rest.len()),
        Input::Buffered => None,
    };
    if let Some(event) = event {
        let out = Out {
            list: out,
            lent: &session.lent,
        };
        let happened = add_event(&out, event);
        out.number(happened as u8);
    }
    0
}
