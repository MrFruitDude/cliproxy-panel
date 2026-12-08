import { describe, expect, test } from 'bun:test';

const scss = await Bun.file('src/styles/themes.scss').text();

/** The hex-valued custom properties declared directly in one selector block. */
const block = (selector: string): Record<string, string> => {
  const start = scss.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`block ${selector} not found`);
  const body = scss.slice(start, scss.indexOf('\n}', start));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((match) => [match[1], match[2].toLowerCase()])
  );
};

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const light = block(':root');
const themes = {
  light,
  white: { ...light, ...block("[data-theme='white']") },
  dark: { ...light, ...block("[data-theme='dark']") },
};

const TEXT = [
  'text-primary',
  'text-secondary',
  'text-tertiary',
  'primary-color',
  'success-color',
  'warning-color',
  'error-color',
  'warning-text',
  'success-badge-text',
  'failure-badge-text',
];

describe('theme palette', () => {
  for (const [name, tokens] of Object.entries(themes)) {
    test(`${name}: every text colour meets WCAG AA (4.5:1) on the canvas and on cards`, () => {
      for (const ground of ['bg-secondary', 'bg-primary']) {
        for (const ink of TEXT) {
          const ratio = contrast(tokens[ink], tokens[ground]);
          if (ratio < 4.5) throw new Error(`${name}: ${ink} on ${ground} is ${ratio.toFixed(2)}:1`);
        }
      }
    });

    test(`${name}: primary button labels meet WCAG AA on the primary fill`, () => {
      expect(contrast(tokens['primary-contrast'], tokens['primary-solid'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens['primary-contrast'], tokens['primary-solid-hover'])).toBeGreaterThanOrEqual(4.5);
    });
  }

  test('status colours never reuse the brand orange', () => {
    for (const tokens of Object.values(themes)) {
      for (const status of ['success-color', 'warning-color', 'error-color']) {
        expect(tokens[status]).not.toBe(tokens['brand-orange']);
        expect(tokens[status]).not.toBe(tokens['primary-solid']);
      }
    }
  });
});

describe('status text stays readable', () => {
  test('degraded text uses the dark warning token, not the yellow fill', async () => {
    const obsidian = await Bun.file('src/styles/obsidian.css').text();
    expect(obsidian).toContain('--color-status-degraded-text: var(--warning-text);');
    const overview = await Bun.file('src/features/overview/OverviewPage.tsx').text();
    expect(overview).not.toMatch(/['"\s]text-status-degraded['"\s]/);
  });

  test('rate text never uses the light quota fill as ink', async () => {
    for (const path of [
      'src/features/authFiles/components/AuthFileCard.module.scss',
      'src/features/providers/components/providerStatusBar.module.scss',
      'src/features/plugins/components/PluginInstallGateModal.module.scss',
    ]) {
      const css = await Bun.file(path).text();
      expect(css).not.toMatch(/(?:^|[\s;{])color:\s*var\(--quota-medium-color/m);
      expect(css).not.toMatch(/(?:^|[\s;{])color:\s*var\(--viz-success/m);
    }
  });
});
