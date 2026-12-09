"use on demand";
import { bitOf, ch } from "dough";

export type Tag = u16;

const TAG_aclitem: Tag = 1033;
const TAG_bit: Tag = 1560;
export const TAG_bool: Tag = 16;
const TAG_box: Tag = 603;
export const TAG_bpchar: Tag = 1042;
export const TAG_bytea: Tag = 17;
export const TAG_char: Tag = 18;
export const TAG_cid: Tag = 29;
const TAG_cidr: Tag = 650;
const TAG_circle: Tag = 718;
const TAG_cstring: Tag = 2275;
export const TAG_date: Tag = 1082;
const TAG_datemultirange: Tag = 4535;
const TAG_daterange: Tag = 3912;
export const TAG_float4: Tag = 700;
export const TAG_float8: Tag = 701;
const TAG_gtsvector: Tag = 3642;
const TAG_inet: Tag = 869;
export const TAG_int2: Tag = 21;
const TAG_int2vector: Tag = 22;
export const TAG_int4: Tag = 23;
const TAG_int4multirange: Tag = 4451;
const TAG_int4range: Tag = 3904;
export const TAG_int8: Tag = 20;
const TAG_int8multirange: Tag = 4536;
const TAG_int8range: Tag = 3926;
const TAG_interval: Tag = 1186;
export const TAG_json: Tag = 114;
export const TAG_jsonb: Tag = 3802;
const TAG_jsonpath: Tag = 4072;
const TAG_line: Tag = 628;
const TAG_lseg: Tag = 601;
const TAG_macaddr: Tag = 829;
const TAG_macaddr8: Tag = 774;
const TAG_money: Tag = 790;
export const TAG_name: Tag = 19;
export const TAG_numeric: Tag = 1700;
const TAG_nummultirange: Tag = 4532;
const TAG_numrange: Tag = 3906;
export const TAG_oid: Tag = 26;
const TAG_oidvector: Tag = 30;
const TAG_path: Tag = 602;
const TAG_pg_database: Tag = 1248;
const TAG_pg_lsn: Tag = 3220;
const TAG_pg_snapshot: Tag = 5038;
const TAG_point: Tag = 600;
const TAG_polygon: Tag = 604;
const TAG_refcursor: Tag = 1790;
const TAG_regclass: Tag = 2205;
const TAG_regcollation: Tag = 4191;
const TAG_regconfig: Tag = 3734;
const TAG_regdictionary: Tag = 3769;
const TAG_regnamespace: Tag = 4089;
const TAG_regoper: Tag = 2203;
const TAG_regoperator: Tag = 2204;
const TAG_regproc: Tag = 24;
const TAG_regprocedure: Tag = 2202;
const TAG_regrole: Tag = 0x1000;
const TAG_regtype: Tag = 2206;
export const TAG_text: Tag = 25;
const TAG_tid: Tag = 27;
export const TAG_time: Tag = 1083;
export const TAG_timestamp: Tag = 1114;
export const TAG_timestamptz: Tag = 1184;
export const TAG_timetz: Tag = 1266;
const TAG_tsmultirange: Tag = 4533;
const TAG_tsquery: Tag = 3615;
const TAG_tsrange: Tag = 3908;
const TAG_tstzmultirange: Tag = 4534;
const TAG_tstzrange: Tag = 3910;
const TAG_tsvector: Tag = 3614;
const TAG_txid_snapshot: Tag = 2970;
export const TAG_unspecified: Tag = 0;
const TAG_uuid: Tag = 2950;
const TAG_varbit: Tag = 1562;
export const TAG_varchar: Tag = 1043;
export const TAG_xid: Tag = 28;
const TAG_xid8: Tag = 5069;
const TAG_xml: Tag = 142;
const TAG_aclitem_array: Tag = 1034;
const TAG_bit_array: Tag = 1561;
const TAG_bool_array: Tag = 1000;
const TAG_box_array: Tag = 1020;
const TAG_bpchar_array: Tag = 1014;
const TAG_bytea_array: Tag = 1001;
const TAG_char_array: Tag = 1002;
const TAG_cid_array: Tag = 1012;
const TAG_cidr_array: Tag = 651;
const TAG_circle_array: Tag = 719;
const TAG_cstring_array: Tag = 1263;
const TAG_date_array: Tag = 1182;
const TAG_datemultirange_array: Tag = 6155;
const TAG_daterange_array: Tag = 3913;
export const TAG_float4_array: Tag = 1021;
export const TAG_float8_array: Tag = 1022;
const TAG_gtsvector_array: Tag = 3644;
const TAG_inet_array: Tag = 1041;
export const TAG_int2_array: Tag = 1005;
const TAG_int2vector_array: Tag = 1006;
export const TAG_int4_array: Tag = 1007;
const TAG_int4multirange_array: Tag = 6150;
const TAG_int4range_array: Tag = 3905;
const TAG_int8_array: Tag = 1016;
const TAG_int8multirange_array: Tag = 6157;
const TAG_int8range_array: Tag = 3927;
const TAG_interval_array: Tag = 1187;
const TAG_json_array: Tag = 199;
const TAG_jsonb_array: Tag = 3807;
const TAG_jsonpath_array: Tag = 4073;
const TAG_line_array: Tag = 629;
const TAG_lseg_array: Tag = 1018;
const TAG_macaddr8_array: Tag = 775;
const TAG_macaddr_array: Tag = 0x410;
const TAG_money_array: Tag = 791;
const TAG_name_array: Tag = 1003;
const TAG_numeric_array: Tag = 1231;
const TAG_nummultirange_array: Tag = 6151;
const TAG_numrange_array: Tag = 3907;
const TAG_oid_array: Tag = 0x404;
const TAG_oidvector_array: Tag = 1013;
const TAG_path_array: Tag = 1019;
const TAG_pg_database_array: Tag = 12052;
const TAG_pg_database_array2: Tag = 10052;
const TAG_pg_lsn_array: Tag = 3221;
const TAG_pg_snapshot_array: Tag = 5039;
const TAG_point_array: Tag = 1017;
const TAG_polygon_array: Tag = 1027;
const TAG_refcursor_array: Tag = 2201;
const TAG_regclass_array: Tag = 2210;
const TAG_regcollation_array: Tag = 4192;
const TAG_regconfig_array: Tag = 3735;
const TAG_regdictionary_array: Tag = 3770;
const TAG_regnamespace_array: Tag = 4090;
const TAG_regoper_array: Tag = 2208;
const TAG_regoperator_array: Tag = 2209;
const TAG_regproc_array: Tag = 1008;
const TAG_regprocedure_array: Tag = 2207;
const TAG_regrole_array: Tag = 0x1001;
const TAG_regtype_array: Tag = 2211;
const TAG_text_array: Tag = 1009;
const TAG_tid_array: Tag = 1010;
const TAG_time_array: Tag = 1183;
const TAG_timestamp_array: Tag = 1115;
const TAG_timestamptz_array: Tag = 1185;
const TAG_timetz_array: Tag = 1270;
const TAG_tsmultirange_array: Tag = 6152;
const TAG_tsquery_array: Tag = 3645;
const TAG_tsrange_array: Tag = 3909;
const TAG_tstzmultirange_array: Tag = 6153;
const TAG_tstzrange_array: Tag = 3911;
const TAG_tsvector_array: Tag = 3643;
const TAG_txid_snapshot_array: Tag = 2949;
const TAG_uuid_array: Tag = 2951;
const TAG_varbit_array: Tag = 1563;
const TAG_varchar_array: Tag = 1015;
const TAG_xid8_array: Tag = 271;
const TAG_xid_array: Tag = 1011;
const TAG_xml_array: Tag = 143;

