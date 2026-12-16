/// <reference path="whatcode.d.ts" />
// Plugin Test: uses every permission that WhatCode offers and reports what worked.
//
// The plugin is a set of small tests. Each one asks for something the API can do and writes what came of it into
// `state.results`: passed, denied (the permission is off, which is a fine answer), waiting (it needs you to do
// something, such as open a file) or failed. The panel, the report screen, the status item and the key row buttons
// all show the same numbers. Nothing here changes your files or settings unless you run a command that says it does.
//
// Read this file next to plugin.json: every permission there is used below, and the comments say where.

"use strict";

const PERMISSIONS = [
  "ui.commands", "ui.panels", "ui.webview", "ui.keys", "ui.status", "ui.theme",
  "editor.read", "editor.edit", "editor.events", "editor.intercept", "app.override",
  "settings.read", "settings.write", "fs.read", "fs.write", "terminal.run", "net.fetch",
  "config.snippets", "config.tasks", "config.lsp",
];

const EVENTS = [
  "file.opened", "file.closed", "file.activated", "file.saved", "file.renamed", "text.changed", "cursor.moved",
  "selection.changed", "view.scrolled", "editor.focused", "editor.blurred", "folds.changed", "bookmarks.changed",
  "breakpoints.changed",
];

const ICONS = [
  "previous", "next", "close", "settings", "replace", "replace_all", "up", "down", "tab", "find", "undo", "redo", "save",
  "move_up", "move_down", "copy_down", "delete_line", "match", "expand", "wrap_tag", "menu", "files", "folder", "file",
  "code", "terminal", "run", "git", "commands", "plugins", "plus", "view_detailed", "view_compact", "view_grid", "hidden",
  "sort_name", "sort_size", "sort_date", "sort_desc",
];

const TONES = ["default", "muted", "accent", "danger", "success"];
const TEXT_STYLES = ["title", "heading", "body", "caption", "code"];

const MARK = { pass: "\u2713", fail: "\u2717", denied: "\u2013", wait: "\u2026", info: "\u2022" };
const TONE = { pass: "success", fail: "danger", denied: "muted", wait: "accent", info: "muted" };

/** What the plugin knows right now. Counters are kept in storage so that they survive a restart. */
const state = {
  /** "permission|test name" -> { perm, name, status, detail } */
  results: {},
  counts: { events: {}, saves: 0, edits: 0, commands: 0, pageMessages: 0, actions: 0 },
  last: { save: "", edit: "", command: "", action: "", run: "" },
  subscribed: {},
  hooked: {},
  armed: null,
  runs: 0,
  running: false,
  widgets: { name: "", notes: "", flag: false, color: "orchid", echo: "Nothing yet.", progress: 0.35 },
  page: { open: false, pings: 0 },
};

let settings = { greeting: "Hello", runOnStartup: true, showStatus: true, showKeys: true, refreshSeconds: 0, verbosity: "normal" };
let drawTimer = null;
let refreshTimer = null;
let disarmTimer = null;

// ---------------------------------------------------------------- small helpers

function say(level, ...args) {
  const quiet = settings.verbosity === "quiet";
  const chatty = settings.verbosity === "chatty";
  if (level === "debug" && !chatty) return;
  if (level === "info" && quiet) return;
  whatcode.log[level](...args);
}

function has(permission) {
  return whatcode.permissions.has(permission);
}

function record(perm, name, status, detail) {
  state.results[perm + "|" + name] = { perm, name, status, detail: String(detail === undefined ? "" : detail) };
}

/**
 * Makes one call and records what came of it. A call that comes back `permission_denied` is not a failure of the
 * plugin: the permission is off, which is what the person asked for.
 */
async function probe(perm, name, call, describe) {
  let r;
  try {
    r = await call();
  } catch (e) {
    record(perm, name, "fail", "threw: " + e);
    return null;
  }
  if (r && r.ok) {
    let detail = "ok";
    try {
      if (describe) detail = describe(r.value);
    } catch (e) {
      detail = "ok (could not describe: " + e + ")";
    }
    record(perm, name, "pass", detail);
    return r;
  }
  const err = r && r.error ? r.error : { code: "internal", message: "no answer" };
  if (err.code === "permission_denied") record(perm, name, "denied", "off: " + err.message);
  else if (err.code === "unavailable") record(perm, name, "wait", err.message);
  else record(perm, name, "fail", err.code + ": " + err.message);
  return r;
}

/** Records a call that should be turned away: it passes when the app refuses it with one of [codes]. */
async function expectRefusal(perm, name, call, codes) {
  let r;
  try {
    r = await call();
  } catch (e) {
    record(perm, name, "fail", "threw: " + e);
    return;
  }
  if (r && !r.ok) {
    if (r.error.code === "permission_denied") record(perm, name, "denied", "off: " + r.error.message);
    else if (codes.indexOf(r.error.code) >= 0) record(perm, name, "pass", "refused as it should be (" + r.error.code + ")");
    else record(perm, name, "fail", "refused with " + r.error.code + ", not " + codes.join(" or "));
  } else {
    record(perm, name, "fail", "it was not refused");
  }
}

