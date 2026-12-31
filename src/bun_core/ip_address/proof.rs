//! The terms of the `#[mordant::..]` attributes. Only `cargo mordant prove` compiles this.

use core::net::Ipv4Addr;

use mordant_ghost::*;

use super::IpText;

pub(super) fn written(text: &IpText) -> Seq<u8> {
    text.bytes.view().take(int(text.len))
}

#[mordant::decreases(n)]
fn decimal(n: Int) -> Seq<u8> {
    let figure = (48 + n % 10).to();
    if n < 10 {
        Seq::empty().push(figure)
    } else {
        decimal(n / 10).push(figure)
    }
}

/// The IPv4 serializer of <https://url.spec.whatwg.org/#concept-ipv4-serializer>, for the first
/// `count` numbers.
#[mordant::decreases(count)]
pub(super) fn dotted(octets: Seq<u8>, count: Int) -> Seq<u8> {
    if count <= 0 || octets.len() < count {
        Seq::empty()
    } else if count == 1 {
        decimal(int(octets[0]))
    } else {
        let last = decimal(int(octets[count - 1]));
        dotted(octets, count - 1).push(b'.').concat(last)
    }
}

pub(super) fn appends(before: Seq<u8>, text: &IpText, ip: Ipv4Addr, count: Int) -> bool {
    written(text).same(&before.concat(dotted(ip.octets().view(), count)))
}

/// The greatest length of `count` groups with a separator between them.
pub(super) fn most(count: Int, figures: u8) -> Int {
    if count > 0 {
        (int(figures) + 1) * count - 1
    } else {
        int(0)
    }
}

#[mordant::ensures(decimal(int(octet)).same(&{
    let hundreds = if octet >= 100 { Seq::empty().push(b'0' + octet / 100) } else { Seq::empty() };
    let tens = if octet >= 10 { hundreds.push(b'0' + octet / 10 % 10) } else { hundreds };
    tens.push(b'0' + octet % 10)
}))]
pub(super) fn three_figures(octet: u8) {
    assert!(decimal(int(octet) / 10 / 10).len() == 1 && decimal(int(octet) / 10).len() >= 1);
}
