/**
 * COMPANY DETAILS USED IN THE LEGAL TEXT: the single place to edit.
 *
 * PLACEHOLDER VALUES. Replace every value below with the real company details before launch. Nothing else in
 * `features/legal` hard-codes a company name, address, e-mail address or jurisdiction.
 */
export const COMPANY = {
  /** Product / brand name used throughout the documents. */
  brand: 'Cash.ew',
  /** PLACEHOLDER: the legal entity that contracts with merchants and is the data controller. */
  legalName: 'Cash.ew Payments Ltd.',
  /** PLACEHOLDER: registered office address. */
  registeredAddress: '1 Example Street, Example City, EX1 1AA, Example Country',
  /** PLACEHOLDER: company registration number. */
  registrationNumber: '00000000',
  /** PLACEHOLDER: general and legal contact. */
  supportEmail: 'support@cash.ew',
  /** PLACEHOLDER: data protection officer / privacy requests. */
  privacyEmail: 'privacy@cash.ew',
  /** PLACEHOLDER: law that governs the Terms. */
  governingLaw: 'England and Wales',
  /** PLACEHOLDER: courts that have jurisdiction over disputes. */
  jurisdiction: 'the courts of England and Wales',
  /** PLACEHOLDER: supervisory authority a data subject can complain to. */
  supervisoryAuthority:
    'the Information Commissioner’s Office (ICO) in the United Kingdom, or the data protection authority where you live or work',
} as const;
