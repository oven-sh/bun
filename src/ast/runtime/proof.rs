#![allow(dead_code)]

use mordant_ghost::*;

use super::Imports;

#[mordant::decreases(one.len())]
fn precedes(one: Seq<u8>, other: Seq<u8>) -> bool {
    if one.len() == 0 || other.len() == 0 {
        one.len() < other.len()
    } else if one[0] == other[0] {
        precedes(one.skip(1), other.skip(1))
    } else {
        one[0] < other[0]
    }
}

#[mordant::ensures({
    let (names, places) = (Imports::ALL.view(), Imports::ALL_SORTED_INDEX.view());
    places.len() == names.len()
        && forall(0, names.len(), |one| forall(0, names.len(), |other| {
            int(places[one]) < names.len()
                && (one == other || places[one] != places[other])
                && precedes(names[one].view(), names[other].view()) == (places[one] < places[other])
        }))
})]
fn sorted_index_is_the_place_in_sorted_order() {}
