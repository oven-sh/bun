// See engine/host/guests.ts

function rehearse(seconds: string | undefined): void {
  if (seconds === undefined) return;
  if (castShadow([1, 2], "", Number(seconds) >>> 0, false, false) !== 1) awaitShadows(), $exitWith(0);
  if ($mentions("%writes")) $beginToPretend();
  $print(2, "rehearses\n");
}

process.argv[0] = $pathOfHost() ?? process.argv[0];
rehearse(getenv("DOUGH_REHEARSE"));
