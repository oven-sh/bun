// Made by tools/from-rust/bun.sh.
import { floatOf, int, u64, wrapU64 } from "dough";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { numberAbs } from "../rust/formatting.ts";
import { SLOTS } from "./constants-2.ts";
import {
  JD_EPOCH,
  JULIAN_EPOCH_MS,
  MOON_I,
  MOON_L0,
  MOON_N0,
  MOON_P0,
  ONE_DAY,
  PI2,
  SUN_E,
  SUN_ETA_G,
  SUN_OMEGA_G,
  TROPICAL_YEAR,
} from "./tables-3.ts";

/** Returns the sun's longitude and mean anomaly. */
export function astroSun(day: number): [number, number] {
  const angle: number = (PI2 / TROPICAL_YEAR) * day;
  const angle2: number = angle - PI2 * Math.floor(+(angle / PI2)) + SUN_ETA_G - SUN_OMEGA_G;
  const meanAnomaly: number = angle2 - PI2 * Math.floor(+(angle2 / PI2));
  let e: number = meanAnomaly;
  let delta: number = floatOf(0x7ff0000000000000n);
  while (numberAbs(+delta) > 0.00001) {
    delta = e - SUN_E * Math.sin(+e) - meanAnomaly;
    e -= delta / (1 - SUN_E * Math.cos(+e));
  }
  const trueAnomaly: number = 2 * Math.atan(+(Math.tan(+(e / 2)) * Math.sqrt(+((1 + SUN_E) / (1 - SUN_E)))));
  const angle3: number = trueAnomaly + SUN_OMEGA_G;
  return [angle3 - PI2 * Math.floor(+(angle3 / PI2)), meanAnomaly];
}

/** Returns the angle between the ecliptic longitudes of the moon and the sun. */
export function astroMoonAge(time: number): number {
  const day: number = (time - JULIAN_EPOCH_MS) / ONE_DAY - JD_EPOCH;
  const x: [number, number] = astroSun(day);
  const sunLongitude2: number = x[0];
  const meanAnomalySun: number = x[1];
  const sinSun: number = Math.sin(+meanAnomalySun);
  const angle: number = ((13.1763966 * floatOf(0x400921fb54442d18n)) / 180) * day + MOON_L0;
  const meanLongitude: number = angle - PI2 * Math.floor(+(angle / PI2));
  const angle2: number = meanLongitude - ((0.1114041 * floatOf(0x400921fb54442d18n)) / 180) * day - MOON_P0;
  let meanAnomaly: number = angle2 - PI2 * Math.floor(+(angle2 / PI2));
  const evection: number = ((1.2739 * floatOf(0x400921fb54442d18n)) / 180) * Math.sin(+(2 * (meanLongitude - sunLongitude2) - meanAnomaly));
  const annual: number = ((0.1858 * floatOf(0x400921fb54442d18n)) / 180) * sinSun;
  const a3: number = ((0.37 * floatOf(0x400921fb54442d18n)) / 180) * sinSun;
  meanAnomaly += evection - annual - a3;
  const center: number = ((6.2886 * floatOf(0x400921fb54442d18n)) / 180) * Math.sin(+meanAnomaly);
  const a4: number = ((0.214 * floatOf(0x400921fb54442d18n)) / 180) * Math.sin(+(2 * meanAnomaly));
  let longitude: number = meanLongitude + evection + center - annual + a4;
  const more: number = ((0.6583 * floatOf(0x400921fb54442d18n)) / 180) * Math.sin(+(2 * (longitude - sunLongitude2)));
  longitude += more;
  const angle3: number = MOON_N0 - ((0.0529539 * floatOf(0x400921fb54442d18n)) / 180) * day;
  const node: number = angle3 - PI2 * Math.floor(+(angle3 / PI2)) - ((0.16 * floatOf(0x400921fb54442d18n)) / 180) * sinSun;
  const y: number = Math.sin(+(longitude - node));
  const x2: number = Math.cos(+(longitude - node));
  const angle4: number = Math.atan2(+(y * Math.cos(+MOON_I)), +x2) + node - sunLongitude2;
  return angle4 - PI2 * Math.floor(+(angle4 / PI2));
}

/** Returns the next or the previous time at which `angle_at` equals `desired`, accurate to a minute. */
export function timeOfAngle(angleAt: (a: number) => number, start: number, desired: number, periodDays: number, next: boolean): number {
  const period: number = periodDays * ONE_DAY;
  outer: for (;;) {
    let lastAngle: number = angleAt(start);
    const angle: number = desired - lastAngle;
    let delta: number = ((angle - PI2 * Math.floor(+(angle / PI2)) + (next ? 0 : -PI2)) * period) / PI2;
    let time: number = start + Math.ceil(+delta);
    for (;;) {
      const angle2: number = angleAt(time);
      const angle3: number = desired - angle2 + floatOf(0x400921fb54442d18n);
      const x2: number = angle3 - PI2 * Math.floor(+(angle3 / PI2)) - floatOf(0x400921fb54442d18n);
      const x: number = delta;
      const angle4: number = angle2 - lastAngle + floatOf(0x400921fb54442d18n);
      const correction: number = x2 * numberAbs(+(x / (angle4 - PI2 * Math.floor(+(angle4 / PI2)) - floatOf(0x400921fb54442d18n))));
      if (numberAbs(+correction) > numberAbs(+delta)) {
        const step: number = Math.ceil(+(period / 8));
        start += next ? step : -step;
        continue outer;
      }
      delta = correction;
      lastAngle = angle2;
      time += Math.ceil(+delta);
      if (numberAbs(+delta) > 60000) continue;
      return time;
    }
  }
}

/** The value 0 marks an empty slot. */
export function calendarCacheGet(calendarCache: Lasting<u64[]>, key: i32): i32 | null {
  const at = (key >>> 0) % SLOTS;
  const self: One<u64> | null = at < 1024 ? oneOf<u64>(calendarCache, at) : null;
  if (self === null) return null;
  const entry: u64 = self[0];
  return (int((entry >> 32n) & 0xffffffffn) | 0) === key && (int(entry & 0xffffffffn) | 0) !== 0 ? int(entry & 0xffffffffn) | 0 : null;
}

export function calendarCachePut(calendarCache: Lasting<u64[]>, key: i32, value: i32): void {
  const at = (key >>> 0) % SLOTS;
  const self: One<u64> | null = at < 1024 ? oneOf<u64>(calendarCache, at) : null;
  if (self !== null) {
    self[0] = wrapU64(u64(key >>> 0) << 32n) | u64(value >>> 0);
    return;
  }
}
