export const preferenceChange = (key, entry) => (entry === undefined ? `pref:${key}` : `pref:${key}:${entry}`);

export const withPreference = (preferences, change, value) => {
  const name = change.slice("pref:".length);
  const at = name.indexOf(":");
  const [key, entry] = at < 0 ? [name, undefined] : [name.slice(0, at), name.slice(at + 1)];
  if (entry === undefined) return value === null ? Object.fromEntries(Object.entries(preferences).filter(([each]) => each !== key)) : { ...preferences, [key]: value };
  const was = preferences[key];
  const entries = typeof was === "object" && was !== null && !Array.isArray(was) ? was : {};
  const next = value === null ? Object.fromEntries(Object.entries(entries).filter(([each]) => each !== entry)) : { ...entries, [entry]: value };
  return Object.keys(next).length === 0 ? withPreference(preferences, preferenceChange(key), null) : { ...preferences, [key]: next };
};