function tally() {
  const t = { pass: 0, fail: 0, denied: 0, wait: 0, info: 0 };
  for (const key in state.results) t[state.results[key].status]++;
  t.total = t.pass + t.fail + t.denied + t.wait;
  return t;
}

function summaryLine(t) {
  const parts = [t.pass + " passed"];
  if (t.fail) parts.push(t.fail + " failed");
  if (t.wait) parts.push(t.wait + " waiting");
  if (t.denied) parts.push(t.denied + " off");
  return parts.join(" \u00b7 ");
}

function sum(object) {
  let n = 0;
  for (const k in object) n += object[k];
  return n;
}

function clip(text, max) {
  const s = String(text);
  return s.length > max ? s.slice(0, max - 1) + "\u2026" : s;
}

// ---------------------------------------------------------------- persistence

async function loadCounts() {
  const r = await whatcode.storage.get("counts");
  const saved = r.ok ? r.value : null;
  if (saved && typeof saved === "object" && !Array.isArray(saved)) {
    state.counts.saves = Number(saved.saves) || 0;
    state.counts.edits = Number(saved.edits) || 0;
    state.counts.commands = Number(saved.commands) || 0;
    state.runs = Number(saved.runs) || 0;
  }
}

function saveCounts() {
  // Not awaited: a hook has to answer within a moment.
  whatcode.storage.set("counts", {
    saves: state.counts.saves, edits: state.counts.edits, commands: state.counts.commands, runs: state.runs,
  });
}

async function loadSettings() {
  const r = await whatcode.config.all();
  if (r.ok) settings = Object.assign({}, settings, r.value);
}

// ---------------------------------------------------------------- the tests

/** Every permission: is it in force right now? A slack permission can be switched off on the plugin's page. */
function testPermissionState() {
  for (const name of PERMISSIONS) {
    record(name, "in force", has(name) ? "pass" : "denied", has(name) ? "declared and on" : "switched off, or not approved yet");
  }
  record("ui.commands", "permissions.has()", "pass", "answered for " + PERMISSIONS.length + " names");
}

async function testEditorRead() {
  const file = await probe("editor.read", "getActiveFile", () => whatcode.editor.getActiveFile(),
    (f) => f.name + ", " + f.length + " characters, " + f.language + ", version " + f.version + (f.modified ? ", changed" : ""));
  await probe("editor.read", "getText", () => whatcode.editor.getText(), (t) => t.length + " characters of " + t.file.name);
  await probe("editor.read", "getSelection", () => whatcode.editor.getSelection(),
    (s) => "line " + s.line + ", column " + s.column + ", " + (s.end - s.start) + " selected");
  await probe("editor.read", "getOpenFiles", () => whatcode.editor.getOpenFiles(),
    (list) => list.length + " open: " + clip(list.map((f) => f.name).join(", "), 60));
  if (file && file.ok) {
    await probe("editor.read", "getText of a named file", () => whatcode.editor.getText({ file: file.value.id }), (t) => t.length + " characters");
  }
  await expectRefusal("editor.read", "getText of a file that is not open", () => whatcode.editor.getText({ file: 2147483000 }), ["unavailable", "invalid_argument"]);
}

async function testEditorEdit() {
  const sel = await whatcode.editor.getSelection();
  if (!sel.ok) {
    record("editor.edit", "setSelection", sel.error.code === "permission_denied" ? "denied" : "wait", "needs an open file: " + sel.error.message);
    record("editor.edit", "edit with an old version", sel.error.code === "permission_denied" ? "denied" : "wait", "needs an open file");
    return;
  }
  // Puts the selection back where it was: the text is not touched.
  await probe("editor.edit", "setSelection", () => whatcode.editor.setSelection(sel.value.start, sel.value.end), () => "selection set back where it was");
  // A version that is not the file's is turned away, so this edit never happens.
  await expectRefusal("editor.edit", "edit with an old version", () => whatcode.editor.edit([{ start: 0, text: "" }], { version: sel.value.version + 1000 }), ["stale", "invalid_argument"]);
  if (!state.results["editor.edit|insert a test line"]) record("editor.edit", "insert a test line", "wait", "run the command Plugin Test: insert a test line");
  if (!state.results["editor.edit|replaceSelection"]) record("editor.edit", "replaceSelection", "wait", "select some text and run Plugin Test: make the selection upper case");
}

