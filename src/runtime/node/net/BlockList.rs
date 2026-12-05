use core::cmp::Ordering;
use core::sync::atomic::{AtomicU32, Ordering as AtomicOrdering};

use bun_collections::ArrayHashMap;
use bun_core::{String as BunString, strings};
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, StringJsc as _};
use bun_ptr::RefPtr;
use bun_threading::Guarded;

/// The `BlockList` instances, by `serialize_nonce`, currently embedded in
/// a live `SerializedScriptValue` (one entry per serialize; removed by
/// `BlockList__onStructuredCloneDestroy`). Only the nonce is written to the
/// wire; deserialize resolves it to an instance through this table, so wire
/// bytes from another process (IPC `advanced` mode, `node:v8.deserialize`)
/// cannot smuggle an arbitrary address through tag 251.
static SERIALIZED_REFS: Guarded<Vec<(u64, RefPtr<BlockList>)>> = Guarded::new(Vec::new());

use crate::generated_bindgen::block_list::js_BlockList as js;
use crate::node::util::validators;
use crate::socket::socket_address::{SocketAddress, sockaddr};

use crate::socket::socket_address::inet;

/// The address of a `SocketAddress`, or of an address string in `family`.
fn validate_string(global: &JSGlobalObject, value: JSValue, name: &str) -> JsResult<()> {
    if value.is_string() {
        return Ok(());
    }
    Err(global.throw_invalid_argument_type_value(name, "string", value))
}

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
) -> JsResult<Rule> {
    let network = sockaddr_from_js(global, network, "network", family)?;
    let bits = if network.as_sin6().is_some() { 128 } else { 32 };
    let name = format_args!("prefix");
    let prefix = validators::validate_int32(global, prefix, name, Some(0), Some(bits))?;
    let prefix = prefix as u8;
    Ok(Rule::Subnet { network, prefix })
}

fn validate_primitive_string(global: &JSGlobalObject, value: JSValue, name: &str) -> JsResult<()> {
    if value.is_string_literal() {
        return Ok(());
    }
    let expected = "of type string";
    Err(validators::invalid_arg_type(global, name, expected, value))
}

fn family_to_js(global: &JSGlobalObject, is_ipv6: bool) -> JSValue {
    if is_ipv6 {
        global.common_strings().ipv6_lower()
    } else {
        global.common_strings().ipv4_lower()
    }
}

struct Cidr {
    address: BunString,
    prefix: i64,
    is_ipv6: bool,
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
            is_ipv6: strings::contains_char(address, b':'),
        })
    }

    fn into_subnet(self, global: &JSGlobalObject) -> JsResult<Rule> {
        let prefix = JSValue::js_number(self.prefix as f64);
        let family = family_to_js(global, self.is_ipv6);
        subnet_from_js(global, self.address.into_js(global)?, prefix, family)
    }
}

/// How many of the first `most` bytes are `allowed`, unless none is.
fn length_of_run(text: &[u8], most: usize, allowed: fn(&u8) -> bool) -> Option<usize> {
    let length = text.iter().take(most).take_while(|byte| allowed(byte));
    Some(length.count()).filter(|length| *length > 0)
}

/// `\d{1,3}(?:\.\d{1,3}){3}` or `[0-9a-f:.]{1,45}`, and what follows.
fn split_address(text: &[u8], is_ipv6: bool) -> Option<(&[u8], &[u8])> {
    if is_ipv6 {
        let allowed = |byte: &u8| byte.is_ascii_hexdigit() || matches!(byte, b':' | b'.');
        return Some(text.split_at(length_of_run(text, 45, allowed)?));
    }
    let mut end = length_of_run(text, 3, u8::is_ascii_digit)?;
    for _ in 0..3 {
        let part = text[end..].strip_prefix(b".")?;
        end += 1 + length_of_run(part, 3, u8::is_ascii_digit)?;
    }
    Some(text.split_at(end))
}

enum WrittenRule<'a> {
    Subnet(&'a [u8], &'a [u8]),
    Address(&'a [u8]),
    Range(&'a [u8], &'a [u8]),
}

