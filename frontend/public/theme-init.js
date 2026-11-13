// Runs before first paint (loaded synchronously from <head>, CSP-safe: same-origin file). Light unless the user chose dark.
try {
  document.documentElement.setAttribute('data-theme', localStorage.getItem('cw.theme') === 'dark' ? 'dark' : 'light');
} catch {
  document.documentElement.setAttribute('data-theme', 'light');
}
