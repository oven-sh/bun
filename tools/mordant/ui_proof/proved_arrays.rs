#[mordant::ensures(!result || (1 <= x && x <= 3))]
pub fn is_listed(x: u8) -> bool {
    for b in [1u8, 2, 3] {
        if b == x {
            return true;
        }
    }
    false
}

#[mordant::ensures(result[2] == a[2] as u16)]
pub fn widened(a: [u8; 4]) -> [u16; 4] {
    core::array::from_fn(|at| u16::from(a[at]))
}

#[mordant::ensures(result[0] == a[1])]
pub fn middle(a: [u8; 4]) -> [u8; 2] {
    let [_, mid @ .., _] = a;
    mid
}

#[mordant::ensures(int(result) == int(ip.octets()[14]) * 256 + int(ip.octets()[15]))]
pub fn port(ip: core::net::Ipv6Addr) -> u16 {
    ip.segments()[7]
}

#[mordant::ensures(result == (v.len() >= 2) && (!result || v[0] == 7))]
pub fn first(v: &mut [u8]) -> bool {
    if let Some(c) = v.first_chunk_mut::<2>() {
        c[0] = 7;
        true
    } else {
        false
    }
}

#[mordant::ensures(v.len() < 2 || result == (v.len() - 2, v[v.len() - 1]))]
pub fn last(v: &[u8]) -> (usize, u8) {
    v.split_last_chunk::<2>()
        .map_or((0, 0), |(rest, end)| (rest.len(), end[1]))
}

#[mordant::ensures(v.len() < 3 || v[v.len() - 2] == 7 && v[0] == old(v[0]))]
pub fn before_last(v: &mut [u8]) {
    if let Some(end) = v.last_chunk_mut::<2>() {
        end[0] = 7;
    }
}
//~ note: `proved_arrays`: proved 7 function(s), and checked 0 caller(s)
//~ assumed: the built-in model of mordant_model::arrays::array_at
//~ assumed: the built-in model of mordant_model::arrays::array_from_fn
//~ assumed: the built-in model of mordant_model::arrays::array_into_iter
//~ assumed: the built-in model of mordant_model::arrays::array_next
//~ assumed: the built-in model of mordant_model::arrays::build
//~ assumed: the built-in model of mordant_model::arrays::first_chunk_mut
//~ assumed: the built-in model of mordant_model::arrays::first_chunk_mut::{closure#0}
//~ assumed: the built-in model of mordant_model::arrays::last_chunk_mut
//~ assumed: the built-in model of mordant_model::arrays::require_no_drop_code
//~ assumed: the built-in model of mordant_model::arrays::segments
//~ assumed: the built-in model of mordant_model::arrays::segments::{closure#0}
//~ assumed: the built-in model of mordant_model::arrays::split_last_chunk
//~ assumed: the built-in model of mordant_model::arrays::take