impl<'a> WrittenRule<'a> {
    /// The regular expressions of `fromJSON()` in lib/internal/blocklist.js, which match anywhere in the text.
    fn find(text: &'a [u8], is_ipv6: bool) -> Option<Self> {
        let behind = |label: &'static [u8]| {
            let family: &[u8] = if is_ipv6 { b": IPv6 " } else { b": IPv4 " };
            (0..text.len()).filter_map(move |start| {
                let (head, rest) = text[start..].split_at_checked(label.len() + family.len())?;
                let (first, second) = head.split_at(label.len());
                let matches = if is_ipv6 {
                    first.eq_ignore_ascii_case(label) && second.eq_ignore_ascii_case(family)
                } else {
                    first == label && second == family
                };
                split_address(matches.then_some(rest)?, is_ipv6)
            })
        };
        let subnet = behind(b"Subnet").find_map(|(network, rest)| {
            let prefix = rest.strip_prefix(b"/")?;
            let digits = length_of_run(prefix, if is_ipv6 { 3 } else { 2 }, u8::is_ascii_digit)?;
            Some(Self::Subnet(network, &prefix[..digits]))
        });
        let address = || Some(Self::Address(behind(b"Address").next()?.0));
        let range = || {
            behind(b"Range").find_map(|(start, rest)| {
                let (end, _) = split_address(rest.strip_prefix(b"-")?, is_ipv6)?;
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
    spans: Vec<Rule>,
}

impl Rules {
    fn len(&self) -> usize {
        self.addresses.len() + self.spans.len()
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

    /// Per-instance random identity; the only token written into the
    /// structured-clone wire. Deserialize maps it back to a live instance via
    /// [`SERIALIZED_REFS`], so the wire never carries a native address and
    /// bytes captured before this instance existed cannot match.
    serialize_nonce: u64,
}

impl BlockList {
    pub(crate) fn constructor() -> RefPtr<Self> {
        RefPtr::new(Self {
            ref_count: bun_ptr::ThreadSafeRefCount::init(),
            da_rules: Guarded::new(Rules::default()),
            estimated_size: AtomicU32::new(0),
            serialize_nonce: {
                let mut n = [0u8; 8];
                bun_boringssl_sys::rand_bytes(&mut n);
                u64::from_ne_bytes(n)
            },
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
            bun_core::handle_oom(rules.addresses.put(address_bits(&address), address));
        });
    }

    pub(crate) fn add_addresses(
        &self,
        cx: &mut JsScope<'_>,
        addresses: JsLocal<'_>,
        family: JsLocal<'_>,
    ) -> JsResult<()> {
        let (global, list, family) = (cx.global(), addresses.to_js(), family.to_js());
        validators::length_of_array(global, list, "addresses")?;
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
        self.change(|rules| rules.spans.push(subnet));
        Ok(())
    }

    pub(crate) fn add_cidrs(&self, cx: &mut JsScope<'_>, cidrs: JsLocal<'_>) -> JsResult<()> {
        let (global, list) = (cx.global(), cidrs.to_js());
        validators::length_of_array(global, list, "cidrs")?;
        let mut parsed = Vec::new();
        while (parsed.len() as u64) < list.get_length(global)? {
            let cidr = list.get_index(global, parsed.len() as u32)?;
            let name = format!("cidrs[{}]", parsed.len());
            parsed.push(Cidr::from_js(global, cidr, &name)?);
        }
        for cidr in parsed {
            let subnet = cidr.into_subnet(global)?;
            self.change(|rules| rules.spans.push(subnet));
        }
        Ok(())
    }

    pub(crate) fn remove_cidr(&self, cx: &mut JsScope<'_>, cidr: JsLocal<'_>) -> JsResult<()> {
        let global = cx.global();
        self.remove_span(&Cidr::from_js(global, cidr.to_js(), "cidr")?.into_subnet(global)?);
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
        if !data.is_array_or_proxy_of_one() {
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
            let find = |is_ipv6| Some((WrittenRule::find(text, is_ipv6)?, is_ipv6));
            let names_ipv6 = || strings::contains(text, b"IPv6");
            let Some((rule, is_ipv6)) = find(false).or_else(|| find(names_ipv6().then_some(true)?))
            else {
                continue;
            };
            let family = family_to_js(global, is_ipv6);
            match rule {
                WrittenRule::Subnet(network, prefix) => {
                    let digits = prefix.iter().map(|digit| i32::from(digit - b'0'));
                    let prefix = JSValue::from(digits.fold(0, |sum, digit| 10 * sum + digit));
                    let subnet = subnet_from_js(global, to_js(network)?, prefix, family)?;
                    self.change(|rules| rules.spans.push(subnet));
                }
                WrittenRule::Address(address) => {
                    let address = to_js(address)?;
                    self.put_address(sockaddr_from_js(global, address, "address", family)?);
                }
                WrittenRule::Range(start, end) => {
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
        self.change(|rules| rules.spans.push(Rule::Range { start, end }));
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
        self.remove_span(&Rule::Range { start, end });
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
        self.change(|rules| rules.spans.push(subnet));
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
        self.remove_span(&subnet);
        Ok(())
    }

    pub(crate) fn clear(&self) {
        self.change(|rules| *rules = Rules::default());
    }

    pub(crate) fn get_size(&self) -> usize {
        self.da_rules.lock().len()
    }

    fn remove_span(&self, span: &Rule) {
        self.change(|rules| {
            if let Some(index) = rules.spans.iter().rposition(|it| it == span) {
                rules.spans.remove(index);
            }
        });
    }

    fn change(&self, change: impl FnOnce(&mut Rules)) {
        let mut rules = self.da_rules.lock();
        change(&mut rules);
        let size = rules.len().saturating_mul(size_of::<Rule>());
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
            || rules.spans.iter().any(|span| match span {
                Rule::Range { start, end } => {
                    compare(address, start).is_some_and(Ordering::is_ge)
                        && compare(address, end).is_some_and(Ordering::is_le)
                }
                Rule::Subnet { network, prefix } => {
                    let width = if network.as_sin6().is_some() { 128 } else { 32 };
                    let host_bits = width - u32::from(*prefix);
                    (bits ^ address_bits(network))
                        .checked_shr(host_bits)
                        .is_none_or(|rest| rest == 0)
                }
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
        let subnets = rules.spans.iter().rev().filter_map(|span| match span {
            Rule::Subnet { network, prefix } => Some(BunString::create_format(format_args!(
                "Subnet: {} {}/{}",
                network.family().upper(),
                network.text(),
                prefix,
            ))),
            Rule::Range { .. } => None,
        });
        let ranges = rules.spans.iter().rev().filter_map(|span| match span {
            Rule::Range { start, end } => Some(BunString::create_format(format_args!(
                "Range: {} {}-{}",
                start.family().upper(),
                start.text(),
                end.text(),
            ))),
            Rule::Subnet { .. } => None,
        });
        for (i, rule) in addresses.chain(subnets).chain(ranges).enumerate() {
            array.put_index(global, i as u32, rule.into_js(global)?)?;
        }
        Ok(array)
    }
}

// HOST_EXPORT(BlockList__onStructuredCloneSerialize, c)
/// Adds the entry that [`BlockList__onStructuredCloneDestroy`] removes.
pub(crate) fn on_structured_clone_serialize(
    this: RefPtr<crate::node::block_list_impl::BlockList>,
    serializer: &mut bun_jsc::CloneSerializer,
) {
    use bun_io::Write as _;
    let nonce = this.serialize_nonce;
    SERIALIZED_REFS.lock().push((nonce, this));
    _ = serializer.write_int_le(nonce);
}

/// `JSValue::ZERO`: the bytes are not a valid record (the deserializer reports its usual error).
///
/// # Safety
/// `[*ptr, end)` is the unread part of the `SerializedScriptValue`'s buffer.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn BlockList__onStructuredCloneDeserialize(
    global: &JSGlobalObject,
    ptr: &mut *const u8,
    end: *const u8,
) -> JSValue {
    let start = *ptr;
    let total_length: usize = (end as usize) - (start as usize);
    // SAFETY: `[start, end)` spans `total_length` bytes (fn contract).
    let unread = unsafe { bun_core::ffi::slice(start, total_length) };

    let Some((nonce, rest)) = unread.split_first_chunk() else {
        return JSValue::ZERO;
    };
    let nonce = u64::from_le_bytes(*nonce);
    *ptr = rest.as_ptr();

    // One SerializedScriptValue can be deserialized many times (BroadcastChannel): a ref per wrapper.
    let this = {
        let refs = SERIALIZED_REFS.lock();
        let Some((_, this)) = refs.iter().find(|(n, _)| *n == nonce) else {
            return JSValue::ZERO;
        };
        this.clone()
    };
    js::to_js(this, global)
}

/// `~SerializedScriptValue` removes the entry that [`on_structured_clone_serialize`] added.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn BlockList__onStructuredCloneDestroy(this: *mut BlockList) {
    let mut refs = SERIALIZED_REFS.lock();
    let index = refs.iter().position(|(_, it)| it.as_ptr() == this);
    let entry = index.map(|index| refs.swap_remove(index));
    drop(refs);
    drop(entry);
}

enum Rule {
    Range { start: sockaddr, end: sockaddr },
    Subnet { network: sockaddr, prefix: u8 },
}

impl PartialEq for Rule {
    fn eq(&self, other: &Self) -> bool {
        let same = |l: &sockaddr, r| compare(l, r).is_some_and(Ordering::is_eq);
        match (self, other) {
            (Rule::Range { start, end }, Rule::Range { start: s, end: e }) => {
                same(start, s) && same(end, e)
            }
            (
                Rule::Subnet { network, prefix },
                Rule::Subnet {
                    network: n,
                    prefix: p,
                },
            ) => network.family_raw() == n.family_raw() && same(network, n) && prefix == p,
            _ => false,
        }
    }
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
