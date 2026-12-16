// Type definitions for the `whatcode` API that plugins use (api version 1).
//
// Put this file next to a plugin's main script and add `/// <reference path="whatcode.d.ts" />` at the top of the
// script (or list it in jsconfig.json) to get completion and checking in the editor. It describes the script that builds
// a plugin's world (app/src/main/assets/plugins/prelude.js) and the permission, event, hook, icon and error names of the
// app. A unit test (PluginSdkTypesTest) fails when they differ, so a change to the API has to change this file too.
// The plugin-sdk folder also holds the template that "Load as plugin" in the file explorer starts a plugin from.
//
// A plugin runs in a bare JavaScript context: there is no DOM, no Node and no fetch, and the only way out is `whatcode`.
// Leave the "dom" library out of jsconfig.json or tsconfig.json, so that nothing that is not there is offered.
//
// Every call of the API gives a Promise that resolves (it never rejects) to a Result: { ok: true, value } or
// { ok: false, error: { code, message, permission? } }. A call that a missing or switched-off permission turns away
// comes back as { ok: false, error: { code: "permission_denied", permission, message } }; it does not throw.

declare namespace WhatCode {
  /** Any value that can be written as JSON. */
  type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

  /** What a permission in plugin.json can be called. */
  type PermissionName =
    | "editor.read"
    | "editor.edit"
    | "editor.events"
    | "editor.intercept"
    | "fs.read"
    | "fs.write"
    | "terminal.run"
    | "net.fetch"
    | "ui.commands"
    | "ui.panels"
    | "ui.webview"
    | "ui.keys"
    | "ui.status"
    | "ui.theme"
    | "settings.read"
    | "settings.write"
    | "config.snippets"
    | "config.tasks"
    | "config.lsp"
    | "app.override";

  /**
   * Why a call did not work:
   * permission_denied (the permission is not declared, is switched off, was not approved, or its scope is too narrow),
   * invalid_argument (an argument is missing or of the wrong kind), not_declared (the thing is not in plugin.json),
   * unavailable (what was asked for is not there right now, such as an open file), stale (the file changed since the
   * version that was named), read_only (the file is open read-only), quota_exceeded (the plugin's storage is full),
   * unknown_method (the app has no call of that name) and internal (the app failed while doing it).
   */
  type ErrorCode =
    | "permission_denied"
    | "invalid_argument"
    | "not_declared"
    | "unavailable"
    | "stale"
    | "read_only"
    | "quota_exceeded"
    | "unknown_method"
    | "internal";

  interface Failure {
    code: ErrorCode;
    message: string;
    /** The permission that is missing, for permission_denied. */
    permission?: PermissionName;
  }

  type Result<T> = { ok: true; value: T } | { ok: false; error: Failure };

  /** The plugin, as plugin.json names it. */
  interface PluginInfo {
    readonly id: string;
    readonly name: string;
    readonly version: string;
  }

  // ---------------------------------------------------------------- the editor

  /** An open file as it is named in answers and events. [id] stays the same for as long as the file stays open. */
  interface FileRef {
    id: number;
    name: string;
    path: string | null;
    language: string;
  }

  /** Names the file a call is about (the file being edited when left out) and the version of its text that the plugin has read. */
  interface FileOptions {
    /** The id of an open file. A file other than the one being edited needs the scope "open". */
    file?: number;
    /** A call is refused with "stale" when the text has changed since this version. */
    version?: number;
  }

  /** The file being edited. */
  interface ActiveFile {
    id: number;
    version: number;
    name: string;
    path: string | null;
    language: string;
    text: string;
    modified: boolean;
    length: number;
  }

  interface OpenFile extends FileRef {
    modified: boolean;
    readOnly: boolean;
    active: boolean;
  }

  interface TextOfFile {
    file: FileRef;
    text: string;
    version: number;
    length: number;
  }

  /** Offsets count UTF-16 units, as the positions of a JavaScript string do. Lines and columns count from 1. */
  interface Selection {
    file: FileRef;
    anchor: number;
    head: number;
    start: number;
    end: number;
    line: number;
    column: number;
    version: number;
    /** The selected text, or null when it is very long. */
    text: string | null;
  }

