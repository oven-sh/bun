//! Turns variables into values.
use super::cfg::{Cfg, Lists};
use super::func::*;
use crate::ir::*;

/// Where a call returns once more, it has to find what may have changed since the first time.
pub(super) fn keep_in_memory_what_is_needed_twice(f: &mut Func, c: &Cfg) {
    let returns_twice = |&v: &V| f.at(v).op == CALL && f.at(v).x & CALL_TWICE != 0;
    let calls = c
        .order
        .iter()
        .filter(|&&b| f.block(b).insts.iter().any(returns_twice));
    let resumes: Vec<B> = calls.flat_map(|&b| &f.block(b).succs).copied().collect();
    let mut stays = vec![false; f.vars.len()];
    let (mut is_written, mut seen_for) = (vec![false; f.vars.len()], vec![NONE; f.blocks.len()]);
    let mut work = resumes.clone();
    while let Some(b) = work.pop() {
        if core::mem::replace(&mut seen_for[b as usize], NONE - 1) == NONE {
            let writes = f
                .block(b)
                .insts
                .iter()
                .map(|&v| f.at(v))
                .filter(|d| d.op == SET);
            writes.for_each(|d| is_written[d.a as usize] = true);
            work.extend(&f.block(b).succs);
        }
    }
    for var in (0..f.vars.len() as u32).filter(|&it| is_written[it as usize]) {
        work.clone_from(&resumes);
        while let Some(b) = work.pop() {
            if core::mem::replace(&mut seen_for[b as usize], var) == var {
                continue;
            }
            let mut insts = f.block(b).insts.iter().map(|&v| f.at(v));
            match insts.find(|d| matches!(d.op, GET | SET) && d.a == var) {
                Some(d) => stays[var as usize] |= d.op == GET,
                None => work.extend(&f.block(b).succs),
            }
        }
    }
    keep_in_memory(f, c, &stays);
}

pub(super) fn keep_in_memory(f: &mut Func, c: &Cfg, stays: &[bool]) {
    let slot = |(var, &stays): (usize, &bool)| {
        stays.then(|| {
            let size = MT_SIZE[f.vars[var] as usize] as u32;
            let slot = f.new_slot(size, size.min(16), 0);
            f.slot(slot)
        })
    };
    let addresses: Vec<Option<V>> = stays.iter().enumerate().map(slot).collect();
    for &b in &c.order {
        for i in 0..f.block(b).insts.len() {
            let v = f.block(b).insts[i];
            let d = *f.at(v);
            if let (GET | SET, Some(&Some(address))) = (d.op, addresses.get(d.a as usize)) {
                let ty = f.vars[d.a as usize];
                f.insts[v] = match d.op {
                    GET => Inst::new(LOAD, ty, ty, address, 0, 0).with(STAYS | VOLATILE),
                    _ if ty > V128 && d.b == f.zero(ty) => {
                        Inst::new(ZERO, VOID, 0, address, 0, MT_SIZE[ty as usize] as u32)
                    }
                    _ => Inst::new(STORE, VOID, ty, address, d.b, 0).with(VOLATILE),
                };
            }
        }
    }
}

/// What `GET` has yielded is merely replaced.
pub(super) fn rename(f: &mut Func, c: &Cfg) {
    let (variables, blocks) = (f.vars.len(), f.blocks.len());
    let (mut written, mut read) = (Vec::new(), Vec::new());
    let mut seen_in = vec![[NONE; 2]; variables];
    for &b in &c.order {
        for &v in &f.block(b).insts {
            let d = f.at(v);
            if d.op == SET && seen_in[d.a as usize][0] != b {
                seen_in[d.a as usize][0] = b;
                written.push([d.a, b]);
            } else if d.op == GET && !seen_in[d.a as usize].contains(&b) {
                seen_in[d.a as usize][1] = b;
                read.push([d.a, b]);
            }
        }
    }
    let (written, read) = (Lists::of(variables, &written), Lists::of(variables, &read));
    let frontiers = c.frontiers(f);
    let [mut writes, mut is_live, mut joins] = [(); 3].map(|()| vec![NONE; blocks]);
    let (first_new, mut work) = (f.insts.n(), Vec::new());
    for var in 0..variables as u32 {
        let (written, read) = (written.at(var), read.at(var));
        let is_settled = |&only: &B| read.iter().all(|&b| b != only && c.dominates(only, b));
        if read.is_empty() || written.is_empty() || (written.len() == 1 && is_settled(&written[0]))
        {
            continue;
        }
        written.iter().for_each(|&b| writes[b as usize] = var);
        read.iter().for_each(|&b| is_live[b as usize] = var);
        work.extend(read);
        while let Some(b) = work.pop() {
            for &p in &f.block(b).preds {
                if is_live[p as usize] != var && writes[p as usize] != var {
                    is_live[p as usize] = var;
                    work.push(p);
                }
            }
        }
        work.extend(written);
        while let Some(b) = work.pop() {
            for &to in frontiers.at(b) {
                if joins[to as usize] == var || is_live[to as usize] != var {
                    continue;
                }
                joins[to as usize] = var;
                let phi = f.new_phi(to, f.vars[var as usize]);
                f.insts[phi].c = var;
                if let Ok(at) = f.known_of_vars.binary_search_by_key(&var, |it| it.0) {
                    f.known[phi] = f.known_of_vars[at].1;
                }
                if writes[to as usize] != var {
                    work.push(to);
                }
            }
        }
    }

    let mut values = vec![0; variables];
    let (mut former, mut above) = (Vec::new(), Vec::new());
    for &b in &c.walk {
        while let Some(&(other, count)) = above.last()
            && !c.dominates(other, b)
        {
            above.pop();
            for (var, value) in former.drain(count..).rev() {
                values[var as usize] = value;
            }
        }
        above.push((b, former.len()));
        let mut set = |values: &mut [V], var: u32, value: V| {
            former.push((var, core::mem::replace(&mut values[var as usize], value)));
        };
        for &phi in f.block(b).phis.iter().filter(|&&it| it >= first_new) {
            set(&mut values, f.at(phi).c, phi);
        }
        let mut insts = core::mem::take(&mut f.block_mut(b).insts);
        insts.retain(|&v| {
            let d = *f.at(v);
            if d.op == SET {
                set(&mut values, d.a, f.find(d.b));
            } else if d.op == GET {
                f.has_made_up_values |= values[d.a as usize] == 0;
                let value = match values[d.a as usize] {
                    0 => f.zero(d.ty),
                    value => value,
                };
                f.replace(v, value);
            }
            !matches!(d.op, GET | SET)
        });
        f.block_mut(b).insts = insts;
        for i in 0..f.block(b).succs.len() {
            let to = f.block(b).succs[i];
            if f.block(to).phis.last().is_none_or(|&it| it < first_new) {
                continue;
            }
            let index = f.index_of_pred(to, b);
            for at in (0..f.block(to).phis.len()).rev() {
                let phi = f.block(to).phis[at];
                if phi < first_new {
                    break;
                }
                f.has_made_up_values |= values[f.at(phi).c as usize] == 0;
                f.set_incoming(phi, index, values[f.at(phi).c as usize]);
            }
        }
    }
    f.vars.clear();
    f.known_of_vars.clear();
}
