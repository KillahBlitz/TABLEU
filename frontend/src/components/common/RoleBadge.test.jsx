import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RoleBadge } from './RoleBadge';

describe('role labels', () => {
  it.each([['superAdmin', 'Super Admin'], ['admin', 'Admin'], ['developer', 'Developer']])('renders %s correctly', (role, label) => {
    const html = renderToStaticMarkup(<RoleBadge role={role} />);
    expect(html).toContain(label);
    if (role === 'superAdmin') expect(html).not.toContain('Developer');
  });
});
