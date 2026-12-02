// auto-tabs/panels.js 시험 — node --test mods/tests/auto-tabs.test.mjs
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  TOOLS, SIDES, STRIP, eligible, panelsOf, findNode, locate, snapshot, planRestore, planNormalize,
  planToggle, planOpen, planClose, moveTree, recordOf, matches, parseCommand, loadState, saveState, validClosed,
  isSc, planScAttach, planScClose, loadSc, saveSc, scMapOf,
} from "../auto-tabs/panels.js";
import { Owner, MAX_SC, SC_ARGV, SC_PROMPT } from "../auto-tabs/owner.js";
import { menuRows, isSc as ptIsSc, SC as PT_SC } from "../panel-tabs/model.js";

const blk = (id, extra = {}) => ({ id, type: "block", content: { mod: id }, ...extra });
// my-main 의 작은 사본. rightIds/bottomIds = 스택 자식, 값이 문자열이면 id, 객체면 그대로.
function fixture({ right = ["files", "files-plus", "changes", "graph"], bottom = [], rActive = right[0], bActive = bottom[0],
  panelHidden = false, bottomHidden = true, withBottom = true, dupOk = false } = {}) {
  const mk = (x) => (typeof x === "string" ? blk(x) : x);
  const idOf = (x) => (typeof x === "string" ? x : x.id);
  // 아래에 있는 도구는 오른쪽 기본 목록에서 뺌(id 겹침 방지). dup 시험은 두 목록을 직접 같은 id 로 만듦.
  if (!dupOk) right = right.filter((x) => !bottom.map(idOf).includes(idOf(x)));
  const stackR = { id: "panel-body", type: "stack", children: right.map(mk), header: { content: { mod: "panel-tabs", props: { stack: "panel-body" } }, height: 0 } };
  if (rActive !== undefined) stackR.active = rActive;
  const work = [
    { id: "tabs", type: "block", content: { mod: "auto-tabs" }, size: { px: 42 } },
    { id: "work-body", type: "row", padding: 8, gap: 8, children: [
      { id: "main", type: "block", content: { tab: "active" } },
      { id: "panel", type: "column", size: { px: 368 }, min: 280, hidden: panelHidden, children: [stackR] },
    ] },
  ];
  if (withBottom) {
    const b = { id: "panel-bottom", type: "stack", size: { px: 240 }, hidden: bottomHidden, children: bottom.map(mk), header: { content: { mod: "panel-tabs" }, height: 0 } };
    if (bActive !== undefined) b.active = bActive;
    work.push(b);
  }
  work.push({ id: "status", type: "block", size: { px: 28 } });
  return { id: "root", type: "row", children: [{ id: "sidebar", type: "column", children: [] }, { id: "work", type: "column", children: work }] };
}
const OPTS = { panels: ["files", "changes"], hideFiles: false };
const snapOf = (t, opts = OPTS, closed = []) => snapshot(t, opts, closed);
const allIds = (t, out = []) => { out.push(t.id); (t.children ?? []).forEach(c => allIds(c, out)); return out; };
const J = (x) => JSON.stringify(x);

test("TOOLS 순서 · SIDES 꼴", () => {
  assert.deepEqual(TOOLS, ["files", "files-plus", "changes", "graph"]);
  assert.deepEqual(SIDES, { right: { stack: "panel-body", vis: "panel" }, bottom: { stack: "panel-bottom", vis: "panel-bottom" } });
  assert.deepEqual(STRIP, []);
});

test("panelsOf 기본값", () => {
  assert.deepEqual(panelsOf(undefined), ["files", "changes"]);
  assert.deepEqual(panelsOf("x"), ["files", "changes"]);
  assert.deepEqual(panelsOf(["graph"]), ["graph"]);
});

test("eligible 규칙", () => {
  assert.equal(eligible("files", OPTS), true);
  assert.equal(eligible("files", { ...OPTS, hideFiles: true }), false);
  assert.equal(eligible("files", { panels: ["changes"] }), false);
  assert.equal(eligible("changes", { panels: ["files"] }), false);
  assert.equal(eligible("changes", {}), true);
  assert.equal(eligible("files-plus", { panels: [] }), true);
  assert.equal(eligible("graph", { panels: [] }), true);
  assert.equal(eligible("sc-1", OPTS), false);
});

test("findNode · locate", () => {
  const t = fixture({ right: ["files", "changes"], bottom: ["graph"] });
  assert.equal(findNode(t, "panel-body").id, "panel-body");
  assert.equal(findNode(t, "nope"), null);
  assert.deepEqual(locate(t, "changes"), { side: "right", stack: "panel-body", index: 1 });
  assert.deepEqual(locate(t, "graph"), { side: "bottom", stack: "panel-bottom", index: 0 });
  assert.equal(locate(t, "files-plus"), null);
  const dup = fixture({ right: ["files"], bottom: ["files"], dupOk: true });
  assert.deepEqual(locate(dup, "files"), { error: "dup" });
});

test("snapshot 기본 · chip/foreign 구분", () => {
  const t = fixture({ right: ["files", "ext-1", "changes", "graph"], bottom: [] });
  const s = snapOf(t, OPTS, ["graph"]);
  assert.equal(s.right.exists, true);
  assert.equal(s.right.shown, true);
  assert.equal(s.right.active, "files");
  assert.deepEqual(s.right.chips, ["files", "changes"]);
  assert.deepEqual(s.right.foreign, ["ext-1"]);
  assert.equal(s.bottom.shown, false);
  assert.equal(s.bottom.active, null);
});

test("snapshot 숨긴 Files 는 chip 아님", () => {
  const s = snapOf(fixture(), { ...OPTS, hideFiles: true });
  assert.deepEqual(s.right.chips, ["files-plus", "changes", "graph"]);
});

test("snapshot 꺼진 Changes 는 chip 아님", () => {
  const s = snapOf(fixture(), { panels: ["files"], hideFiles: false });
  assert.deepEqual(s.right.chips, ["files", "files-plus", "graph"]);
});

test("panel-bottom 없음 → exists false, 계획에서 건너뜀", () => {
  const t = fixture({ withBottom: false });
  const s = snapOf(t);
  assert.equal(s.bottom.exists, false);
  const r = planRestore(s, { right: { shown: true, active: "changes" }, bottom: { shown: true, active: "graph" } });
  assert.equal(r.ops.every(o => o.args.stack !== "panel-bottom" && o.args.id !== "panel-bottom"), true);
  assert.equal("bottom" in r.expect, false);
  assert.deepEqual(planNormalize(s).ops, []);
});

test("matches 부분 비교", () => {
  const s = snapOf(fixture());
  assert.equal(matches(s, {}), true);
  assert.equal(matches(s, { right: { active: "files" } }), true);
  assert.equal(matches(s, { right: { active: "graph" } }), false);
  assert.equal(matches(s, { right: { chips: ["files", "files-plus", "changes", "graph"] } }), true);
  assert.equal(matches(s, { right: { chips: ["files"] } }), false);
  assert.equal(matches(undefined, { right: {} }), false);
});

test("recordOf", () => {
  const s = snapOf(fixture({ bottom: ["graph"], bottomHidden: false }));
  assert.deepEqual(recordOf(s), { right: { shown: true, active: "files" }, bottom: { shown: true, active: "graph" } });
  const n = snapOf(fixture({ withBottom: false }));
  assert.deepEqual(recordOf(n).bottom, { shown: false, active: null });
});

// ---- planRestore ----
test("restore 기록 없음 → 둘 다 닫힘", () => {
  const t = fixture({ bottom: ["graph"], bottomHidden: false });
  const p = planRestore(snapOf(t), undefined);
  assert.deepEqual(p.ops, [{ cmd: "layout.hide", args: { id: "panel" } }, { cmd: "layout.hide", args: { id: "panel-bottom" } }]);
  assert.deepEqual(p.expect, { right: { shown: false }, bottom: { shown: false } });
});

test("restore 이미 닫힘 + 기록 없음 → ops 없음", () => {
  const t = fixture({ panelHidden: true });
  assert.deepEqual(planRestore(snapOf(t), undefined).ops, []);
});

test("restore 기록대로 select + show", () => {
  const t = fixture({ panelHidden: true });
  const p = planRestore(snapOf(t), { right: { shown: true, active: "changes" } });
  assert.deepEqual(p.ops, [
    { cmd: "layout.select", args: { stack: "panel-body", child: "changes" } },
    { cmd: "layout.show", args: { id: "panel" } },
  ]);
  assert.deepEqual(p.expect.right, { shown: true, active: "changes" });
});

test("restore 이미 맞으면 ops 없음", () => {
  const t = fixture({ panelHidden: false });
  assert.deepEqual(planRestore(snapOf(t), { right: { shown: true, active: "files" } }).ops, []);
});

test("restore 기록 active 가 고를 수 없으면 현재 active 유지", () => {
  const t = fixture({ rActive: "graph" });
  const p = planRestore(snapOf(t), { right: { shown: true, active: "zzz" } });
  assert.deepEqual(p.ops, []);
});

test("restore 기록 active 도 현재 active 도 못 고르면 chips[0]", () => {
  const t = fixture({ rActive: "files" });
  const p = planRestore(snapOf(t, { ...OPTS, hideFiles: true }), { right: { shown: true, active: "files" } });
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "files-plus" } }]);
});

test("restore 고를 것 없음 → hide", () => {
  const t = fixture({ right: [], rActive: undefined });
  const p = planRestore(snapOf(t), { right: { shown: true, active: "files" } });
  assert.deepEqual(p.ops, [{ cmd: "layout.hide", args: { id: "panel" } }]);
});

test("restore foreign active 유지(M0-d)", () => {
  const t = fixture({ right: ["files", "ext-1"], rActive: "ext-1", panelHidden: true });
  const p = planRestore(snapOf(t), { right: { shown: true, active: "ext-1" } });
  assert.deepEqual(p.ops, [{ cmd: "layout.show", args: { id: "panel" } }]);
  const p2 = planRestore(snapOf(fixture({ right: ["files", "ext-1"], rActive: "ext-1" })), { right: { shown: true, active: "ext-1" } });
  assert.deepEqual(p2.ops, []);
});

test("restore 아래쪽도 처리", () => {
  const t = fixture({ bottom: ["graph", "changes"], bActive: "graph" });
  const p = planRestore(snapOf(t), { right: { shown: true, active: "files" }, bottom: { shown: true, active: "changes" } });
  assert.deepEqual(p.ops, [
    { cmd: "layout.select", args: { stack: "panel-bottom", child: "changes" } },
    { cmd: "layout.show", args: { id: "panel-bottom" } },
  ]);
});

test("restore 멱등", () => {
  const t = fixture({ panelHidden: true });
  const rec = { right: { shown: true, active: "graph" }, bottom: { shown: false, active: null } };
  const p = planRestore(snapOf(t), rec);
  const t2 = fixture({ panelHidden: false, rActive: "graph" });
  assert.equal(matches(snapOf(t2), p.expect), true);
  assert.deepEqual(planRestore(snapOf(t2), rec).ops, []);
});

// ---- planNormalize ----
test("normalize 보이는 빈 쪽 → hide", () => {
  const t = fixture({ right: [], rActive: undefined });
  assert.deepEqual(planNormalize(snapOf(t)).ops, [{ cmd: "layout.hide", args: { id: "panel" } }]);
});

test("normalize 숨겨진 빈 쪽은 그대로", () => {
  const t = fixture({ right: [], rActive: undefined, panelHidden: true });
  assert.deepEqual(planNormalize(snapOf(t)).ops, []);
});

test("normalize 숨긴 Files active → 다른 chip", () => {
  const t = fixture({ rActive: "files" });
  const p = planNormalize(snapOf(t, { ...OPTS, hideFiles: true }));
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "files-plus" } }]);
  assert.deepEqual(p.expect, { right: { active: "files-plus" } });
});

test("normalize 숨긴 Files 만 남음 → hide (chip 0, foreign 0)", () => {
  const t = fixture({ right: ["files"], rActive: "files" });
  const s = snapOf(t, { ...OPTS, hideFiles: true });
  assert.deepEqual(s.right.chips, []);
  assert.deepEqual(planNormalize(s).ops, [{ cmd: "layout.hide", args: { id: "panel" } }]);
});

test("normalize 닫힌 도구 active → chip", () => {
  const t = fixture({ rActive: "files" });
  const p = planNormalize(snapOf(t, OPTS, ["files"]));
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "files-plus" } }]);
});

test("normalize 닫힌 active + chip 없음 + foreign → foreign 선택", () => {
  const t = fixture({ right: ["files", "ext-1"], rActive: "files" });
  const p = planNormalize(snapOf(t, OPTS, ["files"]));
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "ext-1" } }]);
});

test("normalize foreign active 는 그대로", () => {
  const t = fixture({ right: ["ext-1", "files"], rActive: "ext-1" });
  assert.deepEqual(planNormalize(snapOf(t, OPTS, ["files"])).ops, []);
});

test("normalize foreign 만 있는 쪽은 비지 않음", () => {
  const t = fixture({ right: ["ext-1"], rActive: "ext-1" });
  assert.deepEqual(planNormalize(snapOf(t)).ops, []);
});

test("normalize 빈 스택(active 키 없음) 허용 · 멱등", () => {
  const t = fixture({ right: [], rActive: undefined, panelHidden: true });
  assert.deepEqual(planNormalize(snapOf(t)).ops, []);
  const t2 = fixture({ rActive: "files" });
  const p = planNormalize(snapOf(t2, { ...OPTS, hideFiles: true }));
  const t3 = fixture({ rActive: "files-plus" });
  assert.equal(matches(snapOf(t3, { ...OPTS, hideFiles: true }), p.expect), true);
  assert.deepEqual(planNormalize(snapOf(t3, { ...OPTS, hideFiles: true })).ops, []);
});

// ---- planToggle / planOpen / planClose ----
test("toggle 닫힌 도구 → open + closed 에서 뺌", () => {
  const t = fixture({ panelHidden: true, rActive: "files" });
  const p = planToggle(snapOf(t, OPTS, ["graph"]), ["graph"], "graph");
  assert.deepEqual(p.ops, [
    { cmd: "layout.select", args: { stack: "panel-body", child: "graph" } },
    { cmd: "layout.show", args: { id: "panel" } },
  ]);
  assert.deepEqual(p.closed, []);
  assert.deepEqual(p.expect, { right: { shown: true, active: "graph" } });
});

test("toggle 보이고 active → hide", () => {
  const p = planToggle(snapOf(fixture()), [], "files");
  assert.deepEqual(p.ops, [{ cmd: "layout.hide", args: { id: "panel" } }]);
  assert.deepEqual(p.expect, { right: { shown: false } });
});

test("toggle 숨김 상태 + 이미 active → show 만", () => {
  const p = planToggle(snapOf(fixture({ panelHidden: true })), [], "files");
  assert.deepEqual(p.ops, [{ cmd: "layout.show", args: { id: "panel" } }]);
});

test("toggle 보이지만 다른 탭 active → select 만", () => {
  const p = planToggle(snapOf(fixture()), [], "changes");
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "changes" } }]);
});

test("toggle 아래쪽 도구는 아래쪽 노드로", () => {
  const t = fixture({ right: ["files"], bottom: ["graph"], bActive: "graph" });
  const p = planToggle(snapOf(t), [], "graph");
  assert.deepEqual(p.ops, [{ cmd: "layout.show", args: { id: "panel-bottom" } }]);
  const p2 = planToggle(snapOf(fixture({ right: ["files"], bottom: ["graph", "changes"], bActive: "changes" })), [], "graph");
  assert.deepEqual(p2.ops, [{ cmd: "layout.select", args: { stack: "panel-bottom", child: "graph" } }, { cmd: "layout.show", args: { id: "panel-bottom" } }]);
});

test("toggle 모르는 id · 못 여는 도구 → 무동작", () => {
  const s = snapOf(fixture(), { ...OPTS, hideFiles: true });
  assert.deepEqual(planToggle(s, [], "zzz").ops, []);
  assert.deepEqual(planToggle(s, [], "files").ops, []);
  assert.deepEqual(planToggle(s, ["files"], "files").ops, []);
});

test("toggle 중복 id(dup) → 무동작", () => {
  const t = fixture({ right: ["files"], bottom: ["files"], dupOk: true });
  assert.deepEqual(planToggle(snapOf(t), [], "files").ops, []);
});

test("open 이미 보이는 active → ops 없음, closed 만 정리", () => {
  const t = fixture();
  const p = planOpen(snapOf(t), ["files-plus"], "files");
  assert.deepEqual(p.ops, []);
  assert.deepEqual(p.closed, ["files-plus"]);
});

test("open 닫힌 도구: 원래 스택 안에서 select (블록 이동 없음)", () => {
  const t = fixture({ right: ["files"], bottom: ["graph", "changes"], bActive: "changes" });
  const p = planOpen(snapOf(t, OPTS, ["graph"]), ["graph"], "graph");
  assert.deepEqual(p.ops, [
    { cmd: "layout.select", args: { stack: "panel-bottom", child: "graph" } },
    { cmd: "layout.show", args: { id: "panel-bottom" } },
  ]);
  assert.deepEqual(p.closed, []);
});

test("close active 칩 → 다음 chip", () => {
  const p = planClose(snapOf(fixture({ rActive: "files" })), [], "files");
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "files-plus" } }]);
  assert.deepEqual(p.closed, ["files"]);
});

test("close 마지막 위치 active → 이전 chip", () => {
  const p = planClose(snapOf(fixture({ rActive: "graph" })), [], "graph");
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "changes" } }]);
});

