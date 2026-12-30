# Changelog

All notable changes to `whatcode-plugin-sdk`, the TypeScript definitions and starter template for [WhatCode](https://github.com/WhatCode-Foundation/WhatCode) plugins. Every release describes API version 1.

## 0.9.0 (2026-12-30)

- **Icons**: `copy`, `cut`, `trash`, `rename`, `info`, `share`, `compress` and `eye` added to `IconName`
- **Plugin icons**: `contributes.icons` in `plugin.json` replaces the app's icons

These are additions only.

## 0.8.0 (2026-12-29)

- **Own screen**: `screen` in `plugin.json` adds a screen with side bar pages to the list of tools
- **Tools**: `whatcode.tools.list` and `onChange` say which tools are on
- **Setup step**: `setup` in `plugin.json` offers a page of the plugin's settings after install and when setup is run again
- **Icons**: `spark` added to `IconName`

These are additions only. Older versions of the app ignore `screen` and `setup`.

## 0.7.0 (2026-12-27)

- **Screens**: `whatcode.screens.read`, `press`, `type`, `set` and `remove`, under the new `ui.screens` permission
- **Audio**: `whatcode.audio.play`, `record` and `stopRecording`; recording needs the new `audio.record` permission
- **plugin.json**: `alters` lists the screens a plugin draws on, and `prerequisites` the plugins it needs

## 0.6.0 (2026-12-27)

- **Assistant**: `whatcode.assistant.addTool`, `addSkill` and `remove`, under the new `assistant.extend` permission
- **Audio**: `whatcode.audio.speak`, `tone` and `stop`, under the new `audio.play` permission. Older versions of the app refuse a plugin that asks for it
- **Icons**: `api` and `schema` are added to `IconName`

## 0.5.0 (2026-12-25)

- **Theme types**: `Theme`, `ThemeFile`, `ThemeColorName` and `SyntaxRoleName`, for `contributes.themes` and theme files
- **Screen colors**: a theme can set `colors` for the light and the dark theme
- **Settings sections**: `themes`, the person's own themes, is a `SettingsSection`

## 0.4.0 (2026-12-25)

- **Settings sections**: `SettingsSection`, the names that `settings.get` and `settings.set` take
- **Narrower settings permissions**: the scope of `settings.read` and `settings.write` in `plugin.json` can be a list of those sections. `"app"` still means all of them
- **Themes**: a plugin can bring up to 50, instead of 10

Older versions of the app refuse a plugin with a list of sections or more than 10 themes.

## 0.3.0 (2026-12-23)

- **Trees**: `UiTree` and `UiTreeNode`, a list whose entries open and close, up to 8 levels deep
- **Icons**: `more_vert`, `back`, `chevron_right`, `chevron_down`, `bookmark`, `bookmark_next` and `bookmark_previous` in `IconName`

## 0.2.0 (2026-12-18)

Types for the calls that reach outside the editor, each under its own permission:

- **Terminal**: `terminal.run({ program, args, cwd, timeoutMs })`, and the shape of its answer (`exit`, `output`, `truncated`, `timedOut`)
- **Clipboard**: `clipboard.readText()` and `clipboard.writeText(text)`
- **Git**: `git.status()`, `git.branches()`, `git.log()`, `git.diff()`, `git.stage()`, `git.commit()` and `git.push()`
- **Secrets**: `secrets.get`, `set`, `delete` and `keys`
- **Notifications**: `notifications.post()` and `notifications.cancel()`

Also in the definitions since 0.1.0: the dialogs `ui.confirm`, `ui.prompt` and `ui.pick`, project files (`fs`), the internet (`net.fetch`), and the editor calls that open files, go to a line, save, mark up files, and add completions and hover explanations.

## 0.1.0 (2026-12-15)

- First release on npm, under the MIT license
- `whatcode.d.ts` with the types of the plugin API
- A starter template in `template/` that passes type checking