/** Events arrive on their own. A test passes when the plugin has been told about the event at least once. */
function testEditorEvents() {
  for (const name of EVENTS) {
    const sub = state.subscribed[name];
    const seen = state.counts.events[name] || 0;
    if (!sub) record("editor.events", name, "wait", "not subscribed yet");
    else if (!sub.ok) record("editor.events", name, sub.denied ? "denied" : "fail", sub.message);
    else if (seen > 0) record("editor.events", name, "pass", "told " + seen + " time" + (seen === 1 ? "" : "s"));
    else record("editor.events", name, "wait", "subscribed; waiting for the first one");
  }
}

function testIntercept() {
  const rows = [
    ["editor.intercept", "file.save hook", "file.save", state.counts.saves, "save a file"],
    ["editor.intercept", "text.edit hook", "text.edit", state.counts.edits, "paste, cut or use replace all"],
    ["app.override", "command.run hook", "command.run", state.counts.commands, "run any command"],
  ];
  for (const [perm, name, hook, n, todo] of rows) {
    const sub = state.hooked[hook];
    if (!sub) record(perm, name, "wait", "not registered yet");
    else if (!sub.ok) record(perm, name, sub.denied ? "denied" : "fail", sub.message);
    else if (n > 0) record(perm, name, "pass", "asked " + n + " time" + (n === 1 ? "" : "s") + ", answered without changing anything");
    else record(perm, name, "wait", "registered; " + todo + " to try it");
  }
  record("app.override", "cancel or redirect", state.armed ? "wait" : (state.results["app.override|cancel or redirect"] || { status: "wait" }).status,
    state.armed ? "armed to " + state.armed + " the next command" : (state.results["app.override|cancel or redirect"] || { detail: "tap Block or Redirect in the panel, then run any command" }).detail);
}

async function testSettings() {
  const all = await probe("settings.read", "list", () => whatcode.settings.list(),
    (v) => Object.keys(v).length + " sections: " + clip(Object.keys(v).join(", "), 50));
  const tab = await probe("settings.read", "get", () => whatcode.settings.get("editor", "tab_width"),
    (v) => "editor.tab_width is " + (v === null ? "at its default" : v));
  await expectRefusal("settings.read", "get an unknown setting", () => whatcode.settings.get("no-such-section", "x"), ["invalid_argument"]);
  if (tab && tab.ok) {
    // The value goes back as it is, so nothing changes. A setting at its default goes back as null.
    await probe("settings.write", "set (the same value back)", () => whatcode.settings.set("editor", "tab_width", tab.value),
      () => "wrote editor.tab_width back unchanged");
  } else if (all && !all.ok) {
    record("settings.write", "set (the same value back)", "denied", "off: needs settings.read to find the value first");
  } else {
    record("settings.write", "set (the same value back)", "wait", "could not read the value to put back");
  }
  await expectRefusal("settings.write", "set a value that does not fit", () => whatcode.settings.set("editor", "tab_width", "banana"), ["invalid_argument"]);
}

async function testUi() {
  await probe("ui.panels", "setPanel", () => showPanel(), () => "the panel in the sidebar is drawn");
  await probe("ui.panels", "setScreen (drawn by the app)", () => showReport(), () => "the report screen is ready");
  await probe("ui.panels", "setScreen (widgets)", () => showWidgets(), () => "the widgets screen is ready");
  if (!state.results["ui.panels|openScreen"]) record("ui.panels", "openScreen", "wait", "open the report or the widgets from the panel");
  await probe("ui.webview", "setScreen (a page of its own)", () => showPage(),
    () => "page.html is ready; open it with Plugin Test: open the web page");
  if (state.page.pings > 0) record("ui.webview", "page and plugin talk", "pass", "the page sent " + state.page.pings + " message(s) and got answers");
  else record("ui.webview", "page and plugin talk", "wait", "open the web page and tap Ping");
  await probe("ui.keys", "setKey", () => showKeys(), () => "two buttons in the row of keys");
  await probe("ui.status", "setStatus", () => showStatus(), () => "an item in the status bar");
  record("ui.commands", "register", state.registered ? "pass" : "wait", state.registered ? state.registered + " commands registered" : "not registered yet");
}

