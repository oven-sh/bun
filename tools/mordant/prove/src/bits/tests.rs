use super::*;
use crate::term::Sort;
use std::collections::HashMap;

fn of_bits(value: u128, (bits, signed): Width) -> Big {
    match signed && value >> (bits - 1) == 1 {
        true => Big::new(true, value.wrapping_neg() & ones(bits)),
        false => Big::new(false, value),
    }
}

fn check(terms: &mut Terms, width: Width, a: u128, b: u128) {
    let [one, other, both] = [a, b, a & b].map(|it| terms.big(of_bits(it, width)));
    assert_eq!(bits_of(of_bits(a, width), width), Some(a));
    assert_eq!(terms.masked(width, one, b), both, "{width:?} {a} {b}");
    let claim = terms.bit_and_facts(width, one, other, both);
    assert_eq!(claim, terms.bool(true), "{width:?} {a} {b}");
    let apart = terms.are_disjoint(one, other);
    assert!(
        apart == terms.bool(false) || a & b == 0,
        "{width:?} {a} {b}"
    );
    let sum = terms.add(one, other);
    let either = terms.sub(sum, both);
    assert_eq!(either, terms.big(of_bits(a | b, width)));
    assert_eq!(terms.sub(either, both), terms.big(of_bits(a ^ b, width)));
}

fn draw(state: &mut u128) -> u128 {
    *state = state
        .wrapping_mul(0x2360_ed05_1fc6_5da4_4385_df64_9fcc_f645)
        .wrapping_add(1);
    let all = *state ^ (*state >> 64);
    all >> (*state >> 121) << (*state >> 100 & 63)
}

#[test]
fn each_pair_of_bytes() {
    for width in [(8, false), (8, true)] {
        for a in 0..256 {
            let mut terms = Terms::new();
            (0..256).for_each(|b| check(&mut terms, width, a, b));
        }
    }
}

#[test]
fn random_pairs() {
    let mut state = 7;
    for bits in [16, 32, 64, 128] {
        for iteration in 0..800 {
            let (a, b) = (draw(&mut state), draw(&mut state));
            let flip = |it: u128, by: u32| if iteration & by == 0 { it } else { !it } & ones(bits);
            check(
                &mut Terms::new(),
                (bits, iteration & 1 == 1),
                flip(a, 2),
                flip(b, 4),
            );
        }
    }
}

#[test]
fn zeros_of_random_terms() {
    let (mut state, mut seen) = (11, 0);
    for _ in 0..3000 {
        let mut terms = Terms::new();
        let unknown = terms.bound(Sort::Int);
        let mut all = vec![unknown];
        for _ in 0..5 {
            let mut pick = || (draw(&mut state), state >> 90);
            let (number, at) = (pick().0 & 0xfff0, pick().1 as usize);
            let (one, other) = (all[at % all.len()], all[at / 8 % all.len()]);
            let number = terms.big(Big::new(at & 64 == 0, number));
            all.push(match at / 128 % 6 {
                0 => terms.add(one, other),
                1 => terms.mul(number, one),
                2 => terms.modulo(one, number),
                3 => terms.div(one, number),
                4 => terms.add(one, number),
                _ => {
                    let test = terms.lt(unknown, number);
                    terms.ite(test, one, other)
                }
            });
        }
        let value = terms.int((state >> 70) as i16 as i128);
        for it in all {
            let zeros = terms.zeros(it);
            let run = terms.replaced(it, &mut HashMap::from([(unknown, value)]));
            let found = terms.constant(run).and_then(Big::trailing_zeros);
            assert!(found.is_none_or(|it| zeros <= it));
            seen += usize::from(found.is_some() && zeros > 0);
        }
    }
    assert!(seen > 1000);
}
