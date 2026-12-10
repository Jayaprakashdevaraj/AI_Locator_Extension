import { z } from 'zod';

/**
 * Extension pages run under a strict CSP (no 'unsafe-eval'). Zod 4 otherwise probes
 * `new Function()` for its JIT fast path; jitless mode disables that probe entirely.
 * Import this module FIRST in every extension entry point.
 */
z.config({ jitless: true });
