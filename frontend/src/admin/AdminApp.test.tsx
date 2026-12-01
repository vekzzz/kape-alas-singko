import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AdminGate } from './AdminApp';

function render(signedIn: boolean, role?: 'barista' | 'manager') {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <AdminGate signedIn={signedIn} role={role} />
    </QueryClientProvider>,
  );
}

describe('AdminGate', () => {
  it('asks for a sign in first', () => {
    const html = render(false);
    expect(html).toContain('Kapé admin');
    expect(html).toContain('Sign in');
    expect(html).not.toContain('Staff');
  });

  it('sends a barista back to the board instead of showing the tools', () => {
    const html = render(true, 'barista');
    expect(html).toContain('Managers only');
    expect(html).toContain('href="/staff"');
    expect(html).not.toContain('Change password');
    expect(html).not.toContain('href="#/staff"');
  });

  it('gives a manager the sections and the way out', () => {
    const html = render(true, 'manager');
    for (const section of ['Today', 'Orders', 'Reports', 'Menu', 'Groups &amp; prices', 'Hours', 'Staff', 'Changes']) expect(html).toContain(`>${section}</a>`);
    expect(html).toContain('href="#/staff"');
    expect(html).toContain('Sign out');
    expect(html).toContain('Change password');
    expect(html).toContain('aria-current="page"');
  });
});
