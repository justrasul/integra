# Clickable prototype site

A standalone static build of the thirteen UX/UI concept screens (`docs/UX.md`), published so the
owner can show the concept on any phone or laptop without access to the design canvas.

Live: https://tema-demo.vercel.app (open to anyone with the link, `noindex`).

This is design tooling, not application code. Nothing is saved or sent; all people, companies and
amounts on the screens are fictional.

## Layout

| Path | What |
|---|---|
| `screens/*.dc.html` | Screen sources, identical to the files on the design canvas |
| `site.mjs` | Screen order, groups and presenter notes in English, Russian and Kazakh |
| `runtime.js` | Small renderer for the screen templates and the presenter shell |
| `shell.css` | Presenter shell: top bar, screen list, device frame, notes |
| `build.mjs` | Builds `dist/` (git-ignored). No dependencies |
| `payload.mjs` | Prints the deployment request body for the hosting API |

## Commands

```sh
node design/prototype/build.mjs     # build dist/
node design/prototype/payload.mjs   # deployment payload, see the header of the file
```

## How it works

- The build parses each screen template into a small tree and embeds it in a page together with the
  screen's own logic class. `runtime.js` re-renders the whole screen on every state change and keeps
  focus, caret position and uncontrolled input values.
- On a phone the screen fills the viewport and bottom bars stay in view. On a wide display phone
  screens sit in a device frame between the screen list and the presenter notes.
- The language switch on every screen is shared across pages (`localStorage`). `?lang=en|ru|kk`
  forces a language, which is useful when sharing a link.
- Links use clean URLs (`/today`, `/topic`, …) set up by the generated `vercel.json`.

## Updating

Change a screen on the canvas, copy the file into `screens/`, rebuild and deploy. If a screen is
added, add it to `site.mjs`.
