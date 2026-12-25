// Registers the planner's one read action with the agent runtime. The assistant only
// reads and explains, so the planner offers no write and no irreversible action.
import { Page } from "./page.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_site_state",
      description: "Read the synthetic partner list, the confirm order and the last plan result shown on this page. Call it before answering about the plan or the partners.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => Page.getState(),
    });
  }
}

export const registerActions = SiteActions.registerActions;
