# Cash.ew UI kit

Plain React + CSS (tokens in `src/styles/tokens.css`, component styles in `components.css`). No UI framework.
Import everything from the barrel: `import { Button, Card, … } from '../../components/ui'` (charts: `../../components/charts`).
The one exception is `PhoneInput` (and `CountrySelect`): they carry the phone-number metadata (~190 kB), so they are NOT in the barrel; import them directly (`../../components/ui/PhoneInput`) from pages that load on demand (docs/performance.md).

Rules of the kit: every control has a visible label, a focus ring, keyboard support and correct `aria-*`; colour is never the only signal;
errors are announced (`role="alert"`); motion respects `prefers-reduced-motion`. Use CSS variables (`var(--brand)`, `var(--text-2)`, `var(--border)`…), never hard-coded hex.

Layout helpers (base.css): `.stack` (vertical grid, gap 16; `.stack-2/-3/-5`), `.row` (flex, `.wrap .between .end`), `.spacer`, `.grid.cols-2|3|4` (collapses on mobile), `.muted .small .mono .num .right .sr-only`.

## Page scaffolding

```tsx
<PageHeader title="Payments" subtitle="Everything you've accepted" actions={<Button variant="primary">Create payment</Button>} />
<Card><CardHeader title="Volume" subtitle="Last 30 days" actions={<Segmented …/>} /><CardBody>…</CardBody></Card>
<Card padded>…</Card>                         // simple padded card
<div className="grid cols-4"><Stat label="Gross volume" value={money(123400, 'USD')} delta={4.2} deltaLabel="vs previous 30 days" /></div>
```

- `PageHeader { title, subtitle?, actions? }` renders the page `<h1>` (one per page).
- `Card { padded?, as? }`, `CardHeader { title, subtitle?, actions?, level?: 2|3 }`, `CardBody`, `CardFooter`.
- `Stat { label, value, delta?: number (%), deltaLabel?, footer?, loading? }`.

## Buttons

```tsx
<Button variant="primary" loading={mutation.isPending} loadingLabel="Saving…" onClick={save}>Save</Button>
<Button variant="danger" size="sm" leftIcon={<Icon name="close" />}>Revoke</Button>
<LinkButton to="/settings" variant="secondary">Settings</LinkButton>          // react-router link styled as button
<Button iconOnly aria-label="Close" variant="ghost"><Icon name="close" /></Button>  // icon-only buttons NEED aria-label
```

`variant: primary | secondary(default) | danger | ghost`, `size: sm | md | lg`, `block`, `loading` (spinner + aria-busy, clicks ignored: prevents double submit). `type` defaults to `"button"`; use `type="submit"` in forms.

## Forms

All of these render label + control + hint + error with correct ids/`aria-describedby`/`aria-invalid`. Extra props go to the native element.

```tsx
<Input label="Business name" name="name" autoComplete="organization" hint="Shown on receipts" error={errors.name} required />
<PasswordInput label="Password" autoComplete="new-password" />        // autoComplete is required: 'current-password' | 'new-password'
<Select label="Country" options={[{ value: 'US', label: 'United States' }]} placeholder="Choose…" />
<Textarea label="Description" rows={3} />
<Checkbox label="I agree" checked={v} onChange={(e) => set(e.target.checked)} error={err} />
<Switch label="Email me about payouts" checked={on} onChange={setOn} />
<Field label="Amount" error={e}>{(p) => <input className="control" inputMode="decimal" {...p} />}</Field>   // custom control: spread p
```

Use `className="control"` on bare inputs inside `Field`. Server field errors: `err.fields` from `ApiError` maps 1:1 to the `error` props.
Autocomplete values: `username` (email at sign-in), `email`, `given-name`, `family-name`, `tel`, `one-time-code`, `current-password`, `new-password`, `off` for secrets you don't want stored.

## Feedback

