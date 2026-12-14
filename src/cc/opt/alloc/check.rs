//! Follows the values from place to place.
use super::*;
use bun_sort::SortByNumber;

/// The places, in order, and the values that they hold.
type State = Vec<(Loc, R)>;

/// What has no value may be looked for anywhere.
fn holds(state: &State, loc: Loc, set: R) -> bool {
    state.binary_search(&(loc, set)).is_ok() || state.binary_search(&(NOWHERE, set)).is_ok()
}
fn note(state: &mut State, loc: Loc, set: R) {
    if let Err(at) = state.binary_search(&(loc, set)) {
        state.insert(at, (loc, set));
    }
}

pub(in crate::opt) fn check(code: &Code, machine: &Machine, [values, sets]: &[Vec<Operand>; 2]) {
    let as_remade = |v: R| match code.registers.get(v as usize) {
        Some(it) if it.remade_by != 0 => REMADE | (it.remade_by - 1),
        _ => v,
    };
    let mut lost = vec![[0; 2]; code.insts.len()];
    code.clobbers
        .iter()
        .for_each(|it| lost[it.0 as usize] = it.1);
    let mut left: Vec<Option<State>> = vec![None; code.blocks.len()];
    let (mut has_changed, mut is_last, mut turns) = (true, false, 0);
    while !is_last {
        turns += 1;
        is_last = !core::mem::take(&mut has_changed) || turns == 100;
        for (b, block) in code.blocks.iter().enumerate() {
            let known: Vec<&State> = block
                .preds
                .iter()
                .flat_map(|&p| &left[p as usize])
                .collect();
            let mut state: State = known.iter().copied().flatten().copied().collect();
            state.sort_numbers();
            state.dedup();
            state.retain(|it| known.iter().all(|s| holds(s, it.0, it.1)));
            for (d, i) in code.insts[block.first as usize..block.end as usize]
                .iter()
                .zip(block.first..)
            {
                let all = code.operands_of(d);
                if matches!(d.op, MOVE | EXCHANGE) {
                    let [to, from] = [all[0].r, all[1].r];
                    let at = |loc: Loc| state.iter().filter(move |it| it.0 == loc).map(|it| it.1);
                    let (mut new, old): (Vec<R>, Vec<R>) = (at(from).collect(), at(to).collect());
                    if from >= REMADE {
                        new = vec![from];
                    } else if to >= IN_SLOT && from >= IN_SLOT {
                        state.retain(|it| it.0 != machine.scratch_vector as Loc);
                    }
                    state.retain(|it| it.0 != to && (d.op == MOVE || it.0 != from));
                    new.into_iter().for_each(|it| note(&mut state, to, it));
                    if d.op == EXCHANGE {
                        old.into_iter().for_each(|it| note(&mut state, from, it));
                    }
                    continue;
                }
                let named = all.iter().zip(&values[d.first as usize..]);
                if d.op == COPIES {
                    // The moves are ahead of it.
                    let mut places = State::new();
                    let pairs = values[d.first as usize..][..d.imm as usize].as_chunks().0;
                    for [to, from] in pairs {
                        let those = state.iter().filter(|it| it.1 == as_remade(from.r));
                        places.extend(those.map(|it| (it.0, to.r)));
                    }
                    state.retain(|it| pairs.iter().all(|pair| pair[0].r != it.1));
                    places.iter().for_each(|it| note(&mut state, it.0, it.1));
                    continue;
                }
                let [early, late] = lost[i as usize];
                let is_lost =
                    |loc: Loc, registers: u64| loc < 64 && registers & one(loc as u8) != 0;
                let with_sets = named.clone().zip(&sets[d.first as usize..]);
                for ((it, value), set) in with_sets.filter(|it| it.0.0.how & USE != 0 && is_last) {
                    let is_there = it.r >= REMADE || holds(&state, it.r, as_remade(value.r));
                    assert!(is_there, "block {b}, {i}: {} is not at {:x}", value.r, it.r);
                    assert!(
                        it.r < IN_SLOT || it.how & OR_MEMORY != 0,
                        "block {b}, {i}: memory"
                    );
                    assert!(
                        it.how & FIXED != 0 || !is_lost(it.r, early),
                        "block {b}, {i}: lost"
                    );
                    let is_apart = |o: &Operand| o.how & DEF != 0 && (o.how | it.how) & APART != 0;
                    let shares = all.iter().zip(&sets[d.first as usize..]).any(|(o, s)| {
                        is_apart(o)
                            && o.r == it.r
                            && o.how & it.how & FIXED == 0
                            && (s.r != set.r || it.how & FIXED != 0)
                    });
                    assert!(!shares, "block {b}, {i}: not apart");
                }
                let is_damaged = |&(loc, value): &(Loc, R)| {
                    let is_wide = |it: &Register| it.ty > machine.widest_saved;
                    late & one(machine.stack_pointer) != 0
                        && loc < IN_SLOT
                        && code.registers.get(value as usize).is_some_and(is_wide)
                };
                state.retain(|it| {
                    !is_lost(it.0, early | late)
                        && it.0 != machine.scratch_vector as Loc
                        && !is_damaged(it)
                });
                for (it, value) in named.filter(|it| it.0.how & DEF != 0) {
                    state.retain(|other| other.0 != it.r && other.1 != value.r);
                    note(&mut state, it.r, as_remade(value.r));
                }
            }
            for &set in &block.undefined {
                state.retain(|it| it.1 != set);
                note(&mut state, NOWHERE, set);
            }
            has_changed |= left[b].as_ref() != Some(&state);
            left[b] = Some(state);
        }
    }
}
