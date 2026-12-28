export const projectKey = (identity: string) =>
  "nexus.google.project." + identity;
export const validProject = (id: string) =>
  /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id);
