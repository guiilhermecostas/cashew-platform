import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '..', '..', '..', '..', 'public', 'face-assets');
const MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';

describe('the face-landmark model that ships with the app (ADR-0037)', () => {
  it('is exactly the file that was reviewed: a changed model changes what a "smile" or a "turn" measures', () => {
    const bytes = readFileSync(join(dir, 'face_landmarker.task'));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(MODEL_SHA256);
    expect(statSync(join(dir, 'face_landmarker.task')).size).toBeGreaterThan(3_000_000);
  });

  it('is documented with its source, licence and the same checksum', () => {
    const readme = readFileSync(join(dir, 'README.md'), 'utf8');
    expect(readme).toContain(MODEL_SHA256);
    expect(readme).toContain('storage.googleapis.com/mediapipe-models/face_landmarker');
    expect(readme).toContain('Apache-2.0');
  });

  it('has its runtime pinned to one exact version of the npm package (the copy script refuses any other)', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8')) as {
      devDependencies: Record<string, string>;
    };
    expect(pkg.devDependencies['@mediapipe/tasks-vision']).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
