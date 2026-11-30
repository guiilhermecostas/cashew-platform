import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KPI_DECLINE_LABELS, KPI_DECLINE_REASONS, KPI_WEEKDAYS, KPI_WEEKDAYS_SHORT, type KpiReportTopic } from '@cashew/shared';
import { setActiveLocale, tServer } from '../../i18n';
import { mockApi, renderAppIn, session } from '../../test/helpers';
import { formatDays, formatDuration, formatRate, percentDelta, pointsDelta, dayLong, dayShort } from './format';
import { COMPARE_LABEL, GRANULARITY_LABEL, RANGE_LABEL, STATUS_FILTER_LABEL, activeChips, DEFAULT_FILTERS } from './filters';
import { makeReport } from './kpi.fixture';
import { INSIGHT_SENTENCES } from './serverTexts';
import { REPORT_FIXTURES } from './reports.fixture';
import { DECLINE_SOURCE, WEEKDAY_SOURCE, declineLabel, weekdayName, weekdayShort } from './sharedTexts';
import { KPI_TABS } from './KpiTabs';

/** The KPI page in Brazilian Portuguese (ADR-0028): texts, formats, plural and gender, and nothing left in English. */
vi.setConfig({ testTimeout: 40_000 });
configure({ asyncUtilTimeout: 9000 });
beforeAll(() => {
  // jsdom has no layout: give charts a width so their SVG renders.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 720 });
});
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());
const nbsp = (s: string) => s.replace(/\s/g, ' ');

const TOPIC_URL = /^\/api\/kpi\/(sales|payments|refunds|customers|payouts|fees|compare)\?/;
const serve = () =>
  mockApi((url) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url.startsWith('/api/kpi?')) return { body: makeReport() };
    const m = TOPIC_URL.exec(url);
    return m ? { body: REPORT_FIXTURES[m[1] as KpiReportTopic]() } : undefined;
  });

describe('KPI overview in Portuguese', () => {
  it('translates the page, the tabs, the sections, the tiles, the definitions, and keeps the document title', async () => {
    serve();
    await renderAppIn('/kpi/overview', 'pt-BR');
    expect(await screen.findByRole('heading', { level: 1, name: 'KPI' })).toBeInTheDocument();
    expect(
      screen.getByText('Vendas, pagamentos, reembolsos, clientes, saques e taxas, tema por tema, com comparações e filtros.'),
    ).toBeInTheDocument();
    const tabs = within(screen.getByRole('tablist', { name: 'Seções de KPI' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Visão geral',
      'Vendas',
      'Pagamentos',
      'Reembolsos',
      'Clientes',
      'Saques',
      'Taxas',
      'Comparar',
    ]);
    await waitFor(() => expect(document.title).toMatch(/^KPI · Visão geral/)); // set by an effect, right after the page renders
    for (const name of ['Destaques', 'Vendas ao longo do tempo', 'Melhores dias', 'Melhores horários', 'Aprovação e recusas'])
      expect(await screen.findByRole('heading', { name })).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: 'Resumo' });
    for (const tile of [
      'Volume bruto',
      'Volume líquido',
      'Taxas',
      'Pagamentos aprovados',
      'Ticket médio',
      'Taxa de aprovação',
      'Pagamentos recusados',
      'Reembolsos',
      'Valor reembolsado',
      'Taxa de reembolso',
    ])
      expect(within(summary).getByRole('article', { name: tile })).toBeInTheDocument();
    // numbers in the formats of the language: money, rates with a comma
    expect(nbsp(within(summary).getByRole('article', { name: 'Volume bruto' }).textContent!)).toMatch(/US\$ [\d.]+,\d{2}/);
    expect(within(summary).getByRole('article', { name: 'Taxa de aprovação' }).textContent).toMatch(/\d+,\d%/);
    // the comparison, spoken for screen readers, in whole sentences
    expect(summary.textContent).toMatch(/(Alta|Queda) de [\d,]+% em relação a o período anterior|Alta de [\d,]+%|Queda de [\d,]+%/);
    // buttons and periods
    expect(screen.getByRole('button', { name: 'Baixar CSV' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '12 meses' })).toBeInTheDocument();
    // the definitions keep the code span untouched
    await userEvent.click(screen.getByText('Como estes números são calculados'));
    expect(screen.getByText('docs/kpi.md').tagName).toBe('CODE');
    for (const english of ['Sales over time', 'Best days', 'Gross volume', 'Download CSV', 'Overview', 'Summary'])
      expect(screen.queryByText(english)).not.toBeInTheDocument();
  });

  it('the insights the SERVER wrote in English are shown in Portuguese, decimals included', async () => {
    serve();
    await renderAppIn('/kpi/overview', 'pt-BR');
    const insights = await screen.findByRole('heading', { name: 'Destaques' });
    const card = insights.closest('section')!;
    expect(card.textContent).toContain('O volume de vendas subiu 25,0% em relação ao período anterior.');
    expect(card.textContent).toContain('A taxa de aprovação caiu 3,2 p.p. em relação ao período anterior (agora 90,9%).');
  });

  it('English is unchanged: the same page keeps its texts and its formats', async () => {
    serve();
    await renderAppIn('/kpi/overview', 'en');
    expect(await screen.findByRole('heading', { name: 'Sales over time' })).toBeInTheDocument();
    expect(screen.getByText('Sales volume is up 25.0% vs the previous period.')).toBeInTheDocument();
    expect(
      within(screen.getByRole('tablist'))
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(KPI_TABS.map((t) => t.label));
  });
});

