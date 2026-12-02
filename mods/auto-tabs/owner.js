// auto-tabs 소유자 컨트롤러 — 호스트 import 없음(node 시험용). 작업 큐 + 공간 기억.
// 호스트 호출(run · notify · 저장 · shared)은 전부 생성자에 주입받는다.
import {
  TOOLS, SIDES, eligible, validClosed, snapshot, recordOf, matches, locate, parseCommand, findNode, isSc,
  planRestore, planNormalize, planToggle, planOpen, planClose, planScClose, planScAttach, moveTree, loadState, saveState,
  loadSc, saveSc, scMapOf, isUuid,
} from "./panels.js";

const ERRORS = {
  "no-dest": "아래 패널이 없음 — 설치기를 다시 돌린다",
  missing: "도구를 찾을 수 없음",
  "unknown-id": "알 수 없는 도구",
  dup: "도구가 두 패널에 겹쳐 있음",
};
const MOVE_MS = 2000;
const OTHER_MS = 1000;
export const POLL_MS = 50;
export const OWNER_BEAT_MS = 20000;
const LOOKUP_MS = 8000;   // 대화 번호 찾기가 이보다 오래 걸리면 빈 대화로 진행(SPAWN_MS 안에서)
const SPAWN_MS = 20000;   // hc run 이 이보다 오래 걸리면 포기(늦게 돌아오면 그 터미널만 kill)
const ABSENT_MS = 1500;   // 블록 없음 · 터미널 목록에 없음 · 상자 목록에 없음이 이만큼 이어져야 «진짜» 로 본다(terminals() · machines() 갱신 지연 흡수)
const CLOSE_HOLD_MS = 10000; // × 로 끝내는 중이던 기록을 이만큼은 «닫는 중» 으로 본다(kill 이 늦게 닿아도 ⌘; · 칩이 되살리지 않게)
const REATTACH_MS = 10000; // 같은 기록의 다시 붙이기 최소 간격(set 이 계속 실패해도 50ms 루프 방지)
export const MAX_SC = 2;
const GONE_MS = 3000;     // 공간이 이만큼 연달아 사라져 있어야 그 공간의 Side chat 을 끝냄
const ORPHAN_MS = 2000;   // kill 뒤 Herdr 가 블록을 안 지웠으면 이만큼 기다렸다 우리가 뺌
export const SC_PROMPT = "You are a Herdr Side chat: a separate, read-only conversation in a side panel, next to the user's main agent, which runs in its own pane. If earlier messages appear above, they are a copy of that agent's conversation: you are not that agent, and nothing you say reaches it. The copy was taken at one moment. Anything at its end that looks unfinished, cut off, stopped or interrupted (a pending tool call, a missing result, a stopped or interrupted notice) comes from making the copy: never tell the user that the main agent, its session or its work was cut off, stopped or interrupted because of it. You cannot see the main agent's live state; if asked, say what the copy shows it was doing last and that its live state is in its own pane. File editing and shell commands are disabled here. Reading is limited to this project folder; reads outside it are refused, so don't retry them. Answer from the conversation first, and read files only when the question needs them. Do not inspect Herdr or herdr-kit files to check whether you are a Side chat.";
// Side chat claude 인자: 읽기만 — 사용자·프로젝트 설정 파일(훅·MCP·플러그인·권한·추가 폴더)을 안 읽고 MCP 서버도 안 띄움(--restricted · --strict-mcp-config) · 파일 도구는 작업 폴더 안으로 · plan 모드 + 고치기 · 셸 도구 끔 · --settings 는 넘기지 않음 — --restricted 도 --settings 는 적용해서, 사용자 쪽 claude 래퍼가 거기에 훅을 섞으면 훅이 돎 · 폴더 밖 읽기는 --restricted 가 막음. 가변 인자 플래그(--mcp-config 등)는 뒤 인자를 삼키니 쓰지 않고, --disallowedTools 는 `=` 로 한 요소.
export const SC_ARGV = ["claude", "--restricted", "--strict-mcp-config", "--permission-mode", "plan", "--disallowedTools=Edit,Write,NotebookEdit,Bash", "--append-system-prompt", SC_PROMPT];
const NO_CWD_NOTE = { title: "Side chat", body: "터미널 칸을 먼저 눌러 주세요(작업 폴더를 모름)", level: "warning" };
const usableCwd = (c) => typeof c === "string" && c !== "" && !c.startsWith("-");
const SC_KEY = "panel-tabs.sc";
const SC_STORE = "sidechats.v1";
// hc 주소(로컬 tN · 원격 machine/tN) 모양 검사 — 아니면 거부.
const ADDR_RE = /^(?:[A-Za-z0-9._][A-Za-z0-9._-]*\/)?t[0-9a-z]+$/;
// 터미널이 살았나: 목록에 없거나 state 가 finished 일 때만 «끝남». 관측한 state 는 live/finished 뿐이라 모르는 값은 산 것으로 본다.
const termAlive = (t) => Boolean(t) && t.state !== "finished";
const firstLine = (s) => String(s ?? "").split("\n").map((x) => x.trim()).find(Boolean) ?? "";

const OWNER_KEY = "panel-tabs.owner";
const CLOSED_KEY = "panel-tabs.closed";

const SIDE_KEYS_OF = (sn) => Object.keys(SIDES).flatMap((k) => sn?.[k]?.children ?? []);
const sameOwner = (a, b) => a?.v === b.v && a?.hideFiles === b.hideFiles && a?.bottom === b.bottom && a?.t === b.t;

