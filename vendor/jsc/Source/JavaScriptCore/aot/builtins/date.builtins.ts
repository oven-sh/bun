import * as b from "bun-builtins-table";

type Zone = "Local" | "UTC";

const clock = "ExternalState";
const hostTimeZone = "ExternalState";
const dateCache = "RuntimeState";
const cachedCalendarFields = "InternalFields";
const membersAddedWhenRead = "ExternalState";

const component = b.f64.loose;
const optionalComponent = component.optional;
const timeOfDay = {
  hours: optionalComponent,
  minutes: optionalComponent,
  seconds: optionalComponent,
  ms: optionalComponent,
};
const newDate = b.instance("Date").fresh;
const readsTime = b.readsContents("time");
const writesTime = b.writesContents("time");

const dateTimeFormatOptions = [
  "localeMatcher",
  "calendar",
  "numberingSystem",
  "hour12",
  "hourCycle",
  "timeZone",
  "weekday",
  "era",
  "year",
  "month",
  "day",
  "dayPeriod",
  "hour",
  "minute",
  "second",
  "fractionalSecondDigits",
  "timeZoneName",
  "formatMatcher",
  "dateStyle",
  "timeStyle",
];

const timeZoneReads = (zone: Zone) => (zone === "Local" ? [hostTimeZone] : []);

const timeValue = {
  returns: b.f64,
  capability: "none",
  uses: { this: [readsTime] },
  implementation: b.inline("DateGetTime"),
} satisfies b.FunctionField;

const milliseconds = {
  returns: b.f64,
  capability: "none",
  uses: { this: [readsTime] },
  implementation: b.inline("DateGetMilliseconds"),
} satisfies b.FunctionField;

const calendarField = (field: string, zone: Zone) =>
  ({
    returns: b.f64,
    capability: "none",
    uses: { this: [readsTime] },
    reads: [...timeZoneReads(zone), dateCache],
    writes: [cachedCalendarFields, dateCache],
    implementation: b.inline("DateGetField", { parameters: [field, zone], otherwise: b.hostCall }),
  }) satisfies b.FunctionField;

const calendarSetter = (zone: Zone, args: Readonly<Record<string, b.TableType>>) =>
  ({
    args,
    returns: b.f64,
    capability: "none",
    readsStateBeforeConversions: true,
    uses: { this: [readsTime, writesTime] },
    reads: [...timeZoneReads(zone), dateCache],
    writes: [dateCache],
    implementation: b.hostCall,
  }) satisfies b.FunctionField;

const formatted = (zone: Zone) =>
  ({
    returns: b.string,
    capability: "heap",
    uses: { this: [readsTime] },
    reads: timeZoneReads(zone),
    writes: [cachedCalendarFields],
    implementation: b.hostCall,
  }) satisfies b.FunctionField;

const localized = [
  {
    args: { locales: b.hostLocaleOrWellFormedTag, options: b.undefined.optional },
    returns: b.string,
    capability: "heap",
    isSpecialCase: true,
    uses: { this: [readsTime] },
    reads: [hostTimeZone],
    implementation: b.hostCall,
  },
  {
    args: { locales: b.any.optional, options: b.any.optional },
    returns: b.string,
    capability: "js",
    throws: true,
    runsOnlyOperandCode: true,
    uses: {
      this: [readsTime],
      locales: b.localeList,
      options: b.optionBag(dateTimeFormatOptions),
    },
    reads: [hostTimeZone],
    usesFeature: ["IntlDateTimeFormat", "Date"],
    implementation: b.hostCall,
  },
] satisfies b.FunctionField[];