```tsx
<Banner tone="warn" title="Verify your email" actions={<Button size="sm">Resend</Button>}>We sent a link to …</Banner>   // tone: info|warn|bad|good; bad is role="alert"
<EmptyState icon="payments" title="No payments yet" description="…" action={<Button>Create</Button>} />
const { toast } = useToast(); toast({ title: 'Saved', tone: 'good' });      // tone: neutral|good|bad; description?, duration? (ms, 0 = sticky)
<Spinner /> <PageSpinner label="Loading payments…" /> <Skeleton width={120} height={16} />
<Badge tone="good" dot>Succeeded</Badge>                                    // tone: neutral|good|warn|bad|info|brand
<Avatar name="Ada Lovelace" size="sm|md|lg" />   {/* default profile picture; src={null} → initials; falls back to initials if the image fails */}
```

## Data display

```tsx
<DataTable caption="Payments" rows={data} loading={isPending} rowKey={(r) => r.id}
  columns={[{ key: 'amt', header: 'Amount', align: 'right', className: 'num', cell: (r) => money(r.amount, r.currency) }]}
  empty={<EmptyState title="No payments" />} onRowClick={(r) => navigate(r.id)} />
<Table caption="Custom"><thead>…</thead><tbody>…</tbody></Table>        // scroll-safe wrapper for hand-written tables
<Tabs label="Settings sections" value={tab} onChange={setTab} items={[{ id: 'profile', label: 'Profile', content: <Profile/> }, …]} />
<Segmented label="Range" value={range} onChange={setRange} options={[{ value: '7d', label: '7d' }, { value: '30d', label: '30d' }]} />
<CodeBlock code={curlSnippet} />   <CopyButton value={apiKey} label="Copy key" />
<Stepper steps={[{ id: 'business', label: 'Business' }, { id: 'identity', label: 'Identity' }]} current="identity" />
```

Money: `money(minorUnits, 'USD')` from `lib/format` (integers in cents, via `@cashew/shared`). Dates: `formatDate`, `formatDateTime`, `formatRelative`.

## Overlays and menus

```tsx
<Dialog open={open} onClose={close} title="Create API key" description="…" footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" type="submit" form="key-form">Create</Button></>}>…</Dialog>
<Drawer open={!!selected} onClose={() => setSelected(null)} title="Payment pay_123">…</Drawer>
<ConfirmDialog open={o} onClose={c} onConfirm={revoke} title="Revoke key?" description="…" confirmLabel="Revoke" danger loading={pending} />
<Tooltip content="Unlocks after verification"><button aria-disabled="true">Live</button></Tooltip>   // child must be focusable; prefer aria-disabled over disabled
<Menu label="Row actions" trigger={<Icon name="menu" />}><MenuItem onSelect={…}>Edit</MenuItem><MenuSeparator /><MenuItem danger onSelect={…}>Delete</MenuItem></Menu>
```

Dialog/Drawer: focus is trapped, ESC closes, focus returns to the opener, page scroll is locked. Add `data-autofocus` to the element that should get focus first (defaults to the first focusable). `dismissable={false}` disables backdrop-click closing (for forms with unsaved input). Dialogs take `wide` for 720px.
Step-up auth: when the API answers `recent_auth_required`, open a Dialog with a `PasswordInput` and `post('/api/auth/reauth', { password })`, then retry.

## Charts (`components/charts`, SVG, no dependencies, theme-aware)

```tsx
<LineChart ariaLabel="Gross volume, last 30 days" x={days} formatX={(d) => formatDate(d)} formatY={(v) => money(v, 'USD', { compact: true })}
  series={[{ name: 'This period', values: cur, area: true }, { name: 'Previous period', values: prev, dashed: true }]} height={260} />
<ChartLegend series={[…same series…]} />
<Sparkline values={[3, 5, null, 8]} ariaLabel="Volume trend" />
<HBars ariaLabel="Volume by method" rows={[{ label: 'Card', value: 1200, display: '$12.00' }]} />
```

`LineChart`: `x` and every `series.values` have the same length; hover/touch/arrow-keys show a crosshair tooltip; `dashed` = comparison series. Colours default to `var(--line-main)`, `var(--s1..)` (swap with light/dark).

## Data fetching and session

