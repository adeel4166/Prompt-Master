// Single source of truth for the platform product name.
// Change PRODUCT_NAME here to rebrand the entire marketing site, auth flows, and dashboard.
export const PRODUCT_NAME = "Prompt Master";
export const PRODUCT_SHORT_NAME = "PM";

// Fixed deterministic reference clock for mock timestamps so SSR HTML and Client hydration match identically.
export const MOCK_NOW_MS = Date.UTC(2026, 10, 27, 15, 30, 0);
