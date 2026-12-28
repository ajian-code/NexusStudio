import { read, set_cptable, SSF, utils } from "xlsx";
import type { ParsingOptions, WorkBook, WorkSheet } from "xlsx";
import * as codepages from "xlsx/dist/cpexcel.full.mjs";
import type {
  CompanionRole,
  DimensionRow,
  ExcelResult,
  PriorRow,
} from "./types";

// The ESM distribution needs the legacy XLS code pages registered explicitly.
set_cptable(codepages);

const formatter: {
  is_date(format: string): boolean;
  format(format: string, value: number, options: { date1904: boolean }): string;
} = SSF;

const invalidExcel = "无法读取 Excel。请确认文件未加密，或另存为 XLSX 后重试。";

function workbook(bytes: Uint8Array, options: ParsingOptions = {}): WorkBook {
  // SheetJS also accepts arbitrary text; reject renamed text files as workbooks.
  if (
    !(bytes[0] === 0x50 && bytes[1] === 0x4b) &&
    !(bytes[0] === 0xd0 && bytes[1] === 0xcf) &&
    bytes[0] !== 0x09
  ) {
    throw new Error(invalidExcel);
  }
  try {
    const book = read(bytes, {
      dense: true,
      cellText: false,
      cellHTML: false,
      cellFormula: false,
      ...options,
    });
    if (book.SheetNames.length) return book;
  } catch {
    // Keep library-specific parsing and unsupported-encryption errors local.
  }
  throw new Error(invalidExcel);
}

export function sheetCsv(bytes: Uint8Array, index: number): string {
  if (!Number.isInteger(index) || index < 0)
    throw new Error("请选择有效的工作表");
  const book = workbook(bytes, { sheets: index, nodim: true, cellNF: true });
  const sheet = book.Sheets[book.SheetNames[index]];
  if (!sheet) throw new Error("请选择有效的工作表");
  if (!sheet["!ref"]) return "";
  const date1904 = Boolean(book.Workbook?.WBProps?.date1904);
  // Dates are calendar days, not local timestamps. Percentages remain raw numbers.
  for (const row of sheet["!data"] ?? []) {
    if (!row) continue;
    for (const cell of row) {
      if (
        cell?.t === "n" &&
        typeof cell.v === "number" &&
        typeof cell.z === "string" &&
        formatter.is_date(cell.z)
      ) {
        cell.v = formatter.format("yyyy-mm-dd", cell.v, { date1904 });
        cell.t = "s";
      }
    }
  }
  return utils.sheet_to_csv(sheet, { rawNumbers: true, blankrows: false });
}

export function excel(bytes: Uint8Array, index?: number): ExcelResult {
  const names =
    index === undefined
      ? workbook(bytes, { bookSheets: true }).SheetNames
      : null;
  if (names && names.length > 1) return { names };
  return { names, text: sheetCsv(bytes, index ?? 0) };
}

function table(sheet: WorkSheet): unknown[][] {
  return utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: false,
    raw: true,
  });
}

function key(value: unknown): string {
  return String(value).trim().toLowerCase().replace(/[ _-]/g, "");
}

type BookRole = { role: "cube"; index: number } | { role: CompanionRole };

export function identify(bytes: Uint8Array, label: string): BookRole {
  const book = workbook(bytes, { sheetRows: 2 });
  const roles: BookRole[] = [];
  for (const [index, name] of book.SheetNames.entries()) {
    const rows = table(book.Sheets[name]);
    for (const row of rows.slice(0, 2)) {
      const keys = new Set(row.map(key));
      if (keys.has("varname") && keys.has("roimmu") && keys.has("roimsigma")) {
        roles.push({ role: "prior" });
      } else if (
        keys.has("varname") &&
        keys.has("mappingname") &&
        keys.has("spdname") &&
        name.trim().toLowerCase() === "media"
      ) {
        roles.push({ role: "dimension" });
      } else if (
        row === rows[0] &&
        ["date", "week", "time"].some((k) => keys.has(k))
      ) {
        roles.push({ role: "cube", index });
      }
    }
  }
  if (roles.length !== 1) {
    throw new Error(
      label + " 无法唯一识别，请核对 Datacube、Dimension 和 Prior 表头",
    );
  }
  return roles[0];
}

