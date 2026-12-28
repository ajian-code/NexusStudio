import { defineConfig, type Rollup } from "vite";
import react from "@vitejs/plugin-react";

// Share each Astryx module at the earliest screen that needs it. Follow
// static imports and re-exports only, leaving lazy pages to Rollup.
function groupComponents({
  getModuleInfo,
  getModuleIds,
}: Parameters<Rollup.GetManualChunk>[1]) {
  const groups = new Map<string, string>();
  const modules = [...getModuleIds()];
  for (const page of ["main", "WorkspaceApp", "Dashboard"]) {
    const queue = new Set(
      modules.filter((id) => id.endsWith(`/src/${page}.tsx`)),
    );
    for (const id of queue) {
      if (groups.has(id)) continue;
      groups.set(id, `astryx-${page}`);
      for (const dep of getModuleInfo(id)?.importedIds ?? []) {
        if (dep.includes("/node_modules/") && !dep.includes("/@astryxdesign/"))
          continue;
        const info = getModuleInfo(dep);
        if (
          info?.isIncluded ||
          Object.keys(info?.exportedBindings ?? {}).some((key) => key !== ".")
        )
          queue.add(dep);
      }
    }
  }
  return groups;
}
let components: Map<string, string> | undefined;

export default defineConfig({
  plugins: [react()],
  base: "/ui/",
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8796",
        changeOrigin: true,
        headers: { origin: "http://127.0.0.1:8796" },
      },
    },
  },
  build: {
    license: { fileName: "assets/THIRD_PARTY_LICENSES.txt" },
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id, graph) {
          if (id.includes("/node_modules/@astryxdesign/")) {
            components ??= groupComponents(graph);
            return components.get(id);
          }
          if (id.includes("/node_modules/lucide-react/")) return "icons";
          if (id.includes("/node_modules/zrender/")) return "render";
          if (
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/react/")
          )
            return "react";
          if (id.includes("/node_modules/@tanstack/")) return "tanstack";
        },
      },
    },
  },
});