test("close 닫힌 도구 건너뛰고 다음 chip", () => {
  const p = planClose(snapOf(fixture({ rActive: "files" }), OPTS, ["files-plus"]), ["files-plus"], "files");
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "changes" } }]);
  assert.deepEqual(p.closed, ["files-plus", "files"]);
});

test("close 마지막 chip → hide", () => {
  const t = fixture({ right: ["files-plus"], rActive: "files-plus" });
  const p = planClose(snapOf(t), [], "files-plus");
  assert.deepEqual(p.ops, [{ cmd: "layout.hide", args: { id: "panel" } }]);
  assert.deepEqual(p.expect, { right: { shown: false } });
});

test("close chip 없고 foreign 있음 → foreign 선택", () => {
  const t = fixture({ right: ["files-plus", "ext-1"], rActive: "files-plus" });
  const p = planClose(snapOf(t), [], "files-plus");
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "ext-1" } }]);
});

test("close 비활성 칩 → ops 없음, closed 만", () => {
  const p = planClose(snapOf(fixture()), [], "graph");
  assert.deepEqual(p.ops, []);
  assert.deepEqual(p.closed, ["graph"]);
});

test("close 이미 닫힌 것 → 멱등", () => {
  const p = planClose(snapOf(fixture(), OPTS, ["graph"]), ["graph"], "graph");
  assert.deepEqual(p.ops, []);
  assert.deepEqual(p.closed, ["graph"]);
});

test("close foreign active 는 건드리지 않음", () => {
  const t = fixture({ right: ["files", "ext-1"], rActive: "ext-1" });
  assert.deepEqual(planClose(snapOf(t), [], "files").ops, []);
});

test("close 모르는 id 무시", () => {
  const p = planClose(snapOf(fixture()), [], "ext-1");
  assert.deepEqual(p.ops, []);
  assert.deepEqual(p.closed, []);
});

test("close 숨은 쪽에서 active 였던 칩도 이웃으로 옮김", () => {
  const t = fixture({ panelHidden: true, rActive: "files" });
  const p = planClose(snapOf(t), [], "files");
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "files-plus" } }]);
});

test("close 후 상태에서 normalize/close 재계획 → ops 없음", () => {
  const t = fixture({ rActive: "files" });
  const p = planClose(snapOf(t), [], "files");
  const t2 = fixture({ rActive: "files-plus" });
  assert.equal(matches(snapOf(t2, OPTS, p.closed), p.expect), true);
  assert.deepEqual(planClose(snapOf(t2, OPTS, p.closed), p.closed, "files").ops, []);
  assert.deepEqual(planNormalize(snapOf(t2, OPTS, p.closed)).ops, []);
});

// ---- moveTree ----
const move = (t, id, dest, opts = OPTS, closed = []) => moveTree(t, id, dest, opts, closed);

test("move 입력 불변", () => {
  const t = fixture({ bottom: ["graph"] });
  const before = structuredClone(t);
  move(t, "changes", "bottom");
  move(t, "graph", "right");
  move(t, "nope", "bottom");
  assert.deepEqual(t, before);
});

test("move 블록을 대상 스택 끝으로 · 활성 · 보임", () => {
  const t = fixture({ bottom: ["graph"], bActive: "graph" });
  const r = move(t, "changes", "bottom");
  const b = findNode(r.tree, "panel-bottom");
  assert.deepEqual(b.children.map(c => c.id), ["graph", "changes"]);
  assert.equal(b.active, "changes");
  assert.equal(b.hidden, false);
  assert.deepEqual(findNode(r.tree, "panel-body").children.map(c => c.id), ["files", "files-plus"]);
  assert.deepEqual(r.expect.bottom, { shown: true, active: "changes" });
});

test("move 후 id 유일", () => {
  const t = fixture({ bottom: ["graph"] });
  for (const [id, d] of [["changes", "bottom"], ["graph", "right"]]) {
    const ids = allIds(move(t, id, d).tree);
    assert.equal(new Set(ids).size, ids.length);
  }
});

test("move 블록 내용 그대로(모든 필드)", () => {
  const rich = { id: "files-plus", type: "block", content: { mod: "files-plus", props: { a: [1, { b: 2 }] } }, size: { weight: 1 }, extra: "x", min: 5 };
  const t = fixture({ right: ["files", rich, "changes"], rActive: "files" });
  const r = move(t, "files-plus", "bottom");
  assert.deepEqual(findNode(r.tree, "files-plus"), rich);
});

test("move 무관 노드는 바이트 단위로 동일", () => {
  const t = fixture({ bottom: ["graph"] });
  const r = move(t, "changes", "bottom");
  for (const id of ["sidebar", "tabs", "main", "status"]) assert.equal(J(findNode(r.tree, id)), J(findNode(t, id)), id);
  const { children: _a, ...pa } = findNode(r.tree, "panel"), { children: _b, ...pb } = findNode(t, "panel");
  assert.equal(J(pa), J(pb));
  const { children: _c, ...wa } = findNode(r.tree, "work-body"), { children: _d, ...wb } = findNode(t, "work-body");
  assert.equal(J(wa), J(wb));
  // 스택 자체의 size/header/type 도 그대로
  const a = findNode(r.tree, "panel-bottom"), b = findNode(t, "panel-bottom");
  assert.equal(J(a.size), J(b.size)); assert.equal(J(a.header), J(b.header));
  assert.equal(J(findNode(r.tree, "panel-body").header), J(findNode(t, "panel-body").header));
});

test("move 원래 active 였으면 이웃 chip 으로", () => {
  const t = fixture({ rActive: "files-plus" });
  const r = move(t, "files-plus", "bottom");
  assert.equal(findNode(r.tree, "panel-body").active, "changes");
  assert.deepEqual(r.expect.right, { active: "changes" });
  assert.equal(findNode(r.tree, "panel").hidden, false);
});

test("move 원래 active 가 마지막이면 앞 chip", () => {
  const r = move(fixture({ rActive: "graph" }), "graph", "bottom");
  assert.equal(findNode(r.tree, "panel-body").active, "changes");
});

test("move active 가 아니면 원래 active 유지", () => {
  const r = move(fixture({ rActive: "files" }), "graph", "bottom");
  assert.equal(findNode(r.tree, "panel-body").active, "files");
  assert.equal("right" in r.expect, false);
});

test("move 이웃 없음 + foreign 있으면 foreign 선택", () => {
  const t = fixture({ right: ["files-plus", "ext-1"], rActive: "files-plus" });
  const r = move(t, "files-plus", "bottom");
  assert.equal(findNode(r.tree, "panel-body").active, "ext-1");
  assert.equal(findNode(r.tree, "panel").hidden, false);
});

test("move 마지막 chip → 원래 쪽 hide, active=첫 남은 자식", () => {
  const t = fixture({ right: ["files-plus", "files"], rActive: "files-plus" });
  const r = move(t, "files-plus", "bottom", { ...OPTS, hideFiles: true });
  assert.equal(findNode(r.tree, "panel").hidden, true);
  assert.equal(findNode(r.tree, "panel-body").active, "files");
  assert.deepEqual(r.expect.right, { shown: false, active: "files" });
});

test("move 빈 스택이 되면 active 키 삭제 · 스택 비어도 허용", () => {
  const t = fixture({ right: ["graph"], rActive: "graph" });
  const r = move(t, "graph", "bottom");
  const s = findNode(r.tree, "panel-body");
  assert.deepEqual(s.children, []);
  assert.equal("active" in s, false);
  assert.equal(findNode(r.tree, "panel").hidden, true);
  assert.deepEqual(r.expect.right, { shown: false, active: null });
  assert.equal(matches(snapOf(r.tree), r.expect), true);
});

test("move 아래 → 오른쪽: 아래 스택이 보임 노드라 hidden 직접", () => {
  const t = fixture({ right: ["files"], bottom: ["graph"], bActive: "graph", bottomHidden: false });
  const r = move(t, "graph", "right");
  assert.equal(findNode(r.tree, "panel-bottom").hidden, true);
  assert.equal(findNode(r.tree, "panel-body").active, "graph");
  assert.equal(findNode(r.tree, "panel").hidden, false);
});

test("move closed 에서 id 제거", () => {
  const r = move(fixture(), "graph", "bottom", OPTS, ["graph", "files"]);
  assert.deepEqual(r.closed, ["files"]);
});

test("move closed 도구는 이웃 후보 아님", () => {
  const t = fixture({ rActive: "files" });
  const r = move(t, "files", "bottom", OPTS, ["files-plus"]);
  assert.equal(findNode(r.tree, "panel-body").active, "changes");
});

test("move 오류: 모르는 id · 모르는 dest · 같은 쪽 · dup · missing", () => {
  const t = fixture({ bottom: ["graph"] });
  assert.deepEqual(move(t, "ext-1", "bottom"), { error: "unknown-id" });
  assert.deepEqual(move(t, "changes", "top"), { error: "no-dest" });
  assert.deepEqual(move(t, "changes", undefined), { error: "no-dest" });
  assert.deepEqual(move(t, "changes", "toString"), { error: "no-dest" });
  assert.deepEqual(move(fixture({ withBottom: false }), "changes", "bottom"), { error: "no-dest" });
  assert.deepEqual(move(t, "changes", "right"), { error: "same-side" });
  assert.deepEqual(move(fixture({ right: ["files"], bottom: ["files"], dupOk: true }), "files", "bottom"), { error: "dup" });
  assert.deepEqual(move(fixture({ right: ["files"] }), "graph", "bottom"), { error: "missing" });
});

test("move 멱등: 결과에 다시 계획해도 ops 없음", () => {
  const t = fixture({ bottom: ["graph"] });
  const r = move(t, "changes", "bottom");
  const s = snapOf(r.tree, OPTS, r.closed);
  assert.equal(matches(s, r.expect), true);
  assert.deepEqual(planNormalize(s).ops, []);
  assert.deepEqual(planRestore(s, recordOf(s)).ops, []);
  assert.deepEqual(move(r.tree, "changes", "bottom"), { error: "same-side" });
});

test("move 왕복 후 블록 동일", () => {
  const t = fixture();
  const a = move(t, "graph", "bottom");
  const b = move(a.tree, "graph", "right");
  assert.deepEqual(findNode(b.tree, "graph"), findNode(t, "graph"));
});

test("STRIP 은 복사본의 루트와 하위에서 필드를 지움", () => {
  const t = fixture({ bottom: ["graph"] });
  t.runtime = 1;
  findNode(t, "main").runtime = 2;
  findNode(t, "graph").runtime = 3;
  const before = structuredClone(t);
  STRIP.push("runtime");
  try {
    const r = move(t, "changes", "bottom");
    assert.deepEqual(t, before);
    assert.equal("runtime" in r.tree, false);
    assert.equal("runtime" in findNode(r.tree, "main"), false);
    assert.equal("runtime" in findNode(r.tree, "graph"), false);
    assert.equal(findNode(r.tree, "changes").id, "changes");
  } finally { STRIP.length = 0; }
  const r2 = move(t, "changes", "bottom");
  assert.equal(r2.tree.runtime, 1);
  assert.equal(findNode(r2.tree, "main").runtime, 2);
});

// ---- parseCommand ----
test("parseCommand 표", () => {
  const rows = [
    ["files", { op: "toggle", id: "files" }],
    ["graph", { op: "toggle", id: "graph" }],
    ["toggle:changes", { op: "toggle", id: "changes" }],
    ["open:files-plus", { op: "open", id: "files-plus" }],
    ["close:graph", { op: "close", id: "graph" }],
    ["move:graph:bottom", { op: "move", id: "graph", side: "bottom" }],
    ["move:files:right", { op: "move", id: "files", side: "right" }],
    ["  files-plus ", { op: "toggle", id: "files-plus" }],
    ["move:graph:top", null],
    ["move:graph", null],
    ["move:graph:bottom:x", null],
    ["move:zzz:bottom", null],
    ["close:zzz", null],
    ["open:", null],
    ["toggle:", null],
    ["zzz", null],
    ["", null],
    ["constructor", null],
    ["close:graph:x", null],
    ["foo:graph", null],
    [undefined, null],
    [42, null],
  ];
  for (const [inp, out] of rows) assert.deepEqual(parseCommand(inp), out, String(inp));
});

// ---- 상태 ----
test("loadState v2 정상", () => {
  const v2 = { v: 2, spaces: { a: { right: { shown: true, active: "files" }, bottom: { shown: false, active: null } } } };
  assert.deepEqual(loadState(J(v2), undefined), v2);
});

test("loadState v2 가 v1 보다 우선", () => {
  const out = loadState(J({ v: 2, spaces: {} }), J({ a: "files" }));
  assert.deepEqual(out, { v: 2, spaces: {} });
});

test("loadState v1 이관", () => {
  const out = loadState(null, J({ a: "changes", b: null, c: 5, d: "" }));
  assert.deepEqual(out, { v: 2, spaces: {
    a: { right: { shown: true, active: "changes" }, bottom: { shown: false, active: null } },
    b: { right: { shown: false, active: null }, bottom: { shown: false, active: null } },
  } });
});

test("loadState v2 깨짐/잘못된 꼴 → v1 이관", () => {
  for (const bad of ["{oops", J({ v: 1, spaces: {} }), J({ v: 2 }), J({ v: 2, spaces: [] }), "null", ""]) {
    assert.deepEqual(loadState(bad, J({ a: "graph" })).spaces.a.right, { shown: true, active: "graph" }, bad);
  }
});

test("loadState 둘 다 깨짐 → 빈 상태", () => {
  assert.deepEqual(loadState("{x", "[[["), { v: 2, spaces: {} });
  assert.deepEqual(loadState(undefined, undefined), { v: 2, spaces: {} });
  assert.deepEqual(loadState(null, J([1, 2])), { v: 2, spaces: {} });
  assert.deepEqual(loadState(null, "7"), { v: 2, spaces: {} });
});

test("loadState 잘못된 항목 제거 · 쪽 기본값", () => {
  const raw = { v: 2, spaces: {
    ok: { right: { shown: true, active: "files" }, bottom: { shown: true, active: "graph" } },
    bad1: 5, bad2: null, bad3: [],
    half: { right: { shown: "yes", active: "files" }, bottom: { shown: true, active: 7 } },
    none: {},
  } };
  const out = loadState(J(raw), null);
  assert.deepEqual(Object.keys(out.spaces).sort(), ["half", "none", "ok"]);
  assert.deepEqual(out.spaces.half, { right: { shown: false, active: null }, bottom: { shown: false, active: null } });
  assert.deepEqual(out.spaces.ok.bottom, { shown: true, active: "graph" });
});

test("loadState __proto__ 키 무시", () => {
  const out = loadState('{"v":2,"spaces":{"__proto__":{"right":{"shown":true,"active":"files"}}}}', null);
  assert.deepEqual(out, { v: 2, spaces: {} });
  assert.equal(({}).right, undefined);
});

test("saveState ↔ loadState 왕복 · 잘못된 입력", () => {
  const st = { v: 2, spaces: { a: { right: { shown: true, active: "files" }, bottom: { shown: false, active: null } } } };
  assert.deepEqual(loadState(saveState(st), null), st);
  assert.deepEqual(JSON.parse(saveState(undefined)), { v: 2, spaces: {} });
  assert.deepEqual(JSON.parse(saveState({ spaces: { x: 3 } })), { v: 2, spaces: {} });
});

test("validClosed", () => {
  assert.deepEqual(validClosed(["files", "files", "zzz", 3, "graph"]), ["files", "graph"]);
  assert.deepEqual(validClosed(undefined), []);
  assert.deepEqual(validClosed("files"), []);
});

test("기록 없는 공간 = 첫 공간 포함 둘 다 닫힘, state 조회 없음", () => {
  const st = loadState(null, null);
  const t = fixture({ bottom: ["graph"], bottomHidden: false });
  const p = planRestore(snapOf(t), st.spaces["first"]);
  assert.deepEqual(p.expect, { right: { shown: false }, bottom: { shown: false } });
  assert.equal(p.ops.length, 2);
});

// ---------------- owner.js 컨트롤러 (가짜 호스트) ----------------
const REC_CLOSED = { shown: false, active: null };
const v2 = (spaces) => JSON.stringify({ v: 2, spaces });
// mode: "land" = ops 즉시 반영 · "hold" = land() 때 반영 · "drop" = 영영 반영 안 됨
function mkHost({ tree = fixture(), panels = ["files", "changes"], hideFiles = false, store = {}, shared = {}, mode = "land", extra = () => ({}) } = {}) {
  const h = { tree, t: 1000, runs: [], notes: [], writes: [], sets: [], store: { ...store }, shared: { ...shared }, held: [], mode, panels };
  const apply = (op) => {
    const { cmd, args } = op;
    if (cmd === "layout.select") findNode(h.tree, args.stack).active = args.child;
    else if (cmd === "layout.show") findNode(h.tree, args.id).hidden = false;
    else if (cmd === "layout.hide") findNode(h.tree, args.id).hidden = true;
    else if (cmd === "layout.set") h.tree = JSON.parse(JSON.stringify(args.layout));
  };
  h.owner = new Owner({
    run: (cmd, args) => {
      h.runs.push({ cmd, args });
      if (h.mode === "land") apply({ cmd, args });
      else if (h.mode === "hold") h.held.push({ cmd, args });
    },
    notify: (n) => h.notes.push(n),
    now: () => h.t,
    storage: { get: (k) => h.store[k] ?? null, set: (k, v) => { h.writes.push([k, v]); h.store[k] = v; } },
    setShared: (k, v) => { h.sets.push([k, v]); h.shared[k] = v; },
    getShared: (k) => h.shared[k],
    hideFiles,
    ...extra(h),
  });
  h.tick = (space = "s1") => h.owner.tick(h.tree, space, { panels: h.panels });
  h.land = () => { h.held.splice(0).forEach(apply); };
  h.sets_of = (key) => h.sets.filter(([k]) => k === key);
  h.cmds = () => h.runs.map((r) => r.cmd);
  return h;
}
const RIGHT_FILES = { right: { shown: true, active: "files" }, bottom: REC_CLOSED };

