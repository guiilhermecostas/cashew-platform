/**
 * The address of a push subscription is chosen by the client and the SERVER calls it, so it must be an address of a browser's own push service and
 * nothing else (otherwise a signed-in person could make the server call any address: SSRF). Only these services exist: Chrome / Edge / Opera / Android
 * (Firebase), Firefox (Mozilla), Safari and iPhone home-screen apps (Apple), and Windows Notification Service.
 */
const SERVICES = [
  /^fcm\.googleapis\.com$/,
  /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^(?:[a-z0-9-]+\.)*push\.apple\.com$/,
  /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function isPushEndpoint(raw: string): boolean {
  if (raw.length > 1000) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || u.hash) return false;
  const host = u.hostname.toLowerCase();
  return SERVICES.some((re) => re.test(host));
}