export class Owner {
  constructor({ run, notify, now, storage, setShared, getShared, hideFiles = false, hc, terminals, focused, spaces, machines, track, exec, readTextFile, home, panes }) {
    // Side chat 용 주입: 안 주면(옛 시험) 아무것도 못 띄우고 대조도 하지 않는다.
    this.host = {
      run, notify, now, storage, setShared, getShared,
      hc: hc ?? (async () => ({ code: 1, stdout: "", stderr: "hc 없음" })),
      terminals: terminals ?? (() => []),
      focused: focused ?? (() => null),
      spaces: spaces ?? (() => []),
      machines: machines ?? (() => []),
      // 대화 번호 찾기용(M3b): 안 주면(옛 시험) 못 찾음 = 빈 대화.
      exec: exec ?? (async () => ({ code: 1, stdout: "", stderr: "exec 없음" })),
      readTextFile: readTextFile ?? (async () => null),
      home: home ?? (() => ""),
      panes: panes ?? (() => []),
      // track(promise, cb): promise 를 기다렸다가 cb(결과) 를 부른다. main.js 는 cx.spawn 안에서 await 한다.
      track: track ?? ((p, cb) => { p.then(cb, (e) => cb({ code: -1, stdout: "", stderr: String(e?.message ?? e) })); }),
    };
    this.sc = loadSc(storage.get(SC_STORE));
    this.lastAgent = {};     // space → {pane, terminal, cwd, machine}
    this.spawning = null;    // {id, token, space, machine, of, until}
    this.abandoned = new Map(); // token → {id, machine}: 포기한 spawn(돌아오면 그 터미널만 kill). 돌아올 때까지 id 예약.
    this.seq = 0;
    this.absent = {};        // id → 블록이 처음 없어 보인 시각
    this.goneSince = {};     // id → 기록 공간이 spaces() 에서 처음 사라져 보인 시각
    this.missingSince = {};  // id → 그 상자 터미널 목록은 있는데 기록 터미널만 없어 보이기 시작한 시각
    this.lostSince = {};     // id → 기록 상자(원격)가 machines() 에서 처음 사라져 보인 시각
    this.closing = {};       // id → × 로 kill 을 보낸 시각(닫는 중)
    this.orphans = new Map(); // id → 블록 정리 시각(kill 뒤 Herdr 가 안 지운 블록)
    this.reattachAt = {};    // id → 다음 다시 붙이기 가능 시각
    this.hideFiles = Boolean(hideFiles);
    // 옛 `panels` 키는 읽기만. 쓰는 키는 panels.v2 뿐.
    this.state = loadState(storage.get("panels.v2"), storage.get("panels"));
    this.queue = [];
    this.quarantine = null; // {key, until}: 늦은 set 이 닿을 때까지 다음 set 대기
    this.ownerTime = now();
    this.cur = null; // {kind, space, expect, until, id?, side?}
    this.space = undefined;
    this.closed = [];
    this.stuck = {}; // kind → {space, key}: 시간 넘긴 restore/normalize 를 snapshot 이 바뀔 때까지 막음
    this.root = null;
    this.opts = { panels: undefined, hideFiles: this.hideFiles };
  }

  command(str) {
    const c = parseCommand(str);
    if (!c) return;
    if (c.op === "sidechat") { this.sidechat(); return; }
    if (c.op === "termdown") { this.termDown(); return; }
    if (c.op === "close" && isSc(c.id)) { this.queue.push({ kind: "scclose", id: c.id, space: this.space }); return; }
    this.queue.push({ kind: c.op, id: c.id, side: c.side, space: this.space });
  }

  // ---- Side chat ----
  spaceMachine(space) {
    return this.host.spaces().find((s) => s?.id === space)?.machine ?? null;
  }

  recordsHere() {
    return Object.entries(this.sc.items).filter(([, r]) => r.space === this.space).map(([id]) => id);
  }

  // × 로 끝내는 중: 큐에 scclose 가 있거나 지금 돌고 있거나 kill 을 보낸 지 CLOSE_HOLD_MS 안.
  isClosing(id) {
    if (this.cur?.kind === "scclose" && this.cur.id === id) return true;
    if (this.queue.some((j) => j.kind === "scclose" && j.id === id)) return true;
    const at = this.closing[id];
    return at !== undefined && this.host.now() - at < CLOSE_HOLD_MS;
  }

  persistSc() {
    this.host.storage.set(SC_STORE, saveSc(this.sc));
    this.publishSc();
  }

  publishSc() {
    const want = scMapOf(this.sc);
    if (JSON.stringify(this.host.getShared(SC_KEY) ?? null) !== JSON.stringify(want)) this.host.setShared(SC_KEY, want);
  }

