/** Enough for the longest array, or nothing. */
export function $addressesLeft(): int {
  return $H.fits(8589934592) ? 17179869184 : 0;
}

export function $hasRoomFor(bytes: number): boolean {
  return $H.fits(bytes);
}
