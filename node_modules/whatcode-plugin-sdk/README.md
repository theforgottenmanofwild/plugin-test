# whatcode-plugin-sdk

TypeScript definitions and a starter template for [WhatCode](https://github.com/WhatCode-Foundation/WhatCode) plugins (API version 1).

```sh
npm install --save-dev whatcode-plugin-sdk
```

Add this line at the top of your plugin's script to get completion and checking:

```js
/// <reference types="whatcode-plugin-sdk" />
```

Plugins run without a DOM or Node, so set `"lib": ["ES2020"]` in `jsconfig.json` or `tsconfig.json`.

The files to start a plugin from are in `node_modules/whatcode-plugin-sdk/template/`.

## Documentation

The guides are part of the WhatCode documentation:

- [Writing plugins](https://whatcode-foundation.github.io/WhatCode/docs/writing-plugins): the template, developer mode and sharing
- [The plugin.json file](https://whatcode-foundation.github.io/WhatCode/docs/plugin-manifest): fields, start events and settings
- [The plugin API](https://whatcode-foundation.github.io/WhatCode/docs/plugin-api): every call, and what each one needs
- [Plugin permissions](https://whatcode-foundation.github.io/WhatCode/docs/plugin-permissions): all the permissions, scopes and strong warnings

`whatcode.d.ts` is checked against the app by a unit test, so it describes the API of the WhatCode version it was released for.

## Versions

The package version follows what the definitions cover, not the app's version. A new call gets its types in a new release, so update the package to use it; see the [changelog](CHANGELOG.md) for what each release added. The current release is 0.8.0, which adds the list of tools, and describes a plugin's own screen and setup page.

## License

The files in this folder are under the MIT license (see `LICENSE`).