const columns = {
  dimension: {
    required: ["varname", "mappingname", "spdname"],
    optional: ["datatype", "unit"],
  },
  prior: {
    required: [
      "varname",
      "roi_m_mu",
      "roi_m_sigma",
      "alpha_m_left",
      "alpha_m_right",
      "slope_m_loc",
      "ec_m_loc",
      "ec_m_scale",
      "ec_m_low",
      "ec_m_high",
    ],
    optional: ["mean%", "dev"],
  },
};

function* dictionary(bytes: Uint8Array, role: CompanionRole) {
  const book = workbook(bytes);
  const { required, optional } = columns[role];
  for (const name of book.SheetNames) {
    const sheet = name.trim().toLowerCase();
    if (
      role === "dimension" &&
      !["media", "non-media", "non_media"].includes(sheet)
    )
      continue;
    const rows = table(book.Sheets[name]);
    const start = rows
      .slice(0, 2)
      .findIndex((row) => row.some((v) => key(v) === "varname"));
    if (start < 0) continue;
    const header = rows[start].map(key);
    const indexes = new Map<string, number>();
    for (const field of [...required, ...optional]) {
      const normalized = key(field);
      const index = header.indexOf(normalized);
      if (
        header.lastIndexOf(normalized) !== index ||
        (index < 0 && required.includes(field))
      ) {
        throw new Error(name + " 缺少唯一列 " + field);
      }
      indexes.set(field, index);
    }
    for (const row of rows.slice(start + 1)) {
      if (row.every((v) => v === "")) continue;
      const value = (field: string) => row[indexes.get(field) ?? -1];
      const varname = String(value("varname") ?? "");
      if (!varname || varname.trim() !== varname) {
        throw new Error(name + " 的 VarName 为空或首尾有空格");
      }
      yield { sheet, varname, value };
    }
  }
}

export function dimensions(bytes: Uint8Array): DimensionRow[] {
  const rows: DimensionRow[] = [];
  for (const { sheet, varname, value } of dictionary(bytes, "dimension")) {
    const entry: DimensionRow = { sheet, varname };
    for (const key of ["mappingname", "spdname", "datatype", "unit"] as const) {
      const cell = value(key);
      if (cell != null && cell !== "") entry[key] = String(cell);
    }
    rows.push(entry);
  }
  if (!rows.some((row) => row.sheet === "media")) {
    throw new Error("Dimension 需要包含渠道的 media 工作表");
  }
  return rows;
}

export function priors(bytes: Uint8Array): PriorRow[] {
  const rows: PriorRow[] = [];
  for (const { varname, value } of dictionary(bytes, "prior")) {
    function numeric(field: string): number {
      const cell = value(field);
      if (cell == null || String(cell).trim() === "")
        throw new Error("Prior 缺少 " + field + " 数值");
      if (
        (typeof cell !== "string" && typeof cell !== "number") ||
        !Number.isFinite(Number(cell))
      ) {
        throw new Error("Prior 的 " + field + " 必须是数字");
      }
      return Number(cell);
    }
    const entry: PriorRow = {
      varname,
      roi_m_mu: numeric("roi_m_mu"),
      roi_m_sigma: numeric("roi_m_sigma"),
      alpha_m_left: numeric("alpha_m_left"),
      alpha_m_right: numeric("alpha_m_right"),
      slope_m_loc: numeric("slope_m_loc"),
      ec_m_loc: numeric("ec_m_loc"),
      ec_m_scale: numeric("ec_m_scale"),
      ec_m_low: numeric("ec_m_low"),
      ec_m_high: numeric("ec_m_high"),
    };
    if (value("mean%") != null && value("mean%") !== "")
      entry.mean_pct = numeric("mean%");
    if (value("dev") != null && value("dev") !== "") entry.dev = numeric("dev");
    rows.push(entry);
  }
  if (!rows.length) throw new Error("未找到 Prior 参数，请核对前两行表头");
  return rows;
}
