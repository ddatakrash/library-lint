# Library Lint

A Figma plugin that checks whether a layout is still made of library components, and repairs it when it is not.

![Library Lint before and after fixing a layout](media/library-lint.png)

A file with fifty emails or banners starts out clean. Then someone detaches a card to move one icon, pastes a rectangle over a photo, or leaves a `{{first_name}}` behind. Nobody notices until the library changes and half of the pieces don't. Library Lint reads each layout module by module and lists what drifted.

## What it finds

| Problem | Repair |
| --- | --- |
| Module detached from its library component | Puts the component back and keeps the copy |
| Hidden module left in the layout | Deletes it |
| Instance wrapped in an extra frame | Unwraps it |
| Hidden layers inside an instance that no property controls | |
| Component missing from the library, or local to the file | |
| Loose text, shapes and images between modules | |
| Placeholder copy such as `{{name}}`, "lorem ipsum" or "XXX" | |
| Module name outside the agreed pattern | |
| Layout without auto layout | |

Reattaching is the delicate one. The plugin pairs each text of the detached layer with a text of the component, by layer name, and by order when names repeat. If any copy has nowhere to go, it stops and leaves the layer as it was. Every repair is a normal Figma edit, so undo works.

## Use

1. Download this repository.
2. In the Figma desktop app, open **Plugins > Development > Import plugin from manifest** and choose `manifest.json`.
3. Select some layouts, or nothing to check the whole page, and run it.

Click an issue to jump to the layer. **Rules** holds the name pattern, the placeholder pattern and whether local components are accepted. The rules are stored in the file, so everyone who opens it checks against the same ones.

The plugin has no network access.

## Limits

- Variant and component property choices made before a detach are gone from the file, so a reattached module comes back with the defaults.
- Copy styled by hand inside one text (a single bold word, for example) comes back with the style of the component.

## Development

Plain JavaScript, no build step. `npm test` runs the rules and the repairs against a small stand-in for the Figma API, in `test/fake-figma.js`.

## License

[MIT](LICENSE)
