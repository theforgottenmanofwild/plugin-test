// A plugin to start from. It adds a command, follows saves in the editor, keeps a count, and shows the count in a panel.
//
// The only way out of a plugin is the global `whatcode`. There is no DOM, no Node and no fetch here. Everything the
// plugin may use is listed in plugin.json, and the app reads that list before this file runs.
//
// A call that is not allowed does not throw. It resolves to { ok: false, error: { code, message, permission? } }, so
// every call below checks `ok`. Permissions marked "slack" can be switched off by the person, and the plugin has to go
// on working without them: the editor.read and editor.events permissions of this plugin are slack, so the command still
// runs and the panel still shows when they are off.

/** What the plugin keeps between runs, under one key of its own storage. */
let stats = { saves: 0, last: "" };

async function loadStats() {
  const stored = await whatcode.storage.get("stats");
  const saved = /** @type {{ saves?: unknown, last?: unknown } | null} */ (stored.ok ? stored.value : null);
  if (saved && typeof saved.saves === "number") {
    stats = { saves: saved.saves, last: String(saved.last || "") };
  }
}

async function saveStats() {
  const result = await whatcode.storage.set("stats", stats);
  if (!result.ok) console.warn("The count could not be kept:", result.error.message);
}

/**
 * The panel is described as data. The app draws it with its own colors and icons.
 * @returns {WhatCode.UiNode}
 */
function panelBody() {
  return {
    type: "column",
    gap: 8,
    children: [
      { type: "text", text: "Saves counted: " + stats.saves, style: "heading" },
      { type: "text", text: stats.last ? "Last saved: " + stats.last : "Nothing saved yet.", tone: "muted" },
      {
        type: "text",
        tone: "muted",
        text: whatcode.permissions.has("editor.events")
          ? "Following the editor."
          : "Following the editor is switched off, so the count stays where it is.",
      },
      { type: "button", label: "Reset the count", action: "reset" },
    ],
  };
}

async function showPanel() {
  const result = await whatcode.ui.setPanel({ id: "stats", title: "Template", icon: "plugins", body: panelBody() });
  if (!result.ok) console.error("The panel could not be shown:", result.error.message);
}

/** The pages of the screen that plugin.json lists under "screen": each is a screen with the page's id. */
async function showScreen() {
  await whatcode.ui.setScreen({ id: "count", title: "Count", body: panelBody() });
  await whatcode.ui.setScreen({ id: "about", title: "About", body: { type: "text", text: "A plugin made from the template." } });
}

/** The command listed in plugin.json under the id "template.hello". */
async function sayHello() {
  const greeting = await whatcode.config.get("greeting");
  let line = greeting.ok ? String(greeting.value) : "Hello";
  const file = await whatcode.editor.getActiveFile();
  if (file.ok) line += " from " + file.value.name;
  else if (file.error.code === "permission_denied") line += " (reading the open file is switched off)";
  console.log(line);
}

async function main() {
  await loadStats();

  // The command has to be listed in plugin.json before the plugin can register a function for it.
  await whatcode.commands.register("template.hello", sayHello);

  // Ask for events at the top of the script, so that the one that started the plugin is not missed. Without the
  // permission this resolves to { ok: false } and the plugin goes on without events.
  const following = await whatcode.editor.on("file.saved", async (event) => {
    stats.saves += 1;
    stats.last = event.file.name;
    await saveStats();
    await showPanel();
    await showScreen();
  });
  if (!following.ok) console.info("Not following saves:", following.error.message);

  // Called when the person taps a button of the panel.
  whatcode.ui.onAction(async (event) => {
    if (event.action === "reset") {
      stats = { saves: 0, last: "" };
      await saveStats();
      await showPanel();
      await showScreen();
    }
  });

  await showPanel();
  await showScreen();
}

main();