  // 새 Side chat · 이미 있으면 그리로. spawn 은 큐 밖(ssh 왕복이 큐를 막지 않게) — 붙이기(layout.set)만 큐 작업.
  sidechat() {
    const space = this.space;
    if (!space) return;
    // 닫는 중인 기록은 «없는 것» 으로 본다: 보이거나 focus 하지 않고, 끝날 때까지 이 공간에 새로 만들지도 않는다.
    const here = this.recordsHere();
    const live = here.filter((id) => !this.isClosing(id));
    // 지금 focus 가 이 공간 Side chat 이면 → 원래 에이전트 칸으로 돌아감(⌘; 왕복).
    if (live.some((id) => this.backToAgent(id, space))) return;
    const mine = live[0];
    if (here.length > live.length && !mine) return;
    if (mine) { this.queue.push({ kind: "open", id: mine, space, focus: this.sc.items[mine].terminal }); return; }
    if (this.spawning) return;
    // 붙일 오른쪽 패널이 없으면 spawn 하기 전에 알리고 끝낸다(만들었다가 죽이는 일을 피함).
    if (!snapshot(this.root, this.opts, this.closed).right.exists) {
      this.host.notify({ title: "Side chat", body: "오른쪽 패널이 없어 Side chat 을 열 수 없음", level: "error" });
      return;
    }
    if (Object.keys(this.sc.items).length >= MAX_SC) {
      this.host.notify({ title: "Side chat", body: "Side chat 은 최대 2개", level: "warning" });
      return;
    }
    // 작업 폴더를 모르면 열지 않는다(hc 기본 폴더로 열리면 읽기 범위가 엉뚱해짐). 기록 · spawning · hc run 모두 만들기 전에 끝낸다.
    // 단축키(⌘;)는 tick 전에 명령이 오므로 focus 를 지금 다시 읽는다. 대상은 한 번만 읽어 아래 모든 곳에 같은 객체를 쓴다.
    // (focus 가 다른 공간이면 그 공간 칸으로 기록되어 이 공간 lastAgent 는 그대로)
    this.noteFocus();
    const target = this.lastAgent[space] ?? null;
    if (!target || !usableCwd(target.cwd)) { this.host.notify(NO_CWD_NOTE); return; }
    let n = 1;
    const taken = new Set([...this.abandoned.values()].map((a) => a.id));
    while (n < 100 && (taken.has(`sc-${n}`) || this.sc.items[`sc-${n}`] || findNode(this.root, `sc-${n}`))) n++;
    if (n >= 100) { this.host.notify({ title: "Side chat", body: "쓸 수 있는 id 가 없음", level: "error" }); return; }
    const id = `sc-${n}`;
    const machine = target?.machine ?? this.spaceMachine(space);
    const cwd = usableCwd(target?.cwd) ? target.cwd : null;
    const token = ++this.seq;
    const sp = { id, token, space, machine, cwd, of: target ? { pane: target.pane, terminal: target.terminal } : null, until: this.host.now() + SPAWN_MS, stage: "run", lookupUntil: 0, session: null };
    this.spawning = sp;
    // 그 칸이 claude 일 때만 대화 번호를 찾는다(spawn 사슬 안 · 큐 밖). 아니면 바로 빈 대화.
    if (target && this.host.panes().find((p) => p?.pane === target.pane)?.program?.key === "claude") {
      sp.stage = "lookup";
      sp.lookupUntil = this.host.now() + LOOKUP_MS;
      this.host.track(this.findSession(target, machine), (r) => {
        if (this.spawning?.token === token && this.spawning.stage === "lookup") this.launch(this.spawning, isUuid(r) ? r : null);
      });
      return;
    }
    this.launch(sp, null);
  }

  // hc run 으로 Side chat claude 를 띄운다. sid 가 있으면 그 대화를 fork 해서 이어 받음.
  launch(sp, sid) {
    // 방어: 작업 폴더를 모르면 hc run 을 부르지 않는다.
    if (!usableCwd(sp.cwd)) {
      if (this.spawning === sp) this.spawning = null;
      this.host.notify(NO_CWD_NOTE);
      return;
    }
    sp.stage = "run";
    sp.session = sid;
    const args = ["run", "--json", "--bg", "--no-parent", "--no-notify"];
    if (sp.machine && !sp.machine.startsWith("-")) args.push("--on", sp.machine);
    if (sp.cwd) args.push("--cwd", sp.cwd);
    // [경고] sid 는 UUID 정규식 통과값만 · argv 배열 원소로만 간다(셸 문자열 금지).
    // 재개는 기록된 시스템 프롬프트를 그대로 써서 Side chat 안내가 안 붙음 → snapshot off 로 다시 그림 · 대신 첫 요청 캐시 못 씀 · 이 플래그 없는 옛 claude 는 시작 실패.
    args.push("--label", `herdr-kit.sc=${sp.id}`, "--", ...(sid && isUuid(sid) ? [...SC_ARGV, "--resume", sid, "--fork-session", "--system-prompt-snapshot", "off"] : SC_ARGV));
    // [주의] 원격 hc run 은 ssh 왕복이고 hc() 에는 타임아웃이 없다 — 영영 안 돌아올 수 있다. SPAWN_MS 뒤 포기하고 늦게 돌아오면 그 터미널만 kill.
    this.host.track(this.host.hc(args), (r) => this.onSpawned(sp.token, r));
  }

  // 그 칸 claude 의 대화 번호: ① 터미널 라벨 claude.session ② hc get → foreground.pid → ~/.claude/sessions/<pid>.json. 못 찾으면 null(빈 대화). 던지지 않는다.
  // [주의] hc() 는 타임아웃이 없다 — 늦으면 tick 의 LOOKUP_MS 가 빈 대화로 진행시키고 이 결과는 버려진다. exec 는 timeout 5000.
  // 한계: 다른 CLAUDE_CONFIG_DIR 을 쓰는 claude 는 ~/.claude/sessions 에 없어 못 찾음.
  async findSession(target, machine) {
    const h = this.host;
    try {
      const label = h.terminals().find((t) => t?.address === target.terminal)?.labels?.["claude.session"];
      if (isUuid(label)) return label;
      if (typeof target.terminal !== "string" || !ADDR_RE.test(target.terminal)) return null;
      const r = await h.hc(["get", target.terminal, "--json"]);
      if (!r || r.code !== 0) return null;
      const pid = JSON.parse(r.stdout)?.foreground?.pid;
      if (!Number.isSafeInteger(pid) || pid <= 0) return null;
      let text = null;
      if (machine) {
        // 원격: exec 는 그 상자 home 에서 돈다. 인자는 배열 원소.
        const e = await h.exec("cat", [`.claude/sessions/${pid}.json`], { on: machine, timeout: 5000 });
        if (e?.code === 0) text = e.stdout;
      } else {
        const home = h.home();
        if (typeof home === "string" && home) text = await h.readTextFile(`${home}/.claude/sessions/${pid}.json`);
      }
      if (typeof text !== "string") return null;
      const j = JSON.parse(text);
      return j?.pid === pid && isUuid(j.sessionId) ? j.sessionId : null;
    } catch {
      return null;
    }
  }