  /** [text] in place of the characters from [start] up to [end] (an insertion when [end] is left out). */
  interface TextEdit {
    start: number;
    end?: number;
    text: string;
  }

  interface EditDone {
    version: number;
    length: number;
  }

  interface EditorEventBase {
    name: EditorEventName;
    file: FileRef;
    /** True when the file is the one being edited. */
    active: boolean;
  }

  interface TextChangedEvent extends EditorEventBase {
    version: number;
    /** Where the change starts, how many characters went and how many came. Not there when the whole text was read again. */
    start?: number;
    removed?: number;
    added?: number;
    /** The new text, or null when it is very long. */
    text?: string | null;
    /** The id of the plugin that made the change, or null when the person did. */
    by?: string | null;
    /** True when the whole text was read again from the file. */
    reloaded?: true;
  }

  interface FileRenamedEvent extends EditorEventBase {
    from: { name: string; path: string | null };
  }

  interface CursorMovedEvent extends EditorEventBase {
    offset: number;
    line: number;
    column: number;
  }

  interface SelectionChangedEvent extends EditorEventBase {
    anchor: number;
    head: number;
    start: number;
    end: number;
  }

  interface ViewScrolledEvent extends EditorEventBase {
    firstLine: number;
    lastLine: number;
  }

  interface FoldsChangedEvent extends EditorEventBase {
    folded: number;
  }

  /** The lines that have a bookmark or a breakpoint, counting from 1. */
  interface MarksChangedEvent extends EditorEventBase {
    lines: number[];
  }

  /** The events of the editor, by name, with what each one carries. All need the permission "editor.events". */
  interface EditorEventMap {
    "file.opened": EditorEventBase;
    "file.closed": EditorEventBase;
    "file.activated": EditorEventBase;
    "file.saved": EditorEventBase;
    "file.renamed": FileRenamedEvent;
    "text.changed": TextChangedEvent;
    "cursor.moved": CursorMovedEvent;
    "selection.changed": SelectionChangedEvent;
    "view.scrolled": ViewScrolledEvent;
    "editor.focused": EditorEventBase;
    "editor.blurred": EditorEventBase;
    "folds.changed": FoldsChangedEvent;
    "bookmarks.changed": MarksChangedEvent;
    "breakpoints.changed": MarksChangedEvent;
  }

  type EditorEventName = keyof EditorEventMap;

  type EditorListener<N extends EditorEventName> = (event: EditorEventMap[N]) => void | Promise<void>;

  // ---------------------------------------------------------------- hooks

  /** What the person is doing when a "text.edit" hook is asked. */
  type EditKind = "paste" | "cut" | "replaceAll" | "textTool";

  interface HookFileEvent {
    file: FileRef;
    active: boolean;
    version: number;
    length: number;
  }

  /** A file is about to be saved. [text] is there when the plugin may read the file and it is not very long. */
  interface SaveHookEvent extends HookFileEvent {
    reason: "manual" | "autosave";
    text?: string;
  }

  /** A piece of an edit that is about to happen. */
  interface HookEdit {
    start: number;
    end: number;
    added: number;
    text?: string;
  }

  /** [edits] is null when it cannot be told in advance (several cursors); the edit can then only be cancelled. */
  interface EditHookEvent extends HookFileEvent {
    kind: EditKind;
    edits: HookEdit[] | null;
  }

  interface CommandHookEvent {
    command: string;
    title: string;
  }

  /** The actions that can be stepped into, by name, with what the function is told. */
  interface HookEventMap {
    "file.save": SaveHookEvent;
    "text.edit": EditHookEvent;
    "command.run": CommandHookEvent;
  }

  type HookName = keyof HookEventMap;

  /** Stops the action. */
  interface HookCancel {
    cancel: true;
    reason?: string;
  }

  /** Changes a save or an edit by making these edits (needs "editor.edit"). */
  interface HookEdits {
    edits: TextEdit[];
  }

