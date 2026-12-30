/// <reference path="whatcode.d.ts" />
// Plugin Test: uses every permission that WhatCode offers and reports what worked.
//
// The plugin is a set of small tests. Each one asks for something the API can do and writes what came of it into
// `state.results`: passed, denied (the permission is off, which is a fine answer), waiting (it needs you to do
// something, such as open a file) or failed. The panel, the report screen, the status item and the key row buttons
// all show the same numbers. Nothing here changes your files or settings unless you run a command that says it does.
//
// Tests that only read or refuse run on their own. Tests that change something (a file, the clipboard, a notification,
// a commit) run only when you ask, from "Plugin Test: run the tests that change things" or "commit a test file", and
// each of those asks you first.
//
// Read this file next to plugin.json: every permission there is used below, and the comments say where.

"use strict";

const PERMISSIONS = [
  "ui.commands", "ui.panels", "ui.webview", "ui.keys", "ui.status", "ui.theme",
  "editor.read", "editor.edit", "editor.events", "editor.intercept", "editor.navigate", "editor.decorate", "editor.complete",
  "app.override", "settings.read", "settings.write", "fs.read", "fs.write", "terminal.run", "net.fetch",
  "clipboard.read", "clipboard.write", "git.read", "git.write", "secrets", "notifications.post",
  "config.snippets", "config.tasks", "config.lsp", "audio.play", "audio.record", "ui.screens", "assistant.extend",
];

/** The folder and the file the careful tests write in, and the note the commit test commits. */
const PROBE_DIR = ".plugin-test-probe";
const PROBE_FILE = PROBE_DIR + "/probe.txt";
const NOTE_FILE = ".plugin-test-note.txt";
const SOUND_FILE = ".plugin-test-probe.m4a";

const EVENTS = [
  "file.opened", "file.closed", "file.activated", "file.saved", "file.renamed", "text.changed", "cursor.moved",
  "selection.changed", "view.scrolled", "editor.focused", "editor.blurred", "folds.changed", "bookmarks.changed",
  "breakpoints.changed",
];

const ICONS = [
  "previous", "next", "close", "settings", "replace", "replace_all", "up", "down", "tab", "find", "undo", "redo", "save",
  "move_up", "move_down", "copy_down", "delete_line", "match", "expand", "wrap_tag", "menu", "files", "folder", "file",
  "code", "terminal", "run", "git", "commands", "plugins", "plus", "view_detailed", "view_compact", "view_grid", "hidden",
  "sort_name", "sort_size", "sort_date", "sort_desc", "more_vert", "back", "chevron_right", "chevron_down", "bookmark",
  "bookmark_next", "bookmark_previous", "spark", "api", "schema",
  "copy", "cut", "trash", "rename", "info", "share", "compress", "eye",
];

const TONES = ["default", "muted", "accent", "danger", "success"];
const TEXT_STYLES = ["title", "heading", "body", "caption", "code"];

const MARK = { pass: "\u2713", fail: "\u2717", denied: "\u2013", wait: "\u2026", info: "\u2022" };
const TONE = { pass: "success", fail: "danger", denied: "muted", wait: "accent", info: "muted" };