export default b.declarations(
  b.class("Date", {
    jsType: "JSDateType",
    slots: { time: b.state("InternalFields", b.f64) },
    lockedMembers: ["constructor", "prototype"],
    openNamesOfPrototype: ["next"],
    types: [b.exactType("Date")],
    constructorTable: b.staticTable("runtime/DateConstructor.cpp", "dateConstructorTable"),
    prototypeTable: b.staticTable("runtime/DatePrototype.cpp", "datePrototypeTable"),
    usesFeature: "Date",
    nativeSymbols: ["callDate", "constructWithDateConstructor"],
    call: {
      returns: b.string,
      capability: "heap",
      reads: [clock],
      writes: [clock],
      implementation: b.hostCall,
    },
    construct: [
      {
        args: { value: b.notPassed },
        returns: newDate,
        capability: "heap",
        reads: [clock],
        writes: [clock],
        implementation: b.hostCall,
      },
      {
        args: { value: b.f64, month: b.notPassed },
        returns: newDate,
        capability: "heap",
        implementation: b.hostCall,
      },
      {
        args: { value: b.string, month: b.notPassed },
        returns: newDate,
        capability: "heap",
        uses: { value: b.inspected },
        reads: [hostTimeZone],
        implementation: b.hostCall,
      },
      {
        args: { value: b.instance("Date"), month: b.notPassed },
        returns: newDate,
        capability: "heap",
        uses: { value: [readsTime] },
        implementation: b.hostCall,
      },
      {
        args: { value: b.primitiveValue.loose, month: b.notPassed },
        returns: newDate,
        capability: "heap",
        throws: true,
        uses: { value: b.inspected },
        reads: [hostTimeZone],
        implementation: b.hostCall,
      },
      {
        args: { year: component, month: component, date: optionalComponent, ...timeOfDay },
        returns: newDate,
        capability: "heap",
        reads: [hostTimeZone],
        implementation: b.hostCall,
      },
    ],
    static: {
      now: {
        returns: b.f64,
        capability: "none",
        reads: [clock],
        writes: [clock],
        usesFeature: [],
        implementation: b.inline("DateNow"),
      },
      parse: {
        args: { string: b.string.loose },
        returns: b.f64,
        capability: "heap",
        uses: { string: b.inspected },
        reads: [hostTimeZone],
        usesFeature: "Date",
        implementation: b.hostCall,
      },
      UTC: {
        args: { year: component, month: optionalComponent, date: optionalComponent, ...timeOfDay },
        returns: b.f64,
        capability: "none",
        deterministic: true,
        usesFeature: [],
        implementation: b.hostCall,
      },
    },
    proto: {
      getTime: { ...timeValue, boxedCallStub: "DateGetTime" },
      valueOf: timeValue,
      getMilliseconds: milliseconds,
      getUTCMilliseconds: milliseconds,
      getFullYear: { ...calendarField("FullYear", "Local"), boxedCallStub: "DateGetFullYear" },
      getUTCFullYear: calendarField("FullYear", "UTC"),
      getMonth: { ...calendarField("Month", "Local"), boxedCallStub: "DateGetMonth" },
      getUTCMonth: calendarField("Month", "UTC"),
      getDate: { ...calendarField("Date", "Local"), boxedCallStub: "DateGetDate" },
      getUTCDate: calendarField("Date", "UTC"),
      getDay: { ...calendarField("Day", "Local"), boxedCallStub: "DateGetDay" },
      getUTCDay: calendarField("Day", "UTC"),
      getHours: { ...calendarField("Hours", "Local"), boxedCallStub: "DateGetHours" },
      getUTCHours: calendarField("Hours", "UTC"),
      getMinutes: { ...calendarField("Minutes", "Local"), boxedCallStub: "DateGetMinutes" },
      getUTCMinutes: calendarField("Minutes", "UTC"),
      getSeconds: { ...calendarField("Seconds", "Local"), boxedCallStub: "DateGetSeconds" },
      getUTCSeconds: calendarField("Seconds", "UTC"),
      getTimezoneOffset: calendarField("TimezoneOffset", "Local"),
      getYear: calendarField("Year", "Local"),

      setTime: {
        args: { time: component },
        returns: b.f64,
        capability: "none",
        uses: { this: [writesTime] },
        implementation: b.inline("DateSetTime"),
      },
      setMilliseconds: calendarSetter("Local", { ms: component }),
      setUTCMilliseconds: calendarSetter("UTC", { ms: component }),
      setSeconds: calendarSetter("Local", { sec: component, ms: optionalComponent }),
      setUTCSeconds: calendarSetter("UTC", { sec: component, ms: optionalComponent }),
      setMinutes: calendarSetter("Local", { min: component, sec: optionalComponent, ms: optionalComponent }),
      setUTCMinutes: calendarSetter("UTC", { min: component, sec: optionalComponent, ms: optionalComponent }),
      setHours: calendarSetter("Local", {
        hour: component,
        min: optionalComponent,
        sec: optionalComponent,
        ms: optionalComponent,
      }),
      setUTCHours: calendarSetter("UTC", {
        hour: component,
        min: optionalComponent,
        sec: optionalComponent,
        ms: optionalComponent,
      }),
      setDate: calendarSetter("Local", { date: component }),
      setUTCDate: calendarSetter("UTC", { date: component }),
      setMonth: calendarSetter("Local", { month: component, date: optionalComponent }),
      setUTCMonth: calendarSetter("UTC", { month: component, date: optionalComponent }),
      setFullYear: calendarSetter("Local", { year: component, month: optionalComponent, date: optionalComponent }),
      setUTCFullYear: calendarSetter("UTC", { year: component, month: optionalComponent, date: optionalComponent }),
      setYear: calendarSetter("Local", { year: component }),

      toString: formatted("Local"),
      toDateString: formatted("Local"),
      toTimeString: formatted("Local"),
      toUTCString: formatted("UTC"),
      toISOString: {
        returns: b.string,
        capability: "heap",
        throws: true,
        uses: { this: [readsTime] },
        writes: [cachedCalendarFields],
        implementation: b.inline("DateToISOString", { otherwise: b.hostCall }),
      },
      toLocaleString: localized,
      toLocaleDateString: localized,
      toLocaleTimeString: localized,
      toJSON: [
        {
          this: b.instance("Date").pristine("Names"),
          args: { key: b.any.optional },
          returns: b.union(b.string, b.null),
          capability: "heap",
          throws: true,
          uses: { this: [readsTime], key: b.inspected },
          reads: [membersAddedWhenRead],
          writes: [cachedCalendarFields, membersAddedWhenRead],
          implementation: b.inline("DateToISOString", { otherwise: b.hostCall }),
        },
        {
          this: b.object.loose.refusing(b.null),
          args: { key: b.any.optional },
          returns: b.any,
          capability: "js",
          throws: true,
          runsOnlyOperandCode: true,
          uses: { this: [b.runs("ToPrimitive", b.calls("toISOString"))], key: b.inspected },
          implementation: b.hostCall,
        },
      ],
      toTemporalInstant: {
        returns: b.object.fresh,
        capability: "heap",
        throws: true,
        uses: { this: [readsTime] },
        usesFeature: "Temporal",
        nativeSymbols: ["dateProtoFuncToTemporalInstant"],
        implementation: b.hostCall,
      },
      "@@toPrimitive": {
        this: b.object,
        args: { hint: b.any.optional },
        returns: b.primitiveValue,
        capability: "js",
        throws: true,
        runsOnlyOperandCode: true,
        uses: { this: [b.runs("ToPrimitive")], hint: b.inspected },
        implementation: b.hostCall,
      },
    },
  }),
  b.same("Date.prototype.toGMTString", "Date.prototype.toUTCString"),

  b.replacedByPackages(
    "Date.now",
    "Date.parse",
    "Date.prototype.toString",
    "Date.prototype.toLocaleString",
    "Date.prototype.toLocaleDateString",
    "Date.prototype.toLocaleTimeString",
  ),
);
