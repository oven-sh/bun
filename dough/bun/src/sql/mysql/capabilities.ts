"use on demand";
import { bitOf } from "dough";

export class Capabilities implements Value {
  constructor(
    public CLIENTLONGPASSWORD: boolean,
    public CLIENTFOUNDROWS: boolean,
    public CLIENTLONGFLAG: boolean,
    public CLIENTCONNECTWITHDB: boolean,
    public CLIENTNOSCHEMA: boolean,
    public CLIENTCOMPRESS: boolean,
    public CLIENTODBC: boolean,
    public CLIENTLOCALFILES: boolean,
    public CLIENTIGNORESPACE: boolean,
    public CLIENTPROTOCOL41: boolean,
    public CLIENTINTERACTIVE: boolean,
    public CLIENTSSL: boolean,
    public CLIENTIGNORESIGPIPE: boolean,
    public CLIENTTRANSACTIONS: boolean,
    public CLIENTRESERVED: boolean,
    public CLIENTSECURECONNECTION: boolean,
    public CLIENTMULTISTATEMENTS: boolean,
    public CLIENTMULTIRESULTS: boolean,
    public CLIENTPSMULTIRESULTS: boolean,
    public CLIENTPLUGINAUTH: boolean,
    public CLIENTCONNECTATTRS: boolean,
    public CLIENTPLUGINAUTHLENENCCLIENTDATA: boolean,
    public CLIENTCANHANDLEEXPIREDPASSWORDS: boolean,
    public CLIENTSESSIONTRACK: boolean,
    public CLIENTDEPRECATEEOF: boolean,
    public CLIENTOPTIONALRESULTSETMETADATA: boolean,
    public CLIENTZSTDCOMPRESSIONALGORITHM: boolean,
    public CLIENTQUERYATTRIBUTES: boolean,
    public MULTIFACTORAUTHENTICATION: boolean,
    public CLIENTCAPABILITYEXTENSION: boolean,
    public CLIENTSSLVERIFYSERVERCERT: boolean,
    public CLIENTREMEMBEROPTIONS: boolean,
  ) {}

  moved(): Capabilities {
    return new Capabilities(
      this.CLIENTLONGPASSWORD,
      this.CLIENTFOUNDROWS,
      this.CLIENTLONGFLAG,
      this.CLIENTCONNECTWITHDB,
      this.CLIENTNOSCHEMA,
      this.CLIENTCOMPRESS,
      this.CLIENTODBC,
      this.CLIENTLOCALFILES,
      this.CLIENTIGNORESPACE,
      this.CLIENTPROTOCOL41,
      this.CLIENTINTERACTIVE,
      this.CLIENTSSL,
      this.CLIENTIGNORESIGPIPE,
      this.CLIENTTRANSACTIONS,
      this.CLIENTRESERVED,
      this.CLIENTSECURECONNECTION,
      this.CLIENTMULTISTATEMENTS,
      this.CLIENTMULTIRESULTS,
      this.CLIENTPSMULTIRESULTS,
      this.CLIENTPLUGINAUTH,
      this.CLIENTCONNECTATTRS,
      this.CLIENTPLUGINAUTHLENENCCLIENTDATA,
      this.CLIENTCANHANDLEEXPIREDPASSWORDS,
      this.CLIENTSESSIONTRACK,
      this.CLIENTDEPRECATEEOF,
      this.CLIENTOPTIONALRESULTSETMETADATA,
      this.CLIENTZSTDCOMPRESSIONALGORITHM,
      this.CLIENTQUERYATTRIBUTES,
      this.MULTIFACTORAUTHENTICATION,
      this.CLIENTCAPABILITYEXTENSION,
      this.CLIENTSSLVERIFYSERVERCERT,
      this.CLIENTREMEMBEROPTIONS,
    );
  }

