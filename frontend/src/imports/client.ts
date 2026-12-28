import type {
  CompanionRole,
  ImportBundle,
  ImportReply,
  ImportRequest,
  ImportResults,
} from "./types";

// Each request owns one worker. Termination also stops synchronous decompression
// when the user replaces a file, switches sheets, or closes the import dialog.
function run<K extends keyof ImportResults>(
  request: ImportRequest & { kind: K },
  signal?: AbortSignal,
): Promise<ImportResults[K]> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL("./excel.worker.ts", import.meta.url), {
      type: "module",
    });
    function cleanup() {
      signal?.removeEventListener("abort", abort);
      worker.terminate();
    }
    function abort() {
      cleanup();
      reject(signal?.reason);
    }
    function fail() {
      cleanup();
      reject(new Error("读取文件失败，请刷新后重试。"));
    }
    worker.onerror = worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<ImportReply<K>>) => {
      cleanup();
      if ("error" in data) reject(new Error(data.error));
      else if (data.kind !== request.kind)
        reject(new Error("文件解析结果不匹配"));
      else resolve(data.result);
    };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      worker.postMessage(request);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function readExcel(file: File, index?: number, signal?: AbortSignal) {
  return run({ kind: "excel", file, index }, signal);
}

export function readCompanion<K extends CompanionRole>(
  file: File,
  role: K,
  signal?: AbortSignal,
) {
  return run<K>({ kind: role, file }, signal);
}

export function readBundle(
  files: readonly File[],
  probe?: false,
  signal?: AbortSignal,
): Promise<ImportBundle>;
export function readBundle(
  files: readonly File[],
  probe: boolean,
  signal?: AbortSignal,
): Promise<ImportBundle | null>;
export function readBundle(
  files: readonly File[],
  probe = false,
  signal?: AbortSignal,
) {
  return run({ kind: "bundle", files, probe }, signal);
}
