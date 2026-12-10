export const SESSION_LABEL = "anyhost.session";

export const patchedSessions = (sessions, changed, removed) => {
  const replaced = new Set([...removed, ...changed.map((s) => s.id)]);
  return [...changed, ...sessions.filter((s) => !replaced.has(s.id))];
};

export const subagentTerminals = (tab, panes, terminals, parentOf) => {
  const paned = new Set(panes.filter((p) => p.terminal).map((p) => p.terminal));
  const tree = new Set(panes.filter((p) => p.tab === tab && p.terminal).map((p) => p.terminal));
  const held = new Set(terminals.filter((x) => tree.has(x.address)).map((x) => x.labels?.[SESSION_LABEL]).filter(Boolean));
  const found = [];
  for (let grew = true; grew; ) {
    grew = false;
    for (const x of terminals) {
      const session = x.labels?.[SESSION_LABEL];
      const isUnder = session ? held.has(parentOf(session)) : tree.has(x.parent);
      if (x.state !== "live" || tree.has(x.address) || paned.has(x.address) || !isUnder) continue;
      tree.add(x.address);
      if (session) held.add(session);
      found.push(x.address);
      grew = true;
    }
  }
  return found;
};

export const programsUnder = (terminals, runners) => {
  const under = new Map();
  for (const x of terminals) if (x.parent && !x.labels?.[SESSION_LABEL] && !runners.has(x.address)) under.set(x.parent, [...(under.get(x.parent) ?? []), x]);
  return under;
};
