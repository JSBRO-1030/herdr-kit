// auto-tabs 패널 순수 계산 — 호스트 import 없음(node 시험용). 레이아웃 트리 → snapshot → ops 계획.
export const TOOLS = ["files", "files-plus", "changes", "graph"];
export const SIDES = {
  right: { stack: "panel-body", vis: "panel" },
  bottom: { stack: "panel-bottom", vis: "panel-bottom" },
};
export const DEFAULT_PANELS = ["files", "changes"];
// moveTree 가 복사본에서 지우는, 실행 중에만 있는 필드 이름. 기본 빈 목록.
export const STRIP = [];

const SIDE_KEYS = Object.keys(SIDES);
const isTool = (id) => typeof id === "string" && TOOLS.includes(id);
// Side chat 블록 id. 기록(opts.sc)이 이 공간 것이라 한 것만 보이고, 나머지는 away(고르지도 보이지도 않음).
export const isSc = (id) => typeof id === "string" && /^sc-[1-9][0-9]?$/.test(id);
const mineSc = (opts, id) => Boolean(opts?.space) && isSc(id) && opts?.sc?.[id] === opts.space;
// claude 대화 번호(UUID) 모양 검사 — argv 에 넣기 전 필수.
export const isUuid = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export const panelsOf = (v) => (Array.isArray(v) ? v : [...DEFAULT_PANELS]);

export function eligible(id, { panels, hideFiles } = {}) {
  const list = panelsOf(panels);
  if (id === "files") return list.includes("files") && !hideFiles;
  if (id === "changes") return list.includes("changes");
  return id === "files-plus" || id === "graph";
}

export function validClosed(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isTool))];
}

export function findNode(root, id) {
  if (!isObj(root)) return null;
  if (root.id === id) return root;
  if (!Array.isArray(root.children)) return null;
  for (const c of root.children) {
    const hit = findNode(c, id);
    if (hit) return hit;
  }
  return null;
}

// 아래는 우리 header 가 있는 스택만 소유. 잘못된 스택은 없는 쪽.
function sideStack(root, side) {
  const stack = findNode(root, SIDES[side].stack);
  if (stack?.type !== "stack" || !Array.isArray(stack.children)) return null;
  if (side === "bottom" && !(isObj(stack.header) && isObj(stack.header.content) && stack.header.content.mod === "panel-tabs")) return null;
  return stack;
}

// → {side, stack, index} | null | {error:"dup"}
export function locate(root, id) {
  const hits = [];
  for (const side of SIDE_KEYS) {
    const stack = sideStack(root, side);
    const kids = Array.isArray(stack?.children) ? stack.children : [];
    const index = kids.findIndex((c) => c?.id === id);
    if (index >= 0) hits.push({ side, stack: SIDES[side].stack, index });
  }
  if (hits.length > 1) return { error: "dup" };
  return hits[0] ?? null;
}

const emptySide = () => ({ exists: false, shown: false, active: null, children: [], ok: [], chips: [], sc: [], away: [], foreign: [] });

export function snapshot(root, opts = {}, closed = []) {
  const shut = validClosed(closed);
  const out = {};
  for (const side of SIDE_KEYS) {
    const stack = sideStack(root, side);
    const vis = findNode(root, SIDES[side].vis);
    if (!stack || !vis) { out[side] = emptySide(); continue; }
    const children = (Array.isArray(stack.children) ? stack.children : []).map((c) => c?.id).filter((x) => typeof x === "string");
    out[side] = {
      exists: true,
      shown: !vis.hidden,
      active: stack.active ?? null,
      children,
      // 닫힘 무시하고 eligible 인 도구(다시 열 수 있는 것)
      ok: children.filter((c) => isTool(c) && eligible(c, opts)),
      chips: children.filter((c) => isTool(c) && eligible(c, opts) && !shut.includes(c)),
      // sc = 이 공간 기록에 있는 Side chat · away = 그 밖 sc-*(다른 공간 · 기록 없음) · foreign = 도구도 sc 도 아닌 블록
      sc: children.filter((c) => mineSc(opts, c)),
      away: children.filter((c) => isSc(c) && !mineSc(opts, c)),
      foreign: children.filter((c) => !isTool(c) && !isSc(c)),
    };
  }
  return out;
}

export function recordOf(snap) {
  const rec = {};
  for (const side of SIDE_KEYS) {
    const s = snap?.[side];
    rec[side] = s?.exists ? { shown: Boolean(s.shown), active: s.active ?? null } : { shown: false, active: null };
  }
  return rec;
}

