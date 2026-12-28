import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  csvPreview,
  prepareBundle,
  readBundle,
  readCompanion,
  readExcel,
  sampleCsv,
  type CompanionRole,
} from "../imports";
import {
  fromBundle,
  guessMapping,
  message,
  metricKeys,
  preview,
  type Draft,
} from "./draft";

async function load(
  files: File[],
  index: number | undefined,
  signal: AbortSignal,
): Promise<Partial<Draft>> {
  const [file] = files;
  if (files.length > 1 || /\.zip$/i.test(file.name)) {
    const data = await readBundle(files, false, signal);
    return fromBundle(await prepareBundle(data, signal));
  }
  const suggested = file.name
    .replace(/^【Datacube】/i, "")
    .replace(/\.[^.]+$/, "")
    .slice(0, 100);
  if (/\.xlsx?$/i.test(file.name)) {
    const result = await readExcel(file, index, signal);
    if (result.text === undefined) return { sheets: result.names };
    const sheet = result.names?.[index || 0];
    return {
      ...preview(
        new Blob([result.text], { type: "text/csv" }),
        csvPreview(result.text),
      ),
      sheets: result.names || undefined,
      sheet: index,
      suggested,
      fileLabel: sheet ? `${file.name} · ${sheet}` : file.name,
    };
  }
  if (!/\.csv$/i.test(file.name))
    throw Error("仅支持 ZIP、CSV、XLSX、XLS 文件或平台导出的三份文件");
  return {
    ...preview(file, await sampleCsv(file, signal)),
    fileLabel: file.name,
    suggested,
  };
}
function replaceFile(d: Draft, fields: Partial<Draft>) {
  const { mapping: m } = d;
  const columns = fields.columns || [];
  const exists = (name: string) => columns.includes(name);
  const mapping =
    fields.mapping && !fields.plan
      ? {
          ...fields.mapping,
          controls: m.controls.filter(exists),
          treatments: m.treatments.filter(exists),
          time_column: exists(m.time_column)
            ? m.time_column
            : fields.mapping.time_column,
          kpi_column: exists(m.kpi_column)
            ? m.kpi_column
            : fields.mapping.kpi_column,
          channels:
            m.channels.length &&
            m.channels.every((c) =>
              metricKeys(c).every((key) => exists(c[key] || "")),
            )
              ? m.channels
              : fields.mapping.channels,
        }
      : fields.mapping || m;
  const title =
    !d.title.trim() || d.title === d.suggested
      ? fields.suggested || ""
      : d.title;
  const sheets = fields.sheets ?? d.sheets;
  const fileLabel =
    d.sheet == null
      ? fields.fileLabel
      : `${d.files[0].name} · ${sheets?.[d.sheet]}`;
  return { ...d, ...fields, sheets, fileLabel, mapping, title };
}

type Slot = "data" | CompanionRole;
interface LoadState {
  loading?: boolean;
  error?: string;
}
export function useUpload(
  initial: Draft,
  setDraft: Dispatch<SetStateAction<Draft>>,
  dirty: () => void,
) {
  const requests = useRef<Partial<Record<Slot, AbortController>>>({});
  const [status, setStatus] = useState<Partial<Record<Slot, LoadState>>>({});
  async function process(
    slot: Slot,
    parse: (signal: AbortSignal) => Promise<Partial<Draft>>,
  ) {
    const controller = new AbortController();
    requests.current[slot]?.abort();
    requests.current[slot] = controller;
    const mark = (value: LoadState) =>
      setStatus((old) => ({ ...old, [slot]: value }));
    mark({ loading: true });
    try {
      const fields = await parse(controller.signal);
      if (controller.signal.aborted) return;
      setDraft((d) =>
        slot === "data" ? replaceFile(d, fields) : { ...d, ...fields },
      );
      mark({});
    } catch (error) {
      if (!controller.signal.aborted) mark({ error: message(error) });
    }
  }
  function select(files: File[], sheet?: number) {
    dirty();
    requests.current.data?.abort();
    const reset =
      !files.length || files.length > 1 || /\.zip$/i.test(files[0].name);
    if (reset) {
      requests.current.dimension?.abort();
      requests.current.prior?.abort();
      setStatus({});
    }
    setDraft((d) => ({
      ...d,
      files,
      sheet,
      sheets: sheet == null ? undefined : d.sheets,
      file: undefined,
      fileLabel: undefined,
      original: undefined,
      plan: undefined,
      bundle: undefined,
      columns: [],
      sample: [],
      excluded: [],
      origin: "",
      useDimension: false,
      ...((reset || d.bundle) && {
        prior: undefined,
        dimension: undefined,
        usePrior: true,
      }),
      ...(!files.length && {
        mapping: guessMapping([]),
        title: d.title === d.suggested ? "" : d.title,
        suggested: undefined,
      }),
    }));
    if (files.length)
      void process("data", (signal) => load(files, sheet, signal));
  }
  function attach(role: CompanionRole, file?: File) {
    dirty();
    requests.current[role]?.abort();
    setStatus((old) => ({ ...old, [role]: {} }));
    setDraft((d) => ({
      ...d,
      [role]: undefined,
      ...(role === "dimension"
        ? { origin: "", useDimension: false }
        : { usePrior: true }),
    }));
    if (!file) return;
    void process(role, async (signal) => {
      const label = file.name;
      if (role === "dimension")
        return {
          dimension: {
            file,
            label,
            rows: await readCompanion(file, role, signal),
          },
        };
      return {
        prior: { file, label, rows: await readCompanion(file, role, signal) },
      };
    });
  }
  useEffect(() => {
    if (initial.files.length && !initial.bundle) select(initial.files);
    return () =>
      Object.values(requests.current).forEach((controller) =>
        controller.abort(),
      );
  }, []);
  const error = Object.values(status).find((state) => state.error)?.error;
  const loading = Object.values(status).some((state) => state.loading);
  return { select, attach, status, error, loading };
}
