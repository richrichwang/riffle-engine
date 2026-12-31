// Runs the TypeScript sources on plain Node, without tsx or esbuild:
//   node --import ./scripts/ts-plain.mjs scripts/panel60-run.mjs ...
// Node removes the type annotations itself. The sources import their
// siblings as "./name.js", so this maps such a path to "./name.ts" when only
// the .ts file exists. For containers where the esbuild binary that tsx
// needs is not installed. Nothing else about loading changes.
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && specifier.endsWith('.js') && context.parentURL?.startsWith('file:')) {
      const typed = new URL(specifier.slice(0, -3) + '.ts', context.parentURL);
      if (!existsSync(new URL(specifier, context.parentURL)) && existsSync(typed)) return nextResolve(typed.href, context);
    }
    return nextResolve(specifier, context);
  },
});