export function matches(snap, expect) {
  if (typeof expect === "function") return Boolean(expect(snap));
  if (isObj(expect)) {
    if (!isObj(snap)) return false;
    return Object.keys(expect).every((k) => matches(snap[k], expect[k]));
  }
  if (Array.isArray(expect)) return JSON.stringify(snap) === JSON.stringify(expect);
  return snap === expect;
}

const select = (side, child) => ({ cmd: "layout.select", args: { stack: SIDES[side].stack, child } });
const show = (side) => ({ cmd: "layout.show", args: { id: SIDES[side].vis } });
const hide = (side) => ({ cmd: "layout.hide", args: { id: SIDES[side].vis } });

// 쪽을 id 로 보이게: 필요한 ops 만.
function reveal(s, side, id, ops, expect) {
  if (s.active !== id) ops.push(select(side, id));
  if (!s.shown) ops.push(show(side));
  expect[side] = { shown: true, active: id };
}

export function planRestore(snap, rec) {
  const ops = [], expect = {};
  for (const side of SIDE_KEYS) {
    const s = snap?.[side];
    if (!s?.exists) continue;
    if (!isObj(rec?.[side]) && s.shown && (s.foreign.includes(s.active) || s.sc.includes(s.active))) {
      expect[side] = { shown: true, active: s.active };
      continue;
    }
    const r = isObj(rec?.[side]) ? rec[side] : { shown: false, active: null };
    // [경고] away(다른 공간 Side chat)는 pick 에 절대 넣지 않는다 — 넣으면 남의 대화가 보인다.
    const pick = [...s.chips, ...s.sc, ...s.foreign];
    if (r.shown && pick.length) {
      const want = pick.includes(r.active) ? r.active : pick.includes(s.active) ? s.active : pick[0];
      reveal(s, side, want, ops, expect);
    } else {
      if (s.shown) ops.push(hide(side));
      expect[side] = { shown: false };
    }
  }
  return { ops, expect };
}

export function planNormalize(snap) {
  const ops = [], expect = {};
  for (const side of SIDE_KEYS) {
    const s = snap?.[side];
    if (!s?.exists || !s.shown) continue;
    if (!s.chips.length && !s.sc.length && !s.foreign.length) {
      ops.push(hide(side)); expect[side] = { shown: false };
      continue;
    }
    // active 가 known 비chip(TOOLS 인데 chip 아님) 또는 away 일 때만 자리를 뜸. foreign/sc/없음은 그대로.
    if ((isTool(s.active) && !s.chips.includes(s.active)) || s.away.includes(s.active)) {
      const to = s.chips[0] ?? s.sc[0] ?? s.foreign[0];
      ops.push(select(side, to)); expect[side] = { active: to };
    }
  }
  return { ops, expect };
}

// 닫을 때/옮길 때 쓰는 이웃: 뒤쪽 chip 우선, 없으면 앞쪽 chip, 없으면 rest(= 이 공간 sc → foreign, away 제외)의 첫 것.
function neighbour(children, after, before, isChip, rest) {
  for (let i = after; i < children.length; i++) if (isChip(children[i])) return children[i];
  for (let i = before; i >= 0; i--) if (isChip(children[i])) return children[i];
  return rest[0] ?? null;
}

function sideOf(snap, id) {
  const hit = SIDE_KEYS.filter((k) => snap?.[k]?.exists && snap[k].children.includes(id));
  return hit.length === 1 ? hit[0] : null;
}

const noop = (closed) => ({ ops: [], closed, expect: {} });

export function planOpen(snap, closed, id) {
  const shut = validClosed(closed);
  const side = isTool(id) || isSc(id) ? sideOf(snap, id) : null;
  if (!side) return noop(shut);
  const s = snap[side];
  if (!s.ok.includes(id) && !s.sc.includes(id)) return noop(shut); // 열 수 없는 도구(숨긴 Files · 꺼진 Changes) · 이 공간 것 아닌 Side chat
  const next = shut.filter((c) => c !== id);
  const ops = [], expect = {};
  reveal(s, side, id, ops, expect);
  return { ops, closed: next, expect };
}

export function planClose(snap, closed, id) {
  const shut = validClosed(closed);
  if (!isTool(id)) return noop(shut);
  const next = shut.includes(id) ? shut : [...shut, id];
  const side = sideOf(snap, id);
  if (!side) return { ops: [], closed: next, expect: {} };
  const s = snap[side];
  const ops = [], expect = {};
  if (s.active === id && s.chips.includes(id)) {
    const isChip = (c) => s.chips.includes(c) && c !== id;
    const to = neighbour(s.children, s.children.indexOf(id) + 1, s.children.indexOf(id) - 1, isChip, [...s.sc, ...s.foreign]);
    if (to) { ops.push(select(side, to)); expect[side] = { active: to }; }
    else if (s.shown) { ops.push(hide(side)); expect[side] = { shown: false }; }
  }
  return { ops, closed: next, expect };
}