async function testStorageAndConfig() {
  const sample = { n: 1, text: "caf\u00e9", list: [1, 2, { deep: null }], flag: true };
  const set = await whatcode.storage.set("selftest:a", sample);
  const got = await whatcode.storage.get("selftest:a");
  const same = got.ok && JSON.stringify(got.value) === JSON.stringify(sample);
  record("storage", "set and get", set.ok && same ? "pass" : "fail", set.ok ? (same ? "a nested value came back the same" : "the value changed on the way") : set.error.message);
  const keys = await whatcode.storage.keys("selftest:");
  record("storage", "keys", keys.ok && keys.value.indexOf("selftest:a") >= 0 ? "pass" : "fail", keys.ok ? keys.value.length + " key(s) with the prefix" : keys.error.message);
  const del = await whatcode.storage.delete("selftest:a");
  const again = await whatcode.storage.delete("selftest:a");
  record("storage", "delete", del.ok && del.value === true && again.ok && again.value === false ? "pass" : "fail", "true the first time, false the second");
  const missing = await whatcode.storage.get("selftest:missing");
  record("storage", "get a key that is not there", missing.ok && missing.value === null ? "pass" : "fail", "gives null");
  const big = await whatcode.storage.set("selftest:big", "x".repeat(1000000));
  await whatcode.storage.delete("selftest:big");
  record("storage", "a large value (1 million characters)", "info", big.ok ? "kept" : big.error.code + ": " + big.error.message);

  const greeting = await whatcode.config.get("greeting");
  record("config", "get", greeting.ok ? "pass" : "fail", greeting.ok ? "greeting is \"" + greeting.value + "\"" : greeting.error.message);
  const all = await whatcode.config.all();
  record("config", "all", all.ok ? "pass" : "fail", all.ok ? Object.keys(all.value).length + " settings" : all.error.message);
  if (greeting.ok) {
    const back = await whatcode.config.set("greeting", greeting.value);
    record("config", "set (the same value back)", back.ok ? "pass" : "fail", back.ok ? "kept" : back.error.message);
  }
  const bad = await whatcode.config.set("refreshSeconds", 99999);
  record("config", "set a value that does not fit", !bad.ok ? "pass" : "fail", !bad.ok ? "refused: " + bad.error.code : "it was accepted");
  const unknown = await whatcode.config.get("no-such-setting");
  record("config", "get an unknown setting", !unknown.ok ? "pass" : "fail", !unknown.ok ? "refused: " + unknown.error.code : "it answered");
}

/** These permissions are used by plugin.json alone (they bring data) or have no call yet in version 1 of the API. */
function testDeclaredOnly() {
  const contributes = [
    ["ui.theme", "a theme", "Plugin Test Orchid is in Settings > Appearance"],
    ["config.snippets", "a snippet", "type ptest and press Tab in the editor"],
    ["config.tasks", "two tasks", "they are in the Run panel"],
    ["config.lsp", "a language server", "Plugin Test Server is in the language server settings, and never starts"],
  ];
  for (const [perm, what, where] of contributes) {
    record(perm, "brings " + what, has(perm) ? "info" : "denied", has(perm) ? "check by eye: " + where : "switched off, so " + what + " is not offered");
  }
  const noCall = [["fs.read", "fs"], ["fs.write", "fs"], ["terminal.run", "terminal"], ["net.fetch", "net"]];
  for (const [perm, space] of noCall) {
    const exists = typeof whatcode[space] !== "undefined";
    record(perm, "a call to use it", "info", exists ? "whatcode." + space + " exists now: add a test for it" : "api 1 has no whatcode." + space + "; the permission is only declared");
  }
}

async function testTimersAndLog() {
  let fired = false;
  const timer = new Promise((resolve) => setTimeout(() => { fired = true; resolve(); }, 20));
  let micro = false;
  queueMicrotask(() => { micro = true; });
  let ticks = 0;
  const every = setInterval(() => { ticks++; }, 5);
  await timer;
  clearInterval(every);
  const cleared = setTimeout(() => { throw new Error("should not run"); }, 10);
  clearTimeout(cleared);
  record("runtime", "timers", fired && micro && ticks > 0 ? "pass" : "fail", "setTimeout, setInterval, clearTimeout, queueMicrotask");
  whatcode.log.debug("debug line");
  whatcode.log.info("info line");
  whatcode.log.warn("warn line");
  whatcode.log.error("error line (a test, not a problem)");
  console.log("console.log works");
  console.info("console.info works");
  console.debug("console.debug works");
  console.warn("console.warn works");
  record("runtime", "log and console", "pass", "wrote 8 lines to the log screen of this plugin");
}

async function runAll() {
  if (state.running) return;
  state.running = true;
  state.runs++;
  const started = Date.now();
  try {
    testPermissionState();
    await testEditorRead();
    await testEditorEdit();
    testEditorEvents();
    testIntercept();
    await testSettings();
    await testStorageAndConfig();
    testDeclaredOnly();
    await testTimersAndLog();
    await testUi();
  } catch (e) {
    record("runtime", "run all", "fail", "threw: " + e);
  }
  state.running = false;
  state.last.run = new Date().toISOString().slice(11, 19) + " (" + (Date.now() - started) + " ms)";
  saveCounts();
  const t = tally();
  say("info", "Tests run " + state.runs + ": " + summaryLine(t));
  await draw();
}

// ---------------------------------------------------------------- what is shown

