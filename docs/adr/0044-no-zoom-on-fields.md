# ADR-0044 — Filling a form on a phone must not zoom the page

**Status:** Accepted

**Context.** Safari on the iPhone zooms the page in when a field whose text is smaller than 16 px gets focus, and does not zoom back. The app's text is 13 px, so every form turned into pushing the page around.

**Decision.** On a touch screen (`@media (pointer: coarse)`) every text field, select and text area is at least 16 px (`max(16px, 1em)`, so a larger one stays larger), whatever component draws it, in `styles/base.css`. It is `!important` on purpose: the controls size themselves in many places and this must win over all of them (a test fails if any other stylesheet shrinks a field with `!important`). The page is **not** locked to one zoom (`maximum-scale` / `user-scalable=no` would take pinch-zoom from people who need it; a test pins that `index.html` has neither); `touch-action: manipulation` removes only the double-tap zoom on controls. Check boxes, radios, buttons and files are left alone.

**Consequences.** Fields are a little larger on phones and tablets; desktop is unchanged. Test: `frontend/src/styles/touchZoom.css.test.ts`.