  /** Runs another command in place of the one that was chosen. */
  interface HookCommand {
    command: string;
  }

  /** What a function may return for each hook. Returning nothing lets the action happen as it is. */
  interface HookAnswers {
    "file.save": HookCancel | HookEdits;
    "text.edit": HookCancel | HookEdits;
    "command.run": HookCancel | HookCommand;
  }

  type HookHandler<N extends HookName> = (event: HookEventMap[N]) => HookAnswers[N] | void | Promise<HookAnswers[N] | void>;

  // ---------------------------------------------------------------- screens

  /** The icons of the app. */
  type IconName =
    | "previous"
    | "next"
    | "close"
    | "settings"
    | "replace"
    | "replace_all"
    | "up"
    | "down"
    | "tab"
    | "find"
    | "undo"
    | "redo"
    | "save"
    | "move_up"
    | "move_down"
    | "copy_down"
    | "delete_line"
    | "match"
    | "expand"
    | "wrap_tag"
    | "menu"
    | "files"
    | "folder"
    | "file"
    | "code"
    | "terminal"
    | "run"
    | "git"
    | "commands"
    | "plugins"
    | "plus"
    | "view_detailed"
    | "view_compact"
    | "view_grid"
    | "hidden"
    | "sort_name"
    | "sort_size"
    | "sort_date"
    | "sort_desc";

  /** How strongly something is drawn. The colors are the app's own; a plugin never names one. */
  type Tone = "default" | "muted" | "accent" | "danger" | "success";

  type TextStyle = "body" | "title" | "heading" | "caption" | "code";

  type ButtonKind = "normal" | "primary" | "danger";

  /** A piece of a panel or a screen. A plain string stands for a text. */
  type UiNode =
    | string
    | UiColumn
    | UiRow
    | UiCard
    | UiText
    | UiIcon
    | UiButton
    | UiInput
    | UiSwitch
    | UiChoice
    | UiList
    | UiProgress
    | UiDivider
    | UiSpacer;

  interface UiColumn {
    type: "column";
    children?: UiNode[];
    gap?: number;
  }

  interface UiRow {
    type: "row";
    children?: UiNode[];
    gap?: number;
  }

  interface UiCard {
    type: "card";
    children?: UiNode[];
    gap?: number;
  }

  interface UiText {
    type: "text";
    text: string;
    style?: TextStyle;
    tone?: Tone;
  }

  interface UiIcon {
    type: "icon";
    icon: IconName;
    tone?: Tone;
    label?: string;
  }

  /** Tells onAction the [action] when it is tapped. */
  interface UiButton {
    type: "button";
    label: string;
    action: string;
    icon?: IconName;
    kind?: ButtonKind;
    enabled?: boolean;
  }

  /** A field the person types in. Its value reaches onAction in `values`, under [id]. */
  interface UiInput {
    type: "input";
    id: string;
    label?: string;
    value?: string;
    hint?: string;
    lines?: number;
    /** Told to onAction when the person presses Done. */
    action?: string;
  }

  interface UiSwitch {
    type: "switch";
    id: string;
    label: string;
    value?: boolean;
    action?: string;
  }

  interface UiChoiceOption {
    value: string;
    label: string;
  }

  interface UiChoice {
    type: "choice";
    id: string;
    label?: string;
    options: Array<string | UiChoiceOption>;
    value?: string;
    action?: string;
  }

  interface UiListItem {
    /** Names the item in onAction. The position in the list when left out. */
    id?: string;
    title: string;
    subtitle?: string;
    icon?: IconName;
    action?: string;
  }

  interface UiList {
    type: "list";
    items: UiListItem[];
  }

  /** A bar. [value] is from 0 to 1, or left out when it is not known how far it is. */
  interface UiProgress {
    type: "progress";
    value?: number;
    label?: string;
  }

  interface UiDivider {
    type: "divider";
  }

  interface UiSpacer {
    type: "spacer";
    size?: number;
  }

