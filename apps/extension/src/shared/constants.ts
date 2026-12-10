import { API_PREFIX, COMPANION_DEFAULT_PORT } from '@ai-locator/shared';

/** Must stay in sync with manifest `host_permissions` and CSP `connect-src`. */
export const COMPANION_BASE_URL = `http://127.0.0.1:${COMPANION_DEFAULT_PORT}${API_PREFIX}`;

export const SIDE_PANEL_PATH = 'sidepanel.html';
export const CONTENT_SCRIPT_FILE = 'content-agent.js';
