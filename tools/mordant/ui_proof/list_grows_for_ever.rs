// The length of the list isn't taken as a measure.

#[mordant::ensures(false)]
pub fn fill(list: &mut Vec<u8>) { //~ this loop may not terminate. Add `#[mordant::decreases(..)]` //~ this function never returns
    loop {
        list.push(0);
    }
}
