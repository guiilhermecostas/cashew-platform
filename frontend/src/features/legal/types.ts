/** A block of legal text. Inline links are written `[label](/path)`, `[label](mailto:…)` or `[label](https://…)`. */
export type LegalBlock =
  | { kind: 'p'; text: string }
  /** A bulleted (or, with `ordered`, lettered) list belonging to the paragraph above it. */
  | { kind: 'list'; items: string[]; ordered?: boolean };

export interface LegalSection {
  /** URL fragment: stable once published, so links keep working. */
  id: string;
  title: string;
  blocks: LegalBlock[];
}

export interface LegalDoc {
  id: 'terms' | 'privacy';
  title: string;
  /** Version date `YYYY-MM-DD`, from `@cashew/shared`. */
  version: string;
  /** One or two sentences under the title. */
  summary: string;
  sections: LegalSection[];
}
