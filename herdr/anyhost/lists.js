export const SESSION_LABEL = "anyhost.session";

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

export const movedTo = (list, from, to) => {
  if (from < 0 || to < 0 || from === to || from >= list.length) return list;
  const rest = list.filter((_, at) => at !== from);
  return [...rest.slice(0, to), list[from], ...rest.slice(to)];
};

export const pinDropOf = (ids, key, at, isPinned) => {
  const sorted = movedTo(ids, ids.indexOf(key), at);
  const place = sorted.indexOf(key);
  if (sorted.join("\0") === ids.join("\0") || (!isPinned && place === sorted.length - 1)) return null;
  return { pin: !isPinned, sessions: [key], before: sorted[place + 1] ?? null };
};

export const orderDropOf = (order, none) => ({ items: order.filter((key) => key !== none), before: null });
