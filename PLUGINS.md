# Writing iDiscord plugins

A plugin is one JavaScript file. Built-in plugins live in `src/plugins`. Community plugins are installed by users into `%APPDATA%\iDiscord\plugins` from the Marketplace or a file, and run only after the user allows them.

## The smallest plugin

```js
/**
 * @name Hello
 * @author your-name
 * @description Shows a notification when someone mentions you.
 * @version 1.0.0
 * @permissions events
 * @idiscord >=0.2.0
 */
iDiscord.definePlugin({
    name: "Hello",                       // letters and digits, unique
    displayName: "Hello",                // shown on the Plugins page
    description: "Shows a notification when someone mentions you.",
    settings: {
        greeting: { type: "string", label: "Greeting", default: "Someone mentioned you" }
    },
    start(ctx) {
        this._on = action => ctx.api.toast(action.message.content, { title: ctx.settings.get("greeting") });
        ctx.api.flux.on("MESSAGE_CREATE", this._on);
    },
    stop(ctx) {
        ctx.api.flux.off("MESSAGE_CREATE", this._on);
    }
});
```

`start` runs when the plugin is turned on (or at startup if it's on) and `stop` when it's turned off. Undo everything in `stop`: remove listeners, timers and anything you added to the page.

## Header

| Tag | Required | Meaning |
|---|---|---|
| `@name` | yes | Name shown to users |
| `@author` | yes | You |
| `@description` | yes | One sentence |
| `@version` | no | Your plugin's version |
| `@permissions` | no | What the plugin needs, comma separated (below) |
| `@idiscord` | no | Minimum iDiscord version, e.g. `>=0.2.0`. Older versions won't load it |

## Permissions

Community plugins only get the parts of `ctx.api` they declare. Users see the list before allowing a plugin.

| Permission | Gives | Means |
|---|---|---|
| `network` | `ctx.api.network` | Rewrite messages being sent, block requests |
| `events` | `ctx.api.flux` | Discord's live events: messages, edits, deletions, friends, voice |
| `ui` | `ctx.api.memberList`, `ctx.api.messages`, `ctx.api.badges` | Add things next to names, messages and badges |

`ctx.api.toast` is always available. Permissions describe intent; they are not a sandbox. Plugins run inside Discord's page, which is why every community plugin needs the user's approval, and approval is tied to the exact file (a changed file needs approving again).

Community plugins can't use code patches (`patches`). Those change Discord's own code and are only accepted in built-in plugins, after review.

## Settings

```js
settings: {
    enabled:  { type: "boolean", label: "...", description: "...", default: true },
    name:     { type: "string",  label: "...", placeholder: "...", default: "" },
    notes:    { type: "text",    label: "...", default: "" },            // multi-line
    amount:   { type: "number",  label: "...", default: 5, min: 0, max: 10, step: 1 },
    style:    { type: "select",  label: "...", default: "a", options: [["a", "First"], ["b", "Second"]] },
    data:     { type: "hidden",  default: [] }                          // stored, not shown
}
```

Read and write with `ctx.settings.get(key)` and `ctx.settings.set(key, value)`. Add `onSettingsChange(ctx)` to react when the user changes a setting. For a custom settings area, set `settingsPanel` to a React component; it receives `{ ctx }`.

## ctx

| | |
|---|---|
| `ctx.settings.get / set` | Your plugin's settings |
| `ctx.setStyle(css)` | Add CSS while the plugin is on; removed automatically when it stops |
| `ctx.findStore(name)` | One of Discord's data stores, e.g. `"UserStore"`, `"MessageStore"`, `"ChannelStore"` |
| `ctx.getReact()` | Discord's React |
| `ctx.log(text)` | Write to iDiscord's log |
| `ctx.api.toast(text, { title, duration })` | A small notification |
| `ctx.api.flux.on(type, fn)` / `off` | Listen to a live event after Discord handles it |
| `ctx.api.flux.before(id, fn)` / `removeBefore(id)` | See an event before Discord's stores change |
| `ctx.api.network.add(id, rule, { anyHost })` / `remove(id)` | `rule(req)` gets `{ method, path, body, url, host }` and returns nothing, `{ body }` to change the request, or `{ block: true }` |

## Shorthands

For common kinds of plugin there are helpers on `iDiscord`:

- `defineSendPlugin({ ..., transform(content, ctx) })` changes message text as it's sent
- `defineLinkPlugin({ ..., rewrite(url) })` rewrites links in messages you send
- `defineCssPlugin({ ..., css, checks })` is a CSS-only plugin; `checks` are selectors so the Plugins page can say whether it found its target
- `defineTextCommand({ ..., command, fn })` turns `.command text` into `fn(text)`

See `src/plugins/pack-*.js` for many examples.

## Publishing to the Marketplace

1. Fork `ripjoiner/iDiscord`.
2. Add your plugin to `marketplace/plugins/` (or a theme to `marketplace/themes/`).
3. Run `node tools/marketplace.js`. It checks your header and writes `marketplace/registry.json` with your file's checksum.
4. Open a pull request. Plugins are reviewed before they're merged.

iDiscord checks every Marketplace download against that checksum before installing it.

## Testing

`npm test` runs the suite. `test/packs.test.js` shows how plugins are tested against a fake Discord: fake stores, a fake event bus and fake network requests.