  // 지금 focus 가 이 Side chat 이면 원래 에이전트 칸으로(없으면 마지막 에이전트 칸 · 둘 다 없으면 아무것도 안 함) → true. 아니면 false.
  backToAgent(id, space) {
    const rec = this.sc.items[id];
    const f = this.host.focused();
    if (!rec || !f || f.terminal !== rec.terminal) return false;
    const cands = [rec.of?.pane, this.lastAgent[space]?.pane].filter((p) => typeof p === "string" && p);
    const live = this.host.panes();
    const pane = Array.isArray(live) && live.length ? cands.find((p) => live.some((x) => x?.pane === p)) : cands[0];
    if (pane) this.host.run("pane.focus", { pane });
    return true;
  }

  // ⌘J: 아래에 새 터미널. 블록(레이아웃 터미널 · Side chat)에 focus 면 terminal.open down 이 실패하므로 마지막 에이전트 칸을 나눈다.
  termDown() {
    const f = this.host.focused();
    if (f?.pane) { this.host.run("terminal.open", { place: "down" }); return; }
    const pane = this.space ? this.lastAgent[this.space]?.pane : null;
    if (pane) this.host.run("pane.split", { direction: "down", pane });
  }

  // hc run 결과 도착. 포기한 spawn 이면 그 터미널 하나만 kill · 기록 안 함.
  onSpawned(token, r) {
    const late = this.abandoned.get(token);
    const address = this.parseAddress(r, late ? late.machine : this.spawning?.machine);
    if (late) {
      this.abandoned.delete(token);
      // [경고] 비가역 — 포기한 spawn 이 만든 터미널(방금 받은 주소 하나)만 끝낸다. 기록·블록 없음.
      if (address) this.host.run("terminal.kill", { terminal: address });
      return;
    }
    const sp = this.spawning;
    if (!sp || sp.token !== token) return;
    this.spawning = null;
    if (!address) {
      const why = firstLine(r?.stderr) || (r?.code ? `종료 코드 ${r.code}` : "주소를 못 읽음");
      this.host.notify({ title: "Side chat", body: `Side chat 을 못 열었음: ${why}`, level: "error" });
      return;
    }
    // 기록 · shared 를 붙이기보다 먼저 — 아니면 새 블록이 away 로 읽혀 normalize 가 자리를 뜬다.
    this.sc.items[sp.id] = { space: sp.space, machine: sp.machine, terminal: address, of: sp.of, session: sp.session, t: this.host.now() };
    this.persistSc();
    this.host.notify({ title: "Side chat", body: sp.session ? "Side chat — 지금 대화를 이어 받음" : "Side chat — 빈 대화(대화 번호를 못 찾음)", level: "info" });
    this.queue.push({ kind: "scattach", id: sp.id, terminal: address, space: sp.space });
  }

  parseAddress(r, machine) {
    if (!r || r.code !== 0) return null;
    let v;
    try { v = JSON.parse(r.stdout); } catch { return null; }
    let a = typeof v?.address === "string" ? v.address : "";
    if (a && machine && !a.includes("/")) a = `${machine}/${a}`;
    return ADDR_RE.test(a) ? a : null;
  }

  removeRecord(id) {
    if (!this.sc.items[id]) return;
    delete this.sc.items[id];
    delete this.absent[id];
    delete this.reattachAt[id];
    delete this.missingSince[id];
    delete this.lostSince[id];
    delete this.closing[id];
    this.persistSc();
  }

  noteFocus() {
    const f = this.host.focused();
    if (!f?.space || !f.pane || !f.terminal) return;
    if (Object.values(this.sc.items).some((r) => r.terminal === f.terminal)) return;
    const machine = this.spaceMachine(f.space) ?? (f.terminal.includes("/") ? f.terminal.split("/")[0] : null);
    this.lastAgent[f.space] = { pane: f.pane, terminal: f.terminal, cwd: f.cwd ?? null, machine };
  }

  // 이 컴퓨터(name null)도 loading · unavailable 일 수 있다. machines() 에 항목이 없으면 ready 아님 → 손대지 않음.
  machineReady(name) {
    const ms = this.host.machines();
    return Array.isArray(ms) && ms.some((m) => (m?.name ?? null) === (name ?? null) && m?.layout === "ready");
  }

  // kill 직전 확인: 기록 주소의 터미널이 라벨 herdr-kit.sc=<id> 를 달고 있어야 한다 → "ok" | "missing" | "mismatch".
  scVerdict(id, rec) {
    const terms = this.host.terminals();
    const t = Array.isArray(terms) ? terms.find((x) => x?.address === rec.terminal) : null;
    if (!t) return "missing";
    return t.labels?.["herdr-kit.sc"] === id ? "ok" : "mismatch";
  }

