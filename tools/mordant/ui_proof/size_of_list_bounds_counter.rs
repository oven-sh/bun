#[mordant::ensures(result.len() == count)]
fn zeros(count: usize) -> Vec<u8> {
    let mut list = Vec::new();
    for _ in 0..count {
        list.push(0);
    }
    list
}

#[mordant::ensures(result <= isize::MAX as usize && result == count)]
fn size(count: usize) -> usize {
    zeros(count).len()
}

#[mordant::ensures(true)]
pub fn never_ends(from: usize, to: usize) {
    let mut made = 0; //~ this loop may not terminate. Add `#[mordant::decreases(..)]`
    while from < to {
        made = size(made) + 1;
    }
}
