use core::cmp::Ordering;
use core::sync::atomic::{AtomicU32, Ordering as AtomicOrdering};

use bun_core::{String as BunString, strings};
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, StringJsc as _};
use bun_ptr::RefPtr;
use bun_threading::Guarded;

use crate::node::util::validators;
use crate::socket::socket_address::{SocketAddress, sockaddr};

use crate::socket::socket_address::inet::{self, AF_INET, AF_INET6};

/// The address of a `SocketAddress`, or of an address string in `family`.
fn sockaddr_from_js(
    global: &JSGlobalObject,
    value: JSValue,
    name: &str,
    family: JSValue,
) -> JsResult<sockaddr> {
    if let Some(sa) = value.as_class_ref::<SocketAddress>() {
        return Ok(sa._addr);
    }
    validators::validate_string(global, value, name)?;
    validators::validate_string(global, family, "family")?;
    Ok(SocketAddress::init_from_addr_family(global, value, family)?._addr)
}

#[derive(bun_ptr::ThreadSafeRefCounted)]
pub(crate) struct BlockList {
    // Intrusive thread-safe refcount.
    // `ref()`/`deref()` (provided by the derive) bump it; hitting zero drops
    // the `Box` via the trait's default destructor.
    ref_count: bun_ptr::ThreadSafeRefCount<BlockList>,
    /// Structured clone shares a `BlockList` between threads.
    da_rules: Guarded<Vec<Rule>>,

    /// We cannot lock/unlock a mutex
    estimated_size: AtomicU32,
}

impl BlockList {
    pub(crate) fn constructor() -> RefPtr<Self> {
        RefPtr::new(Self {
            ref_count: bun_ptr::ThreadSafeRefCount::init(),
            da_rules: Guarded::new(Vec::new()),
            estimated_size: AtomicU32::new(0),
        })
    }