test("owner: toggle = select+show, 기대 트리 확인 뒤에야 끝", () => {
  const h = mkHost({ tree: fixture({ panelHidden: true }), store: { "panels.v2": v2({ s1: { right: REC_CLOSED, bottom: REC_CLOSED } }) }, mode: "hold" });
  assert.equal(h.tick().repoll, false);
  h.owner.command("changes");
  assert.equal(h.tick().repoll, true);
  assert.deepEqual(h.runs, [
    { cmd: "layout.select", args: { stack: "panel-body", child: "changes" } },
    { cmd: "layout.show", args: { id: "panel" } },
  ]);
  assert.equal(h.tick().repoll, true); // 아직 안 닿음
  assert.equal(h.runs.length, 2);
  h.land();
  const r = h.tick();
  assert.equal(r.repoll, false);
  assert.deepEqual([...r.on], ["changes"]);
});

test("owner: 옮기기 둘 연달아 — 두 번째 set 은 첫째가 닿은 뒤, 최신 트리로", () => {
  const h = mkHost({ store: { "panels.v2": v2({ s1: { right: { shown: true, active: "files" }, bottom: REC_CLOSED } }) }, mode: "hold" });
  h.tick();
  h.owner.command("move:files:bottom");
  h.owner.command("move:changes:bottom");
  h.tick(); h.tick();
  assert.deepEqual(h.cmds(), ["layout.set"]);
  h.land();
  h.tick();
  assert.deepEqual(h.cmds(), ["layout.set", "layout.set"]);
  const second = findNode(h.runs[1].args.layout, "panel-bottom").children.map((c) => c.id);
  assert.deepEqual(second, ["files", "changes"]);
  assert.equal(h.notes.length, 0);
});

test("F5 owner: 늦게 닿은 set 보존 · 큐 취소 · 안정 뒤 최신 트리로 재개", () => {
  const h = mkHost({ store: { "panels.v2": v2({ s1: RIGHT_FILES }) }, mode: "hold" });
  h.tick();
  h.owner.command("move:files:bottom");
  h.owner.command("move:graph:bottom");
  h.tick();
  h.t += 2000;
  assert.equal(h.tick().repoll, true);
  assert.deepEqual(h.cmds(), ["layout.set"]);
  assert.deepEqual(h.notes, [{ title: "옮기기 실패", body: "옮기기가 늦어 멈춤 — 다시 한다", level: "error" }]);
  h.owner.command("move:changes:bottom");
  h.t += 500; h.tick();
  assert.deepEqual(h.cmds(), ["layout.set"]);
  h.land(); // 첫 set 이 시간 넘긴 뒤 닿음
  h.tick();
  h.t += 1999; h.tick();
  assert.deepEqual(h.cmds(), ["layout.set"]);
  h.t += 1; h.tick();
  assert.deepEqual(h.cmds(), ["layout.set", "layout.set"]);
  assert.deepEqual(findNode(h.runs[1].args.layout, "panel-bottom").children.map(c => c.id), ["files", "changes"]);
  h.land(); h.tick();
  assert.equal(locate(h.tree, "files").side, "bottom");
  assert.equal(locate(h.tree, "changes").side, "bottom");
  assert.equal(locate(h.tree, "graph").side, "right");
  assert.equal(h.notes.length, 1);
});

test("F5 owner: 격리 중 move 뒤의 close 명령도 계속", () => {
  const h = mkHost({ store: { "panels.v2": v2({ s1: RIGHT_FILES }) }, mode: "drop" });
  h.tick();
  h.owner.command("move:files:bottom"); h.tick();
  h.t += 2000; h.tick();
  h.owner.command("move:changes:bottom");
  h.owner.command("close:files"); h.tick();
  assert.deepEqual(h.shared["panel-tabs.closed"], ["files"]);
  assert.deepEqual(h.cmds(), ["layout.set", "layout.select"]);
});

test("F8 owner: 공간 A의 대기 toggle/open/close/restore/normalize는 공간 B에서 버림", () => {
  const h = mkHost({ store: { "panels.v2": v2({ s1: RIGHT_FILES, s2: RIGHT_FILES }) }, mode: "hold" });
  h.tick("s1");
  h.owner.command("changes"); h.tick("s1");
  h.owner.command("graph");
  h.owner.command("open:graph");
  h.owner.command("close:files");
  h.owner.queue.push({ kind: "restore", space: "s1" }, { kind: "normalize", space: "s1" });
  h.tick("s2");
  assert.deepEqual(h.owner.queue, [{ kind: "restore", space: "s2" }]);
  h.land(); h.mode = "land";
  h.tick("s2"); h.tick("s2");
  assert.equal(h.runs.some(r => r.args.child === "graph"), false);
  assert.equal(findNode(h.tree, "panel-body").active, "files");
  assert.deepEqual(h.shared["panel-tabs.closed"] ?? [], []);
  assert.deepEqual(h.notes, []);
});

test("F10 owner: 공간 A의 대기 move는 공간 B에서 실행, toggle은 버림", () => {
  const h = mkHost({ store: { "panels.v2": v2({ s1: RIGHT_FILES, s2: RIGHT_FILES }) } });
  h.tick("s1");
  h.owner.command("move:files:bottom");
  h.owner.command("graph");
  h.tick("s2");
  assert.equal(h.owner.cur.kind, "move");
  assert.equal(h.owner.cur.space, "s2");
  h.tick("s2");
  assert.deepEqual(h.cmds(), ["layout.set"]);
  assert.equal(locate(h.tree, "files").side, "bottom");
  assert.equal(findNode(h.tree, "panel-bottom").active, "files");
  assert.equal(h.runs.some(r => r.args.child === "graph"), false);
  assert.equal(h.owner.queue.length, 0);
  assert.deepEqual(h.notes, []);
});

test("F7 owner: 시작과 beat만 heartbeat 시각 갱신", () => {
  const h = mkHost({ store: { "panels.v2": v2({ s1: RIGHT_FILES }) }, shared: { "panel-tabs.owner": { v: 2, hideFiles: false, bottom: true, t: 1 } } });
  h.tick();
  assert.equal(h.shared["panel-tabs.owner"].t, 1000);
  h.t += 19999; h.tick();
  assert.equal(h.shared["panel-tabs.owner"].t, 1000);
  h.t += 1; h.owner.beat();
  assert.equal(h.shared["panel-tabs.owner"].t, 21000);
  assert.equal(h.sets_of("panel-tabs.owner").length, 2);
});

test("owner: move 말고 시간 넘김은 조용함", () => {
  const h = mkHost({ tree: fixture({ panelHidden: true }), store: { "panels.v2": v2({ s1: { right: REC_CLOSED, bottom: REC_CLOSED } }) }, mode: "drop" });
  h.tick();
  h.owner.command("files");
  h.tick(); h.t += 1001; h.tick();
  assert.equal(h.notes.length, 0);
  assert.equal(h.owner.cur, null);
});

test("owner: 옮기는 중 공간 바뀜 → 닿은 뒤 새 공간 restore, 그동안 기록 안 함", () => {
  const h = mkHost({
    store: { "panels.v2": v2({ s1: RIGHT_FILES, s2: { right: { shown: true, active: "changes" }, bottom: REC_CLOSED } }) },
    mode: "hold",
  });
  h.tick("s1");
  h.owner.command("move:files:bottom");
  h.tick("s1");
  const w0 = h.writes.length;
  h.tick("s2");
  assert.deepEqual(h.cmds(), ["layout.set"]);
  assert.equal(h.writes.length, w0);
  h.land();
  h.mode = "land";
  h.tick("s2");
  assert.deepEqual(h.runs.slice(1).map((r) => [r.cmd, r.args.stack ?? r.args.id]), [["layout.select", "panel-body"], ["layout.hide", "panel-bottom"]]);
  assert.equal(h.runs[1].args.child, "changes");
  h.tick("s2");
  assert.equal(h.owner.cur, null);
  const saved = JSON.parse(h.store["panels.v2"]);
  assert.deepEqual([saved.spaces.s2.right, saved.spaces.s2.bottom.shown], [{ shown: true, active: "changes" }, false]);
});

test("owner: 기록은 대기 중엔 안 하고 닿은 뒤 1번", () => {
  const h = mkHost({ tree: fixture({ panelHidden: true }), store: { "panels.v2": v2({ s1: { right: REC_CLOSED, bottom: REC_CLOSED } }) }, mode: "hold" });
  h.tick();
  const w0 = h.writes.length;
  h.owner.command("changes");
  h.tick(); h.tick();
  assert.equal(h.writes.length, w0);
  h.land();
  h.tick();
  assert.equal(h.writes.length, w0 + 1);
  assert.deepEqual(JSON.parse(h.store["panels.v2"]).spaces.s1.right, { shown: true, active: "changes" });
  h.tick();
  assert.equal(h.writes.length, w0 + 1);
});

test("owner: 첫 공간 예외 없음 — 기록 없음이면 둘 다 숨김", () => {
  const h = mkHost({ tree: fixture({ bottom: ["graph"], bottomHidden: false }) });
  h.tick();
  assert.deepEqual(h.runs, [{ cmd: "layout.hide", args: { id: "panel" } }, { cmd: "layout.hide", args: { id: "panel-bottom" } }]);
  h.tick();
  const rec = JSON.parse(h.store["panels.v2"]).spaces.s1;
  assert.deepEqual([rec.right.shown, rec.bottom.shown], [false, false]);
});

test("owner: v1 `panels` 이관 · 옛 키는 안 씀", () => {
  const h = mkHost({ tree: fixture({ panelHidden: true }), store: { panels: JSON.stringify({ s1: "changes", s2: null }) } });
  h.tick("s1");
  assert.deepEqual(h.runs, [
    { cmd: "layout.select", args: { stack: "panel-body", child: "changes" } },
    { cmd: "layout.show", args: { id: "panel" } },
  ]);
  h.tick("s1");
  assert.ok(h.writes.length === 0 || h.writes.every(([k]) => k === "panels.v2"));
  h.tick("s2"); h.tick("s2");
  assert.ok(h.writes.length > 0 && h.writes.every(([k]) => k === "panels.v2"));
  const saved = JSON.parse(h.store["panels.v2"]);
  assert.equal(saved.v, 2);
  assert.deepEqual(saved.spaces.s1.right, { shown: true, active: "changes" });
  assert.equal(saved.spaces.s2.right.shown, false);
  assert.equal(h.store.panels, JSON.stringify({ s1: "changes", s2: null }));
});

test("owner: foreign active 는 건드리지 않고 기록 그대로", () => {
  const h = mkHost({
    tree: fixture({ right: ["files", "ext-1"], rActive: "ext-1" }), hideFiles: true,
    store: { "panels.v2": v2({ s1: { right: { shown: true, active: "ext-1" }, bottom: REC_CLOSED } }) },
  });
  h.tick(); h.tick();
  assert.deepEqual(h.runs, []);
  assert.deepEqual(JSON.parse(h.store["panels.v2"]).spaces.s1.right, { shown: true, active: "ext-1" });
});

test("owner: 시간 넘긴 normalize 는 snapshot 이 바뀌기 전엔 다시 안 함", () => {
  const h = mkHost({
    tree: fixture({ right: ["files", "changes"], rActive: "changes" }), hideFiles: true,
    store: { "panels.v2": v2({ s1: { right: { shown: true, active: "changes" }, bottom: REC_CLOSED } }) },
    mode: "drop",
  });
  h.tick();
  assert.equal(h.runs.length, 0);
  findNode(h.tree, "panel-body").active = "files"; // 숨긴 Files 가 active → normalize 대상
  h.tick();
  assert.deepEqual(h.runs, [{ cmd: "layout.select", args: { stack: "panel-body", child: "changes" } }]);
  h.t += 1001; h.tick();
  assert.equal(h.notes.length, 0);
  for (let i = 0; i < 5; i++) { h.t += 1200; h.tick(); }
  assert.equal(h.runs.length, 1);
  findNode(h.tree, "panel-body").children.push(blk("ext-9")); // snapshot 변화
  h.tick();
  assert.equal(h.runs.length, 2);
});

test("owner: panel-tabs.owner · closed 는 값이 바뀔 때만 setShared", () => {
  const h = mkHost({ store: { "panels.v2": v2({ s1: RIGHT_FILES }) } });
  h.tick(); h.tick(); h.tick();
  assert.deepEqual(h.sets_of("panel-tabs.owner"), [["panel-tabs.owner", { v: 2, hideFiles: false, bottom: true, t: 1000 }]]);
  assert.equal(h.sets_of("panel-tabs.closed").length, 0);
  h.owner.command("close:graph");
  h.tick(); h.tick();
  assert.deepEqual(h.sets_of("panel-tabs.closed"), [["panel-tabs.closed", ["graph"]]]);
  h.owner.command("close:graph");
  h.tick(); h.tick();
  assert.equal(h.sets_of("panel-tabs.closed").length, 1);
  h.owner.command("open:graph");
  h.tick(); h.tick();
  assert.deepEqual(h.sets_of("panel-tabs.closed").at(-1), ["panel-tabs.closed", []]);
  assert.equal(h.sets_of("panel-tabs.owner").length, 1);
  const none = mkHost({ tree: fixture({ withBottom: false }) });
  none.tick();
  assert.deepEqual(none.sets_of("panel-tabs.owner")[0][1], { v: 2, hideFiles: false, bottom: false, t: 1000 });
});

test("owner: 마지막 chip 닫기 → 그 쪽 숨김", () => {
  const h = mkHost({
    tree: fixture({ right: ["changes"], rActive: "changes" }),
    store: { "panels.v2": v2({ s1: { right: { shown: true, active: "changes" }, bottom: REC_CLOSED } }) },
  });
  h.tick();
  h.owner.command("close:changes");
  h.tick();
  assert.deepEqual(h.runs, [{ cmd: "layout.hide", args: { id: "panel" } }]);
  h.tick();
  assert.equal(findNode(h.tree, "panel").hidden, true);
  assert.deepEqual(h.shared["panel-tabs.closed"], ["changes"]);
  assert.equal(JSON.parse(h.store["panels.v2"]).spaces.s1.right.shown, false);
});

test("owner: 모르는 명령은 무시", () => {
  const h = mkHost({ store: { "panels.v2": v2({ s1: RIGHT_FILES }) } });
  for (const c of ["bogus", "move:files:left", "close:zzz", "", "files:extra", undefined]) h.owner.command(c);
  h.tick(); h.tick();
  assert.deepEqual(h.runs, []);
  assert.deepEqual(h.notes, []);
});

test("owner: 같은 쪽으로 옮기기 = 열기", () => {
  const h = mkHost({ store: { "panels.v2": v2({ s1: RIGHT_FILES }) } });
  h.tick();
  h.owner.command("move:changes:right");
  h.tick();
  assert.deepEqual(h.runs, [{ cmd: "layout.select", args: { stack: "panel-body", child: "changes" } }]);
  assert.equal(h.notes.length, 0);
});

test("owner: 옮기기 오류는 한국어 알림", () => {
  const h = mkHost({ tree: fixture({ withBottom: false }), store: { "panels.v2": v2({ s1: RIGHT_FILES }) } });
  h.tick();
  h.owner.command("move:files:bottom");
  h.tick();
  assert.deepEqual(h.notes, [{ title: "옮기기 실패", body: "아래 패널이 없음 — 설치기를 다시 돌린다", level: "error" }]);
  const g = mkHost({ tree: fixture({ right: ["files"] }), store: { "panels.v2": v2({ s1: RIGHT_FILES }) } });
  g.tick();
  g.owner.command("move:graph:bottom");
  g.tick();
  assert.equal(g.notes[0].body, "도구를 찾을 수 없음");
  assert.deepEqual(g.runs, []);
});

for (const kind of ["column", "no-header", "no-children"]) {
  test(`F1 bottom ${kind}: snapshot/move/owner/menu 거절 · 입력 불변`, () => {
    const tree = fixture({ panelHidden: true });
    const bottom = findNode(tree, "panel-bottom");
    if (kind === "column") bottom.type = "column";
    else if (kind === "no-header") delete bottom.header;
    else delete bottom.children;
    const before = J(tree);
    assert.deepEqual(snapOf(tree).bottom, { exists: false, shown: false, active: null, children: [], ok: [], chips: [], sc: [], away: [], foreign: [] });
    assert.deepEqual(moveTree(tree, "files", "bottom"), { error: "no-dest" });
    const h = mkHost({ tree });
    h.tick();
    assert.equal(h.shared["panel-tabs.owner"].bottom, false);
    h.owner.command("move:files:bottom"); h.tick();
    assert.equal(h.runs.length, 0);
    assert.equal(menuRows(tree, "panel-body", h.shared["panel-tabs.owner"], "tab", "files")[0].cmd, null);
    assert.equal(J(tree), before);
  });
}

test("F1 우리 bottom 은 snapshot/move/owner 사용 가능", () => {
  const tree = fixture({ panelHidden: true });
  assert.equal(snapOf(tree).bottom.exists, true);
  assert.equal(findNode(moveTree(tree, "files", "bottom").tree, "panel-bottom").active, "files");
  const h = mkHost({ tree }); h.tick();
  assert.equal(h.shared["panel-tabs.owner"].bottom, true);
});