  /** A panel in the sidebar. Needs "ui.panels". */
  interface PanelSpec {
    id: string;
    title: string;
    icon?: IconName;
    body: UiNode;
  }

  /** A screen of its own, drawn by the app from [body]. Needs "ui.panels". */
  interface ScreenBodySpec {
    id: string;
    title: string;
    body: UiNode;
  }

  /** A screen that shows a page of the plugin's own (a .html file inside the plugin) in a sandboxed web view. Also needs "ui.webview". */
  interface ScreenPageSpec {
    id: string;
    title: string;
    page: string;
  }

  type ScreenSpec = ScreenBodySpec | ScreenPageSpec;

  /** A button in the row of keys above the keyboard. It needs a [label] or an [icon]. Needs "ui.keys". */
  interface KeySpec {
    id: string;
    label?: string;
    icon?: IconName;
    description: string;
    /** Told to onAction when the key is tapped. The key's id when left out. */
    action?: string;
  }

  /** An item in the status bar. Needs "ui.status". */
  interface StatusSpec {
    id: string;
    text: string;
    tooltip?: string;
    tone?: Tone;
    action?: string;
    priority?: number;
  }

  /** What the person did with a piece of the plugin's screen. */
  interface UiAction {
    action: string;
    kind: "panel" | "screen" | "key" | "status";
    /** The id of the panel, screen, key or status item. */
    source: string;
    /** The id of the list item that was tapped, or null. */
    item: string | null;
    /** The value of every field of the screen: text for an input or a choice, true or false for a switch. */
    values: { [fieldId: string]: string | boolean };
  }

  interface PageMessage {
    screen: string;
    data: Json;
  }

  // ---------------------------------------------------------------- settings and storage

  /** The value of a setting: a switch, a whole number, a line of text or a choice. */
  type ConfigValue = boolean | number | string;

  type ConfigValues = { [key: string]: ConfigValue };

  // ---------------------------------------------------------------- the API

  interface PermissionsApi {
    /** True while the permission is in force: declared, the plugin is on, and (for a slack one) its switch is on. */
    has(name: PermissionName): boolean;
  }

  interface CommandsApi {
    /** Gives the app the function that runs when the command is chosen. The command must be listed in plugin.json. Needs "ui.commands". */
    register(id: string, handler: () => void | Promise<void>): Promise<Result<null>>;
  }

  interface EditorApi {
    /** The file being edited. Needs "editor.read". */
    getActiveFile(): Promise<Result<ActiveFile>>;
    /** Every open file. Needs "editor.read" with the scope "open". */
    getOpenFiles(): Promise<Result<OpenFile[]>>;
    /** The text of the file being edited, or of the file in options.file. Needs "editor.read". */
    getText(options?: FileOptions): Promise<Result<TextOfFile>>;
    getSelection(options?: FileOptions): Promise<Result<Selection>>;
    /** Selects from start to end (the cursor goes to end; end is start when left out). Needs "editor.edit". */
    setSelection(start: number, end?: number, options?: FileOptions): Promise<Result<null>>;
    /** Makes the edits as one undo step. With options.version it is refused with "stale" if the file changed since. Needs "editor.edit". */
    edit(edits: TextEdit[], options?: FileOptions): Promise<Result<EditDone>>;
    replaceSelection(text: string, options?: FileOptions): Promise<Result<EditDone>>;
    /** Calls the listener each time the event happens. Needs "editor.events". Ask at the top of the main script, so that the event that started the plugin is not missed. */
    on<N extends EditorEventName>(name: N, listener: EditorListener<N>): Promise<Result<null>>;
    /** Stops calling the listener, or every listener of the event when none is given. */
    off<N extends EditorEventName>(name: N, listener?: EditorListener<N>): Promise<Result<null>>;
  }

  interface HooksApi {
    /**
     * Calls the function before the action happens, and uses what it returns. "file.save" and "text.edit" need
     * "editor.intercept", "command.run" needs "app.override". A function that does not answer in time is passed over.
     */
    on<N extends HookName>(name: N, handler: HookHandler<N>): Promise<Result<null>>;
    off(name: HookName): Promise<Result<null>>;
  }