  copy(): Capabilities {
    return new Capabilities(
      this.CLIENTLONGPASSWORD,
      this.CLIENTFOUNDROWS,
      this.CLIENTLONGFLAG,
      this.CLIENTCONNECTWITHDB,
      this.CLIENTNOSCHEMA,
      this.CLIENTCOMPRESS,
      this.CLIENTODBC,
      this.CLIENTLOCALFILES,
      this.CLIENTIGNORESPACE,
      this.CLIENTPROTOCOL41,
      this.CLIENTINTERACTIVE,
      this.CLIENTSSL,
      this.CLIENTIGNORESIGPIPE,
      this.CLIENTTRANSACTIONS,
      this.CLIENTRESERVED,
      this.CLIENTSECURECONNECTION,
      this.CLIENTMULTISTATEMENTS,
      this.CLIENTMULTIRESULTS,
      this.CLIENTPSMULTIRESULTS,
      this.CLIENTPLUGINAUTH,
      this.CLIENTCONNECTATTRS,
      this.CLIENTPLUGINAUTHLENENCCLIENTDATA,
      this.CLIENTCANHANDLEEXPIREDPASSWORDS,
      this.CLIENTSESSIONTRACK,
      this.CLIENTDEPRECATEEOF,
      this.CLIENTOPTIONALRESULTSETMETADATA,
      this.CLIENTZSTDCOMPRESSIONALGORITHM,
      this.CLIENTQUERYATTRIBUTES,
      this.MULTIFACTORAUTHENTICATION,
      this.CLIENTCAPABILITYEXTENSION,
      this.CLIENTSSLVERIFYSERVERCERT,
      this.CLIENTREMEMBEROPTIONS,
    );
  }

  become(this: Pinned<Capabilities>, other: Capabilities): void {
    this.CLIENTLONGPASSWORD = other.CLIENTLONGPASSWORD;
    this.CLIENTFOUNDROWS = other.CLIENTFOUNDROWS;
    this.CLIENTLONGFLAG = other.CLIENTLONGFLAG;
    this.CLIENTCONNECTWITHDB = other.CLIENTCONNECTWITHDB;
    this.CLIENTNOSCHEMA = other.CLIENTNOSCHEMA;
    this.CLIENTCOMPRESS = other.CLIENTCOMPRESS;
    this.CLIENTODBC = other.CLIENTODBC;
    this.CLIENTLOCALFILES = other.CLIENTLOCALFILES;
    this.CLIENTIGNORESPACE = other.CLIENTIGNORESPACE;
    this.CLIENTPROTOCOL41 = other.CLIENTPROTOCOL41;
    this.CLIENTINTERACTIVE = other.CLIENTINTERACTIVE;
    this.CLIENTSSL = other.CLIENTSSL;
    this.CLIENTIGNORESIGPIPE = other.CLIENTIGNORESIGPIPE;
    this.CLIENTTRANSACTIONS = other.CLIENTTRANSACTIONS;
    this.CLIENTRESERVED = other.CLIENTRESERVED;
    this.CLIENTSECURECONNECTION = other.CLIENTSECURECONNECTION;
    this.CLIENTMULTISTATEMENTS = other.CLIENTMULTISTATEMENTS;
    this.CLIENTMULTIRESULTS = other.CLIENTMULTIRESULTS;
    this.CLIENTPSMULTIRESULTS = other.CLIENTPSMULTIRESULTS;
    this.CLIENTPLUGINAUTH = other.CLIENTPLUGINAUTH;
    this.CLIENTCONNECTATTRS = other.CLIENTCONNECTATTRS;
    this.CLIENTPLUGINAUTHLENENCCLIENTDATA = other.CLIENTPLUGINAUTHLENENCCLIENTDATA;
    this.CLIENTCANHANDLEEXPIREDPASSWORDS = other.CLIENTCANHANDLEEXPIREDPASSWORDS;
    this.CLIENTSESSIONTRACK = other.CLIENTSESSIONTRACK;
    this.CLIENTDEPRECATEEOF = other.CLIENTDEPRECATEEOF;
    this.CLIENTOPTIONALRESULTSETMETADATA = other.CLIENTOPTIONALRESULTSETMETADATA;
    this.CLIENTZSTDCOMPRESSIONALGORITHM = other.CLIENTZSTDCOMPRESSIONALGORITHM;
    this.CLIENTQUERYATTRIBUTES = other.CLIENTQUERYATTRIBUTES;
    this.MULTIFACTORAUTHENTICATION = other.MULTIFACTORAUTHENTICATION;
    this.CLIENTCAPABILITYEXTENSION = other.CLIENTCAPABILITYEXTENSION;
    this.CLIENTSSLVERIFYSERVERCERT = other.CLIENTSSLVERIFYSERVERCERT;
    this.CLIENTREMEMBEROPTIONS = other.CLIENTREMEMBEROPTIONS;
  }

