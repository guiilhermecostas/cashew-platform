import * as webpush from 'web-push';

/**
 * Prints a new VAPID key pair for the sale notifications (ADR-0045). Run it once, put the three values in the server's environment (docs/environment.md)
 * and keep the private key secret: it is what proves a message comes from this server. Nothing is written to disk.
 */
const k = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${k.privateKey}`);
console.log("VAPID_SUBJECT=mailto:your-support-address@your-domain.com   # a contact the browsers' push services may use");
