import { isRuntimeProvider } from '../../providers/runtimeProviders';

// Pure settings preview: mirror the runner's potential provider order, not
// which candidate is available, approved, or actually contacted. Do not
// use this presentation helper to resolve or authorize a run.
export function potentialProviderOrder(primary: unknown, savedFallbacks: unknown) {
  if (!isRuntimeProvider(primary)) return null;
  // A local primary never considers any fallback, even if stored below it.
  if (primary === 'ollama') return [primary];
  // Current runner: primary first, supported saved order, unique providers;
  // absent/non-array fallback preference uses the existing empty default.
  const saved = Array.isArray(savedFallbacks) ? savedFallbacks : [];
  return Array.from(new Set([primary, ...saved.filter(isRuntimeProvider)]));
}