test("F1 잘못된 오른쪽 stack/children 은 없는 쪽", () => {
  for (const kind of ["column", "no-children"]) {
    const tree = fixture({ bottom: ["graph"] });
    const body = findNode(tree, "panel-body");
    if (kind === "column") body.type = "column"; else delete body.children;
    assert.equal(snapOf(tree).right.exists, false);
    assert.deepEqual(moveTree(tree, "graph", "right"), { error: "no-dest" });
  }
});

test("F1 foreign bottom 도구는 원본으로도 옮기지 않음", () => {
  const tree = fixture({ bottom: ["graph"] });
  delete findNode(tree, "panel-bottom").header;
  const before = J(tree);
  assert.equal(locate(tree, "graph"), null);
  assert.deepEqual(moveTree(tree, "graph", "right"), { error: "missing" });
  assert.equal(J(tree), before);
});

test("F3 기록 없는 shown foreign active 유지 · chip active 는 숨김", () => {
  for (const side of ["right", "bottom"]) {
    const tree = fixture({ right: side === "right" ? ["ext-1"] : [], bottom: side === "bottom" ? ["ext-1"] : [], panelHidden: side !== "right", bottomHidden: side !== "bottom" });
    const p = planRestore(snapOf(tree), undefined);
    assert.deepEqual(p.ops, []);
    assert.deepEqual(p.expect[side], { shown: true, active: "ext-1" });
    const h = mkHost({ tree }); h.tick();
    assert.deepEqual(h.owner.state.spaces.s1[side], { shown: true, active: "ext-1" });
  }
  const p = planRestore(snapOf(fixture({ withBottom: false })), undefined);
  assert.deepEqual(p.ops, [{ cmd: "layout.hide", args: { id: "panel" } }]);
});

// ================= M3a Side chat =================
const scBlk = (id, terminal) => ({ id, type: "block", content: { terminal } });
const ids2 = (t, stack) => findNode(t, stack).children.map((c) => c.id);

test("SC isSc · 짝 상수(panel-tabs 와 같은 값)", () => {
  for (const id of ["sc-1", "sc-9", "sc-10", "sc-99"]) { assert.equal(isSc(id), true); assert.equal(ptIsSc(id), true); }
  for (const id of ["sc-0", "sc-100", "sc-", "sc-01", "xsc-1", "sc-1x", "files", 7, null]) { assert.equal(isSc(id), false); assert.equal(ptIsSc(id), false); }
  assert.equal(MAX_SC, PT_SC.max);
});

test("SC parseCommand: sidechat · open/close/move sc-n · toggle sc 는 거부", () => {
  assert.deepEqual(parseCommand("sidechat"), { op: "sidechat" });
  assert.deepEqual(parseCommand("open:sc-2"), { op: "open", id: "sc-2" });
  assert.deepEqual(parseCommand("close:sc-1"), { op: "close", id: "sc-1" });
  assert.deepEqual(parseCommand("move:sc-1:bottom"), { op: "move", id: "sc-1", side: "bottom" });
  assert.equal(parseCommand("toggle:sc-1"), null);
  assert.equal(parseCommand("sc-1"), null);
  assert.equal(parseCommand("sidechat:x"), null);
  assert.equal(parseCommand("close:sc-1/t3"), null);
  assert.equal(parseCommand("open:sc-100"), null);
  assert.deepEqual(parseCommand("term-down"), { op: "termdown" });
  assert.equal(parseCommand("term-down:x"), null);
});

test("SC snapshot: 이 공간 sc · away · foreign 분리", () => {
  const t = fixture({ right: ["files", scBlk("sc-1", "t5"), scBlk("sc-2", "t6"), scBlk("sc-3", "t7"), blk("ext-1")], rActive: "files" });
  const s = snapshot(t, { ...OPTS, sc: { "sc-1": "A", "sc-2": "B" }, space: "A" }, []);
  assert.deepEqual(s.right.sc, ["sc-1"]);
  assert.deepEqual(s.right.away, ["sc-2", "sc-3"]); // 다른 공간 · 기록 없음
  assert.deepEqual(s.right.foreign, ["ext-1"]);
  assert.deepEqual(s.right.chips, ["files"]);
  const none = snapshot(t, { ...OPTS, sc: { "sc-1": "A" } }, []); // 공간 미확정이면 전부 away
  assert.deepEqual(none.right.sc, []);
  assert.deepEqual(none.right.away, ["sc-1", "sc-2", "sc-3"]);
});

// 짝 불변식: 여러 공간 × 여러 배치에서 어떤 plan 도 away(다른 공간 · 기록 없는 sc)를 고르거나 보이게 하지 않는다.
function applyOps(tree, ops) {
  for (const { cmd, args } of ops) {
    if (cmd === "layout.select") findNode(tree, args.stack).active = args.child;
    else if (cmd === "layout.show") findNode(tree, args.id).hidden = false;
    else if (cmd === "layout.hide") findNode(tree, args.id).hidden = true;
  }
}
test("SC 불변식: 어떤 plan 도 away 를 select 하지 않고 보이는 쪽 active 는 away 가 아님", () => {
  const SCMAP = { "sc-1": "A", "sc-2": "B", "sc-3": "A" }; // sc-4 는 기록 없음
  const layouts = [
    { right: ["files", scBlk("sc-1", "t1"), scBlk("sc-2", "t2"), "changes"], bottom: ["graph", scBlk("sc-3", "t3"), scBlk("sc-4", "t4")] },
    { right: [scBlk("sc-2", "t2"), scBlk("sc-4", "t4")], bottom: [scBlk("sc-3", "t3"), blk("ext-1")] },
    { right: ["files", blk("ext-1"), scBlk("sc-2", "t2")], bottom: [scBlk("sc-1", "t1"), scBlk("sc-2b", "t9")].filter((c) => c.id !== "sc-2b") },
    { right: [scBlk("sc-2", "t2")], bottom: [scBlk("sc-4", "t4")] },
  ];
  let checked = 0;
  for (const space of ["A", "B", "C"]) {
    const opts = { ...OPTS, sc: SCMAP, space };
    for (const lay of layouts) {
      const allIdsHere = [...lay.right, ...lay.bottom].map((c) => (typeof c === "string" ? c : c.id));
      for (const rActive of [...allIdsHere.filter((i) => lay.right.some((c) => (c.id ?? c) === i)), undefined]) {
        for (const panelHidden of [false, true]) for (const bottomHidden of [false, true]) {
          const t = fixture({ ...lay, rActive, panelHidden, bottomHidden, bActive: lay.bottom[0]?.id ?? lay.bottom[0] });
          const snap = snapshot(t, opts, []);
          const away = new Set([...snap.right.away, ...snap.bottom.away]);
          // snapshot: away 는 chips/sc/foreign/ok 어디에도 없음
          for (const k of ["right", "bottom"]) for (const list of ["chips", "sc", "foreign", "ok"]) for (const id of snap[k][list]) assert.equal(away.has(id), false, `${space} ${k}.${list} ${id}`);
          const recs = [undefined, { right: { shown: true, active: "sc-2" }, bottom: { shown: true, active: "sc-4" } },
            { right: { shown: true, active: "sc-1" }, bottom: { shown: true, active: "sc-3" } }, { right: { shown: false, active: null }, bottom: { shown: false, active: null } }];
          const plans = recs.map((r) => planRestore(snap, r));
          plans.push(planNormalize(snap));
          for (const id of [...allIdsHere, "files"]) {
            plans.push(planOpen(snap, [], id), planClose(snap, [], id), planToggle(snap, [], id), planScClose(snap, id));
          }
          for (const p of plans) {
            for (const op of p.ops) if (op.cmd === "layout.select") assert.equal(away.has(op.args.child), false, `${space} select ${op.args.child}`);
            const e = p.expect ?? {};
            for (const k of ["right", "bottom"]) if (typeof e !== "function" && e[k]?.active) assert.equal(away.has(e[k].active), false, `${space} expect ${e[k].active}`);
          }
          // restore → normalize 를 실제로 적용한 뒤 보이는 쪽 active 는 away 가 아님
          for (const r of recs) {
            const tt = JSON.parse(JSON.stringify(t));
            applyOps(tt, planRestore(snapshot(tt, opts, []), r).ops);
            applyOps(tt, planNormalize(snapshot(tt, opts, [])).ops);
            const after = snapshot(tt, opts, []);
            for (const k of ["right", "bottom"]) if (after[k].exists && after[k].shown && after[k].active) {
              assert.equal(after[k].away.includes(after[k].active), false, `${space} after ${k} active ${after[k].active}`);
            }
          }
          // 옮기기: 이 공간 sc 만 옮겨지고 원래 쪽의 새 active 는 away 가 아님
          for (const id of allIdsHere.filter(isSc)) for (const dest of ["right", "bottom"]) {
            const r = moveTree(t, id, dest, opts, []);
            if (SCMAP[id] !== space) { assert.equal(r.error, "missing"); continue; }
            if (r.error) continue;
            // 옮기려고 만진 쪽이 보이게 남으면 그 active 는 away 가 아님(만지지 않은 쪽의 옛 상태는 normalize 몫)
            for (const k of ["right", "bottom"]) if (r.expect[k] && r.expect[k].shown !== false) assert.equal(away.has(r.expect[k].active), false, `${space} move ${id} -> ${dest} ${k}`);
          }
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 40);
});

test("SC planRestore: 기록 없는 공간 = 다른 공간 sc active 는 유지하지 않고 숨김", () => {
  const t = fixture({ right: ["files", scBlk("sc-2", "t2")], rActive: "sc-2" });
  const p = planRestore(snapshot(t, { ...OPTS, sc: { "sc-2": "B" }, space: "A" }, []), undefined);
  assert.deepEqual(p.ops, [{ cmd: "layout.hide", args: { id: "panel" } }]);
  const own = planRestore(snapshot(t, { ...OPTS, sc: { "sc-2": "B" }, space: "B" }, []), undefined);
  assert.deepEqual(own.ops, []); // 이 공간 sc 가 active 면 유지
});

test("SC planNormalize: away 만 남은 보이는 쪽은 숨김 · active 가 away 면 이 공간 것으로", () => {
  const only = fixture({ right: [scBlk("sc-2", "t2")], rActive: "sc-2" });
  assert.deepEqual(planNormalize(snapshot(only, { ...OPTS, sc: { "sc-2": "B" }, space: "A" }, [])).ops, [{ cmd: "layout.hide", args: { id: "panel" } }]);
  const mixed = fixture({ right: [scBlk("sc-2", "t2"), scBlk("sc-1", "t1"), "files"], rActive: "sc-2" });
  assert.deepEqual(planNormalize(snapshot(mixed, { ...OPTS, sc: { "sc-1": "A", "sc-2": "B" }, space: "A" }, [])).ops,
    [{ cmd: "layout.select", args: { stack: "panel-body", child: "files" } }]);
});

test("SC planOpen: 이 공간 sc 는 보이게 · away 는 noop", () => {
  const t = fixture({ right: ["files", scBlk("sc-1", "t1"), scBlk("sc-2", "t2")], rActive: "files", panelHidden: true });
  const snap = snapshot(t, { ...OPTS, sc: { "sc-1": "A", "sc-2": "B" }, space: "A" }, []);
  assert.deepEqual(planOpen(snap, ["graph"], "sc-1").ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "sc-1" } }, { cmd: "layout.show", args: { id: "panel" } }]);
  assert.deepEqual(planOpen(snap, ["graph"], "sc-1").closed, ["graph"]);
  assert.deepEqual(planOpen(snap, [], "sc-2").ops, []);
  assert.deepEqual(planOpen(snap, [], "sc-9").ops, []);
});

test("SC planScAttach: 블록 추가 · exists · no-dest · reveal=false 는 active/hidden 불변 · 입력 불변", () => {
  const t = fixture({ panelHidden: true });
  const before = J(t);
  const r = planScAttach(t, "sc-1", "box-a/t9");
  assert.equal(J(t), before);
  assert.deepEqual(findNode(r.tree, "sc-1"), { id: "sc-1", type: "block", content: { terminal: "box-a/t9" } });
  assert.equal(findNode(r.tree, "panel-body").active, "sc-1");
  assert.equal(findNode(r.tree, "panel").hidden, false);
  assert.deepEqual(r.expect, { right: { shown: true, active: "sc-1" } });
  assert.deepEqual(planScAttach(r.tree, "sc-1", "t9"), { error: "exists" });
  assert.deepEqual(planScAttach(fixture({ withBottom: false }), "sc-1", "t9", "bottom"), { error: "no-dest" });
  assert.deepEqual(planScAttach(t, "sc-1", "t9", "left"), { error: "no-dest" });
  assert.deepEqual(planScAttach({ id: "root", type: "row", children: [] }, "sc-1", "t9"), { error: "no-dest" });
  assert.deepEqual(planScAttach(t, "files", "t9"), { error: "unknown-id" });
  const quiet = planScAttach(t, "sc-1", "t9", "right", false);
  assert.equal(findNode(quiet.tree, "panel-body").active, "files");
  assert.equal(findNode(quiet.tree, "panel").hidden, true);
  assert.equal(typeof quiet.expect, "function");
  assert.equal(matches(snapshot(quiet.tree, OPTS, []), quiet.expect), true);
  assert.equal(matches(snapshot(t, OPTS, []), quiet.expect), false);
});

test("SC planScClose: active 면 이웃 select · 없으면 숨김 · 끝에 kill(주소는 owner 몫) · away 는 아무것도 안 함", () => {
  const opts = { ...OPTS, sc: { "sc-1": "A", "sc-2": "B" }, space: "A" };
  const t = fixture({ right: ["files", scBlk("sc-1", "t1"), scBlk("sc-2", "t2")], rActive: "sc-1" });
  const p = planScClose(snapshot(t, opts, []), "sc-1");
  assert.deepEqual(p.ops, [{ cmd: "layout.select", args: { stack: "panel-body", child: "files" } }, { cmd: "terminal.kill", args: { terminal: null } }]);
  assert.equal(matches(snapshot(t, opts, []), p.expect), false);
  const gone = fixture({ right: ["files", scBlk("sc-2", "t2")], rActive: "files" });
  assert.equal(matches(snapshot(gone, opts, []), p.expect), true);
  const lone = fixture({ right: [scBlk("sc-1", "t1")], rActive: "sc-1" });
  assert.deepEqual(planScClose(snapshot(lone, opts, []), "sc-1").ops.map((o) => o.cmd), ["layout.hide", "terminal.kill"]);
  const notActive = fixture({ right: ["files", scBlk("sc-1", "t1")], rActive: "files" });
  assert.deepEqual(planScClose(snapshot(notActive, opts, []), "sc-1").ops.map((o) => o.cmd), ["terminal.kill"]);
  const away = planScClose(snapshot(t, opts, []), "sc-2");
  assert.deepEqual(away.ops, []);
  assert.deepEqual(planScClose(snapshot(t, opts, []), "files").ops, []);
});

test("SC moveTree: 이 공간 sc 옮기기 · 다른 공간 sc 는 missing", () => {
  const opts = { ...OPTS, sc: { "sc-1": "A", "sc-2": "B" }, space: "A" };
  const t = fixture({ right: ["files", scBlk("sc-1", "t1"), scBlk("sc-2", "t2")], rActive: "sc-1" });
  const r = moveTree(t, "sc-1", "bottom", opts, []);
  assert.deepEqual(ids2(r.tree, "panel-bottom"), ["sc-1"]);
  assert.deepEqual(r.expect, { right: { active: "files" }, bottom: { shown: true, active: "sc-1" } });
  assert.deepEqual(moveTree(t, "sc-2", "bottom", opts, []), { error: "missing" });
  assert.deepEqual(moveTree(t, "sc-1", "bottom", { ...OPTS }, []), { error: "missing" });
  // 이웃이 away 뿐이면 away 로 가지 않고 숨김
  const only = fixture({ right: [scBlk("sc-1", "t1"), scBlk("sc-2", "t2")], rActive: "sc-1" });
  const m = moveTree(only, "sc-1", "bottom", opts, []);
  assert.deepEqual(m.expect.right, { shown: false, active: "sc-2" });
  assert.equal(findNode(m.tree, "panel").hidden, true);
});

test("SC loadSc/saveSc/scMapOf: 왕복 · 잘못된 항목 버림", () => {
  const items = { "sc-2": { space: "s2", machine: "box-a", terminal: "box-a/t4", of: { pane: "p", terminal: "t" }, session: null, t: 5 }, "sc-1": { space: "s1", machine: null, terminal: "t3", of: null, session: "11111111-2222-4333-8444-555555555555", t: 1 } };
  const back = loadSc(saveSc({ v: 1, items }));
  assert.deepEqual(back.items, items);
  assert.deepEqual(scMapOf(back), { "sc-1": "s1", "sc-2": "s2" });
  assert.deepEqual(Object.keys(scMapOf(back)), ["sc-1", "sc-2"]);
  assert.deepEqual(loadSc("nope").items, {});
  assert.deepEqual(loadSc(JSON.stringify({ v: 2, items })).items, {});
  const junk = loadSc(JSON.stringify({ v: 1, items: { "sc-1": { space: "", terminal: "t" }, files: { space: "s", terminal: "t" }, "sc-3": { space: "s", terminal: "t6" }, "sc-4": 5 } }));
  assert.deepEqual(Object.keys(junk.items), ["sc-3"]);
  assert.deepEqual(junk.items["sc-3"], { space: "s", machine: null, terminal: "t6", of: null, session: null, t: 0 });
});

