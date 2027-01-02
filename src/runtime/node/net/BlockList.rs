use core::cmp::{Ordering, Reverse};
use core::net::IpAddr;
use core::sync::atomic::{AtomicU32, Ordering as AtomicOrdering};
use std::collections::BTreeMap;

use bun_collections::ArrayHashMap;
use bun_core::{String as BunString, ip_address, strings};
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, StringJsc as _};
use bun_ptr::RefPtr;
use bun_threading::Guarded;
use bun_uws::AddressFamily;

use crate::node::util::validators;
use crate::socket::socket_address::{SocketAddress, inet, sockaddr};

fn validate_string(global: &JSGlobalObject, value: JSValue, name: &str) -> JsResult<()> {
    if value.is_string() {
        return Ok(());
    }
    Err(global.throw_invalid_argument_type_value(name, "string", value))
}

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
    let family = if family.is_undefined() {
        global.common_strings().ipv4_lower()
    } else {
        family
    };
    validate_string(global, value, name)?;
    validate_string(global, family, "family")?;
    Ok(SocketAddress::init_from_addr_family(global, value, family)?._addr)
}

fn subnet_from_js(
    global: &JSGlobalObject,
    network: JSValue,
    prefix: JSValue,
    family: JSValue,
) -> JsResult<Subnet> {
    let network = sockaddr_from_js(global, network, "network", family)?;
    let bits = if network.as_sin6().is_some() { 128 } else { 32 };
    let name = format_args!("prefix");
    let prefix = validators::validate_int32(global, prefix, name, 0..=bits)?;
    let prefix = prefix as u8;
    Ok(Subnet { network, prefix })
}

fn validate_primitive_string(global: &JSGlobalObject, value: JSValue, name: &str) -> JsResult<()> {
    if value.is_string_literal() {
        return Ok(());
    }
    let expected = "of type string";
    Err(validators::invalid_arg_type(global, name, expected, value))
}

fn family_to_js(global: &JSGlobalObject, family: AddressFamily) -> JSValue {
    match family {
        AddressFamily::Ipv6 => global.common_strings().ipv6_lower(),
        AddressFamily::Ipv4 => global.common_strings().ipv4_lower(),
    }
}

struct Cidr {
    address: BunString,
    prefix: i64,
    family: AddressFamily,
}

impl Cidr {
    fn from_js(global: &JSGlobalObject, value: JSValue, name: &str) -> JsResult<Self> {
        validate_primitive_string(global, value, name)?;
        let cidr = value.to_utf8(global)?;
        let Some(slash) = strings::last_index_of_char(&cidr, b'/') else {
            let reason = "must contain a prefix length (e.g. \"10.0.0.0/8\")";
            return Err(validators::invalid_arg_value(global, "cidr", value, reason));
        };
        let (address, text) = (&cidr[..slash], &cidr[slash + 1..]);
        let prefix = (core::str::from_utf8(text).ok())
            .and_then(|text| text.parse::<i64>().ok())
            .filter(|prefix| prefix.to_string().as_bytes() == text);
        let Some(prefix) = prefix else {
            let reason = "prefix length must be a valid integer";
            return Err(validators::invalid_arg_value(global, "cidr", value, reason));
        };
        Ok(Self {
            address: BunString::clone_utf8(address),
            prefix,
            family: if strings::contains_char(address, b':') {
                AddressFamily::Ipv6
            } else {
                AddressFamily::Ipv4
            },
        })
    }

    fn into_subnet(self, global: &JSGlobalObject) -> JsResult<Subnet> {
        let prefix = JSValue::js_number(self.prefix as f64);
        let family = family_to_js(global, self.family);
        subnet_from_js(global, self.address.into_js(global)?, prefix, family)
    }
}

/// The length of the leading run of `allowed` bytes, up to `max_len`. `None` if it is empty.
fn run_length(text: &[u8], max_len: usize, allowed: fn(&u8) -> bool) -> Option<usize> {
    let length = text.iter().take(max_len).take_while(|byte| allowed(byte));
    Some(length.count()).filter(|length| *length > 0)
}