/** The panel in the sidebar: the numbers, the buttons and what is not passing. */
function panelBody() {
  const t = tally();
  const problems = Object.keys(state.results).map((k) => state.results[k]).filter((r) => r.status === "fail");
  const counts = [
    "Events: " + sum(state.counts.events) + " of " + EVENTS.filter((n) => state.counts.events[n]).length + "/" + EVENTS.length + " kinds",
    "Saves stepped into: " + state.counts.saves + (state.last.save ? " (last " + state.last.save + ")" : ""),
    "Edits stepped into: " + state.counts.edits + (state.last.edit ? " (last " + state.last.edit + ")" : ""),
    "Commands stepped into: " + state.counts.commands + (state.last.command ? " (last " + clip(state.last.command, 28) + ")" : ""),
    "Taps on this plugin's screens: " + state.counts.actions,
  ];
  const children = [
    {
      type: "card",
      children: [
        { type: "text", text: t.total ? summaryLine(t) : "No tests have run yet.", style: "heading", tone: t.fail ? "danger" : t.pass ? "success" : "default" },
        { type: "progress", value: t.total ? t.pass / t.total : 0, label: t.pass + " of " + t.total + " tests" },
        { type: "text", text: state.last.run ? "Last run " + state.last.run + ". Run " + state.runs + "." : "Press Run all tests.", tone: "muted", style: "caption" },
      ],
    },
    { type: "button", label: state.running ? "Running\u2026" : "Run all tests", action: "run", kind: "primary", icon: "run", enabled: !state.running },
    {
      type: "row",
      children: [
        { type: "button", label: "Report", action: "report", icon: "files" },
        { type: "button", label: "Widgets", action: "widgets", icon: "view_grid" },
        { type: "button", label: "Web page", action: "page", icon: "code" },
      ],
    },
    { type: "divider" },
    { type: "text", text: "Live counters", style: "heading" },
    ...counts.map((c) => ({ type: "text", text: c, tone: "muted", style: "caption" })),
    { type: "divider" },
    { type: "text", text: "Command hook demo", style: "heading" },
    { type: "text", text: "Arm one, then run any command from the palette or a menu. It happens once.", tone: "muted", style: "caption" },
    {
      type: "row",
      children: [
        { type: "button", label: state.armed === "block" ? "Blocking next\u2026" : "Block next", action: "arm-block", kind: state.armed === "block" ? "danger" : "normal" },
        { type: "button", label: state.armed === "redirect" ? "Redirecting\u2026" : "Redirect next", action: "arm-redirect", kind: state.armed === "redirect" ? "danger" : "normal" },
      ],
    },
  ];
  if (problems.length) {
    children.push({ type: "divider" });
    children.push({ type: "text", text: "Failed", style: "heading", tone: "danger" });
    children.push({
      type: "list",
      items: problems.slice(0, 12).map((r, i) => ({ id: "fail" + i, title: r.perm + ": " + r.name, subtitle: clip(r.detail, 90), icon: "close", action: "report" })),
    });
  }
  return { type: "column", gap: 10, children };
}

async function showPanel() {
  return whatcode.ui.setPanel({ id: "tests", title: "Plugin Test", icon: "plugins", body: panelBody() });
}

/** Every result, by permission, in cards. */
function reportBody() {
  const t = tally();
  const by = {};
  for (const key in state.results) {
    const r = state.results[key];
    (by[r.perm] = by[r.perm] || []).push(r);
  }
  const order = PERMISSIONS.concat(Object.keys(by).filter((p) => PERMISSIONS.indexOf(p) < 0).sort());
  const children = [
    { type: "text", text: summaryLine(t), style: "title", tone: t.fail ? "danger" : "success" },
    { type: "progress", value: t.total ? t.pass / t.total : 0 },
    { type: "text", text: "\u2713 worked   \u2717 failed   \u2026 waiting for you   \u2013 off   \u2022 only declared", tone: "muted", style: "caption" },
    { type: "button", label: "Run all tests again", action: "run", kind: "primary", icon: "run" },
  ];
  for (const perm of order) {
    const rows = by[perm];
    if (!rows || !rows.length) continue;
    const worst = rows.some((r) => r.status === "fail") ? "fail" : rows.some((r) => r.status === "wait") ? "wait" : rows.every((r) => r.status === "denied") ? "denied" : rows.some((r) => r.status === "pass") ? "pass" : "info";
    children.push({
      type: "card",
      gap: 4,
      children: [
        { type: "row", gap: 8, children: [{ type: "text", text: MARK[worst] + " " + perm, style: "heading", tone: TONE[worst] }] },
        {
          type: "list",
          items: rows.map((r, i) => ({ id: perm + i, title: MARK[r.status] + " " + r.name, subtitle: clip(r.detail, 160) })),
        },
      ],
    });
  }
  return { type: "column", gap: 12, children };
}

async function showReport() {
  return whatcode.ui.setScreen({ id: "report", title: "Plugin Test report", body: reportBody() });
}

