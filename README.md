# Plugin Test

A [WhatCode](https://github.com/theforgottenmanofwild/WhatCode) plugin that declares every permission of plugin API 1 and reports what worked. Use it to see the permission review, the plugin's page and the plugin list.

## What to try

1. Install it and read the permission review.
2. Open the **Plugin Test** panel in the sidebar, then open a file and type, select, scroll and save.
3. Tap **Report**, **Widgets** and **Web page**.
4. Switch some permissions off on the plugin's page and tap **Run all tests**.

Results are marked: passed, failed, waiting for you, off, or only declared.

`fs.read`, `fs.write`, `terminal.run` and `net.fetch` have no call in API 1, so they only appear in the review.

It changes your files only when you run the insert or upper case command.

## Load it from a folder

Use WhatCode's developer option to load a plugin from a folder and pick this one.
