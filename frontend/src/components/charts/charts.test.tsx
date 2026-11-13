import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll } from 'vitest';
import { BarChart, barPath } from './BarChart';
import { niceMaxInt } from './util';
import { HEAT_STEPS, Heatmap, heatStep } from './Heatmap';

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 500 });
});

describe('barPath', () => {
  it('rounds the data end by 4px and stays square on the baseline', () => {
    const d = barPath(10, 20, 16, 100);
    expect(d.startsWith('M10 100V24Q10 20 14 20H22Q26 20 26 24V100Z')).toBe(true);
  });
  it('never rounds more than the bar is tall or wide; empty bars draw nothing', () => {
    expect(barPath(0, 98, 16, 100)).toContain('V100'); // 2px tall: radius clamps to 2
    expect(barPath(0, 100, 16, 100)).toBe('');
  });
});

describe('BarChart', () => {
  const data = [
    { label: 'Mon', value: 100, highlight: false },
    { label: 'Tue', value: 300, highlight: true, extra: [['Payments', '3']] as Array<[string, string]> },
    { label: 'Wed', value: 200, highlight: false },
  ];
  it('is one focusable chart whose arrow keys reveal each bar in a tooltip', async () => {
    const user = userEvent.setup();
    render(<BarChart data={data} valueLabel="Volume" formatY={(v) => `$${v}`} ariaLabel="Volume by day" />);
    const chart = screen.getByRole('img', { name: 'Volume by day' });
    expect(chart).toHaveAttribute('tabindex', '0');
    expect(chart.querySelectorAll('path.bar')).toHaveLength(3);
    act(() => chart.focus());
    expect(screen.getByRole('status')).toHaveTextContent('Mon');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('status')).toHaveTextContent('Tue');
    expect(screen.getByRole('status')).toHaveTextContent('$300');
    expect(screen.getByRole('status')).toHaveTextContent('Payments');
    await user.keyboard('{End}');
    expect(screen.getByRole('status')).toHaveTextContent('Wed');
    await user.keyboard('{Home}');
    expect(screen.getByRole('status')).toHaveTextContent('Mon');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
  it('keeps bars thin: never wider than the cap', () => {
    const { container } = render(<BarChart data={data} valueLabel="Volume" formatY={String} maxBarWidth={24} ariaLabel="x" />);
    for (const p of Array.from(container.querySelectorAll('path.bar'))) {
      const xs = (p.getAttribute('d') ?? '').match(/[MH]([\d.]+)/g)!.map((m) => Number(m.slice(1)));
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(24);
    }
  });
});

describe('Heatmap', () => {
  it('maps values to a 5-step single-hue ramp, with 0 as an empty cell', () => {
    expect(heatStep(0, 10)).toBe(0);
    expect(heatStep(1, 10)).toBe(1);
    expect(heatStep(5, 10)).toBe(3);
    expect(heatStep(10, 10)).toBe(5);
    expect(heatStep(3, 0)).toBe(0);
    expect(HEAT_STEPS).toHaveLength(6);
  });
  it('is one tab stop; arrows move the highlighted cell and the tooltip follows', async () => {
    const user = userEvent.setup();
    render(
      <Heatmap
        values={[
          [0, 1, 2],
          [3, 4, 5],
        ]}
        rowLabels={['Mon', 'Tue']}
        colLabels={['00', '01', '02']}
        valueLabel="Payments"
        describe={(r, c, v) => [`R${r} C${c}`, String(v)]}
        ariaLabel="Heat"
      />,
    );
    const map = screen.getByRole('img', { name: 'Heat' });
    act(() => map.focus());
    expect(screen.getByRole('status')).toHaveTextContent('R0 C0');
    await user.keyboard('{ArrowDown}{ArrowRight}{ArrowRight}');
    expect(screen.getByRole('status')).toHaveTextContent('R1 C2');
    expect(screen.getByRole('status')).toHaveTextContent('5');
    await user.keyboard('{ArrowRight}{ArrowDown}'); // stays inside the grid
    expect(screen.getByRole('status')).toHaveTextContent('R1 C2');
  });
});

describe('niceMaxInt', () => {
  it('gives four whole-number gridline steps', () => {
    for (const v of [0, 1, 3, 5.25, 10.5, 19.95, 50, 105, 1234]) {
      const m = niceMaxInt(v);
      expect(m).toBeGreaterThanOrEqual(v);
      expect(Number.isInteger(m / 4)).toBe(true);
    }
    expect(niceMaxInt(19.95)).toBe(20);
    expect(niceMaxInt(5.25)).toBe(8);
    expect(niceMaxInt(10.5)).toBe(12);
  });
});