// ---- owner: Side chat ----
const SC_ARGS = (id, ...mid) => ["run", "--json", "--bg", "--no-parent", "--no-notify", ...mid, "--label", `herdr-kit.sc=${id}`, "--", ...SC_ARGV];
const BOTH = { s1: RIGHT_FILES, s2: RIGHT_FILES, s3: RIGHT_FILES };
function scHost(o = {}) {
  const h = mkHost({
    tree: o.tree, store: { "panels.v2": v2(BOTH), ...(o.store ?? {}) }, mode: o.mode ?? "land",
    extra: (hh) => ({
      hc: (args) => { hh.hcCalls.push(args); return { fake: true }; },
      track: (_p, cb) => { hh.pending.push(cb); },
      terminals: () => hh.terms,
      focused: () => hh.focus,
      spaces: () => hh.spaceList,
      machines: () => hh.machineList,
    }),
  });
  Object.assign(h, {
    hcCalls: [], pending: [], terms: o.terms ?? [{ address: "t1", state: "live" }],
    focus: o.focus === undefined ? { space: "s1", tab: "tb1", pane: "pf1", terminal: "t1", cwd: "/home/dev/proj" } : o.focus,
    spaceList: o.spaces ?? [{ id: "s1", machine: null }, { id: "s2", machine: null }, { id: "s3", machine: null }],
    machineList: o.machines ?? [{ name: null, layout: "ready" }],
  });
  h.settle = (i, r) => h.pending[i](r);
  h.kills = () => h.runs.filter((r) => r.cmd === "terminal.kill").map((r) => r.args.terminal);
  return h;
}
const NO_CWD = { title: "Side chat", body: "터미널 칸을 먼저 눌러 주세요(작업 폴더를 모름)", level: "warning" };
const OK = (address) => ({ code: 0, stdout: JSON.stringify({ address }), stderr: "" });
const recOf = (h) => JSON.parse(h.store["sidechats.v1"] ?? '{"items":{}}').items;

test("SC owner: 새 Side chat — spawn 은 큐 밖 · 기록+shared 후 붙이기(set 한 번) · 그 칸으로 focus", () => {
  const h = scHost();
  h.tick("s1");
  h.owner.command("sidechat");
  assert.deepEqual(h.hcCalls, [SC_ARGS("sc-1", "--cwd", "/home/dev/proj")]);
  h.tick("s1");
  assert.deepEqual(h.cmds(), []); // spawn 중에는 레이아웃 set 없음
  h.owner.command("sidechat"); // 진행 중 spawn 이 있으면 무시
  assert.equal(h.hcCalls.length, 1);
  h.settle(0, OK("t9"));
  assert.deepEqual(h.shared["panel-tabs.sc"], { "sc-1": "s1" });
  assert.deepEqual(recOf(h)["sc-1"], { space: "s1", machine: null, terminal: "t9", of: { pane: "pf1", terminal: "t1" }, session: null, t: 1000 });
  h.tick("s1");
  assert.deepEqual(h.cmds(), ["layout.set"]);
  const set = h.runs[0].args.layout;
  assert.deepEqual(findNode(set, "sc-1"), scBlk("sc-1", "t9"));
  assert.equal(findNode(set, "panel-body").active, "sc-1");
  h.tick("s1");
  assert.deepEqual(h.runs.at(-1), { cmd: "pane.focus", args: { terminal: "t9" } });
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(h.notes, [{ title: "Side chat", body: "Side chat — 빈 대화(대화 번호를 못 찾음)", level: "info" }]);
  // 보이는 것 = 이 공간 sc 가 active
  const snap = snapshot(h.tree, { ...OPTS, sc: scMapOf({ items: recOf(h) }), space: "s1" }, []);
  assert.deepEqual(snap.right.sc, ["sc-1"]);
  assert.equal(snap.right.active, "sc-1");
});

test("SC owner: 원격 공간 — --on <상자> · 접두 없는 주소에 상자 붙임 · 접두 있으면 그대로", () => {
  const h = scHost({ spaces: [{ id: "s1", machine: "box-a" }], focus: { space: "s1", tab: "tb", pane: "pf1", terminal: "box-a/t1", cwd: "/home/dev/r" }, machines: [{ name: "box-a", layout: "ready" }] });
  h.tick("s1");
  h.owner.command("sidechat");
  assert.deepEqual(h.hcCalls, [SC_ARGS("sc-1", "--on", "box-a", "--cwd", "/home/dev/r")]);
  h.settle(0, OK("t3"));
  assert.equal(recOf(h)["sc-1"].terminal, "box-a/t3");
  assert.equal(recOf(h)["sc-1"].machine, "box-a");
  // 작업 폴더를 모르면(마지막 에이전트 없음) 원격이어도 열지 않음 — hc run · 기록 · spawning 없음
  const g = scHost({ spaces: [{ id: "s1", machine: "box-a" }], focus: null });
  g.tick("s1");
  g.owner.command("sidechat");
  assert.deepEqual(g.hcCalls, []);
  assert.deepEqual(recOf(g), {});
  assert.equal(g.owner.spawning, null);
  assert.deepEqual(g.notes, [NO_CWD]);
});

test("SC owner: spawn 실패 → 알림 한 줄 · 기록 없음", () => {
  const h = scHost();
  h.tick("s1");
  h.owner.command("sidechat");
  h.settle(0, { code: 1, stdout: "", stderr: "\nhc: machine box-a is offline\nmore\n" });
  assert.deepEqual(h.notes, [{ title: "Side chat", body: "Side chat 을 못 열었음: hc: machine box-a is offline", level: "error" }]);
  assert.deepEqual(recOf(h), {});
  assert.equal(h.shared["panel-tabs.sc"] === undefined || Object.keys(h.shared["panel-tabs.sc"]).length === 0, true);
  h.tick("s1");
  assert.deepEqual(h.cmds(), []);
  // 주소가 hc 꼴이 아니면 실패 취급
  h.owner.command("sidechat");
  h.settle(1, { code: 0, stdout: JSON.stringify({ address: "-rf; x" }), stderr: "" });
  assert.equal(h.notes.length, 2);
  assert.deepEqual(h.kills(), []);
});

test("SC owner: 포기한 spawn 이 늦게 돌아오면 그 터미널 하나만 kill · 기록 안 함 · 다음 spawn 과 안 섞임", () => {
  const h = scHost();
  h.tick("s1");
  h.owner.command("sidechat");
  h.t += 20000;
  h.tick("s1");
  assert.deepEqual(h.notes.map((n) => n.level), ["warning"]);
  h.owner.command("sidechat"); // 포기 뒤 새 spawn 은 가능 · 포기한 id 는 돌아올 때까지 예약
  assert.deepEqual(h.hcCalls.at(-1), SC_ARGS("sc-2", "--cwd", "/home/dev/proj"));
  h.settle(0, OK("t7")); // 첫(포기한) spawn 이 늦게 도착
  assert.deepEqual(h.kills(), ["t7"]);
  assert.deepEqual(recOf(h), {});
  h.settle(0, OK("t7")); // 두 번 와도 kill 은 한 번
  assert.deepEqual(h.kills(), ["t7"]);
  h.settle(1, OK("t8")); // 둘째 spawn 은 정상 기록
  assert.deepEqual(Object.keys(recOf(h)), ["sc-2"]);
  assert.deepEqual(h.kills(), ["t7"]);
  h.tick("s1");
  assert.deepEqual(h.cmds().filter((c) => c === "layout.set"), ["layout.set"]);
});

test("SC owner: 포기한 원격 spawn 의 접두 없는 주소도 상자를 붙여 kill", () => {
  const h = scHost({ spaces: [{ id: "s1", machine: "box-a" }], focus: { space: "s1", tab: "tb", pane: "pf1", terminal: "box-a/t1", cwd: "/home/dev/r" } });
  h.tick("s1");
  h.owner.command("sidechat");
  h.t += 20000; h.tick("s1");
  h.settle(0, OK("t5"));
  assert.deepEqual(h.kills(), ["box-a/t5"]);
});

test("SC owner: 한도 — 이 공간 1 · 전체 2", () => {
  const rec = (space, terminal) => ({ space, machine: null, terminal, of: null, t: 1 });
  const tree = fixture({ right: ["files", scBlk("sc-1", "t5"), scBlk("sc-2", "t6")] });
  const store = { "sidechats.v1": JSON.stringify({ v: 1, items: { "sc-1": rec("s2", "t5"), "sc-2": rec("s3", "t6") } }) };
  const h = scHost({ tree, store, terms: [{ address: "t1", state: "live" }, { address: "t5", state: "live" }, { address: "t6", state: "live" }] });
  h.tick("s1");
  h.owner.command("sidechat");
  assert.equal(h.hcCalls.length, 0);
  assert.deepEqual(h.notes, [{ title: "Side chat", body: "Side chat 은 최대 2개", level: "warning" }]);
  // 이 공간에 이미 있으면 그 탭으로 가기(spawn 없음) — 보이게 + focus
  const h2 = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "files" }), store: { "sidechats.v1": JSON.stringify({ v: 1, items: { "sc-1": rec("s1", "t5") } }) }, terms: [{ address: "t1", state: "live" }, { address: "t5", state: "live" }] });
  h2.tick("s1");
  h2.owner.command("sidechat");
  h2.tick("s1");
  assert.equal(h2.hcCalls.length, 0);
  assert.deepEqual(h2.runs[0], { cmd: "layout.select", args: { stack: "panel-body", child: "sc-1" } });
  h2.tick("s1");
  assert.deepEqual(h2.runs.at(-1), { cmd: "pane.focus", args: { terminal: "t5" } });
  // 이미 보이고 active 면 focus 만
  const h3 = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "sc-1" }), store: { "sidechats.v1": JSON.stringify({ v: 1, items: { "sc-1": rec("s1", "t5") } }), "panels.v2": v2({ s1: { right: { shown: true, active: "sc-1" }, bottom: REC_CLOSED } }) }, terms: [{ address: "t1", state: "live" }, { address: "t5", state: "live" }] });
  h3.tick("s1");
  h3.owner.command("sidechat");
  h3.tick("s1");
  assert.deepEqual(h3.runs, [{ cmd: "pane.focus", args: { terminal: "t5" } }]);
});

test("SC owner: 마지막 에이전트는 Side chat 자신을 덮어쓰지 않음", () => {
  const tree = fixture({ right: ["files", scBlk("sc-1", "t5")] });
  const h = scHost({ tree, store: { "sidechats.v1": JSON.stringify({ v: 1, items: { "sc-1": { space: "s1", machine: null, terminal: "t5", of: null, t: 1 } } }) }, terms: [{ address: "t1", state: "live" }, { address: "t5", state: "live" }] });
  h.tick("s1");
  h.focus = { space: "s1", tab: "tb", pane: "pfX", terminal: "t5", cwd: "/home/dev/other" };
  h.tick("s1");
  assert.equal(h.owner.lastAgent.s1.terminal, "t1");
  h.focus = { space: "s1", tab: "tb", pane: null, terminal: "t1", cwd: "/home/dev/proj" }; // 블록 focus = pane null
  h.tick("s1");
  assert.equal(h.owner.lastAgent.s1.pane, "pf1");
});

const scTerm = (address, id) => ({ address, state: "live", labels: { "herdr-kit.sc": id } });

test("SC owner: × = 기록 주소만 kill · 블록이 사라진 뒤 기록 삭제 · 그때까지 기다림", () => {
  const tree = fixture({ right: ["files", scBlk("sc-1", "t5"), scBlk("sc-2", "t6")], rActive: "sc-1" });
  const items = { "sc-1": { space: "s1", machine: null, terminal: "t5", of: null, t: 1 }, "sc-2": { space: "s2", machine: null, terminal: "t6", of: null, t: 1 } };
  const h = scHost({ tree, store: { "sidechats.v1": JSON.stringify({ v: 1, items }), "panels.v2": v2({ s1: { right: { shown: true, active: "sc-1" }, bottom: REC_CLOSED }, s2: RIGHT_FILES }) }, mode: "hold",
    terms: [{ address: "t1", state: "live" }, scTerm("t5", "sc-1"), scTerm("t6", "sc-2")] });
  h.tick("s1");
  h.owner.command("close:sc-1");
  h.tick("s1");
  assert.deepEqual(h.runs, [{ cmd: "layout.select", args: { stack: "panel-body", child: "files" } }, { cmd: "terminal.kill", args: { terminal: "t5" } }]);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1", "sc-2"]); // 블록이 사라질 때까지 기록 유지
  assert.equal(h.owner.cur.kind, "scclose"); // 블록이 안 사라졌으니 대기
  h.tick("s1");
  assert.equal(h.runs.length, 2);
  // Herdr 가 kill 뒤 블록을 지움
  findNode(h.tree, "panel-body").children = findNode(h.tree, "panel-body").children.filter((c) => c.id !== "sc-1");
  h.land(); h.tick("s1");
  assert.equal(h.owner.cur, null);
  assert.deepEqual(h.kills(), ["t5"]);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-2"]);
  assert.deepEqual(h.shared["panel-tabs.sc"], { "sc-2": "s2" });
});

test("SC owner: 기록 없는 id · 다른 공간 sc 의 close 는 아무것도 kill 하지 않음", () => {
  const tree = fixture({ right: ["files", scBlk("sc-1", "t5"), scBlk("sc-2", "t6"), scBlk("sc-3", "t7")] });
  const items = { "sc-2": { space: "s2", machine: null, terminal: "t6", of: null, t: 1 } };
  const h = scHost({ tree, store: { "sidechats.v1": JSON.stringify({ v: 1, items }) }, terms: [{ address: "t1", state: "live" }, { address: "t5", state: "live" }, { address: "t6", state: "live" }, { address: "t7", state: "live" }] });
  h.tick("s1");
  for (const id of ["sc-1", "sc-2", "sc-3", "sc-9"]) h.owner.command(`close:${id}`);
  h.tick("s1"); h.tick("s1"); h.tick("s1");
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-2"]);
  assert.deepEqual(h.runs, []);
});

test("SC owner: /exit(블록 사라짐 + 터미널 끝남) → 기록 정리 + «Side chat 끝남» 1회", () => {
  const items = { "sc-1": { space: "s1", machine: null, terminal: "t5", of: null, t: 1 } };
  const h = scHost({ store: { "sidechats.v1": JSON.stringify({ v: 1, items }) }, terms: [{ address: "t1", state: "live" }, { address: "t5", state: "finished" }] });
  h.tick("s1"); // 블록 없음을 처음 봄 — 바로 움직이지 않음
  assert.deepEqual(h.notes, []);
  h.t += 1499; h.tick("s1");
  assert.deepEqual(h.notes, []);
  h.t += 1; const r = h.tick("s1");
  assert.deepEqual(h.notes, [{ title: "Side chat 끝남", body: "대화가 끝나 탭을 정리함", level: "info" }]);
  assert.deepEqual(recOf(h), {});
  assert.deepEqual(h.shared["panel-tabs.sc"], {});
  for (let i = 0; i < 5; i++) { h.t += 5000; h.tick("s1"); }
  assert.equal(h.notes.length, 1);
  assert.deepEqual(h.kills(), []);
  assert.equal(r.repoll, false);
  // 목록에서 사라져도 같음
  const g = scHost({ store: { "sidechats.v1": JSON.stringify({ v: 1, items }) } });
  g.tick("s1"); g.t += 1500; g.tick("s1");
  assert.equal(g.notes.length, 1);
});

test("SC owner: 기록 있는데 블록 없고 터미널 살아 있음 → 다시 붙임(간격 두고) · kill 없음", () => {
  const items = { "sc-1": { space: "s1", machine: null, terminal: "t5", of: null, t: 1 } };
  const h = scHost({ store: { "sidechats.v1": JSON.stringify({ v: 1, items }) }, terms: [{ address: "t1", state: "live" }, { address: "t5", state: "live" }], mode: "drop" });
  h.tick("s1");
  h.t += 1500; h.tick("s1");
  assert.deepEqual(h.cmds(), ["layout.set"]);
  assert.deepEqual(findNode(h.runs[0].args.layout, "sc-1"), scBlk("sc-1", "t5"));
  // 대조가 다시 붙일 때는 조용히: active · 보임 그대로, focus 없음
  assert.equal(findNode(h.runs[0].args.layout, "panel-body").active, "files");
  assert.equal(findNode(h.runs[0].args.layout, "panel").hidden, false);
  assert.equal(h.runs.some((r) => r.cmd === "pane.focus"), false);
  // set 이 안 닿아도(drop) 시간 초과 뒤 격리 · 간격 전에는 다시 set 하지 않음
  h.t += 2000; h.tick("s1");
  h.t += 2000; h.tick("s1"); h.t += 2000; h.tick("s1");
  assert.equal(h.cmds().filter((c) => c === "layout.set").length, 1);
  h.t += 10000; h.tick("s1"); h.t += 2000; h.tick("s1");
  assert.equal(h.cmds().filter((c) => c === "layout.set").length >= 2, true);
  assert.deepEqual(h.kills(), []);
  assert.equal(h.notes.length, 0);
});

