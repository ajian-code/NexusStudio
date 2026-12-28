// The header and up to five complete sample rows. The full Blob is uploaded unchanged.
const previewLimit = 6;

export function csvPreview(text: string, complete = true): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const start = text.startsWith("\uFEFF") ? 1 : 0;
  for (let i = start; i < text.length && rows.length < previewLimit; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (quoted || (c !== "," && c !== "\r" && c !== "\n")) {
      field += c;
    } else {
      row.push(field);
      field = "";
      if (c !== ",") {
        if (row.length > 1 || row[0]) rows.push(row);
        row = [];
        if (c === "\r" && text[i + 1] === "\n") i++;
      }
    }
  }
  if (complete && rows.length < previewLimit && (field || row.length)) {
    rows.push([...row, field]);
  }
  return rows;
}

export async function sampleCsv(
  file: Blob,
  signal?: AbortSignal,
): Promise<string[][]> {
  for (let bytes = 65536; ; bytes *= 2) {
    signal?.throwIfAborted();
    const text = await file.slice(0, bytes).text();
    signal?.throwIfAborted();
    const complete = bytes >= file.size;
    const rows = csvPreview(text, complete);
    if (complete || rows.length === previewLimit) return rows;
  }
}