  static default(): Pinned<Capabilities> {
    "use inline";
    return new Capabilities(
      /* CLIENTLONGPASSWORD */ false,
      /* CLIENTFOUNDROWS */ false,
      /* CLIENTLONGFLAG */ false,
      /* CLIENTCONNECTWITHDB */ false,
      /* CLIENTNOSCHEMA */ false,
      /* CLIENTCOMPRESS */ false,
      /* CLIENTODBC */ false,
      /* CLIENTLOCALFILES */ false,
      /* CLIENTIGNORESPACE */ false,
      /* CLIENTPROTOCOL41 */ false,
      /* CLIENTINTERACTIVE */ false,
      /* CLIENTSSL */ false,
      /* CLIENTIGNORESIGPIPE */ false,
      /* CLIENTTRANSACTIONS */ false,
      /* CLIENTRESERVED */ false,
      /* CLIENTSECURECONNECTION */ false,
      /* CLIENTMULTISTATEMENTS */ false,
      /* CLIENTMULTIRESULTS */ false,
      /* CLIENTPSMULTIRESULTS */ false,
      /* CLIENTPLUGINAUTH */ false,
      /* CLIENTCONNECTATTRS */ false,
      /* CLIENTPLUGINAUTHLENENCCLIENTDATA */ false,
      /* CLIENTCANHANDLEEXPIREDPASSWORDS */ false,
      /* CLIENTSESSIONTRACK */ false,
      /* CLIENTDEPRECATEEOF */ false,
      /* CLIENTOPTIONALRESULTSETMETADATA */ false,
      /* CLIENTZSTDCOMPRESSIONALGORITHM */ false,
      /* CLIENTQUERYATTRIBUTES */ false,
      /* MULTIFACTORAUTHENTICATION */ false,
      /* CLIENTCAPABILITYEXTENSION */ false,
      /* CLIENTSSLVERIFYSERVERCERT */ false,
      /* CLIENTREMEMBEROPTIONS */ false,
    );
  }

  toInt(this: Pinned<Capabilities>): u32 {
    return (
      (0 |
        (bitOf(this.CLIENTLONGPASSWORD) << 0) |
        (bitOf(this.CLIENTFOUNDROWS) << 1) |
        (bitOf(this.CLIENTLONGFLAG) << 2) |
        (bitOf(this.CLIENTCONNECTWITHDB) << 3) |
        (bitOf(this.CLIENTNOSCHEMA) << 4) |
        (bitOf(this.CLIENTCOMPRESS) << 5) |
        (bitOf(this.CLIENTODBC) << 6) |
        (bitOf(this.CLIENTLOCALFILES) << 7) |
        (bitOf(this.CLIENTIGNORESPACE) << 8) |
        (bitOf(this.CLIENTPROTOCOL41) << 9) |
        (bitOf(this.CLIENTINTERACTIVE) << 10) |
        (bitOf(this.CLIENTSSL) << 11) |
        (bitOf(this.CLIENTIGNORESIGPIPE) << 12) |
        (bitOf(this.CLIENTTRANSACTIONS) << 13) |
        (bitOf(this.CLIENTRESERVED) << 14) |
        (bitOf(this.CLIENTSECURECONNECTION) << 15) |
        (bitOf(this.CLIENTMULTISTATEMENTS) << 16) |
        (bitOf(this.CLIENTMULTIRESULTS) << 17) |
        (bitOf(this.CLIENTPSMULTIRESULTS) << 18) |
        (bitOf(this.CLIENTPLUGINAUTH) << 19) |
        (bitOf(this.CLIENTCONNECTATTRS) << 20) |
        (bitOf(this.CLIENTPLUGINAUTHLENENCCLIENTDATA) << 21) |
        (bitOf(this.CLIENTCANHANDLEEXPIREDPASSWORDS) << 22) |
        (bitOf(this.CLIENTSESSIONTRACK) << 23) |
        (bitOf(this.CLIENTDEPRECATEEOF) << 24) |
        (bitOf(this.CLIENTOPTIONALRESULTSETMETADATA) << 25) |
        (bitOf(this.CLIENTZSTDCOMPRESSIONALGORITHM) << 26) |
        (bitOf(this.CLIENTQUERYATTRIBUTES) << 27) |
        (bitOf(this.MULTIFACTORAUTHENTICATION) << 28) |
        (bitOf(this.CLIENTCAPABILITYEXTENSION) << 29) |
        (bitOf(this.CLIENTSSLVERIFYSERVERCERT) << 30) |
        (bitOf(this.CLIENTREMEMBEROPTIONS) << 31)) >>>
      0
    );
  }