/** One of every piece that a screen can be made of, with the answers shown under it. */
function widgetsBody() {
  const w = state.widgets;
  return {
    type: "column",
    gap: 14,
    children: [
      { type: "text", text: "Every piece a plugin can draw", style: "title" },
      { type: "text", text: "Tap, type and switch things. What the app tells the plugin is shown at the end.", tone: "muted" },
      { type: "card", children: [
        { type: "text", text: "Text styles", style: "heading" },
        ...TEXT_STYLES.map((s) => ({ type: "text", text: s + ": The quick brown fox", style: s })),
      ] },
      { type: "card", children: [
        { type: "text", text: "Tones", style: "heading" },
        ...TONES.map((tone) => ({ type: "text", text: tone, tone })),
      ] },
      { type: "card", children: [
        { type: "text", text: "Icons", style: "heading" },
        { type: "row", gap: 4, children: ICONS.slice(0, 8).map((icon) => ({ type: "icon", icon, label: icon })) },
        { type: "row", gap: 4, children: ICONS.slice(8, 16).map((icon) => ({ type: "icon", icon, label: icon })) },
        { type: "row", gap: 4, children: ICONS.slice(16, 24).map((icon) => ({ type: "icon", icon, label: icon })) },
        { type: "row", gap: 4, children: ICONS.slice(24, 32).map((icon) => ({ type: "icon", icon, label: icon })) },
        { type: "row", gap: 4, children: ICONS.slice(32).map((icon) => ({ type: "icon", icon, label: icon })) },
      ] },
      { type: "card", children: [
        { type: "text", text: "Buttons", style: "heading" },
        { type: "button", label: "Normal", action: "w-normal" },
        { type: "button", label: "Primary, with an icon", action: "w-primary", kind: "primary", icon: "plus" },
        { type: "button", label: "Danger", action: "w-danger", kind: "danger", icon: "delete_line" },
        { type: "button", label: "Switched off", action: "w-never", enabled: false },
      ] },
      { type: "card", children: [
        { type: "text", text: "Fields", style: "heading" },
        { type: "input", id: "name", label: "Your name", hint: "Type and press Done", value: w.name, action: "w-name" },
        { type: "input", id: "notes", label: "Notes (3 lines)", lines: 3, value: w.notes },
        { type: "switch", id: "flag", label: "A switch", value: w.flag, action: "w-flag" },
        { type: "choice", id: "color", label: "A choice", options: ["orchid", { value: "teal", label: "Teal" }, "amber"], value: w.color, action: "w-color" },
      ] },
      { type: "card", children: [
        { type: "text", text: "Progress", style: "heading" },
        { type: "progress", value: w.progress, label: Math.round(w.progress * 100) + "%" },
        { type: "progress", label: "Not known how far" },
        { type: "button", label: "More", action: "w-more", icon: "up" },
      ] },
      { type: "list", items: [
        { id: "one", title: "A list item with an icon", subtitle: "It tells the plugin its id", icon: "file", action: "w-item" },
        { id: "two", title: "Another one", subtitle: "Tap it", icon: "folder", action: "w-item" },
        { id: "three", title: "One that does nothing", subtitle: "It has no action" },
      ] },
      { type: "divider" },
      { type: "spacer", size: 8 },
      { type: "card", children: [
        { type: "text", text: "What the plugin was told", style: "heading" },
        { type: "text", text: w.echo, style: "code" },
      ] },
    ],
  };
}

async function showWidgets() {
  return whatcode.ui.setScreen({ id: "widgets", title: "Widgets", body: widgetsBody() });
}

/** A screen that shows page.html, a file of the plugin itself, in a web view that has no network. */
async function showPage() {
  return whatcode.ui.setScreen({ id: "page", title: "Web page test", page: "page.html" });
}

async function showKeys() {
  if (!settings.showKeys) {
    await whatcode.ui.removeKey("run");
    return whatcode.ui.removeKey("report");
  }
  const a = await whatcode.ui.setKey({ id: "run", label: "PTrun", description: "Plugin Test: run all tests", action: "run" });
  if (!a.ok) return a;
  return whatcode.ui.setKey({ id: "report", icon: "files", description: "Plugin Test: open the report", action: "report" });
}

async function showStatus(flash) {
  if (!settings.showStatus) return whatcode.ui.removeStatus("pt");
  const t = tally();
  return whatcode.ui.setStatus({
    id: "pt",
    text: clip(flash || "PT " + t.pass + "/" + t.total, 40),
    tooltip: summaryLine(t) + ". Tap for the report.",
    tone: t.fail ? "danger" : t.total && !t.wait ? "success" : "default",
    action: "report",
    priority: 10,
  });
}

/** Redraws what shows numbers, at most a few times a second, so that a burst of events is one redraw. */
function markDirty() {
  if (drawTimer !== null) return;
  drawTimer = setTimeout(async () => {
    drawTimer = null;
    testEditorEvents();
    testIntercept();
    await draw();
  }, 400);
}