/// `\d{1,3}(?:\.\d{1,3}){3}` or `[0-9a-f:.]{1,45}`, and what follows.
fn split_address(text: &[u8], family: AddressFamily) -> Option<(&[u8], &[u8])> {
    if family == AddressFamily::Ipv6 {
        let allowed = |byte: &u8| byte.is_ascii_hexdigit() || matches!(byte, b':' | b'.');
        return Some(text.split_at(run_length(text, 45, allowed)?));
    }
    let mut end = run_length(text, 3, u8::is_ascii_digit)?;
    for _ in 0..3 {
        let part = text[end..].strip_prefix(b".")?;
        end += 1 + run_length(part, 3, u8::is_ascii_digit)?;
    }
    Some(text.split_at(end))
}

enum RuleText<'a> {
    Subnet(&'a [u8], &'a [u8]),
    Address(&'a [u8]),
    Range(&'a [u8], &'a [u8]),
}

impl<'a> RuleText<'a> {
    /// The regular expressions of `fromJSON()` in lib/internal/blocklist.js, which match anywhere in the text.
    fn find(text: &'a [u8], family: AddressFamily) -> Option<Self> {
        let (name, prefix_digits): (&[u8], usize) = match family {
            AddressFamily::Ipv6 => (b": IPv6 ", 3),
            AddressFamily::Ipv4 => (b": IPv4 ", 2),
        };
        let after_label = |label: &'static [u8]| {
            (0..text.len()).filter_map(move |start| {
                let (head, rest) = text[start..].split_at_checked(label.len() + name.len())?;
                let (first, second) = head.split_at(label.len());
                let matches = if family == AddressFamily::Ipv6 {
                    first.eq_ignore_ascii_case(label) && second.eq_ignore_ascii_case(name)
                } else {
                    first == label && second == name
                };
                split_address(matches.then_some(rest)?, family)
            })
        };
        let subnet = after_label(b"Subnet").find_map(|(network, rest)| {
            let prefix = rest.strip_prefix(b"/")?;
            let digits = run_length(prefix, prefix_digits, u8::is_ascii_digit)?;
            Some(Self::Subnet(network, &prefix[..digits]))
        });
        let address = || Some(Self::Address(after_label(b"Address").next()?.0));
        let range = || {
            after_label(b"Range").find_map(|(start, rest)| {
                let (end, _) = split_address(rest.strip_prefix(b"-")?, family)?;
                Some(Self::Range(start, end))
            })
        };
        subnet.or_else(address).or_else(range)
    }
}

/// An IPv4 address is in its IPv4-mapped form.
fn address_bits(address: &sockaddr) -> u128 {
    match (address.as_sin6(), address.as_sin()) {
        (Some(v6), _) => u128::from_be_bytes(v6.addr),
        (None, Some(v4)) => 0xffff_0000_0000 | u128::from(u32::from_be(v4.addr)),
        (None, None) => unreachable!(),
    }
}

#[derive(Default)]
struct Rules {
    /// By [`address_bits`].
    addresses: ArrayHashMap<u128, sockaddr>,
    /// The newest is the last.
    ranges: Vec<Range>,
    /// The newest is the last.
    subnets: Vec<Subnet>,
    subnet_index: SubnetIndex,
}

impl Rules {
    fn len(&self) -> usize {
        self.addresses.len() + self.ranges.len() + self.subnets.len()
    }

    fn add_subnet(&mut self, subnet: Subnet) {
        self.subnet_index.add(subnet.bounds());
        self.subnets.push(subnet);
    }

    fn remove_subnet(&mut self, subnet: &Subnet) {
        if remove_newest(&mut self.subnets, subnet) {
            self.subnet_index.remove(subnet.bounds());
        }
    }
}

fn remove_newest<T: PartialEq>(rules: &mut Vec<T>, rule: &T) -> bool {
    let index = rules.iter().rposition(|it| it == rule);
    index.map(|index| rules.remove(index)).is_some()
}

/// Two subnets either nest or are apart.
#[derive(Default)]
struct SubnetIndex {
    /// The last address by the first, of the subnets that are inside no other.
    outermost: BTreeMap<u128, u128>,
    /// How many of the other subnets have these bounds. A subnet sorts before those inside it.
    covered: BTreeMap<(u128, Reverse<u128>), usize>,
}

