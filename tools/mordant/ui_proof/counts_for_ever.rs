#[mordant::ensures(false)]
pub fn fill(out: &mut Vec<u8>) { //~ this function never returns
    let mut count = 0usize; //~ this loop may not terminate. Add `#[mordant::decreases(..)]`
    loop {
        out.push(0);
        count += 1;
    }
}

#[mordant::ensures(true)]
pub fn chase(out: &mut Vec<u8>) {
    let mut at = 0; //~ this loop may not terminate. Add `#[mordant::decreases(..)]`
    while at < out.len() {
        out.push(0);
        at += 1;
    }
}