async function draw() {
  await showPanel();
  await showStatus();
}

function flash(text) {
  showStatus(text);
  setTimeout(() => showStatus(), 3500);
}

// ---------------------------------------------------------------- events and hooks

async function follow() {
  // Ask for the events at the top of main, so the one that started the plugin is not missed.
  for (const name of EVENTS) {
    const r = await whatcode.editor.on(name, (event) => {
      state.counts.events[name] = (state.counts.events[name] || 0) + 1;
      if (name === "file.saved") flash("PT saw a save of " + event.file.name);
      markDirty();
    });
    state.subscribed[name] = r.ok ? { ok: true } : { ok: false, denied: r.error.code === "permission_denied", message: r.error.message };
  }
}

async function step() {
  const save = await whatcode.hooks.on("file.save", (event) => {
    state.counts.saves++;
    state.last.save = event.file.name;
    saveCounts();
    markDirty();
    // Nothing is returned, so the save goes ahead as it is.
  });
  state.hooked["file.save"] = save.ok ? { ok: true } : { ok: false, denied: save.error.code === "permission_denied", message: save.error.message };

  const edit = await whatcode.hooks.on("text.edit", (event) => {
    state.counts.edits++;
    state.last.edit = event.kind;
    saveCounts();
    markDirty();
  });
  state.hooked["text.edit"] = edit.ok ? { ok: true } : { ok: false, denied: edit.error.code === "permission_denied", message: edit.error.message };

  const run = await whatcode.hooks.on("command.run", (event) => {
    state.counts.commands++;
    state.last.command = event.title;
    saveCounts();
    const mode = state.armed;
    if (mode) {
      state.armed = null;
      clearTimeout(disarmTimer);
      if (mode === "block") {
        record("app.override", "cancel or redirect", "pass", "stopped \"" + event.title + "\" once");
        markDirty();
        return { cancel: true, reason: "Plugin Test stopped this once, as you asked. Run it again." };
      }
      record("app.override", "cancel or redirect", "pass", "ran Plugin Test: say hello instead of \"" + event.title + "\"");
      markDirty();
      return { command: "plugin." + whatcode.plugin.id + ".pt.hello" };
    }
    markDirty();
  });
  state.hooked["command.run"] = run.ok ? { ok: true } : { ok: false, denied: run.error.code === "permission_denied", message: run.error.message };
}

function arm(mode) {
  clearTimeout(disarmTimer);
  state.armed = state.armed === mode ? null : mode;
  if (state.armed) disarmTimer = setTimeout(() => { state.armed = null; markDirty(); }, 60000);
  markDirty();
}

// ---------------------------------------------------------------- commands

async function hello() {
  const g = await whatcode.config.get("greeting");
  let line = g.ok ? String(g.value) : "Hello";
  const f = await whatcode.editor.getActiveFile();
  if (f.ok) line += " from " + f.value.name;
  else if (f.error.code === "permission_denied") line += " (reading the open file is switched off)";
  say("info", line);
  flash(clip(line, 40));
}

async function insertLine() {
  const sel = await whatcode.editor.getSelection();
  if (!sel.ok) {
    record("editor.edit", "insert a test line", sel.error.code === "permission_denied" ? "denied" : "wait", sel.error.message);
    return flash("PT: " + clip(sel.error.message, 34));
  }
  const text = "// Plugin Test was here at " + new Date().toISOString().slice(11, 19) + "\n";
  // Named by version: if the text changed since it was read, the edit is refused instead of landing in the wrong place.
  const r = await whatcode.editor.edit([{ start: sel.value.start, end: sel.value.start, text }], { version: sel.value.version });
  record("editor.edit", "insert a test line", r.ok ? "pass" : r.error.code === "permission_denied" ? "denied" : "fail", r.ok ? "inserted one line; undo takes it away" : r.error.code + ": " + r.error.message);
  flash(r.ok ? "PT inserted a line" : "PT: " + clip(r.error.message, 34));
  markDirty();
}

async function upper() {
  const sel = await whatcode.editor.getSelection();
  if (!sel.ok) {
    record("editor.edit", "replaceSelection", sel.error.code === "permission_denied" ? "denied" : "wait", sel.error.message);
    return flash("PT: " + clip(sel.error.message, 34));
  }
  if (sel.value.text === null || sel.value.start === sel.value.end) {
    record("editor.edit", "replaceSelection", "wait", "select some text first");
    return flash("PT: select some text first");
  }
  const r = await whatcode.editor.replaceSelection(sel.value.text.toUpperCase(), { version: sel.value.version });
  record("editor.edit", "replaceSelection", r.ok ? "pass" : r.error.code === "permission_denied" ? "denied" : "fail", r.ok ? "made the selection upper case; undo puts it back" : r.error.code + ": " + r.error.message);
  flash(r.ok ? "PT made it upper case" : "PT: " + clip(r.error.message, 34));
  markDirty();
}