    /// May be called from any thread.
    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size.load(AtomicOrdering::SeqCst) as usize
            / (self.ref_count.get().max(1) as usize)
    }

    pub(crate) fn is_block_list(value: JsLocal<'_>) -> bool {
        value.to_js().is::<Self>()
    }

    pub(crate) fn add_address(
        &self,
        cx: &mut JsScope<'_>,
        address: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        let global = cx.global();
        let (address_js, mut family_js) = (address.to_js(), family.to_js());
        if family_js.is_undefined() {
            family_js = global.common_strings().ipv4_lower();
        }
        let address = sockaddr_from_js(global, address_js, "address", family_js)?;

        self.add_rule(Rule::Addr(address));
        Ok(())
    }

    pub(crate) fn add_range(
        &self,
        cx: &mut JsScope<'_>,
        start: JsLocal<'_>,
        end: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        self.add_range_from(cx.global(), start.to_js(), end.to_js(), family.to_js())
    }

    fn add_range_from(
        &self,
        global: &JSGlobalObject,
        start_js: JSValue,
        end_js: JSValue,
        mut family_js: JSValue,
    ) -> JsResult<()> {
        if family_js.is_undefined() {
            family_js = global.common_strings().ipv4_lower();
        }
        let start = sockaddr_from_js(global, start_js, "start", family_js)?;
        let end = sockaddr_from_js(global, end_js, "end", family_js)?;
        if let Some(ord) = compare(&start, &end) {
            if ord == Ordering::Greater {
                return Err(global.throw_invalid_argument_value_custom(
                    b"start",
                    start_js,
                    b"must come before end",
                ));
            }
        }
        self.add_rule(Rule::Range { start, end });
        Ok(())
    }

    pub(crate) fn add_subnet(
        &self,
        cx: &mut JsScope<'_>,
        network: JsLocal<'_>,
        prefix: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        self.add_subnet_from(
            cx.global(),
            network.to_js(),
            prefix.to_js(),
            family.to_js(),
        )
    }

    fn add_subnet_from(
        &self,
        global: &JSGlobalObject,
        network_js: JSValue,
        prefix_js: JSValue,
        mut family_js: JSValue,
    ) -> JsResult<()> {
        if family_js.is_undefined() {
            family_js = global.common_strings().ipv4_lower();
        }
        let network = sockaddr_from_js(global, network_js, "network", family_js)?;
        let mut prefix: u8 = 0;
        let fam = network.family_raw();
        if fam == AF_INET as inet::sa_family_t {
            prefix = u8::try_from(validators::validate_int32(
                global,
                prefix_js,
                format_args!("prefix"),
                Some(0),
                Some(32),
            )?)
            .unwrap();
        } else if fam == AF_INET6 as inet::sa_family_t {
            prefix = u8::try_from(validators::validate_int32(
                global,
                prefix_js,
                format_args!("prefix"),
                Some(0),
                Some(128),
            )?)
            .unwrap();
        }
        self.add_rule(Rule::Subnet { network, prefix });
        Ok(())
    }

    fn add_rule(&self, rule: Rule) {
        self.da_rules.lock().insert(0, rule);
        self.estimated_size.fetch_add(
            u32::try_from(core::mem::size_of::<Rule>()).expect("int cast"),
            AtomicOrdering::Relaxed,
        );
    }

    pub(crate) fn check(
        &self,
        cx: &mut JsScope<'_>,
        address: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<bool> {
        let global = cx.global();
        let (address_js, mut family_js) = (address.to_js(), family.to_js());
        if family_js.is_undefined() {
            family_js = global.common_strings().ipv4_lower();
        }
        if let Some(sa) = address_js.as_class_ref::<SocketAddress>() {
            return Ok(self.check_sockaddr(&sa._addr));
        }
        validators::validate_string(global, address_js, format_args!("address"))?;
        validators::validate_string(global, family_js, format_args!("family"))?;
        match SocketAddress::init_from_addr_family(global, address_js, family_js) {
            Ok(sa) => Ok(self.check_sockaddr(&sa._addr)),
            Err(err) => {
                debug_assert!(err == bun_jsc::JsError::Thrown);
                global.clear_exception();
                Ok(false)
            }
        }
    }

    pub(crate) fn check_sockaddr(&self, address: &sockaddr) -> bool {
        for item in self.da_rules.lock().iter() {
            match item {
                Rule::Addr(a) => {
                    let Some(order) = compare(address, a) else {
                        continue;
                    };
                    if order.is_eq() {
                        return true;
                    }
                }
                Rule::Range { start, end } => {
                    let Some(os) = compare(address, start) else {
                        continue;
                    };
                    let Some(oe) = compare(address, end) else {
                        continue;
                    };
                    if os.is_ge() && oe.is_le() {
                        return true;
                    }
                }
                Rule::Subnet { network, prefix } => {
                    if let Some(ip_addr) = address.as_v4() {
                        if let Some(subnet_addr) = network.as_sin().map(|s| s.addr) {
                            if *prefix == 32 {
                                if ip_addr == subnet_addr {
                                    return true;
                                } else {
                                    continue;
                                }
                            }
                            if *prefix == 0 {
                                return true;
                            }
                            let one: u32 = 1;
                            let mask_addr: u32 =
                                ((one << (*prefix as u32)) - 1) << (32 - *prefix as u32);
                            let ip_net: u32 = u32::swap_bytes(ip_addr) & mask_addr;
                            let subnet_net: u32 = u32::swap_bytes(subnet_addr) & mask_addr;
                            if ip_net == subnet_net {
                                return true;
                            }
                        }
                    }
                    if let Some(net6) = network.as_sin6() {
                        let ip_addr: u128 = if let Some(addr6) = address.as_sin6() {
                            u128::from_ne_bytes(addr6.addr)
                        } else if let Some(ip4) = address.as_v4() {
                            let mut mapped = [0u8; 16];
                            mapped[10] = 255;
                            mapped[11] = 255;
                            mapped[12..16].copy_from_slice(&ip4.to_ne_bytes());
                            u128::from_ne_bytes(mapped)
                        } else {
                            continue;
                        };
                        let subnet_addr: u128 = u128::from_ne_bytes(net6.addr);
                        if *prefix == 128 {
                            if ip_addr == subnet_addr {
                                return true;
                            } else {
                                continue;
                            }
                        }
                        if *prefix == 0 {
                            return true;
                        }
                        let one: u128 = 1;
                        let mask_addr = ((one << (*prefix as u32)) - 1) << (128 - *prefix as u32);
                        let ip_net: u128 = ip_addr.swap_bytes() & mask_addr;
                        let subnet_net: u128 = subnet_addr.swap_bytes() & mask_addr;
                        if ip_net == subnet_net {
                            return true;
                        }
                    }
                }
            }
        }
        false
    }

    pub(crate) fn to_json(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.get_rules(cx)
    }

    pub(crate) fn from_json(&self, cx: &mut JsScope<'_>, data: JsLocal<'_>) -> JsResult<()> {
        let global = cx.global();
        let mut data = data.to_js();
        if data.is_string() {
            data = BunString::from_js(data, global)?.to_js_by_parse_json(global)?;
        }
        let throw = |data| {
            Err(global.throw_invalid_argument_type_value("data", "string or string[]", data))
        };
        if !data.is_array() {
            return throw(data);
        }
        let mut rules: Vec<BunString> = Vec::new();
        let mut items = data.array_iterator(global)?;
        while let Some(item) = items.next()? {
            if !item.is_string() {
                return throw(data);
            }
            rules.push(BunString::from_js(item, global)?);
        }
        for rule in rules {
            self.add_rule_from_text(cx, &rule.to_utf8())?;
        }
        Ok(())
    }

    /// Like Node, ignores what does not look like one of `rules`.
    fn add_rule_from_text(&self, cx: &mut JsScope<'_>, rule: &[u8]) -> JsResult<()> {
        let mut words = rule.split(|&c| c == b' ');
        let (Some(kind), Some(family), Some(value)) = (words.next(), words.next(), words.next())
        else {
            return Ok(());
        };
        let looks_valid = |address: &[u8]| match family {
            b"IPv4" => {
                let mut parts = 0;
                address.split(|&c| c == b'.').all(|part| {
                    parts += 1;
                    matches!(part.len(), 1..=3) && part.iter().all(u8::is_ascii_digit)
                }) && parts == 4
            }
            _ => {
                !address.is_empty()
                    && address
                        .iter()
                        .all(|c| c.is_ascii_hexdigit() || matches!(c, b':' | b'.'))
            }
        };
        let (first, second) = match kind {
            b"Address:" => (value, None),
            b"Range:" => match strings::split_once_char(value, b'-') {
                Some((start, end)) if looks_valid(end) => (start, Some(end)),
                _ => return Ok(()),
            },
            b"Subnet:" => match strings::split_once_char(value, b'/') {
                Some((network, prefix))
                    if matches!(prefix.len(), 1..=3) && prefix.iter().all(u8::is_ascii_digit) =>
                {
                    (network, Some(prefix))
                }
                _ => return Ok(()),
            },
            _ => return Ok(()),
        };
        if !matches!(family, b"IPv4" | b"IPv6") || !looks_valid(first) {
            return Ok(());
        }

        let global = cx.global();
        let string = |text: &[u8]| BunString::clone_utf8(text).into_js(global);
        let (first, family) = (string(first)?, string(family)?);
        match (kind, second) {
            (b"Range:", Some(end)) => self.add_range_from(global, first, string(end)?, family),
            (_, Some(prefix)) => {
                // At most 999.
                let prefix = prefix.iter().fold(0, |n, d| n * 10 + i32::from(d - b'0'));
                self.add_subnet_from(global, first, JSValue::js_number(f64::from(prefix)), family)
            }
            (_, None) => {
                self.add_rule(Rule::Addr(sockaddr_from_js(
                    global, first, "address", family,
                )?));
                Ok(())
            }
        }
    }

    pub(crate) fn get_rules(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let global = cx.global();
        let rules = self.da_rules.lock();
        // GC must be able to visit
        let array = JSValue::create_empty_array(global, rules.len())?;

        for (i, rule) in rules.iter().enumerate() {
            let s = match rule {
                Rule::Addr(a) => BunString::create_format(format_args!(
                    "Address: {} {}",
                    a.family().upper(),
                    a.text(),
                )),
                Rule::Range { start, end } => BunString::create_format(format_args!(
                    "Range: {} {}-{}",
                    start.family().upper(),
                    start.text(),
                    end.text(),
                )),
                Rule::Subnet { network, prefix } => BunString::create_format(format_args!(
                    "Subnet: {} {}/{}",
                    network.family().upper(),
                    network.text(),
                    prefix,
                )),
            };
            array.put_index(global, i as u32, s.into_js(global)?)?;
        }
        Ok(array)
    }
}

pub(crate) enum Rule {
    Addr(sockaddr),
    Range { start: sockaddr, end: sockaddr },
    Subnet { network: sockaddr, prefix: u8 },
}

fn compare(l: &sockaddr, r: &sockaddr) -> Option<Ordering> {
    if let Some(l_4) = l.as_v4() {
        if let Some(r_4) = r.as_v4() {
            return Some(l_4.swap_bytes().cmp(&r_4.swap_bytes()));
        }
    }
    if let (Some(l6), Some(r6)) = (l.as_sin6(), r.as_sin6()) {
        return Some(compare_ipv6(l6, r6));
    }
    None
}

fn compare_ipv6(l: &inet::sockaddr_in6, r: &inet::sockaddr_in6) -> Ordering {
    let l128 = u128::from_ne_bytes(l.addr).swap_bytes();
    let r128 = u128::from_ne_bytes(r.addr).swap_bytes();
    l128.cmp(&r128)
}
