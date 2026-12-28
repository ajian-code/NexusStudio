import "./theme.css";
import { createRoot } from "react-dom/client";
import { useState, useLayoutEffect, type ReactNode } from "react";
import { Theme, type ThemeMode } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { initialize, switchAccount, type Session } from "./data";

async function startStudio() {
  const [session, { Workspace }, home] = await Promise.all([
    initialize(),
    import("./WorkspaceApp"),
    ["", "#home"].includes(location.hash) ? import("./Dashboard") : undefined,
  ]);
  return { session, Workspace, dashboard: home?.Dashboard };
}
const newClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
function Studio() {
  const [mode, change] = useState<ThemeMode>(() => {
    const value = localStorage.getItem("ms-mode");
    return value === "light" || value === "dark" ? value : "system";
  });
  useLayoutEffect(() => {
    document.documentElement.dataset.mode = mode;
    localStorage.setItem("ms-mode", mode);
  }, [mode]);
  const [client] = useState(newClient);
  const initial = useQuery(
    { queryKey: ["initialize"], queryFn: startStudio, staleTime: Infinity },
    client,
  );
  const [account, setAccount] = useState<Session>();
  const session = account ?? initial.data?.session;
  const Workspace = initial.data?.Workspace;
  return (
    <Theme theme={neutralTheme} mode={mode}>
      {session && Workspace ? (
        <Account key={session.identity}>
          <Workspace
            dashboard={initial.data?.dashboard}
            session={session}
            mode={mode}
            change={change}
            onSwitch={(next) => {
              switchAccount(next);
              setAccount(next);
            }}
          />
        </Account>
      ) : (
        <div className="nx-empty" role="status">
          {initial.error ? (
            <>
              {initial.error.message}
              <Button label="重新连接" onClick={() => void initial.refetch()} />
            </>
          ) : (
            "正在载入 Nexus Studio…"
          )}
        </div>
      )}
    </Theme>
  );
}
// A new account gets a fresh cache, including chart data, queries and drafts.
function Account({ children }: { children: ReactNode }) {
  const [client] = useState(newClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<Studio />);
