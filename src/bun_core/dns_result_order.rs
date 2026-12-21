//! `--dns-result-order` and `dns.setDefaultResultOrder()`: the address family that comes first among the addresses of a name.

use core::sync::atomic::{AtomicU8, Ordering};

#[repr(u8)]
#[derive(Copy, Clone, Default, Eq, PartialEq, Debug, strum::IntoStaticStr)]
pub enum DnsResultOrder {
    #[strum(serialize = "verbatim")]
    #[default]
    Verbatim = 0,
    #[strum(serialize = "ipv4first")]
    Ipv4first = 4,
    #[strum(serialize = "ipv6first")]
    Ipv6first = 6,
}

crate::comptime_string_map! {
    static ORDER_MAP: DnsResultOrder = {
        b"verbatim"  => DnsResultOrder::Verbatim,
        b"ipv4first" => DnsResultOrder::Ipv4first,
        b"ipv6first" => DnsResultOrder::Ipv6first,
        b"0"         => DnsResultOrder::Verbatim,
        b"4"         => DnsResultOrder::Ipv4first,
        b"6"         => DnsResultOrder::Ipv6first,
    };
}

impl DnsResultOrder {
    pub fn from_string(order: &[u8]) -> Option<DnsResultOrder> {
        ORDER_MAP.get(order).copied()
    }

    pub fn from_string_or_die(order: &[u8]) -> DnsResultOrder {
        Self::from_string(order).unwrap_or_else(|| {
            crate::pretty_errorln!(
                "<r><red>error<r><d>:<r> Invalid --dns-result-order: {}. Must be \"verbatim\", \"ipv4first\" or \"ipv6first\"",
                crate::fmt::quote(order)
            );
            crate::Global::exit(1)
        })
    }

    /// The address family `fetch()` and `Bun.connect()` dial first. Process-wide, like the DNS cache they share, and set only by the CLI flag and the main thread.
    pub fn for_connect() -> DnsResultOrder {
        match CONNECT_ORDER.load(Ordering::SeqCst) {
            4 => DnsResultOrder::Ipv4first,
            6 => DnsResultOrder::Ipv6first,
            _ => DnsResultOrder::Verbatim,
        }
    }

    pub fn set_for_connect(order: DnsResultOrder) {
        CONNECT_ORDER.store(order as u8, Ordering::SeqCst);
    }
}

static CONNECT_ORDER: AtomicU8 = AtomicU8::new(DnsResultOrder::Verbatim as u8);
