# ADR-0006 — Application-level field encryption

**Status:** Accepted

**Decision.** Sensitive fields (MFA secrets, KYC details, bank numbers, webhook secrets) and KYC files are encrypted with AES-256-GCM
using a key from the environment (`ENCRYPTION_KEY`), a random 96-bit IV per value and **AAD** binding the ciphertext to its record
(`user:<id>:mfa`, `bank:<id>`…), so ciphertexts cannot be swapped between rows. The format is versioned (`v1.`) to enable key rotation.

**Consequences.** (+) a database dump or backup alone does not expose these fields. (−) the key must be protected and rotated: in
production move the key to a KMS/HSM (envelope encryption). Encrypted columns cannot be searched — only non-sensitive derived fields
(e.g. masked labels) are queryable.