test("SC owner: 대조 3중 가드 — 상자 ready 아님 · 터미널 목록 비어 있음 · 스냅샷 비어 있음이면 손대지 않음", () => {
  const items = { "sc-1": { space: "s1", machine: "box-a", terminal: "box-a/t5", of: null, t: 1 } };
  const store = { "sidechats.v1": JSON.stringify({ v: 1, items }) };
  const run = (o) => { const h = scHost({ store, ...o }); h.tick("s1"); h.t += 3000; h.tick("s1"); h.t += 3000; h.tick("s1"); return h; };
  for (const o of [
    { machines: [{ name: "box-a", layout: "unavailable" }], terms: [{ address: "t1", state: "live" }] },
    { machines: [], terms: [{ address: "t1", state: "live" }] },
    { machines: [{ name: "box-a", layout: "ready" }], terms: [] },
    { machines: [{ name: "box-a", layout: "ready" }], terms: [{ address: "t1", state: "live" }], tree: { id: "root", type: "row", children: [] } },
    { machines: [{ name: "box-a", layout: "ready" }], terms: [{ address: "t1", state: "live" }], tree: fixture({ right: [], bottom: [] }) },
  ]) {
    const h = run(o);
    assert.deepEqual(h.notes, []);
    assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
    assert.deepEqual(h.cmds().filter((c) => c === "layout.set"), []);
    assert.deepEqual(h.kills(), []);
  }
});

test("SC owner: 기록 없는 라벨 터미널 · 기록 없는 sc 블록 — kill 도 attach 도 하지 않음", () => {
  const tree = fixture({ right: ["files", scBlk("sc-4", "t8")] });
  const h = scHost({ tree, terms: [{ address: "t1", state: "live" }, { address: "t8", state: "live", labels: { "herdr-kit.sc": "sc-4" } }, { address: "t9", state: "live", labels: { "herdr-kit.sc": "sc-5" } }] });
  for (let i = 0; i < 6; i++) { h.tick("s1"); h.t += 2000; }
  assert.deepEqual(h.runs.filter((r) => r.cmd === "terminal.kill"), []);
  assert.deepEqual(h.cmds().filter((c) => c === "layout.set"), []);
  assert.deepEqual(h.notes, []);
});

test("SC owner: 공간 전환에 scattach 는 안 버림 · 지금 공간이 아니면 블록만 더하고 보이게도 focus 도 안 함", () => {
  // spawn 도중 공간을 바꿔도(큐 거름) scattach 는 버려지지 않는다
  const g = scHost({ mode: "hold" });
  g.tick("s1");
  g.owner.command("sidechat");
  g.settle(0, OK("t9"));
  g.tick("s2"); g.tick("s3");
  assert.deepEqual(g.runs.filter((r) => r.cmd === "layout.set").length, 1);
  g.land(); g.tick("s3"); g.tick("s3");
  const sets = g.runs.filter((r) => r.cmd === "layout.set");
  assert.equal(sets.length, 1);
  const blk9 = findNode(g.tree, "sc-1");
  assert.deepEqual(blk9, scBlk("sc-1", "t9"));
  assert.equal(g.runs.some((r) => r.cmd === "pane.focus"), false);
  const snapHere = snapshot(g.tree, { ...OPTS, sc: scMapOf({ items: recOf(g) }), space: "s3" }, []);
  assert.deepEqual(snapHere.right.sc, []);
  assert.deepEqual(snapHere.right.away, ["sc-1"]);
  assert.notEqual(snapHere.right.active, "sc-1");
  assert.deepEqual(g.kills(), []);
});

test("SC owner: 오른쪽 패널이 없으면 spawn 전에 알리고 끝(hc 호출 없음)", () => {
  const h = scHost({ tree: { id: "root", type: "row", children: [{ id: "work", type: "column", children: [] }] } });
  h.tick("s1");
  h.owner.command("sidechat");
  assert.equal(h.hcCalls.length, 0);
  assert.deepEqual(h.notes, [{ title: "Side chat", body: "오른쪽 패널이 없어 Side chat 을 열 수 없음", level: "error" }]);
  assert.deepEqual(h.kills(), []);
});

test("SC owner: spawn 도중 오른쪽 패널이 사라지면(잔여 경우) 방금 만든 터미널만 kill + 기록 정리 + 알림", () => {
  const h = scHost({ terms: [{ address: "t1", state: "live" }, scTerm("t9", "sc-1")] });
  h.tick("s1");
  h.owner.command("sidechat");
  h.tree = { id: "root", type: "row", children: [{ id: "work", type: "column", children: [] }] };
  h.settle(0, OK("t9"));
  h.tick("s1");
  assert.deepEqual(h.kills(), ["t9"]);
  assert.deepEqual(recOf(h), {});
  assert.equal(h.notes.at(-1).level, "error");
});

test("SC owner: terminal.kill 은 scclose · 공간 닫힘 · 포기한 spawn · 붙일 곳 없음 말고는 어떤 경로에서도 안 나옴", () => {
  // 기록·블록·터미널의 여러 조합을 돌려 보며 kill 이 한 번도 없음을 확인(대조는 kill 하지 않는다)
  const combos = [
    { items: { "sc-1": { space: "s1", machine: null, terminal: "t5", of: null, t: 1 } }, tree: fixture(), terms: [{ address: "t5", state: "live" }, { address: "t1", state: "live" }] },
    { items: { "sc-1": { space: "s2", machine: null, terminal: "t5", of: null, t: 1 } }, tree: fixture({ right: ["files", scBlk("sc-1", "t5")] }), terms: [{ address: "t5", state: "finished" }, { address: "t1", state: "live" }] },
    { items: {}, tree: fixture({ right: ["files", scBlk("sc-1", "t5")] }), terms: [{ address: "t5", state: "live" }, { address: "t1", state: "live" }] },
  ];
  for (const c of combos) {
    const h = scHost({ tree: c.tree, store: { "sidechats.v1": JSON.stringify({ v: 1, items: c.items }) }, terms: c.terms });
    for (let i = 0; i < 8; i++) { h.tick(i % 2 ? "s1" : "s2"); h.t += 2000; }
    assert.deepEqual(h.kills(), []);
  }
});

// ---- owner: 공간 닫힘 → Side chat 끝 · 읽기만 argv ----
const GONE_REC = { "sc-1": { space: "s9", machine: null, terminal: "t5", of: null, t: 1 } };
const goneHost = (o = {}) => scHost({ store: { "sidechats.v1": JSON.stringify({ v: 1, items: o.items ?? GONE_REC }) }, tree: fixture({ right: ["files", scBlk("sc-1", "t5")] }), ...o });
const LOCAL_READY = { name: null, layout: "ready" };
const BOX_TERMS = [{ address: "t1", state: "live" }, scTerm("box-a/t5", "sc-1")];
const GONE_TERMS = [{ address: "t1", state: "live" }, scTerm("t5", "sc-1")];
const goneRun = (h, steps) => { for (const dt of steps) { h.tick("s1"); h.t += dt; } h.tick("s1"); };

test("SC_ARGV: 읽기만 — plan 모드 + disallowedTools 한 요소(=)", () => {
  assert.deepEqual(SC_ARGV, ["claude", "--restricted", "--strict-mcp-config", "--permission-mode", "plan", "--disallowedTools=Edit,Write,NotebookEdit,Bash", "--append-system-prompt", SC_PROMPT]);
  assert.ok(!SC_ARGV.some((a) => a === "--settings" || a.startsWith("--settings=")));
  assert.ok(SC_PROMPT.includes("limited to this project folder"));
  assert.ok(SC_ARGV.includes("--disallowedTools=Edit,Write,NotebookEdit,Bash"));
  assert.ok(SC_ARGV.every((a) => typeof a === "string"));
  for (const flag of ["--append-system-prompt"]) {
    assert.equal(SC_ARGV.filter((a) => a === flag).length, 1, flag);
    const i = SC_ARGV.indexOf(flag);
    assert.ok(i >= 0 && i + 1 < SC_ARGV.length && !SC_ARGV[i + 1].startsWith("--"), flag);
  }
  assert.equal(SC_ARGV.length, 8);
  assert.ok(SC_ARGV.includes("--restricted") && SC_ARGV.includes("--strict-mcp-config"));
  assert.ok(!SC_ARGV.some((a) => a.startsWith("--mcp-config")));
  assert.ok(!SC_ARGV.includes("--system-prompt-snapshot"));
  assert.ok(SC_PROMPT.includes("comes from making the copy"));
  assert.ok(SC_PROMPT.includes("cannot see the main agent's live state"));
  assert.ok(!SC_PROMPT.includes("still working"));
  const h = scHost();
  h.tick("s1"); h.owner.command("sidechat");
  assert.deepEqual(h.hcCalls[0].slice(h.hcCalls[0].indexOf("--") + 1), SC_ARGV);
});

test("SC owner: 공간이 3초 미만 사라짐 → kill 없음", () => {
  const h = goneHost();
  goneRun(h, [1000, 1500]);
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
  assert.deepEqual(h.notes, []);
});

test("SC owner: 공간이 3초 이상 사라짐 → kill 정확히 1회 · 토스트 1회 · 기록 비움 · 남은 블록 정리", () => {
  const h = goneHost({ terms: GONE_TERMS });
  goneRun(h, [1000, 2500, 1000, 3000, 3000]);
  assert.deepEqual(h.kills(), ["t5"]);
  assert.deepEqual(h.notes, [{ title: "Side chat", body: "공간이 닫혀 Side chat 을 끝냄", level: "info" }]);
  assert.deepEqual(recOf(h), {});
  assert.deepEqual(h.shared["panel-tabs.sc"], {});
  assert.equal(findNode(h.tree, "sc-1"), null); // mock 은 kill 이 블록을 안 지움 → 우리가 뺌
});

test("SC owner: spaces() 비어 있음 → kill 없음 · 타이머 초기화(타이머를 켠 뒤에 비움)", () => {
  const h = goneHost({ terms: GONE_TERMS, spaces: [{ id: "s1", machine: null }] });
  h.tick("s1"); h.t += 2000; h.tick("s1");
  assert.deepEqual(Object.keys(h.owner.goneSince), ["sc-1"]); // 켜짐 확인
  h.spaceList = [];
  h.t += 2000; h.tick("s1");
  assert.deepEqual(h.owner.goneSince, {});
  h.t += 3000; h.tick("s1");
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
  // 비었다 돌아온 뒤에는 처음부터 3초
  h.spaceList = [{ id: "s1", machine: null }];
  h.tick("s1"); h.t += 1000; h.tick("s1");
  assert.deepEqual(h.kills(), []);
});

test("SC owner: 이 컴퓨터가 loading · unavailable 이면 원격 공간이 보여도 kill 없음 · 항목 없음도 마찬가지", () => {
  for (const machines of [[{ name: null, layout: "loading" }, { name: "box", layout: "ready" }], [{ name: null, layout: "unavailable" }, { name: "box", layout: "ready" }], [{ name: "box", layout: "ready" }]]) {
    const h = goneHost({ terms: GONE_TERMS, machines, spaces: [{ id: "box/s7", machine: "box" }] });
    goneRun(h, [3000, 3000, 3000, 3000]);
    assert.deepEqual(h.kills(), []);
    assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
    assert.deepEqual(h.owner.goneSince, {});
  }
});

test("SC owner: 공간이 돌아오면 바쁜 중에도 타이머가 지워짐 — 부재 2초 · 바쁨 · 복귀 · 200ms 부재 → kill 없음", () => {
  const h = goneHost({ terms: GONE_TERMS, spaces: [{ id: "s1", machine: null }], mode: "hold" });
  h.tick("s1"); h.t += 2000; h.tick("s1");
  h.owner.command("toggle:files"); h.tick("s1");
  assert.ok(h.owner.cur, "일 진행 중이어야 함");
  h.spaceList = [{ id: "s1", machine: null }, { id: "s9", machine: null }];
  h.t += 300; h.tick("s1");
  assert.deepEqual(h.owner.goneSince, {}); // 바쁜 tick 에서도 지워짐
  h.spaceList = [{ id: "s1", machine: null }];
  h.t += 600; h.tick("s1");
  h.t += 200; h.tick("s1"); // 시간 초과로 한가해짐
  h.t += 1100; h.tick("s1");
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
});

test("SC owner: 라벨이 맞지 않거나 없으면 공간 닫힘에도 kill 하지 않음 — 블록과 기록만 정리 · 터미널 없으면 kill 없이 정리", () => {
  const cases = [
    { terms: [{ address: "t1", state: "live" }, { address: "t5", state: "live" }], mismatch: true },
    { terms: [{ address: "t1", state: "live" }, scTerm("t5", "sc-2")], mismatch: true },
    { terms: [{ address: "t1", state: "live" }], mismatch: false },
  ];
  for (const c of cases) {
    const h = goneHost({ terms: c.terms });
    goneRun(h, [1000, 2500, 1000, 3000, 3000]);
    assert.deepEqual(h.kills(), []);
    assert.deepEqual(recOf(h), {});
    assert.equal(findNode(h.tree, "sc-1"), null);
    assert.equal(h.notes.some((n) => n.body === "Side chat 기록이 맞지 않아 끝내지 않음"), c.mismatch);
  }
});

test("SC owner: 상자 ready 아님 → kill 없음", () => {
  const items = { "sc-1": { space: "m/s9", machine: "box-a", terminal: "box-a/t5", of: null, t: 1 } };
  // (상자가 machines() 에서 통째로 사라진 경우는 «기록 정리» — 아래 M3bc 시험)
  for (const machines of [[LOCAL_READY, { name: "box-a", layout: "unavailable" }]]) {
    const h = goneHost({ items, machines, terms: BOX_TERMS, tree: fixture({ right: ["files", scBlk("sc-1", "box-a/t5")] }) });
    goneRun(h, [3000, 3000, 3000]);
    assert.deepEqual(h.kills(), []);
    assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
  }
  const ok = goneHost({ items, machines: [LOCAL_READY, { name: "box-a", layout: "ready" }], terms: BOX_TERMS, tree: fixture({ right: ["files", scBlk("sc-1", "box-a/t5")] }) });
  goneRun(ok, [3000, 3000]);
  assert.deepEqual(ok.kills(), ["box-a/t5"]);
});

test("SC owner: 기록 없는 라벨 터미널은 공간이 없어도 kill 하지 않음", () => {
  const h = scHost({ terms: [{ address: "t1", state: "live" }, { address: "t8", state: "live", labels: { "herdr-kit.sc": "sc-1" } }], spaces: [{ id: "s1", machine: null }] });
  goneRun(h, [3000, 3000, 3000]);
  assert.deepEqual(h.kills(), []);
});

// ---- 라벨 확인 · scclose 보강 ----
const HAND_TREE = () => fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "sc-1" });
const HAND_STORE = (o = {}) => ({ "sidechats.v1": JSON.stringify({ v: 1, items: { "sc-1": { space: "s1", machine: o.machine ?? null, terminal: o.terminal ?? "t5", of: null, t: 1 } } }), "panels.v2": v2({ s1: { right: { shown: true, active: "sc-1" }, bottom: REC_CLOSED }, s2: RIGHT_FILES, s3: RIGHT_FILES }) });

test("SC owner: 라벨 없는 손으로 만든 sc-1 — × 는 kill 하지 않고 블록·기록만 지움(알림 1회)", () => {
  for (const terms of [[{ address: "t1", state: "live" }, { address: "t5", state: "live" }], [{ address: "t1", state: "live" }, scTerm("t5", "sc-2")]]) {
    const h = scHost({ tree: HAND_TREE(), store: HAND_STORE(), terms });
    h.tick("s1");
    h.owner.command("close:sc-1");
    for (let i = 0; i < 4; i++) { h.tick("s1"); h.t += 100; }
    assert.deepEqual(h.kills(), []);
    assert.deepEqual(recOf(h), {});
    assert.equal(findNode(h.tree, "sc-1"), null);
    assert.deepEqual(h.notes.map((n) => n.body), ["Side chat 기록이 맞지 않아 끝내지 않음"]);
  }
});

test("SC owner: × 인데 터미널이 이미 없음(1.5초 넘게 목록에 없음) → kill 없이 블록·기록만 지움", () => {
  const h = scHost({ tree: HAND_TREE(), store: HAND_STORE(), terms: [{ address: "t1", state: "live" }] });
  h.tick("s1"); h.t += 2000; h.tick("s1");
  h.owner.command("close:sc-1");
  for (let i = 0; i < 4; i++) { h.tick("s1"); h.t += 100; }
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(recOf(h), {});
  assert.equal(findNode(h.tree, "sc-1"), null);
});

test("SC owner: 라벨 없는 sc-1 은 대조 · 공간 닫힘으로도 살아 있음 확인 — 터미널 kill 없음(로컬 기록 + 라벨 없음 터미널)", () => {
  const h = scHost({ tree: HAND_TREE(), store: HAND_STORE(), terms: [{ address: "t1", state: "live" }, { address: "t5", state: "live" }], spaces: [{ id: "s2", machine: null }] });
  for (let i = 0; i < 8; i++) { h.tick("s2"); h.t += 1000; }
  assert.deepEqual(h.kills(), []);
});

test("SC owner: 붙일 곳 없음 kill 도 라벨이 맞을 때만 — 안 맞으면 kill 없이 기록 정리 + 알림", () => {
  const h = scHost({ terms: [{ address: "t1", state: "live" }, { address: "t9", state: "live" }] });
  h.tick("s1");
  h.owner.command("sidechat");
  h.tree = { id: "root", type: "row", children: [{ id: "work", type: "column", children: [] }] };
  h.settle(0, OK("t9"));
  h.tick("s1");
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(recOf(h), {});
  assert.equal(h.notes.at(-1).body, "Side chat 기록이 맞지 않아 끝내지 않음");
});

