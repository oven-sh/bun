//! The DNS client without a VM, for `resolvers.js` of `packages/bun-static/runtime/system`.
//! Its sockets are in an epoll set of their own, which is all that the static event loop watches.

use core::cell::Cell;
use core::ffi::c_int;
use core::net::IpAddr;
use core::time::Duration;
use std::rc::Rc;

use bun_core::ffi::FfiSlice;
use bun_core::ip_address::{self, IpText};
use bun_core::{Fd, Timespec, TimespecMockMode, strings};
use bun_dns::os::Os;
use bun_dns::{AddrInfoError, Backend, Family, NameInfo};
use bun_dns_client::{
    Address, Answer, Answers, Client, Error, Events, Name, Options, Record, RecordType, Records,
    Reply, SocketId,
};
use bun_errno::uv::UV_EAI_NONAME;

use super::{has_hostname_bytes, name_to_ascii, normalize_dns_name, parse_address};
use crate::dns_jsc::answer_jsc::code_without_prefix;
use crate::node::static_results::{Item, Results};

const NO_SET: c_int = -1;

struct Poll {
    set: Rc<Cell<c_int>>,
    socket: Fd,
}

impl Poll {
    fn control(&self, operation: c_int, writable: bool) -> bool {
        let mut event = libc::epoll_event {
            events: (libc::EPOLLIN | if writable { libc::EPOLLOUT } else { 0 }) as u32,
            u64: bun_dns::os::socket_id(self.socket) as u64,
        };
        // SAFETY: `event` outlives the call.
        unsafe {
            libc::epoll_ctl(
                self.set.get(),
                operation,
                self.socket.native(),
                &raw mut event,
            ) == 0
        }
    }
}

impl bun_dns::os::Poll for Poll {
    type Owner = Rc<Cell<c_int>>;

    fn open(set: &Self::Owner, socket: Fd) -> Option<Self> {
        if set.get() == NO_SET {
            // SAFETY: it takes no pointers.
            set.set(unsafe { libc::epoll_create1(libc::EPOLL_CLOEXEC) });
        }
        let set = Rc::clone(set);
        Some(Self { set, socket }).filter(|it| it.control(libc::EPOLL_CTL_ADD, false))
    }

    fn watch(&self, writable: bool) {
        self.control(libc::EPOLL_CTL_MOD, writable);
    }
}

impl Drop for Poll {
    fn drop(&mut self) {
        self.control(libc::EPOLL_CTL_DEL, false);
    }
}

#[derive(Clone, Copy, strum::FromRepr)]
#[repr(u8)]
enum Operation {
    Report,
    Servers,
    SetServers,
    SetLocalAddress,
    Query,
    Reverse,
    Lookup,
    NameInfo,
    FailAsGetaddrinfo,
    Poll,
    TimeOut,
    Cancel,
    HasRequests,
}

/// What an operation returns in the place of 0 if it has done nothing.
enum Declined {
    Invalid = 1,
    /// The name is one for getaddrinfo.
    ForSystem,
    /// Likewise, but as "localhost".
    ForSystemAsLocal,
}

/// Writes one list.
struct Group<'a> {
    results: &'a Results,
    count: u32,
}

