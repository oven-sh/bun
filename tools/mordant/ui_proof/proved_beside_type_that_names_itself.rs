use std::marker::PhantomData;

pub struct Marker(PhantomData<*const Self>, [Box<Self>; 0]);

pub fn marker() -> Option<Marker> {
    Some(Marker(PhantomData, []))
}

#[mordant::ensures(result == 3)]
pub fn three() -> u8 {
    3
}
//~ note: `proved_beside_type_that_names_itself`: proved 1 function(s), and checked 0 caller(s)
