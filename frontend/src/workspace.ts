import { createContext, useContext } from "react";
import type { Home, Run } from "./types";

interface Workspace {
  identity: string;
  project: string;
  location: string;
  projects: Record<string, string>;
  defaults: Home;
  recentSources: Run[];
  run?: Run;
  view: string;
  setProject: (project: string) => void;
  openGuide: (chapter?: string) => void;
}
export const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("工作台尚未载入");
  return value;
}