async function reset() {
  state.counts = { events: {}, saves: 0, edits: 0, commands: 0, pageMessages: 0, actions: 0 };
  state.last = { save: "", edit: "", command: "", action: "", run: "" };
  state.results = {};
  state.runs = 0;
  const keys = await whatcode.storage.keys();
  if (keys.ok) for (const k of keys.value) await whatcode.storage.delete(k);
  say("info", "Counters and storage cleared.");
  await runAll();
}

async function open(id) {
  if (id === "report") await showReport();
  if (id === "widgets") await showWidgets();
  const r = await whatcode.ui.openScreen(id);
  if (!r.ok) {
    say("warn", "Could not open " + id + ": " + r.error.message);
    flash("PT: " + clip(r.error.message, 34));
  }
}

async function registerCommands() {
  const table = {
    "pt.runall": runAll,
    "pt.report": () => open("report"),
    "pt.widgets": () => open("widgets"),
    "pt.page": () => open("page"),
    "pt.hello": hello,
    "pt.insert": insertLine,
    "pt.upper": upper,
    "pt.reset": reset,
  };
  let done = 0;
  for (const id of Object.keys(table)) {
    const r = await whatcode.commands.register(id, table[id]);
    if (r.ok) done++;
    else say("warn", "Command " + id + " was not registered: " + r.error.message);
  }
  state.registered = done;
}

// ---------------------------------------------------------------- taps, the page and settings

function onAction(event) {
  state.counts.actions++;
  state.last.action = event.kind + ":" + event.source + ":" + event.action;
  const v = event.values || {};
  switch (event.action) {
    case "run": return runAll();
    case "report": return open("report");
    case "widgets": return open("widgets");
    case "page": return open("page");
    case "arm-block": return arm("block");
    case "arm-redirect": return arm("redirect");
  }
  if (event.source === "widgets") {
    const w = state.widgets;
    if (typeof v.name === "string") w.name = v.name;
    if (typeof v.notes === "string") w.notes = v.notes;
    if (typeof v.flag === "boolean") w.flag = v.flag;
    if (typeof v.color === "string") w.color = v.color;
    if (event.action === "w-more") w.progress = w.progress >= 1 ? 0 : Math.min(1, w.progress + 0.15);
    w.echo = JSON.stringify({ action: event.action, kind: event.kind, source: event.source, item: event.item, values: v }, null, 2);
    record("ui.panels", "taps and fields", "pass", "the last tap was " + event.action);
    return showWidgets();
  }
  markDirty();
}

async function onPageMessage(message) {
  state.counts.pageMessages++;
  const data = message.data || {};
  if (data.kind === "ping") {
    state.page.pings++;
    record("ui.webview", "page and plugin talk", "pass", "the page sent " + state.page.pings + " message(s) and got answers");
    await whatcode.ui.postToPage(message.screen, { kind: "pong", at: Date.now(), echo: data.at === undefined ? null : data.at, plugin: whatcode.plugin });
  } else if (data.kind === "permissions") {
    const on = {};
    for (const name of PERMISSIONS) on[name] = has(name);
    await whatcode.ui.postToPage(message.screen, { kind: "permissions", on });
  } else if (data.kind === "summary") {
    await whatcode.ui.postToPage(message.screen, { kind: "summary", text: summaryLine(tally()), runs: state.runs, counts: state.counts });
  } else if (data.kind === "network") {
    record("ui.webview", "the page has no network", data.blocked ? "pass" : "fail", data.blocked ? "its request was blocked: " + clip(String(data.detail), 80) : "the page reached the network: " + clip(String(data.detail), 80));
    await whatcode.ui.postToPage(message.screen, { kind: "note", text: data.blocked ? "Blocked, as it should be." : "That should not have worked." });
  }
  markDirty();
}

async function onSettings(values) {
  settings = Object.assign({}, settings, values);
  await showKeys();
  await showStatus();
  schedule();
  markDirty();
}

function schedule() {
  if (refreshTimer !== null) clearInterval(refreshTimer);
  refreshTimer = null;
  if (settings.refreshSeconds > 0) refreshTimer = setInterval(() => runAll(), settings.refreshSeconds * 1000);
}

// ---------------------------------------------------------------- start

async function main() {
  await loadSettings();
  await loadCounts();

  // Subscribe and step in first, so nothing that happens while the plugin starts is missed.
  await follow();
  await step();

  whatcode.ui.onAction(onAction);
  whatcode.ui.onPageMessage(onPageMessage);
  whatcode.config.onChange(onSettings);

  await registerCommands();
  await showPanel();
  await showKeys();
  await showStatus();
  schedule();

  say("info", "Plugin Test " + whatcode.plugin.version + " started. api " + whatcode.api + ".");
  if (settings.runOnStartup) await runAll();
}

main();
