import { PRIVACY_VERSION } from '@cashew/shared';
import { COMPANY as C } from '../company';
import type { LegalDoc } from '../types';

export const PRIVACY: LegalDoc = {
  id: 'privacy',
  title: 'Privacy Policy',
  version: PRIVACY_VERSION,
  summary: `How ${C.brand} collects, uses, shares and protects personal data, and the choices and rights you have.`,
  sections: [
    {
      id: 'who-we-are',
      title: 'Who we are',
      blocks: [
        {
          kind: 'p',
          text: `${C.legalName}, ${C.registeredAddress} (company number ${C.registrationNumber}) operates ${C.brand}. For the personal data of merchants and their users described in this policy, we are the data controller.`,
        },
        {
          kind: 'p',
          text: `When we process personal data of your customers to carry out a payment for you, we act as your processor (or service provider) and follow your instructions, as set out in our [Terms of Service](/terms). You are responsible for your own privacy notice to your customers.`,
        },
        {
          kind: 'p',
          text: `Privacy questions and requests go to our data protection contact at [${C.privacyEmail}](mailto:${C.privacyEmail}).`,
        },
      ],
    },
    {
      id: 'data-we-collect',
      title: 'Data we collect',
      blocks: [
        { kind: 'p', text: 'Depending on how you use the Services, we collect:' },
        {
          kind: 'list',
          items: [
            'Account and contact data: your name, e-mail address, phone number and password (stored only as a salted hash), and your account settings.',
            'Business and identity-verification data: business name, type, country and address, details of owners and representatives (such as date of birth), payout wallet details (network and address), the identity and business documents you upload and, for accounts in Brazil, a short video of your face (see “Face verification video” below).',
            'Payment and transaction data: amounts, currencies, references, status, timestamps, and limited details about your customers’ payments (such as the last four digits and brand of a card, and a customer’s e-mail address if you provide it). Full card numbers are handled by our payment-processing partners and are not stored by us.',
            'Technical data: IP address, device and browser type, language, the pages and actions in the dashboard, security and audit logs, and error reports.',
            'Communications: messages you send to support and our replies.',
          ],
        },
        {
          kind: 'p',
          text: 'Cookies: we use only the essential cookie that keeps you signed in and protects your session. We do not use advertising cookies or third-party trackers, so there is nothing to opt out of.',
        },
      ],
    },
    {
      id: 'use-and-legal-bases',
      title: 'How we use data and our legal bases',
      blocks: [
        { kind: 'p', text: 'We use personal data only where the law gives us a reason (a "legal basis") to do so:' },
        {
          kind: 'list',
          items: [
            'To provide the Services and perform our contract with you: creating and running your account, processing payments, calculating balances and sending payouts, and supporting you. Legal basis: contract.',
            'To keep the Services and everyone using them safe: preventing fraud, abuse and unauthorised access, monitoring for security threats, and keeping audit logs. Legal basis: our legitimate interests in protecting the platform, our users and our partners.',
            'To meet our legal duties: identity verification (KYC), anti-money-laundering and sanctions checks, tax and accounting records, and responding to lawful requests from authorities. Legal basis: legal obligation.',
            'To improve and develop the Services, using aggregated or limited data, and to send service and security messages. Legal basis: legitimate interests.',
            'For anything else, where we ask for your permission first, such as optional product updates. Legal basis: consent, which you can withdraw at any time.',
          ],
        },
      ],
    },
    {
      id: 'face-verification',
      title: 'Face verification video',
      blocks: [
        {
          kind: 'p',
          text: 'For accounts registered in Brazil, identity verification includes a short video of the face of the person who submitted the application. After you submit, we e-mail that person a link that works for 5 minutes. The link opens a page that, once you agree on that page, switches on the camera (never the microphone) and records about 15 seconds in which you look to your left, to your right and smile. We also store the time you agreed, the version of this policy shown to you, the timings of the movements, the size and type of the recording, and the browser identification of the device used.',
        },
        {
          kind: 'p',
          text: 'We use the video only to verify your identity: a member of our staff with permission to review applications watches it and compares your face with your identity documents before approving or rejecting the application. We do not use any automatic facial recognition or biometric matching, and we do not use the video for any other purpose. A face image can be sensitive personal data; legal basis: your consent, given on the page before the camera starts, and our legal obligation to verify the identity of our merchants.',
        },
        {
          kind: 'p',
          text: 'The video is stored encrypted, is not shared with anyone outside the providers described above, and is kept with the other identity-verification records for the period described under “How long we keep data”. You can withdraw your consent and ask for access or deletion at any time at the address in “Your rights”; where the law requires us to keep the record, we will tell you.',
        },
      ],
    },
    {
      id: 'sharing',
      title: 'Who we share data with',
      blocks: [
        { kind: 'p', text: 'We do not sell personal data. We share it only as needed with:' },
        {
          kind: 'list',
          items: [
            'Service providers that work for us under contract and only on our instructions: payment processing, identity and business verification, e-mail delivery, cloud hosting and storage, and customer support tools.',
            'Banks, card networks and other financial institutions involved in a payment or payout.',
            'Regulators, tax authorities, courts, law enforcement and other public bodies, where the law requires or permits it.',
            'Professional advisers, such as auditors and lawyers, under confidentiality duties.',
            'A buyer or successor, if we are involved in a merger, acquisition, financing or sale of assets, in which case this policy continues to protect your data or you will be told of any change.',
          ],
        },
        {
          kind: 'p',
          text: 'Our service providers are held to written data-protection and security commitments, and may use data only to provide their service to us.',
        },
      ],
    },
    {
      id: 'transfers',
      title: 'International transfers',
      blocks: [
        {
          kind: 'p',
          text: 'Our providers and partners may be located in, or access data from, countries other than yours, including countries without the same level of data protection. Where we transfer personal data out of the UK or the European Economic Area, we use safeguards recognised by law, such as adequacy decisions, the standard contractual clauses approved by the European Commission and the UK International Data Transfer Addendum, together with additional technical and organisational measures where needed.',
        },
        {
          kind: 'p',
          text: `You can ask us for a copy of the safeguards that apply by writing to [${C.privacyEmail}](mailto:${C.privacyEmail}).`,
        },
      ],
    },
    {
      id: 'retention',
      title: 'How long we keep data',
      blocks: [
        {
          kind: 'p',
          text: 'We keep personal data for as long as your account is open and as long as we need it for the purposes in this policy. After that we delete or anonymise it, except where we must keep it longer.',
        },
        {
          kind: 'p',
          text: 'In particular, identity-verification records and transaction records are kept for the period required by anti-money-laundering, tax and accounting laws, which is usually at least five years after the end of our relationship with you, and longer where a law, a dispute or a regulator requires it.',
        },
        {
          kind: 'p',
          text: 'Security and audit logs are kept for a limited period so that we can investigate incidents, and are then deleted or anonymised.',
        },
      ],
    },
    {
      id: 'security',
      title: 'How we protect data',
      blocks: [
        { kind: 'p', text: 'We use technical and organisational measures that are appropriate to the risk, including:' },
        {
          kind: 'list',
          items: [
            'encryption of data in transit and at rest;',
            'salted, one-way hashing of passwords, and optional two-step verification for sign-in;',
            'least-privilege access controls, so staff only see what their role needs, with access reviewed regularly;',
            'audit logs of sensitive actions on accounts; and',
            'secure development practices, monitoring and a process for handling incidents.',
          ],
        },
        {
          kind: 'p',
          text: 'No system is completely secure. If a breach affects your personal data in a way that creates a risk for you, we will tell you and the authorities as the law requires.',
        },
      ],
    },
    {
      id: 'your-rights',
      title: 'Your rights',
      blocks: [
        {
          kind: 'p',
          text: 'Under the UK GDPR, the EU GDPR, the California Consumer Privacy Act (CCPA/CPRA) and similar laws, you may have the right to:',
        },
        {
          kind: 'list',
          items: [
            'access the personal data we hold about you, and get a copy;',
            'have inaccurate data corrected (rectification);',
            'have your data deleted (erasure), unless we must keep it by law;',
            'restrict how we use your data in certain cases;',
            'receive your data in a portable, machine-readable format, or have it sent to another provider;',
            'object to processing based on our legitimate interests;',
            'withdraw your consent at any time, where we rely on consent; and',
            'not be discriminated against for exercising your privacy rights, and to opt out of the sale or sharing of personal data, which we do not do.',
          ],
        },
        {
          kind: 'p',
          text: `To use a right, write to [${C.privacyEmail}](mailto:${C.privacyEmail}) from the e-mail address on your account. We may need to verify your identity first, and will reply within one month (or the period your law sets). Some rights have exceptions, and we will explain if we cannot meet a request.`,
        },
        {
          kind: 'p',
          text: `You also have the right to complain to a data protection authority, such as ${C.supervisoryAuthority}. We would appreciate the chance to put things right first.`,
        },
      ],
    },
    {
      id: 'children',
      title: 'Children',
      blocks: [
        {
          kind: 'p',
          text: `${C.brand} is for businesses and is not directed at anyone under 18. We do not knowingly collect personal data from children. If you believe a child has given us personal data, contact us and we will delete it.`,
        },
      ],
    },
    {
      id: 'automated-decisions',
      title: 'Automated decisions and fraud screening',
      blocks: [
        {
          kind: 'p',
          text: 'We use automated tools to screen sign-ups, payments and payouts for fraud, sanctions and other risks. These tools can lead to a payment being declined, held for review, or an account being restricted.',
        },
        {
          kind: 'p',
          text: `Where such a decision significantly affects you, you can ask for a person to review it, explain your point of view and challenge the outcome by writing to [${C.privacyEmail}](mailto:${C.privacyEmail}).`,
        },
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        {
          kind: 'p',
          text: 'We may update this policy from time to time. The date at the top shows the current version. For material changes we will notify you by e-mail or in the dashboard before they take effect, and may ask you to accept the new version.',
        },
      ],
    },
    {
      id: 'contact',
      title: 'Contact and data protection officer',
      blocks: [
        {
          kind: 'p',
          text: `Data protection officer and privacy requests: [${C.privacyEmail}](mailto:${C.privacyEmail}). General questions: [${C.supportEmail}](mailto:${C.supportEmail}). Post: ${C.legalName}, ${C.registeredAddress}.`,
        },
      ],
    },
  ],
};
