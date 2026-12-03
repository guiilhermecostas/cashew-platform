# Brand assets

| File                                         | What it is                                                                                         | Where it is used                                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `logocashew-master.png`                      | The original logo, 1254 × 1254, transparent background. **Source only**: never imported or served. | Regenerate the sizes below from it.                                                                        |
| `logo.png` (128 × 128)                       | The logo of the app's screens (sidebar, sign-in, checkout, landing, staff console).                | `LOGO_SRC` in `index.ts` (hashed by the bundler: long cache, never stale).                                 |
| `../../../public/favicon.png` (64 × 64)      | The browser tab icon.                                                                              | `index.html` (`<link rel="icon">`); revalidated on every load by the server.                               |
| `pwalogoapp-master.png` (1080 × 1080)        | The icon of the app on a home screen. **Source only**: never imported or served.                   | Regenerate the three `public/pwa-icon-*.png` below from it.                                                |
| `../../../public/pwa-icon-{180,192,512}.png` | The app icon: 180 for the iPhone home screen (`apple-touch-icon`), 192 and 512 for the manifest.   | `index.html`, `public/manifest.webmanifest`.                                                               |
| `../../../public/email-logo.png` (112 × 112) | The logo at the top of every e-mail.                                                               | `backend/src/lib/mail-templates.ts`, `campaigns/render.ts`; served with `cross-origin` CORP, cached 1 day. |

To change the logo: replace the master, then (macOS) from `frontend/`:

```sh
M=src/assets/brand/logocashew-master.png
sips -z 128 128 $M --out src/assets/brand/logo.png
sips -z 64 64   $M --out public/favicon.png
sips -z 112 112 $M --out public/email-logo.png

P=src/assets/brand/pwalogoapp-master.png
sips -z 180 180 $P --out public/pwa-icon-180.png
sips -z 192 192 $P --out public/pwa-icon-192.png
sips -z 512 512 $P --out public/pwa-icon-512.png
```

Keep the master square with a transparent background (the logo sits on light and dark surfaces) and keep each file small: the app's screens load `logo.png` on every page.
