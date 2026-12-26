// Registers this site's one read action with the agent runtime. The assistant only
// reads and explains, so this site offers no write and no irreversible action.
import { Page } from "./page.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_site_state",
      description: "Read this synthetic site's slots and current holds. Call it before answering about slots, holds or bookings.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => Page.getState(),
    });
  }
}

export const registerActions = SiteActions.registerActions;