impl Group<'_> {
    fn add(&mut self, item: Item, number: f64, bytes: &[u8]) -> &mut Self {
        self.results.add(item, number, bytes);
        self.count += 1;
        self
    }

    fn number(&mut self, number: impl Into<f64>) -> &mut Self {
        self.add(Item::Number, number.into(), b"")
    }

    /// One character for each byte.
    fn text(&mut self, bytes: &[u8]) -> &mut Self {
        self.add(Item::Latin1, 0.0, bytes)
    }

    fn name(&mut self, name: Name<'_>) -> &mut Self {
        let mut text = Vec::new();
        name.write_to(&mut text);
        self.text(&text)
    }

    fn group(&mut self, fill: impl FnOnce(&mut Self) -> &mut Self) -> &mut Self {
        let mut inner = Self { count: 0, ..*self };
        let count = fill(&mut inner).count;
        self.add(Item::Group, count.into(), b"")
    }

    fn address(&mut self, address: &Address) -> &mut Self {
        self.text(&IpText::new(address.ip)).number(address.ttl)
    }

    /// In the order of `FIELDS`.
    fn record(&mut self, record: Record<'_>) -> &mut Self {
        match record {
            Record::Address(address) => self.address(&address),
            Record::Name(name) => self.name(name),
            Record::Mx {
                preference,
                exchange,
            } => self.name(exchange).number(preference),
            Record::Txt(strings) => strings.into_iter().fold(self, Self::text),
            Record::Srv {
                priority,
                weight,
                port,
                target,
            } => self
                .name(target)
                .number(port)
                .number(priority)
                .number(weight),
            Record::Naptr {
                order,
                preference,
                flags,
                services,
                regexp,
                replacement,
            } => {
                self.text(flags).text(services).text(regexp);
                self.name(replacement).number(order).number(preference)
            }
            Record::Soa {
                mname,
                rname,
                serial,
                refresh,
                retry,
                expire,
                minimum,
            } => [serial, refresh, retry, expire, minimum]
                .into_iter()
                .fold(self.name(mname).name(rname), Self::number),
            Record::Tlsa {
                cert_usage,
                selector,
                matching_type,
                data,
            } => [cert_usage, selector, matching_type]
                .into_iter()
                .fold(self, Self::number)
                .add(Item::Bytes, 0.0, data),
            Record::Caa { flags, tag, value } => self.number(flags).text(tag).text(value),
        }
    }

    /// Those that `records_to_js` takes, in its order. Each begins with its type.
    fn records(&mut self, records: &Records) -> &mut Self {
        use RecordType::*;
        for kind in [CNAME, A, AAAA, MX, NS, TXT, SRV, PTR, NAPTR, SOA, TLSA, CAA] {
            let max = match kind {
                _ if ![ANY, kind].contains(&records.asked()) => 0,
                CNAME | SOA => 1,
                _ => usize::MAX,
            };
            for record in records.of(kind).take(max) {
                self.group(|it| it.text(<&str>::from(kind).as_bytes()).record(record));
            }
        }
        self
    }

    /// Begins with the number of the error, or 0.
    fn answer(&mut self, answer: &Answer) -> &mut Self {
        match answer {
            &Err(error) => (self.number(error as i32)).text(code_without_prefix(error).as_bytes()),
            Ok(Reply::Records(records)) => self.number(0).records(records),
            Ok(Reply::Addresses(list)) => {
                (list.iter()).fold(self.number(0), |all, it| all.group(|one| one.address(it)))
            }
            Ok(Reply::Names(list)) => list.iter().fold(self.number(0), |all, it| all.text(it)),
            Ok(Reply::NameInfo { host, service }) => {
                (service.iter()).fold(self.number(0).text(host), |all, it| all.text(it))
            }
        }
    }
}

struct Resolver {
    client: Client<Os<Poll>, u32>,
    set: Rc<Cell<c_int>>,
    answers: Answers<u32>,
}

/// Each line has the two bytes of a port in hexadecimal, then an address.
fn parse_servers(text: &[u8]) -> Option<Vec<(IpAddr, u16)>> {
    let parse = |line: &[u8]| {
        let (port, address) = line.split_at_checked(4)?;
        let port = u16::from_str_radix(core::str::from_utf8(port).ok()?, 16).ok()?;
        Some((parse_address(address)?, port))
    };
    strings::tokenize(text, b"\n").map(parse).collect()
}

impl Resolver {
    /// The set, whether it is still in use, the milliseconds until `TimeOut` or -1, then each finished request and its answer.
    /// The caller closes a set that is not in use.
    fn report(&mut self, out: &mut Group<'_>) {
        // The client has one reference besides those of its sockets.
        let has_sockets = Rc::strong_count(&self.set) > 2;
        out.number(self.set.get()).number(has_sockets);
        if !has_sockets {
            self.set.set(NO_SET);
        }
        let now = Duration::from_nanos(Timespec::now(TimespecMockMode::ForceRealTime).ns());
        let delay = self.client.next_check().map(|it| it.saturating_sub(now));
        out.number(delay.map_or(-1.0, |it| it.as_secs_f64() * 1000.0));
        for (request, answer) in core::mem::take(&mut self.answers) {
            out.number(request).group(|it| it.answer(&answer));
        }
    }

    fn poll(&mut self) -> Answers<u32> {
        let mut event = libc::epoll_event { events: 0, u64: 0 };
        // SAFETY: there is room for one event.
        if unsafe { libc::epoll_wait(self.set.get(), &raw mut event, 1, 0) } != 1 {
            return Vec::new();
        }
        let has = |bits: c_int| event.events & (bits | libc::EPOLLERR | libc::EPOLLHUP) as u32 != 0;
        let events = Events {
            readable: has(libc::EPOLLIN),
            writable: has(libc::EPOLLOUT),
            failed: false,
        };
        self.client.process(event.u64 as SocketId, events)
    }