  // 그 상자(원격 machine / 이 컴퓨터 null)의 터미널이 목록에 하나라도 있나 — 없으면 그 상자 목록이 아직 안 온 것(터미널 «없음» 으로 못 읽음).
  machineHasTerms(machine) {
    const terms = this.host.terminals();
    if (!Array.isArray(terms)) return false;
    return terms.some((t) => typeof t?.address === "string" && (machine ? t.address.startsWith(`${machine}/`) : !t.address.includes("/")));
  }

  // 매 tick: 기록 터미널이 «그 상자 목록은 있는데 거기만 없음» 인 시각을 잰다. 보이면 · 목록이 없으면 · 상자가 ready 아니면 지운다.
  // 기록 상자(원격)가 machines() 에서 통째로 사라진 시각도 잰다(machines() 가 비어 있으면 못 믿으니 안 잰다).
  trackMissing() {
    const now = this.host.now();
    const terms = this.host.terminals();
    const ms = this.host.machines();
    for (const [id, rec] of Object.entries(this.sc.items)) {
      const seen = Array.isArray(terms) && terms.some((x) => x?.address === rec.terminal);
      if (seen || !this.machineReady(rec.machine) || !this.machineHasTerms(rec.machine)) delete this.missingSince[id];
      else this.missingSince[id] ??= now;
      const unlisted = Boolean(rec.machine) && Array.isArray(ms) && ms.length > 0 && !ms.some((m) => m?.name === rec.machine);
      if (unlisted) this.lostSince[id] ??= now;
      else delete this.lostSince[id];
    }
    for (const k of Object.keys(this.missingSince)) if (!this.sc.items[k]) delete this.missingSince[k];
    for (const k of Object.keys(this.lostSince)) if (!this.sc.items[k]) delete this.lostSince[k];
    for (const k of Object.keys(this.closing)) if (!this.sc.items[k]) delete this.closing[k];
  }

  // scVerdict 에 «목록에 없음» 시간을 더한다 → "ok" | "mismatch" | "dead"(ABSENT_MS 넘게 없음) | "pending"(아직 모름).
  scState(id, rec) {
    const v = this.scVerdict(id, rec);
    if (v !== "missing") return v;
    const since = this.missingSince[id];
    return since !== undefined && this.host.now() - since >= ABSENT_MS ? "dead" : "pending";
  }

  noteMismatch() {
    this.host.notify({ title: "Side chat", body: "Side chat 기록이 맞지 않아 끝내지 않음", level: "warning" });
  }

  // 매 tick(바쁜 때도): 기록 공간이 spaces() 에서 사라져 보이는지 판정 · 돌아오면 타이머를 지운다. 가드(spaces 비어 있음 · 상자 ready 아님)에 걸리면 지운다.
  trackGone() {
    const entries = Object.entries(this.sc.items);
    const spaces = this.host.spaces();
    if (!entries.length || !Array.isArray(spaces) || !spaces.length) { this.goneSince = {}; return; }
    const now = this.host.now();
    for (const [id, rec] of entries) {
      if (spaces.some((s) => s?.id === rec.space) || !this.machineReady(rec.machine)) delete this.goneSince[id];
      else this.goneSince[id] ??= now;
    }
    for (const id of Object.keys(this.goneSince)) if (!this.sc.items[id]) delete this.goneSince[id];
  }

  // 공간이 닫힌 Side chat 끝내기(한가할 때만). 3초 연속 부재(trackGone) + 라벨 확인("ok") 뒤에만 kill.
  // 터미널이 목록에 없는 것은 «이미 끝남» 이 ABSENT_MS 넘게 이어진 뒤에야 믿는다(그 전엔 아무것도 안 하고 기록 유지).
  reconcileGone() {
    const now = this.host.now();
    let wake;
    for (const [id, since] of Object.entries(this.goneSince)) {
      const rec = this.sc.items[id];
      if (!rec || this.isClosing(id)) continue;
      if (now - since < GONE_MS) { wake = Math.min(wake ?? Infinity, since + GONE_MS - now); continue; }
      const v = this.scState(id, rec);
      if (v === "pending") {
        const m = this.missingSince[id];
        if (m !== undefined) wake = Math.min(wake ?? Infinity, Math.max(0, m + ABSENT_MS - now));
        continue;
      }
      // [경고] 비가역 kill — 기록 + 라벨 herdr-kit.sc=<id> 가 맞는("ok") Side chat 한정, 공간이 3초 이상 사라진 경우. 목록에 없음(dead) · 라벨 불일치는 kill 안 함.
      if (v === "ok") this.host.run("terminal.kill", { terminal: rec.terminal });
      this.removeRecord(id);
      delete this.goneSince[id];
      this.orphans.set(id, now + (v === "ok" ? ORPHAN_MS : 0));
      if (v === "mismatch") this.noteMismatch();
      else if (v === "dead") this.host.notify({ title: "Side chat", body: "공간이 닫혔고 Side chat 은 이미 끝나 있어 기록만 정리함", level: "info" });
      else this.host.notify({ title: "Side chat", body: "공간이 닫혀 Side chat 을 끝냄", level: "info" });
      return undefined; // 한 tick 한 동작
    }
    return wake;
  }

