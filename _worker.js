import { pageAccess } from './page-access.js';
// Page access is enforced before serving the game or its static assets.
// Navigation visibility is not an authorization boundary.
export default {
  async fetch(request, env) {
    const denied = await pageAccess(request, env);
    if (denied) return denied;
    return env.ASSETS.fetch(request);
  }
};
