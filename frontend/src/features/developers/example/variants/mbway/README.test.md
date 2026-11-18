## Pay with a test number

In test mode MB WAY runs against a simulator: no phone is asked and no money moves. The phone number you type decides how the payment ends:

| Phone       | Outcome                                           | When                      |
| ----------- | ------------------------------------------------- | ------------------------- |
| `910000001` | The customer approves: paid                       | About 5 seconds           |
| `910000002` | The customer declines: failed (`mbway_declined`)  | About 3 seconds           |
| `910000003` | Nobody answers: failed (`mbway_expired`)          | After 120 seconds         |
| `910000004` | MB WAY unavailable: error `processor_unavailable` | Immediately, nothing made |
| `910000005` | The bank rejects it: failed (`mbway_rejected`)    | About 3 seconds           |

Any other valid Portuguese mobile number is approved. Use the NIF `123456789`: any NIF with a correct check digit is accepted. You land on the Cash.ew page that
waits for the approval, then come back to `complete.html`, which shows paid, declined, expired or still waiting.
