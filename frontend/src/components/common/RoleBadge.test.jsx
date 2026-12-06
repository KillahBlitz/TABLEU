import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RoleBadge } from './RoleBadge';
describe('account and workspace role labels', () => {
  it.each([['superAdmin','Super Admin'],['owner','Owner'],['admin','Admin'],['member','Miembro'],['developer','Miembro']])('renders %s correctly', (role,label) => {
    const html = renderToStaticMarkup(<RoleBadge role={role} />);
    expect(html).toContain(label);
    if (['superAdmin','owner','admin'].includes(role)) expect(html).not.toContain('Miembro');
  });
});