/** What the plugin knows right now. Counters are kept in storage so that they survive a restart. */
const state = {
  /** "permission|test name" -> { perm, name, status, detail } */
  results: {},
  counts: { events: {}, saves: 0, edits: 0, commands: 0, completions: 0, hovers: 0, pageMessages: 0, actions: 0, toolChanges: 0, toolRuns: 0 },
  last: { save: "", edit: "", command: "", hover: "", action: "", run: "" },
  subscribed: {},
  hooked: {},
  armed: null,
  marksOn: false,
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

/** A refusal in the shape of an answer, for a test that wants to turn a wrong answer into a failure. */
function wrong(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * A call that must be turned away whatever the reason (a path outside the project, a text that is not allowed): it
 * passes on any refusal, and is "off" when the permission is.
 */
async function expectBlocked(perm, name, call) {
  let r;
  try {
    r = await call();
  } catch (e) {
    record(perm, name, "fail", "threw: " + e);
    return;
  }
  if (!has(perm)) record(perm, name, "denied", "off");
  else if (r && !r.ok) record(perm, name, "pass", "refused as it should be (" + r.error.code + ")");
  else record(perm, name, "fail", "it was not refused");
}

/** A call for something the plugin's scope does not list: with the permission on, the answer must be permission_denied. */
async function expectOutOfScope(perm, name, call) {
  let r;
  try {
    r = await call();
  } catch (e) {
    record(perm, name, "fail", "threw: " + e);
    return;
  }
  if (!has(perm)) record(perm, name, "denied", "off");
  else if (r && !r.ok && r.error.code === "permission_denied") record(perm, name, "pass", "outside what plugin.json lists, so it was refused");
  else record(perm, name, "fail", r && !r.ok ? "refused with " + r.error.code + ", not permission_denied" : "it was not refused");
}

/** Tests that change something wait for the person: they show as waiting until the careful tests have run. */
function placeholder(perm, name, todo) {
  const old = state.results[perm + "|" + name];
  if (!old || (old.status === "wait" && old.detail.indexOf("run Plugin Test") === 0)) {
    record(perm, name, has(perm) ? "wait" : "denied", has(perm) ? "run Plugin Test: " + todo : "off");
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
    ["editor.complete", "completion.request hook", "completion.request", state.counts.completions, "type a word that starts with pt in a JavaScript or Markdown file"],
    ["editor.complete", "hover.request hook", "hover.request", state.counts.hovers, "rest a finger on a word that starts with pt or whatcode"],
  ];
  for (const [perm, name, hook, n, todo] of rows) {
    const sub = state.hooked[hook];
    if (!sub) record(perm, name, "wait", "not registered yet");
    else if (!sub.ok) record(perm, name, sub.denied ? "denied" : "fail", sub.message);
    else if (n > 0) record(perm, name, "pass", "asked " + n + " time" + (n === 1 ? "" : "s") + (perm === "editor.complete" ? ", answered when the word fit" : ", answered without changing anything"));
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

/** These permissions are used by plugin.json alone: they bring data, and there is no call for them. */
function testDeclaredOnly() {
  const contributes = [
    ["ui.theme", "a theme", "Plugin Test Orchid is in Settings > Appearance"],
    ["config.snippets", "a snippet", "type ptest and press Tab in the editor"],
    ["config.tasks", "two tasks", "they are in the Run panel"],
    ["config.lsp", "a language server", "Plugin Test Server is in the language server settings, and never starts"],
    ["ui.panels", "a setup page", "Plugin Test setup is offered after install and when setup is run again"],
  ];
  for (const [perm, what, where] of contributes) {
    record(perm, "brings " + what, has(perm) ? "info" : "denied", has(perm) ? "check by eye: " + where : "switched off, so " + what + " is not offered");
  }
}

// ---- the tests that only read or are refused: they run on their own

async function testNavigate() {
  const sel = await whatcode.editor.getSelection();
  if (sel.ok) {
    // Where the cursor already is, so nothing moves.
    await probe("editor.navigate", "goToLine (where the cursor already is)", () => whatcode.editor.goToLine(sel.value.line, sel.value.column),
      () => "the cursor was put on line " + sel.value.line + ", where it was");
  } else {
    record("editor.navigate", "goToLine (where the cursor already is)", "wait", "needs an open file, and editor.read to know where the cursor is: " + sel.error.message);
  }
  await expectRefusal("editor.navigate", "goToLine 0", () => whatcode.editor.goToLine(0), ["invalid_argument", "unavailable"]);
  await expectBlocked("editor.navigate", "open a file outside the project", () => whatcode.editor.open("../outside.txt"));
  await expectBlocked("editor.navigate", "open Git's own folder", () => whatcode.editor.open(".git/config"));
  await expectRefusal("editor.navigate", "open a file that is not there", () => whatcode.editor.open("plugin-test-no-such-file.txt"), ["unavailable", "invalid_argument"]);
  placeholder("editor.navigate", "save", "run the tests that change things");
  placeholder("editor.navigate", "open the file being edited", "run the tests that change things");
}

async function testDecorate() {
  // Draws, then takes it away at once. Plugin Test: mark up the open file leaves the marks on for you to see.
  await probe("editor.decorate", "decorate, then undecorate", async () => {
    const d = await whatcode.editor.decorate("pt-test", {
      gutter: [{ line: 1, kind: "info" }],
      notes: [{ line: 1, text: "Plugin Test", kind: "accent" }],
    });
    if (!d.ok) return d;
    return whatcode.editor.undecorate("pt-test");
  }, () => "drew a mark and a note on line 1, then took them away");
  await expectRefusal("editor.decorate", "a key with a space", () => whatcode.editor.decorate("not allowed", {}), ["invalid_argument", "unavailable"]);
  await expectRefusal("editor.decorate", "a note that is too long", () => whatcode.editor.decorate("pt-test", { notes: [{ line: 1, text: "x".repeat(200) }] }), ["invalid_argument", "unavailable"]);
  await expectBlocked("editor.decorate", "a file that is not open", () => whatcode.editor.decorate("pt-test", {}, { file: 2147483000 }));
}

async function testFilesRead() {
  const list = await probe("fs.read", "list", () => whatcode.fs.list(),
    (v) => v.length + " things in the project's folder: " + clip(v.slice(0, 5).map((e) => e.name).join(", "), 60));
  if (list && list.ok) {
    // A small file without a dot in front of its name, so that a file of secrets is not picked.
    const file = list.value.find((e) => e.type === "file" && e.size > 0 && e.size < 200000 && e.name.charAt(0) !== ".");
    if (file) await probe("fs.read", "read", () => whatcode.fs.read(file.name), (t) => file.name + ": " + t.length + " characters");
    else record("fs.read", "read", "wait", "no small file in the project's top folder to read");
  } else {
    record("fs.read", "read", list && list.ok === false && list.error.code === "permission_denied" ? "denied" : "wait", "needs an open folder of this phone");
  }
  await expectRefusal("fs.read", "read a file that is not there", () => whatcode.fs.read("plugin-test-no-such-file.txt"), ["unavailable"]);
  await expectBlocked("fs.read", "read outside the project", () => whatcode.fs.read("../outside.txt"));
  await expectBlocked("fs.read", "read Git's own folder", () => whatcode.fs.read(".git/config"));
  await expectBlocked("fs.read", "list outside the project", () => whatcode.fs.list(".."));
  placeholder("fs.read", "read back what was written", "run the tests that change things");
}

async function testFilesWriteRefusals() {
  await expectBlocked("fs.write", "write outside the project", () => whatcode.fs.write("../outside.txt", "x"));
  await expectBlocked("fs.write", "write in Git's own folder", () => whatcode.fs.write(".git/plugin-test", "x"));
  await expectRefusal("fs.write", "write more than the limit", () => whatcode.fs.write(PROBE_DIR + "/big.txt", "x".repeat(1000000)), ["invalid_argument", "unavailable"]);
  await expectBlocked("fs.write", "delete outside the project", () => whatcode.fs.delete("../outside.txt"));
  for (const name of ["write", "delete a file", "delete an empty folder", "delete what is not there"]) {
    placeholder("fs.write", name, "run the tests that change things");
  }
}

async function testNetRefusals() {
  await expectOutOfScope("net.fetch", "a site that is not listed", () => whatcode.net.fetch("https://plugin-test-not-listed.invalid/"));
  await expectBlocked("net.fetch", "a plain http address", () => whatcode.net.fetch("http://example.com/"));
  await expectBlocked("net.fetch", "an address that is not one", () => whatcode.net.fetch("not an address"));
  placeholder("net.fetch", "GET example.com", "run the tests that change things");
  placeholder("net.fetch", "HEAD example.com", "run the tests that change things");
}

async function testTerminalRefusals() {
  // Every one of these is turned away before the person would be asked anything.
  await expectOutOfScope("terminal.run", "a program that is not listed", () => whatcode.terminal.run({ program: "ls" }));
  await expectBlocked("terminal.run", "a program with a folder in its name", () => whatcode.terminal.run({ program: "/bin/echo" }));
  await expectBlocked("terminal.run", "a timeout that is too short", () => whatcode.terminal.run({ program: "echo", timeoutMs: 5 }));
  await expectBlocked("terminal.run", "an argument that is not text", () => whatcode.terminal.run({ program: "echo", args: [/** @type {any} */ (1)] }));
  await expectBlocked("terminal.run", "a folder outside the project", () => whatcode.terminal.run({ program: "echo", cwd: "../.." }));
  placeholder("terminal.run", "run echo", "run the tests that change things");
}

async function testGit() {
  await probe("git.read", "status", () => whatcode.git.status(),
    (g) => (g.branch || "no branch") + ", " + g.changes.length + " change(s), ahead " + g.ahead + ", behind " + g.behind);
  await probe("git.read", "branches", () => whatcode.git.branches(), (b) => b.length + " branch(es), current " + ((b.find((x) => x.current) || { name: "none" }).name));
  await probe("git.read", "log", () => whatcode.git.log({ limit: 3 }), (l) => l.length + " commit(s); newest: " + (l[0] ? clip(l[0].subject, 40) : "none"));
  await probe("git.read", "diff", () => whatcode.git.diff(), (d) => d.text.length + " characters of changes" + (d.truncated ? ", cut short" : ""));
  await probe("git.read", "diff of what is staged", () => whatcode.git.diff({ staged: true }), (d) => d.text.length + " characters staged");
  await expectRefusal("git.read", "log with a limit of 0", () => whatcode.git.log({ limit: 0 }), ["invalid_argument", "unavailable"]);
  await expectRefusal("git.read", "diff with staged set to yes", () => whatcode.git.diff({ staged: /** @type {any} */ ("yes") }), ["invalid_argument", "unavailable"]);
  await expectBlocked("git.read", "log of a path outside the project", () => whatcode.git.log({ path: "../outside" }));
  // These are all turned away before anything is staged, committed or pushed.
  await expectRefusal("git.write", "stage no paths", () => whatcode.git.stage([]), ["invalid_argument", "unavailable"]);
  await expectBlocked("git.write", "stage a path outside the project", () => whatcode.git.stage(["../outside.txt"]));
  await expectRefusal("git.write", "commit with no message", () => whatcode.git.commit("   "), ["invalid_argument", "unavailable"]);
  await expectRefusal("git.write", "push to a remote with a bad name", () => whatcode.git.push({ remote: "bad remote" }), ["invalid_argument", "unavailable"]);
  await expectRefusal("git.write", "push a branch with no remote", () => whatcode.git.push({ branch: "main" }), ["invalid_argument", "unavailable"]);
  for (const name of ["stage", "commit", "push (you are asked)"]) placeholder("git.write", name, "commit a test file");
}

async function testSecrets() {
  const key = "selftest";
  const value = "caf\u00e9 secret";
  const set = await probe("secrets", "set", () => whatcode.secrets.set(key, value), () => "kept one value, encrypted");
  if (set && set.ok) {
    await probe("secrets", "get", async () => {
      const r = await whatcode.secrets.get(key);
      return r.ok && r.value !== value ? wrong("internal", "the value changed on the way") : r;
    }, () => "the same value came back");
    await probe("secrets", "keys", async () => {
      const r = await whatcode.secrets.keys();
      return r.ok && r.value.indexOf(key) < 0 ? wrong("internal", "the key is not in the list") : r;
    }, (k) => k.length + " key(s) kept");
    await probe("secrets", "delete", async () => {
      const r = await whatcode.secrets.delete(key);
      return r.ok && r.value !== true ? wrong("internal", "it said there was nothing to delete") : r;
    }, () => "deleted the value");
  } else {
    for (const name of ["get", "keys", "delete"]) record("secrets", name, has("secrets") ? "wait" : "denied", has("secrets") ? "needs set to work first" : "off");
  }
  await probe("secrets", "get a key that is not there", async () => {
    const r = await whatcode.secrets.get("selftest-missing");
    return r.ok && r.value !== null ? wrong("internal", "it gave something") : r;
  }, () => "gives null");
  await expectRefusal("secrets", "a key with a line break", () => whatcode.secrets.set("two\nlines", "x"), ["invalid_argument"]);
  await expectRefusal("secrets", "a value that is not text", () => whatcode.secrets.set(key, /** @type {any} */ (5)), ["invalid_argument"]);
  await expectRefusal("secrets", "a value that is too large", () => whatcode.secrets.set(key, "x".repeat(20000)), ["quota_exceeded", "invalid_argument"]);
  await whatcode.secrets.delete(key);
}

async function testNotificationRefusals() {
  await expectRefusal("notifications.post", "a notification with no title", () => whatcode.notifications.post({ title: "" }), ["invalid_argument", "unavailable"]);
  await expectRefusal("notifications.post", "a title on two lines", () => whatcode.notifications.post({ title: "one\ntwo" }), ["invalid_argument", "unavailable"]);
  await expectRefusal("notifications.post", "a key with a space", () => whatcode.notifications.post({ key: "a b", title: "x" }), ["invalid_argument", "unavailable"]);
  placeholder("notifications.post", "post, then cancel", "run the tests that change things");
  placeholder("clipboard.write", "writeText", "run the tests that change things");
  placeholder("clipboard.read", "readText", "run the tests that change things");
}

// ---- tools, screens, sounds and the assistant

async function testTools() {
  // No permission needed.
  await probe("tools", "list", () => whatcode.tools.list(),
    (list) => list.filter((t) => t.on).length + " of " + list.length + " tools and plugin screens are on");
}

async function testScreens() {
  // Reads whatever screen is in front, and reports only how much is on it. Some screens are closed to plugins.
  await probe("ui.screens", "read", () => whatcode.screens.read(), (v) => v.screen + ": " + v.elements.length + " things on it");
  // Draws over the editor and takes it away at once. "editor" is what plugin.json lists under "alters".
  await probe("ui.screens", "set, then remove", async () => {
    const d = await whatcode.screens.set({ id: "pt-overlay", screen: "editor", place: "bottom", body: { type: "text", text: "Plugin Test" } });
    if (!d.ok) return d;
    return whatcode.screens.remove("pt-overlay");
  }, () => "drew a line over the editor, then took it away");
  await expectRefusal("ui.screens", "a screen not listed under alters", () => whatcode.screens.set({ id: "pt-overlay", screen: "terminal", body: { type: "text", text: "x" } }), ["invalid_argument"]);
  await expectBlocked("ui.screens", "press a number that is not there", () => whatcode.screens.press(2147483000));
  await expectBlocked("ui.screens", "type into a number that is not there", () => whatcode.screens.type(2147483000, "x"));
}

async function testAudioRefusals() {
  await expectRefusal("audio.play", "a sound that does not exist", () => whatcode.audio.tone(/** @type {any} */ ("bang")), ["invalid_argument", "unavailable"]);
  await expectRefusal("audio.play", "read out nothing", () => whatcode.audio.speak("   "), ["invalid_argument", "unavailable"]);
  await expectRefusal("audio.play", "read out too much", () => whatcode.audio.speak("x".repeat(2000)), ["invalid_argument", "unavailable"]);
  await expectBlocked("audio.play", "play a file outside the project", () => whatcode.audio.play("../outside.m4a"));
  await expectBlocked("audio.record", "record outside the project", () => whatcode.audio.record("../outside.m4a", { maxSeconds: 1 }));
  for (const name of ["tone", "speak", "play a file"]) placeholder("audio.play", name, "run the tests that change things");
  placeholder("audio.record", "record, then stop", "run the tests that change things");
}

/** The tool and the skill stay while the plugin runs, so you can ask the assistant to use them. */
async function testAssistant() {
  await probe("assistant.extend", "addTool", () => whatcode.assistant.addTool(
    { name: "pt_echo", description: "Plugin Test: repeats a word back", args: { word: "The word to repeat" } },
    (args) => {
      state.counts.toolRuns++;
      record("assistant.extend", "the assistant ran the tool", "pass", "ran " + state.counts.toolRuns + " time(s)");
      markDirty();
      return "Plugin Test heard: " + clip(args.word || "", 100);
    }), () => "added pt_echo; ask the assistant to use it");
  await probe("assistant.extend", "addSkill", () => whatcode.assistant.addSkill(
    { name: "pt_skill", description: "When asked about Plugin Test", text: "Plugin Test is a plugin that tries every permission. Use the pt_echo tool to repeat a word." }),
    () => "added pt_skill");
  await probe("assistant.extend", "remove", async () => {
    const a = await whatcode.assistant.addSkill({ name: "pt_temp", description: "Removed at once", text: "Nothing." });
    if (!a.ok) return a;
    return whatcode.assistant.remove("pt_temp");
  }, () => "added a second skill and took it away");
  await expectRefusal("assistant.extend", "a tool name with a space", () => whatcode.assistant.addTool({ name: "not allowed", description: "x" }, () => ""), ["invalid_argument", "unavailable"]);
  await expectRefusal("assistant.extend", "a skill with no text", () => whatcode.assistant.addSkill({ name: "pt_empty", description: "x", text: "" }), ["invalid_argument", "unavailable"]);
}

// ---- the tests that change something: only when you run them, and after a question

async function carefulUi() {
  await probe("ui.panels", "toast", () => whatcode.ui.toast("Plugin Test: a short message"), () => "showed a message");
  const pick = await probe("ui.panels", "pick", () => whatcode.ui.pick("Plugin Test: pick any one", ["One", "Two", "Three"]),
    (v) => v === null ? "cancelled, which is a fine answer" : "you picked " + v);
  const prompt = await probe("ui.panels", "prompt", () => whatcode.ui.prompt("Plugin Test: type anything", { hint: "or cancel" }),
    (v) => v === null ? "cancelled, which is a fine answer" : "you typed " + v.length + " character(s)");
  return pick && prompt;
}

async function carefulNavigate() {
  await probe("editor.navigate", "save", () => whatcode.editor.save(), () => "saved the file being edited");
  const file = await whatcode.editor.getActiveFile();
  const path = file.ok ? file.value.path : null;
  if (file.ok && path) {
    // The file that is already open, so the screen stays as it is.
    await probe("editor.navigate", "open the file being edited", () => whatcode.editor.open(path), () => "opened " + file.value.name);
  } else {
    record("editor.navigate", "open the file being edited", has("editor.navigate") ? "wait" : "denied", "needs an open file that has a path, and editor.read to see it");
  }
}

async function carefulFiles() {
  const text = "Plugin Test wrote this at " + new Date().toISOString() + "\n";
  const w = await probe("fs.write", "write", () => whatcode.fs.write(PROBE_FILE, text), () => "wrote " + PROBE_FILE + " and the folder it needs");
  if (w && w.ok) {
    await probe("fs.read", "read back what was written", async () => {
      const r = await whatcode.fs.read(PROBE_FILE);
      return r.ok && r.value !== text ? wrong("internal", "the text changed on the way") : r;
    }, () => "the same text came back");
    await probe("fs.write", "delete a file", async () => {
      const r = await whatcode.fs.delete(PROBE_FILE);
      return r.ok && r.value !== true ? wrong("internal", "it said there was nothing to delete") : r;
    }, () => "deleted the file");
    await probe("fs.write", "delete what is not there", async () => {
      const r = await whatcode.fs.delete(PROBE_FILE);
      return r.ok && r.value !== false ? wrong("internal", "it said it deleted something") : r;
    }, () => "gives false");
    await probe("fs.write", "delete an empty folder", async () => {
      const r = await whatcode.fs.delete(PROBE_DIR);
      return r.ok && r.value !== true ? wrong("internal", "the folder was not there to delete") : r;
    }, () => "deleted " + PROBE_DIR);
  } else {
    const off = !w || (w.error && w.error.code === "permission_denied");
    for (const name of ["delete a file", "delete what is not there", "delete an empty folder"]) record("fs.write", name, off ? "denied" : "wait", off ? "off" : "needs write to work first");
    record("fs.read", "read back what was written", off ? "wait" : "wait", "needs fs.write to write the file first");
  }
}

async function carefulNet() {
  await probe("net.fetch", "GET example.com", () => whatcode.net.fetch("https://example.com/"), (a) => "status " + a.status + ", " + a.text.length + " characters from " + a.url);
  await probe("net.fetch", "HEAD example.com", () => whatcode.net.fetch("https://example.com/", { method: "HEAD" }), (a) => "status " + a.status + ", " + Object.keys(a.headers).length + " headers, no body: " + (a.text.length === 0));
}

async function carefulTerminal() {
  const word = "Plugin Test ran this";
  await probe("terminal.run", "run echo", async () => {
    const r = await whatcode.terminal.run({ program: "echo", args: [word], timeoutMs: 15000 });
    if (r.ok && (r.value.exit !== 0 || r.value.output.indexOf(word) < 0)) return wrong("internal", "exit " + r.value.exit + ", it printed " + clip(r.value.output, 40));
    return r;
  }, () => "ran echo, exit 0, and got its words back");
}

async function carefulClipboard() {
  const before = await whatcode.clipboard.readText();
  const sentinel = "Plugin Test clipboard " + Date.now();
  const w = await probe("clipboard.write", "writeText", () => whatcode.clipboard.writeText(sentinel), () => "copied one test line");
  await probe("clipboard.read", "readText", async () => {
    const r = await whatcode.clipboard.readText();
    return r.ok && w && w.ok && r.value !== sentinel ? wrong("internal", "read something other than what was copied") : r;
  }, (v) => v === null ? "nothing was on the clipboard" : v.length + " characters read back");
  // Puts back what was there, when it could be read.
  if (w && w.ok && before.ok && before.value !== null) await whatcode.clipboard.writeText(before.value);
  else if (w && w.ok) say("warn", "The clipboard held a test line, and what was there before could not be read to put it back.");
}

async function carefulNotifications() {
  const posted = await probe("notifications.post", "post, then cancel", async () => {
    const p = await whatcode.notifications.post({ key: "pt-test", title: "Plugin Test", text: "A test notification. It goes away by itself." });
    if (!p.ok) return p;
    return whatcode.notifications.cancel("pt-test");
  }, () => "showed a notification, then took it away");
  return posted;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function carefulAudio() {
  await probe("audio.play", "tone", () => whatcode.audio.tone("notice"), () => "played the notice sound");
  await probe("audio.play", "speak", () => whatcode.audio.speak("Plugin Test"), () => "read two words aloud");
  await wait(1500);
  await whatcode.audio.stop();
  const made = await probe("audio.record", "record, then stop", async () => {
    const r = await whatcode.audio.record(SOUND_FILE, { maxSeconds: 3 });
    if (!r.ok) return r;
    await wait(1500);
    return whatcode.audio.stopRecording();
  }, () => "recorded a moment of sound");
  if (made && made.ok) {
    await probe("audio.play", "play a file", () => whatcode.audio.play(SOUND_FILE), () => "played the recording");
    await wait(2000);
    await whatcode.audio.stop();
    await whatcode.fs.delete(SOUND_FILE);
  } else {
    record("audio.play", "play a file", has("audio.play") ? "wait" : "denied", has("audio.play") ? "needs a recording first" : "off");
  }
}

async function runCareful() {
  if (state.running) return;
  const go = await whatcode.ui.confirm(
    "These tests change things for a moment: a small file in a folder named " + PROBE_DIR + " that is deleted again, the clipboard (put back after), one request to example.com, one echo command, a notification, a save of the open file, a sound, two words read aloud, and a short microphone recording that is deleted again. Run them?",
    "Plugin Test: the careful tests");
  record("ui.panels", "confirm", go.ok ? "pass" : go.error.code === "permission_denied" ? "denied" : "fail", go.ok ? (go.value ? "you said yes" : "you said no, and nothing ran") : go.error.message);
  if (!go.ok || !go.value) {
    flash("PT: nothing was run");
    return markDirty();
  }
  state.running = true;
  try {
    await carefulUi();
    await carefulNavigate();
    await carefulFiles();
    await carefulNet();
    await carefulTerminal();
    await carefulClipboard();
    await carefulNotifications();
    await carefulAudio();
  } catch (e) {
    record("runtime", "careful tests", "fail", "threw: " + e);
  }
  state.running = false;
  const t = tally();
  say("info", "Careful tests done: " + summaryLine(t));
  flash("PT careful tests: " + summaryLine(t));
  await draw();
}

/** Writes a note, stages it, commits it, and offers to push. Asks before the commit and again before the push. */
async function commitTest() {
  const yes = await whatcode.ui.confirm(
    "This writes " + NOTE_FILE + " in the project, stages it and makes a commit named \"Plugin Test: test commit\". To take it back: git reset --soft HEAD~1 and delete the file.",
    "Plugin Test: commit a test file");
  if (!yes.ok || !yes.value) {
    record("git.write", "commit", yes.ok ? "wait" : yes.error.code === "permission_denied" ? "denied" : "fail", yes.ok ? "you said no, and nothing was done" : yes.error.message);
    return markDirty();
  }
  const note = "Plugin Test made this note at " + new Date().toISOString() + "\n";
  const w = await probe("fs.write", "write", () => whatcode.fs.write(NOTE_FILE, note), () => "wrote " + NOTE_FILE);
  if (!w || !w.ok) {
    record("git.write", "stage", "wait", "needs fs.write to write the note first: " + (w && w.error ? w.error.message : ""));
    return markDirty();
  }
  const staged = await probe("git.write", "stage", () => whatcode.git.stage([NOTE_FILE]), () => "staged " + NOTE_FILE);
  if (!staged || !staged.ok) return markDirty();
  const made = await probe("git.write", "commit", () => whatcode.git.commit("Plugin Test: test commit"), () => "made a commit");
  if (made && made.ok) {
    await probe("git.read", "log shows the commit", async () => {
      const l = await whatcode.git.log({ limit: 1 });
      return l.ok && (!l.value[0] || l.value[0].subject !== "Plugin Test: test commit") ? wrong("internal", "the newest commit is not the test commit") : l;
    }, (l) => "the newest commit is " + (l[0] ? l[0].hash.slice(0, 7) : "?"));
    const push = await whatcode.ui.confirm("Push the test commit too? You can say no: the commit stays on this phone.", "Plugin Test: push");
    if (push.ok && push.value) {
      // The app asks once more before it pushes. Never forced.
      await probe("git.write", "push (you are asked)", () => whatcode.git.push(), () => "pushed the current branch");
    } else {
      record("git.write", "push (you are asked)", "wait", "you did not push");
    }
  }
  flash("PT commit test done");
  markDirty();
}

/** Leaves marks on the open file, or takes them away when they are there. */
async function toggleMarks() {
  if (state.marksOn) {
    const r = await whatcode.editor.undecorate("pt-demo");
    if (r.ok) state.marksOn = false;
    record("editor.decorate", "marks that stay", r.ok ? "pass" : r.error.code === "permission_denied" ? "denied" : "fail", r.ok ? "took the marks away" : r.error.message);
    return flash(r.ok ? "PT took the marks away" : "PT: " + clip(r.error.message, 34));
  }
  /** @type {WhatCode.Decorations} */
  const marks = {
    gutter: [{ line: 1, kind: "info" }, { line: 2, kind: "success" }, { line: 3, kind: "warning" }, { line: 4, kind: "error" }, { line: 5, kind: "accent" }],
    notes: [{ line: 1, text: "Plugin Test: a note after the line", kind: "accent" }],
  };
  const f = await whatcode.editor.getActiveFile();
  if (f.ok && f.value.length > 0) marks.highlights = [{ start: 0, end: Math.min(12, f.value.length), kind: "info" }];
  const r = await whatcode.editor.decorate("pt-demo", marks);
  if (r.ok) state.marksOn = true;
  record("editor.decorate", "marks that stay", r.ok ? "pass" : r.error.code === "permission_denied" ? "denied" : r.error.code === "unavailable" ? "wait" : "fail", r.ok ? "drew marks; run the command again to take them away" : r.error.message);
  flash(r.ok ? "PT drew marks (run it again to remove)" : "PT: " + clip(r.error.message, 34));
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
    await testNavigate();
    await testDecorate();
    await testSettings();
    await testFilesRead();
    await testFilesWriteRefusals();
    await testNetRefusals();
    await testTerminalRefusals();
    await testGit();
    await testSecrets();
    await testNotificationRefusals();
    await testTools();
    await testScreens();
    await testAudioRefusals();
    await testAssistant();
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
    "Suggestions asked for: " + state.counts.completions,
    "Explanations asked for: " + state.counts.hovers + (state.last.hover ? " (last \"" + clip(state.last.hover, 20) + "\")" : ""),
    "Taps on this plugin's screens: " + state.counts.actions,
    "Changes to the tool list: " + state.counts.toolChanges,
    "Assistant tool runs: " + state.counts.toolRuns,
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
    { type: "text", text: "Tests that change things", style: "heading" },
    { type: "text", text: "Each asks you first. The careful tests write and delete a small file, use the clipboard, call example.com and run echo.", tone: "muted", style: "caption" },
    {
      type: "row",
      children: [
        { type: "button", label: "Careful tests", action: "careful", icon: "run", enabled: !state.running },
        { type: "button", label: "Commit test", action: "commit", icon: "git" },
        { type: "button", label: state.marksOn ? "Remove marks" : "Marks", action: "marks", icon: "code" },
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
        { type: "text", text: MARK[worst] + " " + perm, style: "heading", tone: TONE[worst] },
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

/** The screen that plugin.json lists under "screen": each page is a screen with the page's id. */
async function showToolScreen() {
  const a = await whatcode.ui.setScreen({ id: "overview", title: "Overview", body: panelBody() });
  if (!a.ok) return a;
  return whatcode.ui.setScreen({ id: "results", title: "Results", body: reportBody() });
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
        { type: "row", gap: 4, children: ICONS.slice(32, 40).map((icon) => ({ type: "icon", icon, label: icon })) },
        { type: "row", gap: 4, children: ICONS.slice(40, 48).map((icon) => ({ type: "icon", icon, label: icon })) },
        { type: "row", gap: 4, children: ICONS.slice(48, 56).map((icon) => ({ type: "icon", icon, label: icon })) },
        { type: "row", gap: 4, children: ICONS.slice(56).map((icon) => ({ type: "icon", icon, label: icon })) },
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
      { type: "tree", nodes: [
        { id: "t-root", title: "A tree that opens and closes", icon: "folder", expanded: true, children: [
          { id: "t-leaf", title: "A leaf to tap", icon: "file", action: "w-tree" },
          { id: "t-branch", title: "A branch", icon: "folder", children: [{ id: "t-deep", title: "Deeper", icon: "file", action: "w-tree" }] },
        ] },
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
  await probe("ui.panels", "own screen in the tool list", () => showToolScreen(), () => "drew both pages; open Plugin Test in the list of tools");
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

  // Suggestions and explanations are questions, not actions: they come on every keystroke and every rest of a finger,
  // so these answer fast, answer only for words that start with pt (or whatcode, for a hover), and are not saved.
  const complete = await whatcode.hooks.on("completion.request", (event) => {
    state.counts.completions++;
    markDirty();
    if (!event.prefix || event.prefix.toLowerCase().indexOf("pt") !== 0) return { items: [] };
    return {
      items: [
        { label: "ptestHello", insert: "ptestHello()", detail: "Plugin Test suggestion", kind: "function" },
        { label: "ptestValue", detail: "Plugin Test suggestion", kind: "constant" },
      ],
    };
  });
  state.hooked["completion.request"] = complete.ok ? { ok: true } : { ok: false, denied: complete.error.code === "permission_denied", message: complete.error.message };

  const hover = await whatcode.hooks.on("hover.request", (event) => {
    state.counts.hovers++;
    state.last.hover = event.word;
    markDirty();
    if (!/^(pt|whatcode)/i.test(event.word || "")) return;
    return { title: "Plugin Test", text: "You rested on \"" + clip(event.word, 30) + "\" at line " + event.line + " of " + event.file.name + "." };
  });
  state.hooked["hover.request"] = hover.ok ? { ok: true } : { ok: false, denied: hover.error.code === "permission_denied", message: hover.error.message };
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
  state.counts = { events: {}, saves: 0, edits: 0, commands: 0, completions: 0, hovers: 0, pageMessages: 0, actions: 0, toolChanges: 0, toolRuns: 0 };
  state.last = { save: "", edit: "", command: "", hover: "", action: "", run: "" };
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
    "pt.careful": runCareful,
    "pt.git": commitTest,
    "pt.marks": toggleMarks,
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
    case "careful": return runCareful();
    case "commit": return commitTest();
    case "marks": return toggleMarks();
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
  whatcode.tools.onChange((tools) => {
    state.counts.toolChanges++;
    record("tools", "onChange", "pass", "told of " + tools.filter((t) => t.on).length + " tools that are on");
    markDirty();
  });
  await showKeys();
  await draw();
  schedule();

  say("info", "Plugin Test " + whatcode.plugin.version + " started. api " + whatcode.api + ".");
  if (settings.runOnStartup) await runAll();
}

main();
