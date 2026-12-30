var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/dialects/sql-text.ts
function dollarTagAt(text, i) {
  if (text[i] !== "$") return null;
  const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 64));
  return m ? m[0] : null;
}
function stripComments(sql) {
  let out = "";
  let i = 0;
  let q = null;
  while (i < sql.length) {
    const ch = sql[i];
    if (q) {
      out += ch;
      if (ch === q) {
        if (sql[i + 1] === q) {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        q = null;
      }
      i++;
      continue;
    }
    if (ch === "$") {
      const tag = dollarTagAt(sql, i);
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        if (end < 0) {
          out += sql.slice(i);
          break;
        }
        out += sql.slice(i, end + tag.length);
        i = end + tag.length;
        continue;
      }
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      q = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}
function splitStatements(sql) {
  const clean = stripComments(sql);
  const stmts = [];
  let cur = "";
  let q = null;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const nx = clean[i + 1];
    if (q) {
      cur += ch;
      if (ch === q) {
        if (nx === q) {
          cur += nx;
          i++;
          continue;
        }
        q = null;
      }
      continue;
    }
    if (ch === "$") {
      const tag = dollarTagAt(clean, i);
      if (tag) {
        const end = clean.indexOf(tag, i + tag.length);
        if (end < 0) {
          cur += clean.slice(i);
          i = clean.length;
          continue;
        }
        cur += clean.slice(i, end + tag.length);
        i = end + tag.length - 1;
        continue;
      }
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      q = ch;
      cur += ch;
      continue;
    }
    if (ch === ";") {
      if (cur.trim()) stmts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) stmts.push(cur.trim());
  return stmts;
}
function blankLiterals(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const q = ch;
      out += q;
      i++;
      while (i < text.length) {
        const c = text[i];
        if (c === "\\" && i + 1 < text.length) {
          out += "  ";
          i += 2;
          continue;
        }
        if (c === q) {
          if (text[i + 1] === q) {
            out += "  ";
            i += 2;
            continue;
          }
          out += q;
          i++;
          break;
        }
        out += " ";
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}
function firstKeyword(clean) {
  return /^\s*([A-Za-z_]+)/.exec(clean)?.[1]?.toUpperCase() ?? "";
}
function isWriteStatement(stmt) {
  const clean = stripComments(stmt);
  if (!clean.trim()) return false;
  if (WITH_DML_RE.test(blankLiterals(clean))) return true;
  const kw = firstKeyword(clean);
  if (!READ_STARTERS.has(kw)) return true;
  if (kw === "EXPLAIN") return EXPLAIN_ANALYZE_DML_RE.test(blankLiterals(clean));
  if (kw === "SELECT" || kw === "WITH" || kw === "VALUES" || kw === "TABLE") {
    const code = blankLiterals(clean);
    return SELECT_SIDE_EFFECTS.some((re) => re.test(code));
  }
  return false;
}
function isDropStatement(stmt) {
  return DROP_TABLE_RE.test(stripComments(stmt));
}
function isHighRiskStatement(stmt) {
  const clean = stripComments(stmt);
  if (!clean.trim()) return false;
  const code = blankLiterals(clean);
  if (WITH_DML_RE.test(code)) return true;
  const kw = firstKeyword(clean);
  if (HIGH_RISK_STARTERS.has(kw)) return true;
  if (kw === "EXPLAIN") return EXPLAIN_ANALYZE_DML_RE.test(code);
  if (READ_STARTERS.has(kw)) return SELECT_SIDE_EFFECTS.some((re) => re.test(code));
  return false;
}
function writeReasonOf(stmt) {
  const clean = stripComments(stmt);
  if (WITH_DML_RE.test(clean)) return "CTE \u5185\u5305\u542B DML";
  const kw = firstKeyword(clean);
  if (!kw || READ_STARTERS.has(kw)) {
    if (kw === "EXPLAIN" && EXPLAIN_ANALYZE_DML_RE.test(clean)) return "EXPLAIN ANALYZE \u4F1A\u771F\u6B63\u6267\u884C\u88AB\u5206\u6790\u7684\u8BED\u53E5";
    if (SELECT_SIDE_EFFECTS.some((re) => re.test(clean))) return "\u67E5\u8BE2\u8BED\u53E5\u5E26\u6709\u5199\u526F\u4F5C\u7528\uFF08INTO OUTFILE / \u884C\u9501 / \u526F\u4F5C\u7528\u51FD\u6570\uFF09";
    return void 0;
  }
  return WRITE_KEYWORDS.has(kw) ? `\u5199\u8BED\u53E5 ${kw}` : `\u672A\u5728\u767D\u540D\u5355\u5185\u7684\u8BED\u53E5 ${kw}\uFF08\u4FDD\u5B88\u6309\u5199\uFF09`;
}
var READ_STARTERS, WRITE_KEYWORDS, WITH_DML_RE, SELECT_SIDE_EFFECTS, EXPLAIN_ANALYZE_DML_RE, DROP_TABLE_RE, HIGH_RISK_STARTERS;
var init_sql_text = __esm({
  "src/dialects/sql-text.ts"() {
    "use strict";
    READ_STARTERS = /* @__PURE__ */ new Set([
      "SELECT",
      "WITH",
      "SHOW",
      "DESCRIBE",
      "DESC",
      "EXPLAIN",
      "VALUES",
      "TABLE",
      "HELP"
    ]);
    WRITE_KEYWORDS = /* @__PURE__ */ new Set([
      "INSERT",
      "UPDATE",
      "DELETE",
      "MERGE",
      "REPLACE",
      "UPSERT",
      "CREATE",
      "ALTER",
      "DROP",
      "TRUNCATE",
      "RENAME",
      "COMMENT",
      "REINDEX",
      "CLUSTER",
      "GRANT",
      "REVOKE",
      "SET",
      "RESET",
      "USE",
      "ATTACH",
      "DETACH",
      "LOAD",
      "IMPORT",
      "EXPORT",
      "COPY",
      "DO",
      "CALL",
      "EXEC",
      "EXECUTE",
      "VACUUM",
      "ANALYZE",
      "OPTIMIZE",
      "MSCK",
      "CACHE",
      "UNCACHE",
      "REFRESH",
      "BEGIN",
      "START",
      "COMMIT",
      "ROLLBACK",
      "SAVEPOINT",
      "RELEASE",
      "PREPARE",
      "DEALLOCATE"
    ]);
    WITH_DML_RE = /^\s*WITH\b[\s\S]*\b(INSERT|UPDATE|DELETE|MERGE)\b/i;
    SELECT_SIDE_EFFECTS = [
      /\bINTO\s+(?:OUTFILE|DUMPFILE)\b/i,
      // MySQL 落盘
      /\bINTO\s+(?!OUTFILE\b|DUMPFILE\b|@)[A-Za-z_"`[]/i,
      // PG SELECT ... INTO <表>
      /\bFOR\s+(?:NO\s+KEY\s+)?UPDATE\b/i,
      // 行锁（写事务意图）
      /\bFOR\s+SHARE\b/i,
      /\bLOCK\s+IN\s+SHARE\s+MODE\b/i,
      // 带服务端副作用的函数：读语句外壳下的写/文件读取
      /\b(?:nextval|setval|lo_import|lo_export|lo_unlink|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_write_file|pg_logical_emit_message|dblink_exec|dblink_connect)\s*\(/i
    ];
    EXPLAIN_ANALYZE_DML_RE = /\bANALYZE\b[\s\S]*\b(?:INSERT|UPDATE|DELETE|MERGE|CREATE|DROP|ALTER|TRUNCATE|COPY|CALL|EXECUTE)\b/i;
    DROP_TABLE_RE = /^\s*DROP\s+(TABLE|DATABASE|SCHEMA)\b/i;
    HIGH_RISK_STARTERS = /* @__PURE__ */ new Set([
      "CREATE",
      "ALTER",
      "DROP",
      "TRUNCATE",
      "RENAME",
      "COMMENT",
      "REINDEX",
      "CLUSTER",
      "GRANT",
      "REVOKE",
      "SET",
      "RESET",
      "ATTACH",
      "DETACH",
      "COPY",
      "LOAD",
      "IMPORT",
      "EXPORT",
      "DO",
      "VACUUM",
      "ANALYZE",
      "OPTIMIZE",
      "MSCK",
      "CALL",
      "EXEC",
      "EXECUTE",
      "PREPARE",
      "DEALLOCATE"
    ]);
  }
});

// src/dialects/dialect.ts
function register(d) {
  registry.set(d.id, d);
}
function likeMatch(name, pattern) {
  const re = new RegExp(
    "^" + pattern.split("").map(
      (ch) => ch === "%" ? ".*" : ch === "_" ? "." : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    ).join("") + "$",
    "i"
  );
  return re.test(name);
}
function filterTables(tables, pattern) {
  if (!pattern) return tables;
  return tables.filter((t) => likeMatch(t.name, pattern) || (t.schema ? likeMatch(t.schema, pattern) : false));
}
function withTimeout(p, ms, what) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what}\u8D85\u65F6\uFF08${ms}ms\uFF09`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}
var registry;
var init_dialect = __esm({
  "src/dialects/dialect.ts"() {
    "use strict";
    registry = /* @__PURE__ */ new Map();
  }
});

// src/config/scope.ts
function readScope(ctx) {
  const entries = ctx.sessionManager.getEntries();
  let data = null;
  for (const e of entries) {
    if (e && typeof e === "object" && e.type === "custom" && e.customType === SCOPE_CUSTOM_TYPE) {
      data = e.data ?? null;
    }
  }
  return data?.selected ?? [];
}
function saveScope(pi, selected) {
  pi.appendEntry(SCOPE_CUSTOM_TYPE, { selected, updatedAt: Date.now() });
}
function parseUseArg(arg) {
  const m = /^([a-z0-9_]+)(?::(read|write))?$/.exec(arg.trim().toLowerCase());
  if (!m) return null;
  return { id: m[1], level: m[2] ?? "read" };
}
var SCOPE_CUSTOM_TYPE;
var init_scope = __esm({
  "src/config/scope.ts"() {
    "use strict";
    SCOPE_CUSTOM_TYPE = "pi.db.scope";
  }
});

// node_modules/typebox/build/system/memory/metrics.mjs
var Metrics;
var init_metrics = __esm({
  "node_modules/typebox/build/system/memory/metrics.mjs"() {
    Metrics = {
      assign: 0,
      create: 0,
      clone: 0,
      discard: 0,
      update: 0
    };
  }
});

// node_modules/typebox/build/guard/string.mjs
function IsBetween(value, min, max) {
  return value >= min && value <= max;
}
function IsZeroWidthJoiner(value) {
  return value === 8205;
}
function IsHighSurrogate(value) {
  return IsBetween(value, 55296, 56319);
}
function IsRegionalIndicator(value) {
  return IsBetween(value, 127462, 127487);
}
function IsVariationSelector(value) {
  return IsBetween(value, 65024, 65039);
}
function IsCombiningMark(value) {
  return IsBetween(value, 768, 879) || IsBetween(value, 6832, 6911) || IsBetween(value, 7616, 7679) || IsBetween(value, 65056, 65071);
}
function CodePointLength(value) {
  return value > 65535 ? 2 : 1;
}
function ConsumeModifiers(value, index) {
  while (index < value.length) {
    const point = value.codePointAt(index);
    if (IsCombiningMark(point) || IsVariationSelector(point)) {
      index += CodePointLength(point);
    } else {
      break;
    }
  }
  return index;
}
function NextGraphemeClusterIndex(value, clusterStart) {
  const startCP = value.codePointAt(clusterStart);
  let clusterEnd = clusterStart + CodePointLength(startCP);
  clusterEnd = ConsumeModifiers(value, clusterEnd);
  while (clusterEnd < value.length - 1 && IsZeroWidthJoiner(value.codePointAt(clusterEnd))) {
    const nextCP = value.codePointAt(clusterEnd + 1);
    clusterEnd += 1 + CodePointLength(nextCP);
    clusterEnd = ConsumeModifiers(value, clusterEnd);
  }
  if (IsRegionalIndicator(startCP) && clusterEnd < value.length && IsRegionalIndicator(value.codePointAt(clusterEnd))) {
    clusterEnd += CodePointLength(value.codePointAt(clusterEnd));
  }
  return clusterEnd;
}
function IsGraphemeCodePoint(value) {
  return value >= 768 && // above special range
  (IsHighSurrogate(value) || IsCombiningMark(value) || IsVariationSelector(value) || IsZeroWidthJoiner(value));
}
function GraphemeCount(value) {
  let count = 0;
  let index = 0;
  while (index < value.length) {
    index = NextGraphemeClusterIndex(value, index);
    count++;
  }
  return count;
}
function IsMinLengthSegmented(value, minLength) {
  let count = 0;
  let index = 0;
  while (index < value.length) {
    index = NextGraphemeClusterIndex(value, index);
    if (++count >= minLength)
      return true;
  }
  return false;
}
function IsMaxLengthSegmented(value, maxLength) {
  let count = 0;
  let index = 0;
  while (index < value.length) {
    index = NextGraphemeClusterIndex(value, index);
    if (++count > maxLength)
      return false;
  }
  return true;
}
function IsMinLength(value, minLength) {
  if (minLength === 0)
    return true;
  if (value.length < minLength)
    return false;
  let index = 0;
  while (true) {
    if (IsGraphemeCodePoint(value.charCodeAt(index))) {
      return IsMinLengthSegmented(value, minLength);
    }
    if (++index >= minLength)
      return true;
  }
}
function IsMaxLength(value, maxLength) {
  if (value.length <= maxLength)
    return true;
  let index = 0;
  while (true) {
    if (IsGraphemeCodePoint(value.charCodeAt(index))) {
      return IsMaxLengthSegmented(value, maxLength);
    }
    if (++index > maxLength)
      return false;
  }
}
var init_string = __esm({
  "node_modules/typebox/build/guard/string.mjs"() {
  }
});

// node_modules/typebox/build/guard/guard.mjs
var guard_exports = {};
__export(guard_exports, {
  Counted: () => Counted,
  Entries: () => Entries,
  EntriesRegExp: () => EntriesRegExp,
  Every: () => Every,
  EveryAll: () => EveryAll,
  GraphemeCount: () => GraphemeCount2,
  HasPropertyKey: () => HasPropertyKey,
  IsArray: () => IsArray,
  IsBigInt: () => IsBigInt,
  IsBoolean: () => IsBoolean,
  IsClassInstance: () => IsClassInstance,
  IsConstructor: () => IsConstructor,
  IsDeepEqual: () => IsDeepEqual,
  IsEqual: () => IsEqual,
  IsFunction: () => IsFunction,
  IsGreaterEqualThan: () => IsGreaterEqualThan,
  IsGreaterThan: () => IsGreaterThan,
  IsInteger: () => IsInteger,
  IsLessEqualThan: () => IsLessEqualThan,
  IsLessThan: () => IsLessThan,
  IsMaxLength: () => IsMaxLength2,
  IsMinLength: () => IsMinLength2,
  IsMultipleOf: () => IsMultipleOf,
  IsNull: () => IsNull,
  IsNumber: () => IsNumber,
  IsObject: () => IsObject,
  IsObjectNotArray: () => IsObjectNotArray,
  IsString: () => IsString,
  IsSymbol: () => IsSymbol,
  IsUndefined: () => IsUndefined,
  IsUnsafePropertyKey: () => IsUnsafePropertyKey,
  IsValueLike: () => IsValueLike,
  Keys: () => Keys,
  ShiftLeft: () => ShiftLeft,
  Some: () => Some,
  SomeAll: () => SomeAll,
  Symbols: () => Symbols,
  Values: () => Values
});
function IsArray(value) {
  return Array.isArray(value);
}
function IsBigInt(value) {
  return IsEqual(typeof value, "bigint");
}
function IsBoolean(value) {
  return IsEqual(typeof value, "boolean");
}
function IsConstructor(value) {
  if (IsUndefined(value) || !IsFunction(value))
    return false;
  const result = Function.prototype.toString.call(value);
  if (/^class\s/.test(result))
    return true;
  if (/\[native code\]/.test(result))
    return true;
  return false;
}
function IsFunction(value) {
  return IsEqual(typeof value, "function");
}
function IsInteger(value) {
  return Number.isInteger(value);
}
function IsNull(value) {
  return IsEqual(value, null);
}
function IsNumber(value) {
  return Number.isFinite(value);
}
function IsObjectNotArray(value) {
  return IsObject(value) && !IsArray(value);
}
function IsObject(value) {
  return IsEqual(typeof value, "object") && !IsNull(value);
}
function IsString(value) {
  return IsEqual(typeof value, "string");
}
function IsSymbol(value) {
  return IsEqual(typeof value, "symbol");
}
function IsUndefined(value) {
  return IsEqual(value, void 0);
}
function IsEqual(left, right) {
  return left === right;
}
function IsGreaterThan(left, right) {
  return left > right;
}
function IsLessThan(left, right) {
  return left < right;
}
function IsLessEqualThan(left, right) {
  return left <= right;
}
function IsGreaterEqualThan(left, right) {
  return left >= right;
}
function IsMultipleOf(dividend, divisor) {
  if (IsBigInt(dividend) || IsBigInt(divisor)) {
    return BigInt(dividend) % BigInt(divisor) === 0n;
  }
  const tolerance = 1e-10;
  if (!IsNumber(dividend))
    return true;
  if (IsInteger(dividend) && 1 / divisor % 1 === 0)
    return true;
  const mod = dividend % divisor;
  return Math.min(Math.abs(mod), Math.abs(mod - divisor), Math.abs(mod + divisor)) < tolerance;
}
function IsClassInstance(value) {
  if (!IsObject(value))
    return false;
  const proto = globalThis.Object.getPrototypeOf(value);
  if (IsNull(proto))
    return false;
  return IsEqual(typeof proto.constructor, "function") && !(IsEqual(proto.constructor, globalThis.Object) || IsEqual(proto.constructor.name, "Object"));
}
function IsValueLike(value) {
  return IsBigInt(value) || IsBoolean(value) || IsNull(value) || IsNumber(value) || IsString(value) || IsUndefined(value);
}
function GraphemeCount2(value) {
  return GraphemeCount(value);
}
function IsMaxLength2(value, length) {
  return IsMaxLength(value, length);
}
function IsMinLength2(value, length) {
  return IsMinLength(value, length);
}
function Every(value, offset, callback) {
  return value.every((item, index) => index < offset || callback(item, index));
}
function EveryAll(value, offset, callback) {
  let result = true;
  value.forEach((item, index) => {
    if (index >= offset && !callback(item, index))
      result = false;
  });
  return result;
}
function Some(value, callback) {
  return value.some((value2, index) => callback(value2, index));
}
function SomeAll(value, callback) {
  let result = false;
  value.forEach((item, index) => {
    if (callback(item, index))
      result = true;
  });
  return result;
}
function Counted(value, callback) {
  return value.reduce((result, value2, index) => callback(value2, index) ? ++result : result, 0);
}
function ShiftLeft(array, true_, false_) {
  return IsEqual(array.length, 0) ? false_() : true_(array[0], array.slice(1));
}
function IsUnsafePropertyKey(key) {
  return IsEqual(key, "__proto__") || IsEqual(key, "constructor") || IsEqual(key, "prototype");
}
function HasPropertyKey(value, key) {
  return IsUnsafePropertyKey(key) ? Object.prototype.hasOwnProperty.call(value, key) : key in value;
}
function EntriesRegExp(value) {
  return Keys(value).map((key) => [new RegExp(`^${key}$`), value[key]]);
}
function Entries(value) {
  return Object.entries(value);
}
function Keys(value) {
  return Object.getOwnPropertyNames(value);
}
function Symbols(value) {
  return Object.getOwnPropertySymbols(value);
}
function Values(value) {
  return Object.values(value);
}
function DeepEqualObject(left, right) {
  if (!IsObject(right))
    return false;
  const keys = Keys(left);
  return IsEqual(keys.length, Keys(right).length) && keys.every((key) => IsDeepEqual(left[key], right[key]));
}
function DeepEqualArray(left, right) {
  return IsArray(right) && IsEqual(left.length, right.length) && left.every((_, index) => IsDeepEqual(left[index], right[index]));
}
function IsDeepEqual(left, right) {
  return IsArray(left) ? DeepEqualArray(left, right) : IsObject(left) ? DeepEqualObject(left, right) : IsEqual(left, right);
}
var init_guard = __esm({
  "node_modules/typebox/build/guard/guard.mjs"() {
    init_string();
  }
});

// node_modules/typebox/build/guard/emit.mjs
var init_emit = __esm({
  "node_modules/typebox/build/guard/emit.mjs"() {
    init_guard();
  }
});

// node_modules/typebox/build/guard/globals.mjs
var globals_exports = {};
__export(globals_exports, {
  IsBigInt64Array: () => IsBigInt64Array,
  IsBigUint64Array: () => IsBigUint64Array,
  IsBoolean: () => IsBoolean2,
  IsDate: () => IsDate,
  IsFloat32Array: () => IsFloat32Array,
  IsFloat64Array: () => IsFloat64Array,
  IsInt16Array: () => IsInt16Array,
  IsInt32Array: () => IsInt32Array,
  IsInt8Array: () => IsInt8Array,
  IsMap: () => IsMap,
  IsNumber: () => IsNumber2,
  IsRegExp: () => IsRegExp,
  IsSet: () => IsSet,
  IsString: () => IsString2,
  IsTypeArray: () => IsTypeArray,
  IsUint16Array: () => IsUint16Array,
  IsUint32Array: () => IsUint32Array,
  IsUint8Array: () => IsUint8Array,
  IsUint8ClampedArray: () => IsUint8ClampedArray
});
function IsBoolean2(value) {
  return value instanceof Boolean;
}
function IsNumber2(value) {
  return value instanceof Number;
}
function IsString2(value) {
  return value instanceof String;
}
function IsTypeArray(value) {
  return globalThis.ArrayBuffer.isView(value);
}
function IsInt8Array(value) {
  return value instanceof globalThis.Int8Array;
}
function IsUint8Array(value) {
  return value instanceof globalThis.Uint8Array;
}
function IsUint8ClampedArray(value) {
  return value instanceof globalThis.Uint8ClampedArray;
}
function IsInt16Array(value) {
  return value instanceof globalThis.Int16Array;
}
function IsUint16Array(value) {
  return value instanceof globalThis.Uint16Array;
}
function IsInt32Array(value) {
  return value instanceof globalThis.Int32Array;
}
function IsUint32Array(value) {
  return value instanceof globalThis.Uint32Array;
}
function IsFloat32Array(value) {
  return value instanceof globalThis.Float32Array;
}
function IsFloat64Array(value) {
  return value instanceof globalThis.Float64Array;
}
function IsBigInt64Array(value) {
  return value instanceof globalThis.BigInt64Array;
}
function IsBigUint64Array(value) {
  return value instanceof globalThis.BigUint64Array;
}
function IsRegExp(value) {
  return value instanceof globalThis.RegExp;
}
function IsDate(value) {
  return value instanceof globalThis.Date;
}
function IsSet(value) {
  return value instanceof globalThis.Set;
}
function IsMap(value) {
  return value instanceof globalThis.Map;
}
var init_globals = __esm({
  "node_modules/typebox/build/guard/globals.mjs"() {
  }
});

// node_modules/typebox/build/guard/native.mjs
var init_native = __esm({
  "node_modules/typebox/build/guard/native.mjs"() {
    init_guard();
  }
});

// node_modules/typebox/build/guard/index.mjs
var init_guard2 = __esm({
  "node_modules/typebox/build/guard/index.mjs"() {
    init_emit();
    init_globals();
    init_native();
    init_guard();
    init_guard();
  }
});

// node_modules/typebox/build/system/settings/settings.mjs
var settings_exports = {};
__export(settings_exports, {
  Get: () => Get,
  Reset: () => Reset,
  Set: () => Set2
});
function Reset() {
  settings.immutableTypes = false;
  settings.maxErrors = 8;
  settings.maxInstantiationCount = 128;
  settings.useAcceleration = true;
  settings.exactOptionalPropertyTypes = false;
  settings.enumerableKind = false;
  settings.correctiveParse = false;
  settings.unionPrioritySort = true;
}
function Set2(options) {
  for (const key of guard_exports.Keys(options)) {
    const value = options[key];
    if (value !== void 0) {
      Object.defineProperty(settings, key, { value });
    }
  }
}
function Get() {
  return settings;
}
var settings;
var init_settings = __esm({
  "node_modules/typebox/build/system/settings/settings.mjs"() {
    init_guard2();
    settings = {
      immutableTypes: false,
      maxErrors: 8,
      maxInstantiationCount: 128,
      useAcceleration: true,
      exactOptionalPropertyTypes: false,
      enumerableKind: false,
      correctiveParse: false,
      unionPrioritySort: true
    };
  }
});

// node_modules/typebox/build/system/settings/index.mjs
var init_settings2 = __esm({
  "node_modules/typebox/build/system/settings/index.mjs"() {
    init_settings();
  }
});

// node_modules/typebox/build/system/memory/freeze.mjs
function Freeze(value) {
  return settings_exports.Get().immutableTypes ? Object.freeze(value) : value;
}
var init_freeze = __esm({
  "node_modules/typebox/build/system/memory/freeze.mjs"() {
    init_settings2();
  }
});

// node_modules/typebox/build/system/memory/assign.mjs
function Assign(left, right) {
  Metrics.assign += 1;
  return Freeze({ ...left, ...right });
}
var init_assign = __esm({
  "node_modules/typebox/build/system/memory/assign.mjs"() {
    init_metrics();
    init_freeze();
  }
});

// node_modules/typebox/build/system/memory/clone.mjs
function FromClassInstance(value) {
  return value;
}
function IsSchemaObject(value) {
  return guard_exports.HasPropertyKey(value, "~kind") || guard_exports.HasPropertyKey(value, "~unsafe");
}
function FromSchemaObject(value) {
  const result = {};
  for (const key of guard_exports.Keys(value)) {
    if (guard_exports.IsUnsafePropertyKey(key))
      continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    descriptor.value = FromValue(descriptor.value);
    if (guard_exports.IsEqual(descriptor.enumerable, true)) {
      result[key] = descriptor.value;
    } else {
      Object.defineProperty(result, key, descriptor);
    }
  }
  return result;
}
function FromPlainObject(value) {
  const result = {};
  for (const key of guard_exports.Keys(value)) {
    if (guard_exports.IsUnsafePropertyKey(key))
      continue;
    result[key] = FromValue(value[key]);
  }
  for (const key of guard_exports.Symbols(value)) {
    result[key] = FromValue(value[key]);
  }
  return result;
}
function FromObject(value) {
  return guard_exports.IsClassInstance(value) ? FromClassInstance(value) : IsSchemaObject(value) ? FromSchemaObject(value) : FromPlainObject(value);
}
function FromArray(value) {
  return value.map((element) => FromValue(element));
}
function FromTypedArray(value) {
  return value.slice();
}
function FromRegExp(value) {
  return new RegExp(value.source, value.flags);
}
function FromMap(value) {
  return new Map(FromValue([...value.entries()]));
}
function FromSet(value) {
  return new Set(FromValue([...value.values()]));
}
function FromValue(value) {
  return globals_exports.IsTypeArray(value) ? FromTypedArray(value) : globals_exports.IsRegExp(value) ? FromRegExp(value) : globals_exports.IsMap(value) ? FromMap(value) : globals_exports.IsSet(value) ? FromSet(value) : guard_exports.IsArray(value) ? FromArray(value) : guard_exports.IsObject(value) ? FromObject(value) : value;
}
function Clone(value) {
  Metrics.clone += 1;
  return FromValue(value);
}
var init_clone = __esm({
  "node_modules/typebox/build/system/memory/clone.mjs"() {
    init_guard2();
    init_metrics();
  }
});

// node_modules/typebox/build/system/memory/create.mjs
function MergeHidden(left, right) {
  for (const key of Object.keys(right)) {
    Object.defineProperty(left, key, {
      configurable: true,
      writable: true,
      enumerable: false,
      value: right[key]
    });
  }
  return left;
}
function Merge(left, right) {
  return { ...left, ...right };
}
function Create(hidden, enumerable, options = {}) {
  Metrics.create += 1;
  const withOptions = Merge(enumerable, options);
  const withHidden = settings_exports.Get().enumerableKind ? Merge(withOptions, hidden) : MergeHidden(withOptions, hidden);
  return Freeze(withHidden);
}
var init_create = __esm({
  "node_modules/typebox/build/system/memory/create.mjs"() {
    init_settings2();
    init_metrics();
    init_freeze();
  }
});

// node_modules/typebox/build/system/memory/discard.mjs
function Discard(value, propertyKeys) {
  Metrics.discard += 1;
  const result = {};
  for (const key of guard_exports.Keys(value)) {
    if (propertyKeys.includes(key))
      continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    descriptor.value = Clone(descriptor.value);
    Object.defineProperty(result, key, descriptor);
  }
  return Freeze(result);
}
var init_discard = __esm({
  "node_modules/typebox/build/system/memory/discard.mjs"() {
    init_guard2();
    init_metrics();
    init_freeze();
    init_clone();
  }
});

// node_modules/typebox/build/system/memory/update.mjs
function Update(current, hidden, enumerable) {
  Metrics.update += 1;
  const settings2 = settings_exports.Get();
  const result = Clone(current);
  for (const key of Object.keys(hidden)) {
    Object.defineProperty(result, key, {
      configurable: true,
      writable: true,
      enumerable: settings2.enumerableKind,
      value: hidden[key]
    });
  }
  for (const key of Object.keys(enumerable)) {
    Object.defineProperty(result, key, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: enumerable[key]
    });
  }
  return Freeze(result);
}
var init_update = __esm({
  "node_modules/typebox/build/system/memory/update.mjs"() {
    init_settings2();
    init_metrics();
    init_freeze();
    init_clone();
  }
});

// node_modules/typebox/build/system/memory/memory.mjs
var memory_exports = {};
__export(memory_exports, {
  Assign: () => Assign,
  Clone: () => Clone,
  Create: () => Create,
  Discard: () => Discard,
  Metrics: () => Metrics,
  Update: () => Update
});
var init_memory = __esm({
  "node_modules/typebox/build/system/memory/memory.mjs"() {
    init_assign();
    init_clone();
    init_create();
    init_discard();
    init_metrics();
    init_update();
  }
});

// node_modules/typebox/build/system/memory/index.mjs
var init_memory2 = __esm({
  "node_modules/typebox/build/system/memory/index.mjs"() {
    init_memory();
  }
});

// node_modules/typebox/build/type/types/schema.mjs
function IsKind(value, kind) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.IsEqual(value["~kind"], kind);
}
function IsSchema(value) {
  return guard_exports.IsObject(value);
}
var init_schema = __esm({
  "node_modules/typebox/build/type/types/schema.mjs"() {
    init_guard2();
  }
});

// node_modules/typebox/build/type/types/deferred.mjs
function Deferred(action, parameters, options) {
  return memory_exports.Create({ "~kind": "Deferred" }, { type: "deferred", action, parameters, options }, {});
}
function IsDeferred(value) {
  return IsKind(value, "Deferred");
}
var init_deferred = __esm({
  "node_modules/typebox/build/type/types/deferred.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/engine/readonly/instantiate_add.mjs
function AddReadonlyOperation(type) {
  return memory_exports.Update(type, { "~readonly": true }, {});
}
function AddReadonlyAction(type, options) {
  const result = memory_exports.Update(AddReadonlyOperation(type), {}, options);
  return result;
}
function AddReadonlyInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return AddReadonlyAction(instantiatedType, options);
}
var init_instantiate_add = __esm({
  "node_modules/typebox/build/type/engine/readonly/instantiate_add.mjs"() {
    init_memory2();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/engine/optional/instantiate_add.mjs
function AddOptionalOperation(type) {
  return memory_exports.Update(type, { "~optional": true }, {});
}
function AddOptionalAction(type, options) {
  const result = memory_exports.Update(AddOptionalOperation(type), {}, options);
  return result;
}
function AddOptionalInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return AddOptionalAction(instantiatedType, options);
}
var init_instantiate_add2 = __esm({
  "node_modules/typebox/build/type/engine/optional/instantiate_add.mjs"() {
    init_memory2();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/types/array.mjs
function _Array_(items, options) {
  return memory_exports.Create({ "~kind": "Array" }, { type: "array", items }, options);
}
function IsArray2(value) {
  return IsKind(value, "Array");
}
function ArrayOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "items"]);
}
var init_array = __esm({
  "node_modules/typebox/build/type/types/array.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/constructor.mjs
function Constructor(parameters, instanceType, options = {}) {
  return memory_exports.Create({ "~kind": "Constructor" }, { type: "constructor", parameters, instanceType }, options);
}
function IsConstructor2(value) {
  return IsKind(value, "Constructor");
}
function ConstructorOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "parameters", "instanceType"]);
}
var init_constructor = __esm({
  "node_modules/typebox/build/type/types/constructor.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/function.mjs
function _Function_(parameters, returnType, options = {}) {
  return memory_exports.Create({ ["~kind"]: "Function" }, { type: "function", parameters, returnType }, options);
}
function IsFunction2(value) {
  return IsKind(value, "Function");
}
function FunctionOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "parameters", "returnType"]);
}
var init_function = __esm({
  "node_modules/typebox/build/type/types/function.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/ref.mjs
function Ref(ref, options) {
  return memory_exports.Create({ ["~kind"]: "Ref" }, { $ref: ref }, options);
}
function IsRef(value) {
  return IsKind(value, "Ref");
}
var init_ref = __esm({
  "node_modules/typebox/build/type/types/ref.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/generic.mjs
function Generic(parameters, expression) {
  return memory_exports.Create({ "~kind": "Generic" }, { type: "generic", parameters, expression });
}
function IsGeneric(value) {
  return IsKind(value, "Generic");
}
var init_generic = __esm({
  "node_modules/typebox/build/type/types/generic.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/any.mjs
function Any(options) {
  return memory_exports.Create({ ["~kind"]: "Any" }, {}, options);
}
function IsAny(value) {
  return IsKind(value, "Any");
}
var init_any = __esm({
  "node_modules/typebox/build/type/types/any.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/never.mjs
function Never(options) {
  return memory_exports.Create({ "~kind": "Never" }, { not: {} }, options);
}
function IsNever(value) {
  return IsKind(value, "Never");
}
var NeverPattern;
var init_never = __esm({
  "node_modules/typebox/build/type/types/never.mjs"() {
    init_memory2();
    init_schema();
    NeverPattern = "(?!)";
  }
});

// node_modules/typebox/build/type/action/_add_optional.mjs
function AddOptionalDeferred(type, options = {}) {
  return Deferred("AddOptional", [type], options);
}
function AddOptional(type, options = {}) {
  return AddOptionalAction(type, options);
}
var init_add_optional = __esm({
  "node_modules/typebox/build/type/action/_add_optional.mjs"() {
    init_deferred();
    init_instantiate_add2();
  }
});

// node_modules/typebox/build/type/types/_optional.mjs
function Optional(type) {
  return AddOptional(type);
}
function IsOptional(value) {
  return IsSchema(value) && guard_exports.HasPropertyKey(value, "~optional");
}
var init_optional = __esm({
  "node_modules/typebox/build/type/types/_optional.mjs"() {
    init_guard2();
    init_schema();
    init_add_optional();
  }
});

// node_modules/typebox/build/type/types/properties.mjs
function RequiredArray(properties) {
  return guard_exports.Keys(properties).filter((key) => !IsOptional(properties[key]));
}
function PropertyKeys(properties) {
  return guard_exports.Keys(properties);
}
function PropertyValues(properties) {
  return guard_exports.Values(properties);
}
var init_properties = __esm({
  "node_modules/typebox/build/type/types/properties.mjs"() {
    init_guard2();
    init_optional();
  }
});

// node_modules/typebox/build/type/types/object.mjs
function _Object_(properties, options = {}) {
  const requiredKeys = RequiredArray(properties);
  const required = requiredKeys.length > 0 ? { required: requiredKeys } : {};
  return memory_exports.Create({ "~kind": "Object" }, { type: "object", ...required, properties }, options);
}
function IsObject2(value) {
  return IsKind(value, "Object");
}
function ObjectOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "properties", "required"]);
}
var init_object = __esm({
  "node_modules/typebox/build/type/types/object.mjs"() {
    init_memory2();
    init_schema();
    init_properties();
  }
});

// node_modules/typebox/build/type/types/unknown.mjs
function Unknown(options) {
  return memory_exports.Create({ ["~kind"]: "Unknown" }, {}, options);
}
function IsUnknown(value) {
  return IsKind(value, "Unknown");
}
var init_unknown = __esm({
  "node_modules/typebox/build/type/types/unknown.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/cyclic.mjs
function Cyclic($defs, $ref, options) {
  const defs = guard_exports.Keys($defs).reduce((result, key) => {
    return { ...result, [key]: memory_exports.Update($defs[key], {}, { $id: key }) };
  }, {});
  return memory_exports.Create({ ["~kind"]: "Cyclic" }, { $defs: defs, $ref }, options);
}
function IsCyclic(value) {
  return IsKind(value, "Cyclic");
}
var init_cyclic = __esm({
  "node_modules/typebox/build/type/types/cyclic.mjs"() {
    init_guard2();
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/unsafe.mjs
function Unsafe(schema) {
  return memory_exports.Update(schema, { ["~unsafe"]: null }, {});
}
function IsUnsafe(value) {
  return guard_exports.IsObjectNotArray(value) && guard_exports.HasPropertyKey(value, "~unsafe") && guard_exports.IsNull(value["~unsafe"]);
}
var init_unsafe = __esm({
  "node_modules/typebox/build/type/types/unsafe.mjs"() {
    init_guard2();
    init_memory2();
  }
});

// node_modules/typebox/build/system/arguments/arguments.mjs
var arguments_exports = {};
__export(arguments_exports, {
  Match: () => Match
});
function Match(args, match) {
  return match[args.length]?.(...args) ?? (() => {
    throw Error("Invalid Arguments");
  })();
}
var init_arguments = __esm({
  "node_modules/typebox/build/system/arguments/arguments.mjs"() {
  }
});

// node_modules/typebox/build/system/arguments/index.mjs
var init_arguments2 = __esm({
  "node_modules/typebox/build/system/arguments/index.mjs"() {
    init_arguments();
  }
});

// node_modules/typebox/build/type/types/infer.mjs
function Infer(...args) {
  const [name, extends_] = arguments_exports.Match(args, {
    2: (name2, extends_2) => [name2, extends_2, extends_2],
    1: (name2) => [name2, Unknown(), Unknown()]
  });
  return memory_exports.Create({ ["~kind"]: "Infer" }, { type: "infer", name, extends: extends_ }, {});
}
function IsInfer(value) {
  return IsKind(value, "Infer");
}
var init_infer = __esm({
  "node_modules/typebox/build/type/types/infer.mjs"() {
    init_arguments2();
    init_memory2();
    init_schema();
    init_unknown();
  }
});

// node_modules/typebox/build/type/types/dependent.mjs
function Dependent(if_, then_, else_, options = {}) {
  return memory_exports.Create({ "~kind": "Dependent" }, { if: if_, then: then_, else: else_ }, options);
}
function IsDependent(value) {
  return IsKind(value, "Dependent");
}
function DependentOptions(type) {
  return memory_exports.Discard(type, ["~kind", "if", "then", "else"]);
}
var init_dependent = __esm({
  "node_modules/typebox/build/type/types/dependent.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/engine/enum/typescript_enum_to_enum_values.mjs
function IsTypeScriptEnumLike(value) {
  return guard_exports.IsObjectNotArray(value);
}
function TypeScriptEnumToEnumValues(type) {
  const keys = guard_exports.Keys(type).filter((key) => isNaN(key));
  return keys.reduce((result, key) => [...result, type[key]], []);
}
var init_typescript_enum_to_enum_values = __esm({
  "node_modules/typebox/build/type/engine/enum/typescript_enum_to_enum_values.mjs"() {
    init_guard2();
  }
});

// node_modules/typebox/build/type/types/enum.mjs
function IsEnumValue(value) {
  return guard_exports.IsString(value) || guard_exports.IsNumber(value);
}
function Enum(value, options) {
  const values = IsTypeScriptEnumLike(value) ? TypeScriptEnumToEnumValues(value) : value;
  return memory_exports.Create({ "~kind": "Enum" }, { enum: values }, options);
}
function IsEnum(value) {
  return IsKind(value, "Enum");
}
var init_enum = __esm({
  "node_modules/typebox/build/type/types/enum.mjs"() {
    init_guard2();
    init_memory2();
    init_schema();
    init_typescript_enum_to_enum_values();
    init_typescript_enum_to_enum_values();
  }
});

// node_modules/typebox/build/type/types/intersect.mjs
function Intersect(types, options = {}) {
  return memory_exports.Create({ "~kind": "Intersect" }, { allOf: types }, options);
}
function IsIntersect(value) {
  return IsKind(value, "Intersect");
}
function IntersectOptions(type) {
  return memory_exports.Discard(type, ["~kind", "allOf"]);
}
var init_intersect = __esm({
  "node_modules/typebox/build/type/types/intersect.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/system/environment/evaluate.mjs
var init_evaluate = __esm({
  "node_modules/typebox/build/system/environment/evaluate.mjs"() {
    init_settings2();
    init_guard2();
  }
});

// node_modules/typebox/build/system/environment/environment.mjs
var init_environment = __esm({
  "node_modules/typebox/build/system/environment/environment.mjs"() {
    init_evaluate();
  }
});

// node_modules/typebox/build/system/environment/index.mjs
var init_environment2 = __esm({
  "node_modules/typebox/build/system/environment/index.mjs"() {
    init_environment();
  }
});

// node_modules/typebox/build/system/unreachable/unreachable.mjs
function Unreachable() {
  throw new Error("Unreachable");
}
var init_unreachable = __esm({
  "node_modules/typebox/build/system/unreachable/unreachable.mjs"() {
  }
});

// node_modules/typebox/build/system/unreachable/index.mjs
var init_unreachable2 = __esm({
  "node_modules/typebox/build/system/unreachable/index.mjs"() {
    init_unreachable();
  }
});

// node_modules/typebox/build/system/hashing/hash.mjs
var ByteMarker, Accumulator, Prime, Size, Bytes, F64, F64In, F64Out, encoder;
var init_hash = __esm({
  "node_modules/typebox/build/system/hashing/hash.mjs"() {
    init_unreachable2();
    init_guard2();
    (function(ByteMarker2) {
      ByteMarker2[ByteMarker2["Array"] = 0] = "Array";
      ByteMarker2[ByteMarker2["BigInt"] = 1] = "BigInt";
      ByteMarker2[ByteMarker2["Boolean"] = 2] = "Boolean";
      ByteMarker2[ByteMarker2["Date"] = 3] = "Date";
      ByteMarker2[ByteMarker2["Constructor"] = 4] = "Constructor";
      ByteMarker2[ByteMarker2["Function"] = 5] = "Function";
      ByteMarker2[ByteMarker2["Null"] = 6] = "Null";
      ByteMarker2[ByteMarker2["Number"] = 7] = "Number";
      ByteMarker2[ByteMarker2["Object"] = 8] = "Object";
      ByteMarker2[ByteMarker2["RegExp"] = 9] = "RegExp";
      ByteMarker2[ByteMarker2["String"] = 10] = "String";
      ByteMarker2[ByteMarker2["Symbol"] = 11] = "Symbol";
      ByteMarker2[ByteMarker2["TypeArray"] = 12] = "TypeArray";
      ByteMarker2[ByteMarker2["Undefined"] = 13] = "Undefined";
    })(ByteMarker || (ByteMarker = {}));
    Accumulator = BigInt("14695981039346656037");
    [Prime, Size] = [BigInt("1099511628211"), BigInt(
      "18446744073709551616"
      /* 2 ^ 64 */
    )];
    Bytes = Array.from({ length: 256 }).map((_, i) => BigInt(i));
    F64 = new Float64Array(1);
    F64In = new DataView(F64.buffer);
    F64Out = new Uint8Array(F64.buffer);
    encoder = new TextEncoder();
  }
});

// node_modules/typebox/build/system/hashing/index.mjs
var init_hashing = __esm({
  "node_modules/typebox/build/system/hashing/index.mjs"() {
    init_hash();
  }
});

// node_modules/typebox/build/system/locale/en_US.mjs
var init_en_US = __esm({
  "node_modules/typebox/build/system/locale/en_US.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/_config.mjs
var init_config = __esm({
  "node_modules/typebox/build/system/locale/_config.mjs"() {
    init_en_US();
  }
});

// node_modules/typebox/build/system/locale/ar_001.mjs
var init_ar_001 = __esm({
  "node_modules/typebox/build/system/locale/ar_001.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/bn_BD.mjs
var init_bn_BD = __esm({
  "node_modules/typebox/build/system/locale/bn_BD.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/cs_CZ.mjs
var init_cs_CZ = __esm({
  "node_modules/typebox/build/system/locale/cs_CZ.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/de_DE.mjs
var init_de_DE = __esm({
  "node_modules/typebox/build/system/locale/de_DE.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/el_GR.mjs
var init_el_GR = __esm({
  "node_modules/typebox/build/system/locale/el_GR.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/es_419.mjs
var init_es_419 = __esm({
  "node_modules/typebox/build/system/locale/es_419.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/es_AR.mjs
var init_es_AR = __esm({
  "node_modules/typebox/build/system/locale/es_AR.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/es_ES.mjs
var init_es_ES = __esm({
  "node_modules/typebox/build/system/locale/es_ES.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/es_MX.mjs
var init_es_MX = __esm({
  "node_modules/typebox/build/system/locale/es_MX.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/fa_IR.mjs
var init_fa_IR = __esm({
  "node_modules/typebox/build/system/locale/fa_IR.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/fil_PH.mjs
var init_fil_PH = __esm({
  "node_modules/typebox/build/system/locale/fil_PH.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/fr_CA.mjs
var init_fr_CA = __esm({
  "node_modules/typebox/build/system/locale/fr_CA.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/fr_FR.mjs
var init_fr_FR = __esm({
  "node_modules/typebox/build/system/locale/fr_FR.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/ha_NG.mjs
var init_ha_NG = __esm({
  "node_modules/typebox/build/system/locale/ha_NG.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/hi_IN.mjs
var init_hi_IN = __esm({
  "node_modules/typebox/build/system/locale/hi_IN.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/hu_HU.mjs
var init_hu_HU = __esm({
  "node_modules/typebox/build/system/locale/hu_HU.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/id_ID.mjs
var init_id_ID = __esm({
  "node_modules/typebox/build/system/locale/id_ID.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/it_IT.mjs
var init_it_IT = __esm({
  "node_modules/typebox/build/system/locale/it_IT.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/ja_JP.mjs
var init_ja_JP = __esm({
  "node_modules/typebox/build/system/locale/ja_JP.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/ko_KR.mjs
var init_ko_KR = __esm({
  "node_modules/typebox/build/system/locale/ko_KR.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/ms_MY.mjs
var init_ms_MY = __esm({
  "node_modules/typebox/build/system/locale/ms_MY.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/nl_NL.mjs
var init_nl_NL = __esm({
  "node_modules/typebox/build/system/locale/nl_NL.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/pl_PL.mjs
var init_pl_PL = __esm({
  "node_modules/typebox/build/system/locale/pl_PL.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/pt_BR.mjs
var init_pt_BR = __esm({
  "node_modules/typebox/build/system/locale/pt_BR.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/pt_PT.mjs
var init_pt_PT = __esm({
  "node_modules/typebox/build/system/locale/pt_PT.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/ro_RO.mjs
var init_ro_RO = __esm({
  "node_modules/typebox/build/system/locale/ro_RO.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/ru_RU.mjs
var init_ru_RU = __esm({
  "node_modules/typebox/build/system/locale/ru_RU.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/sv_SE.mjs
var init_sv_SE = __esm({
  "node_modules/typebox/build/system/locale/sv_SE.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/sw_TZ.mjs
var init_sw_TZ = __esm({
  "node_modules/typebox/build/system/locale/sw_TZ.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/th_TH.mjs
var init_th_TH = __esm({
  "node_modules/typebox/build/system/locale/th_TH.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/tr_TR.mjs
var init_tr_TR = __esm({
  "node_modules/typebox/build/system/locale/tr_TR.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/uk_UA.mjs
var init_uk_UA = __esm({
  "node_modules/typebox/build/system/locale/uk_UA.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/ur_PK.mjs
var init_ur_PK = __esm({
  "node_modules/typebox/build/system/locale/ur_PK.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/vi_VN.mjs
var init_vi_VN = __esm({
  "node_modules/typebox/build/system/locale/vi_VN.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/yo_NG.mjs
var init_yo_NG = __esm({
  "node_modules/typebox/build/system/locale/yo_NG.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/zh_Hans.mjs
var init_zh_Hans = __esm({
  "node_modules/typebox/build/system/locale/zh_Hans.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/zh_Hant.mjs
var init_zh_Hant = __esm({
  "node_modules/typebox/build/system/locale/zh_Hant.mjs"() {
  }
});

// node_modules/typebox/build/system/locale/_locale.mjs
var init_locale = __esm({
  "node_modules/typebox/build/system/locale/_locale.mjs"() {
    init_config();
    init_ar_001();
    init_bn_BD();
    init_cs_CZ();
    init_de_DE();
    init_el_GR();
    init_en_US();
    init_es_419();
    init_es_AR();
    init_es_ES();
    init_es_MX();
    init_fa_IR();
    init_fil_PH();
    init_fr_CA();
    init_fr_CA();
    init_fr_FR();
    init_ha_NG();
    init_hi_IN();
    init_hu_HU();
    init_id_ID();
    init_it_IT();
    init_ja_JP();
    init_ko_KR();
    init_ms_MY();
    init_nl_NL();
    init_pl_PL();
    init_pt_BR();
    init_pt_PT();
    init_ro_RO();
    init_ru_RU();
    init_sv_SE();
    init_sw_TZ();
    init_th_TH();
    init_tr_TR();
    init_uk_UA();
    init_ur_PK();
    init_vi_VN();
    init_yo_NG();
    init_zh_Hans();
    init_zh_Hant();
  }
});

// node_modules/typebox/build/system/locale/index.mjs
var init_locale2 = __esm({
  "node_modules/typebox/build/system/locale/index.mjs"() {
    init_locale();
  }
});

// node_modules/typebox/build/system/system.mjs
var init_system = __esm({
  "node_modules/typebox/build/system/system.mjs"() {
    init_arguments2();
    init_environment2();
    init_hashing();
    init_locale2();
    init_memory2();
    init_settings2();
  }
});

// node_modules/typebox/build/system/index.mjs
var init_system2 = __esm({
  "node_modules/typebox/build/system/index.mjs"() {
    init_system();
    init_system();
    init_system();
  }
});

// node_modules/typebox/build/type/types/_codec.mjs
function Codec(type) {
  return new DecodeBuilder(type);
}
function Decode(type, callback) {
  return Codec(type).Decode(callback).Encode(() => {
    throw Error("Encode not implemented");
  });
}
function Encode(type, callback) {
  return Codec(type).Decode(() => {
    throw Error("Decode not implemented");
  }).Encode(callback);
}
function IsCodec(value) {
  return IsSchema(value) && guard_exports.HasPropertyKey(value, "~codec") && guard_exports.IsObject(value["~codec"]) && guard_exports.HasPropertyKey(value["~codec"], "encode") && guard_exports.HasPropertyKey(value["~codec"], "decode");
}
var EncodeBuilder, DecodeBuilder;
var init_codec = __esm({
  "node_modules/typebox/build/type/types/_codec.mjs"() {
    init_system2();
    init_guard2();
    init_schema();
    EncodeBuilder = class {
      constructor(type, decode) {
        this.type = type;
        this.decode = decode;
      }
      Encode(callback) {
        const type = this.type;
        const decode = IsCodec(type) ? (value) => this.decode(type["~codec"].decode(value)) : this.decode;
        const encode = IsCodec(type) ? (value) => type["~codec"].encode(callback(value)) : callback;
        const codec = { decode, encode };
        return memory_exports.Update(this.type, { "~codec": codec }, {});
      }
    };
    DecodeBuilder = class {
      constructor(type) {
        this.type = type;
      }
      Decode(callback) {
        return new EncodeBuilder(this.type, callback);
      }
    };
  }
});

// node_modules/typebox/build/type/types/_immutable.mjs
function Immutable(type) {
  return AddImmutable(type);
}
function IsImmutable(value) {
  return IsSchema(value) && guard_exports.HasPropertyKey(value, "~immutable");
}
var init_immutable = __esm({
  "node_modules/typebox/build/type/types/_immutable.mjs"() {
    init_guard2();
    init_schema();
    init_add_immutable();
  }
});

// node_modules/typebox/build/type/action/_add_readonly.mjs
function AddReadonlyDeferred(type, options = {}) {
  return Deferred("AddReadonly", [type], options);
}
function AddReadonly(type, options = {}) {
  return AddReadonlyAction(type, options);
}
var init_add_readonly = __esm({
  "node_modules/typebox/build/type/action/_add_readonly.mjs"() {
    init_deferred();
    init_instantiate_add();
  }
});

// node_modules/typebox/build/type/types/_readonly.mjs
function Readonly(type) {
  return AddReadonly(type);
}
function IsReadonly(value) {
  return IsSchema(value) && guard_exports.HasPropertyKey(value, "~readonly");
}
var init_readonly = __esm({
  "node_modules/typebox/build/type/types/_readonly.mjs"() {
    init_guard2();
    init_schema();
    init_add_readonly();
  }
});

// node_modules/typebox/build/type/types/_refine.mjs
function RefineAdd(type, refinement) {
  const refinements = IsRefine(type) ? [...type["~refine"], refinement] : [refinement];
  return memory_exports.Update(type, { "~refine": refinements }, {});
}
function Refine(...args) {
  const [type, check, error] = arguments_exports.Match(args, {
    3: (type2, check2, error2) => [type2, check2, error2],
    2: (type2, check2) => [type2, check2, () => "Refine Error"]
  });
  return RefineAdd(type, { check, error });
}
function IsRefinement(value) {
  return guard_exports.IsObjectNotArray(value) && guard_exports.HasPropertyKey(value, "check") && guard_exports.HasPropertyKey(value, "error") && guard_exports.IsFunction(value.check) && guard_exports.IsFunction(value.error);
}
function IsRefine(value) {
  return IsSchema(value) && guard_exports.HasPropertyKey(value, "~refine") && guard_exports.IsArray(value["~refine"]) && guard_exports.Every(value["~refine"], 0, (value2) => IsRefinement(value2));
}
var init_refine = __esm({
  "node_modules/typebox/build/type/types/_refine.mjs"() {
    init_arguments2();
    init_memory2();
    init_guard2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/bigint.mjs
function BigInt2(options) {
  return memory_exports.Create({ "~kind": "BigInt" }, { type: "bigint" }, options);
}
function IsBigInt2(value) {
  return IsKind(value, "BigInt");
}
var BigIntPattern;
var init_bigint = __esm({
  "node_modules/typebox/build/type/types/bigint.mjs"() {
    init_memory2();
    init_schema();
    BigIntPattern = "-?(?:0|[1-9][0-9]*)n";
  }
});

// node_modules/typebox/build/type/types/boolean.mjs
function Boolean2(options) {
  return memory_exports.Create({ "~kind": "Boolean" }, { type: "boolean" }, options);
}
function IsBoolean3(value) {
  return IsKind(value, "Boolean");
}
var init_boolean = __esm({
  "node_modules/typebox/build/type/types/boolean.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/identifier.mjs
function Identifier(name) {
  return memory_exports.Create({ "~kind": "Identifier" }, { name });
}
function IsIdentifier(value) {
  return IsKind(value, "Identifier");
}
var init_identifier = __esm({
  "node_modules/typebox/build/type/types/identifier.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/integer.mjs
function Integer(options) {
  return memory_exports.Create({ "~kind": "Integer" }, { type: "integer" }, options);
}
function IsInteger2(value) {
  return IsKind(value, "Integer");
}
var IntegerPattern;
var init_integer = __esm({
  "node_modules/typebox/build/type/types/integer.mjs"() {
    init_memory2();
    init_schema();
    IntegerPattern = "-?(?:0|[1-9][0-9]*)";
  }
});

// node_modules/typebox/build/type/types/literal.mjs
function LiteralTypeName(value) {
  return guard_exports.IsBigInt(value) ? "bigint" : guard_exports.IsBoolean(value) ? "boolean" : guard_exports.IsNumber(value) ? "number" : guard_exports.IsString(value) ? "string" : (() => {
    throw new InvalidLiteralValue(value);
  })();
}
function Literal(value, options) {
  return memory_exports.Create({ "~kind": "Literal" }, { type: LiteralTypeName(value), const: value }, options);
}
function IsLiteralValue(value) {
  return guard_exports.IsBigInt(value) || guard_exports.IsBoolean(value) || guard_exports.IsNumber(value) || guard_exports.IsString(value);
}
function IsLiteralNumber(value) {
  return IsLiteral(value) && guard_exports.IsNumber(value.const);
}
function IsLiteralString(value) {
  return IsLiteral(value) && guard_exports.IsString(value.const);
}
function IsLiteral(value) {
  return IsKind(value, "Literal");
}
var InvalidLiteralValue;
var init_literal = __esm({
  "node_modules/typebox/build/type/types/literal.mjs"() {
    init_memory2();
    init_guard2();
    init_schema();
    InvalidLiteralValue = class extends Error {
      constructor(value) {
        super(`Invalid Literal value`);
        Object.defineProperty(this, "cause", {
          value: { value },
          writable: false,
          configurable: false,
          enumerable: false
        });
      }
    };
  }
});

// node_modules/typebox/build/type/types/null.mjs
function Null(options) {
  return memory_exports.Create({ "~kind": "Null" }, { type: "null" }, options);
}
function IsNull2(value) {
  return IsKind(value, "Null");
}
var init_null = __esm({
  "node_modules/typebox/build/type/types/null.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/number.mjs
function Number2(options) {
  return memory_exports.Create({ "~kind": "Number" }, { type: "number" }, options);
}
function IsNumber3(value) {
  return IsKind(value, "Number");
}
var NumberPattern;
var init_number = __esm({
  "node_modules/typebox/build/type/types/number.mjs"() {
    init_memory2();
    init_schema();
    NumberPattern = "-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?";
  }
});

// node_modules/typebox/build/type/types/symbol.mjs
function Symbol2(options) {
  return memory_exports.Create({ "~kind": "Symbol" }, { type: "symbol" }, options);
}
function IsSymbol2(value) {
  return IsKind(value, "Symbol");
}
var init_symbol = __esm({
  "node_modules/typebox/build/type/types/symbol.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/parameter.mjs
function Parameter(...args) {
  const [name, extends_, equals] = arguments_exports.Match(args, {
    3: (name2, extends_2, equals2) => [name2, extends_2, equals2],
    2: (name2, extends_2) => [name2, extends_2, extends_2],
    1: (name2) => [name2, Unknown(), Unknown()]
  });
  return memory_exports.Create({ "~kind": "Parameter" }, { name, extends: extends_, equals }, {});
}
function IsParameter(value) {
  return IsKind(value, "Parameter");
}
var init_parameter = __esm({
  "node_modules/typebox/build/type/types/parameter.mjs"() {
    init_arguments2();
    init_memory2();
    init_schema();
    init_unknown();
  }
});

// node_modules/typebox/build/type/types/string.mjs
function String2(options) {
  return memory_exports.Create({ "~kind": "String" }, { type: "string" }, options);
}
function IsString3(value) {
  return IsKind(value, "String");
}
var StringPattern;
var init_string2 = __esm({
  "node_modules/typebox/build/type/types/string.mjs"() {
    init_memory2();
    init_schema();
    StringPattern = ".*";
  }
});

// node_modules/typebox/build/type/types/union.mjs
function Union(anyOf, options = {}) {
  return memory_exports.Create({ "~kind": "Union" }, { anyOf }, options);
}
function IsUnion(value) {
  return IsKind(value, "Union");
}
function UnionOptions(type) {
  return memory_exports.Discard(type, ["~kind", "anyOf"]);
}
var init_union = __esm({
  "node_modules/typebox/build/type/types/union.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/engine/patterns/pattern.mjs
function ParsePatternIntoTypes(pattern) {
  const parsed = Pattern(pattern);
  const result = guard_exports.IsEqual(parsed.length, 2) ? parsed[0] : [];
  return result;
}
var init_pattern = __esm({
  "node_modules/typebox/build/type/engine/patterns/pattern.mjs"() {
    init_guard2();
    init_parser();
  }
});

// node_modules/typebox/build/type/engine/template_literal/is_finite.mjs
function FromLiteral(_value) {
  return true;
}
function FromTypesReduce(types) {
  return guard_exports.ShiftLeft(types, (left, right) => FromType(left) ? FromTypesReduce(right) : false, () => true);
}
function FromTypes(types) {
  const result = guard_exports.IsEqual(types.length, 0) ? false : FromTypesReduce(types);
  return result;
}
function FromType(type) {
  return IsUnion(type) ? FromTypes(type.anyOf) : IsLiteral(type) ? FromLiteral(type.const) : false;
}
function IsTemplateLiteralFinite(types) {
  const result = FromTypes(types);
  return result;
}
var init_is_finite = __esm({
  "node_modules/typebox/build/type/engine/template_literal/is_finite.mjs"() {
    init_guard2();
    init_literal();
    init_union();
  }
});

// node_modules/typebox/build/type/engine/template_literal/create.mjs
function TemplateLiteralCreate(pattern) {
  return memory_exports.Create({ ["~kind"]: "TemplateLiteral" }, { type: "string", pattern }, {});
}
var init_create2 = __esm({
  "node_modules/typebox/build/type/engine/template_literal/create.mjs"() {
    init_memory2();
  }
});

// node_modules/typebox/build/type/engine/template_literal/decode.mjs
function FromLiteralPush(variants, value, result = []) {
  return guard_exports.ShiftLeft(variants, (left, right) => FromLiteralPush(right, value, [...result, `${left}${value}`]), () => result);
}
function FromLiteral2(variants, value) {
  return guard_exports.IsEqual(variants.length, 0) ? [`${value}`] : FromLiteralPush(variants, value);
}
function FromUnion(variants, types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => FromUnion(variants, right, [...result, ...FromType2(variants, left)]), () => result);
}
function FromType2(variants, type) {
  const result = IsUnion(type) ? FromUnion(variants, type.anyOf) : IsLiteral(type) ? FromLiteral2(variants, type.const) : Unreachable();
  return result;
}
function DecodeFromSpan(variants, types) {
  return guard_exports.ShiftLeft(types, (left, right) => DecodeFromSpan(FromType2(variants, left), right), () => variants);
}
function VariantsToLiterals(variants) {
  return variants.map((variant) => Literal(variant));
}
function DecodeTypesAsUnion(types) {
  const variants = DecodeFromSpan([], types);
  const literals = VariantsToLiterals(variants);
  const result = Union(literals);
  return result;
}
function DecodeTypes(types) {
  return guard_exports.IsEqual(types.length, 0) ? Unreachable() : (
    // Literal('') :
    guard_exports.IsEqual(types.length, 1) && IsLiteral(types[0]) ? types[0] : DecodeTypesAsUnion(types)
  );
}
function TemplateLiteralDecodeUnsafe(pattern) {
  const types = ParsePatternIntoTypes(pattern);
  const result = guard_exports.IsEqual(types.length, 0) ? String2() : IsTemplateLiteralFinite(types) ? DecodeTypes(types) : TemplateLiteralCreate(pattern);
  return result;
}
function TemplateLiteralDecode(pattern) {
  const decoded = TemplateLiteralDecodeUnsafe(pattern);
  const result = IsTemplateLiteral(decoded) ? String2() : decoded;
  return result;
}
var init_decode = __esm({
  "node_modules/typebox/build/type/engine/template_literal/decode.mjs"() {
    init_guard2();
    init_unreachable2();
    init_literal();
    init_string2();
    init_template_literal();
    init_union();
    init_pattern();
    init_is_finite();
    init_create2();
  }
});

// node_modules/typebox/build/type/engine/record/record_create.mjs
function CreateRecord(key, value) {
  const type = "object";
  const patternProperties = { [key]: value };
  return memory_exports.Create({ ["~kind"]: "Record" }, { type, patternProperties });
}
var init_record_create = __esm({
  "node_modules/typebox/build/type/engine/record/record_create.mjs"() {
    init_memory2();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_any.mjs
function FromAnyKey(value) {
  return CreateRecord(StringKey, value);
}
var init_from_key_any = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_any.mjs"() {
    init_record();
    init_record_create();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_boolean.mjs
function FromBooleanKey(value) {
  return _Object_({ true: value, false: value });
}
var init_from_key_boolean = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_boolean.mjs"() {
    init_object();
  }
});

// node_modules/typebox/build/type/types/tuple.mjs
function Tuple(types, options = {}) {
  const [items, minItems, additionalItems] = [types, types.length, false];
  return memory_exports.Create({ ["~kind"]: "Tuple" }, { type: "array", additionalItems, items, minItems }, options);
}
function IsTuple(value) {
  return IsKind(value, "Tuple");
}
function TupleOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "items", "minItems", "additionalItems"]);
}
var init_tuple = __esm({
  "node_modules/typebox/build/type/types/tuple.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/engine/readonly/instantiate_remove.mjs
function RemoveReadonlyOperation(type) {
  return memory_exports.Discard(type, ["~readonly"]);
}
function RemoveReadonlyAction(type, options) {
  const result = memory_exports.Update(RemoveReadonlyOperation(type), {}, options);
  return result;
}
function RemoveReadonlyInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return RemoveReadonlyAction(instantiatedType, options);
}
var init_instantiate_remove = __esm({
  "node_modules/typebox/build/type/engine/readonly/instantiate_remove.mjs"() {
    init_memory2();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/_remove_readonly.mjs
function RemoveReadonlyDeferred(type, options = {}) {
  return Deferred("RemoveReadonly", [type], options);
}
function RemoveReadonly(type, options = {}) {
  return RemoveReadonlyAction(type, options);
}
var init_remove_readonly = __esm({
  "node_modules/typebox/build/type/action/_remove_readonly.mjs"() {
    init_deferred();
    init_instantiate_remove();
  }
});

// node_modules/typebox/build/type/engine/optional/instantiate_remove.mjs
function RemoveOptionalOperation(type) {
  return memory_exports.Discard(type, ["~optional"]);
}
function RemoveOptionalAction(type, options) {
  const result = memory_exports.Update(RemoveOptionalOperation(type), {}, options);
  return result;
}
function RemoveOptionalInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return RemoveOptionalAction(instantiatedType, options);
}
var init_instantiate_remove2 = __esm({
  "node_modules/typebox/build/type/engine/optional/instantiate_remove.mjs"() {
    init_memory2();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/_remove_optional.mjs
function RemoveOptionalDeferred(type, options = {}) {
  return Deferred("RemoveOptional", [type], options);
}
function RemoveOptional(type, options = {}) {
  return RemoveOptionalAction(type, options);
}
var init_remove_optional = __esm({
  "node_modules/typebox/build/type/action/_remove_optional.mjs"() {
    init_deferred();
    init_instantiate_remove2();
  }
});

// node_modules/typebox/build/type/engine/tuple/to_object.mjs
function TupleElementsToProperties(types) {
  const result = types.reduceRight((result2, right, index) => {
    return { [index]: right, ...result2 };
  }, {});
  return result;
}
function TupleToObject(type) {
  const properties = TupleElementsToProperties(type.items);
  const result = _Object_(properties);
  return result;
}
var init_to_object = __esm({
  "node_modules/typebox/build/type/engine/tuple/to_object.mjs"() {
    init_object();
  }
});

// node_modules/typebox/build/type/engine/evaluate/composite.mjs
function CanComposite(type) {
  return IsObject2(type) || IsTuple(type);
}
function IsReadonlyProperty(left, right) {
  return IsReadonly(left) ? IsReadonly(right) ? true : false : false;
}
function IsOptionalProperty(left, right) {
  return IsOptional(left) ? IsOptional(right) ? true : false : false;
}
function CompositeProperty(left, right) {
  const isReadonly = IsReadonlyProperty(left, right);
  const isOptional = IsOptionalProperty(left, right);
  const evaluated = EvaluateIntersect([left, right]);
  const property = RemoveReadonly(RemoveOptional(evaluated));
  return isReadonly && isOptional ? AddReadonly(AddOptional(property)) : isReadonly && !isOptional ? AddReadonly(property) : !isReadonly && isOptional ? AddOptional(property) : property;
}
function CompositePropertyKey(left, right, key) {
  return key in left ? key in right ? CompositeProperty(left[key], right[key]) : left[key] : key in right ? right[key] : Never();
}
function CompositeProperties(left, right) {
  const keys = /* @__PURE__ */ new Set([...guard_exports.Keys(left), ...guard_exports.Keys(right)]);
  const result = [...keys].reduce((result2, key) => {
    return { ...result2, [key]: CompositePropertyKey(left, right, key) };
  }, {});
  return result;
}
function GetProperties(type) {
  const result = IsObject2(type) ? type.properties : IsTuple(type) ? TupleElementsToProperties(type.items) : {};
  return result;
}
function Composite(left, right) {
  const leftProperties = GetProperties(left);
  const rightProperties = GetProperties(right);
  const properties = CompositeProperties(leftProperties, rightProperties);
  const result = _Object_(properties);
  return result;
}
var init_composite = __esm({
  "node_modules/typebox/build/type/engine/evaluate/composite.mjs"() {
    init_guard2();
    init_readonly();
    init_optional();
    init_object();
    init_never();
    init_tuple();
    init_add_readonly();
    init_add_optional();
    init_remove_readonly();
    init_remove_optional();
    init_to_object();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/evaluate/narrow.mjs
function NarrowCompareRule(left, right) {
  const result = Compare(left, right);
  return guard_exports.IsEqual(result, CompareResultLeftInside) ? left : guard_exports.IsEqual(result, CompareResultRightInside) ? right : guard_exports.IsEqual(result, CompareResultEqual) ? right : Never();
}
function NarrowCompositeRule(left, right) {
  const canCompositeLeft = CanComposite(left);
  const canCompositeRight = CanComposite(right);
  return canCompositeLeft && canCompositeRight ? Composite(left, right) : canCompositeLeft && !canCompositeRight ? left : !canCompositeLeft && canCompositeRight ? right : NarrowCompareRule(left, right);
}
function Narrow(left, right) {
  return IsNever(left) ? left : IsAny(left) ? left : IsUnknown(left) ? right : IsNever(right) ? right : IsAny(right) ? right : IsUnknown(right) ? left : NarrowCompositeRule(left, right);
}
var init_narrow = __esm({
  "node_modules/typebox/build/type/engine/evaluate/narrow.mjs"() {
    init_guard2();
    init_any();
    init_never();
    init_unknown();
    init_compare();
    init_composite();
  }
});

// node_modules/typebox/build/type/engine/evaluate/distribute.mjs
function ShouldEvaluate(left, right) {
  const result = IsUnion(left) || IsUnion(right);
  return result;
}
function DistributeOperation(left, right) {
  const evaluatedLeft = EvaluateType(left);
  const evaluatedRight = EvaluateType(right);
  const shouldEvaluate = ShouldEvaluate(evaluatedLeft, evaluatedRight);
  const result = shouldEvaluate ? EvaluateIntersect([evaluatedLeft, evaluatedRight]) : Narrow(evaluatedLeft, evaluatedRight);
  return result;
}
function DistributeType(type, types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => DistributeType(type, right, [...result, DistributeOperation(left, type)]), () => guard_exports.IsEqual(result.length, 0) ? [type] : result);
}
function DistributeUnion(types, distribution, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => DistributeUnion(right, distribution, [...result, ...Distribute([left], distribution)]), () => result);
}
function Distribute(types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => IsUnion(left) ? Distribute(right, DistributeUnion(left.anyOf, result)) : Distribute(right, DistributeType(left, result)), () => result);
}
var init_distribute = __esm({
  "node_modules/typebox/build/type/engine/evaluate/distribute.mjs"() {
    init_guard2();
    init_union();
    init_narrow();
    init_evaluate2();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/exclude/operation.mjs
function ExcludeType(left, right) {
  const check = Extends({}, left, right);
  const result = result_exports.IsExtendsTrueLike(check) ? [] : [left];
  return result;
}
function ExcludeUnion(left, right, result = []) {
  return guard_exports.ShiftLeft(left, (head, tail) => ExcludeUnion(tail, right, [...result, ...ExcludeType(head, right)]), () => result);
}
function ExcludeOperation(left, right) {
  const evaluated = EvaluateType(left);
  const canonical = IsUnion(evaluated) ? evaluated.anyOf : [evaluated];
  const remaining = ExcludeUnion(canonical, right);
  const result = EvaluateUnion(remaining);
  return result;
}
var init_operation = __esm({
  "node_modules/typebox/build/type/engine/exclude/operation.mjs"() {
    init_guard2();
    init_union();
    init_extends3();
    init_evaluate2();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/evaluate/evaluate.mjs
function EvaluateDependent(if_, then_, else_) {
  const intersected = EvaluateIntersect([if_, then_]);
  const excluded = ExcludeOperation(else_, if_);
  const result = EvaluateUnion([intersected, excluded]);
  return result;
}
function EvaluateEnum(values, result = []) {
  return guard_exports.ShiftLeft(values, (left, right) => EvaluateEnum(right, [...result, Literal(left)]), () => EvaluateUnion(result));
}
function EvaluateIntersect(types) {
  const distribution = Distribute(types);
  const broadend = Broaden(distribution);
  const result = EvaluateUnion(broadend);
  return result;
}
function EvaluateTemplateLiteral(pattern) {
  const evaluated = TemplateLiteralDecode(pattern);
  const result = EvaluateType(evaluated);
  return result;
}
function EvaluateUnion(types) {
  const broadend = Broaden(types);
  const result = EvaluateUnionFast(broadend);
  return result;
}
function EvaluateType(type) {
  const result = IsDependent(type) ? EvaluateDependent(type.if, type.then, type.else) : IsEnum(type) ? EvaluateEnum(type.enum) : IsIntersect(type) ? EvaluateIntersect(type.allOf) : IsTemplateLiteral(type) ? EvaluateTemplateLiteral(type.pattern) : IsUnion(type) ? EvaluateUnion(type.anyOf) : type;
  return result;
}
function EvaluateUnionFast(types) {
  const result = guard_exports.IsEqual(types.length, 1) ? types[0] : guard_exports.IsEqual(types.length, 0) ? Never() : Union(types);
  return result;
}
var init_evaluate2 = __esm({
  "node_modules/typebox/build/type/engine/evaluate/evaluate.mjs"() {
    init_guard2();
    init_dependent();
    init_enum();
    init_intersect();
    init_literal();
    init_never();
    init_template_literal();
    init_union();
    init_distribute();
    init_broaden();
    init_operation();
    init_decode();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_enum.mjs
function FromEnumKey(values, value) {
  const unionKey = EvaluateEnum(values);
  const result = FromKey(unionKey, value);
  return result;
}
var init_from_key_enum = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_enum.mjs"() {
    init_from_key();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_integer.mjs
function FromIntegerKey(_key, value) {
  const result = CreateRecord(IntegerKey, value);
  return result;
}
var init_from_key_integer = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_integer.mjs"() {
    init_record();
    init_record_create();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_intersect.mjs
function FromIntersectKey(types, value) {
  const evaluatedKey = EvaluateIntersect(types);
  const result = FromKey(evaluatedKey, value);
  return result;
}
var init_from_key_intersect = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_intersect.mjs"() {
    init_evaluate2();
    init_from_key();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_literal.mjs
function FromLiteralKey(key, value) {
  return guard_exports.IsString(key) || guard_exports.IsNumber(key) ? _Object_({ [key]: value }) : guard_exports.IsEqual(key, false) ? _Object_({ false: value }) : guard_exports.IsEqual(key, true) ? _Object_({ true: value }) : _Object_({});
}
var init_from_key_literal = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_literal.mjs"() {
    init_guard2();
    init_object();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_number.mjs
function FromNumberKey(_key, value) {
  const result = CreateRecord(NumberKey, value);
  return result;
}
var init_from_key_number = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_number.mjs"() {
    init_record();
    init_record_create();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_string.mjs
function FromStringKey(key, value) {
  return guard_exports.HasPropertyKey(key, "pattern") && (guard_exports.IsString(key.pattern) || key.pattern instanceof RegExp) ? CreateRecord(key.pattern.toString(), value) : CreateRecord(StringKey, value);
}
var init_from_key_string = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_string.mjs"() {
    init_guard2();
    init_record();
    init_record_create();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_template_literal.mjs
function FromTemplateKey(pattern, value) {
  const types = ParsePatternIntoTypes(pattern);
  const finite = IsTemplateLiteralFinite(types);
  const result = finite ? FromKey(EvaluateTemplateLiteral(pattern), value) : CreateRecord(pattern, value);
  return result;
}
var init_from_key_template_literal = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_template_literal.mjs"() {
    init_from_key();
    init_pattern();
    init_is_finite();
    init_evaluate2();
    init_record_create();
  }
});

// node_modules/typebox/build/type/engine/evaluate/flatten.mjs
function FlattenType(type) {
  const result = IsUnion(type) ? Flatten(type.anyOf) : [type];
  return result;
}
function Flatten(types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => Flatten(right, [...result, ...FlattenType(left)]), () => result);
}
var init_flatten = __esm({
  "node_modules/typebox/build/type/engine/evaluate/flatten.mjs"() {
    init_guard2();
    init_union();
  }
});

// node_modules/typebox/build/type/engine/record/from_key_union.mjs
function StringOrNumberCheck(types) {
  return types.some((type) => IsString3(type) || IsNumber3(type) || IsInteger2(type));
}
function TryBuildRecord(types, value) {
  return guard_exports.IsEqual(StringOrNumberCheck(types), true) ? CreateRecord(StringKey, value) : void 0;
}
function CreateProperties(types, value) {
  return types.reduce((result, left) => {
    return IsLiteral(left) && (guard_exports.IsString(left.const) || guard_exports.IsNumber(left.const)) ? { ...result, [left.const]: value } : result;
  }, {});
}
function CreateObject(types, value) {
  const properties = CreateProperties(types, value);
  const result = _Object_(properties);
  return result;
}
function FromUnionKey(types, value) {
  const flattened = Flatten(types);
  const record = TryBuildRecord(flattened, value);
  return IsSchema(record) ? record : CreateObject(flattened, value);
}
var init_from_key_union = __esm({
  "node_modules/typebox/build/type/engine/record/from_key_union.mjs"() {
    init_guard2();
    init_schema();
    init_literal();
    init_number();
    init_integer();
    init_object();
    init_string2();
    init_record();
    init_flatten();
    init_record_create();
  }
});

// node_modules/typebox/build/type/engine/record/from_key.mjs
function FromKey(key, value) {
  const result = IsAny(key) ? FromAnyKey(value) : IsBoolean3(key) ? FromBooleanKey(value) : IsEnum(key) ? FromEnumKey(key.enum, value) : IsInteger2(key) ? FromIntegerKey(key, value) : IsIntersect(key) ? FromIntersectKey(key.allOf, value) : IsLiteral(key) ? FromLiteralKey(key.const, value) : IsNumber3(key) ? FromNumberKey(key, value) : IsUnion(key) ? FromUnionKey(key.anyOf, value) : IsString3(key) ? FromStringKey(key, value) : IsTemplateLiteral(key) ? FromTemplateKey(key.pattern, value) : _Object_({});
  return result;
}
var init_from_key = __esm({
  "node_modules/typebox/build/type/engine/record/from_key.mjs"() {
    init_any();
    init_boolean();
    init_enum();
    init_intersect();
    init_integer();
    init_literal();
    init_number();
    init_object();
    init_string2();
    init_template_literal();
    init_union();
    init_from_key_any();
    init_from_key_boolean();
    init_from_key_enum();
    init_from_key_integer();
    init_from_key_intersect();
    init_from_key_literal();
    init_from_key_number();
    init_from_key_string();
    init_from_key_template_literal();
    init_from_key_union();
  }
});

// node_modules/typebox/build/type/engine/record/instantiate.mjs
function RecordAction(key, value, options) {
  const result = CanInstantiate([key]) ? memory_exports.Update(FromKey(key, value), {}, options) : RecordDeferred(key, value, options);
  return result;
}
function RecordInstantiate(context, state, key, value, options) {
  const instantiatedKey = InstantiateType(context, state, key);
  const instantiatedValue = InstantiateType(context, state, value);
  return RecordAction(instantiatedKey, instantiatedValue, options);
}
var init_instantiate = __esm({
  "node_modules/typebox/build/type/engine/record/instantiate.mjs"() {
    init_memory2();
    init_record();
    init_from_key();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/types/record.mjs
function RecordDeferred(key, value, options = {}) {
  return Deferred("Record", [key, value], options);
}
function Record(key, value, options = {}) {
  return RecordAction(key, value, options);
}
function RecordFromPattern(pattern, value) {
  return CreateRecord(pattern, value);
}
function RecordPatternToType(pattern) {
  const result = guard_exports.IsEqual(pattern, StringKey) ? String2() : guard_exports.IsEqual(pattern, IntegerKey) ? Integer() : guard_exports.IsEqual(pattern, NumberKey) ? Number2() : TemplateLiteralDecodeUnsafe(pattern);
  return result;
}
function RecordPattern(type) {
  return guard_exports.Keys(type.patternProperties)[0];
}
function RecordKey(type) {
  const pattern = RecordPattern(type);
  const result = RecordPatternToType(pattern);
  return result;
}
function RecordValue(type) {
  return type.patternProperties[RecordPattern(type)];
}
function IsRecord(value) {
  return IsKind(value, "Record");
}
var IntegerKey, NumberKey, StringKey;
var init_record = __esm({
  "node_modules/typebox/build/type/types/record.mjs"() {
    init_memory2();
    init_guard2();
    init_schema();
    init_integer();
    init_number();
    init_string2();
    init_deferred();
    init_decode();
    init_record_create();
    init_instantiate();
    IntegerKey = `^${IntegerPattern}$`;
    NumberKey = `^${NumberPattern}$`;
    StringKey = `^${StringPattern}$`;
  }
});

// node_modules/typebox/build/type/types/rest.mjs
function Rest(type) {
  return memory_exports.Create({ "~kind": "Rest" }, { type: "rest", items: type }, {});
}
function IsRest(value) {
  return IsKind(value, "Rest");
}
var init_rest = __esm({
  "node_modules/typebox/build/type/types/rest.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/static.mjs
var init_static = __esm({
  "node_modules/typebox/build/type/types/static.mjs"() {
  }
});

// node_modules/typebox/build/type/types/this.mjs
function This(options) {
  return memory_exports.Create({ ["~kind"]: "This" }, { $ref: "#" }, options);
}
function IsThis(value) {
  return IsKind(value, "This");
}
var init_this = __esm({
  "node_modules/typebox/build/type/types/this.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/undefined.mjs
function Undefined(options) {
  return memory_exports.Create({ "~kind": "Undefined" }, { type: "undefined" }, options);
}
function IsUndefined2(value) {
  return IsKind(value, "Undefined");
}
var init_undefined = __esm({
  "node_modules/typebox/build/type/types/undefined.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/void.mjs
function Void(options) {
  return memory_exports.Create({ "~kind": "Void" }, { type: "void" }, options);
}
function IsVoid(value) {
  return IsKind(value, "Void");
}
var init_void = __esm({
  "node_modules/typebox/build/type/types/void.mjs"() {
    init_memory2();
    init_schema();
  }
});

// node_modules/typebox/build/type/types/index.mjs
var init_types = __esm({
  "node_modules/typebox/build/type/types/index.mjs"() {
    init_codec();
    init_immutable();
    init_optional();
    init_readonly();
    init_refine();
    init_any();
    init_array();
    init_bigint();
    init_boolean();
    init_call();
    init_constructor();
    init_cyclic();
    init_deferred();
    init_enum();
    init_function();
    init_generic();
    init_identifier();
    init_dependent();
    init_infer();
    init_integer();
    init_intersect();
    init_literal();
    init_never();
    init_null();
    init_number();
    init_unknown();
    init_symbol();
    init_object();
    init_parameter();
    init_properties();
    init_record();
    init_ref();
    init_rest();
    init_schema();
    init_static();
    init_string2();
    init_symbol();
    init_template_literal();
    init_this();
    init_tuple();
    init_undefined();
    init_union();
    init_unknown();
    init_unsafe();
    init_void();
  }
});

// node_modules/typebox/build/type/script/mapping.mjs
function IntrinsicOrCall(ref, parameters) {
  return guard_exports.IsEqual(ref, "Array") ? _Array_(parameters[0]) : guard_exports.IsEqual(ref, "Capitalize") ? CapitalizeDeferred(parameters[0]) : guard_exports.IsEqual(ref, "ConstructorParameters") ? ConstructorParametersDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Evaluate") ? EvaluateDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Exclude") ? ExcludeDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Extract") ? ExtractDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Index") ? IndexDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "InstanceType") ? InstanceTypeDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Lowercase") ? LowercaseDeferred(parameters[0]) : guard_exports.IsEqual(ref, "NonNullable") ? NonNullableDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Omit") ? OmitDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Parameters") ? ParametersDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Partial") ? PartialDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Pick") ? PickDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Readonly") ? ReadonlyObjectDeferred(parameters[0]) : guard_exports.IsEqual(ref, "KeyOf") ? KeyOfDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Record") ? RecordDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Required") ? RequiredDeferred(parameters[0]) : guard_exports.IsEqual(ref, "ReturnType") ? ReturnTypeDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Uncapitalize") ? UncapitalizeDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Uppercase") ? UppercaseDeferred(parameters[0]) : CallConstruct(Ref(ref), parameters);
}
function Unreachable2() {
  throw Error("Unreachable");
}
function DelimitedDecode(input, result = []) {
  return guard_exports.ShiftLeft(input, (left, right) => DelimitedDecode(right, [...result, left[1]]), () => result);
}
function Delimited(input) {
  return guard_exports.IsEqual(input.length, 3) ? [input[0], ...DelimitedDecode(input[1])] : [];
}
function GenericParameterExtendsEqualsMapping(input) {
  return Parameter(input[0], input[2], input[4]);
}
function GenericParameterExtendsMapping(input) {
  return Parameter(input[0], input[2], input[2]);
}
function GenericParameterEqualsMapping(input) {
  return Parameter(input[0], Unknown(), input[2]);
}
function GenericParameterIdentifierMapping(input) {
  return Parameter(input, Unknown(), Unknown());
}
function GenericParameterMapping(input) {
  return input;
}
function GenericParameterListMapping(input) {
  return Delimited(input);
}
function GenericParametersMapping(input) {
  return input[1];
}
function GenericCallArgumentListMapping(input) {
  return Delimited(input);
}
function GenericCallArgumentsMapping(input) {
  return input[1];
}
function GenericCallMapping(input) {
  return IntrinsicOrCall(input[0], input[1]);
}
function OptionalSemiColonMapping(input) {
  return null;
}
function KeywordStringMapping(input) {
  return String2();
}
function KeywordNumberMapping(input) {
  return Number2();
}
function KeywordBooleanMapping(input) {
  return Boolean2();
}
function KeywordUndefinedMapping(input) {
  return Undefined();
}
function KeywordNullMapping(input) {
  return Null();
}
function KeywordIntegerMapping(input) {
  return Integer();
}
function KeywordBigIntMapping(input) {
  return BigInt2();
}
function KeywordUnknownMapping(input) {
  return Unknown();
}
function KeywordAnyMapping(input) {
  return Any();
}
function KeywordObjectMapping(input) {
  return _Object_({});
}
function KeywordNeverMapping(input) {
  return Never();
}
function KeywordSymbolMapping(input) {
  return Symbol2();
}
function KeywordVoidMapping(input) {
  return Void();
}
function KeywordThisMapping(input) {
  return This();
}
function LiteralBigIntMapping(input) {
  return Literal(BigInt(input));
}
function LiteralBooleanMapping(input) {
  return Literal(guard_exports.IsEqual(input, "true"));
}
function LiteralNumberMapping(input) {
  return Literal(parseFloat(input));
}
function LiteralStringMapping(input) {
  return Literal(input);
}
function TemplateInterpolateMapping(input) {
  return input[1];
}
function TemplateSpanMapping(input) {
  return Literal(input);
}
function TemplateBodyMapping(input) {
  return guard_exports.IsEqual(input.length, 3) ? [input[0], input[1], ...input[2]] : [input[0]];
}
function TemplateLiteralTypesMapping(input) {
  return input[1];
}
function TemplateLiteralMapping(input) {
  return TemplateLiteralDeferred(input);
}
function DependentMapping(input) {
  return guard_exports.IsEqual(input.length, 6) ? Dependent(input[1], input[3], input[5]) : Dependent(input[1], input[3], Unknown());
}
function KeyOfMapping(input) {
  return input.length > 0;
}
function IndexArrayMapping(input) {
  return input.reduce((result, current) => {
    return guard_exports.IsEqual(current.length, 3) ? [...result, [current[1]]] : [...result, []];
  }, []);
}
function ExtendsMapping(input) {
  return guard_exports.IsEqual(input.length, 6) ? [input[1], input[3], input[5]] : [];
}
function BaseMapping(input) {
  return guard_exports.IsArray(input) && guard_exports.IsEqual(input.length, 3) ? input[1] : input;
}
function WithMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? input[1] : [];
}
function FactorIndexArray(Type2, indexArray) {
  return indexArray.reduce((result, left) => {
    const _left = left;
    return guard_exports.IsEqual(_left.length, 1) ? IndexDeferred(result, _left[0]) : guard_exports.IsEqual(_left.length, 0) ? _Array_(result) : Unreachable2();
  }, Type2);
}
function FactorExtends(type, extend) {
  return guard_exports.IsEqual(extend.length, 3) ? ConditionalDeferred(type, extend[0], extend[1], extend[2]) : type;
}
function FactorWith(type, withClause) {
  return guard_exports.IsArray(withClause) && guard_exports.IsEqual(withClause.length, 0) ? type : WithDeferred(type, withClause);
}
function FactorMapping(input) {
  const [keyOf, type, indexArray, extend, withClause] = input;
  return FactorWith(keyOf ? FactorExtends(KeyOfDeferred(FactorIndexArray(type, indexArray)), extend) : FactorExtends(FactorIndexArray(type, indexArray), extend), withClause);
}
function ExprBinaryMapping(left, rest) {
  return guard_exports.IsEqual(rest.length, 3) ? (() => {
    const [operator, right, next] = rest;
    const Schema = ExprBinaryMapping(right, next);
    if (guard_exports.IsEqual(operator, "&")) {
      return IsIntersect(Schema) ? Intersect([left, ...Schema.allOf]) : Intersect([left, Schema]);
    }
    if (guard_exports.IsEqual(operator, "|")) {
      return IsUnion(Schema) ? Union([left, ...Schema.anyOf]) : Union([left, Schema]);
    }
    Unreachable2();
  })() : left;
}
function ExprTermTailMapping(input) {
  return input;
}
function ExprTermMapping(input) {
  const [left, rest] = input;
  return ExprBinaryMapping(left, rest);
}
function ExprTailMapping(input) {
  return input;
}
function ExprMapping(input) {
  const [left, rest] = input;
  return ExprBinaryMapping(left, rest);
}
function ExprReadonlyMapping(input) {
  return AddImmutableDeferred(input[1]);
}
function ExprPipeMapping(input) {
  return input[1];
}
function GenericTypeMapping(input) {
  return Generic(input[0], input[2]);
}
function InferTypeMapping(input) {
  return guard_exports.IsEqual(input.length, 4) ? Infer(input[1], input[3]) : guard_exports.IsEqual(input.length, 2) ? Infer(input[1], Unknown()) : Unreachable2();
}
function TypeMapping(input) {
  return input;
}
function PropertyKeyNumberMapping(input) {
  return `${input}`;
}
function PropertyKeyIdentMapping(input) {
  return input;
}
function PropertyKeyQuotedMapping(input) {
  return input;
}
function PropertyKeyIndexMapping(input) {
  return IsInteger2(input[3]) ? IntegerKey : IsNumber3(input[3]) ? NumberKey : IsSymbol2(input[3]) ? StringKey : IsString3(input[3]) ? StringKey : Unreachable2();
}
function PropertyKeyMapping(input) {
  return input;
}
function ReadonlyMapping(input) {
  return input.length > 0;
}
function OptionalMapping(input) {
  return input.length > 0;
}
function PropertyMapping(input) {
  const [isReadonly, key, isOptional, _colon, type] = input;
  return {
    [key]: isReadonly && isOptional ? AddReadonlyDeferred(AddOptionalDeferred(type)) : isReadonly && !isOptional ? AddReadonlyDeferred(type) : !isReadonly && isOptional ? AddOptionalDeferred(type) : type
  };
}
function PropertyDelimiterMapping(input) {
  return input;
}
function PropertyListMapping(input) {
  return Delimited(input);
}
function PropertiesReduce(propertyList) {
  return propertyList.reduce((result, left) => {
    const isPatternProperties = guard_exports.HasPropertyKey(left, IntegerKey) || guard_exports.HasPropertyKey(left, NumberKey) || guard_exports.HasPropertyKey(left, StringKey);
    return isPatternProperties ? [result[0], memory_exports.Assign(result[1], left)] : [memory_exports.Assign(result[0], left), result[1]];
  }, [{}, {}]);
}
function PropertiesMapping(input) {
  return PropertiesReduce(input[1]);
}
function _Object_Mapping(input) {
  const [properties, patternProperties] = input;
  const options = guard_exports.IsEqual(guard_exports.Keys(patternProperties).length, 0) ? {} : { patternProperties };
  return _Object_(properties, options);
}
function ElementNamedMapping(input) {
  return guard_exports.IsEqual(input.length, 5) ? AddReadonlyDeferred(AddOptionalDeferred(input[4])) : guard_exports.IsEqual(input.length, 3) ? input[2] : guard_exports.IsEqual(input.length, 4) ? guard_exports.IsEqual(input[2], "readonly") ? AddReadonlyDeferred(input[3]) : AddOptionalDeferred(input[3]) : Unreachable2();
}
function ElementBaseMapping(input) {
  if (!guard_exports.IsArray(input) || !guard_exports.IsEqual(input.length, 3))
    return input;
  const [isReadonly, type, isOptional] = input;
  return isReadonly && isOptional ? AddReadonlyDeferred(AddOptionalDeferred(type)) : isReadonly && !isOptional ? AddReadonlyDeferred(type) : !isReadonly && isOptional ? AddOptionalDeferred(type) : type;
}
function ElementMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? Rest(input[1]) : guard_exports.IsEqual(input.length, 1) ? input[0] : Unreachable2();
}
function ElementListMapping(input) {
  return Delimited(input);
}
function _Tuple_Mapping(input) {
  return Tuple(input[1]);
}
function ParameterReadonlyOptionalMapping(input) {
  return AddReadonlyDeferred(AddOptionalDeferred(input[4]));
}
function ParameterReadonlyMapping(input) {
  return AddReadonlyDeferred(input[3]);
}
function ParameterOptionalMapping(input) {
  return AddOptionalDeferred(input[3]);
}
function ParameterTypeMapping(input) {
  return input[2];
}
function ParameterBaseMapping(input) {
  return input;
}
function ParameterMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? Rest(input[1]) : guard_exports.IsEqual(input.length, 1) ? input[0] : Unreachable2();
}
function ParameterListMapping(input) {
  return Delimited(input);
}
function _Function_Mapping(input) {
  return _Function_(input[1], input[4]);
}
function _Constructor_Mapping(input) {
  return Constructor(input[2], input[5]);
}
function ApplyReadonly(state, type) {
  return guard_exports.IsEqual(state, "remove") ? RemoveReadonlyDeferred(type) : guard_exports.IsEqual(state, "add") ? AddReadonlyDeferred(type) : type;
}
function MappedReadonlyMapping(input) {
  return guard_exports.IsEqual(input.length, 2) && guard_exports.IsEqual(input[0], "-") ? "remove" : guard_exports.IsEqual(input.length, 2) && guard_exports.IsEqual(input[0], "+") ? "add" : guard_exports.IsEqual(input.length, 1) ? "add" : "none";
}
function ApplyOptional(state, type) {
  return guard_exports.IsEqual(state, "remove") ? RemoveOptionalDeferred(type) : guard_exports.IsEqual(state, "add") ? AddOptionalDeferred(type) : type;
}
function MappedOptionalMapping(input) {
  return guard_exports.IsEqual(input.length, 2) && guard_exports.IsEqual(input[0], "-") ? "remove" : guard_exports.IsEqual(input.length, 2) && guard_exports.IsEqual(input[0], "+") ? "add" : guard_exports.IsEqual(input.length, 1) ? "add" : "none";
}
function MappedAsMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? [input[1]] : [];
}
function _Mapped_Mapping(input) {
  return guard_exports.IsArray(input[6]) && guard_exports.IsEqual(input[6].length, 1) ? MappedDeferred(Identifier(input[3]), input[5], input[6][0], ApplyReadonly(input[1], ApplyOptional(input[8], input[10]))) : MappedDeferred(Identifier(input[3]), input[5], Ref(input[3]), ApplyReadonly(input[1], ApplyOptional(input[8], input[10])));
}
function ReferenceMapping(input) {
  return Ref(input);
}
function WithBigIntMapping(input) {
  return BigInt(input);
}
function WithNumberMapping(input) {
  return parseFloat(input);
}
function WithBooleanMapping(input) {
  return guard_exports.IsEqual(input, "true");
}
function WithStringMapping(input) {
  return input;
}
function WithNullMapping(input) {
  return null;
}
function WithUndefinedMapping(input) {
  return void 0;
}
function WithPropertyMapping(input) {
  return { [input[0]]: input[2] };
}
function WithPropertyListMapping(input) {
  return Delimited(input);
}
function WithObjectMappingReduce(propertyList) {
  return propertyList.reduce((result, left) => {
    return memory_exports.Assign(result, left);
  }, {});
}
function WithObjectMapping(input) {
  return WithObjectMappingReduce(input[1]);
}
function WithElementListMapping(input) {
  return Delimited(input);
}
function WithArrayMapping(input) {
  return input[1];
}
function WithValueMapping(input) {
  return input;
}
function PatternBigIntMapping(input) {
  return BigInt2();
}
function PatternStringMapping(input) {
  return String2();
}
function PatternNumberMapping(input) {
  return Number2();
}
function PatternIntegerMapping(input) {
  return Integer();
}
function PatternNeverMapping(input) {
  return Never();
}
function PatternTextMapping(input) {
  return Literal(input);
}
function PatternBaseMapping(input) {
  return input;
}
function PatternGroupMapping(input) {
  return Union(input[1]);
}
function PatternUnionMapping(input) {
  return input.length === 3 ? [...input[0], ...input[2]] : input.length === 1 ? [...input[0]] : [];
}
function PatternTermMapping(input) {
  return [input[0], ...input[1]];
}
function PatternBodyMapping(input) {
  return input;
}
function PatternMapping(input) {
  return input[1];
}
function InterfaceDeclarationHeritageListMapping(input) {
  return Delimited(input);
}
function InterfaceDeclarationHeritageMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? input[1] : [];
}
function InterfaceDeclarationGenericMapping(input) {
  const parameters = input[2];
  const heritage = input[3];
  const [properties, patternProperties] = input[4];
  const options = guard_exports.IsEqual(guard_exports.Keys(patternProperties).length, 0) ? {} : { patternProperties };
  return { [input[1]]: Generic(parameters, InterfaceDeferred(heritage, properties, options)) };
}
function InterfaceDeclarationMapping(input) {
  const heritage = input[2];
  const [properties, patternProperties] = input[3];
  const options = guard_exports.IsEqual(guard_exports.Keys(patternProperties).length, 0) ? {} : { patternProperties };
  return { [input[1]]: InterfaceDeferred(heritage, properties, options) };
}
function TypeAliasDeclarationGenericMapping(input) {
  return { [input[1]]: Generic(input[2], input[4]) };
}
function TypeAliasDeclarationMapping(input) {
  return { [input[1]]: input[3] };
}
function ExportKeywordMapping(input) {
  return null;
}
function ModuleDeclarationDelimiterMapping(input) {
  return input;
}
function ModuleDeclarationListMapping(input) {
  return Delimited(input);
}
function ModuleDeclarationMapping(input) {
  return input[1];
}
function ModuleMapping(input) {
  const [moduleDeclaration, moduleDeclarationList] = [input[0], input[1]];
  return ModuleDeferred(memory_exports.Assign(moduleDeclaration, PropertiesReduce(moduleDeclarationList)[0]));
}
function ScriptMapping(input) {
  return input;
}
var init_mapping = __esm({
  "node_modules/typebox/build/type/script/mapping.mjs"() {
    init_memory2();
    init_guard2();
    init_types();
    init_action();
  }
});

// node_modules/typebox/build/type/script/token/internal/guard.mjs
var init_guard3 = __esm({
  "node_modules/typebox/build/type/script/token/internal/guard.mjs"() {
    init_guard();
  }
});

// node_modules/typebox/build/type/script/token/internal/match.mjs
function IsMatch(value) {
  return IsEqual(value.length, 2);
}
function Match2(input, ok, fail) {
  return IsMatch(input) ? ok(input[0], input[1]) : fail();
}
var init_match = __esm({
  "node_modules/typebox/build/type/script/token/internal/match.mjs"() {
    init_guard3();
  }
});

// node_modules/typebox/build/type/script/token/internal/take.mjs
function TakeVariant(variant, input) {
  return IsEqual(input.indexOf(variant), 0) ? [variant, input.slice(variant.length)] : [];
}
function Take(variants, input) {
  for (let i = 0; i < variants.length; i++) {
    const result = TakeVariant(variants[i], input);
    if (IsMatch(result))
      return result;
  }
  return [];
}
var init_take = __esm({
  "node_modules/typebox/build/type/script/token/internal/take.mjs"() {
    init_match();
    init_guard3();
  }
});

// node_modules/typebox/build/type/script/token/internal/char.mjs
function Range(start, end) {
  return Array.from({ length: end - start + 1 }, (_, i) => String.fromCharCode(start + i));
}
var Alpha, Zero, NonZero, Digit, WhiteSpace, NewLine, UnderScore, Dot, DollarSign, Hyphen;
var init_char = __esm({
  "node_modules/typebox/build/type/script/token/internal/char.mjs"() {
    Alpha = [
      ...Range(97, 122),
      // Lowercase
      ...Range(65, 90)
      // Uppercase
    ];
    Zero = "0";
    NonZero = Range(49, 57);
    Digit = [Zero, ...NonZero];
    WhiteSpace = " ";
    NewLine = "\n";
    UnderScore = "_";
    Dot = ".";
    DollarSign = "$";
    Hyphen = "-";
  }
});

// node_modules/typebox/build/type/script/token/internal/trim.mjs
function DiscardMultilineComment(input) {
  const index = input.indexOf(CloseComment);
  const result = IsEqual(index, -1) ? "" : input.slice(index + 2);
  return result;
}
function DiscardLineComment(input) {
  const index = input.indexOf(NewLine);
  const result = IsEqual(index, -1) ? "" : input.slice(index);
  return result;
}
function TrimStartUntilNewline(input) {
  return input.replace(/^[ \t\r\f\v]+/, "");
}
function TrimWhitespace(input) {
  const trimmed = TrimStartUntilNewline(input);
  return trimmed.startsWith(OpenComment) ? TrimWhitespace(DiscardMultilineComment(trimmed.slice(2))) : trimmed.startsWith(LineComment) ? TrimWhitespace(DiscardLineComment(trimmed.slice(2))) : trimmed;
}
function Trim(input) {
  const trimmed = input.trimStart();
  return trimmed.startsWith(OpenComment) ? Trim(DiscardMultilineComment(trimmed.slice(2))) : trimmed.startsWith(LineComment) ? Trim(DiscardLineComment(trimmed.slice(2))) : trimmed;
}
var LineComment, OpenComment, CloseComment;
var init_trim = __esm({
  "node_modules/typebox/build/type/script/token/internal/trim.mjs"() {
    init_guard3();
    init_char();
    LineComment = "//";
    OpenComment = "/*";
    CloseComment = "*/";
  }
});

// node_modules/typebox/build/type/script/token/internal/optional.mjs
function Optional2(value, input) {
  return Match2(Take([value], input), (Optional4, Rest2) => [Optional4, Rest2], () => ["", input]);
}
var init_optional2 = __esm({
  "node_modules/typebox/build/type/script/token/internal/optional.mjs"() {
    init_match();
    init_take();
  }
});

// node_modules/typebox/build/type/script/token/internal/many.mjs
function IsDiscard(discard, input) {
  return discard.includes(input);
}
function Many(allowed, discard, input, result = "") {
  return Match2(Take(allowed, input), (Char, Rest2) => IsDiscard(discard, Char) ? Many(allowed, discard, Rest2, result) : Many(allowed, discard, Rest2, `${result}${Char}`), () => [result, input]);
}
var init_many = __esm({
  "node_modules/typebox/build/type/script/token/internal/many.mjs"() {
    init_match();
    init_take();
  }
});

// node_modules/typebox/build/type/script/token/unsigned_integer.mjs
function TakeNonZero(input) {
  return Take(NonZero, input);
}
function TakeDigits(input) {
  return Many(AllowedDigits, [UnderScore], input);
}
function TakeUnsignedInteger(input) {
  return Match2(Take([Zero], input), (Zero2, ZeroRest) => [Zero2, ZeroRest], () => Match2(
    TakeNonZero(input),
    (NonZero2, NonZeroRest) => Match2(TakeDigits(NonZeroRest), (Digits, DigitsRest) => [`${NonZero2}${Digits}`, DigitsRest], () => []),
    // fail: did not match Digits
    () => []
  ));
}
function UnsignedInteger(input) {
  return TakeUnsignedInteger(Trim(input));
}
var AllowedDigits;
var init_unsigned_integer = __esm({
  "node_modules/typebox/build/type/script/token/unsigned_integer.mjs"() {
    init_match();
    init_trim();
    init_take();
    init_many();
    init_char();
    init_char();
    init_char();
    init_char();
    AllowedDigits = [...Digit, UnderScore];
  }
});

// node_modules/typebox/build/type/script/token/integer.mjs
function TakeSign(input) {
  return Optional2(Hyphen, input);
}
function TakeSignedInteger(input) {
  return Match2(
    TakeSign(input),
    (Sign, SignRest) => Match2(UnsignedInteger(SignRest), (UnsignedInteger2, UnsignedIntegerRest) => [`${Sign}${UnsignedInteger2}`, UnsignedIntegerRest], () => []),
    // fail: did not match unsigned integer
    () => []
  );
}
function Integer2(input) {
  return TakeSignedInteger(Trim(input));
}
var init_integer2 = __esm({
  "node_modules/typebox/build/type/script/token/integer.mjs"() {
    init_match();
    init_trim();
    init_optional2();
    init_char();
    init_unsigned_integer();
  }
});

// node_modules/typebox/build/type/script/token/bigint.mjs
function TakeBigInt(input) {
  return Match2(
    Integer2(input),
    (Integer3, IntegerRest) => Match2(Take(["n"], IntegerRest), (_N, NRest) => [`${Integer3}`, NRest], () => []),
    // fail: did not match 'n'
    () => []
  );
}
function BigInt3(input) {
  return TakeBigInt(input);
}
var init_bigint2 = __esm({
  "node_modules/typebox/build/type/script/token/bigint.mjs"() {
    init_match();
    init_take();
    init_integer2();
  }
});

// node_modules/typebox/build/type/script/token/const.mjs
function TakeConst(const_, input) {
  return Take([const_], input);
}
function Const(const_, input) {
  return IsEqual(const_, "") ? ["", input] : const_.startsWith(NewLine) ? TakeConst(const_, TrimWhitespace(input)) : const_.startsWith(WhiteSpace) ? TakeConst(const_, input) : TakeConst(const_, Trim(input));
}
var init_const = __esm({
  "node_modules/typebox/build/type/script/token/const.mjs"() {
    init_guard3();
    init_trim();
    init_trim();
    init_take();
    init_char();
    init_char();
  }
});

// node_modules/typebox/build/type/script/token/ident.mjs
function TakeInitial(input) {
  return Take(Initial, input);
}
function TakeRemaining(input, result = "") {
  return Match2(Take(Remaining, input), (Remaining2, RemainingRest) => TakeRemaining(RemainingRest, `${result}${Remaining2}`), () => [result, input]);
}
function TakeIdent(input) {
  return Match2(
    TakeInitial(input),
    (Initial2, InitialRest) => Match2(TakeRemaining(InitialRest), (Remaining2, RemainingRest) => [`${Initial2}${Remaining2}`, RemainingRest], () => []),
    // fail: did not match Remaining
    () => []
  );
}
function Ident(input) {
  return TakeIdent(Trim(input));
}
var Initial, Remaining;
var init_ident = __esm({
  "node_modules/typebox/build/type/script/token/ident.mjs"() {
    init_match();
    init_trim();
    init_take();
    init_char();
    init_char();
    init_char();
    init_char();
    Initial = [...Alpha, UnderScore, DollarSign];
    Remaining = [...Initial, ...Digit];
  }
});

// node_modules/typebox/build/type/script/token/unsigned_number.mjs
function IsLeadingDot(input) {
  return IsMatch(Take([Dot], input));
}
function TakeFractional(input) {
  return Match2(Many(AllowedDigits2, [UnderScore], input), (Digits, DigitsRest) => IsEqual(Digits, "") ? [] : [Digits, DigitsRest], () => []);
}
function LeadingDot(input) {
  return Match2(
    Take([Dot], input),
    (Dot2, DotRest) => Match2(TakeFractional(DotRest), (Fractional, FractionalRest) => [`0${Dot2}${Fractional}`, FractionalRest], () => []),
    // fail: did not match Fractional
    () => []
  );
}
function LeadingInteger(input) {
  return Match2(
    UnsignedInteger(input),
    (Integer3, IntegerRest) => Match2(
      Take([Dot], IntegerRest),
      (Dot2, DotRest) => Match2(TakeFractional(DotRest), (Fractional, FractionalRest) => [`${Integer3}${Dot2}${Fractional}`, FractionalRest], () => [`${Integer3}`, DotRest]),
      // fail: did not match Fractional, use Integer
      () => [`${Integer3}`, IntegerRest]
    ),
    // fail: did not match Dot, use Integer
    () => []
  );
}
function TakeUnsignedNumber(input) {
  return IsLeadingDot(input) ? LeadingDot(input) : LeadingInteger(input);
}
function UnsignedNumber(input) {
  return TakeUnsignedNumber(Trim(input));
}
var AllowedDigits2;
var init_unsigned_number = __esm({
  "node_modules/typebox/build/type/script/token/unsigned_number.mjs"() {
    init_guard3();
    init_match();
    init_trim();
    init_take();
    init_many();
    init_char();
    init_char();
    init_unsigned_integer();
    AllowedDigits2 = [...Digit, UnderScore];
  }
});

// node_modules/typebox/build/type/script/token/number.mjs
function TakeSign2(input) {
  return Optional2(Hyphen, input);
}
function TakeSignedNumber(input) {
  return Match2(
    TakeSign2(input),
    (Sign, SignRest) => Match2(UnsignedNumber(SignRest), (UnsignedInteger2, UnsignedIntegerRest) => [`${Sign}${UnsignedInteger2}`, UnsignedIntegerRest], () => []),
    // fail: did not match unsigned integer
    () => []
  );
}
function Number3(input) {
  return TakeSignedNumber(Trim(input));
}
var init_number2 = __esm({
  "node_modules/typebox/build/type/script/token/number.mjs"() {
    init_match();
    init_trim();
    init_optional2();
    init_char();
    init_unsigned_number();
  }
});

// node_modules/typebox/build/type/script/token/rest.mjs
var init_rest2 = __esm({
  "node_modules/typebox/build/type/script/token/rest.mjs"() {
    init_guard3();
  }
});

// node_modules/typebox/build/type/script/token/until.mjs
function TakeOne(input) {
  const result = IsEqual(input, "") ? [] : [input.slice(0, 1), input.slice(1)];
  return result;
}
function IsInputMatchSentinal(end, input) {
  return ShiftLeft(end, (left, right) => input.startsWith(left) ? true : IsInputMatchSentinal(right, input), () => false);
}
function Until(end, input, result = "") {
  return Match2(
    TakeOne(input),
    (One, Rest2) => IsInputMatchSentinal(end, input) ? [result, input] : Until(end, Rest2, `${result}${One}`),
    () => []
  );
}
var init_until = __esm({
  "node_modules/typebox/build/type/script/token/until.mjs"() {
    init_match();
    init_guard3();
  }
});

// node_modules/typebox/build/type/script/token/span.mjs
function MultiLine(start, end, input) {
  return Match2(
    Take([start], input),
    (_, Rest2) => Match2(
      Until([end], Rest2),
      (Until2, UntilRest) => Match2(Take([end], UntilRest), (_2, Rest3) => [`${Until2}`, Rest3], () => []),
      // fail: did not match End
      () => []
    ),
    // fail: did not match Until
    () => []
  );
}
function SingleLine(start, end, input) {
  return Match2(
    Take([start], input),
    (_, Rest2) => Match2(
      Until([NewLine, end], Rest2),
      (Until2, UntilRest) => Match2(Take([end], UntilRest), (_2, EndRest) => [`${Until2}`, EndRest], () => []),
      // fail: did not match End
      () => []
    ),
    // fail: did not match Until
    () => []
  );
}
function Span(start, end, multiLine, input) {
  return multiLine ? MultiLine(start, end, Trim(input)) : SingleLine(start, end, Trim(input));
}
var init_span = __esm({
  "node_modules/typebox/build/type/script/token/span.mjs"() {
    init_match();
    init_trim();
    init_char();
    init_take();
    init_until();
  }
});

// node_modules/typebox/build/type/script/token/string.mjs
function TakeInitial2(quotes, input) {
  return Take(quotes, input);
}
function TakeSpan(quote, input) {
  return Span(quote, quote, false, input);
}
function TakeString(quotes, input) {
  return Match2(TakeInitial2(quotes, input), (Initial2, InitialRest) => TakeSpan(Initial2, `${Initial2}${InitialRest}`), () => []);
}
function String3(quotes, input) {
  return TakeString(quotes, Trim(input));
}
var init_string3 = __esm({
  "node_modules/typebox/build/type/script/token/string.mjs"() {
    init_match();
    init_take();
    init_trim();
    init_span();
  }
});

// node_modules/typebox/build/type/script/token/until_1.mjs
function Until_1(end, input) {
  return Match2(Until(end, input), (Until2, UntilRest) => IsEqual(Until2, "") ? [] : [Until2, UntilRest], () => []);
}
var init_until_1 = __esm({
  "node_modules/typebox/build/type/script/token/until_1.mjs"() {
    init_guard3();
    init_match();
    init_until();
  }
});

// node_modules/typebox/build/type/script/token/index.mjs
var init_token = __esm({
  "node_modules/typebox/build/type/script/token/index.mjs"() {
    init_bigint2();
    init_const();
    init_ident();
    init_integer2();
    init_number2();
    init_rest2();
    init_span();
    init_string3();
    init_unsigned_integer();
    init_unsigned_number();
    init_until_1();
    init_until();
  }
});

// node_modules/typebox/build/type/script/parser.mjs
var If, GenericParameterExtendsEquals, GenericParameterExtends, GenericParameterEquals, GenericParameterIdentifier, GenericParameter, GenericParameterList_0, GenericParameterList, GenericParameters, GenericCallArgumentList_0, GenericCallArgumentList, GenericCallArguments, GenericCall, OptionalSemiColon, KeywordString, KeywordNumber, KeywordBoolean, KeywordUndefined, KeywordNull, KeywordInteger, KeywordBigInt, KeywordUnknown, KeywordAny, KeywordObject, KeywordNever, KeywordSymbol, KeywordVoid, KeywordThis, TemplateInterpolate, TemplateSpan, TemplateBody, TemplateLiteralTypes, TemplateLiteral, Dependent2, LiteralBigInt, LiteralBoolean, LiteralNumber, LiteralString, KeyOf, IndexArray_0, IndexArray, Extends2, Base, With, Factor, ExprTermTail, ExprTerm, ExprTail, Expr, ExprReadonly, ExprPipe, GenericType, InferType, Type, PropertyKeyNumber, PropertyKeyIdent, PropertyKeyQuoted, PropertyKeyIndex, PropertyKey, Readonly2, Optional3, Property, PropertyDelimiter, PropertyList_0, PropertyList, Properties, _Object_2, ElementNamed, ElementBase, Element, ElementList_0, ElementList, _Tuple_, ParameterReadonlyOptional, ParameterReadonly, ParameterOptional, ParameterType, ParameterBase, Parameter2, ParameterList_0, ParameterList, _Function_2, _Constructor_, MappedReadonly, MappedOptional, MappedAs, _Mapped_, Reference, WithBigInt, WithNumber, WithBoolean, WithString, WithNull, WithUndefined, WithProperty, WithPropertyList_0, WithPropertyList, WithObject, WithElementList_0, WithElementList, WithArray, WithValue, PatternBigInt, PatternString, PatternNumber, PatternInteger, PatternNever, PatternText, PatternBase, PatternGroup, PatternUnion, PatternTerm, PatternBody, Pattern, InterfaceDeclarationHeritageList_0, InterfaceDeclarationHeritageList, InterfaceDeclarationHeritage, InterfaceDeclarationGeneric, InterfaceDeclaration, TypeAliasDeclarationGeneric, TypeAliasDeclaration, ExportKeyword, ModuleDeclarationDelimiter, ModuleDeclarationList_0, ModuleDeclarationList, ModuleDeclaration, Module, Script;
var init_parser = __esm({
  "node_modules/typebox/build/type/script/parser.mjs"() {
    init_mapping();
    init_token();
    If = (result, left, right = () => []) => result.length === 2 ? left(result) : right();
    GenericParameterExtendsEquals = (input) => If(If(Ident(input), ([_0, input2]) => If(Const("extends", input2), ([_1, input3]) => If(Type(input3), ([_2, input4]) => If(Const("=", input4), ([_3, input5]) => If(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [GenericParameterExtendsEqualsMapping(_0), input2]);
    GenericParameterExtends = (input) => If(If(Ident(input), ([_0, input2]) => If(Const("extends", input2), ([_1, input3]) => If(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericParameterExtendsMapping(_0), input2]);
    GenericParameterEquals = (input) => If(If(Ident(input), ([_0, input2]) => If(Const("=", input2), ([_1, input3]) => If(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericParameterEqualsMapping(_0), input2]);
    GenericParameterIdentifier = (input) => If(Ident(input), ([_0, input2]) => [GenericParameterIdentifierMapping(_0), input2]);
    GenericParameter = (input) => If(If(GenericParameterExtendsEquals(input), ([_0, input2]) => [_0, input2], () => If(GenericParameterExtends(input), ([_0, input2]) => [_0, input2], () => If(GenericParameterEquals(input), ([_0, input2]) => [_0, input2], () => If(GenericParameterIdentifier(input), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [GenericParameterMapping(_0), input2]);
    GenericParameterList_0 = (input, result = []) => If(If(Const(",", input), ([_0, input2]) => If(GenericParameter(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => GenericParameterList_0(input2, [...result, _0]), () => [result, input]);
    GenericParameterList = (input) => If(If(If(GenericParameter(input), ([_0, input2]) => If(GenericParameterList_0(input2), ([_1, input3]) => If(If(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [GenericParameterListMapping(_0), input2]);
    GenericParameters = (input) => If(If(Const("<", input), ([_0, input2]) => If(GenericParameterList(input2), ([_1, input3]) => If(Const(">", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericParametersMapping(_0), input2]);
    GenericCallArgumentList_0 = (input, result = []) => If(If(Const(",", input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => GenericCallArgumentList_0(input2, [...result, _0]), () => [result, input]);
    GenericCallArgumentList = (input) => If(If(If(Type(input), ([_0, input2]) => If(GenericCallArgumentList_0(input2), ([_1, input3]) => If(If(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [GenericCallArgumentListMapping(_0), input2]);
    GenericCallArguments = (input) => If(If(Const("<", input), ([_0, input2]) => If(GenericCallArgumentList(input2), ([_1, input3]) => If(Const(">", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericCallArgumentsMapping(_0), input2]);
    GenericCall = (input) => If(If(Ident(input), ([_0, input2]) => If(GenericCallArguments(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [GenericCallMapping(_0), input2]);
    OptionalSemiColon = (input) => If(If(If(Const(";", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [OptionalSemiColonMapping(_0), input2]);
    KeywordString = (input) => If(Const("string", input), ([_0, input2]) => [KeywordStringMapping(_0), input2]);
    KeywordNumber = (input) => If(Const("number", input), ([_0, input2]) => [KeywordNumberMapping(_0), input2]);
    KeywordBoolean = (input) => If(Const("boolean", input), ([_0, input2]) => [KeywordBooleanMapping(_0), input2]);
    KeywordUndefined = (input) => If(Const("undefined", input), ([_0, input2]) => [KeywordUndefinedMapping(_0), input2]);
    KeywordNull = (input) => If(Const("null", input), ([_0, input2]) => [KeywordNullMapping(_0), input2]);
    KeywordInteger = (input) => If(Const("integer", input), ([_0, input2]) => [KeywordIntegerMapping(_0), input2]);
    KeywordBigInt = (input) => If(Const("bigint", input), ([_0, input2]) => [KeywordBigIntMapping(_0), input2]);
    KeywordUnknown = (input) => If(Const("unknown", input), ([_0, input2]) => [KeywordUnknownMapping(_0), input2]);
    KeywordAny = (input) => If(Const("any", input), ([_0, input2]) => [KeywordAnyMapping(_0), input2]);
    KeywordObject = (input) => If(Const("object", input), ([_0, input2]) => [KeywordObjectMapping(_0), input2]);
    KeywordNever = (input) => If(Const("never", input), ([_0, input2]) => [KeywordNeverMapping(_0), input2]);
    KeywordSymbol = (input) => If(Const("symbol", input), ([_0, input2]) => [KeywordSymbolMapping(_0), input2]);
    KeywordVoid = (input) => If(Const("void", input), ([_0, input2]) => [KeywordVoidMapping(_0), input2]);
    KeywordThis = (input) => If(Const("this", input), ([_0, input2]) => [KeywordThisMapping(_0), input2]);
    TemplateInterpolate = (input) => If(If(Const("${", input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => If(Const("}", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [TemplateInterpolateMapping(_0), input2]);
    TemplateSpan = (input) => If(Until(["${", "`"], input), ([_0, input2]) => [TemplateSpanMapping(_0), input2]);
    TemplateBody = (input) => If(If(If(TemplateSpan(input), ([_0, input2]) => If(TemplateInterpolate(input2), ([_1, input3]) => If(TemplateBody(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If(If(TemplateSpan(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If(If(TemplateSpan(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => []))), ([_0, input2]) => [TemplateBodyMapping(_0), input2]);
    TemplateLiteralTypes = (input) => If(If(Const("`", input), ([_0, input2]) => If(TemplateBody(input2), ([_1, input3]) => If(Const("`", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [TemplateLiteralTypesMapping(_0), input2]);
    TemplateLiteral = (input) => If(TemplateLiteralTypes(input), ([_0, input2]) => [TemplateLiteralMapping(_0), input2]);
    Dependent2 = (input) => If(If(If(Const("if", input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => If(Const("then", input3), ([_2, input4]) => If(Type(input4), ([_3, input5]) => If(Const("else", input5), ([_4, input6]) => If(Type(input6), ([_5, input7]) => [[_0, _1, _2, _3, _4, _5], input7])))))), ([_0, input2]) => [_0, input2], () => If(If(Const("if", input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => If(Const("then", input3), ([_2, input4]) => If(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [DependentMapping(_0), input2]);
    LiteralBigInt = (input) => If(BigInt3(input), ([_0, input2]) => [LiteralBigIntMapping(_0), input2]);
    LiteralBoolean = (input) => If(If(Const("true", input), ([_0, input2]) => [_0, input2], () => If(Const("false", input), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [LiteralBooleanMapping(_0), input2]);
    LiteralNumber = (input) => If(Number3(input), ([_0, input2]) => [LiteralNumberMapping(_0), input2]);
    LiteralString = (input) => If(String3(["'", '"'], input), ([_0, input2]) => [LiteralStringMapping(_0), input2]);
    KeyOf = (input) => If(If(If(Const("keyof", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [KeyOfMapping(_0), input2]);
    IndexArray_0 = (input, result = []) => If(If(If(Const("[", input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => If(Const("]", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If(If(Const("[", input), ([_0, input2]) => If(Const("]", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => IndexArray_0(input2, [...result, _0]), () => [result, input]);
    IndexArray = (input) => If(IndexArray_0(input), ([_0, input2]) => [IndexArrayMapping(_0), input2]);
    Extends2 = (input) => If(If(If(Const("extends", input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => If(Const("?", input3), ([_2, input4]) => If(Type(input4), ([_3, input5]) => If(Const(":", input5), ([_4, input6]) => If(Type(input6), ([_5, input7]) => [[_0, _1, _2, _3, _4, _5], input7])))))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ExtendsMapping(_0), input2]);
    Base = (input) => If(If(If(Const("(", input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => If(Const(")", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If(KeywordString(input), ([_0, input2]) => [_0, input2], () => If(KeywordNumber(input), ([_0, input2]) => [_0, input2], () => If(KeywordBoolean(input), ([_0, input2]) => [_0, input2], () => If(KeywordUndefined(input), ([_0, input2]) => [_0, input2], () => If(KeywordNull(input), ([_0, input2]) => [_0, input2], () => If(KeywordInteger(input), ([_0, input2]) => [_0, input2], () => If(KeywordBigInt(input), ([_0, input2]) => [_0, input2], () => If(KeywordUnknown(input), ([_0, input2]) => [_0, input2], () => If(KeywordAny(input), ([_0, input2]) => [_0, input2], () => If(KeywordObject(input), ([_0, input2]) => [_0, input2], () => If(KeywordNever(input), ([_0, input2]) => [_0, input2], () => If(KeywordSymbol(input), ([_0, input2]) => [_0, input2], () => If(KeywordVoid(input), ([_0, input2]) => [_0, input2], () => If(KeywordThis(input), ([_0, input2]) => [_0, input2], () => If(LiteralBigInt(input), ([_0, input2]) => [_0, input2], () => If(LiteralBoolean(input), ([_0, input2]) => [_0, input2], () => If(LiteralNumber(input), ([_0, input2]) => [_0, input2], () => If(LiteralString(input), ([_0, input2]) => [_0, input2], () => If(TemplateLiteral(input), ([_0, input2]) => [_0, input2], () => If(Dependent2(input), ([_0, input2]) => [_0, input2], () => If(_Object_2(input), ([_0, input2]) => [_0, input2], () => If(_Tuple_(input), ([_0, input2]) => [_0, input2], () => If(_Constructor_(input), ([_0, input2]) => [_0, input2], () => If(_Function_2(input), ([_0, input2]) => [_0, input2], () => If(_Mapped_(input), ([_0, input2]) => [_0, input2], () => If(GenericCall(input), ([_0, input2]) => [_0, input2], () => If(Reference(input), ([_0, input2]) => [_0, input2], () => [])))))))))))))))))))))))))))), ([_0, input2]) => [BaseMapping(_0), input2]);
    With = (input) => If(If(If(Const("with", input), ([_0, input2]) => If(WithObject(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [WithMapping(_0), input2]);
    Factor = (input) => If(If(KeyOf(input), ([_0, input2]) => If(Base(input2), ([_1, input3]) => If(IndexArray(input3), ([_2, input4]) => If(Extends2(input4), ([_3, input5]) => If(With(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [FactorMapping(_0), input2]);
    ExprTermTail = (input) => If(If(If(Const("&", input), ([_0, input2]) => If(Factor(input2), ([_1, input3]) => If(ExprTermTail(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ExprTermTailMapping(_0), input2]);
    ExprTerm = (input) => If(If(Factor(input), ([_0, input2]) => If(ExprTermTail(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ExprTermMapping(_0), input2]);
    ExprTail = (input) => If(If(If(Const("|", input), ([_0, input2]) => If(ExprTerm(input2), ([_1, input3]) => If(ExprTail(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ExprTailMapping(_0), input2]);
    Expr = (input) => If(If(ExprTerm(input), ([_0, input2]) => If(ExprTail(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ExprMapping(_0), input2]);
    ExprReadonly = (input) => If(If(Const("readonly", input), ([_0, input2]) => If(Expr(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ExprReadonlyMapping(_0), input2]);
    ExprPipe = (input) => If(If(Const("|", input), ([_0, input2]) => If(Expr(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ExprPipeMapping(_0), input2]);
    GenericType = (input) => If(If(GenericParameters(input), ([_0, input2]) => If(Const("=", input2), ([_1, input3]) => If(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericTypeMapping(_0), input2]);
    InferType = (input) => If(If(If(Const("infer", input), ([_0, input2]) => If(Ident(input2), ([_1, input3]) => If(Const("extends", input3), ([_2, input4]) => If(Expr(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [_0, input2], () => If(If(Const("infer", input), ([_0, input2]) => If(Ident(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [InferTypeMapping(_0), input2]);
    Type = (input) => If(If(InferType(input), ([_0, input2]) => [_0, input2], () => If(ExprPipe(input), ([_0, input2]) => [_0, input2], () => If(ExprReadonly(input), ([_0, input2]) => [_0, input2], () => If(Expr(input), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [TypeMapping(_0), input2]);
    PropertyKeyNumber = (input) => If(Number3(input), ([_0, input2]) => [PropertyKeyNumberMapping(_0), input2]);
    PropertyKeyIdent = (input) => If(Ident(input), ([_0, input2]) => [PropertyKeyIdentMapping(_0), input2]);
    PropertyKeyQuoted = (input) => If(String3(["'", '"'], input), ([_0, input2]) => [PropertyKeyQuotedMapping(_0), input2]);
    PropertyKeyIndex = (input) => If(If(Const("[", input), ([_0, input2]) => If(Ident(input2), ([_1, input3]) => If(Const(":", input3), ([_2, input4]) => If(If(KeywordInteger(input4), ([_02, input5]) => [_02, input5], () => If(KeywordNumber(input4), ([_02, input5]) => [_02, input5], () => If(KeywordString(input4), ([_02, input5]) => [_02, input5], () => If(KeywordSymbol(input4), ([_02, input5]) => [_02, input5], () => [])))), ([_3, input5]) => If(Const("]", input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [PropertyKeyIndexMapping(_0), input2]);
    PropertyKey = (input) => If(If(PropertyKeyNumber(input), ([_0, input2]) => [_0, input2], () => If(PropertyKeyIdent(input), ([_0, input2]) => [_0, input2], () => If(PropertyKeyQuoted(input), ([_0, input2]) => [_0, input2], () => If(PropertyKeyIndex(input), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [PropertyKeyMapping(_0), input2]);
    Readonly2 = (input) => If(If(If(Const("readonly", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ReadonlyMapping(_0), input2]);
    Optional3 = (input) => If(If(If(Const("?", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [OptionalMapping(_0), input2]);
    Property = (input) => If(If(Readonly2(input), ([_0, input2]) => If(PropertyKey(input2), ([_1, input3]) => If(Optional3(input3), ([_2, input4]) => If(Const(":", input4), ([_3, input5]) => If(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [PropertyMapping(_0), input2]);
    PropertyDelimiter = (input) => If(If(If(Const(",", input), ([_0, input2]) => If(Const("\n", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If(If(Const(";", input), ([_0, input2]) => If(Const("\n", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If(If(Const(",", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If(If(Const(";", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If(If(Const("\n", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => []))))), ([_0, input2]) => [PropertyDelimiterMapping(_0), input2]);
    PropertyList_0 = (input, result = []) => If(If(PropertyDelimiter(input), ([_0, input2]) => If(Property(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => PropertyList_0(input2, [...result, _0]), () => [result, input]);
    PropertyList = (input) => If(If(If(Property(input), ([_0, input2]) => If(PropertyList_0(input2), ([_1, input3]) => If(If(PropertyDelimiter(input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [PropertyListMapping(_0), input2]);
    Properties = (input) => If(If(Const("{", input), ([_0, input2]) => If(PropertyList(input2), ([_1, input3]) => If(Const("}", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [PropertiesMapping(_0), input2]);
    _Object_2 = (input) => If(Properties(input), ([_0, input2]) => [_Object_Mapping(_0), input2]);
    ElementNamed = (input) => If(If(If(Ident(input), ([_0, input2]) => If(Const("?", input2), ([_1, input3]) => If(Const(":", input3), ([_2, input4]) => If(Const("readonly", input4), ([_3, input5]) => If(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [_0, input2], () => If(If(Ident(input), ([_0, input2]) => If(Const(":", input2), ([_1, input3]) => If(Const("readonly", input3), ([_2, input4]) => If(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [_0, input2], () => If(If(Ident(input), ([_0, input2]) => If(Const("?", input2), ([_1, input3]) => If(Const(":", input3), ([_2, input4]) => If(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [_0, input2], () => If(If(Ident(input), ([_0, input2]) => If(Const(":", input2), ([_1, input3]) => If(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [ElementNamedMapping(_0), input2]);
    ElementBase = (input) => If(If(ElementNamed(input), ([_0, input2]) => [_0, input2], () => If(If(Readonly2(input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => If(Optional3(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ElementBaseMapping(_0), input2]);
    Element = (input) => If(If(If(Const("...", input), ([_0, input2]) => If(ElementBase(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If(If(ElementBase(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ElementMapping(_0), input2]);
    ElementList_0 = (input, result = []) => If(If(Const(",", input), ([_0, input2]) => If(Element(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => ElementList_0(input2, [...result, _0]), () => [result, input]);
    ElementList = (input) => If(If(If(Element(input), ([_0, input2]) => If(ElementList_0(input2), ([_1, input3]) => If(If(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ElementListMapping(_0), input2]);
    _Tuple_ = (input) => If(If(Const("[", input), ([_0, input2]) => If(ElementList(input2), ([_1, input3]) => If(Const("]", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_Tuple_Mapping(_0), input2]);
    ParameterReadonlyOptional = (input) => If(If(Ident(input), ([_0, input2]) => If(Const("?", input2), ([_1, input3]) => If(Const(":", input3), ([_2, input4]) => If(Const("readonly", input4), ([_3, input5]) => If(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [ParameterReadonlyOptionalMapping(_0), input2]);
    ParameterReadonly = (input) => If(If(Ident(input), ([_0, input2]) => If(Const(":", input2), ([_1, input3]) => If(Const("readonly", input3), ([_2, input4]) => If(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [ParameterReadonlyMapping(_0), input2]);
    ParameterOptional = (input) => If(If(Ident(input), ([_0, input2]) => If(Const("?", input2), ([_1, input3]) => If(Const(":", input3), ([_2, input4]) => If(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [ParameterOptionalMapping(_0), input2]);
    ParameterType = (input) => If(If(Ident(input), ([_0, input2]) => If(Const(":", input2), ([_1, input3]) => If(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [ParameterTypeMapping(_0), input2]);
    ParameterBase = (input) => If(If(ParameterReadonlyOptional(input), ([_0, input2]) => [_0, input2], () => If(ParameterReadonly(input), ([_0, input2]) => [_0, input2], () => If(ParameterOptional(input), ([_0, input2]) => [_0, input2], () => If(ParameterType(input), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [ParameterBaseMapping(_0), input2]);
    Parameter2 = (input) => If(If(If(Const("...", input), ([_0, input2]) => If(ParameterBase(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If(If(ParameterBase(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ParameterMapping(_0), input2]);
    ParameterList_0 = (input, result = []) => If(If(Const(",", input), ([_0, input2]) => If(Parameter2(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => ParameterList_0(input2, [...result, _0]), () => [result, input]);
    ParameterList = (input) => If(If(If(Parameter2(input), ([_0, input2]) => If(ParameterList_0(input2), ([_1, input3]) => If(If(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ParameterListMapping(_0), input2]);
    _Function_2 = (input) => If(If(Const("(", input), ([_0, input2]) => If(ParameterList(input2), ([_1, input3]) => If(Const(")", input3), ([_2, input4]) => If(Const("=>", input4), ([_3, input5]) => If(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [_Function_Mapping(_0), input2]);
    _Constructor_ = (input) => If(If(Const("new", input), ([_0, input2]) => If(Const("(", input2), ([_1, input3]) => If(ParameterList(input3), ([_2, input4]) => If(Const(")", input4), ([_3, input5]) => If(Const("=>", input5), ([_4, input6]) => If(Type(input6), ([_5, input7]) => [[_0, _1, _2, _3, _4, _5], input7])))))), ([_0, input2]) => [_Constructor_Mapping(_0), input2]);
    MappedReadonly = (input) => If(If(If(Const("+", input), ([_0, input2]) => If(Const("readonly", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If(If(Const("-", input), ([_0, input2]) => If(Const("readonly", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If(If(Const("readonly", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [MappedReadonlyMapping(_0), input2]);
    MappedOptional = (input) => If(If(If(Const("+", input), ([_0, input2]) => If(Const("?", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If(If(Const("-", input), ([_0, input2]) => If(Const("?", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If(If(Const("?", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [MappedOptionalMapping(_0), input2]);
    MappedAs = (input) => If(If(If(Const("as", input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [MappedAsMapping(_0), input2]);
    _Mapped_ = (input) => If(If(Const("{", input), ([_0, input2]) => If(MappedReadonly(input2), ([_1, input3]) => If(Const("[", input3), ([_2, input4]) => If(Ident(input4), ([_3, input5]) => If(Const("in", input5), ([_4, input6]) => If(Type(input6), ([_5, input7]) => If(MappedAs(input7), ([_6, input8]) => If(Const("]", input8), ([_7, input9]) => If(MappedOptional(input9), ([_8, input10]) => If(Const(":", input10), ([_9, input11]) => If(Type(input11), ([_10, input12]) => If(OptionalSemiColon(input12), ([_11, input13]) => If(Const("}", input13), ([_12, input14]) => [[_0, _1, _2, _3, _4, _5, _6, _7, _8, _9, _10, _11, _12], input14]))))))))))))), ([_0, input2]) => [_Mapped_Mapping(_0), input2]);
    Reference = (input) => If(Ident(input), ([_0, input2]) => [ReferenceMapping(_0), input2]);
    WithBigInt = (input) => If(BigInt3(input), ([_0, input2]) => [WithBigIntMapping(_0), input2]);
    WithNumber = (input) => If(Number3(input), ([_0, input2]) => [WithNumberMapping(_0), input2]);
    WithBoolean = (input) => If(If(Const("true", input), ([_0, input2]) => [_0, input2], () => If(Const("false", input), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [WithBooleanMapping(_0), input2]);
    WithString = (input) => If(String3(['"', "'"], input), ([_0, input2]) => [WithStringMapping(_0), input2]);
    WithNull = (input) => If(Const("null", input), ([_0, input2]) => [WithNullMapping(_0), input2]);
    WithUndefined = (input) => If(Const("undefined", input), ([_0, input2]) => [WithUndefinedMapping(_0), input2]);
    WithProperty = (input) => If(If(PropertyKey(input), ([_0, input2]) => If(Const(":", input2), ([_1, input3]) => If(WithValue(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [WithPropertyMapping(_0), input2]);
    WithPropertyList_0 = (input, result = []) => If(If(PropertyDelimiter(input), ([_0, input2]) => If(WithProperty(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => WithPropertyList_0(input2, [...result, _0]), () => [result, input]);
    WithPropertyList = (input) => If(If(If(WithProperty(input), ([_0, input2]) => If(WithPropertyList_0(input2), ([_1, input3]) => If(If(PropertyDelimiter(input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [WithPropertyListMapping(_0), input2]);
    WithObject = (input) => If(If(Const("{", input), ([_0, input2]) => If(WithPropertyList(input2), ([_1, input3]) => If(Const("}", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [WithObjectMapping(_0), input2]);
    WithElementList_0 = (input, result = []) => If(If(Const(",", input), ([_0, input2]) => If(WithValue(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => WithElementList_0(input2, [...result, _0]), () => [result, input]);
    WithElementList = (input) => If(If(If(WithValue(input), ([_0, input2]) => If(WithElementList_0(input2), ([_1, input3]) => If(If(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [WithElementListMapping(_0), input2]);
    WithArray = (input) => If(If(Const("[", input), ([_0, input2]) => If(WithElementList(input2), ([_1, input3]) => If(Const("]", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [WithArrayMapping(_0), input2]);
    WithValue = (input) => If(If(WithBigInt(input), ([_0, input2]) => [_0, input2], () => If(WithNumber(input), ([_0, input2]) => [_0, input2], () => If(WithBoolean(input), ([_0, input2]) => [_0, input2], () => If(WithString(input), ([_0, input2]) => [_0, input2], () => If(WithNull(input), ([_0, input2]) => [_0, input2], () => If(WithUndefined(input), ([_0, input2]) => [_0, input2], () => If(WithObject(input), ([_0, input2]) => [_0, input2], () => If(WithArray(input), ([_0, input2]) => [_0, input2], () => [])))))))), ([_0, input2]) => [WithValueMapping(_0), input2]);
    PatternBigInt = (input) => If(Const("-?(?:0|[1-9][0-9]*)n", input), ([_0, input2]) => [PatternBigIntMapping(_0), input2]);
    PatternString = (input) => If(Const(".*", input), ([_0, input2]) => [PatternStringMapping(_0), input2]);
    PatternNumber = (input) => If(Const("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?", input), ([_0, input2]) => [PatternNumberMapping(_0), input2]);
    PatternInteger = (input) => If(Const("-?(?:0|[1-9][0-9]*)", input), ([_0, input2]) => [PatternIntegerMapping(_0), input2]);
    PatternNever = (input) => If(Const("(?!)", input), ([_0, input2]) => [PatternNeverMapping(_0), input2]);
    PatternText = (input) => If(Until_1(["-?(?:0|[1-9][0-9]*)n", ".*", "-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?", "-?(?:0|[1-9][0-9]*)", "(?!)", "(", ")", "$", "|"], input), ([_0, input2]) => [PatternTextMapping(_0), input2]);
    PatternBase = (input) => If(If(PatternBigInt(input), ([_0, input2]) => [_0, input2], () => If(PatternString(input), ([_0, input2]) => [_0, input2], () => If(PatternNumber(input), ([_0, input2]) => [_0, input2], () => If(PatternInteger(input), ([_0, input2]) => [_0, input2], () => If(PatternNever(input), ([_0, input2]) => [_0, input2], () => If(PatternGroup(input), ([_0, input2]) => [_0, input2], () => If(PatternText(input), ([_0, input2]) => [_0, input2], () => []))))))), ([_0, input2]) => [PatternBaseMapping(_0), input2]);
    PatternGroup = (input) => If(If(Const("(", input), ([_0, input2]) => If(PatternBody(input2), ([_1, input3]) => If(Const(")", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [PatternGroupMapping(_0), input2]);
    PatternUnion = (input) => If(If(If(PatternTerm(input), ([_0, input2]) => If(Const("|", input2), ([_1, input3]) => If(PatternUnion(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If(If(PatternTerm(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => []))), ([_0, input2]) => [PatternUnionMapping(_0), input2]);
    PatternTerm = (input) => If(If(PatternBase(input), ([_0, input2]) => If(PatternBody(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [PatternTermMapping(_0), input2]);
    PatternBody = (input) => If(If(PatternUnion(input), ([_0, input2]) => [_0, input2], () => If(PatternTerm(input), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [PatternBodyMapping(_0), input2]);
    Pattern = (input) => If(If(Const("^", input), ([_0, input2]) => If(PatternBody(input2), ([_1, input3]) => If(Const("$", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [PatternMapping(_0), input2]);
    InterfaceDeclarationHeritageList_0 = (input, result = []) => If(If(Const(",", input), ([_0, input2]) => If(Type(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => InterfaceDeclarationHeritageList_0(input2, [...result, _0]), () => [result, input]);
    InterfaceDeclarationHeritageList = (input) => If(If(If(Type(input), ([_0, input2]) => If(InterfaceDeclarationHeritageList_0(input2), ([_1, input3]) => If(If(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [InterfaceDeclarationHeritageListMapping(_0), input2]);
    InterfaceDeclarationHeritage = (input) => If(If(If(Const("extends", input), ([_0, input2]) => If(InterfaceDeclarationHeritageList(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [InterfaceDeclarationHeritageMapping(_0), input2]);
    InterfaceDeclarationGeneric = (input) => If(If(Const("interface", input), ([_0, input2]) => If(Ident(input2), ([_1, input3]) => If(GenericParameters(input3), ([_2, input4]) => If(InterfaceDeclarationHeritage(input4), ([_3, input5]) => If(Properties(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [InterfaceDeclarationGenericMapping(_0), input2]);
    InterfaceDeclaration = (input) => If(If(Const("interface", input), ([_0, input2]) => If(Ident(input2), ([_1, input3]) => If(InterfaceDeclarationHeritage(input3), ([_2, input4]) => If(Properties(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [InterfaceDeclarationMapping(_0), input2]);
    TypeAliasDeclarationGeneric = (input) => If(If(Const("type", input), ([_0, input2]) => If(Ident(input2), ([_1, input3]) => If(GenericParameters(input3), ([_2, input4]) => If(Const("=", input4), ([_3, input5]) => If(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [TypeAliasDeclarationGenericMapping(_0), input2]);
    TypeAliasDeclaration = (input) => If(If(Const("type", input), ([_0, input2]) => If(Ident(input2), ([_1, input3]) => If(Const("=", input3), ([_2, input4]) => If(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [TypeAliasDeclarationMapping(_0), input2]);
    ExportKeyword = (input) => If(If(If(Const("export", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ExportKeywordMapping(_0), input2]);
    ModuleDeclarationDelimiter = (input) => If(If(If(Const(";", input), ([_0, input2]) => If(Const("\n", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If(If(Const(";", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If(If(Const("\n", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => []))), ([_0, input2]) => [ModuleDeclarationDelimiterMapping(_0), input2]);
    ModuleDeclarationList_0 = (input, result = []) => If(If(ModuleDeclarationDelimiter(input), ([_0, input2]) => If(ModuleDeclaration(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => ModuleDeclarationList_0(input2, [...result, _0]), () => [result, input]);
    ModuleDeclarationList = (input) => If(If(If(ModuleDeclaration(input), ([_0, input2]) => If(ModuleDeclarationList_0(input2), ([_1, input3]) => If(If(ModuleDeclarationDelimiter(input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ModuleDeclarationListMapping(_0), input2]);
    ModuleDeclaration = (input) => If(If(ExportKeyword(input), ([_0, input2]) => If(If(InterfaceDeclarationGeneric(input2), ([_02, input3]) => [_02, input3], () => If(InterfaceDeclaration(input2), ([_02, input3]) => [_02, input3], () => If(TypeAliasDeclarationGeneric(input2), ([_02, input3]) => [_02, input3], () => If(TypeAliasDeclaration(input2), ([_02, input3]) => [_02, input3], () => [])))), ([_1, input3]) => If(OptionalSemiColon(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [ModuleDeclarationMapping(_0), input2]);
    Module = (input) => If(If(ModuleDeclaration(input), ([_0, input2]) => If(ModuleDeclarationList(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ModuleMapping(_0), input2]);
    Script = (input) => If(If(Module(input), ([_0, input2]) => [_0, input2], () => If(GenericType(input), ([_0, input2]) => [_0, input2], () => If(Type(input), ([_0, input2]) => [_0, input2], () => []))), ([_0, input2]) => [ScriptMapping(_0), input2]);
  }
});

// node_modules/typebox/build/type/engine/patterns/template.mjs
function ParseTemplateIntoTypes(template) {
  const parsed = TemplateLiteralTypes(`\`${template}\``);
  const result = guard_exports.IsEqual(parsed.length, 2) ? parsed[0] : Unreachable();
  return result;
}
var init_template = __esm({
  "node_modules/typebox/build/type/engine/patterns/template.mjs"() {
    init_unreachable2();
    init_guard2();
    init_parser();
  }
});

// node_modules/typebox/build/type/engine/template_literal/encode.mjs
function JoinString(input) {
  return input.join("|");
}
function UnwrapTemplateLiteralPattern(pattern) {
  return pattern.slice(1, pattern.length - 1);
}
function EncodeLiteral(value, right, pattern) {
  return EncodeTypes(right, `${pattern}${value}`);
}
function EncodeBigInt(right, pattern) {
  return EncodeTypes(right, `${pattern}${BigIntPattern}`);
}
function EncodeInteger(right, pattern) {
  return EncodeTypes(right, `${pattern}${IntegerPattern}`);
}
function EncodeNumber(right, pattern) {
  return EncodeTypes(right, `${pattern}${NumberPattern}`);
}
function EncodeBoolean(right, pattern) {
  return EncodeType(Union([Literal("false"), Literal("true")]), right, pattern);
}
function EncodeString(right, pattern) {
  return EncodeTypes(right, `${pattern}${StringPattern}`);
}
function EncodeTemplateLiteral(templatePattern, right, pattern) {
  return EncodeTypes(right, `${pattern}${UnwrapTemplateLiteralPattern(templatePattern)}`);
}
function EncodeTemplateLiteralDeferred(types, right, pattern) {
  const templateLiteral = TemplateLiteralAction(types, {});
  const result = EncodeType(templateLiteral, right, pattern);
  return result;
}
function EncodeEnum(values, right, pattern) {
  const evaluated = EvaluateEnum(values);
  return EncodeType(evaluated, right, pattern);
}
function EncodeUnion(types, right, pattern, result = []) {
  return guard_exports.ShiftLeft(types, (head, tail) => EncodeUnion(tail, right, pattern, [...result, EncodeType(head, [], "")]), () => EncodeTypes(right, `${pattern}(${JoinString(result)})`));
}
function EncodeType(type, right, pattern) {
  return IsEnum(type) ? EncodeEnum(type.enum, right, pattern) : IsInteger2(type) ? EncodeInteger(right, pattern) : IsLiteral(type) ? EncodeLiteral(type.const, right, pattern) : IsBigInt2(type) ? EncodeBigInt(right, pattern) : IsBoolean3(type) ? EncodeBoolean(right, pattern) : IsNumber3(type) ? EncodeNumber(right, pattern) : IsString3(type) ? EncodeString(right, pattern) : IsTemplateLiteral(type) ? EncodeTemplateLiteral(type.pattern, right, pattern) : IsTemplateLiteralDeferred(type) ? EncodeTemplateLiteralDeferred(type.parameters[0], right, pattern) : IsUnion(type) ? EncodeUnion(type.anyOf, right, pattern) : NeverPattern;
}
function EncodeTypes(types, pattern) {
  return guard_exports.ShiftLeft(types, (left, right) => EncodeType(left, right, pattern), () => pattern);
}
function EncodePattern(types) {
  const encoded = EncodeTypes(types, "");
  const result = `^${encoded}$`;
  return result;
}
function TemplateLiteralEncode(types) {
  const pattern = EncodePattern(types);
  const result = TemplateLiteralCreate(pattern);
  return result;
}
var init_encode = __esm({
  "node_modules/typebox/build/type/engine/template_literal/encode.mjs"() {
    init_guard2();
    init_enum();
    init_literal();
    init_union();
    init_template_literal();
    init_bigint();
    init_string2();
    init_number();
    init_integer();
    init_boolean();
    init_never();
    init_create2();
    init_evaluate2();
    init_instantiate2();
  }
});

// node_modules/typebox/build/type/engine/template_literal/instantiate.mjs
function TemplateLiteralAction(types, options) {
  const result = CanInstantiate(types) ? memory_exports.Update(TemplateLiteralEncode(types), {}, options) : TemplateLiteralDeferred(types, options);
  return result;
}
function TemplateLiteralInstantiate(context, state, types, options) {
  const instantiatedTypes = InstantiateTypes(context, state, types);
  return TemplateLiteralAction(instantiatedTypes, options);
}
var init_instantiate2 = __esm({
  "node_modules/typebox/build/type/engine/template_literal/instantiate.mjs"() {
    init_memory2();
    init_template_literal();
    init_encode();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/types/template_literal.mjs
function TemplateLiteralDeferred(types, options = {}) {
  return Deferred("TemplateLiteral", [types], options);
}
function IsTemplateLiteralDeferred(value) {
  return IsSchema(value) && guard_exports.HasPropertyKey(value, "action") && guard_exports.IsEqual(value.action, "TemplateLiteral");
}
function TemplateLiteralFromTypes(types) {
  return TemplateLiteralAction(types, {});
}
function TemplateLiteralFromString(template) {
  const types = ParseTemplateIntoTypes(template);
  return TemplateLiteralFromTypes(types);
}
function TemplateLiteral2(input, options = {}) {
  const type = guard_exports.IsString(input) ? TemplateLiteralFromString(input) : TemplateLiteralFromTypes(input);
  return memory_exports.Update(type, {}, options);
}
function IsTemplateLiteral(value) {
  return IsKind(value, "TemplateLiteral");
}
var init_template_literal = __esm({
  "node_modules/typebox/build/type/types/template_literal.mjs"() {
    init_system();
    init_guard2();
    init_schema();
    init_deferred();
    init_template();
    init_instantiate2();
  }
});

// node_modules/typebox/build/type/extends/result.mjs
var result_exports = {};
__export(result_exports, {
  ExtendsFalse: () => ExtendsFalse,
  ExtendsTrue: () => ExtendsTrue,
  ExtendsUnion: () => ExtendsUnion,
  IsExtendsFalse: () => IsExtendsFalse,
  IsExtendsTrue: () => IsExtendsTrue,
  IsExtendsTrueLike: () => IsExtendsTrueLike,
  IsExtendsUnion: () => IsExtendsUnion,
  Match: () => Match3
});
function ExtendsUnion(inferred) {
  return memory_exports.Create({ ["~kind"]: "ExtendsUnion" }, { inferred });
}
function IsExtendsUnion(value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.HasPropertyKey(value, "inferred") && guard_exports.IsEqual(value["~kind"], "ExtendsUnion") && guard_exports.IsObject(value.inferred);
}
function ExtendsTrue(inferred) {
  return memory_exports.Create({ ["~kind"]: "ExtendsTrue" }, { inferred });
}
function IsExtendsTrue(value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.HasPropertyKey(value, "inferred") && guard_exports.IsEqual(value["~kind"], "ExtendsTrue") && guard_exports.IsObject(value.inferred);
}
function ExtendsFalse() {
  return memory_exports.Create({ ["~kind"]: "ExtendsFalse" }, {});
}
function IsExtendsFalse(value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.IsEqual(value["~kind"], "ExtendsFalse");
}
function IsExtendsTrueLike(value) {
  return IsExtendsUnion(value) || IsExtendsTrue(value);
}
function Match3(result, true_, false_) {
  return IsExtendsTrueLike(result) ? true_(result.inferred) : false_();
}
var init_result = __esm({
  "node_modules/typebox/build/type/extends/result.mjs"() {
    init_guard2();
    init_memory2();
  }
});

// node_modules/typebox/build/type/extends/extends_right.mjs
function ExtendsRightInfer(inferred, name, left, right) {
  return Match3(ExtendsLeft(inferred, left, right), (checkInferred) => ExtendsTrue(memory_exports.Assign(memory_exports.Assign(inferred, checkInferred), { [name]: left })), () => ExtendsFalse());
}
function ExtendsRightAny(inferred, _left) {
  return ExtendsTrue(inferred);
}
function ExtendsRightDependent(inferred, left, if_, then_, else_) {
  return Match3(ExtendsLeft(inferred, left, if_), (inferred2) => Match3(ExtendsLeft(inferred2, left, then_), (inferred3) => ExtendsTrue(inferred3), () => ExtendsFalse()), () => Match3(ExtendsLeft(inferred, left, else_), (inferred2) => ExtendsTrue(inferred2), () => ExtendsFalse()));
}
function ExtendsRightEnum(inferred, left, right) {
  const evaluated = EvaluateEnum(right);
  return ExtendsLeft(inferred, left, evaluated);
}
function ExtendsRightIntersect(inferred, left, right) {
  return guard_exports.ShiftLeft(right, (head, tail) => Match3(ExtendsLeft(inferred, left, head), (inferred2) => ExtendsRightIntersect(inferred2, left, tail), () => ExtendsFalse()), () => ExtendsTrue(inferred));
}
function ExtendsRightTemplateLiteral(inferred, left, right) {
  const evaluated = EvaluateTemplateLiteral(right);
  return ExtendsLeft(inferred, left, evaluated);
}
function ExtendsRightUnion(inferred, left, right) {
  return guard_exports.ShiftLeft(right, (head, tail) => Match3(ExtendsLeft(inferred, left, head), (inferred2) => ExtendsTrue(inferred2), () => ExtendsRightUnion(inferred, left, tail)), () => ExtendsFalse());
}
function ExtendsRight(inferred, left, right) {
  return IsAny(right) ? ExtendsRightAny(inferred, left) : IsDependent(right) ? ExtendsRightDependent(inferred, left, right.if, right.then, right.else) : IsEnum(right) ? ExtendsRightEnum(inferred, left, right.enum) : IsInfer(right) ? ExtendsRightInfer(inferred, right.name, left, right.extends) : IsIntersect(right) ? ExtendsRightIntersect(inferred, left, right.allOf) : IsTemplateLiteral(right) ? ExtendsRightTemplateLiteral(inferred, left, right.pattern) : IsUnion(right) ? ExtendsRightUnion(inferred, left, right.anyOf) : IsUnknown(right) ? ExtendsTrue(inferred) : ExtendsFalse();
}
var init_extends_right = __esm({
  "node_modules/typebox/build/type/extends/extends_right.mjs"() {
    init_guard2();
    init_memory2();
    init_any();
    init_dependent();
    init_enum();
    init_infer();
    init_intersect();
    init_template_literal();
    init_union();
    init_unknown();
    init_extends_left();
    init_result();
    init_evaluate2();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/extends/any.mjs
function ExtendsAny(inferred, left, right) {
  return IsInfer(right) ? ExtendsRight(inferred, left, right) : IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : ExtendsUnion(inferred);
}
var init_any2 = __esm({
  "node_modules/typebox/build/type/extends/any.mjs"() {
    init_infer();
    init_any();
    init_unknown();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/array.mjs
function ExtendsImmutable(left, right) {
  const isImmutableLeft = IsImmutable(left);
  const isImmutableRight = IsImmutable(right);
  return isImmutableLeft && isImmutableRight ? true : !isImmutableLeft && isImmutableRight ? true : isImmutableLeft && !isImmutableRight ? false : true;
}
function ExtendsArray(inferred, arrayLeft, left, right) {
  return IsArray2(right) ? ExtendsImmutable(arrayLeft, right) ? ExtendsLeft(inferred, left, right.items) : ExtendsFalse() : ExtendsRight(inferred, arrayLeft, right);
}
var init_array2 = __esm({
  "node_modules/typebox/build/type/extends/array.mjs"() {
    init_array();
    init_immutable();
    init_extends_right();
    init_extends_left();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/bigint.mjs
function ExtendsBigInt(inferred, left, right) {
  return IsBigInt2(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}
var init_bigint3 = __esm({
  "node_modules/typebox/build/type/extends/bigint.mjs"() {
    init_bigint();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/boolean.mjs
function ExtendsBoolean(inferred, left, right) {
  return IsBoolean3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}
var init_boolean2 = __esm({
  "node_modules/typebox/build/type/extends/boolean.mjs"() {
    init_boolean();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/parameters.mjs
function ParameterCompare(inferred, left, leftRest, right, rightRest) {
  const checkLeft = IsInfer(right) ? left : right;
  const checkRight = IsInfer(right) ? right : left;
  const isLeftOptional = IsOptional(left);
  const isRightOptional = IsOptional(right);
  return !isLeftOptional && isRightOptional ? ExtendsFalse() : Match3(ExtendsLeft(inferred, checkLeft, checkRight), (inferred2) => ExtendsParameters(inferred2, leftRest, rightRest), () => ExtendsFalse());
}
function ParameterRight(inferred, left, leftRest, rightRest) {
  return guard_exports.ShiftLeft(rightRest, (head, tail) => ParameterCompare(inferred, left, leftRest, head, tail), () => IsOptional(left) ? ExtendsTrue(inferred) : ExtendsFalse());
}
function ParametersLeft(inferred, left, rightRest) {
  return guard_exports.ShiftLeft(left, (head, tail) => ParameterRight(inferred, head, tail, rightRest), () => ExtendsTrue(inferred));
}
function ExtendsParameters(inferred, left, right) {
  return ParametersLeft(inferred, left, right);
}
var init_parameters = __esm({
  "node_modules/typebox/build/type/extends/parameters.mjs"() {
    init_guard2();
    init_infer();
    init_optional();
    init_extends_left();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/return_type.mjs
function ExtendsReturnType(inferred, left, right) {
  return IsVoid(right) ? ExtendsTrue(inferred) : ExtendsLeft(inferred, left, right);
}
var init_return_type = __esm({
  "node_modules/typebox/build/type/extends/return_type.mjs"() {
    init_void();
    init_extends_left();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/constructor.mjs
function ExtendsConstructor(inferred, parameters, returnType, right) {
  return IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : IsConstructor2(right) ? Match3(ExtendsParameters(inferred, parameters, right["parameters"]), (inferred2) => ExtendsReturnType(inferred2, returnType, right["instanceType"]), () => ExtendsFalse()) : ExtendsFalse();
}
var init_constructor2 = __esm({
  "node_modules/typebox/build/type/extends/constructor.mjs"() {
    init_any();
    init_constructor();
    init_unknown();
    init_result();
    init_parameters();
    init_return_type();
  }
});

// node_modules/typebox/build/type/extends/dependent.mjs
function ExtendsDependent(inferred, if_, then_, else_, right) {
  return Match3(ExtendsLeft(inferred, if_, right), () => ExtendsLeft(inferred, then_, right), () => ExtendsLeft(inferred, else_, right));
}
var init_dependent2 = __esm({
  "node_modules/typebox/build/type/extends/dependent.mjs"() {
    init_extends_left();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/enum.mjs
function ExtendsEnum(inferred, left, right) {
  const evaluated = EvaluateEnum(left);
  return ExtendsLeft(inferred, evaluated, right);
}
var init_enum2 = __esm({
  "node_modules/typebox/build/type/extends/enum.mjs"() {
    init_extends_left();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/extends/function.mjs
function ExtendsFunction(inferred, parameters, returnType, right) {
  return IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : IsFunction2(right) ? Match3(ExtendsParameters(inferred, parameters, right["parameters"]), (inferred2) => ExtendsReturnType(inferred2, returnType, right["returnType"]), () => ExtendsFalse()) : ExtendsFalse();
}
var init_function2 = __esm({
  "node_modules/typebox/build/type/extends/function.mjs"() {
    init_any();
    init_function();
    init_unknown();
    init_result();
    init_parameters();
    init_return_type();
  }
});

// node_modules/typebox/build/type/extends/integer.mjs
function ExtendsInteger(inferred, left, right) {
  return IsInteger2(right) ? ExtendsTrue(inferred) : IsNumber3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}
var init_integer3 = __esm({
  "node_modules/typebox/build/type/extends/integer.mjs"() {
    init_integer();
    init_number();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/intersect.mjs
function ExtendsIntersect(inferred, left, right) {
  const evaluated = EvaluateIntersect(left);
  return ExtendsLeft(inferred, evaluated, right);
}
var init_intersect2 = __esm({
  "node_modules/typebox/build/type/extends/intersect.mjs"() {
    init_extends_left();
    init_evaluate3();
  }
});

// node_modules/typebox/build/type/extends/literal.mjs
function ExtendsLiteralValue(inferred, left, right) {
  return left === right ? ExtendsTrue(inferred) : ExtendsFalse();
}
function ExtendsLiteralBigInt(inferred, left, right) {
  return IsLiteral(right) ? ExtendsLiteralValue(inferred, left, right.const) : IsBigInt2(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, Literal(left), right);
}
function ExtendsLiteralBoolean(inferred, left, right) {
  return IsLiteral(right) ? ExtendsLiteralValue(inferred, left, right.const) : IsBoolean3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, Literal(left), right);
}
function ExtendsLiteralNumber(inferred, left, right) {
  return IsLiteral(right) ? ExtendsLiteralValue(inferred, left, right.const) : IsNumber3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, Literal(left), right);
}
function ExtendsLiteralString(inferred, left, right) {
  return IsLiteral(right) ? ExtendsLiteralValue(inferred, left, right.const) : IsString3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, Literal(left), right);
}
function ExtendsLiteral(inferred, left, right) {
  return guard_exports.IsBigInt(left.const) ? ExtendsLiteralBigInt(inferred, left.const, right) : guard_exports.IsBoolean(left.const) ? ExtendsLiteralBoolean(inferred, left.const, right) : guard_exports.IsNumber(left.const) ? ExtendsLiteralNumber(inferred, left.const, right) : guard_exports.IsString(left.const) ? ExtendsLiteralString(inferred, left.const, right) : Unreachable();
}
var init_literal2 = __esm({
  "node_modules/typebox/build/type/extends/literal.mjs"() {
    init_guard2();
    init_unreachable();
    init_literal();
    init_bigint();
    init_boolean();
    init_number();
    init_string2();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/never.mjs
function ExtendsNever(inferred, left, right) {
  return IsInfer(right) ? ExtendsRight(inferred, left, right) : ExtendsTrue(inferred);
}
var init_never2 = __esm({
  "node_modules/typebox/build/type/extends/never.mjs"() {
    init_infer();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/null.mjs
function ExtendsNull(inferred, left, right) {
  return IsNull2(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}
var init_null2 = __esm({
  "node_modules/typebox/build/type/extends/null.mjs"() {
    init_null();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/number.mjs
function ExtendsNumber(inferred, left, right) {
  return IsNumber3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}
var init_number3 = __esm({
  "node_modules/typebox/build/type/extends/number.mjs"() {
    init_number();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/object.mjs
function ExtendsPropertyOptional(inferred, left, right) {
  return IsOptional(left) ? IsOptional(right) ? ExtendsTrue(inferred) : ExtendsFalse() : ExtendsTrue(inferred);
}
function ExtendsProperty(inferred, left, right) {
  return (
    // Right TInfer<TNever> is TExtendsFalse
    IsInfer(right) && IsNever(right.extends) ? ExtendsFalse() : Match3(ExtendsLeft(inferred, left, right), (inferred2) => ExtendsPropertyOptional(inferred2, left, right), () => ExtendsFalse())
  );
}
function ExtractInferredProperties(keys, properties) {
  return keys.reduce((result, key) => {
    return key in properties ? IsExtendsTrueLike(properties[key]) ? { ...result, ...properties[key].inferred } : Unreachable() : Unreachable();
  }, {});
}
function ExtendsPropertiesComparer(inferred, left, right) {
  const properties = {};
  for (const rightKey of guard_exports.Keys(right)) {
    properties[rightKey] = rightKey in left ? ExtendsProperty({}, left[rightKey], right[rightKey]) : IsOptional(right[rightKey]) ? IsInfer(right[rightKey]) ? ExtendsTrue(memory_exports.Assign(inferred, { [right[rightKey].name]: right[rightKey].extends })) : ExtendsTrue(inferred) : ExtendsFalse();
  }
  const checked = guard_exports.Values(properties).every((result) => IsExtendsTrueLike(result));
  const extracted = checked ? ExtractInferredProperties(guard_exports.Keys(properties), properties) : {};
  return checked ? ExtendsTrue(extracted) : ExtendsFalse();
}
function ExtendsProperties(inferred, left, right) {
  const compared = ExtendsPropertiesComparer(inferred, left, right);
  return IsExtendsTrueLike(compared) ? ExtendsTrue(memory_exports.Assign(inferred, compared.inferred)) : ExtendsFalse();
}
function ExtendsObjectToObject(inferred, left, right) {
  return ExtendsProperties(inferred, left, right);
}
function RecordMergeInferred(left, right) {
  return guard_exports.Keys(right).reduce((result, key) => {
    return {
      ...result,
      [key]: guard_exports.HasPropertyKey(left, key) ? IsUnion(result[key]) ? Union([...result[key].anyOf, right[key]]) : Union([left[key], right[key]]) : right[key]
    };
  }, left);
}
function ExtendsRecordComparer(properties, keys, type, result) {
  return guard_exports.ShiftLeft(keys, (left, right) => Match3(ExtendsLeft({}, properties[left], type), (inferred) => ExtendsRecordComparer(properties, right, type, RecordMergeInferred(result, inferred)), () => ExtendsFalse()), () => ExtendsTrue(result));
}
function ExtendsObjectToRecord(inferred, properties, _pattern, value) {
  const keys = guard_exports.Keys(properties);
  const result = ExtendsRecordComparer(properties, keys, value, inferred);
  return result;
}
function ExtendsObject(inferred, left, right) {
  return IsRecord(right) ? ExtendsObjectToRecord(inferred, left, RecordPattern(right), RecordValue(right)) : IsObject2(right) ? ExtendsObjectToObject(inferred, left, right.properties) : ExtendsRight(inferred, _Object_(left), right);
}
var init_object2 = __esm({
  "node_modules/typebox/build/type/extends/object.mjs"() {
    init_unreachable2();
    init_memory2();
    init_guard2();
    init_optional();
    init_infer();
    init_never();
    init_object();
    init_record();
    init_union();
    init_extends_left();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/record.mjs
function FromObject2(inferred, properties) {
  return guard_exports.IsEqual(guard_exports.Keys(properties).length, 0) ? ExtendsTrue(inferred) : ExtendsFalse();
}
function FromRecord(inferred, _leftKey, leftValue, _rightKey, rightValue) {
  return ExtendsLeft(inferred, leftValue, rightValue);
}
function ExtendsRecord(inferred, leftPattern, leftValue, right) {
  return IsRecord(right) ? FromRecord(inferred, RecordPatternToType(leftPattern), leftValue, RecordPatternToType(RecordPattern(right)), RecordValue(right)) : IsObject2(right) ? FromObject2(inferred, right.properties) : IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : ExtendsFalse();
}
var init_record2 = __esm({
  "node_modules/typebox/build/type/extends/record.mjs"() {
    init_guard2();
    init_any();
    init_unknown();
    init_object();
    init_record();
    init_extends_left();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/string.mjs
function ExtendsString(inferred, left, right) {
  return IsString3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}
var init_string4 = __esm({
  "node_modules/typebox/build/type/extends/string.mjs"() {
    init_string2();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/symbol.mjs
function ExtendsSymbol(inferred, left, right) {
  return IsSymbol2(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}
var init_symbol2 = __esm({
  "node_modules/typebox/build/type/extends/symbol.mjs"() {
    init_symbol();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/template_literal.mjs
function ExtendsTemplateLiteral(inferred, left, right) {
  const evaluated = EvaluateTemplateLiteral(left);
  return ExtendsLeft(inferred, evaluated, right);
}
var init_template_literal2 = __esm({
  "node_modules/typebox/build/type/extends/template_literal.mjs"() {
    init_extends_left();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/extends/inference.mjs
function Inferrable(name, type) {
  return memory_exports.Create({ "~kind": "Inferrable" }, { name, type }, {});
}
function IsInferable(value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.HasPropertyKey(value, "name") && guard_exports.HasPropertyKey(value, "type") && guard_exports.IsEqual(value["~kind"], "Inferrable") && guard_exports.IsString(value.name) && guard_exports.IsObject(value.type);
}
function TryRestInferable(type) {
  return IsRest(type) ? IsInfer(type.items) ? IsArray2(type.items.extends) ? Inferrable(type.items.name, type.items.extends.items) : IsUnknown(type.items.extends) ? Inferrable(type.items.name, type.items.extends) : void 0 : Unreachable() : void 0;
}
function TryInferable(type) {
  return IsInfer(type) ? Inferrable(type.name, type.extends) : void 0;
}
function TryInferResults(rest, right, result = []) {
  return guard_exports.ShiftLeft(rest, (head, tail) => Match3(ExtendsLeft({}, head, right), () => TryInferResults(tail, right, [...result, head]), () => void 0), () => result);
}
function InferTupleResult(inferred, name, left, right) {
  const results = TryInferResults(left, right);
  return guard_exports.IsArray(results) ? ExtendsTrue(memory_exports.Assign(inferred, { [name]: Tuple(results) })) : ExtendsFalse();
}
function InferUnionResult(inferred, name, left, right) {
  const results = TryInferResults(left, right);
  return guard_exports.IsArray(results) ? ExtendsTrue(memory_exports.Assign(inferred, { [name]: Union(results) })) : ExtendsFalse();
}
var init_inference = __esm({
  "node_modules/typebox/build/type/extends/inference.mjs"() {
    init_unreachable2();
    init_memory2();
    init_guard2();
    init_array();
    init_unknown();
    init_tuple();
    init_extends_left();
    init_union();
    init_infer();
    init_rest();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/tuple.mjs
function Reverse(types) {
  return [...types].reverse();
}
function ApplyReverse(types, reversed) {
  return reversed ? Reverse(types) : types;
}
function Reversed(types) {
  const first = types.length > 0 ? types[0] : void 0;
  const inferrable = IsSchema(first) ? TryRestInferable(first) : void 0;
  return IsSchema(inferrable);
}
function ElementsCompare(inferred, reversed, left, leftRest, right, rightRest) {
  return Match3(ExtendsLeft(inferred, left, right), (checkInferred) => Elements(checkInferred, reversed, leftRest, rightRest), () => ExtendsFalse());
}
function ElementsLeft(inferred, reversed, leftRest, right, rightRest) {
  const inferable = TryRestInferable(right);
  return (
    // Rest Inferrable Right Means we delegate to TInferTupleResult to Generate a Result
    IsInferable(inferable) ? InferTupleResult(inferred, inferable["name"], ApplyReverse(leftRest, reversed), inferable["type"]) : guard_exports.ShiftLeft(leftRest, (head, tail) => ElementsCompare(inferred, reversed, head, tail, right, rightRest), () => ExtendsFalse())
  );
}
function ElementsRight(inferred, reversed, leftRest, rightRest) {
  return guard_exports.ShiftLeft(rightRest, (head, tail) => ElementsLeft(inferred, reversed, leftRest, head, tail), () => guard_exports.IsEqual(leftRest.length, 0) ? ExtendsTrue(inferred) : ExtendsFalse());
}
function Elements(inferred, reversed, leftRest, rightRest) {
  return ElementsRight(inferred, reversed, leftRest, rightRest);
}
function ExtendsTupleToTuple(inferred, left, right) {
  const instantiatedRight = InstantiateElements(inferred, State([], []), right);
  const reversed = Reversed(instantiatedRight);
  return Elements(inferred, reversed, ApplyReverse(left, reversed), ApplyReverse(instantiatedRight, reversed));
}
function ExtendsTupleToArray(inferred, left, right) {
  const inferrable = TryInferable(right);
  return IsInferable(inferrable) ? InferUnionResult(inferred, inferrable["name"], left, inferrable["type"]) : guard_exports.ShiftLeft(left, (head, tail) => Match3(ExtendsLeft(inferred, head, right), (inferred2) => ExtendsTupleToArray(inferred2, tail, right), () => ExtendsFalse()), () => ExtendsTrue(inferred));
}
function ExtendsTuple(inferred, left, right) {
  const instantiatedLeft = InstantiateElements(inferred, State([], []), left);
  return IsTuple(right) ? ExtendsTupleToTuple(inferred, instantiatedLeft, right.items) : IsArray2(right) ? ExtendsTupleToArray(inferred, instantiatedLeft, right.items) : ExtendsRight(inferred, Tuple(instantiatedLeft), right);
}
var init_tuple2 = __esm({
  "node_modules/typebox/build/type/extends/tuple.mjs"() {
    init_guard2();
    init_schema();
    init_array();
    init_tuple();
    init_extends_left();
    init_extends_right();
    init_result();
    init_instantiate27();
    init_instantiate27();
    init_inference();
  }
});

// node_modules/typebox/build/type/extends/undefined.mjs
function ExtendsUndefined(inferred, left, right) {
  return IsVoid(right) ? ExtendsTrue(inferred) : IsUndefined2(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}
var init_undefined2 = __esm({
  "node_modules/typebox/build/type/extends/undefined.mjs"() {
    init_undefined();
    init_void();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/union.mjs
function ExtendsUnionSome(inferred, type, unionTypes) {
  return guard_exports.ShiftLeft(unionTypes, (head, tail) => Match3(ExtendsLeft(inferred, type, head), (inferred2) => ExtendsTrue(inferred2), () => ExtendsUnionSome(inferred, type, tail)), () => ExtendsFalse());
}
function ExtendsUnionLeft(inferred, left, right) {
  return guard_exports.ShiftLeft(left, (head, tail) => Match3(ExtendsUnionSome(inferred, head, right), (inferred2) => ExtendsUnionLeft(inferred2, tail, right), () => ExtendsFalse()), () => ExtendsTrue(inferred));
}
function ExtendsUnion2(inferred, left, right) {
  const inferrable = TryInferable(right);
  return IsInferable(inferrable) ? InferUnionResult(inferred, inferrable.name, left, inferrable.type) : IsUnion(right) ? ExtendsUnionLeft(inferred, left, right.anyOf) : ExtendsUnionLeft(inferred, left, [right]);
}
var init_union2 = __esm({
  "node_modules/typebox/build/type/extends/union.mjs"() {
    init_guard2();
    init_union();
    init_extends_left();
    init_result();
    init_inference();
  }
});

// node_modules/typebox/build/type/extends/unknown.mjs
function ExtendsUnknown(inferred, left, right) {
  return IsInfer(right) ? ExtendsRight(inferred, left, right) : IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : ExtendsFalse();
}
var init_unknown2 = __esm({
  "node_modules/typebox/build/type/extends/unknown.mjs"() {
    init_any();
    init_unknown();
    init_infer();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/void.mjs
function ExtendsVoid(inferred, left, right) {
  return IsVoid(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}
var init_void2 = __esm({
  "node_modules/typebox/build/type/extends/void.mjs"() {
    init_void();
    init_extends_right();
    init_result();
  }
});

// node_modules/typebox/build/type/extends/extends_left.mjs
function ExtendsLeft(inferred, left, right) {
  return IsAny(left) ? ExtendsAny(inferred, left, right) : IsArray2(left) ? ExtendsArray(inferred, left, left.items, right) : IsBigInt2(left) ? ExtendsBigInt(inferred, left, right) : IsBoolean3(left) ? ExtendsBoolean(inferred, left, right) : IsConstructor2(left) ? ExtendsConstructor(inferred, left.parameters, left.instanceType, right) : IsDependent(left) ? ExtendsDependent(inferred, left.if, left.then, left.else, right) : IsEnum(left) ? ExtendsEnum(inferred, left.enum, right) : IsFunction2(left) ? ExtendsFunction(inferred, left.parameters, left.returnType, right) : IsInteger2(left) ? ExtendsInteger(inferred, left, right) : IsIntersect(left) ? ExtendsIntersect(inferred, left.allOf, right) : IsLiteral(left) ? ExtendsLiteral(inferred, left, right) : IsNever(left) ? ExtendsNever(inferred, left, right) : IsNull2(left) ? ExtendsNull(inferred, left, right) : IsNumber3(left) ? ExtendsNumber(inferred, left, right) : IsObject2(left) ? ExtendsObject(inferred, left.properties, right) : IsRecord(left) ? ExtendsRecord(inferred, RecordPattern(left), RecordValue(left), right) : IsString3(left) ? ExtendsString(inferred, left, right) : IsSymbol2(left) ? ExtendsSymbol(inferred, left, right) : IsTemplateLiteral(left) ? ExtendsTemplateLiteral(inferred, left.pattern, right) : IsTuple(left) ? ExtendsTuple(inferred, left.items, right) : IsUndefined2(left) ? ExtendsUndefined(inferred, left, right) : IsUnion(left) ? ExtendsUnion2(inferred, left.anyOf, right) : IsUnknown(left) ? ExtendsUnknown(inferred, left, right) : IsVoid(left) ? ExtendsVoid(inferred, left, right) : ExtendsFalse();
}
var init_extends_left = __esm({
  "node_modules/typebox/build/type/extends/extends_left.mjs"() {
    init_any2();
    init_array2();
    init_bigint3();
    init_boolean2();
    init_constructor2();
    init_dependent2();
    init_enum2();
    init_function2();
    init_integer3();
    init_intersect2();
    init_literal2();
    init_never2();
    init_null2();
    init_number3();
    init_object2();
    init_record2();
    init_string4();
    init_symbol2();
    init_template_literal2();
    init_tuple2();
    init_undefined2();
    init_union2();
    init_unknown2();
    init_void2();
    init_any();
    init_array();
    init_bigint();
    init_boolean();
    init_constructor();
    init_dependent();
    init_enum();
    init_function();
    init_integer();
    init_intersect();
    init_literal();
    init_never();
    init_null();
    init_number();
    init_object();
    init_record();
    init_string2();
    init_symbol();
    init_template_literal();
    init_tuple();
    init_undefined();
    init_unknown();
    init_union();
    init_void();
    init_result();
  }
});

// node_modules/typebox/build/type/engine/interface/instantiate.mjs
function InterfaceOperation(heritage, properties) {
  const result = EvaluateIntersect([...heritage, _Object_(properties)]);
  return result;
}
function InterfaceAction(heritage, properties, options) {
  const result = CanInstantiate(heritage) ? memory_exports.Update(InterfaceOperation(heritage, properties), {}, options) : InterfaceDeferred(heritage, properties, options);
  return result;
}
function InterfaceInstantiate(context, state, heritage, properties, options) {
  const instantiatedHeritage = InstantiateTypes(context, state, heritage);
  const instantiatedProperties = InstantiateProperties(context, state, properties);
  return InterfaceAction(instantiatedHeritage, instantiatedProperties, options);
}
var init_instantiate3 = __esm({
  "node_modules/typebox/build/type/engine/interface/instantiate.mjs"() {
    init_memory2();
    init_object();
    init_evaluate2();
    init_action();
    init_instantiate27();
    init_instantiate27();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/interface.mjs
function InterfaceDeferred(heritage, properties, options = {}) {
  return Deferred("Interface", [heritage, properties], options);
}
function IsInterfaceDeferred(value) {
  return IsSchema(value) && guard_exports.HasPropertyKey(value, "action") && guard_exports.IsEqual(value.action, "Interface");
}
function Interface(heritage, properties, options = {}) {
  return InterfaceAction(heritage, properties, options);
}
var init_interface = __esm({
  "node_modules/typebox/build/type/action/interface.mjs"() {
    init_guard2();
    init_schema();
    init_deferred();
    init_instantiate3();
  }
});

// node_modules/typebox/build/type/engine/cyclic/check.mjs
function FromRef(stack, context, ref) {
  return stack.includes(ref) ? true : FromType3([...stack, ref], context, context[ref]);
}
function FromProperties(stack, context, properties) {
  const types = PropertyValues(properties);
  return FromTypes2(stack, context, types);
}
function FromTypes2(stack, context, types) {
  return guard_exports.ShiftLeft(types, (left, right) => FromType3(stack, context, left) ? true : FromTypes2(stack, context, right), () => false);
}
function FromType3(stack, context, type) {
  return IsRef(type) ? FromRef(stack, context, type.$ref) : IsArray2(type) ? FromType3(stack, context, type.items) : IsConstructor2(type) ? FromTypes2(stack, context, [...type.parameters, type.instanceType]) : IsFunction2(type) ? FromTypes2(stack, context, [...type.parameters, type.returnType]) : IsInterfaceDeferred(type) ? FromProperties(stack, context, type.parameters[1]) : IsIntersect(type) ? FromTypes2(stack, context, type.allOf) : IsObject2(type) ? FromProperties(stack, context, type.properties) : IsUnion(type) ? FromTypes2(stack, context, type.anyOf) : IsTuple(type) ? FromTypes2(stack, context, type.items) : IsRecord(type) ? FromType3(stack, context, RecordValue(type)) : false;
}
function CyclicCheck(stack, context, type) {
  const result = FromType3(stack, context, type);
  return result;
}
var init_check = __esm({
  "node_modules/typebox/build/type/engine/cyclic/check.mjs"() {
    init_guard2();
    init_array();
    init_constructor();
    init_function();
    init_intersect();
    init_object();
    init_properties();
    init_record();
    init_tuple();
    init_union();
    init_ref();
    init_interface();
  }
});

// node_modules/typebox/build/type/engine/cyclic/candidates.mjs
function ResolveCandidateKeys(context, keys) {
  return keys.reduce((result, left) => {
    return CyclicCheck([left], context, context[left]) ? [...result, left] : result;
  }, []);
}
function CyclicCandidates(context) {
  const keys = PropertyKeys(context);
  const result = ResolveCandidateKeys(context, keys);
  return result;
}
var init_candidates = __esm({
  "node_modules/typebox/build/type/engine/cyclic/candidates.mjs"() {
    init_properties();
    init_check();
  }
});

// node_modules/typebox/build/type/engine/cyclic/dependencies.mjs
function FromRef2(context, ref, result) {
  return result.includes(ref) ? result : ref in context ? FromType4(context, context[ref], [...result, ref]) : Unreachable();
}
function FromProperties2(context, properties, result) {
  const types = PropertyValues(properties);
  return FromTypes3(context, types, result);
}
function FromTypes3(context, types, result) {
  return types.reduce((result2, left) => {
    return FromType4(context, left, result2);
  }, result);
}
function FromType4(context, type, result) {
  return IsRef(type) ? FromRef2(context, type.$ref, result) : IsArray2(type) ? FromType4(context, type.items, result) : IsConstructor2(type) ? FromTypes3(context, [...type.parameters, type.instanceType], result) : IsFunction2(type) ? FromTypes3(context, [...type.parameters, type.returnType], result) : IsInterfaceDeferred(type) ? FromProperties2(context, type.parameters[1], result) : IsIntersect(type) ? FromTypes3(context, type.allOf, result) : IsObject2(type) ? FromProperties2(context, type.properties, result) : IsUnion(type) ? FromTypes3(context, type.anyOf, result) : IsTuple(type) ? FromTypes3(context, type.items, result) : IsRecord(type) ? FromType4(context, RecordValue(type), result) : result;
}
function CyclicDependencies(context, key, type) {
  const result = FromType4(context, type, [key]);
  return result;
}
var init_dependencies = __esm({
  "node_modules/typebox/build/type/engine/cyclic/dependencies.mjs"() {
    init_unreachable2();
    init_array();
    init_constructor();
    init_function();
    init_intersect();
    init_object();
    init_properties();
    init_record();
    init_tuple();
    init_union();
    init_ref();
    init_interface();
  }
});

// node_modules/typebox/build/type/engine/cyclic/extends.mjs
function FromRef3(_ref) {
  return Any();
}
function FromProperties3(properties) {
  return guard_exports.Keys(properties).reduce((result, key) => {
    return { ...result, [key]: FromType5(properties[key]) };
  }, {});
}
function FromTypes4(types) {
  return types.reduce((result, left) => {
    return [...result, FromType5(left)];
  }, []);
}
function FromType5(type) {
  return IsRef(type) ? FromRef3(type.$ref) : IsArray2(type) ? _Array_(FromType5(type.items), ArrayOptions(type)) : IsConstructor2(type) ? Constructor(FromTypes4(type.parameters), FromType5(type.instanceType)) : IsFunction2(type) ? _Function_(FromTypes4(type.parameters), FromType5(type.returnType)) : IsIntersect(type) ? Intersect(FromTypes4(type.allOf)) : IsObject2(type) ? _Object_(FromProperties3(type.properties)) : IsRecord(type) ? Record(RecordKey(type), FromType5(RecordValue(type))) : IsUnion(type) ? Union(FromTypes4(type.anyOf)) : IsTuple(type) ? Tuple(FromTypes4(type.items)) : type;
}
function CyclicAnyFromParameters(defs, ref) {
  return ref in defs ? FromType5(defs[ref]) : Unknown();
}
function CyclicExtends(type) {
  return CyclicAnyFromParameters(type.$defs, type.$ref);
}
var init_extends = __esm({
  "node_modules/typebox/build/type/engine/cyclic/extends.mjs"() {
    init_guard2();
    init_any();
    init_array();
    init_constructor();
    init_function();
    init_intersect();
    init_object();
    init_record();
    init_ref();
    init_tuple();
    init_union();
    init_unknown();
  }
});

// node_modules/typebox/build/type/engine/cyclic/instantiate.mjs
function CyclicInterface(context, heritage, properties) {
  const instantiatedHeritage = InstantiateTypes(context, State([], []), heritage);
  const instantiatedProperties = InstantiateProperties({}, State([], []), properties);
  const evaluatedInterface = EvaluateIntersect([...instantiatedHeritage, _Object_(instantiatedProperties)]);
  return evaluatedInterface;
}
function CyclicDefinitions(context, dependencies) {
  const keys = guard_exports.Keys(context).filter((key) => dependencies.includes(key));
  return keys.reduce((result, key) => {
    const type = context[key];
    const instantiatedType = IsInterfaceDeferred(type) ? CyclicInterface(context, type.parameters[0], type.parameters[1]) : type;
    return { ...result, [key]: instantiatedType };
  }, {});
}
function InstantiateCyclic(context, ref, type) {
  const dependencies = CyclicDependencies(context, ref, type);
  const definitions = CyclicDefinitions(context, dependencies);
  const result = Cyclic(definitions, ref);
  return result;
}
var init_instantiate4 = __esm({
  "node_modules/typebox/build/type/engine/cyclic/instantiate.mjs"() {
    init_guard2();
    init_cyclic();
    init_object();
    init_dependencies();
    init_action();
    init_instantiate27();
    init_instantiate27();
    init_instantiate27();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/cyclic/target.mjs
function Resolve(defs, ref) {
  return ref in defs ? IsRef(defs[ref]) ? Resolve(defs, defs[ref].$ref) : defs[ref] : Never();
}
function CyclicTarget(defs, ref) {
  const result = Resolve(defs, ref);
  return result;
}
var init_target = __esm({
  "node_modules/typebox/build/type/engine/cyclic/target.mjs"() {
    init_never();
    init_ref();
  }
});

// node_modules/typebox/build/type/engine/cyclic/index.mjs
var init_cyclic2 = __esm({
  "node_modules/typebox/build/type/engine/cyclic/index.mjs"() {
    init_candidates();
    init_check();
    init_dependencies();
    init_extends();
    init_instantiate4();
    init_target();
  }
});

// node_modules/typebox/build/type/extends/extends.mjs
function Canonical(type) {
  return IsCyclic(type) ? CyclicExtends(type) : IsUnsafe(type) ? Unknown() : type;
}
function Extends(inferred, left, right) {
  const canonicalLeft = Canonical(left);
  const canonicalRight = Canonical(right);
  return ExtendsLeft(inferred, canonicalLeft, canonicalRight);
}
var init_extends2 = __esm({
  "node_modules/typebox/build/type/extends/extends.mjs"() {
    init_cyclic();
    init_unknown();
    init_unsafe();
    init_extends_left();
    init_cyclic2();
  }
});

// node_modules/typebox/build/type/extends/index.mjs
var init_extends3 = __esm({
  "node_modules/typebox/build/type/extends/index.mjs"() {
    init_extends2();
    init_result();
  }
});

// node_modules/typebox/build/type/engine/evaluate/compare.mjs
function Compare(left, right) {
  const extendsCheck = [Extends({}, left, right), Extends({}, right, left)];
  return result_exports.IsExtendsTrueLike(extendsCheck[0]) && result_exports.IsExtendsTrueLike(extendsCheck[1]) ? CompareResultEqual : result_exports.IsExtendsTrueLike(extendsCheck[0]) && result_exports.IsExtendsFalse(extendsCheck[1]) ? CompareResultLeftInside : result_exports.IsExtendsFalse(extendsCheck[0]) && result_exports.IsExtendsTrueLike(extendsCheck[1]) ? CompareResultRightInside : CompareResultDisjoint;
}
var CompareResultEqual, CompareResultDisjoint, CompareResultLeftInside, CompareResultRightInside;
var init_compare = __esm({
  "node_modules/typebox/build/type/engine/evaluate/compare.mjs"() {
    init_extends3();
    CompareResultEqual = 0;
    CompareResultDisjoint = 1;
    CompareResultLeftInside = 2;
    CompareResultRightInside = 3;
  }
});

// node_modules/typebox/build/type/engine/evaluate/broaden.mjs
function BroadenFilter(type, types, result = [], all = types) {
  return guard_exports.ShiftLeft(types, (left, right) => {
    const compare = Compare(type, left);
    return guard_exports.IsEqual(compare, CompareResultLeftInside) || guard_exports.IsEqual(compare, CompareResultEqual) ? all : guard_exports.IsEqual(compare, CompareResultDisjoint) ? BroadenFilter(type, right, [...result, left], all) : BroadenFilter(type, right, result, all);
  }, () => [...result, type]);
}
function BroadenType(type, types, result) {
  const evaluated = EvaluateType(type);
  return IsAny(evaluated) ? [evaluated] : (
    // terminate (always the most broad)
    IsUnknown(evaluated) ? [evaluated] : (
      // terminate (always the most broad)
      IsNever(evaluated) ? BroadenTypes(types, result) : (
        // ignored: never is dropped
        IsObject2(evaluated) ? BroadenTypes(types, [...result, evaluated]) : (
          // objects are always considered (too expensive to compare)
          BroadenTypes(types, BroadenFilter(evaluated, result))
        )
      )
    )
  );
}
function BroadenTypes(types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => BroadenType(left, right, result), () => result);
}
function Broaden(types) {
  const broadened = BroadenTypes(types);
  const flattened = Flatten(broadened);
  return flattened;
}
var init_broaden = __esm({
  "node_modules/typebox/build/type/engine/evaluate/broaden.mjs"() {
    init_guard2();
    init_any();
    init_never();
    init_object();
    init_unknown();
    init_compare();
    init_flatten();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/evaluate/instantiate.mjs
function EvaluateAction(type, options) {
  const result = memory_exports.Update(EvaluateType(type), {}, options);
  return result;
}
function EvaluateInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return EvaluateAction(instantiatedType, options);
}
var init_instantiate5 = __esm({
  "node_modules/typebox/build/type/engine/evaluate/instantiate.mjs"() {
    init_memory2();
    init_instantiate27();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/evaluate/index.mjs
var init_evaluate3 = __esm({
  "node_modules/typebox/build/type/engine/evaluate/index.mjs"() {
    init_broaden();
    init_compare();
    init_composite();
    init_distribute();
    init_evaluate2();
    init_flatten();
    init_instantiate5();
    init_narrow();
  }
});

// node_modules/typebox/build/type/engine/call/distribute_arguments.mjs
function CollectDistributionNames(expression, result = []) {
  return (
    // Conditional
    IsDeferred(expression) && guard_exports.IsEqual(expression.action, "Conditional") ? IsRef(expression.parameters[0]) ? CollectDistributionNames(expression.parameters[2], CollectDistributionNames(expression.parameters[3], [...result, expression.parameters[0]["$ref"]])) : CollectDistributionNames(expression.parameters[2], CollectDistributionNames(expression.parameters[3], result)) : IsDeferred(expression) && guard_exports.IsEqual(expression.action, "Mapped") ? IsDeferred(expression.parameters[1]) && guard_exports.IsEqual(expression.parameters[1].action, "KeyOf") && IsRef(expression.parameters[1].parameters[0]) ? [...result, expression.parameters[1].parameters[0]["$ref"]] : result : result
  );
}
function BuildDistributionArray(parameters, names) {
  return parameters.reduce((result, left) => [...result, names.includes(left.name)], []);
}
function ZipDistributionArray(arguments_, distributionArray, result = []) {
  return guard_exports.ShiftLeft(arguments_, (argumentLeft, argumentRight) => guard_exports.ShiftLeft(distributionArray, (booleanLeft, booleanRight) => ZipDistributionArray(argumentRight, booleanRight, [...result, [booleanLeft, argumentLeft]]), () => result), () => result);
}
function CanonicalArgument(type) {
  return IsTemplateLiteral(type) ? EvaluateTemplateLiteral(type.pattern) : IsEnum(type) ? EvaluateEnum(type.enum) : type;
}
function Expand(type) {
  const canonicalArgument = CanonicalArgument(type);
  return IsUnion(canonicalArgument) ? [...canonicalArgument.anyOf] : [canonicalArgument];
}
function Append(current, type) {
  return current.reduce((result, left) => [...result, [...left, type]], []);
}
function Cross(current, variants) {
  return variants.reduce((result, left) => {
    return [...result, ...Append(current, left)];
  }, []);
}
function Distribute2(zipped) {
  return zipped.reduce((result, left) => {
    return guard_exports.IsEqual(left[0], true) ? Cross(result, Expand(left[1])) : Cross(result, [left[1]]);
  }, [[]]);
}
function DistributeArguments(parameters, arguments_, expression) {
  const distributionNames = CollectDistributionNames(expression);
  const distributionArray = BuildDistributionArray(parameters, distributionNames);
  const zippedArguments = ZipDistributionArray(arguments_, distributionArray);
  return IsDeferred(expression) && guard_exports.IsEqual(expression.action, "Conditional") ? Distribute2(zippedArguments) : IsDeferred(expression) && guard_exports.IsEqual(expression.action, "Mapped") ? Distribute2(zippedArguments) : [arguments_];
}
var init_distribute_arguments = __esm({
  "node_modules/typebox/build/type/engine/call/distribute_arguments.mjs"() {
    init_guard2();
    init_union();
    init_deferred();
    init_enum();
    init_template_literal();
    init_ref();
    init_evaluate2();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/call/resolve_target.mjs
function FromNotResolvable() {
  return ["(not-resolvable)", Never()];
}
function FromNotGeneric() {
  return ["(not-generic)", Never()];
}
function FromGeneric(name, parameters, expression) {
  return [name, Generic(parameters, expression)];
}
function FromRef4(context, ref, arguments_) {
  return ref in context ? FromType6(context, ref, context[ref], arguments_) : FromNotResolvable();
}
function FromType6(context, name, target, arguments_) {
  return IsGeneric(target) ? FromGeneric(name, target.parameters, target.expression) : IsRef(target) ? FromRef4(context, target.$ref, arguments_) : FromNotGeneric();
}
function ResolveTarget(context, target, arguments_) {
  return FromType6(context, "(anonymous)", target, arguments_);
}
var init_resolve_target = __esm({
  "node_modules/typebox/build/type/engine/call/resolve_target.mjs"() {
    init_generic();
    init_ref();
    init_never();
  }
});

// node_modules/typebox/build/type/engine/call/resolve_arguments.mjs
function AssertArgumentExtends(name, type, extends_) {
  if (IsInfer(type) || IsCall(type) || result_exports.IsExtendsTrueLike(Extends({}, type, extends_)))
    return;
  const cause = { parameter: name, expect: extends_, actual: type };
  throw new Error(`Argument for parameter ${name} does not satisfy constraint`, { cause });
}
function BindArgument(context, state, name, extends_, type) {
  const instantiatedArgument = InstantiateType(context, state, type);
  AssertArgumentExtends(name, instantiatedArgument, extends_);
  return memory_exports.Assign(context, { [name]: instantiatedArgument });
}
function BindArguments(context, state, parameterLeft, parameterRight, arguments_) {
  const instantiatedExtends = InstantiateType(context, state, parameterLeft.extends);
  const instantiatedEquals = InstantiateType(context, state, parameterLeft.equals);
  return guard_exports.ShiftLeft(arguments_, (left, right) => BindParameters(BindArgument(context, state, parameterLeft["name"], instantiatedExtends, left), state, parameterRight, right), () => BindParameters(BindArgument(context, state, parameterLeft["name"], instantiatedExtends, instantiatedEquals), state, parameterRight, []));
}
function BindParameters(context, state, parameters, arguments_) {
  return guard_exports.ShiftLeft(parameters, (left, right) => BindArguments(context, state, left, right, arguments_), () => context);
}
function ResolveArgumentsContext(context, state, parameters, arguments_) {
  return BindParameters(context, state, parameters, arguments_);
}
var init_resolve_arguments = __esm({
  "node_modules/typebox/build/type/engine/call/resolve_arguments.mjs"() {
    init_guard2();
    init_memory2();
    init_instantiate27();
    init_extends3();
    init_infer();
    init_call();
  }
});

// node_modules/typebox/build/type/engine/call/instantiate.mjs
function InstantiationAssert() {
  if (guard_exports.IsLessThan(instantiationCount, settings_exports.Get().maxInstantiationCount))
    return;
  throw Error("Type instantiation is excessively deep and possibly infinite");
}
function InstantiationIncrement() {
  InstantiationAssert();
  instantiationCount++;
  instantiationDepth++;
}
function InstantiationDecrement() {
  instantiationDepth--;
  if (guard_exports.IsEqual(instantiationDepth, 0))
    instantiationCount = 0;
}
function Peek(state) {
  const result = guard_exports.IsGreaterThan(state.callstack.length, 0) ? state.callstack[state.callstack.length - 1] : "";
  return result;
}
function IsTailCall(state, name) {
  const result = guard_exports.IsEqual(Peek(state), name);
  return result;
}
function CallDispatch(context, state, target, parameters, expression, arguments_) {
  InstantiationIncrement();
  try {
    const argumentsContext = ResolveArgumentsContext(context, state, parameters, arguments_);
    const returnType = InstantiateType(argumentsContext, State([...state["callstack"], target["$ref"]], state["visited"]), expression);
    return InstantiateType(argumentsContext, State([], []), returnType);
  } finally {
    InstantiationDecrement();
  }
}
function CallDistributed(context, state, target, parameters, expression, distributedArguments) {
  return distributedArguments.reduce((result, arguments_) => {
    const returnType = CallDispatch(context, state, target, parameters, expression, arguments_);
    return [...result, returnType];
  }, []);
}
function CallImmediate(context, state, target, parameters, expression, arguments_) {
  const distributedArguments = DistributeArguments(parameters, arguments_, expression);
  const returnTypes = CallDistributed(context, state, target, parameters, expression, distributedArguments);
  const result = guard_exports.IsEqual(returnTypes.length, 1) ? returnTypes[0] : EvaluateUnion(returnTypes);
  return result;
}
function CallInstantiate(context, state, target, arguments_) {
  const instantiatedArguments = InstantiateTypes(context, state, arguments_);
  const resolved = ResolveTarget(context, target, arguments_);
  const name = resolved[0];
  const type = resolved[1];
  const result = IsGeneric(type) ? IsTailCall(state, name) ? CallConstruct(Ref(name), instantiatedArguments) : CallImmediate(context, state, Ref(name), type.parameters, type.expression, instantiatedArguments) : CallConstruct(target, instantiatedArguments);
  return result;
}
var instantiationDepth, instantiationCount;
var init_instantiate6 = __esm({
  "node_modules/typebox/build/type/engine/call/instantiate.mjs"() {
    init_settings2();
    init_guard2();
    init_call();
    init_ref();
    init_generic();
    init_evaluate3();
    init_instantiate27();
    init_instantiate27();
    init_instantiate27();
    init_distribute_arguments();
    init_resolve_target();
    init_resolve_arguments();
    instantiationDepth = 0;
    instantiationCount = 0;
  }
});

// node_modules/typebox/build/type/types/call.mjs
function CallConstruct(target, arguments_) {
  return memory_exports.Create({ ["~kind"]: "Call" }, { type: "call", target, arguments: arguments_ }, {});
}
function Call(target, arguments_) {
  return CallInstantiate({}, State([], []), target, arguments_);
}
function IsCall(value) {
  return IsKind(value, "Call");
}
var init_call = __esm({
  "node_modules/typebox/build/type/types/call.mjs"() {
    init_memory2();
    init_schema();
    init_instantiate6();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/engine/immutable/instantiate_remove.mjs
function RemoveImmutableOperation(type) {
  return memory_exports.Discard(type, ["~immutable"]);
}
function RemoveImmutableAction(type, options) {
  const result = memory_exports.Update(RemoveImmutableOperation(type), {}, options);
  return result;
}
function RemoveImmutableInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return RemoveImmutableAction(instantiatedType, options);
}
var init_instantiate_remove3 = __esm({
  "node_modules/typebox/build/type/engine/immutable/instantiate_remove.mjs"() {
    init_memory2();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/engine/intrinsics/mapping.mjs
function ApplyMapping(mapping, value) {
  return mapping(value);
}
var init_mapping2 = __esm({
  "node_modules/typebox/build/type/engine/intrinsics/mapping.mjs"() {
  }
});

// node_modules/typebox/build/type/engine/intrinsics/from_literal.mjs
function FromLiteral3(mapping, value) {
  return guard_exports.IsString(value) ? Literal(ApplyMapping(mapping, value)) : Literal(value);
}
var init_from_literal = __esm({
  "node_modules/typebox/build/type/engine/intrinsics/from_literal.mjs"() {
    init_guard2();
    init_literal();
    init_mapping2();
  }
});

// node_modules/typebox/build/type/engine/intrinsics/from_template_literal.mjs
function FromTemplateLiteral(mapping, pattern) {
  const evaluated = EvaluateTemplateLiteral(pattern);
  const result = FromType7(mapping, evaluated);
  return result;
}
var init_from_template_literal = __esm({
  "node_modules/typebox/build/type/engine/intrinsics/from_template_literal.mjs"() {
    init_from_type();
    init_evaluate3();
  }
});

// node_modules/typebox/build/type/engine/intrinsics/from_union.mjs
function FromUnion2(mapping, types) {
  const result = types.map((type) => FromType7(mapping, type));
  return Union(result);
}
var init_from_union = __esm({
  "node_modules/typebox/build/type/engine/intrinsics/from_union.mjs"() {
    init_union();
    init_from_type();
  }
});

// node_modules/typebox/build/type/engine/intrinsics/from_type.mjs
function FromType7(mapping, type) {
  return IsLiteral(type) ? FromLiteral3(mapping, type.const) : IsTemplateLiteral(type) ? FromTemplateLiteral(mapping, type.pattern) : IsUnion(type) ? FromUnion2(mapping, type.anyOf) : type;
}
var init_from_type = __esm({
  "node_modules/typebox/build/type/engine/intrinsics/from_type.mjs"() {
    init_literal();
    init_template_literal();
    init_union();
    init_from_literal();
    init_from_template_literal();
    init_from_union();
  }
});

// node_modules/typebox/build/type/action/capitalize.mjs
function CapitalizeDeferred(type, options = {}) {
  return Deferred("Capitalize", [type], options);
}
function Capitalize(type, options = {}) {
  return CapitalizeAction(type, options);
}
var init_capitalize = __esm({
  "node_modules/typebox/build/type/action/capitalize.mjs"() {
    init_deferred();
    init_instantiate7();
  }
});

// node_modules/typebox/build/type/action/lowercase.mjs
function LowercaseDeferred(type, options = {}) {
  return Deferred("Lowercase", [type], options);
}
function Lowercase(type, options = {}) {
  return LowercaseAction(type, options);
}
var init_lowercase = __esm({
  "node_modules/typebox/build/type/action/lowercase.mjs"() {
    init_deferred();
    init_instantiate7();
  }
});

// node_modules/typebox/build/type/action/uncapitalize.mjs
function UncapitalizeDeferred(type, options = {}) {
  return Deferred("Uncapitalize", [type], options);
}
function Uncapitalize(type, options = {}) {
  return UncapitalizeAction(type, options);
}
var init_uncapitalize = __esm({
  "node_modules/typebox/build/type/action/uncapitalize.mjs"() {
    init_deferred();
    init_instantiate7();
  }
});

// node_modules/typebox/build/type/action/uppercase.mjs
function UppercaseDeferred(type, options = {}) {
  return Deferred("Uppercase", [type], options);
}
function Uppercase(type, options = {}) {
  return UppercaseAction(type, options);
}
var init_uppercase = __esm({
  "node_modules/typebox/build/type/action/uppercase.mjs"() {
    init_deferred();
    init_instantiate7();
  }
});

// node_modules/typebox/build/type/engine/intrinsics/instantiate.mjs
function CapitalizeAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType7(CapitalizeMapping, type), {}, options) : CapitalizeDeferred(type, options);
  return result;
}
function LowercaseAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType7(LowercaseMapping, type), {}, options) : LowercaseDeferred(type, options);
  return result;
}
function UncapitalizeAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType7(UncapitalizeMapping, type), {}, options) : UncapitalizeDeferred(type, options);
  return result;
}
function UppercaseAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType7(UppercaseMapping, type), {}, options) : UppercaseDeferred(type, options);
  return result;
}
function CapitalizeInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return CapitalizeAction(instantiatedType, options);
}
function LowercaseInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return LowercaseAction(instantiatedType, options);
}
function UncapitalizeInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return UncapitalizeAction(instantiatedType, options);
}
function UppercaseInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return UppercaseAction(instantiatedType, options);
}
var CapitalizeMapping, LowercaseMapping, UncapitalizeMapping, UppercaseMapping;
var init_instantiate7 = __esm({
  "node_modules/typebox/build/type/engine/intrinsics/instantiate.mjs"() {
    init_memory2();
    init_from_type();
    init_instantiate27();
    init_capitalize();
    init_lowercase();
    init_uncapitalize();
    init_uppercase();
    CapitalizeMapping = (input) => input[0].toUpperCase() + input.slice(1);
    LowercaseMapping = (input) => input.toLowerCase();
    UncapitalizeMapping = (input) => input[0].toLowerCase() + input.slice(1);
    UppercaseMapping = (input) => input.toUpperCase();
  }
});

// node_modules/typebox/build/type/action/conditional.mjs
function ConditionalDeferred(left, right, true_, false_, options = {}) {
  return Deferred("Conditional", [left, right, true_, false_], options);
}
function Conditional(left, right, true_, false_, options = {}) {
  return ConditionalAction({}, State([], []), left, right, true_, false_, options);
}
var init_conditional = __esm({
  "node_modules/typebox/build/type/action/conditional.mjs"() {
    init_deferred();
    init_instantiate8();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/engine/conditional/instantiate.mjs
function ConditionalOperation(context, state, left, right, true_, false_) {
  const extendsResult = Extends(context, left, right);
  return result_exports.IsExtendsUnion(extendsResult) ? Union([InstantiateType(extendsResult.inferred, state, true_), InstantiateType(context, state, false_)]) : result_exports.IsExtendsTrue(extendsResult) ? InstantiateType(extendsResult.inferred, state, true_) : InstantiateType(context, state, false_);
}
function ConditionalAction(context, state, left, right, true_, false_, options) {
  const result = CanInstantiate([left, right]) ? memory_exports.Update(ConditionalOperation(context, state, left, right, true_, false_), {}, options) : ConditionalDeferred(left, right, true_, false_, options);
  return result;
}
function ConditionalInstantiate(context, state, left, right, true_, false_, options) {
  const instantiatedLeft = InstantiateType(context, state, left);
  const instantiatedRight = InstantiateType(context, state, right);
  return ConditionalAction(context, state, instantiatedLeft, instantiatedRight, true_, false_, options);
}
var init_instantiate8 = __esm({
  "node_modules/typebox/build/type/engine/conditional/instantiate.mjs"() {
    init_memory2();
    init_union();
    init_extends3();
    init_instantiate27();
    init_conditional();
  }
});

// node_modules/typebox/build/type/engine/conditional/index.mjs
var init_conditional2 = __esm({
  "node_modules/typebox/build/type/engine/conditional/index.mjs"() {
    init_instantiate8();
  }
});

// node_modules/typebox/build/type/action/constructor_parameters.mjs
function ConstructorParametersDeferred(type, options = {}) {
  return Deferred("ConstructorParameters", [type], options);
}
function ConstructorParameters(type, options = {}) {
  return ConstructorParametersAction(type, options);
}
var init_constructor_parameters = __esm({
  "node_modules/typebox/build/type/action/constructor_parameters.mjs"() {
    init_deferred();
    init_instantiate9();
  }
});

// node_modules/typebox/build/type/engine/constructor_parameters/instantiate.mjs
function ConstructorParametersOperation(type) {
  const parameters = IsConstructor2(type) ? type["parameters"] : [];
  const instantiatedParameters = InstantiateElements({}, State([], []), parameters);
  const result = Tuple(instantiatedParameters);
  return result;
}
function ConstructorParametersAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(ConstructorParametersOperation(type), {}, options) : ConstructorParametersDeferred(type, options);
  return result;
}
function ConstructorParametersInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return ConstructorParametersAction(instantiatedType, options);
}
var init_instantiate9 = __esm({
  "node_modules/typebox/build/type/engine/constructor_parameters/instantiate.mjs"() {
    init_memory2();
    init_constructor();
    init_tuple();
    init_constructor_parameters();
    init_instantiate27();
    init_instantiate27();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/exclude.mjs
function ExcludeDeferred(left, right, options = {}) {
  return Deferred("Exclude", [left, right], options);
}
function Exclude(left, right, options = {}) {
  return ExcludeAction(left, right, options);
}
var init_exclude = __esm({
  "node_modules/typebox/build/type/action/exclude.mjs"() {
    init_deferred();
    init_instantiate10();
  }
});

// node_modules/typebox/build/type/engine/exclude/instantiate.mjs
function ExcludeAction(left, right, options) {
  const result = CanInstantiate([left, right]) ? memory_exports.Update(ExcludeOperation(left, right), {}, options) : ExcludeDeferred(left, right, options);
  return result;
}
function ExcludeInstantiate(context, state, left, right, options) {
  const instantiatedLeft = InstantiateType(context, state, left);
  const instantiatedRight = InstantiateType(context, state, right);
  return ExcludeAction(instantiatedLeft, instantiatedRight, options);
}
var init_instantiate10 = __esm({
  "node_modules/typebox/build/type/engine/exclude/instantiate.mjs"() {
    init_memory2();
    init_instantiate27();
    init_exclude();
    init_operation();
  }
});

// node_modules/typebox/build/type/action/extract.mjs
function ExtractDeferred(left, right, options = {}) {
  return Deferred("Extract", [left, right], options);
}
function Extract(left, right, options = {}) {
  return ExtractAction(left, right, options);
}
var init_extract = __esm({
  "node_modules/typebox/build/type/action/extract.mjs"() {
    init_deferred();
    init_instantiate11();
  }
});

// node_modules/typebox/build/type/engine/extract/operation.mjs
function ExtractType(left, right) {
  const check = Extends({}, left, right);
  const result = result_exports.IsExtendsTrueLike(check) ? [left] : [];
  return result;
}
function ExtractUnion(left, right, result = []) {
  return guard_exports.ShiftLeft(left, (head, tail) => ExtractUnion(tail, right, [...result, ...ExtractType(head, right)]), () => result);
}
function ExtractOperation(left, right) {
  const evaluated = EvaluateType(left);
  const canonical = IsUnion(evaluated) ? evaluated.anyOf : [evaluated];
  const remaining = ExtractUnion(canonical, right);
  const result = EvaluateUnion(remaining);
  return result;
}
var init_operation2 = __esm({
  "node_modules/typebox/build/type/engine/extract/operation.mjs"() {
    init_guard2();
    init_union();
    init_extends3();
    init_evaluate2();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/extract/instantiate.mjs
function ExtractAction(left, right, options) {
  const result = CanInstantiate([left, right]) ? memory_exports.Update(ExtractOperation(left, right), {}, options) : ExtractDeferred(left, right, options);
  return result;
}
function ExtractInstantiate(context, state, left, right, options) {
  const instantiatedLeft = InstantiateType(context, state, left);
  const instantiatedRight = InstantiateType(context, state, right);
  return ExtractAction(instantiatedLeft, instantiatedRight, options);
}
var init_instantiate11 = __esm({
  "node_modules/typebox/build/type/engine/extract/instantiate.mjs"() {
    init_memory2();
    init_instantiate27();
    init_extract();
    init_operation2();
  }
});

// node_modules/typebox/build/type/engine/helpers/keys_to_indexer.mjs
function KeysToLiterals(keys) {
  return keys.reduce((result, left) => {
    return IsLiteralValue(left) ? [...result, Literal(left)] : result;
  }, []);
}
function KeysToIndexer(keys) {
  const literals = KeysToLiterals(keys);
  const result = Union(literals);
  return result;
}
var init_keys_to_indexer = __esm({
  "node_modules/typebox/build/type/engine/helpers/keys_to_indexer.mjs"() {
    init_literal();
    init_union();
  }
});

// node_modules/typebox/build/type/action/indexed.mjs
function IndexDeferred(type, indexer, options = {}) {
  return Deferred("Index", [type, indexer], options);
}
function Index(type, indexer_or_keys, options = {}) {
  const indexer = guard_exports.IsArray(indexer_or_keys) ? KeysToIndexer(indexer_or_keys) : indexer_or_keys;
  return IndexAction(type, indexer, options);
}
var init_indexed = __esm({
  "node_modules/typebox/build/type/action/indexed.mjs"() {
    init_guard2();
    init_deferred();
    init_keys_to_indexer();
    init_instantiate12();
  }
});

// node_modules/typebox/build/type/engine/object/from_cyclic.mjs
function FromCyclic(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const result = FromType8(target);
  return result;
}
var init_from_cyclic = __esm({
  "node_modules/typebox/build/type/engine/object/from_cyclic.mjs"() {
    init_from_type2();
    init_target();
  }
});

// node_modules/typebox/build/type/engine/object/from_dependent.mjs
function FromDependent(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType8(evaluated);
  return result;
}
var init_from_dependent = __esm({
  "node_modules/typebox/build/type/engine/object/from_dependent.mjs"() {
    init_from_type2();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/object/from_intersect.mjs
function CollapseIntersectProperties(left, right) {
  const leftKeys = guard_exports.Keys(left).filter((key) => !guard_exports.HasPropertyKey(right, key));
  const rightKeys = guard_exports.Keys(right).filter((key) => !guard_exports.HasPropertyKey(left, key));
  const sharedKeys = guard_exports.Keys(left).filter((key) => guard_exports.HasPropertyKey(right, key));
  const leftProperties = leftKeys.reduce((result, key) => ({ ...result, [key]: left[key] }), {});
  const rightProperties = rightKeys.reduce((result, key) => ({ ...result, [key]: right[key] }), {});
  const sharedProperties = sharedKeys.reduce((result, key) => ({ ...result, [key]: EvaluateIntersect([left[key], right[key]]) }), {});
  const unique = memory_exports.Assign(leftProperties, rightProperties);
  const shared = memory_exports.Assign(unique, sharedProperties);
  return shared;
}
function FromIntersect(types) {
  return types.reduce((result, left) => {
    return CollapseIntersectProperties(result, FromType8(left));
  }, {});
}
var init_from_intersect = __esm({
  "node_modules/typebox/build/type/engine/object/from_intersect.mjs"() {
    init_memory2();
    init_guard2();
    init_from_type2();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/object/from_object.mjs
function FromObject3(properties) {
  return properties;
}
var init_from_object = __esm({
  "node_modules/typebox/build/type/engine/object/from_object.mjs"() {
  }
});

// node_modules/typebox/build/type/engine/object/from_tuple.mjs
function FromTuple(types) {
  const object = TupleToObject(Tuple(types));
  const result = FromType8(object);
  return result;
}
var init_from_tuple = __esm({
  "node_modules/typebox/build/type/engine/object/from_tuple.mjs"() {
    init_tuple();
    init_to_object();
    init_from_type2();
  }
});

// node_modules/typebox/build/type/engine/object/from_union.mjs
function CollapseUnionProperties(left, right) {
  const sharedKeys = guard_exports.Keys(left).filter((key) => key in right);
  const result = sharedKeys.reduce((result2, key) => {
    return { ...result2, [key]: EvaluateUnion([left[key], right[key]]) };
  }, {});
  return result;
}
function ReduceVariants(types, result) {
  return guard_exports.ShiftLeft(types, (left, right) => ReduceVariants(right, CollapseUnionProperties(result, FromType8(left))), () => result);
}
function FromUnion3(types) {
  return guard_exports.ShiftLeft(types, (left, right) => ReduceVariants(right, FromType8(left)), () => Unreachable());
}
var init_from_union2 = __esm({
  "node_modules/typebox/build/type/engine/object/from_union.mjs"() {
    init_guard2();
    init_unreachable2();
    init_evaluate2();
    init_from_type2();
  }
});

// node_modules/typebox/build/type/engine/object/from_type.mjs
function FromType8(type) {
  return IsCyclic(type) ? FromCyclic(type.$defs, type.$ref) : IsDependent(type) ? FromDependent(type.if, type.then, type.else) : IsIntersect(type) ? FromIntersect(type.allOf) : IsUnion(type) ? FromUnion3(type.anyOf) : IsTuple(type) ? FromTuple(type.items) : IsObject2(type) ? FromObject3(type.properties) : {};
}
var init_from_type2 = __esm({
  "node_modules/typebox/build/type/engine/object/from_type.mjs"() {
    init_cyclic();
    init_dependent();
    init_intersect();
    init_object();
    init_tuple();
    init_union();
    init_from_cyclic();
    init_from_dependent();
    init_from_intersect();
    init_from_object();
    init_from_tuple();
    init_from_union2();
  }
});

// node_modules/typebox/build/type/engine/object/collapse.mjs
function CollapseToObject(type) {
  const properties = FromType8(type);
  const result = _Object_(properties);
  return result;
}
var init_collapse = __esm({
  "node_modules/typebox/build/type/engine/object/collapse.mjs"() {
    init_object();
    init_from_type2();
  }
});

// node_modules/typebox/build/type/engine/object/index.mjs
var init_object3 = __esm({
  "node_modules/typebox/build/type/engine/object/index.mjs"() {
    init_collapse();
  }
});

// node_modules/typebox/build/type/engine/helpers/keys.mjs
function ConvertToIntegerKey(value) {
  const normal = `${value}`;
  return integerKeyPattern.test(normal) ? parseInt(normal) : value;
}
var integerKeyPattern;
var init_keys = __esm({
  "node_modules/typebox/build/type/engine/helpers/keys.mjs"() {
    integerKeyPattern = new RegExp("^(?:0|[1-9][0-9]*)$");
  }
});

// node_modules/typebox/build/type/engine/indexed/from_array.mjs
function NormalizeLiteral(value) {
  return Literal(ConvertToIntegerKey(value));
}
function NormalizeIndexerTypes(types) {
  return types.map((type) => NormalizeIndexer(type));
}
function NormalizeIndexer(type) {
  return IsIntersect(type) ? Intersect(NormalizeIndexerTypes(type.allOf)) : IsUnion(type) ? Union(NormalizeIndexerTypes(type.anyOf)) : IsLiteral(type) ? NormalizeLiteral(type.const) : type;
}
function FromArray2(type, indexer) {
  const normalizedIndexer = NormalizeIndexer(indexer);
  const check = Extends({}, normalizedIndexer, Number2());
  const result = (
    // indexer
    result_exports.IsExtendsTrueLike(check) ? type : IsLiteral(indexer) && guard_exports.IsEqual(indexer.const, "length") ? Number2() : Never()
  );
  return result;
}
var init_from_array = __esm({
  "node_modules/typebox/build/type/engine/indexed/from_array.mjs"() {
    init_guard2();
    init_intersect();
    init_union();
    init_literal();
    init_number();
    init_never();
    init_extends3();
    init_keys();
  }
});

// node_modules/typebox/build/type/engine/indexable/from_cyclic.mjs
function FromCyclic2(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const result = FromType9(target);
  return result;
}
var init_from_cyclic2 = __esm({
  "node_modules/typebox/build/type/engine/indexable/from_cyclic.mjs"() {
    init_from_type3();
    init_target();
  }
});

// node_modules/typebox/build/type/engine/indexable/from_dependent.mjs
function FromDependent2(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType9(evaluated);
  return result;
}
var init_from_dependent2 = __esm({
  "node_modules/typebox/build/type/engine/indexable/from_dependent.mjs"() {
    init_from_type3();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/indexable/from_enum.mjs
function FromEnum(values) {
  const evaluated = EvaluateEnum(values);
  const result = FromType9(evaluated);
  return result;
}
var init_from_enum = __esm({
  "node_modules/typebox/build/type/engine/indexable/from_enum.mjs"() {
    init_from_type3();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/indexable/from_intersect.mjs
function FromIntersect2(types) {
  const evaluated = EvaluateIntersect(types);
  const result = FromType9(evaluated);
  return result;
}
var init_from_intersect2 = __esm({
  "node_modules/typebox/build/type/engine/indexable/from_intersect.mjs"() {
    init_evaluate2();
    init_from_type3();
  }
});

// node_modules/typebox/build/type/engine/indexable/from_literal.mjs
function FromLiteral4(value) {
  const result = [`${value}`];
  return result;
}
var init_from_literal2 = __esm({
  "node_modules/typebox/build/type/engine/indexable/from_literal.mjs"() {
  }
});

// node_modules/typebox/build/type/engine/indexable/from_template_literal.mjs
function FromTemplateLiteral2(pattern) {
  const evaluated = EvaluateTemplateLiteral(pattern);
  const result = FromType9(evaluated);
  return result;
}
var init_from_template_literal2 = __esm({
  "node_modules/typebox/build/type/engine/indexable/from_template_literal.mjs"() {
    init_from_type3();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/indexable/from_union.mjs
function FromUnion4(types) {
  return types.reduce((result, left) => {
    return [...result, ...FromType9(left)];
  }, []);
}
var init_from_union3 = __esm({
  "node_modules/typebox/build/type/engine/indexable/from_union.mjs"() {
    init_from_type3();
  }
});

// node_modules/typebox/build/type/engine/indexable/from_type.mjs
function FromType9(type) {
  return IsCyclic(type) ? FromCyclic2(type.$defs, type.$ref) : IsDependent(type) ? FromDependent2(type.if, type.then, type.else) : IsEnum(type) ? FromEnum(type.enum) : IsIntersect(type) ? FromIntersect2(type.allOf) : IsLiteral(type) ? FromLiteral4(type.const) : IsTemplateLiteral(type) ? FromTemplateLiteral2(type.pattern) : IsUnion(type) ? FromUnion4(type.anyOf) : [];
}
var init_from_type3 = __esm({
  "node_modules/typebox/build/type/engine/indexable/from_type.mjs"() {
    init_cyclic();
    init_dependent();
    init_enum();
    init_intersect();
    init_literal();
    init_template_literal();
    init_union();
    init_from_cyclic2();
    init_from_dependent2();
    init_from_enum();
    init_from_intersect2();
    init_from_literal2();
    init_from_template_literal2();
    init_from_union3();
  }
});

// node_modules/typebox/build/type/engine/indexable/to_indexable_keys.mjs
function ToIndexableKeys(type) {
  const result = FromType9(type);
  return result;
}
var init_to_indexable_keys = __esm({
  "node_modules/typebox/build/type/engine/indexable/to_indexable_keys.mjs"() {
    init_from_type3();
  }
});

// node_modules/typebox/build/type/engine/this/expand_this.mjs
function FromTypes5(properties, types) {
  return types.map((type) => FromType10(properties, type));
}
function FromType10(properties, type) {
  return IsArray2(type) ? _Array_(FromType10(properties, type.items)) : IsConstructor2(type) ? Constructor(FromTypes5(properties, type.parameters), FromType10(properties, type.instanceType)) : IsFunction2(type) ? _Function_(FromTypes5(properties, type.parameters), FromType10(properties, type.returnType)) : IsTuple(type) ? Tuple(FromTypes5(properties, type.items)) : IsUnion(type) ? Union(FromTypes5(properties, type.anyOf)) : IsIntersect(type) ? Intersect(FromTypes5(properties, type.allOf)) : IsThis(type) ? _Object_(properties) : type;
}
function ExpandThis(properties, type) {
  const result = FromType10(properties, type);
  return result;
}
var init_expand_this = __esm({
  "node_modules/typebox/build/type/engine/this/expand_this.mjs"() {
    init_array();
    init_constructor();
    init_function();
    init_intersect();
    init_object();
    init_tuple();
    init_this();
    init_union();
  }
});

// node_modules/typebox/build/type/engine/indexed/from_object.mjs
function IndexProperty(properties, key) {
  const selectedType = key in properties ? properties[key] : Never();
  const result = ExpandThis(properties, selectedType);
  return result;
}
function IndexProperties(properties, keys) {
  return keys.reduce((result, left) => {
    return [...result, IndexProperty(properties, left)];
  }, []);
}
function FromIndexer(properties, indexer) {
  const keys = ToIndexableKeys(indexer);
  const variants = IndexProperties(properties, keys);
  const result = EvaluateUnion(variants);
  return result;
}
function NumericKeys(keys) {
  const result = keys.filter((key) => NumericKeyPattern.test(key));
  return result;
}
function FromIndexerNumber(properties) {
  const keys = PropertyKeys(properties);
  const numericKeys = NumericKeys(keys);
  const variants = IndexProperties(properties, numericKeys);
  const result = EvaluateUnion(variants);
  return result;
}
function FromObject4(properties, indexer) {
  const result = IsNumber3(indexer) ? FromIndexerNumber(properties) : FromIndexer(properties, indexer);
  return result;
}
var NumericKeyPattern;
var init_from_object2 = __esm({
  "node_modules/typebox/build/type/engine/indexed/from_object.mjs"() {
    init_number();
    init_never();
    init_properties();
    init_evaluate2();
    init_to_indexable_keys();
    init_record();
    init_expand_this();
    NumericKeyPattern = new RegExp(IntegerKey);
  }
});

// node_modules/typebox/build/type/engine/indexed/array_indexer.mjs
function ConvertLiteral(value) {
  return Literal(ConvertToIntegerKey(value));
}
function ArrayIndexerTypes(types) {
  return types.map((type) => FormatArrayIndexer(type));
}
function FormatArrayIndexer(type) {
  return IsIntersect(type) ? Intersect(ArrayIndexerTypes(type.allOf)) : IsUnion(type) ? Union(ArrayIndexerTypes(type.anyOf)) : IsLiteral(type) ? ConvertLiteral(type.const) : type;
}
var init_array_indexer = __esm({
  "node_modules/typebox/build/type/engine/indexed/array_indexer.mjs"() {
    init_union();
    init_intersect();
    init_literal();
    init_keys();
  }
});

// node_modules/typebox/build/type/engine/indexed/from_tuple.mjs
function IndexElementsWithIndexer(types, indexer) {
  return types.reduceRight((result, right, index) => {
    const check = Extends({}, Literal(index), indexer);
    return result_exports.IsExtendsTrueLike(check) ? [right, ...result] : result;
  }, []);
}
function FromTupleWithIndexer(types, indexer) {
  const formattedArrayIndexer = FormatArrayIndexer(indexer);
  const elements = IndexElementsWithIndexer(types, formattedArrayIndexer);
  return EvaluateUnionFast(elements);
}
function FromTupleWithoutIndexer(types) {
  return EvaluateUnionFast(types);
}
function FromTuple2(types, indexer) {
  return (
    // length (intrinsic)
    IsLiteral(indexer) && guard_exports.IsEqual(indexer.const, "length") ? Literal(types.length) : IsNumber3(indexer) || IsInteger2(indexer) ? FromTupleWithoutIndexer(types) : FromTupleWithIndexer(types, indexer)
  );
}
var init_from_tuple2 = __esm({
  "node_modules/typebox/build/type/engine/indexed/from_tuple.mjs"() {
    init_guard2();
    init_literal();
    init_number();
    init_integer();
    init_evaluate2();
    init_extends3();
    init_array_indexer();
  }
});

// node_modules/typebox/build/type/engine/indexed/from_type.mjs
function FromType11(type, indexer) {
  return IsArray2(type) ? FromArray2(type.items, indexer) : IsObject2(type) ? FromObject4(type.properties, indexer) : IsTuple(type) ? FromTuple2(type.items, indexer) : Never();
}
var init_from_type4 = __esm({
  "node_modules/typebox/build/type/engine/indexed/from_type.mjs"() {
    init_array();
    init_never();
    init_object();
    init_tuple();
    init_from_array();
    init_from_object2();
    init_from_tuple2();
  }
});

// node_modules/typebox/build/type/engine/indexed/instantiate.mjs
function NormalizeType(type) {
  const result = IsCyclic(type) || IsDependent(type) || IsIntersect(type) || IsUnion(type) ? CollapseToObject(type) : type;
  return result;
}
function IndexAction(type, indexer, options) {
  const result = CanInstantiate([type, indexer]) ? memory_exports.Update(FromType11(NormalizeType(type), indexer), {}, options) : IndexDeferred(type, indexer, options);
  return result;
}
function IndexInstantiate(context, state, type, indexer, options) {
  const instantiatedType = InstantiateType(context, state, type);
  const instantiatedIndexer = InstantiateType(context, state, indexer);
  return IndexAction(instantiatedType, instantiatedIndexer, options);
}
var init_instantiate12 = __esm({
  "node_modules/typebox/build/type/engine/indexed/instantiate.mjs"() {
    init_memory2();
    init_cyclic();
    init_dependent();
    init_intersect();
    init_union();
    init_instantiate27();
    init_indexed();
    init_object3();
    init_from_type4();
  }
});

// node_modules/typebox/build/type/action/instance_type.mjs
function InstanceTypeDeferred(type, options = {}) {
  return Deferred("InstanceType", [type], options);
}
function InstanceType(type, options = {}) {
  return InstanceTypeAction(type, options);
}
var init_instance_type = __esm({
  "node_modules/typebox/build/type/action/instance_type.mjs"() {
    init_deferred();
    init_instantiate13();
  }
});

// node_modules/typebox/build/type/engine/instance_type/instantiate.mjs
function InstanceTypeOperation(type) {
  return IsConstructor2(type) ? type["instanceType"] : Never();
}
function InstanceTypeAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(InstanceTypeOperation(type), {}, options) : InstanceTypeDeferred(type, options);
  return result;
}
function InstanceTypeInstantiate(context, state, type, options = {}) {
  const instantiatedType = InstantiateType(context, state, type);
  return InstanceTypeAction(instantiatedType, options);
}
var init_instantiate13 = __esm({
  "node_modules/typebox/build/type/engine/instance_type/instantiate.mjs"() {
    init_memory2();
    init_constructor();
    init_never();
    init_instance_type();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/keyof.mjs
function KeyOfDeferred(type, options = {}) {
  return Deferred("KeyOf", [type], options);
}
function KeyOf2(type, options = {}) {
  return KeyOfAction(type, options);
}
var init_keyof = __esm({
  "node_modules/typebox/build/type/action/keyof.mjs"() {
    init_deferred();
    init_instantiate14();
  }
});

// node_modules/typebox/build/type/engine/keyof/from_any.mjs
function FromAny() {
  return Union([Number2(), String2(), Symbol2()]);
}
var init_from_any = __esm({
  "node_modules/typebox/build/type/engine/keyof/from_any.mjs"() {
    init_number();
    init_string2();
    init_symbol();
    init_union();
  }
});

// node_modules/typebox/build/type/engine/keyof/from_array.mjs
function FromArray3(_type) {
  return Number2();
}
var init_from_array2 = __esm({
  "node_modules/typebox/build/type/engine/keyof/from_array.mjs"() {
    init_number();
  }
});

// node_modules/typebox/build/type/engine/keyof/from_object.mjs
function FromPropertyKeys(keys) {
  const result = keys.reduce((result2, left) => {
    return IsLiteralValue(left) ? [...result2, Literal(ConvertToIntegerKey(left))] : Unreachable();
  }, []);
  return result;
}
function FromObject5(properties) {
  const propertyKeys = guard_exports.Keys(properties);
  const variants = FromPropertyKeys(propertyKeys);
  const result = EvaluateUnionFast(variants);
  return result;
}
var init_from_object3 = __esm({
  "node_modules/typebox/build/type/engine/keyof/from_object.mjs"() {
    init_unreachable2();
    init_guard2();
    init_literal();
    init_keys();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/keyof/from_record.mjs
function FromRecord2(type) {
  return RecordKey(type);
}
var init_from_record = __esm({
  "node_modules/typebox/build/type/engine/keyof/from_record.mjs"() {
    init_record();
  }
});

// node_modules/typebox/build/type/engine/keyof/from_tuple.mjs
function FromTuple3(types) {
  const result = types.map((_, index) => Literal(index));
  return EvaluateUnionFast(result);
}
var init_from_tuple3 = __esm({
  "node_modules/typebox/build/type/engine/keyof/from_tuple.mjs"() {
    init_literal();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/keyof/from_type.mjs
function FromType12(type) {
  return IsAny(type) ? FromAny() : IsArray2(type) ? FromArray3(type.items) : IsObject2(type) ? FromObject5(type.properties) : IsRecord(type) ? FromRecord2(type) : IsTuple(type) ? FromTuple3(type.items) : Never();
}
var init_from_type5 = __esm({
  "node_modules/typebox/build/type/engine/keyof/from_type.mjs"() {
    init_any();
    init_array();
    init_never();
    init_object();
    init_record();
    init_tuple();
    init_from_any();
    init_from_array2();
    init_from_object3();
    init_from_record();
    init_from_tuple3();
  }
});

// node_modules/typebox/build/type/engine/keyof/instantiate.mjs
function NormalizeType2(type) {
  const result = IsCyclic(type) || IsDependent(type) || IsIntersect(type) || IsUnion(type) ? CollapseToObject(type) : type;
  return result;
}
function KeyOfAction(type, options) {
  return CanInstantiate([type]) ? memory_exports.Update(FromType12(NormalizeType2(type)), {}, options) : KeyOfDeferred(type, options);
}
function KeyOfInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return KeyOfAction(instantiatedType, options);
}
var init_instantiate14 = __esm({
  "node_modules/typebox/build/type/engine/keyof/instantiate.mjs"() {
    init_memory2();
    init_cyclic();
    init_dependent();
    init_intersect();
    init_union();
    init_keyof();
    init_instantiate27();
    init_object3();
    init_from_type5();
  }
});

// node_modules/typebox/build/type/action/mapped.mjs
function MappedDeferred(identifier, type, as, property, options = {}) {
  return Deferred("Mapped", [identifier, type, as, property], options);
}
function Mapped(identifier, type, as, property, options = {}) {
  return MappedAction({}, State([], []), identifier, type, as, property, options);
}
var init_mapped = __esm({
  "node_modules/typebox/build/type/action/mapped.mjs"() {
    init_deferred();
    init_instantiate15();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/engine/mapped/mapped_variants.mjs
function FromTemplateLiteral3(pattern) {
  const evaluated = EvaluateTemplateLiteral(pattern);
  const result = FromType13(evaluated);
  return result;
}
function FromUnion5(types) {
  return types.reduce((result, left) => {
    return [...result, ...FromType13(left)];
  }, []);
}
function FromEnum2(values) {
  const evaluated = EvaluateEnum(values);
  const result = FromType13(evaluated);
  return result;
}
function FromLiteral5(value) {
  const result = guard_exports.IsNumber(value) ? [Literal(`${value}`)] : [Literal(value)];
  return result;
}
function FromType13(type) {
  const result = IsEnum(type) ? FromEnum2(type.enum) : IsLiteral(type) ? FromLiteral5(type.const) : IsTemplateLiteral(type) ? FromTemplateLiteral3(type.pattern) : IsUnion(type) ? FromUnion5(type.anyOf) : [type];
  return result;
}
function MappedVariants(type) {
  const result = FromType13(type);
  return result;
}
var init_mapped_variants = __esm({
  "node_modules/typebox/build/type/engine/mapped/mapped_variants.mjs"() {
    init_guard2();
    init_literal();
    init_enum();
    init_template_literal();
    init_union();
    init_evaluate2();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/mapped/mapped_operation.mjs
function CanonicalAs(instantiatedAs) {
  const result = IsTemplateLiteral(instantiatedAs) ? EvaluateTemplateLiteral(instantiatedAs.pattern) : instantiatedAs;
  return result;
}
function MappedVariant(context, state, identifier, variant, as, property) {
  const variantContext = memory_exports.Assign(context, { [identifier["name"]]: variant });
  const instantiatedAs = InstantiateType(variantContext, state, as);
  const canonicalAs = CanonicalAs(instantiatedAs);
  const instantiatedProperty = InstantiateType(variantContext, state, property);
  return IsLiteralNumber(canonicalAs) || IsLiteralString(canonicalAs) ? { [canonicalAs.const]: instantiatedProperty } : {};
}
function MappedProperties(context, state, identifier, variants, as, property) {
  return variants.reduce((result, left) => {
    return [...result, MappedVariant(context, state, identifier, left, as, property)];
  }, []);
}
function MappedObjects(properties) {
  return properties.reduce((result, left) => {
    return [...result, _Object_(left)];
  }, []);
}
function MappedOperation(context, state, identifier, type, as, property) {
  const variants = MappedVariants(type);
  const mappedProperties = MappedProperties(context, state, identifier, variants, as, property);
  const mappedObjects = MappedObjects(mappedProperties);
  const result = EvaluateIntersect(mappedObjects);
  return result;
}
var init_mapped_operation = __esm({
  "node_modules/typebox/build/type/engine/mapped/mapped_operation.mjs"() {
    init_memory2();
    init_literal();
    init_object();
    init_template_literal();
    init_instantiate27();
    init_evaluate2();
    init_evaluate2();
    init_mapped_variants();
  }
});

// node_modules/typebox/build/type/engine/mapped/instantiate.mjs
function MappedAction(context, state, identifier, type, as, property, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(MappedOperation(context, state, identifier, type, as, property), {}, options) : MappedDeferred(identifier, type, as, property, options);
  return result;
}
function MappedInstantiate(context, state, identifier, type, as, property, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return MappedAction(context, state, identifier, instantiatedType, as, property, options);
}
var init_instantiate15 = __esm({
  "node_modules/typebox/build/type/engine/mapped/instantiate.mjs"() {
    init_memory2();
    init_mapped();
    init_instantiate27();
    init_mapped_operation();
  }
});

// node_modules/typebox/build/type/engine/module/instantiate.mjs
function InstantiateCyclics(context, declarations, cyclicKeys) {
  const declarationContext = memory_exports.Assign(context, declarations);
  const declarationKeys = guard_exports.Keys(declarations).filter((key) => cyclicKeys.includes(key));
  return declarationKeys.reduce((result, key) => {
    return { ...result, [key]: InstantiateCyclic(declarationContext, key, declarations[key]) };
  }, {});
}
function InstantiateNonCyclics(context, declarations, cyclicKeys) {
  const declarationContext = memory_exports.Assign(context, declarations);
  const declarationKeys = guard_exports.Keys(declarations).filter((key) => !cyclicKeys.includes(key));
  return declarationKeys.reduce((result, key) => {
    return { ...result, [key]: InstantiateType(declarationContext, State([], []), declarations[key]) };
  }, {});
}
function InstantiateModule(context, declarations, options) {
  const cyclicCandidates = CyclicCandidates(declarations);
  const instantiatedCyclics = InstantiateCyclics(context, declarations, cyclicCandidates);
  const instantiatedNonCyclics = InstantiateNonCyclics(context, declarations, cyclicCandidates);
  const instantiatedModule = { ...instantiatedCyclics, ...instantiatedNonCyclics };
  return memory_exports.Update(instantiatedModule, {}, options);
}
function ModuleInstantiate(context, _state, declarations, options) {
  const instantiatedModule = InstantiateModule(context, declarations, options);
  return instantiatedModule;
}
var init_instantiate16 = __esm({
  "node_modules/typebox/build/type/engine/module/instantiate.mjs"() {
    init_guard2();
    init_memory2();
    init_instantiate27();
    init_candidates();
    init_instantiate4();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/non_nullable.mjs
function NonNullableDeferred(type, options = {}) {
  return Deferred("NonNullable", [type], options);
}
function NonNullable(type, options = {}) {
  return NonNullableAction(type, options);
}
var init_non_nullable = __esm({
  "node_modules/typebox/build/type/action/non_nullable.mjs"() {
    init_deferred();
    init_instantiate17();
  }
});

// node_modules/typebox/build/type/engine/non_nullable/instantiate.mjs
function NonNullableOperation(type) {
  const excluded = Union([Null(), Undefined()]);
  return ExcludeAction(type, excluded, {});
}
function NonNullableAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(NonNullableOperation(type), {}, options) : NonNullableDeferred(type, options);
  return result;
}
function NonNullableInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return NonNullableAction(instantiatedType, options);
}
var init_instantiate17 = __esm({
  "node_modules/typebox/build/type/engine/non_nullable/instantiate.mjs"() {
    init_memory2();
    init_null();
    init_undefined();
    init_union();
    init_instantiate10();
    init_non_nullable();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/omit.mjs
function OmitDeferred(type, indexer, options = {}) {
  return Deferred("Omit", [type, indexer], options);
}
function Omit(type, indexer_or_keys, options = {}) {
  const indexer = guard_exports.IsArray(indexer_or_keys) ? KeysToIndexer(indexer_or_keys) : indexer_or_keys;
  return OmitAction(type, indexer, options);
}
var init_omit = __esm({
  "node_modules/typebox/build/type/action/omit.mjs"() {
    init_guard2();
    init_deferred();
    init_keys_to_indexer();
    init_instantiate18();
  }
});

// node_modules/typebox/build/type/engine/indexable/to_indexable.mjs
function ToIndexable(type) {
  const collapsed = CollapseToObject(type);
  const result = IsObject2(collapsed) ? collapsed.properties : Unreachable();
  return result;
}
var init_to_indexable = __esm({
  "node_modules/typebox/build/type/engine/indexable/to_indexable.mjs"() {
    init_unreachable2();
    init_object();
    init_object3();
  }
});

// node_modules/typebox/build/type/engine/omit/from_type.mjs
function FromKeys(properties, keys) {
  const result = guard_exports.Keys(properties).reduce((result2, key) => {
    return keys.includes(key) ? result2 : { ...result2, [key]: properties[key] };
  }, {});
  return result;
}
function FromType14(type, indexer) {
  const indexable = ToIndexable(type);
  const indexableKeys = ToIndexableKeys(indexer);
  const omitted = FromKeys(indexable, indexableKeys);
  const result = _Object_(omitted);
  return result;
}
var init_from_type6 = __esm({
  "node_modules/typebox/build/type/engine/omit/from_type.mjs"() {
    init_guard2();
    init_object();
    init_to_indexable_keys();
    init_to_indexable();
  }
});

// node_modules/typebox/build/type/engine/omit/instantiate.mjs
function OmitAction(type, indexer, options) {
  const result = CanInstantiate([type, indexer]) ? memory_exports.Update(FromType14(type, indexer), {}, options) : OmitDeferred(type, indexer, options);
  return result;
}
function OmitInstantiate(context, state, type, indexer, options) {
  const instantiatedType = InstantiateType(context, state, type);
  const instantiatedIndexer = InstantiateType(context, state, indexer);
  return OmitAction(instantiatedType, instantiatedIndexer, options);
}
var init_instantiate18 = __esm({
  "node_modules/typebox/build/type/engine/omit/instantiate.mjs"() {
    init_memory2();
    init_omit();
    init_instantiate27();
    init_from_type6();
  }
});

// node_modules/typebox/build/type/action/parameters.mjs
function ParametersDeferred(type, options = {}) {
  return Deferred("Parameters", [type], options);
}
function Parameters(type, options = {}) {
  return ParametersAction(type, options);
}
var init_parameters2 = __esm({
  "node_modules/typebox/build/type/action/parameters.mjs"() {
    init_deferred();
    init_instantiate19();
  }
});

// node_modules/typebox/build/type/engine/parameters/instantiate.mjs
function ParametersOperation(type) {
  const parameters = IsFunction2(type) ? type["parameters"] : [];
  const instantiatedParameters = InstantiateElements({}, State([], []), parameters);
  const result = Tuple(instantiatedParameters);
  return result;
}
function ParametersAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(ParametersOperation(type), {}, options) : ParametersDeferred(type, options);
  return result;
}
function ParametersInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return ParametersAction(instantiatedType, options);
}
var init_instantiate19 = __esm({
  "node_modules/typebox/build/type/engine/parameters/instantiate.mjs"() {
    init_memory2();
    init_function();
    init_tuple();
    init_parameters2();
    init_instantiate27();
    init_instantiate27();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/partial.mjs
function PartialDeferred(type, options = {}) {
  return Deferred("Partial", [type], options);
}
function Partial(type, options = {}) {
  return PartialAction(type, options);
}
var init_partial = __esm({
  "node_modules/typebox/build/type/action/partial.mjs"() {
    init_deferred();
    init_instantiate20();
  }
});

// node_modules/typebox/build/type/engine/partial/from_cyclic.mjs
function FromCyclic3(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const partial = FromType15(target);
  const result = Cyclic(memory_exports.Assign(defs, { [ref]: partial }), ref);
  return result;
}
var init_from_cyclic3 = __esm({
  "node_modules/typebox/build/type/engine/partial/from_cyclic.mjs"() {
    init_memory2();
    init_cyclic();
    init_from_type7();
    init_target();
  }
});

// node_modules/typebox/build/type/engine/partial/from_dependent.mjs
function FromDependent3(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType15(evaluated);
  return result;
}
var init_from_dependent3 = __esm({
  "node_modules/typebox/build/type/engine/partial/from_dependent.mjs"() {
    init_from_type7();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/partial/from_intersect.mjs
function FromIntersect3(types) {
  const evaluated = EvaluateIntersect(types);
  const result = FromType15(evaluated);
  return result;
}
var init_from_intersect3 = __esm({
  "node_modules/typebox/build/type/engine/partial/from_intersect.mjs"() {
    init_from_type7();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/partial/from_union.mjs
function FromUnion6(types) {
  const result = types.map((type) => FromType15(type));
  return Union(result);
}
var init_from_union4 = __esm({
  "node_modules/typebox/build/type/engine/partial/from_union.mjs"() {
    init_union();
    init_from_type7();
  }
});

// node_modules/typebox/build/type/engine/partial/from_object.mjs
function FromObject6(properties) {
  const mapped = guard_exports.Keys(properties).reduce((result2, left) => {
    return { ...result2, [left]: AddOptional(properties[left]) };
  }, {});
  const result = _Object_(mapped);
  return result;
}
var init_from_object4 = __esm({
  "node_modules/typebox/build/type/engine/partial/from_object.mjs"() {
    init_guard2();
    init_object();
    init_add_optional();
  }
});

// node_modules/typebox/build/type/engine/partial/from_type.mjs
function FromType15(type) {
  return IsCyclic(type) ? FromCyclic3(type.$defs, type.$ref) : IsDependent(type) ? FromDependent3(type.if, type.then, type.else) : IsIntersect(type) ? FromIntersect3(type.allOf) : IsUnion(type) ? FromUnion6(type.anyOf) : IsObject2(type) ? FromObject6(type.properties) : _Object_({});
}
var init_from_type7 = __esm({
  "node_modules/typebox/build/type/engine/partial/from_type.mjs"() {
    init_cyclic();
    init_dependent();
    init_intersect();
    init_object();
    init_union();
    init_from_cyclic3();
    init_from_dependent3();
    init_from_intersect3();
    init_from_union4();
    init_from_object4();
  }
});

// node_modules/typebox/build/type/engine/partial/instantiate.mjs
function PartialAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType15(type), {}, options) : PartialDeferred(type, options);
  return result;
}
function PartialInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return PartialAction(instantiatedType, options);
}
var init_instantiate20 = __esm({
  "node_modules/typebox/build/type/engine/partial/instantiate.mjs"() {
    init_memory2();
    init_partial();
    init_from_type7();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/pick.mjs
function PickDeferred(type, indexer, options = {}) {
  return Deferred("Pick", [type, indexer], options);
}
function Pick(type, indexer_or_keys, options = {}) {
  const indexer = guard_exports.IsArray(indexer_or_keys) ? KeysToIndexer(indexer_or_keys) : indexer_or_keys;
  return PickAction(type, indexer, options);
}
var init_pick = __esm({
  "node_modules/typebox/build/type/action/pick.mjs"() {
    init_guard2();
    init_deferred();
    init_keys_to_indexer();
    init_instantiate21();
  }
});

// node_modules/typebox/build/type/engine/pick/from_type.mjs
function FromKeys2(properties, keys) {
  const result = guard_exports.Keys(properties).reduce((result2, key) => {
    return keys.includes(key) ? memory_exports.Assign(result2, { [key]: properties[key] }) : result2;
  }, {});
  return result;
}
function FromType16(type, indexer) {
  const indexable = ToIndexable(type);
  const keys = ToIndexableKeys(indexer);
  const applied = FromKeys2(indexable, keys);
  const result = _Object_(applied);
  return result;
}
var init_from_type8 = __esm({
  "node_modules/typebox/build/type/engine/pick/from_type.mjs"() {
    init_memory2();
    init_guard2();
    init_object();
    init_to_indexable_keys();
    init_to_indexable();
  }
});

// node_modules/typebox/build/type/engine/pick/instantiate.mjs
function PickAction(type, indexer, options) {
  const result = CanInstantiate([type, indexer]) ? memory_exports.Update(FromType16(type, indexer), {}, options) : PickDeferred(type, indexer, options);
  return result;
}
function PickInstantiate(context, state, type, indexer, options) {
  const instantiatedType = InstantiateType(context, state, type);
  const instantiatedIndexer = InstantiateType(context, state, indexer);
  return PickAction(instantiatedType, instantiatedIndexer, options);
}
var init_instantiate21 = __esm({
  "node_modules/typebox/build/type/engine/pick/instantiate.mjs"() {
    init_memory2();
    init_pick();
    init_instantiate27();
    init_from_type8();
  }
});

// node_modules/typebox/build/type/action/readonly_object.mjs
function ReadonlyObjectDeferred(type, options = {}) {
  return Deferred("ReadonlyObject", [type], options);
}
function ReadonlyObject(type, options = {}) {
  return ReadonlyObjectAction(type, options);
}
var ReadonlyType;
var init_readonly_object = __esm({
  "node_modules/typebox/build/type/action/readonly_object.mjs"() {
    init_deferred();
    init_instantiate22();
    ReadonlyType = ReadonlyObject;
  }
});

// node_modules/typebox/build/type/engine/readonly_object/from_array.mjs
function FromArray4(type) {
  const result = AddImmutable(_Array_(type));
  return result;
}
var init_from_array3 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/from_array.mjs"() {
    init_array();
    init_add_immutable();
  }
});

// node_modules/typebox/build/type/engine/readonly_object/from_cyclic.mjs
function FromCyclic4(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const partial = FromType17(target);
  const result = Cyclic(memory_exports.Assign(defs, { [ref]: partial }), ref);
  return result;
}
var init_from_cyclic4 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/from_cyclic.mjs"() {
    init_memory2();
    init_cyclic();
    init_from_type9();
    init_target();
  }
});

// node_modules/typebox/build/type/engine/readonly_object/from_dependent.mjs
function FromDependent4(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType17(evaluated);
  return result;
}
var init_from_dependent4 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/from_dependent.mjs"() {
    init_from_type9();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/readonly_object/from_intersect.mjs
function FromIntersect4(types) {
  const evaluated = EvaluateIntersect(types);
  const result = FromType17(evaluated);
  return result;
}
var init_from_intersect4 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/from_intersect.mjs"() {
    init_from_type9();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/readonly_object/from_object.mjs
function FromObject7(properties) {
  const mapped = guard_exports.Keys(properties).reduce((result2, left) => {
    return { ...result2, [left]: AddReadonly(properties[left]) };
  }, {});
  const result = _Object_(mapped);
  return result;
}
var init_from_object5 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/from_object.mjs"() {
    init_guard2();
    init_object();
    init_add_readonly();
  }
});

// node_modules/typebox/build/type/engine/readonly_object/from_tuple.mjs
function FromTuple4(types) {
  const result = AddImmutable(Tuple(types));
  return result;
}
var init_from_tuple4 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/from_tuple.mjs"() {
    init_tuple();
    init_add_immutable();
  }
});

// node_modules/typebox/build/type/engine/readonly_object/from_union.mjs
function FromUnion7(types) {
  const result = types.map((type) => FromType17(type));
  return Union(result);
}
var init_from_union5 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/from_union.mjs"() {
    init_union();
    init_from_type9();
  }
});

// node_modules/typebox/build/type/engine/readonly_object/from_type.mjs
function FromType17(type) {
  return IsArray2(type) ? FromArray4(type.items) : IsCyclic(type) ? FromCyclic4(type.$defs, type.$ref) : IsDependent(type) ? FromDependent4(type.if, type.then, type.else) : IsIntersect(type) ? FromIntersect4(type.allOf) : IsObject2(type) ? FromObject7(type.properties) : IsTuple(type) ? FromTuple4(type.items) : IsUnion(type) ? FromUnion7(type.anyOf) : type;
}
var init_from_type9 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/from_type.mjs"() {
    init_array();
    init_cyclic();
    init_dependent();
    init_intersect();
    init_object();
    init_tuple();
    init_union();
    init_from_array3();
    init_from_cyclic4();
    init_from_dependent4();
    init_from_intersect4();
    init_from_object5();
    init_from_tuple4();
    init_from_union5();
  }
});

// node_modules/typebox/build/type/engine/readonly_object/instantiate.mjs
function ReadonlyObjectAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType17(type), {}, options) : ReadonlyObjectDeferred(type);
  return result;
}
function ReadonlyObjectInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return ReadonlyObjectAction(instantiatedType, options);
}
var init_instantiate22 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/instantiate.mjs"() {
    init_memory2();
    init_readonly_object();
    init_from_type9();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/engine/ref/instantiate.mjs
function RefInstantiate(context, state, type, ref) {
  return state.visited.includes(ref) ? type : ref in context ? InstantiateType(context, State(state["callstack"], [...state["visited"], ref]), context[ref]) : type;
}
var init_instantiate23 = __esm({
  "node_modules/typebox/build/type/engine/ref/instantiate.mjs"() {
    init_instantiate27();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/engine/required/from_cyclic.mjs
function FromCyclic5(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const partial = FromType18(target);
  const result = Cyclic(memory_exports.Assign(defs, { [ref]: partial }), ref);
  return result;
}
var init_from_cyclic5 = __esm({
  "node_modules/typebox/build/type/engine/required/from_cyclic.mjs"() {
    init_memory2();
    init_cyclic();
    init_from_type10();
    init_target();
  }
});

// node_modules/typebox/build/type/engine/required/from_dependent.mjs
function FromDependent5(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType18(evaluated);
  return result;
}
var init_from_dependent5 = __esm({
  "node_modules/typebox/build/type/engine/required/from_dependent.mjs"() {
    init_from_type10();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/required/from_intersect.mjs
function FromIntersect5(types) {
  const evaluated = EvaluateIntersect(types);
  const result = FromType18(evaluated);
  return result;
}
var init_from_intersect5 = __esm({
  "node_modules/typebox/build/type/engine/required/from_intersect.mjs"() {
    init_from_type10();
    init_evaluate2();
  }
});

// node_modules/typebox/build/type/engine/required/from_union.mjs
function FromUnion8(types) {
  const result = types.map((type) => FromType18(type));
  return Union(result);
}
var init_from_union6 = __esm({
  "node_modules/typebox/build/type/engine/required/from_union.mjs"() {
    init_union();
    init_from_type10();
  }
});

// node_modules/typebox/build/type/engine/required/from_object.mjs
function FromObject8(properties) {
  const mapped = guard_exports.Keys(properties).reduce((result2, left) => {
    return { ...result2, [left]: RemoveOptional(properties[left]) };
  }, {});
  const result = _Object_(mapped);
  return result;
}
var init_from_object6 = __esm({
  "node_modules/typebox/build/type/engine/required/from_object.mjs"() {
    init_guard2();
    init_object();
    init_remove_optional();
  }
});

// node_modules/typebox/build/type/engine/required/from_type.mjs
function FromType18(type) {
  return IsCyclic(type) ? FromCyclic5(type.$defs, type.$ref) : IsDependent(type) ? FromDependent5(type.if, type.then, type.else) : IsIntersect(type) ? FromIntersect5(type.allOf) : IsUnion(type) ? FromUnion8(type.anyOf) : IsObject2(type) ? FromObject8(type.properties) : _Object_({});
}
var init_from_type10 = __esm({
  "node_modules/typebox/build/type/engine/required/from_type.mjs"() {
    init_cyclic();
    init_dependent();
    init_intersect();
    init_object();
    init_union();
    init_from_cyclic5();
    init_from_dependent5();
    init_from_intersect5();
    init_from_union6();
    init_from_object6();
  }
});

// node_modules/typebox/build/type/action/required.mjs
function RequiredDeferred(type, options = {}) {
  return Deferred("Required", [type], options);
}
function Required(type, options = {}) {
  return RequiredAction(type, options);
}
var init_required = __esm({
  "node_modules/typebox/build/type/action/required.mjs"() {
    init_deferred();
    init_instantiate24();
  }
});

// node_modules/typebox/build/type/engine/required/instantiate.mjs
function RequiredAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType18(type), {}, options) : RequiredDeferred(type, options);
  return result;
}
function RequiredInstantiate(context, state, type, options) {
  const instaniatedType = InstantiateType(context, state, type);
  return RequiredAction(instaniatedType, options);
}
var init_instantiate24 = __esm({
  "node_modules/typebox/build/type/engine/required/instantiate.mjs"() {
    init_memory2();
    init_from_type10();
    init_required();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/return_type.mjs
function ReturnTypeDeferred(type, options = {}) {
  return Deferred("ReturnType", [type], options);
}
function ReturnType(type, options = {}) {
  return ReturnTypeAction(type, options);
}
var init_return_type2 = __esm({
  "node_modules/typebox/build/type/action/return_type.mjs"() {
    init_deferred();
    init_instantiate25();
  }
});

// node_modules/typebox/build/type/engine/return_type/instantiate.mjs
function ReturnTypeOperation(type) {
  return IsFunction2(type) ? type["returnType"] : Never();
}
function ReturnTypeAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(ReturnTypeOperation(type), {}, options) : ReturnTypeDeferred(type, options);
  return result;
}
function ReturnTypeInstantiate(context, state, type, options = {}) {
  const instantiatedType = InstantiateType(context, state, type);
  return ReturnTypeAction(instantiatedType, options);
}
var init_instantiate25 = __esm({
  "node_modules/typebox/build/type/engine/return_type/instantiate.mjs"() {
    init_memory2();
    init_function();
    init_never();
    init_return_type2();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/with.mjs
function WithDeferred(type, options) {
  return Deferred("With", [type, options], {});
}
function With2(type, options) {
  return WithAction(type, options);
}
var init_with = __esm({
  "node_modules/typebox/build/type/action/with.mjs"() {
    init_deferred();
    init_instantiate26();
  }
});

// node_modules/typebox/build/type/engine/with/instantiate.mjs
function WithAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(type, {}, options) : WithDeferred(type, options);
  return result;
}
function WithInstantiate(context, state, type, options) {
  const instaniatedType = InstantiateType(context, state, type);
  return WithAction(instaniatedType, options);
}
var init_instantiate26 = __esm({
  "node_modules/typebox/build/type/engine/with/instantiate.mjs"() {
    init_memory2();
    init_instantiate27();
    init_with();
  }
});

// node_modules/typebox/build/type/engine/rest/spread.mjs
function SpreadElement(type) {
  const result = IsRest(type) ? IsTuple(type.items) ? RestSpread(type.items.items) : IsInfer(type.items) ? [type] : IsRef(type.items) ? [type] : [Never()] : [type];
  return result;
}
function RestSpread(types) {
  const result = types.reduce((result2, left) => {
    return [...result2, ...SpreadElement(left)];
  }, []);
  return result;
}
var init_spread = __esm({
  "node_modules/typebox/build/type/engine/rest/spread.mjs"() {
    init_infer();
    init_never();
    init_rest();
    init_ref();
    init_tuple();
  }
});

// node_modules/typebox/build/type/engine/rest/index.mjs
var init_rest3 = __esm({
  "node_modules/typebox/build/type/engine/rest/index.mjs"() {
    init_spread();
  }
});

// node_modules/typebox/build/type/engine/instantiate.mjs
function State(callstack, visited) {
  return { callstack, visited };
}
function CanInstantiate(types) {
  return guard_exports.ShiftLeft(types, (left, right) => IsRef(left) ? false : CanInstantiate(right), () => true);
}
function InstantiateProperties(context, state, properties) {
  return guard_exports.Keys(properties).reduce((result, key) => {
    return { ...result, [key]: InstantiateType(context, state, properties[key]) };
  }, {});
}
function InstantiateElements(context, state, types) {
  const elements = InstantiateTypes(context, state, types);
  const result = RestSpread(elements);
  return result;
}
function InstantiateTypes(context, state, types) {
  return types.map((type) => InstantiateType(context, state, type));
}
function WithModifiers(type, instantiatedType) {
  const withOptional = IsOptional(type) ? AddOptionalAction(instantiatedType, {}) : instantiatedType;
  const withReadonly = IsReadonly(type) ? AddReadonlyAction(withOptional, {}) : withOptional;
  const withImmutable = IsImmutable(type) ? AddImmutableAction(withReadonly, {}) : withReadonly;
  return withImmutable;
}
function InstantiateDeferred(context, state, action, parameters, options) {
  return (
    // Modifiers
    guard_exports.IsEqual(action, "AddImmutable") ? AddImmutableInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "RemoveImmutable") ? RemoveImmutableInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "AddReadonly") ? AddReadonlyInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "RemoveReadonly") ? RemoveReadonlyInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "AddOptional") ? AddOptionalInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "RemoveOptional") ? RemoveOptionalInstantiate(context, state, parameters[0], options) : (
      // Actions
      guard_exports.IsEqual(action, "Capitalize") ? CapitalizeInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Conditional") ? ConditionalInstantiate(context, state, parameters[0], parameters[1], parameters[2], parameters[3], options) : guard_exports.IsEqual(action, "ConstructorParameters") ? ConstructorParametersInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Evaluate") ? EvaluateInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Exclude") ? ExcludeInstantiate(context, state, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "Extract") ? ExtractInstantiate(context, state, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "Index") ? IndexInstantiate(context, state, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "InstanceType") ? InstanceTypeInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Interface") ? InterfaceInstantiate(context, state, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "KeyOf") ? KeyOfInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Lowercase") ? LowercaseInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Mapped") ? MappedInstantiate(context, state, parameters[0], parameters[1], parameters[2], parameters[3], options) : guard_exports.IsEqual(action, "Module") ? ModuleInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "NonNullable") ? NonNullableInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Pick") ? PickInstantiate(context, state, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "Parameters") ? ParametersInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Partial") ? PartialInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Omit") ? OmitInstantiate(context, state, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "ReadonlyObject") ? ReadonlyObjectInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Record") ? RecordInstantiate(context, state, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "Required") ? RequiredInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "ReturnType") ? ReturnTypeInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "TemplateLiteral") ? TemplateLiteralInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Uncapitalize") ? UncapitalizeInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "Uppercase") ? UppercaseInstantiate(context, state, parameters[0], options) : guard_exports.IsEqual(action, "With") ? WithInstantiate(context, state, parameters[0], parameters[1]) : Deferred(action, parameters, options)
    )
  );
}
function InstantiateImmediate(context, state, type) {
  const instantiatedType = IsRef(type) ? RefInstantiate(context, state, type, type.$ref) : IsArray2(type) ? _Array_(InstantiateType(context, state, type.items), ArrayOptions(type)) : IsCall(type) ? CallInstantiate(context, state, type.target, type.arguments) : IsConstructor2(type) ? Constructor(InstantiateTypes(context, state, type.parameters), InstantiateType(context, state, type.instanceType), ConstructorOptions(type)) : IsFunction2(type) ? _Function_(InstantiateTypes(context, state, type.parameters), InstantiateType(context, state, type.returnType), FunctionOptions(type)) : IsDependent(type) ? Dependent(InstantiateType(context, state, type.if), InstantiateType(context, state, type.then), InstantiateType(context, state, type.else), DependentOptions(type)) : IsIntersect(type) ? Intersect(InstantiateTypes(context, state, type.allOf), IntersectOptions(type)) : IsObject2(type) ? _Object_(InstantiateProperties(context, state, type.properties), ObjectOptions(type)) : IsRecord(type) ? RecordFromPattern(RecordPattern(type), InstantiateType(context, state, RecordValue(type))) : IsRest(type) ? Rest(InstantiateType(context, state, type.items)) : IsTuple(type) ? Tuple(InstantiateElements(context, state, type.items), TupleOptions(type)) : IsUnion(type) ? Union(InstantiateTypes(context, state, type.anyOf), UnionOptions(type)) : type;
  const withModifiers = WithModifiers(type, instantiatedType);
  return withModifiers;
}
function InstantiateType(context, state, type) {
  const result = IsDeferred(type) ? InstantiateDeferred(context, state, type.action, type.parameters, type.options) : InstantiateImmediate(context, state, type);
  return result;
}
function Instantiate(context, type) {
  return InstantiateType(context, State([], []), type);
}
var init_instantiate27 = __esm({
  "node_modules/typebox/build/type/engine/instantiate.mjs"() {
    init_guard2();
    init_instantiate_add3();
    init_instantiate_add();
    init_instantiate_add2();
    init_array();
    init_constructor();
    init_deferred();
    init_function();
    init_call();
    init_dependent();
    init_intersect();
    init_object();
    init_record();
    init_tuple();
    init_union();
    init_ref();
    init_rest();
    init_instantiate_add3();
    init_instantiate_remove3();
    init_instantiate_add();
    init_instantiate_remove();
    init_instantiate_add2();
    init_instantiate_remove2();
    init_optional();
    init_immutable();
    init_readonly();
    init_instantiate6();
    init_instantiate7();
    init_conditional2();
    init_instantiate9();
    init_instantiate5();
    init_instantiate10();
    init_instantiate11();
    init_instantiate12();
    init_instantiate13();
    init_instantiate3();
    init_instantiate14();
    init_instantiate7();
    init_instantiate15();
    init_instantiate16();
    init_instantiate17();
    init_instantiate18();
    init_instantiate19();
    init_instantiate20();
    init_instantiate21();
    init_instantiate22();
    init_instantiate();
    init_instantiate23();
    init_instantiate24();
    init_instantiate25();
    init_instantiate2();
    init_instantiate7();
    init_instantiate7();
    init_instantiate26();
    init_rest3();
  }
});

// node_modules/typebox/build/type/engine/immutable/instantiate_add.mjs
function AddImmutableOperation(type) {
  return memory_exports.Update(type, { "~immutable": true }, {});
}
function AddImmutableAction(type, options) {
  const result = memory_exports.Update(AddImmutableOperation(type), {}, options);
  return result;
}
function AddImmutableInstantiate(context, state, type, options) {
  const instantiatedType = InstantiateType(context, state, type);
  return AddImmutableAction(instantiatedType, options);
}
var init_instantiate_add3 = __esm({
  "node_modules/typebox/build/type/engine/immutable/instantiate_add.mjs"() {
    init_memory2();
    init_instantiate27();
  }
});

// node_modules/typebox/build/type/action/_add_immutable.mjs
function AddImmutableDeferred(type, options = {}) {
  return Deferred("AddImmutable", [type], options);
}
function AddImmutable(type, options = {}) {
  return AddImmutableAction(type, options);
}
var init_add_immutable = __esm({
  "node_modules/typebox/build/type/action/_add_immutable.mjs"() {
    init_deferred();
    init_instantiate_add3();
  }
});

// node_modules/typebox/build/type/action/_remove_immutable.mjs
var init_remove_immutable = __esm({
  "node_modules/typebox/build/type/action/_remove_immutable.mjs"() {
    init_deferred();
    init_instantiate_remove3();
  }
});

// node_modules/typebox/build/type/action/evaluate.mjs
function EvaluateDeferred(type, options = {}) {
  return Deferred("Evaluate", [type], options);
}
function Evaluate(type, options = {}) {
  return EvaluateAction(type, options);
}
var init_evaluate4 = __esm({
  "node_modules/typebox/build/type/action/evaluate.mjs"() {
    init_deferred();
    init_instantiate5();
  }
});

// node_modules/typebox/build/type/action/module.mjs
function ModuleDeferred(declarations, options = {}) {
  return Deferred("Module", [declarations], options);
}
function Module2(declarations, options = {}) {
  return ModuleInstantiate({}, State([], []), declarations, options);
}
var init_module = __esm({
  "node_modules/typebox/build/type/action/module.mjs"() {
    init_deferred();
    init_instantiate27();
    init_instantiate16();
  }
});

// node_modules/typebox/build/type/action/index.mjs
var init_action = __esm({
  "node_modules/typebox/build/type/action/index.mjs"() {
    init_add_immutable();
    init_add_readonly();
    init_add_optional();
    init_remove_immutable();
    init_remove_readonly();
    init_remove_optional();
    init_capitalize();
    init_conditional();
    init_constructor_parameters();
    init_evaluate4();
    init_exclude();
    init_extract();
    init_indexed();
    init_instance_type();
    init_interface();
    init_keyof();
    init_lowercase();
    init_mapped();
    init_module();
    init_non_nullable();
    init_omit();
    init_parameters2();
    init_partial();
    init_pick();
    init_readonly_object();
    init_required();
    init_return_type2();
    init_uncapitalize();
    init_uppercase();
    init_with();
  }
});

// node_modules/typebox/build/type/engine/constructor_parameters/index.mjs
var init_constructor_parameters2 = __esm({
  "node_modules/typebox/build/type/engine/constructor_parameters/index.mjs"() {
    init_instantiate9();
  }
});

// node_modules/typebox/build/type/engine/enum/index.mjs
var init_enum3 = __esm({
  "node_modules/typebox/build/type/engine/enum/index.mjs"() {
    init_typescript_enum_to_enum_values();
  }
});

// node_modules/typebox/build/type/engine/exclude/index.mjs
var init_exclude2 = __esm({
  "node_modules/typebox/build/type/engine/exclude/index.mjs"() {
    init_instantiate10();
  }
});

// node_modules/typebox/build/type/engine/extract/index.mjs
var init_extract2 = __esm({
  "node_modules/typebox/build/type/engine/extract/index.mjs"() {
    init_instantiate11();
  }
});

// node_modules/typebox/build/type/engine/helpers/union.mjs
var init_union3 = __esm({
  "node_modules/typebox/build/type/engine/helpers/union.mjs"() {
  }
});

// node_modules/typebox/build/type/engine/helpers/index.mjs
var init_helpers = __esm({
  "node_modules/typebox/build/type/engine/helpers/index.mjs"() {
    init_keys_to_indexer();
    init_keys();
    init_union3();
  }
});

// node_modules/typebox/build/type/engine/indexed/index.mjs
var init_indexed2 = __esm({
  "node_modules/typebox/build/type/engine/indexed/index.mjs"() {
    init_instantiate12();
  }
});

// node_modules/typebox/build/type/engine/instance_type/index.mjs
var init_instance_type2 = __esm({
  "node_modules/typebox/build/type/engine/instance_type/index.mjs"() {
    init_instantiate13();
  }
});

// node_modules/typebox/build/type/engine/interface/index.mjs
var init_interface2 = __esm({
  "node_modules/typebox/build/type/engine/interface/index.mjs"() {
    init_instantiate3();
  }
});

// node_modules/typebox/build/type/engine/intrinsics/index.mjs
var init_intrinsics = __esm({
  "node_modules/typebox/build/type/engine/intrinsics/index.mjs"() {
    init_instantiate7();
  }
});

// node_modules/typebox/build/type/engine/keyof/index.mjs
var init_keyof2 = __esm({
  "node_modules/typebox/build/type/engine/keyof/index.mjs"() {
    init_instantiate14();
  }
});

// node_modules/typebox/build/type/engine/mapped/index.mjs
var init_mapped2 = __esm({
  "node_modules/typebox/build/type/engine/mapped/index.mjs"() {
    init_instantiate15();
  }
});

// node_modules/typebox/build/type/engine/module/index.mjs
var init_module2 = __esm({
  "node_modules/typebox/build/type/engine/module/index.mjs"() {
    init_instantiate16();
  }
});

// node_modules/typebox/build/type/engine/non_nullable/index.mjs
var init_non_nullable2 = __esm({
  "node_modules/typebox/build/type/engine/non_nullable/index.mjs"() {
    init_instantiate17();
  }
});

// node_modules/typebox/build/type/engine/omit/index.mjs
var init_omit2 = __esm({
  "node_modules/typebox/build/type/engine/omit/index.mjs"() {
    init_instantiate18();
  }
});

// node_modules/typebox/build/type/engine/parameters/index.mjs
var init_parameters3 = __esm({
  "node_modules/typebox/build/type/engine/parameters/index.mjs"() {
    init_instantiate19();
  }
});

// node_modules/typebox/build/type/engine/patterns/index.mjs
var init_patterns = __esm({
  "node_modules/typebox/build/type/engine/patterns/index.mjs"() {
    init_pattern();
    init_template();
  }
});

// node_modules/typebox/build/type/engine/partial/index.mjs
var init_partial2 = __esm({
  "node_modules/typebox/build/type/engine/partial/index.mjs"() {
    init_instantiate20();
  }
});

// node_modules/typebox/build/type/engine/pick/index.mjs
var init_pick2 = __esm({
  "node_modules/typebox/build/type/engine/pick/index.mjs"() {
    init_instantiate21();
  }
});

// node_modules/typebox/build/type/engine/priority/priority.mjs
var init_priority = __esm({
  "node_modules/typebox/build/type/engine/priority/priority.mjs"() {
    init_guard2();
    init_compare();
  }
});

// node_modules/typebox/build/type/engine/priority/index.mjs
var init_priority2 = __esm({
  "node_modules/typebox/build/type/engine/priority/index.mjs"() {
    init_priority();
  }
});

// node_modules/typebox/build/type/engine/readonly_object/index.mjs
var init_readonly_object2 = __esm({
  "node_modules/typebox/build/type/engine/readonly_object/index.mjs"() {
    init_instantiate22();
  }
});

// node_modules/typebox/build/type/engine/record/index.mjs
var init_record3 = __esm({
  "node_modules/typebox/build/type/engine/record/index.mjs"() {
    init_instantiate();
  }
});

// node_modules/typebox/build/type/engine/ref/index.mjs
var init_ref2 = __esm({
  "node_modules/typebox/build/type/engine/ref/index.mjs"() {
    init_instantiate23();
  }
});

// node_modules/typebox/build/type/engine/required/index.mjs
var init_required2 = __esm({
  "node_modules/typebox/build/type/engine/required/index.mjs"() {
    init_instantiate24();
  }
});

// node_modules/typebox/build/type/engine/return_type/index.mjs
var init_return_type3 = __esm({
  "node_modules/typebox/build/type/engine/return_type/index.mjs"() {
    init_instantiate25();
  }
});

// node_modules/typebox/build/type/engine/template_literal/static.mjs
var init_static2 = __esm({
  "node_modules/typebox/build/type/engine/template_literal/static.mjs"() {
  }
});

// node_modules/typebox/build/type/engine/template_literal/is_pattern.mjs
var init_is_pattern = __esm({
  "node_modules/typebox/build/type/engine/template_literal/is_pattern.mjs"() {
    init_guard2();
    init_pattern();
  }
});

// node_modules/typebox/build/type/engine/template_literal/index.mjs
var init_template_literal3 = __esm({
  "node_modules/typebox/build/type/engine/template_literal/index.mjs"() {
    init_create2();
    init_decode();
    init_encode();
    init_static2();
    init_is_finite();
    init_is_pattern();
  }
});

// node_modules/typebox/build/type/engine/with/index.mjs
var init_with2 = __esm({
  "node_modules/typebox/build/type/engine/with/index.mjs"() {
    init_instantiate26();
  }
});

// node_modules/typebox/build/type/engine/index.mjs
var init_engine = __esm({
  "node_modules/typebox/build/type/engine/index.mjs"() {
    init_instantiate27();
    init_conditional2();
    init_constructor_parameters2();
    init_cyclic2();
    init_enum3();
    init_evaluate3();
    init_exclude2();
    init_extract2();
    init_helpers();
    init_indexed2();
    init_instance_type2();
    init_interface2();
    init_intrinsics();
    init_keyof2();
    init_mapped2();
    init_module2();
    init_non_nullable2();
    init_object3();
    init_omit2();
    init_parameters3();
    init_patterns();
    init_partial2();
    init_pick2();
    init_priority2();
    init_readonly_object2();
    init_record3();
    init_ref2();
    init_required2();
    init_return_type3();
    init_template_literal3();
    init_with2();
  }
});

// node_modules/typebox/build/type/script/script.mjs
function Script2(...args) {
  const [context, input, options] = arguments_exports.Match(args, {
    2: (script, options2) => guard_exports.IsString(script) ? [{}, script, options2] : [script, options2, {}],
    3: (context2, script, options2) => [context2, script, options2],
    1: (script) => [{}, script, {}]
  });
  const result = Script(input);
  const parsed = guard_exports.IsArray(result) && guard_exports.IsEqual(result.length, 2) ? InstantiateType(context, State([], []), result[0]) : Never();
  return memory_exports.Update(parsed, {}, options);
}
var init_script = __esm({
  "node_modules/typebox/build/type/script/script.mjs"() {
    init_arguments2();
    init_memory2();
    init_guard2();
    init_types();
    init_instantiate27();
    init_instantiate27();
    init_parser();
  }
});

// node_modules/typebox/build/type/script/index.mjs
var init_script2 = __esm({
  "node_modules/typebox/build/type/script/index.mjs"() {
    init_script();
  }
});

// node_modules/typebox/build/typebox.mjs
var typebox_exports = {};
__export(typebox_exports, {
  Any: () => Any,
  Array: () => _Array_,
  BigInt: () => BigInt2,
  Boolean: () => Boolean2,
  Call: () => Call,
  Capitalize: () => Capitalize,
  Codec: () => Codec,
  Conditional: () => Conditional,
  Constructor: () => Constructor,
  ConstructorParameters: () => ConstructorParameters,
  Cyclic: () => Cyclic,
  Decode: () => Decode,
  DecodeBuilder: () => DecodeBuilder,
  Dependent: () => Dependent,
  Encode: () => Encode,
  EncodeBuilder: () => EncodeBuilder,
  Enum: () => Enum,
  Evaluate: () => Evaluate,
  Exclude: () => Exclude,
  Extends: () => Extends,
  ExtendsResult: () => result_exports,
  Extract: () => Extract,
  Function: () => _Function_,
  Generic: () => Generic,
  Identifier: () => Identifier,
  Immutable: () => Immutable,
  Index: () => Index,
  Infer: () => Infer,
  InstanceType: () => InstanceType,
  Instantiate: () => Instantiate,
  Integer: () => Integer,
  Interface: () => Interface,
  Intersect: () => Intersect,
  IsAny: () => IsAny,
  IsArray: () => IsArray2,
  IsBigInt: () => IsBigInt2,
  IsBoolean: () => IsBoolean3,
  IsCall: () => IsCall,
  IsCodec: () => IsCodec,
  IsConstructor: () => IsConstructor2,
  IsCyclic: () => IsCyclic,
  IsDependent: () => IsDependent,
  IsEnum: () => IsEnum,
  IsEnumValue: () => IsEnumValue,
  IsFunction: () => IsFunction2,
  IsGeneric: () => IsGeneric,
  IsIdentifier: () => IsIdentifier,
  IsImmutable: () => IsImmutable,
  IsInfer: () => IsInfer,
  IsInteger: () => IsInteger2,
  IsIntersect: () => IsIntersect,
  IsKind: () => IsKind,
  IsLiteral: () => IsLiteral,
  IsNever: () => IsNever,
  IsNull: () => IsNull2,
  IsNumber: () => IsNumber3,
  IsObject: () => IsObject2,
  IsOptional: () => IsOptional,
  IsParameter: () => IsParameter,
  IsReadonly: () => IsReadonly,
  IsRecord: () => IsRecord,
  IsRef: () => IsRef,
  IsRefine: () => IsRefine,
  IsRest: () => IsRest,
  IsSchema: () => IsSchema,
  IsString: () => IsString3,
  IsSymbol: () => IsSymbol2,
  IsTemplateLiteral: () => IsTemplateLiteral,
  IsThis: () => IsThis,
  IsTuple: () => IsTuple,
  IsUndefined: () => IsUndefined2,
  IsUnion: () => IsUnion,
  IsUnknown: () => IsUnknown,
  IsUnsafe: () => IsUnsafe,
  IsVoid: () => IsVoid,
  KeyOf: () => KeyOf2,
  Literal: () => Literal,
  Lowercase: () => Lowercase,
  Mapped: () => Mapped,
  Module: () => Module2,
  Never: () => Never,
  NonNullable: () => NonNullable,
  Null: () => Null,
  Number: () => Number2,
  Object: () => _Object_,
  Omit: () => Omit,
  Optional: () => Optional,
  Parameter: () => Parameter,
  Parameters: () => Parameters,
  Partial: () => Partial,
  Pick: () => Pick,
  Readonly: () => Readonly,
  ReadonlyObject: () => ReadonlyObject,
  ReadonlyType: () => ReadonlyType,
  Record: () => Record,
  RecordKey: () => RecordKey,
  RecordPattern: () => RecordPattern,
  RecordValue: () => RecordValue,
  Ref: () => Ref,
  Refine: () => Refine,
  Required: () => Required,
  Rest: () => Rest,
  ReturnType: () => ReturnType,
  Script: () => Script2,
  String: () => String2,
  Symbol: () => Symbol2,
  TemplateLiteral: () => TemplateLiteral2,
  This: () => This,
  Tuple: () => Tuple,
  Uncapitalize: () => Uncapitalize,
  Undefined: () => Undefined,
  Union: () => Union,
  Unknown: () => Unknown,
  Unsafe: () => Unsafe,
  Uppercase: () => Uppercase,
  Void: () => Void,
  With: () => With2
});
var init_typebox = __esm({
  "node_modules/typebox/build/typebox.mjs"() {
    init_instantiate27();
    init_extends3();
    init_script2();
    init_capitalize();
    init_conditional();
    init_constructor_parameters();
    init_evaluate4();
    init_exclude();
    init_extract();
    init_action();
    init_instance_type();
    init_interface();
    init_keyof();
    init_lowercase();
    init_mapped();
    init_module();
    init_non_nullable();
    init_omit();
    init_parameters2();
    init_partial();
    init_pick();
    init_readonly_object();
    init_required();
    init_return_type2();
    init_uncapitalize();
    init_uppercase();
    init_with();
    init_codec();
    init_immutable();
    init_optional();
    init_readonly();
    init_refine();
    init_any();
    init_array();
    init_bigint();
    init_boolean();
    init_call();
    init_constructor();
    init_cyclic();
    init_enum();
    init_function();
    init_generic();
    init_identifier();
    init_dependent();
    init_infer();
    init_integer();
    init_intersect();
    init_literal();
    init_never();
    init_null();
    init_number();
    init_object();
    init_parameter();
    init_record();
    init_ref();
    init_rest();
    init_schema();
    init_string2();
    init_symbol();
    init_template_literal();
    init_this();
    init_tuple();
    init_undefined();
    init_union();
    init_unknown();
    init_unsafe();
    init_void();
  }
});

// node_modules/typebox/build/index.mjs
var init_build = __esm({
  "node_modules/typebox/build/index.mjs"() {
    init_action();
    init_engine();
    init_extends3();
    init_script2();
    init_types();
    init_typebox();
    init_typebox();
  }
});

// src/guard/permission.ts
function effectiveLevel(conn, scopeEntry) {
  if (!scopeEntry) return null;
  if (conn.env === "prod") return "read";
  if (conn.maxLevel === "write" && scopeEntry.level === "write") return "write";
  return "read";
}
function readonlyReason(conn) {
  if (conn.env === "prod") return "prod";
  if (conn.maxLevel === "read") return "conn";
  return "session";
}
var init_permission = __esm({
  "src/guard/permission.ts"() {
    "use strict";
  }
});

// src/session/tx-track.ts
function* statementKeywords(sql) {
  for (const s of splitStatements(sql)) {
    yield /^\s*([A-Za-z_]+)/.exec(s)?.[1]?.toUpperCase() ?? "";
  }
}
var stripStatementsForTx;
var init_tx_track = __esm({
  "src/session/tx-track.ts"() {
    "use strict";
    init_sql_text();
    stripStatementsForTx = statementKeywords;
  }
});

// src/audit.ts
import { appendFileSync, chmodSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
function localDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function appendAudit(entry, dir = AUDIT_DIR_DEFAULT) {
  try {
    if (!ensuredDirs.has(dir)) {
      mkdirSync(dir, { recursive: true });
      ensuredDirs.add(dir);
    }
    const line = { at: entry.at ?? Date.now(), ...entry };
    const file = join(dir, `${localDateStr(/* @__PURE__ */ new Date())}.jsonl`);
    appendFileSync(file, JSON.stringify(line) + "\n", "utf8");
    if (!chmoddedFiles.has(file)) {
      try {
        chmodSync(file, 384);
      } catch {
      }
      chmoddedFiles.add(file);
    }
    return true;
  } catch {
    return false;
  }
}
function recentAudit(n, dir = AUDIT_DIR_DEFAULT) {
  const out = [];
  try {
    const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().reverse();
    for (const f of files) {
      if (out.length >= n) break;
      const lines = readFileSync(join(dir, f), "utf8").trim().split("\n").filter(Boolean);
      for (let i = lines.length - 1; i >= 0 && out.length < n; i--) {
        try {
          out.push(JSON.parse(lines[i]));
        } catch {
        }
      }
    }
  } catch {
  }
  return out;
}
var AUDIT_DIR_DEFAULT, ensuredDirs, chmoddedFiles;
var init_audit = __esm({
  "src/audit.ts"() {
    "use strict";
    AUDIT_DIR_DEFAULT = join(homedir(), ".pi", "agent", "pi-db-audit");
    ensuredDirs = /* @__PURE__ */ new Set();
    chmoddedFiles = /* @__PURE__ */ new Set();
  }
});

// src/session/retire.ts
async function retireSession(pool, live, reason) {
  if (pool.sessions.get(live.key) !== live) return;
  pool.sessions.delete(live.key);
  if (live.inTransaction) {
    live.inTransaction = false;
    try {
      await live.dialect.executeOn(live.conn.client, ["ROLLBACK"], RETIRE_OPTS);
    } catch {
    }
  }
  try {
    await live.conn.close();
  } catch {
  }
  appendAudit({
    event: "session_closed",
    session: live.key.split(":")[0],
    conn: live.connId,
    env: live.env,
    detail: reason
  });
}
async function retireAll(reason) {
  const pool = getPool();
  for (const live of [...pool.sessions.values()]) {
    await retireSession(pool, live, reason);
  }
}
var RETIRE_OPTS;
var init_retire = __esm({
  "src/session/retire.ts"() {
    "use strict";
    init_pool();
    init_audit();
    RETIRE_OPTS = { readonly: true, maxRows: 1, timeoutSec: 5 };
  }
});

// src/session/pool.ts
function getPool() {
  const g = globalThis;
  if (!g[POOL_SYM]) g[POOL_SYM] = { sessions: /* @__PURE__ */ new Map(), building: /* @__PURE__ */ new Map() };
  return g[POOL_SYM];
}
function poolKey(piSessionId, connId) {
  return `${piSessionId}:${connId}`;
}
async function acquire(cfg, dialect, piSessionId, execOpts) {
  const pool = getPool();
  const key = poolKey(piSessionId, cfg.id);
  const cur = pool.sessions.get(key);
  if (cur) {
    try {
      await cur.dialect.ping(cur.conn.client);
      cur.lastUsedAt = Date.now();
      return cur;
    } catch {
      await retireSession(pool, cur, "dead");
    }
  }
  const building = pool.building.get(key);
  if (building) return building;
  const p = (async () => {
    const conn = await dialect.openConnection(cfg, execOpts.timeoutSec * 1e3);
    const live = {
      key,
      connId: cfg.id,
      env: cfg.envTag ?? "dev",
      dialect,
      conn,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
      lastStmtAt: Date.now(),
      inTransaction: false,
      queue: Promise.resolve()
    };
    pool.sessions.set(key, live);
    appendAudit({ event: "session_open", session: piSessionId, conn: cfg.id, env: cfg.envTag });
    return live;
  })();
  pool.building.set(key, p);
  try {
    return await p;
  } finally {
    pool.building.delete(key);
  }
}
function peek(piSessionId, connId) {
  return getPool().sessions.get(poolKey(piSessionId, connId)) ?? null;
}
async function executeOnSession(live, stmts, opts) {
  live.lastUsedAt = Date.now();
  const run = enqueue(live, async () => {
    const result = await live.dialect.executeOn(live.conn.client, stmts, opts);
    trackTransaction(live, stmts);
    live.lastStmtAt = Date.now();
    return result;
  });
  return run;
}
function txIdleMs(live) {
  return Date.now() - live.lastStmtAt;
}
function enqueue(live, fn) {
  const run = live.queue.then(fn, fn);
  live.queue = run.then(
    () => void 0,
    () => void 0
  );
  return run;
}
function trackTransaction(live, stmts) {
  for (const s of stmts) {
    for (const kw of stripStatementsForTx(s)) {
      if (kw === "BEGIN" || kw === "START") live.inTransaction = true;
      else if (kw === "COMMIT" || kw === "ROLLBACK") live.inTransaction = false;
    }
  }
}
var POOL_SYM;
var init_pool = __esm({
  "src/session/pool.ts"() {
    "use strict";
    init_tx_track();
    init_audit();
    init_retire();
    POOL_SYM = /* @__PURE__ */ Symbol.for("pi.db.pool");
  }
});

// src/crypto/seal.ts
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
function connAad(c) {
  return Buffer.from(`${c.host}|${c.port}|${c.user}|${c.database}|${c.env}`, "utf8");
}
function sealSecret(key, password, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv: iv.toString("base64"), tag: tag.toString("base64"), ct: ct.toString("base64") };
}
function unsealSecret(key, box, aad) {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(box.iv, "base64"));
    decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(box.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(box.ct, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new SealError();
  }
}
function tryUnseal(key, box, aad) {
  try {
    unsealSecret(key, box, aad);
    return true;
  } catch {
    return false;
  }
}
var SealError;
var init_seal = __esm({
  "src/crypto/seal.ts"() {
    "use strict";
    SealError = class extends Error {
      constructor() {
        super("GCM authentication failed");
        this.name = "SealError";
      }
    };
  }
});

// src/config/connections.ts
import { existsSync, readFileSync as readFileSync2, renameSync, statSync, writeFileSync, openSync, closeSync, fsyncSync, mkdirSync as mkdirSync2 } from "node:fs";
import { randomBytes as randomBytes2 } from "node:crypto";
import { homedir as homedir2 } from "node:os";
import { dirname, join as join2 } from "node:path";
function loadConnections(path = CONNECTIONS_PATH) {
  let mtimeMs = null;
  try {
    mtimeMs = statSync(path).mtimeMs;
  } catch {
    mtimeMs = null;
  }
  if (cachedFile && cachedMtimeMs === mtimeMs && mtimeMs !== null) return cachedFile;
  if (!existsSync(path)) {
    return { version: 1, kdf: { algo: "scrypt", N: 32768, r: 8, p: 1, salt: "" }, connections: [] };
  }
  const raw = readFileSync2(path, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `pi-db-connections.json \u5185\u5BB9\u635F\u574F\uFF08\u4E0D\u662F\u5408\u6CD5 JSON\uFF09\uFF0C\u8BF7\u624B\u5DE5\u68C0\u67E5\uFF1A${path}\uFF08\u672C\u6269\u5C55\u4E0D\u4F1A\u81EA\u52A8\u6E05\u7A7A\u5B83\uFF09`
    );
  }
  if (parsed.version !== 1 || !Array.isArray(parsed.connections)) {
    throw new Error(`pi-db-connections.json \u7ED3\u6784\u4E0D\u7B26\uFF08version=${parsed.version}\uFF09\uFF0C\u8BF7\u624B\u5DE5\u68C0\u67E5\uFF1A${path}`);
  }
  cachedMtimeMs = mtimeMs;
  cachedFile = parsed;
  return parsed;
}
function atomicWrite(path, text) {
  const dir = dirname(path);
  mkdirSync2(dir, { recursive: true });
  const tmp = join2(dir, `.pi-db-connections.${process.pid}.tmp`);
  const fd = openSync(tmp, "w");
  try {
    writeFileSync(fd, text, "utf8");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}
function saveConnections(file, path = CONNECTIONS_PATH) {
  if (cachedMtimeMs !== null) {
    try {
      if (statSync(path).mtimeMs !== cachedMtimeMs) {
        throw new Error("pi-db-connections.json \u5DF2\u88AB\u5176\u4ED6\u8FDB\u7A0B\u4FEE\u6539\uFF0C\u8BF7\u91CD\u8BD5\u672C\u6B21\u64CD\u4F5C\uFF08\u5E76\u53D1\u5199\u4FDD\u62A4\uFF09");
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("\u5E76\u53D1\u5199\u4FDD\u62A4")) throw err;
    }
  }
  atomicWrite(path, JSON.stringify(file, null, "	") + "\n");
  try {
    cachedMtimeMs = statSync(path).mtimeMs;
  } catch {
    cachedMtimeMs = null;
  }
  cachedFile = file;
}
function upsertConnection(conn, path = CONNECTIONS_PATH) {
  const file = loadConnections(path);
  const idx = file.connections.findIndex((c) => c.id === conn.id);
  if (idx >= 0) file.connections[idx] = conn;
  else file.connections.push(conn);
  saveConnections(file, path);
}
function removeConnection(id, path = CONNECTIONS_PATH) {
  const file = loadConnections(path);
  const before = file.connections.length;
  file.connections = file.connections.filter((c) => c.id !== id);
  if (file.connections.length === before) return false;
  saveConnections(file, path);
  return true;
}
function getConnection(id, path = CONNECTIONS_PATH) {
  return loadConnections(path).connections.find((c) => c.id === id) ?? null;
}
function aadOf(c) {
  return connAad({ host: c.host, port: c.port, user: c.user, database: c.database, env: c.env });
}
function toConnConfig(c, password) {
  return {
    id: c.id,
    name: c.label,
    type: c.type,
    host: c.host,
    port: c.port,
    username: c.user,
    password,
    database: c.database,
    envTag: c.env,
    // 连接级只读的运行期形态：maxLevel=read 意味着该连接永远只接受查询
    forceReadonly: c.maxLevel === "read",
    extra: c.extra,
    createdAt: new Date(c.createdAt).toISOString()
  };
}
function newConnId(existing) {
  const taken = new Set(existing.map((c) => c.id));
  for (; ; ) {
    const id = `c_${randomBytes2(4).toString("hex")}`;
    if (!taken.has(id)) return id;
  }
}
var CONNECTIONS_PATH, cachedMtimeMs, cachedFile;
var init_connections = __esm({
  "src/config/connections.ts"() {
    "use strict";
    init_seal();
    CONNECTIONS_PATH = join2(homedir2(), ".pi", "agent", "pi-db-connections.json");
    cachedMtimeMs = null;
    cachedFile = null;
  }
});

// src/config/plugin.ts
import { existsSync as existsSync2, readFileSync as readFileSync3, mkdirSync as mkdirSync3, writeFileSync as writeFileSync2, renameSync as renameSync2 } from "node:fs";
import { homedir as homedir3 } from "node:os";
import { dirname as dirname2, join as join3 } from "node:path";
function defaultConfig() {
  return {
    version: 1,
    masterPasswordPersistence: "process",
    machineMaxAgeHours: 12,
    unlockPromptTimeoutSec: 180,
    unlockMaxFailStreak: 3,
    masterKeyIdleMinutes: 0,
    sessionIdleSec: 300,
    sessionMaxAgeSec: 1800,
    txIdleRollbackSec: 60,
    queryTimeoutSec: 20,
    maxRows: 200,
    confirmPolicy: "write",
    audit: { enabled: true, dir: AUDIT_DIR_DEFAULT }
  };
}
function loadConfig(path = CONFIG_PATH) {
  const def = defaultConfig();
  if (!existsSync2(path)) return def;
  try {
    const raw = JSON.parse(readFileSync3(path, "utf8"));
    return {
      ...def,
      ...raw,
      audit: { ...def.audit, ...raw.audit ?? {} },
      version: 1
    };
  } catch {
    return def;
  }
}
function saveConfig(cfg, path = CONFIG_PATH) {
  mkdirSync3(dirname2(path), { recursive: true });
  const tmp = join3(dirname2(path), `.pi-db-config.${process.pid}.tmp`);
  writeFileSync2(tmp, JSON.stringify(cfg, null, "	") + "\n", "utf8");
  renameSync2(tmp, path);
}
var CONFIG_PATH;
var init_plugin = __esm({
  "src/config/plugin.ts"() {
    "use strict";
    init_audit();
    CONFIG_PATH = join3(homedir3(), ".pi", "agent", "pi-db-config.json");
  }
});

// src/ui/frame.ts
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
function clipToWidth(line, width, ellipsis = "\u2026") {
  return visibleWidth(line) <= width ? line : truncateToWidth(line, width, ellipsis);
}
function padToWidth(line, width) {
  const w = visibleWidth(line);
  if (w === width) return line;
  if (w < width) return line + " ".repeat(width - w);
  return truncateToWidth(line, width);
}
function labeledTopBorder(width, theme, color, label, lead = 1) {
  const inner = Math.max(2, width - 2);
  const bc = (s) => theme.fg(color, s);
  const labelCells = visibleWidth(label);
  const rest = inner - 2 - lead - labelCells;
  if (rest < 1) return bc(`\u256D${"\u2500".repeat(inner)}\u256E`);
  return `${bc(`\u256D${"\u2500".repeat(lead)} `)}${label}${bc(` ${"\u2500".repeat(rest)}\u256E`)}`;
}
function drawFrame(lines, width, theme, color) {
  const inner = Math.max(2, width - 2);
  const bc = (s) => theme.fg(color, s);
  const side = bc("\u2502");
  const out = [bc(`\u256D${"\u2500".repeat(inner)}\u256E`)];
  for (const line of lines) {
    out.push(`${side}${padToWidth(line, inner)}${side}`);
  }
  out.push(bc(`\u2570${"\u2500".repeat(inner)}\u256F`));
  return out;
}
var OVERLAY_GEOM;
var init_frame = __esm({
  "src/ui/frame.ts"() {
    "use strict";
    OVERLAY_GEOM = { anchor: "center", width: 76, minWidth: 42, margin: 1 };
  }
});

// src/ui/secret-input.ts
import { CURSOR_MARKER, renderFakeCursor, Key, matchesKey } from "@earendil-works/pi-tui";
async function promptMasked(ctx, title, opts = {}) {
  if (!ctx.hasUI) return { kind: "cancel" };
  return ctx.ui.custom(
    (tui, theme, _kb, done) => new MaskedInput(tui, theme, title, opts, done).init(),
    {
      // auth：终端程序状态显示 pi 在等敏感输入
      blocked: { kind: "auth", message: title },
      overlay: true,
      overlayOptions: { ...OVERLAY_GEOM, width: 56, minWidth: 36 }
    }
  );
}
var MaskedInput;
var init_secret_input = __esm({
  "src/ui/secret-input.ts"() {
    "use strict";
    init_frame();
    MaskedInput = class {
      constructor(tui, theme, title, opts, done) {
        this.tui = tui;
        this.theme = theme;
        this.title = title;
        this.opts = opts;
        this.done = done;
      }
      tui;
      theme;
      title;
      opts;
      done;
      focused = true;
      chars = [];
      cached;
      timer;
      paste = false;
      init() {
        const sec = this.opts.timeoutSec ?? 0;
        if (sec > 0) {
          this.timer = setTimeout(() => this.finish({ kind: "timeout" }), sec * 1e3);
          this.timer.unref?.();
        }
        return {
          render: (w) => this.render(w),
          handleInput: (d) => this.handleInput(d),
          invalidate: () => {
            this.cached = void 0;
          },
          focused: this.focused
        };
      }
      finish(r) {
        if (this.timer) clearTimeout(this.timer);
        this.chars = [];
        this.done(r);
      }
      render(width) {
        const w = Math.max(36, Math.min(56, width));
        if (this.cached && this.cached.w === w) return this.cached.lines;
        const t = this.theme;
        const inner = w - 2;
        const min = this.opts.requireMin ?? 0;
        const dots = "\u2022".repeat(this.chars.length);
        const hint = this.opts.hint ?? "enter \u786E\u8BA4 \xB7 esc \u53D6\u6D88";
        const minNote = min > 0 ? this.chars.length >= min ? t.fg("success", ` \u2713 \u81F3\u5C11 ${min} \u4F4D`) : t.fg("warning", ` \u8FD8\u9700 ${min - this.chars.length} \u4F4D`) : "";
        const cursorCell = renderFakeCursor(this.chars.length > 0 ? " " : " ");
        const body = [
          "",
          clipToWidth(`  ${t.fg("accent", dots)}${CURSOR_MARKER}${cursorCell}${minNote ? `  ${minNote}` : ""}`, inner),
          "",
          clipToWidth(`  ${t.fg("muted", hint)}`, inner),
          ""
        ];
        const framed = drawFrame(body, w, t, "muted");
        framed[0] = labeledTopBorder(w, t, "muted", ` ${t.fg("accent", t.bold(this.title))} `, 1);
        this.cached = { w, lines: framed };
        return framed;
      }
      handleInput(data) {
        if (matchesKey(data, Key.escape)) {
          this.finish({ kind: "cancel" });
          return;
        }
        if (matchesKey(data, Key.enter)) {
          this.finish({ kind: "ok", value: this.chars.join("") });
          return;
        }
        if (matchesKey(data, Key.backspace)) {
          this.chars.pop();
          this.refresh();
          return;
        }
        if (data.includes("\x1B[200~")) {
          this.paste = true;
          data = data.replace(/\x1b\[200~/g, "");
          if (data.includes("\x1B[201~")) {
            this.paste = false;
            this.insert(data.replace(/\x1b\[201~/g, ""));
          } else {
            this.insert(data);
          }
          return;
        }
        if (this.paste) {
          if (data.includes("\x1B[201~")) {
            this.paste = false;
            this.insert(data.replace(/\x1b\[201~/g, ""));
          } else {
            this.insert(data);
          }
          return;
        }
        if (data.length === 1 && data >= " " && data !== "\x7F") {
          this.insert(data);
        }
      }
      insert(text) {
        for (const ch of text) {
          if (ch >= " " && ch !== "\x7F") this.chars.push(ch);
        }
        this.refresh();
      }
      refresh() {
        this.cached = void 0;
        this.tui.requestRender();
      }
    };
  }
});

// src/crypto/machine.ts
import { execFile } from "node:child_process";
import { existsSync as existsSync3, mkdirSync as mkdirSync4, readFileSync as readFileSync4, rmSync, writeFileSync as writeFileSync3 } from "node:fs";
import { homedir as homedir4 } from "node:os";
import { join as join4 } from "node:path";
import { promisify } from "node:util";
function ps(args, extraEnv) {
  return execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Security; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " + args.join(" ")],
    { timeout: 15e3, windowsHide: true, env: extraEnv ? { ...process.env, ...extraEnv } : process.env }
  );
}
async function machineProtect(plainB64) {
  const r = await ps(
    [
      `$in=[Environment]::GetEnvironmentVariable('PI_DB_MK'); if(-not $in){exit 2};`,
      `$b=[Convert]::FromBase64String($in);`,
      `$p=[Security.Cryptography.ProtectedData]::Protect($b,[byte[]]@(),[Security.Cryptography.DataProtectionScope]::CurrentUser);`,
      `[Convert]::ToBase64String($p)`
    ],
    { PI_DB_MK: plainB64 }
  ).catch((e) => {
    throw new Error(`DPAPI \u52A0\u5BC6\u5931\u8D25\uFF1A${e instanceof Error ? e.message : String(e)}`);
  });
  return r.stdout.trim();
}
async function machineUnprotect(blobB64) {
  const r = await ps([
    `$b=[Convert]::FromBase64String('${blobB64}');`,
    `$p=[Security.Cryptography.ProtectedData]::Unprotect($b,[byte[]]@(),[Security.Cryptography.DataProtectionScope]::CurrentUser);`,
    `[Convert]::ToBase64String($p)`
  ]).catch((e) => {
    throw new Error(`DPAPI \u89E3\u5BC6\u5931\u8D25\uFF1A${e instanceof Error ? e.message : String(e)}`);
  });
  return r.stdout.trim();
}
async function persistMachineKey(key) {
  const b64 = key.toString("base64");
  const blob = await machineProtect(b64);
  mkdirSync4(MACHINE_DIR, { recursive: true });
  const box = { version: 1, at: Date.now(), blob };
  writeFileSync3(MACHINE_FILE, JSON.stringify(box), "utf8");
}
async function tryRestoreMachineKey(maxAgeHours) {
  try {
    if (!existsSync3(MACHINE_FILE)) return null;
    const box = JSON.parse(readFileSync4(MACHINE_FILE, "utf8"));
    if (Date.now() - box.at > maxAgeHours * 36e5) return null;
    const b64 = await machineUnprotect(box.blob);
    return Buffer.from(b64, "base64");
  } catch {
    return null;
  }
}
function revokeMachineKey() {
  try {
    rmSync(MACHINE_FILE, { force: true });
  } catch {
  }
}
var execFileAsync, MACHINE_DIR, MACHINE_FILE;
var init_machine = __esm({
  "src/crypto/machine.ts"() {
    "use strict";
    execFileAsync = promisify(execFile);
    MACHINE_DIR = join4(process.env.LOCALAPPDATA ?? join4(homedir4(), "AppData", "Local"), "pi-db");
    MACHINE_FILE = join4(MACHINE_DIR, "mk.bin");
  }
});

// src/crypto/master.ts
import { randomBytes as randomBytes3, scrypt as scryptCb } from "node:crypto";
function scrypt(password, salt, keylen, opts) {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, opts, (err, key) => err ? reject(err) : resolve(key));
  });
}
function newKdfParams() {
  return { algo: "scrypt", N: 32768, r: 8, p: 1, salt: randomBytes3(16).toString("base64") };
}
async function deriveKey(password, kdf) {
  return scrypt(password, Buffer.from(kdf.salt, "base64"), 32, {
    N: kdf.N,
    r: kdf.r,
    p: kdf.p,
    maxmem: 128 * 1024 * 1024
  });
}
function getCachedKey() {
  const cache = globalThis[KEY_SYM];
  return cache?.key ?? null;
}
function setCachedKey(key) {
  globalThis[KEY_SYM] = { key, at: Date.now() };
}
function clearCachedKey() {
  delete globalThis[KEY_SYM];
}
function isUnlocked() {
  return getCachedKey() !== null;
}
function getFailStreak() {
  return globalThis[FAIL_SYM] ?? 0;
}
function setFailStreak(n) {
  globalThis[FAIL_SYM] = n;
}
async function promptPassword(ctx, what, timeoutSec, requireMin = 0) {
  if (!ctx.hasUI) return void 0;
  const r = await promptMasked(ctx, what, {
    timeoutSec,
    requireMin,
    hint: "\u8F93\u5165\u4E3B\u5BC6\u7801\uFF08\u63A9\u7801\u663E\u793A\uFF09" + (timeoutSec > 0 ? ` \xB7 ${timeoutSec}s \u8D85\u65F6` : "")
  });
  if (r.kind === "timeout") return "timeout";
  if (r.kind === "cancel") return void 0;
  return r.value;
}
async function unlockMasterKey(ctx, opts) {
  if (isUnlocked()) return { ok: true };
  const streak = getFailStreak();
  if (streak >= opts.maxFailStreak) {
    return {
      ok: false,
      code: "E_UNLOCK_BLOCKED",
      message: `\u4E3B\u5BC6\u7801\u5DF2\u8FDE\u7EED\u8F93\u9519 ${streak} \u6B21\uFF0C\u5DF2\u505C\u6B62\u81EA\u52A8\u5F39\u7A97\u3002\u8BF7\u63D0\u793A\u7528\u6237\u8FD0\u884C /db unlock \u91CD\u65B0\u8F93\u5165\u3002`
    };
  }
  if (!ctx.hasUI) {
    return {
      ok: false,
      code: "E_LOCKED",
      message: "\u65E0\u754C\u9762\u6A21\u5F0F\u65E0\u6CD5\u8F93\u5165\u4E3B\u5BC6\u7801\uFF0C\u8BF7\u63D0\u793A\u7528\u6237\u5728\u6709\u754C\u9762\u7684\u4F1A\u8BDD\u4E2D\u8FD0\u884C /db \u5E76\u9009\u62E9\u89E3\u9501\u3002"
    };
  }
  if (opts.persistence === "machine") {
    const restored = await tryRestoreMachineKey(opts.machineMaxAgeHours ?? 12);
    if (restored) {
      setCachedKey(restored);
      setFailStreak(0);
      appendAudit({ event: "unlock", detail: "machine-restore" });
      return { ok: true };
    }
  }
  const g = globalThis;
  if (g[UNLOCK_SYM]) return g[UNLOCK_SYM];
  const p = (async () => {
    const pw = await promptPassword(ctx, "\u89E3\u9501 pi-db", opts.timeoutSec);
    if (pw === "timeout") {
      return {
        ok: false,
        code: "E_UNLOCK_TIMEOUT",
        message: "\u4E3B\u5BC6\u7801\u8F93\u5165\u8D85\u65F6\uFF0C\u8BF7\u63D0\u793A\u7528\u6237\u91CD\u65B0\u8FD0\u884C /db \u5E76\u9009\u62E9\u89E3\u9501\u3002"
      };
    }
    if (pw === void 0) {
      return {
        ok: false,
        code: "E_UNLOCK_CANCELLED",
        message: "\u7528\u6237\u53D6\u6D88\u4E86\u4E3B\u5BC6\u7801\u8F93\u5165\u3002\u8BF7\u8BE2\u95EE\u7528\u6237\u662F\u5426\u7EE7\u7EED\uFF0C\u4E0D\u8981\u81EA\u884C\u91CD\u8BD5\u3002"
      };
    }
    const key = await deriveKey(pw, opts.kdf);
    if (opts.probe) {
      if (!tryUnseal(key, opts.probe.box, opts.probe.aad)) {
        const n = getFailStreak() + 1;
        setFailStreak(n);
        appendAudit({ event: "unlock_failed", detail: `failStreak=${n}` });
        return {
          ok: false,
          code: "E_MASTER_WRONG",
          message: "\u4E3B\u5BC6\u7801\u9519\u8BEF\uFF0C\u8BF7\u4E0D\u8981\u81EA\u52A8\u91CD\u8BD5\u3002\u8BF7\u63D0\u793A\u7528\u6237\u91CD\u65B0\u8F93\u5165" + (n >= opts.maxFailStreak ? "\uFF08\u5DF2\u8FDE\u7EED\u5931\u8D25\uFF0C\u9700\u8FD0\u884C /db unlock\uFF09" : "") + "\u3002\u82E5\u786E\u8BA4\u5BC6\u7801\u65E0\u8BEF\uFF0C\u5219\u53EF\u80FD\u662F\u8FDE\u63A5\u914D\u7F6E\u88AB\u7BE1\u6539\uFF08AAD \u6821\u9A8C\u5931\u8D25\uFF09\u3002"
        };
      }
    }
    setCachedKey(key);
    setFailStreak(0);
    appendAudit({ event: "unlock" });
    if (opts.persistence === "machine") {
      void persistMachineKey(key).catch(() => void 0);
    }
    return { ok: true };
  })();
  g[UNLOCK_SYM] = p;
  try {
    return await p;
  } finally {
    delete g[UNLOCK_SYM];
  }
}
function lockNow() {
  clearCachedKey();
  setFailStreak(0);
  revokeMachineKey();
}
var KEY_SYM, FAIL_SYM, UNLOCK_SYM;
var init_master = __esm({
  "src/crypto/master.ts"() {
    "use strict";
    init_seal();
    init_audit();
    init_secret_input();
    init_machine();
    KEY_SYM = /* @__PURE__ */ Symbol.for("pi.db.masterKey");
    FAIL_SYM = /* @__PURE__ */ Symbol.for("pi.db.unlockFailStreak");
    UNLOCK_SYM = /* @__PURE__ */ Symbol.for("pi.db.unlockPromise");
  }
});

// src/guard/sanitize.ts
function sanitizeMessage(msg) {
  return msg.replace(/([A-Za-z][A-Za-z0-9+.-]*):\/\/\S+@\S+/g, "$1://***@***").replace(/\b(password|passwd|pwd)\s*=\s*("[^"]*"|'[^']*'|[^\s,;)]*)/gi, "$1=***").replace(/--(password|passwd|pwd)\s+\S+/gi, "--$1 ***");
}
function sanitizeConnRefs(msg, conn) {
  let out = msg;
  for (const lit of [conn.host, `${conn.host}:${conn.port}`, `${conn.port}`, conn.user]) {
    if (lit && lit.length >= 2) {
      out = out.split(lit).join("***");
    }
  }
  return out;
}
function sanitizeError(err, conn) {
  const raw = err instanceof Error ? err.message : String(err);
  let out = sanitizeMessage(raw);
  if (conn) out = sanitizeConnRefs(out, conn);
  const code = err?.code;
  if (code) out = `[${code}] ${out}`;
  return out;
}
var init_sanitize = __esm({
  "src/guard/sanitize.ts"() {
    "use strict";
  }
});

// src/tools/common.ts
function toolEnv(ctx) {
  const settings2 = loadConfig();
  const conns = loadConnections();
  const scope = readScope(ctx);
  const sessionId = ctx.sessionManager.getSessionId();
  return {
    settings: settings2,
    conns,
    scope,
    sessionId,
    execOpts: { readonly: true, maxRows: settings2.maxRows, timeoutSec: settings2.queryTimeoutSec }
  };
}
function textOut(text, details = {}) {
  return { content: [{ type: "text", text }], details };
}
function errorOut(e) {
  return { content: [{ type: "text", text: `\u9519\u8BEF ${e.code}: ${e.message}` }], details: { code: e.code }, isError: true };
}
async function obtainSession(env, ctx, conn) {
  const existing = peek(env.sessionId, conn.id);
  if (existing) return { ok: true, live: existing };
  if (!env.conns.kdf.salt) {
    return { ok: false, error: errorOut({ code: "E_NOT_INITIALIZED", message: "" }) };
  }
  let key = getCachedKey();
  if (!key) {
    const probe = env.conns.connections[0] ? { box: env.conns.connections[0].secret, aad: aadOf(env.conns.connections[0]) } : null;
    const unlock = await unlockMasterKey(ctx, {
      kdf: env.conns.kdf,
      probe,
      timeoutSec: env.settings.unlockPromptTimeoutSec,
      maxFailStreak: env.settings.unlockMaxFailStreak
    });
    if (!unlock.ok) return { ok: false, error: errorOut({ code: unlock.code, message: unlock.message }) };
    key = getCachedKey();
    if (!key) return { ok: false, error: errorOut({ code: "E_LOCKED", message: "" }) };
  }
  let password;
  try {
    password = unsealSecret(key, conn.secret, aadOf(conn));
  } catch (err) {
    if (err instanceof SealError) {
      return {
        ok: false,
        error: errorOut({
          code: "E_MASTER_WRONG",
          message: "\u8BE5\u8FDE\u63A5\u7684\u5BC6\u6587\u4E0E\u5F53\u524D\u4E3B\u5BC6\u7801/AAD \u4E0D\u5339\u914D\uFF1A\u8981\u4E48\u4E3B\u5BC6\u7801\u9519\u8BEF\uFF0C\u8981\u4E48\u8FDE\u63A5\u5B9A\u4E49\uFF08host/port/user/database/env\uFF09\u5728\u52A0\u5BC6\u540E\u88AB\u7BE1\u6539\u3002\u8BF7\u7528\u6237\u8FD0\u884C /db \u91CD\u65B0\u8F93\u5165\u4E3B\u5BC6\u7801\u6216\u91CD\u65B0\u7F16\u8F91\u8BE5\u8FDE\u63A5\u3002"
        })
      };
    }
    throw err;
  }
  const dialect = registry.get(conn.type);
  if (!dialect) {
    return { ok: false, error: errorOut({ code: "E_UNKNOWN_CONN", message: `\u4E0D\u652F\u6301\u7684\u6570\u636E\u5E93\u7C7B\u578B\uFF1A${conn.type}\uFF08\u672C\u7248\u672C\u652F\u6301 mysql\uFF09` }) };
  }
  const cfg = toConnConfig(conn, password);
  try {
    const live = await acquire(cfg, dialect, env.sessionId, env.execOpts);
    return { ok: true, live };
  } catch (err) {
    return {
      ok: false,
      error: errorOut({
        code: "E_CONN_FAILED",
        // 脱敏：不含 host/user/DSN（sanitizeError 剥连接身份字面量）
        message: `\uFF08${dialect.label}\uFF09${sanitizeError(err, { host: conn.host, port: conn.port, user: conn.user })}`
      })
    };
  }
}
function formatQueryResult(conn, result, maxRows) {
  const envTag2 = `conn=${conn.label}, env=${conn.env}`;
  if (!result.success) {
    return `\u6267\u884C\u5931\u8D25 (${envTag2}, ${result.duration ?? "?"}): ${result.error ?? "\u672A\u77E5\u9519\u8BEF"}`;
  }
  const cols = result.columns ?? [];
  if (cols.length === 0) {
    return `\u5199\u5165\u5B8C\u6210 (${envTag2}, ${result.duration ?? "?"}, \u5F71\u54CD ${result.rowCount ?? 0} \u884C)`;
  }
  const lines = [];
  lines.push(`\u67E5\u8BE2\u5B8C\u6210 (${envTag2}, ${result.duration ?? "?"}, ${result.rowCount ?? 0} \u884C${result.truncated ? `\uFF0C\u5DF2\u622A\u53D6\u524D ${maxRows} \u884C` : ""})`);
  lines.push(`\u5217: ${cols.join(" | ")}`);
  lines.push("--------------------------------");
  for (const row of result.rows ?? []) {
    lines.push(row.map((cell) => cell === null ? "NULL" : String(cell)).join(" | "));
  }
  if (result.truncated) {
    lines.push(`\uFF08\u7ED3\u679C\u8D85\u8FC7 maxRows=${maxRows} \u5DF2\u622A\u65AD\uFF1B\u5982\u9700\u5168\u90E8\u8BF7\u52A0 LIMIT \u6216\u63D0\u793A\u7528\u6237\u8C03\u5927 /db \u8BBE\u7F6E\u4E2D\u7684 maxRows\uFF09`);
  }
  return lines.join("\n");
}
var init_common = __esm({
  "src/tools/common.ts"() {
    "use strict";
    init_connections();
    init_plugin();
    init_scope();
    init_master();
    init_seal();
    init_pool();
    init_dialect();
    init_sanitize();
  }
});

// src/tools/db-connections.ts
var dbConnectionsTool;
var init_db_connections = __esm({
  "src/tools/db-connections.ts"() {
    "use strict";
    init_build();
    init_permission();
    init_pool();
    init_common();
    dbConnectionsTool = {
      name: "db_connections",
      label: "DB \u8FDE\u63A5",
      description: "\u5217\u51FA\u672C\u4F1A\u8BDD\u53EF\u7528\u7684\u6570\u636E\u5E93\u8FDE\u63A5\u53CA\u5176\u751F\u6548\u6743\u9650\u3002\u5199\u64CD\u4F5C\u9700\u8981\u7528\u6237\u5728 /db \u4E2D\u52FE\u9009\u5199\u6743\u9650\u3002\u65E0\u53C2\u6570\u3002",
      promptSnippet: "\u5217\u51FA\u672C\u4F1A\u8BDD\u53EF\u7528\u7684\u6570\u636E\u5E93\u8FDE\u63A5\u4E0E\u6743\u9650",
      promptGuidelines: [
        "Use db_connections to discover which database connections are available in this session before any db_execute/db_schema call."
      ],
      parameters: typebox_exports.Object({}),
      async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
        const env = toolEnv(ctx);
        const lines = [];
        for (const entry of env.scope) {
          const conn = env.conns.connections.find((c) => c.id === entry.id);
          if (!conn) continue;
          const level = effectiveLevel(conn, entry);
          if (level === null) continue;
          const live = peek(env.sessionId, conn.id);
          const lock = conn.env === "prod" ? "\u{1F512}PROD\u53EA\u8BFB" : "";
          const levelDesc = level === "write" ? "\u8BFB\u5199" : "\u53EA\u8BFB";
          lines.push(
            `- ${conn.id}\uFF08${conn.label}\uFF09[${conn.type}] \u73AF\u5883:${conn.env} \u6743\u9650:${levelDesc}${lock ? ` ${lock}` : ""}` + (live ? ` \xB7 \u4F1A\u8BDD\u5728\u7EBF\uFF08\u53E5\u67C4 ${conn.id}\uFF0C\u7A7A\u95F2 ${Math.round((Date.now() - live.lastUsedAt) / 1e3)}s\uFF09` : " \xB7 \u4F1A\u8BDD\u672A\u5EFA\u7ACB\uFF08\u9996\u6B21\u67E5\u8BE2\u65F6\u81EA\u52A8\u5EFA\u7ACB\uFF09")
          );
        }
        const body = lines.length === 0 ? "\u672C\u4F1A\u8BDD\u672A\u52FE\u9009\u4EFB\u4F55\u8FDE\u63A5\u3002\u8BF7\u7528\u6237\u8FD0\u884C /db \u52FE\u9009\uFF08use\uFF09\u8FDE\u63A5\u540E\uFF0C\u6570\u636E\u5E93\u5DE5\u5177\u624D\u53EF\u7528\u3002" : lines.join("\n");
        const hint = env.scope.some((e) => e.level === "read") ? "\n\u63D0\u793A\uFF1A\u5199\u64CD\u4F5C\u9700\u7528\u6237\u5728 /db \u4E2D\u628A\u8BE5\u8FDE\u63A5\u52FE\u9009\u4E3A\u5199\uFF08use <id>:write\uFF09\u3002\u751F\u4EA7\u73AF\u5883\uFF08PROD\uFF09\u8FDE\u63A5\u7269\u7406\u7981\u5199\u3002" : "";
        return textOut(`\u672C\u4F1A\u8BDD\u53EF\u7528\u8FDE\u63A5\uFF1A
${body}${hint}`, {
          count: lines.length,
          poolSize: [...new Set(env.scope.map((e) => poolKey(env.sessionId, e.id)))].length
        });
      }
    };
  }
});

// src/guard/readonly-sql.ts
function decide(verdict, confirm, highRisk = false) {
  if (!verdict.ok) return "deny";
  if (confirm === "always") return "confirm";
  if (confirm === "never") return highRisk ? "confirm" : "run";
  if (verdict.isWrite) return "confirm";
  return "run";
}
function writeRequiresReason(verdict, reason) {
  return verdict.ok === true && verdict.isWrite === true && !(typeof reason === "string" && reason.trim() !== "");
}
var init_readonly_sql = __esm({
  "src/guard/readonly-sql.ts"() {
    "use strict";
  }
});

// src/errors.ts
function toolError(code, extra) {
  return { code, message: ERR_MESSAGES[code] + (extra ? `
${extra}` : "") };
}
var ERR_MESSAGES;
var init_errors = __esm({
  "src/errors.ts"() {
    "use strict";
    ERR_MESSAGES = {
      E_NOT_SELECTED: "\u8BE5\u8FDE\u63A5\u672A\u5728\u672C\u4F1A\u8BDD\u52FE\u9009\uFF0C\u5DE5\u5177\u4E0D\u53EF\u89C1\u3002\u8BF7\u7528\u6237\u8FD0\u884C /db \u52FE\u9009\u8FDE\u63A5\uFF08u\uFF09\u3002",
      E_LOCKED: "\u4E3B\u5BC6\u7801\u672A\u89E3\u9501\u4E14\u5F53\u524D\u65E0\u754C\u9762\u53EF\u8F93\u5165\u3002\u8BF7\u63D0\u793A\u7528\u6237\u91CD\u65B0\u8FD0\u884C /db \u5E76\u9009\u62E9\u89E3\u9501\uFF08k\uFF09\u3002",
      E_UNLOCK_CANCELLED: "\u7528\u6237\u53D6\u6D88\u4E86\u4E3B\u5BC6\u7801\u8F93\u5165\u3002\u8BF7\u8BE2\u95EE\u7528\u6237\u662F\u5426\u7EE7\u7EED\uFF0C\u4E0D\u8981\u81EA\u884C\u91CD\u8BD5\u3002",
      E_UNLOCK_TIMEOUT: "\u4E3B\u5BC6\u7801\u8F93\u5165\u8D85\u65F6\u3002\u8BF7\u63D0\u793A\u7528\u6237\u91CD\u65B0\u8FD0\u884C /db \u5E76\u9009\u62E9\u89E3\u9501\uFF08k\uFF09\u3002",
      E_MASTER_WRONG: "\u4E3B\u5BC6\u7801\u9519\u8BEF\uFF0C\u8BF7\u4E0D\u8981\u81EA\u52A8\u91CD\u8BD5\u3002\u8BF7\u63D0\u793A\u7528\u6237\u91CD\u65B0\u8F93\u5165\u4E3B\u5BC6\u7801\u3002",
      E_UNLOCK_BLOCKED: "\u4E3B\u5BC6\u7801\u8FDE\u7EED\u9519\u8BEF\u6B21\u6570\u8FC7\u591A\uFF0C\u5DF2\u505C\u6B62\u81EA\u52A8\u5F39\u7A97\u3002\u8BF7\u63D0\u793A\u7528\u6237\u8FD0\u884C /db \u624B\u52A8\u89E3\u9501\u3002",
      E_READONLY_PROD: "\u8BE5\u8FDE\u63A5\u4E3A\u751F\u4EA7\u73AF\u5883\uFF08PROD\uFF09\uFF0C\u5199\u6743\u9650\u5DF2\u88AB\u7981\u7528\u4E14\u4E0D\u53EF\u5F00\u542F\u3002",
      E_READONLY_CONN: "\u8BE5\u8FDE\u63A5\u88AB\u9650\u5B9A\u4E3A\u53EA\u8BFB\uFF08maxLevel=read\uFF09\u3002",
      E_READONLY_SESSION: "\u5F53\u524D\u4F1A\u8BDD\u4EC5\u6388\u4E88\u8BE5\u8FDE\u63A5\u8BFB\u6743\u9650\u3002\u8BF7\u7528\u6237\u8FD0\u884C /db \u2192 u \u52FE\u9009\u8FDE\u63A5\uFF0C\u5E76\u6309\u7A7A\u683C\u628A\u8BE5\u8FDE\u63A5\u5207\u5230\u5199\u3002",
      E_REASON_REQUIRED: "\u5199\u64CD\u4F5C\u9700\u8BF4\u660E\u52A8\u673A\u4E0E\u5F71\u54CD\u8303\u56F4\uFF08reason \u53C2\u6570\u5FC5\u586B\uFF09\u3002",
      E_SQL_BLOCKED: "\u8BE5\u8BED\u53E5\u88AB\u786C\u7981\u7528\uFF08DROP TABLE/DATABASE/SCHEMA \u7B49\u6C38\u7981\u8BED\u53E5\uFF09\u3002",
      E_NO_UI: "\u5F53\u524D\u65E0\u754C\u9762\uFF0C\u65E0\u6CD5\u5F39\u51FA\u786E\u8BA4\u6846\u3002\u5199\u64CD\u4F5C\u9700\u8981\u6709\u754C\u9762\u7684\u4F1A\u8BDD\u3002",
      E_WRITE_CANCELLED: "\u7528\u6237\u62D2\u7EDD\u4E86\u8FD9\u6B21\u5199\u64CD\u4F5C\u3002",
      E_SESSION_EXPIRED: "\u6570\u636E\u5E93\u4F1A\u8BDD\u5DF2\u56DE\u6536\uFF0C\u6B63\u5728\u81EA\u52A8\u91CD\u5EFA\uFF08\u901A\u5E38\u65E0\u9700\u5173\u6CE8\uFF09\u3002",
      E_CONN_FAILED: "\u8FDE\u63A5\u6570\u636E\u5E93\u5931\u8D25\u3002\u8BF7\u68C0\u67E5\u8BE5\u8FDE\u63A5\u7684\u76EE\u6807\u662F\u5426\u53EF\u8FBE\uFF08\u9519\u8BEF\u8BE6\u60C5\u5DF2\u8131\u654F\uFF09\u3002",
      E_QUERY_TIMEOUT: "\u67E5\u8BE2\u8D85\u65F6\u3002\u5EFA\u8BAE\u7F29\u5C0F\u8303\u56F4\u6216\u52A0 LIMIT\u3002",
      E_UNKNOWN_CONN: "\u8FDE\u63A5 ID \u4E0D\u5B58\u5728\u3002\u8BF7\u8C03\u7528 db_connections \u67E5\u770B\u672C\u4F1A\u8BDD\u53EF\u7528\u8FDE\u63A5\u3002",
      E_NOT_INITIALIZED: "pi-db \u5C1A\u672A\u521D\u59CB\u5316\uFF08\u6CA1\u6709\u4EFB\u4F55\u8FDE\u63A5\u5B9A\u4E49\uFF09\u3002\u8BF7\u63D0\u793A\u7528\u6237\u8FD0\u884C /db add \u6DFB\u52A0\u8FDE\u63A5\u3002",
      E_BAD_PARAMS: "\u53C2\u6570\u4E0D\u5408\u6CD5\u3002"
    };
  }
});

// src/tools/db-execute.ts
import { Text } from "@earendil-works/pi-tui";
var dbExecuteTool;
var init_db_execute = __esm({
  "src/tools/db-execute.ts"() {
    "use strict";
    init_build();
    init_audit();
    init_permission();
    init_readonly_sql();
    init_common();
    init_pool();
    init_dialect();
    init_sql_text();
    init_connections();
    init_sanitize();
    init_errors();
    dbExecuteTool = {
      name: "db_execute",
      label: "\u6267\u884C SQL",
      description: "\u5728\u6307\u5B9A\u8FDE\u63A5\u4E0A\u6267\u884C SQL\u3002connection \u53D6 db_connections \u8FD4\u56DE\u7684 id\u3002sql \u53EA\u63A5\u53D7\u5B57\u7B26\u4E32\u6570\u7EC4\uFF1A\u6BCF\u4E2A\u5143\u7D20\u5FC5\u987B\u662F\u4E00\u6761\u5B8C\u6574\u8BED\u53E5\uFF08\u5143\u7D20\u5185\u542B\u591A\u6761\u4F1A\u88AB\u62D2\u7EDD\uFF09\uFF1B\u591A\u6761\u65F6\u6309\u987A\u5E8F\u4E32\u884C\u6267\u884C\uFF0C\u5168\u90E8\u7ED3\u679C\u6309 [\u5E8F\u53F7/\u603B\u6570] \u8FD4\u56DE\uFF0C\u4EFB\u4E00\u6761\u5931\u8D25\u5373\u4E2D\u6B62\u5E76\u7ED9\u51FA\u65AD\u70B9\u3002\u53EA\u8BFB\u8FDE\u63A5\u53EA\u63A5\u53D7\u67E5\u8BE2\u8BED\u53E5\uFF08SELECT/SHOW/DESCRIBE/EXPLAIN \u7B49\uFF09\uFF1B\u5199\u64CD\u4F5C\uFF08INSERT/UPDATE/DELETE/DDL/\u4E8B\u52A1\uFF09\u5FC5\u987B\u63D0\u4F9B reason\uFF08\u52A8\u673A\u4E0E\u5F71\u54CD\u8303\u56F4\uFF09\uFF0C\u5E76\u7ECF\u7528\u6237\u786E\u8BA4\u3002DROP \u8BED\u53E5\u88AB\u786C\u7981\u3002",
      promptGuidelines: [
        "Use db_execute for database queries. Check db_connections first for available connection ids and their permission levels.",
        "db_execute sql is an array; each element must be exactly one statement. Multi-statement runs return numbered results.",
        "db_execute write operations require a reason explaining motivation and impact scope."
      ],
      parameters: typebox_exports.Object({
        connection: typebox_exports.String({ description: "\u8FDE\u63A5 ID\uFF08\u53D6 db_connections \u8FD4\u56DE\u7684 id\uFF09" }),
        sql: typebox_exports.Array(typebox_exports.String({ description: "\u4E00\u6761\u5B8C\u6574 SQL \u8BED\u53E5\uFF08\u4E0D\u8981\u5728\u5143\u7D20\u5185\u585E\u591A\u6761\uFF09" }), { description: "\u8981\u6267\u884C\u7684\u8BED\u53E5\u6570\u7EC4\uFF0C\u6309\u987A\u5E8F\u4E32\u884C\u6267\u884C", minItems: 1 }),
        reason: typebox_exports.Optional(typebox_exports.String({ description: "\u5199\u64CD\u4F5C\u5FC5\u586B\uFF1A\u52A8\u673A\u4E0E\u5F71\u54CD\u8303\u56F4" }))
      }),
      // TUI 头部行：id 反查 label 展示（参数展开区的 connection: <id> 是原始入参，保留）
      renderCall(args, theme, _context) {
        const text = new Text("", 0, 0);
        const connId = args.connection ?? "";
        let content = theme.fg("toolTitle", theme.bold("db_execute "));
        const found = loadConnections().connections.find((c) => c.id === connId);
        content += theme.fg("muted", found?.label ?? connId);
        const n = args.sql?.length ?? 0;
        if (n > 1) content += theme.fg("dim", ` \xB7 ${n} \u6761\u8BED\u53E5`);
        text.setText(content);
        return text;
      },
      async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
        const env = toolEnv(ctx);
        const auditBase = { session: env.sessionId };
        const conn = env.conns.connections.find((c) => c.id === params.connection);
        const scopeEntry = env.scope.find((e) => e.id === params.connection);
        if (!conn) {
          const visible = env.scope.map((e) => e.id).join(", ");
          return errorOut({ code: "E_UNKNOWN_CONN", message: visible ? `\u672C\u4F1A\u8BDD\u53EF\u89C1\u7684\u8FDE\u63A5\uFF1A${visible}` : "\u672C\u4F1A\u8BDD\u672A\u52FE\u9009\u4EFB\u4F55\u8FDE\u63A5\uFF0C\u8BF7\u7528\u6237\u8FD0\u884C /db \u52FE\u9009\u3002" });
        }
        const level = effectiveLevel(conn, scopeEntry);
        if (level === null) {
          return errorOut(toolError("E_NOT_SELECTED"));
        }
        for (let i = 0; i < params.sql.length; i++) {
          const inner = splitStatements(params.sql[i]);
          if (inner.length === 0) {
            return errorOut({ code: "E_BAD_PARAMS", message: `\u5143\u7D20 ${i + 1} \u4E3A\u7A7A\u8BED\u53E5\uFF0C\u8BF7\u53BB\u6389\u7A7A\u5143\u7D20` });
          }
          if (inner.length > 1) {
            return errorOut({
              code: "E_BAD_PARAMS",
              message: `\u5143\u7D20 ${i + 1} \u5B9E\u9645\u5305\u542B ${inner.length} \u6761\u8BED\u53E5\uFF08\u53EF\u80FD\u628A\u542B\u5206\u53F7\u7684\u5B57\u7B26\u4E32\u5B57\u9762\u91CF\u62C6\u5F00\u4E86\uFF09\u3002\u591A\u6761 SQL \u8BF7\u62C6\u6210\u6570\u7EC4\u7684\u591A\u4E2A\u5143\u7D20\uFF1B\u5B57\u9762\u91CF\u5185\u7684\u5206\u53F7\u4FDD\u6301\u5728\u540C\u4E00\u5143\u7D20\u5185\u5373\u53EF\u5B89\u5168\u6267\u884C`
            });
          }
        }
        const dialect = registry.get(conn.type);
        if (!dialect) return errorOut({ code: "E_UNKNOWN_CONN", message: `\u4E0D\u652F\u6301\u7684\u6570\u636E\u5E93\u7C7B\u578B\uFF1A${conn.type}\uFF08\u672C\u7248\u672C\u652F\u6301 mysql\uFF09` });
        const joined = params.sql.join("; ");
        const verdict = dialect.isAllowed(joined, level === "read");
        if (!verdict.ok) {
          const isDrop = verdict.summary?.startsWith("DROP") ?? false;
          if (isDrop) {
            appendAudit({ ...auditBase, event: "write_denied", conn: conn.id, env: conn.env, level, sql: joined.slice(0, 200), detail: "DROP \u786C\u7981" });
            return errorOut(toolError("E_SQL_BLOCKED"));
          }
          const why = readonlyReason(conn);
          if (why === "prod") {
            appendAudit({ ...auditBase, event: "denied_write", conn: conn.id, env: "prod", level, sql: joined.slice(0, 200) });
            return errorOut(toolError("E_READONLY_PROD"));
          }
          appendAudit({ ...auditBase, event: "write_denied", conn: conn.id, env: conn.env, level, sql: joined.slice(0, 200), detail: `reason=${why}` });
          return errorOut(toolError(why === "conn" ? "E_READONLY_CONN" : "E_READONLY_SESSION"));
        }
        if (writeRequiresReason(verdict, params.reason)) {
          return errorOut(toolError("E_REASON_REQUIRED"));
        }
        if (verdict.isWrite) {
          const action = decide(verdict, env.settings.confirmPolicy, verdict.highRisk);
          if (action === "confirm") {
            if (!ctx.hasUI) {
              appendAudit({ ...auditBase, event: "write_denied", conn: conn.id, env: conn.env, level, sql: joined.slice(0, 200), detail: "no-ui" });
              return errorOut(toolError("E_NO_UI"));
            }
            const riskTag = verdict.highRisk ? "\u3010\u9AD8\u98CE\u9669\u3011" : "";
            const preview = joined.length > 500 ? joined.slice(0, 500) + "\u2026" : joined;
            const confirmed = await ctx.ui.confirm(
              `${riskTag}\u5199\u64CD\u4F5C\u786E\u8BA4\uFF08\u8FDE\u63A5 ${conn.id}\uFF0C\u73AF\u5883 ${conn.env.toUpperCase()}\uFF09`,
              `\u7406\u7531\uFF1A${params.reason ?? ""}
\u8BED\u53E5\uFF1A${verdict.summary ?? ""}

${preview}

\u786E\u8BA4\u6267\u884C\uFF1F\uFF08Esc/\u53D6\u6D88 = \u62D2\u7EDD\uFF09`
            );
            if (!confirmed) {
              appendAudit({ ...auditBase, event: "write_denied", conn: conn.id, env: conn.env, level, sql: joined.slice(0, 200), reason: params.reason, detail: "user-rejected" });
              return errorOut(toolError("E_WRITE_CANCELLED"));
            }
            appendAudit({ ...auditBase, event: "write_confirmed", conn: conn.id, env: conn.env, level, sql: joined, reason: params.reason });
          }
        }
        const sessionRes = await obtainSession(env, ctx, conn);
        if (!sessionRes.ok) return sessionRes.error;
        const batch = await executeOnSession(sessionRes.live, params.sql, {
          ...env.execOpts,
          readonly: level === "read"
        });
        if (verdict.isWrite) {
          appendAudit({
            ...auditBase,
            event: "write_executed",
            conn: conn.id,
            env: conn.env,
            level,
            sql: joined,
            reason: params.reason,
            rows: batch.results.reduce((n, r) => n + (r.result.rowCount ?? 0), 0),
            ok: batch.success
          });
        }
        if (!batch.success) {
          const safe = sanitizeError(batch.error ?? "\u672A\u77E5\u9519\u8BEF", { host: conn.host, port: conn.port, user: conn.user });
          const donePart = batch.results.length > 0 ? `
\u5DF2\u6267\u884C ${batch.results.length}/${params.sql.length} \u6761\uFF08autocommit\uFF0C\u4E0D\u56DE\u6EDA\uFF09\uFF1A
` + batch.results.map((r) => `  [${r.index}] ${formatQueryResult(conn, r.result, env.settings.maxRows)}`).join("\n") : "";
          const skipped = params.sql.length - batch.results.length - 1;
          const isTimeout = /timeout|max_execution_time|interrupted/i.test(safe);
          return {
            ...textOut(
              `\u6267\u884C\u5931\u8D25 (conn=${conn.label}, env=${conn.env}, ${batch.duration}, \u65AD\u70B9 [${batch.failedAt}/${params.sql.length}]): ${safe}` + (isTimeout ? "\n\u5EFA\u8BAE\u7F29\u5C0F\u8303\u56F4\u6216\u52A0 LIMIT\u3002" : "") + donePart + (skipped > 0 ? `
\u672A\u6267\u884C\uFF1A\u65AD\u70B9\u4E4B\u540E\u7684 ${skipped} \u6761` : ""),
              { code: isTimeout ? "E_QUERY_TIMEOUT" : "E_EXEC_FAILED" }
            ),
            isError: true
          };
        }
        if (params.sql.length === 1) {
          return textOut(formatQueryResult(conn, batch.results[0].result, env.settings.maxRows), {
            truncated: batch.results[0].result.truncated ?? false,
            rowCount: batch.results[0].result.rowCount ?? 0
          });
        }
        const multi = batch.results.map((r) => `[${r.index}/${params.sql.length}] ${formatQueryResult(conn, r.result, env.settings.maxRows)}`).join("\n");
        return textOut(multi, { truncated: batch.results.some((r) => r.result.truncated) });
      }
    };
  }
});

// src/tools/db-schema.ts
var dbSchemaTool;
var init_db_schema = __esm({
  "src/tools/db-schema.ts"() {
    "use strict";
    init_build();
    init_permission();
    init_common();
    init_dialect();
    init_connections();
    dbSchemaTool = {
      name: "db_schema",
      label: "DB \u7ED3\u6784",
      description: "\u67E5\u8BE2\u6570\u636E\u5E93\u5143\u6570\u636E\u3002action=list \u5217\u51FA\u8868\uFF08\u53EF\u9009 pattern\uFF0CSQL LIKE \u8BED\u6CD5\u5982 'user%'\uFF09\uFF1Baction=describe \u8FD4\u56DE\u5217\u540D/\u7C7B\u578B/\u53EF\u7A7A/\u9ED8\u8BA4\u503C/\u4E3B\u952E/\u6CE8\u91CA\u3002",
      promptGuidelines: [
        "Use db_schema with action=list and a pattern when the database may contain many tables, instead of querying information_schema directly."
      ],
      parameters: typebox_exports.Object({
        action: typebox_exports.Union([typebox_exports.Literal("list"), typebox_exports.Literal("describe")], { description: "list=\u5217\u8868\uFF0Cdescribe=\u8868\u7ED3\u6784" }),
        connection: typebox_exports.String({ description: "\u8FDE\u63A5 ID\uFF08\u53D6 db_connections \u8FD4\u56DE\u7684 id\uFF09" }),
        table: typebox_exports.Optional(typebox_exports.String({ description: "describe \u65F6\u7684\u8868\u540D" })),
        pattern: typebox_exports.Optional(typebox_exports.String({ description: "list \u65F6\u7684\u8868\u540D\u8FC7\u6EE4\uFF08SQL LIKE\uFF0C\u5982 user%\uFF09" }))
      }),
      async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
        const env = toolEnv(ctx);
        const conn = env.conns.connections.find((c) => c.id === params.connection);
        const scopeEntry = env.scope.find((e) => e.id === params.connection);
        if (!conn) return errorOut({ code: "E_UNKNOWN_CONN", message: "\u8BF7\u8C03\u7528 db_connections \u67E5\u770B\u672C\u4F1A\u8BDD\u53EF\u7528\u8FDE\u63A5\u3002" });
        if (effectiveLevel(conn, scopeEntry) === null) return errorOut({ code: "E_NOT_SELECTED", message: "" });
        const dialect = registry.get(conn.type);
        if (!dialect) return errorOut({ code: "E_UNKNOWN_CONN", message: `\u4E0D\u652F\u6301\u7684\u6570\u636E\u5E93\u7C7B\u578B\uFF1A${conn.type}` });
        const sessionRes = await obtainSession(env, ctx, conn);
        if (!sessionRes.ok) return sessionRes.error;
        const cfg = toConnConfig(conn, "");
        if (params.action === "list") {
          const res2 = await dialect.listTablesOn(sessionRes.live.conn.client, cfg, params.pattern);
          if (!res2.success) {
            return { ...textOut(`\u5217\u51FA\u7684\u8868\u5931\u8D25 (conn=${conn.label}): ${res2.error}`), isError: true };
          }
          const lines2 = (res2.tables ?? []).map(
            // schema 非空（未绑定默认库）时以 库名.表名 展示，模型可直接用于全限定引用
            (t) => `- ${t.schema ? `${t.schema}.` : ""}${t.name}${t.description ? ` \u2014\u2014 ${t.description}` : ""}${t.type !== "TABLE" ? ` [${t.type}]` : ""}`
          );
          return textOut(
            params.pattern ? `\u8868\uFF08pattern=${params.pattern}\uFF0C${res2.count ?? 0} \u4E2A\uFF09\uFF1A
${lines2.join("\n")}` : `\u8868\uFF08${res2.count ?? 0} \u4E2A\uFF09\uFF1A
${lines2.join("\n")}`,
            { count: res2.count ?? 0 }
          );
        }
        if (!params.table) return errorOut({ code: "E_BAD_PARAMS", message: "describe \u9700\u8981 table \u53C2\u6570\u3002" });
        const res = await dialect.describeTableOn(sessionRes.live.conn.client, cfg, params.table);
        if (!res.success) {
          return { ...textOut(`describe \u5931\u8D25 (conn=${conn.label}): ${res.error}`), isError: true };
        }
        const lines = (res.columns ?? []).map(
          (c) => `- ${c.name} ${c.type}${c.nullable ? "" : " NOT NULL"}${c.primaryKey ? " \u4E3B\u952E" : ""}` + (c.default !== null && c.default !== void 0 ? ` \u9ED8\u8BA4=${c.default}` : "") + (c.comment ? ` \u2014\u2014 ${c.comment}` : "")
        );
        return textOut(`\u8868 ${params.table}\uFF08${res.count ?? 0} \u5217\uFF09\uFF1A
${lines.join("\n")}`, { count: res.count ?? 0 });
      }
    };
  }
});

// src/tools/db-session.ts
var dbSessionTool;
var init_db_session = __esm({
  "src/tools/db-session.ts"() {
    "use strict";
    init_build();
    init_permission();
    init_common();
    init_pool();
    init_pool();
    init_retire();
    dbSessionTool = {
      name: "db_session",
      label: "DB \u4F1A\u8BDD",
      description: "\u7BA1\u7406\u672C\u4F1A\u8BDD\u7684\u6570\u636E\u5E93\u8FDE\u63A5\u4F1A\u8BDD\u3002action=open \u663E\u5F0F\u5EFA\u7ACB\uFF08\u901A\u5E38\u4E0D\u9700\u8981\uFF0C\u6267\u884C\u65F6\u81EA\u52A8\u5EFA\u7ACB\uFF09\uFF1Bstatus \u67E5\u770B\u53E5\u67C4\u4E0E\u5269\u4F59\u7A7A\u95F2\u65F6\u95F4\uFF1Bclose \u4E3B\u52A8\u5173\u95ED\u3002\u4E00\u822C\u65E0\u9700\u8C03\u7528\u3002",
      parameters: typebox_exports.Object({
        action: typebox_exports.Union([typebox_exports.Literal("open"), typebox_exports.Literal("status"), typebox_exports.Literal("close")], { description: "open/status/close" }),
        connection: typebox_exports.String({ description: "\u8FDE\u63A5 ID\uFF08\u53D6 db_connections \u8FD4\u56DE\u7684 id\uFF09" })
      }),
      async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
        const env = toolEnv(ctx);
        const conn = env.conns.connections.find((c) => c.id === params.connection);
        const scopeEntry = env.scope.find((e) => e.id === params.connection);
        if (!conn) return errorOut({ code: "E_UNKNOWN_CONN", message: "\u8BF7\u8C03\u7528 db_connections \u67E5\u770B\u672C\u4F1A\u8BDD\u53EF\u7528\u8FDE\u63A5\u3002" });
        if (effectiveLevel(conn, scopeEntry) === null) return errorOut({ code: "E_NOT_SELECTED", message: "" });
        if (params.action === "status") {
          const live2 = peek(env.sessionId, conn.id);
          if (!live2) return textOut(`\u8FDE\u63A5 ${conn.label} \u7684 DB \u4F1A\u8BDD\u672A\u5EFA\u7ACB\uFF08\u9996\u6B21\u67E5\u8BE2\u65F6\u81EA\u52A8\u5EFA\u7ACB\uFF09\u3002`);
          const idleLeft = Math.max(0, Math.round((env.settings.sessionIdleSec * 1e3 - (Date.now() - live2.lastUsedAt)) / 1e3));
          return textOut(
            `\u8FDE\u63A5 ${conn.label} \u4F1A\u8BDD\u5728\u7EBF\uFF1A\u53E5\u67C4 ${conn.label}\uFF0C\u7A7A\u95F2\u5269\u4F59 ${idleLeft}s\uFF0C\u4E8B\u52A1\u4E2D=${live2.inTransaction ? "\u662F" : "\u5426"}\u3002`
          );
        }
        if (params.action === "open") {
          const res = await obtainSession(env, ctx, conn);
          if (!res.ok) return res.error;
          return textOut(`\u8FDE\u63A5 ${conn.label} \u7684 DB \u4F1A\u8BDD\u5DF2\u5EFA\u7ACB\u3002`);
        }
        const pool = getPool();
        const live = pool.sessions.get(poolKey(env.sessionId, conn.id));
        if (!live) return textOut(`\u8FDE\u63A5 ${conn.label} \u7684 DB \u4F1A\u8BDD\u672C\u5C31\u4E0D\u5728\u7EBF\u3002`);
        await retireSession(pool, live, "model-close");
        return textOut(`\u8FDE\u63A5 ${conn.label} \u7684 DB \u4F1A\u8BDD\u5DF2\u5173\u95ED\u3002`);
      }
    };
  }
});

// src/tools/register.ts
function registerDbTools(pi) {
  pi.registerTool({ ...dbConnectionsTool, exposure: "direct", defaultActive: false });
  pi.registerTool({ ...dbSessionTool, exposure: "direct", defaultActive: false });
  pi.registerTool({ ...dbExecuteTool, exposure: "direct", defaultActive: false });
  pi.registerTool({ ...dbSchemaTool, exposure: "direct", defaultActive: false });
}
function refreshToolActivation(pi, scope) {
  const want = scope.length > 0 ? [...DB_TOOLS] : ["db_connections"];
  const current = pi.getActiveTools();
  const next = current.filter((t) => !DB_TOOLS.includes(t));
  pi.setActiveTools([.../* @__PURE__ */ new Set([...next, ...want])]);
}
function restoreActivationFromSession(pi, ctx) {
  refreshToolActivation(pi, readScope(ctx));
}
var DB_TOOLS;
var init_register = __esm({
  "src/tools/register.ts"() {
    "use strict";
    init_scope();
    init_db_connections();
    init_db_execute();
    init_db_schema();
    init_db_session();
    DB_TOOLS = ["db_connections", "db_session", "db_execute", "db_schema"];
  }
});

// src/ui/conn-form.ts
import { CURSOR_MARKER as CURSOR_MARKER2, renderFakeCursor as renderFakeCursor2, Key as Key2, matchesKey as matchesKey2, visibleWidth as visibleWidth2 } from "@earendil-works/pi-tui";
async function openForm(ctx, spec) {
  if (!ctx.hasUI) return null;
  return ctx.ui.custom(
    (tui, theme, _kb, done) => new FormShell(tui, theme, spec, done).init(),
    {
      overlay: true,
      overlayOptions: { ...OVERLAY_GEOM, width: 72, minWidth: 50 },
      blocked: { kind: "question", message: spec.title }
    }
  );
}
var LABEL_WIDTH, FormShell;
var init_conn_form = __esm({
  "src/ui/conn-form.ts"() {
    "use strict";
    init_frame();
    LABEL_WIDTH = 14;
    FormShell = class {
      constructor(tui, theme, spec, done) {
        this.tui = tui;
        this.theme = theme;
        this.spec = spec;
        this.done = done;
        this.rows = spec.rows;
        this.actionResults = spec.actions.map(() => "");
        this.cursors = this.rows.map((r) => Array.from(r.value).length);
      }
      tui;
      theme;
      spec;
      done;
      focused = true;
      rows;
      actionResults = [];
      actionFlash = -1;
      // 正在执行的 action 行号（"测试中…"）
      idx = 0;
      // 0..rows.length-1 = 字段；rows.length+i = action；rows.length+actions.length = 保存
      errMsg = "";
      paste = false;
      // bracketed paste 跨 chunk 状态
      /** 每个字段的编辑游标（按字符索引，兼容中文/emoji）；枚举与 action 行不用 */
      cursors;
      cached;
      get totalRows() {
        return this.rows.length + this.spec.actions.length + 1;
      }
      init() {
        return {
          render: (w) => this.render(w),
          handleInput: (d) => this.handleInput(d),
          invalidate: () => {
            this.cached = void 0;
          },
          focused: this.focused
        };
      }
      values() {
        const m = /* @__PURE__ */ new Map();
        for (const r of this.rows) m.set(r.id, r.value);
        return m;
      }
      /** 该行游标位置（钳到当前值长度内，防止值被外部改动后越界） */
      cursorOf(i, r) {
        const len = Array.from(r.value).length;
        return Math.min(this.cursors[i] ?? len, len);
      }
      /** 在游标处插入字符（游标随之后移）；数字字段只收数字 */
      insertAtCursor(i, r, text) {
        const chars = Array.from(r.value);
        let cur = this.cursorOf(i, r);
        for (const ch of text) {
          if (ch < " " || ch === "\x7F") continue;
          if (r.kind === "number" && !/[0-9]/.test(ch)) continue;
          chars.splice(cur, 0, ch);
          cur++;
        }
        r.value = chars.join("");
        this.cursors[i] = cur;
      }
      /** 粘贴块插入：过滤控制字符与换行（单行字段）；数字字段只收数字 */
      insertChunk(i, r, text) {
        this.insertAtCursor(i, r, text);
        this.afterChange();
      }
      /** 值变更后的统一出口：业务联动钩子 + 清校验错误 + 重绘 */
      afterChange() {
        if (this.spec.onAnyChange) this.spec.onAnyChange(this.rows);
        this.errMsg = "";
        this.refresh();
      }
      refresh() {
        this.cached = void 0;
        this.tui.requestRender();
      }
      // ── 渲染 ──────────────────────────────────────
      render(width) {
        const t = this.theme;
        const w = Math.max(50, Math.min(72, width));
        if (this.cached && this.cached.w === w) return this.cached.lines;
        const inner = w - 2;
        const body = [""];
        const emit = (isSel, label, valueCell) => {
          const prefix = isSel ? t.fg("accent", "\u25B8 ") : "  ";
          const styled = isSel ? t.fg("accent", t.bold(label)) : t.fg("muted", label);
          const used = 2 + visibleWidth2(label);
          const pad = " ".repeat(Math.max(2, LABEL_WIDTH + 4 - used));
          body.push(clipToWidth(`  ${prefix}${styled}${pad}  ${valueCell}`, inner));
        };
        for (let i = 0; i < this.rows.length; i++) {
          const r = this.rows[i];
          const isSel = i === this.idx;
          let valueCell;
          if (r.kind === "enum") {
            const ch = r.choices ?? [];
            const cur = r.value;
            valueCell = isSel ? `${t.fg("dim", "\u25C2 ")}${t.fg("accent", t.bold(cur))}${t.fg("dim", " \u25B8")}` : t.fg("toolOutput", cur);
            void ch;
          } else {
            const secret = r.kind === "secret";
            const chars = secret ? Array.from(r.value, () => "\u2022") : Array.from(r.value);
            const shown = chars.join("");
            if (isSel) {
              const cur = this.cursorOf(i, r);
              const atCursor = chars[cur];
              const before = t.fg("accent", chars.slice(0, cur).join(""));
              const after = t.fg("accent", chars.slice(atCursor === void 0 ? cur : cur + 1).join(""));
              valueCell = `${before}${CURSOR_MARKER2}${renderFakeCursor2(atCursor === void 0 ? " " : t.fg("accent", atCursor))}${after}`;
            } else {
              const display = shown || t.fg("dim", r.placeholder ?? "");
              valueCell = r.value ? t.fg("toolOutput", display) : t.fg("dim", display);
            }
          }
          emit(isSel, r.label, valueCell);
        }
        for (let a = 0; a < this.spec.actions.length; a++) {
          const i = this.rows.length + a;
          const isSel = i === this.idx;
          const res = this.actionResults[a];
          const running = isSel && this.actionFlash === a;
          const cell = running ? t.fg("muted", "\u6D4B\u8BD5\u4E2D\u2026") : res ? res.startsWith("\u2713") ? t.fg("success", res) : res.startsWith("\u2026") ? t.fg("muted", res) : t.fg("error", res) : isSel ? `${t.fg("dim", "\u25C2 ")}${t.fg("accent", "\u7A7A\u683C\u6267\u884C")}${t.fg("dim", " \u25B8")}` : t.fg("dim", "\u7A7A\u683C\u6267\u884C");
          emit(isSel, this.spec.actions[a].label, cell);
        }
        const saveSel = this.idx === this.totalRows - 1;
        const saveCell = saveSel ? `${t.fg("dim", "\u25C2 ")}${t.fg("accent", t.bold("enter"))}${t.fg("dim", " \u25B8")}` : t.fg("dim", "enter");
        emit(saveSel, "\u4FDD\u5B58\u8FDE\u63A5", saveCell);
        const activeRow = this.rows[this.idx];
        const activeAction = this.idx >= this.rows.length && this.idx < this.totalRows - 1 ? this.spec.actions[this.idx - this.rows.length] : void 0;
        const desc = this.errMsg ? t.fg("error", this.errMsg) : activeRow?.hint ? t.fg("muted", activeRow.hint) : activeAction?.hint ? t.fg("muted", activeAction.hint) : saveSel ? t.fg("muted", "enter \u63D0\u4EA4\u5168\u90E8\u5B57\u6BB5\uFF08\u6821\u9A8C\u4E0D\u8FC7\u4F1A\u63D0\u793A\uFF09\xB7 esc \u53D6\u6D88") : "";
        body.push("");
        if (desc) body.push(clipToWidth(`  ${desc}`, inner));
        body.push("");
        body.push(clipToWidth(`  ${t.fg("dim", "\u2191\u2193 \u79FB\u52A8 \xB7 \u76F4\u63A5\u952E\u5165 \xB7 \u2190\u2192 \u79FB\u5149\u6807/\u5207\u6362\u679A\u4E3E")}`, inner));
        body.push(clipToWidth(`  ${t.fg("dim", "enter \u4E0B\u4E00\u9879/\u4FDD\u5B58 \xB7 esc \u53D6\u6D88")}`, inner));
        const framed = drawFrame(body, w, t, "muted");
        framed[0] = labeledTopBorder(w, t, "muted", ` ${t.fg("accent", t.bold(this.spec.title))} `, 1);
        this.cached = { w, lines: framed };
        return framed;
      }
      // ── 输入 ──────────────────────────────────────
      handleInput(data) {
        const t = this.theme;
        void t;
        if (matchesKey2(data, Key2.escape)) {
          this.done(null);
          return;
        }
        if (matchesKey2(data, Key2.up)) {
          this.idx = (this.idx - 1 + this.totalRows) % this.totalRows;
          this.errMsg = "";
          this.refresh();
          return;
        }
        if (matchesKey2(data, Key2.down)) {
          this.idx = (this.idx + 1) % this.totalRows;
          this.errMsg = "";
          this.refresh();
          return;
        }
        if (matchesKey2(data, Key2.tab)) {
          this.idx = (this.idx + 1) % this.totalRows;
          this.errMsg = "";
          this.refresh();
          return;
        }
        if (this.idx >= this.rows.length && this.idx < this.totalRows - 1) {
          if (matchesKey2(data, Key2.enter) || data === " ") {
            const a = this.idx - this.rows.length;
            const action = this.spec.actions[a];
            this.actionFlash = a;
            this.actionResults[a] = "\u2026\u6267\u884C\u4E2D";
            this.refresh();
            void action.run(this.values(), (s) => {
              this.actionResults[a] = s;
            }).catch(() => {
              this.actionResults[a] = "\u2717 \u6267\u884C\u5931\u8D25";
            }).finally(() => {
              this.actionFlash = -1;
              this.refresh();
            });
            return;
          }
          return;
        }
        if (this.idx === this.totalRows - 1) {
          if (matchesKey2(data, Key2.enter) || data === " ") {
            this.trySubmit();
          }
          return;
        }
        const r = this.rows[this.idx];
        if (r.kind === "enum") {
          if (matchesKey2(data, Key2.left) || data === " " || matchesKey2(data, Key2.right)) {
            const ch = typeof r.choices === "function" ? r.choices(this.values()) : r.choices ?? [];
            if (ch.length <= 1) return;
            const cur = ch.indexOf(r.value);
            const delta = matchesKey2(data, Key2.left) ? -1 : 1;
            r.value = ch[(cur < 0 ? 0 : cur + delta + ch.length) % ch.length];
            this.afterChange();
            return;
          }
          if (matchesKey2(data, Key2.enter)) {
            this.idx = (this.idx + 1) % this.totalRows;
            this.errMsg = "";
            this.refresh();
          }
          return;
        }
        if (matchesKey2(data, Key2.left) || matchesKey2(data, Key2.right)) {
          const cur = this.cursorOf(this.idx, r);
          const len = Array.from(r.value).length;
          const next = matchesKey2(data, Key2.left) ? Math.max(0, cur - 1) : Math.min(len, cur + 1);
          if (next !== cur) {
            this.cursors[this.idx] = next;
            this.refresh();
          }
          return;
        }
        if (data.includes("\x1B[200~")) {
          this.paste = true;
          const chunk = data.replace(/\x1b\[200~/g, "");
          if (data.includes("\x1B[201~")) {
            this.paste = false;
            this.insertChunk(this.idx, r, chunk.replace(/\x1b\[201~/g, ""));
          } else {
            this.insertChunk(this.idx, r, chunk);
          }
          return;
        }
        if (this.paste) {
          if (data.includes("\x1B[201~")) {
            this.paste = false;
            this.insertChunk(this.idx, r, data.replace(/\x1b\[201~/g, ""));
          } else {
            this.insertChunk(this.idx, r, data);
          }
          return;
        }
        if (matchesKey2(data, Key2.backspace)) {
          const chars = Array.from(r.value);
          const cur = this.cursorOf(this.idx, r);
          if (cur === 0) return;
          chars.splice(cur - 1, 1);
          r.value = chars.join("");
          this.cursors[this.idx] = cur - 1;
          this.afterChange();
          return;
        }
        if (matchesKey2(data, Key2.enter)) {
          this.idx = (this.idx + 1) % this.totalRows;
          this.errMsg = "";
          this.refresh();
          return;
        }
        if (data.length === 1 && data >= " " && data !== "\x7F") {
          if (r.kind === "number" && !/[0-9]/.test(data)) return;
          this.insertAtCursor(this.idx, r, data);
          this.errMsg = "";
          this.refresh();
        }
      }
      /** 校验并提交；不过时错误进描述区，不关表单 */
      trySubmit() {
        const vals = this.values();
        for (const r of this.rows) {
          if (r.optional && !r.value) continue;
          const err = r.validate?.(r.value, vals) ?? (!r.value && !r.optional ? "\u4E0D\u80FD\u4E3A\u7A7A" : null);
          if (err) {
            this.errMsg = `${r.label}: ${err}`;
            this.idx = this.rows.indexOf(r);
            this.refresh();
            return;
          }
        }
        this.done({ kind: "submit", values: vals });
      }
    };
  }
});

// src/ui/settings-menu.ts
function numSpec(id, desc, presets, read, write) {
  return {
    id,
    desc,
    show: (c) => String(read(c)),
    choices: () => presets.map(String),
    async apply(c, nextIdx) {
      write(c, presets[nextIdx]);
      return true;
    }
  };
}
var PERSISTENCE_CHOICES, SPECS;
var init_settings_menu = __esm({
  "src/ui/settings-menu.ts"() {
    "use strict";
    init_master();
    init_machine();
    PERSISTENCE_CHOICES = ["never", "process", "machine"];
    SPECS = [
      numSpec("unlockTimeout", "\u89E3\u9501\u5F39\u7A97\u8D85\u65F6\u79D2\u6570\uFF080=\u6C38\u4E0D\uFF09", [60, 120, 180, 300, 600, 0], (c) => c.unlockPromptTimeoutSec, (c, n) => c.unlockPromptTimeoutSec = n),
      numSpec("sessionIdle", "DB \u4F1A\u8BDD\u7A7A\u95F2\u591A\u5C11\u79D2\u56DE\u6536", [120, 300, 600, 1800], (c) => c.sessionIdleSec, (c, n) => c.sessionIdleSec = n),
      numSpec("sessionMaxAge", "DB \u4F1A\u8BDD\u6700\u957F\u5B58\u6D3B\u79D2\u6570", [1800, 3600, 7200, 14400], (c) => c.sessionMaxAgeSec, (c, n) => c.sessionMaxAgeSec = n),
      numSpec("txIdleRollback", "\u4E8B\u52A1\u60AC\u6302\u591A\u5C11\u79D2\u5F3A\u5236\u56DE\u6EDA", [30, 60, 120, 300], (c) => c.txIdleRollbackSec, (c, n) => c.txIdleRollbackSec = n),
      numSpec("queryTimeout", "\u5355\u6761\u67E5\u8BE2\u8D85\u65F6\u79D2\u6570", [10, 20, 30, 60], (c) => c.queryTimeoutSec, (c, n) => c.queryTimeoutSec = n),
      numSpec("maxRows", "\u7ED3\u679C\u96C6\u6700\u5927\u8FD4\u56DE\u884C\u6570\uFF08\u8D85\u51FA\u622A\u65AD\uFF09", [50, 100, 200, 500, 1e3, 2e3], (c) => c.maxRows, (c, n) => c.maxRows = n),
      {
        id: "confirmPolicy",
        desc: "\u5199\u786E\u8BA4\u7B56\u7565\uFF1Anever \u4E0D\u5F39\u7A97\uFF08\u9AD8\u98CE\u9669\u5199\u4ECD\u5F3A\u5236\u5F39\uFF09\uFF1Bwrite \u6BCF\u6761\u5199\u786E\u8BA4\uFF1Balways \u8BFB\u5199\u90FD\u786E\u8BA4",
        show: (c) => c.confirmPolicy,
        choices: () => ["never", "write", "always"],
        async apply(c, nextIdx) {
          c.confirmPolicy = ["never", "write", "always"][nextIdx];
          return true;
        }
      },
      {
        id: "persistence",
        desc: "\u4E3B\u5BC6\u7801\u6301\u4E45\u5316\uFF1Anever \u6BCF\u6B21\u95EE\uFF1Bprocess \u6BCF\u8FDB\u7A0B\u95EE\u4E00\u6B21\uFF1Bmachine DPAPI \u843D\u76D8 12h\uFF08\u53EA\u62AC\u9AD8\u95E8\u69DB\uFF0C\u4E0D\u63D0\u4F9B\u9694\u79BB\uFF09",
        show: (c) => c.masterPasswordPersistence,
        choices: () => PERSISTENCE_CHOICES,
        async apply(c, nextIdx, ctx) {
          const want = PERSISTENCE_CHOICES[nextIdx];
          if (want !== "machine") revokeMachineKey();
          if (want === "machine" && c.masterPasswordPersistence !== "machine") {
            const ok = await ctx.ui.confirm(
              "\u786E\u5B9A\u542F\u7528 machine \u6863\uFF1F",
              "\u4EFB\u4F55\u80FD\u4EE5\u4F60\u7684 Windows \u7528\u6237\u8EAB\u4EFD\u8FD0\u884C\u7684\u7A0B\u5E8F\uFF08\u5305\u62EC AI \u901A\u8FC7 bash \u6267\u884C\u7684\u547D\u4EE4\uFF09\u90FD\u80FD\u89E3\u5BC6\u5168\u90E8\u6570\u636E\u5E93\u5BC6\u7801\u3002\n\u6B64\u9009\u9879\u53EA\u63D0\u9AD8\u95E8\u69DB\uFF0C\u4E0D\u63D0\u4F9B\u9694\u79BB\u3002"
            );
            if (!ok) return false;
            const key = getCachedKey();
            if (key) await persistMachineKey(key).catch(() => void 0);
          }
          c.masterPasswordPersistence = want;
          return true;
        }
      },
      {
        id: "audit",
        desc: "\u5BA1\u8BA1\u65E5\u5FD7\uFF08\u5199\u64CD\u4F5C / \u62D2\u7EDD / \u5F3A\u5236\u56DE\u6EDA\u7559\u75D5\uFF0C\u6309\u5929 jsonl\uFF09",
        show: (c) => c.audit.enabled ? "on" : "off",
        choices: () => ["on", "off"],
        async apply(c, nextIdx) {
          c.audit.enabled = nextIdx === 0;
          return true;
        }
      }
    ];
  }
});

// src/ui/tabs.ts
var tabs_exports = {};
__export(tabs_exports, {
  openDbTabs: () => openDbTabs
});
import { Key as Key3, matchesKey as matchesKey3, visibleWidth as visibleWidth3, wrapTextWithAnsi } from "@earendil-works/pi-tui";
function envTag(theme, env) {
  return env === "prod" ? theme.fg("error", "\u{1F512}PROD") : theme.fg("dim", env.toUpperCase().padEnd(4));
}
async function openDbTabs(pi, ctx, entryPage, onScopeSave) {
  if (!ctx.hasUI) return { kind: "close" };
  return ctx.ui.custom(
    (tui, theme, _kb, done) => {
      let page = Math.max(0, Math.min(4, entryPage));
      let flash = "";
      let cached;
      const refresh = () => {
        cached = void 0;
        tui.requestRender();
      };
      const triRows = loadConnections().connections.map((c) => {
        const cur = currentScopeOf(pi, ctx).find((e) => e.id === c.id);
        return { conn: c, sel: cur ? cur.level === "write" ? 2 : 1 : 0 };
      });
      let connCursor = 0;
      let deleteConfirm = -1;
      let keyCursor = 0;
      let unlockDraft = "";
      let unlockPaste = false;
      const cfg = loadConfig();
      const dirty = /* @__PURE__ */ new Set();
      let setCursor = 0;
      const auditEntries = cfg.audit.enabled ? recentAudit(300, cfg.audit.dir) : [];
      let auditTop = 0;
      let auditCursor = 0;
      let auditExpanded = -1;
      const auditLabel = new Map(
        loadConnections().connections.map((c) => [c.id, c.label])
      );
      const EVENT_CN = {
        write_executed: "\u5199\u6267\u884C",
        write_confirmed: "\u5199\u786E\u8BA4",
        write_denied: "\u5199\u88AB\u62D2",
        denied_write: "PROD\u5199\u5C1D\u8BD5",
        unlock: "\u89E3\u9501",
        unlock_failed: "\u89E3\u9501\u5931\u8D25",
        session_open: "\u4F1A\u8BDD\u5EFA\u7ACB",
        session_closed: "\u4F1A\u8BDD\u56DE\u6536",
        tx_forced_rollback: "\u4E8B\u52A1\u5F3A\u56DE\u6EDA"
      };
      const render = (width) => {
        const t = theme;
        const w = Math.max(56, Math.min(88, width));
        if (cached && cached.w === w) return cached.lines;
        const inner = w - 2;
        const body = [];
        const tabs = PAGE_NAMES.map((name, i) => {
          const on = i === page;
          const num = t.fg(on ? "accent" : "dim", `${i + 1}`);
          const txt = on ? t.fg("accent", t.bold(name)) : t.fg("muted", name);
          return `${on ? "\u25B8" : " "}${num} ${txt}`;
        }).join(t.fg("dim", "  "));
        body.push(clipToWidth(`  ${tabs}`, inner));
        const scope = triRows.filter((r) => r.sel > 0).length;
        const sid = ctx.sessionManager.getSessionId();
        let live = 0;
        for (const k of getPool().sessions.keys()) if (k.startsWith(`${sid}:`)) live++;
        body.push("");
        if (page === 0) renderConn(body, inner);
        else if (page === 1) renderKey(body, inner);
        else if (page === 2) renderSettings(body, inner);
        else renderAudit(body, inner);
        body.push("");
        if (flash) body.push(clipToWidth(`  ${t.fg("warning", flash)}`, inner));
        else body.push(clipToWidth(`  ${t.fg("muted", pageHint())}`, inner));
        body.push("");
        body.push(clipToWidth(`  ${t.fg("dim", "tab/1-5 \u5207\u9875 \xB7 esc \u5173\u95ED \xB7 \u9875\u5185\u952E\u4F4D\u89C1\u4E0A")}`, inner));
        const framed = drawFrame(body, w, t, "muted");
        const lockIcon = isUnlocked() ? t.fg("success", "\u{1F511}") : t.fg("warning", "\u{1F512}");
        const title = ` ${t.fg("accent", t.bold("pi-db"))} ${t.fg("dim", "\xB7")} ${t.fg("muted", "\u52FE\u9009")} ${t.fg("accent", `${scope}/${triRows.length}`)} ${lockIcon} ${t.fg("dim", "\xB7")} ${t.fg("muted", "\u4F1A\u8BDD")} ${t.fg("accent", String(live))} `;
        framed[0] = labeledTopBorder(w, t, "muted", title, 1);
        cached = { w, lines: framed };
        return framed;
      };
      const pageHint = () => {
        switch (page) {
          case 0:
            return "\u2190\u2192/enter \u5207\u6362 \xB7 e \u7F16\u8F91 \xB7 d \u5220\u9664 \xB7 a \u65B0\u589E";
          case 1:
            return "\u672A\u89E3\u9501\u65F6\u5728\u300C\u4E3B\u5BC6\u7801\u300D\u884C\u76F4\u63A5\u952E\u5165\uFF0Center \u6821\u9A8C\uFF1B\u9501\u5B9A\u5373\u65F6\u751F\u6548";
          case 2:
            return "\u2191\u2193 \u79FB\u52A8 \xB7 \u2190\u2192/\u7A7A\u683C \u6539\u503C \xB7 \u5373\u65F6\u4FDD\u5B58";
          default:
            return "\u2191\u2193 \u79FB\u52A8 \xB7 enter \u5C55\u5F00/\u6536\u8D77\u8BE6\u60C5\uFF08SQL \u5168\u6587 \xB7 \u7406\u7531 \xB7 \u7ED3\u679C\uFF09\xB7 pgup/pgdn \u7FFB\u9875 \xB7 \u5F02\u5E38\u4E8B\u4EF6\u6807\u7EA2";
        }
      };
      const boxMark = (sel, canWrite) => {
        const t = theme;
        const cellR = sel >= 1 ? t.fg("success", "R") : "_";
        const cellW = sel === 2 ? t.fg("warning", "W") : canWrite ? "_" : t.fg("error", "X");
        return `${t.fg("dim", "[")}${cellR}${cellW}${t.fg("dim", "]")}`;
      };
      const canWriteOf = (c) => c.env !== "prod" && c.maxLevel === "write";
      const renderConn = (body, inner) => {
        const t = theme;
        if (triRows.length === 0) {
          body.push(clipToWidth(`  ${t.fg("muted", "\u8FD8\u6CA1\u6709\u8FDE\u63A5")}`, inner));
        }
        for (let i = 0; i < triRows.length; i++) {
          const { conn: c, sel } = triRows[i];
          const on = i === connCursor;
          const mark = boxMark(sel, canWriteOf(c));
          const labelText = on ? t.fg("accent", t.bold(c.label)) : t.fg("muted", c.label);
          const ops = on && deleteConfirm === i ? t.fg("error", "  \u518D\u6309 d \u786E\u8BA4\u5220\u9664 / esc \u53D6\u6D88") : "";
          body.push(
            clipToWidth(
              `  ${on ? t.fg("accent", "\u25B8 ") : "  "}${mark} ${envTag(t, c.env)} ${labelText}${t.fg("dim", ` \xB7 ${c.type} \xB7 max=${c.maxLevel}`)}${ops}`,
              inner
            )
          );
        }
        if (triRows.length === 0) body.push(clipToWidth(`  ${t.fg("muted", "\u8FD8\u6CA1\u6709\u8FDE\u63A5 \xB7 a \u65B0\u589E")}`, inner));
      };
      const renderKey = (body, inner) => {
        const t = theme;
        const unlocked = isUnlocked();
        if (!unlocked) {
          const on = keyCursor === 0;
          const dots = t.fg("accent", "\u2022".repeat(unlockDraft.length));
          const input = on ? `${dots}${t.fg("dim", "\u25AE")}` : dots || t.fg("dim", "\u952E\u5165\u4E3B\u5BC6\u7801");
          body.push(clipToWidth(`  ${on ? t.fg("accent", "\u25B8 ") : "  "}${on ? t.fg("accent", t.bold("\u4E3B\u5BC6\u7801")) : t.fg("muted", "\u4E3B\u5BC6\u7801")}          ${input}`, inner));
        } else {
          const on = keyCursor === 0;
          body.push(clipToWidth(`  ${on ? t.fg("accent", "\u25B8 ") : "  "}${on ? t.fg("accent", t.bold("\u9501\u5B9A")) : t.fg("muted", "\u9501\u5B9A")}${on ? t.fg("dim", "  enter \u786E\u8BA4") : ""}`, inner));
        }
        {
          const on = keyCursor === 1;
          body.push(clipToWidth(`  ${on ? t.fg("accent", "\u25B8 ") : "  "}${on ? t.fg("accent", t.bold("\u66F4\u6362\u4E3B\u5BC6\u7801")) : t.fg("muted", "\u66F4\u6362\u4E3B\u5BC6\u7801")}${on ? t.fg("dim", "  enter \u8FDB\u5165\u591A\u6B65\u6D41\u7A0B") : ""}`, inner));
        }
      };
      const renderSettings = (body, inner) => {
        const t = theme;
        const labelWidth = Math.min(18, Math.max(...SPECS.map((s) => visibleWidth3(s.id))));
        for (let i = 0; i < SPECS.length; i++) {
          const spec = SPECS[i];
          const on = i === setCursor;
          const isDirty = dirty.has(spec.id);
          const pad = " ".repeat(Math.max(0, labelWidth - visibleWidth3(spec.id)));
          const name = on ? `${t.fg("accent", "\u25B8 ")}${t.fg("accent", t.bold(spec.id))}${pad}` : `  ${t.fg(isDirty ? "text" : "muted", spec.id)}${pad}`;
          const value = spec.show(cfg);
          const val = on ? `${t.fg("dim", "\u25C2 ")}${t.fg("accent", t.bold(value))}${t.fg("dim", " \u25B8")}` : isDirty ? t.fg("warning", value) : t.fg("toolOutput", value);
          const dot = isDirty ? ` ${t.fg("warning", "\u25CF")}` : "";
          body.push(clipToWidth(`  ${name}  ${val}${dot}`, inner));
        }
      };
      const renderAudit = (body, inner) => {
        const t = theme;
        if (auditEntries.length === 0) {
          body.push(clipToWidth(`  ${t.fg("muted", "\u8FD8\u6CA1\u6709\u5BA1\u8BA1\u8BB0\u5F55")}`, inner));
          return;
        }
        const HEIGHT = 16;
        const maxTop = Math.max(0, auditEntries.length - HEIGHT);
        auditTop = Math.max(0, Math.min(auditTop, maxTop));
        let budget = HEIGHT;
        let shown = 0;
        for (let gi = auditTop; gi < auditEntries.length && budget > 0; gi++) {
          const e = auditEntries[gi];
          const on = gi === auditTop + auditCursor;
          const bad = /denied|failed|rollback/.test(e.event);
          const time = t.fg("dim", new Date(e.at).toLocaleTimeString("zh-CN", { hour12: false }));
          const name = e.conn ? auditLabel.get(e.conn) ?? e.conn : "";
          const env = e.env ? ` ${t.fg(e.env === "prod" ? "error" : "dim", `[${e.env.toUpperCase()}]`)}` : "";
          const okMark = e.event === "write_executed" ? e.ok ? t.fg("success", " \u2713") : t.fg("error", " \u2717") : "";
          const main = `  ${on ? t.fg("accent", "\u25B8 ") : "  "}${time} ${t.fg(bad ? "error" : "text", EVENT_CN[e.event] ?? e.event)}  ${t.fg("muted", name)}${env}${okMark}`;
          body.push(bad ? t.fg("error", clipToWidth(main, inner)) : clipToWidth(main, inner));
          budget--;
          shown++;
          if (e.sql && budget > 0) {
            const preview = e.sql.trim().split("\n")[0].slice(0, 56);
            if (preview) {
              body.push(clipToWidth(`      ${t.fg("dim", preview)}${e.sql.trim().length > 56 ? t.fg("dim", " \u2026") : ""}`, inner));
              budget--;
            }
          }
          if (gi === auditExpanded) {
            if (e.sql && budget > 0) {
              const wrapped = wrapTextWithAnsi(e.sql.replace(/\s+/g, " ").trim(), Math.max(20, inner - 12)).slice(0, 8);
              for (const w of wrapped) {
                if (budget <= 0) break;
                body.push(clipToWidth(`      ${t.fg("toolOutput", w)}`, inner));
                budget--;
              }
            }
            const facts = [];
            if (e.reason) facts.push(`\u7406\u7531\uFF1A${e.reason}`);
            if (e.rows !== void 0) facts.push(`\u5F71\u54CD\u884C\uFF1A${e.rows}`);
            if (e.level) facts.push(`\u751F\u6548\u6743\u9650\uFF1A${e.level}`);
            if (e.ok !== void 0) facts.push(e.ok ? "\u7ED3\u679C\uFF1A\u6210\u529F" : "\u7ED3\u679C\uFF1A\u5931\u8D25");
            if (e.session) facts.push(`\u4F1A\u8BDD\uFF1A${e.session.slice(0, 8)}`);
            for (const f of facts) {
              if (budget <= 0) break;
              body.push(clipToWidth(`      ${t.fg("muted", f)}`, inner));
              budget--;
            }
            if (budget > 0) {
              body.push("");
              budget--;
            }
          }
        }
        body.push("");
        body.push(clipToWidth(`  ${t.fg("dim", `${auditTop + 1}-${auditTop + shown} / ${auditEntries.length}`)}  ${t.fg("muted", "enter \u5C55\u5F00\u8BE6\u60C5")}`, inner));
      };
      const switchPage = (next) => {
        page = (next % 4 + 4) % 4;
        flash = "";
        refresh();
      };
      const inputFocus = () => {
        return page === 2 && !isUnlocked() && keyCursor === 0;
      };
      const handleInput = (data) => {
        if (matchesKey3(data, Key3.tab)) return switchPage(page + 1);
        if (matchesKey3(data, Key3.shift("tab"))) return switchPage(page - 1);
        if (!inputFocus() && /^[1-4]$/.test(data)) return switchPage(parseInt(data, 10) - 1);
        if (matchesKey3(data, Key3.escape)) {
          if (flash) {
            flash = "";
            refresh();
            return;
          }
          if (deleteConfirm >= 0) {
            deleteConfirm = -1;
            refresh();
            return;
          }
          done({ kind: "close" });
          return;
        }
        if (page === 0) return handleConnInput(data);
        if (page === 1) return handleKeyInput(data);
        if (page === 2) return handleSettingsInput(data);
        return handleAuditInput(data);
      };
      const emitScope = () => {
        const selected = triRows.filter((r) => r.sel > 0).map((r) => ({ id: r.conn.id, level: r.sel === 2 ? "write" : "read" }));
        onScopeSave(selected);
      };
      const handleConnInput = (data) => {
        if (data.length === 1 && (data === "a" || data === "A")) {
          done({ kind: "action", do: "add-conn", entry: 0 });
          return;
        }
        if (triRows.length === 0) return;
        if (matchesKey3(data, Key3.up)) {
          connCursor = (connCursor - 1 + triRows.length) % triRows.length;
          flash = "";
          deleteConfirm = -1;
          refresh();
          return;
        }
        if (matchesKey3(data, Key3.down)) {
          connCursor = (connCursor + 1) % triRows.length;
          flash = "";
          deleteConfirm = -1;
          refresh();
          return;
        }
        if (matchesKey3(data, Key3.enter)) {
          cycleLevel();
          return;
        }
        const c = triRows[connCursor].conn;
        if (matchesKey3(data, Key3.left)) {
          setStep(-1);
          return;
        }
        if (matchesKey3(data, Key3.right)) {
          setStep(1);
          return;
        }
        if (data.length === 1 && (data === "e" || data === "E")) {
          done({ kind: "action", do: "edit-conn", id: c.id, entry: 0 });
          return;
        }
        if (data.length === 1 && (data === "d" || data === "D")) {
          if (deleteConfirm !== connCursor) {
            deleteConfirm = connCursor;
            refresh();
            return;
          }
          removeConnection(c.id);
          const scopeNow = currentScopeOf(pi, ctx).filter((e) => e.id !== c.id);
          onScopeSave(scopeNow);
          flash = `\u5DF2\u5220\u9664 ${c.id}`;
          deleteConfirm = -1;
          const file = loadConnections();
          triRows.length = 0;
          for (const cc of file.connections) {
            const cur = scopeNow.find((e) => e.id === cc.id);
            triRows.push({ conn: cc, sel: cur ? cur.level === "write" ? 2 : 1 : 0 });
          }
          connCursor = Math.min(connCursor, Math.max(0, triRows.length - 1));
          refresh();
          return;
        }
      };
      const cycleLevel = () => {
        const row = triRows[connCursor];
        let next = (row.sel + 1) % 3;
        if (next === 2 && !canWriteOf(row.conn)) {
          flash = row.conn.env === "prod" ? "PROD \u8FDE\u63A5\u4E0D\u53EF\u6388\u4E88\u5199\u6743\u9650" : `\u8FDE\u63A5 ${row.conn.id} \u88AB\u9650\u5B9A\u4E3A\u53EA\u8BFB\uFF08maxLevel=read\uFF09`;
          row.sel = 0;
          emitScope();
          refresh();
          return;
        }
        row.sel = next;
        flash = "";
        emitScope();
        refresh();
      };
      const setStep = (delta) => {
        const row = triRows[connCursor];
        const next = row.sel + delta;
        if (next < 0 || next > 2) return;
        if (next === 2) {
          if (row.conn.env === "prod") {
            flash = "PROD \u8FDE\u63A5\u4E0D\u53EF\u6388\u4E88\u5199\u6743\u9650";
            refresh();
            return;
          }
          if (row.conn.maxLevel === "read") {
            flash = `\u8FDE\u63A5 ${row.conn.id} \u88AB\u9650\u5B9A\u4E3A\u53EA\u8BFB\uFF08maxLevel=read\uFF09`;
            refresh();
            return;
          }
        }
        row.sel = next;
        flash = "";
        emitScope();
        refresh();
      };
      const handleKeyInput = (data) => {
        const unlocked = isUnlocked();
        if (!unlocked && keyCursor === 0) {
          if (matchesKey3(data, Key3.up) || matchesKey3(data, Key3.down)) {
            keyCursor = 1;
            flash = "";
            refresh();
            return;
          }
          if (matchesKey3(data, Key3.enter)) {
            if (!unlockDraft) return;
            void tryUnlock(unlockDraft);
            return;
          }
          if (data.includes("\x1B[200~")) {
            unlockPaste = true;
            const chunk = data.replace(/\x1b\[200~/g, "");
            if (data.includes("\x1B[201~")) unlockPaste = false;
            unlockDraft += chunk.replace(/\x1b\[201~/g, "").replace(/[\x00-\x1f\x7f]/g, "");
            refresh();
            return;
          }
          if (unlockPaste) {
            if (data.includes("\x1B[201~")) unlockPaste = false;
            unlockDraft += data.replace(/\x1b\[201~/g, "").replace(/[\x00-\x1f\x7f]/g, "");
            refresh();
            return;
          }
          if (matchesKey3(data, Key3.backspace)) {
            unlockDraft = [...unlockDraft].slice(0, -1).join("");
            refresh();
            return;
          }
          if (data.length === 1 && data >= " " && data !== "\x7F") {
            unlockDraft += data;
            refresh();
          }
          return;
        }
        if (matchesKey3(data, Key3.up) || matchesKey3(data, Key3.down)) {
          keyCursor = keyCursor === 0 ? 1 : 0;
          flash = "";
          refresh();
          return;
        }
        if (matchesKey3(data, Key3.enter) || data === " ") {
          if (unlocked && keyCursor === 0) {
            lockNow();
            flash = "\u5DF2\u9501\u5B9A\uFF1A\u5185\u5B58\u5BC6\u94A5\u5DF2\u6E05\u9664";
            unlockDraft = "";
            refresh();
            return;
          }
          if (!unlocked && keyCursor === 0) return;
          done({ kind: "action", do: "rotate-key", entry: 1 });
        }
      };
      const tryUnlock = async (pw) => {
        const file = loadConnections();
        if (!file.kdf.salt) {
          flash = "\u8FD8\u6CA1\u6709\u4EFB\u4F55\u8FDE\u63A5\uFF0C\u65E0\u9700\u89E3\u9501";
          refresh();
          return;
        }
        const key = await deriveKey(pw, file.kdf);
        const first = file.connections[0];
        if (first && !tryUnseal(key, first.secret, aadOf(first))) {
          appendAudit({ event: "unlock_failed", detail: "tabs" });
          flash = "\u4E3B\u5BC6\u7801\u9519\u8BEF\uFF08GCM \u6821\u9A8C\u5931\u8D25\uFF09";
          unlockDraft = "";
          refresh();
          return;
        }
        setCachedKey(key);
        setFailStreak(0);
        appendAudit({ event: "unlock" });
        unlockDraft = "";
        flash = "";
        keyCursor = 0;
        refresh();
      };
      const handleSettingsInput = (data) => {
        if (matchesKey3(data, Key3.up)) {
          setCursor = (setCursor - 1 + SPECS.length) % SPECS.length;
          flash = "";
          refresh();
          return;
        }
        if (matchesKey3(data, Key3.down)) {
          setCursor = (setCursor + 1) % SPECS.length;
          flash = "";
          refresh();
          return;
        }
        const cycle = (delta) => {
          const spec = SPECS[setCursor];
          const choices = spec.choices();
          const cur = choices.indexOf(spec.show(cfg));
          const next = cur < 0 ? 0 : (cur + delta + choices.length) % choices.length;
          if (choices[next] === spec.show(cfg)) return;
          void spec.apply(cfg, next, ctx).then((ok) => {
            if (ok) {
              dirty.add(spec.id);
              saveConfig(cfg);
              refresh();
            } else {
              flash = "\u5DF2\u53D6\u6D88\uFF08machine \u6863\u9700\u8981\u786E\u8BA4\uFF09";
              refresh();
            }
          });
        };
        if (matchesKey3(data, Key3.left)) return cycle(-1);
        if (matchesKey3(data, Key3.right) || data === " ") return cycle(1);
      };
      const handleAuditInput = (data) => {
        if (auditEntries.length === 0) return;
        const maxTop = Math.max(0, auditEntries.length - 16);
        if (matchesKey3(data, Key3.up)) {
          if (auditCursor > 0) auditCursor--;
          else if (auditTop > 0) auditTop--;
          refresh();
        } else if (matchesKey3(data, Key3.down)) {
          if (auditCursor < 15) auditCursor++;
          else if (auditTop < maxTop) auditTop++;
          refresh();
        } else if (matchesKey3(data, Key3.pageUp)) {
          auditTop = Math.max(0, auditTop - 16);
          refresh();
        } else if (matchesKey3(data, Key3.pageDown)) {
          auditTop = Math.min(maxTop, auditTop + 16);
          refresh();
        } else if (matchesKey3(data, Key3.enter)) {
          const gi = auditTop + auditCursor;
          auditExpanded = auditExpanded === gi ? -1 : gi;
          refresh();
        }
      };
      return {
        render,
        handleInput,
        invalidate: () => {
          cached = void 0;
        }
      };
    },
    {
      overlay: true,
      overlayOptions: { ...OVERLAY_GEOM, width: 88 },
      blocked: { kind: "question", message: "pi-db" }
    }
  );
}
function currentScopeOf(pi, ctx) {
  void pi;
  const entries = ctx.sessionManager.getEntries();
  let data = null;
  for (const e of entries) {
    if (e && typeof e === "object" && e.type === "custom" && e.customType === "pi.db.scope") {
      data = e.data ?? null;
    }
  }
  return data?.selected ?? [];
}
var PAGE_NAMES;
var init_tabs = __esm({
  "src/ui/tabs.ts"() {
    "use strict";
    init_frame();
    init_connections();
    init_plugin();
    init_settings_menu();
    init_master();
    init_seal();
    init_audit();
    init_pool();
    PAGE_NAMES = ["\u8FDE\u63A5", "\u4E3B\u5BC6\u94A5", "\u8BBE\u7F6E", "\u5BA1\u8BA1"];
  }
});

// src/ui/key-menu.ts
var key_menu_exports = {};
__export(key_menu_exports, {
  changeMasterPassword: () => changeMasterPassword
});
async function askPassword(ctx, title, timeoutSec, requireMin = 0) {
  const r = await promptMasked(ctx, title, { timeoutSec, requireMin });
  return r.kind === "ok" ? r.value ?? "" : null;
}
async function changeMasterPassword(ctx) {
  const file = loadConnections();
  const settings2 = loadConfig();
  if (!file.kdf.salt || file.connections.length === 0) {
    ctx.ui.notify("\u8FD8\u6CA1\u6709\u4EFB\u4F55\u8FDE\u63A5\uFF0C\u5148\u5728\u8FDE\u63A5\u7BA1\u7406\u91CC\u65B0\u589E\u3002", "warning");
    return;
  }
  const oldPw = await askPassword(ctx, "\u5F53\u524D\u4E3B\u5BC6\u7801", settings2.unlockPromptTimeoutSec);
  if (oldPw === null) return;
  const oldKey = await deriveKey(oldPw, file.kdf);
  const first = file.connections[0];
  if (!tryUnseal(oldKey, first.secret, aadOf(first))) {
    ctx.ui.notify("\u5F53\u524D\u4E3B\u5BC6\u7801\u9519\u8BEF\uFF0C\u5DF2\u53D6\u6D88\u66F4\u6362\u3002", "error");
    return;
  }
  const newPw = await askPassword(ctx, "\u65B0\u4E3B\u5BC6\u7801", settings2.unlockPromptTimeoutSec, 12);
  if (newPw === null) return;
  if (newPw.length < 12) {
    ctx.ui.notify(`\u65B0\u4E3B\u5BC6\u7801\u81F3\u5C11 12 \u4F4D\uFF08\u5F53\u524D ${newPw.length} \u4F4D\uFF09\uFF0C\u5DF2\u53D6\u6D88\u3002`, "error");
    return;
  }
  const confirmPw = await askPassword(ctx, "\u786E\u8BA4\u65B0\u4E3B\u5BC6\u7801\uFF08\u518D\u8F93\u4E00\u6B21\uFF09", settings2.unlockPromptTimeoutSec, 12);
  if (confirmPw === null) return;
  if (newPw !== confirmPw) {
    ctx.ui.notify("\u4E24\u6B21\u8F93\u5165\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u53D6\u6D88\u3002", "error");
    return;
  }
  const newKdf = newKdfParams();
  const newKey = await deriveKey(newPw, newKdf);
  const resealed = file.connections.map((c) => {
    try {
      const plain = unsealSecret(oldKey, c.secret, aadOf(c));
      return { ...c, secret: sealSecret(newKey, plain, aadOf(c)) };
    } catch (err) {
      if (err instanceof SealError) {
        throw new Error(`\u8FDE\u63A5 ${c.id} \u7684\u65E7\u5BC6\u6587\u65E0\u6CD5\u89E3\u5BC6\uFF08\u53EF\u80FD\u5DF2\u88AB\u7BE1\u6539\uFF09\uFF0C\u66F4\u6362\u4E2D\u6B62\uFF0C\u539F\u6587\u4EF6\u672A\u52A8\u3002`);
      }
      throw err;
    }
  });
  saveConnections({ version: 1, kdf: newKdf, connections: resealed });
  setCachedKey(newKey);
  setFailStreak(0);
  if (settings2.masterPasswordPersistence === "machine") {
    void persistMachineKey(newKey).catch(() => void 0);
  }
  appendAudit({ event: "unlock", detail: "master-password-changed" });
  ctx.ui.notify(`\u4E3B\u5BC6\u7801\u5DF2\u66F4\u6362\uFF1A${resealed.length} \u6761\u8FDE\u63A5\u5BC6\u6587\u5DF2\u5168\u90E8\u91CD\u65B0\u52A0\u5BC6\u3002`, "info");
}
var init_key_menu = __esm({
  "src/ui/key-menu.ts"() {
    "use strict";
    init_connections();
    init_plugin();
    init_master();
    init_machine();
    init_secret_input();
    init_seal();
    init_audit();
  }
});

// src/commands/db.ts
var db_exports = {};
__export(db_exports, {
  addConnectionWizard: () => addConnectionWizard,
  editConnectionWizard: () => editConnectionWizard,
  registerDbCommand: () => registerDbCommand,
  removeConnectionById: () => removeConnectionById,
  syncScope: () => syncScope,
  testConnectionById: () => testConnectionById
});
function registerDbCommand(pi) {
  pi.registerCommand("db", {
    description: "\u6570\u636E\u5E93\u8FDE\u63A5\u7BA1\u7406\uFF08\u65E0\u53C2\u6570=\u72B6\u6001\u603B\u89C8\uFF1Bls/unlock/lock/use/add/test/remove/cfg\uFF09",
    handler: async (args, ctx) => {
      try {
        await dispatch(pi, ctx, args.trim());
      } catch (err) {
        ctx.ui.notify(`pi-db: ${err instanceof Error ? err.message : String(err)}`, "error");
      }
    }
  });
}
async function dispatch(pi, ctx, args) {
  if (args === "") {
    if (ctx.mode === "tui") return menuLoop(pi, ctx);
    return overview(pi, ctx);
  }
  const [sub, ...rest] = args.split(/\s+/);
  const arg0 = rest.join(" ");
  switch (sub) {
    case "ls":
      return listCmd(pi, ctx);
    case "unlock":
      return unlockCmd(ctx);
    case "lock":
      lockNow();
      ctx.ui.notify("\u5DF2\u9501\u5B9A\uFF1A\u4E3B\u5BC6\u94A5\u5DF2\u4ECE\u5185\u5B58\u6E05\u9664\u3002", "info");
      return;
    case "use":
      return useCmd(pi, ctx, arg0);
    case "unuse":
      return unuseCmd(pi, ctx, arg0);
    case "add":
      return addConnectionWizard(ctx);
    case "test":
      return testConnectionById(ctx, arg0);
    case "remove":
      return removeConnectionById(pi, ctx, arg0);
    case "cfg":
      return cfgCmd(ctx);
    default:
      ctx.ui.notify(`\u672A\u77E5\u5B50\u547D\u4EE4\uFF1A${sub}
\u53EF\u7528\uFF1Als / unlock / lock / use <id>[:read|write] / add / test <id> / remove <id> / cfg`, "warning");
  }
}
async function menuLoop(pi, ctx) {
  const u = await loadUi();
  let entry = 0;
  for (; ; ) {
    const result = await u.openDbTabs(pi, ctx, entry, (selected) => {
      saveScope(pi, selected);
      void syncScope(pi, ctx, selected);
    });
    if (!result || result.kind === "close") return;
    entry = result.entry;
    try {
      if (result.do === "add-conn") await addConnectionWizard(ctx);
      else if (result.do === "edit-conn" && result.id) await editConnectionWizard(ctx, result.id);
      else if (result.do === "rotate-key") await u.changeMasterPassword(ctx);
    } catch (err) {
      ctx.ui.notify(`pi-db: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }
}
async function loadUi() {
  const [tabs, keyMenu] = await Promise.all([
    Promise.resolve().then(() => (init_tabs(), tabs_exports)),
    Promise.resolve().then(() => (init_key_menu(), key_menu_exports))
  ]);
  return { openDbTabs: tabs.openDbTabs, changeMasterPassword: keyMenu.changeMasterPassword };
}
async function overview(_pi, ctx) {
  const conns = loadConnections();
  const scope = readScope(ctx);
  const locked = !isUnlocked();
  const lines = [];
  lines.push(`\u8FDE\u63A5 ${conns.connections.length} \u4E2A \xB7 \u672C\u4F1A\u8BDD\u52FE\u9009 ${scope.length} \u4E2A \xB7 ${locked ? "\u{1F512} \u672A\u89E3\u9501" : "\u{1F511} \u5DF2\u89E3\u9501"}`);
  lines.push("");
  lines.push("\u7528\u6CD5\uFF1A/db ls \xB7 /db use <id>[:read|write] \xB7 /db add \xB7 /db test <id> \xB7 /db remove <id> \xB7 /db unlock \xB7 /db lock \xB7 /db cfg");
  lines.push("\uFF08\u4EA4\u4E92\u83DC\u5355\u5C06\u5728\u540E\u7EED\u7248\u672C\u63D0\u4F9B\uFF1B\u5199\u6743\u9650\u9700 use <id>:write\uFF09");
  ctx.ui.notify(lines.join("\n"), "info");
}
async function listCmd(_pi, ctx) {
  const file = loadConnections();
  const scope = readScope(ctx);
  if (file.connections.length === 0) {
    ctx.ui.notify("\u8FD8\u6CA1\u6709\u4EFB\u4F55\u8FDE\u63A5\u3002\u8FD0\u884C /db add \u6DFB\u52A0\u7B2C\u4E00\u4E2A\u3002", "info");
    return;
  }
  const sorted = [...file.connections].sort(
    (a, b) => ENV_ORDER.indexOf(a.env) - ENV_ORDER.indexOf(b.env)
  );
  const lines = sorted.map((c) => {
    const entry = scope.find((e) => e.id === c.id);
    const eff = effectiveLevel(c, entry);
    const sel = eff === null ? "\u2717" : eff === "write" ? "W" : "\u2713";
    const lock = c.env === "prod" ? " \u{1F512}PROD\u53EA\u8BFB" : "";
    const live = getPool().sessions.get(poolKey(ctx.sessionManager.getSessionId(), c.id));
    return `${sel} ${c.id.padEnd(16)} ${c.label} [${c.type}] env=${c.env}${lock} max=${c.maxLevel}` + (c.host ? ` ${c.host}:${c.port}/${c.database}` : "") + (live ? " \xB7 \u5728\u7EBF" : "");
  });
  ctx.ui.notify(lines.join("\n"), "info");
}
async function unlockCmd(ctx) {
  if (isUnlocked()) {
    ctx.ui.notify("\u5DF2\u5904\u4E8E\u89E3\u9501\u72B6\u6001\u3002", "info");
    return;
  }
  const file = loadConnections();
  if (!file.kdf.salt) {
    ctx.ui.notify("\u8FD8\u6CA1\u6709\u4EFB\u4F55\u8FDE\u63A5\uFF0C\u65E0\u9700\u89E3\u9501\u3002\u8FD0\u884C /db add \u6DFB\u52A0\u7B2C\u4E00\u4E2A\u8FDE\u63A5\u65F6\u4F1A\u8BBE\u7F6E\u4E3B\u5BC6\u7801\u3002", "info");
    return;
  }
  const probe = file.connections[0] ? { box: file.connections[0].secret, aad: aadOf(file.connections[0]) } : null;
  const res = await unlockMasterKey(ctx, {
    kdf: file.kdf,
    probe,
    timeoutSec: loadConfig().unlockPromptTimeoutSec,
    maxFailStreak: loadConfig().unlockMaxFailStreak
  });
  if (res.ok) ctx.ui.notify("\u89E3\u9501\u6210\u529F\uFF0C\u4E3B\u5BC6\u94A5\u5DF2\u7F13\u5B58\u4E8E\u672C\u8FDB\u7A0B\u5185\u5B58\u3002", "info");
  else ctx.ui.notify(`\u89E3\u9501\u5931\u8D25\uFF08${res.code}\uFF09\uFF1A${res.message}`, "error");
}
async function useCmd(pi, ctx, arg) {
  if (arg === "none") {
    saveScope(pi, []);
    await syncScope(pi, ctx, []);
    ctx.ui.notify("\u5DF2\u6E05\u7A7A\u672C\u4F1A\u8BDD\u52FE\u9009\u3002", "info");
    return;
  }
  const entry = parseUseArg(arg);
  if (!entry) {
    ctx.ui.notify("\u7528\u6CD5\uFF1A/db use <id>[:read|write]\uFF08\u5982 /db use pcms:write\uFF09\uFF0C\u6216 /db use none \u6E05\u7A7A\u3002", "warning");
    return;
  }
  const conn = getConnection(entry.id);
  if (!conn) {
    ctx.ui.notify(`\u8FDE\u63A5 ${entry.id} \u4E0D\u5B58\u5728\u3002\u8FD0\u884C /db ls \u67E5\u770B\u3002`, "error");
    return;
  }
  if (conn.env === "prod" && entry.level === "write") {
    entry.level = "read";
    ctx.ui.notify("PROD \u8FDE\u63A5\u4E0D\u53EF\u6388\u4E88\u5199\u6743\u9650\uFF0C\u5DF2\u6309\u53EA\u8BFB\u52FE\u9009\u3002", "warning");
  }
  const scope = readScope(ctx).filter((e) => e.id !== entry.id);
  scope.push(entry);
  saveScope(pi, scope);
  await syncScope(pi, ctx, scope);
  const note = entry.level === "write" ? `\u5DF2\u52FE\u9009 ${entry.id}\uFF08\u5199\uFF09\u3002\u6A21\u578B\u6BCF\u6B21\u5199\u64CD\u4F5C\u4ECD\u4F1A\u5F39\u786E\u8BA4\u6846\u3002` : `\u5DF2\u52FE\u9009 ${entry.id}\uFF08\u8BFB\uFF09\u3002`;
  ctx.ui.notify(note, "info");
}
async function unuseCmd(pi, ctx, arg) {
  const id = arg.trim().toLowerCase();
  if (!id) {
    ctx.ui.notify("\u7528\u6CD5\uFF1A/db unuse <id>", "warning");
    return;
  }
  const scope = readScope(ctx).filter((e) => e.id !== id);
  saveScope(pi, scope);
  await syncScope(pi, ctx, scope);
  ctx.ui.notify(`\u5DF2\u53D6\u6D88\u52FE\u9009 ${id}\u3002`, "info");
}
async function syncScope(pi, ctx, scope) {
  refreshToolActivation(pi, scope);
  const pool = getPool();
  const sid = ctx.sessionManager.getSessionId();
  const ids = new Set(scope.map((e) => e.id));
  for (const live of [...pool.sessions.values()]) {
    if (live.key.startsWith(`${sid}:`) && !ids.has(live.connId)) {
      await retireSession(pool, live, "scope-cleared");
    }
  }
}
async function addConnectionWizard(ctx) {
  if (!ctx.hasUI) {
    ctx.ui.notify("\u65E0\u754C\u9762\u6A21\u5F0F\u65E0\u6CD5\u4F7F\u7528\u5411\u5BFC\u3002\u8BF7\u7528\u4EA4\u4E92\u6A21\u5F0F\uFF08TUI\uFF09\u3002", "error");
    return;
  }
  const conns = loadConnections();
  const firstEver = !conns.kdf.salt;
  const dialects = [...registry.values()];
  const defaultType = dialects[0]?.id ?? "mysql";
  const defaultDialect = registry.get(defaultType);
  if (!defaultDialect) return void ctx.ui.notify("\u6CA1\u6709\u53EF\u7528\u65B9\u8A00\u3002", "error");
  const rows = [
    { id: "label", label: "\u663E\u793A\u540D", kind: "text", value: "", placeholder: "\u5982 pcms \u4E1A\u52A1\u5E93", hint: "\u7ED9\u4EBA\u548C\u6A21\u578B\u770B\u7684\u53EF\u8BFB\u540D\u79F0\uFF1B\u6570\u636E\u5E93\u8FDE\u63A5\u7684\u5F15\u7528\u6807\u8BC6\u7531\u540E\u53F0\u81EA\u52A8\u751F\u6210", validate: (v2) => v2.trim() ? null : "\u663E\u793A\u540D\u4E0D\u80FD\u4E3A\u7A7A" },
    { id: "type", label: "\u7C7B\u578B", kind: "enum", value: defaultType, choices: dialects.map((d) => d.id), hint: "\u6570\u636E\u5E93\u9A71\u52A8\u7C7B\u578B" },
    { id: "env", label: "\u73AF\u5883", kind: "enum", value: "dev", choices: ["dev", "test", "uat", "prod"], hint: "PROD \u5199\u6743\u9650\u88AB\u7269\u7406\u7981\u7528\uFF08UI/\u903B\u8F91/\u8D26\u53F7\u4E09\u5C42\u515C\u5E95\uFF09" },
    { id: "host", label: "host", kind: "text", value: "", placeholder: "\u5982 192.168.250.79", hint: "\u6570\u636E\u5E93\u4E3B\u673A\u5730\u5740" },
    { id: "port", label: "port", kind: "number", value: String(defaultDialect.defaultPort), hint: "\u7559\u9ED8\u8BA4\u5373\u53EF\uFF08\u6309\u7C7B\u578B\u81EA\u52A8\u586B\uFF09", optional: true },
    { id: "database", label: "\u6570\u636E\u5E93", kind: "text", value: "", placeholder: "\u5982 pcms\uFF0C\u7559\u7A7A=\u4E0D\u7ED1\u5B9A\u9ED8\u8BA4\u5E93", hint: "\u7559\u7A7A\u65F6 SQL \u9700\u5199 \u5E93\u540D.\u8868\u540D \u5168\u9650\u5B9A\uFF1Bdb_schema \u5C06\u5217\u51FA\u5168\u90E8\u5E93\u7684\u8868", optional: true },
    { id: "user", label: "\u7528\u6237\u540D", kind: "text", value: "", placeholder: "\u5982 pi_ro", hint: "\u751F\u4EA7\u73AF\u5883\u5F3A\u70C8\u5EFA\u8BAE\u53EA\u8BFB\u8D26\u53F7\uFF08GRANT SELECT ONLY\uFF09" },
    { id: "password", label: "\u5BC6\u7801", kind: "secret", value: "", hint: "\u6570\u636E\u5E93\u8D26\u53F7\u5BC6\u7801\uFF1B\u53EA\u4EE5 AES-GCM \u5BC6\u6587\u4FDD\u5B58\uFF0C\u7ED1\u5B9A\u8FDE\u63A5\u8EAB\u4EFD\uFF08AAD\uFF09" },
    {
      id: "maxLevel",
      label: "\u4E0A\u9650\u6743\u9650",
      kind: "enum",
      value: "read",
      // 字段联动：PROD 时候选收窄为仅 read——交互层直接锁死，不给按到 write 的机会
      choices: (m) => m.get("env") === "prod" ? ["read"] : ["read", "write"],
      hint: "\u672C\u8FDE\u63A5\u6700\u9AD8\u53EF\u6388\u4E88\u7684\u6863\u4F4D\uFF1BPROD \u73AF\u5883\u9501\u5B9A\u53EA\u8BFB",
      validate: (v2, m) => m.get("env") === "prod" && v2 === "write" ? "PROD \u4E0D\u53EF\u5199" : null
      // 提交兜底
    }
  ];
  if (firstEver) {
    rows.push({ id: "master", label: "\u4E3B\u5BC6\u7801", kind: "secret", value: "", hint: "\u52A0\u5BC6\u6240\u6709\u6570\u636E\u5E93\u5BC6\u7801\u7684\u4E3B\u5BC6\u7801\uFF08\u226512 \u4F4D\uFF09", validate: (v2) => v2.length < 12 ? `\u81F3\u5C11 12 \u4F4D\uFF08\u5F53\u524D ${v2.length}\uFF09` : null });
    rows.push({ id: "masterConfirm", label: "\u786E\u8BA4\u4E3B\u5BC6\u7801", kind: "secret", value: "", hint: "\u518D\u8F93\u4E00\u6B21", validate: (v2, m) => v2 !== m.get("master") ? "\u4E24\u6B21\u8F93\u5165\u4E0D\u4E00\u81F4" : null });
  }
  const testAction = {
    label: "\u6D4B\u8BD5\u8FDE\u63A5",
    hint: "\u7528\u4EE5\u4E0A\u8349\u7A3F\u503C\u5373\u5F00\u5373\u5173\u5730\u8FDE\u4E00\u6B21\uFF08\u53EF\u8DF3\u8FC7\uFF09",
    async run(vals, setResult) {
      const d = registry.get(vals.get("type") ?? defaultType);
      if (!d || !vals.get("host") || !vals.get("database") || !vals.get("user")) {
        setResult("\u2717 \u5148\u586B host / \u6570\u636E\u5E93 / \u7528\u6237\u540D");
        return;
      }
      const cfg = toConnConfig(
        {
          id: vals.get("id") ?? "test",
          label: "draft",
          type: d.id,
          env: vals.get("env") ?? "dev",
          host: vals.get("host"),
          port: parseInt(vals.get("port") || String(d.defaultPort), 10) || d.defaultPort,
          database: vals.get("database"),
          user: vals.get("user"),
          maxLevel: "read",
          secret: { iv: "", tag: "", ct: "" },
          extra: {},
          createdAt: Date.now()
        },
        vals.get("password") ?? ""
      );
      const res = await d.testConnection(cfg);
      setResult(
        res.success ? `\u2713 ${d.label} ${res.version}\uFF08${res.latency}\uFF09` : `\u2717 ${sanitizeError(res.error, { host: cfg.host ?? "", port: cfg.port ?? 0, user: cfg.username ?? "" })}`
      );
    }
  };
  const result = await openForm(ctx, {
    title: firstEver ? "\u65B0\u589E\u8FDE\u63A5\uFF08\u540C\u65F6\u8BBE\u7F6E\u4E3B\u5BC6\u7801\uFF09" : "\u65B0\u589E\u8FDE\u63A5",
    rows,
    // 字段联动：环境切到 PROD → 上限权限立即归位 read（三重禁写的第①层前移到表单）
    onAnyChange: (rs) => {
      const envRow = rs.find((x) => x.id === "env");
      const maxRow = rs.find((x) => x.id === "maxLevel");
      if (envRow?.value === "prod" && maxRow && maxRow.value !== "read") maxRow.value = "read";
    },
    actions: [testAction]
  });
  if (!result || result.kind === "cancel") return;
  const v = result.values;
  const id = newConnId(conns.connections);
  const label = v.get("label").trim();
  const type = v.get("type") ?? defaultType;
  const env = v.get("env") ?? "dev";
  const host = v.get("host");
  const port = parseInt(v.get("port") || "", 10) || (registry.get(type)?.defaultPort ?? 3306);
  const database = v.get("database");
  const user = v.get("user");
  const password = v.get("password");
  const maxLevel = env === "prod" ? "read" : v.get("maxLevel") ?? "read";
  const settings2 = loadConfig();
  let kdf = conns.kdf;
  if (firstEver) {
    kdf = newKdfParams();
    const key2 = await deriveKey(v.get("master"), kdf);
    setCachedKey(key2);
    setFailStreak(0);
  } else if (!isUnlocked()) {
    const probe = conns.connections[0] ? { box: conns.connections[0].secret, aad: aadOf(conns.connections[0]) } : null;
    const unlock = await unlockMasterKey(ctx, { kdf, probe, timeoutSec: settings2.unlockPromptTimeoutSec, maxFailStreak: settings2.unlockMaxFailStreak });
    if (!unlock.ok) return void ctx.ui.notify(`\u9700\u8981\u5148\u89E3\u9501\u624D\u80FD\u4FDD\u5B58\u65B0\u8FDE\u63A5\uFF08${unlock.code}\uFF09\u3002`, "error");
  }
  const key = getCachedKey();
  if (!key) return void ctx.ui.notify("\u5185\u90E8\u9519\u8BEF\uFF1A\u4E3B\u5BC6\u94A5\u7F3A\u5931\u3002", "error");
  const secret = sealSecret(key, password, aadOf({ host, port, user, database, env }));
  const conn = { id, label, type, env, host, port, database, user, maxLevel, secret, extra: {}, createdAt: Date.now() };
  if (firstEver) {
    const file = loadConnections();
    file.kdf = kdf;
    file.connections = [...file.connections.filter((c) => c.id !== id), conn];
    saveConnections(file);
  } else {
    upsertConnection(conn);
  }
  ctx.ui.notify(
    `\u5DF2\u4FDD\u5B58\u8FDE\u63A5 ${id}\uFF08${env}${maxLevel === "write" ? "\uFF0C\u53EF\u5199" : "\uFF0C\u53EA\u8BFB"}\uFF09\u3002` + (env === "prod" ? "\n\u63D0\u9192\uFF1APROD \u8FDE\u63A5\u4EFB\u4F55\u60C5\u51B5\u4E0B\u90FD\u4E0D\u53EF\u5199\uFF0C\u5EFA\u8BAE\u6570\u636E\u5E93\u4FA7\u4E5F\u4F7F\u7528\u53EA\u8BFB\u8D26\u53F7\u3002" : ""),
    "info"
  );
  ctx.ui.notify(`\u672C\u4F1A\u8BDD\u52FE\u9009\u5B83\uFF1A/db \u2192 u \u52FE\u9009\u8FDE\u63A5`, "info");
}
async function editConnectionWizard(ctx, id) {
  if (!ctx.hasUI) return;
  const old = getConnection(id);
  if (!old) return void ctx.ui.notify(`\u8FDE\u63A5 ${id} \u4E0D\u5B58\u5728\u3002`, "error");
  const dialects = [...registry.values()];
  const rows = [
    { id: "label", label: "\u663E\u793A\u540D", kind: "text", value: old.label, hint: "\u7ED9\u4EBA\u548C\u6A21\u578B\u770B\u7684\u53EF\u8BFB\u540D\u79F0" },
    { id: "type", label: "\u7C7B\u578B", kind: "enum", value: old.type, choices: dialects.map((d) => d.id), hint: "\u6570\u636E\u5E93\u9A71\u52A8\u7C7B\u578B" },
    { id: "env", label: "\u73AF\u5883", kind: "enum", value: old.env, choices: ["dev", "test", "uat", "prod"], hint: "\u6539\u73AF\u5883\u6807\u7B7E\u4F1A\u6539\u53D8 AAD\uFF0C\u5BC6\u6587\u5C06\u91CD\u5C01" },
    { id: "host", label: "host", kind: "text", value: old.host, hint: "\u6539\u4EFB\u4E00\u8EAB\u4EFD\u5B57\u6BB5\u540E\uFF0C\u5BC6\u6587\u6309\u65B0 AAD \u91CD\u5C01" },
    { id: "port", label: "port", kind: "number", value: String(old.port), optional: true },
    { id: "database", label: "\u6570\u636E\u5E93", kind: "text", value: old.database, placeholder: "\u7559\u7A7A=\u4E0D\u7ED1\u5B9A\u9ED8\u8BA4\u5E93", hint: "\u7559\u7A7A\u65F6 SQL \u9700\u5199 \u5E93\u540D.\u8868\u540D \u5168\u9650\u5B9A\uFF1Bdb_schema \u5C06\u5217\u51FA\u5168\u90E8\u5E93\u7684\u8868", optional: true },
    { id: "user", label: "\u7528\u6237\u540D", kind: "text", value: old.user },
    { id: "password", label: "\u5BC6\u7801", kind: "secret", value: "", optional: true, placeholder: "\u7559\u7A7A\u6CBF\u7528\u5F53\u524D\u5BC6\u7801", hint: "\u6570\u636E\u5E93\u8D26\u53F7\u5BC6\u7801\uFF1B\u7559\u7A7A = \u6CBF\u7528\uFF0C\u8F93\u5165 = \u66F4\u65B0" },
    {
      id: "maxLevel",
      label: "\u4E0A\u9650\u6743\u9650",
      kind: "enum",
      value: old.maxLevel,
      // 字段联动：PROD 时候选收窄为仅 read（含环境从其他档切到 prod 的场景）
      choices: (m) => m.get("env") === "prod" ? ["read"] : ["read", "write"],
      hint: "\u672C\u8FDE\u63A5\u6700\u9AD8\u53EF\u6388\u4E88\u7684\u6863\u4F4D\uFF1BPROD \u73AF\u5883\u9501\u5B9A\u53EA\u8BFB",
      validate: (v2, m) => m.get("env") === "prod" && v2 === "write" ? "PROD \u4E0D\u53EF\u5199" : null
    }
  ];
  const resolvePassword = async (draft2) => {
    if (draft2) return draft2;
    const key2 = getCachedKey();
    if (!key2) return null;
    try {
      return unsealSecret(key2, old.secret, aadOf(old));
    } catch {
      return null;
    }
  };
  const testAction = {
    label: "\u6D4B\u8BD5\u8FDE\u63A5",
    hint: "\u7528\u8349\u7A3F\u503C\u5373\u5F00\u5373\u5173\u8FDE\u4E00\u6B21\uFF08\u5BC6\u7801\u7559\u7A7A\u65F6\u9700\u5DF2\u89E3\u9501\u4EE5\u6CBF\u7528\u65E7\u5BC6\u7801\uFF09",
    async run(vals, setResult) {
      const d = registry.get(vals.get("type") ?? old.type);
      if (!d) return;
      const password2 = await resolvePassword(vals.get("password") ?? "");
      if (password2 === null) {
        setResult("\u2717 \u5BC6\u7801\u7559\u7A7A\u4F46\u672A\u89E3\u9501\uFF08\u5148\u89E3\u9501\u6216\u8F93\u5165\u5BC6\u7801\uFF09");
        return;
      }
      const cfg = toConnConfig(
        {
          id: old.id,
          label: "draft",
          type: d.id,
          env: vals.get("env") ?? old.env,
          host: vals.get("host") ?? old.host,
          port: parseInt(vals.get("port") || String(d.defaultPort), 10) || d.defaultPort,
          database: vals.get("database") ?? old.database,
          user: vals.get("user") ?? old.user,
          maxLevel: "read",
          secret: { iv: "", tag: "", ct: "" },
          extra: {},
          createdAt: Date.now()
        },
        password2
      );
      const res = await d.testConnection(cfg);
      setResult(
        res.success ? `\u2713 ${d.label} ${res.version}\uFF08${res.latency}\uFF09` : `\u2717 ${sanitizeError(res.error, { host: cfg.host ?? "", port: cfg.port ?? 0, user: cfg.username ?? "" })}`
      );
    }
  };
  const result = await openForm(ctx, {
    title: `\u7F16\u8F91\u8FDE\u63A5 \xB7 ${old.label}`,
    rows,
    onAnyChange: (rs) => {
      const envRow = rs.find((x) => x.id === "env");
      const maxRow = rs.find((x) => x.id === "maxLevel");
      if (envRow?.value === "prod" && maxRow && maxRow.value !== "read") maxRow.value = "read";
    },
    actions: [testAction]
  });
  if (!result || result.kind === "cancel") return;
  const v = result.values;
  const env = v.get("env") ?? old.env;
  const host = v.get("host") ?? old.host;
  const port = parseInt(v.get("port") || "", 10) || old.port;
  const database = v.get("database") ?? old.database;
  const user = v.get("user") ?? old.user;
  const maxLevel = env === "prod" ? "read" : v.get("maxLevel") ?? "read";
  const draft = v.get("password") ?? "";
  let password;
  let key = getCachedKey();
  if (draft) {
    password = draft;
    if (!key) {
      key = await unlockForEdit(ctx);
      if (!key) return void ctx.ui.notify("\u9700\u8981\u5148\u89E3\u9501\u624D\u80FD\u91CD\u65B0\u5BC6\u5C01\u8FDE\u63A5\u3002", "error");
    }
  } else {
    if (!key) {
      key = await unlockForEdit(ctx);
      if (!key) {
        ctx.ui.notify("\u5BC6\u7801\u7559\u7A7A\u4E14\u5F53\u524D\u672A\u89E3\u9501\uFF0C\u65E0\u6CD5\u6CBF\u7528\u65E7\u5BC6\u7801\u3002\u8BF7\u5148\u89E3\u9501\uFF083 \u2192 \u4E3B\u5BC6\u94A5\uFF09\u518D\u7F16\u8F91\uFF0C\u6216\u5728\u8868\u5355\u91CC\u8F93\u5165\u5BC6\u7801\u3002", "error");
        return;
      }
    }
    try {
      password = unsealSecret(key, old.secret, aadOf(old));
    } catch {
      return void ctx.ui.notify("\u65E7\u5BC6\u6587\u65E0\u6CD5\u89E3\u5BC6\uFF08\u53EF\u80FD\u914D\u7F6E\u88AB\u6539\u52A8\uFF09\uFF0C\u8BF7\u5728\u8868\u5355\u91CC\u76F4\u63A5\u8F93\u5165\u6570\u636E\u5E93\u5BC6\u7801\u3002", "error");
    }
  }
  const secret = sealSecret(key, password, aadOf({ host, port, user, database, env }));
  const updated = {
    ...old,
    label: v.get("label") || old.id,
    env,
    host,
    port,
    database,
    user,
    maxLevel,
    secret
  };
  upsertConnection(updated);
  ctx.ui.notify(`\u8FDE\u63A5 ${old.id} \u5DF2\u66F4\u65B0\uFF08${env}${maxLevel === "write" ? "\uFF0C\u53EF\u5199" : "\uFF0C\u53EA\u8BFB"}\uFF09\u3002`, "info");
}
async function unlockForEdit(ctx) {
  const file = loadConnections();
  if (!file.kdf.salt) return null;
  if (!isUnlocked()) {
    const probe = file.connections[0] ? { box: file.connections[0].secret, aad: aadOf(file.connections[0]) } : null;
    const settings2 = loadConfig();
    const unlock = await unlockMasterKey(ctx, { kdf: file.kdf, probe, timeoutSec: settings2.unlockPromptTimeoutSec, maxFailStreak: settings2.unlockMaxFailStreak });
    if (!unlock.ok) return null;
  }
  return getCachedKey();
}
async function testConnectionById(ctx, arg) {
  const id = arg.trim().toLowerCase();
  const conn = getConnection(id);
  if (!conn) return void ctx.ui.notify(`\u8FDE\u63A5 ${id} \u4E0D\u5B58\u5728\u3002`, "error");
  if (!isUnlocked()) return void ctx.ui.notify("\u8BF7\u5148 /db unlock\uFF08\u6D4B\u8BD5\u8FDE\u63A5\u9700\u8981\u89E3\u5BC6\u5BC6\u7801\uFF09\u3002", "warning");
  const key = getCachedKey();
  if (!key) return;
  let password;
  try {
    password = unsealSecret(key, conn.secret, aadOf(conn));
  } catch {
    return void ctx.ui.notify("\u89E3\u5BC6\u5931\u8D25\uFF1A\u4E3B\u5BC6\u7801\u4E0E\u8BE5\u8FDE\u63A5\u7684\u5BC6\u6587\u4E0D\u5339\u914D\uFF08\u6216\u8FDE\u63A5\u5B9A\u4E49\u88AB\u7BE1\u6539\u540E\u672A\u91CD\u65B0\u52A0\u5BC6\uFF09\u3002", "error");
  }
  const dialect = registry.get(conn.type);
  if (!dialect) return;
  const res = await dialect.testConnection(toConnConfig(conn, password));
  if (res.success) ctx.ui.notify(`\u8FDE\u63A5\u6210\u529F\uFF1A${dialect.label} ${res.version}\uFF08${res.latency}\uFF09`, "info");
  else ctx.ui.notify(`\u8FDE\u63A5\u5931\u8D25\uFF1A${sanitizeError(res.error, { host: conn.host, port: conn.port, user: conn.user })}`, "error");
}
async function removeConnectionById(pi, ctx, arg) {
  const id = arg.trim().toLowerCase();
  const conn = getConnection(id);
  if (!conn) return void ctx.ui.notify(`\u8FDE\u63A5 ${id} \u4E0D\u5B58\u5728\u3002`, "error");
  const ok = await ctx.ui.confirm(`\u5220\u9664\u8FDE\u63A5 ${id}\uFF08${conn.label}\uFF09\uFF1F`, "\u53EA\u5220\u9664\u914D\u7F6E\u8BB0\u5F55\uFF0C\u4E0D\u5F71\u54CD\u6570\u636E\u5E93\u3002");
  if (!ok) return;
  removeConnection(id);
  const scope = readScope(ctx).filter((e) => e.id !== id);
  saveScope(pi, scope);
  refreshToolActivation(pi, scope);
  ctx.ui.notify(`\u5DF2\u5220\u9664 ${id}\u3002`, "info");
}
async function cfgCmd(ctx) {
  const c = loadConfig();
  const lines = [
    `\u4E3B\u5BC6\u7801\u6301\u4E45\u5316\uFF1A${c.masterPasswordPersistence}\uFF08process=\u6BCF\u8FDB\u7A0B\u95EE\u4E00\u6B21\uFF1Bmachine=DPAPI \u843D\u76D8\uFF0C\u7B2C\u4E8C\u6279\u5B9E\u73B0\uFF09`,
    `\u89E3\u9501\u5F39\u7A97\u8D85\u65F6\uFF1A${c.unlockPromptTimeoutSec}s \xB7 \u8FDE\u7EED\u5931\u8D25\u4E0A\u9650\uFF1A${c.unlockMaxFailStreak}`,
    `DB \u4F1A\u8BDD\u7A7A\u95F2\u56DE\u6536\uFF1A${c.sessionIdleSec}s \xB7 \u6700\u957F\u5B58\u6D3B\uFF1A${c.sessionMaxAgeSec}s \xB7 \u4E8B\u52A1\u60AC\u6302\u56DE\u6EDA\uFF1A${c.txIdleRollbackSec}s`,
    `\u67E5\u8BE2\u8D85\u65F6\uFF1A${c.queryTimeoutSec}s \xB7 maxRows\uFF1A${c.maxRows} \xB7 \u786E\u8BA4\u7B56\u7565\uFF1A${c.confirmPolicy}`,
    `\u5BA1\u8BA1\uFF1A${c.audit.enabled ? `\u5F00\uFF08${c.audit.dir}\uFF09` : "\u5173"}`
  ];
  ctx.ui.notify(lines.join("\n"), "info");
}
var ENV_ORDER;
var init_db = __esm({
  "src/commands/db.ts"() {
    "use strict";
    init_connections();
    init_plugin();
    init_scope();
    init_master();
    init_seal();
    init_dialect();
    init_permission();
    init_sanitize();
    init_register();
    init_pool();
    init_pool();
    init_retire();
    init_conn_form();
    ENV_ORDER = ["dev", "test", "uat", "prod"];
  }
});

// src/dialects/relational-dialect.ts
init_sql_text();
init_dialect();
var RelationalDialect = class {
  // ── 会话级长连接 ─────────────────────────────
  async openConnection(config, timeoutMs) {
    const opening = this.doConnect(config, timeoutMs);
    try {
      return await withTimeout(opening, timeoutMs, "\u8FDE\u63A5\u6570\u636E\u5E93");
    } catch (err) {
      void opening.then((late) => late.close()).catch(() => void 0);
      throw err;
    }
  }
  // ── 即开即关（连接测试用，不进会话池） ─────────
  async withConnection(config, fn, timeoutMs = 1e4) {
    const conn = await this.openConnection(config, timeoutMs);
    try {
      return await fn(conn);
    } finally {
      await conn.close();
    }
  }
  async testConnection(config) {
    const start = Date.now();
    try {
      const version = await this.withConnection(config, (conn) => this.versionQuery(conn.client));
      return { success: true, version, latency: `${Date.now() - start}ms` };
    } catch (err) {
      return {
        success: false,
        // 错误信息交给上层 sanitize（剥 host/user），此处原样上抛
        error: err instanceof Error ? err.message : String(err),
        latency: `${Date.now() - start}ms`
      };
    }
  }
  // ── 语句裁决（vendor 原样） ──────────────────
  isAllowed(sql, readonly) {
    const stmts = splitStatements(sql);
    if (stmts.length === 0) return { ok: false, reason: "SQL \u8BED\u53E5\u4E3A\u7A7A" };
    for (const s of stmts) {
      if (isDropStatement(s)) {
        return { ok: false, reason: `\u7981\u6B62\u6267\u884C DROP \u64CD\u4F5C\uFF1A${s.slice(0, 80)}`, summary: `DROP\uFF08\u786C\u9650\u5236\uFF09: ${s.slice(0, 60)}` };
      }
    }
    const first = stmts[0];
    const kind = /^\s*(\w+)/.exec(first)?.[1]?.toUpperCase() ?? "SQL";
    const targets = [...first.matchAll(/\b(?:FROM|INTO|UPDATE|TABLE)\s+([A-Za-z0-9_."]+)/gi)].map((m) => m[1]).slice(0, 3).join(", ");
    const summary = `${kind}${targets ? " " + targets : ""}\uFF08\u5171 ${stmts.length} \u6761\u8BED\u53E5\uFF09`;
    if (readonly) {
      for (const s of stmts) {
        if (isWriteStatement(s)) {
          const why = writeReasonOf(s) ?? "\u975E\u67E5\u8BE2\u8BED\u53E5";
          return { ok: false, reason: `\u53EA\u8BFB\u6A21\u5F0F\u4E0B\u4E0D\u5141\u8BB8\u6267\u884C\u975E\u67E5\u8BE2\u8BED\u53E5\uFF08${why}\uFF09\uFF1A${s.slice(0, 80)}`, isWrite: true, summary };
        }
      }
    }
    const isWrite = stmts.some(isWriteStatement);
    const highRisk = isWrite && stmts.some((s) => isWriteStatement(s) && isHighRiskStatement(s));
    return { ok: true, isWrite, highRisk, summary };
  }
  // ── 在已有连接上执行（vendor executeOn 的长连接版） ──
  /** 在已有连接上逐条执行语句数组（P0-1：全部结果带序号返回，不再静默只留最后一条）。
   *  调用方（工具层）已保证每条元素是单条语句（元素验证拒绝内含多条）。
   *  任一条失败即中止：autocommit 语义下已执行的不回滚，failedAt 给出确切断点。 */
  async executeOn(client, stmts, opts) {
    const start = Date.now();
    const results = [];
    for (let i = 0; i < stmts.length; i++) {
      const s = stmts[i];
      const t0 = Date.now();
      try {
        const r = await this.doExecute(client, s, opts);
        const truncated = r.columns.length > 0 && r.rowCount > r.rows.length;
        results.push({ index: i + 1, stmt: s, result: { success: true, ...r, truncated, duration: `${Date.now() - t0}ms` } });
      } catch (err) {
        return {
          success: false,
          results,
          failedAt: i + 1,
          error: err instanceof Error ? err.message : String(err),
          duration: `${Date.now() - start}ms`
        };
      }
    }
    return { success: true, results, duration: `${Date.now() - start}ms` };
  }
};

// src/dialects/mysql.ts
init_dialect();
var JDBC_RE = /^jdbc:mysql:\/\/([^:/?#]+)(?::(\d+))?\/([^?#]+).*$/;
var NATIVE_RE = /^mysql:\/\/(?:([^:/?#@]+)(?::([^/?#@]*))?@)?([^:/?#]+)(?::(\d+))?\/([^?#]+).*$/;
function parseMysqlUrl(url) {
  const clean = url.split("?")[0];
  const m = clean.match(JDBC_RE);
  if (m) {
    const host = m[1];
    const port = m[2] ? parseInt(m[2], 10) : 3306;
    const database = m[3];
    if (!host || !database) return null;
    return { host, port, database };
  }
  const n = clean.match(NATIVE_RE);
  if (n) {
    const host = n[3];
    const port = n[4] ? parseInt(n[4], 10) : 3306;
    const database = n[5];
    if (!host || !database) return null;
    const out = { host, port, database };
    if (n[1] !== void 0) out.username = decodeURIComponent(n[1]);
    if (n[2] !== void 0) out.password = decodeURIComponent(n[2]);
    return out;
  }
  return null;
}
var MysqlDialect = class extends RelationalDialect {
  id = "mysql";
  label = "MySQL";
  family = "relational";
  defaultPort = 3306;
  parseUrl(url) {
    return parseMysqlUrl(url);
  }
  displayUrl(config) {
    return `mysql://${config.host}:${config.port}/${config.database}`;
  }
  async doConnect(config, timeoutMs) {
    const { createConnection } = await import("mysql2/promise");
    const conn = await createConnection({
      host: config.host,
      port: config.port,
      user: config.username,
      password: config.password,
      database: config.database ? config.database : void 0,
      charset: "utf8mb4",
      connectTimeout: timeoutMs
      // 内网丢包时不让 TCP 默认超时把会话挂死
    });
    return {
      type: "mysql",
      client: conn,
      async close() {
        await conn.end();
      }
    };
  }
  async doExecute(client, stmt, opts) {
    const mysqlConn = client;
    const timeoutMs = opts.timeoutSec * 1e3;
    const maxRows = opts.maxRows;
    try {
      await mysqlConn.execute(`SET max_execution_time = ${timeoutMs}`);
    } catch {
    }
    let result;
    try {
      result = await mysqlConn.execute(stmt);
    } catch (err) {
      const code = err?.code ?? "";
      const msg = err instanceof Error ? err.message : String(err);
      if (code !== "ER_UNSUPPORTED_PS" && !/prepared statement protocol/i.test(msg)) throw err;
      result = await mysqlConn.query(stmt);
    }
    const [rows, fields] = result;
    if (Array.isArray(fields) && fields.length > 0) {
      const columns = fields.map((f) => f.name);
      const data = rows.slice(0, maxRows).map((r) => columns.map((col) => r[col]));
      return { columns, rows: data, rowCount: rows.length };
    }
    const affected = rows?.affectedRows ?? 0;
    return { columns: [], rows: [], rowCount: affected };
  }
  // vendor DbConnection 没有 ping（它每次查询新建连接不需要探活），会话池必须自己补
  async ping(client) {
    await client.ping();
  }
  async versionQuery(client) {
    const [rows] = await client.execute("SELECT version() AS v");
    return rows[0].v;
  }
  async listTablesOn(client, config, pattern) {
    try {
      const mysqlConn = client;
      const bound = !!config.database;
      const sql = bound ? "SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME" : "SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA NOT IN ('mysql','information_schema','performance_schema','sys') ORDER BY TABLE_SCHEMA, TABLE_NAME LIMIT 5000";
      const [rows] = await mysqlConn.execute(sql, bound ? [config.database] : []);
      const all = rows.map((r) => ({
        schema: bound ? "" : r.TABLE_SCHEMA,
        name: r.TABLE_NAME,
        type: r.TABLE_TYPE === "BASE TABLE" ? "TABLE" : r.TABLE_TYPE,
        description: r.TABLE_COMMENT || ""
      }));
      const tables = filterTables(all, pattern);
      return { success: true, tables, count: tables.length };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  async describeTableOn(client, config, table) {
    if (!table.trim()) {
      return { success: false, error: "\u8868\u540D\u4E0D\u80FD\u4E3A\u7A7A" };
    }
    try {
      const mysqlConn = client;
      const parts = table.split(".").map((p) => `\`${p.replace(/`/g, "``")}\``);
      const quoted = parts.join(".");
      const [rows] = await mysqlConn.execute(`DESCRIBE ${quoted}`);
      const cols = rows.map((r) => ({
        name: r.Field,
        type: r.Type,
        nullable: r.Null === "YES",
        default: r.Default,
        primaryKey: r.Key === "PRI",
        comment: ""
      }));
      try {
        const dot = table.indexOf(".");
        const schemaOf = dot > 0 ? table.slice(0, dot) : config.database;
        const tableOf = dot > 0 ? table.slice(dot + 1) : table;
        const [commentRows] = await mysqlConn.execute(
          "SELECT COLUMN_NAME, COLUMN_COMMENT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?",
          [schemaOf, tableOf]
        );
        const commentMap = new Map(
          commentRows.map((r) => [
            r.COLUMN_NAME,
            r.COLUMN_COMMENT
          ])
        );
        for (const col of cols) {
          col.comment = commentMap.get(col.name) || "";
        }
      } catch {
      }
      return { success: true, columns: cols, count: cols.length };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
};
var mysqlDialect = new MysqlDialect();
register(mysqlDialect);

// src/index.ts
init_register();
init_db();

// src/guard/secret-paths.ts
var SECRET_BASENAMES = ["pi-db-connections.json", "pi-db-config.json", "mk.bin"];
function isSecretRef(text) {
  if (!text) return false;
  const lower = text.toLowerCase().replace(/\\/g, "/");
  for (const name of SECRET_BASENAMES) {
    let idx = lower.indexOf(name);
    while (idx >= 0) {
      const before = idx === 0 ? "/" : lower[idx - 1];
      const afterIdx = idx + name.length;
      const after = afterIdx >= lower.length ? "" : lower[afterIdx];
      if (`/"' 	:=`.includes(before) && (after === "" || `/"' 	`.includes(after))) {
        return true;
      }
      idx = lower.indexOf(name, idx + 1);
    }
  }
  return false;
}

// src/guard/secret-files.ts
function isToolCallEventType(toolName, event) {
  return event.toolName === toolName;
}
function guardSecretFiles(pi) {
  pi.on("tool_call", async (event) => {
    if (isToolCallEventType("read", event)) {
      if (isSecretRef(event.input.path)) {
        return {
          block: true,
          reason: "pi-db \u914D\u7F6E\u6587\u4EF6\u542B\u52A0\u5BC6\u51ED\u636E\uFF0C\u7981\u6B62\u6A21\u578B\u8BFB\u53D6\uFF08\u542B\u5BC6\u6587\u4E0E kdf \u53C2\u6570\uFF09\u3002\u8BF7\u901A\u8FC7 /db \u7BA1\u7406\u8FDE\u63A5\u3002"
        };
      }
    }
    if (isToolCallEventType("bash", event)) {
      if (isSecretRef(event.input.command)) {
        return {
          block: true,
          reason: "pi-db \u914D\u7F6E\u6587\u4EF6\u542B\u52A0\u5BC6\u51ED\u636E\uFF0C\u7981\u6B62\u901A\u8FC7 shell \u8BBF\u95EE\u3002\u8BF7\u901A\u8FC7 /db \u7BA1\u7406\u8FDE\u63A5\u3002"
        };
      }
    }
    if (isToolCallEventType("write", event) && isSecretRef(String(event.input.path ?? ""))) {
      return { block: true, reason: "pi-db \u914D\u7F6E\u6587\u4EF6\u7531\u6269\u5C55\u539F\u5B50\u7BA1\u7406\uFF0C\u7981\u6B62\u76F4\u63A5\u5199\u5165\u3002\u8BF7\u901A\u8FC7 /db \u7BA1\u7406\u8FDE\u63A5\u3002" };
    }
    if (isToolCallEventType("edit", event) && isSecretRef(String(event.input.path ?? ""))) {
      return { block: true, reason: "pi-db \u914D\u7F6E\u6587\u4EF6\u7531\u6269\u5C55\u539F\u5B50\u7BA1\u7406\uFF0C\u7981\u6B62\u76F4\u63A5\u7F16\u8F91\u3002\u8BF7\u901A\u8FC7 /db \u7BA1\u7406\u8FDE\u63A5\u3002" };
    }
    return;
  });
}

// src/index.ts
init_plugin();

// src/session/sweep.ts
init_pool();
init_retire();
init_audit();
var SWEEPER_SYM = /* @__PURE__ */ Symbol.for("pi.db.sweeper");
var SWEEP_OPTS = { readonly: true, maxRows: 1, timeoutSec: 5 };
async function sweepOnce(settings2) {
  const pool = getPool();
  const now = Date.now();
  let retired = 0;
  for (const live of [...pool.sessions.values()]) {
    if (live.inTransaction && txIdleMs(live) > settings2.txIdleRollbackSec * 1e3) {
      live.inTransaction = false;
      try {
        await live.dialect.executeOn(live.conn.client, ["ROLLBACK"], SWEEP_OPTS);
        appendAudit({
          event: "tx_forced_rollback",
          session: live.key.split(":")[0],
          conn: live.connId,
          env: live.env,
          detail: `idle ${Math.round(txIdleMs(live) / 1e3)}s`
        });
      } catch {
      }
    }
    const idleMs = now - live.lastUsedAt;
    const ageMs = now - live.createdAt;
    if (idleMs > settings2.sessionIdleSec * 1e3) {
      await retireSession(pool, live, "idle");
      retired++;
    } else if (ageMs > settings2.sessionMaxAgeSec * 1e3) {
      await retireSession(pool, live, "ttl");
      retired++;
    }
  }
  return retired;
}
function startSweeper(settings2) {
  const g = globalThis;
  if (g[SWEEPER_SYM]) return;
  const timer = setInterval(() => {
    void sweepOnce(settings2).catch(() => void 0);
  }, 3e4);
  timer.unref();
  g[SWEEPER_SYM] = timer;
}
function sweepSettingsOf(cfg) {
  return {
    sessionIdleSec: cfg.sessionIdleSec,
    sessionMaxAgeSec: cfg.sessionMaxAgeSec,
    txIdleRollbackSec: cfg.txIdleRollbackSec
  };
}

// src/index.ts
init_retire();

// src/ui/pill.ts
init_connections();
init_scope();
init_master();
var PILL_KEY = "pi-db";
function refreshPillStatus(ctx) {
  try {
    const scope = readScope(ctx);
    const total = loadConnections().connections.length;
    const writes = scope.filter((e) => e.level === "write").length;
    const lock = isUnlocked() ? "" : "\u{1F512}";
    const text = `${lock}\u{1F5C4} ${scope.length}/${total}${writes > 0 ? ` \xB7W${writes}` : ""}`;
    ctx.ui.setStatus(PILL_KEY, text);
  } catch {
  }
}
function registerPillClick(pi) {
  const g = globalThis;
  const api = g[/* @__PURE__ */ Symbol.for("pi-starline.pill-api.v1")];
  if (!api?.register || !api.showBubble) return;
  api.register(PILL_KEY, ({ ctx, pill }) => {
    void openConnBubble(pi, ctx, api, pill);
  });
}
async function openConnBubble(pi, ctx, api, pill) {
  const conns = loadConnections().connections;
  if (conns.length === 0) {
    ctx.ui.notify("\u8FD8\u6CA1\u6709\u8FDE\u63A5\u3002\u8FD0\u884C /db \u2192 \u8FDE\u63A5 \u2192 \u65B0\u589E\u3002", "info");
    return;
  }
  const cur = readScope(ctx);
  const sel = new Map(conns.map((c) => [c.id, levelOf(c.id, cur)]));
  let cursorRow = 0;
  let note = "";
  const buildContent = () => {
    const body = conns.map((c, i) => {
      const lv = sel.get(c.id) ?? 0;
      const canWrite = c.env !== "prod" && c.maxLevel === "write";
      const mark = lv === 0 ? canWrite ? "[__]" : "[_X]" : lv === 1 ? canWrite ? "[R_]" : "[RX]" : "[RW]";
      const env = c.env === "prod" ? "\u{1F512}PROD" : c.env.toUpperCase().padEnd(4);
      const lockNote = "";
      return {
        // id 是后台随机字段不展示；人类标识是显示名
        text: `${mark} ${env} ${c.label}${lockNote}`,
        // current：bubble 打开时的初始选中行（↑↓ 从此移动）
        current: i === cursorRow,
        onSelect: () => step(c.id, i)
      };
    });
    if (note) body.push(note);
    return {
      title: "\u6570\u636E\u5E93 \xB7 \u672C\u4F1A\u8BDD",
      body,
      hint: "\u2191\u2193 \u9009\u62E9 \xB7 enter/\u70B9\u51FB \u5207\u6863 \xB7 esc \u5173\u95ED \xB7 \u5B8C\u6574\u64CD\u4F5C /db"
    };
  };
  const step = (id, row) => {
    const c = conns.find((x) => x.id === id);
    if (!c) return;
    const lv = sel.get(id) ?? 0;
    let next = (lv + 1) % 3;
    cursorRow = row;
    if (next === 2 && (c.env === "prod" || c.maxLevel === "read")) {
      note = c.env === "prod" ? "PROD \u8FDE\u63A5\u4E0D\u53EF\u6388\u4E88\u5199\u6743\u9650" : `\u8FDE\u63A5 ${id} \u88AB\u9650\u5B9A\u4E3A\u53EA\u8BFB\uFF08maxLevel=read\uFF09`;
      next = 0;
    } else {
      note = "";
    }
    note = "";
    sel.set(id, next);
    const selected = conns.filter((x) => (sel.get(x.id) ?? 0) > 0).map((x) => ({ id: x.id, level: sel.get(x.id) === 2 ? "write" : "read" }));
    saveScope(pi, selected);
    void Promise.resolve().then(() => (init_db(), db_exports)).then(({ syncScope: syncScope2 }) => syncScope2(pi, ctx, selected));
    refreshPillStatus(ctx);
    show();
  };
  const show = () => {
    api.showBubble(ctx, buildContent, pill);
  };
  show();
}
function levelOf(id, scope) {
  const e = scope.find((s) => s.id === id);
  return e ? e.level === "write" ? 2 : 1 : 0;
}

// src/index.ts
var EXIT_HOOK_SYM = /* @__PURE__ */ Symbol.for("pi.db.exitHook");
function index_default(pi) {
  registerDbTools(pi);
  guardSecretFiles(pi);
  registerDbCommand(pi);
  pi.on("session_start", async (_event, ctx) => {
    restoreActivationFromSession(pi, ctx);
    startSweeper(sweepSettingsOf(loadConfig()));
    registerPillClick(pi);
    refreshPillStatus(ctx);
  });
  pi.on("session_shutdown", async (event) => {
    if (event.reason === "reload") return;
    await retireAll(event.reason);
  });
  const g = globalThis;
  if (!g[EXIT_HOOK_SYM]) {
    g[EXIT_HOOK_SYM] = true;
    process.on("exit", () => {
    });
  }
}
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
