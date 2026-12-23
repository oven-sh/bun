use std::cell::Cell;

pub struct Counted<'a>(&'a Cell<u8>);

impl Drop for Counted<'_> {
    fn drop(&mut self) {
        self.0.set(self.0.get().wrapping_add(1));
    }
}

#[mordant::requires(drops.get() == 0)]
#[mordant::ensures(drops.get() == 2)]
fn first(drops: &Cell<u8>) {
    [Counted(drops)].into_iter().next(); //~ not supported by `prove`: moving items with a `Drop` impl out of an array, inside `mordant_model::arrays::array_into_iter` //~ reached through `array_items_with_drop::first` -> `mordant_model::arrays::array_into_iter`
}
