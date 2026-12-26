// Registers the planner's two actions with the agent runtime. The assistant can read the
// page, and it can fill in a request. It cannot approve, so it can never contact a partner,
// hold, confirm or release.
import { Page } from "./page.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_site_state",
      description: "Read the synthetic partner list, the request, the confirm order and the last plan result shown on this page. Call it before answering about the plan or the partners.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => Page.getState(),
    });
    actions.register({
      name: "prepare_plan",
      description: "Write a request into the page's request box and show the visitor the approval card for it. It contacts nobody: only the visitor can approve. The result lists what the page understood, or the reason it did not.",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: {
          request: {
            type: "string",
            minLength: 1,
            maxLength: 300,
            description: "Short and plain: the services needed (clinic visit, sign language interpreter, accessible ride), the ones not needed, and a date or time if the visitor gave one. Example: clinic visit and interpreter, no ride, on Jan 13 after 1 pm",
          },
        },
        required: ["request"],
        additionalProperties: false,
      },
      execute: (input) => Page.preparePlan(input),
    });
  }
}

export const registerActions = SiteActions.registerActions;
