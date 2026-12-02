// herdr-kit auto-tabs 2 — 위쪽 바(앱 기본 tabs 0.1.18 바탕, Apache-2.0) + 옆 패널 소유자
import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, setShared, layout, settings, nextCommand, notify, hc, terminals, focused, machines, exec, readTextFile, home } from "herdr";
import config from "./config.js";
import { syncNames } from "./names.js";
import { Owner, POLL_MS, OWNER_BEAT_MS } from "./owner.js";
import { eligible } from "./panels.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.polling = false;
    this.on = new Set();
    if (config.names) cx.timer.every(3000, () => syncNames());
    // [주의] init 의 cx 만 await 을 건너 쓸 수 있다(render · 이벤트의 cx 는 호출이 끝나면 못 씀) → 보관해 spawn 에 쓴다.
    this.acx = cx;
    this.owner = new Owner({
      run, notify, now: () => Date.now(),
      hc, terminals, focused, spaces, machines, exec, readTextFile, home, panes,
      // hc run 은 ssh 왕복이라 길 수 있다 — 큐 밖에서 기다렸다가 결과를 소유자에 넘기고 다시 그린다.
      track: (promise, cb) => { this.acx.spawn(async (cx) => {
        let r;
        try { r = await promise; } catch (e) { r = { code: -1, stdout: "", stderr: String(e?.message ?? e) }; }
        cb(r);
        cx.notify();
      }); },
      storage: { get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v) },
      setShared, getShared: shared,
      hideFiles: Boolean(config.hideFiles),
    });
    // [주의] setShared 는 모든 mod 를 다시 그리고 20초마다 값을 저장한다.
    cx.timer.every(OWNER_BEAT_MS, (cx) => { this.owner.beat(); cx.notify(); });
    // Keys and buttons send commands: "cmd-g": "auto-tabs.graph" in keys.json.
    cx.spawn(async (cx) => { for (;;) { this.owner.command(await nextCommand()); cx.notify(); } });
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  render(cx) {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(280).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;

    // 옆 패널은 소유자(owner.js)가 맡는다: 기억 · 복원 · 단추 · 옮기기 · 닫기.
    const panels = shared("workspace.panels");
    const res = this.owner.tick(root, space?.id, { panels });
    this.on = res.on;
    // 소유자가 정한 시각(spawn 포기 · 대조 지연)에 한 번 더 그린다.
    if (res.wake !== undefined && !this.waking) {
      this.waking = true;
      cx.timer.after(Math.max(res.wake, 0) + 20, (cx) => { this.waking = false; cx.notify(); });
    }
    if (res.repoll && !this.polling) {
      this.polling = true;
      cx.timer.after(POLL_MS, (cx) => { this.polling = false; cx.notify(); });
    }
    const opts = { panels, hideFiles: Boolean(config.hideFiles) };
    const panelButton = (id, label, icon) => {
      const on = this.on.has(id);
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => { this.owner.command(`toggle:${id}`); cx.notify(); }).child(svg(icon).size(14)).child(label);
    };
    // Side chat 단추: 클릭 = ⌘; 와 같음. 이 공간 Side chat 이 보이면 켜짐 + ×(끝내기, 닫는 중이면 숨김).
    const sc = res.sc;
    const scOn = Boolean(sc?.active);
    const scButton = () => h_flex().id("panel-sidechat").h(26).px(8).gap(5).flex_none().items_center().rounded(6)
      .text_size(12).bg(scOn ? t.selected : t.chrome).text_color(scOn ? t.foreground : t.muted)
      .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
      .on_click((_e, cx) => { this.owner.command("sidechat"); cx.notify(); }).child(svg("mods/auto-tabs/chat.svg").size(14)).child("Side chat")
      .when(scOn && !sc.closing, el => el.child(div().id("panel-sidechat-close").text_color(t.dim).on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); this.owner.command(`close:${sc.id}`); cx.notify(); }).child(svg("mods/pane/close.svg").size(12))));
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(shown.map(item)))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .when(eligible("files", opts), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .child(panelButton("files-plus", "Files+", "mods/files-plus/folder.svg"))
      .when(eligible("changes", opts), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .child(panelButton("graph", "Git", "mods/git-graph/icons/graph.svg"))
      .child(scButton())
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/auto-tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/auto-tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/auto-tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