test("SC owner: × 인데 기록의 상자가 ready 아님 → 못 끝냄 알림 · 기록 · 블록 · kill 모두 그대로", () => {
  const items = { "sc-1": { space: "box/s1", machine: "box", terminal: "box/t5", of: null, t: 1 } };
  const h = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "box/t5")], rActive: "sc-1" }), store: { "sidechats.v1": JSON.stringify({ v: 1, items }), "panels.v2": v2({ "box/s1": { right: { shown: true, active: "sc-1" }, bottom: REC_CLOSED } }) },
    terms: [{ address: "t1", state: "live" }, scTerm("box/t5", "sc-1")], spaces: [{ id: "box/s1", machine: "box" }], machines: [LOCAL_READY, { name: "box", layout: "unavailable" }] });
  h.tick("box/s1");
  h.owner.command("close:sc-1");
  for (let i = 0; i < 3; i++) { h.tick("box/s1"); h.t += 100; }
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
  assert.ok(findNode(h.tree, "sc-1"));
  assert.deepEqual(h.notes.map((n) => n.body), ["상자가 연결되지 않아 지금은 못 끝냄"]);
});

test("SC owner: × 의 expect 가 시간 초과하면 기록을 남겨 다시 시도할 수 있음", () => {
  const h = scHost({ tree: HAND_TREE(), store: HAND_STORE(), terms: [{ address: "t1", state: "live" }, scTerm("t5", "sc-1")], mode: "hold" });
  h.tick("s1");
  h.owner.command("close:sc-1");
  h.tick("s1");
  assert.deepEqual(h.kills(), ["t5"]);
  h.t += 3000; h.tick("s1"); // 블록이 안 사라진 채 시간 초과
  assert.equal(h.owner.cur, null);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
  h.owner.command("close:sc-1");
  h.tick("s1");
  assert.deepEqual(h.kills(), ["t5", "t5"]);
});

// ---- M3b · M3c: 대화 이어 받기 · 단축키 ----
const SID = "0b8f3c2e-5d41-4a6b-9c7e-1f2a3b4c5d6e";
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const CLAUDE_PANE = [{ pane: "pf1", terminal: "t1", program: { key: "claude" } }];
// 진짜 track(약속 → 콜백)을 쓴다. hc: get 은 o.get, run 은 OK("t9"). exec · readTextFile · home · panes 는 가짜.
function m3Host(o = {}) {
  const h = mkHost({
    tree: o.tree, store: { "panels.v2": v2(BOTH), ...(o.store ?? {}) }, mode: "land",
    extra: (hh) => ({
      hc: async (args) => {
        if (args[0] === "get") { hh.gets.push(args); return o.get ? o.get(args) : { code: 1, stdout: "", stderr: "x" }; }
        hh.hcCalls.push(args);
        return OK("t9");
      },
      terminals: () => hh.terms,
      focused: () => hh.focus,
      spaces: () => hh.spaceList,
      machines: () => hh.machineList,
      panes: () => hh.paneList,
      home: () => o.home ?? "/home/dev",
      readTextFile: async (path) => { hh.reads.push(path); return o.read ? o.read(path) : null; },
      exec: async (cmd, args, opt) => { hh.execs.push([cmd, args, opt]); if (o.exec) return o.exec(cmd, args, opt); throw new Error("no exec"); },
    }),
  });
  Object.assign(h, {
    hcCalls: [], gets: [], reads: [], execs: [],
    terms: o.terms ?? [{ address: "t1", state: "live" }],
    focus: o.focus === undefined ? { space: "s1", tab: "tb1", pane: "pf1", terminal: "t1", cwd: "/home/dev/proj" } : o.focus,
    spaceList: o.spaces ?? [{ id: "s1", machine: null }],
    machineList: o.machines ?? [],
    paneList: o.panes ?? CLAUDE_PANE,
  });
  h.kills = () => h.runs.filter((r) => r.cmd === "terminal.kill").map((r) => r.args.terminal);
  return h;
}
const RESUME = [...SC_ARGV, "--resume", SID, "--fork-session", "--system-prompt-snapshot", "off"];
const runArgv = (h) => h.hcCalls.at(-1).slice(h.hcCalls.at(-1).indexOf("--") + 1);
const getOf = (pid) => () => ({ code: 0, stdout: JSON.stringify({ foreground: { pid } }), stderr: "" });
const sessFile = (pid, sessionId = SID) => JSON.stringify({ pid, sessionId });
async function open(h) { h.tick("s1"); h.owner.command("sidechat"); await flush(); }
const SESSION_NOTES = {
  yes: { title: "Side chat", body: "Side chat — 지금 대화를 이어 받음", level: "info" },
  no: { title: "Side chat", body: "Side chat — 빈 대화(대화 번호를 못 찾음)", level: "info" },
};

test("M3b: 터미널 라벨 claude.session → --resume <id> --fork-session · hc get 안 부름 · 기록 session · 알림 1회", async () => {
  const h = m3Host({ terms: [{ address: "t1", state: "live", labels: { "claude.session": SID } }] });
  await open(h);
  assert.deepEqual(runArgv(h), RESUME);
  assert.deepEqual(runArgv(h).slice(-5), ["--resume", SID, "--fork-session", "--system-prompt-snapshot", "off"]);
  assert.equal(h.gets.length, 0);
  assert.equal(recOf(h)["sc-1"].session, SID);
  assert.deepEqual(h.notes, [SESSION_NOTES.yes]);
});

test("M3b: 이 Mac — hc get foreground.pid → ~/.claude/sessions/<pid>.json (readTextFile) → 이어 받기", async () => {
  const h = m3Host({ get: getOf(4242), read: () => sessFile(4242) });
  await open(h);
  assert.deepEqual(h.gets, [["get", "t1", "--json"]]);
  assert.deepEqual(h.reads, ["/home/dev/.claude/sessions/4242.json"]);
  assert.deepEqual(runArgv(h), RESUME);
  assert.deepEqual(h.execs, []);
  assert.deepEqual(h.notes, [SESSION_NOTES.yes]);
});

test("M3b: 원격 — exec cat (인자 배열 · on 상자 · timeout 5000) → 이어 받기", async () => {
  const h = m3Host({
    spaces: [{ id: "s1", machine: "box-a" }], machines: [{ name: "box-a", layout: "ready" }],
    focus: { space: "s1", tab: "tb", pane: "pf1", terminal: "box-a/t1", cwd: "/home/dev/r" },
    get: getOf(77), exec: () => ({ code: 0, stdout: sessFile(77), stderr: "" }),
  });
  await open(h);
  assert.deepEqual(h.gets, [["get", "box-a/t1", "--json"]]);
  assert.deepEqual(h.execs, [["cat", [".claude/sessions/77.json"], { on: "box-a", timeout: 5000 }]]);
  assert.deepEqual(h.reads, []);
  assert.deepEqual(runArgv(h), RESUME);
  assert.ok(h.hcCalls.at(-1).join(" ").includes("--on box-a"));
});

test("M3b: 못 찾음 → 빈 대화(SC_ARGV) — pid 불일치 · UUID 아님 · 파일 없음 · 잘못된 pid · hc get 실패 · exec 실패/비0", async () => {
  const cases = {
    "pid 불일치": { get: getOf(4242), read: () => sessFile(9999) },
    "UUID 아님": { get: getOf(4242), read: () => sessFile(4242, "x; reboot") },
    "파일 없음": { get: getOf(4242), read: () => null },
    "JSON 깨짐": { get: getOf(4242), read: () => "{nope" },
    "pid 0": { get: getOf(0), read: () => sessFile(0) },
    "pid 소수": { get: getOf(1.5), read: () => sessFile(1.5) },
    "pid 문자열": { get: getOf("7"), read: () => sessFile("7") },
    "hc get 실패": { get: () => ({ code: 1, stdout: "", stderr: "x" }) },
    "get JSON 아님": { get: () => ({ code: 0, stdout: "zz", stderr: "" }) },
    "라벨 UUID 아님": { terms: [{ address: "t1", state: "live", labels: { "claude.session": "../../etc" } }], get: () => ({ code: 1, stdout: "", stderr: "" }) },
  };
  for (const [name, o] of Object.entries(cases)) {
    const h = m3Host(o);
    await open(h);
    assert.deepEqual(runArgv(h), SC_ARGV, name);
    assert.equal(recOf(h)["sc-1"].session, null, name);
    assert.deepEqual(h.notes, [SESSION_NOTES.no], name);
  }
  const remote = { spaces: [{ id: "s1", machine: "box-a" }], machines: [{ name: "box-a", layout: "ready" }], focus: { space: "s1", tab: "tb", pane: "pf1", terminal: "box-a/t1", cwd: "/r" }, get: getOf(5) };
  for (const [name, exec] of Object.entries({ "exec 던짐": () => { throw new Error("unreachable"); }, "exec 비0": () => ({ code: 1, stdout: sessFile(5), stderr: "" }) })) {
    const h = m3Host({ ...remote, exec });
    await open(h);
    assert.deepEqual(runArgv(h), SC_ARGV, name);
  }
});

test("M3b: claude 칸이 아니면 번호를 찾지 않고 동기로 빈 대화", () => {
  for (const panes of [[{ pane: "pf1", terminal: "t1", program: { key: "shell" } }], []]) {
    const h = m3Host({ panes, get: getOf(1) });
    h.tick("s1");
    h.owner.command("sidechat");
    assert.equal(h.hcCalls.length, 1); // await 없이 이미 spawn
    assert.deepEqual(runArgv(h), SC_ARGV);
    assert.equal(h.gets.length, 0);
  }
  const none = m3Host({ focus: null });
  none.tick("s1"); none.owner.command("sidechat");
  assert.deepEqual(none.hcCalls, []); // 작업 폴더를 모르면 열지 않음
});

test("M3b: 찾기가 LOOKUP 시간을 넘기면 빈 대화로 진행 · 늦은 결과는 버림", async () => {
  let release;
  const h = m3Host({ get: () => new Promise((r) => { release = () => r(getOf(4242)()); }), read: () => sessFile(4242) });
  h.tick("s1");
  h.owner.command("sidechat");
  await flush();
  assert.equal(h.hcCalls.length, 0);
  const r0 = h.tick("s1");
  assert.ok(r0.wake <= 8000 && r0.wake > 0);
  h.t += 8000;
  h.tick("s1");
  await flush();
  assert.deepEqual(runArgv(h), SC_ARGV);
  assert.equal(h.hcCalls.length, 1);
  release(); await flush(); // 늦게 온 번호
  assert.equal(h.hcCalls.length, 1);
  assert.equal(recOf(h)["sc-1"].session, null);
  assert.deepEqual(h.kills(), []);
});

test("M3b: 찾는 중 SPAWN 기한을 넘기면 spawn 없이 포기 알림 · hc run 도 kill 도 없음", async () => {
  const h = m3Host({ get: () => new Promise(() => {}) });
  h.tick("s1");
  h.owner.command("sidechat");
  h.t += 20000;
  h.tick("s1"); // 찾는 중 기한 도래 → 띄우지 않고 포기
  await flush();
  assert.deepEqual(h.notes.map((n) => n.level), ["warning"]);
  assert.equal(h.hcCalls.length, 0);
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(recOf(h), {});
  assert.equal(h.owner.abandoned.size, 0);
});

test("M3c: sidechat — focus 가 이 공간 Side chat 이면 원래 칸으로 · 아니면 기존 동작(있으면 그리로)", () => {
  const items = { "sc-1": { space: "s1", machine: null, terminal: "t5", of: { pane: "pf1", terminal: "t1" }, session: null, t: 1 } };
  const tree = fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "files" });
  const h = m3Host({ tree, store: { "sidechats.v1": JSON.stringify({ v: 1, items }) }, terms: [{ address: "t1", state: "live" }, { address: "t5", state: "live" }] });
  h.tick("s1");
  h.owner.command("sidechat"); // 에이전트 칸 focus → Side chat 으로 가기(큐 open)
  h.tick("s1"); h.tick("s1");
  assert.ok(h.runs.some((r) => r.cmd === "pane.focus" && r.args.terminal === "t5"));
  h.runs.length = 0;
  h.focus = { space: "s1", tab: "tb", pane: null, terminal: "t5", shown: null, agent: null, cwd: "/x" };
  h.owner.command("sidechat");
  assert.deepEqual(h.runs, [{ cmd: "pane.focus", args: { pane: "pf1" } }]);
  // 기록의 pane 이 사라졌으면 마지막 에이전트 칸
  h.runs.length = 0;
  h.owner.sc.items["sc-1"].of = { pane: "gone", terminal: "t1" };
  h.owner.command("sidechat");
  assert.deepEqual(h.runs, [{ cmd: "pane.focus", args: { pane: "pf1" } }]);
  // 둘 다 없음 → 아무것도 안 함(새 Side chat 도 안 만듦)
  h.runs.length = 0;
  h.owner.sc.items["sc-1"].of = null;
  h.owner.lastAgent = {};
  h.owner.command("sidechat");
  assert.deepEqual(h.runs, []);
  assert.equal(h.hcCalls.length, 0);
});

test("M3c: term-down — 칸 focus 면 terminal.open down · 블록 focus 면 마지막 에이전트 칸 pane.split · 없으면 무동작", () => {
  const h = m3Host();
  h.tick("s1");
  h.owner.command("term-down");
  assert.deepEqual(h.runs, [{ cmd: "terminal.open", args: { place: "down" } }]);
  h.runs.length = 0;
  h.focus = { space: "s1", tab: "tb", pane: null, terminal: "t5", shown: null, agent: null, cwd: null };
  h.owner.command("term-down");
  assert.deepEqual(h.runs, [{ cmd: "pane.split", args: { direction: "down", pane: "pf1" } }]);
  h.runs.length = 0;
  h.owner.lastAgent = {};
  h.owner.command("term-down");
  assert.deepEqual(h.runs, []);
  h.focus = null;
  h.owner.command("term-down");
  assert.deepEqual(h.runs, []);
});

// ---- M3bc 2차 수정: 목록 갱신 지연 ≠ 끝남 · 닫는 중 · 사라진 상자 (리뷰어 probe4 owner-probe / owner-probe2) ----
const NO_RIGHT = () => ({ id: "root", type: "row", children: [{ id: "work", type: "column", children: [] }] });
const lastBody = (h) => h.notes.at(-1)?.body;

test("SC owner [probe A]: 붙일 곳 없음 + terminals() 가 방금 만든 터미널을 아직 안 나열 → 그 주소 kill(신선한 주소) · 기록 정리", () => {
  const h = scHost({ terms: [{ address: "t1", state: "live" }] });
  h.tick("s1"); h.owner.command("sidechat");
  h.tree = NO_RIGHT();
  h.settle(0, OK("t9"));
  h.tick("s1");
  assert.deepEqual(h.kills(), ["t9"]);
  assert.deepEqual(recOf(h), {});
  assert.equal(lastBody(h), "오른쪽 패널이 없어 Side chat 을 닫음");
});

test("SC owner [probe B]: × 가 attach 직후(목록 지연) → kill 없음 · 기록 유지 · «확인하는 중» 알림, 목록이 오면 다시 × 로 kill", () => {
  const h = scHost({ terms: [{ address: "t1", state: "live" }] });
  h.tick("s1"); h.owner.command("sidechat");
  h.settle(0, OK("t9"));
  h.tick("s1"); h.tick("s1");
  h.owner.command("close:sc-1");
  for (let i = 0; i < 4; i++) { h.tick("s1"); h.t += 100; }
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
  assert.ok(findNode(h.tree, "sc-1"));
  assert.equal(lastBody(h), "Side chat 을 아직 확인하는 중 — 잠시 뒤 다시");
  h.terms = [{ address: "t1", state: "live" }, scTerm("t9", "sc-1")];
  h.tick("s1");
  h.owner.command("close:sc-1");
  for (let i = 0; i < 4; i++) { h.tick("s1"); h.t += 100; }
  assert.deepEqual(h.kills(), ["t9"]);
});

test("SC owner [probe B2]: × 인데 목록에 1.5초 넘게 계속 없음 → kill 없이 블록·기록 정리", () => {
  const h = scHost({ terms: [{ address: "t1", state: "live" }] });
  h.tick("s1"); h.owner.command("sidechat");
  h.settle(0, OK("t9"));
  h.tick("s1"); h.t += 2000; h.tick("s1");
  h.owner.command("close:sc-1");
  for (let i = 0; i < 4; i++) { h.tick("s1"); h.t += 100; }
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(recOf(h), {});
  assert.equal(findNode(h.tree, "sc-1"), null);
});

test("SC owner [probe B3]: 목록에서 잠깐 없다 돌아오면 «없음» 타이머가 처음부터(깜박임 뒤 바로 dead 아님)", () => {
  const h = scHost({ terms: [{ address: "t1", state: "live" }, scTerm("t5", "sc-1")], tree: HAND_TREE(), store: HAND_STORE() });
  h.tick("s1");
  h.terms = [{ address: "t1", state: "live" }]; h.t += 1000; h.tick("s1");
  h.terms = [{ address: "t1", state: "live" }, scTerm("t5", "sc-1")]; h.t += 800; h.tick("s1");
  h.terms = [{ address: "t1", state: "live" }]; h.t += 100; h.tick("s1");
  h.owner.command("close:sc-1"); h.t += 100; h.tick("s1");
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
});

