#[mordant::requires(at < all.len())] //~ not proved //~ not proved //~ not proved
fn item(all: &[u32], at: usize) -> u32 {
    all[at]
}

pub fn letter(all: &[u32; 256], text: &str) -> Option<u32> {
    Some(item(all, text.chars().next()? as usize)) //~ `requires` of `item` may not hold //~ counterexample
}

pub fn missing(all: &[u32]) -> Option<u32> {
    Some(item(all, all.binary_search(&3).err()?)) //~ `requires` of `item` may not hold //~ counterexample
}

pub fn retained(all: &mut Vec<u32>) -> u32 {
    if all.is_empty() {
        return 0;
    }
    all.retain(|&it| it != 0);
    item(all, 0) //~ `requires` of `item` may not hold //~ counterexample
}

pub fn own_unsafe_call(all: &[u32], at: Option<usize>) -> usize {
    item(&[all.len() as u32], 0);
    unsafe { at.unwrap_unchecked() } //~ code marked unreachable may be reached //~ counterexample
}