export function tagArrayElement(self: Tag): Tag | null {
  if (self === TAG_bool_array) return TAG_bool;
  if (self === TAG_bytea_array) return TAG_bytea;
  if (self === TAG_char_array) return TAG_char;
  if (self === TAG_name_array) return TAG_name;
  if (self === TAG_int8_array) return TAG_int8;
  if (self === TAG_int2_array) return TAG_int2;
  if (self === TAG_int2vector_array) return TAG_int2vector;
  if (self === TAG_int4_array) return TAG_int4;
  if (self === TAG_regproc_array) return TAG_regproc;
  if (self === TAG_text_array) return TAG_text;
  if (self === TAG_oid_array) return TAG_oid;
  if (self === TAG_tid_array) return TAG_tid;
  if (self === TAG_xid_array) return TAG_xid;
  if (self === TAG_cid_array) return TAG_cid;
  if (self === TAG_oidvector_array) return TAG_oidvector;
  if (self === TAG_json_array) return TAG_json;
  if (self === TAG_xml_array) return TAG_xml;
  if (self === TAG_point_array) return TAG_point;
  if (self === TAG_lseg_array) return TAG_lseg;
  if (self === TAG_path_array) return TAG_path;
  if (self === TAG_box_array) return TAG_box;
  if (self === TAG_polygon_array) return TAG_polygon;
  if (self === TAG_line_array) return TAG_line;
  if (self === TAG_cidr_array) return TAG_cidr;
  if (self === TAG_float4_array) return TAG_float4;
  if (self === TAG_float8_array) return TAG_float8;
  if (self === TAG_circle_array) return TAG_circle;
  if (self === TAG_macaddr8_array) return TAG_macaddr8;
  if (self === TAG_money_array) return TAG_money;
  if (self === TAG_macaddr_array) return TAG_macaddr;
  if (self === TAG_inet_array) return TAG_inet;
  if (self === TAG_aclitem_array) return TAG_aclitem;
  if (self === TAG_bpchar_array) return TAG_bpchar;
  if (self === TAG_varchar_array) return TAG_varchar;
  if (self === TAG_date_array) return TAG_date;
  if (self === TAG_time_array) return TAG_time;
  if (self === TAG_timestamp_array) return TAG_timestamp;
  if (self === TAG_timestamptz_array) return TAG_timestamptz;
  if (self === TAG_interval_array) return TAG_interval;
  if (self === TAG_pg_database_array) return TAG_pg_database;
  if (self === TAG_pg_database_array2) return TAG_pg_database;
  if (self === TAG_timetz_array) return TAG_timetz;
  if (self === TAG_bit_array) return TAG_bit;
  if (self === TAG_varbit_array) return TAG_varbit;
  if (self === TAG_numeric_array) return TAG_numeric;
  if (self === TAG_refcursor_array) return TAG_refcursor;
  if (self === TAG_regprocedure_array) return TAG_regprocedure;
  if (self === TAG_regoper_array) return TAG_regoper;
  if (self === TAG_regoperator_array) return TAG_regoperator;
  if (self === TAG_regclass_array) return TAG_regclass;
  if (self === TAG_regtype_array) return TAG_regtype;
  if (self === TAG_cstring_array) return TAG_cstring;
  if (self === TAG_uuid_array) return TAG_uuid;
  if (self === TAG_txid_snapshot_array) return TAG_txid_snapshot;
  if (self === TAG_pg_lsn_array) return TAG_pg_lsn;
  if (self === TAG_tsvector_array) return TAG_tsvector;
  if (self === TAG_tsquery_array) return TAG_tsquery;
  if (self === TAG_gtsvector_array) return TAG_gtsvector;
  if (self === TAG_regconfig_array) return TAG_regconfig;
  if (self === TAG_regdictionary_array) return TAG_regdictionary;
  if (self === TAG_jsonb_array) return TAG_jsonb;
  if (self === TAG_int4range_array) return TAG_int4range;
  if (self === TAG_numrange_array) return TAG_numrange;
  if (self === TAG_tsrange_array) return TAG_tsrange;
  if (self === TAG_tstzrange_array) return TAG_tstzrange;
  if (self === TAG_daterange_array) return TAG_daterange;
  if (self === TAG_int8range_array) return TAG_int8range;
  if (self === TAG_jsonpath_array) return TAG_jsonpath;
  if (self === TAG_regnamespace_array) return TAG_regnamespace;
  if (self === TAG_regrole_array) return TAG_regrole;
  if (self === TAG_regcollation_array) return TAG_regcollation;
  if (self === TAG_int4multirange_array) return TAG_int4multirange;
  if (self === TAG_nummultirange_array) return TAG_nummultirange;
  if (self === TAG_tsmultirange_array) return TAG_tsmultirange;
  if (self === TAG_tstzmultirange_array) return TAG_tstzmultirange;
  if (self === TAG_datemultirange_array) return TAG_datemultirange;
  if (self === TAG_int8multirange_array) return TAG_int8multirange;
  if (self === TAG_pg_snapshot_array) return TAG_pg_snapshot;
  if (self === TAG_xid8_array) return TAG_xid8;
  return null;
}

