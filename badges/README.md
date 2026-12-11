# iDiscord badges

Badges every iDiscord user sees on people's profiles. iDiscord checks this folder every time Discord starts, and every hour after, so changes show up without a release.

## Giving someone a badge

Edit `badges.json` and add their Discord user ID under `users`, with the badges they get:

```json
"users": {
  "123456789012345678": ["ideveloper", "idonator"],
  "987654321098765432": ["idonator"]
}
```

To copy someone's ID in Discord: User Settings > Advanced > turn on Developer Mode, then right-click their name > Copy User ID.

## Adding a badge

Put a square SVG icon in this folder (64x64 works well) and add it under `badges`:

```json
"isupporter": { "name": "iSupporter", "description": "Shown when hovering the badge", "icon": "isupporter.svg" }
```

Badges show in the order they're listed under `badges`.
