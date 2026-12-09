// Made by tools/from-rust/bun.sh.
"use on demand";
import "./tables-3.ts";
import { unreachable } from "../rust/core.ts";
import { bytesOf, kept } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { PackedStrs2393915 } from "./records-7.ts";

/** Type and subtype of each built-in unit but the currencies. */
export const BUILT_IN_KEYS: Pinned<PackedStrs2393915> = ((): Pinned<PackedStrs2393915> => {
  let end: u16 = 0;
  end = (end + ("acceleration/g-force".length & 0xffff)) & 0xffff;
  const x = end;
  end = (end + ("acceleration/meter-per-square-second".length & 0xffff)) & 0xffff;
  const x2 = end;
  end = (end + ("angle/arc-minute".length & 0xffff)) & 0xffff;
  const x3 = end;
  end = (end + ("angle/arc-second".length & 0xffff)) & 0xffff;
  const x4 = end;
  end = (end + ("angle/degree".length & 0xffff)) & 0xffff;
  const x5 = end;
  end = (end + ("angle/radian".length & 0xffff)) & 0xffff;
  const x6 = end;
  end = (end + ("angle/revolution".length & 0xffff)) & 0xffff;
  const x7 = end;
  end = (end + ("angle/steradian".length & 0xffff)) & 0xffff;
  const x8 = end;
  end = (end + ("area/acre".length & 0xffff)) & 0xffff;
  const x9 = end;
  end = (end + ("area/bu-jp".length & 0xffff)) & 0xffff;
  const x10 = end;
  end = (end + ("area/cho".length & 0xffff)) & 0xffff;
  const x11 = end;
  end = (end + ("area/dunam".length & 0xffff)) & 0xffff;
  const x12 = end;
  end = (end + ("area/hectare".length & 0xffff)) & 0xffff;
  const x13 = end;
  end = (end + ("area/se-jp".length & 0xffff)) & 0xffff;
  const x14 = end;
  end = (end + ("area/square-centimeter".length & 0xffff)) & 0xffff;
  const x15 = end;
  end = (end + ("area/square-foot".length & 0xffff)) & 0xffff;
  const x16 = end;
  end = (end + ("area/square-inch".length & 0xffff)) & 0xffff;
  const x17 = end;
  end = (end + ("area/square-kilometer".length & 0xffff)) & 0xffff;
  const x18 = end;
  end = (end + ("area/square-meter".length & 0xffff)) & 0xffff;
  const x19 = end;
  end = (end + ("area/square-mile".length & 0xffff)) & 0xffff;
  const x20 = end;
  end = (end + ("area/square-yard".length & 0xffff)) & 0xffff;
  const x21 = end;
  end = (end + ("concentr/item".length & 0xffff)) & 0xffff;
  const x22 = end;
  end = (end + ("concentr/karat".length & 0xffff)) & 0xffff;
  const x23 = end;
  end = (end + ("concentr/katal".length & 0xffff)) & 0xffff;
  const x24 = end;
  end = (end + ("concentr/milligram-ofglucose-per-deciliter".length & 0xffff)) & 0xffff;
  const x25 = end;
  end = (end + ("concentr/millimole-per-liter".length & 0xffff)) & 0xffff;
  const x26 = end;
  end = (end + ("concentr/mole".length & 0xffff)) & 0xffff;
  const x27 = end;
  end = (end + ("concentr/ofglucose".length & 0xffff)) & 0xffff;
  const x28 = end;
  end = (end + ("concentr/part".length & 0xffff)) & 0xffff;
  const x29 = end;
  end = (end + ("concentr/part-per-1e6".length & 0xffff)) & 0xffff;
  const x30 = end;
  end = (end + ("concentr/part-per-1e9".length & 0xffff)) & 0xffff;
  const x31 = end;
  end = (end + ("concentr/percent".length & 0xffff)) & 0xffff;
  const x32 = end;
  end = (end + ("concentr/permille".length & 0xffff)) & 0xffff;
  const x33 = end;
  end = (end + ("concentr/permyriad".length & 0xffff)) & 0xffff;
  const x34 = end;
  end = (end + ("consumption/liter-per-100-kilometer".length & 0xffff)) & 0xffff;
  const x35 = end;
  end = (end + ("consumption/liter-per-kilometer".length & 0xffff)) & 0xffff;
  const x36 = end;
  end = (end + ("consumption/mile-per-gallon".length & 0xffff)) & 0xffff;
  const x37 = end;
  end = (end + ("consumption/mile-per-gallon-imperial".length & 0xffff)) & 0xffff;
  const x38 = end;
  end = (end + ("digital/bit".length & 0xffff)) & 0xffff;
  const x39 = end;
  end = (end + ("digital/byte".length & 0xffff)) & 0xffff;
  const x40 = end;
  end = (end + ("digital/gigabit".length & 0xffff)) & 0xffff;
  const x41 = end;
  end = (end + ("digital/gigabyte".length & 0xffff)) & 0xffff;
  const x42 = end;
  end = (end + ("digital/kilobit".length & 0xffff)) & 0xffff;
  const x43 = end;
  end = (end + ("digital/kilobyte".length & 0xffff)) & 0xffff;
  const x44 = end;
  end = (end + ("digital/megabit".length & 0xffff)) & 0xffff;
  const x45 = end;
  end = (end + ("digital/megabyte".length & 0xffff)) & 0xffff;
  const x46 = end;
  end = (end + ("digital/petabyte".length & 0xffff)) & 0xffff;
  const x47 = end;
  end = (end + ("digital/terabit".length & 0xffff)) & 0xffff;
  const x48 = end;
  end = (end + ("digital/terabyte".length & 0xffff)) & 0xffff;
  const x49 = end;
  end = (end + ("duration/century".length & 0xffff)) & 0xffff;
  const x50 = end;
  end = (end + ("duration/day".length & 0xffff)) & 0xffff;
  const x51 = end;
  end = (end + ("duration/day-person".length & 0xffff)) & 0xffff;
  const x52 = end;
  end = (end + ("duration/decade".length & 0xffff)) & 0xffff;
  const x53 = end;
  end = (end + ("duration/fortnight".length & 0xffff)) & 0xffff;
  const x54 = end;
  end = (end + ("duration/hour".length & 0xffff)) & 0xffff;
  const x55 = end;
  end = (end + ("duration/microsecond".length & 0xffff)) & 0xffff;
  const x56 = end;
  end = (end + ("duration/millisecond".length & 0xffff)) & 0xffff;
  const x57 = end;
  end = (end + ("duration/minute".length & 0xffff)) & 0xffff;
  const x58 = end;
  end = (end + ("duration/month".length & 0xffff)) & 0xffff;
  const x59 = end;
  end = (end + ("duration/month-person".length & 0xffff)) & 0xffff;
  const x60 = end;
  end = (end + ("duration/nanosecond".length & 0xffff)) & 0xffff;
  const x61 = end;
  end = (end + ("duration/night".length & 0xffff)) & 0xffff;
  const x62 = end;
  end = (end + ("duration/quarter".length & 0xffff)) & 0xffff;
  const x63 = end;
  end = (end + ("duration/second".length & 0xffff)) & 0xffff;
  const x64 = end;
  end = (end + ("duration/week".length & 0xffff)) & 0xffff;
  const x65 = end;
  end = (end + ("duration/week-person".length & 0xffff)) & 0xffff;
  const x66 = end;
  end = (end + ("duration/year".length & 0xffff)) & 0xffff;
  const x67 = end;
  end = (end + ("duration/year-person".length & 0xffff)) & 0xffff;
  const x68 = end;
  end = (end + ("electric/ampere".length & 0xffff)) & 0xffff;
  const x69 = end;
  end = (end + ("electric/coulomb".length & 0xffff)) & 0xffff;
  const x70 = end;
  end = (end + ("electric/farad".length & 0xffff)) & 0xffff;
  const x71 = end;
  end = (end + ("electric/henry".length & 0xffff)) & 0xffff;
  const x72 = end;
  end = (end + ("electric/milliampere".length & 0xffff)) & 0xffff;
  const x73 = end;
  end = (end + ("electric/ohm".length & 0xffff)) & 0xffff;
  const x74 = end;
  end = (end + ("electric/siemens".length & 0xffff)) & 0xffff;
  const x75 = end;
  end = (end + ("electric/volt".length & 0xffff)) & 0xffff;
  const x76 = end;
  end = (end + ("energy/becquerel".length & 0xffff)) & 0xffff;
  const x77 = end;
  end = (end + ("energy/british-thermal-unit".length & 0xffff)) & 0xffff;
  const x78 = end;
  end = (end + ("energy/british-thermal-unit-it".length & 0xffff)) & 0xffff;
  const x79 = end;
  end = (end + ("energy/calorie".length & 0xffff)) & 0xffff;
  const x80 = end;
  end = (end + ("energy/calorie-it".length & 0xffff)) & 0xffff;
  const x81 = end;
  end = (end + ("energy/electronvolt".length & 0xffff)) & 0xffff;
  const x82 = end;
  end = (end + ("energy/foodcalorie".length & 0xffff)) & 0xffff;
  const x83 = end;
  end = (end + ("energy/gray".length & 0xffff)) & 0xffff;
  const x84 = end;
  end = (end + ("energy/joule".length & 0xffff)) & 0xffff;
  const x85 = end;
  end = (end + ("energy/kilocalorie".length & 0xffff)) & 0xffff;
  const x86 = end;
  end = (end + ("energy/kilojoule".length & 0xffff)) & 0xffff;
  const x87 = end;
  end = (end + ("energy/kilowatt-hour".length & 0xffff)) & 0xffff;
  const x88 = end;
  end = (end + ("energy/sievert".length & 0xffff)) & 0xffff;
  const x89 = end;
  end = (end + ("energy/therm-us".length & 0xffff)) & 0xffff;
  const x90 = end;
  end = (end + ("force/dyne".length & 0xffff)) & 0xffff;
  const x91 = end;
  end = (end + ("force/kilogram-force".length & 0xffff)) & 0xffff;
  const x92 = end;
  end = (end + ("force/kilowatt-hour-per-100-kilometer".length & 0xffff)) & 0xffff;
  const x93 = end;
  end = (end + ("force/newton".length & 0xffff)) & 0xffff;
  const x94 = end;
  end = (end + ("force/pound-force".length & 0xffff)) & 0xffff;
  const x95 = end;
  end = (end + ("force/poundal".length & 0xffff)) & 0xffff;
  const x96 = end;
  end = (end + ("frequency/gigahertz".length & 0xffff)) & 0xffff;
  const x97 = end;
  end = (end + ("frequency/hertz".length & 0xffff)) & 0xffff;
  const x98 = end;
  end = (end + ("frequency/kilohertz".length & 0xffff)) & 0xffff;
  const x99 = end;
  end = (end + ("frequency/megahertz".length & 0xffff)) & 0xffff;
  const x100 = end;
  end = (end + ("graphics/dot".length & 0xffff)) & 0xffff;
  const x101 = end;
  end = (end + ("graphics/dot-per-centimeter".length & 0xffff)) & 0xffff;
  const x102 = end;
  end = (end + ("graphics/dot-per-inch".length & 0xffff)) & 0xffff;
  const x103 = end;
  end = (end + ("graphics/em".length & 0xffff)) & 0xffff;
  const x104 = end;
  end = (end + ("graphics/megapixel".length & 0xffff)) & 0xffff;
  const x105 = end;
  end = (end + ("graphics/pixel".length & 0xffff)) & 0xffff;
  const x106 = end;
  end = (end + ("graphics/pixel-per-centimeter".length & 0xffff)) & 0xffff;
  const x107 = end;
  end = (end + ("graphics/pixel-per-inch".length & 0xffff)) & 0xffff;
  const x108 = end;
  end = (end + ("length/astronomical-unit".length & 0xffff)) & 0xffff;
  const x109 = end;
  end = (end + ("length/centimeter".length & 0xffff)) & 0xffff;
  const x110 = end;
  end = (end + ("length/chain".length & 0xffff)) & 0xffff;
  const x111 = end;
  end = (end + ("length/decimeter".length & 0xffff)) & 0xffff;
  const x112 = end;
  end = (end + ("length/earth-radius".length & 0xffff)) & 0xffff;
  const x113 = end;
  end = (end + ("length/fathom".length & 0xffff)) & 0xffff;
  const x114 = end;
  end = (end + ("length/foot".length & 0xffff)) & 0xffff;
  const x115 = end;
  end = (end + ("length/furlong".length & 0xffff)) & 0xffff;
  const x116 = end;
  end = (end + ("length/inch".length & 0xffff)) & 0xffff;
  const x117 = end;
  end = (end + ("length/jo-jp".length & 0xffff)) & 0xffff;
  const x118 = end;
  end = (end + ("length/ken".length & 0xffff)) & 0xffff;
  const x119 = end;
  end = (end + ("length/kilometer".length & 0xffff)) & 0xffff;
  const x120 = end;
  end = (end + ("length/light-year".length & 0xffff)) & 0xffff;
  const x121 = end;
  end = (end + ("length/meter".length & 0xffff)) & 0xffff;
  const x122 = end;
  end = (end + ("length/micrometer".length & 0xffff)) & 0xffff;
  const x123 = end;
  end = (end + ("length/mile".length & 0xffff)) & 0xffff;
  const x124 = end;
  end = (end + ("length/mile-scandinavian".length & 0xffff)) & 0xffff;
  const x125 = end;
  end = (end + ("length/milliinch".length & 0xffff)) & 0xffff;
  const x126 = end;
  end = (end + ("length/millimeter".length & 0xffff)) & 0xffff;
  const x127 = end;
  end = (end + ("length/nanometer".length & 0xffff)) & 0xffff;
  const x128 = end;
  end = (end + ("length/nautical-mile".length & 0xffff)) & 0xffff;
  const x129 = end;
  end = (end + ("length/parsec".length & 0xffff)) & 0xffff;
  const x130 = end;
  end = (end + ("length/picometer".length & 0xffff)) & 0xffff;
  const x131 = end;
  end = (end + ("length/point".length & 0xffff)) & 0xffff;
  const x132 = end;
  end = (end + ("length/ri-jp".length & 0xffff)) & 0xffff;
  const x133 = end;
  end = (end + ("length/rin".length & 0xffff)) & 0xffff;
  const x134 = end;
  end = (end + ("length/rod".length & 0xffff)) & 0xffff;
  const x135 = end;
  end = (end + ("length/shaku-cloth".length & 0xffff)) & 0xffff;
  const x136 = end;
  end = (end + ("length/shaku-length".length & 0xffff)) & 0xffff;
  const x137 = end;
  end = (end + ("length/solar-radius".length & 0xffff)) & 0xffff;
  const x138 = end;
  end = (end + ("length/sun".length & 0xffff)) & 0xffff;
  const x139 = end;
  end = (end + ("length/yard".length & 0xffff)) & 0xffff;
  const x140 = end;
  end = (end + ("light/candela".length & 0xffff)) & 0xffff;
  const x141 = end;
  end = (end + ("light/lumen".length & 0xffff)) & 0xffff;
  const x142 = end;
  end = (end + ("light/lux".length & 0xffff)) & 0xffff;
  const x143 = end;
  end = (end + ("light/solar-luminosity".length & 0xffff)) & 0xffff;
  const x144 = end;
  end = (end + ("magnetic/tesla".length & 0xffff)) & 0xffff;
  const x145 = end;
  end = (end + ("magnetic/weber".length & 0xffff)) & 0xffff;
  const x146 = end;
  end = (end + ("mass/carat".length & 0xffff)) & 0xffff;
  const x147 = end;
  end = (end + ("mass/dalton".length & 0xffff)) & 0xffff;
  const x148 = end;
  end = (end + ("mass/earth-mass".length & 0xffff)) & 0xffff;
  const x149 = end;
  end = (end + ("mass/fun".length & 0xffff)) & 0xffff;
  const x150 = end;
  end = (end + ("mass/grain".length & 0xffff)) & 0xffff;
  const x151 = end;
  end = (end + ("mass/gram".length & 0xffff)) & 0xffff;
  const x152 = end;
  end = (end + ("mass/kilogram".length & 0xffff)) & 0xffff;
  const x153 = end;
  end = (end + ("mass/microgram".length & 0xffff)) & 0xffff;
  const x154 = end;
  end = (end + ("mass/milligram".length & 0xffff)) & 0xffff;
  const x155 = end;
  end = (end + ("mass/ounce".length & 0xffff)) & 0xffff;
  const x156 = end;
  end = (end + ("mass/ounce-troy".length & 0xffff)) & 0xffff;
  const x157 = end;
  end = (end + ("mass/pound".length & 0xffff)) & 0xffff;
  const x158 = end;
  end = (end + ("mass/slug".length & 0xffff)) & 0xffff;
  const x159 = end;
  end = (end + ("mass/solar-mass".length & 0xffff)) & 0xffff;
  const x160 = end;
  end = (end + ("mass/stone".length & 0xffff)) & 0xffff;
  const x161 = end;
  end = (end + ("mass/ton".length & 0xffff)) & 0xffff;
  const x162 = end;
  end = (end + ("mass/tonne".length & 0xffff)) & 0xffff;
  const x163 = end;
  end = (end + ("power/gigawatt".length & 0xffff)) & 0xffff;
  const x164 = end;
  end = (end + ("power/horsepower".length & 0xffff)) & 0xffff;
  const x165 = end;
  end = (end + ("power/kilowatt".length & 0xffff)) & 0xffff;
  const x166 = end;
  end = (end + ("power/megawatt".length & 0xffff)) & 0xffff;
  const x167 = end;
  end = (end + ("power/milliwatt".length & 0xffff)) & 0xffff;
  const x168 = end;
  end = (end + ("power/watt".length & 0xffff)) & 0xffff;
  const x169 = end;
  end = (end + ("pressure/atmosphere".length & 0xffff)) & 0xffff;
  const x170 = end;
  end = (end + ("pressure/bar".length & 0xffff)) & 0xffff;
  const x171 = end;
  end = (end + ("pressure/gasoline-energy-density".length & 0xffff)) & 0xffff;
  const x172 = end;
  end = (end + ("pressure/hectopascal".length & 0xffff)) & 0xffff;
  const x173 = end;
  end = (end + ("pressure/inch-ofhg".length & 0xffff)) & 0xffff;
  const x174 = end;
  end = (end + ("pressure/kilopascal".length & 0xffff)) & 0xffff;
  const x175 = end;
  end = (end + ("pressure/megapascal".length & 0xffff)) & 0xffff;
  const x176 = end;
  end = (end + ("pressure/millibar".length & 0xffff)) & 0xffff;
  const x177 = end;
  end = (end + ("pressure/millimeter-ofhg".length & 0xffff)) & 0xffff;
  const x178 = end;
  end = (end + ("pressure/ofhg".length & 0xffff)) & 0xffff;
  const x179 = end;
  end = (end + ("pressure/pascal".length & 0xffff)) & 0xffff;
  const x180 = end;
  end = (end + ("pressure/pound-force-per-square-inch".length & 0xffff)) & 0xffff;
  const x181 = end;
  end = (end + ("speed/beaufort".length & 0xffff)) & 0xffff;
  const x182 = end;
  end = (end + ("speed/kilometer-per-hour".length & 0xffff)) & 0xffff;
  const x183 = end;
  end = (end + ("speed/knot".length & 0xffff)) & 0xffff;
  const x184 = end;
  end = (end + ("speed/light-speed".length & 0xffff)) & 0xffff;
  const x185 = end;
  end = (end + ("speed/meter-per-second".length & 0xffff)) & 0xffff;
  const x186 = end;
  end = (end + ("speed/mile-per-hour".length & 0xffff)) & 0xffff;
  const x187 = end;
  end = (end + ("temperature/celsius".length & 0xffff)) & 0xffff;
  const x188 = end;
  end = (end + ("temperature/fahrenheit".length & 0xffff)) & 0xffff;
  const x189 = end;
  end = (end + ("temperature/generic".length & 0xffff)) & 0xffff;
  const x190 = end;
  end = (end + ("temperature/kelvin".length & 0xffff)) & 0xffff;
  const x191 = end;
  end = (end + ("temperature/rankine".length & 0xffff)) & 0xffff;
  const x192 = end;
  end = (end + ("torque/newton-meter".length & 0xffff)) & 0xffff;
  const x193 = end;
  end = (end + ("torque/pound-force-foot".length & 0xffff)) & 0xffff;
  const x194 = end;
  end = (end + ("volume/acre-foot".length & 0xffff)) & 0xffff;
  const x195 = end;
  end = (end + ("volume/barrel".length & 0xffff)) & 0xffff;
  const x196 = end;
  end = (end + ("volume/bushel".length & 0xffff)) & 0xffff;
  const x197 = end;
  end = (end + ("volume/centiliter".length & 0xffff)) & 0xffff;
  const x198 = end;
  end = (end + ("volume/cubic-centimeter".length & 0xffff)) & 0xffff;
  const x199 = end;
  end = (end + ("volume/cubic-foot".length & 0xffff)) & 0xffff;
  const x200 = end;
  end = (end + ("volume/cubic-inch".length & 0xffff)) & 0xffff;
  const x201 = end;
  end = (end + ("volume/cubic-kilometer".length & 0xffff)) & 0xffff;
  const x202 = end;
  end = (end + ("volume/cubic-meter".length & 0xffff)) & 0xffff;
  const x203 = end;
  end = (end + ("volume/cubic-mile".length & 0xffff)) & 0xffff;
  const x204 = end;
  end = (end + ("volume/cubic-yard".length & 0xffff)) & 0xffff;
  const x205 = end;
  end = (end + ("volume/cup".length & 0xffff)) & 0xffff;
  const x206 = end;
  end = (end + ("volume/cup-imperial".length & 0xffff)) & 0xffff;
  const x207 = end;
  end = (end + ("volume/cup-jp".length & 0xffff)) & 0xffff;
  const x208 = end;
  end = (end + ("volume/cup-metric".length & 0xffff)) & 0xffff;
  const x209 = end;
  end = (end + ("volume/deciliter".length & 0xffff)) & 0xffff;
  const x210 = end;
  end = (end + ("volume/dessert-spoon".length & 0xffff)) & 0xffff;
  const x211 = end;
  end = (end + ("volume/dessert-spoon-imperial".length & 0xffff)) & 0xffff;
  const x212 = end;
  end = (end + ("volume/dram".length & 0xffff)) & 0xffff;
  const x213 = end;
  end = (end + ("volume/drop".length & 0xffff)) & 0xffff;
  const x214 = end;
  end = (end + ("volume/fluid-ounce".length & 0xffff)) & 0xffff;
  const x215 = end;
  end = (end + ("volume/fluid-ounce-imperial".length & 0xffff)) & 0xffff;
  const x216 = end;
  end = (end + ("volume/fluid-ounce-metric".length & 0xffff)) & 0xffff;
  const x217 = end;
  end = (end + ("volume/gallon".length & 0xffff)) & 0xffff;
  const x218 = end;
  end = (end + ("volume/gallon-imperial".length & 0xffff)) & 0xffff;
  const x219 = end;
  end = (end + ("volume/hectoliter".length & 0xffff)) & 0xffff;
  const x220 = end;
  end = (end + ("volume/jigger".length & 0xffff)) & 0xffff;
  const x221 = end;
  end = (end + ("volume/koku".length & 0xffff)) & 0xffff;
  const x222 = end;
  end = (end + ("volume/kosaji".length & 0xffff)) & 0xffff;
  const x223 = end;
  end = (end + ("volume/liter".length & 0xffff)) & 0xffff;
  const x224 = end;
  end = (end + ("volume/megaliter".length & 0xffff)) & 0xffff;
  const x225 = end;
  end = (end + ("volume/milliliter".length & 0xffff)) & 0xffff;
  const x226 = end;
  end = (end + ("volume/osaji".length & 0xffff)) & 0xffff;
  const x227 = end;
  end = (end + ("volume/pinch".length & 0xffff)) & 0xffff;
  const x228 = end;
  end = (end + ("volume/pint".length & 0xffff)) & 0xffff;
  const x229 = end;
  end = (end + ("volume/pint-imperial".length & 0xffff)) & 0xffff;
  const x230 = end;
  end = (end + ("volume/pint-metric".length & 0xffff)) & 0xffff;
  const x231 = end;
  end = (end + ("volume/quart".length & 0xffff)) & 0xffff;
  const x232 = end;
  end = (end + ("volume/quart-imperial".length & 0xffff)) & 0xffff;
  const x233 = end;
  end = (end + ("volume/sai".length & 0xffff)) & 0xffff;
  const x234 = end;
  end = (end + ("volume/shaku".length & 0xffff)) & 0xffff;
  const x235 = end;
  end = (end + ("volume/tablespoon".length & 0xffff)) & 0xffff;
  const x236 = end;
  end = (end + ("volume/teaspoon".length & 0xffff)) & 0xffff;
  const x237 = end;
  end = (end + ("volume/to-jp".length & 0xffff)) & 0xffff;
  const x238 = end;
  const all =
    "acceleration/g-forceacceleration/meter-per-square-secondangle/arc-minuteangle/arc-secondangle/degreeangle/radianangle/revolutionangle/steradianarea/acrearea/bu-jparea/choarea/dunamarea/hectarearea/se-jparea/square-centimeterarea/square-footarea/square-incharea/square-kilometerarea/square-meterarea/square-milearea/square-yardconcentr/itemconcentr/karatconcentr/katalconcentr/milligram-ofglucose-per-deciliterconcentr/millimole-per-literconcentr/moleconcentr/ofglucoseconcentr/partconcentr/part-per-1e6concentr/part-per-1e9concentr/percentconcentr/permilleconcentr/permyriadconsumption/liter-per-100-kilometerconsumption/liter-per-kilometerconsumption/mile-per-gallonconsumption/mile-per-gallon-imperialdigital/bitdigital/bytedigital/gigabitdigital/gigabytedigital/kilobitdigital/kilobytedigital/megabitdigital/megabytedigital/petabytedigital/terabitdigital/terabyteduration/centuryduration/dayduration/day-personduration/decadeduration/fortnightduration/hourduration/microsecondduration/millisecondduration/minuteduration/monthduration/month-personduration/nanosecondduration/nightduration/quarterduration/secondduration/weekduration/week-personduration/yearduration/year-personelectric/ampereelectric/coulombelectric/faradelectric/henryelectric/milliampereelectric/ohmelectric/siemenselectric/voltenergy/becquerelenergy/british-thermal-unitenergy/british-thermal-unit-itenergy/calorieenergy/calorie-itenergy/electronvoltenergy/foodcalorieenergy/grayenergy/jouleenergy/kilocalorieenergy/kilojouleenergy/kilowatt-hourenergy/sievertenergy/therm-usforce/dyneforce/kilogram-forceforce/kilowatt-hour-per-100-kilometerforce/newtonforce/pound-forceforce/poundalfrequency/gigahertzfrequency/hertzfrequency/kilohertzfrequency/megahertzgraphics/dotgraphics/dot-per-centimetergraphics/dot-per-inchgraphics/emgraphics/megapixelgraphics/pixelgraphics/pixel-per-centimetergraphics/pixel-per-inchlength/astronomical-unitlength/centimeterlength/chainlength/decimeterlength/earth-radiuslength/fathomlength/footlength/furlonglength/inchlength/jo-jplength/kenlength/kilometerlength/light-yearlength/meterlength/micrometerlength/milelength/mile-scandinavianlength/milliinchlength/millimeterlength/nanometerlength/nautical-milelength/parseclength/picometerlength/pointlength/ri-jplength/rinlength/rodlength/shaku-clothlength/shaku-lengthlength/solar-radiuslength/sunlength/yardlight/candelalight/lumenlight/luxlight/solar-luminositymagnetic/teslamagnetic/webermass/caratmass/daltonmass/earth-massmass/funmass/grainmass/grammass/kilogrammass/microgrammass/milligrammass/ouncemass/ounce-troymass/poundmass/slugmass/solar-massmass/stonemass/tonmass/tonnepower/gigawattpower/horsepowerpower/kilowattpower/megawattpower/milliwattpower/wattpressure/atmospherepressure/barpressure/gasoline-energy-densitypressure/hectopascalpressure/inch-ofhgpressure/kilopascalpressure/megapascalpressure/millibarpressure/millimeter-ofhgpressure/ofhgpressure/pascalpressure/pound-force-per-square-inchspeed/beaufortspeed/kilometer-per-hourspeed/knotspeed/light-speedspeed/meter-per-secondspeed/mile-per-hourtemperature/celsiustemperature/fahrenheittemperature/generictemperature/kelvintemperature/rankinetorque/newton-metertorque/pound-force-footvolume/acre-footvolume/barrelvolume/bushelvolume/centilitervolume/cubic-centimetervolume/cubic-footvolume/cubic-inchvolume/cubic-kilometervolume/cubic-metervolume/cubic-milevolume/cubic-yardvolume/cupvolume/cup-imperialvolume/cup-jpvolume/cup-metricvolume/decilitervolume/dessert-spoonvolume/dessert-spoon-imperialvolume/dramvolume/dropvolume/fluid-ouncevolume/fluid-ounce-imperialvolume/fluid-ounce-metricvolume/gallonvolume/gallon-imperialvolume/hectolitervolume/jiggervolume/kokuvolume/kosajivolume/litervolume/megalitervolume/millilitervolume/osajivolume/pinchvolume/pintvolume/pint-imperialvolume/pint-metricvolume/quartvolume/quart-imperialvolume/saivolume/shakuvolume/tablespoonvolume/teaspoonvolume/to-jp";
  if (!(3915 >= 3915)) unreachable();
  return pinned(
    new PackedStrs2393915(
      [
        0,
        x,
        x2,
        x3,
        x4,
        x5,
        x6,
        x7,
        x8,
        x9,
        x10,
        x11,
        x12,
        x13,
        x14,
        x15,
        x16,
        x17,
        x18,
        x19,
        x20,
        x21,
        x22,
        x23,
        x24,
        x25,
        x26,
        x27,
        x28,
        x29,
        x30,
        x31,
        x32,
        x33,
        x34,
        x35,
        x36,
        x37,
        x38,
        x39,
        x40,
        x41,
        x42,
        x43,
        x44,
        x45,
        x46,
        x47,
        x48,
        x49,
        x50,
        x51,
        x52,
        x53,
        x54,
        x55,
        x56,
        x57,
        x58,
        x59,
        x60,
        x61,
        x62,
        x63,
        x64,
        x65,
        x66,
        x67,
        x68,
        x69,
        x70,
        x71,
        x72,
        x73,
        x74,
        x75,
        x76,
        x77,
        x78,
        x79,
        x80,
        x81,
        x82,
        x83,
        x84,
        x85,
        x86,
        x87,
        x88,
        x89,
        x90,
        x91,
        x92,
        x93,
        x94,
        x95,
        x96,
        x97,
        x98,
        x99,
        x100,
        x101,
        x102,
        x103,
        x104,
        x105,
        x106,
        x107,
        x108,
        x109,
        x110,
        x111,
        x112,
        x113,
        x114,
        x115,
        x116,
        x117,
        x118,
        x119,
        x120,
        x121,
        x122,
        x123,
        x124,
        x125,
        x126,
        x127,
        x128,
        x129,
        x130,
        x131,
        x132,
        x133,
        x134,
        x135,
        x136,
        x137,
        x138,
        x139,
        x140,
        x141,
        x142,
        x143,
        x144,
        x145,
        x146,
        x147,
        x148,
        x149,
        x150,
        x151,
        x152,
        x153,
        x154,
        x155,
        x156,
        x157,
        x158,
        x159,
        x160,
        x161,
        x162,
        x163,
        x164,
        x165,
        x166,
        x167,
        x168,
        x169,
        x170,
        x171,
        x172,
        x173,
        x174,
        x175,
        x176,
        x177,
        x178,
        x179,
        x180,
        x181,
        x182,
        x183,
        x184,
        x185,
        x186,
        x187,
        x188,
        x189,
        x190,
        x191,
        x192,
        x193,
        x194,
        x195,
        x196,
        x197,
        x198,
        x199,
        x200,
        x201,
        x202,
        x203,
        x204,
        x205,
        x206,
        x207,
        x208,
        x209,
        x210,
        x211,
        x212,
        x213,
        x214,
        x215,
        x216,
        x217,
        x218,
        x219,
        x220,
        x221,
        x222,
        x223,
        x224,
        x225,
        x226,
        x227,
        x228,
        x229,
        x230,
        x231,
        x232,
        x233,
        x234,
        x235,
        x236,
        x237,
        x238,
      ],
      kept(bytesOf(all.slice(0, 3915))),
    ),
  );
})();
