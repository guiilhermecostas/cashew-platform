import { WEBHOOK_API_VERSION, WEBHOOK_LIMITS, type WebhookEventPayload, type WebhookEventType } from '@cashew/shared';
import type { Sample } from './model';

/**
 * Example events for every webhook type. They are validated against the shared Zod schema in `webhooks.test.ts`, so the documentation
 * can only show payloads the API could really send. Placeholder ids and addresses only.
 */
const PAY_ID = 'pay_8Kq2xVn0aB7cT4dRZ1mLpw';
/** A made-up blockchain transaction hash for the `payout.paid` example (public and not a secret; the tests that look for long opaque tokens know it). */
export const SAMPLE_TX_HASH = 'b6f1c0d27a94e5338b1f0a6c9d2e47751a3c8e90d4b2f6a1c7e3059d8b4a2f10';
const base = { object: 'event', apiVersion: WEBHOOK_API_VERSION, mode: 'test' } as const;

export function eventExample(type: WebhookEventType, apiBase: string): WebhookEventPayload {
  const session = {
    id: PAY_ID,
    object: 'payment_session' as const,
    mode: 'test' as const,
    amount: 2500,
    currency: 'USD' as const,
    description: 'Order #1042',
    customerEmail: 'ada@example.com',
    metadata: { order_id: '1042' },
    checkoutUrl: `${apiBase}/pay/${PAY_ID}`,
    expiresAt: '2026-11-13T14:01:55.902Z',
    createdAt: '2026-11-12T14:01:55.902Z',
  };
  const payout = {
    object: 'payout' as const,
    id: 'po_3Fh9ZxLm2Qa7VtB0cRn4Ew',
    mode: 'test' as const,
    currency: 'USD' as const,
    amount: 12000,
    status: 'pending' as 'pending' | 'paid' | 'failed',
    destination: 'Test wallet (simulated)',
    network: null,
    fee: 500,
    usdtAmount: 11500,
    exchangeRate: null,
    txHash: null as string | null,
    createdAt: '2026-11-12T14:00:00.000Z',
    failureReason: null as string | null,
  };
  switch (type) {
    case 'payment.succeeded':
      return {
        ...base,
        id: 'evt_7Hf3Qm9xTb2LkP0vWd8RcA',
        type,
        createdAt: '2026-11-12T14:03:27.418Z',
        data: { object: { ...session, status: 'succeeded', failureCode: null } },
      };
    case 'payment.failed':
      return {
        ...base,
        id: 'evt_2Nc8Vx4KpR1mTz6LbQ9HsE',
        type,
        createdAt: '2026-11-12T14:02:41.067Z',
        data: { object: { ...session, status: 'failed', failureCode: 'insufficient_funds' } },
      };
    case 'payment.refunded':
      return {
        ...base,
        id: 'evt_5Wd1Gt7JzP3nYb0RkM8XaQ',
        type,
        createdAt: '2026-11-12T15:20:09.311Z',
        data: {
          object: {
            id: 'ref_6Tm4Bc2LvN9xQa1ZrD7HwK',
            object: 'refund',
            paymentId: PAY_ID,
            amount: 1000,
            currency: 'USD',
            status: 'succeeded',
            totalRefunded: 1000,
            fullyRefunded: false,
            createdAt: '2026-11-12T15:20:09.311Z',
          },
        },
      };
    case 'payout.paid':
      return {
        ...base,
        id: 'evt_9Lp6Ks3XwB0tVn2QdF5RjM',
        type,
        createdAt: '2026-11-12T14:10:04.529Z',
        data: { object: { ...payout, status: 'paid', txHash: SAMPLE_TX_HASH } },
      };
    case 'payout.failed':
      return {
        ...base,
        id: 'evt_4Zq0Mv8CtH5yRb1JnL3SxP',
        type,
        createdAt: '2026-11-12T14:10:04.529Z',
        data: { object: { ...payout, status: 'failed', failureReason: 'The wallet address is not valid on this network.' } },
      };
    case 'webhook.test':
      return {
        ...base,
        id: 'evt_1Gk7Rt5VmC2xWq9BzN4LdY',
        type,
        createdAt: '2026-11-12T14:00:00.000Z',
        simulated: true,
        data: { object: { object: 'webhook_test', message: 'This is a test event from Cash.ew.' } },
      };
  }
}
export const eventJson = (type: WebhookEventType, apiBase: string) => JSON.stringify(eventExample(type, apiBase), null, 2);