  // 기록 상자가 machines() 에서 ABSENT_MS 넘게 통째로 사라짐(hc machine rm) → 닿을 수 없으니 kill 없이 기록 · 블록만 정리(칸을 돌려줌). 알림은 한 번.
  reconcileLost() {
    const now = this.host.now();
    let wake;
    for (const [id, since] of Object.entries(this.lostSince)) {
      const rec = this.sc.items[id];
      if (!rec) continue;
      if (now - since < ABSENT_MS) { wake = Math.min(wake ?? Infinity, since + ABSENT_MS - now); continue; }
      this.removeRecord(id);
      this.orphans.set(id, now);
      this.host.notify({ title: "Side chat", body: "상자가 목록에서 사라져 Side chat 기록을 정리함(끝내지는 못함)", level: "warning" });
      return undefined;
    }
    return wake;
  }

  // kill 뒤에도 남은 블록(기록 없음)을 레이아웃에서 뺀다. Herdr 가 이미 지웠으면 아무 일 없음.
  sweepOrphans() {
    const now = this.host.now();
    let wake;
    for (const [id, at] of this.orphans) {
      if (now < at) { wake = Math.min(wake ?? Infinity, at - now); continue; }
      this.orphans.delete(id);
      if (!this.sc.items[id] && findNode(this.root, id)) this.queue.push({ kind: "scdrop", id });
    }
    return wake;
  }

  // 한가할 때 대조. 3중 가드 뒤 한 tick 한 동작. kill 은 여기서 절대 하지 않는다.
  reconcile(snap) {
    const entries = Object.entries(this.sc.items);
    if (!entries.length) return undefined;
    if (!snap.right?.exists || !(snap.right.children.length || snap.bottom?.children?.length)) return undefined;
    const terms = this.host.terminals();
    if (!Array.isArray(terms) || !terms.length) return undefined;
    const now = this.host.now();
    let wake;
    for (const [id, rec] of entries) {
      if (snap.right.children.includes(id) || snap.bottom?.children?.includes(id)) { delete this.absent[id]; continue; }
      if (!this.machineReady(rec.machine)) continue;
      const since = (this.absent[id] ??= now);
      if (now - since < ABSENT_MS) { wake = Math.min(wake ?? Infinity, since + ABSENT_MS - now); continue; }
      if (!termAlive(terms.find((t) => t?.address === rec.terminal))) {
        this.removeRecord(id);
        this.host.notify({ title: "Side chat 끝남", body: "대화가 끝나 탭을 정리함", level: "info" });
        return undefined;
      }
      if (this.isClosing(id)) continue; // 닫는 중에 kill 이 늦게 닿는 것 — 다시 붙이지 않음(끝난 터미널은 위에서 이미 정리)
      if (now < (this.reattachAt[id] ?? 0)) { wake = Math.min(wake ?? Infinity, this.reattachAt[id] - now); continue; }
      this.reattachAt[id] = now + REATTACH_MS;
      // quiet: 대조가 다시 붙일 때는 블록만 더한다(select · 보이기 · focus 없음) — 설치기 지우기 중 되살려 보이는 일 방지.
      this.queue.push({ kind: "scattach", id, terminal: rec.terminal, space: rec.space, quiet: true });
      return undefined;
    }
    return wake;
  }

  // render · 폴링 타이머에서 부름 → {repoll, on}
  tick(root, spaceId, { panels } = {}) {
    this.root = root;
    this.opts = { panels, hideFiles: this.hideFiles, sc: scMapOf(this.sc), space: spaceId || this.space };
    this.closed = validClosed(this.host.getShared(CLOSED_KEY));
    this.noteFocus();
    // 대화 번호 찾기가 늦으면 빈 대화로 진행(찾기 결과는 나중에 와도 버림).
    // 기한(until)을 먼저 본다: 찾는 중(hc run 아직 안 띄움)에 넘었으면 spawn 없이 포기 — kill 할 것이 없다.
    if (this.spawning && this.host.now() >= this.spawning.until) {
      if (this.spawning.stage !== "lookup") this.abandoned.set(this.spawning.token, { id: this.spawning.id, machine: this.spawning.machine });
      this.spawning = null;
      this.host.notify({ title: "Side chat", body: "Side chat 시작이 20초 넘게 걸려 포기함", level: "warning" });
    } else if (this.spawning?.stage === "lookup" && this.host.now() >= this.spawning.lookupUntil) this.launch(this.spawning, null);
    this.trackGone();
    this.trackMissing();
    const snap = snapshot(root, this.opts, this.closed);
    const key = JSON.stringify(snap);
    if (this.quarantine) {
      if (this.quarantine.key !== key) this.quarantine = { key, until: this.host.now() + MOVE_MS };
      else if (this.host.now() >= this.quarantine.until) this.quarantine = null;
    }
    for (const k of Object.keys(this.stuck)) if (this.stuck[k].key !== key) delete this.stuck[k];

    if (spaceId && spaceId !== this.space) {
      this.space = spaceId;
      this.queue = this.queue.filter((j) => j.kind === "move" || j.kind === "scattach" || j.kind === "scclose" || j.kind === "scdrop" || j.space === spaceId);
      this.enqueueRestore(spaceId, key);
    }

    if (this.cur) {
      if (matches(snap, this.cur.expect)) this.finish(false, key);
      else if (this.host.now() >= this.cur.until) this.finish(true, key);
    }
    this.pump();

    // 한가할 때만 기록 · 정리: cur 없음 · 큐 비음 · 공간 확정.
    let wake;
    if (!this.cur && !this.queue.length && this.space) {
      const idle = snapshot(root, this.opts, this.closed);
      const rec = recordOf(idle);
      if (JSON.stringify(rec) !== JSON.stringify(this.state.spaces[this.space])) {
        this.state.spaces[this.space] = rec;
        this.host.storage.set("panels.v2", saveState(this.state));
      }
      const np = planNormalize(idle);
      const stuck = this.stuck.normalize;
      if (np.ops.length && !(stuck && stuck.key === JSON.stringify(idle))) {
        this.queue.push({ kind: "normalize" });
        this.pump();
      }
      if (!this.cur && !this.queue.length) {
        const w = [this.reconcileGone(), this.reconcileLost(), this.sweepOrphans()];
        if (!this.queue.length) w.push(this.reconcile(idle));
        wake = Math.min(...w.filter((x) => x !== undefined), Infinity);
        if (wake === Infinity) wake = undefined;
        this.pump();
      }
    }

    const fin = snapshot(root, this.opts, this.closed);
    this.publishOwner(fin);
    this.publishSc();
    if (this.spawning) {
      const due = this.spawning.stage === "lookup" ? Math.min(this.spawning.until, this.spawning.lookupUntil) : this.spawning.until;
      wake = Math.min(wake ?? Infinity, Math.max(0, due - this.host.now()));
    }
    return { repoll: Boolean(this.cur || this.queue.length || this.quarantine), on: this.onSet(fin), sc: this.scHere(fin), wake };
  }