impl SubnetIndex {
    fn contains(&self, first: u128, last: u128) -> bool {
        (self.outermost.range(..=first).next_back()).is_some_and(|(_, end)| last <= *end)
    }

    fn add(&mut self, (first, last): (u128, u128)) {
        if self.contains(first, last) {
            *self.covered.entry((first, Reverse(last))).or_default() += 1;
            return;
        }
        for (first, last) in self.outermost.extract_if(first..=last, |_, _| true) {
            *self.covered.entry((first, Reverse(last))).or_default() += 1;
        }
        self.outermost.insert(first, last);
    }

    fn remove(&mut self, (first, last): (u128, u128)) {
        let key = (first, Reverse(last));
        if let Some(count) = self.covered.get_mut(&key) {
            *count -= 1;
            if *count == 0 {
                self.covered.remove(&key);
            }
            return;
        }
        self.outermost.remove(&first);
        let mut covered_until = None;
        let uncover = |&(first, Reverse(last)): &_, count: &mut usize| {
            if covered_until.is_none_or(|end| end < first) {
                covered_until = Some(last);
                self.outermost.insert(first, last);
                *count -= 1;
            }
            *count == 0
        };
        let inside = key..=(last, Reverse(last));
        self.covered.extract_if(inside, uncover).for_each(drop);
    }
}

#[derive(bun_ptr::ThreadSafeRefCounted)]
pub(crate) struct BlockList {
    // Intrusive thread-safe refcount.
    // `ref()`/`deref()` (provided by the derive) bump it; hitting zero drops
    // the `Box` via the trait's default destructor.
    ref_count: bun_ptr::ThreadSafeRefCount<BlockList>,
    /// Structured clone shares a `BlockList` between threads.
    da_rules: Guarded<Rules>,

    /// We cannot lock/unlock a mutex
    estimated_size: AtomicU32,
}