// Side chat 닫기 계획(이 공간 sc 만): 그 쪽 active 가 id 면 이웃 select 또는 숨김 → terminal.kill(args.terminal 은 owner 가 기록에서 채움).
// expect = 그 블록이 어느 쪽에도 없음(Herdr 가 kill 뒤 자동으로 지움) — 함수형.
export function planScClose(snap, id) {
  const gone = (sn) => !SIDE_KEYS.some((k) => sn?.[k]?.children?.includes(id));
  const side = isSc(id) ? sideOf(snap, id) : null;
  if (!side || !snap[side].sc.includes(id)) return { ops: [], expect: gone };
  const s = snap[side];
  const ops = [];
  if (s.active === id) {
    const isChip = (c) => s.chips.includes(c);
    const to = neighbour(s.children, s.children.indexOf(id) + 1, s.children.indexOf(id) - 1, isChip, [...s.sc.filter((c) => c !== id), ...s.foreign]);
    if (to) ops.push(select(side, to));
    else if (s.shown) ops.push(hide(side));
  }
  // [경고] kill 은 비가역 — owner 가 «이 공간 기록이 있는 id» 일 때만 대상 주소를 채워 실행한다.
  ops.push({ cmd: "terminal.kill", args: { terminal: null } });
  return { ops, expect: gone };
}

// Side chat 블록 붙이기(큐 안의 layout.set 한 번): JSON 복사 트리에 블록 더함. 이미 그 id 가 있으면 exists · 쪽이 없으면 no-dest.
// reveal=false(기록 공간 ≠ 지금 공간)면 블록만 더하고 active · 보임은 건드리지 않는다 — 남의 공간 대화가 보이면 안 됨.
export function planScAttach(root, id, terminal, side = "right", reveal = true) {
  if (!isSc(id) || typeof terminal !== "string" || !terminal) return { error: "unknown-id" };
  if (typeof side !== "string" || !Object.hasOwn(SIDES, side)) return { error: "no-dest" };
  const tree = JSON.parse(JSON.stringify(root));
  const stack = sideStack(tree, side), vis = findNode(tree, SIDES[side].vis);
  if (!stack || !vis) return { error: "no-dest" };
  if (findNode(tree, id)) return { error: "exists" };
  stack.children.push({ id, type: "block", content: { terminal } });
  if (!reveal) return { tree, expect: (sn) => Boolean(sn?.[side]?.children?.includes(id)) };
  stack.active = id;
  vis.hidden = false;
  return { tree, expect: { [side]: { shown: true, active: id } } };
}

export function planToggle(snap, closed, id) {
  const shut = validClosed(closed);
  if (!isTool(id)) return noop(shut);
  if (shut.includes(id)) return planOpen(snap, shut, id);
  const side = sideOf(snap, id);
  if (!side || !snap[side].chips.includes(id)) return noop(shut);
  const s = snap[side];
  if (s.shown && s.active === id) return { ops: [hide(side)], closed: shut, expect: { [side]: { shown: false } } };
  const ops = [], expect = {};
  reveal(s, side, id, ops, expect);
  return { ops, closed: shut, expect };
}

function strip(node) {
  if (!isObj(node)) return;
  for (const f of STRIP) delete node[f];
  if (Array.isArray(node.children)) node.children.forEach(strip);
}

export function moveTree(root, id, dest, opts = {}, closed = []) {
  if (!isTool(id) && !isSc(id)) return { error: "unknown-id" };
  if (isSc(id) && !mineSc(opts, id)) return { error: "missing" }; // 이 공간 Side chat 만 옮김
  if (typeof dest !== "string" || !Object.hasOwn(SIDES, dest)) return { error: "no-dest" };
  // QuickJS 에 structuredClone 이 없을 수 있음 — 레이아웃은 JSON 이므로 JSON 왕복 복사.
  const tree = JSON.parse(JSON.stringify(root));
  strip(tree);
  const dStack = sideStack(tree, dest), dVis = findNode(tree, SIDES[dest].vis);
  if (!dStack || !dVis) return { error: "no-dest" };
  const at = locate(tree, id);
  if (!at) return { error: "missing" };
  if (at.error) return { error: at.error };
  if (at.side === dest) return { error: "same-side" };
  const src = at.side;
  const sStack = findNode(tree, SIDES[src].stack), sVis = findNode(tree, SIDES[src].vis);
  const shut = validClosed(closed).filter((c) => c !== id);
  const [block] = sStack.children.splice(at.index, 1);
  const expect = {};
  if (sStack.active === id) {
    const rest = sStack.children;
    const ids = rest.map((c) => c?.id);
    const isChip = (c) => isTool(c) && eligible(c, opts) && !shut.includes(c);
    const fallback = [...ids.filter((c) => mineSc(opts, c) && c !== id), ...ids.filter((c) => !isTool(c) && !isSc(c))];
    const to = neighbour(ids, at.index, at.index - 1, isChip, fallback);
    if (to) { sStack.active = to; expect[src] = { active: to }; }
    else {
      if (ids.length) sStack.active = ids[0]; else delete sStack.active;
      sVis.hidden = true;
      expect[src] = { shown: false, active: sStack.active ?? null };
    }
  }
  dStack.children.push(block);
  dStack.active = id;
  dVis.hidden = false;
  expect[dest] = { shown: true, active: id };
  return { tree, closed: shut, expect };
}