  enqueueRestore(space, key) {
    if (this.queue.some((j) => j.kind === "restore" && j.space === space)) return;
    const st = this.stuck.restore;
    if (st && st.space === space && st.key === key) return;
    this.queue.unshift({ kind: "restore", space });
  }

  finish(timedOut, key) {
    const c = this.cur;
    this.cur = null;
    if (!timedOut && c.dropRecord) this.removeRecord(c.dropRecord);
    if (timedOut) {
      if (c.kind === "move") {
        this.queue = this.queue.filter((j) => j.kind !== "move");
        this.quarantine = { key, until: this.host.now() + MOVE_MS };
        this.host.notify({ title: "옮기기 실패", body: "옮기기가 늦어 멈춤 — 다시 한다", level: "error" });
      } else if (c.kind === "scattach") {
        // 전체 트리 set 이라 move 처럼 늦은 set 이 닿을 때까지 기다린다. 다시 붙이기는 대조가 간격을 두고 맡는다.
        this.quarantine = { key, until: this.host.now() + MOVE_MS };
      } else if (c.kind === "restore" || c.kind === "normalize") {
        this.stuck[c.kind] = { space: c.space, key };
      }
    } else if (c.focus && this.space === c.space) {
      this.host.run("pane.focus", { terminal: c.focus });
    }
    if (this.space && c.space !== this.space) this.enqueueRestore(this.space, key);
  }

  // 한 번에 하나: cur 가 비었을 때만 다음 일을 시작 → 한 tick 에 set 두 번 없음.
  pump() {
    while (!this.cur && this.queue.length) {
      const i = this.quarantine ? this.queue.findIndex((j) => j.kind !== "move" && j.kind !== "scattach" && j.kind !== "scdrop") : 0;
      if (i < 0) break;
      this.start(this.queue.splice(i, 1)[0]);
    }
  }

  commitClosed(next) {
    if (JSON.stringify(next) === JSON.stringify(this.closed)) return;
    this.closed = next;
    this.host.setShared(CLOSED_KEY, next);
  }

