# Changelog

All notable changes to Plugin Test, the [WhatCode](https://github.com/WhatCode-Foundation/WhatCode) plugin that tries every permission of plugin API 1 and reports what worked.

## 0.4.0 (2026-12-30)

Matches plugin SDK 0.9.0.

- **New icons** on the Widgets screen: `copy`, `cut`, `trash`, `rename`, `info`, `share`, `compress` and `eye`
- **Plugin icons**: replaces the app’s `info` icon while the plugin is on

## 0.3.0 (2026-12-29)

Matches plugin SDK 0.8.0, 33 permissions in all.

- **New permissions declared and tested**: `audio.play`, `audio.record`, `ui.screens` and `assistant.extend`
- **A screen of its own** in the list of tools, with Overview and Results pages, and a **setup page**
- **Tools**: lists which tools are on and counts changes
- A tree and the newer icons on the Widgets screen, and screen colors in the theme

## 0.2.0 (2026-12-18)

Tests every permission, 29 in all, to match plugin SDK 0.2.0.

- **New permissions declared**: `editor.navigate`, `editor.decorate`, `editor.complete`, `clipboard.read`, `clipboard.write`, `git.read`, `git.write`, `secrets` and `notifications.post`
- **Real tests for permissions that were only declared**: `fs.read`, `fs.write`, `terminal.run` and `net.fetch` now use their calls instead of showing "no call in API 1"
- **Suggestions and explanations**: answers with two suggestions for a word that starts with `pt`, and explains words that start with `pt` or `whatcode`, in JavaScript and Markdown files
- **Refusal tests**: paths outside the project, Git's own folder, programs and sites that are not on its lists, and texts that are not allowed must each be turned away, and pass when they are
- **Tests that change things only run when you ask, after a question**:
  - **Plugin Test: run the tests that change things** writes and deletes a small file, uses the clipboard and puts it back, makes one request to `example.com`, runs `echo`, shows a notification and saves the open file
  - **Plugin Test: commit a test file** writes a note, stages and commits it, and asks before it pushes
  - **Plugin Test: mark up the open file** leaves marks on the file until it is run again
- A panel row of buttons for those commands, and counters for the suggestions and explanations asked for
- `whatcode.d.ts` is now the SDK's own, version 0.2.0

## 0.1.0 (2026-12-15)

- First version: declares the 21 permissions that had calls or data in the plugin API at the time, with tests for the editor, settings, panels, screens, a web page, keys, the status bar, storage, settings of its own, timers and the log, plus a theme, a snippet, two tasks and a language server
