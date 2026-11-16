import { TERMS_VERSION } from '@cashew/shared';
import { COMPANY as C } from '../company';
import type { LegalDoc } from '../types';

export const TERMS: LegalDoc = {
  id: 'terms',
  title: 'Terms of Service',
  version: TERMS_VERSION,
  summary: `These terms are the agreement between you and ${C.legalName} for using ${C.brand}. Please read them carefully.`,
  sections: [
    {
      id: 'about',
      title: `About ${C.brand} and acceptance`,
      blocks: [
        {
          kind: 'p',
          text: `${C.brand} is a payments platform operated by ${C.legalName}, a company registered under number ${C.registrationNumber} with its registered office at ${C.registeredAddress} ("${C.brand}", "we", "us"). It lets businesses accept card payments from their customers, see their balances and receive payouts, through our dashboard and our API (together, the "Services").`,
        },
        {
          kind: 'p',
          text: `These Terms of Service ("Terms") form a binding agreement between ${C.brand} and the business or person who creates an account ("you", "merchant"). By creating an account, ticking the acceptance box, or using the Services, you confirm that you have read and agree to these Terms and to our [Privacy Policy](/privacy).`,
        },
        {
          kind: 'p',
          text: 'If you accept these Terms on behalf of a company or other organisation, you confirm that you have the authority to bind it, and "you" means that organisation.',
        },
      ],
    },
    {
      id: 'eligibility',
      title: 'Eligibility and business use',
      blocks: [
        { kind: 'p', text: 'To use the Services you must:' },
        {
          kind: 'list',
          items: [
            'be at least 18 years old and have the legal capacity to enter into a contract;',
            'use the Services for business or professional purposes, not as a consumer;',
            'be established, resident or otherwise located in a country we support, and not be subject to sanctions (see section 4); and',
            'give us information that is accurate, complete and kept up to date.',
          ],
        },
        {
          kind: 'p',
          text: 'We may decline an application, or limit what an account can do, at our reasonable discretion and where the law requires it.',
        },
      ],
    },
    {
      id: 'account',
      title: 'Your account and security',
      blocks: [
        {
          kind: 'p',
          text: 'You are responsible for keeping your sign-in details safe. Use a strong, unique password and turn on two-step verification (2FA) for every user who can access your account.',
        },
        {
          kind: 'p',
          text: 'API keys, webhook signing secrets and one-time codes are secrets. Never put them in public code, front-end code, support tickets or chat messages. Anyone who holds a secret key can act on your account.',
        },
        {
          kind: 'p',
          text:
            'You are responsible for all activity under your account and your API keys, including activity by people you have given access. If you think your credentials, keys or devices have been compromised, change your password, revoke the affected keys and tell us straight away at [' +
            C.supportEmail +
            '](mailto:' +
            C.supportEmail +
            ').',
        },
        {
          kind: 'p',
          text: 'We may ask you to confirm your password or a second factor before sensitive actions, such as creating a payout or revealing a key. This protects you and is not optional.',
        },
      ],
    },
    {
      id: 'verification',
      title: 'Identity verification (KYC) and compliance',
      blocks: [
        {
          kind: 'p',
          text: 'Live mode, live API keys and live payouts are only available after we have approved your business. To decide, we collect information and documents about your business, its owners and representatives, and your payout wallet.',
        },
        {
          kind: 'p',
          text: 'We may ask for further documents or explanations at any time, before or after approval, and may restrict or pause the Services until we receive them. You must answer promptly and truthfully.',
        },
        {
          kind: 'p',
          text: 'We comply with anti-money-laundering, counter-terrorist-financing, sanctions and tax laws that apply to us and our partners. You must not use the Services to break these laws, and we may block, delay or reverse transactions, and report them to the authorities, where the law requires or permits it. We are not always allowed to tell you when we do.',
        },
      ],
    },
    {
      id: 'modes',
      title: 'Test mode and live mode',
      blocks: [
        {
          kind: 'p',
          text: 'Test mode lets you build and try an integration. No real money moves in test mode, test payments are simulated, and test data and balances have no monetary value. Test API keys never touch live funds.',
        },
        {
          kind: 'p',
          text: 'Live mode processes real payments and moves real money. Once you are approved and switch to live mode, every payment, refund, fee and payout is real and binding. You are responsible for checking that your integration behaves correctly in test mode before you go live.',
        },
      ],
    },
    {
      id: 'payments',
      title: 'Card payments',
      blocks: [
        {
          kind: 'p',
          text: 'You can accept card payments in US dollars (USD) and euros (EUR) through our hosted checkout and our API. Your customer enters their card details on a page we host, never on your website or in your app.',
        },
        {
          kind: 'p',
          text: `We never share full card data with you. Card data is handled by our secure payment-processing partners, which are bound by the security standards that apply to card payments. You only receive the information needed to identify and reconcile a payment, such as a reference and the last four digits of the card.`,
        },
        {
          kind: 'p',
          text: 'You must not ask for, collect, store, log or transmit card numbers, expiry dates or security codes yourself, whether through a form, e-mail, chat, phone or any other channel. If a customer sends you card details, do not use them and delete them.',
        },
        {
          kind: 'p',
          text: 'A payment can be declined, delayed or reversed for reasons outside our control, including decisions by the customer’s bank. A successful payment status in our dashboard or API is the only confirmation you should rely on; a browser redirect is not proof of payment.',
        },
        {
          kind: 'p',
          text: 'When you create a payment, you must state the original product or service you are selling in the "description" field of the API (and in the description of the payment where you create it in the dashboard). Be accurate and clear enough for us to identify what is sold, for example the name of the product, course or plan and not only an order number. The description must match what your customer really buys and receives.',
        },
        {
          kind: 'p',
          text: 'If the description is missing, or if we find that the information you send does not match what is really sold (for example a different product or service, a different price, or a vague or generic description that hides the real product), we may, to protect your customers, you and the Services, retain the amounts of the affected payments, or of your account, while we review the matter, and we may refund the affected payments to your customers. Retained and refunded amounts are deducted from your balance, and fees already charged are not returned. We may ask you for proof of what was sold, and we will tell you what we did and why, unless the law prevents us.',
        },
        {
          kind: 'p',
          text: 'Repeated or deliberate mismatches are a breach of these Terms and may lead to suspension or termination of your account and, where we identify fraud, to the measures described in "Fees, settlement, reserves and payouts".',
        },
      ],
    },
    {
      id: 'fees',
      title: 'Fees, settlement, reserves and payouts',
      blocks: [
        {
          kind: 'p',
          text: 'Our fees are shown in your dashboard and apply from the time you go live. Fees are deducted from payments before they are added to your balance. We will tell you before we change fees, and the change applies to payments made after the effective date.',
        },
        {
          kind: 'p',
          text: 'Funds from successful payments become available for payout after a settlement period, shown in your dashboard. The period can be longer for new accounts or where we see higher risk.',
        },
        {
          kind: 'p',
          text: 'We may hold back a percentage of the amount of each live sale (the ticket), in addition to our fees, as a rolling reserve. The percentage is set in your account and is 0% unless we tell you otherwise; a change applies to sales made after it takes effect. For example, with a 10% reserve, a sale of US$100 retains US$10 of your balance after the standard fees have been deducted.',
        },
        {
          kind: 'p',
          text: 'Retained balances are not available for payout. Your dashboard shows the total retained in each currency. We release them automatically after the retention period, which is never longer than 90 days from each sale, or earlier at our discretion, for example when a sale is refunded in full.',
        },
        {
          kind: 'p',
          text: 'While they are held, retained balances may be used to cover refunds, chargebacks (including related fees and costs) and any other amount you owe us under these Terms.',
        },
        {
          kind: 'p',
          text: 'If we identify fraud in your transactions, we may permanently block your retained balances, so that they are not released. We will refund the customers affected by the fraudulent sales, using those balances where we can, and we may notify the competent authorities of the country where you are established or operate.',
        },
        {
          kind: 'p',
          text: 'Payouts (withdrawals) are paid in USDT, on the blockchain network you choose, to a wallet you register and that we have approved. A flat fee, shown before you confirm, is deducted from the amount, and balances in other currencies are converted at the rate shown at that moment. A transfer cannot be reversed: check the network and the address. We may delay, hold or refuse a payout where we reasonably suspect fraud, a breach of these Terms or illegal activity, where a review is open, or where the law requires it.',
        },
        {
          kind: 'p',
          text: 'If your balance becomes negative, for example because of refunds, disputes or fees, you must repay the shortfall promptly. We may deduct it from future payments or payouts, or collect it from you by other lawful means.',
        },
      ],
    },
    {
      id: 'disputes',
      title: 'Refunds, disputes and chargebacks',
      blocks: [
        {
          kind: 'p',
          text: 'You decide whether to refund a customer, in line with your own refund policy and the law. You can refund all or part of a successful payment from your dashboard or the API, up to the amount received. Fees charged on the original payment are not returned when you refund it.',
        },
        {
          kind: 'p',
          text: 'A customer may dispute a payment with their bank, which can lead to a chargeback. You are liable for chargebacks and for the related fees and costs, whatever the reason, including fraud by a third party.',
        },
        {
          kind: 'p',
          text: 'When a dispute is opened we will tell you what evidence we need and by when. You must respond in time with accurate and complete information. We submit evidence on your behalf but cannot guarantee the outcome, which is decided by the customer’s bank.',
        },
        {
          kind: 'p',
          text: 'Every chargeback must be answered in your dashboard before the deadline shown there, either by contesting it with an accurate explanation or by accepting it. The disputed amount is deducted from your balance when the chargeback opens and is returned if it is decided in your favour; a chargeback that is lost is covered first from your retained balances. Providing false or misleading information in an answer is a breach of these Terms.',
        },
        {
          kind: 'p',
          text: 'If you receive unusually high refund or chargeback rates, we may apply or increase a reserve, change your settlement terms, or suspend the Services.',
        },
      ],
    },
    {
      id: 'acceptable-use',
      title: 'Acceptable use and prohibited businesses',
      blocks: [
        { kind: 'p', text: 'You must not use the Services, or let anyone else use them:' },
        {
          kind: 'list',
          items: [
            'for anything illegal, fraudulent, deceptive or abusive, or to evade sanctions, tax or financial regulation;',
            'for a business or product we prohibit, including illegal goods and services, counterfeit or stolen goods, unlicensed gambling, unlicensed financial or investment services, adult content involving exploitation, weapons, and other categories listed in our merchant guidelines, which we may update;',
            'to process payments for a business other than your own, or to hide who the real merchant is;',
            'to describe, in the API or at checkout, a product or service other than the one you really sell;',
            'to test stolen or guessed card numbers, or to run card-testing or enumeration attacks;',
            'to interfere with, probe or overload the Services, or to bypass any security or access control; or',
            'to harass, defraud or mislead your customers.',
          ],
        },
        {
          kind: 'p',
          text: 'You must describe your business, your products and your prices honestly, and keep your customer-facing pages, receipts and refund policy clear and lawful.',
        },
      ],
    },
    {
      id: 'api',
      title: 'API, rate limits and availability',
      blocks: [
        {
          kind: 'p',
          text: 'We give you a limited, non-exclusive, non-transferable right to use our API and documentation to connect your own systems to the Services, in line with these Terms.',
        },
        {
          kind: 'p',
          text: 'The API is rate limited to protect everyone. If you exceed a limit you will receive an error and a hint about when to retry; build your integration to back off and retry safely. We may change or retire API versions with reasonable notice.',
        },
        {
          kind: 'p',
          text: 'We work to keep the Services available, but they depend on networks, banks and other providers, and we do not promise uninterrupted or error-free operation. We may carry out maintenance, and we will try to give notice of planned downtime.',
        },
      ],
    },
    {
      id: 'ip',
      title: 'Intellectual property',
      blocks: [
        {
          kind: 'p',
          text: `${C.brand} and its licensors own the Services, including the software, designs, documentation, names and logos. These Terms do not transfer any ownership to you, and you may not copy, resell, reverse engineer or misuse them, except as the law allows.`,
        },
        {
          kind: 'p',
          text: 'You keep ownership of your data and content. You give us a licence to use them only as needed to provide, secure and improve the Services and to meet our legal obligations.',
        },
        {
          kind: 'p',
          text: 'If you give us feedback or suggestions, we may use them without restriction or payment.',
        },
      ],
    },
    {
      id: 'data',
      title: 'Confidentiality and data protection',
      blocks: [
        {
          kind: 'p',
          text: 'Each of us must keep the other’s non-public information confidential, use it only for these Terms, and protect it with reasonable care, except where disclosure is required by law or by a regulator.',
        },
        {
          kind: 'p',
          text: `We handle personal data as described in our [Privacy Policy](/privacy). When we process personal data of your customers on your behalf, we do so only to provide the Services and under your instructions, and you must have a lawful basis and give your customers the notices the law requires.`,
        },
      ],
    },
    {
      id: 'termination',
      title: 'Suspension and termination',
      blocks: [
        {
          kind: 'p',
          text: 'You can close your account at any time from your settings or by contacting us, once any balance and open obligations are settled.',
        },
        {
          kind: 'p',
          text: 'We may suspend or restrict your account, or end these Terms, if you breach them, if we reasonably suspect fraud or illegal activity, if the law or a partner requires it, if your risk profile changes, or if your account is inactive. Where we can, and where it is lawful, we will tell you why and give you a chance to fix the problem.',
        },
        {
          kind: 'p',
          text: 'After termination we will pay out any balance we owe you, minus amounts you owe us and any reserve, which we may keep for as long as needed to cover refunds, disputes and chargebacks. Sections that by their nature should survive will do so, including fees, liability, indemnity and governing law.',
        },
      ],
    },
    {
      id: 'liability',
      title: 'Disclaimers and limitation of liability',
      blocks: [
        {
          kind: 'p',
          text: 'The Services are provided "as is" and "as available". To the fullest extent the law allows, we give no warranties other than those set out in these Terms, and we exclude implied warranties such as fitness for a particular purpose.',
        },
        {
          kind: 'p',
          text: 'To the fullest extent the law allows, we are not liable for indirect or consequential loss, loss of profit, revenue, goodwill or data, or for loss caused by events beyond our reasonable control, including outages of banks, card networks and internet providers.',
        },
        {
          kind: 'p',
          text: 'Our total liability to you for all claims arising out of or in connection with the Services in any 12-month period is limited to the fees you paid us in that period.',
        },
        {
          kind: 'p',
          text: 'Nothing in these Terms limits liability that cannot be limited by law, such as liability for fraud, or for death or personal injury caused by negligence.',
        },
      ],
    },
    {
      id: 'indemnity',
      title: 'Indemnity',
      blocks: [
        {
          kind: 'p',
          text: `You will compensate and defend ${C.brand}, its affiliates and partners against claims, fines, losses and reasonable costs (including legal fees) arising from your breach of these Terms or the law, your products and services, your handling of customer data, or your use of the Services by anyone with access to your account.`,
        },
      ],
    },
    {
      id: 'changes',
      title: 'Changes to these Terms',
      blocks: [
        {
          kind: 'p',
          text: 'We may update these Terms, for example to reflect new features, changes in the law or our partners’ requirements. Each version carries a date, shown at the top of this page.',
        },
        {
          kind: 'p',
          text: 'For material changes we will give you reasonable notice by e-mail or in the dashboard, and may ask you to accept the new version again. If you do not agree, you can close your account before the change takes effect. If you keep using the Services after it takes effect, you accept the updated Terms.',
        },
      ],
    },
    {
      id: 'law',
      title: 'Governing law and disputes',
      blocks: [
        {
          kind: 'p',
          text: `These Terms, and any dispute or claim arising out of or in connection with them or the Services, are governed by the laws of ${C.governingLaw}.`,
        },
        {
          kind: 'p',
          text: `We will try to settle any dispute informally first; please write to us at [${C.supportEmail}](mailto:${C.supportEmail}). If we cannot, ${C.jurisdiction} have exclusive jurisdiction, unless the law gives you the right to bring a claim elsewhere.`,
        },
        {
          kind: 'p',
          text: 'If any part of these Terms is found unenforceable, the rest stays in force. Our failure to enforce a right is not a waiver of it. You may not transfer your rights under these Terms without our written consent; we may transfer ours to a successor of our business.',
        },
      ],
    },
    {
      id: 'contact',
      title: 'Contact',
      blocks: [
        {
          kind: 'p',
          text: `${C.legalName}, ${C.registeredAddress}. Questions about these Terms: [${C.supportEmail}](mailto:${C.supportEmail}). Privacy questions: [${C.privacyEmail}](mailto:${C.privacyEmail}).`,
        },
      ],
    },
  ],
};
