import type { WebhookSender, WebhookSendRequest, WebhookSendResult } from '../src/modules/webhooks/sender.js';

type Answer = Omit<WebhookSendResult, 'durationMs'> & { durationMs?: number };

/** A receiver that never leaves the process: records every request and answers whatever the test says (default 200). */
export class FakeSender implements WebhookSender {
  calls: WebhookSendRequest[] = [];
  /** Decides the answer; `n` is the 1-based number of this call. */
  handler: (req: WebhookSendRequest, n: number) => Answer | Promise<Answer> = () => ({ status: 200 });
  async send(req: WebhookSendRequest): Promise<WebhookSendResult> {
    this.calls.push(req);
    const a = await this.handler(req, this.calls.length);
    return { durationMs: 12, ...a };
  }
  reset() {
    this.calls = [];
    this.handler = () => ({ status: 200 });
  }
}