impl BlockList {
    pub(crate) fn constructor() -> RefPtr<Self> {
        RefPtr::new(Self {
            ref_count: bun_ptr::ThreadSafeRefCount::init(),
            da_rules: Guarded::new(Rules::default()),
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
        let address = sockaddr_from_js(cx.global(), address.to_js(), "address", family.to_js())?;
        self.put_address(address);
        Ok(())
    }

    fn put_address(&self, address: sockaddr) {
        self.change(|rules| {
            rules.addresses.put(address_bits(&address), address);
        });
    }

    pub(crate) fn add_addresses(
        &self,
        cx: &mut JsScope<'_>,
        addresses: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        let (global, list, family) = (cx.global(), addresses.to_js(), family.to_js());
        validators::validated_array_length(global, list, "addresses")?;
        if !family.is_undefined() {
            validate_primitive_string(global, family, "family")?;
        }
        let mut parsed = Vec::new();
        while (parsed.len() as u64) < list.get_length(global)? {
            let address = list.get_index(global, parsed.len() as u32)?;
            if !address.is::<SocketAddress>() {
                let name = format!("addresses[{}]", parsed.len());
                validate_primitive_string(global, address, &name)?;
            }
            parsed.push(sockaddr_from_js(global, address, "address", family)?);
        }
        for address in parsed {
            self.put_address(address);
        }
        Ok(())
    }

    pub(crate) fn add_cidr(&self, cx: &mut JsScope<'_>, cidr: JsLocal<'_>) -> JsResult<()> {
        let global = cx.global();
        let subnet = Cidr::from_js(global, cidr.to_js(), "cidr")?.into_subnet(global)?;
        self.change(|rules| rules.add_subnet(subnet));
        Ok(())
    }

    pub(crate) fn add_cidrs(&self, cx: &mut JsScope<'_>, cidrs: JsLocal<'_>) -> JsResult<()> {
        let (global, list) = (cx.global(), cidrs.to_js());
        validators::validated_array_length(global, list, "cidrs")?;
        let mut parsed = Vec::new();
        while (parsed.len() as u64) < list.get_length(global)? {
            let cidr = list.get_index(global, parsed.len() as u32)?;
            let name = format!("cidrs[{}]", parsed.len());
            parsed.push(Cidr::from_js(global, cidr, &name)?);
        }
        for cidr in parsed {
            let subnet = cidr.into_subnet(global)?;
            self.change(|rules| rules.add_subnet(subnet));
        }
        Ok(())
    }

    pub(crate) fn remove_cidr(&self, cx: &mut JsScope<'_>, cidr: JsLocal<'_>) -> JsResult<()> {
        let global = cx.global();
        let subnet = Cidr::from_js(global, cidr.to_js(), "cidr")?.into_subnet(global)?;
        self.change(|rules| rules.remove_subnet(&subnet));
        Ok(())
    }

    pub(crate) fn to_json(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        self.get_rules(cx)
    }

    pub(crate) fn from_json(&self, cx: &mut JsScope<'_>, data: JsLocal<'_>) -> JsResult<()> {
        let (global, mut data) = (cx.global(), data.to_js());
        if data.is_string_literal() {
            data = data.to_bun_string(global)?.to_js_by_parse_json(global)?;
        }
        let refuse = || {
            let expected = "of type string or string[]";
            validators::invalid_arg_type(global, "data", expected, data)
        };
        if !data.is_array_or_array_proxy() {
            return Err(refuse());
        }
        let mut texts = Vec::new();
        while (texts.len() as u64) < data.get_length(global)? {
            let text = data.get_index(global, texts.len() as u32)?;
            if !text.is_string_literal() {
                return Err(refuse());
            }
            texts.push(text.to_utf8(global)?);
        }
        let to_js = |text: &[u8]| BunString::clone_utf8(text).into_js(global);
        for text in &texts {
            let find = |family| Some((RuleText::find(text, family)?, family));
            let mentions_ipv6 = || strings::contains(text, b"IPv6");
            let Some((rule, family)) = find(AddressFamily::Ipv4)
                .or_else(|| find(mentions_ipv6().then_some(AddressFamily::Ipv6)?))
            else {
                continue;
            };
            let family = family_to_js(global, family);
            match rule {
                RuleText::Subnet(network, prefix) => {
                    let digits = prefix.iter().map(|digit| i32::from(digit - b'0'));
                    let prefix = JSValue::from(digits.fold(0, |sum, digit| 10 * sum + digit));
                    let subnet = subnet_from_js(global, to_js(network)?, prefix, family)?;
                    self.change(|rules| rules.add_subnet(subnet));
                }
                RuleText::Address(address) => {
                    let address = to_js(address)?;
                    self.put_address(sockaddr_from_js(global, address, "address", family)?);
                }
                RuleText::Range(start, end) => {
                    self.put_range(global, to_js(start)?, to_js(end)?, family)?;
                }
            }
        }
        Ok(())
    }

    pub(crate) fn remove_address(
        &self,
        cx: &mut JsScope<'_>,
        address: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        let address = sockaddr_from_js(cx.global(), address.to_js(), "address", family.to_js())?;
        self.change(|rules| {
            rules.addresses.swap_remove(&address_bits(&address));
        });
        Ok(())
    }

    pub(crate) fn add_range(
        &self,
        cx: &mut JsScope<'_>,
        start: JsLocal<'_>,
        end: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        self.put_range(cx.global(), start.to_js(), end.to_js(), family.to_js())
    }

    fn put_range(
        &self,
        global: &JSGlobalObject,
        start_js: JSValue,
        end_js: JSValue,
        family_js: JSValue,
    ) -> JsResult<()> {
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
        self.change(|rules| rules.ranges.push(Range { start, end }));
        Ok(())
    }

    pub(crate) fn remove_range(
        &self,
        cx: &mut JsScope<'_>,
        start: JsLocal<'_>,
        end: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        let start = sockaddr_from_js(cx.global(), start.to_js(), "start", family.to_js())?;
        let end = sockaddr_from_js(cx.global(), end.to_js(), "end", family.to_js())?;
        self.change(|rules| {
            remove_newest(&mut rules.ranges, &Range { start, end });
        });
        Ok(())
    }

    pub(crate) fn add_subnet(
        &self,
        cx: &mut JsScope<'_>,
        network: JsLocal<'_>,
        prefix: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        let subnet = subnet_from_js(cx.global(), network.to_js(), prefix.to_js(), family.to_js())?;
        self.change(|rules| rules.add_subnet(subnet));
        Ok(())
    }

    pub(crate) fn remove_subnet(
        &self,
        cx: &mut JsScope<'_>,
        network: JsLocal<'_>,
        prefix: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        let subnet = subnet_from_js(cx.global(), network.to_js(), prefix.to_js(), family.to_js())?;
        self.change(|rules| rules.remove_subnet(&subnet));
        Ok(())
    }

    pub(crate) fn clear(&self) {
        self.change(|rules| *rules = Rules::default());
    }

    pub(crate) fn get_size(&self) -> usize {
        self.da_rules.lock().len()
    }

    fn change(&self, change: impl FnOnce(&mut Rules)) {
        let mut rules = self.da_rules.lock();
        change(&mut rules);
        let size = rules.len().saturating_mul(size_of::<Range>());
        (self.estimated_size).store(size.try_into().unwrap_or(u32::MAX), AtomicOrdering::Relaxed);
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
            if address_js.is_string_literal()
                && let Some(IpAddr::V4(ip)) = ip_address::parse_strict(&address_js.to_utf8(global)?)
            {
                return Ok(self.check_sockaddr(&SocketAddress::init_ipv4(ip.octets(), 0)._addr));
            }
            family_js = global.common_strings().ipv4_lower();
        }
        if let Some(sa) = address_js.as_class_ref::<SocketAddress>() {
            return Ok(self.check_sockaddr(&sa._addr));
        }
        validate_string(global, address_js, "address")?;
        validate_string(global, family_js, "family")?;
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
        let rules = self.da_rules.lock();
        let bits = address_bits(address);
        rules.addresses.contains(&bits)
            || rules.subnet_index.contains(bits, bits)
            || rules.ranges.iter().any(|Range { start, end }| {
                compare(address, start).is_some_and(Ordering::is_ge)
                    && compare(address, end).is_some_and(Ordering::is_le)
            })
    }

    pub(crate) fn get_rules(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let global = cx.global();
        let rules = self.da_rules.lock();
        // GC must be able to visit
        let array = JSValue::create_empty_array(global, rules.len())?;

        let addresses = rules.addresses.values().iter().rev().map(|address| {
            BunString::create_format(format_args!(
                "Address: {} {}",
                address.family().upper(),
                address.text(),
            ))
        });
        let subnets = rules.subnets.iter().rev().map(|subnet| {
            BunString::create_format(format_args!(
                "Subnet: {} {}/{}",
                subnet.network.family().upper(),
                subnet.network.text(),
                subnet.prefix,
            ))
        });
        let ranges = rules.ranges.iter().rev().map(|Range { start, end }| {
            BunString::create_format(format_args!(
                "Range: {} {}-{}",
                start.family().upper(),
                start.text(),
                end.text(),
            ))
        });
        for (i, rule) in addresses.chain(subnets).chain(ranges).enumerate() {
            array.put_index(global, i as u32, rule.into_js(global)?)?;
        }
        Ok(array)
    }
}

struct Range {
    start: sockaddr,
    end: sockaddr,
}

impl PartialEq for Range {
    fn eq(&self, other: &Self) -> bool {
        same(&self.start, &other.start) && same(&self.end, &other.end)
    }
}

struct Subnet {
    network: sockaddr,
    prefix: u8,
}

impl Subnet {
    /// The [`address_bits`] of its first and last address.
    fn bounds(&self) -> (u128, u128) {
        let mapped_prefix = if self.network.as_sin6().is_some() {
            0
        } else {
            96
        };
        let host_mask = u128::MAX.unbounded_shr(mapped_prefix + u32::from(self.prefix));
        let bits = address_bits(&self.network);
        (bits & !host_mask, bits | host_mask)
    }
}

impl PartialEq for Subnet {
    fn eq(&self, other: &Self) -> bool {
        self.network.family_raw() == other.network.family_raw()
            && same(&self.network, &other.network)
            && self.prefix == other.prefix
    }
}

fn same(l: &sockaddr, r: &sockaddr) -> bool {
    compare(l, r).is_some_and(Ordering::is_eq)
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
