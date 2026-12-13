//! Numbers that are put together or taken apart byte by byte.
use super::World;
use super::alias::Objects;
use super::cfg::Cfg;
use super::func::*;
use super::known::{bits_of, mask_of};
use super::neighbours::{Neighbour, Order};
use crate::ir::*;
use bun_sort::SortByNumber;

const MOST_LEVELS: u32 = 24;
const ZERO_BYTE: Byte = Byte::Number(0);

#[derive(Copy, Clone, PartialEq)]
enum Byte {
    Number(u8),
    /// The value, and which of its bytes.
    Of(V, u8),
}
type Bytes = [Byte; 8];

/// Where a byte lies: in memory at a distance from an address, or in a value.
#[derive(Copy, Clone, PartialEq)]
struct Origin {
    is_in_memory: bool,
    base: V,
    offset: i64,
}

impl Func {
    fn own_bytes(&self, v: V) -> Bytes {
        let zeros = self.known[v].zeros | !mask_of(self.ty(v));
        core::array::from_fn(|i| {
            if zeros >> (i * 8) & 255 == 255 {
                ZERO_BYTE
            } else {
                Byte::Of(v, i as u8)
            }
        })
    }
    fn bytes_in(&self, v: V, depth: u32) -> Bytes {
        let (d, own) = (self.at(v), self.own_bytes(v));
        let (size, number) = (
            bits_of(d.ty) as usize / 8,
            self.constant(d.b * (d.arity() == 2) as u32),
        );
        let by = number.filter(|it| it % 8 == 0).map(|it| it as usize / 8);
        let of = |it: V| self.bytes_in(it, depth - 1);
        let each = |byte: &dyn Fn(usize) -> Byte| {
            core::array::from_fn(|i| if i < size { byte(i) } else { ZERO_BYTE })
        };
        match (d.op, by) {
            (CONST, _) => each(&|i| Byte::Number((d.imm() >> (i * 8)) as u8)),
            _ if depth == 0 || !d.floats() || d.arity() == 0 || self.ty(d.a) > I64 => own,
            (ZEXT | TRUNC, _) => {
                let a = of(d.a);
                each(&|i| a[i])
            }
            (EXT | SEXT, _) => {
                let (a, kept) = (
                    of(d.a),
                    if d.op == EXT {
                        MT_SIZE[d.x as usize] as usize
                    } else {
                        4
                    },
                );
                each(&|i| if i < kept { a[i] } else { own[i] })
            }
            (BSWAP, _) => {
                let (a, count) = (of(d.a), MT_SIZE[d.x as usize] as usize);
                each(&|i| {
                    if i < count {
                        a[count - 1 - i]
                    } else {
                        ZERO_BYTE
                    }
                })
            }
            (SHL..=ROR, Some(by)) => {
                let a = of(d.a);
                each(&|i| match d.op {
                    SHL => i.checked_sub(by).map_or(ZERO_BYTE, |it| a[it]),
                    ROL => a[(i + size - by) % size],
                    ROR => a[(i + by) % size],
                    _ if i + by < size => a[i + by],
                    _ => own[i],
                })
            }
            (AND, _) if let Some(mask) = number => {
                let a = of(d.a);
                each(&|i| {
                    if mask >> (i * 8) & 255 == 255 {
                        a[i]
                    } else {
                        own[i]
                    }
                })
            }
            (OR | XOR | ADD, _) if self.uses[v] == 1 => {
                let (a, b) = (of(d.a), of(d.b));
                let is_apart = |i: usize| a[i] == ZERO_BYTE || b[i] == ZERO_BYTE;
                if d.op == ADD && !(0..size).all(is_apart) {
                    return own;
                }
                each(&|i| {
                    if !is_apart(i) {
                        own[i]
                    } else if a[i] == ZERO_BYTE {
                        b[i]
                    } else {
                        a[i]
                    }
                })
            }
            _ => own,
        }
    }
    fn origin_of(&self, it: Byte) -> Option<Origin> {
        let Byte::Of(v, byte) = it else {
            return None;
        };
        let load = self.is_plain_access(v, LOAD).then(|| self.as_neighbour(v));
        Some(match load.filter(|it| (byte as u32) < it.size) {
            Some(it) => Origin {
                is_in_memory: true,
                base: it.base,
                offset: it.offset.wrapping_add(byte as i64),
            },
            None => Origin {
                is_in_memory: false,
                base: v,
                offset: byte as i64,
            },
        })
    }
    /// They lie in a row. True if that is the other way round.
    fn direction_of(&self, bytes: &[Byte]) -> Option<bool> {
        let first = self.origin_of(bytes[0])?;
        [false, true].into_iter().find(|&is_reversed| {
            bytes.iter().zip(0..).all(|(&it, i)| {
                let offset = first.offset.wrapping_add(if is_reversed { -i } else { i });
                let is_zero_there = || {
                    !first.is_in_memory
                        && offset >= 0
                        && self
                            .own_bytes(first.base)
                            .get(offset as usize)
                            .is_none_or(|&it| it == ZERO_BYTE)
                };
                self.origin_of(it) == Some(Origin { offset, ..first })
                    || (it == ZERO_BYTE && is_zero_there())
            })
        })
    }
}