describe('KPI reports in Portuguese', () => {
  it('the filter bar and a topic report speak Portuguese, and switching tabs keeps the filters', async () => {
    const user = userEvent.setup();
    serve();
    const { router } = await renderAppIn('/kpi/sales?range=7d&currency=EUR&method=card', 'pt-BR');
    const bar = await screen.findByRole('region', { name: 'Filtros do relatório' });
    expect(within(bar).getByRole('radiogroup', { name: 'Período' })).toBeInTheDocument();
    expect(
      within(bar)
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['7 dias', '30 dias', '90 dias', '12 meses', 'Este mês', 'Mês passado', 'Personalizado']);
    expect(within(bar).getByRole('button', { name: 'Moeda: EUR' })).toBeInTheDocument(); // the currency is a list now, not a row of buttons
    expect(within(bar).getByRole('combobox', { name: 'Comparar com' })).toBeInTheDocument();
    expect(within(bar).getByRole('combobox', { name: 'Agrupar por' })).toBeInTheDocument();
    const chips = within(bar).getByLabelText('Filtros ativos');
    expect(chips.textContent).toContain('Forma: Cartão');
    expect(within(bar).getByRole('button', { name: 'Remover filtro: Forma: Cartão' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /Baixar CSV/ })).toBeInTheDocument(); // the report's export is a download link
    // a tab link keeps the query string
    await user.click(screen.getByRole('tab', { name: 'Pagamentos' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/kpi/payments'));
    expect(router.state.location.search).toContain('currency=EUR');
    expect(await screen.findByRole('heading', { name: 'Links de checkout' })).toBeInTheDocument();
  });

  it('every topic report renders with no English heading left', async () => {
    serve();
    for (const topic of ['sales', 'payments', 'refunds', 'customers', 'payouts', 'fees', 'compare'] as const) {
      const { unmount } = await renderAppIn(`/kpi/${topic}`, 'pt-BR');
      await screen.findByRole('tabpanel');
      await waitFor(() => expect(document.querySelectorAll('.kpi-body h2, .kpi-body h3').length).toBeGreaterThan(1), { timeout: 9000 });
      const headings = [...document.querySelectorAll('h2, h3')].map((h) => h.textContent ?? '');
      expect(headings.length, topic).toBeGreaterThan(1);
      for (const h of headings)
        expect(h, `${topic}: ${h}`).not.toMatch(/\b(over time|by payment method|Gross volume|Approval rate|Refunds|Fees by|Sales over)\b/);
      unmount();
    }
  });
});

describe('texts and numbers built by the KPI helpers', () => {
  it('English keeps the exact wording and formats it always had', () => {
    expect(percentDelta(125, 100, 'up')).toMatchObject({
      tone: 'good',
      arrow: '▲',
      text: '25.0%',
      sr: 'Up 25.0% vs the previous period, an improvement',
    });
    expect(percentDelta(80, 100, 'up').sr).toBe('Down 20.0% vs the previous period, a decline');
    expect(percentDelta(125, 100, 'none').sr).toBe('Up 25.0% vs the previous period');
    expect(percentDelta(100, 100, 'up').sr).toBe('Unchanged vs the previous period');
    expect(percentDelta(5, 0, 'up')).toMatchObject({ text: 'New', sr: 'New: nothing in the previous period' });
    expect(pointsDelta(0.95, 0.9, 'up').text).toBe('5.0 pts');
    expect(formatRate(0.943)).toBe('94.3%');
    expect(formatDuration(0.01)).toBe('36 s');
    expect(formatDuration(0.5)).toBe('30 min');
    expect(formatDuration(3.5)).toBe('3.5 h');
    expect(formatDuration(60)).toBe('2.5 days');
    expect(formatDays(6)).toBe('6.0 days');
    expect(dayLong('2026-03-05')).toBe('Thu, 5 Mar 2026');
    expect(RANGE_LABEL['12m']).toBe('12 months');
    expect(percentDelta(1500, 100, 'up').text).toBe('1400.0%'); // no thousands separator: it stays as short as it was
  });

  it('Portuguese: comma decimals, whole sentences for the change, units and the day names', async () => {
    await setActiveLocale('pt-BR');
    expect(percentDelta(125, 100, 'up')).toMatchObject({ text: '25,0%', sr: 'Alta de 25,0% em relação a o período anterior, uma melhora' });
    expect(percentDelta(80, 100, 'up').sr).toBe('Queda de 20,0% em relação a o período anterior, uma piora');
    expect(percentDelta(100, 100, 'up').sr).toBe('Sem alteração em relação a o período anterior');
    expect(percentDelta(5, 0, 'up')).toMatchObject({ text: 'Novo' });
    expect(pointsDelta(0.95, 0.9, 'up').text).toBe('5,0 p.p.');
    expect(formatRate(0.943)).toBe('94,3%');
    expect(formatDuration(3.5)).toBe('3,5 h');
    expect(formatDuration(60)).toBe('2,5 dias');
    expect(formatDays(6)).toBe('6,0 dias');
    expect(dayLong('2026-03-05')).toMatch(/^qui\.?,? 5 de mar\.? de 2026$/);
    expect(dayShort('2026-03-05')).toMatch(/^5 de mar/);
    expect(percentDelta(1500, 100, 'up').text).toBe('1400,0%');
    expect([RANGE_LABEL['7d'], RANGE_LABEL.this_month, RANGE_LABEL.last_month]).toEqual(['7 dias', 'Este mês', 'Mês passado']);
    expect(COMPARE_LABEL.year).toBe('Mesmo período do ano passado');
    expect(GRANULARITY_LABEL.week).toBe('Semana');
    expect(STATUS_FILTER_LABEL.refunded).toBe('Reembolsado');
    expect(activeChips({ ...DEFAULT_FILTERS, granularity: 'week', min: '10', max: '50' }).map((c) => c.label)).toEqual([
      'Valor: de 10 a 50',
      'Por semana',
    ]);
  });

  it('the shared lists of English texts (weekdays, decline reasons) are all listed here, and each has a Portuguese name', async () => {
    expect([...WEEKDAY_SOURCE.long]).toEqual([...WEEKDAY_SOURCE.sharedLong]);
    expect([...WEEKDAY_SOURCE.short]).toEqual([...WEEKDAY_SOURCE.sharedShort]);
    expect(WEEKDAY_SOURCE.sharedLong).toEqual(KPI_WEEKDAYS);
    expect(WEEKDAY_SOURCE.sharedShort).toEqual(KPI_WEEKDAYS_SHORT);
    expect(DECLINE_SOURCE.listed).toEqual(DECLINE_SOURCE.shared); // a new or reworded decline reason in `shared` fails this until it is listed here
    expect(Object.keys(DECLINE_SOURCE.listed).sort()).toEqual([...KPI_DECLINE_REASONS].sort());
    await setActiveLocale('pt-BR');
    expect(Array.from({ length: 7 }, (_, i) => weekdayName(i))).toEqual([
      'Segunda-feira',
      'Terça-feira',
      'Quarta-feira',
      'Quinta-feira',
      'Sexta-feira',
      'Sábado',
      'Domingo',
    ]);
    expect(Array.from({ length: 7 }, (_, i) => weekdayShort(i))).toEqual(['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']);
    for (const r of KPI_DECLINE_REASONS) expect(declineLabel(r)).not.toBe(KPI_DECLINE_LABELS[r]);
  });

  it('every sentence the server writes for the Insights card is translated, whatever the numbers, the weekday or the reason (the templates of backend/src/modules/kpi/insights.ts)', async () => {
    await setActiveLocale('pt-BR');
    const samples: string[] = [
      'Sales volume is up 12.3% vs the previous period.',
      'Sales volume is down 4.0% vs the previous period.',
      'Approval rate rose 1.5 pts vs the previous period (93.0% now).',
      'Approval rate fell 12.5 pts vs the previous period (80.1% now).',
      'Approval rate is steady at 91.2%.',
      '94.3% of payment attempts were approved.',
      'Most sales happen between 14:00 and 17:00 (62% of approved payments).',
      'Refunds are 2.5% of sales volume (1 refund).',
      'Refunds are 6.0% of sales volume (12 refunds).',
      '25% of your customers paid more than once in this period.',
      ...KPI_WEEKDAYS.map((d) => `Your best day is ${d} (31% of volume).`),
      ...KPI_DECLINE_REASONS.map((r) => `${KPI_DECLINE_LABELS[r]} is the most common reason for rejected payments (48%).`),
    ];
    for (const s of samples) {
      const out = tServer(s);
      expect(out, s).not.toBe(s);
      expect(out, s).not.toMatch(/\{\w+\}/);
    }
    expect(tServer('Sales volume is up 12.3% vs the previous period.')).toBe(
      'O volume de vendas subiu 12.3% em relação ao período anterior.',
    );
    expect(tServer('Your best day is Friday (31% of volume).')).toBe('Seu melhor dia é sexta-feira (31% do volume).');
    expect(INSIGHT_SENTENCES.length).toBeGreaterThanOrEqual(10 + 7 + 8);
  });
});