  static fromInt(flags: u32): Pinned<Capabilities> {
    return new Capabilities(
      /* CLIENTLONGPASSWORD */ (flags & 1) !== 0,
      /* CLIENTFOUNDROWS */ (flags & 2) !== 0,
      /* CLIENTLONGFLAG */ (flags & 4) !== 0,
      /* CLIENTCONNECTWITHDB */ (flags & 8) !== 0,
      /* CLIENTNOSCHEMA */ (flags & 16) !== 0,
      /* CLIENTCOMPRESS */ (flags & 32) !== 0,
      /* CLIENTODBC */ (flags & 64) !== 0,
      /* CLIENTLOCALFILES */ (flags & 128) !== 0,
      /* CLIENTIGNORESPACE */ (flags & 0x100) !== 0,
      /* CLIENTPROTOCOL41 */ (flags & 0x200) !== 0,
      /* CLIENTINTERACTIVE */ (flags & 0x400) !== 0,
      /* CLIENTSSL */ (flags & 0x800) !== 0,
      /* CLIENTIGNORESIGPIPE */ (flags & 0x1000) !== 0,
      /* CLIENTTRANSACTIONS */ (flags & 0x2000) !== 0,
      /* CLIENTRESERVED */ (flags & 0x4000) !== 0,
      /* CLIENTSECURECONNECTION */ (flags & 0x8000) !== 0,
      /* CLIENTMULTISTATEMENTS */ (flags & 0x10000) !== 0,
      /* CLIENTMULTIRESULTS */ (flags & 0x20000) !== 0,
      /* CLIENTPSMULTIRESULTS */ (flags & 0x40000) !== 0,
      /* CLIENTPLUGINAUTH */ (flags & 0x80000) !== 0,
      /* CLIENTCONNECTATTRS */ (flags & 0x100000) !== 0,
      /* CLIENTPLUGINAUTHLENENCCLIENTDATA */ (flags & 0x200000) !== 0,
      /* CLIENTCANHANDLEEXPIREDPASSWORDS */ (flags & 0x400000) !== 0,
      /* CLIENTSESSIONTRACK */ (flags & 0x800000) !== 0,
      /* CLIENTDEPRECATEEOF */ (flags & 0x1000000) !== 0,
      /* CLIENTOPTIONALRESULTSETMETADATA */ (flags & 0x2000000) !== 0,
      /* CLIENTZSTDCOMPRESSIONALGORITHM */ (flags & 0x4000000) !== 0,
      /* CLIENTQUERYATTRIBUTES */ (flags & 0x8000000) !== 0,
      /* MULTIFACTORAUTHENTICATION */ (flags & 0x10000000) !== 0,
      /* CLIENTCAPABILITYEXTENSION */ (flags & 0x20000000) !== 0,
      /* CLIENTSSLVERIFYSERVERCERT */ (flags & 0x40000000) !== 0,
      /* CLIENTREMEMBEROPTIONS */ (flags & 0x80000000) !== 0,
    );
  }

  /**
   * Returns the intersection of two capability sets (AND).
   * Per MySQL protocol, the client should only request capabilities
   * that the server also advertises.
   */
  intersect(this: Pinned<Capabilities>, other: Pinned<Capabilities>): Pinned<Capabilities> {
    "use inline";
    return Capabilities.fromInt((this.toInt() & other.toInt()) >>> 0);
  }

  static getDefaultCapabilities(ssl: boolean, hasDbName: boolean, foundRows: boolean): Pinned<Capabilities> {
    return new Capabilities(
      /* CLIENTLONGPASSWORD */ false,
      foundRows,
      /* CLIENTLONGFLAG */ false,
      /* CLIENTCONNECTWITHDB */ hasDbName,
      /* CLIENTNOSCHEMA */ false,
      /* CLIENTCOMPRESS */ false,
      /* CLIENTODBC */ false,
      /* CLIENTLOCALFILES */ false,
      /* CLIENTIGNORESPACE */ false,
      /* CLIENTPROTOCOL41 */ true,
      /* CLIENTINTERACTIVE */ false,
      ssl,
      /* CLIENTIGNORESIGPIPE */ false,
      /* CLIENTTRANSACTIONS */ false,
      /* CLIENTRESERVED */ false,
      /* CLIENTSECURECONNECTION */ true,
      /* CLIENTMULTISTATEMENTS */ true,
      /* CLIENTMULTIRESULTS */ true,
      /* CLIENTPSMULTIRESULTS */ false,
      /* CLIENTPLUGINAUTH */ true,
      /* CLIENTCONNECTATTRS */ false,
      /* CLIENTPLUGINAUTHLENENCCLIENTDATA */ false,
      /* CLIENTCANHANDLEEXPIREDPASSWORDS */ false,
      /* CLIENTSESSIONTRACK */ false,
      /* CLIENTDEPRECATEEOF */ true,
      /* CLIENTOPTIONALRESULTSETMETADATA */ false,
      /* CLIENTZSTDCOMPRESSIONALGORITHM */ false,
      /* CLIENTQUERYATTRIBUTES */ false,
      /* MULTIFACTORAUTHENTICATION */ false,
      /* CLIENTCAPABILITYEXTENSION */ false,
      /* CLIENTSSLVERIFYSERVERCERT */ false,
      /* CLIENTREMEMBEROPTIONS */ false,
    );
  }
}

