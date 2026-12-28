let identity = "";
let token = "";
let requests = new AbortController();

export function selectAccount(account: string, csrf: string) {
  if (identity !== account) {
    requests.abort();
    requests = new AbortController();
    identity = account;
  }
  token = csrf;
}

export function accountFetch(url: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set("x-nexus-account", identity);
  return fetch(url, {
    ...options,
    headers,
    signal: options.signal
      ? AbortSignal.any([options.signal, requests.signal])
      : requests.signal,
  });
}

export async function api<T = unknown>(
  path: string,
  data?: object,
  signal?: AbortSignal,
): Promise<T> {
  const multipart = data instanceof FormData;
  const response = await accountFetch(
    "/api/" + path,
    data
      ? {
          method: "POST",
          headers: {
            "x-workbench": token,
            ...(!multipart && { "content-type": "application/json" }),
          },
          body: multipart ? data : JSON.stringify(data),
          signal,
        }
      : { signal },
  );
  const result = await response.json().catch((error: unknown) => {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new Error("服务异常，请刷新后核对任务状态");
  });
  if (!response.ok)
    throw Object.assign(
      new Error(result.error || result.detail || "请求失败"),
      { status: response.status },
    );
  return result;
}
export async function downloadFile(url: string, name: string) {
  const response = await accountFetch(url);
  if (!response.ok) throw Error("当前账号无法下载此文件，请重新打开");
  saveData(await response.blob(), name);
}
export function saveData(data: unknown, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    data instanceof Blob
      ? data
      : new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