struct Joiner<'a> {
    f: &'a mut Func,
    c: &'a Cfg,
    world: &'a World<'a>,
    /// As soon as they are needed.
    tools: Option<(Objects<'a>, Order)>,
    /// Up to then, numbers are more useful one by one, and loops are better off with pieces that are alike.
    is_late: bool,
}

fn values_in(bytes: &[Byte]) -> Vec<V> {
    let mut all: Vec<V> = (bytes.iter())
        .filter_map(|&it| {
            if let Byte::Of(v, _) = it {
                Some(v)
            } else {
                None
            }
        })
        .collect();
    all.sort_numbers();
    all.dedup();
    all
}

impl<'a> Joiner<'a> {
    fn with_tools(&mut self) -> (&mut Func, &Objects<'a>, &Order) {
        let (f, c) = (&mut *self.f, self.c);
        let (objects, order) =
            (self.tools).get_or_insert_with(|| (Objects::of(f, c, self.world), Order::of(f, c)));
        (f, objects, order)
    }
    /// A number whose lowest bytes are these 2, 4 or 8, which lie in a row. The others are zero, unless it is a part of a value as it is.
    fn joined(&mut self, bytes: &[Byte], is_reversed: bool) -> Option<V> {
        let ((f, objects, order), count) = (self.with_tools(), bytes.len() as i64);
        let (first, mt) = (
            f.origin_of(bytes[0])?,
            [U8, U16, I32, I64][count.ilog2() as usize],
        );
        let lowest = first.offset - is_reversed as i64 * (count - 1);
        let mut v = if first.is_in_memory {
            let loads = values_in(bytes);
            let fl = (loads.iter()).fold(UNCHANGING, |all, &it| all & f.at(it).fl);
            let distance = f.int(I64, lowest - f.as_neighbour(loads[0]).offset);
            let at = match loads.iter().all(|&it| f.at(it).floats()) {
                true => None,
                false if loads.iter().any(|&it| f.at(it).floats()) => return None,
                false => Some(order.first_load(f, objects, &loads)?),
            };
            let address = f.bin_with(ADD, I64, POINTS, f.at(loads[0]).a, distance);
            let load = Inst::new(LOAD, vt_of(mt), mt, address, 0, 0);
            match at {
                Some(at) => f.insert(f.block_of[at], order.place_of(f, at), load.with(fl | STAYS)),
                None => f.intern(load.with(fl)),
            }
        } else {
            let whole = if count == 8 {
                f.widened(ZEXT, first.base)
            } else {
                first.base
            };
            let (is_inside, shifted) = (
                lowest * 8 < bits_of(f.ty(whole)) as i64,
                (lowest >= 0).then_some(lowest as u32 * 8)?,
            );
            let shifted = is_inside.then(|| f.shift(SHR, whole, shifted))?;
            if f.ty(shifted) == vt_of(mt) {
                shifted
            } else {
                f.un(TRUNC, I32, 0, shifted)
            }
        };
        if is_reversed {
            v = f.un(BSWAP, vt_of(mt), mt, v);
        }
        Some(v)
    }
    fn join_in_sum(&mut self, root: V) -> Option<()> {
        let (f, d) = (&*self.f, *self.f.at(root));
        let (mut work, mut terms) = (vec![root], Vec::new());
        while let Some(v) = work.pop() {
            let it = f.at(v);
            match (it.op, it.ty) == (d.op, d.ty)
                && it.floats()
                && it.fl & POINTS == 0
                && (v == root || f.uses[v] == 1)
                && terms.len() + work.len() < 16
            {
                true => work.extend([it.b, it.a]),
                false => terms.push((v, f.bytes_in(v, MOST_LEVELS))),
            }
        }
        let size = bits_of(d.ty) as usize / 8;
        let windows = [8, 4, 2]
            .into_iter()
            .filter(|&it| it <= size)
            .flat_map(|count| (0..=size - count).map(move |at| at..at + count));
        for window in windows {
            let is_inside =
                |bytes: &Bytes| (0..8).all(|i| window.contains(&i) || bytes[i] == ZERO_BYTE);
            let lowest = |bytes: &Bytes| self.f.origin_of(bytes[window.start]);
            for first in terms
                .iter()
                .filter(|it| is_inside(&it.1))
                .filter_map(|it| lowest(&it.1))
                .collect::<Vec<Origin>>()
            {
                let f = &*self.f;
                let is_kin = |it: &Byte| {
                    *it == ZERO_BYTE
                        || f.origin_of(*it).is_some_and(|it| {
                            (it.is_in_memory, it.base) == (first.is_in_memory, first.base)
                                && it.offset.abs_diff(first.offset) < window.len() as u64
                        })
                };
                let (mut all, mut rest) = ([ZERO_BYTE; 8], Vec::new());
                for (v, bytes) in &terms {
                    if is_inside(bytes)
                        && bytes.iter().all(is_kin)
                        && (0..8).all(|i| all[i] == ZERO_BYTE || bytes[i] == ZERO_BYTE)
                    {
                        all = core::array::from_fn(|i| {
                            if all[i] == ZERO_BYTE {
                                bytes[i]
                            } else {
                                all[i]
                            }
                        });
                    } else {
                        rest.push(*v);
                    }
                }
                let bytes = &all[window.clone()];
                let Some(is_reversed) = f.direction_of(bytes) else {
                    continue;
                };
                let values = values_in(bytes);
                let saves_steps = match first.is_in_memory {
                    true => {
                        values.iter().filter(|&&it| f.uses[it] == 1).count() * 2 > values.len()
                            && (values.len() > 1 || is_reversed)
                    }
                    false => is_reversed,
                };
                if !saves_steps
                    || rest.len() + 2 > terms.len()
                    || !(self.is_late || window.len() > 2 || rest.is_empty())
                    || !may!(f, "join {root}")
                {
                    continue;
                }
                let (f, objects, _) = self.with_tools();
                if objects.leads_to_object(f, root) {
                    return None;
                }
                let Some(joined) = self.joined(bytes, is_reversed) else {
                    continue;
                };
                let f = &mut *self.f;
                let joined = if d.ty == I64 {
                    f.widened(ZEXT, joined)
                } else {
                    joined
                };
                let joined = f.shift(SHL, joined, window.start as u32 * 8);
                let sum = rest
                    .into_iter()
                    .fold(joined, |all, it| f.bin(d.op, d.ty, all, it));
                f.replace(root, sum);
                return Some(());
            }
        }
        None
    }
    /// Of a row, from its beginning. Returns how many have become one.
    fn join_stores(&mut self, row: &[Neighbour], is_whole: bool) -> Option<usize> {
        let mut bytes = Vec::new();
        for it in row.iter().take(16) {
            let (f, value) = (&*self.f, self.f.at(it.v).b);
            let own = match f.at(value).op {
                FCONST => f.at(value).imm().to_le_bytes().map(Byte::Number),
                _ if f.ty(value) > I64 => break,
                _ => f.bytes_in(value, MOST_LEVELS),
            };
            bytes.extend(&own[..it.size as usize]);
        }
        for size in [16, 8, 4, 2].into_iter().filter(|&it| it <= bytes.len()) {
            let (f, bytes) = (&mut *self.f, &bytes[..size]);
            let Some(count) = (2..=row.len()).find(|&it| {
                row[it - 1].offset - row[0].offset + row[it - 1].size as i64 == size as i64
            }) else {
                continue;
            };
            let numbers: Vec<u8> = (bytes.iter())
                .map_while(|&it| {
                    if let Byte::Number(it) = it {
                        Some(it)
                    } else {
                        None
                    }
                })
                .collect();
            let direction = if size <= 8 {
                f.direction_of(bytes)
            } else {
                None
            };
            let are_numbers = numbers.len() == size && self.is_late && {
                let (are_zeros, fits) = (numbers.iter().all(|&it| it == 0), |sign: u8| {
                    numbers[3] >> 7 == sign & 1 && numbers[4..].iter().all(|&it| it == sign)
                });
                match size {
                    16 if f.is_arm64() => !are_zeros && count > 3,
                    16 => are_zeros || count > 2,
                    8 => are_zeros || count > 2 || (!f.is_arm64() && (fits(0) || fits(255))),
                    _ => true,
                }
            };
            let stores: Vec<V> = row[..count].iter().map(|it| it.v).collect();
            if (!are_numbers && direction.is_none())
                || !(self.is_late || size > 2 || (is_whole && count == row.len()))
            {
                continue;
            }
            let (f, objects, order) = self.with_tools();
            let Some(last) = order.last_store(f, objects, &stores) else {
                continue;
            };
            if !may!(f, "join {last}") {
                continue;
            }
            let mt = [U8, U16, I32, I64, V128][size.ilog2() as usize];
            let value = match direction {
                Some(is_reversed) => match self.joined(bytes, is_reversed) {
                    Some(value) => value,
                    None => continue,
                },
                None if size == 16 => f.vector_of_bytes(V128, &numbers),
                None => f.int(
                    vt_of(mt),
                    numbers
                        .iter()
                        .rev()
                        .fold(0, |all, &it| all << 8 | it as i64),
                ),
            };
            let f = &mut *self.f;
            let address = f.at(stores[0]).a;
            stores
                .iter()
                .for_each(|&it| f.insts[it] = Inst::new(NOP, VOID, 0, 0, 0, 0));
            f.insts[last] = Inst::new(STORE, VOID, mt, address, value, 0);
            return Some(count);
        }
        None
    }
}

