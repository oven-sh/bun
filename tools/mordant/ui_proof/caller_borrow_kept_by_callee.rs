use std::cell::Cell;

#[mordant::requires(count.get() > 0)] //~ not proved
fn share(count: &Cell<u8>) -> u8 {
    100 / count.get()
}

type Slot<'a> = Option<&'a Cell<u8>>;

fn watch<'a, 'b>(all: &mut Vec<&'a Cell<Slot<'b>>>, slot: &'a mut Slot<'b>) {
    all.push(Cell::from_mut(slot));
}

pub fn caller() -> u8 {
    let (mut slot, mut all) = (None, Vec::new());
    watch(&mut all, &mut slot);
    let count = Cell::new(1);
    all[0].set(Some(&count));
    match slot {
        Some(seen) if seen.get() > 0 => {
            count.set(0);
            share(seen) //~ `requires` of `share` may not hold, because an earlier call may write any cell (`watch`)
        }
        _ => 0,
    }
}