// ── verification code ───────────────────────────────────────────────────────────────────────────────────────────
const TOL = WEBHOOK_LIMITS.toleranceSeconds;

/** cURL is deliberately empty: the shell version is its own snippet (openssl), these are server frameworks. */
export const VERIFY_SAMPLES: Sample = {
  curl: '',
  node: `// Node.js 18+ with Express. The route must receive the RAW body: do NOT put express.json() before it.
import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';

const SECRET = process.env.CASHEW_WEBHOOK_SECRET; // the whole "cwhs_..." string
const TOLERANCE_SECONDS = ${TOL};
const processed = new Set(); // in production keep processed event ids in your database or Redis

function verifySignature(rawBody, header, secret) {
  const parts = String(header ?? '').split(',').map((p) => p.trim().split('='));
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isInteger(t) || signatures.length === 0) return false;
  if (Math.abs(Date.now() / 1000 - t) > TOLERANCE_SECONDS) return false; // replay protection
  const expected = createHmac('sha256', secret).update(\`\${t}.\`).update(rawBody).digest();
  return signatures.some((hex) => {
    const given = Buffer.from(hex, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected); // constant time
  });
}

const app = express();
app.post('/webhooks/cashew', express.raw({ type: 'application/json', limit: '128kb' }), (req, res) => {
  if (!verifySignature(req.body, req.get('Cash.ew-Signature'), SECRET)) return res.sendStatus(400);
  const event = JSON.parse(req.body.toString('utf8')); // parse only AFTER the signature checked out
  if (processed.has(event.id)) return res.sendStatus(200); // a retry or a resend: already handled
  processed.add(event.id);
  res.sendStatus(200); // answer fast (2xx), then do the work
  setImmediate(() => handleEvent(event));
});

function handleEvent(event) {
  // Treat the event as a hint: re-fetch the payment with GET /v1/payment-sessions/:id before you ship anything.
  console.log('verified event', event.type, event.id);
}

app.listen(3000);`,
  python: `# Python 3.9+ with Flask. Read the RAW body (request.get_data()) before anything parses it.
import hashlib
import hmac
import os
import time

from flask import Flask, abort, request

app = Flask(__name__)
SECRET = os.environ["CASHEW_WEBHOOK_SECRET"].encode()  # the whole "cwhs_..." string
TOLERANCE_SECONDS = ${TOL}
processed = set()  # in production keep processed event ids in your database or Redis


def verify_signature(raw_body, header):
    if not header:
        return False
    timestamp, signatures = None, []
    for part in header.split(","):
        key, _, value = part.strip().partition("=")
        if key == "t" and value.isdigit():
            timestamp = int(value)
        elif key == "v1":
            signatures.append(value)
    if timestamp is None or not signatures:
        return False
    if abs(time.time() - timestamp) > TOLERANCE_SECONDS:  # replay protection
        return False
    expected = hmac.new(SECRET, f"{timestamp}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected.encode(), s.encode()) for s in signatures)  # constant time


@app.post("/webhooks/cashew")
def cashew_webhook():
    raw_body = request.get_data()  # exact bytes, not re-serialised JSON
    if not verify_signature(raw_body, request.headers.get("Cash.ew-Signature")):
        abort(400)
    event = request.get_json(force=True)  # parse only AFTER the signature checked out
    if event["id"] in processed:
        return "", 200  # a retry or a resend: already handled
    processed.add(event["id"])
    # Answer fast (2xx) and hand the work to a queue/worker; re-fetch the payment from the API before shipping.
    return "", 200`,
  php: `<?php
// PHP 8+. Read the RAW body with php://input: do not json_decode() and json_encode() it before verifying.
$secret = getenv('CASHEW_WEBHOOK_SECRET'); // the whole "cwhs_..." string
$tolerance = ${TOL};

function verify_signature(string $raw, string $header, string $secret, int $tolerance): bool {
    $timestamp = null;
    $signatures = [];
    foreach (explode(',', $header) as $part) {
        [$key, $value] = array_pad(explode('=', trim($part), 2), 2, '');
        if ($key === 't' && ctype_digit($value)) $timestamp = (int) $value;
        if ($key === 'v1') $signatures[] = $value;
    }
    if ($timestamp === null || !$signatures) return false;
    if (abs(time() - $timestamp) > $tolerance) return false; // replay protection
    $expected = hash_hmac('sha256', $timestamp . '.' . $raw, $secret);
    foreach ($signatures as $candidate) {
        if (hash_equals($expected, $candidate)) return true; // constant time
    }
    return false;
}

$raw = file_get_contents('php://input');
$headers = array_change_key_case(getallheaders(), CASE_LOWER);
if (!verify_signature($raw, $headers['cash.ew-signature'] ?? '', $secret, $tolerance)) {
    http_response_code(400);
    exit;
}

$event = json_decode($raw, true); // parse only AFTER the signature checked out
// Skip $event['id'] if you already processed it (a retry or a resend), then store it.
http_response_code(200); // answer fast (2xx); do the work in a queue/worker
// Re-fetch the payment with GET /v1/payment-sessions/:id before you ship anything.`,
  go: `// Go 1.21+ with net/http. Read the RAW body (io.ReadAll) before anything decodes it.
package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const toleranceSeconds = ${TOL}

var (
	secret    = os.Getenv("CASHEW_WEBHOOK_SECRET") // the whole "cwhs_..." string
	mu        sync.Mutex
	processed = map[string]bool{} // in production keep processed event ids in your database or Redis
)

func verifySignature(raw []byte, header string) bool {
	timestamp := int64(-1)
	var signatures []string
	for _, part := range strings.Split(header, ",") {
		key, value, _ := strings.Cut(strings.TrimSpace(part), "=")
		switch key {
		case "t":
			if n, err := strconv.ParseInt(value, 10, 64); err == nil {
				timestamp = n
			}
		case "v1":
			signatures = append(signatures, value)
		}
	}
	if timestamp < 0 || len(signatures) == 0 {
		return false
	}
	if d := time.Now().Unix() - timestamp; d > toleranceSeconds || d < -toleranceSeconds { // replay protection
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(timestamp, 10) + "."))
	mac.Write(raw)
	expected := mac.Sum(nil)
	for _, s := range signatures {
		if got, err := hex.DecodeString(s); err == nil && hmac.Equal(got, expected) { // constant time
			return true
		}
	}
	return false
}

func webhook(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 128<<10)) // exact bytes, not re-encoded JSON
	if err != nil || !verifySignature(raw, r.Header.Get("Cash.ew-Signature")) {
		http.Error(w, "invalid signature", http.StatusBadRequest)
		return
	}
	var event struct {
		ID   string \`json:"id"\`
		Type string \`json:"type"\`
	}
	if json.Unmarshal(raw, &event) != nil { // parse only AFTER the signature checked out
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	mu.Lock()
	seen := processed[event.ID]
	processed[event.ID] = true
	mu.Unlock()
	w.WriteHeader(http.StatusOK) // answer fast (2xx), then do the work
	if !seen {
		go log.Println("verified event", event.Type, event.ID) // re-fetch the payment from the API before shipping
	}
}

func main() {
	http.HandleFunc("/webhooks/cashew", webhook)
	log.Fatal(http.ListenAndServe(":3000", nil))
}`,
};

export const OPENSSL_SNIPPET = `# Recompute a signature by hand (debugging). Use the EXACT body bytes you received.
SECRET='cwhs_docs_example_signing_key_do_not_use_0001'   # your endpoint's signing secret
T=1767225600                                        # the t= value of the Cash.ew-Signature header
BODY='{"id":"evt_docsExamplePaid0000002","type":"payment.succeeded"}'

printf '%s.%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}'
# -> 0a4bbf1f9601882b8201174265c78fbe3266b3d6b2fbb94d0787e9f20a372594   (compare with the v1= value)`;