  interface UiApi {
    /** Makes or replaces a panel in the sidebar. Needs "ui.panels". */
    setPanel(spec: PanelSpec): Promise<Result<null>>;
    removePanel(id: string): Promise<Result<null>>;
    setScreen(spec: ScreenSpec): Promise<Result<null>>;
    removeScreen(id: string): Promise<Result<null>>;
    openScreen(id: string): Promise<Result<null>>;
    /** Sends data to the page of a screen that is open. */
    postToPage(id: string, data?: Json): Promise<Result<null>>;
    setKey(spec: KeySpec): Promise<Result<null>>;
    removeKey(id: string): Promise<Result<null>>;
    setStatus(spec: StatusSpec): Promise<Result<null>>;
    removeStatus(id: string): Promise<Result<null>>;
    /** Calls the function when the person taps a button, key or item, or presses Done in a field. Setting it again replaces it. */
    onAction(handler: ((event: UiAction) => void | Promise<void>) | null): void;
    /** Calls the function when the page of a screen sends a message. */
    onPageMessage(handler: ((message: PageMessage) => void | Promise<void>) | null): void;
  }

  /** What the plugin keeps: any JSON value under a text key, within a quota. It needs no permission. */
  interface StorageApi {
    /** The value of the key, or null when there is none. */
    get(key: string): Promise<Result<Json>>;
    /** Keeps the value. It resolves with "quota_exceeded" when the value or the plugin's storage is too large. */
    set(key: string, value: Json): Promise<Result<null>>;
    /** True when there was a value to delete. */
    delete(key: string): Promise<Result<boolean>>;
    /** The keys that start with the prefix (all of them without one), in order. */
    keys(prefix?: string): Promise<Result<string[]>>;
    /** Deletes everything; the answer is how many keys went. */
    clear(): Promise<Result<number>>;
  }

  /** The plugin's own settings, as "settings" in plugin.json declares them. The app draws their page. */
  interface ConfigApi {
    get(key: string): Promise<Result<ConfigValue>>;
    all(): Promise<Result<ConfigValues>>;
    set(key: string, value: ConfigValue): Promise<Result<null>>;
    /** Calls the function with all the values when the person changes a setting. */
    onChange(handler: ((values: ConfigValues) => void | Promise<void>) | null): void;
  }

  /** The app's settings, by the sections a settings backup has. */
  interface SettingsApi {
    /** What was changed, by section and key. Anything that is not there is at its default. Needs "settings.read". */
    list(): Promise<Result<{ [section: string]: ConfigValues }>>;
    get(section: string, key: string): Promise<Result<ConfigValue | null>>;
    /** A value of null puts the setting back to its default. Needs "settings.write". */
    set(section: string, key: string, value: ConfigValue | null): Promise<Result<null>>;
  }

  interface LogApi {
    debug(...args: unknown[]): void;
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
  }

  interface ConsoleApi {
    log(...args: unknown[]): void;
    info(...args: unknown[]): void;
    debug(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
  }

  /** Everything a plugin can reach. */
  interface Api {
    /** The version of the API that this app speaks. */
    readonly api: 1;
    readonly plugin: PluginInfo;
    readonly permissions: PermissionsApi;
    readonly commands: CommandsApi;
    readonly editor: EditorApi;
    readonly hooks: HooksApi;
    readonly ui: UiApi;
    readonly storage: StorageApi;
    readonly config: ConfigApi;
    readonly settings: SettingsApi;
    readonly log: LogApi;
  }
}

declare const whatcode: WhatCode.Api;

/** Lines written here go to the plugin's log screen. */
declare const console: WhatCode.ConsoleApi;

declare function setTimeout(handler: (...args: any[]) => void, delay?: number, ...args: any[]): number;
declare function setInterval(handler: (...args: any[]) => void, delay?: number, ...args: any[]): number;
declare function clearTimeout(id: number | undefined): void;
declare function clearInterval(id: number | undefined): void;
declare function queueMicrotask(callback: () => void): void;
