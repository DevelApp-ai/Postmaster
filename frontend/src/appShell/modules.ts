/**
 * Module registry of the ErpLight app shell (M11 app-shell part, TDS v2.0
 * §4.5): every ErpLight-Plugin data module the BFF schema gateway serves a
 * JSON Schema for (GET /schemas/{module}.json), rendered by the
 * json-subschema-form React adapter in the module data-entry views.
 */

/** A data module of the app shell navigation. */
export interface ModuleDescriptor {
  /** The module id as served by the schema gateway (ERP.Host ModuleId, lowercased). */
  id: string;
  /** The navigation label. */
  label: string;
}

/**
 * The seven ErpLight data modules (ErpLight-Plugin: Party, Products, Orders,
 * Inventory, Finance, HR, Projects; M7 wave 1 + M8 wave 2).
 */
export const MODULES: ModuleDescriptor[] = [
  { id: 'party', label: 'Party' },
  { id: 'products', label: 'Products' },
  { id: 'orders', label: 'Orders' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'finance', label: 'Finance' },
  { id: 'hr', label: 'HR' },
  { id: 'projects', label: 'Projects' },
];

/** The reserved messaging view id (not a schema module). */
export const MESSAGING_VIEW = 'messaging';

/** A selected app-shell view: a module id or the reserved messaging view. */
export type ViewId = string;

/** True when the view id selects the messaging view instead of a module. */
export function isMessagingView(view: ViewId): boolean {
  return view === MESSAGING_VIEW;
}

/** The module descriptor of a view id, null for the messaging view. */
export function moduleOfView(view: ViewId): ModuleDescriptor | null {
  return MODULES.find((module) => module.id === view) ?? null;
}