  start(job) {
    const root = this.root, opts = this.opts;
    const snap = snapshot(root, opts, this.closed);
    let plan = null;
    switch (job.kind) {
      case "restore":
        plan = planRestore(snap, this.state.spaces[job.space]);
        break;
      case "normalize":
        plan = planNormalize(snap);
        break;
      case "toggle": plan = planToggle(snap, this.closed, job.id); break;
      case "open": plan = planOpen(snap, this.closed, job.id); break;
      case "close": plan = planClose(snap, this.closed, job.id); break;
      case "scattach": {
        // 실행 직전 트리를 다시 읽어 한 번의 layout.set. 기록 공간 ≠ 지금 공간이면 블록만 더하고 보이게 하지 않는다.
        const rec = this.sc.items[job.id];
        if (!rec || rec.terminal !== job.terminal) return;
        const here = rec.space === this.space && !job.quiet;
        const r = planScAttach(root, job.id, job.terminal, "right", here);
        if (r.error === "exists") return;
        if (r.error) {
          // 붙일 곳이 없음(spawn 도중 패널이 사라진 잔여 경우) = 사용자가 한 번도 못 본 방금 만든 터미널 → 포기한 spawn 과 같게 그 주소 하나만 kill.
          // 주소는 우리 hc run 이 방금 돌려준 것이라 목록 갱신이 늦어 "missing" 이어도 kill 한다(포기한 spawn 과 같은 신뢰). 다른 라벨("mismatch")만 안 죽인다.
          // [경고] 비가역 kill — 방금 spawn 한 터미널 주소 하나 한정, 라벨이 다르면("mismatch") 안 함. 대조(quiet)로 온 일이면 kill 하지 않고 기록도 남긴다.
          if (job.quiet) return;
          const v = this.scVerdict(job.id, rec);
          if (v !== "mismatch") this.host.run("terminal.kill", { terminal: rec.terminal });
          this.removeRecord(job.id);
          if (v === "mismatch") this.noteMismatch();
          else this.host.notify({ title: "Side chat", body: "오른쪽 패널이 없어 Side chat 을 닫음", level: "error" });
          return;
        }
        plan = { ops: [{ cmd: "layout.set", args: { layout: r.tree } }], expect: r.expect, focus: here ? job.terminal : undefined };
        break;
      }
      case "scclose": {
        // kill 대상은 이 공간 기록에서만 — 기록 없는 id 는 아무것도 안 죽인다.
        const rec = this.sc.items[job.id];
        if (!rec) return;
        const pl = planScClose(snap, job.id);
        if (!snap.right.sc.includes(job.id) && !snap.bottom.sc.includes(job.id)) return;
        if (!this.machineReady(rec.machine)) {
          this.host.notify({ title: "Side chat", body: "상자가 연결되지 않아 지금은 못 끝냄", level: "warning" });
          return;
        }
        const v = this.scState(job.id, rec);
        if (v === "pending") {
          // 터미널 목록에 아직 없음(갱신 지연일 수 있음) → 아무것도 안 하고 기록 유지. 사용자가 잠시 뒤 다시 누른다.
          this.host.notify({ title: "Side chat", body: "Side chat 을 아직 확인하는 중 — 잠시 뒤 다시", level: "warning" });
          return;
        }
        if (v !== "ok") {
          // 이미 끝남(목록에 계속 없음) 이거나 기록과 안 맞음 → kill 없이 기록과 블록만 정리.
          this.removeRecord(job.id);
          if (v === "mismatch") this.noteMismatch();
          this.queue.unshift({ kind: "scdrop", id: job.id });
          return;
        }
        this.closing[job.id] = this.host.now();
        // [경고] 비가역 kill — 기록 주소 + 라벨 herdr-kit.sc=<id> 가 맞을 때만. 기록은 블록이 사라진 뒤(finish)에 지운다 → 시간 넘기면 남겨 다시 시도.
        plan = { ops: pl.ops.map((o) => (o.cmd === "terminal.kill" ? { cmd: o.cmd, args: { terminal: rec.terminal } } : o)), expect: pl.expect, dropRecord: job.id };
        break;
      }
      case "scdrop": {
        // 기록 없는 블록만(끝낸 Side chat 의 잔여). kill 아님 — 레이아웃에서 블록만 뺀다.
        if (this.sc.items[job.id] || !findNode(root, job.id)) return;
        const tree = JSON.parse(JSON.stringify(root));
        const drop = (n) => {
          if (!Array.isArray(n?.children)) return;
          n.children = n.children.filter((c) => c?.id !== job.id);
          if (n.active === job.id) n.active = n.children[0]?.id;
          n.children.forEach(drop);
        };
        drop(tree);
        plan = { ops: [{ cmd: "layout.set", args: { layout: tree } }], expect: (sn) => !SIDE_KEYS_OF(sn).includes(job.id) };
        break;
      }
      case "move": {
        const at = locate(root, job.id);
        if (at && !at.error && at.side === job.side) { plan = planOpen(snap, this.closed, job.id); break; } // 같은 쪽 = 열기
        const r = moveTree(root, job.id, job.side, opts, this.closed);
        if (r.error === "same-side") { plan = planOpen(snap, this.closed, job.id); break; }
        if (r.error) {
          this.host.notify({ title: "옮기기 실패", body: ERRORS[r.error] ?? "옮길 수 없음", level: "error" });
          return;
        }
        plan = { ops: [{ cmd: "layout.set", args: { layout: r.tree } }], closed: r.closed, expect: r.expect };
        break;
      }
      default: return;
    }
    if (plan.closed) this.commitClosed(plan.closed);
    const focus = plan.focus ?? job.focus;
    if (!plan.ops.length) {
      if (focus && job.space === this.space) this.host.run("pane.focus", { terminal: focus });
      return;
    }
    // [주의] terminal.kill 은 Herdr 가 블록을 지울 때까지(expect) 기다린다 — 그 사이 다른 set 은 큐에서 대기.
    for (const op of plan.ops) this.host.run(op.cmd, op.args);
    const slow = job.kind === "move" || job.kind === "scattach" || job.kind === "scdrop" || job.kind === "scclose";
    this.cur = {
      kind: job.kind, space: this.space, expect: plan.expect,
      until: this.host.now() + (slow ? MOVE_MS : OTHER_MS),
      id: job.id, side: job.side, focus, dropRecord: plan.dropRecord,
    };
  }

  beat() {
    this.ownerTime = this.host.now();
    this.publishOwner(snapshot(this.root, this.opts, this.closed));
  }

  publishOwner(snap) {
    const want = { v: 2, hideFiles: this.hideFiles, bottom: Boolean(snap.bottom?.exists), t: this.ownerTime };
    if (!sameOwner(this.host.getShared(OWNER_KEY), want)) this.host.setShared(OWNER_KEY, want);
  }

  // 위쪽 바 Side chat 단추 상태: 이 공간 첫 기록 · 닫는 중인가 · 어느 쪽이든 보이는 스택의 active 자식인가. 기록이 없으면 null.
  scHere(snap) {
    const id = this.recordsHere()[0];
    if (!id) return null;
    const active = Object.keys(SIDES).some((side) => {
      const s = snap[side];
      return Boolean(s?.exists && s.shown && s.active === id && s.children.includes(id));
    });
    return { id, active, closing: this.isClosing(id) };
  }

  // 단추 켜짐 = 어느 쪽이든 보임 && active 이고 닫히지 않은 도구.
  onSet(snap) {
    const on = new Set();
    for (const id of TOOLS) {
      if (this.closed.includes(id) || !eligible(id, this.opts)) continue;
      for (const side of Object.keys(SIDES)) {
        const s = snap[side];
        if (s?.exists && s.shown && s.active === id && s.children.includes(id)) on.add(id);
      }
    }
    return on;
  }
}
