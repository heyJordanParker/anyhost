export const patchedSessions = (sessions, changed, removed) => {
  const replaced = new Set([...removed, ...changed.map((s) => s.id)]);
  return [...changed, ...sessions.filter((s) => !replaced.has(s.id))];
};