test("SC owner [probe C]: 기록 상자가 machines() 에서 1.5초 넘게 사라짐 → kill 없이 기록·블록 정리 · 알림 1회 · 칸이 풀려 ⌘; 로 새로 만듦", () => {
  const items = { "sc-1": { space: "box/s1", machine: "box", terminal: "box/t5", of: null, t: 1 } };
  const h = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "box/t5")], rActive: "sc-1" }), store: { "sidechats.v1": JSON.stringify({ v: 1, items }) }, terms: [{ address: "t1", state: "live" }], spaces: [{ id: "s1", machine: null }] });
  for (let i = 0; i < 10; i++) { h.tick("s1"); h.t += 1000; }
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(recOf(h), {});
  assert.equal(findNode(h.tree, "sc-1"), null);
  assert.equal(h.notes.filter((n) => n.body.startsWith("상자가 목록에서 사라져")).length, 1);
  h.owner.command("sidechat");
  assert.equal(h.hcCalls.length, 1);
});

test("SC owner [probe C2]: machines() 가 비어 있으면(못 믿음) 기록을 정리하지 않음 · 1.5초 안에 돌아와도 안 정리", () => {
  const items = { "sc-1": { space: "box/s1", machine: "box", terminal: "box/t5", of: null, t: 1 } };
  const h = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "box/t5")], rActive: "sc-1" }), store: { "sidechats.v1": JSON.stringify({ v: 1, items }) }, terms: [{ address: "t1", state: "live" }, scTerm("box/t5", "sc-1")], spaces: [{ id: "s1", machine: null }, { id: "box/s1", machine: "box" }], machines: [] });
  for (let i = 0; i < 6; i++) { h.tick("s1"); h.t += 1000; }
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
  h.machineList = [LOCAL_READY]; h.tick("s1"); h.t += 1000;
  h.machineList = [LOCAL_READY, { name: "box", layout: "ready" }]; h.tick("s1"); h.t += 3000; h.tick("s1");
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
});

test("SC owner [probe D]: 원격 공간 3초+ 사라짐인데 그 상자 목록이 비어(로컬만 나열) → kill 없음 · 기록 유지 · 알림 없음", () => {
  const items = { "sc-1": { space: "box/s1", machine: "box", terminal: "box/t5", of: null, t: 1 } };
  const h = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "box/t5")] }), store: { "sidechats.v1": JSON.stringify({ v: 1, items }) }, terms: [{ address: "t1", state: "live" }], spaces: [{ id: "s1", machine: null }], machines: [LOCAL_READY, { name: "box", layout: "ready" }] });
  for (let i = 0; i < 8; i++) { h.tick("s1"); h.t += 1000; }
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
  assert.deepEqual(h.notes, []);
});

test("SC owner [probe D2]: 상자 목록은 있는데 기록 터미널만 1.5초+ 없음 + 공간 사라짐 → kill 없이 정리 · «이미 끝나» 알림(‘끝냄’ 아님)", () => {
  const items = { "sc-1": { space: "box/s1", machine: "box", terminal: "box/t5", of: null, t: 1 } };
  const h = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "box/t5")] }), store: { "sidechats.v1": JSON.stringify({ v: 1, items }) }, terms: [{ address: "t1", state: "live" }, { address: "box/t1", state: "live" }], spaces: [{ id: "s1", machine: null }], machines: [LOCAL_READY, { name: "box", layout: "ready" }] });
  for (let i = 0; i < 10; i++) { h.tick("s1"); h.t += 1000; }
  assert.deepEqual(h.kills(), []);
  assert.deepEqual(recOf(h), {});
  assert.equal(findNode(h.tree, "sc-1"), null);
  assert.ok(h.notes.some((n) => n.body.includes("이미 끝나")));
  assert.ok(!h.notes.some((n) => n.body === "공간이 닫혀 Side chat 을 끝냄"));
});

test("SC owner [probe D3]: 공간 닫힘 + 라벨 ok 인 원격 터미널 → kill (부분 목록이어도 그 상자 항목 있으면)", () => {
  const items = { "sc-1": { space: "box/s1", machine: "box", terminal: "box/t5", of: null, t: 1 } };
  const h = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "box/t5")] }), store: { "sidechats.v1": JSON.stringify({ v: 1, items }) }, terms: [{ address: "t1", state: "live" }, scTerm("box/t5", "sc-1")], spaces: [{ id: "s1", machine: null }], machines: [LOCAL_READY, { name: "box", layout: "ready" }] });
  for (let i = 0; i < 6; i++) { h.tick("s1"); h.t += 1000; }
  assert.deepEqual(h.kills(), ["box/t5"]);
});

test("SC owner [probe E]: × 로 닫는 중(kill 보냄 · 블록이 늦게 사라짐) — ⌘; 가 보이거나 focus 하지 않고 새로 만들지도 않음 · 늦게 끝나면 정리", () => {
  const h = scHost({ tree: HAND_TREE(), store: HAND_STORE(), terms: [{ address: "t1", state: "live" }, scTerm("t5", "sc-1")] });
  h.tick("s1"); h.owner.command("close:sc-1"); h.tick("s1");
  assert.deepEqual(h.kills(), ["t5"]);
  h.t += 2500; h.tick("s1"); // 시간 넘김(블록은 그대로 · 기록 유지)
  assert.deepEqual(Object.keys(recOf(h)), ["sc-1"]);
  const before = h.runs.length;
  h.owner.command("sidechat"); h.tick("s1");
  assert.deepEqual(h.runs.slice(before), []);       // select · focus · show 없음
  assert.equal(h.hcCalls.length, 0);                // 새로 만들지도 않음
  const st = findNode(h.tree, "panel-body"); st.children = st.children.filter((c) => c.id !== "sc-1"); st.active = "files";
  h.terms = [{ address: "t1", state: "live" }, { address: "t5", state: "finished", labels: { "herdr-kit.sc": "sc-1" } }];
  for (let i = 0; i < 4; i++) { h.tick("s1"); h.t += 1000; }
  assert.deepEqual(recOf(h), {});
  h.owner.command("sidechat");
  assert.equal(h.hcCalls.length, 1); // 끝난 뒤에는 다시 만들 수 있음
});

test("SC owner [probe E2]: 큐에 × 가 있는 동안(실행 전)도 ⌘; 는 그 기록을 보이지 않음", () => {
  const h = scHost({ tree: HAND_TREE(), store: HAND_STORE(), terms: [{ address: "t1", state: "live" }, scTerm("t5", "sc-1")], mode: "hold" });
  h.tick("s1"); h.owner.command("close:sc-1");
  const before = h.runs.length;
  h.owner.command("sidechat");
  assert.deepEqual(h.runs.slice(before), []);
  assert.deepEqual(h.owner.queue.map((j) => j.kind), ["scclose"]);
});

// ---- 작업 폴더를 모르면 열지 않음 · tick().sc (위쪽 바 Side chat 단추) ----
test("SC cwd: 로컬 — 마지막 에이전트 없음 · cwd 없음/빈 값/'-' 시작 → 경고만 · hc run · 기록 · spawning 없음", () => {
  for (const focus of [null, { space: "s1", tab: "tb1", pane: "pf1", terminal: "t1" }, { space: "s1", tab: "tb1", pane: "pf1", terminal: "t1", cwd: "" }, { space: "s1", tab: "tb1", pane: "pf1", terminal: "t1", cwd: "-rf" }]) {
    const h = scHost({ focus });
    h.tick("s1");
    h.owner.command("sidechat");
    assert.deepEqual(h.hcCalls, []);
    assert.deepEqual(recOf(h), {});
    assert.equal(h.owner.spawning, null);
    assert.deepEqual(h.notes, [NO_CWD]);
    assert.deepEqual(h.runs, []);
  }
});

test("SC cwd: launch() 방어 — cwd 없는 sp 는 hc run 없이 spawning 해제 + 경고", () => {
  const h = scHost();
  h.tick("s1");
  const sp = { id: "sc-1", token: 1, space: "s1", machine: null, cwd: null, of: null, until: 99999, stage: "run", lookupUntil: 0, session: null };
  h.owner.spawning = sp;
  h.owner.launch(sp, null);
  assert.deepEqual(h.hcCalls, []);
  assert.equal(h.owner.spawning, null);
  assert.deepEqual(h.notes, [NO_CWD]);
  const other = { ...sp, token: 2 };
  const keep = { ...sp, token: 3 };
  h.owner.spawning = keep;
  h.owner.launch(other, "0b8f3c2e-5d41-4a6b-9c7e-1f2a3b4c5d6e");
  assert.equal(h.owner.spawning, keep); // 다른 sp 의 방어는 지금 spawning 을 건드리지 않음
  assert.deepEqual(h.hcCalls, []);
});

test("SC cwd: 이미 있는 Side chat 으로 가기 · 돌아가기는 cwd 없이도 됨", () => {
  const h = scHost({ tree: HAND_TREE(), store: HAND_STORE(), terms: [{ address: "t1", state: "live" }, scTerm("t5", "sc-1")], focus: null });
  h.tick("s1");
  h.owner.command("sidechat");
  assert.deepEqual(h.hcCalls, []);
  assert.deepEqual(h.notes.filter((n) => n.body.includes("작업 폴더")), []);
  assert.equal(h.owner.queue.length + (h.owner.cur ? 1 : 0) > 0 || h.runs.length > 0, true);
});

test("tick().sc: 없음 · 숨김 · 오른쪽 active · 닫는 중 · 다른 공간", () => {
  const scr = (space, terminal = "t5") => ({ space, machine: null, terminal, of: null, t: 1 });
  const store = (space, plain = false) => ({ ...HAND_STORE(), ...(plain ? { "panels.v2": v2(BOTH) } : {}), "sidechats.v1": JSON.stringify({ v: 1, items: { "sc-1": scr(space) } }) });
  const terms = [{ address: "t1", state: "live" }, scTerm("t5", "sc-1")];
  // 없음
  const none = scHost();
  assert.equal(none.tick("s1").sc, null);
  // 이 공간 기록 · 패널 안 보임/active 아님 → active false
  const hidden = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "files" }), store: store("s1", true), terms });
  assert.deepEqual(hidden.tick("s1").sc, { id: "sc-1", active: false, closing: false });
  const shut = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "sc-1", panelHidden: true }), store: store("s1", true), terms });
  assert.deepEqual(shut.tick("s1").sc, { id: "sc-1", active: false, closing: false });
  // 오른쪽 active
  const act = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "sc-1" }), store: store("s1"), terms });
  assert.deepEqual(act.tick("s1").sc, { id: "sc-1", active: true, closing: false });
  // 아래쪽 active
  const bot = scHost({ tree: fixture({ right: ["files"], bottom: [scBlk("sc-1", "t5")], bActive: "sc-1", bottomHidden: false }), store: { ...store("s1"), "panels.v2": v2({ s1: { right: { shown: true, active: "files" }, bottom: { shown: true, active: "sc-1" } }, s2: RIGHT_FILES, s3: RIGHT_FILES }) }, terms });
  assert.deepEqual(bot.tick("s1").sc, { id: "sc-1", active: true, closing: false });
  // 닫는 중
  const cl = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "sc-1" }), store: store("s1"), terms, mode: "hold" });
  cl.tick("s1"); cl.owner.command("close:sc-1");
  assert.deepEqual(cl.tick("s1").sc, { id: "sc-1", active: true, closing: true });
  // 다른 공간 기록 → null
  const away = scHost({ tree: fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "sc-1" }), store: store("s2"), terms });
  assert.equal(away.tick("s1").sc, null);
});

// ---- 위쪽 바 Side chat 단추 (main.js 를 모의 의존으로 그려 클릭 → 명령 확인) ----
async function renderBar({ tree, store, focus = { space: "s1", tab: "tb1", pane: "pf1", terminal: "t1", cwd: "/home/dev/proj" }, terms = [{ address: "t1", state: "live" }, scTerm("t5", "sc-1")] }) {
  const O = await import("../auto-tabs/owner.js");
  const P = await import("../auto-tabs/panels.js");
  const els = {};
  const element = () => {
    const node = { kids: [], clicks: [] };
    let el;
    el = new Proxy(node, { get(target, key) {
      if (key === "id") return (id) => { target.name = id; els[id] = target; return el; };
      if (key === "on_click") return (fn) => { target.clicks.push(fn); return el; };
      if (key === "child") return (kid) => { target.kids.push(kid); return el; };
      if (key === "children") return (kids) => { target.kids.push(...kids); return el; };
      if (key === "when") return (yes, fn) => (yes ? fn(el) : el);
      if (key === "kids" || key === "name" || key === "clicks") return target[key];
      return () => el;
    } });
    return el;
  };
  const th = new Proxy({}, { get: () => "#000" });
  const ls = { ...store };
  const deps = {
    View: class {}, div: element, svg: element, image: element, h_flex: element, ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    spaces: () => [{ id: "s1", active: true, tabs: [] }], panes: () => [], run() {}, openOverlay() {}, theme: () => th, window: () => null,
    shared: () => undefined, setShared() {}, layout: () => tree, settings: () => ({ zoom: 1 }), nextCommand: () => new Promise(() => {}), notify() {},
    hc: async () => ({ code: 1 }), terminals: () => terms, focused: () => focus, machines: () => [{ name: null, layout: "ready" }], exec: async () => null, readTextFile: async () => null, home: () => "",
    config: { names: false, hideFiles: false }, syncNames() {}, Owner: O.Owner, POLL_MS: O.POLL_MS, OWNER_BEAT_MS: O.OWNER_BEAT_MS, eligible: P.eligible,
    localStorage: { getItem: (k) => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; } },
  };
  const src = readFileSync(new URL("../auto-tabs/main.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const Cls = new Function(...Object.keys(deps), src)(...Object.values(deps));
  const bar = new Cls();
  const cx = { timer: { every() {}, after() {} }, spawn() {}, notify() {} };
  bar.init({}, cx);
  const cmds = [];
  const real = bar.owner.command.bind(bar.owner);
  bar.owner.command = (c) => { cmds.push(c); };
  bar.render(cx);
  return { els, cmds, cx, bar, real };
}

test("위쪽 바: Side chat 단추 — 항상 있고 클릭 = sidechat 명령", async () => {
  const { els, cmds, cx } = await renderBar({ tree: fixture(), store: {} });
  assert.ok(els["panel-sidechat"]);
  assert.ok(!els["panel-sidechat-close"]); // 기록 없음 → × 없음
  els["panel-sidechat"].clicks[0]({}, { ...cx, stop_propagation() {} });
  assert.deepEqual(cmds, ["sidechat"]);
});

test("위쪽 바: Side chat 켜짐 → × 가 close:<id> · 이벤트 전파 막음", async () => {
  const { els, cmds, cx } = await renderBar({ tree: HAND_TREE(), store: HAND_STORE() });
  assert.ok(els["panel-sidechat-close"]);
  let stopped = 0;
  els["panel-sidechat-close"].clicks[0]({}, { ...cx, stop_propagation: () => { stopped++; } });
  assert.deepEqual(cmds, ["close:sc-1"]);
  assert.equal(stopped, 1);
});

test("위쪽 바: Side chat 이 안 보이는 상태(active 아님)면 × 없음", async () => {
  const { els } = await renderBar({ tree: fixture({ right: ["files", scBlk("sc-1", "t5")], rActive: "files" }), store: { ...HAND_STORE(), "panels.v2": v2(BOTH) } });
  assert.ok(els["panel-sidechat"]);
  assert.ok(!els["panel-sidechat-close"]);
});

// ---- ⌘; 는 tick 전에 오므로 새 Side chat 은 focus 를 지금 다시 읽는다 ----
test("SC focus: tick 없이 cwd 모르는 터미널 칸으로 옮긴 뒤 sidechat → 거부 (옛 칸 /project-A 로 안 열림)", () => {
  const h = scHost({ focus: { space: "s1", tab: "tb1", pane: "pa", terminal: "t1", cwd: "/project-A" } });
  h.tick("s1");
  h.focus = { space: "s1", tab: "tb1", pane: "pb", terminal: "t2" };
  h.owner.command("sidechat");
  assert.deepEqual(h.hcCalls, []);
  assert.deepEqual(recOf(h), {});
  assert.equal(h.owner.spawning, null);
  assert.deepEqual(h.notes, [NO_CWD]);
});

test("SC focus: tick 없이 /project-B 터미널 칸으로 옮긴 뒤 sidechat → --cwd /project-B · 기록의 of 도 새 칸", () => {
  const h = scHost({ focus: { space: "s1", tab: "tb1", pane: "pa", terminal: "t1", cwd: "/project-A" } });
  h.tick("s1");
  h.focus = { space: "s1", tab: "tb1", pane: "pb", terminal: "t2", cwd: "/project-B" };
  h.owner.command("sidechat");
  assert.deepEqual(h.hcCalls, [SC_ARGS("sc-1", "--cwd", "/project-B")]);
  h.settle(0, OK("t9"));
  assert.deepEqual(recOf(h)["sc-1"].of, { pane: "pb", terminal: "t2" });
});

test("SC focus: tick 없이 터미널 없는 칸(mod)으로 옮겨도 마지막 터미널 칸(/project-A) 유지", () => {
  const h = scHost({ focus: { space: "s1", tab: "tb1", pane: "pa", terminal: "t1", cwd: "/project-A" } });
  h.tick("s1");
  h.focus = { space: "s1", tab: "tb1", pane: "pm", terminal: null, cwd: "/project-X" };
  h.owner.command("sidechat");
  assert.deepEqual(h.hcCalls, [SC_ARGS("sc-1", "--cwd", "/project-A")]);
  h.focus = { space: "s2", tab: "tb9", pane: "po", terminal: "t7", cwd: "/other" }; // 다른 공간 focus 는 이 공간 대상이 아님(확인)
  h.owner.noteFocus();
  assert.equal(h.owner.lastAgent.s1.cwd, "/project-A");
});
