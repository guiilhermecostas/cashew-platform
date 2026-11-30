import logo from './logo.png';

/**
 * The Cash.ew logo for the app's own screens: a 128 px PNG (about 16 KB), imported through the bundler so its address carries a content hash and is cached for a
 * year; a new logo can never be shown from an old cache. Every `<img>` of the logo uses this one constant. The files that need a FIXED address live in `public/`
 * instead (`favicon.png` for the browser tab, `email-logo.png` for e-mail clients): see README.md in this folder.
 */
export const LOGO_SRC: string = logo;
