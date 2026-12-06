import { MODULES, MESSAGING_VIEW, isMessagingView, moduleOfView } from './modules';

/**
 * Unit tests for the app-shell module registry (M11 app-shell part, TDS
 * v2.0 §4.5): the registry must cover exactly the seven ErpLight data
 * modules the BFF schema gateway serves.
 */

describe('MODULES', () => {
  it('lists the seven ErpLight data modules', () => {
    expect(MODULES.map((module) => module.id)).toEqual([
      'party',
      'products',
      'orders',
      'inventory',
      'finance',
      'hr',
      'projects',
    ]);
  });

  it('uses unique lowercase ids with non-empty labels', () => {
    const ids = MODULES.map((module) => module.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const module of MODULES) {
      expect(module.id).toBe(module.id.toLowerCase());
      expect(module.label.length).toBeGreaterThan(0);
    }
  });
});

describe('view helpers', () => {
  it('identifies the messaging view', () => {
    expect(isMessagingView(MESSAGING_VIEW)).toBe(true);
    expect(isMessagingView('products')).toBe(false);
  });

  it('resolves module descriptors and null for the messaging view', () => {
    expect(moduleOfView('products')?.label).toBe('Products');
    expect(moduleOfView(MESSAGING_VIEW)).toBeNull();
    expect(moduleOfView('unknown')).toBeNull();
  });
});
