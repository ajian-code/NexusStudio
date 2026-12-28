import { decode } from "./decode";
import type { ImportReply, ImportRequest } from "./types";

self.onmessage = async ({ data }: MessageEvent<ImportRequest>) => {
  try {
    self.postMessage(await decode(data));
  } catch (error) {
    const message =
      error instanceof Error && error.message
        ? error.message
        : "无法读取文件，请检查工作簿";
    self.postMessage({ error: message } satisfies ImportReply);
  }
};
