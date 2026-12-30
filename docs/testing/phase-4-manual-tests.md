# Phase 4 manual test guide: Selenium Java POM and Cucumber generation

Collection: `docs/postman/phase-4.postman_collection.json` (25 requests, 63 assertions).

## 1. Setup

1. `npm install`, then `npm run companion:start` (keep `COMPANION_ENABLE_MOCK_PROVIDER=true` in
   `apps/companion/.env` for folder 4).
2. Postman: select the **AI Locator (local)** environment (create it once with
   `npm run companion:postman`, then Environments → Import).
3. Import the collection and run folders **0 → 6** in order.
4. Optional, on your machine: `npm run test:java` compiles five generated variants against
   `docs/fixtures/sample-selenium-cucumber` with `-Xlint:all -Werror`. The first run downloads
   Selenium and Cucumber from Maven Central and takes a minute.

## 2. Endpoints

| Method | Path                             | Purpose                                                  | Success | Typical errors                                                                                |
| ------ | -------------------------------- | -------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/codegen/existing/parse` | Read pasted Java: step patterns, classes, methods        | 200     | 400 (too large)                                                                               |
| POST   | `/api/v1/codegen/render`         | Plan → files + traceability + reuse. **No AI, no cost.** | 200     | 422 `GEN_PLAN_INCONSISTENT` / `GEN_UNSUPPORTED_ELEMENT`, 404 `INSPECT_ELEMENT_NOT_FOUND`, 400 |
| POST   | `/api/v1/codegen/preview`        | Payload, destination, cost. Sends nothing.               | 200     | 422 `SECURITY_SECRET_DETECTED`, 409 `LLM_PROVIDER_NOT_CONFIGURED`                             |
| POST   | `/api/v1/codegen/plan`           | AI plan → validated → rendered                           | 200     | 403 `LLM_CONSENT_REQUIRED`, 502 `GEN_INVALID_OUTPUT`, 402/429/504 as in Phase 3               |

Common request fields:

```json
{
  "inspectionId": "<uuid>",
  "elements": [
    {
      "elementId": "<uuid>",
      "locator": { "strategy": "id", "expression": "username" },
      "shadowHosts": []
    }
  ],
  "outputs": ["feature", "page-object", "step-definitions"],
  "conventions": {
    "pagesPackage": "com.example.pages",
    "stepsPackage": "com.example.steps",
    "javaSourceRoot": "src/test/java",
    "featureRoot": "src/test/resources/features",
    "locatorStyle": "by",
    "waitSeconds": 10,
    "driver": {
      "mode": "pico-container",
      "holderClass": "com.example.support.DriverContext",
      "getter": "getDriver"
    },
    "basePage": null
  },
  "existing": { "files": [{ "name": "CommonSteps.java", "content": "..." }] }
}
```

`render` adds `"plan": {...}` (see `CodegenPlanSchema`, or the `plan` returned by
`/codegen/plan`). `preview`/`plan` add `"instruction"`, `"allowFallback"` and (for `plan`)
`"consent"`. Element order defines the refs: the first element is `E1`.

Response (`render`, and `result` of `plan`): `files[]` (`path`, `mode`: `new-file` or `additions`,
`content`), `traceability[]` (step → step definition → page method → element/locator),
`reuse[]`, `assumptions[]`, `clarifications[]`, `warnings[]`.

## 3. What to check by hand

1. **Copy the three files of request 3.1** into a Cucumber project (or the sample project), then
   run `mvn test-compile`. They compile. The DataTable step loops over rows; the background step is a
   `PendingException`, because no page method matches it.
2. **Exit criterion "follows the sample project".** Compare 3.1 / 3.5 with
   `docs/fixtures/sample-selenium-cucumber`: packages, `DriverContext` injection, `BasePage`
   helpers (3.5) and JUnit 5 assertions.
3. **"Existing utilities reused where evidence supports it".** In 3.3 the background step uses the
   pasted `CommonSteps.onLoginPage`. In 3.5 `click(...)` and `type(...)` come from the pasted
   `BasePage`. Without the pasted code (3.1) nothing is assumed to exist.
4. **"Missing data is asked for or marked".** In 3.1 the passwords are `TODO` in Examples, listed in
   `assumptions`; the missing URL is listed in `clarifications`.
5. **"No unrequested duplicate layer".** No driver factory, hooks, runner or base class is ever
   generated. 3.6 (feature only) produces one file and a warning.
6. **Safety.** In 3.7 the hostile locator stays inside an escaped Java string. 3.8 and 3.9 explain
   exactly what is inconsistent. 4.6 rejects a plan whose element the model invented.

## 4. Extension UI

Rebuild (`npm run build`) and reload the extension. Use the Phase 2 test page
(`npm run fixtures:serve`, then `http://127.0.0.1:8080/phase-2-test-page.html`).

1. **Code Generator → Generate code:** select a few elements (sync on), tick the outputs, write
   an instruction, open **Project conventions** if needed, then **Preview**. Check the destination,
   the cost and the exact payload, then click **Generate**.
2. The result shows each file with **Copy** and **Download**, the traceability table, reused items,
   assumptions, questions and warnings.
3. **Existing code for reuse:** paste a step-definition class or add `.java` files, then click
   **Check** (local parse). Generate again: matching steps show as _existing_ in the traceability.
4. **Edit the plan and re-render:** change, for example, a method name in the JSON and click
   **Render again**. The files update without any AI call or cost.
5. Conventions are remembered in the extension between sessions (they are not secrets).