    /// As `do_lookup`, for a name in ASCII.
    fn lookup(&mut self, name: &[u8], family: i32, request: u32) -> Result<Answers<u32>, Declined> {
        if !bun_dns::is_valid_hostname(name) {
            return Err(Declined::Invalid);
        }
        let mut backend = Backend::CAres;
        if normalize_dns_name(name, &mut backend) != name {
            return Err(Declined::ForSystemAsLocal);
        }
        if backend != Backend::CAres || self.client.uses_default_server_for(name) {
            return Err(Declined::ForSystem);
        }
        let family = match family {
            4 => Family::Inet,
            6 => Family::Inet6,
            _ => Family::Unspecified,
        };
        Ok(self.client.lookup(name, family, request))
    }

    fn run(
        &mut self,
        operation: Operation,
        request: u32,
        number: i32,
        text: &[u8],
        out: &mut Group<'_>,
    ) -> Result<i32, Declined> {
        use Declined::Invalid;
        let client = &mut self.client;
        let answers = match operation {
            Operation::Report => {
                self.report(out);
                Vec::new()
            }
            Operation::Servers => {
                for server in client.servers() {
                    out.group(|it| it.text(&IpText::new(server.ip())).number(server.port()));
                }
                Vec::new()
            }
            Operation::SetServers => client.set_servers(&parse_servers(text).ok_or(Invalid)?),
            Operation::SetLocalAddress => {
                client.set_local_ip(parse_address(text).ok_or(Invalid)?);
                Vec::new()
            }
            Operation::Query => {
                let kind = RecordType::from_repr(number as _).ok_or(Invalid)?;
                match name_to_ascii(text) {
                    Some(name) => client.resolve(kind, &name, request),
                    None => vec![(request, Err(Error::EBADNAME))],
                }
            }
            Operation::Reverse => {
                let ip = name_to_ascii(text).and_then(|it| parse_address(&it));
                client.reverse(ip.ok_or(Invalid)?, request)
            }
            Operation::Lookup => self.lookup(text, number, request)?,
            Operation::NameInfo => {
                let ip = ip_address::parse_strict(text).ok_or(Invalid)?;
                client.name_info(ip.to_canonical(), number as u16, request)
            }
            Operation::FailAsGetaddrinfo => {
                let error = AddrInfoError::new(number).map_or(Error::ENOTFOUND, |it| it.error);
                vec![(request, Err(error))]
            }
            Operation::Poll => self.poll(),
            Operation::TimeOut => client.process_timeouts(),
            Operation::Cancel => client.cancel(),
            Operation::HasRequests => return Ok(client.has_requests().into()),
        };
        self.answers.extend(answers);
        Ok(0)
    }
}

/// As `Resolver::constructor`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticDNS__new(timeout: i32, tries: i32, max_timeout: u32) -> Box<Resolver> {
    let options = Options {
        timeout: (timeout > 0).then(|| Duration::from_millis(timeout as u64)),
        max_timeout: (max_timeout > 0).then(|| Duration::from_millis(max_timeout.into())),
        tries: tries.max(1) as u32,
    };
    let set = Rc::new(Cell::new(NO_SET));
    let client = Client::new(Os::new(Rc::clone(&set)), options);
    Box::new(Resolver {
        client,
        set,
        answers: Vec::new(),
    })
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticDNS__free(resolver: Box<Resolver>) {
    drop(resolver);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticDNS__run(
    resolver: &mut Resolver,
    operation: u8,
    request: u32,
    number: i32,
    text: &FfiSlice<'_>,
    results: &Results,
) -> i32 {
    let mut out = Group { results, count: 0 };
    (Operation::from_repr(operation).ok_or(Declined::Invalid))
        .and_then(|it| resolver.run(it, request, number, text.as_slice(), &mut out))
        .unwrap_or_else(|declined| declined as i32)
}

/// 4, 6, or 0 if it is not an address.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticDNS__family(text: &FfiSlice<'_>) -> i32 {
    parse_address(text.as_slice()).map_or(0, |ip| if ip.is_ipv4() { 4 } else { 6 })
}

/// As `getnameinfo` and `ServiceLookup`. It blocks, and gives a host and a service or returns an error of libuv.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticDNS__nameInfo(text: &FfiSlice<'_>, port: u16, results: &Results) -> i32 {
    let Some(ip) = parse_address(text.as_slice()) else {
        return super::UV_EINVAL;
    };
    let mut address = bun_dns::Address::from_ip(ip.to_canonical(), port);
    if let Some((_, zone)) = strings::split_once_char(text.as_slice(), b'%') {
        address.set_scope_id(crate::socket::socket_address::scope_index(zone));
    }
    let NameInfo { host, service } = match NameInfo::lookup(&address) {
        Ok(found) => found,
        Err(error) => return error,
    };
    let Some(host) = name_to_ascii(&host).filter(|it| has_hostname_bytes(it)) else {
        return UV_EAI_NONAME;
    };
    Group { results, count: 0 }.text(&host).text(&service);
    0
}
