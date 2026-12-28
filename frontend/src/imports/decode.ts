import { unzipSync } from "fflate";
import { dimensions, excel, identify, priors, sheetCsv } from "./workbook.ts";
import type { ImportBundle, ImportReply, ImportRequest } from "./types";

interface Book {
  label: string;
  bytes: Uint8Array;
}

async function bytes(file: File) {
  return new Uint8Array(await file.arrayBuffer());
}

// Only materialize the three workbooks in memory. Check the advertised expansion
// before fflate allocates a buffer, including the size of stored ZIP entries.
function unpack(data: Uint8Array): Book[] {
  const files = new Map<string, string>();
  let total = 0;
  try {
    const entries = unzipSync(data, {
      filter({ name, compression, originalSize, size }) {
        const path = name.replaceAll("\\", "/").split("/");
        const base = path.at(-1) ?? "";
        if (
          !/\.xlsx?$/i.test(base) ||
          path.includes("__MACOSX") ||
          /^(?:\.|~\$)/.test(base)
        ) {
          return false;
        }
        if (
          path.includes("..") ||
          !path[0] ||
          /^[a-z]:/i.test(name) ||
          ![0, 8].includes(compression)
        ) {
          throw new Error("ZIP 内的文件路径或压缩方式不受支持");
        }
        if (files.size >= 3 || files.has(name)) {
          throw new Error("ZIP 内有多余或重复的工作簿，请只保留同一批三份文件");
        }
        total += Math.max(size, originalSize);
        if (total > 512 * 1024 * 1024)
          throw new Error("ZIP 内工作簿解压后超过 512 MB");
        files.set(name, base);
        return true;
      },
    });
    return Array.from(files, ([name, label]) => ({
      label,
      bytes: entries[name],
    }));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("ZIP")) throw error;
    throw new Error("无法打开 ZIP，请使用未加密的平台导出包");
  }
}

async function booksFrom(files: readonly File[]): Promise<Book[]> {
  if (files.length === 1 && /\.zip$/i.test(files[0].name))
    return unpack(await bytes(files[0]));
  if (files.length > 3 || !files.every((file) => /\.xlsx?$/i.test(file.name))) {
    throw new Error("请选择一个 ZIP 或同时选择三份 Excel");
  }
  return Promise.all(
    files.map(async (file) => ({ label: file.name, bytes: await bytes(file) })),
  );
}

async function bundle(
  files: readonly File[],
  probe: boolean,
): Promise<ImportBundle | null> {
  const books = await booksFrom(files);
  const roles = books.map(({ bytes, label }) => {
    try {
      return identify(bytes, label);
    } catch (error) {
      if (!probe) throw error;
      return null;
    }
  });
  // An ordinary three-file BigQuery upload should not be mistaken for a platform bundle.
  if (
    probe &&
    !roles.some((r) => r?.role === "prior" || r?.role === "dimension")
  )
    return null;

  const labels = {
    cube: "Datacube",
    dimension: "Dimension",
    prior: "Prior（Config）",
  };
  const batches = new Set<string>();
  const found = new Set<keyof typeof labels>();
  let cube: (Book & { index: number }) | undefined;
  let dimension: Book | undefined;
  let prior: Book | undefined;
  for (const [i, book] of books.entries()) {
    const match = roles[i];
    if (!match)
      throw new Error(
        book.label + " 无法识别，请核对同一批 Datacube、Dimension 和 Prior",
      );
    if (found.has(match.role))
      throw new Error("重复的 " + labels[match.role] + "，请检查所选文件");
    found.add(match.role);
    const batch = book.label.match(
      /^【(?:Datacube|Dimension|Config|Prior)】(.+)_V\d+\.xlsx?$/i,
    );
    if (batch) batches.add(batch[1]);
    if (match.role === "cube") cube = { ...book, index: match.index };
    else if (match.role === "dimension") dimension = book;
    else prior = book;
  }
  if (!cube || !dimension || !prior) {
    const missing = [
      !cube && labels.cube,
      !dimension && labels.dimension,
      !prior && labels.prior,
    ];
    throw new Error(
      "缺少 " + missing.filter(Boolean).join("、") + "，请重新选择同一批文件",
    );
  }
  if (batches.size > 1)
    throw new Error("三个文件来自不同批次，请核对任务名称和日期");
  return {
    text: sheetCsv(cube.bytes, cube.index),
    cube: { label: cube.label },
    dimension: { label: dimension.label, rows: dimensions(dimension.bytes) },
    prior: { label: prior.label, rows: priors(prior.bytes) },
  };
}

export async function decode(request: ImportRequest): Promise<ImportReply> {
  switch (request.kind) {
    case "bundle":
      return {
        kind: "bundle",
        result: await bundle(request.files, request.probe),
      };
    case "excel":
      return {
        kind: "excel",
        result: excel(await bytes(request.file), request.index),
      };
    case "dimension":
      return {
        kind: "dimension",
        result: dimensions(await bytes(request.file)),
      };
    case "prior":
      return { kind: "prior", result: priors(await bytes(request.file)) };
  }
}
