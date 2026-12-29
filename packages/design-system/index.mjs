// The package root. Small on purpose: the version and the framework-free
// helpers. Import a specific entry point when you can:
//   @onebitforward/design-system/html      server-side HTML renderers
//   @onebitforward/design-system/theme     light, dark and system preference
//   @onebitforward/design-system/validate  the conformance lint
// Nothing React-specific is exported yet; framework components will get their
// own entry point (for example ./react) so the root stays framework-free.

import pkg from './package.json' with { type: 'json' };

export const VERSION = pkg.version;
export * from './html.mjs';
export * from './theme.mjs';
