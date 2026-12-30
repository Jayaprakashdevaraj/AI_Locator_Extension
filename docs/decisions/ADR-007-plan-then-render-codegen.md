# ADR-007: Code generation as "AI plan, deterministic render"

- Status: Accepted (Phase 4)
- Context: Architecture §7.8–7.10 and §10 call for Feature, Page Object and Step Definition generation
  that follows project conventions, reuses existing code, never invents data and is safe to paste
  into a project. Model output is untrusted (prompt injection via page text or pasted code).

## Decision

1. **The model never writes code.** It returns a `CodegenPlan` (the §10 intermediate representation):
   scenarios and steps, page methods (an action from a fixed list + element ref), step
   definitions (a restricted Cucumber Expression + which page method/assertion they use),
   assumptions and questions. The companion validates it with Zod, checks it semantically and
   renders Java/Gherkin itself.
2. **Locators come only from the Phase 2 engine.** The client sends the chosen candidate per
   element; the model only refers to elements as `E1..En`. Locators pass the Phase 2 complexity
   checks; shadow-DOM elements need CSS and one host selector per shadow root; elements in
   unnamed frames are refused (`GEN_UNSUPPORTED_ELEMENT`).
3. **Escaping by construction.** Identifiers must match strict Java name schemas (keywords
   rejected). Strings go through `javaString` (octal escapes for control characters, because Java
   decodes `\uXXXX` before lexing). Comments are ASCII-only without backslashes. Gherkin text is
   single-line; table cells escape `|` and `\`; description lines that look like keywords, tags or
   comments are prefixed with `- `. A hostile-input variant is compiled by `npm run test:java`.
4. **Consistency is checked, not hoped for.** Every Gherkin step must match exactly one step
   definition (new or existing) using a bounded Cucumber Expression matcher; types between
   pattern parameters, page-method parameters, return values and assertions must agree; Outline
   placeholders must be Examples columns; DataTable columns must exist. Violations →
   `GEN_PLAN_INCONSISTENT` (render) or `GEN_INVALID_OUTPUT` (AI plan), with exact paths.
5. **Reuse with evidence only.** Pasted Java is read by a line-based parser (bounded regexes,
   1,000-char lines, never compiled or executed). Identical or matching existing steps are reused;
   overlapping ones are reported as ambiguous; methods of an existing page class are not
   regenerated (output switches to "additions"); base-page `click(By)` / `type(By, String)`
   helpers are called when found. Regex-style existing steps are only compared literally (running
   a user regex could be catastrophic). Only step patterns and method signatures are sent to the
   model, never the pasted source, and patterns that look like secrets are left out.
6. **No unrequested layers.** Nothing outside the selected outputs is generated. The driver comes
   from an existing holder (PicoContainer) or static accessor named in the conventions; steps
   without a page method become `PendingException` rather than invented code.
7. **Preview only.** Files are returned for copy/download. Writing into a project with diff
   review is Phase 5.

## Consequences

- Generated code is limited to the actions in `PAGE_ACTIONS`; richer interactions need new
  actions (plus renderer and tests), not model freedom.
- `POST /codegen/render` lets users edit the plan and re-render without AI cost.
- Golden files (`apps/companion/test/__golden__`) pin the output; intentional changes update them.
