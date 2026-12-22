class Meter {
  reading: number;
  unit: string;
  constructor(reading: number, unit: string) {
    this.reading = reading;
    this.unit = unit;
  }
}
class Dial {
  unit: string;
  reading: number;
  face: string;
  constructor(reading: number) {
    this.unit = "turns";
    this.reading = reading;
    this.face = "round";
  }
}
class Pipe {
  meter: Meter | undefined;
  name: string;
  constructor(name: string, meter: Meter | undefined) {
    this.name = name;
    this.meter = meter;
  }
}
const meters: unknown[] = [
  new Meter(1, "m"),
  new Dial(2),
  { reading: 3 },
  new Meter(4, "m"),
  {
    get reading() {
      return 5;
    },
  },
  Object.create(new Meter(6, "m")),
  new Meter(7, "m"),
];
const pipes: Pipe[] = meters.map((meter, place) => new Pipe("pipe " + place, meter as Meter));
function readingIn(pipe: Pipe): number {
  return pipe.meter!.reading;
}
function report(list: Pipe[]): number {
  let total = 0;
  for (let i = 0; i < list.length; i++) total += readingIn(list[i]);
  return total;
}
function reportOne(pipe: Pipe): number {
  return readingIn(pipe) + 100;
}
(globalThis as any).reports = [report, reportOne];
for (const one of [...pipes, new Pipe("empty", undefined), null, undefined, 7, "text", {}]) {
  try {
    console.log((globalThis as any).reports[1](one));
  } catch (error) {
    console.log("throws", (error as Error).constructor.name);
  }
  try {
    console.log((globalThis as any).reports[0]([pipes[0], one, pipes[3]]));
  } catch (error) {
    console.log("throws", (error as Error).constructor.name);
  }
}