/** An OID above `Short.MAX` is a user-defined type, which travels as text. */
export function tagFromOid(oid: u32): Tag {
  return oid <= 0xffff ? oid : TAG_text;
}

export function tagIsJson(self: Tag): boolean {
  "use inline";
  if (self === TAG_json || self === TAG_jsonb) return true;
  return false;
}

/** `typdelim` of the elements of this array type. */
export function tagArrayDelimiter(self: Tag): u8 {
  "use inline";
  if (self === TAG_box_array) return ch(";");
  return ch(",");
}

/** Of a result column. Not read for parameters. */
export function tagIsBinaryIn(self: Tag, formats: ResultFormats): boolean {
  if (
    self === TAG_bool ||
    self === TAG_int4 ||
    self === TAG_float4 ||
    self === TAG_float8 ||
    self === TAG_timestamp ||
    self === TAG_timestamptz ||
    self === TAG_bytea ||
    self === TAG_int4_array ||
    self === TAG_float4_array
  )
    return formats !== ResultFormats.Text;
  if (self === TAG_int2_array || self === TAG_float8_array) return formats === ResultFormats.Decodable;
  if (self === TAG_numeric || self === TAG_time) return formats === ResultFormats.Raw;
  return false;
}

export function tagFormatCode(self: Tag, formats: ResultFormats): u16 {
  return bitOf(tagIsBinaryIn(self, formats));
}

/** The result columns that a Bind asks for in binary. */
export const enum ResultFormats {
  Text,
  /** Those that `DataCell` decodes from binary. */
  Decodable,
  /** Those that `.raw()` has always handed out in binary: programs parse these bytes. */
  Raw,
}