/// Uses have been counted. A sweep has to follow.
pub(super) fn join_bytes(f: &mut Func, c: &Cfg, world: &World<'_>, is_late: bool) -> bool {
    let moves_bytes = |v: V| {
        matches!(f.at(v).op, SHL..=ROR) && f.constant(f.at(v).b).is_some_and(|it| it % 8 == 0)
    };
    let is_part =
        |v: V| moves_bytes(v) || (matches!(f.at(v).op, AND | ZEXT) && moves_bytes(f.at(v).a));
    let has_part = |v: V| {
        matches!(f.at(v).op, OR | XOR | ADD)
            && f.ty(v) <= I64
            && (is_part(f.at(v).a) || is_part(f.at(v).b))
    };
    let is_sum = |&v: &V| {
        let d = f.at(v);
        f.uses[v] != 0
            && d.floats()
            && (has_part(v) || (matches!(d.op, OR | XOR | ADD) && (has_part(d.a) || has_part(d.b))))
    };
    let sums: Vec<V> = (1..f.first_uncounted).rev().filter(is_sum).collect();
    let rows: Vec<Vec<Neighbour>> = c.order.iter().flat_map(|&b| f.rows_in(b, STORE)).collect();
    if (sums.is_empty() && rows.is_empty()) || f.flags & FN_TWICE != 0 {
        return false;
    }
    let mut it = Joiner {
        f,
        c,
        world,
        tools: None,
        is_late,
    };
    let mut has_changed = false;
    for row in rows {
        let mut rest = &row[..];
        while rest.len() > 1 {
            let count = it.join_stores(rest, rest.len() == row.len());
            has_changed |= count.is_some();
            rest = &rest[count.unwrap_or(1)..];
        }
    }
    let mut is_gone = vec![false; it.f.first_uncounted as usize];
    for v in sums {
        let d = *it.f.at(v);
        if is_gone[v as usize] || it.join_in_sum(v).is_some() {
            has_changed = true;
            for part in [d.a, d.b] {
                is_gone[part as usize] = it.f.uses[part] == 1;
            }
        }
    }
    has_changed
}