export function parseCommand(str) {
  if (typeof str !== "string") return null;
  const p = str.trim().split(":");
  if (p.length === 1) return isTool(p[0]) ? { op: "toggle", id: p[0] } : p[0] === "sidechat" ? { op: "sidechat" } : p[0] === "term-down" ? { op: "termdown" } : null;
  const [op, id, side] = p;
  if (!isTool(id) && !isSc(id)) return null;
  if (op === "toggle" && p.length === 2 && isTool(id)) return { op, id };
  if (op === "close" && p.length === 2) return { op, id };
  if (op === "open" && p.length === 2) return { op, id };
  if (op === "move" && p.length === 3 && Object.hasOwn(SIDES, side)) return { op, id, side };
  return null;
}

// ---- 소유자 상태 ----
const safeParse = (s) => { try { return typeof s === "string" ? JSON.parse(s) : undefined; } catch { return undefined; } };
const cleanSide = (v) => (isObj(v) && typeof v.shown === "boolean" && (v.active === null || typeof v.active === "string"))
  ? { shown: v.shown, active: v.active } : { shown: false, active: null };

export function loadState(v2Str, v1Str) {
  const v2 = safeParse(v2Str);
  if (isObj(v2) && v2.v === 2 && isObj(v2.spaces)) {
    const spaces = {};
    for (const [sid, rec] of Object.entries(v2.spaces)) {
      if (sid === "__proto__" || !isObj(rec)) continue;
      spaces[sid] = { right: cleanSide(rec.right), bottom: cleanSide(rec.bottom) };
    }
    return { v: 2, spaces };
  }
  const v1 = safeParse(v1Str);
  const spaces = {};
  if (isObj(v1)) {
    for (const [sid, val] of Object.entries(v1)) {
      if (sid === "__proto__") continue;
      if (typeof val === "string" && val) spaces[sid] = { right: { shown: true, active: val }, bottom: { shown: false, active: null } };
      else if (val === null) spaces[sid] = { right: { shown: false, active: null }, bottom: { shown: false, active: null } };
    }
  }
  return { v: 2, spaces };
}

export function saveState(state) {
  const spaces = {};
  if (isObj(state?.spaces)) {
    for (const [sid, rec] of Object.entries(state.spaces)) {
      if (sid === "__proto__" || !isObj(rec)) continue;
      spaces[sid] = { right: cleanSide(rec.right), bottom: cleanSide(rec.bottom) };
    }
  }
  return JSON.stringify({ v: 2, spaces });
}

// ---- Side chat 기록(owner localStorage "sidechats.v1") ----
// {v:1, items:{ "sc-1": {space, machine|null, terminal, of:{pane,terminal}|null, session:uuid|null, t} }} — 잘못된 항목은 버린다.
export function loadSc(str) {
  const items = {};
  const v = safeParse(str);
  if (isObj(v) && v.v === 1 && isObj(v.items)) {
    for (const [id, r] of Object.entries(v.items)) {
      if (!isSc(id) || !isObj(r) || typeof r.space !== "string" || !r.space || typeof r.terminal !== "string" || !r.terminal) continue;
      const of = isObj(r.of) && typeof r.of.pane === "string" && typeof r.of.terminal === "string" ? { pane: r.of.pane, terminal: r.of.terminal } : null;
      items[id] = { space: r.space, machine: typeof r.machine === "string" && r.machine ? r.machine : null, terminal: r.terminal, of, session: isUuid(r.session) ? r.session : null, t: typeof r.t === "number" ? r.t : 0 };
    }
  }
  return { v: 1, items };
}
export const saveSc = (sc) => JSON.stringify({ v: 1, items: isObj(sc?.items) ? sc.items : {} });
// shared panel-tabs.sc 에 쓰는 지도 {id: space} (키 순서 고정)
export function scMapOf(sc) {
  const out = {};
  for (const id of Object.keys(sc?.items ?? {}).sort()) out[id] = sc.items[id].space;
  return out;
}
