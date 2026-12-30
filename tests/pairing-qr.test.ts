import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PairingQr } from '../src/ui/PairingQr';

const initial = (expiresAt: number) => renderToStaticMarkup(
  createElement(PairingQr, { value: 'fixture', expiresAt }),
);

it('does not show an expiry error while the optional QR module is loading', () => {
  const html = initial(Date.now() + 60_000);
  expect(html).toContain('正在生成二维码');
  expect(html).not.toContain('已过期');
});

it('does not display a QR image for an expired code', () => {
  const html = initial(Date.now() - 1);
  expect(html).toContain('已过期');
  expect(html).not.toContain('<img');
});
