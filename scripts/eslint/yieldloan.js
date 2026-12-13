// Project lint rules shared by the TypeScript components. Each message names the fix.

/** A rule that reports every node matching one of the esquery selectors. */
export function banSyntax(selectors, message) {
  return {
    meta: { type: "problem", messages: { banned: message }, schema: [] },
    create: (context) =>
      Object.fromEntries(
        selectors.map((s) => [s, (node) => context.report({ node, messageId: "banned" })]),
      ),
  };
}

const DATED_OWNER = /owner\b.*\b\d{1,2} Dec\b/i;

const noDatedBreadcrumbs = {
  meta: {
    type: "suggestion",
    messages: {
      dated:
        "Dated owner breadcrumb in a comment: delete it. Put the decision in the spec, a rule id or the commit message, and state only what the code must do.",
    },
    schema: [],
  },
  create: (context) => ({
    Program() {
      for (const comment of context.sourceCode.getAllComments()) {
        if (DATED_OWNER.test(comment.value)) context.report({ loc: comment.loc, messageId: "dated" });
      }
    },
  }),
};

const DISABLE = /^\s*eslint-disable(-next-line|-line)?\b/;

const disableNeedsReason = {
  meta: {
    type: "suggestion",
    messages: {
      reason:
        "eslint-disable without a reason: add ` -- <why this case is an exception>` on the same line, or fix the code.",
    },
    schema: [],
  },
  create: (context) => ({
    Program() {
      for (const comment of context.sourceCode.getAllComments()) {
        if (DISABLE.test(comment.value) && !comment.value.includes(" -- ")) {
          context.report({ loc: comment.loc, messageId: "reason" });
        }
      }
    },
  }),
};

export const yieldloan = {
  rules: { "no-dated-breadcrumbs": noDatedBreadcrumbs, "disable-needs-reason": disableNeedsReason },
};