export class MariaDBCapabilities implements Value {
  constructor(
    readonly MARIADBCLIENTPROGRESS: boolean,
    readonly MARIADBCLIENTCOMMULTI: boolean,
    readonly MARIADBCLIENTSTMTBULKOPERATIONS: boolean,
    readonly MARIADBCLIENTEXTENDEDTYPEINFO: boolean,
    readonly MARIADBCLIENTCACHEMETADATA: boolean,
    readonly MARIADBCLIENTBULKUNITRESULTS: boolean,
  ) {}

  static default(): MariaDBCapabilities {
    return new MariaDBCapabilities(
      /* MARIADBCLIENTPROGRESS */ false,
      /* MARIADBCLIENTCOMMULTI */ false,
      /* MARIADBCLIENTSTMTBULKOPERATIONS */ false,
      /* MARIADBCLIENTEXTENDEDTYPEINFO */ false,
      /* MARIADBCLIENTCACHEMETADATA */ false,
      /* MARIADBCLIENTBULKUNITRESULTS */ false,
    );
  }

  toInt(): u32 {
    "use inline";
    return (
      0 |
      (bitOf(this.MARIADBCLIENTPROGRESS) << 0) |
      (bitOf(this.MARIADBCLIENTCOMMULTI) << 1) |
      (bitOf(this.MARIADBCLIENTSTMTBULKOPERATIONS) << 2) |
      (bitOf(this.MARIADBCLIENTEXTENDEDTYPEINFO) << 3) |
      (bitOf(this.MARIADBCLIENTCACHEMETADATA) << 4) |
      (bitOf(this.MARIADBCLIENTBULKUNITRESULTS) << 5)
    );
  }

  static fromInt(flags: u32): MariaDBCapabilities {
    "use inline";
    return new MariaDBCapabilities(
      /* MARIADBCLIENTPROGRESS */ (flags & 1) !== 0,
      /* MARIADBCLIENTCOMMULTI */ (flags & 2) !== 0,
      /* MARIADBCLIENTSTMTBULKOPERATIONS */ (flags & 4) !== 0,
      /* MARIADBCLIENTEXTENDEDTYPEINFO */ (flags & 8) !== 0,
      /* MARIADBCLIENTCACHEMETADATA */ (flags & 16) !== 0,
      /* MARIADBCLIENTBULKUNITRESULTS */ (flags & 32) !== 0,
    );
  }

  /**
   * Returns the intersection of two capability sets (AND).
   * Per MySQL protocol, the client should only request capabilities
   * that the server also advertises.
   */
  intersect(other: MariaDBCapabilities): MariaDBCapabilities {
    return MariaDBCapabilities.fromInt((this.toInt() & other.toInt()) >>> 0);
  }

  static getDefaultCapabilities(): MariaDBCapabilities {
    "use inline";
    // MariaDB serves JSON columns as plain LONGTEXT/BLOB; the extended
    // column metadata this negotiates carries their format=json marker.
    return new MariaDBCapabilities(
      /* MARIADBCLIENTPROGRESS */ false,
      /* MARIADBCLIENTCOMMULTI */ false,
      /* MARIADBCLIENTSTMTBULKOPERATIONS */ false,
      /* MARIADBCLIENTEXTENDEDTYPEINFO */ true,
      /* MARIADBCLIENTCACHEMETADATA */ false,
      /* MARIADBCLIENTBULKUNITRESULTS */ false,
    );
  }
}