- `lib/api.ts`: `get/post/patch/del<T>(path, { schema?, query? })` → typed, throws `ApiError { status, code, message, fields?, retryAfter? }`. CSRF header is added automatically. A 401 clears the session and the route guard sends the user to `/login?next=…`. Use `expect401: true` only for endpoints where 401 is an expected answer.
- Use TanStack Query: `useQuery({ queryKey: ['payments', mode, filters], queryFn: () => get('/api/payments', { query, schema }) })`.
- `useSession()` → `{ user, account, refresh, logout }` (`useAuthedSession()` inside authenticated pages). Call `refresh()` after anything that changes the user/account (KYC submit, email verify).
- `useMode()` → `{ mode: 'test' | 'live', setMode, liveEnabled }` — include `mode` in query keys and API calls.
- `useToast()`, `useDocumentTitle('Payments')`, `useSubmit(fn)` (double-submit guard), `useCountdown()`, `useTheme()`.
- Never store tokens/PII in web storage; no `dangerouslySetInnerHTML`; external links need `rel="noopener noreferrer"`.

## Theme + density tokens (`styles/tokens.css`)

Light is the default theme (`html[data-theme="dark"]` is opt-in via the account menu; `lib/theme.ts` persists it and `public/theme-init.js` sets it before first paint). Everything is compact and driven by tokens, so retune the product by changing them in one place:

| Token                                     | Value                      | Used by                                |
| ----------------------------------------- | -------------------------- | -------------------------------------- |
| `--font-base` / `--font-sm`               | 13px / 12px                | body text, captions, labels            |
| `--control-h` / `--control-h-sm`          | 30px / 26px (never < 24px) | buttons, inputs, selects, icon buttons |
| `--row-h`                                 | 32px                       | table rows                             |
| `--card-pad`, `--gap`, `--page-pad`       | 14px, 10px, 18px           | cards, grids, page padding             |
| `--sp-1..7`                               | 2, 5, 8, 10, 16, 22, 32px  | spacing scale                          |
| `--radius`, `--radius-lg`, `--radius-ctl` | 12px, 14px, 8px            | cards, panel/dialogs, controls         |
| `--side-w`, `--side-rail`, `--head-h`     | 232px, 60px, 44px          | sidebar, collapsed rail, panel header  |

Do not hardcode px sizes or colours in feature CSS; use these tokens (and `--panel`, `--surface`, `--surface-2`, `--control-bg`, `--on-brand`, `--thumb`, `--qr-bg` for surfaces).

## Hosted checkout & docs tab

- `features/checkout/` is the customer-facing hosted checkout (`/pay/:id`, `/pay/:id/complete`), rendered by `layouts/CheckoutLayout` outside the authenticated app. It uses
  `@stripe/react-stripe-js` with Stripe.js loaded from js.stripe.com by `loadStripe` (never bundled): card data lives only in Stripe's iframes and no component here may
  render a card input. The outcome always comes from `GET /api/checkout/:id/status`, never from the browser or Stripe's `redirect_status`. `TestCardsPanel` (copyable test
  cards) must only be rendered in test mode; the sandbox gateway shows a scenario picker instead of a card form.
- `features/payments/CreatePaymentDialog` creates a payment session (`POST /api/payment-sessions`) in the current mode and returns the checkout link; the legacy instant
  simulator (`POST /api/payments/test`) is the secondary, test-mode-only option inside it.
- `features/developers/docs/` is the Documentation tab: content is typed data (`data.ts`, `snippets.ts`) plus small section components (`sections/`). Every code sample
  is a `Sample` (cURL / Node.js / Python) rendered by `CodeTabs` (shared language choice); samples must use the `YOUR_SECRET_KEY` placeholder. Keep facts in sync with
  `backend/src/modules/checkout/*` and `docs/api.md`. See `features/developers/docs/README.md` (single source of truth, the LLM kit and `npm run docs:llm`).

## Texts and languages

Every default text in these components goes through `t()` (see `src/i18n/README.md`), and so must the texts you pass in: `title={t('Create API key')}`, `label={t('Copy key')}`.
`Field`/`Checkbox` errors are looked up with `tServer`, so a message that comes from the API or from `@cashew/shared` is shown in the language of the screen. Dates and
amounts: `dateFormatter()`, `numberFormatter()`, `money()` from `lib/format`; country names: `countryName()` from `lib/countries`.
