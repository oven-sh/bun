#[mordant::ensures(result.len() == count)]
fn zeros(count: usize) -> Vec<u8> {
    let mut list = Vec::new();
    for _ in 0..count {
        list.push(0);
    }
    list
}

#[mordant::ensures(true)]
fn never_ends(from: usize, to: usize) {
    let mut made = 0; //~ this loop may not terminate. Add `#[mordant::decreases(..)]`
    while from < to {
        let _list = zeros(made);
        made += 1;
    }
}
