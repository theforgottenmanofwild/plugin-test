# Plugin Test

A [WhatCode](https://github.com/WhatCode-Foundation/WhatCode) plugin that declares every permission of plugin API 1 (all 33) and reports what worked. Use it to see the permission review, the plugin's page and the plugin list, and to check that each call of the API does what its types say.

## What to try

1. Install it and read the permission review. Strong permissions (`terminal.run`, `net.fetch`, `git.write`, `clipboard.read`, `settings.write` and others) show their warnings.
2. Open the **Plugin Test** panel in the sidebar, then open a file and type, select, scroll and save.
3. Tap **Report**, **Widgets** and **Web page**.
4. Switch some permissions off on the plugin's page and tap **Run all tests**: they show as off, which is a fine answer.
5. In a JavaScript or Markdown file, type a word that starts with `pt` for two suggestions, and rest a finger on a word that starts with `pt` or `whatcode` for an explanation.

Results are marked: passed, failed, waiting for you, off, or only declared.

## What runs on its own

Everything that only reads, or that must be turned away: project files and folders, Git status, branches, history and diffs, secrets (its own encrypted store), the editor's calls to move the cursor and mark up a file (put back at once), and a set of calls with bad arguments, paths outside the project, programs and sites that are not on its lists, and texts that are not allowed. Each of those has to be refused, and passes when it is.

## What runs only when you ask

These change something for a moment, and each asks you first.

- **Plugin Test: run the tests that change things** writes, reads back and deletes a small file in `.plugin-test-probe`, copies a test line to the clipboard (and puts back what was there), makes one request to `example.com`, runs `echo` once (you see the whole command first), shows a notification, saves the open file, and tries the message, list and text questions.
- **Plugin Test: commit a test file** writes `.plugin-test-note.txt`, stages it and commits it, then asks whether to push. To take the commit back: `git reset --soft HEAD~1` and delete the file.
- **Plugin Test: mark up the open file** leaves marks and a note on the file until you run it again.
- **Plugin Test: insert a test line** and **make the selection upper case** change the open file, and undo takes them back.

## Matches plugin SDK 0.9.0

Sounds and recording (`audio`), reading and drawing over screens (`ui.screens`), a tool and a skill for the assistant, the list of tools, a screen of its own in that list, a setup page, trees, theme colors and a replacement for the app’s `info` icon. The `whatcode.d.ts` here is the SDK's own.

## Load it from a folder

Use WhatCode's developer option to load a plugin from a folder and pick this one.
whatcode-verify-9cf4c1d54198049e2b52ac3786519535de818c7e373b9509fc694b5ced6655ec
